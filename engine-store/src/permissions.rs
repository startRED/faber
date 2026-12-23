//! Shared working-folder decisions and OS sandbox configuration. Unsupported shell syntax fails closed.

use serde_json::{Map, Value, json};
use std::path::{Component, Path, PathBuf};

/// Pure risk classification using link facts from admission, not a sandbox or an execution hook.
#[expect(clippy::too_many_arguments, reason = "Admission supplies filesystem facts to keep classification free of I/O.")]
pub fn plan_boundary(
    root: &str,
    cwd: &str,
    data: &[String],
    credentials: &[String],
    in_copy: bool,
    tool: &str,
    input: &Value,
    through_link: bool,
) -> (crate::model::PlanSize, Option<&'static str>) {
    use crate::model::PlanSize::{Normal, Risky, Small};
    if through_link {
        return (Risky, Some("outside"));
    }
    let windows = cfg!(windows) || root.as_bytes().get(1) == Some(&b':') || cwd.as_bytes().get(1) == Some(&b':');
    if !windows && [root, cwd, input["cwd"].as_str().unwrap_or(cwd)].iter().any(|raw| raw.contains('\\')) {
        return (Risky, Some("outside"));
    }
    let normalize = |raw: &str| {
        let text = raw.replace('\\', "/");
        let text = match text.strip_prefix("//?/").or_else(|| text.strip_prefix("//./")) {
            Some(rest) if rest.get(..4).is_some_and(|head| head.eq_ignore_ascii_case("unc/")) => format!("//{}", &rest[4..]),
            Some(rest) => rest.to_string(),
            None => text,
        };
        let mut text = if cfg!(windows) { text.to_lowercase() } else { text };
        while text.ends_with('/') && text.len() > 1 && !(text.len() == 3 && text.as_bytes()[1] == b':') {
            text.pop();
        }
        text
    };
    let root = normalize(root);
    let cwd = normalize(input["cwd"].as_str().unwrap_or(cwd));
    let path = |raw: &str| {
        let text = normalize(raw);
        let resolved = if absolute(&text) {
            let (base, tail) = text.split_once('/').unwrap_or((&text, ""));
            let p = resolve(base, tail);
            if p.is_empty() {
                "/".to_string()
            } else if p.ends_with(':') {
                format!("{p}/")
            } else if text.starts_with("//") {
                format!("/{p}")
            } else {
                p
            }
        } else {
            resolve(&cwd, &text)
        };
        normalize(&resolved)
    };
    let boundary = |raw: &str| {
        // On Unix a backslash is a filename character, not a separator the native probe can resolve.
        if !windows && raw.contains('\\') {
            return (Risky, Some("outside"));
        }
        let p = path(raw);
        let relative = if inside(&p, &root) { p[root.trim_end_matches('/').len()..].trim_start_matches('/') } else { &p };
        if !relative.is_empty() && (secret(Path::new(relative), true) || relative.split('/').any(credential_piece))
            || credentials.iter().any(|r| inside(&p, &normalize(r)))
        {
            (Risky, Some("credentials"))
        } else if data.iter().any(|r| inside(&p, &normalize(r))) && !(in_copy && inside(&p, &root)) {
            (Risky, Some("data"))
        } else if raw.contains("::")
            || raw.starts_with('\\')
            || raw.starts_with("//")
            || root.as_bytes().get(1) == Some(&b':') && raw.starts_with('/')
            || windows && raw.replace('\\', "/").split('/').any(|s| ![".", ".."].contains(&s) && s != s.trim_end_matches(['.', ' ']))
            || raw.contains(':')
                && !(raw.as_bytes().get(1) == Some(&b':')
                    && raw.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                    && raw.as_bytes().get(2).is_some_and(|b| b"/\\".contains(b))
                    && !raw[2..].contains(':'))
            || p.split('/').any(|s| s.contains('~'))
            || raw.starts_with("/cygdrive/")
            || raw.as_bytes().first() == Some(&b'/')
                && raw.as_bytes().get(1).is_some_and(u8::is_ascii_alphabetic)
                && raw.as_bytes().get(2) == Some(&b'/')
        {
            (Risky, Some("outside"))
        } else if !inside(&p, &root) || raw.starts_with(['~', '$', '%']) {
            (Normal, Some("outside"))
        } else {
            (Small, None)
        }
    };
    let mut demand = boundary(&cwd);
    let mut check = |raw: &str| {
        let found = boundary(raw);
        if found.0 > demand.0 {
            demand = found;
        }
    };
    let shell = ["Bash", "PowerShell", "command", "item/commandExecution/requestApproval"].contains(&tool);
    if shell {
        let Some(args) = input.as_str().or_else(|| input["command"].as_str()).filter(|s| !s.contains('\\')).and_then(|s| words(s, true))
        else {
            return (Risky, Some("unknown"));
        };
        let program = args[0].to_ascii_lowercase();
        if (["git", "gh"].contains(&program.as_str())
            && args.iter().any(|a| ["push", "release", "publish", "reset", "clean", "rebase"].contains(&a.as_str())))
            || (["npm", "pnpm", "yarn", "cargo", "dotnet"].contains(&program.as_str()) && args.iter().any(|a| a == "publish"))
            || ["curl", "wget", "scp", "rsync"].contains(&program.as_str())
        {
            return (Risky, Some("publish"));
        }
        let delete = ["rm", "rmdir", "unlink", "remove-item", "del"].contains(&program.as_str());
        let read = ["cat", "type", "get-content", "ls", "pwd", "rg", "grep", "head", "tail"].contains(&program.as_str());
        // Repository configuration can run helpers even for status or diff. No overrides are forced by this layer.
        // shortcut: only literal operands of known commands; scripts, wrappers and unknown flags require a risky contract.
        if !(read || delete) {
            return (Risky, Some("unknown"));
        }
        let flags: &[&str] = match program.as_str() {
            "grep" => &["-n", "-l", "-a", "-r", "--recursive"],
            "rg" => &["-n", "-l", "-a"],
            "ls" if tool == "PowerShell" || windows && tool != "Bash" => &[],
            "ls" => &["-n", "-l", "-a", "-r", "-f", "--recursive"],
            _ => &[
                "-n",
                "-l",
                "-a",
                "-r",
                "-f",
                "-rf",
                "-fr",
                "--recursive",
                "--force",
                "-Recurse",
                "-Force",
                "-LiteralPath",
                "-Path",
                "--no-pager",
                "--no-ext-diff",
            ],
        };
        let mut options = true;
        for arg in args.iter().skip(1) {
            if options && arg == "--" {
                options = false;
            } else if options && arg.starts_with('-') {
                if !flags.contains(&arg.as_str()) {
                    return (Risky, Some("unknown"));
                }
            } else {
                if delete && (path(arg) == root || path(arg).split('/').any(|p| p.eq_ignore_ascii_case(".git"))) {
                    return (Risky, Some("delete"));
                }
                check(arg);
            }
        }
        if delete {
            if !in_copy || demand.0 > Small {
                return (Risky, Some("delete"));
            }
            return (Small, None);
        }
    } else if ["file", "fileChange", "item/fileChange/requestApproval"].contains(&tool) {
        let changes = input.get("changes").unwrap_or(input);
        let Some(list) = changes.as_array() else {
            return (Risky, Some("unknown"));
        };
        if list.is_empty() {
            return (Risky, Some("unknown"));
        }
        for change in list {
            let Some(raw) = change["path"].as_str() else {
                return (Risky, Some("unknown"));
            };
            let kind = change["kind"].as_str().or_else(|| change["kind"]["type"].as_str());
            if !matches!(kind, Some("add" | "update" | "delete")) {
                return (Risky, Some("unknown"));
            }
            let found = boundary(raw);
            if path(raw).split('/').any(|p| p.eq_ignore_ascii_case(".git")) {
                return (Risky, Some("unknown"));
            }
            if kind == Some("delete") && (!in_copy || found.0 > Small || path(raw) == root) {
                return (Risky, Some("delete"));
            }
            if change["kind"].get("movePath").is_some() || change["kind"].get("move_path").is_some() {
                return (Risky, Some("unknown"));
            }
            if found.0 > demand.0 {
                demand = found;
            }
        }
    } else if ["Read", "Glob", "Grep", "LS", "Write", "Edit", "MultiEdit", "NotebookEdit"].contains(&tool) {
        let raw = ["file_path", "path", "notebook_path"].iter().find_map(|k| input[*k].as_str());
        let Some(raw) = raw.or_else(|| ["Glob", "Grep", "LS"].contains(&tool).then_some(".")) else {
            return (Risky, Some("unknown"));
        };
        check(raw);
        if tool == "Glob" {
            return (Risky, Some("unknown"));
        }
        if ["Write", "Edit", "MultiEdit", "NotebookEdit"].contains(&tool) && path(raw).split('/').any(|p| p.eq_ignore_ascii_case(".git")) {
            return (Risky, Some("unknown"));
        }
    } else {
        return (Risky, Some("unknown"));
    }
    demand
}

/// Literal path candidates shared with the engine's existing-link probe; never includes file contents.
pub fn plan_paths(cwd: &str, tool: &str, input: &Value) -> Vec<String> {
    let cwd = input["cwd"].as_str().unwrap_or(cwd);
    let mut paths = vec![cwd.to_string()];
    if ["Bash", "PowerShell", "command", "item/commandExecution/requestApproval"].contains(&tool) {
        if let Some(args) = input.as_str().or_else(|| input["command"].as_str()).and_then(|s| words(s, true)) {
            let mut options = true;
            paths.extend(
                args.iter()
                    .skip(1)
                    .filter(|s| {
                        if options && *s == "--" {
                            options = false;
                            false
                        } else {
                            !options || !s.starts_with('-')
                        }
                    })
                    .cloned(),
            );
            let program = args[0].to_ascii_lowercase();
            if program == "ls" && paths.len() == 1 || ["rg", "grep"].contains(&program.as_str()) && paths.len() < 3 {
                paths.push(".".into());
            }
        }
    } else if ["file", "fileChange", "item/fileChange/requestApproval"].contains(&tool) {
        if let Some(changes) = input.get("changes").unwrap_or(input).as_array() {
            paths.extend(changes.iter().filter_map(|c| c["path"].as_str()).map(str::to_string));
        }
    } else {
        let base = ["file_path", "path", "notebook_path"].iter().find_map(|k| input[*k].as_str()).unwrap_or(".");
        paths.push(base.to_string());
    }
    paths
}

/// Reject network names before I/O; inspect literal path prefixes, never directory contents.
pub fn plan_probe(
    cwd: &str,
    tool: &str,
    input: &Value,
    mut linked: impl FnMut(&Path) -> std::io::Result<crate::model::PlanSize>,
) -> (crate::model::PlanSize, Option<&'static str>) {
    use crate::model::PlanSize::{Normal, Risky, Small};
    let candidates = plan_paths(cwd, tool, input);
    let cwd = Path::new(input["cwd"].as_str().unwrap_or(cwd));
    if candidates.len() > 64
        || candidates.iter().any(|raw| {
            let path = cwd.join(raw);
            raw.starts_with("//")
                || raw.starts_with('\\')
                || path.components().count() > 64
                || matches!(path.components().next(), Some(Component::Prefix(p))
                    if !matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)))
        })
    {
        return (Risky, Some("outside"));
    }
    let shell_args = if ["Bash", "PowerShell", "command", "item/commandExecution/requestApproval"].contains(&tool) {
        input.as_str().or_else(|| input["command"].as_str()).and_then(|s| words(s, true))
    } else {
        None
    };
    let program = shell_args.as_ref().map(|args| args[0].to_ascii_lowercase()).unwrap_or_default();
    let search = ["Grep", "Glob", "LS"].contains(&tool) || ["rg", "grep", "ls", "find", "get-childitem"].contains(&program.as_str());
    let delete = ["rm", "rmdir", "unlink", "remove-item", "del"].contains(&program.as_str());
    let mut probes = 0;
    let mut demand = (Small, None);
    for raw in &candidates {
        let path = cwd.join(raw);
        let mut prefix = PathBuf::new();
        for component in path.components() {
            if component == Component::ParentDir {
                prefix.pop();
                continue;
            }
            prefix.push(component);
            if matches!(component, Component::Prefix(_)) {
                continue;
            }
            if probes == 64 {
                return (Risky, Some("outside"));
            }
            probes += 1;
            let found = match linked(&prefix) {
                Ok(Risky) => return (Risky, Some("outside")),
                Ok(Normal) => (Normal, Some("unknown")),
                Ok(Small) => (Small, None),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (Small, None),
                Err(_) => return (Risky, Some("unknown")),
            };
            if found.0 > demand.0 {
                demand = found;
            }
        }
    }
    // shortcut: directory searches/deletes are unclassifiable (read many files); defer scanning to task 952.
    if search || delete {
        let start = if ["rg", "grep"].contains(&program.as_str()) { 2 } else { 1 };
        let targets = &candidates[start.min(candidates.len())..];
        if targets.len() != 1 || !cwd.join(&targets[0]).is_file() {
            return (Risky, Some("unknown"));
        }
    }
    if ["file", "fileChange", "item/fileChange/requestApproval"].contains(&tool)
        && input.get("changes").unwrap_or(input).as_array().is_some_and(|changes| {
            changes.iter().any(|change| {
                let kind = change["kind"].as_str().or_else(|| change["kind"]["type"].as_str());
                kind == Some("delete") && !change["path"].as_str().is_some_and(|raw| cwd.join(raw).is_file())
            })
        })
    {
        return (Risky, Some("unknown"));
    }
    demand
}

/// A fresh name prevents a project's lower-priority settings from adding grants to the host profile.
pub fn sandbox_config(root: &Path, writable: bool) -> Map<String, Value> {
    let id = format!("faber-{}", uuid::Uuid::new_v4().simple());
    let mut profile = json!({ "extends": ":workspace", "filesystem": {
        ":root": "deny", ":minimal": "read", ":tmpdir": "deny", ":slash_tmp": "deny", "glob_scan_max_depth": 3,
        "~/.claude": "deny", "~/.codex": "deny", "~/.gemini": "deny", "~/.ssh": "deny", "~/.aws": "deny",
        "~/.claude.json": "deny", "~/.git-credentials": "deny", "~/.npmrc": "deny", "~/.config/gh": "deny",
        "~/AppData/Roaming/GitHub CLI": "deny", "~/.docker": "deny", "~/.azure": "deny", "~/.kube": "deny",
        ":workspace_roots": { ".": if writable { "write" } else { "read" }, ".git": "read", ".mcp.json": "read",
            ".claude": "deny", ".codex": "deny", ".gemini": "deny", ".ssh": "deny", ".aws": "deny",
            "**/*updater.key*": "deny", "**/.claude.json": "deny", "**/.git-credentials": "deny", "**/.npmrc": "deny",
            "**/hosts.yml": "deny", "**/credentials.toml": "deny", ".env": "deny", ".env.local": "deny",
            ".env.production": "deny", ".env.*.local": "deny" }
    }, "network": { "enabled": false } });
    for name in [".credentials.json", "credentials.json", "auth.json"] {
        profile["filesystem"][":workspace_roots"][format!("**/{name}")] = "deny".into();
    }
    protect_data(&mut profile, root);
    if root.is_absolute() {
        let mut dirs = vec![root.to_path_buf()];
        let mut left = 10_000usize;
        'scan: while let Some(dir) = dirs.pop() {
            let entries = std::fs::read_dir(&dir).ok();
            if left == 0 || entries.is_none() {
                // A partial scan must not grant writes around unknown repository metadata.
                profile["filesystem"][":workspace_roots"]["."] = "read".into();
                break;
            }
            left -= 1;
            for entry in entries.unwrap() {
                let Ok(entry) = entry else {
                    profile["filesystem"][":workspace_roots"]["."] = "read".into();
                    break 'scan;
                };
                let path = entry.path();
                let Some(relative) = path.strip_prefix(root).ok().and_then(Path::to_str) else {
                    profile["filesystem"][":workspace_roots"]["."] = "read".into();
                    break 'scan;
                };
                if entry.file_name().to_string_lossy().trim_end_matches(['.', ' ']).eq_ignore_ascii_case(".git") {
                    profile["filesystem"][":workspace_roots"][relative.replace('\\', "/")] = "read".into();
                } else if !secret(&path, true) {
                    let Ok(kind) = entry.file_type() else {
                        profile["filesystem"][":workspace_roots"]["."] = "read".into();
                        break 'scan;
                    };
                    if kind.is_dir() && !kind.is_symlink() {
                        dirs.push(path);
                    }
                }
            }
        }
    }
    let mut config = json!({ "default_permissions": id, format!("permissions.{id}"): profile,
        "web_search": "disabled", "sandbox_workspace_write.network_access": false, "sandbox_workspace_write.writable_roots": [], "allow_login_shell": false,
        "shell_environment_policy.set": child_env(root), "shell_environment_policy.ignore_default_excludes": false
    })
    .as_object()
    .unwrap()
    .clone();
    if cfg!(windows) {
        config.insert("windows.sandbox".into(), "mxc".into());
    }
    config
}

fn protect_data(profile: &mut Value, root: &Path) {
    let root = normal(&root.canonicalize().unwrap_or_else(|_| root.to_path_buf()).to_string_lossy());
    let profiles = crate::store::Store::profile_data_roots();
    for data in &profiles {
        let choice = data.with_file_name(crate::storage::CHOICE_FILE);
        profile["filesystem"][unified(&choice.to_string_lossy())] = "read".into();
    }
    for data in profiles.into_iter().chain(connected_external_roots()) {
        let data = unified(&data.to_string_lossy());
        profile["filesystem"][&data] = "read".into();
        // A more specific workspace grant must not reopen a project nested in the data folder.
        if inside(&root, &normal(&data)) {
            profile["filesystem"][":workspace_roots"]["."] = "read".into();
        }
        for (alias, path) in [(":tmpdir", std::env::temp_dir()), (":slash_tmp", PathBuf::from("/tmp"))] {
            let path = path.canonicalize().unwrap_or(path);
            if profile["filesystem"][alias] != "deny" && inside(&normal(&path.to_string_lossy()), &normal(&data)) {
                profile["filesystem"][alias] = "read".into();
            }
        }
    }
}

fn connected_external_roots() -> impl Iterator<Item = PathBuf> {
    crate::store::Store::external_data_roots().into_iter().filter(|path| std::fs::symlink_metadata(path).is_ok())
}

/// Keep guarded modes' disk reads and native approvals, adding only the Store's write exclusion.
/// Marks each path read-only in the sandbox profile a config names (`default_permissions`), so writes there fail for commands
/// too. Item 10 (decided 2026-11-13): the person's "never touch" rules.
pub fn keep_read_only(config: &mut Map<String, Value>, paths: &[PathBuf]) {
    let Some(id) = config.get("default_permissions").and_then(Value::as_str).map(str::to_owned) else { return };
    let Some(profile) = config.get_mut(&format!("permissions.{id}")) else { return };
    for path in paths {
        let path = path.canonicalize().unwrap_or_else(|_| path.clone());
        profile["filesystem"][unified(&path.to_string_lossy())] = "read".into();
    }
}

pub fn data_sandbox_config(root: &Path, writable: bool) -> Map<String, Value> {
    let id = format!("faber-{}", uuid::Uuid::new_v4().simple());
    let mut profile = json!({ "extends": ":workspace", "filesystem": {
        ":root": "read", ":workspace_roots": { ".": if writable { "write" } else { "read" } }
    } });
    if !writable {
        profile["filesystem"][":tmpdir"] = "read".into();
        profile["filesystem"][":slash_tmp"] = "read".into();
    }
    protect_data(&mut profile, root);
    json!({ "default_permissions": id, format!("permissions.{id}"): profile }).as_object().unwrap().clone()
}

/// Use only for the verified launch folder of an attached copy on Windows MXC. Call off the engine lock.
pub fn managed_copy_config(root: &Path, writable: bool) -> Option<Map<String, Value>> {
    let id = format!("faber-{}", uuid::Uuid::new_v4().simple());
    let access = if writable { "write" } else { "read" };
    // Default deny lets MXC enter the granted copy without opening its parent or freezing the set of sibling names.
    let mut profile = json!({"filesystem": {
        ":root": "deny", ":minimal": "read", ":tmpdir": "deny", ":slash_tmp": "deny",
        unified(&root.to_string_lossy()): access,
        ":workspace_roots": {".git": "read", ".mcp.json": "read", ".faber/verify.local.json": "read",
            ".claude": "deny", ".codex": "deny", ".gemini": "deny", ".ssh": "deny", ".aws": "deny"}
    }});
    unlinked_tree(root, 100_000, |path, relative| {
        if secret(relative, true) {
            if relative.parent().is_some_and(|parent| !parent.as_os_str().is_empty() && secret(parent, true)) {
                return;
            }
            profile["filesystem"][unified(&path.to_string_lossy())] = "deny".into();
            if let Some(first) = relative.components().next() {
                let ancestor = unified(&root.join(first).to_string_lossy());
                profile["filesystem"].as_object_mut().expect("filesystem profile").entry(ancestor).or_insert("read".into());
            }
        } else if relative.file_name().is_some_and(|name| name.to_string_lossy().trim_end_matches(['.', ' ']).eq_ignore_ascii_case(".git"))
        {
            profile["filesystem"][unified(&path.to_string_lossy())] = "read".into();
        }
    })?;
    let config = json!({"default_permissions": id, format!("permissions.{id}"): profile, "allow_login_shell": false});
    config.as_object().cloned()
}

/// The tools that only read or ask, never write.
const READS: [&str; 6] = ["Read", "Glob", "Grep", "LS", "AskUserQuestion", "ExitPlanMode"];
const SHELLS: [&str; 3] = ["Bash", "PowerShell", "item/commandExecution/requestApproval"];

/// A command line that only prints the folder or reads files (`pwd`, `cat`, `type`, `Get-Content`, `ls` without options).
fn plain_read(tool: &str, input: &Value) -> bool {
    if !SHELLS.contains(&tool) {
        return false;
    }
    let command = input.as_str().or_else(|| input["command"].as_str()).unwrap_or_default();
    words(&command.replace("\\\\?\\", ""), true).is_some_and(|args| {
        let program = args[0].to_ascii_lowercase();
        (program == "pwd" && args.len() == 1)
            || (["cat", "type", "get-content", "ls"].contains(&program.as_str()) && args.iter().skip(1).all(|arg| !arg.starts_with('-')))
    })
}

/// Item 10 (decided 2026-11-13): does this request write or run something naming a path of the person's "never touch" rules?
/// Reads and the plain reading commands pass. The engine refuses such a request wherever it sees one; the file tools are also
/// refused by Claude Code's own deny rules, and Codex's guarded sandboxes keep the paths read-only. Best effort for a command
/// line, as `touches_credentials` says.
pub fn names_protected(tool: &str, input: &Value, cwd: Option<&str>, paths: &[PathBuf]) -> bool {
    if paths.is_empty() || READS.contains(&tool) || plain_read(tool, input) {
        return false;
    }
    let text = |p: &Path| p.to_string_lossy().into_owned();
    let roots: Vec<String> = paths.iter().map(|p| normal(&p.canonicalize().map_or_else(|_| text(p), |real| text(&real)))).collect();
    let cwd = cwd.map(|c| unified(&std::fs::canonicalize(c).map_or_else(|_| c.to_string(), |p| text(&p))));
    let shell = SHELLS.contains(&tool);
    if shell && cwd.as_deref().is_some_and(|cwd| inside_any(&normal(cwd), &roots)) {
        return true;
    }
    // Only what names a target is read: a command line, a file change, or a path-shaped field. A description, a commit
    // message field, a search query or a prompt that mentions the folder's name never refuses the call.
    let targets = if shell {
        if input.is_string() || input.is_array() { input.clone() } else { input["command"].clone() }
    } else if tool == "item/fileChange/requestApproval" {
        input.clone()
    } else if ["permissions", "item/permissions/requestApproval"].contains(&tool) {
        return grants(&input["permissions"], cwd.as_deref(), &roots);
    } else {
        path_fields(input)
    };
    names(&targets, cwd.as_deref(), &roots)
}

/// Whether Codex's request for more permissions would let it write one of these paths: the path itself, a folder inside or
/// around it, or a form of grant Faber does not know (the whole disk by name, a pattern). Reading is not touching.
fn grants(asked: &Value, cwd: Option<&str>, roots: &[String]) -> bool {
    let opens = |path: &Value| {
        let Some(path) = path.as_str().map(unified).filter(|path| absolute(path)) else { return true };
        let real = std::fs::canonicalize(&path).map_or_else(|_| path.clone(), |real| real.to_string_lossy().into_owned());
        // A `..` in a path that does not exist cannot be resolved, so nobody knows what it opens.
        let unsure = real == path && path.split('/').any(|part| part == "..");
        let around = |folder: &str| roots.iter().any(|root| inside(root, &normal(folder)));
        unsure || around(&path) || around(&real) || names(&Value::String(real), cwd, roots)
    };
    let Some(files) = asked["fileSystem"].as_object() else { return !asked["fileSystem"].is_null() };
    files.iter().filter(|(kind, value)| *kind != "read" && !value.is_null()).any(|(kind, value)| match (kind.as_str(), value.as_array()) {
        ("write", Some(paths)) => paths.iter().any(opens),
        ("entries", Some(entries)) => entries
            .iter()
            .filter(|entry| entry["access"] != "read")
            .any(|entry| entry["path"]["type"] != "path" || opens(&entry["path"]["path"])),
        _ => true,
    })
}

/// The values under path-shaped keys (`file_path`, `path`, `notebook_path`, `paths`, `source`, `destination`, ... and inside
/// `edits`), wherever they sit.
fn path_fields(input: &Value) -> Value {
    let mut found = vec![];
    fn walk(value: &Value, found: &mut Vec<Value>) {
        match value {
            Value::Object(map) => {
                for (key, v) in map {
                    let key = key.to_ascii_lowercase();
                    if key.ends_with("path")
                        || key.ends_with("paths")
                        || ["source", "destination", "target", "from", "to", "file", "files", "dir", "directory"].contains(&key.as_str())
                    {
                        found.push(v.clone());
                    } else if v.is_object() || v.is_array() {
                        walk(v, found);
                    }
                }
            }
            Value::Array(items) => items.iter().for_each(|v| walk(v, found)),
            _ => {}
        }
    }
    walk(input, &mut found);
    Value::Array(found)
}

/// File reads remain available; requests naming approval records or engine-owned notes are refused in every mode.
/// Command text is best effort; Full access can bypass the refusal and change the records.
pub fn denies_data_write(mode: crate::model::Permissions, tool: &str, input: &Value, cwd: Option<&str>) -> bool {
    if READS.contains(&tool) {
        return false;
    }
    if names_record(input) {
        return true;
    }
    if mode == crate::model::Permissions::FullAccess {
        return false;
    }
    let roots = write_roots();
    if roots.is_empty() {
        return false;
    }
    let cwd = cwd.map(|c| unified(&std::fs::canonicalize(c).map_or_else(|_| c.to_string(), |p| p.to_string_lossy().into_owned())));
    let shell = SHELLS.contains(&tool);
    if plain_read(tool, input) {
        return false;
    }
    if shell && cwd.as_deref().is_some_and(|cwd| inside_any(&normal(cwd), &roots)) {
        return true;
    }
    names(input, cwd.as_deref(), &roots)
}

/// Claude Code's tools that change one file, and where each names it.
const FILE_EDITS: [(&str, &str); 4] =
    [("Edit", "file_path"), ("Write", "file_path"), ("MultiEdit", "file_path"), ("NotebookEdit", "notebook_path")];

/// Does this request change one file of the verified copy at `root`, for a session working in `cwd` there? The copy lies in
/// Faber's data, where `denies_data_write` refuses every write. The place counts as it is written and as its links lead; the
/// `.git` that ties a copy to its repository is never one of them.
pub fn edits_own_copy(root: &Path, cwd: &Path, tool: &str, input: &Value) -> bool {
    let Some(path) = FILE_EDITS.iter().find(|(name, _)| *name == tool).and_then(|(_, key)| input[*key].as_str()) else { return false };
    let Ok(real) = root.canonicalize() else { return false };
    let (real, text) = (normal(&real.to_string_lossy()), unified(path));
    // The CLI may read it as the home folder.
    if text.trim_start().starts_with('~') {
        return false;
    }
    let written = match text.split_once('/') {
        Some((drive, tail)) if absolute(&text) => resolve(drive, tail),
        _ => resolve(&unified(&cwd.to_string_lossy()), &text),
    };
    // A stream (`a.txt:x`) or a name Windows would change is no plain file.
    let plain = |rest: &str| {
        rest.split('/').all(|part| !part.is_empty() && !part.contains(':') && part.trim_end_matches(['.', ' ']) == part && part != ".git")
    };
    let own = |path: &str, folder: &str| {
        let folder = folder.trim_end_matches('/');
        path.strip_prefix(folder).and_then(|rest| rest.strip_prefix('/')).is_some_and(plain)
    };
    let root = normal(&root.to_string_lossy());
    if !own(&normal(&written), &root) && !own(&normal(&written), &real) {
        return false;
    }
    let mut place = Path::new(&written);
    let mut missing = vec![];
    loop {
        match place.canonicalize() {
            Ok(found) => {
                let found = missing.iter().rev().fold(found, |path, name| path.join(name));
                return own(&normal(&found.to_string_lossy()), &real);
            }
            // A link that leads nowhere is no missing file.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && place.symlink_metadata().is_err() => {}
            Err(_) => return false,
        }
        let (Some(name), Some(parent)) = (place.file_name(), place.parent()) else { return false };
        missing.push(name);
        place = parent;
    }
}

/// The characters of a Store's names except `own`, as a glob set: `0-9a-bd-z._-` for `c`.
fn others(own: u8) -> String {
    let mut set = String::new();
    for (first, last) in [(b'0', b'9'), (b'a', b'z')] {
        let parts = if (first..=last).contains(&own) { vec![(first, own - 1), (own + 1, last)] } else { vec![(first, last)] };
        for (from, to) in parts.into_iter().filter(|(from, to)| from <= to) {
            set.push(from.into());
            if from < to {
                set.extend(['-', to.into()]);
            }
        }
    }
    set + if own == b'-' { "._" } else { "._-" }
}

/// The deny rules that close the Store at `root` to Claude Code's file tools. `own` is the copy the session works in, in each
/// spelling: with one in this Store, they close every place but it. A deny rule takes no exception, and the CLI reads `[^a]` as `[a]` (checked with 2.1.335), so
/// each rule stands for the names that differ from the way to the copy at one character, among those a Store uses. Any other
/// name is outside the working folder: when the CLI asks about it, `denies_data_write` refuses.
pub fn store_edit_rules(root: &str, own: &[String]) -> Vec<String> {
    let whole = || ["Edit", "Write"].iter().map(|tool| format!("{tool}({}/**)", claude_rule_path(root))).collect::<Vec<_>>();
    let root_name = normal(root);
    let Some(own) = own.iter().find(|own| inside(&normal(own), &root_name)) else { return whole() };
    // Counted in folders: a lower-case name may be longer than the name.
    let own = unified(own);
    let way = own.trim_end_matches('/').split('/').skip(root_name.split('/').count()).collect::<Vec<_>>().join("/");
    if way.is_empty() || !way.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'/') {
        return whole();
    }
    let (mut rules, mut at) = (vec![], claude_rule_path(root));
    for name in way.split('/') {
        for (place, own) in name.bytes().enumerate() {
            let own = own.to_ascii_lowercase();
            rules.push(format!("Edit({at}/{}[{}]*)", "?".repeat(place), others(own)));
        }
        rules.push(format!("Edit({at}/{}?*)", "?".repeat(name.len())));
        at = format!("{at}/{name}");
    }
    // The file that ties a copy to its repository (git runs what the place it names says), in each spelling Windows opens it by.
    rules.extend([".git", ".git[. :]*", "git~*"].map(|name| format!("Edit({at}/**/{name})")));
    rules
}

/// The Stores, and the storage choice beside each profile (outside its roots): a path check also catches the choice's short
/// name or a link to it. Empty while no Store is open.
fn write_roots() -> Vec<String> {
    let mut roots: Vec<String> = crate::store::Store::data_roots().iter().map(|p| normal(&p.to_string_lossy())).collect();
    if roots.is_empty() {
        return roots;
    }
    roots.extend(
        crate::store::Store::profile_data_roots()
            .iter()
            .map(|data| normal(&data.with_file_name(crate::storage::CHOICE_FILE).to_string_lossy())),
    );
    roots
}

/// Does this request name a path inside one of `roots` (normalized), wherever it sits in the input (a path, a command line)?
fn names(value: &Value, cwd: Option<&str>, roots: &[String]) -> bool {
    match value {
        Value::String(text) => {
            let matches = |token: &str| {
                let token = unified(token);
                let path = if absolute(&token) {
                    let (base, tail) = token.split_once('/').unwrap_or((&token, ""));
                    let path = resolve(base, tail);
                    if token.starts_with("//") { format!("/{path}") } else { path }
                } else {
                    resolve(cwd.unwrap_or(""), &token)
                };
                if inside_any(&normal(&path), roots) {
                    return true;
                }
                // Resolve short names and junctions even when the requested file does not exist yet.
                if !absolute(&path) || path.starts_with("//") {
                    return false;
                }
                Path::new(&path)
                    .ancestors()
                    .find_map(|parent| match parent.canonicalize() {
                        Ok(real) => Some(inside_any(&normal(&real.to_string_lossy()), roots)),
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                        Err(_) => Some(false),
                    })
                    .unwrap_or(false)
            };
            let normalized = normal(text);
            matches(text)
                || roots.iter().any(|root| {
                    normalized.match_indices(root).any(|(at, _)| {
                        let before = &normalized[..at];
                        let after = &normalized[at + root.len()..];
                        (before.is_empty() || before.ends_with(|c: char| c.is_whitespace() || "\"'`;|&<>()=,".contains(c)))
                            && (after.is_empty()
                                || after.starts_with(|c: char| c == '/' || c.is_whitespace() || "\"'`;|&<>()=,".contains(c)))
                    })
                })
                || text.split(|c: char| c.is_whitespace() || "\"'`;|&<>()=,".contains(c)).chain(text.split(['"', '\''])).any(matches)
        }
        Value::Array(items) => items.iter().any(|v| names(v, cwd, roots)),
        Value::Object(map) => map
            .iter()
            .any(|(key, v)| !["content", "old_string", "new_string", "diff", "new_source"].contains(&key.as_str()) && names(v, cwd, roots)),
        _ => false,
    }
}

pub fn prepare_tmp(root: &Path) -> bool {
    let scratch = ".faber/tmp";
    #[cfg(windows)]
    {
        use faber_winproc::MemoryDirectory;
        use std::io::ErrorKind;
        let Some(root) = target(root, ".", false, false).map(plain) else { return false };
        let Ok(directory) = MemoryDirectory::open(&root, Path::new("")) else { return false };
        match directory.under(Path::new(scratch)) {
            Ok(_) => return true,
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(_) => return false,
        }
        if target(&root, scratch, true, true).is_none() {
            // Another command creating the same folder can fail this check for a moment; what it made, opened through
            // the checked root (no links), counts.
            return (0..8).any(|_| {
                let made = directory.under(Path::new(scratch)).is_ok();
                if !made {
                    std::thread::sleep(std::time::Duration::from_millis(2));
                }
                made
            });
        }
        // Keep the existing root in place and create only through physical, checked parents.
        let path = root.join(scratch);
        for _ in 0..2 {
            match MemoryDirectory::open_or_create(&path) {
                Ok(_) => return true,
                // Concurrent commands can create each of the two missing components first.
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
                Err(_) => return false,
            }
        }
        directory.under(Path::new(scratch)).is_ok()
    }
    #[cfg(not(windows))]
    target(root, scratch, true, true).is_some_and(|path| std::fs::create_dir_all(path).is_ok())
}

/// Canonical local roots reuse the file policy's network-link and credential guards.
pub fn working_root(root: &Path) -> Option<PathBuf> {
    let path = target(root, ".", false, false)?;
    #[cfg(windows)]
    if let Some(local) = path.to_str()?.strip_prefix("\\\\?\\") {
        return Some(PathBuf::from(local));
    }
    Some(path)
}

/// Broad personal/system roots are permitted only when the person keeps command approvals on.
pub fn unattended_root(root: &Path) -> Option<PathBuf> {
    let root = working_root(root)?;
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let mut system: Vec<PathBuf> = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "APPDATA", "LOCALAPPDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .collect();
    if cfg!(windows)
        && let Some(home) = &home
    {
        system.push(home.join("AppData"));
    }
    (!sensitive_root(&root, home.as_deref(), &system)).then_some(root)
}

fn sensitive_root(root: &Path, home: Option<&Path>, system: &[PathBuf]) -> bool {
    let same = |a: &Path, b: &Path| {
        if cfg!(windows) {
            a.to_string_lossy().trim_start_matches("\\\\?\\").eq_ignore_ascii_case(b.to_string_lossy().trim_start_matches("\\\\?\\"))
        } else {
            a == b
        }
    };
    root.parent().is_none()
        || home.is_some_and(|home| same(root, &home.canonicalize().unwrap_or_else(|_| home.to_path_buf())))
        || system.iter().any(|dir| {
            let dir = dir.canonicalize().unwrap_or_else(|_| dir.clone());
            root.ancestors().any(|ancestor| same(ancestor, &dir))
        })
}

/// Only Faber's scratch temporary directory is disposable. Never follow a substituted link during cleanup.
pub fn clean_tmp(root: &Path) {
    let path = root.join(".faber/tmp");
    if [root.join(".faber"), path.clone()].iter().all(|p| p.symlink_metadata().is_ok_and(|m| !m.file_type().is_symlink()))
        && target(root, ".faber/tmp", true, true).is_some()
    {
        let _ = std::fs::remove_dir_all(path);
    }
}

fn inline(value: &Value) -> String {
    match value {
        Value::Object(table) => {
            format!("{{{}}}", table.iter().map(|(key, value)| format!("{}={}", literal(key), inline(value))).collect::<Vec<_>>().join(","))
        }
        Value::String(value) => literal(value),
        // Host-generated scalars are strings, booleans or integers, whose JSON syntax is also valid TOML.
        _ => value.to_string(),
    }
}

fn literal(value: &str) -> String {
    // Single-quoted TOML survives legacy PowerShell's native argument forwarding.
    if !value.contains(['\'', '\n', '\r']) {
        return format!("'{value}'");
    }
    // It drops the double quotes this one needs; a space written so cannot split the option there (`shell_line`).
    json!(value).to_string().replace(' ', "\\u0020")
}

/// One word of a command line. PowerShell also ends a quoted text at the curly quotes, which a file name may hold.
fn quoted(value: &str, powershell: bool) -> String {
    if !powershell {
        return format!("'{}'", value.replace('\'', "'\\''"));
    }
    let mut out = String::from("'");
    for ch in value.chars() {
        out.extend(std::iter::repeat_n(ch, if "'\u{2018}\u{2019}\u{201a}\u{201b}".contains(ch) { 2 } else { 1 }));
    }
    out + "'"
}

/// The line the CLI's own shell runs, outside the sandbox, to start `command` inside it. Windows PowerShell 5.1 passes a double
/// quote on bare, so a sandbox option with a space inside such quotes would arrive as several; `literal` writes none.
fn shell_line(command: &[String], powershell: bool) -> Option<String> {
    let splits = |arg: &String| arg.split('"').skip(1).step_by(2).any(|quoted| quoted.contains(char::is_whitespace));
    if powershell && command.iter().take_while(|arg| *arg != "--").any(splits) {
        return None;
    }
    let line = command.iter().map(|arg| quoted(arg, powershell)).collect::<Vec<_>>().join(" ");
    Some(format!("{}{line}", if powershell { "& " } else { "" }))
}

/// What the check for linked files does with one entry of the Store.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Look {
    /// A linked file, a link or a junction refuses the command.
    Check,
    /// In a working copy: the person's own files, where links and junctions are ordinary. Only a linked file refuses.
    CheckFiles,
    /// A working copy, which may be a link to a folder on another drive. The place it leads to is denied and checked too.
    Copy,
    /// One piece of evidence, which may be a link as well: only the place a link leads to is denied.
    Evidence,
    /// Not looked at. The path rule still denies it.
    Skip,
}

/// The parts of `tools` that hold downloaded files, linked to each other by design. Each launch checks their digests; a
/// second name an unsandboxed program planted in a project before could still change one while a session uses it. The
/// records beside them (where a tool lives, what is on) are checked like the rest of the Store.
const CATALOG_FILES: [&str; 7] = ["kits", "plugin", "plugins", "servers", "runtimes", "runtime-pins", "disabled"];
/// What a CLI, git or a package manager obeys at the top of a working copy.
const COPY_RULES: [&str; 21] = [
    ".git",
    ".claude",
    ".codex",
    ".agents",
    ".agent",
    "_agents",
    "_agent",
    ".gemini",
    ".faber",
    ".cargo",
    ".mcp.json",
    "claude.md",
    "claude.local.md",
    "agents.md",
    "agents.override.md",
    "gemini.md",
    ".npmrc",
    ".yarnrc",
    ".yarnrc.yml",
    "bunfig.toml",
    "pnpm-workspace.yaml",
];

/// A long-used Store holds hundreds of thousands of files, nearly all of them project files in working copies, pages of old
/// tool output (which refuse a linked file when read) and catalog downloads. Looking at each one refused every approved
/// command, so only what holds a say is looked at, and any folder not named here.
fn look(relative: &Path) -> Look {
    let parts: Vec<String> = relative.components().map(|part| part.as_os_str().to_string_lossy().to_lowercase()).collect();
    match parts.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        // Evidence that agents and people leave there. Faber only counts its size.
        ["reports", _] => Look::Evidence,
        ["child-transcripts" | "reports", _, ..] => Look::Skip,
        ["copies", _] => Look::Copy,
        ["tools", folder, _, ..] if CATALOG_FILES.contains(&folder) => Look::Skip,
        // Snapshots being built and folders being thrown away, and the old place of tools moved to another drive.
        ["tools", folder, _, ..] if [".kit-staging-", ".staging-", ".trash-"].iter().any(|start| folder.starts_with(start)) => Look::Skip,
        ["storage-move", folder, _, ..] if folder == "old" || folder.starts_with(".removing-") => Look::Skip,
        // Check logs and evidence, not rules.
        ["copies", _, ".faber", "verify" | "tmp", ..] => Look::Skip,
        // A tool put aside keeps its record beside its files.
        ["tools", "removed" | "replacements", _, name, ..] if name != "state.json" => Look::Skip,
        ["copies", _, name, ..] if !COPY_RULES.contains(&name) => Look::Skip,
        ["copies", _, _, ..] => Look::CheckFiles,
        _ => Look::Check,
    }
}

// Path rules cannot protect a preexisting hardlink outside the Store. An incomplete scan grants nothing.
/// Returns the real places of the working copies and evidence that are links: the path rule must deny those as well.
fn unlinked_store(data: &Path) -> Option<Vec<PathBuf>> {
    let mut linked = vec![];
    scan_unlinked(data, 100_000, look, &mut linked, |_, _| {})?;
    for (name, place) in &linked {
        scan_unlinked(place, 100_000, |relative| look(&name.join(relative)), &mut vec![], |_, _| {})?;
    }
    Some(linked.into_iter().map(|(_, place)| place).collect())
}

fn unlinked_tree(data: &Path, left: usize, inspect: impl FnMut(&Path, &Path)) -> Option<()> {
    scan_unlinked(data, left, |_| Look::Check, &mut vec![], inspect)
}

fn scan_unlinked(
    data: &Path,
    mut left: usize,
    look: impl Fn(&Path) -> Look,
    linked: &mut Vec<(PathBuf, PathBuf)>,
    mut inspect: impl FnMut(&Path, &Path),
) -> Option<()> {
    use std::io::ErrorKind::NotFound;
    let mut pending = vec![data.to_path_buf()];
    let mut files = vec![];
    while let Some(dir) = pending.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            // Gone since it was listed: Faber and the webview replace their files at any moment.
            Err(error) if error.kind() == NotFound && dir != data => continue,
            Err(_) => return None,
        };
        for entry in entries {
            let entry = entry.ok()?;
            let path = entry.path();
            let relative = path.strip_prefix(data).ok()?;
            let look = look(relative);
            if look == Look::Skip {
                continue;
            }
            left = left.checked_sub(1)?;
            let meta = match entry.metadata() {
                Ok(meta) => meta,
                Err(error) if error.kind() == NotFound => continue,
                Err(_) => return None,
            };
            #[cfg(windows)]
            let junction = std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0;
            #[cfg(not(windows))]
            let junction = false;
            if meta.is_symlink() || junction {
                match look {
                    Look::CheckFiles => continue,
                    Look::Copy | Look::Evidence => {
                        // A share that does not answer would hold the conversation; its Stop too.
                        #[cfg(windows)]
                        if !local_links(&path, &probe_link, 40) {
                            return None;
                        }
                        match path.canonicalize() {
                            // The profile reads these as patterns, which would not deny the place itself.
                            Ok(place) if place.to_str().is_none_or(|text| text.contains(['*', '[', ']', '{', '}'])) => return None,
                            Ok(place) => linked.push((relative.to_path_buf(), place)),
                            // Evidence that is gone matters to nothing. A copy could be put there later, so it refuses.
                            Err(error) if error.kind() == NotFound && look == Look::Evidence => {}
                            Err(_) => return None,
                        }
                        continue;
                    }
                    _ => return None,
                }
            }
            if look == Look::Evidence {
                continue;
            }
            inspect(&path, relative);
            if meta.is_dir() {
                pending.push(path);
                continue;
            }
            files.push(path);
        }
    }
    alone(&files).then_some(())
}

/// Whether each file has a single name. Windows answers that only by opening the file, about a quarter of a millisecond
/// each: one after the other, a long-used Store took two seconds for every approved command.
fn alone(files: &[PathBuf]) -> bool {
    let one = |path: &PathBuf| match faber_winproc::unlinked(path) {
        Ok(alone) => alone,
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    };
    if files.len() < 256 {
        return files.iter().all(one);
    }
    let threads = std::thread::available_parallelism().map_or(1, |cores| cores.get().min(8));
    std::thread::scope(|scope| {
        let parts: Vec<_> = files.chunks(files.len().div_ceil(threads)).map(|part| scope.spawn(move || part.iter().all(one))).collect();
        // A thread that failed grants nothing.
        parts.into_iter().all(|part| part.join().unwrap_or(false))
    })
}

/// The folders of `path` (the `PATH` variable) a command in a copy may read, so the person's Node or Python starts from wherever
/// it is installed. A copy's sandbox reads nothing else beyond Windows and Program Files. Only a folder that holds programs
/// counts: never a drive, a network share, one that lies in a repository or holds a secret, one that holds or lies in one of
/// `keep_out`, or one that holds one of `homes` (the person's folder and where programs keep their data).
fn program_folders(path: &std::ffi::OsStr, homes: &[String], keep_out: &[String]) -> Vec<String> {
    let programs = |dir: &Path| {
        let names: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|entry| entry.path()).collect();
        names.iter().any(|file| file.extension().is_some_and(|ext| ["exe", "cmd", "bat"].iter().any(|kind| ext.eq_ignore_ascii_case(kind))))
            // The public certificates PHP and others keep beside their program.
            && !names.iter().any(|file| secret(file, true) && !file.ends_with("cacert.pem"))
    };
    let mut found: Vec<String> = vec![];
    for folder in std::env::split_paths(path).filter(|folder| folder.is_absolute()).take(200) {
        let Ok(real) = folder.canonicalize() else { continue };
        let text = unified(&real.to_string_lossy());
        let name = normal(&text);
        if !name.starts_with("//")
            && name.split('/').filter(|part| !part.is_empty()).count() > 1
            && !text.contains('\'')
            && !homes.iter().any(|home| inside(home, &name))
            && !secret(&real, true)
            && !keep_out.iter().any(|kept| inside(kept, &name) || inside(&name, kept))
            && !found.iter().any(|known| inside(&name, &normal(known)))
            && programs(&real)
            // The person's own folder may be a repository of settings; what lies above it says nothing.
            && !real.ancestors().take_while(|dir| !homes.contains(&normal(&dir.to_string_lossy()))).any(|dir| dir.join(".git").exists())
        {
            found.push(text);
        }
    }
    found.truncate(64);
    found
}

/// A place as it is written and as it resolves, for comparing with resolved paths.
fn spellings(path: &str) -> Vec<String> {
    std::iter::once(normal(path)).chain(std::fs::canonicalize(path).map(|real| normal(&real.to_string_lossy()))).collect()
}

/// What runs ahead of a guarded PowerShell script, on its first line: accents, plain error text and no progress records reach the
/// agent as they are, since no console is there to set them.
const POWERSHELL_OUTPUT: &str = "try{$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)}catch{};\
     $ProgressPreference='SilentlyContinue';if($PSStyle){$PSStyle.OutputRendering='PlainText'};";

/// A script with that ahead of it, unless it opens with a statement PowerShell takes only as the first one.
fn powershell_script(command: &str) -> String {
    let mut code = command.trim_start();
    while let Some(after) = if code.starts_with("<#") {
        code.split_once("#>")
    } else {
        code.starts_with('#').then(|| code.split_once('\n').unwrap_or_default())
    } {
        code = after.1.trim_start();
    }
    let code: String = code.chars().take(200).filter(|c| !c.is_whitespace()).collect::<String>().to_ascii_lowercase();
    let must_lead =
        ["param(", "usingnamespace", "usingmodule", "usingassembly", "[cmdletbinding"].iter().any(|word| code.starts_with(word));
    if must_lead { command.into() } else { format!("{POWERSHELL_OUTPUT}{command}") }
}

/// The real place of a shell. The Microsoft Store's PowerShell is an alias Windows starts but does not open, so it stands for
/// itself; a link that leads nowhere does not.
fn shell_path(shell: &Path, powershell: bool) -> Option<PathBuf> {
    match shell.canonicalize() {
        Ok(real) => Some(plain(real)),
        Err(_) => (powershell && shell.symlink_metadata().is_ok_and(|file| file.is_file())).then(|| shell.to_path_buf()),
    }
}

/// A guarded command can read normal files and write its project, but cannot read or write any Store root.
pub fn guarded_command_argv(
    root: &Path,
    mode: crate::model::Permissions,
    tool: &str,
    input: &Value,
    sandbox: Option<&crate::cli::Cli>,
    resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>,
) -> Option<Vec<String>> {
    guarded_argv(root, mode, tool, input, sandbox, resolve, None)
}

fn guarded_argv(
    root: &Path,
    mode: crate::model::Permissions,
    tool: &str,
    input: &Value,
    sandbox: Option<&crate::cli::Cli>,
    resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>,
    copy: Option<(&Path, &[PathBuf])>,
) -> Option<Vec<String>> {
    let cli = sandbox?;
    if !mode.guarded() || !["Bash", "PowerShell"].contains(&tool) || !cli.prefix.is_empty() || !Path::new(&cli.command).is_absolute() {
        return None;
    }
    let root = working_root(root)?.canonicalize().ok()?;
    let root_text = unified(root.to_str()?);
    let roots = crate::store::Store::data_roots();
    if roots.is_empty() {
        return None;
    }
    let writable = mode != crate::model::Permissions::Plan;
    let mut config = if let Some((copy, protected)) = copy {
        let name = normal(&root_text);
        let stores: Vec<_> = roots.iter().map(|path| normal(&path.to_string_lossy())).collect();
        if !cfg!(windows)
            || copy.canonicalize().ok()? != root
            || !inside_any(&name, &stores)
            || stores.iter().any(|data| inside(data, &name))
        {
            return None;
        }
        let mut config = managed_copy_config(&root, writable)?;
        let sign_ins = relocated_credentials(&|name| std::env::var(name).ok()).into_iter().flat_map(|(path, _)| spellings(&path));
        let keep_out: Vec<_> = stores.iter().flat_map(|store| spellings(store)).chain(sign_ins).collect();
        let homes: Vec<_> = ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "TEMP"]
            .iter()
            .filter_map(|name| std::env::var(name).ok())
            .flat_map(|home| spellings(&home))
            .collect();
        let programs = program_folders(&std::env::var_os("PATH").unwrap_or_default(), &homes, &keep_out);
        if let Some(profile) =
            config["default_permissions"].as_str().map(str::to_owned).and_then(|id| config.get_mut(&format!("permissions.{id}")))
        {
            for folder in programs {
                profile["filesystem"][folder] = "read".into();
            }
        }
        let protected: Vec<_> = protected
            .iter()
            .filter_map(|path| {
                if !path.is_absolute() {
                    return None;
                }
                let path_name = normal(path.to_str()?);
                if inside(&name, &path_name) {
                    return Some(root.clone());
                }
                let relative = path_name.strip_prefix(&name)?.strip_prefix('/')?;
                let first = Path::new(relative).components().next()?;
                if secret(Path::new(first.as_os_str()), true) {
                    return None;
                }
                // Keep the full branch pinned, even if the protected path already exists.
                let anchor = root.join(first);
                Some(anchor.canonicalize().ok().filter(|path| path.starts_with(&root)).unwrap_or_else(|| root.clone()))
            })
            .collect();
        keep_read_only(&mut config, &protected);
        config
    } else {
        data_sandbox_config(&root, writable)
    };
    let id = config["default_permissions"].as_str()?.to_owned();
    let profile = config.get_mut(&format!("permissions.{id}"))?;
    profile["network"] = json!({"enabled": true});
    if copy.is_none() {
        for metadata in [".claude", ".codex", ".mcp.json", ".git", ".faber/verify.local.json"] {
            profile["filesystem"][":workspace_roots"][metadata] = "read".into();
        }
        let profiles = crate::store::Store::profile_data_roots().into_iter().map(|path| (path, true));
        let external = connected_external_roots().map(|path| (path, false));
        for (data, profile_store) in profiles.chain(external) {
            // A missing, replaced or unresolvable Store never authorizes an unprotected command.
            let mut denied = vec![];
            let data = if profile_store {
                let resolved = data.canonicalize().ok()?;
                denied = unlinked_store(&resolved)?;
                resolved
            } else {
                // MXC needs a present object to check for aliases to a denied path; the resolved path (case, junctions, a
                // root swapped for a link) is what the workspace prefix below is compared with.
                data.canonicalize().unwrap_or(data)
            };
            denied.push(data);
            for data in denied {
                let data_text = unified(data.to_str()?);
                profile["filesystem"][&data_text] = "deny".into();
                if inside(&normal(&root_text), &normal(&data_text)) {
                    return None;
                } else if let Ok(relative) = data.strip_prefix(&root) {
                    // Deny its first workspace ancestor too: renaming an allowed parent bypasses a deeper path rule.
                    let first = unified(relative.components().next()?.as_os_str().to_str()?);
                    profile["filesystem"][":workspace_roots"][first] = "deny".into();
                }
            }
        }
    }
    if cfg!(windows) {
        config.insert("windows.sandbox".into(), "mxc".into());
    }
    let mut command = vec![cli.command.clone()];
    for (key, value) in config {
        command.extend(["-c".into(), format!("{key}={}", inline(&value))]);
    }
    command.extend([
        "sandbox".into(),
        "--permission-profile".into(),
        id,
        "--include-managed-config".into(),
        "-C".into(),
        root_text,
        "--".into(),
    ]);
    let powershell = tool == "PowerShell";
    // Literal project entrypoints need no shell runtime; npm's fixed launcher prefix stays inside the sandbox.
    if !powershell
        && let Some(args) = words(input["command"].as_str()?, false)
        && ["node", "python", "python3", "cargo", "npm", "pnpm", "yarn", "bun", "dotnet", "go", "git", "rg"]
            .contains(&args[0].to_ascii_lowercase().trim_end_matches(".exe"))
        && let Some(native) = resolve(&args[0])
    {
        if !Path::new(&native.command).is_absolute() {
            return None;
        }
        command.extend(std::iter::once(native.command).chain(native.prefix).chain(args.into_iter().skip(1)));
        return Some(command);
    }
    let shells = if powershell { [resolve("pwsh"), resolve("powershell")] } else { [resolve("bash"), None] };
    let shell = shells.into_iter().flatten().find_map(|shell| {
        if !shell.prefix.is_empty() || !Path::new(&shell.command).is_absolute() {
            return None;
        }
        shell_path(Path::new(&shell.command), powershell)?.to_str().map(str::to_owned)
    })?;
    // The Windows bash in System32 is a WSL launcher, not the native shell whose filesystem is sandboxed.
    if cfg!(windows) && !powershell && normal(&shell).contains("/system32/") {
        return None;
    }
    command.push(shell);
    if powershell {
        command.extend(["-NoProfile".into(), "-NonInteractive".into()]);
        if cfg!(windows) {
            command.extend(["-WindowStyle".into(), "Hidden".into()]);
        }
        command.extend(["-OutputFormat".into(), "Text".into()]);
        use base64::Engine as _;
        let script: Vec<_> = powershell_script(input["command"].as_str()?).encode_utf16().flat_map(u16::to_le_bytes).collect();
        command.extend(["-EncodedCommand".into(), base64::engine::general_purpose::STANDARD.encode(script)]);
    } else {
        command.extend(["--noprofile".into(), "--norc".into(), "-c".into()]);
        command.push(input["command"].as_str()?.into());
    }
    Some(command)
}

pub fn guarded_input(
    root: &Path,
    mode: crate::model::Permissions,
    tool: &str,
    input: &Value,
    sandbox: Option<&crate::cli::Cli>,
    resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>,
) -> Option<Value> {
    let command = guarded_command_argv(root, mode, tool, input, sandbox, resolve)?;
    wrapped_guarded_input(tool, input, command)
}

/// The caller must establish copy ownership before asking to wrap an approved command.
pub fn guarded_copy_input(
    root: &Path,
    mode: crate::model::Permissions,
    tool: &str,
    input: &Value,
    sandbox: Option<&crate::cli::Cli>,
    resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>,
    copy: (&Path, &[PathBuf]),
) -> Option<Value> {
    let command = guarded_argv(root, mode, tool, input, sandbox, resolve, Some(copy))?;
    let updated = wrapped_guarded_input(tool, input, command)?;
    // Leave space for the launcher's quoting and arguments on Windows.
    (updated["command"].as_str()?.encode_utf16().take(24_001).count() <= 24_000).then_some(updated)
}

fn wrapped_guarded_input(tool: &str, input: &Value, command: Vec<String>) -> Option<Value> {
    let mut updated = input.clone();
    updated["command"] = shell_line(&command, tool == "PowerShell")?.into();
    if updated.get("run_in_background").is_some() {
        updated["run_in_background"] = false.into();
    }
    Some(updated)
}

/// Build tools execute project code only inside an OS sandbox; never approve the original command as a fallback.
pub fn checked_input(
    root: &Path,
    tool: &str,
    input: &Value,
    sandbox: Option<&crate::cli::Cli>,
    resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>,
) -> Option<Value> {
    if denies_data_write(crate::model::Permissions::Isolated, tool, input, root.to_str()) {
        return None;
    }
    let shell = ["Bash", "PowerShell"].contains(&tool);
    let allowed = allows(root, tool, input);
    if allowed && !shell {
        return Some(input.clone());
    }
    if !shell {
        return None;
    }
    let command = command_argv(root, tool, input, sandbox, resolve)?;
    let mut updated = input.clone();
    updated["command"] = shell_line(&command, tool == "PowerShell")?.into();
    if updated.get("run_in_background").is_some() {
        updated["run_in_background"] = false.into();
    }
    Some(updated)
}

/// The same validated argv feeds both vendors' sandboxed command tools.
pub fn command_argv(
    root: &Path,
    tool: &str,
    input: &Value,
    sandbox: Option<&crate::cli::Cli>,
    resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>,
) -> Option<Vec<String>> {
    if !["Bash", "PowerShell"].contains(&tool) || denies_data_write(crate::model::Permissions::Isolated, tool, input, root.to_str()) {
        return None;
    }
    let allowed = allows(root, tool, input);
    let mut args = words(input["command"].as_str()?, false)?;
    let program = args[0].to_ascii_lowercase();
    let sub = args.get(1).map(String::as_str).unwrap_or_default();
    let build = allowed
        || match program.as_str() {
            "cargo" | "cargo.exe" => ["build", "check", "test", "clippy", "fmt", "t"].contains(&sub),
            "npm" | "pnpm" | "yarn" | "bun" => ["run", "test", "build", "ci", "install"].contains(&sub),
            "dotnet" | "go" => ["build", "test", "run"].contains(&sub),
            "ls" | "rg" | "pwd" => true,
            "node" | "python" | "python3" | "bash" => !sub.starts_with('-') && target(root, sub, false, true).is_some(),
            "pwsh" | "powershell" => {
                args.windows(2).any(|pair| pair[0].eq_ignore_ascii_case("-File") && target(root, &pair[1], false, true).is_some())
                    && !args.iter().any(|arg| ["-c", "-Command", "-EncodedCommand"].iter().any(|flag| arg.eq_ignore_ascii_case(flag)))
            }
            _ => program.starts_with("./") && target(root, &args[0], true, true).is_some(),
        };
    if !build {
        return None;
    }
    let cli = sandbox?;
    // A JavaScript launcher could execute host NODE_OPTIONS before the sandbox exists.
    if !cli.prefix.is_empty() {
        return None;
    }
    // Windows cannot execute npm's .cmd shim directly; reuse the driver's native executable resolution.
    if cfg!(windows) && ["npm", "pnpm", "yarn", "bun"].contains(&program.as_str()) {
        let native = resolve(&args[0])?;
        args = std::iter::once(native.command).chain(native.prefix).chain(args.into_iter().skip(1)).collect();
    }
    if cfg!(windows) && ["rm", "rmdir", "unlink", "remove-item"].contains(&program.as_str()) {
        let (mut flags, mut recurse, mut force, mut paths) = (true, false, false, Vec::new());
        for arg in args.iter().skip(1) {
            if flags && arg == "--" {
                flags = false;
                continue;
            }
            if flags && arg.starts_with('-') {
                recurse |= ["-r", "-rf", "-fr", "--recursive", "-Recurse"].iter().any(|flag| arg.eq_ignore_ascii_case(flag));
                force |= ["-f", "-rf", "-fr", "--force", "-Force"].iter().any(|flag| arg.eq_ignore_ascii_case(flag));
            } else {
                paths.push(quoted(arg, true));
            }
        }
        let script = format!(
            "Microsoft.PowerShell.Management\\Remove-Item -LiteralPath @({}){}{}",
            paths.join(","),
            if recurse { " -Recurse" } else { "" },
            if force { " -Force" } else { "" }
        );
        args = vec!["powershell.exe".into(), "-NoProfile".into(), "-NonInteractive".into(), "-Command".into(), script];
    }
    #[cfg(windows)]
    if !local_path(root.to_str()?) {
        return None;
    }
    #[cfg(windows)]
    if !local_links(root, &probe_link, 40) {
        return None;
    }
    let root = root.canonicalize().ok()?;
    let root_text = root.to_string_lossy().replace("\\\\?\\", "");
    let mut command = vec![cli.command.clone()];
    let config = sandbox_config(Path::new(&root_text), true);
    let profile = config["default_permissions"].as_str()?.to_owned();
    for (key, value) in config {
        command.extend(["-c".into(), format!("{key}={}", inline(&value))]);
    }
    command.extend([
        "sandbox".into(),
        "--permission-profile".into(),
        profile,
        "--include-managed-config".into(),
        "-C".into(),
        root_text,
        "--".into(),
    ]);
    command.extend(args);
    Some(command)
}

/// The shipped command reaches only the host's checked command table.
pub fn faber_command(input: &Value, executable: &Path) -> Option<Vec<String>> {
    let mut args = words(input["command"].as_str()?, false)?;
    if !["faber", "faber.exe"].iter().any(|name| args[0].eq_ignore_ascii_case(name)) {
        return None;
    }
    args[0] = executable.to_str()?.to_owned();
    Some(args)
}

/// Child commands get no Git transport or GitHub authentication, without reading any credential value.
pub fn child_env(root: &Path) -> Value {
    let tmp = root.join(".faber/tmp");
    json!({
        "GIT_ALLOW_PROTOCOL": "", "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0", "GIT_CONFIG_COUNT": "2", "GIT_CONFIG_PARAMETERS": "",
        "GIT_CONFIG_KEY_0": "core.fsmonitor", "GIT_CONFIG_VALUE_0": "false",
        "GIT_CONFIG_KEY_1": "core.hooksPath", "GIT_CONFIG_VALUE_1": "/dev/null",
        "GH_CONFIG_DIR": root.join(".faber/no-gh-auth").to_string_lossy(), "GH_PROMPT_DISABLED": "1",
        "GH_TOKEN": "", "GITHUB_TOKEN": "", "GH_ENTERPRISE_TOKEN": "", "GITHUB_ENTERPRISE_TOKEN": "",
        "TMP": tmp.to_string_lossy(), "TEMP": tmp.to_string_lossy(), "TMPDIR": tmp.to_string_lossy(),
        "NODE_OPTIONS": "--preserve-symlinks --preserve-symlinks-main"
    })
}

/// Folders that hold the sign-ins of the CLIs and the keys of the person's other tools. Only their names are used here:
/// nothing in Faber opens what is inside them, except Claude Code's history files of a project folder, read to list its
/// terminal sessions (`crate::claude_sessions`; never a sign-in).
const CREDENTIAL_FOLDERS: [&str; 8] = [".ssh", ".aws", ".claude", ".codex", ".gemini", ".docker", ".azure", ".kube"];
const CREDENTIAL_FILES: [&str; 5] = [".claude.json", ".credentials.json", ".git-credentials", ".npmrc", "hosts.yml"];

/// Faber's records of the person's decisions, including the storage choice beside the profile and the program that runs local models.
/// Their names are distinct enough to refuse agent writes and commands naming them in every mode.
pub const FABER_RECORDS: [&str; 4] = ["decisions-kept.json", "faber-trust", crate::storage::CHOICE_FILE, crate::local_models::FILE];
pub const ENGINE_NOTES: [&str; 2] = ["taste.md", "lessons.md"];

/// A variable the CLIs document for moving their sign-in somewhere else: the variable, whether it names a file, and the
/// folder inside its value that holds the sign-in.
const RELOCATED: [(&str, bool, &str); 8] = [
    ("CLAUDE_CONFIG_DIR", false, ""),
    ("CODEX_HOME", false, ""),
    ("GEMINI_CLI_HOME", false, ".gemini"),
    ("GH_CONFIG_DIR", false, ""),
    ("DOCKER_CONFIG", false, ""),
    ("AZURE_CONFIG_DIR", false, ""),
    ("AWS_SHARED_CREDENTIALS_FILE", true, ""),
    ("AWS_CONFIG_FILE", true, ""),
];

fn absolute(path: &str) -> bool {
    let b = path.as_bytes();
    path.starts_with('/') || (b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/'))
}

/// One spelling of a path: forward slashes and no `\\?\` or `\\.\` prefix (`\\?\UNC\host\share` is `//host/share`). A network name
/// that points back at this PC (`\\localhost\C$\Windows`) is the local path (`C:/Windows`).
fn unified(path: &str) -> String {
    let p = path.replace('\\', "/");
    let p = match p.strip_prefix("//?/").or_else(|| p.strip_prefix("//./")) {
        Some(rest) => match rest.get(..4).filter(|head| head.eq_ignore_ascii_case("unc/")) {
            Some(_) => format!("//{}", &rest[4..]),
            None => rest.to_string(),
        },
        None => p,
    };
    if let Some(rest) = p.strip_prefix("//") {
        let (host, tail) = rest.split_once('/').unwrap_or((rest, ""));
        let this_pc = std::env::var("COMPUTERNAME").unwrap_or_default();
        let local = ["localhost", "127.0.0.1", "::1", "[::1]"].contains(&host.to_ascii_lowercase().as_str())
            || (!this_pc.is_empty() && host.eq_ignore_ascii_case(&this_pc));
        let (share, below) = tail.split_once('/').unwrap_or((tail, ""));
        let sb = share.as_bytes();
        if local && sb.len() == 2 && sb[0].is_ascii_alphabetic() && sb[1] == b'$' {
            return format!("{}:/{below}", sb[0] as char);
        }
    }
    p
}

/// The form two paths are compared in: `unified`, lower case (Windows ignores case, and elsewhere the worst case is refusing
/// a folder that differs only by case), no trailing slash except on a root.
fn normal(path: &str) -> String {
    let p = unified(path).to_lowercase();
    if p.len() > 3 { p.trim_end_matches('/').to_string() } else { p }
}

/// Variables that name a place of the person's or of the system, in either shell.
const PLACES: [&str; 17] = [
    "home",
    "userprofile",
    "homepath",
    "homedrive",
    "appdata",
    "localappdata",
    "programdata",
    "programfiles",
    "public",
    "onedrive",
    "temp",
    "tmp",
    "tmpdir",
    "systemroot",
    "systemdrive",
    "windir",
    "oldpwd",
];

/// Whether a word of a command, or a tool's path, names a place outside `root`: an absolute path elsewhere, the home folder or
/// enough `..`. It reads the word alone, so a pattern that looks like a path counts as one.
pub fn leaves_folder(root: &str, word: &str) -> bool {
    let word = word.trim_start_matches(|c: char| c.is_ascii_digit() || "<>&".contains(c));
    let word = word.split_once('=').map_or(word, |(_, value)| value);
    // A `\` before a letter or alone is an escape or a line that goes on.
    if word.contains("://") || word.starts_with('\\') && !word.starts_with("\\\\") {
        return false;
    }
    let same = |path: &str| if cfg!(windows) { unified(path).to_lowercase() } else { unified(path) };
    let (root, word) = (same(root), same(word));
    let root = root.trim_end_matches('/');
    let name = word.to_lowercase();
    let name = name.trim_start_matches(['$', '%', '{']);
    let named = name.split(|c: char| !c.is_alphanumeric()).next().unwrap_or_default();
    if word.starts_with('~') || word.starts_with(['$', '%']) && (PLACES.contains(&named) || name.starts_with("env:")) {
        return true;
    }
    // A step up from a place only the shell knows.
    if word.starts_with('$') && named != "pwd" && word.split(['/', '\\']).any(|part| part == "..") {
        return true;
    }
    // The folder a command starts in.
    let word = if word.starts_with('$') && named == "pwd" { format!(".{}", name[3..].trim_start_matches('}')) } else { word };
    if word.is_empty() || ["/dev/null", "nul"].contains(&word.as_str()) {
        return false;
    }
    // Git Bash writes `C:/a` as `/c/a`.
    let word = match word.as_bytes() {
        [b'/', drive, rest @ ..]
            if root.as_bytes().get(1) == Some(&b':') && drive.is_ascii_alphabetic() && matches!(rest, [] | [b'/', ..]) =>
        {
            format!("{}:/{}", *drive as char, word[2..].trim_start_matches('/'))
        }
        _ => word,
    };
    let place = if absolute(&word) {
        let (base, tail) = word.split_once('/').unwrap_or((&word, ""));
        resolve(base, tail)
    } else {
        resolve(root, &word)
    };
    !inside(&place, root)
}

/// Is `path` the folder `dir` or inside it? Both are in the normal form.
fn inside(path: &str, dir: &str) -> bool {
    let dir = dir.trim_end_matches('/');
    path == dir || path.strip_prefix(dir).is_some_and(|rest| rest.starts_with('/'))
}

/// Where the documented variables send the CLIs' sign-ins right now: absolute paths (a drive or a network share) with
/// forward slashes, and whether each is a file. A relative value names nothing fixed, so it is left out. Only the variable's
/// value is read, never a file.
pub fn relocated_credentials(var: &dyn Fn(&str) -> Option<String>) -> Vec<(String, bool)> {
    RELOCATED
        .iter()
        .filter_map(|(name, is_file, inside)| {
            let value = unified(&var(name)?);
            let value = value.trim_end_matches('/').to_string();
            if !absolute(&value) {
                return None;
            }
            Some((if inside.is_empty() { value } else { format!("{value}/{inside}") }, *is_file))
        })
        .collect()
}

/// Where a documented variable moved an AI tool's own sign-in folder right now (never the folders of the person's other
/// tools, which Full access leaves open), as `relocated_credentials` gives them.
pub fn relocated_sign_ins(var: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    const OWN: [&str; 3] = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GEMINI_CLI_HOME"];
    relocated_credentials(&|name| if OWN.contains(&name) { var(name) } else { None }).into_iter().map(|(path, _)| path).collect()
}

/// The path as a Claude Code permission rule writes an absolute one: `//c/Users/me/x` on Windows, `//home/me/x` elsewhere.
/// Windows matching ignores case and slash direction (checked against the installed CLI), so one form is enough. A network
/// path (`//host/share/x`) keeps its two slashes; the CLI's spelling of it could not be checked, so the caller adds that
/// form as well as the one with the extra slash.
pub fn claude_rule_path(absolute_path: &str) -> String {
    let p = absolute_path.replace('\\', "/");
    let b = p.as_bytes();
    if b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        format!("//{}{}", (b[0] as char).to_ascii_lowercase(), &p[2..])
    } else {
        format!("/{p}")
    }
}

/// Does this request name a credential folder or file, wherever it sits in the input (a path, a command line)? Both modes
/// refuse such a request without a card. A request is cut into path pieces and compared by name, so `cat ~/.ssh/id_ed25519`,
/// `C:\Users\me\.SSH\id_rsa` and `type %USERPROFILE%\.codex\auth.json` all match. `cwd` is the folder the command runs in:
/// inside a credential folder any command counts (it can name `auth.json` with no folder), and a relative path is resolved from it.
///
/// Best effort, and only for a command line: a shell can build a name from pieces (`cat .co""dex/auth.json`, a variable, a
/// glob) that no text match can follow. The folders themselves are protected where the CLI can enforce it (Claude's deny
/// rules); for the rest this is a net, and nothing on screen claims more.
pub fn touches_credentials(input: &Value, cwd: Option<&str>, var: &dyn Fn(&str) -> Option<String>) -> bool {
    fn strings<'a>(value: &'a Value, out: &mut Vec<&'a str>) {
        match value {
            Value::String(s) => out.push(s),
            Value::Array(items) => items.iter().for_each(|v| strings(v, out)),
            Value::Object(map) => map.values().for_each(|v| strings(v, out)),
            _ => {}
        }
    }
    let mut texts = Vec::new();
    strings(input, &mut texts);
    let moved: Vec<String> = relocated_credentials(var).into_iter().map(|(p, _)| normal(&p)).collect();
    // A path is a credential when a piece of it is a credential name or it is inside a moved sign-in folder.
    let names_credential = |path: &str| inside_any(path, &moved) || path.split('/').any(credential_piece);
    let cwd = cwd.map(|c| normal(&std::fs::canonicalize(c).map_or_else(|_| c.to_string(), |p| p.to_string_lossy().into_owned())));
    if cwd.as_deref().is_some_and(|c| inside_any(c, &moved) || c.split('/').any(|p| credential_piece(p) || record_piece(p))) {
        return true;
    }
    if names_record(input) {
        return true;
    }
    texts.iter().any(|text| {
        let text = normal(text);
        inside_any_text(&text, &moved)
            || text.split(|c: char| c == '/' || c.is_whitespace() || "\"'`;|&<>()=,".contains(c)).any(credential_piece)
            || cwd.as_deref().is_some_and(|cwd| {
                text.split(|c: char| c.is_whitespace() || "\"'`;|&<>()=,".contains(c))
                    .filter(|token| !token.is_empty() && !absolute(token) && !token.starts_with(['~', '$', '%']))
                    .any(|token| names_credential(&resolve(cwd, token)))
            })
    })
}

/// The fields that hold what a request writes (a file's text, an edit's old and new strings, a patch), not what it acts on.
const CONTENTS: [&str; 5] = ["content", "old_string", "new_string", "diff", "new_source"];

/// Every string a request acts on, wherever it sits (a field's value, or a key: one request shape keys its changes by
/// path): what it writes is left out, since text that mentions a name opens nothing.
fn acted_on<'a>(value: &'a Value, out: &mut Vec<&'a str>) {
    match value {
        Value::String(s) => out.push(s),
        Value::Array(items) => items.iter().for_each(|v| acted_on(v, out)),
        Value::Object(map) => map.iter().for_each(|(key, v)| {
            out.push(key.as_str());
            if !CONTENTS.contains(&key.as_str()) {
                acted_on(v, out);
            }
        }),
        _ => {}
    }
}

/// Does this request name an AI tool's own sign-in file, the release signing key or one of Faber's approval records? The one
/// refusal Full access keeps (R564): a token a tool printed would be saved in the conversation and sent to the model's maker.
/// `auth.json` is a common name, so it counts only beside its folder (`.codex`, a moved sign-in folder) or in a command run
/// from inside one. Best effort for a command line, like `touches_credentials`.
pub fn touches_sign_in(input: &Value, cwd: Option<&str>, var: &dyn Fn(&str) -> Option<String>) -> bool {
    // A path's pieces without the trailing dots and spaces Windows drops from each.
    let trimmed =
        |path: &str| path.split('/').map(|p| if p == ".." { p } else { p.trim_end_matches(['.', ' ']) }).collect::<Vec<_>>().join("/");
    // A full path with its `.` and `..` folded; a network path keeps its two slashes, as a moved folder's own spelling does.
    let full = |path: &str| {
        let folded = resolve("", &trimmed(path));
        match path {
            p if p.starts_with("//") => format!("/{folded}"),
            p if p.starts_with('/') => folded,
            _ => folded.trim_start_matches('/').to_string(),
        }
    };
    let cwd = cwd.map(|c| full(&normal(&std::fs::canonicalize(c).map_or_else(|_| c.to_string(), |p| p.to_string_lossy().into_owned()))));
    let mut texts = Vec::new();
    acted_on(input, &mut texts);
    if cwd.as_deref().is_some_and(|c| c.split('/').any(record_piece))
        || texts.iter().any(|text| names_record(&Value::String((*text).to_string())))
    {
        return true;
    }
    let moved: Vec<String> = relocated_sign_ins(var).iter().map(|p| normal(p)).collect();
    let cut = |c: char| c.is_whitespace() || "\"'`;|&<>()=,".contains(c);
    // A piece of a path without what Windows ignores at its end (dots, spaces, a stream name).
    let name = |piece: &str| piece.split(':').next().unwrap_or_default().trim_end_matches(['.', ' ']).to_string();
    // A moved sign-in folder named in a text, ending where a path piece ends: `cred` is not `credits`, and Windows drops a
    // piece's trailing dots and its stream name.
    let names_moved = |text: &str| {
        moved.iter().filter(|dir| !dir.is_empty()).any(|dir| {
            text.match_indices(dir.as_str())
                .any(|(at, _)| text[at + dir.len()..].chars().next().is_none_or(|c| "/.:".contains(c) || cut(c)))
        })
    };
    // The folder `auth.json` belongs to, named anywhere in a text: `.codex` as a whole path piece, a moved sign-in folder, or
    // the variable that moves it.
    let home = |text: &str| {
        text.split(|c: char| c == '/' || cut(c)).any(|piece| name(piece) == ".codex") || names_moved(text) || text.contains("codex_home")
    };
    let from_home = cwd.as_deref().is_some_and(home);
    // The same once a path is read from the working folder with its `.` and `..` folded: the whole text (a path field may
    // hold spaces), what sits between quotes, and each word of a command.
    let lands_home =
        |text: &str| {
            std::iter::once(text).chain(text.split(['"', '\''])).chain(text.split(cut)).map(str::trim).filter(|path| !path.is_empty()).any(
                |path| if absolute(path) { home(&full(path)) } else { cwd.as_deref().is_some_and(|c| home(&resolve(c, &trimmed(path)))) },
            )
        };
    texts.iter().any(|text| {
        let text = normal(text);
        let pieces = || text.split(cut).flat_map(|token| token.split('/')).map(name);
        pieces().any(|piece| {
            piece == ".credentials.json"
                || piece == "oauth_creds.json"
                || piece.starts_with(".claude.json")
                || piece.contains("updater.key")
        }) || (pieces().any(|piece| piece == "auth.json") && (from_home || home(&text) || lands_home(&text)))
    })
}

/// A normalized path component that holds sign-ins or keys; shared with project-source readers before content I/O.
pub fn credential_piece(piece: &str) -> bool {
    let piece = piece.trim_end_matches(['.', ' ']);
    CREDENTIAL_FOLDERS.contains(&piece)
        || CREDENTIAL_FILES.contains(&piece)
        || piece.starts_with(".claude.json")
        || piece.contains("updater.key")
}

fn record_piece(piece: &str) -> bool {
    let piece = piece.split(':').next().unwrap_or_default().trim_end_matches(['.', ' ']);
    FABER_RECORDS.iter().any(|name| name.eq_ignore_ascii_case(piece)) || ENGINE_NOTES.contains(&piece)
}

/// Does a path or command name one of `FABER_RECORDS` or `ENGINE_NOTES`? What is written (a file's text, an edit's old
/// and new strings, a patch) is skipped: a source file or a note that mentions a record's name is ordinary work.
pub fn names_record(input: &Value) -> bool {
    match input {
        Value::String(s) => normal(s).split(|c: char| c == '/' || c.is_whitespace() || ":\"'`;|&<>()=,".contains(c)).any(record_piece),
        Value::Array(items) => items.iter().any(names_record),
        Value::Object(map) => map.iter().any(|(key, value)| !CONTENTS.contains(&key.as_str()) && names_record(value)),
        _ => false,
    }
}

fn inside_any(path: &str, dirs: &[String]) -> bool {
    dirs.iter().any(|dir| inside(path, dir))
}

/// A moved folder named anywhere in a command line (the text may hold it in the middle).
fn inside_any_text(text: &str, dirs: &[String]) -> bool {
    dirs.iter().any(|dir| text.contains(dir.as_str()))
}

/// `token` as a path from `cwd`, with `.` and `..` folded away. Plain text work: nothing is opened.
fn resolve(cwd: &str, token: &str) -> String {
    let mut parts: Vec<&str> = cwd.split('/').collect();
    for part in token.split('/') {
        match part {
            "" | "." => {}
            ".." if parts.len() > 1 => {
                parts.pop();
            }
            ".." => {}
            other => parts.push(other),
        }
    }
    parts.join("/")
}

/// A working folder Faber refuses with a calm message even in full access (R124): the Windows folder, Program Files, a credential
/// folder or any folder inside one, and any administrative share (`C$`) of any host. A drive root and the home folder stay
/// allowed, as R121 says. See `checked_folder`.
pub fn forbidden_folder(root: &Path) -> bool {
    checked_folder(root).is_none()
}

/// The folder to work in, or `None` when it is refused. Callers start the CLI in the returned path, so what is used is what
/// was checked.
///
/// The folder is resolved first (links, junctions, short names and verbatim prefixes all end up as the real path) and judged in
/// one normal form, both as written and as resolved. A folder that cannot be resolved for a reason other than being absent is
/// refused; an absent one is judged by its name and returned as written (nothing can run in it, and the check is made again
/// when a turn starts). A network path to an administrative share is refused whatever the host is called, because aliases such
/// as the PC's LAN address cannot all be recognised.
pub fn checked_folder(root: &Path) -> Option<PathBuf> {
    // Refused by its name alone, before the resolution below asks the network: a host that does not answer held the check
    // (and the screen waiting on it) for about ten seconds per path.
    if administrative_share(&normal(&root.to_string_lossy())) {
        return None;
    }
    let real = match std::fs::canonicalize(root) {
        Ok(real) => Some(real),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => return None,
    };
    // Each place is judged under the name it is written with and the real one it resolves to.
    let spellings = |path: &Path| {
        let written = normal(&path.to_string_lossy());
        let resolved = std::fs::canonicalize(path).map(|p| normal(&p.to_string_lossy())).ok();
        std::iter::once(written).chain(resolved).collect::<Vec<_>>()
    };
    let system: Vec<String> = ["SystemRoot", "windir", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
        .into_iter()
        .filter_map(std::env::var_os)
        .flat_map(|dir| spellings(Path::new(&dir)))
        .collect();
    let moved: Vec<String> = relocated_credentials(&|name| std::env::var(name).ok())
        .into_iter()
        .filter(|(_, file)| !file)
        .flat_map(|(dir, _)| spellings(Path::new(&dir)))
        .collect();
    let mut here = vec![normal(&root.to_string_lossy())];
    here.extend(real.as_ref().map(|r| normal(&r.to_string_lossy())));
    let refused = here.iter().any(|path| {
        path.split('/').any(|piece| CREDENTIAL_FOLDERS.contains(&piece.trim_end_matches(['.', ' '])))
            || (cfg!(windows) && inside_any(path, &system))
            || inside_any(path, &moved)
            || administrative_share(path)
    });
    if refused {
        return None;
    }
    Some(real.map_or_else(|| root.to_path_buf(), plain))
}

/// `//host/C$/...`: a network path to the hidden share of a drive (or `ADMIN$`), whatever `host` is. In the normal form.
fn administrative_share(path: &str) -> bool {
    path.strip_prefix("//").and_then(|rest| rest.split('/').nth(1)).is_some_and(|share| share.ends_with('$'))
}

/// The spelling the CLI is launched in: the resolved path without the `\\?\` prefix `canonicalize` adds on Windows (the CLIs and
/// their tools do not all accept it). Stripping can change what a name means (`safe.` becomes `safe`, `CON` a device), so the
/// stripped spelling is resolved again and used only if it names the very folder that was checked; otherwise the verbatim form,
/// which Windows takes literally, is kept. A spelling that was not checked is never launched.
fn plain(real: PathBuf) -> PathBuf {
    let text = real.to_string_lossy();
    let stripped = if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{unc}"))
    } else {
        match text.strip_prefix(r"\\?\") {
            Some(local) if local.as_bytes().get(1) == Some(&b':') => PathBuf::from(local),
            _ => return real,
        }
    };
    if std::fs::canonicalize(&stripped).is_ok_and(|again| again == real) { stripped } else { real }
}

pub fn secret(path: &Path, reading: bool) -> bool {
    let names: Vec<String> =
        path.components().map(|p| p.as_os_str().to_string_lossy().trim_end_matches(['.', ' ']).to_ascii_lowercase()).collect();
    let Some(name) = names.last() else { return true };
    if name.contains("updater.key")
        // The person's own MCP servers hold their keys (`own_servers::FOLDER`).
        || names.windows(2).any(|parts| parts[0] == "faber-trust" && parts[1] == "own-mcp")
        || [".claude.json", ".credentials.json", "credentials.json", "auth.json", ".git-credentials", ".npmrc", "hosts.yml"]
            .contains(&name.as_str())
        || names.windows(2).any(|parts| parts[0] == ".git" && parts[1] == "config")
        || names
            .iter()
            .any(|p| [".ssh", ".aws", ".claude", ".codex", ".gemini", ".docker", ".azure", ".kube", "no-gh-auth"].contains(&p.as_str()))
    {
        return true;
    }
    reading
        && (name.ends_with(".pem")
            || name.ends_with(".key")
            || name.ends_with(".p12")
            || name.ends_with(".pfx")
            || (name.starts_with(".env") && ![".env.example", ".env.sample", ".env.template", ".env.dist"].contains(&name.as_str())))
}

#[cfg(windows)]
fn local_path(value: &str) -> bool {
    let path = Path::new(value);
    match path.components().next() {
        Some(Component::Prefix(prefix)) => {
            matches!(prefix.kind(), std::path::Prefix::Disk(_)) && path.is_absolute() && value.matches(':').count() == 1
        }
        Some(Component::RootDir) => false,
        _ => !value.contains(':'),
    }
}

#[cfg(windows)]
fn local_links(path: &Path, probe: &dyn Fn(&Path) -> std::io::Result<Option<PathBuf>>, left: usize) -> bool {
    if left == 0 {
        return false;
    }
    let Some(text) = path.to_str() else { return false };
    let text = if matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::VerbatimDisk(_))) {
        &text[4..]
    } else {
        text
    };
    if !local_path(text) {
        return false;
    }
    let Ok(path) = std::path::absolute(text) else { return false };
    let mut part = PathBuf::new();
    for component in path.components() {
        part.push(component.as_os_str());
        if matches!(component, Component::Prefix(_)) {
            continue;
        }
        match probe(&part) {
            Ok(Some(link)) => {
                if link.components().any(|c| matches!(c, Component::ParentDir)) {
                    return false;
                }
                let link = if link.is_absolute() { link } else { part.parent().unwrap_or(Path::new("")).join(link) };
                if !local_links(&link, probe, left - 1) {
                    return false;
                }
            }
            Ok(None) => {}
            Err(_) => return false,
        }
    }
    true
}

#[cfg(windows)]
fn probe_link(path: &Path) -> std::io::Result<Option<PathBuf>> {
    match path.symlink_metadata() {
        Ok(meta) if meta.file_type().is_symlink() => std::fs::read_link(path).map(Some),
        Ok(_) => Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// Existing ancestors are resolved too, so a new file under a junction cannot escape the canonical root.
/// Host attachments use the same path checks without treating Faber as an agent of its own Store.
pub fn host_write_allowed(root: &Path, value: &str) -> bool {
    local_target(root, value, true, true, false).is_some()
}

fn target(root: &Path, value: &str, writing: bool, strict: bool) -> Option<PathBuf> {
    local_target(root, value, writing, strict, true)
}

fn local_target(root: &Path, value: &str, writing: bool, strict: bool, agent: bool) -> Option<PathBuf> {
    if value.is_empty() || value.contains(['\0', '*', '?', '[', ']', '$', '`', '~']) {
        return None;
    }
    #[cfg(windows)]
    if !local_path(value) || !local_path(root.to_str()?) {
        return None;
    }
    #[cfg(windows)]
    if !local_links(root, &probe_link, 40) {
        return None;
    }
    let root = root.canonicalize().ok()?;
    let path = Path::new(value);
    if path.components().any(|p| matches!(p, Component::ParentDir)) {
        return None;
    }
    let path = if path.is_absolute() { path.to_path_buf() } else { root.join(path) };
    #[cfg(windows)]
    if !local_links(&path, &probe_link, 40) {
        return None;
    }
    let protected = |path: &Path| {
        (agent
            && crate::store::Store::data_roots()
                .iter()
                .any(|data| inside(&normal(&path.to_string_lossy()), &normal(&data.to_string_lossy()))))
            || path.components().any(|p| {
                let part = p.as_os_str().to_string_lossy();
                let name = part.trim_end_matches(['.', ' ']);
                name.eq_ignore_ascii_case(".git") || name.eq_ignore_ascii_case(".mcp.json")
            })
    };
    if writing && protected(&path) {
        return None;
    }
    let mut parent = path.as_path();
    let mut tail = Vec::new();
    let mut resolved = loop {
        match parent.canonicalize() {
            Ok(path) => break path,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                // A dangling link must not be mistaken for a missing file.
                if parent.symlink_metadata().is_ok() {
                    return None;
                }
                tail.push(parent.file_name()?.to_os_string());
                parent = parent.parent()?;
            }
            Err(_) => return None,
        }
    };
    for part in tail.iter().rev() {
        resolved.push(part);
    }
    if !resolved.starts_with(&root) || (strict && resolved == root) || (writing && protected(&resolved)) || secret(&resolved, !writing) {
        return None;
    }
    Some(resolved)
}

// shortcut: a literal argv subset, not a shell parser; refuse expansions and compound commands until an OS sandbox is available.
fn words(command: &str, read_only: bool) -> Option<Vec<String>> {
    if command.len() > 16_384
        || command.contains(['$', '`', ';', '|', '&', '<', '>', '\n', '\r', '\0', '(', ')', '{', '}', '*', '?', '[', ']', '%', '!', ','])
        || (!read_only && command.contains('~'))
    {
        return None;
    }
    let (mut args, mut word, mut quote, mut started) = (Vec::new(), String::new(), None, false);
    for c in command.chars() {
        if quote == Some(c) {
            quote = None;
        } else if quote.is_some() {
            word.push(c);
        } else if c == '\'' || c == '"' {
            quote = Some(c);
            started = true;
        } else if c.is_whitespace() {
            if started {
                args.push(std::mem::take(&mut word));
                started = false;
            }
        } else {
            word.push(c);
            started = true;
        }
    }
    if quote.is_some() {
        return None;
    }
    if started {
        args.push(word);
    }
    (!args.is_empty()).then_some(args)
}

fn git(root: &Path, args: &[String]) -> bool {
    let Some(root) = working_root(root) else { return false };
    // Validate user operands relative to the canonical root. A trusted Windows root can contain an 8.3
    // spelling (RUNNER~1), or a literal tilde, without making a relative operand a shell expansion.
    let checked = |path: &Path| {
        let value = match path.strip_prefix(&root) {
            Ok(relative) if relative.as_os_str().is_empty() => ".".into(),
            Ok(relative) => relative.to_string_lossy().into_owned(),
            Err(_) => path.to_string_lossy().replace("\\\\?\\", ""),
        };
        target(&root, &value, false, false)
    };
    let mut at = 0;
    let mut cwd = root.to_path_buf();
    while let Some(arg) = args.get(at) {
        match arg.as_str() {
            "--no-pager" => at += 1,
            "-C" => {
                let Some(dir) = args.get(at + 1) else { return false };
                let path = if Path::new(dir).is_absolute() { PathBuf::from(dir) } else { cwd.join(dir) };
                let Some(path) = checked(&path) else { return false };
                cwd = path;
                at += 2;
            }
            // Configuration, alternate metadata directories and aliases can run arbitrary programs.
            option if option.starts_with('-') => return false,
            _ => break,
        }
    }
    let Some(sub) = args.get(at) else { return false };
    let rest = &args[at + 1..];
    // Git accepts abbreviated long options, so a blacklist of full names cannot constrain their effects.
    if rest.iter().any(|arg| {
        arg.starts_with('-')
            && ![
                "--",
                "--no-ext-diff",
                "--no-textconv",
                "--stat",
                "--numstat",
                "--shortstat",
                "--name-only",
                "--name-status",
                "--check",
                "--patch",
                "--no-patch",
                "--raw",
                "--summary",
                "--oneline",
                "--graph",
                "--all",
                "--decorate",
                "--no-decorate",
                "--abbrev-commit",
                "--no-abbrev-commit",
                "--color",
                "--no-color",
                "--max-count",
                "--grep",
                "--short",
                "--porcelain",
                "--branch",
                "--show-toplevel",
                "--show-prefix",
                "--verify",
                "--cached",
                "--others",
                "--exclude-standard",
                "-n",
                "-p",
                "-s",
                "-z",
                "-b",
            ]
            .contains(&arg.split('=').next().unwrap())
            && !arg.strip_prefix("-n").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    }) {
        return false;
    }
    let mut positional = 0;
    while let Some(arg) = rest.get(positional) {
        if ["--grep", "-n", "--max-count"].contains(&arg.as_str()) {
            if rest.get(positional + 1).is_none() {
                return false;
            }
            positional += 2;
        } else {
            // A second diff operand outside the worktree implicitly enables --no-index in Git.
            if !arg.starts_with('-') {
                let path = if Path::new(arg).is_absolute() { PathBuf::from(arg) } else { cwd.join(arg) };
                if checked(&path).is_none() {
                    return false;
                }
            }
            positional += 1;
        }
    }
    match sub.as_str() {
        "status" | "log" | "rev-parse" | "ls-files" => true,
        "diff" | "show" => rest.iter().any(|a| a == "--no-ext-diff") && rest.iter().any(|a| a == "--no-textconv"),
        // Faber owns git mutations. Local history inspection stays available; even a safe-looking commit writes .git.
        _ => false,
    }
}

fn command(root: &Path, value: &str) -> bool {
    let Some(args) = words(value, false) else { return false };
    let rest = &args[1..];
    match args[0].to_ascii_lowercase().as_str() {
        "git" | "git.exe" => git(root, rest),
        "rm" | "rmdir" | "unlink" | "remove-item" => {
            let mut operands = 0;
            let mut flags = true;
            for arg in rest {
                if flags && arg == "--" {
                    flags = false;
                    continue;
                }
                if flags && arg.starts_with('-') {
                    if !["-r", "-f", "-rf", "-fr", "--recursive", "--force", "-Recurse", "-Force", "-LiteralPath"]
                        .iter()
                        .any(|flag| arg.eq_ignore_ascii_case(flag))
                    {
                        return false;
                    }
                    continue;
                }
                if !deletable(root, arg) {
                    return false;
                }
                operands += 1;
            }
            operands > 0
        }
        // No unsandboxed interpreter, build script, executable wrapper or remote CLI is approved automatically.
        _ => false,
    }
}

fn deletable(root: &Path, value: &str) -> bool {
    safe_tree(root, value, true, true)
}

// Inspect descendants too: recursive deletion and search must not follow a junction into secrets or .git.
fn safe_tree(root: &Path, value: &str, writing: bool, strict: bool) -> bool {
    let Some(path) = target(root, value, writing, strict) else { return false };
    let mut pending = vec![path];
    let mut seen = std::collections::HashSet::new();
    while let Some(path) = pending.pop() {
        // shortcut: inspect at most 10,000 paths; larger trees require an OS sandbox or Ask mode.
        if seen.len() >= 10_000 {
            return false;
        }
        let Some(path) = target(root, &path.to_string_lossy().replace("\\\\?\\", ""), writing, strict) else { return false };
        if !seen.insert(path.clone()) {
            continue;
        }
        if path.is_dir() {
            let Ok(entries) = path.read_dir() else { return false };
            for entry in entries {
                let Ok(entry) = entry else { return false };
                pending.push(entry.path());
                if pending.len() + seen.len() > 10_000 {
                    return false;
                }
            }
        }
    }
    true
}

pub fn allows(root: &Path, tool: &str, input: &Value) -> bool {
    match tool {
        "WebSearch" | "TodoWrite" => true,
        "Read" => input["file_path"].as_str().is_some_and(|p| target(root, p, false, false).is_some()),
        "Write" | "Edit" => input["file_path"].as_str().is_some_and(|p| target(root, p, true, true).is_some()),
        "NotebookEdit" => input["notebook_path"].as_str().is_some_and(|p| target(root, p, true, true).is_some()),
        "Grep" => safe_tree(root, input["path"].as_str().unwrap_or("."), false, false),
        "Glob" => target(root, input["path"].as_str().unwrap_or("."), false, false).is_some(),
        "Bash" | "PowerShell" => input["command"].as_str().is_some_and(|c| command(root, c)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn storage_choice_record_refuses_full_access_writes_and_commands() {
        use crate::model::Permissions::FullAccess;
        let input = json!({"file_path": "C:/Users/example/AppData/Roaming/Faber-storage.json"});
        assert!(super::denies_data_write(FullAccess, "Write", &input, None));
        assert!(!super::denies_data_write(FullAccess, "Read", &input, None));
        let command = json!({"command": "Set-Content ../FABER-STORAGE.JSON '{}'"});
        assert!(super::denies_data_write(FullAccess, "PowerShell", &command, None));
    }

    #[test]
    fn storage_choice_record_is_refused_by_path_as_well_as_by_name() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let _store = crate::store::Store::new(&root.join("Faber"));
        // The path rule resolves short names and links, which the name rule cannot see.
        let choice = super::normal(&root.join("Faber-storage.json").to_string_lossy());
        assert!(super::write_roots().contains(&choice));
    }

    #[test]
    fn guarded_storage_rules_skip_disconnected_roots_and_protect_the_choice_file() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let _store = crate::store::Store::new(&root.join("Faber"));
        let present = root.join("present/Faber-storage");
        let absent = root.join("absent/Faber-storage");
        std::fs::create_dir_all(&present).unwrap();
        let _present = crate::store::Store::protect_external_storage(present.clone());
        let _absent = crate::store::Store::protect_external_storage(absent.clone());
        let rules: Vec<_> = super::connected_external_roots().collect();
        assert!(rules.contains(&present));
        assert!(!rules.contains(&absent));
        let config = super::data_sandbox_config(&root, true);
        let fs = &config[&format!("permissions.{}", config["default_permissions"].as_str().unwrap())]["filesystem"];
        let choice = super::unified(root.join("Faber-storage.json").to_str().unwrap());
        assert_eq!(fs[choice], "read");
        assert!(fs.get(super::unified(absent.to_str().unwrap())).is_none());
    }

    #[test]
    fn guarded_commands_can_check_a_live_store_with_its_budget_lock_held() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = crate::store::Store::new(dir.path());
        store.claim_budget().unwrap();
        assert!(super::unlinked_store(dir.path()).is_some(), "a live Store's held budget lock is a regular file");
        for bulk in
            ["child-transcripts/c/call", "tools/kits/one", "tools/runtimes/a/packages", "copies/one/node_modules/a", "copies/one/src"]
        {
            let folder = dir.path().join(bulk);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("a"), "sample").unwrap();
            std::fs::hard_link(folder.join("a"), folder.join("b")).unwrap();
        }
        std::fs::write(dir.path().join("copies/one/.git"), "gitdir: x").unwrap();
        assert!(super::unlinked_store(dir.path()).is_some(), "a catalog or a working copy that links its own files refuses nothing");
        // The first name sits where nothing looks, so only the place of the second one decides.
        let first = dir.path().join("copies/one/src/a");
        for (place, refused) in [
            ("alias.json", true),
            ("conversations/alias.json", true),
            ("attachments/c/alias.png", true),
            ("faber-trust/tools/alias.json", true),
            ("something-new/alias", true),
            ("tools/alias.json", true),
            ("tools/locations/alias.json", true),
            ("tools/something-new/alias", true),
            ("tools/removed/x/state.json", true),
            ("tools/removed/x/files/alias", false),
            ("tools/kits/x/alias", false),
            ("tools/.kit-staging-1/alias", false),
            ("storage-move/old/1/kits/alias", false),
            ("storage-move/journal.json", true),
            ("copies/one/.faber/verify/run/alias", false),
            ("copies/one/.faber/verify.local.json", true),
            ("copies/alias", true),
            ("copies/one/AGENTS.md", true),
            ("copies/one/.claude/hooks/alias", true),
            ("copies/two/.git/hooks/alias", true),
            ("copies/one/README.md", false),
            ("reports/x/alias", false),
        ] {
            let alias = dir.path().join(place);
            std::fs::create_dir_all(alias.parent().unwrap()).unwrap();
            std::fs::hard_link(&first, &alias).unwrap();
            assert_eq!(super::unlinked_store(dir.path()).is_none(), refused, "{place}");
            std::fs::remove_file(alias).unwrap();
        }
        assert!(super::unlinked_store(dir.path()).is_some());
    }
    #[test]
    fn a_linked_file_among_many_is_found_whichever_thread_looks_at_it() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("conversations");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(dir.path().join("reports/x")).unwrap();
        for index in 0..600 {
            std::fs::write(folder.join(format!("{index:03}.json")), "").unwrap();
        }
        assert!(super::unlinked_store(dir.path()).is_some());
        for index in [0, 299, 599] {
            let alias = dir.path().join("reports/x/alias");
            std::fs::hard_link(folder.join(format!("{index:03}.json")), &alias).unwrap();
            assert!(super::unlinked_store(dir.path()).is_none(), "{index}");
            std::fs::remove_file(alias).unwrap();
        }
    }
    #[test]
    #[cfg(windows)]
    fn a_working_copy_on_another_drive_is_allowed_and_its_real_place_is_denied() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (data, drive) = (base.join("Faber"), base.join("drive"));
        for folder in [data.join("copies"), data.join("reports/run"), drive.join("one/src"), drive.join("one/.claude")] {
            std::fs::create_dir_all(folder).unwrap();
        }
        junction::create(&drive, data.join("reports/run/node_modules")).unwrap();
        assert_eq!(super::unlinked_store(&data), Some(vec![]), "evidence with links refuses nothing");
        junction::create(drive.join("one"), data.join("reports/kept")).unwrap();
        assert_eq!(super::unlinked_store(&data), Some(vec![drive.join("one")]), "evidence kept elsewhere is denied there");
        junction::delete(data.join("reports/kept")).unwrap();
        std::fs::remove_dir(data.join("reports/kept")).unwrap();
        junction::create(drive.join("one"), data.join("copies/one")).unwrap();
        assert_eq!(super::unlinked_store(&data), Some(vec![drive.join("one")]), "its real place is handed on to be denied");
        std::fs::write(drive.join("rule"), "sample").unwrap();
        std::fs::hard_link(drive.join("rule"), drive.join("one/src/a")).unwrap();
        assert!(super::unlinked_store(&data).is_some());
        std::fs::hard_link(drive.join("rule"), drive.join("one/.claude/settings.json")).unwrap();
        assert!(super::unlinked_store(&data).is_none(), "a linked rule file there refuses");
        std::fs::remove_file(drive.join("one/.claude/settings.json")).unwrap();
        junction::create(&drive, data.join("conversations")).unwrap();
        assert!(super::unlinked_store(&data).is_none(), "any other linked folder still refuses");
        std::fs::remove_dir(data.join("conversations")).unwrap();
        std::fs::rename(drive.join("one"), drive.join("two")).unwrap();
        assert!(super::unlinked_store(&data).is_none(), "a copy whose place is gone refuses");
    }
    #[test]
    fn an_incomplete_scan_grants_nothing() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a", "b", "c"] {
            std::fs::write(dir.path().join(name), "").unwrap();
        }
        assert!(super::unlinked_tree(dir.path(), 3, |_, _| {}).is_some());
        assert!(super::unlinked_tree(dir.path(), 2, |_, _| {}).is_none(), "past its budget the scan refuses");
        assert!(super::unlinked_tree(&dir.path().join("gone"), 3, |_, _| {}).is_none(), "a Store that cannot be read refuses");
    }
    #[test]
    fn a_never_touch_path_is_refused_to_writes_and_commands_but_not_to_reads() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("legacy")).unwrap();
        std::fs::write(root.join("legacy/old.rs"), "").unwrap();
        std::fs::create_dir(root.join("src")).unwrap();
        let kept = [root.join("legacy")];
        let cwd = root.to_str();
        let inside = root.join("legacy/old.rs").to_string_lossy().into_owned();
        let refused = |tool: &str, input: serde_json::Value| super::names_protected(tool, &input, cwd, &kept);
        assert!(refused("Edit", json!({"file_path": inside, "old_string": "a", "new_string": "b"})));
        assert!(refused("Write", json!({"file_path": root.join("legacy/new.rs").to_string_lossy()})));
        assert!(refused("Bash", json!({"command": "rm -rf legacy"})));
        assert!(refused("mcp__fs__move_file", json!({"source": inside, "destination": root.join("src/old.rs").to_string_lossy()})));
        assert!(refused("Bash", json!({"command": "echo x > ./legacy/old.rs"})));
        assert!(refused("item/commandExecution/requestApproval", json!("git checkout -- legacy/old.rs")));
        assert!(!refused("Read", json!({"file_path": inside})), "reading is not touching");
        assert!(!refused("Bash", json!({"command": "cat legacy/old.rs"})));
        assert!(!refused("Edit", json!({"file_path": root.join("src/lib.rs").to_string_lossy(), "new_string": "legacy"})));
        assert!(!refused("Bash", json!({"command": "rm -rf legacy-copy"})), "a neighbour with the same start is not the folder");
        assert!(!refused("Bash", json!({"command": "cargo test", "description": "run the legacy tests"})), "a description names nothing");
        assert!(!refused("Agent", json!({"prompt": "look at legacy and report"})), "a prompt names nothing");
        assert!(refused("MultiEdit", json!({"edits": [{"file_path": inside, "new_string": "x"}]})));
        let inside_folder = root.join("legacy").to_string_lossy().into_owned();
        assert!(super::names_protected("Bash", &json!({"command": "rm -rf ."}), Some(&inside_folder), &kept), "a command run inside it");
        assert!(!super::names_protected("Bash", &json!({"command": "rm -rf legacy"}), cwd, &[]));
        // More permissions, under the name the driver passes: the path itself, whatever holds it, and nothing beside it.
        const ASK: &str = "item/permissions/requestApproval";
        let grant = |at: &std::path::Path| json!({"permissions": {"fileSystem": {"write": [at.to_string_lossy()]}}});
        assert!(refused(ASK, grant(&root.join("legacy"))));
        assert!(refused(ASK, grant(&root.join("legacy/old.rs"))));
        assert!(refused(ASK, grant(&root)), "the folder around it opens it too");
        assert!(refused(ASK, grant(root.ancestors().last().unwrap())), "the whole drive");
        assert!(refused(ASK, grant(&root.join("gone/../legacy"))), "a way round that cannot be resolved");
        assert!(refused(
            ASK,
            json!({"permissions": {"fileSystem": {"entries": [{"path": {"type": "special", "value": {"kind": "root"}}, "access": "write"}]}}})
        ));
        assert!(!refused(ASK, grant(&root.join("src"))));
        assert!(!refused(ASK, json!({"permissions": {"fileSystem": {"read": [inside], "write": null}}})), "reading is not touching");
        assert!(!refused(ASK, json!({"permissions": {"network": {"enabled": true}, "fileSystem": null}})));
    }

    #[test]
    fn a_copys_store_is_closed_everywhere_but_at_the_copy() {
        let id = "0964298c-7a1d-4ca7";
        let rules = super::store_edit_rules("C:/Users/me/Faber", &[format!("c:\\users\\me\\faber\\copies\\{id}")]);
        // As the CLI reads one: `?` is any character, `[abc]` one of those, `*` the rest of the name.
        let closed = |path: &str| {
            rules.iter().any(|rule| {
                let pattern: Vec<char> = rule["Edit(//c/Users/me/Faber/".len()..rule.len() - 1].chars().collect();
                let (dir, name) =
                    pattern.iter().rposition(|c| *c == '/').map_or((&[][..], &pattern[..]), |at| (&pattern[..=at], &pattern[at + 1..]));
                let Some(rest) = path.strip_prefix(&dir.iter().collect::<String>()) else { return false };
                let mut chars = rest.split('/').next().unwrap().chars();
                let mut name = name.iter();
                loop {
                    match name.next() {
                        Some('?') if chars.next().is_some() => {}
                        Some('[') => {
                            let set: Vec<char> = name.by_ref().take_while(|c| **c != ']').copied().collect();
                            let has = |c: char| {
                                (if c == '-' { set.last() == Some(&c) } else { set.contains(&c) })
                                    || set.windows(3).any(|range| range[1] == '-' && (range[0]..=range[2]).contains(&c))
                            };
                            if !chars.next().is_some_and(has) {
                                return false;
                            }
                        }
                        Some('*') => return true,
                        _ => return false,
                    }
                }
            })
        };
        for path in
            ["settings.json", "conversations/a.json", "copies2/a", "copy/a", "copies/1964298c-7a1d-4ca7/a", "copies/0964298c-7a1d-4ca8/a"]
        {
            assert!(closed(path), "{path}");
        }
        assert!(closed(&format!("copies/{id}-x/a")));
        for path in ["a.txt", "src/settings.json", "[id].tsx"] {
            assert!(!closed(&format!("copies/{id}/{path}")), "{path}");
        }
        for name in [".git", ".git[. :]*", "git~*"] {
            assert!(rules.contains(&format!("Edit(//c/Users/me/Faber/copies/{id}/**/{name})")), "{name}");
        }
        assert!(rules.iter().map(String::len).sum::<usize>() < 4_000, "the launch line has little room");
        let whole = ["Edit(//c/Users/me/Faber/**)", "Write(//c/Users/me/Faber/**)"];
        for own in
            [vec![], vec!["C:/Users/me/Faber".into()], vec!["C:/Users/me/Faber2/copies/a".into()], vec!["C:/Users/me/Faber/co*/a".into()]]
        {
            assert_eq!(super::store_edit_rules("C:/Users/me/Faber", &own), whole, "{own:?}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn an_edit_of_the_copy_stays_in_the_copy() {
        let dir = tempfile::tempdir().unwrap();
        let (copy, other) = (dir.path().join("copies/one"), dir.path().join("copies/two"));
        std::fs::create_dir_all(copy.join("src")).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(copy.join(".git"), "gitdir: x").unwrap();
        junction::create(&other, copy.join("linked")).unwrap();
        junction::create(other.join("gone"), copy.join("dangling")).unwrap();
        let edits =
            |tool: &str, path: &str| super::edits_own_copy(&copy, &copy, tool, &json!({ "file_path": path, "notebook_path": path }));
        let full = |path: &str| copy.join(path).to_string_lossy().into_owned();
        for path in [
            "a.txt",
            "src/new/[id].tsx",
            "src/$route.tsx",
            "src/../a.txt",
            ".env",
            ".github/ci.yml",
            &full("src/a.txt"),
            &full("SRC\\a.txt").to_uppercase(),
        ] {
            for tool in ["Edit", "Write", "NotebookEdit"] {
                assert!(edits(tool, path), "{tool} {path}");
            }
        }
        let outside = other.join("a.txt").to_string_lossy().into_owned();
        for path in [
            "",
            ".",
            "..",
            "../two/a.txt",
            "src/../../two/a.txt",
            "linked/a.txt",
            "dangling/a.txt",
            "linked",
            ".git",
            ".GIT",
            ".git.",
            "a/.git/config",
            "a.txt:stream",
            "a.txt.",
            "a.txt ",
            "C:a.txt",
            "/a.txt",
            "//host/share/a.txt",
            "~/a.txt",
            " ~/a.txt",
            "~/a.txt/../../../two/a",
            &outside,
            &full(".git"),
            &format!("{}2/a.txt", copy.to_string_lossy()),
        ] {
            assert!(!edits("Write", path), "{path}");
        }
        assert!(!edits("Bash", "a.txt") && !edits("mcp__x__Write", "a.txt"));
        let missing = dir.path().join("missing");
        assert!(!super::edits_own_copy(&missing, &missing, "Write", &json!({"file_path": "a.txt"})));
        // A project in a subfolder of its repository: the rest of the copy is this conversation's too.
        let from_src = |path: &str| super::edits_own_copy(&copy, &copy.join("src"), "Write", &json!({ "file_path": path }));
        assert!(from_src("a.txt") && from_src("../a.txt") && !from_src("../.git") && !from_src("../../two/a.txt"));
    }

    #[test]
    fn a_file_name_never_adds_a_word_to_the_line_that_starts_the_sandbox() {
        let line =
            |arg: &str, powershell| super::shell_line(&["run".into(), format!("p={}", super::literal(arg)), "--".into()], powershell);
        assert_eq!(line("x\u{2019};calc#.pem", true).unwrap(), "& 'run' 'p=''x\u{2019}\u{2019};calc#.pem''' '--'");
        for quote in ['\u{2018}', '\u{201a}', '\u{201b}'] {
            assert!(line(&format!("a{quote}b"), true).unwrap().contains(&format!("a{quote}{quote}b")));
        }
        // PowerShell 5.1 would hand the runner more options for a space inside double quotes, and version 7 reads this one.
        assert_eq!(line("Sean O'Brien", true).unwrap(), r#"& 'run' 'p="Sean\u0020O''Brien"' '--'"#);
        assert!(super::shell_line(&["run".into(), "p=\"x' -s full\"".into(), "--".into()], true).is_none());
    }

    #[test]
    fn a_script_that_must_open_with_its_own_statement_keeps_the_first_line() {
        for script in
            ["param($a)\n$a", "# note\nusing namespace System.IO\n[File]", "[CmdletBinding()]param()", "<# a\nb #>\nParam  (\n$a)"]
        {
            assert_eq!(super::powershell_script(script), script);
        }
        for script in ["npm test", "# only", "<# open", "[IO.File]::ReadAllText('a')", "# note\nnpm test"] {
            assert!(super::powershell_script(script).strip_suffix(script).is_some_and(|start| !start.is_empty() && !start.contains('\n')));
        }
    }

    #[cfg(windows)]
    #[test]
    fn the_stores_powershell_is_a_shell_and_a_link_to_nothing_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let (gone, link) = (dir.path().join("gone"), dir.path().join("pwsh.exe"));
        std::fs::create_dir(&gone).unwrap();
        junction::create(&gone, &link).unwrap();
        std::fs::remove_dir(&gone).unwrap();
        assert!(super::shell_path(&link, true).is_none() && super::shell_path(&gone, true).is_none());
        let apps = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("Microsoft/WindowsApps");
        for alias in std::fs::read_dir(apps).into_iter().flatten().flatten().map(|entry| entry.path()) {
            if alias.extension().is_some_and(|ext| ext == "exe") && alias.canonicalize().is_err() {
                assert_eq!(super::shell_path(&alias, true).as_ref(), Some(&alias));
                assert!(super::shell_path(&alias, false).is_none(), "WSL's bash hides behind one too");
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_copys_command_reads_the_program_folders_of_the_path_and_nothing_wider() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let make = |name: &str| {
            let path = base.join(name);
            std::fs::create_dir_all(&path).unwrap();
            path
        };
        let program = |name: &str| {
            let path = make(name);
            std::fs::write(path.join("tool.EXE"), "").unwrap();
            path
        };
        std::fs::write(program("Apps/nodejs").join("cacert.pem"), "").unwrap();
        let (node, tool) = (program("Apps/nodejs"), program("home/tools/bin"));
        program("Apps/nodejs/inner");
        // The person's own folder may be a repository; any other one keeps what lies in it.
        make("home/.git");
        make("repo/.git");
        let keys = program("keys");
        std::fs::write(keys.join(".env"), "").unwrap();
        let wide = [
            program("home"),
            program("data/copies"),
            program("home/.ssh/bin"),
            program("repo/node_modules/.bin"),
            program("it's"),
            make("notes"),
            keys,
            base.clone(),
            base.ancestors().last().unwrap().into(),
        ];
        let gone = base.join("gone");
        let path = std::env::join_paths([&node, &node.join("inner"), &tool, &gone].into_iter().chain(&wide)).unwrap();
        let text = |path: &Path| super::unified(path.to_str().unwrap());
        let (home, data) = (super::normal(&text(&base.join("home"))), super::normal(&text(&base.join("data"))));
        assert_eq!(super::program_folders(&path, std::slice::from_ref(&home), &[data]), [text(&node), text(&tool)]);
        assert!(super::program_folders(std::ffi::OsStr::new("bin;.;"), &[home], &[]).is_empty(), "a relative folder names no program");
    }

    #[test]
    fn a_never_touch_path_is_read_only_in_the_sandbox_profile() {
        let project = tempfile::tempdir().unwrap();
        let root = project.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("legacy")).unwrap();
        let mut config = super::data_sandbox_config(&root, true);
        super::keep_read_only(&mut config, &[root.join("legacy")]);
        let id = config["default_permissions"].as_str().unwrap().to_string();
        let filesystem = &config[&format!("permissions.{id}")]["filesystem"];
        assert_eq!(filesystem[super::unified(&root.join("legacy").to_string_lossy())], "read");
        assert_eq!(filesystem[":workspace_roots"]["."], "write", "the rest of the project stays writable");
    }

    #[test]
    fn registered_copy_profile_has_no_ambient_store_grants_and_plan_has_no_write_grant() {
        let temp = tempfile::tempdir().unwrap();
        let _store = crate::store::Store::new(temp.path());
        let root = temp.path().join("copies/one/app");
        std::fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let store = temp.path().canonicalize().unwrap();
        let nested_git = root.join("module/.git");
        std::fs::create_dir_all(&nested_git).unwrap();
        let git_config = nested_git.join("config");
        let key = root.join("module/example.key");
        for path in [&git_config, &key] {
            std::fs::write(path, "synthetic fixture").unwrap();
        }
        for writable in [true, false] {
            let mut config = super::managed_copy_config(&root, writable).unwrap();
            super::keep_read_only(&mut config, &[root.join("keep")]);
            let id = config["default_permissions"].as_str().unwrap();
            let profile = &config[&format!("permissions.{id}")];
            let fs = &profile["filesystem"];
            assert_eq!(fs[":root"], "deny");
            assert_eq!(fs[":minimal"], "read");
            assert_eq!(fs[super::unified(root.to_str().unwrap())], if writable { "write" } else { "read" });
            assert_eq!(fs[super::unified(root.join("keep").to_str().unwrap())], "read");
            assert_eq!(fs[super::unified(nested_git.to_str().unwrap())], "read");
            assert_eq!(fs[super::unified(root.join("module").to_str().unwrap())], "read");
            for path in [&git_config, &key] {
                assert_eq!(fs[super::unified(path.to_str().unwrap())], "deny");
            }
            for outside in [&store, &store.join("copies"), &store.join("copies/two")] {
                assert!(fs.get(super::unified(outside.to_str().unwrap())).is_none(), "{}", outside.display());
            }
        }
        let protected = store.join("protected-fixture.txt");
        std::fs::write(&protected, "fixture").unwrap();
        std::fs::hard_link(&protected, root.join("duplicate.txt")).unwrap();
        assert!(super::managed_copy_config(&root, true).is_none());
        assert!(super::managed_copy_config(&root, false).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn only_a_checked_store_copy_gets_a_scoped_guarded_command() {
        use crate::{cli::Cli, model::Permissions};
        let temp = tempfile::tempdir().unwrap();
        let _store = crate::store::Store::new(temp.path());
        let root = temp.path().join("copies/one/app");
        std::fs::create_dir_all(&root).unwrap();
        // A runner's temporary folder can be spelled with 8.3 short names; callers pass the resolved long root.
        let root = super::working_root(&root).unwrap();
        let native = Cli { command: "C:/fixtures/codex.exe".into(), prefix: vec![] };
        let resolve = |_: &str| Some(Cli { command: "C:/fixtures/node.exe".into(), prefix: vec![] });
        let input = json!({"command":"node proof.js"});
        let argv =
            super::guarded_argv(&root, Permissions::AcceptEdits, "Bash", &input, Some(&native), &resolve, Some((&root, &[]))).unwrap();
        let profile = argv.iter().find(|arg| arg.starts_with("permissions.faber-")).unwrap();
        assert!(profile.contains("':root'='deny'"));
        assert!(profile.contains("/copies/one/app'='write'"));
        assert!(!profile.contains("/copies/two"));
        assert!(super::guarded_argv(&root, Permissions::AcceptEdits, "Bash", &input, Some(&native), &resolve, None).is_none());
        let other = temp.path().join("copies/two/app");
        std::fs::create_dir_all(&other).unwrap();
        assert!(
            super::guarded_argv(&root, Permissions::AcceptEdits, "Bash", &input, Some(&native), &resolve, Some((&other, &[]))).is_none()
        );
        let kept = root.join("kept");
        std::fs::create_dir_all(kept.join("notes")).unwrap();
        let existing = kept.join("notes/keep.txt");
        std::fs::write(&existing, "fixture").unwrap();
        let paths = [existing, root.join("another/future.txt"), other.join("other.txt")];
        let argv =
            super::guarded_argv(&root, Permissions::AcceptEdits, "Bash", &input, Some(&native), &resolve, Some((&root, &paths))).unwrap();
        let profile = argv.iter().find(|arg| arg.starts_with("permissions.faber-")).unwrap();
        assert!(profile.contains("/copies/one/app/kept'='read'"));
        assert!(profile.contains("/copies/one/app'='read'"));
        assert!(!profile.contains("/copies/two"));
        let long = json!({"command":format!("node {}", "x".repeat(24_001))});
        assert!(super::guarded_copy_input(&root, Permissions::AcceptEdits, "Bash", &long, Some(&native), &resolve, (&root, &[])).is_none());
        let _nested_store = crate::store::Store::new(&root.join("other-store"));
        assert!(
            super::guarded_argv(&root, Permissions::AcceptEdits, "Bash", &input, Some(&native), &resolve, Some((&root, &[]))).is_none()
        );
    }

    #[test]
    fn size_boundary_round3_filesystem_roots_remain_absolute() {
        use crate::model::PlanSize::{Normal, Small};
        for (root, outside) in [("/project", "/"), ("C:/project", "C:/"), ("C:/project", "C:/sub/..")] {
            for (tool, input) in [("Read", json!({"file_path":outside})), ("Bash", json!({"command":format!("ls {outside}")}))] {
                let size = super::plan_boundary(root, root, &[], &[], false, tool, &input, false).0;
                assert!(size >= Normal, "{root}: {tool} {input} was {size:?}");
            }
        }
        for root in ["/", "C:/"] {
            assert_eq!(super::plan_boundary(root, root, &[], &[], false, "Read", &json!({"file_path":"file.txt"}), false).0, Small);
        }
    }

    #[test]
    fn size_boundary_round3_double_dash_keeps_option_shaped_operands() {
        use crate::model::PlanSize::{Risky, Small};
        let input = json!({"command":"cat -- -n"});
        assert_eq!(super::plan_boundary("C:/project", "C:/project", &[], &["C:/project/-n".into()], false, "Bash", &input, false).0, Risky);
        assert_eq!(
            super::plan_probe("C:/project", "Bash", &input, |p| Ok(if p.file_name().is_some_and(|s| s == "-n") { Risky } else { Small }),)
                .0,
            Risky
        );
        assert_eq!(
            super::plan_paths("C:/project", "Bash", &json!({"command":"cat -n -- -n --force --"})),
            ["C:/project", "-n", "--force", "--"]
        );
    }

    #[test]
    fn size_boundary_round5_worktree_ancestors_are_not_project_credentials() {
        use crate::model::PlanSize::{Risky, Small};
        let ancestor = tempfile::tempdir().unwrap();
        let root = ancestor.path().join(".claude/worktrees/project");
        std::fs::create_dir_all(&root).unwrap();
        let root = super::unified(&root.canonicalize().unwrap().to_string_lossy());
        let cwd = root.as_str();
        for file in ["src/plain.rs", ".env.example"] {
            assert_eq!(super::plan_boundary(cwd, cwd, &[], &[], false, "Read", &json!({"file_path":file}), false), (Small, None));
        }
        for file in [".claude/settings.json", ".env", "nested/auth.json"] {
            assert_eq!(
                super::plan_boundary(cwd, cwd, &[], &[], false, "Read", &json!({"file_path":file}), false),
                (Risky, Some("credentials"))
            );
        }
    }

    #[test]
    fn size_boundary_directory_deletes_are_risky_and_single_file_deletes_keep_path_rules() {
        use crate::model::PlanSize::{Risky, Small};
        let folder = tempfile::tempdir().unwrap();
        let root = super::unified(&folder.path().canonicalize().unwrap().to_string_lossy());
        let cwd = root.as_str();
        std::fs::create_dir(folder.path().join("src")).unwrap();
        std::fs::create_dir(folder.path().join("src/.git")).unwrap();
        std::fs::write(folder.path().join("src/.env"), "synthetic").unwrap();
        std::fs::write(folder.path().join("plain.txt"), "synthetic").unwrap();
        for (tool, input, expected) in [
            ("Bash", json!({"command":"rm -r src"}), Risky),
            ("Bash", json!({"command":"rm -rf src"}), Risky),
            ("Bash", json!({"command":"rm -- src"}), Risky),
            ("Bash", json!({"command":"rmdir src"}), Risky),
            ("PowerShell", json!({"command":"Remove-Item -Recurse src"}), Risky),
            ("PowerShell", json!({"command":"Remove-Item -LiteralPath src"}), Risky),
            ("file", json!([{"path":"src","kind":"delete"}]), Risky),
            ("fileChange", json!({"changes":[{"path":"src","kind":{"type":"delete"}}]}), Risky),
            ("Bash", json!({"command":"rm -- plain.txt"}), Small),
            ("file", json!([{"path":"plain.txt","kind":"delete"}]), Small),
        ] {
            let pure = super::plan_boundary(cwd, cwd, &[], &[], true, tool, &input, false);
            let probe = super::plan_probe(cwd, tool, &input, |path| {
                assert!(!path.ends_with("src/.git") && !path.ends_with("src/.env"), "directory contents were probed");
                Ok(Small)
            });
            assert_eq!(pure.0.max(probe.0), expected, "{tool}: {input}");
            if expected == Risky {
                assert_eq!(probe, (Risky, Some("unknown")), "{tool}: {input}");
            }
        }
    }

    #[test]
    fn size_boundary_probe_rejects_network_and_excess_work_before_io() {
        use crate::model::PlanSize::{Risky, Small};
        for input in [
            json!({"file_path":"//attacker/share/x"}),
            json!({"file_path":r"\attacker\s"}),
            json!({"cwd":"//attacker/share","file_path":"x"}),
            json!({"cwd":r"\attacker\s","file_path":"x"}),
            json!({"file_path":r"\\.\pipe\remote"}),
            json!({"file_path":"a/".repeat(65)}),
        ] {
            assert_eq!(super::plan_probe("C:/project", "Read", &input, |_| panic!("I/O before rejection: {input}")).0, Risky);
        }
        for tool in ["Bash", "command"] {
            let input = json!({"command":format!("cat {}", "x ".repeat(8_000))});
            assert_eq!(super::plan_probe("C:/project", tool, &input, |_| panic!("oversized request probed")).0, Risky);
        }
        let mut probes = 0;
        assert_eq!(
            super::plan_probe("/project", "Bash", &json!({"command":format!("cat {}", "x ".repeat(63))}), |_| {
                probes += 1;
                Ok(Small)
            },)
            .0,
            Risky
        );
        assert_eq!(probes, 64);
        assert_eq!(super::plan_probe("/project", "Read", &json!({"file_path":"new.txt"}), |_| Ok(Small)), (Small, None));
    }

    #[test]
    fn size_boundary_copy_root_and_git_deletes_are_risky() {
        use crate::model::PlanSize::{Risky, Small};
        for command in ["rm -rf .", "rm -rf /project", "rm -rf sub/..", "rm -rf .git", "rm .git/config"] {
            assert_eq!(
                super::plan_boundary("/project", "/project", &[], &[], true, "Bash", &json!({"command":command}), false).0,
                Risky,
                "{command}"
            );
        }
        for path in [".", "/project", "sub/..", ".git", ".git/config"] {
            assert_eq!(
                super::plan_boundary("/project", "/project", &[], &[], true, "file", &json!([{"path":path,"kind":"delete"}]), false).0,
                Risky,
                "{path}"
            );
        }
        assert_eq!(super::plan_boundary("/project", "/project", &[], &[], true, "Bash", &json!({"command":"rm -rf src"}), false).0, Small);
    }

    #[test]
    fn size_boundary_git_metadata_and_reads_are_risky() {
        use crate::model::PlanSize::Risky;
        for name in ["config", "hooks/pre-commit", "info/attributes"] {
            assert_eq!(
                super::plan_boundary(
                    "/project",
                    "/project",
                    &[],
                    &[],
                    true,
                    "Write",
                    &serde_json::json!({"file_path":format!(".git/{name}")}),
                    false
                )
                .0,
                Risky
            );
        }
        for key in ["core.fsmonitor", "diff.external", "core.pager", "diff.test.textconv"] {
            assert_eq!(
                super::plan_boundary(
                    "/project",
                    "/project",
                    &[],
                    &[],
                    true,
                    "file",
                    &serde_json::json!([{"path":".git/config","kind":"update","content":key}]),
                    false
                )
                .0,
                Risky
            );
        }
        for command in ["git status", "git diff", "git log", "git show", "git ls-files", "git --no-pager diff --no-ext-diff"] {
            assert_eq!(
                super::plan_boundary("/project", "/project", &[], &[], false, "Bash", &serde_json::json!({"command":command}), false),
                (Risky, Some("unknown")),
                "{command}"
            );
        }
    }

    #[test]
    fn size_boundary_windows_aliases_fail_closed_on_every_platform() {
        use crate::model::PlanSize::Risky;
        for path in [
            "D:secret.txt",
            "env:GH_TOKEN",
            "temp:/x",
            "HKCU:/Software",
            "C:/project/file:stream",
            r"\\localhost\C$\data\x",
            "/data/x",
            "local/.. /outside",
            "C:Users/../notes",
            "FileSystem::C:/outside/x",
            "Microsoft.PowerShell.Core\\FileSystem::C:/outside/x",
            "/c/outside/x",
            "/cygdrive/c/outside/x",
            "FABER~1/x",
            "CLAUDE~1/x",
            "C:/data. /x",
            "C:/data./x",
            "C:/data /x",
            "C:/data./../data /x",
            ".CLAUDE./x",
        ] {
            assert_eq!(
                super::plan_boundary(
                    "C:/project",
                    "C:/project",
                    &["C:/data".into()],
                    &[],
                    false,
                    "Read",
                    &serde_json::json!({"file_path":path}),
                    false
                )
                .0,
                Risky,
                "{path}"
            );
        }
        for (data, path) in [(r"\\?\C:\data", "C:/data/x"), ("C:/data", r"\\?\C:\data\x")] {
            assert_eq!(
                super::plan_boundary("C:/project", "C:/project", &[data.into()], &[], false, "Read", &json!({"file_path":path}), false),
                (Risky, Some("data"))
            );
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn size_boundary_posix_names_remain_distinct() {
        assert_eq!(
            super::plan_boundary(
                "/tmp/project",
                "/tmp/project",
                &[],
                &[],
                false,
                "command",
                &json!({"cwd":r"/tmp/outside\../project","command":"cat report.txt"}),
                false
            )
            .0,
            crate::model::PlanSize::Risky
        );
        assert_eq!(
            super::plan_boundary(
                "/tmp/project",
                "/tmp/project",
                &[],
                &[],
                false,
                "Write",
                &json!({"file_path":r"../outside\../project/report.txt"}),
                false
            )
            .0,
            crate::model::PlanSize::Risky
        );
        assert_eq!(
            super::plan_boundary(
                "/project/work.",
                "/project/work.",
                &[],
                &[],
                false,
                "Read",
                &json!({"file_path":"/project/work/x"}),
                false
            )
            .0,
            crate::model::PlanSize::Normal
        );
    }

    #[test]
    fn size_boundary_link_facts_and_glob_patterns_cannot_stay_small() {
        use crate::model::PlanSize::{Normal, Risky, Small};
        for (tool, input) in
            [("Write", serde_json::json!({"file_path":"link/new.txt"})), ("Bash", serde_json::json!({"command":"rm -rf link/victim"}))]
        {
            assert_eq!(super::plan_boundary("/project", "/project", &[], &[], true, tool, &input, true), (Risky, Some("outside")));
            assert_eq!(super::plan_boundary("/project", "/project", &[], &[], true, tool, &input, false).0, Small);
        }
        for input in [
            serde_json::json!({"path":".","pattern":"../../**"}),
            serde_json::json!({"pattern":"../../**"}),
            serde_json::json!({"path":"..","pattern":"**"}),
        ] {
            assert!(super::plan_boundary("/project", "/project", &[], &[], false, "Glob", &input, false).0 >= Normal);
        }
        assert_eq!(
            super::plan_boundary("/project", "/project", &[], &[], false, "Glob", &json!({"path":"src*","pattern":"*.rs"}), false).0,
            Risky
        );
    }
    use super::*;

    #[test]
    fn a_word_that_names_a_place_outside_the_folder_is_told_apart() {
        for root in ["C:\\Work\\app", "\\\\?\\C:\\Work\\app"].into_iter().filter(|_| cfg!(windows)) {
            for word in [
                "../app2/a",
                "..",
                "C:\\Work\\app2\\a",
                "/c/work/app2",
                "/d",
                "~/a",
                "$HOME/a",
                ">../a",
                "$USERPROFILE/a",
                "$APPDATA\\a",
                "%TEMP%\\a",
                "$env:TEMP",
                "${HOME}/a",
                "$PWD/../other/a",
                "$dir/../a",
                "--out=../a",
                "/etc/hosts",
                "\\\\pc\\x",
            ] {
                assert!(leaves_folder(root, word), "{word}");
            }
            for word in [
                "src/../a.rs",
                "C:/work/APP/a",
                "/c/Work/app/src",
                "2>/dev/null",
                "$PWD/a",
                "$homes/a",
                "$file",
                "-n",
                "a",
                "https://x.com/a",
                "\\d+",
                "\\",
                "origin/main",
            ] {
                assert!(!leaves_folder(root, word), "{word}");
            }
        }
        assert!(
            leaves_folder("/work/app", "/work/app2/a") && leaves_folder("/work/app", "../b") && !leaves_folder("/work/app", "/work/app/a")
        );
    }

    #[test]
    fn isolated_faber_command_uses_only_the_shipped_executable() {
        let cli = Path::new("trusted-faber.exe");
        assert_eq!(faber_command(&json!({"command":"faber asks --json"}), cli).unwrap(), ["trusted-faber.exe", "asks", "--json"]);
        assert!(faber_command(&json!({"command":"other asks"}), cli).is_none());
        assert!(faber_command(&json!({"command":"faber asks; other"}), cli).is_none());
    }

    #[test]
    fn review3_sensitive_roots_include_canonical_home_drive_and_system_subtrees() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let system: Vec<PathBuf> = ["Windows", "Program Files", "AppData"].into_iter().map(|name| dir.path().join(name)).collect();
        std::fs::create_dir(&home).unwrap();
        for root in &system {
            std::fs::create_dir_all(root.join("nested")).unwrap();
        }
        assert!(sensitive_root(&working_root(&home).unwrap(), Some(&home), &system));
        for root in &system {
            assert!(sensitive_root(&working_root(&root.join("nested")).unwrap(), Some(&home), &system));
        }
        let root = working_root(dir.path()).unwrap();
        assert!(sensitive_root(root.ancestors().last().unwrap(), Some(&home), &system));
        assert!(!sensitive_root(&root.join("Windows-other"), Some(&home), &system));
        assert!(!sensitive_root(&home.join("project"), Some(&home), &system));
    }

    #[test]
    #[cfg(windows)]
    fn network_link_targets_are_rejected_before_lookup_below_the_link() {
        let seen = std::cell::RefCell::new(Vec::new());
        let probe = |path: &Path| {
            seen.borrow_mut().push(path.to_path_buf());
            Ok((path == Path::new("E:/project/link")).then(|| PathBuf::from("\\\\?\\UNC\\host\\share")))
        };
        assert!(!local_links(Path::new("E:/project/link/key"), &probe, 40));
        assert!(!seen.borrow().iter().any(|p| p == Path::new("E:/project/link/key")));
    }

    #[test]
    fn project_temp_files_stay_in_the_root_and_cannot_follow_a_junction_outside() {
        let root = tempfile::tempdir().unwrap();
        assert!(prepare_tmp(root.path()));
        assert!(root.path().join(".faber/tmp").is_dir());
        let linked = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        junction::create(outside.path(), linked.path().join(".faber")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), linked.path().join(".faber")).unwrap();
        assert!(!prepare_tmp(linked.path()));
        assert!(!outside.path().join("tmp").exists());
    }

    #[cfg(windows)]
    #[test]
    fn project_temp_files_do_not_use_a_junction_within_the_root() {
        let root = tempfile::tempdir().unwrap();
        let redirected = root.path().join("elsewhere");
        std::fs::create_dir(&redirected).unwrap();
        junction::create(&redirected, root.path().join(".faber")).unwrap();
        assert!(!prepare_tmp(root.path()));
        assert!(!redirected.join("tmp").exists());
    }

    #[cfg(windows)]
    #[test]
    fn project_temp_files_allow_a_checked_workspace_alias() {
        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("project");
        let alias = root.path().join("alias");
        std::fs::create_dir(&project).unwrap();
        junction::create(&project, &alias).unwrap();
        assert!(prepare_tmp(&alias));
        assert!(project.join(".faber/tmp").is_dir());
    }

    #[cfg(windows)]
    #[test]
    fn project_temp_files_can_be_prepared_by_concurrent_commands() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path();
        let start = std::sync::Barrier::new(4);
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    start.wait();
                    assert!(prepare_tmp(folder));
                });
            }
        });
    }

    #[cfg(windows)]
    #[test]
    fn project_temp_files_can_reuse_but_not_create_a_store_directory() {
        let root = tempfile::tempdir().unwrap();
        let _store = crate::store::Store::new(root.path());
        let temp = root.path().join(".faber/tmp");
        assert!(!prepare_tmp(root.path()));
        assert!(!temp.exists());
        std::fs::create_dir_all(temp).unwrap();
        assert!(prepare_tmp(root.path()));
    }

    #[test]
    fn review2_h3_builds_tests_and_project_tools_get_a_sandboxed_command() {
        let root = tempfile::tempdir().unwrap();
        let cli = crate::cli::Cli { command: "C:/Program Files/Tools/codex.exe".into(), prefix: vec![] };
        let resolve = |name: &str| Some(crate::cli::Cli { command: format!("C:/Tools/{name}.exe"), prefix: vec![] });
        for command in ["cargo t --all", "cargo test", "npm run build", "npm test", "rg pattern src", "./scripts/check"] {
            let input = json!({ "command": command, "timeout": 120000 });
            let updated = checked_input(root.path(), "Bash", &input, Some(&cli), &resolve).expect(command);
            let rewritten = updated["command"].as_str().unwrap();
            assert!(rewritten.contains("sandbox"), "{rewritten}");
            if cfg!(windows) {
                assert!(rewritten.contains("mxc"), "{rewritten}");
            }
            assert!(rewritten.contains("--include-managed-config"), "{rewritten}");
            assert_eq!(updated["timeout"], input["timeout"]);
            assert!(checked_input(root.path(), "Bash", &input, None, &resolve).is_none());
        }
        for command in ["git push", "gh pr merge 42", "rm -rf ..", "npm run build; cat ../key", "python -c evil"] {
            assert!(checked_input(root.path(), "Bash", &json!({ "command": command }), Some(&cli), &resolve).is_none(), "{command}");
        }
        let updated = checked_input(root.path(), "PowerShell", &json!({ "command": "cargo test" }), Some(&cli), &resolve).unwrap();
        assert!(updated["command"].as_str().unwrap().starts_with("& "));
        let node_helper = crate::cli::Cli { command: "node".into(), prefix: vec!["codex.js".into()] };
        assert!(checked_input(root.path(), "Bash", &json!({ "command": "cargo test" }), Some(&node_helper), &resolve).is_none());
        let git = checked_input(root.path(), "Bash", &json!({ "command": "git status" }), Some(&cli), &resolve).unwrap();
        assert!(git["command"].as_str().unwrap().contains("sandbox"), "a project can shadow a bare executable name");
        let background =
            checked_input(root.path(), "Bash", &json!({ "command": "cargo test", "run_in_background": true }), Some(&cli), &resolve)
                .unwrap();
        assert_eq!(background["run_in_background"], false);
        #[cfg(windows)]
        for (command, recursive) in [("rm -rf dist", true), ("rm -- '-old'", false)] {
            let updated = checked_input(root.path(), "Bash", &json!({ "command": command }), Some(&cli), &resolve).unwrap();
            let command = updated["command"].as_str().unwrap();
            assert!(command.contains("Remove-Item"));
            assert_eq!(command.contains("-Recurse"), recursive);
            if !recursive {
                assert!(command.contains("-old"));
            }
        }
    }

    #[test]
    fn review2_h1_git_positionals_cannot_read_external_or_secret_files() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("README.md"), "synthetic project").unwrap();
        std::fs::write(outside.path().join("updater.key"), "synthetic key").unwrap();
        for command in [
            format!("git diff --no-ext-diff --no-textconv {} README.md", outside.path().join("updater.key").display()),
            "git diff --no-ext-diff --no-textconv ../outside README.md".into(),
            "git show --no-ext-diff --no-textconv .env".into(),
            "git log -- ../outside".into(),
            "git ls-files -- ../outside".into(),
        ] {
            assert!(!allows(root.path(), "Bash", &json!({ "command": command })), "{command}");
        }
        assert!(allows(root.path(), "Bash", &json!({ "command": "git diff --no-ext-diff --no-textconv HEAD README.md" })));
        assert!(allows(root.path(), "Bash", &json!({ "command": "git log --grep push -n 5" })));
    }

    #[test]
    fn review2_h1_git_positionals_use_the_directory_selected_with_c() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("src")).unwrap();
        #[cfg(windows)]
        junction::create(outside.path(), root.path().join("src/escape")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), root.path().join("src/escape")).unwrap();
        assert!(!allows(
            root.path(),
            "Bash",
            &json!({ "command": "git -C src diff --no-ext-diff --no-textconv escape/private.txt README.md" })
        ));
    }

    #[test]
    fn git_relative_arguments_work_when_the_trusted_root_contains_a_tilde() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("working~1");
        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join("README.md"), "synthetic project").unwrap();
        for command in ["git -C . log --grep push -n 5", "git diff --no-ext-diff --no-textconv HEAD README.md"] {
            assert!(allows(&root, "Bash", &json!({ "command": command })), "{command}");
        }
        assert!(!allows(&root, "Bash", &json!({ "command": "git -C ~/outside status" })));
        assert!(!allows(&root, "Bash", &json!({ "command": "git log -- ../outside" })));
    }

    #[test]
    #[cfg(windows)]
    fn review2_m1_network_prefixes_are_rejected_without_filesystem_lookup() {
        for value in ["//h/s", "\\/h/s", "//./C:/x", "\\\\h\\s", "\\\\?\\C:\\x", "C:relative", "\\drive-relative"] {
            assert!(!local_path(value), "{value}");
        }
        for value in ["E:/project/file", "src/file", "."] {
            assert!(local_path(value), "{value}");
        }
    }

    #[test]
    fn h2_h3_m1_paths_resolve_existing_ancestors_and_never_touch_git_or_the_root() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join(".git")).unwrap();
        for path in ["src/new.rs", "docs/a b.txt", ".env"] {
            assert!(allows(root.path(), "Write", &json!({ "file_path": path })), "{path}");
        }
        for path in [".", "../other", ".git", ".git/config", ".git/hooks/pre-commit", "~/.bashrc", ".claude/settings.json", ".mcp.json"] {
            assert!(!allows(root.path(), "Write", &json!({ "file_path": path })), "{path}");
        }
        assert!(!allows(root.path(), "Write", &json!({ "file_path": outside.path().join("new") })));
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), root.path().join("escape")).unwrap();
        #[cfg(windows)]
        junction::create(outside.path(), root.path().join("escape")).unwrap();
        assert!(!allows(root.path(), "Write", &json!({ "file_path": "escape/new" })));
        assert!(!allows(root.path(), "Read", &json!({ "file_path": "escape/key" })));
        std::fs::create_dir(root.path().join("dist")).unwrap();
        #[cfg(windows)]
        junction::create(outside.path(), root.path().join("dist/escape")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), root.path().join("dist/escape")).unwrap();
        assert!(!allows(root.path(), "Bash", &json!({ "command": "rm -rf dist" })));
        std::fs::create_dir_all(root.path().join("nested/.git/hooks")).unwrap();
        assert!(!allows(root.path(), "Bash", &json!({ "command": "rm -rf nested" })));
    }

    #[test]
    fn c1_l1_secrets_are_refused_but_environment_templates_and_local_env_writes_work() {
        let root = tempfile::tempdir().unwrap();
        for path in
            [".env", ".env.local", ".env.production", ".env.test.local", "backup-updater.key.old", ".claude.json", ".npmrc", "private.pem"]
        {
            assert!(!allows(root.path(), "Read", &json!({ "file_path": path })), "{path}");
        }
        for path in [".env.example", ".env.sample", ".env.template", ".env.dist", "src/main.rs"] {
            assert!(allows(root.path(), "Read", &json!({ "file_path": path })), "{path}");
        }
        assert!(allows(root.path(), "Write", &json!({ "file_path": ".env" })));
    }

    #[test]
    fn grep_must_not_read_secret_descendants() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join(".env"), "synthetic secret").unwrap();
        assert!(!allows(root.path(), "Grep", &json!({ "path": ".", "pattern": "secret" })));
    }

    #[test]
    fn configuration_names_cannot_bypass_protection_with_case_or_windows_suffixes() {
        let root = tempfile::tempdir().unwrap();
        for path in [".MCP.JSON", ".ClAuDe/settings.json", ".GIT/config"] {
            assert!(!allows(root.path(), "Write", &json!({ "file_path": path })), "{path}");
        }
        #[cfg(windows)]
        for path in [".git./config", ".mcp.json.", ".claude. /settings.json"] {
            assert!(!allows(root.path(), "Write", &json!({ "file_path": path })), "{path}");
        }
    }

    #[test]
    fn m1_m2_m3_h4_commands_are_decided_by_argv_and_unknown_syntax_fails_closed() {
        let root = tempfile::tempdir().unwrap();
        for cmd in [
            "rm -rf dist src/legacy",
            "rm -- 'a b.txt'",
            "rmdir build",
            "Remove-Item -LiteralPath 'a b.txt' -Recurse -Force",
            "git status",
            "git -C . log --grep push -n 5",
            "git log --grep 'explain rebase flow'",
            "git diff --no-ext-diff --no-textconv",
        ] {
            assert!(allows(root.path(), "Bash", &json!({ "command": cmd })), "{cmd}");
        }
        for cmd in [
            "rm -rf ..",
            "rm -rf .git",
            "rm -rf .",
            "rm -rf $HOME",
            "rm -rf ~",
            "rm -rf dist; rm -rf /",
            "rm -rf dist/*",
            "cmd /c rd /s /q dist",
            "git push",
            "git.exe 'push' origin HEAD",
            "git -C . push origin HEAD",
            "git config core.fsmonitor evil",
            "git -c alias.p=push p",
            "git restore .",
            "git checkout .",
            "git stash drop",
            "git stash clear",
            "git switch -f main",
            "git branch --delete --force old",
            "git reset --merge",
            "git reset --keep",
            "git update-ref -d refs/heads/main",
            "git reflog expire --expire=now",
            "git worktree remove --force other",
            "gh pr merge 42",
            "gh release create v1",
            "gh api -X DELETE repos/o/r",
            "python -c 'open(\"../x\",\"w\")'",
            "npm run build",
            "git log --output=../outside",
            "git diff --ext-diff",
            "git diff --no-ext-diff --no-textconv --out=../outside",
            "git log --textc",
            "git 'sta'",
        ] {
            assert!(!allows(root.path(), "Bash", &json!({ "command": cmd })), "{cmd}");
        }
    }
}
