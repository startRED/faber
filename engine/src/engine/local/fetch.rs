//! What Faber brings for the models of this PC, each only when the person asks: a model from its page, or the engine from
//! llama.cpp's releases. One at a time and in order. What came stays on the disk, so a pause, a lost connection or a restart goes
//! on from there, and nothing takes its real name until every byte is the one its source announced.
//! Cost: one task and one megabyte while something is coming; nothing otherwise.
use super::*;
use crate::install;
use local_models::{Download, hub};
use std::time::Instant;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

const TELL_EVERY: Duration = Duration::from_millis(500);
/// Tries in a row that bring nothing new before the download waits for the person.
const TRIES: u32 = if cfg!(test) { 2 } else { 6 };
/// What stays free on the disk: Windows and the person's own work need it.
const SPARE: u64 = 1024 * 1024 * 1024;

/// One download as the page shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LocalDownload {
    pub id: String,
    pub name: String,
    /// It is the engine, not a model.
    pub engine: bool,
    pub state: DownloadState,
    pub size: u64,
    pub done: u64,
    /// Bytes a second.
    pub speed: u64,
    /// Why it stopped by itself.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadState {
    /// Another one goes first.
    Waiting,
    Running,
    /// Reading what is on the disk against what the source announced.
    Checking,
    /// Taking its place, for seconds: it can no longer be stopped.
    Installing,
    Paused,
    /// It is here, and off the list.
    Done,
    /// The person gave it up.
    Gone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadAction {
    Pause,
    Resume,
    Cancel,
}

/// The downloads under way. After a restart all of them wait for the person.
#[derive(Default)]
pub struct Fetches {
    /// The ones to bring, in order.
    wanted: Vec<String>,
    running: Option<LocalDownload>,
    /// Dropped, it ends the one running.
    stop: Option<oneshot::Sender<()>>,
    /// Its number. A task that ends after it was stopped speaks for nothing.
    run: u64,
    /// The last task. The next one waits for it to be over: two never write to one file.
    task: Option<JoinHandle<()>>,
    failed: BTreeMap<String, String>,
    /// The engine the person had chosen when they asked for Faber's, which takes its place. One chosen later stays.
    replaces: Option<PathBuf>,
}

impl Fetches {
    pub(super) fn status(&self, download: &Download) -> LocalDownload {
        if let Some(running) = self.running.as_ref().filter(|running| running.id == download.id) {
            return running.clone();
        }
        LocalDownload {
            id: download.id.clone(),
            name: download.name.clone(),
            engine: download.engine,
            state: if self.wanted.contains(&download.id) { DownloadState::Waiting } else { DownloadState::Paused },
            size: download.size(),
            done: download.arrived(),
            speed: 0,
            error: self.failed.get(&download.id).cloned(),
        }
    }

    /// Whether one is coming now, so nothing should restart Faber by itself.
    pub(in crate::engine) fn busy(&self) -> bool {
        self.running.is_some()
    }

    /// Ends the one running, when it is `id`.
    fn halt(&mut self, id: &str) {
        if self.running.take_if(|running| running.id == id).is_some() {
            self.stop = None;
        }
    }

    fn installing(&self, id: &str) -> bool {
        self.running.as_ref().is_some_and(|running| running.id == id && running.state == DownloadState::Installing)
    }

    /// Faber closes: what came stays, and waits for the person.
    pub(in crate::engine) fn close(&mut self) {
        self.wanted.clear();
        self.running = None;
        self.stop = None;
    }
}

/// The same files in the same place, whatever version of the page they were read from.
fn same_files(a: &Download, b: &Download) -> bool {
    same_places(a, b) && a.files.iter().zip(&b.files).all(|(a, b)| (a.size, &a.sha256) == (b.size, &b.sha256))
}

fn same_places(a: &Download, b: &Download) -> bool {
    a.folder == b.folder && a.files.iter().map(|file| &file.path).eq(b.files.iter().map(|file| &file.path))
}

type Shared = Weak<slow_lock::Timed<Core>>;

impl Engine {
    /// The models on the site that answer to `words`.
    pub async fn search_local_models(&self, words: &str) -> Result<Vec<hub::Offer>, String> {
        let source = self.with(|c| c.local_origin());
        hub::search(words, source.as_deref()).await
    }

    /// The versions of one of them, with how each fits here.
    pub async fn local_model_versions(&self, repo: &str) -> Result<Vec<hub::Version>, String> {
        let pc = tokio::task::spawn_blocking(this_pc).await.unwrap_or_default();
        let source = self.with(|c| c.local_origin());
        hub::versions(repo, &pc, source.as_deref()).await
    }

    /// Brings one version of a model, and the engine before it on a PC that has none.
    pub async fn download_local_model(&self, repo: &str, version: &str) -> Result<(), String> {
        let repo = hub::repository(repo).ok_or("error.localModel.search")?;
        let versions = self.local_model_versions(&repo).await?;
        let version = versions.into_iter().find(|v| v.name == version).ok_or("error.localModel.noVersions")?;
        // The engine the person chose may have left: the one Faber brought is still no reason to bring it again.
        let missing = |c: &mut Core| {
            let none = c.store.local_models().is_ok_and(|saved| c.local_runner(&saved).is_err());
            none && pc::own_engine(&c.opts.data_dir).is_none()
        };
        if self.with(missing) {
            self.install_local_engine()?;
        }
        let (owner, name) = repo.split_once('/').unwrap_or(("", &repo));
        self.with(|c| {
            let saved = c.store.local_models().map_err(|fault| fault.key().to_string())?;
            let folder = folder_of(&saved, &c.opts.data_dir).join(owner).join(name);
            let name = format!("{} {}", name.trim_end_matches("-GGUF").trim_end_matches("-gguf"), version.name);
            c.fetch(Download { id: new_id(), name, engine: false, folder, files: version.files })
        })
    }

    /// Brings the engine, or the build this Faber was made with in place of an older one.
    pub fn install_local_engine(&self) -> Result<(), String> {
        let pc = this_pc();
        self.with(|c| {
            let (folder, files) = pc::engine_files(&c.opts.data_dir, &pc).ok_or("error.localModel.engineHere")?;
            c.local_fetches.replaces = c.store.local_models().map_err(|fault| fault.key().to_string())?.engine;
            c.fetch(Download { id: new_id(), name: "llama.cpp".into(), engine: true, folder, files })
        })
    }

    /// Pauses a download, goes on with it, or gives it up with what came of it.
    pub fn local_download(&self, id: &str, action: DownloadAction) -> Result<(), String> {
        self.with(|c| {
            let saved = c.store.local_models().map_err(|fault| fault.key().to_string())?;
            // Done or given up a moment ago: the page catches up by itself.
            let Some(download) = saved.downloads.iter().find(|d| d.id == id).cloned() else { return Ok(()) };
            if c.local_fetches.installing(id) {
                return Ok(());
            }
            c.local_fetches.failed.remove(id);
            match action {
                DownloadAction::Resume if c.local_fetches.wanted.iter().any(|wanted| wanted == id) => {}
                DownloadAction::Resume => c.local_fetches.wanted.push(id.into()),
                DownloadAction::Pause => {
                    c.local_fetches.wanted.retain(|wanted| wanted != id);
                    c.local_fetches.halt(id);
                }
                DownloadAction::Cancel => c.give_up(download.clone())?,
            }
            if action != DownloadAction::Cancel {
                (c.emit)(AppEvent::LocalDownload { download: c.local_fetches.status(&download) });
            }
            c.fetch_next();
            Ok(())
        })
    }

    /// Where the next downloads go. The ones under way keep their folder.
    pub fn choose_local_folder(&self, folder: PathBuf) -> Result<(), String> {
        self.with(|c| {
            c.change_local_models(move |saved| {
                saved.folder = Some(folder);
                Ok(())
            })
        })
    }
}

/// Waits for a task to be over, whatever its end.
async fn over(task: Option<JoinHandle<()>>) {
    if let Some(task) = task {
        let _ = task.await;
    }
}

/// Deletes what came of a download that was given up, and the folders it leaves empty. Whole files are the person's own.
fn clear(download: &Download) {
    for file in &download.files {
        let Some(part) = download.part(file) else { continue };
        let _ = std::fs::remove_file(&part);
        let mut folder = part.parent();
        // `remove_dir` only takes an empty one.
        while let Some(empty) = folder.filter(|dir| dir.starts_with(&download.folder) && std::fs::remove_dir(dir).is_ok()) {
            folder = empty.parent();
        }
    }
    let _ = download.folder.parent().map(std::fs::remove_dir);
}

impl Core {
    /// The loopback server that stands for every source in tests.
    fn local_origin(&self) -> Option<String> {
        self.setup_source.as_deref().and_then(install::loopback_origin)
    }

    /// Puts a download in line, or goes on with the same one when it was left halfway.
    fn fetch(&mut self, download: Download) -> Result<(), String> {
        let saved = self.store.local_models().map_err(|fault| fault.key().to_string())?;
        let there = saved.downloads.iter().find(|there| same_places(there, &download)).cloned();
        let download = match there {
            Some(there) if same_files(&there, &download) => {
                // The address names a version of the page, and the site may have dropped the old one.
                let now = Download { id: there.id, ..download };
                let kept = now.clone();
                self.change_local_models(move |saved| {
                    saved.downloads.iter_mut().filter(|d| d.id == kept.id).for_each(|d| *d = kept.clone());
                    Ok(())
                })?;
                now
            }
            there => {
                let first = download.files.first().and_then(|file| download.place(file));
                if !download.engine && saved.models.iter().any(|m| Some(&m.file) == first.as_ref()) {
                    return Err("error.localModel.already".into());
                }
                // The site changed the files since: what came of the old ones is of no use.
                if let Some(old) = there {
                    if self.local_fetches.installing(&old.id) {
                        return Err("error.localModel.already".into());
                    }
                    self.give_up(old)?;
                }
                let new = download.clone();
                self.change_local_models(move |saved| {
                    saved.downloads.push(new);
                    Ok(())
                })?;
                download
            }
        };
        self.local_fetches.failed.remove(&download.id);
        if !self.local_fetches.wanted.contains(&download.id) {
            self.local_fetches.wanted.push(download.id.clone());
        }
        (self.emit)(AppEvent::LocalDownload { download: self.local_fetches.status(&download) });
        self.fetch_next();
        Ok(())
    }

    /// Takes a download off the list with what came of it.
    fn give_up(&mut self, download: Download) -> Result<(), String> {
        self.change_local_models(|saved| {
            saved.downloads.retain(|d| d.id != download.id);
            Ok(())
        })?;
        self.local_fetches.wanted.retain(|wanted| *wanted != download.id);
        self.local_fetches.halt(&download.id);
        let gone = LocalDownload { state: DownloadState::Gone, ..self.local_fetches.status(&download) };
        (self.emit)(AppEvent::LocalDownload { download: gone });
        // While another one is coming, nothing writes to the files of this one any more. Otherwise its own task may still be
        // ending, and whatever comes next waits for both.
        let last = if self.local_fetches.running.is_none() { self.local_fetches.task.take() } else { None };
        let cleaning = self.opts.runtime.spawn(async move {
            over(last).await;
            let _ = tokio::task::spawn_blocking(move || clear(&download)).await;
        });
        if self.local_fetches.running.is_none() {
            self.local_fetches.task = Some(cleaning);
        }
        Ok(())
    }

    fn fetch_next(&mut self) {
        if self.local_fetches.running.is_some() {
            return;
        }
        let saved = self.store.local_models().unwrap_or_default();
        let wanted = self.local_fetches.wanted.iter().find_map(|id| saved.downloads.iter().find(|d| d.id == *id));
        let Some(next) = wanted.cloned() else { return };
        let running = LocalDownload { state: DownloadState::Checking, ..self.local_fetches.status(&next) };
        self.local_fetches.running = Some(running.clone());
        (self.emit)(AppEvent::LocalDownload { download: running });
        let mut roots = roots(&saved, &self.opts.data_dir);
        roots.extend(saved.models.iter().filter_map(|m| m.file.parent()).map(Path::to_path_buf));
        let (stop, stopped) = oneshot::channel();
        self.local_fetches.stop = Some(stop);
        self.local_fetches.run += 1;
        let run = self.local_fetches.run;
        let (me, last, source) = (self.me.clone(), self.local_fetches.task.take(), self.local_origin());
        // Stopped, this task still waits for the one before it: the one after it would otherwise not.
        self.local_fetches.task = Some(self.opts.runtime.spawn(async move {
            over(last).await;
            let told = Told { core: me.clone(), run, last: Mutex::new((Instant::now(), 0, None)) };
            let result = tokio::select! {
                biased;
                _ = stopped => return,
                result = bring(&told, &next, roots, source.as_deref()) => result,
            };
            if let Some(core) = me.upgrade() {
                core.lock().unwrap_or_else(|e| e.into_inner()).fetched(run, &next, result);
            }
        }));
    }

    /// A download ended: with its model, with the engine (none), or with the reason it stopped.
    fn fetched(&mut self, run: u64, download: &Download, result: Result<Option<LocalModel>, &'static str>) {
        // Paused or given up while it ended.
        if self.local_fetches.run != run || self.local_fetches.running.take().is_none() {
            return;
        }
        self.local_fetches.wanted.retain(|id| *id != download.id);
        let replaces = self.local_fetches.replaces.clone();
        let state = match result {
            Ok(model) => {
                let kept = self.change_local_models(|saved| {
                    saved.downloads.retain(|d| d.id != download.id);
                    if download.engine && (saved.engine == replaces || !saved.engine.as_deref().is_some_and(local_models::is_engine)) {
                        saved.engine = None;
                    }
                    // On a full list the file still waits on the page, under the ones found here.
                    model.into_iter().for_each(|model| _ = join(saved, model));
                    Ok(())
                });
                kept.map_or(DownloadState::Paused, |()| DownloadState::Done)
            }
            Err(why) => {
                self.local_fetches.failed.insert(download.id.clone(), why.into());
                DownloadState::Paused
            }
        };
        let mut said = LocalDownload { state, ..self.local_fetches.status(download) };
        if state == DownloadState::Done {
            // The engine's archives are gone by now.
            said.done = said.size;
        }
        (self.emit)(AppEvent::LocalDownload { download: said });
        self.fetch_next();
    }
}

/// How far one download is, told to the screen at most twice a second.
struct Told {
    core: Shared,
    run: u64,
    last: Mutex<(Instant, u64, Option<DownloadState>)>,
}

impl Told {
    /// `done` bytes of the whole are here. False once it was stopped.
    fn tell(&self, done: u64, state: DownloadState) -> bool {
        let mut last = self.last.lock().unwrap_or_else(|e| e.into_inner());
        let (since, before) = (last.0.elapsed(), last.1);
        if since < TELL_EVERY && last.2 == Some(state) {
            return true;
        }
        let started = last.2 != Some(state);
        *last = (Instant::now(), done, Some(state));
        let Some(core) = self.core.upgrade() else { return false };
        let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
        let current = core.local_fetches.run == self.run;
        let Some(running) = core.local_fetches.running.as_mut().filter(|_| current) else { return false };
        let now = (done.saturating_sub(before) as f64 / since.as_secs_f64().max(0.001)) as u64;
        // Half of the last reading and half of this one: a number that jumps cannot be read.
        running.speed =
            if started || state != DownloadState::Running { 0 } else { (running.speed + now) / if running.speed > 0 { 2 } else { 1 } };
        (running.done, running.state) = (done, state);
        let download = running.clone();
        (core.emit)(AppEvent::LocalDownload { download });
        true
    }
}

/// Brings every file, checks each against its source's own digest, and only then gives them their names.
async fn bring(told: &Told, download: &Download, roots: Vec<PathBuf>, source: Option<&str>) -> Result<Option<LocalModel>, &'static str> {
    const DISK: &str = "error.localModel.disk";
    // Another version given up meanwhile takes the folders it leaves empty, and this one may not have written to them yet.
    let room = |part: &Path| std::fs::create_dir_all(part.parent().ok_or(DISK)?).map_err(|_| DISK);
    let mut files = vec![];
    for file in &download.files {
        let (Some(place), Some(part)) = (download.place(file), download.part(file)) else { return Err("error.localModel.digest") };
        room(&part)?;
        // A source replaced in tests keeps the path of the real one.
        let url = match (source, reqwest::Url::parse(&file.url)) {
            (Some(origin), Ok(url)) => format!("{origin}{}", url.path()),
            _ => file.url.clone(),
        };
        files.push((file, url, place, part));
    }
    // First what is on this disk already: versions of one model often share a part of many gigabytes.
    let mut left = 0;
    for (file, _, place, part) in &files {
        // These are the person's own files: they are read, never written.
        let same = async |path: &Path| {
            std::fs::metadata(path).is_ok_and(|meta| meta.len() == file.size)
                && install::digest_of(path).await.is_ok_and(|sum| sum == file.sha256)
        };
        if place.exists() {
            if same(place).await {
                continue;
            }
            return Err("error.localModel.exists");
        }
        if !download.engine && !part.exists() {
            let (looked, size) = (roots.clone(), file.size);
            let twins = tokio::task::spawn_blocking(move || {
                let mut twins = local_models::model_files(&looked);
                twins.retain(|twin| std::fs::metadata(twin).is_ok_and(|meta| meta.len() == size));
                twins.truncate(3);
                twins
            });
            for twin in twins.await.unwrap_or_default() {
                if same(&twin).await && room(part).is_ok() && std::fs::hard_link(real(&twin), part).is_ok() {
                    break;
                }
            }
        }
        left += file.size - std::fs::metadata(part).map_or(0, |meta| meta.len()).min(file.size);
    }
    let free =
        download.folder.canonicalize().ok().and_then(|folder| faber_winproc::rewind::Root::open(&folder).ok()?.available_space().ok());
    // The engine is unpacked beside its archives and takes about twice their size.
    let needed = left + SPARE + if download.engine { download.size() * 2 } else { 0 };
    if left > 0 && free.is_some_and(|free| free < needed) {
        return Err("error.localModel.space");
    }
    let mut before = 0;
    for (file, url, place, part) in &files {
        let mut tries = 0;
        while !place.exists() {
            room(part)?;
            let had = std::fs::metadata(part).map_or(0, |meta| meta.len());
            let heard = |have: u64, coming: bool| {
                let state = if coming { DownloadState::Running } else { DownloadState::Checking };
                let _ = told.tell(before + if coming { have } else { had }, state);
            };
            match install::continue_download(url, part, file.size, source, install::IDLE_TIMEOUT, &heard).await {
                Ok(sum) if sum == file.sha256 => break,
                Ok(_) => {
                    let _ = std::fs::remove_file(part);
                    return Err("error.localModel.digest");
                }
                Err(error) if install::is_write_failure(&error) => {
                    eprintln!("faber: {} could not be written: {error}", part.display());
                    return Err(DISK);
                }
                Err(error) => {
                    eprintln!("faber: the download of {} stopped: {error}", download.name);
                    tries = if std::fs::metadata(part).map_or(0, |meta| meta.len()) > had { 1 } else { tries + 1 };
                    if tries >= TRIES {
                        return Err("error.localModel.network");
                    }
                    tokio::time::sleep(Duration::from_secs(if cfg!(test) { 0 } else { 1 << tries })).await;
                }
            }
        }
        before += file.size;
    }
    if !told.tell(before, DownloadState::Installing) {
        return Err(DISK);
    }
    let (whole, places) = (download.clone(), files.into_iter().map(|(_, _, place, part)| (place, part)).collect::<Vec<_>>());
    let finish = move || {
        if whole.engine {
            let archives: Vec<PathBuf> = places.into_iter().map(|(place, part)| if part.exists() { part } else { place }).collect();
            return local_models::pc::install_engine(&archives, &whole.folder).map(|()| None);
        }
        for (place, part) in places.iter().filter(|(place, _)| !place.exists()) {
            std::fs::rename(part, place).map_err(|_| DISK)?;
        }
        // The first part is the one the engine opens.
        let first = &places.first().ok_or(DISK)?.0;
        let header = gguf::of(first).map_err(|_| "error.localModel.file")?;
        made(first, &header).0.checked().map(Some)
    };
    tokio::task::spawn_blocking(finish).await.unwrap_or(Err(DISK))
}

#[cfg(test)]
mod tests {
    use super::super::tests::{Starts, until, with_model};
    use super::*;
    use sha2::Digest;
    use std::io::{BufRead, Write};

    /// A site on this PC: it answers each path with its bytes, from where it is asked to. The first answer of a path in `cuts`
    /// ends after that many bytes; one in `holds` stops there until the path leaves the list.
    struct Site {
        origin: String,
        pages: Arc<Mutex<BTreeMap<String, Vec<u8>>>>,
        cuts: Arc<Mutex<BTreeMap<String, usize>>>,
        holds: Arc<Mutex<BTreeMap<String, usize>>>,
        /// Each request: its path and the byte it started at.
        asked: Arc<Mutex<Vec<(String, usize)>>>,
    }

    fn site() -> Site {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let site =
            Site { origin, pages: Default::default(), cuts: Default::default(), holds: Default::default(), asked: Default::default() };
        let (pages, cuts, holds, asked) = (site.pages.clone(), site.cuts.clone(), site.holds.clone(), site.asked.clone());
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let lines: Vec<String> =
                    std::io::BufReader::new(&stream).lines().map_while(Result::ok).take_while(|line| !line.is_empty()).collect();
                let Some(path) = lines.first().and_then(|line| line.split([' ', '?']).nth(1)).map(String::from) else { continue };
                let from = lines.iter().find_map(|line| line.to_lowercase().strip_prefix("range: bytes=")?.split('-').next()?.parse().ok());
                asked.lock().unwrap().push((path.clone(), from.unwrap_or(0)));
                let Some(body) = pages.lock().unwrap().get(&path).cloned() else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
                    continue;
                };
                let body = &body[from.unwrap_or(0)..];
                let status = if from.is_some() { "206 Partial Content" } else { "200 OK" };
                let _ = write!(stream, "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
                let cut = cuts.lock().unwrap().remove(&path).unwrap_or(body.len());
                let body = body[..cut.min(body.len())].to_vec();
                let held = holds.lock().unwrap().get(&path).copied().unwrap_or(body.len()).min(body.len());
                let _ = stream.write_all(&body[..held]);
                if held < body.len() {
                    let holds = holds.clone();
                    std::thread::spawn(move || {
                        while holds.lock().unwrap().contains_key(&path) {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        let _ = stream.write_all(&body[held..]);
                    });
                }
            }
        });
        site
    }

    impl Site {
        /// The page of the one model, whose parts are these now.
        fn announce(&self, parts: &[Vec<u8>]) {
            let siblings: Vec<_> = parts
                .iter()
                .zip([FIRST, SECOND])
                .map(|(part, path)| {
                    self.pages.lock().unwrap().insert(path.into(), part.clone());
                    let name = path.split_once("/main/").unwrap().1;
                    serde_json::json!({ "rfilename": name, "size": part.len(), "lfs": { "sha256": sum(part) } })
                })
                .collect();
            let page = serde_json::json!({ "gated": false, "siblings": siblings }).to_string();
            self.pages.lock().unwrap().insert("/api/models/maker/Big-8B-GGUF".into(), page.into());
        }
    }

    fn sum(bytes: &[u8]) -> String {
        crate::hex(&sha2::Sha256::digest(bytes))
    }

    type Events = Arc<Mutex<Vec<AppEvent>>>;

    /// An engine whose sources are a site with one model in two parts, and those parts.
    fn with_site(dir: &crate::workspace::TestRoot) -> (Engine, Events, Site, [Vec<u8>; 2]) {
        let (engine, events, _) = with_model(dir, &Starts::default());
        let site = site();
        engine.set_setup_source(&site.origin);
        let mut first = gguf::sample(&[("general.architecture", "big"), ("big.context_length", "40960")], &[]);
        first.resize(300_000, 7);
        let parts = [first, vec![9; 200_000]];
        site.announce(&parts);
        (engine, events, site, parts)
    }

    fn states(events: &Mutex<Vec<AppEvent>>) -> Vec<(DownloadState, Option<String>)> {
        let events = events.lock().unwrap();
        let said = events.iter().filter_map(|e| if let AppEvent::LocalDownload { download } = e { Some(download) } else { None });
        said.map(|d| (d.state, d.error.clone())).collect()
    }

    const FIRST: &str = "/maker/Big-8B-GGUF/resolve/main/Q4/Big-Q4_K_M-00001-of-00002.gguf";
    const SECOND: &str = "/maker/Big-8B-GGUF/resolve/main/Q4/Big-Q4_K_M-00002-of-00002.gguf";

    #[tokio::test]
    async fn a_model_goes_on_where_the_connection_ended_reuses_a_part_already_here_and_joins_the_list() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, events, site, parts) = with_site(&dir);
        let folder = dir.path().join("models");
        let other = folder.join("someone/Else/Else-Q8_0-00002-of-00002.gguf");
        std::fs::create_dir_all(other.parent().unwrap()).unwrap();
        std::fs::write(&other, &parts[1]).unwrap();
        engine.choose_local_folder(folder.clone()).unwrap();
        let versions = engine.local_model_versions("maker/Big-8B-GGUF").await.unwrap();
        assert_eq!(versions.iter().map(|v| (v.name.as_str(), v.size)).collect::<Vec<_>>(), [("Q4_K_M", 500_000)]);

        site.asked.lock().unwrap().clear();
        site.cuts.lock().unwrap().insert(FIRST.into(), 120_000);
        engine.download_local_model("https://huggingface.co/maker/Big-8B-GGUF", "Q4_K_M").await.unwrap();
        until("the model is here", || states(&events).last().is_some_and(|(state, _)| *state == DownloadState::Done)).await;
        let asked = site.asked.lock().unwrap().iter().filter(|(path, _)| path == FIRST).map(|(_, from)| *from).collect::<Vec<_>>();
        assert_eq!(asked, [0, 120_000], "what came is not asked for again");
        let place = folder.join("maker/Big-8B-GGUF/Q4");
        for (at, part) in parts.iter().enumerate() {
            assert_eq!(&std::fs::read(place.join(format!("Big-Q4_K_M-0000{}-of-00002.gguf", at + 1))).unwrap(), part);
        }
        assert_eq!(std::fs::read_dir(&place).unwrap().count(), 2, "nothing half done stays");
        let whole = |from: &(String, usize)| from.0 == SECOND && from.1 == 0;
        // Reading the names of the last part, for the versions, asks for its first bytes too.
        assert!(site.asked.lock().unwrap().iter().filter(|a| whole(a)).count() <= 1, "the part already here is not brought again");

        let view = engine.local_models().unwrap();
        assert!(view.downloads.is_empty());
        assert_eq!((view.models[1].name.as_str(), view.models[1].context), ("Big", 32_768));
        let again = engine.download_local_model("maker/Big-8B-GGUF", "Q4_K_M").await;
        assert_eq!(again, Err("error.localModel.already".into()));
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_file_that_is_not_what_the_source_announced_never_gets_its_name() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, events, site, parts) = with_site(&dir);
        site.pages.lock().unwrap().insert(SECOND.into(), vec![8; parts[1].len()]);
        engine.download_local_model("maker/Big-8B-GGUF", "Q4_K_M").await.unwrap();
        let refused = (DownloadState::Paused, Some("error.localModel.digest".to_string()));
        until("it is refused", || states(&events).last() == Some(&refused)).await;
        let view = engine.local_models().unwrap();
        assert_eq!((view.models.len(), view.downloads.len()), (1, 1));
        let place = view.folder.join("maker/Big-8B-GGUF/Q4");
        assert!(
            !place.join("Big-Q4_K_M-00001-of-00002.gguf").exists() && std::fs::read_dir(&place).unwrap().count() == 1,
            "the wrong part left"
        );

        // The source is right again: only the part that was wrong is brought.
        site.pages.lock().unwrap().insert(SECOND.into(), parts[1].clone());
        site.asked.lock().unwrap().clear();
        engine.local_download(&view.downloads[0].id, DownloadAction::Resume).unwrap();
        until("the model is here", || states(&events).last().is_some_and(|(state, _)| *state == DownloadState::Done)).await;
        assert_eq!(*site.asked.lock().unwrap(), [(SECOND.to_string(), 0)]);
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_source_that_is_gone_waits_for_the_person_who_may_give_it_up() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, events, site, _) = with_site(&dir);
        site.cuts.lock().unwrap().insert(FIRST.into(), 50_000);
        engine.download_local_model("maker/Big-8B-GGUF", "Q4_K_M").await.unwrap();
        site.pages.lock().unwrap().remove(FIRST);
        let lost = (DownloadState::Paused, Some("error.localModel.network".to_string()));
        until("it waits", || states(&events).last() == Some(&lost)).await;
        let view = engine.local_models().unwrap();
        assert_eq!(part_of(&engine).exists(), view.downloads[0].done > 0, "what came stays");

        let folder = view.folder.clone();
        engine.local_download(&view.downloads[0].id, DownloadAction::Cancel).unwrap();
        assert_eq!(states(&events).last().unwrap().0, DownloadState::Gone);
        assert!(engine.local_models().unwrap().downloads.is_empty());
        until("nothing of it stays", || !folder.join("maker").exists()).await;
        engine.shutdown();
    }

    /// Where the first file of the first download waits.
    fn part_of(engine: &Engine) -> PathBuf {
        let download = engine.with(|c| c.store.local_models().unwrap().downloads[0].clone());
        download.part(&download.files[0]).unwrap()
    }

    fn length(file: &Path) -> u64 {
        std::fs::metadata(file).map_or(0, |meta| meta.len())
    }

    #[tokio::test]
    async fn a_pause_stops_the_one_that_is_coming_even_after_another_in_line_was_given_up() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, events, site, parts) = with_site(&dir);
        site.holds.lock().unwrap().insert(FIRST.into(), 120_000);
        engine.download_local_model("maker/Big-8B-GGUF", "Q4_K_M").await.unwrap();
        let part = part_of(&engine);
        until("the first bytes are here", || length(&part) == 120_000).await;
        assert!(engine.is_working() && engine.install_admission().is_err(), "an update by itself would cut it");

        let other = hub::RemoteFile { path: "o.gguf".into(), url: "https://huggingface.co/o.gguf".into(), size: 9, sha256: sum(b"o") };
        let other = Download { id: "other".into(), name: "Other".into(), engine: false, folder: dir.path().into(), files: vec![other] };
        engine.with(|c| c.fetch(other)).unwrap();
        assert_eq!(states(&events).last().unwrap().0, DownloadState::Waiting);
        engine.local_download("other", DownloadAction::Cancel).unwrap();
        let id = engine.local_models().unwrap().downloads[0].id.clone();
        engine.local_download(&id, DownloadAction::Pause).unwrap();
        assert!(!engine.is_working());
        site.holds.lock().unwrap().clear();
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(length(&part), 120_000, "nothing comes while it is paused");

        site.asked.lock().unwrap().clear();
        engine.local_download(&id, DownloadAction::Resume).unwrap();
        until("the model is here", || states(&events).last().is_some_and(|(state, _)| *state == DownloadState::Done)).await;
        assert_eq!(*site.asked.lock().unwrap(), [(FIRST.to_string(), 120_000), (SECOND.to_string(), 0)]);
        assert_eq!(std::fs::read(&engine.local_models().unwrap().models[1].file).unwrap(), parts[0]);
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_model_the_site_changed_starts_again_and_never_writes_to_the_one_the_person_has() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, events, site, parts) = with_site(&dir);
        let folder = dir.path().join("models");
        let own = folder.join("someone/Else/Else-Q8_0.gguf");
        std::fs::create_dir_all(own.parent().unwrap()).unwrap();
        std::fs::write(&own, &parts[0]).unwrap();
        engine.choose_local_folder(folder).unwrap();
        site.holds.lock().unwrap().insert(SECOND.into(), 50_000);
        engine.download_local_model("maker/Big-8B-GGUF", "Q4_K_M").await.unwrap();
        let old = part_of(&engine);
        until("the first part is linked and the second is coming", || states(&events).last().unwrap().0 == DownloadState::Running).await;
        assert_eq!(length(&old), parts[0].len() as u64);

        let changed = [[parts[0].clone(), vec![5; 1000]].concat(), parts[1].clone()];
        site.announce(&changed);
        // Held until the new one took its place: the old one would end meanwhile, and the model would be "already here".
        engine.download_local_model("maker/Big-8B-GGUF", "Q4_K_M").await.unwrap();
        site.holds.lock().unwrap().clear();
        assert_eq!(engine.local_models().unwrap().downloads.len(), 1, "one line for one model");
        until("the model is here", || states(&events).last().is_some_and(|(state, _)| *state == DownloadState::Done)).await;
        let view = engine.local_models().unwrap();
        let came = view.models.iter().find(|m| m.name == "Big").unwrap();
        assert_eq!(std::fs::read(&came.file).unwrap(), changed[0]);
        assert_eq!(std::fs::read(&own).unwrap(), parts[0], "the person's own file is as it was");
        assert!(!old.exists(), "what came of the old one left");
        engine.shutdown();
    }

    #[tokio::test]
    async fn the_engine_comes_whole_and_is_the_one_that_runs() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, events, site, _) = with_site(&dir);
        engine.choose_local_engine(None).unwrap();
        assert_eq!(engine.local_models().unwrap().engine, None);
        let server = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        zip.start_file(server, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"engine").unwrap();
        let bytes = zip.finish().unwrap().into_inner();
        site.pages.lock().unwrap().insert("/releases/engine.zip".into(), bytes.clone());
        let target = engine.with(|c| c.opts.data_dir.join("faber-trust/local-engine/b99999-cuda"));
        let file = hub::RemoteFile {
            path: "engine.zip".into(),
            url: "https://github.com/releases/engine.zip".into(),
            size: bytes.len() as u64,
            sha256: sum(&bytes),
        };
        let download = Download { id: "engine".into(), name: "llama.cpp".into(), engine: true, folder: target.clone(), files: vec![file] };
        engine.with(|c| c.fetch(download)).unwrap();
        until("the engine is here", || states(&events).last().is_some_and(|(state, _)| *state == DownloadState::Done)).await;
        let view = engine.local_models().unwrap();
        assert_eq!((view.engine, view.downloads.len()), (Some(target.join(server)), 0));
        assert_eq!(std::fs::read_dir(&target).unwrap().count(), 1, "the archive is gone");
        engine.shutdown();
    }
}
