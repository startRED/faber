//! The pane's rules against a fake driver: no window, no process, no network. The fake keeps the contract of `Driver` (a view
//! opens once, a call on a closed view fails) and plays a page: it reports a load when asked for one and answers the DevTools
//! calls the pane makes.

use super::*;
use crate::{BoxFuture, Res};
use base64::Engine as _;
use faber_engine::TabStep;
use faber_engine::browser::tabs::Tabs;
use faber_engine::browser::{Browser, Page, Request};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;

const A: &str = "https://example.org/a";
const B: &str = "https://example.org/b";

#[tokio::test]
async fn pictures_use_one_parked_view_and_leave_the_persons_page_and_focus_alone() {
    let (pane, fake, home) = world();
    assert!(pane.site_open("c".into(), A.into()).await.unwrap());
    let previous = fake.log().len();
    let browser = PaneBrowser(pane);
    let local = "http://localhost:4321/";
    *crate::lock(&home.blocked_hosts) = vec!["127.0.0.1".into()];
    assert_eq!(browser.capture_local(local.into()).await.as_deref(), Some(b"jpeg".as_slice()));
    let log = fake.log();
    assert!(log[previous].starts_with("open site-capture "));
    assert!(log[previous..].contains(&format!("load site-capture {local}")));
    assert!(log[previous..].contains(&"capture blocked hosts: 127.0.0.1".to_string()));
    assert_eq!(log.last().map(String::as_str), Some("close site-capture"));
    assert!(log[previous..].iter().all(|line| !line.starts_with("place ")));
    assert!(fake.calls_of("Emulation.setFocusEmulationEnabled").is_empty());
    assert_eq!(crate::lock(&fake.urls)["site"], A);
    assert!(crate::lock(&home.tabs).values().all(|tabs| tabs.tabs.iter().all(|tab| tab.url != local)));
    let clips = fake.calls_of("Page.captureScreenshot");
    assert_eq!(clips.len(), 1);
    assert_eq!(clips[0]["clip"]["width"].as_f64(), Some(PARKED_SIZE.0));
    assert_eq!(clips[0]["clip"]["height"].as_f64(), Some(PARKED_SIZE.1));
}

#[tokio::test]
async fn pictures_skip_non_local_blocked_failed_and_cancelled_loads() {
    let (pane, fake, home) = world();
    let browser = PaneBrowser(pane);
    let local = "http://localhost:4321/";
    *crate::lock(&home.blocked_hosts) = vec!["localhost".into()];
    assert_eq!(browser.capture_local(A.into()).await, None);
    assert_eq!(browser.capture_local(local.into()).await, None);
    assert!(fake.log().is_empty());

    crate::lock(&home.blocked_hosts).clear();
    fake.fail_load.store(true, Ordering::Relaxed);
    assert_eq!(browser.capture_local(local.into()).await, None);
    assert!(fake.calls_of("Page.captureScreenshot").is_empty());
    assert_eq!(fake.log().last().map(String::as_str), Some("close site-capture"));

    fake.fail_load.store(false, Ordering::Relaxed);
    *crate::lock(&fake.hang) = Some("Page.captureScreenshot");
    let mut capture = browser.capture_local(local.into());
    tokio::select! {
        biased;
        _ = &mut capture => panic!("capture should be in flight"),
        _ = std::future::ready(()) => {}
    }
    assert_eq!(fake.calls_of("Page.captureScreenshot").len(), 1);
    drop(capture);
    assert_eq!(fake.logged("close site-capture"), 2);
}

#[tokio::test]
async fn blocked_sites_refuse_cards_app_panes_and_agent_loads_before_tabs_or_driver_changes() {
    let (pane, fake, home) = world();
    *crate::lock(&home.blocked_hosts) = vec!["bank.example".into()];
    for url in ["https://BANK.example./", "https://login.bank.example:8443/"] {
        assert_eq!(pane.site_open("c".into(), url.into()).await, Err("error.browser.blockedHost".into()));
        assert_eq!(pane.site_go("c".into(), url.into()).await, Err("error.browser.blockedHost".into()));
        assert_eq!(pane.load(url, "c", None).await, Err("error.browser.blockedHost".into()));
    }
    assert!(fake.log().is_empty());
    assert!(crate::lock(&home.tabs).is_empty());
    assert!(pane.site_open("c".into(), "https://evil-bank.example/".into()).await.unwrap());
    let before = fake.log();
    *crate::lock(&home.blocked_hosts) = vec!["evil-bank.example".into()];
    assert!(!pane.show_page("d", "https://evil-bank.example/").await);
    assert!(!pane.go("c", "https://evil-bank.example/").await);
    assert_eq!(fake.log(), before, "updated settings apply before any driver action");
    assert!(!crate::lock(&home.tabs).contains_key("d"));
    pane.close();
}

#[derive(Default)]
struct Fake {
    log: Mutex<Vec<String>>,
    calls: Mutex<Vec<(View, &'static str, Value)>>,
    open: Mutex<HashSet<&'static str>>,
    urls: Mutex<HashMap<&'static str, String>>,
    pane: OnceLock<Weak<Pane>>,
    /// A method whose call never answers.
    hang: Mutex<Option<&'static str>>,
    fail_load: AtomicBool,
    follow_reload: AtomicBool,
    /// What the page answers to pick mode's wait.
    pick: Mutex<Value>,
}

impl Fake {
    fn log(&self) -> Vec<String> {
        crate::lock(&self.log).clone()
    }

    fn logged(&self, prefix: &str) -> usize {
        self.log().iter().filter(|line| line.starts_with(prefix)).count()
    }

    fn calls_of(&self, method: &str) -> Vec<Value> {
        crate::lock(&self.calls).iter().filter(|(_, m, _)| *m == method).map(|(_, _, params)| params.clone()).collect()
    }

    fn answer(&self, view: View, method: &'static str, params: &Value) -> Value {
        let url = crate::lock(&self.urls).get(view.label()).cloned().unwrap_or_default();
        match method {
            "Page.getFrameTree" => json!({ "frameTree": { "frame": { "id": "frame" } } }),
            "Page.createIsolatedWorld" => json!({ "executionContextId": 7 }),
            "Page.captureScreenshot" => json!({ "data": base64::engine::general_purpose::STANDARD.encode(b"jpeg") }),
            "Page.getNavigationHistory" => json!({
                "currentIndex": 1,
                "entries": [
                    { "id": 10, "url": "https://example.org/before", "title": "Before" },
                    { "id": 11, "url": url, "title": "Fake page" },
                    { "id": 12, "url": "https://example.org/after", "title": "After" },
                ],
            }),
            "Page.addScriptToEvaluateOnNewDocument" => {
                json!({ "identifier": format!("script{}", self.calls_of("Page.addScriptToEvaluateOnNewDocument").len()) })
            }
            "Runtime.evaluate" => {
                let expression = params["expression"].as_str().unwrap_or_default();
                let value = if expression.trim_end().ends_with("({ kind: 'settle' })") {
                    json!({ "changed": false, "turn": "" })
                } else if expression.ends_with(".turn || String(location.href)") || expression == "String(location.href)" {
                    json!(url)
                } else if expression.contains("\"kind\":\"at\"") && expression.contains("\"x\":13,") {
                    json!({ "ok": false, "why": "control", "seen": ["Buy now"] })
                } else if expression.contains("\"kind\":\"has\"") && expression.contains("\"text\":\"never\"") {
                    json!({ "ok": false })
                } else if expression.contains("\"kind\":\"click\"") && expression.contains("\"target\":\"Pay now\"") {
                    json!({ "ok": false, "turn": "a payment" })
                } else if expression.contains("kind: 'fits'") {
                    json!({ "wider": 0, "cut": [], "x": 0, "y": 0 })
                } else if expression.contains("\"kind\":\"pick\"") {
                    crate::lock(&self.pick).clone()
                } else if expression.contains("href: String(location.href)") {
                    json!({ "turn": "", "href": url, "url": url, "title": "Fake page", "text": "Hello", "x": 0, "y": 0 })
                } else {
                    json!({ "ok": true })
                };
                json!({ "result": { "value": value } })
            }
            _ => json!({}),
        }
    }
}

impl Driver for Fake {
    fn open(&self, view: View, profile: String) -> BoxFuture<'_, Res<()>> {
        Box::pin(async move {
            if !crate::lock(&self.open).insert(view.label()) {
                return Err("already open".into());
            }
            crate::lock(&self.log).push(format!("open {} {profile}", view.label()));
            Ok(())
        })
    }

    fn close(&self, view: View) {
        crate::lock(&self.open).remove(view.label());
        crate::lock(&self.log).push(format!("close {}", view.label()));
    }

    fn place(&self, view: View, place: Place) -> Res<()> {
        if !crate::lock(&self.open).contains(view.label()) {
            return Err("not open".into());
        }
        crate::lock(&self.log).push(match place {
            Place::Parked => format!("place {} parked", view.label()),
            Place::Over { x, y, width, height } => format!("place {} {x} {y} {width} {height}", view.label()),
        });
        Ok(())
    }

    fn load(&self, view: View, url: String) -> BoxFuture<'_, Res<()>> {
        Box::pin(async move {
            if !crate::lock(&self.open).contains(view.label()) {
                return Err("not open".into());
            }
            if self.fail_load.load(Ordering::Relaxed) {
                return Err("no network".into());
            }
            crate::lock(&self.log).push(format!("load {} {url}", view.label()));
            crate::lock(&self.urls).insert(view.label(), url.clone());
            if let Some(pane) = self.pane.get().and_then(Weak::upgrade) {
                pane.event(view, ViewEvent::Started { url: url.clone() });
                pane.event(view, ViewEvent::Finished { url });
            }
            Ok(())
        })
    }

    fn load_capture(&self, url: String, blocked_hosts: Vec<String>) -> BoxFuture<'_, Res<()>> {
        crate::lock(&self.log).push(format!("capture blocked hosts: {}", blocked_hosts.join(", ")));
        self.load(View::Capture, url)
    }

    fn call(&self, view: View, method: &'static str, params: Value) -> BoxFuture<'_, Res<Value>> {
        Box::pin(async move {
            if !crate::lock(&self.open).contains(view.label()) {
                return Err("not open".into());
            }
            let answer = self.answer(view, method, &params);
            crate::lock(&self.calls).push((view, method, params));
            if method == "Page.reload" && self.follow_reload.load(Ordering::Relaxed) {
                let url = crate::lock(&self.urls)[view.label()].clone();
                if let Some(pane) = self.pane.get().and_then(Weak::upgrade) {
                    pane.event(view, ViewEvent::Started { url: url.clone() });
                    pane.event(view, ViewEvent::Finished { url });
                }
            }
            if *crate::lock(&self.hang) == Some(method) {
                std::future::pending::<()>().await;
            }
            Ok(answer)
        })
    }

    fn clear(&self, view: View) -> BoxFuture<'_, Res<()>> {
        Box::pin(async move {
            crate::lock(&self.log).push(format!("clear {}", view.label()));
            Ok(())
        })
    }
}

type SeenPage = (String, Option<String>, String, Option<String>);
type LivePicture = (String, Option<String>, Vec<u8>);

#[derive(Default)]
struct FakeHome {
    blocked_hosts: Mutex<Vec<String>>,
    events: Mutex<Vec<PaneEvent>>,
    tabs: Mutex<HashMap<String, Tabs>>,
    seen: Mutex<Vec<SeenPage>>,
    live_pictures: Mutex<Vec<LivePicture>>,
    live_saved: tokio::sync::Notify,
}

impl FakeHome {
    fn events(&self) -> Vec<PaneEvent> {
        crate::lock(&self.events).clone()
    }
}

impl Home for FakeHome {
    fn live_picture_part(&self, _: String) -> BoxFuture<'_, Option<Option<String>>> {
        Box::pin(async { Some(Some("current-part".into())) })
    }

    fn keep_live_picture(&self, owner: String, part: Option<String>, jpeg: Vec<u8>) -> BoxFuture<'_, bool> {
        Box::pin(async move {
            crate::lock(&self.live_pictures).push((owner, part, jpeg));
            self.live_saved.notify_one();
            true
        })
    }

    fn capture_blocked_hosts(&self) -> BoxFuture<'_, Option<Vec<String>>> {
        Box::pin(async { Some(crate::lock(&self.blocked_hosts).clone()) })
    }

    fn check_navigation(&self, url: String) -> BoxFuture<'_, Result<(), String>> {
        Box::pin(async move { faber_engine::browser::check_blocked_url(&url, &crate::lock(&self.blocked_hosts)).map_err(str::to_string) })
    }
    fn tabs(&self, conversation: String) -> BoxFuture<'_, Option<Tabs>> {
        Box::pin(async move { crate::lock(&self.tabs).get(&conversation).cloned() })
    }

    fn tab(&self, conversation: String, step: TabStep) -> BoxFuture<'_, Option<(Tabs, Option<String>)>> {
        Box::pin(async move {
            let mut all = crate::lock(&self.tabs);
            let tabs = all.entry(conversation).or_default();
            let tab = match step {
                TabStep::New => Some(tabs.new_tab()),
                TabStep::Show(url) => Some(tabs.show(&url)),
                TabStep::Bring(tab) => tabs.bring(&tab).then_some(tab),
                TabStep::Clear => {
                    *tabs = Tabs::default();
                    None
                }
                _ => None,
            };
            Some((tabs.clone(), tab))
        })
    }

    fn seen(&self, conversation: String, tab: Option<String>, url: String, title: Option<String>) -> BoxFuture<'_, bool> {
        Box::pin(async move {
            let changed = crate::lock(&self.tabs).entry(conversation.clone()).or_default().record(tab.as_deref(), &url, title.as_deref());
            crate::lock(&self.seen).push((conversation, tab, url, title));
            changed
        })
    }

    fn tell(&self, event: PaneEvent) {
        crate::lock(&self.events).push(event);
    }

    fn profiles(&self) -> Vec<firefox::Profile> {
        vec![firefox::Profile::stand_in("firefox/a", "Default")]
    }

    fn sites(&self, _: &firefox::Profile, _: i64) -> Result<Vec<firefox::Site>, &'static str> {
        Ok(vec![
            firefox::Site { name: "example.com".into(), cookies: 1, kind: None, hosts: vec![".example.com".into()] },
            firefox::Site { name: "other.org".into(), cookies: 1, kind: Some(firefox::Kind::Money), hosts: vec!["other.org".into()] },
        ])
    }

    fn cookies(&self, _: &firefox::Profile, hosts: &[String], _: i64) -> Result<Vec<firefox::Cookie>, &'static str> {
        Ok(hosts
            .iter()
            .map(|host| firefox::Cookie {
                name: "sid".into(),
                value: "secret".into(),
                host: host.clone(),
                path: "/".into(),
                secure: true,
                http_only: true,
                same_site: None,
                expires: 2.0e9,
            })
            .collect())
    }
}

fn world() -> (Arc<Pane>, Arc<Fake>, Arc<FakeHome>) {
    let (fake, home) = (Arc::new(Fake::default()), Arc::new(FakeHome::default()));
    let pane = Pane::new(fake.clone(), home.clone(), Handle::current());
    let _ = fake.pane.set(Arc::downgrade(&pane));
    (pane, fake, home)
}

async fn agent(pane: &Arc<Pane>, conversation: &str, tab: &str, request: Request) -> Result<Page, String> {
    PaneBrowser(pane.clone()).act(conversation.into(), tab.into(), request).await
}

async fn open(pane: &Arc<Pane>, conversation: &str, tab: &str, url: &str) -> Page {
    agent(pane, conversation, tab, Request::Open(url.into())).await.unwrap()
}

/// The profile a log line `open <view> <profile>` names.
fn profile_of(log: &[String], view: &str) -> Vec<String> {
    log.iter().filter_map(|line| line.strip_prefix(&format!("open {view} "))).map(str::to_string).collect()
}

#[tokio::test(start_paused = true)]
async fn the_agent_opens_a_page_on_a_private_profile_and_reads_it() {
    let (pane, fake, home) = world();
    let page = open(&pane, "c", "t1", A).await;
    assert_eq!((page.url.as_str(), page.title.as_str(), page.text.as_str()), (A, "Fake page", "Hello"));
    assert_eq!(page.picture.as_deref(), Some(&b"jpeg"[..]), "a picture of what is in view");
    let log = fake.log();
    assert_eq!(log.len(), 2, "{log:?}");
    assert!(log[0].starts_with("open site faber-pane-") && log[1] == format!("load site {A}"), "{log:?}");
    assert_eq!(
        home.events().into_iter().filter(|e| !matches!(e, PaneEvent::Tabs(_))).collect::<Vec<_>>(),
        [
            PaneEvent::Busy { conversation: "c".into(), tab: "t1".into(), busy: true },
            PaneEvent::Loading(true),
            PaneEvent::Loading(false),
            PaneEvent::Page(A.into()),
            PaneEvent::Busy { conversation: "c".into(), tab: "t1".into(), busy: false },
        ],
        "the screen hears the page the person sees, and that the agent worked"
    );
    // The page is kept in the conversation's tab once it settled.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let seen = crate::lock(&home.seen).clone();
    assert!(seen.contains(&("c".into(), Some("t1".into()), A.into(), Some("Fake page".into()))), "{seen:?}");
}

#[tokio::test(start_paused = true)]
async fn only_web_pages_open_and_a_refused_address_opens_no_view() {
    let (pane, fake, _) = world();
    for bad in ["file:///C:/x", "http://tauri.localhost/", "https://ipc.localhost/x", "javascript:alert(1)", "nonsense"] {
        assert!(agent(&pane, "c", "t1", Request::Open(bad.into())).await.is_err(), "{bad}");
    }
    assert!(!pane.show_page("c", "file:///C:/x").await && !pane.go("c", "data:text/html,x").await);
    assert!(fake.log().is_empty(), "{:?}", fake.log());
}

#[tokio::test(start_paused = true)]
async fn a_click_runs_only_on_a_page_of_the_same_conversation_that_was_read() {
    let (pane, fake, _) = world();
    let early = agent(&pane, "c", "t1", Request::Click("More".into())).await;
    assert!(early.unwrap_err().starts_with("no page of yours is open"));
    open(&pane, "c", "t1", A).await;
    let other = agent(&pane, "d", "t1", Request::Read).await;
    assert!(other.is_err(), "another conversation's agent never reads it");
    assert!(agent(&pane, "c", "t1", Request::Click("More".into())).await.is_ok());
    let acted: Vec<Value> = fake
        .calls_of("Runtime.evaluate")
        .into_iter()
        .filter(|p| p["expression"].as_str().is_some_and(|e| e.contains("\"kind\":\"click\"") && !e.contains("\"probe\"")))
        .collect();
    assert_eq!(acted.len(), 1);
    assert!(acted[0]["expression"].as_str().unwrap().contains(&format!("\"at\":\"{A}\"")), "it runs on the address that was read");
    assert_eq!(acted[0]["contextId"], 7, "in the world of Faber's own");
}

#[tokio::test(start_paused = true)]
async fn the_agent_waits_while_the_person_has_the_pane_and_then_hears_that_they_used_it() {
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    assert!(!pane.place(7, 1, 10.0, 20.0, 800.0, 600.0).await, "before the screen said it loaded, no box places the pane");
    pane.park(7, 0);
    assert!(!pane.place(7, 1, f64::NAN, 0.0, 10.0, 10.0).await && !pane.place(7, 1, 0.0, 0.0, 0.0, 10.0).await);
    assert!(pane.place(7, 1, 10.0, 20.0, 800.0, 600.0).await);
    assert!(fake.log().contains(&"place site 10 20 800 600".to_string()), "{:?}", fake.log());
    let waiting = tokio::spawn({
        let pane = pane.clone();
        async move { agent(&pane, "c", "t1", Request::Read).await }
    });
    tokio::time::sleep(Duration::from_secs(31)).await;
    let refused = waiting.await.unwrap();
    assert!(refused.unwrap_err().starts_with("the person is using Faber's browser"));
    // The person looks at another site, then hands the pane back.
    pane.event(View::Main, ViewEvent::Started { url: "https://docs.rs/x?code=1".into() });
    pane.event(View::Main, ViewEvent::Finished { url: "https://docs.rs/x?code=1".into() });
    pane.park(7, 1);
    assert_eq!(fake.log().last().map(String::as_str), Some("place site parked"));
    let page = agent(&pane, "c", "t1", Request::Read).await.unwrap();
    assert!(page.person, "the agent hears that the person used it");
    assert_eq!(page.visited, ["docs.rs"], "by the site's name only");
    let again = agent(&pane, "c", "t1", Request::Read).await.unwrap();
    assert!(!again.person && again.visited.is_empty(), "and only once");
}

#[tokio::test(start_paused = true)]
async fn a_pane_nobody_uses_closes_and_the_next_page_is_a_new_one() {
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    tokio::time::sleep(rules::IDLE + Duration::from_secs(10)).await;
    assert_eq!(fake.logged("close site"), 1, "{:?}", fake.log());
    assert!(agent(&pane, "c", "t1", Request::Read).await.is_err(), "no page is open any more");
    open(&pane, "c", "t1", A).await;
    let profiles = profile_of(&fake.log(), "site");
    assert_eq!(profiles.len(), 2);
    assert_ne!(profiles[0], profiles[1], "a pane made later never shares a profile with an earlier one");
}

#[tokio::test(start_paused = true)]
async fn a_pane_on_view_does_not_close_when_idle() {
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    pane.park(7, 0);
    assert!(pane.place(7, 1, 0.0, 0.0, 400.0, 300.0).await);
    tokio::time::sleep(rules::IDLE * 2).await;
    assert_eq!(fake.logged("close"), 0);
}

#[tokio::test(start_paused = true)]
async fn another_conversation_gets_a_pane_of_its_own_on_a_new_profile() {
    let (pane, fake, _) = world();
    open(&pane, "a", "t1", A).await;
    open(&pane, "b", "t1", B).await;
    let log = fake.log();
    let clear = log.iter().position(|l| l == "clear site").expect("the old page's data goes while it runs");
    let close = log.iter().position(|l| l == "close site").expect("and the old pane closes");
    let reopen = log.iter().rposition(|l| l.starts_with("open site ")).unwrap();
    assert!(clear < close && close < reopen, "{log:?}");
    let profiles = profile_of(&log, "site");
    assert_ne!(profiles[0], profiles[1]);
    assert_eq!(fake.urls.lock().unwrap()["site"], B);
}

#[tokio::test(start_paused = true)]
async fn the_agent_s_second_tab_loads_behind_on_the_profile_of_the_first() {
    let (pane, fake, home) = world();
    assert!(pane.show_page("c", A).await, "the person's tab");
    let second = {
        let mut tabs = crate::lock(&home.tabs);
        tabs.get_mut("c").unwrap().add(String::new(), String::new())
    };
    let page = open(&pane, "c", &second, B).await;
    assert_eq!(page.url, B);
    let log = fake.log();
    let (front, behind) = (profile_of(&log, "site"), profile_of(&log, "site-agent"));
    assert_eq!((front.len(), behind.len()), (1, 1), "{log:?}");
    assert_eq!(front, behind, "one conversation's sign-ins are one profile");
    assert!(log.contains(&format!("load site {A}")) && log.contains(&format!("load site-agent {B}")), "{log:?}");
    assert_eq!(fake.urls.lock().unwrap()["site"], A, "the person's page stays as it was");
    pane.close();
    assert_eq!(fake.logged("close site-agent"), 1, "the pane behind never outlives the first");
}

#[tokio::test(start_paused = true)]
async fn forgetting_signins_closes_both_views_and_reopens_on_a_new_profile() {
    let (pane, fake, home) = world();
    assert!(pane.show_page("c", A).await);
    let second = crate::lock(&home.tabs).get_mut("c").unwrap().add(String::new(), String::new());
    open(&pane, "c", &second, B).await;
    pane.cookie_forget("c".into()).await.unwrap();
    let log = fake.log();
    let profiles = profile_of(&log, "site");
    assert_eq!(profiles.len(), 2);
    assert_ne!(profiles[0], profiles[1]);
    assert_eq!(fake.logged("close site-agent"), 1);
    assert!(!pane.behind.as_ref().unwrap().is_open());
}

#[tokio::test(start_paused = true)]
async fn a_view_that_is_gone_closes_the_pane_and_its_late_reports_change_nothing() {
    let (pane, fake, home) = world();
    open(&pane, "c", "t1", A).await;
    let heard = home.events().len();
    pane.event(View::Main, ViewEvent::Gone);
    assert_eq!(fake.logged("close site"), 1);
    pane.event(View::Main, ViewEvent::Started { url: B.into() });
    pane.event(View::Main, ViewEvent::Finished { url: B.into() });
    pane.event(View::Behind, ViewEvent::Titled);
    assert_eq!(home.events().len(), heard, "a report after the close is ignored");
    assert!(agent(&pane, "c", "t1", Request::Read).await.is_err());
}

#[tokio::test(start_paused = true)]
async fn a_pane_whose_first_page_fails_closes_instead_of_waiting_blank() {
    let (pane, fake, _) = world();
    fake.fail_load.store(true, Ordering::Relaxed);
    assert!(agent(&pane, "c", "t1", Request::Open(A.into())).await.is_err());
    assert_eq!(fake.logged("close site"), 1, "{:?}", fake.log());
    fake.fail_load.store(false, Ordering::Relaxed);
    open(&pane, "c", "t1", A).await;
    assert_eq!(fake.logged("open site "), 2, "the next page makes a new view");
}

#[tokio::test(start_paused = true)]
async fn a_page_that_stops_answering_closes_the_pane() {
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    *crate::lock(&fake.hang) = Some("Page.getFrameTree");
    let error = agent(&pane, "c", "t1", Request::Read).await.unwrap_err();
    assert_eq!(error, "the page stopped answering");
    assert_eq!(fake.logged("close site"), 1);
}

#[tokio::test(start_paused = true)]
async fn the_screen_size_is_drawn_as_that_screen_for_the_agent_and_fitted_for_the_person() {
    let (pane, fake, _) = world();
    let info = pane.site_size(true, Some("390x844".into())).await.unwrap();
    assert_eq!(info["now"], "390x844");
    assert!(info["sizes"].as_array().is_some_and(|s| !s.is_empty()));
    let page = open(&pane, "c", "t1", A).await;
    assert_eq!(page.size.map(|s| s.name()).as_deref(), Some("390x844"));
    let drawn = fake.calls_of("Emulation.setDeviceMetricsOverride");
    assert_eq!((drawn[0]["width"].as_u64(), drawn[0]["mobile"].as_bool()), (Some(390), Some(true)));
    assert_eq!(fake.calls_of("Emulation.setTouchEmulationEnabled")[0]["enabled"], true);
    // The person sees it shrunk to fit their box, once per box.
    pane.park(7, 0);
    assert!(pane.place(7, 1, 0.0, 0.0, 195.0, 422.0).await);
    let drawn = fake.calls_of("Emulation.setDeviceMetricsOverride");
    assert_eq!(drawn.last().unwrap()["scale"], 0.5);
    assert!(pane.place(7, 1, 0.0, 0.0, 195.0, 422.0).await);
    assert_eq!(fake.calls_of("Emulation.setDeviceMetricsOverride").len(), drawn.len(), "the same box again sends nothing");
    // Picking the pane's own size gives the window back.
    pane.site_size(true, None).await.unwrap();
    assert_eq!(fake.calls_of("Emulation.clearDeviceMetricsOverride").len(), 1);
    assert_eq!(fake.calls_of("Emulation.setTouchEmulationEnabled").last().unwrap()["enabled"], false);
}

#[tokio::test(start_paused = true)]
async fn the_agent_looks_at_several_sizes_and_the_page_comes_back_to_its_own() {
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    let sizes = vec![faber_engine::screens::named("1920x1080").unwrap(), faber_engine::screens::named("390x844").unwrap()];
    let page = agent(&pane, "c", "t1", Request::Sizes(sizes)).await.unwrap();
    assert_eq!(page.looks.len(), 2);
    assert!(page.looks.iter().all(|l| l.picture.is_some() && l.turn.is_none()));
    let widths: Vec<u64> = fake.calls_of("Emulation.setDeviceMetricsOverride").iter().filter_map(|p| p["width"].as_u64()).collect();
    assert_eq!(widths, [1920, 390], "{widths:?}");
    assert_eq!(fake.calls_of("Emulation.clearDeviceMetricsOverride").len(), 1, "and back at the pane's own size");
}

#[tokio::test(start_paused = true)]
async fn the_page_takes_the_corners_of_the_card_once_per_change() {
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    pane.set_round(12.0, [1, 2, 3]).await;
    let added = fake.calls_of("Page.addScriptToEvaluateOnNewDocument");
    assert_eq!(added.len(), 1);
    let source = added[0]["source"].as_str().unwrap();
    assert!(source.contains("12") && source.contains("1, 2, 3") && !source.contains("__R__"), "{source}");
    assert_eq!(added[0]["worldName"], "faber-round");
    pane.set_round(12.0, [1, 2, 3]).await;
    assert_eq!(fake.calls_of("Page.addScriptToEvaluateOnNewDocument").len(), 1, "the same corners again send nothing");
    pane.set_round(500.0, [1, 2, 3]).await;
    assert_eq!(fake.calls_of("Page.removeScriptToEvaluateOnNewDocument")[0]["identifier"], "script0", "the old script goes first");
    let added = fake.calls_of("Page.addScriptToEvaluateOnNewDocument");
    assert!(added[1]["source"].as_str().unwrap().contains("32"), "no corner is rounder than the card's");
    pane.set_round(f64::NAN, [0, 0, 0]).await;
    assert!(
        fake.calls_of("Page.addScriptToEvaluateOnNewDocument")[2]["source"].as_str().unwrap().contains("const r = 0;"),
        "an odd radius is square"
    );
}

#[tokio::test(start_paused = true)]
async fn a_pick_on_the_persons_page_comes_back_masked_and_with_a_picture_only_when_nothing_secret_is_in_it() {
    let (pane, fake, _) = world();
    assert_eq!(pane.site_pick("c".into(), true).await.unwrap(), json!({ "ended": true }), "no page, no pick mode");
    open(&pane, "c", "t1", A).await;
    assert_eq!(pane.site_pick("c".into(), true).await.unwrap(), json!({ "ended": true }), "a page out of sight is not the person's");
    pane.park(7, 0);
    assert!(pane.place(7, 1, 0.0, 0.0, 400.0, 300.0).await);
    assert_eq!(pane.site_pick("d".into(), true).await.unwrap(), json!({ "ended": true }), "only the conversation whose page it is");
    *crate::lock(&fake.pick) = json!({ "ok": true, "waiting": true });
    assert_eq!(pane.site_pick("c".into(), true).await.unwrap(), json!({ "waiting": true }));
    let waits = fake.calls_of("Runtime.evaluate");
    assert_eq!(waits.last().unwrap()["awaitPromise"], true, "the page answers once the person picks or the wait ends");
    let picked = |text: &str, secret: bool, near: &[&str], href: &str| {
        json!({ "ok": true, "turn": "", "picked": {
        "role": "button", "name": "Save", "text": text, "selector": "#save", "secret": secret, "near": near, "href": href,
        "rect": [10, 20, 80, 30], "x": 0, "y": 100, "vw": 800, "vh": 600,
    } })
    };
    *crate::lock(&fake.pick) = picked("Save changes", false, &[], &format!("{A}#top"));
    let answer = pane.site_pick("c".into(), true).await.unwrap();
    assert_eq!(
        answer["picked"],
        json!({ "role": "button", "name": "Save", "text": "Save changes", "selector": "#save", "page": A }),
        "no query"
    );
    assert!(answer["picture"].is_string(), "a plain button comes with its picture");
    let clip = fake.calls_of("Page.captureScreenshot").last().unwrap()["clip"].clone();
    assert_eq!(
        (clip["x"].as_f64(), clip["y"].as_f64(), clip["width"].as_f64(), clip["scale"].as_f64()),
        (Some(10.0), Some(120.0), Some(80.0), Some(2.0)),
        "only its own box, scrolled"
    );
    let shots = fake.calls_of("Page.captureScreenshot").len();
    let late = format!("{} sk-live-4eC39HqLyjWDarjtT1zdp7dc", "a".repeat(185));
    *crate::lock(&fake.pick) = picked(&late, false, &[], A);
    let answer = pane.site_pick("c".into(), true).await.unwrap();
    assert_eq!(
        answer["picked"]["text"],
        format!("{} [secret hidden]", "a".repeat(185)).chars().take(200).collect::<String>(),
        "masked whole, then cut"
    );
    assert!(answer["picture"].is_null(), "a picture would show the key");
    *crate::lock(&fake.pick) = picked("[hidden]", true, &[], A);
    assert!(pane.site_pick("c".into(), true).await.unwrap()["picture"].is_null(), "nor a password field");
    *crate::lock(&fake.pick) = picked("Save", false, &["ghp_16C7e42F292c6912E7710c838347Ae178B4a"], A);
    assert!(pane.site_pick("c".into(), true).await.unwrap()["picture"].is_null(), "nor a field beside it that holds a key");
    *crate::lock(&fake.pick) = picked("Save", false, &[], B);
    let other = pane.site_pick("c".into(), true).await.unwrap();
    assert!(other["picked"].is_object() && other["picture"].is_null(), "another document than the view's: words, never its pixels");
    assert_eq!(fake.calls_of("Page.captureScreenshot").len(), shots);
    assert_eq!(pane.site_pick("c".into(), false).await.unwrap(), json!({ "ended": true }));
    assert!(fake.calls_of("Runtime.evaluate").last().unwrap()["expression"].as_str().unwrap().contains("\"kind\":\"unpick\""));
}

#[tokio::test(start_paused = true)]
async fn back_forward_and_reload_work_on_the_page_the_person_looks_at_only() {
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    assert!(!pane.step("c", "back").await, "a pane out of sight is not the person's to move");
    pane.park(7, 0);
    assert!(pane.place(7, 1, 0.0, 0.0, 400.0, 300.0).await);
    assert_eq!(pane.site_history("c".into()).await.unwrap(), [true, true]);
    assert_eq!(pane.site_history("d".into()).await.unwrap(), [false, false]);
    assert!(!pane.step("d", "back").await);
    assert!(pane.step("c", "back").await && pane.step("c", "forward").await && pane.step("c", "reload").await);
    assert!(!pane.step("c", "sideways").await);
    let to: Vec<Value> = fake.calls_of("Page.navigateToHistoryEntry").iter().map(|p| p["entryId"].clone()).collect();
    assert_eq!(to, [10, 12]);
    assert_eq!(fake.calls_of("Page.reload").len(), 1);
}

#[tokio::test(start_paused = true)]
async fn live_reload_captures_the_existing_main_tab_and_waits_while_history_is_showing() {
    let (pane, fake, home) = world();
    fake.follow_reload.store(true, Ordering::Relaxed);
    let local = "http://localhost:4321/";
    assert!(pane.site_open("c".into(), local.into()).await.unwrap());
    pane.park(7, 0);
    assert!(pane.place(7, 1, 0.0, 0.0, 400.0, 300.0).await);
    let browser = PaneBrowser(pane.clone());
    browser.project_edited("other");
    browser.project_edited("c");
    tokio::time::timeout(Duration::from_secs(3), home.live_saved.notified()).await.unwrap();
    assert_eq!(*crate::lock(&home.live_pictures), [("c".into(), Some("current-part".into()), b"jpeg".to_vec())]);
    assert_eq!(fake.calls_of("Page.reload").len(), 1);
    assert_eq!(fake.logged("open "), 1, "the capture uses the existing view");
    assert!(crate::lock(&fake.calls).iter().any(|(view, method, _)| *view == View::Main && *method == "Page.captureScreenshot"));

    pane.park(7, 1);
    browser.project_edited("c");
    tokio::time::advance(Duration::from_secs(3)).await;
    assert_eq!(fake.calls_of("Page.reload").len(), 1);
    assert!(pane.place(7, 2, 0.0, 0.0, 400.0, 300.0).await);
    tokio::time::timeout(Duration::from_secs(8), home.live_saved.notified()).await.unwrap();
    assert_eq!(fake.calls_of("Page.reload").len(), 2);
    assert_eq!(crate::lock(&home.live_pictures).len(), 2, "the last reload supplies a picture after the ten-second interval");
}

#[tokio::test(start_paused = true)]
async fn live_reload_keeps_pending_edits_and_capture_limits_separate_for_two_conversations() {
    let (pane, fake, home) = world();
    fake.follow_reload.store(true, Ordering::Relaxed);
    let browser = PaneBrowser(pane.clone());
    let first = "http://localhost:4321/";
    let second = "http://localhost:4322/";
    assert!(pane.site_open("first".into(), first.into()).await.unwrap());
    pane.park(7, 0);
    browser.project_edited("first");
    assert!(pane.site_open("second".into(), second.into()).await.unwrap());
    browser.project_edited("second");
    assert!(pane.place(7, 1, 0.0, 0.0, 400.0, 300.0).await);
    tokio::time::timeout(Duration::from_secs(3), home.live_saved.notified()).await.unwrap();
    assert!(pane.site_open("first".into(), first.into()).await.unwrap());
    assert!(pane.place(7, 2, 0.0, 0.0, 400.0, 300.0).await);
    tokio::time::timeout(Duration::from_secs(3), home.live_saved.notified()).await.unwrap();
    let owners: Vec<_> = crate::lock(&home.live_pictures).iter().map(|(owner, _, _)| owner.clone()).collect();
    assert_eq!(owners, ["second", "first"]);

    browser.project_edited("first");
    browser.clear_live_reload("first");
    tokio::time::advance(Duration::from_secs(4)).await;
    assert_eq!(fake.calls_of("Page.reload").len(), 2);
    assert!(crate::lock(&pane.state).live_reload.contains_key("second"));
}

#[tokio::test]
async fn sign_ins_come_over_to_one_conversation_only_and_go_when_forgotten() {
    let (pane, fake, _) = world();
    assert!(pane.site_open("c".into(), A.into()).await.unwrap());
    let profiles = pane.cookie_profiles().await.unwrap();
    assert_eq!(profiles, json!([{ "id": "firefox/a", "name": "Default", "lastUsed": true }]));
    let listed = pane.cookie_sites("firefox/a".into()).await.unwrap();
    let ticket = listed["ticket"].as_str().unwrap().to_string();
    assert_eq!(listed["sites"][1], json!({ "name": "other.org", "cookies": 1, "kind": "money" }));
    assert!(!listed.to_string().contains("secret"), "no cookie crosses into the screen");
    assert_eq!(pane.cookie_import("c".into(), "wrong".into(), vec!["example.com".into()]).await, Err("error.cookies.stale".into()));
    assert_eq!(pane.cookie_import("c".into(), ticket.clone(), vec!["nothing.net".into()]).await, Err("error.cookies.stale".into()));
    assert_eq!(pane.cookie_import("c".into(), ticket, vec!["example.com".into()]).await, Ok(1));
    assert_eq!(pane.cookie_held("c".into()).await.unwrap(), ["example.com"]);
    assert_eq!(pane.cookie_held("d".into()).await.unwrap(), Vec::<String>::new());
    let set = fake.calls_of("Network.setCookies");
    assert_eq!(set.len(), 1);
    assert_eq!(set[0]["cookies"][0]["domain"], ".example.com");
    assert_eq!(fake.calls_of("Page.reload").len(), 1, "the page on view loads again with them");
    // Another conversation's page never gets them.
    assert!(pane.site_open("d".into(), B.into()).await.unwrap());
    assert_eq!(fake.calls_of("Network.setCookies").len(), 1);
    // Its own conversation's next pane does, before the page loads.
    assert!(pane.site_open("c".into(), A.into()).await.unwrap());
    assert_eq!(fake.calls_of("Network.setCookies").len(), 2);
    let before = fake.logged("close site");
    pane.cookie_forget("c".into()).await.unwrap();
    assert_eq!(fake.logged("close site"), before + 1);
    assert!(pane.is_open(), "the page reopens on a fresh profile");
    assert!(pane.cookie_held("c".into()).await.unwrap().is_empty());
}

#[tokio::test]
async fn clearing_a_conversation_closes_its_page_and_empties_its_tabs() {
    let (pane, fake, home) = world();
    assert!(pane.site_open("c".into(), A.into()).await.unwrap());
    assert!(!crate::lock(&home.tabs)["c"].tabs.is_empty());
    pane.site_clear("c".into()).await.unwrap();
    assert_eq!(fake.logged("clear site"), 1);
    assert_eq!(fake.logged("close site"), 1);
    assert!(crate::lock(&home.tabs)["c"].tabs.is_empty());
    // Another conversation's page is left as it is.
    assert!(pane.site_open("d".into(), B.into()).await.unwrap());
    pane.site_clear("c".into()).await.unwrap();
    assert_eq!(fake.logged("close site"), 1);
}

#[tokio::test]
async fn the_person_s_tab_steps_answer_with_the_tabs_and_the_tab_they_concern() {
    let (pane, _, home) = world();
    let answer = pane.site_tab("c".into(), "new".into(), None).await.unwrap().unwrap();
    assert_eq!(answer["tab"], "t1");
    assert_eq!(answer["tabs"]["front"], "t1");
    assert_eq!(pane.site_tab("c".into(), "bring".into(), None).await, Ok(None), "a step that names no tab it needs does nothing");
    assert_eq!(pane.site_tab("c".into(), "nonsense".into(), Some("t1".into())).await, Ok(None));
    assert!(home.events().contains(&PaneEvent::Tabs("c".into())), "the strip hears of it");
}

#[tokio::test]
async fn the_screen_hears_the_pane_by_the_names_it_always_had() {
    let wire: Vec<_> = [
        PaneEvent::Loading(true),
        PaneEvent::Page("u".into()),
        PaneEvent::Tabs("c".into()),
        PaneEvent::Busy { conversation: "c".into(), tab: "t".into(), busy: false },
    ]
    .iter()
    .map(PaneEvent::wire)
    .collect();
    assert_eq!(
        wire,
        [
            ("faber:site-loading", json!(true)),
            ("faber:site", json!("u")),
            ("faber:site-tabs", json!("c")),
            ("faber:site-busy", json!({ "conversation": "c", "tab": "t", "busy": false })),
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn the_agent_hears_what_the_page_did_once_and_a_watch_waits_for_news() {
    let (pane, _fake, _) = world();
    open(&pane, "c", "t1", A).await;
    pane.event(View::Main, ViewEvent::Saw { line: "request failed: POST example.org/api/save 500".into() });
    pane.event(View::Main, ViewEvent::Saw { line: "request failed: POST example.org/api/save 500".into() });
    pane.event(View::Main, ViewEvent::Saw { line: "console error: token sk-live-4eC39HqLyjWDarjtT1zdp7dc\nrejected".into() });
    let page = agent(&pane, "c", "t1", Request::Read).await.unwrap();
    assert_eq!(page.seen.len(), 2, "a repeat of the line before is not kept again: {:?}", page.seen);
    assert!(!page.seen[1].contains('\n'));
    let told = faber_engine::browser::result_text(&page);
    assert!(told.contains("Since your last call") && told.contains("POST example.org/api/save 500"), "{told}");
    assert!(!told.contains("sk-live-4eC39"), "a key a page wrote is masked: {told}");
    assert!(agent(&pane, "c", "t1", Request::Read).await.unwrap().seen.is_empty(), "and only once");
    // A watch with nothing to hear gives up after its time; with news it answers at once.
    let waiting = tokio::spawn({
        let pane = pane.clone();
        async move { agent(&pane, "c", "t1", Request::Watch(20)).await }
    });
    tokio::time::sleep(Duration::from_secs(2)).await;
    pane.event(View::Main, ViewEvent::Saw { line: "page error: boom".into() });
    assert_eq!(waiting.await.unwrap().unwrap().seen, ["page error: boom"]);
    let quiet = agent(&pane, "c", "t1", Request::Watch(3)).await.unwrap();
    assert!(quiet.seen.is_empty());
    pane.event(View::Main, ViewEvent::Gone);
    assert!(agent(&pane, "c", "t1", Request::Read).await.is_err(), "the page is gone");
}

#[tokio::test(start_paused = true)]
async fn a_flow_runs_its_steps_in_order_stops_at_the_first_that_fails_and_reads_once() {
    use faber_engine::browser::Step;
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    let flow = vec![
        Step::Act(Request::Click("More".into())),
        Step::Assert { text: "hello".into(), absent: false },
        Step::Assert { text: "gone".into(), absent: true },
        Step::Act(Request::Back),
    ];
    let page = agent(&pane, "c", "t1", Request::Steps(flow)).await.unwrap();
    assert_eq!(page.steps.len(), 3, "the fourth step never ran: {:?}", page.steps);
    assert!(page.steps[0].contains("done") && page.steps[2].contains("failed: that text is still on the page"), "{:?}", page.steps);
    let told = faber_engine::browser::result_text(&page);
    assert!(told.contains("The flow, step by step") && told.contains("3. check \"gone\" is gone - failed"), "{told}");
    let ran = |kind: &str| {
        fake.calls_of("Runtime.evaluate")
            .iter()
            .filter(|p| p["expression"].as_str().is_some_and(|e| e.contains(&format!("\"kind\":\"{kind}\"")) && !e.contains("\"probe\"")))
            .count()
    };
    assert_eq!((ran("click"), ran("back")), (1, 0));
    // Open, then act on it: the page a step left is the one the next step works on, with no read between them.
    let flow = vec![Step::Act(Request::Open(A.into())), Step::Act(Request::Click("More".into())), Step::Act(Request::Click("Next".into()))];
    let page = agent(&pane, "c", "t1", Request::Steps(flow)).await.unwrap();
    assert!(page.steps.len() == 3 && page.steps.iter().all(|s| s.ends_with("done")), "{:?}", page.steps);
    // A wait for text that never comes gives up with its reason, after its seconds.
    let waited = agent(&pane, "c", "t1", Request::Steps(vec![Step::Wait { text: Some("never".into()), seconds: 2 }])).await.unwrap();
    assert!(waited.steps[0].contains("failed: that text did not appear"), "{:?}", waited.steps);
    // What the page keeps for the person fails its step, and nothing after it runs.
    let flow = vec![Step::Act(Request::Click("Pay now".into())), Step::Act(Request::Click("More".into()))];
    let paid = agent(&pane, "c", "t1", Request::Steps(flow)).await.unwrap();
    assert!(paid.steps.len() == 1 && paid.steps[0].contains("failed: the page asks for a payment"), "{:?}", paid.steps);
}

/// What the person does in the pane ends what the agent was doing there: a flow stops for good, even once they gave the pane
/// back, and they get the pane only after a drag let the button go.
#[tokio::test(start_paused = true)]
async fn a_flow_never_goes_on_after_the_person_took_the_pane_and_a_drag_ends_before_they_have_it() {
    use faber_engine::browser::Step;
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    pane.park(7, 0);
    let clicks = || {
        let ran = |p: &&Value| p["expression"].as_str().is_some_and(|e| e.contains("\"kind\":\"click\"") && !e.contains("\"probe\""));
        fake.calls_of("Runtime.evaluate").iter().filter(ran).count()
    };
    let flow =
        vec![Step::Act(Request::Click("More".into())), Step::Wait { text: None, seconds: 10 }, Step::Act(Request::Click("Next".into()))];
    let running = tokio::spawn({
        let pane = pane.clone();
        async move { agent(&pane, "c", "t1", Request::Steps(flow)).await }
    });
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert!(pane.place(7, 1, 10.0, 20.0, 800.0, 600.0).await);
    pane.park(7, 1);
    let page = running.await.unwrap().unwrap();
    assert!(page.steps[2].contains("3. click") && page.steps[2].contains("failed: the person took over"), "{:?}", page.steps);
    assert_eq!(clicks(), 1, "nothing is clicked on the page they used");

    let sent = || fake.calls_of("Input.dispatchMouseEvent");
    let dragging = tokio::spawn({
        let pane = pane.clone();
        async move { agent(&pane, "c", "t1", Request::At { x: 40, y: 50, to: Some((90, 50)) }).await }
    });
    while sent().len() < 4 {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(pane.place(7, 2, 10.0, 20.0, 800.0, 600.0).await);
    let at_place = sent();
    assert_eq!(at_place.last().unwrap()["type"], "mouseReleased", "{at_place:?}");
    assert!(dragging.await.unwrap().is_err(), "the agent hears that they took it");
    assert_eq!(sent().len(), at_place.len(), "and nothing more is sent");
}

#[tokio::test(start_paused = true)]
async fn a_picture_comes_only_when_asked_and_a_point_is_clicked_only_where_there_is_no_control() {
    use faber_engine::browser::Shot;
    let (pane, fake, _) = world();
    open(&pane, "c", "t1", A).await;
    assert!(agent(&pane, "c", "t1", Request::Read).await.unwrap().shot.is_none(), "a read has no picture for the agent");
    let shot = agent(&pane, "c", "t1", Request::Shot(Shot::Labeled)).await.unwrap();
    assert_eq!(shot.shot.as_deref(), Some(&b"jpeg"[..]));
    assert_eq!(faber_engine::browser::look_pictures(&shot).len(), 1);
    let drawn = |kind: &str| {
        fake.calls_of("Runtime.evaluate")
            .iter()
            .filter(|p| p["expression"].as_str().is_some_and(|e| e.contains(&format!("\"kind\":\"{kind}\""))))
            .count()
    };
    assert_eq!((drawn("label"), drawn("unlabel")), (1, 1), "the numbers go on for the picture and come off again");
    let zoom = agent(&pane, "c", "t1", Request::Shot(Shot::Region { x: 10, y: 20, width: 100, height: 50 })).await.unwrap();
    let clip = fake.calls_of("Page.captureScreenshot").pop().unwrap()["clip"].clone();
    assert_eq!((clip["width"].as_f64(), clip["height"].as_f64()), (Some(100.0), Some(50.0)));
    assert!(clip["scale"].as_f64().unwrap() > 4.0 - 1e-9 && zoom.shot.is_some(), "a small region is enlarged: {clip}");
    // A point with no control is clicked with the mouse; a drag moves in steps; a control is refused, with nothing sent.
    let sent = || fake.calls_of("Input.dispatchMouseEvent").len();
    agent(&pane, "c", "t1", Request::At { x: 40, y: 50, to: None }).await.unwrap();
    assert_eq!(sent(), 3);
    agent(&pane, "c", "t1", Request::At { x: 40, y: 50, to: Some((90, 50)) }).await.unwrap();
    assert!(sent() > 3 + 8, "{}", sent());
    let before = sent();
    let refused = agent(&pane, "c", "t1", Request::At { x: 13, y: 5, to: None }).await.unwrap_err();
    assert!(refused.contains("Buy now") && refused.contains("by its number"), "{refused}");
    let asked = fake.calls_of("Runtime.evaluate").pop().unwrap()["expression"].as_str().unwrap().to_string();
    assert!(asked.contains("\"kind\":\"at\"") && asked.contains(&format!("\"at\":\"{A}\"")), "on the address that was read");
    assert_eq!(sent(), before);
    assert!(!fake.calls_of("Emulation.setFocusEmulationEnabled").is_empty(), "a covered pane keeps its focus");
}
