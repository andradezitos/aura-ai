import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright'
import { checkExtension } from '../scripts/release-check.mjs'

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const archiveName = `aura-ai-${version}-chrome-edge.zip`
const zipPath = new URL(`../dist/packages/${archiveName}`, import.meta.url)
const zip = await readFile(zipPath)
const entries = Object.entries(unzipSync(zip))
const buildOutputs = JSON.parse(await readFile(new URL('../dist/extension-outputs.json', import.meta.url), 'utf8'))
const sourceManifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'))

test('ZIP confere com seu checksum, com o manifesto original e com os caminhos instalados', async () => {
  const checksum = createHash('sha256').update(zip).digest('hex')
  assert.equal(await readFile(new URL(`${zipPath}.sha256`), 'utf8'), `${checksum}  ${archiveName}\n`)
  assert.deepEqual(checkExtension(entries, version, buildOutputs), sourceManifest)
})

test('rejeita ZIP sem CSS, ícone, fonte, módulo sob demanda ou worker', () => {
  const font = entries.find(([name]) => name.endsWith('.woff2'))?.[0]
  const lazyModule = buildOutputs.find(name => name.startsWith('chunks/workbook-') && name.endsWith('.js'))
  assert.ok(font && lazyModule)
  for (const missing of ['panel.css', 'assets/icon-128.png', font, lazyModule, 'chunks/pdf.worker.mjs']) {
    assert.throws(() => checkExtension(entries.filter(([name]) => name !== missing), version, buildOutputs),
      (error) => error.message.includes(missing), `Deveria recusar pacote sem ${missing}`)
  }
})

test('rejeita ZIP com fonte ou CMap não sentinela ausente ou vazio', () => {
  for (const file of ['chunks/pdf-fonts/LiberationSans-Bold.ttf', 'chunks/pdf-cmaps/78-H.bcmap']) {
    assert.ok(entries.some(([name]) => name === file), `O ZIP original deve conter ${file}`)
    const withoutFile = entries.filter(([name]) => name !== file)
    const refersToFile = error => error.message.includes(file)
    assert.throws(() => checkExtension(withoutFile, version, buildOutputs), refersToFile, `Deveria recusar ZIP sem ${file}`)
    assert.throws(() => checkExtension([...withoutFile, [file, new Uint8Array(0)]], version, buildOutputs),
      refersToFile, `Deveria recusar ZIP com ${file} vazio`)
  }
})

test('ZIP inclui todos os recursos PDF instalados, sem aceitar a falta de nenhum deles', async () => {
  const archive = new Map(entries)
  for (const [sourceDir, destination] of [['cmaps', 'pdf-cmaps'], ['standard_fonts', 'pdf-fonts']]) {
    const source = fileURLToPath(new URL(`../node_modules/pdfjs-dist/${sourceDir}/`, import.meta.url))
    const files = (await readdir(source, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
    assert.ok(files.length > 1)
    for (const file of files) {
      const path = join(file.parentPath, file.name)
      const packaged = `chunks/${destination}/${path.slice(source.length).split(sep).join('/')}`
      assert.deepEqual(archive.get(packaged), new Uint8Array(await readFile(path)), `Conteúdo de ${packaged}`)
      assert.throws(() => checkExtension(entries.filter(([name]) => name !== packaged), version, buildOutputs),
        error => error.message.includes(packaged), `Deveria recusar ZIP sem ${packaged}`)
    }
  }
})

test('o ZIP final abre a extensão e analisa um CSV local sem servidor, chave ou mudança de permissões', { timeout: 45_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'aura-release-smoke-'))
  const ext = join(root, 'extension')
  let context
  try {
    const manifest = checkExtension(entries, version, buildOutputs)
    for (const [name, data] of entries) {
      const path = resolve(ext, name)
      assert.ok(path.startsWith(ext + sep), 'Caminho inválido no pacote')
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, data)
    }
    context = await chromium.launchPersistentContext(join(root, 'profile'), {
      channel: 'chromium', executablePath: process.env.AURA_BROWSER_BIN || undefined, headless: true,
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    })
    // No gateway to start, no host grant and no live pages. This release check
    // must remain functional even without internet (independent from demo tests).
    await context.setOffline(true)
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 })
    const url = new URL(worker.url())
    assert.equal(url.protocol, 'chrome-extension:')
    assert.equal(url.pathname, '/' + manifest.background.service_worker)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`chrome-extension://${url.host}/${manifest.side_panel.default_path}`)
    await page.getByLabel('Arquivo para a Aura').setInputFiles({ name: 'teste-local.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Linha;Valor\nAmostra;42\nOutra;8\n') })
    await page.getByRole('button', { name: 'Explorar tabelas', exact: true }).click()
    await page.getByRole('cell', { name: 'Amostra', exact: true }).waitFor()
    assert.equal(await page.getByRole('cell', { name: '42', exact: true }).count(), 1)
    assert.ok(await page.evaluate(() => Array.from(document.styleSheets).some(sheet => sheet.href?.endsWith('/panel.css') && sheet.cssRules.length)))
    assert.deepEqual(errors, [])
  } finally {
    try { await context?.close() } finally { await rm(root, { recursive: true, force: true }) }
  }
})
