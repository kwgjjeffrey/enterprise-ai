import ts from "typescript";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root=join(dirname(fileURLToPath(import.meta.url)),"..");
const record=process.argv.includes("--record");
const errors:string[]=[];
const files=(dir:string):string[]=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):[join(dir,e.name)]);
const hash=(path:string)=>createHash("sha256").update(readFileSync(path)).digest("hex");
const omni=join(root,"src/components/omni"),manifestPath=join(omni,"source.json");
const manifest=JSON.parse(readFileSync(manifestPath,"utf8"));
for(const file of [...manifest.files,...(manifest.adapters??[])]){
  const path=join(omni,file.path);
  if(!existsSync(path)){errors.push(`Missing mother component ${file.path}`);continue;}
  const actual=hash(path);
  if(record)file.consumerSha256=actual;
  else if(actual!==(file.consumerSha256??file.sourceSha256))errors.push(`Unreviewed mother component change: ${file.path}`);
}
if(record)writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+"\n");
const inventory:Record<string,{source:string;controls:string[];imports:string[]}>={};
for(const path of files(join(root,"src")).filter(p=>/\.[jt]sx$/.test(p))){
  const rel=relative(root,path),source=readFileSync(path,"utf8");
  const library=/components\/(?:omni|ui|assistant-ui)\//.test(rel);
  const controls=new Set<string>(),imports:string[]=[];
  const ast=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,path.endsWith('.jsx')?ts.ScriptKind.JSX:ts.ScriptKind.TSX);
  function visit(node:ts.Node){
    if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)){
      const module=node.moduleSpecifier.text;imports.push(module);
    }
    if(ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)){
      const tag=node.tagName.getText(ast);controls.add(tag);
      const attr=(name:string)=>node.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.getText(ast)===name) as ts.JsxAttribute|undefined;
      const type=attr("type");
      if(type?.initializer&&ts.isStringLiteral(type.initializer)&&["date","time","month","datetime-local"].includes(type.initializer.text))errors.push(`${rel}: native temporal input is forbidden`);
      if(!library&&["input","select","textarea","button"].includes(tag))errors.push(`${rel}: raw interactive <${tag}> is forbidden outside approved component sources`);
      const role=attr("role");
      if(!library&&role?.initializer&&ts.isStringLiteral(role.initializer)&&["listbox","option","dialog","tablist"].includes(role.initializer.text))errors.push(`${rel}: hand-built ${role.initializer.text} behavior is forbidden`);
    }
    ts.forEachChild(node,visit);
  }
  visit(ast);
  if(source.includes(".showPicker("))errors.push(`${rel}: browser picker invocation is forbidden`);
  inventory[rel]={source:/components\/omni\//.test(rel)?"omni-builder mother / declared host adapter":/components\/ui\//.test(rel)?"installed shadcn primitive":/components\/assistant-ui\//.test(rel)?"assistant-ui media/chat integration":"business composition",controls:[...controls].sort(),imports:imports.filter(i=>/components|omni|schema|ui\//.test(i)).sort()};
}
for(const path of ["src/components/month-picker.tsx"]){if(existsSync(join(root,path)))errors.push(`Unapproved parallel picker: ${path}`);}
const inventoryPath=join(root,"component-inventory.json"),inventoryText=JSON.stringify(inventory,null,2)+"\n";
if(record)writeFileSync(inventoryPath,inventoryText);
else if(!existsSync(inventoryPath)||readFileSync(inventoryPath,"utf8")!==inventoryText)errors.push("Component inventory changed. Review every changed control and record the inventory explicitly.");
if(errors.length){console.error(errors.join("\n"));process.exit(1);}
console.log(`Component audit passed: ${Object.keys(inventory).length} JSX modules; ${manifest.files.length} mother source files verified; no native temporal or unapproved business controls.`);
