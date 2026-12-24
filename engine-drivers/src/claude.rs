//! Claude Code driver: one long-lived `claude -p` process per conversation, spoken to in stream-json over stdio.

mod apps;
mod background;
mod commands;
mod test_runs;

use crate::events::{Capabilities, Delivery, EngineEvent, QuietSearchInterrupt, Session, SessionCommand, UserTurn, failure_reason};
pub use crate::model::ClaudeFlags;
use crate::model::{Area, Permissions, Tuning, Vendor, WebSearch};
use crate::persona::{PersonaInput, persona_with};
use crate::proc::{self, Spawner};
use crate::router::{EFFORT, default_model};
use crate::signals::claude_signals;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::{Semaphore, mpsc, oneshot};

#[derive(Debug, Clone)]
pub struct ClaudeLaunch {
    /// User-requested temporary Chat: the CLI must not persist its session.
    pub temporary: bool,
    pub area: Area,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub resume: Option<String>,
    pub user_hooks: bool,
    pub permissions: Permissions,
    /// A side question (such as routing) with its own instructions: no tools, no MCP servers.
    pub instructions: Option<String>,
    /// How the user wants to be called, told to the model once, when the conversation starts (and again, unchanged, each time
    /// it resumes). Ignored for a side question, which has instructions of its own.
    pub user_name: Option<String>,
    /// Fixed research instruction alongside the ordinary persona.
    pub research: Option<crate::persona::Research>,
    /// The person's Chat group words, passed unchanged beside Faber's persona.
    pub group_instructions: Option<String>,
    /// What the installed CLI is known to accept (see `ClaudeFlags`); the default passes none of the newer flags.
    pub flags: ClaudeFlags,
    /// Web search from the settings (R140). Chat and the person's own project sessions only: a side question never reads it.
    pub tuning: Tuning,
    /// Faber's helper tool (R161): offered to a project's own agent, never to a side question.
    pub helper: crate::helper::Helper,
    /// Faber's own browser (R161 step 7): offered to a project's own agent in full access, where the shell has one.
    pub browse: bool,
    /// Faber's conversation tool (`crate::sibling`): a project's own agent that no other agent started.
    pub conversations: bool,
    /// Told when to split a big request into a small team (`persona::LEADS`): a project conversation no agent started and no goal's fix.
    pub leads: bool,
    /// Faber's checks (`crate::verify`): a project's agent in full access, where the shell gives a runner.
    pub verify: bool,
    /// The plan, the status and the closing box (`crate::progress`): a project's own agent.
    pub progress: bool,
    /// Faber's own commands (`crate::faber_tool`): a conversation in Chat or Projects, where the engine holds the table.
    pub faber: bool,
    /// The skills installed from Faber's catalog (`crate::tools`), for a project's agent outside Isolated.
    pub tools: crate::tools::Delivery,
    /// The models of the CLI's own subagents (`helper::Subagents`): a project's own agent that offers the helper tool.
    pub subagents: Option<crate::helper::Subagents>,
}

/// The tools Faber's MCP server holds for a launch: the helper for a project's own agent, the browser where it is offered.
fn mcp_tools(launch: &ClaudeLaunch) -> crate::helper::Tools {
    crate::helper::Tools {
        team: launch.helper == crate::helper::Helper::Is,
        helper: launch.helper == crate::helper::Helper::Offers,
        browse: launch.browse,
        conversation: launch.conversations,
        verify: launch.verify && !launch.tuning.bench_checks_off,
        // The map only reads files: it goes where the checks go.
        map: launch.verify,
        progress: launch.progress,
        faber: launch.faber,
        views: draws(launch),
    }
}

/// Whether Claude Code is told the window can draw MCP Apps: only for the person's own project conversation, in the
/// mode where tool servers run.
fn draws_apps(launch: &ClaudeLaunch) -> bool {
    launch.tuning.apps && launch.area == Area::Project && launch.permissions == Permissions::FullAccess && draws(launch)
}

/// The person's own agent draws with `show_view`.
fn draws(launch: &ClaudeLaunch) -> bool {
    launch.tuning.local.is_none() && crate::show_view::offered(launch.instructions.is_some(), launch.helper)
}

/// The subagents' models of a project's own agent; no other session sets them.
fn subagents_of(launch: &ClaudeLaunch) -> Option<&crate::helper::Subagents> {
    launch.subagents.as_ref().filter(|_| launch.area == Area::Project && launch.helper == crate::helper::Helper::Offers)
}

/// Catalog instructions reach user sessions in both areas; Isolated keeps customizations off.
pub fn offers_tools(_area: Area, permissions: Permissions) -> bool {
    permissions != Permissions::Isolated
}

/// Catalog servers require Full access. The store additionally requires an explicit file-free, setup-free Chat review.
pub fn offers_servers(_area: Area, permissions: Permissions) -> bool {
    permissions == Permissions::FullAccess
}

// Chat stays lean: a fixed list of built-in tools. Ask keeps Chat restricted with no MCP servers; Isolated also drops every
// startup customization; full access leaves the person's own integrations on, with `ToolSearch` so Claude Code loads those
// integrations' tools when needed: without it every definition went into the first request (233k tokens on a PC with three
// servers, 14k with it; docs/history/research/2026-10-22/benchmark-light.md).
const CHAT_TOOLS: &str = "Read,Write,Edit,Glob,Grep,Bash,WebSearch,WebFetch,AskUserQuestion";

/// All a model on this PC is given (R622), in Chat and in Projects: each definition is read at a home PC's speed before the
/// first word. No web search: the one built in runs on its maker's servers.
const LOCAL_TOOLS: &str = "Read,Write,Edit,Glob,Grep,Bash,WebFetch";

/// A fixed list of tools with the shell this mode can use: in a guarded one on Windows only PowerShell starts (`claude_args`).
fn with_shell(tools: &str, permissions: Permissions) -> String {
    if cfg!(windows) && permissions.guarded() { tools.replace("Bash", "PowerShell") } else { tools.into() }
}

/// A quick question on the side (R250) reads, searches and lists, and nothing else.
pub const ASIDE_TOOLS: &str = "Read,Grep,Glob";

/// What a fork of the conversation's session is told for a quick question on the side, on top of what it already knows.
pub const ASIDE_FORKED: &str = "This is a quick side question from the person about this conversation, asked while the main agent \
keeps working. Answer it briefly and plainly. You can only read, search and list files in the working folder: you cannot edit \
files, run commands or browse. If the answer needs an action, say so in one line; the person can send it to the main agent.";

/// The empty integration loadout of a side question: no MCP servers, no settings files, no hooks.
fn claude_exposure_args() -> Vec<String> {
    [
        "--strict-mcp-config",
        "--mcp-config",
        "{\"mcpServers\":{}}",
        "--safe-mode",
        "--setting-sources",
        "",
        "--settings",
        "{\"disableAllHooks\":true}",
    ]
    .map(String::from)
    .to_vec()
}

// Deny rules apply in bypassPermissions too; command patterns are not an OS sandbox, so a command can still reach what the
// file tools cannot. Read rules also stop Edit and Write on the same path in recent CLIs; the Edit rules say it for older ones.
// https://code.claude.com/docs/en/permissions#read-and-edit
const CREDENTIAL_DIRS: [&str; 10] = [
    "~/.claude",
    "~/.codex",
    "~/.gemini",
    "~/.ssh",
    "~/.aws",
    "~/.docker",
    "~/.azure",
    "~/.kube",
    "~/.config/gh",
    "~/AppData/Roaming/GitHub CLI",
];
const CREDENTIAL_FILES: [&str; 4] = ["~/.claude.json*", "~/.git-credentials", "~/.npmrc", "//**/*updater.key*"];

/// Every deny rule of the isolated and full-access modes, one string per rule. They travel in the settings JSON, an array
/// that keeps each rule whole (a rule with a space, such as the GitHub CLI folder, cannot be split there). Where a documented
/// variable (CLAUDE_CONFIG_DIR and the like) moved a sign-in folder, the new place is denied as well.
pub fn tool_deny(var: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    let mut rules = vec!["Edit(//**/.git/**)".to_string()];
    let moved = crate::permissions::relocated_credentials(var);
    let dirs = CREDENTIAL_DIRS.iter().map(|d| format!("{d}/**"));
    let files = CREDENTIAL_FILES.iter().map(|f| (*f).to_string());
    // A network path is written with two slashes as well: how the CLI spells one in a rule could not be checked.
    let moved = moved.into_iter().flat_map(|(p, file)| {
        let forms = if p.starts_with("//") {
            vec![p.clone(), crate::permissions::claude_rule_path(&p)]
        } else {
            vec![crate::permissions::claude_rule_path(&p)]
        };
        forms.into_iter().map(move |rule| if file { rule } else { format!("{rule}/**") })
    });
    for path in dirs.chain(files).chain(moved) {
        rules.push(format!("Read({path})"));
        rules.push(format!("Edit({path})"));
    }
    rules.extend(record_rules());
    rules
}

/// Faber's approval records may be read but never changed (`permissions::FABER_RECORDS`); an Edit rule covers Write too.
/// The person's own MCP servers are under them and may not be read either: they hold keys.
fn record_rules() -> Vec<String> {
    let [kept, trust, storage, models] = crate::permissions::FABER_RECORDS;
    [
        format!("Edit(//**/{kept})"),
        format!("Edit(//**/{trust}/**)"),
        format!("Edit(//**/{storage})"),
        format!("Write(//**/{storage})"),
        format!("Edit(//**/{models})"),
    ]
    .into_iter()
    .chain(crate::permissions::ENGINE_NOTES.map(|name| format!("Edit(//**/{name})")))
    .chain([format!("Read(//**/{}/**)", crate::own_servers::FOLDER)])
    .collect()
}

/// The AI tools' own sign-in files: their names inside a sign-in folder, and where they sit when nothing moved them.
const SIGN_IN_NAMES: [&str; 4] = [".credentials.json", ".claude.json*", "auth.json", "oauth_creds.json"];
const SIGN_IN_FILES: [&str; 5] =
    ["~/.claude/.credentials.json", "~/.claude.json*", "~/.codex/auth.json", "~/.gemini/oauth_creds.json", "//**/*updater.key*"];

/// The deny rules of Full access (R564): the file tools reach every folder, the person's key folders and `.git` included, as
/// commands already did. What stays closed is the AI tools' own sign-in files (a token a file tool read would be saved in
/// the conversation and sent to the model's maker), wherever a documented variable moved their folder, the release signing
/// key, and changes to Faber's approval records.
pub fn full_access_deny(var: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    let moved = crate::permissions::relocated_sign_ins(var).into_iter().flat_map(|p| {
        let rule = crate::permissions::claude_rule_path(&p);
        let forms = if p.starts_with("//") { vec![p, rule] } else { vec![rule] };
        forms.into_iter().flat_map(|dir| SIGN_IN_NAMES.map(|name| format!("{dir}/{name}")))
    });
    SIGN_IN_FILES
        .iter()
        .map(|f| (*f).to_string())
        .chain(moved)
        .flat_map(|path| [format!("Read({path})"), format!("Edit({path})")])
        .chain(record_rules())
        .collect()
}

/// Native tools whose promise Faber does not keep, so the session is not offered them: it closes an idle session (its timer
/// for `ScheduleWakeup` dies with it, unsaid), and no screen draws the findings `ReportFindings` says replace the text.
/// Without them the agent ends its turn and is woken, or writes its findings. `ListAgents` lists the PC's other sessions, which
/// Faber's own conversation tool does for the ones it keeps.
const UNKEPT_TOOLS: [&str; 3] = ["ScheduleWakeup", "ReportFindings", "ListAgents"];

/// The deny rules the web setting adds (R140): Off drops both web tools; Cached has no equivalent in Claude Code, so it keeps
/// searching and stops fetching pages.
fn web_deny(web: WebSearch) -> Vec<String> {
    match web {
        WebSearch::Live => vec![],
        WebSearch::Cached => vec!["WebFetch".into()],
        WebSearch::Off => vec!["WebSearch".into(), "WebFetch".into()],
    }
}

/// The tools a guarded Chat session may use without a card (R140).
fn web_allowed(web: WebSearch) -> Option<&'static str> {
    match web {
        WebSearch::Live => Some("WebSearch,WebFetch"),
        WebSearch::Cached => Some("WebSearch"),
        WebSearch::Off => None,
    }
}

/// Claude Code loads Faber's own guide as a plugin where Projects load the catalog's, when its CLI takes a plugin folder.
fn guide_plugin_loaded(launch: &ClaudeLaunch) -> bool {
    launch.tuning.local.is_none()
        && launch.area == Area::Project
        && offers_tools(launch.area, launch.permissions)
        && launch.flags.plugin_dir
}

/// Only Faber's original guide and original skills are readable without a card.
fn guide_allowed(guide: &crate::guide::Guide, plugin_loaded: bool) -> Vec<String> {
    match guide {
        crate::guide::Guide::Plugin { .. } if plugin_loaded => std::iter::once(crate::guide::SKILL_RULE.to_string())
            .chain(crate::guide::ORIGINAL_SKILLS.iter().map(|(name, _)| format!("Skill(faber-guide:{name})")))
            .collect(),
        crate::guide::Guide::Index { .. } => {
            let Some(file) = guide.file() else { return vec![] };
            let Some(folder) = guide.folder() else { return vec![] };
            std::iter::once(file)
                .chain(crate::guide::ORIGINAL_SKILLS.iter().map(|(name, _)| folder.join("skills").join(name).join("SKILL.md")))
                .map(|file| format!("Read({})", crate::permissions::claude_rule_path(&crate::project::git::native_path(&file))))
                .collect()
        }
        _ => vec![],
    }
}

/// The native permission mode for the next CLI launch.
pub fn permission_mode(mode: Permissions) -> &'static str {
    match mode {
        Permissions::Ask => "default",
        Permissions::AcceptEdits => "acceptEdits",
        Permissions::Plan => "plan",
        Permissions::Auto => "auto",
        Permissions::FullAccess => "bypassPermissions",
        Permissions::Isolated => "default",
    }
}

/// Allows only this tool request; permission modes are chosen when the next process launches.
fn allow_response(tool: &str, input: &Value, reply: Option<&Value>) -> Value {
    let mut response = json!({ "behavior": "allow", "updatedInput": input });
    // A question the agent asked comes back with the user's choices: the question list as it was, plus `answers`.
    if let (true, Some(answers)) = (tool == "AskUserQuestion", reply) {
        response["updatedInput"]["answers"] = answers.clone();
    }
    response
}

/// What a compaction Faber asks for keeps (`/compact <instructions>`, checked on 2.1.302): the summary is all the next turn
/// knows, so the person's words and what is left must survive it, and the file contents and command output it already
/// acted on may go. The CLI's own compaction near its limit keeps its default.
pub const COMPACT_FOCUS: &str = "Keep the person's requests word for word, the plan and what is left of it, decisions and why, open problems, \
the files changed and the commands that check them. Drop file contents and command output already acted on.";

/// How full a conversation gets before Claude Code compacts it. All three models hold 1M and the CLI compacts near 967K,
/// deep into context rot. Haiku thrashes at 100K (the base context eats the room, measured), so it compacts at 150K (R158);
/// Opus and Sonnet are starting points to measure, not proven optima. Unknown models keep the CLI's own.
fn autocompact_window(model: &str) -> Option<String> {
    autocompact_tokens(model).map(|tokens| format!("{}k", tokens / 1000))
}

/// The same point in tokens: the size Faber's context meter counts the conversation against when it passes `--autocompact`.
pub fn autocompact_tokens(model: &str) -> Option<u64> {
    let model = model.to_ascii_lowercase();
    [("haiku", 150_000), ("sonnet", 300_000), ("opus", 400_000), ("fable", 400_000)]
        .into_iter()
        .find(|(name, _)| model.contains(name))
        .map(|(_, tokens)| tokens)
}

/// Which settings files a session of the person's loads. A project's own bring its commands, skills and agents, and with them
/// whatever its settings run: a headless run skips Claude Code's trust prompt, so the engine asks for that trust itself and
/// until then only the person's own load (R598), with the project's written instructions as text. A model on this PC loads
/// none: the person's plugins and hooks were chosen for another AI, and their settings may name another address to answer.
fn setting_sources(launch: &ClaudeLaunch) -> &'static str {
    match launch.area {
        _ if launch.tuning.local.is_some() => "",
        Area::Project if launch.tuning.project_settings => "user,project,local",
        _ => "user",
    }
}

/// What a project session's process gets so that it starts with less text nobody uses (docs/product/cache-router.md#lean-starts).
/// On the process and never in `--settings`, which wins over the person's own settings; `own` says which names they set.
fn lean_env(launch: &ClaudeLaunch, own: &dyn Fn(&str) -> bool) -> Vec<(&'static str, Option<std::ffi::OsString>)> {
    use crate::helper::Helper;
    if launch.area != Area::Project || launch.instructions.is_some() || launch.helper == Helper::Aside || launch.tuning.local.is_some() {
        return vec![];
    }
    // Faber's helpers and conversations do what the CLI's workflows do, within limits the person sees.
    let mut set = vec![("CLAUDE_CODE_DISABLE_WORKFLOWS", "1")];
    let reviews = launch.helper == Helper::Reviewer;
    // One job and no return, so the hour's higher price buys nothing. The other variable is an older way to ask for the hour.
    if (reviews || launch.helper == Helper::Is) && !own("ENABLE_PROMPT_CACHING_1H") {
        set.push(("CLAUDE_CODE_PROMPT_CACHE_TTL", "5m"));
    }
    // Over this many letters the list of skills keeps names alone. Only here: elsewhere it would hide what Faber's guides are for.
    if reviews {
        set.push(("SLASH_COMMAND_TOOL_CHAR_BUDGET", "2000"));
    }
    set.into_iter().filter(|(name, _)| !own(name)).map(|(name, value)| (name, Some(value.into()))).collect()
}

/// Arguments for one long-lived Claude Code process that takes many turns over stdin.
/// Every guarded mode names its permission mode (Ask: `default`, ask before file changes and commands that are not plain
/// reading; Accept edits: `acceptEdits`; Plan: `plan`; Auto: `auto`, or accept edits when the CLI does not list it), so neither
/// the person's CLI settings nor an earlier session can pick a looser one. Full access ("Do not ask") bypasses approvals, keeps the
/// person's integrations and only denies the credential folders. Isolated disables startup integrations and routes tools to
/// Faber's working-folder policy. A side question (router, pulse) always gets the isolated treatment.
pub fn claude_args(launch: &ClaudeLaunch) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--exclude-dynamic-system-prompt-sections",
    ]
    .map(String::from)
    .to_vec();
    // The host always answers the CLI's permission requests over stdio, Full access included: the engine denies and parks them there, as
    // `--permission-prompts none` did, except a question the agent asks the person (`AskUserQuestion`), a card in every mode.
    args.extend(["--permission-prompt-tool".into(), "stdio".into()]);
    let env = |name: &str| std::env::var(name).ok();
    if launch.temporary {
        args.push("--no-session-persistence".into());
    }
    let aside = launch.helper == crate::helper::Helper::Aside;
    // The caller verifies the used folders once, immediately before this launch.
    let tools = &launch.tools;
    let servers: Vec<_> =
        tools.launches().filter(|s| offers_servers(launch.area, launch.permissions) && !tools.disabled_servers.contains(&s.name)).collect();
    if aside {
        // A quick question on the side (R250): only reads in the working folder, none of the person's integrations, and no
        // history: a fork of the conversation's session leaves that session as it was. Every read asks, so the driver checks it with
        // the isolated mode's working-folder policy (secrets, links leading out), whatever mode the conversation is in.
        let settings = json!({ "disableAllHooks": true,
            "permissions": { "blockReadsOutsideWorkingDirectories": true, "deny": tool_deny(&env), "ask": ["Read(//**)", "*"] } });
        for a in
            ["--tools", ASIDE_TOOLS, "--strict-mcp-config", "--mcp-config", "{\"mcpServers\":{}}", "--safe-mode", "--setting-sources", ""]
        {
            args.push(a.into());
        }
        args.extend(["--permission-mode".into(), "bypassPermissions".into(), "--settings".into(), settings.to_string()]);
        args.extend(["--append-system-prompt".into(), launch.instructions.clone().unwrap_or_else(|| ASIDE_FORKED.into())]);
        args.push("--no-session-persistence".into());
        if launch.resume.is_some() {
            args.push("--fork-session".into());
        }
    } else if let Some(instructions) = &launch.instructions {
        // Whatever mode the person chose, Faber's own requests run without the person's hooks, settings files, MCP servers and
        // plugins: a hook that fired on every background routing turn would run the person's commands unasked.
        for a in ["--system-prompt", instructions, "--tools", "", "--no-session-persistence"] {
            args.push(a.into());
        }
        // It has no tools to ask for, so a request that came up anyway is refused, never asked (as the usage probes do).
        args.extend(["--permission-mode".into(), "dontAsk".into()]);
        args.extend(claude_exposure_args());
    } else {
        let mut settings = json!({});
        let local = launch.tuning.local.is_some();
        if launch.area == Area::Chat || local {
            args.extend([
                "--tools".into(),
                format!(
                    "{}{}",
                    with_shell(if local { LOCAL_TOOLS } else { CHAT_TOOLS }, launch.permissions),
                    match launch.permissions {
                        Permissions::Plan => ",ExitPlanMode",
                        Permissions::FullAccess if !local => ",ToolSearch",
                        _ => "",
                    }
                ),
            ]);
        }
        if launch.area == Area::Chat {
            match launch.permissions {
                mode if mode.guarded() => {
                    args.push("--strict-mcp-config".into());
                    args.push("--restricted".into());
                }
                Permissions::Isolated => args.extend(["--strict-mcp-config".into(), "--safe-mode".into()]),
                // Full access keeps the person's integrations; Skill is still excluded from Chat's native tools.
                _ => {}
            }
        }
        // What a guarded session may use without a card (R140): Chat's web tools and Faber's own guide, a skill or one file to read.
        if launch.permissions.guarded() {
            let web = web_allowed(launch.tuning.web).filter(|_| launch.area == Area::Chat).map(String::from);
            // A project skill in use is one Faber wrote or the person turned on: reading it needs no second card. Its name is
            // a checked folder name (lowercase letters, digits and dashes), so it cannot widen the rule.
            let own = tools.project_skills.as_ref().filter(|skills| skills.plugin.is_some() && guide_plugin_loaded(launch));
            let own = own.into_iter().flat_map(|skills| skills.in_use.iter().map(|name| format!("Skill(project-skills:{name})")));
            let allowed: Vec<String> = web.into_iter().chain(guide_allowed(&tools.guide, guide_plugin_loaded(launch))).chain(own).collect();
            if !allowed.is_empty() {
                args.push("--allowedTools".into());
                args.extend(allowed);
            }
        }
        let web = web_deny(launch.tuning.web);
        let mut catalog_deny: Vec<String> = UNKEPT_TOOLS.map(String::from).to_vec();
        if launch.permissions != Permissions::Isolated
            && let Some(root) = tools.tools_root()
        {
            let root = crate::project::git::native_path(&root);
            let path = crate::permissions::claude_rule_path(&root);
            catalog_deny.extend([format!("Edit({path}/**)"), format!("Write({path}/**)")]);
        }
        if let Some(guide) = tools.guide.folder() {
            let path = crate::permissions::claude_rule_path(&crate::project::git::native_path(guide));
            catalog_deny.extend([format!("Edit({path}/**)"), format!("Write({path}/**)")]);
        }
        // The copies of the project's skills are Faber's: a skill is changed in the project, where the change is seen.
        if let Some(copy) = tools.project_skills.as_ref().and_then(|skills| skills.plugin.as_ref()) {
            let path = crate::permissions::claude_rule_path(&crate::project::git::native_path(copy));
            catalog_deny.extend([format!("Edit({path}/**)"), format!("Write({path}/**)")]);
        }
        // The person's "never touch" rules (decided 2026-11-13): deny rules hold in bypassPermissions too, so Full access keeps them
        // for the file tools. A folder's rule covers what is inside it, and an Edit rule covers Write: each rule lengthens the
        // launch line, which Windows limits.
        for protected in &launch.tuning.protected {
            let path = crate::permissions::claude_rule_path(&crate::project::git::native_path(protected));
            catalog_deny.extend([format!("Edit({path})"), format!("Edit({path}/**)")]);
        }
        let with_own =
            |rules: Vec<String>| rules.into_iter().chain(web.iter().cloned()).chain(catalog_deny.iter().cloned()).collect::<Vec<_>>();
        let deny = || with_own(tool_deny(&env));
        match launch.permissions.for_claude(launch.flags) {
            Permissions::Isolated => {
                if launch.area == Area::Project {
                    args.extend(["--safe-mode".into(), "--strict-mcp-config".into()]);
                }
                // Restricted mode refuses bypassPermissions. Chat disables customizations with safe mode and
                // keeps its lean tools/MCP setup, with the same host policy and sandbox as Projects.
                args.extend(["--setting-sources".into(), if local { "" } else { "user" }.into()]);
                args.extend(["--permission-mode".into(), "bypassPermissions".into()]);
                let denied: Vec<String> = tool_deny(&env).into_iter().chain(UNKEPT_TOOLS.map(String::from)).collect();
                settings["permissions"] = json!({ "blockReadsOutsideWorkingDirectories": true, "deny": denied,
                    "ask": ["Read(//**)", "Edit(//**)", "Bash", "PowerShell", "*"] });
                settings["sandbox"] = json!({ "autoAllowBashIfSandboxed": false });
                settings["env"] = crate::permissions::child_env(std::path::Path::new("."));
            }
            // Full access (R121, R564): no sandbox, no ask rules, network on, every folder. Deny rules still apply in
            // bypassPermissions, so the few it keeps (`full_access_deny`) hold for the file tools.
            Permissions::FullAccess => {
                args.extend(["--permission-mode".into(), "bypassPermissions".into()]);
                // The person's own settings, hooks and servers stay on; the project's load as `setting_sources` says.
                args.extend(["--setting-sources".into(), setting_sources(launch).into()]);
                settings["permissions"] = json!({ "deny": with_own(full_access_deny(&env)) });
                if !servers.is_empty() {
                    // Scope the process-wide allowlist to catalog sessions; inline settings beat user env overrides.
                    settings["env"] = json!({ "CLAUDE_CODE_MCP_ALLOWLIST_ENV": "1" });
                }
            }
            // Every guarded mode carries every credential deny: a person's own rule or an approval card
            // must not open them.
            mode => {
                args.extend(["--permission-mode".into(), permission_mode(mode).into()]);
                // Ask rules take precedence over remembered CLI grants and native auto-approval.
                let mut rules = deny();
                // Monitor can start commands too, but has no checked replacement protocol here.
                rules.push("Monitor".into());
                if launch.tuning.publish_approval {
                    // Custom native agents can have their own permission mode.
                    rules.extend(["Agent", "Task", "TeamCreate", "Workflow"].map(String::from));
                }
                let mut asks: Vec<String> = ["Bash", "PowerShell"].map(String::from).to_vec();
                if launch.tuning.project_settings {
                    // The CLI reads these again while it runs, so a skill the AI wrote could allow itself tools: the person sees
                    // each such edit, whatever the mode allows. Another copy's files were never trusted.
                    asks.extend(
                        ["Edit(//**/.claude/**)", "Write(//**/.claude/**)", "Edit(//**/.mcp.json)", "Write(//**/.mcp.json)"]
                            .map(String::from),
                    );
                    rules.push("EnterWorktree".into());
                }
                if cfg!(windows) {
                    // Every approved command runs in the Windows sandbox (`permissions::guarded_input`), where Git Bash cannot
                    // start (git-for-windows/git#6576, fixed from 2.98) and PowerShell can. With both on offer the agent picks
                    // the one that fails.
                    rules.push("Bash".into());
                    settings["env"]["CLAUDE_CODE_USE_POWERSHELL_TOOL"] = "1".into();
                }
                settings["permissions"] = json!({ "deny": rules, "ask": asks });
                settings["sandbox"] = json!({ "autoAllowBashIfSandboxed": false });
                // A settings file a sandboxed script plants is asked about before the next launch loads it.
                args.extend(["--setting-sources".into(), setting_sources(launch).into()]);
                if launch.area == Area::Project {
                    args.push("--strict-mcp-config".into());
                }
                settings["disableAllHooks"] = true.into();
            }
        }
        if launch.permissions != Permissions::FullAccess {
            let rules = settings["permissions"]["deny"].as_array_mut().unwrap();
            for root in crate::store::Store::data_roots() {
                let own: Vec<_> = launch.tuning.own_copy.iter().map(|copy| crate::project::git::native_path(copy)).collect();
                rules.extend(
                    crate::permissions::store_edit_rules(&crate::project::git::native_path(&root), &own).into_iter().map(Value::from),
                );
            }
        }
        let hooks_off = match launch.permissions {
            Permissions::Isolated => true,
            Permissions::FullAccess => local,
            _ => launch.area == Area::Project && !launch.user_hooks,
        };
        if hooks_off {
            settings["disableAllHooks"] = true.into();
        }
        // A folder's `.claude/scheduled_tasks.json` starts requests by itself, whatever the setting sources say: with those out,
        // so is the scheduler. It comes back with them, when the person trusted the file (`crate::project_settings`).
        if !setting_sources(launch).contains("project") {
            settings["env"]["CLAUDE_CODE_DISABLE_CRON"] = "1".into();
        }
        // Only what Faber hands over: the definitions of the person's other integrations would fill a small context.
        if local && !args.iter().any(|a| a == "--strict-mcp-config") {
            args.push("--strict-mcp-config".into());
        }
        // Undocumented: without it the CLI does not advertise the MCP Apps extension to the servers. Probe it on every
        // CLI update (docs/design/mcp-apps.md).
        if draws_apps(launch) {
            settings["env"]["CLAUDE_CODE_MCP_APPS_HOST"] = "true".into();
        }
        // The documented default model of every subagent the session starts without naming one (general-purpose and the
        // person's own agents); the reading one is replaced below. Not forced: a model the agent names on its call still wins.
        if let Some(team) = subagents_of(launch) {
            settings["env"]["CLAUDE_CODE_SUBAGENT_MODEL"] = team.build.model.clone().into();
        }
        if settings.as_object().is_some_and(|s| !s.is_empty()) {
            args.push("--settings".into());
            args.push(settings.to_string());
        }
    }
    if launch.instructions.is_none() && !aside {
        let mut words = String::new();
        let input = PersonaInput { name: launch.user_name.as_deref(), tuning: &launch.tuning, research: launch.research };
        if launch.tuning.local.is_some() {
            words = crate::persona::local(&input, launch.area == Area::Project, launch.helper == crate::helper::Helper::Offers);
            if let Some(card) = tools.start_card.as_ref().filter(|_| launch.area == Area::Project) {
                words.push_str("\n\n");
                words.push_str(card);
            }
        } else if !launch.tuning.bench_persona_off {
            words = persona_with(&input, draws(launch));
            if launch.area == Area::Project {
                let helps = matches!(launch.helper, crate::helper::Helper::Is | crate::helper::Helper::Reviewer);
                words.push_str(&crate::persona::project_details(&launch.tuning, launch.verify, helps));
                if let Some(card) = &tools.start_card {
                    words.push_str("\n\n");
                    words.push_str(card);
                }
                if launch.helper == crate::helper::Helper::Offers {
                    words.push_str(crate::helper::HELPERS);
                }
                if launch.progress {
                    words.push_str(crate::persona::BIGGER_OFFER);
                }
                if launch.progress && launch.tuning.assumptions {
                    words.push_str(crate::persona::ASSUMPTIONS);
                }
                if launch.leads {
                    words.push_str(crate::persona::LEADS);
                }
            }
        } else if launch.area == Area::Project
            && let Some(card) = &tools.start_card
        {
            words.push_str(card);
        }
        if let Some(instructions) = &launch.group_instructions
            && !launch.tuning.bench_persona_off
        {
            words.push_str("\n\nThe person's instructions for this chat group:\n");
            words.push_str(instructions);
        }
        // The project's written instructions, while its own sources stay out: with them the CLI reads the files itself.
        if let Some(rules) = &tools.project_instructions
            && launch.area == Area::Project
            && launch.permissions != Permissions::Isolated
            && !setting_sources(launch).contains("project")
        {
            // The two flags together need 2.1.283; `--autocompact` came later, so a CLI that lists it takes both.
            if launch.flags.autocompact {
                args.extend(["--append-system-prompt-file".into(), rules.to_string_lossy().into_owned()]);
            } else {
                words.push_str("\n\nBefore working, read the project's own instructions: CLAUDE.md, or AGENTS.md without one.");
            }
        }
        // Catalog context travels in the current user turn: resumed CLIs can retain the original system prompt.
        if !words.is_empty() {
            // On this PC Faber's words stand alone, without the CLI's own ahead of them.
            let flag = if launch.tuning.local.is_some() { "--system-prompt" } else { "--append-system-prompt" };
            args.extend([flag.into(), words]);
        }
        // R161: Faber's own MCP server, answered by this driver over stdio, holds the helper tool and the browser.
        // The catalog's servers join it in the same config, where Faber offers its tools.
        if !servers.is_empty() {
            let mut config: Value =
                serde_json::from_str(if mcp_tools(launch).any() { crate::helper::CLAUDE_MCP_CONFIG } else { r#"{"mcpServers":{}}"# })
                    .unwrap_or_default();
            for s in servers {
                config["mcpServers"][&s.name] = match &s.remote {
                    Some(remote) => json!({ "type": "http", "url": remote.url, "headers": remote.headers }),
                    None => json!({ "type": "stdio", "command": s.command, "args": s.args, "env": s.env }),
                };
            }
            args.extend(["--mcp-config".into(), config.to_string()]);
        } else if mcp_tools(launch).any() {
            args.extend(["--mcp-config".into(), crate::helper::CLAUDE_MCP_CONFIG.into()]);
        }
        // The catalog's skills, as one plugin from Faber's store, where Faber offers them.
        if let Some(plugin) = tools
            .plugin
            .as_ref()
            .filter(|_| launch.area == Area::Project && offers_tools(launch.area, launch.permissions) && launch.flags.plugin_dir)
        {
            args.extend(["--plugin-dir".into(), plugin.to_string_lossy().into_owned()]);
        }
        // Faber's own guide (R18), a plugin of its own, so only the skill's short description costs tokens on a turn.
        if let crate::guide::Guide::Plugin { dir, .. } = &tools.guide
            && guide_plugin_loaded(launch)
        {
            args.extend(["--plugin-dir".into(), dir.to_string_lossy().into_owned()]);
        }
        // The project's own skills in use (R606). The CLI never reads `.agents/skills`, and its own project folder stays
        // out with the project's settings (R598), so the checked copies under Faber's data are the only way in.
        if let Some(dir) = tools.project_skills.as_ref().and_then(|skills| skills.plugin.as_ref())
            && guide_plugin_loaded(launch)
        {
            args.extend(["--plugin-dir".into(), dir.to_string_lossy().into_owned()]);
        }
        // The reading subagent on the reading model (`helper::claude_agents`), where the CLI takes session agents.
        if let Some(team) = subagents_of(launch).filter(|_| launch.flags.agents) {
            args.extend(["--agents".into(), crate::helper::claude_agents(team).to_string()]);
        }
        // The CLI echoes each line it is given when it takes it in, so a line the person wrote while it works is known to be
        // read, and by which turn. A helper keeps no history.
        args.push("--replay-user-messages".into());
        if matches!(launch.helper, crate::helper::Helper::Is | crate::helper::Helper::Reviewer) {
            args.push("--no-session-persistence".into());
        }
    }
    // Rule 2 of docs/product/models.md: every start names its model and effort, never the CLI's own pick. A caller that chose
    // none (the engine resolves its choice first) gets the defaults the engine would have shown.
    let model = launch.model.clone().filter(|m| !m.is_empty()).unwrap_or_else(|| default_model(Vendor::Claude, None, &[]));
    let effort = launch.effort.clone().filter(|e| !e.is_empty()).unwrap_or_else(|| EFFORT.into());
    // Side questions keep the CLI default, and an older CLI that does not list the flag would refuse to start with it.
    let compacts = launch.flags.autocompact && launch.instructions.is_none() && !aside;
    let local = launch.tuning.local.is_some();
    if let Some(window) = compacts.then(|| autocompact_window(&model)).flatten().filter(|_| !local) {
        args.extend(["--autocompact".into(), window]);
    }
    args.extend(["--model".into(), model]);
    // How long a model on this PC thinks is its own setting (`LocalModel::thinking`).
    if !local {
        args.extend(["--effort".into(), effort]);
    }
    if let Some(resume) = &launch.resume {
        args.extend(["--resume".into(), resume.clone()]);
    }
    args
}

fn block_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().filter_map(|c| c["text"].as_str()).collect(),
        _ => String::new(),
    }
}

/// How a refused approval comes back as the tool's error: the text Faber answers with, and the older wording of the recordings.
const DECLINED: [&str; 2] = ["The user declined.", "The user denied"];

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

/// What fills the context, from Claude Code's answer to `get_context_usage`: the categories it counts as used, summed into
/// Faber's parts (the system part, tools, files, the conversation) as `ctx.part.*` keys, in that order. Free room, the
/// compaction buffer and deferred tools hold nothing; a category Faber does not know counts as other, so the parts always
/// add up to what Claude Code counted.
pub fn context_parts(usage: &Value) -> Vec<crate::model::ContextPart> {
    const KEYS: [&str; 5] = ["ctx.part.system", "ctx.part.tools", "ctx.part.files", "ctx.part.conversation", "ctx.part.other"];
    let mut sums = [0u64; 5];
    for category in usage["categories"].as_array().into_iter().flatten() {
        let name = category["name"].as_str().unwrap_or_default().to_ascii_lowercase();
        let held = match category["kind"].as_str() {
            Some(kind) => kind == "used",
            None => !name.contains("free") && !name.contains("buffer"),
        };
        if !held || category["isDeferred"] == true {
            continue;
        }
        let part = if name.contains("message") {
            3
        } else if name.contains("tool") {
            1
        } else if name.contains("memory") || name.contains("file") {
            2
        } else if ["system", "agent", "skill", "command"].iter().any(|word| name.contains(word)) {
            0
        } else {
            4
        };
        sums[part] += category["tokens"].as_u64().unwrap_or(0);
    }
    KEYS.iter()
        .zip(sums)
        .filter(|(_, tokens)| *tokens > 0)
        .map(|(key, tokens)| crate::model::ContextPart { key: (*key).into(), tokens })
        .collect()
}

/// The first line of a main-agent answer. Outside a turn Faber sent, it is a turn the CLI began by itself.
fn own_turn_begins(msg: &Value) -> bool {
    msg["type"] == "stream_event" && msg["event"]["type"] == "message_start" && msg["parent_tool_use_id"].is_null()
}

/// Turns one stream-json line into engine events. Claude Code's JSON is loosely typed, so fields are read
/// defensively; lines that carry nothing the app shows give no events.
pub fn parse_claude_message(msg: &Value) -> Vec<EngineEvent> {
    match msg["type"].as_str().unwrap_or_default() {
        "system" if msg["subtype"] == "init" => {
            let mut events = match (msg["session_id"].as_str(), msg["model"].as_str()) {
                (Some(id), Some(model)) => vec![EngineEvent::Started { session_id: id.into(), model: model.into() }],
                _ => vec![EngineEvent::Error { message: "Claude Code started without a session id.".into(), fatal: false }],
            };
            if let Some(names) = msg["slash_commands"].as_array() {
                // Skills are always offered. A built-in is offered unless it needs a terminal (the CLI names those) or is one
                // of the few that would change what Faber controls, manage the CLI or spend money, so a new built-in or a
                // plugin's command appears by itself.
                const DENIED: &[&str] = &[
                    "agents",
                    "auto-mode-setup",
                    "autocompact",
                    "clear",
                    "color",
                    "config",
                    "design-consent",
                    "design-revoke",
                    "doctor",
                    "effort",
                    "extra-usage",
                    "fast",
                    "focus",
                    "heapdump",
                    "import",
                    "mcp",
                    "model",
                    "output-style",
                    "reload-plugins",
                    "reload-skills",
                    "rename",
                    "ultrareview",
                    "usage-credits",
                    "workflow-launch-exec",
                ];
                let skills = msg["skills"].as_array();
                let terminal = msg["terminal_slash_commands"].as_array();
                let commands = names
                    .iter()
                    .filter_map(|name| {
                        let name = name.as_str()?;
                        let skill = skills.is_some_and(|skills| skills.iter().any(|s| s == name));
                        (!name.starts_with('_')
                            && (skill || (!DENIED.contains(&name) && !terminal.is_some_and(|t| t.iter().any(|s| s == name)))))
                        .then(|| crate::model::Command { name: name.into(), skill, note: None })
                    })
                    .collect();
                events.push(EngineEvent::Commands(commands));
            }
            if let Some(servers) = msg["mcp_servers"].as_array() {
                events.push(EngineEvent::McpServers(crate::mcp_servers::reported(servers, "status")));
            }
            // What the CLI says it can do: the engine keeps it, and no feature is read from its version (rule 6).
            events.extend(Capabilities::from_init(msg).map(EngineEvent::Capabilities));
            events
        }
        // A subagent's own words stream too (`parent_tool_use_id` names the agent call that started it): they are its work, never
        // the answer. They are kept from its finished messages (below), so a streamed copy adds nothing.
        "stream_event" if !msg["parent_tool_use_id"].is_null() => vec![],
        "stream_event" => {
            let event = &msg["event"];
            if event["type"] == "message_delta" && event["delta"]["stop_reason"] == "end_turn" {
                return vec![EngineEvent::Settled];
            }
            if event["type"] == "content_block_start" && event["content_block"]["type"] == "text" {
                return vec![EngineEvent::Break { final_answer: false }];
            }
            if event["type"] != "content_block_delta" {
                return vec![];
            }
            let delta = &event["delta"];
            match delta["type"].as_str() {
                Some("text_delta") => vec![EngineEvent::Text(s(&delta["text"]))],
                Some("thinking_delta") => vec![EngineEvent::Thinking(s(&delta["thinking"]))],
                _ => vec![],
            }
        }
        // Text already arrived as deltas; only finished tool calls are new here. A subagent's calls name the agent call that
        // started it.
        "assistant" => {
            let parent = msg["parent_tool_use_id"].as_str().map(String::from);
            // What the main thread holds in its context: the prompt of its latest response (a subagent's own never counts). A
            // response with no prompt is a synthetic one, not a reading.
            let context = parent
                .is_none()
                .then(|| {
                    let u = &msg["message"]["usage"];
                    ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]
                        .iter()
                        .map(|k| u[*k].as_u64().unwrap_or(0))
                        .sum::<u64>()
                })
                .filter(|used| *used > 0)
                .map(|used| EngineEvent::Context { used: Some(used), window: None });
            // A subagent's text blocks come first: the CLI sends one block per message, so the order against its calls holds.
            let words = parent.iter().flat_map(|parent| {
                items(&msg["message"]["content"])
                    .filter(|c| c["type"] == "text" && c["text"].as_str().is_some_and(|t| !t.trim().is_empty()))
                    .map(|c| EngineEvent::ChildWords { parent: parent.clone(), text: s(&c["text"]) })
            });
            // A block of a kind Faber has no name for, such as a tool the model's server ran.
            let unknown = items(&msg["message"]["content"]).filter_map(|c| {
                let kind = c["type"].as_str().filter(|kind| !["text", "thinking", "redacted_thinking", "tool_use"].contains(kind))?;
                Some(EngineEvent::native(Vendor::Claude, &format!("assistant/{kind}"), c["id"].as_str(), c))
            });
            words
                .chain(unknown)
                .chain(context)
                .chain(items(&msg["message"]["content"]).filter(|c| c["type"] == "tool_use").map(|c| {
                    let name = c["name"].as_str().and_then(crate::helper::tool_label).map_or_else(|| s(&c["name"]), str::to_owned);
                    EngineEvent::Tool { id: s(&c["id"]), name, input: c["input"].clone(), parent: parent.clone() }
                }))
                .collect()
        }
        // The conversation was compacted (by Faber, by the agent or by the CLI's own limit); the summary's size is reported.
        "system" if msg["subtype"] == "compact_boundary" && msg["parent_tool_use_id"].is_null() => {
            vec![EngineEvent::Compacted { after: msg["compact_metadata"]["post_tokens"].as_u64() }]
        }
        "user" => items(&msg["message"]["content"])
            .filter(|c| c["type"] == "tool_result")
            .map(|c| {
                let (ok, text) = (c["is_error"] != true, block_text(&c["content"]));
                EngineEvent::ToolResult(crate::events::ToolResult {
                    id: s(&c["tool_use_id"]),
                    ok,
                    declined: !ok && DECLINED.iter().any(|d| text.starts_with(d)),
                    text,
                    parts: crate::content::parts(&c["content"], crate::content::Part::json(&msg["tool_use_result"]["structuredContent"])),
                    ..Default::default()
                })
            })
            .collect(),
        "system" if msg["subtype"] == "task_notification" && msg["tool_use_id"].is_string() => {
            vec![EngineEvent::HelperDone { id: s(&msg["tool_use_id"]), ok: msg["status"] == "completed", text: s(&msg["summary"]) }]
        }
        "control_request" if msg["request"]["subtype"] == "can_use_tool" => vec![EngineEvent::Permission {
            request_id: s(&msg["request_id"]),
            tool: s(&msg["request"]["tool_name"]),
            input: msg["request"]["input"].clone(),
        }],
        "rate_limit_event" => {
            let windows = msg["rate_limit_info"]["unifiedWindows"].as_object().into_iter().flatten().filter_map(|(window, w)| {
                Some(EngineEvent::Quota { window: window.clone(), used: w["utilization"].as_f64()?, resets_at: w["resetsAt"].as_f64()? })
            });
            // A limit of one model family says nothing about the account (`claude_signals`), and its window may not be in the list:
            // it is told as that window, full until its reset.
            let info = &msg["rate_limit_info"];
            let family = info["rateLimitType"].as_str().filter(|window| {
                info["status"] == "rejected" && crate::budget::family_of(window).is_some() && info["unifiedWindows"][*window].is_null()
            });
            let family = family.zip(info["resetsAt"].as_f64()).map(|(window, resets_at)| EngineEvent::Quota {
                window: window.into(),
                used: 1.0,
                resets_at,
            });
            windows.chain(family).chain(Some(claude_signals(msg)).filter(|s| !s.is_empty()).map(EngineEvent::Signals)).collect()
        }
        "result" => result_events(msg),
        kind => {
            let kind = match msg["subtype"].as_str() {
                Some(subtype) => format!("{kind}/{subtype}"),
                None => kind.to_string(),
            };
            if QUIET.contains(&kind.as_str()) {
                return vec![];
            }
            vec![EngineEvent::native(Vendor::Claude, &kind, None, msg)]
        }
    }
}

/// What Claude Code says that is no news to the person: status pings, counters and bookkeeping Faber reads elsewhere.
const QUIET: &[&str] = &[
    "control_request",
    "control_response",
    "keep_alive",
    "auth_status",
    "prompt_suggestion",
    "tool_progress",
    "tool_use_summary",
    "system/api_retry",
    "system/background_tasks_changed",
    "system/commands_changed",
    "system/files_persisted",
    "system/hook_progress",
    "system/hook_response",
    "system/hook_started",
    "system/post_turn_summary",
    "system/session_state_changed",
    "system/status",
    "system/task_notification",
    "system/task_progress",
    "system/task_started",
    "system/task_summary",
    "system/task_updated",
    "system/thinking_tokens",
    "system/ui_invalidate",
    "system/vcs_state_changed",
];

/// A finished turn. `usage` describes the main response only, while `modelUsage` adds the sub-model work of the same turn
/// (web fetches and the like), so a turn whose `modelUsage` prompt is larger is marked incomplete; its cost stays valid.
fn result_events(msg: &Value) -> Vec<EngineEvent> {
    let u = &msg["usage"];
    let n = |k: &str| u[k].as_u64().unwrap_or(0);
    let (fresh, read, write) = (n("input_tokens"), n("cache_read_input_tokens"), n("cache_creation_input_tokens"));
    let prompt = fresh + read + write;
    // `usage` describes the main response only; `modelUsage` adds the sub-model work of the same turn.
    let whole_turn: u64 = msg["modelUsage"]
        .as_object()
        .map(|models| {
            models
                .values()
                .map(|m| {
                    ["inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"]
                        .iter()
                        .map(|k| m[*k].as_u64().unwrap_or(0))
                        .sum::<u64>()
                })
                .sum()
        })
        .unwrap_or(0);
    // An aborted turn reports a total of 0 and an empty usage: no counters, which is not a cost of 0.
    let total = msg["total_cost_usd"].as_f64();
    let counters = total.is_some_and(|t| t > 0.0) || prompt + n("output_tokens") > 0;
    let warm = cache_warm_secs(u).map(|secs| EngineEvent::CacheWarm { secs, started_ms: None });
    // A request the CLI denied for want of anyone to answer it; each is kept for the person, never allowed on its own.
    let parked = items(&msg["permission_denials"]).map(|d| EngineEvent::Parked {
        tool_use_id: s(&d["tool_use_id"]),
        tool: s(&d["tool_name"]),
        input: d["tool_input"].clone(),
    });
    // The window of the model that did most of the turn's work: the main thread's, not a sub-model's.
    let window = msg["modelUsage"]
        .as_object()
        .into_iter()
        .flat_map(|models| models.values())
        .max_by_key(|m| {
            ["inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"].iter().map(|k| m[*k].as_u64().unwrap_or(0)).sum::<u64>()
        })
        .and_then(|m| m["contextWindow"].as_u64())
        .map(|window| EngineEvent::Context { used: None, window: Some(window) });
    let ok = msg["subtype"] == "success" && msg["is_error"] != true;
    // Why a turn that did not end well ended, from the CLI's terminal reason (its subtype when it names none), as a key; a
    // generic one says the kind of failure its error words name, when they name one.
    let why = (!ok).then(|| {
        let words = items(&msg["errors"]).filter_map(Value::as_str).chain(msg["result"].as_str()).collect::<Vec<_>>().join(" ");
        crate::failure::reason(failure_reason(msg["terminal_reason"].as_str(), msg["subtype"].as_str()), crate::failure::from_text(&words))
    });
    window
        .into_iter()
        .chain(warm)
        .chain(parked)
        .chain(why.map(EngineEvent::Reason))
        .chain([EngineEvent::Done {
            ok,
            reason: msg["errors"]
                .as_array()
                .filter(|errors| !errors.is_empty())
                .map(|errors| errors.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "))
                // A plan limit can arrive as a "success" result flagged as an error, its words only in `result`: keep them, so the
                // limit is still recognised as one. Only the plan's own phrases: "Context limit reached" is not a plan limit.
                .or_else(|| msg["result"].as_str().filter(|r| !ok && crate::failure::plan_limit(r)).map(String::from))
                .unwrap_or_else(|| msg["terminal_reason"].as_str().or(msg["subtype"].as_str()).unwrap_or_default().into()),
            cost_total_usd: total.filter(|_| counters),
            input_tokens: prompt,
            output_tokens: n("output_tokens"),
            cache_read_tokens: read,
            cache_write_tokens: write,
            cache_write_1h_tokens: u["cache_creation"]["ephemeral_1h_input_tokens"].as_u64().unwrap_or(0),
            incomplete: whole_turn > prompt,
        }])
        .collect()
}

/// How long this turn's cache writes stay warm: an hour when the 1-hour bucket was written (a subscription writes every entry
/// that way), else five minutes when only the 5-minute bucket was. None when neither is named (an older CLI, or a turn that
/// wrote nothing), which the screen shows as nothing. Mixed buckets count as the long one: the main conversation wrote it.
pub fn cache_warm_secs(usage: &Value) -> Option<u64> {
    let bucket = |k: &str| usage["cache_creation"][k].as_u64().unwrap_or(0);
    if bucket("ephemeral_1h_input_tokens") > 0 {
        Some(3600)
    } else if bucket("ephemeral_5m_input_tokens") > 0 {
        Some(300)
    } else {
        None
    }
}
fn items(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub type EventSink = Arc<dyn Fn(EngineEvent) + Send + Sync>;

pub struct ClaudeOptions {
    pub bin: String,
    pub cwd: PathBuf,
    pub launch: ClaudeLaunch,
    pub spawn: Spawner,
    pub sandbox: Option<crate::cli::Cli>,
}

/// The engine supplies this from the session's attached copy, never from a tool request.
#[derive(Clone)]
pub struct GuardedCopy {
    pub data: PathBuf,
    pub conversation: String,
    pub copy: faber_engine_projects::project::copy::WorkCopy,
    #[cfg(test)]
    prepare_hook: Option<Arc<dyn Fn() + Send + Sync>>,
}

impl GuardedCopy {
    /// The folder the session works in, when it is the one of this conversation's own copy.
    fn folder(&self, cwd: &std::path::Path) -> Option<PathBuf> {
        faber_engine_projects::project::copy::sandbox_folder(&self.data, &self.conversation, &self.copy, cwd)
    }
}

/// Why Faber refuses this request by itself, whatever the person would answer. A copy's shell commands are checked when their
/// sandbox is prepared.
fn refusal(opts: &ClaudeOptions, copy: Option<&GuardedCopy>, tool: &str, input: &Value) -> Option<&'static str> {
    if crate::permissions::names_protected(tool, input, opts.cwd.to_str(), &opts.launch.tuning.protected) {
        return Some("Faber refused this: the person's kept rule says never to touch that path. Leave it as it is.");
    }
    // The copy lies in Faber's data, so every name a tool of Faber's own is given reads as a path there. The host answers those
    // tools with its own checks.
    let scoped = copy.is_some_and(|copy| {
        ["Bash", "PowerShell"].contains(&tool)
            || tool.starts_with("mcp__faber__")
            || (copy.folder(&opts.cwd).is_some()
                && crate::permissions::edits_own_copy(std::path::Path::new(&copy.copy.path), &opts.cwd, tool, input))
    });
    let denied = if scoped {
        crate::permissions::names_record(input) || input["dangerouslyDisableSandbox"].as_bool() == Some(true)
    } else {
        crate::permissions::denies_data_write(opts.launch.permissions, tool, input, opts.cwd.to_str())
    };
    (denied || (opts.launch.permissions.guarded() && tool == "Monitor")).then_some(DATA_REFUSED)
}

const DATA_REFUSED: &str = "Faber refused a write to its protected notes or data folder.";
static COPY_COMMAND_SCANS: Semaphore = Semaphore::const_new(2);
type CopyAnswer = (String, u64, Option<Value>, oneshot::Sender<Delivery>);
const SANDBOX_UNAVAILABLE: &str = "The required data-folder sandbox is unavailable. Never retry unsandboxed.";
const COMMAND_OUTPUT_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

struct CommandOutputRead {
    task: String,
    terminal: bool,
    next_terminal: Option<bool>,
    until: tokio::time::Instant,
}

pub fn supports_fork(help: &str) -> bool {
    help.lines().any(|line| {
        line.starts_with([' ', '\t'])
            && line
                .trim_start()
                .strip_prefix("--fork-session")
                .is_some_and(|tail| tail.is_empty() || tail.starts_with("  ") || tail.starts_with('\t'))
    })
}

pub fn claude_fork_args(launch: &ClaudeLaunch, point: &crate::rewind::NativePoint, supported: bool) -> Result<Vec<String>, String> {
    if !supported
        || !point.valid(crate::model::Vendor::Claude)
        || launch.instructions.is_some()
        || matches!(launch.helper, crate::helper::Helper::Is | crate::helper::Helper::Reviewer | crate::helper::Helper::Aside)
    {
        return Err("error.sessionLost".into());
    }
    let resumed = ClaudeLaunch { resume: Some(point.session.clone()), ..launch.clone() };
    let mut args = claude_args(&resumed);
    args.extend(["--fork-session".into(), format!("--resume-session-at={}", point.cursor.entry.as_deref().expect("validated entry"))]);
    Ok(args)
}

pub fn start_claude_fork(
    opts: ClaudeOptions,
    point: &crate::rewind::NativePoint,
    supported: bool,
    on_event: EventSink,
) -> Result<Session, String> {
    let args = claude_fork_args(&opts.launch, point, supported)?;
    Ok(start_configured(opts, on_event, args, None))
}

pub fn start_claude(opts: ClaudeOptions, on_event: EventSink) -> Session {
    let args = claude_args(&opts.launch);
    start_configured(opts, on_event, args, None)
}

pub fn start_claude_in_copy(
    mut opts: ClaudeOptions,
    on_event: EventSink,
    fork: Option<(&crate::rewind::NativePoint, bool)>,
    copy: GuardedCopy,
) -> Result<Session, String> {
    let copy = (cfg!(windows)
        && opts.launch.permissions.guarded()
        && !opts.launch.temporary
        && opts.launch.area == Area::Project
        && opts.launch.instructions.is_none())
    .then_some(copy);
    if let Some(copy) = copy.as_ref().filter(|copy| copy.folder(&opts.cwd).is_some()) {
        let path = PathBuf::from(&copy.copy.path);
        opts.launch.tuning.own_copy = path.canonicalize().ok().into_iter().chain([path]).collect();
    }
    let args = match fork {
        Some((point, supported)) => claude_fork_args(&opts.launch, point, supported)?,
        None => claude_args(&opts.launch),
    };
    Ok(start_configured(opts, on_event, args, copy))
}

/// A launch's `--mcp-config` file, removed with the session.
struct ConfigFile(PathBuf);

impl Drop for ConfigFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// The values of the person's own servers never go on a command line, which other programs can read: their config goes in
/// a file of its own. Should that file not be written, the session starts without them.
fn private_config(mut args: Vec<String>, own: &crate::own_launch::Session) -> (Vec<String>, Option<ConfigFile>) {
    if own.servers.is_empty() {
        return (args, None);
    }
    let Some(at) = args.windows(2).position(|a| a[0] == "--mcp-config").map(|at| at + 1) else { return (args, None) };
    let Ok(mut config) = serde_json::from_str::<Value>(&args[at]) else { return (args, None) };
    let Some(servers) = config["mcpServers"].as_object_mut() else { return (args, None) };
    if !own.servers.iter().any(|server| servers.contains_key(&server.name)) {
        return (args, None);
    }
    let folder = own.folder.join("launch");
    let file = ConfigFile(folder.join(format!("{}.json", uuid::Uuid::new_v4())));
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    let written = std::fs::create_dir_all(&folder)
        .and_then(|()| open.open(&file.0))
        .and_then(|mut opened| std::io::Write::write_all(&mut opened, args[at].as_bytes()));
    if written.is_ok() {
        args[at] = file.0.to_string_lossy().into_owned();
        return (args, Some(file));
    }
    for server in &own.servers {
        servers.remove(&server.name);
    }
    args[at] = config.to_string();
    (args, None)
}

/// What this start passed of the parts the update sentinels read (`crate::sentinels`): the guide as a plugin and Faber's own
/// tool server. Read from the arguments themselves, so a fork or an aside judges what it really got.
fn start_asked(args: &[String], guide: &crate::guide::Guide) -> (bool, bool) {
    let value = |flag: &'static str| args.windows(2).filter(move |a| a[0] == flag).map(|a| a[1].as_str());
    let guide = match guide {
        crate::guide::Guide::Plugin { dir, .. } => value("--plugin-dir").any(|d| std::path::Path::new(d) == dir.as_path()),
        _ => false,
    };
    let tools = value("--mcp-config").any(|c| serde_json::from_str::<Value>(c).unwrap_or_default()["mcpServers"]["faber"].is_object());
    (guide, tools)
}

fn start_configured(opts: ClaudeOptions, on_event: EventSink, args: Vec<String>, copy: Option<GuardedCopy>) -> Session {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    // Read once from the first start report of this process; later turns repeat it and are not read again.
    let mut asked = Some(start_asked(&args, &opts.launch.tools.guide));
    // After `start_asked`, which reads the config's words; the file lives as long as the driver below.
    let (args, config_file) = private_config(args, &opts.launch.tools.own);
    // The process starts right away, so a warmed-up session is already booting while the user types.
    // A denial in the result only means "nobody could answer" when the CLI ran with no prompts; with the host answering, a denial is
    // the person's own refusal (or the engine's), which is no request to keep.
    let parking = args.windows(2).any(|a| a == ["--permission-prompts", "none"]);
    let lean = lean_env(&opts.launch, &|name| std::env::var_os(name).is_some());
    let started = proc::with_env(lean, || (opts.spawn)(&opts.bin, &args, &opts.cwd));
    let tree = started.as_ref().ok().and_then(|p| p.contained.as_ref()).and_then(proc::Containment::owned_tree);
    tokio::spawn(async move {
        let _config_file = config_file;
        let mut p = match started {
            Ok(p) => p,
            Err(err) => {
                on_event(EngineEvent::Error { message: format!("Claude Code could not start: {err}"), fatal: true });
                return on_event(EngineEvent::WriterExit { confirmed: true });
            }
        };
        let tail = proc::stderr_tail(p.stderr.take());
        let mut lines = BufReader::new(p.stdout).lines();
        let mut stdin = p.stdin;
        let mut child = p.child;
        let mut job = p.contained;
        let no_process = child.is_none() && job.is_none();
        let mut shutdown_confirmed = false;
        // A torn line poisons the whole process stream, including writes without an acknowledgement.
        macro_rules! write_checked {
            ($msg:expr) => {{
                let result = proc::write_line(&mut *stdin, $msg).await;
                if result.is_err_and(|e| e.torn) {
                    shutdown_confirmed |= proc::stop(&mut *stdin, &mut child, &mut job).await;
                }
                result
            }};
        }
        let mut pending: HashMap<String, (String, Value, u64)> = HashMap::new();
        let (copy_answer, mut copy_answers) = mpsc::unbounded_channel::<CopyAnswer>();
        let mut preparing = HashSet::new();
        let mut approval_turn = 0;
        macro_rules! send_answer {
            ($id:expr, $response:expr) => {{
                let msg = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": $id, "response": $response } });
                match write_checked!(&msg) {
                    Ok(()) => {
                        pending.remove(&$id);
                        Delivery::Delivered
                    }
                    Err(_) => Delivery::WriteFailed,
                }
            }};
        }
        // Helper calls waiting for their report: tool call id to the control request and the JSON-RPC id that carried it.
        let mut helpers: HashMap<String, (String, Value)> = HashMap::new();
        let mut closed = false;
        let mut retiring = false;
        let mut close_deadline = None;
        let mut control_id = 0u32;
        // The id of the `get_context_usage` request still waiting for its answer.
        let mut usage_request: Option<String> = None;
        let mut apps = apps::Apps::new(draws_apps(&opts.launch));
        let mut commands = commands::Commands::default();
        let mut command_reads: HashMap<String, CommandOutputRead> = HashMap::new();
        macro_rules! read_command_output {
            ($task:expr, $terminal:expr) => {{
                let task = $task;
                control_id += 1;
                let id = format!("faber-{control_id}");
                let request = json!({"type":"control_request","request_id":id,"request":{"subtype":"get_task_output","task_id":task}});
                let written = write_checked!(&request).is_ok();
                if written {
                    command_reads.insert(id, CommandOutputRead {
                        task, terminal: $terminal, next_terminal: None, until: tokio::time::Instant::now() + COMMAND_OUTPUT_WAIT,
                    });
                }
                written
            }};
        }
        let mut command_stops: HashMap<String, tokio::sync::oneshot::Sender<Delivery>> = HashMap::new();
        let mut search_stop: Option<(String, QuietSearchInterrupt, bool)> = None;
        let mut watch = proc::TurnWatch::default();
        let mut queued: Vec<UserTurn> = vec![];
        // Lines not yet echoed back, in order, with their words: the tag of one the person wrote while a turn ran, none for a
        // turn's own. An echo is matched by its words, so a recording made before the echo existed reads the same.
        let replay = opts.launch.instructions.is_none();
        let mut unread: VecDeque<(Option<String>, String)> = VecDeque::new();
        // When the latest request of the running turn began: the cache lifetime counts from it, not from the result.
        let mut request_began: Option<u64> = None;
        // When the running turn was handed to the CLI: its request goes out at that moment. Set once per turn and never moved by
        // the lines that follow (status, retries), so later requests of a tool turn count from the first: never more warmth than there is.
        let mut turn_sent_ms = unix_ms();
        let mut background = background::Background::default();
        let mut writers = background::Writers::default();
        let mut tree_check = None;
        // Faber's own hook on the agent's shell commands (task 455), registered before the first turn. It is a callback
        // answered below, never a command, so the `disableAllHooks` of guarded modes still keeps every other hook off.
        let hooked = test_runs::wanted(&opts.launch);
        // Answers whose log is being written, each with the id of the request that waits for it.
        let (hook_answer, mut hook_answers) = mpsc::unbounded_channel::<(Value, Value)>();
        let mut hooks_waiting = 0usize;
        // The CLI waits for each answer: one that could not be written whole leaves it waiting for nothing, so it stops.
        macro_rules! answer_hook {
            ($id:expr, $answer:expr) => {{
                let reply = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": $id, "response": $answer } });
                if proc::write_line(&mut *stdin, &reply).await.is_err() {
                    shutdown_confirmed |= proc::stop(&mut *stdin, &mut child, &mut job).await;
                }
            }};
        }
        if hooked {
            let _ = write_checked!(&test_runs::initialize(test_runs::REGISTER));
        }
        on_event(writers.snapshot());
        'driver: loop {
            if retiring && !watch.active() && !writers.busy() && command_reads.is_empty() {
                shutdown_confirmed |= proc::stop_confirmed(&mut *stdin, &mut child, &mut job).await;
                writers.shutdown(shutdown_confirmed, false);
                on_event(writers.snapshot());
                break;
            }
            let deadline = close_deadline.or(watch.deadline());
            let output_deadline = command_reads.values().map(|read| read.until).min();
            tokio::select! {
                () = proc::wait_deadline(output_deadline) => {
                    let now = tokio::time::Instant::now();
                    let mut retry = Vec::new();
                    command_reads.retain(|_, read| {
                        if read.until > now { return true; }
                        if let Some(terminal) = read.next_terminal { retry.push((read.task.clone(), terminal)); }
                        false
                    });
                    for (task, terminal) in retry {
                        if !read_command_output!(task, terminal) { break; }
                    }
                }
                () = proc::wait_deadline(tree_check) => {
                    if let Some(container) = job.as_ref() { writers.observe_tree(container.descendants()); }
                    tree_check = writers.tree_pending().then(|| tokio::time::Instant::now() + std::time::Duration::from_secs(1));
                    on_event(writers.snapshot());
                }
                () = proc::wait_deadline(deadline) => {
                    if closed || watch.stopping() {
                        let confirmed = proc::stop_confirmed(&mut *stdin, &mut child, &mut job).await;
                        shutdown_confirmed |= confirmed;
                        writers.shutdown(confirmed, watch.active());
                        on_event(writers.snapshot());
                        let message = if confirmed { "error.cli.interruptTimeout" } else { "error.cli.stopUnconfirmed" };
                        on_event(EngineEvent::Error { message: message.into(), fatal: true });
                        break;
                    }
                    watch.interrupt();
                    writers.interrupt();
                    on_event(writers.snapshot());
                    control_id += 1;
                    let msg = json!({ "type": "control_request", "request_id": format!("faber-{control_id}"), "request": { "subtype": "interrupt" } });
                    let _ = write_checked!(&msg);
                }
                line = lines.next_line() => {
                    let Ok(Some(line)) = line else {
                        shutdown_confirmed |= proc::stop_confirmed(&mut *stdin, &mut child, &mut job).await;
                        writers.shutdown(shutdown_confirmed, watch.active());
                        on_event(writers.snapshot());
                        if !closed {
                            let code = tokio::time::timeout(std::time::Duration::from_secs(1), proc::exit_code(&mut child))
                                .await.unwrap_or_else(|_| "unknown".into());
                            let tail = tail.lock().unwrap().clone();
                            let detail = crate::helper::writer_exit_detail(opts.launch.helper, shutdown_confirmed);
                            let message = format!("{detail}Claude Code stopped (exit {code}). {tail}").trim().into();
                            on_event(EngineEvent::Error { message, fatal: true });
                        }
                        break;
                    };
                    if line.trim().is_empty() {
                        continue;
                    }
                    match serde_json::from_str::<Value>(&line) {
                        Ok(msg) => {
                            apps.learn(&msg);
                            if msg["type"] == "control_response" && msg["response"]["request_id"] == test_runs::REGISTER {
                                continue;
                            }
                            if msg["type"] == "control_response" && usage_request.is_some() && msg["response"]["request_id"].as_str() == usage_request.as_deref() {
                                usage_request = None;
                                if msg["response"]["subtype"] == "success" {
                                    on_event(EngineEvent::ContextParts { parts: context_parts(&msg["response"]["response"]) });
                                }
                                continue;
                            }
                            if let Some(events) = apps.answer(&msg) {
                                for event in events { on_event(event); }
                                continue;
                            }
                            if msg["type"] == "control_response" {
                                let response = &msg["response"];
                                if let Some(request) = response["request_id"].as_str() {
                                    if let Some((_, _, acknowledged)) = search_stop.as_mut().filter(|(id, _, _)| id == request) {
                                        *acknowledged = response["subtype"] == "success"
                                            && response["response"]["still_queued"].as_array().is_some_and(Vec::is_empty);
                                        continue;
                                    }
                                    if let Some(CommandOutputRead { task, terminal, next_terminal, .. }) = command_reads.remove(request) {
                                        use crate::background::{Capture, Update};
                                        let body = &response["response"];
                                        if response["subtype"] == "success" && let Some(output) = body["output"].as_str() {
                                            on_event(EngineEvent::Background(Update::Output {
                                                id: task.clone(), text: output.into(),
                                                capture: if terminal { Capture::Terminal } else { Capture::Snapshot },
                                                source_truncated: body["truncated"] == true,
                                            }));
                                        }
                                        if let Some(terminal) = next_terminal {
                                            read_command_output!(task, terminal);
                                        }
                                        continue;
                                    }
                                    if let Some(ack) = command_stops.remove(request) {
                                        let _ = ack.send(if response["subtype"] == "success" { Delivery::Delivered } else { Delivery::WriteFailed });
                                        continue;
                                    }
                                }
                            }
                            // Task edges request the latest tail; the deadline releases a missing receipt without polling.
                            let known_task = commands.read_event(&msg);
                            let news = commands.observe(&msg);
                            for update in news { on_event(EngineEvent::Background(update)); }
                            if let Some(task) = known_task.or_else(|| commands.read_event(&msg)) {
                                // Only a recognized terminal notification removes its task.
                                let terminal = !commands.contains(&task);
                                if let Some(read) = command_reads.values_mut().find(|read| read.task == task) { read.next_terminal = Some(terminal); }
                                else if command_reads.len() < crate::background::MAX_COMMANDS {
                                    read_command_output!(task, terminal);
                                }
                            }
                            writers.observe(&msg);
                            if search_stop.is_some() && (writers.busy()
                                || (msg["type"] == "stream_event" && msg["event"]["type"] == "message_start" && msg["parent_tool_use_id"].is_null())
                                || (msg["type"] == "control_request" && matches!(msg["request"]["subtype"].as_str(), Some("can_use_tool" | "mcp_message"))))
                            {
                                search_stop = None;
                            }
                            if msg["type"] == "result" || (msg["type"] == "system" &&
                                matches!(msg["subtype"].as_str(), Some("init" | "task_started" | "task_notification")))
                            {
                                if let Some(container) = job.as_ref() { writers.observe_tree(container.descendants()); }
                                tree_check = writers.tree_pending().then(|| tokio::time::Instant::now() + std::time::Duration::from_secs(1));
                                if writers.tree_pending() { on_event(writers.snapshot()); }
                            }
                            // Announce tool launches before their calls reach the engine, but idle only after Done.
                            if matches!(msg["type"].as_str(), Some("assistant" | "user"))
                                || (msg["type"] == "system" && matches!(msg["subtype"].as_str(), Some("task_started" | "task_notification")))
                            {
                                on_event(writers.snapshot());
                            }
                            if matches!(msg["type"].as_str(), Some("assistant" | "user"))
                                && msg["parent_tool_use_id"].is_null()
                                && let Some(entry) = msg["uuid"].as_str().filter(|id| !id.is_empty())
                            {
                                on_event(EngineEvent::Cursor { entry: Some(entry.into()), turn: None });
                            }
                            if msg["type"] == "stream_event" && msg["event"]["type"] == "message_start" && msg["parent_tool_use_id"].is_null() {
                                request_began = Some(turn_sent_ms);
                            }
                            // A turn nobody sent: the CLI tells its agent that a background command ended, and the agent answers
                            // (fixture `background-command-own-turn`). It is watched like any turn: a stop reaches it, its result ends it.
                            if own_turn_begins(&msg) && !watch.active() && !closed && !retiring {
                                watch.begin();
                                on_event(writers.snapshot());
                                turn_sent_ms = unix_ms();
                                on_event(EngineEvent::OwnTurn);
                            }
                            let finished = background.ends_reply(&msg, watch.stopping());
                            if finished {
                                if let Some((_, request, true)) = search_stop.take()
                                    && failure_reason(msg["terminal_reason"].as_str(), msg["subtype"].as_str()) == "reason.interrupted"
                                {
                                    request.confirmed();
                                }
                                // Bash tasks may be announced after their original reply has ended.
                                commands.end_turn();
                                watch.finish();
                                approval_turn += 1;
                            }
                            if replay && msg["type"] == "user" && msg["isReplay"] == true {
                                let said = words(&msg["message"]["content"]);
                                if let Some((Some(tag), _)) = unread.iter().position(|(_, w)| *w == said).and_then(|at| unread.remove(at)) {
                                    on_event(EngineEvent::Injected { tag: Some(tag) });
                                }
                                continue;
                            }
                            // R161: Faber's MCP server. Only a session that offers one of its tools has it; the CLI waits for each answer.
                            if msg["type"] == "control_request" && msg["request"]["subtype"] == "mcp_message" {
                                let tools = mcp_tools(&opts.launch);
                                let offered = tools.any() && msg["request"]["server_name"] == "faber";
                                let step = if opts.launch.helper == crate::helper::Helper::Reviewer
                                    && msg["request"]["server_name"] == "faber"
                                    && msg["request"]["message"]["method"] == "tools/call"
                                    && msg["request"]["message"]["params"]["name"] == crate::helper::TEAM_NAME {
                                    crate::helper::Mcp::Answer(crate::helper::mcp_result(&msg["request"]["message"]["id"], false, "Nobody can answer: decide yourself.", &[]))
                                } else if offered { crate::helper::mcp_with(&msg["request"]["message"], tools, &opts.launch.tuning) } else {
                                    crate::helper::Mcp::Answer(json!({"jsonrpc":"2.0","id":msg["request"]["message"]["id"],"error":{"code":-32601,"message":"No such server"}}))
                                };
                                match step {
                                    crate::helper::Mcp::Answer(answer) => {
                                        let reply = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": msg["request_id"],
                                            "response": { "mcp_response": answer } } });
                                        let _ = write_checked!(&reply);
                                    }
                                    crate::helper::Mcp::Call { tool, id, rpc, input } => {
                                        // Both answers come back as a `HelperReply` for the call's id.
                                        helpers.insert(id.clone(), (s(&msg["request_id"]), rpc));
                                        on_event(crate::helper::tool_event(tool, id, input));
                                    }
                                }
                                continue;
                            }
                            // Faber's own hook (task 455): the shell's result waits for this answer. The log is written on a
                            // blocking thread, in the conversation's folder, never in one the request names, while this loop
                            // keeps taking a stop or an interrupt; a write that failed or panicked answers with nothing.
                            if msg["type"] == "control_request" && msg["request"]["subtype"] == "hook_callback" {
                                let id = msg["request_id"].clone();
                                if hooked {
                                    let (request, folder, done) = (msg["request"].clone(), opts.cwd.clone(), hook_answer.clone());
                                    hooks_waiting += 1;
                                    tokio::spawn(async move {
                                        let answer = tokio::task::spawn_blocking(move || test_runs::answer(&request, &folder, unix_ms()))
                                            .await
                                            .unwrap_or_else(|_| json!({}));
                                        let _ = done.send((id, answer));
                                    });
                                } else {
                                    answer_hook!(id, json!({}));
                                }
                                continue;
                            }
                            // A request Faber has no answer for is refused in the CLI's own shape: silence would leave it waiting.
                            if msg["type"] == "control_request" && msg["request"]["subtype"] != "can_use_tool" {
                                let why = format!("Faber does not handle {} yet.", msg["request"]["subtype"].as_str().unwrap_or("this request"));
                                let _ = write_checked!(&json!({ "type": "control_response",
                                    "response": { "subtype": "error", "request_id": msg["request_id"], "error": why } }));
                                continue;
                            }
                            // The CLI withdrew a request of its own: its card goes, and no answer is owed.
                            if msg["type"] == "control_cancel_request" {
                                let id = s(&msg["request_id"]);
                                preparing.remove(&id);
                                helpers.retain(|_, (request, _)| *request != id);
                                if pending.remove(&id).is_some() {
                                    on_event(EngineEvent::PermissionWithdrawn { request_id: id });
                                }
                                continue;
                            }
                            if msg["type"] == "system" && msg["subtype"] == "init" && let Some((guide, tools)) = asked.take() {
                                on_event(EngineEvent::StartReport(Box::new(crate::sentinels::Seen::claude(&msg, guide, tools))));
                            }
                            for mut event in parse_claude_message(&msg) {
                                if search_stop.as_ref().is_some_and(|(_, request, _)| match &event {
                                    EngineEvent::Tool { id, .. } => id != &request.tool,
                                    EngineEvent::ToolResult(crate::events::ToolResult { id, ok: true, .. }) => id == &request.tool,
                                    EngineEvent::Text(_) | EngineEvent::Thinking(_) => true,
                                    _ => false,
                                }) {
                                    search_stop = None;
                                }
                                if matches!(event, EngineEvent::Settled) && background.owes() {
                                    event = EngineEvent::MainIdle;
                                }
                                if matches!(event, EngineEvent::Done { .. }) {
                                    if !finished {
                                        background.hold(event);
                                        continue;
                                    }
                                    event = background.close(event);
                                }
                                if matches!(event, EngineEvent::Parked { .. }) && !parking {
                                    continue;
                                }
                                if let EngineEvent::CacheWarm { secs, .. } = event {
                                    // A turn whose request start was never seen has no trustworthy expiry: nothing is shown.
                                    let Some(began) = request_began.take() else { continue };
                                    event = EngineEvent::CacheWarm { secs, started_ms: Some(began) };
                                }
                                if let EngineEvent::Permission { request_id, tool, input } = &event {
                                    if let Some(message) = refusal(&opts, copy.as_ref(), tool, input) {
                                        let msg = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id,
                                            "response": { "behavior": "deny", "message": message } } });
                                        if write_checked!(&msg).is_err() {
                                            on_event(EngineEvent::Error { message: "error.permission.undelivered".into(), fatal: true });
                                            shutdown_confirmed |= proc::stop(&mut *stdin, &mut child, &mut job).await;
                                            break 'driver;
                                        }
                                        continue;
                                    }
                                    // Calling the helper changes nothing by itself: what the helper does is held to the same mode. The
                                    // browser is offered only in full access, which asks nothing, and the engine checks every address.
                                    if (tool == crate::helper::CLAUDE_NAME && opts.launch.helper == crate::helper::Helper::Offers)
                                        || (tool == crate::helper::TEAM_CLAUDE_NAME && opts.launch.helper == crate::helper::Helper::Is)
                                        || (tool == crate::review::CLAUDE_NAME && opts.launch.progress)
                                        || (tool == crate::browser::CLAUDE_NAME && opts.launch.browse)
                                        || (tool == crate::sibling::CLAUDE_NAME && opts.launch.conversations)
                                        || ((tool == crate::verify::CLAUDE_NAME || tool == crate::map::CLAUDE_NAME) && opts.launch.verify)
                                        || ((crate::progress::claude_tool(tool).is_some() || crate::toolbox::claude_tool(tool).is_some()) && opts.launch.progress)
                                        || (mcp_tools(&opts.launch).views && tool.strip_prefix("mcp__faber__").and_then(crate::show_view::tool_of).is_some())
                                        // Faber's commands keep their own reach in the host (R499), whatever the mode.
                                        || (tool == crate::faber_tool::CLAUDE_NAME && opts.launch.faber)
                                    {
                                        let msg = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id,
                                            "response": { "behavior": "allow", "updatedInput": input } } });
                                        let _ = write_checked!(&msg);
                                        continue;
                                    }
                                    // Only the isolated mode answers for itself. Full access hands the request to the engine, which
                                    // decides with the mode in force at that moment (see Core::handle), so a switch to Ask is never raced.
                                    if opts.launch.permissions == Permissions::Isolated {
                                        let resolve = |name: &str| crate::cli::Cli::find_in(name, &std::env::var("PATH").unwrap_or_default(), cfg!(windows),
                                            &|key| std::env::var(key).ok(), &|path| std::path::Path::new(path).is_file(),
                                            &|path| std::fs::read_to_string(path).unwrap_or_default());
                                        let response = if let Some(updated) = crate::permissions::checked_input(&opts.cwd, tool, input, opts.sandbox.as_ref(), &resolve) {
                                            json!({ "behavior": "allow", "updatedInput": updated })
                                        } else {
                                            json!({ "behavior": "deny", "message": "This action is outside the working-folder policy, or its native sandbox runner is unavailable. Use sandboxed tools; never retry unsandboxed." })
                                        };
                                        let msg = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id,
                                            "response": response } });
                                        if write_checked!(&msg).is_err() {
                                            on_event(EngineEvent::Error { message: "error.permission.undelivered".into(), fatal: true });
                                            shutdown_confirmed |= proc::stop(&mut *stdin, &mut child, &mut job).await;
                                            break 'driver;
                                        }
                                        continue;
                                    }
                                    pending.insert(request_id.clone(), (tool.clone(), input.clone(), approval_turn));
                                }
                                on_event(event);
                            }
                            // After the step and its result are with the engine.
                            for event in apps.observe(&msg) { on_event(event); }
                            if let Some(line) = apps.status_request(|| { control_id += 1; format!("faber-{control_id}") }) {
                                let _ = write_checked!(&line);
                            }
                            if msg["type"] == "result" {
                                on_event(writers.snapshot());
                            }
                            if closed && !watch.active() && !writers.busy() {
                                let confirmed = proc::stop_confirmed(&mut *stdin, &mut child, &mut job).await;
                                shutdown_confirmed |= confirmed;
                                writers.shutdown(confirmed, false);
                                on_event(writers.snapshot());
                                break;
                            }
                            if finished {
                                // A turn's own line is echoed before its result. A line the person wrote that is still unread is
                                // a turn of its own, and it starts now, after a stop too (fixtures `steer*`, `helper-told-later`).
                                unread.retain(|(tag, _)| tag.is_some());
                                if !unread.is_empty() { watch.begin(); }
                                for turn in std::mem::take(&mut queued) {
                                    watch.begin();
                                    on_event(writers.snapshot());
                                    turn_sent_ms = unix_ms();
                                    if replay { unread.push_back((None, turn.text.clone())); }
                                    let _ = write_checked!(&user_message(&turn));
                                }
                            }
                        }
                        Err(_) => {
                            writers.lost(watch.active());
                            on_event(writers.snapshot());
                            on_event(EngineEvent::Error { message: format!("Unexpected output from Claude Code: {}", line.chars().take(200).collect::<String>()), fatal: false });
                        }
                    }
                }
                hook = hook_answers.recv(), if hooks_waiting > 0 => {
                    let Some((id, answer)) = hook else { continue };
                    hooks_waiting -= 1;
                    answer_hook!(id, answer);
                }
                answer = copy_answers.recv(), if !preparing.is_empty() => {
                    let Some((request_id, turn, updated, ack)) = answer else { continue };
                    preparing.remove(&request_id);
                    let delivery = if watch.active() && !watch.stopping() && !retiring && !closed && turn == approval_turn
                        && let Some((tool, _, pending_turn)) = pending.get(&request_id)
                        && *pending_turn == turn {
                        let response = updated.map_or_else(
                            || json!({ "behavior":"deny", "message":SANDBOX_UNAVAILABLE }),
                            |input| allow_response(tool, &input, None),
                        );
                        send_answer!(request_id, response)
                    } else {
                        if pending.get(&request_id).is_some_and(|(_, _, pending_turn)| *pending_turn == turn) {
                            pending.remove(&request_id);
                        }
                        Delivery::Unknown
                    };
                    let _ = ack.send(delivery);
                }
                cmd = rx.recv(), if !closed => match cmd {
                    Some(SessionCommand::McpStatus { reply }) => { let _ = reply.send(None); }
                    Some(SessionCommand::Apps { request, reply }) => {
                        control_id += 1;
                        if let Some(line) = apps.request(format!("faber-{control_id}"), request, reply) {
                            let _ = write_checked!(&line);
                        }
                    }
                    Some(SessionCommand::ReleaseIdle(_)) => {}
                    Some(SessionCommand::StopBackground { id: task, ack }) => {
                        if !commands.contains(&task) { let _ = ack.send(Delivery::Unknown); continue; }
                        command_stops.retain(|_, waiting| !waiting.is_closed());
                        if command_stops.len() >= crate::background::MAX_COMMANDS { let _ = ack.send(Delivery::WriteFailed); continue; }
                        control_id += 1;
                        let id = format!("faber-{control_id}");
                        let request = json!({"type":"control_request","request_id":id,"request":{"subtype":"stop_task","task_id":task}});
                        if write_checked!(&request).is_ok() { command_stops.insert(id, ack); }
                        else { let _ = ack.send(Delivery::WriteFailed); }
                    }
                    Some(SessionCommand::Send(turn)) => {
                        search_stop = None;
                        if watch.stopping() { queued.push(turn); continue; }
                        watch.begin();
                        on_event(writers.snapshot());
                        request_began = None;
                        turn_sent_ms = unix_ms();
                        if replay { unread.push_back((None, turn.text.clone())); }
                        let _ = write_checked!(&user_message(&turn));
                    }
                    // What fills the context, counted from the last response and local estimates: no turn, no token-count request.
                    Some(SessionCommand::ContextUsage) => {
                        control_id += 1;
                        let id = format!("faber-{control_id}");
                        let msg = json!({ "type": "control_request", "request_id": id, "request": { "subtype": "get_context_usage", "detail": "summary" } });
                        usage_request = Some(id);
                        let _ = write_checked!(&msg);
                    }
                    // The CLI's own command, as a line of its own: it compacts and answers with a result like any turn.
                    Some(SessionCommand::Compact) => {
                        search_stop = None;
                        if watch.stopping() { continue; }
                        let turn = UserTurn::text(format!("/compact {COMPACT_FOCUS}"));
                        watch.begin();
                        on_event(writers.snapshot());
                        request_began = None;
                        turn_sent_ms = unix_ms();
                        if replay { unread.push_back((None, turn.text.clone())); }
                        let _ = write_checked!(&user_message(&turn));
                    }
                    // A line written mid-turn is folded into a turn that uses tools at its next step, and becomes a turn of its
                    // own after a plain reply or a stop (fixtures `steer*`, `queued*`, `helper-told*`). Its echo says which turn
                    // took it in.
                    Some(SessionCommand::Steer { turn, tag }) => {
                        search_stop = None;
                        if replay && watch.active() && !watch.stopping() && write_checked!(&user_message(&turn)).is_ok() {
                            unread.push_back((Some(tag), turn.text.clone()));
                        } else {
                            on_event(EngineEvent::SteerFailed { tag });
                        }
                    }
                    Some(SessionCommand::Answer { request_id, allow, reply, ack }) => {
                        // The request stays pending until the write worked, so a failed write can be answered again.
                        if allow && let Some(copy) = &copy && let Some((tool, input, pending_turn)) = pending.get(&request_id)
                            && ["Bash", "PowerShell"].contains(&tool.as_str()) {
                            if !watch.active() || watch.stopping() || retiring || *pending_turn != approval_turn || preparing.contains(&request_id) {
                                let _ = ack.send(Delivery::Unknown);
                                continue;
                            }
                            if let Ok(permit) = COPY_COMMAND_SCANS.try_acquire() {
                                preparing.insert(request_id.clone());
                                let (copy, cwd, sandbox, protected) = (copy.clone(), opts.cwd.clone(), opts.sandbox.clone(), opts.launch.tuning.protected.clone());
                                let (tool, input, finish, turn) = (tool.clone(), input.clone(), copy_answer.clone(), approval_turn);
                                let mode = opts.launch.permissions;
                                tokio::task::spawn_blocking(move || {
                                    let _permit = permit;
                                    #[cfg(test)]
                                    if let Some(hook) = &copy.prepare_hook { hook(); }
                                    let updated = (|| {
                                        let folder = copy.folder(&cwd)?;
                                        let input = crate::permissions::guarded_copy_input(
                                            &cwd, mode, &tool, &input, sandbox.as_ref(), &crate::cli::find_cli, (&folder, &protected),
                                        )?;
                                        (copy.folder(&cwd)? == folder).then_some(input)
                                    })();
                                    let _ = finish.send((request_id, turn, updated, ack));
                                });
                            } else {
                                let delivery = send_answer!(request_id, json!({ "behavior":"deny", "message":SANDBOX_UNAVAILABLE }));
                                let _ = ack.send(delivery);
                            }
                            continue;
                        }
                        let delivery = match pending.get(&request_id) {
                            None => Delivery::Unknown,
                            Some((tool, input, _)) => {
                                // The folder can change while the card waits.
                                let refused = if allow { refusal(&opts, copy.as_ref(), tool, input) } else { None };
                                let response = if let Some(message) = refused {
                                    json!({ "behavior": "deny", "message": message })
                                } else if allow && opts.launch.permissions.guarded() && ["Bash", "PowerShell"].contains(&tool.as_str()) {
                                    match crate::permissions::guarded_input(&opts.cwd, opts.launch.permissions, tool, input, opts.sandbox.as_ref(), &crate::cli::find_cli) {
                                        Some(updated) => allow_response(tool, &updated, None),
                                        None => json!({ "behavior": "deny", "message": SANDBOX_UNAVAILABLE }),
                                    }
                                } else if allow { allow_response(tool, input, reply.as_ref()) } else { json!({ "behavior": "deny", "message": if tool == "ExitPlanMode" { reply.as_ref().and_then(|v| v["planEdited"].as_str()).unwrap_or("The person wants to keep planning.") } else { reply.as_ref().and_then(|v| v["planContract"].as_str()).unwrap_or(DECLINED[0]) } }) };
                                send_answer!(request_id, response)
                            }
                        };
                        let _ = ack.send(delivery);
                    }
                    Some(SessionCommand::HelperReply { id, ok, text, pictures, mut ack }) => {
                        // A call no longer pending drops `ack`: the engine then resumes the caller another way.
                        if ack.as_ref().is_some_and(|a| a.is_closed()) { continue; }
                        let Some((request_id, rpc)) = helpers.remove(&id) else { continue };
                        let msg = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": request_id,
                            "response": { "mcp_response": crate::helper::mcp_result(&rpc, ok, &text, &pictures) } } });
                        let written = tokio::select! {
                            biased;
                            _ = async { match ack.as_mut() { Some(a) => a.closed().await, None => std::future::pending().await } } => {
                                shutdown_confirmed |= proc::stop(&mut *stdin, &mut child, &mut job).await;
                                Err(proc::WriteError { torn: true })
                            },
                            written = async { write_checked!(&msg) } => written,
                        };
                        if let (Some(ack), Ok(())) = (ack, written) {
                            let _ = ack.send(Delivery::Delivered);
                        }
                    }
                    Some(SessionCommand::Interrupt) => {
                        search_stop = None;
                        if !writers.should_interrupt(watch.active(), watch.stopping()) { continue; }
                        watch.interrupt();
                        writers.interrupt();
                        on_event(writers.snapshot());
                        control_id += 1;
                        let msg = json!({ "type": "control_request", "request_id": format!("faber-{control_id}"), "request": { "subtype": "interrupt" } });
                        let _ = write_checked!(&msg);
                    }
                    Some(SessionCommand::InterruptQuietSearch(request)) => {
                        if search_stop.is_some() || retiring || !watch.active() || watch.stopping()
                            || !unread.is_empty() || !queued.is_empty() || !pending.is_empty() || !preparing.is_empty()
                            || !helpers.is_empty() || background.owes() || writers.busy()
                        {
                            request.defer();
                            continue;
                        }
                        let isolated = job.as_ref().is_some_and(|container| {
                            #[cfg(unix)]
                            if !container.owned_tree().is_some_and(|tree| tree.external_descendants().is_ok_and(|children| children.is_empty())) {
                                return false;
                            }
                            container.descendants().is_ok_and(|children| children.is_empty())
                        });
                        if !isolated || !request.current() {
                            request.defer();
                            continue;
                        }
                        control_id += 1;
                        let id = format!("faber-{control_id}");
                        let msg = json!({ "type": "control_request", "request_id": id, "request": { "subtype": "interrupt" } });
                        // This interrupt has no force-stop deadline: the CLI can have advanced past the search.
                        if write_checked!(&msg).is_ok() { search_stop = Some((id, request, false)); }
                    }
                    Some(SessionCommand::Retire) => {
                        search_stop = None;
                        retiring = true;
                    }
                    Some(SessionCommand::Close) | None => {
                        search_stop = None;
                        closed = true;
                        if watch.active() || writers.busy() {
                            if !watch.stopping() {
                                if watch.active() { watch.interrupt(); }
                                writers.interrupt();
                                on_event(writers.snapshot());
                                control_id += 1;
                                let msg = json!({ "type": "control_request", "request_id": format!("faber-{control_id}"), "request": { "subtype": "interrupt" } });
                                let _ = write_checked!(&msg);
                            }
                            close_deadline = Some(watch.deadline().unwrap_or_else(|| tokio::time::Instant::now() + std::time::Duration::from_secs(5)));
                        } else {
                            let confirmed = proc::stop_confirmed(&mut *stdin, &mut child, &mut job).await;
                            shutdown_confirmed |= confirmed;
                            writers.shutdown(confirmed, false);
                            on_event(writers.snapshot());
                            break;
                        }
                    }
                }
            }
        }
        shutdown_confirmed |= no_process && !watch.active() && !writers.busy();
        on_event(EngineEvent::WriterExit { confirmed: shutdown_confirmed });
        // An unresolved owned tree keeps its original session control, so Stop can retry the same handle.
        while !shutdown_confirmed && job.is_some() {
            match rx.recv().await {
                Some(SessionCommand::Interrupt | SessionCommand::Close) => {
                    shutdown_confirmed = proc::stop_confirmed(&mut *stdin, &mut child, &mut job).await;
                    writers.shutdown(shutdown_confirmed, watch.active());
                    on_event(writers.snapshot());
                    on_event(EngineEvent::WriterExit { confirmed: shutdown_confirmed });
                }
                None => break,
                _ => {}
            }
        }
    });
    Session::new(tx).with_tree(tree)
}

/// The words of a user line's content, plain or in blocks: what an echo is matched by.
fn words(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks.iter().filter_map(|b| b["text"].as_str()).collect(),
        _ => String::new(),
    }
}

fn user_message(turn: &UserTurn) -> Value {
    let content = if turn.images.is_empty() {
        Value::String(turn.text.clone())
    } else {
        let mut blocks: Vec<Value> = turn
            .images
            .iter()
            .map(|i| json!({ "type": "image", "source": { "type": "base64", "media_type": i.media_type, "data": i.base64 } }))
            .collect();
        blocks.push(json!({ "type": "text", "text": turn.text }));
        Value::Array(blocks)
    };
    json!({ "type": "user", "message": { "role": "user", "content": content }, "parent_tool_use_id": null, "session_id": "" })
}

#[cfg(test)]
mod allow_tests {
    use super::*;

    /// The first line a project session writes: the request that registers Faber's own hook (task 455).
    pub(super) async fn registration<R: tokio::io::AsyncBufRead + Unpin>(lines: &mut tokio::io::Lines<R>) {
        let line: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(line["request"]["subtype"], "initialize", "{line}");
    }

    pub(super) fn project_launch() -> ClaudeLaunch {
        ClaudeLaunch {
            subagents: None,
            temporary: false,
            area: Area::Project,
            model: None,
            effort: None,
            resume: None,
            user_hooks: false,
            permissions: Permissions::Ask,
            instructions: None,
            research: None,
            group_instructions: None,
            user_name: None,
            flags: Default::default(),
            tuning: Default::default(),
            helper: Default::default(),
            browse: false,
            conversations: false,
            leads: false,
            verify: false,
            progress: false,
            faber: false,
            tools: Default::default(),
        }
    }

    /// The variables a session of `launch` sets on its process, in a home where the person set those `own` names.
    fn lean(launch: &ClaudeLaunch, own: &[&str]) -> Vec<(&'static str, String)> {
        let set = lean_env(launch, &|name| own.contains(&name));
        set.into_iter().map(|(name, value)| (name, value.expect("never removes one").into_string().unwrap())).collect()
    }

    const NO_WORKFLOWS: (&str, &str) = ("CLAUDE_CODE_DISABLE_WORKFLOWS", "1");
    const SHORT_CACHE: (&str, &str) = ("CLAUDE_CODE_PROMPT_CACHE_TTL", "5m");
    const FEW_SKILLS: (&str, &str) = ("SLASH_COMMAND_TOOL_CHAR_BUDGET", "2000");

    /// Each role leaves out what it never uses: the person's own conversation keeps its hour of cache and its whole list of
    /// skills, where Faber's guides are, and a helper keeps that list too.
    #[test]
    fn each_role_starts_without_the_text_it_never_uses() {
        use crate::helper::Helper;
        let as_role = |helper| lean(&ClaudeLaunch { helper, ..project_launch() }, &[]);
        let expect = |rows: &[(&'static str, &str)]| rows.iter().map(|(name, value)| (*name, value.to_string())).collect::<Vec<_>>();
        assert_eq!(as_role(Helper::Offers), expect(&[NO_WORKFLOWS]));
        assert_eq!(as_role(Helper::Off), expect(&[NO_WORKFLOWS]));
        assert_eq!(as_role(Helper::Is), expect(&[NO_WORKFLOWS, SHORT_CACHE]));
        assert_eq!(as_role(Helper::Reviewer), expect(&[NO_WORKFLOWS, SHORT_CACHE, FEW_SKILLS]));
        // Chat has a fixed list of tools, and Faber's own questions load nothing of the person's.
        let chat = ClaudeLaunch { area: Area::Chat, ..project_launch() };
        let question = ClaudeLaunch { instructions: Some("route".into()), ..project_launch() };
        let aside = ClaudeLaunch { helper: Helper::Aside, ..project_launch() };
        let local = crate::model::LocalRun { port: 1, context: 1, name: "own".into() };
        let on_this_pc = ClaudeLaunch { tuning: Tuning { local: Some(local), ..Default::default() }, ..project_launch() };
        for other in [chat, question, aside, on_this_pc] {
            assert_eq!(lean(&other, &[]), expect(&[]));
        }
    }

    /// A value the person set for the CLI stays theirs, whichever of the two cache variables they used.
    #[test]
    fn a_value_the_person_set_is_never_replaced() {
        use crate::helper::Helper;
        let reviewer = ClaudeLaunch { helper: Helper::Reviewer, ..project_launch() };
        let names = |own: &[&str]| lean(&reviewer, own).into_iter().map(|(name, _)| name).collect::<Vec<_>>();
        assert_eq!(names(&[NO_WORKFLOWS.0]), [SHORT_CACHE.0, FEW_SKILLS.0]);
        assert_eq!(names(&[SHORT_CACHE.0]), [NO_WORKFLOWS.0, FEW_SKILLS.0]);
        assert_eq!(names(&["ENABLE_PROMPT_CACHING_1H"]), [NO_WORKFLOWS.0, FEW_SKILLS.0]);
        assert_eq!(names(&[FEW_SKILLS.0]), [NO_WORKFLOWS.0, SHORT_CACHE.0]);
    }

    /// The variables reach the process itself, not the settings, which would win over the person's own; and a reviewer still
    /// loads the person's settings with every hook the project lets run.
    #[tokio::test]
    async fn a_reviewers_process_gets_the_lean_variables_and_keeps_the_persons_hooks() {
        let seen = Arc::new(std::sync::Mutex::new(None));
        let kept = seen.clone();
        let spawn: Spawner = Arc::new(move |bin: &str, args: &[String], cwd: &std::path::Path| {
            let env: HashMap<_, _> = proc::marked(bin, args, cwd)
                .as_std()
                .get_envs()
                .map(|(name, value)| (name.to_owned(), value.map(|v| v.to_owned())))
                .collect();
            *kept.lock().unwrap() = Some((env, args.to_vec()));
            Err(std::io::Error::other("only the start is read"))
        });
        let launch =
            ClaudeLaunch { helper: crate::helper::Helper::Reviewer, permissions: Permissions::Plan, user_hooks: true, ..project_launch() };
        let opts = ClaudeOptions { bin: "scripted".into(), cwd: PathBuf::new(), launch, spawn, sandbox: None };
        drop(start_claude(opts, Arc::new(|_| {})));
        let (env, args) = seen.lock().unwrap().take().unwrap();
        for (name, value) in [NO_WORKFLOWS, SHORT_CACHE, FEW_SKILLS].into_iter().filter(|(name, _)| std::env::var_os(name).is_none()) {
            assert_eq!(env.get(std::ffi::OsStr::new(name)), Some(&Some(value.into())), "{name}");
        }
        let after = |flag: &str| args.iter().position(|a| a == flag).map(|at| args[at + 1].clone()).unwrap();
        assert_eq!(after("--setting-sources"), "user");
        for (name, _) in [NO_WORKFLOWS, SHORT_CACHE, FEW_SKILLS] {
            assert!(!after("--settings").contains(name), "a setting would win over the person's own {name}");
        }
        assert!(!args.iter().any(|a| a == "--safe-mode" || a == "--disable-slash-commands"), "{args:?}");
    }

    /// The CLI's own list of tools (2.1.296) offers the two a project never needs beside Faber's team tools.
    #[test]
    fn the_list_of_other_agents_is_not_offered_and_the_work_of_one_still_is() {
        let start = include_str!("../../tests/fixtures/claude/background.jsonl").lines().nth(1).unwrap();
        assert!(start.contains("\"ListAgents\"") && start.contains("\"Workflow\""), "offered unless Faber says otherwise");
        for permissions in [Permissions::FullAccess, Permissions::Ask, Permissions::Plan, Permissions::Isolated] {
            let args = claude_args(&ClaudeLaunch { permissions, ..project_launch() });
            let at = args.iter().position(|a| a == "--settings").unwrap() + 1;
            let settings: Value = serde_json::from_str(&args[at]).unwrap();
            let deny = settings["permissions"]["deny"].as_array().unwrap();
            assert!(deny.contains(&json!("ListAgents")), "{permissions:?}");
            assert!(!deny.contains(&json!("Agent")), "{permissions:?}");
        }
    }

    /// An app's tool call goes through the CLI's permission check: what the check asks reaches Faber like any call's.
    #[tokio::test]
    async fn an_apps_tool_call_is_checked_and_its_question_is_answered_like_any_calls() {
        use crate::events::AppRequest;
        use tokio::io::AsyncWriteExt;

        let kept = tempfile::tempdir().unwrap();
        let (driver, wire) = tokio::io::duplex(65536);
        let (stdout, stdin) = tokio::io::split(driver);
        let (input, mut output) = tokio::io::split(wire);
        let mut input = BufReader::new(input).lines();
        let process = std::sync::Mutex::new(Some(proc::Proc {
            stdin: Box::new(stdin),
            stdout: Box::new(stdout),
            stderr: None,
            child: None,
            contained: None,
        }));
        let spawn = Arc::new(move |_: &str, _: &[String], _: &std::path::Path| Ok(process.lock().unwrap().take().unwrap()));
        let (sent, mut events) = tokio::sync::mpsc::unbounded_channel();
        let mut launch = project_launch();
        launch.permissions = Permissions::FullAccess;
        launch.tuning = Tuning { apps: true, protected: vec![kept.path().to_path_buf()], ..Default::default() };
        let session = start_claude(
            ClaudeOptions { bin: "scripted".into(), cwd: PathBuf::new(), launch, spawn, sandbox: None },
            Arc::new(move |event| drop(sent.send(event))),
        );
        registration(&mut input).await;
        async fn next(input: &mut tokio::io::Lines<impl tokio::io::AsyncBufRead + Unpin>) -> Value {
            serde_json::from_str(&input.next_line().await.unwrap().unwrap()).unwrap()
        }
        let started = json!({"type":"system","subtype":"init","session_id":"s","model":"m",
            "capabilities":["mcp_call_check_permissions_v1"]});
        output.write_all(format!("{started}\n").as_bytes()).await.unwrap();
        while !matches!(events.recv().await.unwrap(), EngineEvent::Capabilities(_)) {}
        let answer = session.apps(AppRequest::Call { server: "own-maps".into(), tool: "add".into(), arguments: json!({}) });
        let call = next(&mut input).await;
        assert_eq!(call["request"]["check_permissions"], true, "{call}");
        let ask = |id: &str, args: Value| {
            let line = json!({"type":"control_request","request_id":id,"request":{
                "subtype":"can_use_tool","tool_name":"mcp__own-maps__add","input":args}});
            format!("{line}\n")
        };
        output.write_all(ask("p1", json!({"path": kept.path().join("notes.txt")})).as_bytes()).await.unwrap();
        let refused = next(&mut input).await;
        assert_eq!(refused["response"]["response"]["behavior"], "deny", "the person's kept rule still holds: {refused}");
        output.write_all(ask("p2", json!({"a": 1})).as_bytes()).await.unwrap();
        loop {
            if let EngineEvent::Permission { request_id, .. } = events.recv().await.unwrap() {
                assert_eq!(request_id, "p2", "the refused one never became a card");
                break;
            }
        }
        // What the engine answers between replies.
        drop(session.answer("p2", false));
        let denied = next(&mut input).await;
        assert_eq!((&denied["response"]["request_id"], &denied["response"]["response"]["behavior"]), (&json!("p2"), &json!("deny")));
        let done = json!({"type":"control_response","response":{"subtype":"error","request_id":call["request_id"],
            "error":"The tool did not run: the person declined it."}});
        output.write_all(format!("{done}\n").as_bytes()).await.unwrap();
        assert!(answer.await.unwrap().unwrap_err().starts_with("The tool did not run"));
    }

    #[test]
    fn every_driver_gets_the_persons_own_servers_in_the_form_it_takes() {
        use crate::tools::{Launch, Remote};
        let program = Launch {
            name: "own-files".into(),
            command: "node".into(),
            args: vec!["server.js".into(), "a b & c".into()],
            env: [("TOKEN".into(), "t".into())].into(),
            remote: None,
        };
        let web = Launch {
            name: "own-docs".into(),
            command: Default::default(),
            args: vec![],
            env: Default::default(),
            remote: Some(Remote { url: "https://example.com/mcp".into(), headers: [("X-Key".into(), "k".into())].into() }),
        };
        let mut launch = project_launch();
        launch.tools.own.servers = vec![program.clone(), web.clone()];
        let config = |launch: &ClaudeLaunch| {
            claude_args(launch).windows(2).find(|a| a[0] == "--mcp-config").map(|a| serde_json::from_str::<Value>(&a[1]).unwrap())
        };
        assert!(!claude_args(&launch).iter().any(|a| a.contains("own-docs")), "no server outside Full access");
        launch.permissions = Permissions::FullAccess;
        let servers = config(&launch).unwrap()["mcpServers"].take();
        assert_eq!(servers["own-files"], json!({"type":"stdio","command":"node","args":["server.js","a b & c"],"env":{"TOKEN":"t"}}));
        assert_eq!(servers["own-docs"], json!({"type":"http","url":"https://example.com/mcp","headers":{"X-Key":"k"}}));

        let mut params = json!({"config":{}});
        crate::codex::add_servers(&mut params, launch.tools.launches());
        assert_eq!(params["config"]["mcp_servers.own-files"]["args"], json!(["server.js", "a b & c"]));
        assert_eq!(
            params["config"]["mcp_servers.own-docs"],
            json!({"url":"https://example.com/mcp","http_headers":{"X-Key":"k"},"enabled":true})
        );

        // With values in it the config goes in a file, never on the command line, and the file leaves with the session.
        let data = tempfile::tempdir().unwrap();
        launch.tools.own.folder = data.path().into();
        let plain = claude_args(&launch);
        let (args, file) = private_config(plain.clone(), &launch.tools.own);
        assert!(!args.iter().any(|a| a.contains("own-docs") || a.contains("\"TOKEN\"")), "{args:?}");
        let path = PathBuf::from(&args[args.iter().position(|a| a == "--mcp-config").unwrap() + 1]);
        assert!(path.starts_with(data.path().join("launch")));
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(written["mcpServers"]["own-files"]["env"]["TOKEN"], "t");
        drop(file);
        assert!(!path.exists());
        launch.tools.own.folder = data.path().join("taken");
        std::fs::write(&launch.tools.own.folder, "a file where the folder should be").unwrap();
        let (args, file) = private_config(plain, &launch.tools.own);
        assert!(file.is_none() && !args.iter().any(|a| a.contains("own-docs")), "left out rather than shown");
        for rules in [full_access_deny(&|_| None), tool_deny(&|_| None)] {
            assert!(rules.contains(&"Read(//**/faber-trust/own-mcp/**)".to_string()));
        }

        let open = crate::agy::session_new(1, "C:/p", &[program, web]);
        assert_eq!(open["params"]["mcpServers"].as_array().unwrap().len(), 1, "Antigravity gets programs only");
        assert_eq!(open["params"]["mcpServers"][0]["name"], "own-files");
    }

    #[test]
    fn ask_launch_requires_shell_approval_on_start_and_resume() {
        for resume in [None, Some("saved-session".to_string())] {
            let mut launch = project_launch();
            launch.resume = resume;
            launch.tuning.publish_approval = true;
            let args = claude_args(&launch);
            assert!(args.windows(2).any(|a| a == ["--permission-mode", "default"]));
            assert!(!args.windows(2).any(|a| a == ["--permission-prompts", "none"]));
            let settings: Value = serde_json::from_str(&args.windows(2).find(|a| a[0] == "--settings").unwrap()[1]).unwrap();
            assert_eq!(settings["permissions"]["ask"], json!(["Bash", "PowerShell"]));
            assert_eq!(settings["sandbox"]["autoAllowBashIfSandboxed"], false);
            assert!(settings["permissions"]["deny"].as_array().unwrap().iter().any(|tool| tool == "Agent"));
        }
    }

    /// Found with a real project on 2026-12-22: every shell command in a guarded mode ended with exit code 127.
    #[test]
    fn a_guarded_session_on_windows_is_offered_the_shell_its_sandbox_can_start() {
        for (mode, guarded) in [
            (Permissions::Ask, true),
            (Permissions::AcceptEdits, true),
            (Permissions::Plan, true),
            (Permissions::Auto, true),
            (Permissions::FullAccess, false),
            (Permissions::Isolated, false),
        ] {
            let mut launch = project_launch();
            launch.permissions = mode;
            let args = claude_args(&launch);
            let settings: Value = serde_json::from_str(&args.windows(2).find(|a| a[0] == "--settings").unwrap()[1]).unwrap();
            let no_bash = settings["permissions"]["deny"].as_array().unwrap().iter().any(|rule| rule == "Bash");
            let powershell = settings["env"]["CLAUDE_CODE_USE_POWERSHELL_TOOL"] == "1";
            assert_eq!((no_bash, powershell), (guarded && cfg!(windows), guarded && cfg!(windows)), "{mode:?}");
            // Chat has a list of its own: a shell denied and not replaced there would leave it with none.
            launch.area = Area::Chat;
            let args = claude_args(&launch);
            let tools = &args.windows(2).find(|a| a[0] == "--tools").unwrap()[1];
            let has = |name: &str| tools.split(',').any(|tool| tool == name);
            assert_eq!((has("Bash"), has("PowerShell")), (!powershell, powershell), "{mode:?}");
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn approved_copy_commands_are_wrapped_and_stop_discards_a_preparing_approval() {
        use std::sync::{
            Mutex,
            atomic::{AtomicBool, Ordering},
        };
        use std::time::Duration;
        use tokio::io::AsyncWriteExt;

        let data = tempfile::tempdir().unwrap();
        let _store = crate::store::Store::new(data.path());
        let root = faber_engine_projects::project::copy::home(data.path()).join("one");
        std::fs::create_dir_all(&root).unwrap();
        let own_file = root.join("src/new.txt");
        let (driver, script) = tokio::io::duplex(65536);
        let (stdout, stdin) = tokio::io::split(driver);
        let (from_driver, mut to_driver) = tokio::io::split(script);
        let mut lines = BufReader::new(from_driver).lines();
        let proc =
            Mutex::new(Some(proc::Proc { stdin: Box::new(stdin), stdout: Box::new(stdout), stderr: None, child: None, contained: None }));
        let launched = Arc::new(Mutex::new(vec![]));
        let seen = launched.clone();
        let spawn: Spawner = Arc::new(move |_, args, _| {
            *seen.lock().unwrap() = args.to_vec();
            Ok(proc.lock().unwrap().take().unwrap())
        });
        let (entered, wait) = oneshot::channel();
        let (release, gate) = std::sync::mpsc::channel();
        let gate = Mutex::new(Some((entered, gate)));
        let pause = Arc::new(AtomicBool::new(false));
        let should_pause = pause.clone();
        let scope = GuardedCopy {
            data: data.path().into(),
            conversation: "one".into(),
            copy: faber_engine_projects::project::copy::WorkCopy {
                path: root.to_str().unwrap().into(),
                branch: "faber/one".into(),
                root: data.path().join("source").to_str().unwrap().into(),
                sub: String::new(),
                base: None,
            },
            prepare_hook: Some(Arc::new(move || {
                if should_pause.load(Ordering::Acquire)
                    && let Some((entered, gate)) = gate.lock().unwrap().take()
                {
                    let _ = entered.send(());
                    let _ = gate.recv_timeout(Duration::from_secs(5));
                }
            })),
        };
        let (sent, mut events) = mpsc::unbounded_channel();
        let session = start_claude_in_copy(
            ClaudeOptions {
                bin: "scripted".into(),
                cwd: root,
                launch: ClaudeLaunch { progress: true, ..project_launch() },
                spawn,
                sandbox: Some(crate::cli::Cli { command: "C:/fixtures/sandbox.exe".into(), prefix: vec![] }),
            },
            Arc::new(move |event| drop(sent.send(event))),
            None,
            scope,
        )
        .unwrap();
        let request = |id, disabled| {
            json!({"type":"control_request","request_id":id,"request":{
            "subtype":"can_use_tool","tool_name":"PowerShell","input":{"command":"Write-Output 'ready'","run_in_background":true,
                "dangerouslyDisableSandbox":disabled}}})
        };
        // Only a stall ends here: a dozen answers and folder moves took over 5 s on a busy machine.
        tokio::time::timeout(Duration::from_secs(60), async {
            registration(&mut lines).await;
            let args = launched.lock().unwrap().join(" ");
            let store = crate::permissions::claude_rule_path(&crate::project::git::native_path(&data.path().canonicalize().unwrap()));
            assert!(!args.contains(&format!("Edit({store}/**)")) && args.contains(&format!("Edit({store}/copies/????*)")), "{args}");
            session.send(UserTurn::text("work"));
            assert!(lines.next_line().await.unwrap().is_some());
            let refused = request("outside-sandbox", true);
            to_driver.write_all(format!("{refused}\n").as_bytes()).await.unwrap();
            let denied: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(denied["response"]["response"]["behavior"], "deny");

            // Found with a real copy on 2026-12-22: a plan naming a file was refused, and every command waited for that plan.
            for (tool, input, behavior) in [
                (crate::progress::CLAUDE_PLAN, json!({"steps":[{"text":"Write a.txt","files":["a.txt"]}]}), "allow"),
                (crate::progress::CLAUDE_PLAN, json!({"steps":[{"text":"Write","files":["faber-trust/a.json"]}]}), "deny"),
                ("Write", json!({"file_path":"../two/a.txt","content":"x"}), "deny"),
                ("Edit", json!({"file_path":data.path().join("settings.json"),"old_string":"a","new_string":"b"}), "deny"),
                ("Write", json!({"file_path":"taste.md","content":"x"}), "deny"),
            ] {
                let plan = json!({"type":"control_request","request_id":"plan","request":{"subtype":"can_use_tool","tool_name":tool,"input":input}});
                to_driver.write_all(format!("{plan}\n").as_bytes()).await.unwrap();
                let answer: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
                assert_eq!(answer["response"]["response"]["behavior"], behavior, "{tool} {input}");
            }

            // An edit of the copy's own file reaches the person as any other; before, it was refused as one of Faber's data.
            let edit = json!({"type":"control_request","request_id":"edit","request":{
                "subtype":"can_use_tool","tool_name":"Write","input":{"file_path":own_file,"content":"x"}}});
            to_driver.write_all(format!("{edit}\n").as_bytes()).await.unwrap();
            while !matches!(events.recv().await.unwrap(), EngineEvent::Permission { request_id, .. } if request_id == "edit") {}
            let ack = session.answer("edit", true);
            let answer: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(answer["response"]["response"]["behavior"], "allow");
            assert_eq!(ack.await.unwrap(), Delivery::Delivered);

            // The copy went away while the card waited: the approval no longer fits.
            to_driver.write_all(format!("{edit}\n").as_bytes()).await.unwrap();
            while !matches!(events.recv().await.unwrap(), EngineEvent::Permission { request_id, .. } if request_id == "edit") {}
            let (here, away) = (data.path().join("copies/one"), data.path().join("away"));
            std::fs::rename(&here, &away).unwrap();
            let ack = session.answer("edit", true);
            let answer: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(answer["response"]["response"]["behavior"], "deny");
            assert_eq!(ack.await.unwrap(), Delivery::Delivered);
            std::fs::rename(&away, &here).unwrap();

            for id in ["approved", "stopped"] {
                let request = request(id, false);
                to_driver.write_all(format!("{request}\n").as_bytes()).await.unwrap();
                while !matches!(events.recv().await.unwrap(), EngineEvent::Permission { request_id, .. } if request_id == id) {}
                let ack = session.answer(id, true);
                if id == "approved" {
                    assert_eq!(ack.await.unwrap(), Delivery::Delivered);
                    let wrapped: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
                    let response = &wrapped["response"]["response"];
                    assert_eq!(response["behavior"], "allow");
                    assert_eq!(response["updatedInput"]["run_in_background"], false);
                    let command = response["updatedInput"]["command"].as_str().unwrap();
                    assert!(command.contains("--permission-profile") && command.contains("-EncodedCommand"));
                    pause.store(true, Ordering::Release);
                } else {
                    wait.await.unwrap();
                    session.interrupt();
                    let interrupt: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
                    assert_eq!(interrupt["request"]["subtype"], "interrupt");
                    release.send(()).unwrap();
                    assert_eq!(ack.await.unwrap(), Delivery::Unknown);
                    break;
                }
            }
        })
        .await
        .expect("scoped approval or interrupt stalled");
    }

    #[tokio::test(start_paused = true)]
    async fn rewind_close_retains_a_failed_tree_query_until_stop_retries_the_same_owned_container() {
        use crate::proc::ProcessIdentity;
        use std::sync::{
            Mutex,
            atomic::{AtomicBool, Ordering},
        };
        use tokio::io::AsyncWriteExt;
        let empty = Arc::new(AtomicBool::new(false));
        let query = empty.clone();
        let unavailable = Arc::new(AtomicBool::new(false));
        let failed_query = unavailable.clone();
        let contained = proc::Containment::scripted_descendants(
            ProcessIdentity { pid: 42, created: 1 },
            move || {
                if query.load(Ordering::Acquire) {
                    Ok(Vec::new())
                } else if failed_query.load(Ordering::Acquire) {
                    Err(std::io::Error::other("query unavailable"))
                } else {
                    Ok(vec![ProcessIdentity { pid: 99, created: 2 }])
                }
            },
            || {},
        );
        let (driver, script) = tokio::io::duplex(65536);
        let (stdout, stdin) = tokio::io::split(driver);
        let (input, mut output) = tokio::io::split(script);
        let mut input = BufReader::new(input).lines();
        let process = Arc::new(Mutex::new(Some(proc::Proc {
            stdin: Box::new(stdin),
            stdout: Box::new(stdout),
            stderr: None,
            child: None,
            contained: Some(contained),
        })));
        let spawn = Arc::new(move |_: &str, _: &[String], _: &std::path::Path| Ok(process.lock().unwrap().take().unwrap()));
        let (sent, mut events) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions { bin: "scripted".into(), cwd: PathBuf::new(), launch: project_launch(), spawn, sandbox: None },
            Arc::new(move |event| drop(sent.send(event))),
        );
        assert!(session.owned_tree().is_some(), "worker memory retains the actual container before the driver takes it");
        let exchange = async {
            registration(&mut input).await;
            session.send(UserTurn::text("command"));
            input.next_line().await.unwrap().unwrap();
            let started = json!({"type":"system", "subtype":"task_started", "task_type":"local_bash", "task_id":"command"});
            output.write_all(format!("{started}\n").as_bytes()).await.unwrap();
            while !matches!(events.recv().await.unwrap(), EngineEvent::Writers { active, unknown: true } if active.contains(&"process-tree:99".into()))
            {
            }
            session.close();
            let interrupt: Value = serde_json::from_str(&input.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(interrupt["request"]["subtype"], "interrupt");
            unavailable.store(true, Ordering::Release);
            output.shutdown().await.unwrap();
            drop(output);
            while !matches!(events.recv().await.unwrap(), EngineEvent::WriterExit { confirmed: false }) {}
            empty.store(true, Ordering::Release);
            session.interrupt();
            while !matches!(events.recv().await.unwrap(), EngineEvent::WriterExit { confirmed: true }) {}
        };
        tokio::time::timeout(std::time::Duration::from_secs(3), exchange)
            .await
            .expect("the retained Stop route must retry the same owned tree");
    }

    /// A retired session keeps its process while a helper agent runs and leaves when the agent ends (a changed CLI retires, never closes).
    #[tokio::test(start_paused = true)]
    async fn a_retired_session_waits_for_its_helper_agent_then_exits() {
        use tokio::io::AsyncWriteExt;
        use tokio::time::{Duration, timeout};

        let (driver, wire) = tokio::io::duplex(65536);
        let (stdout, stdin) = tokio::io::split(driver);
        let (input, mut output) = tokio::io::split(wire);
        let mut input = BufReader::new(input).lines();
        let process = std::sync::Mutex::new(Some(proc::Proc {
            stdin: Box::new(stdin),
            stdout: Box::new(stdout),
            stderr: None,
            child: None,
            contained: None,
        }));
        let spawn = Arc::new(move |_: &str, _: &[String], _: &std::path::Path| Ok(process.lock().unwrap().take().unwrap()));
        let (sent, mut events) = tokio::sync::mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions { bin: "scripted".into(), cwd: PathBuf::new(), launch: project_launch(), spawn, sandbox: None },
            Arc::new(move |event| drop(sent.send(event))),
        );
        registration(&mut input).await;
        let say = |m: Value| {
            format!(
                "{m}
"
            )
        };
        let started = json!({"type":"system","subtype":"task_started","task_type":"local_agent","task_id":"agent","run_id":"agent-run"});
        output.write_all(say(started).as_bytes()).await.unwrap();
        while !matches!(events.recv().await.unwrap(), EngineEvent::Writers { active, .. } if active.contains(&"task:agent-run".into())) {}
        session.retire();
        assert!(timeout(Duration::from_secs(60), input.next_line()).await.is_err(), "the agent runs: the process stays");
        let ended = json!({"type":"system","subtype":"task_notification","task_id":"agent","run_id":"agent-run","status":"completed"});
        output.write_all(say(ended).as_bytes()).await.unwrap();
        let line = timeout(Duration::from_secs(60), input.next_line()).await.expect("the retired session leaves once its work ends");
        assert!(line.unwrap().is_none(), "its input closes");
    }

    #[tokio::test(start_paused = true)]
    async fn quiet_search_interrupt_needs_a_fresh_empty_tree_and_a_matching_reply() {
        use crate::events::QuietSearchCheck;
        use std::sync::{
            Mutex,
            atomic::{AtomicBool, AtomicU8, Ordering},
        };
        use tokio::io::AsyncWriteExt;
        use tokio::time::{Duration, timeout};

        let root = proc::ProcessIdentity { pid: 42, created: 1 };
        let tree_phase = Arc::new(AtomicU8::new(0));
        let probe = tree_phase.clone();
        let contained = proc::Containment::scripted_descendants(
            root,
            move || match probe.load(Ordering::Acquire) {
                0 => Err(std::io::Error::other("unavailable")),
                1 => Ok(vec![root, proc::ProcessIdentity { pid: 99, created: 2 }]),
                _ => Ok(vec![root]),
            },
            || {},
        );
        let (driver, wire) = tokio::io::duplex(65536);
        let (stdout, stdin) = tokio::io::split(driver);
        let (input, mut output) = tokio::io::split(wire);
        let mut input = BufReader::new(input).lines();
        let process = Mutex::new(Some(proc::Proc {
            stdin: Box::new(stdin),
            stdout: Box::new(stdout),
            stderr: None,
            child: None,
            contained: Some(contained),
        }));
        let spawn = Arc::new(move |_: &str, _: &[String], _: &std::path::Path| Ok(process.lock().unwrap().take().unwrap()));
        let (sent, mut events) = mpsc::unbounded_channel();
        let session = start_claude(
            ClaudeOptions { bin: "scripted".into(), cwd: PathBuf::new(), launch: project_launch(), spawn, sandbox: None },
            Arc::new(move |event| drop(sent.send(event))),
        );
        let confirmed = Arc::new(AtomicBool::new(false));
        let request = |current| {
            let confirmed = confirmed.clone();
            session.interrupt_quiet_search("search".into(), move |check| {
                if matches!(check, QuietSearchCheck::Confirmed) {
                    confirmed.store(true, Ordering::Release);
                }
                current
            });
        };
        timeout(Duration::from_secs(20), async {
            registration(&mut input).await;
            for mode in ["confirmed", "resumed", "queued", "no receipt", "finished normally", "stopped manually"] {
                confirmed.store(false, Ordering::Release);
                session.send(UserTurn::text("find docs"));
                input.next_line().await.unwrap().unwrap();
                for message in [
                    json!({"type":"user","isReplay":true,"message":{"content":"find docs"}}),
                    json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"search","name":"WebSearch","input":{}}]}}),
                ] {
                    output.write_all(format!("{message}\n").as_bytes()).await.unwrap();
                }
                while !matches!(events.recv().await.unwrap(), EngineEvent::Tool { name, .. } if name == "WebSearch") {}
                if mode == "confirmed" {
                    for (phase, current) in [(0, true), (1, true), (2, false)] {
                        tree_phase.store(phase, Ordering::Release);
                        request(current);
                        session.context_usage();
                        let line: Value = serde_json::from_str(&input.next_line().await.unwrap().unwrap()).unwrap();
                        assert_eq!(line["request"]["subtype"], "get_context_usage", "phase {phase} must not interrupt");
                    }
                }
                request(true);
                let line: Value = serde_json::from_str(&input.next_line().await.unwrap().unwrap()).unwrap();
                assert_eq!(line["request"]["subtype"], "interrupt");
                if mode == "confirmed" {
                    assert!(timeout(Duration::from_secs(6), input.next_line()).await.is_err(), "an unresponsive search does not force-close the pipe");
                }
                assert!(!confirmed.load(Ordering::Acquire));
                if mode != "no receipt" {
                    let queued = if mode == "queued" { json!(["sent while busy"]) } else { json!([]) };
                    let receipt = json!({"type":"control_response","response":{"subtype":"success","request_id":line["request_id"],"response":{"still_queued":queued}}});
                    output.write_all(format!("{receipt}\n").as_bytes()).await.unwrap();
                }
                if mode == "resumed" {
                    let text = json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"working again"}}});
                    output.write_all(format!("{text}\n").as_bytes()).await.unwrap();
                }
                if mode == "stopped manually" {
                    session.interrupt();
                    let manual: Value = serde_json::from_str(&input.next_line().await.unwrap().unwrap()).unwrap();
                    assert_eq!(manual["request"]["subtype"], "interrupt");
                    assert_ne!(manual["request_id"], line["request_id"]);
                }
                let result = if mode == "finished normally" {
                    json!({"type":"result","subtype":"success","is_error":false})
                } else {
                    let failed = json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"search","is_error":true,"content":"interrupted"}]}});
                    output.write_all(format!("{failed}\n").as_bytes()).await.unwrap();
                    json!({"type":"result","subtype":"error_during_execution","terminal_reason":"aborted_tools","is_error":true})
                };
                output.write_all(format!("{result}\n").as_bytes()).await.unwrap();
                while !matches!(events.recv().await.unwrap(), EngineEvent::Done { .. }) {}
                assert_eq!(confirmed.load(Ordering::Acquire), mode == "confirmed", "{mode}");
            }
        }).await.expect("isolated search exchange must finish");
    }

    #[tokio::test(start_paused = true)]
    async fn retiring_a_shell_session_drains_its_final_output_within_a_deadline() {
        use std::sync::Mutex;
        use tokio::io::AsyncWriteExt;
        use tokio::time::{Duration, Instant, timeout};

        for (deliver_output, miss_initial, force_close) in
            [(true, false, false), (false, false, false), (true, true, false), (false, false, true)]
        {
            let (driver, wire) = tokio::io::duplex(65536);
            let (stdout, stdin) = tokio::io::split(driver);
            let (input, mut output) = tokio::io::split(wire);
            let mut input = BufReader::new(input).lines();
            let process = Arc::new(Mutex::new(Some(proc::Proc {
                stdin: Box::new(stdin),
                stdout: Box::new(stdout),
                stderr: None,
                child: None,
                contained: None,
            })));
            let spawn = Arc::new(move |_: &str, _: &[String], _: &std::path::Path| Ok(process.lock().unwrap().take().unwrap()));
            let (send, mut events) = mpsc::unbounded_channel();
            let session = start_claude(
                ClaudeOptions { bin: "scripted".into(), cwd: PathBuf::new(), launch: project_launch(), spawn, sandbox: None },
                Arc::new(move |event| drop(send.send(event))),
            );
            timeout(Duration::from_secs(10), async {
                registration(&mut input).await;
                session.send(UserTurn::text("run a command"));
                assert!(input.next_line().await.unwrap().is_some());
                let call = json!({"type":"assistant","message":{"content":[{"type":"tool_use",
                    "id":"call","name":"Bash","input":{"command":"echo ready","run_in_background":true}}]}});
                let start = json!({"type":"system","subtype":"task_started","task_type":"local_bash","task_id":"task",
                    "tool_use_id":"call","is_backgrounded":true});
                let result = json!({"type":"result","subtype":"success","is_error":false,"usage":{}});
                output.write_all(format!("{call}\n{start}\n{result}\n").as_bytes()).await.unwrap();
                let first: Value = serde_json::from_str(&input.next_line().await.unwrap().unwrap()).unwrap();
                assert_eq!(first["request"]["subtype"], "get_task_output");
                let initial = json!({"type":"control_response","response":{"subtype":"success","request_id":first["request_id"],
                    "response":{"output":"starting"}}});
                if !miss_initial {
                    output.write_all(format!("{initial}\n").as_bytes()).await.unwrap();
                    while !matches!(events.recv().await.unwrap(), EngineEvent::Background(crate::background::Update::Output { .. })) {}
                }

                session.retire();
                assert_eq!(session.mcp_status().await.unwrap(), None);
                let end = json!({"type":"system","subtype":"task_notification","task_id":"task","status":"completed"});
                let began = Instant::now();
                output.write_all(format!("{end}\n").as_bytes()).await.unwrap();
                let request: Value = serde_json::from_str(&input.next_line().await.unwrap().unwrap()).unwrap();
                assert_eq!(request["request"]["subtype"], "get_task_output");
                assert_ne!(request["request_id"], first["request_id"]);
                let final_request = Instant::now();
                if miss_initial {
                    output.write_all(format!("{initial}\n").as_bytes()).await.unwrap();
                }
                if force_close {
                    session.close();
                } else if deliver_output {
                    let late = json!({"type":"system","subtype":"task_progress","task_id":"task"});
                    let tail = json!({"type":"control_response","response":{"subtype":"success","request_id":request["request_id"],
                        "response":{"output":"final output"}}});
                    assert!(
                        output.write_all(format!("{late}\n{tail}\n").as_bytes()).await.is_ok(),
                        "retirement closed before the final read"
                    );
                }
                let mut saw_final = false;
                loop {
                    match events.recv().await.expect("retirement must report a confirmed exit") {
                        EngineEvent::Background(crate::background::Update::Output { text, capture, .. }) => {
                            assert_ne!(text, "starting", "an expired response is ignored");
                            assert_eq!(text, "final output");
                            assert_eq!(capture, crate::background::Capture::Terminal);
                            saw_final = true;
                        }
                        EngineEvent::WriterExit { confirmed: true } => break,
                        _ => {}
                    }
                }
                assert_eq!(saw_final, deliver_output);
                assert_eq!(began.elapsed() >= COMMAND_OUTPUT_WAIT, miss_initial || (!deliver_output && !force_close));
                if deliver_output || force_close {
                    assert!(final_request.elapsed() < COMMAND_OUTPUT_WAIT, "closing must not wait for another output request");
                }
            })
            .await
            .expect("the command's output must not keep a retired session open indefinitely");
        }
    }

    #[test]
    fn a_call_to_redraw_a_plugins_own_screen_is_no_step_and_a_kind_without_a_name_still_is() {
        let said = |subtype: &str| parse_claude_message(&json!({ "type": "system", "subtype": subtype, "event": "ui.render" }));
        assert!(said("ui_invalidate").is_empty() && said("vcs_state_changed").is_empty());
        assert_eq!(said("something_new").len(), 1);
    }

    #[test]
    fn the_main_threads_end_turn_settles_the_reply_before_the_result_comes() {
        let delta = |parent: Value, reason: Value| {
            parse_claude_message(&json!({ "type": "stream_event", "parent_tool_use_id": parent,
                "event": { "type": "message_delta", "delta": { "stop_reason": reason } } }))
        };
        assert!(matches!(delta(Value::Null, json!("end_turn")).as_slice(), [EngineEvent::Settled]));
        assert!(delta(Value::Null, json!("tool_use")).is_empty(), "a message that calls a tool is not the last one");
        assert!(delta(json!("agent1"), json!("end_turn")).is_empty(), "a subagent ending says nothing of the main thread");
    }

    #[test]
    fn a_subagents_tool_calls_name_the_agent_call_and_its_words_never_join_the_answer() {
        let call = |parent: Value| {
            parse_claude_message(&json!({ "type": "assistant", "parent_tool_use_id": parent,
                "message": { "content": [{ "type": "tool_use", "id": "t2", "name": "Grep", "input": { "pattern": "x" } }] } }))
        };
        let parent_of = |events: Vec<EngineEvent>| match events.as_slice() {
            [EngineEvent::Tool { parent, .. }] => parent.clone(),
            other => panic!("{other:?}"),
        };
        assert_eq!(parent_of(call(json!("agent1"))), Some("agent1".into()));
        assert_eq!(parent_of(call(Value::Null)), None);
        let words = |parent: Value| {
            parse_claude_message(&json!({ "type": "stream_event", "parent_tool_use_id": parent,
                "event": { "type": "content_block_delta", "delta": { "type": "text_delta", "text": "inner" } } }))
        };
        assert!(words(json!("agent1")).is_empty(), "a subagent's text is not the answer");
        assert!(matches!(words(Value::Null).as_slice(), [EngineEvent::Text(t)] if t == "inner"));
        let done = parse_claude_message(&json!({ "type": "system", "subtype": "task_notification", "tool_use_id": "agent1",
            "status": "failed", "summary": "Gave up" }));
        assert!(matches!(done.as_slice(), [EngineEvent::HelperDone { id, ok: false, text }] if id == "agent1" && text == "Gave up"));
    }

    #[test]
    fn a_question_the_person_answered_goes_back_with_the_questions_and_the_answers() {
        let input = json!({ "questions": [{ "question": "Which stack?", "header": "Stack", "multiSelect": false, "options": [{ "label": "Rust", "description": "" }] }] });
        let answers = json!({ "Which stack?": "Rust" });
        let response = allow_response("AskUserQuestion", &input, Some(&answers));
        assert_eq!(response["behavior"], "allow");
        assert_eq!(response["updatedInput"]["questions"], input["questions"]);
        assert_eq!(response["updatedInput"]["answers"], answers);
        assert_eq!(
            allow_response("Bash", &input, Some(&answers)),
            json!({ "behavior": "allow", "updatedInput": input }),
            "only a question carries answers"
        );
    }

    #[test]
    fn r160_exiting_plan_only_answers_the_tool_and_never_changes_the_session_mode() {
        let input = json!({ "plan": "do it" });
        let leaving = allow_response("ExitPlanMode", &input, None);
        assert_eq!(leaving["behavior"], "allow");
        assert_eq!(leaving["updatedInput"], input);
        assert!(leaving.get("updatedPermissions").is_none());
        for tool in ["Write", "Bash", "Edit", "WebFetch"] {
            let plain = allow_response(tool, &input, None);
            assert_eq!(plain, json!({ "behavior": "allow", "updatedInput": input }), "{tool}");
        }
    }
}

/// One hook's safe preview, or the name of a settings file that could not be read.
#[derive(Debug, serde::Serialize)]
pub struct HookPreview {
    pub file: String,
    pub event: String,
    pub command: String,
    pub length: usize,
    pub unreadable: bool,
}

/// Reads only the hooks field, without retaining a command or any other settings.
pub fn list_hooks(files: &[PathBuf]) -> Vec<HookPreview> {
    #[derive(serde::Deserialize)]
    struct HookSettings {
        #[serde(default)]
        hooks: std::collections::BTreeMap<String, Vec<HookGroup>>,
    }
    #[derive(serde::Deserialize)]
    struct HookGroup {
        #[serde(default)]
        hooks: Vec<HookCommand>,
    }
    #[derive(serde::Deserialize)]
    struct HookCommand {
        #[serde(rename = "type")]
        kind: String,
        command: Option<String>,
    }
    let mut result = Vec::new();
    let mut count = 0;
    for path in files {
        let file = match std::fs::File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => {
                result.push(HookPreview {
                    file: path.to_string_lossy().into_owned(),
                    event: String::new(),
                    command: String::new(),
                    length: 0,
                    unreadable: true,
                });
                continue;
            }
        };
        match serde_json::from_reader::<_, HookSettings>(std::io::BufReader::new(file)) {
            Ok(settings) => {
                for (event, groups) in settings.hooks {
                    for hook in groups.into_iter().flat_map(|group| group.hooks) {
                        if count == 30 {
                            break;
                        }
                        if hook.kind != "command" {
                            continue;
                        }
                        if let Some(command) = hook.command {
                            let first = command.split_whitespace().next().unwrap_or("");
                            result.push(HookPreview {
                                file: path.to_string_lossy().into_owned(),
                                event: event.clone(),
                                command: first.to_owned(),
                                length: command.chars().count(),
                                unreadable: false,
                            });
                            count += 1;
                        }
                    }
                }
            }
            Err(_) => result.push(HookPreview {
                file: path.to_string_lossy().into_owned(),
                event: String::new(),
                command: String::new(),
                length: 0,
                unreadable: true,
            }),
        }
    }
    result
}

#[cfg(test)]
mod app_launch_tests {
    use super::*;

    #[test]
    fn claude_is_told_about_apps_only_for_the_persons_project_session_in_full_access() {
        let told = |change: fn(&mut ClaudeLaunch)| {
            let mut launch = ClaudeLaunch {
                area: Area::Project,
                permissions: Permissions::FullAccess,
                tuning: Tuning { apps: true, ..Default::default() },
                ..super::allow_tests::project_launch()
            };
            change(&mut launch);
            claude_args(&launch).iter().any(|arg| arg.contains("CLAUDE_CODE_MCP_APPS_HOST"))
        };
        assert!(told(|_| {}));
        assert!(!told(|l| l.tuning.apps = false));
        assert!(!told(|l| l.area = Area::Chat));
        assert!(!told(|l| l.permissions = Permissions::Ask));
        assert!(!told(|l| l.instructions = Some("route".into())));
        assert!(!told(|l| l.helper = crate::helper::Helper::Is));
    }
}
