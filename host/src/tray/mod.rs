//! The tray: a number on its icon while an agent needs the user, a tooltip with the words, and one notification per
//! question. What to show and when to notify is decided here by plain functions (tested without a tray); Tauri's tray
//! hands those answers to the system. `decide` holds the rules, `badge` the pictures, `front` the questions Windows answers.

pub mod badge;
pub mod decide;
pub mod front;

use decide::ShellTexts;
use std::path::Path;

/// The words the screen sent last, so a Faber started hidden (with the system) speaks the person's language; English until
/// a window has opened once.
pub fn load_texts(data_dir: &Path) -> ShellTexts {
    std::fs::read(data_dir.join("shell-texts.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

pub fn save_texts(data_dir: &Path, texts: &ShellTexts) -> Result<(), String> {
    let json = serde_json::to_vec(texts).map_err(|_| "error.store.write")?;
    faber_engine::store::replace(&faber_engine::store::RealDisk, &data_dir.join("shell-texts.json"), &json).map_err(|e| e.key().into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_words_the_screen_sent_last_are_there_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load_texts(dir.path()), ShellTexts::default(), "English before any window has opened");
        let texts: ShellTexts = serde_json::from_value(json!({
            "open": "Abrir", "quit": "Sair",
            "running": { "one": "Faber: {n} em andamento", "other": "Faber: {n} em andamento" },
            "needsYou": { "one": ", {n} precisa de você", "other": ", {n} precisam de você" },
            "notify": "{title} precisa de você", "notifyMany": "{title}: {n} pedidos precisam de você"
        }))
        .unwrap();
        save_texts(dir.path(), &texts).unwrap();
        assert_eq!(load_texts(dir.path()), texts);
        std::fs::write(dir.path().join("shell-texts.json"), b"{ damaged").unwrap();
        assert_eq!(load_texts(dir.path()), ShellTexts::default(), "damaged words fall back to English");
    }
}
