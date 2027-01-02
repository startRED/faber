//! Whether Ctrl+C reaches the programs this process starts.
use std::io;

/// Turns Ctrl+C on again for the programs started from now on. A process opened in a group of its own, as the updater opens the
/// installer that opens Faber again, has it off, and everything it starts would inherit that: in a terminal Ctrl+C would stop nothing.
pub fn let_ctrl_c_through() -> io::Result<()> {
    // SAFETY: no handler is passed; this only clears the process's own "ignore Ctrl+C" mark.
    let set = unsafe { windows_sys::Win32::System::Console::SetConsoleCtrlHandler(None, 0) };
    if set == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}
