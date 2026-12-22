use super::*;
use crate::events::{Delivery, Session, SessionCommand};
use crate::model::Permissions;
use crate::proc::{self, Spawner, TurnWatch};
use std::collections::VecDeque;
use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::time::Instant;

/// What this driver cannot keep away from a protected folder, for the engine and the lead to read.
pub const PROTECTED_FOLDER_LIMIT: &str = "Antigravity cannot keep out a protected folder within the working folder, within its      own temp folder, within an approved command's or MCP tool's reach, behind a junction changed after the request was      judged, or named by a tool whose input does not carry `file_path`.";
pub const BRIDGE_CLOSED: &str = "agy.bridgeClosed";

pub struct AgyOptions {
    pub bin: String,
    pub cwd: PathBuf,
    pub data: PathBuf,
    pub model: Option<String>,
    pub effort: String,
    pub resume: Option<String>,
    pub permissions: Permissions,
    pub builtin: Option<(PathBuf, crate::helper::Tools)>,
    pub leads: bool,
    /// Faber's persona and the chat group's instructions, as Claude and Codex get them: sent once, ahead of the first
    /// request of a new native session. None for helpers and bench runs that turn the persona off.
    pub persona: Option<String>,
    /// The folder names of the project's own skills that are not in use (R606): the CLI is told to skip them.
    pub skills_off: Vec<String>,
    /// The launch checked that the folder brings nothing this CLI runs by itself, or that the person trusted it.
    pub own_config: bool,
    pub spawn: Spawner,
}

/// The project skills the CLI is told to skip. Antigravity reads `.agents/skills` of the folder it works in by itself and
/// has no setting for one session; what it has is `exclude` in `config/skills.json` of its profile, read before each turn
/// and applied by folder name wherever it looks. Faber runs it with a profile of its own, so the list there is the names
/// every open session needs skipped: a name is skipped for all of them while one of them needs it, which errs on the
/// side of not loading. A read-only session works in an empty folder and names none.
mod skipped {
    use super::open_folder;
    use std::collections::{BTreeMap, BTreeSet};
    use std::io;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU64, Ordering};

    static OPEN: Mutex<BTreeMap<u64, (PathBuf, Vec<String>)>> = Mutex::new(BTreeMap::new());
    static NEXT: AtomicU64 = AtomicU64::new(1);
    const LIMIT: u64 = 1024 * 1024;

    /// Held by a session for as long as its process may read the profile; dropping it takes its names off the list.
    pub struct Skips(u64, PathBuf);

    impl Drop for Skips {
        fn drop(&mut self) {
            let mut open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
            open.remove(&self.0);
            let _ = write(&self.1, &open);
        }
    }

    /// Registers this session's names and writes the list before its process starts. An error means the CLI could load a
    /// skill that is not in use: the caller does not start it.
    pub fn skip(profile: &Path, names: &[String]) -> io::Result<Skips> {
        let mut open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
        let skips = Skips(NEXT.fetch_add(1, Ordering::Relaxed), profile.to_path_buf());
        open.insert(skips.0, (profile.to_path_buf(), names.to_vec()));
        let written = write(profile, &open);
        drop(open);
        // A session with nothing to skip starts even when a stale list could not be cleared: that only skips more.
        match written {
            Err(error) if !names.is_empty() => Err(error),
            _ => Ok(skips),
        }
    }

    fn write(profile: &Path, open: &BTreeMap<u64, (PathBuf, Vec<String>)>) -> io::Result<()> {
        let names: BTreeSet<&str> =
            open.values().filter(|(of, _)| of == profile).flat_map(|(_, names)| names.iter().map(String::as_str)).collect();
        let file = profile.join("config").join("skills.json");
        let found = match std::fs::symlink_metadata(&file) {
            Ok(meta) if meta.is_file() && meta.len() <= LIMIT => std::fs::read(&file).ok(),
            Ok(_) => return Err(io::Error::other("the skills list of Antigravity's profile is not a plain file")),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        if found.is_none() && names.is_empty() {
            return Ok(());
        }
        // Whatever else the file says is kept as it is; only `exclude` is Faber's.
        let mut list = found.and_then(|bytes| serde_json::from_slice::<serde_json::Map<String, serde_json::Value>>(&bytes).ok());
        let list = list.get_or_insert_with(Default::default);
        if names.is_empty() {
            list.remove("exclude");
        } else {
            list.insert("exclude".into(), names.into_iter().collect());
        }
        if list.is_empty() {
            return std::fs::remove_file(&file);
        }
        let config = open_folder(profile, "config")?;
        let part = config.join(format!(".skills-{}", uuid::Uuid::new_v4().simple()));
        let saved =
            std::fs::write(&part, serde_json::to_vec_pretty(list).map_err(io::Error::other)?).and_then(|()| std::fs::rename(&part, &file));
        if saved.is_err() {
            let _ = std::fs::remove_file(&part);
        }
        saved
    }
}

/// What the first turn of a process sends ahead of the person's request. A new native session gets the persona and,
/// with Faber's tools, their instructions. A resumed one already holds them in its history, so it only hears the tool
/// server's new name: repeating 7 to 9 KB on every restart after an idle close grew the history for nothing.
pub fn first_turn_text(
    persona: Option<&str>,
    server: Option<&str>,
    tools: &crate::helper::Tools,
    leads: bool,
    resumed: bool,
    request: &str,
) -> String {
    let mut instructions = String::new();
    if !resumed && let Some(persona) = persona.filter(|p| !p.is_empty()) {
        instructions.push_str(persona);
    }
    if let Some(name) = server {
        if !instructions.is_empty() {
            instructions.push_str("\n\n");
        }
        if resumed {
            instructions.push_str(&format!(
                "Faber's tools are now registered under mcp_{name}_; tool names from earlier in this conversation no longer exist. The instructions from the start of this conversation still apply."
            ));
        } else {
            instructions
                .push_str(&format!("Use the tools registered under mcp_{name}_ whenever these instructions refer to a Faber tool."));
            if tools.progress {
                // Verify is named only when this session has it (Ask mode offers none).
                instructions.push_str(&crate::persona::project_details(&crate::model::Tuning::default(), tools.verify, false));
                instructions.push_str(crate::persona::BIGGER_OFFER);
            }
            if tools.views {
                instructions.push_str(crate::persona::VIEWS);
            }
            if tools.helper {
                instructions.push_str(crate::helper::HELPERS);
            }
            if leads {
                instructions.push_str(crate::persona::LEADS);
            }
        }
    }
    if instructions.is_empty() { request.to_string() } else { format!("{instructions}\n\nUser request:\n{request}") }
}

fn environment(tmp: &Path) -> Vec<(&'static str, Option<OsString>)> {
    let mut changes = [
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "GOOGLE_GENAI_USE_VERTEXAI",
        "GOOGLE_CLOUD_PROJECT",
        "GOOGLE_CLOUD_LOCATION",
        "GCLOUD_PROJECT",
        "GOOGLE_CLOUD_QUOTA_PROJECT",
        "GOOGLE_OAUTH_ACCESS_TOKEN",
        "CLOUDSDK_AUTH_ACCESS_TOKEN",
    ]
    .into_iter()
    .map(|name| (name, None))
    .collect::<Vec<_>>();
    for name in ["TEMP", "TMP"].into_iter().chain((!cfg!(windows)).then_some("TMPDIR")) {
        changes.push((name, Some(tmp.as_os_str().to_owned())));
    }
    changes
}

fn open_folder(base: &Path, name: &str) -> io::Result<PathBuf> {
    let folder = base.join(name);
    match std::fs::create_dir(&folder) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error),
    }
    let meta = folder.symlink_metadata()?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(io::Error::other("Antigravity folder is a reparse point"));
        }
    }
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(io::Error::other("Antigravity folder is not a regular directory"));
    }
    Ok(folder)
}

fn real_path(cwd: &Path, path: &str) -> Option<String> {
    if path.is_empty() {
        return None;
    }
    let path = cwd.join(path);
    if !path.is_absolute() {
        return None;
    }
    let mut parent = path.as_path();
    let mut missing = Vec::new();
    let mut real = loop {
        match parent.canonicalize() {
            Ok(real) => break real,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                if !parent.symlink_metadata().is_err_and(|e| e.kind() == io::ErrorKind::NotFound) {
                    return None;
                }
                missing.push(parent.file_name()?);
                parent = parent.parent()?;
            }
            Err(_) => return None,
        }
    };
    if !missing.is_empty() && !real.is_dir() {
        return None;
    }
    real.extend(missing.into_iter().rev());
    let path = real.into_os_string().into_string().ok()?;
    Some(
        path.strip_prefix(r"\\?\UNC\").map(|p| format!(r"\\{p}")).or_else(|| path.strip_prefix(r"\\?\").map(str::to_owned)).unwrap_or(path),
    )
}

/// A path that names a place on a local disk: a drive letter on Windows, one leading slash elsewhere. Never a network share
/// (`\\host\share`, `//host`) or a device or verbatim path (`\\.\`, `\\?\`).
fn local_absolute(path: &str) -> bool {
    let bytes = path.as_bytes();
    if cfg!(windows) {
        bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && matches!(bytes[2], b'\\' | b'/')
    } else {
        path.starts_with('/') && !path.starts_with("//")
    }
}

/// Whether a read-only session may run one of agy's own tools: only a read of a file inside the project. The session works
/// in an empty folder of its own, so every access to the project is outside it and asks first (`acp-guard-outside`); a
/// read is allowed when its real path (junctions followed) is in the project, and everything else is refused: a write, a
/// command, a read anywhere else, a path that cannot be resolved.
///
/// The path's own text must be a plain local path before anything on disk is touched, so a network share or a device path
/// is refused without being opened; a short name (`C:\PROGRA~1`) is fine, since only the real path is compared. Its
/// real path must be a regular file in the project, never a folder, and never inside the AI tools' sign-in folders
/// (`kept_out`), even in a project that holds them.
fn read_only_allows(project: &str, work: &Path, tool: &str, input: &Value, kept_out: &[String]) -> bool {
    let Some(path) = input.get("file_path").and_then(Value::as_str) else { return false };
    tool == "Read"
        && local_absolute(path)
        && real_path(work, path).is_some_and(|real| {
            inside(project, &real) && !kept_out.iter().any(|folder| inside(folder, &real)) && Path::new(&real).is_file()
        })
}

/// The AI tools' sign-in folders and other secrets in the home folder, and Faber's data folder, as real paths: a
/// read-only session reads none of them, even in a project that holds the home folder.
fn kept_out(data: Option<&str>) -> Vec<String> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let names = [".claude", ".codex", ".gemini", ".antigravity", ".ssh", ".aws", ".azure", ".config", ".gnupg", ".docker", ".kube"];
    home.iter()
        .flat_map(|home| names.iter().map(move |name| home.join(name)))
        .filter_map(|folder| folder.to_str().and_then(|text| real_path(Path::new(text), text)))
        .chain(data.map(str::to_owned))
        .collect()
}

/// Whether `path` is `root` or under it, both real paths as `real_path` writes them (case-blind on Windows).
fn inside(root: &str, path: &str) -> bool {
    let fold = |s: &str| {
        let s = s.trim_end_matches(['/', '\\']).to_owned();
        if cfg!(windows) { s.replace('/', "\\").to_lowercase() } else { s }
    };
    let (root, path) = (fold(root), fold(path));
    let sep = if cfg!(windows) { '\\' } else { '/' };
    !root.is_empty() && (path == root || path.strip_prefix(&root).is_some_and(|rest| rest.starts_with(sep)))
}

pub fn start(opts: AgyOptions, servers: &[Launch], mut on_event: crate::claude::EventSink) -> Result<Session, String> {
    if !matches!(opts.permissions, Permissions::Ask | Permissions::FullAccess | Permissions::Plan) {
        return Err("error.notConnected".into());
    }
    // Plan is the read-only session of a helper or a reviewer: agy has no mode that stops a write inside its working folder,
    // so it works in an empty folder of its own and Faber answers every access to the project itself (`read_only_allows`).
    let read_only = opts.permissions == Permissions::Plan;
    // Faber's own tools are approved without a card, so a read-only session gets none of them.
    // The CLI runs a folder's own servers and hooks with the first message, and has no way to leave them out.
    let home = crate::project_settings::home();
    if !read_only
        && !opts.own_config
        && !crate::project_settings::found_by(crate::model::Vendor::Gemini, &opts.cwd, home.as_deref()).is_empty()
    {
        return Err("error.projectSettings.waiting".into());
    }
    let builtin = opts.builtin.clone().filter(|_| !read_only);
    // A tool server runs outside any guard, so only Full access gets one (R195), as with the other drivers.
    let mut servers = if opts.permissions == Permissions::FullAccess { servers.to_vec() } else { Vec::new() };
    let mut bridge = None;
    let mut tools = crate::helper::Tools::default();
    let mut builtin_name = None;
    if let Some((command, offered)) = builtin.filter(|(_, offered)| offered.any())
        && let Ok(link) =
            bridge::Bridge::bind().inspect_err(|error| eprintln!("faber: Antigravity's local tool relay could not start: {error}"))
    {
        on_event = crate::codex::redact_sink(on_event, link.secret.clone());
        // A project or profile can already name a server "faber". Only this fresh name earns ACP auto-approval.
        let name = format!("faber{}", uuid::Uuid::new_v4().simple());
        servers.push(Launch {
            name: name.clone(),
            command,
            args: vec![stdio::FLAG.into(), link.port.to_string()],
            env: [(bridge::ENV.into(), link.secret.clone())].into(),
            remote: None,
        });
        builtin_name = Some(name);
        tools = offered;
        bridge = Some(link);
    }
    let folder = open_folder(&opts.data, "antigravity").map_err(|_| "error.driverStopped")?;
    let profile = open_folder(&folder, "profile").map_err(|_| "error.driverStopped")?;
    let skips = skipped::skip(&profile, if read_only { &[] } else { &opts.skills_off }).map_err(|error| {
        eprintln!("faber: Antigravity was not started, its list of skills to skip could not be written: {error}");
        "error.driverStopped"
    })?;
    // One temp folder per process, new each time and removed with it: the CLI reads and writes its temp folder unasked,
    // so nothing one conversation left there may wait for the next.
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let tmp = open_folder(&folder, "tmp").map_err(|_| "error.driverStopped")?.join(format!("{}-{stamp}", std::process::id()));
    std::fs::create_dir(&tmp).map_err(|_| "error.driverStopped")?;
    // A read-only session works in an empty folder inside its own temp folder, removed with it; anything it writes there
    // is thrown away, and the project is outside it.
    let data_root = opts.data.to_str().and_then(|data| real_path(Path::new(data), data));
    let (work, project) = if read_only {
        let work = tmp.join("work");
        let project = opts.cwd.to_str().and_then(|cwd| real_path(Path::new(cwd), cwd));
        // A project that holds Faber's data folder would hold this session's own folder and Antigravity's sign-in profile:
        // the project would no longer be outside it, so it does not start.
        let holds_data = project.as_deref().zip(data_root.as_deref()).is_some_and(|(project, data)| inside(project, data));
        let made = if holds_data { Err(io::Error::other("the project holds Faber's data folder")) } else { std::fs::create_dir(&work) };
        match (made, project) {
            (Ok(()), Some(project)) => (work, Some(project)),
            _ => {
                let _ = std::fs::remove_dir_all(&tmp);
                return Err("error.driverStopped".into());
            }
        }
    } else {
        (opts.cwd.clone(), None)
    };
    let kept_out = if read_only { kept_out(data_root.as_deref()) } else { Vec::new() };
    let cwd = work.to_str().ok_or("error.driverStopped")?;
    let args = ["acp".into(), "--gemini-dir".into(), profile.to_str().ok_or("error.driverStopped")?.into()];
    let started = proc::with_env(environment(&tmp), || (opts.spawn)(&opts.bin, &args, &work));
    let tree = started.as_ref().ok().and_then(|p| p.contained.as_ref()).and_then(proc::Containment::owned_tree);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let open = match &opts.resume {
        Some(id) => session_resume(2, id, cwd, &servers),
        None => session_new(2, cwd, &servers),
    };
    let secret = bridge.as_ref().map(|link| link.secret.clone());

    tokio::spawn(async move {
        // The names stay on the list until this task ends, which is when the process is gone or given up on.
        let _skips = skips;
        let mut child = match started {
            Ok(child) => child,
            Err(error) => {
                eprintln!("faber: Antigravity could not start: {error}");
                let _ = std::fs::remove_dir_all(&tmp);
                on_event(EngineEvent::Error { message: "error.driverStopped".into(), fatal: true });
                return on_event(EngineEvent::WriterExit { confirmed: true });
            }
        };
        let tail = proc::stderr_tail(child.stderr.take());
        let (requests, mut calls_in) = tokio::sync::mpsc::channel(1);
        let (calls_out, replies) = tokio::sync::mpsc::channel(32);
        let mut link = bridge.map(|bridge| Box::pin(bridge.run(requests, replies)));
        let mut calls = bridge::Calls::default();
        let mut lines = BufReader::new(child.stdout).lines();
        let mut reader = AcpReader::new();
        let builtin_prefix = builtin_name.as_ref().map(|name| format!("mcp__{name}__"));
        let mut bridge_ready = false;
        let mut queued = VecDeque::new();
        let mut startup = VecDeque::from([initialize(1, env!("CARGO_PKG_VERSION")), open]);
        let mut agy_version = String::new();
        let mut waiting = None;
        let mut next_id = 2;
        let mut ready = false;
        let mut retiring = false;
        let mut bridge_closed = false;
        let mut guided = false;
        let mut watch = TurnWatch::default();
        let mut startup_deadline = Some(Instant::now() + Duration::from_secs(30));
        let terminal = 'dialog: loop {
            if builtin_name.is_some() && link.is_none() && !bridge_closed {
                if !ready {
                    break Some("error.driverStopped");
                }
                // Let the current answer finish. The next turn resumes with a fresh tool server and secret.
                bridge_closed = true;
                retiring = true;
                bridge_ready = false;
                drop(calls.cancel(&on_event));
                on_event(EngineEvent::Reason(BRIDGE_CLOSED));
                if !watch.active() {
                    // Core may already have queued a prompt that we have not read. It ignores this error
                    // after retiring a truly idle session and settles any such prompt that raced the close.
                    break Some("error.driverStopped");
                }
            }
            let message = if waiting.is_none() {
                if let Some(setup) = startup.pop_front() {
                    Some(setup)
                } else if ready && !retiring {
                    queued.pop_front().map(|turn: crate::events::UserTurn| {
                        next_id += 1;
                        watch.begin();
                        let text = if guided {
                            turn.text
                        } else {
                            guided = true;
                            first_turn_text(
                                opts.persona.as_deref(),
                                builtin_name.as_deref(),
                                &tools,
                                opts.leads,
                                opts.resume.is_some(),
                                &turn.text,
                            )
                        };
                        let mut msg = prompt(next_id, reader.session(), &text);
                        if let Some(parts) = msg["params"]["prompt"].as_array_mut() {
                            parts.extend(
                                turn.images
                                    .into_iter()
                                    .map(|image| json!({ "type": "image", "mimeType": image.media_type, "data": image.base64 })),
                            );
                        }
                        msg
                    })
                } else {
                    None
                }
            } else {
                None
            };
            if let Some(msg) = message {
                waiting = msg["id"].as_u64();
                if proc::write_line(&mut *child.stdin, &msg).await.is_err() {
                    break Some("error.driverStopped");
                }
                reader.sent(&msg);
            }

            tokio::select! {
                _ = proc::wait_deadline(watch.deadline().or(startup_deadline)) => {
                    break Some(if watch.stopping() { "reason.interrupted" } else { "error.driverStopped" });
                }
                line = lines.next_line() => {
                    let Ok(Some(line)) = line else {
                        let code = tokio::time::timeout(Duration::from_millis(250), proc::exit_code(&mut child.child)).await;
                        let stderr = tail.lock().unwrap_or_else(|e| e.into_inner());
                        let scrubbed = secret.as_ref().map(|secret| stderr.replace(secret, "[redacted]"));
                        let detail = scrubbed.as_deref().unwrap_or(stderr.as_str());
                        eprintln!("faber: Antigravity exited (code {}): {detail}", code.as_deref().unwrap_or("unknown"));
                        break Some(if watch.stopping() { "reason.interrupted" } else { "error.driverStopped" });
                    };
                    let safe = secret.as_ref().filter(|secret| line.contains(secret.as_str())).map(|secret| line.replace(secret, "[redacted]"));
                    let Ok(msg) = serde_json::from_str::<Value>(safe.as_deref().unwrap_or(&line)) else {
                        reader.read(safe.as_deref().unwrap_or(&line));
                        continue;
                    };
                    let matched = msg["method"].is_null() && waiting.is_some() && msg["id"].as_u64() == waiting;
                    let events = reader.read_value(&msg);
                    let mut configured = false;
                    if matched {
                        waiting = None;
                        if !ready && msg["error"].is_object() {
                            let limit = msg["error"].to_string().contains("RESOURCE_EXHAUSTED").then_some("reason.fail.limit");
                            let reason = events.iter().find_map(|event| match event {
                                EngineEvent::Reason(key) => Some(*key),
                                _ => None,
                            });
                            if let Some(key) = reason.or(limit) {
                                on_event(EngineEvent::Reason(key));
                            }
                            // Opening a new conversation lost nothing; only a saved one that does not come back did.
                            let lost = msg["id"] == 2 && opts.resume.is_some();
                            break Some(reason.or(limit).unwrap_or(if lost { "error.sessionLost" } else { "error.driverStopped" }));
                        }
                        // The version from `initialize`, read with the models of the session's answer by the update sentinels.
                        if msg["id"] == 1 {
                            agy_version = msg["result"]["agentInfo"]["version"].as_str().unwrap_or_default().to_string();
                        }
                        if msg["id"] == 2 {
                            let models = msg["result"]["models"]["availableModels"].as_array();
                            on_event(EngineEvent::StartReport(Box::new(crate::sentinels::Seen::antigravity(&agy_version, models))));
                            if reader.session().is_empty() || opts.resume.as_deref().is_some_and(|id| id != reader.session()) {
                                break Some("error.sessionLost");
                            }
                            if let Some(model) = opts.model.as_deref().filter(|model| !model.is_empty()).map(crate::agy::successor) {
                                let model = model.as_ref();
                                next_id += 1;
                                let variant = format!("{model}-{}", opts.effort);
                                let available = msg["result"]["models"]["availableModels"].as_array();
                                let exact = [model, variant.as_str()].into_iter().find(|id| {
                                    available.into_iter().flatten().any(|m| m["modelId"] == *id)
                                });
                                if let Some(exact) = exact {
                                    startup.push_back(set_model(next_id, reader.session(), exact));
                                } else {
                                    startup.push_back(set_config_option(next_id, reader.session(), "model", model));
                                    next_id += 1;
                                    startup.push_back(set_config_option(next_id, reader.session(), "thought_level", &opts.effort));
                                }
                            }
                            next_id += 1;
                            startup.push_back(set_mode(next_id, reader.session(), "default"));
                        }
                        if !ready {
                            if !msg["result"].is_object() {
                                break Some("error.driverStopped");
                            }
                            ready = startup.is_empty();
                            if ready {
                                startup_deadline = None;
                                configured = true;
                            }
                        } else {
                            watch.finish();
                            for reply in calls.cancel(&on_event) {
                                let _ = calls_out.try_send(reply);
                            }
                        }
                    }
                    if let Some(refused) = AcpReader::unknown_request(&msg)
                        && proc::write_line(&mut *child.stdin, &refused).await.is_err()
                    {
                        break Some("error.driverStopped");
                    }
                    // A question in a form the reader cannot show is declined: agy would wait for its answer forever.
                    if msg["method"] == "elicitation/create" && events.is_empty()
                        && proc::write_line(&mut *child.stdin, &elicitation_answer(&msg["id"], None)).await.is_err()
                    {
                        break Some("error.driverStopped");
                    }
                    let fatal = events.iter().any(|event| matches!(event, EngineEvent::Error { fatal: true, .. }));
                    // ACP can reuse its tool IDs across prompts. The engine's asynchronous tool replies cannot.
                    let tool_id = |id: &str| builtin_name.as_ref().map_or_else(|| id.to_owned(), |name| format!("{name}:{next_id}:{id}"));
                    for mut event in events {
                        if msg["error"].is_object() && let EngineEvent::Done { reason, .. } = &mut event {
                            *reason = "reason.failed".into();
                        }
                        if let EngineEvent::Permission { request_id, tool, mut input } = event {
                            if !ready || watch.stopping() {
                                for answer in reader.cancel_pending() {
                                    if proc::write_line(&mut *child.stdin, &answer).await.is_err() {
                                        break 'dialog Some(if watch.stopping() { "reason.interrupted" } else { "error.driverStopped" });
                                    }
                                }
                                continue;
                            }
                            if let Some(name) = builtin_prefix.as_deref().and_then(|prefix| tool.strip_prefix(prefix)) {
                                // The bridge authorizes each tool with the same policy as the in-process MCP server.
                                let allow = bridge_ready && watch.active()
                                    && crate::helper::called(&json!(name), tools).is_some_and(|tool| {
                                        matches!(reader.asked(&request_id), Some(Asked::Permission { call, .. })
                                            if calls.approve(tool, tool_id(call), input))
                                    });
                                if let Some(answer) = reader.answer_permission(&request_id, allow)
                                    && proc::write_line(&mut *child.stdin, &answer).await.is_err()
                                {
                                    break 'dialog Some("error.driverStopped");
                                }
                                continue;
                            }
                            // A read-only session never shows a card: Faber decides each request itself.
                            if let Some(project) = project.as_deref() {
                                // Some(None) is a question; Some(Some((can_refuse, once))) a permission.
                                let asked = reader.asked(&request_id).map(|asked| match asked {
                                    Asked::Question { .. } => None,
                                    Asked::Permission { reject, once, .. } => Some((reject.is_some(), *once)),
                                });
                                let answer = match asked {
                                    // A question has nobody to answer it here: it is declined, so agy never waits on it.
                                    Some(None) => reader.answer_question(&request_id, None),
                                    // A refusal must be agy's own reject option: without one the session stops.
                                    Some(Some((false, _))) => break 'dialog Some("error.driverStopped"),
                                    Some(Some((true, once))) => {
                                        let allow = once
                                            && !tool.starts_with("mcp__")
                                            && read_only_allows(project, &work, &tool, &input, &kept_out);
                                        reader.answer_permission(&request_id, allow)
                                    }
                                    None => None,
                                };
                                if let Some(answer) = answer
                                    && proc::write_line(&mut *child.stdin, &answer).await.is_err()
                                {
                                    break 'dialog Some("error.driverStopped");
                                }
                                continue;
                            }
                            // The reader gives every tool of agy's own a `file_path` that is its target or empty; a tool
                            // server's arguments are its own business.
                            let path = input.get("file_path").and_then(Value::as_str);
                            if !tool.starts_with("mcp__") && input.get("file_path").is_some() {
                                if let Some(real) = path.and_then(|path| real_path(&opts.cwd, path)) {
                                    input["file_path"] = real.into();
                                } else if let Some(answer) = reader.answer_permission(&request_id, false) {
                                    if proc::write_line(&mut *child.stdin, &answer).await.is_err() {
                                        break 'dialog Some("error.driverStopped");
                                    }
                                    continue;
                                }
                            }
                            on_event(EngineEvent::Permission { request_id, tool, input });
                        } else {
                            match &mut event {
                                EngineEvent::Tool { id, name, .. } => {
                                    if builtin_prefix.as_deref().is_some_and(|prefix| name.starts_with(prefix)) {
                                        // The MCP invocation records this step with its actual arguments.
                                        continue;
                                    }
                                    *id = tool_id(id);
                                }
                                EngineEvent::ToolResult(crate::events::ToolResult { id, .. }) => {
                                    *id = tool_id(id);
                                    calls.observed_result(id);
                                }
                                _ => {}
                            }
                            on_event(event);
                        }
                    }
                    if configured && let Some(model) = opts.model.as_ref().filter(|model| !model.is_empty()) {
                        on_event(EngineEvent::Started { session_id: reader.session().into(), model: model.clone() });
                    }
                    if fatal || retiring && matched {
                        break None;
                    }
                }
                _ = async { link.as_mut().expect("bridge is present").await }, if link.is_some() => {
                    link = None;
                }
                Some(request) = calls_in.recv(), if link.is_some() => {
                    bridge_ready |= request["method"] == "tools/list";
                    if let Some(reply) = calls.receive(request, tools, ready && watch.active() && !watch.stopping(), &on_event)
                        && calls_out.try_send(reply).is_err()
                    {
                        link = None;
                    }
                }
                command = rx.recv() => match command {
                    Some(SessionCommand::HelperReply { id, ok, text, pictures, ack }) => {
                        if let Some(reply) = calls.finish(&id, ok, &text, &pictures, ack, &on_event)
                            && calls_out.try_send(reply).is_err()
                        {
                            link = None;
                        }
                    }
                    Some(SessionCommand::Send(turn)) if !retiring => queued.push_back(turn),
                    Some(SessionCommand::Steer { tag, .. }) => on_event(EngineEvent::SteerFailed { tag }),
                    Some(SessionCommand::McpStatus { reply }) => { let _ = reply.send(None); }
                    Some(SessionCommand::StopBackground { ack, .. }) => { let _ = ack.send(Delivery::Unknown); }
                    Some(SessionCommand::Compact) => on_event(EngineEvent::CompactFinished(crate::events::CompactOutcome::Failed)),
                    Some(SessionCommand::Answer { request_id, allow, reply, ack }) => {
                        let answer = match reader.asked(&request_id) {
                            Some(Asked::Question { .. }) => reader.answer_question(&request_id, reply.as_ref()),
                            _ => reader.answer_permission(&request_id, allow),
                        };
                        let delivered = match answer {
                            Some(answer) if proc::write_line(&mut *child.stdin, &answer).await.is_ok() => Delivery::Delivered,
                            Some(_) => Delivery::WriteFailed,
                            None => Delivery::Unknown,
                        };
                        let _ = ack.send(delivered);
                        if delivered == Delivery::WriteFailed {
                            break Some("error.driverStopped");
                        }
                    }
                    Some(SessionCommand::Interrupt) if watch.active() => {
                        if !watch.stopping() {
                            queued.clear();
                            watch.interrupt();
                            for reply in calls.cancel(&on_event) {
                                let _ = calls_out.try_send(reply);
                            }
                            let deadline = watch.deadline().expect("interrupt starts the deadline");
                            let cancelled = tokio::time::timeout_at(deadline, async {
                                proc::write_line(&mut *child.stdin, &cancel(reader.session())).await?;
                                for answer in reader.cancel_pending() {
                                    proc::write_line(&mut *child.stdin, &answer).await?;
                                }
                                Ok::<_, proc::WriteError>(())
                            }).await;
                            if !matches!(cancelled, Ok(Ok(()))) {
                                break Some("reason.interrupted");
                            }
                        }
                    }
                    Some(SessionCommand::Interrupt) if !ready || !queued.is_empty() => break Some("reason.interrupted"),
                    Some(SessionCommand::Retire) if watch.active() => retiring = true,
                    Some(SessionCommand::Retire | SessionCommand::Close) | None => break None,
                    _ => {}
                }
            }
        };
        drop(calls.cancel(&on_event));
        drop(link);
        let fake = child.child.is_none() && child.contained.is_none();
        let mut confirmed = proc::stop_confirmed(&mut *child.stdin, &mut child.child, &mut child.contained).await || fake;
        on_event(EngineEvent::WriterExit { confirmed });
        if let Some(message) = terminal {
            on_event(EngineEvent::Error { message: message.into(), fatal: true });
        }
        while !confirmed && child.contained.is_some() {
            match rx.recv().await {
                Some(SessionCommand::Interrupt | SessionCommand::Close) => {
                    confirmed = proc::stop_confirmed(&mut *child.stdin, &mut child.child, &mut child.contained).await;
                    on_event(EngineEvent::WriterExit { confirmed });
                }
                None => break,
                _ => {}
            }
        }
        // shortcut: a temp folder whose process never confirmed its end, or outlived Faber, stays; sweep them once seen.
        if confirmed {
            let _ = std::fs::remove_dir_all(&tmp);
        }
    });
    Ok(Session::new(tx).with_tree(tree))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The skills not in use (R606) stay on the profile's list for as long as a session that needs them skipped is
    /// open, whatever else the file says is kept, and a list that cannot be written stops the start.
    #[test]
    fn skills_not_in_use_are_listed_in_the_profile_while_a_session_is_open() {
        let profile = tempfile::tempdir().unwrap();
        let file = profile.path().join("config").join("skills.json");
        let saved = || serde_json::from_slice::<serde_json::Value>(&std::fs::read(&file).unwrap()).unwrap();
        let names = |names: &[&str]| names.iter().map(|name| name.to_string()).collect::<Vec<_>>();

        let nothing = skipped::skip(profile.path(), &[]).unwrap();
        assert!(!file.exists(), "nothing to skip writes nothing");
        let first = skipped::skip(profile.path(), &names(&["came-with-repo"])).unwrap();
        assert_eq!(saved(), serde_json::json!({ "exclude": ["came-with-repo"] }));
        let second = skipped::skip(profile.path(), &names(&["other", "came-with-repo"])).unwrap();
        assert_eq!(saved(), serde_json::json!({ "exclude": ["came-with-repo", "other"] }));
        drop(first);
        assert_eq!(saved(), serde_json::json!({ "exclude": ["came-with-repo", "other"] }), "the other session still needs both");
        drop(second);
        assert!(!file.exists(), "the last session takes the list away");
        drop(nothing);

        // Another profile's sessions never reach this list.
        let elsewhere = tempfile::tempdir().unwrap();
        let _theirs = skipped::skip(elsewhere.path(), &names(&["theirs"])).unwrap();
        std::fs::write(&file, r#"{"include":["mine"],"exclude":["stale"]}"#).unwrap();
        let kept = skipped::skip(profile.path(), &names(&["new"])).unwrap();
        assert_eq!(saved(), serde_json::json!({ "include": ["mine"], "exclude": ["new"] }));
        drop(kept);
        assert_eq!(saved(), serde_json::json!({ "include": ["mine"] }));

        // Not a plain file: a session with something to skip does not start; one with nothing to skip does.
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&file).unwrap();
        assert!(skipped::skip(profile.path(), &names(&["new"])).is_err());
        assert!(skipped::skip(profile.path(), &[]).is_ok());
        assert!(file.is_dir());
    }

    #[test]
    fn resolves_paths() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, "").unwrap();
        let resolved = real_path(dir.path(), "file").unwrap();
        assert_eq!(Path::new(&resolved).canonicalize().unwrap(), file.canonicalize().unwrap());
        assert!(!resolved.starts_with(r"\\?\"));
        assert_eq!(
            real_path(dir.path(), "missing"),
            Some(dir.path().canonicalize().unwrap().join("missing").to_string_lossy().replace(r"\\?\", ""))
        );
        assert_eq!(real_path(dir.path(), "file/missing"), None);
        assert_eq!(real_path(dir.path(), ""), None);
        assert_eq!(real_path(dir.path(), file.to_str().unwrap()), Some(resolved));
    }

    #[test]
    fn a_read_only_session_reads_inside_the_project_and_nothing_else() {
        let project = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        std::fs::write(project.path().join("main.rs"), "").unwrap();
        std::fs::write(elsewhere.path().join("token.txt"), "").unwrap();
        let root = real_path(project.path(), project.path().to_str().unwrap()).unwrap();
        let at = |p: PathBuf| json!({ "file_path": p.to_str().unwrap() });
        std::fs::create_dir(project.path().join(".claude")).unwrap();
        std::fs::write(project.path().join(".claude").join("token.json"), "").unwrap();
        let secret = real_path(project.path(), project.path().join(".claude").to_str().unwrap()).unwrap();
        let none: &[String] = &[];
        let allows = |tool: &str, input: &Value| read_only_allows(&root, work.path(), tool, input, std::slice::from_ref(&secret));
        assert!(allows("Read", &at(project.path().join("main.rs"))));
        assert!(!allows("Read", &at(project.path().join("missing.rs"))), "only a file that is there");
        assert!(!allows("Read", &at(project.path().to_path_buf())), "never a folder");
        assert!(!allows("Write", &at(project.path().join("main.rs"))), "never a write");
        assert!(!allows("Bash", &json!({ "command": "type main.rs" })), "never a command");
        assert!(!allows("Read", &at(elsewhere.path().join("token.txt"))), "outside the project");
        assert!(!allows("Read", &json!({ "file_path": "main.rs" })), "relative to its own folder");
        assert!(!allows("Read", &json!({})), "no path");
        assert!(!allows("Read", &at(project.path().join("..").join("x"))), "climbs out");
        assert!(!allows("Read", &json!({ "file_path": "\\\\attacker.example\\share\\x" })), "a network path, never opened");
        assert!(!allows("Read", &at(project.path().join(".claude").join("token.json"))), "a sign-in folder, even in the project");
        assert!(read_only_allows(&root, work.path(), "Read", &at(project.path().join(".claude").join("token.json")), none));
    }

    #[test]
    fn a_read_only_session_never_starts_in_a_project_that_holds_fabers_data_folder() {
        let project = tempfile::tempdir().unwrap();
        let data = project.path().join("faber-data");
        std::fs::create_dir(&data).unwrap();
        let spawn = std::sync::Arc::new(|_: &str, _: &[String], _: &Path| -> io::Result<proc::Proc> {
            panic!("no process may start: Antigravity's profile would be inside the project")
        });
        let opts = AgyOptions {
            bin: "fake-agy".into(),
            cwd: project.path().into(),
            data: data.clone(),
            model: None,
            effort: "low".into(),
            resume: None,
            permissions: Permissions::Plan,
            builtin: None,
            leads: false,
            persona: None,
            skills_off: Vec::new(),
            own_config: false,
            spawn,
        };
        assert!(start(opts, &[], std::sync::Arc::new(|_| {})).is_err());
        let tmp = data.join("antigravity").join("tmp");
        assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0, "its temp folder is removed again");
    }

    #[test]
    fn a_folder_with_its_own_hooks_or_servers_waits_for_the_persons_yes() {
        let (project, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        std::fs::create_dir(project.path().join(".agents")).unwrap();
        std::fs::write(project.path().join(".agents/hooks.json"), "{}").unwrap();
        let spawned = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let open = |own_config, permissions| {
            let count = spawned.clone();
            let spawn = std::sync::Arc::new(move |_: &str, _: &[String], _: &Path| -> io::Result<proc::Proc> {
                count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                Err(io::Error::other("no process in a unit test"))
            });
            let opts = AgyOptions {
                bin: "fake-agy".into(),
                cwd: project.path().into(),
                data: data.path().into(),
                model: None,
                effort: "low".into(),
                resume: None,
                permissions,
                builtin: None,
                leads: false,
                persona: None,
                skills_off: Vec::new(),
                own_config,
                spawn,
            };
            start(opts, &[], std::sync::Arc::new(|_| {})).err()
        };
        let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
        let _entered = runtime.enter();
        assert_eq!(open(false, Permissions::FullAccess).as_deref(), Some("error.projectSettings.waiting"));
        assert_eq!(spawned.load(std::sync::atomic::Ordering::Relaxed), 0);
        open(true, Permissions::FullAccess);
        open(false, Permissions::Plan);
        assert_eq!(spawned.load(std::sync::atomic::Ordering::Relaxed), 2, "trusted, or working in an empty folder of its own");
    }

    #[test]
    fn only_a_plain_local_path_is_looked_at() {
        if cfg!(windows) {
            assert!(local_absolute("C:\\Users\\RUNNER~1\\AppData\\main.rs"), "a short name is still local");
            assert!(local_absolute("d:/app/main.rs"));
            for path in ["\\\\host\\share\\x", "//host/share/x", "\\\\?\\C:\\x", "\\\\.\\pipe\\x", "C:main.rs", "\\x", "main.rs"] {
                assert!(!local_absolute(path), "{path}");
            }
        } else {
            assert!(local_absolute("/home/me/app/main.rs"));
            for path in ["//host/share/x", "main.rs", ""] {
                assert!(!local_absolute(path), "{path}");
            }
        }
    }

    #[test]
    fn inside_means_the_folder_or_below_it() {
        let sep = if cfg!(windows) { '\\' } else { '/' };
        let root = format!("{sep}work{sep}app");
        assert!(inside(&root, &root));
        assert!(inside(&root, &format!("{root}{sep}src{sep}a.rs")));
        assert!(!inside(&root, &format!("{root}2{sep}a.rs")), "a sibling folder whose name starts the same");
        assert!(!inside(&root, &format!("{sep}work")));
        assert!(!inside("", &root));
        if cfg!(windows) {
            assert!(inside(r"C:\Work\App", r"c:\work\app\SRC\a.rs"));
        }
    }

    #[tokio::test]
    async fn a_read_only_session_starts_in_its_own_empty_folder_and_answers_each_request_itself() {
        tokio::time::timeout(Duration::from_secs(15), check_read_only()).await.unwrap();
    }

    async fn check_read_only() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        std::fs::write(project.path().join("main.rs"), "fn main() {}").unwrap();
        let (driver, fake) = tokio::io::duplex(16384);
        let (stdout, stdin) = tokio::io::split(driver);
        let process = std::sync::Mutex::new(Some(proc::Proc {
            stdin: Box::new(stdin),
            stdout: Box::new(stdout),
            stderr: None,
            child: None,
            contained: None,
        }));
        let spawned_in = std::sync::Arc::new(std::sync::Mutex::new(None));
        let seen = spawned_in.clone();
        let spawn = std::sync::Arc::new(move |_: &str, _: &[String], cwd: &Path| {
            *seen.lock().unwrap() = Some(cwd.to_path_buf());
            Ok(process.lock().unwrap().take().unwrap())
        });
        let opts = AgyOptions {
            bin: "fake-agy".into(),
            cwd: project.path().into(),
            data: data.path().into(),
            model: None,
            effort: "low".into(),
            resume: None,
            permissions: Permissions::Plan,
            builtin: None,
            leads: false,
            persona: None,
            skills_off: Vec::new(),
            own_config: false,
            spawn,
        };
        let server = Launch { name: "catalog".into(), command: "server".into(), args: vec![], env: Default::default(), remote: None };
        let (events, mut emitted) = tokio::sync::mpsc::unbounded_channel();
        let session = start(
            opts,
            &[server],
            std::sync::Arc::new(move |event| {
                let _ = events.send(event);
            }),
        )
        .unwrap();
        let work = spawned_in.lock().unwrap().clone().unwrap();
        assert!(work.ends_with("work") && work.is_dir(), "an empty folder of its own: {}", work.display());
        assert!(work.starts_with(data.path().join("antigravity").join("tmp")));
        assert_eq!(std::fs::read_dir(&work).unwrap().count(), 0);
        let (read, mut write) = tokio::io::split(fake);
        let mut lines = BufReader::new(read).lines();
        assert!(lines.next_line().await.unwrap().unwrap().contains("initialize"));
        proc::write_line(&mut write, &json!({"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}})).await.unwrap();
        let open: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(open["method"], "session/new");
        assert_eq!(Path::new(open["params"]["cwd"].as_str().unwrap()), work, "the session works there, not in the project");
        assert_eq!(open["params"]["mcpServers"], json!([]), "no tool server outside Full access");
        proc::write_line(&mut write, &json!({"id":2,"result":{"sessionId":"s"}})).await.unwrap();
        let mode: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(mode["params"]["modeId"], "default");
        proc::write_line(&mut write, &json!({"id":mode["id"],"result":{}})).await.unwrap();
        session.send(crate::events::UserTurn { text: "Review".into(), images: vec![] });
        let prompt: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(prompt["method"], "session/prompt");
        let inside_file = project.path().join("main.rs");
        let outside_file = data.path().join("secret.txt");
        for (id, name, kind, raw, option) in [
            ("1", "read_file", "read", json!({ "Path": inside_file }), "allow"),
            ("2", "write_file", "edit", json!({ "Path": inside_file, "Content": "x" }), "deny"),
            ("3", "run_command", "execute", json!({ "CommandLine": "del main.rs" }), "deny"),
            ("4", "read_file", "read", json!({ "Path": outside_file }), "deny"),
        ] {
            proc::write_line(
                &mut write,
                &json!({
                    "jsonrpc":"2.0", "id":id, "method":"session/request_permission",
                    "params":{
                        "sessionId":"s",
                        "toolCall":{"toolCallId":format!("call_{id}"),"name":name,"kind":kind,"args":raw,"rawInput":raw,"status":"pending"},
                        "options":[
                            {"optionId":"always","kind":"allow_always"},
                            {"optionId":"allow","kind":"allow_once"},
                            {"optionId":"deny","kind":"reject_once"}
                        ]
                    }
                }),
            )
            .await
            .unwrap();
            let answer: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(answer["id"], id);
            assert_eq!(answer["result"]["outcome"]["optionId"], option, "{name} {raw}: a one-time answer, never a standing grant");
        }
        // Offered only a standing grant, even a read inside the project is refused.
        let raw = json!({ "Path": inside_file });
        proc::write_line(
            &mut write,
            &json!({
                "jsonrpc":"2.0", "id":"5", "method":"session/request_permission",
                "params":{
                    "sessionId":"s",
                    "toolCall":{"toolCallId":"call_5","name":"read_file","kind":"read","args":raw,"rawInput":raw,"status":"pending"},
                    "options":[{"optionId":"always","kind":"allow_always"},{"optionId":"deny","kind":"reject_once"}]
                }
            }),
        )
        .await
        .unwrap();
        let answer: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(answer["result"]["outcome"]["optionId"], "deny");
        proc::write_line(&mut write, &json!({"id":prompt["id"],"result":{"stopReason":"end_turn"}})).await.unwrap();
        loop {
            match emitted.recv().await.unwrap() {
                EngineEvent::Permission { tool, .. } => panic!("a read-only session showed a card for {tool}"),
                EngineEvent::Done { ok, .. } => {
                    assert!(ok);
                    break;
                }
                _ => {}
            }
        }
        session.close();
    }

    #[test]
    fn child_environment_is_private_and_scrubs_credentials_by_name() {
        let tmp = Path::new("private-temp");
        let changes = environment(tmp).into_iter().collect::<HashMap<_, _>>();
        for name in
            ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_CLOUD_PROJECT"]
        {
            assert_eq!(changes[name], None);
        }
        for name in ["TEMP", "TMP"].into_iter().chain((!cfg!(windows)).then_some("TMPDIR")) {
            assert_eq!(changes[name].as_deref(), Some(tmp.as_os_str()));
        }
    }

    #[tokio::test]
    async fn project_tools_are_added_to_new_and_resumed_ask_sessions() {
        tokio::time::timeout(Duration::from_secs(15), check_project_tools()).await.unwrap();
    }

    async fn check_project_tools() {
        for (resume, idle_link_loss) in [(None, false), (Some("existing".to_string()), false), (None, true)] {
            let data = tempfile::tempdir().unwrap();
            let (driver, fake) = tokio::io::duplex(16384);
            let (stdout, stdin) = tokio::io::split(driver);
            let process = std::sync::Mutex::new(Some(proc::Proc {
                stdin: Box::new(stdin),
                stdout: Box::new(stdout),
                stderr: None,
                child: None,
                contained: None,
            }));
            let spawn = std::sync::Arc::new(move |_: &str, _: &[String], _: &Path| Ok(process.lock().unwrap().take().unwrap()));
            let opts = AgyOptions {
                bin: "fake-agy".into(),
                cwd: data.path().into(),
                data: data.path().into(),
                model: None,
                effort: "low".into(),
                resume: resume.clone(),
                permissions: Permissions::Ask,
                builtin: Some(("fake-faber".into(), crate::helper::Tools { progress: true, ..Default::default() })),
                leads: true,
                persona: None,
                skills_off: Vec::new(),
                own_config: false,
                spawn,
            };
            let (events, mut emitted) = tokio::sync::mpsc::unbounded_channel();
            let session = start(
                opts,
                &[],
                std::sync::Arc::new(move |event| {
                    let _ = events.send(event);
                }),
            )
            .unwrap();
            let (read, mut write) = tokio::io::split(fake);
            let mut lines = BufReader::new(read).lines();
            assert!(lines.next_line().await.unwrap().unwrap().contains("initialize"));
            proc::write_line(&mut write, &json!({"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}})).await.unwrap();
            let open: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(open["method"], if resume.is_some() { "session/resume" } else { "session/new" });
            let launch = &open["params"]["mcpServers"][0];
            let name = launch["name"].as_str().unwrap();
            assert!(name.starts_with("faber"));
            let port = launch["args"][1].as_str().unwrap().parse::<u16>().unwrap();
            let secret = launch["env"][0]["value"].as_str().unwrap();
            let address = (std::net::Ipv4Addr::LOCALHOST, port);
            let mut intruder = tokio::net::TcpStream::connect(address).await.unwrap();
            tokio::io::AsyncWriteExt::write_all(&mut intruder, &[b'x'; 64]).await.unwrap();
            assert_eq!(tokio::io::AsyncReadExt::read(&mut intruder, &mut [0]).await.unwrap(), 0);

            let stream = tokio::net::TcpStream::connect(address).await.unwrap();
            let (mcp_read, mut mcp_write) = stream.into_split();
            let mut mcp_output = BufReader::new(mcp_read).lines();
            tokio::io::AsyncWriteExt::write_all(&mut mcp_write, secret.as_bytes()).await.unwrap();
            proc::write_line(&mut mcp_write, &json!({"jsonrpc":"2.0","id":1,"method":"tools/list"})).await.unwrap();
            let list: Value = serde_json::from_str(&mcp_output.next_line().await.unwrap().unwrap()).unwrap();
            let listed = list["result"]["tools"].as_array().unwrap();
            assert!(listed.iter().any(|tool| tool["name"] == "status"));
            assert!(!listed.iter().any(|tool| tool["name"] == "verify" || tool["name"] == "browse"));
            assert!(tokio::net::TcpStream::connect(address).await.is_err());

            let call =
                json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"status","arguments":{"text":"Checking the bridge"}}});
            proc::write_line(&mut mcp_write, &call).await.unwrap();
            let denied: Value = serde_json::from_str(&mcp_output.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(denied["result"]["isError"], true);
            assert!(emitted.try_recv().is_err());

            proc::write_line(&mut write, &json!({"id":2,"result":{"sessionId":"existing"}})).await.unwrap();
            let mode: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(mode["method"], "session/set_mode");
            proc::write_line(&mut write, &json!({"id":mode["id"],"result":{}})).await.unwrap();
            session.send(crate::events::UserTurn { text: "Check".into(), images: vec![] });
            let prompt: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(prompt["method"], "session/prompt");
            assert!(prompt["params"]["prompt"][0]["text"].as_str().unwrap().contains(&format!("mcp_{name}_")));
            for (tool, option) in [("status", "allow"), ("verify", "reject")] {
                proc::write_line(
                    &mut write,
                    &json!({
                        "jsonrpc":"2.0", "id":"permit", "method":"session/request_permission",
                        "params":{
                            "sessionId":"existing",
                            "toolCall":{"toolCallId":tool,"name":format!("mcp_{name}_{tool}"),"kind":"other","rawInput":{}},
                            "options":[{"optionId":"allow","kind":"allow_once"},{"optionId":"reject","kind":"reject_once"}]
                        }
                    }),
                )
                .await
                .unwrap();
                let permission: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
                assert_eq!(permission["result"]["outcome"]["optionId"], option);
            }
            proc::write_line(&mut mcp_write, &call).await.unwrap();
            let mut step = None;
            loop {
                match emitted.recv().await.unwrap() {
                    EngineEvent::Tool { id, name, .. } if name == "Status" => step = Some(id),
                    EngineEvent::ProgressCall { id, tool, input } => {
                        assert_eq!(tool, crate::progress::STATUS_TOOL);
                        assert_eq!(input["text"], "Checking the bridge");
                        assert_eq!(step.as_deref(), Some(id.as_str()));
                        session.helper_reply(&id, true, "Status set.".into());
                        break;
                    }
                    _ => {}
                }
            }
            let answered: Value = serde_json::from_str(&mcp_output.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(answered["result"]["content"][0]["text"], "Status set.");
            if idle_link_loss {
                proc::write_line(&mut write, &json!({"id":prompt["id"],"result":{"stopReason":"end_turn"}})).await.unwrap();
                while !matches!(emitted.recv().await.unwrap(), EngineEvent::Done { ok: true, .. }) {}
                tokio::io::AsyncWriteExt::shutdown(&mut mcp_write).await.unwrap();
                let mut retired = false;
                while let Some(event) = emitted.recv().await {
                    match event {
                        EngineEvent::Reason(BRIDGE_CLOSED) => retired = true,
                        EngineEvent::Error { message, fatal: true } => {
                            assert!(retired);
                            assert_eq!(message, "error.driverStopped");
                            break;
                        }
                        _ => {}
                    }
                }
            } else if resume.is_none() {
                session.close();
                assert!(mcp_output.next_line().await.unwrap().is_none());
            } else {
                tokio::io::AsyncWriteExt::shutdown(&mut mcp_write).await.unwrap();
                assert!(mcp_output.next_line().await.unwrap().is_none());
                proc::write_line(&mut write, &json!({"id":prompt["id"],"result":{"stopReason":"end_turn"}})).await.unwrap();
                let mut finished = false;
                let mut retired = false;
                while let Some(event) = emitted.recv().await {
                    match event {
                        EngineEvent::Reason(BRIDGE_CLOSED) => retired = true,
                        EngineEvent::Done { ok, reason, .. } => {
                            assert!(ok);
                            assert!(retired);
                            assert_ne!(reason, BRIDGE_CLOSED);
                            finished = true;
                        }
                        EngineEvent::WriterExit { confirmed: true } => break,
                        _ => {}
                    }
                }
                assert!(finished);
            }
        }
    }
}
