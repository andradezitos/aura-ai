// Handles UTF-8 and arbitrary transport chunk boundaries. Bound a single frame.
export async function* lines(body: ReadableStream<Uint8Array>, maxLine = 240_000) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let complete = false
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) {
        complete = true
        break
      }
      buffer += decoder.decode(chunk.value, { stream: true })
      let end = buffer.indexOf('\n')
      while (end !== -1) {
        if (end > maxLine) throw new Error('A resposta excedeu o limite.')
        yield buffer.slice(0, end).replace(/\r$/, '')
        buffer = buffer.slice(end + 1)
        end = buffer.indexOf('\n')
      }
      if (buffer.length > maxLine) throw new Error('A resposta excedeu o limite.')
    }
    buffer += decoder.decode()
    if (buffer.trim()) yield buffer
  } finally {
    if (!complete) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
