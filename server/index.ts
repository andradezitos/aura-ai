import { timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseInput } from '../src/core/contract.ts'
import { runOpenAI } from './openai.ts'
import { checkOllama, isLocalModel, runOllama } from './ollama.ts'

const env = process.env
const port = Number(env.AURA_PORT || 8787)
const host = '127.0.0.1'
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('AURA_PORT deve estar entre 1024 e 65535.')
const extensionId = env.AURA_EXTENSION_ID || ''
const token = env.AURA_ACCESS_TOKEN || ''
const key = env.OPENAI_API_KEY || ''
const authenticated = /^[a-p]{32}$/.test(extensionId) && token.length >= 32
const ollama = { port: Number(env.OLLAMA_PORT || 11434), model: env.OLLAMA_MODEL?.trim() || '' }
const ollamaConfigured = isLocalModel(ollama.model) && Number.isInteger(ollama.port) && ollama.port >= 1024 && ollama.port <= 65535
const extensionOrigin = `chrome-extension://${extensionId}`
const maxBody = 384 * 1024
const root = fileURLToPath(new URL('./demo/', import.meta.url))
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
}
let inflight = 0

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value))
}

function authorized(header: string | undefined) {
  const received = Buffer.from(header || '')
  const expected = Buffer.from(`Bearer ${token}`)
  return received.length === expected.length && timingSafeEqual(received, expected)
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let length = 0
    req.on('data', (chunk: Buffer) => {
      length += chunk.length
      if (length > maxBody) {
        chunks.length = 0
        reject(new RangeError('Contexto muito grande. Remova abas ou envie uma seleção.'))
      } else chunks.push(chunk)
    })
    req.once('end', () => {
      if (length > maxBody) return
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { reject(new Error('JSON inválido.')) }
    })
    req.once('error', reject)
  })
}

async function modelRequest(req: IncomingMessage, res: ServerResponse, connectionCheck: boolean) {
  const origin = req.headers.origin
  const extensionClient = origin === undefined && req.method === 'POST' && req.headers['x-aura-extension'] === extensionId
  if ((!extensionClient && origin !== extensionOrigin) || !/^[a-p]{32}$/.test(extensionId)) {
    return json(res, 403, { error: 'AURA_EXTENSION_ID não corresponde à extensão conectada.' })
  }
  res.setHeader('Access-Control-Allow-Origin', extensionOrigin)
  res.setHeader('Vary', 'Origin')
  if (req.method === 'OPTIONS') {
    return res.writeHead(204, {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Aura-Extension, X-Aura-Provider',
    }).end()
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST para pedir um plano.' })
  if (!authenticated) return json(res, 503, { error: 'Configure o ID da extensão e o token local no servidor.' })
  if (!authorized(req.headers.authorization)) return json(res, 401, { error: 'Token do serviço local inválido.' })
  const provider = req.headers['x-aura-provider'] ?? 'openai'
  if (provider !== 'openai' && provider !== 'ollama') return json(res, 400, { error: 'Provedor de IA desconhecido.' })
  if (provider === 'openai' && !key) return json(res, 503, { error: 'Configure OPENAI_API_KEY no servidor.' })
  if (provider === 'ollama' && !ollamaConfigured) return json(res, 503, { error: 'Configure OLLAMA_MODEL e OLLAMA_PORT no servidor.' })
  if (connectionCheck) {
    if (provider === 'ollama') {
      try {
        await checkOllama({ ...ollama, signal: AbortSignal.timeout(3500) })
      } catch (error) {
        return json(res, 503, { error: error instanceof Error && error.name === 'Error' ? error.message : 'O Ollama não respondeu a tempo.' })
      }
    }
    return json(res, 200, { ok: true, provider, model: provider === 'ollama' ? ollama.model : env.OPENAI_MODEL || 'gpt-5-mini' })
  }
  if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, { error: 'A solicitação deve usar JSON.' })
  if (Number(req.headers['content-length']) > maxBody) return json(res, 413, { error: 'Contexto muito grande. Remova abas ou envie uma seleção.' })
  if (inflight >= 2) return json(res, 429, { error: 'A Aura já está processando outras tarefas. Tente novamente em instantes.' })
  inflight++
  const abort = new AbortController()
  const timeout = setTimeout(() => abort.abort(), provider === 'ollama' ? 175_000 : 60_000)
  res.once('close', () => abort.abort())
  try {
    let input
    try { input = parseInput(await readJson(req)) } catch (error) {
      const tooLarge = error instanceof RangeError
      return json(res, tooLarge ? 413 : 400, {
        error: tooLarge ? 'Contexto muito grande. Remova abas ou envie uma seleção.' : 'A tarefa contém dados inválidos.',
      })
    }

    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' })
    const send = (event: object) => { if (!res.destroyed) res.write(JSON.stringify(event) + '\n') }
    send({ type: 'progress', received: 0 })

    try {
      const onProgress = (received: number) => send({ type: 'progress', received })
      const result = provider === 'ollama' ? await runOllama(input, { ...ollama, signal: abort.signal, onProgress })
        : await runOpenAI(input, {
        key,
        model: env.OPENAI_MODEL || 'gpt-5-mini',
        signal: abort.signal,
        onProgress,
      })
      send({ type: 'result', plan: result })
    } catch (error) {
      const message = abort.signal.aborted ? 'A solicitação foi cancelada ou excedeu o tempo de resposta.'
        : error instanceof Error && !['SyntaxError', 'TypeError'].includes(error.name) ? error.message
          : 'O serviço não conseguiu concluir a resposta da IA.'
      send({ type: 'error', message })
    }
    res.end()
  } finally {
    clearTimeout(timeout)
    inflight--
  }
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  if (req.headers.host !== `${host}:${port}` && req.headers.host !== `localhost:${port}`) {
    return json(res, 403, { error: 'Use o endereço local do serviço.' })
  }
  try {
    const path = new URL(req.url || '/', `http://${host}:${port}`).pathname
    if (path === '/v1/plan' || path === '/v1/connection') return await modelRequest(req, res, path === '/v1/connection')
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Método indisponível.' })
    if (path === '/health') return json(res, 200, { ok: true, modelConfigured: authenticated && (!!key || ollamaConfigured) })
    const target = resolve(root, '.' + (path === '/' ? '/index.html' : path))
    const type = types[extname(target)]
    if (!target.startsWith(root.replace(/\/$/, '') + sep) || !type) return json(res, 404, { error: 'Página não encontrada.' })
    const asset = await readFile(target)
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': asset.length }).end(req.method === 'HEAD' ? undefined : asset)
  } catch (error) {
    if (res.headersSent) return res.end()
    const missing = error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'
    return json(res, missing ? 404 : 500, { error: missing ? 'Página não encontrada.' : 'Falha no serviço local.' })
  }
})
server.requestTimeout = 15_000
server.headersTimeout = 10_000
server.listen(port, host, () => {
  console.log(`Aura AI disponível em http://${host}:${port}`)
  if ((key || ollama.model) && !authenticated) console.log('Configure AURA_EXTENSION_ID e AURA_ACCESS_TOKEN para usar um modelo.')
})
