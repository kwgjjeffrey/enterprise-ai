import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Compare two sides of an isolated test chat",
  description:
    "Use the enterprise profile's three non-login contacts and a case-owned group. Verify live quoted replies, sender switching, phone layout, restricted membership and isolation from the directory and ordinary chats. Remove both groups by receipt.",
};
export const META = {
  "id": "ats.office.messages.comparison",
  "module": "office/messages",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "statusReason": "Reviewed Run 20261226T041923Z-f3ff5d07 Round 4. 15 checks covered contact isolation, both participant views, narrow layout, quoted replies and removal by receipt.",
  "effects": "isolated-write",
  "locks": [
    "write:office-unread"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/messages",
    "server/src/messages",
    "server/fixtures/message-mocks.sql",
    "server/migrations/0044_message_test_contacts.sql"
  ]
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, sql, marker, api, get, raw } = officeFixture(ctx);
  const root = "/api/messages";
  const button = (name, scope = p) => scope.getByRole("button", { name, exact: true });
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const view = (contact) => ({ "X-Message-Test-Contact": contact });
  const main = p.locator(".im-conversation:not([data-test-view])");
  const peer = p.locator(".im-conversation[data-test-view]");
  const send = async (panel, body) => {
    const editor = panel.getByRole("textbox").last();
    await editor.fill(body);
    await editor.press("Enter");
  };
  const errors = [],
    ids = [randomUUID(), randomUUID()];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url() === origin + root && r.method() === "POST") ids.push(r.postDataJSON().clientId);
  });
  p.setDefaultTimeout(10000);
  try {
    const tests = (await get(root)).testContacts;
    const mockIds = tests.map((t) => t.id);
    await check("Comparison contacts are available", mockIds.sort(), ["mock.kai", "mock.lina", "mock.mia"]);
    await check(
      "Test contacts have no auth sessions",
      sql("SELECT count(*) FROM auth_sessions s JOIN message_test_contacts t ON t.id=s.user_id"),
      "0",
    );
    await check(
      "Directory and employee pickers exclude test identities",
      [
        (await get("/api/people")).people.some((person) => mockIds.includes(person.id)),
        (await get("/api/evaluators")).some((person) => mockIds.includes(person.id)),
      ],
      [false, false],
    );
    const real = {
      kind: "group",
      clientId: ids[0],
      name: marker + " control",
      memberIds: [key("collaborator")],
    };
    const group = await api("POST", root, real);
    const realPath = root + "/" + group.id;
    await check(
      "A real room rejects a test perspective",
      (await raw("GET", realPath, undefined, "owner", view("mock.lina"))).status,
      403,
    );
    await check(
      "A member cannot adopt a human perspective",
      (await raw("GET", realPath, undefined, "owner", view(key("collaborator")))).status,
      403,
    );
    await check(
      "Mixed creation refused",
      (await raw("POST", root, { ...real, clientId: ids[1], memberIds: [...real.memberIds, "mock.kai"] }))
        .status,
      400,
    );
    await check(
      "A real group cannot become a test group",
      (await raw("PUT", realPath, { name: real.name, memberIds: ["mock.kai"], expectedRevision: 1 })).status,
      400,
    );
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(origin + "/messages");
    await button("New group").click();
    for (const name of ["Kai Lin", "Lina Chen", "Mia Zhou"]) {
      await p.getByRole("checkbox", { name: new RegExp(name) }).check();
    }
    await p.getByRole("textbox", { name: "Group name" }).fill("Mock group");
    // The previous read conversation may still be mounted while navigation
    // starts. Only inspect the room in this operation's own receipt.
    const receipt = p.waitForResponse((r) => r.request().method() === "POST" && r.url() === origin + "/api/messages");
    await button("Create group").click();
    const createdRoom = await (await receipt).json();
    await p.waitForURL(origin + "/messages/" + createdRoom.id);
    await button("Chat options").click();
    await p.getByRole("menuitem", { name: "View as test contact" }).click();
    await peer.waitFor();
    const groupPath = root + "/" + new URL(p.url()).pathname.split("/").at(-1);
    const first = marker + " · Ready for review?";
    await send(main, first);
    const original = peer.getByText(first, { exact: true });
    await original.waitFor();
    await original.hover();
    await button("Reply", peer).last().click();
    await send(peer, "I can review.");
    await main.getByText("I can review.", { exact: true }).waitFor();
    await button("Switch", peer).click();
    await p.getByRole("menuitem", { name: /Mia Zhou/ }).click();
    await p.getByRole("region", { name: /View as Mia Zhou/ }).waitFor();
    await send(peer, "I will check the figures.");
    await main.getByText("I will check the figures.", { exact: true }).waitFor();
    const history = await get(groupPath);
    await check(
      "Separate senders and quoted origin are persisted",
      [
        history.items[0].senderId,
        history.items[1].senderId.startsWith("mock."),
        history.items[1].senderId !== history.items[2].senderId,
        history.items[1].reply.id === history.items[0].id,
        history.items[2].senderId,
      ],
      [key("owner"), true, true, true, "mock.mia"],
    );
    await ctx.screenshot("Compare the owner and two test participants");
    await check(
      "An unrelated account cannot read a private test chat",
      (await raw("GET", groupPath, undefined, "collaborator", view("mock.lina"))).status,
      404,
    );
    await check(
      "Test participants cannot post as agents",
      (
        await raw(
          "POST",
          groupPath + "/send",
          { clientId: randomUUID(), identity: "agent", body: "restricted" },
          "owner",
          view("mock.mia"),
        )
      ).status,
      403,
    );
    await check(
      "A test group cannot become a real group",
      (await raw("PUT", groupPath, { name: "Mock group", memberIds: real.memberIds, expectedRevision: 1 }))
        .status,
      400,
    );
    await check(
      "Changing a test perspective has no side effects in the real group",
      (await get(realPath)).items,
      [],
    );
    await p.setViewportSize({ width: 390, height: 844 });
    await check(
      "The phone comparison fits",
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await ctx.screenshot("Switch perspectives on a narrow screen");
    await button("Close comparison").click();
    await main.getByRole("textbox", { name: "Message", exact: true }).waitFor();
    await check("No browser exceptions", errors, []);
  } finally {
    if (key("owner") !== "owner" || ids.some((id) => !/^[0-9a-f-]{36}$/.test(id)))
      throw Error("Invalid creation receipt.");
    const where = " FROM message_rooms WHERE owner_id='owner' AND create_key IN ('" + ids.join("','") + "')";
    await check("All case-owned rooms removed", sql("DELETE" + where + "; SELECT count(*)" + where), "0");
  }
}
