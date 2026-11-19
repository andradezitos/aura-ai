import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, Download, GitBranch, NotebookPen, Pencil, Play, Plus, Trash2, Upload, X } from 'lucide-react'
import { intentLabel, intents, limits, normalize, type Draft, type Flow, type Intent } from '../core/types.ts'
import { appendFlows, exportFlows, parseFlows } from '../core/portable.ts'
import { saveDraft, update } from '../browser/storage.ts'
import { date, download, Empty, IconButton, Modal, readable } from './shared.tsx'

type Notify = (message: string, kind?: 'error' | 'success') => void

export function Flows({ flows, run, disabled, notify }: {
  flows: Flow[]; run: (flow: Flow) => void; disabled: boolean; notify: Notify
}) {
  const [editing, edit] = useState<Flow | 'new' | null>(null)
  const [removing, remove] = useState<Flow | null>(null)
  const [incoming, setIncoming] = useState<ReturnType<typeof parseFlows> | null>(null)
  const [importing, setImporting] = useState(false)
  const [query, setQuery] = useState('')
  const files = useRef<HTMLInputElement>(null)
  const visible = flows.filter(flow => normalize(flow.title + ' ' + flow.prompt).includes(normalize(query)))
  async function importFile(file: File) {
    if (file.size > 256 * 1024) return notify('Escolha um JSON de fluxos de até 256 KB.', 'error')
    try {
      const content = await file.text()
      let raw: unknown
      try { raw = JSON.parse(content) } catch { throw new Error('O arquivo não é um JSON válido.') }
      setIncoming(parseFlows(raw))
    } catch (error) { notify(readable(error), 'error') }
  }
  return <section className="stack large-gap">
    <div className="section-heading">
      <div><h1>Fluxos</h1><p>Reutilize uma sequência de tarefas nas páginas anexadas.</p></div>
      <button className="button quiet" disabled={flows.length >= limits.flows} onClick={() => edit('new')}><Plus size={16} /> Novo</button>
    </div>
    <div className="button-row">
      <input type="file" ref={files} accept=".json,application/json" aria-label="Arquivo de fluxos" hidden onChange={e => {
        const file = e.currentTarget.files?.[0]
        e.currentTarget.value = ''
        if (file) void importFile(file)
      }} />
      <button className="button quiet compact" onClick={() => files.current?.click()}><Upload size={14} /> Importar</button>
      <button className="button quiet compact" disabled={!flows.length} onClick={() => download('aura-fluxos.json', exportFlows(flows), 'application/json')}><Download size={14} /> Exportar</button>
    </div>
    {flows.length > 3 && <label className="field"><span className="sr-only">Buscar fluxos</span><input type="search" placeholder="Buscar fluxos…" value={query} onChange={e => setQuery(e.target.value)} /></label>}
    {!flows.length && <Empty icon={<GitBranch size={23} />} title="Nenhum fluxo salvo" text="Salve um pedido com as etapas que costuma repetir." />}
    {!!flows.length && !visible.length && <p className="muted">Nenhum fluxo corresponde à busca.</p>}
    {visible.map(flow => <article className="surface flow-card" key={flow.id}>
      <div className="split row-top">
        <div><h2>{flow.title}</h2><p>{flow.prompt}</p></div>
        <div className="button-row no-wrap">
          <IconButton label={`Editar ${flow.title}`} onClick={() => edit(flow)}><Pencil size={15} /></IconButton>
          <IconButton label={`Duplicar ${flow.title}`} disabled={flows.length >= limits.flows} onClick={() => edit({
            ...flow, id: crypto.randomUUID(), title: ('Cópia de ' + flow.title).slice(0, 90), updatedAt: Date.now(),
          })}><Copy size={15} /></IconButton>
          <IconButton label={`Excluir ${flow.title}`} onClick={() => remove(flow)}><Trash2 size={15} /></IconButton>
        </div>
      </div>
      <ol className="flow-steps">
        {flow.intents.map((intent, index) => <li key={`${intent}-${index}`}><span>{index + 1}</span>{intentLabel(intent)}</li>)}
      </ol>
      <button className="button quiet" disabled={disabled} onClick={() => run(flow)}><Play size={14} /> Executar fluxo</button>
    </article>)}
    {editing && <FlowEditor initial={editing === 'new' ? undefined : editing} onClose={() => edit(null)} onSave={async flow => {
      try {
        await update('flows', current => {
          if (current.some(item => item.id === flow.id)) return current.map(item => item.id === flow.id ? flow : item)
          if (current.length >= limits.flows) throw new Error('O limite é de 50 fluxos salvos.')
          return [flow, ...current]
        })
        edit(null)
        notify('Fluxo salvo.', 'success')
      } catch (error) { notify(readable(error), 'error') }
    }} />}
    {removing && <Modal title="Excluir fluxo" onClose={() => remove(null)}>
      <p>Excluir “{removing.title}” deste navegador?</p>
      <div className="button-row end">
        <button className="button quiet" onClick={() => remove(null)}>Cancelar</button>
        <button className="button danger" onClick={async () => {
          try {
            await update('flows', current => current.filter(item => item.id !== removing.id))
            remove(null)
            notify('Fluxo excluído.', 'success')
          } catch (error) { notify(readable(error), 'error') }
        }}>Excluir fluxo</button>
      </div>
    </Modal>}
    {incoming && <Modal title="Revisar fluxos importados" onClose={() => { if (!importing) setIncoming(null) }}>
      <p className="dialog-summary">O arquivo tem {incoming.length} {incoming.length === 1 ? 'fluxo. A importação apenas salva a configuração.' : 'fluxos. A importação apenas salva as configurações.'}</p>
      <ul className="origin-list context-text">{incoming.map((flow, index) => <li key={index}><strong>{flow.title}</strong><span>{flow.intents.map(intentLabel).join(' · ')}</span></li>)}</ul>
      <div className="button-row end"><button className="button quiet" disabled={importing} onClick={() => setIncoming(null)}>Cancelar</button><button className="button primary" disabled={importing} onClick={async () => {
        setImporting(true)
        try {
          let added = 0
          await update('flows', current => {
            const result = appendFlows(current, incoming, () => crypto.randomUUID(), Date.now())
            added = result.added
            return result.flows
          })
          setIncoming(null)
          notify(added ? `${added} ${added === 1 ? 'fluxo importado' : 'fluxos importados'}.` : 'Os fluxos deste arquivo já estão salvos.', 'success')
        } catch (error) { notify(readable(error), 'error') }
        finally { setImporting(false) }
      }}><Upload size={15} /> Importar fluxos</button></div>
    </Modal>}
  </section>
}

function FlowEditor({ initial, onClose, onSave }: {
  initial?: Flow; onClose: () => void; onSave: (flow: Flow) => Promise<void>
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [prompt, setPrompt] = useState(initial?.prompt ?? '')
  const [steps, setSteps] = useState<Intent[]>(initial?.intents ?? ['summary'])
  const [saving, setSaving] = useState(false)
  function move(index: number, distance: number) {
    const next = [...steps]
    ;[next[index], next[index + distance]] = [next[index + distance], next[index]]
    setSteps(next)
  }
  return <Modal title={initial ? 'Editar fluxo' : 'Novo fluxo'} onClose={onClose}>
    <form className="stack" onSubmit={async e => {
      e.preventDefault()
      if (saving || !title.trim() || !prompt.trim() || !steps.length) return
      setSaving(true)
      try { await onSave({ id: initial?.id ?? crypto.randomUUID(), title: title.trim(), prompt: prompt.trim(), intents: steps, updatedAt: Date.now() }) }
      finally { setSaving(false) }
    }}>
      <label className="field"><span>Nome do fluxo</span><input required maxLength={90} value={title} onChange={e => setTitle(e.target.value)} placeholder="Revisar pedidos" /></label>
      <label className="field"><span>Pedido</span><textarea rows={3} required maxLength={limits.prompt} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="O que a Aura deve buscar ou preparar?" /></label>
      <fieldset className="stack">
        <legend>Etapas em ordem</legend>
        {steps.map((step, index) => <div key={index} className="step-editor">
          <select aria-label={`Etapa ${index + 1}`} value={step} onChange={e => setSteps(steps.map((item, i) => i === index ? e.target.value as Intent : item))}>
            {intents.map(intent => <option key={intent.id} value={intent.id}>{intent.label}</option>)}
          </select>
          <IconButton label={`Subir etapa ${index + 1}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={15} /></IconButton>
          <IconButton label={`Descer etapa ${index + 1}`} disabled={index === steps.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15} /></IconButton>
          <IconButton label={`Remover etapa ${index + 1}`} disabled={steps.length === 1} onClick={() => setSteps(steps.filter((_, i) => i !== index))}><X size={15} /></IconButton>
        </div>)}
        <button className="button quiet fit" type="button" disabled={steps.length >= limits.flowSteps} onClick={() => setSteps([...steps, 'links'])}><Plus size={15} /> Adicionar etapa</button>
      </fieldset>
      <div className="button-row end">
        <button className="button quiet" type="button" onClick={onClose}>Cancelar</button>
        <button className="button primary" disabled={saving || !title.trim() || !prompt.trim()}><Check size={16} /> Salvar fluxo</button>
      </div>
    </form>
  </Modal>
}

export function Canvas({ drafts, notify }: { drafts: Draft[]; notify: Notify }) {
  const [current, set] = useState<Draft | null>(null)
  const [removing, remove] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [base, setBase] = useState<number | undefined>()
  const [error, setError] = useState('')
  const visible = drafts.filter(draft => normalize(draft.title + ' ' + draft.text).includes(normalize(query)))
  const blank = () => ({ id: crypto.randomUUID(), title: '', text: '', updatedAt: Date.now() })
  function open(draft?: Draft) {
    setError('')
    setBase(draft?.updatedAt)
    set(draft ?? blank())
  }
  async function save(copy = false) {
    if (!current?.title.trim() || !current.text.trim() || saving) return
    setSaving(true)
    setError('')
    const draft = {
      ...current,
      id: copy ? crypto.randomUUID() : current.id,
      title: copy ? (current.title.trim() + ' (cópia)').slice(0, 120) : current.title.trim(),
      updatedAt: Date.now(),
    }
    try {
      await saveDraft(draft, copy ? undefined : base)
      set(null)
      notify(copy ? 'Cópia salva.' : 'Rascunho salvo.', 'success')
    } catch (error) { setError(readable(error)) }
    finally { setSaving(false) }
  }
  return <section className="stack large-gap">
    <div className="section-heading"><div><h1>Canvas</h1><p>Edite e guarde os seus rascunhos.</p></div><button className="button quiet" disabled={drafts.length >= limits.drafts} onClick={() => open()}><Plus size={16} /> Novo</button></div>
    {!!drafts.length && <label className="field"><span className="sr-only">Buscar rascunhos</span><input type="search" placeholder="Buscar rascunhos…" value={query} onChange={e => setQuery(e.target.value)} /></label>}
    {!drafts.length && <Empty icon={<NotebookPen size={24} />} title="Seu Canvas está vazio" text="Crie um rascunho ou salve aqui um resultado da Aura." />}
    {!!drafts.length && !visible.length && <p className="muted">Nenhum rascunho corresponde à busca.</p>}
    {visible.map(draft => <article className="surface canvas-item" key={draft.id}>
      <div className="split row-top"><div><h2>{draft.title}</h2><p className="mono">{date(draft.updatedAt)}</p></div>
        <div className="button-row no-wrap">
          <IconButton label={`Editar ${draft.title}`} onClick={() => open(draft)}><Pencil size={15} /></IconButton>
          <IconButton label={`Baixar ${draft.title}`} onClick={() => download('aura-rascunho.md', `# ${draft.title}\n\n${draft.text}\n`, 'text/markdown;charset=utf-8')}><Download size={15} /></IconButton>
          <IconButton label={`Excluir ${draft.title}`} onClick={() => remove(draft)}><Trash2 size={15} /></IconButton>
        </div>
      </div>
      <p className="draft-preview">{draft.text}</p>
    </article>)}
    {current && <Modal title={drafts.some(draft => draft.id === current.id) ? 'Editar rascunho' : 'Novo rascunho'} onClose={() => set(null)}>
      <form className="stack" onSubmit={e => { e.preventDefault(); void save() }}>
        <label className="field"><span>Título</span><input value={current.title} maxLength={120} required onChange={e => set({ ...current, title: e.target.value })} /></label>
        <label className="field"><span>Conteúdo</span><textarea rows={10} value={current.text} maxLength={12000} required onChange={e => set({ ...current, text: e.target.value })} /></label>
        {error && <p className="help" role="alert">{error}</p>}
        <div className="button-row end">
          <button className="button quiet" type="button" disabled={saving} onClick={() => set(null)}>Cancelar</button>
          {base !== undefined && <button className="button quiet" type="button" disabled={saving || !current.title.trim() || !current.text.trim()} onClick={() => void save(true)}><Copy size={15} /> Salvar cópia</button>}
          <button className="button primary" disabled={saving || !current.title.trim() || !current.text.trim()}><Check size={16} /> Salvar rascunho</button>
        </div>
      </form>
    </Modal>}
    {removing && <Modal title="Excluir rascunho" onClose={() => remove(null)}>
      <p>Excluir “{removing.title}” deste navegador?</p>
      <div className="button-row end"><button className="button quiet" onClick={() => remove(null)}>Cancelar</button>
        <button className="button danger" onClick={async () => {
          try {
            await update('drafts', items => items.filter(item => item.id !== removing.id))
            remove(null)
            notify('Rascunho excluído.', 'success')
          } catch (error) { notify(readable(error), 'error') }
        }}>Excluir rascunho</button></div>
    </Modal>}
  </section>
}
