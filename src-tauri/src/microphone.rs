//! Who may use the microphone (docs/design/voice.md): Faber's own screen, for dictation, and nobody else. The browser pane, a
//! page an agent opens and the sandboxed frames of an answer never get it, and no page gets the camera. The rule is one
//! function ([`decide`]), the same for every system; each system only wires it to its web view's own permission request.
//!
//! Windows asks WebView2's `PermissionRequested`; Linux asks WebKitGTK's `permission-request` and turns the media stream on
//! for the main window alone; macOS has no handler (wry's delegate grants what nothing answers, then the system's own prompt
//! asks, which needs `NSMicrophoneUsageDescription` and the audio-input entitlement). On the engines that do not name the
//! requesting frame the rule is also a `Permissions-Policy` header on the screen and on every answer frame, and `allow` on the
//! answer's iframe (`tauri.conf.json`, `visual_page.rs`, `ui/VisualAnswer.tsx`).
#![allow(unsafe_code)]
// macOS wires no handler (see above), so the rule is only used by its tests there.
#![cfg_attr(target_os = "macos", allow(dead_code))]

/// What a page asked to use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wanted {
    Microphone,
    Camera,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
    /// Not ours to decide: whatever the web view did before.
    Default,
}

/// The origin of Faber's own screen: the bundled page, and in a debug build the dev server.
pub fn screen_origin(uri: &str) -> bool {
    let Ok(url) = tauri::Url::parse(uri) else { return false };
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost") && url.port().is_none())
        || (cfg!(debug_assertions) && url.scheme() == "http" && url.host_str() == Some("localhost") && url.port() == Some(5173))
}

/// The microphone, for Faber's own screen only; the camera for nobody; anything else as it was.
pub fn decide(wanted: Wanted, uri: &str) -> Decision {
    match wanted {
        Wanted::Microphone if screen_origin(uri) => Decision::Allow,
        Wanted::Microphone | Wanted::Camera => Decision::Deny,
        Wanted::Other => Decision::Default,
    }
}

/// Wires the rule into the main window's web view. Only the window labelled `main` is ever given it.
pub fn install(window: &tauri::WebviewWindow) {
    if window.label() != "main" {
        return;
    }
    #[cfg(windows)]
    windows(window);
    #[cfg(target_os = "linux")]
    linux(window);
    #[cfg(not(any(windows, target_os = "linux")))]
    let _ = window;
}

/// A page of the browser pane: the microphone and the camera are refused whatever its address.
#[cfg(windows)]
pub fn refuse(webview: &tauri::Webview) {
    permissions(webview, |wanted, _| if wanted == Wanted::Other { Decision::Default } else { Decision::Deny });
}

#[cfg(windows)]
fn windows(window: &tauri::WebviewWindow) {
    permissions(window.as_ref(), decide);
}

/// Answers a web view's permission requests with `rule`, which is told what the page wants and where it is.
#[cfg(windows)]
fn permissions(webview: &tauri::Webview, rule: impl Fn(Wanted, &str) -> Decision + Clone + Send + 'static) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PERMISSION_STATE_DENY,
    };
    use webview2_com::{PermissionRequestedEventHandler, take_pwstr};
    use windows_core::PWSTR;
    let _ = webview.with_webview(move |platform| {
        let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            // SAFETY: WebView2 gives this handler live arguments on the owning thread.
            unsafe {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                let wanted = match kind {
                    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE => Wanted::Microphone,
                    COREWEBVIEW2_PERMISSION_KIND_CAMERA => Wanted::Camera,
                    _ => Wanted::Other,
                };
                match rule(wanted, &uri) {
                    Decision::Allow => args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?,
                    Decision::Deny => args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?,
                    Decision::Default => {}
                }
            }
            Ok(())
        }));
        // SAFETY: Tauri runs this closure on the owning thread; WebView2 retains the handler while the view lives.
        let _ = unsafe {
            platform.controller().CoreWebView2().and_then(|core| {
                let mut token = 0;
                core.add_PermissionRequested(&handler, &mut token)
            })
        };
    });
}

#[cfg(target_os = "linux")]
fn linux(window: &tauri::WebviewWindow) {
    use webkit2gtk::glib::prelude::Cast;
    use webkit2gtk::{PermissionRequestExt, SettingsExt, URIRequestExt, UserMediaPermissionRequestExt, WebViewExt};
    let _ = window.with_webview(|view| {
        let web = view.inner();
        if let Some(settings) = WebViewExt::settings(&web) {
            settings.set_enable_media_stream(true);
        }
        web.connect_permission_request(|web, request| {
            let Some(media) = request.dynamic_cast_ref::<webkit2gtk::UserMediaPermissionRequest>() else { return false };
            let uri = web.uri().map(|u| u.to_string()).unwrap_or_default();
            let wanted = if media.is_for_video_device() { Wanted::Camera } else { Wanted::Microphone };
            match decide(wanted, &uri) {
                Decision::Allow => request.allow(),
                _ => request.deny(),
            }
            true
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: [&str; 3] = ["tauri://localhost/index.html", "http://tauri.localhost/", "https://tauri.localhost/index.html"];

    #[test]
    fn only_the_microphone_and_only_for_the_screen_is_allowed() {
        for uri in SCREEN {
            assert_eq!(decide(Wanted::Microphone, uri), Decision::Allow, "{uri}");
        }
    }

    #[test]
    fn no_other_page_gets_the_microphone_and_nobody_gets_the_camera() {
        for uri in [
            "https://example.com/",
            "http://localhost:3000/",
            "http://tauri.localhost.evil.test/",
            "http://tauri.localhost:8080/",
            "https://tauri.localhost:1/index.html",
            "https://evil.test/tauri.localhost",
            "faber-visual://localhost/0123456789abcdef0123456789abcdef.html",
            "http://faber-visual.localhost/page.html",
            "file:///C:/page.html",
            "about:blank",
            "blob:tauri://localhost/id",
            "data:text/html,hello",
            "",
            "not a url",
        ] {
            assert_eq!(decide(Wanted::Microphone, uri), Decision::Deny, "{uri}");
        }
        for uri in SCREEN.into_iter().chain(["https://example.com/", ""]) {
            assert_eq!(decide(Wanted::Camera, uri), Decision::Deny, "camera for {uri}");
        }
    }

    #[test]
    fn what_is_not_media_is_left_as_it_was() {
        for uri in SCREEN.into_iter().chain(["https://example.com/"]) {
            assert_eq!(decide(Wanted::Other, uri), Decision::Default, "{uri}");
        }
    }
}
