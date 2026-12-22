//! MCP Apps through Claude Code (docs/design/mcp-apps.md): which tools carry an app (`mcp_status`), the whole result of
//! such a call, and the control requests the app's host needs. No process of its own.

use crate::events::{AppRequest, EngineEvent};
use serde_json::{Value, json};
use std::collections::HashMap;
use tokio::sync::oneshot;

/// Lists asked for one call before its step stays text.
const TRIES: u8 = 3;

type Reply = oneshot::Sender<Result<Value, String>>;

/// A call that waits for the server's tool list before anyone knows whether it has an app.
struct Waiting {
    id: String,
    name: String,
    result: Option<Value>,
}

enum Sent {
    /// The list asked for the calls' sake.
    List,
    Tools(String, Reply),
    Other(Reply),
}

#[derive(Default)]
pub(super) struct Apps {
    on: bool,
    /// By the name the model calls (`mcp__server__tool`): the server, the tool and its app's address, or none.
    known: HashMap<String, Option<(String, String, String)>>,
    calls: HashMap<String, String>,
    waiting: Vec<Waiting>,
    sent: HashMap<String, Sent>,
    /// Lists refused in a row: after `TRIES` no more are asked for until another call comes.
    failed: u8,
    /// The CLI said it puts `mcp_call` through the person's permission rules and hooks. An older one ignores the request
    /// to and runs the tool unchecked, so without this no tool is run.
    checks: bool,
}

const CHECKS: &str = "mcp_call_check_permissions_v1";

/// The name Claude Code gives a server's tool: characters outside `[A-Za-z0-9_-]` become `_`.
fn called(server: &str, tool: &str) -> String {
    let plain = |s: &str| s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect::<String>();
    format!("mcp__{}__{}", plain(server), plain(tool))
}

pub(super) fn resource_uri(tool: &Value) -> Option<&str> {
    tool["_meta"]["ui"]["resourceUri"].as_str().or_else(|| tool["_meta"]["ui/resourceUri"].as_str())
}

fn control(id: &str, request: Value) -> Value {
    json!({ "type": "control_request", "request_id": id, "request": request })
}

/// The server's `CallToolResult`: the CLI's tool block holds the words, its sidecar the structured part.
fn whole_result(block: &Value, sidecar: &Value) -> Value {
    let content = match (&sidecar["content"], &block["content"]) {
        (Value::Array(items), _) | (_, Value::Array(items)) => items.clone(),
        (_, Value::String(text)) => vec![json!({ "type": "text", "text": text })],
        _ => Vec::new(),
    };
    let mut result = json!({ "content": content });
    for key in ["structuredContent", "_meta"] {
        if !sidecar[key].is_null() {
            result[key] = sidecar[key].clone();
        }
    }
    if block["is_error"] == true {
        result["isError"] = true.into();
    }
    result
}

impl Apps {
    pub(super) fn new(on: bool) -> Self {
        Apps { on, ..Default::default() }
    }

    /// Reads what the CLI says it can do, from its start report or its answer to `initialize`.
    pub(super) fn learn(&mut self, msg: &Value) {
        let said = [&msg["capabilities"], &msg["response"]["response"]["capabilities"]];
        self.checks |= said.iter().any(|list| list.as_array().is_some_and(|names| names.iter().any(|name| name == CHECKS)));
    }

    /// Notes the MCP calls of the agent's own and their results; a result of a tool with an app comes back as `App`.
    pub(super) fn observe(&mut self, msg: &Value) -> Vec<EngineEvent> {
        if !self.on || !msg["parent_tool_use_id"].is_null() {
            return Vec::new();
        }
        let kind = msg["type"].as_str().unwrap_or_default();
        let blocks = msg["message"]["content"].as_array().into_iter().flatten();
        let mut events = Vec::new();
        for block in blocks {
            if kind == "assistant" && block["type"] == "tool_use" {
                let (id, name) = (block["id"].as_str(), block["name"].as_str());
                if let (Some(id), Some(name)) = (id, name.filter(|n| n.starts_with("mcp__") && !n.starts_with("mcp__faber__"))) {
                    self.calls.insert(id.into(), name.into());
                    self.failed = 0;
                }
            } else if kind == "user" && block["type"] == "tool_result" {
                let Some(id) = block["tool_use_id"].as_str() else { continue };
                let Some(name) = self.calls.remove(id) else { continue };
                let text = super::block_text(&block["content"]);
                if block["is_error"] == true && super::DECLINED.iter().any(|d| text.starts_with(d)) {
                    continue;
                }
                let cancelled = block["is_error"] == true && text.starts_with("[Request interrupted");
                let result = (!cancelled).then(|| whole_result(block, &msg["tool_use_result"]));
                let call = Waiting { id: id.into(), name, result };
                match self.known.get(&call.name) {
                    Some(found) => events.extend(found.as_ref().map(|found| app(call, found))),
                    None => self.waiting.push(call),
                }
            }
        }
        events
    }

    /// The list request to send when a call's tool is not known yet and none is on its way.
    pub(super) fn status_request(&mut self, id: impl FnOnce() -> String) -> Option<Value> {
        let unknown = self.calls.values().chain(self.waiting.iter().map(|call| &call.name)).any(|name| !self.known.contains_key(name));
        if !unknown || self.failed >= TRIES || self.sent.values().any(|sent| matches!(sent, Sent::List)) {
            return None;
        }
        let id = id();
        self.sent.insert(id.clone(), Sent::List);
        Some(control(&id, json!({ "subtype": "mcp_status" })))
    }

    /// The control request for what the app's host asks.
    pub(super) fn request(&mut self, id: String, request: AppRequest, reply: Reply) -> Option<Value> {
        if !self.on {
            let _ = reply.send(Err("apps are off".into()));
            return None;
        }
        self.sent.retain(|_, sent| !matches!(sent, Sent::Tools(_, reply) | Sent::Other(reply) if reply.is_closed()));
        let (body, sent) = match request {
            AppRequest::Tools { server } => (json!({ "subtype": "mcp_status" }), Sent::Tools(server, reply)),
            AppRequest::Read { server, uri } => {
                (json!({ "subtype": "mcp_read_resource", "serverName": server, "uri": uri }), Sent::Other(reply))
            }
            AppRequest::Call { server, tool, arguments } => {
                if !self.checks {
                    let _ = reply.send(Err("The tool did not run: this CLI cannot check it.".into()));
                    return None;
                }
                let name = called(&server, &tool);
                let body =
                    json!({ "subtype": "mcp_call", "server": server, "tool": name, "arguments": arguments, "check_permissions": true });
                (body, Sent::Other(reply))
            }
        };
        let line = control(&id, body);
        self.sent.insert(id, sent);
        Some(line)
    }

    /// Takes the answer to one of the requests above; `None` when the line answers something else.
    pub(super) fn answer(&mut self, msg: &Value) -> Option<Vec<EngineEvent>> {
        if msg["type"] != "control_response" {
            return None;
        }
        let response = &msg["response"];
        let sent = self.sent.remove(response["request_id"].as_str()?)?;
        let result = if response["subtype"] == "success" {
            Ok(response["response"].clone())
        } else {
            Err(response["error"].as_str().unwrap_or_default().to_string())
        };
        match sent {
            Sent::Other(reply) => {
                let _ = reply.send(result);
            }
            Sent::Tools(server, reply) => {
                let tools = result.and_then(|body| {
                    let mut servers = body["mcpServers"].as_array().into_iter().flatten();
                    let found = servers.find(|s| s["name"] == server.as_str() && s["tools"].is_array());
                    found.map(|s| json!({ "tools": s["tools"] })).ok_or_else(|| "server not connected".into())
                });
                let _ = reply.send(tools);
            }
            Sent::List => {
                // A refused list says nothing about any tool: the calls stay unknown.
                let Ok(body) = result else {
                    self.failed += 1;
                    if self.failed >= TRIES {
                        self.waiting.clear();
                    }
                    return Some(Vec::new());
                };
                self.failed = 0;
                for server in body["mcpServers"].as_array().into_iter().flatten() {
                    let Some(name) = server["name"].as_str() else { continue };
                    for tool in server["tools"].as_array().into_iter().flatten() {
                        let (Some(tool_name), Some(uri)) = (tool["name"].as_str(), resource_uri(tool)) else { continue };
                        self.known.insert(called(name, tool_name), Some((name.into(), tool_name.into(), uri.into())));
                    }
                }
                // Whatever the list did not name has no app: it is not asked about again.
                let mut events = Vec::new();
                for call in std::mem::take(&mut self.waiting) {
                    let found = self.known.entry(call.name.clone()).or_default();
                    events.extend(found.as_ref().map(|found| app(call, found)));
                }
                for name in self.calls.values() {
                    self.known.entry(name.clone()).or_default();
                }
                return Some(events);
            }
        }
        Some(Vec::new())
    }
}

fn app(call: Waiting, (server, tool, uri): &(String, String, String)) -> EngineEvent {
    EngineEvent::App { id: call.id, server: server.clone(), tool: tool.clone(), uri: uri.clone(), result: call.result.map(Box::new) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(id: &str, name: &str) -> Value {
        json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": id, "name": name, "input": {} }] } })
    }
    fn done(id: &str) -> Value {
        json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": "{\"n\":1}" }] },
            "tool_use_result": { "structuredContent": { "n": 1 } } })
    }
    fn answered(id: &str, body: Value) -> Value {
        json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": body } })
    }

    #[test]
    fn a_result_of_a_tool_with_an_app_comes_back_whole_even_when_the_list_is_late() {
        let mut apps = Apps::new(true);
        assert!(apps.observe(&call("1", "mcp__own-maps__show")).is_empty());
        let asked = apps.status_request(|| "a".into()).unwrap();
        assert_eq!(asked["request"]["subtype"], "mcp_status");
        assert!(apps.status_request(|| "b".into()).is_none(), "one list at a time");
        assert!(apps.observe(&done("1")).is_empty(), "nothing is known yet");
        let list = json!({ "mcpServers": [{ "name": "own-maps", "tools": [
            { "name": "show", "_meta": { "ui": { "resourceUri": "ui://maps/show" } } }, { "name": "plain" }] }] });
        let events = apps.answer(&answered("a", list)).unwrap();
        let [EngineEvent::App { id, server, tool, uri, result: Some(result) }] = &events[..] else { panic!("{events:?}") };
        assert_eq!((id.as_str(), server.as_str(), tool.as_str(), uri.as_str()), ("1", "own-maps", "show", "ui://maps/show"));
        assert_eq!(result["structuredContent"], json!({ "n": 1 }));
        assert_eq!(result["content"][0]["type"], "text");
        apps.observe(&call("2", "mcp__own-maps__plain"));
        assert!(apps.observe(&done("2")).is_empty());
        assert!(apps.status_request(|| "c".into()).is_some(), "a tool the list never named is asked about once");
        apps.answer(&answered("c", json!({ "mcpServers": [] })));
        apps.observe(&call("3", "mcp__own-maps__plain"));
        assert!(apps.status_request(|| "d".into()).is_none());
    }

    #[test]
    fn a_session_without_apps_notes_nothing_and_takes_no_request() {
        let mut apps = Apps::new(false);
        apps.observe(&call("1", "mcp__own-maps__show"));
        assert!(apps.status_request(|| "a".into()).is_none());
        let (reply, mut answer) = oneshot::channel();
        assert!(apps.request("a".into(), AppRequest::Tools { server: "own-maps".into() }, reply).is_none());
        assert!(answer.try_recv().unwrap().is_err(), "nothing was sent, and it says so");
    }

    #[test]
    fn a_refused_list_is_asked_again_a_few_times_and_never_reads_as_no_app() {
        let mut apps = Apps::new(true);
        apps.observe(&call("1", "mcp__own-maps__show"));
        apps.observe(&done("1"));
        let refused =
            |id: &str| json!({ "type": "control_response", "response": { "subtype": "error", "request_id": id, "error": "busy" } });
        for id in ["a", "b"] {
            assert!(apps.status_request(|| id.into()).is_some());
            assert!(apps.answer(&refused(id)).unwrap().is_empty());
        }
        apps.status_request(|| "c".into()).unwrap();
        let list = json!({ "mcpServers": [{ "name": "own-maps", "tools": [{ "name": "show", "_meta": { "ui": { "resourceUri": "ui://a" } } }] }] });
        assert_eq!(apps.answer(&answered("c", list)).unwrap().len(), 1);
        apps.observe(&call("2", "mcp__own-maps__other"));
        for id in ["d", "e", "f"] {
            apps.status_request(|| id.into()).unwrap();
            apps.answer(&refused(id));
        }
        assert!(apps.status_request(|| "g".into()).is_none(), "the tries are limited");
        apps.observe(&call("3", "mcp__own-maps__other"));
        assert!(apps.status_request(|| "h".into()).is_some(), "another call tries again");
    }

    #[test]
    fn the_hosts_requests_use_the_clis_own_names() {
        let mut apps = Apps::new(true);
        let add = || AppRequest::Call { server: "My Server".into(), tool: "add".into(), arguments: json!({ "a": 1 }) };
        apps.learn(&json!({ "type": "system", "subtype": "init", "capabilities": ["mcp_read_resource_v1"] }));
        let (reply, mut refused) = oneshot::channel();
        assert!(apps.request("w".into(), add(), reply).is_none(), "a CLI that would not check runs nothing");
        assert!(refused.try_recv().unwrap().unwrap_err().starts_with("The tool did not run"));
        apps.learn(&json!({ "type": "system", "subtype": "init", "capabilities": [CHECKS] }));
        let (reply, mut answer) = oneshot::channel();
        let request = add();
        let line = apps.request("x".into(), request, reply).unwrap();
        assert_eq!(line["request"]["tool"], "mcp__My_Server__add");
        assert_eq!(line["request"]["server"], "My Server");
        assert_eq!(line["request"]["check_permissions"], true);
        assert!(apps.answer(&answered("y", json!({}))).is_none());
        apps.answer(&answered("x", json!({ "content": [] })));
        assert_eq!(answer.try_recv().unwrap(), Ok(json!({ "content": [] })));
    }
}
