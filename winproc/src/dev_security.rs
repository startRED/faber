//! Handle-based checks and Windows user-scoped protection for local updates.
use crate::pipe::User;
use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::{
    ffi::{OsStrExt, OsStringExt},
    fs::{MetadataExt, OpenOptionsExt},
    io::AsRawHandle,
};
use std::path::Path;
use std::ptr::null_mut;
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::{
        ACCESS_ALLOWED_ACE, ACL,
        Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo, SE_FILE_OBJECT},
        DACL_SECURITY_INFORMATION, EqualSid, GetAce, GetSecurityDescriptorControl, IsWellKnownSid, OWNER_SECURITY_INFORMATION,
        SE_DACL_PROTECTED, SECURITY_ATTRIBUTES, WinLocalSystemSid,
    },
    Storage::FileSystem::{CreateDirectoryW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT},
};

/// A share-zero lock in the installation. A directory stream keeps it out of the legacy uninstaller's file list.
pub struct InstallLock {
    _lock: File,
    _folder: File,
}

impl InstallLock {
    pub fn try_acquire(folder: &Path) -> io::Result<Self> {
        Self::acquire(folder, has_named_streams)
    }

    fn acquire(folder: &Path, named_streams: impl FnOnce(&File) -> bool) -> io::Result<Self> {
        let folder = folder.canonicalize()?;
        let held = open_plain(&folder, true)?;
        let exclusive = |path: &Path, flags| {
            OpenOptions::new().read(true).write(true).create(true).truncate(false).share_mode(0).custom_flags(flags).open(path)
        };
        if !is_install_root(&folder) && named_streams(&held) {
            let mut stream = folder.as_os_str().to_owned();
            stream.push(":Faber.Install.lock");
            match exclusive(Path::new(&stream), FILE_FLAG_BACKUP_SEMANTICS) {
                Ok(file) => return Ok(Self { _lock: file, _folder: held }),
                Err(error) if matches!(error.raw_os_error(), Some(1 | 50 | 87 | 123)) => {}
                Err(error) => return Err(error),
            }
        }
        let file = exclusive(&folder.join("Faber.Install.lock"), FILE_FLAG_OPEN_REPARSE_POINT)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() || metadata.file_attributes() & 0x400 != 0 {
            return Err(io::Error::other("the install lock is not a plain file"));
        }
        Ok(Self { _lock: file, _folder: held })
    }
}

fn is_install_root(path: &Path) -> bool {
    use windows_sys::Win32::UI::Shell::PathIsRootW;
    let path: Vec<_> = path.as_os_str().encode_wide().collect();
    let unc: Vec<_> = r"\\?\UNC\".encode_utf16().collect();
    let prefix: Vec<_> = r"\\?\".encode_utf16().collect();
    let path: Vec<_> = if let Some(tail) = path.strip_prefix(unc.as_slice()) {
        r"\\".encode_utf16().chain(tail.iter().copied()).chain(Some(0)).collect()
    } else {
        path.strip_prefix(prefix.as_slice()).unwrap_or(&path).iter().copied().chain(Some(0)).collect()
    };
    // SAFETY: the buffer is NUL-terminated and lives through the call.
    unsafe { PathIsRootW(path.as_ptr()) != 0 }
}

fn has_named_streams(file: &File) -> bool {
    volume_flags(file).is_ok_and(|flags| flags & 0x40000 != 0)
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

pub fn open_plain(path: &Path, directory: bool) -> io::Result<File> {
    let handle = OpenOptions::new()
        .read(true)
        .share_mode(if directory { 3 } else { 1 })
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | if directory { FILE_FLAG_BACKUP_SEMANTICS } else { 0 })
        .open(path)?;
    let info = handle.metadata()?;
    if info.file_attributes() & 0x400 != 0 || if directory { !info.is_dir() } else { !info.is_file() } {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "expected a plain update file or directory"));
    }
    Ok(handle)
}

pub fn owner(file: &File, protected: bool) -> io::Result<()> {
    check_security(file, protected.then_some(true))
}

pub fn private_contents(file: &File) -> io::Result<()> {
    check_security(file, Some(false))
}

fn check_security(file: &File, acl: Option<bool>) -> io::Result<()> {
    let user = User::current()?;
    // SAFETY: GetSecurityInfo owns its output until LocalFree and the token SID remains live.
    unsafe {
        let (mut owner, mut dacl, mut descriptor) = (null_mut(), null_mut(), null_mut());
        let status = GetSecurityInfo(
            file.as_raw_handle(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | if acl.is_some() { DACL_SECURITY_INFORMATION } else { 0 },
            &mut owner,
            null_mut(),
            &mut dacl,
            null_mut(),
            &mut descriptor,
        );
        if status != 0 {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        let result =
            owner_matches(owner, user.sid(), user.owner_sid()) && acl.is_none_or(|root| protected_acl(descriptor, dacl, &user, root));
        LocalFree(descriptor);
        if result { Ok(()) } else { Err(io::Error::other("update path has the wrong owner or access list")) }
    }
}

fn owner_matches(owner: *mut core::ffi::c_void, user: *mut core::ffi::c_void, token_owner: *mut core::ffi::c_void) -> bool {
    // SAFETY: the SIDs come from live Windows security descriptors and token buffers.
    unsafe { !owner.is_null() && (EqualSid(owner, user) != 0 || EqualSid(owner, token_owner) != 0) }
}

fn protected_acl(descriptor: *mut core::ffi::c_void, dacl: *mut ACL, user: &User, root: bool) -> bool {
    // SAFETY: the descriptor and DACL were obtained together from GetSecurityInfo.
    unsafe {
        let (mut control, mut revision) = (0, 0);
        if dacl.is_null()
            || (*dacl).AceCount != 2
            || GetSecurityDescriptorControl(descriptor, &mut control, &mut revision) == 0
            || (root && control & SE_DACL_PROTECTED == 0)
        {
            return false;
        }
        let (mut own, mut system) = (false, false);
        for i in 0..2 {
            let mut raw = null_mut();
            if GetAce(dacl, i, &mut raw) == 0 {
                return false;
            }
            let header = &*raw.cast::<windows_sys::Win32::Security::ACE_HEADER>();
            if header.AceType != 0
                || (root && header.AceFlags != 3)
                || header.AceFlags & 8 != 0
                || usize::from(header.AceSize) < size_of::<ACCESS_ALLOWED_ACE>()
            {
                return false;
            }
            let ace = &*raw.cast::<ACCESS_ALLOWED_ACE>();
            // Ordinary, inheritable full-control allow ACE, never an inherited ACE.
            if ace.Mask != 0x1f01ff {
                return false;
            }
            let sid = (&ace.SidStart as *const u32).cast_mut().cast();
            own |= EqualSid(sid, user.sid()) != 0;
            system |= IsWellKnownSid(sid, WinLocalSystemSid) != 0;
        }
        own && system
    }
}

pub fn make_private_directory(path: &Path) -> io::Result<()> {
    private_creation("OICI", |attributes| {
        // SAFETY: the path and private security attributes remain live through creation.
        if unsafe { CreateDirectoryW(wide(path).as_ptr(), attributes) } == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
    })
}

pub fn create_private_file(path: &Path) -> io::Result<File> {
    use std::os::windows::io::FromRawHandle;
    use windows_sys::Win32::{
        Foundation::{GENERIC_WRITE, INVALID_HANDLE_VALUE},
        Storage::FileSystem::{CREATE_NEW, CreateFileW},
    };
    private_creation("", |attributes| {
        // SAFETY: the path and attributes live through exclusive creation. A successful handle belongs to File.
        unsafe {
            let file = CreateFileW(wide(path).as_ptr(), GENERIC_WRITE, 0, attributes, CREATE_NEW, 0, null_mut());
            if file == INVALID_HANDLE_VALUE { Err(io::Error::last_os_error()) } else { Ok(File::from_raw_handle(file)) }
        }
    })
}

fn private_creation<T>(inherit: &str, create: impl FnOnce(&SECURITY_ATTRIBUTES) -> io::Result<T>) -> io::Result<T> {
    let sid = User::current()?.sid_string()?;
    let sddl: Vec<u16> = format!("O:{sid}D:P(A;{inherit};FA;;;{sid})(A;{inherit};FA;;;SY)").encode_utf16().chain(Some(0)).collect();
    // SAFETY: the descriptor and path remain live until CreateDirectoryW returns.
    unsafe {
        let mut descriptor = null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.as_ptr(), 1, &mut descriptor, null_mut()) == 0 {
            return Err(io::Error::last_os_error());
        }
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let result = create(&attributes);
        LocalFree(descriptor);
        result
    }
}

pub fn supports_acls(file: &File) -> io::Result<bool> {
    volume_flags(file).map(|flags| flags & 8 != 0)
}

fn volume_flags(file: &File) -> io::Result<u32> {
    use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationByHandleW;
    let mut flags = 0;
    // SAFETY: the open handle outlives the query, and only the flags output is requested.
    let ok =
        unsafe { GetVolumeInformationByHandleW(file.as_raw_handle(), null_mut(), 0, null_mut(), null_mut(), &mut flags, null_mut(), 0) };
    if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(flags) }
}

pub fn local_profile() -> io::Result<std::path::PathBuf> {
    known_folder(&windows_sys::Win32::UI::Shell::FOLDERID_LocalAppData)
}

fn known_folder(id: &windows_sys::core::GUID) -> io::Result<std::path::PathBuf> {
    use windows_sys::Win32::{System::Com::CoTaskMemFree, UI::Shell::SHGetKnownFolderPath};
    // SAFETY: requests the current user's known folder and releases the allocated, NUL-terminated path.
    unsafe {
        let mut path = null_mut();
        let status = SHGetKnownFolderPath(id, 0, null_mut(), &mut path);
        if status < 0 || path.is_null() {
            if !path.is_null() {
                CoTaskMemFree(path.cast());
            }
            return Err(io::Error::other("could not resolve the installed user's profile"));
        }
        let mut length = 0;
        while *path.add(length) != 0 {
            length += 1;
        }
        let value = std::ffi::OsString::from_wide(std::slice::from_raw_parts(path, length));
        CoTaskMemFree(path.cast());
        Ok(value.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_administrators_owner_is_accepted_only_when_it_is_the_token_owner() {
        use windows_sys::Win32::Security::{CreateWellKnownSid, WinBuiltinAdministratorsSid};
        let user = User::current().unwrap();
        let mut sid = [0u32; 17];
        let mut size = size_of_val(&sid) as u32;
        let administrators = sid.as_mut_ptr().cast();
        // SAFETY: a correctly aligned buffer holds the largest Windows SID.
        assert_ne!(unsafe { CreateWellKnownSid(WinBuiltinAdministratorsSid, null_mut(), administrators, &mut size) }, 0);
        assert!(owner_matches(administrators, user.sid(), administrators));
        assert!(!owner_matches(administrators, user.sid(), user.sid()));
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("installer");
        drop(create_private_file(&path).unwrap());
        private_contents(&open_plain(&path, false).unwrap()).unwrap();
    }

    #[test]
    fn a_volume_without_streams_uses_an_exclusive_plain_file() {
        let temp = tempfile::tempdir().unwrap();
        let acquire = || InstallLock::acquire(temp.path(), |_| false);
        let guard = acquire().unwrap();
        assert!(temp.path().join("Faber.Install.lock").is_file());
        assert!(acquire().is_err());
        drop(guard);
        assert!(acquire().is_ok());
    }

    #[test]
    fn installers_for_one_destination_exclude_each_other_without_blocking_other_folders() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let guard = InstallLock::try_acquire(first.path()).unwrap();
        std::thread::scope(|scope| {
            scope
                .spawn(|| {
                    assert!(InstallLock::try_acquire(first.path()).is_err());
                    assert!(InstallLock::try_acquire(second.path()).is_ok());
                })
                .join()
                .unwrap();
        });
        // The updater runs the old uninstaller under this lock, and it moves every visible file.
        let old = first.path().join("old.exe");
        std::fs::write(&old, b"fixture").unwrap();
        let items = std::fs::read_dir(first.path()).unwrap().collect::<Result<Vec<_>, _>>().unwrap();
        assert_eq!(items.len(), 1);
        std::fs::rename(&old, second.path().join("old.exe")).unwrap();
        drop(guard);
        assert!(InstallLock::try_acquire(first.path()).is_ok());
    }

    #[test]
    fn protected_directories_and_their_files_are_owned() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("private");
        make_private_directory(&path).unwrap();
        owner(&open_plain(&path, true).unwrap(), true).unwrap();
        assert!(owner(&open_plain(temp.path(), true).unwrap(), true).is_err());
        let file = path.join("file");
        std::fs::write(&file, b"ordinary").unwrap();
        owner(&open_plain(&file, false).unwrap(), false).unwrap();
    }
}
