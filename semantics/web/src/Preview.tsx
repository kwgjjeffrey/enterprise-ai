import React from 'react'
import { Accordion } from './components/omni/navigation'
import type { ReactNode } from 'react'

export type Definition = Record<string, any>
const text = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value)
export function Code({ value }: { value: unknown }) { return <pre className="code-block"><code>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</code></pre> }
function Section({ title, children }: { title: string; children: ReactNode }) { return <section className="preview-section"><h2>{title}</h2>{children}</section> }

/** Business field maps intentionally have no JSON Schema validation boilerplate. */
function BusinessFields({fields,input=false,needed=[]}:{fields?:Definition;input?:boolean;needed?:string[]}) {
  if(!fields||!Object.keys(fields).length)return <p className="muted">None.</p>
  return <div className="business-fields">{Object.entries(fields).map(([name,field]:[string,Definition])=><div className="business-field" key={name}>
    <div className="field-heading"><code>{name}</code>{field.type&&<span className="type-label">{text(field.type)}{field.nullable?' · nullable':''}</span>}{input&&needed.includes(name)&&<span className="required-label">Required</span>}</div>
    <p>{typeof field==='string'?field:field.description}</p>
    {field.reference&&<p className="field-detail">References <a href={`/?asset=${encodeURIComponent(String(field.reference).split('#')[0])}`}>{field.reference}</a></p>}
    {field.choices&&<p className="field-detail">{field.choices}</p>}
    {field.source&&<p className="field-detail">Available choices: <code>{field.source}</code></p>}
    {field.format&&<p className="field-detail">Value format: {field.format}</p>}
    {field.unit&&<p className="field-detail">Unit: {field.unit}</p>}
    {field.range&&<p className="field-detail">Range: {field.range.min??'Unbounded'} – {field.range.max??'Unbounded'}</p>}
    {field.clearing&&<p className="field-detail">Clearing: {field.clearing}</p>}
    {field.values?.length>0&&<ul className="semantic-values" aria-label={`${name} values`}>{field.values.map((choice:Definition)=><li key={String(choice.value)}><code>{text(choice.value)}</code><span>{choice.description??choice.label}</span></li>)}</ul>}
    {field.suggestions?.length>0&&<p className="field-detail">Suggestions: {field.suggestions.map((choice:Definition)=>choice.label).join(', ')}. Other valid values are accepted.</p>}
    {field.fields&&<Accordion items={[{value:name,title:'Fields',content:<BusinessFields fields={field.fields}/>}]}/>}
    {field.items&&<Accordion items={[{value:name,title:'Each item',content:field.items.fields?<BusinessFields fields={field.items.fields}/>:<p className="field-detail">{text(field.items.type)} · {field.items.description}</p>}]}/>}
  </div>)}</div>
}

function BusinessPage({document:doc}:{document:Definition}) {
 if(doc.views)return <Section title="Page views"><div className="page-view-links">{doc.views.map((view:Definition)=><a key={view.view} href={`/?asset=${encodeURIComponent(view.asset)}`}><code>{view.view}</code><span>{view.asset}.yaml</span></a>)}</div></Section>;
 return <>
  {doc.page&&<p className="semantic-intro">View <code>{doc.view}</code> of <a href={`/?asset=${encodeURIComponent(doc.page)}`}>{doc.page}</a></p>}
  {doc.params&&<Section title="Parameters"><BusinessFields fields={doc.params} input needed={doc.requires??[]}/></Section>}
  {doc.rules?.length>0&&<Section title="Business rules"><ul className="semantic-rules">{doc.rules.map((rule:string)=><li key={rule}>{rule}</li>)}</ul></Section>}
  {doc.returns&&<Section title="Reads"><BusinessFields fields={doc.returns}/></Section>}
  {doc.forms&&<Section title="Forms"><div className="page-view-links">{doc.forms.map((form:Definition)=><a key={form.asset_path} href={`/?asset=${encodeURIComponent(form.asset_path)}`}>{form.description}</a>)}</div></Section>}
  {doc.sections&&<Section title="Sections"><Accordion items={Object.entries(doc.sections).map(([name,part])=>({value:name,title:<code>{name}</code>,content:<><p>{(part as Definition).description}</p><BusinessPage document={part as Definition}/></>}))}/></Section>}
  {doc.actions&&<Section title="Actions"><Accordion items={(Object.entries(doc.actions)as[string,Definition][]).map(([name,action])=>({value:name,title:<code>{name}</code>,content:<div className="view-definition"><p>{action.description}</p>
   {action.params&&<><h3>Parameters</h3><BusinessFields fields={action.params}/></>}
   {action.requires?.length>0&&<p className="field-detail">Required before execution: {action.requires.join(', ')}.</p>}
   {action.rules?.length>0&&<ul className="semantic-rules">{action.rules.map((rule:string)=><li key={rule}>{rule}</li>)}</ul>}
   {action.draft&&<><h3>Additional draft information</h3><BusinessFields fields={action.draft}/></>}
   <h3>Returns after execution</h3><BusinessFields fields={action.returns}/>
  </div>}))}/></Section>}
 </>;
}

/** Read-only schema projection; no execution, sample writes or second editable state. */
function LegacySchema({ schema, depth = 0, input = false }: { schema?: Definition; depth?: number; input?: boolean }) {
  if (!schema || typeof schema !== 'object') return <p className="muted">No schema declared.</p>
  const properties = Object.entries(schema.properties ?? {}) as [string, Definition][]
  if (!properties.length || depth >= 6) return <Code value={schema}/>
  return <div className="schema-fields">
    {schema.description && <p className="muted">{schema.description}</p>}
    {properties.map(([name, field]) => <div className="schema-field" key={name}>
      <div className="field-heading"><code>{name}</code><span className="type-label">{text(field.type ?? field.$ref ?? 'any')}</span>{input && schema.required?.includes(name) && <span className="required-label">required</span>}</div>
      {field.description && <p>{typeof field==='string'?field:field.description}</p>}
      {Object.entries(field).filter(([key]) => !['type', 'description', 'properties', 'items', 'required'].includes(key)).map(([key, value]) => <div className="constraint" key={key}><span>{key}</span><code>{text(value)}</code></div>)}
      {(field.properties || field.items) && <Accordion items={[{value: name, title: field.items ? 'Item schema' : 'Nested fields', content: <LegacySchema schema={field.items ?? field} depth={depth + 1}/>}]} />}
    </div>)}
    {Object.entries(schema).filter(([key]) => !['properties', 'type', 'description', 'required'].includes(key)).map(([key, value]) => <div className="constraint" key={key}><span>{key}</span><code>{text(value)}</code></div>)}
  </div>
}

export function Preview({ document: doc }: { document: Definition }) {
  const views = Array.isArray(doc.views) ? doc.views as Definition[] : []
  const columns = Array.isArray(doc.columns) ? doc.columns as Definition[] : []
  const remaining = Object.fromEntries(Object.entries(doc).filter(([k]) => !['asset_path', 'type', 'display_name', 'description', 'views', 'columns', 'inputSchema', 'outputSchema', 'invocation', 'default_view', 'schema_version', 'usage', 'page', 'view', 'params', 'requires', 'returns', 'actions', 'rules', 'sections', 'forms', 'parent'].includes(k)))
  return <div className="rendered-preview">
    {doc.type === 'page' && ![3,4].includes(doc.schema_version) && <Section title={`Views · ${views.length}`}>
      {doc.default_view && <p className="muted">Default view: <code>{doc.default_view}</code></p>}
      <Accordion defaultOpen={views.length ? [String(views.find(v => v.view === doc.default_view)?.view ?? views[0].view)] : []} items={views.map(view => ({
        value: String(view.view), title: <span className="view-title"><code>{view.view}</code>{view.view === doc.default_view && <span className="mini-label">default</span>}</span>,
        content: <div className="view-definition">{view.description && <p>{view.description}</p>}<h3>Parameters</h3><LegacySchema schema={view.params}/><h3>Returns</h3><LegacySchema schema={view.returns}/>{Object.keys(view).some(k => !['view', 'description', 'params', 'returns'].includes(k)) && <Code value={Object.fromEntries(Object.entries(view).filter(([k]) => !['view', 'description', 'params', 'returns'].includes(k)))}/>}</div>,
      }))}/>
    </Section>}
    {doc.type === 'page' && [3,4].includes(doc.schema_version) && <BusinessPage document={doc}/>}
    {doc.type === 'function' && <><Section title="Input schema"><LegacySchema schema={doc.inputSchema} input/></Section><Section title="Output schema"><LegacySchema schema={doc.outputSchema}/></Section></>}
    {doc.type === 'table' && <Section title={`Columns · ${columns.length}`}><div className="column-list">{columns.map(column => <div className="column-row" key={column.name}><div className="field-heading"><code>{column.name}</code><span className="type-label">{text(column.type)}</span></div><p className="muted">{column.description}</p>{Object.keys(column).some(k => !['name', 'type', 'description'].includes(k)) && <Code value={Object.fromEntries(Object.entries(column).filter(([k]) => !['name', 'type', 'description'].includes(k)))}/>}</div>)}</div></Section>}
    <Accordion items={[{value:'invocation',title:'Invocation',content:<div className="invocation-summary">{doc.invocation?.method && <span className="method-label">{doc.invocation.method}</span>}<code>{doc.invocation?.route ?? doc.invocation?.path ?? doc.invocation?.endpoint ?? doc.invocation?.kind}</code><Code value={doc.invocation}/></div>}]} />
    {!!Object.keys(remaining).length && <Section title="Additional metadata"><Code value={remaining}/></Section>}
  </div>
}
