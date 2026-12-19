import { zipSync } from 'fflate'
import { checkExtension } from './release-check.mjs'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const extension = resolve(root, 'dist/extension')
const packageInfo = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const mtime = new Date(2020, 0, 1)
async function files(path) {
  const entries = await readdir(resolve(extension, path), { withFileTypes: true })
  const values = []
  for (const entry of entries.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))) {
    const name = path ? path + '/' + entry.name : entry.name
    if (entry.isDirectory()) values.push(...await files(name))
    else if (entry.isFile()) values.push([name, [new Uint8Array(await readFile(resolve(extension, name))), { mtime }]])
  }
  return values
}

const entries = await files('')
const buildOutputs = JSON.parse(await readFile(resolve(root, 'dist/extension-outputs.json'), 'utf8'))
checkExtension(entries.map(([name, [data]]) => [name, data]), packageInfo.version, buildOutputs)
const zip = zipSync(Object.fromEntries(entries), { level: 6, mtime })
const out = resolve(root, 'dist/packages')
await mkdir(out, { recursive: true })
const name = `aura-ai-${packageInfo.version}-chrome-edge.zip`
const hash = createHash('sha256').update(zip).digest('hex')
await writeFile(resolve(out, name), zip)
await writeFile(resolve(out, name + '.sha256'), `${hash}  ${name}\n`)
console.log(`${name} · ${entries.length} arquivos · SHA-256 ${hash}`)
