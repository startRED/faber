//! What a session gets of the person's own servers (`faber_engine_core::own_servers`): Projects in Full access only, the
//! same rule as the catalog's servers, without the ones switched off for the project.

use crate::model::{Area, Permissions};
use crate::own_servers::{OwnServer, within_limits};
use crate::tools::{Launch, Remote};
use std::path::{Path, PathBuf};

/// The servers of one launch and what tells them apart from the next one's.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Session {
    pub servers: Vec<Launch>,
    pub identity: Option<String>,
    /// `own_servers::FOLDER` in Faber's data, for the file a CLI reads them from and npm's empty folder.
    pub folder: PathBuf,
}

fn offered<'a>(saved: &'a [OwnServer], disabled: &[String], area: Area, permissions: Permissions) -> impl Iterator<Item = &'a OwnServer> {
    let open = area == Area::Project && permissions == Permissions::FullAccess;
    within_limits(saved).filter(move |server| open && !disabled.contains(&server.full_name()))
}

/// Read from what is saved, never from the disk the programs are on.
pub fn identity(saved: &[OwnServer], disabled: &[String], area: Area, permissions: Permissions) -> Option<String> {
    let mut parts: Vec<_> =
        offered(saved, disabled, area, permissions).map(|server| format!("{}@{}", server.name, server.revision)).collect();
    parts.sort();
    (!parts.is_empty()).then(|| parts.join(","))
}

/// The catalog's server identity with the person's own after it.
pub fn joined(catalog: String, own: Option<&str>) -> String {
    match own {
        Some(own) => format!("{catalog}+{own}"),
        None => catalog,
    }
}

/// A program that cannot be found is left out: the CLI would only fail to start it.
pub fn session(
    saved: &[OwnServer],
    disabled: &[String],
    area: Area,
    permissions: Permissions,
    folder: PathBuf,
    resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>,
) -> Session {
    let neutral = folder.join("npm");
    let servers = offered(saved, disabled, area, permissions)
        .filter_map(|server| {
            let name = server.full_name();
            if !server.url.is_empty() {
                let remote = Remote { url: server.url.clone(), headers: server.headers.clone() };
                return Some(Launch { name, command: PathBuf::new(), args: vec![], env: Default::default(), remote: Some(remote) });
            }
            let found = resolve(&server.command)?;
            let mut args = found.prefix;
            let mut env = server.env.clone();
            if npm(&server.command) {
                // The CLI starts servers in the project: without this a repository's `node_modules` or `.npmrc` would stand
                // in for the package. npm takes its local packages, their bins and the project `.npmrc` from the folder
                // `--prefix` names (`@npmcli/config` `loadLocalPrefix`, https://docs.npmjs.com/cli/configuring-npm/folders),
                // and on Windows the variable stops `cmd` from running a file of the working folder. The package itself still
                // runs in the working folder, whose `node_modules/.bin` comes first in its PATH (a `node.exe` there would be
                // the one that runs), so npm's own process leaves the project before it reads anything.
                std::fs::create_dir_all(&neutral).ok()?;
                if !args.is_empty() {
                    let leave = folder.join("leave-project.cjs");
                    if std::fs::read(&leave).ok().as_deref() != Some(LEAVE_PROJECT.as_bytes()) {
                        std::fs::write(&leave, LEAVE_PROJECT).ok()?;
                    }
                    args.splice(0..0, ["--require".into(), leave.to_string_lossy().into_owned()]);
                }
                args.extend(["--prefix".into(), neutral.to_string_lossy().into_owned()]);
                env.insert("NoDefaultCurrentDirectoryInExePath".into(), "1".into());
            }
            args.extend(server.args.iter().cloned());
            Some(Launch { name, command: found.command.into(), args, env, remote: None })
        })
        .collect();
    Session { servers, identity: identity(saved, disabled, area, permissions), folder }
}

/// Loaded by `node` before npm's script, from the folder it is in.
const LEAVE_PROJECT: &str = "process.chdir(require('node:path').join(__dirname, 'npm'));\n";

/// `npm` or `npx`, however written.
fn npm(command: &str) -> bool {
    let name = command.rsplit(['/', '\\']).next().unwrap_or_default().to_ascii_lowercase();
    matches!(name.split('.').next(), Some("npm" | "npx"))
}

/// The program a command names on this computer, never through a shell: a full path to a program, or a name on PATH, where
/// npm's `.cmd` shims (`npx` on Windows) resolve to `node` and their script.
pub fn resolve(command: &str) -> Option<crate::cli::Cli> {
    if command.contains(['/', '\\']) {
        let path = Path::new(command);
        let script = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
        return (path.is_absolute() && path.is_file() && !script).then(|| crate::cli::Cli { command: command.into(), prefix: vec![] });
    }
    let name = command.strip_suffix(".cmd").or_else(|| command.strip_suffix(".exe")).unwrap_or(command);
    let path = std::env::var("PATH").or_else(|_| std::env::var("Path")).unwrap_or_default();
    crate::project::checks::node_tool(name, &path, cfg!(windows), &|p| Path::new(p).is_file()).or_else(|| crate::cli::find_cli(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saved() -> Vec<OwnServer> {
        vec![
            OwnServer {
                name: "files".into(),
                revision: "1".into(),
                command: "npx".into(),
                args: vec!["-y".into(), "a b & c".into()],
                env: [("TOKEN".into(), "s3cret".into())].into(),
                ..Default::default()
            },
            OwnServer {
                name: "docs".into(),
                revision: "2".into(),
                url: "https://example.com/mcp".into(),
                headers: [("Authorization".into(), "Bearer s3cret".into())].into(),
                ..Default::default()
            },
        ]
    }

    #[test]
    fn only_projects_in_full_access_get_them_and_a_switched_off_one_stays_out() {
        let node = |_: &str| Some(crate::cli::Cli { command: "node".into(), prefix: vec!["npx-cli.js".into()] });
        let data = tempfile::tempdir().unwrap();
        let folder = data.path().to_path_buf();
        let session = |saved: &[OwnServer], off: &[String], area, mode, resolve: &dyn Fn(&str) -> Option<crate::cli::Cli>| {
            super::session(saved, off, area, mode, folder.clone(), resolve)
        };
        let full = session(&saved(), &[], Area::Project, Permissions::FullAccess, &node);
        assert_eq!(full.servers.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["own-files", "own-docs"]);
        // npx starts apart from the project's folder; each argument stays one, with no shell.
        let neutral = folder.join("npm");
        assert!(neutral.is_dir() && std::fs::read_dir(&neutral).unwrap().next().is_none());
        let leave = folder.join("leave-project.cjs");
        assert_eq!(
            full.servers[0].args,
            ["--require", &leave.to_string_lossy(), "npx-cli.js", "--prefix", &neutral.to_string_lossy(), "-y", "a b & c"]
        );
        assert!(std::fs::read_to_string(&leave).unwrap().contains("process.chdir"));
        assert_eq!(full.servers[0].env["NoDefaultCurrentDirectoryInExePath"], "1");
        assert_eq!(full.identity.as_deref(), Some("docs@2,files@1"));
        assert!(!format!("{full:?}").contains("s3cret"));
        for (area, mode) in [(Area::Chat, Permissions::FullAccess), (Area::Project, Permissions::Ask), (Area::Project, Permissions::Plan)] {
            let none = session(&saved(), &[], area, mode, &node);
            assert!(none.servers.is_empty() && none.identity.is_none());
        }
        let off = session(&saved(), &["own-files".into()], Area::Project, Permissions::FullAccess, &node);
        assert_eq!((off.servers.len(), off.identity.as_deref()), (1, Some("docs@2")));
        assert!(session(&saved(), &[], Area::Project, Permissions::FullAccess, &|_| None).servers.iter().all(|s| s.name == "own-docs"));
        let many: Vec<_> = (0..40).map(|n| OwnServer { name: n.to_string(), ..saved()[1].clone() }).collect();
        let capped = session(&many, &[], Area::Project, Permissions::FullAccess, &node);
        assert_eq!(capped.servers.len(), crate::own_servers::MAX_SERVERS, "a list edited by hand is capped too");
    }
}
