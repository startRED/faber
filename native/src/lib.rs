//! A thin Node-API face over `faber-winproc` and `portable-pty`. The rules live there; this crate only moves calls off the
//! JavaScript thread, owns handles for it and names failures. `src/native/index.ts` is its one caller and `types.ts` says
//! what each piece promises.

mod files;
mod pipe;
mod process;
mod pty;
mod system;

use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunction;
use std::io;
use std::sync::{Arc, Mutex, MutexGuard};

/// The parts of a failure in one string, which `index.ts` takes apart: what Node-API carries by itself is one code of its own.
fn reason(code: &str, os: Option<i32>, refusal: Option<&faber_winproc::Refusal>, message: &str) -> Error {
    let (why, path) = refusal.map_or((String::new(), String::new()), |r| (r.why.key().into(), r.path.to_string_lossy().into_owned()));
    Error::from_reason(["faber", code, &os.map_or(String::new(), |os| os.to_string()), &why, &path, message].join("\u{1f}"))
}

/// An `io::Error` under its `ErrorKind` name.
pub(crate) fn fail(error: io::Error) -> Error {
    reason(&format!("{:?}", error.kind()), error.raw_os_error(), faber_winproc::Refusal::of(&error), &error.to_string())
}

pub(crate) fn closed() -> Error {
    reason("Closed", None, None, "this object was closed")
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// A callback any thread may call. It keeps the event loop alive until dropped.
pub(crate) type Notify<T> = ThreadsafeFunction<T, (), T, Status, false>;

/// One blocking call on libuv's pool, answered as a Promise.
pub struct Job<T>(Option<Box<dyn FnOnce() -> io::Result<T> + Send>>);

impl<T: ToNapiValue + TypeName + Send + 'static> Task for Job<T> {
    type Output = T;
    type JsValue = T;

    fn compute(&mut self) -> Result<T> {
        (self.0.take().ok_or_else(closed)?)().map_err(fail)
    }

    fn resolve(&mut self, _: Env, output: T) -> Result<T> {
        Ok(output)
    }
}

pub(crate) type Later<T> = AsyncTask<Job<T>>;

pub(crate) fn later<T: ToNapiValue + TypeName + Send + 'static>(work: impl FnOnce() -> io::Result<T> + Send + 'static) -> Later<T> {
    AsyncTask::new(Job(Some(Box::new(work))))
}

/// The same on a thread of its own, for what may take seconds: it begins at once, and libuv's few threads stay free for the
/// engine's own file work.
pub(crate) fn apart(env: &Env, work: impl FnOnce() -> io::Result<()> + Send + 'static) -> Result<Object<'_>> {
    let (promise, answer) = env.create_deferred()?;
    std::thread::Builder::new()
        .name("faber-long-work".into())
        .spawn(move || match work() {
            Ok(()) => promise.resolve(|_| Ok(())),
            Err(error) => promise.reject(fail(error)),
        })
        .map_err(fail)?;
    Ok(answer)
}

/// An owned object JavaScript may close at any moment. Calls already running keep it alive until they end.
pub(crate) struct Slot<T>(Mutex<Option<Arc<T>>>);

impl<T> Slot<T> {
    pub fn new(value: T) -> Self {
        Self(Mutex::new(Some(Arc::new(value))))
    }
    pub fn get(&self) -> Result<Arc<T>> {
        lock(&self.0).clone().ok_or_else(closed)
    }
    pub fn close(&self) {
        let last = lock(&self.0).take();
        drop(last);
    }
}
