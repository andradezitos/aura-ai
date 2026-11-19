import { bounded, intentLabel, limits, normalize, type Change, type Field, type Intent, type Mode, type PageData, type Plan, type PlanInput } from './types.ts'
import { describeMetrics } from './analytics.ts'

export function resolveIntent(mode: Mode, prompt: string): Intent {
  if (mode !== 'auto') return mode
  const text = normalize(prompt)
  if (/\b(preench\w*|popul\w*|formulario)\b/.test(text)) return 'fill'
  if (/\b(checklist|proximos passos|pendencias|itens de acao|plano de acao|tarefas a fazer)\b/.test(text)) return 'checklist'
  if (/\b(metricas?|estatisticas?|totaliz\w*|media|planilha|frequencia)\b/.test(text) && !/\bcotac\w*/.test(text)) return 'metrics'
  if (/\b(compar\w*|cotac\w*|orcament\w*|qual (e|o) melhor)\b/.test(text)) return 'compare'
  if (/\b(links?|urls?)\b/.test(text)) return 'links'
  if (/\b(rascunh\w*|escrev\w*|redij\w*|redig\w*|respon\w*)\b/.test(text)) return 'draft'
  if (text.endsWith('?') || /^(?:o que|quem|qual|quais|quanto|como|quando|onde|por que)\b/.test(text)) return 'answer'
  return 'summary'
}

export function selectedContext(page: PageData): PageData {
  return {
    ...page, text: page.selection, headings: [], links: [], tables: [],
  }
}

const questionWords = new Set(['qual', 'quais', 'quanto', 'quando', 'onde', 'quem', 'sobre', 'este', 'esta', 'esse', 'essa', 'texto', 'fontes', 'pagina', 'arquivo', 'documento', 'pergunta', 'responda', 'explique', 'como'])

function relevantPassages(page: PageData, prompt: string, onlyMatches = false) {
  const terms = [...new Set(normalize(prompt).match(/[\p{L}\d]{4,}|\b\d+\b/gu) ?? [])].filter(term => !questionWords.has(term))
  const text = page.selection || page.text
  const passages: string[] = []
  let sourcePage = ''
  for (const segment of text.split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}])/u)) {
    const part = segment.trim()
    if (/^Página \d+$/.test(part)) {
      sourcePage = part
      continue
    }
    if (part.length >= (onlyMatches ? 12 : 28) && !page.headings.includes(part)) {
      passages.push(sourcePage ? `${sourcePage} — ${part}` : part)
    }
  }
  const unique = [...new Set(passages)]
  const scored = unique.map((part, index) => ({
    part, index, score: terms.filter(term => normalize(part).includes(term)).length,
  }))
  return scored.filter(item => !onlyMatches || item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 4).sort((a, b) => a.index - b.index).map(({ part }) => bounded(part, 330))
}

function findAnswer(pages: PageData[], prompt: string) {
  const sources = pages.flatMap(page => {
    const excerpts = relevantPassages(page, prompt, true)
    return excerpts.length ? [`${page.title}\n${excerpts.map(excerpt => '• ' + excerpt).join('\n')}`] : []
  })
  if (!sources.length) return 'Não encontrei trechos diretamente relacionados à pergunta. Tente usar termos que aparecem nas fontes.'
  return 'Trechos encontrados nas fontes\n\n' + sources.join('\n\n')
}

function summary(pages: PageData[], prompt: string) {
  return pages.map(page => {
    const passages = relevantPassages(page, prompt)
    const content = passages.length ? passages.map(part => `• ${part}`).join('\n')
      : bounded(page.selection || page.text, 500) || 'Não encontrei texto visível suficiente nesta página.'
    return `${page.title}\n${content}`
  }).join('\n\n')
}

function extractLinks(pages: PageData[]) {
  return pages.map(page => {
    const links = page.links.slice(0, 20)
    const content = links.length ? links.map(link => `• ${link.text} — ${link.url}`).join('\n')
      : 'Nenhum link HTTP ou HTTPS nesta leitura.'
    return `${page.title}\n${content}`
  }).join('\n\n')
}

function checklist(pages: PageData[]) {
  const action = /^(?:enviar|revisar|validar|confirmar|entregar|aprovar|preparar|atualizar|agendar|responder|solicitar|definir|conferir|finalizar|publicar|corrigir|checar|testar|verificar|retornar|acompanhar)\b/
  const obligation = /\b(?:precisamos|precisa|devemos|deve|necessario|ficou de|vai)\s+(?:enviar|revisar|validar|confirmar|entregar|aprovar|preparar|atualizar|agendar|responder|solicitar|definir|conferir|finalizar|publicar|corrigir|checar|testar|verificar|retornar|acompanhar)\b/
  return pages.map(page => {
    const lines = (page.selection || page.text).split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}])/u)
    const hits = new Map<string, string>()
    let sourcePage = ''
    for (const line of lines) {
      const part = line.replace(/^\s*(?:[-•*]|\d{1,2}[.)])\s+/, '').trim()
      if (/^Página \d+$/.test(part)) {
        sourcePage = part
        continue
      }
      const text = normalize(part)
      if (part.length >= 12 && (action.test(text) || obligation.test(text)) && !hits.has(part)) {
        hits.set(part, bounded(part, 450) + (sourcePage ? ` (${sourcePage})` : ''))
      }
      if (hits.size === 12) break
    }
    const items = [...hits.values()].map(line => '- [ ] ' + line)
    return [page.title, ...(items.length ? items : ['Nenhum próximo passo explícito apareceu no trecho lido.'])].join('\n')
  }).join('\n\n')
}

function brNumber(text: string) {
  const value = text.trim().replace(/^R\$\s*/, '')
  if (!/^\d+(?:\.\d{3})*(?:,\d+)?$/.test(value)) return null
  const number = Number(value.replaceAll('.', '').replace(',', '.'))
  return Number.isFinite(number) && number <= 1e9 ? number : null
}

function compareQuotes(pages: PageData[], prompt: string): string | null {
  const quantityPattern = /(\d[\d.]*)\s+(?:folhas?|unidades?|peças?)\b/i
  const quantityText = prompt.match(quantityPattern)?.[1] ??
    pages.map(page => page.text.match(quantityPattern)?.[1]).find(Boolean)
  const quantity = quantityText ? brNumber(quantityText) : null
  if (!quantity || !Number.isInteger(quantity)) return null

  const cutoffs = normalize(prompt)
  const deadlineText = cutoffs.match(/(?:ate|em no maximo)\s+(\d{1,3})\s+dias?\b/)?.[1]
  const unresolved = deadlineText === undefined && /\bate\s+(?:a\s+)?(?:amanha|hoje|segunda|terca|quarta|quinta|sexta|sabado|domingo|\d+[/.-]\d+)/.test(cutoffs)
  const deadline = deadlineText ? Number(deadlineText) : null
  const quotes: { name: string; days: number; cents: number; source: string }[] = []
  let incomplete = 0
  for (const page of pages) {
    for (const table of page.tables) {
      const columns = table.columns.map(normalize)
      const vendor = columns.findIndex(col => /fornecedor/.test(col))
      const unit = columns.findIndex(col => /(?:preco|valor).*unit/.test(col))
      const time = columns.findIndex(col => /prazo/.test(col))
      const freight = columns.findIndex(col => /frete/.test(col))
      const status = columns.findIndex(col => /status|situacao/.test(col))
      if ([vendor, unit, time, freight].some(index => index < 0)) continue
      for (const row of table.rows) {
        if (/fechad|vencid|cancelad|expirad|inativ/.test(normalize(row[status] ?? ''))) continue
        const price = brNumber(row[unit] ?? '')
        const shipping = /^(?:inclus[oa]|gratis|gratuito|isento)$/.test(normalize(row[freight] ?? '')) ? 0 : brNumber(row[freight] ?? '')
        const days = normalize(row[time] ?? '').match(/^(\d+)\s*dias?$/)?.[1]
        const cents = price !== null && shipping !== null ? Math.round((price * quantity + shipping) * 100) : NaN
        if (!row[vendor] || !Number.isSafeInteger(cents) || !days) {
          incomplete++
          continue
        }
        quotes.push({ name: row[vendor], days: Number(days), cents, source: page.title })
      }
    }
  }

  if (!quotes.length) return null
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
  quotes.sort((a, b) => a.cents - b.cents || a.days - b.days)
  const best = quotes.find(quote => deadline === null || quote.days <= deadline)
  const description = (quote: typeof quotes[number]) => `${quote.name} · ${currency.format(quote.cents / 100)} · ${quote.days} ${quote.days === 1 ? 'dia' : 'dias'}`
  const answer = unresolved ? 'Para classificar as propostas por esse prazo, informe o limite em dias.' : best ? `Melhor custo ${deadline === null ? 'entre as propostas lidas' : `para até ${deadline} dias`}\n${description(best)}`
    : `Nenhuma proposta lida atende ao prazo de até ${deadline} dias.`
  const caveat = incomplete ? `\n\n${incomplete} ${incomplete === 1 ? 'linha ficou' : 'linhas ficaram'} fora do cálculo por falta de dados comparáveis.` : ''
  return `${answer}\n\n${quantity.toLocaleString('pt-BR')} unidades · preço unitário × quantidade + frete\n${quotes.map(quote => `• ${description(quote)}${pages.length > 1 ? ` · ${quote.source}` : ''}${deadline !== null && quote.days > deadline ? ' · fora do prazo' : ''}`).join('\n')}${caveat}`
}

function compare(pages: PageData[], prompt: string) {
  const quotes = compareQuotes(pages, prompt)
  if (quotes) return quotes
  const hasTables = pages.some(page => page.tables.length)
  if (!hasTables) {
    return `Organizei os pontos de cada página para revisão.\n\n${summary(pages, prompt)}`
  }
  return pages.map(page => {
    const tables = page.tables.map(table => {
      const rows = table.rows.slice(0, 10).map(row => `• ${row.map((cell, index) => {
        const column = table.columns[index]
        return column ? `${column}: ${cell}` : cell
      }).filter(Boolean).join(' | ')}`)
      return `${table.caption || 'Tabela'}\n${rows.join('\n')}`
    })
    return `${page.title}\n${tables.join('\n\n') || 'Sem tabela visível nesta página.'}`
  }).join('\n\n')
}

export function validChanges(changes: Change[], fields: Field[]) {
  const allowed = new Map(fields.map(field => [field.id, field]))
  const seen = new Set<string>()
  const result: Change[] = []
  for (const change of changes) {
    const field = allowed.get(change.fieldId)
    const value = change.value.trim()
    if (!field || !value || value.length > limits.value || seen.has(change.fieldId)) continue
    if (field.type !== 'textarea' && /[\r\n]/.test(value)) continue
    result.push({ fieldId: change.fieldId, value })
    seen.add(change.fieldId)
    if (result.length === limits.changes) break
  }
  return result
}

function localChanges(prompt: string, fields: Field[]) {
  const entries = prompt.split(/[;\n]+/).map(line => line.trim()).filter(Boolean)
  const changes: Change[] = []
  for (const entry of entries) {
    const pair = entry.match(/^(.*?)\s*(?::|=|\s+com\s+|\s+para\s+)\s*(.+)$/i)
    if (!pair) continue
    const name = normalize(pair[1]).replace(/^(?:preencha|preencher|prepare|informe)\s+(?:o campo\s+)?/, '')
    const matches = fields.filter(item => normalize(item.label) === name)
    if (matches.length === 1) changes.push({ fieldId: matches[0].id, value: pair[2].replace(/^["“]|["”]$/g, '') })
  }
  return validChanges(changes, fields)
}

function draft(pages: PageData[], prompt: string) {
  const context = pages.flatMap(page => relevantPassages(page, prompt).slice(0, 2)).slice(0, 4)
  const mail = /\b(e-?mail|mensagem|respon[ds]\w*)\b/.test(normalize(prompt))
  if (mail) {
    return [
      `Assunto: ${pages[0].title}`,
      'Olá, tudo bem?',
      'Separei os pontos abaixo para darmos sequência.',
      context.map(part => `• ${part}`).join('\n'),
      'Você pode me confirmar o próximo passo?',
      'Obrigado!',
    ].filter(Boolean).join('\n\n')
  }
  return [pages[0].title, ...context].join('\n\n')
}

export function planLocal(input: PlanInput): Plan {
  const { pages, prompt, intents } = input
  if (!pages.length || !intents.length) throw new Error('Anexe uma página para começar.')
  const primary = pages[0]
  const changes = intents.includes('fill') ? localChanges(prompt, primary.fields) : []
  const sections = intents.map(intent => {
    switch (intent) {
      case 'summary': return summary(pages, prompt)
      case 'links': return extractLinks(pages)
      case 'compare': return compare(pages, prompt)
      case 'metrics': return describeMetrics(pages)
      case 'checklist': return checklist(pages)
      case 'answer': return findAnswer(pages, prompt)
      case 'draft': return draft(pages, prompt)
      case 'fill': {
        if (!primary.fields.length) return 'Defina como principal uma aba com campos de texto elegíveis.'
        if (changes.length) return 'Separei os valores para revisão. Confira o destino e cada campo antes de preencher.'
        return 'Associe os valores aos campos no botão Preparar formulário. Você também pode escrever “Campo: valor”, com um campo por linha.'
      }
    }
  })
  const title = intents.length === 1 ? intentLabel(intents[0]) : 'Resultado do fluxo'
  const steps = [
    { title: 'Ler o contexto', detail: `${pages.length} ${pages.length === 1 ? 'fonte anexada' : 'fontes anexadas'}` },
    ...intents.map(intent => ({
      title: intentLabel(intent),
      detail: intent === 'fill' ? 'Proposta de preenchimento' : 'Resultado baseado nas páginas anexadas',
    })),
  ]
  const answer = sections.length === 1 ? sections[0] :
    sections.map((section, index) => `${intentLabel(intents[index])}\n${section}`).join('\n\n')
  return { title, steps, answer: bounded(answer, 10000), changes }
}
