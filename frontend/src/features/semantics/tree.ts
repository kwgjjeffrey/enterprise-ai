/** Shared path-tree conventions from semantics/web/src/catalog.ts; metadata remains authoritative. */
export type AssetEntry = { asset_path: string; type: string; display_name?: string; description?: string }
export type ResourceNode = { key: string; title: string; isLeaf: boolean; selectable: boolean; asset?: AssetEntry; children?: ResourceNode[]; "aria-level"?: number; "aria-posinset"?: number; "aria-setsize"?: number }

export function ancestors(path: string): string[] {
  return path.split('/').slice(0, -1).map((_, i, parts) => `dir:${parts.slice(0, i + 1).join('/')}`)
}

/** File and directory keys are distinct: `jobs.yaml` can coexist with `jobs/`. */
export function resourceTree(assets: AssetEntry[], emptyDirectories: string[] = [], preferredRoot = ""): ResourceNode[] {
  const roots: ResourceNode[] = [], directories = new Map<string, ResourceNode>()
  const folder = (parts: string[]) => {
    let siblings = roots
    for (let i = 0; i < parts.length; i++) {
      const key = `dir:${parts.slice(0, i + 1).join('/')}`
      let directory = directories.get(key)
      if (!directory) {
        directory = { key, title: parts[i], isLeaf: false, selectable: false, children: [] }
        directories.set(key, directory); siblings.push(directory)
      }
      siblings = directory.children!
    }
    return siblings
  }
  emptyDirectories.forEach(path => folder(path.split('/')))
  for (const asset of assets) {
    const parts = asset.asset_path.split('/')
    const siblings = folder(parts.slice(0, -1))
    siblings.push({ key: asset.asset_path, title: `${parts.at(-1)}.yaml`, isLeaf: true, selectable: true, asset })
  }
  const sort = (nodes: ResourceNode[], level = 1) => {
    nodes.sort((a, b) => (level === 1 ? Number(b.key === `dir:${preferredRoot}`) - Number(a.key === `dir:${preferredRoot}`) : 0) || Number(a.isLeaf) - Number(b.isLeaf) || a.title.localeCompare(b.title))
    nodes.forEach((node, index) => {
      node['aria-level'] = level; node['aria-posinset'] = index + 1; node['aria-setsize'] = nodes.length
      if (node.children) sort(node.children, level + 1)
    })
  }
  sort(roots)
  return roots
}

export function filterAssets(assets: AssetEntry[], query: string): AssetEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return assets.filter(a => words.every(word => `${a.asset_path} ${a.type} ${a.display_name ?? ''} ${a.description ?? ''}`.toLowerCase().includes(word)))
}
