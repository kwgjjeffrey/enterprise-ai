import { DateTime } from "luxon";
import type { Appointment, Occurrence } from "./types";
import { dayOf, utcDay } from "./time";

const escape = (value: string) =>
  value
    .replaceAll("\\", "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/[,;]/g, (char) => "\\" + char);
const stamp = (time: number) => DateTime.fromMillis(time, { zone: "UTC" }).toFormat("yyyyMMdd'T'HHmmss'Z'");
const basic = (day: string) => day.replaceAll("-", "");

// Keep UTF-8 characters intact and account for the leading space continuation.
function fold(line: string) {
  const encoder = new TextEncoder();
  let bytes = 0;
  let output = "";
  for (const char of line) {
    const width = encoder.encode(char).length;
    if (bytes + width > 75) {
      output += "\r\n ";
      bytes = 1;
    }
    bytes += width;
    output += char;
  }
  return output;
}

/** Export the selected occurrence only. No guest directory, personal calendar
 * link or scheduling method is included in a downloaded file. */
export function calendarFile(event: Appointment, item: Occurrence) {
  const timing = item.allDay
    ? [
        "DTSTART;VALUE=DATE:" + basic(item.startDate),
        "DTEND;VALUE=DATE:" + basic(dayOf(utcDay(item.endDate).plus({ days: 1 }))),
      ]
    : ["DTSTART:" + stamp(item.startsAt), "DTEND:" + stamp(item.endsAt)];
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Enterprise AI//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    "UID:" + event.id + "-" + basic(item.startDate) + "@calendar",
    "SEQUENCE:" + event.revision,
    "DTSTAMP:" + stamp(Date.now()),
    ...timing,
    "SUMMARY:" + escape(event.title),
    "LOCATION:" + escape(event.location),
    "DESCRIPTION:" + escape(event.description),
    "TRANSP:" + (event.availability === "busy" ? "OPAQUE" : "TRANSPARENT"),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
}

export function download(event: Appointment, item: Occurrence) {
  const file = new Blob([calendarFile(event, item)], { type: "text/calendar;charset=utf-8" });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(file);
  anchor.download = "Event-" + item.startDate + ".ics";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
