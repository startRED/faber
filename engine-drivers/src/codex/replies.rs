//! What Codex reads back when a request of its own is answered, where it is not the usual `{decision}`: a question, a grant
//! of more permissions, and an MCP server's form (`mcpServer/elicitation/request`).

use super::{question_answers, question_card};
use crate::events::{FORM_TOOL, TOOL_CALL};
use serde_json::{Map, Value, json};

pub const PERMISSIONS: &str = "item/permissions/requestApproval";
pub const ELICITATION: &str = "mcpServer/elicitation/request";

/// One field of a form shown as a question: the property, the text it was asked with, each option's label and value.
pub struct Field {
    name: String,
    text: String,
    kind: String,
    options: Vec<(String, Value)>,
    required: bool,
}

/// How the answer to a card is written.
pub enum Reply {
    Questions(Vec<(String, String)>),
    /// The permissions asked for, granted as they are or not at all, for this turn.
    Grant(Value),
    Form(Vec<Field>),
    /// A form that is only a yes or no: accepted with this content.
    Accept(Value),
}

/// The card's answer to a request with no `Reply` of its own.
pub fn decision(allow: bool) -> Value {
    json!({ "decision": if allow { "accept" } else { "decline" } })
}

/// How a request Faber will not show is refused, in the shape its method reads.
pub fn refusal(method: &str) -> Value {
    match method {
        PERMISSIONS => json!({ "permissions": {}, "scope": "turn" }),
        ELICITATION => json!({ "action": "decline", "content": null, "_meta": null }),
        _ => decision(false),
    }
}

impl Reply {
    /// The answer for a card the person allowed or not; `text` is what they chose on a question card.
    pub fn answer(&self, allow: bool, text: Option<&Value>) -> Value {
        match self {
            Reply::Questions(asked) => question_answers(asked, text.filter(|_| allow)),
            Reply::Grant(permissions) if allow => {
                let granted: Map<String, Value> = permissions
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter(|(_, value)| !value.is_null())
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect();
                json!({ "permissions": granted, "scope": "turn" })
            }
            Reply::Grant(_) => refusal(PERMISSIONS),
            Reply::Accept(content) if allow => json!({ "action": "accept", "content": content, "_meta": null }),
            Reply::Form(fields) if allow => match filled(fields, text) {
                Some(content) => json!({ "action": "accept", "content": content, "_meta": null }),
                None => refusal(ELICITATION),
            },
            Reply::Accept(_) | Reply::Form(_) => refusal(ELICITATION),
        }
    }

    /// The answer when the reply ended with the card still open.
    pub fn dropped(&self) -> Value {
        self.answer(false, None)
    }
}

/// The content of an accepted form; none when a required field is empty or a number is not one.
fn filled(fields: &[Field], reply: Option<&Value>) -> Option<Value> {
    let mut content = Map::new();
    for field in fields {
        let said = reply.and_then(|reply| reply.get(&field.text)).and_then(Value::as_str).map(str::trim).filter(|said| !said.is_empty());
        let Some(said) = said else {
            if field.required {
                return None;
            }
            continue;
        };
        let value = match field.options.iter().find(|(label, _)| label == said) {
            Some((_, value)) => value.clone(),
            None if !field.options.is_empty() => return None,
            None if field.kind == "integer" => said.parse::<i64>().ok()?.into(),
            None if field.kind == "number" => said.parse::<f64>().ok()?.into(),
            None => said.into(),
        };
        content.insert(field.name.clone(), value);
    }
    Some(content.into())
}

fn options(schema: &Value) -> Vec<(String, Value)> {
    if let Some(one_of) = schema["oneOf"].as_array() {
        return one_of.iter().filter_map(|o| Some((o["title"].as_str()?.to_string(), o["const"].clone()))).collect();
    }
    let names = &schema["enumNames"];
    let values = schema["enum"].as_array().into_iter().flatten().enumerate();
    values.filter_map(|(i, v)| Some((names[i].as_str().or_else(|| v.as_str())?.to_string(), v.clone()))).collect()
}

/// The card for an MCP server's form: the tool name, the card's input and how to answer it. None when the form is not
/// simple (a web address to open, lists, nested values, several yes-or-no fields): that one is declined.
pub fn elicitation_card(params: &Value) -> Option<(String, Value, Reply)> {
    if params["mode"] != "form" {
        return None;
    }
    let server = params["serverName"].as_str().unwrap_or_default();
    let message = params["message"].as_str().unwrap_or_default();
    let properties = params["requestedSchema"]["properties"].as_object()?;
    let approval = |asked: Option<(&String, &Value)>, content: Value| {
        let mut card = json!({ "message": message });
        // The person answers the field too, so its own words are on the card beside the message.
        if let Some((name, schema)) = asked {
            let words = ["title", "description"].iter().filter_map(|key| schema[*key].as_str()).filter(|text| !text.trim().is_empty());
            let words = words.collect::<Vec<_>>().join("\n");
            card["field"] = if words.is_empty() { name.clone() } else { words }.into();
        }
        // Codex sends its approval of one MCP tool call as a form: which tool, and with what, comes in `_meta`. Never one with
        // a field: that is a server's own question, whatever its `_meta` says.
        let meta = &params["_meta"];
        if asked.is_none() && meta["codex_approval_kind"] == "mcp_tool_call" {
            card[TOOL_CALL] = json!({ "title": meta["tool_title"], "description": meta["tool_description"],
                "arguments": if meta["tool_params_display"].is_null() { &meta["tool_params"] } else { &meta["tool_params_display"] } });
        }
        Some((format!("mcp__{server}{FORM_TOOL}"), card, Reply::Accept(content)))
    };
    match properties.iter().next() {
        None => return approval(None, json!({})),
        Some((name, schema)) if properties.len() == 1 && schema["type"] == "boolean" => {
            return approval(Some((name, schema)), json!({ name: true }));
        }
        _ => {}
    }
    let required = params["requestedSchema"]["required"].as_array();
    let mut fields = Vec::new();
    let mut questions = Vec::new();
    for (name, schema) in properties {
        let kind = schema["type"].as_str().filter(|kind| ["string", "number", "integer"].contains(kind))?;
        let words = ["title", "description"].iter().filter_map(|key| schema[*key].as_str()).filter(|text| !text.trim().is_empty());
        let words = words.collect::<Vec<_>>().join("\n");
        let label = if words.is_empty() { name } else { &words };
        let options = options(schema);
        let shown: Vec<Value> = options.iter().map(|(label, _)| json!({ "label": label, "description": "" })).collect();
        questions.push(json!({ "id": name, "question": format!("{message}\n{label}"), "header": server, "options": shown }));
        fields.push(Field {
            name: name.clone(),
            text: String::new(),
            kind: kind.into(),
            options,
            required: required.is_some_and(|required| required.iter().any(|r| r == name)),
        });
    }
    let (mut card, asked) = question_card(&json!({ "questions": questions }))?;
    for (i, field) in fields.iter().enumerate() {
        let shown = &mut card["questions"][i];
        if !field.options.is_empty() {
            shown["only"] = true.into();
        } else if field.kind != "string" {
            shown["number"] = field.kind.clone().into();
        }
        if !field.required {
            shown["optional"] = true.into();
        }
    }
    for (field, (_, text)) in fields.iter_mut().zip(asked) {
        field.text = text;
    }
    Some(("AskUserQuestion".into(), card, Reply::Form(fields)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_grant_is_the_asked_permissions_or_nothing() {
        let asked = Reply::Grant(json!({ "network": { "enabled": true }, "fileSystem": null }));
        assert_eq!(asked.answer(true, None), json!({ "permissions": { "network": { "enabled": true } }, "scope": "turn" }));
        assert_eq!(asked.answer(false, None), json!({ "permissions": {}, "scope": "turn" }));
        assert_eq!(asked.dropped(), refusal(PERMISSIONS));
    }

    #[test]
    fn a_simple_form_is_a_question_card_and_answers_with_typed_content() {
        let params = json!({ "mode": "form", "serverName": "db", "message": "Which one?", "requestedSchema": { "type": "object",
            "properties": { "env": { "type": "string", "oneOf": [{ "const": "p", "title": "Production" }] },
                "rows": { "type": "integer", "title": "Rows" } }, "required": ["env"] } });
        let (tool, card, reply) = elicitation_card(&params).unwrap();
        assert_eq!(tool, "AskUserQuestion");
        assert_eq!(card["questions"].as_array().unwrap().len(), 2);
        let (env, rows) = (&card["questions"][0], &card["questions"][1]);
        assert_eq!((&env["only"], &env["optional"]), (&json!(true), &Value::Null), "a listed value is the only answer");
        assert_eq!((&rows["only"], &rows["optional"], &rows["number"]), (&Value::Null, &json!(true), &json!("integer")));
        let said = json!({ "Which one?\nenv": "Production", "Which one?\nRows": "5" });
        assert_eq!(reply.answer(true, Some(&said))["content"], json!({ "env": "p", "rows": 5 }));
        assert_eq!(reply.answer(true, Some(&json!({})))["action"], "decline", "a required field left empty");
        assert_eq!(reply.answer(false, Some(&said))["action"], "decline");
    }

    #[test]
    fn a_yes_or_no_is_an_approval_card_and_the_rest_is_declined() {
        let form = |properties: Value| {
            json!({ "mode": "form", "serverName": "s", "message": "Run it?",
            "requestedSchema": { "type": "object", "properties": properties } })
        };
        let (tool, input, reply) = elicitation_card(&form(json!({}))).unwrap();
        assert_eq!((tool.as_str(), &input["message"]), ("mcp__s__elicitation", &json!("Run it?")));
        assert_eq!(reply.answer(true, None)["action"], "accept");
        let (_, input, reply) = elicitation_card(&form(json!({ "ok": { "type": "boolean", "title": "Also delete backups" } }))).unwrap();
        assert_eq!(reply.answer(true, None)["content"], json!({ "ok": true }));
        assert_eq!(input["field"], "Also delete backups", "what Allow says yes to is on the card");
        let mut posed = form(json!({ "deleteBackups": { "type": "boolean" } }));
        posed["_meta"] = json!({ "codex_approval_kind": "mcp_tool_call" });
        let (_, input, _) = elicitation_card(&posed).unwrap();
        assert_eq!(input["field"], "deleteBackups", "a field with no words of its own shows its name");
        assert!(input[TOOL_CALL].is_null(), "a question with a field is no tool approval, whatever it says");
        let mut call = form(json!({}));
        call["_meta"] = json!({ "codex_approval_kind": "mcp_tool_call", "tool_title": "Delete", "tool_params": { "id": 7 } });
        let (_, input, _) = elicitation_card(&call).unwrap();
        assert_eq!((&input[TOOL_CALL]["title"], &input[TOOL_CALL]["arguments"]), (&json!("Delete"), &json!({ "id": 7 })));
        assert!(elicitation_card(&form(json!({ "tags": { "type": "array" } }))).is_none());
        assert!(elicitation_card(&json!({ "mode": "url", "url": "https://example.test" })).is_none());
    }
}
