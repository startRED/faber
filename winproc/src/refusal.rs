//! Why Faber will not open over its own folders, and which one it is, carried by an ordinary `io::Error`: the start says it
//! to the person (`src-tauri/src/refusal.rs`). Every other reader sees the same "permission denied" as before.

use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
    /// A link stands where a real folder or file is needed.
    Link,
    /// A folder nothing recorded stands in the place Faber needs.
    Leftover,
    /// The recorded folder is gone.
    Missing,
    /// The folders are not the recorded ones: a copy, a backup put back, another computer's.
    Copied,
    /// The record itself cannot be read.
    Damaged,
}

impl Why {
    /// The name of the reason in the log and in `ui/locales/startup-refusal.json`.
    pub fn key(self) -> &'static str {
        match self {
            Self::Link => "link",
            Self::Leftover => "leftover",
            Self::Missing => "missing",
            Self::Copied => "copied",
            Self::Damaged => "damaged",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub why: Why,
    pub path: PathBuf,
}

impl Refusal {
    /// `path` is kept as a person writes it, without Windows' `\\?\` start.
    pub fn error(why: Why, path: &Path) -> io::Error {
        let plain = path.to_str().and_then(|path| path.strip_prefix(r"\\?\")).map_or(path, Path::new);
        io::Error::new(io::ErrorKind::PermissionDenied, Self { why, path: plain.into() })
    }

    /// The refusal `error` carries, if it is one.
    pub fn of(error: &io::Error) -> Option<&Self> {
        error.get_ref()?.downcast_ref()
    }
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.why.key(), self.path.display())
    }
}

impl std::error::Error for Refusal {}
