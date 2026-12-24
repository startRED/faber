//! A start Faber refuses because of its folders ends by itself and says which folder and why, instead of crashing without a
//! word, and it changes nothing of the person's. The window itself (`src-tauri/src/refusal.rs`) never opens in a hidden run.

use super::{Result, Scenario, ensure, eventually, no_cli, same, start_settings};
use crate::app::{Ctx, startup};
use faber_engine::workspace::relocation;
use std::path::Path;

pub fn scenarios() -> Vec<Scenario> {
    vec![Scenario { name: "a start refused over Faber's folders says which folder and why, and ends without a crash", run: says_why }]
}

fn io<T>(done: std::io::Result<T>) -> Result<T> {
    done.map_err(|e| e.to_string())
}

/// Starts Faber and reads how it gave up: exit code 1, the reason and the folder on the error stream.
fn refuses(ctx: &mut Ctx, what: &str, reason: &str, place: &Path) -> Result {
    let id = ctx.spawn(no_cli())?;
    let mut status = None;
    eventually(&format!("{what}: Faber to give up by itself"), startup(), || {
        status = ctx.exited(id);
        status.is_some()
    })?;
    let said = format!("Faber did not start: {reason}: {}", place.display());
    // The stream is copied by a thread of its own, which can end a moment after the process.
    let _ = eventually("the reason", std::time::Duration::from_secs(5), || ctx.stderr(id).contains(&said));
    let status = status.unwrap_or_default();
    ensure(status.ends_with(" 1") && ctx.stderr(id).contains(&said), || {
        format!("{what}: ended with \"{status}\", without \"{said}\". stderr: {}", ctx.stderr(id))
    })
}

fn says_why(ctx: &mut Ctx) -> Result {
    start_settings(ctx, "en")?;
    let data = ctx.sb.data.clone();
    let work = data.with_file_name("data-chat-work");
    let (aside, record) = (data.with_file_name("aside"), data.join("chat-workspace.json"));
    drop(io(relocation::open(&data, &work))?);
    io(std::fs::write(work.join("answer.txt"), "kept"))?;
    let saved = io(std::fs::read(&record))?;

    io(std::fs::rename(&data, &aside))?;
    refuses(ctx, "the data folder was deleted and the work folder left", "leftover", &work)?;
    io(std::fs::remove_dir_all(&data))?;
    io(std::fs::rename(&aside, &data))?;

    io(std::fs::rename(&work, &aside))?;
    refuses(ctx, "the work folder is gone", "missing", &work)?;
    ensure(!work.exists(), || "a missing work folder was replaced by an empty one".into())?;

    io(std::fs::create_dir(&work))?;
    io(std::fs::copy(aside.join("answer.txt"), work.join("answer.txt")))?;
    refuses(ctx, "the work folder is a copy", "copied", &work)?;
    io(std::fs::remove_dir_all(&work))?;
    io(std::fs::rename(&aside, &work))?;

    io(std::fs::write(&record, ""))?;
    refuses(ctx, "the record is empty", "damaged", &record)?;
    let log = io(std::fs::read_to_string(data.join("startup.log")))?;
    ensure(log.contains("refused damaged chat-workspace.json"), || format!("startup.log does not say why: {log}"))?;
    io(std::fs::write(&record, &saved))?;

    io(std::fs::rename(&data, &aside))?;
    io(junction::create(&aside, &data))?;
    refuses(ctx, "the data folder is a link", "link", &data)?;
    io(junction::delete(&data))?;
    io(std::fs::remove_dir(&data))?;
    io(std::fs::rename(&aside, &data))?;

    // Nothing was lost on the way: with every folder back in its place Faber opens on the same work.
    same(io(std::fs::read(&record))?, saved, "the record")?;
    ctx.launch(no_cli())?;
    same(io(std::fs::read_to_string(work.join("answer.txt")))?, "kept".to_string(), "the chat's file")
}
