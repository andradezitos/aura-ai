export const intents = [
  { id: 'summary', label: 'Resumir conteúdo', short: 'Resumir' },
  { id: 'links', label: 'Extrair links', short: 'Extrair' },
  { id: 'compare', label: 'Comparar informações', short: 'Comparar' },
  { id: 'metrics', label: 'Analisar tabelas', short: 'Tabelas' },
  { id: 'checklist', label: 'Extrair próximos passos', short: 'Checklist' },
  { id: 'answer', label: 'Responder sobre as fontes', short: 'Perguntar' },
  { id: 'draft', label: 'Escrever rascunho', short: 'Rascunho' },
  { id: 'fill', label: 'Preparar formulário', short: 'Preencher' },
] as const

export type Intent = typeof intents[number]['id']
export type Mode = 'auto' | Intent
export type View = 'task' | 'flows' | 'capabilities' | 'activity' | 'canvas' | 'data'
export type ModelProvider = 'openai' | 'ollama'
export type Provider = 'local' | ModelProvider
export const providerNames: Record<Provider, string> = { local: 'Modo local', openai: 'OpenAI', ollama: 'Ollama' }

export const limits = {
  pages: 4,
  prompt: 2000,
  pageText: 7000,
  selection: 2500,
  headings: 18,
  links: 30,
  tables: 4,
  rows: 18,
  columns: 8,
  cell: 160,
  fields: 24,
  changes: 12,
  value: 600,
  notes: 20,
  note: 500,
  flowSteps: 5,
  activity: 400,
  flows: 50,
  drafts: 50,
  fileBytes: 15 * 1024 * 1024,
  tableRows: 20_000,
  tableColumns: 40,
  tableCells: 250_000,
} as const

export type FieldType = 'text' | 'email' | 'tel' | 'url' | 'textarea'
export interface Field {
  id: string
  label: string
  type: FieldType
  occupied: boolean
}

export interface DataTable {
  caption: string
  columns: string[]
  rows: string[][]
  rowCount?: number
  columnCount?: number
  decimal?: 'br' | 'international'
  sampled?: boolean
}

export interface PageData {
  title: string
  origin: string
  text: string
  selection: string
  headings: string[]
  links: { text: string; url: string }[]
  tables: DataTable[]
  fields: Field[]
}

export interface Capture {
  page: PageData
  token: string
  tabId: number
  documentId: string
  file?: { id: string; kind: 'pdf' | 'csv' | 'tsv' | 'txt' | 'md' | 'xlsx' | 'json'; detail: string }
}

export function captureKey(capture: Capture) {
  return capture.file ? capture.file.id : `tab-${capture.tabId}`
}

export interface Change {
  fieldId: string
  value: string
}

export interface PatchResult {
  applied: number
  error?: string
}

export interface PlanInput {
  prompt: string
  intents: Intent[]
  pages: PageData[]
  notes: string[]
  computed?: string
}

export interface Plan {
  title: string
  steps: { title: string; detail: string }[]
  answer: string
  changes: Change[]
}

export interface Note {
  id: string
  text: string
  updatedAt: number
}

export interface Flow {
  id: string
  title: string
  prompt: string
  intents: Intent[]
  updatedAt: number
}

export interface Draft {
  id: string
  title: string
  text: string
  updatedAt: number
}

export type EventKind = 'plan' | 'error' | 'review' | 'applied' | 'declined' | 'stale'
export interface Activity {
  id: string
  at: number
  kind: EventKind
  title: string
  origin?: string
  flow?: string
  count?: number
}

export interface Settings {
  multiTab: boolean
  fill: boolean
  provider: Provider
  port: number
}

export function intentLabel(intent: Intent) {
  return intents.find(entry => entry.id === intent)?.label ?? 'Analisar página'
}

export function normalize(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
}

export function httpUrl(value: string) {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export function bounded(value: string, max: number) {
  return value.trim().slice(0, max)
}
