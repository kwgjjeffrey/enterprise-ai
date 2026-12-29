import { useState } from "react";
import { DateTime } from "luxon";
import { Calculator, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ObjectData } from "./semantic-objects";
import { coverage, followUps, isSheet, label, messages, plain, record, rows, tableData, type RecordData } from "./reference-content";

function Cell({cell, inputs}: {cell?: RecordData; inputs: boolean}) {
  if (!cell) return <TableCell />;
  const useInput = inputs || cell.display == null;
  const value = plain(useInput ? cell.input : cell.display);
  const shortened = Boolean(useInput ? cell.truncated : cell.displayTruncated);
  return <TableCell title={plain(cell.address) + " · " + plain(cell.input)}
    className={cell.error ? "text-destructive" : inputs && value.startsWith("=") ? "text-primary" : ""}>
    {value}{shortened && "…"}
  </TableCell>;
}

function Sheet({name, cells, inputs}: {name: string; cells: RecordData[]; inputs: boolean}) {
  const grid = tableData(cells);
  return <div className="reference-grid">
    <Table aria-label={name + " cells"}>
      {grid ? <>
        <TableHeader><TableRow><TableHead aria-label="Row" />{grid.columns.map(col =>
          <TableHead scope="col" key={col}>{col}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{grid.numbers.map(row => <TableRow key={row}>
          <TableHead scope="row">{row}</TableHead>
          {grid.columns.map(col => <Cell key={col} cell={grid.entries.get(col + row)} inputs={inputs} />)}
        </TableRow>)}</TableBody>
      </> : <TableBody>{cells.map((cell, i) => <TableRow key={i}>
        <TableHead scope="row">{plain(cell.address)}</TableHead>
        <Cell cell={cell} inputs={inputs} />
      </TableRow>)}</TableBody>}
    </Table>
  </div>;
}

function Workbook({data, compact}: {data: ObjectData; compact: boolean}) {
  const [inputs, setInputs] = useState(false);
  const cells = rows(data.cells);
  const tabs = rows(data.tabs);
  const fallback = plain(data.tabName) || plain(tabs[0]?.name) || plain(data.title) || "Sheet";
  const groups = new Map<string, RecordData[]>();
  for (const cell of cells) {
    const name = plain(cell.tab) || fallback;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(cell);
  }
  const switchable = !compact && cells.some(c => c.display != null);
  if (!cells.length) return <p className="text-muted-foreground">No cells included.</p>;
  return <div className="grid min-w-0 gap-4">
    {[...groups].map(([name, entries], i) => {
      const area = plain(data.range || data.usedRange || tabs.find(t => t.name === name)?.usedRange);
      return <section key={name} className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{name} <span className="ml-1 text-xs font-normal text-muted-foreground">{area}</span></h3>
          {switchable && i === 0 && <Button variant="outline" size="sm" type="button" aria-pressed={inputs} onClick={() => setInputs(!inputs)}>
            <Calculator />{inputs ? "Show values" : "Show inputs & formulas"}
          </Button>}
        </div>
        <Sheet name={name} cells={entries} inputs={inputs} />
      </section>;
    })}
  </div>;
}

function TaskPreview({data}: {data:ObjectData}) {
  const fields=rows(data.fields);
  const items=rows(data.items);
  if(!items.length) return <p className="text-muted-foreground">No tasks yet.</p>;
  return <div className="reference-grid"><Table aria-label="Tasks">
    <TableHeader><TableRow>{fields.map((f,i)=><TableHead key={i}>{plain(f.name)}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{items.map((item,i)=><TableRow key={i}>{fields.map((f,j)=>{
      const v=record(item.values)[plain(f.id)];
      const name=(x:unknown)=>plain(rows(f.options).find(o=>o.id===x)?.name)||plain(record(x).name)||plain(record(x).id)||plain(x);
      return <TableCell key={j}>{Array.isArray(v)?v.map(name).join(", "):name(v)}</TableCell>;
    })}</TableRow>)}</TableBody>
  </Table></div>;
}

function CalendarBusy({data}: {data: ObjectData}) {
  const zone = plain(data.timeZone);
  const start = DateTime.fromISO(plain(data.from), {zone});
  const end = DateTime.fromISO(plain(data.to), {zone});
  const busy = rows(data.busy).map(row => ({
    a: DateTime.fromISO(plain(row.start),{zone}), b: DateTime.fromISO(plain(row.end),{zone}),
  }));
  if (!start.isValid || !end.isValid || !Array.isArray(data.busy) || end <= start ||
      busy.some(({a,b}) => !a.isValid || !b.isValid || b <= a)) return <p>Availability unavailable.</p>;
  const days = [];
  for (let day=start; day<end && days.length<31; day=day.plus({days:1})) {
    const next = day.plus({days:1});
    const periods = busy.filter(({a,b}) => a<next && b>day).map(({a,b}) => {
      if (a<=day && b>=next) return "All day";
      const format = day.offset === next.offset ? "HH:mm" : "HH:mm ZZ";
      return (a<=day ? "00:00" : a.toFormat(format)) + "–" + (b>=next ? "24:00" : b.toFormat(format));
    });
    days.push(<div key={day.toISODate()} className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-border/60 py-2 last:border-0">
      <dt>{day.toFormat("ccc, LLL d")}</dt>
      <dd className={periods.length ? "text-muted-foreground" : "text-primary"}>{periods.length ? "Busy · " + periods.join(", ") : "Free"}</dd>
    </div>);
  }
  return <dl>{days}</dl>;
}

function Message({row}: {row: RecordData}) {
  const attachment = plain(record(row.attachment).name);
  return <div className="grid gap-1">
    <span className="text-xs font-medium text-muted-foreground">{row.identity === "agent" ? plain(row.agent) || "Assistant" : plain(row.author)}</span>
    {plain(row.text) && <p className="whitespace-pre-wrap">{plain(row.text)}{Boolean(row.next) && "…"}</p>}
    {attachment && <span className="flex items-center gap-1 text-xs"><Paperclip size={13} />{attachment} · Attachment details only</span>}
  </div>;
}

const internal = /^(?:id|.*Id|type|links|next|revision|path|preview|end|start)$/;
function RecordFields({data, compact}: {data: ObjectData; compact: boolean}) {
  return <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2">
    {Object.entries(data).filter(([key,v]) => !internal.test(key) && plain(v) &&
      !(compact && ["createdAt", "updatedAt", "sentAt"].includes(key))).map(([key,v]) =>
      <div key={key} className="contents">
        <dt className="text-muted-foreground">{label(key)}</dt>
        <dd className="whitespace-pre-wrap">{plain(v)}</dd>
      </div>)}
  </dl>;
}

export function ReferenceContent({data, preview = false, compact = false}: {data: ObjectData; preview?: boolean; compact?: boolean}) {
  const links = followUps(data);
  const chat = messages(data);
  return <>
    <section className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>{coverage(data)}</p>
        {!preview && !compact && (data.type === "chat" && data.preview?.messages ? <p>
          Members v{plain(data.revision)} · Messages v{plain(data.preview.messages.revision)}
        </p> : plain(data.revision) && <p>Version {plain(data.revision)}</p>)}
      </div>
      {data.type==="taskList" || data.type==="task" ? <TaskPreview data={data} /> : isSheet(data) ? <Workbook data={data} compact={compact} /> :
        data.type === "calendar" ? <CalendarBusy data={data} /> :
        data.type === "chat" ? (chat.length
          ? <div className="grid gap-3">{chat.map((m,i) => <Message key={i} row={m} />)}</div>
          : <p className="text-muted-foreground">No messages included.</p>)
        : data.type === "message" ? <Message row={data} />
        : typeof data.text === "string" ? <p className="whitespace-pre-wrap">{data.text || "No text included."}</p>
        : <RecordFields data={data} compact={compact} />}
    </section>
    {!preview && links.length > 0 && <section className="grid gap-1 border-t pt-4">
      <h3 className="text-sm font-medium">What the agent can request separately</h3>
      <p className="text-sm">{links.join(" · ")}</p>
      <p className="text-xs text-muted-foreground">These reads use your permissions. Their contents are not included here.</p>
    </section>}
  </>;
}
