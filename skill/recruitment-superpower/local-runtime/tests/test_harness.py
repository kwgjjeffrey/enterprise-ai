"""Adapter contract tests: isolation, loss handling and native message mapping."""
import asyncio
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from decimal import Decimal
from unittest.mock import AsyncMock, patch

SOURCE = Path(__file__).resolve().parents[2] / "utils/agent_harness.py"
spec = importlib.util.spec_from_file_location("agent_harness", SOURCE)
harness = importlib.util.module_from_spec(spec)
spec.loader.exec_module(harness)


class HarnessContracts(unittest.IsolatedAsyncioTestCase):
    async def test_flick_read_recovers_without_replaying_mutations_or_leaking_stderr(self):
        provider = harness.MyFlicker(Path("/owned/ats/myflicker"))
        provider.cli = "/installed/flick"
        native = AsyncMock(side_effect=[RuntimeError("private upstream details"), '{"messages": []}'])
        with patch.object(harness, "command", native), patch.object(harness.asyncio, "sleep", AsyncMock()):
            self.assertEqual(await provider.cli_json("session", "messages", "owned"), {"messages": []})
        self.assertEqual(native.await_count, 2)
        for args in [("session", "send", "hello"), ("session", "stop", "owned"), ("project", "add", "/owned")]:
            native = AsyncMock(side_effect=RuntimeError("private upstream details"))
            with patch.object(harness, "command", native):
                with self.assertRaises(RuntimeError) as error:
                    await provider.cli_json(*args)
            self.assertEqual(native.await_count, 1)
            self.assertNotIn("private upstream", str(error.exception))

    async def test_flick_reads_stop_after_three_attempts_and_identify_history_stage(self):
        provider = harness.MyFlicker(Path("/owned"))
        provider.cli = "/installed/flick"
        native = AsyncMock(side_effect=asyncio.TimeoutError())
        with patch.object(harness, "command", native), patch.object(harness.asyncio, "sleep", AsyncMock()):
            with self.assertRaisesRegex(RuntimeError, "load conversation history"):
                await provider.cli_json("session", "messages", "owned")
        self.assertEqual(native.await_count, 3)

    async def test_flick_continuation_targets_native_session_without_project(self):
        with tempfile.TemporaryDirectory() as directory:
            provider = harness.MyFlicker(Path(directory))
            provider.cli = "/installed/flick"
            provider.project, provider.known, provider.available = "123", {"owned"}, True
            native = AsyncMock(side_effect=RuntimeError("unavailable"))
            with patch.object(harness, "command", native), patch.object(harness, "instructions", return_value="ATS"):
                with self.assertRaises(RuntimeError):
                    await provider.send({"text": "hello", "threadId": "owned"})
            args = native.call_args.args[0]
            self.assertIn("--session", args)
            self.assertEqual(args[args.index("--session") + 1], "owned")
            self.assertNotIn("--project", args)
            self.assertEqual(native.await_count, 1)

    async def test_flick_html_empty_list_uses_browser_and_offline_daemon_blocks_send(self):
        provider = harness.MyFlicker(Path("/owned/ats/myflicker"))
        provider.cli_json = AsyncMock(side_effect=[[], {"loggedOut": True}, [],
            {"status": "healthy", "checks": [{"name": "ws_connected", "ok": False}]}])
        with patch.object(harness.sys, "platform", "darwin"), patch.object(harness, "browser_js", AsyncMock()) as browser, contextlib.redirect_stdout(io.StringIO()) as output:
            await provider.connect()
        browser.assert_awaited_once()
        self.assertEqual(provider.mode, "browser")
        self.assertFalse(json.loads(output.getvalue().splitlines()[0])["canSend"])
        provider.cli_json.reset_mock()
        with self.assertRaisesRegex(RuntimeError, "No message was sent"):
            await provider.send({"text": "hello"})
        provider.cli_json.assert_not_awaited()

    async def test_flick_lists_all_matching_projects_without_leaking_other_projects(self):
        provider = harness.MyFlicker(Path("/owned/ats/myflicker"))
        provider.project, provider.projects = "2", {"1", "2"}
        provider.cli_json = AsyncMock(side_effect=[
            [{"id": "a", "projectId": 1}, {"id": "private", "projectId": 3}],
            [{"id": "b", "projectId": 2}, {"id": "a", "projectId": 1}],
        ])
        with contextlib.redirect_stdout(io.StringIO()) as output:
            await provider.list()
        self.assertEqual({row["id"] for row in json.loads(output.getvalue())["threads"]}, {"a", "b"})
        self.assertEqual(provider.known, {"a", "b"})

    async def test_workbuddy_desktop_auth_does_not_log_out_saved_account(self):
        provider = harness.WorkBuddy(Path("/owned"))
        provider.desktop = {"id": "ats-owned"}
        provider.rpc = AsyncMock()
        with self.assertRaisesRegex(RuntimeError, "preserves your existing"):
            await provider.authenticate()
        provider.rpc.assert_not_awaited()

    async def test_workbuddy_failed_write_cleans_pending_rpc(self):
        provider = harness.WorkBuddy(Path("/owned"))
        provider.write = AsyncMock(side_effect=ConnectionError())
        with self.assertRaises(ConnectionError):
            await provider.rpc("session/list", {})
        self.assertEqual(provider.pending, {})

    async def test_workbuddy_dead_event_stream_disables_send_and_never_posts(self):
        provider = harness.WorkBuddy(Path("/owned"))
        provider.desktop = {"events": asyncio.Queue()}
        provider.authenticated = True
        provider.desktop["events"].put_nowait(None)
        with contextlib.redirect_stdout(io.StringIO()) as output:
            await provider.reader()
        events = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertTrue(events[0]["authenticated"])
        self.assertFalse(events[0]["canSend"])
        provider.http = AsyncMock()
        with self.assertRaisesRegex(RuntimeError, "connection closed"):
            await provider.write({"jsonrpc": "2.0", "method": "session/prompt"})
        provider.http.assert_not_awaited()

    def test_workbuddy_broker_tools_are_inline_without_host_tool_search(self):
        provider = harness.WorkBuddy(Path("/owned"))
        with patch.dict("os.environ", {"ATS_PAGE_BRIDGE": "/owned/private-channel"}):
            config = provider.mcp()
        self.assertEqual([entry["name"] for entry in config], ["ats"])
        self.assertEqual(config[0]["_meta"], {"defer_loading": False})
        self.assertIn({"name": "ATS_PAGE_BRIDGE", "value": "/owned/private-channel"}, config[0]["env"])

    async def test_workbuddy_scopes_list_and_rejects_unknown_session_before_load(self):
        provider = harness.WorkBuddy(Path("/owned/ats/workbuddy"))
        provider.http = AsyncMock(return_value={"data": {"sessions": [
            {"id": "owned", "cwd": "/owned/ats/workbuddy", "name": "ATS"},
            {"id": "unrelated", "cwd": "/private/another-project", "name": "Private"},
        ]}})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            await provider.list()
        self.assertEqual([t["id"] for t in json.loads(out.getvalue())["threads"]], ["owned"])
        provider.rpc = AsyncMock()
        with self.assertRaises(ValueError):
            await provider.read("unrelated")
        provider.rpc.assert_not_called()
        self.assertIn("cwd=%2Fowned%2Fats%2Fworkbuddy", provider.http.call_args.args[0])

    async def test_flick_complete_pagination_and_repeated_cursor_failure(self):
        provider = harness.MyFlicker(Path("/owned/ats/myflicker"))
        provider.cli_json = AsyncMock(side_effect=[
            {"messages": [{"id": "1"}], "hasMore": True, "nextPageCursor": "next"},
            {"messages": [{"id": "2"}], "hasMore": False},
        ])
        self.assertEqual([m["id"] async for m in provider.snapshots("owned")], ["1", "2"])
        self.assertIn("--oldest", provider.cli_json.call_args.args)
        self.assertIn("next", provider.cli_json.call_args.args)
        provider.cli_json = AsyncMock(return_value={"messages": [], "hasMore": True, "nextPageCursor": "same"})
        with self.assertRaises(RuntimeError):
            [m async for m in provider.snapshots("owned")]
        self.assertEqual(provider.cli_json.await_count, 2)

    async def test_flick_ambiguous_send_is_not_replayed(self):
        with tempfile.TemporaryDirectory() as directory:
            provider = harness.MyFlicker(Path(directory))
            provider.project = "123"
            provider.available = True
            provider.cli_json = AsyncMock(side_effect=TimeoutError())
            with patch.object(harness, "instructions", return_value="ATS instructions"):
                with self.assertRaises(TimeoutError):
                    await provider.send({"text": "User request", "images": []})
            self.assertEqual(provider.cli_json.await_count, 1)
            self.assertEqual(provider.cli_json.call_args.args[:3], ("session", "send", "User request"))
            self.assertEqual((Path(directory) / "AGENTS.md").read_text(), "ATS instructions")

    async def test_provider_errors_do_not_return_sensitive_stderr(self):
        with self.assertRaises(RuntimeError) as caught:
            await harness.command(["/bin/sh", "-c", "echo private-gateway-password >&2; exit 1"])
        self.assertNotIn("private-gateway-password", str(caught.exception))

    async def test_flick_login_reads_only_its_fresh_official_tab(self):
        provider = harness.MyFlicker(Path("/owned/ats/myflicker"))
        provider.cli = "/installed/flick"
        provider.connect = AsyncMock()
        provider.list = AsyncMock()
        native = AsyncMock(side_effect=["https://sso.corp.kuaishou.com/login?service=myflicker", "1890500001\n", ""])
        browser = AsyncMock(return_value="CLI code: 123456")
        with patch.object(harness, "command", native), patch.object(harness, "browser_js", browser), patch.object(harness.sys, "platform", "darwin"), contextlib.redirect_stdout(io.StringIO()):
            await provider.authenticate()
        self.assertIn("make new tab", native.call_args_list[1].args[0][-1])
        self.assertEqual(browser.call_args.args[1], "1890500001")
        self.assertEqual(native.call_args.args[0][-3:], ["login", "--code", "123456"])
        provider.connect.assert_awaited_once()

    async def test_flick_disconnection_disables_send_without_replaying_or_cancelling(self):
        with tempfile.TemporaryDirectory() as directory:
            provider = harness.MyFlicker(Path(directory))
            provider.project = "123"
            provider.available = True
            provider.cli_json = AsyncMock(side_effect=[
                {"sessionId": "owned", "turnId": "turn"},
                {"session": {"lastRunTurn": {"turnId": "turn", "status": "disconnected"}}},
            ])
            async def empty_snapshots(*args, **kwargs):
                for row in []:
                    yield row
            provider.snapshots = empty_snapshots
            out = io.StringIO()
            with patch.object(harness, "instructions", return_value="ATS instructions"), contextlib.redirect_stdout(out):
                with self.assertRaisesRegex(RuntimeError, "Reconnect and read"):
                    await provider.send({"text": "User request", "images": []})
            self.assertFalse(provider.active)
            calls = [call.args[:2] for call in provider.cli_json.call_args_list]
            self.assertEqual(calls, [("session", "send"), ("session", "meta")])
            events = [json.loads(line) for line in out.getvalue().splitlines()]
            self.assertFalse(events[-1]["canSend"])
            self.assertTrue(events[-1]["authenticated"])
            self.assertFalse(any(event["type"] == "done" for event in events))

    def test_workbuddy_replay_and_live_tools_preserve_native_ids_and_results(self):
        provider = harness.WorkBuddy(Path("/owned"))
        provider.current = provider.history = "session"
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            provider.update({"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": "Hello"}})
            provider.update({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Hi"}})
            provider.history = None
            provider.update({"sessionUpdate": "tool_call", "toolCallId": "tool-1", "title": "ATS query", "rawInput": {"sql": "SELECT 1"}, "status": "in_progress"})
            provider.update({"sessionUpdate": "tool_call_update", "toolCallId": "tool-1", "status": "completed", "rawOutput": {"rows": [[1]]}})
        events = [json.loads(line) for line in out.getvalue().splitlines()]
        self.assertEqual(events[0]["type"], "historyItem")
        self.assertEqual(events[0]["message"]["role"], "user")
        tool = events[-1]["message"]["content"][0]
        self.assertEqual(tool["toolCallId"], "tool-1")
        self.assertEqual(tool["args"], {"sql": "SELECT 1"})
        self.assertEqual(tool["result"], {"output": {"rows": [[1]]}})

    def test_flick_editor_payload_and_turn_status(self):
        entry = harness.flick_message({"id": "m", "role": "user", "content": json.dumps({"schemaVersion": 1, "plainText": "Hello", "editorDocument": {}})})
        self.assertEqual(entry["content"], [{"type": "text", "text": "Hello"}])
        self.assertEqual(harness.flick_turn_status({"session": {"lastRunTurn": {"turnId": "t", "status": "completed"}}}, "t"), "completed")
        self.assertEqual(harness.flick_turn_status({"session": {"lastRunTurn": {"turnId": "other", "status": "completed"}}}, "t"), "")

    def test_flick_reasoning_is_never_flattened_into_visible_answers(self):
        row = {"id": "m", "role": "assistant", "content": "private reasoning", "context": {"content": [{"type": "reasoning", "reasoning": "private reasoning"}]}}
        self.assertIsNone(harness.flick_message(row))
        row["context"]["content"].append({"type": "text", "text": "Visible answer"})
        self.assertEqual(harness.flick_message(row)["content"], [{"type": "text", "text": "Visible answer"}])

    def test_flick_native_typed_tools_update_one_message_in_live_and_history(self):
        tools = {}
        call = {"id": "native-call-row", "role": "assistant", "content": "", "context": {"content": [{"type": "tool_call", "toolId": "tool-1", "name": "execute_command", "arguments": '{"command":"ATS read"}'}]}}
        result = {"id": "native-result-row", "role": "assistant", "content": "flattened output", "context": {"content": [{"type": "tool_result", "toolId": "tool-1", "content": [{"type": "text", "text": "exact native output"}]}]}}
        initial = harness.flick_message(call, tools)
        complete = harness.flick_message(result, tools)
        self.assertEqual(initial["id"], complete["id"])
        part = complete["content"][0]
        self.assertEqual(part["toolName"], "execute_command")
        self.assertEqual(part["args"], {"command": "ATS read"})
        self.assertEqual(part["result"], {"output": "exact native output"})
        # Polling the materialized call again must not revert its completed state.
        self.assertEqual(harness.flick_message(call, tools), complete)

    def test_typed_mcp_keeps_exact_sql_and_display_records(self):
        spec = importlib.util.spec_from_file_location("harness_mcp", SOURCE.with_name("harness_mcp.py"))
        mcp = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mcp)
        result = {"ok": True, "data": {"columns": [{"name": "exact", "type": "NUMERIC"}], "rows": [[Decimal("9007199254740993.123456789")]]}}
        with patch.dict("os.environ", {"ATS_PAGE_BRIDGE": "/owned/private-channel"}), patch.object(mcp, "_ipc", return_value=result) as call:
            output = mcp.execute("execute", {"action": {"operation": "action.sql", "sql": "SELECT 1"}})
        call.assert_called_once()
        self.assertIn("9007199254740993.123456789", output["content"][0]["text"])
        self.assertIn('<display_to_user version="1" type="sql"', output["content"][0]["text"])
        with self.assertRaises(ValueError):
            mcp.execute("execute", {"action": {"operation": "host.shell", "command": "arbitrary"}})


if __name__ == "__main__":
    unittest.main()
