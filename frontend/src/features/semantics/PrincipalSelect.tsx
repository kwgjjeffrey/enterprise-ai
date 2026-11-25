import { useRef } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { Check, ChevronDown, X } from 'lucide-react';

export type Principals = { users: { id: string; label: string }[]; roles: string[] };

type Props = {
  options: Principals;
  users: string[];
  roles: string[];
  disabled: boolean;
  onChange: (users: string[], roles: string[]) => void;
};

// Omni's fixed multiselect has no search, and its searchable variant requires an
// Omni function source. Base UI handles keyboard, focus, filtering and selection
// for this mixed ATS directory. The form stores only typed user and role IDs.
export function PrincipalSelect({ options, users, roles, disabled, onChange }: Props) {
  const selected = [...users.map(id => `user:${id}`), ...roles.map(id => `role:${id}`)];
  const choices = new Map<string, string>([
    ...options.users.map(({ id, label }) => [`user:${id}`, label] as const),
    ...options.roles.map(id => [`role:${id}`, id] as const),
  ]);
  for (const key of selected) if (!choices.has(key)) choices.set(key, key.slice(5));
  const kind = (key: string) => key.startsWith('user:') ? 'User' : 'Role';
  return <AccessSelect title="Users and roles" placeholder="Search users or roles" empty="No matching users or roles."
    choices={choices} selected={selected} disabled={disabled} detail={key => `${kind(key)} · ${key.slice(5)}`}
    onChange={value => onChange(
      value.filter(key => key.startsWith('user:')).map(key => key.slice(5)),
      value.filter(key => key.startsWith('role:')).map(key => key.slice(5)),
    )}/>;
}

export function AccessSelect({title, placeholder, empty, choices, selected, disabled, detail, onChange, single = false}: {
  title: string;
  placeholder: string;
  empty: string;
  choices: Map<string, string>;
  selected: string[];
  disabled: boolean;
  detail: (key: string) => string;
  onChange: (keys: string[]) => void;
  single?: boolean;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const label = (key: string) => choices.get(key) ?? key;
  return <Combobox.Root multiple={!single} disabled={disabled} items={[...choices.keys()]} value={single ? selected[0] ?? null : selected}
    itemToStringLabel={key => label(key)} filter={(key, query) => `${label(key)} ${detail(key)}`.toLowerCase().includes(query.toLowerCase())}
    onValueChange={value => onChange(Array.isArray(value) ? value : value == null ? [] : [value])}>
    <Combobox.Label className="text-sm font-medium">{title}</Combobox.Label>
    <div ref={anchor} className="flex min-w-0 flex-wrap items-center gap-1 rounded-md border border-input bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring">
      {!single && <Combobox.Chips className="contents">{selected.map(key => <Combobox.Chip key={key} className="inline-flex max-w-full items-center gap-1 rounded bg-muted px-2 py-1 text-sm">
        <span className="truncate">{label(key)}</span>
        <Combobox.ChipRemove aria-label={`Remove ${detail(key).split(" · ")[0].toLowerCase()} ${label(key)}`} className="rounded p-0.5 hover:bg-accent"><X size={14}/></Combobox.ChipRemove>
      </Combobox.Chip>)}</Combobox.Chips>}
      <Combobox.Input aria-label={title} placeholder={placeholder} className="min-w-24 flex-1 bg-transparent px-2 py-1 text-sm outline-none"/>
      <Combobox.Trigger aria-label={`Show ${title.toLowerCase()}`} className="rounded p-1 hover:bg-accent"><ChevronDown size={16}/></Combobox.Trigger>
    </div>
    <Combobox.Portal>
      <Combobox.Positioner anchor={anchor} sideOffset={4} className="z-50 w-[var(--anchor-width)] max-w-[calc(100vw-1rem)]">
        <Combobox.Popup className="rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <Combobox.Empty className="p-2 text-sm text-muted-foreground">{empty}</Combobox.Empty>
          <Combobox.List className="max-h-64 overflow-y-auto">{(key: string) =>
            <Combobox.Item key={key} value={key} className="flex cursor-default items-center gap-2 rounded p-2 text-sm data-highlighted:bg-accent">
              <span className="min-w-0 flex-1"><span className="block truncate">{label(key)}</span>
                <span className="block truncate text-xs text-muted-foreground">{detail(key)}</span></span>
              <Combobox.ItemIndicator><Check size={16}/></Combobox.ItemIndicator>
            </Combobox.Item>}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  </Combobox.Root>;
}
