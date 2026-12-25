//! The signed-in user's own PATH in the registry: the value `Path` of a key under `HKEY_CURRENT_USER`, read and written with its
//! kind, by the rules of `default_register_path` in `engine-store/src/install.rs`. Whatever cannot be read whole is an error, so
//! nobody takes it for an empty PATH and writes over it. As there, nothing is told to other programs after a write. And whether a
//! value of that registry is there at all.

use std::io;
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, WIN32_ERROR};
use windows_sys::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_EXPAND_SZ, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey, RegCreateKeyExW,
    RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
};
use windows_sys::w;

/// `expand` is the kind whose `%USERPROFILE%` and the like are read when it is used (`REG_EXPAND_SZ`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserPath {
    pub text: String,
    pub expand: bool,
}

struct Key(HKEY);

impl Drop for Key {
    fn drop(&mut self) {
        // SAFETY: the key was opened by `open` or `create` and is closed once, here.
        unsafe { RegCloseKey(self.0) };
    }
}

fn done(code: WIN32_ERROR) -> io::Result<()> {
    if code == 0 { Ok(()) } else { Err(io::Error::from_raw_os_error(code as i32)) }
}

/// The key's path as Windows takes it. An empty one would be the whole of the user's registry.
fn wide(key: &str) -> io::Result<Vec<u16>> {
    if key.trim_matches('\\').is_empty() || key.contains('\0') {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(key.encode_utf16().chain([0]).collect())
}

fn invalid(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what)
}

/// Whether `key` of this user holds a value named `value`, whatever is in it. Only a key or a value that is not there is a no.
pub fn has_user_value(key: &str, value: &str) -> io::Result<bool> {
    let (name, value) = (wide(key)?, wide(value)?);
    let mut handle: HKEY = std::ptr::null_mut();
    // SAFETY: the name ends in a zero and outlives the call, which writes the one handle.
    let opened = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, name.as_ptr(), 0, KEY_QUERY_VALUE, &mut handle) };
    if opened == ERROR_FILE_NOT_FOUND {
        return Ok(false);
    }
    done(opened)?;
    let key = Key(handle);
    let none = std::ptr::null_mut();
    // SAFETY: the name ends in a zero and outlives the call; with no buffer Windows writes nothing.
    match unsafe { RegQueryValueExW(key.0, value.as_ptr(), std::ptr::null(), none, none.cast(), none) } {
        ERROR_FILE_NOT_FOUND => Ok(false),
        code => done(code).map(|()| true),
    }
}

/// The value `Path` of `key`; None only when there is no such value.
pub fn read_user_path(key: &str) -> io::Result<Option<UserPath>> {
    let name = wide(key)?;
    let mut handle: HKEY = std::ptr::null_mut();
    // SAFETY: the name ends in a zero and outlives the call, which writes the one handle.
    let opened = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, name.as_ptr(), 0, KEY_QUERY_VALUE, &mut handle) };
    if opened == ERROR_FILE_NOT_FOUND {
        return Ok(None);
    }
    done(opened)?;
    value_of(&Key(handle))
}

fn value_of(key: &Key) -> io::Result<Option<UserPath>> {
    let mut bytes = vec![0u8; 4096];
    let kind = loop {
        let (mut kind, mut size) = (0, bytes.len() as u32);
        // SAFETY: the buffer and its size in bytes go together; Windows writes at most that many and says how many there are.
        match unsafe { RegQueryValueExW(key.0, w!("Path"), std::ptr::null(), &mut kind, bytes.as_mut_ptr(), &mut size) } {
            ERROR_FILE_NOT_FOUND => return Ok(None),
            // It may have grown again by the next look.
            ERROR_MORE_DATA => bytes.resize((size as usize).max(bytes.len() * 2), 0),
            code => {
                done(code)?;
                bytes.truncate(size as usize);
                break kind;
            }
        }
    };
    if kind != REG_SZ && kind != REG_EXPAND_SZ {
        return Err(invalid("the user PATH has an unexpected registry type"));
    }
    let (units, rest) = bytes.as_chunks::<2>();
    let units: Vec<u16> = units.iter().map(|unit| u16::from_le_bytes(*unit)).collect();
    let text = String::from_utf16(&units).ok().filter(|_| rest.is_empty()).ok_or_else(|| invalid("the user PATH is not valid text"))?;
    Ok(Some(UserPath { text: text.trim_end_matches('\0').to_string(), expand: kind == REG_EXPAND_SZ }))
}

/// Writes the value `Path` of `key`, which is made when it is not there, only while it is still `seen` (None: no value). False
/// when another program changed it: nothing is written then. The registry has no compare-and-write, so the look and the write are
/// neighbours here, with all the work done before them.
pub fn change_user_path(key: &str, seen: Option<&UserPath>, value: &UserPath) -> io::Result<bool> {
    let name = wide(key)?;
    let bytes: Vec<u8> = value.text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
    let size = u32::try_from(bytes.len()).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
    let mut handle: HKEY = std::ptr::null_mut();
    // SAFETY: the name ends in a zero and outlives the call, which writes the one handle.
    done(unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            name.as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_QUERY_VALUE | KEY_SET_VALUE,
            std::ptr::null(),
            &mut handle,
            std::ptr::null_mut(),
        )
    })?;
    let key = Key(handle);
    let kind = if value.expand { REG_EXPAND_SZ } else { REG_SZ };
    if value_of(&key)?.as_ref() != seen {
        return Ok(false);
    }
    // SAFETY: the bytes and their count go together and outlive the call.
    done(unsafe { RegSetValueExW(key.0, w!("Path"), 0, kind, bytes.as_ptr(), size) })?;
    Ok(true)
}
