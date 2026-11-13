/** Application build step: page source -> complete Semantics publication files. */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { stringify } from "yaml";
import { pages } from "../src/lib/pages/catalog";
import { pageMetadata, type PageSchema } from "../src/lib/pages/schema";
import { compileSchema, defaults } from "../src/lib/pages/contract";

const root = fileURLToPath(new URL("../../semantic-assets/", import.meta.url));
const check = process.argv.includes("--check");
const paths = new Set<string>();
const routes = new Set<string>();
for (const source of pages) {
  const page: PageSchema = source;
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(page.asset_path) || paths.has(page.asset_path)) throw new Error("Invalid or duplicate page asset path.");
  paths.add(page.asset_path);
  if (!page.invocation.route.startsWith("/") || page.invocation.route.startsWith("//") || routes.has(page.invocation.route)) throw new Error("Invalid or duplicate page route.");
  routes.add(page.invocation.route);
  if (!page.views[page.default_view]) throw new Error(`Default view missing: ${page.asset_path}`);
  for (const view of Object.values(page.views)) {
    defaults(view);
    // Compile both contracts, including nested output shapes, without inventing sample data.
    compileSchema(view.params);
    compileSchema(view.returns);
  }
  const output = "# Generated from frontend page schema.ts declarations by npm run derive. Do not edit.\n" + stringify(pageMetadata(page), { lineWidth: 100 });
  const file = resolve(root, page.asset_path + ".yaml");
  if (check) {
    const current = await readFile(file, "utf8").catch(() => "");
    if (current !== output) throw new Error(`Stale page metadata: ${page.asset_path}. Run npm run derive and commit the result.`);
  } else {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, output);
  }
}
console.log(`${check ? "Checked" : "Derived"} ${paths.size} page assets from schema.ts.`);
