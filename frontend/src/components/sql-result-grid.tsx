import { DataGrid, type Column } from 'react-data-grid';
import 'react-data-grid/lib/styles.css';
import { displayCell, type Preview } from '@/features/semantics/preview';

/** One positional SQL renderer for catalog previews and chat result snapshots. */
export function SqlResultGrid({ data, label = 'SQL results', expanded = false, maxHeight = 510, emptyText = 'No rows returned.' }: {
  data: Preview; label?: string; expanded?: boolean; maxHeight?: number; emptyText?: string;
}) {
  const columns: Column<Record<string, string>>[] = data.columns.map((column, index) => ({
    key: String(index), name: column.name, width: 200, resizable: true,
    renderHeaderCell: () => <span title={column.name + ' · ' + column.type}>{column.name}<small>{column.type}</small></span>,
    renderCell: ({ row }) => <span title={row[String(index)]} className={row[String(index)] === 'NULL' ? 'semantic-null' : undefined}>{row[String(index)]}</span>,
  }));
  const rows = data.rows.map(values => Object.fromEntries(values.map((value, index) => [String(index), displayCell(value)])));
  return <div className="semantic-grid sql-result-grid"><DataGrid aria-label={label} columns={columns} rows={rows}
    className="rdg-light" rowHeight={34} headerRowHeight={48}
    style={{ height: expanded ? 'min(65dvh, 760px)' : Math.min(maxHeight, 50 + rows.length * 34), minHeight: 130 }}
    renderers={{ noRowsFallback: <div className="semantic-grid-empty">{emptyText}</div> }} /></div>;
}
