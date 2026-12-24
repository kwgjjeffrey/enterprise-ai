import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";
export const USECASE = {
  name: "Recover the launcher and badge through a slow read and offline gap",
  description:
    "Fail the first application discovery response, recover via the switcher, hold a real unread response while another account posts and verify a single trailing read. Disconnect Chrome, write to the same isolated group, reconnect and check catch-up without navigating.",
};
export const META = {
  id: "ats.office.workspace.recovery",
  module: "office/workspace",
  surface: "gui",
  priority: "critical",
  origin: "requirement",
  status: "active",
  statusReason: "Reviewed six assertions in Run 20261224T152055Z-749dd503. The request gate is applied after a real read. Concurrent posts do not abort the first request. Browser offline/online transitions reconnect to the authenticated socket and restore the expected badge. Scoped cleanup runs in finally.",
  effects: "isolated-write",
  locks: ["write:office-unread", "write:client-network"],
  cost: "normal",
  requires: [],
  affectedPaths: [
    "frontend/src/features/workspace",
    "frontend/src/lib/office-events.ts",
    "frontend/src/lib/office-resource.ts",
    "server/src/realtime.rs",
    "server/src/workspace.rs",
  ],
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page;
  const { key, api, get, cleanRooms, marker } = officeFixture(ctx);
  const switcher = p.getByRole("button", { name: /Switch apps, current app/ });
  const requests = [];
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const unread = "/api/messages/unread";
  const badge = async (count) =>
    p.locator('.app-unread-dot[aria-label="' + count + ' unread messages"]:visible').waitFor();
  const nextSocket = () =>
    p.waitForEvent("websocket", { predicate: (s) => new URL(s.url()).pathname === "/api/events" });
  try {
    await p.setViewportSize({ width: 1360, height: 870 });
    const baseline = (await get(unread)).count;
    const { id } = await api("POST", "/api/messages", {
      kind: "group",
      name: marker + " recovery",
      memberIds: [key("collaborator")],
      clientId: randomUUID(),
    });
    const post = () =>
      api(
        "POST",
        "/api/messages/" + id + "/send",
        { clientId: randomUUID(), body: marker, identity: "self" },
        "collaborator",
      );
    await p.route(
      "**/api/workspace/apps",
      (route) => route.fulfill({ status: 503, json: { message: "Temporary failure" } }),
      { times: 1 },
    );
    await p.route("**" + unread, async (route) => {
      requests.push(route.request());
      const first = requests.length === 1;
      const response = await route.fetch();
      if (first) await hold;
      await route.fulfill({ response });
    });
    await p.reload();
    await switcher.click();
    const retry = p.getByRole("menuitem", { name: "Retry loading apps" });
    await retry.waitFor();
    await ctx.assert("No unread request without a confirmed Messages grant", requests.length, 0);
    const connected = nextSocket();
    await retry.click();
    const socket = await connected;
    await p.getByRole("menuitem", { name: /Messages/ }).waitFor();
    await ctx.assert(
      "Launcher recovers without a page reload",
      await p.locator("[role=menuitem][data-application]").count(),
      6,
    );
    await p.keyboard.press("Escape");
    const received = socket.waitForEvent("framereceived", {
      predicate: (event) => String(event.payload).includes(id),
    });
    await Promise.all([post(), post(), post()]);
    await received;
    // The re-read debounce is 200 ms. This is an injected slow response,
    // not a performance threshold for the application.
    await p.waitForTimeout(500);
    await ctx.assert("Incoming messages do not interrupt or overlap the slow read", requests.length, 1);
    release();
    await badge(baseline + 3);
    await ctx.assert("Burst coalesced into a single catch-up", requests.length, 2);
    await ctx.assert("Initial request completed normally", requests[0].failure(), null);
    const closed = socket.waitForEvent("close");
    await p.context().setOffline(true);
    await closed;
    await post();
    await badge(baseline + 3);
    const restored = nextSocket();
    await p.context().setOffline(false);
    await restored;
    await badge(baseline + 4);
    await ctx.assert("A missed message is reconciled after reconnect", (await get(unread)).count, baseline + 4);
    await ctx.screenshot("Recovered app switcher and unread indicator");
  } finally {
    release();
    await p.context().setOffline(false);
    cleanRooms();
  }
}
