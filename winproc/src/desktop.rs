//! A desktop of its own, for programs whose windows nobody should see. It exists while this handle or a program on it does.
use std::io;
use windows_sys::Win32::Foundation::GENERIC_ALL;
use windows_sys::Win32::System::StationsAndDesktops::{CloseDesktop, CreateDesktopW, HDESK};

pub struct Desktop(HDESK);

// SAFETY: a desktop handle may be closed from any thread; nothing else is done with it here.
unsafe impl Send for Desktop {}
// SAFETY: as above, the handle is only kept.
unsafe impl Sync for Desktop {}

impl Desktop {
    /// Makes the desktop `name`, or opens it when the signed-in user already has one of that name.
    pub fn create(name: &str) -> io::Result<Self> {
        if name.is_empty() || name.contains(['\\', '\0']) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let name: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        // SAFETY: the name is NUL-terminated and outlives the call; the other pointers may be null by contract.
        let desktop = unsafe { CreateDesktopW(name.as_ptr(), std::ptr::null(), std::ptr::null(), 0, GENERIC_ALL, std::ptr::null()) };
        if desktop.is_null() { Err(io::Error::last_os_error()) } else { Ok(Self(desktop)) }
    }
}

impl Drop for Desktop {
    fn drop(&mut self) {
        // SAFETY: the handle came from CreateDesktopW and is closed once, here.
        unsafe { CloseDesktop(self.0) };
    }
}
