import { bounded, intents, limits, normalize, type Flow, type Intent } from './types.ts'

export function exportFlows(flows: Flow[]) {
  return JSON.stringify({
    format: 'aura.flows',
    version: 1,
    flows: flows.map(({ title, prompt, intents: steps }) => ({ title, prompt, steps })),
  }, null, 2) + '\n'
}

export function parseFlows(value: unknown): Omit<Flow, 'id' | 'updatedAt'>[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Arquivo de fluxos inválido.')
  const pack = value as { format?: unknown; version?: unknown; flows?: unknown }
  if (pack.format !== 'aura.flows' || pack.version !== 1 || !Array.isArray(pack.flows) ||
    !pack.flows.length || pack.flows.length > limits.flows) {
    throw new Error('Escolha um JSON exportado pela Aura com até 50 fluxos.')
  }
  return pack.flows.map((row, index) => {
    if (!row || typeof row !== 'object' || typeof row.title !== 'string' || typeof row.prompt !== 'string' ||
      !Array.isArray(row.steps) || !row.steps.length || row.steps.length > limits.flowSteps ||
      !row.steps.every((value: unknown) => intents.some(intent => intent.id === value))) {
      throw new Error(`Configure novamente o fluxo ${index + 1}. Ele contém uma etapa desconhecida ou está incompleto.`)
    }
    const title = bounded(row.title, 90)
    const prompt = bounded(row.prompt, limits.prompt)
    if (!title || !prompt) throw new Error(`O fluxo ${index + 1} precisa de nome e pedido.`)
    return { title, prompt, intents: row.steps as Intent[] }
  })
}

export function appendFlows(current: Flow[], incoming: ReturnType<typeof parseFlows>, create: () => string, at: number) {
  const key = (flow: Pick<Flow, 'title' | 'prompt' | 'intents'>) => JSON.stringify([normalize(flow.title), flow.prompt, flow.intents])
  const known = new Set(current.map(key))
  const added: Flow[] = []
  for (const flow of incoming) {
    const signature = key(flow)
    if (known.has(signature)) continue
    known.add(signature)
    added.push({ ...flow, id: create(), updatedAt: at })
  }
  if (added.length + current.length > limits.flows) throw new Error('Há espaço para até 50 fluxos. Libere espaço antes de importar o arquivo.')
  return { flows: [...added, ...current], added: added.length, duplicates: incoming.length - added.length }
}
