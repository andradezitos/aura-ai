import { parsePlan, planSchema } from '../src/core/contract.ts'
import { lines } from '../src/core/streams.ts'
import type { Plan, PlanInput } from '../src/core/types.ts'

import { plannerInstruction } from './instructions.ts'

interface Options {
  key: string
  model: string
  signal: AbortSignal
  onProgress: (received: number) => void
  fetcher?: typeof fetch
}

export async function runOpenAI(input: PlanInput, { key, model, signal, onProgress, fetcher = fetch }: Options): Promise<Plan> {
  const response = await fetcher('https://api.openai.com/v1/responses', {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      instructions: plannerInstruction,
      input: JSON.stringify(input),
      text: { format: { type: 'json_schema', name: 'aura_plan', strict: true, schema: planSchema } },
      store: false,
      stream: true,
      max_output_tokens: 4600,
    }),
    signal,
  })
  if (!response.ok) {
    await response.body?.cancel()
    if ([401, 403].includes(response.status)) throw new Error('A OpenAI recusou a chave ou o acesso ao modelo configurado.')
    if (response.status === 429) throw new Error('A OpenAI atingiu um limite. Verifique a cota e tente novamente.')
    throw new Error(`O serviço da OpenAI retornou HTTP ${response.status}. Confira o modelo e tente novamente.`)
  }
  if (!response.body) throw new Error('A OpenAI retornou uma resposta vazia.')

  let buffer = ''
  let completed = false
  let lastProgress = 0
  for await (const line of lines(response.body)) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    const event = JSON.parse(data)
    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
      buffer += event.delta
      if (buffer.length > 38_000) throw new Error('O plano da IA excedeu o limite.')
      if (buffer.length - lastProgress >= 80) {
        lastProgress = buffer.length
        onProgress(buffer.length)
      }
    }
    if (event.type === 'response.refusal.delta' || event.type === 'response.refusal.done') throw new Error('A IA recusou gerar esse plano.')
    if (event.type === 'response.incomplete' || event.type === 'response.failed' || event.type === 'error') {
      throw new Error('A OpenAI interrompeu a geração. Experimente um pedido mais curto.')
    }
    if (event.type === 'response.completed') {
      completed = true
      break
    }
  }
  if (!completed || !buffer.trim()) throw new Error('A IA não concluiu um plano utilizável.')
  onProgress(buffer.length)
  return parsePlan(JSON.parse(buffer), input)
}
