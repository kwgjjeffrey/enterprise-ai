// Shared account sessions come from the isolated environment. Business records
// always belong to one case. No cookies or bearer tokens enter test receipts.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export function officeFixture(ctx) {
  const { apiOrigin: origin, databaseUrl, fixtureDirectory } = ctx.parameters;
  const data = JSON.parse(readFileSync(join(fixtureDirectory, "bindings.json"), "utf8"));
  const db = new URL(databaseUrl);
  if (
    data.origin !== origin ||
    new URL(origin).hostname !== "127.0.0.1" ||
    db.hostname !== "127.0.0.1" ||
    !db.pathname.startsWith("/ats_domain_")
  )
    throw Error("Use the isolated office environment.");
  const marker = randomUUID().replaceAll("-", "").slice(0, 16);
  const key = (role) => data.people[role].id;
  const sql = (statement) =>
    execFileSync("psql", [databaseUrl, "-XAtq", "-v", "ON_ERROR_STOP=1"], {
      input: statement,
      encoding: "utf8",
    }).trim();
  const raw = (method, path, body, role = "owner", add = {}) =>
    fetch(origin + path, {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(role ? { Cookie: "ats-session=" + data.people[role].session } : {}),
        ...add,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  const api = async (method, path, body, role = "owner", expected = 200) => {
    const response = await raw(method, path, body, role);
    if (response.status !== expected)
      throw Error(
        method +
          " " +
          path +
          " by " +
          role +
          " expected " +
          expected +
          ", got " +
          response.status +
          " " +
          (await response.text()).slice(0, 175),
      );
    return response.headers.get("content-type")?.includes("application/json") ? response.json() : response.text();
  };
  const get = (path, role, expected) => api("GET", path, undefined, role, expected);
  const addPerson = (title = "Test") => {
    const id = "office_" + marker + "_" + randomUUID().slice(0, 6);
    if (!/^[A-Za-z ]+$/.test(title)) throw Error("Invalid fixture label.");
    sql(
      "INSERT INTO auth_users(id,issuer,subject,email,display_name) VALUES('" +
        id +
        "','https://fixture.example.test','" +
        id +
        "','" +
        id +
        "@regression.example.test','" +
        title +
        " " +
        marker +
        "')",
    );
    return id;
  };
  const cleanPeople = () => {
    sql(
      "BEGIN;DELETE FROM org_people WHERE starts_with(user_id,'office_" +
        marker +
        "_'); DELETE FROM auth_users WHERE issuer='https://fixture.example.test' AND starts_with(id,'office_" +
        marker +
        "_'); COMMIT;",
    );
  };
  const cleanRooms = () => {
    sql(
      "DELETE FROM message_rooms WHERE (owner_id='" +
        key("owner") +
        "' AND starts_with(name,'" +
        marker +
        "')) OR (kind='direct' AND EXISTS(SELECT 1 FROM message_members m WHERE m.room_id=message_rooms.id AND starts_with(m.user_id,'office_" +
        marker +
        "_')))",
    );
  };
  return { key, marker, origin, sql, raw, api, get, addPerson, cleanPeople, cleanRooms };
}

// Exercise the real page controller. Replace only the assistant's native wire
// for deterministic invalid-session, provenance and draft-protection cases.
export async function officeBridge(p, origin, onSend) {
  let channel;
  const pending = new Map();
  const thread = randomUUID();
  await p.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/api\/chat(?:\?|$)/, (ws) => {
    channel = ws;
    ws.onClose(() => {
      if (channel === ws) channel = undefined;
    });
    ws.onMessage((raw) => {
      const event = JSON.parse(raw);
      if (event.type === "page.result") {
        pending.get(event.requestId)?.(event.result);
        pending.delete(event.requestId);
      }
      if (event.type === "list")
        ws.send(JSON.stringify({ type: "threads", threads: [{ id: thread, title: "Synthetic office session" }] }));
      if (event.type === "send") {
        ws.send(JSON.stringify({ type: "thread", id: thread }));
        onSend?.(event);
      }
      if (event.type === "read") ws.send(JSON.stringify({ type: "historyDone", threadId: thread }));
    });
    ws.send(JSON.stringify({ type: "ready", authenticated: true, pageBridge: true }));
  });
  async function invoke(asset, route, params = null, expected = true) {
    if (!channel) {
      await p.getByRole("button", { name: "Ask assistant", exact: true }).click();
      for (let i = 0; i < 120 && !channel; i++) await p.waitForTimeout(50);
    }
    if (!channel) throw Error("Assistant page channel did not connect.");
    const requestId = randomUUID();
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(Error("Page invocation timed out."));
      }, 15000);
      pending.set(requestId, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      channel.send(
        JSON.stringify({
          type: "page.invoke",
          requestId,
          request: {
            asset_path: asset,
            view: "main",
            method: params ? "apply_params" : "get_state",
            params: params ?? {},
            invocation: { session: { agent: "workbuddy", threadId: "replay-cannot-assign-origin" } },
            target: { origin, route, handler: asset },
          },
        }),
      );
    });
    if (result.ok !== expected)
      throw Error("Unexpected page response for " + asset + " " + JSON.stringify(result.error ?? result.phase));
    return result;
  }
  return { invoke, thread, finish: () => channel.send(JSON.stringify({ type: "done", status: "completed" })) };
}

export function departments({ get, api, marker }) {
  const root = "/api/config/departments";
  const ids = [];
  const read = () => get(root);
  const edit = async (name, parentId = null, id = null, expected = 200) => {
    const { revision } = await read();
    const result = await api(
      "PUT",
      root,
      { name: name + " " + marker, id, parentId, expectedRevision: revision },
      "owner",
      expected,
    );
    if (!id && result.id) ids.push(result.id);
    return result.id;
  };
  const remove = async (id, expected = 200) =>
    api("DELETE", root + "/" + id, { expectedRevision: (await read()).revision }, "owner", expected);
  const clean = async () => {
    for (;;) {
      const { nodes } = await read();
      const leaf = nodes.find(
        (n) => ids.includes(n.id) && n.name.endsWith(marker) && !nodes.some((c) => c.parentId === n.id),
      );
      if (!leaf) break;
      await remove(leaf.id);
    }
  };
  return { read, edit, remove, clean };
}
