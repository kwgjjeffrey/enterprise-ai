import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { Calculator, readXlsx, shifted } from "../src/features/sheets/engine";
import {
  byName,
  categories,
  cycleAbsolute,
  finishFormula,
  formulaContext,
  functions,
  insertFunction,
  pointSpan,
  ranges,
  reference,
  replace,
  searchFunctions,
  unavailable,
} from "../src/features/sheets/formulas";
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

test("the complete function list matches the embedded IronCalc build", () => {
  assert.equal(functions.length, 493);
  assert.equal(byName.size, functions.length);
  assert.equal(unavailable.size, 4);
  const model = new Model("Catalog", "en", "UTC", "en");
  try {
    for (const { name, group, summary } of functions) {
      assert.ok(categories[group] && summary, name);
      model.setUserInput(0, 1, 1, "=" + name + "()");
      assert.ok(!["#N/IMPL!", "#NAME?"].includes(model.getFormattedCellValue(0, 1, 1)), name);
    }
    for (const name of unavailable) {
      assert.ok(!byName.has(name));
      model.setUserInput(0, 1, 1, "=" + name + "()");
      assert.equal(model.getFormattedCellValue(0, 1, 1), "#N/IMPL!", name);
    }
  } finally {
    model.free();
  }
  assert.equal(searchFunctions("")[0], functions[0]);
  assert.equal(searchFunctions("su")[0].name, "SUM");
  assert.equal(searchFunctions("average")[0].name, "AVERAGE");
  assert.ok(searchFunctions("adds total").some((item) => item.name === "SUM"));
  assert.deepEqual(searchFunctions("nonexistent-function"), []);
});

test("inserting functions and pointing keep the rest of the draft and its caret", () => {
  const caret = (at: number) => ({ start: at, end: at });
  assert.deepEqual(insertFunction("=IF(AA1,su,0)", caret(10), byName.get("SUM")!), {
    input: "=IF(AA1,SUM(,0)",
    caret: 12,
    span: { start: 8, end: 12 },
  });
  assert.equal(insertFunction("=suM(B4)", caret(3), byName.get("SUMIF")!).input, "=SUMIF(B4)");
  assert.equal(insertFunction("", caret(0), byName.get("TODAY")!).input, "=TODAY()");
  assert.equal(pointSpan("ordinary", caret(5)), undefined);
  assert.equal(pointSpan('="A1"', caret(3)), undefined);
  assert.deepEqual(pointSpan("=SUM(", caret(5)), caret(5));
  assert.deepEqual(pointSpan("=A1+B2", caret(5)), { start: 4, end: 6 });
  const range = reference(point("C9"), point("B4"));
  const first = replace("=SUM(", caret(5), range);
  assert.equal(first.input, "=SUM(B4:C9");
  assert.deepEqual(pointSpan(first.input, caret(first.caret), first.span), first.span);
  assert.equal(finishFormula(first.input), "=SUM(B4:C9)");
  let value = first.input;
  for (const expected of ["$B$4:$C$9", "B$4:C$9", "$B4:$C9", "B4:C9"]) {
    value = cycleAbsolute(value, value.length)!.input;
    assert.equal(value, "=SUM(" + expected);
  }
});

test("cross-sheet picks escape names and F4 only changes coordinates", () => {
  const ref = reference(point("C4"), point("A2"), "Q1's Plan");
  assert.equal(ref, "'Q1''s Plan'!A2:C4");
  const formula = "=SUM(" + ref + ",Sales!A2,A1)";
  const found = ranges(formula);
  assert.deepEqual(
    found.map((r) => r.sheet),
    ["Q1's Plan", "Sales", undefined],
  );
  assert.equal(cycleAbsolute(formula, 5 + ref.length)!.input, "=SUM('Q1''s Plan'!$A$2:$C$4,Sales!A2,A1)");
  assert.deepEqual(pointSpan(formula, { start: 5 + ref.length, end: 5 + ref.length }), {
    start: 5,
    end: 5 + ref.length,
  });
});

test("formula diagnostics distinguish quoted text, nested arguments and incomplete expressions", () => {
  const input = '=IF(A1="a,""B2""(",SUM(C3,D4';
  const ctx = formulaContext(input, input.length);
  assert.equal(ctx.at?.argument, 2);
  assert.equal(ctx.fn?.name, "SUM");
  assert.equal(ctx.open, 2);
  assert.equal(finishFormula(input), input + "))");
  assert.deepEqual(
    ranges(input).map(({ start, end }) => input.slice(start, end)),
    ["A1", "C3", "D4"],
  );
  assert.equal(formulaContext("=IF({1,2},A1,", 13).at?.argument, 3);
  assert.equal(formulaContext("=IF(A1,SUM(B2),0)", 9).fn?.name, "IF");
  assert.equal(formulaContext("=SUM(A1", 7).prefix, "");
  assert.match(formulaContext("=SOMM(", 6).warning, /Unknown function SOMM/);
  assert.match(formulaContext("=FORECAST.ETS(", 14).warning, /not supported/);
  assert.match(formulaContext("=TODAY(2)", 9).warning, /at most/);
  assert.match(formulaContext("=SUM(A1))", 9).warning, /Unexpected/);
  for (const s of ["Text (", '=IF(A1,"yes', "=SUM(", "=SUM(A1+", "=SUM(B1,"])
    assert.equal(finishFormula(s), s);
});

test("previews are read-only, bounded and invalidated by peer edits", () => {
  const calc = new Calculator();
  calc.update(tabs, [cell("A1", "5"), cell("B2", "=A1*2"), cell("B3", "=B2+1")], true);
  const check = (input: string) => calc.complete("tab-a", "B2", input, input.length, input).preview;
  assert.deepEqual(check("=SUM(A1,7)"), { display: "12", error: false });
  assert.deepEqual(check("=1/0"), { display: "#DIV/0!", error: true });
  assert.equal(check("=SUM(A1:A100000)"), undefined);
  assert.equal(check("=SEQUENCE(10000)"), undefined);
  const updated = calc.update(tabs, [cell("A1", "7")], false);
  assert.equal(updated.find((c) => c.address === "B3")?.display, "15");
  assert.equal(check("=SUM(A1,7)")?.display, "14");
});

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

test("formula units survive unordered snapshots, dependent ranges and cross-sheet references", () => {
  const source = cell("C2", "1690", 0, { format: "currency" });
  const average = cell("H9", "=AVERAGE($C$2)");
  const total = cell("A1", "=SUM(H9:H10)");
  const other = cell("A1", "=Costs!A1", 1);
  const inputs = [source, average, total, other];
  const calc = new Calculator();
  let checked = 0;
  function visit(order: Cell[]) {
    if (order.length !== inputs.length) {
      for (const next of inputs) if (!order.includes(next)) visit([...order, next]);
      return;
    }
    const values = calc.update(tabs, order, true);
    assert.equal(values.length, 4);
    for (const entry of values) assert.equal(entry.display, "$1,690.00", entry.tabId + "!" + entry.address);
    ++checked;
  }
  visit([]);
  assert.equal(checked, 24);
});

test("peer format changes update auto formats, respect overrides and forget old references", () => {
  const calc = new Calculator();
  const auto = cell("B1", "=A1");
  const follow = cell("A2", "=B1", 0);
  const manual = cell("C1", "=B1", 0, { format: "integer" });
  const price = cell("A1", "1690", 0, { format: "currency" });
  calc.update(tabs, [manual, follow, auto], true);
  const update = (...edits: Cell[]) =>
    Object.fromEntries(calc.update(tabs, edits, false).map((c) => [c.address, c.display]));
  assert.deepEqual(update(price), { A1: "$1,690.00", B1: "$1,690.00", A2: "$1,690.00", C1: "1,690" });
  assert.deepEqual(update(cell("A1", "1690")), { A1: "1690", B1: "1690", A2: "1690" });
  assert.equal(update(price).A2, "$1,690.00");
  assert.equal(update(cell("B1", "=A3"), cell("A3", "0.25", 0, { format: "percent" })).A2, "25.00%");
  assert.deepEqual(update(cell("A1", "")), { A1: "" });
  assert.equal(update(cell("A3", "0.25")).A2, "0.25");
  assert.equal(update(cell("B1", "7")).A2, "7");
  assert.deepEqual(update(cell("A3", "9", 0, { format: "currency" })), { A3: "$9.00" });
});

test("a formula preview uses the same fresh formatting as a committed replacement", () => {
  const calc = new Calculator();
  calc.update(tabs, [cell("C2", "1690", 0, { format: "currency" }), cell("H9", "=C2")], true);
  assert.equal(calc.complete("tab-a", "H9", "=6+2", 4, "=6+2").preview?.display, "8");
  assert.equal(calc.update(tabs, [cell("H9", "=6+2")], false)[0].display, "8");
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
  const originals = ["Worker", "window"].map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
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
