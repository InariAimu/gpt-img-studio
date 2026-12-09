use crate::store::{find, id, list_mut, text, Result, Store};
use image::{AnimationDecoder, DynamicImage, ImageDecoder, ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeSet, HashMap},
    fs,
    io::{Cursor, Read, Write},
    path::PathBuf,
};
use tauri::{AppHandle, Manager};

const QUALITIES: [u8; 5] = [60, 75, 85, 90, 95];
// Limit full-resolution workers when the user switches between settings rapidly.
static PREVIEW_WORKER: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
static ESTIMATE_WORKER: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Webp,
    Jpeg,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Variant {
    format: Format,
    quality: Option<u8>, // None selects lossless WebP.
    background: Option<[u8; 3]>,
}

struct Source {
    pixels: RgbaImage,
    transparent: bool,
    eight_bit: bool,
    bytes: u64,
}

fn is_animated(bytes: &[u8], format: ImageFormat) -> Result<bool> {
    let input = Cursor::new(bytes);
    match format {
        ImageFormat::Png => image::codecs::png::PngDecoder::new(input)
            .and_then(|d| d.is_apng())
            .map_err(|e| e.to_string()),
        ImageFormat::WebP => image::codecs::webp::WebPDecoder::new(input)
            .map(|decoder| decoder.has_animation()).map_err(|e| e.to_string()),
        ImageFormat::Gif => {
            let decoder = image::codecs::gif::GifDecoder::new(input).map_err(|e| e.to_string())?;
            let (w, h) = decoder.dimensions();
            if u64::from(w) * u64::from(h) > 50_000_000 { return Err("图片超过 5000 万像素".into()); }
            let mut frames = decoder.into_frames();
            frames.next().transpose().map_err(|e| e.to_string())?;
            Ok(frames.next().transpose().map_err(|e| e.to_string())?.is_some())
        }
        ImageFormat::Jpeg => Ok(false),
        _ => Err("不支持的图片格式".into()),
    }
}

fn decode(bytes: &[u8]) -> Result<Source> {
    let format = image::guess_format(bytes).map_err(|e| e.to_string())?;
    if !matches!(format, ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP) {
        return Err("可转换静态 PNG、JPEG 和 WebP 原图".into());
    }
    if is_animated(bytes, format)? {
        return Err("这是一张动图，请使用导出原图保留全部帧".into());
    }
    decode_static(bytes, format)
}

fn decode_static(bytes: &[u8], format: ImageFormat) -> Result<Source> {
    let mut decoder = image::ImageReader::with_format(Cursor::new(bytes), format)
        .into_decoder()
        .map_err(|e| e.to_string())?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > 50_000_000 {
        return Err("图片超过 5000 万像素".into());
    }
    let eight_bit = decoder.color_type().bits_per_pixel()
        <= u16::from(decoder.color_type().channel_count()) * 8;
    let orientation = decoder.orientation().map_err(|e| e.to_string())?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    img.apply_orientation(orientation);
    let transparent_16 = match &img {
        DynamicImage::ImageRgba16(pixels) => pixels.pixels().any(|p| p[3] < u16::MAX),
        DynamicImage::ImageLumaA16(pixels) => pixels.pixels().any(|p| p[1] < u16::MAX),
        _ => false,
    };
    let pixels = img.into_rgba8();
    let transparent = transparent_16 || pixels.pixels().any(|p| p[3] < 255);
    Ok(Source {
        pixels,
        transparent,
        eight_bit,
        bytes: bytes.len() as u64,
    })
}

impl Source {
    fn webp(&self, quality: Option<u8>) -> Result<Vec<u8>> {
        self.encode(&Variant { format: Format::Webp, quality, background: None })
    }

    fn encode(&self, variant: &Variant) -> Result<Vec<u8>> {
        if variant.quality.is_some_and(|q| !QUALITIES.contains(&q)) {
            return Err("压缩质量档位无效".into());
        }
        let (w, h) = self.pixels.dimensions();
        match variant.format {
            Format::Webp => {
                if variant.quality.is_none() && !self.eight_bit {
                    return Err("无损 WebP 仅支持 8 位源图".into());
                }
                let mut config = webp::WebPConfig::new().map_err(|_| "WebP 编码器不可用")?;
                config.quality = variant.quality.unwrap_or(75) as f32;
                config.lossless = i32::from(variant.quality.is_none());
                config.exact = 1;
                webp::Encoder::from_rgba(&self.pixels, w, h)
                    .encode_advanced(&config)
                    .map(|buf| buf.to_vec())
                    .map_err(|e| format!("WebP 编码失败：{e:?}"))
            }
            Format::Jpeg => {
                let quality = variant.quality.ok_or("请选择 JPEG 质量")?;
                if self.transparent && variant.background.is_none() {
                    return Err("透明图片需要先选择合成底色才能转换为 JPEG".into());
                }
                let bg = variant.background.unwrap_or([255; 3]);
                let mut rgb = Vec::with_capacity(self.pixels.len() / 4 * 3);
                for p in self.pixels.pixels() {
                    let alpha = u32::from(p[3]);
                    for i in 0..3 {
                        rgb.push(
                            ((u32::from(p[i]) * alpha + u32::from(bg[i]) * (255 - alpha) + 127)
                                / 255) as u8,
                        );
                    }
                }
                let mut bytes = Vec::new();
                image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, quality)
                    .encode(&rgb, w, h, image::ExtendedColorType::Rgb8)
                    .map_err(|e| e.to_string())?;
                Ok(bytes)
            }
        }
    }
}

pub(crate) fn clipboard_reference(bytes: Vec<u8>) -> Result<Vec<u8>> {
    let format = image::guess_format(&bytes).map_err(|e| e.to_string())?;
    if is_animated(&bytes, format)? { return Ok(bytes); }
    decode_static(&bytes, format)?.webp(Some(85))
}

#[tauri::command]
pub async fn clipboard_png(app: AppHandle, asset_id: String) -> Result<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let doc = crate::task_history::read_active_document(&store)?;
        let asset = find(&doc, "assets", &asset_id)?;
        if asset["demo"] == true {
            return crate::svg::render(&crate::bundled_sample(&app, asset)?)
                .map(|(_, _, png)| tauri::ipc::Response::new(png));
        }
        let mut bytes = Vec::new();
        fs::File::open(store.asset_path(asset)?).and_then(|file| file.take(128 * 1024 * 1024 + 1).read_to_end(&mut bytes))
            .map_err(|e| e.to_string())?;
        if bytes.len() > 128 * 1024 * 1024 { return Err("单张图片不能超过 128 MiB".into()); }
        if text(asset, "mime") == "image/svg+xml" {
            return crate::svg::render(&bytes).map(|(_, _, png)| tauri::ipc::Response::new(png));
        }
        let format = image::guess_format(&bytes).map_err(|e| e.to_string())?;
        let source = decode_static(&bytes, format)?;
        let mut png = Cursor::new(Vec::new());
        source.pixels.write_to(&mut png, ImageFormat::Png).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(png.into_inner()))
    }).await.map_err(|e| e.to_string())?
}

/// Only inspect headers here; opening an image menu should not decode an entire stack.
#[tauri::command]
pub async fn convertible_assets(app: AppHandle, asset_ids: Vec<String>) -> Result<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let doc = crate::task_history::read_active_document(&store)?;
        let requested: BTreeSet<_> = asset_ids.into_iter().collect();
        let mut supported = Vec::new();
        for asset in doc["assets"].as_array().into_iter().flatten() {
            let id = text(asset, "id");
            if !requested.contains(id) || asset["demo"] == true { continue; }
            let Ok(path) = store.asset_path(asset) else { continue };
            let Ok(file) = fs::File::open(path) else { continue };
            let reader = std::io::BufReader::new(file);
            let convertible = match text(asset, "mime") {
                "image/jpeg" => true,
                "image/png" => image::codecs::png::PngDecoder::new(reader)
                    .and_then(|d| d.is_apng()).is_ok_and(|animated| !animated),
                "image/webp" => image::codecs::webp::WebPDecoder::new(reader)
                    .is_ok_and(|d| !d.has_animation()),
                _ => false,
            };
            if convertible { supported.push(id.to_owned()); }
        }
        Ok(supported)
    }).await.map_err(|e| e.to_string())?
}

pub(crate) fn lossless_webp_from_png(bytes: &[u8]) -> Result<Vec<u8>> {
    if image::guess_format(bytes).ok() != Some(ImageFormat::Png) {
        return Err("服务未返回无损 WebP 所需的 PNG 原图".into());
    }
    decode(bytes)?.webp(None)
}

fn load(store: &Store, asset_id: &str, source_path: &str) -> Result<(Value, Source)> {
    let doc = store.read()?;
    let asset = find(&doc, "assets", asset_id)?;
    if text(asset, "path") != source_path {
        return Err("原图已变更，请重新打开转换面板".into());
    }
    let mut bytes = Vec::new();
    {
        let _op = store.operation()?;
        fs::File::open(store.asset_path(asset)?)
            .and_then(|file| file.take(128 * 1024 * 1024 + 1).read_to_end(&mut bytes))
            .map_err(|e| e.to_string())?;
    }
    if bytes.len() > 128 * 1024 * 1024 {
        return Err("图片超过 128 MiB".into());
    }
    let fn_hash = studio_sync::blob_name(source_path)?
        .split('.')
        .next()
        .unwrap_or("");
    if format!("{:x}", Sha256::digest(&bytes)) != fn_hash {
        return Err("原图内容校验失败，请重新同步或恢复原件".into());
    }
    Ok((doc, decode(&bytes)?))
}

fn uses_input(record: &Value, ids: &BTreeSet<String>) -> bool {
    ids.contains(text(record, "parentAssetId"))
        || ids.contains(text(record, "assetId"))
        || record["referenceIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .any(|v| ids.contains(v))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Usage {
    sessions: BTreeSet<String>,
    copies: BTreeSet<String>,
    direct: bool,
    other_files: bool,
    token: String,
}
fn usage(doc: &Value, asset: &Value) -> Usage {
    let source_id = text(asset, "id");
    let copies: BTreeSet<String> = doc["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|a| {
            a["referenceOnly"] == true
                && text(a, "referenceSourceId") == source_id
                && a["path"] == asset["path"]
                && text(a, "id") != source_id
        })
        .map(|a| text(a, "id").to_owned())
        .collect();
    let selected = BTreeSet::from([source_id.to_owned()]);
    let mut ids = copies.clone();
    ids.insert(source_id.to_owned());
    let mut direct = asset["isReference"] == true;
    let mut sessions = BTreeSet::new();
    let mut links = Vec::new();
    for key in ["sessions", "assets", "jobs", "presets"] {
        for record in doc[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|r| uses_input(r, &ids))
        {
            direct |= uses_input(record, &selected);
            let session = if key == "sessions" {
                text(record, "id")
            } else {
                text(record, "sessionId")
            };
            if !session.is_empty() {
                sessions.insert(session.to_owned());
            }
            links.push((key, text(record, "id")));
        }
    }
    let other_files = doc["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|a| a["path"] == asset["path"] && !ids.contains(text(a, "id")))
        || doc["sketches"].as_array().into_iter().flatten().any(|s| {
            ["previewPath", "documentPath"]
                .iter()
                .any(|k| s[*k] == asset["path"])
        });
    let token = format!(
        "{:x}",
        Sha256::digest(json!([asset["path"], copies, links, direct, other_files]).to_string())
    );
    Usage {
        sessions,
        copies,
        direct,
        other_files,
        token,
    }
}

fn rewrite_input(record: &mut Value, from: &str, to: &str) {
    for field in ["parentAssetId", "assetId"] {
        if record[field] == from {
            record[field] = json!(to);
        }
    }
    for item in record["referenceIds"].as_array_mut().into_iter().flatten() {
        if *item == from {
            *item = json!(to);
        }
    }
}

fn replace_records(
    doc: &mut Value,
    old: &Value,
    new: &Value,
    usage: &Usage,
    update: bool,
) -> Result<()> {
    let asset_id = text(old, "id");
    if !update && (usage.direct || !usage.copies.is_empty()) {
        let mut snapshot = old.clone();
        let snapshot_id = id();
        snapshot["id"] = json!(snapshot_id);
        snapshot["sessionId"] = json!("");
        snapshot["referenceOnly"] = json!(true);
        if !text(old, "sessionId").is_empty() {
            snapshot["sourceSessionId"] = old["sessionId"].clone();
        }
        snapshot
            .as_object_mut()
            .unwrap()
            .remove("referenceSourceId");
        for key in ["sessions", "assets", "jobs", "presets"] {
            for record in list_mut(doc, key)? {
                rewrite_input(record, asset_id, &snapshot_id);
                if key == "assets" && usage.copies.contains(text(record, "id")) {
                    record["referenceSourceId"] = json!(snapshot_id);
                }
            }
        }
        list_mut(doc, "assets")?.push(snapshot);
    }
    for asset in list_mut(doc, "assets")? {
        let selected = text(asset, "id") == asset_id;
        if selected || (update && usage.copies.contains(text(asset, "id"))) {
            for field in [
                "path",
                "mime",
                "thumbnailPath",
                "width",
                "height",
                "fileSizeBytes",
            ] {
                asset[field] = new[field].clone();
            }
            // A converted sketch reference is no longer the immutable PNG for this revision.
            for field in [
                "sketchId",
                "sketchRevision",
                "sketchSnapshot",
                "sketchPromotedAt",
            ] {
                asset.as_object_mut().unwrap().remove(field);
            }
            if selected {
                asset.as_object_mut().unwrap().remove("referenceSourceId");
                if !update && usage.direct {
                    asset["isReference"] = json!(false);
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn asset_file_sizes(
    app: AppHandle,
    asset_ids: Option<BTreeSet<String>>,
) -> Result<HashMap<String, u64>> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let doc = crate::task_history::read_active_document(&store)?;
        let mut sizes = HashMap::new();
        for asset in doc["assets"].as_array().into_iter().flatten() {
            let path = text(asset, "path");
            if asset["demo"] == true
                || sizes.contains_key(path)
                || asset_ids
                    .as_ref()
                    .is_some_and(|ids| !ids.contains(text(asset, "id")))
            {
                continue;
            }
            if let Ok(meta) = store
                .asset_path(asset)
                .and_then(|p| p.metadata().map_err(|e| e.to_string()))
            {
                if meta.is_file() {
                    sizes.insert(path.to_owned(), meta.len());
                }
            }
        }
        Ok(sizes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn inspect_conversion(
    app: AppHandle,
    asset_id: String,
    source_path: String,
) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let store=app.state::<Store>();
        let (doc,src)=load(&store,&asset_id,&source_path)?;
        let mut refs=usage(&doc,find(&doc,"assets",&asset_id)?);
        let db=store.connection.lock().map_err(|e|e.to_string())?;
        refs.other_files |= crate::gallery_import::unfinished_files(&db)?.contains(&source_path);
        Ok(json!({"bytes":src.bytes,"width":src.pixels.width(),"height":src.pixels.height(),"transparent":src.transparent,"eightBit":src.eight_bit,"usage":refs}))
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn conversion_estimates(
    app: AppHandle,
    asset_id: String,
    source_path: String,
    format: Format,
    background: Option<[u8; 3]>,
) -> Result<Value> {
    let _worker = ESTIMATE_WORKER.acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let (_, src) = load(&app.state::<Store>(), &asset_id, &source_path)?;
        let mut sizes = json!({});
        for quality in QUALITIES
            .into_iter()
            .map(Some)
            .chain((format == Format::Webp && src.eight_bit).then_some(None))
        {
            let key = quality
                .map(|q| q.to_string())
                .unwrap_or_else(|| "lossless".into());
            sizes[key] = json!(src
                .encode(&Variant {
                    format,
                    quality,
                    background
                })?
                .len());
        }
        Ok(sizes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn conversion_preview(
    app: AppHandle,
    asset_id: String,
    source_path: String,
    variant: Variant,
) -> Result<tauri::ipc::Response> {
    let _worker = PREVIEW_WORKER.acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let (_, src) = load(&app.state::<Store>(), &asset_id, &source_path)?;
        src.encode(&variant).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_conversion(
    app: AppHandle,
    asset_id: String,
    source_path: String,
    variant: Variant,
    destination: Option<PathBuf>,
    no_overwrite: Option<bool>,
    update_references: bool,
    token: String,
) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let store = app.state::<Store>();
        let (_, src) = load(&store, &asset_id, &source_path)?;
        let bytes = src.encode(&variant)?;
        if let Some(dest) = destination {
            let _op = store.operation()?;
            let parent = dest
                .parent()
                .ok_or("导出路径无效")?
                .canonicalize()
                .map_err(|e| e.to_string())?;
            if !dest.is_absolute()
                || parent.starts_with(store.root.canonicalize().map_err(|e| e.to_string())?)
            {
                return Err("请选择图库目录以外的导出位置".into());
            }
            let extension = dest
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !matches!(
                (variant.format, extension.as_str()),
                (Format::Webp, "webp") | (Format::Jpeg, "jpg" | "jpeg")
            ) {
                return Err("文件扩展名与所选格式不匹配".into());
            }
            let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
            file.write_all(&bytes)
                .and_then(|_| file.as_file().sync_all())
                .map_err(|e| e.to_string())?;
            if no_overwrite == Some(true) {
                file.persist_noclobber(dest).map_err(|e| format!("无法创建转换副本（同名文件会保留）：{e}"))?;
            } else {
                file.persist(dest).map_err(|e| e.to_string())?;
            }
            return Ok(Value::Null);
        }
        if bytes.len() as u64 >= src.bytes {
            return Err("转换后的文件没有变小，请选择其他质量或另存为副本".into());
        }
        let document = store.convert_recycling(&asset_id, |doc| {
            let old = find(doc, "assets", &asset_id)?.clone();
            let uses = usage(doc, &old);
            if text(&old, "path") != source_path || uses.token != token {
                return Err("图片或引用已变化，请重新打开转换面板".into());
            }
            let new = store.save_image(&bytes, text(&old, "title"))?;
            replace_records(doc, &old, &new, &uses, update_references)
        })?;
        Ok(crate::changed(&app, document))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webp_clipboard_keeps_alpha_and_animated_frames() {
        let pixels = RgbaImage::from_fn(32, 24, |x, y| image::Rgba([x as u8 * 7, y as u8 * 9, 120, x as u8 * 8]));
        let mut png = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(pixels.clone()).write_to(&mut png, ImageFormat::Png).unwrap();
        let png = png.into_inner();
        let pasted = clipboard_reference(png.clone()).unwrap();
        assert_eq!(image::guess_format(&pasted).unwrap(), ImageFormat::WebP);
        assert_eq!(pasted, decode(&png).unwrap().webp(Some(85)).unwrap());
        let converted = decode(&pasted).unwrap().pixels;
        assert_eq!(converted.dimensions(), pixels.dimensions());
        assert!(converted.pixels().zip(pixels.pixels()).all(|(a,b)| a[3] == b[3]));
        let lossless = lossless_webp_from_png(&png).unwrap();
        assert_eq!(decode(&lossless).unwrap().pixels, pixels);
        assert!(lossless_webp_from_png(&pasted).is_err());

        let mut gif = Vec::new();
        {
            let mut encoder = image::codecs::gif::GifEncoder::new(&mut gif);
            for value in [0, 255] {
                encoder.encode_frame(image::Frame::new(RgbaImage::from_pixel(8, 8, image::Rgba([value, 0, 0, 255])))).unwrap();
            }
        }
        assert_eq!(clipboard_reference(gif.clone()).unwrap(), gif);
    }

    #[test]
    fn transparent_pixels_require_an_explicit_jpeg_background_and_survive_lossless_webp() {
        let src = Source {
            pixels: RgbaImage::from_pixel(8, 8, image::Rgba([17, 35, 91, 0])),
            transparent: true,
            eight_bit: true,
            bytes: 512,
        };
        let mut jpeg = Variant {
            format: Format::Jpeg,
            quality: Some(85),
            background: None,
        };
        assert!(src.encode(&jpeg).is_err());
        jpeg.background = Some([255; 3]);
        assert_eq!(
            decode(&src.encode(&jpeg).unwrap()).unwrap().pixels[(0, 0)].0,
            [255; 4]
        );
        let webp = Variant {
            format: Format::Webp,
            quality: None,
            background: None,
        };
        assert_eq!(
            decode(&src.encode(&webp).unwrap()).unwrap().pixels,
            src.pixels
        );
    }

    #[test]
    fn reimporting_an_original_after_compression_uses_its_own_pixels() {
        let mut doc = json!({"assets":[{"id":"hash","path":"assets/converted.jpg"}],
            "sessions":[{"id":"s","referenceIds":[]}]});
        let original = json!({"id":"hash","path":"assets/original.png","sessionId":""});
        let inserted = crate::store::insert_imports(
            &mut doc,
            vec![original.clone(), original.clone()],
            Some("s"),
        )
        .unwrap();
        assert_ne!(inserted[0], "hash");
        assert_eq!(inserted[0], inserted[1]);
        assert_eq!(
            crate::store::insert_imports(&mut doc, vec![original], Some("s")).unwrap()[0],
            inserted[0]
        );
        assert_eq!(doc["sessions"][0]["referenceIds"], json!([inserted[0]]));
        assert_eq!(
            find(&doc, "assets", &inserted[0]).unwrap()["path"],
            "assets/original.png"
        );
    }

    #[test]
    fn reference_choice_preserves_output_identity_and_independent_shared_files() {
        let original = json!({"id":"result","path":"assets/old.png","mime":"image/png","sessionId":"owner","isReference":true});
        let base = json!({"sessions":[{"id":"edit","referenceIds":["result","copy"]}],
            "jobs":[{"id":"j","sessionId":"owner","assetIds":["result"]},{"id":"failed","sessionId":"edit","referenceIds":["result"]}],
            "assets":[original,{"id":"copy","referenceOnly":true,"referenceSourceId":"result","path":"assets/old.png"},
                {"id":"unrelated","path":"assets/old.png"}],"presets":[{"id":"preset","assetId":"result","referenceIds":["result"]}]});
        let new = json!({"path":"assets/new.webp","mime":"image/webp","width":8,"height":8,"fileSizeBytes":123});
        for update in [false, true] {
            let mut doc = base.clone();
            let links = usage(&doc, &original);
            assert!(links.sessions.contains("edit") && links.other_files);
            replace_records(&mut doc, &original, &new, &links, update).unwrap();
            assert_eq!(doc["jobs"][0]["assetIds"], json!(["result"]));
            assert_eq!(find(&doc, "assets", "result").unwrap()["path"], new["path"]);
            let input = &doc["sessions"][0]["referenceIds"][0];
            assert_eq!(doc["jobs"][1]["referenceIds"][0], *input);
            assert_eq!(doc["presets"][0]["assetId"], *input);
            let expected = if update {
                &new["path"]
            } else {
                &original["path"]
            };
            assert_eq!(
                &find(&doc, "assets", input.as_str().unwrap()).unwrap()["path"],
                expected
            );
            assert_eq!(&find(&doc, "assets", "copy").unwrap()["path"], expected);
            assert_eq!(
                find(&doc, "assets", "unrelated").unwrap()["path"],
                original["path"]
            );
        }
    }
}
