//! The pipes of `pipe.rs` and `spawn_in_job` as plain overlapped handles, for a caller with an event loop of its own (Node's,
//! through `native/`): tokio's pipes are tied to tokio's loop for life. Names, access lists and checks are the same.

use crate::pipe::{pipe_peer_is_user, with_user_security};
use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    ERROR_IO_PENDING, ERROR_PIPE_BUSY, ERROR_PIPE_CONNECTED, GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
    WAIT_TIMEOUT,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, OPEN_EXISTING, PIPE_ACCESS_DUPLEX, PIPE_ACCESS_INBOUND,
    PIPE_ACCESS_OUTBOUND, SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT,
};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_UNLIMITED_INSTANCES,
    PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{CreateEventW, INFINITE, SetEvent, WaitForMultipleObjects, WaitForSingleObject};

fn wide(name: &str) -> io::Result<Vec<u16>> {
    if !name.starts_with(r"\\.\pipe\") || name.contains('\0') {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not the name of a local pipe"));
    }
    Ok(name.encode_utf16().chain(Some(0)).collect())
}

fn instance(name: &str, first: bool, access: u32, instances: u32, buffer: u32) -> io::Result<OwnedHandle> {
    let name = wide(name)?;
    let access = access | FILE_FLAG_OVERLAPPED | if first { FILE_FLAG_FIRST_PIPE_INSTANCE } else { 0 };
    with_user_security(|attributes| {
        // SAFETY: the name and the user-only descriptor outlive the call, and a valid handle is owned below.
        unsafe {
            let handle = CreateNamedPipeW(
                name.as_ptr(),
                access,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                instances,
                buffer,
                buffer,
                0,
                attributes,
            );
            if handle == INVALID_HANDLE_VALUE { Err(io::Error::last_os_error()) } else { Ok(OwnedHandle::from_raw_handle(handle)) }
        }
    })
}

/// A connected private pipe: our overlapped end and the other, plain end. `input` says our end writes. Neither is inheritable.
pub fn private_pair(input: bool) -> io::Result<(OwnedHandle, File)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = format!(r"\\.\pipe\faber-node-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
    let ours = instance(&name, true, if input { PIPE_ACCESS_OUTBOUND } else { PIPE_ACCESS_INBOUND }, 1, 4096)?;
    // The pipe is the first and only instance of its name: whoever opens it first is its one client, so this open succeeds
    // only when nobody else took the other end.
    let theirs = OpenOptions::new().read(input).write(!input).open(name)?;
    let event = Event::new()?;
    let mut overlapped = OVERLAPPED { hEvent: event.raw(), ..Default::default() };
    // SAFETY: the handle, event and structure live through the call; with the client already there it completes at once.
    let pending = unsafe { ConnectNamedPipe(ours.as_raw_handle(), &mut overlapped) } == 0;
    let error = io::Error::last_os_error();
    if pending && error.raw_os_error() != Some(ERROR_PIPE_CONNECTED as i32) {
        if error.raw_os_error() == Some(ERROR_IO_PENDING as i32) {
            cancel(&ours, &mut overlapped);
        }
        return Err(io::Error::other("the child pipe did not connect"));
    }
    Ok((ours, theirs))
}

/// Ends a pending operation and waits until Windows no longer uses its structure.
fn cancel(pipe: &OwnedHandle, overlapped: &mut OVERLAPPED) {
    let mut bytes = 0;
    // SAFETY: the structure belongs to an operation on this open handle and outlives both calls; the second one waits for it.
    unsafe {
        CancelIoEx(pipe.as_raw_handle(), overlapped);
        GetOverlappedResult(pipe.as_raw_handle(), overlapped, &mut bytes, 1);
    }
}

/// A manual-reset event.
struct Event(OwnedHandle);

impl Event {
    fn new() -> io::Result<Self> {
        // SAFETY: an unnamed event with default security; a valid handle is owned here.
        unsafe {
            let handle = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
            if handle.is_null() { Err(io::Error::last_os_error()) } else { Ok(Self(OwnedHandle::from_raw_handle(handle))) }
        }
    }
    fn raw(&self) -> HANDLE {
        self.0.as_raw_handle()
    }
}

/// Ends a [`UserPipe`]'s wait from any thread.
#[derive(Clone)]
pub struct StopPipe(Arc<Event>);

impl StopPipe {
    pub fn stop(&self) {
        // SAFETY: the event is owned by this value and stays open through the call.
        unsafe { SetEvent(self.0.raw()) };
    }
    /// Whether it was stopped within `wait`.
    fn stopped(&self, wait: Duration) -> bool {
        // SAFETY: as above.
        unsafe { WaitForSingleObject(self.0.raw(), wait.as_millis() as u32) != WAIT_TIMEOUT }
    }
}

/// The server of a pipe only the signed-in user can open (`user_pipe`), one client after another.
pub struct UserPipe {
    name: String,
    waiting: OwnedHandle,
    stop: StopPipe,
}

impl UserPipe {
    /// Makes the first instance of `name`; a name already served is an error.
    pub fn serve(name: &str) -> io::Result<Self> {
        let waiting = instance(name, true, PIPE_ACCESS_DUPLEX, PIPE_UNLIMITED_INSTANCES, 65536)?;
        Ok(Self { name: name.into(), waiting, stop: StopPipe(Arc::new(Event::new()?)) })
    }

    pub fn stopper(&self) -> StopPipe {
        self.stop.clone()
    }

    /// Blocks until a client of the signed-in user is connected, dropping every other one; None once stopped.
    pub fn accept(&mut self) -> Option<OwnedHandle> {
        loop {
            let connected = self.connect()?;
            // A passing failure, or every instance taken, is no reason to stop serving for good.
            let next = loop {
                match instance(&self.name, false, PIPE_ACCESS_DUPLEX, PIPE_UNLIMITED_INSTANCES, 65536) {
                    Ok(next) => break next,
                    Err(_) if self.stop.stopped(Duration::from_millis(500)) => return None,
                    Err(_) => {}
                }
            };
            let pipe = std::mem::replace(&mut self.waiting, next);
            // A client that left before the connection finished is no reason to stop serving the others.
            if connected && pipe_peer_is_user(&pipe, true).unwrap_or(false) {
                return Some(pipe);
            }
        }
    }

    /// Whether a client connected to the waiting instance; None once stopped.
    fn connect(&self) -> Option<bool> {
        if self.stop.stopped(Duration::ZERO) {
            return None;
        }
        let Ok(event) = Event::new() else { return Some(false) };
        let mut overlapped = OVERLAPPED { hEvent: event.raw(), ..Default::default() };
        // SAFETY: the handle, the event and the structure outlive the operation: every path below waits for its end.
        if unsafe { ConnectNamedPipe(self.waiting.as_raw_handle(), &mut overlapped) } != 0 {
            return Some(true);
        }
        match io::Error::last_os_error().raw_os_error().map(|code| code as u32) {
            Some(ERROR_PIPE_CONNECTED) => Some(true),
            Some(ERROR_IO_PENDING) => {
                let handles = [event.raw(), self.stop.0.raw()];
                // SAFETY: both events are open through the wait.
                if unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) } != WAIT_OBJECT_0 {
                    cancel(&self.waiting, &mut overlapped);
                    return None;
                }
                let mut bytes = 0;
                // SAFETY: the operation signaled its event, so this only reads its result.
                Some(unsafe { GetOverlappedResult(self.waiting.as_raw_handle(), &overlapped, &mut bytes, 0) } != 0)
            }
            _ => Some(false),
        }
    }
}

/// The client end of a pipe served by the signed-in user, waiting up to 2 seconds for a free instance.
pub fn open_user_pipe(name: &str) -> io::Result<OwnedHandle> {
    let wide = wide(name)?;
    let started = Instant::now();
    let pipe = loop {
        // SAFETY: the name is NUL-terminated and outlives the call; a valid handle is owned below. The server may learn who
        // we are and nothing more (SECURITY_IDENTIFICATION).
        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                0,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
                std::ptr::null_mut(),
            )
        };
        if handle != INVALID_HANDLE_VALUE {
            // SAFETY: the call returned a new handle nobody else owns.
            break unsafe { OwnedHandle::from_raw_handle(handle) };
        }
        let error = io::Error::last_os_error();
        // Every instance is taken for a moment while Faber makes the next one.
        if error.raw_os_error() != Some(ERROR_PIPE_BUSY as i32) || started.elapsed() >= Duration::from_secs(2) {
            return Err(error);
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    // A pipe another account made under Faber's name would read everything sent to it: such a pipe is never used.
    if !pipe_peer_is_user(&pipe, false)? {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "the pipe belongs to another account"));
    }
    Ok(pipe)
}

/// Hands `handle` to the C runtime of the program we are loaded in, as the file number Node's sockets open and later close.
/// Only libuv's own call reaches that runtime: an addon has another copy of it, with another table of numbers.
pub fn node_fd(handle: OwnedHandle) -> io::Result<i32> {
    use std::os::windows::io::IntoRawHandle;
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    // SAFETY: the program's own module is never unloaded, and the name is NUL-terminated.
    let found = unsafe { GetProcAddress(GetModuleHandleW(std::ptr::null()), c"uv_open_osfhandle".as_ptr().cast()) };
    let Some(found) = found else { return Err(io::Error::new(io::ErrorKind::Unsupported, "this program does not export libuv")) };
    // SAFETY: `int uv_open_osfhandle(uv_os_fd_t os_fd)`, with uv_os_fd_t a HANDLE on Windows (uv.h).
    let open: unsafe extern "C" fn(HANDLE) -> i32 = unsafe { std::mem::transmute(found) };
    let raw = handle.into_raw_handle();
    // SAFETY: the handle is open and owned; on success the runtime owns it.
    let fd = unsafe { open(raw) };
    if fd < 0 {
        // SAFETY: the runtime refused the handle, so it is still ours to close.
        drop(unsafe { OwnedHandle::from_raw_handle(raw) });
        return Err(io::Error::other("the runtime has no room for another open file"));
    }
    Ok(fd)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn a_served_name_is_taken_stops_on_request_and_only_pipes_are_opened() {
        let name = format!(r"\\.\pipe\faber-plain-test-{}", std::process::id());
        let mut server = UserPipe::serve(&name).unwrap();
        assert_eq!(UserPipe::serve(&name).err().unwrap().kind(), io::ErrorKind::PermissionDenied);
        let client = open_user_pipe(&name).unwrap();
        let accepted = server.accept().unwrap();
        assert!(pipe_peer_is_user(&accepted, true).unwrap());
        let stopper = server.stopper();
        let waiting = std::thread::spawn(move || server.accept().is_none());
        std::thread::sleep(Duration::from_millis(30));
        stopper.stop();
        assert!(waiting.join().unwrap());
        drop(client);
        assert_eq!(open_user_pipe(r"C:\Windows\win.ini").unwrap_err().kind(), io::ErrorKind::InvalidInput);
    }

    #[test]
    fn a_private_pair_is_connected_and_ends_when_our_side_closes() {
        let (ours, mut theirs) = private_pair(true).unwrap();
        drop(ours);
        let mut rest = Vec::new();
        assert!(theirs.read_to_end(&mut rest).is_ok() && rest.is_empty());
    }
}
