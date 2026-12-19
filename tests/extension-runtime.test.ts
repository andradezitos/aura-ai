import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { extensionPort } from '../src/browser/runtime.ts'
import { pageBridge, type BridgeRequest } from '../src/browser/dom.ts'
import { planWithModel } from '../src/browser/model.ts'
import type { PlanInput } from '../src/core/types.ts'

function fakeGlobal(t: TestContext, name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  })
}

test('anexar outra aba descarta a leitura se ela navega dentro do mesmo site', async t => {
  const tab = { id: 42, title: 'Nota A', url: 'https://example.test/notas/a', active: false }
  let injections = 0
  let inspected = false
  fakeGlobal(t, 'chrome', {
    runtime: { id: 'fixture' },
    permissions: { request: async () => true },
    tabs: { get: async () => tab },
    scripting: { executeScript: async ({ func, args }: { func: typeof pageBridge; args: [BridgeRequest] }) => {
      // Same origin, different document by the time Chrome runs the isolated-world callback.
      injections++
      fakeGlobal(t, 'location', new URL('https://example.test/notas/b'))
      fakeGlobal(t, 'document', { querySelector() { inspected = true; throw Error('não deveria ler esta nota') } })
      return [{ result: func(...args), documentId: 'nota-b' }]
    } },
  })
  await assert.rejects(extensionPort().captureTab(tab), /aba mudou/i)
  assert.equal(injections, 1)
  assert.equal(inspected, false, 'do not traverse the DOM of a different document')
})

test('ler a aba ativa descarta a leitura se ela navega dentro do mesmo site', async t => {
  const tab = { id: 42, title: 'Nota A', url: 'https://example.test/notas/a', active: true }
  let inspected = false
  fakeGlobal(t, 'chrome', {
    runtime: { id: 'fixture' },
    tabs: { query: async () => [tab] },
    scripting: { executeScript: async ({ func, args }: { func: typeof pageBridge; args: [BridgeRequest] }) => {
      fakeGlobal(t, 'location', new URL('https://example.test/notas/b'))
      fakeGlobal(t, 'document', { querySelector() { inspected = true; return null }, body: null })
      return [{ result: func(...args), documentId: 'nota-b' }]
    } },
  })
  await assert.rejects(extensionPort().captureActive(), /aba mudou/i)
  assert.equal(inspected, false, 'do not traverse the DOM of a different document')
})

test('ler a aba ativa sem URL visível orienta o usuário sem pedir novas permissões', async t => {
  const tab = { id: 42, active: true }
  const inject = t.mock.fn(async () => [])
  const request = t.mock.fn(async () => false)
  fakeGlobal(t, 'chrome', {
    runtime: { id: 'fixture' },
    tabs: { query: async () => [tab] },
    permissions: { request },
    scripting: { executeScript: inject },
  })
  await assert.rejects(extensionPort().captureActive(), /clique no ícone da Aura/i)
  assert.equal(inject.mock.callCount(), 0, 'do not read without a URL to bind')
  assert.equal(request.mock.callCount(), 0, 'do not request additional permissions')
})

test('o painel lê a aba da sua janela, não a última janela com foco', async t => {
  const queries: unknown[] = []
  fakeGlobal(t, 'chrome', {
    runtime: { id: 'fixture' },
    tabs: { query: async (query: unknown) => { queries.push(query); return [] } },
    permissions: { request: async () => true },
  })
  const browser = extensionPort()
  await assert.rejects(browser.captureActive(), /aba ativa/)
  await browser.listTabs()
  assert.deepEqual(queries, [{active: true, currentWindow: true}, {currentWindow: true}])
})

test('revogação não anuncia sucesso se o navegador recusar remover a listagem de abas', async t => {
  fakeGlobal(t, 'chrome', {
    runtime: { id: 'fixture' },
    permissions: { getAll: async () => ({ permissions: ['storage', 'tabs'], origins: [] }), remove: async () => false },
  })
  await assert.rejects(extensionPort().forgetSites!(), /revogar/i)
})

test('revogação inclui sites e tabs e preserva as permissões obrigatórias', async t => {
  const removed: unknown[] = []
  const origins = ['https://example.test/*']
  fakeGlobal(t, 'chrome', {
    runtime: { id: 'fixture' },
    permissions: {
      getAll: async () => removed.length ? {permissions: ['storage']} : {permissions: ['storage', 'tabs'], origins},
      remove: async (permission: unknown) => { removed.push(permission); return true },
    },
  })
  assert.equal(await extensionPort().forgetSites!(), 1)
  assert.deepEqual(removed, [{ origins, permissions: ['tabs'] }])
})

const input: PlanInput = {
  prompt: 'Resuma o texto.', intents: ['summary'], notes: [],
  pages: [{ title: 'Exemplo', origin: 'https://example.test', text: 'Uma nota.', selection: '', headings: [], links: [], fields: [], tables: [] }],
}
const plan = { title:'Resumo', answer:'Uma nota.', steps:[{ title:'Ler', detail:'Ler a nota.' }], changes:[] }
function setupModel(t: TestContext) {
  fakeGlobal(t, 'chrome', { runtime: { id: 'fixture' }, storage: { session: { get: async () => ({ auraGatewayToken: 'fixture' }) } } })
}
const run = (signal = new AbortController().signal, progress = (_n: number) => {}) =>
  planWithModel(input, 8787, 'ollama', signal, progress)

test('serviço com evento NDJSON inválido dá orientação em português, sem expor a linha', async t => {
  setupModel(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('texto de teste inválido em vez de JSON\n'))
  await assert.rejects(run(), /^Error: O serviço local retornou uma resposta inválida\./)
  assert.equal(fetch.mock.callCount(), 1)
})

test('conexão perdida durante streaming interrompe o plano e permite nova tentativa manual', async t => {
  setupModel(t)
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream<Uint8Array>({
    pull(controller) { controller.error(new TypeError('fixture network failure')) },
  })))
  await assert.rejects(run(), /conexão com o serviço local foi interrompida/i)
})

test('tempo esgotado não é reportado como serviço desligado', async t => {
  setupModel(t)
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort(new DOMException('fixture', 'TimeoutError')))
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    init.signal!.throwIfAborted()
    return new Response()
  })
  await assert.rejects(run(), /tempo de resposta/i)
})

test('cancelar antes da solicitação não inicia uma chamada ao modelo', async t => {
  setupModel(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('chamada inesperada') })
  await assert.rejects(run(AbortSignal.abort()), (error: unknown) => error instanceof DOMException && error.name === 'AbortError')
  assert.equal(fetch.mock.callCount(), 0)
})

test('um novo pedido pode concluir normalmente depois de um stream interrompido', async t => {
  setupModel(t)
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async () => new Response(++attempts === 1
    ? '{"type":"progress","received":0}\n' : [JSON.stringify({ type:'progress', received:7 }), JSON.stringify({ type:'result', plan }), ''].join('\n')))
  const received: number[] = []
  await assert.rejects(run(), /interrompida/)
  assert.deepEqual(await run(undefined, n => received.push(n)), plan)
  assert.deepEqual(received, [7])
})
