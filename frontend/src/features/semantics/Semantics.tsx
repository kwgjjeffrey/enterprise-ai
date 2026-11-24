import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import { useEffect, useState } from "react";
import { ChevronRight, Database, FileCode2, Folder, FolderOpen, Search, RefreshCw, Plus, FileText, BookOpen, Braces } from "lucide-react";
import Tree from "@rc-component/tree";
import "@rc-component/tree/assets/index.css";
import { SqlResultGrid } from '@/components/sql-result-grid';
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useChatDraft } from "@/features/chat/draft-context";
import { createAssetPrompt, updateTablePrompt } from "./prompts";
import { AssetAccess, permissionRequest } from "./Access";
import { ancestors, resourceTree, type ResourceNode } from "./tree";

type Asset = { asset_path: string; type: string; display_name?: string; description?: string; columns?: { name: string; type: string; description?: string }[]; [key: string]: unknown };

const assetTypes = [
  { value: "", label: "All" }, { value: "table", label: "Tables" },
  { value: "page", label: "Pages" }, { value: "function", label: "APIs" }, { value: "wiki", label: "Wikis" },
];
function AssetIcon({ type }: { type: string }) {
  const Icon = type === "table" ? Database : type === "page" ? FileText : type === "wiki" ? BookOpen : type === "function" ? Braces : FileCode2;
  return <Icon size={16} aria-hidden="true" className="semantic-asset-icon" data-asset-type={type} />;
}

function PreviewGrid({ data }: { data: Preview }) {
  return <><SqlResultGrid data={data} label="Table data preview" emptyText="No rows are visible to your account." />
    <p className="semantic-preview-note">{data.rowCount} preview {data.rowCount === 1 ? "row" : "rows"} · Up to 200 rows. This is a preview, not the total table size.</p></>;
}

export function Semantics({ userId, accessAdmin }: { userId?: string; accessAdmin: boolean }) {
  const controls = usePageParams(semanticsPage, "main");
  const chat = useChatDraft();
  const catalog = useApi<{ assets: Asset[]; revision: string }>("/api/semantics/workspace/index");
  const personal = useApi<{ tables: { id: string; name: string; assetPath: string; status: string }[] }>("/api/user-tables");
  const personalDirectory = userId ? `users/${userId}/tables` : "";
  const [preview, setPreview] = useState<{ path: string; data?: Preview; error?: string }>();
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState<string[]>(["dir:recruitment", "dir:recruitment/tables", "dir:users"]);
  const assets = catalog.data?.assets ?? [];
  const assetTypeByPath = new Map(assets.map(asset => [asset.asset_path, asset.type]));
  const selectedPath = String(controls.params.asset ?? "");
  const selected = assets.find(asset => asset.asset_path === selectedPath || Array.isArray(asset.legacy_paths) && asset.legacy_paths.includes(selectedPath));
  const detail = useApi<Asset>(selected ? `/api/semantics/workspace/index?${new URLSearchParams({asset:selected.asset_path})}` : null);
  const definition = detail.data;
  useEffect(()=>{if(selected && selected.asset_path!==selectedPath)controls.change({asset:selected.asset_path});},[selected?.asset_path,selectedPath]);
  const canUpdateData = selected?.type === "table" && personal.data?.tables.some(table => table.status === "ready" && table.assetPath === selectedPath);
  const assetType = String(controls.params.type ?? "");
  const query = String(controls.params.q ?? "").toLocaleLowerCase();
  const visible = assets.filter(asset => (controls.params.scope !== "mine" || asset.asset_path.startsWith(`users/${userId}/`)) && (!controls.params.type || asset.type === controls.params.type)
    && (!query || [asset.asset_path, asset.display_name, asset.description, asset.column_search].join(" ").toLocaleLowerCase().includes(query)));
  const tree = resourceTree(visible, userId && !query ? [`users/${userId}`] : [], "users");
  function enableCatalogSelection(nodes: ResourceNode[]) {
    for (const node of nodes) {
      if (node.children) {
        node.selectable = true;
        enableCatalogSelection(node.children);
      }
    }
  }
  if (accessAdmin) enableCatalogSelection(tree);
  const directory = selectedPath.startsWith("dir:") ? selectedPath.slice(4) : "";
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
  const [openedPolicy, setOpenedPolicy] = useState<string>();
  useEffect(() => {
    if (tab === "access-policy" && selected) setOpenedPolicy(selected.asset_path);
  }, [tab, selected?.asset_path]);
  const canEditAccess = accessAdmin && Boolean(selected && !selected.asset_path.startsWith("users/"));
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
  usePageObservation(semanticsPage, "main", controls, catalog.data && personal.data && !detail.loading && previewStatus !== "loading" ? {
    items, personalDirectory, personalTables: personal.data.tables.map(({id,name,assetPath,status})=>({id,name,assetPath,status})), expandedFolders: expandedDirectories.map(key => key.slice(4)), selectedAssetPath: selected?.asset_path ?? "", definition: definition ? JSON.stringify(definition, null, 2) : "",
    previewColumns: wantsData ? loaded?.data?.columns ?? [] : [], previewRows: wantsData ? loaded?.data?.rows.map(row => row.map(cell)) ?? [] : [],
    previewStatus, previewError: wantsData ? loaded?.error ?? "" : "",
  } : undefined, catalog.error || personal.error || detail.error || (wantsData ? loaded?.error : undefined));
  const schema = selected?.type === "table" ? <Table aria-label="Table schema"><TableHeader><TableRow><TableHead>Column</TableHead><TableHead>Type</TableHead><TableHead>Description</TableHead></TableRow></TableHeader>
    <TableBody>{definition?.columns?.map(column => <TableRow key={column.name}><TableCell><code>{column.name}</code></TableCell><TableCell><code>{column.type}</code></TableCell><TableCell>{column.description || "—"}</TableCell></TableRow>)}</TableBody></Table>
    : definition ? <Contract document={definition} /> : null;
  const data = <div aria-busy={previewStatus === "loading"}>
    <div className="semantic-preview-toolbar"><span>Data visible to your account</span><Button size="sm" variant="outline" disabled={previewStatus === "loading"} onClick={() => setReload(n => n + 1)}><RefreshCw size={14} />Refresh data</Button></div>
    {previewStatus === "loading" && <WorkspaceSkeleton label="Loading table data" variant="table"/>}
    {loaded?.error && <div className="semantic-message" role="alert"><p>{loaded.error}</p><Button variant="outline" onClick={() => setReload(n => n + 1)}>Retry preview</Button></div>}
    {loaded?.data && <PreviewGrid data={loaded.data} />}
  </div>;
  const listing = <>
      {catalog.error || personal.error ? <div role="alert" className="semantic-message"><p>{catalog.error || personal.error}</p><Button variant="outline" onClick={()=>{catalog.retry();personal.retry();}}>Retry</Button></div>
        : catalog.loading ? <WorkspaceSkeleton label="Loading assets" variant="list"/>
        : <><p className="semantic-count">{visible.length} accessible {visible.length === 1 ? "asset" : "assets"}</p>
          {tree.length > 0 && <Tree<ResourceNode> aria-label="Semantic asset directories" treeData={tree} expandedKeys={expandedDirectories}
            selectedKeys={selectedPath ? [selectedPath] : []} autoExpandParent={false} showIcon virtual={false} expandAction="click"
            onExpand={keys => setExpanded(keys.map(String))}
            onSelect={(_, info) => { if (info.node.isLeaf || accessAdmin) controls.change({ asset: String(info.node.key), tab: "schema" }); }}
            switcherIcon={node => !node.isLeaf && <ChevronRight size={13} className={node.expanded ? "semantic-chevron expanded" : "semantic-chevron"} />}
            icon={node => node.isLeaf ? <AssetIcon type={assetTypeByPath.get(String(node.eventKey)) ?? ""} /> : node.expanded ? <FolderOpen size={15} /> : <Folder size={15} />}
            titleRender={node => <span className="semantic-tree-label" title={node.asset ? `${node.asset.asset_path}\n${node.asset.description ?? ""}` : String(node.key).slice(4)}>
              <span>{node.title}</span>{node.asset && <span className="sr-only">{node.asset.type === "function" ? "API" : node.asset.type}</span>}
            </span>}
          />}
          {!visible.length && <div className="semantic-message"><Search size={20} /><p>No matching assets.</p><Button variant="outline" onClick={controls.reset}>Clear filters</Button></div>}</>}
          {personal.data?.tables.some(table=>table.status!=="ready") && <ul className="semantic-pending">{personal.data.tables.filter(table=>table.status!=="ready").map(table=><li key={table.id}>{table.name} · {table.status==="importing"?"Importing":"Waiting for registration"}</li>)}</ul>}
  </>;
  return <div className="semantics-content"><Card className="semantic-catalog"><div className="semantic-layout">
    <section className="semantic-list" aria-label="Accessible assets">
      <div className="semantic-tree-toolbar"><div className="semantic-tree-heading"><strong>Assets</strong>
        <DropdownMenu><DropdownMenuTrigger render={<Button size="sm" variant="outline" aria-label="Add semantic asset" />}><Plus size={14}/>Add</DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label="Asset type to create">
            <DropdownMenuItem onClick={()=>chat.insert(createAssetPrompt("page"))}><AssetIcon type="page"/>Page</DropdownMenuItem>
            <DropdownMenuItem onClick={()=>chat.insert(createAssetPrompt("table"))}><AssetIcon type="table"/>Table</DropdownMenuItem>
            <DropdownMenuItem onClick={()=>chat.insert(createAssetPrompt("wiki"))}><AssetIcon type="wiki"/>Wiki</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu></div>
        <PageFilters controls={controls} clearFilters exclude={["type"]} />
      </div>
      <div className="semantic-type-tabs"><Tabs label="Asset type" value={assetType} onChange={type => controls.change({ type: type || null })}
        items={assetTypes.map(type => ({ value: type.value, label: <>{type.value && <AssetIcon type={type.value} />}{type.label}</>, content: type.value === assetType ? listing : null }))} /></div>
        </section>
          <section className="semantic-detail" aria-label="Selected asset">{directory && accessAdmin ? <>
          <header><h2>{directory}</h2></header>
          <Tabs label="Catalog details" value="access-policy" onChange={() => {}} items={[
            {value:"access-policy",label:"Access Policy",content:<AssetAccess key={directory} resource={directory} request={permissionRequest} onSaved={catalog.retry}/>},
          ]}/>
        </> : selected ? <><header><div className="semantic-title"><AssetIcon type={selected.type}/><h2>{selected.display_name ?? selected.asset_path.split("/").at(-1)}</h2><Badge variant="outline">{selected.type === "function" ? "API" : selected.type}</Badge>{canUpdateData && <Button size="sm" variant="outline" className="semantic-update-data" onClick={()=>chat.insert(updateTablePrompt(selected.asset_path))}>Update data</Button>}</div><code>{selected.asset_path}</code><p>{selected.description}</p></header>
            {detail.loading ? <WorkspaceSkeleton label="Loading asset definition" variant="table"/> : detail.error ? <div role="alert">{detail.error} <Button variant="outline" onClick={detail.retry}>Retry</Button></div> : <Tabs label="Asset details" value={(selected.type !== "table" && tab === "data") || (!canEditAccess && tab === "access-policy") ? "schema" : tab} onChange={next => controls.change({ tab: next })} items={[
              { value: "schema", label: selected.type === "table" ? "Schema" : "Contract", content: schema },
              { value: "data", label: "Data", content: wantsData ? data : null, disabled: selected.type !== "table" },
              { value: "definition", label: "Definition", content: <pre className="semantic-definition">{JSON.stringify(definition, null, 2)}</pre> },
              ...(canEditAccess ? [{value:"access-policy",label:"Access Policy",content:(tab === "access-policy" || openedPolicy === selected.asset_path) && <AssetAccess key={selected.asset_path}
                resource={selected.asset_path} permissionCte={selected.type === "table" ? typeof definition?.row_sql === "string" ? definition.row_sql : null : undefined}
                request={permissionRequest} onSaved={catalog.retry}/>}]:[]),
            ]} />}
          </> : <div className="semantic-message"><Database size={28} /><h2>{selectedPath ? "Asset unavailable" : "Select an asset"}</h2><p>{selectedPath ? "This asset does not exist or is not available to your account." : "Inspect a contract or preview a table’s data."}</p></div>}</section>
        </div></Card></div>;
}
