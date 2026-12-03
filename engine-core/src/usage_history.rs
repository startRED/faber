//! A range of local usage. Saved reply counters already include their helpers, so a reply contributes exactly once.
use crate::act::{ActKind, Actor, ActorRole, FaberAct};
use crate::model::{Role, Vendor};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const HOUR: u64 = 3_600_000;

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
}

/// Read counters from a Faber conversation without retaining prompts, replies or tool output.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedUsage {
    pub id: String,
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
    fn add(&mut self, reply: &ReplyUsage, mixed: bool) {
        let input = reply.input_tokens.unwrap_or_default();
        let output = reply.output_tokens.unwrap_or_default();
        let read = reply.cache_read_tokens.unwrap_or_default();
        let write = reply.cache_write_tokens.unwrap_or_default();
        let price = reply.cost_usd.filter(|usd| usd.is_finite() && *usd >= 0.0).or_else(|| {
            if mixed || reply.input_tokens.is_none() || reply.output_tokens.is_none() {
                return None;
            }
            crate::usage::api_price(reply.model.as_deref()?, input, output, read, write, reply.cache_write_1h_tokens.unwrap_or_default())
        });
        self.replies += 1;
        self.input_tokens = self.input_tokens.saturating_add(input);
        self.output_tokens = self.output_tokens.saturating_add(output);
        self.cache_read_tokens = self.cache_read_tokens.saturating_add(read);
        self.cache_write_tokens = self.cache_write_tokens.saturating_add(write);
        self.api_value_usd = (self.api_value_usd + price.unwrap_or_default()).min(f64::MAX);
        self.unpriced_replies += u64::from(price.is_none());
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

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PartRow {
    pub part: crate::usage::UsagePart,
    pub calls: u64,
    pub api_value_usd: f64,
    pub unmetered: u32,
    pub overhead: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub start: u64,
    pub end: u64,
    pub total: Totals,
    pub rows: Vec<UsageRow>,
    pub unreadable_conversations: u64,
    /// Per-part cost ledger breakdown (R602: "every part pays its way"), sorted costliest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parts: Vec<PartRow>,
    /// API-equivalent USD added by Faber's own auxiliary parts (everything except `Main`).
    #[serde(default)]
    pub overhead_usd: f64,
}

pub struct Meter {
    start: u64,
    end: u64,
    vendor: Option<Vendor>,
    pub unreadable_conversations: u64,
    total: Totals,
    rows: BTreeMap<(Option<Vendor>, Option<String>), Totals>,
}

impl Meter {
    pub fn new(window: Window, now: u64, vendor: Option<Vendor>) -> Self {
        Self { start: window.start(now), end: now, vendor, unreadable_conversations: 0, total: Totals::default(), rows: BTreeMap::new() }
    }

    pub fn add(&mut self, saved: SavedUsage) {
        for reply in saved.messages {
            if reply.role != Role::Assistant || reply.at == 0 || !(self.start..=self.end).contains(&reply.at) {
                continue;
            }
            let mixed = reply.mixed();
            let vendor = if mixed { None } else { reply.vendor };
            if self.vendor.is_some() && vendor != self.vendor {
                continue;
            }
            self.total.add(&reply, mixed);
            self.rows.entry((vendor, saved.project_id.clone())).or_default().add(&reply, mixed);
        }
    }

    pub fn finish(self) -> Report {
        Report {
            start: self.start,
            end: self.end,
            total: self.total,
            rows: self.rows.into_iter().map(|((vendor, project_id), usage)| UsageRow { vendor, project_id, usage }).collect(),
            unreadable_conversations: self.unreadable_conversations,
            parts: Vec::new(),
            overhead_usd: 0.0,
        }
    }
}

/// Build sorted `PartRow`s and total Faber overhead USD from aggregated per-part totals.
pub fn part_rows(totals: BTreeMap<crate::usage::UsagePart, crate::usage::PartTotals>) -> (Vec<PartRow>, f64) {
    let mut overhead_usd = 0.0;
    let mut rows: Vec<PartRow> = totals
        .into_iter()
        .filter(|(_, t)| t.calls > 0)
        .map(|(part, t)| {
            let overhead = part.is_overhead();
            if overhead && t.api_value_usd.is_finite() && t.api_value_usd >= 0.0 {
                overhead_usd = (overhead_usd + t.api_value_usd).min(f64::MAX);
            }
            PartRow { part, calls: t.calls, api_value_usd: t.api_value_usd, unmetered: t.unmetered, overhead }
        })
        .collect();
    rows.sort_by(|a, b| b.api_value_usd.total_cmp(&a.api_value_usd).then(b.calls.cmp(&a.calls)));
    (rows, overhead_usd)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn exact_range_and_weighted_cache_share_use_only_replies_with_reported_counts() {
        let end = 100 * HOUR;
        let mut meter = Meter::new(Window::Hours24, end, None);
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
        let mut all = Meter::new(Window::Days7, 100 * HOUR, None);
        all.add(saved());
        let report = all.finish();
        assert_eq!(report.total.api_value_usd, 0.5);
        assert_eq!(report.total.mixed_replies, 1);
        assert_eq!(report.rows[0].vendor, None);
        let mut claude = Meter::new(Window::Days7, 100 * HOUR, Some(Vendor::Claude));
        claude.add(saved());
        assert_eq!(claude.finish().total.replies, 0);
    }
}
