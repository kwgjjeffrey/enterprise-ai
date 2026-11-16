import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SemanticControl } from "@/components/semantic-control";
import { request, useApi } from "@/lib/api";
import { usePageForm } from "@/lib/pages/use-form";
import { importColumnName, importColumnType, importTablePage } from "./import-schema";
import { agentImportPrompt, columnNames, importBody, importBatches, inferColumns, readImport, sheetsFor, type ImportColumn, type ImportData } from "./import-data";

export function AgentImportInstructions() {
  const [notice, setNotice] = useState("");
  const prompt = agentImportPrompt();
  return <Card className="semantic-import-card"><h2>Import with an Agent</h2>
    <p>Copy this prompt to your Agent and replace the file path. It can reshape the data and use Recruitment Superpower to import it for you.</p>
    <Textarea className="semantic-agent-prompt" aria-label="Agent import prompt" readOnly value={prompt} rows={8}/>
    <Button variant="outline" onClick={() => { void navigator.clipboard.writeText(prompt).then(() => setNotice("Prompt copied. Add your file path before sending it to your Agent."), () => setNotice("Select and copy the prompt above.")); }}><Copy size={15}/>Copy Agent prompt</Button>
    {notice && <p role="status">{notice}</p>}
  </Card>;
}

export function ImportTable({ userId }: { userId?: string }) {
  const navigate = useNavigate();
  const namespace=useApi<{ownerId:string;physicalSchema:string;assetDirectory:string}>("/api/user-tables/namespace");
  const [file, setFile] = useState<File>();
  const [sheets, setSheets] = useState<string[]>([]);
  const [data, setData] = useState<ImportData>();
  const [parsing, setParsing] = useState(false);
  const [fileError, setFileError] = useState("");
  const [saved, setSaved] = useState<{ id: string; assetPath: string; status: string; importedRows: number }>();
  const [job,setJob]=useState<{id:string;storageKey:string}>();
  const selection = useRef(0);
  const directory = namespace.data?.assetDirectory ?? "";
  const form = usePageForm({ page: importTablePage, view: "main", options: () => ({ sheet: sheets.map(value => ({ value, label: value })) }),
    loaded: { fileName: file?.name ?? "", importId:job?.id??"", rowCount: data?.rows.length ?? 0, sourceHeaders: data?.headers ?? [], previewRows: data?.rows.slice(0, 5) ?? [], parsing, fileError, personalDirectory: directory, agentPrompt: agentImportPrompt() },
    actions: { cancel:async()=>{if(!job)throw new Error("There is no unfinished import on this page.");const result=await request<{id:string;status:string}>(`/api/user-tables/imports/${job.id}/cancel`,{method:"POST"});localStorage.removeItem(job.storageKey);setJob(undefined);return result;}, save: async values => {
      if (saved?.status === "ready") throw new Error("This import has already created a table. Open it below, or start a new import.");
      if (!data || parsing || fileError) throw new Error(fileError || "Choose a file and wait for its preview before importing.");
      if(!namespace.data || namespace.data.ownerId!==userId)throw new Error("Your account changed. Reload before importing.");
      const columns = values.columns as ImportColumn[];
      if (!String(values.name).trim() || new Set(columns.map(c => c.name)).size !== columns.length) throw new Error("Enter a table name and use unique column names.");
      const body=importBody(String(values.name),String(values.description),columns,data);
      const batches=importBatches(body.rows);
      const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file!.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");
      const definition={name:body.name,description:body.description,columns:body.columns};
      const storageKey=`ats-import:${userId}:${sha}:${JSON.stringify(definition)}`;
      let key=localStorage.getItem(storageKey);if(!key){key=crypto.randomUUID();localStorage.setItem(storageKey,key);}
      const post=<T,>(path:string,body:unknown)=>request<T>(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const begun=await post<{id:string;assetPath:string;status:string}>("/api/user-tables/imports",{...definition,importKey:key,expectedRows:data.rows.length,sourceName:file!.name,sourceSha256:sha});
      setJob({id:begun.id,storageKey});
      if(begun.status==="importing")for(let index=0;index<batches.length;index++)await post(`/api/user-tables/imports/${begun.id}/batches`,{index,rows:batches[index]});
      const result=await post<{id:string;assetPath:string;status:string}>(`/api/user-tables/imports/${begun.id}/complete`,{});
      const persisted = { ...result, importedRows: data.rows.length }; setSaved(persisted); return persisted;
    } },
  });
  const columns = form.values.columns as ImportColumn[];
  const fields = form.view.params.properties;
  useEffect(() => {
    if (!file) return;
    let cancelled = false; setParsing(true); setData(undefined); setFileError("");
    void readImport(file, String(form.values.sheet ?? "")).then(parsed => {
      if (!cancelled) { setData(parsed); form.change({ columns: inferColumns(parsed) }); }
    }, error => { if (!cancelled) setFileError(error instanceof Error ? error.message : String(error)); }).finally(() => { if (!cancelled) setParsing(false); });
    return () => { cancelled = true; };
  }, [file, form.values.sheet]);
  async function choose(next?: File) {
    const revision = ++selection.current;
    setFile(undefined); setData(undefined); setSaved(undefined); setFileError(""); setSheets([]); form.change({ columns: [] });
    if (!next) return;
    setParsing(true);
    try {
      const names = await sheetsFor(next);
      if (revision !== selection.current) return;
      setSheets(names);
      const stem = columnNames([next.name.replace(/\.[^.]+$/, "")])[0];
      form.change({ sheet: names[0] ?? "", name: stem }); setFile(next);
    } catch (error) { if (revision === selection.current) { setFileError((error as Error).message); setParsing(false); } }
  }
  function changeColumn(index: number, key: "name" | "type", value: unknown) { form.change({ columns: columns.map((column, i) => i === index ? { ...column, [key]: value } : column) }); }
  return <div className="talent-content semantic-import-page">
    <Link className="semantic-back" to="/semantics"><ArrowLeft size={15}/>Back to Semantics</Link>
    <div className="workflow-heading"><div><h1>Import a table</h1><p>Create a private data source from your own file.</p></div></div>
    <p className="semantic-personal-location">Your PostgreSQL schema is <code>{namespace.data?.physicalSchema ?? "Loading…"}</code>. Each data source keeps its own table name there. Its semantic asset appears in <code>{directory}/</code>. Only you can access it.</p>
    <div className="semantic-import-layout"><Card className="semantic-import-card"><h2>Upload a file</h2>
      <p>Choose CSV, TSV or XLSX. Review column names and SQL types before creating the table. Empty cells become NULL; identifier-like values with leading zeros stay text.</p>
      <Label htmlFor="import-file">Data file</Label><Input id="import-file" type="file" accept=".csv,.tsv,.xlsx" disabled={form.pending || Boolean(saved)} onChange={event => { void choose(event.target.files?.[0]); }}/>
      <p className="semantic-import-hint">Browser: up to 10 MB and 10,000 rows. For larger files, custom transformations or other formats, use the Agent path.</p>
      {sheets.length > 0 && <div><Label htmlFor="import-sheet">Worksheet</Label><SemanticControl id="import-sheet" field={fields.sheet} value={form.values.sheet} change={sheet => form.change({ sheet })} choices={sheets.map(value => ({ value, label: value }))} disabled={form.pending || Boolean(saved)}/></div>}
      <div><Label htmlFor="import-name">Table name</Label><SemanticControl id="import-name" field={fields.name} value={form.values.name} change={name => form.change({ name })} disabled={form.pending || Boolean(saved)}/><p className="semantic-import-hint">Lowercase letters, digits and underscores; start with a letter.</p></div>
      <div><Label htmlFor="import-description">Description</Label><SemanticControl id="import-description" field={fields.description} value={form.values.description} change={description => form.change({ description })} disabled={form.pending || Boolean(saved)}/></div>
      {parsing && <p role="status">Reading file…</p>}
      {data && !parsing && <><h3>{data.rows.length} rows · {data.headers.length} columns</h3><div className="semantic-import-table"><Table aria-label="Import column mapping"><TableHeader><TableRow><TableHead>Source header</TableHead><TableHead>Column name</TableHead><TableHead>SQL type</TableHead></TableRow></TableHeader><TableBody>{columns.map((column, i) => <TableRow key={i}><TableCell>{data.headers[i]}</TableCell><TableCell><SemanticControl id={`import-column-${i}`} field={{ ...importColumnName, ui: { label: `Column name for ${data.headers[i]}` } }} value={column.name} change={value => changeColumn(i, "name", value)} disabled={form.pending || Boolean(saved)}/></TableCell><TableCell><SemanticControl id={`import-type-${i}`} field={{ ...importColumnType, ui: { ...importColumnType.ui!, label: `SQL type for ${data.headers[i]}` } }} value={column.type} change={value => changeColumn(i, "type", value)} disabled={form.pending || Boolean(saved)}/></TableCell></TableRow>)}</TableBody></Table></div>
        <h3>File preview · first {Math.min(5, data.rows.length)} rows</h3><div className="semantic-import-table"><Table aria-label="Source data preview"><TableHeader><TableRow>{columns.map((column, i) => <TableHead key={i}>{column.name}</TableHead>)}</TableRow></TableHeader><TableBody>{data.rows.slice(0, 5).map((row, i) => <TableRow key={i}>{row.map((value, j) => <TableCell key={j}>{value ?? <em>NULL</em>}</TableCell>)}</TableRow>)}</TableBody></Table></div></>}
      {(fileError || form.error) && <p role="alert" className="semantic-import-error">{fileError || form.error}</p>}
      {job && !saved && !form.pending && form.error && <Button variant="outline" onClick={()=>form.invoke("cancel")}>Discard unfinished import</Button>}
      {!saved ? <Button disabled={!data || parsing || form.pending || Boolean(fileError)} onClick={() => form.invoke("save")}><Upload size={15}/>{form.pending ? "Importing…" : "Create table"}</Button>
        : <div role="status" className="semantic-import-success"><p>{saved.importedRows} rows stored. {saved.status === "ready" ? "Your table is ready." : "The data is stored. Complete semantic registration to make the table queryable."}</p><code>{saved.assetPath}</code>{saved.status === "ready" ? <Button onClick={() => navigate("/semantics?asset=" + encodeURIComponent(saved.assetPath) + "&tab=data&scope=mine")}>Open table</Button> : <Button disabled={form.pending} onClick={() => form.invoke("save")}>Retry registration</Button>}</div>}
    </Card><AgentImportInstructions/></div>
  </div>;
}
