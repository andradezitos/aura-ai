import { parsePlan } from '../core/contract.ts'
import { lines } from '../core/streams.ts'
import type { ModelProvider, Plan, PlanInput } from '../core/types.ts'
import { sessionToken } from './storage.ts'

export async function planWithModel(
  input: PlanInput,
  port: number,
  provider: ModelProvider,
  signal: AbortSignal,
  progress: (received: number) => void,
): Promise<Plan> {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Configure a porta do serviço local.')
  const token = await sessionToken()
  if (!token) throw new Error('Informe o token do serviço local em Capacidades.')
  const endpoint = `http://127.0.0.1:${port}/v1/plan`
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      headers: modelHeaders(token, provider, chrome.runtime.id),
      body: JSON.stringify(input),
      signal: AbortSignal.any([signal, AbortSignal.timeout(provider === 'ollama' ? 180_000 : 65_000)]),
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error('Não foi possível conectar ao serviço local. Verifique se ele está em execução.')
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { error?: unknown } | null
    throw new Error(typeof error?.error === 'string' ? error.error : 'O serviço local recusou a solicitação.')
  }
  if (!response.body) throw new Error('O serviço local retornou uma resposta vazia.')
  for await (const line of lines(response.body)) {
    if (!line.trim()) continue
    const event = JSON.parse(line)
    if (event.type === 'progress' && Number.isFinite(event.received)) progress(event.received)
    if (event.type === 'error') throw new Error(event.message)
    if (event.type === 'result') return parsePlan(event.plan, input)
  }
  throw new Error('A resposta da IA foi interrompida.')
}

export function modelHeaders(token: string, provider: ModelProvider, extensionId: string) {
  return {
    'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
    'X-Aura-Extension': extensionId, 'X-Aura-Provider': provider,
  }
}
