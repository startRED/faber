use crate::support;

use faber_engine::account::AccountStatus;
use faber_engine::budget::{Billing, Reach};
use faber_engine::cli::Cli;
use faber_engine::codex::read_codex_limits;
use faber_engine::events::EngineEvent;
use faber_engine::ledger::Ledger;
use faber_engine::model::{Area, Conversation, Image, Message, Permissions, Role, Settings, Status, Vendor};
use faber_engine::proc::Spawner;
use faber_engine::router::Choice;
use faber_engine::signals::{Signals, antigravity_plan};
use faber_engine::{AppEvent, Engine, EngineOptions, SendRequest};
use serde_json::json;
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;
use support::{Entry, fake, fixture};
use tokio::sync::mpsc::UnboundedReceiver;

const SKY: &str = "In one sentence: why is the sky blue?";
/// A moment after the recordings were made and before their windows reset (the Claude five-hour window resets at
/// 1791627000).
const WHEN: f64 = 1_791_620_000.0;

fn start(dir: &crate::support::DataFolder, vendor: Vendor, spawn: Spawner) -> (Engine, UnboundedReceiver<AppEvent>) {
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    let opts = EngineOptions {
        data_dir: dir.path().into(),
        #[cfg(windows)]
        chat_dir: dir.chat_path().into(),
        clis: BTreeMap::from([(vendor, Cli { command: vendor.name().into(), prefix: vec![] })]),
        spawn,
        windows: false,
        claude_env_billed: false,
        max_warm: 3,
        idle: Duration::from_secs(120),
        runtime: tokio::runtime::Handle::current(),
        ask: None,
    };
    let engine = Engine::new(opts, Arc::new(move |e| drop(tx.send(e)))).unwrap();
    engine.set_time_source(Arc::new(|| WHEN));
    (engine, rx)
}

fn ask(vendor: &str) -> SendRequest {
    SendRequest {
        conversation_id: None,
        area: Area::Chat,
        project_id: None,
        text: SKY.into(),
        images: vec![],
        files: vec![],
        choice: Choice { vendor: vendor.into(), model: (vendor == "claude").then(|| "haiku".into()), effort: None },
    }
}

async fn finished(rx: &mut UnboundedReceiver<AppEvent>) -> Message {
    loop {
        let e = tokio::time::timeout(crate::support::DEADLINE, rx.recv()).await.expect("no finished answer in time").expect("engine gone");
        if let AppEvent::Message { message, .. } = e
            && message.role == Role::Assistant
            && message.status != Some(Status::Streaming)
        {
            return *message;
        }
    }
}

#[tokio::test]
async fn a_claude_reading_reaches_the_ledger_is_saved_and_is_still_there_after_a_restart() {
    let dir = support::DataFolder::new();
    let (engine, mut rx) = start(&dir, Vendor::Claude, fake(fixture("claude", "chat")).spawn);
    engine.send(ask("claude")).unwrap();
    finished(&mut rx).await;
    let claude = engine.ledger().claude;
    assert_eq!(claude.readings["five_hour"].used, 0.07);
    assert_eq!(claude.readings["seven_day"].resets_at, 1_791_878_400.0);
    assert_eq!(claude.reach, Reach::Clear);
    assert_eq!(claude.paid_fallback, Some(false), "the recording says extra usage is rejected");
    assert!(!claude.overage_active);
    engine.shutdown();

    let saved: Ledger = serde_json::from_str(&std::fs::read_to_string(dir.path().join("budget.json")).unwrap()).unwrap();
    assert_eq!(saved.claude.readings["five_hour"].used, 0.07);
    assert_eq!(saved.claude.billing, Billing::Unknown, "what is true only now is not written");

    let (again, _rx) = start(&dir, Vendor::Claude, fake(fixture("claude", "chat")).spawn);
    let state = again.state();
    let windows: Vec<&str> = state.quotas.iter().map(|q| q.window.as_str()).collect();
    assert_eq!(windows, ["five_hour", "seven_day"], "Settings has numbers before the first answer");
}

#[tokio::test]
async fn a_codex_session_tells_the_ledger_the_plan_and_that_it_is_a_subscription() {
    let dir = support::DataFolder::new();
    let (engine, mut rx) = start(&dir, Vendor::Codex, fake(fixture("codex", "chat")).spawn);
    engine.send(ask("codex")).unwrap();
    finished(&mut rx).await;
    let codex = engine.ledger().codex;
    assert_eq!(codex.plan.as_deref(), Some("pro"));
    assert_eq!(codex.billing, Billing::Subscription);
    assert_eq!(codex.readings["seven_day"].used, 0.47);
    assert!(codex.plan_ok(WHEN), "a plan seen a moment ago");
    assert_eq!(codex.paid_fallback, Some(false), "no credits");
    engine.shutdown();
}

#[tokio::test]
async fn a_budget_file_that_is_damaged_old_or_odd_never_stops_the_app() {
    for (name, content) in [
        ("garbage", "not json at all"),
        ("empty", ""),
        ("from an older version", "{}"),
        ("wrong types", r#"{"claude": {"readings": 5}}"#),
        (
            "nonsense inside",
            r#"{"claude": {"readings": {"five_hour": {"used": -3.0, "resets_at": 1791627000.0, "read_at": 1.0}},
                "learned": {"mass": [1.0], "covered": 5.0}, "weights": {"w": {"a": 99.0}, "capacity": null}}}"#,
        ),
    ] {
        let dir = support::DataFolder::new();
        std::fs::write(dir.path().join("budget.json"), content).unwrap();
        let (engine, mut rx) = start(&dir, Vendor::Claude, fake(fixture("claude", "chat")).spawn);
        assert!(engine.ledger().claude.readings.is_empty(), "{name}: nothing believable to start from");
        assert!(engine.state().quotas.is_empty(), "{name}");
        engine.send(ask("claude")).unwrap();
        assert_eq!(finished(&mut rx).await.status, Some(Status::Done), "{name}");
        assert_eq!(engine.ledger().claude.readings["five_hour"].used, 0.07, "{name}: the next reading is taken as usual");
        engine.shutdown();
    }
}

#[tokio::test]
async fn a_reading_that_cannot_be_real_is_neither_shown_nor_remembered() {
    let dir = support::DataFolder::new();
    let (engine, _rx) = start(&dir, Vendor::Claude, fake(vec![]).spawn);
    let quota = |window: &str, used: f64, resets_at: f64| EngineEvent::Quota { window: window.into(), used, resets_at };
    engine.note_account_events(
        Vendor::Claude,
        vec![
            quota("five_hour", 7.0, 1_791_627_000.0),
            quota("five_hour", -0.2, 1_791_627_000.0),
            quota("seven_day", 0.3, 0.0),
            quota("weird window", 0.3, 1_791_627_000.0),
        ],
    );
    let ledger = engine.ledger().claude;
    assert_eq!(ledger.readings.keys().collect::<Vec<_>>(), ["weird window"], "an odd name is kept, and prices as no information");
    assert_eq!(ledger.snap(WHEN).windows[0].1.length, 0.0);
    assert_eq!(engine.state().quotas.len(), 1);
}

#[tokio::test]
async fn limits_are_read_without_a_turn_and_the_account_is_not_kept() {
    let entries = vec![
        Entry {
            input: true,
            msg: json!({ "id": 1, "method": "initialize", "params": { "clientInfo": { "name": "faber", "title": "Faber", "version": "0.0.0" } } }),
        },
        Entry { input: false, msg: json!({ "id": 1, "result": {} }) },
        Entry { input: true, msg: json!({ "method": "initialized" }) },
        Entry { input: true, msg: json!({ "id": 2, "method": "account/rateLimits/read" }) },
        Entry { input: true, msg: json!({ "id": 3, "method": "account/read", "params": { "refreshToken": false } }) },
        Entry {
            input: false,
            msg: json!({ "id": 3, "result": { "account": { "type": "chatgpt", "email": "someone@example.com", "planType": "plus" }, "requiresOpenaiAuth": true } }),
        },
        Entry {
            input: false,
            msg: json!({ "id": 2, "result": { "rateLimits": {
                "primary": { "usedPercent": 12, "windowDurationMins": 300, "resetsAt": 1791627000 },
                "secondary": { "usedPercent": 30, "windowDurationMins": 10080, "resetsAt": 1791878400 },
                "credits": { "hasCredits": false, "unlimited": false, "balance": "0" }, "planType": "plus", "rateLimitReachedType": null } } }),
        },
    ];
    let f = fake(entries);
    let events = read_codex_limits("codex", ".".as_ref(), false, f.spawn.clone(), Duration::from_secs(3)).await;
    assert_eq!(*f.mismatches.lock().unwrap(), Vec::<String>::new());
    let windows: Vec<(&str, f64)> = events
        .iter()
        .filter_map(|e| if let EngineEvent::Quota { window, used, .. } = e { Some((window.as_str(), *used)) } else { None })
        .collect();
    assert_eq!(windows, [("five_hour", 0.12), ("seven_day", 0.3)]);
    let plan = events.iter().find_map(|e| if let EngineEvent::Signals(s) = e { s.billing } else { None });
    assert_eq!(plan, Some(Billing::Subscription));
    assert!(!format!("{events:?}").contains("someone@example.com"), "the email is dropped unread");

    let dir = support::DataFolder::new();
    let (engine, _rx) = start(&dir, Vendor::Codex, fake(vec![]).spawn);
    engine.note_account_events(Vendor::Codex, events);
    let codex = engine.ledger().codex;
    assert_eq!((codex.plan.as_deref(), codex.billing), (Some("plus"), Billing::Subscription));
    assert_eq!(codex.readings.len(), 2);
}

#[tokio::test]
async fn a_cli_that_never_answers_gives_no_limits() {
    let f = fake(vec![]);
    let events = read_codex_limits("codex", ".".as_ref(), false, f.spawn.clone(), Duration::from_millis(50)).await;
    assert!(events.is_empty());
}

#[tokio::test]
async fn an_account_update_with_no_billing_clears_an_earlier_subscription_verdict() {
    let dir = support::DataFolder::new();
    let (engine, _rx) = start(&dir, Vendor::Codex, fake(fixture("codex", "chat")).spawn);
    let mut state = faber_engine::codex::CodexTurnState::default();
    for mode in [json!("chatgpt"), serde_json::Value::Null] {
        let events =
            faber_engine::codex::parse_codex_notification(&json!({"method":"account/updated","params":{"authMode":mode}}), &mut state);
        engine.note_account_events(Vendor::Codex, events);
        assert_eq!(engine.ledger().codex.billing, if mode.is_null() { Billing::Unknown } else { Billing::Subscription });
    }
}

#[test]
fn incomplete_window_payloads_do_not_fabricate_an_empty_quota() {
    let claude = faber_engine::claude::parse_claude_message(
        &json!({"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"five_hour":{"resetsAt":1791627000}}}}),
    );
    let codex = faber_engine::codex::parse_codex_notification(
        &json!({"method":"account/rateLimits/updated","params":{"rateLimits":{"primary":{"windowDurationMins":300,"resetsAt":1791627000}}}}),
        &mut faber_engine::codex::CodexTurnState::default(),
    );
    for events in [claude, codex] {
        assert!(!events.iter().any(|e| matches!(e, EngineEvent::Quota { .. })));
    }
}

#[tokio::test]
async fn a_limits_error_keeps_the_successful_account_verdict() {
    let entries = vec![
        Entry { input: true, msg: json!({"id":1,"method":"initialize"}) },
        Entry { input: false, msg: json!({"id":1,"result":{}}) },
        Entry { input: true, msg: json!({"method":"initialized"}) },
        Entry { input: true, msg: json!({"id":2,"method":"account/rateLimits/read"}) },
        Entry { input: true, msg: json!({"id":3,"method":"account/read"}) },
        Entry { input: false, msg: json!({"id":2,"error":{"code":-1,"message":"unavailable"}}) },
        Entry { input: false, msg: json!({"id":3,"result":{"account":{"type":"chatgpt","planType":"pro"}}}) },
    ];
    let f = fake(entries);
    let dir = support::DataFolder::new();
    let events = read_codex_limits("codex", dir.path(), false, f.spawn, Duration::from_secs(1)).await;
    assert!(events.iter().any(|e| matches!(e, EngineEvent::Signals(s) if s.billing == Some(Billing::Subscription))));
    assert!(!events.iter().any(|e| matches!(e, EngineEvent::Quota { .. })));
}

#[tokio::test]
async fn a_successful_limits_reply_survives_an_account_error_or_timeout() {
    for timeout in [false, true] {
        let mut entries = vec![
            Entry { input: true, msg: json!({"id":1,"method":"initialize"}) },
            Entry { input: false, msg: json!({"id":1,"result":{}}) },
            Entry { input: true, msg: json!({"method":"initialized"}) },
            Entry { input: true, msg: json!({"id":2,"method":"account/rateLimits/read"}) },
            Entry { input: true, msg: json!({"id":3,"method":"account/read"}) },
            Entry {
                input: false,
                msg: json!({"id":2,"result":{"rateLimits":{"primary":{"usedPercent":30,"windowDurationMins":300,"resetsAt":1791627000}}}}),
            },
        ];
        if !timeout {
            entries.push(Entry { input: false, msg: json!({"id":3,"error":{"code":-1}}) });
        }
        let f = fake(entries);
        let events = read_codex_limits("codex", ".".as_ref(), false, f.spawn, Duration::from_millis(100)).await;
        assert!(events.iter().any(|e| matches!(e, EngineEvent::Quota { used, .. } if *used == 0.3)));
        assert!(!events.iter().any(|e| matches!(e, EngineEvent::Signals(s) if s.billing.is_some())));
    }
}

#[test]
fn a_rejection_with_an_unknown_scope_blocks_the_vendor() {
    let s = faber_engine::signals::claude_signals(&json!({"rate_limit_info":{"status":"rejected","resetsAt":1791627000}}));
    assert_eq!(s.reach, Some(faber_engine::budget::Reach::Out(Some(1791627000.0))));
    let family = faber_engine::signals::claude_signals(&json!({"rate_limit_info":{"status":"rejected","rateLimitType":"seven_day_opus"}}));
    assert_eq!(family.reach, None);
}

/// The CLIs an engine started, by name.
type Bins = Arc<std::sync::Mutex<Vec<String>>>;
type Pipes = Arc<std::sync::Mutex<Vec<support::Pipe>>>;

/// An engine with these AIs connected on known subscriptions, and `out` of them out of quota for two hours.
fn connected(dir: &support::DataFolder, vendors: &[Vendor], out: &[Vendor]) -> (Engine, Bins, Pipes) {
    let (inner, made) = support::pipes();
    let bins = Bins::default();
    let seen = bins.clone();
    let (engine, _rx) = start(
        dir,
        Vendor::Claude,
        Arc::new(move |bin, args, cwd| {
            seen.lock().unwrap().push(bin.to_string());
            inner(bin, args, cwd)
        }),
    );
    engine.replace_clis(vendors.iter().map(|v| (*v, Cli { command: v.name().into(), prefix: vec![] })).collect());
    engine.set_codex_models(vec!["gpt-6.1-sol".into(), "gpt-6-luna".into()], Some("gpt-6.1-sol".into()));
    for vendor in vendors {
        if *vendor == Vendor::Gemini {
            engine.note_antigravity_account(
                AccountStatus::SignedIn,
                Some(antigravity_plan(&json!({"_meta":{"antigravity":{"tier":{"name":"Google AI Pro","id":"g1-pro-tier"}}}}))),
            );
        } else {
            let plan = Signals { billing: Some(Billing::Subscription), paid_fallback: Some(false), ..Signals::default() };
            engine.note_account_events(*vendor, vec![EngineEvent::Signals(plan)]);
        }
    }
    for vendor in out {
        if *vendor == Vendor::Gemini {
            engine.note_antigravity_out(Some(WHEN + 7200.0));
        } else {
            engine
                .note_account_events(*vendor, vec![EngineEvent::Quota { window: "five_hour".into(), used: 1.0, resets_at: WHEN + 7200.0 }]);
        }
    }
    (engine, bins, made)
}

fn last(engine: &Engine, id: &str) -> Message {
    engine.open(id).unwrap().messages.last().unwrap().clone()
}

async fn until_out(engine: &Engine, id: &str) -> Message {
    support::until("the reply never said its AI is out", || last(engine, id).error.as_deref() == Some("error.quotaOut")).await;
    last(engine, id)
}

fn picture() -> Vec<Image> {
    vec![Image { media_type: "image/png".into(), base64: "aW1hZ2U=".into() }]
}

/// A saved Chat conversation Claude answered last.
fn saved_chat(dir: &support::DataFolder, early: Message) -> String {
    dir.initialize_chat();
    let mut saved: Conversation = serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
    saved.working_folder = None;
    let mut newest = Message::new("newest".into(), Role::Assistant, "The newest decision.".into(), 2);
    newest.status = Some(Status::Done);
    newest.vendor = Some(Vendor::Claude);
    newest.model = Some("claude-sonnet-5-6".into());
    newest.effort = Some("medium".into());
    newest.reason = Some("reason.route.chat.medium".into());
    saved.messages = vec![early, newest].into();
    faber_engine::store::Store::new(dir.path()).save_checked(&saved).unwrap();
    saved.id
}

/// The parts of the message that reached Antigravity: its own session answers whatever it is asked until then.
async fn antigravity_was_told(pipes: &Pipes) -> serde_json::Value {
    let mut agy = support::next_pipe(pipes).await;
    for answered in 0..20 {
        support::until("Antigravity was never asked", || agy.lines.lock().unwrap().len() > answered).await;
        let request = agy.lines.lock().unwrap()[answered].clone();
        if request["method"] == "session/prompt" {
            return request["params"]["prompt"].clone();
        }
        let result = if request["method"] == "session/new" { json!({"sessionId":"moved"}) } else { json!({"protocolVersion":1}) };
        agy.say(json!({"jsonrpc":"2.0","id":request["id"],"result":result})).await;
    }
    panic!("the message never reached Antigravity");
}

fn has_the_picture(told: &serde_json::Value) -> bool {
    told.as_array().unwrap().iter().any(|part| part["type"] == "image" && part["data"] == "aW1hZ2U=")
}

#[tokio::test]
async fn an_ai_out_of_quota_hands_the_turn_to_any_other_ai_with_room() {
    use Vendor::{Claude, Codex, Gemini};
    for (vendors, out, to) in [
        (&[Claude, Codex][..], &[Claude][..], Codex),
        (&[Claude, Gemini], &[Claude], Gemini),
        (&[Codex, Gemini], &[Codex], Gemini),
        (&[Codex, Gemini], &[Gemini], Codex),
        (&[Claude, Gemini], &[Gemini], Claude),
        (&[Claude, Codex, Gemini], &[Claude, Codex], Gemini),
        (&[Claude, Codex, Gemini], &[Codex, Claude], Gemini),
        (&[Claude, Codex, Gemini], &[Gemini, Claude], Codex),
    ] {
        let dir = support::DataFolder::new();
        let (engine, bins, _pipes) = connected(&dir, vendors, out);
        let mut request = ask(out[0].name());
        request.choice.model = None;
        let id = engine.send(request).unwrap();
        let blocked = until_out(&engine, &id).await;
        engine.move_turn(&id, &blocked.id).unwrap();
        let moved = last(&engine, &id);
        assert_eq!(moved.vendor, Some(to), "{vendors:?} with {out:?} out: {:?}", moved.reason);
        assert_eq!((moved.moved_from, moved.reason.as_deref()), (Some(out[0]), Some("reason.moved.full")));
        support::until("the other AI was never started", || bins.lock().unwrap().iter().any(|b| b == to.name())).await;
        assert!(bins.lock().unwrap().iter().all(|b| b == to.name()), "{:?}", bins.lock().unwrap());
        engine.shutdown();
    }
}

/// The picture is half of "fix this": the AI that takes over gets it, whether Auto moved the turn or the person did.
#[tokio::test]
async fn the_picture_sent_with_a_message_moves_with_it() {
    for by_hand in [false, true] {
        let dir = support::DataFolder::new();
        let early = Message::new("early".into(), Role::User, "Hello".into(), 1);
        let id = saved_chat(&dir, early);
        let (engine, _bins, pipes) = connected(&dir, &[Vendor::Claude, Vendor::Gemini], &[Vendor::Claude]);
        let choice = if by_hand { "claude" } else { "auto" };
        engine.send(SendRequest { conversation_id: Some(id.clone()), images: picture(), ..ask(choice) }).unwrap();
        if by_hand {
            let blocked = until_out(&engine, &id).await;
            engine.move_turn(&id, &blocked.id).unwrap();
        }
        support::until("the turn never moved", || last(&engine, &id).reason.as_deref() == Some("reason.moved.full")).await;
        let told = antigravity_was_told(&pipes).await;
        assert!(has_the_picture(&told), "by hand: {by_hand}: {told}");
        engine.shutdown();
    }
}

#[tokio::test]
async fn a_long_conversation_with_no_ai_to_summarise_it_moves_with_its_newest_messages() {
    let dir = support::DataFolder::new();
    let mut early = Message::new("early".into(), Role::User, format!("The first wish. {}", "x".repeat(30_000)), 1);
    early.images = Some(picture());
    let id = saved_chat(&dir, early);
    let (engine, _bins, pipes) = connected(&dir, &[Vendor::Claude, Vendor::Gemini], &[Vendor::Claude]);
    engine.send(SendRequest { conversation_id: Some(id.clone()), images: picture(), ..ask("claude") }).unwrap();
    let blocked = until_out(&engine, &id).await;
    engine.move_turn(&id, &blocked.id).unwrap();
    let moved = last(&engine, &id);
    assert_eq!((moved.vendor, moved.reason.as_deref()), (Some(Vendor::Gemini), Some("reason.moved.recent")), "{:?}", moved.error);
    let told = antigravity_was_told(&pipes).await;
    assert!(has_the_picture(&told), "the message's own picture was dropped");
    let prompt = told[0]["text"].as_str().unwrap();
    assert!(prompt.contains("The first wish.") && prompt.contains("The newest decision.") && prompt.contains(SKY), "{}", prompt.len());
    assert!(prompt.contains("[1 image(s) sent here are not included]"), "an earlier picture is at least mentioned");
    assert!(prompt.chars().count() < 30_000, "bounded: {}", prompt.chars().count());
    engine.shutdown();
}

/// Antigravity lacks some access levels and does not start over files it would run by itself, and only Claude starts over a
/// skills folder deeper than Faber can look: room there is no way out.
#[tokio::test]
async fn work_waits_when_the_only_ai_with_room_cannot_run_it() {
    let deep = ".agents/skills/foreign/1/2/3/4/5/6/7/8/notes.md";
    for (other, level, file) in [
        (Vendor::Gemini, Permissions::Auto, None),
        (Vendor::Gemini, Permissions::FullAccess, Some(".agents/hooks.json")),
        (Vendor::Gemini, Permissions::FullAccess, Some(deep)),
        (Vendor::Codex, Permissions::FullAccess, Some(deep)),
    ] {
        let (dir, folder) = (support::DataFolder::new(), support::work_folder());
        if let Some(file) = file.map(|file| folder.path().join(file)) {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "{}").unwrap();
        }
        let (engine, bins, _pipes) = connected(&dir, &[Vendor::Claude, other], &[Vendor::Claude]);
        let project = engine.add_project(&folder.path().to_string_lossy()).unwrap();
        let id = engine.send(SendRequest { area: Area::Project, project_id: Some(project.id), ..ask("claude") }).unwrap();
        let blocked = until_out(&engine, &id).await;
        engine.set_access(&id, level).unwrap();
        engine.move_turn(&id, &blocked.id).unwrap();
        let waiting = last(&engine, &id);
        assert_eq!(
            (waiting.reason.as_deref(), waiting.wait_until),
            (Some("reason.waiting"), Some(WHEN + 7200.0)),
            "{other:?} {file:?} {:?}",
            waiting.error
        );
        assert!(bins.lock().unwrap().is_empty(), "{:?}", bins.lock().unwrap());
        engine.interrupt(&id);
        // Keep going waits for the reset too, instead of failing over and over on an AI that refuses the work.
        engine.keep_going(&id, true).unwrap();
        let kept = engine.open(&id).unwrap().keep_going.unwrap();
        assert!(kept.wait_until.is_some() && kept.waiting.is_none(), "{other:?} {file:?} {kept:?}");
        engine.shutdown();
    }
}

/// The conversation's own level decides, not the default one: at Ask it moves even where new conversations start in Auto.
#[tokio::test]
async fn the_move_follows_the_conversations_own_access() {
    let dir = support::DataFolder::new();
    let (engine, _bins, _pipes) = connected(&dir, &[Vendor::Claude, Vendor::Gemini], &[Vendor::Claude]);
    engine.save_settings(Settings { permissions: Some(Permissions::Auto), ..Settings::default() }).unwrap();
    let id = engine.send(ask("claude")).unwrap();
    let blocked = until_out(&engine, &id).await;
    engine.set_access(&id, Permissions::Ask).unwrap();
    engine.move_turn(&id, &blocked.id).unwrap();
    assert_eq!(last(&engine, &id).vendor, Some(Vendor::Gemini));
    engine.shutdown();
}
