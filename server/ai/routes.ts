import type { IncomingMessage, ServerResponse } from 'node:http'
import { isObject, maxAiRequestBytes, type AiEvent } from '../../src/platform/aiProtocol.js'
import { analyze, parseInput } from './analyze.js'
import { AiError, chat, parseModel } from './model.js'
import { createProviderStore } from './providerStore.js'

let providerStore: ReturnType<typeof createProviderStore> | undefined
let running = 0

function models() { return providerStore ??= createProviderStore() }

function referencedModel(value: unknown, withKey = false) {
  if (!isObject(value) || typeof value.providerId !== 'string') return undefined
  const model = models().get(value.providerId, withKey)
  if (!model) throw new AiError('模型配置已失效，请重新保存。', 404)
  if (model.revision !== value.providerRevision) throw new AiError('模型配置已更新，请重新选择后再继续。', 409)
  return model
}

function readModelDraft(value: unknown) {
  const previous = referencedModel(value)
  const model = parseModel(value, previous)
  if (!model.apiKey && previous?.kind === model.kind && previous.url === model.url) {
    return { model: parseModel(value, referencedModel(value, true)), previous }
  }
  return { model, previous }
}

async function readInput(request: IncomingMessage, limit: number): Promise<unknown> {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new AiError('请求必须使用 JSON。')
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > limit) { request.resume(); throw new AiError('所选会话超过本次分析的 8 MiB 上限。', 413) }
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new AiError('请求中的 JSON 无效。') }
}

export async function handleAi(request: IncomingMessage, response: ServerResponse, path: string, json: (response: ServerResponse, status: number, body: unknown) => void) {
  const controller = new AbortController()
  response.on('close', () => controller.abort())
  const send = (event: AiEvent) => { if (!response.destroyed) response.write(JSON.stringify(event) + '\n') }
  try {
    const savedId = path.match(/^\/api\/ai\/providers\/([a-f0-9-]{36})$/)?.[1]
    if (request.method === 'GET' && path === '/api/ai/providers') {
      json(response, 200, { providers: models().list() })
      return
    }
    if (request.method === 'GET' && savedId) {
      const saved = models().get(savedId)
      if (!saved) throw new AiError('模型配置已失效，请重新保存。', 404)
      json(response, 200, saved)
      return
    }
    if (request.method !== 'POST') throw new AiError('接口不存在。', 404)
    if (path === '/api/ai/test') {
      const value = await readInput(request, 16_384)
      const savedOnly = isObject(value) && typeof value.providerId === 'string' && !('kind' in value)
      const config = savedOnly ? referencedModel(value, true) : readModelDraft(value).model
      if (!config) throw new AiError('请先配置模型。')
      await chat(config, 'This is a connectivity check.', 'Reply with OK.', controller.signal, 1024)
      json(response, 200, { ok: true })
    } else if (path === '/api/ai/providers') {
      const value = await readInput(request, 16_384)
      const { model, previous } = readModelDraft(value)
      json(response, 200, models().save(model, previous))
    } else if (path === '/api/ai/compare') {
      const payload = await readInput(request, maxAiRequestBytes)
      if (!isObject(payload) || typeof payload.providerId !== 'string') throw new AiError('请先配置模型。')
      const provider = referencedModel(payload, true)
      if (!provider) throw new AiError('请先配置模型。')
      const input = parseInput(payload.input)
      if (running >= 2) throw new AiError('有其他分析正在运行，请稍后重试。', 429)
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' })
      running++
      try { await analyze(provider, input, controller.signal, send) }
      finally { running-- }
      response.end()
    } else throw new AiError('接口不存在。', 404)
  } catch (error) {
    if (response.destroyed) return
    const message = error instanceof AiError ? error.message : '模型分析失败。'
    if (response.headersSent) { send({ type: 'error', error: message }); response.end() }
    else json(response, error instanceof AiError ? error.status : 500, { error: message })
  }
}
