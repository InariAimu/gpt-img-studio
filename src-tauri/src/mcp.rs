use crate::store::{Result, Store};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    supported: bool,
    listening: bool,
    bridge_path: Option<String>,
    error: Option<String>,
}

#[derive(Default)]
pub struct Runtime {
    #[cfg(windows)]
    listener: tokio::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    #[cfg(windows)]
    listening: std::sync::atomic::AtomicBool,
    #[cfg(windows)]
    wake: tokio::sync::Notify,
    error: std::sync::Mutex<Option<String>>,
}

#[tauri::command]
pub fn mcp_status(app: AppHandle) -> McpStatus {
    status(&app)
}

fn status(app: &AppHandle) -> McpStatus {
    let runtime = app.state::<Runtime>();
    McpStatus {
        supported: cfg!(windows),
        #[cfg(windows)]
        listening: runtime.listening.load(std::sync::atomic::Ordering::Acquire),
        #[cfg(not(windows))]
        listening: false,
        bridge_path: cfg!(windows)
            .then(|| std::env::current_exe().ok())
            .flatten()
            .map(|p| p.with_file_name("gpt-img-studio-mcp.exe"))
            .filter(|p| p.is_file())
            .map(|p| p.to_string_lossy().into_owned()),
        error: runtime.error.lock().ok().and_then(|error| error.clone()),
    }
}

fn report(app: &AppHandle, error: Option<String>) {
    if let Ok(mut value) = app.state::<Runtime>().error.lock() {
        *value = error;
    }
    let _ = app.emit("studio:mcp", &status(app));
}

#[tauri::command]
pub async fn set_mcp_enabled(app: AppHandle, enabled: bool) -> Result<McpStatus> {
    #[cfg(windows)]
    {
        if let Err(error) = local::set_enabled(&app, enabled).await {
            report(&app, Some(error.clone()));
            return Err(error);
        }
        report(&app, None);
        Ok(status(&app))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, enabled);
        Err("MCP Server 当前支持 Windows 桌面版".into())
    }
}

pub fn start(app: &AppHandle) {
    #[cfg(windows)]
    {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let result = crate::mcp_queue::recover(&app.state::<Store>())
                .and_then(|_| crate::mcp_queue::enabled(&app.state::<Store>()));
            match result {
                Ok(true) => {
                    let _ = set_mcp_enabled(app.clone(), true).await;
                }
                Ok(false) => {}
                Err(error) => report(&app, Some(error)),
            }
            local::worker(&app).await;
        });
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
mod local {
    use super::*;
    use crate::{
        mcp_assets,
        mcp_pipe::{self, REQUEST_LIMIT, RESPONSE_LIMIT},
        mcp_queue,
        store::{find, text},
    };
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::{json, Value};
    use std::{fs, io, path::Path, sync::atomic::Ordering, time::Duration};
    use tokio::{
        io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
        net::windows::named_pipe::{NamedPipeServer, ServerOptions},
        time::timeout,
    };
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::{
                Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW,
                PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
            },
        },
    };

    fn bind(first: bool) -> io::Result<NamedPipeServer> {
        let (path, sid) = mcp_pipe::endpoint()?;
        let sddl: Vec<u16> = format!("D:P(A;;GA;;;{sid})")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        // CreateNamedPipe copies this descriptor. Neither it nor the pipe handle is inherited.
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR(sddl.as_ptr()),
                1,
                &mut descriptor,
                None,
            )?;
            let mut attributes = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: descriptor.0,
                bInheritHandle: false.into(),
            };
            let result = ServerOptions::new()
                .first_pipe_instance(first)
                .max_instances(2)
                .reject_remote_clients(true)
                .create_with_security_attributes_raw(
                    path,
                    (&mut attributes as *mut SECURITY_ATTRIBUTES).cast(),
                );
            LocalFree(Some(HLOCAL(descriptor.0)));
            result
        }
    }

    pub async fn set_enabled(app: &AppHandle, enabled: bool) -> Result<()> {
        let runtime = app.state::<Runtime>();
        let mut listener = runtime.listener.lock().await;
        if enabled && runtime.listening.load(Ordering::Acquire) {
            return Ok(());
        }
        let store = app.state::<Store>();
        if !enabled {
            mcp_queue::set_enabled(&store, false)?;
            runtime.listening.store(false, Ordering::Release);
            if let Some(task) = listener.take() {
                task.abort();
                let _ = task.await;
            }
            return Ok(());
        }
        let pipe = bind(true).map_err(|error| format!("无法启动本机 MCP 监听：{error}"))?;
        mcp_queue::set_enabled(&store, true)?;
        runtime.listening.store(true, Ordering::Release);
        let app = app.clone();
        *listener = Some(tauri::async_runtime::spawn(async move {
            let result = serve(&app, pipe).await;
            app.state::<Runtime>()
                .listening
                .store(false, Ordering::Release);
            report(
                &app,
                result.err().map(|error| format!("MCP 监听已停止：{error}")),
            );
        }));
        runtime.wake.notify_one();
        Ok(())
    }

    pub async fn worker(app: &AppHandle) {
        let runtime = app.state::<Runtime>();
        loop {
            runtime.wake.notified().await;
            while runtime.listening.load(Ordering::Acquire) {
                match mcp_queue::run_next(app).await {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(error) => {
                        report(app, Some(format!("MCP 队列处理失败：{error}")));
                        break;
                    }
                }
            }
        }
    }

    async fn serve(app: &AppHandle, mut pipe: NamedPipeServer) -> io::Result<()> {
        loop {
            let connection = pipe.connect().await;
            // Each new client uses a fresh overlapped I/O handle. Pre-create it so
            // no other process can claim the pipe name between clients.
            let next = bind(false)?;
            match connection {
                Ok(()) => {
                    let _ = timeout(Duration::from_secs(5), serve_one(app, &mut pipe)).await;
                }
                Err(error) if matches!(error.raw_os_error(), Some(232 | 233)) => {}
                Err(error) => return Err(error),
            }
            pipe = next;
        }
    }

    async fn serve_one(app: &AppHandle, pipe: &mut NamedPipeServer) -> io::Result<()> {
        let mut request = vec![];
        BufReader::new(&mut *pipe)
            .take(REQUEST_LIMIT + 1)
            .read_until(b'\n', &mut request)
            .await?;
        let response = if request.last() == Some(&b'\n') && request.len() as u64 <= REQUEST_LIMIT {
            match serde_json::from_slice::<Value>(&request) {
                Ok(value) => match tool(app, text(&value, "tool"), value["arguments"].clone()) {
                    Ok(result) => json!({"result": result}),
                    Err(error) => json!({"error": error}),
                },
                Err(_) => json!({"error": "MCP 请求格式无效"}),
            }
        } else {
            json!({"error": "MCP 请求长度超限或缺少换行"})
        };
        let mut bytes = serde_json::to_vec(&response)?;
        bytes.push(b'\n');
        if bytes.len() as u64 > RESPONSE_LIMIT {
            return Err(io::Error::other("MCP 响应长度超限"));
        }
        pipe.write_all(&bytes).await?;
        // Keep the connection until the client has read the response and closed it.
        let _ = pipe.read(&mut [0]).await;
        Ok(())
    }

    fn tool(app: &AppHandle, name: &str, args: Value) -> Result<Value> {
        let runtime = app.state::<Runtime>();
        if !runtime.listening.load(Ordering::Acquire) {
            return Err("MCP Server 已关闭".into());
        }
        let store = app.state::<Store>();
        match name {
            "list_workspaces" => {
                let doc = store.read()?;
                let workspaces: Vec<_> = doc["workspaces"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|w| json!({"id": w["id"], "name": w["name"]}))
                    .collect();
                Ok(json!({"workspaces": workspaces, "defaults": {
                    "model": doc["settings"]["modelAssignments"]["image"],
                    "apiMode": doc["settings"]["generation"]["apiMode"],
                    "size": "auto", "quality": "auto"
                }}))
            }
            "list_workspace_assets" => mcp_assets::list(&store.read()?, args),
            "submit_generation_batch" => {
                let result = mcp_queue::enqueue(&store, args)?;
                runtime.wake.notify_one();
                Ok(result)
            }
            "get_generation_batch" => mcp_queue::view(&store, text(&args, "batchId")),
            "get_thumbnail" => thumbnail(&store, text(&args, "assetId")),
            _ => Err("未知 MCP 工具".into()),
        }
    }

    fn thumbnail(store: &Store, asset_id: &str) -> Result<Value> {
        let doc = store.read()?;
        let asset = find(&doc, "assets", asset_id)?;
        if !mcp_assets::visible(asset) {
            return Err("此资产不提供 MCP 缩略图".into());
        }
        let root = store.root.canonicalize().map_err(|_| "图库目录不可用")?;
        let cached = read_image_file(&root, "thumbnails", text(asset, "thumbnailPath"), 4 << 20)?;
        let bytes = match cached {
            Some(bytes) => bytes,
            None => {
                // Synced and older imports may only have an original locally.
                let svg = asset["mime"] == "image/svg+xml";
                let limit = if svg { 8 << 20 } else { 128 << 20 };
                let original = read_image_file(&root, "assets", text(asset, "path"), limit)?
                    .ok_or("缩略图和原图均未在本机就绪")?;
                if svg {
                    crate::svg::render(&original)?.2
                } else {
                    original
                }
            }
        };
        let (decoded, _, _) = crate::thumbnails::decode_raster(&bytes)?;
        let preview = if decoded.width().max(decoded.height()) > 384 {
            decoded.thumbnail(384, 384)
        } else {
            decoded
        };
        let mut encoded = io::Cursor::new(Vec::new());
        preview
            .write_to(&mut encoded, image::ImageFormat::WebP)
            .map_err(|_| "无法编码缩略图")?;
        Ok(json!({
            "metadata": {"assetId": asset_id, "title": asset["title"], "width": preview.width(), "height": preview.height()},
            "image": {"type": "image", "mimeType": "image/webp", "data": STANDARD.encode(encoded.into_inner())}
        }))
    }

    fn read_image_file(
        root: &Path,
        directory: &str,
        relative: &str,
        limit: u64,
    ) -> Result<Option<Vec<u8>>> {
        use std::io::Read;
        if relative.is_empty() {
            return Ok(None);
        }
        let relative = Path::new(relative);
        if !relative.starts_with(directory)
            || relative
                .components()
                .any(|c| !matches!(c, std::path::Component::Normal(_)))
        {
            return Err("图片路径无效".into());
        }
        let path = match root.join(relative).canonicalize() {
            Ok(path) => path,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("无法访问本机图片".into()),
        };
        if !path.starts_with(root.join(directory)) {
            return Err("图片路径超出图库目录".into());
        }
        let file = fs::File::open(path).map_err(|_| "无法打开本机图片")?;
        if file.metadata().map_err(|_| "无法读取图片信息")?.len() > limit {
            return Err("图片超过读取上限".into());
        }
        let mut bytes = Vec::new();
        file.take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "无法读取本机图片")?;
        if bytes.len() as u64 > limit {
            return Err("图片超过读取上限".into());
        }
        Ok(Some(bytes))
    }
}
