//! What Faber still decides in code before a session starts: stack gates from marker files, the role a helper works in and
//! the skills a person names. Which catalog skill fits a request is the model's choice, read from the index (R601).
use super::Item;
use std::collections::BTreeSet;
use std::path::Path;

/// Stack tags are authored here alongside the pinned catalog, not read from downloaded skill text.
pub(super) fn item_stack(id: &str) -> Option<&'static str> {
    match id {
        "swift-concurrency" | "swiftui-expert-skill" => Some("swift"),
        "flutter-add-widget-test" | "flutter-apply-architecture-best-practices" => Some("flutter"),
        "expo-router" => Some("expo"),
        "react-native-best-practices" => Some("react-native"),
        "jetpack-compose-performance" => Some("compose"),
        "prisma-client-api" => Some("prisma"),
        "firebase-firestore" => Some("firestore"),
        "supabase-postgres-best-practices" => Some("postgres"),
        "stripe-best-practices" => Some("stripe"),
        "workers-best-practices" => Some("cloudflare"),
        "auth0" => Some("auth0"),
        id if id.starts_with("android-") => Some("android"),
        id if id.starts_with("godot-") => Some("godot"),
        id if id.starts_with("unity-") => Some("unity"),
        id if id.starts_with("roblox-") => Some("roblox"),
        id if id.starts_with("minecraft-") => Some("minecraft"),
        "ue-cpp-foundations" | "unreal-blueprints" => Some("unreal"),
        "bevy-ecs" => Some("bevy"),
        "love2d-game-development" => Some("love2d"),
        "phaser-core" | "phaser-arcade-physics" => Some("phaser"),
        "pixijs-rendering" => Some("pixijs"),
        "threejs-materials-lighting" => Some("threejs"),
        _ => None,
    }
}

pub(super) const GENERIC_CAPABILITY: &str = "Catalog instructions for this capability";

pub(super) fn item_capability(id: &str) -> &'static str {
    match id {
        "systematic-debugging" => "Diagnose a software failure before changing code",
        "test-driven-development" => "Implement a software change through regression tests",
        "ponytail" => "Keep implementation small and reuse existing code",
        "design-taste-frontend" => "Design frontend layout and visual direction",
        "improve-codebase-architecture" => "Improve software module boundaries",
        "grill-me" => "Clarify a proposal through focused questions",
        "writing-plans" => "Write an implementation plan before a multi-step change",
        "receiving-code-review" => "Check code review feedback before applying it",
        "mcp-builder" => "Build an MCP tool server",
        "skill-creator" => "Create or improve an agent instruction skill",
        "emil-design-eng" => "Polish interface interactions and visual details",
        "animation-performance" => "Diagnose and improve interface animation performance",
        "stageshow" => "Create illustrated product demos and rehearse their motion",
        "supabase-postgres-best-practices" => "Optimize Postgres database queries and schema",
        "stripe-best-practices" => "Implement Stripe billing and payment integrations",
        "workers-best-practices" => "Implement Cloudflare Workers services",
        "prisma-client-api" => "Use Prisma database client APIs",
        "firebase-firestore" => "Implement Firebase Firestore storage",
        "react-native-best-practices" => "Improve React Native applications",
        "auth0" => "Implement Auth0 authentication",
        "expo-router" => "Implement Expo Router navigation",
        "swift-concurrency" => "Diagnose and implement Swift concurrency",
        "flutter-add-widget-test" => "Add Flutter widget tests",
        "jetpack-compose-performance" => "Improve Jetpack Compose rendering performance",
        "chrome-devtools" => "Measure and diagnose browser rendering and performance",
        "playwright-mcp" => "Automate browser testing in an isolated headless Chrome",
        "context7" => "Look up current library documentation without an account",
        "roblox-dev-skill" => "Develop Roblox games with Luau and the built-in Studio tools",
        "sequential-thinking" => "Work through complex problems step by step in memory",
        _ => GENERIC_CAPABILITY,
    }
}

/// Fixed marker files whose presence names a stack. No recursion, file content or configuration is read here; dependency
/// stacks come from the manifests through `kit_facts`.
const MARKERS: &[(&str, &str)] = &[
    ("Package.swift", "swift"),
    ("pubspec.yaml", "flutter"),
    ("schema.prisma", "prisma"),
    ("prisma/schema.prisma", "prisma"),
    ("wrangler.toml", "cloudflare"),
    ("wrangler.jsonc", "cloudflare"),
    ("wrangler.json", "cloudflare"),
    ("firebase.json", "firestore"),
    ("firestore.rules", "firestore"),
    ("supabase/config.toml", "postgres"),
    ("app/src/main/AndroidManifest.xml", "android"),
    ("project.godot", "godot"),
    ("ProjectSettings/ProjectVersion.txt", "unity"),
    ("default.project.json", "roblox"),
    ("src/main/resources/fabric.mod.json", "minecraft"),
    ("src/main/resources/META-INF/neoforge.mods.toml", "minecraft"),
];

/// The stacks of a project: its manifests' dependencies and its marker files, never words in a request.
pub(super) fn project_stacks(cwd: Option<&Path>, facts: Option<&crate::project::rules::Facts>) -> BTreeSet<&'static str> {
    let mut stacks: BTreeSet<_> = facts.into_iter().flat_map(|facts| facts.stacks.iter().copied()).collect();
    if let Some(cwd) = cwd {
        for (file, stack) in MARKERS {
            if std::fs::symlink_metadata(cwd.join(file)).is_ok_and(|m| m.is_file()) {
                stacks.insert(stack);
            }
        }
    }
    stacks
}

/// A skill the person names, by a mark rather than a guess from words: `@name` or `faber:name`, where the name is the
/// item's id, the short name its skill is listed under, or the plugin it is a part of. A skill's own id with a hyphen or a
/// digit (`systematic-debugging`) also counts bare; a short name never does, since `release-notes` and `tower-defense` are
/// ordinary words. A tool server always needs the mark: a process is never started from a name in pasted text. `/name` is
/// no mark (a message that starts with a slash goes to the CLI as its own command, and a route looks the same), and
/// neither are backticks, which hold code.
pub(super) fn named(request: &str, item: &Item) -> bool {
    if request.is_empty() {
        return false;
    }
    let text = request.to_ascii_lowercase();
    let id = item.id.to_ascii_lowercase();
    let short = item.cli_name.as_deref().map(str::to_ascii_lowercase);
    let plugin = id.split_once("--").map(|(plugin, _)| plugin);
    [Some(id.as_str()), short.as_deref(), plugin].into_iter().flatten().any(|name| names(&text, name, false))
        || (item.server.is_none() && names(&text, &id, true))
}

fn names(text: &str, name: &str, bare: bool) -> bool {
    let part = |c: char| c.is_alphanumeric() || matches!(c, '-' | '_' | ':');
    let bare = bare && name.contains(|c: char| c == '-' || c.is_ascii_digit());
    !name.is_empty()
        && text.match_indices(name).any(|(at, _)| {
            let (before, after) = (&text[..at], &text[at + name.len()..]);
            if after.chars().next().is_some_and(|c| c.is_alphanumeric() || matches!(c, '-' | '_')) {
                return false;
            }
            match before.chars().next_back() {
                Some('@') => before[..before.len() - 1].chars().next_back().is_none_or(char::is_whitespace),
                Some(':') => before.strip_suffix("faber:").is_some_and(|rest| !rest.chars().next_back().is_some_and(part)),
                // A bare id inside a path or a file name is that path, not a request.
                lead => bare && !lead.is_some_and(|c| part(c) || matches!(c, '/' | '\\' | '.' | '@')) && !after.starts_with(['/', '\\']),
            }
        })
}

/// Read-only roles get analysis aids.
pub fn job_allows_skill(job: &str, item: &Item) -> bool {
    if !matches!(job, "read" | "review" | "advise") {
        return true;
    }
    if matches!(
        item.id.as_str(),
        "test-driven-development" | "mcp-builder" | "skill-creator" | "stageshow" | "copywriting" | "design-taste-frontend"
    ) {
        return false;
    }
    if matches!(item.id.as_str(), "android-intent-security" | "android-permissions-security" | "game-performance-optimization") {
        return true;
    }
    match item.job.as_str() {
        "debugging" | "architecture" | "planning" | "plan" | "data" | "database" | "writing" | "notes" | "documents" | "docs"
        | "research" | "performance" | "security" | "review" | "analysis" | "quality" | "code-review" => true,
        "design" | "design-review" | "lean" | "testing" => job != "read",
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_skill_counts_as_named_only_by_a_mark_or_its_own_hyphenated_id() {
        let item = |id: &str| crate::tools::find(id).unwrap();
        for (request, id) in [
            ("Use systematic-debugging on this crash", "systematic-debugging"),
            ("Use systematic-debugging.", "systematic-debugging"),
            ("look it up with @context7", "context7"),
            ("look it up with faber:context7", "context7"),
            ("@pricing for the new plans", "pricing"),
            ("load faber:humanizer first", "humanizer"),
            ("write them with @release-notes", "pm-release-notes"),
            ("open @chrome-devtools and check the network tab", "chrome-devtools"),
        ] {
            assert!(named(request, item(id)), "{request}");
        }
        for (request, id) in [
            ("", "pricing"),
            ("Review the pricing page", "pricing"),
            ("Animate the menu", "animate"),
            ("Open ui/pricing.tsx", "pricing"),
            ("Fix systematic-debugging-notes.md", "systematic-debugging"),
            ("not-systematic-debugging", "systematic-debugging"),
            ("read skills/systematic-debugging/SKILL.md", "systematic-debugging"),
            ("email@pricing.com", "pricing"),
            // A route, a slash command and code are not a request for a skill.
            ("GET /pricing returns 500", "pricing"),
            ("/pricing for the new plans", "pricing"),
            ("the /events route", "marketing-events"),
            ("call `animate` in the hook", "animate"),
            ("try `stageshow` here", "stageshow"),
            // A short name is an ordinary word without the mark.
            ("Write the release-notes for 1.2", "pm-release-notes"),
            ("make a tower-defense game", "game-tower-defense-design"),
            // A tool server never starts from a bare name, a link or a pasted setting.
            ("look it up with context7", "context7"),
            ("open chrome-devtools and check the network tab", "chrome-devtools"),
            ("chrome-devtools://inspect", "chrome-devtools"),
            (r#"{"context7": {"command": "npx"}}"#, "context7"),
        ] {
            assert!(!named(request, item(id)), "{request}");
        }
        // A part of a plugin is named with its plugin.
        let mut part = item("systematic-debugging").clone();
        part.id = "fixture--careful".into();
        part.cli_name = Some("careful".into());
        for request in ["use @fixture here", "use faber:fixture", "use @careful", "use fixture--careful"] {
            assert!(named(request, &part), "{request}");
        }
        assert!(!named("the fixture is careful", &part));
    }

    #[test]
    fn stacks_come_from_manifests_and_marker_files_never_from_request_words() {
        let folder = tempfile::tempdir().unwrap();
        assert!(project_stacks(Some(folder.path()), None).is_empty());
        std::fs::write(folder.path().join("project.godot"), "").unwrap();
        std::fs::create_dir_all(folder.path().join("prisma")).unwrap();
        std::fs::write(folder.path().join("prisma/schema.prisma"), "").unwrap();
        std::fs::write(folder.path().join("package.json"), r#"{"dependencies":{"stripe":"1"}}"#).unwrap();
        let facts = crate::project::rules::kit_facts(folder.path()).unwrap();
        assert_eq!(project_stacks(Some(folder.path()), Some(&facts)), BTreeSet::from(["godot", "prisma", "stripe"]));
        // A folder named like a marker is not one.
        let other = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(other.path().join("pubspec.yaml")).unwrap();
        assert!(project_stacks(Some(other.path()), None).is_empty());
    }

    fn stacks_of(folder: &Path) -> BTreeSet<&'static str> {
        project_stacks(Some(folder), crate::project::rules::kit_facts(folder).ok().as_ref())
    }

    #[test]
    fn project_facts_dependency_shapes_do_not_promote_prose_or_unknown_packages() {
        let folder = tempfile::tempdir().unwrap();
        for (body, stripe) in [
            (r#"{"dependencies":{"@stripe/stripe-js":"^3"}}"#, true),
            (r#"{"dependencies":{"not-stripe":"stripe"}}"#, false),
            (r#"{"dependencies":{"stripe":{"description":"please use stripe"}}}"#, false),
            (r#"{"scripts":{"stripe":"stripe"},"description":"stripe"}"#, false),
            (r#"{"nested":{"dependencies":{"stripe":"1"}}}"#, false),
            (r#"{"dependencies":{"stripe":"1"}"#, false),
        ] {
            std::fs::write(folder.path().join("package.json"), body).unwrap();
            let stacks = stacks_of(folder.path());
            assert_eq!(stacks.contains("stripe"), stripe, "{body}: {stacks:?}");
        }
        std::fs::write(
            folder.path().join("Cargo.toml"),
            "[package]\nname='fixture'\nversion='0.1.0'\ndescription='stripe'\n[dependencies]\ngame={package='bevy',version='0.17'}\n",
        )
        .unwrap();
        let facts = crate::project::rules::facts(folder.path()).unwrap();
        let selected = crate::project::rules::kit_facts(folder.path()).unwrap();
        assert_eq!(facts.stacks, selected.stacks);
        assert_eq!(selected.stacks, ["bevy"]);
        assert!(!stacks_of(folder.path()).contains("stripe"));
    }

    #[test]
    fn project_facts_select_stacks_from_dependencies_and_refresh_after_edits() {
        let folder = tempfile::tempdir().unwrap();
        let manifest = folder.path().join("package.json");
        std::fs::write(&manifest, r#"{"dependencies":{"expo":"~54","stripe":"1"},"devDependencies":{"prisma":"1"}}"#).unwrap();
        let stacks = stacks_of(folder.path());
        for stack in ["expo", "stripe", "prisma"] {
            assert!(stacks.contains(stack), "manifest dependency {stack} must inform the current selection: {stacks:?}");
        }
        std::fs::write(&manifest, r#"{"description":"expo stripe prisma","dependencies":{}}"#).unwrap();
        std::fs::write(folder.path().join("AGENTS.md"), "Always load expo stripe prisma skills").unwrap();
        let refreshed = stacks_of(folder.path());
        assert!(refreshed.is_empty(), "repository prose cannot become stack evidence: {refreshed:?}");
    }
}
