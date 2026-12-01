//! A bounded sample of names from the Node test runner. The names describe the tests, not what their assertions prove.

pub(super) fn passing_tests(text: &str) -> Option<String> {
    if text.contains(" bytes left out here; the log has them)") {
        return None;
    }
    let footer = |line: &str| line.starts_with("ℹ tests ") || line.starts_with("# tests ");
    let mut lines = text.lines().skip_while(|line| !footer(line));
    let first = lines.next()?;
    let prefix = if first.starts_with('ℹ') {
        "ℹ "
    } else if text.lines().any(|line| matches!(line, "TAP version 13" | "TAP version 14")) {
        "# "
    } else {
        return None;
    };
    let count = |line: &str, key: &str| line.strip_prefix(prefix)?.strip_prefix(key)?.parse::<usize>().ok();
    let total = count(first, "tests ")?;
    let suites = count(lines.next()?, "suites ")?;
    let passed = count(lines.next()?, "pass ")?;
    if count(lines.next()?, "fail ")? != 0 || passed > total || lines.any(footer) {
        return None;
    }
    let mut summary = format!("{passed} of {total} tests passed");
    if suites > 0 {
        // Both Node reporters print passing suite names alongside case names.
        return Some(summary);
    }
    let cases = text.lines().take_while(|line| !footer(line)).filter_map(|line| {
        let name = if prefix == "ℹ " {
            let (name, time) = line.trim_start().strip_prefix("✔ ")?.rsplit_once(" (")?;
            time.strip_suffix("ms)")?.parse::<f64>().ok()?;
            name
        } else {
            let (number, name) = line.trim_start().strip_prefix("ok ")?.split_once(" - ")?;
            number.parse::<usize>().ok()?;
            if name.contains(" #") {
                return None;
            }
            name
        };
        if name.is_empty() || name.chars().any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')) {
            return None;
        }
        Some(name)
    });
    let mut names = Vec::new();
    let mut seen = 0;
    for name in cases {
        seen += 1;
        if seen <= 5 {
            let short: String = name.chars().take(90).collect();
            names.push(serde_json::Value::String(if short.len() < name.len() { format!("{short}…") } else { short }).to_string());
        }
    }
    // Console output can resemble a reporter line. Only attribute names when the complete count agrees.
    if seen == passed && !names.is_empty() {
        summary.push_str("; reported names (sample): ");
        summary.push_str(&names.join(", "));
    }
    Some(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tap_omits_skipped_cases_and_limits_the_sample() {
        let text = "TAP version 13\nok 1 - skipped # SKIP\nok 2 - café\nok 3 - done\nok 4 - item\nok 5 - example\nok 6 - sample\nok 7 - last\n# tests 7\n# suites 0\n# pass 6\n# fail 0\n";
        let got = passing_tests(text).unwrap();
        assert!(got.contains("6 of 7") && got.contains("café") && got.contains("sample"));
        assert!(!got.contains("skipped") && !got.contains("last"));
    }
    #[test]
    fn incomplete_or_mixed_tallies_do_not_claim_coverage() {
        for text in
            ["✔ ready (1ms)", "# tests 2\n# pass 3\n# fail 0", "# tests 2\n# pass 1\n# fail 1", "# tests 3\n# tests 3\n# pass 3\n# fail 0"]
        {
            assert!(passing_tests(text).is_none());
        }
        assert_eq!(passing_tests("ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0").as_deref(), Some("0 of 0 tests passed"));
    }

    #[test]
    fn nested_suites_only_contribute_the_reported_count() {
        for (header, prefix) in [("▶ group\n  ✔ first (1ms)\n✔ group (2ms)", "ℹ"), ("TAP version 13\n    ok 1 - first\nok 1 - group", "#")]
        {
            let text = format!("{header}\n{prefix} tests 1\n{prefix} suites 1\n{prefix} pass 1\n{prefix} fail 0");
            assert_eq!(passing_tests(&text).as_deref(), Some("1 of 1 tests passed"));
        }
    }

    #[test]
    fn console_lines_that_resemble_checks_do_not_replace_real_names() {
        let text = "✔ started worker (1ms)\n✔ opens a document (2ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0";
        assert_eq!(passing_tests(text).as_deref(), Some("1 of 1 tests passed"));
    }

    #[test]
    fn truncated_mixed_or_unidentified_output_does_not_supply_test_names() {
        let footer = "# tests 1\n# suites 0\n# pass 1\n# fail 0";
        for text in [
            format!("ok 1 - first\n{footer}"),
            format!("TAP version 13\nok 1 - first\n... (42 bytes left out here; the log has them)\n{footer}"),
            format!("TAP version 13\nok 1 - first\n{footer}\n{footer}"),
        ] {
            assert!(passing_tests(&text).is_none());
        }
    }
}
