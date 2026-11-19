import { useEffect, useState } from 'react'
import { BookText, Check, Clipboard, Cpu, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import type { BrowserPort } from '../browser/runtime.ts'
import { modelHeaders } from '../browser/model.ts'
import { sessionToken, update } from '../browser/storage.ts'
import { limits, providerNames, type Note, type Provider, type Settings } from '../core/types.ts'
import { date, Empty, IconButton, Modal, readable } from './shared.tsx'

type Notify = (message: string, kind?: 'error' | 'success') => void

export function Capabilities({ browser, settings, notes, locked, notify }: {
  browser: BrowserPort; settings: Settings; notes: Note[]; locked: boolean; notify: Notify
}) {
  const [editing, edit] = useState<Note | null>(null)
  const [removing, remove] = useState<Note | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [token, setToken] = useState('')
  const [port, setPort] = useState(String(settings.port))
  const [checking, setChecking] = useState(false)

  useEffect(() => { sessionToken().then(setToken).catch(() => undefined) }, [])
  useEffect(() => setPort(String(settings.port)), [settings.port])

  function change(patch: Partial<Settings>) {
    return update('settings', state => ({ ...state, ...patch })).catch(error => { notify(readable(error), 'error') })
  }

  async function configureModel(provider: Provider) {
    if (installing || locked) return
    setInstalling(true)
    try {
      if (provider === 'local') {
        await change({ provider: 'local' })
      } else {
        if (!await browser.connectModel?.()) throw new Error('Autorize a conexão com o serviço local para usar a IA.')
        await change({ provider })
      }
    } catch (error) { notify(readable(error), 'error') }
    finally { setInstalling(false) }
  }

  async function saveModel() {
    if (settings.provider === 'local') return
    const newPort = Number(port)
    if (!Number.isInteger(newPort) || newPort < 1024 || newPort > 65535) return notify('Use uma porta de 1024 a 65535.', 'error')
    if (token.trim().length < 32) return notify('O token deve ter pelo menos 32 caracteres.', 'error')
    setChecking(true)
    try {
      await sessionToken(token.trim())
      await change({ port: newPort })
      const response = await fetch(`http://127.0.0.1:${newPort}/v1/connection`, {
        method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(4500), redirect: 'error',
        headers: modelHeaders(token.trim(), settings.provider, browser.extensionId ?? ''),
      })
      const health = await response.json() as { ok?: boolean; error?: string; model?: string }
      if (!response.ok || !health.ok) throw new Error(health.error || 'O serviço respondeu. Confira as variáveis do provedor.')
      notify(`Serviço local disponível${health.model ? ` · ${health.model}` : ''}. O token fica nesta sessão.`, 'success')
    } catch (error) {
      const message = error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
        ? 'Configuração salva. Inicie o serviço local para concluir a conexão.'
        : readable(error)
      notify(message, 'error')
    } finally { setChecking(false) }
  }

  return <section className="stack large-gap">
    <div className="section-heading"><div><h1>Capacidades</h1><p>Escolha o que a Aura pode usar em cada tarefa.</p></div></div>

    <section className="surface stack">
      <div className="split"><h2 className="with-icon"><Cpu size={17} /> Processamento</h2><span className="status-pill">{providerNames[settings.provider]}</span></div>
      <p className="muted">Use as ferramentas do navegador ou conecte um modelo para interpretar os pedidos.</p>
      {browser.kind === 'extension' && <>
        <label className="field"><span>Motor das tarefas</span><select value={settings.provider} disabled={locked || installing} onChange={e => { void configureModel(e.target.value as Provider) }}>
          <option value="local">Ferramentas locais · sem modelo</option>
          <option value="ollama">Ollama · modelo no computador</option>
          <option value="openai">OpenAI · modelo online</option>
        </select></label>
        {settings.provider !== 'local' && <form className="stack connection" onSubmit={e => { e.preventDefault(); void saveModel() }}>
          <label className="field">
            <span>ID da extensão</span>
            <div className="input-action"><input value={browser.extensionId ?? ''} readOnly spellCheck={false} /><IconButton label="Copiar ID da extensão" onClick={async () => {
              try { await navigator.clipboard.writeText(browser.extensionId ?? ''); notify('ID copiado.', 'success') }
              catch (error) { notify(readable(error), 'error') }
            }}><Clipboard size={16} /></IconButton></div>
          </label>
          <label className="field"><span>Porta local</span><input type="number" min="1024" max="65535" required value={port} onChange={e => setPort(e.target.value)} /></label>
          <label className="field"><span>Token do serviço</span><input type="password" autoComplete="off" spellCheck={false} value={token} onChange={e => setToken(e.target.value)} /></label>
          <button className="button quiet fit" disabled={checking || locked}>{checking ? 'Testando…' : 'Salvar e testar conexão'}</button>
          <p className="help">{settings.provider === 'ollama'
            ? 'Defina OLLAMA_MODEL e a porta do Ollama no .env. O modelo precisa estar baixado no computador.'
            : 'Defina a chave da OpenAI no .env do serviço. Cada envio de contexto pede sua autorização.'}</p>
        </form>}
      </>}
    </section>

    <section className="surface stack">
      <div className="split"><h2 className="with-icon"><BookText size={17} /> Memória local</h2><button className="button quiet compact" onClick={() => edit({ id: crypto.randomUUID(), text: '', updatedAt: Date.now() })} disabled={notes.length >= limits.notes}><Plus size={14} /> Nota</button></div>
      <p className="muted">Guarde preferências. Você escolhe quando incluir suas notas em um pedido à IA.</p>
      {!notes.length && <Empty icon={<BookText size={20} />} title="Nenhuma nota" text="Exemplo de preferência — Resuma em português e destaque os prazos." />}
      {notes.map(note => <article className="note-row split row-top" key={note.id}>
        <div><p>{note.text}</p><time className="mono">{date(note.updatedAt)}</time></div>
        <div className="button-row no-wrap">
          <IconButton label="Editar nota" onClick={() => edit(note)}><Pencil size={14} /></IconButton>
          <IconButton label="Excluir nota" onClick={() => remove(note)}><Trash2 size={14} /></IconButton>
        </div>
      </article>)}
    </section>

    <section className="surface stack">
      <h2 className="with-icon"><ShieldCheck size={17} /> Permissões e revisão</h2>
      <Toggle title="Trabalhar entre abas" detail="Anexe até quatro páginas por pedido." value={settings.multiTab} disabled={locked} change={value => void change({ multiTab: value })} />
      <Toggle title="Preparar formulários" detail="O preenchimento pede aprovação com os campos e valores à vista." value={settings.fill} disabled={locked} change={value => void change({ fill: value })} />
      {browser.forgetSites && <button className="button quiet fit" disabled={locked} onClick={() => setConfirmRevoke(true)}>Revogar permissões opcionais</button>}
    </section>

    {editing && <Modal title={notes.some(note => note.id === editing.id) ? 'Editar nota' : 'Nova nota'} onClose={() => edit(null)}>
      <form className="stack" onSubmit={async e => {
        e.preventDefault()
        if (!editing.text.trim()) return
        const note = { ...editing, text: editing.text.trim(), updatedAt: Date.now() }
        try {
          await update('notes', current => [note, ...current.filter(item => item.id !== note.id)].slice(0, limits.notes))
          edit(null)
          notify('Nota salva.', 'success')
        } catch (error) { notify(readable(error), 'error') }
      }}>
        <label className="field"><span>Preferência ou contexto</span><textarea rows={5} maxLength={limits.note} required value={editing.text} onChange={e => edit({ ...editing, text: e.target.value })} /></label>
        <div className="button-row end"><button className="button quiet" type="button" onClick={() => edit(null)}>Cancelar</button><button className="button primary" disabled={!editing.text.trim()}><Check size={16} /> Salvar nota</button></div>
      </form>
    </Modal>}
    {removing && <Modal title="Excluir nota" onClose={() => remove(null)}>
      <p>Remover esta preferência do navegador?</p>
      <div className="button-row end"><button className="button quiet" onClick={() => remove(null)}>Cancelar</button><button className="button danger" onClick={async () => {
        try {
          await update('notes', current => current.filter(note => note.id !== removing.id))
          remove(null)
          notify('Nota excluída.', 'success')
        } catch (error) { notify(readable(error), 'error') }
      }}>Excluir nota</button></div>
    </Modal>}
    {confirmRevoke && <Modal title="Revogar permissões opcionais" onClose={() => setConfirmRevoke(false)}>
      <p>Os sites e o serviço local voltarão a pedir acesso quando você os usar.</p>
      <div className="button-row end"><button className="button quiet" onClick={() => setConfirmRevoke(false)}>Cancelar</button><button className="button danger" onClick={async () => {
        try {
          await browser.forgetSites?.()
          await sessionToken('')
          await change({ provider: 'local' })
          setToken('')
          setConfirmRevoke(false)
          notify('Permissões opcionais revogadas.', 'success')
        } catch (error) { notify(readable(error), 'error') }
      }}>Revogar</button></div>
    </Modal>}
  </section>
}

function Toggle({ title, detail, value, disabled, change }: {
  title: string; detail: string; value: boolean; disabled?: boolean; change: (value: boolean) => void
}) {
  return <label className="toggle">
    <span><strong>{title}</strong><small>{detail}</small></span>
    <input type="checkbox" role="switch" checked={value} disabled={disabled} onChange={e => change(e.target.checked)} />
    <span className="switch-decor" aria-hidden="true" />
  </label>
}
