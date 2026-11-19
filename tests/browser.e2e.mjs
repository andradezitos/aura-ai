import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { spawn } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { spreadsheet, textPdf } from './office-fixtures.mjs'

const browserPath = process.env.AURA_BROWSER_BIN
const browserOptions = browserPath ? { executablePath: browserPath } : {}
let server
let origin

before(async () => {
  const assigned = createServer()
  await new Promise(done => assigned.listen(0, '127.0.0.1', done))
  const { port } = assigned.address()
  await new Promise(done => assigned.close(done))
  origin = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, ['dist/server.mjs'], {
    env: {
      ...process.env, AURA_PORT: String(port), OPENAI_API_KEY: 'fixture-local',
      AURA_EXTENSION_ID: 'a'.repeat(32), AURA_ACCESS_TOKEN: 'test-token-with-at-least-thirty-two-characters',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  server.stdout.on('data', chunk => { output += chunk })
  server.stderr.on('data', chunk => { output += chunk })
  let reachable = false
  for (let attempt = 0; attempt < 50; attempt++) {
    if (server.exitCode !== null) break
    reachable = await fetch(origin + '/health').then(res => res.ok, () => false)
    if (reachable) break
    await pause(80)
  }
  assert.ok(reachable, 'O serviço local não iniciou: ' + output)
})

after(async () => {
  if (server && server.exitCode === null) server.kill('SIGTERM')
})

async function newPage(options) {
  const browser = await chromium.launch({ ...browserOptions, headless: true, args: ['--no-sandbox'] })
  try { return { browser, page: await browser.newPage(options) } }
  catch (error) { await browser.close(); throw error }
}

const button = (page, name) => page.getByRole('button', { name, exact: true })
const portal = page => page.getByRole('region', { name: 'Portal de clientes' })
async function ready(page, path = '/') {
  await page.goto(origin + path)
  await page.getByRole('heading', { name: 'O que vamos fazer?' }).waitFor()
}
async function reviewName(page, value) {
  await button(page, 'Preparar formulário').click()
  const editor = page.getByRole('dialog', { name: 'Preparar formulário' })
  await editor.getByRole('textbox', { name: 'Razão social' }).fill(value)
  await button(editor, 'Revisar 1 campo').click()
}

test('cotação real da demo, Canvas, fluxo e histórico persistem', { timeout: 30_000 }, async () => {
  const { browser, page } = await newPage({ viewport: { width: 1280, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await ready(page)
    await button(page, 'Comparar cotações').click()
    await page.getByText(/Gráfica Horizonte · R\$\s2\.050,00/).waitFor()
    await page.getByText(/Papel & Cia · R\$\s2\.020,00.*fora do prazo/).waitFor()
    await button(page, 'Salvar no Canvas').click()
    await page.getByRole('heading', { name: 'Canvas' }).waitFor()
    await button(page, 'Atividade').click()
    await page.getByText('Linha do tempo').waitFor()
    await page.locator('.event-tag.plan').filter({ hasText: 'Concluído' }).first().waitFor()

    await button(page, 'Fluxos').click()
    await button(page, 'Novo').click()
    await page.getByRole('textbox', { name: 'Nome do fluxo' }).fill('Leitura do pedido')
    await page.getByRole('textbox', { name: 'Pedido', exact: true }).fill('Leia o pedido de papel e extraia referências.')
    await button(page, 'Adicionar etapa').click()
    await button(page, 'Salvar fluxo').click()
    const flow = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Leitura do pedido' }) })
    await button(flow, 'Executar fluxo').click()
    await page.getByRole('heading', { name: 'Resultado do fluxo' }).waitFor()

    await page.reload()
    await button(page, 'Canvas').click()
    await page.getByRole('heading', { name: 'Comparar informações' }).waitFor()
    await button(page, 'Fluxos').click()
    await page.getByRole('heading', { name: 'Leitura do pedido' }).waitFor()
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('formulário só muda após aprovação e continua sem envio', { timeout: 30_000 }, async () => {
  const { browser, page } = await newPage()
  try {
    await ready(page)
    await button(page, 'Cadastro').click()
    const company = portal(page).getByRole('textbox', { name: 'Razão social' })
    await reviewName(page, 'Estúdio Baobá')
    assert.equal(await company.inputValue(), '')
    await button(page, 'Revisar proposta').click()
    await page.getByRole('dialog', { name: 'Aprovar preenchimento' }).getByText('Estúdio Baobá', { exact: true }).waitFor()
    assert.equal(await company.inputValue(), '')
    await button(page, 'Aprovar e preencher').click()
    await page.getByText('1 campo preenchido. Revise na página.').waitFor()
    assert.equal(await company.inputValue(), 'Estúdio Baobá')
    assert.equal(await portal(page).getByText('Estúdio Baobá salvo nesta demonstração.').count(), 0)

    await button(portal(page), 'Limpar').click()
    await reviewName(page, 'Proposta descartada')
    await button(page, 'Recusar').click()
    await page.getByRole('status').getByText('Proposta descartada.', { exact: true }).waitFor()
    assert.equal(await company.inputValue(), '')
  } finally { await browser.close() }
})

test('mudança manual invalida o contexto e bloqueia a proposta antiga', { timeout: 30_000 }, async () => {
  const { browser, page } = await newPage()
  try {
    await ready(page)
    await button(page, 'Cadastro').click()
    const company = portal(page).getByRole('textbox', { name: 'Razão social' })
    await reviewName(page, 'Estúdio Baobá')
    await company.fill('Digitado pela pessoa')
    await button(page, 'Revisar proposta').click()
    await button(page, 'Aprovar e preencher').click()
    await page.getByRole('alert').getByText(/A página ou o formulário mudou/).waitFor()
    assert.equal(await company.inputValue(), 'Digitado pela pessoa')
  } finally { await browser.close() }
})

test('gateway bloqueia outros sites e tokens inválidos antes de chamar a OpenAI', async () => {
  const wrong = await fetch(origin + '/v1/plan', {
    method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: '{}',
  })
  assert.equal(wrong.status, 403)
  const extensionOrigin = 'chrome-extension://' + 'a'.repeat(32)
  const preflight = await fetch(origin + '/v1/plan', { method: 'OPTIONS', headers: { Origin: extensionOrigin } })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), extensionOrigin)
  const unauthorized = await fetch(origin + '/v1/plan', {
    method: 'POST', headers: { Origin: extensionOrigin, 'Content-Type': 'application/json', Authorization: 'Bearer errado' }, body: '{}',
  })
  assert.equal(unauthorized.status, 401)
  const check = await fetch(origin + '/v1/connection', {
    method: 'POST',
    headers: { 'X-Aura-Extension': 'a'.repeat(32), Authorization: 'Bearer test-token-with-at-least-thirty-two-characters' },
  })
  assert.equal(check.status, 200)
})

test('extensão MV3 injeta o leitor real e aprova o preenchimento em outra aba', { timeout: 45_000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'aura-extension-'))
  const path = join(temp, 'extension')
  await cp(resolve('dist/extension'), path, { recursive: true })
  const manifest = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'))
  assert.ok(manifest.permissions.includes('activeTab'))
  assert.equal(manifest.host_permissions, undefined)
  // Grant only the fixture origin so this headless test needs no native permission dialog.
  manifest.host_permissions = ['http://127.0.0.1/' + '*']
  await writeFile(join(path, 'manifest.json'), JSON.stringify(manifest))
  let context
  try {
    context = await chromium.launchPersistentContext(join(temp, 'profile'), {
      ...browserOptions, channel: 'chromium', headless: true,
      args: ['--no-sandbox', '--disable-extensions-except=' + path, '--load-extension=' + path],
    })
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 })
    const panel = await context.newPage()
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/panel.html')
    await panel.getByRole('heading', { name: 'O que vamos fazer?' }).waitFor()
    const target = await context.newPage()
    await ready(target)
    await button(target, 'Cadastro').click()
    await target.bringToFront()

    await panel.getByLabel('Arquivo para a Aura').setInputFiles({ name: 'briefing.pdf', mimeType: 'application/pdf', buffer: textPdf() })
    await panel.getByText('Arquivo anexado ao contexto.').waitFor({ timeout: 12_000 })
    await panel.getByRole('button', { name: /^briefing\.pdf/ }).waitFor()

    // The fixture stays active while dispatching side-panel controls.
    await button(panel, 'Preparar formulário').dispatchEvent('click')
    const editor = panel.getByRole('dialog', { name: 'Preparar formulário' })
    await editor.getByRole('textbox', { name: 'Razão social' }).fill('Cliente da extensão')
    await button(editor, 'Revisar 1 campo').dispatchEvent('click')
    const company = portal(target).getByRole('textbox', { name: 'Razão social' })
    assert.equal(await company.inputValue(), '')
    await button(panel, 'Revisar proposta').dispatchEvent('click')
    await target.bringToFront()
    await button(panel, 'Aprovar e preencher').dispatchEvent('click')
    await panel.getByText('1 campo preenchido. Revise na página.').waitFor()
    assert.equal(await company.inputValue(), 'Cliente da extensão')
  } finally {
    if (context) await context.close()
    await rm(temp, { recursive: true, force: true })
  }
})

test('CSV é lido localmente, filtrado, analisado e exportado pela interface', { timeout: 30_000 }, async () => {
  const { browser, page } = await newPage({ acceptDownloads: true })
  try {
    await ready(page)
    await page.getByLabel('Arquivo para a Aura').setInputFiles({
      name: 'campanhas.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Canal;Receita\nOrgânico;R$ 101,00\nPago;R$ 49,00\nOrgânico;R$ 22,00\n'),
    })
    await page.getByText('Arquivo anexado ao contexto.').waitFor()
    await button(page, 'Explorar tabelas').click()
    await page.getByRole('searchbox', { name: 'Filtrar linhas' }).fill('organico')
    await button(page, 'Métricas').click()
    await page.getByText(/R\$\s123,00/).waitFor()
    const downloaded = page.waitForEvent('download')
    await button(page, 'CSV').click()
    const path = await (await downloaded).path()
    const csv = await readFile(path, 'utf8')
    assert.match(csv, /Orgânico/)
    assert.doesNotMatch(csv, /Pago/)
    await button(page, 'Salvar métricas no Canvas').click()
    await page.getByRole('heading', { name: 'Métricas · campanhas.csv' }).waitFor()
  } finally { await browser.close() }
})

test('XLSX importa abas visíveis, strings compartilhadas e números armazenados', { timeout: 30_000 }, async () => {
  const { browser, page } = await newPage()
  try {
    await ready(page)
    await page.getByLabel('Arquivo para a Aura').setInputFiles({
      name: 'receitas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: spreadsheet(),
    })
    await page.getByText('Arquivo anexado ao contexto.').waitFor()
    await button(page, 'Explorar tabelas').click()
    await page.getByRole('cell', { name: 'Orgânico' }).waitFor()
    assert.equal(await page.getByText('Não exibir', { exact: true }).count(), 0)
    await button(page, 'Métricas').click()
    await page.locator('.metrics-card').filter({ has: page.getByRole('heading', { name: 'Vendas' }) }).getByText('34', { exact: true }).waitFor()
  } finally { await browser.close() }
})

test('PDF com texto gera checklist com a página indicada', { timeout: 45_000 }, async () => {
  const { browser, page } = await newPage({ acceptDownloads: true })
  try {
    await ready(page)
    await page.getByLabel('Arquivo para a Aura').setInputFiles({ name: 'ata.pdf', mimeType: 'application/pdf', buffer: textPdf() })
    await page.getByText('Arquivo anexado ao contexto.').waitFor({ timeout: 20_000 })
    await button(page, 'Extrair checklist').click()
    const item = page.getByRole('checkbox', { name: /Precisamos validar o briefing.*Página 1/ })
    await item.check()
    const downloaded = page.waitForEvent('download')
    await button(page, 'Baixar resultado').click()
    assert.match(await readFile(await (await downloaded).path(), 'utf8'), /- \[x\] Precisamos validar o briefing/)
  } finally { await browser.close() }
})

test('fluxos portáteis só são salvos após revisar a importação', { timeout: 30_000 }, async () => {
  const { browser, page } = await newPage()
  try {
    await ready(page)
    await button(page, 'Fluxos').click()
    const flow = { title: 'Relatório por canal', prompt: 'Calcule métricas.', steps: ['metrics'] }
    await page.getByLabel('Arquivo de fluxos').setInputFiles({
      name: 'fluxos.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'aura.flows', version: 1, flows: [flow] })),
    })
    const dialog = page.getByRole('dialog', { name: 'Revisar fluxos importados' })
    await dialog.getByText('Relatório por canal', { exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'Relatório por canal' }).count(), 0)
    await button(dialog, 'Importar fluxos').click()
    await page.getByRole('heading', { name: 'Relatório por canal' }).waitFor()
    await page.reload()
    await button(page, 'Fluxos').click()
    await page.getByRole('heading', { name: 'Relatório por canal' }).waitFor()
  } finally { await browser.close() }
})
