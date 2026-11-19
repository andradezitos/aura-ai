import { build } from 'esbuild'
import { cp, mkdir, rm } from 'node:fs/promises'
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

await Promise.all([
  build({ ...web, entryPoints: { panel: 'src/ui/main.tsx', background: 'extension/background.ts' }, outdir: 'dist/extension' }),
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
    cp('node_modules/pdfjs-dist/cmaps', 'dist/' + output + '/chunks/pdf-cmaps', { recursive: true }),
    cp('node_modules/pdfjs-dist/standard_fonts', 'dist/' + output + '/chunks/pdf-fonts', { recursive: true }),
    cp('node_modules/pdfjs-dist/LICENSE', 'dist/' + output + '/PDFjs-LICENSE.txt'),
    cp('node_modules/fflate/LICENSE', 'dist/' + output + '/fflate-LICENSE.txt'),
  ]),
])
