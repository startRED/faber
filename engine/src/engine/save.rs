//! Nothing here writes while the engine's lock is held, but a save that has to be acknowledged (`try_save`). An engine
//! entry (`Engine::with`) and the transcript timer write what they changed right after they let go of it. Everything else
//! that takes the lock by itself, a CLI's event or a timer, leaves a snapshot to a writer behind it (`save_behind`): those
//! used to write a whole conversation under the lock, up to 9 seconds with every click waiting (2026-12-21).
//!
//! A reply is written while it runs (`reply_changed`), so a power cut or a crash keeps the words and steps the
//! person watched. The transcript timer does it, at a pace that keeps the disk quiet.
use super::*;
use crate::store::Fault;
use std::sync::Condvar;

/// How long a save that nobody waits for may wait for the next one.
const BEHIND: Duration = Duration::from_millis(100);

/// How long the words of a running reply may wait to be on disk. A step waits only for the next tick of the timer.
const WORDS_WAIT: Duration = Duration::from_secs(6);
/// Each save writes the main file again: usually well under 1 MB, up to about 3 MB and the newest messages. Following a
/// reply may write about this many bytes a second, so a longer file is saved less often: 3 MB every 30 seconds.
const BYTES_PER_SEC: u64 = 100_000;
const LONGEST_WAIT: Duration = Duration::from_secs(30);

/// What a running reply just got.
#[derive(Clone, Copy)]
pub(super) enum Added {
    Words,
    Step,
}

#[derive(Default)]
pub(super) struct Saves {
    pub(super) deferred: Option<Mutex<Vec<Requested>>>,
    /// This entry reads the files it saves, so its saves are done when they return.
    pub(super) at_once: bool,
    /// A writer is on its way for what `save_behind` left.
    behind: Arc<std::sync::atomic::AtomicBool>,
    pub(super) flights: Arc<Flights>,
    pub(super) pending: Mutex<HashMap<String, u64>>,
    pub(super) completed: Mutex<HashMap<String, (u64, bool)>>,
    /// When the timer may write a conversation in `dirty_transcripts`; one that is not here goes with the next tick. The
    /// runtime's clock, as the timer's.
    pub(super) due: Mutex<HashMap<String, tokio::time::Instant>>,
}

pub(super) struct Requested {
    pub(super) id: String,
    generation: u64,
    patient: bool,
}

pub(super) struct Pending {
    pub(super) id: String,
    generation: u64,
    snapshot: crate::store::Snapshot,
    patient: bool,
}

#[derive(Default)]
pub(super) struct Flights {
    state: Mutex<(usize, Vec<Finished>)>,
    pub(super) queue: Mutex<Queue>,
    done: Condvar,
}

#[derive(Default)]
pub(super) struct Queue {
    writing: bool,
    pub(super) pending: HashMap<String, Pending>,
}

struct Finished {
    id: String,
    generation: u64,
    result: Result<(), Fault>,
}

/// A write off the lock that `Flights::wait` waits for, until it is dropped.
pub(super) struct Flight(Arc<Flights>);

impl Drop for Flight {
    fn drop(&mut self) {
        self.0.state.lock().unwrap_or_else(|e| e.into_inner()).0 -= 1;
        self.0.done.notify_all();
    }
}

impl Flights {
    pub(super) fn begin(self: &Arc<Self>) -> Flight {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).0 += 1;
        Flight(self.clone())
    }

    pub(super) fn wait(&self) {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        drop(self.done.wait_while(state, |s| s.0 != 0).unwrap_or_else(|e| e.into_inner()));
    }
}

pub(super) struct Batch {
    store: Arc<Store>,
    flights: Arc<Flights>,
    current: Option<Pending>,
    started: bool,
    writing: bool,
}

impl Batch {
    pub(super) fn write(mut self) {
        self.started = true;
        {
            let mut queue = self.flights.queue.lock().unwrap_or_else(|e| e.into_inner());
            if queue.writing {
                return;
            }
            queue.writing = true;
            self.writing = true;
        }
        loop {
            {
                let mut queue = self.flights.queue.lock().unwrap_or_else(|e| e.into_inner());
                let Some(id) = queue.pending.keys().next().cloned() else {
                    queue.writing = false;
                    self.writing = false;
                    return;
                };
                self.current = queue.pending.remove(&id);
            }
            let save = self.current.as_ref().unwrap();
            let result = self.store.save_prepared(&save.id, &save.snapshot, save.generation, save.patient);
            self.flights.state.lock().unwrap_or_else(|e| e.into_inner()).1.push(Finished {
                id: save.id.clone(),
                generation: save.generation,
                result,
            });
            self.current = None;
        }
    }
}

impl Drop for Batch {
    fn drop(&mut self) {
        let mut unfinished: Vec<_> = self.current.take().into_iter().collect();
        if self.writing || !self.started {
            let mut queue = self.flights.queue.lock().unwrap_or_else(|e| e.into_inner());
            if self.writing || !queue.writing {
                unfinished.extend(queue.pending.drain().map(|(_, save)| save));
                queue.writing = false;
            }
        }
        let mut state = self.flights.state.lock().unwrap_or_else(|e| e.into_inner());
        state.1.extend(unfinished.into_iter().map(|save| Finished { id: save.id, generation: save.generation, result: Err(Fault::Write) }));
        state.0 -= 1;
        self.flights.done.notify_all();
    }
}

impl Core {
    /// The running reply of `id` changed, which only memory knows: the timer writes it soon. A temporary conversation is
    /// gone after a crash anyway, so its words wait for the end of the turn.
    pub(super) fn reply_changed(&mut self, id: &str, added: Added) {
        if self.convs.get(id).is_none_or(|c| c.temporary) {
            return;
        }
        let size = Duration::from_millis(self.store.saved_bytes(id) * 1000 / BYTES_PER_SEC).min(LONGEST_WAIT);
        self.record_behind(
            id,
            match added {
                Added::Words => size.max(WORDS_WAIT),
                Added::Step => size,
            },
        );
    }

    /// Memory holds more of `id` than its record: the timer writes it once `wait` has passed, or sooner if it was already
    /// going to.
    pub(super) fn record_behind(&mut self, id: &str, wait: Duration) {
        let due = tokio::time::Instant::now() + wait;
        self.saves.due.lock().unwrap_or_else(|e| e.into_inner()).entry(id.to_string()).and_modify(|at| *at = due.min(*at)).or_insert(due);
        self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), self.store.next_generation(id));
        self.save_soon();
    }

    /// Whether the timer writes `id` at this tick; what the reply gets after it waits its own time again.
    pub(super) fn take_due(&self, id: &str) -> bool {
        let mut due = self.saves.due.lock().unwrap_or_else(|e| e.into_inner());
        let now = due.get(id).is_none_or(|at| *at <= tokio::time::Instant::now());
        if now {
            due.remove(id);
        }
        now
    }

    pub(super) fn take_saves(&mut self) -> Batch {
        let pending = self.saves.deferred.take().map(|pending| pending.into_inner().unwrap_or_else(|e| e.into_inner())).unwrap_or_default();
        let mut queue = self.saves.flights.queue.lock().unwrap_or_else(|e| e.into_inner());
        for save in pending {
            // Discard older bytes before serializing once, at the entry's final state; the writer cannot take them meanwhile.
            queue.pending.remove(&save.id);
            if let Some(snapshot) = self.saved_conversation(&save.id, Store::prepare_snapshot) {
                let generation = self
                    .dirty_transcripts
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get(&save.id)
                    .copied()
                    .unwrap_or(save.generation)
                    .max(save.generation);
                self.saves.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(save.id.clone(), generation);
                queue.pending.insert(save.id.clone(), Pending { id: save.id, generation, snapshot, patient: save.patient });
            }
        }
        // Register before releasing Core: shutdown also sees batches waiting for a blocking-pool worker.
        self.saves.flights.state.lock().unwrap_or_else(|e| e.into_inner()).0 += 1;
        Batch { store: self.store.clone(), flights: self.saves.flights.clone(), current: None, started: false, writing: false }
    }

    /// Leaves the conversation as it is now to be written in a moment, away from the lock. Not when the caller needs the
    /// file, nor while Faber closes.
    pub(super) fn save_behind(&self, id: &str) -> bool {
        use std::sync::atomic::Ordering::{AcqRel, Release};
        if self.saves.at_once || self.closing {
            return false;
        }
        let Some(snapshot) = self.saved_conversation(id, Store::prepare_snapshot) else { return false };
        let patient = !self.save_failed.lock().unwrap_or_else(|e| e.into_inner()).contains(id);
        let generation = self.store.next_generation(id);
        self.saves.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), generation);
        let pending = Pending { id: id.to_string(), generation, snapshot, patient };
        self.saves.flights.queue.lock().unwrap_or_else(|e| e.into_inner()).pending.insert(id.to_string(), pending);
        if self.saves.behind.swap(true, AcqRel) {
            return true;
        }
        self.saves.flights.state.lock().unwrap_or_else(|e| e.into_inner()).0 += 1;
        let batch = Batch { store: self.store.clone(), flights: self.saves.flights.clone(), current: None, started: false, writing: false };
        let (me, behind) = (self.me.clone(), self.saves.behind.clone());
        // The wait is on its own thread too: `shutdown` waits for this batch, maybe on the only thread that runs timers.
        self.opts.runtime.spawn_blocking(move || {
            // Events come in bursts: one write for each burst.
            std::thread::sleep(BEHIND);
            behind.store(false, Release);
            batch.write();
            if let Some(core) = me.upgrade() {
                core.lock().unwrap_or_else(|e| e.into_inner()).finish_saves();
            }
        });
        true
    }

    pub(super) fn finish_saves(&mut self) {
        let finished = std::mem::take(&mut self.saves.flights.state.lock().unwrap_or_else(|e| e.into_inner()).1);
        for save in finished {
            let _ = self.saved_result(&save.id, save.generation, save.result);
        }
        if !self.closing && !self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
            self.save_soon();
        }
    }

    pub(super) fn defer_save(&self, id: &str, patient: Option<bool>, changed: bool) -> bool {
        let Some(pending) = self.saves.deferred.as_ref().filter(|_| !self.closing) else { return false };
        if !self.convs.contains_key(id) {
            self.transcript_saved(id);
            return true;
        }
        if !changed {
            if pending.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|save| save.id == id) {
                return true;
            }
            let Some(dirty) = self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).get(id).copied() else { return true };
            let pending = self.saves.pending.lock().unwrap_or_else(|e| e.into_inner()).get(id).copied();
            let completed = self.saves.completed.lock().unwrap_or_else(|e| e.into_inner()).get(id).map(|(generation, _)| *generation);
            // A failed write keeps its pending mark for file readers, but must allow the timer to retry.
            if pending.is_some_and(|pending| pending >= dirty && completed.is_none_or(|completed| completed < pending)) {
                return true;
            }
        }
        let generation = self.store.next_generation(id);
        if changed && self.saves.pending.lock().unwrap_or_else(|e| e.into_inner()).contains_key(id) {
            self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), generation);
        }
        self.saves.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), generation);
        let mut pending = pending.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(save) = pending.iter_mut().find(|save| save.id == id) {
            save.generation = generation;
        } else {
            let patient = patient.unwrap_or_else(|| !self.save_failed.lock().unwrap_or_else(|e| e.into_inner()).contains(id));
            pending.push(Requested { id: id.to_string(), generation, patient });
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Disk, RealDisk};
    use std::io;
    use std::sync::mpsc::{Receiver, Sender, channel};

    struct SlowDisk {
        entered: Sender<()>,
        release: Mutex<Receiver<()>>,
        once: std::sync::atomic::AtomicBool,
        fail: bool,
    }

    impl Disk for SlowDisk {
        fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
            if !self.once.swap(true, std::sync::atomic::Ordering::SeqCst) {
                self.entered.send(()).unwrap();
                self.release.lock().unwrap().recv_timeout(Duration::from_secs(20)).unwrap();
                if self.fail {
                    return Err(io::Error::from_raw_os_error(if cfg!(windows) { 112 } else { 28 }));
                }
            }
            RealDisk.write(path, bytes)
        }

        fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
            RealDisk.rename(from, to)
        }
    }

    fn engine(data: &Path, emit: Emit) -> Engine {
        Engine::new(
            EngineOptions {
                data_dir: data.into(),
                #[cfg(windows)]
                chat_dir: data.with_file_name("chat"),
                clis: BTreeMap::new(),
                spawn: Arc::new(|_, _, _| panic!("save checks never start a CLI")),
                windows: false,
                claude_env_billed: false,
                max_warm: 0,
                idle: Duration::from_secs(120),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            emit,
        )
        .unwrap()
    }

    fn conversation() -> Conversation {
        let mut c: Conversation = serde_json::from_str(include_str!("../../../tests/fixtures/conversation-export.json")).unwrap();
        c.id = "save-check".into();
        c.messages.clear();
        c
    }

    fn slow(engine: &Engine, data: &Path, fail: bool) -> (Receiver<()>, Sender<()>) {
        let (entered, seen) = channel();
        let (release, wait) = channel();
        engine.with(|c| {
            c.store = Arc::new(Store::with_disk(data, Arc::new(SlowDisk { entered, release: Mutex::new(wait), once: false.into(), fail })));
            c.convs.insert("save-check".into(), conversation());
        });
        (seen, release)
    }

    #[tokio::test]
    async fn temporary_pending_conversations_never_enter_summaries() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let engine = engine(data.as_path(), Arc::new(|_| {}));
        engine.with(|c| {
            let ordinary = conversation();
            c.store.save_checked(&ordinary).unwrap();
            c.convs.insert(ordinary.id.clone(), ordinary);
            let mut private = conversation();
            private.id = "private".into();
            private.temporary = true;
            c.convs.insert(private.id.clone(), private);
            // Leave snapshots pending in memory, as when the disk writer is busy.
            c.saves.pending.lock().unwrap().insert("private".into(), 1);
            assert_eq!(c.listed().iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["save-check"]);
            c.convs.get_mut("save-check").unwrap().temporary = true;
            c.saves.pending.lock().unwrap().insert("save-check".into(), 1);
            assert!(c.listed().is_empty(), "an older ordinary disk row cannot expose a temporary conversation");
            c.saves.pending.lock().unwrap().clear();
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn an_engine_call_answers_during_a_write_and_the_newer_snapshot_wins() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let engine = engine(data.as_path(), Arc::new(|_| {}));
        let (entered, release) = slow(&engine, data.as_path(), false);
        let old = engine.clone();
        let first = std::thread::spawn(move || old.rename("save-check", "older"));
        entered.recv_timeout(Duration::from_secs(10)).unwrap();
        let (answered, answer) = channel();
        let reading = engine.clone();
        let read = std::thread::spawn(move || answered.send(reading.with(|c| c.closing)).unwrap());
        let responsive = answer.recv_timeout(Duration::from_secs(2));
        assert_eq!(
            engine.with(|c| c.listed().into_iter().find(|row| row.id == "save-check").unwrap().title),
            "older",
            "the list event reads the current row while its file is still being replaced"
        );
        let (staged, ready) = channel();
        let updating = engine.clone();
        let second = std::thread::spawn(move || {
            updating.with(|c| {
                c.convs.get_mut("save-check").unwrap().title = "newer".into();
                c.save("save-check");
                staged.send(()).unwrap();
            })
        });
        ready.recv_timeout(Duration::from_secs(10)).unwrap();
        release.send(()).unwrap();
        first.join().unwrap();
        second.join().unwrap();
        read.join().unwrap();
        assert!(!responsive.unwrap(), "an unrelated engine call answers before the disk is released");
        assert_eq!(Store::new(data.as_path()).get("save-check").unwrap().title, "newer");
        // Also exercise an older batch starting after a newer save has already returned.
        let stale = {
            let mut c = engine.core.lock().unwrap();
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.convs.get_mut("save-check").unwrap().title = "stale".into();
            c.save("save-check");
            c.take_saves()
        };
        engine.with(|c| {
            c.convs.get_mut("save-check").unwrap().title = "newest".into();
            c.try_save("save-check").unwrap();
        });
        stale.write();
        assert_eq!(Store::new(data.as_path()).get("save-check").unwrap().title, "newest");
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_timer_batch_keeps_new_dirty_activity_and_reports_a_late_failure_on_next_entry_once() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let events = Arc::new(Mutex::new(Vec::new()));
        let heard = events.clone();
        let engine = engine(
            data.as_path(),
            Arc::new(move |e| {
                if let AppEvent::SaveFailed { key } = e {
                    heard.lock().unwrap().push(key)
                }
            }),
        );
        let (entered, release) = slow(&engine, data.as_path(), true);
        // The same registered batch the timer gives to spawn_blocking.
        let batch = {
            let mut c = engine.core.lock().unwrap();
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.take_saves()
        };
        let write = std::thread::spawn(move || batch.write());
        entered.recv_timeout(Duration::from_secs(10)).unwrap();
        engine.with(|c| {
            c.dirty_transcripts.lock().unwrap().insert("save-check".into(), c.store.next_generation("save-check"));
        });
        release.send(()).unwrap();
        write.join().unwrap();
        assert!(events.lock().unwrap().is_empty(), "the writer never emits outside an engine entry");
        engine.with(|c| assert!(c.dirty_transcripts.lock().unwrap().contains_key("save-check")));
        assert_eq!(*events.lock().unwrap(), ["error.chat.saveFull"]);
        engine.with(|_| ());
        assert_eq!(events.lock().unwrap().len(), 1);
        engine.shutdown();
        assert_eq!(events.lock().unwrap().len(), 1);
        assert!(Store::new(data.as_path()).get("save-check").is_some());
    }

    #[tokio::test]
    async fn a_slow_timer_write_does_not_accumulate_more_helper_snapshots() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let (entered, release) = slow(&engine, root.path(), false);
        engine.with(|c| {
            c.dirty_transcripts.lock().unwrap().insert("save-check".into(), c.store.next_generation("save-check"));
            c.save_soon();
        });
        tokio::time::sleep(TRANSCRIPT_SAVE_EVERY + Duration::from_millis(100)).await;
        entered.recv_timeout(Duration::from_secs(10)).unwrap();
        let generation = engine.with(|c| {
            c.convs.get_mut("save-check").unwrap().title = "changed during the write".into();
            c.dirty_transcripts.lock().unwrap().insert("save-check".into(), c.store.next_generation("save-check"));
            c.save_soon();
            c.saves.pending.lock().unwrap()["save-check"]
        });
        tokio::time::sleep(TRANSCRIPT_SAVE_EVERY + Duration::from_millis(100)).await;
        let pending = engine.with(|c| c.saves.pending.lock().unwrap()["save-check"]);
        release.send(()).unwrap();
        engine.shutdown();
        assert_eq!(pending, generation, "a second timer must not allocate another full record while the first waits");
        assert_eq!(Store::new(root.path()).get("save-check").unwrap().title, "changed during the write");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn timer_retries_during_slow_shared_writes_settle_without_new_activity() {
        struct TickDisk(Sender<()>);
        impl Disk for TickDisk {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                let _ = self.0.send(());
                std::thread::sleep(TRANSCRIPT_SAVE_EVERY * 4 + Duration::from_millis(100));
                RealDisk.write(path, bytes)
            }
            fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
                RealDisk.rename(from, to)
            }
        }
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let (entered, writing) = channel();
        engine.with(|c| {
            c.store = Arc::new(Store::with_disk(root.path(), Arc::new(TickDisk(entered))));
            c.convs.insert("save-check".into(), conversation());
        });
        let saving = engine.clone();
        let (done, finished) = channel();
        let first = std::thread::spawn(move || {
            saving.rename("save-check", "in flight");
            done.send(()).unwrap();
        });
        writing.recv_timeout(Duration::from_secs(10)).unwrap();
        engine.rename("save-check", "queued");
        let generation = engine.with(|c| {
            c.convs.get_mut("save-check").unwrap().title = "last activity".into();
            c.save("save-check");
            c.dirty_transcripts.lock().unwrap()["save-check"]
        });
        tokio::time::sleep(TRANSCRIPT_SAVE_EVERY * 3 + Duration::from_millis(100)).await;
        let after_ticks = engine.with(|c| c.dirty_transcripts.lock().unwrap().get("save-check").copied());
        let settled = tokio::time::timeout(Duration::from_secs(30), async {
            let mut answered = false;
            loop {
                answered |= finished.try_recv().is_ok();
                if answered && engine.with(|c| c.dirty_transcripts.lock().unwrap().is_empty()) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await;
        let writes = engine.conversation_writes();
        engine.shutdown();
        first.join().unwrap();
        assert_eq!(after_ticks, Some(generation), "three timer retries must preserve the existing dirty generation");
        assert!(settled.is_ok(), "the shared writer and dirty activity must settle before shutdown");
        assert!(writes <= 3, "idle timer retries wrote {writes} records");
        assert_eq!(Store::new(root.path()).get("save-check").unwrap().title, "last activity");
    }

    #[tokio::test]
    async fn shutdown_waits_for_a_taken_batch_and_reports_its_late_failure() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let events = Arc::new(Mutex::new(Vec::new()));
        let heard = events.clone();
        let engine = engine(
            data.as_path(),
            Arc::new(move |e| {
                if let AppEvent::SaveFailed { key } = e {
                    heard.lock().unwrap().push(key)
                }
            }),
        );
        let (entered, release) = slow(&engine, data.as_path(), true);
        let batch = {
            let mut c = engine.core.lock().unwrap();
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.take_saves()
        };
        let write = std::thread::spawn(move || batch.write());
        entered.recv_timeout(Duration::from_secs(10)).unwrap();
        let closing = engine.clone();
        let (done, ended) = channel();
        let close = std::thread::spawn(move || {
            closing.shutdown();
            done.send(()).unwrap();
        });
        let early = ended.recv_timeout(Duration::from_millis(100));
        release.send(()).unwrap();
        write.join().unwrap();
        ended.recv_timeout(Duration::from_secs(10)).unwrap();
        close.join().unwrap();
        assert!(matches!(early, Err(std::sync::mpsc::RecvTimeoutError::Timeout)));
        assert_eq!(*events.lock().unwrap(), ["error.chat.saveFull"]);
        assert!(Store::new(data.as_path()).get("save-check").is_some(), "shutdown retries the failed batch");
    }

    #[tokio::test]
    async fn saves_in_one_entry_publish_the_last_requested_state_before_returning() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        engine.with(|c| {
            c.convs.insert("save-check".into(), conversation());
            c.save("save-check");
            c.convs.get_mut("save-check").unwrap().title = "final state".into();
            c.save("save-check");
            assert_eq!(c.listed().into_iter().find(|row| row.id == "save-check").unwrap().title, "final state");
        });
        assert_eq!(Store::new(root.path()).get("save-check").unwrap().title, "final state");
        engine.with(|c| assert!(c.dirty_transcripts.lock().unwrap().is_empty()));
        engine.shutdown();
    }

    #[tokio::test(start_paused = true)]
    async fn an_entry_replaces_queued_bytes_with_its_final_state_before_any_timer_retry() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        // A has registered its bytes, but has not started its writer yet.
        let first = {
            let mut c = engine.core.lock().unwrap();
            let mut conv = conversation();
            conv.messages.push(Message::new("reply".into(), Role::Assistant, "".into(), 0));
            c.convs.insert(conv.id.clone(), conv);
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.take_saves()
        };
        // B finishes while A's snapshot is still queued; even its last post-save mutation must be covered.
        let second = {
            let mut c = engine.core.lock().unwrap();
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save_failed.lock().unwrap().insert("save-check".into());
            c.save("save-check");
            c.fail_reply("save-check", "reply", "error.settings.saveFailed".into());
            c.convs.get_mut("save-check").unwrap().messages.last_mut().unwrap().halt = Some("reason.keepGoing.failed".into());
            let batch = c.take_saves();
            let generation = c.dirty_transcripts.lock().unwrap()["save-check"];
            assert_eq!(c.saves.pending.lock().unwrap()["save-check"], generation);
            assert_eq!(c.saves.flights.queue.lock().unwrap().pending["save-check"].generation, generation);
            assert!(c.save_failed.lock().unwrap().contains("save-check"), "replacement is not durable success");
            batch
        };
        // A publishes B's replacement before B's writer or any timer is allowed to run.
        first.write();
        let saved = Store::new(root.path()).get("save-check").unwrap();
        let reply = saved.messages.last().unwrap();
        assert_eq!(reply.status, Some(Status::Error));
        assert_eq!(reply.error.as_deref(), Some("error.settings.saveFailed"));
        assert_eq!(reply.halt.as_deref(), Some("reason.keepGoing.failed"));
        second.write();
        engine.with(|c| {
            assert!(c.dirty_transcripts.lock().unwrap().is_empty());
            assert!(c.save_failed.lock().unwrap().is_empty());
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn direct_core_saves_still_reach_disk_without_another_engine_entry() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let engine = engine(data.as_path(), Arc::new(|_| {}));
        {
            let mut c = engine.core.lock().unwrap();
            c.convs.insert("save-check".into(), conversation());
            c.save("save-check");
        }
        let flights = engine.with(|c| c.saves.flights.clone());
        flights.wait();
        assert!(Store::new(data.as_path()).get("save-check").is_some());
        engine.shutdown();
    }

    #[tokio::test]
    async fn an_older_success_keeps_new_dirty_activity_and_a_deleted_record_stays_deleted() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let batch = {
            let mut c = engine.core.lock().unwrap();
            c.convs.insert("save-check".into(), conversation());
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.take_saves()
        };
        engine.with(|c| {
            c.dirty_transcripts.lock().unwrap().insert("save-check".into(), c.store.next_generation("save-check"));
        });
        batch.write();
        engine.with(|c| assert!(c.dirty_transcripts.lock().unwrap().contains_key("save-check")));
        let batch = {
            let mut c = engine.core.lock().unwrap();
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.take_saves()
        };
        engine.with(|c| {
            c.store.remove_checked("save-check").unwrap();
            c.convs.remove("save-check");
        });
        batch.write();
        assert!(Store::new(root.path()).get("save-check").is_none());
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_late_failure_is_reported_without_undoing_a_newer_success() {
        let root = crate::workspace::TestRoot::new();
        let events = Arc::new(Mutex::new(Vec::new()));
        let heard = events.clone();
        let engine = engine(
            root.path(),
            Arc::new(move |e| {
                if let AppEvent::SaveFailed { key } = e {
                    heard.lock().unwrap().push(key)
                }
            }),
        );
        engine.with(|c| {
            c.convs.insert("save-check".into(), conversation());
            let older = c.store.next_generation("save-check");
            c.try_save("save-check").unwrap();
            c.saves.flights.state.lock().unwrap().1.push(Finished {
                id: "save-check".into(),
                generation: older,
                result: Err(Fault::DiskFull),
            });
        });
        assert_eq!(*events.lock().unwrap(), ["error.chat.saveFull"]);
        engine.with(|c| assert!(!c.save_failed.lock().unwrap().contains("save-check")));
        engine.shutdown();
    }

    #[tokio::test]
    async fn deletion_retires_a_failure_paused_before_completion_delivery() {
        let root = crate::workspace::TestRoot::new();
        let events = Arc::new(Mutex::new(Vec::new()));
        let heard = events.clone();
        let engine = engine(
            root.path(),
            Arc::new(move |e| {
                if let AppEvent::SaveFailed { key } = e {
                    heard.lock().unwrap().push(key);
                }
            }),
        );
        let (entered, release) = slow(&engine, root.path(), true);
        let batch = {
            let mut c = engine.core.lock().unwrap();
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.take_saves()
        };
        let (failed, failure) = channel();
        let (deliver, delivery) = channel();
        let write = std::thread::spawn(move || {
            let save = batch.flights.queue.lock().unwrap().pending.remove("save-check").unwrap();
            let result = batch.store.save_prepared(&save.id, &save.snapshot, save.generation, save.patient);
            assert_eq!(result, Err(Fault::DiskFull));
            failed.send(()).unwrap();
            delivery.recv_timeout(Duration::from_secs(10)).unwrap();
            batch.flights.state.lock().unwrap().1.push(Finished { id: save.id, generation: save.generation, result });
        });
        entered.recv_timeout(Duration::from_secs(10)).unwrap();
        release.send(()).unwrap();
        failure.recv_timeout(Duration::from_secs(10)).unwrap();
        // Store's write locks are now released, but Finished has not been queued.
        engine.with(|c| {
            c.dirty_transcripts.lock().unwrap().insert("save-check".into(), c.store.next_generation("save-check"));
            c.save_failed.lock().unwrap().insert("save-check".into());
            c.remove("save-check").unwrap();
            assert!(!c.save_failed.lock().unwrap().contains("save-check"));
            assert!(!c.saves.pending.lock().unwrap().contains_key("save-check"));
            assert!(!c.dirty_transcripts.lock().unwrap().contains_key("save-check"));
            assert!(!c.saves.completed.lock().unwrap().contains_key("save-check"));
        });
        deliver.send(()).unwrap();
        write.join().unwrap();
        engine.with(|c| {
            assert!(!c.save_failed.lock().unwrap().contains("save-check"));
            assert!(!c.saves.completed.lock().unwrap().contains_key("save-check"), "late delivery cannot recreate deleted metadata");
        });
        assert_eq!(*events.lock().unwrap(), ["error.chat.saveFull"]);
        engine.with(|c| {
            c.try_save("save-check").unwrap();
            let mut other = conversation();
            other.id = "other".into();
            c.convs.insert(other.id.clone(), other);
            assert!(c.saved_result("other", c.store.next_generation("other"), Err(Fault::Write)).is_err());
        });
        assert_eq!(*events.lock().unwrap(), ["error.chat.saveFull", "error.chat.saveFailed"]);
        assert!(Store::new(root.path()).get("save-check").is_none());
        engine.shutdown();
    }

    #[tokio::test]
    async fn deleting_saved_conversations_does_not_retain_completion_metadata() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        for n in 0..32 {
            let id = format!("deleted-{n}");
            engine.with(|c| {
                let mut record = conversation();
                record.id = id.clone();
                c.convs.insert(id.clone(), record);
                c.save(&id);
            });
            engine.with(|c| {
                assert!(c.saves.completed.lock().unwrap().contains_key(&id));
                c.remove(&id).unwrap();
                assert!(c.saves.completed.lock().unwrap().is_empty(), "deleted conversation metadata must not accumulate");
            });
        }
        engine.shutdown();
    }

    #[tokio::test]
    async fn retrying_an_absent_conversation_clears_its_failure_and_pending_marks() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        engine.with(|c| {
            c.save_failed.lock().unwrap().insert("absent".into());
            c.saves.pending.lock().unwrap().insert("absent".into(), 1);
            c.dirty_transcripts.lock().unwrap().insert("absent".into(), 1);
            c.try_save("absent").unwrap();
            assert!(c.save_failed.lock().unwrap().is_empty());
            assert!(c.saves.pending.lock().unwrap().is_empty());
            assert!(c.dirty_transcripts.lock().unwrap().is_empty());
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn concurrent_entries_retain_only_one_pending_snapshot_beside_the_stalled_write() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let (entered, release) = slow(&engine, root.path(), false);
        let saving = engine.clone();
        let first = std::thread::spawn(move || saving.rename("save-check", "in flight"));
        entered.recv_timeout(Duration::from_secs(10)).unwrap();
        engine.rename("save-check", "pending");
        let generation = engine.with(|c| c.saves.flights.queue.lock().unwrap().pending["save-check"].generation);
        let entries: Vec<_> = (0..32)
            .map(|n| {
                let engine = engine.clone();
                std::thread::spawn(move || {
                    engine.with(|c| {
                        c.convs.get_mut("save-check").unwrap().title = format!("entry {n}");
                        c.save("save-check");
                        assert_eq!(
                            c.saves.deferred.as_ref().unwrap().lock().unwrap().len(),
                            1,
                            "only a small save request until entry exit"
                        );
                        let queue = c.saves.flights.queue.lock().unwrap();
                        assert!(queue.writing);
                        assert_eq!(queue.pending.len(), 1, "one pending snapshot plus the stalled in-flight snapshot");
                        assert!(queue.pending["save-check"].generation >= generation);
                    })
                })
            })
            .collect();
        for entry in entries {
            entry.join().unwrap();
        }
        let newest = engine.with(|c| {
            assert!(c.dirty_transcripts.lock().unwrap()["save-check"] > generation);
            assert_eq!(
                c.saves.flights.queue.lock().unwrap().pending["save-check"].generation,
                c.dirty_transcripts.lock().unwrap()["save-check"]
            );
            c.convs["save-check"].title.clone()
        });
        release.send(()).unwrap();
        first.join().unwrap();
        assert_eq!(Store::new(root.path()).get("save-check").unwrap().title, newest);
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_queued_snapshot_keeps_newer_dirty_activity_and_failures_until_a_durable_flush() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let batch = {
            let mut c = engine.core.lock().unwrap();
            c.convs.insert("save-check".into(), conversation());
            c.save_failed.lock().unwrap().insert("save-check".into());
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.convs.get_mut("save-check").unwrap().title = "newer in the same entry".into();
            c.save("save-check");
            assert_eq!(c.saves.deferred.as_ref().unwrap().lock().unwrap().len(), 1);
            assert!(c.dirty_transcripts.lock().unwrap().contains_key("save-check"));
            assert!(c.save_failed.lock().unwrap().contains("save-check"));
            let generation = c.dirty_transcripts.lock().unwrap()["save-check"];
            for _ in 0..3 {
                c.save_dirty(false);
            }
            assert_eq!(c.dirty_transcripts.lock().unwrap()["save-check"], generation, "entry-local retries are not new activity");
            c.take_saves()
        };
        {
            let mut c = engine.core.lock().unwrap();
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.convs.get_mut("save-check").unwrap().title = "latest, acknowledged".into();
            c.save("save-check");
            assert_eq!(c.saves.deferred.as_ref().unwrap().lock().unwrap().len(), 1);
            assert!(c.save_failed.lock().unwrap().contains("save-check"));
            c.flush_transcript("save-check").unwrap();
            assert!(c.saves.flights.queue.lock().unwrap().pending.is_empty());
            assert!(c.save_failed.lock().unwrap().is_empty());
            assert!(c.dirty_transcripts.lock().unwrap().is_empty());
            assert_eq!(c.store.get("save-check").unwrap().title, "latest, acknowledged");
            c.saves.deferred = None;
        }
        batch.write();
        engine.shutdown();
        assert_eq!(Store::new(root.path()).get("save-check").unwrap().title, "latest, acknowledged");
    }

    #[tokio::test]
    async fn dropping_a_batch_before_its_worker_starts_reports_failure_and_shutdown_retries() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let batch = {
            let mut c = engine.core.lock().unwrap();
            c.convs.insert("save-check".into(), conversation());
            c.saves.deferred = Some(Mutex::new(Vec::new()));
            c.save("save-check");
            c.take_saves()
        };
        drop(batch);
        {
            let mut c = engine.core.lock().unwrap();
            c.finish_saves();
            assert!(c.save_failed.lock().unwrap().contains("save-check"));
            assert!(c.saves.flights.queue.lock().unwrap().pending.is_empty());
        }
        engine.shutdown();
        assert!(Store::new(root.path()).get("save-check").is_some());
    }

    #[tokio::test]
    async fn an_entry_that_panics_still_publishes_the_saves_it_requested() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let panic = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            engine.with(|c| {
                c.convs.insert("save-check".into(), conversation());
                c.save("save-check");
                panic!("after requesting the save");
            })
        }));
        assert!(panic.is_err());
        assert!(Store::new(root.path()).get("save-check").is_some());
        engine.shutdown();
    }

    /// A conversation whose reply runs, already on disk, and an engine that never starts a CLI.
    fn at_work(root: &crate::workspace::TestRoot) -> (Engine, String) {
        let (engine, _) = super::answer::tests::engine(root);
        let id = super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("reply", &[])]);
        engine.with(|c| c.try_save(&id)).unwrap();
        (engine, id)
    }

    /// An event of the CLI, as it comes: under the lock and outside any entry of the engine.
    fn hear(engine: &Engine, id: &str, event: EngineEvent) {
        engine.core.lock().unwrap().handle(id, 1, event);
    }

    fn step(engine: &Engine, id: &str, call: &str) {
        hear(
            engine,
            id,
            EngineEvent::Tool { id: call.into(), name: "Bash".into(), input: serde_json::json!({ "command": "ls" }), parent: None },
        );
    }

    fn on_disk(root: &crate::workspace::TestRoot, id: &str) -> Message {
        Store::new(root.path()).get(id).unwrap().messages.last().unwrap().clone()
    }

    /// Lets the paused clock run, and the writes it starts end.
    async fn after(engine: &Engine, time: Duration) {
        tokio::time::sleep(time).await;
        let flights = engine.with(|c| c.saves.flights.clone());
        tokio::task::spawn_blocking(move || flights.wait()).await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn the_words_of_a_running_reply_are_written_every_few_seconds_and_a_step_at_the_next_tick() {
        let root = crate::workspace::TestRoot::new();
        let (engine, id) = at_work(&root);
        let before = engine.conversation_writes();
        for _ in 0..4 {
            hear(&engine, &id, EngineEvent::Text("word ".into()));
            after(&engine, Duration::from_secs(1)).await;
        }
        assert_eq!(engine.conversation_writes(), before, "words alone do not write at every tick");
        after(&engine, WORDS_WAIT).await;
        assert_eq!((engine.conversation_writes() - before, on_disk(&root, &id).text.as_str()), (1, "word word word word "));
        for _ in 0..60 {
            hear(&engine, &id, EngineEvent::Text("more ".into()));
            after(&engine, Duration::from_secs(1)).await;
        }
        let writes = engine.conversation_writes() - before;
        assert!((7..=11).contains(&writes), "a minute of words wrote the record {writes} times");
        after(&engine, WORDS_WAIT * 2).await;
        let before = engine.conversation_writes();
        hear(&engine, &id, EngineEvent::Text("then".into()));
        step(&engine, &id, "call");
        after(&engine, TRANSCRIPT_SAVE_EVERY * 2).await;
        let saved = on_disk(&root, &id);
        assert!(saved.text.ends_with("more then") && saved.tools.is_some_and(|t| t[0].id == "call"), "the step takes the words with it");
        after(&engine, Duration::from_secs(60)).await;
        assert_eq!(engine.conversation_writes(), before + 1, "nothing new, nothing written");
        engine.shutdown();
    }

    #[tokio::test(start_paused = true)]
    async fn a_running_reply_in_a_long_record_is_written_less_often() {
        let root = crate::workspace::TestRoot::new();
        let (engine, id) = at_work(&root);
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().messages.insert(0, Message::new("long".into(), Role::User, "x".repeat(2_000_000), 0));
            c.try_save(&id).unwrap();
        });
        let before = engine.conversation_writes();
        for n in 0..60 {
            step(&engine, &id, &format!("call-{n}"));
            after(&engine, Duration::from_secs(1)).await;
        }
        let writes = engine.conversation_writes() - before;
        assert!((2..=3).contains(&writes), "a minute of steps wrote 2 MB {writes} times");
        engine.shutdown();
    }

    #[tokio::test(start_paused = true)]
    async fn a_running_reply_in_a_temporary_chat_is_not_written() {
        let root = crate::workspace::TestRoot::new();
        let (engine, id) = at_work(&root);
        engine.with(|c| c.convs.get_mut(&id).unwrap().temporary = true);
        let before = engine.conversation_writes();
        hear(&engine, &id, EngineEvent::Text("private".into()));
        step(&engine, &id, "call");
        after(&engine, Duration::from_secs(60)).await;
        assert_eq!(engine.conversation_writes(), before);
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_card_is_written_with_the_reply_so_far_and_never_under_the_lock() {
        let root = crate::workspace::TestRoot::new();
        let (engine, id) = at_work(&root);
        let (entered, release) = slow(&engine, root.path(), false);
        hear(&engine, &id, EngineEvent::Text("May I?".into()));
        let ask =
            EngineEvent::Permission { request_id: "ask".into(), tool: "Write".into(), input: serde_json::json!({ "file_path": "a.txt" }) };
        let asking = (engine.clone(), id.clone());
        let (heard, hearing) = channel();
        std::thread::spawn({
            let runtime = tokio::runtime::Handle::current();
            move || {
                let _inside = runtime.enter();
                hear(&asking.0, &asking.1, ask);
                let _ = heard.send(());
            }
        });
        let free = hearing.recv_timeout(Duration::from_secs(10));
        let writing = entered.recv_timeout(Duration::from_secs(10));
        // What comes during the write is not lost to it, nor written over by it.
        hear(&engine, &id, EngineEvent::Text(" Yes.".into()));
        engine.core.lock().unwrap().turn(&id).unwrap().status = Some(Status::Done);
        engine.core.lock().unwrap().save(&id);
        release.send(()).unwrap();
        assert!(free.is_ok() && writing.is_ok(), "the card shows while the disk is still busy with it");
        after(&engine, BEHIND).await;
        let saved = on_disk(&root, &id);
        engine.shutdown();
        assert_eq!((saved.text.as_str(), saved.status), ("May I? Yes.", Some(Status::Done)));
        assert_eq!(saved.permissions.unwrap()[0].request_id, "ask");
    }

    #[tokio::test]
    async fn a_file_reader_flushes_an_explicit_save_without_helper_activity() {
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        engine.with(|c| {
            c.convs.insert("save-check".into(), conversation());
            c.save("save-check");
            assert!(c.dirty_transcripts.lock().unwrap().is_empty());
            c.flush_transcript("save-check").unwrap();
            assert!(c.store.get("save-check").is_some(), "export and rewind read a durable current record");
            assert!(c.saves.pending.lock().unwrap().is_empty());
        });
        engine.shutdown();
    }

    #[test]
    fn prepared_snapshots_still_reject_an_id_that_does_not_match() {
        let root = crate::workspace::TestRoot::new();
        let store = Store::new(root.path());
        let snapshot = Store::prepare_snapshot(&conversation());
        assert_eq!(store.save_prepared("different", &snapshot, 1, false), Err(Fault::Corrupt));
        assert!(store.get("save-check").is_none());
    }

    #[tokio::test]
    async fn a_panicking_disk_keeps_the_entire_batch_for_shutdown_to_retry() {
        struct PanicOnce(std::sync::atomic::AtomicBool);
        impl Disk for PanicOnce {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                assert!(self.0.swap(true, std::sync::atomic::Ordering::SeqCst), "disk panic");
                RealDisk.write(path, bytes)
            }
            fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
                RealDisk.rename(from, to)
            }
        }
        let root = crate::workspace::TestRoot::new();
        let engine = engine(root.path(), Arc::new(|_| {}));
        let panic = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            engine.with(|c| {
                c.store = Arc::new(Store::with_disk(root.path(), Arc::new(PanicOnce(false.into()))));
                c.convs.insert("save-check".into(), conversation());
                let mut second = conversation();
                second.id = "second".into();
                c.convs.insert(second.id.clone(), second);
                c.save("save-check");
                c.save("second");
            })
        }));
        assert!(panic.is_err());
        engine.shutdown();
        assert!(Store::new(root.path()).get("save-check").is_some());
        assert!(Store::new(root.path()).get("second").is_some());
    }

    /// Not a check: what following a running reply costs the disk, the processor and the memory, beside the same minute in a
    /// temporary chat, which is not followed. Message search runs, as in the app. Run with `--ignored --nocapture`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore]
    async fn measure_a_minute_of_a_running_reply() {
        let pid = sysinfo::get_current_pid().unwrap();
        let mut system = sysinfo::System::new();
        // Processor in ms, MB read, MB of memory in use.
        let mut used = || {
            system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
            let me = system.process(pid).unwrap();
            (me.accumulated_cpu_time(), me.disk_usage().total_read_bytes / 1_000_000, me.memory() / 1_000_000)
        };
        for (mb, followed) in [(0, false), (0, true), (2, true), (98, false), (98, true)] {
            let root = crate::workspace::TestRoot::new();
            let (engine, id) = at_work(&root);
            engine.with(|c| {
                let conversation = c.convs.get_mut(&id).unwrap();
                for n in 0..mb * 10 {
                    let mut old = Message::new(format!("old-{n}"), Role::Assistant, "x".repeat(1000), 0);
                    old.status = Some(Status::Done);
                    let tool = |t| ToolUse {
                        id: format!("old-{n}-{t}"),
                        name: "Bash".into(),
                        input: serde_json::json!({ "command": "cargo test" }),
                        ok: Some(true),
                        output: Some("x".repeat(1900)),
                        ..Default::default()
                    };
                    old.tools = Some((0..48).map(tool).collect());
                    conversation.messages.insert(0, old);
                }
                c.try_save(&id).unwrap();
                c.convs.get_mut(&id).unwrap().temporary = !followed;
            });
            // The words of what was just saved are read once, before the minute starts.
            let mut before = used();
            loop {
                tokio::time::sleep(Duration::from_secs(3)).await;
                let now = used();
                let quiet = now.1 == before.1;
                before = now;
                if quiet {
                    break;
                }
            }
            let (writes, started) = (engine.conversation_writes(), std::time::Instant::now());
            let (mut bytes, mut seen, mut peak) = (0, writes, before.2);
            // Ten words a second and a step with 2 KB of output every second.
            for n in 0..600u32 {
                hear(&engine, &id, EngineEvent::Text("word ".into()));
                if n % 10 == 0 {
                    step(&engine, &id, &format!("call-{n}"));
                    let end = crate::events::ToolResult {
                        id: format!("call-{n}"),
                        ok: true,
                        declined: false,
                        exit_code: None,
                        text: "x".repeat(2000),
                        parts: vec![],
                    };
                    hear(&engine, &id, EngineEvent::ToolResult(end));
                }
                let now = engine.conversation_writes();
                bytes += (now - seen) * engine.with(|c| c.store.saved_bytes(&id));
                seen = now;
                if n % 3 == 0 {
                    peak = peak.max(used().2);
                }
                tokio::time::sleep((Duration::from_millis(100) * (n + 1)).saturating_sub(started.elapsed())).await;
            }
            let after = used();
            eprintln!(
                "{mb} MB, followed {followed}: {} writes, {} KB, {} ms of processor, {} MB read, memory {} MB, peak {peak} MB, in {:?}; slow locks {:?}",
                seen - writes,
                bytes / 1000,
                after.0 - before.0,
                after.1 - before.1,
                before.2,
                started.elapsed(),
                std::fs::read_to_string(root.path().join("engine-slow.log")).unwrap_or_default()
            );
            engine.shutdown();
        }
    }

    #[tokio::test]
    #[ignore]
    async fn measure_save_lock_before_and_after() {
        let pid = sysinfo::get_current_pid().unwrap();
        let mut system = sysinfo::System::new();
        for mb in [20, 100] {
            let root = tempfile::tempdir().unwrap();
            let data = root.path().join("data");
            let engine = engine(data.as_path(), Arc::new(|_| {}));
            engine.with(|c| {
                c.store.search().stop();
                let mut record = conversation();
                record.messages.push(Message::new("big".into(), Role::User, "x".repeat(mb * 1_000_000), 0));
                c.convs.insert("save-check".into(), record);
            });
            system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
            let cpu_before = system.process(pid).unwrap().accumulated_cpu_time();
            let before = engine.with(|c| {
                let started = std::time::Instant::now();
                c.try_save("save-check").unwrap();
                started.elapsed()
            });
            system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
            let cpu_inline = system.process(pid).unwrap().accumulated_cpu_time();
            let memory_inline = system.process(pid).unwrap().memory();
            let started = std::time::Instant::now();
            let (batch, after) = {
                let mut c = engine.core.lock().unwrap();
                c.finish_saves();
                c.saves.deferred = Some(Mutex::new(Vec::new()));
                let started = std::time::Instant::now();
                c.save("save-check");
                let batch = c.take_saves();
                let hold = started.elapsed();
                (batch, hold)
            };
            batch.write();
            let total = started.elapsed();
            system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
            let process = system.process(pid).unwrap();
            eprintln!(
                "{mb} MB: lock before {before:?}, lock after {after:?}, total after {total:?}; CPU inline {} ms, deferred {} ms; resident before {memory_inline}, after {} bytes",
                cpu_inline - cpu_before,
                process.accumulated_cpu_time() - cpu_inline,
                process.memory()
            );
            engine.shutdown();
        }
    }
}
