import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeTable, readNumber, toCsv } from '../src/core/analytics.ts'
import { parseDelimited } from '../src/core/delimited.ts'
import { parseInput } from '../src/core/contract.ts'
import { planLocal, resolveIntent } from '../src/core/planner.ts'
import { appendFlows, exportFlows, parseFlows } from '../src/core/portable.ts'
import type { DataTable, PlanInput } from '../src/core/types.ts'

const options = { maxRows: 20, maxColumns: 4, maxCells: 40, maxCellLength: 500 }

test('CSV brasileiro mantém campos entre aspas, quebras, BOM e decimal com vírgula', () => {
  const result = parseDelimited('\uFEFFCliente;Valor;Observações\r\n"Ana; Silva";1.005,20;"Aguardando\n""retorno"""\r\n', options)
  assert.equal(result.separator, ';')
  assert.equal(result.columnCount, 3)
  assert.deepEqual(result.rows, [['Cliente', 'Valor', 'Observações'], ['Ana; Silva', '1.005,20', 'Aguardando\n"retorno"']])
})

test('CSV respeita TSV, limite de linhas e aspas sem fechamento', () => {
  assert.deepEqual(parseDelimited('Data\tCanal\n10/11\tOrgânico', options).rows[1], ['10/11', 'Orgânico'])
  assert.throws(() => parseDelimited('a;b\nc;d', { ...options, maxRows: 1 }), /maior que o limite/)
  assert.throws(() => parseDelimited('a;b\n"aberta;c', options), /sem fechamento/)
})

test('métricas distinguem moeda, taxas, identificadores, texto e vazio', () => {
  const table: DataTable = {
    caption: 'Campanhas',
    columns: ['Código', 'Valor', 'Conversão', 'Canal'],
    rows: [
      ['001', 'R$ 1.010,25', '2,5%', 'Anúncio'],
      ['002', 'R$ 50,00', '3,5%', 'anuncio'],
      ['003', '', '', 'Indicação'],
    ],
  }
  const [id, revenue, rate, channel] = analyzeTable(table)
  assert.equal(id.numeric, undefined)
  assert.equal(revenue.numeric?.sum?.replace(/\s/g, ' '), 'R$ 1.060,25')
  assert.equal(revenue.empty, 1)
  assert.equal(rate.numeric?.sum, null)
  assert.equal(rate.numeric?.mean, '3%')
  assert.equal(channel.common?.[0].count, 2)
  assert.equal(readNumber('(R$ 1.302,50)', 'br')?.value, -1302.5)
  assert.equal(readNumber('2026-11-19', 'br'), null)
})

test('CSV exportado preserva ordem pedida e neutraliza fórmulas', () => {
  const table = { caption: '', columns: ['Cliente', '+Tipo'], rows: [['Ana', ' -comando'], ['Bia', '-15,20'], ['=1+1', '+Campo']] }
  const csv = toCsv(table, [2, 1, 0])
  assert.match(csv, /^\uFEFF"Cliente";"'\+Tipo"/)
  assert.ok(csv.includes('"\'=1+1";"\'+Campo"'))
  assert.ok(csv.includes('"Bia";"-15,20"'))
  assert.ok(csv.includes('"\u0027 -comando"'))
})

test('os checklists preservam ações escritas e nunca inferem responsáveis', () => {
  const input: PlanInput = {
    prompt: 'Monte um checklist', intents: ['checklist'], notes: [],
    pages: [{
      title: 'Ata.md', origin: '', selection: '',
      text: 'Conversa sobre o projeto.\n- Revisar o briefing na segunda-feira.\nPrecisamos confirmar a entrega com Natália.\nO relatório foi entregue.',
      headings: [], links: [], tables: [], fields: [],
    }],
  }
  assert.equal(resolveIntent('auto', input.prompt), 'checklist')
  const result = planLocal(input)
  assert.match(result.answer, /- \[ \] Revisar o briefing/)
  assert.match(result.answer, /- \[ \] Precisamos confirmar/)
  assert.doesNotMatch(result.answer, /relatório foi entregue/)
  assert.equal(parseInput(input).pages[0].origin, '')
})

test('pacotes de fluxos permitem voltar a importar, deduplicam e validam etapas', () => {
  const flow = { id: 'original', title: 'Revisar Dados', prompt: 'Calcule os totais.', intents: ['metrics' as const], updatedAt: 100 }
  const input = parseFlows(JSON.parse(exportFlows([flow])))
  const result = appendFlows([flow], [{ ...input[0], title: 'revisar dados' }, { ...input[0], title: 'Outra planilha' }], () => 'novo', 200)
  assert.equal(result.duplicates, 1)
  assert.equal(result.flows[0].id, 'novo')
  assert.equal(result.flows[1].id, 'original')
  assert.throws(() => parseFlows({ format: 'aura.flows', version: 1, flows: [{ title: 'A', prompt: 'B', steps: ['submit'] }] }), /etapa desconhecida/)
})
