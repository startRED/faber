//! The Terminal tab with a real shell: the person opens the interactive terminal, it starts in the project's folder, answers a
//! typed command, survives leaving the tab, and closing it leaves no process of its tree behind. The memory and the processor
//! of the app's whole tree are read with no terminal, with one open and after closing it. The shell is Windows' own PowerShell;
//! the scenario types a sum the shell computes, so the typed line never holds the answer it reads back from the emulator.
//! Nothing here reads the terminal's output into a model: no CLI runs.

use super::{Result, Scenario, ensure, eventually, no_cli, pause, start_settings};
use crate::app::Ctx;
use crate::page::{Page, css};
use crate::proctree::{descendants, snapshot};
use serde_json::json;
use std::time::{Duration, Instant};

pub const NAME: &str = "terminal tab: a real shell opens in the project folder, answers a typed command, and closing it returns the memory and leaves no process";
const CONVERSATION: &str = "7e2a0000-0000-4000-8000-0000000000c1";
const SCREEN: &str = "(document.querySelector('.xterm-rows')?.textContent || '')";
/// Chromium keeps the pages a page freed and hands them back to Windows for the first time a minute after its process started,
/// so an earlier reading counts freed memory as used. Later ones still swing: over 16 opens and closes on CI the tree moved by
/// 17 MB between closes and ended lower than after the first (2026-12-22). One reading of the tree therefore closes the proof, after
/// that minute and all the closes; a leak smaller than the swing shows in what the page still holds, which does not swing.
const FREED_PAGES_RETURN: Duration = Duration::from_secs(70);
/// How often the terminal is opened and closed: what every close leaves behind adds up in the last reading.
const CLOSES: usize = 10;
/// What the closed terminals may leave in the app's tree. The shells and their console hosts are gone by then; what stays
/// includes the emulator's code, which a page cannot unload, and the swing: 9 to 23 MB in 40 readings on CI. Leaving 3 MB behind
/// with every close goes over it.
const RETURNED_WITHIN_MB: f64 = 30.0;
/// What the page may hold after any close beyond what it held before the first open: never an emulator, which stays
/// as dozens of nodes even when only the emulator itself is kept.
const LEFT_NODES: i64 = 50;
const LEFT_LISTENERS: i64 = 5;
/// What the page's live memory may grow by with the first close, which leaves the emulator's code (2 MB), and from there to any
/// later one (under 1 MB in all, as its code is compiled).
const LIVE_FIRST_MB: f64 = 4.0;
const LIVE_GROWTH_MB: f64 = 2.0;

pub fn scenarios() -> Vec<Scenario> {
    vec![Scenario { name: NAME, run: terminal }]
}

/// The shells (PowerShell, Command Prompt) in the app's tree, as name and id.
fn shells(pid: u32) -> Result<Vec<String>> {
    let rows = snapshot()?;
    Ok(descendants(&rows, pid)
        .into_iter()
        .filter(|row| matches!(row.name.to_lowercase().as_str(), "powershell.exe" | "pwsh.exe" | "cmd.exe"))
        .map(|row| format!("{} ({})", row.name, row.pid))
        .collect())
}

/// The app's tree by program: each name with the private megabytes of all its processes.
fn by_program(pid: u32) -> Result<String> {
    let mut sums: std::collections::BTreeMap<String, f64> = Default::default();
    for (row, mb) in crate::proctree::private_processes(pid)? {
        *sums.entry(row.name.to_lowercase()).or_default() += mb;
    }
    Ok(sums.iter().map(|(name, mb)| format!("{name} {mb:.0}")).collect::<Vec<_>>().join(", "))
}

/// What the page still holds after a collection, detached nodes included: what is kept alive, whatever the allocator does with
/// the memory of what is not.
#[derive(Clone, Copy, Debug)]
struct Held {
    nodes: i64,
    listeners: i64,
    /// Scripts' objects, the page's own objects behind them and the contents of buffers.
    live_mb: f64,
}

fn held(page: &mut Page) -> Result<Held> {
    page.cdp.call("HeapProfiler.collectGarbage", json!({}))?;
    let counts = page.cdp.call("Memory.getDOMCounters", json!({}))?;
    let heap = page.cdp.call("Runtime.getHeapUsage", json!({}))?;
    let count = |key: &str| counts[key].as_i64().ok_or_else(|| format!("the page reports no {key}"));
    let bytes = |key: &str| heap[key].as_f64().ok_or_else(|| format!("the page reports no {key}"));
    let live = bytes("usedSize")? + bytes("embedderHeapUsedSize")? + bytes("backingStorageSize")?;
    Ok(Held { nodes: count("nodes")?, listeners: count("jsEventListeners")?, live_mb: live / 1_048_576.0 })
}

/// Fills the open terminal's scrollback, closes it and waits until its shell is gone and the page holds nothing of it.
/// `live_limit` is the live memory the page may keep.
fn fill_and_close(page: &mut Page, pid: u32, cycle: usize, before: Held, live_limit: f64) -> Result<Held> {
    page.cdp.insert_text(&format!("1..400 | ForEach-Object {{ 'cycle {cycle} line ' + $_ }}"))?;
    page.press("Enter")?;
    page.wait_for("the shell to print its lines", &format!("{SCREEN}.includes('cycle {cycle} line 400')"))?;
    let close = page.named("button", "terminal.close")?;
    page.click(&close)?;
    page.wait_gone(&css(".xterm"))?;
    eventually("the shell and its tree to be gone", Duration::from_secs(10), || shells(pid).is_ok_and(|left| left.is_empty()))?;
    // Work queued by the last paint can hold the emulator for a moment, so the collection is asked for again.
    let mut left = Err("the page was not read".to_string());
    eventually("the page to let go of the closed terminal", Duration::from_secs(10), || {
        left = held(page);
        left.as_ref().is_ok_and(|now| {
            now.nodes <= before.nodes + LEFT_NODES && now.listeners <= before.listeners + LEFT_LISTENERS && now.live_mb <= live_limit
        })
    })
    .map_err(|why| format!("{why}: {before:?} before the first open, {left:?} after close {cycle}, live limit {live_limit:.1} MB"))?;
    println!("terminal close {cycle}: {left:?}; tree {}", by_program(pid)?);
    left
}

fn terminal(ctx: &mut Ctx) -> Result {
    start_settings(ctx, "en")?;
    super::shell::seed_project(ctx, "Terminal proof")?;
    super::shell::seed(ctx, CONVERSATION, "Terminal proof", Some("demo"), 1_790_000_000_000)?;
    let mut app = ctx.launch(no_cli())?;
    let launched = Instant::now();
    let (id, pid) = (app.id, app.pid);
    let projects = app.page.named("button", "area.projects")?.exact();
    app.page.click(&projects)?;
    app.page.click(&css(".prow .item").has_text("Terminal proof"))?;
    app.page.click(&css(".proj-chats .item").has_text("Terminal proof"))?;
    app.page.wait_visible(&css("article").has_text("Terminal proof: the answer"))?;
    held(&mut app.page)?;
    let (base, _) = ctx.memory_mb(id)?;
    ensure(shells(pid)?.is_empty(), || "a shell is running before anyone opened one".into())?;

    // The tab is part of the column; nothing of the emulator exists, and no shell, until the person opens the terminal.
    app.page.click(&css(".run-btn"))?;
    app.page.click(&css("#dock-tab-terminal"))?;
    app.page.wait_visible(&css(".terminal-view"))?;
    ensure(app.page.count(&css(".xterm"))? == 0, || "the emulator is on screen before the person opened the terminal".into())?;
    ensure(shells(pid)?.is_empty(), || "opening the tab started a shell".into())?;
    let (tab, _) = ctx.memory_mb(id)?;
    println!("terminal tree with the tab open and no shell: {tab:.1} MB ({})", by_program(pid)?);
    ctx.shot(&mut app, "terminal-tab-list")?;
    let before = held(&mut app.page)?;

    // Open the real shell, type a command whose answer the typed line does not contain, and read it back.
    app.page.click(&css(".term-open"))?;
    app.page.wait_visible(&css(".xterm-helper-textarea"))?;
    app.page.wait_for("the shell to show its prompt", &format!("{SCREEN}.includes('PS ')"))?;
    app.page.cdp.insert_text("'faber-' + (6 * 7); 'folder-' + (Split-Path -Leaf $PWD)")?;
    app.page.press("Enter")?;
    app.page.wait_for("the shell to answer the typed command", &format!("{SCREEN}.includes('faber-42')"))?;
    app.page.wait_for("the shell to start in the project's folder", &format!("{SCREEN}.includes('folder-demo')"))?;
    let running = shells(pid)?;
    ensure(running.len() == 1, || format!("one terminal should hold one shell, found {running:?}"))?;
    ensure(app.page.count(&css("#dock-tab-terminal .term-dot"))? == 1, || {
        "the Terminal tab shows no mark while a terminal is open".into()
    })?;
    ctx.shot(&mut app, "terminal-tab-shell")?;
    // The cost of one idle terminal: its memory, and the processor it used over a few quiet seconds.
    let (open, _) = ctx.memory_mb(id)?;
    println!("terminal tree with one shell open: {open:.1} MB ({})", by_program(pid)?);
    let cpu_before = ctx.cpu_seconds(id)?;
    pause(3.0);
    let idle_cpu = ctx.cpu_seconds(id)? - cpu_before;

    // Leaving the tab drops the emulator and keeps the shell; coming back repaints what it printed.
    app.page.click(&css("#dock-tab-running"))?;
    app.page.wait_gone(&css(".xterm"))?;
    ensure(shells(pid)?.len() == 1, || "leaving the tab ended the person's shell".into())?;
    app.page.click(&css("#dock-tab-terminal"))?;
    app.page.click(&css(".term-list .term-run").last())?;
    app.page.wait_for("the emulator to repaint what the shell printed before", &format!("{SCREEN}.includes('faber-42')"))?;

    // Closing ends the whole tree, takes the emulator away and gives the memory back, every time.
    let first = fill_and_close(&mut app.page, pid, 1, before, before.live_mb + LIVE_FIRST_MB)?;
    for cycle in 2..=CLOSES {
        app.page.click(&css(".term-open"))?;
        app.page.wait_visible(&css(".xterm-helper-textarea"))?;
        app.page.wait_for("the next shell to show its prompt", &format!("{SCREEN}.includes('PS ')"))?;
        fill_and_close(&mut app.page, pid, cycle, before, first.live_mb + LIVE_GROWTH_MB)?;
    }
    let closes_took = launched.elapsed();
    pause(FREED_PAGES_RETURN.saturating_sub(closes_took).as_secs_f64());
    let mut closed = f64::MAX;
    eventually("the memory to come back after closing", Duration::from_secs(20), || {
        closed = closed.min(ctx.memory_mb(id).map_or(f64::MAX, |(mb, _)| mb));
        closed <= base + RETURNED_WITHIN_MB
    })
    .map_err(|why| {
        format!("{why}: tree {base:.1} MB before, {open:.1} MB with a terminal open, lowest {closed:.1} MB after {CLOSES} closes")
    })?;
    println!(
        "terminal cost: tree {base:.1} MB with no terminal, {open:.1} MB with one open (+{:.1}), {closed:.1} MB after {CLOSES} closes done {:.0} s after the start; {idle_cpu:.2} s of processor in 3 s idle with it open",
        open - base,
        closes_took.as_secs_f64()
    );
    ensure(ctx.records()?.is_empty(), || "the terminal proof started a CLI".into())?;
    ctx.close(id)
}
