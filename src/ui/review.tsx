import { useState } from 'react'
import { ArrowRight, FileCheck2, ShieldCheck } from 'lucide-react'
import { limits, type Capture, type Change } from '../core/types.ts'
import { validChanges } from '../core/planner.ts'
import { Modal } from './shared.tsx'

export interface Proposal {
  source: Capture
  changes: Change[]
}

export function FormEditor({ source, initial = [], onClose, onReview }: {
  source: Capture; initial?: Change[]; onClose: () => void; onReview: (proposal: Proposal) => void
}) {
  const [values, set] = useState(Object.fromEntries(initial.map(change => [change.fieldId, change.value])))
  const candidates = Object.entries(values).map(([fieldId, value]) => ({ fieldId, value }))
  const changes = validChanges(candidates, source.page.fields)
  const overflow = candidates.filter(change => change.value.trim()).length > limits.changes
  return <Modal title="Preparar formulário" onClose={onClose}>
    <p className="dialog-summary">{source.page.title} <span className="mono">{source.page.origin}</span></p>
    <form className="stack dialog-form" onSubmit={event => {
      event.preventDefault()
      if (changes.length && !overflow) onReview({ source, changes })
    }}>
      <div className="field-list stack">
        {source.page.fields.map(field => <label className="field" key={field.id}>
          <span>{field.label} {field.occupied && <small>Já preenchido</small>}</span>
          {field.type === 'textarea'
            ? <textarea rows={2} value={values[field.id] ?? ''} maxLength={limits.value} onChange={e => set({ ...values, [field.id]: e.target.value })} />
            : <input type={field.type} value={values[field.id] ?? ''} maxLength={limits.value} onChange={e => set({ ...values, [field.id]: e.target.value })} />}
        </label>)}
      </div>
      {overflow && <p className="help">Use até {limits.changes} campos por revisão.</p>}
      <div className="button-row end">
        <button className="button quiet" type="button" onClick={onClose}>Cancelar</button>
        <button className="button primary" disabled={!changes.length || overflow}>Revisar {changes.length ? `${changes.length} ${changes.length === 1 ? 'campo' : 'campos'}` : 'campos'} <ArrowRight size={15} /></button>
      </div>
    </form>
  </Modal>
}

export function Approval({ proposal, onClose, onAccept, onEdit }: {
  proposal: Proposal; onClose: () => void; onAccept: () => void; onEdit: () => void
}) {
  const { source, changes } = proposal
  return <Modal title="Aprovar preenchimento" onClose={onClose}>
    <p className="dialog-summary">{source.page.title} <span className="mono">{source.page.origin}</span></p>
    <dl className="approval-values">
      {changes.map(change => {
        const field = source.page.fields.find(item => item.id === change.fieldId)
        return <div key={change.fieldId}><dt>{field?.label} {field?.occupied && <small>Substitui o valor atual</small>}</dt><dd>{change.value}</dd></div>
      })}
    </dl>
    <p className="help"><ShieldCheck size={15} /> A Aura preenche os campos. O envio pelo site fica com você. Algumas páginas salvam campos automaticamente.</p>
    <div className="button-row end">
      <button className="button quiet" onClick={onEdit}>Editar valores</button>
      <button className="button primary" onClick={onAccept}><FileCheck2 size={16} /> Aprovar e preencher</button>
    </div>
  </Modal>
}
