//! Calendar rules for a scheduled prompt. A saved due time is an instant, even when its rule follows the local clock.
use chrono::{DateTime, Datelike, Days, Duration, NaiveDateTime, TimeZone, Utc};
use serde::{Deserialize, Serialize};

const MINUTE_MS: i64 = 60_000;
const MAX_EVERY_MINUTES: u32 = 365 * 24 * 60;
const DAY_LIMIT: u64 = 8;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Recurrence {
    Once {
        at: i64,
    },
    Every {
        from: i64,
        minutes: u32,
    },
    /// Sunday is bit 0. Save the mask so an edit and a resumed run interpret it the same way.
    LocalTime {
        hour: u8,
        minute: u8,
        weekdays: u8,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Due {
    pub at: i64,
    /// A recurring occurrence had more time to run than its grace period permits.
    pub missed: bool,
}

impl Recurrence {
    pub fn valid(&self) -> bool {
        let valid_at = |at: i64| at > 0 && DateTime::<Utc>::from_timestamp_millis(at).is_some();
        match *self {
            Self::Once { at } => valid_at(at),
            Self::Every { from, minutes } => valid_at(from) && (1..=MAX_EVERY_MINUTES).contains(&minutes),
            Self::LocalTime { hour, minute, weekdays } => hour < 24 && minute < 60 && (1..=0x7f).contains(&weekdays),
        }
    }

    /// The next eligible instant on or after `from`.
    pub fn next<Tz: TimeZone>(&self, from: i64, zone: &Tz) -> Option<i64> {
        if !self.valid() {
            return None;
        }
        match *self {
            Self::Once { at } => (at >= from).then_some(at),
            Self::Every { from: start, minutes } => {
                let step = i64::from(minutes) * MINUTE_MS;
                let elapsed = from.saturating_sub(start).max(0);
                let periods = elapsed / step + i64::from(elapsed % step != 0);
                start.checked_add(periods.checked_mul(step)?)
            }
            Self::LocalTime { hour, minute, weekdays } => {
                let day = zone.timestamp_millis_opt(from).single()?.date_naive();
                (0..=DAY_LIMIT).find_map(|offset| {
                    let day = day.checked_add_days(Days::new(offset))?;
                    allows_day(weekdays, day)
                        .then(|| local_millis(zone, day.and_hms_opt(hour.into(), minute.into(), 0)?))
                        .flatten()
                        .filter(|at| *at >= from)
                })
            }
        }
    }

    /// Only the latest occurrence can catch up. Older occurrences do not accumulate while Faber is closed.
    pub fn due<Tz: TimeZone>(&self, cursor: i64, now: i64, grace_ms: i64, zone: &Tz) -> Option<Due> {
        if !self.valid() || cursor > now {
            return None;
        }
        let at = match *self {
            Self::Once { at } => (cursor..=now).contains(&at).then_some(at)?,
            Self::Every { from, minutes } => {
                let step = i64::from(minutes) * MINUTE_MS;
                let elapsed = now.checked_sub(from)?;
                if elapsed < 0 {
                    return None;
                }
                from.checked_add(elapsed / step * step)?
            }
            Self::LocalTime { hour, minute, weekdays } => {
                let day = zone.timestamp_millis_opt(now).single()?.date_naive();
                (0..=DAY_LIMIT).find_map(|offset| {
                    let day = day.checked_sub_days(Days::new(offset))?;
                    allows_day(weekdays, day)
                        .then(|| local_millis(zone, day.and_hms_opt(hour.into(), minute.into(), 0)?))
                        .flatten()
                        .filter(|at| *at <= now)
                })?
            }
        };
        (at >= cursor).then(|| Due { at, missed: now.saturating_sub(at) > grace_ms.max(0) })
    }
}

fn allows_day(weekdays: u8, day: chrono::NaiveDate) -> bool {
    weekdays & (1 << day.weekday().num_days_from_sunday()) != 0
}

/// Use the first instant when the clock turns back and the first valid minute if it jumps forward.
fn local_millis<Tz: TimeZone>(zone: &Tz, wall: NaiveDateTime) -> Option<i64> {
    (0..=24 * 60).find_map(|offset| {
        let time = wall.checked_add_signed(Duration::minutes(offset))?;
        zone.from_local_datetime(&time).earliest().map(|seen| seen.timestamp_millis())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    const START: i64 = 1_800_000_000_000;

    #[test]
    fn a_recurring_schedule_catches_up_once_within_its_grace_period() {
        let rule = Recurrence::Every { from: START, minutes: 5 };
        let latest = START + 20 * MINUTE_MS;
        let now = latest + MINUTE_MS;
        assert_eq!(rule.due(START, now, 2 * MINUTE_MS, &Utc), Some(Due { at: latest, missed: false }));
        assert_eq!(rule.due(START, now, 5_000, &Utc), Some(Due { at: latest, missed: true }));
        assert_eq!(rule.due(latest + 1, now, 2 * MINUTE_MS, &Utc), None);
        assert_eq!(rule.next(latest + 1, &Utc), Some(latest + 5 * MINUTE_MS));
    }

    #[test]
    fn a_one_time_schedule_does_not_repeat_after_its_occurrence() {
        let rule = Recurrence::Once { at: START };
        assert_eq!(rule.next(START, &Utc), Some(START));
        assert_eq!(rule.next(START + 1, &Utc), None);
        assert_eq!(rule.due(START, START + 9, 5, &Utc), Some(Due { at: START, missed: true }));
        assert_eq!(rule.due(START + 1, START + 9, 10, &Utc), None);
    }

    #[test]
    fn a_weekly_rule_uses_the_devices_wall_clock() {
        let zone = FixedOffset::west_opt(3 * 3600).unwrap();
        let monday = zone.with_ymd_and_hms(2026, 11, 30, 8, 15, 0).unwrap().timestamp_millis();
        let rule = Recurrence::LocalTime { hour: 8, minute: 15, weekdays: 0b10 };
        assert_eq!(rule.next(monday - 42 * 3600 * 1000, &zone), Some(monday));
        assert_eq!(rule.next(monday + 1, &zone), Some(monday + 7 * 24 * 3600 * 1000));
        assert_eq!(rule.due(monday - 42 * 3600 * 1000, monday - 1, 60_000, &zone), None);
    }

    #[test]
    fn invalid_stored_calendar_rules_cannot_run() {
        for invalid in [
            Recurrence::Every { from: START, minutes: 0 },
            Recurrence::LocalTime { hour: 24, minute: 0, weekdays: 1 },
            Recurrence::LocalTime { hour: 4, minute: 0, weekdays: 0 },
        ] {
            assert_eq!(invalid.next(START, &Utc), None);
            assert_eq!(invalid.due(START, START, 1000, &Utc), None);
        }
    }
}
