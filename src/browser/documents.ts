import { parseDelimited } from '../core/delimited.ts'
import { bounded, httpUrl, limits, type Capture, type DataTable } from '../core/types.ts'

type FileKind = NonNullable<Capture['file']>['kind']
const fileKinds: FileKind[] = ['pdf', 'csv', 'tsv', 'txt', 'md', 'xlsx', 'json']
export const fileAccept = fileKinds.map(type => '.' + type).join(',')
const textLimit = 32_000

export function readText(buffer: ArrayBuffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer) }
  catch { return new TextDecoder('windows-1252').decode(buffer) }
}

function summarizeText(text: string) {
  const links: Capture['page']['links'] = []
  const seen = new Set<string>()
  const sample = text.slice(0, textLimit)
  for (const match of sample.matchAll(/https?:\/\/[^\s<>()"']+/gu)) {
    const url = httpUrl(match[0].replace(/[.,;!?]+$/, ''))
    if (!url) continue
    const href = (url.origin + url.pathname).slice(0, 600)
    if (seen.has(href)) continue
    seen.add(href)
    links.push({ text: url.hostname, url: href })
    if (links.length === limits.links) break
  }
  return {
    headings: sample.split('\n').flatMap(line => {
      const hit = line.match(/^#{1,4}\s+(.+)/)
      return hit ? [bounded(hit[1], 140)] : []
    }).slice(0, limits.headings),
    links,
  }
}

function fromDelimited(text: string, kind: 'csv' | 'tsv'): DataTable {
  const parsed = parseDelimited(text, {
    delimiter: kind === 'tsv' ? '\t' : undefined,
    maxRows: limits.tableRows + 1, maxColumns: limits.tableColumns,
    maxCells: limits.tableCells, maxCellLength: limits.cell,
  })
  const [header, ...rows] = parsed.rows
  if (!header?.length) throw new Error('O arquivo não contém uma tabela.')
  const width = Math.max(...parsed.rows.map(row => row.length))
  return {
    caption: 'Dados do arquivo',
    columns: Array.from({ length: width }, (_, index) => header[index] || `Coluna ${index + 1}`),
    rows,
    rowCount: rows.length,
    columnCount: parsed.columnCount,
  }
}

function jsonTable(value: unknown): DataTable | null {
  if (!Array.isArray(value) || !value.length || value.some(row => !row || typeof row !== 'object' || Array.isArray(row))) return null
  if (value.length > limits.tableRows) throw new Error('O JSON contém mais de 20.000 registros. Divida o arquivo em partes menores.')
  const records = value as Record<string, unknown>[]
  const keys = new Set<string>()
  for (const row of records) for (const key of Object.keys(row)) {
    if (keys.size <= limits.tableColumns) keys.add(key)
  }
  const columns = [...keys].slice(0, limits.tableColumns)
  if (!columns.length) return null
  if (columns.length * records.length > limits.tableCells) throw new Error('O JSON contém células demais para uma única tabela.')
  return {
    caption: 'Registros JSON',
    columns: columns.map(key => bounded(key, limits.cell)),
    rows: records.map(row => columns.map(key => {
      if (!Object.hasOwn(row, key) || row[key] === null) return ''
      const cell = row[key]
      return bounded(typeof cell === 'object' ? JSON.stringify(cell) : String(cell), limits.cell)
    })),
    rowCount: records.length,
    columnCount: keys.size,
    decimal: 'international',
  }
}

export async function importDocument(file: File, signal?: AbortSignal): Promise<Capture> {
  const kind = file.name.toLowerCase().split('.').at(-1) as FileKind
  if (!fileKinds.includes(kind)) throw new Error('Escolha um arquivo PDF, Excel, CSV, TSV, JSON, TXT ou Markdown.')
  if (!file.size || file.size > limits.fileBytes) throw new Error('Escolha um arquivo com conteúdo e de até 15 MB.')
  signal?.throwIfAborted()
  const buffer = await file.arrayBuffer()
  signal?.throwIfAborted()

  let text = ''
  let detail = ''
  let tables: DataTable[] = []
  if (kind === 'pdf') {
    const { readPdf } = await import('./pdf.ts')
    const pdf = await readPdf(buffer, signal)
    text = pdf.text
    detail = pdf.detail
  } else if (kind === 'xlsx') {
    const { readWorkbook } = await import('./workbook.ts')
    const workbook = readWorkbook(buffer)
    tables = workbook.tables
    detail = workbook.detail
  } else if (kind === 'csv' || kind === 'tsv') {
    tables = [fromDelimited(readText(buffer), kind)]
    detail = `${tables[0].rows.length.toLocaleString('pt-BR')} linhas`
  } else if (kind === 'json') {
    let value: unknown
    try { value = JSON.parse(readText(buffer)) } catch { throw new Error('O arquivo não é um JSON válido.') }
    const table = jsonTable(value)
    if (table) tables = [table]
    else text = JSON.stringify(value, null, 2).slice(0, textLimit + 1)
    detail = table ? `${table.rows.length.toLocaleString('pt-BR')} registros` : 'Documento JSON'
  } else {
    const raw = readText(buffer).replaceAll('\r\n', '\n').trim()
    if (raw.includes('\u0000')) throw new Error('O arquivo contém dados binários e não pode ser lido como texto.')
    text = raw.slice(0, textLimit + 1)
    detail = kind === 'md' ? 'Markdown' : 'Texto'
  }
  if (tables.length) {
    text = tables.map(table => {
      const total = table.rows.length.toLocaleString('pt-BR')
      const headers = table.columns.join(', ')
      return `${table.caption}\n${total} linhas. Colunas: ${headers}`
    }).join('\n\n')
  }
  if (!text.trim()) throw new Error('Não encontrei texto ou dados no arquivo.')
  if (text.length > textLimit) detail += ' · trecho inicial'
  const id = crypto.randomUUID()
  const title = bounded(file.name, 150)
  signal?.throwIfAborted()
  return {
    tabId: -1, token: id, documentId: id,
    file: { id, kind, detail },
    page: { title, origin: '', text: bounded(text, textLimit), selection: '', ...summarizeText(text), tables, fields: [] },
  }
}
