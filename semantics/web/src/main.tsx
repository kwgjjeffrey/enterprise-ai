import { useCallback, useEffect, useMemo, useRef, useState, type Key } from 'react'
import { createRoot } from 'react-dom/client'
import Tree from '@rc-component/tree'
import { Braces, ChevronRight, Code2, FileCode2, Folder, FolderOpen, Layers3, LogOut, RefreshCw, Search, ShieldCheck, X } from 'lucide-react'
import { Button, Input } from './components/omni/ui'
import { Tabs } from './components/omni/navigation'
import { ancestors, filterAssets, resourceTree, type AssetEntry, type ResourceNode } from './catalog'
import { AccessCenter, AssetAccess } from './Access'
import { Code, Preview, type Definition } from './Preview'
import '@rc-component/tree/assets/index.css'
import './styles.css'

type Session = { subject: string; expires_at: number; access_admin: boolean }
type Catalog = { assets: AssetEntry[]; revision: string }
type Selection = { path: string; mode: string }
const selection = (): Selection => ({ path: new URL(location.href).searchParams.get('asset') ?? '', mode: new URL(location.href).searchParams.get('mode') === 'source' ? 'source' : 'preview' })
class ApiError extends Error { constructor(message: string, public status: number) { super(message) } }
async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/ui/api${path}`, { ...options, headers: { 'content-type': 'application/json', ...options?.headers }, signal: options?.signal ?? AbortSignal.timeout(20000) })
  const data = response.status === 204 ? undefined : await response.json()
  if (!response.ok) throw new ApiError(data?.error?.message ?? `Request failed (${response.status})`, response.status)
  return data as T
}

function selectableFolders(nodes: ResourceNode[]): ResourceNode[] {
  return nodes.map(node => ({...node, selectable: true, children: node.children && selectableFolders(node.children)}))
}

function App() {
  const [showAccess, setShowAccess] = useState(false)
  const [session, setSession] = useState<Session | null>(null), [checking, setChecking] = useState(true)
  const [error, setError] = useState(new URL(location.href).searchParams.has('authError') ? 'Sign-in could not be completed. Please try again.' : '')
  const [catalog, setCatalog] = useState<Catalog | null>(null), [loading, setLoading] = useState(false), [refresh, setRefresh] = useState(0)
  const [selected, setSelected] = useState(selection), [query, setQuery] = useState(''), [expanded, setExpanded] = useState<Key[]>([])
  const [document, setDocument] = useState<Definition | null>(null), [source, setSource] = useState(''), [fileError, setFileError] = useState(''), [fileLoading, setFileLoading] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const signInReturn = new URLSearchParams(location.search); signInReturn.delete('authError')
  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) { setSession(null); setCatalog(null); setDocument(null); setSource(''); setError('Your session has expired. Please sign in again.'); }
    return e instanceof Error ? e.message : 'Unable to load metadata. Please retry.'
  }, [])
  const navigate = (next: Selection) => {
    const url = new URL(location.href); if (next.path) url.searchParams.set('asset', next.path); else url.searchParams.delete('asset')
    if (next.mode === 'source') url.searchParams.set('mode', 'source'); else url.searchParams.delete('mode')
    history.pushState(null, '', url); setSelected(next)
  }
  useEffect(() => { const update = () => setSelected(selection()); window.addEventListener('popstate', update); return () => window.removeEventListener('popstate', update) }, [])
  useEffect(() => { let alive = true; request<Session>('/session').then(s => { if (alive) setSession(s) }).catch(e => { if (alive && !(e instanceof ApiError && e.status === 401)) setError(fail(e)) }).finally(() => { if (alive) setChecking(false) }); return () => { alive = false } }, [fail])
  useEffect(() => {
    if (!session) return
    const controller = new AbortController(); setLoading(true); setError('')
    request<Catalog>('/view?asset_path=', {signal:controller.signal}).then(data => {
      setCatalog(data); setExpanded(keys => [...new Set([...keys, ...resourceTree(data.assets).map(n => n.key), ...ancestors(selected.path)])])
    }).catch(e => { if (!controller.signal.aborted) setError(fail(e)) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [session, refresh, fail])
  useEffect(() => {
    setDocument(null); setSource(''); setFileError('')
    if (!session || !selected.path || selected.path.startsWith('dir:')) { setFileLoading(false); return }
    const controller = new AbortController(); setFileLoading(true)
    Promise.all([
      request<Definition>(`/view?asset_path=${encodeURIComponent(selected.path)}`, { signal: controller.signal }),
      request<{source: string}>(`/source?asset_path=${encodeURIComponent(selected.path)}`, { signal: controller.signal }),
    ]).then(([doc, raw]) => { setDocument(doc); setSource(raw.source); setExpanded(keys => [...new Set([...keys, ...ancestors(selected.path)])]) })
      .catch(e => { if (!controller.signal.aborted) setFileError(fail(e)) }).finally(() => { if (!controller.signal.aborted) setFileLoading(false) })
    return () => controller.abort()
  }, [session, selected.path, refresh, fail])
  const matches = useMemo(() => filterAssets(catalog?.assets ?? [], query), [catalog, query])
  const tree = useMemo(() => resourceTree(matches), [matches])
  const searchExpanded = useMemo(() => [...new Set(matches.flatMap(a => ancestors(a.asset_path)))], [matches])
  async function disconnect() {
    try { await request('/session', { method: 'DELETE' }); setSession(null); setCatalog(null); setDocument(null); setSource(''); setError('') }
    catch (e) { setError(fail(e)) }
  }
  return <div className="app-root">
    <header className="app-header"><a className="brand" href="/"><span className="brand-icon"><Layers3 size={21}/></span><strong>Semantics</strong><span className="brand-divider"/><span className="brand-subtitle">Metadata explorer</span></a><div className="header-actions">{session?.access_admin && <Button variant="ghost" aria-pressed={showAccess} onClick={() => setShowAccess(value => !value)}>Permission Center</Button>}{session && <Button variant="ghost" onClick={disconnect}><LogOut size={15}/><span>Sign out</span></Button>}</div></header>
    {checking ? <div className="empty-state" role="status">Checking your session…</div> : !session ? <main className="connect-main"><div className="connect-intro"><span className="eyebrow">SEMANTIC CATALOG</span><h1>A clear view of your<br/>application metadata.</h1><p>Explore pages, functions and tables in one place.<br/>Browse the resource tree and inspect every contract.</p><div className="connection-diagram"><FolderOpen/><ChevronRight/><FileCode2/><ChevronRight/><Braces/></div></div><section className="connect-card"><ShieldCheck size={24}/><h2>Sign in to Semantics</h2><p>Continue with the same account you use for the application and your agent.</p>{error && <p role="alert" className="error-message">{error}</p>}<a className="sign-in-button" href={`/ui/auth/login?${new URLSearchParams({return_to: signInReturn.size ? '/?' + signInReturn.toString() : '/'})}`}>Sign in</a><small>Your existing account permissions determine which resources you can view.</small></section></main> : showAccess && session.access_admin ? <AccessCenter request={request}/> : <main className="explorer">
      <aside className="resource-panel" aria-label="Resource browser"><div className="panel-title"><span>RESOURCES</span><Button variant="ghost" className="icon-button" aria-label="Refresh catalog" title="Refresh catalog" disabled={loading || fileLoading} onClick={() => setRefresh(v => v + 1)}><RefreshCw size={15} className={loading ? 'spinning' : ''}/></Button></div>
        <div className="search-box"><Search size={15}/><Input ref={searchRef} aria-label="Search resources" placeholder="Search resources…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); searchRef.current?.focus() } }}/>{query && <Button variant="ghost" className="icon-button" aria-label="Clear search" onClick={() => { setQuery(''); searchRef.current?.focus() }}><X size={14}/></Button>}</div>
        <div className="tree-scroll">{loading && !catalog ? <p className="panel-message" role="status">Loading resources…</p> : error ? <div className="panel-message"><p role="alert" className="error-message">{error}</p><Button variant="secondary" onClick={() => setRefresh(v => v + 1)}>Retry</Button></div> : !matches.length ? <p className="panel-message" role="status">{query ? 'No matching resources.' : 'No resources are available for this account.'}</p> : <Tree<ResourceNode>
          aria-label="Metadata files" virtual={false} showIcon expandAction="click" treeData={session.access_admin ? selectableFolders(tree) : tree} expandedKeys={query.trim() ? searchExpanded : expanded}
          onExpand={keys => setExpanded(keys)} selectedKeys={selected.path ? [selected.path] : []}
          onSelect={(_, info) => { if (info.node.isLeaf || session.access_admin) navigate({path:String(info.node.key), mode:selected.mode}) }}
          switcherIcon={props => !props.isLeaf && <ChevronRight size={13} className={props.expanded ? 'tree-chevron expanded' : 'tree-chevron'}/>}
          icon={props => props.isLeaf ? <FileCode2 size={15}/> : props.expanded ? <FolderOpen size={15}/> : <Folder size={15}/>}
          titleRender={node => <span className="resource-label" title={node.asset?.display_name ?? node.title}><span>{node.title}</span>{node.asset && <span className={`kind-dot ${node.asset.type}`} title={node.asset.type}/>}</span>}
        />}</div>
        <footer className="tree-footer"><span>{query ? `${matches.length} of ` : ''}{catalog?.assets.length ?? 0} resources</span><span className="connected-dot" title="Authenticated connection"/></footer>
      </aside>
      <section className="preview-panel" aria-label="Metadata preview" aria-busy={fileLoading}>
        {selected.path.startsWith('dir:') && session.access_admin ? <div className="file-content">
          <h1>{selected.path.slice(4)}</h1>
          <AssetAccess key={selected.path} resource={selected.path.slice(4)} table={false} request={request} onSaved={() => setRefresh(v => v + 1)}/>
        </div> : !selected.path ? <div className="empty-state"><span className="empty-icon"><FileCode2 size={30}/></span><h1>Explore your metadata</h1><p>Select a file from the resource tree to preview<br/>its definition, schemas and invocation.</p><div className="kind-legend"><span><i className="kind-dot page"/>Pages</span><span><i className="kind-dot function"/>Functions</span><span><i className="kind-dot table"/>Tables</span></div></div> : fileLoading ? <div className="empty-state" role="status"><RefreshCw className="spinning"/><p>Loading definition…</p></div> : fileError ? <div className="empty-state"><h1>Unable to load this file</h1><p className="error-message" role="alert">{fileError}</p><Button variant="secondary" onClick={() => setRefresh(v => v + 1)}>Retry</Button></div> : document && <>
          <div className="file-heading"><div className="breadcrumb"><FileCode2 size={15}/><code>{selected.path}.yaml</code></div><div className="file-title"><h1>{document.display_name ?? selected.path.split('/').at(-1)}</h1><span className={`kind-badge ${document.type}`}>{document.page ? "View" : document.type}</span></div>{document.description && <p>{document.description}</p>}</div>
          <div className="file-content"><Tabs label="File display" value={selected.mode} onChange={mode => navigate({...selected, mode})} items={[
            {value:'preview', label:<span className="tab-label"><Layers3 size={14}/>Preview</span>, content:<Preview key={selected.path} document={document}/>},
            {value:'source', label:<span className="tab-label"><Code2 size={14}/>YAML source</span>, content:<div className="source-preview"><p className="muted">Original file from the active metadata snapshot.</p><Code value={source}/></div>},
          ]}/>
            {session.access_admin && <AssetAccess key={selected.path} resource={selected.path} table={document.type === 'table'} request={request} onSaved={() => setRefresh(v => v + 1)}/>}
          </div>
        </>}
        {catalog && <footer className="preview-footer"><span>Active snapshot</span><code title={catalog.revision}>{catalog.revision.slice(0, 12)}</code><span>•</span><span>Permission scoped</span></footer>}
      </section>
    </main>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App/> )
