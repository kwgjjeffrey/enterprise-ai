import { beginFilter, filterApplied } from "../lib/performance";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ListFilter, Search, X } from "lucide-react";
import { Button } from "./ui/button";
import { SemanticControl } from "./semantic-control";
import type { FieldSchema } from "../lib/pages/schema";
import type { PageControls } from "../lib/pages/use-page";
import type {FieldOptions} from "./schema-fields";

type Option = { value: string | number; label: string };
function fieldOptions(field: FieldSchema, value: unknown, sources: Record<string, string[]>): Option[] {
  const ui = field.ui!;
  const options = ui.options ? [...ui.options]
    : ui.optionsFrom ? (sources[ui.optionsFrom] ?? []).map((value) => ({ value, label: value }))
    : (field.enum ?? []).filter((value): value is string | number => value !== null).map((value) => ({ value, label: ui.labels?.[String(value)] ?? String(value) }));
  // Deep links and Agent requests can use a valid value outside the suggested presets.
  if (value !== null && value !== "" && !options.some((item) => item.value === value))
    options.push({ value: value as string | number, label: String(value) });
  return options;
}

/** Only composition is custom. Fields, labels, values and constraints come from the view schema. */
export function PageFilters({ controls, sources = {}, choices = {}, actions, clearFilters = false, exclude = [] }: {
  controls: PageControls; sources?: Record<string, string[]>; choices?:FieldOptions; actions?: ReactNode; clearFilters?: boolean; exclude?: string[];
}) {
  const { view, params, query, change, reset } = controls;
  const fields = Object.entries(view.params.properties).filter(([name]) => !exclude.includes(name));
  const search = fields.find(([, field]) => field.ui?.widget === "search");
  const searchValue = search ? String(params[search[0]] ?? "") : "";
  const [draft, setDraft] = useState(searchValue);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLFormElement>(null);
  const current = useRef(controls);
  current.current = controls;
  const queryKey = query.toString();
  useEffect(() => { clearTimeout(timer.current); setDraft(searchValue); }, [queryKey, searchValue, controls.revision]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    function focus(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof Element)
        || event.target.closest("input, textarea, select, [contenteditable=true]")) return;
      event.preventDefault(); input.current?.querySelector("input")?.focus();
    }
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  function apply(patch: Record<string, unknown>) {
    beginFilter();
    clearTimeout(timer.current);
    current.current.change({ ...(search ? { [search[0]]: draft.trim() } : {}), ...patch });
  }
  const active = fields.some(([name, field]) => field.ui?.widget !== "hidden" && params[name] !== field.default);
  return <div className="directory-toolbar">
    {search && <form ref={input} className="talent-search" role="search" onSubmit={(event) => { event.preventDefault(); apply({}); }}>
      <Search size={17} aria-hidden="true" />
      <SemanticControl field={search[1]} value={draft} change={next=>{
        beginFilter(true);const value=String(next);setDraft(value);clearTimeout(timer.current);
        timer.current=setTimeout(()=>{current.current.change({[search[0]]:value.trim()});filterApplied();},220);
      }}/>
      {draft ? <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear search" onClick={() => { setDraft(""); apply({ [search[0]]: "" }); }}><X aria-hidden="true" /></Button> : <kbd aria-hidden="true">/</kbd>}
    </form>}
    <div className="filter-row">
      {fields.some(([, field]) => ["select", "department"].includes(field.ui?.widget ?? "")) && <ListFilter size={16} className="filter-glyph" aria-hidden="true" />}
      {fields.filter(([,field])=>field.ui?.widget==="department").map(([name,field])=><div key={name} className="filter-control"><SemanticControl field={field} value={params[name]} choices={choices[field.ui?.optionsFrom??name]} change={next=>apply({[name]:next})}/></div>)}
      {fields.filter(([, field]) => field.ui?.widget === "select").map(([name, field]) => {
        const options = fieldOptions(field, params[name], sources);
        const value = params[name];
        const selected = value === null || value === "" ? "__all" : "value:" + value;
        return <div key={name} className="filter-control"><SemanticControl field={field} value={selected} choices={[{value:"__all",label:`Any ${field.ui!.label.toLowerCase()}`},...options.map(option=>({value:"value:"+option.value,label:option.label}))]} change={next=>apply({[name]:next==="__all"?null:options.find(option=>"value:"+option.value===next)?.value})}/></div>;

      })}
      {clearFilters && active && <Button variant="ghost" size="sm" onClick={() => { clearTimeout(timer.current); reset(); }}>Clear filters</Button>}
      {actions}
    </div>
  </div>;
}
