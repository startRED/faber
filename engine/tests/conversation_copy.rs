//! A project conversation works in a separate copy of its own (R201): a git worktree on a `faber/…` branch, made at its
//! first message, removed with the conversation, and never deleted with unsaved work unless the person says so. Git is a
//! scripted executor here: no process and no real repository.
use crate::support;

use faber_engine::cli::Cli;
use faber_engine::model::{Area, BranchOf, Conversation, FileInfo, Status, Vendor};
use faber_engine::proc::Spawner;
use faber_engine::project::git::{Executor, GitError, Invocation, Output};
use faber_engine::router::Choice;
use faber_engine::workspace::Attachment;
use faber_engine::{AppEvent, BranchRequest, Engine, EngineOptions, Loss, SendRequest, WarmRequest};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const HEAD: &str = "1111111111111111111111111111111111111111";
/// A commit the agent made on a detached HEAD in its copy: no branch holds it.
const LOOSE: &str = "2222222222222222222222222222222222222222";

/// What the scripted repository holds: whether the copy has uncommitted changes, and which refs hold its branch's tip.
#[derive(Default)]
struct Repo {
    root: PathBuf,
    dirty: bool,
    /// Besides the copy's own branch: a ref of the person's that holds its commits (saved), or none (unsaved).
    held: bool,
    /// The person's branch has the copy's work (merged).
    merged: bool,
    /// The agent left its branch: the copy's HEAD is a commit no branch has.
    detached: bool,
    /// Runs once while git makes a copy, as if something else happened in the engine at that moment.
    on_add: Option<Box<dyn FnOnce() + Send>>,
    /// Runs once while git reads a copy's status.
    on_status: Option<Box<dyn FnOnce() + Send>>,
    calls: Vec<Vec<String>>,
}

#[derive(Clone)]
struct Git(Arc<Mutex<Repo>>);

impl Executor for Git {
    fn execute(&mut self, call: &Invocation) -> Result<Output, GitError> {
        // The fixed `-c` pairs come first; what follows is the command.
        let mut args = call.args.as_slice();
        while args.first().is_some_and(|a| a == "-c") {
            args = &args[2..];
        }
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let mut repo = self.0.lock().unwrap();
        repo.calls.push(args.iter().map(|a| a.to_string()).collect());
        let say = |text: &str| Ok(Output { success: true, stdout: text.as_bytes().to_vec() });
        let no = || Ok(Output { success: false, stdout: vec![] });
        match args.as_slice() {
            ["rev-parse", "--show-toplevel", "--show-prefix"] => say(&format!("{}\n\n", repo.root.display())),
            ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"] => say(&format!("{HEAD}\n")),
            ["symbolic-ref", "--quiet", "HEAD"] if call.cwd == repo.root => say("refs/heads/main\n"),
            ["symbolic-ref", "--quiet", "HEAD"] if repo.detached => no(),
            ["symbolic-ref", "--quiet", "HEAD"] => {
                let branch = std::fs::read_to_string(call.cwd.join(".branch")).unwrap_or_default();
                say(&format!("refs/heads/{branch}\n"))
            }
            ["symbolic-ref", "--quiet", "--short", "HEAD"] => say(&std::fs::read_to_string(call.cwd.join(".branch")).unwrap_or_default()),
            ["rev-parse", "--path-format=absolute", "--git-common-dir"] => say(&format!("{}\n", repo.root.join(".git").display())),
            ["rev-parse", "--verify", "--quiet", r] if r.starts_with("refs/heads/faber/") => {
                let name = r.trim_start_matches("refs/heads/");
                let made = repo.calls.iter().any(|c| c.iter().any(|a| a == name) && c.first().is_some_and(|a| a == "worktree"));
                let gone = repo.calls.iter().any(|c| c.first().is_some_and(|a| a == "branch") && c.iter().any(|a| a == name));
                if made && !gone { say(&format!("{HEAD}\n")) } else { no() }
            }
            ["rev-parse", "--verify", "--quiet", "HEAD"] => say(&format!(
                "{}
",
                if repo.detached { LOOSE } else { HEAD }
            )),
            ["worktree", "add", "-b", branch, "--", path, _] | ["worktree", "add", "--", path, branch] => {
                std::fs::create_dir_all(path).unwrap();
                std::fs::write(Path::new(path).join(".branch"), branch).unwrap();
                if let Some(hook) = repo.on_add.take() {
                    drop(repo);
                    hook();
                }
                say("")
            }
            ["status", "--porcelain", "-z", ..] if repo.on_status.is_some() => {
                let hook = repo.on_status.take().unwrap();
                drop(repo);
                hook();
                say("")
            }
            ["status", "--porcelain", "-z", ..] => say(if repo.dirty { " M src/lib.rs\0" } else { "" }),
            ["for-each-ref", "--contains", tip, ..] if *tip == LOOSE => say(""),
            ["for-each-ref", "--contains", _, "--format=%(refname)", ..] => {
                let own = repo.calls.iter().rev().find_map(|c| c.iter().find(|a| a.starts_with("faber/")).cloned()).unwrap_or_default();
                say(&format!("refs/heads/{own}\n{}", if repo.held { "refs/heads/main\n" } else { "" }))
            }
            ["for-each-ref", "--format=%(upstream)", _] => say("\n"),
            ["merge-base", "--is-ancestor", ..] => {
                if repo.merged {
                    say("")
                } else {
                    no()
                }
            }
            ["merge-base", ..] | ["diff", ..] => no(),
            ["worktree", "remove", "--force", "--", path] => {
                let _ = std::fs::remove_dir_all(path);
                say("")
            }
            ["worktree", "prune"] | ["branch", "-D", _] => say(""),
            ["ls-files", ..] => say(""),
            other => panic!("unexpected git command {other:?}"),
        }
    }
}

struct Setup {
    engine: Engine,
    git: Arc<Mutex<Repo>>,
    cwds: Arc<Mutex<Vec<PathBuf>>>,
    project: String,
    folder: tempfile::TempDir,
    data: support::DataFolder,
}

/// An engine on `data`, as the app starts one: the CLI is a silent fake that notes where it starts, git is `runner`.
fn start(data: &support::DataFolder, cwds: &Arc<Mutex<Vec<PathBuf>>>, runner: impl Executor + Clone + Send + Sync + 'static) -> Engine {
    start_seen(data, cwds, runner, Arc::new(|_| {}))
}

/// The same, with every event the engine emits handed to `events`.
fn start_seen(
    data: &support::DataFolder,
    cwds: &Arc<Mutex<Vec<PathBuf>>>,
    runner: impl Executor + Clone + Send + Sync + 'static,
    events: Arc<dyn Fn(AppEvent) + Send + Sync>,
) -> Engine {
    let inner = support::fake(vec![]).spawn;
    let seen = cwds.clone();
    let spawn: Spawner = Arc::new(move |bin, argv, cwd| {
        seen.lock().unwrap().push(cwd.to_path_buf());
        inner(bin, argv, cwd)
    });
    let opts = EngineOptions {
        data_dir: data.path().into(),
        #[cfg(windows)]
        chat_dir: data.chat_path().into(),
        clis: BTreeMap::from([(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] })]),
        spawn,
        windows: false,
        claude_env_billed: false,
        max_warm: 3,
        idle: Duration::from_secs(120),
        runtime: tokio::runtime::Handle::current(),
        ask: None,
    };
    let engine = Engine::new(opts, events).unwrap();
    engine.set_git(Arc::new(move || Some(Box::new(runner.clone()) as Box<dyn Executor + Send>)));
    engine
}

fn setup() -> Setup {
    let data = support::DataFolder::new();
    let folder = support::canonical_tempdir().unwrap();
    let cwds: Arc<Mutex<Vec<PathBuf>>> = Arc::default();
    let git = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
    let engine = start(&data, &cwds, Git(git.clone()));
    let project = engine.add_project(&folder.path().to_string_lossy()).unwrap().id;
    Setup { engine, git, cwds, project, folder, data }
}

fn ask(project: &str, text: &str) -> SendRequest {
    SendRequest {
        conversation_id: None,
        area: Area::Project,
        project_id: Some(project.into()),
        text: text.into(),
        images: vec![],
        files: vec![],
        choice: Choice { vendor: "claude".into(), model: Some("haiku".into()), effort: None },
    }
}

/// Sends and waits for the copy: the message is recorded at once, but the copy is made away from the engine's lock and the
/// agent starts only in it.
async fn sent(engine: &Engine, req: SendRequest) -> String {
    let id = engine.send(req).unwrap();
    ready(engine, &id).await;
    id
}

async fn ready(engine: &Engine, id: &str) {
    // A copy named on the conversation but not attached yet has no repository (`root`).
    let made = || engine.open(id).and_then(|c| c.copy).is_some_and(|c| !c.root.is_empty() && Path::new(&c.path).is_dir());
    support::until(&format!("the copy of {id} was never made"), made).await;
}

async fn agent_started(cwds: &Mutex<Vec<PathBuf>>, count: usize) {
    support::until("the agent did not start after history capture", || cwds.lock().unwrap().len() >= count).await;
}

async fn agent_started_in(cwds: &Mutex<Vec<PathBuf>>, copy: &Path) {
    let expected = copy.canonicalize().unwrap();
    let started = || cwds.lock().unwrap().iter().any(|cwd| cwd.canonicalize().is_ok_and(|cwd| cwd == expected));
    support::until(&format!("the agent did not start in its copy {expected:?}"), started).await;
}

/// A copy is removed away from the engine's lock; give it a moment.
async fn gone(path: &Path) -> bool {
    support::until("the copy folder was not removed", || !path.exists()).await;
    true
}

#[tokio::test]
async fn move_chat_to_project_prepares_the_copy_for_keep_going() {
    automatic_first_project_turn(false).await;
}

#[tokio::test]
async fn move_chat_to_project_prepares_the_copy_for_another_conversations_ask() {
    automatic_first_project_turn(true).await;
}

async fn automatic_first_project_turn(asked: bool) {
    let data = support::DataFolder::new();
    let folder = support::work_folder();
    let cwds: Arc<Mutex<Vec<PathBuf>>> = Arc::default();
    let seen = cwds.clone();
    let (inner, made) = support::pipes();
    let spawn: Spawner = Arc::new(move |bin, args, cwd| {
        seen.lock().unwrap().push(cwd.to_path_buf());
        inner(bin, args, cwd)
    });
    let engine = Engine::new(
        EngineOptions {
            data_dir: data.path().into(),
            #[cfg(windows)]
            chat_dir: data.chat_path().into(),
            clis: BTreeMap::from([(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] })]),
            spawn,
            windows: false,
            claude_env_billed: false,
            max_warm: 3,
            idle: Duration::from_secs(120),
            runtime: tokio::runtime::Handle::current(),
            ask: None,
        },
        Arc::new(|_| {}),
    )
    .unwrap();
    engine.note_account_events(
        Vendor::Claude,
        vec![faber_engine::events::EngineEvent::Signals(faber_engine::signals::Signals {
            billing: Some(faber_engine::budget::Billing::Subscription),
            ..Default::default()
        })],
    );
    let git = Git(Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() })));
    engine.set_git(Arc::new(move || Some(Box::new(git.clone()) as Box<dyn Executor + Send>)));
    let project = engine.add_project(&folder.path().to_string_lossy()).unwrap().id;
    let mut record: faber_engine::model::Conversation =
        serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
    record.working_folder = None;
    record.choice = Some(ask(&project, "").choice);
    for m in record.messages.iter_mut() {
        m.attachments = None;
    }
    let id = record.id.clone();
    faber_engine::store::Store::new(data.path()).save_checked(&record).unwrap();
    engine.move_to_project(&id, &project).unwrap();
    let _asking = if asked {
        engine.send(ask(&project, "Ask the other conversation")).unwrap();
        let mut agent = support::next_pipe(&made).await;
        agent.say(serde_json::json!({"type":"system","subtype":"init","session_id":"parent","model":"claude-haiku-5-5"})).await;
        agent.say(serde_json::json!({"type":"control_request","request_id":"ask","request":{"subtype":"mcp_message","server_name":"faber",
                "message":{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"conversation","arguments":{"action":"ask","id":id,"message":"What remains?"},"_meta":{"claudecode/toolUseId":"ask"}}}}})).await;
        Some(agent)
    } else {
        engine.keep_going(&id, true).unwrap();
        None
    };
    let target = support::next_pipe(&made).await;
    let current = engine.open(&id).unwrap();
    let copy = current.copy.expect("an automatic first project turn must prepare its separate copy");
    assert!(!copy.root.is_empty(), "the copy is made before starting its session");
    assert!(!current.project_start_pending);
    assert_eq!(cwds.lock().unwrap().last(), Some(&copy.folder()), "never in the person's checkout, asked={asked}");
    support::until("the turn never reached its agent", || target.lines.lock().unwrap().iter().any(|m| m["type"] == "user")).await;
    let lines = target.lines.lock().unwrap();
    let first = lines.iter().find(|m| m["type"] == "user").expect("the turn reaches its agent");
    assert!(first.to_string().contains("Earlier in this conversation"), "the first turn also carries Chat's history");
    drop(lines);
    engine.shutdown();
}

#[tokio::test]
async fn move_chat_to_project_resolves_a_stale_chat_send_before_copies_and_attachments() {
    for attached in [false, true] {
        let data = support::DataFolder::new();
        let folder = support::work_folder();
        let cwds: Arc<Mutex<Vec<PathBuf>>> = Arc::default();
        let git = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
        let engine = start(&data, &cwds, Git(git));
        let project = engine.add_project(&folder.path().to_string_lossy()).unwrap();
        let mut record: faber_engine::model::Conversation =
            serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
        record.working_folder = None;
        for m in record.messages.iter_mut() {
            m.attachments = None;
        }
        let id = record.id.clone();
        faber_engine::store::Store::new(data.path()).save_checked(&record).unwrap();
        engine.move_to_project(&id, &project.id).unwrap();
        let mut req = SendRequest {
            conversation_id: Some(id.clone()),
            area: Area::Chat,
            project_id: None,
            ..ask(&project.id, "A message sent before the move finished")
        };
        if attached {
            req.files.push(faber_engine::workspace::Attachment { name: "late.txt".into(), base64: "bm90ZXM=".into() });
        }
        engine.send(req).unwrap();
        let accepted = engine.open(&id).unwrap();
        assert!(accepted.copy.is_some(), "a stale Chat area must still name the required project copy, attached={attached}");
        assert!(!accepted.project_start_pending, "the marker is consumed only with the copy already named");
        ready(&engine, &id).await;
        let current = engine.open(&id).unwrap();
        let copy = current.copy.unwrap();
        agent_started_in(&cwds, &copy.folder()).await;
        assert_eq!(current.area, Area::Project);
        assert_eq!(current.project_id.as_deref(), Some(project.id.as_str()));
        assert_eq!(*cwds.lock().unwrap(), vec![copy.folder()], "nothing starts in the person's checkout");
        assert!(!folder.path().join("attachments").exists(), "the stale area must not save attachments in the checkout");
        if attached {
            assert_eq!(std::fs::read(data.path().join("attachments").join(&id).join("late.txt")).unwrap(), b"notes");
            assert_eq!(current.messages[record.messages.len()].attachments.as_deref(), Some(["late.txt".to_string()].as_slice()));
        }
        engine.shutdown();
    }
}

#[tokio::test]
async fn move_chat_to_project_uses_the_current_copy_rule_at_its_first_project_turn_and_warmup() {
    for enabled_at_move in [false, true] {
        let s = setup();
        let store = faber_engine::store::Store::new(s.data.path());
        let mut projects = store.projects();
        projects[0].separate_copies = enabled_at_move;
        store.save_projects(&projects).unwrap();
        let mut record: faber_engine::model::Conversation =
            serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
        record.working_folder = None;
        for m in record.messages.iter_mut() {
            m.attachments = None;
        }
        let id = record.id.clone();
        store.save_checked(&record).unwrap();
        s.engine.move_to_project(&id, &s.project).unwrap();
        s.engine.shutdown();
        projects[0].separate_copies = !enabled_at_move;
        store.save_projects(&projects).unwrap();
        let reopened = start(&s.data, &s.cwds, Git(s.git.clone()));
        reopened.warm(WarmRequest {
            conversation_id: Some(id.clone()),
            area: Area::Project,
            project_id: Some(s.project.clone()),
            choice: ask(&s.project, "").choice,
        });
        if !enabled_at_move {
            assert!(s.cwds.lock().unwrap().is_empty(), "enabling copies after a move must block checkout warmup");
            sent(&reopened, SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Continue") }).await;
            let copy = reopened.open(&id).unwrap().copy.unwrap();
            support::until("no agent started after the move", || !s.cwds.lock().unwrap().is_empty()).await;
            assert_eq!(*s.cwds.lock().unwrap(), vec![copy.folder()]);
        } else {
            assert!(s.cwds.lock().unwrap().is_empty(), "project warmup must wait for the first rewind baseline even without copies");
            reopened.send(SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Continue") }).unwrap();
            agent_started(&s.cwds, 1).await;
            assert_eq!(s.cwds.lock().unwrap()[0].canonicalize().unwrap(), s.folder.path());
            assert!(reopened.open(&id).unwrap().copy.is_none());
            assert!(!s.git.lock().unwrap().calls.iter().any(|args| args.starts_with(&["worktree".into(), "add".into()])));
        }
        reopened.shutdown();
    }
}

#[tokio::test]
async fn move_chat_to_project_makes_its_separate_copy_only_at_the_next_turn_even_after_restart() {
    let s = setup();
    // A settled Chat record, with earlier messages, is enough: the next turn must still get its first project copy.
    let mut record: faber_engine::model::Conversation =
        serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
    record.area = Area::Chat;
    record.project_id = None;
    record.working_folder = None;
    record.copy = None;
    record.queued.clear();
    record.keep_going = None;
    record.archived_at = None;
    for m in record.messages.iter_mut() {
        m.attachments = None;
        m.permissions = None;
    }
    let id = record.id.clone();
    faber_engine::store::Store::new(s.data.path()).save_checked(&record).unwrap();
    s.engine.open(&id).unwrap();
    let moved = s.engine.move_to_project(&id, &s.project).unwrap();
    assert!(moved.copy.is_none() && moved.project_start_pending, "the copy rule waits for the first project turn");
    assert!(s.cwds.lock().unwrap().is_empty(), "moving starts neither git nor a CLI");
    s.engine.warm(WarmRequest {
        conversation_id: Some(id.clone()),
        area: Area::Project,
        project_id: Some(s.project.clone()),
        choice: ask(&s.project, "").choice,
    });
    assert!(s.cwds.lock().unwrap().is_empty(), "warming never starts in the person's checkout");
    s.engine.shutdown();
    let reopened = start(&s.data, &s.cwds, Git(s.git.clone()));
    sent(&reopened, SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Continue the work") }).await;
    let copy = reopened.open(&id).unwrap().copy.unwrap();
    assert!(!copy.root.is_empty());
    assert_eq!(reopened.open(&id).unwrap().messages.len(), record.messages.len() + 2);
    support::until("no agent started in the reopened conversation", || !s.cwds.lock().unwrap().is_empty()).await;
    assert_eq!(*s.cwds.lock().unwrap(), vec![copy.folder()]);
    reopened.shutdown();
}

const MANIFEST: &str = "[package]
name = \"app\"
version = \"0.1.0\"
";

/// Task 203: a new copy starts its `target` from the project's, without the project's own program, on a thread of its
/// own; a staging folder a crash left beside the copies goes with the next sweep.
#[tokio::test]
async fn a_new_copy_starts_its_build_folder_from_the_project_and_leftovers_are_swept() {
    faber_engine::project::seed::keep_free_for_tests(0);
    let s = setup();
    let root = s.folder.path().to_path_buf();
    std::fs::write(root.join("Cargo.toml"), MANIFEST).unwrap();
    let debug = root.join("target").join("debug");
    std::fs::create_dir_all(debug.join(".fingerprint").join("serde-fedcba9876543210")).unwrap();
    std::fs::create_dir_all(debug.join(".fingerprint").join("app-0123456789abcdef")).unwrap();
    std::fs::write(debug.join(".fingerprint").join("serde-fedcba9876543210").join("lib-serde"), "dependency").unwrap();
    std::fs::write(debug.join("app.exe"), "the project's program").unwrap();
    // Git checks the tracked manifest out into the new copy.
    let copies = faber_engine::project::copy::home(s.data.path());
    let checkout = copies.clone();
    s.git.lock().unwrap().on_add = Some(Box::new(move || {
        for entry in std::fs::read_dir(&checkout).unwrap().flatten() {
            if entry.file_name().to_str().is_some_and(|n| !n.starts_with('.')) && entry.path().is_dir() {
                std::fs::write(entry.path().join("Cargo.toml"), MANIFEST).unwrap();
            }
        }
    }));
    let id = sent(&s.engine, ask(&s.project, "Build it")).await;
    let copy = PathBuf::from(s.engine.open(&id).unwrap().copy.unwrap().path);
    let kept = copy.join("target").join("debug").join(".fingerprint").join("serde-fedcba9876543210").join("lib-serde");
    support::until("the copy's build folder was never started from the project's", || kept.is_file()).await;
    assert!(!copy.join("target").join("debug").join("app.exe").exists(), "the project's program never reaches the copy");
    assert!(!copy.join("target").join("debug").join(".fingerprint").join("app-0123456789abcdef").exists());
    assert!(debug.join("app.exe").is_file(), "the project's folder is untouched");
    let leftover = copies.join(".seed-c0ffee00-0000-4000-8000-000000000009");
    std::fs::create_dir_all(leftover.join("0")).unwrap();
    // The sweep leaves it while the seeding holds the lock, and runs once an hour: it waits for the seeding to end.
    support::until("the seeding did not end", || !faber_engine::project::seed::seeding(&copy)).await;
    s.engine.sweep_copies();
    support::until("a leftover staging folder was not swept", || !leftover.exists()).await;
    assert!(copy.join("Cargo.toml").is_file(), "the copy itself stays");
    s.engine.shutdown();
}

#[tokio::test]
async fn r_next_each_project_conversation_works_in_a_copy_of_its_own_on_a_faber_branch() {
    let s = setup();
    let first = sent(&s.engine, ask(&s.project, "Fix the login page")).await;
    let a = s.engine.open(&first).unwrap().copy.unwrap();
    agent_started_in(&s.cwds, Path::new(&a.path)).await;
    let second = sent(&s.engine, ask(&s.project, "Fix the login page")).await;
    let b = s.engine.open(&second).unwrap().copy.unwrap();
    agent_started_in(&s.cwds, Path::new(&b.path)).await;
    assert!(a.branch.starts_with("faber/fix-the-login-page-") && a.branch != b.branch, "{a:?} {b:?}");
    assert_eq!(PathBuf::from(&a.path), faber_engine::project::copy::home(s.data.path()).join(&first));
    assert_eq!(a.base.as_deref(), Some("refs/heads/main"), "merged is measured against the person's branch");
    let made =
        s.git.lock().unwrap().calls.iter().filter(|c| c.starts_with(&["worktree".into(), "add".into()])).cloned().collect::<Vec<_>>();
    assert_eq!(made[0], ["worktree", "add", "-b", &a.branch, "--", &a.path, HEAD], "a new branch from the head the person has");
    assert!(made.iter().all(|c| !c.iter().any(|a| a == "main")), "never the person's branch: {made:?}");
    // The agent starts in its own copy, never in the person's folder.
    let cwds = s.cwds.lock().unwrap().clone();
    assert_eq!(cwds.len(), 2, "{cwds:?}");
    for (cwd, copy) in cwds.iter().zip([&a, &b]) {
        assert_eq!(cwd.canonicalize().unwrap(), PathBuf::from(&copy.path).canonicalize().unwrap());
    }
    // A branched conversation gets a copy of its own, from the source's branch.
    let message = s.engine.open(&first).unwrap().messages[0].id.clone();
    let choice = Choice { vendor: "claude".into(), model: Some("haiku".into()), effort: None };
    let branched = s
        .engine
        .branch(BranchRequest { conversation_id: first.clone(), message_id: message, text: "Fix it again".into(), choice })
        .unwrap();
    let c = s.engine.open(&branched).unwrap().copy.unwrap();
    assert!(c.branch.starts_with("faber/fix-it-again-") && c.path.ends_with(&branched), "{c:?}");
    let last = s.git.lock().unwrap().calls.iter().rev().find(|c| c.starts_with(&["worktree".into(), "add".into()])).cloned().unwrap();
    assert_eq!(last.last(), Some(&a.branch), "{last:?}");
    s.engine.shutdown();
}

#[tokio::test]
async fn r_next_with_auto_the_copy_is_named_when_the_message_is_sent_not_when_the_route_is_back() {
    let s = setup();
    let mut req = ask(&s.project, "Fix the login page");
    req.choice = Choice { vendor: "auto".into(), model: None, effort: None };
    let id = s.engine.send(req).unwrap();
    // The screen opens the conversation as soon as send returns and has no later event for the copy.
    let copy = s.engine.open(&id).unwrap().copy.expect("the crumb needs the copy at once");
    assert!(copy.branch.starts_with("faber/fix-the-login-page-"), "{copy:?}");
    s.engine.shutdown();
}

#[tokio::test]
async fn r_next_with_separate_copies_off_a_new_conversation_works_in_the_project_folder() {
    let s = setup();
    let before = s.engine.project(&s.project).unwrap();
    assert!(before.separate_copies, "on by default");
    s.engine.update_project(&before, &faber_engine::model::Project { separate_copies: false, ..before.clone() }).unwrap();
    let id = s.engine.send(ask(&s.project, "Look around")).unwrap();
    assert!(s.engine.open(&id).unwrap().copy.is_none());
    agent_started(&s.cwds, 1).await;
    assert!(s.git.lock().unwrap().calls.iter().all(|args| args.first().is_some_and(|a| a == "ls-files")), "only history name reads");
    let cwd = s.cwds.lock().unwrap()[0].clone();
    assert_eq!(cwd.canonicalize().unwrap(), s.folder.path().canonicalize().unwrap());
    s.engine.shutdown();
}

/// Parity F5: a session picked up from a terminal goes on in the folder it ran in, even while the project keeps copies.
#[tokio::test]
async fn a_session_picked_up_from_a_terminal_works_in_the_project_folder() {
    let s = setup();
    let session = faber_engine::model::CliSession {
        vendor: Vendor::Claude,
        id: "terminal-1".into(),
        title: "Look around".into(),
        model: Some("claude-haiku-5-5".into()),
        updated_at: 1,
    };
    let id = s.engine.pick_up(&s.project, session).unwrap();
    let model = s.engine.open(&id).unwrap().choice.and_then(|c| c.model);
    assert_eq!(model.as_deref(), Some("haiku"), "the picker names Claude's models by family");
    s.engine.send(SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Go on") }).unwrap();
    assert!(s.engine.open(&id).unwrap().copy.is_none());
    agent_started(&s.cwds, 1).await;
    // No copy is made: only the file lists the turn reads before it starts.
    assert!(s.git.lock().unwrap().calls.iter().all(|args| args.first().is_some_and(|a| a == "ls-files")), "no copy");
    let cwd = s.cwds.lock().unwrap()[0].clone();
    assert_eq!(cwd.canonicalize().unwrap(), s.folder.path().canonicalize().unwrap());
    s.engine.shutdown();
}

#[tokio::test]
async fn r_next_a_copy_with_unsaved_work_is_deleted_only_when_the_person_says_so() {
    let s = setup();
    let id = sent(&s.engine, ask(&s.project, "Change things")).await;
    let copy = s.engine.open(&id).unwrap().copy.unwrap();
    // Uncommitted changes: refused, and the conversation and its copy stay.
    s.git.lock().unwrap().dirty = true;
    assert_eq!(s.engine.remove_with(&id, false), Err("error.copy.unsaved".into()));
    assert!(s.engine.open(&id).is_some() && Path::new(&copy.path).is_dir());
    // Clean, but its commits are on its branch alone: still refused.
    s.git.lock().unwrap().dirty = false;
    assert_eq!(s.engine.remove_with(&id, false), Err("error.copy.unsaved".into()));
    // The person said so: the conversation, the copy and its branch go.
    assert_eq!(s.engine.remove_with(&id, true), Ok(()));
    assert!(s.engine.open(&id).is_none());
    assert!(gone(Path::new(&copy.path)).await, "the copy is removed");
    // The folder goes first; the prune and the branch follow it, on the same background step.
    let branch_gone = vec!["branch".to_string(), "-D".into(), copy.branch.clone()];
    support::until("the copy's branch was never deleted", || s.git.lock().unwrap().calls.contains(&branch_gone)).await;
    let calls = s.git.lock().unwrap().calls.clone();
    assert!(calls.contains(&vec!["worktree".into(), "remove".into(), "--force".into(), "--".into(), copy.path.clone()]), "{calls:?}");
    assert!(calls.contains(&branch_gone), "{calls:?}");

    // Work held by another branch is saved, but the agent is still at work there and may write more: it asks.
    let id = sent(&s.engine, ask(&s.project, "Small fix")).await;
    let copy = s.engine.open(&id).unwrap().copy.unwrap();
    s.git.lock().unwrap().held = true;
    assert_eq!(s.engine.remove_with(&id, false), Err("error.copy.unsaved".into()));
    // Nothing runs there now, but a message starts the agent again while git looks: the look no longer holds, so it asks.
    s.engine.shutdown();
    let engine = start(&s.data, &s.cwds, Git(s.git.clone()));
    let again = engine.clone();
    let more = SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "One more change") };
    s.git.lock().unwrap().on_status = Some(Box::new(move || drop(again.send(more))));
    assert_eq!(engine.remove_with(&id, false), Err("error.copy.unsaved".into()));
    assert!(engine.open(&id).is_some() && Path::new(&copy.path).is_dir());
    // Once nothing runs there, the delete needs no question.
    engine.shutdown();
    let engine = start(&s.data, &s.cwds, Git(s.git.clone()));
    assert_eq!(engine.remove_with(&id, false), Ok(()));
    assert!(gone(Path::new(&copy.path)).await);

    // The agent left its branch and committed on a detached HEAD: that commit is on no branch, so it asks.
    let id = sent(&engine, ask(&s.project, "Detach")).await;
    engine.shutdown();
    let engine = start(&s.data, &s.cwds, Git(s.git.clone()));
    s.git.lock().unwrap().detached = true;
    assert_eq!(engine.remove_with(&id, false), Err("error.copy.unsaved".into()));
    // Nor is a copy off its branch ever taken for merged at start.
    s.git.lock().unwrap().merged = true;
    engine.sweep_copies();
    assert!(engine.open(&id).unwrap().copy.is_some_and(|c| Path::new(&c.path).is_dir()));
    engine.shutdown();
}

#[tokio::test]
async fn r_next_a_new_conversation_keeps_its_copy_when_another_project_is_opened_meanwhile() {
    let s = setup();
    let other = support::canonical_tempdir().unwrap();
    let other = s.engine.add_project(&other.path().to_string_lossy()).unwrap().id;
    // While git makes the copy, the person opens the other project, and its warm-up throws the draft away.
    let engine = s.engine.clone();
    s.git.lock().unwrap().on_add = Some(Box::new(move || {
        let choice = Choice { vendor: "claude".into(), model: Some("haiku".into()), effort: None };
        engine.warm(WarmRequest { conversation_id: None, area: Area::Project, project_id: Some(other), choice });
    }));
    let id = sent(&s.engine, ask(&s.project, "Start here")).await;
    let copy = s.engine.open(&id).unwrap().copy.expect("the message went to the conversation its copy was made for");
    agent_started_in(&s.cwds, Path::new(&copy.path)).await;
    let cwd = s.cwds.lock().unwrap().last().cloned().unwrap();
    assert_eq!(cwd.canonicalize().unwrap(), PathBuf::from(&copy.path).canonicalize().unwrap(), "never in the project folder");
    s.engine.shutdown();
}

#[tokio::test]
async fn r_next_at_start_merged_copies_and_those_of_deleted_conversations_go() {
    let s = setup();
    let kept = sent(&s.engine, ask(&s.project, "Keep working")).await;
    let merged = sent(&s.engine, ask(&s.project, "Finished work")).await;
    let (kept_copy, merged_copy) = (s.engine.open(&kept).unwrap().copy.unwrap(), s.engine.open(&merged).unwrap().copy.unwrap());
    // The startup sweep needs idle folders, including the off-lock history capture that follows attachment.
    agent_started_in(&s.cwds, Path::new(&kept_copy.path)).await;
    agent_started_in(&s.cwds, Path::new(&merged_copy.path)).await;
    s.engine.shutdown();
    // A folder no conversation names any more (its delete could not remove it then).
    let orphan = s.data.path().join("copies").join("00000000-0000-4000-8000-000000000000");
    std::fs::create_dir_all(&orphan).unwrap();
    std::fs::write(orphan.join(".branch"), "faber/old-0000").unwrap();
    // Both branches are in the person's branch, but `kept` still has uncommitted changes. Faber starts again and sweeps.
    s.git.lock().unwrap().merged = true;
    let engine = start(&s.data, &s.cwds, DirtyIn(Git(s.git.clone()), PathBuf::from(&kept_copy.path)));
    engine.sweep_copies();
    assert!(!orphan.exists(), "the orphan goes");
    assert!(!Path::new(&merged_copy.path).exists(), "a clean merged copy goes");
    assert!(Path::new(&kept_copy.path).is_dir(), "a copy with changes stays");
    // The merged conversation keeps its record, and its next message makes the copy again in the same folder.
    assert_eq!(engine.open(&merged).unwrap().copy.as_ref(), Some(&merged_copy));
    let again = SendRequest { conversation_id: Some(merged.clone()), ..ask(&s.project, "One more thing") };
    sent(&engine, again).await;
    assert!(Path::new(&merged_copy.path).is_dir(), "made again at the same place, so the CLI session resumes");
    engine.shutdown();
}

/// The scripted git, with uncommitted changes in one folder only.
#[derive(Clone)]
struct DirtyIn(Git, PathBuf);
impl Executor for DirtyIn {
    fn execute(&mut self, call: &Invocation) -> Result<Output, GitError> {
        if call.cwd == self.1 && call.args.iter().any(|a| a == "status") {
            return Ok(Output { success: true, stdout: b" M a.txt\0".to_vec() });
        }
        self.0.execute(call)
    }
}

/// A conversation the project's agent starts by itself (R198) works in a copy of its own too, named after its title, and
/// its brief reaches it only there: three agents' pieces and the person's checkout never share a folder.
#[tokio::test]
async fn r_next_a_conversation_the_agent_starts_works_in_a_copy_of_its_own() {
    let data = support::DataFolder::new();
    let folder = support::canonical_tempdir().unwrap();
    let cwds: Arc<Mutex<Vec<PathBuf>>> = Arc::default();
    let git = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
    let (inner, made) = support::pipes();
    let seen = cwds.clone();
    let spawn: Spawner = Arc::new(move |bin, argv, cwd| {
        seen.lock().unwrap().push(cwd.to_path_buf());
        inner(bin, argv, cwd)
    });
    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel::<AppEvent>();
    let opts = EngineOptions {
        data_dir: data.path().into(),
        #[cfg(windows)]
        chat_dir: data.chat_path().into(),
        clis: BTreeMap::from([(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] })]),
        spawn,
        windows: false,
        claude_env_billed: false,
        max_warm: 3,
        idle: Duration::from_secs(120),
        runtime: tokio::runtime::Handle::current(),
        ask: None,
    };
    let engine = Engine::new(opts, Arc::new(move |e| drop(tx.send(e)))).unwrap();
    // Faber starts a conversation on its own only on a known subscription.
    let plan = faber_engine::signals::Signals { billing: Some(faber_engine::budget::Billing::Subscription), ..Default::default() };
    engine.note_account_events(Vendor::Claude, vec![faber_engine::events::EngineEvent::Signals(plan)]);
    let runner = Git(git.clone());
    engine.set_git(Arc::new(move || Some(Box::new(runner.clone()) as Box<dyn Executor + Send>)));
    let project = engine.add_project(&folder.path().to_string_lossy()).unwrap().id;
    let parent = engine.send(ask(&project, "Split the work")).unwrap();
    let mut agent = support::next_pipe(&made).await;
    agent.say(serde_json::json!({"type":"system","subtype":"init","session_id":"s1","model":"claude-haiku-5-5"})).await;
    let input = serde_json::json!({"title":"Docs page","brief":"Write the docs page for the parser."});
    agent.say(serde_json::json!({"type":"control_request","request_id":"r1","request":{"subtype":"mcp_message","server_name":"faber",
        "message":{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"conversation","arguments":input,"_meta":{"claudecode/toolUseId":"toolu_c"}}}}})).await;
    let mut sibling = support::next_pipe(&made).await;
    support::until("the brief never reached the new conversation's agent", || {
        sibling.lines.lock().unwrap().iter().any(|m| m["type"] == "user")
    })
    .await;
    let brief = sibling.lines.lock().unwrap().iter().find(|m| m["type"] == "user").cloned().expect("the brief is sent");
    assert!(brief.to_string().contains("Write the docs page for the parser."), "{brief}");
    let child = engine.state().conversations.into_iter().find(|c| c.title == "Docs page").expect("the new conversation is listed").id;
    let (own, theirs) = (engine.open(&parent).unwrap().copy.unwrap(), engine.open(&child).unwrap().copy.expect("a copy of its own"));
    assert!(theirs.branch.starts_with("faber/docs-page-") && theirs.path != own.path, "{own:?} {theirs:?}");
    let started = cwds.lock().unwrap().clone();
    assert_eq!(started.len(), 2, "{started:?}");
    assert_eq!(started[1].canonicalize().unwrap(), PathBuf::from(&theirs.path).canonicalize().unwrap(), "never the project folder");
    sibling.say(serde_json::json!({"type":"system","subtype":"init","session_id":"s2","model":"claude-haiku-5-5"})).await;
    // A slow child checkout cannot hold the engine lock or leave a stray copy after its conversation is removed.
    let (release, gate) = std::sync::mpsc::channel();
    let copying = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let entered = copying.clone();
    git.lock().unwrap().on_add = Some(Box::new(move || {
        entered.store(true, std::sync::atomic::Ordering::SeqCst);
        let _ = gate.recv_timeout(Duration::from_secs(10));
    }));
    agent.say(serde_json::json!({"type":"control_request","request_id":"r2","request":{"subtype":"mcp_message","server_name":"faber",
        "message":{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"conversation","arguments":{"title":"Discarded docs","brief":"Check the docs."},"_meta":{"claudecode/toolUseId":"toolu_discard"}}}}})).await;
    support::until("the child copy did not start while its call was answered", || {
        copying.load(std::sync::atomic::Ordering::SeqCst)
            && agent.lines.lock().unwrap().iter().any(|m| m["type"] == "control_response" && m["response"]["request_id"] == "r2")
    })
    .await;
    assert!(copying.load(std::sync::atomic::Ordering::SeqCst), "the child copy started");
    assert!(agent.lines.lock().unwrap().iter().any(|m| m["response"]["request_id"] == "r2"), "the call answers while git still waits");
    let discarded = engine.state().conversations.into_iter().find(|c| c.title == "Discarded docs").unwrap().id;
    let stray = engine.open(&discarded).unwrap().copy.unwrap();
    engine.remove_with(&discarded, true).unwrap();
    release.send(()).unwrap();
    assert!(gone(Path::new(&stray.path)).await, "the common copy callback removes the discarded child's checkout");
    assert_eq!(cwds.lock().unwrap().len(), 2, "the discarded brief starts no agent");
    engine.shutdown();
}

/// What the screen sees of a first message while the copy is still being made: the scripted `worktree add` waits for
/// `release` (at most ten seconds, so a send that waits for it still ends).
struct Slow {
    setup: Setup,
    release: std::sync::mpsc::Sender<()>,
    /// Whether the copy's folder already existed when each message event went out.
    early: Arc<Mutex<Vec<bool>>>,
}

fn slow() -> Slow {
    let data = support::DataFolder::new();
    let folder = support::canonical_tempdir().unwrap();
    let cwds: Arc<Mutex<Vec<PathBuf>>> = Arc::default();
    let git = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
    let (release, gate) = std::sync::mpsc::channel::<()>();
    git.lock().unwrap().on_add = Some(Box::new(move || {
        let _ = gate.recv_timeout(Duration::from_secs(10));
    }));
    let early: Arc<Mutex<Vec<bool>>> = Arc::default();
    let home = faber_engine::project::copy::home(data.path());
    let note = early.clone();
    let events: Arc<dyn Fn(AppEvent) + Send + Sync> = Arc::new(move |e| {
        if let AppEvent::Message { conversation_id, .. } = e {
            note.lock().unwrap().push(home.join(conversation_id).exists());
        }
    });
    let engine = start_seen(&data, &cwds, Git(git.clone()), events);
    let project = engine.add_project(&folder.path().to_string_lossy()).unwrap().id;
    Slow { setup: Setup { engine, git, cwds, project, folder, data }, release, early }
}

#[tokio::test]
async fn move_chat_to_project_paid_consent_waits_for_its_copy_and_cancel_revokes_it() {
    use faber_engine::{
        budget::{Billing, Reach},
        events::EngineEvent,
        signals::Signals,
    };
    for (cancel, wait_first) in [(false, false), (false, true), (true, false), (true, true)] {
        let Slow { setup: s, release, .. } = slow();
        s.engine.set_time_source(Arc::new(|| 1_791_620_000.0));
        s.engine.note_account_events(
            Vendor::Claude,
            vec![
                EngineEvent::Signals(Signals {
                    billing: Some(Billing::Subscription),
                    paid_fallback: Some(true),
                    reach: Some(Reach::Out(Some(1_791_620_600.0))),
                    ..Default::default()
                }),
                EngineEvent::Quota { window: "five_hour".into(), used: 1.0, resets_at: 1_791_620_600.0 },
            ],
        );
        let mut record: faber_engine::model::Conversation =
            serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
        record.working_folder = None;
        for m in record.messages.iter_mut() {
            m.attachments = None;
        }
        faber_engine::store::Store::new(s.data.path()).save_checked(&record).unwrap();
        let id = record.id.clone();
        s.engine.move_to_project(&id, &s.project).unwrap();
        s.engine.send(SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Continue in the project") }).unwrap();
        let blocked = s.engine.open(&id).unwrap().messages.last().unwrap().clone();
        assert_eq!(blocked.error.as_deref(), Some("error.quotaOut"));
        if wait_first {
            s.engine.wait_turn(&id, &blocked.id).unwrap();
        }
        s.engine.approve_credits(&id, &blocked.id, Vendor::Claude).unwrap();
        assert!(s.cwds.lock().unwrap().is_empty(), "no agent before its copy");
        if cancel {
            s.engine.interrupt(&id);
        }
        release.send(()).unwrap();
        ready(&s.engine, &id).await;
        support::until("the message neither started, failed nor was cancelled", || {
            let current = s.engine.open(&id).unwrap();
            cancel || current.messages.last().unwrap().status == Some(Status::Error) || !s.cwds.lock().unwrap().is_empty()
        })
        .await;
        let current = s.engine.open(&id).unwrap();
        assert_eq!(s.cwds.lock().unwrap().len(), usize::from(!cancel), "consent must survive until actual dispatch, cancel={cancel}");
        if !cancel {
            assert!(only_in_copy(&s.cwds.lock().unwrap(), s.data.path(), &id));
        }
        assert_eq!(current.messages.last().unwrap().status, Some(if cancel { Status::Stopped } else { Status::Streaming }));
        assert!(s.engine.approve_credits(&id, &blocked.id, Vendor::Claude).is_err(), "approval cannot be replayed");
        s.engine.interrupt(&id);
        let next =
            s.engine.send(SendRequest { conversation_id: cancel.then(|| id.clone()), ..ask(&s.project, "A different turn") }).unwrap();
        assert_eq!(
            s.engine.open(&next).unwrap().messages.last().unwrap().error.as_deref(),
            Some("error.quotaOut"),
            "the next reply got no consent"
        );
        s.engine.shutdown();
    }
}

#[tokio::test]
async fn r_next_a_first_message_shows_at_once_and_its_agent_starts_in_the_copy_when_the_copy_is_made() {
    let Slow { setup: s, release, early } = slow();
    let (capturing, capture_started) = tokio::sync::oneshot::channel();
    let (finish_capture, capturing_gate) = std::sync::mpsc::channel();
    let runner = s.git.clone();
    let capture_gate = Mutex::new(Some((capturing, capturing_gate)));
    // The first runner makes the copy; the next prepares its capture, even when storage later rejects it.
    s.engine.set_git(Arc::new(move || {
        let copied = runner.lock().unwrap().calls.iter().any(|call| call.starts_with(&["worktree".into(), "add".into()]));
        let gate = if copied { capture_gate.lock().unwrap().take() } else { None };
        if let Some((capturing, capturing_gate)) = gate {
            let _ = capturing.send(());
            capturing_gate.recv_timeout(Duration::from_secs(10)).expect("the test releases history capture");
        }
        Some(Box::new(Git(runner.clone())))
    }));
    let started = std::time::Instant::now();
    let id = s.engine.send(ask(&s.project, "Fix the login page")).unwrap();
    // The hook holds capture for 10 seconds, so 5 seconds still proves send does not wait for the copy.
    assert!(started.elapsed() < Duration::from_secs(5), "send waited for the copy: {:?}", started.elapsed());
    // The question and the reply that is typing are on screen, and nothing runs yet: no copy, no agent, nothing in the folder.
    let shown = s.engine.open(&id).unwrap();
    assert_eq!(shown.messages.len(), 2, "{:?}", shown.messages);
    assert_eq!(shown.messages[1].status, Some(Status::Streaming));
    assert!(shown.copy.as_ref().is_some_and(|c| c.root.is_empty()), "the copy is named on the conversation, not made: {:?}", shown.copy);
    assert!(s.cwds.lock().unwrap().is_empty(), "the agent must not start before its copy is there");
    assert_eq!(early.lock().unwrap().clone(), [false, false], "the question and the typing reply go out before the copy exists");
    // The copy attaches first; its history capture must then finish before the agent starts in it.
    let _ = release.send(());
    ready(&s.engine, &id).await;
    let copy = s.engine.open(&id).unwrap().copy.unwrap();
    tokio::time::timeout(support::DEADLINE, capture_started).await.expect("history capture starts after attachment").unwrap();
    assert!(s.cwds.lock().unwrap().is_empty(), "an attached copy must finish its history capture before the agent starts");
    assert!(s.engine.open(&id).unwrap().messages[0].rewind.is_none(), "the held capture has not published its baseline yet");
    finish_capture.send(()).unwrap();
    agent_started_in(&s.cwds, Path::new(&copy.path)).await;
    let cwds = s.cwds.lock().unwrap().clone();
    assert_eq!(cwds.len(), 1, "{cwds:?}");
    assert_eq!(cwds[0].canonicalize().unwrap(), PathBuf::from(&copy.path).canonicalize().unwrap());
    s.engine.shutdown();
}

#[tokio::test]
async fn r_next_a_stopped_first_message_does_not_start_its_agent_when_the_copy_comes() {
    let Slow { setup: s, release, .. } = slow();
    let id = s.engine.send(ask(&s.project, "Fix the login page")).unwrap();
    s.engine.interrupt(&id);
    assert_eq!(s.engine.open(&id).unwrap().messages[1].status, Some(Status::Stopped));
    let _ = release.send(());
    ready(&s.engine, &id).await;
    assert!(s.cwds.lock().unwrap().is_empty(), "stopped before its copy: no agent");
    // The copy is kept on the conversation's record, so after a restart the next message still goes on in it.
    s.engine.shutdown();
    let engine = start(&s.data, &s.cwds, Git(s.git.clone()));
    assert!(engine.open(&id).unwrap().copy.is_some_and(|c| !c.root.is_empty()), "the made copy was saved");
    let again = SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Go on") };
    engine.send(again).unwrap();
    agent_started(&s.cwds, 1).await;
    assert_eq!(s.cwds.lock().unwrap().len(), 1);
    engine.shutdown();
}

#[tokio::test]
async fn r_next_a_message_written_after_stopping_a_first_message_waits_for_the_same_copy() {
    let Slow { setup: s, release, .. } = slow();
    let id = s.engine.send(ask(&s.project, "Fix the login page")).unwrap();
    s.engine.interrupt(&id);
    let again = SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Go on") };
    assert_eq!(s.engine.send(again).unwrap(), id);
    assert!(s.cwds.lock().unwrap().is_empty(), "the copy is not there yet: nothing may start in the project folder");
    let _ = release.send(());
    ready(&s.engine, &id).await;
    let copy = s.engine.open(&id).unwrap().copy.unwrap();
    support::until("no agent started once the copy was there", || !s.cwds.lock().unwrap().is_empty()).await;
    let cwds = s.cwds.lock().unwrap().clone();
    assert_eq!(cwds.len(), 1, "{cwds:?}");
    assert_eq!(cwds[0].canonicalize().unwrap(), PathBuf::from(&copy.path).canonicalize().unwrap());
    let adds = s.git.lock().unwrap().calls.iter().filter(|c| c.starts_with(&["worktree".into(), "add".into()])).count();
    assert_eq!(adds, 1, "one copy for both messages");
    s.engine.shutdown();
}

/// A repository that refuses to add a work tree.
#[derive(Clone)]
struct NoAdd(Git, Arc<std::sync::atomic::AtomicUsize>);
impl Executor for NoAdd {
    fn execute(&mut self, call: &Invocation) -> Result<Output, GitError> {
        if call.args.iter().any(|a| a == "worktree") && call.args.iter().any(|a| a == "add") {
            self.1.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            return Ok(Output { success: false, stdout: vec![] });
        }
        self.0.execute(call)
    }
}

#[tokio::test]
async fn r_next_a_copy_that_cannot_be_made_ends_the_reply_and_the_next_message_tries_again() {
    let data = support::DataFolder::new();
    let folder = support::canonical_tempdir().unwrap();
    let cwds: Arc<Mutex<Vec<PathBuf>>> = Arc::default();
    let repo = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
    let adds: Arc<std::sync::atomic::AtomicUsize> = Arc::default();
    let engine = start(&data, &cwds, NoAdd(Git(repo.clone()), adds.clone()));
    let project = engine.add_project(&folder.path().to_string_lossy()).unwrap().id;
    let id = engine.send(ask(&project, "Fix the login page")).unwrap();
    support::until("the reply never stopped streaming", || engine.open(&id).unwrap().messages[1].status != Some(Status::Streaming)).await;
    let reply = engine.open(&id).unwrap().messages[1].clone();
    assert_eq!((reply.status, reply.error.as_deref()), (Some(Status::Error), Some("error.copy.failed")));
    assert!(cwds.lock().unwrap().is_empty(), "no agent without its copy");
    // The person writes again in the same conversation: it asks for a copy again instead of working in the folder.
    let tries = || adds.load(std::sync::atomic::Ordering::SeqCst);
    let before = tries();
    let again = SendRequest { conversation_id: Some(id.clone()), ..ask(&project, "Try again") };
    engine.send(again).unwrap();
    support::until("the copy was not tried again", || tries() > before).await;
    assert!(tries() > before, "the copy was tried again");
    assert!(cwds.lock().unwrap().is_empty(), "still never in the project folder");
    engine.shutdown();
}

/// Where an agent may start while a copy is pending: only inside its conversation's copy folder, never the project folder.
fn only_in_copy(cwds: &[PathBuf], data: &Path, id: &str) -> bool {
    // A folder git has not made yet cannot be resolved: it is compared as it is named.
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let copy = real(&faber_engine::project::copy::home(data).join(id));
    cwds.iter().all(|cwd| real(cwd).starts_with(&copy))
}

#[tokio::test]
async fn r_next_a_queued_message_sent_now_after_stopping_never_starts_in_the_project_folder() {
    let Slow { setup: s, release, .. } = slow();
    let id = s.engine.send(ask(&s.project, "Fix the login page")).unwrap();
    // Written while the first answer waits for its copy: queued. Then the first answer is stopped, and "Send now" is pressed.
    let queued = SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "And the footer") };
    s.engine.send(queued).unwrap();
    let item = s.engine.open(&id).unwrap().queued[0].id.clone();
    s.engine.interrupt(&id);
    let _ = s.engine.send_queued(&id, &item);
    assert!(s.cwds.lock().unwrap().is_empty(), "nothing starts before the copy is there");
    // The copy comes: the queued message is the one that starts, in the copy.
    let _ = release.send(());
    ready(&s.engine, &id).await;
    support::until("the queued message never started", || !s.cwds.lock().unwrap().is_empty()).await;
    let cwds = s.cwds.lock().unwrap().clone();
    assert_eq!(cwds.len(), 1, "{cwds:?}");
    assert!(only_in_copy(&cwds, s.data.path(), &id), "started outside the copy: {cwds:?}");
    s.engine.shutdown();
}

#[tokio::test]
async fn r_next_a_restart_before_the_copy_is_attached_still_works_in_the_copy_afterwards() {
    let Slow { setup: s, release, .. } = slow();
    let id = s.engine.send(ask(&s.project, "Fix the login page")).unwrap();
    // Faber closes while git is still making the copy; the next start finds the conversation with its copy named only.
    s.engine.shutdown();
    let engine = start(&s.data, &s.cwds, Git(s.git.clone()));
    let named = engine.open(&id).unwrap().copy.expect("the copy was named before git started");
    assert!(named.root.is_empty(), "{named:?}");
    // Typing in it, or a message, never starts the agent in the project folder; the message makes the copy and runs there.
    let choice = Choice { vendor: "claude".into(), model: Some("haiku".into()), effort: None };
    engine.warm(WarmRequest { conversation_id: Some(id.clone()), area: Area::Project, project_id: Some(s.project.clone()), choice });
    assert!(only_in_copy(&s.cwds.lock().unwrap(), s.data.path(), &id));
    let again = SendRequest { conversation_id: Some(id.clone()), ..ask(&s.project, "Go on") };
    engine.send(again).unwrap();
    ready(&engine, &id).await;
    let copy = engine.open(&id).unwrap().copy.unwrap();
    assert_eq!(copy.branch, named.branch, "the same branch, so nothing is left behind");
    assert!(only_in_copy(&s.cwds.lock().unwrap(), s.data.path(), &id));
    let _ = release.send(());
    tokio::time::sleep(Duration::from_millis(200)).await;
    engine.shutdown();
}

/// The agent calls one of Faber's own tools and reads the answer and whether it was an error.
async fn tool(pipe: &mut support::Pipe, request: &str, name: &str, args: serde_json::Value) -> (String, bool) {
    let call = serde_json::json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": name, "arguments": args } });
    pipe.say(serde_json::json!({ "type": "control_request", "request_id": request,
        "request": { "subtype": "mcp_message", "server_name": "faber", "message": call } }))
        .await;
    let lines = pipe.lines.clone();
    let answered = || lines.lock().unwrap().iter().any(|m| m["response"]["request_id"] == request);
    support::until(&format!("Faber never answered the {name} call"), answered).await;
    let answer = lines.lock().unwrap().iter().find(|m| m["response"]["request_id"] == request).cloned().unwrap();
    let result = &answer["response"]["response"]["mcp_response"]["result"];
    (result["content"][0]["text"].as_str().unwrap_or_default().to_string(), result["isError"] == true)
}

/// The leader's plan steps, in order.
fn steps(engine: &Engine, lead: &str) -> Vec<faber_engine::model::PlanStep> {
    engine.open(lead).unwrap().plan.expect("the leader has a plan").steps
}

/// A conversation that reached the end of its first turn, as the agent in its copy would.
async fn finishes(pipe: &mut support::Pipe) {
    let lines = pipe.lines.clone();
    support::until("the brief never reached the agent", || lines.lock().unwrap().iter().any(|m| m["type"] == "user")).await;
    pipe.say(serde_json::json!({"type":"system","subtype":"init","session_id":"worker","model":"claude-haiku-5-5"})).await;
    pipe.say(serde_json::json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Done."}]}})).await;
    pipe.say(serde_json::json!({"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.0,"usage":{}})).await;
}

/// R487, slice 2 of Faber Method 2: ready plan steps that share no file start together, each in a copy that starts from the
/// leader's own branch, and the step records the branch and the commit; one that overlaps, waits or only reads is refused.
#[tokio::test]
async fn ready_plan_steps_with_separate_files_start_together_from_the_leaders_branch() {
    use faber_engine::model::StepState;
    let data = support::DataFolder::new();
    let folder = support::work_folder();
    let (spawn, made) = support::pipes();
    let opts = EngineOptions {
        data_dir: data.path().into(),
        #[cfg(windows)]
        chat_dir: data.chat_path().into(),
        clis: BTreeMap::from([(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] })]),
        spawn,
        windows: false,
        claude_env_billed: false,
        max_warm: 3,
        idle: Duration::from_secs(120),
        runtime: tokio::runtime::Handle::current(),
        ask: None,
    };
    let engine = Engine::new(opts, Arc::new(|_| {})).unwrap();
    let billing = faber_engine::signals::Signals { billing: Some(faber_engine::budget::Billing::Subscription), ..Default::default() };
    engine.note_account_events(Vendor::Claude, vec![faber_engine::events::EngineEvent::Signals(billing)]);
    let repo = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
    let git = Git(repo.clone());
    engine.set_git(Arc::new(move || Some(Box::new(git.clone()) as Box<dyn Executor + Send>)));
    let project = engine.add_project(&folder.path().to_string_lossy()).unwrap().id;
    let lead = engine.send(ask(&project, "Build the whole thing")).unwrap();
    ready(&engine, &lead).await;
    let mut agent = support::next_pipe(&made).await;
    agent.say(serde_json::json!({"type":"system","subtype":"init","session_id":"lead","model":"claude-haiku-5-5"})).await;
    let lead_branch = engine.open(&lead).unwrap().copy.unwrap().branch;

    let plan = serde_json::json!({ "steps": [
        { "text": "Build the model", "state": "pending", "id": "model", "files": ["src/model"] },
        { "text": "Build the screen", "state": "pending", "id": "screen", "files": ["ui"] },
        { "text": "Test the model", "state": "pending", "id": "tests", "files": ["src/model/tests"] },
        { "text": "Write the docs", "state": "pending", "id": "docs", "files": ["docs"], "waits": ["model"] },
        { "text": "Survey the code", "state": "pending", "id": "survey", "read": true }
    ]});
    let (said, error) = tool(&mut agent, "plan", "plan", plan.clone()).await;
    assert!(!error && said.contains("start together now: model, screen."), "tests overlap model, docs wait, survey reads: {said}");

    let start = |step: &str| serde_json::json!({ "action": "start", "title": step, "brief": "Do your step.", "step": step });
    for (n, step) in ["model", "screen"].into_iter().enumerate() {
        let (said, error) = tool(&mut agent, &format!("start{n}"), "conversation", start(step)).await;
        assert!(!error, "{said}");
    }
    // Both run at once, each with its own copy that started from the leader's branch, recorded on its step.
    let listed = steps(&engine, &lead);
    assert!(listed.iter().take(2).all(|s| s.state == StepState::Active && s.worker.is_some()), "{listed:?}");
    let workers: Vec<_> = listed.iter().take(2).map(|s| s.worker.clone().unwrap()).collect();
    for worker in &workers {
        ready(&engine, &worker.conversation).await;
    }
    let after = steps(&engine, &lead);
    for (step, worker) in after.iter().zip(&workers) {
        let copy = engine.open(&worker.conversation).unwrap().copy.unwrap();
        let recorded = step.worker.as_ref().unwrap();
        assert_eq!((recorded.branch.as_str(), recorded.base.as_str()), (copy.branch.as_str(), HEAD), "{step:?}");
        let calls = &repo.lock().unwrap().calls;
        let from_the_lead = |c: &Vec<String>| {
            c.starts_with(&["worktree".into(), "add".into(), "-b".into(), copy.branch.clone()]) && c.last() == Some(&lead_branch)
        };
        assert!(calls.iter().any(from_the_lead), "its copy starts at the leader's branch, not the person's head: {calls:?}");
    }
    assert_ne!(workers[0].conversation, workers[1].conversation);
    let shown = engine.open_for_screen(&lead).unwrap().plan.unwrap();
    for (step, worker) in shown.steps.iter().zip(&workers) {
        assert_eq!(step.conversation.as_deref(), Some(worker.conversation.as_str()));
        assert!(step.member.is_some());
    }

    // One that may change what a running step changes, one that waits and one that only reads are refused with the reason.
    for (n, (step, why)) in [("tests", "running step"), ("docs", "waits for a step"), ("survey", "helper")].into_iter().enumerate() {
        let (said, error) = tool(&mut agent, &format!("refused{n}"), "conversation", start(step)).await;
        assert!(error && said.contains("No conversation was started") && said.contains(why), "{step}: {said}");
    }
    assert!(steps(&engine, &lead)[2..].iter().all(|s| s.worker.is_none()), "nothing was started for them");

    // Both conversations finish before the leader marks the model step done.
    for _ in 0..2 {
        let mut worker = support::next_pipe(&made).await;
        finishes(&mut worker).await;
    }
    support::until("the first steps never waited to be joined", || {
        steps(&engine, &lead)[..2].iter().all(|s| s.worker.as_ref().is_some_and(|w| w.joining))
    })
    .await;

    // The model step is done and the plan is sent again with the screen still marked pending: it stays with its conversation.
    let joined = steps(&engine, &lead);
    let mut again = plan.clone();
    again["steps"][0]["state"] = "done".into();
    again["steps"][0]["evidence"] = "Model unit tests passed.".into();
    let (said, error) = tool(&mut agent, "plan2", "plan", again).await;
    assert!(!error && said.contains("start together now: tests, docs."), "{said}");
    let now = steps(&engine, &lead);
    assert_eq!(now[0].worker, joined[0].worker, "a finished step keeps its record");
    assert_eq!((now[1].state, &now[1].worker), (StepState::Active, &joined[1].worker));
    let (said, error) = tool(&mut agent, "start-tests", "conversation", start("tests")).await;
    assert!(!error, "overlapping steps start one after the other: {said}");

    // A worker that stops working leaves its step waiting to be joined.
    let mut worker = support::next_pipe(&made).await;
    finishes(&mut worker).await;
    let joining = || steps(&engine, &lead)[..3].iter().all(|s| s.worker.as_ref().is_some_and(|w| w.joining));
    support::until("the steps never waited to be joined", joining).await;
    assert!(steps(&engine, &lead)[1..3].iter().all(|s| s.state == StepState::Active));

    // The person writes straight into a step's conversation: it works again, so it no longer waits to be joined.
    let child = steps(&engine, &lead)[1].worker.clone().unwrap().conversation;
    engine.send(SendRequest { conversation_id: Some(child), ..ask(&project, "One more thing") }).unwrap();
    let working = || steps(&engine, &lead)[1].worker.as_ref().is_some_and(|w| !w.joining);
    support::until("a step whose conversation works again still waited to be joined", working).await;
    engine.shutdown();
}

/// A repository that makes the first work tree (the leader's) and refuses every other.
#[derive(Clone)]
struct OnlyTheFirstAdd(Git, Arc<std::sync::atomic::AtomicUsize>);
impl Executor for OnlyTheFirstAdd {
    fn execute(&mut self, call: &Invocation) -> Result<Output, GitError> {
        let adding = call.args.iter().any(|a| a == "worktree") && call.args.iter().any(|a| a == "add");
        if adding && self.1.fetch_add(1, std::sync::atomic::Ordering::SeqCst) > 0 {
            return Ok(Output { success: false, stdout: vec![] });
        }
        self.0.execute(call)
    }
}

/// A leader with a copy and a running agent whose plan has one pending step, `a`, on `src/a`.
async fn leader_with_a_step(
    data: &support::DataFolder,
    folder: &Path,
    runner: impl Executor + Clone + Send + Sync + 'static,
) -> (Engine, Arc<Mutex<Vec<support::Pipe>>>, support::Pipe, String, serde_json::Value) {
    let (spawn, made) = support::pipes();
    let opts = EngineOptions {
        data_dir: data.path().into(),
        #[cfg(windows)]
        chat_dir: data.chat_path().into(),
        clis: BTreeMap::from([(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] })]),
        spawn,
        windows: false,
        claude_env_billed: false,
        max_warm: 3,
        idle: Duration::from_secs(120),
        runtime: tokio::runtime::Handle::current(),
        ask: None,
    };
    let engine = Engine::new(opts, Arc::new(|_| {})).unwrap();
    let billing = faber_engine::signals::Signals { billing: Some(faber_engine::budget::Billing::Subscription), ..Default::default() };
    engine.note_account_events(Vendor::Claude, vec![faber_engine::events::EngineEvent::Signals(billing)]);
    engine.set_git(Arc::new(move || Some(Box::new(runner.clone()) as Box<dyn Executor + Send>)));
    let project = engine.add_project(&folder.to_string_lossy()).unwrap().id;
    let lead = engine.send(ask(&project, "Build the whole thing")).unwrap();
    ready(&engine, &lead).await;
    let mut agent = support::next_pipe(&made).await;
    agent.say(serde_json::json!({"type":"system","subtype":"init","session_id":"lead","model":"claude-haiku-5-5"})).await;
    let plan = serde_json::json!({ "steps": [{ "text": "Build a", "state": "pending", "id": "a", "files": ["src/a"] }] });
    let (said, error) = tool(&mut agent, "plan", "plan", plan.clone()).await;
    assert!(!error && said.contains("start together now: a."), "{said}");
    (engine, made, agent, lead, plan)
}

fn start_a() -> serde_json::Value {
    serde_json::json!({ "action": "start", "title": "A", "brief": "Do a.", "step": "a" })
}

/// A step whose conversation was deleted is free again: the next plan call lists it, and it may start anew.
#[tokio::test]
async fn deleting_the_conversation_of_a_step_frees_the_step() {
    use faber_engine::model::StepState;
    let (data, folder) = (support::DataFolder::new(), support::work_folder());
    let repo = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
    let (engine, _made, mut agent, lead, plan) = leader_with_a_step(&data, folder.path(), Git(repo)).await;
    let (said, error) = tool(&mut agent, "start", "conversation", start_a()).await;
    assert!(!error, "{said}");
    let worker = steps(&engine, &lead)[0].worker.clone().unwrap().conversation;
    ready(&engine, &worker).await;
    engine.remove_with(&worker, true).unwrap();
    let (said, error) = tool(&mut agent, "plan2", "plan", plan).await;
    assert!(!error && said.contains("start together now: a."), "the deleted conversation no longer holds the step: {said}");
    assert_eq!((steps(&engine, &lead)[0].state, steps(&engine, &lead)[0].worker.is_none()), (StepState::Pending, true));
    let (said, error) = tool(&mut agent, "again", "conversation", start_a()).await;
    assert!(!error, "{said}");
    engine.shutdown();
}

/// A step's conversation whose copy could not be made frees the step and the leader is told.
#[tokio::test]
async fn a_step_whose_copy_could_not_be_made_is_free_again_and_the_leader_hears_it() {
    use faber_engine::model::StepState;
    let (data, folder) = (support::DataFolder::new(), support::work_folder());
    let repo = Arc::new(Mutex::new(Repo { root: folder.path().into(), ..Repo::default() }));
    let runner = OnlyTheFirstAdd(Git(repo), Arc::default());
    let (engine, _made, mut agent, lead, _) = leader_with_a_step(&data, folder.path(), runner).await;
    let (said, error) = tool(&mut agent, "start", "conversation", start_a()).await;
    assert!(!error, "{said}");
    let freed = || steps(&engine, &lead)[0].worker.is_none();
    support::until("the step stayed with a conversation that never started", freed).await;
    assert_eq!(steps(&engine, &lead)[0].state, StepState::Pending);
    let told = |c: &faber_engine::model::Conversation| {
        c.queued.iter().map(|q| q.id.as_str()).chain(c.messages.iter().map(|m| m.id.as_str())).any(|id| id.starts_with("report-"))
    };
    support::until("the leader was never told", || told(&engine.open(&lead).unwrap())).await;
    engine.shutdown();
}

/// A chat with history and no chosen folder, and the private folder where it works.
fn saved_chat(s: &Setup) -> (String, PathBuf) {
    saved_chat_with(s, |_| {})
}

fn saved_chat_with(s: &Setup, change: impl FnOnce(&mut Conversation)) -> (String, PathBuf) {
    let mut record: Conversation = serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
    (record.area, record.project_id, record.working_folder) = (Area::Chat, None, None);
    record.messages.iter_mut().for_each(|m| (m.attachments, m.files) = (None, None));
    change(&mut record);
    faber_engine::store::Store::new(s.data.path()).save_checked(&record).unwrap();
    let folder = s.data.scratch_path().join(&record.id);
    std::fs::create_dir_all(&folder).unwrap();
    (record.id, folder)
}

/// The file that says a private folder a program held is to go.
fn note(folder: &Path) -> PathBuf {
    folder.with_extension("removing")
}

/// What the question about a chat's private folder names, or nothing when deleting it would not ask.
fn made(engine: &Engine, id: &str) -> Vec<String> {
    if engine.folder_file(id, "").is_none() {
        return vec![];
    }
    let refused = engine.remove_naming(id, &Loss::default()).unwrap_err();
    assert_eq!(refused.key, "error.chat.hasFiles");
    refused.loss.made
}

fn attach(name: &str, text: &str) -> Attachment {
    use base64::Engine as _;
    Attachment { name: name.into(), base64: base64::engine::general_purpose::STANDARD.encode(text) }
}

/// A chat whose first message carried `budget.xlsx`, and the folder where the AI is told that file is.
fn chat_with_a_budget(s: &Setup) -> (String, PathBuf) {
    let first = SendRequest { area: Area::Chat, project_id: None, files: vec![attach("budget.xlsx", "1")], ..ask("", "Fix the totals") };
    let id = s.engine.send(first).unwrap();
    let attachments = s.data.scratch_path().join(&id).join("attachments");
    assert_eq!(std::fs::read_to_string(attachments.join("budget.xlsx")).unwrap(), "1");
    (id, attachments)
}

/// The AI fixes an attached file in place or saves the fixed one beside it: that is the only copy of its work. The file as the
/// person attached it is not.
#[tokio::test]
async fn deleting_a_chat_asks_about_an_attachment_it_changed_and_a_file_beside_it() {
    let s = setup();
    let (id, attachments) = chat_with_a_budget(&s);
    let more = SendRequest {
        conversation_id: Some(id.clone()),
        area: Area::Chat,
        project_id: None,
        files: vec![attach("rates.csv", "2")],
        ..ask("", "Use these rates")
    };
    s.engine.send(more).unwrap();
    assert_eq!(s.engine.open(&id).unwrap().queued.len(), 1, "attached to a message still waiting");
    assert!(made(&s.engine, &id).is_empty(), "both are as they were attached");
    s.engine.shutdown();
    let engine = start(&s.data, &s.cwds, Git(s.git.clone()));
    assert!(made(&engine, &id).is_empty(), "and a new start still knows it");

    std::fs::write(attachments.join("budget-fixed.xlsx"), "3").unwrap();
    assert_eq!(made(&engine, &id), ["attachments/budget-fixed.xlsx"], "a new file beside it");
    assert_eq!(engine.folder_file(&id, ""), Some(attachments.join("budget-fixed.xlsx")), "which Show files selects");
    std::fs::remove_file(attachments.join("budget-fixed.xlsx")).unwrap();
    std::fs::create_dir_all(attachments.join("charts")).unwrap();
    std::fs::write(attachments.join("charts/a.png"), "4").unwrap();
    assert_eq!(made(&engine, &id), ["attachments/charts/"]);
    std::fs::remove_dir_all(attachments.join("charts")).unwrap();
    std::thread::sleep(Duration::from_millis(5));
    std::fs::write(attachments.join("budget.xlsx"), "5").unwrap();
    assert_eq!(made(&engine, &id), ["attachments/budget.xlsx"], "changed in place, even to the same size");
    assert_eq!(engine.remove_with(&id, true), Ok(()));
    assert!(gone(&attachments).await);
    engine.shutdown();
}

/// An attachment nobody touched is not news to the person, so the second click deletes the chat.
#[tokio::test]
async fn deleting_a_chat_with_an_untouched_attachment_asks_nothing_more() {
    let s = setup();
    let (id, attachments) = chat_with_a_budget(&s);
    assert_eq!(s.engine.remove_with(&id, false), Ok(()));
    assert!(gone(&attachments).await && s.engine.open(&id).is_none());
    s.engine.shutdown();
}

/// The record of an older Faber, which did not keep how it left each file: `budget.xlsx` went with the first message, now.
fn sent_a_budget_now(record: &mut Conversation) {
    record.messages[0].at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    record.messages[0].attachments = Some(vec!["budget.xlsx".into()]);
}

/// A chat saved before Faber kept how it left each file: a group keeps the originals of its own, and anything else asks.
#[tokio::test]
async fn an_older_chat_asks_about_every_attachment_but_its_groups_originals() {
    let s = setup();
    let (id, folder) = saved_chat_with(&s, sent_a_budget_now);
    let (attached, grouped) = (folder.join("attachments"), folder.join("attachments/group-g1/f1.txt"));
    let original = faber_engine::store::Store::new(s.data.path()).chat_groups_dir().join("g1/f1");
    for (path, text) in [(&grouped, "2"), (&original, "2")] {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    assert!(made(&s.engine, &id).is_empty());
    std::fs::write(attached.join("budget.xlsx"), "1").unwrap();
    assert_eq!(made(&s.engine, &id), ["attachments/budget.xlsx"], "nobody can say it is still as it was attached");
    std::fs::write(&grouped, "3").unwrap();
    assert_eq!(made(&s.engine, &id), ["attachments/budget.xlsx", "attachments/group-g1/f1.txt"]);
    s.engine.shutdown();
}

/// In an older Faber the AI changed an attached file and a retry attached it again, under the same name and with its own message.
/// Deleting the first chat makes the version stand alone, with the last copy of that work.
#[tokio::test]
async fn an_older_version_asks_about_its_attachment_after_the_chat_it_came_from_is_gone() {
    let s = setup();
    let (first, folder) = saved_chat_with(&s, sent_a_budget_now);
    let (version, copied) = saved_chat_with(&s, |record| {
        sent_a_budget_now(record);
        record.branch_of = Some(BranchOf { conversation_id: first.clone(), message_id: record.messages[0].id.clone() });
        record.id = "0b5a3f0e-5df0-4d5c-9f0c-3b1f0c3f7a11".into();
    });
    for folder in [&folder, &copied] {
        std::fs::create_dir_all(folder.join("attachments")).unwrap();
        std::fs::write(folder.join("attachments/budget.xlsx"), "fixed").unwrap();
    }
    assert_eq!(s.engine.remove_with(&first, true), Ok(()));
    assert_eq!(s.engine.open(&version).unwrap().branch_of, None, "nothing says any more that it was a version");
    let refused = s.engine.remove_naming(&version, &Loss::default()).expect_err("the last copy went without a question");
    assert_eq!((refused.key.as_str(), refused.loss.made), ("error.chat.hasFiles", vec!["attachments/budget.xlsx".into()]));
    assert_eq!(std::fs::read_to_string(copied.join("attachments/budget.xlsx")).unwrap(), "fixed");
    s.engine.shutdown();
}

/// A new version carries what the AI had made of an attached file, by copy or by sending it again: its delete asks too, since the
/// chat it came from may be gone by then. One nobody changed stays the person's own.
#[tokio::test]
async fn a_new_version_still_knows_which_attachments_were_changed() {
    let s = setup();
    let (id, attachments) = chat_with_a_budget(&s);
    let message = s.engine.open(&id).unwrap().messages[0].id.clone();
    let retry = || {
        let choice = ask("", "").choice;
        let again = BranchRequest { conversation_id: id.clone(), message_id: message.clone(), text: "Fix the totals again".into(), choice };
        s.engine.branch(again).unwrap()
    };
    for version in [s.engine.branch_here(&id, &message).unwrap(), retry()] {
        assert!(s.data.scratch_path().join(&version).join("attachments/budget.xlsx").is_file());
        assert!(made(&s.engine, &version).is_empty(), "as the person attached it");
    }
    std::fs::write(attachments.join("budget.xlsx"), "fixed").unwrap();
    for version in [s.engine.branch_here(&id, &message).unwrap(), retry()] {
        let copied = s.data.scratch_path().join(&version).join("attachments/budget.xlsx");
        assert_eq!(std::fs::read_to_string(copied).unwrap(), "fixed");
        assert_eq!(made(&s.engine, &version), ["attachments/budget.xlsx"]);
    }
    s.engine.shutdown();
}

/// The question has room for three names, and the ones that tell the person something come first: what the answers showed, the
/// newest before, then the rest, and what tools install only when nothing else is left.
#[tokio::test]
async fn the_question_names_what_the_answers_showed_before_what_tools_installed() {
    let s = setup();
    let shown = |path: &str| Some(vec![FileInfo { path: path.into(), size: 1 }]);
    let (id, folder) = saved_chat_with(&s, |record| {
        record.messages[1].files = shown("summary.md");
        record.messages[3].files =
            Some([shown(".venv/pyvenv.cfg"), shown("out/report.xlsx"), shown("deleted.txt")].into_iter().flatten().flatten().collect());
    });
    for path in
        [".venv/pyvenv.cfg", "__pycache__/a.pyc", "node_modules/a/index.js", "a.py", "out/data.csv", "out/report.xlsx", "summary.md"]
    {
        std::fs::create_dir_all(folder.join(path).parent().unwrap()).unwrap();
        std::fs::write(folder.join(path), "1").unwrap();
    }
    assert_eq!(made(&s.engine, &id), ["out/report.xlsx", "summary.md", "a.py"]);
    assert_eq!(s.engine.folder_file(&id, ""), Some(folder.join("out").join("report.xlsx")), "Show files selects the first one named");
    std::fs::remove_dir_all(folder.join("out")).unwrap();
    for name in ["a.py", "summary.md"] {
        std::fs::remove_file(folder.join(name)).unwrap();
    }
    assert_eq!(made(&s.engine, &id), [".venv/", "__pycache__/", "node_modules/"], "nothing else is left to name");
    s.engine.shutdown();
}

/// What cannot be read may hold anything, so it asks, but the folder's own name (an id) is not a file to tell the person about.
#[tokio::test]
async fn a_private_folder_that_cannot_be_read_asks_without_a_name() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    std::fs::remove_dir(&folder).unwrap();
    std::fs::write(&folder, "not a folder").unwrap();
    let refused = s.engine.remove_naming(&id, &Loss::default()).unwrap_err();
    assert_eq!((refused.key.as_str(), refused.loss), ("error.chat.hasFiles", Loss { unread: true, ..Loss::default() }));
    assert_eq!(s.engine.folder_file(&id, ""), Some(folder), "Show files shows the folder itself");
    s.engine.shutdown();
}

/// The person is asked only about files the chat made: Faber's own folder and empty ones are not news to them.
#[tokio::test]
async fn a_chat_folder_with_nothing_made_in_it_is_deleted_without_a_second_question() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    for kept in ["attachments", ".faber/tmp", "empty/inside"] {
        std::fs::create_dir_all(folder.join(kept)).unwrap();
    }
    std::fs::write(folder.join(".faber/tmp/run.py"), "1").unwrap();
    assert_eq!(s.engine.folder_file(&id, ""), None, "there is nothing to show");
    std::fs::write(folder.join("empty/inside/report.xlsx"), "1").unwrap();
    let refused = s.engine.remove_naming(&id, &Loss::default()).unwrap_err();
    let only = Loss { made: vec!["empty/".into()], ..Loss::default() };
    assert_eq!((refused.key.as_str(), refused.loss), ("error.chat.hasFiles", only), "it says what would go, and nothing of a copy");
    assert_eq!(s.engine.folder_file(&id, "").unwrap(), folder.join("empty"), "Show files selects it in the chat's folder");
    std::fs::remove_file(folder.join("empty/inside/report.xlsx")).unwrap();
    assert_eq!(s.engine.remove_with(&id, false), Ok(()));
    assert!(!folder.exists());
    s.engine.shutdown();
}

/// A chat moved to a project keeps its private folder for its earlier files, and deleting it takes them too.
#[tokio::test]
async fn a_chat_moved_to_a_project_still_asks_about_the_files_it_made() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    std::fs::write(folder.join("report.xlsx"), "1").unwrap();
    s.engine.move_to_project(&id, &s.project).unwrap();
    assert_eq!(s.engine.remove_with(&id, false), Err("error.chat.hasFiles".into()));
    assert_eq!(s.engine.folder_file(&id, "").unwrap(), folder.join("report.xlsx"));
    assert_eq!(s.engine.remove_with(&id, true), Ok(()));
    assert!(!folder.exists());
    s.engine.shutdown();
}

/// A new version of a chat moved to a project has a copy of the project and the files the chat had made. One yes deletes both,
/// so the question says both, and neither hides the other.
#[tokio::test]
async fn a_version_with_a_project_copy_and_a_private_folder_says_both_before_they_go() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    std::fs::write(folder.join("report.xlsx"), "1").unwrap();
    s.engine.move_to_project(&id, &s.project).unwrap();
    let message = s.engine.open(&id).unwrap().messages[0].id.clone();
    let version = s.engine.branch_here(&id, &message).unwrap();
    let copy = PathBuf::from(s.engine.open(&version).unwrap().copy.unwrap().path);
    let report = s.data.scratch_path().join(&version).join("report.xlsx");
    assert!(copy.is_dir() && report.is_file());
    let refused = |held, dirty| {
        {
            let mut repo = s.git.lock().unwrap();
            (repo.held, repo.dirty) = (held, dirty);
        }
        let refused = s.engine.remove_naming(&version, &Loss::default()).unwrap_err();
        assert!(copy.is_dir() && report.is_file() && s.engine.open(&version).is_some(), "a refused delete keeps everything");
        assert_eq!(refused.loss.made, ["report.xlsx"]);
        (refused.key, refused.loss.files.join(", "), refused.loss.changes)
    };
    assert_eq!(refused(true, true), ("error.copy.unsaved".into(), "src/lib.rs".into(), true), "a changed file");
    assert_eq!(refused(false, false), ("error.copy.unsaved".into(), "".into(), true), "commits on no other branch");
    assert_eq!(refused(true, false), ("error.chat.hasFiles".into(), "".into(), false), "a copy with nothing of its own");
    assert_eq!(s.engine.remove_with(&version, true), Ok(()));
    assert!(gone(&copy).await && !report.exists());
    assert!(folder.join("report.xlsx").is_file(), "the chat it came from keeps its own");
    s.engine.shutdown();
}

/// A new version of a chat never opens with files missing: when one cannot be copied, nothing is made and the caller hears it.
#[tokio::test]
async fn a_branch_whose_files_cannot_all_be_copied_is_refused_and_leaves_nothing() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    let work = s.data.scratch_path();
    std::fs::create_dir_all(folder.join("site")).unwrap();
    std::fs::write(folder.join("a.txt"), "copied first").unwrap();
    let held = folder.join("site/held.txt");
    std::fs::write(&held, "held").unwrap();
    #[cfg(windows)]
    let lock = {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new().read(true).share_mode(0).open(&held).unwrap()
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&held, std::fs::Permissions::from_mode(0o000)).unwrap();
    }
    let message = s.engine.open(&id).unwrap().messages[0].id.clone();
    assert_eq!(s.engine.branch_here(&id, &message), Err("error.chat.copyFailed".into()));
    assert_eq!(s.engine.state().conversations.len(), 1, "no half-made version in the list");
    let left: Vec<_> = std::fs::read_dir(&work).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left, [std::ffi::OsString::from(&id)], "the partial copy is gone");
    #[cfg(windows)]
    drop(lock);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&held, std::fs::Permissions::from_mode(0o600)).unwrap();
    }
    let branch = s.engine.branch_here(&id, &message).unwrap();
    assert_eq!(std::fs::read_to_string(work.join(&branch).join("site/held.txt")).unwrap(), "held");
    s.engine.shutdown();
}

/// A yes counts for what the question said. Work that appeared in the project copy after a question about the private folder, or
/// files made there after a question about the copy, are a new question, which says all of it.
#[tokio::test]
async fn a_yes_counts_only_for_what_the_question_said() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    std::fs::write(folder.join("report.xlsx"), "1").unwrap();
    s.engine.move_to_project(&id, &s.project).unwrap();
    let message = s.engine.open(&id).unwrap().messages[0].id.clone();
    let version = s.engine.branch_here(&id, &message).unwrap();
    let copy = PathBuf::from(s.engine.open(&version).unwrap().copy.unwrap().path);
    let report = s.data.scratch_path().join(&version).join("report.xlsx");
    s.git.lock().unwrap().held = true;
    let folder_only = s.engine.remove_naming(&version, &Loss::default()).unwrap_err().loss;
    assert_eq!(folder_only, Loss { made: vec!["report.xlsx".into()], ..Loss::default() });

    s.git.lock().unwrap().dirty = true;
    let all = Loss { files: vec!["src/lib.rs".into()], changes: true, ..folder_only.clone() };
    let refused = s.engine.remove_naming(&version, &folder_only).unwrap_err();
    assert_eq!((refused.key.as_str(), &refused.loss), ("error.copy.unsaved", &all), "the copy was clean when it asked");
    let copy_only = Loss { made: vec![], ..all.clone() };
    let refused = s.engine.remove_naming(&version, &copy_only).unwrap_err();
    assert_eq!((refused.key.as_str(), &refused.loss), ("error.copy.unsaved", &all), "nor does a yes about the copy cover the folder");
    let ignored_only = Loss { changes: false, ..all.clone() };
    assert_eq!(s.engine.remove_naming(&version, &ignored_only).unwrap_err().loss, all, "nor one about ignored files, the changes");
    assert!(copy.is_dir() && report.is_file());
    assert_eq!(s.engine.remove_naming(&version, &all), Ok(()));
    assert!(gone(&copy).await && !report.exists());
    s.engine.shutdown();
}

/// A program that holds the folder refuses the rename that sets it aside. A note beside it says it is to go, so a start finishes it
/// when Faber closes before the program lets go; a chat that is still there never loses its folder to a note.
#[tokio::test]
async fn a_folder_a_program_held_goes_at_a_later_start() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let work = SendRequest { area: Area::Chat, project_id: None, ..ask("", "Make a report") };
        let held = s.engine.send(work).unwrap();
        let report = s.data.scratch_path().join(&held).join("report.xlsx");
        std::fs::create_dir_all(report.parent().unwrap()).unwrap();
        std::fs::write(&report, "1").unwrap();
        let open = std::fs::OpenOptions::new().read(true).share_mode(0).open(&report).unwrap();
        assert_eq!(s.engine.remove_with(&held, true), Ok(()));
        assert!(report.is_file() && note(report.parent().unwrap()).is_file(), "what is left is written down");
        drop(open);
        assert!(gone(report.parent().unwrap()).await && gone(&note(report.parent().unwrap())).await, "and goes once it is let go");
    }
    s.engine.shutdown();
    let left = s.data.scratch_path().join("0b5a3f0e-5df0-4d5c-9f0c-3b1f0c3f7a11");
    std::fs::create_dir_all(left.join("site")).unwrap();
    std::fs::write(left.join("site/index.html"), "1").unwrap();
    std::fs::write(folder.join("report.xlsx"), "1").unwrap();
    std::fs::write(note(&left), "").unwrap();
    std::fs::write(note(&folder), "").unwrap();
    let again = start(&s.data, &s.cwds, Git(s.git.clone()));
    assert!(gone(&left).await && gone(&note(&left)).await);
    assert!(folder.join("report.xlsx").is_file() && again.open(&id).is_some(), "a chat's own folder stays");
    assert!(!note(&folder).exists(), "and no later start finds the note");
    again.shutdown();
}

/// A chat back from a backup beside the note of its deletion is there, also while its record cannot be read: it keeps its files.
#[tokio::test]
async fn a_note_never_empties_the_folder_of_a_chat_whose_record_cannot_be_read() {
    let s = setup();
    let (id, folder) = saved_chat(&s);
    s.engine.shutdown();
    std::fs::write(folder.join("report.xlsx"), "1").unwrap();
    std::fs::write(note(&folder), "").unwrap();
    std::fs::write(s.data.path().join("conversations").join(format!("{id}.json")), "{").unwrap();
    let again = start(&s.data, &s.cwds, Git(s.git.clone()));
    assert!(gone(&note(&folder)).await);
    assert!(folder.join("report.xlsx").is_file(), "the folder of a chat whose record is damaged was emptied");
    again.shutdown();
}

/// The person can go on working in the program that held the folder: what they save after their yes is not what they said yes to,
/// while Faber still tries to delete it.
#[cfg(windows)]
#[tokio::test]
async fn a_file_saved_while_faber_still_tries_keeps_its_folder() {
    use std::io::Write;
    use std::os::windows::fs::OpenOptionsExt;
    let s = setup();
    let (id, folder) = saved_chat(&s);
    let report = folder.join("report.xlsx");
    std::fs::write(&report, "1").unwrap();
    let mut open = std::fs::OpenOptions::new().write(true).share_mode(0).open(&report).unwrap();
    assert_eq!(s.engine.remove_with(&id, true), Ok(()));
    std::thread::sleep(Duration::from_millis(50));
    open.write_all(b"saved later").unwrap();
    drop(open);
    assert!(gone(&note(&folder)).await);
    assert_eq!(std::fs::read_to_string(&report).expect("a file saved while Faber still tried was deleted"), "saved later");
    s.engine.shutdown();
}

/// The same at the next start, for a file written after the yes and for one copied in, which keeps the time it was written and
/// only the time it was made tells.
#[tokio::test]
async fn a_file_saved_after_the_yes_keeps_its_folder_at_the_next_start() {
    let s = setup();
    s.engine.shutdown();
    let back = |path: &Path, hours: u64| {
        let file = std::fs::File::options().write(true).open(path).unwrap();
        file.set_modified(std::time::SystemTime::now() - Duration::from_secs(hours * 60 * 60)).unwrap();
    };
    let saved = s.data.scratch_path().join("0b5a3f0e-5df0-4d5c-9f0c-3b1f0c3f7a11");
    let copied_in = s.data.scratch_path().join("0b5a3f0e-5df0-4d5c-9f0c-3b1f0c3f7a12");
    for folder in [&saved, &copied_in] {
        std::fs::create_dir_all(folder.join("site")).unwrap();
        std::fs::write(folder.join("site/report.xlsx"), "newer").unwrap();
        std::fs::write(note(folder), "").unwrap();
        back(&note(folder), 1);
    }
    back(&copied_in.join("site/report.xlsx"), 2);
    let again = start(&s.data, &s.cwds, Git(s.git.clone()));
    assert!(gone(&note(&saved)).await && gone(&note(&copied_in)).await);
    assert!(saved.join("site/report.xlsx").is_file(), "a file saved after the yes was deleted at the next start");
    assert!(!cfg!(windows) || copied_in.join("site/report.xlsx").is_file(), "a file copied in after the yes was deleted");
    again.shutdown();
}

/// A big folder is deleted away from the engine's lock, so closing Faber can cut it: the next start finishes.
#[tokio::test]
async fn a_folder_whose_deletion_was_cut_goes_at_the_next_start() {
    let s = setup();
    let (_, folder) = saved_chat(&s);
    s.engine.shutdown();
    let work = s.data.scratch_path();
    let cut = work.join("0b5a3f0e-5df0-4d5c-9f0c-3b1f0c3f7a11.removing");
    std::fs::create_dir_all(cut.join("node_modules/a")).unwrap();
    std::fs::write(cut.join("node_modules/a/index.js"), "1").unwrap();
    let again = start(&s.data, &s.cwds, Git(s.git.clone()));
    gone(&cut).await;
    assert!(folder.is_dir(), "a chat's own folder is never swept");
    again.shutdown();
}
