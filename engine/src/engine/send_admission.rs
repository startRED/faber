//! A send is admitted only after its user intent is on disk; these sessions never spawn a process.
use super::answer::tests::{engine, seed, stub};
use super::*;
use crate::events::SessionCommand;

fn request(id: Option<&str>, text: &str) -> SendRequest {
    SendRequest {
        conversation_id: id.map(str::to_owned),
        area: Area::Chat,
        project_id: None,
        text: text.into(),
        images: vec![],
        files: vec![],
        choice: Choice { vendor: "claude".into(), model: None, effort: None },
    }
}

fn available(core: &mut Core) {
    core.opts.clis.insert(Vendor::Claude, Cli { command: "unused".into(), prefix: vec![] });
}

#[tokio::test]
async fn send_admission_idle_failure_restores_existing_turn_and_can_retry_once() {
    let dir = crate::workspace::TestRoot::new();
    let (app, events) = engine(&dir);
    let id = seed(&app, Session::from_fn(|_| {}), &[("old", &[])]);
    app.with(|c| {
        available(c);
        c.live.remove(&id);
        let reply = c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap();
        reply.status = Some(Status::Done);
        reply.vendor = Some(Vendor::Codex);
        reply.permissions = Some(vec![Permission {
            request_id: "plan".into(),
            tool: "ExitPlanMode".into(),
            input: serde_json::json!({}),
            asked_at: None,
            epoch: None,
        }]);
        c.save(&id);
    });
    let before = app.open(&id).unwrap();
    let saved_before = Store::new(dir.path()).get(&id).unwrap();
    let blocker = dir.path().join("conversations").join(format!("{id}.json.tmp"));
    std::fs::create_dir(&blocker).unwrap();
    let result = app.with(|c| c.send(request(Some(&id), "try again"), None));
    assert_eq!(result, Err("error.chat.saveFailed".into()));
    let rejected = app.open(&id).unwrap();
    assert_eq!(rejected.messages, before.messages);
    assert_eq!(rejected.choice, before.choice);
    assert_eq!(rejected.updated_at, before.updated_at);
    assert_eq!(Store::new(dir.path()).get(&id).unwrap().messages, saved_before.messages);
    assert!(events.lock().unwrap().iter().any(|e| matches!(e, AppEvent::SaveFailed { .. })));
    app.with(|c| assert!(!c.transfers.contains_key(&id)));
    std::fs::remove_dir(&blocker).unwrap();
    // A retained idle session observes dispatch only after the retried intent has reached disk.
    let observed = Arc::new(Mutex::new(0));
    let output = observed.clone();
    let root = dir.path().to_path_buf();
    let key = id.clone();
    let live_id = seed(
        &app,
        Session::from_fn(move |cmd| {
            if matches!(cmd, SessionCommand::Send(_)) {
                let saved = Store::new(&root).get(&key).unwrap();
                assert_eq!(saved.messages.iter().filter(|m| m.text == "try again").count(), 1);
                *output.lock().unwrap() += 1;
            }
        }),
        &[],
    );
    app.with(|c| {
        let mut live = c.live.remove(&live_id).unwrap();
        live.model = Some(crate::router::default_model(Vendor::Claude, None, &[]));
        live.cli = c.opts.clis[&Vendor::Claude].clone();
        live.cwd = c.cwd_of(&c.convs[&id]).unwrap();
        let settings = c.store.settings();
        live.permissions = settings.permissions();
        live.runs = live.permissions.for_claude(c.claude_flags_for(&live.cli));
        live.tuning = settings.tuning();
        live.served = true;
        c.live.insert(id.clone(), live);
        assert_eq!(c.send(request(Some(&id), "try again"), None), Ok(id.clone()));
        assert_eq!(c.convs[&id].messages.iter().filter(|m| m.text == "try again").count(), 1);
    });
    assert_eq!(*observed.lock().unwrap(), 1);
    let events = events.lock().unwrap();
    let mut turn = events.iter().filter_map(|event| match event {
        AppEvent::Message { conversation_id, message } if conversation_id == &id => Some(message),
        _ => None,
    });
    assert!(turn.any(|message| message.role == Role::User && message.text == "try again"));
    assert!(turn.any(|message| message.opening_session));
    drop(events);
    app.shutdown();
}

#[tokio::test]
async fn send_admission_first_message_failure_keeps_the_same_empty_draft_for_retry() {
    for draft in [false, true] {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = engine(&dir);
        let prior = app.with(|c| {
            available(c);
            draft.then(|| {
                let id = c.blank(Area::Chat, None);
                c.draft = Some(id.clone());
                id
            })
        });
        let conversations = dir.path().join("conversations");
        std::fs::remove_dir_all(&conversations).unwrap();
        std::fs::write(&conversations, "block new records").unwrap();
        app.with(|c| {
            assert_eq!(c.send(request(None, "first"), None), Err("error.chat.saveFailed".into()));
            let id = c.draft.as_ref().expect("retry keeps this empty draft");
            if let Some(prior) = &prior {
                assert_eq!(id, prior);
            }
            assert!(c.convs[id].messages.is_empty());
            assert!(c.transfers.is_empty());
            assert_eq!(c.send(request(None, "first"), None), Err("error.chat.saveFailed".into()));
            assert_eq!(c.convs.len(), 1);
        });
        std::fs::remove_file(&conversations).unwrap();
        std::fs::create_dir(&conversations).unwrap();
        app.shutdown();
    }
}

#[tokio::test]
async fn send_admission_queue_failure_sends_nothing_and_retry_is_saved_before_steering() {
    for stopped in [false, true] {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = engine(&dir);
        let observed = Arc::new(Mutex::new(Vec::new()));
        let output = observed.clone();
        let root = dir.path().to_path_buf();
        let id = seed(
            &app,
            Session::from_fn(move |cmd| {
                if let SessionCommand::Steer { turn, tag } = cmd {
                    let saved = Store::new(&root)
                        .list()
                        .into_iter()
                        .filter_map(|c| Store::new(&root).get(&c.id))
                        .find(|c| c.queued.iter().any(|q| q.id == tag))
                        .expect("steering is saved first");
                    assert_eq!(saved.queued.iter().filter(|q| q.text == turn.text).count(), 1);
                    output.lock().unwrap().push(tag);
                }
            }),
            &[("running", &[])],
        );
        app.with(|c| {
            available(c);
            c.convs.get_mut(&id).unwrap().stopped = stopped;
            c.save(&id);
        });
        let before = app.open(&id).unwrap();
        let blocker = dir.path().join("conversations").join(format!("{id}.json.tmp"));
        std::fs::create_dir(&blocker).unwrap();
        app.with(|c| assert_eq!(c.send(request(Some(&id), "queued"), None), Err("error.chat.saveFailed".into())));
        let rejected = app.open(&id).unwrap();
        assert!(rejected.queued.is_empty());
        assert_eq!(rejected.send_after_stop, before.send_after_stop);
        assert_eq!(rejected.updated_at, before.updated_at);
        assert!(observed.lock().unwrap().is_empty());
        std::fs::remove_dir(&blocker).unwrap();
        app.with(|c| {
            assert_eq!(c.send(request(Some(&id), "queued"), None), Ok(id.clone()));
            assert!(observed.lock().unwrap().is_empty(), "the message stays editable until the step ends");
            c.hand_over_at_step(&id);
        });
        let saved = Store::new(dir.path()).get(&id).unwrap();
        assert_eq!(saved.queued.len(), 1);
        assert_eq!(observed.lock().unwrap().len(), usize::from(!stopped));
        if stopped {
            assert_eq!(app.open(&id).unwrap().send_after_stop.as_deref(), Some(saved.queued[0].id.as_str()));
        }
        app.shutdown();
    }
}

async fn edited_queue_waits_for_durable_save(mode: &str) {
    let dir = crate::workspace::TestRoot::new();
    let (app, _) = engine(&dir);
    let commands = Arc::new(Mutex::new(Vec::new()));
    let output = commands.clone();
    let root = dir.path().to_path_buf();
    let id = seed(
        &app,
        Session::from_fn(move |cmd| match cmd {
            SessionCommand::Send(turn) | SessionCommand::Steer { turn, .. } => {
                let store = Store::new(&root);
                assert!(
                    store
                        .list()
                        .iter()
                        .filter_map(|c| store.get(&c.id))
                        .any(|c| c.messages.iter().any(|m| m.text == "edited words") || c.queued.iter().any(|q| q.text == "edited words")),
                    "edited intent is saved before native input"
                );
                output.lock().unwrap().push(turn.text);
            }
            _ => {}
        }),
        &[("old", &[])],
    );
    app.with(|c| {
        available(c);
        if mode != "steer" && mode != "step" {
            let cwd = c.cwd_of(&c.convs[&id]).unwrap();
            let settings = c.store.settings();
            let cli = c.opts.clis[&Vendor::Claude].clone();
            let runs = settings.permissions().for_claude(c.claude_flags_for(&cli));
            let live = c.live.get_mut(&id).unwrap();
            live.turn = None;
            live.model = Some(crate::router::default_model(Vendor::Claude, None, &[]));
            live.cli = cli;
            live.cwd = cwd;
            live.permissions = settings.permissions();
            live.runs = runs;
            live.tuning = settings.tuning();
            live.served = true;
            c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().status = Some(Status::Done);
        }
        let item = QueuedTurn {
            id: "queued".into(),
            text: "saved words".into(),
            images: None,
            attachments: None,
            choice: request(None, "").choice,
            at: 1,
            sending: false,
            held: false,
            after: false,
            wake: None,
        };
        c.convs.get_mut(&id).unwrap().queued.push(item);
        c.save(&id);
    });
    let before = app.open(&id).unwrap();
    let blocker = dir.path().join("conversations").join(format!("{id}.json.tmp"));
    std::fs::create_dir(&blocker).unwrap();
    app.with(|c| {
        c.edit_queued(&id, "queued", "edited words").unwrap();
        if mode == "step" {
            c.hand_over_at_step(&id);
        } else if mode == "drain" {
            c.drain(&id);
        } else {
            assert_eq!(c.send_queued(&id, "queued"), Err("error.chat.saveFailed".into()));
        }
    });
    let rejected = app.open(&id).unwrap();
    assert_eq!(rejected.messages, before.messages, "no new turn is admitted");
    assert_eq!(rejected.queued.len(), 1, "the queued intent stays in memory");
    assert_eq!(rejected.queued[0].text, "edited words", "the rejected write never discards the edit");
    assert!(!rejected.queued[0].sending);
    assert!(commands.lock().unwrap().is_empty(), "nothing reaches the CLI");
    assert_eq!(Store::new(dir.path()).get(&id).unwrap().queued[0].text, "saved words");
    std::fs::remove_dir(&blocker).unwrap();
    app.with(|c| {
        if mode == "step" {
            c.hand_over_at_step(&id);
        } else if mode == "drain" {
            c.drain(&id);
        } else {
            c.send_queued(&id, "queued").unwrap();
        }
    });
    assert_eq!(commands.lock().unwrap().len(), 1, "the successful retry reaches the CLI once");
    let saved = Store::new(dir.path()).get(&id).unwrap();
    if mode == "steer" || mode == "step" {
        assert_eq!(saved.queued[0].text, "edited words");
    } else {
        assert_eq!(saved.messages.iter().filter(|m| m.text == "edited words").count(), 1);
        assert!(saved.queued.is_empty());
    }
    app.shutdown();
}

#[tokio::test]
async fn send_admission_drain_does_not_dispatch_an_unsaved_queue_edit() {
    edited_queue_waits_for_durable_save("drain").await;
}

#[tokio::test]
async fn send_admission_send_now_does_not_dispatch_an_unsaved_queue_edit() {
    edited_queue_waits_for_durable_save("send").await;
}

#[tokio::test]
async fn send_admission_send_now_does_not_steer_an_unsaved_queue_edit() {
    edited_queue_waits_for_durable_save("steer").await;
}

async fn rejected_archived_send_keeps_its_archive(active: bool) {
    let dir = crate::workspace::TestRoot::new();
    let (app, events) = engine(&dir);
    let id = seed(&app, Session::from_fn(|_| {}), &[("old", &[])]);
    app.with(|c| {
        available(c);
        if !active {
            c.live.remove(&id);
        }
        let conv = c.convs.get_mut(&id).unwrap();
        conv.archived_at = Some(10);
        conv.updated_at = 20;
        let reply = conv.messages.last_mut().unwrap();
        if !active {
            reply.status = Some(Status::Done);
        }
        reply.follow = Some(
            serde_json::from_value(serde_json::json!({
                "repo": "example/project", "number": 1, "url": "https://example.invalid/work/1", "state": "merged", "since": 1
            }))
            .unwrap(),
        );
        c.save(&id);
    });
    let before = app.open(&id).unwrap();
    events.lock().unwrap().clear();
    let blocker = dir.path().join("conversations").join(format!("{id}.json.tmp"));
    std::fs::create_dir(&blocker).unwrap();
    app.with(|c| assert_eq!(c.send(request(Some(&id), "keep archived on refusal"), None), Err("error.chat.saveFailed".into())));
    let rejected = app.open(&id).unwrap();
    assert_eq!(rejected.archived_at, before.archived_at);
    assert_eq!(rejected.updated_at, before.updated_at);
    assert_eq!(rejected.messages, before.messages, "a refused send does not keep the archived follow card");
    assert!(rejected.queued.is_empty());
    assert!(!events.lock().unwrap().iter().any(|e| matches!(e, AppEvent::List)), "no list change is announced before acceptance");
    std::fs::remove_dir(&blocker).unwrap();
    app.shutdown();
}

#[tokio::test]
async fn send_admission_archived_idle_refusal_preserves_archive_and_follow() {
    rejected_archived_send_keeps_its_archive(false).await;
}

#[tokio::test]
async fn send_admission_archived_queue_refusal_preserves_archive_and_follow() {
    rejected_archived_send_keeps_its_archive(true).await;
}

#[tokio::test]
async fn send_admission_rejected_queue_keeps_its_draft_route_count() {
    let dir = crate::workspace::TestRoot::new();
    let (app, _) = engine(&dir);
    let id = seed(&app, Session::from_fn(|_| {}), &[("old", &[])]);
    app.with(|c| {
        available(c);
        c.draft_routes.insert(id.clone(), 2);
        c.save(&id);
    });
    let blocker = dir.path().join("conversations").join(format!("{id}.json.tmp"));
    std::fs::create_dir(&blocker).unwrap();
    app.with(|c| {
        assert_eq!(c.send(request(Some(&id), "rejected queue"), None), Err("error.chat.saveFailed".into()));
        assert_eq!(c.draft_routes.get(&id), Some(&2));
    });
    std::fs::remove_dir(&blocker).unwrap();
    app.with(|c| {
        assert_eq!(c.send(request(Some(&id), "accepted queue"), None), Ok(id.clone()));
        assert!(!c.draft_routes.contains_key(&id));
    });
    app.shutdown();
}

#[tokio::test]
async fn send_admission_research_refusal_does_not_change_mode_grants_or_other_sessions() {
    let dir = crate::workspace::TestRoot::new();
    let (app, _) = engine(&dir);
    let commands = Arc::new(Mutex::new(0));
    let output = commands.clone();
    let other = seed(
        &app,
        Session::from_fn(move |cmd| {
            if matches!(cmd, SessionCommand::Interrupt | SessionCommand::Close | SessionCommand::Send(_)) {
                *output.lock().unwrap() += 1;
            }
        }),
        &[("other", &[])],
    );
    let id = app.with(|c| {
        available(c);
        c.store.save_settings(&Settings { permissions: Some(Permissions::FullAccess), ..Settings::default() }).unwrap();
        c.convs.get_mut(&other).unwrap().allow_always = Some(vec!["Read".into()]);
        c.save(&other);
        let id = c.blank(Area::Chat, None);
        c.save(&id);
        id
    });
    let blocker = dir.path().join("conversations").join(format!("{id}.json.tmp"));
    std::fs::create_dir(&blocker).unwrap();
    app.with(|c| {
        assert_eq!(c.send(request(Some(&id), "/research compare the choices"), None), Err("error.chat.saveFailed".into()));
        assert_eq!(c.store.settings().permissions(), Permissions::FullAccess);
        assert!(c.live.contains_key(&other));
        assert_eq!(c.convs[&other].allow_always.as_deref(), Some(["Read".to_string()].as_slice()));
        assert!(c.convs[&id].messages.is_empty());
    });
    assert_eq!(*commands.lock().unwrap(), 0, "a refused research request leaves the other AI working");
    std::fs::remove_dir(&blocker).unwrap();
    app.shutdown();
}

/// Board F08: research moves only its own conversation to Plan, in the same write as the message that asks for it, so no
/// later write can fail between them; the default for new conversations does not move.
#[tokio::test]
async fn send_admission_research_plans_its_conversation_in_the_same_write_as_its_message() {
    let dir = crate::workspace::TestRoot::new();
    let (app, _) = engine(&dir);
    let id = app.with(|c| {
        available(c);
        c.opts.spawn = Arc::new(|_, _, _| Err(std::io::Error::other("no process in this test")));
        let id = c.blank(Area::Chat, None);
        c.convs.get_mut(&id).unwrap().allow_always = Some(vec!["Read".into()]);
        c.save(&id);
        id
    });
    let blocker = dir.path().join("settings.json.tmp");
    std::fs::create_dir(&blocker).unwrap();
    app.with(|c| {
        assert_eq!(c.send(request(Some(&id), "/research compare the choices"), None), Ok(id.clone()));
        let access = c.convs[&id].access.clone().unwrap();
        assert_eq!((access.level, access.before_plan), (Permissions::Plan, Some(Permissions::FullAccess)));
        assert_eq!(c.convs[&id].allow_always, None, "Plan is stricter: the grants go in the same write");
        assert_eq!(c.store.settings().permissions(), Permissions::FullAccess, "the default does not move");
    });
    let saved = Store::new(dir.path()).get(&id).unwrap();
    assert_eq!(saved.messages.iter().filter(|m| m.role == Role::User).count(), 1);
    assert_eq!(saved.access.map(|a| a.level), Some(Permissions::Plan));
    assert_eq!(saved.allow_always, None);
    std::fs::remove_dir(&blocker).unwrap();
    app.shutdown();
}

/// A queued research request whose check fails after its message is durable halts Keep going without a retry and keeps the
/// person's queue.
#[tokio::test(start_paused = true)]
async fn send_admission_queued_research_failure_halts_keep_going_without_retrying_or_dropping_human_queue() {
    research_failure_halts_keep_going().await;
}

async fn research_failure_halts_keep_going() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let dir = crate::workspace::TestRoot::new();
    let (app, _) = engine(&dir);
    let attempts = Arc::new(AtomicUsize::new(0));
    let attempted = attempts.clone();
    let id = app.with(|c| {
        available(c);
        c.opts.spawn = Arc::new(move |_, _, _| {
            attempted.fetch_add(1, Ordering::SeqCst);
            Err(std::io::Error::other("no process in this test"))
        });
        let id = c.blank(Area::Chat, None);
        let conv = c.convs.get_mut(&id).unwrap();
        conv.keep_going = Some(KeepGoing::default());
        conv.queued.push(QueuedTurn {
            id: "human-waiting".into(),
            text: "next human request".into(),
            images: None,
            attachments: None,
            choice: request(None, "").choice,
            at: 1,
            sending: false,
            held: false,
            after: false,
            wake: None,
        });
        let mut research = conv.queued[0].clone();
        research.id = "research-waiting".into();
        research.text = "/research compare the choices".into();
        conv.queued.insert(0, research);
        c.save(&id);
        id
    });
    app.with(|c| {
        c.save_settings(Settings { web_search: Some(crate::model::WebSearch::Off), ..Settings::default() }).unwrap();
        let _ = c.send_queued(&id, "research-waiting");
        let conv = &c.convs[&id];
        assert!(conv.keep_going.is_none(), "the mode failure schedules no continuation");
        assert_eq!(conv.queued.len(), 1);
        assert_eq!(conv.queued[0].id, "human-waiting");
        let reply = conv.messages.last().unwrap();
        assert_eq!(reply.status, Some(Status::Error));
        assert_eq!(reply.error.as_deref(), Some("error.research.searchOff"));
        assert_eq!(reply.halt.as_deref(), Some("reason.keepGoing.failed"));
    });
    tokio::time::advance(Duration::from_secs(3600)).await;
    tokio::task::yield_now().await;
    assert_eq!(attempts.load(Ordering::SeqCst), 0, "no delayed retry starts a CLI");
    let saved = Store::new(dir.path()).get(&id).unwrap();
    assert!(saved.keep_going.is_none());
    assert_eq!(saved.queued[0].id, "human-waiting");
    assert_eq!(saved.messages.iter().filter(|m| m.role == Role::User).count(), 1);
    assert_eq!(saved.messages.last().unwrap().error.as_deref(), Some("error.research.searchOff"));
    app.shutdown();
}

#[tokio::test]
async fn send_admission_step_end_does_not_steer_an_unsaved_queue_edit() {
    edited_queue_waits_for_durable_save("step").await;
}

#[tokio::test]
async fn only_a_send_from_the_screen_closes_the_persons_temporary_chat() {
    let dir = crate::workspace::TestRoot::new();
    let (app, _) = engine(&dir);
    let (other, third) = app.with(|c| (c.blank(Area::Chat, None), c.blank(Area::Chat, None)));
    let temporary = app.start_temporary_chat().unwrap();
    app.with(|c| {
        available(c);
        // An agent's send (a sibling, the `faber` tool) never closes the chat the person has open; whether it starts is not the point.
        let _ = c.send_task(request(Some(&other), "from an agent"), None, None, false);
        assert!(c.convs.get(&temporary).is_some_and(|t| t.temporary), "an agent's send closed the temporary chat");
        let _ = c.send(request(Some(&third), "from the person"), None);
        assert!(!c.convs.contains_key(&temporary), "the person's own send keeps one temporary chat at most");
    });
    app.shutdown();
}

#[tokio::test]
async fn send_admission_session_opening_ends_after_failure_or_stop() {
    let dir = crate::workspace::TestRoot::new();
    let (app, events) = engine(&dir);
    for stop in [false, true] {
        let id = seed(&app, Session::from_fn(|_| {}), &[("opening", &[])]);
        app.with(|core| {
            core.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().opening_session = true;
            if stop {
                core.interrupt(&id, true);
            } else {
                core.fail_reply(&id, "opening", "error.conversationGone".into());
            }
            assert!(!core.convs[&id].messages.last().unwrap().opening_session);
        });
        assert!(events.lock().unwrap().iter().any(|event| matches!(event,
            AppEvent::Message { conversation_id, message } if conversation_id == &id && message.id == "opening" && !message.opening_session
        )));
    }
    app.shutdown();
}

#[tokio::test]
async fn a_message_told_to_wait_stays_out_of_the_running_reply_and_can_trade_places() {
    let dir = crate::workspace::TestRoot::new();
    let (engine, _) = engine(&dir);
    let id = seed(&engine, stub(vec![]).session, &[("t1", &[])]);
    engine.with(|c| {
        for name in ["first", "second"] {
            c.convs.get_mut(&id).unwrap().queued.push(QueuedTurn {
                id: name.into(),
                text: name.into(),
                images: None,
                attachments: None,
                choice: Choice { vendor: "claude".into(), model: None, effort: None },
                at: 1,
                sending: false,
                held: false,
                after: false,
                wake: None,
            });
        }
    });
    let order = || engine.with(|c| c.convs[&id].queued.iter().map(|q| (q.id.clone(), q.sending)).collect::<Vec<_>>());
    engine.move_queued(&id, "second", true).unwrap();
    assert_eq!(order(), [("second".into(), false), ("first".into(), false)]);
    engine.time_queued(&id, "second", true).unwrap();
    engine.with(|c| c.hand_over_at_step(&id));
    assert_eq!(order(), [("second".into(), false), ("first".into(), true)], "only the one not told to wait went in");
    assert_eq!(engine.time_queued(&id, "first", true), Err("error.queueChanged".into()), "it is already on its way");
    assert_eq!(engine.move_queued(&id, "first", true), Err("error.queueChanged".into()));
}

#[tokio::test]
async fn send_now_that_cannot_be_saved_keeps_the_message_told_to_wait() {
    let dir = crate::workspace::TestRoot::new();
    let (app, _) = engine(&dir);
    let id = seed(&app, Session::from_fn(|_| {}), &[("t1", &[])]);
    app.with(|c| {
        available(c);
        c.convs.get_mut(&id).unwrap().queued.push(QueuedTurn {
            id: "queued".into(),
            text: "later".into(),
            images: None,
            attachments: None,
            choice: request(None, "").choice,
            at: 1,
            sending: false,
            held: false,
            after: true,
            wake: None,
        });
        c.save(&id);
    });
    let blocker = dir.path().join("conversations").join(format!("{id}.json.tmp"));
    std::fs::create_dir(&blocker).unwrap();
    app.with(|c| {
        assert_eq!(c.send_queued(&id, "queued"), Err("error.chat.saveFailed".into()));
        assert!(c.convs[&id].queued[0].after, "the person's choice survives the failed send");
    });
    std::fs::remove_dir(&blocker).unwrap();
    app.with(|c| {
        c.send_queued(&id, "queued").unwrap();
        assert!(!c.convs[&id].queued[0].after, "sent now, it no longer waits");
    });
}
