import { readFileSync } from 'node:fs'
import { aiInputBudget, inputBytes, isAiReport, isObject, type AiCoverage, type AiEvent, type AiInput, type AiLocation, type AiMetric, type AiReport, type AiSession } from '../../src/platform/aiProtocol.js'
import { AiError, chat, ChatOutputLimitError, type ModelConfig } from './model.js'

const prompts = [...readFileSync(new URL('../../docs/requirements/ai-session-comparison/PROMPT.md', import.meta.url), 'utf8').matchAll(/^```text\n([\s\S]*?)^```/gm)].map(([, text]) => text.trim())
const [reportPrompt, segmentPrompt] = prompts
const maxSegments = 64
const segmentOutputTokens = 1500
const segmentRetryTokenLimit = 4096

function isLocation(value: unknown): value is AiLocation {
  return isObject(value) && typeof value.id === 'string' && typeof value.pointer === 'string' && value.pointer.length <= 400
    && (value.step === undefined || Number.isSafeInteger(value.step)) && (value.part === undefined || typeof value.part === 'string')
    && (value.offset === undefined || typeof value.offset === 'number' && Number.isSafeInteger(value.offset) && value.offset >= 0)
}

function isSession(value: unknown): value is AiSession {
  return isObject(value) && typeof value.id === 'string' && typeof value.format === 'string' && typeof value.content === 'string'
    && Array.isArray(value.locations) && value.locations.every(isLocation)
}

function isMetric(value: unknown): value is AiMetric {
  return isObject(value) && typeof value.id === 'string' && typeof value.session === 'string' && typeof value.kind === 'string'
    && typeof value.source === 'string' && (value.unit === 'ms' || value.unit === 'token' || value.unit === 'count')
    && [value.value, value.baselineValue, value.delta].every((item) => item === null || typeof item === 'number' && Number.isFinite(item))
    && (value.coverage === undefined || isObject(value.coverage) && Number.isSafeInteger(value.coverage.observed) && Number.isSafeInteger(value.coverage.total))
}

export function parseInput(value: unknown): AiInput {
  if (!isObject(value) || value.schemaVersion !== 2 || typeof value.baseline !== 'string'
    || value.taskGoal !== undefined && (typeof value.taskGoal !== 'string' || value.taskGoal.length > 500)
    || !Array.isArray(value.sessions) || value.sessions.length < 2 || !value.sessions.every(isSession)
    || !value.sessions.some(({ id }) => id === value.baseline) || !Array.isArray(value.metrics) || !value.metrics.every(isMetric)) {
    throw new AiError('分析范围或会话数据无效。')
  }
  return { schemaVersion: 2, baseline: value.baseline, taskGoal: value.taskGoal, sessions: value.sessions, metrics: value.metrics }
}

function parseJson(text: string): unknown {
  const trimmed = text.replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')
  try { return JSON.parse(trimmed) }
  catch { throw new AiError('模型返回了无效 JSON，可更换模型后重试。', 502) }
}

class ReportValidationError extends AiError {
  constructor(message: string, readonly correction: string) { super(message, 502) }
}

function checkedReport(text: string, refs: Set<string>): AiReport {
  const value = parseJson(text)
  if (!isAiReport(value) || !value.summary.text.trim() || value.summary.text.length > 240 || value.recommendations.length > 5
    || value.limitations.length > 4 || value.limitations.some((item) => item.length > 200)
    || value.recommendations.some(({ title, finding, impact, action, evidenceIds }) =>
      [title, finding, impact, action].some((field) => !field.trim() || field.length > 280)
      || !evidenceIds.length)) {
    throw new ReportValidationError('模型报告缺少必需字段或超出长度限制。', '检查 summary.text、summary.evidenceIds、recommendations 和 limitations。每条建议必须包含 priority、title、finding、impact、action 和 evidenceIds。')
  }
  if (value.summary.evidenceIds.some((id) => !refs.has(id))
    || value.recommendations.some(({ evidenceIds }) => evidenceIds.some((id) => !refs.has(id)))) {
    throw new ReportValidationError('模型报告的证据引用无效。', '只引用输入中明确提供的 evidence ID。逐字复制 ID，禁止用 Session 别名、STEP 编号或工具名代替。无法找到证据的建议应省略。')
  }
  return {
    ...value,
    summary: { ...value.summary, evidenceIds: [...new Set(value.summary.evidenceIds)].slice(0, 3) },
    recommendations: value.recommendations.map((item) => ({ ...item, evidenceIds: [...new Set(item.evidenceIds)].slice(0, 3) })),
  }
}

async function getReport(config: ModelConfig, input: unknown, refs: Set<string>, signal: AbortSignal, send: (event: AiEvent) => void) {
  const payload = JSON.stringify(input)
  const first = await chat(config, reportPrompt, payload, signal, 4096)
  try { return checkedReport(first, refs) }
  catch (error) {
    if (!(error instanceof AiError)) throw error
    signal.throwIfAborted()
    send({ type: 'log', level: 'warning', message: `报告校验未通过，正在重试。${error.message}` })
    const correction = error instanceof ReportValidationError ? error.correction : '只返回一个完整、能被 JSON.parse 解析的 JSON 对象。'
    const prompt = `${reportPrompt}\n\n上一份输出未通过应用校验。请重新阅读原始输入后重新生成。${correction}`
    return checkedReport(await chat(config, prompt, payload, signal, 4096), refs)
  }
}

export interface Segment { id: string; session: string; start: number; end: number; content: string; locations: AiLocation[] }

export function segmentSessions(sessions: AiSession[], budget: number): Segment[] {
  const segments: Segment[] = []
  for (const session of sessions) {
    const boundaries = session.locations.flatMap(({ offset }) => offset === undefined ? [] : [offset]).sort((a, b) => a - b)
    let start = 0
    let ordinal = 0
    while (start < session.content.length) {
      const id = `${session.id}-${++ordinal}`
      const create = (end: number): Segment => ({ id, session: session.id, start, end, content: session.content.slice(start, end),
        locations: session.locations.filter(({ offset }) => offset === undefined ? start === 0 && end === session.content.length : offset >= start && offset < end),
      })
      let end = Math.min(session.content.length, start + budget)
      while (end > start && inputBytes(create(end)) > budget) end = start + Math.floor((end - start) * 0.75)
      if (end < session.content.length) {
        const preferred = boundaries.filter((boundary) => boundary > start && boundary <= end).at(-1)
        const line = session.content.lastIndexOf('\n', end - 1) + 1
        if (preferred !== undefined && preferred - start > (end - start) * 0.65) end = preferred
        else if (line - start > (end - start) * 0.75) end = line
        const last = session.content.charCodeAt(end - 1)
        if (last >= 0xd800 && last <= 0xdbff) end--
      }
      if (end <= start || segments.length >= maxSegments) throw new AiError('会话需要过多分段。请减少选择或增大模型的上下文窗口。', 413)
      segments.push(create(end))
      start = end
    }
  }
  return segments
}

interface Finding { text: string; evidenceIds: string[] }

function segmentFindings(text: string, allowed: Set<string>): Finding[] {
  const value = parseJson(text)
  if (!isObject(value) || !Array.isArray(value.findings)) throw new AiError('分段返回格式无效。', 502)
  return value.findings.slice(0, 5).flatMap((item: unknown) => {
    if (!isObject(item) || typeof item.text !== 'string' || !item.text.trim()) return []
    const evidenceIds = Array.isArray(item.evidenceIds) ? item.evidenceIds.filter((id: unknown): id is string => typeof id === 'string' && allowed.has(id)).slice(0, 3) : []
    return [{ text: item.text.slice(0, 230), evidenceIds }]
  })
}

type SegmentResult = { id: string; session: string; findings: Finding[] }

export async function analyze(config: ModelConfig, input: AiInput, signal: AbortSignal, send: (event: AiEvent) => void) {
  const budget = aiInputBudget(config.contextTokens)
  const allRefs = new Set(input.metrics.map(({ id }) => id))
  for (const session of input.sessions) for (const location of session.locations) allRefs.add(location.id)
  if (inputBytes(input) <= budget) {
    send({ type: 'progress', phase: 'compare', completed: 0, total: input.sessions.length })
    send({ type: 'log', level: 'info', message: '正在直接读取会话并生成报告。' })
    const report = await getReport(config, input, allRefs, signal, send)
    send({ type: 'report', report, coverage: { segmented: false, total: input.sessions.length, completed: input.sessions.length, missing: [], checked: input.sessions.map(({ id }) => id) } })
    return
  }

  const segments = segmentSessions(input.sessions, budget - 650)
  send({ type: 'log', level: 'info', message: `超过直读预算，分为 ${segments.length} 段。` })
  const coverage: AiCoverage = { segmented: true, total: segments.length, completed: 0, missing: [], checked: [] }
  const results: SegmentResult[] = []
  const allowed = new Set(input.metrics.map(({ id }) => id))
  let lastFailure: unknown
  for (const [index, segment] of segments.entries()) {
    send({ type: 'progress', phase: 'read', completed: index, total: segments.length })
    signal.throwIfAborted()
    const segmentLabel = `第 ${index + 1} / ${segments.length} 段`
    send({ type: 'log', level: 'info', message: `正在读取${segmentLabel}。` })
    try {
      const ids = new Set(segment.locations.map(({ id }) => id))
      const payload = JSON.stringify({ taskGoal: input.taskGoal, ...segment })
      const response = await chat(config, segmentPrompt, payload, signal, segmentOutputTokens).catch((error: unknown) => {
        if (!(error instanceof ChatOutputLimitError)) throw error
        signal.throwIfAborted()
        // Use UTF-8 bytes as a conservative input estimate and reserve room for message framing.
        const availableTokens = config.contextTokens - Buffer.byteLength(segmentPrompt) - Buffer.byteLength(payload) - 128
        const retryTokens = Math.min(segmentRetryTokenLimit, availableTokens)
        if (retryTokens <= segmentOutputTokens) throw error
        send({ type: 'log', level: 'warning', message: `${segmentLabel}已触及输出上限，将以 ${retryTokens} Token 重试一次。${error.message}` })
        return chat(config, segmentPrompt, payload, signal, retryTokens)
      })
      const findings = segmentFindings(response, ids)
      results.push({ id: segment.id, session: segment.session, findings })
      for (const id of ids) allowed.add(id)
      coverage.completed++
      send({ type: 'log', level: 'info', message: `${segmentLabel}读取完成，提取 ${findings.length} 条发现。` })
    } catch (error) {
      signal.throwIfAborted()
      lastFailure = error
      coverage.missing.push(segment.id)
      send({ type: 'log', level: 'warning', message: `${segmentLabel}读取失败。${error instanceof AiError ? error.message : '未能读取该段。'}` })
      if (!coverage.completed && coverage.missing.length === 2) throw error
    }
  }
  if (!coverage.completed) throw lastFailure ?? new AiError('没有可用于汇总的分段。', 502)
  send({ type: 'progress', phase: 'compare', completed: coverage.completed, total: coverage.total })
  send({ type: 'log', level: 'info', message: `正在汇总 ${coverage.completed} / ${coverage.total} 段的结果。` })

  const final = { baseline: input.baseline, taskGoal: input.taskGoal, coverage, metrics: input.metrics,
    results, excerpts: [] as { session: string; locations: AiLocation[]; content: string }[] }
  if (inputBytes(final) > budget * 0.8) {
    // Keep at least one finding per successful segment when the final context is tight.
    for (const result of final.results) result.findings = result.findings.slice(0, 1).map(({ text, evidenceIds }) => ({ text: text.slice(0, 120), evidenceIds }))
  }
  if (inputBytes(final) > budget) throw new AiError('模型上下文不足以汇总全部分段，请增大上下文窗口或缩小选择。', 413)
  const picked = [...new Set(results.flatMap(({ findings }) => findings.flatMap(({ evidenceIds }) => evidenceIds)))]
  // Interleave sessions so the baseline and its counterparts can both contribute original evidence.
  const perSession = input.sessions.map(({ id }) => picked.filter((ref) => ref.startsWith(`E-${id}-`)))
  for (let position = 0; perSession.some((group) => group[position]); position++) {
    for (const group of perSession) {
      const ref = group[position]
      if (!ref) continue
      const segment = segments.find(({ locations }) => locations.some(({ id }) => id === ref))
      const location = segment?.locations.find(({ id }) => id === ref)
      if (!segment || !location || location.offset === undefined) continue
      const offset = location.offset - segment.start
      const content = segment.content.slice(Math.max(0, offset - 240), offset + 1200)
      final.excerpts.push({ session: segment.session, locations: [location], content })
      coverage.checked.push(ref)
      if (inputBytes(final) > budget) { final.excerpts.pop(); coverage.checked.pop() }
    }
  }
  const refs = new Set([...input.metrics.map(({ id }) => id), ...picked, ...coverage.checked].filter((id) => allowed.has(id)))
  const report = await getReport(config, final, refs, signal, send)
  send({ type: 'report', report, coverage })
}
