//! The engine's own ends of the person's terminals: a conversation that is deleted and a project that is removed take their
//! terminals with them. A fake pseudo-terminal stands in, so no shell starts.

use super::fake::{Fake, FakeBackend};
use crate::engine::*;

fn engine(dir: &crate::workspace::TestRoot) -> (Engine, Arc<Fake>) {
    let opts = EngineOptions {
        data_dir: dir.path().into(),
        #[cfg(windows)]
        chat_dir: dir.work().into(),
        clis: BTreeMap::new(),
        spawn: Arc::new(|_, _, _| Err(std::io::Error::other("no process in this test"))),
        windows: false,
        claude_env_billed: false,
        max_warm: 1,
        idle: Duration::from_secs(60),
        runtime: tokio::runtime::Handle::current(),
        ask: None,
    };
    let engine = Engine::new(opts, Arc::new(|_| {})).unwrap();
    let fake = Arc::new(Fake::default());
    engine.set_terminal_backend(Arc::new(FakeBackend(fake.clone(), false)));
    (engine, fake)
}

fn project_with_conversations(dir: &crate::workspace::TestRoot, engine: &Engine, count: usize) -> (String, Vec<String>) {
    let folder = dir.work().join("project");
    std::fs::create_dir_all(&folder).unwrap();
    let project = engine.add_project(&folder.to_string_lossy()).unwrap();
    let ids = (0..count).map(|_| engine.with(|c| c.blank(Area::Project, Some(project.id.clone())))).collect();
    (project.id, ids)
}

#[tokio::test]
async fn a_terminal_ends_with_its_deleted_conversation_and_no_other() {
    let dir = crate::workspace::TestRoot::new();
    let (engine, fake) = engine(&dir);
    let (_, ids) = project_with_conversations(&dir, &engine, 2);
    for id in &ids {
        engine.terminal_open(id, 80, 24).unwrap();
        assert!(engine.terminal_is_open(id));
    }
    assert_eq!(lock_len(&fake), 2, "one shell each");
    engine.remove(&ids[0]);
    assert!(!engine.terminal_is_open(&ids[0]), "deleting the conversation ended its terminal");
    assert!(engine.terminal_is_open(&ids[1]), "the other conversation keeps its own");
    assert_eq!(engine.terminal_open(&ids[0], 80, 24).unwrap_err(), "error.conversationGone", "a deleted conversation opens none");
}

#[tokio::test]
async fn removing_a_project_ends_the_terminals_of_its_conversations_only() {
    let dir = crate::workspace::TestRoot::new();
    let (engine, _fake) = engine(&dir);
    let (project, ids) = project_with_conversations(&dir, &engine, 2);
    for id in &ids {
        engine.terminal_open(id, 80, 24).unwrap();
    }
    let elsewhere = dir.work().join("other");
    std::fs::create_dir_all(&elsewhere).unwrap();
    let other = engine.add_project(&elsewhere.to_string_lossy()).unwrap();
    let kept = engine.with(|c| c.blank(Area::Project, Some(other.id.clone())));
    engine.terminal_open(&kept, 80, 24).unwrap();
    engine.remove_project(&project).unwrap();
    assert!(ids.iter().all(|id| !engine.terminal_is_open(id)), "every terminal of the removed project ended");
    assert!(engine.terminal_is_open(&kept), "another project's terminal stays");
    assert!(engine.remove_project("missing").is_err());
    assert!(engine.terminal_is_open(&kept), "a removal that failed ended nothing");
}

#[tokio::test]
async fn quitting_waits_for_every_terminal() {
    let dir = crate::workspace::TestRoot::new();
    let (engine, fake) = engine(&dir);
    let (_, ids) = project_with_conversations(&dir, &engine, 1);
    engine.terminal_open(&ids[0], 80, 24).unwrap();
    assert!(engine.with(|c| c.terminals.close_all(Duration::from_secs(1))));
    assert!(!engine.terminal_is_open(&ids[0]));
    assert!(fake.ended.load(std::sync::atomic::Ordering::Acquire), "the whole tree was asked to end");
}

fn lock_len(fake: &Fake) -> usize {
    fake.opened.lock().unwrap().len()
}

/// A pseudo-terminal that is slow to start: it says it has begun, then waits to be told it may finish, as a shell that takes a
/// moment does. It never calls back into the engine (the real one cannot either).
struct SlowStart {
    inner: FakeBackend,
    begun: std::sync::mpsc::Sender<()>,
    go: std::sync::Mutex<std::sync::mpsc::Receiver<()>>,
}

impl super::Backend for SlowStart {
    fn open(&self, spec: &super::Spawn, sink: super::Sink) -> std::io::Result<Box<dyn super::Pty>> {
        let _ = self.begun.send(());
        let _ = self.go.lock().unwrap().recv_timeout(Duration::from_secs(10));
        self.inner.open(spec, sink)
    }
}

#[tokio::test]
async fn a_terminal_started_while_its_conversation_is_deleted_does_not_outlive_it() {
    let dir = crate::workspace::TestRoot::new();
    let (engine, fake) = engine(&dir);
    let (_, ids) = project_with_conversations(&dir, &engine, 1);
    let (begun, started) = std::sync::mpsc::channel();
    let (release, go) = std::sync::mpsc::channel();
    engine.set_terminal_backend(Arc::new(SlowStart { inner: FakeBackend(fake.clone(), false), begun, go: std::sync::Mutex::new(go) }));
    // The person's screen opens the terminal; while the shell starts, the person deletes the conversation from another place.
    let (done, finished) = std::sync::mpsc::channel();
    let opening = {
        let (engine, id, done) = (engine.clone(), ids[0].clone(), done.clone());
        std::thread::spawn(move || {
            let _ = done.send(("open", engine.terminal_open(&id, 80, 24).map(|_| ())));
        })
    };
    started.recv_timeout(Duration::from_secs(10)).expect("the shell began to start");
    let deleting = {
        let (engine, id) = (engine.clone(), ids[0].clone());
        std::thread::spawn(move || {
            engine.remove(&id);
            let _ = done.send(("delete", Ok(())));
        })
    };
    std::thread::sleep(Duration::from_millis(150));
    release.send(()).unwrap();
    // A hard limit: a hang fails the test instead of holding the run.
    let mut seen = Vec::new();
    for _ in 0..2 {
        let (what, result) =
            finished.recv_timeout(Duration::from_secs(20)).expect("open and delete both finish: neither waits for the other");
        seen.push((what, result));
    }
    opening.join().unwrap();
    deleting.join().unwrap();
    for (what, result) in seen {
        if what == "open" {
            assert!(result.is_ok() || result == Err("error.conversationGone".to_string()), "{result:?}");
        }
    }
    assert!(!engine.terminal_is_open(&ids[0]), "no terminal outlives its conversation");
    assert!(fake.ended.load(std::sync::atomic::Ordering::Acquire), "the shell that had started was asked to end");
}
