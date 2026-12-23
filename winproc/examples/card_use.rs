//! What a running program uses of the graphics cards: `cargo run -p faber-winproc --example card_use -- <pid>`.
fn main() {
    let pid = std::env::args().nth(1).and_then(|pid| pid.parse().ok()).expect("a process id");
    for _ in 0..4 {
        let start = std::time::Instant::now();
        println!("{:?} in {:?}", faber_winproc::card_use(pid, std::time::Duration::from_millis(500)), start.elapsed());
    }
}
