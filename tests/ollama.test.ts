import assert from 'node:assert/strict'
import test from 'node:test'
import { isLocalModel, runOllama } from '../server/ollama.ts'
import type { Plan, PlanInput } from '../src/core/types.ts'

const input: PlanInput = {
  prompt: 'Resumo', intents: ['summary'], notes: [],
  pages: [{ title: 'Notas.md', origin: '', text: 'Plano de campanha.', selection: '', headings: [], links: [], tables: [], fields: [] }],
}
const result: Plan = { title: 'Resumo', steps: [{ title: 'Leitura', detail: 'Ata' }], answer: 'Plano de campanha.', changes: [] }
const base = { port: 11434, model: 'qwen3:4b', signal: new AbortController().signal }

test('Ollama verifica o modelo antes de enviar o contexto e valida respostas com streaming', async () => {
  const calls: string[] = []
  const fetcher: typeof fetch = async (url, options) => {
    calls.push(String(url))
    assert.equal(options?.redirect, 'error')
    const request = JSON.parse(String(options?.body))
    assert.equal(request.model, base.model)
    if (String(url).endsWith('/api/show')) {
      assert.equal(request.messages, undefined)
      return Response.json({ capabilities: ['completion'] })
    }
    assert.equal(request.format.type, 'object')
    assert.equal(request.stream, true)
    assert.match(request.messages[1].content, /Plano de campanha/)
    const data = JSON.stringify(result)
    return new Response([
      { message: { content: data.slice(0, 40) }, done: false },
      { message: { content: data.slice(40) }, done: false },
      { done: true },
    ].map(event => JSON.stringify(event)).join('\n'))
  }
  assert.deepEqual(await runOllama(input, { ...base, fetcher }), result)
  assert.deepEqual(calls, ['http://127.0.0.1:11434/api/show', 'http://127.0.0.1:11434/api/chat'])
})

test('Ollama recusa modelos hospedados e bloqueia o envio de conteúdo nesses casos', async () => {
  assert.equal(isLocalModel('qwen3:4b'), true)
  assert.equal(isLocalModel('dev/qwen3:4b'), true)
  assert.equal(isLocalModel('gpt-oss:120b-cloud'), false)
  assert.equal(isLocalModel('qwen3:cloud'), false)
  assert.equal(isLocalModel('https://remote.example/model'), false)
  await assert.rejects(runOllama(input, {
    ...base, fetcher: async (url, options) => {
      assert.match(String(url), /\/api\/show$/)
      assert.equal(JSON.parse(String(options?.body)).messages, undefined)
      return Response.json({ remote_host: 'ollama.com', remote_model: 'cloud' })
    },
  }), /modelo informado é remoto/)
})
