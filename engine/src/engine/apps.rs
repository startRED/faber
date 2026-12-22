//! MCP Apps (docs/design/mcp-apps.md): what a tool step keeps of its app, and what the app's host may ask of the session's
//! own MCP client. The page is read from the server each time it is drawn; nothing here starts a CLI.

use super::*;
use crate::events::AppRequest;
use serde_json::Value;

/// One result kept for an app, as JSON. A larger one stays plain text in the step.
const RESULT_BYTES: usize = 1024 * 1024;
/// Apps kept in one conversation: each holds a result on disk.
const CONVERSATION_APPS: usize = 100;
const PAGE_BYTES: usize = 4 * 1024 * 1024;
const ARGUMENT_BYTES: usize = 64 * 1024;
/// Tool calls an app ran that may have changed something, kept on its step; the newest.
const RAN: usize = 10;
/// Tools that only read, which apps run without asking: at most this many in a conversation in a minute.
const READS: u32 = 30;
const MIME: &str = "text/html;profile=mcp-app";
const NO_SERVER: &str = "error.app.server";

/// What the screen needs to draw one app.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppView {
    pub html: String,
    /// The origins the resource declares, unchecked: the page server checks each before it enters a policy.
    pub connect: Vec<String>,
    pub resource: Vec<String>,
    pub arguments: Value,
    /// None when the call was cancelled before the server answered.
    pub result: Option<Value>,
    /// The tool's definition as the server lists it now.
    pub tool: Value,
    /// Where the server comes from: `own`, `catalog`, `project` or `user` (set up in the AI's own tool).
    pub source: &'static str,
    /// Whether pages may reach the network now (Web search): the shell's policy for this page follows it.
    pub network: bool,
    /// Whether this AI runs an app's tool calls under the person's permission rules; without that it runs none.
    pub tools: bool,
}

/// The answer to an app's `tools/call`: either the person is to be asked, or the server's result.
#[derive(Debug, Serialize)]
pub struct AppCall {
    pub ask: bool,
    pub result: Value,
}

fn origins(list: &Value) -> Vec<String> {
    list.as_array().into_iter().flatten().filter_map(Value::as_str).filter(|s| s.len() <= 256).take(32).map(String::from).collect()
}

/// The page and its declared origins from a `resources/read` answer.
fn page(uri: &str, read: &Value) -> Option<(String, Vec<String>, Vec<String>)> {
    let contents = read["contents"].as_array()?;
    let content = contents.iter().find(|c| c["uri"] == uri).or_else(|| contents.first())?;
    let mime: String = content["mimeType"].as_str()?.chars().filter(|c| !c.is_whitespace()).collect();
    if !mime.eq_ignore_ascii_case(MIME) {
        return None;
    }
    let html = match content["text"].as_str() {
        Some(text) => text.to_string(),
        None => {
            let blob = content["blob"].as_str().filter(|blob| blob.len() <= PAGE_BYTES * 2)?;
            String::from_utf8(base64::engine::general_purpose::STANDARD.decode(blob).ok()?).ok()?
        }
    };
    let csp = &content["_meta"]["ui"]["csp"];
    (html.len() <= PAGE_BYTES).then(|| (html, origins(&csp["connectDomains"]), origins(&csp["resourceDomains"])))
}

/// A tool an app may call: one of its server's, open to apps.
fn callable<'a>(tools: &'a Value, name: &str) -> Option<&'a Value> {
    let tool = tools["tools"].as_array()?.iter().find(|tool| tool["name"] == name)?;
    let visibility = &tool["_meta"]["ui"]["visibility"];
    let open = visibility.is_null() || visibility.as_array().is_some_and(|all| all.iter().any(|v| v == "app"));
    open.then_some(tool)
}

/// What a live session holds for a kept app.
struct Held {
    session: Session,
    app: AppRef,
    source: &'static str,
    /// Only Claude Code can put an app's call through the person's rules.
    tools: bool,
}

fn read_only(tool: &Value) -> bool {
    // Codex keeps MCP's name, Claude Code's status shortens it.
    tool["annotations"]["readOnlyHint"] == true || tool["annotations"]["readOnly"] == true
}

/// Why a request has no answer: the server or the CLI said no, or nothing came back, so it may have been carried out.
enum Lost {
    Failed(String),
    Silent,
}

async fn ask(session: &Session, request: AppRequest, secs: u64) -> Result<Value, Lost> {
    match tokio::time::timeout(Duration::from_secs(secs), session.apps(request)).await {
        Ok(Ok(Ok(answer))) => Ok(answer),
        Ok(Ok(Err(why))) => Err(Lost::Failed(why)),
        _ => Err(Lost::Silent),
    }
}

/// An app's request under way. The session is at work while it lasts: its idle timer, the warm limit and the eviction of
/// the conversation all wait. Dropping it, however the request ends, gives that back.
struct AppWork {
    core: Weak<slow_lock::Timed<Core>>,
    conv: String,
}

impl Drop for AppWork {
    fn drop(&mut self) {
        if let Some(core) = self.core.upgrade() {
            core.lock().unwrap_or_else(|e| e.into_inner()).app_work(&self.conv, false);
        }
    }
}

impl Core {
    /// Counts an app's request in or out, and starts the session's idle time again from here.
    pub(super) fn app_work(&mut self, conv: &str, starts: bool) {
        let count = self.app_calls.entry(conv.into()).or_default();
        *count = if starts { *count + 1 } else { count.saturating_sub(1) };
        if *count == 0 {
            self.app_calls.remove(conv);
        }
        self.tick += 1;
        if let Some(live) = self.live.get_mut(conv) {
            live.used = self.tick;
        }
        self.refresh_running();
    }

    fn app_guard(&mut self, conv: &str) -> AppWork {
        self.app_work(conv, true);
        AppWork { core: self.me.clone(), conv: conv.into() }
    }

    /// Puts a call's app on its step, the result in the conversation's detail pages, written off the engine's lock. A
    /// temporary chat writes nothing.
    pub(super) fn keep_app(&mut self, conv: &str, call: &str, mut app: AppRef, result: Option<Value>) {
        let allowed = self.store.settings().tuning().apps
            && self.convs.get(conv).is_some_and(|c| {
                c.area == Area::Project
                    && !c.temporary
                    && c.messages.iter().flat_map(|m| m.tools.iter().flatten()).filter(|t| t.app.is_some()).count() < CONVERSATION_APPS
            });
        let found = self.tool_of(conv, call).is_some_and(|tool| tool.parent.is_none() && !tool.declined && tool.app.is_none());
        if !allowed || !found || !app.uri.starts_with("ui://") || app.uri.len() > crate::content::MAX_PART_URI {
            return;
        }
        let project = self.convs.get(conv).and_then(|c| c.project_id.clone());
        app.config = self.app_server(&app.server, project.as_deref()).1;
        let Some(result) = result else { return self.attach_app(conv, call, app) };
        let text = result.to_string();
        if text.len() > RESULT_BYTES {
            return;
        }
        // Counted as work, so the conversation is still here when the pages are.
        self.app_work(conv, true);
        let (me, transcripts, flight) = (self.me.clone(), self.store.transcripts.clone(), self.saves.flights.begin());
        let (conv, call) = (conv.to_string(), call.to_string());
        self.opts.runtime.spawn_blocking(move || {
            let pages = transcripts.append_detail(&conv, &app_key(&call), &text);
            // Before the lock: a shutdown waits for flights while it holds it.
            drop(flight);
            let Some(core) = me.upgrade() else { return };
            let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
            if let Ok(pages) = pages {
                if core.convs.contains_key(&conv) {
                    app.result = Some(ToolDetail { pages, bytes: text.len(), hash: input_hash(&result) });
                    core.attach_app(&conv, &call, app);
                } else if !core.evicted.contains_key(&conv) {
                    // Deleted meanwhile: nothing of it stays behind.
                    let _ = transcripts.remove_conversation(&conv);
                }
            }
            core.app_work(&conv, false);
        });
    }

    fn attach_app(&mut self, conv: &str, call: &str, app: AppRef) {
        let current = self.live.get(conv).and_then(|l| l.turn.clone());
        let Some(m) = self.convs.get_mut(conv).and_then(|c| message_with_tool(&mut c.messages, current.as_deref(), call)) else { return };
        if let Some(tool) = m.tools.iter_mut().flatten().find(|t| t.id == call) {
            tool.app = Some(app);
        }
        let id = m.id.clone();
        self.push(conv, Some(&id), true);
        self.save(conv);
    }

    /// Leaves on the step that its app ran a tool: it happens outside any reply.
    fn note_app_call(&mut self, conv: &str, call: &str, name: &str) {
        let Some(m) = self.convs.get_mut(conv).and_then(|c| message_with_tool(&mut c.messages, None, call)) else { return };
        let Some(app) = m.tools.iter_mut().flatten().find(|t| t.id == call).and_then(|t| t.app.as_mut()) else { return };
        app.ran.push(name.into());
        let extra = app.ran.len().saturating_sub(RAN);
        app.ran.drain(..extra);
        let id = m.id.clone();
        self.push(conv, Some(&id), true);
        self.save(conv);
    }

    /// Where a server comes from, and a hash of how it is set up where Faber can read that: its own servers, the
    /// catalog's and those the project's `.mcp.json` names. One set up in the CLI itself has none, since Faber never reads
    /// the CLI's own settings.
    fn app_server(&self, server: &str, project: Option<&str>) -> (&'static str, Option<String>) {
        let hash = |value: Value| input_hash(&value);
        if let Some(own) = server.strip_prefix(crate::own_servers::PREFIX) {
            let saved = self.store.own_servers().unwrap_or_default().into_iter().find(|saved| saved.name == own);
            return ("own", saved.and_then(|saved| serde_json::to_value(saved).ok()).map(hash));
        }
        if let Some(id) = server.strip_prefix("faber-") {
            let store = self.catalog_store();
            let key = |ids: &[String]| store.server_identity_for(ids, Area::Project, Permissions::FullAccess, &[]);
            let found = key(&[id.into()]);
            return ("catalog", (found != key(&[])).then(|| hash(found.into())));
        }
        let folder = project.and_then(|id| self.store.projects().into_iter().find(|p| p.id == id)).map(|p| PathBuf::from(p.path));
        let entry = folder
            .and_then(|folder| std::fs::read_to_string(folder.join(".mcp.json")).ok())
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .map(|file| file["mcpServers"][server].clone())
            .filter(|entry| !entry.is_null());
        match entry {
            Some(entry) => ("project", Some(hash(entry))),
            None => ("user", None),
        }
    }

    /// The live session that holds a kept app's server, only in the mode where tool servers run. Refused when the server
    /// was switched off for the project, removed, or set up differently since the call ran.
    fn app_session(&mut self, conv: &str, call: &str) -> Result<Held, String> {
        if !self.store.settings().tuning().apps {
            return Err("error.app.off".into());
        }
        let (app, vendor, project) = self
            .load(conv)
            .filter(|c| c.area == Area::Project)
            .and_then(|c| {
                c.messages.iter().find_map(|m| {
                    let tool = m.tools.iter().flatten().find(|t| t.id == call)?;
                    Some((tool.app.clone()?, m.vendor?, c.project_id.clone()))
                })
            })
            .ok_or("error.messageGone")?;
        let (source, config) = self.app_server(&app.server, project.as_deref());
        let gone = config.is_none() && matches!(source, "own" | "catalog");
        if gone || config != app.config || self.project_disabled_servers(project.as_deref()).contains(&app.server) {
            return Err(NO_SERVER.into());
        }
        let full = self.access(conv) == Permissions::FullAccess;
        let live = self
            .live
            .get(conv)
            .filter(|l| full && l.vendor == vendor && l.permissions == Permissions::FullAccess && !l.retiring)
            .ok_or(NO_SERVER)?;
        Ok(Held { session: live.session.clone(), app, source, tools: vendor == Vendor::Claude })
    }

    /// Counts a tool run without asking; false past the minute's limit.
    fn app_read(&mut self, conv: &str) -> bool {
        let now = self.secs();
        let (since, count) = self.app_reads.entry(conv.into()).or_insert((now, 0));
        if now - *since >= 60.0 {
            (*since, *count) = (now, 0);
        }
        *count += 1;
        *count <= READS
    }
}

impl Engine {
    /// The page, arguments and result of the app on a tool step. Fails when its server is not running.
    pub async fn mcp_app(&self, conv: &str, call: &str) -> Result<AppView, String> {
        let (Held { session, app, source, tools: runs }, transcripts, _work) = {
            let mut core = self.core.lock().unwrap_or_else(|e| e.into_inner());
            let held = core.app_session(conv, call)?;
            (held, core.store.transcripts.clone(), core.app_guard(conv))
        };
        let read = ask(&session, AppRequest::Read { server: app.server.clone(), uri: app.uri.clone() }, 30).await.map_err(|_| NO_SERVER)?;
        let (html, connect, resource) = page(&app.uri, &read).ok_or("error.app.page")?;
        let tools = ask(&session, AppRequest::Tools { server: app.server.clone() }, 15).await.map_err(|_| NO_SERVER)?;
        let tool = tools["tools"].as_array().into_iter().flatten().find(|tool| tool["name"] == app.tool.as_str());
        let result = match app.result {
            Some(at) => {
                let text = transcripts.read_detail(conv, &app_key(call), at.pages, at.bytes).map_err(|e| e.key().to_string())?;
                let result: Value = serde_json::from_str(&text).map_err(|_| "error.store.corrupt")?;
                if input_hash(&result) != at.hash {
                    return Err("error.store.corrupt".into());
                }
                Some(result)
            }
            None => None,
        };
        let arguments = self.tool_detail(conv, call)?;
        let tool = tool.cloned().unwrap_or_else(|| serde_json::json!({ "name": app.tool }));
        let network = self.visual_network();
        Ok(AppView { html, connect, resource, arguments, result, tool, source, network, tools: runs })
    }

    /// Whether a drawn app may stay: refused as soon as it could not be drawn again. Answers whether pages may reach the
    /// network now.
    pub fn mcp_app_check(&self, conv: &str, call: &str) -> Result<bool, String> {
        self.core.lock().unwrap_or_else(|e| e.into_inner()).app_session(conv, call)?;
        Ok(self.visual_network())
    }

    /// A `tools/call` from an app: only to the server its step came from and only a tool open to apps. Without `approved`
    /// a tool that does not say it only reads is not run; the screen then asks the person.
    pub async fn mcp_app_call(&self, conv: &str, call: &str, name: &str, arguments: Value, approved: bool) -> Result<AppCall, String> {
        if name.len() > 256 || !arguments.is_object() || arguments.to_string().len() > ARGUMENT_BYTES {
            return Err("error.app.tool".into());
        }
        let (Held { session, app, tools: runs, .. }, _work) = {
            let mut core = self.core.lock().unwrap_or_else(|e| e.into_inner());
            let held = core.app_session(conv, call)?;
            (held, core.app_guard(conv))
        };
        if !runs {
            return Err("error.app.tool".into());
        }
        let tools = ask(&session, AppRequest::Tools { server: app.server.clone() }, 15).await.map_err(|_| NO_SERVER)?;
        let tool = callable(&tools, name).ok_or("error.app.tool")?;
        if !approved && !read_only(tool) {
            return Ok(AppCall { ask: true, result: Value::Null });
        }
        // The list took a while: the server or the access may have changed meanwhile.
        let session = self.core.lock().unwrap_or_else(|e| e.into_inner()).app_session(conv, call)?.session;
        if read_only(tool) {
            if !self.core.lock().unwrap_or_else(|e| e.into_inner()).app_read(conv) {
                return Err("error.app.often".into());
            }
        } else {
            // Noted before it is sent: it may be carried out even if nothing comes back.
            self.core.lock().unwrap_or_else(|e| e.into_inner()).note_app_call(conv, call, name);
        }
        let request = AppRequest::Call { server: app.server, tool: name.into(), arguments };
        let result = ask(&session, request, 120).await.map_err(|lost| match lost {
            // A rule, a hook or the CLI refused it before it reached the server.
            Lost::Failed(why) if why.starts_with("The tool did not run") => "error.app.tool",
            Lost::Failed(_) => "error.app.failed",
            Lost::Silent => "error.app.unknown",
        })?;
        if result.to_string().len() > PAGE_BYTES {
            return Err("error.app.large".into());
        }
        Ok(AppCall { ask: false, result })
    }
}

#[cfg(test)]
mod tests {
    use super::super::answer::tests::{engine, seed};
    use super::*;
    use crate::events::SessionCommand;
    use serde_json::json;

    type Asked = Arc<Mutex<Vec<AppRequest>>>;

    /// A session whose MCP client has one server with a plain tool, a read-only one and one only the model may call.
    fn server() -> (Session, Asked) {
        let asked = Asked::default();
        let log = asked.clone();
        let session = Session::from_fn(move |command| {
            let SessionCommand::Apps { request, reply } = command else { return };
            log.lock().unwrap().push(request.clone());
            if let AppRequest::Call { tool, .. } = &request {
                match tool.as_str() {
                    "denied" => {
                        let _ = reply.send(Err("The tool did not run: a rule denies it.".into()));
                        return;
                    }
                    "broken" => {
                        let _ = reply.send(Err("boom".into()));
                        return;
                    }
                    "lost" => return drop(reply),
                    "huge" => {
                        let _ = reply.send(Ok(json!({ "content": "x".repeat(PAGE_BYTES) })));
                        return;
                    }
                    _ => {}
                }
            }
            let _ = reply.send(Ok(match request {
                AppRequest::Tools { .. } => json!({ "tools": [
                    { "name": "add" },
                    { "name": "list", "annotations": { "readOnlyHint": true } },
                    { "name": "secret", "_meta": { "ui": { "visibility": ["model"] } } },
                    { "name": "broken" }, { "name": "lost" }, { "name": "huge" }, { "name": "denied" },
                ] }),
                AppRequest::Read { uri, .. } => json!({ "contents": [{ "uri": uri, "mimeType": MIME, "text": "<p>app</p>",
                    "_meta": { "ui": { "csp": { "connectDomains": ["https://api.example.com"] } } } }] }),
                AppRequest::Call { .. } => json!({ "content": [] }),
            }));
        });
        (session, asked)
    }

    fn with_app(engine: &Engine, session: Session, server_name: &str) -> String {
        let id = seed(engine, session, &[("t1", &[])]);
        engine.with(|c| {
            let conversation = c.convs.get_mut(&id).unwrap();
            conversation.area = Area::Project;
            let message = conversation.messages.last_mut().unwrap();
            message.vendor = Some(c.live[&id].vendor);
            message.tools = Some(vec![ToolUse { id: "call".into(), input: json!({ "city": "Lima" }), ..Default::default() }]);
            c.live.get_mut(&id).unwrap().permissions = Permissions::FullAccess;
            c.set_access(&id, Permissions::FullAccess).unwrap();
            let event = EngineEvent::App {
                id: "call".into(),
                server: server_name.into(),
                tool: "show".into(),
                uri: "ui://maps/show".into(),
                result: Some(Box::new(json!({ "content": [], "structuredContent": { "n": 1 } }))),
            };
            let sid = c.live[&id].sid;
            c.handle(&id, sid, event);
        });
        id
    }

    /// The result's pages are written off the lock.
    async fn kept(engine: &Engine, id: &str) {
        for _ in 0..500 {
            if engine.with(|c| c.convs[id].messages.iter().flat_map(|m| m.tools.iter().flatten()).any(|t| t.app.is_some())) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("the app was never kept");
    }

    #[tokio::test]
    async fn a_call_under_way_holds_the_session_and_gives_it_back_however_it_ends() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let (session, _) = server();
        let id = with_app(&engine, session, "maps");
        kept(&engine, &id).await;
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().status = Some(Status::Done);
            c.live.get_mut(&id).unwrap().turn = None;
        });
        assert!(engine.with(|c| c.session_idle(&id)));
        let before = engine.with(|c| c.live[&id].used);
        let work = engine.with(|c| c.app_guard(&id));
        let second = engine.with(|c| c.app_guard(&id));
        assert!(!engine.with(|c| c.session_idle(&id)), "neither the idle timer nor the warm limit may close it");
        drop(work);
        assert!(!engine.with(|c| c.session_idle(&id)));
        drop(second);
        assert!(engine.with(|c| c.session_idle(&id) && c.app_calls.is_empty() && c.live[&id].used > before));
        engine.mcp_app_call(&id, "call", "broken", json!({}), true).await.unwrap_err();
        assert!(engine.with(|c| c.app_calls.is_empty()));
    }

    #[tokio::test]
    async fn a_failed_a_lost_and_an_oversized_call_say_so_and_stay_noted_on_the_step() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let (session, _) = server();
        let id = with_app(&engine, session, "maps");
        kept(&engine, &id).await;
        for (tool, key) in
            [("broken", "error.app.failed"), ("lost", "error.app.unknown"), ("huge", "error.app.large"), ("denied", "error.app.tool")]
        {
            assert_eq!(engine.mcp_app_call(&id, "call", tool, json!({}), true).await.unwrap_err(), key);
        }
        engine.mcp_app_call(&id, "call", "list", json!({}), false).await.unwrap();
        let step = engine.open(&id).unwrap().messages.last().unwrap().tools.clone().unwrap();
        assert_eq!(step[0].app.as_ref().unwrap().ran, ["broken", "lost", "huge", "denied"], "a tool that only reads is not noted");
    }

    fn own(url: &str) -> crate::own_servers::OwnServer {
        crate::own_servers::OwnServer {
            name: "maps".into(),
            revision: String::new(),
            command: String::new(),
            args: vec![],
            env: Default::default(),
            url: url.into(),
            headers: Default::default(),
        }
    }

    #[tokio::test]
    async fn a_server_switched_off_changed_or_removed_answers_its_drawn_apps_nothing() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let folder = tempfile::tempdir().unwrap();
        let project = engine.add_project(&folder.path().to_string_lossy()).unwrap();
        let (session, _) = server();
        engine.save_own_mcp_server(own("https://example.com/mcp"), false).unwrap();
        let id = with_app(&engine, session, "own-maps");
        kept(&engine, &id).await;
        let config = engine.open(&id).unwrap().messages.last().unwrap().tools.clone().unwrap()[0].app.clone().unwrap().config.unwrap();
        assert!(config.len() == 64 && config.bytes().all(|b| b.is_ascii_hexdigit()), "a hash, never the setup: {config}");
        engine.with(|c| c.convs.get_mut(&id).unwrap().project_id = Some(project.id.clone()));
        let run = || engine.mcp_app_call(&id, "call", "list", json!({}), false);
        run().await.unwrap();
        engine.set_mcp_server(&project.id, "own-maps", false).unwrap();
        assert_eq!(run().await.unwrap_err(), NO_SERVER);
        engine.set_mcp_server(&project.id, "own-maps", true).unwrap();
        engine.save_own_mcp_server(own("https://other.example.com/mcp"), true).unwrap();
        assert_eq!(run().await.unwrap_err(), NO_SERVER, "another server under the same name");
        engine.remove_own_mcp_server("maps").unwrap();
        assert_eq!(run().await.unwrap_err(), NO_SERVER);
    }

    #[tokio::test]
    async fn an_ai_that_cannot_check_a_call_runs_none_and_reading_calls_are_limited() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let (session, asked) = server();
        let id = with_app(&engine, session, "maps");
        kept(&engine, &id).await;
        for _ in 0..READS {
            engine.mcp_app_call(&id, "call", "list", json!({}), false).await.unwrap();
        }
        assert_eq!(engine.mcp_app_call(&id, "call", "list", json!({}), false).await.unwrap_err(), "error.app.often");
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().vendor = Some(Vendor::Codex);
            c.live.get_mut(&id).unwrap().vendor = Vendor::Codex;
        });
        asked.lock().unwrap().clear();
        assert_eq!(engine.mcp_app_call(&id, "call", "add", json!({}), true).await.unwrap_err(), "error.app.tool");
        assert!(asked.lock().unwrap().is_empty());
        assert!(!engine.mcp_app(&id, "call").await.unwrap().tools, "the page still draws");
    }

    #[tokio::test]
    async fn access_lost_while_the_tool_list_was_read_stops_the_call() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let waiting = Arc::new(Mutex::new(None));
        let held = waiting.clone();
        let called = Asked::default();
        let log = called.clone();
        let session = Session::from_fn(move |command| {
            let SessionCommand::Apps { request, reply } = command else { return };
            match request {
                AppRequest::Tools { .. } => *held.lock().unwrap() = Some(reply),
                other => log.lock().unwrap().push(other),
            }
        });
        let id = with_app(&engine, session, "maps");
        kept(&engine, &id).await;
        let change = async {
            while waiting.lock().unwrap().is_none() {
                tokio::task::yield_now().await;
            }
            engine.set_access(&id, Permissions::Ask).unwrap();
            assert_eq!(engine.mcp_app_check(&id, "call").unwrap_err(), NO_SERVER);
            let reply: tokio::sync::oneshot::Sender<Result<Value, String>> = waiting.lock().unwrap().take().unwrap();
            let _ = reply.send(Ok(json!({ "tools": [{ "name": "add" }] })));
        };
        let (answer, ()) = tokio::join!(engine.mcp_app_call(&id, "call", "add", json!({}), true), change);
        assert_eq!(answer.unwrap_err(), NO_SERVER);
        assert!(called.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn an_app_is_kept_with_its_step_and_read_back_from_the_running_server() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let (session, _) = server();
        let id = with_app(&engine, session, "maps");
        kept(&engine, &id).await;
        let step = engine.open(&id).unwrap().messages.last().unwrap().tools.clone().unwrap();
        assert_eq!(step[0].app.as_ref().unwrap().server, "maps");
        let view = engine.mcp_app(&id, "call").await.unwrap();
        assert_eq!((view.html.as_str(), view.connect.as_slice()), ("<p>app</p>", &["https://api.example.com".to_string()][..]));
        assert_eq!(view.arguments, json!({ "city": "Lima" }));
        assert_eq!(view.result.unwrap()["structuredContent"], json!({ "n": 1 }));
        engine.with(|c| {
            c.live.remove(&id);
        });
        assert_eq!(engine.mcp_app(&id, "call").await.unwrap_err(), NO_SERVER, "after a restart nothing runs");
    }

    #[tokio::test]
    async fn an_app_calls_only_its_servers_app_tools_and_asks_unless_the_tool_only_reads() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let (session, asked) = server();
        let id = with_app(&engine, session, "maps");
        kept(&engine, &id).await;
        let run = |name: &'static str, approved| engine.mcp_app_call(&id, "call", name, json!({}), approved);
        let calls = || asked.lock().unwrap().iter().filter(|r| matches!(r, AppRequest::Call { .. })).count();
        assert!(run("add", false).await.unwrap().ask);
        assert_eq!(calls(), 0);
        assert_eq!(run("secret", true).await.unwrap_err(), "error.app.tool");
        assert_eq!(run("missing", true).await.unwrap_err(), "error.app.tool");
        assert!(!run("list", false).await.unwrap().ask);
        assert!(!run("add", true).await.unwrap().ask);
        assert_eq!(calls(), 2);
        assert!(asked.lock().unwrap().iter().all(|r| match r {
            AppRequest::Tools { server } | AppRequest::Read { server, .. } | AppRequest::Call { server, .. } => server == "maps",
        }));
        engine.set_access(&id, Permissions::Ask).unwrap();
        assert_eq!(run("list", false).await.unwrap_err(), NO_SERVER, "only in Full access");
    }

    #[test]
    fn only_an_html_app_page_is_drawn() {
        let read = |mime: &str, body: Value| {
            let mut content = json!({ "uri": "ui://a", "mimeType": mime });
            content.as_object_mut().unwrap().extend(body.as_object().unwrap().clone());
            json!({ "contents": [content] })
        };
        assert_eq!(page("ui://a", &read("text/html; profile=mcp-app", json!({ "blob": "PGI+" }))).unwrap().0, "<b>");
        assert!(page("ui://a", &read("text/html", json!({ "text": "<b>" }))).is_none());
    }
}
