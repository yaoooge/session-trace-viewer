import { parseSession } from '@/parser/sessionParser'
import { countTraceSteps } from '@/model/stepGroups'
import { isFailedStep, toolKey } from '@/model/traceSteps'
import type { SessionTrace, StoredSession } from '@/types'

export const comparisonLimit = 6

export const comparisonMetrics = {
  duration: '耗时',
  tokens: '总 Token',
  steps: 'STEP',
  calls: '工具调用',
  failures: '工具异常',
} as const

export type ComparisonMetric = keyof typeof comparisonMetrics
export type ToolMetric = 'calls' | 'failures'

interface MetricValue {
  value: number
  source: string
}

interface ToolCounts {
  calls: number
  failures: number
}

export interface ComparisonSession {
  session: StoredSession
  values: Partial<Record<ComparisonMetric, MetricValue>>
  tools?: Map<string | null, ToolCounts>
  startedAtMs?: number
  model?: string
  error?: string
}

const durationSources = {
  'wall-clock': '墙钟耗时 · 首次 Prompt 至最终 assistant 完成',
  'step-sum': '步骤耗时求和',
  derived: '时间戳推导耗时',
  reported: '上报耗时',
} as const

function durationValue(metadata: SessionTrace['metadata']): MetricValue | undefined {
  const { durationMs, durationSource, reportedAssistantDurationMs } = metadata
  if (durationMs !== undefined && durationSource !== 'missing') {
    return { value: durationMs, source: durationSources[durationSource] }
  }
  if (reportedAssistantDurationMs !== undefined) {
    return { value: reportedAssistantDurationMs, source: 'Assistant 响应累计' }
  }
}

function collectTools(steps: SessionTrace['steps']): Map<string | null, ToolCounts> {
  const tools = new Map<string | null, ToolCounts>()
  for (const step of steps) {
    if (step.type !== 'tool') continue
    const key = toolKey(step)
    const counts = tools.get(key) ?? { calls: 0, failures: 0 }
    counts.calls += 1
    if (isFailedStep(step)) counts.failures += 1
    tools.set(key, counts)
  }
  return tools
}

export function summarizeSession(session: StoredSession): ComparisonSession {
  try {
    const { metadata, steps, tokens, format, warnings } = parseSession(session.content, session.fileName)
    const tools = steps.length ? collectTools(steps) : undefined
    const values: ComparisonSession['values'] = { duration: durationValue(metadata) }
    if (tokens.source === 'reported' && tokens.total !== undefined) {
      values.tokens = { value: tokens.total, source: '原始记录上报的总 Token' }
    }
    if (tools) {
      const counts = [...tools.values()]
      const stepSource = steps.some((step) => step.type === 'step-start' || step.type === 'step-finish')
        ? '执行步骤组'
        : format === 'harmonybot-markdown' ? 'HarmonyBot 原始步骤数' : 'JSON 原始步骤数'
      values.steps = { value: countTraceSteps(steps), source: stepSource }
      values.calls = { value: counts.reduce((total, entry) => total + entry.calls, 0), source: '已记录的工具调用' }
      values.failures = { value: counts.reduce((total, entry) => total + entry.failures, 0), source: '已记录的失败、错误或拒绝' }
    }
    const { model, provider, startedAtMs } = metadata
    return { session, values, tools, startedAtMs, model: model && [provider, model].filter(Boolean).join('/'), error: steps.length ? undefined : warnings[0] }
  } catch (cause) {
    return { session, values: {}, error: cause instanceof Error ? cause.message : String(cause) }
  }
}

export function compareMetric(sessions: ComparisonSession[], metric: ComparisonMetric, baselineId?: string) {
  const baseline = sessions.find(({ session }) => session.id === baselineId)?.values[metric]
  const groups = new Map<string | undefined, Array<{
    entry: ComparisonSession
    value?: number
    delta?: number
    relative?: number
    isBaseline: boolean
  }>>()
  for (const entry of sessions) {
    const measure = entry.values[metric]
    const source = measure?.source
    const rows = groups.get(source) ?? []
    const isBaseline = entry.session.id === baselineId
    const delta = !isBaseline && measure && baseline && baseline.source === source ? measure.value - baseline.value : undefined
    const relative = delta !== undefined && baseline && baseline.value !== 0 ? delta / baseline.value : undefined
    rows.push({ entry, value: measure?.value, delta, relative, isBaseline })
    groups.set(source, rows)
  }
  return [...groups.entries()].map(([source, rows]) => ({
    source,
    rows,
    max: Math.max(0, ...rows.map(({ value }) => value ?? 0)),
  }))
}

export function buildComparisonChart(sessions: ComparisonSession[], baselineId?: string) {
  return (Object.keys(comparisonMetrics) as ComparisonMetric[]).map((metric) => {
    const groups = compareMetric(sessions, metric, baselineId)
    const available = groups.filter((group) => group.source !== undefined)
    const plotted = available.find(({ rows }) => rows.some(({ isBaseline }) => isBaseline))
      ?? available.reduce<(typeof available)[number] | undefined>((largest, group) =>
        !largest || group.rows.length > largest.rows.length ? group : largest, undefined)
    const byId = new Map(groups.flatMap(({ source, rows }) => rows.map((row) => [row.entry.session.id, { ...row, source }] as const)))
    const rows = sessions.map(({ session }) => {
      const row = byId.get(session.id)!
      const percent = plotted && row.source === plotted.source && row.value !== undefined
        ? plotted.max > 0 ? (row.value / plotted.max) * 100 : 0
        : null
      return { ...row, percent }
    })
    return { metric, label: comparisonMetrics[metric], rows }
  })
}

export function compareTools(sessions: ComparisonSession[], metric: ToolMetric, baselineId?: string) {
  const names = new Set(sessions.flatMap(({ tools }) => [...(tools?.keys() ?? [])]))
  const baseline = sessions.find(({ session }) => session.id === baselineId)
  return [...names].map((name) => {
    const baselineCounts = baseline?.tools && (baseline.tools.get(name) ?? { calls: 0, failures: 0 })
    const cells = sessions.map(({ session, tools }) => {
      const counts = tools && (tools.get(name) ?? { calls: 0, failures: 0 })
      const delta = session.id !== baselineId && counts && baselineCounts
        ? { calls: counts.calls - baselineCounts.calls, failures: counts.failures - baselineCounts.failures }
        : undefined
      return { session, counts, delta }
    })
    const change = Math.max(0, ...cells.map(({ delta }) => Math.abs(delta?.[metric] ?? 0)))
    const largest = Math.max(0, ...cells.map(({ counts }) => counts?.[metric] ?? 0))
    return { name, cells, change, largest }
  }).sort((a, b) => b.change - a.change || b.largest - a.largest || (a.name ?? '').localeCompare(b.name ?? ''))
}
