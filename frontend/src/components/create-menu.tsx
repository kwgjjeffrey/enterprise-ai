import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function CreateMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { hash, pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    function close(event: PointerEvent) { if (!root.current?.contains(event.target as Node)) setOpen(false); }
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  return <div ref={root} className="create-menu" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => {
    if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); requestAnimationFrame(() => root.current?.querySelector('a')?.focus()); }
  }}>
    <Button ref={trigger} type="button" size="sm" aria-expanded={open} aria-controls="create-options" onClick={() => setOpen(true)}><Plus aria-hidden="true" />Create</Button>
    {open && <nav id="create-options" className="create-options" aria-label="Create record">{[['Talent', '/talent/new'], ['Application', '/applications/new'], ['Job', '/jobs/new'], ['Lead', '/leads/new']].map(([label, path]) => <Link key={path} to={path + hash} onClick={() => setOpen(false)}>{label}</Link>)}</nav>}
  </div>;
}
