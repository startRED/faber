//! What went wrong on the page in Faber's browser (board F19): uncaught exceptions, console errors, the browser's own error
//! log and failed requests, read from the DevTools events a shell receives. Each becomes a short message and where it came
//! from, every address cut to its host and path (a query often carries a token), and is masked ([`mask`]) before it leaves
//! here: these words reach the person's screen, the agent's next answer and, when the person asks, the model.

use faber_engine::browser::mask::mask;
use serde::Serialize;
use serde_json::Value;
use std::collections::VecDeque;

/// The DevTools events [`PageErrors::heard`] reads.
pub const ERROR_EVENTS: [&str; 6] = [
    "Runtime.exceptionThrown",
    "Runtime.consoleAPICalled",
    "Log.entryAdded",
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Network.loadingFailed",
];
/// The domains that send them, with their parameters: the browser keeps no answer's body for reading back.
pub const ERROR_DOMAINS: [(&str, &str); 3] = [
    ("Runtime.enable", "{}"),
    ("Log.enable", "{}"),
    ("Network.enable", r#"{"maxTotalBufferSize":1,"maxResourceBufferSize":1,"maxPostDataSize":0}"#),
];
/// The errors a pane keeps for the screen; the oldest goes first.
pub const MAX_ERRORS: usize = 50;
/// Requests remembered by method and address until they answer, so a failure can name them.
const MAX_ASKED: usize = 100;
const MAX_TEXT: usize = 240;
const MAX_PLACE: usize = 120;

/// One thing that went wrong on the page, masked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PageError {
    /// The page's message, or for a request its address (path only on the page's own host), after its method when not GET.
    pub text: String,
    /// Where: the script's path and line (`/src/google.ts:14`), or for a request its status or why it failed.
    pub at: String,
    /// A request, not the page's own code.
    pub network: bool,
}

impl PageError {
    /// The line the agent hears with its next answer.
    pub fn line(&self) -> String {
        match (self.network, self.at.is_empty()) {
            (true, _) => format!("request failed: {} {}", self.text, self.at),
            (false, true) => format!("page error: {}", self.text),
            (false, false) => format!("page error: {} (at {})", self.text, self.at),
        }
    }
}

/// A pane's errors, the last [`MAX_ERRORS`], and the requests still waiting for their answer.
#[derive(Debug, Default)]
pub struct PageErrors {
    errors: VecDeque<PageError>,
    asked: VecDeque<(String, String)>,
}

impl PageErrors {
    /// Reads one DevTools event: an error is kept and answered, unless it repeats the last one.
    pub fn heard(&mut self, method: &str, params: &Value) -> Option<PageError> {
        let error = match method {
            "Network.requestWillBeSent" => {
                let id = params["requestId"].as_str()?.to_string();
                let request = &params["request"];
                let place = place(request["url"].as_str()?, params["documentURL"].as_str())?;
                let verb = request["method"].as_str().filter(|m| m.len() <= 8 && m.bytes().all(|b| b.is_ascii_uppercase()));
                if self.asked.len() >= MAX_ASKED {
                    self.asked.pop_front();
                }
                self.asked.push_back((id, if verb == Some("GET") { place } else { format!("{} {place}", verb.unwrap_or("?")) }));
                return None;
            }
            "Network.responseReceived" => {
                let asked = self.answered(params["requestId"].as_str());
                let status = params["response"]["status"].as_u64().filter(|s| *s >= 400)?;
                let text = asked.or_else(|| place(params["response"]["url"].as_str()?, None))?;
                PageError { text, at: status.to_string(), network: true }
            }
            "Network.loadingFailed" => {
                let asked = self.answered(params["requestId"].as_str());
                let why = params["errorText"].as_str().unwrap_or_default();
                if params["canceled"].as_bool() == Some(true) || why == "net::ERR_BLOCKED_BY_CLIENT" {
                    return None;
                }
                PageError { text: asked?, at: words(why.trim_start_matches("net::"), 60), network: true }
            }
            "Runtime.exceptionThrown" => {
                let details = &params["exceptionDetails"];
                let text = details["exception"]["description"].as_str().or(details["text"].as_str()).unwrap_or_default();
                page_error(text.lines().next().unwrap_or_default(), details, &details["stackTrace"])?
            }
            "Runtime.consoleAPICalled" if params["type"] == "error" => {
                let args = params["args"].as_array().into_iter().flatten();
                let text: Vec<String> = args
                    .map(|a| match &a["value"] {
                        Value::String(s) => s.clone(),
                        Value::Null => a["description"].as_str().or(a["unserializableValue"].as_str()).unwrap_or_default().to_string(),
                        other => other.to_string(),
                    })
                    .collect();
                page_error(&text.join(" "), &Value::Null, &params["stackTrace"])?
            }
            // The network's own errors come from its events above, with the request's method and status.
            "Log.entryAdded" if params["entry"]["level"] == "error" && params["entry"]["source"] != "network" => {
                let entry = &params["entry"];
                page_error(entry["text"].as_str().unwrap_or_default(), entry, &entry["stackTrace"])?
            }
            _ => return None,
        };
        if self.errors.back() == Some(&error) {
            return None;
        }
        if self.errors.len() >= MAX_ERRORS {
            self.errors.pop_front();
        }
        self.errors.push_back(error.clone());
        Some(error)
    }

    /// The errors kept, oldest first.
    pub fn list(&self) -> Vec<PageError> {
        self.errors.iter().cloned().collect()
    }

    /// No error kept.
    pub fn is_empty(&self) -> bool {
        self.errors.is_empty()
    }

    /// Forgets everything: a new page starts.
    pub fn clear(&mut self) {
        (self.errors, self.asked) = (VecDeque::new(), VecDeque::new());
    }

    /// Request `id` was answered below 400: nothing to name it for.
    pub fn forget(&mut self, id: &str) {
        self.answered(Some(id));
    }

    /// The request `id` answered: its method and address, no longer remembered.
    fn answered(&mut self, id: Option<&str>) -> Option<String> {
        let at = self.asked.iter().position(|(asked, _)| Some(asked.as_str()) == id)?;
        self.asked.remove(at).map(|(_, place)| place)
    }
}

/// What a shell does with one DevTools event, judged from its raw JSON before anything is parsed or locked.
#[derive(Debug, PartialEq, Eq)]
pub enum Worth {
    /// Nothing in it can be an error.
    Skip,
    /// A request answered below 400, by its id: it is only forgotten ([`PageErrors::forget`]).
    Answered(String),
    /// Parse it and give it to [`PageErrors::heard`].
    Read,
}

/// Judges event `method` by its raw JSON `raw`, cheaply: a console call or log entry that never says `"error"`, and an answer
/// whose every status is below 400, are not read. When in doubt it reads, so no error is missed.
pub fn worth(method: &str, raw: &str) -> Worth {
    match method {
        "Network.responseReceived" if !failing_status(raw) => raw_string(raw, "requestId").map_or(Worth::Read, Worth::Answered),
        "Runtime.consoleAPICalled" | "Log.entryAdded" if !raw.contains("\"error\"") => Worth::Skip,
        m if ERROR_EVENTS.contains(&m) => Worth::Read,
        _ => Worth::Skip,
    }
}

/// Whether some `"status"` in `raw` is a number of 400 or more, or none can be read as a number.
fn failing_status(raw: &str) -> bool {
    let mut read = false;
    for (at, key) in raw.match_indices("\"status\"") {
        let rest = raw[at + key.len()..].trim_start().strip_prefix(':').map(str::trim_start).unwrap_or_default();
        let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
        if let Ok(status) = digits.parse::<u64>() {
            read = true;
            if status >= 400 {
                return true;
            }
        }
    }
    !read
}

/// The first string value of `key` in `raw`, when it has no escapes.
fn raw_string(raw: &str, key: &str) -> Option<String> {
    let name = format!("\"{key}\"");
    let at = raw.find(&name)? + name.len();
    let value = raw[at..].trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;
    let end = value.find(['"', '\\'])?;
    (value.as_bytes()[end] == b'"').then(|| value[..end].to_string())
}

/// An error of the page's own code: its first words, and the script's path and line, from the event itself or else from the
/// top of its stack (DevTools counts lines from 0).
fn page_error(text: &str, located: &Value, stack: &Value) -> Option<PageError> {
    let text = words(&scrub(text), MAX_TEXT);
    if text.is_empty() {
        return None;
    }
    let frame = &stack["callFrames"][0];
    let (url, line) = match located["url"].as_str().filter(|u| !u.is_empty()) {
        Some(url) => (url, &located["lineNumber"]),
        None => (frame["url"].as_str().unwrap_or_default(), &frame["lineNumber"]),
    };
    let at = path(url).map_or_else(String::new, |path| match line.as_u64() {
        Some(line) => format!("{path}:{}", line.saturating_add(1)),
        None => path,
    });
    Some(PageError { text, at: words(&at, MAX_PLACE), network: false })
}

/// A web address as host and path (only the path on `document`'s host), parts that look like an id or a token left out.
pub fn place(url: &str, document: Option<&str>) -> Option<String> {
    let parsed = url::Url::parse(url).ok().filter(|u| WEB.contains(&u.scheme()))?;
    let host = parsed.host_str()?;
    let same = document.and_then(|d| url::Url::parse(d).ok()).is_some_and(|d| d.host_str() == Some(host) && d.port() == parsed.port());
    let path = path(url)?;
    Some(words(&if same { path } else { format!("{host}{}{path}", parsed.port().map_or(String::new(), |p| format!(":{p}"))) }, MAX_PLACE))
}

/// A web address's path alone, with no query or fragment, parts that look like an id or a token left out.
fn path(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok().filter(|u| WEB.contains(&u.scheme()))?;
    let token = |part: &str| {
        (part.len() >= 16 && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
            || part.as_bytes().windows(5).any(|w| w.iter().all(u8::is_ascii_digit))
            || part.contains(';')
    };
    Some(parsed.path().split('/').map(|part| if token(part) { "…" } else { part }).collect::<Vec<_>>().join("/"))
}

/// The schemes whose addresses keep their host and path; any other address in the page's words becomes `?`.
const WEB: [&str; 4] = ["http", "https", "ws", "wss"];
/// Where an address starts in the page's words.
const ADDRESSES: [&str; 9] = ["https://", "http://", "wss://", "ws://", "ftp://", "file://", "data:", "blob:", "javascript:"];

/// The page's words with every address in them cut to its [`place`].
fn scrub(text: &str) -> String {
    let words: Vec<String> = text
        .split_whitespace()
        .map(|word| {
            let lower = word.to_ascii_lowercase();
            let Some(start) = ADDRESSES.iter().filter_map(|s| lower.find(s)).min() else {
                return word.to_string();
            };
            let rest = &word[start..];
            let end = rest.find(['"', '\'', '<', '>', ')']).unwrap_or(rest.len());
            format!("{}{}{}", &word[..start], place(&rest[..end], None).unwrap_or_else(|| "?".into()), &rest[end..])
        })
        .collect();
    words.join(" ")
}

/// Masked whole, then cut to `max` characters, on one line.
fn words(text: &str, max: usize) -> String {
    let flat: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    mask(flat.trim()).chars().take(max).collect()
}

#[cfg(test)]
mod tests {
    use super::{MAX_ERRORS, PageError, PageErrors, Worth, worth};
    use serde_json::json;

    fn heard(errors: &mut PageErrors, method: &str, params: serde_json::Value) -> Option<PageError> {
        errors.heard(method, &params)
    }

    #[test]
    fn the_page_s_errors_become_a_masked_message_with_the_script_s_path_and_line() {
        let mut errors = PageErrors::default();
        let thrown = json!({ "exceptionDetails": { "text": "Uncaught", "url": "http://localhost:5173/src/google.ts?t=171", "lineNumber": 13,
            "exception": { "description": "TypeError: client is undefined\n    at load (http://localhost:5173/src/google.ts:14:3)" } } });
        let error = heard(&mut errors, "Runtime.exceptionThrown", thrown).unwrap();
        assert_eq!(error, PageError { text: "TypeError: client is undefined".into(), at: "/src/google.ts:14".into(), network: false });
        assert_eq!(error.line(), "page error: TypeError: client is undefined (at /src/google.ts:14)");

        let logged = json!({ "type": "error", "args": [{ "type": "string", "value": "sign-in failed for https://api.example.com/v1/session?token=abc key sk-live-4eC39HqLyjWDarjtT1zdp7dc" }, { "type": "number", "value": 3 }],
            "stackTrace": { "callFrames": [{ "url": "http://localhost:5173/src/auth.ts", "lineNumber": 41 }] } });
        let error = heard(&mut errors, "Runtime.consoleAPICalled", logged).unwrap();
        assert_eq!(error.text, "sign-in failed for api.example.com/v1/session key [secret hidden] 3", "no query, no key");
        assert_eq!(error.at, "/src/auth.ts:42");

        let quiet = json!({ "type": "log", "args": [{ "type": "string", "value": "hello" }] });
        assert_eq!(heard(&mut errors, "Runtime.consoleAPICalled", quiet), None, "only errors");
        let network = json!({ "entry": { "level": "error", "source": "network", "text": "Failed to load resource: 500" } });
        assert_eq!(heard(&mut errors, "Log.entryAdded", network), None, "the network's own come with their request");
        let blocked = json!({ "entry": { "level": "error", "source": "security", "text": "Refused to frame 'https://x.example/'", "url": "https://app.example/a/0123456789abcdef0123/b.js", "lineNumber": 0 } });
        let error = heard(&mut errors, "Log.entryAdded", blocked).unwrap();
        assert_eq!(
            (error.text.as_str(), error.at.as_str()),
            ("Refused to frame 'x.example/'", "/a/…/b.js:1"),
            "a part like a token is left out"
        );
    }

    #[test]
    fn a_failed_request_is_named_by_its_method_and_path_and_its_status() {
        let mut errors = PageErrors::default();
        let sent = |id: &str, method: &str, url: &str| json!({ "requestId": id, "documentURL": "http://localhost:5173/", "request": { "method": method, "url": url } });
        for (id, method, url) in [
            ("1", "GET", "http://localhost:5173/api/session?sid=1"),
            ("2", "POST", "https://api.example.com/v1/users/1234567"),
            ("3", "GET", "http://localhost:5173/ok"),
            ("4", "GET", "http://localhost:5173/gone"),
        ] {
            assert_eq!(heard(&mut errors, "Network.requestWillBeSent", sent(id, method, url)), None);
        }
        let answer = |id: &str, status: u64| json!({ "requestId": id, "response": { "status": status, "url": "http://localhost:5173/x" } });
        let error = heard(&mut errors, "Network.responseReceived", answer("1", 500)).unwrap();
        assert_eq!(error, PageError { text: "/api/session".into(), at: "500".into(), network: true });
        assert_eq!(error.line(), "request failed: /api/session 500");
        assert_eq!(heard(&mut errors, "Network.responseReceived", answer("2", 403)).unwrap().text, "POST api.example.com/v1/users/…");
        assert_eq!(heard(&mut errors, "Network.responseReceived", answer("3", 200)), None);
        let failed =
            |id: &str, canceled: bool| json!({ "requestId": id, "errorText": "net::ERR_CONNECTION_REFUSED", "canceled": canceled });
        assert_eq!(heard(&mut errors, "Network.loadingFailed", failed("4", true)), None, "a request the page called off");
        assert_eq!(heard(&mut errors, "Network.loadingFailed", failed("3", false)), None, "one already answered is not named again");
        assert_eq!(errors.list().len(), 2);
    }

    #[test]
    fn a_pane_keeps_its_last_errors_and_no_repeat_in_a_row() {
        let mut errors = PageErrors::default();
        let thrown = |n: usize| json!({ "exceptionDetails": { "text": format!("Error {n}") } });
        assert!(heard(&mut errors, "Runtime.exceptionThrown", thrown(0)).is_some());
        assert_eq!(heard(&mut errors, "Runtime.exceptionThrown", thrown(0)), None, "the same error in a loop is kept once");
        for n in 1..MAX_ERRORS + 10 {
            heard(&mut errors, "Runtime.exceptionThrown", thrown(n));
        }
        let list = errors.list();
        assert_eq!(list.len(), MAX_ERRORS);
        assert_eq!((list[0].text.as_str(), list[MAX_ERRORS - 1].text.as_str()), ("Error 10", "Error 59"));
        errors.clear();
        assert!(errors.list().is_empty());
    }

    #[test]
    fn every_address_in_the_page_s_words_loses_its_query_and_a_huge_line_number_does_not_overflow() {
        let mut errors = PageErrors::default();
        let text = "socket failed wss://api.x.com/ws?token=abc ws://localhost:5173/hmr?t=1 ftp://files.x.com/a?k=v file:///C:/secret?x=1";
        let logged = json!({ "type": "error", "args": [{ "type": "string", "value": text }] });
        let error = heard(&mut errors, "Runtime.consoleAPICalled", logged).unwrap();
        assert_eq!(error.text, "socket failed api.x.com/ws localhost:5173/hmr ? ?");
        let far = json!({ "exceptionDetails": { "text": "Error far", "url": "http://localhost:5173/a.js", "lineNumber": u64::MAX } });
        assert!(heard(&mut errors, "Runtime.exceptionThrown", far).unwrap().at.starts_with("/a.js:"), "no overflow");
    }

    #[test]
    fn only_events_that_can_hold_an_error_are_parsed_and_no_failing_status_is_missed() {
        let answer =
            |status: &str| format!(r#"{{"requestId":"7.1","response":{{"url":"http://x/","status": {status},"statusText":"x"}}}}"#);
        assert_eq!(worth("Network.responseReceived", &answer("200")), Worth::Answered("7.1".into()));
        assert_eq!(worth("Network.responseReceived", &answer("304")), Worth::Answered("7.1".into()));
        assert_eq!(worth("Network.responseReceived", &answer("404")), Worth::Read);
        assert_eq!(worth("Network.responseReceived", &answer("503")), Worth::Read);
        assert_eq!(
            worth("Network.responseReceived", r#"{"requestId":"7.1","response":{"status":"odd"}}"#),
            Worth::Read,
            "unreadable: read"
        );
        assert_eq!(
            worth("Network.responseReceived", r#"{"requestId":"a\"b","response":{"status":200}}"#),
            Worth::Read,
            "an escaped id: read"
        );
        assert_eq!(worth("Runtime.consoleAPICalled", r#"{"type":"log","args":[{"type":"string","value":"hi"}]}"#), Worth::Skip);
        assert_eq!(worth("Runtime.consoleAPICalled", r#"{"type":"error","args":[]}"#), Worth::Read);
        assert_eq!(worth("Log.entryAdded", r#"{"entry":{"level":"warning","text":"x"}}"#), Worth::Skip);
        assert_eq!(worth("Network.requestWillBeSent", "{}"), Worth::Read);
        assert_eq!(worth("Network.loadingFailed", "{}"), Worth::Read);
        assert_eq!(worth("Page.frameNavigated", "{}"), Worth::Skip);
        let mut errors = PageErrors::default();
        let sent = json!({ "requestId": "7.1", "documentURL": "http://x/", "request": { "method": "GET", "url": "http://x/a" } });
        heard(&mut errors, "Network.requestWillBeSent", sent);
        errors.forget("7.1");
        let failed = json!({ "requestId": "7.1", "errorText": "net::ERR_FAILED" });
        assert_eq!(heard(&mut errors, "Network.loadingFailed", failed), None, "a forgotten request is not named");
    }
}
