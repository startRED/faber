//! What the agent does beyond one action by a control's words: the numbers its last read gave the controls, pictures it asks
//! for, a click or drag at a point, and flows of steps. The rules are the host's (`host/src/pane/agent.rs`), over this shell's
//! own page.

use super::{Pane, SIZE, Unfinished, bound};
use base64::Engine as _;
use faber_engine::browser::{Page, Request, Shot, Step, Target, Turn};
use faber_host::pane::{DRAG_STEPS, FLOW_TIME, MAX_MEMO, MAX_MEMOS, SHOT_MAX, SHOT_PAD, act_function};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The agent's reads, by conversation and tab.
pub(super) type Memos = Arc<Mutex<HashMap<String, Value>>>;

impl Pane {
    /// The key the agent's read of this pane's page is kept under: the conversation and its tab.
    fn memo_key(&self) -> String {
        let s = crate::lock(&self.state);
        format!("{}\0{}", s.owner.as_deref().unwrap_or_default(), s.tab.as_deref().unwrap_or_default())
    }

    /// What the last read of this tab left (null when none).
    pub(super) fn memo(&self) -> Value {
        crate::lock(&self.memos).get(&self.memo_key()).cloned().unwrap_or(Value::Null)
    }

    /// Keeps what a read answered, if it is a memo and not too big; a bigger one keeps only its counter, so the numbers never
    /// repeat. At most [`MAX_MEMOS`] tabs keep one.
    pub(super) fn keep_memo(&self, memo: &Value) {
        if !memo.is_object() {
            return;
        }
        let memo = if memo.to_string().len() > MAX_MEMO { json!({ "next": memo["next"] }) } else { memo.clone() };
        self.put_memo(memo);
    }

    fn put_memo(&self, memo: Value) {
        let key = self.memo_key();
        let mut all = crate::lock(&self.memos);
        if all.len() >= MAX_MEMOS && !all.contains_key(&key) {
            all.clear();
        }
        all.insert(key, memo);
    }

    /// The next read of this tab is whole, but its numbers go on from where they were.
    pub(super) fn forget_read(&self) {
        let next = self.memo()["next"].clone();
        self.put_memo(if next.is_null() { Value::Null } else { json!({ "next": next }) });
    }

    /// A click at a point, or a drag between two, with the mouse, on the page at the address `at` the agent read: only where the
    /// page has no control there (`act.js` says so for both ends), and never on a page that is the person's turn. It holds
    /// `acting` from that look to the release, as a click does, so the person's taking waits for the whole gesture.
    pub(super) async fn point(&self, x: u32, y: u32, to: Option<(u32, u32)>, at: &str, taken: u64) -> Result<(), String> {
        let _acting = self.acting.lock().await;
        for (px, py) in std::iter::once((x, y)).chain(to) {
            let (free, turn) = self.run_act(json!({ "kind": "at", "x": px, "y": py, "at": at }), taken).await?;
            if !free {
                return Err(persons(turn));
            }
        }
        self.person_took_it(taken)?;
        // A gesture the engine gave up on closes the pane: its button would stay pressed under the person's hands.
        let mut unfinished = Unfinished { pane: self, armed: true };
        let end = to.unwrap_or((x, y));
        let done = self.gesture((x, y), to).await;
        let release = self.call("Input.dispatchMouseEvent", mouse("mouseReleased", end, 0)).await;
        unfinished.armed = false;
        done?;
        release.map(drop)
    }

    /// The mouse goes to `from` and presses, then moves to `to` in steps.
    async fn gesture(&self, from: (u32, u32), to: Option<(u32, u32)>) -> Result<(), String> {
        self.call("Input.dispatchMouseEvent", mouse("mouseMoved", from, 0)).await?;
        self.call("Input.dispatchMouseEvent", mouse("mousePressed", from, 1)).await?;
        let Some(to) = to else { return Ok(()) };
        for step in 1..=DRAG_STEPS {
            let along =
                |from: u32, to: u32| (i64::from(from) + (i64::from(to) - i64::from(from)) * i64::from(step) / i64::from(DRAG_STEPS)) as u32;
            self.call("Input.dispatchMouseEvent", mouse("mouseMoved", (along(from.0, to.0), along(from.1, to.1)), 1)).await?;
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        Ok(())
    }

    /// The picture the agent asked for: the page in view with the numbers of the last read drawn on it (taken off again whatever
    /// happens), one control, or a part of the page enlarged. Only a JPEG while the call runs; none when the picture failed.
    pub(super) async fn shoot(&self, shot: &Shot, reported: Option<&str>, taken: u64) -> Result<Option<Vec<u8>>, String> {
        let size = crate::lock(&self.state).size;
        let (width, height) = size.map_or((SIZE.width, SIZE.height), |s| (f64::from(s.width), f64::from(s.height)));
        let scroll = self.evaluate("({ x: scrollX, y: scrollY })", taken, false).await?;
        let at = |key: &str| scroll[key].as_f64().filter(|v| v.is_finite() && *v >= 0.0).unwrap_or(0.0).min(1e7);
        let act = |request: Value| format!("({})({request})", act_function());
        let clip = match shot {
            Shot::Labeled => {
                let labels = json!({ "kind": "label", "memo": self.memo(), "mark": self.mark });
                let drawn = self.evaluate(&act(labels), taken, false).await?;
                if let Some(turn) = drawn["turn"].as_str() {
                    return Err(persons(Turn::from_words(turn)));
                }
                let clip = json!({ "x": at("x"), "y": at("y"), "width": width, "height": height, "scale": 1.0 });
                let picture = self.capture(clip).await;
                // Taken off whoever has the pane now: they are Faber's own drawing.
                if let Ok(context) = self.world().await {
                    let off = act(json!({ "kind": "unlabel", "mark": self.mark }));
                    let _ = self.call("Runtime.evaluate", json!({ "expression": off, "contextId": context })).await;
                }
                return self.kept(picture, taken).await;
            }
            Shot::Element(target) => {
                let request =
                    json!({ "kind": "click", "box": true, "target": words(target), "ref": number(target), "at": bound(reported)? });
                let found = self.act_value(request, taken).await?;
                if found["ok"].as_bool() != Some(true) {
                    return Err(persons(found["turn"].as_str().and_then(Turn::from_words)));
                }
                let edge = |i: usize| found["rect"][i].as_f64().unwrap_or(0.0);
                let left = (found["x"].as_f64().unwrap_or(0.0) + edge(0) - SHOT_PAD).max(0.0);
                let top = (found["y"].as_f64().unwrap_or(0.0) + edge(1) - SHOT_PAD).max(0.0);
                let (w, h) = ((edge(2) + 2.0 * SHOT_PAD).clamp(1.0, SHOT_MAX), (edge(3) + 2.0 * SHOT_PAD).clamp(1.0, SHOT_MAX));
                json!({ "x": left, "y": top, "width": w, "height": h, "scale": if w.max(h) <= 400.0 { 2.0 } else { 1.0 } })
            }
            Shot::Region { x, y, width, height } => {
                let (w, h) = (f64::from(*width).min(SHOT_MAX), f64::from(*height).min(SHOT_MAX));
                json!({ "x": at("x") + f64::from(*x), "y": at("y") + f64::from(*y), "width": w, "height": h, "scale": (1280.0 / w.max(h)).clamp(1.0, 4.0) })
            }
        };
        let picture = self.capture(clip).await;
        self.kept(picture, taken).await
    }

    /// The picture just taken, unless a login, captcha or payment came up while it was: the page is looked at once more.
    async fn kept(&self, picture: Option<Vec<u8>>, taken: u64) -> Result<Option<Vec<u8>>, String> {
        match self.run_act(json!({ "kind": "settle" }), taken).await? {
            (_, Some(turn)) => Err(persons(Some(turn))),
            _ => Ok(picture),
        }
    }

    /// A JPEG of `clip` (page pixels and a scale), none when the view could not draw it.
    async fn capture(&self, clip: Value) -> Option<Vec<u8>> {
        let shot = self.call("Page.captureScreenshot", json!({ "format": "jpeg", "quality": 70, "clip": clip })).await.ok()?;
        shot["data"].as_str().and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok())
    }

    /// A flow: each step in order, stopping at the first that fails or when [`FLOW_TIME`] is over, then one read of the page,
    /// with a line per step run. A step that fails is an answer, not an error: the agent gets the page as it stands.
    pub(super) async fn steps(self: Arc<Self>, conversation: &str, tab: &str, steps: &[Step]) -> Result<Page, String> {
        let end = tokio::time::Instant::now() + FLOW_TIME;
        // The person may have the pane now: the flow begins once they go back, and never goes on over what they do later.
        drop(self.take().await?);
        let taken = self.taken();
        let mut log = Vec::new();
        for (n, step) in steps.iter().enumerate() {
            if tokio::time::Instant::now() >= end {
                log.push(format!("stopped before step {}: the flow took more than {} seconds", n + 1, FLOW_TIME.as_secs()));
                break;
            }
            let run = async {
                match step {
                    Step::Act(request) => {
                        let (conversation, tab) = (conversation.to_string(), Some(tab.to_string()));
                        self.clone().act_page(conversation, tab, request.clone(), Some(taken)).await.map(drop)
                    }
                    Step::Wait { text, seconds } => self.wait_text(conversation, tab, text.as_deref(), *seconds, end, taken).await,
                    Step::Assert { text, absent } => match self.has_text(conversation, tab, text, taken).await? {
                        here if here != *absent => Ok(()),
                        _ => Err(if *absent { "that text is still on the page" } else { "that text is not on the page" }.into()),
                    },
                }
            };
            let done = match tokio::time::timeout_at(end, run).await {
                Ok(done) => done,
                Err(_) => Err(format!("the flow took more than {} seconds", FLOW_TIME.as_secs())),
            };
            match done {
                Ok(()) => log.push(format!("{}. {} - done", n + 1, step.label())),
                Err(why) => {
                    log.push(format!("{}. {} - failed: {why}", n + 1, step.label()));
                    break;
                }
            }
        }
        match self.clone().act_page(conversation.to_string(), Some(tab.to_string()), Request::Read, None).await {
            Ok(mut page) => {
                page.steps = log;
                Ok(page)
            }
            Err(e) => Err(format!("{e} (the flow so far: {})", log.join("; "))),
        }
    }

    /// Whether `text` is on the page now, as a person reads it, on this conversation's own tab and while the flow has the pane.
    async fn has_text(&self, conversation: &str, tab: &str, text: &str, taken: u64) -> Result<bool, String> {
        {
            let s = crate::lock(&self.state);
            if s.webview.is_none() || s.owner.as_deref() != Some(conversation) || s.tab.as_deref() != Some(tab) {
                return Err("the page open in Faber's browser is not this conversation's; open yours again with its address".into());
            }
        }
        let request = json!({ "kind": "has", "text": text });
        let value = self.evaluate(&format!("({})({request})", act_function()), taken, false).await?;
        Ok(value["ok"].as_bool() == Some(true))
    }

    /// Waits for `text` to be on the page, up to `seconds` and the end of the flow; without text, just waits.
    async fn wait_text(
        &self,
        conversation: &str,
        tab: &str,
        text: Option<&str>,
        seconds: u32,
        end: tokio::time::Instant,
        taken: u64,
    ) -> Result<(), String> {
        let until = (tokio::time::Instant::now() + Duration::from_secs(seconds.into())).min(end);
        let Some(text) = text else {
            tokio::time::sleep_until(until).await;
            return Ok(());
        };
        loop {
            if self.has_text(conversation, tab, text, taken).await? {
                return Ok(());
            }
            if tokio::time::Instant::now() >= until {
                return Err("that text did not appear in time".into());
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }
}

/// A mouse event at a point; `buttons` is 1 while the left one is down.
fn mouse(kind: &str, (x, y): (u32, u32), buttons: u32) -> Value {
    json!({ "type": kind, "x": x, "y": y, "button": "left", "buttons": buttons, "clickCount": 1 })
}

/// Why the agent did nothing on a page that is the person's turn.
pub(super) fn persons(turn: Option<Turn>) -> String {
    format!("the page asks for {}, which only the person does", turn.map_or("a login, a captcha or a payment", Turn::words))
}

/// The words of a target, empty for a number.
pub(super) fn words(target: &Target) -> &str {
    match target {
        Target::Words(w) => w,
        Target::Ref(_) => "",
    }
}

/// The number of a target, none for words.
pub(super) fn number(target: &Target) -> Option<u32> {
    match target {
        Target::Ref(n) => Some(*n),
        Target::Words(_) => None,
    }
}
