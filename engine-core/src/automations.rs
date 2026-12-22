//! What Faber does by itself in a conversation, each with a switch of its own in Settings.
//!
//! The person's list holds only what they turned off (`Settings::automations_off`), so everything new starts on and an
//! older Faber that reads a newer list ignores the names it does not know.
use crate::model::Settings;

/// One thing Faber does without being asked. The name is what is saved and what the screen's texts are filed under.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Automation {
    /// Runs the project's checks when the agent says it is done and has not run them.
    Checks,
    /// Asks once for a conclusion a project turn ended without, or for proof a conclusion lacks.
    Conclude,
    /// Sends the agent on when it says part of the request is left.
    CarryOn,
    /// Asks a small model whether the first request of a project conversation needs a question first.
    AskFirst,
    /// Reads the message being typed so the model is chosen before it is sent.
    ReadDraft,
    /// Names the conversation after its first answer.
    Title,
    /// Learns a rule from work that ended with passing checks.
    Lessons,
    /// Asks the agent to shorten the project's notes when they grow past their limit.
    FoldNotes,
    /// Offers a self-check, another look or a stronger model under a reply.
    Offers,
    /// Stops a reply that shows nothing for a long time. Off, the screen still says how long it has been quiet.
    Watch,
    /// Archives finished conversations.
    Archive,
}

impl Automation {
    pub const ALL: [Self; 11] = [
        Self::Checks,
        Self::Conclude,
        Self::CarryOn,
        Self::AskFirst,
        Self::ReadDraft,
        Self::Title,
        Self::Lessons,
        Self::FoldNotes,
        Self::Offers,
        Self::Watch,
        Self::Archive,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Self::Checks => "checks",
            Self::Conclude => "conclude",
            Self::CarryOn => "carryOn",
            Self::AskFirst => "askFirst",
            Self::ReadDraft => "readDraft",
            Self::Title => "title",
            Self::Lessons => "lessons",
            Self::FoldNotes => "foldNotes",
            Self::Offers => "offers",
            Self::Watch => "watch",
            Self::Archive => "archive",
        }
    }
}

/// The names Faber knows, each once, in its own order: the only ones kept.
pub fn clean(names: &[String]) -> Vec<String> {
    Automation::ALL.iter().map(|a| a.name()).filter(|name| names.iter().any(|n| n == name)).map(str::to_string).collect()
}

impl Settings {
    /// Whether Faber may still do this by itself.
    pub fn automatic(&self, automation: Automation) -> bool {
        !self.automations_off.iter().flatten().any(|name| name == automation.name())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_is_on_until_turned_off_and_unknown_names_are_dropped() {
        let mut settings = Settings::default();
        assert!(Automation::ALL.iter().all(|a| settings.automatic(*a)));
        settings.automations_off = Some(clean(&["title".into(), "newer".into(), "checks".into(), "title".into()]));
        assert_eq!(settings.automations_off.as_deref(), Some(["checks".to_string(), "title".into()].as_slice()));
        assert!(!settings.automatic(Automation::Title) && !settings.automatic(Automation::Checks) && settings.automatic(Automation::Watch));
        let names: std::collections::BTreeSet<_> = Automation::ALL.iter().map(|a| a.name()).collect();
        assert_eq!(names.len(), Automation::ALL.len());
    }
}
