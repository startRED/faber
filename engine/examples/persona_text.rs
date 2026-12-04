//! Prints the words each CLI gets from Faber for a new Chat conversation, as JSON, the way the drivers build them:
//! `{"version", "claude", "codex", "languages": {"<code>": {"claude", "codex"}}, "lead"}`, the top level for a screen that
//! follows the system and one entry per language chosen for the screen. `lead` is what a project's own lead gets (task 454):
//! `{"claude", "codex", "agy", "index", "guides": {"<name>": "<SKILL.md>"}}`, where `index` is the line that points Codex
//! and Antigravity to the guide folder, with `@GUIDE@` standing for that folder. `scripts/persona-eval.mjs` reads it, so
//! the evaluation sends what Faber sends.
//!
//!     node scripts/cargo.mjs run -q -p faber-engine --example persona_text

use faber_engine::claude::{ClaudeLaunch, claude_args};
use faber_engine::codex::{CodexThread, thread_params};
use faber_engine::guide::{Guide, Language, ORIGINAL_SKILLS, skill_file};
use faber_engine::helper::{Helper, Tools};
use faber_engine::model::{Area, Permissions, Tuning};
use serde_json::{Value, json};

fn words(language: Option<&str>) -> Value {
    let tuning = Tuning { language: language.map(String::from), ..Default::default() };
    let launch = ClaudeLaunch {
        faber: false,
        subagents: None,
        temporary: false,
        area: Area::Chat,
        model: None,
        effort: None,
        resume: None,
        user_hooks: false,
        permissions: Permissions::Ask,
        instructions: None,
        user_name: None,
        research: None,
        group_instructions: None,
        flags: Default::default(),
        tuning: tuning.clone(),
        helper: Default::default(),
        browse: false,
        conversations: false,
        leads: false,
        verify: false,
        progress: false,
        tools: Default::default(),
    };
    let args = claude_args(&launch);
    let claude = args[args.iter().position(|a| a == "--append-system-prompt").expect("the persona is appended") + 1].clone();
    let thread = CodexThread {
        faber: false,
        subagents: None,
        temporary: false,
        title: None,
        cwd: ".".into(),
        model: None,
        effort: None,
        resume: None,
        instructions: None,
        user_name: None,
        research: None,
        group_instructions: None,
        permissions: Permissions::Ask,
        leave_plan: false,
        tuning,
        helper: Default::default(),
        browse: false,
        conversations: false,
        leads: false,
        verify: false,
        progress: false,
    };
    let (_, params) = thread_params(Area::Chat, &thread);
    let codex = params["developerInstructions"].as_str().expect("the persona is the developer instructions").to_string();
    json!({ "claude": claude, "codex": codex })
}

/// What a project's own lead gets: the team, helper, offer and closing-box rules, with no verify tool (the evaluation runs
/// the CLIs without Faber's tools, so the words name none it lacks).
fn lead() -> Value {
    let launch = ClaudeLaunch {
        faber: false,
        subagents: None,
        temporary: false,
        area: Area::Project,
        model: None,
        effort: None,
        resume: None,
        user_hooks: false,
        permissions: Permissions::Ask,
        instructions: None,
        user_name: None,
        research: None,
        group_instructions: None,
        flags: Default::default(),
        tuning: Tuning::default(),
        helper: Helper::Offers,
        browse: false,
        conversations: true,
        leads: true,
        verify: false,
        progress: true,
        tools: Default::default(),
    };
    let args = claude_args(&launch);
    let claude = args[args.iter().position(|a| a == "--append-system-prompt").expect("the persona is appended") + 1].clone();
    let thread = CodexThread {
        faber: false,
        subagents: None,
        temporary: false,
        title: None,
        cwd: ".".into(),
        model: None,
        effort: None,
        resume: None,
        instructions: None,
        user_name: None,
        research: None,
        group_instructions: None,
        permissions: Permissions::Ask,
        leave_plan: false,
        tuning: Tuning::default(),
        helper: Helper::Offers,
        browse: false,
        conversations: true,
        leads: true,
        verify: false,
        progress: true,
    };
    let (_, params) = thread_params(Area::Project, &thread);
    let codex = params["developerInstructions"].as_str().expect("the persona is the developer instructions").to_string();
    let persona =
        faber_engine::persona::persona(&faber_engine::persona::PersonaInput { name: None, tuning: &Tuning::default(), research: None });
    let tools = Tools { helper: true, progress: true, conversation: true, ..Default::default() };
    let first = faber_engine::agy::session::first_turn_text(Some(&persona), Some("faber"), &tools, true, false, "@REQUEST@");
    let agy = first.strip_suffix("\n\nUser request:\n@REQUEST@").unwrap_or(&first).to_string();
    let index = Guide::Index { dir: "@GUIDE@".into(), language: Language::En }.note().expect("an index line");
    let mut guides: serde_json::Map<String, Value> =
        ORIGINAL_SKILLS.iter().map(|(name, text)| (name.to_string(), json!(text.replace("\r\n", "\n")))).collect();
    // The guide to Faber itself sits in the same folder, so the eval's folder matches what a session is handed.
    guides.insert("guide".into(), json!(skill_file(Language::En)));
    json!({ "claude": claude, "codex": codex, "agy": agy, "index": index, "guides": guides })
}

fn main() {
    let mut out = words(None);
    out["version"] = json!(faber_engine::persona::VERSION);
    let languages: serde_json::Map<String, Value> =
        ["en", "pt-BR", "es", "fr", "de"].into_iter().map(|code| (code.to_string(), words(Some(code)))).collect();
    out["languages"] = Value::Object(languages);
    out["lead"] = lead();
    println!("{out}");
}
