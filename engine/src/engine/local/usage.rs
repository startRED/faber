//! What the model on this PC uses of it now: processor, memory and graphics card. Nothing watches by itself; the screen asks
//! while a person looks at the numbers, and each answer is a look of its own that keeps nothing.
//! Cost: two readings of the process and its card's counters half a second apart, on a thread that may wait.
use super::*;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

/// How long each look lasts: a share of time needs two moments to compare.
const LOOK: Duration = Duration::from_millis(if cfg!(test) { 250 } else { 500 });

/// The model's own use, beside what the whole PC has.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalUse {
    /// The model it is about: another may take its place while the screen waits for the answer.
    pub id: String,
    /// Share of the whole processor, from 0 to 100.
    pub processor: f32,
    /// Bytes.
    pub memory: u64,
    pub memory_total: u64,
    /// The graphics card; none when the system does not count it or the model does not use it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub card: Option<LocalCardUse>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCardUse {
    /// From 0 to 100.
    pub percent: f32,
    /// Bytes of the card's own memory.
    pub memory: u64,
    pub memory_total: u64,
}

/// The share of the whole processor a process had between two readings of its processor time, in milliseconds.
fn share(before: u64, after: u64, between: Duration, threads: usize) -> f32 {
    let whole = between.as_secs_f64() * 1000.0 * threads as f64;
    if whole <= 0.0 { 0.0 } else { (after.saturating_sub(before) as f64 / whole * 100.0).min(100.0) as f32 }
}

/// The memory to hold a program's against: the largest card's, or all of them together when it holds more than fits in one.
fn card_total(held: u64, cards: &[u64]) -> u64 {
    let largest = cards.iter().copied().max().unwrap_or(0);
    if held <= largest { largest } else { cards.iter().sum() }
}

/// What the process `pid` uses now; none once it ended. Blocks for `LOOK`.
fn look(id: String, pid: u32, cards: &[u64]) -> Option<LocalUse> {
    let pids = [Pid::from_u32(pid)];
    let mut system = System::new();
    system.refresh_memory();
    // Its own running total, not the library's percentage: that one needs an earlier reading kept, and without it gives the
    // average since the PC started.
    let read = |system: &mut System| {
        let what = ProcessRefreshKind::nothing().with_cpu().with_memory();
        system.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), true, what);
        Some((std::time::Instant::now(), system.process(pids[0])?.accumulated_cpu_time()))
    };
    let (start, before) = read(&mut system)?;
    // Its wait is the time between the two readings of the processor.
    let card = faber_winproc::card_use(pid, LOOK);
    std::thread::sleep(LOOK.saturating_sub(start.elapsed()));
    let (end, after) = read(&mut system)?;
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    Some(LocalUse {
        id,
        processor: share(before, after, end - start, threads),
        memory: system.process(pids[0])?.memory(),
        memory_total: system.total_memory(),
        card: card.map(|card| (card, card_total(card.memory, cards))).filter(|(_, total)| *total > 0).map(|(card, total)| LocalCardUse {
            percent: card.percent,
            memory: card.memory.min(total),
            memory_total: total,
        }),
    })
}

/// The memory of each card, read once.
fn cards() -> &'static [u64] {
    static READ: std::sync::OnceLock<Vec<u64>> = std::sync::OnceLock::new();
    READ.get_or_init(|| if cfg!(test) { vec![] } else { faber_winproc::cards().iter().map(|card| card.total_mb * 1024 * 1024).collect() })
}

impl Engine {
    /// What the loaded model uses of this PC now; none while none is loaded. It blocks for half a second, outside the engine's lock.
    pub fn local_use(&self) -> Option<LocalUse> {
        let (id, pid) = self.with(|c| c.local.as_ref().and_then(|s| Some((s.model.id.clone(), s.pid?))))?;
        look(id, pid, cards())
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{Starts, with_model};
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn the_processor_share_is_the_one_of_now_and_a_model_over_two_cards_has_both() {
        let half = Duration::from_millis(500);
        assert_eq!(share(3_600_000, 3_600_000, half, 16), 0.0, "an hour of work before counts for nothing");
        assert_eq!(share(3_600_000, 3_604_000, half, 16), 50.0);
        assert_eq!(share(0, 9_000, half, 16), 100.0);
        assert_eq!(share(0, 10, Duration::ZERO, 16), 0.0);
        assert_eq!((card_total(6, &[8, 1]), card_total(14, &[8, 8]), card_total(1, &[])), (8, 16, 0));
    }

    #[test]
    fn a_look_says_what_one_process_uses_and_nothing_of_one_that_ended() {
        let stop = Arc::new(AtomicBool::new(false));
        let busy = std::thread::spawn({
            let stop = stop.clone();
            move || {
                while !stop.load(Ordering::Relaxed) {
                    std::hint::spin_loop()
                }
            }
        });
        let used = look("local-a".into(), std::process::id(), &[]).unwrap();
        stop.store(true, Ordering::Relaxed);
        busy.join().unwrap();
        assert_eq!((used.id.as_str(), used.card), ("local-a", None));
        assert!(used.processor > 0.0 && used.processor <= 100.0, "{}", used.processor);
        assert!(used.memory > 1024 * 1024 && used.memory < used.memory_total, "{} of {}", used.memory, used.memory_total);
        assert_eq!(look("local-a".into(), u32::MAX - 1, &[]), None);
    }

    #[tokio::test]
    async fn only_a_loaded_model_has_a_use_and_it_is_its_own_process_s() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _, model) = with_model(&dir, &Starts::default());
        assert_eq!(engine.local_use(), None);
        engine.with(|c| c.serve("a", Some(&model.id))).unwrap();
        engine.with(|c| c.local.as_mut().unwrap().pid = Some(std::process::id()));
        assert_eq!(engine.local_use().unwrap().id, model.id);
        engine.stop_local_model().unwrap();
        assert_eq!(engine.local_use(), None);
        engine.shutdown();
    }
}
