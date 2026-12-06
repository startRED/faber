//! The speech models dictation can use, pinned like the catalog's assets (R33): the file names, sizes and SHA-256 digests below
//! were taken from the downloaded files at the pinned revision, and a file that differs is never used. `tiny` ships inside the
//! speech kit (its own pinned weights); `base`, `small` and `medium` are downloaded here, only after the person agrees and only from the
//! model's own repository (an official host of `faber_engine::install`).

use sha2::{Digest, Sha256};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

pub struct File {
    pub name: &'static str,
    pub sha256: &'static str,
    pub size: u64,
}

pub struct Model {
    pub id: &'static str,
    /// 0 is the weakest. Faber never picks above what the PC recommends, unless the person fixed a model.
    pub rank: u8,
    /// The commit of `Systran/faster-whisper-<id>` the files come from. Empty for the model the kit ships.
    pub revision: &'static str,
    pub files: &'static [File],
}

const BASE: &[File] = &[
    File { name: "config.json", sha256: "56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a", size: 2309 },
    File { name: "model.bin", sha256: "d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9", size: 145217532 },
    File { name: "tokenizer.json", sha256: "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab", size: 2203239 },
    File { name: "vocabulary.txt", sha256: "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913", size: 459861 },
];
const MEDIUM: &[File] = &[
    File { name: "config.json", sha256: "3622a2ddc41ec0e0fd4e68c13c6830f03b90c38d89aaad184de02c8c642cf807", size: 2257 },
    File { name: "model.bin", sha256: "9b45e1009dcc4ab601eff815b61d80e60ce3fd8c74c1a14f4a282258286b51ae", size: 1527906378 },
    File { name: "tokenizer.json", sha256: "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab", size: 2203239 },
    File { name: "vocabulary.txt", sha256: "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913", size: 459861 },
];
const SMALL: &[File] = &[
    File { name: "config.json", sha256: "b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828", size: 2370 },
    File { name: "model.bin", sha256: "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671", size: 483546902 },
    File { name: "tokenizer.json", sha256: "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab", size: 2203239 },
    File { name: "vocabulary.txt", sha256: "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913", size: 459861 },
];

pub const MODELS: &[Model] = &[
    Model { id: "tiny", rank: 0, revision: "", files: &[] },
    Model { id: "base", rank: 1, revision: "ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66", files: BASE },
    Model { id: "small", rank: 2, revision: "536b0662742c02347bc0e980a01041f333bce120", files: SMALL },
    Model { id: "medium", rank: 3, revision: "08e178d48790749d25932bbc082711ddcfdfbc4f", files: MEDIUM },
];

pub fn find(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}

impl Model {
    /// Bytes to download: nothing for the model the kit ships.
    pub fn download_size(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum()
    }

    pub fn url(&self, file: &File) -> String {
        format!("https://huggingface.co/Systran/faster-whisper-{}/resolve/{}/{}", self.id, self.revision, file.name)
    }

    /// Where its files live, under Faber's data folder.
    pub fn dir(&self, data: &Path) -> PathBuf {
        data.join("dictation").join("models").join(self.id)
    }
}

/// The model Faber recommends for a PC and a language: the biggest whose measured peak (about 0.35 GB for `base`, 0.75 GB for
/// `small`) fits in what is free with room to spare, and whose speed suits the cores (`small` takes about 3.5 s for 10 s of
/// speech on this PC's CPU). Portuguese and every other language but English never start below `small`: on technical Portuguese
/// `base` got 58% of the words wrong, `small` 41% (31% with hints). `medium` (17% with hints) takes about 11 s for 10 s of speech
/// and 1.8 GB at peak, so it is never picked for the person, only on request.
pub fn recommended(cores: usize, free_mb: u64, language: &str) -> &'static str {
    if cores >= 4 && free_mb >= 3_000 {
        "small"
    } else if cores >= 2 && free_mb >= 1_500 {
        if language == "en" { "base" } else { "small" }
    } else {
        "tiny"
    }
}

/// Whether a model is below what the language needs: the person is told once that a bigger one helps.
pub fn below_floor(model: &Model, language: &str) -> bool {
    language != "en" && model.rank < 2
}

/// The model to load: the person's own pick when it is on this PC, else the best installed one at or under the recommendation,
/// else the weakest installed one. For a language other than English an installed `small` stays the floor even on a PC below
/// the recommendation, because a weaker one is wrong too often to be useful. None when nothing is installed.
pub fn choose(preferred: Option<&str>, installed: &[&str], cores: usize, free_mb: u64, language: &str) -> Option<&'static Model> {
    let has = |m: &&Model| installed.contains(&m.id);
    if let Some(model) = preferred.and_then(find).filter(has) {
        return Some(model);
    }
    let ceiling = find(recommended(cores, free_mb, language)).map_or(0, |m| m.rank);
    let ceiling = if language == "en" || cores < 2 { ceiling } else { ceiling.max(2) };
    MODELS
        .iter()
        .filter(has)
        .filter(|m| m.rank <= ceiling)
        .max_by_key(|m| m.rank)
        .or_else(|| MODELS.iter().filter(has).min_by_key(|m| m.rank))
}

const STAMP: &str = ".verified";

/// Each file's name, pinned digest and modification time, one line each: what the stamp must still say.
fn fingerprint(dir: &Path, model: &Model) -> io::Result<String> {
    let mut out = String::new();
    for file in model.files {
        let meta = std::fs::symlink_metadata(dir.join(file.name))?;
        if !meta.is_file() || meta.len() != file.size {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let modified = meta.modified()?.duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
        out.push_str(&format!("{} {} {modified}\n", file.name, file.sha256));
    }
    Ok(out)
}

fn hash_file(path: &Path) -> io::Result<String> {
    let mut input = std::fs::File::open(path)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    loop {
        let n = input.read(&mut buffer)?;
        if n == 0 {
            return Ok(crate::hex(&hash.finalize()));
        }
        hash.update(&buffer[..n]);
    }
}

/// Whether the model's files are all here and are the pinned ones. A stamp written at install (size and modification time of
/// each file) makes the check cheap; without it, or when a file changed, every file is hashed again.
pub fn installed(data: &Path, model: &Model) -> bool {
    if model.files.is_empty() {
        return false;
    }
    let dir = model.dir(data);
    let Ok(now) = fingerprint(&dir, model) else { return false };
    if std::fs::read_to_string(dir.join(STAMP)).is_ok_and(|stamp| stamp == now) {
        return true;
    }
    let genuine = model.files.iter().all(|f| hash_file(&dir.join(f.name)).is_ok_and(|h| h == f.sha256));
    if genuine {
        let _ = std::fs::write(dir.join(STAMP), now);
    }
    genuine
}

/// Removes a downloaded model. The model the kit ships stays with the kit.
pub fn remove(data: &Path, model: &Model) -> io::Result<()> {
    if model.files.is_empty() {
        return Ok(());
    }
    match std::fs::remove_dir_all(model.dir(data)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// A writer that refuses to pass the size the pin names.
struct Limited {
    inner: std::fs::File,
    left: u64,
}

impl Write for Limited {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if buf.len() as u64 > self.left {
            return Err(io::Error::other("the file is larger than its pin"));
        }
        let n = self.inner.write(buf)?;
        self.left -= n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

/// Removes the staging folders a crash left behind (up to 1.5 GB each): the ones not touched for `older_than`. A download in
/// progress keeps its folder newer than that, so two installs never delete each other's.
pub fn sweep_staging(data: &Path, older_than: std::time::Duration) {
    let Ok(entries) = std::fs::read_dir(data.join("dictation").join("models")) else { return };
    for entry in entries.flatten() {
        let old = entry.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age >= older_than);
        if old && entry.file_name().to_string_lossy().starts_with(".staging-") && entry.file_type().is_ok_and(|t| t.is_dir()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Downloads every file into a staging folder, checks each against its pin, and only then puts the folder in place. A failure
/// at any step leaves no model and no stray file. `source` replaces the host with a loopback origin (tests).
pub async fn install(data: &Path, model: &Model, source: Option<&str>) -> Result<(), String> {
    if model.files.is_empty() {
        return Ok(());
    }
    let failed = || "error.dictation.download".to_string();
    let origin = source.map(|url| crate::install::loopback_origin(url).ok_or("error.tools.host")).transpose()?;
    let parent = data.join("dictation").join("models");
    std::fs::create_dir_all(&parent).map_err(|_| failed())?;
    sweep_staging(data, std::time::Duration::from_secs(24 * 3600));
    let staging = parent.join(format!(".staging-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir(&staging).map_err(|_| failed())?;
    let target = model.dir(data);
    let finished = async {
        fetch(&staging, model, origin.as_deref()).await?;
        remove(data, model).map_err(|_| failed())?;
        std::fs::rename(&staging, &target).map_err(|_| failed())?;
        let stamp = fingerprint(&target, model).map_err(|_| failed())?;
        std::fs::write(target.join(STAMP), stamp).map_err(|_| failed())
    }
    .await;
    if finished.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    finished
}

async fn fetch(staging: &Path, model: &Model, origin: Option<&str>) -> Result<(), String> {
    for file in model.files {
        let path = staging.join(file.name);
        let url = match origin {
            Some(origin) => format!("{origin}/{}", file.name),
            None => model.url(file),
        };
        let limit = file.size;
        let hash = crate::install::download_with(&url, &path, origin, crate::install::IDLE_TIMEOUT, |p| {
            std::fs::File::create(p).map(|inner| Limited { inner, left: limit })
        })
        .await
        .map_err(|e| if crate::install::is_write_failure(&e) { "error.tools.space" } else { "error.dictation.download" })?;
        if hash != file.sha256 || std::fs::metadata(&path).is_ok_and(|m| m.len() != file.size) {
            return Err("error.tools.digest".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_recommendation_follows_the_cores_the_free_memory_and_the_language() {
        assert_eq!(recommended(16, 12_000, "pt"), "small");
        assert_eq!(recommended(8, 2_000, "en"), "base");
        assert_eq!(recommended(8, 2_000, "pt"), "small", "Portuguese never starts below small");
        assert_eq!(recommended(8, 2_000, "auto"), "small");
        assert_eq!(recommended(2, 8_000, "en"), "base");
        assert_eq!(recommended(1, 8_000, "pt"), "tiny");
        assert_eq!(recommended(8, 900, "pt"), "tiny");
        assert_eq!(recommended(64, 100_000, "pt"), "small", "medium is never picked for the person");
    }

    #[test]
    fn faber_loads_the_best_installed_model_that_fits_and_the_person_may_fix_one() {
        let id = |m: Option<&Model>| m.map(|m| m.id);
        let all = ["tiny", "base", "small", "medium"];
        assert_eq!(id(choose(None, &all, 16, 12_000, "en")), Some("small"));
        assert_eq!(id(choose(None, &["tiny", "base", "small"], 4, 1_600, "en")), Some("base"));
        assert_eq!(id(choose(None, &["tiny", "base", "small"], 4, 1_600, "pt")), Some("small"));
        assert_eq!(id(choose(None, &["tiny", "small"], 4, 1_600, "en")), Some("tiny"));
        assert_eq!(id(choose(None, &["tiny", "base"], 4, 1_600, "pt")), Some("base"), "nothing above base is here");
        assert_eq!(id(choose(None, &["small"], 2, 1_000, "en")), Some("small"), "a PC below the line still gets what it has");
        assert_eq!(id(choose(Some("tiny"), &["tiny", "small"], 16, 12_000, "pt")), Some("tiny"), "the person may go below");
        assert_eq!(id(choose(Some("medium"), &all, 4, 3_000, "pt")), Some("medium"));
        assert_eq!(id(choose(Some("base"), &["tiny"], 16, 12_000, "en")), Some("tiny"), "a fixed model that is not here falls back");
        assert_eq!(id(choose(Some("huge"), &["base"], 16, 12_000, "en")), Some("base"));
        assert_eq!(id(choose(None, &[], 16, 12_000, "pt")), None);
        assert!(below_floor(find("base").unwrap(), "pt") && !below_floor(find("base").unwrap(), "en"));
        assert!(!below_floor(find("small").unwrap(), "auto"));
    }

    #[test]
    fn a_crashed_download_s_staging_folder_is_swept_and_a_live_one_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let models = dir.path().join("dictation").join("models");
        for name in [".staging-dead", "small", ".staging-live"] {
            std::fs::create_dir_all(models.join(name)).unwrap();
        }
        std::fs::write(models.join(".staging-dead").join("model.bin"), b"half").unwrap();
        sweep_staging(dir.path(), std::time::Duration::from_secs(3600));
        assert!(models.join(".staging-dead").exists(), "a folder touched a moment ago may be a download in progress");
        sweep_staging(dir.path(), std::time::Duration::ZERO);
        let mut left: Vec<_> = std::fs::read_dir(&models).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["small"], "only the staging folders go, never an installed model");
    }

    #[test]
    fn every_pinned_file_is_complete_and_comes_from_the_models_own_repository() {
        for model in MODELS.iter().filter(|m| !m.files.is_empty()) {
            assert_eq!(model.revision.len(), 40);
            assert!(model.files.iter().any(|f| f.name == "model.bin"));
            for file in model.files {
                assert!(file.sha256.len() == 64 && file.sha256.bytes().all(|b| b.is_ascii_hexdigit()), "{}", file.name);
                assert!(file.size > 0);
                assert!(crate::install::validate_url(&model.url(file), &[]).is_ok(), "{}", model.url(file));
                assert!(model.url(file).contains(&format!("faster-whisper-{}/resolve/{}", model.id, model.revision)));
            }
        }
        assert_eq!(find("base").unwrap().download_size(), 2_309 + 145_217_532 + 2_203_239 + 459_861);
        assert_eq!(find("tiny").unwrap().download_size(), 0);
    }

    #[test]
    fn a_model_counts_as_installed_only_while_every_file_is_the_pinned_one() {
        let dir = tempfile::tempdir().unwrap();
        let contents: [&[u8]; 2] = [b"{}", b"weights"];
        let files: &'static [File] = Box::leak(
            contents
                .iter()
                .zip(["config.json", "model.bin"])
                .map(|(c, name)| File { name, sha256: Box::leak(crate::hex(&Sha256::digest(c)).into_boxed_str()), size: c.len() as u64 })
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        );
        let model = Model { id: "fixture", rank: 1, revision: "", files };
        assert!(!installed(dir.path(), &model), "nothing downloaded");
        std::fs::create_dir_all(model.dir(dir.path())).unwrap();
        for (file, content) in model.files.iter().zip(contents) {
            std::fs::write(model.dir(dir.path()).join(file.name), content).unwrap();
        }
        assert!(installed(dir.path(), &model));
        assert!(model.dir(dir.path()).join(STAMP).is_file(), "the stamp makes the next check cheap");
        assert!(installed(dir.path(), &model));
        let swapped = model.dir(dir.path()).join("model.bin");
        std::fs::write(&swapped, b"WEIGHTS").unwrap();
        // Windows file times move in ~16 ms ticks: a rewrite inside the same tick would keep the stamp's time, which no later
        // change on a real disk does, so the rewrite is dated a second on.
        let later = std::fs::metadata(&swapped).unwrap().modified().unwrap() + std::time::Duration::from_secs(1);
        std::fs::File::options().write(true).open(&swapped).unwrap().set_modified(later).unwrap();
        assert!(!installed(dir.path(), &model), "same size, other bytes: not the pinned file");
        std::fs::write(model.dir(dir.path()).join("model.bin"), b"short").unwrap();
        assert!(!installed(dir.path(), &model), "other size");
        remove(dir.path(), &model).unwrap();
        assert!(!model.dir(dir.path()).exists());
    }
    /// A model whose two files are `contents`, pinned by their real digests.
    fn fixture(contents: [&[u8]; 2]) -> Model {
        let files: &'static [File] = Box::leak(
            contents
                .iter()
                .zip(["config.json", "model.bin"])
                .map(|(c, name)| File { name, sha256: Box::leak(crate::hex(&Sha256::digest(c)).into_boxed_str()), size: c.len() as u64 })
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        );
        Model { id: "fixture", rank: 1, revision: "", files }
    }

    /// A loopback server that answers `GET /<name>` with the body kept for that name, and 404 for the rest.
    async fn serve(bodies: Vec<(&'static str, Vec<u8>)>) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            loop {
                let Ok((mut conn, _)) = listener.accept().await else { return };
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    match conn.read_u8().await {
                        Ok(byte) => request.push(byte),
                        Err(_) => break,
                    }
                }
                let line = String::from_utf8_lossy(&request).lines().next().unwrap_or_default().to_string();
                let path = line.split(' ').nth(1).unwrap_or_default().trim_start_matches('/').to_string();
                let reply = match bodies.iter().find(|(name, _)| *name == path) {
                    Some((_, body)) => [
                        format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).into_bytes(),
                        body.clone(),
                    ]
                    .concat(),
                    None => b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
                };
                let _ = conn.write_all(&reply).await;
            }
        });
        origin
    }

    fn leftovers(data: &Path) -> Vec<String> {
        std::fs::read_dir(data.join("dictation").join("models"))
            .map(|d| d.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect())
            .unwrap_or_default()
    }

    #[tokio::test]
    async fn a_download_is_kept_only_when_every_file_is_the_pinned_one() {
        let dir = tempfile::tempdir().unwrap();
        let model = fixture([b"{}", b"weights"]);
        let good = serve(vec![("config.json", b"{}".to_vec()), ("model.bin", b"weights".to_vec())]).await;
        install(dir.path(), &model, Some(&good)).await.unwrap();
        assert!(installed(dir.path(), &model));
        assert_eq!(leftovers(dir.path()), ["fixture"], "no staging folder is left");
        remove(dir.path(), &model).unwrap();

        // Same size, other bytes: refused, and nothing is kept.
        let tampered = serve(vec![("config.json", b"{}".to_vec()), ("model.bin", b"WEIGHTS".to_vec())]).await;
        assert_eq!(install(dir.path(), &model, Some(&tampered)).await.unwrap_err(), "error.tools.digest");
        assert!(!installed(dir.path(), &model));
        assert!(leftovers(dir.path()).is_empty(), "{:?}", leftovers(dir.path()));

        // Longer than its pin: stopped while writing.
        let long = serve(vec![("config.json", b"{}".to_vec()), ("model.bin", vec![b'w'; 4096])]).await;
        assert!(install(dir.path(), &model, Some(&long)).await.is_err());
        assert!(leftovers(dir.path()).is_empty());

        // A missing file, and a source that is not a loopback address.
        let missing = serve(vec![("config.json", b"{}".to_vec())]).await;
        assert_eq!(install(dir.path(), &model, Some(&missing)).await.unwrap_err(), "error.dictation.download");
        assert_eq!(install(dir.path(), &model, Some("https://example.com")).await.unwrap_err(), "error.tools.host");
        assert!(!installed(dir.path(), &model));
        assert!(leftovers(dir.path()).is_empty());
    }
}
