import { bounded, normalize, type DataTable, type PageData } from './types.ts'

const format = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 })
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const leading = /^(?:R\$\s*|US\$\s*|\$\s*|€\s*)/
const isNegative = /^\(.+\)$/
type Decimal = 'br' | 'international'
type Unit = 'number' | 'percent' | 'brl' | 'usd' | 'eur'
const currencySymbols = { usd: 'US$', eur: '€' }

export function tableDecimal(table: DataTable, values: string[]): Decimal {
  if (table.decimal) return table.decimal
  for (const value of values.slice(0, 300)) {
    if (value.includes('R$') || /\d,\d{1,2}%?$/.test(value) || /\d\.\d{3},\d/.test(value)) return 'br'
    if (/\d\.\d{1,2}%?$/.test(value) || /\d,\d{3}\.\d/.test(value)) return 'international'
  }
  return 'br'
}

export function readNumber(source: string, decimal: Decimal) {
  const text = source.replace(/[\u00A0\u202F]/g, ' ').trim()
  const amount = text.replace(/^\((.*)\)$/, '$1').trim()
  const prefixSign = /^[+-]/.test(amount) ? amount[0] : ''
  const unsigned = prefixSign ? amount.slice(1).trimStart() : amount
  const unit: Unit = unsigned.endsWith('%') ? 'percent' : unsigned.startsWith('R$') ? 'brl'
    : unsigned.startsWith('€') ? 'eur' : /^(?:US)?\$/.test(unsigned) ? 'usd' : 'number'
  const numeric = prefixSign + unsigned.replace(leading, '').replace(/%$/, '').trim()
  if (/^[+-]?0\d/.test(numeric)) return null
  if (!/^[+-]?\d[\d.,]*$/.test(numeric)) return null
  const comma = numeric.lastIndexOf(',')
  const period = numeric.lastIndexOf('.')
  let cleaned = numeric
  if (comma !== -1 && period !== -1) {
    const br = comma > period
    const pattern = br ? /^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/ : /^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/
    if (!pattern.test(numeric)) return null
    cleaned = br ? numeric.replaceAll('.', '').replace(',', '.') : numeric.replaceAll(',', '')
  } else if (comma !== -1 || period !== -1) {
    const mark = comma !== -1 ? ',' : '.'
    const preferredGrouping = decimal === 'br' ? '.' : ','
    const parts = numeric.split(mark)
    const grouped = (parts.length > 2 || (mark === preferredGrouping && /^\d{3}$/.test(parts[1]))) &&
      /^[+-]?\d{1,3}$/.test(parts[0]) && parts.slice(1).every(part => /^\d{3}$/.test(part))
    if (!grouped && (parts.length !== 2 || !parts[1])) return null
    cleaned = grouped ? parts.join('') : parts.join('.')
  }
  const value = Number(cleaned) * (isNegative.test(text) ? -1 : 1)
  return Number.isFinite(value) && Math.abs(value) <= 1e12 ? { value, unit } : null
}

function display(value: number, unit: Unit) {
  if (unit === 'brl') return money.format(value)
  if (unit === 'percent') return format.format(value) + '%'
  if (unit !== 'number') return currencySymbols[unit] + ' ' + format.format(value)
  return format.format(value)
}

export interface ColumnStats {
  index: number
  label: string
  filled: number
  empty: number
  numeric?: { count: number; sum: string | null; mean: string; min: string; max: string }
  common?: { label: string; count: number }[]
}
const looksLikeId = /(?:^|[\s_-])(?:id|cpf|cnpj|cep|sku|codigo|telefone)(?:$|[\s_-])/

export function analyzeTable(table: DataTable): ColumnStats[] {
  const width = Math.max(table.columns.length, table.rows.reduce((max, row) => Math.max(max, row.length), 0))
  return Array.from({ length: width }, (_, index) => {
    const label = table.columns[index] || `Coluna ${index + 1}`
    const values = table.rows.map(row => row[index]?.trim() ?? '').filter(Boolean)
    const base = { index, label, filled: values.length, empty: table.rows.length - values.length }
    if (values.length === 0) return base
    if (!looksLikeId.test(normalize(label))) {
      const decimal = tableDecimal(table, values)
      const parsed = values.map(value => readNumber(value, decimal))
      const first = parsed[0]?.unit
      if (first && parsed.every(entry => entry?.unit === first)) {
        let total = 0, min = Infinity, max = -Infinity
        for (const entry of parsed) {
          const value = entry!.value
          total += value
          min = Math.min(min, value)
          max = Math.max(max, value)
        }
        return {
          ...base,
          numeric: {
            count: parsed.length,
            sum: first === 'percent' ? null : display(total, first),
            mean: display(total / parsed.length, first),
            min: display(min, first),
            max: display(max, first),
          },
        }
      }
    }
    const counts = new Map<string, { label: string; count: number }>()
    for (const value of values) {
      const key = normalize(value)
      const entry = counts.get(key)
      if (entry) entry.count++
      else counts.set(key, { label: bounded(value, 70), count: 1 })
    }
    const common = [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR')).slice(0, 3)
    return { ...base, common }
  })
}

export function tableRowsLabel(table: DataTable) {
  const visible = table.rows.length.toLocaleString('pt-BR')
  const total = table.rowCount && table.rowCount > table.rows.length ? ` de ${table.rowCount.toLocaleString('pt-BR')} conhecidas` : table.sampled ? ' · amostra' : ''
  return `${visible} ${table.rows.length === 1 ? 'linha analisada' : 'linhas analisadas'}${total}`
}

export function describeMetrics(pages: PageData[]) {
  const sections = pages.flatMap(page => page.tables.map(table => {
    const columns = analyzeTable(table)
    const numeric = columns.filter(column => column.numeric)
    const other = columns.filter(column => !column.numeric && column.filled)
    const lines = [...numeric, ...other].slice(0, 12).map(column => {
      const stats = column.numeric
      if (stats) {
        const total = stats.sum === null ? '' : ` · total ${stats.sum}`
        const empty = column.empty ? ` · ${column.empty} vazias` : ''
        return `• ${column.label}: ${stats.count} valores${total} · média ${stats.mean} · mín. ${stats.min} · máx. ${stats.max}${empty}`
      }
      const list = column.common?.map(value => `${value.label} (${value.count})`).join(', ') ?? ''
      return `• ${column.label}: ${list}${column.empty ? ` · ${column.empty} vazias` : ''}`
    })
    return [`${page.title} · ${table.caption || 'Tabela'}`, tableRowsLabel(table), ...lines].join('\n')
  }))
  return sections.join('\n\n') || 'Anexe um CSV, uma planilha ou uma página com tabela para calcular as métricas.'
}

function protectSpreadsheet(value: string) {
  // Preserve real negative numbers. Prefix formula-like text for spreadsheet apps.
  return /^[\p{White_Space}\p{Cf}\u0000-\u001F]*[=+@-]|^[\t\r\n]/u.test(value) && !/^-[0-9]+(?:[.,][0-9]+)?$/.test(value)
    ? "'" + value : value
}

export function toCsv(table: DataTable, indexes = table.rows.map((_, index) => index)) {
  const width = Math.max(table.columns.length, table.rows.reduce((max, row) => Math.max(max, row.length), 0))
  const headers = Array.from({ length: width }, (_, index) => table.columns[index] || `Coluna ${index + 1}`)
  const quote = (value: string) => '"' + protectSpreadsheet(value).replaceAll('"', '""') + '"'
  return '\uFEFF' + [headers, ...indexes.map(index => table.rows[index])].map(row =>
    Array.from({ length: width }, (_, index) => quote(row[index] ?? '')).join(';'),
  ).join('\r\n') + '\r\n'
}
