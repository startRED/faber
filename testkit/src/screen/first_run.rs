//! The first run (board F01): its one screen and one question, the tutorial that follows, and what stays out of the way
//! once it is over. The account cards inside its "Customize installation" are in `setup.rs`.
//!
//! Screenshots of the checkpoints go to `target/faber-test/shots/` (`b7-*.png`).

use super::{Result, Scenario, claude_chat, ensure, eventually, no_cli, pause, same, skip_tour, system_motion};
use crate::app::{Ctx, Opened};
use crate::page::{Loc, Page, css};
use crate::sandbox::{CliSlot, Launch};
use serde_json::{Value, json};
use std::time::Duration;

pub fn scenarios() -> Vec<Scenario> {
    vec![
        Scenario { name: "settings redesign: the grouped pages, desktop and narrow appearance", run: settings_redesign },
        Scenario { name: "first run: one screen, one question, a focused heading, and no way out but its buttons", run: one_screen },
        Scenario {
            name: "first run, keyboard only: arrows pick a profile, Enter continues, and the receipt names what Faber decided",
            run: keyboard_only,
        },
        Scenario {
            name: "first run, tutorial: a beginner gets three cards, focus stays on the card and finishing is saved",
            run: tutorial_beginner,
        },
        Scenario {
            name: "first run: a refused save keeps the question open with the error, and starts no tutorial",
            run: refused_save_keeps_the_question,
        },
        Scenario { name: "first run, tutorial: someone experienced gets two cards, and Esc skips them", run: tutorial_experienced },
        Scenario { name: "first run, tutorial: waits for an AI, then comes once and never again", run: tutorial_waits_for_an_ai },
        Scenario { name: "first run, tutorial: the card stays inside the window from 720 to 1440 wide", run: tutorial_fits_the_window },
        Scenario {
            name: "reconnecting an account later is a plain dialog and restarts nothing of the first run",
            run: manage_mode_is_plain,
        },
        Scenario {
            name: "first run: while the save is on its way the profiles and Continue are shut, and the tutorial follows it",
            run: save_in_flight_shuts_the_question,
        },
        Scenario {
            name: "first run, tutorial: an installed CLI that is signed out starts none, and signing in does",
            run: signed_out_cli_starts_no_tutorial,
        },
        Scenario {
            name: "first run, tutorial: a remembered conversation that is still opening never gets the tutorial over it",
            run: no_tutorial_over_a_restored_chat,
        },
    ]
}

/// Holds the first `count` requests of the engine command `command` for `ms`. The page's `invoke` cannot be replaced, but
/// its requests go through `fetch`, which can.
fn hold(page: &mut Page, command: &str, ms: u32, count: u32) -> Result {
    page.eval(&format!(
        "(() => {{ const real = window.fetch.bind(window); window.__left = {count}; \
         window.fetch = (url, init) => String(url).endsWith('/{command}') && window.__left-- > 0 \
           ? new Promise((r) => setTimeout(r, {ms})).then(() => real(url, init)) : real(url, init); return true; }})()"
    ))
    .map(drop)
}

fn size(page: &mut Page, width: u32, height: u32) -> Result {
    let metrics = json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false });
    page.cdp.call("Emulation.setDeviceMetricsOverride", metrics)?;
    page.wait_for("the window to follow", &format!("window.innerWidth === {width}"))
}

/// The primary button of the footer must be inside the window, whatever the step holds: at 1440x900 and at the smallest window.
fn button_in_view(page: &mut Page) -> Result {
    for (width, height) in [(1440, 900), (720, 480)] {
        size(page, width, height)?;
        let seen = page.eval("(() => { const r = document.querySelector('.first-foot .btn.primary').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()")?;
        same(seen, json!(true), &format!("the primary button inside a {width}x{height} window"))?;
        let choices = page.eval("(() => { const foot = document.querySelector('.first-foot').getBoundingClientRect(); const picks = [...document.querySelectorAll('.profiles .pick')]; return picks.length === 3 && picks.every((pick) => { const r = pick.getBoundingClientRect(); return r.top >= 0 && r.bottom <= foot.top && r.left >= 0 && r.right <= innerWidth; }); })()")?;
        same(choices, json!(true), &format!("the three profiles visible above the footer in a {width}x{height} window"))?;
    }
    size(page, 1440, 900)
}

/// A screenshot taken once the screen has stopped moving: cards fade in and the ring travels for about half a second.
fn shot(ctx: &Ctx, app: &mut Opened, name: &str) -> Result {
    pause(0.7);
    ctx.shot(app, name)
}

fn settings(ctx: &Ctx) -> Value {
    std::fs::read_to_string(ctx.sb.data.join("settings.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
}

/// Waits for `settings.json` to say `what`; saves go through the engine and reach the disk a moment later.
fn saved(ctx: &Ctx, what: &str, check: impl Fn(&Value) -> bool) -> Result {
    eventually(what, Duration::from_secs(15), || check(&settings(ctx))).map_err(|e| format!("{e}; settings.json holds {}", settings(ctx)))
}

/// Focus is on the tutorial card's Next (or Got it) button.
fn focus_on_next(page: &mut Page) -> Result {
    let on = page.eval("document.activeElement === document.querySelector('.coach .btn.primary')")?;
    ensure(on == json!(true), || "focus should start on the card's Next button".to_string())
}

fn card_text(page: &mut Page) -> Result<String> {
    page.inner_text(&css(".coach"))
}

/// Which part of the screen holds the keyboard focus: the tutorial card, or somewhere else.
fn focus_in_card(page: &mut Page) -> Result<bool> {
    Ok(page.eval("!!document.activeElement && !!document.activeElement.closest('.coach')")? == json!(true))
}

/// The profile card `id` (chat, browser or tools).
fn profile(id: &str) -> Loc {
    css(&format!(".profiles [data-profile='{id}']"))
}

/// Continue on the first run with the profile it starts with, and the tutorial's first card on screen at the end.
fn continue_to_tutorial(app: &mut Opened) -> Result {
    let heading = app.page.named("heading", "first.start.title")?;
    app.page.wait_visible(&heading)?;
    let go = app.page.named("button", "first.continue")?;
    app.page.click(&go)?;
    app.page.wait_gone(&css("[data-screen='first']"))?;
    app.page.wait_visible(&css(".coach"))
}

fn one_screen(ctx: &mut Ctx) -> Result {
    ctx.write_settings(&json!({ "language": "en" }))?;
    let mut app = ctx.launch(no_cli())?;
    size(&mut app.page, 1440, 900)?;
    let page = &mut app.page;
    let heading = page.named("heading", "first.start.title")?;
    page.wait_visible(&heading)?;
    same(page.count(&css(".stepper, .fr-top"))?, 0, "no steps: one screen")?;
    same(page.inner_text(&css(".top-label"))?, page.text_of("first.label")?, "the title bar names the screen")?;
    same(page.count(&css(".shell"))?, 0, "the first run has no sidebar or shell")?;
    same(page.eval("document.activeElement && document.activeElement.id")?.as_str(), Some("fr-title"), "focus starts on the heading")?;
    same(page.count(&css(".profiles [role=radio]"))?, 3, "the three profiles")?;
    same(page.attr(&profile("browser"), "aria-checked")?.as_deref(), Some("true"), "Chat and browser starts picked")?;
    let access = page.text_of("access.level.dontAsk")?;
    ensure(page.inner_text(&css(".first-foot"))?.contains(&access), || format!("the foot names the default access, {access}"))?;
    let allows = page.text_of("set.permissions.dontAsk.line")?;
    ensure(page.inner_text(&css(".first-foot"))?.contains(&allows), || format!("the foot says what it allows, {allows}"))?;
    // The account cards are folded, and nothing of them is in the page until opened.
    same(page.count(&css(".first-install"))?, 0, "the cards while folded")?;
    button_in_view(page)?;
    shot(ctx, &mut app, "b7-first")?;
    let page = &mut app.page;
    let more = page.named("button", "first.customize")?;
    page.click(&more)?;
    page.wait_visible(&css(".first-install .picks"))?;
    same(page.count(&css(".first-install .pick"))?, 3, "the three AIs inside Customize installation")?;
    shot(ctx, &mut app, "b7-first-customize")?;
    let page = &mut app.page;
    // Esc and the shell's shortcuts do nothing here: the buttons are the only way on.
    for chord in ["Escape", "Control+n", "Control+,", "Control+."] {
        page.press(chord)?;
    }
    page.wait_visible(&heading)?;
    same(page.count(&css(".shell, .settings"))?, 0, "a shortcut must not open anything behind the first run")?;
    // Tab never leaves the dialog.
    for _ in 0..12 {
        page.press("Tab")?;
        same(page.eval("!!document.activeElement.closest('.fr-stage')")?, json!(true), "Tab stays in the first run")?;
    }
    same(settings(ctx).get("setup").cloned().unwrap_or(Value::Null), Value::Null, "nothing is saved before Continue")?;
    ctx.close(app.id)
}

fn keyboard_only(ctx: &mut Ctx) -> Result {
    ctx.write_settings(&json!({ "language": "en" }))?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    let page = &mut app.page;
    let heading = page.named("heading", "first.start.title")?;
    page.wait_visible(&heading)?;
    // Tab goes from the heading to the picked card; the arrows move the pick, and Enter continues with it.
    page.press("Tab")?;
    same(page.eval("document.activeElement.dataset.profile")?.as_str(), Some("browser"), "Tab lands on the picked card")?;
    page.press("ArrowDown")?;
    same(page.attr(&profile("tools"), "aria-checked")?.as_deref(), Some("true"), "Down picks the next card")?;
    page.press("ArrowUp")?;
    page.press("ArrowUp")?;
    same(page.attr(&profile("chat"), "aria-checked")?.as_deref(), Some("true"), "Up twice picks Chat only")?;
    same(page.eval("document.activeElement.dataset.profile")?.as_str(), Some("chat"), "focus follows the pick")?;
    page.press("Enter")?;
    page.wait_visible(&css(".coach"))?;
    saved(ctx, "the first run to be saved", |s| s["setup"] == "done" && s["profile"] == "chat" && s["tutorialDone"] == false)?;
    // The tutorial: Space presses Next, Tab stays on the card, the shortcuts of the shell do nothing, Esc skips.
    let page = &mut app.page;
    focus_on_next(page)?;
    page.press("Space")?;
    page.wait_for("the second card", "document.querySelector('.coach .coach-n')?.textContent === '2 of 3'")?;
    focus_on_next(page)?;
    page.press("Shift+Tab")?;
    ensure(focus_in_card(page)?, || "Shift+Tab left the tutorial card".to_string())?;
    page.press("Control+n")?;
    page.press("Control+,")?;
    same(page.count(&css(".settings"))?, 0, "Settings stays closed under the tutorial")?;
    page.press("Escape")?;
    page.wait_gone(&css(".tour"))?;
    page.wait_for("focus back in the composer", "document.activeElement === document.querySelector('.composer textarea')")?;
    saved(ctx, "the tutorial's end to be saved", |s| s["tutorialDone"] == true)?;
    app.page.wait_visible(&css(".first-receipt"))?;
    let receipt = app.page.inner_text(&css(".first-receipt"))?;
    // The card says what Faber decided: the profile, the model, the access and the copy per conversation, each a way into its page of Settings.
    ensure(
        ["Profile", "Model", "Auto", "Access", "Full access", "A separate copy per conversation"].iter().all(|word| receipt.contains(word)),
        || format!("receipt omits what Faber decided: {receipt}"),
    )?;
    ensure(receipt.contains("Adjust profile"), || format!("receipt has no way into the profile in Settings: {receipt}"))?;
    app.page.wait_for("the tutorial card to leave", "!document.querySelector('.motion-exit')")?;
    ctx.shot(&mut app, "first-run-receipt")?;
    // The profile is in Settings, to change later.
    let page = &mut app.page;
    page.press("Control+,")?;
    page.wait_visible(&css("[data-opt=set-profile]"))?;
    // Board 6-20: the row says the profile in use, and its button changes it.
    let chat = page.text_of("first.profile.chat")?;
    same(
        page.eval("document.querySelector('[data-opt=set-profile] .st-hint').textContent")?.as_str(),
        Some(chat.as_str()),
        "Settings shows the profile",
    )?;
    ctx.close(app.id)
}

fn start_tutorial(ctx: &mut Ctx) -> Result<Opened> {
    ctx.write_settings(&json!({ "language": "en" }))?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    size(&mut app.page, 1440, 900)?;
    continue_to_tutorial(&mut app)?;
    Ok(app)
}

fn refused_save_keeps_the_question(ctx: &mut Ctx) -> Result {
    ctx.write_settings(&json!({ "language": "en" }))?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    let page = &mut app.page;
    let heading = page.named("heading", "first.start.title")?;
    page.wait_visible(&heading)?;
    page.click(&profile("tools"))?;
    // A folder where the temporary file goes makes every write of settings.json fail while the old file stays valid.
    let blocker = ctx.sb.data.join("settings.json.tmp");
    std::fs::create_dir(&blocker).map_err(|e| e.to_string())?;
    let go = page.named("button", "first.continue")?;
    page.click(&go)?;
    let toast = css(".toast[role=alert]");
    page.wait_visible(&toast)?;
    let sentence = page.text_of("error.settings.saveFailed")?;
    ensure(page.inner_text(&toast)?.contains(&sentence), || format!("the alert should say {sentence:?}"))?;
    // The question stays open, can be used again, and nothing was saved or started.
    page.wait_visible(&heading)?;
    page.wait_enabled(&go)?;
    same(page.attr(&profile("tools"), "aria-checked")?.as_deref(), Some("true"), "the pick stays")?;
    pause(0.5);
    same(page.count(&css(".coach"))?, 0, "no tutorial after a refused save")?;
    let text = std::fs::read_to_string(ctx.sb.data.join("settings.json")).map_err(|e| e.to_string())?;
    ensure(!text.contains("tutorialDone") && !text.contains("profile"), || format!("settings.json should be as it was: {text}"))?;
    // Once the disk works again, the same Continue saves and the tutorial starts.
    std::fs::remove_dir(&blocker).map_err(|e| e.to_string())?;
    let page = &mut app.page;
    page.click(&go)?;
    page.wait_gone(&heading)?;
    page.wait_visible(&css(".coach"))?;
    saved(ctx, "the first run to be saved", |s| s["profile"] == "tools" && s["setup"] == "done" && s["tutorialDone"] == false)?;
    ctx.close(app.id)
}

fn save_in_flight_shuts_the_question(ctx: &mut Ctx) -> Result {
    ctx.write_settings(&json!({ "language": "en" }))?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    let page = &mut app.page;
    let heading = page.named("heading", "first.start.title")?;
    page.wait_visible(&heading)?;
    hold(page, "save_settings", 2500, 1)?;
    let go = page.named("button", "first.continue")?;
    page.click(&go)?;
    // The save is on its way: a pick made now would be lost to it, and a second Continue would save twice.
    same(page.is_disabled(&go)?, true, "Continue while the save is on its way")?;
    same(page.eval("document.querySelector('.profiles').inert")?, json!(true), "the profiles")?;
    page.wait_gone(&heading)?;
    page.wait_visible(&css(".coach"))?;
    ctx.close(app.id)
}

fn settings_redesign(ctx: &mut Ctx) -> Result {
    super::start_settings(ctx, "pt-BR")?;
    super::shell::seed_project(ctx, "Demo")?;
    let mut app = ctx.launch(claude_chat(ctx))?;
    size(&mut app.page, 1440, 900)?;
    let opener = app.page.named("button", "settings.open")?.exact();
    app.page.click(&opener)?;
    for (key, control, name) in [
        ("set.general", "[data-opt=set-language]", "settings-redesign-general"),
        ("set.nav.browser", "#blocked-host", "settings-redesign-browser"),
        ("set.subscriptions", ".acct", "settings-redesign-models"),
        ("set.projects", ".pset-head", "settings-redesign-projects"),
        ("set.appearance", ".s-prev", "settings-redesign-appearance"),
    ] {
        let button = app.page.named("button", key)?.exact();
        app.page.click(&button)?;
        let heading = app.page.named("heading", key)?.exact();
        app.page.wait_visible(&heading)?;
        app.page.wait_visible(&css(control))?;
        same(app.page.count(&css(".s-main[data-motion-list]"))?, 0, "the settings page is not animated")?;
        shot(ctx, &mut app, name)?;
    }
    // General scrolled to its end: the Storage group and the data folder row (the disk space fold is in About).
    let general = app.page.named("button", "set.general")?.exact();
    app.page.click(&general)?;
    app.page.wait_visible(&css("[data-opt=set-language]"))?;
    app.page.eval("(() => { const s = document.querySelector('.s-main'); s.scrollTop = s.scrollHeight; })()")?;
    app.page.wait_visible(&css("[data-opt=set-storage-location]"))?;
    shot(ctx, &mut app, "settings-redesign-general-storage")?;
    // A default model with effort levels brings the default effort row, offering the levels the model menu offers.
    let models = app.page.named("button", "set.subscriptions")?.exact();
    app.page.click(&models)?;
    app.page.click(&css("[data-opt=set-default-model] .model-chip"))?;
    app.page.click(&css(".model-menu .model-option").has_text("Haiku"))?;
    app.page.wait_visible(&css("[data-opt=set-default-effort]"))?;
    same(app.page.count(&css("[data-opt=set-default-effort] option"))?, 3, "the default effort offers the three levels of the model menu")?;
    shot(ctx, &mut app, "settings-redesign-models-effort")?;
    let appearance = app.page.named("button", "set.appearance")?.exact();
    app.page.click(&appearance)?;
    app.page.wait_visible(&css(".s-prev"))?;
    size(&mut app.page, 720, 700)?;
    let light = app.page.named("button", "look.manha.name")?.exact();
    app.page.click(&light)?;
    let use_look = app.page.named("button", "set.use")?.exact();
    app.page.click(&use_look)?;
    app.page.wait_for("the light look", "document.documentElement.dataset.base === 'manha'")?;
    same(
        app.page.eval("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.s-main').scrollWidth <= document.querySelector('.s-main').clientWidth")?,
        json!(true),
        "720 px appearance has no horizontal overflow",
    )?;
    shot(ctx, &mut app, "settings-redesign-appearance-light-720")?;
    app.page.press("Escape")?;
    app.page.wait_gone(&css(".settings"))?;
    ctx.close(app.id)
}

fn tutorial_beginner(ctx: &mut Ctx) -> Result {
    let mut app = start_tutorial(ctx)?;
    let page = &mut app.page;
    same(page.inner_text(&css(".coach .coach-n"))?, "1 of 3".to_string(), "the first card's place")?;
    let next = page.named("button", "tour.next")?;
    focus_on_next(page)?;
    // The screen behind the card is out of reach for the keyboard and for assistive technology.
    same(page.eval("document.querySelector('.shell').inert")?, json!(true), "the shell is inert behind the tutorial")?;
    same(page.eval("document.querySelector('.coach').getAttribute('aria-modal')")?.as_str(), Some("true"), "a modal dialog")?;
    for _ in 0..6 {
        page.press("Tab")?;
        ensure(focus_in_card(page)?, || "Tab left the tutorial card".to_string())?;
    }
    page.press("Shift+Tab")?;
    ensure(focus_in_card(page)?, || "Shift+Tab left the tutorial card".to_string())?;
    // The shell's own shortcuts do nothing under it.
    page.press("Control+n")?;
    page.press("Control+,")?;
    same(page.count(&css(".settings"))?, 0, "Settings stays closed under the tutorial")?;
    same(page.count(&css("[role=dialog]"))?, 1, "the card is the only dialog")?;
    shot(ctx, &mut app, "b7-tour-1")?;
    let page = &mut app.page;

    page.click(&next)?;
    page.wait_for("the second card", "document.querySelector('.coach .coach-n')?.textContent === '2 of 3'")?;
    same(
        page.eval("document.activeElement === document.querySelector('.coach .btn.primary')")?,
        json!(true),
        "focus starts on Next again",
    )?;
    shot(ctx, &mut app, "b7-tour-2")?;
    let page = &mut app.page;
    page.click(&next)?;
    page.wait_for("the third card", "document.querySelector('.coach .coach-n')?.textContent === '3 of 3'")?;
    // The last card has Got it and no Skip.
    let skip = page.named("button", "tour.skip")?;
    same(page.count(&skip)?, 0, "no Skip on the last card")?;
    shot(ctx, &mut app, "b7-tour-3")?;
    let page = &mut app.page;
    let done = page.named("button", "tour.finish")?;
    page.click(&done)?;
    page.wait_gone(&css(".tour"))?;
    same(page.eval("document.querySelector('.shell').inert")?, json!(false), "the shell is usable again")?;
    // Focus goes back to a field the person can type in.
    page.wait_for("focus back in the composer", "document.activeElement === document.querySelector('.composer textarea')")?;
    saved(ctx, "tutorialDone to be saved", |s| s["tutorialDone"] == true && s["experience"].is_null())?;
    ctx.close(app.id)?;

    // The next launch has no tutorial, and no first-run step either.
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    let title = app.page.named("heading", "empty.chatTitle")?;
    app.page.wait_visible(&title)?;
    pause(0.5);
    same(app.page.count(&css(".tour, .fr-stage"))?, 0, "nothing of the first run on the next launch")?;
    ctx.close(app.id)
}

fn tutorial_experienced(ctx: &mut Ctx) -> Result {
    // The answer to "Do you already use AI?" now lives in Settings > General; a first run left to teach reads it.
    ctx.write_settings(
        &json!({ "language": "en", "setup": "done", "appearance": { "base": "sala" }, "experience": "experienced", "tutorialDone": false }),
    )?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    app.page.wait_visible(&css(".coach"))?;
    let page = &mut app.page;
    same(page.inner_text(&css(".coach .coach-n"))?, "1 of 2".to_string(), "the first card's place")?;
    let first = card_text(page)?;
    ensure(first.contains(&page.text_of("tour.auto.title")?), || format!("an experienced person starts with Auto: {first}"))?;
    shot(ctx, &mut app, "b7-tour-experienced-1")?;
    let page = &mut app.page;
    let next = page.named("button", "tour.next")?;
    page.click(&next)?;
    page.wait_for("the second card", "document.querySelector('.coach .coach-n')?.textContent === '2 of 2'")?;
    shot(ctx, &mut app, "b7-tour-experienced-2")?;
    let page = &mut app.page;
    // Esc on the last card ends it the same way as the button.
    page.press("Escape")?;
    page.wait_gone(&css(".tour"))?;
    saved(ctx, "tutorialDone to be saved", |s| s["tutorialDone"] == true && s["experience"] == "experienced")?;
    ctx.close(app.id)
}

fn tutorial_waits_for_an_ai(ctx: &mut Ctx) -> Result {
    // The first run asked for the tutorial, but no AI is connected: nothing teaches the composer yet.
    ctx.write_settings(&json!({ "language": "en", "setup": "skipped", "appearance": { "base": "sala" }, "tutorialDone": false }))?;
    let mut app = ctx.launch(no_cli())?;
    let title = app.page.named("heading", "empty.noAiTitle")?;
    app.page.wait_visible(&title)?;
    pause(0.5);
    same(app.page.count(&css(".tour"))?, 0, "no tutorial without an AI")?;
    shot(ctx, &mut app, "b7-no-ai")?;
    ctx.close(app.id)?;
    // With an AI it begins, and Skip ends it for good.
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    app.page.wait_visible(&css(".coach"))?;
    let skip = app.page.named("button", "tour.skip")?;
    app.page.click(&skip)?;
    app.page.wait_gone(&css(".tour"))?;
    saved(ctx, "tutorialDone to be saved", |s| s["tutorialDone"] == true)?;
    ctx.close(app.id)?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    let title = app.page.named("heading", "empty.chatTitle")?;
    app.page.wait_visible(&title)?;
    pause(0.5);
    same(app.page.count(&css(".tour"))?, 0, "a skipped tutorial never comes back")?;
    ctx.close(app.id)
}

fn tutorial_fits_the_window(ctx: &mut Ctx) -> Result {
    ctx.write_settings(&json!({ "language": "en", "setup": "done", "appearance": { "base": "sala" }, "tutorialDone": false }))?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    system_motion(&mut app.page, false)?;
    app.page.wait_visible(&css(".coach"))?;
    app.page.wait_for(
        "full motion after viewport settling",
        "document.documentElement.dataset.motion === 'full' && !document.documentElement.classList.contains('resizing')",
    )?;
    // The window's own buttons stay reachable: the dim does not cover the title bar, and the ring moves with a transform only.
    let reach = "(() => { const e = document.elementFromPoint(innerWidth - 20, 14); return !!e && !!e.closest('.top'); })()";
    app.page.wait_for("the title bar above the dim", reach)?;
    app.page.wait_for("the ring", "document.querySelectorAll('.tour-ring').length === 1")?;
    let moves = app.page.eval("getComputedStyle(document.querySelector('.tour-ring')).transitionProperty")?;
    same(moves.as_str(), Some("transform"), "what the ring animates")?;
    system_motion(&mut app.page, true)?;
    let moves = app.page.eval("getComputedStyle(document.querySelector('.tour-ring')).transitionProperty")?;
    same(moves.as_str(), Some("none"), "reduced motion disables ring transitions")?;
    system_motion(&mut app.page, false)?;
    let inside = "(() => { const r = document.querySelector('.coach').getBoundingClientRect();                   return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 0; })()";
    for step in 0..3 {
        for (width, height) in [(1440, 900), (1100, 700), (899, 700), (800, 600), (720, 480)] {
            size(&mut app.page, width, height)?;
            app.page.wait_for(&format!("card {} inside the {width}x{height} window", step + 1), inside)?;
            if step == 1 && width < 900 {
                // The sidebar is behind its button, so the Projects button is not there to point at: the card is centred, with no
                // pointer and no ring. The card follows the resize a moment after the window does.
                let centred = "(() => { const c = document.querySelector('.coach'); const r = c.getBoundingClientRect(); \
                       return c.getAttribute('data-side') === null && document.querySelectorAll('.tour-ring').length === 0 \
                         && Math.abs(r.x + r.width / 2 - innerWidth / 2) <= 1.5 && Math.abs(r.y + r.height / 2 - innerHeight / 2) <= 1.5; })()";
                app.page.wait_for(&format!("the Projects card centred, with no pointer, at {width} px"), centred)?;
            }
            if step == 2 {
                // The running list's tray is at the foot of the sidebar, which sits behind its button below 900 px. Where the tray
                // shows, the card sits above it or beside it with its pointer on it; where it does not, the card is centred.
                let centred = "(() => { const c = document.querySelector('.coach'); const r = c.getBoundingClientRect();                        return c.getAttribute('data-side') === null && document.querySelectorAll('.tour-ring').length === 0                          && Math.abs(r.x + r.width / 2 - innerWidth / 2) <= 1.5 && Math.abs(r.y + r.height / 2 - innerHeight / 2) <= 1.5; })()";
                let beside = "(() => { const c = document.querySelector('.coach'); const b = document.querySelector('[data-tour=run]').getBoundingClientRect();                        const r = c.getBoundingClientRect(); const side = c.getAttribute('data-side');                        if (side === 'bottom') return r.bottom <= b.top + 0.5 && r.x <= b.right && r.right >= b.left;                        if (side === 'left') return r.left >= b.right - 0.5 && r.y <= b.bottom && r.bottom >= b.top; return false; })()";
                if width < 900 {
                    app.page.wait_for(&format!("the Follow along card centred at {width} px"), centred)?;
                } else {
                    app.page.wait_for(&format!("the Follow along card beside the running tray at {width} px"), beside)?;
                }
            }
            if step == 1 && (width == 1100 || width == 720) {
                shot(ctx, &mut app, &format!("b7-tour-2-at-{width}"))?;
            }
        }
        if step < 2 {
            let next = css(".coach .btn.primary");
            app.page.click(&next)?;
            let expected = format!("document.querySelector('.coach .coach-n')?.textContent === '{} of 3'", step + 2);
            app.page.wait_for("the next card", &expected)?;
        }
    }
    ctx.close(app.id)
}

fn manage_mode_is_plain(ctx: &mut Ctx) -> Result {
    // A finished first run that asked for the tutorial, with no AI connected.
    let kept = json!({ "base": "oficina", "textSize": 16 });
    ctx.write_settings(
        &json!({ "language": "en", "setup": "done", "appearance": kept, "experience": "experienced", "tutorialDone": false }),
    )?;
    let mut app = ctx.launch(no_cli())?;
    let page = &mut app.page;
    let connect = page.named("button", "empty.noAiButton")?;
    let heading = page.named("heading", "setup.title")?;
    page.click(&connect)?;
    page.wait_visible(&heading)?;
    same(page.count(&css(".top-label"))?, 0, "no first-run label outside the first run")?;
    // The window's own Close button has the same name, so the one asked for is looked for inside the dialog.
    let close = css(".fr-stage").role("button", &page.text_of("setup.close")?).exact();
    page.wait_visible(&close)?;
    shot(ctx, &mut app, "b7-manage")?;
    let page = &mut app.page;
    // Esc closes it, and Close closes it too; neither hands over to the first run.
    page.press("Escape")?;
    page.wait_gone(&heading)?;
    // Focus goes back to the button that opened the dialog, whichever way it closed.
    let on_connect = "document.activeElement === document.querySelector('[data-restore=connect]')";
    page.wait_for("focus back on the Connect button after Esc", on_connect)?;
    page.click(&connect)?;
    page.wait_visible(&heading)?;
    page.click(&close)?;
    page.wait_gone(&heading)?;
    page.wait_for("focus back on the Connect button after Close", on_connect)?;
    let title = page.named("heading", "empty.noAiTitle")?;
    page.wait_visible(&title)?;
    same(page.count(&css(".fr-stage"))?, 0, "closing must not hand over to the first run")?;
    // Closing saves the setup choice and nothing else: the look, the answer and the tutorial's state are as they were.
    saved(ctx, "the setup choice to be saved", |s| {
        s["setup"] == "done" && s["appearance"] == kept && s["experience"] == "experienced" && s["tutorialDone"] == false
    })?;
    ctx.close(app.id)
}

fn signed_out_cli_starts_no_tutorial(ctx: &mut Ctx) -> Result {
    ctx.write_settings(&json!({ "language": "en", "setup": "done", "appearance": { "base": "sala" }, "tutorialDone": false }))?;
    // Installed, but the CLI says nobody is signed in: there is no marker file yet.
    let recording = ctx.paths.fixtures.join("setup").join("claude.setup.json");
    let launch = Launch { claude: CliSlot::Fake, codex: CliSlot::Off, recording: Some(recording), ..Launch::default() };
    let mut app = ctx.launch(launch)?;
    let title = app.page.named("heading", "empty.chatTitle")?;
    app.page.wait_visible(&title)?;
    pause(1.0);
    same(app.page.count(&css(".tour"))?, 0, "no tutorial for an AI that is signed out")?;
    ensure(settings(ctx)["tutorialDone"] == false, || "the tutorial is still to come".to_string())?;
    // Signing in elsewhere, then closing Settings: the next look at the account says it is connected.
    std::fs::write(ctx.sb.state.join("claude.signed-in"), "true").map_err(|e| e.to_string())?;
    let page = &mut app.page;
    page.press("Control+,")?;
    page.wait_visible(&css(".settings"))?;
    page.press("Escape")?;
    page.wait_visible(&css(".coach"))?;
    skip_tour(page)?;
    ctx.close(app.id)
}

fn no_tutorial_over_a_restored_chat(ctx: &mut Ctx) -> Result {
    super::shell::seed(ctx, "old", "An old chat", None, 1_790_000_000_000)?;
    ctx.write_settings(&json!({ "language": "en", "setup": "done", "appearance": { "base": "sala" }, "tutorialDone": false }))?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    let page = &mut app.page;
    page.wait_visible(&css(".coach"))?;
    // The window remembers the old conversation, and from now on its snapshot takes 8 s to arrive, from the first frame on.
    page.eval("localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: 'old' }))")?;
    page.cdp.call("Page.enable", json!({}))?;
    page.cdp.call(
        "Page.addScriptToEvaluateOnNewDocument",
        json!({ "source": "(() => { const real = window.fetch.bind(window); window.fetch = (url, init) => String(url).endsWith('/open') ? new Promise((r) => setTimeout(r, 8000)).then(() => real(url, init)) : real(url, init); })()" }),
    )?;
    page.reload()?;
    page.wait_for("the page to start over with the hold in place", "String(window.fetch).includes('setTimeout')")?;
    // The check of the account takes a moment; the tutorial must not start while the conversation is still on its way.
    for _ in 0..25 {
        same(page.count(&css(".tour"))?, 0, "no tutorial over a conversation that is still opening")?;
        pause(0.2);
    }
    page.wait_visible(&css("article").has_text("An old chat: the answer"))?;
    pause(0.5);
    same(page.count(&css(".tour"))?, 0, "no tutorial over the opened conversation")?;
    ensure(settings(ctx)["tutorialDone"] == false, || "the tutorial is still to come".to_string())?;
    ctx.close(app.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_scenario_has_its_own_name() {
        let mut names: Vec<&str> = scenarios().iter().map(|s| s.name).collect();
        let all = names.len();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), all);
    }
}
