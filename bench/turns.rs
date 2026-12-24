//! What each message of a request cost on each side, and which part of Faber spent it. A request may go on with more
//! messages (`then:` in its file), as a person's project does, so a session that is thrown away between two messages
//! shows here. Also the ledger's arithmetic, strict or with side calls whose price never came (`--partial-cost`).
//! Pure, like the rest of `pure.rs`; the runner appends the tables to `tables.md`.

use super::{Row, Side, SideResult, Usage, ledger_cost};
use serde::Serialize;
use std::collections::BTreeMap;

/// The ledger's name for the person's own turn; every other part is a call Faber added (`usage::UsagePart`).
const MAIN: &str = "main";

/// What one part of Faber spent.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Part {
    pub calls: u64,
    pub usd: f64,
    /// Calls that ended without a price: dropped before their answer, or a CLI that reported none.
    pub unmetered: u64,
}

/// What Faber's private ledger holds at one moment.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mark {
    pub usd: f64,
    pub unmetered: u64,
    pub parts: BTreeMap<String, Part>,
}

/// Dollars, and the calls missing from them: with any, the dollars are a floor.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cost {
    pub usd: f64,
    pub unmetered: u64,
}

impl Mark {
    /// What was spent since `before`; none when it cannot be known. `partial` accepts Faber's own side calls without a price
    /// and counts them. The person's turn without one stays unknown either way: it is most of the money.
    pub fn since(&self, before: &Mark, partial: bool) -> Option<Cost> {
        if let Some(usd) = ledger_cost((before.usd, before.unmetered), (self.usd, self.unmetered)) {
            return Some(Cost { usd, unmetered: 0 });
        }
        let main = |mark: &Mark| mark.parts.get(MAIN).map_or(0, |part| part.unmetered);
        let missing = self.unmetered.checked_sub(before.unmetered).filter(|_| partial && main(self) == main(before))?;
        ledger_cost((before.usd, 0), (self.usd, 0)).map(|usd| Cost { usd, unmetered: missing })
    }

    /// The parts that ran since `before`.
    pub fn parts_since(&self, before: &Mark) -> BTreeMap<String, Part> {
        let old = |name: &String| before.parts.get(name).cloned().unwrap_or_default();
        self.parts
            .iter()
            .map(|(name, now)| {
                let was = old(name);
                let part = Part {
                    calls: now.calls.saturating_sub(was.calls),
                    usd: (now.usd - was.usd).max(0.0),
                    unmetered: now.unmetered.saturating_sub(was.unmetered),
                };
                (name.clone(), part)
            })
            .filter(|(_, part)| part.calls > 0 || part.usd > 0.0)
            .collect()
    }
}

/// What a message found of the CLI session that held the conversation so far.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Session {
    /// The first message: there was none.
    #[default]
    New,
    /// The same process was still open.
    Open,
    /// A new process picked the same session up, so the CLI's history and its cache stand.
    Resumed,
    /// Another session took over: the conversation so far is read again as new text.
    Replaced,
}

impl Session {
    /// `before` and `after` are the conversation's CLI session ids around the message; `resumes` are the ids the CLIs
    /// started for it were told to resume.
    pub fn of(before: Option<&str>, after: Option<&str>, resumes: &[String]) -> Session {
        match before {
            None => Session::New,
            Some(id) if after != Some(id) => Session::Replaced,
            Some(id) if resumes.iter().any(|resumed| resumed == id) => Session::Resumed,
            Some(_) => Session::Open,
        }
    }

    fn word(self) -> &'static str {
        match self {
            Session::New => "new",
            Session::Open => "still open",
            Session::Resumed => "resumed",
            Session::Replaced => "REPLACED",
        }
    }
}

/// The session a CLI start is told to resume, from its arguments (Claude Code's `--resume <id>`).
pub fn resumed_id(args: &[String]) -> Option<String> {
    args.iter().position(|arg| arg == "--resume").and_then(|at| args.get(at + 1)).cloned()
}

/// One message of the person and what answered it.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Turn {
    /// `model@effort`, more than one when the answer needed it.
    pub model: String,
    /// Why Auto ran it (Faber only), an i18n key.
    pub reason: Option<String>,
    pub session: Session,
    pub usage: Usage,
    pub secs: f64,
    /// Everything the message made the side spend; `unmetered_calls` of Faber's side calls are missing from it.
    pub cost_usd: Option<f64>,
    pub unmetered_calls: u64,
    /// Faber's note under the reply, when it sent the conversation again as text.
    pub note: Option<String>,
}

/// Dollars as the report prints them: a floor says so.
pub fn usd_word(usd: Option<f64>, unmetered: u64) -> String {
    match usd {
        None => "unknown".into(),
        Some(usd) if unmetered > 0 => format!("at least {usd:.3}"),
        Some(usd) => format!("{usd:.3}"),
    }
}

/// The sections `tables.md` adds after the main table: every message, then the calls Faber made.
pub fn render(rows: &[Row]) -> String {
    let mut out = String::from(
        "\n## Per message\n\nEvery message of every request, side by side. A replaced session reads the whole conversation again as new text.\n\n\
         | Request | Message | Side | Model | Auto's reason | CLI session | First-time tokens | Cache reads | s | US$ |\n\
         | :--- | ---: | :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: |\n",
    );
    let sides = |row: &Row| [row.faber.clone(), row.plain.clone()].into_iter().flatten().collect::<Vec<SideResult>>();
    for row in rows {
        for side in sides(row) {
            for (index, turn) in side.turns.iter().enumerate() {
                out.push_str(&format!(
                    "| {} | {} | {} | {} | {} | {} | {} | {} | {:.0} | {} |\n",
                    row.request,
                    index + 1,
                    if side.side == Side::Faber { "Faber" } else { "plain" },
                    turn.model,
                    turn.reason.as_deref().unwrap_or("-"),
                    turn.session.word(),
                    turn.usage.fresh(),
                    turn.usage.cache_read,
                    turn.secs,
                    usd_word(turn.cost_usd, turn.unmetered_calls),
                ));
            }
        }
    }
    let spent: Vec<_> = rows.iter().filter_map(|row| row.faber.as_ref().map(|faber| (&row.request, &faber.parts))).collect();
    if spent.iter().all(|(_, parts)| parts.is_empty()) {
        return out;
    }
    out.push_str(
        "\n## Where Faber's dollars went\n\nBy the part of Faber that made the call; `main` is the person's own message. A call without a \
         price was dropped before its answer: its dollars are missing here.\n\n\
         | Request | Part | Calls | Without a price | US$ |\n| :--- | :--- | ---: | ---: | ---: |\n",
    );
    for (request, parts) in spent {
        for (name, part) in parts {
            out.push_str(&format!("| {request} | {name} | {} | {} | {:.4} |\n", part.calls, part.unmetered, part.usd));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use super::*;

    fn mark(parts: &[(&str, u64, f64, u64)]) -> Mark {
        let parts: BTreeMap<_, _> = parts
            .iter()
            .map(|(name, calls, usd, unmetered)| (name.to_string(), Part { calls: *calls, usd: *usd, unmetered: *unmetered }))
            .collect();
        Mark { usd: parts.values().map(|p| p.usd).sum(), unmetered: parts.values().map(|p| p.unmetered).sum(), parts }
    }

    #[test]
    fn a_side_call_without_a_price_is_a_floor_only_when_the_run_asked_for_it() {
        let before = mark(&[("main", 1, 0.5, 0)]);
        let after = mark(&[("main", 2, 0.75, 0), ("router", 1, 0.0, 1), ("title", 1, 0.25, 0)]);
        assert_eq!(after.since(&before, false), None, "the default stays as strict as it was");
        assert_eq!(after.since(&before, true), Some(Cost { usd: 0.5, unmetered: 1 }));
        // With every price known the flag changes nothing.
        let known = mark(&[("main", 2, 0.75, 0)]);
        assert_eq!(known.since(&before, true), Some(Cost { usd: 0.25, unmetered: 0 }));
        assert_eq!(known.since(&before, false), known.since(&before, true));
    }

    #[test]
    fn the_person_s_own_turn_without_a_price_stays_unknown() {
        let before = mark(&[("main", 1, 0.5, 0)]);
        let after = mark(&[("main", 2, 0.5, 1), ("router", 1, 0.0, 1)]);
        assert_eq!(after.since(&before, true), None);
        // A ledger that went backwards is not a cost, whatever the flag.
        assert_eq!(mark(&[("main", 1, 0.25, 0), ("router", 1, 0.0, 1)]).since(&before, true), None);
    }

    #[test]
    fn the_parts_of_a_message_leave_out_what_was_spent_before_it() {
        let before = mark(&[("main", 1, 0.5, 0), ("router", 1, 0.25, 0)]);
        let after = mark(&[("main", 2, 0.75, 0), ("router", 1, 0.25, 0), ("title", 1, 0.0, 1)]);
        let parts = after.parts_since(&before);
        assert_eq!(parts.keys().collect::<Vec<_>>(), ["main", "title"], "the router did not run again");
        assert_eq!(parts["main"], Part { calls: 1, usd: 0.25, unmetered: 0 });
        assert_eq!(parts["title"], Part { calls: 1, usd: 0.0, unmetered: 1 });
    }

    #[test]
    fn a_message_says_what_became_of_the_cli_session() {
        let resumes = ["one".to_string()];
        assert_eq!(Session::of(None, Some("one"), &[]), Session::New);
        assert_eq!(Session::of(Some("one"), Some("one"), &resumes), Session::Resumed);
        assert_eq!(Session::of(Some("one"), Some("one"), &[]), Session::Open);
        assert_eq!(Session::of(Some("one"), Some("two"), &[]), Session::Replaced);
        // It was told to resume, and the CLI answered from another session all the same.
        assert_eq!(Session::of(Some("one"), Some("two"), &resumes), Session::Replaced);
        assert_eq!(Session::of(Some("one"), None, &[]), Session::Replaced);
        let args = |list: &[&str]| list.iter().map(|a| a.to_string()).collect::<Vec<_>>();
        assert_eq!(resumed_id(&args(&["-p", "--resume", "one", "--model", "m"])).as_deref(), Some("one"));
        assert_eq!(resumed_id(&args(&["-p", "--model", "m"])), None);
        assert_eq!(resumed_id(&args(&["-p", "--resume"])), None);
    }

    fn side(which: Side, turns: Vec<Turn>, parts: BTreeMap<String, Part>) -> SideResult {
        let mut side = SideResult::blank(which);
        (side.ok, side.turns, side.parts) = (true, turns, parts);
        side.cost_usd = side.turns.iter().map(|t| t.cost_usd).sum();
        side.unmetered_calls = side.turns.iter().map(|t| t.unmetered_calls).sum();
        for turn in &side.turns {
            side.usage.add(&turn.usage);
        }
        side
    }

    #[test]
    fn the_report_shows_each_message_and_calls_a_floor_a_floor() {
        let turn = |model: &str, session, fresh, cache_read, cost_usd, unmetered_calls| Turn {
            model: model.into(),
            session,
            usage: Usage { input: fresh, cache_read, ..Usage::default() },
            secs: 30.0,
            cost_usd,
            unmetered_calls,
            ..Turn::default()
        };
        let mut first = turn("claude-opus-5-6@medium", Session::New, 40_000, 100, Some(0.25), 1);
        first.reason = Some("reason.autoImmediate".into());
        let faber = side(
            Side::Faber,
            vec![first, turn("claude-opus-5-6@medium", Session::Replaced, 60_000, 200, Some(0.5), 0)],
            mark(&[("main", 2, 0.75, 0), ("router", 1, 0.0, 1)]).parts,
        );
        let plain = side(Side::Plain, vec![turn("claude-sonnet-5-6", Session::New, 9_000, 300, Some(0.25), 0)], BTreeMap::new());
        let row = Row { faber: Some(faber), plain: Some(plain), ..Row::blank("expense-tracker", Kind::Project) };
        let text = render(std::slice::from_ref(&row));
        for line in [
            "| expense-tracker | 1 | Faber | claude-opus-5-6@medium | reason.autoImmediate | new | 40000 | 100 | 30 | at least 0.250 |",
            "| expense-tracker | 2 | Faber | claude-opus-5-6@medium | - | REPLACED | 60000 | 200 | 30 | 0.500 |",
            "| expense-tracker | 1 | plain | claude-sonnet-5-6 | - | new | 9000 | 300 | 30 | 0.250 |",
            "| expense-tracker | router | 1 | 1 | 0.0000 |",
        ] {
            assert!(text.contains(line), "{line}\nnot in\n{text}");
        }
        // The run's own totals keep the floor visible, and the comparison is one too.
        let cap = Cap { max_usd: 8.0, max_fresh_tokens: 1_000_000 };
        let mut spent = Spend::default();
        for side in [row.faber.as_ref().unwrap(), row.plain.as_ref().unwrap()] {
            spent.add_side(side);
        }
        assert_eq!((spent.usd, spent.unknown_cost, spent.unmetered_calls), (1.0, false, 1));
        assert!(cap.reached(&spent).is_none(), "a side call without a price leaves the run going");
        let tables = render_tables(std::slice::from_ref(&row), &spent, &cap);
        assert!(tables.contains("| API-equivalent US$ | at least 0.750 | 0.250 |"), "{tables}");
        assert!(tables.contains("| Faber cost as a share of plain | at least 300% | 100% |"), "{tables}");
        assert!(tables.contains("| at least 0.750 (1 call without a price) | 0.250 |"), "{tables}");
        assert!(tables.contains("at least US$1.000 for the sides"), "{tables}");
        assert!(solved::render(std::slice::from_ref(&row)).contains("| at least 0.750 |"));
        // The caps still hold on what is known, and on the tokens.
        assert!(Cap { max_usd: 1.0, ..cap }.reached(&spent).unwrap().contains("US$1.00 spent"));
        assert!(Cap { max_fresh_tokens: 109_000, ..cap }.reached(&spent).unwrap().contains("first-time tokens"));
        // The person's own turn without a price closes the run, flag or no flag.
        let mut lost = row.faber.unwrap();
        lost.cost_usd = None;
        spent.add_side(&lost);
        assert!(cap.reached(&spent).unwrap().contains("cost unknown"));
    }
}
