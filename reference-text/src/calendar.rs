use super::{Value, Write, line, list, text};
use chrono::{DateTime, LocalResult, NaiveDate, NaiveTime, TimeZone};
use chrono_tz::Tz;

// Timestamps here *are* the object. Keep times with their local date and
// zone. Retain distinct offsets for a repeated hour across a DST transition.
pub(super) fn write(out: &mut String, value: &Value) {
    let last = NaiveDate::parse_from_str(text(&value["to"]), "%Y-%m-%d")
        .ok()
        .and_then(|day| day.pred_opt())
        .map(|day| day.to_string());
    let _ = write!(
        out,
        "\nCalendar · {} · {}\n{} through {}",
        line(text(&value["name"])),
        line(text(&value["timeZone"])),
        text(&value["from"]),
        last.as_deref().unwrap_or("?")
    );
    let busy = list(&value["busy"]);
    if busy.is_empty() {
        out.push_str("\nNo busy periods");
        return;
    }
    out.push_str("\nBusy");
    let zone = text(&value["timeZone"]).parse::<Tz>().ok();
    let repeated = |local| {
        zone.is_some_and(|tz| matches!(tz.from_local_datetime(&local), LocalResult::Ambiguous(..)))
    };
    let mut previous = None;
    for period in busy {
        let a = text(&period["start"]);
        let b = text(&period["end"]);
        let (Ok(start), Ok(end)) = (
            DateTime::parse_from_rfc3339(a),
            DateTime::parse_from_rfc3339(b),
        ) else {
            let _ = write!(out, "\n{} – {}", line(a), line(b));
            previous = None;
            continue;
        };
        let day = start.date_naive();
        if previous == Some(day) {
            out.push_str(", ");
        } else {
            let _ = write!(out, "\n{}  ", start.format("%Y-%m-%d %a"));
        }
        previous = Some(day);
        let midnight = end.time() == NaiveTime::MIN && day.succ_opt() == Some(end.date_naive());
        if midnight && start.time() == NaiveTime::MIN {
            out.push_str("all day");
        } else if start.offset() != end.offset()
            || repeated(start.naive_local())
            || repeated(end.naive_local())
        {
            let _ = write!(
                out,
                "{} – {}",
                start.format("%H:%M %:z"),
                end.format("%Y-%m-%d %H:%M %:z")
            );
        } else if midnight {
            let _ = write!(out, "{}–24:00", start.format("%H:%M"));
        } else if day != end.date_naive() {
            let _ = write!(
                out,
                "{} – {}",
                start.format("%H:%M"),
                end.format("%Y-%m-%d %H:%M")
            );
        } else {
            let _ = write!(out, "{}–{}", start.format("%H:%M"), end.format("%H:%M"));
        }
    }
}
