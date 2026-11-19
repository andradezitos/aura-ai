import { useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, ChartNoAxesCombined, Download, NotebookPen, Search, Table2 } from 'lucide-react'
import { analyzeTable, describeMetrics, readNumber, tableDecimal, tableRowsLabel, toCsv } from '../core/analytics.ts'
import { captureKey, normalize, type Capture, type DataTable } from '../core/types.ts'
import { download, Empty, readable } from './shared.tsx'

const pageSize = 12

export function DataExplorer({ sources, onBack, onSave }: {
  sources: Capture[]; onBack: () => void; onSave: (title: string, text: string) => Promise<void>
}) {
  const tables = sources.flatMap(source => source.page.tables.map((table, index) => ({
    key: `${captureKey(source)}-${index}`, page: source.page, table,
  })))
  const [choice, setChoice] = useState(tables[0]?.key ?? '')
  const current = tables.find(entry => entry.key === choice) ?? tables[0]

  return <section className="stack large-gap">
    <div className="section-heading">
      <div><h1>Tabelas</h1><p>Filtre linhas, calcule métricas e exporte os dados.</p></div>
      <button className="button quiet compact" onClick={onBack}><ArrowLeft size={14} /> Tarefa</button>
    </div>
    {!current && <Empty icon={<Table2 size={24} />} title="Nenhuma tabela no contexto" text="Anexe uma planilha ou leia uma aba com tabela." />}
    {tables.length > 1 && <label className="field"><span>Tabela</span><select value={current?.key ?? ''} onChange={e => setChoice(e.target.value)}>
      {tables.map(item => <option key={item.key} value={item.key}>{item.page.title} · {item.table.caption || 'Tabela'}</option>)}
    </select></label>}
    {current && <TableView key={current.key} table={current.table} title={current.page.title} onSave={text => onSave(`Métricas · ${current.page.title}`.slice(0, 120), text)} />}
  </section>
}

function TableView({ table, title, onSave }: { table: DataTable; title: string; onSave: (text: string) => Promise<void> }) {
  const [term, setTerm] = useState('')
  const [sort, setSort] = useState<{ index: number; descending: boolean } | null>(null)
  const [offset, setOffset] = useState(0)
  const [view, setView] = useState<'rows' | 'metrics'>('rows')
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const totalColumns = table.columnCount ?? table.columns.length
  const width = Math.max(table.columns.length, table.rows.reduce((max, row) => Math.max(max, row.length), 0))
  const columns = Array.from({ length: width }, (_, index) => table.columns[index] || `Coluna ${index + 1}`)
  const indexed = useMemo(() => table.rows.map((row, index) => ({ index, searchable: normalize(row.join(' ')) })), [table])
  const rows = useMemo(() => {
    const query = normalize(term)
    const selection = indexed.filter(row => !query || row.searchable.includes(query)).map(row => row.index)
    if (!sort) return selection
    const { index, descending } = sort
    const numberHint = table.rows.slice(0, 250).map(row => row[index] ?? '')
    const decimal = tableDecimal(table, numberHint)
    const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })
    const entries = selection.map(id => {
      const text = table.rows[id][index] ?? ''
      return { id, text, numeric: readNumber(text, decimal) }
    })
    const unit = entries.find(entry => entry.text)?.numeric?.unit
    const numeric = unit && entries.every(entry => !entry.text || entry.numeric?.unit === unit)
    return entries.sort((a, b) => {
      if (!a.text || !b.text) return Number(!!b.text) - Number(!!a.text)
      const compared = numeric ? a.numeric!.value - b.numeric!.value : collator.compare(a.text, b.text)
      return (descending ? -compared : compared) || a.id - b.id
    }).map(row => row.id)
  }, [indexed, sort, table, term])
  const filtered = useMemo(() => ({ ...table, rows: rows.map(index => table.rows[index]) }), [table, rows])
  const stats = useMemo(() => view === 'metrics' ? analyzeTable(filtered) : [], [filtered, view])
  const shown = rows.slice(offset, offset + pageSize)

  return <>
    <section className="surface stack">
      <div className="split row-top"><h2 className="with-icon"><Table2 size={17} /> {table.caption || title}</h2><span className="status-pill">{rows.length.toLocaleString('pt-BR')} / {table.rows.length.toLocaleString('pt-BR')}</span></div>
      <p className="help">{tableRowsLabel(table)} · {width === totalColumns ? `${width} colunas` : `${width} de ${totalColumns} colunas`}</p>
      <label className="table-search"><Search size={16} aria-hidden="true" /><span className="sr-only">Filtrar linhas</span>
        <input type="search" placeholder="Filtrar linhas…" value={term} maxLength={120} onChange={e => { setTerm(e.target.value); setOffset(0) }} />
      </label>
      <div className="button-row">
        <button className="button quiet compact" aria-pressed={view === 'rows'} onClick={() => setView('rows')}><Table2 size={14} /> Dados</button>
        <button className="button quiet compact" aria-pressed={view === 'metrics'} onClick={() => setView('metrics')}><ChartNoAxesCombined size={14} /> Métricas</button>
        <button className="button quiet compact" disabled={!rows.length} onClick={() => download('aura-tabela.csv', toCsv(table, rows), 'text/csv;charset=utf-8')}><Download size={14} /> CSV</button>
      </div>
    </section>

    {view === 'rows' && <section className="surface data-surface stack">
      <div className="data-scroll" tabIndex={0} aria-label="Prévia da tabela">
        <table className="data-table" aria-label={table.caption || 'Dados da fonte'}>
          <thead><tr>{columns.map((label, index) => <th key={index} scope="col" aria-sort={sort?.index === index ? (sort.descending ? 'descending' : 'ascending') : undefined}>
            <button onClick={() => { setSort({ index, descending: sort?.index === index ? !sort.descending : false }); setOffset(0) }}>
              {label}{sort?.index === index && <span aria-hidden="true">{sort.descending ? ' ↓' : ' ↑'}</span>}
            </button>
          </th>)}</tr></thead>
          <tbody>{shown.map(index => <tr key={index}>{columns.map((_, column) => <td key={column}>{table.rows[index][column] || '—'}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {!rows.length && <p className="help">Nenhuma linha corresponde ao filtro.</p>}
      {!!rows.length && <div className="split pager">
        <span className="mono">{offset + 1}–{Math.min(offset + pageSize, rows.length)} de {rows.length.toLocaleString('pt-BR')}</span>
        <div className="button-row no-wrap">
          <button className="button quiet compact" aria-label="Linhas anteriores" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))}><ArrowLeft size={14} /></button>
          <button className="button quiet compact" aria-label="Mais linhas" disabled={offset + pageSize >= rows.length} onClick={() => setOffset(offset + pageSize)}><ArrowRight size={14} /></button>
        </div>
      </div>}
    </section>}

    {view === 'metrics' && <section className="stack">
      {!rows.length ? <Empty icon={<ChartNoAxesCombined size={24} />} title="Sem linhas para calcular" text="Altere o filtro para ver as métricas." /> : <>
        {stats.filter(stat => stat.filled).map(stat => <article className="surface stack metrics-card" key={stat.index}>
          <div className="split"><h2>{stat.label}</h2><span className="mono muted">{stat.filled} {stat.filled === 1 ? 'valor' : 'valores'}</span></div>
          {stat.numeric ? <dl>
            {stat.numeric.sum !== null && <div><dt>Total</dt><dd>{stat.numeric.sum}</dd></div>}
            <div><dt>Média</dt><dd>{stat.numeric.mean}</dd></div><div><dt>Mínimo</dt><dd>{stat.numeric.min}</dd></div><div><dt>Máximo</dt><dd>{stat.numeric.max}</dd></div>
          </dl> : <ul>{stat.common?.map((item, index) => <li className="split" key={index}><span>{item.label}</span><span className="mono">{item.count}</span></li>)}</ul>}
          {!!stat.empty && <p className="help">{stat.empty} {stat.empty === 1 ? 'célula vazia' : 'células vazias'}</p>}
        </article>)}
        <button className="button quiet fit" disabled={saved} onClick={async () => {
          setSaved(true)
          setError('')
          try {
            const filteredText = term.trim() ? `Filtro: "${term.trim()}"\n\n` : ''
            await onSave(filteredText + describeMetrics([{ title, origin: '', text: '', selection: '', headings: [], fields: [], links: [], tables: [filtered] }]))
          } catch (e) { setSaved(false); setError(readable(e)) }
        }}><NotebookPen size={15} /> Salvar métricas no Canvas</button>
        {error && <p role="alert" className="help">{error}</p>}
      </>}
    </section>}
  </>
}
