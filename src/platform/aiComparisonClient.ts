import { isAiEvent, isAiProvider, isObject, type AiEvent, type AiInput, type AiProvider, type ProviderDraft } from './aiProtocol'

async function aiRequest(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(`/api/ai/${path}`, {
    signal,
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (response.ok) return response
  const error: unknown = await response.json().catch(() => undefined)
  throw new Error(isObject(error) && typeof error.error === 'string' ? error.error : '本机 AI 接口暂不可用。')
}

async function readProvider(response: Response) {
  const value: unknown = await response.json()
  if (!isAiProvider(value)) throw new Error('本机模型配置格式无效。')
  return value
}

export async function saveAiProvider(draft: ProviderDraft) { return readProvider(await aiRequest('providers', draft)) }
export async function getAiProvider(id: string) { return readProvider(await aiRequest(`providers/${encodeURIComponent(id)}`)) }
export async function listAiProviders(signal: AbortSignal) {
  const value: unknown = await (await aiRequest('providers', undefined, signal)).json()
  if (!isObject(value) || !Array.isArray(value.providers) || !value.providers.every(isAiProvider)) throw new Error('本机模型历史格式无效。')
  return value.providers
}

export async function testAiProvider(draft: ProviderDraft | { providerId: string; providerRevision: string }, signal: AbortSignal) { await aiRequest('test', draft, signal) }

export async function runAiComparison(provider: Pick<AiProvider, 'id' | 'revision'>, input: AiInput, signal: AbortSignal, onProgress: (event: Extract<AiEvent, { type: 'progress' }>) => void) {
  const response = await aiRequest('compare', { providerId: provider.id, providerRevision: provider.revision, input }, signal)
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) throw new Error('无法读取 AI 报告。')
  let pending = ''
  function parse(line: string) {
    const event: unknown = JSON.parse(line)
    if (!isAiEvent(event)) throw new Error('本机 AI 接口返回了无效事件。')
    if (event.type === 'error') throw new Error(event.error)
    if (event.type === 'progress') onProgress(event)
    return event.type === 'report' ? event : undefined
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      pending += value ?? ''
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        const event = line.trim() ? parse(line) : undefined
        if (event) return event
      }
      if (done) break
    }
    const event = pending.trim() ? parse(pending) : undefined
    if (event) return event
    throw new Error('分析连接在报告完成前断开。')
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
