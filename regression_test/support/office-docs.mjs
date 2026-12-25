import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function docsFixture(ctx) {
  const { fixtureDirectory, apiOrigin, databaseUrl } = ctx.parameters;
  const { origin, people } = JSON.parse(readFileSync(join(fixtureDirectory, "bindings.json"), "utf8"));
  const database = new URL(databaseUrl);
  if (
    apiOrigin !== origin ||
    new URL(origin).hostname !== "127.0.0.1" ||
    database.hostname !== "127.0.0.1" ||
    !database.pathname.startsWith("/ats_domain_") ||
    people.owner.id !== "owner"
  )
    throw Error("Docs requires a local, isolated domain fixture.");
  const key = randomUUID();
  const title = "Docs trial " + key;
  const api = async (method, path, body, actor = "owner", expected = 200) => {
    const response = await fetch(origin + "/api/docs" + path, {
      method,
      body: body && JSON.stringify(body),
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(actor ? { Cookie: "ats-session=" + people[actor].session } : {}),
      },
    });
    const raw = await response.text();
    if (response.status !== expected) {
      throw Error(
        method + " " + path + " expected " + expected + ", got " + response.status + " " + raw.slice(0, 180),
      );
    }
    return raw && response.headers.get("content-type")?.includes("json") ? JSON.parse(raw) : {};
  };
  function cleanup(createdKey = key) {
    if (!/^[0-9a-f-]{36}$/.test(createdKey)) throw Error("Invalid Docs operation receipt.");
    // Own only this randomly keyed creation or the browser's unique initial
    // title. Match version 1 so a later rename cannot defeat cleanup.
    const matches =
      "FROM office_documents d WHERE d.owner_id='owner' AND (d.create_key='" +
      createdKey +
      "' OR EXISTS (SELECT FROM office_document_versions v WHERE v.document_id=d.id AND v.revision=1 AND v.title='" +
      title +
      "'))";
    const remaining = execFileSync(
      "psql",
      [databaseUrl, "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", "DELETE " + matches + "; SELECT count(*) " + matches],
      { encoding: "utf8" },
    ).trim();
    if (remaining !== "0") throw Error("The owned Docs fixture was not removed.");
  }
  return { api, origin, key, title, cleanup };
}
