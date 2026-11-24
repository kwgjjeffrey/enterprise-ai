import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import { useEffect, useState, type FormEvent } from 'react'
import { Button, Field, Input, Textarea } from '@/components/omni/ui'
import { Tabs } from '@/components/omni/navigation'
import {request as atsRequest, useApi} from '@/lib/api'
import { PrincipalSelect, type Principals } from './PrincipalSelect'
import './access.css'

type Grant = { resource: string; users: string[]; roles: string[]; row_sql: string | null }
type Role = { id: string; rules: string; users: string[] }
type Policy = { grants: Grant[]; roles: Role[]; resources: string[]; subjects: string[]; tables: string[] }
type Request = <T>(path: string, options?: RequestInit) => Promise<T>

export const permissionRequest: Request = (path, options) => atsRequest(`/api/semantics${path}`, {...options, invalidate: false, headers: {'Content-Type': 'application/json', ...options?.headers}, parseJson: text => text ? JSON.parse(text) : undefined})

const ids = (value: string) => [...new Set(value.split(/\s+/).filter(Boolean))]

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
    {principals.loading && <WorkspaceSkeleton label="Loading users and roles" variant="form"/>}
    {principals.error && <div role="alert">{principals.error} <Button variant="secondary" onClick={principals.retry}>Retry</Button></div>}
    {principals.data && <PrincipalSelect options={principals.data} users={users} roles={roles} disabled={pending}
      onChange={(nextUsers, nextRoles) => { setUsers(nextUsers); setRoles(nextRoles) }}/>}
    {(permissionCte !== undefined || cte) && <section aria-label="Permission CTE">
      <h2>Permission CTE</h2>
      {cte ? <pre className="semantic-definition">{cte}</pre> : <p>No permission CTE configured.</p>}
    </section>}
    <Button type="submit" disabled={pending || !principals.data}>Save permissions</Button>{feedback}
  </form>
}

function RoleForm({role, policy, request, reload}: {role?: Role; policy: Policy; request: Request; reload: () => Promise<void>}) {
  const [id, setId] = useState(role?.id ?? '')
  const [rules, setRules] = useState(role?.rules ?? '')
  const [users, setUsers] = useState(role?.users.join('\n') ?? '')
  const [resources, setResources] = useState(policy.grants.filter(grant => role && grant.roles.includes(role.id)).map(grant => grant.resource).join('\n'))
  const {save, pending, feedback} = useSave(request, reload)
  return <form className="access-form" onSubmit={event => void save(event, '/access/roles', {id, rules: rules.trim(), users: ids(users), resources: ids(resources)})}>
    <Field id="role-id" label="Role ID"><Input id="role-id" value={id} disabled={!!role} onChange={e => setId(e.target.value)} required/></Field>
    <Field id="role-users" label="User IDs"><Textarea id="role-users" value={users} onChange={e => setUsers(e.target.value)}/></Field>
    <Field id="role-rule" label="CEL membership rule"><Textarea id="role-rule" value={rules} onChange={e => setRules(e.target.value)}/></Field>
    <Field id="role-assets" label="Semantic resource IDs"><Textarea id="role-assets" value={resources} onChange={e => setResources(e.target.value)}/></Field>
    <Button type="submit" disabled={pending}>Save role</Button>{feedback}
  </form>
}

function Audit({subjects, request}: {subjects: string[]; request: Request}) {
  const [subject, setSubject] = useState('')
  const [result, setResult] = useState<{user_id: string; resources: Record<string, string[]> | null}>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  async function lookup(event: FormEvent) {
    event.preventDefault()
    setError(''); setResult(undefined); setPending(true)
    try { setResult(await request(`/access/users/${encodeURIComponent(subject.trim())}`)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to load resources.') }
    finally { setPending(false) }
  }
  return <div className="access-audit">
    <form className="access-form" onSubmit={event => void lookup(event)}>
      <Field id="audit-user" label="User ID"><Input id="audit-user" value={subject} onChange={e => setSubject(e.target.value)} required/></Field>
      <Button type="submit" disabled={pending}>Look up resources</Button>
    </form>
    {subjects.length > 0 && <ul aria-label="Users with cached resources">{subjects.map(user => <li key={user}><Button variant="ghost" onClick={() => setSubject(user)}>{user}</Button></li>)}</ul>}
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
      permissionCte={policy.tables.includes(resource) ? null : undefined} request={request} reload={reload}/></section>}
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
        {selected !== undefined && <RoleForm key={selected} role={policy.roles.find(role => role.id === selected)} policy={policy} request={request} reload={reload}/>}
      </div>},
      {value: 'assets', label: 'Assets', content: <ResourceEditor policy={policy} request={request} reload={reload}/>},
      {value: 'users', label: 'User resources', content: <Audit subjects={policy.subjects} request={request}/>},
    ]}/>
  </section>
}
