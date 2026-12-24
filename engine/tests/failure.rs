use crate::support::fixture;

use faber_engine::claude::parse_claude_message;
use faber_engine::codex::{CodexTurnState, parse_codex_notification};
use faber_engine::events::EngineEvent;
use serde_json::{Value, json};

fn reason(events: Vec<EngineEvent>) -> Option<&'static str> {
    events.into_iter().find_map(|e| if let EngineEvent::Reason(key) = e { Some(key) } else { None })
}

/// The recorded end of a Codex turn that failed (a usage limit, `steer-limit`), with another `codexErrorInfo` and message.
fn codex_end(info: Value, message: &str) -> Option<&'static str> {
    let mut end = fixture("codex", "steer-limit").into_iter().map(|e| e.msg).find(|m| m["method"] == "turn/completed").unwrap();
    end["params"]["turn"]["error"] = json!({"message": message, "codexErrorInfo": info, "additionalDetails": null});
    reason(parse_codex_notification(&end, &mut CodexTurnState::default()))
}

fn claude_end(result: Value) -> Option<&'static str> {
    let mut msg = json!({"type":"result","subtype":"success","is_error":true,"total_cost_usd":0.0,"usage":{}});
    msg.as_object_mut().unwrap().extend(result.as_object().unwrap().clone());
    reason(parse_claude_message(&msg))
}

#[test]
fn a_codex_turn_that_failed_says_the_kind_its_error_names() {
    let recorded = fixture("codex", "steer-limit").into_iter().map(|e| e.msg).find(|m| m["method"] == "turn/completed").unwrap();
    assert_eq!(reason(parse_codex_notification(&recorded, &mut CodexTurnState::default())), Some("reason.fail.limit"));
    for (info, key) in [
        (json!("serverOverloaded"), "reason.fail.overloaded"),
        (json!("internalServerError"), "reason.fail.overloaded"),
        (json!("rateLimitExceeded"), "reason.fail.rateLimit"),
        (json!("contextWindowExceeded"), "reason.fail.contextFull"),
        (json!("unauthorized"), "reason.fail.signIn"),
        (json!("badRequest"), "reason.fail.rejected"),
        (json!({"httpConnectionFailed": {"httpStatusCode": null}}), "reason.fail.connection"),
        (json!({"responseStreamDisconnected": {"httpStatusCode": null}}), "reason.fail.connection"),
        // A connection failure that carries the server's status says what the status means.
        (json!({"responseStreamConnectionFailed": {"httpStatusCode": 401}}), "reason.fail.signIn"),
        (json!({"httpConnectionFailed": {"httpStatusCode": 429}}), "reason.fail.rateLimit"),
        // No permission for a model is no sign-in matter: signing in again would not change it.
        (json!({"httpConnectionFailed": {"httpStatusCode": 403}}), "reason.fail.rejected"),
        (json!({"responseTooManyFailedAttempts": {"httpStatusCode": 503}}), "reason.fail.overloaded"),
        // What Codex cannot tell apart, and a word this version does not know, stay generic.
        (json!("other"), "reason.failed"),
        (json!("sandboxError"), "reason.failed"),
        (json!("aWordFromANewerCodex"), "reason.failed"),
    ] {
        assert_eq!(codex_end(info.clone(), "something went wrong"), Some(key), "{info}");
    }
    // With no kind named, the message's words still say it.
    assert_eq!(codex_end(Value::Null, "stream disconnected before completion"), Some("reason.fail.connection"));
    assert_eq!(codex_end(Value::Null, "something went wrong"), Some("reason.failed"));
}

#[test]
fn a_codex_retry_notice_is_not_a_turn_error() {
    let mut state = CodexTurnState::default();
    let mut notice = json!({"method": "error", "params": {
        "threadId": "thread", "turnId": "turn", "willRetry": true,
        "error": {"message": "Reconnecting... 1/5", "codexErrorInfo": {"responseStreamDisconnected": {"httpStatusCode": null}}}
    }});
    assert!(parse_codex_notification(&notice, &mut state).is_empty());

    for will_retry in [json!(false), Value::Null] {
        notice["params"]["willRetry"] = will_retry;
        notice["params"]["error"]["message"] = json!("The stream stopped.");
        assert_eq!(
            parse_codex_notification(&notice, &mut state),
            [EngineEvent::Error { message: "The stream stopped.".into(), fatal: false }]
        );
    }
}

#[test]
fn a_claude_turn_that_failed_says_the_kind_its_error_words_name() {
    for (words, key) in [
        (r#"API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#, "reason.fail.overloaded"),
        (r#"API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}"#, "reason.fail.overloaded"),
        (
            r#"API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of requests has exceeded your rate limit"}}"#,
            "reason.fail.rateLimit",
        ),
        ("API Error: Connection error.", "reason.fail.connection"),
        ("API Error: Request timed out.", "reason.fail.connection"),
        ("Invalid API key · Please run /login", "reason.fail.signIn"),
        ("OAuth token has expired. Please obtain a new token or refresh your existing token.", "reason.fail.signIn"),
        ("Failed to authenticate: OAuth session expired and could not be refreshed", "reason.fail.signIn"),
        ("Prompt is too long", "reason.fail.contextFull"),
        (
            "Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row. A file being read or a tool output is likely too large for the context window.",
            "reason.fail.refilled",
        ),
        ("Credit balance is too low", "reason.fail.limit"),
        (
            r#"API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages: text content blocks must be non-empty"}}"#,
            "reason.fail.rejected",
        ),
        (
            r#"API Error: 403 {"type":"error","error":{"type":"permission_error","message":"not allowed to use this model"}}"#,
            "reason.fail.rejected",
        ),
        // The API's own status and type decide over a loose word in its message.
        (
            r#"API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"network is not a supported parameter"}}"#,
            "reason.fail.rejected",
        ),
        (
            r#"API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"max_tokens is larger than the context window"}}"#,
            "reason.fail.rejected",
        ),
        (
            r#"API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low"}}"#,
            "reason.fail.limit",
        ),
        (
            r#"API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 210000 tokens > 200000 maximum"}}"#,
            "reason.fail.contextFull",
        ),
        ("The tool timed out while reading the network share", "reason.fail.connection"),
        // The plan's own limits, as Claude Code writes them (code.claude.com/docs/en/errors).
        ("You've hit your session limit · resets 3:45pm", "reason.fail.limit"),
        ("You've hit your weekly limit · resets Mon 12:00am", "reason.fail.limit"),
        ("You've hit your Opus limit · resets 3:45pm", "reason.fail.limit"),
        ("You've hit your Sonnet limit · resets 3:45pm", "reason.fail.limit"),
        ("You've hit your org's monthly spend limit · visit https://claude.ai/admin-settings/usage to raise it", "reason.fail.limit"),
        ("You've hit your team's shared budget · ask your admin to raise it", "reason.fail.limit"),
        ("Fable limit reached · continuing on Fable 5.1 uses usage credits", "reason.fail.limit"),
        // A short throttle names the usage limit only to say it is not that.
        ("API Error: Server is temporarily limiting requests (not your usage limit)", "reason.fail.rateLimit"),
        ("API Error: Request rejected (429) · this may be a temporary capacity issue", "reason.fail.rateLimit"),
        ("Rate limit reached for gpt-6.1-sol on tokens per min. Please try again in 20s.", "reason.fail.rateLimit"),
        // What the CLI could not take up again by itself.
        ("API Error: Server error mid-response. The response above may be incomplete.", "reason.fail.overloaded"),
        ("API Error: Connection lost mid-response. The response above may be incomplete.", "reason.fail.connection"),
        ("API Error: Your computer went to sleep mid-response. The response above may be incomplete.", "reason.fail.connection"),
        ("API Error: The response stopped arriving. The response above may be incomplete.", "reason.fail.connection"),
        ("API Error: Part of the response never arrived. The response above may be incomplete.", "reason.fail.connection"),
        ("API Error: Connection lost before a response was produced. Try again.", "reason.fail.connection"),
        ("API Error: The response stalled before a response was produced. Try again.", "reason.fail.connection"),
        ("Unable to connect to API (ConnectionRefused)", "reason.fail.connection"),
        ("API Error: Stream idle timeout - no chunks received", "reason.fail.connection"),
        // An old Claude Code: no other message would pass either, so it is not the request that is at fault.
        (
            "API Error: 400 Claude Code 2.1.219 does not support this model; version 2.1.255 or newer is required. Run 'claude update'.",
            "reason.fail.cliTooOld",
        ),
        (
            r#"API Error: 400 {"type":"error","error":{"type":"invalid_request_error","details":{"error_code":"claude_code_version_too_old"}}}"#,
            "reason.fail.cliTooOld",
        ),
        ("Context limit reached · /compact or /clear to continue", "reason.fail.contextFull"),
        ("Something unexpected happened", "reason.failed"),
    ] {
        assert_eq!(claude_end(json!({ "result": words })), Some(key), "result: {words}");
        assert_eq!(claude_end(json!({ "subtype": "error_during_execution", "errors": [words] })), Some(key), "errors: {words}");
    }
    // The CLI's own ending word says why first: a step limit is a step limit whatever its error words say.
    assert_eq!(claude_end(json!({"subtype": "error_max_turns", "result": "API Error: Connection error."})), Some("reason.turnLimit"));
    assert_eq!(
        claude_end(json!({"subtype": "error_during_execution", "terminal_reason": "aborted_streaming", "errors": ["Request timed out"]})),
        Some("reason.interrupted")
    );
}
