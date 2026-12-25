//! The two tools a lead agent draws with: `show_view`, which puts one view inside the reply and updates or removes it by
//! id, and `view_guide`, how to draw well there. A call's input is stored with the reply like any tool call and the screen
//! draws from it (`docs/design/visual-answers.md`); the engine only checks it and answers one line, or an error the model
//! can fix.

use crate::helper::Helper;
use serde_json::{Value, json};
use std::collections::BTreeMap;

pub const NAME: &str = "show_view";
pub const GUIDE_NAME: &str = "view_guide";
/// The names both drivers give the calls, whatever the CLI calls them.
pub const TOOL: &str = "ShowView";
pub const GUIDE_TOOL: &str = "ViewGuide";

pub const GUIDE: &str = include_str!("../../src/drivers/view_guide.md");
/// Bytes of one view's fragment: a drawing, not a page.
pub const MAX_HTML: usize = 64 * 1024;
const MAX_ID: usize = 24;
const MAX_TITLE: usize = 80;
/// Faber's own facts a view can show; the screen fills and refreshes them.
pub const SOURCES: [&str; 5] = ["plan", "team", "changes", "checks", "before_after"];

const DESCRIPTION: &str = "Draws one view inside your reply, or updates one you drew before. Use it when seeing beats reading: a flow or structure with connected parts, numbers to compare or a trend, a layout to judge, a choice between looks, or something to adjust and watch. Not for a short answer, a plain list, a status, or decoration; if unsure, write. One idea per view; keep the explanation in your reply and do not repeat the view's content there. Give a short id and title. The same id again updates that view; when it is no longer true, update it or send remove: true. For this app's own facts send source (plan, team, changes, checks, before_after) and never type them yourself: Faber fills and refreshes them. Anything else: html, an HTML or SVG fragment. Before your first html view, call view_guide once. Do not mention these tools to the person.";

const GUIDE_DESCRIPTION: &str = "How to draw well with show_view inside Faber: theme variables, sizes, diagrams, charts, comparisons, interactive explainers and accessibility. Read it once before your first html view.";

pub fn schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": { "type": "string", "description": "Short stable id: letters, digits, - or _." },
            "title": { "type": "string", "description": "A few words naming the view, in the person's language. Required unless removing." },
            "html": { "type": "string", "description": "An HTML or SVG fragment." },
            "source": { "type": "string", "enum": SOURCES, "description": "One of Faber's own facts, instead of html." },
            "remove": { "type": "boolean", "description": "Take the view away." }
        },
        "required": ["id"],
        "additionalProperties": false
    })
}

fn guide_schema() -> Value {
    json!({ "type": "object", "properties": {}, "additionalProperties": false })
}

/// Claude Code defers MCP tools behind a search unless a tool says to stay loaded; a tool not seen is rarely reached for.
pub fn mcp_tools() -> [Value; 2] {
    let meta = json!({ "anthropic/alwaysLoad": true });
    [
        json!({ "name": NAME, "description": DESCRIPTION, "inputSchema": schema(), "_meta": meta }),
        json!({ "name": GUIDE_NAME, "description": GUIDE_DESCRIPTION, "inputSchema": guide_schema(), "_meta": meta }),
    ]
}

pub fn codex_tools() -> [Value; 2] {
    [
        json!({ "type": "function", "name": NAME, "description": DESCRIPTION, "inputSchema": schema() }),
        json!({ "type": "function", "name": GUIDE_NAME, "description": GUIDE_DESCRIPTION, "inputSchema": guide_schema() }),
    ]
}

pub fn tool_of(name: &str) -> Option<&'static str> {
    match name {
        NAME => Some(TOOL),
        GUIDE_NAME => Some(GUIDE_TOOL),
        _ => None,
    }
}

/// The person's own agent draws: a helper, a reviewer, a quick question and Faber's own requests do not.
pub fn offered(own_request: bool, helper: Helper) -> bool {
    !own_request && matches!(helper, Helper::Off | Helper::Offers)
}

/// What one accepted call did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Call {
    Draw { id: String, source: Option<String> },
    Remove { id: String },
}

/// Checks a call against the views shown now (`views`: id of each view still on screen).
pub fn check(input: &Value, views: &[String]) -> Result<Call, String> {
    let fields = input.as_object().ok_or("Send an object with id, title and one of html, source or remove.")?;
    if let Some(extra) = fields.keys().find(|key| !["id", "title", "html", "source", "remove"].contains(&key.as_str())) {
        return Err(format!("Unknown field {extra}: use id, title, html, source or remove."));
    }
    let id = input["id"].as_str().unwrap_or_default();
    if id.is_empty() || id.len() > MAX_ID || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(format!("id needs 1 to {MAX_ID} letters, digits, - or _."));
    }
    let id = id.to_string();
    let html = input.get("html").filter(|v| !v.is_null());
    let source = input.get("source").filter(|v| !v.is_null());
    let remove = input["remove"] == true;
    if usize::from(html.is_some()) + usize::from(source.is_some()) + usize::from(remove) != 1 {
        return Err("Send exactly one of html, source or remove: true.".into());
    }
    if remove {
        return if views.contains(&id) { Ok(Call::Remove { id }) } else { Err(unknown(&id, views)) };
    }
    let title = input["title"].as_str().map(str::trim).unwrap_or_default();
    if title.is_empty() || title.chars().count() > MAX_TITLE {
        return Err(format!("title needs 1 to {MAX_TITLE} characters."));
    }
    if let Some(source) = source {
        let source = source.as_str().filter(|s| SOURCES.contains(s));
        let source = source.ok_or_else(|| format!("Unknown source: use one of {}.", SOURCES.join(", ")))?;
        return Ok(Call::Draw { id, source: Some(source.to_string()) });
    }
    let html = html.and_then(Value::as_str).unwrap_or_default();
    if html.trim().is_empty() {
        return Err("html is empty: send an HTML or SVG fragment.".into());
    }
    if html.len() > MAX_HTML {
        return Err(format!("html is {} bytes; the limit is {MAX_HTML}. Draw less, or split it into two views.", html.len()));
    }
    Ok(Call::Draw { id, source: None })
}

fn unknown(id: &str, views: &[String]) -> String {
    if views.is_empty() {
        format!("There is no view {id}: none is shown.")
    } else {
        format!("There is no view {id}. Shown now: {}.", views.join(", "))
    }
}

/// The ids still on screen after the accepted calls of a conversation, oldest first.
pub fn shown<'a>(calls: impl Iterator<Item = &'a Value>) -> Vec<String> {
    let mut shown = BTreeMap::new();
    for input in calls {
        if let Some(id) = input["id"].as_str() {
            shown.insert(id.to_string(), input["remove"] != true);
        }
    }
    shown.into_iter().filter_map(|(id, on)| on.then_some(id)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refused(input: Value) -> String {
        check(&input, &["map".into()]).unwrap_err()
    }

    #[test]
    fn a_call_draws_one_thing_updates_by_id_and_removes_only_what_is_shown() {
        let draw = json!({ "id": "map", "title": "Flow", "html": "<svg></svg>" });
        assert_eq!(check(&draw, &[]), Ok(Call::Draw { id: "map".into(), source: None }));
        let plan = json!({ "id": "p", "title": "Plan", "source": "plan" });
        assert_eq!(check(&plan, &[]), Ok(Call::Draw { id: "p".into(), source: Some("plan".into()) }));
        assert_eq!(check(&json!({ "id": "map", "remove": true }), &["map".into()]), Ok(Call::Remove { id: "map".into() }));
        assert_eq!(shown([draw, json!({ "id": "b", "html": "x" }), json!({ "id": "b", "remove": true })].iter()), ["map"]);
    }

    #[test]
    fn every_refusal_says_what_to_fix() {
        assert!(refused(json!({ "id": "a b", "title": "t", "html": "x" })).contains("id needs"));
        assert!(refused(json!({ "id": "a", "title": "t", "html": "  " })).contains("empty"));
        assert!(refused(json!({ "id": "a", "title": "t", "html": "x".repeat(MAX_HTML + 1) })).contains("limit is"));
        assert!(refused(json!({ "id": "a", "title": "t" })).contains("exactly one"));
        assert!(refused(json!({ "id": "a", "title": "t", "html": "x", "source": "plan" })).contains("exactly one"));
        assert!(refused(json!({ "id": "a", "title": "t", "source": "quota" })).contains("before_after"));
        assert!(refused(json!({ "id": "a", "html": "x" })).contains("title"));
        assert!(refused(json!({ "id": "gone", "remove": true })).contains("Shown now: map."));
        assert!(refused(json!({ "id": "a", "title": "t", "width": 3, "html": "x" })).contains("width"));
    }

    #[test]
    fn the_tools_are_offered_to_the_persons_own_agent_only_and_stay_loaded() {
        assert!(offered(false, Helper::Off) && offered(false, Helper::Offers));
        for helper in [Helper::Is, Helper::Reviewer, Helper::Aside] {
            assert!(!offered(false, helper));
        }
        assert!(!offered(true, Helper::Off), "Faber's own requests draw nothing");
        for tool in mcp_tools() {
            assert_eq!(tool["_meta"]["anthropic/alwaysLoad"], true);
        }
        assert!(GUIDE.len() < 6 * 1024, "the guide is {} bytes", GUIDE.len());
    }
}
