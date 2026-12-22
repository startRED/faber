//! Deep research is a normal Plan turn followed by the plan card's ordinary approved turn.
use super::*;
use crate::persona::Research;

/// A conversation's level and grants before research moved it to Plan.
pub(super) type Undo = (Option<crate::model::Access>, Option<Vec<String>>, BTreeMap<String, String>);

pub(super) fn question(text: &str) -> Option<&str> {
    text.strip_prefix("/research").filter(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace)).map(str::trim_start)
}

/// Existing messages identify the phase after restart too; edits stay in Plan, a later ordinary question ends research.
pub(super) fn phase(messages: &[crate::messages::Shared], permissions: Permissions) -> Option<Research> {
    let start = messages.iter().rposition(|m| m.role == Role::User && m.wake.is_none() && question(&m.text).is_some())?;
    let last = messages.iter().rposition(|m| m.role == Role::User)?;
    let approved = messages[start..].iter().position(|m| m.wake.as_ref().is_some_and(|w| w.why == "wake.approvedPlan"));
    if let Some(approved) = approved {
        (last == start + approved).then_some(Research::Report)
    } else {
        (permissions == Permissions::Plan).then_some(Research::Plan)
    }
}

impl Core {
    pub(super) fn validate_research(&self, text: &str) -> Result<(), String> {
        let Some(question) = question(text) else { return Ok(()) };
        if question.trim().is_empty() {
            return Err("error.research.question".into());
        }
        let settings = self.store.settings();
        if settings.tuning().web == crate::model::WebSearch::Off {
            return Err("error.research.searchOff".into());
        }
        Ok(())
    }

    /// Research plans in this conversation only (board F08), and the level goes in the same write as the message that asks
    /// for it: Plan is the strictest level, so the conversation's grants go too. What to put back if that write fails.
    pub(super) fn plan_research(&mut self, conv: &str, text: &str) -> Option<Undo> {
        let was = self.access(conv);
        if question(text).is_none() || was == Permissions::Plan {
            return None;
        }
        let c = self.convs.get_mut(conv)?;
        let undo = (c.access.clone(), c.allow_always.take(), std::mem::take(&mut c.allow_always_epochs));
        c.access = Some(crate::model::Access {
            level: Permissions::Plan,
            epoch: Some(crate::model::new_epoch()),
            revision: Some(crate::model::new_epoch()),
            before_plan: Some(was),
            was_default: c.access.is_none(),
        });
        Some(undo)
    }

    pub(super) fn undo_research(&mut self, conv: &str, undo: Option<Undo>) {
        if let (Some(undo), Some(c)) = (undo, self.convs.get_mut(conv)) {
            (c.access, c.allow_always, c.allow_always_epochs) = undo;
        }
    }

    /// After the write: helpers started under the looser level stop, and an idle process is replaced.
    pub(super) fn prepare_research(&mut self, conv: &str, text: &str, planned: bool) -> Result<(), String> {
        self.validate_research(text)?;
        if planned {
            self.stop_helpers_for_access(self.store.settings().tuning().web);
            if let Some(l) = self.live.get_mut(conv) {
                l.retiring = true;
            }
            (self.emit)(AppEvent::Access { conversation_id: conv.into(), level: Permissions::Plan, own: true, always: self.always(conv) });
        }
        Ok(())
    }
}
