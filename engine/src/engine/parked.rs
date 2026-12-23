//! Requests the CLI denied because nobody could answer them. Full access starts Claude Code with `--permission-prompts none`,
//! so a request that would have prompted is denied at once and comes back in the turn's result. It is kept on the reply
//! (`Message::parked`) as safe metadata only, shows in the running list as "needs you" until the next message, and is never
//! allowed on its own.

use super::*;
use serde_json::Value;

/// At most this many requests are kept per turn; the rest are only counted (`Message::parked_more`).
pub(super) const MAX_PARKED: usize = 20;
/// And at most this many bytes of metadata in all, so a turn that is denied a hundred things stays a few KB.
pub(super) const MAX_PARKED_BYTES: usize = 4096;
const MAX_LABEL: usize = 160;

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

const RANK: [&str; 5] = ["delete", "history", "publish", "install", "network"];
const DELETE: u8 = 1;
const HISTORY: u8 = 1 << 1;
const PUBLISH: u8 = 1 << 2;
const INSTALL: u8 = 1 << 3;
const NETWORK: u8 = 1 << 4;
/// A part that was not read: an encoded script, or commands nested deeper than `DEPTH`.
const UNREAD: u8 = 1 << 5;
const DEPTH: u8 = 6;
/// Words that only lead to the program that runs: wrappers that run the program after them, and the shell's own keywords.
const LEADS: [&str; 17] =
    ["$", "!", "sudo", "env", "exec", "nohup", "time", "timeout", "nice", "command", "xargs", "then", "do", "else", "if", "while", "until"];
/// Programs whose words are a command line of their own.
const SHELLS: [&str; 9] = ["bash", "sh", "zsh", "pwsh", "powershell", "cmd", "eval", "iex", "invoke-expression"];

/// Whose quotes a command is written with: `\` escapes in a POSIX shell, a backtick does in PowerShell.
#[derive(Clone, Copy, PartialEq)]
enum Syntax {
    Posix,
    PowerShell,
}

/// The commands of a line.
#[derive(Default)]
struct Parts {
    /// Each command's words, with quotes dropped.
    parts: Vec<Vec<String>>,
    /// Command lines inside another one: a backtick pair in double quotes, a heredoc a shell reads.
    nested: Vec<String>,
    /// A quote or a bracket that never closes, or too many inside each other: words may have been taken for text.
    unread: bool,
}

/// The parts of a command line and their words, the way a shell splits them: quotes keep a word whole and are dropped, a
/// redirect opens a word, and `;`, `&`, `|`, a new line, brackets and backticks end a part outside quotes. The lines of a
/// heredoc or a PowerShell here-string and a comment are text, not commands, so they are left out.
fn parts(command: &str, syntax: Syntax) -> Parts {
    let mut found = Parts::default();
    // PowerShell takes the curly quotes for the straight ones, whichever opened the text.
    let straight: String = command
        .chars()
        .map(|c| match c {
            '\u{2018}'..='\u{201b}' if syntax == Syntax::PowerShell => '\'',
            '\u{201c}'..='\u{201e}' if syntax == Syntax::PowerShell => '"',
            _ => c,
        })
        .collect();
    split(&mut straight.chars().peekable(), syntax, 0, &mut found);
    found
}

/// Reads one command line into `found`; `inside` counts the `"$(…)"` it lies in, whose own `)` ends it.
fn split(chars: &mut std::iter::Peekable<std::str::Chars>, syntax: Syntax, inside: u8, found: &mut Parts) {
    let (mut part, mut word) = (vec![], String::new());
    let (mut quote, mut ansi, mut heredocs, mut line) = (None, false, vec![], found.parts.len());
    let (mut brackets, mut closed, mut expansion) = (0, inside == 0, 0u32);
    let escape = if syntax == Syntax::Posix { '\\' } else { '`' };
    let mut before = ' ';
    while let Some(ch) = chars.next() {
        let last = std::mem::replace(&mut before, ch);
        if ch == escape && (quote != Some('\'') || ansi) {
            match chars.peek().copied() {
                // The line goes on.
                Some(end @ ('\n' | '\r')) => {
                    chars.next();
                    if end == '\r' {
                        chars.next_if_eq(&'\n');
                    }
                    if quote.is_none() && !word.is_empty() {
                        part.push(std::mem::take(&mut word));
                    }
                    before = ' ';
                    continue;
                }
                Some(next @ ('\'' | '"' | '`' | '$')) => {
                    word.push(next);
                    before = next;
                    chars.next();
                    continue;
                }
                Some('}') if expansion > 0 => {
                    word.push('}');
                    chars.next();
                    continue;
                }
                // Kept as written: a Windows path may be told by it.
                Some('\\') => {
                    word.push_str("\\\\");
                    chars.next();
                    continue;
                }
                _ if syntax == Syntax::PowerShell => continue,
                _ => {}
            }
        }
        match quote {
            Some(q) if ch == q => quote = None,
            Some('"') if ch == '$' && chars.peek() == Some(&'(') => {
                word.push_str("$()");
                if inside < DEPTH {
                    chars.next();
                    split(chars, syntax, inside + 1, found);
                } else {
                    found.unread = true;
                }
            }
            Some('"') if ch == '`' => {
                let inner: String = chars.by_ref().take_while(|c| *c != '`').collect();
                word.push_str(&inner);
                found.nested.push(inner);
            }
            Some(_) => word.push(ch),
            None if ch == '"' || ch == '\'' => {
                // PowerShell's `@'` that ends its line opens text up to a line starting with `'@`.
                if word == "@" && matches!(chars.peek(), Some('\n' | '\r')) {
                    let rest: String = chars.clone().collect();
                    let end = rest.find(&format!("\n{ch}@")).map_or(rest.len(), |at| at + 3);
                    if ch == '"' {
                        found.nested.extend(rest[..end].find("$(").map(|at| rest[at + 2..end].to_string()));
                    }
                    chars.by_ref().take(rest[..end].chars().count()).for_each(drop);
                    continue;
                }
                (quote, ansi) = (Some(ch), ch == '\'' && syntax == Syntax::Posix && last == '$');
            }
            None if ch == ')' && inside > 0 && brackets == 0 => {
                closed = true;
                break;
            }
            None if ch.is_whitespace() || matches!(ch, ';' | '&' | '|' | '(' | ')' | '{' | '}' | '`') => {
                // `${a// #/_}`: no comment starts inside.
                expansion += u32::from(ch == '{' && (last == '$' || expansion > 0));
                expansion -= u32::from(ch == '}' && expansion > 0);
                if !word.is_empty() {
                    part.push(std::mem::take(&mut word));
                }
                if ch == ' ' || ch == '\t' {
                    continue;
                }
                brackets += i32::from(ch == '(') - i32::from(ch == ')' && brackets > 0);
                if !part.is_empty() {
                    found.parts.push(std::mem::take(&mut part));
                }
                if ch != '\n' {
                    continue;
                }
                let shell = found.parts[line..].iter().flatten().any(|word| SHELLS.contains(&program(word).as_str()));
                for (end, plain) in std::mem::take(&mut heredocs) {
                    let mut body = String::new();
                    while chars.peek().is_some() {
                        let text: String = chars.by_ref().take_while(|c| *c != '\n').collect();
                        if text.trim() == end {
                            break;
                        }
                        body.push_str(&text);
                        body.push('\n');
                    }
                    if shell {
                        found.nested.push(body);
                    } else if plain && let Some(at) = body.find("$(").map(|at| at + 2).or_else(|| body.find('`').map(|at| at + 1)) {
                        // With a bare end word the shell runs what the text substitutes.
                        found.nested.push(body.split_off(at));
                    }
                }
                line = found.parts.len();
            }
            None if ch == '#' && word.is_empty() && expansion == 0 && (last.is_whitespace() || ";&|(".contains(last)) => {
                while chars.next_if(|c| *c != '\n').is_some() {}
            }
            None => {
                // A shell that ends `${a:-{}` sooner than this count reads a comment here.
                found.unread |= ch == '#' && word.is_empty() && last.is_whitespace();
                if matches!(ch, '<' | '>') && !word.chars().all(|c| matches!(c, '<' | '>')) {
                    part.push(std::mem::take(&mut word));
                }
                if ch == '<' && chars.peek() == Some(&'<') && word.is_empty() {
                    heredocs.extend(heredoc_end(&chars.clone().skip(1).take(256).take_while(|c| *c != '\n').collect::<String>()));
                }
                word.push(ch);
            }
        }
    }
    if !word.is_empty() {
        part.push(word);
    }
    if !part.is_empty() {
        found.parts.push(part);
    }
    found.unread |= quote.is_some() || !closed;
}

/// The word that ends a heredoc, from what follows its `<<`, and whether it is bare. A third `<` or a number (`1<<2`) opens none.
fn heredoc_end(rest: &str) -> Option<(String, bool)> {
    let word = rest.trim_start_matches('-').trim_start();
    if let Some(quote) = word.chars().next().filter(|c| matches!(c, '\'' | '"')) {
        return word[1..].split_once(quote).map(|(end, _)| (end.trim().to_string(), false));
    }
    let bare = word.trim_start_matches('\\');
    let end: String = bare.chars().take_while(|c| c.is_alphanumeric() || "_-.".contains(*c)).collect();
    end.starts_with(|c: char| c.is_alphabetic() || c == '_').then_some((end, bare.len() == word.len()))
}

fn program(word: &str) -> String {
    word.rsplit(['/', '\\']).next().unwrap_or(word).to_ascii_lowercase().trim_end_matches(".exe").to_string()
}

/// What a command line does (one bit per word of `RANK`, and `UNREAD`), read from the program of each of its parts and the words
/// that make it act (`git push`, `gh pr merge`, `npm install`). Every word it holds is added to `places`.
fn read(command: &str, syntax: Syntax, depth: u8, places: &mut Vec<String>) -> u8 {
    if depth > DEPTH {
        return UNREAD;
    }
    let Parts { parts, nested, unread } = parts(command, syntax);
    let mut does = if unread { UNREAD } else { 0 };
    for inner in nested {
        does |= read(&inner, syntax, depth + 1, places);
    }
    for all in parts {
        // A redirect names a place, never the program: `> a.txt git push`.
        let mut words = vec![];
        let mut target = false;
        for word in &all {
            if word.starts_with(['<', '>']) {
                target = word.chars().all(|c| matches!(c, '<' | '>'));
            } else if !std::mem::take(&mut target) {
                words.push(word.as_str());
            }
        }
        let low: Vec<String> = words.iter().map(|w| w.to_ascii_lowercase()).collect();
        // The command `find` runs on each file.
        if let Some(at) = low.iter().position(|w| matches!(w.as_str(), "-exec" | "-execdir" | "-ok" | "-okdir")) {
            does |= read(&words[at + 1..].join(" "), syntax, depth + 1, places);
        }
        // Wrappers, `VAR=x`, flags and the numbers of `timeout 5` or `nice -n 5` lead to the program that runs.
        let at =
            low.iter().position(|w| !(w.contains('=') || w.starts_with('-') || LEADS.contains(&w.as_str()) || w.parse::<f64>().is_ok()));
        if let Some(at) = at {
            let program = program(&low[at]);
            if SHELLS.contains(&program.as_str()) {
                does |= read_shell(&program, &words[at + 1..], syntax, depth, places);
            } else {
                does |= effect(&program, low[at + 1..].iter().map(String::as_str).collect());
            }
        }
        places.extend(all);
    }
    does
}

/// What the script handed to a shell does: `bash -lc "<script>"`, `cmd /c <line>`, `powershell -ExecutionPolicy Bypass -Command
/// <script>`, `eval <line>`.
fn read_shell(program: &str, rest: &[&str], syntax: Syntax, depth: u8, places: &mut Vec<String>) -> u8 {
    let native = matches!(program, "pwsh" | "powershell");
    let low: Vec<String> = rest.iter().map(|w| w.to_ascii_lowercase()).collect();
    let short = |word: &str, long: &str| word.len() > 1 && long.starts_with(word);
    if native && low.iter().any(|w| w == "-ec" || short(w, "-encodedcommand")) {
        return UNREAD;
    }
    let flag = low.iter().position(|w| match program {
        "cmd" => matches!(w.as_str(), "/c" | "/k"),
        _ if native => short(w, "-command"),
        _ => w.starts_with('-') && !w.starts_with("--") && w.ends_with('c'),
    });
    let from = flag.map_or_else(|| low.iter().take_while(|w| w.starts_with('-')).count(), |at| at + 1);
    let syntax = match program {
        "bash" | "sh" | "zsh" => Syntax::Posix,
        "pwsh" | "powershell" | "cmd" => Syntax::PowerShell,
        _ => syntax,
    };
    read(&rest[from..].join(" "), syntax, depth + 1, places)
}

/// What one program does with the words after it.
fn effect(program: &str, mut rest: Vec<&str>) -> u8 {
    if program == "git" {
        // git's own options come before its command: `-C <folder>` and `-c <key=value>` take a word each.
        while let Some(first) = rest.first() {
            let skip = if matches!(*first, "-c" | "--git-dir" | "--work-tree") { 2 } else { usize::from(first.starts_with('-')) };
            if skip == 0 {
                break;
            }
            rest.drain(..skip.min(rest.len()));
        }
    }
    let sub = rest.first().copied().unwrap_or_default();
    let then = rest.get(1).copied().unwrap_or_default();
    let has = |flag: &str| rest.contains(&flag);
    let dry = has("-n") || has("--dry-run");
    match (program, sub) {
        ("rm" | "rmdir" | "del" | "erase" | "rd" | "unlink" | "shred" | "remove-item" | "ri", _) => DELETE,
        ("find", _) if has("-delete") => DELETE,
        ("git", "clean") if !dry => DELETE,
        ("git", "rm") if !dry && !has("--cached") => DELETE,
        ("git", "reset") if has("--hard") => HISTORY,
        ("git", "push") if dry => 0,
        ("git", "push") if rest.iter().any(|w| *w == "-f" || w.starts_with("--force")) => HISTORY | PUBLISH,
        ("git", "rebase" | "filter-branch" | "filter-repo") => HISTORY,
        ("git", "push") | ("npm" | "pnpm" | "yarn" | "cargo", "publish") => PUBLISH,
        ("gh", "pr" | "issue" | "release" | "repo")
            if matches!(
                then,
                "create"
                    | "merge"
                    | "edit"
                    | "close"
                    | "comment"
                    | "ready"
                    | "reopen"
                    | "delete"
                    | "upload"
                    | "review"
                    | "fork"
                    | "archive"
                    | "rename"
            ) =>
        {
            PUBLISH
        }
        ("npm" | "pnpm" | "yarn" | "bun", "install" | "i" | "add" | "ci")
        | (
            "pip" | "pip3" | "cargo" | "go" | "gem" | "winget" | "choco" | "scoop" | "apt" | "apt-get" | "brew",
            "install" | "upgrade" | "add",
        ) => INSTALL,
        ("curl" | "wget" | "invoke-webrequest" | "iwr" | "invoke-restmethod" | "irm" | "start-bitstransfer", _)
        | ("ssh" | "scp" | "sftp" | "rsync", _)
        | ("git", "clone" | "fetch" | "pull")
        | ("gh", "api" | "run") => NETWORK,
        _ => 0,
    }
}

/// What a command tool's request does, and every word of it.
fn reading(tool: &str, input: &Value) -> (u8, Vec<String>) {
    let line = command_line(input);
    let mut places = vec![];
    // Codex names its tool the same for either shell.
    let syntaxes: &[Syntax] = match tool {
        "Bash" => &[Syntax::Posix],
        "PowerShell" => &[Syntax::PowerShell],
        _ => &[Syntax::Posix, Syntax::PowerShell],
    };
    let does = syntaxes.iter().fold(0, |does, syntax| does | read(&line, *syntax, 0, &mut places));
    (does, places)
}

/// The most serious thing a command does, as one of Faber's own words; "" when none fits. The answer is always one of the fixed
/// words, so nothing of the command itself is ever kept.
fn classify(tool: &str, input: &Value) -> &'static str {
    let does = reading(tool, input).0;
    RANK.iter().enumerate().find(|(bit, _)| does & 1 << bit != 0).map_or("", |(_, word)| word)
}

/// Whether a command deletes, rewrites history, publishes, goes online or holds a part nobody read, and the places it names.
pub(super) fn reach(tool: &str, input: &Value) -> (bool, Vec<String>) {
    let (does, places) = reading(tool, input);
    (does & (DELETE | HISTORY | PUBLISH | NETWORK | UNREAD) != 0, places)
}

#[cfg(test)]
fn does(command: &str) -> &'static str {
    classify("Bash", &serde_json::json!({ "command": command }))
}

#[cfg(test)]
#[test]
fn publication_is_detected_independently_of_other_effects() {
    for command in ["git -C copy push", "git push --force-with-lease", "rm a; gh pr create --draft", "npm publish"] {
        assert!(publication("Bash", &serde_json::json!({ "command": command })), "{command}");
    }
    for command in ["git push --dry-run", "gh pr view 2", "echo git push"] {
        assert!(!publication("Bash", &serde_json::json!({ "command": command })), "{command}");
    }
    assert!(publication("command", &serde_json::json!({ "command": ["gh", "release", "create", "v1"] })));
}

fn command_line(input: &Value) -> String {
    match &input["command"] {
        Value::Array(words) => words.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "),
        _ => ["command", "cmd"].iter().find_map(|key| input[*key].as_str()).unwrap_or_default().into(),
    }
}

pub(super) fn publication(tool: &str, input: &Value) -> bool {
    if !matches!(tool, "Bash" | "PowerShell" | "command") {
        return false;
    }
    let does = reading(tool, input).0;
    // What could not be read counts when its words may publish.
    does & PUBLISH != 0 || does & UNREAD != 0 && ["push", "publish", "gh "].iter().any(|word| command_line(input).contains(word))
}

/// What may be kept of a denied request: its kind, a short label and, for a command, what it would have done; never the request
/// itself. A command line, a body or a URL query can carry a token or an Authorization header, so none of them is stored. A file
/// is named by its path and a page by its host (no scheme, user, port, path or query); everything else has no label.
pub(super) fn describe(tool: &str, input: &Value) -> (&'static str, String, &'static str) {
    let text = |keys: &[&str]| keys.iter().find_map(|k| input[*k].as_str()).unwrap_or_default();
    match tool {
        "Bash" | "PowerShell" | "command" => ("command", String::new(), classify(tool, input)),
        "Write" | "Edit" | "MultiEdit" | "NotebookEdit" | "Read" | "fileChange" => {
            ("file", cut(text(&["file_path", "path", "notebook_path"]), MAX_LABEL), "")
        }
        "WebFetch" => {
            let url = text(&["url"]);
            let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
            let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
            let host = authority.rsplit_once('@').map_or(authority, |(_, host)| host);
            ("page", cut(host.split(':').next().unwrap_or_default(), MAX_LABEL), "")
        }
        _ => ("other", String::new(), ""),
    }
}

impl Engine {
    /// The person read the held-back requests of a reply. They stay on it as a record, and leave the "needs you" list until
    /// another request is held back.
    pub fn parked_seen(&self, id: &str, turn_id: &str) -> Result<(), String> {
        self.with(|c| {
            let m = c
                .load(id)
                .and_then(|conv| conv.messages.find_mut(|m| m.id == turn_id))
                .filter(|m| m.parked.as_ref().is_some_and(|p| !p.is_empty()) || m.parked_more.unwrap_or(0) > 0)
                .ok_or("error.permission.stale")?;
            m.parked_seen = Some(true);
            c.save(id);
            c.emit_message(id, turn_id);
            c.refresh_running();
            Ok(())
        })
    }
}

impl Core {
    /// Keeps one denied request on the running turn, as metadata. A request on a credential folder was refused for good (the deny
    /// rules, and the engine's own check on every request): it is no question for the person, so it is dropped, not parked.
    pub(super) fn park(&mut self, conv: &str, tool_use_id: String, tool: String, input: Value) {
        let cwd = self.convs.get(conv).and_then(|c| self.cwd_of(c).ok());
        let credentials =
            crate::permissions::touches_credentials(&input, cwd.as_deref().and_then(Path::to_str), &|name| std::env::var(name).ok());
        if credentials {
            return;
        }
        let (kind, label, does) = describe(&tool, &input);
        let item = Parked { tool_use_id, tool: cut(&tool, 64), kind: kind.into(), label, does: does.into(), at: now() };
        if let Some(m) = self.turn(conv) {
            let list = m.parked.get_or_insert_default();
            if list.iter().any(|p| p.tool_use_id == item.tool_use_id) {
                return;
            }
            // A new one needs the person again, even after they said they read the earlier ones.
            m.parked_seen = None;
            let size = |p: &Parked| p.tool_use_id.len() + p.tool.len() + p.kind.len() + p.label.len() + p.does.len();
            if list.len() >= MAX_PARKED || list.iter().map(size).sum::<usize>() + size(&item) > MAX_PARKED_BYTES {
                *m.parked_more.get_or_insert(0) += 1;
            } else {
                list.push(item);
            }
            // The conversation needs the person now, not only once the turn ends.
            self.refresh_running();
            let _ = self.flush_transcript(conv);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::SessionCommand;
    use serde_json::json;

    fn engine(dir: &crate::workspace::TestRoot) -> Engine {
        let opts = EngineOptions {
            data_dir: dir.path().into(),
            #[cfg(windows)]
            chat_dir: dir.work().into(),
            clis: BTreeMap::new(),
            spawn: Arc::new(|_, _, _| Err(std::io::Error::other("no process in this test"))),
            windows: false,
            claude_env_billed: false,
            max_warm: 1,
            idle: Duration::from_secs(60),
            runtime: tokio::runtime::Handle::current(),
            ask: None,
        };
        Engine::new(opts, Arc::new(|_| {})).unwrap()
    }

    /// A chat with one streaming reply on a live full-access session that counts every answer it is given.
    fn seed(engine: &Engine) -> (String, Arc<Mutex<usize>>) {
        let commands = Arc::new(Mutex::new(0));
        let counted = commands.clone();
        let session = Session::from_fn(move |cmd: SessionCommand| {
            if matches!(cmd, SessionCommand::Answer { .. }) {
                *counted.lock().unwrap() += 1;
            }
        });
        let id = engine.with(|c| {
            let id = c.blank(Area::Chat, None);
            let conv = c.convs.get_mut(&id).unwrap();
            conv.messages.push(Message::new("question".into(), Role::User, "question".into(), 1));
            let mut reply = Message::new("reply".into(), Role::Assistant, String::new(), 2);
            reply.vendor = Some(Vendor::Claude);
            reply.status = Some(Status::Streaming);
            conv.messages.push(reply);
            c.live.insert(
                id.clone(),
                Live {
                    protected: vec![],
                    tool_kit: Default::default(),
                    digests_pending: false,
                    start_card: None,
                    kit_identity: None,
                    kit_resource_digest: None,
                    guide: Default::default(),
                    kit_pending: false,
                    prepared: false,
                    kit_resources: None,
                    kit_index_note: None,
                    kit_index_in_input: false,
                    project_stacks: Vec::new(),
                    kit_disabled_servers: Vec::new(),
                    computer: false,
                    computer_due: false,
                    own_identity: None,
                    group_files: None,
                    group_context: None,
                    cwd: PathBuf::new(),
                    visual_root: None,
                    vendor: Vendor::Claude,
                    model: None,
                    running: None,
                    capabilities: Default::default(),
                    ended: None,
                    overload_retries: 0,
                    overload_wait: None,
                    effort: "medium".into(),
                    sid: 1,
                    session,
                    turn: Some("reply".into()),
                    parent_reported: None,
                    break_pending: false,
                    answer_started: false,
                    trailer: Default::default(),
                    settled: false,
                    open_tools: Vec::new(),
                    used: 0,
                    cli: Cli { command: "claude".into(), prefix: vec![] },
                    resumed: false,
                    permissions: Permissions::FullAccess,
                    tuning: Default::default(),
                    research: None,
                    retiring: false,
                    codex_goal_held: false,
                    idle_period: None,
                    runs: Permissions::FullAccess,
                    by_hand: true,
                    approved: false,
                    started: 0.0,
                    served: false,
                    unsaved_session: None,
                    steering: vec![],
                    given: vec![],
                    held: None,
                },
            );
            c.refresh_running();
            id
        });
        (id, commands)
    }

    fn done() -> EngineEvent {
        EngineEvent::Done {
            ok: true,
            reason: String::new(),
            cost_total_usd: None,
            input_tokens: 0,
            output_tokens: 0,
            cache_read_tokens: 0,
            cache_write_tokens: 0,
            cache_write_1h_tokens: 0,
            incomplete: false,
        }
    }

    fn parked(id: &str, tool: &str, input: serde_json::Value) -> EngineEvent {
        EngineEvent::Parked { tool_use_id: id.into(), tool: tool.into(), input }
    }

    #[tokio::test]
    async fn a_denied_request_is_parked_survives_the_end_of_the_turn_and_needs_the_person() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, commands) = seed(&engine);
        let note = json!({ "file_path": "/work/note.txt", "content": "hi" });
        engine.with(|c| {
            c.handle(&id, 1, parked("toolu_1", "Write", note.clone()));
            c.handle(&id, 1, parked("toolu_1", "Write", note.clone()));
            c.handle(&id, 1, parked("toolu_2", "Bash", json!({ "command": "git push" })));
            c.handle(&id, 1, done());
        });
        let reply = engine.open(&id).unwrap().messages.pop().unwrap();
        let tools: Vec<_> = reply.parked.as_ref().unwrap().iter().map(|p| (p.tool_use_id.as_str(), p.tool.as_str())).collect();
        assert_eq!(tools, [("toolu_1", "Write"), ("toolu_2", "Bash")], "kept in order, once each");
        assert_eq!(reply.status, Some(Status::Done));
        let items = engine.state().running.items;
        assert_eq!(items.len(), 1, "the finished turn stays listed");
        assert_eq!(items[0].state, RunState::NeedsYou);
        assert_eq!(items[0].parked.len(), 2);
        assert!(items[0].permissions.is_empty(), "there is no card to answer: the CLI already denied it");
        assert_eq!(*commands.lock().unwrap(), 0, "no answer went to the CLI: a parked request is never allowed");
    }

    #[tokio::test]
    async fn got_it_takes_the_conversation_off_the_needs_you_list_until_another_request_is_held_back() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, _) = seed(&engine);
        assert_eq!(engine.parked_seen(&id, "reply").unwrap_err(), "error.permission.stale", "nothing held back yet");
        engine.with(|c| c.handle(&id, 1, parked("toolu_1", "Bash", json!({ "command": "rm -rf ./build" }))));
        assert_eq!(engine.state().running.items[0].state, RunState::NeedsYou);
        assert!(engine.parked_seen(&id, "another-reply").is_err());
        engine.parked_seen(&id, "reply").unwrap();
        let item = &engine.state().running.items[0];
        assert_eq!((item.state, item.parked.len()), (RunState::Working, 0), "still at work, no longer needs the person");
        let reply = engine.open(&id).unwrap().messages.pop().unwrap();
        assert_eq!((reply.parked.as_ref().unwrap().len(), reply.parked_seen), (1, Some(true)), "the note stays on the reply");
        engine.with(|c| c.handle(&id, 1, done()));
        assert!(engine.state().running.items.is_empty(), "a finished turn whose notes were read leaves the list");
        let (id, _) = seed(&engine);
        engine.with(|c| c.handle(&id, 1, parked("toolu_1", "Bash", json!({ "command": "x" }))));
        engine.parked_seen(&id, "reply").unwrap();
        engine.with(|c| c.handle(&id, 1, parked("toolu_2", "Bash", json!({ "command": "y" }))));
        assert_eq!(engine.state().running.items[0].parked.len(), 2, "a new one needs the person again, with the earlier ones");
    }

    #[tokio::test]
    async fn got_it_never_hides_a_question_still_waiting_and_works_on_a_count_alone() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, _) = seed(&engine);
        engine.with(|c| {
            c.handle(&id, 1, parked("toolu_1", "Bash", json!({ "command": "x" })));
            c.turn(&id).unwrap().permissions =
                Some(vec![Permission { request_id: "r1".into(), tool: "Bash".into(), input: json!({}), asked_at: None, epoch: None }]);
        });
        engine.parked_seen(&id, "reply").unwrap();
        engine.with(|c| c.refresh_running());
        let item = &engine.state().running.items[0];
        assert_eq!((item.state, item.parked.len(), item.permissions.len()), (RunState::NeedsYou, 0, 1), "the question still waits");
        let (id, _) = seed(&engine);
        engine.with(|c| {
            c.turn(&id).unwrap().parked_more = Some(3);
            c.refresh_running();
        });
        engine.parked_seen(&id, "reply").unwrap();
        let item = engine.state().running.items.into_iter().find(|i| i.conversation_id == id).unwrap();
        assert_eq!((item.state, item.parked_more), (RunState::Working, 0));
    }

    #[test]
    fn a_command_is_told_by_what_it_would_have_done_and_the_most_serious_part_wins() {
        for (command, word) in [
            ("mkdir -p /tmp/x && cd /tmp/x && rm -rf ./* && gh api repos/o/r/actions/runs/1/artifacts", "delete"),
            ("Remove-Item -Recurse -Force C:\\work\\out", "delete"),
            ("git clean -fdx", "delete"),
            ("git reset --hard origin/main", "history"),
            ("git push --force-with-lease origin HEAD", "history"),
            ("cd repo; git push origin HEAD:refs/heads/queue/x", "publish"),
            ("gh pr merge 12 --squash", "publish"),
            ("FOO=1 npm install left-pad", "install"),
            ("sudo apt-get install jq", "install"),
            ("curl -H 'Authorization: Bearer sk-SECRET' https://api.example.com | jq .", "network"),
            ("bash -lc \"git fetch origin\"", "network"),
            ("cat notes.txt | grep rm", ""),
            ("git commit -m \"tidy; rm old files\"", ""),
            ("cat > notes.md <<'EOF'\nrm -rf everything\ncurl https://example.com\nEOF", ""),
            ("cat > notes.md <<'EOF'\ncurl https://example.com\nEOF\nrm -rf src", "delete"),
            ("cat <<< word\ngit push", "publish"),
            ("echo $((1<<2))\nrm a", "delete"),
            ("# Let's clean the build: rm -rf old\nls", ""),
            ("# Let's clean the build\nrm -rf src", "delete"),
            ("find . -name '*.log' -exec rm {} \\;", "delete"),
            ("echo \"$(rm -rf src)\"", "delete"),
            ("echo '$(rm -rf src)'", ""),
            ("echo \"$(cat \"a b\"; rm c)\"", "delete"),
            ("echo \"`rm -rf src`\"", "delete"),
            ("V=\"$(sed 's/.*(//' f)\" && git push", "publish"),
            ("echo \"$(grep -c '(' a.c)\"; git push origin main", "publish"),
            ("git commit -m \"$(cat <<'EOF'\nEscape ( in names, don't git push\nEOF\n)\" && git push", "publish"),
            ("git commit -m \"$(cat <<'EOF'\nEscape ( in names\ngit push\nEOF\n)\"", ""),
            ("echo \"$(echo ')'; rm -rf src)\"", "delete"),
            ("echo \"$( (cd a; ls) | wc -l)\"; rm b", "delete"),
            ("n=${#files[@]}; git push origin main", "publish"),
            ("if [ ${#d} -gt 0 ]; then rm -rf \"$d\"; fi", "delete"),
            ("echo ${a}#b; git push", "publish"),
            ("echo ${a// #/_}; git push", "publish"),
            ("echo ${a:-${b} #}; git push", "publish"),
            ("echo ${a:-\\} #}; git push", "publish"),
            ("${SUDO} rm -rf x", "delete"),
            ("${DRY:-} git push", "publish"),
            ("git commit -m 'it'\\''s done' && git push", "publish"),
            ("git commit -m \"say \\\"hi; git push\\\"\"", ""),
            ("echo $'it\\'s'; rm a", "delete"),
            ("git \\\n  push origin main", "publish"),
            ("npm ci && curl -T notes.txt https://example.com", "install"),
            ("powershell -ExecutionPolicy Bypass -Command \"Remove-Item -Recurse src\"", "delete"),
            ("bash -o pipefail -ec 'rm -rf src'", "delete"),
            ("eval \"rm -rf src\"", "delete"),
            ("bash <<'EOF'\nrm -rf src\nEOF", "delete"),
            ("cat > a.md <<EOF\nrun $(rm b)\nEOF", "delete"),
            ("cat <<'END MARK'\ngit push\nEND MARK\nrm a", "delete"),
            ("cat <<A <<B\ngit push\nA\ngit push\nB\nls", ""),
            ("> out.txt git push", "publish"),
            ("npm test 2>/dev/null", ""),
            ("git -C repo reset --hard && curl https://example.com", "history"),
            ("git -c user.name=x push -f", "history"),
            ("timeout 5 rm -rf out", "delete"),
            ("find . -name '*.tmp' -delete", "delete"),
            ("ls | xargs rm", "delete"),
            ("cmd /c del out.txt", "delete"),
            ("git rm --cached secret.txt", ""),
            ("git clean -n", ""),
            ("git push --dry-run", ""),
            ("gh pr view 12", ""),
            ("gh pr checks 12 && gh issue list", ""),
            ("brew list", ""),
            ("winget search node", ""),
            ("gh release create v1", "publish"),
            ("echo git push", ""),
            ("cargo test", ""),
            ("", ""),
        ] {
            assert_eq!(does(command), word, "{command}");
        }
        for (command, word) in [
            ("git commit -m @'\nit's done; rm nothing\n'@; git push", "publish"),
            ("git commit -m @\"\nsee $(ri a)\n\"@", "delete"),
            ("ls \"C:\\dir\\\"; Remove-Item a", "delete"),
            ("Write-Output \"say `\"hi; git push`\"\"", ""),
            ("Get-Content a.txt | Select-String 'rm b'", ""),
            ("echo 'a\u{2019}; git push #'", "publish"),
            ("echo \u{201c}a; git push\u{201d}", ""),
        ] {
            assert_eq!(classify("PowerShell", &json!({ "command": command })), word, "{command}");
        }
        let nested = "bash -exec ".repeat(200);
        let deep = "\"$(".repeat(20_000);
        assert!(
            !publication("Bash", &json!({ "command": "echo \"open" })) && publication("Bash", &json!({ "command": "echo \"a; git push" }))
        );
        for (command, asks) in [
            ("npm ci && curl -T notes.txt https://example.com", true),
            ("pwsh -NoProfile -EncodedCommand cgBtACAAYQA=", true),
            (nested.as_str(), true),
            (deep.as_str(), true),
            ("cat 'a", true),
            ("npm ci && npm test", false),
        ] {
            assert_eq!(reach("Bash", &json!({ "command": command })).0, asks, "{command}");
        }
        for command in ["cp a \"$(pwd)/../other/x\"", "echo x>../other/a.txt", "bash -c 'cat ../other/a'", "echo x 2>../other/a.txt"] {
            let places = reach("Bash", &json!({ "command": command })).1;
            assert!(places.iter().any(|place| crate::permissions::leaves_folder("C:/work", place)), "{command}: {places:?}");
        }
        let (kind, label, word) = describe("command", &json!({ "command": ["bash", "-lc", "rm -rf out"] }));
        assert_eq!((kind, label.as_str(), word), ("command", "", "delete"), "Codex gives the words as a list");
    }

    #[tokio::test]
    async fn the_next_message_takes_the_conversation_off_the_needs_you_list_but_keeps_the_note() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, _) = seed(&engine);
        engine.with(|c| {
            c.handle(&id, 1, parked("toolu_1", "Write", json!({ "file_path": "/work/a" })));
            c.handle(&id, 1, done());
            c.convs.get_mut(&id).unwrap().messages.push(Message::new("later".into(), Role::User, "go ahead".into(), 9));
            c.refresh_running();
        });
        assert!(engine.state().running.items.is_empty());
        assert_eq!(engine.open(&id).unwrap().messages[1].parked.as_ref().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_denied_request_on_a_credential_folder_is_never_parked() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, commands) = seed(&engine);
        engine.with(|c| {
            for (n, input) in [
                json!({ "file_path": "~/.claude/.credentials.json" }),
                json!({ "file_path": "~/.ssh/id_ed25519", "content": "x" }),
                json!({ "command": "cat ~/.codex/auth.json" }),
            ]
            .into_iter()
            .enumerate()
            {
                c.handle(&id, 1, parked(&format!("toolu_{n}"), "Read", input));
            }
            c.handle(&id, 1, done());
        });
        let reply = engine.open(&id).unwrap().messages.pop().unwrap();
        assert!(reply.parked.is_none(), "{:?}", reply.parked);
        assert!(engine.state().running.items.is_empty(), "no needs-you note for what is refused for good");
        assert_eq!(*commands.lock().unwrap(), 0);
    }

    #[tokio::test]
    async fn the_cache_lifetime_counts_from_the_start_of_the_request_not_from_the_result() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let until_of = |secs: u64, started_ms: Option<u64>| {
            let (id, _) = seed(&engine);
            engine.with(|c| {
                c.handle(&id, 1, EngineEvent::CacheWarm { secs, started_ms });
                c.handle(&id, 1, done());
            });
            engine.open(&id).unwrap().messages.pop().unwrap().cache_warm_until
        };
        let at = now();
        // A request that began a moment ago keeps its whole lifetime, less the small margin for the first word.
        let fresh = until_of(3600, Some(at)).unwrap();
        assert!(fresh >= at + 3_600_000 - WARM_MARGIN_MS && fresh <= at + 3_600_000, "{fresh}");
        // A six-minute answer on a five-minute cache is already cold when its result arrives: nothing left to show.
        let slow = until_of(300, Some(at - 360_000)).unwrap();
        assert!(slow < at, "{slow} vs {at}");
        // Without the start of the request the expiry is unknown, so no label is stored at all.
        assert_eq!(until_of(3600, None), None);
        let (other, _) = seed(&engine);
        engine.with(|c| c.handle(&other, 1, done()));
        assert_eq!(engine.open(&other).unwrap().messages.pop().unwrap().cache_warm_until, None);
    }

    #[tokio::test]
    async fn a_parked_request_keeps_safe_metadata_never_the_command_or_any_input() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, _) = seed(&engine);
        engine.with(|c| {
            c.handle(
                &id,
                1,
                parked("t1", "Bash", json!({ "command": "curl -H 'Authorization: Bearer sk-SECRET-1' https://api.example.com" })),
            );
            c.handle(&id, 1, parked("t2", "Write", json!({ "file_path": "/work/notes.txt", "content": "token=sk-SECRET-2" })));
            c.handle(&id, 1, parked("t3", "WebFetch", json!({ "url": "https://user:sk-SECRET-3@example.com:8443/a/b?key=sk-SECRET-4#x" })));
            c.handle(&id, 1, parked("t4", "mcp__x__send", json!({ "body": "sk-SECRET-5" })));
            c.handle(&id, 1, done());
            // A safe timestamp may contain the same digits as a denied URL's port.
            c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().parked.as_mut().unwrap()[0].at = 8443;
        });
        let reply = engine.open(&id).unwrap().messages.pop().unwrap();
        let kept: Vec<_> = reply.parked.as_ref().unwrap().iter().map(|p| (p.tool.as_str(), p.kind.as_str(), p.label.as_str())).collect();
        assert_eq!(
            kept,
            [
                ("Bash", "command", ""),
                ("Write", "file", "/work/notes.txt"),
                ("WebFetch", "page", "example.com"),
                ("mcp__x__send", "other", "")
            ]
        );
        assert!(reply.parked.as_ref().unwrap().iter().all(|p| p.at > 0));
        let does: Vec<_> = reply.parked.as_ref().unwrap().iter().map(|p| p.does.as_str()).collect();
        assert_eq!(does, ["network", "", "", ""], "only Faber's own word for what the command would have done");
        // Neither the saved conversation, nor the reply sent to the screen, nor the running list holds any of it.
        let saved = std::fs::read_to_string(dir.path().join("conversations").join(format!("{id}.json"))).unwrap_or_default();
        let wire =
            [serde_json::to_string(&reply).unwrap(), serde_json::to_string(&engine.state().running.items).unwrap(), saved].join("\n");
        for secret in ["sk-SECRET", "Bearer", "Authorization", "curl", "example.com:8443", "key="] {
            assert!(!wire.contains(secret), "{secret} leaked: {wire}");
        }
        assert!(wire.contains("8443"), "the regression fixture includes a legitimate timestamp, not a URL port");
    }

    #[tokio::test]
    async fn a_flood_of_denials_is_capped_in_count_and_size_and_the_rest_is_counted() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, _) = seed(&engine);
        let long = format!("/work/{}", "d".repeat(500));
        engine.with(|c| {
            for n in 0..100 {
                c.handle(&id, 1, parked(&format!("t{n}"), "Write", json!({ "file_path": long })));
            }
            c.handle(&id, 1, done());
        });
        let reply = engine.open(&id).unwrap().messages.pop().unwrap();
        let kept = reply.parked.as_ref().unwrap();
        assert!(kept.len() <= MAX_PARKED, "{}", kept.len());
        assert_eq!(kept.len() as u32 + reply.parked_more.unwrap(), 100, "nothing is lost from the count");
        assert!(serde_json::to_string(kept).unwrap().len() <= 2 * MAX_PARKED_BYTES);
        let item = &engine.state().running.items[0];
        assert_eq!((item.parked.len(), item.parked_more), (kept.len(), reply.parked_more.unwrap()));
        assert_eq!(item.state, RunState::NeedsYou);
        // Twenty short ones are all kept: the size cap is what stopped the long ones.
        let (small, _) = seed(&engine);
        engine.with(|c| {
            for n in 0..25 {
                c.handle(&small, 1, parked(&format!("s{n}"), "Bash", json!({ "command": "x" })));
            }
            c.handle(&small, 1, done());
        });
        let reply = engine.open(&small).unwrap().messages.pop().unwrap();
        assert_eq!((reply.parked.unwrap().len(), reply.parked_more), (MAX_PARKED, Some(5)));
    }

    #[tokio::test]
    async fn a_cli_that_refuses_a_flag_loses_the_newer_flags_at_once() {
        let dir = crate::workspace::TestRoot::new();
        let engine = engine(&dir);
        let (id, _) = seed(&engine);
        let known =
            crate::claude::ClaudeFlags { autocompact: true, permission_prompts: true, auto_mode: true, plugin_dir: false, agents: false };
        engine.with(|c| c.claude_flags = known);
        engine.with(|c| {
            c.handle(&id, 1, EngineEvent::Error { message: "Claude Code stopped (exit 1). error: something else".into(), fatal: true })
        });
        assert_eq!(engine.with(|c| c.claude_flags), known, "any other failure keeps them");
        let (id, _) = seed(&engine);
        engine.with(|c| {
            c.handle(
                &id,
                1,
                EngineEvent::Error {
                    message: "Claude Code stopped (exit 1). error: unknown option '--permission-prompts'".into(),
                    fatal: true,
                },
            )
        });
        assert_eq!(engine.with(|c| c.claude_flags), Default::default());
    }
}
