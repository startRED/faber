//! Questions about the PC that Node cannot ask.

use crate::{Later, Slot, later};
#[cfg(windows)]
use napi::bindgen_prelude::*;
use napi_derive::napi;

#[napi(object)]
pub struct RawCard {
    pub nvidia: bool,
    pub driver: u32,
    pub total_mb: f64,
    pub free_mb: Option<f64>,
}

#[napi]
pub fn graphics_cards() -> Later<Vec<RawCard>> {
    later(|| {
        Ok(faber_winproc::cards()
            .into_iter()
            .map(|card| RawCard {
                nvidia: card.nvidia,
                driver: card.driver,
                total_mb: card.total_mb as f64,
                free_mb: card.free_mb.map(|mb| mb as f64),
            })
            .collect())
    })
}

#[napi]
pub fn available_vram_mb() -> Later<Option<f64>> {
    later(|| Ok(faber_winproc::available_vram_mb().map(|mb| mb as f64)))
}

#[napi(object)]
pub struct RawCardUse {
    pub percent: f64,
    pub memory: f64,
    pub shared: f64,
}

#[napi]
pub fn card_use(pid: u32, over_ms: u32) -> Later<Option<RawCardUse>> {
    later(move || {
        let used = faber_winproc::card_use(pid, std::time::Duration::from_millis(over_ms.into()));
        Ok(used.map(|used| RawCardUse { percent: used.percent.into(), memory: used.memory as f64, shared: used.shared as f64 }))
    })
}

/// Something kept only to be closed.
#[napi]
pub struct RawHold {
    held: Slot<Box<dyn Send + Sync>>,
}

#[napi]
impl RawHold {
    #[napi]
    pub fn close(&self) {
        self.held.close();
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    use crate::{Notify, fail};
    use faber_winproc::front::{self, Front};
    use napi::threadsafe_function::ThreadsafeFunctionCallMode::NonBlocking;
    use std::{io, path::Path};

    #[napi(object)]
    pub struct RawProcess {
        pub pid: u32,
        pub parent: u32,
        pub name: String,
        pub created: BigInt,
        pub cpu: f64,
        pub private_bytes: f64,
    }

    #[napi]
    pub fn processes() -> Later<Vec<RawProcess>> {
        later(|| {
            let list = faber_winproc::processes()?;
            Ok(list
                .into_iter()
                .map(|p| RawProcess {
                    pid: p.pid,
                    parent: p.parent,
                    name: p.name,
                    created: p.created.into(),
                    cpu: p.cpu as f64,
                    private_bytes: p.private_bytes as f64,
                })
                .collect())
        })
    }

    #[napi]
    pub fn end_programs(paths: Vec<String>) -> Later<u32> {
        later(move || Ok(faber_winproc::end_programs(&paths.iter().map(Path::new).collect::<Vec<_>>())? as u32))
    }

    #[napi]
    pub fn create_desktop(name: String) -> Result<RawHold> {
        Ok(RawHold { held: Slot::new(Box::new(faber_winproc::Desktop::create(&name).map_err(fail)?)) })
    }

    #[napi]
    pub fn open_build_budget(name: String, tokens: i32) -> Result<RawHold> {
        Ok(RawHold { held: Slot::new(Box::new(faber_winproc::BuildBudget::open(&name, tokens).map_err(fail)?)) })
    }

    #[napi]
    pub fn hold_instance(id: String, on_launch: Function<(), ()>) -> Result<Later<Option<RawHold>>> {
        let on_launch: Notify<()> = on_launch.build_threadsafe_function::<()>().build()?;
        Ok(later(move || {
            let held = faber_winproc::Instance::hold(&id, move || {
                on_launch.call((), NonBlocking);
            })?;
            Ok(held.map(|held| RawHold { held: Slot::new(Box::new(held)) }))
        }))
    }

    #[napi]
    pub fn folder_held(folder: String) -> Later<bool> {
        later(move || faber_winproc::folder_held(Path::new(&folder)))
    }

    #[napi]
    pub fn programs_named(name: String) -> Later<Vec<String>> {
        later(move || faber_winproc::programs_named(&name))
    }

    /// Ends the child process `pid` when this one ends, however it does. Only that one: what it starts is its own affair.
    #[napi]
    pub fn end_with_this(pid: u32) -> Later<RawHold> {
        later(move || {
            let mut limits = win32job::ExtendedLimitInfo::new();
            limits.limit_kill_on_job_close().limit_silent_breakaway_ok();
            let job = win32job::Job::create_with_limit_info(&limits).map_err(io::Error::other)?;
            faber_winproc::assign_to_job(job.handle(), pid)?;
            Ok(RawHold { held: Slot::new(Box::new(job)) })
        })
    }

    #[napi]
    pub fn background_thread() -> Result<()> {
        faber_winproc::background_thread().map_err(fail)
    }

    #[napi]
    pub fn thread_priority() -> Result<i32> {
        faber_winproc::thread_priority().map_err(fail)
    }

    #[napi]
    pub fn is_remote_drive(letter: String) -> bool {
        letter.chars().next().is_some_and(|letter| letter.is_ascii_alphabetic() && faber_winproc::is_remote_drive(letter))
    }

    #[napi]
    pub fn user_language() -> Option<String> {
        faber_winproc::user_language()
    }

    #[napi(object)]
    pub struct RawUserPath {
        pub text: String,
        pub expand: bool,
    }

    #[napi]
    pub fn has_user_value(key: String, value: String) -> Later<bool> {
        later(move || faber_winproc::has_user_value(&key, &value))
    }

    #[napi]
    pub fn read_user_path(key: String) -> Later<Option<RawUserPath>> {
        later(move || Ok(faber_winproc::read_user_path(&key)?.map(|found| RawUserPath { text: found.text, expand: found.expand })))
    }

    #[napi]
    pub fn change_user_path(key: String, seen: Option<RawUserPath>, text: String, expand: bool) -> Later<bool> {
        later(move || {
            let seen = seen.map(|seen| faber_winproc::UserPath { text: seen.text, expand: seen.expand });
            faber_winproc::change_user_path(&key, seen.as_ref(), &faber_winproc::UserPath { text, expand })
        })
    }

    #[napi]
    pub fn notification_state() -> Result<i32> {
        front::notification_state().map_err(|code| fail(std::io::Error::from_raw_os_error(code)))
    }

    #[napi]
    pub fn full_screen_in_front() -> bool {
        faber_winproc::full_screen_in_front()
    }

    /// Empty for one of `own_pid`'s windows, else the window's and its monitor's left, top, right and bottom.
    #[napi]
    pub fn front_window(own_pid: u32) -> Option<Vec<i32>> {
        front::foreground(own_pid).map(|front| match front {
            Front::Own => vec![],
            Front::Other { window: w, monitor: m } => vec![w.left, w.top, w.right, w.bottom, m.left, m.top, m.right, m.bottom],
        })
    }
}
