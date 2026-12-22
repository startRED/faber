//! One pending, single-use visual document; never a file server or an engine-data origin.
use serde::Serialize;
use std::sync::Mutex;
use tauri::http::{Request, Response};

pub const OFFLINE: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'";
pub const LIVE: &str = "default-src 'none'; connect-src https:; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; base-uri 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'";
// Independent from the screen's unchanged loader authorization. Both header policies must pass.
const LOADER: &str = "script-src 'sha256-0bC38SaDD0B+6jvfczkP7RXTEuwNXQv1ydsZ0yMX1lg=' 'strict-dynamic'; sandbox allow-scripts; frame-ancestors tauri://localhost http://tauri.localhost";
const DEV_ANCESTOR: &str = if cfg!(debug_assertions) { " http://localhost:5173" } else { "" };
const LIMIT: usize = 8 * 1024 * 1024;

struct Page {
    path: String,
    bytes: Vec<u8>,
    policy: String,
}

/// The origins an MCP App declares (`_meta.ui.csp`), as the server wrote them: each is checked before it enters a policy.
#[derive(Debug, Default, serde::Deserialize)]
pub struct AppCsp {
    #[serde(default)]
    connect: Vec<String>,
    #[serde(default)]
    resource: Vec<String>,
}

/// Origins kept of one list.
const ORIGINS: usize = 16;

/// `https://host[:port]`, where the host may begin with `*.` above at least two names. Nothing else: no other scheme, path,
/// bare wildcard, quote, space or separator, so a declared origin can never add a directive or a source of its own.
fn origin_allowed(source: &str) -> bool {
    let Some(rest) = source.strip_prefix("https://") else { return false };
    let (host, port) = rest.split_once(':').map_or((rest, None), |(host, port)| (host, Some(port)));
    let host = host.strip_prefix("*.").unwrap_or(host);
    let label = |l: &str| !l.is_empty() && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    source.len() <= 260
        && host.split('.').count() >= 2
        && host.split('.').all(label)
        // The same rule as for any address a drawn page reaches: nothing of this computer or its network.
        && tauri::Url::parse(&source.replacen("://*.", "://", 1)).is_ok_and(|url| faber_engine::visual::public_https(&url))
        && port.is_none_or(|p| p.parse::<u16>().is_ok_and(|p| p > 0))
}

fn sources(list: &[String]) -> String {
    let clean = list.iter().map(|s| s.strip_suffix('/').unwrap_or(s)).filter(|s| origin_allowed(s));
    clean.take(ORIGINS).map(|s| format!(" {s}")).collect()
}

/// The policy of one app's page: with nothing declared it reaches no network. No frames, plugins, forms or base address
/// whatever it declares. Also says whether any origin survived.
fn app_policy(csp: &AppCsp) -> (String, bool) {
    let (connect, resource) = (sources(&csp.connect), sources(&csp.resource));
    let live = !connect.is_empty() || !resource.is_empty();
    let connect = if connect.is_empty() { " 'none'".into() } else { connect };
    let policy = format!(
        "default-src 'none'; script-src 'unsafe-inline'{resource}; style-src 'unsafe-inline'{resource}; img-src data: blob:{resource}; font-src data:{resource}; media-src data: blob:{resource}; connect-src{connect}; base-uri 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'"
    );
    (policy, live)
}
struct Session {
    id: String,
    revision: u64,
    pending: Option<Page>,
}
/// One frame's lease each: the side pane or a preview, and the views drawn inside replies.
const SESSIONS: usize = 8;
#[derive(Default)]
pub struct Pages(Mutex<Vec<Session>>);

#[derive(Serialize)]
pub struct Prepared {
    pub url: String,
    pub live: bool,
}

fn origin() -> &'static str {
    if cfg!(windows) { "http://faber-visual.localhost" } else { "faber-visual://localhost" }
}

pub fn navigation_allowed(url: &tauri::Url) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    let transport = (url.scheme() == "faber-visual" && url.host_str() == Some("localhost"))
        || (url.scheme() == "http" && url.host_str() == Some("faber-visual.localhost"));
    let path = url.path().strip_prefix('/').and_then(|path| path.strip_suffix(".html"));
    transport
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && path.is_some_and(|token| token.len() == 32 && token.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
}

impl Pages {
    pub fn open(&self) -> String {
        let id = uuid::Uuid::new_v4().simple().to_string();
        let mut sessions = crate::lock(&self.0);
        // A screen that reloads never closes its leases: the oldest make room.
        if sessions.len() >= SESSIONS {
            sessions.remove(0);
        }
        sessions.push(Session { id: id.clone(), revision: 0, pending: None });
        id
    }

    pub fn close(&self, id: &str) {
        crate::lock(&self.0).retain(|session| session.id != id);
    }

    pub fn prepare(&self, id: &str, revision: u64, document: String, live: bool) -> Result<Prepared, &'static str> {
        self.keep(id, revision, document, live, if live { LIVE } else { OFFLINE }.into())
    }

    /// An app's page, under the policy its declared origins allow.
    pub fn prepare_app(&self, id: &str, revision: u64, document: String, csp: &AppCsp) -> Result<Prepared, &'static str> {
        let (policy, live) = app_policy(csp);
        self.keep(id, revision, document, live, policy)
    }

    fn keep(&self, id: &str, revision: u64, document: String, live: bool, policy: String) -> Result<Prepared, &'static str> {
        if document.len() > LIMIT {
            return Err("error.messageGone");
        }
        let mut sessions = crate::lock(&self.0);
        let session = sessions.iter_mut().find(|session| session.id == id).ok_or("error.messageGone")?;
        if revision <= session.revision {
            return Err("error.messageGone");
        }
        session.revision = revision;
        let path = format!("/{}.html", uuid::Uuid::new_v4().simple());
        let url = format!("{}{path}", origin());
        session.pending = Some(Page { path, bytes: document.into_bytes(), policy });
        Ok(Prepared { url, live })
    }

    pub fn respond(&self, label: &str, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
        let url = tauri::Url::parse(&request.uri().to_string());
        let destination = request.headers().get("sec-fetch-dest").and_then(|value| value.to_str().ok());
        // WebView2 may omit headers added later by its network stack. Supplied destinations still constrain reads.
        let frame = destination == Some("iframe") || destination.is_none();
        let valid = label == "main"
            && request.method() == "GET"
            && frame
            && url.as_ref().is_ok_and(|url| url.as_str() != "about:blank" && navigation_allowed(url));
        let page = if valid {
            let mut sessions = crate::lock(&self.0);
            let wanted = sessions.iter_mut().find(|s| s.pending.as_ref().is_some_and(|page| request.uri().path() == page.path));
            wanted.and_then(|session| session.pending.take())
        } else {
            None
        };
        let (status, bytes, policy) = match page {
            Some(page) => (200, page.bytes, page.policy),
            None => (403, Vec::new(), "default-src 'none'; sandbox".into()),
        };
        Response::builder()
            .status(status)
            .header("Content-Type", "text/html; charset=utf-8")
            .header("Content-Security-Policy", format!("{policy}, {LOADER}{DEV_ANCESTOR}"))
            .header("Cache-Control", "no-store")
            .header("Referrer-Policy", "no-referrer")
            // No answer frame ever gets the microphone or the camera, whatever the system's own rule does (docs/design/voice.md).
            .header("Permissions-Policy", "microphone=(), camera=()")
            .header("X-Content-Type-Options", "nosniff")
            // A link's name is looked up before anything asks for it, which no content policy stops; once turned off by the
            // response, a page cannot turn it on again.
            .header("X-DNS-Prefetch-Control", "off")
            .body(bytes)
            .expect("fixed visual response headers are valid")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(url: &str) -> Request<Vec<u8>> {
        Request::builder().uri(url).header("Sec-Fetch-Dest", "iframe").body(Vec::new()).unwrap()
    }

    #[test]
    fn an_app_reaches_no_network_unless_it_declares_exact_https_origins() {
        let (policy, live) = app_policy(&AppCsp::default());
        assert!(!live && policy.contains("connect-src 'none'") && !policy.contains("https:"));
        let bad = [
            "*",
            "https://*",
            "https://*.com",
            "http://a.example.com",
            "wss://a.example.com",
            "https:",
            "data:",
            "https://a.example.com/path",
            "https://a.example.com; script-src *",
            "https://a.example.com 'unsafe-eval'",
            "'unsafe-eval'",
            "https://a.example.com,x",
            "https://localhost",
            "https://ipc.localhost",
            "https://user@example.com",
            "https://a..com",
            "https://a.example.com:0",
            "https://127.0.0.1",
            "https://192.168.1.1",
            "https://10.0.0.1:8443",
            "https://printer.local",
            "https://*.corp.internal",
        ];
        let csp = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let (policy, live) = app_policy(&AppCsp { connect: csp(&bad), resource: csp(&bad) });
        assert_eq!(policy, app_policy(&AppCsp::default()).0);
        assert!(!live);
        let declared = AppCsp { connect: csp(&["https://api.example.com:8443"]), resource: csp(&["https://*.cdn.example.com/"]) };
        let (policy, live) = app_policy(&declared);
        assert!(live);
        assert!(policy.contains("connect-src https://api.example.com:8443;"));
        assert!(policy.contains("script-src 'unsafe-inline' https://*.cdn.example.com;"));
        assert!(policy.contains("frame-src 'none'") && !policy.contains("unsafe-eval"));
        let pages = Pages::default();
        let id = pages.open();
        let page = pages.prepare_app(&id, 1, "app".into(), &declared).unwrap();
        let response = pages.respond("main", request(&page.url));
        assert_eq!(response.headers()["content-security-policy"].to_str().unwrap(), format!("{policy}, {LOADER}{DEV_ANCESTOR}"));
    }

    #[test]
    fn visual_protocol_serves_only_the_requested_bytes_once_with_both_header_policies() {
        let pages = Pages::default();
        let id = pages.open();
        for live in [false, true] {
            let page = pages.prepare(&id, if live { 2 } else { 1 }, "<form name=documentElement>private page</form>".into(), live).unwrap();
            let response = pages.respond("main", request(&page.url));
            assert_eq!(response.status(), 200);
            assert_eq!(response.body(), b"<form name=documentElement>private page</form>");
            let policies: Vec<_> = response.headers().get_all("content-security-policy").iter().map(|p| p.to_str().unwrap()).collect();
            assert_eq!(policies, [format!("{}, {LOADER}{DEV_ANCESTOR}", if live { LIVE } else { OFFLINE }).as_str()]);
            assert!(!response.headers().contains_key("access-control-allow-origin"));
            assert_eq!(response.headers()["cache-control"], "no-store");
            assert_eq!(response.headers()["x-dns-prefetch-control"], "off");
            assert_eq!(pages.respond("main", request(&page.url)).status(), 403, "consumed URLs cannot be read again");
        }
    }

    #[test]
    fn visual_protocol_missing_network_metadata_still_delivers_the_single_use_opaque_page() {
        let pages = Pages::default();
        let id = pages.open();
        let page = pages.prepare(&id, 1, "<p>Ready</p>".into(), false).unwrap();
        let missing = || Request::builder().uri(&page.url).body(Vec::new()).unwrap();
        assert_eq!(pages.respond("other-window", missing()).status(), 403);
        let response = pages.respond("main", missing());
        assert_eq!(response.status(), 200, "the native request need not yet contain Sec-Fetch-Dest");
        assert_eq!(response.body(), b"<p>Ready</p>");
        assert!(!response.headers().contains_key("access-control-allow-origin"));
        assert!(response.headers()["content-security-policy"].to_str().unwrap().contains("sandbox allow-scripts"));
        assert_eq!(pages.respond("main", missing()).status(), 403, "missing metadata cannot recover consumed bytes");
    }

    #[test]
    fn visual_protocol_refuses_other_views_methods_paths_and_reads_without_consuming_the_page() {
        let pages = Pages::default();
        let id = pages.open();
        let page = pages.prepare(&id, 1, "only this page".into(), false).unwrap();
        assert_eq!(pages.respond("browser", request(&page.url)).status(), 403);
        for path in ["/", "/index.html", "/../settings.json", "/%2e%2e/settings.json", "/other.html"] {
            assert_eq!(pages.respond("main", request(&format!("{}{path}", origin()))).status(), 403);
        }
        for destination in ["empty", "image", "document"] {
            let mut req = request(&page.url);
            req.headers_mut().insert("Sec-Fetch-Dest", destination.parse().unwrap());
            assert_eq!(pages.respond("main", req).status(), 403);
        }
        let mut post = request(&page.url);
        *post.method_mut() = tauri::http::Method::POST;
        assert_eq!(pages.respond("main", post).status(), 403);
        assert_eq!(pages.respond("main", request(&format!("{}?q=x", page.url))).status(), 403);
        assert_eq!(pages.respond("main", request(&page.url)).status(), 200);
    }

    #[test]
    fn visual_protocol_close_and_version_switch_release_bytes_and_refuse_late_preparations() {
        let pages = Pages::default();
        let first = pages.open();
        let old = pages.prepare(&first, 1, "old".into(), false).unwrap();
        let new = pages.prepare(&first, 2, "new".into(), true).unwrap();
        assert_eq!(pages.respond("main", request(&old.url)).status(), 403);
        assert_eq!(pages.respond("main", request(&new.url)).body(), b"new");
        let next = pages.open();
        pages.close(&first);
        assert!(pages.prepare(&first, 3, "late".into(), true).is_err());
        assert!(pages.prepare(&next, 1, "current".into(), false).is_ok());
        pages.close(&next);
        assert!(pages.prepare(&next, 2, "after close".into(), true).is_err());
        assert!(crate::lock(&pages.0).is_empty());
    }

    #[test]
    fn visual_protocol_an_older_preparation_cannot_replace_the_selected_version() {
        let pages = Pages::default();
        let id = pages.open();
        let newest = pages.prepare(&id, 2, "selected".into(), false).unwrap();
        assert!(pages.prepare(&id, 1, "late old version".into(), true).is_err());
        assert!(pages.prepare(&id, 2, "duplicate".into(), true).is_err());
        assert!(pages.prepare(&id, 3, "x".repeat(LIMIT + 1), true).is_err());
        assert_eq!(pages.respond("main", request(&newest.url)).body(), b"selected");
        assert!(crate::lock(&pages.0)[0].pending.is_none());
    }

    #[test]
    fn visual_protocol_each_frame_keeps_its_own_lease_and_the_oldest_make_room() {
        let pages = Pages::default();
        let (first, second) = (pages.open(), pages.open());
        let one = pages.prepare(&first, 1, "one".into(), false).unwrap();
        let two = pages.prepare(&second, 1, "two".into(), false).unwrap();
        assert_eq!(pages.respond("main", request(&two.url)).body(), b"two");
        assert_eq!(pages.respond("main", request(&one.url)).body(), b"one", "a second frame never replaces the first");
        let many: Vec<_> = (0..SESSIONS).map(|_| pages.open()).collect();
        assert_eq!(crate::lock(&pages.0).len(), SESSIONS);
        assert!(pages.prepare(&first, 2, "late".into(), false).is_err());
        many.iter().for_each(|id| pages.close(id));
        assert!(crate::lock(&pages.0).is_empty());
    }
}
