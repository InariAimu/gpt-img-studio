use crate::store::{find, text, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Default, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    #[default]
    Generated,
    Reference,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Query {
    workspace_id: String,
    #[serde(default)]
    kind: Kind,
    #[serde(default)]
    include_global_references: bool,
    limit: Option<usize>,
    cursor: Option<String>,
}

pub fn visible(asset: &Value) -> bool {
    asset["demo"] != true
        && (asset["sketchSnapshot"] != true
            || asset["isReference"] == true
            || !text(asset, "sketchPromotedAt").is_empty())
}

// Match the workspace gallery, including older results without a local job.
fn generated(asset: &Value) -> bool {
    !text(asset, "sessionId").is_empty()
        && asset["model"] != "本地导入"
        && asset["referenceOnly"] != true
}

fn records<'a>(doc: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    doc[key].as_array().into_iter().flatten()
}

pub fn list(doc: &Value, args: Value) -> Result<Value> {
    let query: Query = serde_json::from_value(args).map_err(|e| format!("无效的资产查询：{e}"))?;
    let limit = query.limit.unwrap_or(20);
    if !(1..=50).contains(&limit) {
        return Err("limit 必须介于 1 和 50 之间".into());
    }
    find(doc, "workspaces", &query.workspace_id)?;
    let sessions: HashMap<_, _> = records(doc, "sessions")
        .map(|s| (text(s, "id"), s))
        .collect();
    let in_workspace = |record: &Value| {
        record["workspaceId"] == query.workspace_id
            || sessions
                .get(text(record, "sessionId"))
                .is_some_and(|s| s["workspaceId"] == query.workspace_id)
    };
    let mut used = HashSet::new();
    if query.kind == Kind::Reference {
        for record in ["sessions", "assets", "jobs"]
            .iter()
            .flat_map(|key| records(doc, key))
            .filter(|r| in_workspace(r))
        {
            used.extend(records(record, "referenceIds").filter_map(Value::as_str));
            if let Some(id) = record["parentAssetId"].as_str() {
                used.insert(id);
            }
        }
    }
    let jobs: HashMap<_, _> = records(doc, "jobs")
        .filter(|job| job["status"] == "completed")
        .flat_map(|job| {
            records(job, "assetIds")
                .filter_map(Value::as_str)
                .map(move |id| (id, job))
        })
        .collect();
    let mut matched: Vec<_> = records(doc, "assets")
        .filter(|asset| {
            let id = text(asset, "id");
            if !visible(asset)
                || id.is_empty()
                || query.cursor.as_deref().is_some_and(|cursor| id <= cursor)
            {
                return false;
            }
            let is_output = generated(asset);
            let is_reference = !is_output || asset["isReference"] == true;
            let is_global = asset["isReference"] == true || text(asset, "workspaceId").is_empty();
            match query.kind {
                Kind::Generated => is_output && in_workspace(asset),
                Kind::Reference => {
                    used.contains(id)
                        || (is_reference
                            && (in_workspace(asset)
                                || (query.include_global_references && is_global)))
                }
            }
        })
        .collect();
    matched.sort_unstable_by_key(|asset| text(asset, "id"));
    let has_more = matched.len() > limit;
    matched.truncate(limit);
    let next = matched
        .last()
        .filter(|_| has_more)
        .map(|asset| text(asset, "id"));
    let assets: Vec<_> = matched
        .iter()
        .map(|asset| {
            let job = jobs.get(text(asset, "id")).copied().unwrap_or(&Value::Null);
            let session_id = [
                text(asset, "sessionId"),
                text(asset, "sourceSessionId"),
                text(job, "sessionId"),
            ]
            .into_iter()
            .find(|id| !id.is_empty())
            .unwrap_or("");
            let session = sessions.get(session_id).copied().unwrap_or(&Value::Null);
            asset_summary(asset, job, session, session_id)
        })
        .collect();
    Ok(json!({"workspaceId": query.workspace_id, "assets": assets, "nextCursor": next}))
}

fn asset_summary(asset: &Value, job: &Value, session: &Value, session_id: &str) -> Value {
    let prompt = [
        text(asset, "submittedPrompt"),
        text(job, "prompt"),
        text(asset, "originalPrompt"),
    ]
    .into_iter()
    .find(|s| !s.is_empty())
    .unwrap_or("");
    let mut chars = prompt.chars();
    let excerpt: String = chars.by_ref().take(8192).collect();
    let refs = asset["referenceIds"]
        .as_array()
        .or_else(|| job["referenceIds"].as_array());
    json!({
        "assetId": asset["id"], "title": asset["title"], "createdAt": asset["createdAt"],
        "sessionId": session_id, "sessionTitle": session["title"], "discarded": session["discarded"] == true,
        "prompt": excerpt, "promptTruncated": chars.next().is_some(), "referenceIds": refs.map(Vec::as_slice).unwrap_or_default()
    })
}
