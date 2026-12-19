import { parsePlan } from '../core/contract.ts'
import { lines } from '../core/streams.ts'
import type { ModelProvider, Plan, PlanInput } from '../core/types.ts'
import { sessionToken } from './storage.ts'

// The gateway emits newline-delimited JSON, not arbitrary text from the provider.
const invalidResponse = 'O serviço local retornou uma resposta inválida. Confira o serviço e tente novamente.'

export async function planWithModel(
  input: PlanInput,
  port: number,
  provider: ModelProvider,
  signal: AbortSignal,
  progress: (received: number) => void,
): Promise<Plan> {
  signal.throwIfAborted()
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Configure a porta do serviço local.')
  const token = await sessionToken()
  signal.throwIfAborted()
  if (!token) throw new Error('Informe o token do serviço local em Capacidades.')
  const endpoint = `http://127.0.0.1:${port}/v1/plan`
  const deadline = AbortSignal.timeout(provider === 'ollama' ? 180_000 : 65_000)
  const requestSignal = AbortSignal.any([signal, deadline])
  let connected = false
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      headers: modelHeaders(token, provider, chrome.runtime.id),
      body: JSON.stringify(input),
      signal: requestSignal,
    })
    connected = true
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { error?: unknown } | null
      throw new Error(typeof error?.error === 'string' ? error.error : 'O serviço local recusou a solicitação.')
    }
    if (!response.body) throw new Error('O serviço local retornou uma resposta vazia.')
    for await (const line of lines(response.body)) {
      requestSignal.throwIfAborted()
      if (!line.trim()) continue
      let event: unknown
      try { event = JSON.parse(line) } catch { throw new Error(invalidResponse) }
      if (!event || typeof event !== 'object' || !('type' in event)) throw new Error(invalidResponse)
      switch (event.type) {
        case 'progress':
          if (!('received' in event) || typeof event.received !== 'number' ||
            !Number.isFinite(event.received) || event.received < 0) throw new Error(invalidResponse)
          progress(event.received)
          break
        case 'error':
          throw new Error('message' in event && typeof event.message === 'string' && event.message.trim()
            ? event.message : 'O serviço não conseguiu concluir a resposta da IA.')
        case 'result':
          if (!('plan' in event)) throw new Error(invalidResponse)
          return parsePlan(event.plan, input)
        default:
          throw new Error(invalidResponse)
      }
    }
    throw new Error('A resposta da IA foi interrompida.')
  } catch (error) {
    signal.throwIfAborted()
    if (deadline.aborted) throw new Error('O modelo excedeu o tempo de resposta. Tente de novo ou reduza o contexto.')
    if (!connected) throw new Error('Não foi possível conectar ao serviço local. Verifique se ele está em execução.')
    if (error instanceof TypeError) throw new Error('A conexão com o serviço local foi interrompida. Confira o serviço e tente novamente.')
    throw error
  }
}

export function modelHeaders(token: string, provider: ModelProvider, extensionId: string) {
  return {
    'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
    'X-Aura-Extension': extensionId, 'X-Aura-Provider': provider,
  }
}
