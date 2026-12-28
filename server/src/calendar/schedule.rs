//! Materialize recurrences once, in the organizer's wall-clock zone. Timed
//! intervals are half-open. Calendar labels for all-day events are inclusive.
use super::model::{AvailabilityQuery, Input, Slot};
use crate::http::ApiError;
use chrono::{Datelike, Duration, Months, NaiveDate, NaiveTime, TimeZone, Timelike, Weekday};
use chrono_tz::Tz;

const MAX_OCCURRENCES: usize = 1000;

pub struct Interval {
    pub start: i64,
    pub end: i64,
    pub date: String,
    pub last_date: String,
}

pub fn invalid(reason: &str) -> ApiError {
    ApiError::Invalid(reason.to_owned())
}

pub fn zone(value: &str) -> Result<Tz, ApiError> {
    value
        .parse()
        .map_err(|_| invalid("Choose a valid IANA time zone."))
}

pub fn date(value: &str) -> Result<NaiveDate, ApiError> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .ok()
        .filter(|d| (1970..=2200).contains(&d.year()) && d.to_string() == value)
        .ok_or_else(|| invalid("Use a valid date between 1970 and 2200, formatted YYYY-MM-DD."))
}

pub(super) fn clock(value: &str) -> Result<NaiveTime, ApiError> {
    NaiveTime::parse_from_str(value, "%H:%M")
        .ok()
        .filter(|t| t.format("%H:%M").to_string() == value)
        .ok_or_else(|| invalid("Choose a valid 24-hour time, formatted HH:mm."))
}

// Some zones transition at midnight. The first real minute on the date is
// its calendar boundary. A completely skipped local date has no such minute.
pub(super) fn boundary(zone: Tz, day: NaiveDate) -> Option<i64> {
    let midnight = day.and_time(NaiveTime::MIN);
    (0..1440).find_map(|m| {
        zone.from_local_datetime(&(midnight + Duration::minutes(m)))
            .earliest()
            .map(|stamp| stamp.timestamp_millis())
    })
}

pub fn window(from: &str, to: &str, time_zone: &str) -> Result<(i64, i64), ApiError> {
    let zone = zone(time_zone)?;
    let first = date(from)?;
    let last = date(to)?;
    if !(1..=93).contains(&(last - first).num_days()) {
        return Err(invalid("Select a window of 1 to 93 days."));
    }
    boundary(zone, first)
        .zip(boundary(zone, last))
        .ok_or_else(|| invalid("This date does not exist in the selected time zone."))
}

struct Schedule {
    first: NaiveDate,
    days: Duration,
    from: NaiveTime,
    to: NaiveTime,
    all_day: bool,
    zone: Tz,
}

impl Schedule {
    fn parse(
        start: &str,
        end: &str,
        from: &str,
        to: &str,
        all_day: bool,
        time_zone: &str,
    ) -> Result<Self, ApiError> {
        let first = date(start)?;
        let days = date(end)? - first;
        let (from, to) = if all_day {
            (NaiveTime::MIN, NaiveTime::MIN)
        } else {
            (clock(from)?, clock(to)?)
        };
        if days.num_days() < 0 || (!all_day && days.is_zero() && to <= from) {
            return Err(invalid("The end must be after the start."));
        }
        if days.num_days() > 365 {
            return Err(invalid("An event may span at most 366 calendar days."));
        }
        Ok(Self {
            first,
            days,
            from,
            to,
            all_day,
            zone: zone(time_zone)?,
        })
    }

    fn on(&self, day: NaiveDate) -> Option<Interval> {
        let last = day + self.days;
        let local = |date: NaiveDate, time: NaiveTime| {
            self.zone
                .from_local_datetime(&date.and_time(time))
                .earliest()
                .map(|stamp| stamp.timestamp_millis())
        };
        let (start, end) = if self.all_day {
            (
                boundary(self.zone, day)?,
                boundary(self.zone, last.succ_opt()?)?,
            )
        } else {
            (local(day, self.from)?, local(last, self.to)?)
        };
        (start < end).then(|| Interval {
            start,
            end,
            date: day.to_string(),
            last_date: last.to_string(),
        })
    }

    fn initial(&self) -> Result<Interval, ApiError> {
        self.on(self.first).ok_or_else(|| {
            invalid(
                "This local time does not exist in the selected time zone. Choose another time.",
            )
        })
    }
}

fn weekday(day: NaiveDate) -> bool {
    !matches!(day.weekday(), Weekday::Sat | Weekday::Sun)
}

pub fn expand(input: &Input, excluded: &[String]) -> Result<Vec<Interval>, ApiError> {
    let schedule = Schedule::parse(
        &input.start_date,
        &input.end_date,
        &input.start_time,
        &input.end_time,
        input.all_day,
        &input.time_zone,
    )?;
    let first = schedule.first;
    if input.recurrence == "none" {
        if !input.repeat_until.is_empty() {
            return Err(invalid("Clear the repeat end date for a one-time event."));
        }
        return Ok(vec![schedule.initial()?]);
    }
    if input.recurrence == "weekdays" && !weekday(first) {
        return Err(invalid(
            "Start a weekday series on a Monday through Friday.",
        ));
    }
    let until = date(&input.repeat_until)?;
    if until < first || (until - first).num_days() > 3660 {
        return Err(invalid(
            "Choose a repeat end date within ten years of the first event.",
        ));
    }
    schedule.initial()?;
    let mut result = vec![];
    for i in 0.. {
        let day = match input.recurrence.as_str() {
            "daily" | "weekdays" => first + Duration::days(i),
            "weekly" => first + Duration::weeks(i),
            "biweekly" => first + Duration::weeks(i * 2),
            "monthly" | "yearly" => {
                let months = if input.recurrence == "monthly" {
                    i
                } else {
                    i * 12
                };
                let day = first + Months::new(months as u32);
                if day > until {
                    break;
                }
                // Jan 31 does not turn into Feb 28 and then Mar 28.
                if day.day() != first.day() {
                    continue;
                }
                day
            }
            _ => return Err(invalid("Choose a supported repeat pattern.")),
        };
        if day > until {
            break;
        }
        if input.recurrence == "weekdays" && !weekday(day) {
            continue;
        }
        // A later recurrence falling in a forward clock gap is omitted. A
        // repeated local time in the autumn always uses its first occurrence.
        let Some(interval) = schedule.on(day) else {
            continue;
        };
        if excluded.contains(&interval.date) {
            continue;
        }
        if result.len() == MAX_OCCURRENCES {
            return Err(invalid("A series can contain at most 1,000 occurrences."));
        }
        result.push(interval);
    }
    if result.is_empty() {
        return Err(invalid("This schedule has no remaining occurrences."));
    }
    Ok(result)
}

// Only the proposed slot and optional alternatives leave the server. We never
// return another person's event IDs, subjects, meeting links or actual hours.
pub fn candidates(input: &AvailabilityQuery) -> Result<Vec<(Interval, Slot)>, ApiError> {
    let schedule = Schedule::parse(
        &input.start_date,
        &input.end_date,
        &input.start_time,
        &input.end_time,
        input.all_day,
        &input.time_zone,
    )?;
    let mut result = vec![(
        schedule.initial()?,
        Slot {
            start_date: input.start_date.clone(),
            end_date: input.end_date.clone(),
            start_time: input.start_time.clone(),
            end_time: input.end_time.clone(),
        },
    )];
    let minutes = (schedule.to - schedule.from).num_minutes();
    if schedule.all_day || !schedule.days.is_zero() || !(1..=540).contains(&minutes) {
        return Ok(result);
    }
    let start_minute = schedule.from.num_seconds_from_midnight() as i64 / 60;
    for offset in 0..=7 {
        let day = schedule.first + Duration::days(offset);
        if !weekday(day) || day.year() > 2200 {
            continue;
        }
        for minute in (9 * 60..=18 * 60 - minutes).step_by(30) {
            if offset == 0 && minute <= start_minute {
                continue;
            }
            let from = NaiveTime::MIN + Duration::minutes(minute);
            let to = from + Duration::minutes(minutes);
            let option = Schedule {
                first: day,
                from,
                to,
                ..schedule
            };
            if let Some(interval) = option.on(day) {
                result.push((
                    interval,
                    Slot {
                        start_date: day.to_string(),
                        end_date: day.to_string(),
                        start_time: from.format("%H:%M").to_string(),
                        end_time: to.format("%H:%M").to_string(),
                    },
                ));
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Input {
        serde_json::from_value(serde_json::json!({
            "title": "Planning", "startDate": "2027-03-07", "endDate": "2027-03-07",
            "startTime": "09:30", "endTime": "10:30", "timeZone": "America/New_York",
            "recurrence": "weekly", "repeatUntil": "2027-03-21"
        }))
        .unwrap()
    }

    #[test]
    fn local_schedule_survives_clock_change_and_exclusions() {
        let input = sample();
        let times = expand(&input, &[]).unwrap();
        assert_eq!(times.len(), 3);
        assert_eq!(times[1].start - times[0].start, 167 * 3_600_000);
        assert_eq!(times[2].start - times[1].start, 168 * 3_600_000);
        assert_eq!(expand(&input, &["2027-03-14".into()]).unwrap().len(), 2);
        let gap = Input {
            start_time: "02:30".into(),
            ..input
        };
        assert_eq!(expand(&gap, &[]).unwrap().len(), 2);
        let first_gap = Input {
            start_date: "2027-03-14".into(),
            end_date: "2027-03-14".into(),
            ..gap
        };
        assert!(expand(&first_gap, &[]).is_err());
    }

    #[test]
    fn all_day_is_inclusive_and_not_a_fixed_duration() {
        let input = Input {
            all_day: true,
            ..sample()
        };
        let times = expand(&input, &[]).unwrap();
        assert_eq!(times[1].end - times[1].start, 23 * 3_600_000);
        assert_eq!(times[1].date, times[1].last_date);
        assert_eq!(
            window("2027-03-14", "2027-03-15", "America/New_York").unwrap(),
            (times[1].start, times[1].end)
        );
    }

    #[test]
    fn invalid_dates_are_not_silently_reinterpreted() {
        for value in ["2027-02-29", "2027-2-3", "2027-10-01x", "0001-01-01"] {
            assert!(date(value).is_err());
        }
        for value in ["24:00", "9:00", "12:30:00"] {
            assert!(clock(value).is_err());
        }
        assert!(window("2027-03-14", "2027-03-14", "UTC").is_err());
        assert!(window("2027-03-14", "2028-03-14", "UTC").is_err());
        assert!(zone("Mars/Phobos").is_err());
        assert!(
            expand(
                &Input {
                    recurrence: "daily".into(),
                    repeat_until: "2032-01-01".into(),
                    ..sample()
                },
                &[]
            )
            .is_err()
        );
    }

    #[test]
    fn month_end_and_leap_day_skip_nonexistent_dates() {
        let input = Input {
            start_date: "2028-01-31".into(),
            end_date: "2028-01-31".into(),
            recurrence: "monthly".into(),
            repeat_until: "2028-04-30".into(),
            ..sample()
        };
        let rows = expand(&input, &[]).unwrap();
        assert_eq!(
            rows.iter().map(|r| &r.date[..]).collect::<Vec<_>>(),
            vec!["2028-01-31", "2028-03-31"]
        );
        let yearly = Input {
            start_date: "2028-02-29".into(),
            end_date: "2028-02-29".into(),
            recurrence: "yearly".into(),
            repeat_until: "2032-02-29".into(),
            ..sample()
        };
        assert_eq!(expand(&yearly, &[]).unwrap().len(), 2);
    }

    #[test]
    fn repeated_hour_uses_the_first_instant_and_missing_days_are_rejected() {
        let input = Input {
            start_date: "2027-11-07".into(),
            end_date: "2027-11-07".into(),
            start_time: "01:30".into(),
            end_time: "02:30".into(),
            repeat_until: "2027-11-14".into(),
            ..sample()
        };
        let rows = expand(&input, &[]).unwrap();
        assert_eq!(rows[0].end - rows[0].start, 2 * 3_600_000);
        assert_eq!(rows[1].end - rows[1].start, 3_600_000);
        assert!(window("2011-12-30", "2011-12-31", "Pacific/Apia").is_err());
    }

    #[test]
    fn business_days_and_fortnights_keep_their_anchor() {
        let input = Input {
            recurrence: "weekdays".into(),
            start_date: "2027-03-12".into(),
            end_date: "2027-03-12".into(),
            repeat_until: "2027-03-16".into(),
            ..sample()
        };
        let rows = expand(&input, &[]).unwrap();
        assert_eq!(
            rows.iter().map(|row| row.date.as_str()).collect::<Vec<_>>(),
            ["2027-03-12", "2027-03-15", "2027-03-16"]
        );
        let biweekly = Input {
            recurrence: "biweekly".into(),
            ..sample()
        };
        let rows = expand(&biweekly, &[]).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].date, "2027-03-21");
    }

    #[test]
    fn proposals_keep_duration_and_respect_working_hours() {
        let mut proposal: AvailabilityQuery = serde_json::from_value(serde_json::json!({
            "startDate": "2027-03-12", "endDate": "2027-03-12", "timeZone": "America/New_York",
            "startTime": "17:00", "endTime": "17:45"
        }))
        .unwrap();
        let slots = candidates(&proposal).unwrap();
        assert_eq!(slots[1].1.start_date, "2027-03-15");
        assert_eq!(slots[1].1.start_time, "09:00");
        assert_eq!(slots[1].1.end_time, "09:45");
        for (interval, slot) in slots.iter().skip(1) {
            assert!(weekday(date(&slot.start_date).unwrap()));
            assert!(slot.start_time.as_str() >= "09:00" && slot.end_time.as_str() <= "18:00");
            assert_eq!(interval.end - interval.start, 45 * 60_000);
        }
        proposal.end_date = "2027-03-13".into();
        assert_eq!(candidates(&proposal).unwrap().len(), 1);
        proposal.all_day = true;
        assert_eq!(candidates(&proposal).unwrap().len(), 1);
    }
}
