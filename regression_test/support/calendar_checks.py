"""Calendar integration checks use only the disposable regression service."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid

import fixture


def configure(parser=None):
    parser = parser or argparse.ArgumentParser()
    parser.add_argument("--api-origin", required=True)
    parser.add_argument("--database-url", required=True)
    parser.add_argument("--fixture-directory", required=True)
    args = parser.parse_args()
    db = urllib.parse.urlsplit(args.database_url)
    api = urllib.parse.urlsplit(args.api_origin)
    if db.hostname != "127.0.0.1" or api.hostname != "127.0.0.1" or not db.path.startswith("/ats_domain_"):
        raise ValueError("Use the isolated local calendar fixtures.")
    fixture.DB = args.database_url
    fixture.ORIGIN = args.api_origin.rstrip("/")
    fixture.BINDINGS = Path(args.fixture_directory) / "bindings.json"
    if fixture.bindings()["origin"] != fixture.ORIGIN:
        raise ValueError("Fixture origin does not match the local API.")
    return args


def status(path, method, body, role="owner"):
    headers = {"Content-Type": "application/json", "Origin": fixture.ORIGIN}
    if role:
        headers["Cookie"] = "ats-session=" + fixture.bindings()["people"][role]["session"]
    req = urllib.request.Request(fixture.ORIGIN + path, data=json.dumps(body).encode(),
                                 method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=12) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code


def scenario():
    configure()
    check = fixture.check
    request = fixture.request
    people = {name: data["id"] for name, data in fixture.bindings()["people"].items()}
    owner, guest, other = people["owner"], people["collaborator"], people["interviewer"]
    marker = "Calendar " + uuid.uuid4().hex
    base = "/api/calendar/events"
    availability = "/api/calendar/availability"
    slot = dict(startDate="2027-03-07", endDate="2027-03-07", timeZone="America/New_York",
                startTime="09:30", endTime="10:30", allDay=False)
    body = dict(**slot, title=marker, guestIds=[guest, other], recurrence="weekly",
                repeatUntil="2027-03-21", location="Room A", description="Review plans")
    key = str(uuid.uuid4())
    create = dict(**body, requestId=key)
    ids = []

    def read(role="owner", period=("2027-03-01", "2027-04-01"), zone="America/New_York", which="all"):
        url = base + "?" + urllib.parse.urlencode({
            "from": period[0], "to": period[1], "timeZone": zone, "filter": which, "q": marker})
        return request(url, role=role)["items"]

    def schedule(payload):
        result = request(base, payload, expected=201)
        ids.append(str(uuid.UUID(result["id"])))
        return result

    try:
        check("Anonymous account cannot create", status(base, "POST", body, None), 401)
        check("Organizer spoofing is rejected", status(base, "POST", dict(body, organizerId=guest)), 422)
        for name, patch in [
            ("Self invitation", {"guestIds": [owner]}), ("Duplicate guest", {"guestIds": [guest, guest]}),
            ("Unknown identity", {"guestIds": ["missing-" + uuid.uuid4().hex]}),
            ("Invalid IANA zone", {"timeZone": "Moon/Sea"}),
            ("DST gap", {"startDate": "2027-03-14", "endDate": "2027-03-14", "startTime": "02:30"}),
            ("End before start", {"endTime": "09:20"}), ("Unknown recurrence", {"recurrence": "custom"}),
            ("Unbounded series", {"recurrence": "daily", "repeatUntil": "2032-03-07"}),
        ]:
            check(name + " rejected", status(base, "POST", dict(body, **patch)), 400)
        check("Failed writes leave no records", read(), [])
        with ThreadPoolExecutor(max_workers=4) as pool:
            created = list(pool.map(schedule, [create] * 4))
        event = created[0]
        eid = event["id"]
        path = base + "/" + eid
        check("Racing creation retries persist only one event", len(set(ids)), 1)
        check("Organizer belongs to the authenticated account", event["organizerId"], owner)
        check("Reusing a creation request for a different event fails",
              status(base, "POST", dict(create, title=marker + " changed")), 409)
        rows = read()
        check("Three local weekly instances in the query window",
              [x["startDate"] for x in rows], ["2027-03-07", "2027-03-14", "2027-03-21"])
        check("Wall clock remains fixed across daylight saving time",
              [x["startsAt"] for x in rows], [1804429800000, 1805031000000, 1805635800000])
        check("Guest sees the same event and pending status", [(x["id"], x["response"]) for x in read("collaborator", which="pending")],
              [(eid, "pending")] * 3)
        check("Unrelated accounts cannot discover the event", read("unrelated"), [])
        for role, method, url, changes in [
            ("unrelated", "GET", path, None),
            ("collaborator", "PUT", path, dict(body, guestIds=[other], expectedRevision=1)),
            ("collaborator", "DELETE", path, {"expectedRevision": 1}),
            ("collaborator", "POST", path + "/skip", dict(expectedRevision=1, occurrenceDate="2027-03-14")),
            ("unrelated", "POST", path + "/respond", dict(expectedRevision=1, expectedResponse="pending", response="accepted")),
        ]:
            if method == "GET":
                request(url, role=role, expected=404)
            else:
                check("Unauthorized " + method + " denied for " + role + " on " + url,
                      status(url, method, changes, role), 404)
        busy = request(availability, dict(slot, guestIds=[guest, other]))
        check("Free/busy hides other event details", sorted(busy), ["alternatives", "busy"])
        check("Busy participants include organizer and pending guests", sorted(busy["busy"]), sorted([owner, guest, other]))
        check("Offers three free times on a later workday",
              [x["startTime"] for x in busy["alternatives"]], ["09:00", "09:30", "10:00"])
        check("End-to-start meetings do not overlap",
              request(availability, dict(slot, startTime="10:30", endTime="11:00"))["busy"], [])
        check("The organizer can exclude the event under edit",
              request(availability, dict(slot, guestIds=[guest], excludeEventId=eid))["busy"], [])
        check("A non-owner cannot probe an excluded ID",
              status(availability, "POST", dict(slot, excludeEventId=eid), "unrelated"), 404)
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda args: status(path + "/respond", "POST",
                dict(expectedRevision=1, expectedResponse="pending", response=args[1]), args[0]),
                [("collaborator", "accepted"), ("interviewer", "declined")]))
        check("Different guests can reply in parallel", statuses, [200, 200])
        check("Stale answer cannot silently overwrite the guest's current RSVP", status(
            path + "/respond", "POST", dict(expectedRevision=1, expectedResponse="pending",
            response="declined"), "collaborator"), 409)
        check("Declined meetings disappear from the default schedule", len(read("interviewer")), 0)
        check("Declined meetings remain reachable to change an RSVP", len(read("interviewer", which="declined")), 3)
        check("Declined guests are not busy", request(availability, slot, role="interviewer")["busy"], [])
        skipped = request(path + "/skip", dict(expectedRevision=1, occurrenceDate="2027-03-14"))
        check("Single-date cancellation is shared", [r["startDate"] for r in read("collaborator")],
              ["2027-03-07", "2027-03-21"])
        check("Skip updates the series revision and exclusion", [skipped["revision"], skipped["excludedDates"]],
              [2, ["2027-03-14"]])
        with ThreadPoolExecutor(max_workers=2) as pool:
            updates = list(pool.map(lambda venue: status(path, "PUT", dict(body, expectedRevision=2, location=venue)),
                                    ["Conference A", "Conference B"]))
        check("Exactly one competing organizer change commits", sorted(updates), [200, 409])
        current = request(path)
        check("A venue edit preserves guest responses", sorted(g["response"] for g in current["guests"]),
              ["accepted", "declined"])
        check("A venue edit preserves skipped dates", len(read()), 2)
        rescheduled = request(path, dict(body, startTime="09:45", guestIds=[guest], expectedRevision=3), "PUT")
        check("A time change resets responses", [g["response"] for g in rescheduled["guests"]], ["pending"])
        check("Removed guest loses the event immediately", read("interviewer", which="invited"), [])
        request(path, role="interviewer", expected=404)
        check("Removed guest cannot RSVP", status(path + "/respond", "POST", dict(expectedRevision=4,
              expectedResponse="declined", response="accepted"), "interviewer"), 404)
        check("Old series revision cannot cancel", status(path, "DELETE", dict(expectedRevision=1)), 409)
        check("Organizer cancellation succeeds", request(path, dict(expectedRevision=4), "DELETE")["id"], eid)
        check("Cancellation removes the guest's schedule", read("collaborator"), [])
        check("Lost creation response cannot resurrect a cancelled event", status(base, "POST", create), 409)
        # The two most distant time zones still display identical all-day labels.
        all_day = schedule(dict(title=marker, startDate="2027-03-15", endDate="2027-03-16",
                                timeZone="Pacific/Kiritimati", allDay=True, availability="free"))
        check("Floating all-day dates are visible on both inclusive days",
              [len(read(period=(day, end), zone="Pacific/Pago_Pago")) for day, end in [
                  ("2027-03-14", "2027-03-15"), ("2027-03-15", "2027-03-16"),
                  ("2027-03-16", "2027-03-17"), ("2027-03-17", "2027-03-18")]], [0, 1, 1, 0])
        check("A free event does not block scheduling", request(availability, dict(
            slot, startDate="2027-03-15", endDate="2027-03-15", timeZone="Pacific/Kiritimati"))["busy"], [])
        check("One-time events cannot be skipped", status(base + "/" + all_day["id"] + "/skip",
              "POST", dict(expectedRevision=1, occurrenceDate=all_day["startDate"])), 400)
        request(base + "/" + all_day["id"], dict(title=marker, startDate="2027-03-15",
            endDate="2027-03-16", timeZone="Pacific/Kiritimati", allDay=True,
            availability="busy", expectedRevision=1), "PUT")
        check("Free/busy matches displayed all-day dates across the date line",
              [request(availability, dict(slot, startDate=day, endDate=day,
                timeZone="Pacific/Pago_Pago"))["busy"]
                for day in ["2027-03-14", "2027-03-15", "2027-03-16", "2027-03-17"]],
              [[], [owner], [owner], []])
        check("Midnight is an exclusive timed end before a busy floating day",
              request(availability, dict(slot, startDate="2027-03-14", endDate="2027-03-15",
                startTime="23:00", endTime="00:00", timeZone="Pacific/Pago_Pago"))["busy"], [])
        check("Proposed all-day intervals include their last local day",
              request(availability, dict(allDay=True, startDate="2027-03-14", endDate="2027-03-15",
                timeZone="Pacific/Pago_Pago"))["busy"], [owner])
        series = schedule(dict(body, recurrence="daily", repeatUntil="2029-11-30", guestIds=[]))
        check("Large series expands once into bounded occurrence rows", fixture.sql(
            "SELECT count(*) FROM calendar_occurrences WHERE event_id=" + fixture.literal(series["id"])), "1000")
        check("A busy calendar returns only the requested window", len(read(period=("2028-05-01", "2028-06-01"))), 31)
        multilingual = dict(slot, title=marker + " 上海项目周会", location="東京 · 会議室 3",
                            description="设计验收\n다음 계획 🚀", guestIds=[guest])
        localized = schedule(multilingual)
        visible = request(base + "/" + localized["id"], role="collaborator")
        check("CJK, multiline notes and emoji survive a guest read",
              [visible[key] for key in ("title", "location", "description")],
              [multilingual[key] for key in ("title", "location", "description")])

        def window(q, role="owner", which="all", start="2027-03-01", end="2027-04-01", expected=200):
            return request(base + "?" + urllib.parse.urlencode({
                "from": start, "to": end, "timeZone": "America/New_York", "filter": which, "q": q
            }), role=role, expected=expected)

        check("Search finds a meeting by title, venue and notes in three scripts",
              [localized["id"] in [row["id"] for row in window(term, "collaborator", "invited")["items"]]
               for term in ("项目周会", "会議室", "다음 계획")], [True, True, True])
        check("Invitation filters exclude the organizer", window(multilingual["title"], which="invited")["items"], [])
        check("Organizer filter excludes an invited account",
              window(multilingual["title"], "collaborator", "organized")["items"], [])
        check("Search cannot reveal the meeting to an unrelated account",
              window(multilingual["title"], "unrelated")["items"], [])
        capacity = marker + " Capacity"
        for i in range(12):
            schedule(dict(slot, title=capacity + " " + str(i), startDate="2030-01-01",
                          endDate="2030-01-01", recurrence="daily", repeatUntil="2030-03-31"))
        large = window(capacity, start="2030-01-01", end="2030-04-01")
        check("A saturated schedule is bounded and explicitly flagged",
              [len(large["items"]), large["truncated"]], [1000, True])
        check("Truncated results contain deterministic, unique occurrences",
              len({(item["id"], item["startDate"]) for item in large["items"]}), 1000)
        narrow = window(capacity, start="2030-01-01", end="2030-01-08")
        check("Narrowing the same schedule yields complete results",
              [len(narrow["items"]), narrow["truncated"]], [84, False])
        window(capacity, start="2030-01-01", end="2030-04-05", expected=400)
    finally:
        # A request ID is unique to this case. Cleanup also handles a response
        # disappearing after the write commits but before the caller sees it.
        fixture.sql("DELETE FROM calendar_events WHERE organizer_id=" + fixture.literal(owner)
                    + " AND title LIKE " + fixture.literal(marker + "%") + ";"
                    "DELETE FROM calendar_creation_receipts WHERE organizer_id=" + fixture.literal(owner)
                    + " AND request_id=" + fixture.literal(key))
        check("Owned appointments removed", fixture.sql("SELECT count(*) FROM calendar_events WHERE title LIKE "
              + fixture.literal(marker + "%")), "0")
        check("Owned retry receipt removed", fixture.sql("SELECT count(*) FROM calendar_creation_receipts WHERE request_id="
              + fixture.literal(key)), "0")


if __name__ == "__main__":
    try:
        scenario()
    except Exception as failure:
        print(json.dumps({"checks": fixture.CHECKS, "error": str(failure)}))
        sys.exit(1)
    print(json.dumps({"checks": fixture.CHECKS}))
