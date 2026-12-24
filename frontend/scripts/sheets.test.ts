import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initSync } from "@ironcalc/wasm-xlsx";
import { Calculator, readXlsx, shifted } from "../src/features/sheets/engine";
import {
  address,
  area,
  changedFields,
  linkedSelection,
  point,
  rangeName,
  workbookLink,
  type Cell,
  type Style,
} from "../src/features/sheets/model";
import { matrix, parseDelimited, serializeDelimited, safeCsvValue } from "../src/features/sheets/delimited";
import { templateData } from "../src/features/sheets/templates";
import { sheetsPage, workbookPage } from "../src/features/sheets/schema";
import { accept, defaults, observe } from "../src/lib/pages/contract";
import { describeAgentPage } from "../src/features/chat/page-bridge";

initSync({
  module: readFileSync(new URL("../node_modules/@ironcalc/wasm-xlsx/wasm_bg.wasm", import.meta.url)),
});
const tabs = [
  { id: "tab-a", name: "Costs" },
  { id: "tab-b", name: "Summary" },
];
function cell(address: string, input: string, tab = 0, style: Style = {}): Cell {
  return { tabId: tabs[tab].id, address, input, style };
}

test("sparse A1 bounds and range projection", () => {
  for (let col = 1; col <= 1024; col++) assert.deepEqual(point(address(100_000, col)), { row: 100_000, col });
  assert.equal(rangeName(area("d8:c2")), "C2:D8");
  assert.equal(area("B3").size, 1);
  for (const value of ["A0", "AMK1", "B100001", "D4:", "A1:A10001", "A1:B2:C3"])
    assert.throws(() => area(value));
});

test("sharing a selection uses stable tab IDs and cannot carry drafts or assistant sessions", () => {
  const url = new URL(
    workbookLink("https://example.test/sheets/book?input=private#thread", "book", "tab-b", area("d8:c2")),
  );
  assert.equal(url.href, "https://example.test/sheets/book?tabId=tab-b&range=C2%3AD8");
  assert.deepEqual(linkedSelection(url.search + "&action=clear&input=unsafe", tabs), {
    tabId: "tab-b",
    range: "C2:D8",
  });
  assert.deepEqual(linkedSelection("?range=B6", tabs), { tabId: "tab-a", range: "B6" });
  assert.equal(linkedSelection("?input=unsafe&action=save", tabs), undefined);
  assert.throws(() => linkedSelection("?tabId=removed&range=A1", tabs));
  assert.throws(() => linkedSelection("?range=A1:AMJ100000", tabs));
});

test("formatting sends sparse fields and clearing explicitly replaces the requested field", () => {
  const before = cell("A1", "=B3", 0, { bold: true });
  assert.deepEqual(changedFields(before, cell("A1", "=B3", 0, { italic: true })), {
    address: "A1",
    style: { italic: true },
  });
  assert.deepEqual(changedFields(before, cell("A1", "", 0, { bold: true })), { address: "A1", input: "" });
  assert.deepEqual(changedFields(before, cell("A1", "")), { address: "A1", input: "", style: {} });
});

test("clipboard quoting, UTF-8, literal CSV formulas, trailing blanks and limits", () => {
  const cells = [
    ["name", "qty", "value", ""],
    ['A "quoted"\nitem', "2", "=B2*2", "中文"],
  ];
  for (const delimiter of [",", "\t"] as const) {
    const data = serializeDelimited(cells, delimiter);
    assert.deepEqual(parseDelimited("\uFEFF" + data + "\r\n", delimiter), cells);
  }
  assert.throws(() => parseDelimited('"unfinished', ","));
  assert.throws(() => parseDelimited("a,b,c", ",", 2));
  const start = { row: 2, col: 1 };
  assert.deepEqual(matrix([["=5+2", "0004"]], start, true), [
    { address: "A2", input: "'=5+2" },
    { address: "B2", input: "'0004" },
  ]);
  assert.equal(safeCsvValue("  =2+4", false), "'  =2+4");
  assert.equal(safeCsvValue("-27", true), "-27");
});

test("WASM recalculates cross-sheet dependencies, conditions and errors after a delta and clear", () => {
  const engine = new Calculator();
  const result = engine.update(
    tabs,
    [
      cell("A1", "7"),
      cell("A2", "3"),
      cell("B1", "=SUM(Costs!A1:A2)", 1),
      cell("B2", '=IF(B1>5,"pass","fail")', 1),
      cell("B3", "=1/0", 1),
      cell("B4", "=B4", 1),
    ],
    true,
  );
  assert.deepEqual(
    result.filter((c) => c.tabId === "tab-b").map((c) => c.display),
    ["10", "pass", "#DIV/0!", "#CIRC!"],
  );
  const next = engine.update(tabs, [cell("A1", "1")], false);
  assert.deepEqual(
    next
      .filter((c) => c.tabId === "tab-b")
      .slice(0, 2)
      .map((c) => c.display),
    ["4", "fail"],
  );
  const cleared = engine.update(tabs, [cell("A2", "")], false);
  assert.equal(cleared.find((c) => c.address === "B1")?.display, "1");
  assert.equal(cleared.find((c) => c.address === "A2")?.type, "blank");
});

test("changing one input only posts back its changed dependent results", () => {
  const engine = new Calculator();
  const cells = Array.from({ length: 500 }, (_, i) => [
    cell("A" + (i + 1), "3"),
    cell("B" + (i + 1), "=A" + (i + 1) + "*2"),
  ]).flat();
  assert.equal(engine.update(tabs, cells, true).length, 1000);
  const delta = engine.update(tabs, [cell("A499", "4")], false);
  assert.deepEqual(
    delta.map((item) => [item.address, item.display]),
    [
      ["A499", "4"],
      ["B499", "8"],
    ],
  );
  const rewritten = engine.update(tabs, [cell("B3", "=2*A3")], false);
  assert.deepEqual(
    rewritten.map((item) => [item.address, item.display]),
    [["B3", "6"]],
  );
});

test("dynamic arrays clear obsolete spill cells", () => {
  const engine = new Calculator();
  const initial = engine.update(tabs, [cell("A1", "=SEQUENCE(3,2)")], true);
  assert.equal(initial.find((c) => c.address === "B3")?.display, "6");
  const shorter = engine.update(tabs, [cell("A1", "=SEQUENCE(2)")], false);
  assert.equal(shorter.find((c) => c.address === "B3")?.type, "blank");
  assert.equal(shorter.find((c) => c.address === "A2")?.display, "2");
});

test("relative fill preserves strings, sheet labels and locked references", () => {
  assert.equal(shifted("=A1+$D$2+A$1+$A1", 2, 1), "=B3+$D$2+B$1+$A3");
  assert.equal(shifted('="A1"&B10', 1, 2), '="A1"&D11');
  assert.equal(shifted("=SUM(A1:C3)+'Q1'!B2+数据!D1", 1, 2), "=SUM(C2:E4)+'Q1'!D3+数据!F2");
  assert.equal(shifted("=A:A+$B:$D+1:3", 2, 1), "=B:B+$B:$D+3:5");
  assert.equal(shifted("=A1", -1, 0), "=#REF!");
  assert.equal(shifted("Alice", 1, 0), "Alice");
});

test("XLSX preserves formulas, data, worksheet names, colors, and numeric formatting", () => {
  const engine = new Calculator();
  engine.update(
    tabs,
    [
      cell("A1", "123"),
      cell("A2", "3"),
      cell("B1", "=SUM(Costs!A1:A2)", 1, {
        bold: true,
        align: "right",
        color: "#FFFFFF",
        fill: "#132433",
        format: "currency",
      }),
      cell("E4", "'00458", 1),
    ],
    true,
  );
  const data = readXlsx(engine.export());
  assert.deepEqual(
    data.map((t) => t.name),
    ["Costs", "Summary"],
  );
  assert.equal(data[1].cells.find((c) => c.address === "E4")?.input, "'00458");
  const value = data[1].cells.find((c) => c.address === "B1")!;
  assert.equal(value.input, "=SUM(Costs!A1:A2)");
  assert.equal(value.style?.bold, true);
  assert.equal(value.style?.align, "right");
  assert.equal(value.style?.fill, "#132433");
  assert.equal(value.style?.format, "currency");
});

test("template totals come from real formulas", () => {
  for (const [template, total, expected] of [
    ["budget", "C6", "$7,790.00"],
    ["tracker", "D6", "40.00%"],
    ["pipeline", "G5", "7"],
  ] as const) {
    const source = templateData(template)![0];
    const outputs = new Calculator().update(
      tabs,
      source.cells.map((c) => cell(c.address, c.input!, 0, c.style)),
      true,
    );
    assert.equal(outputs.find((c) => c.address === total)?.display, expected);
    assert.equal(
      outputs.some((c) => c.type === "error"),
      false,
    );
  }
});

test("Agent sees the same selected workbook, inputs and projected displays", () => {
  const id = "7c2c49b8-1fb8-4e74-a525-8bffef3a6b65";
  const route = describeAgentPage("/sheets/" + id);
  assert.equal(route.asset_path, "recruitment/sheets/workbook");
  assert.equal(describeAgentPage("/sheets").asset_path, sheetsPage.asset_path);
  const view = workbookPage.views.main;
  const values = accept(view, defaults(view), { id, tabId: "tab-a", range: "A1", input: "=1+2" });
  assert.throws(() => accept(view, values, { actingUser: "other" }));
  const observed = observe(workbookPage, "main", {
    values,
    pending: false,
    error: "",
    options: { tabs: [], people: [] },
    workbook: {
      id,
      title: "Team",
      ownerId: "a",
      ownerName: "A",
      role: "owner",
      updatedBy: "a",
      updatedAt: 1,
      revision: 3,
      cellCount: 1,
      archived: false,
    },
    sheets: tabs,
    members: [],
    participants: [{ userId: "editor", name: "Lee", tabId: "tab-b", range: "A2:B4", clientId: "hidden" }],
    cells: [
      {
        address: "A1",
        input: "=1+2",
        display: "3",
        type: "number",
        style: {},
        spill: false,
        extra: "private",
      },
    ],
    truncated: false,
    sync: "Saved",
    calculationError: "",
  });
  assert.deepEqual((observed.state as any).participants, [
    { userId: "editor", name: "Lee", tabId: "tab-b", range: "A2:B4" },
  ]);
  assert.deepEqual((observed.state as any).cells[0], {
    address: "A1",
    input: "=1+2",
    display: "3",
    type: "number",
    style: {},
    spill: false,
  });
});

test("cold startup and queue wait do not spend a formula's execution budget", async (t) => {
  const { Calculation } = await import("../src/features/sheets/calculation");
  const agents: WorkerStub[] = [];
  class WorkerStub {
    onmessage?: (event: { data: object }) => void;
    sent: number[] = [];
    stopped = false;
    constructor() {
      agents.push(this);
    }
    postMessage({ id }: { id: number }) {
      this.sent.push(id);
    }
    emit(data: object) {
      this.onmessage?.({ data });
    }
    terminate() {
      this.stopped = true;
    }
  }
  const originals = ["Worker", "window"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(globalThis, { Worker: WorkerStub, window: globalThis });
  const engine = new Calculation();
  const job = { type: "update" as const, tabs, cells: [], full: true };
  engine.warm();
  const first = engine.run(job);
  const second = engine.run(job);
  t.mock.timers.tick(40_000);
  assert.equal(engine.loading, true);
  assert.deepEqual(agents[0].sent, []);
  agents[0].emit({ startup: "ready" });
  assert.deepEqual(agents[0].sent, [1]);
  t.mock.timers.tick(11_000);
  agents[0].emit({ id: 1, result: [] });
  assert.deepEqual(await first, []);
  t.mock.timers.tick(11_000);
  agents[0].emit({ id: 2, result: [] });
  assert.deepEqual(await second, []);
  assert.deepEqual(agents[0].sent, [1, 2]);

  const hung = assert.rejects(engine.run(job), /calculation took too long/);
  const queued = assert.rejects(engine.run(job), /calculation took too long/);
  t.mock.timers.tick(15_000);
  await Promise.all([hung, queued]);
  assert.equal(agents[0].stopped, true);

  const stalled = assert.rejects(engine.run(job), /Could not load/);
  agents[0].emit({ startup: "ready" });
  assert.deepEqual(agents[1].sent, []);
  t.mock.timers.tick(180_000);
  await stalled;
  assert.equal(agents[1].stopped, true);
  const retry = engine.run(job);
  agents[2].emit({ startup: "ready" });
  agents[2].emit({ id: 6, result: [] });
  assert.deepEqual(await retry, []);
  engine.stop();
});
