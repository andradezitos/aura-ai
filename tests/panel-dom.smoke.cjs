/* Opt-in smoke for the built extension panel, using synthetic browser APIs. See panel-dom-smoke.md. */
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { resolve } = require('node:path')
const test = require('node:test')
const { JSDOM } = require('jsdom')
const { buildSync } = createRequire(resolve('package.json'))('esbuild')

const entry = buildSync({
  entryPoints: ['dist/extension/panel.js'],
  format: 'iife',
  minify: true,
  bundle: true,
  write: false,
  outfile: 'panel-fixture.js',
  logLevel: 'silent',
}).outputFiles[0].text

const fixtureUrl = 'https://page.fixture.invalid/leituras/exemplo'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(check) {
  for (let i = 0; i < 200; i++) {
    const value = check()
    if (value) return value
    await pause(10)
  }
  throw new Error('UI fixture did not reach: ' + String(check))
}

async function setup({ provider = 'local', discloseUrl = true } = {}) {
  const page = {
    title: 'Amostra da página',
    origin: new URL(fixtureUrl).origin,
    text: 'Resumo do material da aba: este texto está na fonte inteira, fora da seleção.',
    selection: 'Trecho selecionado.',
    headings: [], links: [], tables: [], fields: [],
  }
  const dom = new JSDOM('<!doctype html><html lang="pt-BR"><body><div id="root"></div></body></html>', {
    url: 'https://ui.fixture.invalid',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window
  const d = w.document
  w.HTMLElement.prototype.scrollTo = () => {}
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  w.HTMLDialogElement.prototype.close = function () { this.open = false }
  Object.defineProperty(w.navigator, 'locks', { value: { request: async (_key, run) => run() } })
  Object.assign(w, { TextDecoder, TextEncoder, AbortSignal, AbortController })
  const local = {
    'aura.v1.settings': { provider, multiTab: true, fill: true, port: 8787 },
    'aura.v1.notes': [{ id: 'n', text: 'Uma nota revisada.', updatedAt: 1 }],
  }
  const listeners = new Set()
  const sent = []
  const scriptCalls = []
  const permissionRequests = []
  const tab = discloseUrl ? { id: 1, url: fixtureUrl, active: true } : { id: 1, active: true }
  const write = async changes => {
    Object.assign(local, changes)
    const events = Object.fromEntries(Object.keys(changes).map(key => [key, {}]))
    for (const notify of listeners) notify(events, 'local')
  }
  w.chrome = {
    runtime: { id: 'a'.repeat(32) },
    storage: {
      local: { get: async key => ({ [key]: local[key] }), set: write },
      session: { get: async () => ({ auraGatewayToken: 'synthetic-local-token-for-smoke' }) },
      onChanged: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) },
    },
    tabs: { query: async () => [tab] },
    permissions: { request: async request => { permissionRequests.push(request); return false } },
    scripting: {
      executeScript: async invocation => {
        scriptCalls.push(invocation)
        return [{ documentId: 'fixture', result: { kind: 'capture', token: 'fixture-token', page: structuredClone(page) } }]
      },
    },
  }
  // Only model responses are stubbed here; do not call a real provider or evaluate any external page.
  w.fetch = async (url, args) => {
    assert.equal(url, 'http://127.0.0.1:8787/v1/plan')
    sent.push(JSON.parse(args.body))
    return new Response(JSON.stringify({
      type: 'result',
      plan: {
        title: 'Revisão local',
        answer: 'Resultado da fixture.',
        steps: [{ title: 'Análise', detail: 'Somente dados sintéticos.' }],
        changes: [],
      },
    }) + '\n')
  }
  w.eval(entry)
  await waitFor(() => d.querySelector('h1'))

  const button = (label, where = d) => [...where.querySelectorAll('button')]
    .find(node => node.textContent.trim() === label || node.getAttribute('aria-label') === label)
  const click = async (label, where = d) => {
    const node = await waitFor(() => {
      const node = button(label, where)
      return node && !node.disabled && node
    })
    node.click()
  }
  const attachment = () => d.querySelector('.attachment-title')
  const attach = async () => {
    await click('Ler aba atual')
    await waitFor(attachment)
  }
  const dialog = () => waitFor(() => d.querySelector('dialog[open]'))
  return { d, sent, scriptCalls, permissionRequests, write, click, attach, attachment, dialog, close: () => w.close() }
}

test('nova tarefa separa as fontes e devolve foco ao pedido', async () => {
  const ui = await setup()
  try {
    await ui.attach()
    assert.equal(ui.scriptCalls[0]?.args[0]?.expectedHref, fixtureUrl)
    const selectOnly = ui.d.querySelector('.context-card input[type=checkbox]')
    selectOnly.click()
    assert.equal(selectOnly.checked, true)
    await ui.click('Resumir página')
    await ui.click('Nova tarefa')
    const region = ui.d.querySelector('[aria-label="Contexto da tarefa"]')
    await waitFor(() => region.textContent.includes('0 fontes'))
    assert.equal(ui.attachment(), null)
    assert.equal(region.querySelector('input[type=checkbox]'), null)
    assert.equal(ui.d.querySelector('[aria-label="Pedido para a Aura"]'), ui.d.activeElement)
    assert.match(region.textContent, /sem chave/i)
  } finally { ui.close() }
})

test('contexto mostra página inteira ou seleção conforme a escolha', async () => {
  const ui = await setup()
  try {
    await ui.attach()
    ui.attachment().click()
    const full = await ui.dialog()
    assert.match(full.querySelector('.context-text').textContent, /fora da seleção/)
    await ui.click('Fechar', full)
    await waitFor(() => !ui.d.querySelector('dialog[open]'))
    ui.d.querySelector('.context-card input[type=checkbox]').click()
    ui.attachment().click()
    const selected = await ui.dialog()
    assert.equal(selected.querySelector('.context-text').textContent, 'Trecho selecionado.')
  } finally { ui.close() }
})

test('consentimento mostra e envia só as notas aprovadas; cancelar não envia nada', async () => {
  const ui = await setup({ provider: 'openai' })
  try {
    await ui.attach()
    await ui.click('Resumir página')
    let dialog = await ui.dialog()
    let optIn = dialog.querySelector('input[type=checkbox]')
    assert.equal(optIn.checked, false)
    optIn.click()
    await waitFor(() => dialog.textContent.includes('Uma nota revisada.'))
    await ui.click('Cancelar', dialog)
    await waitFor(() => !ui.d.querySelector('dialog[open]'))
    assert.deepEqual(ui.sent, [])

    await ui.click('Resumir página')
    dialog = await ui.dialog()
    optIn = dialog.querySelector('input[type=checkbox]')
    assert.equal(optIn.checked, false)
    optIn.click()
    await waitFor(() => dialog.textContent.includes('Uma nota revisada.'))
    await ui.write({
      'aura.v1.notes': [{ id: 'n', text: 'Nota diferente.', updatedAt: 5 }],
      'aura.v1.settings': { provider: 'openai', multiTab: false, fill: true, port: 8787 },
    })
    // Wait until the UI processes the cross-panel storage notification before approving.
    const sources = ui.d.querySelector('[aria-label="Contexto da tarefa"]')
    await waitFor(() => !sources.textContent.includes('Escolher abas'))
    assert.doesNotMatch(dialog.textContent, /Nota diferente/)
    await ui.click('Autorizar envio', dialog)
    await waitFor(() => ui.d.querySelector('.result-card'))
    assert.deepEqual(ui.sent.map(request => request.notes), [['Uma nota revisada.']])
  } finally { ui.close() }
})

test('aba ativa sem URL não é lida; o painel orienta sem pedir permissões', async () => {
  const ui = await setup({ discloseUrl: false })
  try {
    await ui.click('Ler aba atual')
    const notice = await waitFor(() => ui.d.querySelector('[role="alert"]'))
    assert.match(notice.textContent, /clique no ícone da Aura naquela aba/i)
    assert.equal(ui.attachment(), null)
    assert.deepEqual(ui.scriptCalls, [])
    assert.deepEqual(ui.permissionRequests, [])
    assert.deepEqual(ui.sent, [])
  } finally { ui.close() }
})
