import assert from 'node:assert/strict'
import test from 'node:test'
import { lines } from '../src/core/streams.ts'
import type { Plan, PlanInput } from '../src/core/types.ts'
import { runOpenAI } from '../server/openai.ts'

const input: PlanInput = {
  prompt: 'Resuma a leitura.', intents: ['summary'], notes: [],
  pages: [{ title: 'Página', origin: 'https://example.com', text: 'Exemplo com acentuação.', selection: '', headings: [], links: [], tables: [], fields: [] }],
}
const output: Plan = {
  title: 'Resumo da página', answer: 'A leitura tem acentuação.',
  steps: [{ title: 'Ler página', detail: 'Resumo curto' }],
  changes: [],
}
function bytes(text: string, size = 11) {
  const all = new TextEncoder().encode(text)
  return new ReadableStream<Uint8Array>({ start(controller) {
    for (let offset = 0; offset < all.length; offset += size) controller.enqueue(all.slice(offset, offset + size))
    controller.close()
  } })
}
const frame = (event: object) => 'data: ' + JSON.stringify(event) + '\r\n\r\n'
const signal = new AbortController().signal

test('leitor preserva UTF-8 parcial e encerra por tamanho de quadro', async () => {
  const result = []
  for await (const line of lines(bytes('informação\r\ncotação\nfim', 3))) result.push(line)
  assert.deepEqual(result, ['informação', 'cotação', 'fim'])
  await assert.rejects(async () => {
    for await (const unused of lines(bytes('x'.repeat(100)), 20)) void unused
  }, /excedeu o limite/)
})

test('adaptador usa respostas estruturadas, streaming e não grava pedido na API', async () => {
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    const body = JSON.parse(String(options?.body))
    assert.equal(body.stream, true)
    assert.equal(body.store, false)
    assert.equal(body.text.format.name, 'aura_plan')
    const json = JSON.stringify(output)
    const response = frame({ type: 'response.output_text.delta', delta: json.slice(0, 89) }) +
      frame({ type: 'response.output_text.delta', delta: json.slice(89) }) +
      frame({ type: 'response.completed' })
    return new Response(bytes(response, 7))
  }
  const progress: number[] = []
  const result = await runOpenAI(input, { key: 'ficticia', model: 'teste', signal, fetcher: request, onProgress: n => progress.push(n) })
  assert.deepEqual(result, output)
  assert.equal(progress.at(-1), JSON.stringify(output).length)
})

test('stream interrompido não declara conclusão', async () => {
  await assert.rejects(runOpenAI(input, {
    key: 'ficticia', model: 'teste', signal,
    fetcher: async () => new Response(bytes(frame({ type: 'response.output_text.delta', delta: JSON.stringify(output) }))),
    onProgress() {},
  }), /não concluiu/)
})
