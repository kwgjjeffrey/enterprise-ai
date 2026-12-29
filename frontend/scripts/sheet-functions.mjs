// Rebuild with a local checkout of IronCalc v0.9.1 as the first argument.
// The function registry, argument help and runtime must come from the same release.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { initSync, Model } from "@ironcalc/wasm-xlsx";

const checkout = process.argv[2];
const out = new URL("../src/features/sheets/", import.meta.url);
function source(file, hash) {
  const bytes = readFileSync(join(checkout, file));
  const digest = createHash("sha1")
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
  if (hash !== digest)
    throw new Error("Use IronCalc eb9ca75bd99160c17902359d2d87225c4571c468. Unexpected content in " + file);
  return bytes.toString();
}
const { en } = JSON.parse(
  source("generate_language/src/languages.json", "90ee6dadf63654fda832f7539e198d618303316c"),
);
const helpers = JSON.parse(
  source(
    "webapp/IronCalc/src/components/FormulaHelper/functions.json",
    "b0b2f0e99e4a96048c9645c31a353e222fb6b11d",
  ),
);
const license = source("LICENSE-MIT", "b85c5dfd6b6a0836c029f5cf275099acfe15fd8a");
const additions = {
  ENCODEURL: { category: 10, args: [["text"]], description: "Encodes text for use in a URL." },
  "ECMA.CEILING": {
    category: 8,
    args: [["number"], ["significance"]],
    description: "Rounds a number up to a multiple of the specified significance.",
  },
};
const modelPath = import.meta.resolve("@ironcalc/wasm-xlsx");
if (JSON.parse(readFileSync(new URL("./package.json", modelPath))).version !== "0.9.1")
  throw new Error("Update the catalog source to match the engine.");
initSync({ module: readFileSync(new URL("./wasm_bg.wasm", modelPath)) });
const model = new Model("Catalog", "en", "UTC", "en");
const entries = [];
const unavailable = [];
for (const name of Object.values(en.functions).sort()) {
  model.setUserInput(0, 1, 1, "=" + name + "()");
  const value = model.getFormattedCellValue(0, 1, 1);
  if (value === "#N/IMPL!") {
    unavailable.push(name);
    continue;
  }
  if (value === "#NAME?") throw new Error("Unrecognized function " + name);
  const data = helpers[name.toLowerCase()] ?? additions[name];
  if (!data) throw new Error("Missing function help " + name);
  const args = data.args.map(([arg]) => (arg.endsWith("*") ? "[" + arg.slice(0, -1) + "]" : arg));
  const summary = data.description.split(/(?<=\.)\s+/)[0];
  entries.push({ name, group: data.category, args, summary });
}
model.free();
writeFileSync(
  new URL("functions.json", out),
  '{"unavailable":' +
    JSON.stringify(unavailable) +
    ',"functions":[\n' +
    entries.map((row) => JSON.stringify(row)).join(",\n") +
    "\n]}\n",
);
writeFileSync(
  new URL("functions.LICENSE.txt", out),
  "Function names and help adapted from https://github.com/ironcalc/IronCalc/tree/v0.9.1 by scripts/sheet-functions.mjs\n\n" +
    license,
);
console.log(entries.length, "available,", unavailable.length, "not implemented");
