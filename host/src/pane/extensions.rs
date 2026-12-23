//! Extension developer mode in Faber's browser (R577, R616, board F17): the rules the shell follows before it hands a folder to
//! the developer profile, the list it keeps, and when a saved change reloads an extension. The WebView2 calls are the shell's;
//! everything here runs without a window, so it is tested as it is.

use base64::Engine as _;
use faber_engine::model::BrowserExtension;
use serde::Serialize;
use sha2::{Digest as _, Sha256};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Component, Path};
use std::time::{Duration, Instant};

/// The developer profile's folder under Faber's data folder: on disk, apart from the in-memory profile of the usual pane.
pub const PROFILE_DIR: &str = "browser-developer-profile";
/// The most extension folders the panel keeps.
pub const MAX_EXTENSIONS: usize = 20;
/// How often the loaded folders are looked at for saved changes, while developer mode is on and the pane is open.
pub const POLL: Duration = Duration::from_millis(700);
/// A change reloads its extension once the folder has stayed the same this long: an editor's save of many files is one reload.
pub const QUIET: Duration = Duration::from_millis(400);
/// A manifest larger than this is no extension's.
const MAX_MANIFEST: u64 = 1 << 20;
/// The most files one look counts in a folder; past it the rest is not looked at.
const MAX_FILES: usize = 5_000;

/// What the panel shows of an extension, from its `manifest.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Manifest {
    pub name: String,
    pub version: String,
}

/// Reads the `manifest.json` at the top of `folder` (Manifest V2 or V3) for its name and version. The folder must be a plain
/// absolute local path with no `..` in it, never a network share (`\\server\share`, `\\?\UNC\...`, `//server/share`) or a
/// device path, and the manifest a file of its own there, never a link that leads elsewhere.
pub fn read_manifest(folder: &Path) -> Result<Manifest, &'static str> {
    let text = folder.as_os_str().to_string_lossy();
    // Any path that starts with two slashes, either way, is a share, a device or a verbatim path: never a folder the dialog gives.
    let local = !matches!(text.as_bytes(), [b'\\' | b'/', b'\\' | b'/', ..]);
    let plain = folder.is_absolute() && folder.components().all(|c| !matches!(c, Component::ParentDir | Component::CurDir));
    if !local || !plain || !folder.is_dir() {
        return Err("error.extension.folder");
    }
    let file = folder.join("manifest.json");
    let meta = std::fs::symlink_metadata(&file).map_err(|_| "error.extension.noManifest")?;
    if !meta.is_file() || meta.len() > MAX_MANIFEST {
        return Err("error.extension.noManifest");
    }
    let text = std::fs::read_to_string(&file).map_err(|_| "error.extension.noManifest")?;
    // Chromium accepts a byte order mark at the start of a manifest; serde does not.
    let json: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| "error.extension.badManifest")?;
    let text_of = |key: &str| json.get(key).and_then(|v| v.as_str()).map(str::trim).filter(|v| !v.is_empty()).map(str::to_string);
    let (Some(name), Some(version)) = (text_of("name"), text_of("version")) else { return Err("error.extension.badManifest") };
    if !matches!(json.get("manifest_version").and_then(|v| v.as_u64()), Some(2 | 3)) {
        return Err("error.extension.badManifest");
    }
    if let Some(key) = json.get("key") {
        // The browser refuses a key it cannot read; so does Faber, so none it reads another way ever gets past this look.
        if built_in(&key.as_str().and_then(id_of_key).ok_or("error.extension.badManifest")?) {
            return Err("error.extension.builtIn");
        }
    }
    // A translated name (`__MSG_appName__`) is read from `_locales`; the folder's name says enough.
    let name =
        if name.starts_with("__MSG_") { folder.file_name().map_or(name.clone(), |f| f.to_string_lossy().into_owned()) } else { name };
    Ok(Manifest { name: name.chars().take(120).collect(), version: version.chars().take(40).collect() })
}

/// The id the browser gives an extension whose manifest carries this public `key`: the first 16 bytes of the key's SHA-256,
/// each half byte written as a letter from `a` to `p`. A PEM key is what stands between its first `KEY-----` and its last
/// `-----END`, on one line or many, as Chromium reads it. None for a key that is no base64, which the browser refuses itself.
fn id_of_key(key: &str) -> Option<String> {
    let body = if key.contains("-----BEGIN") {
        let from = key.find("KEY-----")? + "KEY-----".len();
        key.get(from..key.rfind("-----END")?)?
    } else {
        key
    };
    let bytes = base64::engine::general_purpose::STANDARD.decode(body.split_whitespace().collect::<String>()).ok()?;
    Some(Sha256::digest(bytes)[..16].iter().flat_map(|b| [b >> 4, b & 15]).map(|half| char::from(b'a' + half)).collect())
}

fn same(a: &str, b: &str) -> bool {
    // Windows paths do not tell case apart.
    a.eq_ignore_ascii_case(b)
}

/// The list with `folder` added on, at the end; a folder already there stays where it is and is turned on.
pub fn added(list: &[BrowserExtension], folder: &str) -> Result<Vec<BrowserExtension>, &'static str> {
    let mut list = list.to_vec();
    if let Some(known) = list.iter_mut().find(|e| same(&e.folder, folder)) {
        known.enabled = true;
    } else if list.len() >= MAX_EXTENSIONS {
        return Err("error.extension.tooMany");
    } else {
        list.push(BrowserExtension { folder: folder.to_string(), enabled: true });
    }
    Ok(list)
}

/// The list with `folder` turned on or off; None when it holds no such folder.
pub fn toggled(list: &[BrowserExtension], folder: &str, on: bool) -> Option<Vec<BrowserExtension>> {
    let mut list = list.to_vec();
    list.iter_mut().find(|e| same(&e.folder, folder))?.enabled = on;
    Some(list)
}

/// The list without `folder`; None when it holds no such folder.
pub fn removed(list: &[BrowserExtension], folder: &str) -> Option<Vec<BrowserExtension>> {
    let at = list.iter().position(|e| same(&e.folder, folder))?;
    let mut list = list.to_vec();
    list.remove(at);
    Some(list)
}

/// One number for what `folder` holds now (each file's path, size and time written), so a save anywhere in it changes it.
/// Dot folders and `node_modules` are skipped: a build tool's cache is no change to the extension.
pub fn stamp(folder: &Path) -> u64 {
    stamp_within(folder, MAX_FILES)
}

/// [`stamp`] looking at no more than `most` entries, folders included: a tree of empty folders costs a walk too.
fn stamp_within(folder: &Path, most: usize) -> u64 {
    let mut hash = DefaultHasher::new();
    let (mut todo, mut seen) = (vec![folder.to_path_buf()], 0usize);
    while let Some(dir) = todo.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = entry.file_name();
            let Ok(meta) = entry.metadata() else { continue };
            seen += 1;
            if seen > most {
                return hash.finish();
            }
            if meta.is_dir() {
                if !name.to_string_lossy().starts_with('.') && name != "node_modules" {
                    todo.push(entry.path());
                }
                continue;
            }
            entry.path().hash(&mut hash);
            meta.len().hash(&mut hash);
            meta.modified().ok().hash(&mut hash);
        }
    }
    hash.finish()
}

/// Sign-ins brought over from the person's own browser never reach the developer profile (R577): refused while the mode is on
/// or while the pane on view is a developer one.
pub fn sign_ins_allowed(mode_on: bool, developer_pane: bool) -> Result<(), &'static str> {
    if mode_on || developer_pane { Err("error.cookies.devMode") } else { Ok(()) }
}

/// The extensions that are part of WebView2 itself, by the ids Microsoft ships them with: the PDF viewer and the clipboard
/// one. Every profile lists them and WebView2 refuses to remove them, which is no reason to close the pane. A folder whose
/// manifest takes one of these ids would pass for them, so none is ever loaded ([`read_manifest`]).
const BUILT_IN: [&str; 2] = ["mhjfbmdgcfjbbpaeojofohoefgiehjai", "dgiklkfkllikcanfonkcabmbdfmgleag"];

/// Whether an id belongs to a part of the browser itself.
pub fn built_in(id: &str) -> bool {
    BUILT_IN.contains(&id)
}

/// What a new developer pane removes before it loads the person's folders: every extension the profile listed. A list that
/// could not be read leaves unknown code in the profile, so the pane closes instead (fails closed).
pub fn to_remove(listed: Result<Vec<String>, String>) -> Result<Vec<String>, String> {
    listed.map_err(|why| format!("the developer profile's extensions could not be listed: {why}"))
}

/// What came of asking the browser to remove `id`. Its own parts are asked too, since a folder that once took one of their ids
/// can leave; the real ones refuse and stay. Any other that stays closes the pane (fails closed).
pub fn left(id: &str, gone: Result<(), String>) -> Result<(), String> {
    match gone {
        Err(why) if !built_in(id) => Err(format!("extension {id} could not be removed from the developer profile: {why}")),
        _ => Ok(()),
    }
}

/// When a folder's saved changes reload its extension: the first look is where it starts from; a different look waits until
/// the folder stayed the same for [`QUIET`], then reloads once.
#[derive(Debug, Default)]
pub struct Settle {
    applied: Option<u64>,
    pending: Option<(u64, Instant)>,
}

impl Settle {
    /// The folder looks like `seen` at `now`: answers whether to reload its extension now.
    pub fn step(&mut self, seen: u64, now: Instant) -> bool {
        let Some(applied) = self.applied else {
            self.applied = Some(seen);
            return false;
        };
        if seen == applied {
            self.pending = None;
            return false;
        }
        match self.pending {
            Some((stamp, since)) if stamp == seen => {
                let ready = now.saturating_duration_since(since) >= QUIET;
                if ready {
                    (self.applied, self.pending) = (Some(seen), None);
                }
                ready
            }
            _ => {
                self.pending = Some((seen, now));
                false
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder_with(manifest: Option<&str>) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        if let Some(text) = manifest {
            std::fs::write(dir.path().join("manifest.json"), text).unwrap();
        }
        dir
    }

    #[test]
    fn an_extension_folder_needs_a_manifest_v2_or_v3_with_a_name_and_version() {
        let missing = folder_with(None);
        assert_eq!(read_manifest(missing.path()), Err("error.extension.noManifest"));
        let bad = folder_with(Some("{ not json"));
        assert_eq!(read_manifest(bad.path()), Err("error.extension.badManifest"));
        let v1 = folder_with(Some(r#"{"manifest_version": 1, "name": "Old", "version": "1"}"#));
        assert_eq!(read_manifest(v1.path()), Err("error.extension.badManifest"));
        let nameless = folder_with(Some(r#"{"manifest_version": 3, "version": "1"}"#));
        assert_eq!(read_manifest(nameless.path()), Err("error.extension.badManifest"));
        let v3 = folder_with(Some("\u{feff}{\"manifest_version\": 3, \"name\": \" Tab Tidy \", \"version\": \"0.3\"}"));
        assert_eq!(read_manifest(v3.path()), Ok(Manifest { name: "Tab Tidy".into(), version: "0.3".into() }));
        let v2 = folder_with(Some(r#"{"manifest_version": 2, "name": "__MSG_appName__", "version": "2.1.0"}"#));
        let named = v2.path().file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(read_manifest(v2.path()), Ok(Manifest { name: named, version: "2.1.0".into() }));
    }

    #[test]
    fn a_folder_with_dot_dot_a_relative_path_or_a_manifest_that_is_a_folder_is_refused() {
        let ok = folder_with(Some(r#"{"manifest_version": 3, "name": "A", "version": "1"}"#));
        let inner = ok.path().join("inner");
        std::fs::create_dir(&inner).unwrap();
        assert_eq!(read_manifest(&inner.join("..")), Err("error.extension.folder"), "`..` never leaves the folder picked");
        assert_eq!(read_manifest(Path::new("relative/ext")), Err("error.extension.folder"));
        assert_eq!(read_manifest(&ok.path().join("manifest.json")), Err("error.extension.folder"), "a file is no folder");
        std::fs::create_dir(inner.join("manifest.json")).unwrap();
        assert_eq!(read_manifest(&inner), Err("error.extension.noManifest"));
    }

    #[test]
    fn the_kept_list_adds_once_toggles_removes_and_stops_at_its_limit() {
        let list = added(&[], r"C:\ext\a").unwrap();
        let list = toggled(&list, r"C:\EXT\A", false).unwrap();
        assert_eq!(list, [BrowserExtension { folder: r"C:\ext\a".into(), enabled: false }]);
        let list = added(&list, r"c:\ext\a").unwrap();
        assert_eq!(list, [BrowserExtension { folder: r"C:\ext\a".into(), enabled: true }], "the same folder again turns it on");
        assert_eq!(toggled(&list, r"C:\ext\b", true), None);
        assert_eq!(removed(&list, r"C:\ext\b"), None);
        assert_eq!(removed(&list, r"C:\ext\a"), Some(vec![]));
        let full: Vec<_> = (0..MAX_EXTENSIONS).map(|i| BrowserExtension { folder: format!(r"C:\ext\{i}"), enabled: true }).collect();
        assert_eq!(added(&full, r"C:\ext\new"), Err("error.extension.tooMany"));
        assert!(added(&full, r"C:\ext\3").is_ok(), "one already there still counts");
        let kept = serde_json::to_value(&list).unwrap();
        assert_eq!(kept, serde_json::json!([{ "folder": r"C:\ext\a", "enabled": true }]));
    }

    #[test]
    fn a_change_reloads_once_after_the_folder_stays_quiet() {
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut settle = Settle::default();
        assert!(!settle.step(1, at(0)), "the first look is the start");
        assert!(!settle.step(1, at(700)));
        assert!(!settle.step(2, at(1_400)), "a change waits");
        assert!(!settle.step(3, at(1_500)), "still being written");
        assert!(!settle.step(3, at(1_800)));
        assert!(settle.step(3, at(1_900)), "quiet for 400 ms: reload");
        assert!(!settle.step(3, at(2_600)), "once");
        assert!(!settle.step(4, at(3_000)));
        assert!(!settle.step(3, at(3_100)), "a change undone is no change");
        assert!(!settle.step(3, at(9_000)));
    }

    #[test]
    fn a_network_share_or_device_path_is_never_an_extension_folder() {
        for path in [r"\\server\share\ext", r"\\?\UNC\server\share\ext", "//server/share/ext", r"\\.\C:\ext", r"\\?\C:\ext"] {
            assert_eq!(read_manifest(Path::new(path)), Err("error.extension.folder"), "{path}");
        }
    }

    #[test]
    fn sign_ins_never_go_in_while_developer_mode_or_its_pane_is_on() {
        assert_eq!(sign_ins_allowed(false, false), Ok(()));
        assert_eq!(sign_ins_allowed(true, false), Err("error.cookies.devMode"));
        assert_eq!(sign_ins_allowed(false, true), Err("error.cookies.devMode"), "a developer pane still open after the mode went off");
    }

    #[test]
    fn a_profile_whose_extensions_cannot_be_listed_closes_the_pane() {
        assert_eq!(to_remove(Ok(vec!["abc".into()])), Ok(vec!["abc".into()]));
        assert!(to_remove(Err("E_FAIL".into())).is_err());
    }

    #[test]
    fn only_the_browsers_own_extensions_may_refuse_to_leave() {
        let listed = vec!["mhjfbmdgcfjbbpaeojofohoefgiehjai".to_string(), "abc".into(), "dgiklkfkllikcanfonkcabmbdfmgleag".into()];
        assert_eq!(to_remove(Ok(listed.clone())), Ok(listed), "each is asked, so a folder that took one of their ids leaves");
        assert_eq!(left("mhjfbmdgcfjbbpaeojofohoefgiehjai", Err("E_FAIL".into())), Ok(()));
        assert!(left("abc", Err("E_FAIL".into())).is_err(), "anything else that stays closes the pane");
        assert_eq!(left("abc", Ok(())), Ok(()));
    }

    #[test]
    fn a_folder_that_takes_the_id_of_a_part_of_the_browser_is_refused() {
        // The public key of Chromium's own PDF viewer, which fixes its id.
        let key = "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDN6hM0rsDYGbzQPQfOygqlRtQgKUXMfnSjhIBL7LnReAVBEd7ZmKtyN2qmSasMl4HZpMhVe2rPWVVwBDl6iyNE/Kok6E6v6V3vCLGsOpQAuuNVye/3QxzIldzG/jQAdWZiyXReRVapOhZtLjGfywCvlWq7Sl/e3sbc0vWybSDI2QIDAQAB";
        assert_eq!(id_of_key(key).as_deref(), Some(BUILT_IN[0]));
        let manifest = |key: &str| serde_json::json!({ "manifest_version": 3, "name": "A", "version": "1", "key": key }).to_string();
        let lines = format!("-----BEGIN PUBLIC KEY-----\n{}\n{}\n-----END PUBLIC KEY-----", &key[..64], &key[64..]);
        let one_line = format!("-----BEGIN PUBLIC KEY-----{key}-----END PUBLIC KEY-----");
        for taken in [key.to_string(), lines, one_line] {
            assert_eq!(read_manifest(folder_with(Some(&manifest(&taken))).path()), Err("error.extension.builtIn"));
        }
        assert!(read_manifest(folder_with(Some(&manifest("bXkgb3duIGtleQ=="))).path()).is_ok(), "a key of its own is fine");
        assert_eq!(read_manifest(folder_with(Some(&manifest("no base64!"))).path()), Err("error.extension.badManifest"));
    }

    #[test]
    fn folders_count_against_the_walk_limit() {
        let dir = folder_with(Some("{}"));
        let mut deep = dir.path().to_path_buf();
        for i in 0..5 {
            deep = deep.join(format!("d{i}"));
            std::fs::create_dir(&deep).unwrap();
        }
        let first = stamp_within(dir.path(), 3);
        std::fs::write(deep.join("x.js"), "1").unwrap();
        assert_eq!(stamp_within(dir.path(), 3), first, "past three entries, folders included, the walk stops");
        assert_ne!(stamp_within(dir.path(), 100), first);
    }

    #[test]
    fn a_saved_file_changes_the_stamp_and_a_cache_folder_does_not() {
        let dir = folder_with(Some("{}"));
        let first = stamp(dir.path());
        assert_eq!(stamp(dir.path()), first);
        std::fs::create_dir(dir.path().join("node_modules")).unwrap();
        std::fs::write(dir.path().join("node_modules").join("x.js"), "1").unwrap();
        assert_eq!(stamp(dir.path()), first);
        std::fs::write(dir.path().join("background.js"), "console.log(1)").unwrap();
        assert_ne!(stamp(dir.path()), first);
    }
}
