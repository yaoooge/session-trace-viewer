import { lookup } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { isLoopbackModelHost, isObject, isProviderKind, providerPresets, type AiProvider } from '../../src/platform/aiProtocol.js'

export class AiError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export class ChatOutputLimitError extends AiError {
  constructor(message: string) { super(message, 502) }
}

export interface ModelConfig extends Omit<AiProvider, 'id' | 'revision'> { apiKey?: string }

const nonPublic = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) nonPublic.addSubnet(address, prefix)
const globallyRouted = new BlockList()
globallyRouted.addSubnet('2000::', 3, 'ipv6')
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]] as const) nonPublic.addSubnet(address, prefix, 'ipv6')

function isPublic(address: string, family: number) {
  return family === 4 ? !nonPublic.check(address) : family === 6
    && globallyRouted.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6')
}

export function parseModel(value: unknown, previous?: ModelConfig): ModelConfig {
  if (!isObject(value) || !isProviderKind(value.kind) || typeof value.model !== 'string'
    || !value.model.trim() || value.model.length > 160 || typeof value.contextTokens !== 'number'
    || !Number.isInteger(value.contextTokens) || value.contextTokens < 8192 || value.contextTokens > 2_000_000) {
    throw new AiError('请填写 Model ID 和有效的上下文窗口（8,192 至 2,000,000 Token）。')
  }
  const { apiKey } = value
  if (apiKey !== undefined && (typeof apiKey !== 'string' || apiKey.length > 4096 || /[\x00-\x1f\x7f]/.test(apiKey))) throw new AiError('API Key 格式无效。')
  const savedUrl = previous?.kind === value.kind ? previous.url : undefined
  const presetUrl = value.url === savedUrl && savedUrl ? savedUrl : providerPresets[value.kind].url
  const rawUrl = value.kind === 'custom' ? value.url : presetUrl
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048) throw new AiError('接口 URL 无效。')
  let url: URL
  try { url = new URL(rawUrl) } catch { throw new AiError('接口 URL 无效。') }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.search || url.hash) {
    throw new AiError('使用 HTTPS 或 HTTP，URL 不可带凭据、查询或片段。')
  }
  const loopback = isLoopbackModelHost(url.hostname)
  const remoteHttp = url.protocol === 'http:' && !loopback
  const address = url.hostname.replace(/^\[|\]$/g, '')
  const family = isIP(address)
  if (!loopback && family && !isPublic(address, family)) throw new AiError('公网模型端点不可使用内部地址。')
  if (remoteHttp && !(value.kind === 'custom' && value.allowInsecureHttp === true)) {
    throw new AiError('此地址使用公网 HTTP。请勾选「允许此地址使用明文 HTTP」，或改用 HTTPS。')
  }
  url.pathname = url.pathname.replace(/\/+$/, '')
  if (!url.pathname.endsWith('/chat/completions')) url.pathname += '/chat/completions'
  const endpoint = url.toString()
  if (value.kind === 'kimi' && value.url !== undefined && value.url !== rawUrl && value.url !== endpoint) {
    throw new AiError('Kimi 预设地址已更新，请刷新页面后重新选择服务商。')
  }
  const savedKey = savedUrl === endpoint ? previous?.apiKey : undefined
  return { kind: value.kind, model: value.model.trim(), url: endpoint, contextTokens: value.contextTokens,
    allowInsecureHttp: remoteHttp, apiKey: apiKey?.trim() || savedKey }
}

function chatResponse(config: ModelConfig, body: string, signal: AbortSignal): Promise<{ status: number; payload: unknown }> {
  const url = new URL(config.url)
  const envKey = {
    deepseek: 'DEEPSEEK_API_KEY',
    glm: 'GLM_API_KEY',
    kimi: url.hostname === 'api.kimi.com' ? 'KIMI_API_KEY' : 'MOONSHOT_API_KEY',
    custom: 'VIEWER_AI_API_KEY',
  }[config.kind]
  const apiKey = config.apiKey || process.env[envKey]
  const timeout = AbortSignal.timeout(120_000)
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const upstream = request(url, {
      method: 'POST', signal: AbortSignal.any([signal, timeout]), agent: false,
      headers: {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      lookup(hostname, options, callback) {
        if (hostname === 'localhost') {
          if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
          else callback(null, '127.0.0.1', 4)
          return
        }
        lookup(hostname, { all: true }, (error, addresses) => {
          if (error) { callback(error, '', 0); return }
          if (!addresses.length || addresses.some(({ address, family }) => !isPublic(address, family))) {
            callback(Object.assign(new Error('目标解析到内部地址。'), { code: 'AI_INTERNAL_ADDRESS' }), '', 0)
            return
          }
          if (options.all) callback(null, addresses)
          else callback(null, addresses[0].address, addresses[0].family)
        })
      },
    }, (response) => {
      const status = response.statusCode ?? 502
      if (status < 200 || status >= 300) {
        response.destroy()
        const detail = status === 401 || status === 403 ? '模型服务拒绝认证，请检查 API Key。'
          : status === 429 ? '模型服务限流或额度不足。' : status === 404 ? '模型或接口不存在，请检查 Model ID 和 URL。' : ''
        reject(new AiError(`模型服务返回 HTTP ${status}。${detail}`, 502))
        return
      }
      let size = 0
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 1_048_576) {
          reject(new AiError('模型响应过大。', 502))
          response.destroy()
        } else chunks.push(chunk)
      })
      response.on('error', () => reject(new AiError('模型响应连接中断。', 502)))
      response.on('end', () => {
        try { resolve({ status, payload: JSON.parse(Buffer.concat(chunks).toString('utf8')) }) }
        catch { reject(new AiError(`模型服务返回 HTTP ${status}，响应不是有效 JSON。`, 502)) }
      })
    })
    upstream.on('error', (error: NodeJS.ErrnoException) => reject(new AiError(timeout.aborted ? '模型请求超时。'
      : error.code === 'AI_INTERNAL_ADDRESS' ? '模型地址解析到内部网络。' : '无法连接模型服务。', 502)))
    upstream.end(body)
  })
}

const knownFinishReasons = new Set(['stop', 'length', 'tool_calls', 'function_call', 'content_filter'])

function hasText(value: unknown) { return typeof value === 'string' && !!value.trim() }

export function readChatContent(reply: unknown, status: number, maxTokens: number) {
  const first: unknown = isObject(reply) && Array.isArray(reply.choices) ? reply.choices[0] : undefined
  const choice = isObject(first) ? first : undefined
  const message = isObject(choice?.message) ? choice.message : undefined
  const content = message?.content
  if (typeof content === 'string' && content.trim()) return content.trim()
  if (Array.isArray(content)) {
    const text = content.flatMap((part: unknown) => isObject(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('').trim()
    if (text) return text
  }

  const reason = choice?.finish_reason
  const finish = typeof reason === 'string' && knownFinishReasons.has(reason) ? reason : reason == null ? '未提供' : '其他'
  const usage = isObject(reply) && isObject(reply.usage) ? reply.usage : undefined
  const details = isObject(usage?.completion_tokens_details) ? usage.completion_tokens_details : undefined
  const diagnostics = [`HTTP ${status}`, `finish_reason=${finish}`, `输出上限 ${maxTokens} Token`]
  if (Number.isSafeInteger(usage?.completion_tokens)) diagnostics.push(`实际输出 ${usage?.completion_tokens} Token`)
  if (Number.isSafeInteger(details?.reasoning_tokens)) diagnostics.push(`推理 ${details?.reasoning_tokens} Token`)
  if (!choice) diagnostics.push('缺少 choices[0]')
  else if (!message) diagnostics.push('缺少 message')
  else {
    const contentState = content === null ? 'null' : content === undefined ? '未提供'
      : typeof content === 'string' ? '空字符串' : Array.isArray(content) ? '无文本片段' : '格式不支持'
    diagnostics.push(`message.content=${contentState}`)
    if (hasText(message.reasoning_content) || hasText(message.reasoning)) diagnostics.push('有推理字段')
    if (hasText(message.refusal)) diagnostics.push('有拒答字段')
    if (Array.isArray(message.tool_calls) && message.tool_calls.length) diagnostics.push('有工具调用字段')
  }
  const diagnostic = `模型未返回可用内容（${diagnostics.join('，')}）。`
  if (reason === 'length') throw new ChatOutputLimitError(diagnostic)
  throw new AiError(diagnostic, 502)
}

export async function chat(config: ModelConfig, system: string, input: string, signal: AbortSignal, maxTokens: number) {
  const { status, payload } = await chatResponse(config, JSON.stringify({
    model: config.model, messages: [{ role: 'system', content: system }, { role: 'user', content: input }], max_tokens: maxTokens,
  }), signal)
  return readChatContent(payload, status, maxTokens)
}
