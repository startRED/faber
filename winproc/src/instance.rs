//! The place of "the Faber that is open", as Faber 2.0 looks for it: a mutex and a hidden window with names of its own
//! (`tauri-plugin-single-instance` 2.5.4). A 2.0 that starts and finds both hands over and ends before it opens any data. With
//! the mutex alone it goes on starting, so the window is there before the mutex and is gone only after it.

use crate::pipe::with_user_security;
use std::cell::Cell;
use std::io;
use std::os::windows::fs::OpenOptionsExt;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, ERROR_CLASS_ALREADY_EXISTS, ERROR_SHARING_VIOLATION, GetLastError, HWND,
    LPARAM, LRESULT, WPARAM,
};
use windows_sys::Win32::Storage::FileSystem::{DELETE, FILE_FLAG_BACKUP_SEMANTICS, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE};
use windows_sys::Win32::System::DataExchange::COPYDATASTRUCT;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::{CreateMutexW, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    ChangeWindowMessageFilterEx, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GWLP_USERDATA, GetMessageW,
    GetWindowLongPtrW, MSG, MSGFLT_ALLOW, PostMessageW, RegisterClassExW, SetWindowLongPtrW, UnregisterClassW, WM_CLOSE, WM_COPYDATA,
    WM_NULL, WM_SETTEXT, WNDCLASSEXW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_OVERLAPPED,
};

/// What a second 2.0 sends: its folder and its arguments, apart by NUL, or by `|` from an older plugin.
const OLD_LAUNCH: usize = 1542;
const LAUNCH: usize = 1543;
/// More than the longest command line Windows allows, in UTF-8, with a folder before it.
const LAUNCH_MAX: usize = 128 * 1024;
/// 2.0's word for a start with the system, which shows no window.
const QUIET: &[u8] = b"--autostart";
/// Calls closer together than this count as one, so a flood of messages is no flood of work.
const APART: Duration = Duration::from_millis(250);

/// Whether what another program sent is a launch that wants to see Faber. Nothing else in it is read or kept.
fn wants_front(kind: usize, sent: &[u8]) -> bool {
    let apart = match kind {
        LAUNCH => 0,
        OLD_LAUNCH => b'|',
        _ => return false,
    };
    !sent.is_empty() && sent.len() <= LAUNCH_MAX && !sent.split(|byte| *byte == apart).skip(1).any(|arg| arg == QUIET)
}

struct Listener {
    front: Box<dyn Fn()>,
    last: Cell<Option<Instant>>,
}

unsafe extern "system" fn window_proc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        WM_COPYDATA => {
            // SAFETY: the pointer is null or the listener `serve` keeps alive for as long as the window exists.
            let listener = unsafe { (GetWindowLongPtrW(window, GWLP_USERDATA) as *const Listener).as_ref() };
            // SAFETY: Windows copies this message's structure and its `cbData` bytes into this process until we answer.
            let sent = unsafe { (lparam as *const COPYDATASTRUCT).as_ref() };
            if let (Some(listener), Some(sent)) = (listener, sent) {
                let bytes = if sent.lpData.is_null() || sent.cbData as usize > LAUNCH_MAX {
                    &[]
                } else {
                    // SAFETY: as above, and the size was checked.
                    unsafe { std::slice::from_raw_parts(sent.lpData.cast::<u8>(), sent.cbData as usize) }
                };
                if wants_front(sent.dwData, bytes) && listener.last.get().is_none_or(|at| at.elapsed() >= APART) {
                    listener.last.set(Some(Instant::now()));
                    (listener.front)();
                }
            }
            1
        }
        // Anyone may ask a window to close (`taskkill`, an installer), and the place must last as long as Faber.
        // Under another title a 2.0 would not find it.
        WM_CLOSE | WM_SETTEXT => 0,
        // SAFETY: the arguments are the ones Windows gave.
        _ => unsafe { DefWindowProcW(window, message, wparam, lparam) },
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

/// Makes the window on this thread, says so through `made` and answers its messages until `stop`.
fn serve(id: &str, front: Box<dyn Fn()>, stop: &AtomicBool, made: &SyncSender<io::Result<isize>>) {
    let (class, title) = (wide(&format!("{id}-sic")), wide(&format!("{id}-siw")));
    let listener = Listener { front, last: Cell::new(None) };
    // SAFETY: the names outlive every call that takes them; the class, its window and `listener` are this thread's own, and the
    // window is destroyed before `listener` goes.
    unsafe {
        let module = GetModuleHandleW(std::ptr::null());
        let mut shape: WNDCLASSEXW = std::mem::zeroed();
        shape.cbSize = std::mem::size_of::<WNDCLASSEXW>() as u32;
        shape.lpfnWndProc = Some(window_proc);
        shape.hInstance = module;
        shape.lpszClassName = class.as_ptr();
        if RegisterClassExW(&shape) == 0 {
            let _ = made.send(Err(io::Error::last_os_error()));
            return;
        }
        // Never shown. Not a message-only window: 2.0 searches the top-level ones.
        let window = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            class.as_ptr(),
            title.as_ptr(),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            module,
            std::ptr::null(),
        );
        if window.is_null() {
            let _ = made.send(Err(io::Error::last_os_error()));
        } else {
            SetWindowLongPtrW(window, GWLP_USERDATA, &raw const listener as isize);
            // So a 2.0 without administrator rights is also heard by a Faber that has them.
            ChangeWindowMessageFilterEx(window, WM_COPYDATA, MSGFLT_ALLOW, std::ptr::null_mut());
            if made.send(Ok(window as isize)).is_ok() {
                let mut message: MSG = std::mem::zeroed();
                // Only `stop` ends it: a quit message may come from any program.
                while !stop.load(Ordering::Acquire) {
                    if GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
                        DispatchMessageW(&message);
                    }
                }
            }
            DestroyWindow(window);
        }
        UnregisterClassW(class.as_ptr(), module);
    }
}

struct Window {
    window: isize,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Window {
    fn open(id: &str, front: impl Fn() + Send + 'static) -> io::Result<Self> {
        let stop = Arc::new(AtomicBool::new(false));
        let (made, told) = sync_channel(1);
        let (id, stopped) = (id.to_owned(), stop.clone());
        let thread =
            std::thread::Builder::new().name("faber-instance".into()).spawn(move || serve(&id, Box::new(front), &stopped, &made))?;
        let window = told.recv().map_err(|_| io::Error::from(io::ErrorKind::BrokenPipe))??;
        Ok(Self { window, stop, thread: Some(thread) })
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        // SAFETY: the window lives until its thread sees `stop`, which this message wakes.
        unsafe { PostMessageW(self.window as HWND, WM_NULL, 0, 0) };
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

struct Mutex(isize);

impl Drop for Mutex {
    fn drop(&mut self) {
        // SAFETY: the handle came from CreateMutexW and is closed once, here.
        unsafe { CloseHandle(self.0 as _) };
    }
}

/// The place, held until dropped or until this process ends.
pub struct Instance {
    // In the order they go: the mutex first.
    _mutex: Mutex,
    _window: Window,
}

impl Instance {
    /// Takes the place `id`, or answers None while it is taken. `front` is called, on a thread of its own, when a
    /// second launch wants to see Faber.
    pub fn hold(id: &str, front: impl Fn() + Send + 'static) -> io::Result<Option<Self>> {
        if id.is_empty() || id.len() > 200 || id.contains(['\\', '\0']) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let window = match Window::open(id, front) {
            // This process has the place already.
            Err(error) if error.raw_os_error() == Some(ERROR_CLASS_ALREADY_EXISTS as i32) => return Ok(None),
            window => window?,
        };
        let name = wide(&format!("{id}-sim"));
        // The list names the user, so a 2.0 without administrator rights also finds the mutex of a Faber that has them.
        let mutex = with_user_security(|security| {
            // SAFETY: the name and the attributes outlive the call. The handle is not inherited, so no program Faber starts keeps
            // the place after it.
            let (handle, error) = unsafe {
                let handle = CreateMutexW(security, 0, name.as_ptr());
                (handle, GetLastError())
            };
            let taken = error == ERROR_ALREADY_EXISTS;
            if handle.is_null() {
                return if error == ERROR_ACCESS_DENIED { Ok(None) } else { Err(io::Error::from_raw_os_error(error as i32)) };
            }
            let mutex = Mutex(handle as isize);
            Ok((!taken).then_some(mutex))
        })?;
        Ok(mutex.map(|mutex| Self { _mutex: mutex, _window: window }))
    }
}

/// Whether some program holds `folder` open in the way every 2.0 does from its start until its process ends, long after its
/// mutex is gone: letting others read and write there, not delete it. A program that only stands in the folder does so too.
pub fn folder_held(folder: &Path) -> io::Result<bool> {
    let opened = std::fs::OpenOptions::new()
        .access_mode(DELETE)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(folder);
    match opened {
        Ok(_) => Ok(false),
        Err(error) if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION as i32) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

/// The full paths of the other programs that run under this file name; empty for one that cannot be asked.
pub fn programs_named(name: &str) -> io::Result<Vec<String>> {
    let own = std::process::id();
    let others = crate::processes()?.into_iter().filter(|process| process.pid != own && process.name.eq_ignore_ascii_case(name));
    Ok(others.map(|process| image_path(process.pid).unwrap_or_default()).collect())
}

fn image_path(pid: u32) -> Option<String> {
    let mut name = [0u16; 1024];
    let mut size = name.len() as u32;
    // SAFETY: a handle opened and closed here; the call writes at most `size` units into `name` and says how many.
    let found = unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let found = QueryFullProcessImageNameW(handle, 0, name.as_mut_ptr(), &mut size) != 0;
        CloseHandle(handle);
        found
    };
    found.then(|| String::from_utf16_lossy(&name[..size as usize]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_launch_that_wants_a_window_brings_faber_forward() {
        assert!(wants_front(LAUNCH, b"C:\\\0faber.exe"));
        assert!(wants_front(LAUNCH, b"C:\\\0faber.exe\0C:\\any\\file.txt"));
        assert!(wants_front(OLD_LAUNCH, b"C:\\|faber.exe"));
        assert!(!wants_front(LAUNCH, b"C:\\\0faber.exe\0--autostart"));
        assert!(!wants_front(OLD_LAUNCH, b"C:\\|faber.exe|--autostart"));
        assert!(!wants_front(LAUNCH, b""));
        assert!(!wants_front(LAUNCH, &vec![b'a'; LAUNCH_MAX + 1]));
        assert!(!wants_front(7, b"C:\\\0faber.exe"));
    }
}
