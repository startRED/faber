//! Models that run on the person's own PC: the files they added, how each one runs, and how `llama-server` is started on one.
//! Faber never ships or downloads the engine: it uses the one the person points at, or the one LM Studio already installed.
//! Settings LM Studio kept for a model are read once, when the model is added, and never written back.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

pub const FILE: &str = "local-models.json";
pub const MAX_MODELS: usize = 30;
/// Below this an agent has no room for its instructions, its tools and one file.
pub const MIN_CONTEXT: u32 = 16_384;
const MAX_CONTEXT: u32 = 1_048_576;
const DEFAULT_CONTEXT: u32 = 65_536;
const SERVER: &str = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
/// What Faber sets by itself, never the person's extra words.
/// The last ones would give the server tools of its own, outside Faber's permissions.
const OWN_FLAGS: [&str; 18] = [
    "--host",
    "--port",
    "--api-key",
    "--api-key-file",
    "--alias",
    "-a",
    "--model",
    "-m",
    "--reuse-port",
    "--tools",
    "--agent",
    "-ag",
    "--ui-agent",
    "--mcp-servers-config",
    "--mcp-servers-json",
    "--ui-mcp-proxy",
    "--webui-mcp-proxy",
    "--allow-unauthenticated-tools",
];
const CACHE_TYPES: [&str; 5] = ["f32", "f16", "bf16", "q8_0", "q4_0"];

/// One model file and how it runs. A number left out is the engine's own choice.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LocalModel {
    /// What a conversation keeps: it stays when the person renames the model.
    pub id: String,
    pub name: String,
    pub file: PathBuf,
    pub context: u32,
    /// Conversations answered at the same time; they share the context.
    pub parallel: u32,
    /// The most tokens it thinks before it answers.
    pub thinking: Option<u32>,
    /// Minutes without a request before its memory is freed; 0 keeps it loaded.
    pub idle_minutes: u32,
    pub gpu_layers: Option<u32>,
    /// Layers whose experts stay on the processor (mixture-of-experts models).
    pub cpu_experts: Option<u32>,
    pub threads: Option<u32>,
    pub batch: Option<u32>,
    pub cache_k: Option<String>,
    pub cache_v: Option<String>,
    pub checkpoints: Option<u32>,
    /// Tokens guessed ahead by the model's own draft heads (MTP); 0 or none switches it off.
    pub draft: Option<u32>,
    pub temperature: Option<f32>,
    pub top_p: Option<f32>,
    pub top_k: Option<u32>,
    pub min_p: Option<f32>,
    pub repeat_penalty: Option<f32>,
    /// Anything else the engine takes, written as on its own command line.
    pub extra: String,
}

impl Default for LocalModel {
    fn default() -> Self {
        LocalModel {
            id: String::new(),
            name: String::new(),
            file: PathBuf::new(),
            context: DEFAULT_CONTEXT,
            parallel: 1,
            thinking: None,
            idle_minutes: 10,
            gpu_layers: None,
            cpu_experts: None,
            threads: None,
            batch: None,
            cache_k: None,
            cache_v: None,
            checkpoints: None,
            draft: None,
            temperature: None,
            top_p: None,
            top_k: None,
            min_p: None,
            repeat_penalty: None,
            extra: String::new(),
        }
    }
}

/// Everything saved: the models and, when the person chose one, the engine that runs them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LocalModels {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine: Option<PathBuf>,
    pub models: Vec<LocalModel>,
}

/// The program that runs a model, and the folders its libraries sit in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Runner {
    pub program: PathBuf,
    pub libraries: Vec<PathBuf>,
}

impl LocalModel {
    /// A new entry for `file`, named after it.
    pub fn of(file: &Path, id: String) -> LocalModel {
        LocalModel { id, name: shown_name(file), file: file.into(), ..Default::default() }
    }

    /// The error key of the first value the engine would refuse or that would leave the agent without room.
    pub fn checked(mut self) -> Result<LocalModel, &'static str> {
        self.name = self.name.trim().chars().take(60).collect();
        if self.id.is_empty() || self.name.is_empty() {
            return Err("error.localModel.name");
        }
        if !is_model(&self.file) {
            return Err("error.localModel.file");
        }
        let cache_ok = |kind: &Option<String>| kind.as_deref().is_none_or(|k| CACHE_TYPES.contains(&k));
        let share_ok = |v: Option<f32>| v.is_none_or(|v| (0.0..=1.0).contains(&v));
        let fits = (MIN_CONTEXT..=MAX_CONTEXT).contains(&self.context)
            && (1..=8).contains(&self.parallel)
            && self.threads.is_none_or(|n| (1..=256).contains(&n))
            && self.batch.is_none_or(|n| (32..=8192).contains(&n))
            && self.checkpoints.is_none_or(|n| n <= 128)
            && self.draft.is_none_or(|n| n <= 16)
            && self.idle_minutes <= 1440
            && self.temperature.is_none_or(|v| (0.0..=2.0).contains(&v))
            && self.repeat_penalty.is_none_or(|v| (0.5..=2.0).contains(&v))
            && share_ok(self.top_p)
            && share_ok(self.min_p)
            && cache_ok(&self.cache_k)
            && cache_ok(&self.cache_v);
        if !fits {
            return Err("error.localModel.value");
        }
        // Where it listens, its key and its name are Faber's: another address would open the model to the network.
        // The engine reads `--api_key` as `--api-key`.
        let kept = |word: &String| OWN_FLAGS.contains(&word.split('=').next().unwrap_or_default().replace('_', "-").as_str());
        if self.extra.len() > 2000 || self.words().iter().any(kept) { Err("error.localModel.extra") } else { Ok(self) }
    }

    /// The command line of `llama-server` for this model, on this PC only. The key travels in the environment
    /// (`environment`), where a list of processes does not show it.
    pub fn arguments(&self, port: u16) -> Vec<String> {
        let mut args: Vec<String> = ["--alias", &self.id, "--host", "127.0.0.1", "--jinja", "--no-ui"].map(String::from).into();
        let mut set = |flag: &str, value: Option<String>| {
            if let Some(value) = value {
                args.extend([flag.to_string(), value]);
            }
        };
        let number = |n: Option<u32>| n.map(|n| n.to_string());
        let share = |n: Option<f32>| n.map(|n| n.to_string());
        set("--model", Some(self.file.to_string_lossy().into_owned()));
        set("--port", Some(port.to_string()));
        set("--ctx-size", Some(self.context.to_string()));
        set("--parallel", Some(self.parallel.to_string()));
        set("--reasoning-budget", number(self.thinking));
        set("--sleep-idle-seconds", (self.idle_minutes > 0).then(|| (self.idle_minutes * 60).to_string()));
        set("--gpu-layers", number(self.gpu_layers));
        set("--n-cpu-moe", number(self.cpu_experts));
        set("--threads", number(self.threads));
        set("--batch-size", number(self.batch));
        set("--ubatch-size", number(self.batch));
        set("--cache-type-k", self.cache_k.clone());
        set("--cache-type-v", self.cache_v.clone());
        set("--ctx-checkpoints", number(self.checkpoints));
        if let Some(tokens) = self.draft.filter(|n| *n > 0) {
            set("--spec-type", Some("draft-mtp".into()));
            set("--spec-draft-n-max", Some(tokens.to_string()));
        }
        set("--temp", share(self.temperature));
        set("--top-p", share(self.top_p));
        set("--top-k", number(self.top_k));
        set("--min-p", share(self.min_p));
        set("--repeat-penalty", share(self.repeat_penalty));
        if self.parallel > 1 {
            // Without it each conversation gets a fraction of the context instead of sharing the whole.
            args.push("--kv-unified".into());
        }
        // Last, so the person's own words win over the fields.
        args.extend(self.words());
        args
    }

    /// `extra` cut into words, a quoted one kept whole.
    fn words(&self) -> Vec<String> {
        let mut words = vec![];
        let (mut word, mut quoted, mut open) = (String::new(), false, false);
        for c in self.extra.chars() {
            match c {
                '"' => (quoted, open) = (!quoted, true),
                c if c.is_whitespace() && !quoted => {
                    if std::mem::take(&mut open) {
                        words.push(std::mem::take(&mut word));
                    }
                }
                c => {
                    word.push(c);
                    open = true;
                }
            }
        }
        if open {
            words.push(word);
        }
        words
    }
}

/// What the server's process gets on top of Faber's environment: its key and the folders of its libraries.
pub fn environment(runner: &Runner, key: &str, path: Option<OsString>) -> Vec<(&'static str, Option<OsString>)> {
    let folders = runner.libraries.iter().cloned().chain(path.iter().flat_map(std::env::split_paths));
    let mut out = vec![("LLAMA_API_KEY", Some(key.into()))];
    if let Ok(joined) = std::env::join_paths(folders) {
        out.push(("PATH", Some(joined)));
    }
    out
}

/// What the agent's process gets so that its requests go to the server on `port`. The token is always set: with the address
/// alone the CLI would send the person's own sign-in there. `direct` is what the person already keeps away from their proxy: the
/// CLI has no exception for this PC, so a proxy would read the whole conversation.
pub fn agent_environment(model: &LocalModel, port: u16, key: &str, direct: Option<OsString>) -> Vec<(&'static str, Option<OsString>)> {
    let direct = direct.filter(|d| !d.is_empty()).map_or_else(
        || "127.0.0.1".into(),
        |mut d| {
            d.push(",127.0.0.1");
            d
        },
    );
    let mut out: Vec<(&'static str, Option<OsString>)> = vec![
        ("ANTHROPIC_BASE_URL", Some(format!("http://127.0.0.1:{port}").into())),
        ("ANTHROPIC_AUTH_TOKEN", Some(key.into())),
        // Unset, a key the CLI saved for a paid account would travel beside the token.
        ("ANTHROPIC_API_KEY", Some(key.into())),
        ("NO_PROXY", Some(direct.clone())),
        ("no_proxy", Some(direct)),
        // The CLI's own configuration may name another address or provider: here they do not count (checked 2026-12-22).
        ("CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST", Some("1".into())),
        ("CLAUDE_CODE_MAX_CONTEXT_TOKENS", Some(model.context.to_string().into())),
        ("CLAUDE_CODE_ATTRIBUTION_HEADER", Some("0".into())),
        ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", Some("1".into())),
        // The first read of a long conversation takes minutes on a home PC.
        ("API_TIMEOUT_MS", Some("3600000".into())),
        // Tools found on demand need the maker's own servers.
        ("ENABLE_TOOL_SEARCH", Some("false".into())),
    ];
    // Each of these sends the conversation somewhere else, or something of the person's to the server.
    let elsewhere = [
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
        "CLAUDE_CODE_USE_MANTLE",
        "CLAUDE_CODE_USE_ANTHROPIC_AWS",
        "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
        "CLAUDE_CODE_USE_GATEWAY",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "ANTHROPIC_CUSTOM_HEADERS",
        "ANTHROPIC_UNIX_SOCKET",
    ];
    out.extend(elsewhere.map(|name| (name, None)));
    // Every family name the CLI may reach for by itself is this same model.
    for family in ["ANTHROPIC_DEFAULT_HAIKU_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL"] {
        out.push((family, Some(model.id.clone().into())));
    }
    out
}

/// A file `llama-server` can open: GGUF, the first part when the model is split, and not the add-on that only reads pictures.
pub fn is_model(file: &Path) -> bool {
    let name = file.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    name.ends_with(".gguf") && !name.starts_with("mmproj") && part_of(&name).is_none_or(|part| part == 1) && file.is_file()
}

/// Whether the person pointed at the engine itself.
pub fn is_engine(program: &Path) -> bool {
    program.is_file() && program.file_name().is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case(SERVER))
}

/// Which part of a split model a file name is: 2 for `x-00002-of-00003.gguf`.
fn part_of(name: &str) -> Option<u32> {
    let (rest, total) = name.strip_suffix(".gguf")?.rsplit_once("-of-")?;
    let digits = |s: &str| s.len() == 5 && s.bytes().all(|b| b.is_ascii_digit());
    let part = rest.rsplit_once('-')?.1;
    (digits(total) && digits(part)).then(|| part.parse().ok()).flatten()
}

/// The file's name without its extension, its part numbers and how it was compressed.
fn shown_name(file: &Path) -> String {
    let name = file.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let whole = match part_of(&format!("{}.gguf", name.to_lowercase())) {
        Some(_) => &name[..name.len() - "-00001-of-00002".len()],
        None => &name,
    };
    let bare = whole.rsplit_once("-UD-").or_else(|| whole.rsplit_once("-Q")).map_or(whole, |(name, _)| name);
    // A changed model keeps the original's file name: its folder says which one it is.
    let changed = file.ancestors().skip(1).take(3).filter_map(|dir| dir.file_name()).map(|dir| dir.to_string_lossy());
    let changed = changed.map(|dir| dir.to_lowercase()).any(|dir| dir.contains("abliterated"));
    if changed && !bare.to_lowercase().contains("abliterated") { format!("{bare} abliterated") } else { bare.to_string() }
}

/// LM Studio's own folders under `home`: the app of today keeps its settings one level deeper than the older one.
fn lm_studio(home: &Path) -> [PathBuf; 2] {
    let root = home.join(".lmstudio");
    [root.join("apps").join("bionic").join(".internal"), root.join(".internal")]
}

/// The models LM Studio downloaded, one path per model.
pub fn found(home: &Path) -> Vec<PathBuf> {
    let folders = |dir: &Path| {
        let mut list: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
        list.sort();
        list
    };
    let models = home.join(".lmstudio").join("models");
    folders(&models)
        .iter()
        .flat_map(|publisher| folders(publisher))
        .flat_map(|repository| folders(&repository))
        .filter(|file| is_model(file))
        .take(MAX_MODELS)
        .collect()
}

/// `llama-server` on this PC: the person's choice, else the newest one LM Studio installed (its NVIDIA build first), else
/// none. Only names and folders are read; nothing runs.
pub fn runner(chosen: Option<&Path>, home: &Path) -> Option<Runner> {
    if let Some(program) = chosen {
        let folder = program.parent()?.to_path_buf();
        return is_engine(program).then(|| Runner { program: program.into(), libraries: libraries(&folder) });
    }
    let backends = home.join(".lmstudio").join("extensions").join("backends");
    let mut best: Option<((u8, Vec<u32>), PathBuf)> = None;
    for folder in std::fs::read_dir(&backends).into_iter().flatten().flatten().map(|e| e.path()) {
        let name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        if !name.starts_with("llama.cpp-") || !folder.join(SERVER).is_file() {
            continue;
        }
        let version = name.rsplit('-').next().unwrap_or_default().split('.').filter_map(|n| n.parse().ok()).collect();
        // A build for a graphics card this PC lacks would not start: LM Studio only downloads the ones that fit, plus these.
        let kind = match () {
            _ if name.contains("cuda13") => 4,
            _ if name.contains("cuda12") => 3,
            _ if name.contains("cuda") || name.contains("rocm") || name.contains("metal") => 2,
            _ if name.contains("vulkan") => 1,
            _ => 0,
        };
        if best.as_ref().is_none_or(|(rank, _)| (kind, &version) > (rank.0, &rank.1)) {
            best = Some(((kind, version), folder));
        }
    }
    let folder = best?.1;
    Some(Runner { program: folder.join(SERVER), libraries: libraries(&folder) })
}

/// The engine's own folder and, for LM Studio's, the one of the graphics libraries its manifest names.
fn libraries(folder: &Path) -> Vec<PathBuf> {
    let manifest = std::fs::read(folder.join("backend-manifest.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    let vendor = folder.parent().map(|dir| dir.join("vendor"));
    let named = manifest.iter().flat_map(|m| m["vendor_lib_package_names"].as_array().into_iter().flatten()).filter_map(Value::as_str);
    named
        // A name from a file is one folder name, never a path.
        .filter(|name| !name.contains(['/', '\\', ':']) && !name.starts_with('.'))
        .filter_map(|name| Some(vendor.as_ref()?.join(name)))
        .filter(|dir| dir.is_dir())
        .chain([folder.to_path_buf()])
        .collect()
}

/// `model` with what LM Studio keeps for the same file. Its settings file sits at the model's own place in its library
/// (`publisher/repository/file.gguf.json`), so a model kept in another folder is matched by those three names.
pub fn imported(mut model: LocalModel, home: &Path) -> (LocalModel, bool) {
    let Some(name) = model.file.file_name().map(|n| n.to_string_lossy().into_owned()) else { return (model, false) };
    let above: Vec<String> =
        model.file.ancestors().skip(1).filter_map(|d| d.file_name()).map(|d| d.to_string_lossy().into_owned()).collect();
    for internal in lm_studio(home) {
        let root = internal.join("user-concrete-model-default-config");
        for repository in above.windows(2) {
            let saved = root.join(&repository[1]).join(&repository[0]).join(format!("{name}.json"));
            let Some(kept) = read(&saved) else { continue };
            // The context LM Studio fits by itself is an app setting, not one of the model's.
            if let Some(least) = read(&internal.join("settings.json")).and_then(|s| whole(&s["localModels"]["autoFitMinContextLength"])) {
                model.context = least.clamp(MIN_CONTEXT, MAX_CONTEXT);
            }
            for part in ["load", "operation"] {
                for field in kept[part]["fields"].as_array().into_iter().flatten() {
                    // One value outside Faber's limits stays behind; the others still come.
                    let mut with = model.clone();
                    apply(&mut with, field["key"].as_str().unwrap_or_default(), &field["value"]);
                    if with.clone().checked().is_ok() {
                        model = with;
                    }
                }
            }
            return (model, true);
        }
    }
    (model, false)
}

fn read(file: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

fn whole(value: &Value) -> Option<u32> {
    value.as_f64().filter(|n| (0.0..=f64::from(u32::MAX)).contains(n)).map(|n| n as u32)
}

/// One field of LM Studio's. A switchable one is `{ "checked": bool, "value": x }`; unchecked is "the engine's choice".
fn apply(model: &mut LocalModel, key: &str, value: &Value) {
    let value = match value.get("checked") {
        Some(on) if on.as_bool() == Some(true) => &value["value"],
        Some(_) => return,
        None => value,
    };
    let share = value.as_f64().map(|n| n as f32);
    let text = || value.as_str().map(String::from);
    match key {
        "llm.load.contextLength" => model.context = whole(value).unwrap_or(model.context).max(MIN_CONTEXT),
        "llm.load.numParallelSessions" => model.parallel = whole(value).unwrap_or(1).clamp(1, 8),
        "llm.load.llama.cpuThreadPoolSize" => model.threads = whole(value),
        "llm.load.llama.physicalBatchSize" => model.batch = whole(value),
        "llm.load.llama.contextCheckpoints" => model.checkpoints = whole(value),
        "llm.load.llama.kCacheQuantizationType" => model.cache_k = text(),
        "llm.load.llama.vCacheQuantizationType" => model.cache_v = text(),
        "llm.load.llama.speculativeDecoding.draftMtp" => {
            model.draft = (value.as_bool() == Some(true)).then(|| model.draft.filter(|n| *n > 0).unwrap_or(3));
        }
        "llm.load.llama.speculativeDecoding.draftMaxTokens" if model.draft.is_some() => model.draft = whole(value),
        "llm.prediction.reasoning.budgetTokens" => model.thinking = whole(value),
        "llm.prediction.temperature" => model.temperature = share,
        "llm.prediction.topPSampling" => model.top_p = share,
        "llm.prediction.topKSampling" => model.top_k = whole(value),
        "llm.prediction.minPSampling" => model.min_p = share,
        "llm.prediction.repeatPenalty" => model.repeat_penalty = share,
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn write(file: &Path, text: &str) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    fn after<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
        args.iter().position(|a| a == flag).map(|at| args[at + 1].as_str())
    }

    #[test]
    fn lm_studio_settings_come_along_and_become_the_engine_s_flags() {
        let home = tempfile::tempdir().unwrap();
        // The model sits outside LM Studio's library, one folder deeper than there.
        let file = home.path().join("disk/maker/Big-abliterated-GGUF/Q4/Big-UD-Q4_K_S-00001-of-00002.gguf");
        write(&file, "");
        let internal = home.path().join(".lmstudio/apps/bionic/.internal");
        write(&internal.join("settings.json"), r#"{"localModels":{"autoFitMinContextLength":65536}}"#);
        let kept = json!({ "operation": { "fields": [{ "key": "llm.prediction.reasoning.budgetTokens", "value": { "checked": true, "value": 2048 } }] },
            "load": { "fields": [
                { "key": "llm.load.llama.cpuThreadPoolSize", "value": 8 },
                { "key": "llm.load.numParallelSessions", "value": 2 },
                { "key": "llm.load.llama.kCacheQuantizationType", "value": { "checked": true, "value": "q8_0" } },
                { "key": "llm.load.llama.vCacheQuantizationType", "value": { "checked": false, "value": "q4_0" } },
                { "key": "llm.load.llama.speculativeDecoding.draftMtp", "value": true },
                { "key": "llm.load.llama.speculativeDecoding.draftMaxTokens", "value": 3 },
                { "key": "llm.load.llama.physicalBatchSize", "value": 1_000_000 },
                { "key": "llm.load.something.new", "value": 1 } ] } });
        let saved = internal.join("user-concrete-model-default-config/maker/Big-abliterated-GGUF/Big-UD-Q4_K_S-00001-of-00002.gguf.json");
        write(&saved, &kept.to_string());

        let (model, came) = imported(LocalModel::of(&file, "one".into()), home.path());
        assert!(came);
        assert_eq!(model.name, "Big abliterated");
        let model = model.checked().unwrap();
        let args = model.arguments(4000);
        for (flag, value) in [
            ("--ctx-size", "65536"),
            ("--threads", "8"),
            ("--parallel", "2"),
            ("--cache-type-k", "q8_0"),
            ("--reasoning-budget", "2048"),
            ("--spec-type", "draft-mtp"),
            ("--spec-draft-n-max", "3"),
            ("--host", "127.0.0.1"),
        ] {
            assert_eq!(after(&args, flag), Some(value), "{flag}");
        }
        assert_eq!(after(&args, "--cache-type-v"), None, "a switch left off is the engine's own choice");
        assert_eq!(after(&args, "--batch-size"), None, "a value outside the limits stays behind alone");
    }

    #[test]
    fn the_key_is_never_on_the_command_line_and_the_sign_in_never_leaves() {
        let runner = Runner { program: "x/llama-server".into(), libraries: vec!["x".into()] };
        let model = LocalModel::default();
        assert!(!model.arguments(1).iter().any(|a| a.contains("secret")));
        assert!(environment(&runner, "secret", None).contains(&("LLAMA_API_KEY", Some("secret".into()))));
        let agent = agent_environment(&model, 4000, "secret", Some("intranet".into()));
        // The address without a token would send the person's own sign-in to the local server.
        assert!(agent.contains(&("ANTHROPIC_BASE_URL", Some("http://127.0.0.1:4000".into()))));
        assert!(agent.contains(&("ANTHROPIC_AUTH_TOKEN", Some("secret".into()))));
        assert!(agent.contains(&("ANTHROPIC_API_KEY", Some("secret".into()))), "a saved key would travel beside the token");
        // Nor the conversation through a proxy or to another provider the person's environment names.
        assert!(agent.contains(&("NO_PROXY", Some("intranet,127.0.0.1".into()))));
        assert!(agent_environment(&model, 4000, "secret", None).contains(&("no_proxy", Some("127.0.0.1".into()))));
        for name in ["CLAUDE_CODE_USE_GATEWAY", "CLAUDE_CODE_USE_BEDROCK", "ANTHROPIC_CUSTOM_HEADERS"] {
            assert!(agent.contains(&(name, None)), "{name}");
        }
    }

    #[test]
    fn only_a_model_s_first_part_is_offered() {
        let home = tempfile::tempdir().unwrap();
        let folder = home.path().join(".lmstudio/models/maker/model");
        for name in ["a-00001-of-00002.gguf", "a-00002-of-00002.gguf", "mmproj-F16.gguf", "b-Q8_0.gguf", "readme.md"] {
            write(&folder.join(name), "");
        }
        let names: Vec<String> = found(home.path()).iter().map(|f| f.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["a-00001-of-00002.gguf", "b-Q8_0.gguf"]);
    }

    #[test]
    fn the_newest_engine_for_the_graphics_card_wins_with_its_libraries() {
        let home = tempfile::tempdir().unwrap();
        let backends = home.path().join(".lmstudio/extensions/backends");
        for name in [
            "llama.cpp-win-x86_64-avx2-9.9.9",
            "llama.cpp-win-x86_64-nvidia-cuda13-avx2-2.9.0",
            "llama.cpp-win-x86_64-nvidia-cuda13-avx2-2.10.0",
        ] {
            write(&backends.join(name).join(SERVER), "");
        }
        let newest = backends.join("llama.cpp-win-x86_64-nvidia-cuda13-avx2-2.10.0");
        write(&newest.join("backend-manifest.json"), r#"{"vendor_lib_package_names":["cuda13-v1","../../outside"]}"#);
        std::fs::create_dir_all(backends.join("vendor/cuda13-v1")).unwrap();
        let found = runner(None, home.path()).unwrap();
        assert_eq!(found, Runner { program: newest.join(SERVER), libraries: vec![backends.join("vendor").join("cuda13-v1"), newest] });
        assert_eq!(runner(Some(&home.path().join("gone.exe")), home.path()), None, "a chosen engine that left is not replaced in silence");
        let other = home.path().join("other.exe");
        write(&other, "");
        assert_eq!(runner(Some(&other), home.path()), None, "a changed file cannot name another program");
    }

    #[test]
    fn a_value_the_engine_would_refuse_is_named_before_it_starts() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("m.gguf");
        std::fs::write(&file, "").unwrap();
        let good = LocalModel::of(&file, "one".into());
        assert!(good.clone().checked().is_ok());
        assert_eq!(LocalModel { context: 2048, ..good.clone() }.checked(), Err("error.localModel.value"));
        assert_eq!(LocalModel { cache_k: Some("q8_0 --host 0.0.0.0".into()), ..good.clone() }.checked(), Err("error.localModel.value"));
        let extra = |text: &str| LocalModel { extra: text.into(), ..good.clone() };
        let args = extra(r#"--moe-cache 4 --chat-template-file "C:/my files/t.jinja" --prefix """#).checked().unwrap().arguments(4000);
        assert_eq!(args[args.len() - 6..], ["--moe-cache", "4", "--chat-template-file", "C:/my files/t.jinja", "--prefix", ""]);
        // Its address, its key and its files stay Faber's, however they are written.
        for own in [
            "--host 0.0.0.0",
            "--threads 4 --host=0.0.0.0",
            r#""--port" 80"#,
            "--api_key x",
            "-m other.gguf",
            "--mcp-servers-config x.json",
        ] {
            assert_eq!(extra(own).checked(), Err("error.localModel.extra"), "{own}");
        }
        assert_eq!(LocalModel { file: dir.path().join("gone.gguf"), ..good }.checked(), Err("error.localModel.file"));
    }
}
