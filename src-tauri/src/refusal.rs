//! A start that cannot go on says why in a window instead of ending without a word: what happened, which folder, that nothing
//! was deleted and what to do. Without it Tauri panics on an error of the setup, and a release build shows nothing at all.
//! It changes no folder: moving one is the person's step.

use faber_engine::workspace::{DataDirectory, Refusal};
use std::collections::HashMap;
use std::error::Error;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{App, AppHandle};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

type Words = HashMap<String, String>;

/// The setup of the app that tells the person when `open` fails. `early` is what already went wrong before Tauri existed,
/// kept until here because the window needs it; `open` is not tried then.
pub(crate) fn told(
    hidden: bool,
    is_test: bool,
    early: Option<std::io::Error>,
    open: impl FnOnce(&mut App) -> Result<(), Box<dyn Error>> + Send + 'static,
) -> impl FnOnce(&mut App) -> Result<(), Box<dyn Error>> + Send + 'static {
    move |app| {
        // Whether `open` may have left the marker of a running Faber.
        let marked = early.is_none() && crate::crash_record_dir(is_test).is_some();
        if let Err(error) = early.map_or_else(|| open(app), |error| Err(error.into())) {
            give_up(app.handle(), hidden, marked, error.as_ref());
        }
        Ok(())
    }
}

fn give_up(app: &AppHandle, hidden: bool, marked: bool, error: &(dyn Error + 'static)) {
    let data = crate::data_dir(app).unwrap_or_default();
    let refusal = error.downcast_ref::<std::io::Error>().and_then(Refusal::of);
    // This run ends by itself, so the next start must not report a crash.
    if marked {
        faber_engine::crash::end_run(&data);
    }
    let reason = match refusal {
        Some(Refusal { why, path }) => format!("{} {}", why.key(), path.file_name().unwrap_or_default().to_string_lossy()),
        None => error.to_string(),
    };
    // Never through a link: the log would land in a folder that is not Faber's.
    if DataDirectory::open(&data).is_ok() {
        crate::update::log_to(&data, crate::update::STARTUP_LOG, "refused", &reason);
    }
    eprintln!("Faber did not start: {error}");
    if hidden {
        std::process::exit(1);
    }
    // Something may already run when only the window or the tray failed.
    crate::shut_down(app);
    // The panic hook holds the data folder and the plugin holds the one instance. Without both, the person can move the folder
    // while the message is open, and opening Faber again is a new try instead of a call to this one.
    drop(std::panic::take_hook());
    tauri_plugin_single_instance::destroy(app);
    let words = words(&language(&data));
    let text = message(&words, refusal, &data, &error.to_string());
    let place = refusal.map(|r| r.path.clone()).filter(|path| path.symlink_metadata().is_ok()).unwrap_or(data);
    ask(app.clone(), words, text, place);
}

/// The window of a running Faber could not be built again (`main.rs` `show`). Nothing stops; one message at a time, however
/// often the person clicks.
pub(crate) fn window_failed(app: &AppHandle, data: &Path) {
    static UP: AtomicBool = AtomicBool::new(false);
    one_at_a_time(&UP, |closed| {
        let words = words(&language(data));
        app.dialog()
            .message(&words["window"])
            .title("Faber")
            .kind(MessageDialogKind::Error)
            .buttons(MessageDialogButtons::OkCustom(words["close"].clone()))
            .show(move |_| closed());
    });
}

/// Runs `show` unless the message of an earlier call is still `up`; `show` calls what it is given when its message closes.
fn one_at_a_time(up: &'static AtomicBool, show: impl FnOnce(Box<dyn FnOnce() + Send>)) {
    if !up.swap(true, Ordering::SeqCst) {
        show(Box::new(move || up.store(false, Ordering::SeqCst)));
    }
}

/// The message stays until the person closes it: opening the folder brings it back, since it holds the steps to follow there.
fn ask(app: AppHandle, words: Words, text: String, place: PathBuf) {
    app.dialog()
        .message(&text)
        .title("Faber")
        .kind(MessageDialogKind::Error)
        .buttons(MessageDialogButtons::OkCancelCustom(words["open"].clone(), words["close"].clone()))
        .show(move |open| {
            if !open {
                std::process::exit(1);
            }
            // The file manager can take many seconds to answer, and the message must not be away meanwhile.
            let (opener, shown) = (app.clone(), place.clone());
            std::thread::spawn(move || opener.opener().reveal_item_in_dir(shown));
            ask(app, words, text, place);
        });
}

fn message(words: &Words, refusal: Option<&Refusal>, data: &Path, detail: &str) -> String {
    let mut work = data.as_os_str().to_os_string();
    work.push("-chat-work");
    let path = refusal.map_or(data, |refusal| &refusal.path);
    let said = &words[refusal.map_or("other", |refusal| refusal.why.key())];
    let said = said
        .replace("{path}", &path.display().to_string())
        .replace("{data}", &data.display().to_string())
        .replace("{work}", &Path::new(&work).display().to_string())
        .replace("{record}", &data.join("chat-workspace.json").display().to_string())
        .replace("{detail}", detail);
    format!("{}\n\n{said}", words["start"])
}

/// The language of Settings, else the system's. Read from the file by itself: the store that usually answers is not open.
fn language(data: &Path) -> String {
    let saved = std::fs::read(data.join("settings.json")).ok().and_then(|file| serde_json::from_slice::<serde_json::Value>(&file).ok());
    if let Some(language) = saved.as_ref().and_then(|settings| settings["language"].as_str()).filter(|language| !language.is_empty()) {
        return language.into();
    }
    #[cfg(windows)]
    let system = faber_winproc::user_language();
    #[cfg(not(windows))]
    let system = std::env::var("LANG").ok();
    system.unwrap_or_default()
}

/// The words in `language` ("pt-BR", "de_DE.UTF-8"): the same language whatever its region, else English.
fn words(language: &str) -> Words {
    let mut all: HashMap<String, Words> =
        serde_json::from_str(include_str!("../../ui/locales/startup-refusal.json")).expect("checked startup words");
    let base = |language: &str| language.split(['-', '_']).next().unwrap_or_default().to_lowercase();
    let found = all.keys().find(|name| base(name) == base(language)).cloned();
    all.remove(found.as_deref().unwrap_or("en")).expect("a listed language")
}

#[cfg(test)]
mod tests {
    use super::*;
    use faber_engine::workspace::Why;

    #[test]
    fn a_refused_start_says_the_folder_and_what_to_do_in_every_language() {
        let data = Path::new("C:/Users/ana/AppData/Roaming/Faber");
        let cases = [
            (Some(Why::Link), "C:/Users/ana/AppData/Roaming/Faber"),
            (Some(Why::Leftover), "C:/Users/ana/AppData/Roaming/Faber-chat-work"),
            (Some(Why::Missing), "C:/Users/ana/AppData/Roaming/Faber-chat-work"),
            (Some(Why::Copied), "C:/Users/ana/AppData/Roaming/Faber-chat-work"),
            (Some(Why::Damaged), "C:/Users/ana/AppData/Roaming/Faber/chat-workspace.json"),
            (None, "C:/Users/ana/AppData/Roaming/Faber"),
        ];
        let mut seen = std::collections::HashSet::new();
        for language in ["en", "pt-BR", "es", "fr", "de"] {
            let words = words(language);
            for (why, path) in cases {
                let refusal = why.map(|why| Refusal { why, path: path.into() });
                let text = message(&words, refusal.as_ref(), data, "the system's own words");
                assert!(text.starts_with(&words["start"]) && text.contains(path), "{language} {why:?}: {text}");
                assert!(!text.contains(['{', '}']), "{language} {why:?} left a hole: {text}");
                assert_eq!(text.contains("the system's own words"), why.is_none(), "{language} {why:?}: {text}");
                assert!(seen.insert(text), "{language} {why:?} repeats another text");
            }
            assert!(!words["open"].is_empty() && !words["close"].is_empty() && words["open"] != words["close"]);
            if language == "de" {
                // The app says "du" to the person, never the formal "Sie".
                let formal = |word: &str| ["Sie", "Ihnen", "Ihr", "Ihre"].contains(&word);
                assert!(!words.values().any(|said| said.split(|c: char| !c.is_alphabetic()).any(formal)), "formal German");
            }
        }
    }

    #[test]
    fn clicking_again_while_the_window_message_is_up_shows_no_second_one() {
        static UP: AtomicBool = AtomicBool::new(false);
        let mut close = None;
        one_at_a_time(&UP, |closed| close = Some(closed));
        one_at_a_time(&UP, |_| panic!("a second message"));
        close.expect("the first message")();
        let mut again = false;
        one_at_a_time(&UP, |_| again = true);
        assert!(again, "a later failure is told again");
        let said: std::collections::HashSet<String> =
            ["en", "pt-BR", "es", "fr", "de"].map(|language| words(language)["window"].clone()).into();
        assert_eq!(said.len(), 5, "each language says it in its own words");
    }

    #[test]
    fn the_message_speaks_the_language_of_settings_then_the_systems_then_english() {
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join("settings.json"), r#"{"language":"de"}"#).unwrap();
        assert_eq!(language(data.path()), "de");
        std::fs::write(data.path().join("settings.json"), "damaged").unwrap();
        assert_ne!(language(data.path()), "de");
        for (asked, close) in [("pt-PT", "Fechar"), ("pt_BR.UTF-8", "Fechar"), ("fr-CA", "Fermer"), ("ja-JP", "Close"), ("", "Close")] {
            assert_eq!(words(asked)["close"], close, "{asked}");
        }
    }
}
