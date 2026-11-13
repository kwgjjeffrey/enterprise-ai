import { beginFilter, filterApplied } from "../lib/performance";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ListFilter, Search, X } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import type { FieldSchema } from "../lib/pages/schema";
import type { PageControls } from "../lib/pages/use-page";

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
export function PageFilters({ controls, sources = {}, actions, clearFilters = false }: {
  controls: PageControls; sources?: Record<string, string[]>; actions?: ReactNode; clearFilters?: boolean;
}) {
  const { view, params, query, change, reset } = controls;
  const fields = Object.entries(view.params.properties);
  const search = fields.find(([, field]) => field.ui?.widget === "search");
  const searchValue = search ? String(params[search[0]] ?? "") : "";
  const [draft, setDraft] = useState(searchValue);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const current = useRef(controls);
  current.current = controls;
  const queryKey = query.toString();
  useEffect(() => { clearTimeout(timer.current); setDraft(searchValue); }, [queryKey, searchValue, controls.revision]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    function focus(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || !(event.target instanceof Element)
        || event.target.closest("input, textarea, select, [contenteditable=true]")) return;
      event.preventDefault(); input.current?.focus();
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
    {search && <form className="talent-search" role="search" onSubmit={(event) => { event.preventDefault(); apply({}); }}>
      <Search size={17} aria-hidden="true" />
      <Input ref={input} aria-label={search[1].ui!.label} placeholder={search[1].ui!.placeholder} maxLength={search[1].maxLength}
        value={draft} onChange={(event) => {
          beginFilter(true);
          const value = event.target.value;
          setDraft(value); clearTimeout(timer.current);
          timer.current = setTimeout(() => { filterApplied(); current.current.change({ [search[0]]: value.trim() }); }, 220);
        }} />
      {draft ? <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear search" onClick={() => { setDraft(""); apply({ [search[0]]: "" }); }}><X aria-hidden="true" /></Button> : <kbd aria-hidden="true">/</kbd>}
    </form>}
    <div className="filter-row">
      <ListFilter size={16} className="filter-glyph" aria-hidden="true" />
      {fields.filter(([, field]) => field.ui?.widget === "select").map(([name, field]) => {
        const options = fieldOptions(field, params[name], sources);
        const value = params[name];
        const selected = value === null || value === "" ? "__all" : "value:" + value;
        return <Select key={name} value={selected} onValueChange={(next) => {
          if (next !== null) apply({ [name]: next === "__all" ? null : options.find((option) => "value:" + option.value === next)?.value });
        }}>
          <SelectTrigger aria-label={field.ui!.label} className="filter-control w-auto min-w-28">
            <SelectValue>{options.find((option) => option.value === value)?.label ?? field.ui!.label}</SelectValue>
          </SelectTrigger>
          <SelectContent><SelectGroup>
            <SelectItem value="__all">Any {field.ui!.label.toLowerCase()}</SelectItem>
            {options.map((option) => <SelectItem key={option.value} value={"value:" + option.value}>{option.label}</SelectItem>)}
          </SelectGroup></SelectContent>
        </Select>;
      })}
      {clearFilters && active && <Button variant="ghost" size="sm" onClick={() => { clearTimeout(timer.current); reset(); }}>Clear filters</Button>}
      {actions}
    </div>
  </div>;
}
