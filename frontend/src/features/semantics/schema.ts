import type { PageSchema } from "@/lib/pages/schema";
import { object, text } from "@/lib/pages/fields";

export const semanticsPage: PageSchema = {
  asset_path: "recruitment/semantics", display_name: "Semantics",
  description: "Browse accessible semantic assets, inspect their definitions, and preview table data through the shared SQL query API.",
  default_view: "main", screen: "semantics",
  invocation: { kind: "page", target: "recruitment", route: "/semantics", handler: "recruitment/semantics" },
  views: { main: {
    description: "Search accessible assets. Select an asset by its exact path; table data previews use the same authenticated service as run_sql and show at most 200 rows.",
    query: ["q", "type", "asset", "tab", "scope"],
    params: object("Asset browsing parameters.", {
      q: text("Search assets", 240, { ui: { label: "Search assets", widget: "search", placeholder: "Search assets, descriptions or columns" } }),
      type: { type: ["string", "null"], description: "Asset type filter.", enum: [null, "table", "page", "function", "wiki"], default: null,
        ui: { label: "Asset type", widget: "select", labels: { table: "Tables", page: "Pages", function: "APIs", wiki: "Wikis" } } },
      asset: text("Asset path", 240, { ui: { label: "Asset path", widget: "hidden" } }),
      scope: { type: "string", description: "Browse all accessible assets or only your personal assets.", enum: ["all", "mine"], default: "all", ui: { label: "Asset scope", widget: "hidden" } },
      tab: { type: "string", description: "Selected asset panel. Data is available for tables only. Access Policy requires permission administration.", enum: ["schema", "data", "definition", "access-policy"], default: "schema", ui: { label: "Asset panel", widget: "hidden" } },
    }, []),
    returns: object("Actual accessible assets and selected table preview.", {
      items: { type: "array", description: "Assets matching the current filters.", items: object("Accessible asset.", {
        asset_path: { type: "string", description: "Stable asset path." },
        type: { type: "string", description: "Asset type." },
        description: { type: "string", description: "Asset meaning." },
        title: { type: "string", description: "Asset display name." },
      }) },
      selectedAssetPath: { type: "string", description: "Currently selected asset, or an empty string." },
      personalDirectory: { type: "string", description: "Your persistent personal table directory, visible even before the first import." },
      personalTables: { type: "array", description: "Your registered and pending user tables.", items: object("Personal table registration.", { id: { type: "string", description: "Table UUID." }, name: { type: "string", description: "User-local table name." }, assetPath: { type: "string", description: "Semantic path." }, status: { type: "string", description: "Registration status." } }) },
      expandedFolders: { type: "array", description: "Currently expanded folders in the actual asset directory tree.", items: { type: "string", description: "Folder path." } },
      definition: { type: "string", description: "Complete selected definition as JSON, or an empty string." },
      previewColumns: { type: "array", description: "Actual SQL result column names and types, including empty results.", items: object("SQL result column.", {
        name: { type: "string", description: "Column name." }, type: { type: "string", description: "SQL type." },
      }) },
      previewRows: { type: "array", description: "Preview rows formatted exactly as displayed, in result column order.", items: { type: "array", description: "One preview row.", items: { type: "string", description: "Displayed cell value." } } },
      previewStatus: { type: "string", description: "Whether a table preview has been requested and loaded.", enum: ["idle", "loading", "ready", "error"] },
      previewError: { type: "string", description: "Preview failure, or an empty string." },
    }),
  } },
};
