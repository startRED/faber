//! Where Windows looks for a library asked for by bare name.
use std::io;

/// Takes the current folder out of that search, for this whole process and not for the programs it starts: it may be a project,
/// and a library in it would run as part of Faber. The folders of PATH stay.
pub fn ignore_current_folder_libraries() -> io::Result<()> {
    // SAFETY: the empty, NUL-terminated name lives through the call and is this function's way to say "not the current folder".
    let set = unsafe { windows_sys::Win32::System::LibraryLoader::SetDllDirectoryW([0u16].as_ptr()) };
    if set == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}
