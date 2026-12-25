//! Held files, protected roots and Faber's own folders: `winproc`'s handle-based calls, one Promise each.

use crate::{Later, Notify, Slot, apart, closed, fail, later};
use faber_winproc::rewind::{self, Root, SwapStage};
use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunctionCallMode::NonBlocking;
use napi_derive::napi;
use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const BLOCK: usize = 1024 * 1024;

fn read_at(file: &File, bytes: &mut [u8], at: u64) -> io::Result<usize> {
    #[cfg(windows)]
    return std::os::windows::fs::FileExt::seek_read(file, bytes, at);
    #[cfg(unix)]
    std::os::unix::fs::FileExt::read_at(file, bytes, at)
}

fn write_all_at(file: &File, mut bytes: &[u8], mut at: u64) -> io::Result<()> {
    while !bytes.is_empty() {
        #[cfg(windows)]
        let n = std::os::windows::fs::FileExt::seek_write(file, bytes, at)?;
        #[cfg(unix)]
        let n = std::os::unix::fs::FileExt::write_at(file, bytes, at)?;
        if n == 0 {
            return Err(io::ErrorKind::WriteZero.into());
        }
        bytes = &bytes[n..];
        at += n as u64;
    }
    Ok(())
}

/// Up to `limit` bytes from `at`, running `check` around every block.
fn read_checked(file: &File, at: u64, limit: usize, check: impl Fn() -> io::Result<()>) -> io::Result<Vec<u8>> {
    let left = usize::try_from(file.metadata()?.len().saturating_sub(at)).unwrap_or(usize::MAX);
    let mut bytes = Vec::with_capacity(limit.min(left));
    // One byte more than the file says it has, so a file of the expected size ends in the second read.
    let mut block = vec![0; left.saturating_add(1).min(limit).clamp(1, BLOCK)];
    while bytes.len() < limit {
        let want = block.len().min(limit - bytes.len());
        check()?;
        let n = read_at(file, &mut block[..want], at + bytes.len() as u64)?;
        check()?;
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&block[..n]);
    }
    Ok(bytes)
}

/// The file from its start, as long as its fingerprint stays `wanted` around every block.
fn read_stable(file: &File, wanted: &[u8], limit: usize) -> io::Result<Vec<u8>> {
    read_checked(file, 0, limit, || if rewind::fingerprint(file)? == wanted { Ok(()) } else { Err(io::ErrorKind::WouldBlock.into()) })
}

fn size(value: f64) -> io::Result<u64> {
    if value >= 0.0 && value.fract() == 0.0 && value <= 9_007_199_254_740_991.0 {
        Ok(value as u64)
    } else {
        Err(io::ErrorKind::InvalidInput.into())
    }
}

fn length(value: f64) -> io::Result<usize> {
    usize::try_from(size(value)?).map_err(io::Error::other)
}

fn text(path: PathBuf) -> io::Result<String> {
    path.into_os_string().into_string().map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "the path is not valid Unicode"))
}

#[napi]
pub struct RawFile {
    file: Slot<File>,
}

impl From<File> for RawFile {
    fn from(file: File) -> Self {
        Self { file: Slot::new(file) }
    }
}

#[napi(object)]
pub struct Metadata {
    pub size: f64,
    pub modified_ns: BigInt,
    pub read_only: bool,
}

#[napi(object)]
pub struct RawCapture {
    pub fingerprint: Buffer,
    pub token: Option<Buffer>,
    pub size: f64,
}

fn capture(file: &File) -> io::Result<RawCapture> {
    let (fingerprint, token, len) = rewind::capture_metadata(file)?;
    Ok(RawCapture { fingerprint: fingerprint.into(), token: token.map(Buffer::from), size: len as f64 })
}

impl RawFile {
    fn on<T: ToNapiValue + TypeName + Send + 'static>(
        &self,
        work: impl FnOnce(&File) -> io::Result<T> + Send + 'static,
    ) -> Result<Later<T>> {
        let file = self.file.get()?;
        Ok(later(move || work(&file)))
    }
}

#[napi]
impl RawFile {
    #[napi]
    pub fn close(&self) {
        self.file.close();
    }
    #[napi]
    pub fn metadata(&self) -> Result<Later<Metadata>> {
        self.on(|file| {
            let meta = file.metadata()?;
            let ns = match meta.modified()?.duration_since(UNIX_EPOCH) {
                Ok(after) => i64::try_from(after.as_nanos()),
                Err(before) => i64::try_from(before.duration().as_nanos()).map(|ns| -ns),
            };
            Ok(Metadata {
                size: meta.len() as f64,
                modified_ns: ns.map_err(io::Error::other)?.into(),
                read_only: meta.permissions().readonly(),
            })
        })
    }
    #[napi]
    pub fn read(&self, position: f64, limit: f64) -> Result<Later<Buffer>> {
        self.on(move |file| Ok(read_checked(file, size(position)?, length(limit)?, || Ok(()))?.into()))
    }
    #[napi]
    pub fn read_stable(&self, fingerprint: Buffer, limit: f64) -> Result<Later<Buffer>> {
        let wanted = fingerprint.to_vec();
        self.on(move |file| Ok(read_stable(file, &wanted, length(limit)?)?.into()))
    }
    #[napi]
    pub fn write(&self, position: f64, bytes: Buffer) -> Result<Later<()>> {
        let bytes = bytes.to_vec();
        self.on(move |file| write_all_at(file, &bytes, size(position)?))
    }
    #[napi]
    pub fn copy_to(&self, to: &RawFile, limit: f64) -> Result<Later<f64>> {
        let to = to.file.get()?;
        self.on(move |file| {
            let limit = size(limit)?;
            let mut block = vec![0; limit.min(file.metadata()?.len().saturating_add(1)).clamp(1, BLOCK as u64) as usize];
            let mut done = 0;
            while done < limit {
                let want = (block.len() as u64).min(limit - done) as usize;
                let n = read_at(file, &mut block[..want], done)?;
                if n == 0 {
                    break;
                }
                write_all_at(&to, &block[..n], done)?;
                done += n as u64;
            }
            Ok(done as f64)
        })
    }
    #[napi]
    pub fn sync(&self) -> Result<Later<()>> {
        self.on(File::sync_all)
    }
    #[napi]
    pub fn set_read_only(&self, read_only: bool) -> Result<Later<()>> {
        self.on(move |file| {
            let mut permissions = file.metadata()?.permissions();
            #[cfg(windows)]
            #[allow(clippy::permissions_set_readonly_false)]
            permissions.set_readonly(read_only);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = permissions.mode();
                permissions.set_mode(if read_only { mode & !0o222 } else { mode | 0o200 });
            }
            file.set_permissions(permissions)
        })
    }
    #[napi]
    pub fn set_modified(&self, ns: BigInt) -> Result<Later<()>> {
        let (ns, exact) = ns.get_i64();
        self.on(move |file| {
            if !exact {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            let distance = Duration::from_nanos(ns.unsigned_abs());
            let time: Option<SystemTime> = if ns < 0 { UNIX_EPOCH.checked_sub(distance) } else { UNIX_EPOCH.checked_add(distance) };
            file.set_modified(time.ok_or(io::ErrorKind::InvalidInput)?)
        })
    }
    #[napi]
    pub fn identity(&self) -> Result<Later<Buffer>> {
        self.on(|file| Ok(rewind::file_identity(file)?.into()))
    }
    #[napi]
    pub fn fingerprint(&self) -> Result<Later<Buffer>> {
        self.on(|file| Ok(rewind::fingerprint(file)?.into()))
    }
    #[napi]
    pub fn capture(&self) -> Result<Later<RawCapture>> {
        self.on(capture)
    }
    #[napi]
    pub fn protection(&self) -> Result<Later<Buffer>> {
        self.on(|file| Ok(rewind::protection(file)?.into()))
    }
    #[napi]
    pub fn allocated(&self) -> Result<Later<f64>> {
        self.on(|file| Ok(rewind::allocated(file)? as f64))
    }
    #[napi]
    pub fn changed_at_ms(&self) -> Result<Later<f64>> {
        self.on(|file| Ok(rewind::changed_at(file)?.duration_since(UNIX_EPOCH).map_err(io::Error::other)?.as_millis() as f64))
    }
    #[napi]
    pub fn resolved_path(&self) -> Result<Later<Option<String>>> {
        self.on(|file| rewind::resolved_path(file)?.map(text).transpose())
    }
    #[napi]
    pub fn single_name(&self) -> Result<bool> {
        Ok(faber_winproc::single_name(&*self.file.get()?))
    }
}

/// What `openCaptured` found, taken apart by `index.ts`.
#[napi]
pub struct RawCaptured {
    file: Mutex<Option<File>>,
    capture: Mutex<Option<RawCapture>>,
    protection: Mutex<Option<Buffer>>,
}

#[napi]
impl RawCaptured {
    #[napi]
    pub fn file(&self) -> Result<RawFile> {
        crate::lock(&self.file).take().map(RawFile::from).ok_or_else(closed)
    }
    #[napi]
    pub fn capture(&self) -> Result<RawCapture> {
        crate::lock(&self.capture).take().ok_or_else(closed)
    }
    #[napi]
    pub fn protection(&self) -> Result<Buffer> {
        crate::lock(&self.protection).take().ok_or_else(closed)
    }
}

#[napi(object)]
pub struct Version {
    /// The fingerprint of an expected file, the protection of a desired one.
    pub mark: Buffer,
    pub bytes: Buffer,
}

type Bytes = (Vec<u8>, Vec<u8>);

impl Version {
    fn owned(self) -> Bytes {
        (self.mark.to_vec(), self.bytes.to_vec())
    }
}

#[napi(object)]
pub struct RawCleanup {
    pub path: String,
    pub identity: Option<Buffer>,
}

fn cleanup(found: Vec<(String, Option<Vec<u8>>)>) -> Vec<RawCleanup> {
    found.into_iter().map(|(path, identity)| RawCleanup { path, identity: identity.map(Buffer::from) }).collect()
}

/// One step of a swap waiting for its journal. Dropped unanswered (the engine is closing), the swap stops there.
#[napi]
pub struct RawStep {
    stage: SwapStage,
    file: Mutex<Option<File>>,
    answer: mpsc::Sender<bool>,
}

#[napi]
impl RawStep {
    #[napi]
    pub fn stage(&self) -> &'static str {
        match self.stage {
            SwapStage::Prepared => "prepared",
            SwapStage::BeforeDisplace => "beforeDisplace",
            SwapStage::Displaced => "displaced",
            SwapStage::BeforeInstall => "beforeInstall",
        }
    }
    #[napi]
    pub fn file(&self) -> Result<RawFile> {
        crate::lock(&self.file).take().map(RawFile::from).ok_or_else(closed)
    }
    #[napi]
    pub fn answer(&self, go: bool) {
        let _ = self.answer.send(go);
    }
}

/// Waits for the journal. A thread of JavaScript that ends may leave the question in its queue for good.
fn approved(answered: &mpsc::Receiver<bool>, gone: impl Fn() -> bool) -> bool {
    loop {
        match answered.recv_timeout(Duration::from_millis(200)) {
            Ok(go) => return go,
            Err(mpsc::RecvTimeoutError::Timeout) if !gone() => {}
            Err(_) => return false,
        }
    }
}

/// A few threads for a scan of thousands of files. libuv's four are shared with everything else the engine reads, and a
/// trip through its loop for each file costs more than the file.
struct Crew(Vec<mpsc::Sender<Work>>);
type Work = Arc<dyn Fn() + Send + Sync>;

impl Crew {
    fn new() -> io::Result<Self> {
        let count = std::thread::available_parallelism().map_or(2, |n| n.get().clamp(2, 8));
        let mut crew = vec![];
        for _ in 0..count {
            let (send, work) = mpsc::channel::<Work>();
            // They end when the crew is dropped, after the work they already have.
            match std::thread::Builder::new().name("faber-files".into()).spawn(move || work.into_iter().for_each(|work| work())) {
                Ok(_) => crew.push(send),
                // Fewer threads only take longer.
                Err(_) if !crew.is_empty() => break,
                Err(error) => return Err(error),
            }
        }
        Ok(Self(crew))
    }
    /// `each` for every place below `count`, and `end` once all are done. Nothing here may run on the JavaScript thread.
    fn share(&self, count: usize, each: impl Fn(usize) + Send + Sync + 'static, end: impl FnOnce() + Send + 'static) {
        let (next, left, end) = (AtomicUsize::new(0), AtomicUsize::new(count.max(1)), Mutex::new(Some(end)));
        let work: Work = Arc::new(move || {
            loop {
                let at = next.fetch_add(1, Ordering::Relaxed);
                if at >= count.max(1) {
                    return;
                }
                if at < count {
                    each(at);
                }
                if left.fetch_sub(1, Ordering::AcqRel) == 1
                    && let Some(end) = crate::lock(&end).take()
                {
                    end();
                }
            }
        });
        for thread in self.0.iter().take(count.max(1)) {
            let _ = thread.send(work.clone());
        }
    }
}

/// One file of many: what `openCaptured` and `resolvedPath` say of it, or why it could not be opened.
#[napi(object, object_from_js = false)]
pub struct RawSeen {
    /// The time was over before its turn: it was not opened.
    pub late: bool,
    pub error: Option<String>,
    pub fingerprint: Option<Buffer>,
    pub token: Option<Buffer>,
    pub size: f64,
    pub protection: Option<Buffer>,
    pub place: Option<String>,
    pub place_error: Option<String>,
}

struct Seen {
    fingerprint: Vec<u8>,
    token: Option<Vec<u8>>,
    size: u64,
    protection: Vec<u8>,
    place: io::Result<Option<String>>,
}

/// The same questions as one file at a time, in the same order, all to the one handle that is then read.
fn see(root: &Root, path: &str) -> io::Result<(File, Seen)> {
    let file = root.open_file(path)?;
    let (fingerprint, token, size) = rewind::capture_metadata(&file)?;
    let protection = rewind::protection(&file)?;
    let place = rewind::resolved_path(&file).and_then(|place| place.map(text).transpose());
    Ok((file, Seen { fingerprint, token, size, protection, place }))
}

impl From<Option<io::Result<Seen>>> for RawSeen {
    fn from(seen: Option<io::Result<Seen>>) -> Self {
        let mut raw = RawSeen {
            late: false,
            error: None,
            fingerprint: None,
            token: None,
            size: 0.0,
            protection: None,
            place: None,
            place_error: None,
        };
        match seen {
            None => raw.late = true,
            Some(Err(error)) => raw.error = Some(told(error)),
            Some(Ok(seen)) => {
                raw.fingerprint = Some(seen.fingerprint.into());
                raw.token = seen.token.map(Buffer::from);
                raw.size = seen.size as f64;
                raw.protection = Some(seen.protection.into());
                match seen.place {
                    Ok(place) => raw.place = place,
                    Err(error) => raw.place_error = Some(told(error)),
                }
            }
        }
        raw
    }
}

/// A failure as `index.ts` takes it apart, for one file among others that went well.
fn told(error: io::Error) -> String {
    fail(error).reason.to_string()
}

#[napi(object, object_from_js = false)]
pub struct RawRead {
    pub bytes: Option<Buffer>,
    pub error: Option<String>,
}

/// A file still held open, with the fingerprint and size it had when it was opened.
type Kept = Mutex<Option<(File, Vec<u8>, u64)>>;

/// Files opened together. Those that may be read stay open until they are, or until this is closed.
#[napi]
pub struct RawMany {
    seen: Mutex<Vec<RawSeen>>,
    kept: Arc<Vec<Kept>>,
    crew: Arc<Crew>,
}

#[napi]
impl RawMany {
    /// Once: it hands them over.
    #[napi]
    pub fn seen(&self) -> Vec<RawSeen> {
        std::mem::take(&mut *crate::lock(&self.seen))
    }
    /// Reads these whole, each closed right after. The bytes of any other are never asked for.
    #[napi]
    pub fn read<'env>(&self, env: &'env Env, which: Vec<u32>) -> Result<Object<'env>> {
        let (promise, answer) = env.create_deferred()?;
        let kept = self.kept.clone();
        let out: Arc<Vec<Mutex<Option<io::Result<Vec<u8>>>>>> = Arc::new(which.iter().map(|_| Mutex::new(None)).collect());
        let done = out.clone();
        self.crew.share(
            which.len(),
            move |at| {
                let held = kept.get(which[at] as usize).and_then(|kept| crate::lock(kept).take());
                let read = match held {
                    Some((file, fingerprint, size)) => usize::try_from(size.saturating_add(1))
                        .map_err(io::Error::other)
                        .and_then(|limit| read_stable(&file, &fingerprint, limit)),
                    None => Err(io::Error::new(io::ErrorKind::InvalidInput, "this file is not held open")),
                };
                *crate::lock(&out[at]) = Some(read);
            },
            move || {
                promise.resolve(move |_| {
                    Ok(done
                        .iter()
                        .map(|read| match crate::lock(read).take() {
                            Some(Ok(bytes)) => RawRead { bytes: Some(bytes.into()), error: None },
                            Some(Err(error)) => RawRead { bytes: None, error: Some(told(error)) },
                            None => RawRead { bytes: None, error: Some(closed().reason.to_string()) },
                        })
                        .collect::<Vec<_>>())
                })
            },
        );
        Ok(answer)
    }
    /// Lets go of every file but these.
    #[napi]
    pub fn keep_only(&self, which: Vec<u32>) {
        for (at, kept) in self.kept.iter().enumerate() {
            if !which.contains(&(at as u32)) {
                drop(crate::lock(kept).take());
            }
        }
    }
    #[napi]
    pub fn close(&self) {
        self.keep_only(vec![]);
    }
}

#[napi]
pub struct RawRoot {
    root: Slot<Root>,
    crew: Mutex<Option<Arc<Crew>>>,
}

impl RawRoot {
    fn on<T: ToNapiValue + TypeName + Send + 'static>(
        &self,
        work: impl FnOnce(&Root) -> io::Result<T> + Send + 'static,
    ) -> Result<Later<T>> {
        let root = self.root.get()?;
        Ok(later(move || work(&root)))
    }
}

#[napi]
pub fn open_root(path: String) -> Later<RawRoot> {
    later(move || Ok(RawRoot { root: Slot::new(Root::open(Path::new(&path))?), crew: Mutex::new(None) }))
}

#[napi]
impl RawRoot {
    #[napi]
    pub fn close(&self) {
        self.root.close();
        drop(crate::lock(&self.crew).take());
    }
    /// Opens and checks these at once, on threads of this root's own. A file larger than `keep` is closed again right away;
    /// one whose turn has not come in `within` milliseconds is not opened.
    #[napi]
    pub fn open_many<'env>(&self, env: &'env Env, paths: Vec<String>, keep: f64, within: f64) -> Result<Object<'env>> {
        let (root, keep) = (self.root.get()?, size(keep).map_err(fail)?);
        let until = Instant::now()
            + Duration::try_from_secs_f64(within / 1000.0).map_err(|e| fail(io::Error::new(io::ErrorKind::InvalidInput, e)))?;
        let crew = {
            let mut crew = crate::lock(&self.crew);
            match &*crew {
                Some(crew) => crew.clone(),
                None => crew.insert(Arc::new(Crew::new().map_err(fail)?)).clone(),
            }
        };
        let (promise, answer) = env.create_deferred()?;
        let kept: Arc<Vec<Kept>> = Arc::new(paths.iter().map(|_| Mutex::new(None)).collect());
        let seen: Arc<Vec<Mutex<Option<io::Result<Seen>>>>> = Arc::new(paths.iter().map(|_| Mutex::new(None)).collect());
        let (held, found, hands) = (kept.clone(), seen.clone(), crew.clone());
        crew.share(
            paths.len(),
            move |at| {
                if Instant::now() >= until {
                    return;
                }
                let one = see(&root, &paths[at]).map(|(file, seen)| {
                    if seen.size <= keep {
                        *crate::lock(&held[at]) = Some((file, seen.fingerprint.clone(), seen.size));
                    }
                    seen
                });
                *crate::lock(&found[at]) = Some(one);
            },
            move || {
                let seen = seen.iter().map(|one| crate::lock(one).take().into()).collect();
                promise.resolve(move |_| Ok(RawMany { seen: Mutex::new(seen), kept, crew: hands }))
            },
        );
        Ok(answer)
    }
    #[napi]
    pub fn path(&self) -> Result<String> {
        text(self.root.get()?.path().to_path_buf()).map_err(fail)
    }
    #[napi]
    pub fn identity(&self) -> Result<Buffer> {
        Ok(self.root.get()?.identity().map_err(fail)?.into())
    }
    #[napi]
    pub fn available_space(&self) -> Result<Later<f64>> {
        self.on(|root| Ok(root.available_space()? as f64))
    }
    #[napi]
    pub fn open_file(&self, path: String) -> Result<Later<RawFile>> {
        self.on(move |root| Ok(root.open_file(&path)?.into()))
    }
    #[napi]
    pub fn open_captured(&self, path: String) -> Result<Later<RawCaptured>> {
        self.on(move |root| {
            let file = root.open_file(&path)?;
            let capture = capture(&file)?;
            let protection = rewind::protection(&file)?;
            Ok(RawCaptured {
                file: Mutex::new(Some(file)),
                capture: Mutex::new(Some(capture)),
                protection: Mutex::new(Some(protection.into())),
            })
        })
    }
    #[napi]
    pub fn open_removable(&self, path: String) -> Result<Later<RawFile>> {
        self.on(move |root| Ok(root.open_removable(&path)?.into()))
    }
    #[napi]
    pub fn remove_preserved(&self, path: String, file: &RawFile) -> Result<Later<Option<String>>> {
        let file = file.file.get()?;
        self.on(move |root| root.remove_preserved(&path, &file))
    }
    #[napi]
    pub fn remove_owned(&self, path: String) -> Result<Later<()>> {
        self.on(move |root| root.remove_owned(&path))
    }
    #[napi]
    pub fn private_create(&self, path: String) -> Result<Later<RawFile>> {
        self.on(move |root| Ok(root.private_create(&path)?.into()))
    }
    #[napi]
    pub fn private_write(&self, path: String, bytes: Buffer) -> Result<Later<()>> {
        let bytes = bytes.to_vec();
        self.on(move |root| root.private_write(&path, &bytes))
    }
    #[napi]
    pub fn rename_new(&self, from: String, to: String) -> Result<Later<()>> {
        self.on(move |root| root.rename_new(&from, &to))
    }
    #[napi]
    pub fn replace_owned(&self, path: String, expected: Version, desired: Version) -> Result<Later<()>> {
        let (expected, desired) = (expected.owned(), desired.owned());
        // The old engine's order: what is expected is (fingerprint, bytes) and what is wanted is (bytes, protection).
        self.on(move |root| root.replace_owned(&path, (&expected.0, &expected.1), (&desired.1, &desired.0)))
    }
    /// Runs on a thread of its own: it waits for JavaScript to journal each step, and the journal itself needs libuv's pool.
    #[napi]
    pub fn mutate(
        &self,
        path: String,
        expected: Option<Version>,
        desired: Option<Version>,
        temporary: String,
        journal: Function<RawStep, ()>,
        done: Function<String, ()>,
    ) -> Result<()> {
        let root = self.root.get()?;
        let (expected, desired) = (expected.map(Version::owned), desired.map(Version::owned));
        let journal: Notify<RawStep> = journal.build_threadsafe_function::<RawStep>().build()?;
        let done: Notify<String> = done.build_threadsafe_function::<String>().build()?;
        std::thread::Builder::new()
            .name("faber-swap".into())
            .spawn(move || {
                let expected = expected.as_ref().map(|(mark, bytes)| (mark.as_slice(), bytes.as_slice()));
                let desired = desired.as_ref().map(|(mark, bytes)| (bytes.as_slice(), mark.as_slice()));
                let result = root.mutate_staged(&path, expected, desired, &temporary, |stage, file| {
                    let (answer, answered) = mpsc::channel();
                    let step = RawStep { stage, file: Mutex::new(Some(file.try_clone()?)), answer };
                    if journal.call(step, NonBlocking) == Status::Ok && approved(&answered, || journal.aborted()) {
                        Ok(())
                    } else {
                        Err(io::Error::other("the swap was not journaled"))
                    }
                });
                // The root's handles go before the caller hears of the end, so it may rename or remove what they held.
                drop(root);
                done.call(result.err().map_or(String::new(), |error| fail(error).reason.to_string()), NonBlocking);
            })
            .map_err(fail)?;
        Ok(())
    }
    #[napi]
    pub fn finish_swap(&self, path: String, temporary: String) -> Result<Later<()>> {
        self.on(move |root| root.finish_swap(&path, &temporary))
    }
    #[napi]
    pub fn validate_swap(&self, path: String, temporary: String) -> Result<Later<()>> {
        self.on(move |root| root.validate_swap(&path, &temporary))
    }
    #[napi]
    pub fn recover_cleanup(&self, path: String, temporary: String) -> Result<Later<Vec<String>>> {
        self.on(move |root| root.recover_cleanup(&path, &temporary))
    }
    #[napi]
    pub fn recover_cleanup_tree(&self) -> Result<Later<Vec<RawCleanup>>> {
        self.on(|root| Ok(cleanup(root.recover_cleanup_tree()?)))
    }
    #[napi]
    pub fn inspect_cleanup_tree(&self) -> Result<Later<Vec<RawCleanup>>> {
        self.on(|root| Ok(cleanup(root.inspect_cleanup_tree()?)))
    }
}

#[napi]
pub fn open_plain_file(root: String, path: String) -> Later<RawFile> {
    later(move || Ok(faber_winproc::open_plain_file(Path::new(&root), Path::new(&path))?.into()))
}

#[napi]
pub fn open_catalog_file(root: String, path: String) -> Later<RawFile> {
    later(move || Ok(faber_winproc::open_catalog_file(Path::new(&root), Path::new(&path))?.into()))
}

#[napi]
pub fn open_regular(path: String) -> Later<RawFile> {
    later(move || Ok(faber_winproc::open_regular(Path::new(&path))?.into()))
}

#[napi]
pub fn unlinked(path: String) -> Later<bool> {
    later(move || faber_winproc::unlinked(Path::new(&path)))
}

/// Whether Windows reads this path as it is written: a final dot, a final space or `..` would name something else.
fn exact(path: &Path) -> io::Result<()> {
    if path.is_absolute() && path.parent().is_some() && std::path::absolute(path)? == path {
        Ok(())
    } else {
        Err(io::Error::new(io::ErrorKind::InvalidInput, "not the exact path of a folder"))
    }
}

#[cfg(windows)]
use faber_winproc::removal::{Removal, empty};
#[cfg(unix)]
fn empty(_: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}
/// Elsewhere an open file keeps no folder from going, so a try is the standard library's own. It finds the folder by its path.
#[cfg(unix)]
struct Removal(PathBuf);
#[cfg(unix)]
impl Removal {
    fn open(path: &Path) -> io::Result<Self> {
        Ok(Self(path.into()))
    }
    fn attempt(&self, _: Duration) -> io::Result<()> {
        std::fs::remove_dir_all(&self.0)
    }
}

/// A folder being removed in more than one try.
#[napi]
pub struct RawRemoval {
    tree: Slot<Removal>,
}

#[napi]
impl RawRemoval {
    /// `quiet`: its thread, which ends with the try, is behind everything else for the processor and the disk.
    #[napi]
    pub fn attempt<'env>(&self, env: &'env Env, limit_ms: u32, quiet: bool) -> Result<Object<'env>> {
        let tree = self.tree.get()?;
        apart(env, move || {
            #[cfg(any(windows, target_os = "macos"))]
            if quiet {
                // Where the system refuses the mode the work is done all the same.
                let _ = faber_winproc::background_thread();
            }
            #[cfg(not(any(windows, target_os = "macos")))]
            let _ = quiet;
            tree.attempt(Duration::from_millis(limit_ms.into()))
        })
    }
    #[napi]
    pub fn close(&self) {
        self.tree.close();
    }
}

#[napi]
pub fn open_removal(path: String) -> Later<RawRemoval> {
    later(move || {
        let path = Path::new(&path);
        exact(path)?;
        Ok(RawRemoval { tree: Slot::new(Removal::open(path)?) })
    })
}

fn remove(path: &Path, keep_root: bool) -> io::Result<()> {
    exact(path)?;
    if keep_root { empty(path) } else { std::fs::remove_dir_all(path) }
}
#[napi]
pub fn remove_tree(env: &Env, path: String, keep_root: bool) -> Result<Object<'_>> {
    apart(env, move || remove(Path::new(&path), keep_root))
}

/// A lock file held by this process: closing the file, or the process ending, lets it go.
#[napi]
pub struct RawLock {
    file: Mutex<Option<File>>,
}

#[napi]
impl RawLock {
    #[napi]
    pub fn close(&self) {
        let file = crate::lock(&self.file).take();
        drop(file);
    }
}

/// The lock of `hold` in `host/src/storage_choice/storage_move.rs`, by the same calls: either engine keeps the other out.
#[napi]
pub fn lock_file(path: String) -> Later<Option<RawLock>> {
    later(move || {
        let file = File::options().read(true).write(true).create(true).truncate(false).open(&path)?;
        match file.try_lock() {
            Ok(()) => Ok(Some(RawLock { file: Mutex::new(Some(file)) })),
            Err(std::fs::TryLockError::WouldBlock) => Ok(None),
            Err(std::fs::TryLockError::Error(error)) => Err(error),
        }
    })
}

#[napi]
pub struct RawCloned {
    file: Mutex<Option<File>>,
    cloned: bool,
}

#[napi]
impl RawCloned {
    #[napi]
    pub fn file(&self) -> Result<RawFile> {
        crate::lock(&self.file).take().map(RawFile::from).ok_or_else(closed)
    }
    #[napi]
    pub fn cloned(&self) -> bool {
        self.cloned
    }
}

#[napi]
pub fn create_cloned(input: &RawFile, dest: String) -> Result<Later<RawCloned>> {
    input.on(move |input| {
        let (file, cloned) = faber_winproc::create_cloned(input, Path::new(&dest))?;
        Ok(RawCloned { file: Mutex::new(Some(file)), cloned })
    })
}

#[napi]
pub fn rename_new(from: String, to: String) -> Later<()> {
    later(move || faber_winproc::rename_new(Path::new(&from), Path::new(&to)))
}

#[napi]
pub fn write_user_only(path: String, bytes: Buffer) -> Later<()> {
    let bytes = bytes.to_vec();
    #[cfg(windows)]
    return later(move || faber_winproc::write_user_only(Path::new(&path), &bytes));
    #[cfg(unix)]
    later(move || {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path)?;
        file.write_all(&bytes)?;
        file.sync_all()
    })
}

#[napi]
pub fn private_dir(path: String) -> Later<()> {
    later(move || rewind::private_dir(Path::new(&path)))
}

#[napi]
pub fn swap_paths(path: String, temporary: String) -> Vec<String> {
    let (prepared, displaced) = rewind::swap_paths(&path, &temporary);
    vec![prepared, displaced]
}

#[cfg(windows)]
mod memory {
    use super::*;
    use faber_winproc::MemoryDirectory;

    #[napi(object)]
    pub struct RawNames {
        pub names: Vec<String>,
        pub incomplete: bool,
    }

    #[napi]
    pub struct RawMemoryDirectory {
        dir: Slot<MemoryDirectory>,
    }

    impl From<MemoryDirectory> for RawMemoryDirectory {
        fn from(dir: MemoryDirectory) -> Self {
            Self { dir: Slot::new(dir) }
        }
    }

    impl RawMemoryDirectory {
        fn on<T: ToNapiValue + TypeName + Send + 'static>(
            &self,
            work: impl FnOnce(&MemoryDirectory) -> io::Result<T> + Send + 'static,
        ) -> Result<Later<T>> {
            let dir = self.dir.get()?;
            Ok(later(move || work(&dir)))
        }
    }

    #[napi]
    pub fn open_memory_directory(root: String, relative: String, create: bool) -> Later<RawMemoryDirectory> {
        later(move || {
            let (root, relative) = (Path::new(&root), Path::new(&relative));
            if create && !relative.as_os_str().is_empty() {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            Ok(if create { MemoryDirectory::open_or_create(root) } else { MemoryDirectory::open(root, relative) }?.into())
        })
    }

    #[napi]
    impl RawMemoryDirectory {
        #[napi]
        pub fn close(&self) {
            self.dir.close();
        }
        #[napi]
        pub fn resolved_path(&self) -> Result<Later<String>> {
            self.on(|dir| text(dir.resolved_path()?))
        }
        #[napi]
        pub fn identity(&self) -> Result<Later<String>> {
            self.on(MemoryDirectory::identity)
        }
        #[napi]
        pub fn file(&self, name: String, create: bool) -> Result<Later<RawFile>> {
            self.on(move |dir| Ok(dir.file(&name, create)?.into()))
        }
        #[napi]
        pub fn replacement_file(&self, name: String) -> Result<Later<RawFile>> {
            self.on(move |dir| Ok(dir.replacement_file(&name)?.into()))
        }
        #[napi]
        pub fn removal_file(&self, name: String) -> Result<Later<RawFile>> {
            self.on(move |dir| Ok(dir.removal_file(&name)?.into()))
        }
        #[napi]
        pub fn under(&self, relative: String) -> Result<Later<RawMemoryDirectory>> {
            self.on(move |dir| Ok(dir.under(Path::new(&relative))?.into()))
        }
        #[napi]
        pub fn create_under(&self, name: String) -> Result<Later<RawMemoryDirectory>> {
            self.on(move |dir| Ok(dir.create_under(&name)?.into()))
        }
        #[napi]
        pub fn names(&self, limit: f64) -> Result<Later<Vec<String>>> {
            self.on(move |dir| dir.names(length(limit)?))
        }
        #[napi]
        pub fn names_bounded(&self, limit: f64) -> Result<Later<RawNames>> {
            self.on(move |dir| dir.names_bounded(length(limit)?).map(|(names, incomplete)| RawNames { names, incomplete }))
        }
        #[napi]
        pub fn replace(&self, file: &RawFile, target: String) -> Result<Later<()>> {
            let file = file.file.get()?;
            self.on(move |dir| dir.replace(&file, &target))
        }
        #[napi]
        pub fn publish(&self, file: &RawFile, target: String) -> Result<Later<()>> {
            let file = file.file.get()?;
            self.on(move |dir| dir.publish(&file, &target))
        }
        #[napi]
        pub fn discard(&self, file: &RawFile) -> Result<Later<()>> {
            let file = file.file.get()?;
            self.on(move |dir| dir.discard(&file))
        }
        #[napi]
        pub fn relocate_directory(
            &self,
            source: String,
            destination: &RawMemoryDirectory,
            target: String,
            expected_identity: String,
        ) -> Result<Later<()>> {
            let destination = destination.dir.get()?;
            self.on(move |dir| dir.relocate_directory(&source, &destination, &target, &expected_identity))
        }
    }
}
