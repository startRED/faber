//! What the person sends reaches the AI as they wrote it, in the session that already knows the conversation: the small
//! model that reads a request for routing never adds a note to it, and never drops the session on its guess that the subject
//! changed. The CLI is a fake driven by hand: no process runs.
use crate::support;

use faber_engine::cli::Cli;
use faber_engine::events::EngineEvent;
use faber_engine::model::{Area, Role, Status, Vendor};
use faber_engine::proc::Spawner;
use faber_engine::router::Choice;
use faber_engine::signals::Signals;
use faber_engine::{Engine, EngineOptions, SendRequest};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use support::{Pipe, next_pipe, pipes};

/// The router calls every message an unrelated, large piece of work with an end state of its own.
const VERDICT: &str = r#"{"kind":"code","difficulty":"hard","check":"machine","scope":"open","confidence":0.95,"size":"large","risk":"medium","new_subject":true,"goal":"Fix the bug","done_when":"tests pass","limits":[]}"#;

fn boot(dir: &support::DataFolder, spawn: Spawner) -> Engine {
    let opts = EngineOptions {
        data_dir: dir.path().into(),
        #[cfg(windows)]
        chat_dir: dir.chat_path().into(),
        clis: BTreeMap::from([(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] })]),
        spawn,
        windows: false,
        claude_env_billed: false,
        max_warm: 3,
        idle: Duration::from_secs(120),
        runtime: tokio::runtime::Handle::current(),
        ask: Some(Arc::new(|_| Box::pin(async { Some(VERDICT.to_string()) }))),
    };
    let engine = Engine::new(opts, Arc::new(|_| {})).unwrap();
    let plan = Signals { billing: Some(faber_engine::budget::Billing::Subscription), ..Default::default() };
    engine.note_account_events(Vendor::Claude, vec![EngineEvent::Signals(plan)]);
    engine
}

fn request(id: Option<&str>, project: &str, text: &str) -> SendRequest {
    SendRequest {
        conversation_id: id.map(Into::into),
        area: Area::Project,
        project_id: Some(project.into()),
        text: text.into(),
        images: vec![],
        files: vec![],
        choice: Choice { vendor: "auto".into(), model: None, effort: None },
    }
}

/// The pipe of the conversation's own session, past the processes Faber opens for itself.
async fn answering(made: &Arc<Mutex<Vec<Pipe>>>) -> Pipe {
    loop {
        let mut pipe = next_pipe(made).await;
        if !pipe.args.iter().any(|a| a == "--safe-mode") {
            pipe.say(json!({ "type": "system", "subtype": "init", "session_id": "s", "model": "opus" })).await;
            return pipe;
        }
    }
}

fn turns(pipe: &Pipe) -> Vec<String> {
    pipe.lines.lock().unwrap().iter().filter(|m| m["type"] == "user").map(|m| m["message"]["content"].to_string()).collect()
}

async fn answer(engine: &Engine, id: &str, pipe: &mut Pipe) {
    support::until("the request reaches the CLI", || !turns(pipe).is_empty()).await;
    pipe.say(json!({ "type": "assistant", "message": { "role": "assistant", "content": [{ "type": "text", "text": "Done." }] } })).await;
    pipe.say(json!({ "type": "result", "subtype": "success", "is_error": false, "total_cost_usd": 0.0, "usage": {} })).await;
    support::until("the reply ends", || {
        engine.open(id).unwrap().messages.last().is_some_and(|m| m.role == Role::Assistant && m.status == Some(Status::Done))
    })
    .await;
}

/// Sets every saved time two hours back, so the prompt cache of the last reply is long cold.
fn age(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                match value.as_u64() {
                    Some(at) if ["at", "finishedAt", "updatedAt", "createdAt", "cacheWarmUntil"].contains(&key.as_str()) => {
                        *value = at.saturating_sub(2 * 3_600_000).into();
                    }
                    _ => age(value),
                }
            }
        }
        Value::Array(all) => all.iter_mut().for_each(age),
        _ => {}
    }
}

fn age_saved(folder: &std::path::Path, id: &str) {
    for entry in std::fs::read_dir(folder).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            age_saved(&path, id);
        } else if path.file_name().is_some_and(|n| n.to_string_lossy() == format!("{id}.json")) {
            let mut saved: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            age(&mut saved);
            std::fs::write(&path, serde_json::to_vec(&saved).unwrap()).unwrap();
        }
    }
}

#[tokio::test]
async fn a_later_message_keeps_the_conversation_and_arrives_as_written_with_its_files() {
    let dir = support::DataFolder::new();
    let project_dir = support::work_folder();
    let (spawn, made) = pipes();
    let engine = boot(&dir, spawn.clone());
    let project = engine.add_project(&project_dir.path().to_string_lossy()).unwrap().id;

    let id = engine.send(request(None, &project, "fix the bug in the booking page")).unwrap();
    let mut pipe = answering(&made).await;
    answer(&engine, &id, &mut pipe).await;
    let first = turns(&pipe).remove(0);
    assert!(!first.contains("[Faber action plan]"), "nothing is added from the small model's read: {first}");
    engine.shutdown();
    age_saved(dir.path(), &id);

    let engine = boot(&dir, spawn);
    let mut second = request(Some(&id), &project, "now make the promo video");
    second.files = vec![faber_engine::workspace::Attachment { name: "brief.pdf".into(), base64: "JVBERg==".into() }];
    engine.send(second).unwrap();
    let mut pipe = answering(&made).await;
    support::until("the request reaches the CLI", || !turns(&pipe).is_empty()).await;
    let sent = turns(&pipe).remove(0);
    assert!(pipe.args.windows(2).any(|w| w == ["--resume", "s"]), "the session that knows the conversation goes on: {:?}", pipe.args);
    assert!(sent.contains("now make the promo video") && sent.contains("brief.pdf"), "the file reaches the AI: {sent}");
    assert!(!sent.contains("Fresh session") && !sent.contains("[Faber action plan]"), "{sent}");
    assert!(engine.open(&id).unwrap().fresh_after.is_none(), "earlier messages still count");
    answer(&engine, &id, &mut pipe).await;
    engine.shutdown();
}
