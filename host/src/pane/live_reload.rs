//! Follow edits in the visible tab. The timer never makes or opens a view.
use super::{Pane, State, rules};
use base64::Engine as _;
use faber_engine::browser::live::{ReloadClock, local};
use serde_json::json;
use std::{sync::Arc, time::Duration};
use tokio::sync::MutexGuard;
use tokio::time::Instant;

type ScreenBox = (Option<u32>, u64);

#[derive(PartialEq, Debug)]
struct LiveTab {
    owner: String,
    tab: String,
    url: String,
    made: u64,
}

impl LiveTab {
    fn owned(state: &State, conversation: &str) -> Option<Self> {
        let url = state.url.as_deref()?;
        if !state.open || state.owner.as_deref() != Some(conversation) || !local(url) {
            return None;
        }
        Some(Self { owner: conversation.to_string(), tab: state.tab.clone()?, url: url.to_string(), made: state.made })
    }
}

impl Pane {
    pub(super) fn project_edited(self: &Arc<Self>, conversation: &str) {
        let mut state = crate::lock(&self.state);
        let clock = state.live_reload.entry(conversation.to_string()).or_default();
        crate::lock(clock).edited(Instant::now(), ());
        drop(state);
        self.resume_live_reload();
    }

    pub(super) fn resume_live_reload(self: &Arc<Self>) {
        let pending = {
            let state = crate::lock(&self.state);
            state.owner.as_deref().and_then(|owner| {
                LiveTab::owned(&state, owner)?;
                let clock = state.live_reload.get(owner)?;
                crate::lock(clock).start(state.shown).then(|| (owner.to_string(), clock.clone()))
            })
        };
        if let Some((owner, clock)) = pending {
            let pane = self.clone();
            self.runtime.spawn(async move { pane.reload_after_edits(&owner, &clock).await });
        }
    }

    async fn reload_after_edits(&self, owner: &str, clock: &ReloadClock) {
        loop {
            let Some(deadline) = crate::lock(clock).deadline() else { return };
            tokio::time::sleep_until(deadline).await;
            let navigation = self.opening.lock().await;
            let ready = {
                let state = crate::lock(&self.state);
                let mut timing = crate::lock(clock);
                let tab = LiveTab::owned(&state, owner);
                if !state.shown || tab.is_none() || !state.live_reload.get(owner).is_some_and(|current| Arc::ptr_eq(current, clock)) {
                    timing.pause();
                    return;
                }
                timing.take_ready(Instant::now()).and(tab)
            };
            if let Some(tab) = ready {
                self.reload_live_tab(tab, clock, navigation).await;
                return;
            }
        }
    }

    async fn reload_live_tab(&self, tab: LiveTab, clock: &ReloadClock, navigation: MutexGuard<'_, ()>) {
        if self.home.check_navigation(tab.url.clone()).await.is_err() {
            return;
        }
        let Some(part) = self.home.live_picture_part(tab.owner.clone()).await else { return };
        let mut loads = self.loads.subscribe();
        let before = loads.borrow().0;
        let screen_box = {
            let state = crate::lock(&self.state);
            let mut timing = crate::lock(clock);
            if timing.newer_edit()
                || !state.live_reload.get(&tab.owner).is_some_and(|current| Arc::ptr_eq(current, clock))
                || LiveTab::owned(&state, &tab.owner).as_ref() != Some(&tab)
            {
                return;
            }
            if !state.shown {
                timing.edited(Instant::now(), ());
                return;
            }
            timing.reloaded(Instant::now());
            state.boxes.visible()
        };
        let loaded = self.look_call(tab.made, "Page.reload", json!({})).await.is_ok();
        drop(navigation);
        if !loaded || !matches!(tokio::time::timeout(rules::LOAD, loads.wait_for(|(_, finished)| *finished > before)).await, Ok(Ok(_))) {
            return;
        }
        let same_load = || *loads.borrow() == (before + 1, before + 1) && self.still_live(&tab, screen_box, clock);
        if !same_load() {
            return;
        }
        // Let the last reload supply a picture when a burst ends inside the capture interval.
        let at = crate::lock(clock).capture_at(Instant::now() + Duration::from_millis(600));
        tokio::time::sleep_until(at).await;
        if same_load()
            && let Some(picture) = self.capture_live_tab(&tab, screen_box, clock).await
            && same_load()
            && self.home.keep_live_picture(tab.owner, part, picture).await
        {
            crate::lock(clock).captured(Instant::now());
        }
    }

    fn still_live(&self, tab: &LiveTab, screen_box: ScreenBox, clock: &ReloadClock) -> bool {
        let state = crate::lock(&self.state);
        state.shown
            && state.boxes.visible() == screen_box
            && state.live_reload.get(&tab.owner).is_some_and(|current| Arc::ptr_eq(current, clock))
            && LiveTab::owned(&state, &tab.owner).as_ref() == Some(tab)
    }

    async fn capture_live_tab(&self, tab: &LiveTab, screen_box: ScreenBox, clock: &ReloadClock) -> Option<Vec<u8>> {
        let eval = |expression: String, context: i64| {
            self.look_call(tab.made, "Runtime.evaluate", json!({ "expression": expression, "contextId": context, "returnByValue": true }))
        };
        let tree = self.look_call(tab.made, "Page.getFrameTree", json!({})).await.ok()?;
        let frame = tree["frameTree"]["frame"]["id"].as_str()?;
        let world = self.look_call(tab.made, "Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": "faber" })).await.ok()?;
        let context = world["executionContextId"].as_i64()?;
        let act = rules::act_function();
        let before =
            eval(format!(r#"({act})({{ kind: 'read', watch: true, max: 1 }}).turn || String(location.href)"#), context).await.ok()?;
        let shot = if before["result"]["value"].as_str() == Some(tab.url.as_str()) && self.still_live(tab, screen_box, clock) {
            self.look_call(tab.made, "Page.captureScreenshot", json!({ "format": "jpeg", "quality": 60 })).await.ok()
        } else {
            None
        };
        let after = eval(format!("({act})({{ kind: 'settle' }})"), context).await.ok()?;
        let end = &after["result"]["value"];
        if end["turn"].as_str() != Some("") || end["changed"].as_bool() != Some(false) {
            return None;
        }
        base64::engine::general_purpose::STANDARD.decode(shot?["data"].as_str()?).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use faber_engine::browser::live::{CAPTURE_INTERVAL, Clock, DEBOUNCE, RELOAD_INTERVAL};

    #[test]
    fn live_edits_debounce_and_space_out_reloads() {
        let mut clock = Clock::default();
        let at = Instant::now();
        clock.edited(at, "tab");
        assert!(clock.start(true));
        clock.edited(at + Duration::from_secs(1), "tab");
        assert!(!clock.start(true));
        assert!(clock.take_ready(at + DEBOUNCE).is_none());
        let first = at + Duration::from_secs(1) + DEBOUNCE;
        assert_eq!(clock.take_ready(first), Some("tab"));
        clock.reloaded(first);
        clock.edited(first + Duration::from_millis(200), "tab");
        assert!(clock.take_ready(first + Duration::from_secs(2)).is_none());
        assert_eq!(clock.take_ready(first + RELOAD_INTERVAL), Some("tab"));
    }

    #[test]
    fn live_capture_defers_until_its_interval_and_parked_edits_wait_for_live() {
        let state = State {
            open: true,
            owner: Some("this".into()),
            url: Some("http://127.0.0.1:8000/".into()),
            tab: Some("tab".into()),
            ..State::default()
        };
        assert!(LiveTab::owned(&state, "this").is_some());
        assert!(LiveTab::owned(&state, "other").is_none());
        assert!(!local("file:///C:/app/index.html"));
        assert!(!local("https://localhost.example.test/"));
        let at = Instant::now();
        let mut clock = Clock::default();
        clock.edited(at, ());
        assert!(!clock.start(false));
        assert!(clock.start(true));
        assert!(clock.take_ready(at + DEBOUNCE).is_some());
        assert_eq!(clock.capture_at(at), at);
        clock.captured(at);
        assert_eq!(clock.capture_at(at + Duration::from_secs(9)), at + CAPTURE_INTERVAL);
    }
}
