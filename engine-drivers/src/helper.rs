//! Faber's "call a helper" tool (R161): a project's agent hands one piece of work or a review to a selected vendor, which
//! runs it in a short-lived session of its own in the same folder and with the same permission mode. Both CLIs call the tool
//! in their own way (Claude Code through an MCP server the host answers over stdio, Codex as a dynamic tool), and both get
//! the helper's final report back as the tool's result.

use crate::model::Vendor;
use crate::route::Profile;
use serde_json::{Value, json};

/// The name both drivers give the call, whatever the CLI calls it, so the screen and the engine know one name.
pub const TOOL: &str = "Helper";
/// The tool as Codex knows it, and as Faber's MCP server lists it to Claude Code.
pub const NAME: &str = "helper";
/// The tool as Claude Code names it: `mcp__<server>__<tool>`.
pub const CLAUDE_NAME: &str = "mcp__faber__helper";
/// Faber's own MCP server for Claude Code: an `sdk` server lives in the host, which answers it over stdio.
pub const CLAUDE_MCP_CONFIG: &str = r#"{"mcpServers":{"faber":{"type":"sdk","name":"faber"}}}"#;
/// Helpers one conversation may run at once; each is a CLI process.
pub const MAX_PER_CONVERSATION: usize = 3;

/// Whether a session offers the tool, or is a helper itself.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Helper {
    #[default]
    Off,
    /// A project's own agent: it may call a helper.
    Offers,
    /// A helper: it leaves no history in the CLI and cannot call a helper of its own.
    Is,
    /// An independent reviewer: helper restrictions without a team channel.
    Reviewer,
    /// A quick question on the side (R250): it may only read, search and list the working folder, and leaves no history.
    Aside,
}

/// A fatal error closes a helper before its separate writer event reaches the caller.
pub(crate) fn writer_exit_detail(helper: Helper, confirmed: bool) -> &'static str {
    match (helper, confirmed) {
        (Helper::Is, true) => "The helper's writer exit was confirmed. The CLI stop cause is unknown. ",
        (Helper::Is, false) => "The helper's writer exit is unconfirmed. ",
        _ => "",
    }
}

const DESCRIPTION: &str = "Hands a piece of work to another AI session, which starts knowing only its brief. It pays for many files, logs or searches you need only the answer from (read), a separate change (build), advice at a hard point (advise) and a review by someone who did not write it (review). Small or closely connected work is faster and safer done yourself. Give title, brief, job, kind, difficulty and scope: Faber picks the model from them. The brief must stand alone: goal, files and what done looks like. Helpers share this folder, so start a dependent piece after its prerequisite reports. Optionally pass skills for the piece, including any enabled tool server it needs. Reports are short; longer reports are saved in a file. helper({to, answer}) answers and waits; {to, tell} instructs immediately; {to, wait:true} waits for a question or report.";

fn schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "to": { "type": "string" },
            "answer": { "type": "string", "maxLength": 1000 },
            "tell": { "type": "string", "maxLength": 1000 },
            "wait": { "type": "boolean" },
            "title": { "type": "string", "description": "A few words naming the piece of work, shown to the person." },
            "brief": { "type": "string", "description": "Everything the helper needs to do the work on its own." },
            "skills": { "type": "array", "items": { "type": "string" }, "maxItems": 8, "description": "Optional catalog skill or enabled server ids from your allowed scope for this piece." },
            "job": { "type": "string", "enum": ["read", "build", "review", "advise"], "description": "Read, change, review, or read-only advice; default review." },
            "difficulty": { "type": "string", "enum": ["easy", "medium", "hard"], "description": "easy: sort, extract, summarise, find a file, read a log, rename; medium: everyday document, scoped code, routine investigation; hard: cross-file feature, unknown bug, migration, costly subtle mistake. Default medium." },
            "scope": { "type": "string", "enum": ["tight", "open"], "default": "tight", "description": "tight: named bug/file/function, spec, one deliverable; open: explore and decide, many files/sources, migration, major refactor, architecture, deep research, long unattended run." },
            "kind": { "type": "string", "enum": ["chat", "writing", "code", "math", "research", "image", "other"], "description": "chat: talk/facts; writing: texts, documents, slides, spreadsheets, translation, plans; code: programs, debugging, review; math: calculations/proofs; research: analysis, comparisons, explanations, advice; image: make/edit pictures; other. Default code." }
        },
        "additionalProperties": false
    })
}

/// The AIs a model on this PC may ask for by name, when the person did.
const NAMED: [(&str, Vendor, &str); 6] = [
    ("haiku", Vendor::Claude, "-haiku-"),
    ("sonnet", Vendor::Claude, "-sonnet-"),
    ("opus", Vendor::Claude, "-opus-"),
    ("fable", Vendor::Claude, "-fable-"),
    ("codex", Vendor::Codex, ""),
    ("antigravity", Vendor::Gemini, ""),
];

/// What else people call them.
const ALSO_NAMED: [(&str, Vendor, &str); 5] = [
    ("claude", Vendor::Claude, ""),
    ("chatgpt", Vendor::Codex, ""),
    ("gpt", Vendor::Codex, ""),
    ("openai", Vendor::Codex, ""),
    ("gemini", Vendor::Gemini, ""),
];

/// Whether `text` has `name` as a word of its own, with or without a version joined to it. A file, a folder, an address or a
/// name in code that has it (`CLAUDE.md`, `src/openai/`, `OPENAI_API_KEY`) names no AI; `haiku/sonnet` names two.
fn says(text: &str, name: &str) -> bool {
    let is = |word: &str, name: &str| word.trim_end_matches(|c: char| c.is_ascii_digit()).eq_ignore_ascii_case(name);
    let words = |piece: &str| piece.split(|c: char| !c.is_alphanumeric() && c != '_').map(str::to_string).collect::<Vec<_>>();
    let known = |part: &str| words(part).iter().any(|word| NAMED.into_iter().chain(ALSO_NAMED).any(|(name, ..)| is(word, name)));
    let file = |piece: &str| {
        piece.contains('\\')
            || piece.split('.').skip(1).any(|after| after.starts_with(char::is_alphabetic))
            || piece.contains('/') && !piece.split('/').all(known)
    };
    text.split_whitespace().filter(|piece| !file(piece)).flat_map(words).any(|word| is(&word, name))
}

/// The AI a piece names, as its maker and the part of the model's id that tells it apart. A model on this PC may name only one
/// the person did in `asked`: a piece one AI refused is not for it to carry to the next. A maker's name alone stands for any of
/// its models.
pub fn named(input: &Value, asked: &str) -> Result<Option<(Vendor, &'static str)>, &'static str> {
    let Some(name) = input["model"].as_str().map(str::trim).filter(|name| !name.is_empty()) else { return Ok(None) };
    let (_, vendor, part) = NAMED.into_iter().chain(ALSO_NAMED).find(|(own, ..)| says(name, own)).ok_or(
        "model is haiku, sonnet, opus, fable, codex or antigravity, only when the person asked for it by name; leave out model and to, and Faber picks one",
    )?;
    let asked_for: Vec<&str> =
        NAMED.into_iter().filter(|(own, maker, _)| *maker == vendor && says(asked, own)).map(|(.., part)| part).collect();
    let maker = ALSO_NAMED.into_iter().any(|(own, maker, _)| maker == vendor && says(asked, own));
    match asked_for.first() {
        Some(_) if asked_for.contains(&part) => Ok(Some((vendor, part))),
        Some(only) if part.is_empty() => Ok(Some((vendor, only))),
        None if maker => Ok(Some((vendor, part))),
        _ => Err("the person did not ask for that AI by name; leave out model and to, and Faber picks one"),
    }
}

/// The helper tool as a model on this PC sees it (R622): fewer words to read at its speed, one helper at a time, and a field for
/// the AI the person named. The other leads are never told a maker, because Faber picks for them.
fn local_tool() -> Value {
    json!({ "name": NAME,
        "description": "Hand one piece of the work to a stronger AI and wait for its report. Give title, brief, job and difficulty. The brief must stand alone: goal, files and what done looks like. It works in this same folder: check what it changed. If it asks you something, answer with {to, answer}.",
        "inputSchema": { "type": "object", "additionalProperties": false, "properties": {
            "title": { "type": "string", "description": "A few words naming the piece, shown to the person." },
            "brief": { "type": "string", "description": "Everything the other AI needs to do the piece on its own." },
            "job": { "type": "string", "enum": ["read", "build", "review", "advise"], "description": "read: look things up; build: change files; review: judge finished work; advise: advice only." },
            "difficulty": { "type": "string", "enum": ["easy", "medium", "hard"] },
            "kind": { "type": "string", "enum": crate::route::KINDS, "description": "What the piece is about. Default code." },
            "model": { "type": "string", "enum": NAMED.map(|(name, ..)| name), "description": "Only when the person asked for this AI by name. Without it Faber picks one." },
            "to": { "type": "string", "description": "Only to answer or wait for a helper already at work: the name Faber gave with its question. Never the AI you want." },
            "answer": { "type": "string", "maxLength": 1000 },
            "wait": { "type": "boolean" }
        } }
    })
}

/// A call a small model filled in the wrong way, read for what it plainly asks: a piece with a brief is a new piece, and what it
/// puts in `to` is the AI it wants. Found with a real model on 2026-12-22, which tried nine forms and gave up. `working` says
/// whether a name is a helper already at work: what is for that one stays as it came.
pub fn local_call(mut input: Value, working: impl Fn(&str) -> bool) -> Value {
    let Some(call) = input.as_object_mut() else { return input };
    call.retain(|_, value| value.as_str().is_none_or(|text| !text.trim().is_empty()));
    let to = call.get("to").and_then(Value::as_str).unwrap_or_default();
    let wants = NAMED.into_iter().chain(ALSO_NAMED).any(|(name, ..)| says(to, name));
    if working(to) || !(call.contains_key("brief") || wants && call.contains_key("tell")) {
        return input;
    }
    let to = Some(to.to_string()).filter(|to| !to.is_empty() && !says(to, "helper"));
    for control in ["to", "answer", "wait"] {
        call.remove(control);
    }
    if let Some(tell) = call.remove("tell") {
        call.entry("brief").or_insert(tell);
    }
    if let Some(to) = to {
        call.entry("model").or_insert(to.into());
    }
    input
}

const SKILLS_ERROR: &str = "skills must be at most 8 nonempty names";

pub fn requested_skills(input: &Value) -> Result<Option<Vec<String>>, &'static str> {
    let Some(skills) = input.get("skills").filter(|skills| !skills.is_null()) else { return Ok(None) };
    let skills = validate_skill_names(skills.as_array().ok_or(SKILLS_ERROR)?.iter().map(Value::as_str))?;
    Ok((!skills.is_empty()).then_some(skills))
}

pub fn validate_skill_names<'a>(names: impl ExactSizeIterator<Item = Option<&'a str>>) -> Result<Vec<String>, &'static str> {
    if names.len() > 8 {
        return Err(SKILLS_ERROR);
    }
    let mut ids = Vec::new();
    for name in names {
        let name = name.map(str::trim).filter(|name| !name.is_empty()).ok_or(SKILLS_ERROR)?;
        if !ids.iter().any(|id| id == name) {
            ids.push(name.to_owned());
        }
    }
    Ok(ids)
}

#[cfg(test)]
#[test]
fn delegated_skill_names_are_trimmed_unique_and_bounded() {
    assert_eq!(requested_skills(&json!({"skills": [" design ", "browser", "design"]})), Ok(Some(vec!["design".into(), "browser".into()])));
    for input in [json!({}), json!({"skills": null}), json!({"skills": []})] {
        assert_eq!(requested_skills(&input), Ok(None));
    }
    for skills in [json!("debug"), json!([1]), json!([" "]), json!(vec!["debug"; 9])] {
        assert_eq!(requested_skills(&json!({"skills": skills})), Err("skills must be at most 8 nonempty names"));
    }
}

#[cfg(test)]
#[test]
fn helper_schema_accepts_optional_skills() {
    let schema = schema();
    assert_eq!(schema["properties"]["skills"]["maxItems"], 8);
    assert_eq!(schema["additionalProperties"], false);
}

/// The tool as a Codex `dynamicTools` entry.
pub fn codex_tool() -> Value {
    json!({ "type": "function", "name": NAME, "description": DESCRIPTION, "inputSchema": schema() })
}

pub const TEAM_NAME: &str = "team";
pub const TEAM_CLAUDE_NAME: &str = "mcp__faber__team";
pub const NO_ANSWER: &str = "No answer: decide yourself and say what you assumed in your report.";
pub const TEAM_LIMIT: usize = 6;
pub const TEAM_LENGTH: usize = 1000;

/// Both drivers offer this only to helpers, which cannot delegate or request approvals.
pub fn team_tool() -> Value {
    json!({"name": TEAM_NAME, "description": "who lists the team; ask asks the lead and waits; tell sends a short note to a named teammate. Decide yourself whenever possible. At most 6 messages, 1000 characters each.",
        "inputSchema": {"type":"object", "properties": {
            "do":{"type":"string","enum":["who","ask","tell"]},
            "to":{"type":"string"}, "text":{"type":"string","maxLength":1000}},
            "required":["do"], "additionalProperties":false}})
}

pub fn team_codex_tool() -> Value {
    let mut tool = team_tool();
    tool["type"] = json!("function");
    tool
}

/// Paths named in a brief, without reading the folder or sending its contents.
pub fn brief_files(brief: &str) -> Vec<String> {
    let mut files = Vec::new();
    for word in brief.split_whitespace() {
        let path = word
            .trim_start_matches(['`', '\'', '"', '(', ')', '[', ']', ',', ';'])
            .trim_end_matches(['`', '\'', '"', '(', ')', '[', ']', ',', ';', '.']);
        let path = path
            .rsplit_once(':')
            .filter(|(_, line)| !line.is_empty() && line.chars().all(|c| c.is_ascii_digit()))
            .map_or(path, |(file, _)| file);
        let named = word.starts_with(['`', '\'', '"'])
            || path.contains(['/', '\\'])
            || path.starts_with('.')
            || matches!(path, "Makefile" | "Dockerfile" | "Justfile" | "README" | "LICENSE");
        let extension =
            path.rsplit_once('.').is_some_and(|(_, ext)| !ext.is_empty() && ext.len() <= 8 && ext.chars().all(char::is_alphanumeric));
        if (named || extension)
            && !path.trim_matches(['.', '/', '\\']).is_empty()
            && !path.contains("://")
            && !files.iter().any(|f| f == path)
        {
            files.push(path.to_string());
        }
    }
    files
}

/// What Faber's MCP server answers to one message Claude Code sends it.
#[derive(Debug, PartialEq)]
pub enum Mcp {
    /// The answer goes back at once (`mcp_response`).
    Answer(Value),
    /// A call of one of its tools (`NAME`, `crate::browser::NAME`, `crate::sibling::NAME`, `crate::verify::NAME`, `crate::map::NAME` or one of `crate::progress` and `crate::toolbox`): the answer waits for the work. `id` is the tool
    /// call's own id, which names the call on screen.
    Call { tool: &'static str, id: String, rpc: Value, input: Value },
}

/// The tools Faber's MCP server holds for one session.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Tools {
    pub helper: bool,
    pub team: bool,
    pub browse: bool,
    /// Conversations the agent starts by itself (`crate::sibling`).
    pub conversation: bool,
    /// The project's checks (`crate::verify`).
    pub verify: bool,
    /// The project's map (`crate::map`).
    pub map: bool,
    /// The plan, the status and the closing box (`crate::progress`), and with them the read-only `quota`, `catalog` and
    /// `memory_search`, and `offer_bigger` (`crate::toolbox`): a project's own agent in any permission mode, since they read nothing of
    /// the folder.
    pub progress: bool,
    /// Faber's own commands (`crate::faber_tool`), in Chat and Projects wherever the engine holds the table.
    pub faber: bool,
    /// `show_view` and `view_guide` (`crate::show_view`): the person's own agent, in Chat and Projects.
    pub views: bool,
}

impl Tools {
    pub fn any(self) -> bool {
        self.helper || self.team || self.browse || self.conversation || self.verify || self.map || self.progress || self.faber || self.views
    }
}

/// Faber's MCP server, which holds the tools the session offers. Claude Code sends its JSON-RPC messages inside
/// `mcp_message` control requests.
pub fn mcp(message: &Value, tools: Tools) -> Mcp {
    mcp_with(message, tools, &Default::default())
}

pub(crate) fn mcp_with(message: &Value, tools: Tools, tuning: &crate::model::Tuning) -> Mcp {
    let enabled = |name: &Value| {
        !(tuning.bench_review_off && name == crate::review::NAME || tuning.bench_creative_off && name == crate::toolbox::CREATIVE)
    };
    let rpc = message["id"].clone();
    let answer = |result: Value| Mcp::Answer(json!({ "jsonrpc": "2.0", "id": rpc, "result": result }));
    match message["method"].as_str().unwrap_or_default() {
        "initialize" => answer(json!({
            "protocolVersion": message["params"]["protocolVersion"],
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "faber", "version": env!("CARGO_PKG_VERSION") }
        })),
        "tools/list" => {
            let mut list = vec![];
            if tools.team {
                list.push(team_tool());
            }
            if tools.helper {
                list.push(if tuning.local.is_some() {
                    local_tool()
                } else {
                    json!({ "name": NAME, "description": DESCRIPTION, "inputSchema": schema() })
                });
            }
            if tools.progress {
                list.push(crate::review::mcp_tool());
            }
            if tools.browse {
                list.push(crate::browser::mcp_tool());
            }
            if tools.conversation {
                list.push(crate::sibling::mcp_tool());
            }
            if tools.verify {
                list.push(crate::verify::mcp_tool());
            }
            if tools.map {
                list.push(crate::map::mcp_tool());
            }
            if tools.progress {
                list.extend(crate::progress::mcp_tools());
                list.extend(crate::toolbox::mcp_tools());
            }
            if tools.views {
                list.extend(crate::show_view::mcp_tools());
            }
            if tools.faber {
                list.push(crate::faber_tool::mcp_tool());
            }
            list.retain(|tool| enabled(&tool["name"]));
            answer(json!({ "tools": list }))
        }
        "tools/call" if let Some(tool) = called(&message["params"]["name"], tools).filter(|_| enabled(&message["params"]["name"])) => {
            let meta = &message["params"]["_meta"]["claudecode/toolUseId"];
            // The tool call's id came in `_meta` on every CLI recorded (2.1.296); without it a fresh id tells calls apart, since the
            // JSON-RPC ids start again in every process and a resumed conversation would reuse them.
            let id = meta.as_str().map(String::from).unwrap_or_else(|| format!("{tool}-{}", uuid::Uuid::new_v4().simple()));
            Mcp::Call { tool, id, rpc, input: message["params"]["arguments"].clone() }
        }
        // A notification needs no answer, but the control request that carried it does.
        _ if rpc.is_null() => answer(json!({})),
        _ => Mcp::Answer(json!({ "jsonrpc": "2.0", "id": rpc, "error": { "code": -32601, "message": "Faber has no such method" } })),
    }
}

/// The offered tool a call names, if any.
pub(crate) fn called(name: &Value, tools: Tools) -> Option<&'static str> {
    match name.as_str()? {
        TEAM_NAME if tools.team => Some(TEAM_NAME),
        NAME if tools.helper => Some(NAME),
        crate::review::NAME if tools.progress => Some(crate::review::NAME),
        crate::browser::NAME if tools.browse => Some(crate::browser::NAME),
        crate::sibling::NAME if tools.conversation => Some(crate::sibling::NAME),
        crate::verify::NAME if tools.verify => Some(crate::verify::NAME),
        crate::map::NAME if tools.map => Some(crate::map::NAME),
        crate::progress::PLAN if tools.progress => Some(crate::progress::PLAN),
        crate::progress::STATUS if tools.progress => Some(crate::progress::STATUS),
        crate::show_view::NAME if tools.views => Some(crate::show_view::NAME),
        crate::show_view::GUIDE_NAME if tools.views => Some(crate::show_view::GUIDE_NAME),
        crate::progress::WRAP_UP if tools.progress => Some(crate::progress::WRAP_UP),
        crate::toolbox::SETTINGS if tools.progress => Some(crate::toolbox::SETTINGS),
        crate::toolbox::QUOTA if tools.progress => Some(crate::toolbox::QUOTA),
        crate::toolbox::CATALOG if tools.progress => Some(crate::toolbox::CATALOG),
        crate::toolbox::MEMORY_SEARCH if tools.progress => Some(crate::toolbox::MEMORY_SEARCH),
        crate::toolbox::CREATIVE if tools.progress => Some(crate::toolbox::CREATIVE),
        crate::toolbox::OFFER_BIGGER if tools.progress => Some(crate::toolbox::OFFER_BIGGER),
        crate::faber_tool::NAME if tools.faber => Some(crate::faber_tool::NAME),
        _ => None,
    }
}

pub(crate) fn tool_event(tool: &str, id: String, input: Value) -> crate::events::EngineEvent {
    use crate::events::EngineEvent;
    match tool {
        TEAM_NAME => EngineEvent::TeamCall { id, input },
        crate::review::NAME => EngineEvent::ReviewCall { id, input },
        crate::browser::NAME => EngineEvent::BrowseCall { id, input },
        crate::sibling::NAME => EngineEvent::ConversationCall { id, input },
        crate::verify::NAME => EngineEvent::VerifyCall { id, input },
        crate::map::NAME => EngineEvent::MapCall { id, input },
        crate::faber_tool::NAME => EngineEvent::FaberCall { id, input },
        name if let Some(tool) = crate::progress::tool_of(name).or_else(|| crate::show_view::tool_of(name)) => {
            EngineEvent::ProgressCall { id, tool, input }
        }
        name if let Some(tool) = crate::toolbox::tool_of(name) => EngineEvent::ToolboxCall { id, tool, input },
        _ => EngineEvent::HelperCall { id, input },
    }
}

pub(crate) fn tool_label(name: &str) -> Option<&'static str> {
    match name.strip_prefix("mcp__faber__")? {
        NAME => Some(TOOL),
        crate::review::NAME => Some(crate::review::TOOL),
        crate::browser::NAME => Some(crate::browser::TOOL),
        crate::sibling::NAME => Some(crate::sibling::TOOL),
        crate::verify::NAME => Some(crate::verify::TOOL),
        crate::map::NAME => Some(crate::map::TOOL),
        crate::faber_tool::NAME => Some(crate::faber_tool::TOOL),
        tool => crate::progress::tool_of(tool).or_else(|| crate::show_view::tool_of(tool)).or_else(|| crate::toolbox::tool_of(tool)),
    }
}

/// The answer to a tool call, once the helper is done.
pub fn mcp_result(rpc: &Value, ok: bool, text: &str, pictures: &[String]) -> Value {
    let mut content = vec![json!({ "type": "text", "text": text })];
    content.extend(pictures.iter().map(|p| json!({ "type": "image", "data": p, "mimeType": "image/jpeg" })));
    json!({ "jsonrpc": "2.0", "id": rpc, "result": { "content": content, "isError": !ok } })
}

/// The same answer as a Codex dynamic tool's result: the text, then each JPEG picture (base64) as an image the model sees.
pub fn dynamic_result(ok: bool, text: &str, pictures: &[String]) -> Value {
    let mut items = vec![json!({ "type": "inputText", "text": text })];
    items.extend(pictures.iter().map(|p| json!({ "type": "inputImage", "imageUrl": format!("data:image/jpeg;base64,{p}") })));
    json!({ "success": ok, "contentItems": items })
}

/// The other vendor, used when an independent review is available.
pub fn other(vendor: Vendor) -> Vendor {
    match vendor {
        Vendor::Claude => Vendor::Codex,
        Vendor::Codex => Vendor::Claude,
        Vendor::Gemini | Vendor::Local => Vendor::Claude,
    }
}

/// Auto's own pick for hard project code on that vendor, or for medium code in economy mode: one set of bars, so a new
/// model table never leaves reviews on an old floor.
pub fn profile(candidates: &[Profile], vendor: Vendor, economy: bool) -> Option<Profile> {
    let own: Vec<_> = candidates.iter().filter(|p| p.vendor == vendor).copied().collect();
    let level = if economy { "medium" } else { "hard" };
    crate::route::choose_scoped("code", level, "machine", "tight", 1.0, true, &own).map(|r| r.profile)
}

/// Normalized at the tool boundary, shared by selection and permission checks.
#[derive(Debug, Clone, Copy)]
pub struct Piece {
    pub job: &'static str,
    pub kind: &'static str,
    pub difficulty: &'static str,
    pub scope: &'static str,
}

impl Piece {
    pub fn of(input: &Value) -> Self {
        Self {
            job: ["read", "build", "review", "advise"].into_iter().find(|v| Some(*v) == input["job"].as_str()).unwrap_or("review"),
            kind: crate::route::KINDS.into_iter().find(|v| Some(*v) == input["kind"].as_str()).unwrap_or("code"),
            difficulty: crate::route::LEVELS.into_iter().find(|v| Some(*v) == input["difficulty"].as_str()).unwrap_or("medium"),
            scope: crate::route::SCOPES.into_iter().find(|v| Some(*v) == input["scope"].as_str()).unwrap_or("tight"),
        }
    }

    pub fn read_only(self) -> bool {
        matches!(self.job, "read" | "advise")
    }
}

pub const NO_ADVISER: &str = "You are already the strongest model available for this piece; decide yourself.";

/// Select a helper using the same project bars and quota factors as Auto; makers includes the lead.
pub fn select(
    piece: Piece,
    lead: Option<Profile>,
    lead_vendor: Vendor,
    candidates: &[Profile],
    makers: &[Vendor],
    factor: &dyn Fn(&Profile) -> crate::route::Factor,
    economy: bool,
) -> Option<Profile> {
    let Piece { job, kind, difficulty, scope } = piece;
    if job == "review" {
        let other = other(lead_vendor);
        return profile(candidates, if candidates.iter().any(|p| p.vendor == other) { other } else { lead_vendor }, economy);
    }
    let level = if economy {
        match difficulty {
            "hard" => "medium",
            _ => "easy",
        }
    } else {
        difficulty
    };
    // Economy already lowered the level, so an open scope raises nothing there.
    let scope = if economy { "tight" } else { scope };
    let rung = if job == "advise" { if economy { "hard" } else { "expert" } } else { crate::route::scoped(kind, level, scope) };
    let bar = if job == "read" { crate::route::bar("code", "easy", true) } else { crate::route::bar(kind, rung, true) };
    let clearing: Vec<Profile> = candidates.iter().copied().filter(|p| p.iq >= bar.0 && p.agent >= bar.1).collect();
    let mut eligible: Vec<Profile> = clearing
        .iter()
        .copied()
        .filter(|p| match job {
            "build" => lead.is_none_or(|l| p.iq <= l.iq && p.agent <= l.agent),
            // Every account's model is stronger than one that fits on this PC.
            "advise" if lead_vendor == Vendor::Local => true,
            "advise" => lead.is_some_and(|l| p.iq >= l.iq && p.agent >= l.agent && (p.iq > l.iq || p.agent > l.agent)),
            _ => true,
        })
        .collect();
    // A build above the lead's own level still gets a model that can do it (as before the mix): the cap only orders the choice.
    if job == "build" && eligible.is_empty() {
        eligible = clearing;
    }
    let other = other(lead_vendor);
    let mixed: Vec<Profile> = eligible.iter().copied().filter(|p| p.vendor == other).collect();
    let pool = if !economy && !makers.contains(&other) && !mixed.is_empty() { &mixed } else { &eligible };
    if matches!(job, "read" | "advise") {
        pool.iter()
            .min_by(|a, b| {
                let price = |p: &Profile| {
                    let f = factor(p);
                    (p.cost as f64 + f.read) * f.w * if job == "read" { f.m.max(1.0) } else { f.m }
                };
                price(a).total_cmp(&price(b))
            })
            .copied()
    } else {
        crate::route::choose_paced_scoped(kind, level, "machine", scope, 1.0, true, pool, factor).map(|r| r.profile)
    }
}

/// The models the CLI's own subagents run on (Claude Code's Agent tool, Codex's spawned agents), set when a project's agent
/// starts: they run on the agent's own CLI, so they mix models but never vendors. Without this, every subagent inherited the
/// lead's model (bench v11, 2026-11-12: two Opus subagents under an Opus lead).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subagents {
    /// A reading subagent (Claude Code's Explore): the cheapest model that clears the reading bar, as a `read` helper.
    pub read: crate::model::RunsOn,
    /// Every other subagent: a `build` helper of medium difficulty and tight scope, no stronger than the lead.
    pub build: crate::model::RunsOn,
}

impl Subagents {
    /// What a subagent call starts on: a model the agent named on the call wins (both CLIs take it first), then the
    /// reading subagent's, then the builder's for the built-in kinds. A person's own agent may name a model in its definition,
    /// which Faber does not read, so its call claims none.
    pub fn of_call(&self, input: &Value) -> Option<crate::model::RunsOn> {
        if let Some(model) = input["model"].as_str().filter(|m| !m.is_empty() && *m != "inherit") {
            return Some(crate::model::RunsOn { model: model.to_string(), effort: None });
        }
        let kind = input["subagent_type"].as_str().or_else(|| input["agent_type"].as_str()).unwrap_or_default().to_ascii_lowercase();
        match kind.as_str() {
            "explore" | "explorer" => Some(self.read.clone()),
            "" | "general-purpose" | "default" | "worker" => Some(self.build.clone()),
            _ => None,
        }
    }
}

/// The name of Claude Code's built-in reading subagent, which a session agent of the same name replaces.
pub const READER: &str = "Explore";

/// The subagents' models for a lead on `vendor`, chosen as helpers are (`select`), from that vendor's models only.
pub fn subagents(
    lead: Option<Profile>,
    vendor: Vendor,
    candidates: &[Profile],
    factor: &dyn Fn(&Profile) -> crate::route::Factor,
    economy: bool,
) -> Option<Subagents> {
    let own: Vec<Profile> = candidates.iter().copied().filter(|p| p.vendor == vendor).collect();
    let pick = |job: &'static str, difficulty: &'static str| {
        let piece = Piece { job, kind: "code", difficulty, scope: "tight" };
        select(piece, lead, vendor, &own, &[vendor], factor, economy)
            .map(|p| crate::model::RunsOn { model: p.model.to_string(), effort: Some(p.effort.to_string()) })
    };
    let mut build = pick("build", "medium")?;
    // Claude Code's default subagent model carries no effort (only a definition or a call names one), so none is claimed.
    if vendor == Vendor::Claude {
        build.effort = None;
    }
    // Codex takes one default for every agent it spawns (`agents.default_subagent_model`); a reading role of its own would
    // need a file in the project's `.codex/agents`, which Faber does not write.
    let read = if vendor == Vendor::Codex { build.clone() } else { pick("read", "easy")? };
    Some(Subagents { read, build })
}

/// Claude Code's reading subagent replaced for this session (`--agents`), so it keeps reading only and runs on the reading
/// model. The built-in one runs on the lead's model whatever `CLAUDE_CODE_SUBAGENT_MODEL` says.
pub fn claude_agents(team: &Subagents) -> Value {
    let mut reader = json!({
        "description": "Fast read-only agent for searching and reading a codebase: finds files by pattern, searches code for keywords, reads files and answers questions about them. Use it for wide searches and reading many files.",
        "prompt": "You are a read-only search agent. Find and read what the task asks for with Glob, Grep and Read, then report what you found: the files and lines that matter and short excerpts, never whole files. Never create, change or delete a file.",
        "tools": ["Read", "Grep", "Glob"],
        "disallowedTools": ["Bash", "PowerShell", "Edit", "Write", "NotebookEdit"],
        "model": team.read.model,
    });
    if let Some(effort) = &team.read.effort {
        reader["effort"] = effort.clone().into();
    }
    json!({ READER: reader })
}

/// What a project's agent is told of its helpers when it has the helper tool: its own subagents would otherwise take every
/// piece, on its own CLI and a model Faber chose only for reading or building.
/// The goal sentence and the plan check (bench 2026-11-12): a lead whose plan named what a 12-year-old must be able to say
/// after one viewing made the clearest film (v11, 8.8); one whose plan named only a look built a polished film whose picture
/// contradicted its point (v12, 8.2), and neither review caught it, since both judged the build and not the point. Since
/// task 454 that sentence, the plan check and the review loop are in the team-work guide, which this line names.
pub const HELPERS: &str = "\n\n# Helpers\nDo small or closely connected work yourself. Use the helper tool for a separate piece and for a second opinion at a hard point; ask for a review when the project or the risk calls for one and a reviewer is available. Keep your own subagents for quick read-only searches. Before you plan work that takes more than one piece, brief a helper or review what one returns, read the team-work guide.";

/// What every review helper is told before its brief: the point before the polish, whatever the work is.
pub const SUBSTANCE: &str = "Judge substance before craft. First say in one sentence what was asked and for whom (the person, or the audience the request names), then meet the result the way they will: open, run, watch or read it, not only its source. List first anything that leaves out what was asked, would not be clear to them on a first pass, or contradicts its own point (a picture, example, number or wording that says otherwise), even when everything else is polished; then craft. A fine finish never makes up for a missed point. Grade by what they would notice, not by kind: anything they would see or hear on a first pass (the main subject, a face, the key moment, a voice, the first screen) is a problem to fix, never optional polish. Something you cannot check yourself that has a safer known way (a step known to degrade the result) is a problem to fix too, not a note for a person to check.";

/// What the helper's session is asked: the agent's own title and brief, with a bounded team channel.
pub fn prompt(input: &Value) -> Option<String> {
    worker_prompt(input, true)
}

pub fn worker_prompt(input: &Value, team: bool) -> Option<String> {
    let brief = input["brief"].as_str().map(str::trim).filter(|b| !b.is_empty())?;
    let title = input["title"].as_str().map(str::trim).filter(|t| !t.is_empty()).unwrap_or("A piece of work");
    let decisions = if team {
        "Decide whatever you reasonably can yourself; ask the lead with team only for a choice that is not yours and costly to get wrong. Tell a teammate directly when your work changes what it must do; team who lists them."
    } else {
        "Decide yourself and state any assumptions in your report."
    };
    let job = Piece::of(input).job;
    let substance = if job == "review" { format!("{SUBSTANCE} ") } else { String::new() };
    let report = if job == "advise" {
        "Finish with a report of about 1,200 characters at most. Give advice only; change no file. Report the approach you recommend, the main risk, and what to check."
    } else {
        "Finish with a report of about 1,200 characters at most, in this order: the outcome in one or two sentences; files changed; checks run and their results; anything you could not do or assumed."
    };
    Some(format!(
        "You are a helper. Another AI agent working in this folder handed you the piece of work below. You cannot see its \
         conversation. {substance}{decisions} {report}\n\nTask: {title}\n\n{brief}"
    ))
}

/// How many pieces a model on this PC may hand over for one request: it costs nothing to run, and what it hands over does.
pub const LOCAL_CALLS: usize = 12;

/// The brief of a model on this PC with the person's own words ahead of it (R622). The other AI judges the whole request, not
/// a piece of it: the lead cannot leave the reason out.
pub fn with_request(asked: &str, prompt: &str) -> String {
    const ROOM: usize = 24_000;
    let over = asked.chars().count().saturating_sub(ROOM);
    let cut = (over > 0).then(|| format!("[earlier words left out]\n{}", asked.chars().skip(over).collect::<String>()));
    let asked = cut.as_deref().unwrap_or(asked);
    format!(
        "{prompt}\n\nThe agent that wrote this brief is a model running on the person's PC. Faber adds what the person asked for, word \
         for word, oldest first. Judge the piece by it, and if the brief and the person's words disagree, follow the person's \
         words:\n<person_request>\n{asked}\n</person_request>"
    )
}

/// The brief of a model on this PC when the person keeps their own words out of it: the other AI is told whose brief it is and
/// what it did not get, so it can say what is missing instead of guessing.
pub fn without_request(prompt: &str) -> String {
    format!(
        "{prompt}\n\nThe agent that wrote this brief is a model running on the person's PC. By the person's own setting, their \
         messages were not sent with it: the brief is all you have. Judge the piece by what it says. If you need to know what the \
         person asked for, ask the agent when you have a way to, and otherwise say so in your report instead of guessing."
    )
}

/// Whether a helper of `vendor` may run with `permissions`. Antigravity helps only read-only (a reader, an adviser or a
/// reviewer, in Plan): its session works from an empty folder and Faber answers every access to the project, allowing reads
/// alone (`agy::session`). A building piece needs writes inside the project, which agy makes without asking, and a helper
/// cannot ask the person, so building stays with Claude Code and Codex.
pub fn may_help(vendor: Vendor, permissions: crate::model::Permissions) -> bool {
    vendor != Vendor::Gemini || permissions == crate::model::Permissions::Plan
}

/// The start of an Antigravity helper's prompt: its folder is empty, the project is reached by its full path, and only
/// reading is allowed there.
pub fn from_outside(project: &str, prompt: &str) -> String {
    format!(
        "Your working folder is empty on purpose. The project is at {project}: read its files by their full path there. You \
         can only read files in the project. Writing a file, running a command and reading anywhere else are refused, and \
         there is no folder listing, so open the files the task names and the files they lead to. Change no file.\n\n{prompt}"
    )
}

/// A message the person wrote to a helper at work (R161 step 5), as the helper reads it: it still reports to the agent.
pub fn from_person(text: &str) -> String {
    format!(
        "The person following your work writes to you:

{}

Take it into account, and still finish with your short report for the agent.",
        text.trim()
    )
}

/// What the agent reads under the report when the person wrote to the helper: words the agent itself never saw.
pub fn told_note(told: &[String]) -> String {
    let quoted: Vec<String> = told.iter().map(|t| format!("\"{}\"", t.trim())).collect();
    format!(
        "

While it worked, the person wrote to the helper: {}.",
        quoted.join("; ")
    )
}

/// What goes back to the agent when the helper ends: its report, plus what it was not allowed to do, which the agent can do
/// itself, where the person approves it.
pub fn report(ok: bool, text: &str, refused: &[String], error: Option<&str>) -> (bool, String) {
    let mut out = text.trim().to_string();
    if !ok || out.is_empty() {
        let why = error.filter(|e| !e.is_empty()).unwrap_or("it ended without a report");
        out = if out.is_empty() {
            format!("The helper stopped: {why}.")
        } else {
            format!("{out}\n\nThe helper stopped before it finished: {why}.")
        };
    }
    if !refused.is_empty() {
        out.push_str(&format!(
            "\n\nThe helper was not allowed to use these without the person's approval, so it did not: {}.",
            refused.join(", ")
        ));
    }
    (ok && !text.trim().is_empty(), out)
}

/// Keep the full report beside verify logs and bound the text returned to the agent.
pub fn short_report(folder: &std::path::Path, text: &str, ok: bool) -> String {
    if text.chars().count() <= 2000 {
        return text.to_string();
    }
    let prefix: String = text.chars().take(1600).collect();
    let end = prefix
        .rfind("\n\n")
        .or_else(|| {
            prefix
                .char_indices()
                .rev()
                .find(|(i, c)| matches!(c, '.' | '?' | '!') && prefix[i + 1..].starts_with(char::is_whitespace))
                .map(|(i, _)| i + 1)
        })
        .unwrap_or(prefix.len());
    let excerpt = prefix[..end].trim_end();
    let status = if ok { "" } else { "\nThe helper stopped or failed." };
    let failed = || format!("{excerpt}{status}\nThe full report could not be saved; it is visible in the helper view.");
    let faber = folder.join(".faber");
    let dir = faber.join("verify");
    let linked = |path: &std::path::Path| std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink());
    if linked(&faber)
        || linked(&dir)
        || std::fs::create_dir_all(&dir).is_err()
        || linked(&faber)
        || linked(&dir)
        || !matches!((folder.canonicalize(), dir.canonicalize()), (Ok(root), Ok(real)) if real.starts_with(&root))
    {
        return failed();
    }
    if let Ok(mut ignore) = std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(".gitignore")) {
        let _ = std::io::Write::write_all(&mut ignore, b"*\n");
    }
    let name = format!("helper-{}.log", uuid::Uuid::new_v4().simple());
    if std::fs::write(dir.join(&name), text).is_err() {
        return failed();
    }
    let mut logs: Vec<_> = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|e| {
            e.file_type().is_ok_and(|t| t.is_file())
                && e.file_name().to_str().is_some_and(|n| n.starts_with("helper-") && n.ends_with(".log"))
        })
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.file_name() == name.as_str(), e.path())))
        .collect();
    logs.sort_by(|a, b| b.cmp(a));
    for (_, _, path) in logs.into_iter().skip(20) {
        let _ = std::fs::remove_file(path);
    }
    format!("{excerpt}{status}\nFull report: .faber/verify/{name}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn antigravity_helps_read_only_and_never_builds() {
        use crate::model::Permissions;
        assert!(may_help(Vendor::Gemini, Permissions::Plan), "a reader, an adviser or a reviewer");
        for mode in [Permissions::Ask, Permissions::FullAccess, Permissions::AcceptEdits] {
            assert!(!may_help(Vendor::Gemini, mode), "it writes inside its folder unasked, so it builds nothing: {mode:?}");
        }
        for vendor in [Vendor::Claude, Vendor::Codex] {
            assert!(may_help(vendor, Permissions::FullAccess) && may_help(vendor, Permissions::Plan));
        }
        let text = from_outside("C:\\work\\bakery", "You are a helper.");
        assert!(text.contains("C:\\work\\bakery") && text.contains("Change no file") && text.ends_with("You are a helper."));
    }

    #[test]
    fn selects_jobs_and_keeps_long_reports() {
        let all = crate::route::PROFILES;
        let neutral = |_: &Profile| crate::route::Factor::NEUTRAL;
        let pick = |job, difficulty, vendor, candidates: &[Profile]| {
            select(
                Piece { job, kind: "code", difficulty, scope: "tight" },
                None,
                vendor,
                candidates,
                &[Vendor::Claude, Vendor::Codex],
                &neutral,
                false,
            )
            .unwrap()
        };
        assert_eq!(pick("read", "easy", Vendor::Claude, &all).model, "gpt-6.1-terra");
        assert!(pick("build", "easy", Vendor::Claude, &all).agent < pick("build", "hard", Vendor::Claude, &all).agent);
        assert_eq!(pick("review", "medium", Vendor::Claude, &all), profile(&all, Vendor::Codex, false).unwrap());
        for vendor in [Vendor::Claude, Vendor::Codex] {
            let only: Vec<_> = all.iter().copied().filter(|p| p.vendor == vendor).collect();
            for job in ["read", "build", "review"] {
                assert_eq!(pick(job, "medium", vendor, &only).vendor, vendor);
            }
        }
        let scarce =
            |p: &Profile| crate::route::Factor { m: if p.vendor == Vendor::Claude { 10.0 } else { 1.0 }, ..crate::route::Factor::NEUTRAL };
        assert_eq!(
            select(Piece::of(&json!({"job":"read"})), None, Vendor::Claude, &all, &[Vendor::Claude, Vendor::Codex], &scarce, false)
                .unwrap()
                .vendor,
            Vendor::Codex
        );
        let dir = crate::workspace::TestRoot::new();
        let full = format!("{}.\n\n{}", "a".repeat(1000), "b".repeat(1500));
        let short = short_report(dir.path(), &full, false);
        assert!(short.contains("helper stopped or failed"));
        let path = short.lines().last().unwrap().strip_prefix("Full report: ").unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join(path)).unwrap(), full);
        let blocked = dir.path().join("blocked");
        std::fs::write(&blocked, "file").unwrap();
        let missing = short_report(&blocked, &full, false);
        assert!(missing.chars().count() < 2000 && missing.contains("could not be saved") && missing.contains("stopped or failed"));
    }

    #[test]
    fn helper_reports_keep_only_the_newest_twenty_logs() {
        let root = crate::workspace::TestRoot::new();
        let dir = root.path().join(".faber/verify");
        std::fs::create_dir_all(&dir).unwrap();
        for i in 0..23 {
            let path = dir.join(format!("helper-{i:032}.log"));
            std::fs::write(&path, "old report").unwrap();
            let time = std::time::UNIX_EPOCH + std::time::Duration::from_secs(100 + i);
            std::fs::File::options().write(true).open(path).unwrap().set_times(std::fs::FileTimes::new().set_modified(time)).unwrap();
        }
        for name in ["verify-001.log", "other.log", "helper-note.txt"] {
            std::fs::write(dir.join(name), "keep").unwrap();
        }
        std::fs::create_dir(dir.join("helper-directory.log")).unwrap();
        let full = "é".repeat(2500);
        let short = short_report(root.path(), &full, true);
        let path = short.lines().last().unwrap().strip_prefix("Full report: ").unwrap();
        assert_eq!(std::fs::read_to_string(root.path().join(path)).unwrap(), full);
        for i in 0..23 {
            assert_eq!(dir.join(format!("helper-{i:032}.log")).exists(), i >= 4, "log {i}");
        }
        for name in ["verify-001.log", "other.log", "helper-note.txt"] {
            assert_eq!(std::fs::read_to_string(dir.join(name)).unwrap(), "keep");
        }
        assert!(dir.join("helper-directory.log").is_dir());
        for _ in 0..25 {
            let short = short_report(root.path(), &full, true);
            let path = short.lines().last().unwrap().strip_prefix("Full report: ").unwrap();
            assert_eq!(std::fs::read_to_string(root.path().join(path)).unwrap(), full);
        }
        assert_eq!(
            std::fs::read_dir(&dir)
                .unwrap()
                .map(Result::unwrap)
                .filter(|e| e.file_type().unwrap().is_file()
                    && e.file_name().to_string_lossy().starts_with("helper-")
                    && e.path().extension().is_some_and(|x| x == "log"))
                .count(),
            20
        );
    }

    #[test]
    fn long_report_ends_at_a_sentence_boundary() {
        let dir = crate::workspace::TestRoot::new();
        for punctuation in ['?', '!'] {
            let sentence = format!("{}{} ", "é".repeat(99), punctuation);
            let full = sentence.repeat(25);
            let short = short_report(dir.path(), &full, true);
            assert!(short.lines().next().unwrap().ends_with(punctuation), "{short}");
        }
    }

    #[test]
    fn the_mcp_server_lists_one_tool_and_hands_its_call_on_with_the_tool_call_id() {
        let mcp = |m: &Value| {
            mcp(
                m,
                Tools {
                    team: false,
                    helper: true,
                    browse: false,
                    conversation: false,
                    verify: false,
                    map: false,
                    progress: false,
                    faber: false,
                    views: false,
                },
            )
        };
        let init = json!({"method":"initialize","params":{"protocolVersion":"2025-11-25"},"jsonrpc":"2.0","id":0});
        let Mcp::Answer(a) = mcp(&init) else { panic!() };
        assert_eq!((a["id"].clone(), a["result"]["protocolVersion"].clone()), (json!(0), json!("2025-11-25")));
        let Mcp::Answer(list) = mcp(&json!({"method":"tools/list","jsonrpc":"2.0","id":1})) else { panic!() };
        assert_eq!(list["result"]["tools"][0]["name"], NAME);
        assert_eq!(
            mcp(&json!({"jsonrpc":"2.0","method":"notifications/initialized"})),
            Mcp::Answer(json!({"jsonrpc":"2.0","id":null,"result":{}}))
        );
        let call = json!({"method":"tools/call","params":{"name":"helper","arguments":{"title":"Check","brief":"Look."},
            "_meta":{"claudecode/toolUseId":"toolu_1","progressToken":2}},"jsonrpc":"2.0","id":2});
        assert_eq!(
            mcp(&call),
            Mcp::Call { tool: NAME, id: "toolu_1".into(), rpc: json!(2), input: json!({"title":"Check","brief":"Look."}) }
        );
        let Mcp::Answer(unknown) = mcp(&json!({"method":"tools/call","params":{"name":"other"},"jsonrpc":"2.0","id":3})) else { panic!() };
        assert_eq!(unknown["error"]["code"], -32601);
    }

    // R161 step 7: the browser sits beside the helper, and a session lists and answers only the tools it offers.
    #[test]
    fn pictures_reach_the_agent_after_the_text_in_both_clis_and_none_is_only_text() {
        let pictures = ["AQI=".to_string(), "Aw==".to_string()];
        let claude = mcp_result(&json!(7), true, "Checked", &pictures);
        assert_eq!(
            claude["result"]["content"],
            json!([
                { "type": "text", "text": "Checked" },
                { "type": "image", "data": "AQI=", "mimeType": "image/jpeg" },
                { "type": "image", "data": "Aw==", "mimeType": "image/jpeg" }
            ])
        );
        let codex = dynamic_result(true, "Checked", &pictures[..1]);
        assert_eq!(
            codex,
            json!({ "success": true, "contentItems": [
                { "type": "inputText", "text": "Checked" },
                { "type": "inputImage", "imageUrl": "data:image/jpeg;base64,AQI=" }
            ] })
        );
        assert_eq!(mcp_result(&json!(1), false, "No", &[])["result"]["content"], json!([{ "type": "text", "text": "No" }]));
        assert_eq!(dynamic_result(false, "No", &[])["contentItems"], json!([{ "type": "inputText", "text": "No" }]));
    }

    #[test]
    fn the_mcp_server_holds_only_the_tools_the_session_offers() {
        let list = |tools| match mcp(&json!({"method":"tools/list","jsonrpc":"2.0","id":1}), tools) {
            Mcp::Answer(a) => {
                a["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect::<Vec<_>>()
            }
            Mcp::Call { .. } => panic!(),
        };
        assert_eq!(
            list(Tools {
                team: false,
                helper: true,
                browse: true,
                conversation: false,
                verify: false,
                map: false,
                progress: false,
                faber: false,
                views: false
            }),
            ["helper", "browse"]
        );
        assert_eq!(
            list(Tools {
                team: false,
                helper: false,
                browse: true,
                conversation: false,
                verify: false,
                map: false,
                progress: false,
                faber: false,
                views: false
            }),
            ["browse"]
        );
        assert_eq!(
            list(Tools {
                team: false,
                helper: false,
                browse: false,
                conversation: false,
                verify: true,
                map: true,
                progress: false,
                faber: false,
                views: false
            }),
            ["verify", "map"]
        );
        let map = json!({"method":"tools/call","params":{"name":"map","arguments":{}},"jsonrpc":"2.0","id":5});
        assert!(matches!(mcp(&map, Tools { verify: true, map: true, ..Tools::default() }), Mcp::Call { tool: crate::map::NAME, .. }));
        assert!(matches!(mcp(&map, Tools { verify: true, ..Tools::default() }), Mcp::Answer(_)), "a map that is not offered is refused");
        let call = json!({"method":"tools/call","params":{"name":"browse","arguments":{"url":"https://a.org"},
            "_meta":{"claudecode/toolUseId":"toolu_2"}},"jsonrpc":"2.0","id":4});
        assert_eq!(
            mcp(
                &call,
                Tools {
                    team: false,
                    helper: false,
                    browse: true,
                    conversation: false,
                    verify: false,
                    map: false,
                    progress: false,
                    faber: false,
                    views: false
                }
            ),
            Mcp::Call { tool: crate::browser::NAME, id: "toolu_2".into(), rpc: json!(4), input: json!({"url":"https://a.org"}) }
        );
        let Mcp::Answer(refused) = mcp(
            &call,
            Tools {
                team: false,
                helper: true,
                browse: false,
                conversation: false,
                verify: false,
                map: false,
                progress: false,
                faber: false,
                views: false,
            },
        ) else {
            panic!("a tool not offered is never called")
        };
        assert_eq!(refused["error"]["code"], -32601);
    }

    #[test]
    fn faber_commands_are_listed_and_called_only_where_the_session_offers_them() {
        let names = |tools| match mcp(&json!({"method":"tools/list","jsonrpc":"2.0","id":1}), tools) {
            Mcp::Answer(a) => {
                a["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect::<Vec<_>>()
            }
            Mcp::Call { .. } => panic!(),
        };
        assert_eq!(names(Tools { faber: true, ..Tools::default() }), ["faber"]);
        assert!(Tools { faber: true, ..Tools::default() }.any(), "the tool alone opens Faber's MCP server");
        assert!(!names(Tools { progress: true, ..Tools::default() }).contains(&"faber".to_string()));
        let call =
            json!({"method":"tools/call","params":{"name":"faber","arguments":{"action":"find","words":"rename"}},"jsonrpc":"2.0","id":3});
        assert!(matches!(mcp(&call, Tools { faber: true, ..Tools::default() }), Mcp::Call { tool: crate::faber_tool::NAME, .. }));
        assert!(matches!(mcp(&call, Tools { progress: true, ..Tools::default() }), Mcp::Answer(_)), "not offered, never called");
        assert!(matches!(tool_event("faber", "c".into(), json!({})), crate::events::EngineEvent::FaberCall { .. }));
        assert_eq!(tool_label(crate::faber_tool::CLAUDE_NAME), Some(crate::faber_tool::TOOL));
    }

    #[test]
    fn the_quota_the_catalog_the_memory_search_and_the_bigger_offer_come_with_the_project_agents_own_tools_and_with_no_other_session() {
        let call =
            |name: &str, tools| mcp(&json!({"method":"tools/call","params":{"name":name,"arguments":{}},"jsonrpc":"2.0","id":9}), tools);
        let offered = Tools { progress: true, ..Tools::default() };
        for name in ["settings", "quota", "catalog", "memory_search", "offer_bigger", "judge_creative"] {
            assert!(matches!(call(name, offered), Mcp::Call { tool, .. } if tool == name), "{name} is offered with the progress tools");
            assert!(
                matches!(call(name, Tools { verify: true, map: true, ..Tools::default() }), Mcp::Answer(_)),
                "{name} is refused elsewhere"
            );
        }
        assert!(matches!(call("wrap_up", offered), Mcp::Call { tool, .. } if tool == "wrap_up"), "legacy calls remain available");
        // The drawing tools go with the person's own agent, progress tools or not, and are called only where offered.
        let drawing = Tools { views: true, ..Tools::default() };
        for name in ["show_view", "view_guide"] {
            assert!(matches!(call(name, drawing), Mcp::Call { tool, .. } if tool == name));
            assert!(matches!(call(name, offered), Mcp::Answer(_)), "not offered, never called");
        }
        let Mcp::Answer(list) = mcp(&json!({"method":"tools/list","jsonrpc":"2.0","id":1}), offered) else { panic!() };
        let names: Vec<_> = list["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["review", "plan", "status", "judge_creative", "settings", "quota", "catalog", "memory_search", "offer_bigger"]);
    }

    #[test]
    fn a_helper_runs_the_cheapest_model_of_the_other_vendor_that_is_good_at_agent_work() {
        let all = crate::route::PROFILES;
        assert_eq!(profile(&all, Vendor::Claude, false).map(|p| (p.model, p.effort)), Some(("claude-opus-5-6", "medium")));
        assert_eq!(profile(&all, Vendor::Codex, false).map(|p| (p.model, p.effort)), Some(("gpt-6.2-sol", "xhigh")));
        // Economy mode (rule 7) lowers the bar, so support work runs one rung cheaper; Haiku and luna stay out.
        assert_eq!(profile(&all, Vendor::Claude, true).map(|p| (p.model, p.effort)), Some(("claude-sonnet-5-6", "low")));
        assert_eq!(profile(&all, Vendor::Codex, true).map(|p| (p.model, p.effort)), Some(("gpt-6.2-sol", "low")));
        let only_luna: Vec<_> = all.into_iter().filter(|p| p.model == "gpt-6-luna").collect();
        assert_eq!(profile(&only_luna, Vendor::Codex, false).map(|p| p.model), Some("gpt-6-luna"));
        assert_eq!(profile(&only_luna, Vendor::Claude, false), None);
    }

    #[test]
    fn the_report_says_what_the_helper_could_not_do_and_an_empty_brief_is_no_task() {
        assert_eq!(prompt(&json!({"title":"x","brief":"  "})), None);
        assert!(prompt(&json!({"title":"Check","brief":"Look at a.rs."})).unwrap().ends_with("Task: Check\n\nLook at a.rs."));
        assert_eq!(report(true, " Fine. ", &[], None), (true, "Fine.".into()));
        let (ok, text) = report(true, "Read it.", &["Bash".into()], None);
        assert!(ok && text.starts_with("Read it.") && text.contains("approval, so it did not: Bash."), "{text}");
        assert_eq!(report(false, "", &[], Some("error.quotaOut")), (false, "The helper stopped: error.quotaOut.".into()));
        assert_eq!(report(true, "", &[], None), (false, "The helper stopped: it ended without a report.".into()));
    }
}

#[cfg(test)]
mod mixing_tests {
    use super::*;
    use crate::route::{Factor, PROFILES};

    const BOTH: &[Vendor] = &[Vendor::Claude, Vendor::Codex];
    fn neutral(_: &Profile) -> Factor {
        Factor::NEUTRAL
    }
    fn piece(job: &'static str, difficulty: &'static str, scope: &'static str) -> Piece {
        Piece { job, difficulty, scope, kind: "code" }
    }
    fn lead(vendor: Vendor) -> Profile {
        PROFILES.into_iter().filter(|p| p.vendor == vendor).max_by_key(|p| (p.iq, p.agent)).unwrap()
    }

    #[test]
    fn first_read_and_build_mix_each_lead_then_return_to_price() {
        for vendor in BOTH {
            for job in ["read", "build"] {
                let task = piece(job, "easy", "tight");
                let first = select(task, Some(lead(*vendor)), *vendor, &PROFILES, &[*vendor], &neutral, false).unwrap();
                assert_eq!(first.vendor, other(*vendor), "{vendor:?}/{job}");
                let next = select(task, Some(lead(*vendor)), *vendor, &PROFILES, BOTH, &neutral, false).unwrap();
                assert_eq!((next.model, next.effort), ("gpt-6.1-terra", "low"));
                let costly_other = |p: &Profile| Factor { m: if p.vendor == other(*vendor) { 10.0 } else { 1.0 }, ..Factor::NEUTRAL };
                assert_eq!(
                    select(task, Some(lead(*vendor)), *vendor, &PROFILES, &[*vendor], &costly_other, false).unwrap().vendor,
                    other(*vendor)
                );
            }
        }
    }

    #[test]
    fn unavailable_other_and_economy_keep_the_price_pick() {
        for vendor in BOTH {
            let only: Vec<_> = PROFILES.into_iter().filter(|p| p.vendor == *vendor).collect();
            for job in ["read", "build"] {
                for difficulty in crate::route::LEVELS {
                    let task = piece(job, difficulty, "tight");
                    // Candidates already exclude disconnected, billed or exhausted families at the engine boundary.
                    assert_eq!(
                        select(task, Some(lead(*vendor)), *vendor, &only, &[*vendor], &neutral, false),
                        select(task, Some(lead(*vendor)), *vendor, &only, BOTH, &neutral, false)
                    );
                    assert_eq!(
                        select(task, Some(lead(*vendor)), *vendor, &PROFILES, &[*vendor], &neutral, true),
                        select(task, Some(lead(*vendor)), *vendor, &PROFILES, BOTH, &neutral, true)
                    );
                }
            }
        }
    }

    #[test]
    fn reviews_always_prefer_the_other_maker_even_after_the_mix() {
        for vendor in BOTH {
            for makers in [&[*vendor][..], BOTH] {
                assert_eq!(
                    select(piece("review", "medium", "tight"), Some(lead(*vendor)), *vendor, &PROFILES, makers, &neutral, false)
                        .unwrap()
                        .vendor,
                    other(*vendor)
                );
            }
        }
    }

    // The previous picker is retained only as a test oracle for the report and unchanged cases.
    fn before(task: Piece, l: Profile, candidates: &[Profile], economy: bool) -> Option<Profile> {
        if task.job == "advise" {
            return None;
        }
        if task.job == "review" {
            let other = other(l.vendor);
            return profile(candidates, if candidates.iter().any(|p| p.vendor == other) { other } else { l.vendor }, economy);
        }
        let level = if economy { if task.difficulty == "hard" { "medium" } else { "easy" } } else { task.difficulty };
        let bar = if task.job == "read" { crate::route::bar("code", "easy", true) } else { crate::route::bar(task.kind, level, true) };
        let eligible: Vec<_> = candidates.iter().copied().filter(|p| p.iq >= bar.0 && p.agent >= bar.1).collect();
        let within: Vec<_> = eligible.iter().copied().filter(|p| p.iq <= l.iq && p.agent <= l.agent).collect();
        let pool = if task.job == "build" && !within.is_empty() { &within } else { &eligible };
        if task.job == "read" {
            pool.iter().min_by(|a, b| a.cost.total_cmp(&b.cost)).copied()
        } else {
            crate::route::choose_paced_scoped(task.kind, level, "machine", "tight", 1.0, true, pool, &neutral).map(|r| r.profile)
        }
    }

    #[test]
    fn picks_before_and_after_for_the_result_table() {
        let row = |p: Option<Profile>| p.map_or_else(|| "unavailable".to_string(), |p| format!("{} / {}", p.model, p.effort));
        println!("| Lead | Job | Difficulty | Scope | Connected | Before | After (first piece) | After (mixed) |");
        println!("| --- | --- | --- | --- | --- | --- | --- | --- |");
        for vendor in BOTH {
            let l = if *vendor == Vendor::Claude {
                PROFILES.into_iter().find(|p| p.model == "claude-opus-5-6" && p.effort == "xhigh").unwrap()
            } else {
                lead(*vendor)
            };
            for job in ["read", "build", "review", "advise"] {
                for difficulty in crate::route::LEVELS {
                    for scope in crate::route::SCOPES {
                        for connected in ["both", "lead only"] {
                            let candidates: Vec<_> = PROFILES.into_iter().filter(|p| connected == "both" || p.vendor == *vendor).collect();
                            let task = piece(job, difficulty, scope);
                            let old = before(task, l, &candidates, false);
                            let first = select(task, Some(l), *vendor, &candidates, &[*vendor], &neutral, false);
                            let mixed = select(task, Some(l), *vendor, &candidates, BOTH, &neutral, false);
                            if job != "advise" && (scope == "tight" || difficulty == "easy" || job != "build") {
                                assert_eq!(old, mixed, "{task:?}/{connected}");
                            }
                            println!(
                                "| {vendor:?} | {job} | {difficulty} | {scope} | {connected} | {} | {} | {} |",
                                row(old),
                                row(first),
                                row(mixed)
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn builds_stay_within_the_lead_when_it_can_do_the_piece_and_open_hard_reaches_expert() {
        for l in PROFILES {
            for kind in crate::route::KINDS {
                for difficulty in crate::route::LEVELS {
                    for scope in crate::route::SCOPES {
                        for economy in [false, true] {
                            let task = Piece { kind, ..piece("build", difficulty, scope) };
                            let within: Vec<_> = PROFILES.into_iter().filter(|p| p.iq <= l.iq && p.agent <= l.agent).collect();
                            let p = select(task, Some(l), l.vendor, &PROFILES, &[l.vendor], &neutral, economy).unwrap();
                            // The lead's level is the cap whenever a row inside it can do the piece; else a stronger row does it.
                            if select(task, Some(l), l.vendor, &within, &[l.vendor], &neutral, economy).is_some() {
                                assert!(p.iq <= l.iq && p.agent <= l.agent, "{task:?}: {l:?} -> {p:?}");
                            } else {
                                assert!(p.iq > l.iq || p.agent > l.agent, "{task:?}: {l:?} -> {p:?}");
                            }
                        }
                    }
                }
            }
        }
        let l = lead(Vendor::Claude);
        let tight = select(piece("build", "hard", "tight"), Some(l), l.vendor, &PROFILES, BOTH, &neutral, false).unwrap();
        let open = select(piece("build", "hard", "open"), Some(l), l.vendor, &PROFILES, BOTH, &neutral, false).unwrap();
        assert_eq!((tight.model, tight.effort), ("gpt-6.2-sol", "xhigh"));
        assert!(open.iq >= 53 && open.agent >= 48);
        // A well-defined medium piece runs on the smaller model; an open one gets the everyday model's bar, except in economy.
        let medium =
            |scope, economy| select(piece("build", "medium", scope), Some(l), l.vendor, &PROFILES, BOTH, &neutral, economy).unwrap();
        assert_eq!((medium("tight", false).model, medium("tight", false).effort), ("gpt-6.2-sol", "low"));
        assert_eq!((medium("open", false).model, medium("open", false).effort), ("gpt-6.2-sol", "xhigh"));
        assert_eq!(medium("open", true), medium("tight", true));
        assert_eq!(
            select(piece("build", "easy", "open"), Some(l), l.vendor, &PROFILES, BOTH, &neutral, false),
            select(piece("build", "easy", "tight"), Some(l), l.vendor, &PROFILES, BOTH, &neutral, false)
        );
        let capped = PROFILES.into_iter().find(|p| p.model == "gpt-6.1-terra" && p.effort == "medium").unwrap();
        let above =
            select(piece("build", "hard", "open"), Some(capped), capped.vendor, &PROFILES, &[capped.vendor], &neutral, false).unwrap();
        assert!(above.iq >= 53 && above.agent >= 48, "a piece above the lead still gets a model that can do it: {above:?}");
        let below_bar: Vec<_> =
            PROFILES.into_iter().filter(|p| p.vendor == Vendor::Claude && p.iq < 50 || p.vendor == Vendor::Codex).collect();
        assert_eq!(
            select(
                piece("build", "hard", "tight"),
                Some(lead(Vendor::Codex)),
                Vendor::Codex,
                &below_bar,
                &[Vendor::Codex],
                &neutral,
                false
            )
            .unwrap()
            .vendor,
            Vendor::Codex
        );
    }

    #[test]
    fn adviser_dominates_the_lead_respects_mix_and_quota_and_is_read_only() {
        let task = piece("advise", "easy", "tight");
        assert!(task.read_only());
        assert!(piece("read", "hard", "open").read_only());
        assert!(!piece("build", "hard", "open").read_only());
        assert!(!piece("review", "hard", "open").read_only());
        for vendor in BOTH {
            let l = PROFILES
                .into_iter()
                .find(|p| p.vendor == *vendor && p.effort == "medium" && matches!(p.model, "claude-sonnet-5-6" | "gpt-6.2-sol"))
                .unwrap();
            let p = select(task, Some(l), *vendor, &PROFILES, &[*vendor], &neutral, false).unwrap();
            assert_eq!(p.vendor, other(*vendor));
            assert!(p.iq >= 53 && p.agent >= 48 && p.iq >= l.iq && p.agent >= l.agent && (p.iq > l.iq || p.agent > l.agent));
        }
        let l = PROFILES.into_iter().find(|p| p.model == "gpt-6.1-terra" && p.effort == "low").unwrap();
        let cheaper = |p: &Profile| Factor { m: if p.model == "claude-opus-5-6" { 0.01 } else { 1.0 }, ..Factor::NEUTRAL };
        assert_eq!(select(task, Some(l), l.vendor, &PROFILES, BOTH, &cheaper, false).unwrap().model, "claude-opus-5-6");
        let expert = select(task, Some(l), l.vendor, &PROFILES, BOTH, &neutral, false).unwrap();
        let hard = select(task, Some(l), l.vendor, &PROFILES, BOTH, &neutral, true).unwrap();
        assert_eq!((expert.model, expert.effort), ("gpt-6.3-astra", "medium"));
        assert_eq!((hard.model, hard.effort), ("gpt-6.2-sol", "high"));
        let strongest = PROFILES.into_iter().max_by_key(|p| (p.iq, p.agent)).unwrap();
        assert!(select(task, Some(strongest), strongest.vendor, &PROFILES, BOTH, &neutral, false).is_none());
        assert!(select(task, None, Vendor::Claude, &PROFILES, BOTH, &neutral, false).is_none());
        let prompt = prompt(&json!({"job":"advise", "brief":"Why does the approach fail?"})).unwrap();
        for words in ["change no file", "approach you recommend", "main risk", "what to check", "1,200 characters"] {
            assert!(prompt.contains(words), "{words}");
        }
    }

    #[test]
    fn a_model_on_this_pc_reads_a_shorter_tool_and_names_the_ai_the_person_named() {
        let tuning = crate::model::Tuning {
            local: Some(crate::model::LocalRun { port: 1, context: 4096, name: "Qwen".into() }),
            ..Default::default()
        };
        let offered = Tools { helper: true, ..Default::default() };
        let Mcp::Answer(list) = mcp_with(&json!({"id":1,"method":"tools/list"}), offered, &tuning) else { panic!() };
        let tool = &list["result"]["tools"][0];
        assert!(
            tool.to_string().len() < json!({ "d": DESCRIPTION, "s": schema() }).to_string().len() * 2 / 3,
            "{}",
            tool.to_string().len()
        );
        for name in tool["inputSchema"]["properties"]["model"]["enum"].as_array().unwrap() {
            let (vendor, part) = named(&json!({ "model": name }), &format!("Ask {}, please", name.as_str().unwrap())).unwrap().unwrap();
            assert!(PROFILES.iter().any(|p| p.vendor == vendor && p.model.contains(part)), "{name} has no model");
        }

        for (model, asked, wanted) in [
            (" ", "Ask haiku", None),
            ("Haiku 5.5", "peça ao Haiku5", Some((Vendor::Claude, "-haiku-"))),
            ("opus", "Pergunta pro Claude", Some((Vendor::Claude, "-opus-"))),
            ("codex", "manda pro ChatGPT", Some((Vendor::Codex, ""))),
            ("claude", "Ask Claude Opus to review it", Some((Vendor::Claude, "-opus-"))),
            ("sonnet", "Try haiku/sonnet, then antigravity.", Some((Vendor::Claude, "-sonnet-"))),
            ("antigravity", "Try haiku/sonnet, then antigravity.", Some((Vendor::Gemini, ""))),
        ] {
            assert_eq!(named(&json!({ "model": model }), asked), Ok(wanted), "{model}");
        }
        // One it made up, and ones the person never asked for.
        for (model, asked) in [
            ("mistral", "Ask mistral"),
            ("codex", "Ask haiku"),
            ("haiku", "Ask Claude Opus to review it"),
            ("opus", "Fix the opuscule page"),
            ("opus", "Ask Codex to tidy CLAUDE.md and .claude/skills"),
            ("codex", "Ask haiku to read src/openai.ts"),
            ("codex", "Read OPENAI_API_KEY and refactor src/openai/ please"),
        ] {
            assert!(named(&json!({ "model": model }), asked).is_err(), "{model}");
        }

        // The forms a real model sent, none of which started a helper.
        let local_call = |sent: Value| local_call(sent, |name| name == "Tests");
        let brief = "Write the tests";
        for sent in [
            json!({ "to": "haiku", "title": "Tests", "job": "build", "brief": brief }),
            json!({ "to": "haiku", "title": "Tests", "job": "build", "tell": brief, "wait": true }),
            json!({ "to": "haiku", "title": "Tests", "job": "build", "tell": brief, "brief": " ", "model": "" }),
        ] {
            assert_eq!(local_call(sent), json!({ "model": "haiku", "title": "Tests", "job": "build", "brief": brief }));
        }
        assert_eq!(local_call(json!({ "to": "helper", "brief": brief })), json!({ "brief": brief }));
        assert_eq!(local_call(json!({ "to": "mistral", "brief": brief })), json!({ "model": "mistral", "brief": brief }));
        for control in [
            json!({ "to": "Tests", "answer": "Yes" }),
            json!({ "to": "Tests", "wait": true }),
            json!({ "to": "Tests", "tell": "Stop" }),
            json!({ "to": "Tests", "answer": "Yes", "brief": brief }),
        ] {
            assert_eq!(local_call(control.clone()), control);
        }
    }

    #[test]
    fn tool_guide_is_concrete_bounded_and_maker_neutral_in_both_transports() {
        assert!(DESCRIPTION.len() < 900, "{}", DESCRIPTION.len());
        for tool in [
            codex_tool(),
            match mcp(&json!({"id":1,"method":"tools/list"}), Tools { helper: true, ..Default::default() }) {
                Mcp::Answer(a) => a["result"]["tools"][0].clone(),
                _ => panic!(),
            },
        ] {
            let text = format!("{}{}", tool["description"], tool["inputSchema"]).to_lowercase();
            for name in [
                "claude",
                "anthropic",
                "codex",
                "openai",
                "chatgpt",
                "gemini",
                "google",
                "fable",
                "opus",
                "sonnet",
                "haiku",
                "gpt-",
                "astra",
                "terra",
                "luna",
            ] {
                assert!(!text.contains(name), "{name}");
            }
            assert_eq!(tool["inputSchema"]["properties"]["scope"]["default"], "tight");
            assert_eq!(tool["inputSchema"]["properties"]["job"]["enum"], json!(["read", "build", "review", "advise"]));
        }
        assert_eq!(Piece::of(&json!({"scope":"OPEN"})).scope, "tight");
        assert_eq!(Piece::of(&json!({"scope":"open"})).scope, "open");
    }
}

#[cfg(test)]
mod team_tests {
    use super::*;

    #[test]
    fn team_is_helper_only_and_uses_the_existing_reply_transport() {
        let tools = Tools { team: true, ..Default::default() };
        let Mcp::Answer(list) = mcp(&json!({"id":1,"method":"tools/list"}), tools) else { panic!() };
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 1);
        assert_eq!(list["result"]["tools"][0]["name"], TEAM_NAME);
        assert_eq!(team_codex_tool()["name"], TEAM_NAME);
        let call =
            json!({"id":2,"method":"tools/call","params":{"name":"team","arguments":{"do":"who"},"_meta":{"claudecode/toolUseId":"who"}}});
        assert!(matches!(mcp(&call, tools), Mcp::Call { tool: TEAM_NAME, id, .. } if id == "who"));
        assert!(matches!(mcp(&call, Tools { helper: true, ..Default::default() }), Mcp::Answer(_)));
        assert!(matches!(mcp(&json!({"id":3,"method":"tools/call","params":{"name":"helper"}}), tools), Mcp::Answer(_)));
    }

    #[test]
    fn team_roster_extracts_only_named_files_without_reading_them() {
        assert_eq!(
            brief_files("Change `engine/a.rs:12`, ui/b.ts and engine/a.rs. Keep https://example.test out. Read E:\\work\\config.toml."),
            ["engine/a.rs", "ui/b.ts", "E:\\work\\config.toml"]
        );
        assert_eq!(
            brief_files("Change Makefile and .gitignore. Also `scripts/check`, `./.env:2`, [.dockerignore], and Makefile."),
            ["Makefile", ".gitignore", "scripts/check", "./.env", ".dockerignore"]
        );
        assert_eq!(brief_files(",engine/a.rs; ;Makefile `..` ../ ./"), ["engine/a.rs", "Makefile"]);
        assert!(brief_files("Review the changes and report.").is_empty());
    }

    #[test]
    fn reviewers_judge_the_point_before_the_polish_and_builders_are_not_told_to() {
        for (input, team) in [(json!({"brief":"Check the film."}), true), (json!({"brief":"Check the film.","job":"review"}), false)] {
            let prompt = worker_prompt(&input, team).unwrap();
            let (at, brief) = (prompt.find(SUBSTANCE), prompt.find("Check the film"));
            assert!(at.is_some() && at < brief, "{prompt}");
        }
        for job in ["read", "build", "advise"] {
            assert!(!worker_prompt(&json!({"brief":"Do it.","job":job}), true).unwrap().contains(SUBSTANCE), "{job}");
        }
        // Task 454: the goal sentence and the review loop live in the team-work guide, which HELPERS names.
        let team = crate::guide::skill_body("team-work");
        assert!(HELPERS.contains("read the team-work guide"));
        assert!(
            team.contains("must get from the result") && team.contains("check the plan against that sentence before anything is built")
        );
        assert!(team.contains("give the sentence to every reviewer"));
        // Bench v13 (2026-11-12): the review saw rays covering the child's face and a voice slowed 0.8x afterwards, filed both as
        // optional, and the lead approved; the owner noticed both at once.
        assert!(SUBSTANCE.contains("never optional polish") && SUBSTANCE.contains("a safer known way"));
        assert!(team.contains("whatever severity the reviewer gave it"));
    }
}

#[cfg(test)]
mod schema_tests {
    use super::*;
    #[test]
    fn team_tool_schemas_have_no_top_level_composition() {
        let Mcp::Answer(list) = mcp(
            &json!({"id":1,"method":"tools/list"}),
            Tools {
                team: true,
                helper: true,
                browse: true,
                conversation: true,
                verify: true,
                map: true,
                progress: true,
                faber: true,
                views: true,
            },
        ) else {
            panic!()
        };
        for tool in list["result"]["tools"].as_array().unwrap().iter().chain([codex_tool(), team_codex_tool()].iter()) {
            for keyword in ["anyOf", "oneOf", "allOf"] {
                assert!(tool["inputSchema"].get(keyword).is_none(), "{}: {keyword}", tool["name"]);
            }
        }
        assert!(codex_tool()["inputSchema"].get("required").is_none());
    }
}

#[cfg(test)]
mod subagent_tests {
    use super::*;
    use crate::route::{Factor, PROFILES};

    fn opus_high() -> Profile {
        PROFILES.into_iter().find(|p| p.model == "claude-opus-5-6" && p.effort == "high").unwrap()
    }

    #[test]
    fn an_opus_leads_subagents_read_on_haiku_and_build_below_it() {
        let team = subagents(Some(opus_high()), Vendor::Claude, &PROFILES, &|_| Factor::NEUTRAL, false).unwrap();
        assert!(team.read.model.contains("haiku"), "{team:?}");
        let build =
            PROFILES.into_iter().find(|p| p.model == team.build.model && p.iq <= opus_high().iq && p.agent <= opus_high().agent).unwrap();
        assert_eq!(team.build.effort, None, "Claude Code takes no effort for its default subagent model");
        assert!(build.iq <= opus_high().iq && build.agent <= opus_high().agent, "{team:?}");
        assert!(PROFILES.iter().all(|p| p.vendor == Vendor::Claude || p.model != team.build.model), "never the other vendor");
        // Codex has one default for every spawned agent.
        let codex = subagents(None, Vendor::Codex, &PROFILES, &|_| Factor::NEUTRAL, false).unwrap();
        assert_eq!(codex.read, codex.build);
        assert!(codex.build.model.starts_with("gpt-"));
        assert_eq!(subagents(None, Vendor::Codex, &PROFILES[..14], &|_| Factor::NEUTRAL, false), None, "no model of that CLI");
    }

    #[test]
    fn a_call_starts_on_the_model_it_names_else_its_roles() {
        let run = |model: &str| crate::model::RunsOn { model: model.into(), effort: Some("low".into()) };
        let team = Subagents { read: run("claude-haiku-5-5"), build: run("claude-sonnet-5-6") };
        assert_eq!(team.of_call(&json!({"subagent_type":"Explore"})), Some(team.read.clone()));
        assert_eq!(team.of_call(&json!({"agent_type":"explorer"})), Some(team.read.clone()));
        assert_eq!(team.of_call(&json!({"subagent_type":"general-purpose"})), Some(team.build.clone()));
        assert_eq!(team.of_call(&json!({"model":"inherit"})), Some(team.build.clone()));
        assert_eq!(team.of_call(&json!({"model":"opus"})), Some(crate::model::RunsOn { model: "opus".into(), effort: None }));
        assert_eq!(team.of_call(&json!({"subagent_type":"my-reviewer"})), None, "a person's own agent may name its model");
        let agents = claude_agents(&team);
        assert_eq!(agents[READER]["model"], "claude-haiku-5-5");
        assert_eq!(agents[READER]["effort"], "low");
        assert!(agents[READER]["disallowedTools"].as_array().unwrap().contains(&json!("Edit")), "reading only");
    }
}
