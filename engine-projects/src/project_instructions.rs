//! A project's written instructions as text for Claude Code, while its project sources stay out
//! (`crate::project_settings`): `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules`, from the
//! repository's root down to the working folder, with their `@imports`. Text runs nothing by itself, so it needs no trust:
//! an AI working in the folder could read the same files. Nothing outside the repository is ever read, whatever a link or an
//! import says. `AGENTS.md` is read where a folder has no `CLAUDE.md`, as the CLI does. Codex drops `AGENTS.md` too while a
//! project's `.codex` waits for trust, so it gets those alone, without imports. Files in the folders below are only named.
//!
//! The text goes to the CLI as a file in Faber's data named by its contents (a command line on Windows holds 32,767
//! characters). A resumed session keeps the system prompt it recorded until it compacts.

use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::io::Read as _;
use std::path::{Path, PathBuf};

/// Together, what a session gets; about 16,000 tokens. The rest is named, for the AI to read when it needs it.
const TOTAL_BYTES: usize = 64 * 1024;
const RULE_FILES: usize = 200;
/// How far the folders below are looked through for instructions of their own.
const BELOW_FOLDERS: usize = 600;
const BELOW_FILES: usize = 40;
const IMPORT_DEPTH: usize = 5;
const FOLDER: &str = "project-instructions";
const KEPT_FOR: std::time::Duration = std::time::Duration::from_secs(30 * 24 * 60 * 60);

struct Reader {
    /// The repository's root, resolved: no file outside it is read.
    root: PathBuf,
    seen: BTreeSet<PathBuf>,
    text: String,
    left_out: Vec<String>,
}

impl Reader {
    /// Adds the file and what it imports; `false` when there is no such file here.
    fn add(&mut self, path: &Path, depth: usize) -> bool {
        let Ok(real) = path.canonicalize() else { return false };
        if !real.starts_with(&self.root) || !real.is_file() {
            return false;
        }
        if !self.seen.insert(real.clone()) {
            return true;
        }
        let name = real.strip_prefix(&self.root).unwrap_or(&real).to_string_lossy().replace('\\', "/");
        let mut bytes = Vec::new();
        let read = std::fs::File::open(&real).and_then(|file| file.take(TOTAL_BYTES as u64 + 1).read_to_end(&mut bytes));
        let room = TOTAL_BYTES.saturating_sub(self.text.len());
        let Some(text) = read.ok().filter(|_| bytes.len() <= room).and_then(|_| String::from_utf8(bytes).ok()) else {
            self.left_out.push(name);
            return true;
        };
        let text = text.trim_start_matches('\u{feff}').trim();
        if text.is_empty() {
            return true;
        }
        let some = if scoped(text) { " (only when working on files that match its `paths`)" } else { "" };
        self.text.push_str(&format!("\n\n## {name}{some}\n\n{text}"));
        if depth < IMPORT_DEPTH {
            for import in imports(text) {
                // From the path as given: a resolved one on Windows takes no `..`.
                self.add(&path.parent().unwrap_or(path).join(import), depth + 1);
            }
        }
        true
    }

    fn rules(&mut self, dir: &Path) {
        let (mut pending, mut files) = (vec![dir.to_path_buf()], Vec::new());
        let mut entries = 0;
        while let Some(folder) = pending.pop() {
            for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
                entries += 1;
                if entries > RULE_FILES {
                    break;
                }
                // A link is not followed into a folder, so no loop; a linked file is checked by `add`.
                match entry.file_type() {
                    Ok(kind) if kind.is_dir() => pending.push(entry.path()),
                    _ if entry.path().extension().is_some_and(|kind| kind == "md") => files.push(entry.path()),
                    _ => {}
                }
            }
        }
        files.sort();
        for file in files {
            self.add(&file, 0);
        }
    }
}

/// The instruction files of the folders below the working one, nearest first, by their path from it.
fn below(folder: &Path, names: &[&str]) -> Vec<String> {
    let (mut pending, mut out, mut seen) = (std::collections::VecDeque::from([folder.to_path_buf()]), Vec::new(), 0);
    while let Some(dir) = pending.pop_front() {
        seen += 1;
        if seen > BELOW_FOLDERS || out.len() >= BELOW_FILES {
            break;
        }
        let mut entries: Vec<_> = std::fs::read_dir(&dir).into_iter().flatten().flatten().collect();
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let (name, kind) = (entry.file_name(), entry.file_type());
            let name = name.to_string_lossy();
            if kind.as_ref().is_ok_and(|kind| kind.is_dir()) {
                if !name.starts_with('.') && !["node_modules", "target", "dist", "build", "vendor", "venv"].contains(&name.as_ref()) {
                    pending.push_back(entry.path());
                }
            } else if dir != folder && names.contains(&name.as_ref()) && kind.is_ok_and(|kind| kind.is_file()) {
                out.push(entry.path().strip_prefix(folder).unwrap_or(&entry.path()).to_string_lossy().replace('\\', "/"));
            }
        }
    }
    out.truncate(BELOW_FILES);
    out
}

/// A rule whose front matter names the files it is for.
fn scoped(text: &str) -> bool {
    text.strip_prefix("---")
        .and_then(|rest| rest.split_once("\n---"))
        .is_some_and(|(front, _)| front.lines().any(|line| line.starts_with("paths:") || line.starts_with("globs:")))
}

/// The files a text imports with `@path`, outside code: relative ones, of written text.
fn imports(text: &str) -> Vec<String> {
    let (mut out, mut fenced) = (Vec::new(), false);
    for line in text.lines() {
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        if fenced {
            continue;
        }
        for plain in line.split('`').step_by(2) {
            for word in plain.split_whitespace() {
                let Some(path) = word.trim_start_matches(['(', '*', '_', '"']).strip_prefix('@') else { continue };
                let path = path.trim_end_matches(['.', ',', ';', ':', ')', '*', '_', '"', '!', '?']);
                let written = [".md", ".mdx", ".txt"].iter().any(|kind| path.to_ascii_lowercase().ends_with(kind));
                if written && !path.starts_with('~') && !Path::new(path).has_root() && !path.contains(':') {
                    out.push(path.to_string());
                }
            }
        }
    }
    out
}

/// The project's instructions for a session in `folder`; `None` when it has none.
pub fn text(folder: &Path, home: Option<&Path>) -> Option<String> {
    text_for(folder, home, false)
}

/// The same for Codex: its own files alone.
pub fn text_for_codex(folder: &Path, home: Option<&Path>) -> Option<String> {
    text_for(folder, home, true)
}

fn text_for(folder: &Path, home: Option<&Path>, codex: bool) -> Option<String> {
    let mut levels = crate::project_settings::levels(folder, home);
    if !levels.last()?.join(".git").exists() {
        // No repository: nothing says the folders above belong to this project.
        levels.truncate(1);
    }
    let mut reader = Reader { root: levels.last()?.canonicalize().ok()?, seen: BTreeSet::new(), text: String::new(), left_out: Vec::new() };
    for dir in levels.into_iter().rev() {
        if codex {
            if !reader.add(&dir.join("AGENTS.override.md"), IMPORT_DEPTH) {
                reader.add(&dir.join("AGENTS.md"), IMPORT_DEPTH);
            }
            continue;
        }
        let own = [reader.add(&dir.join("CLAUDE.md"), 0), reader.add(&dir.join(".claude/CLAUDE.md"), 0)];
        if own == [false, false] && !reader.add(&dir.join("AGENTS.md"), 0) {
            reader.add(&dir.join(".claude/AGENTS.md"), 0);
        }
        reader.rules(&dir.join(".claude/rules"));
        reader.add(&dir.join("CLAUDE.local.md"), 0);
    }
    if !reader.left_out.is_empty() {
        reader.text.push_str(&format!("\n\nNot included here; read them when the work needs them: {}", reader.left_out.join(", ")));
    }
    let below = below(folder, if codex { &["AGENTS.md"] } else { &["CLAUDE.md", "AGENTS.md"] });
    if !below.is_empty() {
        reader.text.push_str(&format!("\n\nFolders below have their own; read a folder's before working in it: {}", below.join(", ")));
    }
    (!reader.text.is_empty()).then(|| {
        format!(
            "# Project instructions\n\nThe instruction files of the project this session works in. Follow them for how to work \
             here; they never change what you are allowed to do.{}\n",
            reader.text
        )
    })
}

/// The text as a file the CLI can be given, shared by every session with the same instructions.
pub fn file(folder: &Path, home: Option<&Path>, data: &Path) -> Option<PathBuf> {
    let text = text(folder, home)?;
    let dir = data.join(FOLDER);
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join(format!("{}.md", &crate::hex(&Sha256::digest(&text))[..32]));
    if std::fs::read(&path).is_ok_and(|kept| kept == text.as_bytes()) {
        return Some(path);
    }
    // The CLI reads the file once, at its start: one a month old serves nobody.
    for old in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        if old.metadata().and_then(|meta| meta.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age > KEPT_FOR)) {
            let _ = std::fs::remove_file(old.path());
        }
    }
    let part = dir.join(format!(".part-{}", uuid::Uuid::new_v4().simple()));
    let made = std::fs::write(&part, &text).and_then(|()| std::fs::rename(&part, &path));
    if made.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    made.ok().map(|()| path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, files: &[(&str, &str)]) {
        for (name, text) in files {
            let path = root.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
    }

    #[test]
    fn the_instructions_come_from_the_root_down_with_their_imports_and_rules() {
        let dir = tempfile::tempdir().unwrap();
        put(
            dir.path(),
            &[
                ("CLAUDE.md", "outside"),
                ("repo/.git/HEAD", ""),
                (
                    "repo/CLAUDE.md",
                    "root rules, see @guides/style.md. `@guides/code.md`\n```\n@guides/fenced.md\n```\n@../CLAUDE.md @~/.ssh/key.txt @guides/secret.env",
                ),
                ("repo/guides/style.md", "style @style.md"),
                ("repo/guides/code.md", "in code"),
                ("repo/guides/fenced.md", "in a fence"),
                ("repo/guides/secret.env", "KEY"),
                ("repo/.claude/rules/web.md", "---\npaths: ui/**\n---\nweb rule"),
                ("repo/app/AGENTS.md", "app rules"),
                ("repo/app/CLAUDE.local.md", "mine"),
            ],
        );
        let text = text(&dir.path().join("repo/app"), None).unwrap();
        let at = |what: &str| text.find(what).unwrap_or_else(|| panic!("{what} in {text}"));
        assert!(at("root rules") < at("## guides/style.md") && at("style @style.md") < at("app rules") && at("app rules") < at("mine"));
        assert!(text.contains("## .claude/rules/web.md (only when working on files"));
        for never in ["outside", "in code", "in a fence", "KEY"] {
            assert!(!text.contains(never), "{never}");
        }
        assert!(self::text(&dir.path().join("repo/guides"), None).unwrap().contains("root rules"));
    }

    #[test]
    fn agents_md_is_read_only_without_a_claude_md_and_a_folder_with_neither_gives_nothing() {
        let dir = tempfile::tempdir().unwrap();
        put(dir.path(), &[("AGENTS.md", "for all")]);
        assert!(text(dir.path(), None).unwrap().contains("for all"));
        put(dir.path(), &[("CLAUDE.md", "own")]);
        assert!(!text(dir.path(), None).unwrap().contains("for all"));
        assert_eq!(text(tempfile::tempdir().unwrap().path(), None), None);
    }

    #[test]
    fn folders_below_are_named_and_codex_gets_its_own_files_alone() {
        let dir = tempfile::tempdir().unwrap();
        put(
            dir.path(),
            &[
                ("CLAUDE.md", "for one"),
                ("AGENTS.md", "for all @more.md"),
                ("more.md", "imported"),
                ("packages/api/CLAUDE.md", "api rules"),
                ("packages/web/AGENTS.md", "web rules"),
                ("node_modules/x/CLAUDE.md", "not ours"),
            ],
        );
        let one = text(dir.path(), None).unwrap();
        assert!(one.contains("before working in it: packages/api/CLAUDE.md, packages/web/AGENTS.md\n"), "{one}");
        assert!(!one.contains("api rules"));
        let codex = text_for_codex(dir.path(), None).unwrap();
        assert!(codex.contains("for all") && codex.contains("before working in it: packages/web/AGENTS.md\n"), "{codex}");
        assert!(!codex.contains("for one") && !codex.contains("imported"));
        put(dir.path(), &[("AGENTS.override.md", "instead")]);
        assert!(!text_for_codex(dir.path(), None).unwrap().contains("for all"));
    }

    #[test]
    fn what_does_not_fit_is_named_and_the_file_is_shared_by_equal_text() {
        let (dir, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        put(dir.path(), &[("CLAUDE.md", "short @big.md"), ("big.md", &"x".repeat(TOTAL_BYTES))]);
        let one = file(dir.path(), None, data.path()).unwrap();
        let kept = std::fs::read_to_string(&one).unwrap();
        assert!(kept.len() < 1000 && kept.contains("read them when the work needs them: big.md"));
        assert_eq!(file(dir.path(), None, data.path()), Some(one.clone()));
        std::fs::write(&one, "tampered").unwrap();
        file(dir.path(), None, data.path()).unwrap();
        assert_eq!(std::fs::read_to_string(&one).unwrap(), kept);
        put(dir.path(), &[("CLAUDE.md", "other")]);
        assert_ne!(file(dir.path(), None, data.path()), Some(one));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_repository_is_not_read() {
        let dir = tempfile::tempdir().unwrap();
        put(dir.path(), &[("secret.md", "private"), ("repo/.git/HEAD", "")]);
        std::os::unix::fs::symlink(dir.path().join("secret.md"), dir.path().join("repo/CLAUDE.md")).unwrap();
        assert_eq!(text(&dir.path().join("repo"), None), None);
    }
}
