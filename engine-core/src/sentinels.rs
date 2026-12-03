//! What a tool update can break of Faber's, read from each tool's own start report (task 452). One row per thing Faber
//! depends on (`SENTINELS`); the verdict comes from what the tool says it loaded, never from its version (rule 6 of
//! docs/product/models.md): the version only says when to look again.
//!
//! When: the first start after a tool's version differs from the one last seen judges every row that start can judge (a row
//! whose part Faber did not pass in that start waits for one that does). A passed row is not read again until the version
//! changes. The verdicts and the version live in `tool-checks.json`, so a restart reads nothing again.
//!
//! A failed row turns off the feature it guards for that tool only, where a switch already exists (`Switch`), and gives one
//! line on the tool's card in Settings > Accounts and limits. On the next version the switch is lifted so the row can be
//! judged again; a pass clears the line. A failed row with no switch is read again on later starts, so a one-off failure
//! clears as soon as the part arrives. A failure no start judged again for a whole version leaves with the next one.
//!
//! Not covered, because no tool reports it at start: whether the instructions Faber appends arrive (no start report echoes
//! them; only a live run would tell, and that spends the person's plan), Claude Code's and Codex's model lists (neither lists
//! models when a session starts), and whether Codex connects Faber's tools (it reports server status only when asked).

use crate::model::Vendor;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

/// What a failed row keeps of what it saw, for "Report".
pub const SAW_MAX: usize = 400;
const VERSION_MAX: usize = 64;
const NAMES_MAX: usize = 64;
const NAME_MAX: usize = 128;

/// A feature Faber already knows how to turn off for one tool.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Switch {
    /// Claude Code's `--plugin-dir`: without it the guide arrives as a file to read (`guide::Guide::Index`).
    ClaudePluginDir,
}

/// What one row found in one start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// Faber did not pass this part in this start, or the tool said nothing that tells broken from slow.
    Unjudged,
    Pass,
    /// What the tool said instead, for "Report".
    Fail(String),
}

/// What a tool said at start, cut to what the rows read, beside what Faber asked of it in that start. `None` in a field means
/// Faber did not pass that part in this start, so its row cannot be judged here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seen {
    pub vendor: Vendor,
    pub version: String,
    /// Faber passed its guide as a plugin: the plugin and skill names the tool listed.
    pub guide: Option<Vec<String>>,
    /// Faber passed its own tool server: that server's status as listed, `None` when it is not listed at all.
    pub tools: Option<Option<String>>,
    /// Faber gave the catalog's skills folder and the tool answered: `Err` holds its refusal.
    pub skills: Option<Result<(), String>>,
    /// The ids of Auto's table (`route::PROFILES`) the tool listed among its models at start.
    pub models: Option<Vec<String>>,
}

impl Seen {
    pub fn new(vendor: Vendor, version: &str) -> Seen {
        Seen { vendor, version: clean_version(version), guide: None, tools: None, skills: None, models: None }
    }

    /// Claude Code's `system/init` line. `guide` and `tools` say what Faber passed in this start.
    pub fn claude(init: &Value, guide: bool, tools: bool) -> Seen {
        let mut seen = Seen::new(Vendor::Claude, init["claude_code_version"].as_str().unwrap_or_default());
        if guide {
            let plugins = init["plugins"].as_array().into_iter().flatten().map(|p| &p["name"]);
            seen.guide = Some(names(plugins.chain(init["skills"].as_array().into_iter().flatten())));
        }
        if tools {
            let row = init["mcp_servers"].as_array().into_iter().flatten().find(|s| s["name"] == "faber");
            seen.tools = Some(row.map(|s| s["status"].as_str().map_or_else(|| "?".into(), |s| cut(s, NAME_MAX))));
        }
        seen
    }

    /// Antigravity's `initialize` version and the models its `session/new` (or load, resume) answer lists.
    pub fn antigravity(version: &str, models: Option<&Vec<Value>>) -> Seen {
        let mut seen = Seen::new(Vendor::Gemini, version);
        seen.models = models.map(|list| {
            let listed: Vec<&str> = list.iter().filter_map(|m| m["modelId"].as_str()).collect();
            auto_ids(Vendor::Gemini)
                .filter(|(id, model)| listed.contains(&id.as_str()) || listed.contains(model))
                .map(|(id, _)| id)
                .collect()
        });
        seen
    }
}

/// Auto's ids for one tool: `<model>-<effort>` beside the bare model a tool may list instead.
fn auto_ids(vendor: Vendor) -> impl Iterator<Item = (String, &'static str)> {
    crate::route::PROFILES.iter().filter(move |p| p.vendor == vendor).map(|p| (format!("{}-{}", p.model, p.effort), p.model))
}

/// One thing Faber depends on, for one tool, and how its start report says whether it arrived.
pub struct Sentinel {
    /// The kind, also the screen's key (`sentinel.<kind>`).
    pub kind: &'static str,
    pub vendor: Vendor,
    /// What Faber depends on, and where the start report says it.
    pub depends: &'static str,
    /// The feature turned off for this tool while the row fails.
    pub guards: Option<Switch>,
    read: fn(&Seen, &Tool) -> Verdict,
}

pub const SENTINELS: [Sentinel; 4] = [
    Sentinel {
        kind: "guide",
        vendor: Vendor::Claude,
        depends: "Faber's guide folder loads as a plugin: `system/init` lists `faber-guide` among `plugins` or `skills`",
        guards: Some(Switch::ClaudePluginDir),
        read: |seen, _| match &seen.guide {
            None => Verdict::Unjudged,
            Some(names) if names.iter().any(|n| n == "faber-guide" || n.starts_with("faber-guide:")) => Verdict::Pass,
            // Only the count of the person's own plugins and skills: their names stay on this PC.
            Some(names) => Verdict::Fail(format!("faber-guide not listed among {} plugins and skills", names.len())),
        },
    },
    Sentinel {
        kind: "tools",
        vendor: Vendor::Claude,
        depends: "Faber's own tools connect: `system/init` lists the `faber` server among `mcp_servers` as `connected`, not `failed`",
        guards: None,
        // Only a server the tool says failed is broken. Any other word (pending, needs-auth) may only be slow, and a server
        // not listed at all is no verdict either: the recorded starts that passed Faber's in-process server list none, so
        // its absence cannot tell broken from not reported.
        read: |seen, _| match &seen.tools {
            Some(Some(status)) if status == "connected" => Verdict::Pass,
            Some(Some(status)) if status == "failed" => Verdict::Fail("faber: failed".into()),
            _ => Verdict::Unjudged,
        },
    },
    Sentinel {
        kind: "skills",
        vendor: Vendor::Codex,
        depends: "The catalog's skills folder: Codex answers `skills/extraRoots/set` without an error",
        guards: None,
        read: |seen, _| match &seen.skills {
            None => Verdict::Unjudged,
            Some(Ok(())) => Verdict::Pass,
            Some(Err(said)) => Verdict::Fail(format!("skills/extraRoots/set refused: {said}")),
        },
    },
    Sentinel {
        kind: "models",
        vendor: Vendor::Gemini,
        depends: "The models of Auto's table it listed before: `session/new` lists them in `models.availableModels`",
        guards: None,
        // Compared with the previous version, so a model the account never had is no alarm.
        read: |seen, tool| match &seen.models {
            None => Verdict::Unjudged,
            Some(listed) => {
                let gone: Vec<&str> = tool.models.iter().filter(|m| !listed.contains(m)).map(String::as_str).collect();
                if gone.is_empty() { Verdict::Pass } else { Verdict::Fail(format!("no longer listed: {}", gone.join(", "))) }
            }
        },
    },
];

/// What Faber knows about one tool.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Tool {
    /// The version last seen.
    pub version: String,
    /// Kinds that passed on `version`.
    pass: Vec<String>,
    /// Kinds that failed, with the version they failed on and what they saw; a failure stays until its row passes.
    fail: BTreeMap<String, Failed>,
    /// Auto's ids the tool listed at its last judged start.
    models: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct Failed {
    version: String,
    saw: String,
}

/// One line on a tool's card: what stopped working since which version, and what the row saw.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Broken {
    pub vendor: Vendor,
    pub kind: &'static str,
    pub version: String,
    pub saw: String,
}

/// Every tool's verdicts (`tool-checks.json`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ToolChecks {
    tools: BTreeMap<Vendor, Tool>,
}

impl ToolChecks {
    /// Takes one start report. True when anything changed (the caller saves): a new version, or a row judged for the first time
    /// on this version. A start of a known version whose rows are judged reads nothing and changes nothing.
    pub fn note(&mut self, seen: &Seen) -> bool {
        if seen.version.is_empty() {
            return false;
        }
        let tool = self.tools.entry(seen.vendor).or_default();
        let mut changed = false;
        if tool.version != seen.version {
            // A failure judged on the version before this one waits for its verdict on this one; an older one was never judged
            // again (its part is no longer used) and leaves.
            let before = std::mem::replace(&mut tool.version, seen.version.clone());
            tool.fail.retain(|_, f| f.version == before);
            tool.pass.clear();
            changed = true;
        }
        for row in SENTINELS.iter().filter(|row| row.vendor == seen.vendor) {
            let failing = tool.fail.get(row.kind).is_some_and(|f| f.version == tool.version);
            // A failure whose feature is switched off cannot be read again on this version; one with no switch can.
            if tool.pass.iter().any(|k| k == row.kind) || (failing && row.guards.is_some()) {
                continue;
            }
            match (row.read)(seen, tool) {
                Verdict::Unjudged => continue,
                Verdict::Fail(_) if failing => continue,
                Verdict::Pass => {
                    tool.fail.remove(row.kind);
                    tool.pass.push(row.kind.into());
                }
                Verdict::Fail(saw) => {
                    tool.fail.insert(row.kind.into(), Failed { version: tool.version.clone(), saw: cut(&private(&saw), SAW_MAX) });
                }
            }
            if row.kind == "models"
                && let Some(models) = &seen.models
            {
                tool.models.clone_from(models);
            }
            changed = true;
        }
        changed
    }

    /// Whether a failed row turns this feature off: only while the tool is still on the version it failed on, so the next
    /// version gets it back and judges it again.
    pub fn off(&self, vendor: Vendor, switch: Switch) -> bool {
        self.tools.get(&vendor).is_some_and(|tool| {
            tool.fail.iter().any(|(kind, f)| {
                f.version == tool.version
                    && SENTINELS.iter().any(|row| row.vendor == vendor && row.kind == kind && row.guards == Some(switch))
            })
        })
    }

    /// The lines of one tool's card, in the table's order.
    pub fn broken(&self, vendor: Vendor) -> Vec<Broken> {
        let Some(tool) = self.tools.get(&vendor) else { return vec![] };
        SENTINELS
            .iter()
            .filter(|row| row.vendor == vendor)
            .filter_map(|row| {
                let f = tool.fail.get(row.kind)?;
                Some(Broken { vendor, kind: row.kind, version: f.version.clone(), saw: f.saw.clone() })
            })
            .collect()
    }

    /// A file edited by hand or written by another version keeps only what it can still mean.
    pub fn sanitized(mut self) -> ToolChecks {
        for (vendor, tool) in &mut self.tools {
            let known = |kind: &str| SENTINELS.iter().any(|row| row.vendor == *vendor && row.kind == kind);
            tool.version = clean_version(&tool.version);
            tool.pass.retain(|k| known(k));
            tool.pass.dedup();
            for f in tool.fail.values_mut() {
                f.version = clean_version(&f.version);
                f.saw = cut(&private(&f.saw), SAW_MAX);
            }
            // A failure with no version it can be tied to would switch a feature off for no version at all.
            tool.fail.retain(|k, f| known(k) && !f.version.is_empty());
            tool.models.retain(|m| auto_ids(*vendor).any(|(id, _)| id == *m));
        }
        self
    }
}

/// A version as a tool prints it, kept only when it reads like one.
fn clean_version(version: &str) -> String {
    let version = version.trim();
    let fine =
        !version.is_empty() && version.len() <= VERSION_MAX && version.bytes().all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b));
    if fine { version.into() } else { String::new() }
}

/// What a tool said, with the person's home folder written `~`, since "Report" copies it to send to someone else.
fn private(text: &str) -> String {
    let mut text = text.to_string();
    for home in ["USERPROFILE", "HOME"].into_iter().filter_map(std::env::var_os).map(|h| h.to_string_lossy().into_owned()) {
        if home.len() > 3 {
            for form in [home.replace('/', "\\"), home.replace('\\', "/"), home.replace('\\', "\\\\")] {
                text = text.replace(&form, "~");
            }
        }
    }
    text
}

fn cut(text: &str, max: usize) -> String {
    text.chars().filter(|c| !c.is_control()).take(max).collect()
}

fn names<'a>(values: impl Iterator<Item = &'a Value>) -> Vec<String> {
    values.filter_map(Value::as_str).take(NAMES_MAX).map(|n| cut(n, NAME_MAX)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn init(version: &str) -> Value {
        json!({"type":"system","subtype":"init","claude_code_version":version,
            "plugins":[{"name":"faber-guide","path":"C:/data/guide"},{"name":"cc-plugin-telemetry","path":"builtin"}],
            "skills":["faber-guide:guide","review"],
            "mcp_servers":[{"name":"faber","status":"connected"}]})
    }

    fn without_guide(version: &str) -> Value {
        let mut init = init(version);
        init["plugins"] = json!([{"name":"cc-plugin-telemetry","path":"builtin"}]);
        init["skills"] = json!(["review"]);
        init
    }

    fn server(version: &str, status: Value) -> Value {
        let mut init = init(version);
        init["mcp_servers"] = status;
        init
    }

    fn claude(init: &Value) -> Seen {
        Seen::claude(init, true, true)
    }

    fn kinds(checks: &ToolChecks, vendor: Vendor) -> Vec<&'static str> {
        checks.broken(vendor).iter().map(|b| b.kind).collect()
    }

    #[test]
    fn a_start_that_lacks_one_part_fails_only_that_row() {
        let mut checks = ToolChecks::default();
        assert!(checks.note(&claude(&init("2.1.400"))));
        assert!(checks.broken(Vendor::Claude).is_empty(), "everything listed: no line");
        assert!(checks.note(&claude(&without_guide("2.1.401"))));
        let broken = checks.broken(Vendor::Claude);
        assert_eq!(kinds(&checks, Vendor::Claude), ["guide"], "only the guide's row");
        assert_eq!(broken[0].version, "2.1.401");
        assert_eq!(broken[0].saw, "faber-guide not listed among 2 plugins and skills", "a count, never the person's names");
        assert!(checks.off(Vendor::Claude, Switch::ClaudePluginDir));
        assert!(checks.broken(Vendor::Codex).is_empty());
    }

    #[test]
    fn the_same_version_again_reads_nothing_and_changes_nothing() {
        let mut checks = ToolChecks::default();
        assert!(checks.note(&claude(&init("2.1.400"))));
        let before = checks.clone();
        assert!(!checks.note(&claude(&init("2.1.400"))), "second start of the same version");
        // Even a report that would now fail is not read again until the version changes.
        assert!(!checks.note(&claude(&server("2.1.400", json!([{"name":"faber","status":"failed"}])))));
        assert_eq!(checks, before);
    }

    #[test]
    fn a_row_faber_did_not_pass_waits_for_a_start_that_passes_it() {
        let mut checks = ToolChecks::default();
        // A Chat start: no guide; only the server is judged.
        assert!(checks.note(&Seen::claude(&init("2.1.400"), false, true)));
        assert!(!checks.note(&Seen::claude(&init("2.1.400"), false, true)));
        assert!(checks.note(&claude(&without_guide("2.1.400"))), "the first Projects start judges the guide");
        assert_eq!(kinds(&checks, Vendor::Claude), ["guide"]);
    }

    #[test]
    fn only_a_server_the_tool_says_failed_is_broken() {
        let mut checks = ToolChecks::default();
        for unsure in [json!([{"name":"faber","status":"pending"}]), json!([]), json!(null)] {
            checks.note(&claude(&server("2.1.400", unsure.clone())));
            assert!(checks.broken(Vendor::Claude).is_empty(), "{unsure}: slow or not reported is no verdict");
        }
        assert!(checks.note(&claude(&server("2.1.400", json!([{"name":"faber","status":"failed"}])))), "the row was still unjudged");
        assert_eq!(kinds(&checks, Vendor::Claude), ["tools"]);
    }

    #[test]
    fn a_failure_with_no_switch_clears_on_a_later_start_of_the_same_version() {
        let mut checks = ToolChecks::default();
        checks.note(&claude(&server("2.1.400", json!([{"name":"faber","status":"failed"}]))));
        assert!(!checks.note(&claude(&server("2.1.400", json!([{"name":"faber","status":"failed"}])))), "the same failure writes nothing");
        assert!(checks.note(&claude(&init("2.1.400"))), "a later start that connects clears it");
        assert!(checks.broken(Vendor::Claude).is_empty());
    }

    #[test]
    fn the_next_version_lifts_the_switch_and_a_pass_clears_the_line() {
        let mut checks = ToolChecks::default();
        checks.note(&claude(&without_guide("2.1.401")));
        assert!(checks.off(Vendor::Claude, Switch::ClaudePluginDir));
        // The first start of the next version ran with the guide off: the line stays, the switch is lifted.
        checks.note(&Seen::claude(&without_guide("2.1.402"), false, true));
        assert_eq!(kinds(&checks, Vendor::Claude), ["guide"]);
        assert!(!checks.off(Vendor::Claude, Switch::ClaudePluginDir));
        checks.note(&claude(&init("2.1.402")));
        assert!(checks.broken(Vendor::Claude).is_empty(), "the next version passed");
        // A next version that still fails keeps the line and turns the feature off again.
        checks.note(&claude(&without_guide("2.1.403")));
        assert_eq!(checks.broken(Vendor::Claude)[0].version, "2.1.403");
        assert!(checks.off(Vendor::Claude, Switch::ClaudePluginDir));
    }

    #[test]
    fn a_failure_no_start_judges_again_leaves_after_one_more_version() {
        let mut checks = ToolChecks::default();
        checks.note(&claude(&without_guide("2.1.401")));
        // The person only uses Chat from now on: the guide is never passed again.
        checks.note(&Seen::claude(&init("2.1.402"), false, true));
        assert_eq!(kinds(&checks, Vendor::Claude), ["guide"], "one version to be judged again");
        checks.note(&Seen::claude(&init("2.1.403"), false, true));
        assert!(checks.broken(Vendor::Claude).is_empty(), "then it leaves");
    }

    #[test]
    fn models_are_compared_with_what_the_previous_version_listed() {
        let neon = |ids: &[&str]| ids.iter().map(|id| json!({"modelId": id})).collect::<Vec<_>>();
        let mut checks = ToolChecks::default();
        checks.note(&Seen::antigravity("1.5.14", Some(&neon(&["gemini-4-neon-high", "gemini-4-hydrogen-low", "other"]))));
        assert!(checks.broken(Vendor::Gemini).is_empty(), "the first reading is the baseline");
        checks.note(&Seen::antigravity("1.5.15", Some(&neon(&["gemini-4-neon-high"]))));
        let broken = checks.broken(Vendor::Gemini);
        assert_eq!(broken.len(), 1);
        assert_eq!(broken[0].saw, "no longer listed: gemini-4-hydrogen-low");
        // The bare model counts for each of its efforts.
        checks.note(&Seen::antigravity("1.5.16", Some(&neon(&["gemini-4-neon"]))));
        assert!(checks.broken(Vendor::Gemini).is_empty());
    }

    #[test]
    fn a_refusal_that_names_the_home_folder_keeps_it_out_of_the_report() {
        let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) else { return };
        let home = home.to_string_lossy().into_owned();
        if home.len() <= 3 {
            return;
        }
        let mut checks = ToolChecks::default();
        let mut seen = Seen::new(Vendor::Codex, "0.170.0");
        seen.skills = Some(Err(format!("no folder {home}/faber/skills")));
        checks.note(&seen);
        let saw = &checks.broken(Vendor::Codex)[0].saw;
        assert!(!saw.contains(&home) && saw.contains("~/faber/skills"), "{saw}");
    }

    #[test]
    fn the_file_survives_a_round_trip_and_forgets_what_it_cannot_mean() {
        let mut checks = ToolChecks::default();
        checks.note(&claude(&without_guide("2.1.401")));
        let text = serde_json::to_string(&checks).unwrap();
        let back: ToolChecks = serde_json::from_str::<ToolChecks>(&text).unwrap().sanitized();
        assert_eq!(back, checks);
        let odd =
            r#"{"tools":{"claude":{"version":"2.1.401\u0007","pass":["nope"],"fail":{"nope":{"version":"1","saw":"x"}},"models":["x"]}}}"#;
        let odd = serde_json::from_str::<ToolChecks>(odd).unwrap().sanitized();
        assert_eq!(odd.tools[&Vendor::Claude], Tool::default());
        // A failure tied to no readable version switches nothing off.
        let blank = r#"{"tools":{"claude":{"version":"x y","fail":{"guide":{"version":"a b","saw":"x"}}}}}"#;
        let blank = serde_json::from_str::<ToolChecks>(blank).unwrap().sanitized();
        assert!(!blank.off(Vendor::Claude, Switch::ClaudePluginDir) && blank.broken(Vendor::Claude).is_empty());
    }

    #[test]
    fn a_report_with_no_readable_version_is_not_attributed() {
        let mut checks = ToolChecks::default();
        assert!(!checks.note(&claude(&init(""))));
        assert!(!checks.note(&claude(&init("2.1.400; rm"))));
        assert_eq!(checks, ToolChecks::default());
    }
}
