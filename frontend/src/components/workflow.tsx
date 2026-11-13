import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ArrowLeft, ListFilter, Search, X } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  return <div className="workflow-field"><label htmlFor={id}>{label}</label>{cloneElement(children, { id })}</div>;
}

export function Choice({ label, value, options, onChange, disabled }: {
  label: string; value: string; options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void; disabled?: boolean;
}) {
  const id = useId();
  return <div className="workflow-field">
    <label htmlFor={id}>{label}</label>
    <Select value={value} onValueChange={(next) => { if (next !== null) onChange(next); }} disabled={disabled}>
      <SelectTrigger id={id} className="w-full"><SelectValue>{options.find((item) => item.value === value)?.label ?? label}</SelectValue></SelectTrigger>
      <SelectContent>{options.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}

export function WorkflowHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="workflow-heading">
    <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {actions && <div className="workflow-actions">{actions}</div>}
  </header>;
}

export function WorkflowLink({ to, children, back = false }: { to: string; children: ReactNode; back?: boolean }) {
  const { hash } = useLocation();
  return <Link to={to + hash} className={buttonVariants({ variant: back ? "ghost" : "default" }) + (back ? " back-link" : "")}>
    {back && <ArrowLeft data-icon="inline-start" aria-hidden="true" />}{children}
  </Link>;
}

export function FormError({ message }: { message: string }) {
  return message ? <p role="alert" className="workflow-error">{message}</p> : null;
}

export function Status({ value, children }: { value: string; children: ReactNode }) {
  return <Badge variant="outline" className="workflow-status" data-status={value}>{children}</Badge>;
}

export function DirectoryFilters({ searchLabel, filterLabel, options, filterKey = "status", actions }: {
  searchLabel: string; filterLabel: string; options: ReadonlyArray<{ value: string; label: string }>; filterKey?: string; actions?: ReactNode;
}) {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(search);
  const searchTerm = query.get("q") ?? "";
  const [draft, setDraft] = useState(searchTerm);
  useEffect(() => setDraft(searchTerm), [searchTerm]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const activeFilter = options.find(({ value }) => value === query.get(filterKey))?.value ?? "all";
  function update(key: string, value: string) {
    if (value && value !== "all") query.set(key, value);
    else query.delete(key);
    navigate({ pathname, search: query.toString(), hash }, { replace: true });
  }
  return <div className="directory-toolbar">
    <form className="talent-search" role="search" onSubmit={(event) => { event.preventDefault(); clearTimeout(timer.current); update("q", draft.trim()); }}>
      <Search size={17} aria-hidden="true" />
      <Input aria-label={searchLabel} placeholder={searchLabel + "…"} maxLength={120} value={draft} onChange={(event) => {
        const value = event.target.value;
        setDraft(value);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => update("q", value.trim()), 220);
      }} />
      {draft && <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear search" onClick={() => {
        clearTimeout(timer.current); setDraft(""); update("q", "");
      }}><X aria-hidden="true" /></Button>}
    </form>
    <div className="filter-row">
      <ListFilter size={16} className="filter-glyph" aria-hidden="true" />
      <Select value={activeFilter} onValueChange={(value) => { clearTimeout(timer.current); if (value) { query.set("q", draft.trim()); update(filterKey, value); } }}>
        <SelectTrigger aria-label={filterLabel} className="filter-control w-auto min-w-28">
          <SelectValue>{options.find(({ value }) => value === activeFilter)?.label ?? filterLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent><SelectItem value="all">Any {filterLabel.toLowerCase()}</SelectItem>
          {options.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {actions}
    </div>
  </div>;
}

export const inputText = (form: FormData, name: string) => String(form.get(name) ?? "");
export const formatDate = (timestamp: number) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
