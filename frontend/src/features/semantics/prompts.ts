import type { JSONContent } from "@tiptap/core";

const entry = '${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}';
const python = '"${RECRUITMENT_PYTHON:-python3}"';
const field = (id: string, placeholder: string, kind = "input"): JSONContent => ({ type: "promptField", attrs: { id, placeholder, kind, value: "" } });
const text = (value: string): JSONContent => ({ type: "text", text: value });
const line = (...content: (string | JSONContent)[]): JSONContent => ({ type: "paragraph", content: content.map(value => typeof value === "string" ? text(value) : value) });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });

export type AssetKind = "page" | "table" | "wiki";
export function createAssetPrompt(kind: AssetKind): JSONContent {
  if (kind === "table") return doc(
    line('Create a private table named ', field('name', 'Table name, e.g. monthly_targets'), '.'),
    line('Purpose: ', field('purpose', 'Describe what this table will contain')),
    line('Use the structure of ', field('structure', 'Reference table name or semantic asset path'), ' as the starting schema.'),
    line('Import data from ', field('source', 'Choose a local data file or directory', 'file'), '.'),
    line(`Read ${entry}/builder/table/SKILL.md.`),
    line(`Inspect: ${python} "${entry}/builder/table/import_table.py" inspect "<source path>"`),
    line(`Create and import: ${python} "${entry}/builder/table/import_table.py" upload "<source path>" --name <table name>`),
    line('Verify the resulting table with run_sql and return its semantic asset path.')
  );
  if (kind === "page") return doc(
    line('Build a private page named ', field('name', 'Page name, e.g. hiring_report'), '.'),
    line('The page should ', field('purpose', 'Describe the page, data and interactions'), '.'),
    line('Keep the local project in ', field('project', 'Choose the local project directory', 'directory'), '.'),
    line(`Read ${entry}/builder/page/SKILL.md.`),
    line(`Create: ${python} "${entry}/builder/page/build_page.py" new "<project directory>" --name <page name> --title "<page title>"`),
    line('Build, publish and verify the page using that module.')
  );
  return doc(
    line('Prepare a private wiki about ', field('topic', 'Describe the knowledge to organize'), '.'),
    line('Use local material from ', field('source', 'Choose the source directory', 'directory'), '.'),
    line(`Read ${entry}/builder/wiki/SKILL.md.`),
    line('Organize a local draft. Wiki indexing and publication are not defined yet; do not invent or publish an index.')
  );
}

export function updateTablePrompt(assetPath: string): JSONContent {
  return doc(
    line(`Update data in table "${assetPath}".`),
    line('Requested change: ', field('change', 'Describe the rows to add or changes to make')),
    line('Source data: ', field('source', 'Choose a local data file or directory', 'file')),
    line(`Read ${entry}/builder/table/SKILL.md, section "Update existing data".`),
    line('Inspect the current schema and source file, apply the supported operation, then verify the stored result with run_sql.')
  );
}
