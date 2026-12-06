use crate::store::{Result, Store};
use rusqlite::{params, Connection, Transaction, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

const PAGE_SIZE: i64 = 20;

pub fn init(db: &Connection) -> rusqlite::Result<()> {
    let tx = Transaction::new_unchecked(db, TransactionBehavior::Immediate)?;
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name='generation_task_history' AND type='table')",
        [], |r| r.get(0),
    )?;
    if !exists {
        tx.execute_batch(include_str!("task_history.sql"))?;
    }
    tx.commit()
}

// Older results kept the API type on the job only. Enrich the view without rewriting user data.
fn results_missing_mode(document: &mut Value) -> std::collections::HashMap<String, &mut Value> {
    document.get_mut("assets").and_then(Value::as_array_mut).into_iter().flatten()
        .filter(|asset| asset["apiMode"].is_null() && asset["demo"] != true && !crate::store::text(asset, "sessionId").is_empty())
        .map(|asset| (crate::store::text(asset, "id").to_owned(), asset)).collect()
}

pub fn bootstrap_document(store: &Store) -> Result<Value> {
    let mut document = ui_document(read_active_document(store)?);
    let mut missing = results_missing_mode(&mut document);
    if !missing.is_empty() {
        let db = store.connection.lock().map_err(|e| e.to_string())?;
        let mut stmt = db.prepare(
            "SELECT a.value, json_extract(j.data,'$.apiMode') FROM generation_task_history j, json_each(j.data,'$.assetIds') a
             WHERE j.status='completed' AND json_extract(j.data,'$.apiMode') IN ('images','responses')"
        ).map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(|e| e.to_string())?;
        for row in rows {
            let (id, mode) = row.map_err(|e| e.to_string())?;
            if let Some(asset) = missing.remove(&id) { asset["apiMode"] = json!(mode); }
        }
    }
    Ok(document)
}

/// Broadcast only the running count. Task pages and open sessions fetch their own records.
pub fn ui_document(mut document: Value) -> Value {
    let running = document["jobs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|job| job["status"] == "running")
        .count();
    let jobs = document["jobs"].take();
    let mut recorded = jobs.as_array().into_iter().flatten().filter(|job| job["apiMode"].is_string()).peekable();
    if recorded.peek().is_some() {
        let mut missing = results_missing_mode(&mut document);
        for job in recorded {
            if missing.is_empty() { break; }
            for id in job["assetIds"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                if let Some(asset) = missing.remove(id) { asset["apiMode"] = job["apiMode"].clone(); }
            }
        }
    }
    document["jobs"] = json!([]);
    document["runningJobCount"] = json!(running);
    document
}

// Startup recovery and the native taskbar only need active IDs and their status.
pub fn read_active_document(store: &Store) -> Result<Value> {
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    let data: String = db
        .query_row(
            "SELECT json_set(document, '$.jobs', (SELECT json_group_array(json_object('id',id,'status',status))
         FROM generation_task_history WHERE status='running')) FROM studio_state WHERE id=1",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    serde_json::from_str(&data).map_err(|e| e.to_string())
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskTab {
    All,
    Generation,
    Gallery,
}

fn page(db: &Connection, tab: TaskTab, requested: u32) -> Result<Value> {
    let tx = db.unchecked_transaction().map_err(|e| e.to_string())?;
    let (count_sql, keys_sql) = match tab {
        TaskTab::Generation => ("SELECT COUNT(*) FROM generation_task_history",
            "SELECT id, 0 FROM generation_task_history ORDER BY created_at DESC, id LIMIT ?1 OFFSET ?2"),
        TaskTab::Gallery => ("SELECT COUNT(*) FROM gallery_import_tasks",
            "SELECT id, 1 FROM gallery_import_tasks ORDER BY created_at DESC, id LIMIT ?1 OFFSET ?2"),
        TaskTab::All => ("SELECT (SELECT COUNT(*) FROM generation_task_history) + (SELECT COUNT(*) FROM gallery_import_tasks)",
            "SELECT id, 0 AS kind, created_at FROM generation_task_history
                UNION ALL SELECT id, 1 AS kind, created_at FROM gallery_import_tasks
             ORDER BY created_at DESC, id LIMIT ?1 OFFSET ?2"),
    };
    let total: i64 = tx
        .query_row(count_sql, [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let page = i64::from(requested).clamp(1, ((total + PAGE_SIZE - 1) / PAGE_SIZE).max(1));
    let mut rows = Vec::new();
    {
        let mut keys = tx.prepare(keys_sql).map_err(|e| e.to_string())?;
        let mut generation = tx
            .prepare("SELECT data FROM generation_task_history WHERE id=?1")
            .map_err(|e| e.to_string())?;
        let mut gallery = tx
            .prepare("SELECT data FROM gallery_import_tasks WHERE id=?1")
            .map_err(|e| e.to_string())?;
        let ids = keys
            .query_map(params![PAGE_SIZE, (page - 1) * PAGE_SIZE], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))
            })
            .map_err(|e| e.to_string())?;
        for item in ids {
            let (id, is_gallery) = item.map_err(|e| e.to_string())?;
            let query = if is_gallery {
                &mut gallery
            } else {
                &mut generation
            };
            let data: String = query
                .query_row([id], |r| r.get(0))
                .map_err(|e| e.to_string())?;
            let record: Value = serde_json::from_str(&data).map_err(|e| e.to_string())?;
            rows.push(if is_gallery {
                json!({"kind":"gallery", "task":crate::gallery_import::task_view(&record)})
            } else {
                json!({"kind":"generation", "job":record})
            });
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(json!({"page":page, "total":total, "pageSize":PAGE_SIZE, "rows":rows}))
}

#[tauri::command]
pub async fn task_page(store: State<'_, Store>, tab: TaskTab, page_number: u32) -> Result<Value> {
    page(
        &*store.connection.lock().map_err(|e| e.to_string())?,
        tab,
        page_number,
    )
}

#[tauri::command]
pub async fn session_jobs(store: State<'_, Store>, session_id: String) -> Result<Vec<Value>> {
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    let mut stmt = db
        .prepare(
            "SELECT data FROM generation_task_history WHERE session_id=?1 ORDER BY created_at, id",
        )
        .map_err(|e| e.to_string())?;
    let data = stmt
        .query_map([session_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    data.map(|r| serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string()))
        .collect()
}

#[tauri::command]
pub async fn job_reference_ids(
    store: State<'_, Store>,
    session_ids: Vec<String>,
) -> Result<Vec<String>> {
    let db = store.connection.lock().map_err(|e| e.to_string())?;
    let mut stmt = db.prepare("SELECT DISTINCT ref.value FROM generation_task_history AS task, json_each(task.data, '$.referenceIds') AS ref
        WHERE task.session_id IN (SELECT value FROM json_each(?1)) AND ref.type='text'").map_err(|e| e.to_string())?;
    let ids = stmt
        .query_map([json!(session_ids).to_string()], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    ids.collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn global_updates_send_activity_without_task_records() {
        let view = ui_document(json!({"revision":7, "jobs":[
            {"id":"old","status":"completed","prompt":"old prompt"},
            {"id":"current","status":"running","prompt":"current prompt"}
        ]}));
        assert_eq!(view, json!({"revision":7, "jobs":[], "runningJobCount":1}));
    }

    #[test]
    fn legacy_jobs_and_imports_share_pages_and_follow_transactional_edits() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE studio_state(id INTEGER PRIMARY KEY, document TEXT NOT NULL)",
        )
        .unwrap();
        crate::gallery_import::init(&db).unwrap();
        let jobs: Vec<_> = (0..41)
            .map(|i| json!({"id":format!("j{i:02}"),"createdAt":"now","status":"completed"}))
            .collect();
        db.execute(
            "INSERT INTO studio_state VALUES(1, ?1)",
            [json!({"jobs":jobs}).to_string()],
        )
        .unwrap();
        db.execute(
            "INSERT INTO gallery_import_tasks VALUES('import','newer',?1)",
            [
                json!({"id":"import","createdAt":"newer","items":[],"config":{"private":"local"}})
                    .to_string(),
            ],
        )
        .unwrap();
        init(&db).unwrap();
        init(&db).unwrap();
        let first = page(&db, TaskTab::All, 1).unwrap();
        let second = page(&db, TaskTab::All, 2).unwrap();
        let last = page(&db, TaskTab::All, 999).unwrap();
        assert_eq!(first["total"], 42);
        assert_eq!(first["rows"].as_array().unwrap().len(), 20);
        assert_eq!(second["rows"][0]["job"]["id"], "j20");
        assert_eq!(last["page"], 3);
        assert_eq!(last["rows"].as_array().unwrap().len(), 2);
        assert_eq!(last["rows"][1]["task"]["id"], "import");
        assert!(last["rows"][1]["task"].get("config").is_none());
        assert_eq!(page(&db, TaskTab::Gallery, 1).unwrap()["total"], 1);
        assert_eq!(page(&db, TaskTab::Generation, 1).unwrap()["total"], 41);
        db.execute_batch(
            "BEGIN; UPDATE studio_state SET document=json_set(document,'$.jobs',json_array());",
        )
        .unwrap();
        let changed_count: i64 = db
            .query_row("SELECT count(*) FROM generation_task_history", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(changed_count, 0);
        db.execute_batch("ROLLBACK; UPDATE studio_state SET document=json_set(document, '$.jobs[0].status', 'running');").unwrap();
        assert_eq!(
            page(&db, TaskTab::Generation, 1).unwrap()["rows"][0]["job"]["status"],
            "running"
        );
        db.execute_batch("UPDATE studio_state SET document=json_remove(document, '$.jobs[0]');")
            .unwrap();
        let reduced = page(&db, TaskTab::Generation, 3).unwrap();
        assert_eq!(reduced["page"], 2);
        assert_eq!(reduced["total"], 40);
    }
}
