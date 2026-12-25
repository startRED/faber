//! A single validated handle traversal shared by changes and rewind.
pub use crate::rewind::platform::{open_catalog_file, open_plain_file};

use std::io;
use std::path::Path;

/// A path as Windows reads it. A zero byte would cut it short and name something else.
#[cfg(windows)]
pub(crate) fn wide(path: &Path) -> io::Result<Vec<u16>> {
    use std::os::windows::ffi::OsStrExt;
    let mut name: Vec<u16> = path.as_os_str().encode_wide().collect();
    if name.contains(&0) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "a zero byte in a path"));
    }
    name.push(0);
    Ok(name)
}

/// `path` in the form with no 260 character limit, whether or not long paths are on in Windows. It is made absolute
/// first, because that form is taken exactly as written.
#[cfg(windows)]
fn long(path: &Path) -> io::Result<Vec<u16>> {
    let name = wide(&std::path::absolute(path)?)?;
    let prefixed = |prefix: &str, rest: &[u16]| prefix.encode_utf16().chain(rest.iter().copied()).collect();
    Ok(match name.iter().map(|&c| u8::try_from(c).unwrap_or(0)).take(4).collect::<Vec<_>>().as_slice() {
        [b'\\', b'\\', b'?' | b'.', b'\\'] => name,
        [b'\\', b'\\', ..] => prefixed(r"\\?\UNC\", &name[2..]),
        _ => prefixed(r"\\?\", &name),
    })
}

/// Moves `from` to `to` only while nothing is at `to`: an existing file or folder there, even an empty one, is never
/// replaced (`AlreadyExists`). Where the system cannot promise that, it moves nothing (`Unsupported`).
pub fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        let (from, to) = (long(from)?, long(to)?);
        // No MOVEFILE_REPLACE_EXISTING: the move fails when the destination exists.
        // SAFETY: both strings are NUL-terminated and outlive the call.
        let moved = unsafe { windows_sys::Win32::Storage::FileSystem::MoveFileExW(from.as_ptr(), to.as_ptr(), 0) };
        if moved == 0 {
            let error = io::Error::last_os_error();
            // ERROR_ALREADY_EXISTS and ERROR_FILE_EXISTS.
            return Err(if matches!(error.raw_os_error(), Some(183 | 80)) { io::ErrorKind::AlreadyExists.into() } else { error });
        }
        Ok(())
    }
    #[cfg(any(target_vendor = "apple", target_os = "linux", target_os = "android"))]
    {
        rustix::fs::renameat_with(rustix::fs::CWD, from, rustix::fs::CWD, to, rustix::fs::RenameFlags::NOREPLACE)?;
        Ok(())
    }
    #[cfg(not(any(windows, target_vendor = "apple", target_os = "linux", target_os = "android")))]
    {
        let _ = (from, to);
        Err(io::ErrorKind::Unsupported.into())
    }
}

/// Whether an open file has no second name (hard link). One that cannot be asked counts as having one.
pub fn single_name(file: &std::fs::File) -> bool {
    #[cfg(windows)]
    return crate::rewind::platform::single_link(file).unwrap_or(false);
    #[cfg(not(windows))]
    file.metadata().is_ok_and(|meta| std::os::unix::fs::MetadataExt::nlink(&meta) == 1)
}

/// Whether the regular file at `path` has no second name, read without opening its content, following a link in its place or
/// keeping anyone from writing or replacing it.
pub fn unlinked(path: &Path) -> io::Result<bool> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // No access beyond the file's own data sheet, every sharing, and a link opened as itself.
        let file = std::fs::OpenOptions::new().access_mode(0x80).share_mode(7).custom_flags(0x0020_0000).open(path)?;
        Ok(file.metadata()?.is_file() && single_name(&file))
    }
    #[cfg(not(windows))]
    {
        let meta = std::fs::symlink_metadata(path)?;
        Ok(meta.is_file() && std::os::unix::fs::MetadataExt::nlink(&meta) == 1)
    }
}

/// Opens a regular file to read, never following a link and never waiting on a pipe or a device that took its place.
pub fn open_regular(path: &Path) -> io::Result<std::fs::File> {
    #[cfg(unix)]
    let file = {
        use rustix::fs::{Mode, OFlags};
        let flags = OFlags::RDONLY | OFlags::NONBLOCK | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        std::fs::File::from(rustix::fs::open(path, flags, Mode::empty())?)
    };
    #[cfg(not(unix))]
    let file = {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_FLAG_OPEN_REPARSE_POINT: a link is opened as itself, and then refused below.
        std::fs::OpenOptions::new().read(true).custom_flags(0x0020_0000).open(path)?
    };
    let meta = file.metadata()?;
    #[cfg(windows)]
    let reparse = std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0;
    #[cfg(not(windows))]
    let reparse = false;
    if !meta.is_file() || reparse {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(file)
}

/// Makes the new file `dest`, never over anything already there, and shares `input`'s contents with it on the drive where
/// the file system can (copy-on-write: APFS on macOS, ReFS and Dev Drive on Windows, btrfs and XFS on Linux), so the new
/// file takes no room until one side changes. Returns the new file, open for writing, and whether it already holds the
/// contents; when it does not, it is empty and the caller copies the bytes. `input` is read from its start either way and
/// its position is not moved.
pub fn create_cloned(input: &std::fs::File, dest: &Path) -> io::Result<(std::fs::File, bool)> {
    #[cfg(target_os = "macos")]
    if clone_macos(input, dest).is_ok() {
        use rustix::fs::{Mode, OFlags};
        // The clone was made just now by this call; it is opened as itself, never through a link put in its place.
        let flags = OFlags::WRONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        return Ok((std::fs::File::from(rustix::fs::open(dest, flags, Mode::empty())?), true));
    }
    let output = std::fs::OpenOptions::new().write(true).create_new(true).open(dest)?;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    let cloned = rustix::fs::ioctl_ficlone(&output, input).is_ok();
    #[cfg(windows)]
    let cloned = clone_windows(input, &output).is_ok();
    #[cfg(not(any(target_os = "linux", target_os = "android", windows)))]
    let cloned = {
        let _ = input;
        false
    };
    Ok((output, cloned))
}

#[cfg(target_os = "macos")]
fn clone_macos(input: &std::fs::File, dest: &Path) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    use std::os::unix::ffi::OsStrExt;
    // <sys/clonefile.h>: never follow a link at `dest`, and the clone belongs to the person running Faber.
    const CLONE_NOFOLLOW: u32 = 0x0001;
    const CLONE_NOOWNERCOPY: u32 = 0x0002;
    let dest = std::ffi::CString::new(dest.as_os_str().as_bytes()).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
    // SAFETY: the descriptor is open for the call and the path is NUL-terminated; the call fails when `dest` exists.
    let made = unsafe { libc::fclonefileat(input.as_raw_fd(), libc::AT_FDCWD, dest.as_ptr(), CLONE_NOFOLLOW | CLONE_NOOWNERCOPY) };
    if made == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
}

/// Block cloning (`FSCTL_DUPLICATE_EXTENTS_TO_FILE`): only ReFS, Dev Drive among them, has it; NTFS refuses the first
/// call and nothing was shared. On any failure `output` is emptied again, so the caller's copy starts from nothing.
#[cfg(windows)]
fn clone_windows(input: &std::fs::File, output: &std::fs::File) -> io::Result<()> {
    use std::os::windows::fs::MetadataExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_SPARSE_FILE;
    use windows_sys::Win32::System::IO::DeviceIoControl;
    use windows_sys::Win32::System::Ioctl::{
        DUPLICATE_EXTENTS_DATA, FSCTL_DUPLICATE_EXTENTS_TO_FILE, FSCTL_GET_INTEGRITY_INFORMATION, FSCTL_GET_INTEGRITY_INFORMATION_BUFFER,
        FSCTL_SET_INTEGRITY_INFORMATION, FSCTL_SET_INTEGRITY_INFORMATION_BUFFER, FSCTL_SET_SPARSE,
    };
    /// One call shares at most this much; a power of two, so it stays a whole number of clusters.
    const CHUNK: u64 = 1 << 30;
    fn control<I, O>(file: &std::fs::File, code: u32, input: Option<&I>, output: Option<&mut O>) -> io::Result<()> {
        let mut returned = 0u32;
        let (in_ptr, in_len) = input.map_or((std::ptr::null(), 0), |i| ((i as *const I).cast(), size_of::<I>() as u32));
        let (out_ptr, out_len) = output.map_or((std::ptr::null_mut(), 0), |o| ((o as *mut O).cast(), size_of::<O>() as u32));
        // SAFETY: the handle is open for the call, and each buffer is a live value of the size given (or null with zero).
        let done =
            unsafe { DeviceIoControl(file.as_raw_handle(), code, in_ptr, in_len, out_ptr, out_len, &mut returned, std::ptr::null_mut()) };
        if done == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
    }
    let meta = input.metadata()?;
    let len = meta.len();
    if len == 0 {
        return Ok(());
    }
    let mut integrity = FSCTL_GET_INTEGRITY_INFORMATION_BUFFER::default();
    // Only ReFS answers this; its cluster size is what every shared range is measured in.
    control::<(), _>(input, FSCTL_GET_INTEGRITY_INFORMATION, None, Some(&mut integrity))?;
    let cluster = u64::from(integrity.ClusterSizeInBytes);
    if cluster == 0 || !cluster.is_power_of_two() || cluster > CHUNK {
        return Err(io::ErrorKind::Unsupported.into());
    }
    let shared = (|| {
        // Both files must agree on sparseness and integrity streams, or ReFS refuses to share their blocks.
        if meta.file_attributes() & FILE_ATTRIBUTE_SPARSE_FILE != 0 {
            control::<(), ()>(output, FSCTL_SET_SPARSE, None, None)?;
        }
        if integrity.ChecksumAlgorithm != 0 {
            let set = FSCTL_SET_INTEGRITY_INFORMATION_BUFFER {
                ChecksumAlgorithm: integrity.ChecksumAlgorithm,
                Reserved: 0,
                Flags: integrity.Flags,
            };
            control::<_, ()>(output, FSCTL_SET_INTEGRITY_INFORMATION, Some(&set), None)?;
        }
        let (extend, ranges) = clone_ranges(len, cluster, CHUNK);
        // Every range ends on a cluster boundary and never past the end of the file: the file is made that long first,
        // then cut back to the source's length.
        output.set_len(extend)?;
        for (offset, count) in ranges {
            let range = DUPLICATE_EXTENTS_DATA {
                FileHandle: input.as_raw_handle(),
                SourceFileOffset: offset as i64,
                TargetFileOffset: offset as i64,
                ByteCount: count as i64,
            };
            control::<_, ()>(output, FSCTL_DUPLICATE_EXTENTS_TO_FILE, Some(&range), None)?;
        }
        output.set_len(len)
    })();
    if shared.is_err() {
        output.set_len(0)?;
    }
    shared
}

/// The ranges block cloning shares for a file of `len` bytes on a drive of `cluster`-byte clusters, at most `chunk` each,
/// and how long the new file must be made first: ReFS takes only ranges that start and end on a cluster boundary and
/// never reach past the end of the file, so the last cluster is shared whole and the file is cut back afterwards.
#[cfg_attr(not(windows), allow(dead_code))]
fn clone_ranges(len: u64, cluster: u64, chunk: u64) -> (u64, Vec<(u64, u64)>) {
    let end = len.div_ceil(cluster) * cluster;
    let mut ranges = vec![];
    let mut offset = 0;
    while offset < end {
        let count = chunk.min(end - offset);
        ranges.push((offset, count));
        offset += count;
    }
    (end, ranges)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn a_cloned_file_holds_the_same_bytes_and_never_replaces_one_already_there() {
        use std::io::{Read, Write};
        let folder = tempfile::tempdir().unwrap();
        let (from, to) = (folder.path().join("from.rlib"), folder.path().join("to.rlib"));
        let bytes: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(&from, &bytes).unwrap();
        let mut input = open_regular(&from).unwrap();
        let (mut output, cloned) = create_cloned(&input, &to).unwrap();
        if !cloned {
            assert_eq!(output.metadata().unwrap().len(), 0, "a file that was not cloned starts empty");
            std::io::copy(&mut input, &mut output).unwrap();
        }
        output.flush().unwrap();
        drop(output);
        let mut read = vec![];
        std::fs::File::open(&to).unwrap().read_to_end(&mut read).unwrap();
        assert!(read == bytes, "the new file holds the same bytes (cloned: {cloned})");
        // APFS shares blocks wherever macOS runs; the other systems depend on the drive the test runs on.
        if cfg!(target_os = "macos") {
            assert!(cloned, "APFS clones");
        }
        std::fs::write(&to, b"already here").unwrap();
        assert!(create_cloned(&open_regular(&from).unwrap(), &to).is_err(), "an existing file is never replaced");
        assert_eq!(std::fs::read(&to).unwrap(), b"already here");
        let empty = folder.path().join("empty");
        std::fs::write(&empty, b"").unwrap();
        let (output, _) = create_cloned(&open_regular(&empty).unwrap(), &folder.path().join("empty-copy")).unwrap();
        assert_eq!(output.metadata().unwrap().len(), 0);
    }

    #[test]
    fn every_shared_range_is_whole_clusters_inside_the_file_made_for_it() {
        // A 1-byte file on 4 KB clusters: one whole cluster, inside a file first made 4 KB long.
        assert_eq!(clone_ranges(1, 4096, 1 << 30), (4096, vec![(0, 4096)]));
        assert_eq!(clone_ranges(8192, 4096, 1 << 30), (8192, vec![(0, 8192)]));
        for (len, cluster, chunk) in [(1, 4096, 8192), (12_289, 4096, 8192), (65_536, 65_536, 1 << 30), (3 << 30, 4096, 1 << 30)] {
            let (extend, ranges) = clone_ranges(len, cluster, chunk);
            assert!(extend >= len && extend % cluster == 0 && extend - len < cluster);
            assert_eq!(ranges.first().map(|r| r.0), Some(0));
            assert_eq!(ranges.iter().map(|r| r.1).sum::<u64>(), extend, "the ranges cover the file once");
            assert!(ranges.windows(2).all(|w| w[0].0 + w[0].1 == w[1].0));
            assert!(ranges.iter().all(|&(at, n)| at % cluster == 0 && n % cluster == 0 && n <= chunk && at + n <= extend));
        }
    }

    #[test]
    fn a_new_name_is_never_given_over_something_already_there() {
        let folder = tempfile::tempdir().unwrap();
        let (from, to) = (folder.path().join("staged"), folder.path().join("target"));
        std::fs::create_dir(&from).unwrap();
        std::fs::write(from.join("kept"), b"staged").unwrap();
        std::fs::create_dir(&to).unwrap();
        assert_eq!(rename_new(&from, &to).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists, "not even an empty folder");
        assert!(from.join("kept").is_file());
        std::fs::remove_dir(&to).unwrap();
        rename_new(&from, &to).unwrap();
        assert!(to.join("kept").is_file() && !from.exists());
    }

    #[test]
    fn only_a_regular_file_opens() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("file"), b"bytes").unwrap();
        assert!(open_regular(&folder.path().join("file")).is_ok());
        assert!(open_regular(folder.path()).is_err(), "a folder");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(folder.path().join("file"), folder.path().join("link")).unwrap();
            assert!(open_regular(&folder.path().join("link")).is_err(), "a link");
        }
        #[cfg(target_os = "linux")]
        {
            rustix::fs::mknodat(
                rustix::fs::CWD,
                folder.path().join("pipe"),
                rustix::fs::FileType::Fifo,
                rustix::fs::Mode::RUSR | rustix::fs::Mode::WUSR,
                0,
            )
            .unwrap();
            assert!(open_regular(&folder.path().join("pipe")).is_err(), "a pipe, without waiting for a writer");
        }
    }

    #[test]
    fn catalog_read_accepts_snapshot_hardlinks_without_weakening_strict_reads() {
        use std::io::Read;
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("source"), b"catalog bytes").unwrap();
        std::fs::hard_link(folder.path().join("source"), folder.path().join("snapshot")).unwrap();
        assert!(open_plain_file(folder.path(), Path::new("source")).is_err());
        let mut read = crate::open_catalog_file(folder.path(), Path::new("snapshot")).unwrap();
        let mut text = String::new();
        read.read_to_string(&mut text).unwrap();
        assert_eq!(text, "catalog bytes");
        assert!(crate::open_catalog_file(folder.path(), Path::new("../source")).is_err());
        assert!(crate::open_catalog_file(folder.path(), Path::new("")).is_err());
        std::fs::create_dir(folder.path().join("directory")).unwrap();
        assert!(crate::open_catalog_file(folder.path(), Path::new("directory")).is_err());
    }

    #[test]
    fn changes_open_rejects_parent_traversal_and_directories() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::create_dir(folder.path().join("notes")).unwrap();
        assert!(open_plain_file(folder.path(), Path::new("../outside.txt")).is_err());
        assert!(open_plain_file(folder.path(), Path::new("notes")).is_err());
        assert!(open_plain_file(folder.path(), Path::new("")).is_err());
    }
}
