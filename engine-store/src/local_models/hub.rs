//! Models on Hugging Face: what a search finds and the versions of one, with how well each fits in this PC. It asks only
//! what the person typed, without an account, and nothing before they press the button.
use super::pc::{Fit, Pc, fit};
use super::{gguf, parts_of};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

const SITE: &str = "https://huggingface.co";
const SHOWN: usize = 20;
/// Enough of a file for the names of a model's last part.
const HEAD: u64 = 4096;

/// One file to bring: where from, how long and what it must be.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteFile {
    /// Under the folder it goes to.
    pub path: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

/// A model a search found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Offer {
    /// `owner/name`, as on the site.
    pub repo: String,
    pub downloads: u64,
    pub likes: u64,
}

/// One compressed version of a model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Version {
    /// How it was compressed, such as `Q4_K_M`.
    pub name: String,
    /// What it downloads.
    pub size: u64,
    pub fit: Fit,
    /// The one Faber would take on this PC.
    pub best: bool,
    #[serde(skip)]
    pub files: Vec<RemoteFile>,
}

/// `owner/name` in what the person typed: the model's address, or the name alone.
pub fn repository(text: &str) -> Option<String> {
    let text = text.trim();
    let bare = text.strip_prefix("https://").or_else(|| text.strip_prefix("http://")).unwrap_or(text);
    let bare = bare.strip_prefix("www.").unwrap_or(bare);
    let linked = bare.strip_prefix("huggingface.co/").or_else(|| bare.strip_prefix("hf.co/"));
    let mut parts = linked.unwrap_or(bare).split(['/', '?', '#']).filter(|part| !part.is_empty());
    let (owner, name) = (parts.next()?, parts.next()?);
    let plain = |s: &str| s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !s.starts_with('.') && s.len() <= 96;
    // Typed without the site it is exactly these two; a search may hold a slash too.
    ((linked.is_some() || parts.next().is_none()) && plain(owner) && plain(name)).then(|| format!("{owner}/{name}"))
}

/// The most downloaded models that answer to `words`; without words, the ones people talk about now.
pub async fn search(words: &str, source: Option<&str>) -> Result<Vec<Offer>, String> {
    if let Some(repo) = repository(words) {
        return Ok(vec![Offer { repo, downloads: 0, likes: 0 }]);
    }
    let words: String = words.trim().chars().take(120).collect();
    let sort = if words.is_empty() { "trendingScore" } else { "downloads" };
    let limit = SHOWN.to_string();
    let mut url = reqwest::Url::parse(&format!("{}/api/models", source.unwrap_or(SITE))).map_err(|_| "error.localModel.search")?;
    // Without words the list would start with models that draw or listen.
    let kind = if words.is_empty() { ("pipeline_tag", "text-generation") } else { ("search", words.as_str()) };
    url.query_pairs_mut().extend_pairs([
        kind,
        ("filter", "gguf"),
        ("sort", sort),
        ("direction", "-1"),
        ("limit", &limit),
        ("expand[]", "downloads"),
        ("expand[]", "likes"),
        ("expand[]", "gated"),
    ]);
    Ok(offers(&ask(url.as_str(), source).await?))
}

fn offers(found: &Value) -> Vec<Offer> {
    let models = found.as_array().into_iter().flatten();
    models
        // A model behind a form needs the person's account on the site.
        .filter(|model| model["gated"].as_bool() != Some(true) && !model["gated"].is_string())
        .filter_map(|model| {
            let whole = |name: &str| model[name].as_u64().unwrap_or(0);
            Some(Offer { repo: repository(model["id"].as_str()?)?, downloads: whole("downloads"), likes: whole("likes") })
        })
        .collect()
}

/// The versions of `repo`, the best for this PC marked, the others from the largest.
pub async fn versions(repo: &str, pc: &Pc, source: Option<&str>) -> Result<Vec<Version>, String> {
    let repo = repository(repo).ok_or("error.localModel.search")?;
    let site = source.unwrap_or(SITE);
    let page = ask(&format!("{site}/api/models/{repo}?blobs=true"), source).await?;
    if !page["gated"].is_null() && page["gated"].as_bool() != Some(false) {
        return Err("error.localModel.gated".into());
    }
    let groups = grouped(&page, &repo, site);
    // A table the engine leaves on the disk may be half of a model. The last part's own header says so.
    let mut tables: BTreeMap<String, bool> = BTreeMap::new();
    for files in groups.values() {
        let Some(last) = files.last().filter(|_| files.len() > 1 && tables.len() < 4) else { continue };
        if !tables.contains_key(&last.sha256) {
            let head = crate::install::fetch_head(&last.url, HEAD, source).await.unwrap_or_default();
            let lone = gguf::read(&head[..]).ok().and_then(|header| header.lone);
            tables.insert(last.sha256.clone(), lone.is_some_and(|name| name.starts_with("per_layer_token_embd")));
        }
    }
    let experts = mixture(&repo, &page);
    let mut versions: Vec<Version> = groups
        .into_iter()
        .map(|(name, files)| {
            let kept = files.iter().filter(|file| tables.get(&file.sha256) != Some(&true)).map(|file| file.size).sum::<u64>();
            let size = files.iter().map(|file| file.size).sum();
            Version { fit: fit(kept / (1024 * 1024), experts, pc), name, size, best: false, files }
        })
        .collect();
    versions.sort_by(|a, b| b.size.cmp(&a.size).then(a.name.cmp(&b.name)));
    if let Some(best) = best(&versions) {
        versions[best].best = true;
    }
    if versions.is_empty() { Err("error.localModel.noVersions".into()) } else { Ok(versions) }
}

/// The largest that fits well; when none does, the smallest that still answers well and may run.
fn best(versions: &[Version]) -> Option<usize> {
    let whole = |v: &&(usize, &Version)| ["F16", "F32", "BF16"].iter().any(|raw| v.1.name.contains(raw));
    let poor = |v: &&(usize, &Version)| ["Q1", "Q2", "Q3"].iter().any(|low| v.1.name.contains(low));
    let all: Vec<(usize, &Version)> = versions.iter().enumerate().collect();
    let sizes = |fit: Fit| all.iter().filter(move |v| v.1.fit == fit).filter(|v| !whole(v));
    let good = sizes(Fit::Good).max_by_key(|v| v.1.size);
    let tight = || sizes(Fit::Tight).filter(|v| !poor(v)).min_by_key(|v| v.1.size);
    good.or_else(tight).map(|v| v.0)
}

/// The model files of a page, one group per version under the name the person sees, each in the order of its parts.
fn grouped(page: &Value, repo: &str, site: &str) -> BTreeMap<String, Vec<RemoteFile>> {
    let revision = page["sha"].as_str().filter(|sha| sha.len() == 40 && sha.bytes().all(|b| b.is_ascii_hexdigit())).unwrap_or("main");
    let mut groups: BTreeMap<String, Vec<RemoteFile>> = BTreeMap::new();
    let mut missing: Vec<String> = vec![];
    for file in page["siblings"].as_array().into_iter().flatten() {
        let Some(path) = file["rfilename"].as_str() else { continue };
        let name = path.rsplit('/').next().unwrap_or(path);
        let lower = name.to_lowercase();
        let Some(stem) = lower.strip_suffix(".gguf").map(|_| &name[..name.len() - 5]) else { continue };
        if lower.contains("mmproj") || lower.contains("imatrix") {
            continue;
        }
        let whole = if parts_of(&lower).is_some() { &stem[..stem.len() - "-00001-of-00002".len()] } else { stem };
        let version = path[..path.len() - name.len() + whole.len()].to_string();
        let size = file["size"].as_u64().filter(|size| *size > 0);
        let digest = file["lfs"]["sha256"].as_str().filter(|sum| sum.len() == 64 && sum.bytes().all(|b| b.is_ascii_hexdigit()));
        let mut address = reqwest::Url::parse(site).ok();
        if let Some(mut parts) = address.as_mut().and_then(|url| url.path_segments_mut().ok()) {
            parts.pop_if_empty().extend(repo.split('/')).extend(["resolve", revision]).extend(path.split('/'));
        }
        let safe = crate::install::sanitize_archive_path(std::path::Path::new(path)).is_ok() && !path.contains([':', '\\']);
        match (size, digest, address) {
            (Some(size), Some(sha256), Some(url)) if safe => {
                let file = RemoteFile { path: path.into(), url: url.into(), size, sha256: sha256.to_lowercase() };
                groups.entry(version).or_default().push(file);
            }
            // Without its digest a file cannot be checked, and a version without a part cannot run.
            _ => missing.push(version),
        }
    }
    for files in groups.values_mut() {
        files.sort_by(|a, b| a.path.cmp(&b.path));
    }
    groups.retain(|version, files| !missing.contains(version) && complete(files));
    // Two models of one repository may share a compression: then each keeps its whole name.
    let short = |path: &str| compression(path.rsplit('/').next().unwrap_or(path)).map(String::from);
    let names: Vec<Option<String>> = groups.keys().map(|path| short(path)).collect();
    let alone = |name: &Option<String>| name.is_some() && names.iter().filter(|other| *other == name).count() == 1;
    let shown = groups.into_iter().zip(&names).map(|((path, files), name)| match name {
        Some(short) if alone(name) => (short.clone(), files),
        _ => (path, files),
    });
    shown.collect()
}

/// One file, or every part of one model and nothing else.
fn complete(files: &[RemoteFile]) -> bool {
    let parts: Vec<Option<(u32, u32)>> = files.iter().map(|file| parts_of(&file.path.to_lowercase())).collect();
    parts[..] == [None] || parts.iter().enumerate().all(|(at, part)| *part == Some((at as u32 + 1, files.len() as u32)))
}

/// How a file was compressed, from its name: `UD-Q4_K_S` in `Model-35B-UD-Q4_K_S`.
fn compression(stem: &str) -> Option<&str> {
    let marks = |word: &str| {
        let upper = word.to_uppercase();
        let after = ["IQ", "TQ", "BF", "Q", "F"].iter().find_map(|kind| upper.strip_prefix(kind));
        after.is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
    };
    let mut start = stem.len();
    while let Some(at) = stem[..start].rfind(['-', '.']) {
        if marks(&stem[at + 1..]) {
            let own = stem[..at].rfind(['-', '.']).filter(|before| stem[before + 1..at].eq_ignore_ascii_case("ud"));
            return Some(&stem[own.unwrap_or(at) + 1..]);
        }
        start = at;
    }
    None
}

/// Whether a model is a mixture of experts, from its names: `35B-A3B`, `8x7B`, or a family that says so.
fn mixture(repo: &str, page: &Value) -> bool {
    let kind = page["gguf"]["architecture"].as_str().unwrap_or_default().to_lowercase();
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let name = repo.to_lowercase();
    let sized = name.split(['-', '_', '/']).filter_map(|word| word.strip_suffix('b'));
    kind.contains("moe")
        || name.contains("moe")
        || sized
            .into_iter()
            .any(|word| word.strip_prefix('a').is_some_and(digits) || word.split_once('x').is_some_and(|(a, b)| digits(a) && digits(b)))
}

async fn ask(url: &str, source: Option<&str>) -> Result<Value, String> {
    let body = crate::install::default_fetch(url, source).await.map_err(|error| {
        eprintln!("faber: the model site did not answer: {error}");
        "error.localModel.search"
    })?;
    serde_json::from_slice(&body).map_err(|_| "error.localModel.search".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn file(path: &str, gb: f64) -> Value {
        let sum = format!("{:064x}", path.bytes().map(u64::from).sum::<u64>());
        json!({ "rfilename": path, "size": (gb * 1e9) as u64, "lfs": { "sha256": sum } })
    }

    #[test]
    fn an_address_or_a_name_is_a_model_and_a_search_is_not() {
        for text in ["https://huggingface.co/maker/Big-35B-GGUF/tree/main", "hf.co/maker/Big-35B-GGUF", " maker/Big-35B-GGUF "] {
            assert_eq!(repository(text).as_deref(), Some("maker/Big-35B-GGUF"), "{text}");
        }
        for text in ["big coder", "maker", "https://elsewhere.com/maker/model", "a/b/c", "../model", "maker/.."] {
            assert_eq!(repository(text), None, "{text}");
        }
    }

    #[test]
    fn a_page_becomes_whole_versions_with_checked_addresses() {
        let sha = "a".repeat(40);
        let page = json!({ "sha": sha, "siblings": [
            file("Q4/Big-UD-Q4_K_S-00002-of-00002.gguf", 11.5), file("Q4/Big-UD-Q4_K_S-00001-of-00002.gguf", 22.6),
            file("Big-Q8_0.gguf", 60.0), file("mmproj-F16.gguf", 1.0), file("Big-Q6_K-00001-of-00003.gguf", 9.0),
            { "rfilename": "Big-Q5_K_M.gguf", "size": 5 }, file("../Big-Q2_K.gguf", 1.0), file("README.md", 0.1) ] });
        let groups = grouped(&page, "maker/Big", SITE);
        assert_eq!(
            groups.keys().collect::<Vec<_>>(),
            ["Q8_0", "UD-Q4_K_S"],
            "no picture add-on, no missing part, no file without a digest"
        );
        let parts = &groups["UD-Q4_K_S"];
        assert_eq!(parts[0].url, format!("https://huggingface.co/maker/Big/resolve/{sha}/Q4/Big-UD-Q4_K_S-00001-of-00002.gguf"));
        assert!(parts[1].path.contains("00002-of"));

        let twins = json!({ "siblings": [file("One-Q4_K_M.gguf", 1.0), file("Two-Q4_K_M.gguf", 2.0), file("One-Q8_0.gguf", 3.0)] });
        assert_eq!(grouped(&twins, "maker/Two", SITE).keys().collect::<Vec<_>>(), ["One-Q4_K_M", "Q8_0", "Two-Q4_K_M"]);
    }

    #[test]
    fn the_best_version_is_the_largest_that_fits_well() {
        let version = |name: &str, size: u64, fit| Version { name: name.into(), size, fit, best: false, files: vec![] };
        let list = [
            version("BF16", 90, Fit::Good),
            version("Q8_0", 60, Fit::Tight),
            version("Q6_K", 40, Fit::Good),
            version("Q4_K_M", 30, Fit::Good),
        ];
        assert_eq!(best(&list), Some(2));
        let slow = [
            version("Q8_0", 60, Fit::No),
            version("Q6_K", 40, Fit::Tight),
            version("Q4_K_M", 30, Fit::Tight),
            version("Q2_K", 9, Fit::Tight),
        ];
        assert_eq!(best(&slow), Some(2), "not the one that answers badly");
        assert_eq!(best(&slow[..1]), None);
    }

    #[test]
    fn names_say_the_compression_and_the_experts() {
        for (stem, name) in [
            ("Qwen3-8B-Q4_K_M", Some("Q4_K_M")),
            ("model.i1-IQ3_XS", Some("IQ3_XS")),
            ("Big-35B-A3B-UD-Q4_K_S", Some("UD-Q4_K_S")),
            ("Big-7B", None),
        ] {
            assert_eq!(compression(stem), name, "{stem}");
        }
        for (repo, experts) in [("m/Big-35B-A3B-GGUF", true), ("m/Mix-8x7B-GGUF", true), ("m/Big-8B-GGUF", false), ("m/Alphabet-9B", false)]
        {
            assert_eq!(mixture(repo, &json!({})), experts, "{repo}");
        }
        assert!(mixture("m/x", &json!({ "gguf": { "architecture": "qwen3moe" } })));
    }

    #[test]
    fn a_model_that_needs_an_account_is_not_offered() {
        let found = json!([{ "id": "a/open", "gated": false, "downloads": 5 }, { "id": "a/closed", "gated": "auto" }, { "id": "a/form", "gated": true }]);
        assert_eq!(offers(&found), [Offer { repo: "a/open".into(), downloads: 5, likes: 0 }]);
    }
}
