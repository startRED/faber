//! The two homes (the new conversation of Chat and the first screen of a project): how they look, what moves while the
//! person does nothing, and that nothing moves with reduced motion or while the window is hidden.

use super::{Result, Scenario, claude_chat, ensure, pause, system_motion};
use crate::app::{Ctx, Opened};
use crate::page::css;
use serde_json::{Value, json};

pub fn scenarios() -> Vec<Scenario> {
    vec![
        Scenario { name: "homes: the Chat home and the Projects home look alive, and stand still with reduced motion", run: looks },
        Scenario {
            name: "homes: the project home reads in plain words and few lines at 1280x800, its settings live in Settings",
            run: plain_rows_at_1280,
        },
        Scenario {
            name: "homes: idle life costs the processor little, and nothing while the window is hidden",
            run: costs_nothing_while_hidden,
        },
    ]
}

/// The owner's own first screens: a name, two projects and some conversations to pick up.
fn start(ctx: &mut Ctx) -> Result<Opened> {
    ctx.write_settings(&json!({
        "language": "pt-BR",
        "setup": "done",
        "appearance": { "base": "sala" },
        "tutorialDone": true,
        "userName": "Erick"
    }))?;
    let git = super::projects_ui::fixture(ctx)?;
    let projects = ctx.sb.data.join("projects.json");
    let mut list: Vec<serde_json::Value> =
        serde_json::from_slice(&std::fs::read(&projects).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let folder = ctx.sb.data.join("iridium");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    list.push(json!({ "id": "iridium", "name": "Iridium", "path": folder.to_string_lossy() }));
    std::fs::write(&projects, serde_json::to_vec(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let folder = ctx.sb.data.join("conversations");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64;
    for (i, (title, area, project)) in [
        ("Quero que você faça uma reformulação completa do Iridium", "project", Some("iridium")),
        ("Configure o projeto para atualizar no momento certo", "project", Some("iridium")),
        ("Olá", "project", Some("demo")),
        ("Explique a cota do Codex em palavras simples", "chat", None),
    ]
    .into_iter()
    .enumerate()
    {
        let at = now - 3_600_000 * (i as u64 + 1);
        let mut conversation = json!({ "id": format!("c{i}"), "title": title, "area": area, "sessions": {}, "createdAt": at, "updatedAt": at,
            "messages": [{ "id": format!("m{i}"), "role": "user", "text": title, "at": at }] });
        if let Some(project) = project {
            conversation["projectId"] = json!(project);
        }
        // The second was started by the first one's agent, so the sidebar shows it under it.
        if i == 1 {
            conversation["startedBy"] = json!("c0");
        }
        std::fs::write(folder.join(format!("c{i}.json")), conversation.to_string()).map_err(|e| e.to_string())?;
    }
    let mut launch = claude_chat(ctx);
    launch.git_bin = git.git_bin;
    ctx.launch(launch)
}

/// What is alive on the screen now: the idle composer, how many animations run, the motion level and whether the window counts
/// as hidden.
const LIFE: &str = r#"(() => ({
  ghost: !!document.querySelector('.composer .idle-box'),
  hints: document.querySelectorAll('.composer .g-hint').length,
  carets: document.querySelectorAll('.composer .g-caret').length,
  running: document.getAnimations().filter((a) => a.playState === 'running').length,
  // The dust, the glow and the black hole move on timers of their own, not as CSS animations.
  timers: document.querySelectorAll('.dust[data-live=on], canvas.amb-hole[data-live=on]').length,
  level: document.documentElement.dataset.motion,
  hidden: document.hidden,
  paused: document.documentElement.classList.contains('hidden-win'),
  projectLight: !!document.querySelector('.ambient.project'),
  chatLight: !!document.querySelector('.ambient:not(.project):not(:has(.amb-hole))'),
}))()"#;

fn life(app: &mut Opened) -> Result<Value> {
    app.page.eval(LIFE)
}

/// The size of the owner's own screenshots.
fn big(app: &mut Opened) -> Result {
    app.page
        .cdp
        .call("Emulation.setDeviceMetricsOverride", json!({ "width": 1920, "height": 1080, "deviceScaleFactor": 1, "mobile": false }))
        .map(|_| ())
}

fn open_project(app: &mut Opened) -> Result {
    let projects = app.page.named("button", "area.projects")?.exact();
    app.page.click(&projects)?;
    app.page.click(&css(".prow .item").has_text("Demo"))?;
    app.page.wait_visible(&css(".welcome-grid .hello").has_text("Demo"))
}

fn moves(state: &Value) -> bool {
    state["running"].as_u64().unwrap_or(0) + state["timers"].as_u64().unwrap_or(0) > 0
}

fn still(state: &Value) -> bool {
    state["ghost"] == false && state["carets"] == 0 && state["running"] == 0 && state["timers"] == 0
}

/// Nothing runs: no animation and no timer of an effect.
fn calm(state: &Value) -> bool {
    state["running"] == 0 && state["timers"] == 0
}

/// Dark Room's homes are still, as the boards draw them; the other looks keep the effects of their own. Oficina is the one the
/// scenarios use when they need something to move.
fn lively(app: &mut Opened) -> Result {
    app.page.eval("window.__TAURI_INTERNALS__.invoke('save_settings', { patch: { appearance: { base: 'oficina' } } }).then(() => true)")?;
    app.page.reload()?;
    app.page.wait_visible(&css(".hello"))?;
    super::app::focus(&mut app.page, true)?;
    pause(1.5);
    Ok(())
}

fn looks(ctx: &mut Ctx) -> Result {
    let mut app = start(ctx)?;
    big(&mut app)?;
    system_motion(&mut app.page, false)?;
    app.page.wait_visible(&css(".hello"))?;
    // The effects also rest while another app has the focus; the hidden test window never has it on its own.
    super::app::focus(&mut app.page, true)?;
    pause(1.5);
    let chat = life(&mut app)?;
    ensure(chat["hidden"] == false, || format!("the test window counts as hidden: {chat}"))?;
    ensure(chat["ghost"] == false && chat["hints"] == 0, || format!("the Chat home has the board placeholder only, no hint: {chat}"))?;
    ensure(chat["chatLight"] == false && chat["projectLight"] == false && calm(&chat), || {
        format!("Dark Room's Chat home is still, with no light: {chat}")
    })?;
    ctx.shot(&mut app, "homes-chat")?;
    open_project(&mut app)?;
    pause(1.5);
    let project = life(&mut app)?;
    ensure(project["ghost"] == false && project["hints"] == 0, || {
        format!("the Projects home has the board placeholder only, no hint: {project}")
    })?;
    ensure(project["projectLight"] == false && project["chatLight"] == false && calm(&project), || {
        format!("Dark Room's Projects home is still, with no light or hole: {project}")
    })?;
    ensure(app.page.count(&css(".welcome-grid .hello"))? == 1, || "the Projects home has the greeting of a home".into())?;
    // One column: no suggestions, and the project's current task on top as one card (Demo has one conversation). Any further
    // conversation waits inside the closed "More from this project" entry, so none is listed loose on the page.
    ensure(app.page.count(&css(".welcome-grid .try"))? == 0, || "the Projects home shows the Chat suggestions".into())?;
    let cards = app.page.count(&css(".welcome-grid .w-main .project-task"))?;
    ensure(cards == 1, || format!("the Projects home shows {cards} task cards, expected exactly 1"))?;
    let loose = app.page.count(&css(".welcome-grid .w-main .resume .rrow"))?;
    ensure(loose == 0, || format!("the Projects home lists {loose} conversations loose under its composer, expected none"))?;
    ctx.shot(&mut app, "homes-project")?;
    // A look with effects of its own keeps them on both homes.
    lively(&mut app)?;
    let project = life(&mut app)?;
    ensure(project["ghost"] == false && project["hints"] == 0, || {
        format!("the Projects home has the board placeholder only, no hint: {project}")
    })?;
    ensure(project["projectLight"] == true && project["chatLight"] == false, || format!("the Projects home has its own light: {project}"))?;
    ensure(moves(&project), || format!("something moves on the Projects home: {project}"))?;
    // With reduced motion both homes stand completely still and the fields show their plain placeholders.
    system_motion(&mut app.page, true)?;
    pause(0.6);
    let quiet = life(&mut app)?;
    ensure(still(&quiet), || format!("the Projects home moves with reduced motion: {quiet}"))?;
    ctx.shot(&mut app, "homes-project-reduced")?;
    // Iridium's second conversation was started by its first one's agent and never opened, so it folds under it.
    app.page.click(&css(".prow .item").has_text("Iridium"))?;
    let fold = css(".helper-fold[data-helpers-of=\"c0\"]");
    app.page.wait_visible(&fold)?;
    ensure(app.page.count(&css(".crow.child .item").has_text("Configure o projeto"))? == 0, || {
        "an unopened helper shows before its fold opens".into()
    })?;
    app.page.click(&fold)?;
    app.page.wait_visible(&css(".crow.child .item").has_text("Configure o projeto"))?;
    ctx.shot(&mut app, "homes-nested")?;
    // Exact: the rows to pick up name their area, and a chat row says "Chat" too.
    let chat = app.page.named("button", "area.chat")?.exact();
    app.page.click(&chat)?;
    app.page.wait_visible(&css(".hello"))?;
    pause(0.6);
    let quiet = life(&mut app)?;
    ensure(still(&quiet), || format!("the Chat home moves with reduced motion: {quiet}"))?;
    ctx.shot(&mut app, "homes-chat-reduced")?;
    // Motion comes back when the preference does.
    system_motion(&mut app.page, false)?;
    pause(0.6);
    let again = life(&mut app)?;
    ensure(again["chatLight"] == true && moves(&again), || format!("motion did not come back: {again}"))
}

/// The cost of standing still, in percent of one processor core, over `seconds` with nobody touching the window.
fn cpu(ctx: &mut Ctx, app: &Opened, seconds: f64) -> Result<f64> {
    let before = ctx.cpu_seconds(app.id)?;
    pause(seconds);
    Ok((ctx.cpu_seconds(app.id)? - before) / seconds * 100.0)
}

fn costs_nothing_while_hidden(ctx: &mut Ctx) -> Result {
    let mut app = start(ctx)?;
    big(&mut app)?;
    system_motion(&mut app.page, false)?;
    app.page.wait_visible(&css(".hello"))?;
    super::app::focus(&mut app.page, true)?;
    // Dark Room's homes are still, so the cost of effects is measured in a look that has some.
    lively(&mut app)?;
    pause(3.0);
    let chat = cpu(ctx, &app, 8.0)?;
    open_project(&mut app)?;
    pause(3.0);
    let project = cpu(ctx, &app, 8.0)?;
    // The window goes to the tray or is minimized: the page learns it through `visibilitychange`.
    app.page.eval("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); 1")?;
    pause(2.0);
    let state = life(&mut app)?;
    ensure(state["paused"] == true && still(&state), || format!("a hidden window still moves: {state}"))?;
    let hidden = cpu(ctx, &app, 8.0)?;
    app.page.eval("Reflect.deleteProperty(document, 'hidden'); document.dispatchEvent(new Event('visibilitychange')); 1")?;
    pause(1.0);
    let back = life(&mut app)?;
    ensure(back["paused"] == false && moves(&back), || format!("a shown window stays still: {back}"))?;
    system_motion(&mut app.page, true)?;
    pause(2.0);
    let reduced = cpu(ctx, &app, 8.0)?;
    ctx.notes.push(format!(
        "idle CPU, percent of one core: Chat home {chat:.1}, Projects home {project:.1}, hidden {hidden:.1}, reduced motion {reduced:.1}"
    ));
    // A hidden window must not cost more than a still one, give or take the noise of the measurement.
    ensure(hidden <= reduced + 3.0, || format!("hidden {hidden:.1}% against still {reduced:.1}%"))
}

/// What the safety rows look like at the owner's common window size: every choice and sentence reads in a few clean lines.
const ROWS: &str = r#"(() => {
  const lines = (el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || '20'));
  const rows = [...document.querySelectorAll('.p-status, .p-resume .rrow .t, .p-sheet p')].map((el) => ({ text: el.textContent.trim().slice(0, 40), lines: lines(el) }));
  const meta = document.querySelector('.p-meta');
  return { rows, meta: meta ? meta.textContent.trim() : '', title: meta?.title ?? '', scrolls: document.querySelector('.projects-stage')?.scrollHeight > document.querySelector('.projects-stage')?.clientHeight };
})()"#;

// The Original project row reads the path, one plain line on what it keeps, and Open folder.
fn plain_rows_at_1280(ctx: &mut Ctx) -> Result {
    let mut app = start(ctx)?;
    app.page
        .cdp
        .call("Emulation.setDeviceMetricsOverride", json!({ "width": 1280, "height": 800, "deviceScaleFactor": 1, "mobile": false }))?;
    system_motion(&mut app.page, false)?;
    app.page.wait_visible(&css(".hello"))?;
    pause(1.0);
    app.page.wait_visible(&css(".top .crumb").has_text("Chat"))?;
    app.page.wait_visible(&css(".home-resume").has_text("Recentes dos projetos"))?;
    ctx.shot(&mut app, "homes-chat-1280")?;
    let project_row = css(".home-resume-row").has_text("Olá");
    app.page.click(&project_row)?;
    app.page.wait_visible(&css(".top .crumb").has_text("Demo"))?;
    ctx.shot(&mut app, "homes-conversation-1280")?;
    app.page.press("Control+b")?;
    app.page.wait_for("the sidebar is folded", "document.querySelector('.side-toggle')?.getAttribute('aria-expanded') === 'false'")?;
    app.page.press("Control+b")?;
    app.page.wait_for("the sidebar is restored", "document.querySelector('.side-toggle')?.getAttribute('aria-expanded') === 'true'")?;
    open_project(&mut app)?;
    pause(1.0);
    let state = app.page.eval(ROWS)?;
    for row in state["rows"].as_array().cloned().unwrap_or_default() {
        ensure(row["lines"].as_u64().unwrap_or(9) <= 2, || format!("a row wraps awkwardly at 1280x800: {row}"))?;
    }
    let meta = state["meta"].as_str().unwrap_or_default();
    ensure(!meta.contains("Fixture") && !meta.contains('<') && meta.split_whitespace().count() <= 16, || {
        format!("the home shows raw repository facts: {meta}")
    })?;
    ensure(meta.contains(state["title"].as_str().unwrap_or_default()) && !state["title"].as_str().unwrap_or_default().is_empty(), || {
        format!("the full path is on hover: {state}")
    })?;
    // Nothing of the project's settings is on its screen: no switches, no choices, no list of commands.
    let crowd = "document.querySelectorAll('.welcome-grid :is(input[role=switch], .seg-ctl, .proof-list, details:not(.home-more))').length";
    ensure(app.page.eval(crowd)?.as_u64() == Some(0), || "the project home shows settings".into())?;
    app.page.wait_visible(&css(".home-section").has_text("Nova tarefa"))?;
    app.page.wait_visible(&css(".original-project").has_text("Projeto original"))?;
    ctx.shot(&mut app, "homes-project-1280")?;
    super::shell::set_size(&mut app.page, 720, 480)?;
    app.page.click(&css(".top .side-toggle"))?;
    app.page.wait_visible(&css(".side.shown"))?;
    ctx.shot(&mut app, "homes-narrow-sidebar-720")?;
    app.page.press("Escape")?;
    ctx.shot(&mut app, "homes-narrow-project-720")?;
    super::shell::set_size(&mut app.page, 1280, 800)?;
    // Its settings are one closed entry in Settings, Projects.
    let settings = app.page.named("button", "settings.open")?.exact();
    app.page.click(&settings)?;
    let name = app.page.text_of("set.projects")?;
    app.page.click(&css(".s-nav .item").has_text(&name))?;
    app.page.click(&css(".pset-head").has_text("Demo"))?;
    app.page.wait_visible(&css("[data-testid=pset-checks]"))?;
    pause(0.6);
    ctx.shot(&mut app, "settings-projects")?;
    app.page.press("Escape")?;
    app.page.eval("window.__TAURI_INTERNALS__.invoke('save_settings', { patch: { appearance: { base: 'manha' } } }).then(() => true)")?;
    app.page.reload()?;
    open_project(&mut app)?;
    app.page.wait_for("the light look", "getComputedStyle(document.documentElement).colorScheme === 'light'")?;
    ctx.shot(&mut app, "homes-light-project-1280")?;
    super::shell::set_size(&mut app.page, 720, 480)?;
    ctx.shot(&mut app, "homes-light-project-720")
}
