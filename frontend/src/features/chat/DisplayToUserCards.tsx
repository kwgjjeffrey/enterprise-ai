import { useMemo, useState } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { Database, ExternalLink, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { SqlResultGrid } from '@/components/sql-result-grid';
import { publicPageTarget } from '@/lib/pages/catalog';
import { displayRecords, type DisplayRecord } from './display-to-user';
import { pageReplayRequest } from './page-replay';
import { usePageBridge } from './page-bridge';
import './display-to-user.css';

function ResultCard({ record }: { record: DisplayRecord }) {
  const bridge = usePageBridge();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  if (record.type === 'error') return <p role="alert" className="chat-result-error">{record.message}</p>;
  if (record.type === 'page') {
    const label = publicPageTarget(record.data.asset_path)?.page.display_name || record.data.asset_path.split('/').at(-1) || 'Page';
    async function open() {
      if (record.type !== 'page' || !bridge || opening) return;
      setOpening(true); setError('');
      try {
        const result = await bridge.invoke(pageReplayRequest(record.data, window.location.origin));
        if (!result.ok) throw new Error(result.error.message);
      } catch (failure) { setError(failure instanceof Error ? failure.message : 'The page could not be opened.'); }
      finally { setOpening(false); }
    }
    return <section className="chat-result-card" data-display-to-user="page" aria-label={'Page: ' + label}>
      <div className="chat-result-heading"><strong>{label}</strong><Button size="sm" variant="outline" disabled={!bridge || opening} onClick={() => void open()}><ExternalLink size={14} />{opening ? 'Opening…' : 'Open page'}</Button></div>
      <p className="chat-result-path">{record.data.asset_path}{record.data.section ? ' · ' + record.data.section : ''}</p>
      {error && <p role="alert" className="chat-result-error">{error}</p>}
    </section>;
  }
  const summary = `${record.data.rowCount} ${record.data.rowCount === 1 ? 'row' : 'rows'}${record.data.truncated ? ` · Limited to ${record.data.limit} rows` : ''}`;
  return <section className="chat-result-card" data-display-to-user="sql" aria-label="SQL results">
    <Dialog><div className="chat-result-heading"><strong><Database size={14} />SQL results</strong><DialogTrigger render={<Button variant="outline" size="sm" />}><Maximize2 size={14} />Expand</DialogTrigger></div>
      <SqlResultGrid data={record.data} label="Inline SQL results" maxHeight={280} />
      <p className="chat-result-summary">{summary}</p>
      <DialogContent className="chat-result-dialog"><DialogHeader className=""><DialogTitle className="">SQL results</DialogTitle><DialogDescription className="">{summary}</DialogDescription></DialogHeader>
        <SqlResultGrid data={record.data} label="Expanded SQL results" expanded /><pre className="chat-result-query">{record.sql}</pre>
      </DialogContent>
    </Dialog>
  </section>;
}

export function DisplayToUserCards() {
  const parts = useAuiState(state => state.message.parts);
  const records = useMemo(() => displayRecords(parts), [parts]);
  return records.length ? <div className="chat-result-cards">{records.map(record => <ResultCard key={record.key} record={record} />)}</div> : null;
}
