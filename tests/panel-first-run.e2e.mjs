import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let dir, extension, server, origin, port
const sent = []
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aura-panel-ui-'))
  extension = join(dir, 'extension')
  await cp(resolve('dist/extension'), extension, { recursive: true })
  const path = join(extension, 'manifest.json')
  const manifest = JSON.parse(await readFile(path, 'utf8'))
  // Only the throwaway fixture gains access; never change the shipped manifest.
  manifest.host_permissions = ['http://127.0.0.1/*']
  await writeFile(path, JSON.stringify(manifest))
  server = createServer(async (req, res) => {
    if (req.url === '/v1/plan' && req.method === 'POST') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      sent.push(JSON.parse(Buffer.concat(chunks).toString()))
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      return res.end(JSON.stringify({ type: 'result', plan: {
        title: 'Resumo da amostra', answer: 'Resumo gerado pela fixture local.',
        steps: [{ title: 'Ler', detail: 'Usar a amostra.' }], changes: [],
      } }) + '\n')
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end('<title>Amostra local</title><main><p id="first">Trecho escolhido para esta demonstração.</p><p>Texto fora da seleção que também pertence à página.</p></main>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  port = server.address().port
  origin = 'http://127.0.0.1:' + port
})
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  if (dir) await rm(dir, { recursive: true, force: true })
})

async function withPanel(run) {
  const profile = await mkdtemp(join(dir, 'profile-'))
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true,
    ...(process.env.AURA_BROWSER_BIN ? { executablePath: process.env.AURA_BROWSER_BIN } : {}),
    args: ['--no-sandbox', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  })
  try {
    const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker', { timeout: 10_000 })
    const panel = await ctx.newPage()
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/panel.html')
    await panel.getByRole('heading', { name: 'O que vamos fazer?' }).waitFor()
    await run({ ctx, panel, worker })
  } finally { await ctx.close() }
}
const button = (root, name) => root.getByRole('button', { name, exact: true })
async function attachText(panel) {
  await panel.getByLabel('Arquivo para a Aura').setInputFiles({
    name: 'amostra-anterior.txt', mimeType: 'text/plain',
    buffer: Buffer.from('Uma amostra fictícia sobre revisão de prazos e materiais.'),
  })
  await panel.getByText('Arquivo anexado ao contexto.').waitFor()
}
test('nova tarefa limpa as fontes anteriores e não exige configurar IA', async () => {
  await withPanel(async ({ panel }) => {
    const heading = panel.getByRole('heading', { name: 'O que vamos fazer?' })
    await panel.evaluate(() => document.fonts.ready.then(() => undefined))
    const headingFits = () => heading.evaluate(node => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const bounds = node.closest('.task-heading').getBoundingClientRect()
      return [...range.getClientRects()].every(line => line.left >= bounds.left - 1 && line.right <= bounds.right + 1)
    })
    for (const width of [320, 355, 420]) {
      await panel.setViewportSize({ width, height: 700 })
      assert.equal(await headingFits(), true, `o título cabe em ${width}px`)
    }
    await panel.setViewportSize({ width: 640, height: 1000 })
    await panel.locator('.aura-panel').evaluate(node => { node.style.zoom = '2' })
    assert.equal(await headingFits(), true, 'o título cabe sob escala CSS 2×')
    await panel.locator('.aura-panel').evaluate(node => { node.style.removeProperty('zoom') })
    await panel.setViewportSize({ width: 320, height: 700 })

    await attachText(panel)
    await button(panel, 'Resumir página').click()
    const plan = panel.getByRole('region', { name: 'Plano da tarefa' }).locator('ol')
    await plan.waitFor()
    assert.deepEqual(await plan.locator('li strong').allTextContents(), ['Ler o contexto', 'Resumir conteúdo'])
    const steps = plan.locator('li')
    assert.equal(await steps.first().evaluate(step => getComputedStyle(step, '::before').width), '1px')
    assert.equal(await steps.last().evaluate(step => getComputedStyle(step, '::before').content), 'none')
    const next = button(panel, 'Nova tarefa')
    await next.waitFor()
    await next.click()
    await panel.getByRole('heading', { name: 'O que vamos fazer?' }).waitFor()
    const region = panel.getByRole('region', { name: 'Contexto da tarefa' })
    assert.equal(await region.getByText('0 fontes', { exact: true }).count(), 1)
    assert.equal(await region.getByText('amostra-anterior.txt', { exact: true }).count(), 0)
    assert.equal(await panel.getByRole('textbox', { name: 'Pedido para a Aura' }).evaluate(el => document.activeElement === el), true)
    assert.match(await region.innerText(), /sem chave/i)
  })
})
test('a prévia acompanha a opção de usar só a seleção', async () => {
  await withPanel(async ({ ctx, panel }) => {
    const target = await ctx.newPage()
    await target.goto(origin)
    await target.locator('#first').evaluate(el => { window.getSelection().selectAllChildren(el) })
    await target.bringToFront()
    await button(panel, 'Ler aba atual').dispatchEvent('click')
    const open = panel.getByTitle('Ver leitura de Amostra local')
    await open.click()
    const dialog = panel.getByRole('dialog')
    assert.match(await dialog.innerText(), /Texto fora da seleção/)
    await button(dialog, 'Fechar').click()
    await panel.getByRole('checkbox', { name: 'Usar só a seleção da aba principal' }).check()
    await open.click()
    assert.match(await dialog.innerText(), /Trecho escolhido/)
    assert.doesNotMatch(await dialog.innerText(), /Texto fora da seleção/)
  })
})
test('consentimento revisa as próprias notas antes de enviar a cópia aprovada', async () => {
  await withPanel(async ({ panel, worker }) => {
    await worker.evaluate(port => chrome.storage.local.set({
      'aura.v1.settings': { provider: 'openai', port, multiTab: true, fill: true },
      'aura.v1.notes': [{ id: 'a', text: 'Preferência sintética do primeiro teste.', updatedAt: 1 }],
    }), port)
    await worker.evaluate(() => chrome.storage.session.set({ auraGatewayToken: 'synthetic-local-token-with-at-least-32-chars' }))
    await panel.reload()
    await panel.getByText('OpenAI', { exact: true }).waitFor()
    await attachText(panel)
    await button(panel, 'Resumir página').click()
    const dialog = panel.getByRole('dialog', { name: 'Enviar contexto à OpenAI' })
    const optIn = dialog.getByRole('checkbox', { name: /Incluir 1 nota/ })
    assert.equal(await optIn.isChecked(), false)
    await optIn.check()
    assert.equal(await dialog.getByText('Preferência sintética do primeiro teste.', { exact: true }).isVisible(), true)
    await worker.evaluate(() => chrome.storage.local.set({ 'aura.v1.notes': [
      { id: 'b', text: 'Outra nota criada fora deste pedido.', updatedAt: 2 },
    ] }))
    assert.equal(sent.length, 0)
    await button(dialog, 'Cancelar').click()
    assert.equal(sent.length, 0)
    await button(panel, 'Resumir página').click()
    assert.equal(await optIn.isChecked(), false)
    await optIn.check()
    await dialog.getByText('Outra nota criada fora deste pedido.', { exact: true }).waitFor()
    await worker.evaluate(() => chrome.storage.local.set({ 'aura.v1.notes': [
      { id: 'c', text: 'Nota ainda não revisada.', updatedAt: 3 },
    ] }))
    await button(dialog, 'Autorizar envio').click()
    await panel.getByText('Resumo gerado pela fixture local.', { exact: true }).waitFor()
    assert.deepEqual(sent.map(req => req.notes), [['Outra nota criada fora deste pedido.']])
  })
})
