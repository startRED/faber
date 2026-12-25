//! Removing a folder by its handles. A program that can write in the folder may exchange it, or a folder in it or above it,
//! while this runs, or turn an emptied one into a link where it stands. So nothing is reached by its path: each thing is
//! opened from the handle of the folder it is in, a link as itself, and deleted by its own handle. Windows refuses to open a
//! name from the handle of a folder that became a link meanwhile, so what the link leads to is never reached.
use std::ffi::OsStr;
use std::fs::File;
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::Path;
use std::time::{Duration, Instant};
use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
use windows_sys::Wdk::Storage::FileSystem::{
    FILE_OPEN, FILE_OPEN_FOR_BACKUP_INTENT, FILE_OPEN_REPARSE_POINT, FILE_SYNCHRONOUS_IO_NONALERT, NtCreateFile,
};
use windows_sys::Win32::Foundation::{
    ERROR_INVALID_FUNCTION, ERROR_INVALID_PARAMETER, ERROR_NO_MORE_FILES, ERROR_NOT_SUPPORTED, RtlNtStatusToDosError, UNICODE_STRING,
};
use windows_sys::Win32::Storage::FileSystem::{
    DELETE, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_TAG_INFO, FILE_DISPOSITION_FLAG_DELETE,
    FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE, FILE_DISPOSITION_FLAG_POSIX_SEMANTICS, FILE_DISPOSITION_INFO,
    FILE_DISPOSITION_INFO_EX, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_BOTH_DIR_INFO, FILE_LIST_DIRECTORY,
    FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_TRAVERSE, FileAttributeTagInfo, FileDispositionInfo,
    FileDispositionInfoEx, FileIdBothDirectoryInfo, FileIdBothDirectoryRestartInfo, GetFileInformationByHandleEx, SYNCHRONIZE,
    SetFileInformationByHandle,
};
use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;

const ANYONE: u32 = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
/// A reparse tag with this bit is another name of something: a junction, a symbolic link. A folder kept in the cloud has a tag
/// without it, and what is in that one is its own.
const NAME_SURROGATE: u32 = 0x2000_0000;

/// Opens `name` in the folder `parent` is the handle of. A link is opened itself.
fn open(parent: &File, name: &[u16], access: u32) -> io::Result<File> {
    let bytes = u16::try_from(name.len() * 2).map_err(|_| io::ErrorKind::InvalidInput)?;
    let unicode = UNICODE_STRING { Length: bytes, MaximumLength: bytes, Buffer: name.as_ptr().cast_mut() };
    let attributes = OBJECT_ATTRIBUTES {
        Length: std::mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: parent.as_raw_handle(),
        ObjectName: &unicode,
        Attributes: 0x40,
        ..Default::default()
    };
    let mut handle = std::ptr::null_mut();
    let mut ios = IO_STATUS_BLOCK::default();
    // SAFETY: the counted name, the attributes and both outputs live through this synchronous call, which only reads the name.
    // `parent` is an owned open folder.
    let status = unsafe {
        NtCreateFile(
            &mut handle,
            access | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
            &attributes,
            &mut ios,
            std::ptr::null(),
            0,
            ANYONE,
            FILE_OPEN,
            FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT | FILE_OPEN_FOR_BACKUP_INTENT,
            std::ptr::null(),
            0,
        )
    };
    if status < 0 {
        // SAFETY: this only converts an error code.
        return Err(io::Error::from_raw_os_error(unsafe { RtlNtStatusToDosError(status) } as i32));
    }
    // SAFETY: a successful NtCreateFile returns a new owned handle; File closes it on every return path.
    Ok(unsafe { File::from_raw_handle(handle) })
}

#[derive(PartialEq)]
enum Kind {
    File,
    Folder,
    Link,
}
fn kind(file: &File) -> io::Result<Kind> {
    let mut info = FILE_ATTRIBUTE_TAG_INFO::default();
    let size = std::mem::size_of::<FILE_ATTRIBUTE_TAG_INFO>() as u32;
    // SAFETY: the handle is owned and `info` is writable for the size given.
    if unsafe { GetFileInformationByHandleEx(file.as_raw_handle(), FileAttributeTagInfo, (&raw mut info).cast(), size) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(if info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 && info.ReparseTag & NAME_SURROGATE != 0 {
        Kind::Link
    } else if info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0 {
        Kind::Folder
    } else {
        Kind::File
    })
}

/// Deletes the very thing this handle is of. Its name is free at once, also while others have it open.
fn delete(file: &File) -> io::Result<()> {
    let flags = FILE_DISPOSITION_FLAG_DELETE | FILE_DISPOSITION_FLAG_POSIX_SEMANTICS | FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE;
    let now = FILE_DISPOSITION_INFO_EX { Flags: flags };
    let size = std::mem::size_of::<FILE_DISPOSITION_INFO_EX>() as u32;
    // SAFETY: the handle is owned and opened to delete; `now` is readable for the size given.
    if unsafe { SetFileInformationByHandle(file.as_raw_handle(), FileDispositionInfoEx, (&raw const now).cast(), size) } != 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    // A drive that is not NTFS knows only the older way: gone once the last handle closes.
    if !matches!(error.raw_os_error().map(|code| code as u32), Some(ERROR_INVALID_PARAMETER | ERROR_NOT_SUPPORTED | ERROR_INVALID_FUNCTION))
    {
        return Err(error);
    }
    let later = FILE_DISPOSITION_INFO { DeleteFile: true };
    let size = std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32;
    // SAFETY: as above.
    if unsafe { SetFileInformationByHandle(file.as_raw_handle(), FileDispositionInfo, (&raw const later).cast(), size) } != 0 {
        return Ok(());
    }
    Err(io::Error::last_os_error())
}

/// The names in a folder, as the disk has them: one that Windows' own paths cannot say (`nul`, a final dot) is there too.
fn names(dir: &File) -> io::Result<Vec<Vec<u16>>> {
    const SIZE: usize = 64 * 1024;
    const HEADER: usize = std::mem::offset_of!(FILE_ID_BOTH_DIR_INFO, FileName);
    let mut buffer = vec![0u64; SIZE / 8];
    let mut found = Vec::new();
    let mut class = FileIdBothDirectoryRestartInfo;
    loop {
        // SAFETY: the aligned buffer is writable for SIZE bytes and the folder is owned through this call.
        if unsafe { GetFileInformationByHandleEx(dir.as_raw_handle(), class, buffer.as_mut_ptr().cast(), SIZE as u32) } == 0 {
            let error = io::Error::last_os_error();
            return if error.raw_os_error() == Some(ERROR_NO_MORE_FILES as i32) { Ok(found) } else { Err(error) };
        }
        class = FileIdBothDirectoryInfo;
        let mut offset = 0;
        loop {
            if offset + std::mem::size_of::<FILE_ID_BOTH_DIR_INFO>() > SIZE || !offset.is_multiple_of(8) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let start = buffer.as_ptr().cast::<u8>();
            // SAFETY: the record is aligned and inside the buffer, which Windows filled.
            let entry = unsafe { &*start.add(offset).cast::<FILE_ID_BOTH_DIR_INFO>() };
            let length = entry.FileNameLength as usize;
            if offset + HEADER + length > SIZE {
                return Err(io::ErrorKind::InvalidData.into());
            }
            // SAFETY: the name was just checked to end inside the buffer, and is aligned to two bytes.
            let name = unsafe { std::slice::from_raw_parts(start.add(offset + HEADER).cast::<u16>(), length / 2) };
            const DOT: u16 = b'.' as u16;
            if name != [DOT] && name != [DOT, DOT] {
                found.push(name.to_vec());
            }
            if entry.NextEntryOffset == 0 {
                break;
            }
            offset += entry.NextEntryOffset as usize;
        }
    }
}

/// A folder being emptied. `goes` is false when Windows does not let it go: only what is in it does.
struct Level {
    dir: File,
    names: std::vec::IntoIter<Vec<u16>>,
    goes: bool,
}
impl Level {
    fn new(dir: File, goes: bool) -> io::Result<Self> {
        Ok(Self { names: names(&dir)?.into_iter(), dir, goes })
    }
}

/// Deletes `name`, or gives the folder that has to be emptied first, with the refusal when the folder itself will stay.
fn take(parent: &File, name: &[u16], root: bool) -> io::Result<Option<(Level, Option<io::Error>)>> {
    let refused = match open(parent, name, DELETE | FILE_LIST_DIRECTORY) {
        Ok(file) => {
            return match kind(&file)? {
                Kind::Folder => Ok(Some((Level::new(file, true)?, None))),
                Kind::File if root => Err(io::ErrorKind::NotADirectory.into()),
                _ => delete(&file).map(|()| None),
            };
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(error),
        Err(error) => error,
    };
    // What nobody may read can still be deleted, a folder only when it is empty.
    if let Ok(file) = open(parent, name, DELETE) {
        return if root && kind(&file)? == Kind::File { Err(io::ErrorKind::NotADirectory.into()) } else { delete(&file).map(|()| None) };
    }
    match open(parent, name, FILE_LIST_DIRECTORY) {
        Ok(file) if kind(&file)? == Kind::Folder => Ok(Some((Level::new(file, false)?, Some(refused)))),
        _ => Err(refused),
    }
}

/// Empties `level`, and deletes it when it goes. Until `until` it goes on past what is refused and gives the first refusal;
/// without a time it stops there.
fn clear(level: Level, until: Option<Instant>, refused: Option<io::Error>) -> io::Result<()> {
    let mut first = refused;
    // Its own stack: a program can make folders deeper than a thread's.
    let mut levels = vec![level];
    while let Some(level) = levels.last_mut() {
        if until.is_some_and(|until| Instant::now() >= until) {
            return Err(first.unwrap_or_else(|| io::ErrorKind::TimedOut.into()));
        }
        let failed = match level.names.next() {
            Some(name) => match take(&level.dir, &name, false) {
                Ok(Some((below, refused))) => {
                    levels.push(below);
                    refused
                }
                Ok(None) => None,
                Err(error) => Some(error),
            },
            None => levels.pop().filter(|level| level.goes).and_then(|level| delete(&level.dir).err()),
        };
        if let Some(error) = failed.filter(|error| error.kind() != io::ErrorKind::NotFound) {
            if until.is_none() {
                return Err(error);
            }
            first.get_or_insert(error);
        }
    }
    first.map_or(Ok(()), Err)
}

/// A folder to remove in as many tries as it takes. The folder it is in is found once and held, so every try is made in that one,
/// whatever its path leads to by then.
pub struct Removal {
    parent: File,
    name: Vec<u16>,
}
impl Removal {
    /// Links above `path` are followed. The folder itself need not be there.
    pub fn open(path: &Path) -> io::Result<Self> {
        let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else { return Err(io::ErrorKind::InvalidInput.into()) };
        let parent = File::options()
            .access_mode(FILE_TRAVERSE | FILE_READ_ATTRIBUTES)
            .share_mode(ANYONE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .open(parent)?;
        Ok(Self { parent, name: OsStr::encode_wide(name).collect() })
    }

    /// Removes all that will go within `limit`, a link in the folder's place itself. Gives the first refusal, and `NotFound` when
    /// nothing is there.
    pub fn attempt(&self, limit: Duration) -> io::Result<()> {
        match take(&self.parent, &self.name, true)? {
            Some((level, refused)) => clear(level, Some(Instant::now() + limit), refused),
            None => Ok(()),
        }
    }
}

/// Empties a folder that keeps its place, and stops at the first thing that will not go. A link, or a file, is refused.
pub fn empty(path: &Path) -> io::Result<()> {
    let dir = File::options()
        .access_mode(FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    if kind(&dir)? != Kind::Folder {
        return Err(io::ErrorKind::NotADirectory.into());
    }
    clear(Level::new(dir, false)?, None, None)
}
