use crate::{
    provider::{self, GenerationRequest},
    providers, run_generation,
    store::{find, id, now, text, Result, Store},
    QueuedGeneration,
};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::Manager;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Submission {
    client_request_id: String,
    workspace_id: String,
    items: Vec<Prompt>,
    provider_id: Option<String>,
    model_id: Option<String>,
    api_mode: Option<String>,
    size: Option<String>,
    quality: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Prompt {
    title: String,
    prompt: String,
    // Empty inputs must serialize exactly as before for existing request hashes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    reference_ids: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct GenerationConfig {
    image: Value,
    main: Value,
    generation: Value,
    size: String,
    quality: String,
}

impl GenerationConfig {
    fn from_submission(settings: &Value, input: &Submission) -> Result<Self> {
        let mut settings = settings.clone();
        if let Some(mode) = &input.api_mode {
            if !["responses", "images"].contains(&mode.as_str()) {
                return Err("apiMode 必须为 responses 或 images".into());
            }
            settings["generation"]["apiMode"] = json!(mode);
        }
        let mut image = settings["modelAssignments"]["image"].clone();
        if let Some(provider_id) = &input.provider_id {
            image["providerId"] = json!(provider_id);
        }
        if let Some(model_id) = &input.model_id {
            image["modelId"] = json!(model_id);
        }
        let settings = providers::generation_settings(&settings, Some(&image))?;
        if !provider::has_role_key(&settings, "image") {
            return Err("请先为所用模型提供商保存 API Key".into());
        }
        Ok(Self {
            image: settings["modelAssignments"]["image"].clone(),
            main: settings["modelAssignments"]["imageMain"].clone(),
            generation: settings["generation"].clone(),
            size: input.size.clone().unwrap_or_else(|| "auto".into()),
            quality: input.quality.clone().unwrap_or_else(|| "auto".into()),
        })
    }

    pub fn resolve(&self, settings: &Value) -> Result<Value> {
        let mut settings = settings.clone();
        settings["generation"]["apiMode"] = self.generation["apiMode"].clone();
        settings["modelAssignments"]["imageMain"] = self.main.clone();
        let resolved = providers::generation_settings(&settings, Some(&self.image))?;
        if resolved["generation"] != self.generation {
            return Err("排队时的服务地址或模型配置已改变，请重新提交".into());
        }
        Ok(resolved)
    }

    fn request(&self, item: &Item) -> GenerationRequest {
        GenerationRequest {
            session_id: item.session_id.clone(),
            prompt: item.prompt.clone(),
            original_prompt: item.prompt.clone(),
            reference_ids: item.reference_ids.clone(),
            size: self.size.clone(),
            quality: self.quality.clone(),
            complexity: Some("auto".into()),
            moderation: Some("auto".into()),
            background: Some("auto".into()),
            output_format: Some("png".into()),
            output_compression: None,
            image_count: None,
            frame_count: None,
            frame_duration_ms: None,
            context_mode: "new".into(),
            api_mode: self.generation["apiMode"].as_str().map(str::to_owned),
            image_selection: Some(self.image.clone()),
        }
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Queued,
    Running,
    Completed,
    Failed,
    Interrupted,
}

#[derive(Clone, Deserialize, Serialize)]
struct Item {
    job_id: String,
    session_id: String,
    title: String,
    prompt: String,
    #[serde(default)]
    reference_ids: Vec<String>,
    status: Status,
    asset_ids: Vec<String>,
    error: Option<String>,
}

impl Item {
    fn new(prompt: &Prompt) -> Self {
        Self {
            job_id: id(),
            session_id: id(),
            title: prompt.title.trim().into(),
            prompt: prompt.prompt.clone(),
            reference_ids: prompt.reference_ids.clone(),
            status: Status::Queued,
            asset_ids: vec![],
            error: None,
        }
    }

    fn finish(&mut self, job: &Value, error: Option<String>) {
        self.status = match text(job, "status") {
            "completed" => Status::Completed,
            "failed" => Status::Failed,
            "running" => Status::Interrupted,
            _ if error.is_some() => Status::Failed,
            _ => Status::Interrupted,
        };
        self.asset_ids = job["assetIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
        self.error = match self.status {
            Status::Interrupted => Some("上次生成已中断，请核对结果后再提交。".into()),
            Status::Failed => {
                let raw = error.as_deref().unwrap_or_else(|| text(job, "error"));
                let parsed = serde_json::from_str::<Value>(raw).ok();
                Some(
                    parsed
                        .as_ref()
                        .and_then(|v| v["message"].as_str())
                        .unwrap_or(raw)
                        .chars()
                        .take(400)
                        .collect(),
                )
            }
            _ => None,
        };
    }
}

#[derive(Deserialize, Serialize)]
struct Batch {
    id: String,
    workspace_id: String,
    created_at: String,
    config: GenerationConfig,
    items: Vec<Item>,
}

impl Batch {
    fn pending(&self) -> bool {
        self.items
            .iter()
            .any(|i| matches!(i.status, Status::Queued | Status::Running))
    }

    fn view(&self) -> Value {
        let status = if self.items.iter().any(|i| i.status == Status::Running) {
            "running"
        } else if self.pending() {
            "queued"
        } else if self.items.iter().all(|i| i.status == Status::Completed) {
            "completed"
        } else {
            "completed_with_errors"
        };
        let items: Vec<_> = self
            .items
            .iter()
            .map(|i| {
                json!({
                    "jobId": i.job_id, "sessionId": i.session_id, "title": i.title,
                    "status": i.status, "referenceIds": i.reference_ids, "assetIds": i.asset_ids, "error": i.error
                })
            })
            .collect();
        json!({
            "batchId": self.id, "workspaceId": self.workspace_id, "createdAt": self.created_at,
            "status": status, "items": items, "model": self.config.image,
            "apiMode": self.config.generation["apiMode"], "size": self.config.size,
            "quality": self.config.quality
        })
    }
}

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS mcp_settings (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS mcp_batches (
             sequence INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, request_id TEXT UNIQUE NOT NULL,
             request TEXT NOT NULL, pending INTEGER NOT NULL, data TEXT NOT NULL
         );",
    ).map_err(|e| e.to_string())
}

pub fn has_pending(store: &Store) -> Result<bool> {
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    db.query_row("SELECT EXISTS(SELECT 1 FROM mcp_batches WHERE pending=1)", [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

pub fn enabled(store: &Store) -> Result<bool> {
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    db.query_row("SELECT enabled FROM mcp_settings WHERE id=1", [], |r| {
        r.get(0)
    })
    .optional()
    .map(|v| v.unwrap_or(false))
    .map_err(|e| e.to_string())
}

pub fn set_enabled(store: &Store, enabled: bool) -> Result<()> {
    let _op = store.operation()?;
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    db.execute("INSERT INTO mcp_settings VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled", [enabled])
        .map(|_| ()).map_err(|e| e.to_string())
}

fn decode(raw: String) -> Result<Batch> {
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

fn checkpoint(db: &Connection, batch: &Batch) -> Result<()> {
    let data = serde_json::to_string(batch).map_err(|e| e.to_string())?;
    db.execute(
        "UPDATE mcp_batches SET pending=?2, data=?3 WHERE id=?1",
        rusqlite::params![batch.id, batch.pending(), data],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

fn existing(db: &Connection, request_id: &str, request: &str) -> Result<Option<Value>> {
    let row = db
        .query_row(
            "SELECT request, data FROM mcp_batches WHERE request_id=?1",
            [request_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    row.map(|(saved, raw)| {
        if saved != request {
            return Err("clientRequestId 已被另一组参数使用".into());
        }
        Ok(decode(raw)?.view())
    })
    .transpose()
}

pub fn enqueue(store: &Store, args: Value) -> Result<Value> {
    let _op = store.operation()?;
    let input: Submission = serde_json::from_value(args).map_err(|e| e.to_string())?;
    if input.client_request_id.trim().is_empty()
        || input.client_request_id.len() > 128
        || input.items.is_empty()
        || input.items.len() > 32
        || input.items.iter().any(|i| {
            i.title.trim().is_empty()
                || i.title.chars().count() > 80
                || i.prompt.trim().is_empty()
                || i.prompt.len() > 16_000
        })
    {
        return Err(
            "每批需包含请求 ID 和 1–32 项。会话名称最多 80 字符，每条 Prompt 最多 16000 字节。"
                .into(),
        );
    }
    let encoded = serde_json::to_vec(&input).map_err(|e| e.to_string())?;
    let request = format!("{:x}", Sha256::digest(encoded));
    {
        let db = store.connection.lock().map_err(|e| e.to_string())?;
        if let Some(view) = existing(&db, &input.client_request_id, &request)? {
            return Ok(view);
        }
    }
    let doc = store.read()?;
    find(&doc, "workspaces", &input.workspace_id)?;
    for (index, prompt) in input.items.iter().enumerate() {
        provider::reference_files(store, &doc, &prompt.reference_ids, crate::mcp_assets::visible)
            .map_err(|error| format!("第 {} 项：{error}", index + 1))?;
    }
    let config = GenerationConfig::from_submission(&doc["settings"], &input)?;
    let items: Vec<_> = input.items.iter().map(Item::new).collect();
    // Generation options are shared by every item (one independent PNG each).
    provider::validate_generation_options(
        text(&config.generation, "model"),
        text(&config.generation, "apiMode"),
        &config.request(&items[0]),
    )?;
    let batch = Batch {
        id: id(),
        workspace_id: input.workspace_id,
        created_at: now(),
        config,
        items,
    };
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    if let Some(view) = existing(&db, &input.client_request_id, &request)? {
        return Ok(view);
    }
    db.execute(
        "INSERT INTO mcp_batches(id,request_id,request,pending,data) VALUES (?1,?2,?3,1,?4)",
        [
            &batch.id,
            &input.client_request_id,
            &request,
            &serde_json::to_string(&batch).map_err(|e| e.to_string())?,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(batch.view())
}

pub fn view(store: &Store, batch_id: &str) -> Result<Value> {
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    let raw = db
        .query_row(
            "SELECT data FROM mcp_batches WHERE id=?1",
            [batch_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("找不到此生成批次")?;
    Ok(decode(raw)?.view())
}

pub fn recover(store: &Store) -> Result<()> {
    if !has_pending(store)? { return Ok(()); }
    let doc = store.read()?;
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    let mut query = db
        .prepare("SELECT data FROM mcp_batches WHERE pending=1")
        .map_err(|e| e.to_string())?;
    let rows = query
        .query_map([], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let mut changed = vec![];
    for row in rows {
        let mut batch = decode(row.map_err(|e| e.to_string())?)?;
        let mut interrupted = false;
        for item in &mut batch.items {
            if item.status == Status::Running {
                let job = find(&doc, "jobs", &item.job_id).unwrap_or(&Value::Null);
                item.finish(job, None);
                interrupted = true;
            }
        }
        if interrupted {
            changed.push(batch);
        }
    }
    for batch in changed {
        checkpoint(&db, &batch)?;
    }
    Ok(())
}

fn next(store: &Store) -> Result<Option<(Batch, usize)>> {
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    let raw: Option<String> = db
        .query_row(
            "SELECT data FROM mcp_batches WHERE pending=1 ORDER BY sequence LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some(raw) = raw else { return Ok(None) };
    let mut batch = decode(raw)?;
    if batch
        .items
        .iter()
        .any(|item| item.status == Status::Running)
    {
        return Err("上一项的队列状态未能写入，请重启以恢复".into());
    }
    let index = batch
        .items
        .iter()
        .position(|i| i.status == Status::Queued)
        .ok_or("无法恢复队列，请重启应用")?;
    batch.items[index].status = Status::Running;
    checkpoint(&db, &batch)?;
    Ok(Some((batch, index)))
}

pub async fn run_next(app: &tauri::AppHandle) -> Result<bool> {
    let store = app.state::<Store>();
    let _op = store.operation()?;
    let Some((mut batch, index)) = next(&store)? else {
        return Ok(false);
    };
    let item = &batch.items[index];
    let run = run_generation(
        app,
        &store,
        batch.config.request(item),
        Some(QueuedGeneration {
            workspace_id: &batch.workspace_id,
            title: &item.title,
            config: &batch.config,
        }),
        &item.job_id,
        None,
    )
    .await;
    let (job, error) = match run {
        Ok(mut result) => (result["job"].take(), None),
        Err(error) => (find(&store.read()?, "jobs", &item.job_id).cloned().unwrap_or(Value::Null), Some(error)),
    };
    batch.items[index].finish(&job, error);
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    checkpoint(&db, &batch)?;
    Ok(true)
}
