const delimiters = [';', '\t', ','] as const
type Delimiter = typeof delimiters[number]

function delimiterFor(text: string): Delimiter {
  const counts = [0, 0, 0]
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') quoted = !quoted
    if (quoted) continue
    if (char === '\n' || char === '\r') {
      if (counts.some(Boolean) || text.slice(0, index).trim()) break
      continue
    }
    const column = delimiters.indexOf(char as Delimiter)
    if (column !== -1) counts[column]++
  }
  return delimiters[counts.indexOf(Math.max(...counts))]
}

interface Options {
  delimiter?: Delimiter
  maxRows: number
  maxColumns: number
  maxCells: number
  maxCellLength: number
}

export function parseDelimited(raw: string, options: Options) {
  const text = raw.replace(/^\uFEFF/, '').trimStart()
  const separator = options.delimiter ?? delimiterFor(text)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let cells = 0
  let columns = 0
  let inside = false
  let closed = false

  function finishField() {
    if (row.length < options.maxColumns) row.push(field.trim())
    columns++
    field = ''
    closed = false
  }

  function finishRow() {
    finishField()
    if (row.some(Boolean)) {
      cells += row.length
      if (cells > options.maxCells || rows.length >= options.maxRows) {
        throw new Error('A tabela é maior que o limite. Divida o arquivo em partes menores.')
      }
      rows.push(row)
    }
    row = []
  }

  let maxColumns = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (inside) {
      if (char !== '"') {
        if (field.length < options.maxCellLength) field += char
      } else if (text[index + 1] === '"') {
        if (field.length < options.maxCellLength) field += '"'
        index++
      } else {
        inside = false
        closed = true
      }
    } else if (char === separator) {
      finishField()
    } else if (char === '\r' || char === '\n') {
      finishRow()
      maxColumns = Math.max(maxColumns, columns)
      columns = 0
      if (char === '\r' && text[index + 1] === '\n') index++
    } else if (char === '"' && !field.trim() && !closed) {
      inside = true
      field = ''
    } else if (closed) {
      if (char !== ' ') throw new Error('O arquivo tem uma célula com aspas fora do formato CSV.')
    } else if (field.length < options.maxCellLength) {
      field += char
    }
  }
  if (inside) throw new Error('O arquivo tem uma célula com aspas sem fechamento.')
  if (field || row.length || closed) {
    finishRow()
    maxColumns = Math.max(maxColumns, columns)
  }
  return { rows, columnCount: maxColumns, separator }
}
