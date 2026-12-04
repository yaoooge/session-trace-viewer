import { describe, expect, it, vi } from 'vitest'
import { analyze, segmentSessions } from '../../../server/ai/analyze'
import { chat, parseModel, readChatContent } from '../../../server/ai/model'
import { inputBytes, type AiEvent, type AiInput } from '../../../src/platform/aiProtocol'

vi.mock('../../../server/ai/model', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../server/ai/model')>(),
  chat: vi.fn(),
}))

const report = { summary: { text: '核对结果。', evidenceIds: ['E-A-1'] }, recommendations: [], limitations: [] }

function input(content: string): AiInput {
  return { schemaVersion: 2, baseline: 'A', metrics: [], sessions: [
    { id: 'A', format: 'harmonybot-markdown', content, locations: [{ id: 'E-A-1', step: 1, pointer: '步骤 1', offset: 0 }] },
    { id: 'B', format: 'harmonybot-markdown', content: '第二条会话', locations: [] },
  ] }
}

const model = parseModel({ kind: 'custom', model: 'test', url: 'http://127.0.0.1:4182/v1', contextTokens: 8192 })

describe('AI comparison', () => {
  it('preserves every character in a long record and respects the serialized budget', () => {
    const { sessions } = input('首条\n' + '结果💡\n' + '数据💡'.repeat(600))
    const segments = segmentSessions(sessions, 670)
    expect(segments.length).toBeGreaterThan(2)
    for (const session of sessions) {
      expect(segments.filter(({ session: id }) => id === session.id).map(({ content }) => content).join('')).toBe(session.content)
    }
    expect(segments.every((segment) => inputBytes(segment) <= 670 && !/[\uD800-\uDBFF]$/.test(segment.content))).toBe(true)
    expect(segments.filter(({ locations }) => locations.some(({ id }) => id === 'E-A-1'))).toHaveLength(1)
  })

  it('reports incomplete coverage and verifies references against only available evidence', async () => {
    vi.mocked(chat).mockReset().mockImplementation(async (_config, _prompt, raw) => {
      const payload = JSON.parse(raw)
      if (!payload.content) {
        expect(payload.coverage.missing).toContain('A-2')
        expect(payload.excerpts.some((item: { content: string }) => item.content.includes('首条'))).toBe(true)
        return JSON.stringify(report)
      }
      if (payload.id === 'A-2') return readChatContent({ choices: [{ finish_reason: 'length', message: { content: null, reasoning_content: 'private-fixture-text' } }], usage: { completion_tokens: 1500 } }, 200, 1500)
      return JSON.stringify({ findings: payload.locations.length ? [{ text: '首条', evidenceIds: ['E-A-1', 'fabricated'] }] : [] })
    })
    const events: AiEvent[] = []
    await analyze(model, input('首条\n' + '数据段\n'.repeat(170)), new AbortController().signal, (event) => events.push(event))
    const result = events.at(-1)
    expect(result).toMatchObject({ type: 'report', coverage: { segmented: true, missing: ['A-2'], checked: ['E-A-1'] } })
    const failure = events.find((event) => event.type === 'log' && event.level === 'warning')
    expect(failure).toMatchObject({ type: 'log', message: expect.stringMatching(/第 2 \/ \d+ 段读取失败.*HTTP 200.*finish_reason=length.*实际输出 1500 Token.*有推理字段/) })
    expect(JSON.stringify(events)).not.toContain('private-fixture-text')
  })

  it('reads text parts and limits empty-response diagnostics to known metadata', () => {
    expect(readChatContent({ choices: [{ message: { content: [{ type: 'text', text: 'OK' }] } }] }, 200, 1500)).toBe('OK')
    expect(() => readChatContent({ choices: [{ finish_reason: 'private-fixture-reason', message: { content: '' } }] }, 200, 1500))
      .toThrow('模型未返回可用内容（HTTP 200，finish_reason=其他，输出上限 1500 Token，message.content=空字符串）。')
  })

  it('rejects a report with a hallucinated reference and keeps input whole in direct mode', async () => {
    const payload = input('短会话原始记录')
    vi.mocked(chat).mockReset().mockResolvedValue(JSON.stringify({ ...report, summary: { text: '证据不存在。', evidenceIds: ['E-A-99'] } }))
    await expect(analyze(model, payload, new AbortController().signal, () => undefined)).rejects.toThrow('证据引用无效')
    expect(JSON.parse(vi.mocked(chat).mock.calls[0][2])).toEqual(payload)
    expect(chat).toHaveBeenCalledTimes(2)
  })

  it('retries an invalid report once and accepts the corrected report with repeated evidence', async () => {
    vi.mocked(chat).mockReset()
      .mockResolvedValueOnce(JSON.stringify({ summary: { text: '缺少证据字段。' } }))
      .mockResolvedValueOnce(JSON.stringify({ ...report, summary: { text: '核对结果。', evidenceIds: Array(4).fill('E-A-1') } }))
    const events: AiEvent[] = []
    await analyze(model, input('短会话原始记录'), new AbortController().signal, (event) => events.push(event))
    expect(vi.mocked(chat).mock.calls[1][1]).toContain('上一份输出未通过应用校验')
    expect(events).toContainEqual({ type: 'log', level: 'warning', message: expect.stringContaining('报告校验未通过，正在重试') })
    expect(events.at(-1)).toMatchObject({ type: 'report', report })
  })

  it('normalizes a compatible endpoint and rejects internal custom addresses', () => {
    expect(model.url).toBe('http://127.0.0.1:4182/v1/chat/completions')
    expect(() => parseModel({ ...model, url: 'https://192.168.1.1/v1' })).toThrow('内部地址')
  })

  it('requires explicit opt-in for a custom public HTTP endpoint', () => {
    const draft = { ...model, url: 'http://example.org:8080/v1' }
    expect(() => parseModel(draft)).toThrow('允许此地址使用明文 HTTP')
    expect(parseModel({ ...draft, allowInsecureHttp: true })).toMatchObject({
      url: 'http://example.org:8080/v1/chat/completions', allowInsecureHttp: true,
    })
    expect(() => parseModel({ ...draft, url: 'http://192.168.1.1/v1', allowInsecureHttp: true })).toThrow('内部地址')
    expect(parseModel({ ...draft, url: 'http://127.0.0.1:4182/v1' }).allowInsecureHttp).toBe(false)
  })

  it('preserves the saved key only when editing the same provider and normalized endpoint', () => {
    const previous = { ...model, apiKey: 'fixture-key' }
    const draft = { ...model, url: 'http://127.0.0.1:4182/v1/', model: 'other-model', contextTokens: 16384, apiKey: '' }
    expect(parseModel(draft, previous).apiKey).toBe('fixture-key')
    expect(parseModel({ ...draft, apiKey: 'replacement-key' }, previous).apiKey).toBe('replacement-key')
    expect(parseModel({ ...draft, url: 'http://127.0.0.1:4183/v1' }, previous).apiKey).not.toBe('fixture-key')
    expect(parseModel({ ...draft, kind: 'deepseek' }, previous).apiKey).not.toBe('fixture-key')
  })
})
