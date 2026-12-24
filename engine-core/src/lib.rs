//! The bottom layer of Faber's engine: the conversation model and the types it names, processes, routing and events.
//! `faber-engine-store`, `faber-engine-projects` and `faber-engine-drivers` build on it, and `faber-engine` re-exports
//! every module here, so callers keep one path (`faber_engine::model`). Nothing here knows about windows or screens.

pub mod act;
pub mod automations;
pub mod background;
pub mod batch;
pub mod browser;
pub mod budget;
pub mod cadence;
pub mod change;
pub mod commands;
pub mod content;
pub mod conversation_state;
pub mod events;
pub mod facts;
pub mod failure;
pub mod follow;
pub mod guard;
pub mod handover;
pub mod learn;
pub mod look;
pub mod map;
pub mod messages;
pub mod model;
pub mod nudge;
pub mod own_servers;
pub mod pieces;
pub mod points;
pub mod proc;
pub mod project_guard;
pub mod proof;
pub mod results;
pub mod review;
pub mod route;
pub mod router;
pub mod screens;
pub mod sentinels;
pub mod signals;
pub mod startup;
pub mod stuck;
pub mod tls;
pub mod usage;
pub mod usage_history;

/// Lowercase hex of a digest or any bytes, the form every stored and compared hash uses.
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    fn depth(value: &Value) -> usize {
        match value {
            Value::Array(items) => 1 + items.iter().map(depth).max().unwrap_or(0),
            Value::Object(fields) => 1 + fields.values().map(depth).max().unwrap_or(0),
            _ => 0,
        }
    }

    // RUSTSEC-2026-0650: until serde_json 1.0.157 a crafted text hid its nesting inside the `raw_value` marker, so a page or
    // a tool's answer could overflow the stack and take Faber down with it.
    #[test]
    fn json_from_outside_cannot_hide_nesting_past_the_depth_limit() {
        let mut text = "1".to_owned();
        for _ in 0..3 {
            let layer = format!("{}{text}{}", "[".repeat(120), "]".repeat(120)).replace('\\', "\\u005c").replace('"', "\\u0022");
            text = format!(r#"{{"$serde_json::private::RawValue":"{layer}"}}"#);
        }
        let read = serde_json::from_str::<Value>(&text).map(|value| depth(&value)).unwrap_or(0);
        assert!(read <= 128, "{read} levels were read past serde_json's limit of 128");
    }
}
