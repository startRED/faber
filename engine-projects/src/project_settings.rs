//! What a project folder holds that can run commands by itself: Claude Code's project settings (hooks, `env`, allow rules,
//! server approvals), `.mcp.json` servers, and the skills, commands, agents, workflows and hook scripts under `.claude`; and
//! `.codex`, whose servers and hooks Codex starts as soon as it takes the folder as trusted, which its service does alone
//! for a session that may write; and what Antigravity runs from `.agents` with the first message, asking nobody. Each CLI loads its project sources whole or not at all, so they load only when the person
//! trusted those exact contents
//! (R598: a cloned repository's hook must never run unasked). Until then the project's written instructions reach the
//! session as plain text (`crate::project_instructions`). The trust record lives in Faber's data, never in the project.
//!
//! Left out on purpose: a skill in a `.claude` below the working folder, and what a trusted script itself calls. After the
//! yes, a branch switched under an open session is read by the CLI at once and asked about at the next start.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read as _;
use std::path::Path;

use crate::model::Vendor;
use crate::project_skills::{digest, files_within};
use crate::tool_inventory::linked;

/// Single files under a folder the CLI walks (from the working folder up to the repository's root).
const SETTINGS: [&str; 3] = [".claude/settings.json", ".claude/settings.local.json", ".claude/scheduled_tasks.json"];
/// Whole folders under the same ones: text an AI follows with tools already allowed, or programs the settings start.
const TREES: [&str; 6] =
    [".claude/agents", ".claude/commands", ".claude/hooks", ".claude/output-styles", ".claude/skills", ".claude/workflows"];
/// Codex's whole project folder, under the same ones.
const CODEX: &str = ".codex";
/// What Antigravity starts by itself: servers, hooks and plugins, and the whole of the other names it takes for `.agents`.
/// The project's skills in `.agents/skills` have a yes of their own (`crate::project_skills`).
const AGENTS: [&str; 8] = [
    ".agents/mcp_config.json",
    ".agents/hooks.json",
    ".agents/skills.json",
    ".agents/hooks",
    ".agents/plugins",
    ".agent",
    "_agents",
    "_agent",
];
/// And this one from the working folder and every folder above it, the drive's root included.
const SERVERS: &str = ".mcp.json";
/// A settings file is a few kilobytes; one past this is never trusted.
const FILE_BYTES: u64 = 1024 * 1024;
/// A folder past this is never trusted: it is read at every start of a session.
const TREE_FILES: usize = 400;
const TREE_BYTES: u64 = 4 * 1024 * 1024;
/// Marks a file of the main checkout seen from a separate copy of it (a worktree), which the CLI reads too.
const MAIN: &str = "main:";

/// The files a folder holds, each with the hash of its contents; none when Faber cannot read it.
pub type Found = BTreeMap<String, Option<String>>;
/// What the person trusted for one project: each file and the hashes of the contents they trusted.
pub type Trusted = BTreeMap<String, Vec<String>>;

/// What the screen shows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub files: Vec<String>,
    /// Nothing waits for the person: there is no such file, or they trusted these contents.
    pub trusted: bool,
    /// What trusting sends back; none when a file cannot be read, which cannot be trusted.
    pub revision: Option<String>,
}

fn missing(error: &std::io::Error) -> bool {
    matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory)
}

/// `None` when there is nothing there; `Some(None)` when Faber cannot vouch for what is: a link, too much, unreadable.
fn hash(path: &Path) -> Option<Option<String>> {
    let meta = match std::fs::symlink_metadata(path) {
        Err(error) if missing(&error) => return None,
        Err(_) => return Some(None),
        Ok(meta) => meta,
    };
    // The project's own folder may be a link the person made; `.claude` may not.
    let inside = path.parent().filter(|dir| dir.file_name().is_some_and(|name| name == ".claude" || name == ".agents"));
    if linked(&meta) || inside.and_then(|dir| std::fs::symlink_metadata(dir).ok()).is_some_and(|dir| linked(&dir)) {
        return Some(None);
    }
    let files = if meta.is_dir() {
        match files_within(path, TREE_FILES, TREE_BYTES) {
            Ok(files) if files.is_empty() => return None,
            Ok(files) => files,
            Err(_) => return Some(None),
        }
    } else {
        let mut bytes = Vec::new();
        let read = std::fs::File::open(path).and_then(|file| file.take(FILE_BYTES + 1).read_to_end(&mut bytes));
        if read.is_err() || bytes.len() as u64 > FILE_BYTES {
            return Some(None);
        }
        vec![(String::new(), bytes)]
    };
    // A separate copy of the project may turn line ends; the contents are the same.
    Some(Some(digest(&files)))
}

/// The folders whose `.claude` the CLI reads for a session in `folder`: itself and the ones above, up to the repository's
/// root, or to the person's own folder outside a repository. Never the person's own, whose files are theirs.
pub(crate) fn levels<'a>(folder: &'a Path, home: Option<&Path>) -> Vec<&'a Path> {
    let mut out = Vec::new();
    for dir in folder.ancestors().take_while(|dir| Some(*dir) != home) {
        out.push(dir);
        // A link is not taken for the root: the CLI may walk past it, and then loads what is above.
        if std::fs::symlink_metadata(dir.join(".git")).is_ok_and(|meta| !linked(&meta)) {
            return out;
        }
    }
    // No repository: nothing says where the project ends, and the CLI looks in every folder up to home.
    out
}

/// The main checkout of a separate copy, read from the copy's `.git` file; `None` for a plain checkout. The file is the
/// folder's word, so one that points at another machine is refused (`Err`) before anything there is touched.
fn main_checkout(root: &Path) -> Option<Result<std::path::PathBuf, ()>> {
    let text = std::fs::read_to_string(root.join(".git")).ok()?;
    let own = root.join(text.strip_prefix("gitdir:")?.trim());
    let git = own.ancestors().find(|dir| dir.file_name().is_some_and(|name| name == ".git"))?;
    let main = git.parent().filter(|main| *main != root)?;
    let away = |path: &Path| {
        let path = path.to_string_lossy().replace('\\', "/");
        path.starts_with("//") && !path.get(4..6).is_some_and(|drive| path.starts_with("//?/") && drive.ends_with(':'))
    };
    Some(if away(main) && !away(root) { Err(()) } else { Ok(main.into()) })
}

/// Everything of this kind a session in the folder would load. `home` is the person's own folder.
pub fn found(folder: &Path, home: Option<&Path>) -> Found {
    let mut out = found_of(folder, home, &[&SETTINGS[..], &TREES[..], &[CODEX], &AGENTS[..]].concat());
    for (up, dir) in folder.ancestors().enumerate() {
        if let Some(hash) = hash(&dir.join(SERVERS)) {
            out.insert(format!("{}{SERVERS}", "../".repeat(up)), hash);
        }
    }
    out
}

/// What this CLI alone would load.
pub fn found_by(vendor: Vendor, folder: &Path, home: Option<&Path>) -> Found {
    match vendor {
        Vendor::Claude | Vendor::Local => found(folder, home).into_iter().filter(|(name, _)| reader(name) == Vendor::Claude).collect(),
        Vendor::Codex => found_of(folder, home, &[CODEX]),
        Vendor::Gemini => found_of(folder, home, &AGENTS),
    }
}

/// The CLI that loads the file.
fn reader(name: &str) -> Vendor {
    match name {
        _ if name.ends_with(CODEX) => Vendor::Codex,
        _ if AGENTS.iter().any(|own| name.ends_with(own)) => Vendor::Gemini,
        _ => Vendor::Claude,
    }
}

/// Every folder whose `.codex` a session here could load, as the names Codex keeps its own trust under. Naming them all
/// is needed: it asks each folder's trust apart, and may have kept a yes from before the files changed.
pub fn codex_folders(folder: &Path, home: Option<&Path>) -> Vec<String> {
    if !folder.is_absolute() {
        return Vec::new();
    }
    let levels = levels(folder, home);
    let main = levels.last().and_then(|root| main_checkout(root)).and_then(Result::ok);
    let mut out = Vec::new();
    for dir in levels.into_iter().chain(main.as_deref()) {
        for path in [Some(dir.to_path_buf()), dir.canonicalize().ok()].into_iter().flatten() {
            let name = path.to_string_lossy();
            let name = match name.strip_prefix(r"\\?\UNC\") {
                Some(share) => format!(r"\\{share}"),
                None => name.strip_prefix(r"\\?\").unwrap_or(&name).to_string(),
            };
            let name = if cfg!(windows) { name.replace('/', r"\").to_lowercase() } else { name };
            if !out.contains(&name) {
                out.push(name);
            }
        }
    }
    out
}

fn found_of(folder: &Path, home: Option<&Path>, names: &[&str]) -> Found {
    let mut out = Found::new();
    let mut look = |prefix: &str, dir: &Path| {
        for name in names {
            if let Some(hash) = hash(&dir.join(name)) {
                out.insert(format!("{prefix}{name}"), hash);
            }
        }
    };
    let levels = levels(folder, home);
    for (up, dir) in levels.iter().enumerate() {
        look(&"../".repeat(up), dir);
    }
    if let Some(root) = levels.last()
        && let Some(main) = main_checkout(root)
    {
        match main {
            Ok(main) => look(&format!("{MAIN}{}", "../".repeat(levels.len() - 1)), &main),
            Err(()) => drop(out.insert(format!("{MAIN}.git"), None)),
        }
    }
    out
}

/// Whether one CLI's own files are there and all trusted. Nothing there is not a yes: a file that appears while the session
/// is open would come in with it.
pub fn loads(found: &Found, record: &Trusted, vendor: Vendor) -> bool {
    let own: Found = found.iter().filter(|(name, _)| reader(name) == vendor).map(|(n, h)| (n.clone(), h.clone())).collect();
    !own.is_empty() && trusted(&own, record)
}

pub fn home() -> Option<std::path::PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(Into::into)
}

/// Every file present is one the person trusted with these contents.
pub fn trusted(found: &Found, record: &Trusted) -> bool {
    found.iter().all(|(name, hash)| {
        // The main checkout's file is the one the person said yes to when the project is that checkout.
        let names = [name.as_str(), name.strip_prefix(MAIN).unwrap_or(name)];
        hash.as_ref().is_some_and(|hash| names.iter().any(|name| record.get(*name).is_some_and(|kept| kept.contains(hash))))
    })
}

pub fn state(found: &Found, record: &Trusted) -> State {
    let listed = found.iter().map(|(name, hash)| Some(format!("{name}\0{}\n", hash.as_ref()?))).collect::<Option<String>>();
    State {
        files: found.keys().cloned().collect(),
        trusted: trusted(found, record),
        revision: listed.filter(|_| !found.is_empty()).map(|listed| crate::hex(&Sha256::digest(listed))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_with_nothing_that_runs_asks_nothing_and_trust_holds_for_those_contents_alone() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("repo");
        std::fs::create_dir_all(folder.join(".claude")).unwrap();
        std::fs::write(folder.join("CLAUDE.md"), "rules").unwrap();
        let look = || found(&folder, Some(dir.path()));
        assert!(look().is_empty() && trusted(&look(), &Trusted::new()), "rules alone run nothing");

        std::fs::write(folder.join(SETTINGS[0]), "{\n}\n").unwrap();
        std::fs::write(folder.join(SERVERS), "{}").unwrap();
        let asked = state(&look(), &Trusted::new());
        assert_eq!((asked.files.clone(), asked.trusted), (vec![SETTINGS[0].to_string(), SERVERS.to_string()], false));
        let record: Trusted = look().into_iter().map(|(name, hash)| (name, vec![hash.unwrap()])).collect();
        assert!(trusted(&look(), &record));

        std::fs::write(folder.join(SETTINGS[0]), "{\r\n}\r\n").unwrap();
        assert!(trusted(&look(), &record), "other line ends are the same contents");
        std::fs::write(folder.join(SETTINGS[0]), "{\"hooks\":{}}").unwrap();
        assert!(!trusted(&look(), &record), "changed contents are asked about again");
        assert_ne!(state(&look(), &record).revision, asked.revision);
        std::fs::write(folder.join(SETTINGS[0]), "{\n}\n").unwrap();
        std::fs::write(folder.join(SETTINGS[1]), "{}").unwrap();
        assert!(!trusted(&look(), &record), "a new file is asked about");
    }

    #[test]
    fn skills_commands_agents_and_hook_scripts_are_part_of_what_is_trusted() {
        let dir = tempfile::tempdir().unwrap();
        for name in TREES {
            let folder = dir.path().join(name.replace(['/', '.'], "-"));
            std::fs::create_dir_all(folder.join(name).join("deep")).unwrap();
            assert!(found(&folder, Some(dir.path())).is_empty(), "an empty folder holds nothing");
            let file = folder.join(name).join("deep/one.md");
            std::fs::write(&file, "allowed-tools: Bash").unwrap();
            let look = || found(&folder, Some(dir.path()));
            assert_eq!(look().into_keys().collect::<Vec<_>>(), [name]);
            let record: Trusted = look().into_iter().map(|(name, hash)| (name, vec![hash.unwrap()])).collect();
            assert!(trusted(&look(), &record));
            std::fs::write(&file, "allowed-tools: Bash(*)").unwrap();
            assert!(!trusted(&look(), &record), "{name}: an edited file");
            std::fs::write(&file, "allowed-tools: Bash").unwrap();
            std::fs::write(folder.join(name).join("two.md"), "x").unwrap();
            assert!(!trusted(&look(), &record), "{name}: an added file");
        }
    }

    #[test]
    fn the_folders_up_to_the_repositorys_root_count_and_servers_count_all_the_way_up() {
        let dir = tempfile::tempdir().unwrap();
        let (work, repo) = (dir.path().join("work"), dir.path().join("work/repo"));
        let folder = repo.join("app");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        for at in [&work, &repo] {
            std::fs::create_dir_all(at.join(".claude")).unwrap();
            std::fs::write(at.join(SETTINGS[0]), "{}").unwrap();
        }
        let names = || found(&folder, Some(dir.path())).into_keys().filter(|name| !name.ends_with(SERVERS)).collect::<Vec<_>>();
        assert_eq!(names(), ["../.claude/settings.json"], "above the repository is another project");
        std::fs::write(dir.path().join(SERVERS), "{}").unwrap();
        assert!(found(&folder, Some(dir.path())).contains_key("../../../.mcp.json"), "a server above home starts too");
    }

    #[test]
    fn a_separate_copy_is_held_to_the_main_checkouts_files_too() {
        let dir = tempfile::tempdir().unwrap();
        let (main, copy) = (dir.path().join("main"), dir.path().join("copy"));
        for at in [&main, &copy] {
            std::fs::create_dir_all(at.join(".claude")).unwrap();
            std::fs::write(at.join(SETTINGS[0]), "{}").unwrap();
        }
        std::fs::create_dir_all(main.join(".git/worktrees/copy")).unwrap();
        std::fs::write(copy.join(".git"), format!("gitdir: {}\n", main.join(".git/worktrees/copy").display())).unwrap();
        let record: Trusted = found(&main, Some(dir.path())).into_iter().filter_map(|(name, hash)| Some((name, vec![hash?]))).collect();
        assert!(trusted(&found(&copy, Some(dir.path())), &record), "the same contents the person said yes to");
        std::fs::write(main.join(SETTINGS[1]), "{\"hooks\":{}}").unwrap();
        assert!(!trusted(&found(&copy, Some(dir.path())), &record), "a new file in the main checkout loads in the copy");
    }

    #[test]
    fn each_cli_waits_only_for_its_own_files_and_codex_is_told_every_folder_up_to_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let (repo, home) = (dir.path().join("Repo"), Some(dir.path()));
        let folder = repo.join("app");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(repo.join(".codex")).unwrap();
        assert!(found_by(Vendor::Codex, &folder, home).is_empty(), "an empty folder holds nothing");
        std::fs::write(repo.join(".codex/config.toml"), "[mcp_servers.x]").unwrap();
        let look = || found(&folder, home);
        assert_eq!(look().into_keys().collect::<Vec<_>>(), ["../.codex"]);
        assert_eq!(found_by(Vendor::Codex, &folder, home), look());
        let record: Trusted = look().into_iter().map(|(name, hash)| (name, vec![hash.unwrap()])).collect();
        assert!(loads(&look(), &record, Vendor::Codex) && !loads(&look(), &Trusted::new(), Vendor::Codex));
        assert!(!loads(&look(), &record, Vendor::Claude), "a yes to one CLI's files is not an empty yes to the other's");
        std::fs::write(repo.join(".codex/hooks.json"), "{}").unwrap();
        assert!(!loads(&look(), &record, Vendor::Codex), "an added file is asked about");

        let names = codex_folders(&folder, home);
        for dir in [&folder, &repo] {
            let name = dir.to_string_lossy();
            let name = if cfg!(windows) { name.to_lowercase() } else { name.into_owned() };
            assert!(names.contains(&name), "{name} in {names:?}");
        }
        assert!(names.iter().all(|name| !name.contains('?')), "{names:?}");
    }

    #[test]
    fn what_antigravity_runs_from_the_folder_counts_and_the_projects_skills_do_not() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".agents/skills/a")).unwrap();
        std::fs::write(dir.path().join(".agents/skills/a/SKILL.md"), "x").unwrap();
        let look = || found_by(Vendor::Gemini, dir.path(), None).into_keys().filter(|name| !name.starts_with("../")).collect::<Vec<_>>();
        assert!(look().is_empty());
        for name in [".agents/hooks.json", ".agents/mcp_config.json"] {
            std::fs::write(dir.path().join(name), "{}").unwrap();
        }
        std::fs::create_dir_all(dir.path().join("_agents")).unwrap();
        std::fs::write(dir.path().join("_agents/hooks.json"), "{}").unwrap();
        assert_eq!(look(), [".agents/hooks.json", ".agents/mcp_config.json", "_agents"]);
        assert!(look().iter().all(|name| reader(name) == Vendor::Gemini) && reader("../.codex") == Vendor::Codex);
    }

    #[test]
    fn a_copy_that_points_at_another_machine_is_never_trusted() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(".git"), "gitdir: //nobody.invalid/share/.git/worktrees/x\n").unwrap();
        let found = found(dir.path(), None);
        assert_eq!(found.get("main:.git"), Some(&None));
        assert!(!trusted(&found, &Trusted::new()));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_never_trusted() {
        let dir = tempfile::tempdir().unwrap();
        let (folder, away) = (dir.path().join("repo"), dir.path().join("away"));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&away).unwrap();
        std::fs::write(away.join("settings.json"), "{}").unwrap();
        std::os::unix::fs::symlink(&away, folder.join(".claude")).unwrap();
        let found = found(&folder, Some(dir.path()));
        assert_eq!(found.get(SETTINGS[0]), Some(&None));
        assert_eq!(state(&found, &Trusted::new()).revision, None);
    }
}
