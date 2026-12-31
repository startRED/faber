//! One-shot reading of the graphics cards; callers cache it for the engine's lifetime.

/// One graphics card of this PC.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Card {
    pub nvidia: bool,
    /// The driver's own version, without its dots: 62101 for NVIDIA's 621.01. Zero when it is not known.
    pub driver: u32,
    pub total_mb: u64,
    pub free_mb: Option<u64>,
}

/// The free memory of the NVIDIA card with the least of it: the curated GPU wheels use CUDA, which no other card runs.
pub fn available_vram_mb() -> Option<u64> {
    #[cfg(windows)]
    return cards().iter().filter(|card| card.nvidia).filter_map(|card| card.free_mb).min();
    #[cfg(not(windows))]
    return nvidia_free_mb();
}

/// The cards with memory of their own. Other systems do not say.
#[cfg(not(windows))]
pub fn cards() -> Vec<Card> {
    vec![]
}

/// The cards with memory of their own.
#[cfg(windows)]
pub fn cards() -> Vec<Card> {
    use std::ffi::c_void;
    #[repr(C)]
    struct Guid {
        a: u32,
        b: u16,
        c: u16,
        d: [u8; 8],
    }
    #[repr(C)]
    #[derive(Default)]
    struct Memory {
        budget: u64,
        used: u64,
        reservation_available: u64,
        reservation: u64,
    }
    #[repr(C)]
    struct Description {
        name: [u16; 128],
        vendor: u32,
        device: u32,
        subsystem: u32,
        revision: u32,
        video: usize,
        system: usize,
        shared: usize,
        luid: i64,
        flags: u32,
    }
    #[link(name = "dxgi")]
    unsafe extern "system" {
        fn CreateDXGIFactory1(iid: *const Guid, factory: *mut *mut c_void) -> i32;
    }
    struct Com(*mut c_void);
    impl Com {
        unsafe fn method(&self, index: usize) -> *const c_void {
            // SAFETY: each object is a live DXGI interface, and callers use its documented vtable index.
            unsafe { *(*(self.0 as *const *const *const c_void)).add(index) }
        }
    }
    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: every successful creation/query owns exactly one reference.
            unsafe {
                let release: unsafe extern "system" fn(*mut c_void) -> u32 = std::mem::transmute(self.method(2));
                release(self.0);
            }
        }
    }
    const FACTORY: Guid = Guid { a: 0x770aae78, b: 0xf26f, c: 0x4dba, d: [0xa8, 0x29, 0x25, 0x3c, 0x83, 0xd1, 0xb3, 0x87] };
    const ADAPTER3: Guid = Guid { a: 0x645967a4, b: 0x1392, c: 0x4310, d: [0xa7, 0x98, 0x80, 0x53, 0xce, 0x3e, 0x93, 0xfd] };
    const DEVICE: Guid = Guid { a: 0x54ec77fa, b: 0x1377, c: 0x44e6, d: [0x8c, 0x32, 0x88, 0xfd, 0x5f, 0x44, 0xc8, 0x4c] };
    let mut found = vec![];
    // SAFETY: documented COM signatures, checked HRESULTs, initialized outputs and RAII references.
    unsafe {
        let mut raw = std::ptr::null_mut();
        if CreateDXGIFactory1(&FACTORY, &mut raw) < 0 || raw.is_null() {
            return found;
        }
        let factory = Com(raw);
        let enumerate: unsafe extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> i32 = std::mem::transmute(factory.method(12));
        for index in 0..32 {
            let mut raw = std::ptr::null_mut();
            if enumerate(factory.0, index, &mut raw) < 0 || raw.is_null() {
                break;
            }
            let adapter = Com(raw);
            let describe: unsafe extern "system" fn(*mut c_void, *mut Description) -> i32 = std::mem::transmute(adapter.method(10));
            let mut description: Description = std::mem::zeroed();
            // The second flag is a card drawn by software.
            if describe(adapter.0, &mut description) < 0 || description.video == 0 || description.flags & 2 != 0 {
                continue;
            }
            let version: unsafe extern "system" fn(*mut c_void, *const Guid, *mut i64) -> i32 = std::mem::transmute(adapter.method(9));
            let mut driver = 0;
            let known = version(adapter.0, &DEVICE, &mut driver) >= 0;
            let mut card = Card {
                nvidia: description.vendor == 0x10de,
                driver: if known { nvidia_version(driver as u64) } else { 0 },
                total_mb: description.video as u64 / (1024 * 1024),
                free_mb: None,
            };
            let query: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32 =
                std::mem::transmute(adapter.method(0));
            let mut raw = std::ptr::null_mut();
            if query(adapter.0, &ADAPTER3, &mut raw) >= 0 && !raw.is_null() {
                let adapter3 = Com(raw);
                let memory: unsafe extern "system" fn(*mut c_void, u32, u32, *mut Memory) -> i32 = std::mem::transmute(adapter3.method(14));
                let mut info = Memory::default();
                if memory(adapter3.0, 0, 0, &mut info) >= 0 && info.budget > 0 {
                    card.free_mb = Some(info.budget.saturating_sub(info.used) / (1024 * 1024));
                }
            }
            found.push(card);
        }
        found
    }
}

/// What one program uses of the graphics cards.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct CardUse {
    /// How busy it keeps the busiest part of a card, from 0 to 100.
    pub percent: f32,
    /// Bytes of the cards' own memory it holds.
    pub memory: u64,
    /// Bytes of the PC's memory it holds for the cards. They stay there even when Windows takes them off the program's own count.
    pub shared: u64,
}

/// What the program `pid` uses of the cards, watched for `over`: this blocks for that long. Other systems do not say.
#[cfg(not(windows))]
pub fn card_use(_pid: u32, _over: std::time::Duration) -> Option<CardUse> {
    None
}

/// What the program `pid` uses of the cards, watched for `over`: this blocks for that long. Windows counts it for every maker's
/// card, the way its Task Manager does. None when it has no such counters or the program never touched a card.
#[cfg(windows)]
pub fn card_use(pid: u32, over: std::time::Duration) -> Option<CardUse> {
    use windows_sys::Win32::System::Performance::{
        PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_MORE_DATA, PdhAddEnglishCounterW,
        PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW,
    };
    struct Query(*mut std::ffi::c_void);
    impl Drop for Query {
        fn drop(&mut self) {
            // SAFETY: the query was opened below and is closed once, with its counters.
            unsafe { PdhCloseQuery(self.0) };
        }
    }
    impl Query {
        /// The English names work in a Windows of any language.
        fn counter(&self, path: &str) -> Option<*mut std::ffi::c_void> {
            let path: Vec<u16> = path.encode_utf16().chain([0]).collect();
            let mut counter = std::ptr::null_mut();
            // SAFETY: the query is open, `path` ends in a zero and outlives the call, and `counter` is written by it.
            (unsafe { PdhAddEnglishCounterW(self.0, path.as_ptr(), 0, &mut counter) } == 0).then_some(counter)
        }
    }
    /// One number per matching instance.
    fn values(counter: *mut std::ffi::c_void) -> Vec<f64> {
        let (mut size, mut count) = (0, 0);
        // SAFETY: with no buffer the call only says how many bytes it needs.
        let asked = unsafe { PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut size, &mut count, std::ptr::null_mut()) };
        if asked != PDH_MORE_DATA || size == 0 {
            return vec![];
        }
        // The names follow the items in the same buffer, so it is measured in bytes and made of whole items to be aligned.
        let items = (size as usize).div_ceil(std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>());
        let mut buffer = Vec::<PDH_FMT_COUNTERVALUE_ITEM_W>::with_capacity(items);
        // SAFETY: the buffer holds at least `size` bytes; on success the call filled `count` items at its start.
        unsafe {
            if PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut size, &mut count, buffer.as_mut_ptr()) != 0 {
                return vec![];
            }
            buffer.set_len((count as usize).min(items));
        }
        let good = |status: u32| status == PDH_CSTATUS_VALID_DATA || status == PDH_CSTATUS_NEW_DATA;
        // SAFETY: the double is the member the asked format fills.
        buffer.iter().filter(|item| good(item.FmtValue.CStatus)).map(|item| unsafe { item.FmtValue.Anonymous.doubleValue }).collect()
    }
    let mut raw = std::ptr::null_mut();
    // SAFETY: a live query with no log file; `raw` is written by the call.
    if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut raw) } != 0 {
        return None;
    }
    let query = Query(raw);
    let busy = query.counter(&format!(r"\GPU Engine(pid_{pid}_*)\Utilization Percentage"));
    let held = query.counter(&format!(r"\GPU Process Memory(pid_{pid}_*)\Dedicated Usage"));
    let shared = query.counter(&format!(r"\GPU Process Memory(pid_{pid}_*)\Shared Usage"));
    // SAFETY: the query is open. A share of time needs two looks.
    unsafe { PdhCollectQueryData(query.0) };
    std::thread::sleep(over);
    // SAFETY: as above.
    if unsafe { PdhCollectQueryData(query.0) } != 0 {
        return None;
    }
    let held = held.map(values).filter(|held| !held.is_empty())?;
    Some(CardUse {
        percent: busy.map(values).unwrap_or_default().into_iter().fold(0.0, f64::max).clamp(0.0, 100.0) as f32,
        memory: held.into_iter().sum::<f64>().max(0.0) as u64,
        shared: shared.map(values).unwrap_or_default().into_iter().sum::<f64>().max(0.0) as u64,
    })
}

/// NVIDIA's own number for a driver: the last five digits of what Windows calls it (32.0.16.2101 is 621.01).
#[cfg(any(windows, test))]
fn nvidia_version(windows: u64) -> u32 {
    let (third, last) = ((windows >> 16) as u16, windows as u16);
    u32::from(third % 10) * 10_000 + u32::from(last)
}

#[cfg(not(windows))]
fn nvidia_free_mb() -> Option<u64> {
    use std::process::{Command, Stdio};
    let program = nvidia_program(std::env::var_os("PATH").as_deref())?;
    let mut child = Command::new(program)
        .args(["--query-gpu=memory.free", "--format=csv,noheader,nounits"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) | Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(std::time::Duration::from_millis(10)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut output = String::new();
    use std::io::Read;
    child.stdout.take()?.take(4096).read_to_string(&mut output).ok()?;
    output.lines().filter_map(|line| line.trim().parse::<u64>().ok()).min()
}

#[cfg(any(not(windows), test))]
fn nvidia_program(path: Option<&std::ffi::OsStr>) -> Option<std::path::PathBuf> {
    std::env::split_paths(path?)
        .filter(|directory| directory.is_absolute())
        .map(|directory| directory.join("nvidia-smi"))
        .find(|program| program.is_file())
}

#[cfg(test)]
mod tests {
    #[test]
    fn windows_s_name_for_a_driver_gives_nvidia_s_own() {
        assert_eq!(super::nvidia_version(32 << 48 | 16 << 16 | 2101), 62101);
        assert_eq!(super::nvidia_version(31 << 48 | 15 << 16 | 8129), 58129);
    }

    #[test]
    fn gpu_program_ignores_relative_path_entries() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::write(temp.path().join("nvidia-smi"), "fixture").unwrap();
        let path = std::env::join_paths([std::path::Path::new("."), temp.path()]).unwrap();
        assert_eq!(super::nvidia_program(Some(&path)), Some(temp.path().join("nvidia-smi")));
        assert_eq!(super::nvidia_program(Some(std::ffi::OsStr::new("."))), None);
    }
}
