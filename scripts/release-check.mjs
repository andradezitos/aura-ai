import { posix } from 'node:path'

// Validate the generated bundle, not the source tree. The reviewer reuses this
// same check on the ZIP bytes before loading them in a pristine browser profile.
export function checkExtension(entries, expectedVersion, buildOutputs) {
  const contents = new Map(entries)
  function requireFile(path) {
    if (!contents.get(path)?.byteLength) throw new Error(`Arquivo ausente ou vazio no pacote: ${path}`)
    return contents.get(path)
  }
  const text = path => new TextDecoder().decode(requireFile(path))
  const manifest = JSON.parse(text('manifest.json'))
  if (!Array.isArray(buildOutputs) || !buildOutputs.length) throw new Error('Inventário do build da extensão ausente.')
  for (const file of buildOutputs) requireFile(file)
  if (manifest.manifest_version !== 3 || manifest.version !== expectedVersion) {
    throw new Error('O manifesto MV3 e a versão do pacote precisam coincidir.')
  }
  if (manifest.host_permissions?.length) throw new Error('O pacote não deve conceder acesso permanente a sites.')
  function localFile(owner, reference) {
    if (!reference || /^(?:[a-z]+:|\/|\\|#)/i.test(reference)) throw new Error(`Caminho não local em ${owner}: ${reference}`)
    const path = posix.join(posix.dirname(owner), reference)
    requireFile(path)
    return path
  }
  localFile('manifest.json', manifest.background?.service_worker)
  const panel = localFile('manifest.json', manifest.side_panel?.default_path)
  for (const reference of [...Object.values(manifest.icons || {}), ...Object.values(manifest.action?.default_icon || {})]) {
    localFile('manifest.json', reference)
  }
  // panel.html is checked into the repo; all links and scripts must resolve
  // within the unpacked ZIP, even if a future entry point changes its name.
  for (const [, reference] of text(panel).matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)) localFile(panel, reference)
  for (const file of contents.keys()) {
    if (file.endsWith('.css')) {
      for (const [, reference] of text(file).matchAll(/url\(\s*["']?([^)'"\s]+)["']?\s*\)/gi)) {
        if (!reference.startsWith('data:')) localFile(file, reference)
      }
    }
    if (file.split('/').some(part => part.startsWith('.')) || /^(?:server\.mjs|package(?:-lock)?\.json)$|\.map$/i.test(file)) {
      throw new Error(`Arquivo que não pertence à extensão: ${file}`)
    }
  }
  // Also check fixed resources outside the build's generated inventory.
  for (const file of ['panel.css', 'panel.js', 'assets/aura-orb.webp', 'chunks/pdf.worker.mjs',
    'Geist-OFL.txt', 'PDFjs-LICENSE.txt', 'fflate-LICENSE.txt']) requireFile(file)
  return manifest
}
