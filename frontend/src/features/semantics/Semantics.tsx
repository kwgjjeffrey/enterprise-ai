import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Database, FileCode2, Folder, FolderOpen, Search, RefreshCw, Upload } from "lucide-react";
import Tree from "@rc-component/tree";
import "@rc-component/tree/assets/index.css";
import { DataGrid, type Column } from "react-data-grid";
import "react-data-grid/lib/styles.css";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs } from "@/components/omni/navigation";
import { PageFilters } from "@/components/page-filters";
import { request, useApi } from "@/lib/api";
import { usePageObservation, usePageParams } from "@/lib/pages/use-page";
import { semanticsPage } from "./schema";
import { parsePreview, displayCell as cell, type Preview } from "./preview";
import { Contract } from "./Contract";
import { ancestors, resourceTree, type ResourceNode } from "./tree";

type Asset = { asset_path: string; type: string; display_name?: string; description?: string; columns?: { name: string; type: string; description?: string }[]; [key: string]: unknown };

function PreviewGrid({ data }: { data: Preview }) {
  const columns: Column<Record<string, string>>[] = data.columns.map((column, index) => ({
    key: String(index), name: column.name, width: 200, resizable: true,
    renderHeaderCell: () => <span title={column.name + " · " + column.type}>{column.name}<small>{column.type}</small></span>,
    renderCell: ({ row }) => <span title={row[String(index)]} className={row[String(index)] === "NULL" ? "semantic-null" : undefined}>{row[String(index)]}</span>,
  }));
  const rows = data.rows.map(values => Object.fromEntries(values.map((value, index) => [String(index), cell(value)])));
  return <><div className="semantic-grid"><DataGrid aria-label="Table data preview" columns={columns} rows={rows}
    className="rdg-light" rowHeight={34} headerRowHeight={48} style={{ height: Math.min(510, 50 + rows.length * 34), minHeight: 130 }}
    renderers={{ noRowsFallback: <div className="semantic-grid-empty">No rows are visible to your account.</div> }}/></div>
    <p className="semantic-preview-note">{data.rowCount} preview {data.rowCount === 1 ? "row" : "rows"} · Up to 200 rows. This is a preview, not the total table size.</p></>;
}

export function Semantics({ userId }: { userId?: string }) {
  const controls = usePageParams(semanticsPage, "main");
  const catalog = useApi<{ assets: Asset[]; revision: string }>("/api/semantics/catalog");
  const personal = useApi<{ tables: { id: string; name: string; assetPath: string; status: string }[] }>("/api/user-tables");
  const namespace=useApi<{ownerId:string;physicalSchema:string;assetDirectory:string}>("/api/user-tables/namespace");
  const personalDirectory = namespace.data?.assetDirectory ?? "";
  const [preview, setPreview] = useState<{ path: string; data?: Preview; error?: string }>();
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState<string[]>(["dir:recruitment", "dir:recruitment/tables", "dir:users"]);
  const assets = catalog.data?.assets ?? [];
  const selectedPath = String(controls.params.asset ?? "");
  const selected = assets.find(asset => asset.asset_path === selectedPath);
  const query = String(controls.params.q ?? "").toLocaleLowerCase();
  const visible = assets.filter(asset => (controls.params.scope !== "mine" || asset.asset_path.startsWith(personalDirectory + "/") && asset.type === "table") && (!controls.params.type || asset.type === controls.params.type)
    && (!query || [asset.asset_path, asset.display_name, asset.description, ...(asset.columns ?? []).map(column => column.name + " " + (column.description ?? ""))].join(" ").toLocaleLowerCase().includes(query)));
  const tree = resourceTree(visible, personalDirectory && !query && (!controls.params.type || controls.params.type === "table") ? [personalDirectory] : []);
  const directoryKeys = (nodes: ResourceNode[]): string[] => nodes.flatMap(node => node.children ? [node.key, ...directoryKeys(node.children)] : []);
  const actualDirectories = new Set(directoryKeys(tree));
  const expandedDirectories = expanded.filter(key => actualDirectories.has(key));
  useEffect(() => {
    setExpanded(keys => [...new Set([...keys, ...ancestors(selectedPath)])]);
  }, [selectedPath]);
  useEffect(() => { if (personalDirectory) setExpanded(keys => [...new Set([...keys, ...ancestors(personalDirectory + "/_")])]); }, [personalDirectory]);
  useEffect(() => {
    if (query || controls.params.type) setExpanded(keys => [...new Set([...keys, ...visible.flatMap(asset => ancestors(asset.asset_path))])]);
  }, [query, controls.params.type, catalog.data?.revision]);
  const tab = String(controls.params.tab ?? "schema");
  useEffect(() => {
    if (selected && selected.type !== "table" && tab === "data") controls.change({ tab: "schema" });
  }, [selected?.asset_path, selected?.type, tab]);
  const wantsData = selected?.type === "table" && tab === "data";
  const loaded = preview?.path === selectedPath ? preview : undefined;
  useEffect(() => {
    if (!wantsData || !selected) return;
    const controller = new AbortController();
    const path = selected.asset_path;
    setPreview({ path });
    const sql = 'SELECT * FROM "' + path.replaceAll('"', '""') + '" LIMIT 200';
    request<Preview>("/api/sql/query", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sql }), signal: controller.signal, parseJson: parsePreview, invalidate: false })
      .then(data => { if (!controller.signal.aborted) setPreview({ path, data }); })
      .catch(error => { if (!controller.signal.aborted) setPreview({ path, error: error instanceof Error ? error.message : "Could not load table data." }); });
    return () => controller.abort();
  }, [wantsData, selected?.asset_path, reload]);
  const previewStatus = !wantsData ? "idle" : loaded?.error ? "error" : loaded?.data ? "ready" : "loading";
  const items = visible.map(asset => ({ asset_path: asset.asset_path, type: asset.type, description: asset.description ?? "", title: asset.display_name ?? asset.asset_path.split("/").at(-1) ?? asset.asset_path }));
  usePageObservation(semanticsPage, "main", controls, catalog.data && personal.data && namespace.data && previewStatus !== "loading" ? {
    items, personalDirectory, personalTables: personal.data.tables.map(({id,name,assetPath,status})=>({id,name,assetPath,status})), expandedFolders: expandedDirectories.map(key => key.slice(4)), selectedAssetPath: selected?.asset_path ?? "", definition: selected ? JSON.stringify(selected, null, 2) : "",
    previewColumns: wantsData ? loaded?.data?.columns ?? [] : [], previewRows: wantsData ? loaded?.data?.rows.map(row => row.map(cell)) ?? [] : [],
    previewStatus, previewError: wantsData ? loaded?.error ?? "" : "",
  } : undefined, catalog.error || personal.error || namespace.error || (wantsData ? loaded?.error : undefined));
  const schema = selected?.type === "table" ? <Table aria-label="Table schema"><TableHeader><TableRow><TableHead>Column</TableHead><TableHead>Type</TableHead><TableHead>Description</TableHead></TableRow></TableHeader>
    <TableBody>{selected.columns?.map(column => <TableRow key={column.name}><TableCell><code>{column.name}</code></TableCell><TableCell><code>{column.type}</code></TableCell><TableCell>{column.description || "—"}</TableCell></TableRow>)}</TableBody></Table>
    : selected ? <Contract document={selected} /> : null;
  const data = <div aria-busy={previewStatus === "loading"}>
    <div className="semantic-preview-toolbar"><span>Data visible to your account</span><Button size="sm" variant="outline" disabled={previewStatus === "loading"} onClick={() => setReload(n => n + 1)}><RefreshCw size={14} />Refresh data</Button></div>
    {previewStatus === "loading" && <p role="status" className="semantic-message">Loading table data…</p>}
    {loaded?.error && <div className="semantic-message" role="alert"><p>{loaded.error}</p><Button variant="outline" onClick={() => setReload(n => n + 1)}>Retry preview</Button></div>}
    {loaded?.data && <PreviewGrid data={loaded.data} />}
  </div>;
  return <div className="talent-content semantics-content"><div className="workflow-heading"><div><h1>Semantics</h1><p>Explore the data and capabilities available to your account.</p></div>
    <Button variant="outline" disabled={catalog.loading || personal.loading || namespace.loading} onClick={() => { catalog.retry(); personal.retry(); namespace.retry(); }}><RefreshCw size={15} />Refresh assets</Button></div>
    <Card className="semantic-personal-card"><div><h2>My tables</h2><p>Your PostgreSQL schema: <code>{namespace.data?.physicalSchema ?? "Loading…"}</code>. Each data source keeps its own table name in this schema.</p><p>Semantic asset directory: <code>{personalDirectory}/</code></p><p>Private to your account · {personal.data ? personal.data.tables.length + " tables" : personal.loading ? "Loading tables…" : "Table list unavailable"}</p>{personal.data?.tables.some(table=>table.status!=="ready")&&<ul>{personal.data.tables.filter(table=>table.status!=="ready").map(table=><li key={table.id}>{table.name} · {table.status === "importing" ? "Importing — not queryable yet" : "Waiting for semantic registration"}</li>)}</ul>}{(personal.error||namespace.error) && <p role="alert">{personal.error||namespace.error}</p>}</div>
      <div className="semantic-personal-actions"><Button variant="outline" onClick={() => controls.change({ scope: controls.params.scope === "mine" ? "all" : "mine", q: "", type: controls.params.scope === "mine" ? null : "table", asset: "" })}>{controls.params.scope === "mine" ? "Show all assets" : "Show my tables"}</Button><Link className="semantic-import-link" to="/semantics/import"><Upload size={15}/>Import data · File or Agent</Link></div></Card>
    <Card className="semantic-catalog"><PageFilters controls={controls} clearFilters />
      {catalog.error ? <div role="alert" className="semantic-message"><p>{catalog.error}</p><Button variant="outline" onClick={catalog.retry}>Retry</Button></div>
        : catalog.loading ? <p role="status" className="semantic-message">Loading assets…</p>
        : <div className="semantic-layout"><section className="semantic-list" aria-label="Accessible assets"><p className="semantic-count">{visible.length} accessible {visible.length === 1 ? "asset" : "assets"}</p>
          {tree.length > 0 && <Tree<ResourceNode> aria-label="Semantic asset directories" treeData={tree} expandedKeys={expandedDirectories}
            selectedKeys={selectedPath ? [selectedPath] : []} autoExpandParent={false} showIcon virtual={false} expandAction="click"
            onExpand={keys => setExpanded(keys.map(String))}
            onSelect={(_, info) => { if (info.node.isLeaf) controls.change({ asset: String(info.node.key), tab: "schema" }); }}
            switcherIcon={node => !node.isLeaf && <ChevronRight size={13} className={node.expanded ? "semantic-chevron expanded" : "semantic-chevron"} />}
            icon={node => node.isLeaf ? <FileCode2 size={15} /> : node.expanded ? <FolderOpen size={15} /> : <Folder size={15} />}
            titleRender={node => <span className="semantic-tree-label" title={node.asset ? `${node.asset.asset_path}\n${node.asset.description ?? ""}` : String(node.key).slice(4)}>
              <span>{node.title}</span>{node.asset && <small>{node.asset.asset_path.startsWith(`users/${userId}/`) ? "Mine" : node.asset.type === "function" ? "API" : node.asset.type}</small>}
            </span>}
          />}
          {!visible.length && <div className="semantic-message"><Search size={20} /><p>{controls.params.scope === "mine" && !query ? "No tables yet. Import a file or use an Agent to create your first table here." : "No matching assets."}</p><Link to="/semantics/import">Import a table</Link><Button variant="outline" onClick={controls.reset}>Clear filters</Button></div>}</section>
          <section className="semantic-detail" aria-label="Selected asset">{selected ? <><header><div className="semantic-title"><h2>{selected.display_name ?? selected.asset_path.split("/").at(-1)}</h2><Badge variant="outline">{selected.type === "function" ? "API" : selected.type}</Badge></div><code>{selected.asset_path}</code><p>{selected.description}</p></header>
            <Tabs label="Asset details" value={selected.type !== "table" && tab === "data" ? "schema" : tab} onChange={next => controls.change({ tab: next })} items={[
              { value: "schema", label: selected.type === "table" ? "Schema" : "Contract", content: schema },
              { value: "data", label: "Data", content: wantsData ? data : null, disabled: selected.type !== "table" },
              { value: "definition", label: "Definition", content: <pre className="semantic-definition">{JSON.stringify(selected, null, 2)}</pre> },
            ]} /></> : <div className="semantic-message"><Database size={28} /><h2>{selectedPath ? "Asset unavailable" : "Select an asset"}</h2><p>{selectedPath ? "This asset does not exist or is not available to your account." : "Inspect a contract or preview a table’s data."}</p></div>}</section>
        </div>}
    </Card></div>;
}
