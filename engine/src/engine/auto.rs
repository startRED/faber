//! Auto: routes a conversation's messages (see `route`), guessing while the user types so the answer can start the
//! moment it is sent. Once a message needed more than an easy model, the conversation stays with it.

use super::*;
use crate::auto_learned::{self, Signal};
use crate::budget::{Purpose, Shape, Snap, Why, family_of, gate};
use crate::route::{
    Asked, Factor, ONE_READ_INSTRUCTIONS, ONE_READ_NO_CLARIFY_INSTRUCTIONS, OneRead, PROFILES, Profile, ROUTER, Reading, Routed, TurnRole,
    candidates, choose_effort, choose_paced_scoped, lifted, limit_note, one_read, question, read_cost,
};
use crate::router::pinned;
use crate::usage::UsagePart;
use tokio::sync::oneshot;

/// How long a sent message may wait for the router to read it, the first of a conversation too: past it the answer starts
/// on Faber's own reading of the request (`Core::unjudged`) or the model the conversation has, and a late verdict counts
/// for the conversation's next message (`Core::by_role`).
pub(super) const ROUTE_BUDGET: Duration = Duration::from_secs(1);
/// Draft work includes CLI startup and inference (recorded medians exceed the send budget).
const ASK_LIMIT: Duration = Duration::from_secs(30);

/// How many times the draft of one message is routed while the person types it.
const DRAFT_ROUTES: u8 = 2;

type RouteAnswer = Option<(Option<OneRead>, crate::act::Actor)>;

/// A route that is known already, in the shape `route_for` answers.
pub(super) fn ready(verdict: Asked) -> oneshot::Receiver<RouteAnswer> {
    let (tx, rx) = oneshot::channel();
    let _ = tx.send(Some((Some(OneRead::from_asked(verdict)), crate::act::Actor::Faber)));
    rx
}

/// Whether a sent message waits for the classifier (the caller bounds it, `ROUTE_BUDGET`) instead of starting at once. A
/// route finished while typing is always used. A conversation's first message always waits, in Chat as in a project:
/// pasted text, a fast sender and a brief nobody typed have no draft route, and on 2026-11-11 a pasted request for the
/// strongest model started on the everyday one because nobody read it. A later message keeps its model and never waits.
fn waits(finished: bool, later: bool) -> bool {
    finished || !later
}

/// Only the verdict ready at Send belongs to this queued message; later drafts must not replace it.
pub(super) struct QueuedRoute {
    conversation: String,
    only: Option<Vendor>,
    answer: RouteAnswer,
}

/// A route for a request, ready or on its way.
pub(super) struct Guess {
    request: String,
    /// What the small model said about the request (kind, level, confidence). The table runs when the message is sent, on the
    /// quota of that moment, so only this is kept.
    result: Option<RouteAnswer>,
    actor: crate::act::Actor,
    waiters: Vec<oneshot::Sender<RouteAnswer>>,
    /// The new conversation whose answering CLI starts as soon as the route is known.
    warm: Option<String>,
    /// A conversation under way is routed inside its own subscription, where the CLI keeps the history.
    only: Option<Vendor>,
    /// Stops the router's session when nobody waits for its answer any more.
    stop: Option<Stop>,
    /// The conversation whose first answer started without this route: the verdict is kept for its next message.
    late: Option<String>,
}

/// A newer draft to route once the one in flight is done.
pub(super) struct Draft {
    request: String,
    warm: String,
    only: Option<Vendor>,
}

pub(super) type Stop = Arc<Mutex<Option<Session>>>;

/// A router session started ahead of its question.
pub(super) struct Spare {
    pub(super) session: Session,
    pub(super) answer: oneshot::Receiver<Option<String>>,
    pub(super) id: u64,
    pub(super) vendor: Vendor,
    pub(super) asked: Arc<Mutex<Option<f64>>>,
    pub(super) model_name: &'static str,
}

struct AuxEvents {
    sink: EventSink,
    answer: oneshot::Receiver<Option<String>>,
    asked: Arc<Mutex<Option<f64>>>,
    stop: Stop,
}

/// The table's row of a model as a conversation keeps it, which may carry the CLI's context suffix (`claude-fable-5-2[1m]`).
fn profile_of(vendor: Vendor, model: Option<&str>, effort: &str) -> Option<&'static Profile> {
    PROFILES.iter().find(|p| p.vendor == vendor && model.is_some_and(|m| crate::router::same_model(p.model, m)) && p.effort == effort)
}

/// Whether a turn only finishes the answer before it, asked by Faber: its closing box again, or the repair of its red checks.
/// Nothing new was asked, so it runs on the model that answered.
fn finishes_answer(question: Option<&Message>) -> bool {
    question.and_then(|q| q.wake.as_ref()).is_some_and(|w| matches!(w.why.as_str(), "wake.conclusion" | "wake.checksFixing"))
}

fn rank(p: &Profile) -> (u8, u8) {
    (p.iq, p.agent)
}

/// A draft's route still holds for the sent text when the text only grew a little past it.
fn covers(guessed: &str, sent: &str) -> bool {
    let sent = sent.trim();
    guessed == sent || (!guessed.is_empty() && sent.starts_with(guessed) && guessed.chars().count() * 10 >= sent.chars().count() * 7)
}

impl Engine {
    /// The person changed a conversation's model chip: the engine's stored choice is the one source of truth, so every later
    /// turn uses it, the ones Faber starts by itself too. A turn under way keeps the model it started on.
    pub fn set_choice(&self, id: &str, choice: Choice) -> Result<(), String> {
        if choice.vendor != "auto" && Vendor::named(&choice.vendor).is_none() {
            return Err("error.noSubscription".into());
        }
        self.with(|c| {
            let conv = c.load(id).ok_or("error.conversationGone")?;
            let auto = choice.vendor == "auto";
            let stored = Choice { effort: (!auto).then(|| choice.effort.unwrap_or_default()), ..choice };
            // The person's waiting messages follow the chip too; Faber's own read it when they start (`dispatch_queued`).
            for q in conv.queued.iter_mut().filter(|q| !q.sending && q.wake.is_none()) {
                q.choice = stored.clone();
            }
            conv.choice = Some(stored);
            c.save(id);
            c.emit_queue(id);
            Ok(())
        })
    }
}

impl Core {
    /// Antigravity must be ready for an unattended turn before any Auto path can carry it forward: in the conversation's
    /// level when one is named, else in the default for new conversations.
    pub(super) fn auto_antigravity_ready(&self, conv: Option<&str>) -> bool {
        self.antigravity_ready_in(conv.map_or_else(|| self.store.settings().permissions(), |id| self.access(id)))
    }

    pub(super) fn antigravity_ready_in(&self, level: Permissions) -> bool {
        self.opts.clis.contains_key(&Vendor::Gemini)
            && level.supports_antigravity()
            && self.allows(Vendor::Gemini, None, Purpose::UserTurn { by_hand: false }, false).is_ok()
    }

    /// Whether this conversation can go to `vendor` at all, by what its launch refuses. Antigravity lacks some access levels,
    /// never runs where publishing asks first, nor in a folder with files it would run by itself before the person let them
    /// in; only Claude Code starts in a project whose skills folder Faber cannot cover. It reads the folder, so ask it last.
    pub(super) fn may_run(&self, id: &str, vendor: Vendor) -> bool {
        if vendor.driver() == Vendor::Claude {
            return true;
        }
        if vendor == Vendor::Gemini && (!self.access(id).supports_antigravity() || self.project_requires_publish_approval(id)) {
            return false;
        }
        let Some(folder) = self.conversation_folder(id) else { return true };
        let conv = self.convs.get(id);
        let project = conv.and_then(|c| c.project_id.as_deref());
        if vendor == Vendor::Gemini {
            let found = crate::project_settings::found_by(vendor, &folder, crate::project_settings::home().as_deref());
            let trusted = project.is_some_and(|p| crate::project_settings::loads(&found, &self.store.settings_trust_reader(p)(), vendor));
            if !found.is_empty() && !trusted {
                return false;
            }
        }
        if conv.is_none_or(|c| c.area != Area::Project) {
            return true;
        }
        // Listing the folders answers for nearly every project. Only what the listing cannot cover is read as the launch
        // reads it, since a skill in use is not looked into for others.
        let kept = || self.store.kept_skills_reader(project.unwrap_or_default())();
        !crate::project_skills::skip_all(&folder).uncovered || !crate::project_skills::session(&folder, &kept(), None, false).uncovered
    }

    /// Auto's vendors and its router's cached guesses follow the default; a turn whose own level Antigravity lacks (board
    /// F08: a conversation's level, research's Plan) moves to Auto's pick without it.
    /// With Antigravity the only AI, such a turn has none to run on, and says so.
    pub(super) fn off_antigravity(&self, level: Permissions, pick: Pick) -> Result<Pick, String> {
        if pick.vendor != Vendor::Gemini || self.antigravity_ready_in(level) {
            return Ok(pick);
        }
        let vendors: Vec<Vendor> = self.routing_vendors(None).into_iter().filter(|v| *v != Vendor::Gemini).collect();
        pick_model(&Choice { vendor: "auto".into(), model: None, effort: None }, &vendors, self.codex_recommended.as_deref())
            .ok_or_else(|| "error.access.noAi".into())
    }

    /// Auto's next route and fallback for a turn that runs at `level`, both off Antigravity when it lacks that level.
    pub(super) fn auto_picks(&self, id: &str, level: Permissions, fallback: Pick) -> Result<(Pick, Option<Option<Pick>>), String> {
        let route = match self.next_route(id) {
            Some(Some(before)) => Some(Some(self.off_antigravity(level, before)?)),
            other => other,
        };
        Ok((self.off_antigravity(level, fallback)?, route))
    }

    /// The AIs a pick chooses among. One the caller names was already held to its conversation's own level, so the default
    /// level rules out Antigravity only when nobody is named.
    fn routing_vendors(&self, only: Option<Vendor>) -> Vec<Vendor> {
        self.vendors()
            .into_iter()
            .filter(|v| only.map_or_else(|| *v != Vendor::Gemini || self.auto_antigravity_ready(None), |o| o == *v))
            .collect()
    }

    pub(super) fn fallback_model(&self, choice: &Choice, publish_protected: bool) -> Option<Pick> {
        let vendors = if choice.vendor == "auto" {
            self.routing_vendors(None).into_iter().filter(|v| *v != Vendor::Gemini || !publish_protected).collect()
        } else {
            self.choices()
        };
        pick_model(choice, &vendors, self.codex_recommended.as_deref())
    }

    /// Why nobody can take a turn asked with `choice`.
    pub(super) fn nobody_answers(&self, choice: &Choice, publish_protected: bool) -> &'static str {
        if Vendor::named(&choice.vendor) == Some(Vendor::Local) {
            return self.local_missing(choice.model.as_deref());
        }
        self.no_auto_vendor_error(publish_protected && choice.vendor == "auto")
    }

    pub(super) fn no_auto_vendor_error(&self, publish_protected: bool) -> &'static str {
        if publish_protected && self.opts.clis.contains_key(&Vendor::Gemini) {
            "error.antigravity.publishApproval"
        } else {
            "error.noSubscription"
        }
    }

    pub(super) fn route_profiles(&self, only: Option<Vendor>) -> Vec<Profile> {
        let vendors = self.routing_vendors(only);
        candidates(&vendors, &self.codex_models)
            .into_iter()
            .filter(|p| self.allows(p.vendor, family_of(p.model), Purpose::UserTurn { by_hand: false }, false).is_ok())
            .collect()
    }

    pub(super) fn turn_route_profiles(&self, id: &str, only: Option<Vendor>) -> Vec<Profile> {
        let mut profiles = self.route_profiles(only);
        if self.project_requires_publish_approval(id) {
            profiles.retain(|profile| profile.vendor != Vendor::Gemini);
        }
        profiles
    }

    /// Auto reads a later turn inside the conversation's vendor. Every caller asks for an Auto turn, so a conversation whose
    /// last answer ran on a hand-picked model is routed too: choosing Auto mid-conversation takes effect on the next turn,
    /// whoever starts it (`by_role`). Plan-limit hand-overs keep their rules.
    pub(super) fn next_route(&self, id: &str) -> Option<Option<Pick>> {
        let c = self.convs.get(id)?;
        if c.messages.is_empty() {
            return Some(None);
        }
        let before = auto_before(c, self.live.get(id)).filter(|p| {
            self.opts.clis.contains_key(&p.vendor)
                && (p.vendor != Vendor::Gemini || (!self.project_requires_publish_approval(id) && self.auto_antigravity_ready(Some(id))))
        })?;
        (!before.reason.starts_with("reason.moved")).then_some(Some(before))
    }

    /// A later Auto turn's model by what the turn does (`turn_role`), and the lighter model it wants, to record. Returns no
    /// pick when the held model stays. When a change is worth it: at once for the first Auto turn after a hand pick, a model
    /// the person names, a raise for planning, for a `late` verdict on the first message or for a message nobody judged after
    /// a light start; a lighter model for conducting only on the second turn in a row that wants it, because a model change
    /// makes the CLI read the whole conversation again. Never over the agent's own background commands, whose end the new
    /// process would not hear; a raise from a `light` start and one for a late verdict wait less (`step_up_waits`).
    fn by_role(
        &self,
        id: &str,
        reply_id: &str,
        held: &Pick,
        routed: Option<&Routed>,
        late: Option<Asked>,
    ) -> (Option<Pick>, Option<&'static str>) {
        let Some(c) = self.convs.get(id) else { return (None, None) };
        let Some(at) = c.messages.iter().position(|m| m.id == reply_id) else { return (None, None) };
        let question = at.checked_sub(1).map(|i| &c.messages[i]).filter(|m| m.role == Role::User);
        let project = c.area == Area::Project;
        let steps = c.plan.as_ref().map_or(&[][..], |p| &p.steps[..]);
        let turn = crate::route::Turn {
            text: question.map_or("", |q| q.text.as_str()),
            by_faber: question.is_none_or(|q| q.wake.is_some()),
            project,
            under_way: (steps.iter().any(|s| s.state != StepState::Pending) && steps.iter().any(|s| s.state != StepState::Done))
                || self.helpers_in(id),
            open_hard: routed.is_some_and(|r| crate::route::scoped(r.kind, r.difficulty, r.scope) == "expert"),
        };
        let switched = held.reason == "reason.chosen";
        let light = self.light(id, held.vendor);
        // A named model this account cannot run now says nothing about the work, so the rest decides.
        let runs = |p: &Profile| self.route_profiles(Some(held.vendor)).contains(p);
        let role = crate::route::turn_role(&turn, held.vendor).filter(|r| !matches!(r, TurnRole::Named(p) if !runs(p)));
        let current = profile_of(held.vendor, held.model.as_deref(), &held.effort);
        let row = |verdict: &Asked| {
            let reading = self.reading(id, 0, 0, 0, Some(held));
            self.table_for(verdict, Some(held.vendor), false, false, project, &reading, |_| true).map(|r| r.profile)
        };
        let usual = crate::route::usual(project);
        let (target, reason) = match role {
            Some(TurnRole::Named(p)) => (Some(p), "reason.autoNamed"),
            Some(TurnRole::Planning) => (row(&crate::route::PLANNING), "reason.autoPlanning"),
            Some(TurnRole::Conducting) => (row(&usual), "reason.autoConducting"),
            None if switched => (row(&usual), "reason.autoTookOver"),
            None if finishes_answer(question) => (None, "reason.autoImmediate"),
            // Nobody asked for another model, so one is worth it only as a raise: a lighter one would read the whole
            // conversation again to save little.
            None => {
                // A light model an update took out of the table ranks below every row in it.
                let raises =
                    |p: &Profile| current.map_or(light, |c| rank(p) > rank(c)) && routed.is_none_or(|r| rank(p) > rank(&r.profile));
                let late = late.as_ref().and_then(row).filter(raises);
                // The light model answers the small request Faber read, not the ones after it: a message nobody judged stays
                // there only when it is plainly small too.
                let unread = || {
                    let small = question.is_some_and(|q| {
                        let attached = q.images.as_ref().map_or(0, Vec::len) + q.attachments.as_ref().map_or(0, Vec::len);
                        crate::route::simple(&q.text, attached).is_some()
                    });
                    let judged = routed.is_some() || self.last_reads.contains_key(id);
                    (!small && !judged && light).then(|| row(&usual)).flatten().filter(raises)
                };
                match late {
                    Some(late) => (Some(late), "reason.autoLate"),
                    None => (unread(), "reason.autoImmediate"),
                }
            }
        };
        let Some(target) = target.filter(|t| Some(t) != current || switched) else { return (None, None) };
        let lighter = current.is_some_and(|c| rank(&target) < rank(c));
        let at_once = switched || matches!(role, Some(TurnRole::Named(_)));
        // Planning never lowers. Conducting goes to the everyday model either way: a building
        // turn never stays below it (a small model the person named holds only until the plan's work goes on).
        if lighter && role == Some(TurnRole::Planning) {
            return (None, None);
        }
        let wanted = c.messages[..at]
            .iter()
            .rev()
            .find(|m| m.role == Role::Assistant && m.effort.is_some())
            .and_then(|m| m.acts.iter().rev().find_map(|a| a.params.get("wantedModel")))
            .is_some_and(|w| w == target.model);
        // What began light moves up the same way whatever asks for it: a plan under way or a model the person names too.
        let step_up = (role.is_none() && !switched) || (light && !lighter);
        let waits = if step_up { self.step_up_waits(id) } else { self.background.running_in(id) };
        if waits || (!at_once && lighter && !wanted) {
            return (None, lighter.then_some(target.model));
        }
        let pick = Pick {
            vendor: target.vendor,
            model: Some(target.model.into()),
            effort: target.effort.into(),
            reason: reason.into(),
            pace: None,
        };
        (Some(pick), lighter.then_some(target.model))
    }

    /// Whether the one step up after a first message waits for the agent's background commands. A new process takes the turn,
    /// and the old one stays until its commands end, but no longer tells the agent that they did. So it waits for work that ends
    /// by itself (`work_to_lose`). A server left on may run for days, so there the person's own message goes first, as one the
    /// router judged does, and so does their go-ahead for a plan; a turn nobody asked for never leaves a process behind.
    fn step_up_waits(&self, id: &str) -> bool {
        let asked = self.convs.get(id).and_then(|c| c.messages.iter().rev().find(|m| m.role == Role::User));
        let by_faber = asked.is_none_or(|m| m.wake.as_ref().is_some_and(|w| w.why != "wake.approvedPlan"));
        self.work_to_lose(id) || (by_faber && self.background.running_in(id))
    }

    /// Whether conversation `id` began on the lighter row of a small request Faber read by itself (`unjudged`) and every answer
    /// since ran below its area's usual row, with nobody asking for another model. Like one begun by a greeting it still moves
    /// up when a message needs more; nothing here holds it on the light model. An answer of the model on this PC settles nothing:
    /// Auto goes back to the one before it (`auto_before`).
    fn light(&self, id: &str, vendor: Vendor) -> bool {
        let Some(c) = self.convs.get(id) else { return false };
        let answered = |m: &&Message| m.role == Role::Assistant && m.model.is_some() && m.vendor != Some(Vendor::Local);
        let mut ran = c.messages.iter().filter(answered).peekable();
        if ran.peek().is_none_or(|m| picked_for(m) != Some("reason.autoSimple")) {
            return false;
        }
        let project = c.area == Area::Project;
        let usual = self.table_for(&crate::route::usual(project), Some(vendor), false, false, project, &Reading::default(), |_| true);
        usual.is_some_and(|usual| {
            ran.all(|m| {
                let by_auto = picked_for(m)
                    .is_some_and(|r| r == "reason.autoSimple" || r.starts_with("reason.route.") || r.starts_with("reason.autoEffort"));
                // An answer that never reached its CLI has no effort and settles nothing, nor does a model the table lost.
                let below = m
                    .effort
                    .as_deref()
                    .is_none_or(|effort| profile_of(vendor, m.model.as_deref(), effort).is_none_or(|p| rank(p) < rank(&usual.profile)));
                by_auto && below
            })
        })
    }

    /// Whether a message that waits while the light model `held` answers needs more than it: its own verdict asks for a stronger
    /// model, or it had none when it was sent and is not plainly small too.
    fn past_light(&self, id: &str, q: &QueuedTurn, held: &Pick) -> bool {
        if q.choice.vendor != "auto" {
            return false;
        }
        let route = self.queued_routes.get(&q.id).filter(|r| r.only == Some(held.vendor));
        let Some(read) = route.and_then(|r| r.answer.as_ref()).and_then(|(read, _)| read.as_ref()) else {
            let attached = q.images.as_ref().map_or(0, Vec::len) + q.attachments.as_ref().map_or(0, Vec::len);
            return crate::route::simple(&q.text, attached).is_none();
        };
        let project = self.convs.get(id).is_some_and(|c| c.area == Area::Project);
        let current = profile_of(held.vendor, held.model.as_deref(), &held.effort);
        self.table(&read.asked, Some(held.vendor), project).is_some_and(|r| current.is_none_or(|c| rank(&r.profile) > rank(c)))
    }

    /// Marks the waiting messages that keep a turn of their own while the light model answers (`light`): each one that needs more
    /// (`past_light`) and every message of the person behind one that waits, so none overtakes another. Such a message waits as
    /// one the person told to wait does, and the same button still hands it to the running answer. Read again at each change
    /// of the queue: once the conversation moved up the marks go, and the rest joins its answer. What the person pressed
    /// stays (`timed_by_faber`). Says whether a mark changed.
    pub(super) fn set_apart(&mut self, id: &str) -> bool {
        let ours = |q: &QueuedTurn| self.timed_by_faber.contains_key(&q.id);
        let Some(c) = self.convs.get(id).filter(|c| c.queued.iter().any(ours)) else { return false };
        let light = self.next_route(id).flatten().filter(|held| self.light(id, held.vendor));
        let (mut behind, mut changed) = (false, vec![]);
        for q in c.queued.iter().filter(|q| q.wake.is_none() && !q.sending && !q.held) {
            let after = if ours(q) { light.as_ref().is_some_and(|held| behind || self.past_light(id, q, held)) } else { q.after };
            behind |= after;
            if after != q.after {
                changed.push(q.id.clone());
            }
        }
        if let Some(c) = self.convs.get_mut(id) {
            c.queued.iter_mut().filter(|q| changed.contains(&q.id)).for_each(|q| q.after = !q.after);
        }
        !changed.is_empty()
    }

    /// The one door before a request reaches a CLI (3.4): may this vendor and family be asked for this purpose now.
    pub(super) fn allows(&self, vendor: Vendor, family: Option<&str>, purpose: Purpose, approved: bool) -> Result<(), Why> {
        self.quota_allows(vendor, family, purpose, approved)
    }

    fn quota_allows(&self, vendor: Vendor, family: Option<&str>, purpose: Purpose, approved: bool) -> Result<(), Why> {
        // The person's own PC: no plan, no window and nothing billed.
        if vendor == Vendor::Local {
            return Ok(());
        }
        if vendor == Vendor::Gemini && purpose == (Purpose::UserTurn { by_hand: false }) && self.ledger.gemini.plan_seen_at.is_none() {
            return Err(Why::Billing);
        }
        let now = self.secs();
        let mut snap = self.snap(vendor, now);
        if vendor == Vendor::Claude && self.opts.claude_env_billed {
            snap.billing = Billing::UsageBilled;
        }
        gate(&snap, family, purpose, approved, now)
    }

    /// The table's pick for the router's verdict, on the quota as it is now. Profiles the gate would refuse are not in the
    /// pool; with every multiplier and weight at 1 the pick is exactly the table without quota (`choose`).
    pub(super) fn table(&self, verdict: &Asked, only: Option<Vendor>, project: bool) -> Option<Routed> {
        self.table_for(verdict, only, false, false, project, &Reading::default(), |_| true)
    }

    /// The same pick for the first message of a conversation, one rung up for a kind of task the person keeps redoing. Only a
    /// conversation's start learns: rule 3 lets nothing else change a model.
    pub(super) fn table_first(&self, verdict: &Asked, only: Option<Vendor>, project: bool, reading: &Reading) -> Option<Routed> {
        self.table_for(verdict, only, false, true, project, reading, |_| true)
    }

    /// The pick of a message nobody judged (no route ready, the router too slow or refused): the table's row for the usual
    /// work of its area on the quota of this moment, never a fixed model. In a project, where that row is made for hard
    /// code, a conversation's `first` message (its text and how many files came with it) that is plainly small starts on the
    /// lighter row of what it is (`route::simple`). A person's own pick passes through.
    pub(super) fn unjudged(&self, area: Area, fallback: &Pick, first: Option<(&str, usize)>) -> Pick {
        if !matches!(fallback.reason.as_str(), "reason.autoDefault" | "reason.autoOnly") {
            return fallback.clone();
        }
        let project = area == Area::Project;
        let row = |verdict: &Asked| self.table_first(verdict, None, project, &Reading::default());
        let Some(usual) = row(&crate::route::usual(project)) else { return fallback.clone() };
        let usual = Pick { reason: "reason.autoImmediate".into(), ..usual.pick() };
        first
            .filter(|_| project)
            .and_then(|(text, attached)| row(&crate::route::simple(text, attached)?))
            .filter(|simple| simple.weaker_than(&usual))
            .map_or(usual, |simple| Pick { reason: "reason.autoSimple".into(), ..simple.pick() })
    }

    /// What the next answer of conversation `id` must read: the new message (`chars` of text, `images`, `file_bytes` of
    /// files) and the context its agent holds on the model it has been answering with (`before`).
    pub(super) fn reading(&self, id: &str, chars: usize, images: usize, file_bytes: usize, before: Option<&Pick>) -> Reading {
        let held = self.convs.get(id).and_then(|c| c.context).map_or(0, |c| c.used);
        let on = before.and_then(|p| p.model.as_deref().map(|m| pinned(p.vendor, m)));
        Reading::of(chars, images, file_bytes, held, on)
    }

    /// A first model selection, the greeting exception, or a new effort inside the held model.
    pub(super) fn table_at(
        &self,
        id: &str,
        verdict: &Asked,
        only: Option<Vendor>,
        before: Option<&Pick>,
        project: bool,
        reading: &Reading,
    ) -> Option<Routed> {
        if let Some(before) = before {
            let c = self.convs.get(id)?;
            // The greeting exception ends permanently after the first non-easy answer, a light start's once it moved up (`light`).
            let locked = !self.light(id, before.vendor)
                && c.messages
                    .iter()
                    .filter(|m| m.role == Role::Assistant && m.model.is_some())
                    .any(|m| m.reason.as_deref().is_some_and(|r| r != "reason.routing" && !r.ends_with(".easy")));
            if locked {
                let current = PROFILES
                    .iter()
                    .find(|p| p.vendor == before.vendor && Some(p.model) == before.model.as_deref() && p.effort == before.effort)?;
                let mut routed = choose_effort(verdict, project, current)?;
                // Claude restarts; the pending reply is already stored, so check the held session's work.
                let busy = before.vendor == Vendor::Claude
                    && (self.live.get(id).is_some_and(|l| l.turn.is_some())
                        || self.background.running_in(id)
                        || self.helpers_in(id)
                        || self.rewind_writing(id)
                        || self.compacts.contains_key(id)
                        || c.compacting
                        || c.keep_going.is_some());
                if routed.profile.cost < current.cost && (busy || c.resumable(before.vendor).is_none()) {
                    routed.profile = *current;
                    routed.price = current.cost as f64;
                }
                let wanted = routed.profile.effort;
                routed.wanted_effort = Some(wanted);
                let previous = c.messages.iter().rev().find(|m| m.role == Role::Assistant && m.effort.is_some());
                // Claude resumes in a new process; require consecutive reductions to repay that startup.
                if before.vendor == Vendor::Claude
                    && routed.profile.cost < current.cost
                    && !previous.is_some_and(|m| m.acts.iter().any(|a| a.params.get("wantedEffort").is_some_and(|e| e == wanted)))
                {
                    routed.profile = *current;
                    routed.price = current.cost as f64;
                }
                return Some(routed);
            }
        }
        let routed = if before.is_none() {
            self.table_first(verdict, only, project, reading)
        } else {
            self.table_for(verdict, only, false, false, project, reading, |_| true)
        };
        routed.filter(|r| before.is_none_or(|p| !r.weaker_than(p)))
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn table_for(
        &self,
        verdict: &Asked,
        only: Option<Vendor>,
        mission: bool,
        learned: bool,
        project: bool,
        reading: &Reading,
        eligible: impl Fn(&Profile) -> bool,
    ) -> Option<Routed> {
        let now = self.secs();
        let vendors = self.routing_vendors(only);
        let gated: Vec<(Profile, Result<(), Why>)> = candidates(&vendors, &self.codex_models)
            .into_iter()
            .filter(|p| eligible(p))
            .map(|p| {
                let allowed = if mission {
                    self.quota_allows(p.vendor, family_of(p.model), Purpose::UserTurn { by_hand: false }, false)
                } else {
                    self.allows(p.vendor, family_of(p.model), Purpose::UserTurn { by_hand: false }, false)
                };
                (p, allowed)
            })
            .collect();
        let usable: Vec<Profile> = gated.iter().filter(|(_, allowed)| allowed.is_ok()).map(|(p, _)| *p).collect();
        // What only the quota keeps out; a subscription whose billing is unconfirmed is not a quota brake.
        let account: Vec<Profile> = gated.iter().filter(|(_, allowed)| !matches!(allowed, Err(Why::Billing))).map(|(p, _)| *p).collect();
        let known: BTreeMap<Vendor, (Snap, Shape)> =
            vendors.iter().map(|v| (*v, (self.snap(*v, now), self.ledger.of(*v).shape()))).collect();
        let factor = |p: &Profile| {
            let (snap, shape) = &known[&p.vendor];
            Factor {
                m: snap.profile_m(family_of(p.model), shape, self.utc_offset, now),
                w: self.ledger.of(p.vendor).weights.w.get(p.model).copied().unwrap_or(1.0),
                step_ok: snap.step_ok(now),
                read: read_cost(p, reading),
            }
        };
        let routed = choose_paced_scoped(
            verdict.kind,
            verdict.difficulty,
            verdict.check,
            verdict.scope,
            verdict.confidence,
            project,
            &usable,
            &factor,
        )?;
        let mut routed = if learned && self.learned.lifted(routed.kind, now as u64) { lifted(routed, &usable, &factor) } else { routed };
        if routed.pace.is_none() {
            routed.pace = limit_note(&routed, &account);
        }
        Some(routed)
    }

    /// What a redone or kept answer says about the pick that made it. Rare events, written at once; a failed write only
    /// loses a nudge.
    fn learn(&mut self, kind: &str, signal: Signal) {
        self.learned.note(kind, signal, self.secs() as u64);
        let _ = self.store.save_auto_learned(&self.learned);
    }

    /// An answer that was just sent again: the same request asked once more says the pick was not good enough, and asked on the
    /// step up Faber offered it says so twice. An edited request is a new request and says nothing; nor does a redo on a model
    /// the person picked by hand that is weaker than the one that answered. `answer` is the reply to the question being redone,
    /// and `again` says that question is the first of its conversation and was asked word for word: only a first answer is
    /// Auto's own pick, the later ones keep its model.
    pub(super) fn learn_from_redo(&mut self, answer: &Message, again: bool, choice: &Choice) {
        let Some(kind) = answer.reason.as_deref().and_then(auto_learned::kind_of).map(str::to_string) else { return };
        if !again || answer.status != Some(Status::Done) || weaker_choice(answer, choice) {
            return;
        }
        let step_up = answer.nudge.as_ref().is_some_and(|n| {
            choice.vendor == n.vendor.name()
                && choice.model.as_deref().map(|m| pinned(n.vendor, m)) == Some(n.model.as_str())
                && choice.effort.map(|e| e.name()) == Some(n.effort.as_str())
        });
        self.learn(&kind, if step_up { Signal::StepUp } else { Signal::Redo });
    }

    /// A message sent after a conversation's first answer finished says that answer was kept; once per conversation, because
    /// only the first answer is Auto's own pick.
    pub(super) fn kept_kind(&mut self, req: &SendRequest) -> Option<String> {
        let c = self.load(req.conversation_id.as_deref()?)?;
        if c.temporary {
            return None;
        }
        let last = c.messages.last().filter(|m| c.messages.len() == 2 && m.role == Role::Assistant && m.status == Some(Status::Done))?;
        last.reason.as_deref().and_then(auto_learned::kind_of).map(str::to_string)
    }

    pub(super) fn learn_kept(&mut self, kind: &str) {
        self.learn(kind, Signal::Kept);
    }

    /// Forgets everything Auto learned, in memory and on disk. Memory is cleared even when the file cannot be written, and the
    /// fault comes back so the screen can say Forget did not stick.
    pub(super) fn forget_learned(&mut self) -> Result<(), crate::store::Fault> {
        self.learned.forget();
        self.store.save_auto_learned(&self.learned)
    }

    /// While the user types in Auto.
    pub(super) fn route_draft(&mut self, req: WarmRequest, text: String) {
        let text = text.trim().to_string();
        if req.choice.vendor != "auto" || text.is_empty() || !self.automatic(crate::automations::Automation::ReadDraft) {
            return;
        }
        let id = self.draft_for(&req);
        let Some(route) = self.next_route(&id) else { return };
        let only = route.map(|p| p.vendor);
        // A new route for the draft, other than the pending one this replaces, spends one of the message's routes.
        let replaces = self.next_draft.as_ref().is_some_and(|d| d.warm == id);
        let spent = self.draft_routes.get(&id).copied().unwrap_or(0);
        match &self.guess {
            Some(g) if g.request == text && g.only == only => {}
            _ if spent >= DRAFT_ROUTES && !replaces => {}
            // A verdict kept for a later message never holds back the draft being typed.
            Some(g) if g.result.is_none() && g.late.is_none() => {
                self.next_draft = Some(Draft { request: text, warm: id.clone(), only });
                if !replaces {
                    self.draft_routes.insert(id, spent + 1);
                }
            }
            _ => {
                self.draft_routes.insert(id.clone(), spent + 1);
                self.start_guess(text, 0, Some(id), only);
            }
        }
    }

    pub(super) fn sent_draft(&mut self, id: &str) {
        self.draft_routes.remove(id);
        // Already-started work can settle its price, but queued draft work must not start after this send.
        if self.next_draft.as_ref().is_some_and(|d| d.warm == id) {
            self.next_draft = None;
        }
    }

    pub(super) fn remember_queued_route(&mut self, id: &str) {
        let Some(item) = self.convs.get(id).and_then(|c| c.queued.last()).filter(|q| q.choice.vendor == "auto") else { return };
        let Some(before) = self.next_route(id) else { return };
        let only = before.map(|p| p.vendor);
        let attached = item.images.as_ref().map_or(0, Vec::len) + item.attachments.as_ref().map_or(0, Vec::len);
        if let Some(answer) = self.finished_draft(&item.text, attached, only) {
            self.queued_routes.insert(item.id.clone(), QueuedRoute { conversation: id.into(), only, answer });
        }
    }

    /// No ready verdict at Send means fallback, even if the shared classifier has answered since then.
    pub(super) fn queued_route(&mut self, turn: &str, only: Option<Vendor>) -> oneshot::Receiver<RouteAnswer> {
        let (tx, rx) = oneshot::channel();
        let answer = self.queued_routes.remove(turn).filter(|r| r.only == only).and_then(|r| r.answer);
        let _ = tx.send(answer);
        rx
    }

    /// The ready verdict of a queued message says it starts an unrelated subject (never read for one that has none).
    pub(super) fn queued_new_subject(&self, turn: &str) -> bool {
        self.queued_routes.get(turn).and_then(|r| r.answer.as_ref()).and_then(|(read, _)| read.as_ref()).is_some_and(|r| r.new_subject)
    }

    pub(super) fn forget_queued_routes(&mut self, id: &str) {
        let queued = self.convs.get(id).map(|c| &c.queued);
        let waits = |turn: &String| queued.is_some_and(|q| q.iter().any(|q| q.id == *turn));
        self.queued_routes.retain(|turn, r| r.conversation != id || waits(turn));
        self.timed_by_faber.retain(|turn, conversation| conversation != id || waits(turn));
    }

    fn finished_draft(&self, request: &str, attached: usize, only: Option<Vendor>) -> Option<RouteAnswer> {
        self.guess.as_ref().filter(|g| attached == 0 && g.only == only && covers(&g.request, request)).and_then(|g| g.result.clone())
    }

    /// A sent message uses a finished draft route. A conversation's first message otherwise waits (the caller bounds it,
    /// `ROUTE_BUDGET`) for a classifier already reading this text, or starts one on send (`waits`). A later message never
    /// waits.
    pub(super) fn route_for(&mut self, id: &str, request: &str, attached: usize, only: Option<Vendor>) -> oneshot::Receiver<RouteAnswer> {
        self.sent_draft(id);
        let (tx, rx) = oneshot::channel();
        if self.bench.off(BenchPart::Router) || self.turn_route_profiles(id, only).len() <= 1 {
            let _ = tx.send(None);
            return rx;
        }
        let finished = self.finished_draft(request, attached, only).is_some();
        let later = self.convs.get(id).is_some_and(|c| c.messages.len() > 2);
        if !waits(finished, later) {
            let _ = tx.send(None);
            return rx;
        }
        match self.guess.as_mut().filter(|g| attached == 0 && g.only == only && covers(&g.request, request)) {
            Some(Guess { result: Some(routed), .. }) => drop(tx.send(routed.clone())),
            Some(g) => g.waiters.push(tx),
            None => {
                self.start_guess(request.trim().to_string(), attached, None, only);
                if let Some(g) = &mut self.guess {
                    g.waiters.push(tx);
                }
            }
        }
        rx
    }

    /// The router answered (or gave up): the waiting message starts, and a routed draft gets its CLI ready.
    fn guessed(&mut self, request: &str, only: Option<Vendor>, verdict: Option<OneRead>, attempted: bool) {
        let Some(g) = self.guess.as_mut().filter(|g| g.request == request && g.only == only && g.result.is_none()) else { return };
        let routed = attempted.then(|| (verdict.clone(), g.actor.clone()));
        g.result = Some(routed.clone());
        if let (Some(id), Some(read)) = (g.late.take(), &verdict)
            && self.convs.contains_key(&id)
        {
            self.late_routes.insert(id, read.asked);
        }
        let (waiters, warm) = (std::mem::take(&mut g.waiters), g.warm.take());
        for waiter in waiters {
            let _ = waiter.send(routed.clone());
        }
        // A new conversation's CLI gets ready for the pick of this moment; the pick at dispatch may differ, and then the
        // process started here is replaced.
        if let (Some(r), Some(id)) = (
            warm.as_ref().and_then(|id| {
                verdict.as_ref().and_then(|v| {
                    self.table_first(&v.asked, only, self.convs.get(id).is_some_and(|c| c.area == Area::Project), &Reading::default())
                })
            }),
            warm,
        ) && self.convs.get(&id).is_some_and(|c| c.messages.is_empty())
        {
            self.warm_launch(&id, &r.pick());
        }
        if let Some(d) = self.next_draft.take()
            && (d.request != request || d.only != only)
        {
            self.start_guess(d.request, 0, Some(d.warm), d.only);
        }
    }

    fn start_guess(&mut self, request: String, attached: usize, warm: Option<String>, only: Option<Vendor>) {
        let cands = self.route_profiles(only);
        // Availability and quota can leave one model/effort profile, even with several subscriptions.
        let (answer, stop, actor) =
            if cands.len() > 1 { self.ask_router(question(&request, attached)) } else { (None, None, crate::act::Actor::Faber) };
        if let Some(old) =
            self.guess.replace(Guess { request: request.clone(), result: None, actor, waiters: vec![], warm, only, stop, late: None })
        {
            stop_router(old.stop);
        }
        let me = self.me.clone();
        tokio::spawn(async move {
            let routed = match answer {
                Some(rx) => tokio::time::timeout(ASK_LIMIT, rx).await.ok().and_then(|r| r.ok()).flatten().and_then(|a| one_read(&a)),
                None => None,
            };
            if let Some(core) = me.upgrade() {
                let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(g) = core.guess.as_mut().filter(|g| g.request == request && g.only == only) {
                    stop_router(g.stop.take());
                }
                core.guessed(&request, only, routed, cands.len() > 1);
            }
        });
    }

    /// Asks the fastest cheap connected model once, in a session that reads and runs nothing.
    fn ask_router(&mut self, prompt: String) -> (Option<oneshot::Receiver<Option<String>>>, Option<Stop>, crate::act::Actor) {
        if self.bench.off(BenchPart::Router) {
            return (None, None, crate::act::Actor::Faber);
        }
        if let Some(ask) = &self.opts.ask {
            let (tx, rx) = oneshot::channel();
            let answer = ask(prompt);
            tokio::spawn(async move { drop(tx.send(answer.await)) });
            return (Some(rx), None, crate::act::Actor::Faber);
        }
        let Some(Spare { session, answer, asked, vendor, model_name, .. }) = self.spare.take().or_else(|| self.open_router()) else {
            return (None, None, crate::act::Actor::Faber);
        };
        if self.allows(vendor, family_of(model_name), Purpose::Router, false).is_err() || self.begin_unbounded(vendor).is_err() {
            session.close();
            return (None, None, crate::act::Actor::Faber);
        }
        *asked.lock().unwrap_or_else(|e| e.into_inner()) = Some(self.secs());
        session.send(UserTurn::text(prompt));
        let me = self.me.clone();
        tokio::spawn(async move {
            tokio::time::sleep(ASK_LIMIT).await;
            if let (Some(at), Some(core)) = (asked.lock().unwrap_or_else(|e| e.into_inner()).take(), me.upgrade()) {
                core.lock().unwrap_or_else(|e| e.into_inner()).note_span_part(UsagePart::Router, vendor, at, model_name, None, true);
            }
        });
        (
            Some(answer),
            Some(Arc::new(Mutex::new(Some(session)))),
            crate::act::Actor::Ai { vendor, model: Some(model_name.into()), role: crate::act::ActorRole::Router },
        )
    }

    /// A router session waiting for its question: a thread on the running Codex process, or a Claude process of its own.
    fn open_router(&mut self) -> Option<Spare> {
        if self.bench.off(BenchPart::Router) {
            return None;
        }
        let router = ROUTER.into_iter().find(|(vendor, model, _)| {
            self.opts.clis.contains_key(vendor)
                && (*vendor != Vendor::Codex || self.codex_models.iter().any(|m| m == model))
                && self.allows(*vendor, family_of(model), Purpose::Router, false).is_ok()
        });
        let (vendor, model, effort) = router?;
        let instructions = if self.bench.off(BenchPart::AskJudge) { ONE_READ_NO_CLARIFY_INSTRUCTIONS } else { ONE_READ_INSTRUCTIONS };
        self.open_aux(vendor, (model, effort), instructions, Purpose::Router, UsagePart::Router, None)
    }

    fn aux_events(
        &self,
        vendor: Vendor,
        model: &'static str,
        purpose: Purpose,
        part: UsagePart,
        bounded: Option<(usize, String)>,
    ) -> AuxEvents {
        let (tx, answer) = oneshot::channel();
        let text = Arc::new(Mutex::new(Some(String::new())));
        let tx = Arc::new(Mutex::new(Some(tx)));
        let me = self.me.clone();
        let asked = Arc::new(Mutex::new(None));
        let ran = asked.clone();
        let stop = Stop::default();
        let closer = stop.clone();
        let done = std::sync::atomic::AtomicBool::new(false);
        let sink: EventSink = Arc::new(move |e| match e {
            EngineEvent::Text(t) => {
                let mut output = text.lock().unwrap_or_else(|e| e.into_inner());
                let mut overflow = false;
                if let Some(value) = output.as_mut() {
                    if bounded.as_ref().is_some_and(|(limit, _)| value.len().saturating_add(t.len()) > *limit) {
                        *output = None;
                        overflow = true;
                    } else {
                        value.push_str(&t);
                    }
                }
                drop(output);
                if overflow {
                    if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
                        let _ = tx.send(None);
                    }
                    stop_router(Some(closer.clone()));
                }
            }
            e @ (EngineEvent::Done { .. } | EngineEvent::Error { .. }) => {
                let final_cost = matches!(e, EngineEvent::Done { .. });
                if final_cost && done.swap(true, std::sync::atomic::Ordering::SeqCst) {
                    return;
                }
                let start = ran.lock().unwrap_or_else(|e| e.into_inner()).take();
                if let Some(core) = me.upgrade() {
                    let (cost, incomplete) = usage::fresh_price(&e, model);
                    let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(start) = start {
                        core.note_span_part(part, vendor, start, model, cost, incomplete);
                    } else if final_cost && bounded.is_some() && cost.is_some() {
                        // Cancellation already settled the in-flight count and call count. A late price adds USD only.
                        let (now, offset) = (core.secs(), core.utc_offset);
                        core.ledger.of_mut(vendor).settle_late_part(part, cost, now, offset);
                        core.save_ledger(true);
                        core.emit_usage();
                    }
                    if let Some((_, conv)) = &bounded
                        && cost.is_some()
                    {
                        core.load(conv);
                        core.add_spend(conv, cost);
                        core.save(conv);
                    }
                }
                let ok = matches!(e, EngineEvent::Done { ok: true, .. });
                if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
                    let _ = tx.send(if ok { text.lock().unwrap_or_else(|e| e.into_inner()).take() } else { None });
                }
            }
            // The router's process sees account-wide news too (Codex hands it to one thread): the ledger must not miss it.
            e @ (EngineEvent::Quota { .. } | EngineEvent::Signals(_)) => {
                if let Some(core) = me.upgrade() {
                    let mut c = core.lock().unwrap_or_else(|e| e.into_inner());
                    c.note_account_event(vendor, e);
                    if c.allows(vendor, family_of(model), purpose, false).is_err() {
                        if bounded.is_some()
                            && let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take()
                        {
                            let _ = tx.send(None);
                        }
                        stop_router(Some(closer.clone()));
                    }
                }
            }
            _ => {}
        });
        AuxEvents { sink, answer, asked, stop }
    }

    pub(super) fn open_aux(
        &mut self,
        vendor: Vendor,
        profile: (&'static str, &str),
        instructions: &str,
        purpose: Purpose,
        part: UsagePart,
        bounded: Option<(usize, String)>,
    ) -> Option<Spare> {
        let (model, effort) = profile;
        self.allows(vendor, family_of(model), purpose, false).ok()?;
        let cli = self.opts.clis.get(&vendor)?.clone();
        let AuxEvents { sink, answer, asked, stop } = self.aux_events(vendor, model, purpose, part, bounded);
        let model_name = model;
        let (cwd, instructions) = (self.opts.data_dir.clone(), Some(instructions.to_string()));
        let (model, effort) = (Some(model.to_string()), Some(effort.to_string()));
        let session = match vendor {
            Vendor::Gemini | Vendor::Local => return None,
            Vendor::Codex => self.open_codex(
                Area::Chat,
                false,
                Permissions::Isolated,
                &cli,
                CodexOpen::new(
                    CodexThread {
                        subagents: None,
                        temporary: false,
                        title: None,
                        leave_plan: false,
                        helper: Default::default(),
                        browse: false,
                        conversations: false,
                        leads: false,
                        progress: false,
                        faber: false,
                        verify: false,
                        cwd,
                        model,
                        effort,
                        resume: None,
                        instructions,
                        research: None,
                        user_name: None,
                        group_instructions: None,
                        permissions: Permissions::Isolated,
                        tuning: Default::default(),
                    },
                    sink,
                ),
            ),
            Vendor::Claude => start_claude(
                ClaudeOptions {
                    bin: cli.command.clone(),
                    cwd,
                    launch: ClaudeLaunch {
                        subagents: None,
                        temporary: false,
                        helper: Default::default(),
                        browse: false,
                        conversations: false,
                        leads: false,
                        progress: false,
                        faber: false,
                        verify: false,
                        area: Area::Chat,
                        model,
                        effort,
                        resume: None,
                        user_hooks: false,
                        permissions: Permissions::Isolated,
                        instructions,
                        research: None,
                        user_name: None,
                        group_instructions: None,
                        flags: self.claude_flags_for(&cli),
                        tuning: Default::default(),
                        tools: Default::default(),
                    },
                    spawn: spawner(&self.opts.spawn, &cli),
                    sandbox: None,
                },
                sink,
            ),
        };
        self.worker_memory.registry.register(session.owned_tree());
        *stop.lock().unwrap_or_else(|e| e.into_inner()) = Some(session.clone());
        self.next_sid += 1;
        Some(Spare { session, answer, id: self.next_sid, vendor, asked, model_name })
    }

    /// Starts a routed first message once its route is known, or the everyday default when the route is late.
    pub(super) fn after_route(
        &mut self,
        id: &str,
        reply_id: &str,
        mut routed: Option<Routed>,
        mut fallback: (Pick, crate::act::Actor, bool),
        text: String,
        images: Vec<Image>,
    ) {
        let waiting = |c: &Core| {
            c.convs.get(id).and_then(|c| c.messages.iter().find(|m| m.id == reply_id)).is_some_and(|m| m.status == Some(Status::Streaming))
        };
        if !waiting(self) {
            return;
        }
        if self.project_requires_publish_approval(id) && routed.as_ref().is_some_and(|r| r.pick().vendor == Vendor::Gemini) {
            routed = None;
        }
        let later = self
            .convs
            .get(id)
            .is_some_and(|c| c.messages.iter().any(|m| m.id != reply_id && m.role == Role::Assistant && m.effort.is_some()));
        // One message uses the late verdict, or leaves it; only the agent's own background work and a turn that finishes the
        // answer (`finishes_answer`) make it wait. A first message sent again starts without the old one.
        let asked = self.convs.get(id).and_then(|c| c.messages.iter().rev().find(|m| m.role == Role::User));
        let late = if later && (finishes_answer(asked) || self.step_up_waits(id)) { None } else { self.late_routes.remove(id) };
        // A first answer that started without its route leaves the router to finish (`ASK_LIMIT` at most): the verdict counts
        // for the next message. For any other, nobody waits for a route that came too late, so its session stops now.
        if routed.is_none()
            && let Some(g) = self.guess.as_mut()
        {
            let asked = self.convs.get(id).and_then(|c| c.messages.iter().rev().find(|m| m.role == Role::User));
            let own = !later && asked.is_some_and(|m| covers(&g.request, &m.text));
            match &g.result {
                // It came between the end of the wait and this moment.
                Some(Some((Some(read), _))) if own && fallback.2 => drop(self.late_routes.insert(id.to_string(), read.asked)),
                None if g.waiters.iter().all(|w| w.is_closed()) => {
                    if own {
                        g.late = Some(id.to_string());
                    } else if g.warm.is_none() && g.late.is_none() {
                        stop_router(g.stop.take());
                    }
                }
                _ => {}
            }
        }
        // A light first answer that never reached its CLI holds nothing either.
        let (role, wanted_model) = if later || self.light(id, fallback.0.vendor) {
            self.by_role(id, reply_id, &fallback.0, routed.as_ref(), late)
        } else {
            (None, None)
        };
        let by_role = role.is_some();
        if let Some(pick) = role {
            (routed, fallback) = (None, (pick, crate::act::Actor::Faber, false));
        }
        if let (Some(r), Some(t)) = (&routed, self.transfers.get_mut(id)) {
            t.check = r.check;
            t.scope = r.scope;
            t.confidence = r.confidence;
        }
        // The router AI is named only when its verdict made the pick; a verdict the table rejected leaves Faber's own fallback.
        let from_router = routed.is_some();
        let previous = self
            .convs
            .get(id)
            .and_then(|c| c.messages.iter().rev().find(|m| m.id != reply_id && m.role == Role::Assistant && m.effort.is_some()))
            .map(|m| (m.vendor, m.model.clone(), m.effort.clone()));
        let mut pick = routed.as_ref().map(|r| r.pick()).unwrap_or(fallback.0);
        let route_reason = pick.reason.starts_with("reason.route.").then(|| pick.reason.clone());
        let only = self.convs.get(id).filter(|c| c.messages.len() > 2).map(|_| pick.vendor);
        let profiles = self.turn_route_profiles(id, only);
        if let [profile] = profiles.as_slice()
            && previous.is_none()
            && (only.is_none() || (Some(profile.model) == pick.model.as_deref() && profile.effort == pick.effort))
        {
            let current =
                PROFILES.iter().find(|p| p.vendor == pick.vendor && Some(p.model) == pick.model.as_deref() && p.effort == pick.effort);
            if only.is_none() || current.is_none_or(|p| (profile.iq, profile.agent) >= (p.iq, p.agent)) {
                pick = Pick {
                    vendor: profile.vendor,
                    model: Some(profile.model.into()),
                    effort: profile.effort.into(),
                    reason: "reason.autoSingleProfile".into(),
                    pace: None,
                };
            }
        } else if previous.is_none() && !from_router && !fallback.2 && profiles.len() > 1 && pick.reason != "reason.autoSimple" {
            pick.reason = "reason.autoImmediate".into();
        }
        if pick.vendor == Vendor::Gemini && !self.auto_antigravity_ready(Some(id)) {
            match self.off_antigravity(self.access(id), pick) {
                Ok(other) => (routed, pick) = (None, other),
                Err(error) => {
                    self.fail_reply(id, reply_id, error);
                    self.step_not_started(id);
                    return;
                }
            }
        }
        let shown_pick = pick.resolved(self.codex_recommended.as_deref(), &self.codex_models);
        // Immediate and single-profile explanations must not erase the route's difficulty for later messages.
        if let Some(reason) = route_reason {
            pick.reason = reason;
        }
        let effort_only = previous.as_ref().is_some_and(|(vendor, model, _)| *vendor == Some(pick.vendor) && *model == pick.model);
        if let Some(m) = self.convs.get_mut(id).and_then(|c| c.messages.find_mut(|m| m.id == reply_id)) {
            m.vendor = Some(pick.vendor);
            m.model = pick.model.clone();
            m.reason = Some(pick.reason.clone());
            m.pace = pick.pace.clone();
            let mut act = crate::act::FaberAct::route(&shown_pick, if from_router { fallback.1 } else { crate::act::Actor::Faber });
            if effort_only {
                act.change = None;
            }
            if let Some(r) = &routed {
                for (key, value) in [("kind", r.kind), ("difficulty", r.difficulty), ("scope", r.scope), ("check", r.check)] {
                    act.params.insert(key.into(), value.into());
                }
                if let Some(wanted) = r.wanted_effort {
                    act.params.insert("wantedEffort".into(), wanted.into());
                    if !r.clears_bar() {
                        act.params.insert("modelBar".into(), "unmet".into());
                    }
                }
            }
            if let Some(wanted) = wanted_model {
                act.params.insert("wantedModel".into(), wanted.into());
            }
            if let Some((vendor, model, Some(effort))) = &previous
                && !by_role
                && *vendor == Some(pick.vendor)
                && *model == pick.model
                && *effort != pick.effort
            {
                let raised = ["low", "medium", "high", "xhigh"].iter().position(|e| *e == pick.effort)
                    > ["low", "medium", "high", "xhigh"].iter().position(|e| e == effort);
                m.reason = Some(if raised { "reason.autoEffortRaised" } else { "reason.autoEffortLowered" }.into());
            }
            if fallback.2 && !matches!(shown_pick.reason.as_str(), "reason.autoSingleProfile" | "reason.autoSimple") {
                act.why = Some("act.why.routerTimeout".into());
            }
            m.acts.push(act);
        }
        // Sent while this pick was still being made, or waiting for the light model this pick replaces.
        if self.set_apart(id) {
            self.emit_queue(id);
        }
        self.save(id);
        if let Err(error) = self.dispatch(id, reply_id, &pick, text, images, false) {
            self.fail_reply(id, reply_id, error);
            self.step_not_started(id);
        }
    }

    /// Stops a wait with no active CLI. Only the person's Stop cancels explicit recovery; closing preserves it.
    pub(super) fn stop_waiting(&mut self, id: &str, stop_recovery: bool) {
        let recovery = stop_recovery && self.transfers.get(id).is_some_and(|t| self.pending_turn(id, &t.reply).is_ok());
        let Some(m) =
            self.convs.get_mut(id).and_then(|c| c.messages.last_mut()).filter(|m| m.status == Some(Status::Streaming) || recovery)
        else {
            return;
        };
        m.status = Some(Status::Stopped);
        m.opening_session = false;
        m.wait_until = None;
        m.error = None;
        m.recovery = None;
        m.permissions = None;
        self.transfers.remove(id);
        let reply_id = m.id.clone();
        self.save(id);
        self.push(id, Some(&reply_id), true);
    }

    /// Gets the router ready when the user starts typing in Auto. Codex answers on its running process; a cold Claude
    /// process takes about 9 s, so one starts now and waits for the question, closing when it goes unused.
    pub(super) fn warm_router(&mut self) {
        if self.opts.ask.is_some() || self.spare.is_some() || self.route_profiles(None).len() == 1 {
            return;
        }
        let codex = self.opts.clis.get(&Vendor::Codex).cloned().filter(|_| self.codex_models.iter().any(|m| m == ROUTER[0].1));
        if let Some(cli) = codex {
            self.codex_server(Area::Chat, false, Permissions::Isolated, &cli);
            return;
        }
        let Some(spare) = self.open_router().filter(|s| s.vendor == Vendor::Claude) else { return };
        let (me, id, idle) = (self.me.clone(), spare.id, self.opts.idle);
        self.spare = Some(spare);
        tokio::spawn(async move {
            tokio::time::sleep(idle).await;
            if let Some(core) = me.upgrade() {
                let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                if core.spare.as_ref().is_some_and(|s| s.id == id) {
                    core.close_spare();
                }
            }
        });
    }

    pub(super) fn close_spare(&mut self) {
        if let Some(spare) = self.spare.take() {
            spare.session.close();
        }
    }
}

/// True when the person asked for a model by hand that the table knows to be weaker than the one that answered.
fn weaker_choice(answer: &Message, choice: &Choice) -> bool {
    let Some(vendor) = Vendor::ALL.into_iter().find(|v| v.name() == choice.vendor) else { return false };
    let rank = |vendor, model: &str, effort: &str| {
        PROFILES.iter().find(|p| p.vendor == vendor && p.model == model && p.effort == effort).map(|p| (p.iq, p.agent))
    };
    let (Some(then), Some(model), Some(now)) = (answer.vendor, choice.model.as_deref(), answer.model.as_deref()) else { return false };
    let asked = rank(vendor, pinned(vendor, model), choice.effort.unwrap_or_default().name());
    let had = rank(then, now, answer.effort.as_deref().unwrap_or("medium"));
    matches!((asked, had), (Some(a), Some(h)) if a < h)
}

pub(super) fn stop_router(stop: Option<Stop>) {
    if let Some(session) = stop.and_then(|s| s.lock().unwrap_or_else(|e| e.into_inner()).take()) {
        session.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn effort_conversation(engine: &Engine) -> (String, Pick) {
        let id = super::super::answer::tests::seed(engine, Session::from_fn(|_| {}), &[("answer", &[])]);
        let pick = Pick {
            vendor: Vendor::Claude,
            model: Some("claude-sonnet-5-6".into()),
            effort: "high".into(),
            reason: "reason.route.code.hard".into(),
            pace: None,
        };
        engine.with(|c| {
            let conv = c.convs.get_mut(&id).unwrap();
            conv.sessions.insert(Vendor::Claude, "saved-session".into());
            conv.choice = Some(auto_send("").choice);
            let m = conv.messages.last_mut().unwrap();
            m.model = pick.model.clone();
            m.effort = Some(pick.effort.clone());
            m.reason = Some(pick.reason.clone());
            m.status = Some(Status::Done);
            let live = c.live.get_mut(&id).unwrap();
            live.model = pick.model.clone();
            live.effort = pick.effort.clone();
            live.turn = None;
            c.opts.clis.insert(Vendor::Claude, live.cli.clone());
        });
        (id, pick)
    }

    #[tokio::test]
    async fn auto_effort_later_typing_opens_no_router_until_a_draft_fires() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let (id, _) = effort_conversation(&engine);
        engine.note_account_events(
            Vendor::Claude,
            vec![EngineEvent::Signals(crate::signals::Signals { billing: Some(Billing::Subscription), ..Default::default() })],
        );
        let launches = Arc::new(Mutex::new(0));
        engine.with(|c| {
            let seen = launches.clone();
            c.opts.spawn = Arc::new(move |_, _, _| {
                *seen.lock().unwrap() += 1;
                Err(std::io::Error::other("fake router"))
            });
            // Preparing the answering process is irrelevant to the router's warm-up.
            c.convs.get_mut(&id).unwrap().working_folder = Some(dir.work().to_string_lossy().into_owned());
        });
        let warm = WarmRequest { conversation_id: Some(id.clone()), area: Area::Chat, project_id: None, choice: auto_send("").choice };
        engine.warm(warm.clone());
        assert_eq!(*launches.lock().unwrap(), 0, "typing a later message must not open a spare router");
        engine.route_draft(warm, "classify this draft".into());
        wait_for(|| *launches.lock().unwrap() > 0).await;
        let count = *launches.lock().unwrap();
        engine.warm(WarmRequest { conversation_id: None, area: Area::Chat, project_id: None, choice: auto_send("").choice });
        assert!(*launches.lock().unwrap() > count, "first-message warm-up stays enabled");
        engine.shutdown();
    }

    #[tokio::test]
    async fn auto_effort_busy_lowering_is_held_and_does_not_count() {
        for busy in ["turn", "background", "writers", "compacting"] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let (id, pick) = effort_conversation(&engine);
            engine.with(|c| {
                let easy = Asked { kind: "chat", difficulty: "easy", check: "glance", scope: "tight", confidence: 0.95 };
                let prior = c.table_at(&id, &easy, Some(pick.vendor), Some(&pick), false, &Reading::default()).unwrap();
                c.convs
                    .get_mut(&id)
                    .unwrap()
                    .messages
                    .last_mut()
                    .unwrap()
                    .acts
                    .push(crate::act::FaberAct::route(&pick, crate::act::Actor::Faber));
                c.convs
                    .get_mut(&id)
                    .unwrap()
                    .messages
                    .last_mut()
                    .unwrap()
                    .acts
                    .last_mut()
                    .unwrap()
                    .params
                    .insert("wantedEffort".into(), prior.wanted_effort.unwrap().into());
                match busy {
                    "turn" => c.live.get_mut(&id).unwrap().turn = Some("answer".into()),
                    "background" => {
                        let l = &c.live[&id];
                        c.background.update(
                            &id,
                            l.sid,
                            l.vendor,
                            &l.session,
                            crate::background::Update::Start {
                                id: "shell".into(),
                                command: "work".into(),
                                stoppable: false,
                                turn_ended: true,
                            },
                            1,
                        );
                    }
                    "writers" => c.handle(&id, 1, EngineEvent::Writers { active: vec!["agent".into()], unknown: false }),
                    _ => c.convs.get_mut(&id).unwrap().compacting = true,
                }
                let held = c.table_at(&id, &easy, Some(pick.vendor), Some(&pick), false, &Reading::default()).unwrap();
                assert_eq!(held.profile.effort, "high", "{busy}: never restart over ongoing work");
                assert_eq!(held.wanted_effort, Some("high"), "{busy}: held work must break consecutive reductions");
                let mut lower = pick.clone();
                lower.effort = "medium".into();
                let hard = Asked { kind: "code", difficulty: "hard", ..easy };
                assert_eq!(
                    c.table_at(&id, &hard, Some(pick.vendor), Some(&lower), false, &Reading::default()).unwrap().profile.effort,
                    "high",
                    "raises stay immediate"
                );
            });
            engine.shutdown();
        }
    }

    #[tokio::test]
    async fn auto_effort_lowering_requires_a_resumable_conversation() {
        for vendor in [Vendor::Claude, Vendor::Codex] {
            for temporary in [false, true] {
                let dir = crate::workspace::TestRoot::new();
                let (engine, _) = super::super::answer::tests::engine(&dir);
                let (id, mut pick) = effort_conversation(&engine);
                pick.vendor = vendor;
                if vendor == Vendor::Codex {
                    pick.model = Some("gpt-6.2-sol".into());
                }
                engine.with(|c| {
                    let conv = c.convs.get_mut(&id).unwrap();
                    conv.temporary = temporary;
                    conv.sessions.clear();
                    if temporary {
                        conv.sessions.insert(vendor, "saved-session".into());
                    }
                    let m = conv.messages.last_mut().unwrap();
                    let mut act = crate::act::FaberAct::route(&pick, crate::act::Actor::Faber);
                    act.params.insert("wantedEffort".into(), "medium".into());
                    m.acts.push(act);
                    let easy = Asked { kind: "chat", difficulty: "easy", check: "glance", scope: "tight", confidence: 0.95 };
                    let held = c.table_at(&id, &easy, Some(vendor), Some(&pick), false, &Reading::default()).unwrap();
                    assert_eq!(held.profile.effort, "high", "{vendor:?}, temporary={temporary}");
                    assert_eq!(held.wanted_effort, Some("high"));
                    pick.effort = "medium".into();
                    let hard = Asked { kind: "code", difficulty: "hard", scope: "open", ..easy };
                    assert_eq!(
                        c.table_at(&id, &hard, Some(vendor), Some(&pick), false, &Reading::default()).unwrap().profile.effort,
                        if vendor == Vendor::Claude { "high" } else { "xhigh" }
                    );
                });
                engine.shutdown();
            }
        }
    }

    #[tokio::test]
    async fn auto_effort_steering_preserves_the_plan_limit_handover_guard() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let (id, _) = effort_conversation(&engine);
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().reason = Some("reason.moved.limit".into());
            c.live.get_mut(&id).unwrap().turn = Some("answer".into());
        });
        queued_verdict(&engine, &id);
        engine.with(|c| {
            c.live.get_mut(&id).unwrap().steering.push("queued".into());
            c.taken_in(&id, Some("queued".into()));
            assert_eq!(c.convs[&id].messages.last().unwrap().reason.as_deref(), Some("reason.moved.limit"));
            assert!(c.next_route(&id).is_none(), "steering must not re-enable Auto after a hand-over");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn auto_effort_no_verdict_keeps_the_previous_reason() {
        for reason in ["reason.autoDefault", "reason.autoOnly", "reason.route.code.hard"] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let (id, mut pick) = effort_conversation(&engine);
            engine.note_account_events(
                Vendor::Claude,
                vec![EngineEvent::Signals(crate::signals::Signals { billing: Some(Billing::Subscription), ..Default::default() })],
            );
            pick.reason = reason.into();
            engine.with(|c| {
                let conv = c.convs.get_mut(&id).unwrap();
                conv.messages.last_mut().unwrap().reason = Some(reason.into());
                conv.messages.push(Message::new("question".into(), Role::User, "later".into(), 2));
                let mut reply = Message::new("later".into(), Role::Assistant, String::new(), 2);
                reply.status = Some(Status::Streaming);
                conv.messages.push(reply);
                c.after_route(&id, "later", None, (pick, crate::act::Actor::Faber, false), "later".into(), vec![]);
                let reply = c.convs[&id].messages.last().unwrap();
                assert_eq!(reply.reason.as_deref(), Some(reason));
                assert_eq!(reply.acts.last().unwrap().why.as_deref(), Some(reason));
            });
            engine.shutdown();
        }
    }

    fn queued_verdict(engine: &Engine, id: &str) {
        engine.with(|c| {
            let conv = c.convs.get_mut(id).unwrap();
            conv.messages.last_mut().unwrap().status = Some(Status::Done);
            conv.queued.push(QueuedTurn {
                id: "queued".into(),
                text: "hard request".into(),
                images: None,
                attachments: None,
                choice: auto_send("").choice,
                at: now(),
                sending: false,
                held: false,
                after: false,
                wake: None,
            });
            c.live.get_mut(id).unwrap().turn = None;
            c.queued_routes.insert(
                "queued".into(),
                QueuedRoute {
                    conversation: id.into(),
                    only: Some(Vendor::Claude),
                    answer: Some((
                        Some(OneRead::from_asked(Asked {
                            kind: "code",
                            difficulty: "hard",
                            check: "machine",
                            scope: "open",
                            confidence: 0.95,
                        })),
                        crate::act::Actor::Faber,
                    )),
                },
            );
        });
    }

    #[tokio::test]
    async fn queued_verdict_survives_keep_going_dispatch_and_refused_admission() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("reply", &[])]);
        queued_verdict(&engine, &id);
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().keep_going = Some(KeepGoing::default());
            c.installing = true;
            c.keep_going_after(&id, Some("reply".into()));
            assert_eq!(c.convs[&id].queued[0].id, "queued");
            assert!(c.queued_routes.contains_key("queued"), "refused admission must retain the ready verdict with its message");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_queued_message_the_router_read_as_another_subject_is_known_as_one() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("reply", &[])]);
        queued_verdict(&engine, &id);
        engine.with(|c| {
            assert!(!c.queued_new_subject("queued") && !c.queued_new_subject("nothing read"));
            if let Some((Some(read), _)) = c.queued_routes.get_mut("queued").unwrap().answer.as_mut() {
                read.new_subject = true;
            }
            assert!(c.queued_new_subject("queued"), "taken_in then leaves it out of the request");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn queued_verdicts_leave_with_edits_removal_deletion_or_consumption_and_check_the_vendor() {
        for action in ["edit", "remove", "delete", "consume", "vendor"] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("reply", &[])]);
            queued_verdict(&engine, &id);
            match action {
                "edit" => engine.edit_queued(&id, "queued", "changed").unwrap(),
                "remove" => engine.remove_queued(&id, "queued"),
                "delete" => engine.with(|c| c.remove(&id).unwrap()),
                _ => engine.with(|c| {
                    let vendor = if action == "vendor" { Vendor::Codex } else { Vendor::Claude };
                    let answer = c.queued_route("queued", Some(vendor)).try_recv().unwrap();
                    assert_eq!(answer.is_some(), action == "consume");
                    assert!(c.queued_route("queued", Some(vendor)).try_recv().unwrap().is_none(), "a verdict is consumed once");
                }),
            }
            assert!(engine.with(|c| c.queued_routes.is_empty()), "{action} must release its snapshot");
            engine.shutdown();
        }
    }

    fn auto_send(text: &str) -> SendRequest {
        SendRequest {
            conversation_id: None,
            area: Area::Chat,
            project_id: None,
            text: text.into(),
            images: vec![],
            files: vec![],
            choice: Choice { vendor: "auto".into(), model: None, effort: None },
        }
    }
    async fn wait_for(mut ready: impl FnMut() -> bool) {
        tokio::time::timeout(Duration::from_secs(30), async {
            while !ready() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("fake CLI did not reach the expected state");
    }
    async fn draft_finished(engine: &Engine, text: &str) {
        wait_for(|| engine.with(|c| c.guess.as_ref().is_some_and(|g| g.request == text && g.result.is_some()))).await;
    }
    async fn turn_finished(engine: &Engine, id: &str, turn: usize) -> Message {
        wait_for(|| engine.open(id).is_some_and(|c| c.messages.get(turn * 2 + 1).is_some_and(|m| m.status == Some(Status::Done)))).await;
        engine.open(id).unwrap().messages[turn * 2 + 1].clone()
    }
    // A native fake CLI: each draft has its own verdict; the second one cannot finish until the test releases it.
    async fn three_message_fallback(vendor: Vendor, path: &str) {
        use crate::events::EngineEvent;
        use crate::proc::{Proc, Spawner};
        use serde_json::json;
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
        async fn emit(output: &mut tokio::io::DuplexStream, msg: serde_json::Value) {
            output.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        }

        let dir = crate::workspace::TestRoot::new();
        let drafts = Arc::new(Mutex::new(Vec::new()));
        let release = Arc::new(tokio::sync::Notify::new());
        let (seen, held) = (drafts.clone(), release.clone());
        let queued = matches!(path, "queue" | "steer" | "other");
        let spawn: Spawner = Arc::new(move |_, args, _| {
            let (stdin, input) = tokio::io::duplex(65536);
            let (mut output, stdout) = tokio::io::duplex(65536);
            let mut input = tokio::io::BufReader::new(input);
            let model = args.windows(2).find(|p| p[0] == "--model").map(|p| p[1].clone()).unwrap_or_default();
            let claude_router = args.iter().any(|s| s.contains("You classify"));
            let (seen, held) = (seen.clone(), held.clone());
            tokio::spawn(async move {
                let mut threads = BTreeMap::new();
                let mut line = String::new();
                while input.read_line(&mut line).await.unwrap_or(0) > 0 {
                    let msg: serde_json::Value = serde_json::from_str(&line).unwrap();
                    line.clear();
                    let method = msg["method"].as_str().unwrap_or_default();
                    if matches!(method, "thread/start" | "thread/resume") {
                        let id = msg["params"]["threadId"].as_str().map(str::to_string).unwrap_or_else(|| format!("thread-{}", msg["id"]));
                        threads.insert(id.clone(), msg["params"]["baseInstructions"].as_str().unwrap_or_default().contains("You classify"));
                        emit(&mut output, json!({"id":msg["id"],"result":{"model":msg["params"]["model"],"thread":{"id":id,"turns":[]}}}))
                            .await;
                        continue;
                    }
                    if method == "config/read" {
                        emit(&mut output, json!({"id":msg["id"],"result":{"config":{}}})).await;
                        continue;
                    }
                    if method == "thread/unsubscribe" {
                        emit(&mut output, json!({"id":msg["id"],"result":{"status":"unsubscribed"}})).await;
                        continue;
                    }
                    if method != "turn/start" && msg["type"] != "user" {
                        if !msg["id"].is_null() {
                            emit(&mut output, json!({"id":msg["id"],"result":{}})).await;
                        }
                        continue;
                    }
                    let router =
                        if vendor == Vendor::Claude { claude_router } else { threads[msg["params"]["threadId"].as_str().unwrap()] };
                    let text =
                        if vendor == Vendor::Claude { msg["message"]["content"].to_string() } else { msg["params"]["input"].to_string() };
                    let hard = text.contains("billing service");
                    if router {
                        seen.lock().unwrap().push(text.clone());
                        if text.contains("pong") {
                            held.notified().await;
                        }
                    }
                    let answer = if router {
                        json!({"kind":if hard {"code"} else {"chat"},"difficulty":if hard {"hard"} else {"easy"},"confidence":0.95})
                            .to_string()
                    } else {
                        "Answer".into()
                    };
                    if vendor == Vendor::Claude {
                        emit(&mut output, json!({"type":"system","subtype":"init","session_id":"test","model":model})).await;
                        emit(
                            &mut output,
                            json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":answer}}}),
                        )
                        .await;
                        if !router && queued {
                            continue;
                        }
                        emit(
                            &mut output,
                            json!({"type":"result","subtype":"success","is_error":false,"result":answer,"total_cost_usd":0.001,"usage":{}}),
                        )
                        .await;
                    } else {
                        let thread = &msg["params"]["threadId"];
                        emit(&mut output, json!({"id":msg["id"],"result":{"turn":{"id":"turn","status":"inProgress","items":[]}}})).await;
                        emit(&mut output, json!({"method":"turn/started","params":{"threadId":thread,"turn":{"id":"turn"}}})).await;
                        emit(&mut output, json!({"method":"item/agentMessage/delta","params":{"threadId":thread,"turnId":"turn","itemId":"answer","delta":answer}})).await;
                        if !router && queued {
                            continue;
                        }
                        emit(&mut output, json!({"method":"turn/completed","params":{"threadId":thread,"turn":{"id":"turn","status":"completed","items":[]}}})).await;
                    }
                }
            });
            Ok(Proc { stdin: Box::new(stdin), stdout: Box::new(stdout), stderr: None, child: None, contained: None })
        });
        let engine = Engine::new(
            EngineOptions {
                data_dir: dir.path().into(),
                #[cfg(windows)]
                chat_dir: dir.work().into(),
                clis: BTreeMap::from([(vendor, Cli { command: "fake".into(), prefix: vec![] })]),
                spawn,
                windows: false,
                claude_env_billed: false,
                max_warm: 3,
                idle: Duration::from_secs(120),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap();
        engine.note_account_events(
            vendor,
            vec![EngineEvent::Signals(crate::signals::Signals {
                billing: Some(crate::budget::Billing::Subscription),
                ..Default::default()
            })],
        );
        engine.set_codex_models(vec!["gpt-6-luna".into(), "gpt-6.2-sol".into()], Some("gpt-6.2-sol".into()));
        let warm = |id| WarmRequest {
            conversation_id: id,
            area: Area::Chat,
            project_id: None,
            choice: Choice { vendor: "auto".into(), model: None, effort: None },
        };
        engine.route_draft(warm(None), "In one sentence: why is the sky blue?".into());
        // A finished first draft warms the answering CLI, then Send consumes the cached verdict.
        draft_finished(&engine, "In one sentence: why is the sky blue?").await;
        let id = engine.send(auto_send("In one sentence: why is the sky blue?")).unwrap();
        engine.rename(&id, "Three messages");
        if queued {
            wait_for(|| engine.open(&id).unwrap().messages[1].text == "Answer").await;
            assert_eq!(engine.open(&id).unwrap().messages[1].reason.as_deref(), Some("reason.route.chat.easy"));
            let send = || engine.send(SendRequest { conversation_id: Some(id.clone()), ..auto_send("A queued followup") }).unwrap();
            if path == "steer" {
                send();
            }
            let pending = "Reply with just the word: pong";
            engine.route_draft(warm(Some(id.clone())), pending.into());
            wait_for(|| drafts.lock().unwrap().len() == 2).await;
            let owner = if path == "other" { engine.with(|c| c.blank(Area::Chat, None)) } else { id.clone() };
            engine.route_draft(warm(Some(owner.clone())), "A queued draft".into());
            assert!(engine.with(|c| c.next_draft.as_ref().is_some_and(|d| d.warm == owner)));
            if path == "steer" {
                let item = engine.open(&id).unwrap().queued[0].id.clone();
                engine.send_queued(&id, &item).unwrap();
                assert!(engine.open(&id).unwrap().queued[0].sending);
            } else {
                send();
                assert_eq!(engine.open(&id).unwrap().queued.len(), 1);
            }
            assert_eq!(
                engine.with(|c| c.next_draft.is_some()),
                path == "other",
                "accepted sends discard only their conversation's queued draft"
            );
            release.notify_one();
            draft_finished(&engine, if path == "other" { "A queued draft" } else { pending }).await;
            assert_eq!(drafts.lock().unwrap().len(), if path == "other" { 3 } else { 2 }, "sending must not spend quota on a queued draft");
            engine.shutdown();
            return;
        }
        let first = turn_finished(&engine, &id, 0).await;
        assert_eq!(first.reason.as_deref(), Some("reason.route.chat.easy"));
        let second_text = "Reply with just the word: pong";
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs_f64();
        let single_profile = |used| {
            if vendor == Vendor::Codex {
                engine.set_codex_models(
                    if used { vec!["gpt-6-luna".into()] } else { vec!["gpt-6-luna".into(), "gpt-6.2-sol".into()] },
                    Some("gpt-6-luna".into()),
                );
            } else {
                engine.note_account_events(
                    vendor,
                    ["seven_day_fable", "seven_day_opus", "seven_day_sonnet"]
                        .map(|window| EngineEvent::Quota {
                            window: window.into(),
                            used: if used { 1.0 } else { 0.0 },
                            resets_at: now + if used { 3600.0 } else { 7200.0 },
                        })
                        .to_vec(),
                );
            }
        };
        if path == "pending" {
            engine.route_draft(warm(Some(id.clone())), second_text.into());
            wait_for(|| drafts.lock().unwrap().len() == 2).await;
        } else if path == "single" {
            single_profile(true);
        }
        engine.send(SendRequest { conversation_id: Some(id.clone()), ..auto_send(second_text) }).unwrap();
        let second = turn_finished(&engine, &id, 1).await;
        assert_eq!(second.model, first.model);
        assert_eq!(second.reason, first.reason, "a later fallback silently keeps the previous reason");
        assert_eq!(second.acts[0].why, first.reason);
        if path == "pending" {
            release.notify_one();
            draft_finished(&engine, second_text).await;
            assert_eq!(engine.open(&id).unwrap().messages[3].model, first.model, "a late classifier cannot change the sent turn");
        }
        if path == "single" {
            single_profile(false);
        }
        let hard = "Now refactor my billing service";
        engine.route_draft(warm(Some(id.clone())), hard.into());
        let expected = if path == "pending" { 3 } else { 2 };
        if engine.with(|c| c.guess.as_ref().is_some_and(|g| g.request == hard)) {
            draft_finished(&engine, hard).await;
        }
        engine.send(SendRequest { conversation_id: Some(id.clone()), ..auto_send(hard) }).unwrap();
        let third = turn_finished(&engine, &id, 2).await;
        assert_eq!(third.vendor, Some(vendor));
        if vendor == Vendor::Codex {
            assert_eq!(third.reason.as_deref(), Some("reason.autoEffortRaised"));
            assert_eq!(third.model, first.model, "Sol already clears easy; harder work raises its effort");
            assert_eq!(third.effort.as_deref(), Some("xhigh"));
        } else {
            assert_eq!(third.reason.as_deref(), Some("reason.route.code.hard"));
            assert_ne!(third.model, first.model);
        }
        assert_eq!(drafts.lock().unwrap().len(), expected);
        assert_eq!(engine.open(&id).unwrap().messages[3].reason.as_deref(), Some("reason.route.chat.easy"));
        let saved = engine.with(|c| c.store.get(&id).unwrap());
        assert_eq!(saved.messages[3].reason.as_deref(), Some("reason.route.chat.easy"));
        assert_eq!(saved.messages[3].acts[0].why, second.acts[0].why);
        engine.shutdown();
    }

    #[tokio::test]
    async fn three_messages_preserve_routing_after_a_pending_draft() {
        three_message_fallback(Vendor::Claude, "pending").await;
    }

    #[tokio::test]
    async fn three_messages_preserve_routing_after_a_pending_draft_codex() {
        three_message_fallback(Vendor::Codex, "pending").await;
    }

    #[tokio::test]
    async fn three_messages_preserve_routing_after_a_cold_followup() {
        three_message_fallback(Vendor::Claude, "cold").await;
    }

    #[tokio::test]
    async fn three_messages_preserve_routing_after_a_cold_followup_codex() {
        three_message_fallback(Vendor::Codex, "cold").await;
    }

    #[tokio::test]
    async fn three_messages_preserve_routing_after_one_profile_recovers() {
        three_message_fallback(Vendor::Claude, "single").await;
    }

    #[tokio::test]
    async fn three_messages_preserve_routing_after_one_profile_recovers_codex() {
        three_message_fallback(Vendor::Codex, "single").await;
    }

    #[tokio::test]
    async fn queued_send_discards_pending_draft_claude() {
        three_message_fallback(Vendor::Claude, "queue").await;
    }

    #[tokio::test]
    async fn queued_send_discards_pending_draft_codex() {
        three_message_fallback(Vendor::Codex, "queue").await;
    }

    #[tokio::test]
    async fn queued_steer_discards_pending_draft_claude() {
        three_message_fallback(Vendor::Claude, "steer").await;
    }

    #[tokio::test]
    async fn queued_steer_discards_pending_draft_codex() {
        three_message_fallback(Vendor::Codex, "steer").await;
    }

    #[tokio::test]
    async fn queued_send_preserves_other_conversation_draft_claude() {
        three_message_fallback(Vendor::Claude, "other").await;
    }

    #[tokio::test]
    async fn queued_send_preserves_other_conversation_draft_codex() {
        three_message_fallback(Vendor::Codex, "other").await;
    }

    #[tokio::test]
    async fn router_send_discards_queued_draft_work_for_that_conversation() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.with(|c| {
            c.next_draft = Some(Draft { request: "queued".into(), warm: "sent".into(), only: None });
            drop(c.route_for("sent", "queued", 0, None));
            assert!(c.next_draft.is_none(), "sending must not start another classifier later for already-sent text");
            c.next_draft = Some(Draft { request: "other".into(), warm: "other-conversation".into(), only: None });
            drop(c.route_for("sent", "queued", 0, None));
            assert!(c.next_draft.is_some(), "another conversation still owns its draft");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_first_message_nobody_routed_while_typing_asks_the_router_on_send_and_a_pending_one_is_waited_for() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let asked_router = Arc::new(Mutex::new(Vec::<String>::new()));
        let (verdict_tx, answer) = oneshot::channel();
        let mut cold = engine.with(|c| {
            c.opts.clis.insert(Vendor::Claude, Cli { command: "fake".into(), prefix: vec![] });
            c.ledger.claude.billing = Billing::Subscription;
            assert!(c.opts.ask.is_none());
            assert!(c.route_profiles(None).len() > 1);
            let seen = asked_router.clone();
            let session = Session::from_fn(move |command| {
                if let crate::events::SessionCommand::Send(turn) = command {
                    seen.lock().unwrap().push(turn.text);
                }
            });
            c.spare =
                Some(Spare { session, answer, id: 0, vendor: Vendor::Claude, asked: Default::default(), model_name: "claude-haiku-5-5" });
            // A pasted request in Chat, sent before any draft route: 2026-11-11 it started on the everyday model unread.
            let mut cold = c.route_for("sent", "Use the strongest model and the highest effort for this video.", 0, None);
            assert!(cold.try_recv().is_err(), "the send waits for the router instead of starting the everyday model");
            assert!(c.guess.as_ref().is_some_and(|g| g.waiters.len() == 1), "the send subscribes to the router it started");
            cold
        });
        assert_eq!(asked_router.lock().unwrap().len(), 1, "the router reads the sent text");
        assert!(asked_router.lock().unwrap()[0].contains("strongest model"));
        let line = r#"{"kind":"writing","difficulty":"hard","check":"glance","scope":"open","best":true,"confidence":0.9}"#;
        verdict_tx.send(Some(line.to_string())).unwrap();
        let (verdict, _) = tokio::time::timeout(ROUTE_BUDGET, &mut cold).await.unwrap().unwrap().unwrap();
        assert_eq!(verdict.unwrap().asked.scope, "open best");
        engine.with(|c| {
            assert!(waits(true, true), "a finished route is always used");
            assert!(!waits(false, true), "a later message keeps its model and never waits");
            c.guess = Some(Guess {
                request: "question".into(),
                result: None,
                actor: crate::act::Actor::Faber,
                waiters: vec![],
                warm: Some("sent".into()),
                only: None,
                stop: None,
                late: None,
            });
            let mut pending = c.route_for("sent", "question", 0, None);
            assert!(pending.try_recv().is_err(), "the send waits for the classifier that is reading its text");
            assert_eq!(c.guess.as_ref().unwrap().waiters.len(), 1, "the send subscribes to the pending answer");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn antigravity_auto_requires_sign_in_and_a_confirmed_tier_and_honors_backoff() {
        use crate::account::AccountStatus;

        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let now = 2_000_000_000.0;
        engine.set_time_source(Arc::new(move || now));
        let vendor = Vendor::Gemini;
        let allowed = || engine.with(|c| c.allows(vendor, None, Purpose::UserTurn { by_hand: false }, false));
        let plan = |id| crate::signals::antigravity_plan(&serde_json::json!({"_meta": {"antigravity": {"tier": {"id": id, "name": id}}}}));

        engine.with(|c| {
            c.opts.clis.insert(vendor, Cli { command: "fake".into(), prefix: vec![] });
            c.ledger.gemini.billing = Billing::Subscription;
        });
        assert_eq!(allowed(), Err(Why::Billing), "billing alone does not confirm sign-in");
        engine.note_antigravity_account(AccountStatus::SignedIn, Some(plan("free-tier")));
        assert_eq!(allowed(), Err(Why::Billing));
        engine.note_antigravity_account(AccountStatus::SignedIn, Some(plan("g1-pro-tier")));
        assert_eq!(allowed(), Ok(()), "the tier suffices without a quota reading");
        engine.with(|c| assert!(!c.route_profiles(Some(vendor)).is_empty(), "the signed-in subscription enters Auto"));
        let project = engine.add_project(&dir.path().to_string_lossy()).unwrap();
        let id = engine.with(|c| c.blank(Area::Project, Some(project.id.clone())));
        engine.with(|c| assert!(!c.turn_route_profiles(&id, None).is_empty(), "Antigravity is the only connected provider"));
        engine.apply_project_rules(&project.id, "Ask before publishing").unwrap();
        engine.with(|c| {
            assert!(c.turn_route_profiles(&id, None).is_empty(), "the single-profile shortcut must not offer Antigravity");
            assert!(!c.route_profiles(Some(vendor)).is_empty(), "the restriction belongs only to the project");
        });

        engine.note_antigravity_out(None);
        assert_eq!(allowed(), Err(Why::Exhausted));
        engine.with(|c| assert!(c.route_profiles(Some(vendor)).is_empty()));
        engine.set_time_source(Arc::new(move || now + crate::budget::AGY_BACKOFF + 1.0));
        assert_eq!(allowed(), Ok(()));
        engine.note_antigravity_account(AccountStatus::SignedOut, None);
        assert_eq!(allowed(), Err(Why::Billing));
        engine.with(|c| assert!(c.route_profiles(Some(vendor)).is_empty()));
        engine.shutdown();
    }

    #[tokio::test]
    async fn quota_filter_keeps_both_luna_efforts_and_skips_routing_when_none_are_usable() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.with(|c| {
            for vendor in [Vendor::Claude, Vendor::Codex] {
                c.opts.clis.insert(vendor, Cli { command: "fake".into(), prefix: vec![] });
                c.ledger.of_mut(vendor).billing = Billing::Subscription;
            }
            c.codex_models = vec!["gpt-6-luna".into()];
            c.opts.ask = Some(Arc::new(|_| panic!("the exhausted subscription is not a choice")));
        });
        engine.note_account_events(
            Vendor::Claude,
            vec![EngineEvent::Quota { window: "five_hour".into(), used: 1.0, resets_at: unix_secs() + 3600.0 }],
        );
        engine.with(|c| {
            let usable = c.route_profiles(None);
            assert_eq!(
                usable.iter().map(|p| (p.vendor, p.model, p.effort)).collect::<Vec<_>>(),
                [(Vendor::Codex, "gpt-6-luna", "high"), (Vendor::Codex, "gpt-6-luna", "medium")]
            );
            assert!(c.route_profiles(Some(Vendor::Claude)).is_empty());
        });
        engine.note_account_events(
            Vendor::Codex,
            vec![EngineEvent::Quota { window: "five_hour".into(), used: 1.0, resets_at: unix_secs() + 3600.0 }],
        );
        let mut answer = engine.with(|c| {
            assert!(c.route_profiles(None).is_empty());
            c.route_for("sent", "test", 0, None)
        });
        assert_eq!(answer.try_recv().unwrap(), None, "no task, timeout or model request is needed");
        assert!(engine.ledger().codex.unmetered.is_empty());
        engine.shutdown();
    }

    #[tokio::test]
    async fn creative_aux_events_bound_output_and_settle_cost_once() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("turn", &[])]);
        let AuxEvents { sink, answer, asked, stop } = engine.with(|c| {
            c.begin_unbounded(Vendor::Claude).unwrap();
            c.aux_events(
                Vendor::Claude,
                "claude-sonnet-5-6",
                Purpose::UserTurn { by_hand: false },
                UsagePart::CreativeJudge,
                Some((4, id.clone())),
            )
        });
        *asked.lock().unwrap() = Some(engine.with(|c| c.secs()));
        let closed = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let got = closed.clone();
        *stop.lock().unwrap() = Some(Session::from_fn(move |command| {
            if matches!(command, crate::events::SessionCommand::Close) {
                got.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }
        }));
        sink(EngineEvent::Text("éé".into())); // Exactly four UTF-8 bytes.
        sink(EngineEvent::Text("x".into()));
        sink(EngineEvent::Text("ignored after overflow".into()));
        assert_eq!(answer.await.unwrap(), None);
        assert_eq!(closed.load(std::sync::atomic::Ordering::SeqCst), 1);
        let done = EngineEvent::Done {
            ok: true,
            reason: "done".into(),
            cost_total_usd: Some(0.25),
            input_tokens: 0,
            output_tokens: 0,
            cache_read_tokens: 0,
            cache_write_tokens: 0,
            cache_write_1h_tokens: 0,
            incomplete: false,
        };
        sink(done.clone());
        sink(done);
        engine.with(|c| {
            assert_eq!(c.convs[&id].spent_usd, 0.25);
            assert_eq!(crate::project::budget::Budget::load(&c.ledger).unwrap().unbounded[&Vendor::Claude], 0);
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn creative_aux_quota_revocation_closes_and_refuses_the_answer() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let AuxEvents { sink, answer, stop, .. } = engine.with(|c| {
            c.aux_events(
                Vendor::Claude,
                "claude-sonnet-5-6",
                Purpose::UserTurn { by_hand: false },
                UsagePart::CreativeJudge,
                Some((4096, "synthetic".into())),
            )
        });
        let closed = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let got = closed.clone();
        *stop.lock().unwrap() = Some(Session::from_fn(move |command| {
            if matches!(command, crate::events::SessionCommand::Close) {
                got.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }
        }));
        sink(EngineEvent::Signals(crate::signals::Signals { billing: Some(crate::budget::Billing::UsageBilled), ..Default::default() }));
        assert_eq!(answer.await.unwrap(), None);
        assert_eq!(closed.load(std::sync::atomic::Ordering::SeqCst), 1);
        engine.shutdown();
    }

    #[tokio::test]
    async fn creative_late_cost_after_cancel_is_counted_once_without_settling_another_request() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("turn", &[])]);
        let AuxEvents { sink, asked, .. } = engine.with(|c| {
            c.begin_unbounded(Vendor::Claude).unwrap();
            c.aux_events(
                Vendor::Claude,
                "claude-sonnet-5-6",
                Purpose::UserTurn { by_hand: false },
                UsagePart::CreativeJudge,
                Some((4096, id.clone())),
            )
        });
        *asked.lock().unwrap() = Some(engine.with(|c| c.secs()));
        engine.with(|c| {
            let start = asked.lock().unwrap().take().unwrap();
            c.note_span(Vendor::Claude, start, "claude-sonnet-5-6", None, true);
            c.begin_unbounded(Vendor::Claude).unwrap(); // A different request is still active.
            c.try_save(&id).unwrap();
            c.convs.remove(&id); // The stopped conversation can leave the in-memory cache before its final price arrives.
        });
        sink(EngineEvent::Error { message: "closed".into(), fatal: true });
        let done = EngineEvent::Done {
            ok: false,
            reason: "cancelled".into(),
            cost_total_usd: Some(0.25),
            input_tokens: 0,
            output_tokens: 0,
            cache_read_tokens: 0,
            cache_write_tokens: 0,
            cache_write_1h_tokens: 0,
            incomplete: false,
        };
        sink(done.clone());
        sink(done);
        engine.with(|c| {
            assert_eq!(c.convs[&id].spent_usd, 0.25);
            assert_eq!(crate::project::budget::Budget::load(&c.ledger).unwrap().unbounded[&Vendor::Claude], 1);
            assert_eq!(c.ledger.of(Vendor::Claude).own_spend.values().sum::<f64>(), 0.25);
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn rewind_a_guessed_project_route_never_starts_before_its_message() {
        let data = crate::workspace::TestRoot::new();
        let engine = Engine::new(
            EngineOptions {
                data_dir: data.path().into(),
                #[cfg(windows)]
                chat_dir: data.work().into(),
                clis: BTreeMap::from([(Vendor::Claude, Cli { command: "fake".into(), prefix: vec![] })]),
                spawn: Arc::new(|_, _, _| panic!("project startup must wait for capture")),
                windows: false,
                claude_env_billed: false,
                max_warm: 3,
                idle: Duration::from_secs(60),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap();
        let project = engine.add_project(&data.path().to_string_lossy()).unwrap();
        engine.note_account_events(
            Vendor::Claude,
            vec![EngineEvent::Signals(crate::signals::Signals { billing: Some(Billing::Subscription), ..Default::default() })],
        );
        engine.with(|core| {
            let verdict = crate::route::asked(r#"{"kind":"code","difficulty":"easy","confidence":0.95}"#).unwrap();
            assert!(core.table(&verdict, None, false).is_some(), "the route must have a launchable pick");
            for area in [Area::Project, Area::Chat] {
                let conversation = serde_json::from_value(serde_json::json!({
                    "id":"draft", "title":"Draft", "area": area, "projectId": project.id, "workingFolder": data.path(),
                    "createdAt":1, "updatedAt":1, "messages":[]
                }))
                .unwrap();
                core.convs.insert("draft".into(), conversation);
                core.guess = Some(Guess {
                    request: "fix".into(),
                    result: None,
                    actor: crate::act::Actor::Faber,
                    waiters: vec![],
                    warm: Some("draft".into()),
                    only: None,
                    stop: None,
                    late: None,
                });
                core.guessed("fix", None, Some(OneRead::from_asked(verdict)), true);
                assert!(core.live.is_empty(), "a guessed draft route waits for its baseline in either area");
            }
        });
        engine.shutdown();
    }

    // Rule 3: the live process keeps what it was asked for, the account default included; the name the CLI reports never counts.
    #[tokio::test]
    async fn auto_keeps_the_model_the_live_process_was_asked_for_even_when_that_is_the_default() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        engine.with(|c| {
            let m = c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap();
            (m.model, m.effort, m.status) = (Some("the-name-the-cli-reported".into()), Some("medium".into()), Some(Status::Done));
            let before = same_as_before(&c.convs[&id], c.live.get(&id)).unwrap();
            assert_eq!(before.model, None, "asked for the default: the next message asks for the default too");
            c.live.get_mut(&id).unwrap().model = Some("asked".into());
            assert_eq!(same_as_before(&c.convs[&id], c.live.get(&id)).unwrap().model.as_deref(), Some("asked"));
            // No process (after a restart): the last reply's model is all there is.
            assert_eq!(same_as_before(&c.convs[&id], None).unwrap().model.as_deref(), Some("the-name-the-cli-reported"));
        });
        engine.shutdown();
    }

    fn answer(reason: &str, status: Status) -> Message {
        let mut m = Message::new("answer".into(), Role::Assistant, "x".into(), 1);
        m.vendor = Some(Vendor::Claude);
        m.model = Some("claude-sonnet-5-6".into());
        m.effort = Some("medium".into());
        m.reason = Some(reason.into());
        m.status = Some(status);
        m
    }

    fn choice(vendor: &str, model: Option<&str>) -> Choice {
        Choice { vendor: vendor.into(), model: model.map(String::from), effort: None }
    }

    /// Three times over, as the person would.
    fn retried(core: &mut Core, answer: &Message, same: bool, choice: &Choice) {
        for _ in 0..crate::auto_learned::UP_AT {
            core.learn_from_redo(answer, same, choice);
        }
    }

    fn lifted(core: &Core) -> bool {
        core.learned.lifted("code", core.secs() as u64)
    }

    #[tokio::test]
    async fn only_a_retry_of_a_finished_auto_answer_says_the_pick_was_not_good_enough() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.with(|c| {
            let auto = choice("auto", None);
            let done = answer("reason.route.code.medium", Status::Done);
            // An edited request, or a question that is not the first of its conversation, is not Auto's pick asked again.
            retried(c, &done, false, &auto);
            // An answer that was stopped, still running, or that failed says nothing about the pick.
            for status in [Status::Stopped, Status::Streaming] {
                retried(c, &answer("reason.route.code.medium", status), true, &auto);
            }
            // An answer nobody routed: a model picked by hand, the default, or a key Auto never wrote.
            for reason in ["reason.chosen", "reason.autoDefault", "reason.route.poetry.easy"] {
                retried(c, &answer(reason, Status::Done), true, &auto);
            }
            // A hand-picked model weaker than the one that answered is exploring; the same or a stronger one is not.
            retried(c, &done, true, &choice("claude", Some("haiku")));
            assert!(!lifted(c), "none of these taught anything");
            retried(c, &done, true, &choice("claude", Some("opus")));
            assert!(lifted(c), "a retry on a stronger model counts");
        });
        engine.with(|c| {
            c.forget_learned().unwrap();
            retried(c, &answer("reason.route.code.medium", Status::Done), true, &choice("auto", None));
            assert!(lifted(c), "a retry on Auto counts");
            c.forget_learned().unwrap();
            retried(c, &answer("reason.route.code.medium", Status::Done), true, &choice("claude", Some("sonnet")));
            assert!(lifted(c), "and so does the same model again");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn taking_the_offered_step_up_counts_twice() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.with(|c| {
            let mut done = answer("reason.route.code.medium", Status::Done);
            done.nudge = Some(crate::nudge::Nudge {
                reason: "reason.nudge.failed".into(),
                vendor: Vendor::Claude,
                model: "claude-sonnet-5-6".into(),
                effort: "high".into(),
            });
            let step = Choice { vendor: "claude".into(), model: Some("sonnet".into()), effort: Some(crate::router::Effort::High) };
            c.learn_from_redo(&done, true, &step);
            assert!(!lifted(c), "one step up is two points, not three");
            c.learn_from_redo(&done, true, &choice("auto", None));
            assert!(lifted(c), "two points and a plain retry make three");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_message_after_a_finished_auto_answer_keeps_it() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        engine.with(|c| {
            let req = SendRequest {
                conversation_id: Some(id.clone()),
                area: Area::Chat,
                project_id: None,
                text: "next".into(),
                images: vec![],
                files: vec![],
                choice: choice("auto", None),
            };
            let set = |c: &mut Core, reason: &str, status: Status| {
                let m = c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap();
                (m.reason, m.status) = (Some(reason.into()), Some(status));
            };
            set(c, "reason.route.code.hard", Status::Streaming);
            assert_eq!(c.kept_kind(&req), None, "an answer still arriving is not kept yet");
            set(c, "reason.route.code.hard", Status::Stopped);
            assert_eq!(c.kept_kind(&req), None, "a stopped answer says nothing");
            set(c, "reason.chosen", Status::Done);
            assert_eq!(c.kept_kind(&req), None, "a model picked by hand is not Auto's pick");
            set(c, "reason.route.code.hard", Status::Done);
            assert_eq!(c.kept_kind(&req).as_deref(), Some("code"));
            c.convs.get_mut(&id).unwrap().temporary = true;
            assert_eq!(c.kept_kind(&req), None, "temporary conversations teach nothing");
            c.convs.get_mut(&id).unwrap().temporary = false;
            assert_eq!(c.kept_kind(&SendRequest { conversation_id: None, ..req.clone() }), None, "a new conversation keeps nothing");
            // Later answers keep the first one's model: they are not Auto's pick, so they are not marked again.
            let mut later = Message::new("later".into(), Role::Assistant, "x".into(), 3);
            (later.reason, later.status) = (Some("reason.route.code.hard".into()), Some(Status::Done));
            c.convs.get_mut(&id).unwrap().messages.extend([Message::new("q2".into(), Role::User, "more".into(), 3), later]);
            assert_eq!(c.kept_kind(&req), None, "a second answer says nothing about Auto's pick");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn only_the_first_question_of_a_conversation_asked_again_teaches() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        engine.with(|c| {
            let conversation = c.convs.get_mut(&id).unwrap();
            let mut second = Message::new("answer-2".into(), Role::Assistant, "x".into(), 4);
            conversation.messages.extend([Message::new("question-1".into(), Role::User, "more".into(), 3)]);
            second.vendor = Some(Vendor::Claude);
            conversation.messages.push(second);
            for m in conversation.messages.iter_mut().filter(|m| m.role == Role::Assistant) {
                (m.status, m.reason, m.vendor) = (Some(Status::Done), Some("reason.route.code.medium".into()), Some(Vendor::Claude));
            }
            // A refused retry teaches nothing, so the CLI must exist for the resend to start.
            c.opts.clis.insert(Vendor::Claude, crate::cli::Cli { command: "fake".into(), prefix: vec![] });
            let again = |c: &mut Core, message: &str, text: &str| {
                let request = BranchRequest {
                    conversation_id: id.clone(),
                    message_id: message.into(),
                    text: text.into(),
                    choice: choice("auto", None),
                };
                // The fake session answers nothing: only whether the resend started matters.
                let _ = c.branch(request, None, false);
            };
            for _ in 0..3 {
                again(c, "question-1", "more");
            }
            assert!(!lifted(c), "a later answer keeps the first one's model: it is not Auto's pick");
            // A retry the engine refuses (no AI to start) teaches nothing, however often it is clicked.
            c.opts.clis.clear();
            for _ in 0..3 {
                again(c, "question-0", "question");
            }
            assert!(!lifted(c), "a refused retry is not counted");
            c.opts.clis.insert(Vendor::Claude, crate::cli::Cli { command: "fake".into(), prefix: vec![] });
            c.convs.get_mut(&id).unwrap().temporary = true;
            for _ in 0..3 {
                again(c, "question-0", "question");
            }
            assert!(!lifted(c), "retrying a temporary conversation never teaches Auto");
            c.convs.get_mut(&id).unwrap().temporary = false;
            for _ in 0..3 {
                again(c, "question-0", "question");
            }
            assert!(lifted(c), "the first question asked again word for word is");
        });
        engine.shutdown();
    }

    // A draft's route count starts again when Send is pressed, also when the message waits in the queue, and goes with a removed
    // conversation.
    #[tokio::test]
    async fn the_draft_count_starts_again_when_a_message_is_sent_queued_or_not_and_goes_with_the_conversation() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        engine.with(|c| {
            c.opts.clis.insert(Vendor::Claude, crate::cli::Cli { command: "fake".into(), prefix: vec![] });
            c.draft_routes.insert(id.clone(), 2)
        });
        let choice = crate::router::Choice { vendor: "claude".into(), model: None, effort: None };
        let req = SendRequest {
            conversation_id: Some(id.clone()),
            area: Area::Chat,
            project_id: None,
            text: "next".into(),
            images: vec![],
            files: vec![],
            choice,
        };
        engine.send(req).unwrap();
        assert_eq!(engine.open(&id).unwrap().queued.len(), 1, "the reply is still running, so the message waits");
        assert!(engine.with(|c| c.draft_routes.is_empty()), "pressing Send was enough");
        engine.with(|c| c.draft_routes.insert(id.clone(), 1));
        engine.remove(&id);
        assert!(engine.with(|c| c.draft_routes.is_empty()), "nothing is kept for a removed conversation");
        engine.shutdown();
    }

    /// A project conversation on `model` at `effort` with `reason`, in Auto now, its plan `under_way` or not, and no live
    /// process: each turn below starts one.
    fn role_conversation(engine: &Engine, model: &str, effort: &str, reason: &str, under_way: bool) -> String {
        let (id, _) = effort_conversation(engine);
        engine.note_account_events(
            Vendor::Claude,
            vec![EngineEvent::Signals(crate::signals::Signals { billing: Some(Billing::Subscription), ..Default::default() })],
        );
        engine.with(|c| {
            c.live.remove(&id);
            let conv = c.convs.get_mut(&id).unwrap();
            conv.area = Area::Project;
            let m = conv.messages.last_mut().unwrap();
            (m.model, m.effort, m.reason) = (Some(model.into()), Some(effort.into()), Some(reason.into()));
            plan(c, &id, under_way);
        });
        id
    }

    fn plan(c: &mut Core, id: &str, under_way: bool) {
        let states = if under_way { ["done", "active", "pending"] } else { ["pending"; 3] };
        let steps: Vec<_> = states.iter().map(|s| serde_json::json!({"text": "step", "state": s})).collect();
        c.convs.get_mut(id).unwrap().plan = Some(serde_json::from_value(serde_json::json!({"steps": steps, "at": 0})).unwrap());
    }

    /// One later Auto turn through the path every sender shares (`next_route`, then `after_route`), the person's `text` or
    /// a turn Faber started; the answer as it was routed.
    fn role_turn(c: &mut Core, id: &str, text: &str, by_faber: bool, routed: Option<Routed>) -> Message {
        turn_by(c, id, text, by_faber.then_some("wake.keepGoing"), routed)
    }

    /// The same for a turn Faber started for the reason `wake`.
    fn turn_by(c: &mut Core, id: &str, text: &str, wake: Option<&str>, routed: Option<Routed>) -> Message {
        let before = c.next_route(id).expect("an Auto turn is routed").expect("the conversation is under way");
        let n = c.convs[id].messages.len();
        let conv = c.convs.get_mut(id).unwrap();
        let mut question = Message::new(format!("q{n}"), Role::User, text.into(), n as u64);
        question.wake = wake.map(Wake::of);
        conv.messages.push(question);
        let mut reply = Message::new(format!("r{n}"), Role::Assistant, String::new(), n as u64);
        reply.status = Some(Status::Streaming);
        conv.messages.push(reply);
        c.after_route(id, &format!("r{n}"), routed, (before, crate::act::Actor::Faber, false), text.into(), vec![]);
        let m = c.convs.get_mut(id).unwrap().messages.last_mut().unwrap();
        m.effort = m.acts.iter().rev().find_map(|a| a.params.get("effort").cloned());
        m.status = Some(Status::Done);
        m.clone()
    }

    const CARRY_ON: &str = "pode continuar agora sozinho as tarefas que vc tava fazendo e conduzindo tudo sozinho até o shipping pronto";

    #[tokio::test]
    async fn auto_chosen_mid_conversation_takes_the_next_turn_whoever_starts_it() {
        for by_faber in [false, true] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let id = role_conversation(&engine, "claude-fable-5-2", "high", "reason.chosen", true);
            engine.with(|c| {
                let next = role_turn(c, &id, CARRY_ON, by_faber, None);
                assert_eq!(next.model.as_deref(), Some("claude-opus-5-6"), "by_faber={by_faber}: {next:?}");
                assert_eq!(next.reason.as_deref(), Some("reason.autoConducting"));
                assert_eq!(next.acts.last().unwrap().why.as_deref(), Some("reason.autoConducting"));
            });
            engine.shutdown();
        }
    }

    #[tokio::test]
    async fn a_later_message_leaves_the_router_a_first_answer_did_not_wait_for() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = role_conversation(&engine, "claude-sonnet-5-6", "low", "reason.autoSimple", false);
        engine.with(|c| {
            let stop: Stop = Arc::new(Mutex::new(Some(Session::from_fn(|_| {}))));
            let mut running = |late: Option<String>| {
                c.guess = Some(Guess {
                    request: "first".into(),
                    result: None,
                    actor: crate::act::Actor::Faber,
                    waiters: vec![],
                    warm: None,
                    only: None,
                    stop: Some(stop.clone()),
                    late,
                });
                role_turn(c, &id, "And the other folder", false, None);
                c.guess.as_ref().unwrap().stop.is_some()
            };
            assert!(running(Some("first".into())), "its verdict still counts for that conversation's next message");
            assert!(!running(None), "a route nobody will use stops");
            // A verdict kept for later never holds back what the person types now.
            running(Some("first".into()));
            let choice = Choice { vendor: "auto".into(), model: None, effort: None };
            let typing = WarmRequest { conversation_id: Some(id.clone()), area: Area::Project, project_id: None, choice };
            c.route_draft(typing, "And the photos too".into());
            assert_eq!(c.guess.as_ref().unwrap().request, "And the photos too");
        });
        engine.shutdown();
    }

    const BIG: &str = "Now add customer accounts with login, password reset and card payments";
    const SMALL: &str = "Change the title color of the page to blue";

    /// Leaves `command` running in the background of a conversation since `started`.
    fn left_on(c: &mut Core, id: &str, command: &str, started: u64) {
        let start = crate::background::Update::Start { id: "run".into(), command: command.into(), stoppable: true, turn_ended: true };
        c.background.update(id, 1, Vendor::Claude, &Session::from_fn(|_| {}), start, started);
    }

    /// A dev server left on runs until someone stops it, so it cannot keep the work after a small first request on the light
    /// model, with a plan under way too. A command that ends by itself is worth waiting for, and a turn nobody wrote never
    /// leaves the server's process behind.
    #[tokio::test]
    async fn a_server_left_on_does_not_hold_the_light_model_and_a_test_run_does() {
        use crate::background::{State as Run, Update};
        let named = format!("use o opus. {BIG}");
        let hard = Asked { kind: "code", difficulty: "hard", check: "machine", scope: "tight", confidence: 0.95 };
        for (command, text, by_faber, late, under_way, raised) in [
            ("npm run dev", BIG, false, false, false, Some("reason.autoImmediate")),
            ("node server.js", BIG, false, false, false, Some("reason.autoImmediate")),
            ("npm run dev", SMALL, false, true, false, Some("reason.autoLate")),
            ("npm run dev", SMALL, false, false, false, None),
            ("npm run dev", "", true, true, false, None),
            ("cargo test", BIG, false, false, false, None),
            ("cargo test", SMALL, false, true, false, None),
            // A plan under way asks for the everyday model by itself, and so does a model the person names.
            ("npm run dev", BIG, false, false, true, Some("reason.autoConducting")),
            ("npm run dev", CARRY_ON, false, false, true, Some("reason.autoConducting")),
            ("npm run dev", "", true, false, true, None),
            ("cargo test", BIG, false, false, true, None),
            ("npm run dev", named.as_str(), false, false, false, Some("reason.autoNamed")),
            ("npm run dev", named.as_str(), false, false, true, Some("reason.autoNamed")),
        ] {
            let case = format!("{command} / {text} / by Faber {by_faber} / late {late} / plan {under_way}");
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let id = role_conversation(&engine, "claude-sonnet-5-6", "low", "reason.autoSimple", under_way);
            engine.with(|c| {
                let session = Session::from_fn(|_| {});
                left_on(c, &id, command, now());
                if late {
                    c.late_routes.insert(id.clone(), hard);
                }
                let next = role_turn(c, &id, text, by_faber, None);
                let light = (Some("claude-sonnet-5-6"), Some("low"), Some("reason.autoSimple"));
                let up = |reason| (Some("claude-opus-5-6"), Some("medium"), Some(reason));
                assert_eq!((next.model.as_deref(), next.effort.as_deref(), next.reason.as_deref()), raised.map_or(light, up), "{case}");
                if raised.is_none() && (late || by_faber || text == BIG) {
                    // Nothing is lost by the wait: the person's next message moves up once the command ended.
                    c.background.update(&id, 1, Vendor::Claude, &session, Update::End { id: "run".into(), state: Run::Done }, 2);
                    assert_eq!(role_turn(c, &id, text.trim(), false, None).model.as_deref(), Some("claude-opus-5-6"), "{case}");
                }
            });
            engine.shutdown();
        }
    }

    /// Every other state between a small first request and the big one after it: none of them may leave the light model to
    /// answer it.
    #[tokio::test]
    async fn nothing_between_a_small_request_and_a_big_one_holds_the_light_model() {
        type Between = fn(&mut Core, &str);
        const OPUS_SPENT: &str = "the usual model's own limit is spent";
        fn first(c: &mut Core, id: &str, change: impl FnOnce(&mut Message)) {
            change(c.convs.get_mut(id).unwrap().messages.last_mut().unwrap());
        }
        fn done(c: &mut Core, id: &str) {
            let ended = serde_json::json!({"recap": "Done", "done": true, "outcome": "done"});
            first(c, id, |m| m.wrap_up = Some(serde_json::from_value(ended).unwrap()));
        }
        let fable = format!("use o fable. {BIG}");
        let cases: [(&str, &str, Option<&str>, Between); 10] = [
            ("an answer of the model on this PC", BIG, None, |c, id| {
                let mut local = Message::new("local".into(), Role::Assistant, "Hi".into(), 5);
                (local.vendor, local.model, local.effort) = (Some(Vendor::Local), Some("qwen".into()), Some("medium".into()));
                (local.reason, local.status) = (Some("reason.chosen".into()), Some(Status::Done));
                c.convs.get_mut(id).unwrap().messages.extend([Message::new("ask".into(), Role::User, "Hi".into(), 4), local]);
            }),
            ("a plan limit that ended the first answer", BIG, None, |c, id| {
                let pick = Pick {
                    vendor: Vendor::Claude,
                    model: Some("claude-sonnet-5-6".into()),
                    effort: "low".into(),
                    reason: "reason.autoSimple".into(),
                    pace: None,
                };
                first(c, id, |m| {
                    m.acts = vec![
                        crate::act::FaberAct::route(&pick, crate::act::Actor::Faber),
                        crate::act::FaberAct::recovery("act.recovery.waited", None),
                    ];
                    (m.reason, m.status) = (Some("reason.waiting".into()), Some(Status::Error));
                });
            }),
            ("an update that took the light model out of the table", BIG, None, |c, id| {
                first(c, id, |m| m.model = Some("claude-sonnet-5-1".into()));
            }),
            ("a first answer that never reached its CLI", BIG, None, |c, id| {
                first(c, id, |m| (m.effort, m.status) = (None, Some(Status::Error)));
            }),
            ("a server with a name of its own", BIG, None, |c, id| {
                done(c, id);
                left_on(c, id, "node index.js", now());
            }),
            ("a test run that hangs for a day", BIG, None, |c, id| left_on(c, id, "cargo test", now() - 86_400_000)),
            ("a named model whose limit is spent", fable.as_str(), None, |c, _| {
                let resets_at = unix_secs() + 86_400.0;
                c.ledger.of_mut(Vendor::Claude).record("seven_day_fable", 1.0, resets_at, unix_secs(), 0);
            }),
            ("the person's go-ahead for a plan, with a server on", "Go ahead with the plan.", Some("wake.approvedPlan"), |c, id| {
                left_on(c, id, "npm run dev", now());
            }),
            // Recovery goes on with the same reply on the account's next model, and the reply keeps its reason.
            ("the light model's own limit, spent during its answer", BIG, None, |c, id| {
                c.note_limit(Vendor::Claude, "You've hit your Sonnet limit");
                first(c, id, |m| m.model = Some("claude-opus-5-6".into()));
            }),
            (OPUS_SPENT, BIG, None, |c, _| c.note_limit(Vendor::Claude, "You've hit your Opus limit")),
        ];
        for (case, text, wake, between) in cases {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let id = role_conversation(&engine, "claude-sonnet-5-6", "low", "reason.autoSimple", false);
            engine.with(|c| {
                between(c, &id);
                // With the usual model spent, the next one the table gives for the same work.
                let routed = c.table(&crate::route::usual(true), Some(Vendor::Claude), true).unwrap();
                assert!(routed.clears_bar(), "{case}");
                let usual = routed.profile;
                assert_eq!((usual.model, usual.effort) == ("claude-opus-5-6", "medium"), case != OPUS_SPENT, "{case}");
                let next = turn_by(c, &id, text, wake, None);
                let up = (Some(usual.model), Some(usual.effort), Some("reason.autoImmediate"));
                assert_eq!((next.model.as_deref(), next.effort.as_deref(), next.reason.as_deref()), up, "{case}");
            });
            engine.shutdown();
        }
    }

    /// A command the last answer still waits for is no server left on, whatever its name: the new process would never hear its end.
    #[tokio::test]
    async fn a_command_the_answer_waits_for_is_not_lost_to_the_step_up() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = role_conversation(&engine, "claude-sonnet-5-6", "low", "reason.autoSimple", false);
        engine.with(|c| {
            let summary = serde_json::json!({"did": "Mixed", "result": "Mixed", "notDone": "Render running", "verified": ""});
            let ended = serde_json::json!({"recap": "Mixed", "outcome": "needsYou", "summary": summary});
            c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().wrap_up = Some(serde_json::from_value(ended).unwrap());
            left_on(c, &id, "hyperframes render .", now());
            assert_eq!(role_turn(c, &id, BIG, false, None).model.as_deref(), Some("claude-sonnet-5-6"));
        });
        engine.shutdown();
    }

    /// What the person sends while the light model works joins that answer only when the light model may answer it. The rest
    /// waits for a turn of its own, on the model it needs, and the person can still hand it over.
    #[tokio::test]
    async fn a_message_past_the_light_model_waits_for_its_own_turn() {
        let verdict = |difficulty| Asked { kind: "code", difficulty, check: "machine", scope: "tight", confidence: 0.95 };
        for (reason, text, judged, after) in [
            ("reason.autoSimple", BIG, None, true),
            ("reason.autoSimple", BIG, Some("hard"), true),
            ("reason.autoSimple", "Leave the 2020 folder alone", Some("medium"), false),
            ("reason.autoSimple", SMALL, None, false),
            ("reason.route.code.medium", BIG, None, false),
        ] {
            let case = format!("{reason} / {text} / {judged:?}");
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let id = role_conversation(&engine, "claude-sonnet-5-6", "low", reason, false);
            engine.with(|c| {
                c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().status = Some(Status::Streaming);
                c.guess = judged.map(|difficulty| Guess {
                    request: text.into(),
                    result: Some(Some((Some(OneRead::from_asked(verdict(difficulty))), crate::act::Actor::Faber))),
                    actor: crate::act::Actor::Faber,
                    waiters: vec![],
                    warm: None,
                    only: Some(Vendor::Claude),
                    stop: None,
                    late: None,
                });
                c.enqueue(&id, auto_send(text)).unwrap();
                assert_eq!(c.convs[&id].queued[0].after, after, "{case}");
                // Rewritten while it waits, it is read again.
                let turn = c.convs[&id].queued[0].id.clone();
                c.time_queued(&id, &turn, false).unwrap();
                assert!(!c.convs[&id].queued[0].after, "{case}: the person's word goes");
                c.edit_queued(&id, &turn, BIG).unwrap();
                assert_eq!(c.convs[&id].queued[0].after, reason == "reason.autoSimple", "{case}");
            });
            engine.shutdown();
        }
        // Sent in the second before the first answer had its model.
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = role_conversation(&engine, "claude-sonnet-5-6", "low", "reason.autoSimple", false);
        engine.with(|c| {
            let reason = |c: &mut Core, why: &str| c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().reason = Some(why.into());
            reason(c, "reason.routing");
            c.enqueue(&id, auto_send(BIG)).unwrap();
            assert!(!c.convs[&id].queued[0].after);
            reason(c, "reason.autoSimple");
            role_turn(c, &id, SMALL, false, None);
            assert!(c.convs[&id].queued[0].after);
        });
        engine.shutdown();
    }

    /// A message that waits for its own turn holds what the person wrote after it, whatever that is and whoever picked its
    /// model: nothing enters the light answer ahead of it. Once it left, or moved the conversation up, the rest joins as
    /// usual, and what the person pressed stays.
    #[tokio::test]
    async fn messages_behind_one_that_waits_never_overtake_it() {
        let blue = "muda a cor do botão pra azul";
        let sonnet = Choice { vendor: "claude".into(), model: Some("claude-sonnet-5-6".into()), effort: None };
        for choice in [auto_send("").choice, sonnet] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let (id, _) = effort_conversation(&engine);
            engine.note_account_events(
                Vendor::Claude,
                vec![EngineEvent::Signals(crate::signals::Signals { billing: Some(Billing::Subscription), ..Default::default() })],
            );
            engine.with(|c| {
                let conv = c.convs.get_mut(&id).unwrap();
                conv.area = Area::Project;
                let m = conv.messages.last_mut().unwrap();
                (m.effort, m.reason, m.status) = (Some("low".into()), Some("reason.autoSimple".into()), Some(Status::Streaming));
                let reply = m.id.clone();
                let live = c.live.get_mut(&id).unwrap();
                (live.effort, live.turn) = ("low".into(), Some(reply));
                let waits = |c: &Core| c.convs[&id].queued.iter().map(|q| q.after).collect::<Vec<_>>();
                let turn = |c: &Core, at: usize| c.convs[&id].queued[at].id.clone();

                c.enqueue(&id, auto_send("now create the contact page")).unwrap();
                c.enqueue(&id, SendRequest { choice: choice.clone(), ..auto_send(blue) }).unwrap();
                c.hand_over_at_step(&id);
                assert!(c.convs[&id].queued.iter().all(|q| !q.sending), "the button turned blue before its page existed");
                assert_eq!(waits(c), [true, true]);
                // The person puts the small one first, and back.
                let small = turn(c, 1);
                c.move_queued(&id, &small, true).unwrap();
                assert_eq!(waits(c), [false, true]);
                c.move_queued(&id, &small, false).unwrap();
                assert_eq!(waits(c), [true, true]);
                // Rewritten as something small, the first holds nobody.
                let first = turn(c, 0);
                c.edit_queued(&id, &first, SMALL).unwrap();
                assert_eq!(waits(c), [false, false]);
                c.edit_queued(&id, &first, "now create the contact page").unwrap();
                // One more, that the person tells to wait.
                c.enqueue(&id, auto_send(SMALL)).unwrap();
                let told = turn(c, 2);
                c.time_queued(&id, &told, true).unwrap();
                assert_eq!(waits(c), [true, true, true]);
                // The first one's turn moves the conversation up.
                let conv = c.convs.get_mut(&id).unwrap();
                conv.messages.last_mut().unwrap().status = Some(Status::Done);
                let page = conv.queued.remove(0);
                c.live.remove(&id);
                assert_eq!(role_turn(c, &id, &page.text, false, None).model.as_deref(), Some("claude-opus-5-6"));
                assert_eq!(waits(c), [false, true]);
            });
            engine.shutdown();
        }
    }

    /// Asking for the closing box again, or for red checks to be repaired, brings no new work: the light model finishes its own
    /// answer, and a verdict that came late waits for the person's next message.
    #[tokio::test]
    async fn a_turn_that_only_finishes_the_answer_keeps_the_light_model() {
        for why in ["wake.conclusion", "wake.checksFixing"] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let id = role_conversation(&engine, "claude-sonnet-5-6", "low", "reason.autoSimple", false);
            engine.with(|c| {
                for late in [None, Some(Asked { kind: "code", difficulty: "hard", check: "machine", scope: "tight", confidence: 0.95 })] {
                    let has_late = late.is_some();
                    late.map(|asked| c.late_routes.insert(id.clone(), asked));
                    let again = turn_by(c, &id, "Close the answer above with its box.", Some(why), None);
                    assert_eq!((again.model.as_deref(), again.effort.as_deref()), (Some("claude-sonnet-5-6"), Some("low")), "{why}");
                    assert_eq!(c.late_routes.contains_key(&id), has_late, "{why}");
                }
                let next = turn_by(c, &id, SMALL, None, None);
                assert_eq!((next.model.as_deref(), next.reason.as_deref()), (Some("claude-opus-5-6"), Some("reason.autoLate")), "{why}");
            });
            engine.shutdown();
        }
    }

    /// The verdict can land after the wait ended and before the answer starts: it is as late as one that comes a second later.
    #[tokio::test]
    async fn a_verdict_that_lands_as_the_wait_ends_counts_for_the_next_message() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let (id, pick) = effort_conversation(&engine);
        engine.with(|c| {
            let hard = Asked { kind: "code", difficulty: "hard", check: "machine", scope: "tight", confidence: 0.95 };
            c.guess = Some(Guess {
                request: "first".into(),
                result: Some(Some((Some(OneRead::from_asked(hard)), crate::act::Actor::Faber))),
                actor: crate::act::Actor::Faber,
                waiters: vec![],
                warm: None,
                only: None,
                stop: None,
                late: None,
            });
            let mut reply = Message::new("reply".into(), Role::Assistant, String::new(), 1);
            reply.status = Some(Status::Streaming);
            c.convs.get_mut(&id).unwrap().messages = vec![Message::new("q".into(), Role::User, "first".into(), 1), reply].into();
            c.after_route(&id, "reply", None, (pick, crate::act::Actor::Faber, true), "first".into(), vec![]);
            assert_eq!(c.late_routes.get(&id), Some(&hard));
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn auto_role_planning_gets_the_top_tier_and_the_person_s_words_win() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = role_conversation(&engine, "claude-sonnet-5-6", "medium", "reason.autoNamed", false);
        engine.with(|c| {
            let open_hard = Asked { kind: "code", difficulty: "hard", check: "glance", scope: "open", confidence: 0.95 };
            let routed = c.table(&open_hard, Some(Vendor::Claude), true);
            let planned = role_turn(c, &id, "design the sync layer for every device", false, routed);
            assert_eq!((planned.model.as_deref(), planned.reason.as_deref()), (Some("claude-opus-5-6"), Some("reason.autoPlanning")));
            plan(c, &id, true);
            let asked = role_turn(c, &id, "use o sonnet no alto", false, None);
            assert_eq!((asked.model.as_deref(), asked.effort.as_deref()), (Some("claude-sonnet-5-6"), Some("high")));
            assert_eq!(asked.reason.as_deref(), Some("reason.autoNamed"));
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn auto_role_carrying_on_moves_lighter_on_the_second_turn_and_never_flips() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        // The CLI's context suffix on the held model still counts as that model.
        let id = role_conversation(&engine, "claude-opus-5-6[1m]", "high", "reason.route.code.hard", true);
        engine.with(|c| {
            let first = role_turn(c, &id, "", true, None);
            assert_eq!(
                (first.model.as_deref(), first.effort.as_deref()),
                (Some("claude-opus-5-6[1m]"), Some("high")),
                "one carry-on turn is not cause enough"
            );
            let second = role_turn(c, &id, "", true, None);
            assert_eq!((second.effort.as_deref(), second.reason.as_deref()), (Some("medium"), Some("reason.autoConducting")));
        });
        engine.shutdown();
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = role_conversation(&engine, "claude-opus-5-6", "medium", "reason.route.code.hard", false);
        engine.with(|c| {
            let open_hard = Asked { kind: "code", difficulty: "hard", check: "glance", scope: "open", confidence: 0.95 };
            for n in 0..5 {
                let planning = n % 2 == 0;
                plan(c, &id, !planning);
                let routed = planning.then(|| c.table(&open_hard, Some(Vendor::Claude), true)).flatten();
                let m = role_turn(c, &id, if planning { "design the next part" } else { "go on" }, false, routed);
                assert_eq!(m.model.as_deref(), Some("claude-opus-5-6"), "turn {n} flipped: {m:?}");
            }
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_small_model_the_person_named_holds_only_until_the_plan_s_work_goes_on() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = role_conversation(&engine, "claude-haiku-5-5", "medium", "reason.autoNamed", false);
        engine.with(|c| {
            let kept = role_turn(c, &id, "what does the plan say?", false, None);
            assert_eq!(kept.model.as_deref(), Some("claude-haiku-5-5"), "the person's own question keeps the named model");
            plan(c, &id, true);
            let building = role_turn(c, &id, "", true, None);
            assert_eq!((building.model.as_deref(), building.reason.as_deref()), (Some("claude-opus-5-6"), Some("reason.autoConducting")));
        });
        engine.shutdown();
    }

    fn queued(id: &str, text: &str, choice: Choice, wake: Option<Wake>) -> QueuedTurn {
        QueuedTurn {
            id: id.into(),
            text: text.into(),
            images: None,
            attachments: None,
            choice,
            at: now(),
            sending: false,
            held: false,
            after: false,
            wake,
        }
    }

    #[tokio::test]
    async fn queued_turns_follow_the_chip_changed_after_they_were_queued() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = role_conversation(&engine, "claude-fable-5-2", "high", "reason.chosen", true);
        let fable = Choice { vendor: "claude".into(), model: Some("fable".into()), effort: None };
        engine.with(|c| {
            let conv = c.convs.get_mut(&id).unwrap();
            conv.area = Area::Chat;
            conv.choice = Some(fable.clone());
            conv.queued.push(queued("mine", "also do X", fable.clone(), None));
        });
        engine.set_choice(&id, Choice { vendor: "auto".into(), model: None, effort: None }).unwrap();
        engine.with(|c| {
            assert_eq!(c.convs[&id].queued[0].choice.vendor, "auto", "the person's waiting message follows the chip");
            c.convs.get_mut(&id).unwrap().queued.clear();
            c.dispatch_queued(&id, queued("wake", "", fable.clone(), Some(Wake::of("wake.keepGoing")))).unwrap();
            assert_eq!(c.convs[&id].choice.as_ref().map(|c| c.vendor.as_str()), Some("auto"), "Faber's own turn kept the chip");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_queued_approved_plan_takes_the_chip_unless_the_chip_moved_to_another_ai() {
        let fable = Choice { vendor: "claude".into(), model: Some("fable".into()), effort: None };
        for chip in ["auto", "codex"] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let id = role_conversation(&engine, "claude-fable-5-2", "high", "reason.chosen", true);
            engine.with(|c| c.convs.get_mut(&id).unwrap().area = Area::Chat);
            engine.set_choice(&id, Choice { vendor: chip.into(), model: None, effort: None }).unwrap();
            engine.with(|c| {
                let approval = queued("go", "Go ahead with the plan.", fable.clone(), Some(Wake::of("wake.approvedPlan")));
                c.dispatch_queued(&id, approval).unwrap();
                assert_eq!(c.convs[&id].choice.as_ref().map(|c| c.vendor.as_str()), Some(chip), "the chip's choice stays stored");
                let reply = c.convs[&id].messages.last().unwrap();
                assert_eq!(reply.model.as_deref() == Some("claude-fable-5-2"), chip == "codex", "{chip}: {reply:?}");
            });
            engine.shutdown();
        }
    }

    #[tokio::test]
    async fn an_auto_message_naming_another_model_waits_for_its_own_turn() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let (id, _) = effort_conversation(&engine);
        engine.with(|c| {
            let m = c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap();
            (m.status, m.finished_at, m.reason) = (Some(Status::Streaming), None, Some("reason.autoConducting".into()));
            let live = c.live.get_mut(&id).unwrap();
            (live.turn, live.running) = (Some("answer".into()), Some("claude-sonnet-5-6".into()));
            for (n, text) in ["use o fable", "go on"].iter().enumerate() {
                c.convs.get_mut(&id).unwrap().queued = vec![queued(&n.to_string(), text, auto_send("").choice, None)];
                c.hand_over_queue(&id, false);
                let joined = c.convs[&id].queued.first().is_none_or(|q| q.sending);
                assert_eq!(joined, n == 1, "{text}");
            }
        });
        engine.shutdown();
    }
}
