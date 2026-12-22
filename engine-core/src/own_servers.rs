//! The person's own MCP servers: a program Faber's CLIs start, or a web address they call. Saved by the person only, in one
//! plain file of Faber's data folder; the values of environment variables and headers are never read back.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Their folder in Faber's data, under the records no agent's file tool may change and, unlike those, may not read either:
/// the saved list (`servers.json`), one file per running session that gets them (`launch/`) and an empty folder npm starts
/// from (`npm/`). A shell in Full access can still reach it.
pub const FOLDER: &str = "faber-trust/own-mcp";
/// What the CLIs list one under: never a catalog server's name, the person's own CLI server's or Faber's.
pub const PREFIX: &str = "own-";
pub const MAX_SERVERS: usize = 20;
const MAX_NAME: usize = 32;
/// All saved servers together: Claude Code takes them on its command line, which Windows keeps under 32 KiB.
pub const MAX_BYTES: usize = 16 * 1024;

/// One saved server: `command` with `args` and `env`, or `url` with `headers`.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnServer {
    pub name: String,
    /// Changes on every save, so a running session knows to start again without a digest of any value.
    #[serde(default)]
    pub revision: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub command: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub url: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
}

impl std::fmt::Debug for OwnServer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OwnServer").field("name", &self.name).finish_non_exhaustive()
    }
}

/// What the screen reads: everything but the values of `env` and `headers`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnServerView {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub url: String,
    pub env: Vec<String>,
    pub headers: Vec<String>,
    /// Switched off for the project the screen asked about.
    pub off: bool,
}

impl OwnServer {
    pub fn view(&self) -> OwnServerView {
        OwnServerView {
            name: self.name.clone(),
            command: self.command.clone(),
            args: self.args.clone(),
            url: self.url.clone(),
            env: self.env.keys().cloned().collect(),
            headers: self.headers.keys().cloned().collect(),
            off: false,
        }
    }

    pub fn full_name(&self) -> String {
        format!("{PREFIX}{}", self.name)
    }
}

/// The servers that fit the limits, in order: a list edited by hand never makes a start too large.
pub fn within_limits(saved: &[OwnServer]) -> impl Iterator<Item = &OwnServer> {
    let mut bytes = 0;
    saved.iter().take(MAX_SERVERS).take_while(move |server| {
        bytes += serde_json::to_vec(server).map_or(MAX_BYTES, |it| it.len() + 1);
        bytes <= MAX_BYTES
    })
}

/// `saved` with `draft` added, or put in place of the server of its name when `edit`. An empty value of a variable or header
/// the server already has keeps the saved one, which the screen never got. Errors are keys for the screen.
pub fn save(saved: &[OwnServer], mut draft: OwnServer, edit: bool, revision: String) -> Result<Vec<OwnServer>, &'static str> {
    draft.name = draft.name.trim().to_string();
    draft.command = draft.command.trim().to_string();
    draft.url = draft.url.trim().to_string();
    let word = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
    if draft.name.len() > MAX_NAME || !draft.name.starts_with(word) || !draft.name.chars().all(|c| word(c) || c == '-') {
        return Err("error.ownServer.name");
    }
    let old = saved.iter().position(|server| server.name == draft.name);
    match old {
        Some(_) if !edit => return Err("error.ownServer.exists"),
        None if edit => return Err("error.ownServer.gone"),
        _ => {}
    }
    if draft.url.is_empty() {
        if draft.command.is_empty() || draft.command.chars().any(char::is_control) || draft.args.iter().any(|a| a.contains('\0')) {
            return Err("error.ownServer.command");
        }
        draft.headers.clear();
    } else {
        if !allowed_address(&draft.url) {
            return Err("error.ownServer.address");
        }
        draft.command.clear();
        draft.args.clear();
        draft.env.clear();
    }
    if let Some(old) = old.map(|at| &saved[at]) {
        for (values, before) in [(&mut draft.env, &old.env), (&mut draft.headers, &old.headers)] {
            for (name, value) in values.iter_mut().filter(|(_, value)| value.is_empty()) {
                value.clone_from(before.get(name).map_or(&String::new(), |v| v));
            }
        }
    }
    if !draft.env.iter().all(|(name, value)| variable(name) && !value.contains('\0')) {
        return Err("error.ownServer.variable");
    }
    if !draft.headers.iter().all(|(name, value)| header(name) && !value.contains(['\0', '\r', '\n'])) {
        return Err("error.ownServer.header");
    }
    draft.revision = revision;
    let mut next = saved.to_vec();
    match old {
        Some(at) => next[at] = draft,
        None => next.push(draft),
    }
    if next.len() > MAX_SERVERS || serde_json::to_vec(&next).map_or(true, |bytes| bytes.len() > MAX_BYTES) {
        return Err("error.ownServer.tooMuch");
    }
    Ok(next)
}

fn variable(name: &str) -> bool {
    !name.is_empty() && !name.starts_with(|c: char| c.is_ascii_digit()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn header(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || "!#$%&'*+-.^_`|~".contains(c))
}

/// https anywhere; plain http only to this computer. A name or password inside the address is refused: it would be shown.
fn allowed_address(address: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(address) else { return false };
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && (url.scheme() == "https" || url.scheme() == "http" && local)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn program(name: &str) -> OwnServer {
        OwnServer { name: name.into(), command: "npx".into(), env: [("TOKEN".into(), "s3cret".into())].into(), ..Default::default() }
    }

    fn web(url: &str) -> OwnServer {
        OwnServer { name: "docs".into(), url: url.into(), ..Default::default() }
    }

    #[test]
    fn only_plain_names_and_safe_addresses_are_saved() {
        for bad in ["", "Docs", "-docs", "a b", "a_b", "faber.x", &"a".repeat(33)] {
            assert_eq!(save(&[], program(bad), false, "1".into()).unwrap_err(), "error.ownServer.name", "{bad:?}");
        }
        for good in ["https://example.com/mcp", "http://localhost:3000/mcp", "http://127.0.0.1/mcp", "http://[::1]:8/x"] {
            assert!(save(&[], web(good), false, "1".into()).is_ok(), "{good}");
        }
        for bad in
            ["http://example.com/mcp", "http://localhost.example.com", "file:///c", "ws://localhost", "https://u:p@example.com", "no"]
        {
            assert_eq!(save(&[], web(bad), false, "1".into()).unwrap_err(), "error.ownServer.address", "{bad}");
        }
        assert_eq!(save(&[], web(""), false, "1".into()).unwrap_err(), "error.ownServer.command");
        let mut header = web("https://example.com");
        header.headers.insert("X-Key".into(), "a\r\nX-Other: b".into());
        assert_eq!(save(&[], header, false, "1".into()).unwrap_err(), "error.ownServer.header");
    }

    #[test]
    fn an_edit_keeps_the_values_the_screen_never_got_and_a_name_is_taken_once() {
        let saved = save(&[], program("docs"), false, "1".into()).unwrap();
        assert_eq!(save(&saved, program("docs"), false, "2".into()).unwrap_err(), "error.ownServer.exists");
        assert_eq!(save(&saved, program("other"), true, "2".into()).unwrap_err(), "error.ownServer.gone");
        let mut edit = program("docs");
        edit.env = [("TOKEN".into(), String::new()), ("NEW".into(), "n".into())].into();
        let next = save(&saved, edit, true, "2".into()).unwrap();
        assert_eq!((next[0].env["TOKEN"].as_str(), next[0].env["NEW"].as_str(), next[0].revision.as_str()), ("s3cret", "n", "2"));
        let shown = format!("{:?} {}", next[0], serde_json::to_string(&next[0].view()).unwrap());
        assert!(shown.contains("TOKEN") && !shown.contains("s3cret"), "{shown}");
    }
}
