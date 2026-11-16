/** Application build step: page source -> complete Semantics publication files. */
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { stringify } from "yaml";
import { pages } from "../src/lib/pages/catalog";
import { pageMetadata, invocationParams, type PageSchema, type FieldSchema, surfaceEntries } from "../src/lib/pages/schema";
import { compileSchema, defaults } from "../src/lib/pages/contract";
import { routeKeys, viewRoute } from "../src/lib/pages/routes";
import {pagePublications} from "../src/lib/pages/publication";
import { observationSchema } from "../src/lib/pages/publication";

const root = fileURLToPath(new URL("../../semantic-assets/", import.meta.url));
const check = process.argv.includes("--check");
const paths = new Set<string>();
const published = new Set<string>();
const routes = new Set<string>();
let viewCount = 0,editorCount=0,publicationCount=0;
for (const source of pages) {
  const page: PageSchema = source;
  if(page.browser_only){
    const file=resolve(root,page.asset_path+".yaml");
    if(check){if(await readFile(file,"utf8").catch(()=>""))throw new Error(`Unsupported page still published: ${page.asset_path}`);}
    else await rm(file,{force:true});
    continue;
  }
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(page.asset_path) || paths.has(page.asset_path)) throw new Error("Invalid or duplicate page asset path.");
  paths.add(page.asset_path);
  if (!page.invocation.route.startsWith("/") || page.invocation.route.startsWith("//") || routes.has(page.invocation.route)) throw new Error("Invalid or duplicate page route.");
  routes.add(page.invocation.route);
  if (!page.views[page.default_view]) throw new Error(`Default view missing: ${page.asset_path}`);
  for (const [name, view] of surfaceEntries(page)) {
    if(page.editors?.[name])editorCount++;else if(Object.keys(page.views).length>1)viewCount++;
    const route = viewRoute(page,name);
    if (!route.startsWith("/") || route.startsWith("//") || /[?#]/.test(route)) throw new Error(`Invalid view route: ${page.asset_path}#${name}`);
    for (const key of [...routeKeys(route), ...(view.query ?? [])]) if (!view.params.properties[key]) throw new Error(`Undeclared location field ${page.asset_path}#${name}.${key}`);
    for (const key of routeKeys(route)) if (!view.params.required.includes(key)) throw new Error(`Path field must be required: ${page.asset_path}#${name}.${key}`);
    if (view.params.properties.action) throw new Error("The action parameter is reserved.");
    defaults(view);
    // Compile both contracts, including nested output shapes, without inventing sample data.
    compileSchema(view.params);
    compileSchema(view.returns);
    compileSchema(observationSchema(page,name));
    compileSchema(invocationParams(view) as FieldSchema);
    for (const action of Object.values(view.actions ?? {})) compileSchema(action.returns);
  }
  for(const [asset,document]of Object.entries(pagePublications(page))){
    publicationCount++;published.add(asset);
    const output="# Generated from its page schema.ts. Do not edit.\n"+stringify(document,{lineWidth:100,aliasDuplicateObjects:false});
    const file=resolve(root,asset+".yaml");
    if(check){if(await readFile(file,"utf8").catch(()=>"")!==output)throw new Error(`Stale page metadata: ${asset}`);}
    else{await mkdir(dirname(file),{recursive:true});await writeFile(file,output);}
  }

}
// Remove generated assets retired by a real page split; authored API/table assets are untouched.
for(const old of ["talent","jobs","applications","leads","tasks","settings"]){
 const file=resolve(root,"recruitment/"+old+".yaml");
 if(check){if(await readFile(file,"utf8").catch(()=>""))throw new Error(`Retired domain-wide asset remains: ${file}`);}
 else await rm(file,{force:true});
}
console.log(`${check ? "Checked" : "Derived"} ${paths.size} pages / ${viewCount} tabs / ${editorCount} action forms; ${publicationCount} metadata files from schema.ts.`);

// Retired generated section files must disappear; authored API/table resources are preserved.
async function retire(dir:string){
 const {readdir}=await import("node:fs/promises");
 for(const entry of await readdir(dir,{withFileTypes:true})){
  const file=resolve(dir,entry.name);
  if(entry.isDirectory()){await retire(file);continue;}
  if(!entry.name.endsWith(".yaml"))continue;
  const asset=file.slice(root.length).replace(/^\//,"").slice(0,-5);
  if(!published.has(asset)&&(await readFile(file,"utf8")).startsWith("# Generated from")){
   if(check)throw new Error("Retired generated page remains: "+asset);
   await rm(file);
  }
 }
}
await retire(root);
