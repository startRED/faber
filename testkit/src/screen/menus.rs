//! Right-click (R123): the browser's own menu never shows, and Faber's short menus open where they help.

use super::{Result, Scenario, ask, claude_chat, ensure, same, start_settings};
use crate::app::Ctx;
use crate::page::{Page, css};
use std::time::Duration;

const QUESTION: &str = "In one sentence: why is the sky blue?";

/// A point near the left edge of `.main` whose element, up to `.main`, holds no text of its own and is no field, button,
/// link, paragraph or focusable row: the empty margin beside the thread.
const EMPTY_SPOT: &str = "(() => {
  const m = document.querySelector('.main'); const r = m.getBoundingClientRect();
  const own = (n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
  const busy = 'p,li,button,a,input,textarea,select,[contenteditable],[tabindex],img,svg';
  for (const fy of [0.1, 0.25, 0.4, 0.55, 0.7]) for (const dx of [6, 16]) {
    const x = r.left + dx, y = r.top + r.height * fy, el = document.elementFromPoint(x, y);
    if (!el || !m.contains(el)) continue;
    let ok = true;
    for (let n = el; n; n = n.parentElement) { if (own(n) || n.matches(busy)) { ok = false; break; } if (n === m) break; }
    if (ok) return { x, y };
  }
  return null;
})()";

pub fn scenarios() -> Vec<Scenario> {
    vec![
        Scenario { name: "right-click opens Faber's short menus on a chat and a text field, and nothing anywhere else", run: right_click },
        Scenario { name: "composer redesign: model, access and completion menus", run: composer_menus },
    ]
}

fn composer_menus(ctx: &mut Ctx) -> Result {
    start_settings(ctx, "pt-BR")?;
    // A project with one conversation: the home's recent list shows, and its "Open Projects" button is what the access menu
    // must not cover (board 1-03 has no list on a first home, so this scenario needs a project conversation).
    let folder = ctx.sb.data.join("demo");
    std::fs::create_dir_all(&folder).map_err(|e| format!("{}: {e}", folder.display()))?;
    let projects = serde_json::json!([{ "id": "demo", "name": "Demo", "path": folder.to_string_lossy() }]);
    std::fs::write(ctx.sb.data.join("projects.json"), projects.to_string()).map_err(|e| e.to_string())?;
    let conversations = ctx.sb.data.join("conversations");
    std::fs::create_dir_all(&conversations).map_err(|e| e.to_string())?;
    let id = "5f1c0000-0000-4000-8000-0000000000d1";
    let body = serde_json::json!({ "id": id, "title": "Project work", "area": "project", "projectId": "demo", "sessions": {}, "createdAt": 1, "updatedAt": 1, "messages": [] });
    std::fs::write(conversations.join(format!("{id}.json")), body.to_string()).map_err(|e| e.to_string())?;
    let mut app = ctx.launch(claude_chat(ctx))?;
    composer_size(&mut app.page, 1440, 900)?;
    let chip = css(".composer .model-chip");
    let field = css(".composer textarea");
    app.page.wait_enabled(&chip)?;
    ctx.shot(&mut app, "composer-home-1440")?;
    // The home composer shows the board's placeholder only: no rotating hint or typing bar.
    same(
        app.page.eval("!!document.querySelector('.composer .idle-box')")?.as_bool(),
        Some(false),
        "the home composer has no rotating hint",
    )?;

    app.page.press_on(&field, "Control+m")?;
    app.page.wait_visible(&css(".model-auto-note"))?;
    ctx.shot(&mut app, "composer-auto-1440")?;
    app.page.click(&css(".model-group.claude"))?;
    app.page.click(&css(".model-content .model-option").has_text("Claude Haiku"))?;
    app.page.click(&chip)?;
    app.page.wait_visible(&css(".model-content .seg-ctl"))?;
    ctx.shot(&mut app, "composer-model-1440")?;
    app.page.press("Escape")?;
    app.page.click(&css(".composer .permission-chip button"))?;
    wait_access(&mut app.page)?;
    // The open menu is drawn over the home content beneath it: the point inside its top-left corner belongs to the menu.
    let on_top = app.page.eval(
        "(() => { const m = document.querySelector('.composer .permission-chip .st-menu').getBoundingClientRect(); return !!document.elementFromPoint(m.left + 24, m.top + 24)?.closest('.st-menu'); })()",
    )?;
    same(on_top.as_bool(), Some(true), "the access menu is drawn over the home content beneath it")?;
    ctx.shot(&mut app, "composer-access-1440")?;
    app.page.press("Escape")?;

    app.page.click(&chip)?;
    app.page.click(&css(".model-vendors .model-group:first-child"))?;
    let use_auto = app.page.text_of("model.useAuto")?;
    app.page.click(&css(".model-content .model-option").has_text(&use_auto))?;
    ask(&mut app.page, QUESTION)?;
    app.page.wait_visible(&css(".dock .composer"))?;
    app.page.wait_visible(&css("article.ai .md"))?;
    app.page.click(&chip)?;
    app.page.wait_visible(&css(".model-auto-note b"))?;
    ctx.shot(&mut app, "composer-auto-picked-1440")?;
    app.page.press("Escape")?;
    super::select_model(&mut app.page, "Claude Haiku")?;
    ctx.shot(&mut app, "composer-reply-1440")?;
    let id = app.page.eval("window.__TAURI_INTERNALS__.invoke('state').then(s => s.conversations.find((c) => c.area === 'chat').id)")?;
    let id = id.as_str().ok_or("the chat has no saved id")?;
    let folder = ctx.sb.data.with_file_name("data-chat-work").join(id);
    std::fs::write(folder.join("recipe.md"), "Recipe").map_err(|err| err.to_string())?;
    app.page.fill(&field, "@rec")?;
    app.page.wait_visible(&css(".mentions [role=option]").has_text("recipe.md"))?;
    ctx.shot(&mut app, "composer-files-1440")?;
    app.page.fill(&field, "/rec")?;
    app.page.wait_visible(&css(".mentions [role=option]").has_text("/recap"))?;
    ctx.shot(&mut app, "composer-slash-1440")?;
    app.page.press("Escape")?;
    composer_size(&mut app.page, 720, 480)?;
    app.page.click(&chip)?;
    app.page.wait_visible(&css(".model-menu"))?;
    app.page.wait_for(
        "the effort row to show whole at 720 px, with the chosen row above it",
        "(() => { const m = document.querySelector('.model-menu').getBoundingClientRect(), e = document.querySelector('.model-menu .model-efforts .seg-ctl').getBoundingClientRect(), row = document.querySelector('.model-content .model-option[aria-pressed=true]').getBoundingClientRect(), pin = document.querySelector('.model-menu .model-efforts').getBoundingClientRect(); return e.height > 0 && e.top >= m.top && e.bottom <= m.bottom && m.bottom <= innerHeight && row.top >= m.top && row.bottom <= pin.top + 0.5; })()",
    )?;
    ctx.shot(&mut app, "composer-model-720")?;
    ctx.close(app.id)?;

    let light_settings =
        serde_json::json!({ "language": "pt-BR", "setup": "done", "appearance": { "base": "manha" }, "tutorialDone": true });
    std::fs::write(ctx.sb.data.join("settings.json"), light_settings.to_string()).map_err(|err| err.to_string())?;
    let mut light = ctx.launch(claude_chat(ctx))?;
    composer_size(&mut light.page, 720, 480)?;
    light.page.wait_enabled(&chip)?;
    light.page.wait_for("the Morning theme to apply", "document.documentElement.style.colorScheme === 'light'")?;
    light.page.click(&css(".composer .permission-chip button"))?;
    wait_access(&mut light.page)?;
    light.page.wait_for(
        "the access menu to fit at 720 px",
        "(() => { const r = document.querySelector('.composer .permission-chip .st-menu').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()",
    )?;
    light.page.wait_for(
        "no access row cut under the menu's title",
        "(() => { const head = document.querySelector('.composer .permission-chip .st-menu-head').getBoundingClientRect().bottom; return [...document.querySelectorAll('.composer .permission-chip .st-menu-opt')].every(r => { const b = r.getBoundingClientRect(); return b.top >= head - 0.5 || b.bottom <= head + 0.5; }); })()",
    )?;
    ctx.shot(&mut light, "composer-access-light-720")?;
    ctx.close(light.id)
}

fn wait_access(page: &mut Page) -> Result {
    page.wait_visible(&css(".composer .permission-chip [aria-selected=true]"))?;
    page.wait_for(
        "the access menu to settle",
        "document.querySelector('.composer .permission-chip .st-menu').getAnimations().every(a => a.playState !== 'running')",
    )
}

fn composer_size(page: &mut Page, width: u32, height: u32) -> Result {
    page.cdp.call(
        "Emulation.setDeviceMetricsOverride",
        serde_json::json!({ "width": width, "height": height, "deviceScaleFactor": 1, "mobile": false }),
    )?;
    page.wait_for("the viewport to resize", &format!("innerWidth === {width}"))
}

/// The words of the open menu, in order.
fn menu_words(page: &mut Page) -> Result<Vec<String>> {
    let found = page.eval("[...document.querySelectorAll('.cmenu:not(.leaving) [role=menuitem]')].map((b) => b.textContent)")?;
    Ok(found.as_array().map(|all| all.iter().filter_map(|w| w.as_str().map(str::to_string)).collect()).unwrap_or_default())
}

fn wait_menu_gone(page: &mut Page) -> Result {
    page.wait_for("the menu to leave", "!document.querySelector('.cmenu')")
}

fn right_click(ctx: &mut Ctx) -> Result {
    start_settings(ctx, "en")?;
    let launch = claude_chat(ctx);
    let mut app = ctx.launch(launch)?;
    let page = &mut app.page;
    ask(page, QUESTION)?;
    page.wait_visible(&css(".list .crow .item").has_text(QUESTION))?;
    // What the page decided about every right-click after Faber's own handlers: the browser's menu is stopped in all of them.
    page.eval("window.__rc = []; window.addEventListener('contextmenu', (e) => window.__rc.push(e.defaultPrevented)); true")?;

    // A chat in the sidebar: Rename, Pin, Export, Move to group, Archive, Delete.
    page.right_click(&css(".list .crow"))?;
    page.wait_visible(&css(".cmenu"))?;
    let (rename, pin, archive, delete) =
        (page.text_of("menu.rename")?, page.text_of("menu.pin")?, page.text_of("menu.archive")?, page.text_of("menu.delete")?);
    same(
        menu_words(page)?,
        vec![rename.clone(), pin, page.text_of("menu.export")?, page.text_of("menu.moveToGroup")?, archive.clone(), delete],
        "the menu of a chat",
    )?;
    // The animation has settled when the shot is taken.
    std::thread::sleep(Duration::from_millis(400));
    ctx.shot(&mut app, "chat-menu")?;
    let page = &mut app.page;
    page.press("Escape")?;
    wait_menu_gone(page)?;

    // Rename turns the row into a text box that keeps what is typed.
    page.right_click(&css(".list .crow"))?;
    page.wait_visible(&css(".cmenu"))?;
    page.click(&css(".cmenu [role=menuitem]").has_text(&rename))?;
    let box_ = css(".list .crow input.rename");
    page.wait_visible(&box_)?;
    page.fill(&box_, "The blue sky")?;
    page.press("Enter")?;
    page.wait_visible(&css(".list .crow .item").has_text("The blue sky"))?;

    // Archive takes the open chat off the list, and one line with Unarchive takes the composer's place until it comes back.
    page.right_click(&css(".list .crow"))?;
    page.wait_visible(&css(".cmenu"))?;
    page.click(&css(".cmenu [role=menuitem]").has_text(&archive))?;
    page.wait_visible(&css(".archived-bar"))?;
    page.wait_gone(&css(".list .crow"))?;
    same(page.count(&css(".dock .composer"))?, 0, "composers of an archived chat")?;
    wait_menu_gone(page)?;
    ctx.shot(&mut app, "archived")?;
    let page = &mut app.page;
    let unarchive = page.text_of("menu.unarchive")?;
    page.click(&css(".archived-bar button").has_text(&unarchive))?;
    page.wait_visible(&css(".list .crow .item").has_text("The blue sky"))?;
    page.wait_visible(&css(".dock .composer"))?;

    // The title bar, the sidebar footer and an empty spot of the main area show nothing at all.
    for place in ["header.top", ".side-foot"] {
        page.right_click(&css(place))?;
        std::thread::sleep(Duration::from_millis(150));
        same(page.count(&css(".cmenu"))?, 0, &format!("menus after a right-click on {place}"))?;
    }
    // The middle of the main area holds the thread now, whose messages and Faber rows have menus of their own.
    let spot = page.eval(EMPTY_SPOT)?;
    let (Some(x), Some(y)) = (spot["x"].as_f64(), spot["y"].as_f64()) else {
        return Err("no empty spot in .main to right-click: every probe landed on text, a field or a button".into());
    };
    page.cdp.right_click_at(x, y)?;
    std::thread::sleep(Duration::from_millis(150));
    same(page.count(&css(".cmenu"))?, 0, "menus after a right-click on an empty spot of .main")?;

    // A text field: Cut, Copy, Paste, Select all, working through the real clipboard.
    let composer = page.labelled("composer.message")?;
    page.fill(&composer, "hello world")?;
    page.right_click(&composer)?;
    page.wait_visible(&css(".cmenu"))?;
    let words = [page.text_of("menu.cut")?, page.text_of("menu.copy")?, page.text_of("menu.paste")?, page.text_of("menu.selectAll")?];
    same(menu_words(page)?, words.to_vec(), "the menu of a text field")?;
    std::thread::sleep(Duration::from_millis(400));
    ctx.shot(&mut app, "text-menu")?;
    let page = &mut app.page;
    page.click(&css(".cmenu [role=menuitem]").has_text(&words[3]))?;
    page.right_click(&composer)?;
    page.wait_visible(&css(".cmenu"))?;
    page.click(&css(".cmenu [role=menuitem]").has_text(&words[1]))?;
    // The cursor goes after the copied text, so Paste adds to it instead of replacing it.
    page.eval("(() => { const t = document.querySelector('.composer textarea'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); })()")?;
    page.right_click(&composer)?;
    page.wait_visible(&css(".cmenu"))?;
    page.click(&css(".cmenu [role=menuitem]").has_text(&words[2]))?;
    page.wait_for("the pasted text", "document.querySelector('.composer textarea').value === 'hello worldhello world'")?;

    let seen = page.eval("window.__rc")?;
    let all = seen.as_array().cloned().unwrap_or_default();
    ensure(!all.is_empty() && all.iter().all(|p| p.as_bool() == Some(true)), || format!("every right-click must be stopped, saw {all:?}"))
}
