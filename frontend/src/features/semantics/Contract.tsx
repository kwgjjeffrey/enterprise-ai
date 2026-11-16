import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
type Definition = Record<string, unknown>;
function object(value: unknown): Definition { return value && typeof value === "object" && !Array.isArray(value) ? value as Definition : {}; }
function description(value: unknown): string { return typeof value === "string" ? value : String(object(value).description ?? ""); }

function Fields({ title, fields, required = [] }: { title: string; fields: Definition; required?: unknown[] }) {
  if (!Object.keys(fields).length) return null;
  return <section className="semantic-contract"><h3>{title}</h3><Table aria-label={title}><TableHeader><TableRow><TableHead>Field</TableHead><TableHead>Meaning</TableHead></TableRow></TableHeader><TableBody>
    {Object.entries(fields).map(([name, value]) => {
      const field = object(value);
      const choices = Array.isArray(field.values) ? field.values.map(item => { const choice = object(item); return `${choice.value}${choice.description ? " · " + choice.description : ""}`; })
        : Array.isArray(field.enum) ? field.enum.map(String) : [];
      return <TableRow key={name}><TableCell><code>{name}</code>{required.includes(name) && <small>Required</small>}</TableCell><TableCell>{description(value) || "—"}
        {field.type !== undefined && <small>{Array.isArray(field.type) ? field.type.join(" / ") : String(field.type)}</small>}
        {choices.length > 0 && <small>{choices.join("; ")}</small>}
      </TableCell></TableRow>;
    })}</TableBody></Table></section>;
}
function schemaFields(value: unknown, prefix = ""): Definition {
  const schema = object(value), fields: Definition = {};
  for (const [name, field] of Object.entries(object(schema.properties))) {
    const path = prefix + name;
    fields[path] = field;
    const node = object(field);
    Object.assign(fields, schemaFields(node.properties ? node : node.items, path + (node.items ? "[]." : ".")));
  }
  return fields;
}
export function Contract({ document }: { document: Definition }) {
  if (document.type === "function") {
    const input = object(document.inputSchema), output = object(document.outputSchema);
    const returns = schemaFields(output);
    return <><Fields title="Inputs" fields={schemaFields(input)} required={Array.isArray(input.required) ? input.required : []} />
      {Object.keys(returns).length ? <Fields title="Returns" fields={returns} /> : <section className="semantic-contract"><h3>Returns</h3><p>{description(output) || (Array.isArray(output.type) ? output.type.join(" / ") : String(output.type ?? "Response"))}</p></section>}</>;
  }
  return <><Fields title="Parameters" fields={object(document.params)} required={Array.isArray(document.requires) ? document.requires : []} />
    <Fields title="Returns" fields={object(document.returns)} /><Fields title="Actions" fields={object(document.actions)} />
    {Object.entries(object(document.sections)).map(([name, part]) => { const section = object(part); return <section key={name} className="semantic-contract"><h3>{name}</h3><p>{description(section)}</p>
      <Fields title={`${name} parameters`} fields={object(section.params)} /><Fields title={`${name} returns`} fields={object(section.returns)} /><Fields title={`${name} actions`} fields={object(section.actions)} />
    </section>; })}</>;
}
