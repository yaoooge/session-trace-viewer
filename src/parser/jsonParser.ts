import type { SessionTrace, TokenUsage, TraceStep } from '@/types'
import {
  asNumber,
  asRecord,
  asString,
  buildSearchText,
  compactText,
  normalizeStepType,
  safeJsonParse,
  sumStepDurations,
  sumTokens,
} from './utils'

function unwrap(value: unknown): unknown {
  if (typeof value !== 'string') return value
  return safeJsonParse(value)
}

function tokenUsage(info: Record<string, unknown> | undefined): TokenUsage | undefined {
  const tokens = asRecord(info?.tokens)
  if (!tokens) return undefined
  const cache = asRecord(tokens.cache)
  return {
    total: asNumber(tokens.total),
    input: asNumber(tokens.input),
    output: asNumber(tokens.output),
    reasoning: asNumber(tokens.reasoning),
    cacheRead: asNumber(tokens.cacheRead) ?? asNumber(cache?.read),
    cacheWrite: asNumber(tokens.cacheWrite) ?? asNumber(cache?.write),
    source: 'reported',
  }
}

function timeRange(record: Record<string, unknown> | undefined) {
  const time = asRecord(record?.time)
  const startMs = asNumber(time?.start) ?? asNumber(time?.created) ?? asNumber(record?.time_created)
  const endMs = asNumber(time?.end) ?? asNumber(time?.completed) ?? asNumber(record?.time_updated)
  return {
    startMs,
    endMs,
    durationMs: startMs !== undefined && endMs !== undefined ? Math.max(0, endMs - startMs) : undefined,
  }
}

function partsFromMessage(message: Record<string, unknown>): unknown[] {
  if (Array.isArray(message.parts)) return message.parts
  if (Array.isArray(message.part)) return message.part
  return []
}

function messageInfo(message: Record<string, unknown>): Record<string, unknown> {
  return asRecord(unwrap(message.info)) ?? asRecord(unwrap(message.data)) ?? message
}

function collectMessages(root: unknown): Record<string, unknown>[] {
  if (Array.isArray(root)) return root.map(unwrap).map(asRecord).filter(Boolean) as Record<string, unknown>[]
  const record = asRecord(root)
  if (!record) return []
  for (const candidate of [record.messages, asRecord(record.data)?.messages, asRecord(record.session)?.messages]) {
    if (Array.isArray(candidate)) {
      return candidate.map(unwrap).map(asRecord).filter(Boolean) as Record<string, unknown>[]
    }
  }
  return [record]
}

function collectParts(root: unknown, messages: Record<string, unknown>[]): Array<{ part: Record<string, unknown>; message?: Record<string, unknown> }> {
  const result: Array<{ part: Record<string, unknown>; message?: Record<string, unknown> }> = []
  for (const message of messages) {
    for (const rawPart of partsFromMessage(message)) {
      const part = asRecord(unwrap(rawPart))
      if (part) result.push({ part, message })
    }
  }
  const rootRecord = asRecord(root)
  const standalone = rootRecord?.parts ?? rootRecord?.part
  if (Array.isArray(standalone) && rootRecord && !messages.includes(rootRecord)) {
    for (const rawPart of standalone) {
      const part = asRecord(unwrap(rawPart))
      if (part) result.push({ part })
    }
  }
  return result
}

export function parseOpenCodeJson(root: unknown, fileName: string): SessionTrace {
  const messages = collectMessages(root)
  const partEntries = collectParts(root, messages)
  const messageTokens = messages.map((message) => tokenUsage(messageInfo(message)))
  const steps: TraceStep[] = []

  for (const message of messages) {
    const info = messageInfo(message)
    const role = asString(info.role)
    const parts = partsFromMessage(message)
    if (!parts.length && role) {
      const content = compactText(info.content ?? info.text)
      const timing = timeRange(info)
      steps.push({
        id: `json-${steps.length + 1}`,
        index: steps.length + 1,
        type: normalizeStepType(role),
        label: role,
        content,
        ...timing,
        tokens: tokenUsage(info) ?? { source: 'missing' },
        searchText: buildSearchText([role, content]),
      })
    }
  }

  for (const { part, message } of partEntries) {
    const typeRaw = asString(part.type) ?? 'unknown'
    const type = normalizeStepType(typeRaw)
    const state = asRecord(part.state)
    const content = compactText(part.text ?? part.content ?? state?.output)
    const rawInput = state?.input ?? part.input
    const rawOutput = state?.output ?? part.output
    const toolName = asString(part.tool) ?? asString(state?.tool)
    const status = asString(state?.status) ?? asString(part.status)
    const title = asString(state?.title) ?? asString(part.title) ?? toolName
    const timing = timeRange(state ?? part)
    const info = message ? messageInfo(message) : undefined
    const tokens = type === 'step-finish'
      ? tokenUsage(part) ?? tokenUsage(info) ?? { source: 'missing' as const }
      : tokenUsage(part) ?? { source: 'missing' as const }
    steps.push({
      id: `json-${steps.length + 1}`,
      index: steps.length + 1,
      type,
      label: typeRaw,
      title,
      status,
      kind: toolName,
      toolName,
      callId: asString(part.callID) ?? asString(part.callId),
      content,
      rawInput,
      rawOutput,
      ...timing,
      tokens,
      searchText: buildSearchText([typeRaw, title, toolName, status, content, rawInput, rawOutput]),
    })
  }

  steps.sort((a, b) => (a.startMs ?? Number.MAX_SAFE_INTEGER) - (b.startMs ?? Number.MAX_SAFE_INTEGER) || a.index - b.index)
  steps.forEach((step, index) => { step.index = index + 1 })

  const rootRecord = asRecord(root)
  const sessionInfo = asRecord(rootRecord?.info) ?? asRecord(rootRecord?.session) ?? rootRecord
  const messageTimings = messages.map((message) => {
    const info = messageInfo(message)
    return { role: asString(info.role), ...timeRange(info) }
  })
  const userStarts = messageTimings
    .filter((timing) => timing.role === 'user' && timing.startMs !== undefined)
    .map((timing) => timing.startMs as number)
  const firstUserStartMs = userStarts.length ? Math.min(...userStarts) : undefined
  const assistantEnds = messageTimings
    .filter((timing) => timing.role === 'assistant' && timing.endMs !== undefined)
    .map((timing) => timing.endMs as number)
  const finalAssistantEndMs = assistantEnds.length ? Math.max(...assistantEnds) : undefined
  const wallClockDurationMs = firstUserStartMs !== undefined && finalAssistantEndMs !== undefined
    ? Math.max(0, finalAssistantEndMs - firstUserStartMs)
    : undefined
  const sessionStartMs = timeRange(sessionInfo).startMs ?? firstUserStartMs
  const durationMs = wallClockDurationMs ?? sumStepDurations(steps)
  const title = asString(sessionInfo?.title) ?? asString(sessionInfo?.name) ?? fileName
  const warnings: string[] = []
  if (!steps.length) warnings.push('JSON 可读取，但没有识别出 OpenCode message/part 结构。')
  if (!messageTokens.some((usage) => usage?.source === 'reported')) {
    warnings.push('JSON 中没有识别到 token usage。')
  }

  return {
    fileName,
    title,
    format: partEntries.length ? 'opencode-json' : 'generic-json',
    metadata: {
      startedAtMs: sessionStartMs,
      model: asString(sessionInfo?.modelID) ?? asString(asRecord(sessionInfo?.model)?.modelID),
      provider: asString(sessionInfo?.providerID) ?? asString(asRecord(sessionInfo?.model)?.providerID),
      agent: asString(sessionInfo?.agent),
      durationMs,
      durationSource: durationMs === undefined ? 'missing' : wallClockDurationMs === undefined ? 'step-sum' : 'wall-clock',
      durationStartMs: wallClockDurationMs === undefined ? undefined : firstUserStartMs,
      durationEndMs: wallClockDurationMs === undefined ? undefined : finalAssistantEndMs,
    },
    steps,
    tokens: sumTokens(messageTokens),
    warnings,
  }
}
