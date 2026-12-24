//! Output modes and exit codes.
use crate::words::Words;
use serde_json::{Value, json};
use std::io::IsTerminal;
pub const DONE: i32 = 0;
pub const REFUSED: i32 = 1;
pub const USAGE: i32 = 2;
pub const UNREACHED: i32 = 3;
pub const PERSON: i32 = 4;
pub const TIMEOUT: i32 = 5;
pub const STOPPED: i32 = 130;
/// A delete that would take the files made in a conversation's private folder.
const MADE_FILES: &str = "error.chat.hasFiles";
pub struct Out {
    pub json: bool,
    pub words: Words,
}
impl Out {
    pub fn new(json: bool, human: bool, words: Words) -> Self {
        Self { json: !human && (json || !std::io::stdout().is_terminal()), words }
    }
    pub fn line(&self, value: &Value) {
        println!("{}", value);
    }
    pub fn result(&self, value: &Value) {
        if self.json {
            self.line(value);
        } else if value.is_null() {
            println!("{}", self.words.get("cli.done"));
        } else {
            human(value, 0, &self.words);
        }
    }
    pub fn ask_refused(&self, request: &str) -> i32 {
        if self.json {
            self.line(&json!({"error": "error.reach.ask", "request": request}));
        } else {
            eprintln!("{}: {}", self.words.get("cli.ask.request"), request);
        }
        PERSON
    }
    pub fn fail(&self, key: &str, code: i32) -> i32 {
        self.fail_detail(key, None, None, code)
    }
    pub fn fail_detail(&self, key: &str, detail: Option<&str>, data: Option<&Value>, code: i32) -> i32 {
        if self.json {
            let english = Words::new("en");
            let message = english.get(key);
            let message = if message == key { english.get("cli.error.refused") } else { message };
            let mut output = json!({"error":key,"message":message});
            if let Some(detail) = detail {
                output["detail"] = json!(detail);
            }
            if let Some(data) = data {
                output["data"] = data.clone();
            }
            self.line(&output);
        } else {
            let message = self.words.get(key);
            eprintln!("{}", if message == key { self.words.get("cli.error.refused") } else { message });
            if let Some(detail) = detail {
                eprintln!("{detail}");
            }
            // A refused delete names the files of the conversation's private folder too: the detail holds only its copy's.
            let made: Vec<&str> = data.and_then(|data| data["made"].as_array()).into_iter().flatten().filter_map(Value::as_str).collect();
            if !made.is_empty() {
                if key != MADE_FILES {
                    eprintln!("{}", self.words.get(MADE_FILES));
                }
                eprintln!("{}", made.join(", "));
            } else if data.is_some_and(|data| data["unread"] == true) {
                eprintln!("{}", self.words.get("error.chat.folderUnread"));
            }
        }
        code
    }
}

fn human(value: &Value, depth: usize, words: &Words) {
    let indent = "  ".repeat(depth);
    match value {
        Value::Object(entries) => {
            for (key, value) in entries {
                let translated = match (key.as_str(), value.as_str()) {
                    ("state", Some(state)) => Some(words.get(&format!("cli.state.{state}"))),
                    ("reason" | "problem", Some(reason)) if reason.starts_with("reason.") || reason.starts_with("error.") => {
                        Some(words.get(reason))
                    }
                    _ => None,
                };
                let word = words.get(&format!("cli.field.{key}"));
                let key = if word.starts_with("cli.field.") { key } else { &word };
                if value.is_object() || value.is_array() {
                    println!("{indent}{key}:");
                    human(value, depth + 1, words);
                } else {
                    let text = translated.filter(|s| !s.starts_with("cli.state.")).unwrap_or_else(|| display(value, words));
                    println!("{indent}{key}: {text}");
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                human(item, depth, words);
            }
        }
        _ => println!("{indent}{}", display(value, words)),
    }
}
fn display(value: &Value, words: &Words) -> String {
    if let Some(v) = value.as_bool() {
        return words.get(if v { "cli.yes" } else { "cli.no" });
    }
    value.as_str().map(str::to_owned).unwrap_or_else(|| value.to_string())
}
