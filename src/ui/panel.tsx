import { useRef, useState } from 'react'
import {
  Activity as ActivityIcon, ArrowDownToLine, ArrowRight, ArrowUp, AudioLines, Check, CircleHelp, Clipboard,
  FileText, Globe, Layers3, Link2, ListChecks, LoaderCircle, NotebookPen, PanelTop, Plus, RefreshCw, Settings2, Square,
  ShieldCheck, Sparkles, Split, SquarePen, Table2, Upload, Workflow, X,
} from 'lucide-react'
import type { BrowserPort, TabChoice } from '../browser/runtime.ts'
import { planWithModel } from '../browser/model.ts'
import { fileAccept, importDocument } from '../browser/documents.ts'
import { log, saveDraft } from '../browser/storage.ts'
import { describeMetrics } from '../core/analytics.ts'
import { planLocal, resolveIntent, selectedContext } from '../core/planner.ts'
import { captureKey, httpUrl, intentLabel, intents, limits, providerNames, type Capture, type Change, type Intent, type Mode, type Plan, type PlanInput, type Provider, type View } from '../core/types.ts'
import { Activity } from './activity.tsx'
import { Capabilities } from './capabilities.tsx'
import { Canvas, Flows } from './collections.tsx'
import { Approval, FormEditor, type Proposal } from './review.tsx'
import { download, IconButton, Modal, readable, speakLocally, useStored } from './shared.tsx'
import { DataExplorer } from './data-explorer.tsx'

const mainViews = [
  { id: 'task', name: 'Tarefa', Icon: PanelTop },
  { id: 'flows', name: 'Fluxos', Icon: Workflow },
  { id: 'capabilities', name: 'Capacidades', Icon: Settings2 },
  { id: 'activity', name: 'Atividade', Icon: ActivityIcon },
] as const


interface TaskResult {
  prompt: string
  plan: Plan
  provider: Provider
}
interface Execution {
  input: PlanInput
  source: Capture
  provider: Provider
  flow?: string
}
interface RemoteConsent {
  execution: Execution
  availableNotes: string[]
}
interface Note {
  text: string
  kind?: 'success' | 'error'
}

export function AuraPanel({ browser, dashboard = false }: { browser: BrowserPort; dashboard?: boolean }) {
  const [view, setView] = useState<View>(dashboard ? 'activity' : 'task')
  const [captures, setCaptures] = useState<Capture[]>([])
  const [selectionOnly, setSelectionOnly] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState<Mode>('auto')
  const [task, setTask] = useState<TaskResult | null>(null)
  const [pending, setPending] = useState<Proposal | null>(null)
  const [approving, setApproving] = useState(false)
  const [editing, setEditing] = useState<{ source: Capture; initial?: Change[] } | null>(null)
  const [tabChoices, setTabChoices] = useState<TabChoice[] | null>(null)
  const [contextPreview, setContextPreview] = useState<Capture | null>(null)
  const [remoteConsent, setRemoteConsent] = useState<RemoteConsent | null>(null)
  const [shareNotes, setShareNotes] = useState(false)
  const [useMemory, setUseMemory] = useState(false)
  const [markedResult, setMarkedResult] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const running = useRef(false)
  const operation = useRef<AbortController | null>(null)
  const [stoppable, setStoppable] = useState(false)
  const [notice, setNotice] = useState<Note | null>(null)
  const inputFile = useRef<HTMLInputElement>(null)
  const promptInput = useRef<HTMLTextAreaElement>(null)
  const panelContent = useRef<HTMLElement>(null)
  const [dragging, setDragging] = useState(false)
  const canDrop = !dashboard && view === 'task' && !pending && !busy

  const settings = useStored('settings')
  const flows = useStored('flows')
  const notes = useStored('notes')
  const drafts = useStored('drafts')
  const events = useStored('activity')
  const primary = captures[0]
  const attachments = settings.multiTab ? captures : captures.slice(0, 1)
  const hasTables = attachments.some(item => item.page.tables.length)
  const notify = (text: string, kind?: 'success' | 'error') => setNotice({ text, kind })

  async function job(message: string, run: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(message)
    setNotice(null)
    try { await run() } catch (error) { notify(readable(error), 'error') }
    finally { running.current = false; setBusy('') }
  }

  function remember(capture: Capture) {
    setCaptures(current => settings.multiTab
      ? [capture, ...current.filter(item => captureKey(item) !== captureKey(capture))].slice(0, limits.pages)
      : [capture])
    setSelectionOnly(false)
    return capture
  }

  function attachFile(file: File) {
    if (pending) return
    void job('Lendo o arquivo no navegador…', async () => {
      const controller = new AbortController()
      operation.current = controller
      setStoppable(true)
      try {
        remember(await importDocument(file, controller.signal))
        setView('task')
        setMode('auto')
        notify('Arquivo anexado ao contexto.', 'success')
      } catch (error) {
        if (controller.signal.aborted) notify('Leitura cancelada.')
        else throw error
      } finally {
        operation.current = null
        setStoppable(false)
      }
    })
  }

  async function record(event: Parameters<typeof log>[0]) {
    try { await log(event) }
    catch { notify('A atividade não pôde ser gravada neste navegador.', 'error') }
  }

  async function queueReview(proposal: Proposal) {
    if (!settings.fill) return notify('Ative a preparação de formulários em Capacidades.', 'error')
    setPending(proposal)
    setEditing(null)
    if (pending?.source.token !== proposal.source.token) {
      await record({ kind: 'review', title: 'Preenchimento aguardando revisão', origin: proposal.source.page.origin, count: proposal.changes.length })
    }
  }

  async function execute(prepared: Execution) {
    let plan: Plan
    const controller = new AbortController()
    try {
      if (prepared.provider !== 'local') {
        operation.current = controller
        setStoppable(true)
        setBusy('Organizando o plano com IA…')
        plan = await planWithModel(prepared.input, settings.port, prepared.provider, controller.signal,
          received => { if (received > 0) setBusy('Recebendo a resposta da IA…') })
      } else plan = planLocal(prepared.input)
      controller.signal.throwIfAborted()
    } catch (error) {
      if (controller.signal.aborted) {
        notify('Solicitação cancelada.')
        return
      }
      await record({ kind: 'error', title: 'A análise foi interrompida', origin: prepared.source.page.origin })
      throw error
    } finally {
      operation.current = null
      setStoppable(false)
    }
    setTask({ prompt: prepared.input.prompt, provider: prepared.provider, plan })
    setMarkedResult(null)
    setPrompt('')
    panelContent.current?.scrollTo({ top: 0, behavior: 'instant' })
    await record({
      kind: 'plan', title: prepared.flow ? 'Fluxo executado' : prepared.input.intents.map(intentLabel).join(' · '),
      origin: prepared.source.page.origin, flow: prepared.flow,
    })
    if (plan.changes.length) await queueReview({ source: prepared.source, changes: plan.changes })
  }

  function run(text: string, steps?: Intent[], flow?: string) {
    const clean = text.trim()
    if (!clean || pending || remoteConsent) return
    setView('task')
    void job('Lendo o contexto da tarefa…', async () => {
      const active = captures.length ? captures : [remember(await browser.captureActive())]
      const selected = settings.multiTab ? active : active.slice(0, 1)
      const inferred = resolveIntent(mode, clean)
      const wanted: Intent[] = steps ?? [settings.provider !== 'local' && mode === 'auto' && inferred === 'summary' &&
        !/\b(resum|s[íi]ntes|sintetiz)/i.test(clean) ? 'answer' : inferred]
      if (wanted.includes('fill') && !settings.fill) throw new Error('Ative a preparação de formulários em Capacidades.')
      if (wanted.includes('fill') && selected[0].file) throw new Error('Defina como principal uma aba com o formulário. O arquivo pode ficar anexado como referência.')
      const pages = selected.map(({ page }, index) => {
        const data = index === 0 && selectionOnly && page.selection ? selectedContext(page) : { ...page, selection: '' }
        return { ...data, fields: index === 0 && wanted.includes('fill') ? data.fields : [] }
      })
      const provider = wanted.every(intent => intent === 'metrics') ? 'local' : settings.provider
      const useModel = provider !== 'local'
      const input: PlanInput = {
        prompt: clean, intents: wanted, notes: [],
        pages: useModel ? pages.map(page => ({
          ...page,
          text: page.text.slice(0, limits.pageText),
          links: page.links.flatMap(link => {
            const url = httpUrl(link.url)
            return url ? [{ text: link.text, url: url.origin }] : []
          }),
          tables: page.tables.map(table => ({
            ...table,
            columns: table.columns.slice(0, limits.columns),
            rows: table.rows.slice(0, limits.rows).map(row => row.slice(0, limits.columns)),
          })),
        })) : pages,
        computed: useModel && wanted.includes('metrics') ? describeMetrics(pages).slice(0, 6000) : undefined,
      }
      const prepared: Execution = { input, source: selected[0], provider, flow }
      if (provider === 'openai') {
        setShareNotes(false)
        // Freeze exactly what the person may approve, even if another panel edits memory.
        setRemoteConsent({ execution: prepared, availableNotes: notes.map(note => note.text) })
      } else {
        if (provider === 'ollama' && useMemory) input.notes = notes.map(note => note.text)
        await execute(prepared)
      }
    })
  }

  function manualForm() {
    if (pending || !settings.fill) return
    void job('Identificando campos na aba atual…', async () => {
      const source = remember(await browser.captureActive())
      if (!source.page.fields.length) throw new Error('Não encontrei campos de texto elegíveis na aba atual.')
      setEditing({ source })
    })
  }

  function accept() {
    const proposal = pending
    if (!proposal || !settings.fill) return
    setApproving(false)
    void job('Preenchendo os campos aprovados…', async () => {
      setPending(null)
      try {
        const result = await browser.apply(proposal.source, proposal.changes)
        const applied = result.applied
        await record({
          kind: result.error ? 'stale' : 'applied',
          title: result.error ? 'Preenchimento interrompido' : 'Preenchimento aprovado aplicado',
          origin: proposal.source.page.origin, count: applied,
        })
        if (result.error) {
          notify((applied ? `${applied} ${applied === 1 ? 'campo preenchido. ' : 'campos preenchidos. '}` : '') + result.error, 'error')
        } else notify(`${applied} ${applied === 1 ? 'campo preenchido' : 'campos preenchidos'}. Revise na página.`, 'success')
      } catch (error) {
        await record({ kind: 'stale', title: 'Preenchimento interrompido', origin: proposal.source.page.origin })
        throw error
      } finally {
        setCaptures(current => current.filter(item => item.token !== proposal.source.token))
        setSelectionOnly(false)
      }
    })
  }

  function startNewTask() {
    if (running.current || pending || remoteConsent) return
    setTask(null)
    setMarkedResult(null)
    setPrompt('')
    setMode('auto')
    setCaptures([])
    setSelectionOnly(false)
    setUseMemory(false)
    setShareNotes(false)
    setNotice(null)
    panelContent.current?.scrollTo({ top: 0, behavior: 'instant' })
    promptInput.current?.focus({ preventScroll: true })
  }

  const previewSelection = !!(contextPreview && primary && selectionOnly &&
    captureKey(contextPreview) === captureKey(primary) && contextPreview.page.selection)
  const previewPage = contextPreview && (previewSelection ? selectedContext(contextPreview.page) : contextPreview.page)
  const consent = remoteConsent?.execution

  function renderTask() {
    const locked = !!busy || !!pending
    const answer = markedResult ?? task?.plan.answer ?? ''
    const answerLines = answer.split('\n')
    const checklistItem = /^\s*(?:[-*])\s+\[([ xX])\]\s+(.*)$/
    const hasChecklist = answerLines.some(line => checklistItem.test(line))
    return <section className="stack large-gap">
      <div className="section-heading task-heading">
        <div>
          <h1>{task ? 'Tarefa' : 'O que vamos fazer?'}</h1>
          {!task && <p>Use a página aberta para pesquisar, comparar ou preparar seu próximo passo.</p>}
        </div>
        <span className="task-mark" aria-hidden="true"><Sparkles size={22} strokeWidth={1.65} /></span>
      </div>

      <section className="surface context-card stack" aria-label="Contexto da tarefa">
        <div className="split">
          <h2 className="with-icon"><Layers3 size={16} /> Contexto</h2>
          <span className="mono muted">{attachments.length} {attachments.length === 1 ? 'fonte' : 'fontes'}</span>
        </div>
        {attachments.map((item, index) => <div className="attachment" key={captureKey(item)}>
          {item.file ? <FileText size={15} aria-hidden="true" /> : <Globe size={15} aria-hidden="true" />}
          <button type="button" className="attachment-title" title={`Ver leitura de ${item.page.title}`} onClick={() => setContextPreview(item)}>
            <strong>{item.page.title}</strong><small>{item.file ? `${item.file.kind.toUpperCase()} · ${item.file.detail}` : new URL(item.page.origin).host}</small>
          </button>
          {index > 0 && <IconButton label={`Definir ${item.page.title} como principal`} disabled={locked} onClick={() => {
            setCaptures(current => [item, ...current.filter(capture => captureKey(capture) !== captureKey(item))])
            setSelectionOnly(false)
          }}><ArrowUp size={13} /></IconButton>}
          <IconButton label={`Remover ${item.page.title}`} disabled={locked} onClick={() => {
            setCaptures(current => current.filter(capture => captureKey(capture) !== captureKey(item)))
            if (index === 0) setSelectionOnly(false)
          }}><X size={15} /></IconButton>
        </div>)}
        {!attachments.length && <p className="muted">{settings.provider === 'local' && <><strong>Modo local, sem chave.</strong> </>}Anexe um arquivo ou leia a aba atual para começar.</p>}
        <div className="button-row">
          <button className="button quiet compact" disabled={locked} onClick={() => void job('Lendo a aba atual…', async () => {
            remember(await browser.captureActive())
          })}>{primary ? <RefreshCw size={14} /> : <Plus size={14} />} Ler aba atual</button>
          {settings.multiTab && browser.kind === 'extension' && <button className="button quiet compact" disabled={locked} onClick={() =>
            void job('Listando abas abertas…', async () => { setTabChoices(await browser.listTabs()) })
          }><Layers3 size={14} /> Escolher abas</button>}
          <button className="button quiet compact" disabled={locked} onClick={() => inputFile.current?.click()}><Upload size={14} /> Anexar arquivo</button>
          {hasTables && <button className="button quiet compact" onClick={() => setView('data')}><Table2 size={14} /> Explorar tabelas</button>}
        </div>
        {!!primary?.page.selection && <label className="check-row"><input type="checkbox" checked={selectionOnly} disabled={locked} onChange={e => setSelectionOnly(e.target.checked)} /> Usar só a seleção da aba principal</label>}
      </section>

      {task ? <>
        <section className="surface task-request"><span className="micro">Pedido</span><p>{task.prompt}</p></section>
        <section className="stack" aria-label="Plano da tarefa">
          <h2 className="micro">{task.provider !== 'local' ? 'Plano sugerido pela IA' : 'Etapas do plano'}</h2>
          <ol className="plan-steps">
            {task.plan.steps.map((step, index) => <li key={`${index}-${step.title}`}><span className={'step-mark ' + (task.provider === 'local' ? 'complete' : '')}>
              {task.provider === 'local' ? <Check size={12} /> : index + 1}
            </span><div><strong>{step.title}</strong><p>{step.detail}</p></div></li>)}
          </ol>
        </section>
      </> : !pending && <section className="stack">
        <h2 className="micro">Comece por aqui</h2>
        <div className="suggestions">
          <button disabled={locked} onClick={() => run('Resuma os pontos principais da página.', ['summary'])}><FileText size={17} /><span>Resumir página</span><ArrowRight size={14} /></button>
          <button disabled={locked} onClick={() => run('Compare as cotações e indique o melhor custo para até 4 dias.', ['compare'])}><Split size={17} /><span>Comparar cotações</span><ArrowRight size={14} /></button>
          <button disabled={locked} onClick={() => run('Organize os links da página.', ['links'])}><Link2 size={17} /><span>Extrair links</span><ArrowRight size={14} /></button>
          <button disabled={locked || !settings.fill} onClick={manualForm}><SquarePen size={17} /><span>Preparar formulário</span><ArrowRight size={14} /></button>
          <button disabled={locked} onClick={() => run('Calcule métricas das tabelas anexadas.', ['metrics'])}><Table2 size={17} /><span>Analisar tabelas</span><ArrowRight size={14} /></button>
          <button disabled={locked} onClick={() => run('Extraia os próximos passos explícitos.', ['checklist'])}><ListChecks size={17} /><span>Extrair checklist</span><ArrowRight size={14} /></button>
        </div>
      </section>}

      {pending && <section className="surface approval-card stack" aria-label="Proposta aguardando revisão">
        <h2 className="with-icon"><ShieldCheck size={17} /> Precisa da sua aprovação</h2>
        <p>{pending.changes.length} {pending.changes.length === 1 ? 'campo para preencher' : 'campos para preencher'} em <strong>{pending.source.page.title}</strong>.</p>
        <div className="button-row">
          <button className="button primary" disabled={!!busy} onClick={() => setApproving(true)}>Revisar proposta <ArrowRight size={15} /></button>
          <button className="button quiet" disabled={!!busy} onClick={() => {
            const proposal = pending
            setPending(null)
            void record({ kind: 'declined', title: 'Preenchimento recusado', origin: proposal.source.page.origin })
            notify('Proposta descartada.', 'success')
          }}>Recusar</button>
        </div>
      </section>}

      {task && <section className="surface result-card stack">
        <div className="split row-top">
          <h2 className="with-icon"><Sparkles size={17} /> {task.plan.title}</h2>
          <div className="button-row no-wrap">
            <IconButton label="Ouvir resultado" onClick={() => {
              try { speakLocally(answer) } catch (error) { notify(readable(error), 'error') }
            }}><AudioLines size={16} /></IconButton>
            <IconButton label="Parar leitura" onClick={() => window.speechSynthesis?.cancel()}><Square size={13} /></IconButton>
            <IconButton label="Copiar resultado" onClick={async () => {
              try { await navigator.clipboard.writeText(answer); notify('Resultado copiado.', 'success') }
              catch (error) { notify(readable(error), 'error') }
            }}><Clipboard size={15} /></IconButton>
            <IconButton label="Baixar resultado" onClick={() => download(hasChecklist ? 'aura-checklist.md' : 'aura-resultado.txt', answer, 'text/plain;charset=utf-8')}><ArrowDownToLine size={16} /></IconButton>
          </div>
        </div>
        <div className={`answer-text${hasChecklist ? ' checklist-result' : ''}`}>{hasChecklist ? answerLines.map((line, index) => {
          const item = checklistItem.exec(line)
          return item ? <label className="check-row" key={index}>
            <input type="checkbox" checked={item[1] !== ' '} onChange={e => {
              const next = [...answerLines]
              next[index] = `- [${e.target.checked ? 'x' : ' '}] ${item[2]}`
              setMarkedResult(next.join('\n'))
            }} />
            <span>{item[2]}</span>
          </label> : <div key={index}>{line || '\u00a0'}</div>
        }) : answer}</div>
        <button className="button quiet fit" disabled={!!busy} onClick={() => void job('Salvando no Canvas…', async () => {
          await saveDraft({ id: crypto.randomUUID(), title: task.plan.title, text: answer, updatedAt: Date.now() })
          setView('canvas')
          notify('Resultado salvo no Canvas.', 'success')
        })}><NotebookPen size={15} /> Salvar no Canvas</button>
      </section>}
      {task && !pending && <div className="button-row">
        <button className="button quiet" disabled={locked || !settings.fill} onClick={manualForm}><SquarePen size={15} /> Preparar formulário</button>
        <button className="button quiet" disabled={locked} title="Começar sem as fontes da tarefa anterior" onClick={startNewTask}><Plus size={15} /> Nova tarefa</button>
      </div>}
      {task && !pending && <p className="help">Envie outro pedido para continuar com estas fontes. Nova tarefa começa sem anexos.</p>}
    </section>
  }

  return <div className={`aura-panel${dashboard ? ' dashboard' : ''}`}>
    {!dashboard && <input type="file" ref={inputFile} hidden aria-label="Arquivo para a Aura" accept={fileAccept} onChange={e => {
      const file = e.currentTarget.files?.[0]
      e.currentTarget.value = ''
      if (file) attachFile(file)
    }} />}
    <header className="mast">
      <div className="brand"><img src="./assets/aura-orb.webp" alt="" width="30" height="30" /><div><strong>Aura AI</strong><span>Andrade Lab</span></div></div>
      <div className="mast-actions">
        <span className="mode-pill"><i className={settings.provider === 'openai' ? 'online' : ''} /> {providerNames[settings.provider]}</span>
        {!dashboard && <IconButton label="Canvas" aria-pressed={view === 'canvas'} onClick={() => setView(view === 'canvas' ? 'task' : 'canvas')}><NotebookPen size={17} /></IconButton>}
      </div>
    </header>

    {!dashboard && <nav className="aura-tabs" aria-label="Navegação da Aura">
      {mainViews.map(({ id, name, Icon }) => <button type="button" key={id} aria-current={view === id ? 'page' : undefined} onClick={() => setView(id)}><Icon size={15} /><span>{name}</span></button>)}
    </nav>}

    <main className="panel-content" ref={panelContent} onDragOver={e => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = canDrop ? 'copy' : 'none'
      if (canDrop) setDragging(true)
    }} onDragLeave={e => {
      const next = e.relatedTarget
      if (!(next instanceof Node) || !e.currentTarget.contains(next)) setDragging(false)
    }} onDrop={e => {
      if (!e.dataTransfer.files.length) return
      e.preventDefault()
      setDragging(false)
      if (!canDrop) return
      if (e.dataTransfer.files.length > 1) return notify('Arraste um arquivo por vez para adicionar ao contexto.', 'error')
      attachFile(e.dataTransfer.files[0])
    }}>
      {view === 'task' && renderTask()}
      {view === 'flows' && <Flows flows={flows} run={flow => run(flow.prompt, flow.intents, flow.id)} disabled={!!busy || !!pending} notify={notify} />}
      {view === 'capabilities' && <Capabilities browser={browser} settings={settings} notes={notes} locked={!!busy || !!pending} notify={notify} />}
      {view === 'activity' && <Activity events={events} showMore={dashboard ? undefined : browser.showActivity} notify={notify} />}
      {view === 'canvas' && <Canvas drafts={drafts} notify={notify} />}
      {view === 'data' && <DataExplorer sources={attachments} onBack={() => setView('task')} onSave={async (title, value) => {
        await saveDraft({ id: crypto.randomUUID(), title, text: value, updatedAt: Date.now() })
        setView('canvas')
        notify('Métricas salvas no Canvas.', 'success')
      }} />}
    </main>
    {dragging && canDrop && <div className="drop-overlay" aria-hidden="true"><Upload size={25} /> Solte o arquivo para anexar</div>}

    {notice && <div className={'notice ' + (notice.kind ?? '')} role={notice.kind === 'error' ? 'alert' : 'status'}><span>{notice.text}</span><IconButton label="Fechar aviso" onClick={() => setNotice(null)}><X size={14} /></IconButton></div>}
    {busy && <div className="notice" role="status"><LoaderCircle size={17} className="spin" /><span>{busy}</span>{stoppable && <button className="button quiet compact" onClick={() => operation.current?.abort()}>Parar</button>}</div>}

    {!dashboard && view === 'task' && <form className="composer-wrap" onSubmit={event => { event.preventDefault(); run(prompt) }}>
      <div className="composer">
        <textarea ref={promptInput} aria-label="Pedido para a Aura" placeholder="Peça algo à Aura…" rows={2} value={prompt} maxLength={limits.prompt}
          disabled={!!busy || !!pending} onChange={e => setPrompt(e.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              run(prompt)
            }
          }} />
        <div className="split composer-tools">
          <label><span className="sr-only">Tipo de tarefa</span><select value={mode} disabled={!!busy || !!pending} onChange={e => setMode(e.target.value as Mode)}>
            <option value="auto">Automático</option>{intents.map(intent => <option key={intent.id} value={intent.id}>{intent.short}</option>)}
          </select></label>
          <div className="button-row"><span className="mono shortcut" aria-hidden="true">Ctrl / ⌘ ↵</span><button className="send" aria-label="Enviar pedido" title="Enviar pedido" disabled={!prompt.trim() || !!busy || !!pending}><ArrowUp size={19} /></button></div>
        </div>
        {settings.provider === 'ollama' && !!notes.length && <label className="check-row"><input type="checkbox" checked={useMemory} disabled={!!busy || !!pending} onChange={e => setUseMemory(e.target.checked)} /> Usar memória local</label>}
      </div>
    </form>}

    {tabChoices && <Modal title="Escolher abas" onClose={() => setTabChoices(null)}>
      <p className="dialog-summary">A Aura só lê as abas que você anexar.</p>
      {!tabChoices.length && <p className="muted">Nenhuma página HTTP ou HTTPS nesta janela.</p>}
      <div className="stack">{tabChoices.map(tab => <button className="tab-choice" disabled={!!busy} key={tab.id} onClick={() => {
        setTabChoices(null)
        void job('Anexando a página escolhida…', async () => { remember(await browser.captureTab(tab)) })
      }}><Globe size={16} /><span><strong>{tab.title}</strong><small>{new URL(tab.url).host}{tab.active && ' · Aba atual'}</small></span><Plus size={16} /></button>)}</div>
    </Modal>}

    {contextPreview && previewPage && <Modal title={contextPreview.file ? 'Leitura do arquivo' : 'Leitura da página'} onClose={() => setContextPreview(null)}>
      <p className="dialog-summary">{contextPreview.page.title} <span className="mono">{contextPreview.page.origin || contextPreview.file?.detail}</span></p>
      <div className="answer-text context-text">{previewPage.text || 'Nenhum texto visível encontrado.'}</div>
      <p className="help">{previewSelection ? 'Somente a seleção' : 'Texto lido da fonte'} · {previewPage.tables.length} {previewPage.tables.length === 1 ? 'tabela' : 'tabelas'} · {previewPage.links.length} links · {previewPage.fields.length} campos elegíveis</p>
    </Modal>}

    {remoteConsent && consent && <Modal title="Enviar contexto à OpenAI" onClose={() => setRemoteConsent(null)}>
      <p className="dialog-summary">A solicitação inclui seu pedido e trechos das fontes abaixo. Revise o conteúdo antes de autorizar.</p>
      <ul className="origin-list">{consent.input.pages.map((page, index) => <li key={index}><strong>{page.title}</strong><span>{page.origin || 'Arquivo local'}</span></li>)}</ul>
      <details className="surface stack"><summary>Ver conteúdo a compartilhar</summary>
        <p className="answer-text context-text">{consent.input.prompt}</p>
        {consent.input.pages.map((page, index) => <p className="answer-text context-text" key={index}>{page.text}
          {page.links.length ? '\n\n' + page.links.map(link => `${link.text} · ${httpUrl(link.url)?.origin ?? ''}`).join('\n') : ''}
          {page.fields.length ? '\n\n' + page.fields.map(field => `${field.label} (${field.type})`).join(' · ') : ''}
          {page.tables.map(table => '\n\n' + [table.columns, ...table.rows].map(row => row.join(' | ')).join('\n')).join('')}
        </p>)}
        {consent.input.computed && <p className="answer-text context-text">{consent.input.computed}</p>}
      </details>
      {!!remoteConsent.availableNotes.length && <div className="stack">
        <label className="check-row"><input type="checkbox" checked={shareNotes} onChange={e => setShareNotes(e.target.checked)} /> Incluir {remoteConsent.availableNotes.length} {remoteConsent.availableNotes.length === 1 ? 'nota da memória' : 'notas da memória'}</label>
        {shareNotes && <ul className="origin-list" aria-label="Notas que serão enviadas">{remoteConsent.availableNotes.map((text, index) => <li key={index}><span className="answer-text">{text}</span></li>)}</ul>}
      </div>}
      <p className="help"><CircleHelp size={15} /> O serviço usa a chave configurada no seu backend local.</p>
      <div className="button-row end">
        <button className="button quiet" onClick={() => setRemoteConsent(null)}>Cancelar</button>
        <button className="button primary" onClick={() => {
          const prepared = { ...consent, input: { ...consent.input, notes: shareNotes ? remoteConsent.availableNotes : [] } }
          setRemoteConsent(null)
          void job('Conectando ao serviço local…', () => execute(prepared))
        }}>Autorizar envio <ArrowRight size={15} /></button>
      </div>
    </Modal>}

    {editing && <FormEditor source={editing.source} initial={editing.initial} onClose={() => setEditing(null)} onReview={proposal => void queueReview(proposal)} />}
    {approving && pending && <Approval proposal={pending} onClose={() => setApproving(false)} onAccept={accept} onEdit={() => {
      setApproving(false)
      setEditing({ source: pending.source, initial: pending.changes })
    }} />}
  </div>
}
