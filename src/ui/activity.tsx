import { useState } from 'react'
import { Activity as ActivityIcon, CircleCheck, ClipboardCheck, Download, ExternalLink, GitBranch, History, ListChecks, ShieldCheck, Trash2 } from 'lucide-react'
import { update } from '../browser/storage.ts'
import { normalize, type Activity as Event, type EventKind } from '../core/types.ts'
import { date, download, Empty, IconButton, Modal, readable } from './shared.tsx'

const status: Record<EventKind, string> = {
  plan: 'Concluído', error: 'Falhou', review: 'Revisão', applied: 'Aprovado',
  declined: 'Recusado', stale: 'Interrompido',
}
const day = 24 * 60 * 60 * 1000

export function Activity({ events, showMore, notify }: {
  events: Event[]; showMore?: () => Promise<void>; notify: (message: string, kind?: 'error' | 'success') => void
}) {
  const [period, setPeriod] = useState(7)
  const [filter, setFilter] = useState<EventKind | 'all'>('all')
  const [confirm, setConfirm] = useState(false)
  const [limit, setLimit] = useState(15)
  const [query, setQuery] = useState('')
  const range = period ? events.filter(item => item.at >= Date.now() - period * day) : events
  const needle = normalize(query)
  const shown = range.filter(event => (filter === 'all' || event.kind === filter) &&
    (!needle || normalize([event.title, event.origin, status[event.kind]].filter(Boolean).join(' ')).includes(needle)))
  const counts = [
    { label: 'Planos gerados', count: range.filter(item => item.kind === 'plan').length, Icon: ListChecks },
    { label: 'Fluxos executados', count: range.filter(item => item.kind === 'plan' && item.flow).length, Icon: GitBranch },
    { label: 'Revisões pedidas', count: range.filter(item => item.kind === 'review').length, Icon: ClipboardCheck },
    { label: 'Campos preenchidos', count: range.filter(item => item.kind === 'applied' || item.kind === 'stale').reduce((n, item) => n + (item.count ?? 0), 0), Icon: CircleCheck },
  ]
  const origins = new Map<string, number>()
  for (const event of range) if (event.origin && event.kind === 'plan') origins.set(event.origin, (origins.get(event.origin) ?? 0) + 1)
  const ranked = [...origins].sort((a, b) => b[1] - a[1]).slice(0, 6)

  return <section className="stack large-gap">
    <div className="section-heading">
      <div><h1>Atividade</h1><p>Acompanhe planos, revisões e preenchimentos.</p></div>
      {showMore && <IconButton label="Abrir atividade em uma aba" onClick={() => showMore().catch(error => notify(readable(error), 'error'))}><ExternalLink size={17} /></IconButton>}
    </div>
    <div className="activity-tools">
      <select aria-label="Período da atividade" value={period} onChange={e => { setPeriod(Number(e.target.value)); setLimit(15) }}>
        <option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option><option value={0}>Todo o histórico</option>
      </select>
      <button className="button quiet compact" disabled={!shown.length} onClick={() => download('aura-atividade.json', JSON.stringify({ version: 1, exportedAt: new Date(), events: shown }, null, 2), 'application/json')}><Download size={15} /> Exportar</button>
    </div>
    <div className="stats-grid">
      {counts.map(({ label, count, Icon }) => <article className="surface stat" key={label}><Icon size={16} /><span>{label}</span><strong>{count}</strong></article>)}
    </div>
    <div className="activity-detail">
      <section className="surface stack">
        <div className="split"><h2 className="with-icon"><History size={16} /> Linha do tempo</h2>
          <select className="event-filter" aria-label="Filtrar eventos" value={filter} onChange={e => { setFilter(e.target.value as typeof filter); setLimit(15) }}>
            <option value="all">Todos</option>
            {Object.entries(status).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        {!!range.length && <label className="field"><span className="sr-only">Buscar atividade</span>
          <input type="search" placeholder="Buscar atividade…" value={query} onChange={e => { setQuery(e.target.value); setLimit(15) }} />
        </label>}
        {!shown.length && <Empty icon={<ActivityIcon size={21} />} title="Nenhuma atividade neste filtro" text="Os resultados e as aprovações vão aparecer aqui." />}
        {shown.slice(0, limit).map(event => <article className="event-row split row-top" key={event.id}>
          <div><strong>{event.title}</strong><p>{[date(event.at), event.origin && new URL(event.origin).host].filter(Boolean).join(' · ')}</p></div>
          <span className={'event-tag ' + event.kind}>{status[event.kind]}</span>
        </article>)}
        {shown.length > limit && <button className="button quiet fit" onClick={() => setLimit(limit + 15)}>Ver mais</button>}
      </section>
      <section className="surface stack">
        <h2 className="with-icon"><ShieldCheck size={16} /> Onde a Aura trabalhou</h2>
        {!ranked.length && <p className="muted">Os sites aparecem após a primeira análise.</p>}
        {ranked.map(([origin, count]) => <div className="site-meter" key={origin}>
          <div className="split"><span>{new URL(origin).host}</span><span className="mono">{count}</span></div>
          <meter min={0} max={ranked[0][1]} value={count} aria-label={`Planos em ${origin}`} />
        </div>)}
      </section>
    </div>
    {!!events.length && <button className="button quiet fit" onClick={() => setConfirm(true)}><Trash2 size={15} /> Limpar histórico</button>}
    {confirm && <Modal title="Limpar histórico" onClose={() => setConfirm(false)}>
      <p>Excluir todos os registros de atividade deste navegador?</p>
      <div className="button-row end"><button className="button quiet" onClick={() => setConfirm(false)}>Cancelar</button><button className="button danger" onClick={async () => {
        try { await update('activity', () => []); setConfirm(false); notify('Histórico limpo.', 'success') }
        catch (error) { notify(readable(error), 'error') }
      }}>Limpar histórico</button></div>
    </Modal>}
  </section>
}
