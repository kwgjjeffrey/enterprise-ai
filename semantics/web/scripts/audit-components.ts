import ts from 'typescript'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), record = process.argv.includes('--record')
const manifest = JSON.parse(readFileSync(join(root, 'component-sources.json'), 'utf8')), errors: string[] = []
for (const file of manifest.files) {
  const actual = createHash('sha256').update(readFileSync(join(root, file.path))).digest('hex')
  if (actual !== file.sha256) errors.push(`Unreviewed mother source change: ${file.path}`)
}
const files = (dir: string): string[] => readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)])
const inventory: Record<string, unknown> = {}
for (const path of files(join(root, 'src')).filter(p => p.endsWith('.tsx'))) {
  const source = readFileSync(path, 'utf8'), rel = relative(root, path), mother = rel.includes('components/omni/')
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), controls = new Set<string>(), imports: string[] = []
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text)
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(ast); controls.add(tag)
      const attr = (name: string) => node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(ast) === name) as ts.JsxAttribute | undefined
      const type = attr('type')?.initializer, role = attr('role')?.initializer
      if (type && ts.isStringLiteral(type) && ['date', 'time', 'month', 'datetime-local'].includes(type.text)) errors.push(`${rel}: native temporal control`)
      if (!mother && ['input', 'select', 'textarea', 'button', 'dialog'].includes(tag)) errors.push(`${rel}: unapproved generic control ${tag}`)
      if (!mother && role && ts.isStringLiteral(role) && ['tree', 'treeitem', 'tablist', 'dialog', 'listbox', 'option'].includes(role.text)) errors.push(`${rel}: hand-built ${role.text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (/\.showPicker\(|dangerouslySetInnerHTML/.test(source)) errors.push(`${rel}: forbidden browser picker or unsanitized HTML`)
  inventory[rel] = { source: mother ? 'omni-builder mother' : 'generic metadata composition', controls: [...controls].sort(), imports: imports.sort() }
}
const value = JSON.stringify(inventory, null, 2) + '\n', inventoryPath = join(root, 'component-inventory.json')
if (record) writeFileSync(inventoryPath, value)
else if (readFileSync(inventoryPath, 'utf8') !== value) errors.push('Review component inventory and explicitly record it.')
if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
console.log(`Verified ${manifest.files.length} mother sources and ${Object.keys(inventory).length} JSX modules; forbidden-control gate passed.`)
