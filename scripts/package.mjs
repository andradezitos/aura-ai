import { zipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const extension = resolve(root, 'dist/extension')
const packageInfo = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const manifest = JSON.parse(await readFile(resolve(extension, 'manifest.json'), 'utf8'))
if (manifest.version !== packageInfo.version) throw new Error('A versão do manifesto e a do pacote precisam coincidir.')
const mtime = new Date(2020, 0, 1)
async function files(path) {
  const entries = await readdir(resolve(extension, path), { withFileTypes: true })
  const values = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const name = path ? path + '/' + entry.name : entry.name
    if (entry.isDirectory()) values.push(...await files(name))
    else if (entry.isFile()) values.push([name, [new Uint8Array(await readFile(resolve(extension, name))), { mtime }]])
  }
  return values
}

const entries = await files('')
const required = ['panel.html', 'panel.js', 'background.js', 'chunks/pdf.worker.mjs', 'manifest.json']
if (!required.every(name => entries.some(entry => entry[0] === name))) throw new Error('O build da extensão está incompleto.')
const zip = zipSync(Object.fromEntries(entries), { level: 6, mtime })
const out = resolve(root, 'dist/packages')
await mkdir(out, { recursive: true })
const name = `aura-ai-${packageInfo.version}-chrome-edge.zip`
const hash = createHash('sha256').update(zip).digest('hex')
await writeFile(resolve(out, name), zip)
await writeFile(resolve(out, name + '.sha256'), `${hash}  ${name}\n`)
console.log(`${name} · ${entries.length} arquivos · SHA-256 ${hash}`)
