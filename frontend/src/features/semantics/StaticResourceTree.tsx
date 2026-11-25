import { useId, useMemo, useState } from 'react'
import Tree from '@rc-component/tree'
import '@rc-component/tree/assets/index.css'
import { ChevronRight, FileText, Folder } from 'lucide-react'
import { Field, Input } from '@/components/omni/ui'
import { ancestors, resourceTree, type ResourceNode } from './tree'

const resourcePath = (key: string) => key.replace(/^dir:/, '')

export function StaticResourceTree({paths, selected, onChange, multiple = false, disabled = false}: {
  paths: string[]
  selected: string[]
  onChange: (paths: string[]) => void
  multiple?: boolean
  disabled?: boolean
}) {
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string[]>([])
  const [searchOverride, setSearchOverride] = useState<string[]>()
  const searching = !!query.trim()
  const {tree, checked, searchExpansion} = useMemo(() => {
    const directories = new Set(paths.flatMap(ancestors))
    const words = query.toLowerCase().trim().split(/\s+/)
    const matching = paths.filter(path => words.every(word => path.toLowerCase().includes(word)))
    const folders = matching.filter(path => directories.has('dir:' + path))
    const assets = matching.filter(path => !directories.has('dir:' + path))
    const tree = resourceTree(assets.map(asset_path => ({asset_path, type: ''})), folders)
    const enableSelection = (nodes: ResourceNode[]) => {
      for (const node of nodes) {
        node.selectable = true
        if (node.children) enableSelection(node.children)
      }
    }
    if (!multiple) enableSelection(tree)
    return {
      tree,
      checked: selected.map(path => directories.has('dir:' + path) ? 'dir:' + path : path),
      searchExpansion: [...new Set(matching.flatMap(ancestors))],
    }
  }, [paths, query, selected, multiple])

  return <section className="static-resource-tree" aria-label="Static semantic resources">
    <Field id={searchId} label="Static semantic resources">
      <Input id={searchId} value={query} onChange={event => { setQuery(event.target.value); setSearchOverride(undefined) }}
        placeholder="Search catalogs or assets" disabled={disabled}/>
    </Field>
    {multiple && <p>{selected.length} selected · Catalog access includes descendants.</p>}
    {tree.length ? <Tree<ResourceNode> aria-label="Static semantic resource tree"
      treeData={tree} virtual={false} disabled={disabled} showIcon
      checkable={multiple} checkStrictly selectable={!multiple}
      expandedKeys={searching ? searchOverride ?? searchExpansion : expanded}
      checkedKeys={multiple ? checked : undefined} selectedKeys={multiple ? undefined : checked}
      onExpand={keys => (searching ? setSearchOverride : setExpanded)(keys.map(String))}
      onCheck={(_, {node, checked: checkedNode}) => {
        const path = resourcePath(node.key)
        onChange(checkedNode ? [...selected, path] : selected.filter(item => item !== path))
      }}
      onSelect={(_, {node}) => onChange([resourcePath(node.key)])}
      switcherIcon={node => !node.isLeaf && <ChevronRight size={14} style={{transform: node.expanded ? 'rotate(90deg)' : undefined}}/>}
      icon={node => node.isLeaf ? <FileText size={15}/> : <Folder size={15}/>}
      titleRender={node => <span title={resourcePath(node.key)}>{node.title}</span>}
    /> : <p>{query ? 'No matching catalogs or assets.' : 'No static semantic resources.'}</p>}
  </section>
}
