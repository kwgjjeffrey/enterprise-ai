import { strict as assert } from "node:assert";
import { test } from "node:test";
import { accept, defaults, provide, queryFor, readParams } from "../src/lib/pages/contract";
import { pageMetadata } from "../src/lib/pages/schema";
import { talentPage } from "../src/features/talent/schema";
import { jobPage } from "../src/features/job/schema";
import { createPageBridge, type PageRequest } from "../src/features/chat/page-bridge";

const talent = talentPage.views.list;
test("manual and Agent patches share schema validation, clearing and pagination", () => {
  const initial = readParams(talent, new URLSearchParams("location=London%2C+UK&page=3"));
  const filtered = accept(talent, initial, { availability: "open", minExperience: 7 });
  assert.equal(filtered.page, 1);
  assert.equal(filtered.minExperience, 7); // Valid values are not restricted to UI presets.
  assert.equal(filtered.location, "London, UK");
  assert.deepEqual(readParams(talent, queryFor(talent, filtered)), filtered);
  assert.equal(accept(talent, filtered, { availability: null }).availability, null);
  assert.equal(accept(talent, filtered, { page: 2 }).page, 2);
  assert.equal(accept(talent, filtered, { availability: "open", page: 4 }).page, 4);
  for (const patch of [{ status: "open" }, { availability: "invented" }, { page: 1.5 }, { minExperience: "7" }, { q: "x".repeat(121) }])
    assert.throws(() => accept(talent, filtered, patch));
  assert.equal(filtered.availability, "open"); // Failed patches cannot partially mutate state.
});

test("invalid links use schema defaults; zero and arbitrary allowed numeric filters survive", () => {
  const bad = readParams(talent, new URLSearchParams("availability=wrong&page=999999&minExperience=not-a-number"));
  assert.deepEqual(bad, defaults(talent));
  const zero = accept(talent, bad, { minExperience: 0 });
  assert.equal(queryFor(talent, zero).get("minExperience"), "0");
  assert.equal(queryFor(talent, defaults(talent)).toString(), "");
  assert.throws(() => accept(jobPage.views.list, defaults(jobPage.views.list), { status: "archived" }));
});

test("schema change changes runtime acceptance and derived semantics together", () => {
  const changed = structuredClone(jobPage);
  (changed.views.list.params.properties.q as { maxLength: number }).maxLength = 3;
  assert.throws(() => accept(changed.views.list, defaults(changed.views.list), { q: "four" }));
  const metadata = pageMetadata(changed);
  assert.equal((metadata.views[0].params.properties as Record<string, { maxLength?: number }>).q.maxLength, 3);
  assert.equal(JSON.stringify(metadata).includes('"ui"'), false);
  assert.deepEqual(metadata.invocation, jobPage.invocation);
});

test("provide returns actual rows in order, strips undeclared fields and rejects broken output", () => {
  const loaded = { total: 1, page: 1, visibleCount: 1, serverSecret: "do-not-expose", items: [
    { id: "candidate-1", name: "Amara", experienceYears: 10, tags: ["Design lead"], recentWork: [], education: [], phoneE164: "+1-hidden" },
  ] };
  const state = provide(talent, loaded);
  assert.equal(JSON.stringify(state).includes("serverSecret"), false);
  assert.equal(JSON.stringify(state).includes("phoneE164"), false);
  assert.equal((state as typeof loaded).items[0].name, "Amara");
  assert.throws(() => provide(talent, { ...loaded, total: "wrong" }));
  assert.throws(() => provide(talent, { total: 1, page: 1, visibleCount: 1 }));
});

test("page identity, view and target are checked independently", async () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { origin: "https://app.example" }, setTimeout, clearTimeout } });
  const opened: string[] = [];
  const bridge = createPageBridge((route) => opened.push(route));
  const request: PageRequest = { asset_path: "recruitment/talent", view: "list", method: "get_state", params: {}, target: { origin: "https://app.example", route: "/talent", handler: "talent" } };
  let runs = 0;
  bridge.register("talent", () => { runs++; return { ok: true, asset_path: "recruitment/talent", view: "list", params: {}, state: { total: 3 } }; });
  for (const invalid of [{ ...request, asset_path: "recruitment/jobs" }, { ...request, view: "missing" }, { ...request, target: { ...request.target, origin: "https://foreign.example" } }])
    assert.equal((await bridge.invoke(invalid)).ok, false);
  assert.equal(runs, 0);
  assert.equal((await bridge.invoke(request)).ok, true);
  const navigate = bridge.invoke({ ...request, asset_path: "recruitment/jobs", target: { ...request.target, route: "/jobs", handler: "job" } });
  assert.deepEqual(opened, ["/jobs"]);
  bridge.register("job", () => ({ ok: true, asset_path: "recruitment/jobs", view: "list", params: {}, state: { total: 2 } }));
  assert.equal((await navigate).ok, true);
});
