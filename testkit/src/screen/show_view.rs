//! Views the AI draws with `show_view`, in the app: a flow diagram, a chart, a comparison and an interactive explainer,
//! written as a model following the guide would write them, at 1280 and 720 wide in the light and the dark look. A real
//! click on a button inside a view fills the message box and sends nothing. Each size and look is photographed as
//! `show-view-<view>-<look>-<width>.png`.
use super::shell::set_size;
use super::{Result, Scenario, ensure};
use crate::app::Ctx;
use crate::page::css;
use crate::sandbox::{CliSlot, Launch};
use serde_json::{Value, json};

pub fn scenarios() -> Vec<Scenario> {
    vec![Scenario { name: "show view: the drawings size to their content and a button only fills the message box", run }]
}

const VIEWS: [(&str, &str, &str); 5] = [
    ("flow", "How an order reaches the kitchen", include_str!("show_view/flow.html")),
    ("speed", "Load time by screen", include_str!("show_view/chart.html")),
    ("layout", "Two ways to do the signup", include_str!("show_view/compare.html")),
    ("cakes", "What is left each month", include_str!("show_view/explainer.html")),
    ("pick", "Your choice", r#"<button type="button" style="width:100%;height:64px" onclick="sendPrompt('Use option B')">Use B</button>"#),
];

/// Every live frame on screen reported its height: its place no longer has the starting one.
/// A conversation just opened keeps to its end while the views under it grow, so a view it moved away is brought back.
const DRAWN: &str = "(() => { const s = document.querySelector('.show-view[data-view=\"VIEW\"] .show-view-stage'); \
    const at = s?.getBoundingClientRect(); if (at && (at.bottom < 0 || at.top > innerHeight)) s.scrollIntoView({ block: 'center' }); \
    return !!s && !!s.querySelector('iframe') && s.style.height !== '160px'; })()";

fn conversation(now: u64) -> Value {
    let text = "Here is how it works today, what is slow, and the two ways to fix the signup.";
    let tools: Vec<Value> = VIEWS
        .iter()
        .map(|(id, title, html)| {
            json!({ "id": format!("call-{id}"), "name": "ShowView", "ok": true, "at": text.len(),
                "input": { "id": id, "title": title, "html": html } })
        })
        .collect();
    json!({
        "id": "show-view", "title": "Views", "area": "chat", "createdAt": now - 60_000, "updatedAt": now,
        "sessions": {}, "queued": [],
        "messages": [
            { "id": "q1", "role": "user", "text": "Show me how orders work and what to fix.", "at": now - 60_000 },
            { "id": "a1", "role": "assistant", "text": text, "at": now - 50_000, "status": "done", "vendor": "claude", "tools": tools }
        ]
    })
}

fn run(ctx: &mut Ctx) -> Result {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64;
    let folder = ctx.sb.data.join("conversations");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("show-view.json"), conversation(now).to_string()).map_err(|e| e.to_string())?;
    ctx.write_settings(&json!({ "language": "en", "setup": "done", "tutorialDone": true,
        "appearance": { "base": "manha", "motion": "none" } }))?;
    // The message box shows only with an AI connected.
    let mut app = ctx.launch(Launch { claude: CliSlot::Fake, ..Launch::default() })?;
    for look in ["manha", "sala"] {
        app.page.eval(&format!(
            "window.__TAURI_INTERNALS__.invoke('save_settings', {{ patch: {{ appearance: {{ base: '{look}' }} }} }}).then(() => true)"
        ))?;
        set_size(&mut app.page, 1280, 900)?;
        app.page.reload()?;
        app.page.wait_for("the look", &format!("document.documentElement.dataset.base === '{look}'"))?;
        app.page.click(&css(".list .item").has_text("Views"))?;
        for width in [1280, 720] {
            set_size(&mut app.page, width, 900)?;
            for (id, ..) in VIEWS {
                app.page.wait_for("the view's place", &format!("!!document.querySelector('.show-view[data-view=\"{id}\"]')"))?;
                app.page
                    .eval(&format!("document.querySelector('.show-view[data-view=\"{id}\"]').scrollIntoView({{ block: 'center' }})"))?;
                app.page.wait_for(&format!("{id} drawn"), &DRAWN.replace("VIEW", id))?;
                // The frame paints after it reports; nothing outside an isolated frame can ask it.
                std::thread::sleep(std::time::Duration::from_millis(500));
                let live = app.page.eval("document.querySelectorAll('.show-view-frame').length")?;
                ensure(live.as_u64().is_some_and(|n| n <= 3), || format!("{look} {width}: {live} live frames"))?;
                ctx.shot(&mut app, &format!("show-view-{id}-{look}-{width}"))?;
            }
        }
    }
    // A real click inside the frame only offers its words; the person's click on Faber's own button puts them in the message
    // box, and nothing is sent.
    app.page.click(&css(".show-view[data-view=\"pick\"] iframe"))?;
    app.page.wait_visible(&css(".show-view[data-view=\"pick\"] .show-view-use"))?;
    let kept = app.page.eval("document.activeElement?.matches('.show-view[data-view=\"pick\"] iframe')")?;
    ensure(kept == true, || "the page the person pressed lost the keyboard".into())?;
    let early = app.page.eval("[...document.querySelectorAll('textarea')].some((t) => t.value === 'Use option B')")?;
    ensure(early == false, || "the page filled the message box by itself".into())?;
    // New words settle before a click takes them.
    std::thread::sleep(std::time::Duration::from_millis(700));
    app.page.click(&css(".show-view[data-view=\"pick\"] .show-view-use"))?;
    app.page
        .wait_for("the words in the message box", "[...document.querySelectorAll('textarea')].some((t) => t.value === 'Use option B')")?;
    let sent = app.page.eval("document.querySelectorAll('.you').length")?;
    ensure(sent == 1, || format!("a view's button sent a message: {sent}"))?;
    ctx.close(app.id)
}
