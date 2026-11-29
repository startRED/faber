//! Follow edits on the existing main WebView2 tab, without using the parked answer-capture view.
use super::{LOAD, Pane, State, act_function, native};
use base64::Engine as _;
use faber_engine::browser::live::{ReloadClock, local};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tauri::{Manager, Webview};
use tokio::time::Instant;

#[derive(PartialEq)]
struct LiveTab {
    owner: String,
    tab: String,
    made: u64,
}

impl LiveTab {
    fn owned(state: &State, owner: &str) -> Option<Self> {
        if state.webview.is_none() || state.owner.as_deref() != Some(owner) {
            return None;
        }
        Some(Self { owner: owner.into(), tab: state.tab.clone()?, made: state.made })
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
            tauri::async_runtime::spawn(async move { pane.reload_after_edits(&owner, &clock).await });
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

    async fn reload_live_tab(&self, tab: LiveTab, clock: &ReloadClock, navigation: tokio::sync::MutexGuard<'_, ()>) {
        let Some(webview) = self.webview() else { return };
        let Ok(url) = webview.url() else { return };
        if !local(url.as_str()) {
            return;
        }
        let Some(engine) = self.app.try_state::<crate::Faber>().map(|faber| faber.engine.clone()) else { return };
        let owner = tab.owner.clone();
        let address = url.to_string();
        let sample = engine.clone();
        let Ok(Some(part)) = tokio::task::spawn_blocking(move || {
            let blocked = sample.settings().blocked_hosts.unwrap_or_default();
            faber_engine::browser::check_blocked_url(&address, &blocked).ok()?;
            sample.live_picture_part(&owner)
        })
        .await
        else {
            return;
        };
        let mut loads = self.loads.subscribe();
        let before = loads.borrow().0;
        if webview.url().ok().as_ref() != Some(&url) {
            return;
        }
        let screen_box = {
            let s = crate::lock(&self.state);
            let mut timing = crate::lock(clock);
            if timing.newer_edit()
                || !s.live_reload.get(&tab.owner).is_some_and(|current| Arc::ptr_eq(current, clock))
                || LiveTab::owned(&s, &tab.owner).as_ref() != Some(&tab)
            {
                return;
            }
            if !s.shown {
                timing.edited(Instant::now(), ());
                return;
            }
            timing.reloaded(Instant::now());
            (s.boxes.load, s.boxes.placed)
        };
        let loaded = look(&webview, "Page.reload", json!({})).await.is_some();
        drop(navigation);
        if !loaded || !matches!(tokio::time::timeout(LOAD, loads.wait_for(|(_, finished)| *finished > before)).await, Ok(Ok(_))) {
            return;
        }
        let same_load = || {
            let s = crate::lock(&self.state);
            s.shown
                && (s.boxes.load, s.boxes.placed) == screen_box
                && LiveTab::owned(&s, &tab.owner).as_ref() == Some(&tab)
                && s.live_reload.get(&tab.owner).is_some_and(|current| Arc::ptr_eq(current, clock))
                && *loads.borrow() == (before + 1, before + 1)
        };
        if !same_load() {
            return;
        }
        let at = crate::lock(clock).capture_at(Instant::now() + Duration::from_millis(600));
        tokio::time::sleep_until(at).await;
        if same_load()
            && let Some(jpeg) = picture(&webview, url.as_str()).await
            && same_load()
        {
            let owner = tab.owner.clone();
            if tokio::task::spawn_blocking(move || engine.keep_live_picture(&owner, part.as_deref(), jpeg)).await.unwrap_or(false) {
                crate::lock(clock).captured(Instant::now());
            }
        }
    }
}

async fn look(webview: &Webview, method: &str, params: Value) -> Option<Value> {
    let answer =
        tokio::time::timeout(Duration::from_secs(3), native::devtools(webview, method, params.to_string())).await.ok()?.ok()?.ok()?;
    serde_json::from_str(&answer).ok()
}

async fn picture(webview: &Webview, url: &str) -> Option<Vec<u8>> {
    let tree = look(webview, "Page.getFrameTree", json!({})).await?;
    let frame = tree["frameTree"]["frame"]["id"].as_str()?;
    let world = look(webview, "Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": "faber" })).await?;
    let context = world["executionContextId"].as_i64()?;
    let eval = |expression: String| {
        look(webview, "Runtime.evaluate", json!({ "expression": expression, "contextId": context, "returnByValue": true }))
    };
    let act = act_function();
    let before = eval(format!("({act})({{ kind: 'read', watch: true }}).turn || String(location.href)")).await?;
    let shot = if before["result"]["value"].as_str() == Some(url) {
        look(webview, "Page.captureScreenshot", json!({ "format": "jpeg", "quality": 60 })).await
    } else {
        None
    };
    let after = eval(format!("({act})({{ kind: 'settle' }})")).await?;
    let end = &after["result"]["value"];
    if end["turn"].as_str() != Some("") || end["changed"].as_bool() != Some(false) {
        return None;
    }
    base64::engine::general_purpose::STANDARD.decode(shot?["data"].as_str()?).ok()
}
