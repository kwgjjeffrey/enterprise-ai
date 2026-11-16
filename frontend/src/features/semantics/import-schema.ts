import type { FieldSchema, PageSchema } from "@/lib/pages/schema";
import { formView, object, text } from "@/lib/pages/fields";
export const importColumnName = text("Column name", 63, { pattern: "^[a-z][a-z0-9_]{0,62}$" });
export const importColumnType: FieldSchema = { type: "string", description: "SQL storage type.", enum: ["text", "integer", "bigint", "numeric", "boolean", "uuid", "date", "timestamptz", "jsonb"], default: "text", ui: { label: "SQL type", widget: "select" } };
export const importTablePage: PageSchema = {
  asset_path: "recruitment/semantics/import", display_name: "Import a table", screen: "table-import",
  description: "Upload a CSV, TSV or XLSX file as a private typed table, or copy instructions for importing a local file through Recruitment Superpower.",
  default_view: "main", invocation: { kind: "page", target: "recruitment", route: "/semantics/import", handler: "recruitment/semantics/import" },
  views: { main: formView("Review a browser-selected file and its columns before importing. Agent-side local file imports use the Superpower Builder scaffold; this page cannot read arbitrary local paths.", "/semantics/import", {
    name: text("Table name", 63, { pattern: "^$|^[a-z][a-z0-9_]{0,62}$" }), description: text("Description", 2000, { ui: { label: "Description", widget: "textarea" } }),
    sheet: text("Worksheet", 200, { ui: { label: "Worksheet", widget: "select" } }),
    columns: { type: "array", description: "Reviewed columns, in source order. Changing a name or SQL type changes the same visible draft.", default: [], maxItems: 100,
      items: object("Typed import column.", { name: importColumnName, type: importColumnType, description: text("Source header", 2000) }) },
  }, ["name", "columns"], { actions: { cancel: { label:"Discard unfinished import", description:"Discard this page's owned, unfinished import so its schema can be corrected. A ready table cannot be discarded through this action.", returns:object("Cancelled import.",{id:{type:"string",description:"Cancelled import identifier."},status:{type:"string",description:"Cancellation status.",enum:["cancelled"]}}) }, save: { label: "Create table", description: "Import the loaded browser file using the reviewed draft. Registers its semantic asset without deployment.", returns: object("Persisted import result.", {
    id: { type: "string", description: "Created table UUID." }, assetPath: { type: "string", description: "Created semantic table path." }, status: { type: "string", description: "Registration status.", enum: ["ready", "pending_registration"] }, importedRows: { type: "integer", description: "Number of source rows stored." },
  }) } }, returns: object("Actual selected source and review state.", {
    fileName: { type: "string", description: "Browser-selected file name, or empty." }, importId:{type:"string",description:"Current resumable import identifier, or empty."}, rowCount: { type: "integer", description: "Parsed source row count." },
    sourceHeaders: { type: "array", description: "Original header labels in source order.", items: { type: "string", description: "Original header." } },
    previewRows: { type: "array", description: "First five parsed source rows.", items: { type: "array", description: "Preview row.", items: { type: ["string", "null"], description: "Source value." } } },
    parsing: { type: "boolean", description: "Whether the file is being read." }, fileError: { type: "string", description: "File parsing or import failure." },
    personalDirectory: { type: "string", description: "Authenticated user's personal semantic table directory." }, agentPrompt: { type: "string", description: "Copyable instructions for the native import scaffold." },
  }) }) },
};
