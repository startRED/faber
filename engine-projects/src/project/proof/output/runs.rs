//! Test runs (task 455): the tallies and failures of vitest, jest, pytest and `go test`, read beside Cargo's in
//! [`super::read`] for Faber's checks, and [`summary`], the fixed short form that stands in for a long test run an AI
//! started itself. A run is shortened only when its command names the runner, the runner's own tally was read, every
//! failure that tally counts was read and nothing crashed. Anything else passes through untouched: a summary that misreads
//! a run is worse than none, and the whole output always stays one read away.

use super::{FAILURE_LINES, Failure, Found, Parser, SHOWN, Tests, located, place, plain};
use std::collections::{HashMap, HashSet};

/// A run of at most this many lines that are not blank passes through: it is already short.
pub const SHORT_LINES: usize = 40;

/// The test runners a command can name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Family {
    /// `cargo test`.
    Cargo,
    /// Vitest or Jest, started directly or as a package's test script.
    Node,
    Pytest,
    /// `go test`.
    Go,
}

const CARGO: [(&str, Parser); 1] = [("cargo test", super::cargo_test)];
const NODE: [(&str, Parser); 2] = [("vitest", vitest), ("jest", jest)];
const PYTEST: [(&str, Parser); 1] = [("pytest", pytest)];
const GO: [(&str, Parser); 1] = [("go test", go_test)];

impl Family {
    /// The parsers that may read this family's output, each with its runner's name.
    fn parsers(self) -> &'static [(&'static str, Parser)] {
        match self {
            Family::Cargo => &CARGO,
            Family::Node => &NODE,
            Family::Pytest => &PYTEST,
            Family::Go => &GO,
        }
    }
}

/// The runner a shell command starts, when it starts exactly one that Faber reads: `cargo test`, `go test`, pytest (also
/// as `python -m pytest` or through a Python project tool's `run`), Vitest or Jest (directly, through `npx` and the like,
/// or as a package's `test` script). A pipe, a redirection other than `2>&1` or a substitution means the command shaped
/// its own output, so it names none; so does any other command beside the runner but one that only changes folder or
/// sets a variable, since its output and exit code would mix with the run's.
pub fn family(command: &str) -> Option<Family> {
    let command = command.replace("2>&1", " ");
    if command.contains(['|', '>', '<', '`']) || command.contains("$(") {
        return None;
    }
    let mut named = None;
    for segment in command.split(['\n', ';', '&']) {
        let words: Vec<&str> = segment.split_whitespace().map(|w| w.trim_matches(['"', '\''])).collect();
        if words.is_empty() || setup(&words) {
            continue;
        }
        match runner(&words) {
            Some(family) if named.is_none() => named = Some(family),
            _ => return None,
        }
    }
    named
}

/// A command that prepares a run and prints nothing: `cd engine`, `Set-Location engine`, `export RUST_BACKTRACE=1`,
/// `set CI=1`, `$env:CI=1`.
fn setup(words: &[&str]) -> bool {
    let first = words[0].to_ascii_lowercase();
    match first.as_str() {
        "cd" | "chdir" | "pushd" | "set-location" | "sl" => true,
        "export" | "set" => words.len() > 1 && words[1..].iter().all(|w| w.contains('=') && !w.starts_with('-')),
        _ => first.starts_with("$env:"),
    }
}

/// A program's name without its folder or its Windows extension, in lower case.
fn program(word: &str) -> String {
    let name = word.rsplit(['/', '\\']).next().unwrap_or(word).to_ascii_lowercase();
    match name.rsplit_once('.') {
        Some((stem, "exe" | "cmd" | "bat" | "ps1")) => stem.to_string(),
        _ => name,
    }
}

/// The runner one simple command starts.
fn runner(words: &[&str]) -> Option<Family> {
    // Variables set for the command (`RUST_BACKTRACE=1 cargo test`) and `env` come before the program.
    let start = words.iter().position(|w| !w.contains('=') && program(w) != "env")?;
    let name = program(words[start]);
    let rest = &words[start + 1..];
    let args: Vec<&str> = rest.iter().copied().filter(|w| !w.starts_with(['-', '+'])).collect();
    let node = |word: &str| matches!(program(word.split('@').next().unwrap_or(word)).as_str(), "vitest" | "jest").then_some(Family::Node);
    match name.as_str() {
        "cargo" => matches!(args.first(), Some(&("test" | "t"))).then_some(Family::Cargo),
        "go" => (args.first() == Some(&"test")).then_some(Family::Go),
        "pytest" | "py.test" => Some(Family::Pytest),
        // Only options (`py -3`) may come before `-m pytest`: a script there would run instead.
        "python" | "python3" | "py" => {
            let at = rest.iter().position(|w| !w.starts_with('-') || *w == "-m")?;
            (rest.get(at..at + 2) == Some(&["-m", "pytest"][..])).then_some(Family::Pytest)
        }
        "vitest" | "jest" => Some(Family::Node),
        "npx" | "bunx" | "pnpx" => args.first().and_then(|tool| node(tool)),
        "npm" | "pnpm" | "yarn" | "bun" => match args.as_slice() {
            // `bun test` is Bun's own runner, whose output Faber does not read.
            ["test" | "t" | "tst", ..] if name != "bun" => Some(Family::Node),
            ["run" | "run-script", script, ..] if script.starts_with("test") => Some(Family::Node),
            ["exec" | "x" | "dlx", tool, ..] | [tool, ..] => node(tool),
            [] => None,
        },
        "uv" | "poetry" | "pipenv" | "pdm" | "rye" | "hatch" => {
            let at = rest.iter().position(|w| *w == "run")?;
            runner(&rest[at + 1..]).filter(|family| *family == Family::Pytest)
        }
        _ => None,
    }
}

/// The short form of a long test run: one line with the runner, its verdict and its own tally, each failure with its
/// place and message (at most [`SHOWN`], of [`FAILURE_LINES`] each), and where the whole output is (`log`, which the
/// caller saved where the AI may read it). `exit` is the command's exit code, and `root` the folder it ran in, cut from
/// the places. `None` when the run must pass through untouched: the command names no runner Faber reads, the run is
/// short, its output is not that runner's, something crashed, a failure its tally counts could not be read, the exit
/// code is unknown or disagrees with the tally, or the short form would not be half the size.
pub fn summary(command: &str, output: &str, exit: Option<i32>, root: &str, log: &str) -> Option<String> {
    let family = family(command)?;
    let text = plain(output, root);
    let lines = text.lines().filter(|l| !l.trim().is_empty()).count();
    if lines <= SHORT_LINES {
        return None;
    }
    let mut read = family.parsers().iter().filter_map(|(runner, parse)| {
        let mut found = Found::default();
        parse(&text, &mut found).then_some((*runner, found))
    });
    let (runner, found) = read.next()?;
    if read.next().is_some() || found.crashed {
        return None;
    }
    let tests = found.tests?;
    // A failure a runner prints twice (in its report and its summary) counts once.
    let mut seen = HashSet::new();
    let failures: Vec<Failure> = found.failures.into_iter().filter(|f| seen.insert((f.place.clone(), f.message.clone()))).collect();
    if (failures.len() as u64) < tests.failed {
        return None;
    }
    // A run whose end was not seen may have stopped anywhere: only a known exit code agreeing with the tally is told.
    let status = match exit? {
        0 if tests.failed > 0 || !failures.is_empty() => return None,
        0 => "passed".to_string(),
        _ if failures.is_empty() => return None,
        code => format!("failed (exit {code})"),
    };
    let mut out = format!("{runner} {status}: {}.\n", found.tallies.join("; "));
    for failure in failures.iter().take(SHOWN) {
        out.push_str(&failure.short(FAILURE_LINES));
    }
    if failures.len() > SHOWN {
        out.push_str(&format!("({} more failures in the log)\n", failures.len() - SHOWN));
    }
    out.push_str(&format!("Faber shortened this test output from {lines} lines; all of it is in {log}."));
    (out.len() * 2 <= output.len()).then_some(out)
}

/// A tally's parts (`2 failed`, `60 passed`, `63 total`) as counts; `None` when a word is not one a test runner uses.
fn counts<'a>(parts: impl IntoIterator<Item = &'a str>) -> Option<Tests> {
    let mut tests = Tests::default();
    for part in parts.into_iter().map(str::trim).filter(|p| !p.is_empty()) {
        let (n, word) = part.split_once(' ')?;
        let n: u64 = n.parse().ok()?;
        let mut part = Tests::default();
        match word.trim() {
            "passed" => part.passed = n,
            "failed" => part.failed = n,
            "skipped" | "todo" => part.skipped = n,
            "total" => {}
            _ => return None,
        }
        tests.add(part);
    }
    Some(tests)
}

/// `60 passed, 2 failed, 1 skipped`.
fn words(tests: Tests) -> String {
    let mut out = format!("{} passed, {} failed", tests.passed, tests.failed);
    if tests.skipped > 0 {
        out.push_str(&format!(", {} skipped", tests.skipped));
    }
    out
}

/// One failure: its title and the first thing it said on one line, the rest under it.
fn failure(title: &str, said: &[&str], place: Option<String>) -> Failure {
    let message = match said.split_first() {
        Some((first, rest)) => {
            std::iter::once(format!("{title}: {first}")).chain(rest.iter().map(|l| l.to_string())).collect::<Vec<_>>().join("\n")
        }
        None => format!("{title} failed"),
    };
    Failure { place, message, fix: None }
}

/// A line of the code a runner quotes under a failure: `> 48 |     expect(add(2, 2)).toBe(5);`, `|     ^`.
fn code_frame(line: &str) -> bool {
    let line = line.strip_prefix("> ").unwrap_or(line).trim_start();
    line.contains('|') && line.split('|').next().unwrap_or_default().trim().bytes().all(|b| b.is_ascii_digit())
}

/// The place a JavaScript stack frame names (`Object.toBe (src/calc.test.js:48:23)`), when it is a file and not Node's own.
fn stack_place(frame: &str) -> Option<String> {
    let at = frame.rsplit_once(" (").map_or(frame, |(_, inner)| inner.trim_end_matches(')'));
    if at.starts_with("node:") || at.starts_with("file:") {
        return None;
    }
    place(at)
}

// ----- Vitest -----

/// Vitest: its `Tests  2 failed | 60 passed (62)` tally beside a `Test Files` one, and each `FAIL` block under its "Failed
/// Tests" or "Failed Suites" heading, placed at its first frame in the project.
pub(super) fn vitest(text: &str, found: &mut Found) -> bool {
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    let tally = |head: &str| lines.iter().rev().find_map(|l| l.strip_prefix(head)).map(str::trim);
    let (Some(_), Some(tests)) = (tally("Test Files "), tally("Tests ")) else { return false };
    let tests = match tests {
        "no tests" => Some(Tests::default()),
        tests => counts(tests.rsplit_once(" (").map_or(tests, |(said, _)| said).split('|')),
    };
    let Some(tests) = tests else { return false };
    // An error no test owns (an unhandled rejection, an error thrown after a test ended) is in no tally: the run is not
    // what its tests say.
    // So is a coverage threshold the run did not meet (`ERROR: Coverage for lines (50%) does not meet global threshold`).
    found.crashed |= lines.iter().any(|l| {
        (l.starts_with('⎯') && l.contains("Unhandled Error"))
            || l.starts_with("Vitest caught ")
            || l.starts_with("Errors ")
            || (l.contains("Coverage for") && l.contains("does not meet"))
    });
    let mut failing = false;
    let mut at = 0;
    while at < lines.len() {
        let line = lines[at];
        at += 1;
        if line.starts_with('⎯') {
            // A heading names its part of the report; the rules between two failures name none.
            if line.contains("Failed Tests") || line.contains("Failed Suites") {
                failing = true;
            } else if line.chars().any(char::is_alphabetic) {
                failing = false;
            }
            continue;
        }
        let Some(name) = line.strip_prefix("FAIL ").filter(|_| failing).map(str::trim) else { continue };
        let end = lines[at..]
            .iter()
            .position(|l| l.starts_with('⎯') || l.starts_with("FAIL ") || l.starts_with("Test Files "))
            .map_or(lines.len(), |n| at + n);
        let body = &lines[at..end];
        at = end;
        let said: Vec<&str> = body.iter().copied().take_while(|l| !l.starts_with("❯ ")).filter(|l| !l.is_empty()).collect();
        let place =
            body.iter().filter_map(|l| l.strip_prefix("❯ ")?.rsplit(' ').next().and_then(place)).find(|p| !p.contains("node_modules"));
        // The place names the file, so the title keeps only the test's own names.
        let short = match (&place, name.split_once(" > ")) {
            (Some(_), Some((_, test))) => test,
            _ => name,
        };
        found.failures.push(failure(&format!("test {short}"), &said, place));
    }
    found.count(tests);
    found.tallies.push(words(tests));
    true
}

// ----- Jest -----

/// Jest: its `Tests:` tally beside a `Test Suites:` one, and each `●` block but the console's, placed at its first stack
/// frame in the project.
pub(super) fn jest(text: &str, found: &mut Found) -> bool {
    let lines: Vec<&str> = text.lines().collect();
    let Some(tests) = lines.iter().rev().find_map(|l| l.strip_prefix("Tests:")) else { return false };
    if !lines.iter().any(|l| l.starts_with("Test Suites:")) {
        return false;
    }
    let Some(tests) = counts(tests.split(',')) else { return false };
    // A coverage threshold not met fails the run beside its tests (`Jest: "global" coverage threshold for statements
    // (80%) not met: 50%`): the tests do not say all that went wrong.
    found.crashed |= lines.iter().any(|l| l.starts_with("Jest: ") && l.contains("coverage threshold"));
    let mut at = 0;
    while at < lines.len() {
        let line = lines[at];
        at += 1;
        let Some(title) = line.strip_prefix("  ● ").map(str::trim) else { continue };
        // A block runs to the next one or to the first line that is not indented (`FAIL src/a.test.js`, the tally).
        let end =
            lines[at..].iter().position(|l| l.starts_with("  ● ") || !(l.is_empty() || l.starts_with(' '))).map_or(lines.len(), |n| at + n);
        let body: Vec<&str> = lines[at..end].iter().map(|l| l.trim()).collect();
        at = end;
        if title == "Console" {
            continue;
        }
        let said: Vec<&str> =
            body.iter().copied().take_while(|l| !code_frame(l) && !l.starts_with("at ")).filter(|l| !l.is_empty()).collect();
        let place = body.iter().filter_map(|l| l.strip_prefix("at ")).filter_map(stack_place).find(|p| !p.contains("node_modules"));
        let title = if title.starts_with("Test suite") { title.to_string() } else { format!("test {title}") };
        found.failures.push(failure(&title, &said, place));
    }
    found.count(tests);
    found.tallies.push(words(tests));
    true
}

// ----- pytest -----

/// A pytest banner (`===== FAILURES =====`, `_____ test_name _____`): the words between three `fill` or more on each side.
fn banner(line: &str, fill: char) -> Option<&str> {
    let three = fill.to_string().repeat(3);
    (line.starts_with(&three) && line.ends_with(&three)).then(|| line.trim_matches(fill).trim()).filter(|t| !t.is_empty())
}

/// pytest's closing tally (`=== 2 failed, 60 passed, 1 skipped in 0.24s ===`, bare under `-q`): its words and counts.
fn pytest_tally(line: &str) -> Option<(String, Tests)> {
    let said = line.trim().trim_matches('=').trim();
    let (parts, time) = said.rsplit_once(" in ")?;
    time.split(' ').next()?.strip_suffix('s')?.parse::<f64>().ok()?;
    let mut tests = Tests::default();
    if parts != "no tests ran" {
        for part in parts.split(", ") {
            let (n, word) = part.split_once(' ')?;
            let n: u64 = n.parse().ok()?;
            let mut part = Tests::default();
            match word {
                "passed" | "xpassed" => part.passed = n,
                "failed" | "error" | "errors" => part.failed = n,
                "skipped" | "xfailed" | "deselected" => part.skipped = n,
                "warning" | "warnings" | "rerun" => {}
                _ => return None,
            }
            tests.add(part);
        }
    }
    Some((said.to_string(), tests))
}

/// The place a traceback line starts with (`tests\test_calc.py:71: AssertionError`, `demo\calc.py:6: in parse`), when it
/// is a file of the project: not Python's own (`<frozen ...>`), not an installed package, not outside the folder.
fn frame_place(line: &str) -> Option<String> {
    if line.starts_with([' ', '\t', '<']) {
        return None;
    }
    let line = line.trim_end();
    let head = line.split_once(": ").map_or(line.trim_end_matches(':'), |(head, _)| head);
    let spot = place(head)?;
    let absolute = spot.starts_with(['/', '\\']) || spot.as_bytes().get(1) == Some(&b':');
    (!absolute && !spot.contains("site-packages")).then_some(spot)
}

/// pytest: its closing tally, and each `FAILED` or `ERROR` line of its short summary with the `E` lines and the last
/// frame in the project from its section of the report. A collection it interrupted is a crash.
pub(super) fn pytest(text: &str, found: &mut Found) -> bool {
    let lines: Vec<&str> = text.lines().collect();
    let Some((tally, tests)) = lines.iter().rev().find_map(|l| pytest_tally(l)) else { return false };
    // Each section with the report it is in (report, title, body): a test that failed and then broke its teardown has one
    // in each.
    let mut sections: Vec<(&str, &str, Vec<&str>)> = Vec::new();
    let mut short: Vec<&str> = Vec::new();
    let mut report = "";
    for line in &lines {
        if let Some(title) = banner(line, '=') {
            report = title;
            continue;
        }
        match report {
            "FAILURES" | "ERRORS" => match banner(line, '_') {
                Some(name) => sections.push((report, name, Vec::new())),
                None => {
                    if let Some((_, _, body)) = sections.last_mut() {
                        body.push(line);
                    }
                }
            },
            "short test summary info" => short.push(line),
            _ => {}
        }
    }
    found.crashed |= lines.iter().any(|l| l.trim_matches(['!', ' ']).starts_with("Interrupted: "));
    // A failure's section is headed by the test's name past its file (`TestParse.test_words`); an error's by what broke
    // (`ERROR at teardown of test_x`, `ERROR collecting <file>`). Each is found by its report and that name, the first kept.
    let mut index: HashMap<(&str, &str), usize> = HashMap::new();
    for (at, (report, title, _)) in sections.iter().enumerate() {
        let key = ["ERROR at setup of ", "ERROR at teardown of ", "ERROR collecting "].iter().find_map(|p| title.strip_prefix(p));
        index.entry((*report, key.unwrap_or(title))).or_insert(at);
    }
    for line in short {
        let Some((kind @ ("FAILED" | "ERROR"), rest)) = line.split_once(' ') else { continue };
        let (id, said) = match rest.split_once(" - ") {
            Some((id, said)) => (id.trim(), Some(said.trim())),
            None => (rest.trim(), None),
        };
        let name = id.split_once("::").map_or(id, |(_, name)| name).replace("::", ".");
        let section = match kind {
            "FAILED" => index.get(&("FAILURES", name.as_str())),
            _ => index.get(&("ERRORS", name.as_str())).or_else(|| index.get(&("ERRORS", id))),
        };
        let body = section.map_or(&[][..], |&at| sections[at].2.as_slice());
        let errors: Vec<&str> = body.iter().filter_map(|l| l.strip_prefix('E').filter(|r| r.starts_with(' ')).map(str::trim)).collect();
        let place = body.iter().rev().find_map(|l| frame_place(l));
        let said: Vec<&str> = if errors.is_empty() { said.into_iter().collect() } else { errors };
        let title = if kind == "ERROR" { format!("error in {id}") } else { format!("test {name}") };
        found.failures.push(failure(&title, &said, place));
    }
    found.count(tests);
    found.tallies.push(tally);
    true
}

// ----- go test -----

/// The first frame of a panic's trace outside Go's own `testing` and `runtime` code (`calc/calc.go:5`).
fn go_frame(lines: &[&str]) -> Option<String> {
    let trace: Vec<&str> = lines.iter().copied().take_while(|l| !l.starts_with("FAIL") && !l.starts_with("ok ")).collect();
    trace.windows(2).find_map(|pair| {
        let (function, at) = (pair[0], pair[1]);
        let own = ["testing.", "runtime.", "panic(", "goroutine ", "\t"].iter().any(|p| function.starts_with(p)) || function.is_empty();
        let spot = at.strip_prefix('\t')?.split(" +0x").next()?;
        if own { None } else { place(spot) }
    })
}

/// What one package's tests logged, by test name, and the names that failed in the order they failed. go test prints one
/// package at a time, closed by its `ok` or `FAIL` line, and two packages may each have a test of the same name.
#[derive(Default)]
struct GoPackage {
    said: HashMap<String, Vec<(Option<String>, String)>>,
    failed: Vec<String>,
    seen: HashSet<String>,
}

impl GoPackage {
    fn fail(&mut self, name: &str) {
        if self.seen.insert(name.to_string()) {
            self.failed.push(name.to_string());
        }
    }

    /// The package's failures, the deepest of nested ones only (`TestTable/case#01`, not `TestTable`); how many.
    fn close(&mut self, found: &mut Found) -> u64 {
        let parents: HashSet<&str> = self.failed.iter().flat_map(|name| name.match_indices('/').map(move |(at, _)| &name[..at])).collect();
        let mut leaves = 0;
        for name in self.failed.iter().filter(|name| !parents.contains(name.as_str())) {
            let logged = self.said.get(name).map_or(&[][..], Vec::as_slice);
            let place = logged.iter().rev().find_map(|(spot, _)| spot.clone());
            let lines: Vec<&str> = logged.iter().flat_map(|(_, text)| text.lines()).collect();
            found.failures.push(failure(&format!("test {name}"), &lines, place));
            leaves += 1;
        }
        *self = GoPackage::default();
        leaves
    }
}

/// `go test`: each failed test (the deepest of nested ones) with what it logged, placed at its last logged line, or its
/// panic placed at the first frame outside Go's own code; the passes and skips `-v` prints; and each package's verdict.
/// A package that did not build is a crash, and so is a panic or a fatal runtime error: it ends the test program, and the
/// tests after it never ran; so is a package that failed with no test failing.
pub(super) fn go_test(text: &str, found: &mut Found) -> bool {
    let lines: Vec<&str> = text.lines().collect();
    let mut package = GoPackage::default();
    let (mut failed, mut tests, mut packages) = (0u64, Tests::default(), [0u64; 2]);
    let (mut current, mut known): (Option<String>, bool) = (None, false);
    // A panic outside any test, and whether a panic or a fatal runtime error was seen: told only once the output is known
    // to be go test's.
    let (mut loose, mut crashed) = (Vec::new(), false);
    for (index, line) in lines.iter().enumerate() {
        if let Some(name) = ["=== RUN ", "=== CONT ", "=== NAME "].iter().find_map(|p| line.strip_prefix(p)) {
            current = Some(name.trim().to_string());
            continue;
        }
        let verdict =
            ["--- FAIL: ", "--- PASS: ", "--- SKIP: "].iter().find_map(|p| line.trim_start().strip_prefix(p).map(|rest| (&p[4..8], rest)));
        if let Some((verdict, rest)) = verdict {
            known = true;
            let name = rest.rsplit_once(" (").map_or(rest, |(name, _)| name).trim().to_string();
            match verdict {
                "FAIL" => package.fail(&name),
                "PASS" => tests.passed += 1,
                "SKIP" => tests.skipped += 1,
                _ => {}
            }
            current = Some(name);
            continue;
        }
        if line.starts_with("ok  \t") {
            (known, current) = (true, None);
            packages[0] += 1;
            failed += package.close(found);
            continue;
        }
        if let Some(rest) = line.strip_prefix("FAIL\t") {
            (known, current) = (true, None);
            packages[1] += 1;
            let leaves = package.close(found);
            failed += leaves;
            // A package that failed with no test failing ended some other way (`os.Exit`, `TestMain`): not its tests' verdict.
            found.crashed |= rest.contains("[build failed]") || rest.contains("[setup failed]") || leaves == 0;
            continue;
        }
        let crash = line
            .strip_prefix("panic: ")
            .map(|said| ("panic", said))
            .or_else(|| line.strip_prefix("fatal error: ").map(|said| ("fatal error", said)));
        if let Some((kind, said)) = crash {
            crashed = true;
            let place = go_frame(&lines[index + 1..]);
            match current.clone().or_else(|| package.failed.last().cloned()) {
                Some(name) => {
                    package.fail(&name);
                    package.said.entry(name).or_default().push((place, format!("{kind}: {said}")));
                }
                None => loose.push(failure(kind, &[said], place)),
            }
            continue;
        }
        // What a test logged, indented under it: `    calc_test.go:33: message`, and the lines that continue it.
        let Some(name) = current.as_ref().filter(|_| line.starts_with("    ")) else { continue };
        let logged = package.said.entry(name.clone()).or_default();
        match located(line.trim()) {
            (Some(spot), rest) => logged.push((Some(spot), rest.unwrap_or_default().to_string())),
            (None, _) => {
                if let Some((_, last)) = logged.last_mut() {
                    last.push('\n');
                    last.push_str(line.trim());
                }
            }
        }
    }
    if !known {
        return false;
    }
    // Output cut before its package's closing line still has its failures.
    failed += package.close(found);
    found.failures.append(&mut loose);
    found.crashed |= crashed;
    tests.failed = failed;
    found.count(tests);
    let packages = format!("packages: {} passed, {} failed", packages[0], packages[1]);
    found.tallies.push(if tests.passed > 0 {
        format!("{}; {packages}", words(tests))
    } else {
        format!("{} failed; {packages}", tests.failed)
    });
    true
}

#[cfg(test)]
mod tests {
    use super::super::read;
    use super::*;

    fn fixture(name: &str) -> String {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/check-output").join(name);
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    const ROOT: &str = r"C:\work\demo";
    const LOG: &str = ".faber/runs/1.log";

    fn short(command: &str, name: &str, exit: i32) -> Option<String> {
        summary(command, &fixture(name), Some(exit), ROOT, LOG)
    }

    #[test]
    fn a_command_names_its_runner_only_when_it_starts_exactly_one_and_leaves_its_output_alone() {
        for (command, family) in [
            ("cargo test", Some(Family::Cargo)),
            ("RUST_BACKTRACE=1 cargo +nightly test -p demo -- --nocapture", Some(Family::Cargo)),
            ("cd engine && cargo test 2>&1", Some(Family::Cargo)),
            ("go test ./...", Some(Family::Go)),
            ("go test -v -run TestAdd ./calc/", Some(Family::Go)),
            ("pytest -q tests/", Some(Family::Pytest)),
            ("python -m pytest", Some(Family::Pytest)),
            ("py -3 -m pytest -x", Some(Family::Pytest)),
            ("uv run pytest", Some(Family::Pytest)),
            (r".venv\Scripts\pytest.exe -v", Some(Family::Pytest)),
            ("npm test", Some(Family::Node)),
            ("npm run test:unit -- --coverage", Some(Family::Node)),
            ("pnpm vitest run", Some(Family::Node)),
            ("npx jest --verbose", Some(Family::Node)),
            ("yarn exec vitest", Some(Family::Node)),
            ("node_modules/.bin/vitest run", Some(Family::Node)),
            ("cargo build", None),
            ("cargo nextest run", None),
            ("bun test", None),
            ("npm run lint", None),
            ("python script.py", None),
            ("uv run ruff check", None),
            ("cargo test | tail -40", None),
            ("cargo test > out.txt", None),
            ("pytest $(cat targets)", None),
            ("cargo test && npm test", None),
            ("echo cargo test", None),
            // Beside the runner, only a command that changes folder or sets a variable.
            ("export RUST_BACKTRACE=1; cargo test", Some(Family::Cargo)),
            ("Set-Location engine; cargo test", Some(Family::Cargo)),
            ("$env:CI=1; npx vitest run", Some(Family::Node)),
            ("false; cargo test", None),
            ("cargo test; echo done", None),
            ("cargo test & npm run build", None),
            ("set -e; cargo test", None),
            // Only options may come before `-m pytest`.
            ("python script.py -m pytest", None),
            ("python -c pass -m pytest", None),
        ] {
            assert_eq!(super::family(command), family, "{command}");
        }
    }

    #[test]
    fn a_short_run_and_one_the_command_does_not_name_pass_through() {
        let failing = fixture("go-fail.txt");
        assert!(failing.lines().count() <= SHORT_LINES);
        assert_eq!(summary("go test ./...", &failing, Some(1), ROOT, LOG), None, "ten lines are short already");
        assert_eq!(short("cargo build", "cargo-run-fail.txt", 101), None, "only a test command is shortened");
        assert_eq!(short("go test -v ./...", "cargo-run-fail.txt", 101), None, "the output must be the named runner's");
    }

    #[test]
    fn an_exit_code_that_disagrees_with_the_tally_passes_through() {
        assert_eq!(short("cargo test", "cargo-run-fail.txt", 0), None);
        assert_eq!(short("cargo test", "cargo-run-pass.txt", 1), None, "something after the tests failed: show it all");
        for name in ["cargo-run-pass.txt", "cargo-run-fail.txt"] {
            assert_eq!(summary("cargo test", &fixture(name), None, ROOT, LOG), None, "{name}: a run whose end was not seen");
        }
    }

    #[test]
    fn a_tally_too_big_to_count_is_read_without_overflowing() {
        let mut found = Found::default();
        let text = "Test Suites: 1 passed, 1 total\nTests:       18446744073709551615 passed, 1 passed, 63 total\n";
        assert!(jest(text, &mut found));
        assert_eq!(found.tests.map(|t| t.passed), Some(u64::MAX));
    }

    #[test]
    fn a_failure_the_tally_counts_but_the_reader_cannot_find_passes_through() {
        // Line by line: a Windows checkout may give the fixture CRLF endings.
        let lost: String = fixture("cargo-run-fail.txt")
            .lines()
            .filter(|l| *l != "test tests::parses_words ... FAILED" && *l != "    tests::parses_words")
            .map(|l| format!("{l}\n"))
            .collect();
        assert_eq!(lost.lines().count() + 2, fixture("cargo-run-fail.txt").lines().count(), "both lines were taken out");
        assert_eq!(summary("cargo test", &lost, Some(101), ROOT, LOG), None);
    }

    #[test]
    fn many_failures_show_twenty_and_count_the_rest() {
        let mut output = String::from("running 30 tests\n");
        for n in 0..30 {
            output.push_str(&format!("test storage::tests::keeps_case_number_{n} ... FAILED\n"));
        }
        output.push_str("\nfailures:\n\nfailures:\n");
        for n in 0..30 {
            output.push_str(&format!("    storage::tests::keeps_case_number_{n}\n"));
        }
        output.push_str("\ntest result: FAILED. 0 passed; 30 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s\n");
        let text = summary("cargo test", &output, Some(101), "", LOG).unwrap();
        assert!(text.contains("keeps_case_number_19 failed\n") && !text.contains("keeps_case_number_20 failed"), "{text}");
        assert!(text.contains("(10 more failures in the log)\n"), "{text}");
    }

    // ----- cargo -----

    #[test]
    fn cargo_a_passing_run_is_its_tally_and_the_log() {
        let text = short("cargo test", "cargo-run-pass.txt", 0).unwrap();
        assert_eq!(
            text,
            format!(
                "cargo test passed: 62 passed, 0 failed, 1 ignored in 0.0 s.\nFaber shortened this test output from 71 lines; all of it is in {LOG}."
            )
        );
    }

    #[test]
    fn cargo_a_failing_run_keeps_each_failure_with_its_place_and_message() {
        let text = short("cargo test", "cargo-run-fail.txt", 101).unwrap();
        assert_eq!(
            text,
            format!(
                "cargo test failed (exit 101): 60 passed, 2 failed, 1 ignored in 0.0 s.\n\
                 src\\lib.rs:66:31: test tests::adds_wrong: assertion `left == right` failed: two and two\n    \x20 left: 4\n     right: 5\n\
                 src\\lib.rs:2:49: test tests::parses_words: called `Result::unwrap()` on an `Err` value: ParseIntError {{ kind: InvalidDigit }}\n\
                 Faber shortened this test output from 83 lines; all of it is in {LOG}."
            )
        );
        assert!(!text.contains("noise from the test"));
    }

    #[test]
    fn cargo_a_build_that_failed_is_not_a_test_run() {
        assert_eq!(short("cargo test", "cargo-run-crash.txt", 101), None);
        let padded = format!("{}{}", fixture("cargo-run-crash.txt"), "   Compiling more v0.1.0\n".repeat(50));
        assert_eq!(summary("cargo test", &padded, Some(101), ROOT, LOG), None, "not short, still no test run");
        let crashed = format!(
            "{}error: test failed, to rerun pass `--lib`\n\nCaused by:\n  process didn't exit successfully: `deps\\demo.exe` (exit code: 0xc00000fd, STATUS_STACK_OVERFLOW)\n",
            fixture("cargo-run-fail.txt")
        );
        assert_eq!(summary("cargo test", &crashed, Some(101), ROOT, LOG), None, "a test program that crashed is shown whole");
        // A `harness = false` program that panicked exits 101 like failed tests, but prints no tally.
        let unharnessed = format!(
            "{}     Running tests\\smoke.rs (target\\debug\\deps\\smoke-1a2b3c.exe)\nthread 'main' panicked at tests\\smoke.rs:3:5:\nboom\n\
             note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace\nerror: test failed, to rerun pass `--test smoke`\n\n\
             Caused by:\n  process didn't exit successfully: `target\\debug\\deps\\smoke-1a2b3c.exe` (exit code: 101)\n\
             error: 2 targets failed:\n    `--lib`\n    `--test smoke`\n",
            fixture("cargo-run-fail.txt")
        );
        assert_eq!(summary("cargo test --no-fail-fast", &unharnessed, Some(101), ROOT, LOG), None);
    }

    #[test]
    fn cargo_interleaved_output_finds_the_failure_by_the_closing_list_and_its_panic_line() {
        let text = short("cargo test -- --nocapture --test-threads 4", "cargo-run-interleaved.txt", 101).unwrap();
        assert!(text.starts_with("cargo test failed (exit 101): 61 passed, 1 failed, 1 ignored in 0.0 s.\n"), "{text}");
        assert!(
            text.contains("src\\lib.rs:14:54: test tests::adds_9: assertion `left == right` failed\n      left: 10\n     right: 11\n"),
            "{text}"
        );
        assert!(!text.contains("stdout line from adds_7"));
    }

    // ----- vitest -----

    #[test]
    fn vitest_a_passing_run_is_its_tally_and_the_log() {
        let text = short("npm test", "vitest-pass.txt", 0).unwrap();
        assert_eq!(
            text,
            format!(
                "vitest passed: 62 passed, 0 failed, 1 skipped.\nFaber shortened this test output from 70 lines; all of it is in {LOG}."
            )
        );
    }

    #[test]
    fn vitest_a_failing_run_keeps_each_failure_with_its_place_and_message() {
        let text = short("npx vitest run --reporter=verbose", "vitest-fail.txt", 1).unwrap();
        assert_eq!(
            text,
            format!(
                "vitest failed (exit 1): 60 passed, 2 failed, 1 skipped.\n\
                 src/calc.test.ts:48:37: test calc > adds wrong: AssertionError: two and two: expected 4 to be 5 // Object.is equality\n    \
                 - Expected\n    + Received\n    - 5\n    + 4\n\
                 src/calc.test.ts:54:12: test parse > reads words: AssertionError: expected NaN to be 7 // Object.is equality\n    \
                 - Expected\n    + Received\n    - 7\n    + NaN\n\
                 Faber shortened this test output from 101 lines; all of it is in {LOG}."
            )
        );
    }

    #[test]
    fn vitest_a_config_that_failed_to_load_is_not_a_test_run() {
        assert!(fixture("vitest-crash.txt").lines().filter(|l| !l.trim().is_empty()).count() > SHORT_LINES);
        assert_eq!(short("npm test", "vitest-crash.txt", 1), None);
        assert!(!vitest(&fixture("vitest-crash.txt"), &mut Found::default()));
    }

    #[test]
    fn vitest_interleaved_console_output_is_left_in_the_log() {
        let text = short("npm test", "vitest-interleaved.txt", 1).unwrap();
        assert!(
            text.starts_with("vitest failed (exit 1): 61 passed, 1 failed, 1 skipped.\nsrc/calc.test.ts:54:12: test parse > reads words: "),
            "{text}"
        );
        assert!(!text.contains("computing") && !text.contains("warning: input"), "{text}");
    }

    #[test]
    fn vitest_an_error_no_test_owns_is_not_shortened() {
        let unhandled = "⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯\n\nVitest caught 1 unhandled error during the test run.\n\
                         This might cause false positive tests.\n\n⎯⎯⎯⎯ Unhandled Rejection ⎯⎯⎯⎯\nError: socket closed\n ❯ src/net.ts:3:9\n\n";
        for name in ["vitest-pass.txt", "vitest-fail.txt"] {
            let output = fixture(name);
            let at = output.find(" Test Files ").unwrap();
            let output = format!("{}{unhandled}{}", &output[..at], &output[at..]);
            assert_eq!(summary("npm test", &output, Some(1), ROOT, LOG), None, "{name}");
        }
    }

    // ----- jest -----

    #[test]
    fn jest_a_passing_run_is_its_tally_and_the_log() {
        let text = short("npm test", "jest-pass.txt", 0).unwrap();
        assert_eq!(
            text,
            format!("jest passed: 62 passed, 0 failed, 1 skipped.\nFaber shortened this test output from 75 lines; all of it is in {LOG}.")
        );
    }

    #[test]
    fn jest_a_failing_run_keeps_each_failure_with_its_place_and_message() {
        let text = short("npx jest --verbose", "jest-fail.txt", 1).unwrap();
        assert_eq!(
            text,
            format!(
                "jest failed (exit 1): 60 passed, 2 failed, 1 skipped.\n\
                 src/calc.test.js:48:23: test calc › adds wrong: expect(received).toBe(expected) // Object.is equality\n    \
                 Expected: 5\n    Received: 4\n\
                 src/calc.test.js:54:28: test parse › reads words: expect(received).toBe(expected) // Object.is equality\n    \
                 Expected: 7\n    Received: NaN\n\
                 Faber shortened this test output from 99 lines; all of it is in {LOG}."
            )
        );
    }

    #[test]
    fn jest_a_configuration_error_is_not_a_test_run() {
        assert_eq!(short("npm test", "jest-crash.txt", 1), None);
        assert!(!jest(&fixture("jest-crash.txt"), &mut Found::default()));
    }

    #[test]
    fn a_coverage_threshold_not_met_is_not_shortened() {
        let jest = format!("{}Jest: \"global\" coverage threshold for statements (80%) not met: 50%\n", fixture("jest-fail.txt"));
        assert_eq!(summary("npx jest --coverage", &jest, Some(1), ROOT, LOG), None);
        let vitest = format!("{}ERROR: Coverage for lines (50%) does not meet global threshold (80%)\n", fixture("vitest-fail.txt"));
        assert_eq!(summary("npx vitest run --coverage", &vitest, Some(1), ROOT, LOG), None);
    }

    #[test]
    fn jest_console_blocks_are_not_failures() {
        let text = short("npm test", "jest-interleaved.txt", 1).unwrap();
        assert!(
            text.starts_with("jest failed (exit 1): 61 passed, 1 failed, 1 skipped.\nsrc/calc.test.js:54:28: test parse › reads words: "),
            "{text}"
        );
        assert_eq!(text.matches("test ").count(), 2, "one failure, no console block: {text}");
    }

    // ----- pytest -----

    #[test]
    fn pytest_a_passing_run_is_its_tally_and_the_log() {
        let text = short("pytest -v", "pytest-pass.txt", 0).unwrap();
        assert_eq!(
            text,
            format!("pytest passed: 64 passed in 0.18s.\nFaber shortened this test output from 71 lines; all of it is in {LOG}.")
        );
    }

    #[test]
    fn pytest_a_failing_run_keeps_each_failure_with_its_place_and_message() {
        let text = short("python -m pytest -v", "pytest-fail.txt", 1).unwrap();
        assert_eq!(
            text,
            format!(
                "pytest failed (exit 1): 2 failed, 60 passed, 1 skipped in 0.24s.\n\
                 tests\\test_calc.py:71: test test_adds_wrong: AssertionError: two and two\n    assert 4 == 5\n    +  where 4 = add(2, 2)\n\
                 demo\\calc.py:6: test TestParse.test_words: ValueError: invalid literal for int() with base 10: 'seven'\n\
                 Faber shortened this test output from 97 lines; all of it is in {LOG}."
            )
        );
        assert!(!text.contains("noise from the test"));
    }

    #[test]
    fn pytest_a_test_that_failed_and_broke_its_teardown_keeps_each_traceback_apart() {
        let mut output =
            String::from("============================= test session starts =============================\ncollected 41 items\n\n");
        for n in 0..40 {
            output.push_str(&format!("tests/test_a.py::test_ok_{n} PASSED\n"));
        }
        output.push_str(
            "tests/test_a.py::test_x FAILED\ntests/test_a.py::test_x ERROR\n\n\
             =================================== ERRORS ====================================\n\
             _________________________ ERROR at teardown of test_x __________________________\n\n\
             \x20   def teardown_function():\n>       raise RuntimeError(\"cleanup broke\")\nE       RuntimeError: cleanup broke\n\n\
             tests\\test_a.py:5: RuntimeError\n\
             =================================== FAILURES ==================================\n\
             ___________________________________ test_x ____________________________________\n\n\
             \x20   def test_x():\n>       assert 1 == 2\nE       assert 1 == 2\n\n\
             tests\\test_a.py:9: AssertionError\n\
             =========================== short test summary info ===========================\n\
             FAILED tests/test_a.py::test_x - assert 1 == 2\n\
             ERROR tests/test_a.py::test_x - RuntimeError: cleanup broke\n\
             ==================== 1 failed, 40 passed, 1 error in 0.10s ====================\n",
        );
        let text = summary("pytest -v", &output, Some(1), ROOT, LOG).unwrap();
        assert!(text.contains("tests\\test_a.py:9: test test_x: assert 1 == 2\n"), "{text}");
        assert!(text.contains("tests\\test_a.py:5: error in tests/test_a.py::test_x: RuntimeError: cleanup broke\n"), "{text}");
    }

    #[test]
    fn pytest_a_collection_it_interrupted_is_not_shortened() {
        assert_eq!(short("pytest", "pytest-crash.txt", 2), None);
        let conftest = "ImportError while loading conftest 'C:\\work\\demo\\tests\\conftest.py'.\ntests\\conftest.py:3: in <module>\n    \
                        import requests\nE   ModuleNotFoundError: No module named 'requests'\n";
        assert!(!pytest(&conftest.repeat(12), &mut Found::default()), "no tally, no test run");
    }

    #[test]
    fn pytest_prints_between_the_dots_are_left_in_the_log() {
        let text = short("pytest -s", "pytest-interleaved.txt", 1).unwrap();
        assert_eq!(
            text,
            format!(
                "pytest failed (exit 1): 1 failed, 61 passed, 1 skipped in 0.27s.\n\
                 tests\\test_calc.py:71: test test_adds_wrong: AssertionError: two and two\n    assert 4 == 5\n    +  where 4 = add(2, 2)\n\
                 Faber shortened this test output from 49 lines; all of it is in {LOG}."
            )
        );
    }

    // ----- go -----

    #[test]
    fn go_a_passing_run_is_its_tally_and_the_log() {
        let text = short("go test -v ./...", "go-pass.txt", 0).unwrap();
        assert_eq!(
            text,
            format!(
                "go test passed: 54 passed, 0 failed; packages: 2 passed, 0 failed.\nFaber shortened this test output from 112 lines; all of it is in {LOG}."
            )
        );
    }

    #[test]
    fn go_a_failing_run_keeps_the_deepest_failures_with_what_they_logged() {
        let text = short("go test -v ./...", "go-fail-verbose.txt", 1).unwrap();
        assert_eq!(
            text,
            format!(
                "go test failed (exit 1): 51 passed, 2 failed; packages: 1 passed, 1 failed.\n\
                 calc_test.go:33: test TestAddWrong: checking two and two\n    Add(2, 2) = 4, want 5\n\
                 calc_test.go:34: test TestTable/case#01: Add(2, 3) = 5, want 6\n\
                 Faber shortened this test output from 116 lines; all of it is in {LOG}."
            )
        );
    }

    #[test]
    fn go_a_package_that_did_not_build_is_not_a_test_run() {
        let mut found = Found::default();
        assert!(go_test(&fixture("go-crash.txt"), &mut found) && found.crashed);
        let padded = format!("{}{}", "ok  \texample.com/demo/more\t0.1s\n".repeat(50), fixture("go-crash.txt"));
        assert_eq!(summary("go test ./...", &padded, Some(1), ROOT, LOG), None);
    }

    #[test]
    fn go_two_packages_failing_tests_of_the_same_name_keep_both() {
        let mut output = String::new();
        for n in 0..40 {
            output.push_str(&format!("=== RUN   TestOk{n}\n--- PASS: TestOk{n} (0.00s)\n"));
        }
        output.push_str(
            "=== RUN   TestAdd\n    calc_test.go:10: first package\n--- FAIL: TestAdd (0.00s)\nFAIL\nFAIL\texample.com/demo/a\t0.01s\n\
             === RUN   TestAdd\n    calc_test.go:12: second package\n--- FAIL: TestAdd (0.00s)\nFAIL\nFAIL\texample.com/demo/b\t0.01s\nFAIL\n",
        );
        let text = summary("go test -v ./...", &output, Some(1), ROOT, LOG).unwrap();
        assert!(text.starts_with("go test failed (exit 1): 40 passed, 2 failed; packages: 0 passed, 2 failed.\n"), "{text}");
        assert!(text.contains("calc_test.go:10: test TestAdd: first package\ncalc_test.go:12: test TestAdd: second package\n"), "{text}");
    }

    #[test]
    fn go_a_panic_ends_the_test_program_so_its_run_is_not_shortened() {
        let padded = format!("{}{}", "ok  \texample.com/demo/more\t0.1s\n".repeat(50), fixture("go-panic.txt"));
        assert_eq!(summary("go test ./...", &padded, Some(1), ROOT, LOG), None);
        // A panic in a goroutine of no test, after another test failed, is not that test's message either.
        let elsewhere = format!(
            "{}--- FAIL: TestAdd (0.00s)\n    calc_test.go:10: wrong\npanic: send on closed channel\n\ngoroutine 9 [running]:\n\
             example.com/demo/calc.worker()\n\tC:/work/demo/calc/worker.go:7 +0x1d\nFAIL\texample.com/demo/calc\t0.02s\n",
            "ok  \texample.com/demo/more\t0.1s\n".repeat(50)
        );
        assert_eq!(summary("go test ./...", &elsewhere, Some(2), ROOT, LOG), None);
        let report = read(&elsewhere, Some(2), ROOT);
        assert!(report.failures.iter().any(|f| f.message.contains("panic: send on closed channel")), "{report:?}");
        // A fatal runtime error in another package, and a package that failed with no test failing, end the same way.
        let fatal = format!(
            "{}fatal error: concurrent map writes\n\ngoroutine 7 [running]:\nexample.com/demo/store.Put(...)\n\tC:/work/demo/store/store.go:9\n\
             FAIL\texample.com/demo/store\t0.01s\nFAIL\n",
            fixture("go-fail-verbose.txt")
        );
        assert_eq!(summary("go test -v ./...", &fatal, Some(1), ROOT, LOG), None);
        let exited = format!("{}FAIL\texample.com/demo/store\t0.01s\nFAIL\n", fixture("go-fail-verbose.txt"));
        assert_eq!(summary("go test -v ./...", &exited, Some(1), ROOT, LOG), None);
    }

    #[test]
    fn go_parallel_tests_keep_what_each_logged() {
        let text = short("go test -v ./calc/", "go-interleaved.txt", 1).unwrap();
        assert!(text.starts_with("go test failed (exit 1): 35 passed, 1 failed; packages: 0 passed, 1 failed.\n"), "{text}");
        assert!(text.contains("par_test.go:15: test TestSlowA: SlowA still running\n    Add(1, 1) = 2, want 3\n"), "{text}");
        assert!(!text.contains("printed by") && !text.contains("SlowB done"), "{text}");
    }

    // ----- Faber's checks read the same runs -----

    #[test]
    fn faber_s_checks_read_each_runner_s_failures_instead_of_the_last_lines() {
        for (name, exit, places) in [
            ("pytest-fail.txt", 1, vec![r"tests\test_calc.py:71", r"demo\calc.py:6"]),
            ("vitest-fail.txt", 1, vec!["src/calc.test.ts:48:37", "src/calc.test.ts:54:12"]),
            ("jest-fail.txt", 1, vec!["src/calc.test.js:48:23", "src/calc.test.js:54:28"]),
            ("go-fail.txt", 1, vec!["calc_test.go:33", "calc_test.go:34"]),
            ("go-panic.txt", 1, vec!["calc/calc.go:5"]),
            ("cargo-run-interleaved.txt", 101, vec![r"src\lib.rs:14:54"]),
        ] {
            let report = read(&fixture(name), Some(exit), ROOT);
            assert!(!report.fallback && !report.summary.contains("not recognised"), "{name}: {report:?}");
            let found: Vec<&str> = report.failures.iter().filter_map(|f| f.place.as_deref()).collect();
            assert_eq!(found, places, "{name}");
        }
        let panic = read(&fixture("go-panic.txt"), Some(1), ROOT);
        assert_eq!(panic.failures[0].message, "test TestDivZero: panic: runtime error: integer divide by zero [recovered, repanicked]");
        assert_eq!(read(&fixture("pytest-pass.txt"), Some(0), ROOT).summary, "passed: 64 passed in 0.18s");
        let collection = read(&fixture("pytest-crash.txt"), Some(2), ROOT);
        assert_eq!(collection.failures[0].place.as_deref(), Some(r"tests\test_text.py:2"));
        assert!(collection.failures[0].message.starts_with("error in tests/test_text.py: ImportError: cannot import name 'upper'"));
    }
}
