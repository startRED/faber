//! A range of local usage. Saved reply counters already include their helpers, so a reply contributes exactly once.
use crate::act::{ActKind, Actor, ActorRole, FaberAct};
use crate::model::{Role, Vendor};
use crate::usage::PriceParts;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const HOUR: u64 = 3_600_000;
const DAY: u64 = 24 * HOUR;
/// How many conversations a report names: the ones that cost the most.
const TOP: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub enum Window {
    #[serde(rename = "24h")]
    Hours24,
    #[serde(rename = "7d")]
    Days7,
    #[serde(rename = "30d")]
    Days30,
    #[serde(rename = "90d")]
    Days90,
}

impl Window {
    pub fn start(self, now: u64) -> u64 {
        let hours = match self {
            Self::Hours24 => 24,
            Self::Days7 => 7 * 24,
            Self::Days30 => 30 * 24,
            Self::Days90 => 90 * 24,
        };
        now.saturating_sub(hours * HOUR)
    }

    /// The timeline's step: hours over the last day, the person's own days otherwise.
    fn step(self) -> u64 {
        if self == Self::Hours24 { HOUR } else { DAY }
    }
}

/// Read counters from a Faber conversation without retaining prompts, replies or tool output.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedUsage {
    pub id: String,
    /// The conversation's own title, kept only for the few that cost the most.
    #[serde(default)]
    pub title: String,
    pub project_id: Option<String>,
    pub messages: Vec<ReplyUsage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplyUsage {
    role: Role,
    #[serde(default)]
    at: u64,
    vendor: Option<Vendor>,
    model: Option<String>,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_read_tokens: Option<u64>,
    cache_write_tokens: Option<u64>,
    cache_write_1h_tokens: Option<u64>,
    cost_usd: Option<f64>,
    incomplete: Option<bool>,
    #[serde(default)]
    acts: Vec<UsageAct>,
}

#[derive(Deserialize)]
struct UsageAct {
    kind: ActKind,
    actor: Actor,
}

impl ReplyUsage {
    pub fn from_message(message: &crate::model::Message) -> Self {
        let acts = message
            .acts
            .iter()
            .filter(|act| act.kind == ActKind::Helper)
            .map(|FaberAct { kind, actor, .. }| UsageAct { kind: kind.clone(), actor: actor.clone() })
            .collect();
        Self {
            role: message.role,
            at: message.at,
            vendor: message.vendor,
            model: message.model.clone(),
            input_tokens: message.input_tokens,
            output_tokens: message.output_tokens,
            cache_read_tokens: message.cache_read_tokens,
            cache_write_tokens: message.cache_write_tokens,
            cache_write_1h_tokens: message.cache_write_1h_tokens,
            cost_usd: message.cost_usd,
            incomplete: message.incomplete,
            acts,
        }
    }

    fn mixed(&self) -> bool {
        self.acts.iter().any(|act| {
            act.kind == ActKind::Helper
                && matches!(&act.actor, Actor::Ai { vendor, role: ActorRole::Helper, .. } if Some(*vendor) != self.vendor)
        })
    }

    /// What the reply is worth at API rates, priced once for every total it joins: the CLI's own total when it reported
    /// one, else the published rates of its model; and the same counters split by kind of token, when they can be.
    fn priced(&self, mixed: bool) -> Priced {
        let counted = !mixed && self.input_tokens.is_some() && self.output_tokens.is_some();
        let (input, output, read, write, hour) = (
            self.input_tokens.unwrap_or_default(),
            self.output_tokens.unwrap_or_default(),
            self.cache_read_tokens.unwrap_or_default(),
            self.cache_write_tokens.unwrap_or_default(),
            self.cache_write_1h_tokens.unwrap_or_default(),
        );
        let model = self.model.as_deref().filter(|_| counted);
        let price = self
            .cost_usd
            .filter(|usd| usd.is_finite() && *usd >= 0.0)
            .or_else(|| crate::usage::api_price(model?, input, output, read, write, hour));
        Priced { price, parts: model.and_then(|model| crate::usage::api_price_parts(model, input, output, read, write, hour)) }
    }
}

struct Priced {
    price: Option<f64>,
    parts: Option<PriceParts>,
}

/// API value by kind of token. A reply whose CLI reported its own total is split in its counters' proportions; one Faber
/// cannot split (a model without a published price, or helpers of another AI blended into its counters) counts as other.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostByKind {
    pub input_usd: f64,
    pub cache_read_usd: f64,
    pub cache_write_usd: f64,
    pub output_usd: f64,
    pub other_usd: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub replies: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub api_value_usd: f64,
    pub cost: CostByKind,
    /// What reading from the cache saved against sending the same tokens fresh, at the same API rates.
    pub cache_savings_usd: f64,
    pub unpriced_replies: u64,
    pub partial_replies: u64,
    pub mixed_replies: u64,
    pub cache_hit_share: Option<f64>,
    #[serde(skip)]
    cache_prompt: u64,
    #[serde(skip)]
    cache_hits: u64,
}

impl Totals {
    fn add(&mut self, reply: &ReplyUsage, mixed: bool, priced: &Priced) {
        let input = reply.input_tokens.unwrap_or_default();
        let output = reply.output_tokens.unwrap_or_default();
        let read = reply.cache_read_tokens.unwrap_or_default();
        let write = reply.cache_write_tokens.unwrap_or_default();
        self.replies += 1;
        self.input_tokens = self.input_tokens.saturating_add(input);
        self.output_tokens = self.output_tokens.saturating_add(output);
        self.cache_read_tokens = self.cache_read_tokens.saturating_add(read);
        self.cache_write_tokens = self.cache_write_tokens.saturating_add(write);
        self.api_value_usd = (self.api_value_usd + priced.price.unwrap_or_default()).min(f64::MAX);
        if let Some(price) = priced.price {
            match priced.parts.filter(|parts| parts.total() > 0.0) {
                Some(parts) => {
                    let scale = price / parts.total();
                    self.cost.input_usd += parts.input * scale;
                    self.cost.cache_read_usd += parts.cache_read * scale;
                    self.cost.cache_write_usd += parts.cache_write * scale;
                    self.cost.output_usd += parts.output * scale;
                }
                None => self.cost.other_usd += price,
            }
        }
        self.cache_savings_usd += priced.parts.map_or(0.0, |parts| parts.cache_savings);
        self.unpriced_replies += u64::from(priced.price.is_none());
        self.partial_replies += u64::from(
            reply.incomplete == Some(true)
                || reply.input_tokens.is_none()
                || reply.output_tokens.is_none()
                || reply.cache_read_tokens.is_none(),
        );
        self.mixed_replies += u64::from(mixed);
        if reply.cache_read_tokens.is_some() && read <= input {
            self.cache_prompt = self.cache_prompt.saturating_add(input);
            self.cache_hits = self.cache_hits.saturating_add(read);
        }
        self.cache_hit_share = crate::usage::cache_share(self.cache_prompt, self.cache_hits);
    }

    /// Input (cached or not) plus output: what the AI processed.
    fn processed(&self) -> u64 {
        self.input_tokens.saturating_add(self.output_tokens)
    }
}

/// Larger API value first, then more tokens.
fn costlier(a: &Totals, b: &Totals) -> std::cmp::Ordering {
    b.api_value_usd.total_cmp(&a.api_value_usd).then(b.processed().cmp(&a.processed()))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageRow {
    /// None is unattributed usage, including older replies with blended providers.
    pub vendor: Option<Vendor>,
    /// None is a conversation in Chat.
    pub project_id: Option<String>,
    pub usage: Totals,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorRow {
    pub vendor: Option<Vendor>,
    /// Conversations with at least one counted reply of this AI.
    pub conversations: u64,
    pub usage: Totals,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRow {
    pub vendor: Option<Vendor>,
    /// None on older replies saved without their model.
    pub model: Option<String>,
    pub usage: Totals,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationRow {
    pub id: String,
    pub title: String,
    pub project_id: Option<String>,
    pub usage: Totals,
}

/// One AI's API value and processed tokens at each step of the timeline.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Series {
    pub vendor: Option<Vendor>,
    pub api_value_usd: Vec<f64>,
    pub tokens: Vec<u64>,
}

/// Step `i` starts at `start + i * step`: whole hours over the last day, the person's own days otherwise. The first and
/// last steps can lie partly outside the range; only replies inside it are counted.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timeline {
    pub start: u64,
    pub step: u64,
    pub steps: usize,
    /// The clock the steps were cut with, in milliseconds east of UTC: the screen names step `i` by
    /// `start + i * step + utc_offset` read as UTC, so a label never moves to another day across a clock change.
    pub utc_offset: i64,
    pub series: Vec<Series>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub start: u64,
    pub end: u64,
    pub total: Totals,
    pub rows: Vec<UsageRow>,
    pub unreadable_conversations: u64,
    /// Conversations with at least one counted reply.
    pub conversations: u64,
    pub vendors: Vec<VendorRow>,
    pub models: Vec<ModelRow>,
    pub timeline: Timeline,
    /// The conversations that cost the most, most first.
    pub top: Vec<ConversationRow>,
}

pub struct Meter {
    start: u64,
    end: u64,
    vendor: Option<Vendor>,
    pub unreadable_conversations: u64,
    total: Totals,
    rows: BTreeMap<(Option<Vendor>, Option<String>), Totals>,
    conversations: u64,
    vendors: BTreeMap<Option<Vendor>, (u64, Totals)>,
    models: BTreeMap<(Option<Vendor>, Option<String>), Totals>,
    /// Milliseconds east of UTC, so days start at the person's midnight.
    offset: i64,
    step: u64,
    first: i64,
    steps: usize,
    series: BTreeMap<Option<Vendor>, (Vec<f64>, Vec<u64>)>,
    top: Vec<ConversationRow>,
}

impl Meter {
    /// `utc_offset` is the person's clock in seconds east of UTC (the engine's account clock).
    pub fn new(window: Window, now: u64, vendor: Option<Vendor>, utc_offset: i64) -> Self {
        let (start, step, offset) = (window.start(now), window.step(), utc_offset.saturating_mul(1000));
        let slot = |at: u64| i64::try_from(at).unwrap_or(i64::MAX).saturating_add(offset).div_euclid(step as i64);
        let first = slot(start);
        let steps = usize::try_from(slot(now) - first + 1).unwrap_or(1).max(1);
        Self {
            start,
            end: now,
            vendor,
            unreadable_conversations: 0,
            total: Totals::default(),
            rows: BTreeMap::new(),
            conversations: 0,
            vendors: BTreeMap::new(),
            models: BTreeMap::new(),
            offset,
            step,
            first,
            steps,
            series: BTreeMap::new(),
            top: Vec::new(),
        }
    }

    fn slot(&self, at: u64) -> Option<usize> {
        let slot = i64::try_from(at).ok()?.checked_add(self.offset)?.div_euclid(self.step as i64);
        usize::try_from(slot - self.first).ok().filter(|i| *i < self.steps)
    }

    pub fn add(&mut self, saved: SavedUsage) {
        let mut own = Totals::default();
        let mut ais = BTreeSet::new();
        for reply in saved.messages {
            if reply.role != Role::Assistant || reply.at == 0 || !(self.start..=self.end).contains(&reply.at) {
                continue;
            }
            let mixed = reply.mixed();
            let vendor = if mixed { None } else { reply.vendor };
            if self.vendor.is_some() && vendor != self.vendor {
                continue;
            }
            let priced = reply.priced(mixed);
            self.total.add(&reply, mixed, &priced);
            own.add(&reply, mixed, &priced);
            self.rows.entry((vendor, saved.project_id.clone())).or_default().add(&reply, mixed, &priced);
            self.vendors.entry(vendor).or_default().1.add(&reply, mixed, &priced);
            self.models.entry((vendor, reply.model.clone())).or_default().add(&reply, mixed, &priced);
            if let Some(i) = self.slot(reply.at) {
                let steps = self.steps;
                let (value, tokens) = self.series.entry(vendor).or_insert_with(|| (vec![0.0; steps], vec![0; steps]));
                value[i] += priced.price.unwrap_or_default();
                tokens[i] = tokens[i]
                    .saturating_add(reply.input_tokens.unwrap_or_default())
                    .saturating_add(reply.output_tokens.unwrap_or_default());
            }
            ais.insert(vendor);
        }
        if own.replies == 0 {
            return;
        }
        self.conversations += 1;
        for vendor in ais {
            self.vendors.entry(vendor).or_default().0 += 1;
        }
        self.top.push(ConversationRow { id: saved.id, title: saved.title, project_id: saved.project_id, usage: own });
        // Only a few stay in memory, however many conversations the range holds.
        if self.top.len() >= TOP * 8 {
            self.top.sort_by(|a, b| costlier(&a.usage, &b.usage).then_with(|| a.id.cmp(&b.id)));
            self.top.truncate(TOP);
        }
    }

    pub fn finish(mut self) -> Report {
        let mut vendors: Vec<_> =
            self.vendors.into_iter().map(|(vendor, (conversations, usage))| VendorRow { vendor, conversations, usage }).collect();
        vendors.sort_by(|a, b| costlier(&a.usage, &b.usage));
        let mut models: Vec<_> = self.models.into_iter().map(|((vendor, model), usage)| ModelRow { vendor, model, usage }).collect();
        models.sort_by(|a, b| costlier(&a.usage, &b.usage));
        self.top.sort_by(|a, b| costlier(&a.usage, &b.usage).then_with(|| a.id.cmp(&b.id)));
        self.top.truncate(TOP);
        let start = u64::try_from(self.first.saturating_mul(self.step as i64).saturating_sub(self.offset)).unwrap_or(0);
        Report {
            start: self.start,
            end: self.end,
            total: self.total,
            rows: self.rows.into_iter().map(|((vendor, project_id), usage)| UsageRow { vendor, project_id, usage }).collect(),
            unreadable_conversations: self.unreadable_conversations,
            conversations: self.conversations,
            vendors,
            models,
            timeline: Timeline {
                start,
                step: self.step,
                steps: self.steps,
                utc_offset: self.offset,
                series: self.series.into_iter().map(|(vendor, (api_value_usd, tokens))| Series { vendor, api_value_usd, tokens }).collect(),
            },
            top: self.top,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn near(got: f64, want: f64) {
        assert!((got - want).abs() < 1e-9, "{got} is not {want}");
    }

    #[test]
    fn exact_range_and_weighted_cache_share_use_only_replies_with_reported_counts() {
        let end = 100 * HOUR;
        let mut meter = Meter::new(Window::Hours24, end, None, 0);
        meter.add(serde_json::from_value(json!({"id":"project-thread", "projectId":"p1", "messages":[
            {"role":"assistant","at":end - 24 * HOUR - 1,"inputTokens":800},
            {"role":"assistant","at":end - 24 * HOUR,"vendor":"claude","inputTokens":100,"outputTokens":10,"cacheReadTokens":100,"costUsd":0.03},
            {"role":"assistant","at":end,"vendor":"claude","inputTokens":900,"outputTokens":10,"cacheReadTokens":0,"costUsd":0.07},
            {"role":"assistant","at":end,"vendor":"claude","inputTokens":1400,"outputTokens":20},
            {"role":"user","at":end,"inputTokens":1000}
        ]})).unwrap());
        let report = meter.finish();
        assert_eq!(report.total.input_tokens, 2400);
        assert_eq!(report.total.cache_hit_share, Some(0.1));
        assert_eq!(report.total.unpriced_replies, 1);
        assert_eq!(report.total.partial_replies, 1);
        assert_eq!(report.rows[0].project_id.as_deref(), Some("p1"));
    }

    #[test]
    fn old_cross_provider_totals_appear_once_as_unattributed_instead_of_being_split_by_guess() {
        let saved = || {
            serde_json::from_value(json!({"id":"c1","messages":[{
                "role":"assistant","at":76*HOUR,"vendor":"claude","inputTokens":100,"costUsd":0.5,
                "acts":[{"kind":"helper","actor":{"who":"ai","vendor":"codex","role":"helper"}}]
            }]}))
            .unwrap()
        };
        let mut all = Meter::new(Window::Days7, 100 * HOUR, None, 0);
        all.add(saved());
        let report = all.finish();
        assert_eq!(report.total.api_value_usd, 0.5);
        assert_eq!(report.total.mixed_replies, 1);
        assert_eq!(report.total.cost.other_usd, 0.5, "blended helpers are not split by a guess");
        assert_eq!(report.rows[0].vendor, None);
        let mut claude = Meter::new(Window::Days7, 100 * HOUR, Some(Vendor::Claude), 0);
        claude.add(saved());
        assert_eq!(claude.finish().total.replies, 0);
    }

    #[test]
    fn cost_splits_by_kind_and_a_reported_total_keeps_its_counters_proportions() {
        let end = 100 * HOUR;
        let reply = |cost: Option<f64>, model: &str| {
            json!({"role":"assistant","at":end,"vendor":"claude","model":model,"inputTokens":1_000_000,"outputTokens":10_000,
                "cacheReadTokens":800_000,"cacheWriteTokens":100_000,"costUsd":cost})
        };
        let mut meter = Meter::new(Window::Days7, end, None, 0);
        meter.add(
            serde_json::from_value(json!({"id":"c1","messages":[
                reply(None, "claude-opus-5-5"), reply(Some(2.52), "claude-opus-5-5"), reply(Some(0.3), "mystery-model")
            ]}))
            .unwrap(),
        );
        let total = meter.finish().total;
        // Opus at 4 / 0.2 / 5 / 20 per million: fresh 0.4, cache read 0.16, cache write 0.5, output 0.2 = 1.26. The second
        // reply's own total is twice that, so each part doubles; the unknown model cannot be split.
        near(total.api_value_usd, 1.26 + 2.52 + 0.3);
        near(total.cost.input_usd, 1.2);
        near(total.cost.cache_read_usd, 0.48);
        near(total.cost.cache_write_usd, 1.5);
        near(total.cost.output_usd, 0.6);
        near(total.cost.other_usd, 0.3);
        // 800k tokens read at 0.2 instead of 4 per million, twice.
        near(total.cache_savings_usd, 2.0 * 3.04);
    }

    #[test]
    fn days_start_at_local_midnight_and_each_ai_counts_a_conversation_once() {
        let now = 1_000 * DAY + 12 * HOUR;
        // Three hours west of UTC: the local day starts at 03:00 UTC.
        let mut meter = Meter::new(Window::Days7, now, None, -3 * 3600);
        let reply = |at: u64, vendor: &str, model: &str, cost: f64, input: u64| json!({"role":"assistant","at":at,"vendor":vendor,"model":model,"inputTokens":input,"outputTokens":input / 10,"costUsd":cost});
        let (late, early) = (1_000 * DAY + 2 * HOUR, 1_000 * DAY + 4 * HOUR);
        meter.add(
            serde_json::from_value(json!({"id":"a","title":"Login screen","projectId":"p1","messages":[
                reply(late, "claude", "claude-opus-5-5", 1.0, 100),
                reply(early, "codex", "gpt-6.1-sol", 0.5, 200),
                reply(early, "claude", "claude-opus-5-5", 0.25, 100)
            ]}))
            .unwrap(),
        );
        meter.add(
            serde_json::from_value(
                json!({"id":"b","title":"Small fix","messages":[reply(early, "claude", "claude-sonnet-5-5", 0.25, 50)]}),
            )
            .unwrap(),
        );
        meter.add(serde_json::from_value(json!({"id":"c","title":"Only asked","messages":[{"role":"user","at":early}]})).unwrap());
        let report = meter.finish();
        assert_eq!(report.conversations, 2);
        assert_eq!(report.timeline.step, DAY);
        assert_eq!(report.timeline.steps, 8);
        assert_eq!(report.timeline.start, 993 * DAY + 3 * HOUR);
        assert_eq!(report.timeline.utc_offset, -3 * HOUR as i64, "the screen names each day with the clock that cut it");
        let claude = report.timeline.series.iter().find(|s| s.vendor == Some(Vendor::Claude)).unwrap();
        let codex = report.timeline.series.iter().find(|s| s.vendor == Some(Vendor::Codex)).unwrap();
        // 02:00 UTC is still the day before, locally.
        assert_eq!((claude.api_value_usd[6], claude.api_value_usd[7]), (1.0, 0.5));
        assert_eq!((codex.api_value_usd[7], codex.tokens[7]), (0.5, 220));
        assert_eq!(report.vendors[0].vendor, Some(Vendor::Claude));
        assert_eq!((report.vendors[0].conversations, report.vendors[1].conversations), (2, 1));
        assert_eq!(report.models[0].model.as_deref(), Some("claude-opus-5-5"));
        near(report.models[0].usage.api_value_usd, 1.25);
        assert_eq!(report.top.iter().map(|row| row.title.as_str()).collect::<Vec<_>>(), ["Login screen", "Small fix"]);
        near(report.top[0].usage.api_value_usd, 1.75);
    }

    #[test]
    fn the_last_day_steps_by_hour_and_only_the_costliest_conversations_are_kept() {
        let now = 100 * HOUR + HOUR / 2;
        let mut meter = Meter::new(Window::Hours24, now, None, 0);
        for n in 0..100u32 {
            meter.add(
                serde_json::from_value(json!({"id":format!("c{n}"),"messages":[
                    {"role":"assistant","at":now,"vendor":"codex","inputTokens":10,"outputTokens":1,"costUsd":f64::from(n) / 100.0}
                ]}))
                .unwrap(),
            );
        }
        let report = meter.finish();
        assert_eq!((report.timeline.step, report.timeline.steps), (HOUR, 25));
        assert_eq!(report.conversations, 100);
        assert_eq!(report.top.len(), TOP);
        assert_eq!(report.top[0].id, "c99");
        assert_eq!(report.top[TOP - 1].id, "c92");
    }
}
