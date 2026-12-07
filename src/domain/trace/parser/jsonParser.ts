import type { FileDiffSummary, SessionTrace, TokenUsage, TraceChanges, TraceStep } from '../types'
import { sumStepDurations, sumTokens } from '../aggregate'
import { asNumber, asRecord, asString, safeJsonParse } from '../values'
import { buildSearchText, compactText, normalizeStepType } from './utils'

function unwrap(value: unknown): unknown {
  if (typeof value !== 'string') return value
  return safeJsonParse(value)
}

function tokenUsage(info: Record<string, unknown> | undefined): TokenUsage | undefined {
  const tokens = asRecord(info?.tokens)
  if (!tokens) return undefined
  const cache = asRecord(tokens.cache)
  const values = {
    total: asNumber(tokens.total),
    input: asNumber(tokens.input),
    output: asNumber(tokens.output),
    reasoning: asNumber(tokens.reasoning),
    cacheRead: asNumber(tokens.cacheRead) ?? asNumber(cache?.read),
    cacheWrite: asNumber(tokens.cacheWrite) ?? asNumber(cache?.write),
  }
  return Object.values(values).some((value) => value !== undefined) ? { ...values, source: 'reported' } : undefined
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

function isUserInput(message: Record<string, unknown>, info: Record<string, unknown>) {
  if (info.role !== 'user' || info.synthetic === true || info.ignored === true) return false
  const parts = partsFromMessage(message)
  if (!parts.length) return !!asString(info.content ?? info.text)?.trim()
  return parts.some((rawPart) => {
    const part = asRecord(unwrap(rawPart))
    if (!part || part.synthetic === true || part.ignored === true) return false
    return part.type === 'file' || (part.type === 'text' && !!asString(part.text ?? part.content)?.trim())
  })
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

function fileDiffs(value: unknown): FileDiffSummary[] | undefined {
  if (!Array.isArray(value)) return undefined
  const files: FileDiffSummary[] = []
  const paths = new Set<string>()
  for (const item of value) {
    const record = asRecord(item)
    const path = asString(record?.file) ?? asString(record?.path)
    const additions = asNumber(record?.additions)
    const deletions = asNumber(record?.deletions)
    if (!path || paths.has(path) || additions === undefined || deletions === undefined
      || ![additions, deletions].every((count) => Number.isInteger(count) && count >= 0)) return undefined
    paths.add(path)
    files.push({ path, additions, deletions, status: asString(record?.status) })
  }
  return files
}

function summarizeDiffs(files: FileDiffSummary[]) {
  return {
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
    fileCount: files.length,
  }
}

function readChanges(info: Record<string, unknown> | undefined, messages: Record<string, unknown>[]): TraceChanges | undefined {
  const summary = asRecord(info?.summary)
  const files = fileDiffs(summary?.diffs ?? (Array.isArray(summary?.files) ? summary.files : unwrap(info?.summary_diffs)))
  const additions = asNumber(summary?.additions) ?? asNumber(info?.summary_additions)
  const deletions = asNumber(summary?.deletions) ?? asNumber(info?.summary_deletions)
  const fileCount = asNumber(summary?.files) ?? asNumber(info?.summary_files)
  const userMessages = messages.map(messageInfo).filter((message) => message.role === 'user')
  const snapshot = userMessages.length === 1 ? fileDiffs(asRecord(userMessages[0].summary)?.diffs) : undefined
  if (additions !== undefined && deletions !== undefined && fileCount !== undefined) {
    const matching = [files, snapshot].find((candidate) => {
      if (!candidate) return false
      const totals = summarizeDiffs(candidate)
      return totals.additions === additions && totals.deletions === deletions && totals.fileCount === fileCount
    })
    return { additions, deletions, fileCount, files: matching, source: 'session' }
  }
  if (files) return { ...summarizeDiffs(files), files, source: 'session' }
  if (snapshot) return { ...summarizeDiffs(snapshot), files: snapshot, source: 'message' }
}

export function parseOpenCodeJson(root: unknown, fileName: string): SessionTrace {
  const messages = collectMessages(root)
  const messageStarts = new Map(messages.map((message) => [message, timeRange(messageInfo(message)).startMs]))
  if ([...messageStarts.values()].every((start) => start !== undefined)) {
    messages.sort((a, b) => messageStarts.get(a)! - messageStarts.get(b)!)
  }
  const partEntries = collectParts(root, messages)
  const rootRecord = asRecord(root)
  const sessionInfo = asRecord(rootRecord?.info) ?? asRecord(rootRecord?.session) ?? rootRecord
  const messageTokens = messages.map((message) => {
    const info = messageInfo(message)
    return info.error ? undefined : tokenUsage(info)
  })
  const steps: TraceStep[] = []
  const messageOrder = new Map(messages.map((message, index) => [message, index]))
  const order = new Map<string, number>()
  const finishedByMessage = new Map<Record<string, unknown>, number>()
  for (const { part, message } of partEntries) {
    if (message && part.type === 'step-finish') finishedByMessage.set(message, (finishedByMessage.get(message) ?? 0) + 1)
  }

  for (const message of messages) {
    const info = messageInfo(message)
    const role = asString(info.role)
    const parts = partsFromMessage(message)
    if (role && (!parts.length || info.error)) {
      const error = asRecord(info.error)
      const content = compactText(info.error ?? info.content ?? info.text)
      const timing = timeRange(info)
      const id = 'json-' + (steps.length + 1)
      order.set(id, messageOrder.get(message)! + (parts.length ? 0.5 : 0))
      steps.push({
        id,
        index: steps.length + 1,
        type: normalizeStepType(role),
        label: asString(error?.name) ?? role,
        content,
        rawError: info.error,
        sourceId: asString(info.id),
        messageId: asString(info.id),
        ...timing,
        startMs: info.error ? timing.endMs ?? timing.startMs : timing.startMs,
        durationMs: info.error ? undefined : timing.durationMs,
        tokens: (info.error ? undefined : tokenUsage(info)) ?? { source: 'missing' },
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
    const title = asString(state?.title) || asString(part.title) || asString(asRecord(rawInput)?.description) || toolName
    const timings = timeRange(state ?? part)
    const timing = { ...timings, startMs: timings.startMs ?? timeRange(part).startMs }
    const info = message ? messageInfo(message) : undefined
    const metadata = asRecord(state?.metadata) ?? asRecord(part.metadata)
    const tokens = type === 'step-finish'
      ? tokenUsage(part) ?? (message && finishedByMessage.get(message) === 1 && !info?.error ? tokenUsage(info) : undefined) ?? { source: 'missing' as const }
      : tokenUsage(part) ?? { source: 'missing' as const }
    const id = 'json-' + (steps.length + 1)
    order.set(id, message ? messageOrder.get(message)! : messages.length)
    steps.push({
      id,
      index: steps.length + 1,
      type,
      label: typeRaw,
      title,
      status,
      kind: toolName,
      toolName,
      callId: asString(part.callID) ?? asString(part.callId),
      sourceId: asString(part.id),
      messageId: asString(info?.id) ?? asString(part.messageID),
      directory: asString(asRecord(info?.path)?.cwd),
      exitCode: asNumber(metadata?.exit) ?? asNumber(metadata?.exitCode) ?? asNumber(state?.exitCode) ?? asNumber(part.exitCode),
      rawError: state?.error ?? part.error,
      content,
      rawInput,
      rawOutput,
      ...timing,
      tokens,
      searchText: buildSearchText([typeRaw, title, toolName, status, content, rawInput, rawOutput]),
    })
  }

  // Exported parts can lack timestamps. Preserve recorded order where request boundaries are present.
  if (steps.some((step) => step.type === 'step-start' || step.type === 'step-finish' || (step.type === 'assistant' && step.rawError))) {
    steps.sort((a, b) => order.get(a.id)! - order.get(b.id)! || a.index - b.index)
  } else {
    steps.sort((a, b) => (a.startMs ?? Number.MAX_SAFE_INTEGER) - (b.startMs ?? Number.MAX_SAFE_INTEGER) || a.index - b.index)
  }
  steps.forEach((step, index) => { step.index = index + 1 })

  const messageTimings = messages.map((message) => {
    const info = messageInfo(message)
    return { role: asString(info.role), isUserInput: isUserInput(message, info), ...timeRange(info) }
  })
  const userReplyTimesMs = messageTimings.flatMap(({ isUserInput, startMs }) =>
    isUserInput && startMs !== undefined ? [startMs] : [],
  )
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
  const directory = asString(sessionInfo?.directory)
  const warnings: string[] = []
  if (!steps.length) warnings.push('JSON 可读取，但没有识别出 OpenCode message/part 结构。')
  if (!messageTokens.some((usage) => usage?.source === 'reported') && !steps.some((step) => step.tokens?.source === 'reported')) {
    warnings.push('JSON 中没有识别到 token usage。')
  }

  return {
    fileName,
    title,
    format: partEntries.length ? 'opencode-json' : 'generic-json',
    metadata: {
      startedAtMs: sessionStartMs,
      directory: directory?.trim() ? directory : undefined,
      model: asString(sessionInfo?.modelID) ?? asString(asRecord(sessionInfo?.model)?.modelID) ?? asString(asRecord(sessionInfo?.model)?.id),
      provider: asString(sessionInfo?.providerID) ?? asString(asRecord(sessionInfo?.model)?.providerID) ?? asString(asRecord(sessionInfo?.model)?.provider),
      agent: asString(sessionInfo?.agent),
      durationMs,
      durationSource: durationMs === undefined ? 'missing' : wallClockDurationMs === undefined ? 'step-sum' : 'wall-clock',
      durationStartMs: wallClockDurationMs === undefined ? undefined : firstUserStartMs,
      durationEndMs: wallClockDurationMs === undefined ? undefined : finalAssistantEndMs,
      userReplyTimesMs,
    },
    steps,
    tokens: sumTokens(messageTokens.some(Boolean) ? messageTokens : steps.filter((step) => step.type === 'step-finish').map((step) => step.tokens)),
    changes: readChanges(sessionInfo, messages),
    warnings,
  }
}
