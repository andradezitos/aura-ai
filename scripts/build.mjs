import { build } from 'esbuild'
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
await rm('dist', { recursive: true, force: true })
await Promise.all(['extension', 'demo'].map(out => mkdir('dist/' + out + '/chunks', { recursive: true })))

const web = {
  bundle: true,
  format: 'esm',
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  target: ['chrome116'],
  minify: true,
  logLevel: 'info',
  loader: { '.woff2': 'file' },
}

const pdfDirectories = [
  ['node_modules/pdfjs-dist/cmaps', 'chunks/pdf-cmaps'],
  ['node_modules/pdfjs-dist/standard_fonts', 'chunks/pdf-fonts'],
]
// Inventory from the installed dependency, not from the destination. A copy
// missing an individual CMap or font still has to fail the packaging check.
const pdfOutputs = (await Promise.all(pdfDirectories.map(async ([source, target]) => {
  const files = (await readdir(source, { recursive: true, withFileTypes: true })).filter(entry => !entry.isDirectory())
  if (!files.length || files.some(entry => !entry.isFile())) throw new Error(`Recursos PDF inválidos: ${source}`)
  return files.map(entry => `${target}/${relative(source, join(entry.parentPath, entry.name)).split(sep).join('/')}`)
}))).flat()

await Promise.all([
  build({ ...web, entryPoints: { panel: 'src/ui/main.tsx', background: 'extension/background.ts' }, outdir: 'dist/extension', metafile: true }).then(({ metafile }) => {
    // Bundled JS imports may be lazy (PDF/XLSX); the panel alone opening
    // does not prove that their generated chunks are in the release archive.
    const files = Object.keys(metafile.outputs).map(file => relative('dist/extension', file).split(sep).join('/'))
    return writeFile('dist/extension-outputs.json', JSON.stringify([...files, ...pdfOutputs].sort()) + '\n')
  }),
  build({ ...web, entryPoints: { demo: 'src/demo/main.tsx' }, outdir: 'dist/demo' }),
  build({
    bundle: true, format: 'esm', platform: 'node', target: 'node22',
    entryPoints: ['server/index.ts'], outfile: 'dist/server.mjs', sourcemap: 'linked',
  }),
  cp('extension/panel.html', 'dist/extension/panel.html'),
  cp('extension/manifest.json', 'dist/extension/manifest.json'),
  cp('src/demo/index.html', 'dist/demo/index.html'),
  cp('assets', 'dist/extension/assets', { recursive: true }),
  cp('assets', 'dist/demo/assets', { recursive: true }),
  cp('node_modules/geist/LICENSE.txt', 'dist/extension/Geist-OFL.txt'),
  cp('node_modules/geist/LICENSE.txt', 'dist/demo/Geist-OFL.txt'),
  ...['extension', 'demo'].flatMap(output => [
    cp('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', 'dist/' + output + '/chunks/pdf.worker.mjs'),
    ...pdfDirectories.map(([source, target]) => cp(source, 'dist/' + output + '/' + target, { recursive: true })),
    cp('node_modules/pdfjs-dist/LICENSE', 'dist/' + output + '/PDFjs-LICENSE.txt'),
    cp('node_modules/fflate/LICENSE', 'dist/' + output + '/fflate-LICENSE.txt'),
  ]),
])
