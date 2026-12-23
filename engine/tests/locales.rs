//! What every language's texts must hold beside the same keys.

use crate::shown_texts::{keys, repo};

#[test]
fn every_shipped_catalog_item_has_one_display_name_in_every_locale() {
    let catalog: serde_json::Value = serde_json::from_str(include_str!("../../engine-projects/src/tools.json")).unwrap();
    let items: Vec<_> = ["skills", "servers", "plugins"]
        .into_iter()
        .flat_map(|kind| catalog.get(kind).and_then(|list| list.as_array()).into_iter().flatten())
        .collect();
    assert!(items.len() > 100, "check the expanded shipped catalog");
    for locale in ["en", "pt-BR", "es", "fr", "de"] {
        let text = std::fs::read_to_string(repo(&format!("ui/locales/{locale}.ts"))).unwrap();
        let locale_keys = keys(&text);
        assert!(!locale_keys.iter().any(|key| key.starts_with("kit.name.")), "{locale}: names must have one source");
        for item in &items {
            let id = item["id"].as_str().unwrap();
            let key = format!("catalog.name.{id}");
            assert_eq!(locale_keys.iter().filter(|found| **found == key).count(), 1, "{locale}: missing or duplicate name for {id}");
            if item.get("parts").is_some() {
                assert!(locale_keys.contains(&format!("tools.{id}")), "{locale}: a plugin needs its hand-written description: {id}");
            }
            let line = text.lines().find(|line| line.contains(&format!("'{key}':"))).unwrap();
            let value = line.split_once(':').unwrap().1.trim().trim_end_matches(',').trim_matches(['\'', '"']);
            assert!(!value.trim().is_empty(), "{locale}: empty name for {id}");
        }
    }
}

#[test]
fn every_wake_reason_exists_in_every_locale() {
    for locale in ["en", "pt-BR", "es", "fr", "de"] {
        let text = std::fs::read_to_string(repo(&format!("ui/locales/{locale}.ts"))).unwrap();
        let found = keys(&text);
        for key in [
            "act.why.keepGoing",
            "act.why.compacted",
            "act.why.compactFailed",
            "act.why.asked",
            "act.why.childDone",
            "act.why.routerTimeout",
        ] {
            assert_eq!(found.iter().filter(|entry| entry.as_str() == key).count(), 1, "{locale}: {key}");
        }
    }
}
