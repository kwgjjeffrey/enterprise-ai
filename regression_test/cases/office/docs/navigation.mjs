import { docsFixture } from "../../../support/office-docs.mjs";
import { officeFixture } from "../../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Open protected Docs without a request waterfall",
  description:
    "Use a private document to check the authenticated HTML, direct navigation and a delayed access decision. Verify request counts and body visibility. Check that anonymous and unrelated accounts do not receive the snapshot. Remove the owned document.",
};
export const META = {
  "id": "ats.office.docs.navigation",
  "module": "office/docs",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:docs-client"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/docs",
    "frontend/src/Workspace.tsx",
    "frontend/src/lib/docs-navigation.ts",
    "frontend/scripts/screen-chunks.mjs",
    "server/src/workspace/bootstrap.rs"
  ],
  "statusReason": "Reviewed Run 20261226T044250Z-37991ab8 Round 2. All seven assertions passed. Verified authenticated snapshots, escaped titles, withheld access, one full body, history navigation, unrelated and anonymous isolation and deletion."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const page = ctx.page;
  const { origin, key, title, api, cleanup } = docsFixture(ctx);
  const { raw } = officeFixture(ctx);
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const entry = (html) => {
    const hit = html.match(/<script id="docs-entry" type="application\/json">([^<]*)<\/script>/);
    return hit && JSON.parse(hit[1]);
  };
  const titleText = title + " </ScRiPt><script>hidden</script>";
  const text = "Private body " + key;
  const access = "**/api/semantics/page-access?*";
  let release;
  const pause = new Promise((resolve) => {
    release = resolve;
  });
  try {
    const { id } = await api("POST", "", { operationId: key, title: titleText, text });
    const uri = "/docs/" + id;
    const body = origin + "/api" + uri + "?since=0";
    const html = async (account) => {
      const response = await raw("GET", uri, undefined, account, { "Sec-Fetch-Dest": "document" });
      return response.text();
    };
    const requests = [];
    page.on("request", (r) => requests.push(r.url()));
    const nav = await page.goto(origin + "/docs");
    const source = await nav.text();
    const list = entry(source);
    const row = page.getByRole("link", { name: new RegExp(key) });
    await row.waitFor();
    await check(
      "Only private navigation data supplies the initial library",
      [
        nav.headers()["cache-control"],
        list?.session.pageAccess?.uri,
        list?.data?.items.some((item) => item.id === id && item.title === titleText),
        source.includes(titleText),
        requests.filter((url) => url.startsWith(origin + "/api/auth/session")).length,
        requests.filter((url) => url === body).length,
      ],
      ["private, no-store", "/docs", true, false, 0, 0],
    );
    const decision = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === "/api/semantics/page-access" && url.searchParams.get("uri") === uri;
    });
    await page.route(access, async (route) => {
      if (new URL(route.request().url()).searchParams.get("uri") === uri) {
        await pause;
      }
      await route.continue();
    });
    const received = page.waitForResponse(body);
    await row.click();
    const [snapshot] = await Promise.all([received, decision]);
    await page.waitForURL(origin + uri);
    const editor = page.getByLabel("Document content");
    await check(
      "The body read overlaps access but cannot render ahead of it",
      [snapshot.ok(), await editor.count(), await page.getByText(text, { exact: true }).count()],
      [true, 0, 0],
    );
    release();
    await editor.getByText(text).waitFor();
    await check(
      "The committed click owns a single full snapshot",
      requests.filter((url) => url === body).length,
      1,
    );
    await page.unroute(access);
    await page.goBack();
    await row.waitFor();
    await check(
      "Returning to the library gets a fresh read",
      requests.some((url) => url.startsWith(origin + "/api/workspace/files?")),
      true,
    );
    requests.length = 0;
    const direct = await page.goto(origin + uri);
    const doc = entry(await direct.text());
    await editor.getByText(text).waitFor();
    await check(
      "A direct link needs no serial auth or full document fetch",
      [
        direct.headers()["cache-control"],
        doc?.session.pageAccess?.uri,
        doc?.data?.id,
        Boolean(doc?.data?.snapshot),
        requests.some((u) => u === body || u.startsWith(origin + "/api/auth/session")),
      ],
      ["private, no-store", uri, id, true, false],
    );
    for (const role of [null, "unrelated"]) {
      const content = await html(role);
      await check(
        (role || "anonymous") + " cannot get the document in HTML",
        [Boolean(entry(content)?.data), content.includes(key), content.includes(doc.data.snapshot)],
        [false, false, false],
      );
    }
    await ctx.screenshot("Authenticated editor from the direct URL");
  } finally {
    release();
    await page.unroute(access);
    cleanup();
  }
}
