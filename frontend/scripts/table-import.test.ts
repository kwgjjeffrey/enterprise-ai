import test from "node:test";
import assert from "node:assert/strict";
import { agentImportPrompt, columnNames, importBody, importBatches, inferColumns, normalizeRows, readImport } from "../src/features/semantics/import-data";
import { resourceTree } from "../src/features/semantics/tree";

test("personal table directory exists before its first asset", () => {
  const tree = resourceTree([], ["users/owner/tables"]);
  assert.equal(tree[0].children?.[0].children?.[0].key, "dir:users/owner/tables");
  assert.equal(tree[0].children?.[0].children?.[0].isLeaf, false);
});
test("CSV preserves identifiers, quoted newlines and exact numbers", async () => {
  const data = await readImport(new File(['\uFEFF编号,amount,large_id,active,note\n00123,12345678901234567890.123456789,9223372036854775807,true,"a,b\nsecond line"\n00456,0.01,4,false,\n'], "data.csv"), "");
  const columns = inferColumns(data);
  assert.deepEqual(columns.map(c => c.type), ["text", "numeric", "bigint", "boolean", "text"]);
  assert.equal(data.rows[0][1], "12345678901234567890.123456789");
  assert.equal(data.rows[0][4], "a,b\nsecond line");
  assert.equal(data.rows[1][4], null);
  assert.equal(importBody("mine", "", columns, data).rows[0].column_1, "00123");
});
test("headers normalize without collisions and heterogeneous columns remain text", () => {
  assert.deepEqual(columnNames(["Hello world", "hello-world", "客户", "123", "hello_world"]), ["hello_world", "hello_world_2", "column_3", "column_123", "hello_world_3"]);
  assert.equal(inferColumns(normalizeRows([["amount"], ["2"], ["unknown"]]))[0].type, "text");
  assert.equal(inferColumns(normalizeRows([["id"], ["9223372036854775808"]]))[0].type, "numeric");
});
test("invalid widths and oversized browser imports fail before creation", () => {
  assert.throws(() => normalizeRows([["one"], ["a", "b"]]), /more values/);
  assert.throws(() => normalizeRows([["one"], ...Array.from({ length: 10_001 }, () => ["a"])]), /Agent import path/);
  assert.throws(() => importBody("mine", "", [], { headers: ["one"], rows: [] }), /one column/);
  const data = { headers: ["value"], rows: [["x".repeat(1_500_001)]] };
  assert.throws(() => importBatches(importBody("mine", "", inferColumns(data), data).rows), /too large/);
});
test("Agent prompt identifies the installed scaffold and verification path", () => {
  assert.match(agentImportPrompt(), /builder\/import_table\.py/);
  assert.match(agentImportPrompt(), /File path:/);
  assert.match(agentImportPrompt(), /run_sql/);
});
