//! Bounded continuations after a busy service or a lost connection cut a turn, on the same native session and reply.
use super::*;
use crate::failure::{Failure, overload_retry_delay};

const CONTINUATION: &str = "Continue from where you stopped after the service error. Do not repeat completed work.";

impl Live {
    fn pick(&self) -> Pick {
        Pick { vendor: self.vendor, model: self.model.clone(), effort: self.effort.clone(), reason: "reason.chosen".into(), pace: None }
    }
}

impl Core {
    /// Takes a turn that ended for `why` up again after a rest, when that can help; false when the turn has ended for good.
    pub(super) fn retry_overload(&mut self, conv: &str, why: Option<&str>) -> bool {
        let Some(kind) = [Failure::Overloaded, Failure::Connection].into_iter().find(|kind| Some(kind.key()) == why) else { return false };
        // A process about to be replaced takes no new turn, and a model on this PC that went away does not come back by waiting.
        let Some(l) = self.live.get(conv).filter(|l| !l.retiring && l.vendor != Vendor::Local) else { return false };
        // Claude Code runs a line it was handed and had not read as its next turn: that turn goes on instead of this one.
        if l.vendor == Vendor::Claude && !l.steering.is_empty() {
            return false;
        }
        // An account that may not go on by itself (billed per use, or its plan used up) ends now, with the reason it was cut.
        if self.gate_turn_approved(&l.pick(), false, l.approved).is_err() {
            return false;
        }
        let Some(l) = self.live.get_mut(conv) else { return false };
        let Some(delay) = overload_retry_delay(kind, l.overload_retries) else { return false };
        let Some(reply) = l.turn.clone() else { return false };
        l.overload_retries += 1;
        let count = l.overload_retries;
        let sid = l.sid;
        let (cancel, cancelled) = tokio::sync::oneshot::channel();
        l.overload_wait = Some(cancel);
        l.settled = false;
        if let Some(m) = self.turn(conv) {
            m.overload_retry = Some(count);
            m.status = Some(Status::Streaming);
            m.error = None;
            m.nudge = None;
            m.self_check = false;
            m.look = None;
        }
        self.save(conv);
        self.push(conv, Some(&reply), true);
        let (me, conv) = (self.me.clone(), conv.to_owned());
        self.opts.runtime.spawn(async move {
            tokio::select! {
                () = tokio::time::sleep(delay) => {}
                _ = cancelled => return,
            }
            let Some(core) = me.upgrade() else { return };
            let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
            if core.closing || core.convs.get(&conv).is_none_or(|c| c.stopped) {
                return;
            }
            let Some(l) = core.live.get(&conv).filter(|l| l.sid == sid && l.turn.as_deref() == Some(&reply) && l.overload_wait.is_some())
            else {
                return;
            };
            // Marked for replacement while it waited (a setting changed): it takes no new turn, so the reply ends saying why.
            if l.retiring {
                if let Some(m) = core.turn(&conv) {
                    m.status = Some(Status::Stopped);
                    m.error = Some(kind.key().into());
                }
                core.finish(&conv, Some(reply));
                return;
            }
            let pick = l.pick();
            let approved = l.approved;
            if let Err(error) = core.gate_turn_approved(&pick, false, approved).and_then(|()| core.begin_unbounded(pick.vendor)) {
                if let Some(m) = core.turn(&conv) {
                    m.status = Some(Status::Error);
                    m.error = Some(error);
                }
                core.finish(&conv, Some(reply));
                return;
            }
            let words = core.language_kept(&conv, CONTINUATION.into());
            let started = core.secs();
            if let Some(l) = core.live.get_mut(&conv) {
                l.overload_wait = None;
                l.started = started;
                l.settled = false;
                l.break_pending = true;
                l.session.send(UserTurn::text(words));
            }
            core.listen(&conv);
        });
        true
    }
}
