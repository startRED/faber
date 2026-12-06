//! Living views end to end: a stored reply with three `faber-view` blocks opens with three cards under it, each block left
//! as one quiet line, and every fact is what Faber saw in the stored steps and kept pictures (a passed check, one with files
//! changed since, one never run, two kept captures, a finished helper and a missing one). Photographed at 1280 and 720 in
//! the dark and the light look.
use super::{Result, Scenario, ensure, no_cli, pause, shell::set_size, start_settings};
use crate::app::{Ctx, Opened};
use crate::page::css;
use serde_json::json;

pub const NAME: &str = "living views: three views drawn under the newest reply, blocks hidden";

pub fn scenario() -> Scenario {
    Scenario { name: NAME, run: living_views }
}

const REPLY: &str = r#"Here is where the work stands.

```faber-view map
root = Map([p1, p2, p3])
p1 = Part("Site", "Login page", now, null, null, @check("e2e"))
p2 = Part("Site", "Booking form", done, "Saves the booking", null, @check("form"))
p3 = Part("Data", "Customer list", done, null, null, @check("unit"), @files("src/data/**"))
```

The booking page before and after:

```faber-view compare
root = Compare("Booking page", @picture("live-first"), @picture("latest"), "The form moved up")
```

```faber-view team
root = Stack([crew, list])
crew = Team([m1, m2])
m1 = Member("Reviewer", "Reads the login change", @helper("Ada"))
m2 = Member("Tester", "Runs the booking checks", @helper("Bo"))
list = Checklist("Before release", ["Sign in works", "Booking saves"])
```

I will go on with the booking form."#;

fn living_views(ctx: &mut Ctx) -> Result {
    // Written three minutes ago, so the header's age reads as it would in use.
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64 - 180_000;
    start_settings(ctx, "en")?;
    let folder = ctx.sb.data.join("conversations");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let conversation = json!({
        "id": "views", "title": "Booking site", "area": "chat", "sessions": {}, "createdAt": at - 1, "updatedAt": at,
        "messages": [
            {"id": "ask", "role": "user", "text": "Where are we?", "at": at - 1},
            {"id": "answer", "role": "assistant", "text": REPLY, "at": at, "status": "done", "tools": [
                {"id": "e1", "name": "Edit", "input": {"file_path": "src/data/list.ts"}, "ok": true},
                {"id": "e2", "name": "Write", "input": {"file_path": "src/data/rows.ts"}, "ok": true},
                {"id": "v1", "name": "Verify", "input": {}, "ok": true, "ended": at - 150_000,
                    "verify_checks": {"passed": ["cargo test form"], "failed": []}},
                {"id": "e3", "name": "Edit", "input": {"file_path": "src/booking/form.ts"}, "ok": true},
                {"id": "v2", "name": "Verify", "input": {}, "ok": true, "ended": at - 120_000,
                    "verify_checks": {"passed": ["cargo test unit"], "failed": []}},
                {"id": "h1", "name": "Helper", "input": {"title": "Review"}, "ok": true, "team": {"name": "Ada", "job": "review",
                    "title": "Review the login change", "files": [], "state": "ended", "messages": []}}
            ]}
        ]
    });
    std::fs::write(folder.join("views.json"), conversation.to_string()).map_err(|e| e.to_string())?;
    // Two captures Faber kept, the second newer: `latest` is that one.
    let kept = ctx.sb.data.join("attachments").join("views");
    std::fs::create_dir_all(&kept).map_err(|e| e.to_string())?;
    for (call, bytes, age) in [
        ("live-first", &include_bytes!("../../../tests/fixtures/media/reply/picture1.png")[..], 300),
        ("live-second", &include_bytes!("../../../tests/fixtures/media/reply/picture2.png")[..], 200),
    ] {
        let name: String = call.bytes().map(|b| format!("{b:02x}")).collect();
        let file = kept.join(format!("site-~{name}.jpg"));
        std::fs::write(&file, bytes).map_err(|e| e.to_string())?;
        let when = std::time::SystemTime::now() - std::time::Duration::from_secs(age);
        std::fs::File::options().write(true).open(&file).and_then(|f| f.set_modified(when)).map_err(|e| e.to_string())?;
    }
    let mut app = ctx.launch(no_cli())?;
    for look in ["dark", "light"] {
        if look == "light" {
            set_size(&mut app.page, 1280, 900)?;
            app.page.eval(
                "window.__TAURI_INTERNALS__.invoke('save_settings', { patch: { appearance: { base: 'manha' } } }).then(() => true)",
            )?;
            app.page.reload()?;
            app.page.wait_for("the light look", "getComputedStyle(document.documentElement).colorScheme === 'light'")?;
        }
        app.page.click(&css(".list .item").has_text("Booking site"))?;
        app.page.wait_count(&css(".living-view"), 3)?;
        let reply = app.page.eval("document.querySelector('.thread').textContent")?;
        let reply = reply.as_str().unwrap_or_default();
        ensure(!reply.contains("faber-view") && !reply.contains("root ="), || format!("the blocks show in the reply: {reply}"))?;
        app.page.wait_count(&css(".living-view-line"), 3)?;
        app.page.wait_count(&css(".living-view-shot img"), 2)?;
        let facts = app
            .page
            .eval("[...document.querySelectorAll('.living-view-fact, .living-view-state')].map((f) => f.textContent).join(' | ')")?;
        let facts = facts.as_str().unwrap_or_default();
        for seen in
            ["Check passed", "files changed since", "Check not run yet", "2 files changed", "finished", "not found", "not confirmed"]
        {
            ensure(facts.contains(seen), || format!("{seen} is missing from the facts: {facts}"))?;
        }
        if look == "dark" {
            // The reply itself: each block left as one quiet line.
            set_size(&mut app.page, 1280, 900)?;
            app.page.eval("document.querySelector('.living-view-line').scrollIntoView({ block: 'center' }), true")?;
            pause(0.5);
            ctx.shot(&mut app, "living-views-reply-dark-1280")?;
        }
        for width in [1280, 720] {
            set_size(&mut app.page, width, 900)?;
            shoot(ctx, &mut app, &format!("living-views-{look}-{width}"))?;
        }
    }
    Ok(())
}

/// The cards from the first, then the team card whole.
fn shoot(ctx: &Ctx, app: &mut Opened, name: &str) -> Result {
    app.page.eval("document.querySelector('.living-views').scrollIntoView({ block: 'start' }), true")?;
    pause(0.5);
    ctx.shot(app, name)?;
    app.page.eval("document.querySelector('.living-view:last-child').scrollIntoView({ block: 'center' }), true")?;
    pause(0.5);
    ctx.shot(app, &format!("{name}-team"))
}
