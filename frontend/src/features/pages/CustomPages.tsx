import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, FileText, FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { customPageDirectory } from './custom-pages';
import './custom-pages.css';

export function CustomPages({ directory }: { directory: ReturnType<typeof customPageDirectory> }) {
  const { hash } = useLocation();
  const { pages, loading, error, retry } = directory;
  return <section className="talent-content workflow-page" aria-labelledby="custom-pages-title">
    <header className="workflow-heading">
      <div><h1 id="custom-pages-title">Custom pages</h1><p>Pages you have created and published.</p></div>
      <Button variant="outline" onClick={retry} disabled={loading}>Refresh</Button>
    </header>
    {loading && <WorkspaceSkeleton label="Loading your pages" variant="list"/>}
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {!loading && !error && (pages.length ? <ul className="custom-pages-list" aria-label="Your custom pages">
      {pages.map(page => <li key={page.assetPath}>
        <Link className="custom-page-entry" to={{ pathname: page.route, hash }}>
          <FileText size={22} aria-hidden="true"/><span><strong>{page.name}</strong><small>Open page</small></span><ArrowUpRight size={17} aria-hidden="true"/>
        </Link>
      </li>)}
    </ul> : <div className="custom-pages-empty"><FolderOpen size={30} aria-hidden="true"/><h2>No custom pages yet</h2><p>Pages published with Recruitment Builder will appear here.</p></div>)}
  </section>;
}
