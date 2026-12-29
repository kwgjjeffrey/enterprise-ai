"""Isolated counterparty and cleanup for the Calendar browser case."""
import argparse
import json
import uuid

from calendar_checks import configure
import fixture


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=["reply", "invite", "clean"])
    parser.add_argument("--marker", required=True, type=uuid.UUID)
    parser.add_argument("--event", type=uuid.UUID)
    parser.add_argument("--receipt", type=uuid.UUID, action="append", default=[])
    args = configure(parser)
    marker = args.marker.hex[:12]
    ids = fixture.bindings()["people"]
    owner, guest = ids["owner"]["id"], ids["collaborator"]["id"]
    base = "/api/calendar/events"
    if args.operation == "invite":
        event = fixture.request(base, dict(
            title="Planning · " + marker, guestIds=[owner], startDate="2027-03-10",
            endDate="2027-03-10", startTime="14:30", endTime="15:00", color="amber",
            timeZone="America/New_York"), role="collaborator", expected=201)
        return {"event": event["id"], "owner": owner, "guest": guest}
    if args.operation == "reply":
        path = base + "/" + str(args.event)
        current = fixture.request(path, role="collaborator")
        if marker not in current["title"] or current["organizerId"] != owner:
            raise ValueError("Refusing to change an unrelated invitation.")
        return fixture.request(path + "/respond", dict(expectedRevision=current["revision"],
            expectedResponse="pending", response="accepted"), role="collaborator")
    owned = ("organizer_id IN (" + fixture.literal(owner) + "," + fixture.literal(guest)
             + ") AND title LIKE " + fixture.literal("%" + marker))
    fixture.sql("DELETE FROM calendar_events WHERE " + owned)
    receipts = "0"
    if args.receipt:
        clause = "organizer_id=" + fixture.literal(owner) + " AND request_id IN (" + ",".join(
            fixture.literal(key) for key in args.receipt) + ")"
        fixture.sql("DELETE FROM calendar_creation_receipts WHERE " + clause)
        receipts = fixture.sql("SELECT count(*) FROM calendar_creation_receipts WHERE " + clause)
    return {"remaining": fixture.sql("SELECT count(*) FROM calendar_events WHERE " + owned), "receipts": receipts}


if __name__ == "__main__":
    print(json.dumps(run()))
