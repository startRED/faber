//! Voice input in the real window (docs/design/voice.md): the real capture code, the real speech worker and a real model,
//! with one difference from a person at a desk: the webview's microphone is a WAV file (Chromium's own fake device, played
//! once) instead of a physical device. The permission still goes through `src-tauri/src/microphone.rs`: the flag that
//! would answer the prompt by itself is not used.
//!
//! What it does not prove: a physical microphone and its driver, the Windows privacy switch for microphones (a fake
//! device is not behind it), the speech of a person (the clip is synthetic Portuguese), and a model that is not `small`.
//!
//! The dictation scenario needs the speech kit and a model that this PC may not have. It says so and is counted as
//! skipped (never as passed) unless `FABER_VOICE_KIT` names the installed kit's folder (`.../tools/runtimes/faster-whisper`)
//! and `FABER_VOICE_MODELS` a folder that holds the pinned `small` model.

use super::browser_pane::{enter, open_browser_with, probe, wait_page};
use super::{Result, Scenario, ensure, eventually, no_cli, same};
use crate::app::Ctx;
use crate::page::{Page, css};
use crate::sandbox::Launch;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::time::Duration;

const CLIP: &str = "voice/pt-package.wav";

pub fn scenarios() -> Vec<Scenario> {
    vec![
        Scenario {
            name: "voice: a spoken clip is dictated into the draft with partial text, the file offered and nothing left behind",
            run: dictation,
        },
        Scenario { name: "voice: a page in the browser pane that asks for the microphone is refused", run: pane_refused },
        Scenario {
            name: "voice: a visual answer, the agent's app pane and the camera on the main screen are refused",
            run: frames_refused,
        },
    ]
}

fn launch_with_clip(ctx: &Ctx, base: Launch) -> Result<Launch> {
    // The clip goes into the sandbox: the browser argument is split on spaces, and a repository path may hold one.
    let clip = ctx.sb.sandbox.join("clip.wav");
    std::fs::copy(ctx.paths.fixtures.join(CLIP), &clip).map_err(|e| format!("the voice clip: {e}"))?;
    Ok(Launch { fake_audio: Some(clip), ..base })
}

fn copy_tree(from: &Path, to: &Path) -> Result {
    std::fs::create_dir_all(to).map_err(|e| format!("{}: {e}", to.display()))?;
    for entry in std::fs::read_dir(from).map_err(|e| format!("{}: {e}", from.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let target = to.join(entry.file_name());
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), &target).map_err(|e| format!("{}: {e}", entry.path().display()))?;
        }
    }
    Ok(())
}

/// Puts the kit and the model into the sandbox's data folder the way an install would leave them, or says why it cannot.
fn install_kit(ctx: &Ctx) -> Result {
    let (Some(kit), Some(models)) =
        (std::env::var_os("FABER_VOICE_KIT").map(PathBuf::from), std::env::var_os("FABER_VOICE_MODELS").map(PathBuf::from))
    else {
        return Err(
            "skip: the speech kit and a model are not given (FABER_VOICE_KIT and FABER_VOICE_MODELS name where they are on this PC)".into(),
        );
    };
    let tools = kit.parent().and_then(Path::parent).ok_or("skip: FABER_VOICE_KIT is not a tools/runtimes/<kit> folder")?;
    if !kit.join(".venv").is_dir() || !models.join("small/model.bin").is_file() {
        return Err("skip: FABER_VOICE_KIT or FABER_VOICE_MODELS does not hold the installed kit and the small model".into());
    }
    let ledger: Value = std::fs::read(tools.join("installed.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .ok_or("skip: the kit's install record is missing")?;
    let commit = ledger["faster-whisper"].as_str().ok_or("skip: the speech kit is not installed there")?;
    let target = ctx.sb.data.join("tools");
    copy_tree(&kit, &target.join("runtimes/faster-whisper"))?;
    // The launcher and the lock are the files the current install writes; a kit installed by an older Faber holds older ones.
    std::fs::write(
        target.join("runtimes/faster-whisper/requirements.txt"),
        include_str!("../../../engine-projects/src/runtime-locks/faster-whisper-windows.txt"),
    )
    .map_err(|e| e.to_string())?;
    std::fs::write(target.join("runtimes/faster-whisper/run.py"), include_str!("../../../engine-projects/src/runtime-launch.py"))
        .map_err(|e| e.to_string())?;
    let pin = std::fs::read_to_string(kit.join("interpreter.json")).map_err(|e| e.to_string())?;
    let pin = pin.trim();
    std::fs::create_dir_all(target.join("runtime-pins")).map_err(|e| e.to_string())?;
    std::fs::copy(tools.join("runtime-pins").join(pin), target.join("runtime-pins").join(pin))
        .map_err(|e| format!("the kit's pin: {e}"))?;
    std::fs::write(target.join("installed.json"), json!({ "faster-whisper": commit }).to_string()).map_err(|e| e.to_string())?;
    copy_tree(&models.join("small"), &ctx.sb.data.join("dictation/models/small"))
}

fn words(text: &str) -> Vec<String> {
    let plain: String = text
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' => 'a',
            'é' | 'ê' => 'e',
            'í' => 'i',
            'ó' | 'ô' | 'õ' => 'o',
            'ú' | 'ü' => 'u',
            'ç' => 'c',
            c if c.is_alphanumeric() || c == '.' => c,
            _ => ' ',
        })
        .collect();
    plain.split_whitespace().map(|w| w.trim_matches('.').to_string()).filter(|w| !w.is_empty()).collect()
}

fn draft(page: &mut crate::page::Page) -> Result<String> {
    Ok(page.eval("document.querySelector('.composer textarea')?.value ?? ''")?.as_str().unwrap_or_default().to_string())
}

fn worker_alive(app_pid: u32) -> Result<bool> {
    let rows = crate::proctree::snapshot()?;
    Ok(crate::proctree::descendants(&rows, app_pid).iter().any(|r| r.name.to_ascii_lowercase().starts_with("python")))
}

fn dictation(ctx: &mut Ctx) -> Result {
    install_kit(ctx)?;
    ctx.write_settings(&json!({
        "language": "pt-BR", "setup": "done", "appearance": { "base": "sala" }, "tutorialDone": true,
        "dictation": { "model": "small" }
    }))?;
    super::shell::seed_project(ctx, "Browser proof")?;
    std::fs::write(ctx.sb.sandbox.join("demo/package.json"), "{}\n").map_err(|e| e.to_string())?;
    // A fake Claude is present so the message box is usable; it is never asked anything.
    let launch = launch_with_clip(ctx, super::claude_chat(ctx))?;
    let (mut app, _fixture) = open_browser_with(ctx, "pt-BR", launch)?;
    let pid = app.pid;
    let data = ctx.sb.data.clone();
    let id = app.id;
    let page = &mut app.page;
    // The model is warmed first, so the phrase before the pause is written while the clip still plays: a first load of
    // `small` takes longer than the clip, and that case (loading while recording) is checked by the screen's own checks.
    page.eval("window.__warm = undefined; window.__TAURI_INTERNALS__.invoke('dictation_start', { appLanguage: 'pt-BR', hints: [] }).then(s => window.__TAURI_INTERNALS__.invoke('dictation_end', { session: s.session, release: false })).then(() => { window.__warm = 'ok'; }, e => { window.__warm = JSON.stringify(e); }); 0")?;
    if let Err(error) = page.wait_for_within("the speech model to load", "window.__warm !== undefined", Duration::from_secs(420)) {
        let tree = crate::proctree::snapshot()
            .map(|rows| crate::proctree::descendants(&rows, pid).iter().map(|r| format!("{}:{}", r.pid, r.name)).collect::<Vec<_>>());
        return Err(format!("{error}; the app's processes: {tree:?}; the app said: {}", ctx.stderr(id)));
    }
    let warmed = page.eval("window.__warm")?;
    if warmed != json!("ok") {
        let row =
            page.eval("window.__TAURI_INTERNALS__.invoke('tools_list').then(l => JSON.stringify(l.find(r => r.id === 'faster-whisper')))")?;
        let said = ctx.stderr(id);
        return Err(format!("warming the speech model: {warmed}; the kit as the catalog sees it: {row}; the app said: {said}"));
    }
    page.wait_for("the composer", "!!document.querySelector('.composer textarea')")?;
    page.eval("document.querySelector('.composer textarea').focus()")?;
    // What the capture delivers, per second: samples and the loudest chunk, for the failure message.
    page.eval("window.__chunks = []; const d = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage'); Object.defineProperty(MessagePort.prototype, 'onmessage', { configurable: true, get() { return d.get.call(this); }, set(h) { d.set.call(this, h && (e => { if (e.data instanceof ArrayBuffer) { const a = new Int16Array(e.data); let s = 0; for (const v of a) s += v * v; window.__chunks.push([performance.now(), a.length, Math.round(Math.sqrt(s / a.length))]); } return h(e); })); } }); 0")?;
    let articles = page.eval("document.querySelectorAll('article').length")?;
    page.click(&css(".voice-btn"))?;
    page.wait_for("the recording strip", "document.querySelector('.voice-strip')?.dataset.voice === 'recording'")?;
    page.wait_for(
        "a level above silence from the file",
        "(() => { const m = /scaleX\\(([0-9.]+)\\)/.exec(document.querySelector('.voice-level')?.style.transform ?? ''); return !!m && Number(m[1]) > 0.1; })()",
    )?;
    // Partial text: the first phrase is in the draft while the strip still records, before anyone pressed Done.
    page.wait_for("partial text before the end", "(document.querySelector('.composer textarea')?.value ?? '').length > 8 && document.querySelector('.voice-strip')?.dataset.voice === 'recording'")?;
    let partial = draft(page)?;
    let seconds = page.eval("document.querySelector('.voice-time')?.textContent")?;
    let at = seconds
        .as_str()
        .and_then(|t| t.split_once(':'))
        .and_then(|(m, s)| Some(m.parse::<u64>().ok()? * 60 + s.parse::<u64>().ok()?))
        .unwrap_or(99);
    ensure(at < 13, || format!("the partial text came at {seconds}, after the clip ended"))?;
    page.wait_for("the whole clip to have played", "(t => { const [m, s] = t.split(':').map(Number); return m * 60 + s >= 15; })(document.querySelector('.voice-time')?.textContent ?? '0:0')")?;
    page.eval("document.querySelector('.voice-strip .btn.primary').click()")?;
    page.wait_for("the dictation to end", "!document.querySelector('.voice-strip')")?;
    let text = draft(page)?;
    let heard = words(&text);
    let key = ["corrija", "erro", "arquivo", "package.json", "testes", "passou"];
    let found = key.iter().filter(|k| heard.iter().any(|w| w == *k)).count();
    let pieces = page.eval("(() => { const b = {}; const c = window.__chunks; for (const [t, n, r] of c) { const k = Math.floor((t - c[0][0]) / 1000); b[k] ??= [0, 0]; b[k][0] += n; b[k][1] = Math.max(b[k][1], r); } return JSON.stringify(b); })()")?;
    ensure(found >= 4 && heard.iter().any(|w| w == "package.json"), || {
        format!("the draft holds {found} of the key words {key:?}: {text:?}; capture per second [samples, loudest]: {pieces}")
    })?;
    ensure(text.len() > partial.len(), || format!("the second phrase did not arrive: {partial:?} then {text:?}"))?;
    // Nothing was sent: the conversation still holds its two seeded messages and the words sit in the box.
    same(page.eval("document.querySelectorAll('article').length")?, articles, "the messages of the conversation (nothing was sent)")?;
    ensure(page.eval("!!document.querySelector('.composer textarea')?.value")? == json!(true), || "the draft was emptied".into())?;
    page.wait_for("the file offer", "!!document.querySelector('[data-voice-notice=\"file\"]')")?;
    eventually("the clip files to be gone", Duration::from_secs(10), || {
        std::fs::read_dir(data.join("dictation/clips")).map(|d| d.count() == 0).unwrap_or(true)
    })?;
    ensure(worker_alive(pid)?, || "the worker should stay loaded for a few minutes after a dictation".into())?;
    page.eval("window.__TAURI_INTERNALS__.invoke('dictation_end', { session: 'none', release: true })")?;
    eventually("the worker process to be gone after release", Duration::from_secs(15), || !worker_alive(pid).unwrap_or(true))?;
    ctx.notes.push(format!("draft {text:?} after {seconds}; partial {partial:?}; capture {pieces}"));
    ctx.close(app.id)
}

/// A refusal is only proven where a device exists to refuse: without one every request ends NotFoundError before any
/// permission is asked, which proves nothing either way (CI's Windows runners answered so, fake devices or not).
fn devices_or_skip(page: &mut Page) -> Result {
    let kinds = page.eval("navigator.mediaDevices.enumerateDevices().then(d => d.map(x => x.kind).join(' '), e => e.name)")?;
    let kinds = kinds.as_str().unwrap_or_default();
    if kinds.contains("audioinput") && kinds.contains("videoinput") {
        return Ok(());
    }
    Err(format!("skip: this machine gives the screen no microphone and camera to refuse ({kinds:?})"))
}

fn pane_refused(ctx: &mut Ctx) -> Result {
    let launch = launch_with_clip(ctx, no_cli())?;
    let (mut app, fixture) = open_browser_with(ctx, "en", launch)?;
    devices_or_skip(&mut app.page)?;
    enter(&mut app.page, &fixture.url("/mic"))?;
    wait_page(&mut app.page, &fixture, "mic")?;
    let mut answer = String::new();
    eventually("the page to hear the answer to its request", Duration::from_secs(15), || {
        answer = probe(&mut app.page, false).ok().and_then(|p| p["page"]["text"].as_str().map(str::to_string)).unwrap_or_default();
        answer.contains("mic: ")
    })?;
    ensure(answer.contains("mic: NotAllowedError"), || format!("a page in the browser pane must be refused the microphone: {answer:?}"))?;
    ctx.close(app.id)
}

/// An answer's own page asks for the microphone and tells the screen what it was answered.
const ASKING_PAGE: &str = r#"```html
<title>Asks</title><p>Asking</p>
<script>
const say = r => parent.postMessage({ micResult: r }, '*');
if (!navigator.mediaDevices?.getUserMedia) say('no-api');
else navigator.mediaDevices.getUserMedia({ audio: true }).then(s => { s.getTracks().forEach(t => t.stop()); say('granted'); }, e => say(e.name));
</script>
```"#;

fn frames_refused(ctx: &mut Ctx) -> Result {
    ctx.write_settings(&json!({ "language": "en", "setup": "done", "appearance": { "base": "sala" }, "tutorialDone": true }))?;
    let conversation = json!({ "id": "asks", "title": "Asks", "area": "chat", "sessions": {}, "createdAt": 1, "updatedAt": 2,
        "messages": [{ "id": "asks-1", "role": "assistant", "text": ASKING_PAGE, "at": 1, "vendor": "claude", "status": "done" }] });
    let folder = ctx.sb.data.join("conversations");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("asks.json"), conversation.to_string()).map_err(|e| e.to_string())?;
    let launch = launch_with_clip(ctx, no_cli())?;
    let mut app = ctx.launch(launch)?;
    let page = &mut app.page;
    devices_or_skip(page)?;
    // The camera, from the screen itself: nobody gets it, not even the page that may use the microphone.
    let camera = page.eval("navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'granted', e => e.name)");
    same(camera?, json!("NotAllowedError"), "the main screen asking for the camera")?;
    // The answer's page, in its sandboxed frame.
    page.eval("window.__asked = []; window.addEventListener('message', e => { if (e.data?.micResult) window.__asked.push(e.data.micResult); }); void 0")?;
    page.click(&css(".list .item").has_text("Asks"))?;
    page.wait_count(&css(".visual-card"), 1)?;
    page.eval("document.querySelector('.visual-card .visual-open').click(); void 0")?;
    page.wait_for("the answer's page to hear the answer to its request", "window.__asked.length > 0")?;
    // The engine names a refusal by policy NotAllowedError, and by the opaque origin of the sandboxed frame SecurityError: both are no.
    let asked = page.eval("window.__asked[0]")?;
    ensure(asked == json!("NotAllowedError") || asked == json!("SecurityError"), || {
        format!("a visual answer's frame asking for the microphone: {asked}")
    })?;
    // The agent's app pane: the screen's own origin in a view the agent drives, which the rule alone would let listen.
    // The first read of a new app view may be told to read again while the screen inside mounts.
    page.eval("window.__app = undefined; (async () => { const call = input => window.__TAURI_INTERNALS__.invoke('test_app_control', { input, owner: 'mic-proof' }); let last; for (let i = 0; i < 5; i++) { try { return JSON.parse((await call({ app: 'faber-test', action: 'mic' })).text); } catch (e) { last = String(e); await new Promise(r => setTimeout(r, 1000)); } } return { error: last }; })().then(r => { window.__app = r; }); void 0")?;
    page.wait_for_within("the agent's app pane to answer", "window.__app !== undefined", Duration::from_secs(60))?;
    same(page.eval("window.__app")?, json!({ "microphone": "NotAllowedError", "camera": "NotAllowedError" }), "the agent's app pane")?;
    ctx.close(app.id)
}
