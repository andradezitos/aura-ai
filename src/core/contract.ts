import { bounded, httpUrl, intents, limits, type Change, type FieldType, type Intent, type PageData, type Plan, type PlanInput } from './types.ts'
import { validChanges } from './planner.ts'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Objeto inválido.')
  return value as Record<string, unknown>
}

function string(value: unknown, cap: number) {
  if (typeof value !== 'string') throw new Error('Texto inválido.')
  return bounded(value, cap)
}

function array(value: unknown, cap: number) {
  if (!Array.isArray(value) || value.length > cap) throw new Error('Lista inválida.')
  return value as unknown[]
}

const fieldTypes: readonly FieldType[] = ['text', 'email', 'tel', 'url', 'textarea']

function pageData(value: unknown, allowFields: boolean, index: number): PageData {
  const page = object(value)
  const source = string(page.origin, 400)
  const origin = httpUrl(source)
  if (source && !origin) throw new Error('Origem inválida.')
  const text = (value: unknown[], cap: number) => value.map(item => string(item, cap))
  return {
    title: string(page.title, 150),
    origin: origin?.origin ?? '',
    text: string(page.text, limits.pageText),
    selection: string(page.selection, limits.selection),
    headings: text(array(page.headings, limits.headings), 140),
    links: array(page.links, limits.links).flatMap(item => {
      const link = object(item)
      const url = httpUrl(string(link.url, 600))
      // The model does not need paths or query parameters to reason over a page.
      return url ? [{ text: string(link.text, 110), url: url.origin }] : []
    }),
    tables: array(page.tables, limits.tables).map(item => {
      const table = object(item)
      return {
        caption: string(table.caption, 120),
        columns: text(array(table.columns, limits.columns), limits.cell),
        rows: array(table.rows, limits.rows).map(row => text(array(row, limits.columns), limits.cell)),
        rowCount: typeof table.rowCount === 'number' && Number.isSafeInteger(table.rowCount) && table.rowCount >= 0
          ? Math.min(table.rowCount, limits.tableRows) : undefined,
        columnCount: typeof table.columnCount === 'number' && Number.isSafeInteger(table.columnCount) && table.columnCount > 0
          ? Math.min(table.columnCount, limits.tableColumns) : undefined,
        sampled: table.sampled === true,
      }
    }),
    fields: allowFields && index === 0 && origin ? array(page.fields, limits.fields).map(item => {
      const field = object(item)
      const id = string(field.id, 8)
      const type = string(field.type, 10) as FieldType
      if (!/^f[1-9]\d?$/.test(id) || !fieldTypes.includes(type)) throw new Error('Campo inválido.')
      return { id, type, label: string(field.label, 100), occupied: field.occupied === true }
    }) : [],
  }
}

export function parseInput(value: unknown): PlanInput {
  const input = object(value)
  const prompt = string(input.prompt, limits.prompt)
  const steps = array(input.intents, limits.flowSteps).map(item => string(item, 20) as Intent)
  const pages = array(input.pages, limits.pages)
  if (!prompt || !steps.length || !steps.every(step => intents.some(intent => intent.id === step)) || !pages.length) {
    throw new Error('A tarefa, as etapas ou as páginas estão incompletas.')
  }
  return {
    prompt,
    intents: steps,
    pages: pages.map((page, index) => pageData(page, steps.includes('fill'), index)),
    notes: array(input.notes, limits.notes).map(note => string(note, limits.note)).filter(Boolean),
    computed: typeof input.computed === 'string' ? string(input.computed, 6000) : undefined,
  }
}

export function parsePlan(value: unknown, input: PlanInput): Plan {
  const plan = object(value)
  const title = string(plan.title, 120)
  const answer = string(plan.answer, 10000)
  const steps = array(plan.steps, 8).map(item => {
    const step = object(item)
    return { title: string(step.title, 120), detail: string(step.detail, 260) }
  })
  if (!title || !answer || !steps.length || steps.some(step => !step.title || !step.detail)) {
    throw new Error('O modelo retornou um plano incompleto.')
  }
  const candidates: Change[] = array(plan.changes, limits.changes).map(item => {
    const entry = object(item)
    const value = typeof entry.value === 'string' ? entry.value : ''
    return { fieldId: string(entry.fieldId, 8), value }
  })
  const changes = input.intents.includes('fill') ? validChanges(candidates, input.pages[0].fields) : []
  return { title, answer, steps, changes }
}

const textSchema = { type: 'string' } as const
function shape(properties: Record<string, object>) {
  return {
    type: 'object', properties, additionalProperties: false, required: Object.keys(properties),
  }
}
export const planSchema = shape({
  title: textSchema,
  steps: { type: 'array', items: shape({ title: textSchema, detail: textSchema }) },
  answer: textSchema,
  changes: { type: 'array', items: shape({ fieldId: textSchema, value: textSchema }) },
})
