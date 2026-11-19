import { unzipSync } from 'fflate'
import { bounded, limits, type DataTable } from '../core/types.ts'

const parts = /^(?:xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml))$/u
const maxWorkbookBytes = 28 * 1024 * 1024

function xml(bytes?: Uint8Array) {
  if (!bytes) throw new Error('O arquivo não contém uma planilha XLSX compatível.')
  const raw = new TextDecoder().decode(bytes)
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)) throw new Error('A planilha contém declarações XML incompatíveis.')
  const doc = new DOMParser().parseFromString(raw, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Uma parte da planilha está danificada.')
  return doc
}

function named(root: Document | Element, name: string) {
  return Array.from(root.getElementsByTagNameNS('*', name))
}

function cellsText(root: Element) {
  return named(root, 't').map(node => node.textContent ?? '').join('')
}

function workbookEntry(target: string) {
  const url = new URL(target, 'https://aura.invalid/xl/workbook.xml')
  return url.origin === 'https://aura.invalid' && !url.search && !url.hash && parts.test(url.pathname.slice(1)) ? url.pathname.slice(1) : ''
}

function cellColumn(address: string) {
  const letters = address.match(/^([A-Z]{1,3})[1-9]\d*$/)?.[1]
  if (!letters) return -1
  return [...letters].reduce((column, letter) => column * 26 + letter.charCodeAt(0) - 64, 0) - 1
}

export function readWorkbook(buffer: ArrayBuffer) {
  let expanded = 0
  let entries = 0
  let worksheets = 0
  const files = unzipSync(new Uint8Array(buffer), {
    filter(file) {
      if (++entries > 1000) throw new Error('O arquivo contém partes demais para leitura.')
      if (!parts.test(file.name)) return false
      expanded += file.originalSize
      if (expanded > maxWorkbookBytes) throw new Error('A planilha expandida é grande demais. Divida o arquivo em partes menores.')
      if (file.name.startsWith('xl/worksheets/') && ++worksheets > 32) {
        throw new Error('A planilha tem mais de 32 abas. Divida o arquivo em partes menores.')
      }
      return true
    },
  })
  const work = xml(files['xl/workbook.xml'])
  const relationships = xml(files['xl/_rels/workbook.xml.rels'])
  const stringItems = files['xl/sharedStrings.xml'] ? named(xml(files['xl/sharedStrings.xml']), 'si') : []
  if (stringItems.length > limits.tableCells) throw new Error('A planilha contém textos demais para uma única leitura.')
  const strings = stringItems.map(item => bounded(cellsText(item), limits.cell))
  const targets = new Map<string, string>()
  for (const rel of named(relationships, 'Relationship')) {
    const id = rel.getAttribute('Id')
    const target = rel.getAttribute('Target')
    if (id && target && rel.getAttribute('Type')?.endsWith('/worksheet') && rel.getAttribute('TargetMode') !== 'External') {
      targets.set(id, workbookEntry(target))
    }
  }

  const tables: DataTable[] = []
  const displaySheets = named(work, 'sheet').filter(sheet => !['hidden', 'veryHidden'].includes(sheet.getAttribute('state') ?? ''))
  let inspected = 0
  for (const sheet of displaySheets) {
    const relationship = sheet.getAttribute('r:id') ?? Array.from(sheet.attributes).find(attr => attr.localName === 'id')?.value
    const path = relationship && targets.get(relationship)
    if (!path || !files[path]) continue
    const table = xml(files[path])
    const rows: string[][] = []
    let width = 0, columns = 0
    for (const row of named(table, 'row')) {
      const values: string[] = []
      let previousColumn = -1
      const cells = Array.from(row.children).filter(cell => cell.localName === 'c')
      inspected += cells.length
      if (inspected > limits.tableCells) throw new Error('A planilha é maior que o limite de células. Divida o arquivo em partes menores.')
      for (const cell of cells) {
        const address = cell.getAttribute('r')
        const column = address ? cellColumn(address) : previousColumn + 1
        if (column < 0) continue
        previousColumn = column
        columns = Math.max(columns, column + 1)
        if (column >= limits.tableColumns) continue
        const kind = cell.getAttribute('t')
        const raw = named(cell, 'v')[0]?.textContent ?? ''
        const value = kind === 's' ? strings[Number(raw)] ?? '' : kind === 'inlineStr' ? cellsText(cell)
          : kind === 'b' ? (raw === '1' ? 'Sim' : 'Não') : kind === 'e' ? '' : raw
        values[column] = bounded(value, limits.cell)
        width = Math.max(width, column + 1)
      }
      if (!values.some(Boolean)) continue
      if (rows.length > limits.tableRows) throw new Error('Uma aba tem mais de 20.000 linhas. Divida o arquivo em partes menores.')
      rows.push(values)
    }
    if (!rows.length) continue
    const [header, ...body] = rows
    tables.push({
      caption: bounded(sheet.getAttribute('name') || 'Planilha', 100),
      columns: Array.from({ length: width }, (_, index) => header[index] || `Coluna ${index + 1}`),
      rows: body.map(row => Array.from({ length: row.length }, (_, index) => row[index] ?? '')),
      rowCount: body.length,
      columnCount: columns,
      decimal: 'international',
    })
    if (tables.length === limits.tables) break
  }
  if (!tables.length) throw new Error('Nenhuma aba visível com dados foi encontrada.')
  return { tables, detail: `${tables.length} de ${displaySheets.length} ${displaySheets.length === 1 ? 'aba visível' : 'abas visíveis'}` }
}
