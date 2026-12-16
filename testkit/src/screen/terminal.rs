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
use std::time::Duration;

pub const NAME: &str = "terminal tab: a real shell opens in the project folder, answers a typed command, and closing it returns the memory and leaves no process";
const CONVERSATION: &str = "7e2a0000-0000-4000-8000-0000000000c1";
const SCREEN: &str = "(document.querySelector('.xterm-rows')?.textContent || '')";
/// What one open terminal may leave in the app's tree once closed again. The shell and its console host are gone by then; what
/// stays includes the emulator's code, which a page cannot unload (previously measured: 12 to 18 MB).
const RETURNED_WITHIN_MB: f64 = 20.0;
/// What a second open and close may add to the first closed reading: a leaked emulator would add its scrollback again.
const SECOND_CYCLE_GROWTH_MB: f64 = 3.0;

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

// Compare the complete process tree at matching collection boundaries. The JS heap is diagnostic only.
fn collect_and_report(page: &mut Page, stage: &str) -> Result {
    let heap = |page: &mut Page| -> Result<f64> {
        let used = page.cdp.call("Runtime.getHeapUsage", json!({}))?;
        Ok(used["usedSize"].as_f64().ok_or("missing renderer JS heap size")? / 1_048_576.0)
    };
    let before = heap(page)?;
    page.cdp.call("HeapProfiler.collectGarbage", json!({}))?;
    println!("terminal JS heap {stage}: {before:.1} MB before collection, {:.1} MB retained", heap(page)?);
    Ok(())
}

fn terminal(ctx: &mut Ctx) -> Result {
    start_settings(ctx, "en")?;
    super::shell::seed_project(ctx, "Terminal proof")?;
    super::shell::seed(ctx, CONVERSATION, "Terminal proof", Some("demo"), 1_790_000_000_000)?;
    let mut app = ctx.launch(no_cli())?;
    let (id, pid) = (app.id, app.pid);
    let projects = app.page.named("button", "area.projects")?.exact();
    app.page.click(&projects)?;
    app.page.click(&css(".prow .item").has_text("Terminal proof"))?;
    app.page.click(&css(".proj-chats .item").has_text("Terminal proof"))?;
    app.page.wait_visible(&css("article").has_text("Terminal proof: the answer"))?;
    collect_and_report(&mut app.page, "before opening")?;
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
    let before = ctx.cpu_seconds(id)?;
    pause(3.0);
    let idle_cpu = ctx.cpu_seconds(id)? - before;

    // Leaving the tab drops the emulator and keeps the shell; coming back repaints what it printed.
    app.page.click(&css("#dock-tab-running"))?;
    app.page.wait_gone(&css(".xterm"))?;
    ensure(shells(pid)?.len() == 1, || "leaving the tab ended the person's shell".into())?;
    app.page.click(&css("#dock-tab-terminal"))?;
    app.page.click(&css(".term-list .term-run").last())?;
    app.page.wait_for("the emulator to repaint what the shell printed before", &format!("{SCREEN}.includes('faber-42')"))?;

    // Closing ends the whole tree, takes the emulator away and gives the memory back.
    let close = app.page.named("button", "terminal.close")?;
    app.page.click(&close)?;
    app.page.wait_gone(&css(".xterm"))?;
    eventually("the shell and its tree to be gone", Duration::from_secs(10), || shells(pid).is_ok_and(|left| left.is_empty()))?;
    pause(5.0);
    println!("terminal tree 5 s after closing: {:.1} MB ({})", ctx.memory_mb(id)?.0, by_program(pid)?);
    collect_and_report(&mut app.page, "after first close")?;
    let mut closed = f64::MAX;
    eventually("the memory to come back after closing", Duration::from_secs(20), || {
        closed = closed.min(ctx.memory_mb(id).map_or(f64::MAX, |(mb, _)| mb));
        closed <= base + RETURNED_WITHIN_MB
    })
    .map_err(|why| format!("{why}: tree {base:.1} MB before, {open:.1} MB with a terminal open, lowest {closed:.1} MB after closing"))?;
    println!(
        "terminal cost: tree {base:.1} MB with no terminal, {open:.1} MB with one open (+{:.1}), {closed:.1} MB after closing; {idle_cpu:.2} s of processor in 3 s idle with it open",
        open - base
    );
    // A second cycle: what stays after the first close is the emulator's code, once. An emulator that is not let go of
    // (its scrollback is a few megabytes) would grow the tree again with every open.
    app.page.click(&css(".term-open"))?;
    app.page.wait_visible(&css(".xterm-helper-textarea"))?;
    app.page.wait_for("the second shell to show its prompt", &format!("{SCREEN}.includes('PS ')"))?;
    app.page.cdp.insert_text("1..400 | ForEach-Object { 'line ' + $_ }")?;
    app.page.press("Enter")?;
    app.page.wait_for("the second shell to print its lines", &format!("{SCREEN}.includes('line 400')"))?;
    app.page.click(&close)?;
    app.page.wait_gone(&css(".xterm"))?;
    eventually("the second shell and its tree to be gone", Duration::from_secs(10), || shells(pid).is_ok_and(|left| left.is_empty()))?;
    collect_and_report(&mut app.page, "after second close")?;
    let mut again = f64::MAX;
    eventually("the memory to come back after the second close", Duration::from_secs(20), || {
        again = again.min(ctx.memory_mb(id).map_or(f64::MAX, |(mb, _)| mb));
        again <= closed + SECOND_CYCLE_GROWTH_MB
    })
    .map_err(|why| format!("{why}: {closed:.1} MB after the first close, lowest {again:.1} MB after the second"))?;
    println!("terminal second cycle: {again:.1} MB after the second close ({:+.1} against the first)", again - closed);
    ensure(ctx.records()?.is_empty(), || "the terminal proof started a CLI".into())?;
    ctx.close(id)
}
