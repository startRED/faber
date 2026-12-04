#![allow(unsafe_code)]

use std::cell::RefCell;
use std::fs::{self, File};
use std::io::{self, Read};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::sync::oneshot;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2Controller, ICoreWebView2Environment,
    ICoreWebView2Environment7, ICoreWebView2EnvironmentOptions,
};
use webview2_com::{
    AddScriptToExecuteOnDocumentCreatedCompletedHandler, CoreWebView2CustomSchemeRegistration, CoreWebView2EnvironmentOptions,
    CreateCoreWebView2ControllerCompletedHandler, CreateCoreWebView2EnvironmentCompletedHandler, WebMessageReceivedEventHandler,
    WebResourceRequestedEventHandler, take_pwstr,
};
use windows_core::{HSTRING, Interface, PCWSTR, PWSTR};

const PAGE: &str = "faber://app/index.html";
const MAX_SNAPSHOT: u64 = 128 * 1024 * 1024;
const MAX_REPLY: usize = 36 * 1024 * 1024;
const REPARSE_POINT: u32 = 0x400;
thread_local! {
    static READER: RefCell<Option<ICoreWebView2Controller>> = const { RefCell::new(None) };
}

pub(crate) fn migration_profile(data: &Path) -> Option<PathBuf> {
    let profile = data.join("webview-tauri2");
    (profile.exists() || !matches!(has_legacy(data), Ok(false))).then_some(profile)
}

fn has_legacy(data: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(data.join("webview/Local Storage/leveldb")) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn plain(path: &Path) -> io::Result<fs::Metadata> {
    let metadata = fs::symlink_metadata(path)?;
    if metadata.file_attributes() & REPARSE_POINT != 0 {
        return Err(io::Error::other("linked legacy draft storage"));
    }
    Ok(metadata)
}

fn copy_store(root: &Path, relative: &Path, to: &Path, remaining: &mut u64, depth: usize) -> io::Result<()> {
    let from = root.join(relative);
    if depth > 8 || !plain(&from)?.is_dir() {
        return Err(io::Error::other("invalid legacy draft storage layout"));
    }
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name();
        if name == "LOCK" {
            continue;
        }
        let next = relative.join(&name);
        let target = to.join(name);
        let metadata = plain(&path)?;
        if metadata.is_dir() {
            copy_store(root, &next, &target, remaining, depth + 1)?;
        } else {
            // Open relative to a pinned root and refuse links at every path component.
            let input = faber_winproc::open_plain_file(root, &next)?;
            let metadata = input.metadata()?;
            if !metadata.is_file() || metadata.file_attributes() & REPARSE_POINT != 0 || metadata.len() > *remaining {
                return Err(io::Error::other("invalid or oversized legacy draft storage"));
            }
            let copied = io::copy(&mut input.take(*remaining + 1), &mut File::create(target)?)?;
            *remaining = remaining.checked_sub(copied).ok_or_else(|| io::Error::other("legacy draft storage exceeds its limit"))?;
        }
    }
    Ok(())
}

fn snapshot(data: &Path) -> io::Result<Option<tempfile::TempDir>> {
    if !has_legacy(data)? {
        return Ok(None);
    }
    let legacy = data.join("webview");
    plain(&legacy)?;
    plain(&legacy.join("Local Storage"))?;
    let temp = tempfile::Builder::new().prefix("faber-draft-reader-").tempdir()?;
    let profile = temp.path().join("EBWebView/Default");
    let mut remaining = MAX_SNAPSHOT;
    copy_store(&legacy, Path::new("Local Storage/leveldb"), &profile.join("Local Storage/leveldb"), &mut remaining, 0)?;
    let index = legacy.join("IndexedDB");
    match plain(&index) {
        Ok(_) => {
            for name in ["faber_app_0.indexeddb.leveldb", "faber_app_0.indexeddb.blob"] {
                let store = index.join(name);
                match plain(&store) {
                    Ok(_) => {
                        copy_store(&legacy, &Path::new("IndexedDB").join(name), &profile.join("IndexedDB").join(name), &mut remaining, 0)?
                    }
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                    Err(error) => return Err(error),
                }
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    Ok(Some(temp))
}

type Reply = Arc<Mutex<Option<oneshot::Sender<Result<serde_json::Value, String>>>>>;

fn answer(slot: &Reply, result: Result<serde_json::Value, String>) {
    if let Some(tx) = crate::lock(slot).take() {
        let _ = tx.send(result);
    }
}

fn configure_reader(
    controller: ICoreWebView2Controller,
    env: ICoreWebView2Environment,
    slot: Reply,
    script_source: String,
) -> windows_core::Result<()> {
    READER.with(|reader| reader.replace(Some(controller.clone())));
    // SAFETY: the controller and environment were created on this thread. Registered handlers use live COM arguments.
    unsafe {
        controller.SetIsVisible(false)?;
        let core = controller.CoreWebView2()?;
        let settings = core.Settings()?;
        settings.SetAreHostObjectsAllowed(false)?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetAreDefaultScriptDialogsEnabled(false)?;
        let html = env.CreateWebResourceResponse(
            None,
            200,
            &HSTRING::from("OK"),
            &HSTRING::from("Content-Type: text/html\r\nContent-Security-Policy: default-src 'none'\r\n"),
        )?;
        let blocked = env.CreateWebResourceResponse(None, 403, &HSTRING::from("Blocked"), &HSTRING::new())?;
        let requests = WebResourceRequestedEventHandler::create(Box::new(move |_, event| {
            if let Some(event) = event {
                let mut uri = PWSTR::null();
                event.Request()?.Uri(&mut uri)?;
                event.SetResponse(if take_pwstr(uri) == PAGE { &html } else { &blocked })?;
            }
            Ok(())
        }));
        core.AddWebResourceRequestedFilter(&HSTRING::from("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?;
        core.add_WebResourceRequested(&requests, &mut 0)?;

        let reply = slot.clone();
        let messages = WebMessageReceivedEventHandler::create(Box::new(move |_, event| {
            if let Some(event) = event {
                let mut source = PWSTR::null();
                event.Source(&mut source)?;
                if take_pwstr(source) != PAGE {
                    return Ok(());
                }
                let mut json = PWSTR::null();
                event.WebMessageAsJson(&mut json)?;
                let json = take_pwstr(json);
                let value = (json.len() <= MAX_REPLY)
                    .then(|| serde_json::from_str::<serde_json::Value>(&json).ok())
                    .flatten()
                    .filter(|value| value.get("drafts").is_some_and(serde_json::Value::is_array));
                answer(&reply, value.ok_or_else(|| "invalid or unreadable legacy draft export".into()));
            }
            Ok(())
        }));
        core.add_WebMessageReceived(&messages, &mut 0)?;
        let nav = core.clone();
        let nav_reply = slot.clone();
        let script = AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |status, _| {
            if let Err(error) = status.and_then(|()| nav.Navigate(&HSTRING::from(PAGE))) {
                answer(&nav_reply, Err(error.to_string()));
            }
            Ok(())
        }));
        core.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(script_source), &script)
    }
}

pub(crate) async fn read(app: AppHandle, data: PathBuf, completed: Vec<String>) -> Result<Option<serde_json::Value>, String> {
    static ACTIVE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _reading = ACTIVE.try_lock().map_err(|error| error.to_string())?;
    let Some(temp) = tauri::async_runtime::spawn_blocking(move || snapshot(&data))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?
    else {
        return Ok(None);
    };

    let script_source = format!(
        "const legacyCompleted = new Set({});\n{}",
        serde_json::to_string(&completed).map_err(|e| e.to_string())?,
        include_str!("legacy_drafts.js")
    );
    let (tx, rx) = oneshot::channel();
    let slot = Arc::new(Mutex::new(Some(tx)));
    let init_slot = slot.clone();
    let reader = app.clone();
    let folder = temp.path().to_owned();
    app.run_on_main_thread(move || {
        let ready_slot = init_slot.clone();
        let expected_folder = folder.clone();
        let ready = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |status, env| {
            if crate::lock(&ready_slot).as_ref().is_some_and(oneshot::Sender::is_closed) {
                return Ok(());
            }
            let result = status.map_err(|error| error.to_string()).and_then(|()| {
                let env = env.ok_or("missing draft reader environment")?;
                let configured = env.cast::<ICoreWebView2Environment7>().map_err(|error| error.to_string())?;
                let mut actual = PWSTR::null();
                // SAFETY: the environment is live and its data folder is queried on the UI thread that owns it.
                unsafe { configured.UserDataFolder(&mut actual) }.map_err(|error| error.to_string())?;
                let actual = fs::canonicalize(take_pwstr(actual)).map_err(|error| error.to_string())?;
                if actual != fs::canonicalize(&expected_folder).map_err(|error| error.to_string())? {
                    return Err("WebView2 replaced the isolated draft reader profile".into());
                }
                let window = reader.get_window("main").ok_or("main window closed")?;
                let hwnd = window.hwnd().map_err(|error| error.to_string())?;
                let view_reply = ready_slot.clone();
                let resource_env = env.clone();
                let created = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |status, controller| {
                    let result = status.map_err(|error| error.to_string()).and_then(|()| {
                        let controller = controller.ok_or("missing draft reader controller")?;
                        if crate::lock(&view_reply).as_ref().is_some_and(oneshot::Sender::is_closed) {
                            // SAFETY: the controller is live and on its owning UI thread.
                            return unsafe { controller.Close() }.map_err(|error| error.to_string());
                        }
                        configure_reader(controller, resource_env, view_reply.clone(), script_source).map_err(|error| error.to_string())
                    });
                    if let Err(error) = result {
                        answer(&view_reply, Err(error));
                    }
                    Ok(())
                }));
                // SAFETY: the parent window handle belongs to the UI thread, and no synchronous WebView creation is done here.
                unsafe { env.CreateCoreWebView2Controller(hwnd, &created) }.map_err(|error| error.to_string())
            });
            if let Err(error) = result {
                answer(&ready_slot, Err(error));
            }
            Ok(())
        }));
        let options = CoreWebView2EnvironmentOptions::default();
        let registration = CoreWebView2CustomSchemeRegistration::new("faber".into());
        // SAFETY: the options are private to this creation call and used on the UI thread.
        let outcome = unsafe {
            registration.set_has_authority_component(true);
            registration.set_treat_as_secure(true);
            options.set_scheme_registrations(vec![Some(registration.into())]);
            let options: ICoreWebView2EnvironmentOptions = options.into();
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &HSTRING::from(folder.as_os_str()), &options, &ready)
        };
        if let Err(error) = outcome {
            answer(&init_slot, Err(error.to_string()));
        }
    })
    .map_err(|error| error.to_string())?;

    let result = tokio::time::timeout(Duration::from_secs(25), rx).await;
    let (closed, close) = oneshot::channel();
    let _ = app.run_on_main_thread(move || {
        READER.with(|reader| {
            if let Some(controller) = reader.take() {
                // SAFETY: the reader is closed on the UI thread on which it was created.
                let _ = unsafe { controller.Close() };
            }
        });
        let _ = closed.send(());
    });
    let _ = tokio::time::timeout(Duration::from_secs(2), close).await;
    let folder = temp.keep();
    tauri::async_runtime::spawn(async move {
        // Chromium may still have copied database handles while its browser process closes.
        for _ in 0..20 {
            let folder = folder.clone();
            if tauri::async_runtime::spawn_blocking(move || fs::remove_dir_all(folder))
                .await
                .is_ok_and(|result| result.is_ok() || result.is_err_and(|error| error.kind() == io::ErrorKind::NotFound))
            {
                return;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        eprintln!("faber: could not remove the temporary draft reader directory");
    });
    result.map_err(|_| "legacy draft reader timed out".to_owned())?.map_err(|_| "legacy draft reader closed".to_owned())?.map(Some)
}
