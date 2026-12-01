#[cfg(windows)]
#[path = "../mcp_pipe.rs"]
mod mcp_pipe;

#[cfg(not(windows))]
fn main() {
    eprintln!("GPT Image Studio MCP Server requires Windows.");
    std::process::exit(1);
}

#[cfg(windows)]
fn main() -> std::io::Result<()> {
    use bridge::{dispatch, read_frame};
    use mcp_pipe::REQUEST_LIMIT;
    use serde_json::json;
    use std::io::{self, Write};

    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    while let Some(line) = read_frame(&mut stdin, REQUEST_LIMIT)? {
        let response = match serde_json::from_slice(&line) {
            Ok(request) => dispatch(request),
            Err(_) => Some(json!({"jsonrpc": "2.0", "id": null, "error": {
                "code": -32700, "message": "Invalid JSON"
            }})),
        };
        if let Some(response) = response {
            serde_json::to_writer(&mut stdout, &response)?;
            stdout.write_all(b"\n")?;
            stdout.flush()?;
        }
    }
    Ok(())
}

#[cfg(windows)]
mod bridge {
    use crate::mcp_pipe::{self, RESPONSE_LIMIT};
    use serde_json::{json, Value};
    use std::{
        fs::OpenOptions,
        io::{self, BufRead, BufReader, Read, Write},
        time::{Duration, Instant},
    };

    const LEGACY_PROTOCOL: &str = "2025-11-25";
    const MODERN_PROTOCOL: &str = "2026-07-28";
    const LEGACY_VERSIONS: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18", LEGACY_PROTOCOL];

    pub fn read_frame(reader: &mut impl BufRead, limit: u64) -> io::Result<Option<Vec<u8>>> {
        let mut line = vec![];
        if (&mut *reader)
            .take(limit + 1)
            .read_until(b'\n', &mut line)?
            == 0
        {
            return Ok(None);
        }
        if line.len() as u64 > limit || line.last() != Some(&b'\n') {
            return Err(io::Error::other(
                "MCP message is too large or missing a newline",
            ));
        }
        Ok(Some(line))
    }

    fn tools() -> Value {
        json!([
            {"name": "list_workspaces", "description": "List Studio workspace IDs and current generation defaults.",
             "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false},
             "annotations": {"readOnlyHint": true}},
            {"name": "list_workspace_assets", "description": "Page through individual generated outputs (including desktop history) or reference images owned or used by a workspace. Discarded sessions are included and marked. Pass nextCursor as cursor with the same filters until null.",
             "inputSchema": {"type": "object", "required": ["workspaceId"], "additionalProperties": false,
                "properties": {
                    "workspaceId": {"type": "string", "minLength": 1},
                    "kind": {"type": "string", "enum": ["generated", "reference"], "default": "generated"},
                    "includeGlobalReferences": {"type": "boolean", "default": false, "description": "In reference mode also list unused global references."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
                    "cursor": {"type": "string"}
                }}, "annotations": {"readOnlyHint": true}},
            {"name": "submit_generation_batch", "description": "Queue independent image generations in order. Each item creates one session and image using the configured provider. Reuse the same clientRequestId to recover a submission.",
             "inputSchema": {"type": "object", "required": ["clientRequestId", "workspaceId", "items"], "additionalProperties": false,
                "properties": {
                    "clientRequestId": {"type": "string", "maxLength": 128},
                    "workspaceId": {"type": "string"},
                    "providerId": {"type": "string", "description": "Defaults to the Studio drawing provider."},
                    "modelId": {"type": "string", "description": "Defaults to the Studio drawing model."},
                    "apiMode": {"type": "string", "enum": ["responses", "images"]},
                    "size": {"type": "string", "default": "auto"},
                    "quality": {"type": "string", "default": "auto"},
                    "items": {"type": "array", "minItems": 1, "maxItems": 32,
                        "items": {"type": "object", "required": ["title", "prompt"], "additionalProperties": false,
                            "properties": {"title": {"type": "string", "maxLength": 80}, "prompt": {"type": "string"},
                                "referenceIds": {"type": "array", "maxItems": 8, "items": {"type": "string", "minLength": 1},
                                    "description": "Ordered Studio asset IDs from list_workspace_assets. The first ID is image 1 in the prompt. Up to 50 MiB of local raster originals per item. Omit or use [] for text-only generation."}}}}
                }},
             "annotations": {"destructiveHint": false, "idempotentHint": true, "openWorldHint": true}},
            {"name": "get_generation_batch", "description": "Get progress, ordered input reference IDs, errors and resulting asset IDs for an existing batch.",
             "inputSchema": {"type": "object", "required": ["batchId"], "additionalProperties": false,
                             "properties": {"batchId": {"type": "string"}}},
             "annotations": {"readOnlyHint": true}},
            {"name": "get_thumbnail", "description": "Read a generated image or reference as a thumbnail (up to 384 pixels on its longest edge). Use an assetId from list_workspace_assets or get_generation_batch.",
             "inputSchema": {"type": "object", "required": ["assetId"], "additionalProperties": false,
                             "properties": {"assetId": {"type": "string"}}},
             "annotations": {"readOnlyHint": true}}
        ])
    }

    pub fn dispatch(request: Value) -> Option<Value> {
        let method = request["method"].as_str();
        let id = request.get("id").cloned();
        if request["jsonrpc"] != "2.0" || method.is_none() {
            return Some(error(
                id.unwrap_or(Value::Null),
                -32600,
                "Invalid JSON-RPC request",
            ));
        }
        let id = id?;
        let params = &request["params"];
        let method = method.unwrap();
        let version = params["_meta"]["io.modelcontextprotocol/protocolVersion"].as_str();
        if let Some(requested) = version.filter(|v| *v != MODERN_PROTOCOL) {
            return Some(json!({"jsonrpc": "2.0", "id": id, "error": {
                "code": -32022, "message": "Unsupported protocol version",
                "data": {"requested": requested, "supported": [MODERN_PROTOCOL, LEGACY_PROTOCOL]}
            }}));
        }
        let modern = version.is_some() || method == "server/discover";
        let mut result = match method {
            "initialize" => {
                let version = params["protocolVersion"]
                    .as_str()
                    .unwrap_or(LEGACY_PROTOCOL);
                let negotiated = if LEGACY_VERSIONS.contains(&version) {
                    version
                } else {
                    LEGACY_PROTOCOL
                };
                json!({"protocolVersion": negotiated, "capabilities": {"tools": {}},
                    "serverInfo": {"name": "gpt-img-studio", "version": env!("CARGO_PKG_VERSION")}})
            }
            "server/discover" => json!({"supportedVersions": [MODERN_PROTOCOL, LEGACY_PROTOCOL],
                "capabilities": {"tools": {}},
                "_meta": {"io.modelcontextprotocol/serverInfo": {
                    "name": "gpt-img-studio", "version": env!("CARGO_PKG_VERSION")}}}),
            "ping" => json!({}),
            "tools/list" => json!({"tools": tools()}),
            "tools/call" => {
                let Some(name) = params["name"].as_str() else {
                    return Some(error(id, -32602, "Missing tool name"));
                };
                if !matches!(
                    name,
                    "list_workspaces"
                        | "list_workspace_assets"
                        | "submit_generation_batch"
                        | "get_generation_batch"
                        | "get_thumbnail"
                ) {
                    return Some(error(id, -32602, "Unknown tool"));
                }
                let args = params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                call(name, args)
            }
            _ => return Some(error(id, -32601, "Method not found")),
        };
        if modern {
            result["resultType"] = json!("complete");
        }
        Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
    }

    fn error(id: Value, code: i32, message: &str) -> Value {
        json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
    }

    fn call(name: &str, args: Value) -> Value {
        match forward(name, args) {
            Ok(result) if name == "get_thumbnail" => {
                let metadata = result["metadata"].clone();
                json!({"content": [{"type": "text", "text": metadata.to_string()}, result["image"]],
                    "structuredContent": metadata})
            }
            Ok(result) => json!({"content": [{"type": "text", "text": result.to_string()}],
                "structuredContent": result}),
            Err(error) => {
                json!({"isError": true, "content": [{"type": "text", "text": error.to_string()}]})
            }
        }
    }

    fn forward(name: &str, args: Value) -> io::Result<Value> {
        let (path, _) = mcp_pipe::endpoint()?;
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut pipe = loop {
            match OpenOptions::new().read(true).write(true).open(&path) {
                Ok(pipe) => break pipe,
                Err(error) if error.raw_os_error() == Some(231) && Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(_) => {
                    return Err(io::Error::other(
                        "请启动 GPT Image Studio 并开启 MCP Server",
                    ))
                }
            }
        };
        let mut request = serde_json::to_vec(&json!({"tool": name, "arguments": args}))?;
        request.push(b'\n');
        pipe.write_all(&request)?;
        let response = read_frame(&mut BufReader::new(pipe), RESPONSE_LIMIT)?
            .ok_or_else(|| io::Error::other("Studio 未返回 MCP 响应"))?;
        let mut response: Value = serde_json::from_slice(&response)?;
        if let Some(error) = response["error"].as_str() {
            return Err(io::Error::other(error.to_owned()));
        }
        Ok(response["result"].take())
    }
}
