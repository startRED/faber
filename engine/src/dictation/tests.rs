//! The dictation supervisor against a recogniser the tests write themselves: no process starts, no microphone is touched.
//! The real worker is exercised by `scripts/dictation-worker-check.mjs`, by hand-free means, with a WAV file.

use super::*;
use std::sync::Mutex as StdMutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(Default)]
struct Seen {
    /// What each request carried: language, hotwords, whether its clip existed while the worker held it.
    requests: StdMutex<Vec<(Option<String>, String, bool)>>,
    started: AtomicUsize,
    ended: AtomicUsize,
}

/// A stand-in for the worker: answers `heard` for any clip longer than a second and nothing for a shorter one, hangs when told.
fn recogniser(seen: Arc<Seen>, silent: bool, hang: bool) -> Spawn {
    Arc::new(move |launch: &Launch| {
        seen.started.fetch_add(1, Ordering::SeqCst);
        let (stdin, worker_in) = tokio::io::duplex(64 * 1024);
        let (worker_out, stdout) = tokio::io::duplex(64 * 1024);
        let clips = launch.clips.clone();
        let seen = seen.clone();
        tokio::spawn(async move {
            let mut out = worker_out;
            out.write_all(b"{\"event\":\"ready\"}\n").await.unwrap();
            let mut lines = BufReader::new(worker_in).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let request: serde_json::Value = serde_json::from_str(&line).unwrap();
                let name = request["clip"].as_str().unwrap().to_string();
                let size = std::fs::metadata(clips.join(&name)).map(|m| m.len()).unwrap_or(0);
                seen.requests.lock().unwrap().push((
                    request["language"].as_str().map(str::to_string),
                    request["hotwords"].as_str().unwrap_or_default().to_string(),
                    size > 0,
                ));
                if hang {
                    std::future::pending::<()>().await;
                }
                let long = size > 44 + 32_000;
                let text = if silent || !long { "" } else { "ola mundo" };
                let reply = serde_json::json!({"id": request["id"], "ok": true, "text": text, "language": "pt"});
                out.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
            }
            seen.ended.fetch_add(1, Ordering::SeqCst);
        });
        Ok(Proc { stdin: Box::new(stdin), stdout: Box::new(stdout), stderr: None, child: None, contained: None })
    })
}

fn engine(dir: &Path, spawn: Spawn, idle: Duration) -> Arc<Dictation> {
    let root = dir.join("kit");
    let kit: Kit = Arc::new(move || Some((root.clone(), root.join("python.exe"))));
    Dictation::with(dir, kit, spawn, idle)
}

fn wish() -> Wish {
    Wish { language: "pt".into(), model: None, hints: vec!["Sidebar.tsx".into(), "Composer.tsx".into()] }
}

fn audio(seconds: f64) -> Vec<u8> {
    vec![1; (seconds * wav::BYTES_PER_SECOND as f64) as usize / 2 * 2]
}

fn clips_left(dir: &Path) -> usize {
    std::fs::read_dir(dir.join("dictation").join("clips")).map_or(0, |d| d.count())
}

#[tokio::test]
async fn a_piece_goes_to_the_worker_as_a_clip_with_the_hints_and_the_clip_is_gone_after() {
    let dir = tempfile::tempdir().unwrap();
    let seen = Arc::new(Seen::default());
    let dictation = engine(dir.path(), recogniser(seen.clone(), false, false), IDLE);
    let started = dictation.start(wish()).await.unwrap();
    assert_eq!(started.model, "tiny", "the kit's own model is the one that is always there");
    let piece = dictation.piece(&started.session, 0, &audio(2.0)).await.unwrap();
    assert_eq!((piece.seq, piece.text.as_str(), piece.heard), (0, "ola mundo", true));
    assert_eq!(piece.language.as_deref(), Some("pt"));
    assert_eq!(*seen.requests.lock().unwrap(), vec![(Some("pt".to_string()), "Sidebar.tsx, Composer.tsx".to_string(), true)]);
    assert_eq!(clips_left(dir.path()), 0, "the clip is deleted as soon as the answer is back");
}

#[tokio::test]
async fn silence_comes_back_as_nothing_heard_and_auto_language_is_left_to_the_worker() {
    let dir = tempfile::tempdir().unwrap();
    let seen = Arc::new(Seen::default());
    let dictation = engine(dir.path(), recogniser(seen.clone(), true, false), IDLE);
    let started = dictation.start(Wish { language: "auto".into(), ..wish() }).await.unwrap();
    let piece = dictation.piece(&started.session, 3, &audio(1.5)).await.unwrap();
    assert_eq!((piece.seq, piece.text.as_str(), piece.heard), (3, "", false));
    assert_eq!(seen.requests.lock().unwrap()[0].0, None);
}

#[tokio::test]
async fn bad_pieces_and_stale_sessions_are_refused_before_any_clip_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let dictation = engine(dir.path(), recogniser(Arc::default(), false, false), IDLE);
    assert_eq!(dictation.piece("none", 0, &audio(1.0)).await.unwrap_err(), "error.dictation.session");
    let started = dictation.start(wish()).await.unwrap();
    assert_eq!(dictation.piece("other", 0, &audio(1.0)).await.unwrap_err(), "error.dictation.session");
    assert_eq!(dictation.piece(&started.session, 0, &[]).await.unwrap_err(), "error.dictation.failed");
    assert_eq!(dictation.piece(&started.session, 0, &[1, 2, 3]).await.unwrap_err(), "error.dictation.failed");
    assert_eq!(dictation.piece(&started.session, 0, &audio(36.0)).await.unwrap_err(), "error.dictation.tooLong");
    assert_eq!(clips_left(dir.path()), 0);
    assert_eq!(dictation.start(Wish { language: "xx".into(), ..wish() }).await.err().as_deref(), Some("error.dictation.language"));
}

#[tokio::test]
async fn a_session_holds_five_minutes_of_speech_and_no_more() {
    let dir = tempfile::tempdir().unwrap();
    let dictation = engine(dir.path(), recogniser(Arc::default(), false, false), IDLE);
    let started = dictation.start(wish()).await.unwrap();
    for seq in 0..10 {
        dictation.piece(&started.session, seq, &audio(30.0)).await.unwrap();
    }
    assert_eq!(dictation.piece(&started.session, 10, &audio(10.0)).await.unwrap_err(), "error.dictation.tooLong");
}

#[tokio::test]
async fn a_missing_kit_or_model_says_what_to_install() {
    let dir = tempfile::tempdir().unwrap();
    let none: Kit = Arc::new(|| None);
    let dictation = Dictation::with(dir.path(), none, recogniser(Arc::default(), false, false), IDLE);
    assert_eq!(dictation.start(wish()).await.err().as_deref(), Some("error.dictation.notInstalled"));
    assert!(dictation.installed().is_empty());
}

#[tokio::test(start_paused = true)]
async fn the_worker_is_ended_after_the_idle_time_and_a_new_session_starts_a_fresh_one() {
    let dir = tempfile::tempdir().unwrap();
    let seen = Arc::new(Seen::default());
    let dictation = engine(dir.path(), recogniser(seen.clone(), false, false), Duration::from_secs(60));
    let first = dictation.start(wish()).await.unwrap();
    dictation.piece(&first.session, 0, &audio(2.0)).await.unwrap();
    dictation.end(&first.session, false).await;
    assert_eq!(dictation.loaded().await, Some("tiny"), "kept for the next press");
    tokio::time::sleep(Duration::from_secs(30)).await;
    assert_eq!(dictation.loaded().await, Some("tiny"));
    tokio::time::sleep(Duration::from_secs(40)).await;
    assert_eq!(dictation.loaded().await, None, "nothing resident once the idle time passed");
    tokio::task::yield_now().await;
    assert_eq!(seen.ended.load(Ordering::SeqCst), 1, "the worker saw its input close");
    let second = dictation.start(wish()).await.unwrap();
    dictation.piece(&second.session, 0, &audio(2.0)).await.unwrap();
    assert_eq!(seen.started.load(Ordering::SeqCst), 2);
}

#[tokio::test(start_paused = true)]
async fn a_session_in_progress_keeps_the_worker_past_the_idle_time() {
    let dir = tempfile::tempdir().unwrap();
    let dictation = engine(dir.path(), recogniser(Arc::default(), false, false), Duration::from_secs(60));
    let started = dictation.start(wish()).await.unwrap();
    tokio::time::sleep(Duration::from_secs(200)).await;
    assert_eq!(dictation.loaded().await, Some("tiny"));
    dictation.piece(&started.session, 0, &audio(2.0)).await.unwrap();
}

#[tokio::test]
async fn release_ends_the_worker_at_once_and_a_stale_end_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let seen = Arc::new(Seen::default());
    let dictation = engine(dir.path(), recogniser(seen.clone(), false, false), IDLE);
    let started = dictation.start(wish()).await.unwrap();
    dictation.end("another", true).await;
    assert_eq!(dictation.loaded().await, Some("tiny"), "another session's end does not end this one");
    let again = dictation.start(wish()).await.unwrap();
    assert_ne!(again.session, started.session, "a new session replaces the old one");
    dictation.end(&again.session, true).await;
    assert_eq!(dictation.loaded().await, None);
    assert_eq!(dictation.piece(&again.session, 0, &audio(2.0)).await.unwrap_err(), "error.dictation.session");
}

#[tokio::test(start_paused = true)]
async fn a_worker_that_stops_answering_is_ended_and_the_piece_fails() {
    let dir = tempfile::tempdir().unwrap();
    let seen = Arc::new(Seen::default());
    let dictation = engine(dir.path(), recogniser(seen.clone(), false, true), IDLE);
    let started = dictation.start(wish()).await.unwrap();
    let error = dictation.piece(&started.session, 0, &audio(2.0)).await.unwrap_err();
    assert_eq!(error, "error.dictation.failed");
    assert_eq!(dictation.loaded().await, None);
    assert_eq!(clips_left(dir.path()), 0, "a clip is deleted even when the piece failed");
}

#[tokio::test]
async fn a_worker_that_never_says_ready_fails_the_start_and_leaves_nothing_loaded() {
    let dir = tempfile::tempdir().unwrap();
    let spawn: Spawn = Arc::new(|_| {
        let (stdin, _worker_in) = tokio::io::duplex(1024);
        let (mut worker_out, stdout) = tokio::io::duplex(1024);
        tokio::spawn(async move {
            worker_out.write_all(b"{\"event\":\"failed\",\"error\":\"model\"}\n").await.unwrap();
        });
        Ok(Proc { stdin: Box::new(stdin), stdout: Box::new(stdout), stderr: None, child: None, contained: None })
    });
    let dictation = engine(dir.path(), spawn, IDLE);
    assert_eq!(dictation.start(wish()).await.err().as_deref(), Some("error.dictation.start"));
    assert_eq!(dictation.loaded().await, None);
}

#[tokio::test]
async fn clips_a_stopped_faber_left_are_swept_when_the_engine_opens() {
    let dir = tempfile::tempdir().unwrap();
    let clips = dir.path().join("dictation").join("clips");
    std::fs::create_dir_all(&clips).unwrap();
    std::fs::write(clips.join("old.wav"), b"x").unwrap();
    let dictation = engine(dir.path(), recogniser(Arc::default(), false, false), IDLE);
    assert_eq!(clips_left(dir.path()), 0);
    dictation.shutdown().await;
}

#[test]
fn the_worker_gets_half_the_cores_between_two_and_eight() {
    assert_eq!([1, 2, 4, 8, 16, 64].map(threads), [2, 2, 2, 4, 8, 8]);
}

#[test]
fn the_worker_script_only_reads_clips_by_name_from_its_folder_and_keeps_the_network_off() {
    assert!(WORKER.contains("HF_HUB_OFFLINE"));
    assert!(WORKER.contains("local_files_only=True"));
    assert!(WORKER.contains("os.path.basename(name)"));
    assert!(!WORKER.contains("urllib") && !WORKER.contains("requests") && !WORKER.contains("socket"));
    assert!(!WORKER.contains("print("), "nothing but the protocol is ever written");
}

#[test]
fn a_phrase_longer_than_the_longest_is_refused_before_it_is_decoded() {
    use base64::Engine as _;
    let longest = vec![1u8; (MAX_PIECE_SECONDS * wav::BYTES_PER_SECOND as f64) as usize];
    let ok = base64::engine::general_purpose::STANDARD.encode(&longest);
    assert_eq!(decode_piece(&ok).unwrap().len(), longest.len(), "35 s still goes through");
    // Not even valid base64: the length alone refuses it, so nothing of it is ever decoded.
    assert_eq!(decode_piece(&"!".repeat(ok.len() + 4)).unwrap_err(), "error.dictation.tooLong");
    assert_eq!(decode_piece("not base64!").unwrap_err(), "error.dictation.failed");
}

#[test]
fn the_worker_is_given_only_the_variables_it_needs() {
    let mut command = tokio::process::Command::new("python");
    worker_env(&mut command, Path::new("data/dictation/clips"));
    let env: std::collections::BTreeMap<_, _> =
        command.as_std().get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.is_some())).collect();
    for name in ["HOME", "USERPROFILE", "TEMP", "TMP", "TMPDIR"] {
        assert_eq!(env.get(name), Some(&true), "{name}");
    }
    assert!(env.keys().all(|k| ["HOME", "USERPROFILE", "TEMP", "TMP", "TMPDIR", "SystemRoot", "PATH"].contains(&k.as_str())), "{env:?}");
}
