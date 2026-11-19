import assert from 'node:assert/strict'
import test from 'node:test'
import { parseInput, parsePlan } from '../src/core/contract.ts'
import { planLocal, resolveIntent, selectedContext, validChanges } from '../src/core/planner.ts'
import type { PageData, PlanInput } from '../src/core/types.ts'

const page: PageData = {
  title: 'Cotações',
  origin: 'https://fornecedores.example',
  selection: 'Este é o trecho escolhido para resumir.',
  text: 'Três propostas para o pedido #4821 de 5.000 folhas.\nPriorize a entrega em quatro dias.',
  headings: ['Cotações abertas'],
  links: [{ text: 'Pedido', url: 'https://fornecedores.example/pedido/sessao-a?secret=1' }],
  tables: [{
    columns: ['Fornecedor', 'Preço unit.', 'Prazo', 'Frete', 'Status'],
    caption: 'Pedido #4821',
    rows: [
      ['Horizonte', 'R$ 0,41', '4 dias', 'Incluso', 'Válida'],
      ['Papel & Cia', 'R$ 0,38', '9 dias', 'R$ 120', 'Válida'],
      ['Sol', 'R$ 0,44', '2 dias', 'Incluso', 'Vence hoje'],
      ['Anterior', 'R$ 0,24', '2 dias', 'Incluso', 'Fechada'],
      ['Incompleta', '—', '2 dias', 'R$ 120', 'Válida'],
    ],
  }],
  fields: [
    { id: 'f1', label: 'Razão social', type: 'text', occupied: false },
    { id: 'f2', label: 'E-mail', type: 'email', occupied: false },
  ],
}

const input: PlanInput = { prompt: 'Compare para entrega em até 4 dias.', intents: ['compare'], pages: [page], notes: [] }

test('ordena cotação por custo total, respeita prazo e deixa de fora linhas fechadas', () => {
  const plan = planLocal(input)
  assert.match(plan.answer, /Melhor custo para até 4 dias\nHorizonte · R\$\s2\.050,00 · 4 dias/)
  assert.match(plan.answer, /Papel & Cia · R\$\s2\.020,00 · 9 dias · fora do prazo/)
  assert.match(plan.answer, /1 linha ficou fora do cálculo/)
  assert.doesNotMatch(plan.answer, /Anterior/)
  assert.deepEqual(plan.changes, [])
})

test('não inventa uma cotação que cumpra um prazo impossível', () => {
  const plan = planLocal({ ...input, prompt: 'Compare para entrega em até 1 dia.' })
  assert.match(plan.answer, /^Nenhuma proposta lida atende/)
})

test('o modo de seleção descarta o resto da página e as tabelas', () => {
  const selected = selectedContext(page)
  const plan = planLocal({ ...input, intents: ['summary'], pages: [selected] })
  assert.match(plan.answer, /trecho escolhido/)
  assert.doesNotMatch(plan.answer, /5.000 folhas/)
  assert.deepEqual(selected.links, [])
})

test('fluxos usam várias páginas e preservam a ordem das etapas', () => {
  const next = { ...page, title: 'Página de entrega', text: 'Verifique a programação com a equipe.', selection: '' }
  const plan = planLocal({ ...input, intents: ['summary', 'links'], pages: [page, next] })
  assert.match(plan.answer, /Página de entrega/)
  assert.deepEqual(plan.steps.map(step => step.title), ['Ler o contexto', 'Resumir conteúdo', 'Extrair links'])
})

test('prepara só campos conhecidos e remove duplicatas e quebras indevidas', () => {
  const prompt = 'Razão social: Estúdio Ventura\nE-mail: contato@example.com\nSenha: segredo'
  const changes = planLocal({ ...input, prompt, intents: ['fill'] }).changes
  assert.deepEqual(changes, [{ fieldId: 'f1', value: 'Estúdio Ventura' }, { fieldId: 'f2', value: 'contato@example.com' }])
  assert.deepEqual(validChanges([
    { fieldId: 'unknown', value: 'teste' },
    { fieldId: 'f1', value: 'uma\nlinha' },
    changes[1], changes[1],
  ], page.fields), [changes[1]])
})

test('inferência local entende português sem depender de acentuação', () => {
  assert.equal(resolveIntent('auto', 'Compara as cotações'), 'compare')
  assert.equal(resolveIntent('auto', 'Me mostra os links'), 'links')
  assert.equal(resolveIntent('auto', 'Preencha o formulário'), 'fill')
  assert.equal(resolveIntent('summary', 'Comparar tudo'), 'summary')
})

test('contrato tira metadados de navegação e campos fora da finalidade', () => {
  const sanitized = parseInput(input)
  assert.equal(sanitized.pages[0].links[0].url, page.origin)
  assert.deepEqual(sanitized.pages[0].fields, [])
  const remote = {
    title: 'Resposta', answer: 'Uma proposta encontrada.',
    steps: [{ title: 'Leitura', detail: 'Cotação' }],
    changes: [{ fieldId: 'f1', value: 'Alteração imprevista' }],
  }
  assert.deepEqual(parsePlan(remote, sanitized).changes, [])
  assert.throws(() => parseInput({ ...input, intents: ['delete'] }))
  assert.throws(() => parsePlan({ ...remote, steps: [] }, sanitized))
})
