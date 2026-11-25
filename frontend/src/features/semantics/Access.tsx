import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import { useEffect, useState, type FormEvent } from 'react'
import { Button, Field, Input, Textarea } from '@/components/omni/ui'
import { Tabs } from '@/components/omni/navigation'
import {request as atsRequest, useApi} from '@/lib/api'
import { AccessSelect, PrincipalSelect, type Principals } from './PrincipalSelect'
import './access.css'

type Grant = { resource: string; users: string[]; roles: string[]; row_sql: string | null }
type Role = { id: string; rules: string; users: string[] }
type Policy = { grants: Grant[]; roles: Role[]; resources: string[]; subjects: string[] }
type Request = <T>(path: string, options?: RequestInit) => Promise<T>

export const permissionRequest: Request = (path, options) => atsRequest(`/api/semantics${path}`, {...options, invalidate: false, headers: {'Content-Type': 'application/json', ...options?.headers}, parseJson: text => text ? JSON.parse(text) : undefined})

function PrincipalDirectoryStatus({directory}: {directory: ReturnType<typeof useApi<Principals>>}) {
  if (directory.error) return <div role="alert">{directory.error} <Button type="button" variant="secondary" onClick={directory.retry}>Retry</Button></div>
  if (directory.loading) return <WorkspaceSkeleton label="Loading users and roles" variant="form"/>
  return null
}

function usePolicy(request: Request) {
  const [policy, setPolicy] = useState<Policy>()
  const [error, setError] = useState('')
  const reload = async () => setPolicy(await request<Policy>('/access'))
  useEffect(() => { void reload().catch(e => setError(e.message)) }, [request])
  return {policy, error, reload}
}

function useSave(request: Request, reload: () => Promise<void>) {
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function save(event: FormEvent, path: string, data: object) {
    event.preventDefault()
    setError(''); setStatus(''); setPending(true)
    try {
      await request(path, { method: 'PUT', body: JSON.stringify(data) })
      await reload()
      setStatus('Saved.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save permissions.')
    } finally { setPending(false) }
  }
  return { save, pending, feedback: error ? <p role="alert">{error}</p> : <p role="status">{status}</p> }
}

export function AssetAccess({resource, permissionCte, request, onSaved}: {resource: string; permissionCte?: string | null; request: Request; onSaved: () => void}) {
  const [grant, setGrant] = useState<Grant | null>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (resource.startsWith("users/")) return
    const controller = new AbortController()
    request<Grant | null>(`/access/grants?${new URLSearchParams({resource})}`, {signal: controller.signal})
      .then(setGrant).catch(error => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [request, resource])
  if (resource.startsWith("users/")) return null
  if (error) return <p role="alert">{error}</p>
  if (grant === undefined) return <WorkspaceSkeleton label="Loading permissions" variant="form"/>
  return <GrantForm key={resource} initial={grant ?? {resource, users: [], roles: [], row_sql: null}} permissionCte={permissionCte}
    request={request} reload={async () => { onSaved() }}/>

}

function GrantForm({initial, permissionCte, request, reload}: {initial: Grant; permissionCte?: string | null; request: Request; reload: () => Promise<void>}) {
  const [users, setUsers] = useState(initial.users)
  const [roles, setRoles] = useState(initial.roles)
  const principals = useApi<Principals>('/api/semantics/access/principals')
  const {save, pending, feedback} = useSave(request, reload)
  const cte = permissionCte ?? initial.row_sql
  return <form className="access-form" onSubmit={event => {
    if (pending || !principals.data) { event.preventDefault(); return }
    void save(event, '/access/grants', {resource: initial.resource, users, roles})
  }}>
    <PrincipalDirectoryStatus directory={principals}/>
    {principals.data && <PrincipalSelect options={principals.data} users={users} roles={roles} disabled={pending}
      onChange={(nextUsers, nextRoles) => { setUsers(nextUsers); setRoles(nextRoles) }}/>}
    {(permissionCte !== undefined || cte) && <section aria-label="Permission CTE">
      <h2>Permission CTE</h2>
      {cte ? <pre className="semantic-definition">{cte}</pre> : <p>No permission CTE configured.</p>}
    </section>}
    <Button type="submit" disabled={pending || !principals.data}>Save permissions</Button>{feedback}
  </form>
}

function RoleForm({role, policy, request, reload, onSaved}: {
  role?: Role; policy: Policy; request: Request; reload: () => Promise<void>; onSaved: (id: string) => void
}) {
  const [name, setName] = useState(role?.id ?? '')
  const [rules, setRules] = useState(role?.rules ?? '')
  const [users, setUsers] = useState(role?.users ?? [])
  const [resources, setResources] = useState(policy.grants.filter(grant => role && grant.roles.includes(role.id)).map(grant => grant.resource))
  const principals = useApi<Principals>('/api/semantics/access/principals')
  const id = role?.id ?? name.trim().replace(/\s+/g, '-')
  const duplicate = !role && policy.roles.some(existing => existing.id === id)
  const {save, pending, feedback} = useSave(request, async () => { await reload(); onSaved(id) })
  const resourceChoices = new Map([...new Set([...policy.resources, ...resources])].map(path => [path, path.split('/').at(-1) ?? path]))
  const ready = !pending && !!principals.data && !!id && !duplicate
  return <form className="access-form" onSubmit={event => {
    if (!ready) { event.preventDefault(); return }
    void save(event, '/access/roles', {id, rules: rules.trim(), users, resources})
  }}>
    <Field id="role-name" label="Role name"><Input id="role-name" value={name} disabled={pending || !!role}
      onChange={e => setName(e.target.value)} pattern={role ? undefined : '[a-zA-Z0-9._\\- ]+'} required/></Field>
    {duplicate && <p role="alert">A role with this name already exists.</p>}
    <PrincipalDirectoryStatus directory={principals}/>
    {principals.data && <AccessSelect title="Members" placeholder="Search people by name" empty="No matching people."
      choices={new Map(principals.data.users.map(user => [user.id, user.label]))} selected={users} disabled={pending}
      detail={key => `User · ${key}`} onChange={setUsers}/>}
    <Field id="role-rule" label="CEL membership rule"><Textarea id="role-rule" value={rules} disabled={pending} onChange={e => setRules(e.target.value)}/></Field>
    <AccessSelect title="Semantic resources" placeholder="Search assets or catalogs" empty="No matching resources."
      choices={resourceChoices} selected={resources} disabled={pending} detail={key => `Resource · ${key}`} onChange={setResources}/>
    <Button type="submit" disabled={!ready}>Save role</Button>{feedback}
  </form>
}

function Audit({subjects, request}: {subjects: string[]; request: Request}) {
  const principals = useApi<Principals>('/api/semantics/access/principals')
  const [subject, setSubject] = useState('')
  const [result, setResult] = useState<{user_id: string; resources: Record<string, string[]> | null}>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function lookup(event: FormEvent) {
    event.preventDefault()
    if (!subject || pending) return
    setError(''); setResult(undefined); setPending(true)
    try { setResult(await request(`/access/users/${encodeURIComponent(subject.trim())}`)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to load resources.') }
    finally { setPending(false) }
  }
  return <div className="access-audit">
    <form className="access-form" onSubmit={event => void lookup(event)}>
      <PrincipalDirectoryStatus directory={principals}/>
      {principals.data && <AccessSelect single title="User" placeholder="Search people by name" empty="No matching people."
        choices={new Map([...subjects.map(user => [user, user] as const), ...principals.data.users.map(user => [user.id, user.label] as const)])}
        selected={subject ? [subject] : []} disabled={pending} detail={key => `User · ${key}`}
        onChange={keys => { setSubject(keys[0] ?? ''); setResult(undefined); setError('') }}/>}
      <Button type="submit" disabled={pending || !subject}>Look up resources</Button>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && <section aria-label="Cached resources">
      <h2>{result.user_id}</h2>
      {result.resources ? Object.entries(result.resources).map(([key, entries]) => <section key={key}><h3>{key}</h3>
        {entries.length ? <ul>{entries.map(entry => <li key={entry}><code>{entry}</code></li>)}</ul> : <p>No resources.</p>}
      </section>) : <p>No cached resources for this user.</p>}
    </section>}
  </div>
}

function ResourceEditor({policy, request, reload}: {policy: Policy; request: Request; reload: () => Promise<void>}) {
  const [query, setQuery] = useState('')
  const [resource, setResource] = useState('')
  const grant = policy.grants.find(item => item.resource === resource)
  const matches = policy.resources.filter(item => item.toLowerCase().includes(query.toLowerCase()))
  return <div className="role-editor">
    <section>
      <Field id="access-resource-search" label="Search resources"><Input id="access-resource-search" value={query} onChange={event => setQuery(event.target.value)}/></Field>
      <ul aria-label="Semantic resources">{matches.map(item => <li key={item}>
        <Button variant="ghost" aria-pressed={item === resource} onClick={() => setResource(item)}>{item}</Button>
      </li>)}</ul>
    </section>
    {resource && <section><h2>{resource}</h2><GrantForm key={resource} initial={grant ?? {resource, users: [], roles: [], row_sql: null}}
      request={request} reload={reload}/></section>}
  </div>
}

export function AccessCenter({request}: {request: Request}) {
  const {policy, error, reload} = usePolicy(request)
  const [tab, setTab] = useState('roles')
  const [selected, setSelected] = useState<string>()
  if (error) return <p role="alert">{error}</p>
  if (!policy) return <WorkspaceSkeleton label="Loading permissions" variant="form"/>
  return <section className="access-center">
    <h1>Permission Center</h1>
    <Tabs label="Permission Center" value={tab} onChange={setTab} items={[
      {value: 'roles', label: 'Roles', content: <div className="role-editor">
        <ul aria-label="Roles">
          <li><Button variant="secondary" onClick={() => setSelected('')}>New role</Button></li>
          {policy.roles.map(role => <li key={role.id}><Button variant="ghost" aria-pressed={selected === role.id} onClick={() => setSelected(role.id)}>{role.id}</Button></li>)}
        </ul>
        {selected !== undefined && <RoleForm key={selected} role={policy.roles.find(role => role.id === selected)} policy={policy} request={request} reload={reload} onSaved={setSelected}/>}
      </div>},
      {value: 'assets', label: 'Assets', content: <ResourceEditor policy={policy} request={request} reload={reload}/>},
      {value: 'users', label: 'User resources', content: <Audit subjects={policy.subjects} request={request}/>},
    ]}/>
  </section>
}
