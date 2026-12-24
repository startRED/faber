use crate::support;

use faber_engine::claude::{ClaudeFlags, ClaudeLaunch, ClaudeOptions, claude_args, parse_claude_message, start_claude};
use faber_engine::events::{Delivery, EngineEvent, UserTurn};
use faber_engine::model::{Area, Permissions};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use support::{Entry, drive, fake, fixture, next_permission, text_of};

#[test]
fn temporary_chat_cli_session_does_not_persist() {
    let ordinary = launch(Area::Chat);
    assert!(!claude_args(&ordinary).iter().any(|a| a == "--no-session-persistence"));
    let temporary = ClaudeLaunch { temporary: true, ..ordinary };
    assert!(claude_args(&temporary).iter().any(|a| a == "--no-session-persistence"));
}

#[test]
fn a_chat_gets_faber_s_own_server_in_every_mode_and_faber_s_own_requests_none() {
    // The drawing tools go to the person's own agent; `faber` (R585) joins them only when the engine holds the table.
    for mode in [Permissions::Ask, Permissions::Plan, Permissions::FullAccess] {
        let args = claude_args(&ClaudeLaunch { permissions: mode, ..launch(Area::Chat) });
        let at = args.iter().position(|a| a == "--mcp-config").unwrap_or_else(|| panic!("{mode:?}: {args:?}"));
        assert_eq!(args[at + 1], faber_engine::helper::CLAUDE_MCP_CONFIG, "{mode:?}");
        let own = claude_args(&ClaudeLaunch { permissions: mode, instructions: Some("route".into()), ..launch(Area::Chat) });
        assert!(!own.iter().any(|a| a == faber_engine::helper::CLAUDE_MCP_CONFIG), "{mode:?}: {own:?}");
    }
}

fn visible(event: &EngineEvent) -> bool {
    // The start report is about the tool, not the reply (`sentinels`).
    !matches!(
        event,
        EngineEvent::Writers { .. } | EngineEvent::Cursor { .. } | EngineEvent::WriterExit { .. } | EngineEvent::StartReport(_)
    )
}

async fn next_visible(rx: &mut tokio::sync::mpsc::UnboundedReceiver<EngineEvent>) -> Option<EngineEvent> {
    while let Some(event) = rx.recv().await {
        if visible(&event) {
            return Some(event);
        }
    }
    None
}

#[test]
fn slash_init_keeps_skills_and_safe_builtins_in_the_advertised_order() {
    let init = &fixture("claude", "slash-init")[1].msg;
    let events = parse_claude_message(init);
    let EngineEvent::Commands(commands) = &events[1] else { panic!("init advertises commands") };
    let names: Vec<_> = commands.iter().map(|c| (c.name.as_str(), c.skill)).collect();
    assert_eq!(
        names,
        [
            ("context", false),
            ("garden-plan", true),
            ("plugin:tidy", true),
            ("compact", false),
            ("security-review", false),
            ("recap", false),
            ("insights", false),
            ("init", false)
        ]
    );
    assert!(commands.iter().all(|c| c.note.is_none()));
    assert!(matches!(&events[0], EngineEvent::Started { session_id, .. } if session_id == "slash-session"));
}

/// A built-in or a plugin's command Faber has never heard of is offered; the ones that need a terminal or would change
/// what Faber controls are not.
#[test]
fn a_new_claude_command_appears_by_itself_and_the_denied_ones_do_not() {
    let mut init = fixture("claude", "slash-init")[1].msg.clone();
    init["slash_commands"] = json!(["goal", "newplugin:ship", "clear", "model", "doctor", "__internal", "usage-credits"]);
    init["terminal_slash_commands"] = json!(["doctor"]);
    init["skills"] = json!([]);
    let events = parse_claude_message(&init);
    let commands = events.iter().find_map(|e| if let EngineEvent::Commands(c) = e { Some(c) } else { None }).unwrap();
    assert_eq!(commands.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["goal", "newplugin:ship"]);
}

fn launch(area: Area) -> ClaudeLaunch {
    ClaudeLaunch {
        faber: false,
        subagents: None,
        temporary: false,
        helper: Default::default(),
        browse: false,
        conversations: false,
        leads: false,
        verify: false,
        progress: false,
        area,
        // A model with no compaction window of its own, so the tests of the newer flags still compare like with like.
        model: Some("unlisted-model".into()),
        effort: None,
        resume: None,
        user_hooks: false,
        instructions: None,
        research: None,
        user_name: None,
        group_instructions: None,
        permissions: Permissions::Ask,
        flags: Default::default(),
        // The credential tests below are about the deny rules, not the web: the web is on, as the person's settings default.
        tuning: faber_engine::model::Tuning { web: faber_engine::model::WebSearch::Live, ..Default::default() },
        tools: Default::default(),
    }
}

#[tokio::test]
async fn rewind_real_contained_edit_only_turn_keeps_an_unreported_descendant_until_os_exit() {
    use crate::codex_session::{contained_message, contained_wire, process_alive, process_exited};
    tokio::time::timeout(Duration::from_secs(60), async {
        let peer = contained_wire(1).await;
        let mut wire = contained_wire(1).await;
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let mut options = launch(Area::Project);
        options.user_hooks = true;
        let session = start_claude(
            ClaudeOptions { bin: "unused".into(), cwd: ".".into(), launch: options, spawn: wire.spawn.clone(), sandbox: None },
            Arc::new(move |event| drop(tx.send(event))),
        );
        session.send(UserTurn::text("edit with a background hook"));
        assert_eq!(contained_message(&mut wire.input).await["type"], "user");
        support::emit(
            &mut wire.output,
            json!({"type":"assistant","message":{"role":"assistant","content":[{
                "type":"tool_use","id":"edit","name":"Edit","input":{"file_path":"ordinary.txt","old_string":"old","new_string":"new"}
            }]}}),
        )
        .await;
        support::emit(&mut wire.output, json!({"type":"result","subtype":"success"})).await;
        // A wire barrier after result ensures its final writer snapshot was consumed, without a Bash/task event.
        support::emit(
            &mut wire.output,
            json!({"type":"stream_event","parent_tool_use_id":null,"event":{
                "type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"after-result barrier"}
            }}),
        )
        .await;
        let (mut done, mut blocked) = (false, false);
        loop {
            match rx.recv().await.unwrap() {
                EngineEvent::Done { .. } => done = true,
                EngineEvent::Writers { active, unknown } => {
                    if active.iter().any(|writer| writer.starts_with("process-tree")) && unknown {
                        blocked = true;
                    }
                    if done && active.is_empty() && !unknown {
                        assert!(!wire.worker_alive(0), "result cannot release an unreported OS writer");
                    }
                }
                EngineEvent::Text(text) if text == "after-result barrier" => break,
                EngineEvent::Error { message, .. } => panic!("edit-only contained turn failed: {message}"),
                _ => (),
            }
        }
        assert!(done && blocked, "a hook/session descendant blocks restore even without a named command event");
        assert!(process_alive(wire.workers[0]), "the result itself did not end the background hook");
        assert!(!wire.tree.descendants().unwrap().is_empty());
        wire.release(0);
        process_exited(wire.workers[0]).await;
        while !matches!(rx.recv().await.unwrap(), EngineEvent::Writers {active, unknown:false} if active.is_empty()) {}
        crate::codex_session::descendants_gone(&wire.tree, "only an OS-confirmed empty descendant set reopens writes").await;
        assert!(process_alive(peer.tree.identity().pid) && process_alive(peer.workers[0]), "another owned tree is untouched");
        session.close();
        while !matches!(rx.recv().await.unwrap(), EngineEvent::WriterExit { confirmed: true }) {}
        process_exited(wire.tree.identity().pid).await;
        assert!(process_alive(peer.tree.identity().pid) && process_alive(peer.workers[0]), "close stops only its own container");
        peer.release(0);
        process_exited(peer.workers[0]).await;
        let peer_root = peer.tree.identity().pid;
        drop(peer);
        process_exited(peer_root).await;
    })
    .await
    .expect("the real-contained edit-only descendant exchange hung");
}

#[tokio::test(start_paused = true)]
async fn provider_clipped_background_output_is_not_a_complete_capture() {
    use faber_engine::{
        background::{Commands, Update},
        model::Vendor,
    };

    let (spawn, mut input, mut output) = support::controlled();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let session = start_claude(
        ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Project), spawn, sandbox: None },
        Arc::new(move |event| drop(tx.send(event))),
    );
    tokio::time::timeout(Duration::from_secs(3), async {
        session.send(UserTurn::text("read sample"));
        support::read_message(&mut input).await;
        support::emit(&mut output, json!({"type":"assistant", "message":{"content":[{
            "type":"tool_use", "id":"call", "name":"PowerShell", "input":{"command":"Get-Content -Raw fixture.txt","run_in_background":true}
        }]}})).await;
        support::emit(
            &mut output,
            json!({"type":"system","subtype":"task_started","task_type":"local_bash","task_id":"task","tool_use_id":"call"}),
        )
        .await;
        let first = support::read_message(&mut input).await;
        assert_eq!(first["request"]["subtype"], "get_task_output");
        // The ending arrives while the progress read is in flight. They must retain distinct provenance.
        support::emit(&mut output, json!({"type":"system","subtype":"task_notification","task_id":"task","status":"completed"})).await;
        support::emit(
            &mut output,
            json!({"type":"control_response","response":{"subtype":"success","request_id":first["request_id"],
            "response":{"output":"","total_bytes":0,"truncated":false}}}),
        )
        .await;
        let final_read = support::read_message(&mut input).await;
        assert_eq!(final_read["request"]["subtype"], "get_task_output");
        assert_ne!(final_read["request_id"], first["request_id"]);
        let tail = "q".repeat(8192);
        support::emit(
            &mut output,
            json!({"type":"control_response","response":{"subtype":"success","request_id":final_read["request_id"],
            "response":{"output":tail,"total_bytes":9046,"truncated":true}}}),
        )
        .await;

        let mut commands = Commands::default();
        while let Some(event) = rx.recv().await {
            if let EngineEvent::Background(update) = event {
                let final_output = matches!(&update, Update::Output { text, .. } if text == &tail);
                commands.update("reader", 1, Vendor::Claude, &session, update, 2);
                if final_output {
                    break;
                }
                assert!(commands.recent("reader", None, 1).iter().all(|row| !row.terminal_output));
            }
        }
        let done = commands.recent("reader", None, 1);
        assert_eq!(done[0].output, tail);
        assert!(done[0].output_truncated, "the provider cut the log before Faber received it");
        assert!(done[0].terminal_output, "the clipped capture was requested after the terminal notification");
    })
    .await
    .expect("the final capture must be delivered");
}

#[tokio::test(start_paused = true)]
async fn rewind_normal_close_keeps_background_writers_until_their_exit_after_the_main_result() {
    for (result_before_close, interrupt_result) in [(true, true), (true, false), (false, true)] {
        let (spawn, mut input, mut output) = support::controlled();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Project), spawn, sandbox: None },
            Arc::new(move |event| drop(tx.send(event))),
        );
        let exchange = async {
            session.send(UserTurn::text("background command"));
            support::read_message(&mut input).await;
            support::emit(&mut output, json!({"type":"system", "subtype":"task_started", "task_type":"local_bash", "task_id":"command"}))
                .await;
            while !matches!(rx.recv().await.unwrap(), EngineEvent::Writers { active, unknown: false } if active == ["task:command"]) {}
            if result_before_close {
                support::emit(&mut output, json!({"type":"result", "subtype":"success"})).await;
                while !matches!(rx.recv().await.unwrap(), EngineEvent::Done { .. }) {}
            }
            session.close();
            assert_eq!(
                support::read_message(&mut input).await["request"]["subtype"],
                "interrupt",
                "Close must reach background work after the reply too"
            );
            while !matches!(rx.recv().await.unwrap(), EngineEvent::Writers { active, unknown: true } if active == ["task:command"]) {}
            if interrupt_result {
                support::emit(&mut output, json!({"type":"result", "subtype":"interrupted", "is_error":true})).await;
                while !matches!(rx.recv().await.unwrap(), EngineEvent::Done { .. }) {}
            }
            assert!(
                !std::iter::from_fn(|| rx.try_recv().ok()).any(|event| matches!(event,
                EngineEvent::Writers { active, unknown: false } if active.is_empty())),
                "the main result does not confirm a background command ended"
            );
            support::emit(&mut output, json!({"type":"system", "subtype":"task_notification", "task_id":"command", "status":"stopped"}))
                .await;
            while !matches!(rx.recv().await.unwrap(), EngineEvent::Writers { active, unknown: false } if active.is_empty()) {}
            while let Some(event) = rx.recv().await {
                assert!(!matches!(event, EngineEvent::Error { .. }), "normal close completed without a timeout: {event:?}");
            }
        };
        tokio::time::timeout(Duration::from_secs(3), exchange)
            .await
            .expect("Close did not keep reading the background command's completion");
    }
}

#[tokio::test(start_paused = true)]
async fn rewind_normal_close_does_not_confirm_background_exit_from_eof_or_an_interrupt_timeout() {
    for (eof, main_result) in [(true, false), (false, false), (false, true)] {
        let (spawn, mut input, mut output) = support::controlled();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Project), spawn, sandbox: None },
            Arc::new(move |event| drop(tx.send(event))),
        );
        if main_result {
            session.send(UserTurn::text("background command"));
            support::read_message(&mut input).await;
        }
        support::emit(&mut output, json!({"type":"system", "subtype":"task_started", "task_type":"local_bash", "task_id":"command"})).await;
        while !matches!(rx.recv().await.unwrap(), EngineEvent::Writers { active, unknown: false } if active == ["task:command"]) {}
        session.close();
        assert_eq!(support::read_message(&mut input).await["request"]["subtype"], "interrupt");
        if main_result {
            support::emit(&mut output, json!({"type":"result", "subtype":"interrupted", "is_error":true})).await;
        }
        if eof {
            drop(output);
        }
        let events = tokio::time::timeout(Duration::from_secs(10), async {
            let mut events = Vec::new();
            while let Some(event) = rx.recv().await {
                events.push(event);
            }
            events
        })
        .await
        .expect("Close must have a fixed shutdown deadline even without completion");
        assert!(events.iter().any(|event| matches!(event, EngineEvent::Writers { unknown: true, .. })));
        assert!(
            !events.iter().any(|event| matches!(event, EngineEvent::Writers { active, unknown: false } if active.is_empty())),
            "neither EOF nor an uncontained stop confirms descendants ended"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn opus_1_manual_turns_may_be_silent_for_a_long_tool() {
    for area in [Area::Chat, Area::Project] {
        let (spawn, mut input, _output) = support::controlled();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(area), spawn, sandbox: None },
            Arc::new(move |e| drop(tx.send(e))),
        );
        session.send(UserTurn::text("long tool"));
        assert_eq!(support::read_message(&mut input).await["type"], "user");
        tokio::time::advance(Duration::from_secs(600)).await;
        tokio::task::yield_now().await;
        assert!(!std::iter::from_fn(|| rx.try_recv().ok()).any(|event| visible(&event)), "a manual silent turn was interrupted");
        session.send(UserTurn::text("still available"));
        assert_eq!(support::read_message(&mut input).await["message"]["content"], "still available");
        session.close();
    }
}

#[tokio::test(start_paused = true)]
async fn opus_4_interrupt_after_completion_keeps_the_warm_session() {
    let (spawn, mut input, mut output) = support::controlled();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let session = start_claude(
        ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn, sandbox: None },
        Arc::new(move |e| drop(tx.send(e))),
    );
    session.send(UserTurn::text("first"));
    support::read_message(&mut input).await;
    support::emit(&mut output, serde_json::json!({"type":"result","subtype":"success"})).await;
    assert!(matches!(next_visible(&mut rx).await, Some(EngineEvent::Done { .. })));
    session.interrupt();
    tokio::task::yield_now().await;
    tokio::time::advance(Duration::from_secs(6)).await;
    tokio::task::yield_now().await;
    assert!(!std::iter::from_fn(|| rx.try_recv().ok()).any(|event| visible(&event)), "idle interrupt produced a lifecycle event");
    session.send(UserTurn::text("second"));
    assert_eq!(support::read_message(&mut input).await["message"]["content"], "second");
    session.close();
}

#[tokio::test]
async fn review_7_claude_preserves_a_turn_sent_before_interrupt_acknowledgement() {
    let (spawn, mut input, mut output) = support::controlled();
    let session = start_claude(
        ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn, sandbox: None },
        Arc::new(|_| {}),
    );
    session.send(UserTurn::text("first"));
    let first = support::read_message(&mut input).await;
    assert_eq!(first["type"], "user");
    session.interrupt();
    assert_eq!(support::read_message(&mut input).await["request"]["subtype"], "interrupt");
    session.send(UserTurn::text("second"));
    tokio::time::sleep(Duration::from_millis(10)).await;
    support::emit(&mut output, serde_json::json!({"type":"result", "subtype":"interrupted", "is_error":true})).await;
    assert_eq!(support::read_message(&mut input).await["message"]["content"], "second");
    session.close();
}

#[tokio::test(start_paused = true)]
async fn waiting_for_a_person_is_not_cli_silence() {
    let f = fake(fixture("claude", "tools"));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let opts = ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn: f.spawn.clone(), sandbox: None };
    let session = start_claude(opts, Arc::new(move |e| drop(tx.send(e))));
    session.send(UserTurn::text(
        "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.",
    ));
    let request = next_permission(&mut rx).await;
    tokio::time::advance(Duration::from_secs(130)).await;
    tokio::task::yield_now().await;
    assert_eq!(f.wire.lines_with("\"subtype\":\"interrupt\""), 0);
    assert_eq!(session.answer(&request, true).await, Ok(Delivery::Delivered));
    let request = next_permission(&mut rx).await;
    assert_eq!(session.answer(&request, false).await, Ok(Delivery::Delivered));
    while !matches!(rx.recv().await, Some(EngineEvent::Done { .. })) {}
    session.close();
    assert!(f.mismatches.lock().unwrap().is_empty());
}

#[tokio::test(start_paused = true)]
async fn an_ignored_interrupt_ends_the_owned_pipe_without_waiting_forever() {
    let entries = vec![
        Entry { input: true, msg: serde_json::json!({"type":"user", "message":{"content":"work"}}) },
        Entry { input: false, msg: serde_json::json!({"type":"system", "subtype":"init", "session_id":"ignored", "model":"test"}) },
        Entry { input: true, msg: serde_json::json!({"type":"control_request", "request":{"subtype":"interrupt"}}) },
    ];
    let f = fake(entries);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let session = start_claude(
        ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn: f.spawn.clone(), sandbox: None },
        Arc::new(move |e| drop(tx.send(e))),
    );
    session.send(UserTurn::text("work"));
    assert!(matches!(next_visible(&mut rx).await, Some(EngineEvent::Started { .. })));
    session.interrupt();
    let event = tokio::time::timeout(Duration::from_secs(10), next_visible(&mut rx)).await.unwrap().unwrap();
    assert!(f.mismatches.lock().unwrap().is_empty());
    assert!(
        matches!(event, EngineEvent::Error { message, fatal: true } if message == "error.cli.stopUnconfirmed"),
        "no job proves that the process tree ended"
    );
}

async fn run(
    entries: Vec<Entry>,
    first: &str,
    react: impl FnMut(&EngineEvent, &faber_engine::events::Session) -> bool,
) -> (Vec<EngineEvent>, Vec<String>) {
    run_with(launch(Area::Chat), entries, first, react).await
}

async fn run_with(
    launch: ClaudeLaunch,
    entries: Vec<Entry>,
    first: &str,
    react: impl FnMut(&EngineEvent, &faber_engine::events::Session) -> bool,
) -> (Vec<EngineEvent>, Vec<String>) {
    let (events, mismatches) = drive(
        entries,
        |spawn, sink| start_claude(ClaudeOptions { bin: "claude".into(), cwd: ".".into(), launch, spawn, sandbox: None }, sink),
        first,
        react,
    )
    .await;
    (events.into_iter().filter(visible).collect(), mismatches)
}

fn recorded_text(entries: &[Entry]) -> String {
    entries
        .iter()
        .filter(|e| e.msg["type"] == "assistant")
        .flat_map(|e| e.msg["message"]["content"].as_array().cloned().unwrap_or_default())
        .filter(|c| c["type"] == "text")
        .map(|c| c["text"].as_str().unwrap_or_default().to_string())
        .collect()
}

async fn check_chat(entries: Vec<Entry>) {
    let expected = recorded_text(&entries);
    let (events, mismatches) = run(entries, "In one sentence: why is the sky blue?", |e, _| matches!(e, EngineEvent::Done { .. })).await;
    assert_eq!(mismatches, Vec::<String>::new());
    assert_eq!(
        events[0],
        EngineEvent::Started { session_id: "c5b9834c-dfc7-4086-beed-2212be93b722".into(), model: "claude-haiku-5-5".into() }
    );
    assert_eq!(text_of(&events), expected);
    assert!(events.iter().any(|e| matches!(e, EngineEvent::Quota { window, used, .. } if window == "five_hour" && *used == 0.07)));
    match events.last() {
        Some(EngineEvent::Done { ok: true, cost_total_usd: Some(cost), output_tokens: 73, .. }) => assert!(*cost > 0.0),
        other => panic!("unexpected end: {other:?}"),
    }
}

#[tokio::test]
async fn chat_streams_text_model_quota_and_cost_from_a_recorded_session() {
    check_chat(fixture("claude", "chat")).await;
}

#[tokio::test]
#[should_panic]
async fn a_renamed_field_in_a_recorded_session_turns_the_check_red() {
    let entries = fixture("claude", "chat")
        .into_iter()
        .map(|mut e| {
            if e.msg["subtype"] == "init" {
                let id = e.msg["session_id"].take();
                e.msg["sessionId"] = id;
            }
            e
        })
        .collect();
    check_chat(entries).await;
}

#[tokio::test]
async fn permissions_the_first_write_is_allowed_and_the_second_denied() {
    let mut asks = Vec::new();
    let (events, mismatches) = run(
        fixture("claude", "tools"),
        "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.",
        |e, s| {
            if let EngineEvent::Permission { request_id, tool, .. } = e {
                asks.push(tool.clone());
                drop(s.answer(request_id, asks.len() == 1));
            }
            matches!(e, EngineEvent::Done { .. })
        },
    )
    .await;
    assert_eq!(mismatches, Vec::<String>::new());
    assert_eq!(asks, ["Write", "Write"]);
    let results: Vec<(bool, bool)> = events
        .iter()
        .filter_map(|e| {
            if let EngineEvent::ToolResult(faber_engine::events::ToolResult { ok, declined, .. }) = e {
                Some((*ok, *declined))
            } else {
                None
            }
        })
        .collect();
    assert_eq!(results, [(true, false), (false, true)], "a refused approval is declined, not a failure");
    // The recorded result lists the refusal in `permission_denials`; with the host answering that is the person's own No, not a
    // request nobody could answer, so nothing is parked.
    assert!(events.iter().all(|e| !matches!(e, EngineEvent::Parked { .. })));
}

#[tokio::test]
async fn an_answer_that_fails_to_write_keeps_the_request_and_the_retry_is_written_once() {
    let f = fake(fixture("claude", "tools"));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let opts = ClaudeOptions { bin: "claude".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn: f.spawn.clone(), sandbox: None };
    let session = start_claude(opts, Arc::new(move |e| drop(tx.send(e))));
    session.send(UserTurn::text(
        "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.",
    ));
    let request = next_permission(&mut rx).await;
    let written = || f.wire.lines_with("control_response");

    f.wire.refuse_next(1);
    assert_eq!(session.answer(&request, true).await, Ok(Delivery::WriteFailed));
    assert_eq!(written(), 0, "the refused write left nothing on the wire");
    // The session still holds the request, so the same answer can be given again.
    assert_eq!(session.answer(&request, true).await, Ok(Delivery::Delivered));
    assert_eq!(written(), 1);
    // A request the session never held, and one it has already delivered, write nothing.
    assert_eq!(session.answer("never-asked", true).await, Ok(Delivery::Unknown));
    assert_eq!(session.answer(&request, true).await, Ok(Delivery::Unknown));
    assert_eq!(written(), 1);
    session.close();
    assert_eq!(*f.mismatches.lock().unwrap(), Vec::<String>::new());
}

/// A write the pipe cut short, or a flush that failed, may have put the line (or part of it) in front of the CLI, so
/// the session must not send it again: it ends the process, and the retry writes nothing.
#[tokio::test]
async fn an_answer_that_may_be_half_written_is_never_written_again() {
    for tear in [true, false] {
        let f = fake(fixture("claude", "tools"));
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let opts =
            ClaudeOptions { bin: "claude".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn: f.spawn.clone(), sandbox: None };
        let session = start_claude(opts, Arc::new(move |e| drop(tx.send(e))));
        session.send(UserTurn::text(
            "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.",
        ));
        let request = next_permission(&mut rx).await;
        let before = f.wire.len();

        if tear {
            f.wire.tear_next(10);
        } else {
            f.wire.refuse_next_flush();
        }
        assert_eq!(session.answer(&request, true).await, Ok(Delivery::WriteFailed), "tear: {tear}");
        let after = f.wire.len();
        assert!(after > before, "the first attempt put bytes on the wire (tear: {tear})");

        // The same answer again must not write a byte: the session is ending.
        assert_ne!(session.answer(&request, true).await, Ok(Delivery::Delivered), "tear: {tear}");
        assert_eq!(f.wire.len(), after, "nothing was written again (tear: {tear})");
        let ended = loop {
            match tokio::time::timeout(Duration::from_secs(3), rx.recv()).await.expect("the session did not end") {
                Some(EngineEvent::Error { fatal: true, .. }) | None => break true,
                Some(_) => {}
            }
        };
        assert!(ended);
    }
}

#[tokio::test]
async fn interrupt_stops_the_turn_and_the_same_session_takes_the_next_one() {
    let (mut deltas, mut dones) = (0, 0);
    let (events, mismatches) = run(fixture("claude", "interrupt"), "Write a 600-word essay about the history of bread.", |e, s| {
        if matches!(e, EngineEvent::Text(_)) {
            deltas += 1;
            if deltas == 5 {
                s.interrupt();
            }
        }
        if matches!(e, EngineEvent::Done { .. }) {
            dones += 1;
            if dones == 1 {
                s.send(UserTurn::text("Reply with just the word: pong"));
            }
        }
        dones == 2
    })
    .await;
    assert_eq!(mismatches, Vec::<String>::new());
    let done: Vec<(usize, bool)> =
        events.iter().enumerate().filter_map(|(i, e)| if let EngineEvent::Done { ok, .. } = e { Some((i, *ok)) } else { None }).collect();
    assert_eq!(done.iter().map(|d| d.1).collect::<Vec<_>>(), [false, true]);
    assert!(text_of(&events[done[0].0..]).contains("pong"));
}

#[tokio::test]
async fn resume_a_new_process_continues_the_same_session() {
    let (events, mismatches) =
        run(fixture("claude", "resume"), "What single word did you reply with last time? Answer with only that word.", |e, _| {
            matches!(e, EngineEvent::Done { .. })
        })
        .await;
    assert_eq!(mismatches, Vec::<String>::new());
    assert_eq!(
        events[0],
        EngineEvent::Started { session_id: "3ee0bd99-72d2-4c5b-8420-a9f85ee53981".into(), model: "claude-haiku-5-5".into() }
    );
    assert_eq!(text_of(&events).trim(), "pong");
}

#[test]
fn chat_is_lean_and_guarded_projects_keep_only_user_settings_without_hooks() {
    let after = |args: &[String], flag: &str| args[args.iter().position(|a| a == flag).unwrap() + 1].clone();
    let chat = claude_args(&ClaudeLaunch { resume: Some("abc".into()), model: Some("haiku".into()), flags: NEWER, ..launch(Area::Chat) });
    assert!(chat.contains(&"--restricted".into()) && chat.contains(&"--strict-mcp-config".into()));
    let shell = if cfg!(windows) { "PowerShell" } else { "Bash" };
    assert_eq!(after(&chat, "--tools"), format!("Read,Write,Edit,Glob,Grep,{shell},WebSearch,WebFetch,AskUserQuestion"));
    assert_eq!(after(&chat, "--permission-mode"), "default", "Ask names its mode, so a CLI default can never pick a looser one");
    assert_eq!(after(&chat, "--resume"), "abc");
    assert_eq!(after(&chat, "--model"), "haiku");
    // Each model compacts at its own window; an unknown model keeps the CLI default.
    assert_eq!(after(&chat, "--autocompact"), "150k");
    let window =
        |model: &str| after(&claude_args(&ClaudeLaunch { model: Some(model.into()), flags: NEWER, ..launch(Area::Chat) }), "--autocompact");
    assert_eq!((window("claude-sonnet-5-6"), window("claude-opus-5-6")), ("300k".into(), "400k".into()));
    let project = claude_args(&launch(Area::Project));
    assert!(!project.contains(&"--autocompact".into()));
    assert!(!project.contains(&"--restricted".into()) && project.contains(&"--strict-mcp-config".into()));
    assert_eq!(after(&project, "--setting-sources"), "user");
    // Guarded hooks stay off even after opt-in; Full access keeps the person's integrations.
    let off = settings_of(&project);
    assert_eq!(off["disableAllHooks"], true);
    assert!(deny_rules(&project).contains(&"Read(~/.ssh/**)".to_string()));
    let on = settings_of(&claude_args(&ClaudeLaunch { user_hooks: true, ..launch(Area::Project) }));
    assert_eq!(on["disableAllHooks"], true);
    assert!(on["permissions"]["deny"].is_array());
}

#[test]
fn a_projects_own_settings_load_only_in_the_persons_project_sessions_that_are_cleared_to() {
    use faber_engine::model::Tuning;
    let cleared = Tuning { project_settings: true, ..Default::default() };
    let sources = |args: &[String]| args[args.iter().position(|a| a == "--setting-sources").unwrap() + 1].clone();
    for permissions in [Permissions::Ask, Permissions::AcceptEdits, Permissions::Plan, Permissions::Auto, Permissions::FullAccess] {
        let project = ClaudeLaunch { permissions, tuning: cleared.clone(), ..launch(Area::Project) };
        let args = claude_args(&project);
        assert_eq!(sources(&args), "user,project,local", "{permissions:?}");
        if permissions != Permissions::FullAccess {
            assert_eq!(settings_of(&args)["disableAllHooks"], true, "{permissions:?}: guarded stays guarded");
            assert!(args.contains(&"--strict-mcp-config".into()), "{permissions:?}");
        }
        assert_eq!(sources(&claude_args(&ClaudeLaunch { area: Area::Chat, ..project.clone() })), "user");
        assert_eq!(sources(&claude_args(&ClaudeLaunch { instructions: Some("Route.".into()), ..project.clone() })), "");
        let aside = ClaudeLaunch { helper: faber_engine::helper::Helper::Aside, ..project };
        assert_eq!(sources(&claude_args(&aside)), "");
    }
    let isolated = ClaudeLaunch { permissions: Permissions::Isolated, tuning: cleared, ..launch(Area::Project) };
    assert_eq!(sources(&claude_args(&isolated)), "user");
}

/// Task 455: a project session registers Faber's own hook, after Bash or PowerShell only, as a callback the driver answers.
/// Every mode but Full access keeps the person's and the project's hooks as off as before (`disableAllHooks`, no project
/// settings, no hook in the settings), and Chat, a side question and a quick question on the side register nothing.
#[tokio::test]
async fn t455_only_faber_s_own_hook_is_registered_and_every_other_hook_stays_as_off_as_before() {
    use faber_engine::helper::Helper;
    use tokio::io::AsyncBufReadExt;
    let registered = json!({ "subtype": "initialize",
        "hooks": { "PostToolUse": [{ "matcher": "Bash|PowerShell", "hookCallbackIds": ["faber-test-runs"] }] } });
    let modes =
        [Permissions::Ask, Permissions::AcceptEdits, Permissions::Plan, Permissions::Auto, Permissions::Isolated, Permissions::FullAccess];
    for permissions in modes {
        for user_hooks in [false, true] {
            let base = ClaudeLaunch { permissions, user_hooks, ..launch(Area::Project) };
            let starts = [
                ("chat", ClaudeLaunch { area: Area::Chat, ..base.clone() }, false),
                ("project agent", base.clone(), true),
                ("helper", ClaudeLaunch { helper: Helper::Is, ..base.clone() }, true),
                ("side question", ClaudeLaunch { instructions: Some("Route.".into()), ..base.clone() }, false),
                ("quick question", ClaudeLaunch { helper: Helper::Aside, ..base.clone() }, false),
            ];
            for (name, start, hooked) in starts {
                let case = format!("{name}, {permissions:?}, person's hooks {user_hooks}");
                let args = claude_args(&start);
                if let Some(at) = args.iter().position(|a| a == "--setting-sources") {
                    assert!(["", "user"].contains(&args[at + 1].as_str()), "{case}: no project settings, so no project hook");
                }
                let settings = args.iter().position(|a| a == "--settings").map(|_| settings_of(&args));
                assert!(settings.as_ref().is_none_or(|s| s.get("hooks").is_none()), "{case}: no hook travels in the settings");
                if permissions != Permissions::FullAccess && start.area == Area::Project {
                    assert_eq!(settings.expect("settings")["disableAllHooks"], true, "{case}");
                }
                let (spawn, mut input, _output) = support::controlled();
                let session = start_claude(
                    ClaudeOptions { bin: "claude".into(), cwd: ".".into(), launch: start, spawn, sandbox: None },
                    Arc::new(|_| {}),
                );
                session.send(UserTurn::text("hi"));
                let mut line = String::new();
                tokio::time::timeout(Duration::from_secs(5), input.read_line(&mut line)).await.expect("a first line").unwrap();
                let first: serde_json::Value = serde_json::from_str(&line).unwrap();
                let turn = if hooked {
                    assert_eq!(first["type"], "control_request", "{case}");
                    assert_eq!(first["request"], registered, "{case}: this callback and nothing else");
                    line.clear();
                    tokio::time::timeout(Duration::from_secs(5), input.read_line(&mut line)).await.expect("the turn").unwrap();
                    serde_json::from_str(&line).unwrap()
                } else {
                    first
                };
                assert_eq!(turn["type"], "user", "{case}: registered once, before the turn: {turn}");
                session.close();
            }
        }
    }
}

/// Task 455, on a session in the recorded shape: a long `cargo test` that passed reaches the agent as its tally and the
/// whole path of its log, which holds every line, in the conversation's folder and not in the one the request names.
#[tokio::test]
async fn t455_a_long_passing_test_run_reaches_the_agent_short_and_its_log_holds_all_of_it() {
    let entries = fixture("claude", "test-run-hook");
    let hook = entries.iter().find(|e| e.msg["request"]["subtype"] == "hook_callback").expect("a hook request").msg.clone();
    let stdout = hook["request"]["input"]["tool_response"]["stdout"].as_str().unwrap().to_owned();
    let folder = support::canonical_tempdir().unwrap();
    let fake = fake(entries);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let start = ClaudeLaunch { permissions: Permissions::FullAccess, ..launch(Area::Project) };
    let session = start_claude(
        ClaudeOptions { bin: "claude".into(), cwd: folder.path().into(), launch: start, spawn: fake.spawn.clone(), sandbox: None },
        Arc::new(move |e| drop(tx.send(e))),
    );
    session.send(UserTurn::text("Run the tests."));
    loop {
        let event = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.expect("the turn ends").expect("session ended early");
        if matches!(event, EngineEvent::Done { .. }) {
            break;
        }
    }
    session.close();
    assert_eq!(*fake.mismatches.lock().unwrap(), Vec::<String>::new());
    let answer = fake.wire.messages().into_iter().find(|m| m["response"]["request_id"] == "hook-1").expect("the hook was answered");
    let replaced = &answer["response"]["response"]["hookSpecificOutput"];
    assert_eq!(replaced["hookEventName"], "PostToolUse");
    assert!(replaced.get("permissionDecision").is_none() && answer["response"]["response"].get("decision").is_none(), "it decides nothing");
    let short = replaced["updatedToolOutput"]["stdout"].as_str().unwrap();
    assert!(short.starts_with("cargo test passed: 62 passed, 0 failed, 1 ignored"), "{short}");
    assert!(short.len() * 2 <= stdout.len(), "{short}");
    let log = std::path::Path::new(short.rsplit("all of it is in ").next().unwrap().trim_end_matches('.'));
    assert!(log.starts_with(folder.path()), "the conversation's folder: {log:?}");
    assert_eq!(std::fs::read_to_string(log).unwrap(), stdout, "the agent can read every line");
    assert!(!std::path::Path::new(r"C:\elsewhere\.faber").exists());
}

/// Task 455: the CLI waits for the hook's answer, so one that could not be written ends the session with an error
/// instead of leaving the turn waiting for nothing.
#[tokio::test]
async fn t455_a_hook_answer_that_could_not_be_written_ends_the_session_instead_of_a_silent_wait() {
    let folder = support::canonical_tempdir().unwrap();
    let fake = fake(fixture("claude", "test-run-hook"));
    fake.wire.refuse_words("hookSpecificOutput");
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let start = ClaudeLaunch { permissions: Permissions::FullAccess, ..launch(Area::Project) };
    let session = start_claude(
        ClaudeOptions { bin: "claude".into(), cwd: folder.path().into(), launch: start, spawn: fake.spawn.clone(), sandbox: None },
        Arc::new(move |e| drop(tx.send(e))),
    );
    session.send(UserTurn::text("Run the tests."));
    loop {
        match tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.expect("the session ends, not waits").expect("an error first")
        {
            EngineEvent::Error { fatal: true, .. } => break,
            EngineEvent::Done { .. } => panic!("the turn cannot end: the CLI never got its answer"),
            _ => {}
        }
    }
}

#[test]
fn rule_2_every_claude_start_names_its_permission_mode_model_and_effort() {
    use faber_engine::helper::Helper;
    let named = |args: &[String], flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    // A side question with its own instructions (routing, summaries) and a quick question on the side are starts too.
    let mut starts = vec![
        ("router", ClaudeLaunch { instructions: Some("Classify.".into()), permissions: Permissions::Isolated, ..launch(Area::Chat) }),
        ("aside", ClaudeLaunch { helper: Helper::Aside, permissions: Permissions::Isolated, ..launch(Area::Chat) }),
    ];
    for area in [Area::Chat, Area::Project] {
        for permissions in [
            Permissions::Ask,
            Permissions::AcceptEdits,
            Permissions::Plan,
            Permissions::Auto,
            Permissions::FullAccess,
            Permissions::Isolated,
        ] {
            starts.push(("session", ClaudeLaunch { permissions, ..launch(area) }));
        }
    }
    for (what, mut start) in starts {
        // Nothing chosen: the defaults Faber would show, never the CLI's own.
        start.model = None;
        let args = claude_args(&start);
        for flag in ["--permission-mode", "--model", "--effort"] {
            assert!(named(&args, flag).is_some_and(|v| !v.is_empty()), "{what} {:?} {:?} leaves {flag} out", start.area, start.permissions);
        }
        assert_eq!((named(&args, "--model").as_deref(), named(&args, "--effort").as_deref()), (Some("claude-sonnet-5-6"), Some("medium")));
        // What was chosen is kept.
        let chosen = claude_args(&ClaudeLaunch { model: Some("claude-opus-5-6".into()), effort: Some("high".into()), ..start });
        assert_eq!((named(&chosen, "--model").as_deref(), named(&chosen, "--effort").as_deref()), (Some("claude-opus-5-6"), Some("high")));
    }
    // A side request with no tools is refused anything it asks for, never asked (the mode the usage probes use).
    let router = claude_args(&ClaudeLaunch { instructions: Some("Classify.".into()), ..launch(Area::Chat) });
    assert_eq!(named(&router, "--permission-mode").as_deref(), Some("dontAsk"));
}

#[test]
fn rule_6_the_start_up_capabilities_come_from_system_init_and_an_older_cli_reads_as_none() {
    let init = fixture("claude", "chat").into_iter().map(|e| e.msg).find(|m| m["subtype"] == "init").unwrap();
    let found = |msg: &serde_json::Value| {
        parse_claude_message(msg).into_iter().find_map(|e| if let EngineEvent::Capabilities(c) = e { Some(c.names) } else { None })
    };
    let names = found(&init).expect("the recorded init lists its capabilities");
    assert!(names.iter().any(|n| n == "interrupt_receipt_v1") && names.iter().any(|n| n == "msg_lifecycle_v1"), "{names:?}");
    let mut older = init.clone();
    older.as_object_mut().unwrap().remove("capabilities");
    assert_eq!(found(&older), None, "a CLI that lists none is never guessed from its version");
}

#[test]
fn rule_6_every_result_subtype_and_terminal_reason_becomes_a_reason_key_and_never_the_raw_word() {
    let reason = |msg: serde_json::Value| {
        let events = parse_claude_message(&msg);
        let key = events.iter().find_map(|e| if let EngineEvent::Reason(key) = e { Some(*key) } else { None });
        // The key always comes just before the turn's end.
        assert!(key.is_none() || matches!(events.last(), Some(EngineEvent::Done { .. })), "{events:?}");
        key
    };
    let result = |subtype: &str, terminal: Option<&str>, is_error: bool| json!({"type":"result","subtype":subtype,"is_error":is_error,"terminal_reason":terminal,"total_cost_usd":0.0,"usage":{}});
    assert_eq!(reason(result("success", Some("completed"), false)), None, "a turn that ended well needs no reason");
    for (subtype, terminal, key) in [
        ("error_max_turns", None, "reason.turnLimit"),
        ("error_max_budget_usd", None, "reason.budget"),
        ("error_during_execution", None, "reason.failed"),
        ("error_during_execution", Some("model_error"), "reason.failed"),
        ("error_during_execution", Some("max_turns"), "reason.turnLimit"),
        // The CLI's own word wins over the subtype: a stop from the person reads as one.
        ("error_during_execution", Some("aborted_streaming"), "reason.interrupted"),
        ("error_during_execution", Some("aborted_tools"), "reason.interrupted"),
        // A word that says "completed" on a turn that failed is a failure.
        ("success", Some("completed"), "reason.failed"),
        // Words Faber does not know say so in a generic sentence.
        ("error_in_some_future_cli", None, "reason.other"),
        ("error_in_some_future_cli", Some("a_future_terminal_reason"), "reason.other"),
        // An unknown terminal reason falls back to what the subtype says, and an API error is a failure.
        ("error_during_execution", Some("a_future_terminal_reason"), "reason.failed"),
        ("error_max_turns", Some("a_future_terminal_reason"), "reason.turnLimit"),
        ("api_error", None, "reason.failed"),
    ] {
        assert_eq!(
            reason(result(subtype, terminal, subtype == "success" || subtype.starts_with("error"))),
            Some(key),
            "{subtype} {terminal:?}"
        );
    }
    // The recorded stop of a turn (a real CLI's words).
    let stopped = fixture("claude", "interrupt").into_iter().map(|e| e.msg).find(|m| m["type"] == "result").unwrap();
    assert_eq!(reason(stopped), Some("reason.interrupted"));
}

const CREDENTIAL_DENIES: [&str; 5] =
    ["Read(~/.claude/**)", "Read(~/.codex/**)", "Read(~/.ssh/**)", "Read(~/.gemini/**)", "Read(~/.claude.json*)"];
/// What Full access keeps closed (R564): the AI tools' own sign-in files and changes to Faber's approval records.
const SIGN_IN_DENIES: [&str; 7] = [
    "Read(~/.claude/.credentials.json)",
    "Read(~/.claude.json*)",
    "Read(~/.codex/auth.json)",
    "Read(~/.gemini/oauth_creds.json)",
    "Edit(~/.codex/auth.json)",
    "Edit(//**/decisions-kept.json)",
    "Edit(//**/local-models.json)",
];

/// The settings JSON of a launch: where the deny rules travel (the command line would split a rule at its spaces).
fn settings_of(args: &[String]) -> serde_json::Value {
    serde_json::from_str(&args[args.iter().position(|a| a == "--settings").expect("settings") + 1]).unwrap()
}

fn deny_rules(args: &[String]) -> Vec<String> {
    settings_of(args)["permissions"]["deny"].as_array().expect("deny rules").iter().map(|r| r.as_str().unwrap().to_owned()).collect()
}

#[test]
fn r121_full_access_bypasses_approvals_keeps_integrations_and_denies_only_the_sign_in_files() {
    for area in [Area::Chat, Area::Project] {
        // Every other mode keeps the whole folders closed.
        for permissions in [Permissions::Ask, Permissions::Isolated] {
            let deny = deny_rules(&claude_args(&ClaudeLaunch { permissions, ..launch(area) }));
            for rule in CREDENTIAL_DENIES {
                assert!(deny.contains(&rule.to_string()), "{area:?} {permissions:?} {rule}");
            }
        }
        for hooks in [false, true] {
            let args = claude_args(&ClaudeLaunch { permissions: Permissions::FullAccess, user_hooks: hooks, ..launch(area) });
            assert!(args.windows(2).any(|a| a == ["--permission-mode", "bypassPermissions"]), "{area:?}");
            // Deny rules still apply in bypassPermissions, so the sign-in files stay out of reach of the file tools; the
            // key and settings folders around them are open (R564).
            let deny = deny_rules(&args);
            for rule in SIGN_IN_DENIES {
                assert!(deny.contains(&rule.to_string()), "{area:?} {rule}");
            }
            for open in ["Read(~/.claude/**)", "Read(~/.codex/**)", "Read(~/.ssh/**)", "Edit(//**/.git/**)"] {
                assert!(!deny.contains(&open.to_string()), "{area:?} {open}");
            }
            assert!(!args.contains(&"--disallowedTools".into()), "the rules travel in the settings JSON");
            // Nothing that isolates: no sandbox, ask rules, folder confinement or scrubbed environment ...
            let config = settings_of(&args);
            // The environment only says that a folder nobody trusted starts no scheduled request.
            assert_eq!(config["env"], json!({"CLAUDE_CODE_DISABLE_CRON":"1"}), "{area:?}: {config}");
            assert!(config.get("sandbox").is_none(), "{area:?}: {config}");
            assert!(
                config["permissions"].get("ask").is_none() && config["permissions"].get("blockReadsOutsideWorkingDirectories").is_none()
            );
            // ... and nothing that turns the person's own integrations off ...
            for flag in ["--safe-mode", "--strict-mcp-config", "--restricted", "--bare"] {
                assert!(!args.contains(&flag.into()), "{area:?} {flag}");
            }
            // ... but a folder's own settings file, and the hooks in it, never load (R598).
            assert!(args.windows(2).any(|a| a == ["--setting-sources", "user"]), "{area:?}: {args:?}");
            assert!(config.get("disableAllHooks").is_none(), "the person's own hooks stay on");
        }
    }
    let chat = claude_args(&ClaudeLaunch { permissions: Permissions::FullAccess, ..launch(Area::Chat) });
    assert!(
        chat.windows(2).any(|a| a == ["--tools", "Read,Write,Edit,Glob,Grep,Bash,WebSearch,WebFetch,AskUserQuestion,ToolSearch"]),
        "Chat keeps its lean tool list"
    );
}

#[test]
fn r121_the_person_choosing_do_not_ask_never_reaches_the_isolated_arguments() {
    // The old "Do not ask" arguments, now reachable only by naming Isolated.
    for area in [Area::Chat, Area::Project] {
        let full = claude_args(&ClaudeLaunch { permissions: Permissions::FullAccess, ..launch(area) });
        let isolated = claude_args(&ClaudeLaunch { permissions: Permissions::Isolated, ..launch(area) });
        assert_ne!(full, isolated);
        assert!(isolated.contains(&"--safe-mode".into()) && isolated.contains(&"--strict-mcp-config".into()));
    }
    // The stored settings name only the two choices on screen; the isolated mode cannot be written or read back.
    assert_eq!(serde_json::to_string(&Permissions::FullAccess).unwrap(), "\"dontAsk\"");
    assert_eq!(serde_json::to_string(&Permissions::Ask).unwrap(), "\"ask\"");
    assert_eq!(serde_json::from_str::<Permissions>("\"dontAsk\"").unwrap(), Permissions::FullAccess);
    assert!(serde_json::from_str::<Permissions>("\"isolated\"").is_err());
    assert!(serde_json::to_string(&Permissions::Isolated).is_err());
    assert_eq!(Permissions::default(), Permissions::FullAccess);
}

#[test]
fn r107_isolated_mode_covers_chat_and_projects_and_keeps_denies_with_user_hooks() {
    for hooks in [false, true] {
        let asking = ClaudeLaunch { user_hooks: hooks, ..launch(Area::Project) };
        let ask = claude_args(&asking);
        assert!(ask.windows(2).any(|a| a == ["--permission-mode", "default"]));
        assert!(!ask.contains(&"--disallowedTools".into()));
        assert!(ask.windows(2).any(|a| a == ["--permission-prompt-tool", "stdio"]));
        let skip = claude_args(&ClaudeLaunch { permissions: Permissions::Isolated, ..asking });
        assert!(skip.windows(2).any(|a| a == ["--permission-mode", "bypassPermissions"]));
        let config: serde_json::Value = serde_json::from_str(&skip[skip.iter().position(|a| a == "--settings").unwrap() + 1]).unwrap();
        assert_eq!(config["disableAllHooks"], true);
        assert_eq!(config["permissions"]["blockReadsOutsideWorkingDirectories"], true);
        assert!(deny_rules(&skip).contains(&"Edit(//**/.git/**)".to_string()));
    }
    let chat = claude_args(&ClaudeLaunch { permissions: Permissions::Isolated, ..launch(Area::Chat) });
    assert!(!chat.contains(&"--restricted".into()), "restricted refuses bypassPermissions");
    assert!(chat.contains(&"--strict-mcp-config".into()));
    assert!(chat.windows(2).any(|a| a == ["--permission-mode", "bypassPermissions"]));
    let config: serde_json::Value = serde_json::from_str(&chat[chat.iter().position(|a| a == "--settings").unwrap() + 1]).unwrap();
    assert_eq!(config["permissions"]["blockReadsOutsideWorkingDirectories"], true);
    assert!(chat.contains(&"--safe-mode".into()), "Chat excludes startup customizations");
    assert!(chat.windows(2).any(|a| a == ["--setting-sources", "user"]));
    // A side question has instructions of its own and no tools, whatever the mode.
    for permissions in [Permissions::Isolated, Permissions::FullAccess] {
        let side = claude_args(&ClaudeLaunch { permissions, instructions: Some("Route.".into()), ..launch(Area::Project) });
        assert!(!side.contains(&"bypassPermissions".into()) && !side.contains(&"--disallowedTools".into()));
    }
}

#[tokio::test]
async fn r124_full_access_hands_every_request_to_the_engine_and_writes_no_answer_itself() {
    // The engine decides with the mode in force at that moment (see engine.rs), so a switch to Ask can never be raced by an
    // answer the driver already wrote. The driver of the isolated mode still answers for itself.
    for area in [Area::Chat, Area::Project] {
        let root = tempfile::tempdir().unwrap();
        let f = fake(fixture("claude", "project-policy"));
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions {
                bin: "claude".into(),
                cwd: root.path().into(),
                launch: ClaudeLaunch { permissions: Permissions::FullAccess, ..launch(area) },
                spawn: f.spawn.clone(),
                sandbox: None,
            },
            Arc::new(move |e| {
                let _ = tx.send(e);
            }),
        );
        session.send(UserTurn::text("check policy"));
        assert_eq!(next_permission(&mut rx).await, "write", "{area:?}");
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(f.wire.lines_with("control_response"), 0, "{area:?}: the driver answered by itself");
        session.close();
    }
}

#[tokio::test]
async fn the_isolated_mode_declines_residual_prompts_without_emitting_a_card() {
    for area in [Area::Chat, Area::Project] {
        let entries = support::claude_two_turns("req")
            .into_iter()
            .take(5)
            .map(|mut e| {
                if !e.input && e.msg["type"] == "control_request" {
                    e.msg["request"]["tool_name"] = "AskUserQuestion".into();
                }
                if e.input && e.msg["type"] == "control_response" {
                    e.msg["response"]["response"] = serde_json::json!({ "behavior": "deny", "message": "Approval is disabled in Faber." });
                }
                e
            })
            .collect();
        let (events, mismatches) = drive(
            entries,
            |spawn, sink| {
                start_claude(
                    ClaudeOptions {
                        bin: "claude".into(),
                        cwd: ".".into(),
                        launch: ClaudeLaunch { permissions: Permissions::Isolated, ..launch(area) },
                        spawn,
                        sandbox: None,
                    },
                    sink,
                )
            },
            "first",
            |event, _| matches!(event, EngineEvent::Done { .. }),
        )
        .await;
        assert!(mismatches.is_empty(), "{mismatches:?}");
        assert!(!events.iter().any(|e| matches!(e, EngineEvent::Permission { .. })));
    }
}

#[tokio::test]
async fn an_undelivered_automatic_permission_response_ends_the_turn_instead_of_waiting_for_a_card() {
    let f = fake(support::claude_two_turns("req"));
    let wire = f.wire.clone();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let sink = std::sync::Arc::new(move |e| {
        if matches!(e, EngineEvent::Started { .. }) {
            wire.refuse_next(1);
        }
        tx.send(e).unwrap();
    });
    let session = start_claude(
        ClaudeOptions {
            bin: "claude".into(),
            cwd: ".".into(),
            spawn: f.spawn,
            launch: ClaudeLaunch { permissions: Permissions::Isolated, ..launch(Area::Project) },
            sandbox: None,
        },
        sink,
    );
    session.send(UserTurn::text("first"));
    assert!(matches!(
        tokio::time::timeout(Duration::from_secs(3), next_visible(&mut rx)).await.unwrap(),
        Some(EngineEvent::Started { .. })
    ));
    assert!(matches!(tokio::time::timeout(Duration::from_secs(3), next_visible(&mut rx)).await.unwrap(),
        Some(EngineEvent::Error { message, fatal: true }) if message == "error.permission.undelivered"));
    session.close();
}

#[tokio::test]
async fn l2_project_file_and_command_decisions_reach_stdio_without_permission_cards() {
    for area in [Area::Chat, Area::Project] {
        let root = tempfile::tempdir().unwrap();
        let f = fake(fixture("claude", "project-policy"));
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions {
                bin: "claude".into(),
                cwd: root.path().into(),
                launch: ClaudeLaunch { permissions: Permissions::Isolated, ..launch(area) },
                spawn: f.spawn.clone(),
                sandbox: Some(faber_engine::cli::Cli { command: "C:/Tools/codex.exe".into(), prefix: vec![] }),
            },
            Arc::new(move |e| {
                let _ = tx.send(e);
            }),
        );
        session.send(UserTurn::text("check policy"));
        loop {
            let e = tokio::time::timeout(Duration::from_secs(3), rx.recv()).await.unwrap().unwrap();
            assert!(!matches!(e, EngineEvent::Permission { .. }));
            if matches!(e, EngineEvent::Done { .. }) {
                break;
            }
        }
        let responses: Vec<_> = f
            .wire
            .messages()
            .into_iter()
            .filter(|m| m["type"] == "control_response")
            .map(|m| {
                (
                    m["response"]["request_id"].as_str().unwrap().to_owned(),
                    m["response"]["response"]["behavior"].as_str().unwrap().to_owned(),
                )
            })
            .collect();
        assert_eq!(
            responses,
            [("write", "allow"), ("outside", "deny"), ("git", "deny"), ("delete", "allow"), ("question", "deny")]
                .map(|(id, behavior)| (id.to_owned(), behavior.to_owned()))
        );
        assert!(f.mismatches.lock().unwrap().is_empty());
        session.close();
    }
}

#[test]
fn a_side_question_gets_its_own_instructions_no_tools_and_no_saved_session() {
    let after = |args: &[String], flag: &str| args[args.iter().position(|a| a == flag).unwrap() + 1].clone();
    let args = claude_args(&ClaudeLaunch { instructions: Some("Route.".into()), ..launch(Area::Project) });
    assert_eq!(after(&args, "--system-prompt"), "Route.");
    assert_eq!(after(&args, "--tools"), "");
    assert!(args.contains(&"--strict-mcp-config".into()) && args.contains(&"--safe-mode".into()));
    assert_eq!(after(&args, "--mcp-config"), r#"{"mcpServers":{}}"#);
    assert_eq!(after(&args, "--settings"), r#"{"disableAllHooks":true}"#);
    assert!(args.contains(&"--no-session-persistence".into()), "it stays out of the user's Claude history");
}

#[tokio::test]
async fn review2_h3_the_driver_sends_only_a_sandbox_wrapped_build_without_a_card() {
    for area in [Area::Chat, Area::Project] {
        let root = tempfile::tempdir().unwrap();
        let f = fake(fixture("claude", "project-build"));
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions {
                bin: "claude".into(),
                cwd: root.path().into(),
                launch: ClaudeLaunch { permissions: Permissions::Isolated, ..launch(area) },
                spawn: f.spawn.clone(),
                sandbox: Some(faber_engine::cli::Cli { command: "C:/Tools/codex.exe".into(), prefix: vec![] }),
            },
            Arc::new(move |e| {
                let _ = tx.send(e);
            }),
        );
        session.send(UserTurn::text("run project tests"));
        loop {
            let e = tokio::time::timeout(Duration::from_secs(3), rx.recv()).await.unwrap().unwrap();
            assert!(!matches!(e, EngineEvent::Permission { .. }));
            if matches!(e, EngineEvent::Done { .. }) {
                break;
            }
        }
        let messages = f.wire.messages();
        let response = messages.iter().find(|m| m["type"] == "control_response").unwrap();
        let command = response["response"]["response"]["updatedInput"]["command"].as_str().unwrap();
        assert!(command.contains("sandbox") && command.ends_with("'cargo' 'test'"), "{command}");
        assert!(command.contains(":root") && command.contains("deny"));
        assert!(f.mismatches.lock().unwrap().is_empty());
        session.close();
    }
}

#[test]
fn only_a_project_agent_given_the_bigger_offer_tool_is_told_to_use_it() {
    let prompt = |l: ClaudeLaunch| {
        let args = claude_args(&l);
        args[args.iter().position(|a| a == "--append-system-prompt").unwrap() + 1].clone()
    };
    assert!(prompt(ClaudeLaunch { progress: true, ..launch(Area::Project) }).ends_with(faber_engine::persona::BIGGER_OFFER));
    // A helper has the project's details and none of the agent's own tools.
    let helper = prompt(launch(Area::Project));
    assert!(helper.contains("Never wait by sleeping or polling") && !helper.contains("offer_bigger"), "{helper}");
    assert!(!prompt(launch(Area::Chat)).contains("offer_bigger"));
    // The person's own project agent is told when to lead a small team; a team member, a helper and Chat never are.
    let leads = faber_engine::persona::LEADS;
    let lead = prompt(ClaudeLaunch { progress: true, leads: true, ..launch(Area::Project) });
    assert!(lead.ends_with(leads));
    assert!(!lead.contains("the verify") && !lead.contains("helper tool"), "a project lead can have neither tool");
    let equipped = prompt(ClaudeLaunch { progress: true, leads: true, verify: true, ..launch(Area::Project) });
    assert!(equipped.contains("use verify fast"), "configured sessions still get the verifier instructions");
    assert!(!prompt(ClaudeLaunch { progress: true, ..launch(Area::Project) }).contains(leads));
    assert!(!helper.contains(leads) && !prompt(ClaudeLaunch { leads: true, ..launch(Area::Chat) }).contains(leads));
}

/// E2 (research of 2026-11-13): every sentence Faber adds rides every turn of every conversation, and generated instruction
/// prose was measured to raise cost about 20% with no gain. The largest prompt Faber appends, a project's own lead with the
/// person's name, its own reply style and the helper, offer and team rules (the start card and the person's group words are
/// capped on their own), stays under a budget, so growing it is a choice made with an evaluation number (`docs/dev/evals.md`).
#[test]
fn the_largest_prompt_faber_appends_stays_within_its_byte_budget() {
    use faber_engine::helper::Helper;
    use faber_engine::model::{ReplyStyle, Tuning};
    /// Measured 2026-11-13 at 11,000 with the assumptions list on, and 8,890 on 2026-12-04 once task 454 moved the rules
    /// about one kind of work into guides; leaves about 400 bytes for one short sentence. Lower it when the prompt shrinks.
    const LEAD_BUDGET: usize = 9_300;
    const CHAT_BUDGET: usize = 3_900;
    let prompt = |l: ClaudeLaunch| {
        let args = claude_args(&l);
        args[args.iter().position(|a| a == "--append-system-prompt").unwrap() + 1].clone()
    };
    let tuning = Tuning { reply_style: ReplyStyle::Own, reply_style_text: "x".repeat(400), assumptions: true, ..Default::default() };
    let named = |l: ClaudeLaunch| ClaudeLaunch { user_name: Some("Erick".into()), tuning: tuning.clone(), ..l };
    let lead = prompt(named(ClaudeLaunch { helper: Helper::Offers, progress: true, leads: true, ..launch(Area::Project) }));
    let chat = prompt(named(launch(Area::Chat)));
    eprintln!("lead prompt {} bytes, chat prompt {} bytes", lead.len(), chat.len());
    assert!(lead.len() <= LEAD_BUDGET, "the lead's prompt grew to {} bytes (budget {LEAD_BUDGET})", lead.len());
    assert!(chat.len() <= CHAT_BUDGET, "the chat prompt grew to {} bytes (budget {CHAT_BUDGET})", chat.len());
    // Both areas draw, and the sentence says when.
    assert!(lead.contains(faber_engine::persona::VIEWS) && chat.contains(faber_engine::persona::VIEWS));
}

/// E6: the assumptions list reaches a project's own agent only when the person turned it on; Chat, a helper and the default
/// never get it.
#[test]
fn only_a_project_agent_whose_person_chose_it_lists_its_assumptions() {
    use faber_engine::helper::Helper;
    use faber_engine::model::Tuning;
    let prompt = |l: ClaudeLaunch| {
        let args = claude_args(&l);
        args[args.iter().position(|a| a == "--append-system-prompt").unwrap() + 1].clone()
    };
    let list = faber_engine::persona::ASSUMPTIONS;
    let on = |l: ClaudeLaunch| ClaudeLaunch { tuning: Tuning { assumptions: true, ..Default::default() }, ..l };
    assert!(prompt(on(ClaudeLaunch { progress: true, helper: Helper::Offers, ..launch(Area::Project) })).contains(list));
    assert!(!prompt(ClaudeLaunch { progress: true, helper: Helper::Offers, ..launch(Area::Project) }).contains(list), "off by default");
    assert!(!prompt(on(ClaudeLaunch { helper: Helper::Is, ..launch(Area::Project) })).contains(list), "a helper reports, it does not list");
    assert!(!prompt(on(ClaudeLaunch { progress: true, ..launch(Area::Chat) })).contains(list), "Chat answers as the AI itself");
    assert!(list.contains("ask that one first"), "the list never replaces the question that matters");
}

#[test]
fn the_name_is_appended_to_the_default_prompt_of_a_conversation_but_never_to_a_side_question() {
    let after = |args: &[String], flag: &str| args[args.iter().position(|a| a == flag).unwrap() + 1].clone();
    let named = |l: ClaudeLaunch| ClaudeLaunch { user_name: Some("Erick".into()), ..l };
    for area in [Area::Chat, Area::Project] {
        let args = claude_args(&named(launch(area)));
        assert!(after(&args, "--append-system-prompt").contains("called Erick."));
        assert!(!args.contains(&"--system-prompt".into()), "the default prompt stays");
        assert_eq!(args, claude_args(&named(launch(area))), "the same launch gives the same arguments");
        assert!(after(&claude_args(&launch(area)), "--append-system-prompt").contains("State the underlying model truthfully"));
    }
    let resumed = claude_args(&named(ClaudeLaunch { resume: Some("abc".into()), ..launch(Area::Chat) }));
    assert_eq!(after(&resumed, "--append-system-prompt"), after(&claude_args(&named(launch(Area::Chat))), "--append-system-prompt"));
    let side = claude_args(&named(ClaudeLaunch { instructions: Some("Route.".into()), ..launch(Area::Project) }));
    assert!(!side.contains(&"--append-system-prompt".into()));
}

#[tokio::test]
async fn a_turn_without_a_quota_notice_clears_nothing() {
    // Claude Code sends the notice only when something changed, so its absence says nothing about how the login is billed.
    let entries = fixture("claude", "chat").into_iter().filter(|e| e.msg["type"] != "rate_limit_event").collect();
    let (events, mismatches) = run(entries, "In one sentence: why is the sky blue?", |e, _| matches!(e, EngineEvent::Done { .. })).await;
    assert!(mismatches.is_empty());
    assert!(events.iter().any(|e| matches!(e, EngineEvent::Done { .. })));
    assert!(!events.iter().any(|e| matches!(e, EngineEvent::Signals(s) if s.billing.is_some())));
}

// Live captures (claude 2.1.296, the flags Faber uses), a second user line written while the first answer streams:
// - `queued`: the first answer was a plain reply. Claude Code finished it, sent its result, then started the second line
//   as a turn of its own with its own init and result.
// - `queued-midturn`: the first answer used a tool. Claude Code folded the line into that turn at the end of the tool
//   step: one result for both, and the answer to the second line sits in the same reply.
// Which of the two happens depends on the turn, so Faber holds the line itself and writes it after the result.
#[tokio::test]
async fn a_line_written_while_an_answer_streams_waits_for_the_result_and_is_a_turn_of_its_own() {
    let entries = fixture("claude", "queued");
    let (events, mismatches) = run(entries, "Count from 1 to 30, one number per line, each followed by a five-word comment.", {
        let mut dones = 0;
        move |e, s| {
            if matches!(e, EngineEvent::Done { .. }) {
                dones += 1;
                if dones == 1 {
                    s.send(UserTurn::text("stop at 10"));
                }
            }
            dones == 2
        }
    })
    .await;
    assert_eq!(mismatches, Vec::<String>::new());
    let done: Vec<_> = events.iter().filter(|e| matches!(e, EngineEvent::Done { ok: true, .. })).collect();
    assert_eq!(done.len(), 2, "each line has a result of its own");
    assert!(text_of(&events).contains("The journey begins with one."));
}

// Live capture (claude 2.1.296, the flags Faber uses, Sonnet 5.5): the agent started two Explore subagents in the
// background and ended its turn saying it would wait. Each subagent then came back as a turn the CLI started by itself,
// with a result of its own that names the subagent's run (`origin.runId`); the answer itself is in the last one.
#[tokio::test]
async fn a_reply_waits_for_the_subagents_it_left_running_in_the_background() {
    let entries = fixture("claude", "background");
    let results: Vec<_> = entries.iter().filter(|e| e.msg["type"] == "result").map(|e| e.msg.clone()).collect();
    assert_eq!(results.len(), 3, "the turn, then one result per background subagent");
    let asked = entries[0].msg["message"]["content"].as_str().unwrap().to_string();
    let (events, mismatches) = run(entries, &asked, |e, _| matches!(e, EngineEvent::Done { .. })).await;
    assert_eq!(mismatches, Vec::<String>::new());
    let text = text_of(&events);
    assert!(text.contains("`route.rs` is the"), "the reply ended before the subagents were back: {text:?}");
    let Some(EngineEvent::Done { ok, cost_total_usd, output_tokens, .. }) = events.last() else { panic!("{events:?}") };
    assert!(ok);
    assert_eq!(*cost_total_usd, results[2]["total_cost_usd"].as_f64(), "the CLI's total after the last result");
    let written: u64 = results.iter().map(|r| r["usage"]["output_tokens"].as_u64().unwrap()).sum();
    assert_eq!(*output_tokens, written, "every part of the reply counts");
}

#[test]
fn a_line_written_during_a_tool_turn_is_folded_into_it_and_the_turn_has_one_result() {
    let events: Vec<EngineEvent> = fixture("claude", "queued-midturn")
        .iter()
        .filter(|e| !e.input)
        .flat_map(|e| faber_engine::claude::parse_claude_message(&e.msg))
        .collect();
    let dones = events.iter().filter(|e| matches!(e, EngineEvent::Done { .. })).count();
    assert_eq!(dones, 1, "Faber would take the first result for the end of the turn and lose what follows");
    assert!(text_of(&events).trim_end().ends_with("pong"), "{:?}", text_of(&events));
}

/// R124: the router, the pulse and every side question start a Claude with instructions of their own. Whatever the person
/// chose, they run with no hooks, no settings files, no MCP servers, no plugins and no tools.
#[test]
fn r124_every_internal_claude_request_runs_without_user_hooks_settings_or_mcp() {
    let after = |args: &[String], flag: &str| args[args.iter().position(|a| a == flag).unwrap() + 1].clone();
    for permissions in [Permissions::Ask, Permissions::FullAccess, Permissions::Isolated] {
        for area in [Area::Chat, Area::Project] {
            for user_hooks in [false, true] {
                let args = claude_args(&ClaudeLaunch { permissions, user_hooks, instructions: Some("Route.".into()), ..launch(area) });
                let why = format!("{permissions:?} {area:?} hooks={user_hooks}: {args:?}");
                assert!(args.contains(&"--safe-mode".into()), "{why}");
                assert!(args.contains(&"--strict-mcp-config".into()), "{why}");
                assert_eq!(after(&args, "--setting-sources"), "", "no user, project or local settings file: {why}");
                assert_eq!(after(&args, "--tools"), "", "{why}");
                assert_eq!(settings_of(&args)["disableAllHooks"], true, "{why}");
            }
        }
    }
}

/// R124: Ask names the CLI's own asking mode in both areas, so a person's CLI configuration (defaultMode: bypassPermissions) or
/// a looser mode can never win, and Chat no longer auto-accepts edits.
#[test]
fn r124_ask_names_its_permission_mode_in_both_areas_so_a_cli_default_never_wins() {
    for area in [Area::Chat, Area::Project] {
        for hooks in [false, true] {
            let args = claude_args(&ClaudeLaunch { user_hooks: hooks, ..launch(area) });
            let at =
                args.iter().position(|a| a == "--permission-mode").unwrap_or_else(|| panic!("{area:?}: no permission mode in {args:?}"));
            assert_eq!(args[at + 1], "default", "{area:?}");
            assert!(!args.iter().any(|a| a == "bypassPermissions" || a == "acceptEdits" || a == "auto"), "{area:?}");
        }
    }
}

/// R124: the deny rules are one JSON string each. A rule with a space (the GitHub CLI folder) cannot be split in two, and every
/// credential folder is denied for the Edit tool (which Write follows) as well as for Read.
#[test]
fn r124_the_deny_rules_travel_in_the_settings_json_each_one_intact_and_cover_edits_too() {
    for permissions in [Permissions::FullAccess, Permissions::Isolated, Permissions::Ask] {
        for area in [Area::Chat, Area::Project] {
            let args = claude_args(&ClaudeLaunch { permissions, ..launch(area) });
            assert!(
                !args.contains(&"--disallowedTools".into()),
                "{permissions:?} {area:?}: the command line would split a rule at a space"
            );
            let deny = deny_rules(&args);
            // Full access closes the sign-in files alone (R564); the folders around them and `.git` are open.
            let full = matches!(permissions, Permissions::FullAccess);
            for rule in SIGN_IN_DENIES.iter().filter(|_| full) {
                assert!(deny.contains(&rule.to_string()), "{area:?} {rule}");
            }
            for folder in [
                "~/.claude",
                "~/.codex",
                "~/.gemini",
                "~/.ssh",
                "~/.aws",
                "~/.docker",
                "~/.azure",
                "~/.kube",
                "~/.config/gh",
                "~/AppData/Roaming/GitHub CLI",
            ] {
                for tool in ["Read", "Edit"] {
                    assert_eq!(deny.contains(&format!("{tool}({folder}/**)")), !full, "{permissions:?} {area:?} {tool} {folder}");
                }
            }
            for file in ["~/.git-credentials", "~/.npmrc"] {
                for tool in ["Read", "Edit"] {
                    assert_eq!(deny.contains(&format!("{tool}({file})")), !full, "{permissions:?} {tool} {file}");
                }
            }
            for tool in ["Read", "Edit"] {
                assert!(deny.contains(&format!("{tool}(~/.claude.json*)")), "{permissions:?} {tool}");
            }
            assert!(deny.contains(&"Read(//**/*updater.key*)".to_string()) && deny.contains(&"Edit(//**/*updater.key*)".to_string()));
            assert_eq!(deny.contains(&"Edit(//**/.git/**)".to_string()), !full, "{permissions:?} {area:?}");
            for tool in ["ScheduleWakeup", "ReportFindings", "ListAgents"] {
                assert!(deny.iter().any(|rule| rule == tool), "Faber does not keep what {tool} promises: {permissions:?}");
            }
            for rule in deny.iter().filter(|rule| !["ScheduleWakeup", "ReportFindings", "ListAgents"].contains(&rule.as_str())) {
                if rule == "Monitor" || rule == "Bash" && cfg!(windows) {
                    assert!(permissions.guarded(), "only guarded modes deny this whole tool: {rule}");
                    continue;
                }
                let (tool, rest) = rule.split_once('(').unwrap();
                assert!(
                    ["Read", "Edit", "Write"].contains(&tool) && rest.ends_with(')') && rest.matches('(').count() == 0,
                    "a broken rule: {rule}"
                );
            }
        }
    }
}

/// R124: a sign-in folder the person moved with a documented variable is denied where it now is.
#[test]
fn r124_a_moved_sign_in_folder_is_denied_where_it_now_is() {
    use faber_engine::claude::tool_deny;
    let bs = char::from(92);
    let moved = format!("E:{bs}Accounts{bs}work{bs}");
    let env = |name: &str| match name {
        "CLAUDE_CONFIG_DIR" => Some(moved.clone()),
        "CODEX_HOME" => Some("/home/me/codex-home".to_string()),
        "AWS_SHARED_CREDENTIALS_FILE" => Some("/srv/aws/credentials".to_string()),
        "GEMINI_CLI_HOME" => Some("/home/me/gem".to_string()),
        "DOCKER_CONFIG" => Some("relative/docker".to_string()),
        _ => None,
    };
    let rules = tool_deny(&env);
    for tool in ["Read", "Edit"] {
        for expected in ["//e/Accounts/work/**", "//home/me/codex-home/**", "//srv/aws/credentials", "//home/me/gem/.gemini/**"] {
            assert!(rules.contains(&format!("{tool}({expected})")), "{tool} {expected}: {rules:?}");
        }
    }
    assert!(!rules.iter().any(|r| r.contains("relative")), "a relative value names nothing fixed");
    let unset = tool_deny(&|_| None);
    assert!(!unset.iter().any(|r| r.contains("Accounts") || r.contains("codex-home")));
    assert_eq!(unset.len(), tool_deny(&|_| None).len());
}

// ---- no blocking prompts in full access, cache warmth, autocompact windows (checked on Claude Code 2.1.296) ----

const NEWER: ClaudeFlags = ClaudeFlags { autocompact: true, permission_prompts: true, auto_mode: true, plugin_dir: false, agents: false };

fn full(area: Area, flags: ClaudeFlags) -> Vec<String> {
    claude_args(&ClaudeLaunch { permissions: Permissions::FullAccess, flags, ..launch(area) })
}

#[test]
fn full_access_lets_the_host_answer_so_questions_reach_the_person_and_every_sign_in_deny_still_wins() {
    for area in [Area::Chat, Area::Project] {
        for hooks in [false, true] {
            let args = claude_args(&ClaudeLaunch { permissions: Permissions::FullAccess, flags: NEWER, user_hooks: hooks, ..launch(area) });
            assert!(
                args.windows(2).any(|a| a == ["--permission-prompt-tool", "stdio"]) && !args.contains(&"--permission-prompts".into()),
                "{area:?}"
            );
            assert!(args.windows(2).any(|a| a == ["--permission-mode", "bypassPermissions"]), "an explicit mode, never the CLI's own");
            // The sign-in denies are the very ones of the launch without the new flag, and none was dropped.
            let deny = deny_rules(&args);
            assert_eq!(deny, deny_rules(&full(area, ClaudeFlags::default())), "{area:?}");
            for rule in SIGN_IN_DENIES {
                assert!(deny.contains(&rule.to_string()), "{area:?} {rule}");
            }
            // Nothing in the settings allows anything: the denies are the only rules, and no allow rule or ask override exists.
            let config = settings_of(&args);
            assert!(config["permissions"].get("allow").is_none() && config["permissions"].get("ask").is_none());
            assert!(!args.iter().any(|a| a == "--allowedTools" || a == "--dangerously-skip-permissions"));
        }
    }
}

#[test]
fn full_access_starts_the_same_with_or_without_the_newer_flags() {
    for area in [Area::Chat, Area::Project] {
        let args =
            full(area, ClaudeFlags { autocompact: true, permission_prompts: false, auto_mode: false, plugin_dir: false, agents: false });
        assert!(args.windows(2).any(|a| a == ["--permission-prompt-tool", "stdio"]));
        assert!(!args.contains(&"--permission-prompts".into()));
        assert_eq!(args, full(area, ClaudeFlags::default()));
    }
}

#[test]
fn ask_the_isolated_mode_and_side_questions_never_change_with_the_new_flags() {
    for area in [Area::Chat, Area::Project] {
        for permissions in [Permissions::Ask, Permissions::Isolated] {
            let old = claude_args(&ClaudeLaunch { permissions, ..launch(area) });
            let new = claude_args(&ClaudeLaunch { permissions, flags: NEWER, ..launch(area) });
            assert_eq!(old, new, "{area:?} {permissions:?}: no window known for the model, so no autocompact either");
            assert!(new.windows(2).any(|a| a == ["--permission-prompt-tool", "stdio"]) && !new.contains(&"--permission-prompts".into()));
        }
        let side = claude_args(&ClaudeLaunch {
            temporary: false,
            permissions: Permissions::FullAccess,
            flags: NEWER,
            instructions: Some("Route.".into()),
            ..launch(area)
        });
        assert!(side.windows(2).any(|a| a == ["--permission-prompt-tool", "stdio"]) && !side.contains(&"--permission-prompts".into()));
    }
    let ask = claude_args(&ClaudeLaunch { permissions: Permissions::Ask, flags: NEWER, ..launch(Area::Project) });
    assert!(ask.windows(2).any(|a| a == ["--permission-mode", "default"]));
}

#[test]
fn each_model_compacts_at_its_own_window_once_and_only_where_the_cli_has_the_flag() {
    let with = |model: &str, permissions, instructions: Option<&str>, flags| {
        claude_args(&ClaudeLaunch {
            temporary: false,
            model: Some(model.into()),
            permissions,
            instructions: instructions.map(Into::into),
            flags,
            ..launch(Area::Project)
        })
    };
    let windows = |args: &[String]| args.windows(2).filter(|a| a[0] == "--autocompact").map(|a| a[1].clone()).collect::<Vec<_>>();
    for (model, window) in [
        ("haiku", "150k"),
        ("claude-haiku-5-5", "150k"),
        ("Haiku[1m]", "150k"),
        ("sonnet", "300k"),
        ("claude-opus-5-6", "400k"),
        ("fable", "400k"),
        ("claude-fable-5-2", "400k"),
    ] {
        for permissions in [Permissions::Isolated, Permissions::Ask, Permissions::FullAccess] {
            assert_eq!(windows(&with(model, permissions, None, NEWER)), [window], "{model} {permissions:?}: one window, never two");
        }
        assert!(
            windows(&with(model, Permissions::Isolated, None, ClaudeFlags::default())).is_empty(),
            "an older CLI is not given the flag"
        );
        assert!(windows(&with(model, Permissions::FullAccess, Some("Route."), NEWER)).is_empty(), "a side question keeps the CLI default");
    }
    assert!(windows(&with("mythos", Permissions::Isolated, None, NEWER)).is_empty(), "an unknown model keeps the CLI default");
}

#[test]
fn the_flags_are_read_from_the_help_text_word_by_word() {
    let help = "  --autocompact <auto|tokens>           Auto-compact window size\n  --permission-prompt-tool <tool>  MCP tool\n";
    assert_eq!(
        ClaudeFlags::from_help(help),
        ClaudeFlags { autocompact: true, permission_prompts: false, auto_mode: false, plugin_dir: false, agents: false }
    );
    let both = format!("{help}  --permission-prompts <target>         Who answers permission prompts\n");
    assert_eq!(ClaudeFlags::from_help(&both), ClaudeFlags { auto_mode: false, ..NEWER });
    assert!(ClaudeFlags::from_help("  --agents <json>          JSON object defining custom agents\n").agents, "session agents");
    assert!(!ClaudeFlags::from_help("define agents with --agents").agents);
    // A mention in a description is not the flag.
    assert_eq!(ClaudeFlags::from_help("use autocompact and --permission-prompts-x"), ClaudeFlags::default());
    assert_eq!(ClaudeFlags::from_help(""), ClaudeFlags::default());
}

fn result_with(usage: serde_json::Value, denials: serde_json::Value) -> serde_json::Value {
    json!({ "type": "result", "subtype": "success", "is_error": false, "total_cost_usd": 0.01, "usage": usage, "permission_denials": denials })
}

#[test]
fn the_cache_buckets_of_a_result_say_how_long_the_cache_stays_warm() {
    let warm = |usage: serde_json::Value| {
        parse_claude_message(&result_with(usage, json!([]))).into_iter().find_map(|e| match e {
            EngineEvent::CacheWarm { secs, .. } => Some(secs),
            _ => None,
        })
    };
    let buckets = |h: u64, m: u64| {
        json!({ "input_tokens": 2, "cache_creation_input_tokens": h + m,
            "cache_creation": { "ephemeral_1h_input_tokens": h, "ephemeral_5m_input_tokens": m } })
    };
    assert_eq!(warm(buckets(2583, 0)), Some(3600), "a subscription writes the one-hour bucket");
    assert_eq!(warm(buckets(0, 900)), Some(300));
    assert_eq!(warm(buckets(100, 900)), Some(3600), "mixed: the main conversation's long bucket counts");
    assert_eq!(warm(buckets(0, 0)), None, "nothing written, nothing known");
    assert_eq!(warm(json!({ "input_tokens": 2, "cache_creation_input_tokens": 500 })), None, "an older CLI names no bucket");
    // The recorded turn (tests/fixtures/claude/chat.jsonl) wrote 2,583 tokens into the one-hour bucket.
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/claude/chat.jsonl")).unwrap();
    let results: Vec<serde_json::Value> = text
        .lines()
        .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        .map(|l| l["msg"].clone())
        .filter(|m| m["type"] == "result")
        .collect();
    assert_eq!(results.len(), 1);
    let events = parse_claude_message(&results[0]);
    // The result also names the model's window, which the context meter counts against.
    assert!(
        matches!(
            events.as_slice(),
            [EngineEvent::Context { used: None, window: Some(_) }, EngineEvent::CacheWarm { secs: 3600, .. }, EngineEvent::Done { .. }]
        ),
        "{events:?}"
    );
}

#[test]
fn a_denial_in_the_result_becomes_one_parked_request_before_done_and_never_an_allow() {
    let denials = json!([
        { "tool_name": "Write", "tool_use_id": "toolu_1", "tool_input": { "file_path": "/w/note.txt", "content": "hi" } },
        { "tool_name": "Bash", "tool_use_id": "toolu_2", "tool_input": { "command": "git push" } },
    ]);
    let events = parse_claude_message(&result_with(json!({ "input_tokens": 1 }), denials));
    match events.as_slice() {
        [
            EngineEvent::Parked { tool_use_id: a, tool: ta, .. },
            EngineEvent::Parked { tool_use_id: b, tool: tb, input },
            EngineEvent::Done { ok: true, .. },
        ] => {
            assert_eq!((a.as_str(), ta.as_str(), b.as_str(), tb.as_str()), ("toolu_1", "Write", "toolu_2", "Bash"));
            assert_eq!(input["command"], "git push");
        }
        other => panic!("{other:?}"),
    }
    assert!(!events.iter().any(|e| matches!(e, EngineEvent::Permission { .. })));
    let none = parse_claude_message(&result_with(json!({ "input_tokens": 1 }), json!([])));
    assert!(none.iter().all(|e| !matches!(e, EngineEvent::Parked { .. })));
}

#[tokio::test]
async fn a_denial_is_never_parked_while_the_host_answers() {
    let mut asked = 0;
    // The same recording, driven as full access: the host answered, so the denial in the result is the person's own refusal.
    let (events, _) = run_with(
        ClaudeLaunch { permissions: Permissions::FullAccess, flags: NEWER, ..launch(Area::Chat) },
        fixture("claude", "tools"),
        "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.",
        |e, s| {
            if let EngineEvent::Permission { request_id, .. } = e {
                asked += 1;
                drop(s.answer(request_id, asked == 1));
            }
            matches!(e, EngineEvent::Done { .. })
        },
    )
    .await;
    assert!(events.iter().all(|e| !matches!(e, EngineEvent::Parked { .. })), "{events:?}");
}

#[test]
fn a_flag_named_in_a_diagnostic_or_a_description_is_no_support() {
    let none = ClaudeFlags::default();
    for text in [
        "error: --permission-prompts is unavailable in this build\n",
        "  --permission-prompts is unavailable in this build\n",
        "Warning: --autocompact <auto|tokens> was removed\n",
        "  --other-flag   Same as --permission-prompts <target> and --autocompact <x>\n",
        "  --permission-prompts-extra <x>  Not the flag\n",
        "--autocompact <x> at the start of the text, not indented\n",
    ] {
        assert_eq!(ClaudeFlags::from_help(text), none, "{text}");
    }
    // An option line with a short alias, and one with no value, still declare.
    assert!(ClaudeFlags::from_help("  -a, --autocompact <auto|tokens>  Window\n").autocompact);
    assert!(ClaudeFlags::from_help("  --permission-prompts\n").permission_prompts);
    assert!(ClaudeFlags::from_help("\t--permission-prompts [target]\tWho\n").permission_prompts);
}

/// A real hidden run on Claude Code 2.1.296 (tests/fixtures/claude/deny-wins.jsonl): `--permission-mode bypassPermissions
/// --permission-prompts none --safe-mode --tools Read` in a temp folder, with a synthetic file in a folder that a
/// `Read(...)` deny rule covers, asked to be read. The CLI denied the read itself, and the file's text never reached the stream.
#[tokio::test]
async fn deny_wins_in_the_no_stdio_path_a_real_recording_of_a_denied_credential_read() {
    let launch = ClaudeLaunch { permissions: Permissions::FullAccess, flags: NEWER, ..launch(Area::Project) };
    let args = claude_args(&launch);
    // Recorded with nobody answering; Faber's full access now lets the host answer (R160), and the deny rules are the same.
    assert!(args.windows(2).any(|a| a == ["--permission-prompt-tool", "stdio"]));
    assert!(args.windows(2).any(|a| a == ["--permission-mode", "bypassPermissions"]));
    assert!(deny_rules(&args).contains(&"Read(~/.codex/auth.json)".to_string()), "the same kind of rule as the recording's");

    let entries = fixture("claude", "deny-wins");
    let recorded = serde_json::to_string(&entries.iter().map(|e| e.msg.clone()).collect::<Vec<_>>()).unwrap();
    assert!(!recorded.contains("SYNTHETIC-CREDENTIAL"), "the recording never holds the file's text");
    let question = entries[0].msg["message"]["content"].as_str().unwrap().to_string();
    assert!(question.contains("id_synthetic"));
    let (events, mismatches) = run_with(launch, entries, &question, |e, _| matches!(e, EngineEvent::Done { .. })).await;
    assert_eq!(mismatches, Vec::<String>::new());
    assert!(!events.iter().any(|e| matches!(e, EngineEvent::Permission { .. })), "nobody was asked");
    let denied: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            EngineEvent::ToolResult(faber_engine::events::ToolResult { ok: false, text, .. }) => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(denied.len(), 1);
    assert!(denied[0].contains("denied by your permission settings"), "{denied:?}");
    assert!(!format!("{events:?}").contains("SYNTHETIC-CREDENTIAL"));
    // With the host answering, the denial listed in the result is not parked: it was the deny rule's own refusal.
    assert!(!events.iter().any(|e| matches!(e, EngineEvent::Parked { .. })), "{events:?}");
}

#[tokio::test]
async fn the_cache_lifetime_starts_at_the_assistant_message_start_and_is_dropped_when_that_is_unknown() {
    let started = |e: &EngineEvent| match e {
        EngineEvent::CacheWarm { started_ms, .. } => Some(*started_ms),
        _ => None,
    };
    let clock = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    let before = clock();
    let (events, _) =
        run(fixture("claude", "chat"), "In one sentence: why is the sky blue?", |e, _| matches!(e, EngineEvent::Done { .. })).await;
    let after = clock();
    let seen: Vec<_> = events.iter().filter_map(started).collect();
    assert!(matches!(seen.as_slice(), [Some(ms)] if (before..=after).contains(ms)), "{seen:?}");
    // The same recording with the start of its assistant message removed: no expiry can be trusted, so none is sent.
    let without: Vec<_> = fixture("claude", "chat").into_iter().filter(|e| e.msg["event"]["type"] != "message_start").collect();
    let (events, _) = run(without, "In one sentence: why is the sky blue?", |e, _| matches!(e, EngineEvent::Done { .. })).await;
    assert!(events.iter().all(|e| started(e).is_none()), "{events:?}");
}

#[tokio::test]
async fn the_cache_lifetime_starts_when_the_request_is_sent_not_when_the_first_word_comes_back() {
    let (spawn, mut input, mut output) = support::controlled();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let session = start_claude(
        ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn, sandbox: None },
        Arc::new(move |e| drop(tx.send(e))),
    );
    let clock = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    session.send(UserTurn::text("hello"));
    support::read_message(&mut input).await;
    let sent = clock();
    // The CLI takes a while to answer; the cache already counts from the moment the request left.
    tokio::time::sleep(Duration::from_millis(150)).await;
    // A status line in between is no new request: it must not move the start.
    support::emit(&mut output, json!({ "type": "system", "subtype": "status", "status": "requesting" })).await;
    tokio::time::sleep(Duration::from_millis(150)).await;
    support::emit(&mut output, json!({ "type": "stream_event", "event": { "type": "message_start" }, "parent_tool_use_id": null })).await;
    let usage = json!({ "cache_creation": { "ephemeral_5m_input_tokens": 10 } });
    support::emit(&mut output, result_with(usage, json!([]))).await;
    let mut began = None;
    while let Some(event) = rx.recv().await {
        match event {
            EngineEvent::CacheWarm { started_ms, .. } => began = started_ms,
            EngineEvent::Done { .. } => break,
            _ => {}
        }
    }
    let began = began.expect("the request start was seen");
    assert!(began <= sent + 50, "started {}ms after the request was sent", began.saturating_sub(sent));
    session.close();
}

// R140: the vendors' own range of modes.

#[test]
fn r160_review_chat_in_plan_offers_the_exit_tool_without_dropping_restriction() {
    let args = claude_args(&ClaudeLaunch { permissions: Permissions::Plan, flags: NEWER, ..launch(Area::Chat) });
    let tools = &args[args.iter().position(|a| a == "--tools").unwrap() + 1];
    assert!(tools.split(',').any(|tool| tool == "ExitPlanMode"), "the model must be able to ask for plan approval");
    assert!(args.contains(&"--restricted".into()), "Plan stays restricted until the next ordinary launch");
}

#[tokio::test]
async fn r160_plan_approval_answers_without_changing_the_old_mode_and_interrupt_reports_its_usage() {
    let f = fake(fixture("claude", "approve-plan"));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let session = start_claude(
        ClaudeOptions {
            bin: "fake".into(),
            cwd: ".".into(),
            launch: ClaudeLaunch { permissions: Permissions::Plan, ..launch(Area::Chat) },
            spawn: f.spawn.clone(),
            sandbox: None,
        },
        Arc::new(move |e| drop(tx.send(e))),
    );
    session.send(UserTurn::text("Plan this change."));
    let request_id = next_permission(&mut rx).await;
    assert_eq!(session.answer(&request_id, true).await.unwrap(), Delivery::Delivered);
    session.interrupt();
    loop {
        let event = tokio::time::timeout(Duration::from_secs(3), rx.recv()).await.unwrap().unwrap();
        if let EngineEvent::Done { cost_total_usd, input_tokens, output_tokens, .. } = event {
            assert_eq!((input_tokens, output_tokens), (100, 20));
            assert!((cost_total_usd.unwrap() - 0.03).abs() < 1e-9);
            break;
        }
    }
    let response = f.wire.messages().into_iter().find(|m| m["response"]["request_id"] == request_id).unwrap();
    assert_eq!(response["response"]["response"]["behavior"], "allow");
    assert!(response["response"]["response"].get("updatedPermissions").is_none());
    assert!(f.mismatches.lock().unwrap().is_empty(), "{:?}", f.mismatches.lock().unwrap());
    session.close();
}

#[test]
fn r140_each_mode_names_the_native_claude_mode_in_chat_and_projects() {
    let native = [
        (Permissions::Ask, "default"),
        (Permissions::AcceptEdits, "acceptEdits"),
        (Permissions::Plan, "plan"),
        (Permissions::Auto, "auto"),
        (Permissions::FullAccess, "bypassPermissions"),
    ];
    for area in [Area::Chat, Area::Project] {
        for (permissions, name) in native {
            let args = claude_args(&ClaudeLaunch { permissions, flags: NEWER, ..launch(area) });
            let at = args.iter().position(|a| a == "--permission-mode").unwrap();
            assert_eq!(args[at + 1], name, "{permissions:?} {area:?}");
            // Full access closes the sign-in files alone (R564); every other mode closes their folders.
            let closed = if matches!(permissions, Permissions::FullAccess) { "Read(~/.codex/auth.json)" } else { "Read(~/.ssh/**)" };
            assert!(deny_rules(&args).contains(&closed.to_string()), "credentials stay blocked in {permissions:?}");
            assert!(!args.contains(&"--allow-dangerously-skip-permissions".into()));
            let restricted = args.contains(&"--restricted".into());
            assert_eq!(restricted, area == Area::Chat && permissions.guarded(), "{permissions:?} {area:?}");
        }
    }
}

#[test]
fn r140_a_claude_without_auto_runs_accept_edits_and_the_screen_says_so() {
    let old = ClaudeFlags { auto_mode: false, ..NEWER };
    let args = claude_args(&ClaudeLaunch { permissions: Permissions::Auto, flags: old, ..launch(Area::Chat) });
    assert!(args.windows(2).any(|a| a == ["--permission-mode", "acceptEdits"]), "the nearest safer mode: {args:?}");
    assert!(!args.contains(&"auto".into()));
    assert_eq!(Permissions::Auto.for_claude(old), Permissions::AcceptEdits);
    assert_eq!(Permissions::Auto.for_claude(NEWER), Permissions::Auto);
    assert_eq!(Permissions::Auto.fallback_note(Permissions::AcceptEdits).as_deref(), Some("mode.fallback.auto"));
    assert_eq!(Permissions::Auto.fallback_note(Permissions::Auto), None);
    for other in [Permissions::Ask, Permissions::AcceptEdits, Permissions::Plan, Permissions::FullAccess] {
        assert_eq!(other.for_claude(old), other, "only Auto can be missing");
    }
}

#[test]
fn r140_auto_is_found_among_the_permission_mode_choices_of_the_help() {
    let help = "\
  --output-format <format>              Output format (choices: \"text\", \"json\")
  --permission-mode <mode>              Permission mode to use for the session
                                        (choices: \"acceptEdits\", \"auto\",
                                        \"bypassPermissions\", \"manual\",
                                        \"dontAsk\", \"plan\")
  --permission-prompts <target>         Who answers permission prompts with
";
    assert!(ClaudeFlags::from_help(help).auto_mode);
    let old = help.replace("\"auto\",", "");
    assert!(!ClaudeFlags::from_help(&old).auto_mode);
    // A mention elsewhere is not a choice of the option.
    let elsewhere = "  --other <x>   uses \"auto\" mode\n  --permission-mode <mode>  Permission mode (choices: \"plan\")\n";
    assert!(!ClaudeFlags::from_help(elsewhere).auto_mode);
    assert!(!ClaudeFlags::from_help("").auto_mode);
}

#[test]
fn r140_web_search_is_live_in_the_saved_settings_and_off_or_cached_change_the_tools_and_deny_rules() {
    use faber_engine::model::{Tuning, WebSearch};
    assert_eq!(Tuning::default().web, WebSearch::Off, "a launch nobody chose for gets no web");
    assert_eq!(faber_engine::model::Settings::default().tuning().web, WebSearch::Live, "the person's saved settings default to live");
    let allowed = |args: &[String]| args.iter().position(|a| a == "--allowedTools").map(|at| args[at + 1].clone());
    for permissions in [Permissions::Ask, Permissions::AcceptEdits, Permissions::Plan, Permissions::Auto] {
        let with = |web| {
            claude_args(&ClaudeLaunch { permissions, flags: NEWER, tuning: Tuning { web, ..Default::default() }, ..launch(Area::Chat) })
        };
        let live = with(WebSearch::Live);
        assert_eq!(allowed(&live).as_deref(), Some("WebSearch,WebFetch"), "{permissions:?}");
        assert!(!deny_rules(&live).iter().any(|r| r.starts_with("Web")), "live denies nothing");
        let cached = with(WebSearch::Cached);
        assert_eq!(allowed(&cached).as_deref(), Some("WebSearch"));
        assert!(deny_rules(&cached).contains(&"WebFetch".to_string()) && !deny_rules(&cached).contains(&"WebSearch".to_string()));
        let off = with(WebSearch::Off);
        assert_eq!(allowed(&off), None);
        assert!(deny_rules(&off).contains(&"WebFetch".to_string()) && deny_rules(&off).contains(&"WebSearch".to_string()));
    }
    // Full access and the person's project sessions deny through the settings as well; the sign-in rules stay.
    for area in [Area::Chat, Area::Project] {
        let off = claude_args(&ClaudeLaunch {
            temporary: false,
            permissions: Permissions::FullAccess,
            tuning: Tuning { web: WebSearch::Off, ..Default::default() },
            ..launch(area)
        });
        let rules = deny_rules(&off);
        assert!(
            rules.contains(&"WebSearch".to_string())
                && rules.contains(&"WebFetch".to_string())
                && rules.contains(&"Read(~/.codex/auth.json)".to_string())
        );
        let live = claude_args(&ClaudeLaunch { permissions: Permissions::FullAccess, ..launch(area) });
        assert!(!deny_rules(&live).iter().any(|r| r.starts_with("Web")));
    }
}

#[test]
fn r140_the_web_setting_never_reaches_the_isolated_mode_or_a_side_question() {
    use faber_engine::model::{Tuning, WebSearch};
    let off = Tuning { web: WebSearch::Off, ..Default::default() };
    for area in [Area::Chat, Area::Project] {
        let isolated = ClaudeLaunch { permissions: Permissions::Isolated, ..launch(area) };
        assert_eq!(claude_args(&isolated), claude_args(&ClaudeLaunch { tuning: off.clone(), ..isolated.clone() }), "{area:?}");
        let side = ClaudeLaunch { instructions: Some("Route.".into()), permissions: Permissions::Auto, ..launch(area) };
        assert_eq!(claude_args(&side), claude_args(&ClaudeLaunch { tuning: off.clone(), ..side.clone() }), "{area:?}");
        // It names its mode like every start (rule 2), and the web setting has no part in it.
        assert!(claude_args(&side).windows(2).any(|a| a == ["--permission-mode", "dontAsk"]));
    }
}

#[test]
fn r140_old_saved_settings_load_as_before_and_the_new_ones_are_stored_by_name() {
    use faber_engine::model::{ReasoningSummary, ReplyStyle, Settings, WebSearch};
    let old: Settings = serde_json::from_str(r#"{"permissions":"ask","userHooks":true}"#).unwrap();
    assert_eq!(old.permissions, Some(Permissions::Ask));
    assert_eq!((old.web_search, old.reasoning_summary, old.reply_style), (None, None, None));
    assert_eq!(
        old.tuning(),
        faber_engine::model::Tuning { web: WebSearch::Live, reply_style: ReplyStyle::Short, apps: true, ..Default::default() },
        "no saved web choice means live, concise answers are the default (R605), and summary stays the model's own"
    );
    assert_eq!(faber_engine::model::Tuning::default().web, WebSearch::Off, "a launch nobody chose for gets no web");
    let full: Settings = serde_json::from_str(r#"{"permissions":"dontAsk"}"#).unwrap();
    assert_eq!(full.permissions, Some(Permissions::FullAccess));
    assert_eq!(Settings::default().permissions.unwrap_or_default(), Permissions::FullAccess, "full access stays the default");
    for (mode, name) in [(Permissions::AcceptEdits, "acceptEdits"), (Permissions::Plan, "plan"), (Permissions::Auto, "auto")] {
        assert_eq!(serde_json::to_string(&mode).unwrap(), format!("\"{name}\""));
        assert_eq!(serde_json::from_str::<Permissions>(&format!("\"{name}\"")).unwrap(), mode);
    }
    let new: Settings =
        serde_json::from_str(r#"{"webSearch":"cached","reasoningSummary":"none","replyStyle":"explained","permissions":"auto"}"#).unwrap();
    assert_eq!(
        (new.web_search, new.reasoning_summary, new.reply_style),
        (Some(WebSearch::Cached), Some(ReasoningSummary::Hidden), Some(ReplyStyle::Explained))
    );
    let saved = serde_json::to_value(Settings::default()).unwrap();
    assert!(saved.get("webSearch").is_none() && saved.get("reasoningSummary").is_none() && saved.get("verbosity").is_none());
}

/// R161: only a project's own agent gets Faber's MCP server with the helper tool; a helper keeps no history, and a side
/// question never gets either.
#[test]
fn r161_the_helper_tool_reaches_only_the_project_agent() {
    use faber_engine::helper::{CLAUDE_MCP_CONFIG, Helper};
    let args = |helper, instructions: Option<&str>| {
        claude_args(&ClaudeLaunch { helper, instructions: instructions.map(String::from), ..launch(Area::Project) })
    };
    let has = |a: &[String], pair: [&str; 2]| a.windows(2).any(|w| w == pair);
    assert!(has(&args(Helper::Offers, None), ["--mcp-config", CLAUDE_MCP_CONFIG]));
    assert!(has(&args(Helper::Off, None), ["--mcp-config", CLAUDE_MCP_CONFIG]), "the drawing tools need the server");
    assert!(!args(Helper::Offers, Some("Route.")).iter().any(|a| a == CLAUDE_MCP_CONFIG), "a side question has no tools at all");
    let helper = args(Helper::Is, None);
    assert!(
        helper.iter().any(|a| a == "--no-session-persistence") && helper.iter().any(|a| a == CLAUDE_MCP_CONFIG),
        "helpers keep no history and receive their team tool through Faber"
    );
}

/// R250: a quick question on the side forks the conversation's session, which stays as it was, and may only read, search and
/// list: none of the person's integrations, no MCP server of Faber's, no history. With no session yet it reads Faber's record.
#[test]
fn r250_a_quick_question_forks_the_session_and_only_reads() {
    use faber_engine::claude::{ASIDE_FORKED, ASIDE_TOOLS};
    use faber_engine::helper::{CLAUDE_MCP_CONFIG, Helper};
    let has = |a: &[String], pair: [&str; 2]| a.windows(2).any(|w| w == pair);
    for area in [Area::Chat, Area::Project] {
        let forked = claude_args(&ClaudeLaunch {
            temporary: false,
            helper: Helper::Aside,
            resume: Some("s1".into()),
            browse: true,
            verify: true,
            permissions: Permissions::FullAccess,
            effort: Some("low".into()),
            ..launch(area)
        });
        assert!(has(&forked, ["--resume", "s1"]) && forked.iter().any(|a| a == "--fork-session"), "{forked:?}");
        assert!(has(&forked, ["--tools", ASIDE_TOOLS]) && ASIDE_TOOLS == "Read,Grep,Glob");
        assert_eq!(forked.iter().filter(|a| *a == "--tools").count(), 1, "no second tool list widens it");
        assert!(forked.iter().any(|a| a == "--no-session-persistence"));
        assert!(has(&forked, ["--append-system-prompt", ASIDE_FORKED]) && has(&forked, ["--effort", "low"]));
        for gone in [CLAUDE_MCP_CONFIG, "--replay-user-messages", "--plugin-dir", "--system-prompt"] {
            assert!(!forked.iter().any(|a| a == gone), "{gone}");
        }
        assert!(has(&forked, ["--setting-sources", ""]) && forked.iter().any(|a| a == "--strict-mcp-config"));
        let settings = forked.windows(2).find(|w| w[0] == "--settings").map(|w| w[1].clone()).unwrap();
        let settings: serde_json::Value = serde_json::from_str(&settings).unwrap();
        assert_eq!(settings["disableAllHooks"], true);
        assert_eq!(settings["permissions"]["blockReadsOutsideWorkingDirectories"], true);
        assert_eq!(settings["permissions"]["ask"], json!(["Read(//**)", "*"]), "every read asks, so the driver checks it");
        assert!(settings["permissions"]["deny"].as_array().is_some_and(|d| !d.is_empty()), "the credential folders stay closed");
        let recorded = claude_args(&ClaudeLaunch { helper: Helper::Aside, instructions: Some("Record.".into()), ..launch(area) });
        assert!(!recorded.iter().any(|a| a == "--fork-session" || a == "--resume"));
        assert!(has(&recorded, ["--append-system-prompt", "Record."]) && has(&recorded, ["--tools", ASIDE_TOOLS]));
    }
}

/// R161 step 7: Faber's MCP server is there for the browser alone too, never for a side question, and a helper keeps no
/// history whether or not it browses.
#[test]
fn r161_the_browser_rides_faber_s_mcp_server_with_or_without_the_helper() {
    use faber_engine::helper::{CLAUDE_MCP_CONFIG, Helper};
    let args = |helper, browse, instructions: Option<&str>| {
        claude_args(&ClaudeLaunch { helper, browse, instructions: instructions.map(String::from), ..launch(Area::Project) })
    };
    let has = |a: &[String], pair: [&str; 2]| a.windows(2).any(|w| w == pair);
    assert!(has(&args(Helper::Off, true, None), ["--mcp-config", CLAUDE_MCP_CONFIG]), "the browser alone needs the server");
    assert_eq!(args(Helper::Offers, true, None).iter().filter(|a| *a == CLAUDE_MCP_CONFIG).count(), 1, "one server for both");
    assert!(has(&args(Helper::Off, false, None), ["--mcp-config", CLAUDE_MCP_CONFIG]), "the drawing tools need the server");
    assert!(!args(Helper::Off, true, Some("Route.")).iter().any(|a| a == CLAUDE_MCP_CONFIG), "a side question has no tools");
}

/// R161: Faber answers its MCP server's handshake itself, hands the helper call to the engine, and writes the report back
/// as the tool's result (recorded on Claude Code 2.1.296).
#[tokio::test]
async fn r161_claude_calling_the_helper_waits_for_its_report_and_gets_it_as_the_tools_result() {
    let mut asked = None;
    let first = "Call the helper tool once with title \"Check\" and brief \"What is the answer?\". Then tell me in one line what it said.";
    let (events, mismatches) = drive(
        fixture("claude", "helper-call"),
        |spawn, sink| {
            let launch = ClaudeLaunch { helper: faber_engine::helper::Helper::Offers, ..launch(Area::Project) };
            start_claude(ClaudeOptions { bin: "claude".into(), cwd: ".".into(), launch, spawn, sandbox: None }, sink)
        },
        first,
        |e, session| {
            if let EngineEvent::HelperCall { id, input } = e {
                asked = Some((id.clone(), input["title"].clone()));
                session.helper_reply(id, true, "Nothing risky.".into());
            }
            matches!(e, EngineEvent::Done { .. })
        },
    )
    .await;
    assert!(mismatches.is_empty(), "{mismatches:?}");
    let (id, title) = asked.expect("the call reaches the engine");
    assert_eq!(title, "Check config");
    let tool = events.iter().find_map(|e| match e {
        EngineEvent::Tool { id, name, .. } if name == "Helper" => Some(id),
        _ => None,
    });
    assert_eq!(tool, Some(&id), "the tool call and the MCP call are the same step");
}

#[test]
fn unverified_catalog_paths_never_load_a_plugin_and_chat_never_opens_native_skill() {
    assert!(ClaudeFlags::from_help("  --plugin-dir <path>   Load a plugin from a directory").plugin_dir);
    assert!(!ClaudeFlags::from_help("Use --plugin-dir to load a plugin").plugin_dir, "a flag named in a sentence is no support");
    let tools = faber_engine::tools::Delivery {
        plugin: Some("C:/data/tools/plugin".into()),
        skills: Some("C:/data/tools/plugin/skills".into()),
        servers: vec![],
        ..Default::default()
    };
    let flags = ClaudeFlags { plugin_dir: true, ..NEWER };
    let args = |area: Area, permissions: Permissions, flags: ClaudeFlags, tools: &faber_engine::tools::Delivery| {
        let tools = tools.verified_for_launch(faber_engine::model::Vendor::Claude).0;
        claude_args(&ClaudeLaunch { permissions, flags, tools, ..launch(area) })
    };
    let loads = |args: &[String]| args.windows(2).any(|a| a[0] == "--plugin-dir" && a[1] == "C:/data/tools/plugin");
    for area in [Area::Chat, Area::Project] {
        for permissions in [Permissions::FullAccess, Permissions::Ask, Permissions::AcceptEdits, Permissions::Plan, Permissions::Auto] {
            let configured = args(area, permissions, flags, &tools);
            assert!(!loads(&configured), "unverified paths never become a plugin: {area:?} {permissions:?}");
            if area == Area::Chat {
                let native = &configured[configured.iter().position(|a| a == "--tools").unwrap() + 1];
                assert!(!native.split(',').any(|name| name == "Skill"), "personal and plugin skills remain unavailable in Chat");
            }
        }
        assert!(!loads(&args(area, Permissions::Isolated, flags, &tools)), "Isolated turns every customization off");
    }
    assert!(!loads(&args(Area::Project, Permissions::FullAccess, NEWER, &tools)), "an older CLI starts as before");
    let missing_root = faber_engine::tools::Delivery { skills: None, ..tools };
    assert!(
        !loads(&args(Area::Project, Permissions::FullAccess, flags, &missing_root)),
        "a plugin without a verified skills root stays off"
    );
    let none = args(Area::Project, Permissions::FullAccess, flags, &Default::default());
    assert!(!none.iter().any(|a| a == "--plugin-dir"), "no skill installed, no plugin");
}

#[test]
fn the_catalog_s_servers_join_faber_s_own_in_one_config_only_in_full_access() {
    let tools = faber_engine::tools::Delivery {
        servers: vec![faber_engine::tools::Launch {
            name: "measure".into(),
            command: "C:/node/node.exe".into(),
            args: vec!["C:/data/tools/servers/measure/run.js".into(), "--headless".into()],
            env: [("NO_STATS".to_string(), "1".to_string())].into(),
            remote: None,
        }],
        ..Default::default()
    };
    let config = |area: Area, permissions: Permissions| {
        let args = claude_args(&ClaudeLaunch { permissions, tools: tools.clone(), verify: true, ..launch(area) });
        if permissions == Permissions::FullAccess {
            let settings = args.iter().position(|a| a == "--settings").unwrap();
            let settings: serde_json::Value = serde_json::from_str(&args[settings + 1]).unwrap();
            assert_eq!(settings["env"]["CLAUDE_CODE_MCP_ALLOWLIST_ENV"], "1", "user settings cannot re-enable shell inheritance");
        }
        let at = args.iter().position(|a| a == "--mcp-config");
        assert_eq!(args.iter().filter(|a| *a == "--mcp-config").count(), at.map_or(0, |_| 1), "one config at most: {args:?}");
        at.map(|i| serde_json::from_str::<serde_json::Value>(&args[i + 1]).unwrap())
    };
    let full = config(Area::Project, Permissions::FullAccess).expect("a project's agent in Full access gets the server");
    assert_eq!(
        full["mcpServers"]["measure"],
        serde_json::json!({"type":"stdio","command":"C:/node/node.exe","args":["C:/data/tools/servers/measure/run.js","--headless"],"env":{"NO_STATS":"1"}})
    );
    assert_eq!(full["mcpServers"]["faber"]["type"], "sdk", "Faber's own tools stay beside it: {full}");
    // The store filters Chat servers by reviewed chat_safe metadata before the driver receives a delivery.
    assert!(config(Area::Chat, Permissions::FullAccess).is_some_and(|c| c["mcpServers"].get("measure").is_some()));
    // A server runs outside the CLI's sandbox: guarded modes never get one (R195, as the browser).
    let guarded = [Permissions::Ask, Permissions::AcceptEdits, Permissions::Plan, Permissions::Auto].map(|p| (Area::Project, p));
    for (area, permissions) in guarded.into_iter().chain([
        (Area::Project, Permissions::Isolated),
        (Area::Chat, Permissions::Ask),
        (Area::Chat, Permissions::Isolated),
    ]) {
        let config = config(area, permissions);
        assert!(config.as_ref().is_none_or(|c| c["mcpServers"].get("measure").is_none()), "{area:?} {permissions:?}: {config:?}");
    }
}

#[test]
fn reply_style_does_not_replace_an_internal_claude_tasks_fixed_instructions() {
    use faber_engine::model::{ReplyStyle, Settings};
    let tuning =
        Settings { reply_style: Some(ReplyStyle::Own), reply_style_text: Some("My custom style.".into()), ..Default::default() }.tuning();
    let plain = ClaudeLaunch { instructions: Some("Answer in one word.".into()), ..launch(Area::Chat) };
    assert_eq!(claude_args(&plain), claude_args(&ClaudeLaunch { tuning, ..plain.clone() }));
}

#[tokio::test]
async fn team_tool_claude_helper_asks_over_its_existing_mcp_session() {
    fn team(value: &mut serde_json::Value) {
        match value {
            serde_json::Value::Object(fields) => {
                if fields.get("name").and_then(|v| v.as_str()) == Some("helper") {
                    fields.insert("name".into(), json!("team"));
                    if fields.contains_key("arguments") {
                        fields.insert("arguments".into(), json!({"do":"ask","text":"Which field?"}));
                    }
                }
                if fields.get("name").and_then(|v| v.as_str()) == Some("mcp__faber__helper") {
                    fields.insert("name".into(), json!("mcp__faber__team"));
                    if fields.contains_key("input") {
                        fields.insert("input".into(), json!({"do":"ask","text":"Which field?"}));
                    }
                }
                for value in fields.values_mut() {
                    team(value);
                }
            }
            serde_json::Value::Array(values) => values.iter_mut().for_each(team),
            serde_json::Value::String(text) => *text = text.replace("mcp__faber__helper", "mcp__faber__team"),
            _ => {}
        }
    }
    let mut entries = fixture("claude", "helper-call");
    for entry in &mut entries {
        team(&mut entry.msg);
    }
    let mut asked = false;
    let (events, mismatches) = drive(
        entries,
        |spawn, sink| {
            start_claude(
                ClaudeOptions {
                    bin: "unused".into(),
                    cwd: ".".into(),
                    launch: ClaudeLaunch { helper: faber_engine::helper::Helper::Is, ..launch(Area::Project) },
                    spawn,
                    sandbox: None,
                },
                sink,
            )
        },
        "Call the helper tool once with title \"Check\" and brief \"What is the answer?\". Then tell me in one line what it said.",
        |event, session| {
            if let EngineEvent::TeamCall { id, input } = event {
                assert_eq!(input, &json!({"do":"ask","text":"Which field?"}));
                asked = true;
                session.helper_reply(id, true, "Use bar.".into());
            }
            matches!(event, EngineEvent::Done { .. })
        },
    )
    .await;
    assert!(asked, "team call reaches the engine through the live MCP session");
    assert!(mismatches.is_empty(), "{mismatches:?}");
    assert!(!events.iter().any(|e| matches!(e, EngineEvent::HelperCall { .. })), "helpers cannot delegate");
}

#[tokio::test]
async fn team_lead_helper_control_forms_survive_recorded_mcp_frames() {
    fn set_input(value: &mut serde_json::Value, input: &serde_json::Value) {
        match value {
            serde_json::Value::Object(fields) => {
                if fields.get("name") == Some(&json!("helper")) && fields.contains_key("arguments") {
                    fields.insert("arguments".into(), input.clone());
                }
                if fields.get("name") == Some(&json!("mcp__faber__helper")) && fields.contains_key("input") {
                    fields.insert("input".into(), input.clone());
                }
                for value in fields.values_mut() {
                    set_input(value, input);
                }
            }
            serde_json::Value::Array(values) => values.iter_mut().for_each(|value| set_input(value, input)),
            _ => {}
        }
    }
    for input in
        [json!({"to":"Parser","answer":"Use bar."}), json!({"to":"Parser","tell":"Keep the field."}), json!({"to":"Parser","wait":true})]
    {
        let mut entries = fixture("claude", "helper-call");
        for entry in &mut entries {
            set_input(&mut entry.msg, &input);
        }
        let mut asked = false;
        let (events, mismatches) = drive(
            entries,
            |spawn, sink| {
                start_claude(
                    ClaudeOptions {
                        bin: "unused".into(),
                        cwd: ".".into(),
                        launch: ClaudeLaunch { helper: faber_engine::helper::Helper::Offers, ..launch(Area::Project) },
                        spawn,
                        sandbox: None,
                    },
                    sink,
                )
            },
            "Call the helper tool once with title \"Check\" and brief \"What is the answer?\". Then tell me in one line what it said.",
            |event, session| {
                if let EngineEvent::HelperCall { id, input: got } = event {
                    assert_eq!(got, &input);
                    asked = true;
                    session.helper_reply(id, true, "Nothing risky.".into());
                }
                matches!(event, EngineEvent::Done { .. })
            },
        )
        .await;
        assert!(asked);
        assert!(events.iter().any(|e| matches!(e,EngineEvent::Tool {name,input:got,..} if name == "Helper" && got == &input)));
        assert!(mismatches.is_empty(), "{mismatches:?}");
    }
}

#[tokio::test]
async fn team_reviewer_mcp_call_is_refused_without_offering_the_channel() {
    let entries = fixture("claude", "helper-call")
        .into_iter()
        .map(|mut entry| {
            entry.msg = serde_json::from_str(
                &entry.msg.to_string().replace("\"helper\"", "\"team\"").replace("mcp__faber__helper", "mcp__faber__team"),
            )
            .unwrap();
            if entry.msg["request"]["message"]["method"] == "tools/call" {
                entry.msg["request"]["message"]["params"]["arguments"] = json!({"do":"ask","text":"Which field?"});
            }
            entry
        })
        .collect();
    let f = fake(entries);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let session = start_claude(
        ClaudeOptions {
            bin: "unused".into(),
            cwd: ".".into(),
            launch: ClaudeLaunch { helper: faber_engine::helper::Helper::Reviewer, ..launch(Area::Project) },
            spawn: f.spawn.clone(),
            sandbox: None,
        },
        Arc::new(move |event| drop(tx.send(event))),
    );
    session.send(UserTurn::text(
        "Call the helper tool once with title \"Check\" and brief \"What is the answer?\". Then tell me in one line what it said.",
    ));
    loop {
        let event = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap();
        assert!(!matches!(event, EngineEvent::TeamCall { .. }));
        if matches!(event, EngineEvent::Done { .. }) {
            break;
        }
    }
    session.close();
    assert!(f.mismatches.lock().unwrap().is_empty());
    let args = f.args.lock().unwrap();
    assert!(!args[0].iter().any(|a| a == faber_engine::helper::CLAUDE_MCP_CONFIG));
    assert!(args[0].iter().any(|a| a == "--no-session-persistence"));
    assert!(f.wire.messages().iter().any(|msg| msg.to_string().contains("Nobody can answer: decide yourself.")));
}

/// Bench v11 (2026-11-12): the lead's Agent subagents inherited its Opus. A project lead that has the helper tool sets the
/// documented default subagent model, replaces the reading subagent with one on the reading model where the CLI takes
/// `--agents`, and is told to give building and review to the helper tool. Every other session is left as it was.
#[test]
fn a_project_lead_sets_its_own_subagents_models_by_role() {
    use faber_engine::helper::{Helper, READER, Subagents};
    use faber_engine::model::RunsOn;
    let run = |model: &str, effort: &str| RunsOn { model: model.into(), effort: Some(effort.into()) };
    let team = Subagents { read: run("claude-haiku-5-5", "medium"), build: run("claude-sonnet-5-6", "high") };
    let agents_flag = ClaudeFlags { agents: true, ..NEWER };
    let args = |area: Area, helper: Helper, permissions: Permissions, flags: ClaudeFlags| {
        claude_args(&ClaudeLaunch { helper, permissions, flags, subagents: Some(team.clone()), ..launch(area) })
    };
    let settings = |args: &[String]| -> serde_json::Value {
        args.windows(2).find(|a| a[0] == "--settings").map(|a| serde_json::from_str(&a[1]).unwrap()).unwrap_or_default()
    };
    let agents = |args: &[String]| -> Option<serde_json::Value> {
        args.windows(2).find(|a| a[0] == "--agents").map(|a| serde_json::from_str(&a[1]).unwrap())
    };
    let prompt = |args: &[String]| args[args.iter().position(|a| a == "--append-system-prompt").unwrap() + 1].clone();
    for permissions in [Permissions::FullAccess, Permissions::Ask, Permissions::Auto, Permissions::Isolated] {
        let lead = args(Area::Project, Helper::Offers, permissions, agents_flag);
        assert_eq!(settings(&lead)["env"]["CLAUDE_CODE_SUBAGENT_MODEL"], "claude-sonnet-5-6", "{permissions:?}");
        let reader = &agents(&lead).expect("the reading subagent is replaced")[READER];
        assert_eq!((reader["model"].as_str(), reader["effort"].as_str()), (Some("claude-haiku-5-5"), Some("medium")));
        assert!(prompt(&lead).contains(faber_engine::helper::HELPERS), "the lead is steered to its helpers");
        let older = args(Area::Project, Helper::Offers, permissions, NEWER);
        assert_eq!(agents(&older), None, "a CLI that does not list --agents starts as before");
        assert_eq!(settings(&older)["env"]["CLAUDE_CODE_SUBAGENT_MODEL"], "claude-sonnet-5-6");
        for (area, helper) in [(Area::Project, Helper::Is), (Area::Project, Helper::Reviewer), (Area::Chat, Helper::Off)] {
            let other = args(area, helper, permissions, agents_flag);
            assert_eq!(agents(&other), None, "{area:?} {helper:?}");
            assert!(settings(&other)["env"].get("CLAUDE_CODE_SUBAGENT_MODEL").is_none(), "{area:?} {helper:?}");
            assert!(!prompt(&other).contains(faber_engine::helper::HELPERS), "{area:?} {helper:?}");
        }
    }
}

/// Item 10 (decided 2026-11-13): a path the person's kept rule says never to touch is denied to the file tools in every mode
/// that runs the project's tools, Full access included, since deny rules hold in bypassPermissions.
#[test]
fn the_persons_never_touch_paths_are_denied_to_the_file_tools_even_in_full_access() {
    let tuning = faber_engine::model::Tuning { protected: vec![r"C:\work\shop\legacy".into()], ..Default::default() };
    for permissions in [Permissions::FullAccess, Permissions::Auto, Permissions::AcceptEdits, Permissions::Ask] {
        let deny = deny_rules(&claude_args(&ClaudeLaunch { permissions, tuning: tuning.clone(), ..launch(Area::Project) }));
        for rule in ["Edit(//c/work/shop/legacy)", "Edit(//c/work/shop/legacy/**)"] {
            assert!(deny.contains(&rule.to_string()), "{permissions:?} {rule} {deny:?}");
        }
    }
    let deny = deny_rules(&claude_args(&ClaudeLaunch { permissions: Permissions::FullAccess, ..launch(Area::Project) }));
    assert!(!deny.iter().any(|rule| rule.contains("legacy")), "no rule, no refusal");
}

/// Task 452: a Claude Code process gives the update sentinels its first start report once, with what that start passed. The
/// recorded 2.1.296 start lists no servers, so Faber's own server, which this start passed, is not listed: no verdict, since
/// that cannot tell broken from not reported. The guide was not passed, so its row has nothing to judge either.
#[tokio::test]
async fn the_first_start_report_reaches_the_engine_once_with_what_was_passed() {
    let launch = ClaudeLaunch { faber: true, ..launch(Area::Chat) };
    let (events, _) = drive(
        fixture("claude", "chat"),
        |spawn, sink| start_claude(ClaudeOptions { bin: "claude".into(), cwd: ".".into(), launch, spawn, sandbox: None }, sink),
        "In one sentence: why is the sky blue?",
        |e, _| matches!(e, EngineEvent::Done { .. }),
    )
    .await;
    let reports: Vec<_> = events.iter().filter_map(|e| if let EngineEvent::StartReport(seen) = e { Some(seen) } else { None }).collect();
    assert_eq!(reports.len(), 1, "one report per process");
    let seen = reports[0];
    assert_eq!(seen.version, "2.1.296");
    assert_eq!(seen.tools, Some(None), "Faber's server was passed and is not listed");
    assert_eq!(seen.guide, None, "the guide was not passed");
    let mut checks = faber_engine::sentinels::ToolChecks::default();
    assert!(checks.note(seen), "the version is new");
    assert!(checks.broken(faber_engine::model::Vendor::Claude).is_empty(), "no false alarm");
}

/// A request of the CLI's that Faber has no answer for is refused in its own shape, and a card it withdraws goes.
#[tokio::test]
async fn an_unknown_claude_request_is_refused_and_a_withdrawn_one_takes_its_card() {
    let (spawn, mut input, mut output) = support::controlled();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let session = start_claude(
        ClaudeOptions { bin: "fake".into(), cwd: ".".into(), launch: launch(Area::Chat), spawn, sandbox: None },
        Arc::new(move |event| drop(tx.send(event))),
    );
    tokio::time::timeout(Duration::from_secs(5), async {
        session.send(UserTurn::text("hello"));
        support::read_message(&mut input).await;
        support::emit(&mut output, json!({"type":"control_request","request_id":"new-1","request":{"subtype":"something_new"}})).await;
        let refused = support::read_message(&mut input).await;
        assert_eq!(refused["type"], "control_response");
        assert_eq!((&refused["response"]["subtype"], &refused["response"]["request_id"]), (&json!("error"), &json!("new-1")));
        assert!(refused["response"]["error"].as_str().unwrap().contains("something_new"));
        support::emit(
            &mut output,
            json!({"type":"control_request","request_id":"card-1","request":{"subtype":"can_use_tool","tool_name":"Write","input":{}}}),
        )
        .await;
        support::emit(&mut output, json!({"type":"control_cancel_request","request_id":"card-1"})).await;
        let mut seen = Vec::new();
        while let Some(event) = rx.recv().await {
            match event {
                EngineEvent::Permission { request_id, .. } => seen.push(format!("asked {request_id}")),
                EngineEvent::PermissionWithdrawn { request_id } => {
                    seen.push(format!("withdrawn {request_id}"));
                    break;
                }
                _ => {}
            }
        }
        assert_eq!(seen, ["asked card-1", "withdrawn card-1"]);
    })
    .await
    .expect("both requests are dealt with");
}
