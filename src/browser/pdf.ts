import { getDocument, PasswordResponses, PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs'

const maxPages = 45
const textLimit = 32_000
export async function readPdf(buffer: ArrayBuffer, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(30_000)
  let transport: Worker | undefined
  let worker: InstanceType<typeof PDFWorker> | undefined
  let task: ReturnType<typeof getDocument> | undefined
  let protectedFile = false
  let workerFailed = false
  let rejectRead: (reason?: unknown) => void
  const stopped = new Promise<never>((_resolve, reject) => { rejectRead = reject })
  const abort = () => {
    rejectRead(signal?.aborted ? signal.reason : timeout.reason)
    if (task) void task.destroy().catch(() => undefined)
    transport?.terminate()
  }
  signal?.addEventListener('abort', abort, { once: true })
  timeout.addEventListener('abort', abort, { once: true })
  try {
    transport = new Worker(new URL('./pdf.worker.mjs', import.meta.url), { type: 'module' })
    worker = PDFWorker.create({ port: transport })
    task = getDocument({
      data: buffer, worker,
      cMapUrl: new URL('./pdf-cmaps/', import.meta.url).href,
      cMapPacked: true,
      useWorkerFetch: false,
      standardFontDataUrl: new URL('./pdf-fonts/', import.meta.url).href,
      useSystemFonts: false,
      disableFontFace: true,
      useWasm: false,
      stopAtErrors: true,
    })
    task.onPassword = (_update: (password: string) => void, reason: number) => {
      protectedFile = reason === PasswordResponses.NEED_PASSWORD || reason === PasswordResponses.INCORRECT_PASSWORD
      void task?.destroy().catch(() => undefined)
    }
    transport.addEventListener('error', () => {
      workerFailed = true
      rejectRead(new Error('O leitor de PDF não conseguiu iniciar.'))
    }, { once: true })
    const pdf = await Promise.race([task.promise, stopped])
    const excerpts: string[] = []
    let length = 0, processed = 0
    for (let index = 1; index <= Math.min(pdf.numPages, maxPages) && length < textLimit; index++) {
      signal?.throwIfAborted()
      if (timeout.aborted) throw new Error('Tempo de leitura excedido.')
      const page = await Promise.race([pdf.getPage(index), stopped])
      const content = await Promise.race([page.getTextContent(), stopped])
      let section = ''
      let previousY: number | undefined
      for (const item of content.items) {
        if (!('str' in item)) continue
        const y = item.transform[5]
        const breaks = previousY !== undefined && Math.abs(y - previousY) >= 4
        if (breaks && section && !section.endsWith('\n')) section += '\n'
        section += item.str + (item.hasEOL ? '\n' : ' ')
        previousY = y
        if (section.length + length > textLimit) break
      }
      processed = index
      const text = section.trim()
      if (text) {
        const excerpt = `Página ${index}\n${text}`.slice(0, Math.max(0, textLimit - length))
        excerpts.push(excerpt)
        length += excerpt.length + 2
      }
      page.cleanup()
    }
    if (!excerpts.length) throw new Error('Este PDF parece digitalizado ou sem camada de texto. Use um PDF pesquisável.')
    return {
      text: excerpts.join('\n\n'),
      detail: `${processed} de ${pdf.numPages} ${pdf.numPages === 1 ? 'página' : 'páginas'}${length >= textLimit ? ' · trecho inicial' : ''}`,
    }
  } catch (error) {
    if (protectedFile) throw new Error('Este PDF exige uma senha. Abra uma cópia desbloqueada no seu computador.')
    if (signal?.aborted) signal.throwIfAborted()
    if (timeout.aborted) throw new Error('A leitura do PDF excedeu o tempo limite.')
    if (error instanceof Error && error.message.startsWith('Este PDF')) throw error
    throw new Error('Não consegui ler o PDF. Verifique se o arquivo abre normalmente.')
  } finally {
    signal?.removeEventListener('abort', abort)
    timeout.removeEventListener('abort', abort)
    if (!workerFailed && !signal?.aborted && !timeout.aborted) {
      await Promise.race([task?.destroy().catch(() => undefined), stopped]).catch(() => undefined)
    }
    worker?.destroy()
    transport?.terminate()
  }
}
