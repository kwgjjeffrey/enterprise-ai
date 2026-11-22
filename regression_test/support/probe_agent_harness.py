#!/usr/bin/env python3
"""Probe installed provider adapters, without changing login or replaying sends.

Use --send-hello to create one native test conversation. Success requires a real
reply, history containing that exchange, and the same history after reconnect.
The native provider retains the test conversation; this script stores no history.
"""
import argparse
import asyncio
import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import sys


def error_summary(error):
    text = str(error) or type(error).__name__
    text = re.sub(r"https?://\S+", "[provider URL omitted]", text)
    text = re.sub(r'(?i)(bearer\s+|(?:accessToken|refreshToken|password)["\s:=]+)[^\s,}]+', r"\1[redacted]", text)
    return text[:500]


def texts(rows, role):
    return [part["text"] for row in rows if row.get("role") == role
            for part in row.get("content", []) if part.get("type") == "text" and part.get("text", "").strip()]


async def probe(args):
    skill = args.skill.expanduser().absolute()
    home = args.home.expanduser().absolute()
    os.environ.update(RECRUITMENT_SKILL_DIR=str(skill), RECRUITMENT_HOME=str(home), RECRUITMENT_PYTHON=sys.executable)
    spec = importlib.util.spec_from_file_location("ats_installed_harness", skill / "utils/agent_harness.py")
    harness = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(harness)
    events = []
    harness.emit = lambda kind, **values: events.append(copy.deepcopy({"type": kind, **values}))
    workspace = home / "data/artifacts" / args.agent
    workspace.mkdir(parents=True, exist_ok=True)
    cls = harness.MyFlicker if args.agent == "myflicker" else harness.WorkBuddy
    result = {"agent": args.agent, "mode": "send-hello" if args.send_hello else "read-only", "accepted": False}

    async def attempt(name, operation, timeout):
        try:
            return await asyncio.wait_for(operation, timeout)
        except Exception as error:
            result[name + "Error"] = error_summary(error)
            return None

    async def listing(client, label):
        start = len(events)
        await attempt(label, client.list(), 40)
        rows = next((e["threads"] for e in reversed(events[start:]) if e["type"] == "threads"), None)
        result[label] = {"retrieved": rows is not None, "count": len(rows or [])}
        return rows or []

    async def history(client, sid, label):
        start = len(events)
        await attempt(label, client.read(sid), 60)
        rows = {e["message"]["id"]: e["message"] for e in events[start:] if e["type"] == "historyItem"}
        complete = any(e["type"] == "historyDone" and e.get("threadId") == sid for e in events[start:])
        result[label] = {"complete": complete, "messageCount": len(rows),
                         "containsHello": "hello" in texts(rows.values(), "user"),
                         "helloCount": texts(rows.values(), "user").count("hello"),
                         "assistantTextCount": len(texts(rows.values(), "assistant"))}
        return texts(rows.values(), "assistant") if complete else []

    client = cls(workspace)
    try:
        await attempt("connect", client.connect(), 60)
        result["ready"] = next((e for e in reversed(events) if e["type"] == "ready"), None)
        if "connectError" in result:
            return result
        if args.agent == "workbuddy":
            # Examine token presence inside the owned runtime only. Never print,
            # persist or inject the returned credential into another process.
            info = await attempt("credentialProbe", client.rpc("_codebuddy.ai/getUserInfo", {}, 10), 15)
            if info is not None:
                account = info.get("userInfo") or {}
                result["credentialState"] = {"userInfoPresent": bool(account),
                                              "accessTokenPresent": bool(account.get("accessToken") or account.get("token"))}
                del account, info
        rows = await listing(client, "sessionList")
        replies = []
        if args.send_hello:
            if args.idle_seconds:
                # Reproduce composing in an open browser, rather than sending
                # immediately after a successful transport handshake.
                await asyncio.sleep(args.idle_seconds)
                result["idleSecondsBeforeSend"] = args.idle_seconds
            start = len(events)
            await attempt("send", client.send({"text": "hello", "images": []}), args.timeout)
            messages = {e["message"]["id"]: e["message"] for e in events[start:] if e["type"] == "message"}
            replies = texts(messages.values(), "assistant")
            result["reply"] = {"received": bool(replies), "text": replies[-1][:500] if replies else None,
                               "completed": any(e["type"] == "done" and e.get("status") == "completed" for e in events[start:])}
        sid = client.current or (rows[0]["id"] if rows else None)
        if sid is None:
            result["historyError"] = "No native ATS conversation available; history was not verified."
            return result
        result["sessionId"] = sid
        restored = await history(client, sid, "history")
        if args.follow_up_hello:
            # This is a new explicitly requested turn, after confirming the
            # first completed exchange. Never replay a failed/uncertain send.
            if not (replies and result["reply"]["completed"] and result["history"]["containsHello"]):
                result["followUpError"] = "Initial exchange was not verified; no follow-up was sent."
                return result
            start = len(events)
            await attempt("followUp", client.send({"text": "hello", "threadId": sid, "images": []}), args.timeout)
            messages = {e["message"]["id"]: e["message"] for e in events[start:] if e["type"] == "message"}
            follow_replies = texts(messages.values(), "assistant")
            result["followUp"] = {"sameSession": client.current == sid,
                                  "received": bool(follow_replies),
                                  "completed": any(e["type"] == "done" and e.get("status") == "completed" for e in events[start:])}
            replies.extend(follow_replies)
            restored = await history(client, sid, "history")
        await client.close()
        client = cls(workspace)
        await attempt("reconnect", client.connect(), 60)
        if "reconnectError" in result:
            return result
        rows = await listing(client, "reconnectedSessionList")
        result["sameSessionListedAfterReconnect"] = any(row["id"] == sid for row in rows)
        again = await history(client, sid, "reconnectedHistory") if result["sameSessionListedAfterReconnect"] else []
        result["accepted"] = bool(args.send_hello and replies and result["reply"]["completed"]
                                  and result["history"]["containsHello"]
                                  and result.get("reconnectedHistory", {}).get("containsHello")
                                  and all(reply in restored and reply in again for reply in replies)
                                  and (not args.follow_up_hello or (result["followUp"]["sameSession"]
                                       and result["followUp"]["received"] and result["followUp"]["completed"]
                                       and result["reconnectedHistory"]["helloCount"] == 2))
                                  and not any(key.endswith("Error") for key in result))
        return result
    finally:
        await client.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("agent", choices=["myflicker", "workbuddy"])
    parser.add_argument("--skill", type=Path, default=Path.home() / ".agents/skills/recruitment-superpower")
    parser.add_argument("--home", type=Path, default=Path.home() / ".local/share/recruitment-superpower")
    parser.add_argument("--send-hello", action="store_true", help="Send once; never retry an uncertain or failed send")
    parser.add_argument("--follow-up-hello", action="store_true", help="After verifying hello, send a second hello to the same native session")
    parser.add_argument("--timeout", type=int, default=120)
    parser.add_argument("--idle-seconds", type=float, default=0, help="Leave the native connection idle before sending hello")
    args = parser.parse_args()
    if args.follow_up_hello and not args.send_hello:
        parser.error("--follow-up-hello requires --send-hello")
    if not 0 <= args.idle_seconds <= 300:
        parser.error("--idle-seconds must be between 0 and 300")
    try:
        result = asyncio.run(probe(args))
    except Exception as error:
        result = {"agent": args.agent, "accepted": False, "probeError": error_summary(error)}
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["accepted"] else 1


if __name__ == "__main__":
    sys.exit(main())
