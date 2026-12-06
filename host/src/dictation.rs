//! Voice input's commands (docs/design/voice.md). Every one is `person` reach: an AI can never start, feed or read the
//! microphone's dictation, and a person at a terminal has no microphone in the window to capture from. The audio comes from
//! the screen as base64 of 16 kHz mono 16-bit samples, one closed piece at a time.

use crate::{Host, Res, check_revoked, request_flag};
use faber_engine::dictation::{self, Wish, models};
use faber_engine::model::{DICTATION_LANGUAGES, Settings};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Kit {
    /// The speech kit (the catalog's `faster-whisper`) is installed and intact.
    installed: bool,
    /// This computer can install it (a supported system, and the tool that builds its environment is present).
    available: bool,
    uv: bool,
    /// What installing it downloads, in bytes (the kit and its `tiny` model).
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelRow {
    id: String,
    installed: bool,
    /// What downloading it takes, in bytes; zero for the model the kit ships.
    size: u64,
    /// The one Faber suggests for this computer.
    recommended: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    kit: Kit,
    models: Vec<ModelRow>,
    /// What would load now: the person's pick when it is here, else the best installed one for this computer.
    chosen: Option<String>,
    /// What is in memory now, if a worker is alive.
    loaded: Option<String>,
    cores: usize,
    free_mb: u64,
    /// The microphone the person picked, as the web view named it.
    device: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct Started {
    session: String,
    model: String,
    language: String,
    /// The model is below what this language needs and no bigger one is installed.
    better: bool,
}

#[derive(Serialize)]
pub(crate) struct Piece {
    seq: u64,
    text: String,
    heard: bool,
    language: Option<String>,
}

/// The language of one dictation: what the person fixed, else the app's own, else detection.
fn language_for(settings: &Settings, app: &str) -> String {
    let chosen = settings.dictation.as_ref().and_then(|d| d.language.clone());
    let own = app.split(['-', '_']).next().unwrap_or("").to_lowercase();
    let code = chosen.unwrap_or(own);
    if DICTATION_LANGUAGES.contains(&code.as_str()) { code } else { "auto".into() }
}

pub(crate) async fn status(h: &Host, app_language: String) -> Res<Status> {
    let engine = h.dictation.clone();
    let settings = h.engine.settings();
    let language = language_for(&settings, &app_language);
    let prefs = settings.dictation.unwrap_or_default();
    let (preferred, device) = (prefs.model, prefs.device);
    let item = faber_engine::tools::find(dictation::KIT);
    let kit_size = item.map_or(0, faber_engine::tools::runtime::download_size);
    let available = item.is_some_and(faber_engine::tools::runtime::available);
    let uv = faber_engine::tools::runtime::uv().is_some();
    let loaded = engine.loaded().await.map(str::to_string);
    tokio::task::spawn_blocking(move || {
        let installed = engine.installed();
        let (cores, free_mb) = dictation::machine();
        let recommended = models::recommended(cores, free_mb, &language);
        let chosen = models::choose(preferred.as_deref(), &installed, cores, free_mb, &language).map(|m| m.id.to_string());
        Status {
            kit: Kit { installed: installed.contains(&"tiny"), available, uv, size: kit_size },
            models: models::MODELS
                .iter()
                .map(|m| ModelRow {
                    id: m.id.into(),
                    installed: installed.contains(&m.id),
                    size: m.download_size(),
                    recommended: m.id == recommended,
                })
                .collect(),
            chosen,
            loaded,
            cores,
            free_mb,
            device,
        }
    })
    .await
    .map_err(|_| "error.dictation.start".to_string())
}

pub(crate) async fn start(h: &Host, app_language: String, hints: Vec<String>) -> Res<Started> {
    let settings = h.engine.settings();
    let wish = Wish {
        language: language_for(&settings, &app_language),
        model: settings.dictation.as_ref().and_then(|d| d.model.clone()),
        // The person's own words come first: they are the ones the screen cannot guess.
        hints: settings.dictation.iter().flat_map(|d| d.words.clone()).chain(hints).collect(),
    };
    let started = h.dictation.start(wish).await?;
    Ok(Started { session: started.session, model: started.model, language: started.language, better: started.better })
}

pub(crate) async fn piece(h: &Host, session: String, seq: u64, pcm: String) -> Res<Piece> {
    let bytes = dictation::decode_piece(&pcm)?;
    let piece = h.dictation.piece(&session, seq, &bytes).await?;
    Ok(Piece { seq: piece.seq, text: piece.text, heard: piece.heard, language: piece.language })
}

pub(crate) async fn end(h: &Host, session: String, release: bool) -> Res<()> {
    h.dictation.end(&session, release).await;
    Ok(())
}

pub(crate) async fn model_install(h: &Host, id: String) -> Res<()> {
    let model = models::find(&id).ok_or("error.dictation.model")?;
    // An update never ends the process in the middle of a download.
    let _running = h.hold_install()?;
    let source = std::env::var("FABER_SETUP_SOURCE").ok().map(|s| s.trim_end_matches('/').to_string());
    check_revoked(request_flag().as_deref())?;
    models::install(h.dictation.data(), model, source.as_deref()).await
}

pub(crate) async fn model_remove(h: &Host, id: String) -> Res<()> {
    let model = models::find(&id).ok_or("error.dictation.model")?;
    // A model in use is let go first; the files cannot be removed from under a loaded worker.
    h.dictation.shutdown().await;
    let data = h.dictation.data().to_owned();
    tokio::task::spawn_blocking(move || models::remove(&data, model))
        .await
        .map_err(|_| "error.dictation.model".to_string())?
        .map_err(|_| "error.dictation.model".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(language: Option<&str>) -> Settings {
        Settings {
            dictation: Some(faber_engine::model::Dictation { language: language.map(str::to_string), ..Default::default() }),
            ..Default::default()
        }
    }

    #[test]
    fn the_apps_language_comes_first_then_what_the_person_fixed_and_unknown_ones_are_detected() {
        assert_eq!(language_for(&Settings::default(), "pt-BR"), "pt");
        assert_eq!(language_for(&Settings::default(), "en"), "en");
        assert_eq!(language_for(&Settings::default(), "ja"), "auto");
        assert_eq!(language_for(&settings(Some("auto")), "pt-BR"), "auto");
        assert_eq!(language_for(&settings(Some("de")), "pt-BR"), "de");
        assert_eq!(language_for(&settings(None), "fr-CA"), "fr");
    }
}
