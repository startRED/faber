//! What kind of failure ended a turn, from the CLI's own report: Codex names it (`codexErrorInfo`), Claude Code only writes it
//! (`errors`, `result`), so its words are matched against a fixed list. Each kind has one plain sentence with a next step; what
//! neither tells apart keeps the generic `reason.failed` or `reason.other` (rule 6 of docs/product/models.md).

use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// The plan's usage is spent (a plan limit the quota recovery did not take).
    Limit,
    /// Too many requests in a short time.
    RateLimit,
    /// The vendor's service is busy or failed on its side.
    Overloaded,
    /// The connection to the vendor's service failed or dropped.
    Connection,
    /// The sign-in is no longer valid.
    SignIn,
    /// The vendor's service refused the request as it was.
    Rejected,
    /// The CLI on this PC is older than the model accepts: only updating it helps.
    CliTooOld,
    /// The conversation no longer fits the model's context.
    ContextFull,
    /// What the model read filled its context again right after each summary, and the CLI gave up. The next message goes on.
    Refilled,
}

impl Failure {
    pub fn key(self) -> &'static str {
        match self {
            Failure::Limit => "reason.fail.limit",
            Failure::RateLimit => "reason.fail.rateLimit",
            Failure::Overloaded => "reason.fail.overloaded",
            Failure::Connection => "reason.fail.connection",
            Failure::SignIn => "reason.fail.signIn",
            Failure::Rejected => "reason.fail.rejected",
            Failure::CliTooOld => "reason.fail.cliTooOld",
            Failure::ContextFull => "reason.fail.contextFull",
            Failure::Refilled => "reason.fail.refilled",
        }
    }
}

/// Delay before a turn cut by a busy service or a lost connection goes on, indexed by the number of retries already attempted.
/// A connection needs longer: a Wi-Fi that drops, or a PC that wakes from sleep, takes minutes to be back.
pub fn overload_retry_delay(kind: Failure, retries: usize) -> Option<std::time::Duration> {
    let seconds = match kind {
        Failure::Overloaded => [2, 4, 8, 16, 30],
        Failure::Connection => [5, 15, 60, 120, 300],
        _ => return None,
    };
    seconds.get(retries).copied().map(std::time::Duration::from_secs)
}

/// The kind Codex names in `error.codexErrorInfo` (codex-cli 0.166.0, `v2/TurnError`): a camelCase word, or an object whose
/// one key is the word and may carry the upstream `httpStatusCode`. None for what it calls `other`, a sandbox error or a word
/// this version does not know.
pub fn from_codex(info: &Value) -> Option<Failure> {
    let (word, status) = match info {
        Value::String(word) => (word.as_str(), None),
        Value::Object(map) => {
            let (word, inner) = map.iter().next()?;
            (word.as_str(), inner["httpStatusCode"].as_u64())
        }
        _ => return None,
    };
    Some(match word {
        "usageLimitExceeded" => Failure::Limit,
        "rateLimitExceeded" => Failure::RateLimit,
        "serverOverloaded" | "flexUnavailable" | "internalServerError" => Failure::Overloaded,
        "unauthorized" => Failure::SignIn,
        "badRequest" | "modelNotFound" | "cyberPolicy" | "misalignmentPolicyViolation" => Failure::Rejected,
        "contextWindowExceeded" => Failure::ContextFull,
        "httpConnectionFailed" | "responseStreamConnectionFailed" | "responseStreamDisconnected" | "responseTooManyFailedAttempts" => {
            match status {
                Some(401) => Failure::SignIn,
                Some(429) => Failure::RateLimit,
                Some(400 | 403 | 404) => Failure::Rejected,
                Some(500..=599) => Failure::Overloaded,
                _ => Failure::Connection,
            }
        }
        _ => return None,
    })
}

/// What is decided before the plan's limit is looked for: the context's own limit, and a short throttle, whose words may name
/// the usage limit only to rule it out (`Server is temporarily limiting requests (not your usage limit)`).
const NOT_THE_PLAN: &[(Failure, &[&str])] = &[
    (Failure::Refilled, &["autocompact is thrashing"]),
    (Failure::ContextFull, &["prompt is too long", "context_length_exceeded", "input is too long", "context limit reached"]),
    (Failure::RateLimit, &["not your usage limit", "temporarily limiting requests", "request rejected (429)", "rate limit reached"]),
];

fn find(list: &[(Failure, &[&str])], text: &str) -> Option<Failure> {
    list.iter().find(|(_, phrases)| phrases.iter().any(|p| text.contains(p))).map(|(kind, _)| *kind)
}

/// Whether an error text says the plan's usage is spent, which is the quota recovery's to answer. The one recogniser of the
/// drivers, the recovery and `from_text`.
pub fn plan_limit(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    find(NOT_THE_PLAN, &text).is_none() && spent(&text)
}

/// The words of a spent plan, in lower case. Claude Code names the limit between "You've hit your" and "limit" (session,
/// weekly, Opus, monthly spend, nothing at all), so any name counts but those of limits that are not the plan's.
fn spent(text: &str) -> bool {
    const WORDS: &[&str] = &[
        "usage limit",
        "usage_limit_reached",
        "quota exceeded",
        "quota exhausted",
        "weekly limit",
        "subscription limit",
        "plan limit",
        "limit reached",
        "out of credits",
        "out of usage credits",
    ];
    WORDS.iter().any(|p| text.contains(p))
        || text.split_once("hit your ").is_some_and(|(_, rest)| {
            let named = rest.split_once("limit").or_else(|| rest.split_once("shared budget")).map(|(name, _)| name.trim());
            named.is_some_and(|name| name.len() <= 40 && !matches!(name, "rate" | "fast" | "context"))
        })
}

/// The model family a plan limit is about (`You've hit your Opus limit`, `Fable 5.1 limit reached`): the account's other models
/// still answer. None for a limit of the whole account.
pub fn limited_family(text: &str) -> Option<&'static str> {
    let text = text.to_ascii_lowercase();
    let (before, _) = text.split_once("limit")?;
    before.split_whitespace().rev().take(2).find_map(crate::budget::family_of)
}

/// The kind a CLI's error text names, from fixed lists of the words Claude Code and the vendors' APIs write (`API Error: 529
/// {"type":"error","error":{"type":"overloaded_error"…`, `Please run /login`, `Prompt is too long`). The API's own status and
/// error type come first, so a loose word in a refused request (`network is not a supported parameter`) never decides; within a
/// list the first kind with a phrase in the text wins. None when no phrase is there.
pub fn from_text(text: &str) -> Option<Failure> {
    // What only the API writes: a status, an error type, a message of its own. A too-long prompt, a spent plan and a spent balance
    // come as refused requests (400), so they go before that.
    const NAMED: &[(Failure, &[&str])] = &[
        (Failure::Limit, &["credit balance"]),
        // Claude Code's own line when its stored sign-in can no longer be renewed: `Failed to authenticate: OAuth session expired
        // and could not be refreshed`.
        (
            Failure::SignIn,
            &[
                "authentication_error",
                "api error: 401",
                "invalid api key",
                "/login",
                "oauth token",
                "oauth session expired",
                "failed to authenticate",
            ],
        ),
        (Failure::RateLimit, &["rate_limit_error", "api error: 429"]),
        (
            Failure::Overloaded,
            &["overloaded_error", "api error: 529", "api error: 503", "api error: 502", "api error: 500", "\"api_error\""],
        ),
        // A refused request (400) like the ones below, but no other message would pass: the model wants a newer Claude Code.
        (Failure::CliTooOld, &["claude_code_version_too_old", "does not support this model; version"]),
        // A refusal for want of permission (403) is no sign-in matter: signing in again would not change it.
        (
            Failure::Rejected,
            &["invalid_request_error", "permission_error", "not_found_error", "api error: 400", "api error: 403", "api error: 404"],
        ),
    ];
    // What a person or a library may write too, only when the API named nothing.
    const LOOSE: &[(Failure, &[&str])] = &[
        (Failure::ContextFull, &["context window"]),
        (Failure::SignIn, &["not logged in", "unauthorized"]),
        (Failure::RateLimit, &["rate limit", "too many requests"]),
        (Failure::Overloaded, &["overloaded", "internal server error", "service unavailable", "server error mid-response"]),
        (
            Failure::Connection,
            &[
                "connection error",
                "connection closed",
                "connection reset",
                "disconnected",
                "timed out",
                "econnreset",
                "enotfound",
                "fetch failed",
                "socket hang up",
                // Claude Code's own, for an answer cut after its first words, which it does not ask for again.
                "connection lost",
                "connection dropped",
                "connection refused",
                "computer went to sleep",
                "response stopped arriving",
                "response stalled",
                "response never arrived",
                "unable to connect to api",
                "stream idle timeout",
            ],
        ),
        (Failure::Rejected, &["bad request"]),
    ];
    let text = text.to_ascii_lowercase();
    find(NOT_THE_PLAN, &text)
        .or_else(|| spent(&text).then_some(Failure::Limit))
        .or_else(|| find(NAMED, &text))
        .or_else(|| find(LOOSE, &text))
}

/// The key of a turn that did not end well: the CLI's own ending word when it says why (a step or spending limit, a stop), else
/// the kind of failure its error names, else the generic key.
pub fn reason(generic: &'static str, kind: Option<Failure>) -> &'static str {
    match (generic, kind) {
        ("reason.failed" | "reason.other", Some(kind)) => kind.key(),
        _ => generic,
    }
}

#[cfg(test)]
mod retry_tests {
    use super::*;

    #[test]
    fn overload_retry_delays_are_bounded_and_other_failures_do_not_retry() {
        let delays: Vec<_> = (0..6).map(|n| overload_retry_delay(Failure::Overloaded, n).map(|d| d.as_secs())).collect();
        assert_eq!(delays, [Some(2), Some(4), Some(8), Some(16), Some(30), None]);
        // Over eight minutes in all, so a dropped Wi-Fi or a PC waking from sleep is covered.
        let delays: Vec<_> = (0..6).map(|n| overload_retry_delay(Failure::Connection, n).map(|d| d.as_secs())).collect();
        assert_eq!(delays, [Some(5), Some(15), Some(60), Some(120), Some(300), None]);
        for kind in [Failure::Limit, Failure::RateLimit, Failure::SignIn, Failure::Rejected, Failure::CliTooOld, Failure::ContextFull] {
            assert_eq!(overload_retry_delay(kind, 0), None, "{kind:?}");
        }
    }

    #[test]
    fn only_a_family_limit_names_a_family() {
        for (words, family) in [
            ("You've hit your Opus limit · resets 3:45pm", Some("opus")),
            ("You've hit your Sonnet limit", Some("sonnet")),
            ("Fable 5.1 limit reached · continuing on Fable 5.1 uses usage credits", Some("fable")),
            ("You've hit your session limit · resets 3:45pm", None),
            ("You've hit your limit", None),
            ("usage_limit_reached", None),
            ("out of credits", None),
        ] {
            assert!(plan_limit(words), "{words}");
            assert_eq!(limited_family(words), family, "{words}");
        }
        for words in ["You've hit your rate limit", "You've hit your fast limit · resets in 5m", "Context limit reached"] {
            assert!(!plan_limit(words), "{words}");
        }
    }
}
