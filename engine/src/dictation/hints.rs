//! The words the recogniser is told about (Whisper `hotwords`): short, clean and the most relevant first. The screen builds the
//! list from what Faber already knows (the open project's file names, the draft, the person's own words); this is the
//! boundary that keeps whatever arrives from being long, multi-line or a way to steer the model.

/// Most characters of the whole list; a longer one makes the model lean on it.
pub const LIMIT: usize = 400;
/// Most characters of one entry.
const ENTRY: usize = 48;

/// The list as one line of comma separated entries: control characters and runs of blanks collapse, entries with no letter or
/// digit and repeats (any case) are dropped, and the list stops before it would pass [`LIMIT`].
pub fn hotwords(list: &[String]) -> String {
    let mut kept: Vec<String> = Vec::new();
    let mut length = 0;
    for raw in list {
        let spaced: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
        let entry: String = spaced.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(ENTRY).collect();
        let entry = entry.trim_matches(|c: char| c == ',' || c.is_whitespace()).replace(',', " ");
        if !entry.chars().any(char::is_alphanumeric) || kept.iter().any(|k| k.eq_ignore_ascii_case(&entry)) {
            continue;
        }
        let added = entry.chars().count() + if kept.is_empty() { 0 } else { 2 };
        if length + added > LIMIT {
            break;
        }
        length += added;
        kept.push(entry);
    }
    kept.join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(list: &[&str]) -> String {
        hotwords(&list.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn entries_are_one_clean_line_without_repeats_or_noise() {
        assert_eq!(
            words(&["Sidebar.tsx", "  ui /  Composer.tsx\n", "sidebar.TSX", "---", "", "a,b"]),
            "Sidebar.tsx, ui / Composer.tsx, a b"
        );
        assert_eq!(words(&["line\u{0}one\r\ntwo"]), "line one two");
    }

    #[test]
    fn the_list_is_cut_before_it_passes_its_limit_and_keeps_the_first_entries() {
        let many: Vec<String> = (0..200).map(|n| format!("file{n:03}.ts")).collect();
        let line = hotwords(&many);
        assert!(line.chars().count() <= LIMIT, "{}", line.len());
        assert!(line.starts_with("file000.ts, file001.ts"));
        assert!(!line.ends_with(','));
        assert_eq!(hotwords(&["x".repeat(500)]).chars().count(), ENTRY);
    }
}
