//! A clip on disk: the 16 kHz mono 16-bit samples the screen captured, in a WAV the speech model reads, written where only
//! the person's own account can read it, and gone the moment the answer is back (or the piece failed, or Faber starts again).

use std::io;
use std::path::{Path, PathBuf};

/// The sample rate the screen captures at and the model expects.
pub const RATE: u32 = 16_000;
/// Bytes of audio per second: 16 kHz, mono, 16 bit.
pub const BYTES_PER_SECOND: usize = 32_000;

/// The 44-byte header of a PCM WAV holding `bytes` of audio.
pub fn header(bytes: usize) -> [u8; 44] {
    let mut out = [0u8; 44];
    out[0..4].copy_from_slice(b"RIFF");
    out[4..8].copy_from_slice(&(36 + bytes as u32).to_le_bytes());
    out[8..16].copy_from_slice(b"WAVEfmt ");
    out[16..20].copy_from_slice(&16u32.to_le_bytes());
    out[20..22].copy_from_slice(&1u16.to_le_bytes());
    out[22..24].copy_from_slice(&1u16.to_le_bytes());
    out[24..28].copy_from_slice(&RATE.to_le_bytes());
    out[28..32].copy_from_slice(&(BYTES_PER_SECOND as u32).to_le_bytes());
    out[32..34].copy_from_slice(&2u16.to_le_bytes());
    out[34..36].copy_from_slice(&16u16.to_le_bytes());
    out[36..40].copy_from_slice(b"data");
    out[40..44].copy_from_slice(&(bytes as u32).to_le_bytes());
    out
}

/// A clip that deletes its file when it is dropped, however the piece ended.
pub struct Clip {
    path: PathBuf,
}

impl Clip {
    /// Writes `pcm` as a new file in `folder` (never over another): readable by this user only.
    pub fn write(folder: &Path, pcm: &[u8]) -> io::Result<Clip> {
        std::fs::create_dir_all(folder)?;
        let path = folder.join(format!("{}.wav", uuid::Uuid::new_v4().simple()));
        let mut bytes = Vec::with_capacity(44 + pcm.len());
        bytes.extend_from_slice(&header(pcm.len()));
        bytes.extend_from_slice(pcm);
        private_file(&path, &bytes)?;
        Ok(Clip { path })
    }

    /// The file's name inside its folder: all the worker is given.
    pub fn name(&self) -> String {
        self.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for Clip {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

#[cfg(windows)]
fn private_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    faber_winproc::write_user_only(path, bytes)
}

#[cfg(not(windows))]
fn private_file(path: &Path, bytes: &[u8]) -> io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path)?.write_all(bytes)
}

/// Removes every clip a stopped Faber left behind: only plain `.wav` files of this folder.
pub fn sweep(folder: &Path) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().is_some_and(|e| e == "wav") && entry.file_type().is_ok_and(|t| t.is_file()) {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_header_describes_16_khz_mono_16_bit_and_the_length_of_the_samples() {
        let h = header(64_000);
        assert_eq!(&h[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(h[4..8].try_into().unwrap()), 36 + 64_000);
        assert_eq!(u32::from_le_bytes(h[24..28].try_into().unwrap()), 16_000);
        assert_eq!(u16::from_le_bytes(h[22..24].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(h[34..36].try_into().unwrap()), 16);
        assert_eq!(u32::from_le_bytes(h[40..44].try_into().unwrap()), 64_000);
    }

    #[test]
    fn a_clip_is_written_once_and_removed_when_it_is_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let clip = Clip::write(dir.path(), &[1, 0, 2, 0]).unwrap();
        let path = clip.path().to_owned();
        assert_eq!(std::fs::read(&path).unwrap().len(), 44 + 4);
        assert_eq!(path.file_name().unwrap().to_string_lossy(), clip.name());
        drop(clip);
        assert!(!path.exists());
    }

    #[test]
    fn sweep_removes_leftover_clips_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.wav"), b"x").unwrap();
        std::fs::write(dir.path().join("keep.txt"), b"x").unwrap();
        std::fs::create_dir(dir.path().join("sub.wav")).unwrap();
        sweep(dir.path());
        assert!(!dir.path().join("a.wav").exists());
        assert!(dir.path().join("keep.txt").exists());
        assert!(dir.path().join("sub.wav").exists(), "a folder is never removed");
    }
}
