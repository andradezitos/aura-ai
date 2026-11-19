import { parsePlan, planSchema } from '../src/core/contract.ts'
import { lines } from '../src/core/streams.ts'
import type { Plan, PlanInput } from '../src/core/types.ts'
import { plannerInstruction } from './instructions.ts'

const modelName = /^[A-Za-z0-9][A-Za-z0-9._/:+-]{0,127}$/u
export function isLocalModel(model: string) {
  return modelName.test(model) && !/:cloud$|-cloud(?::|$)/i.test(model) &&
    !model.split('/').slice(0, -1).some(segment => /[.:]/.test(segment))
}

interface LocalModel {
  port: number
  model: string
}
interface Options extends LocalModel {
  signal: AbortSignal
  onProgress?: (received: number) => void
  fetcher?: typeof fetch
}

function endpoint(port: number, path: '/api/show' | '/api/chat') {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('OLLAMA_PORT deve estar entre 1024 e 65535.')
  return `http://127.0.0.1:${port}${path}`
}

async function request(path: '/api/show' | '/api/chat', payload: Record<string, unknown>, options: Options) {
  if (!isLocalModel(options.model)) throw new Error('Configure em OLLAMA_MODEL um modelo instalado localmente.')
  let response: Response
  try {
    response = await (options.fetcher ?? fetch)(endpoint(options.port, path), {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: options.model, ...payload }),
      signal: options.signal,
    })
  } catch (error) {
    if (options.signal.aborted) throw error
    throw new Error('Não alcancei o Ollama em 127.0.0.1. Confira se ele está aberto na porta configurada.')
  }
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 404) throw new Error('O modelo configurado não está instalado no Ollama.')
    throw new Error(`O Ollama retornou HTTP ${response.status}.`)
  }
  return response
}

export async function checkOllama(options: Options) {
  const response = await request('/api/show', { verbose: false }, options)
  const metadata = await response.json()
  if (!metadata || typeof metadata !== 'object') throw new Error('O Ollama retornou metadados inválidos.')
  if (metadata.remote_host || metadata.remote_model || metadata.capabilities?.includes?.('cloud')) {
    throw new Error('O modelo informado é remoto. Selecione um modelo baixado no Ollama.')
  }
}

export async function runOllama(input: PlanInput, options: Options): Promise<Plan> {
  await checkOllama(options)
  const response = await request('/api/chat', {
    messages: [{ role: 'system', content: plannerInstruction }, { role: 'user', content: JSON.stringify(input) }],
    format: planSchema, stream: true, think: false,
    keep_alive: '5m', options: { temperature: 0.2, num_ctx: 8192, num_predict: 4096 },
  }, options)
  if (!response.body) throw new Error('O Ollama não retornou uma resposta.')
  let buffer = '', lastProgress = 0, finished = false
  for await (const line of lines(response.body)) {
    if (!line.trim()) continue
    const event = JSON.parse(line)
    if (event.error) throw new Error('O Ollama interrompeu a geração. Confira o modelo e a memória disponível.')
    if (typeof event.message?.content === 'string') {
      buffer += event.message.content
      if (buffer.length > 38_000) throw new Error('O plano do Ollama excedeu o limite.')
      if (buffer.length >= lastProgress + 80) {
        lastProgress = buffer.length
        options.onProgress?.(buffer.length)
      }
    }
    if (event.done === true) {
      finished = true
      break
    }
  }
  if (!finished || !buffer.trim()) throw new Error('O Ollama não concluiu um plano utilizável.')
  options.onProgress?.(buffer.length)
  return parsePlan(JSON.parse(buffer), input)
}
