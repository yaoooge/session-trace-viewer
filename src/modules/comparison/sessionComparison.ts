import { parseSession } from '@/domain/trace/parser/sessionParser'
import { buildDurationTimeline } from '@/domain/trace/durationTimeline'
import { analyzeSession, toolPurpose } from '@/domain/trace/sessionAnalysis'
import { buildStepTokenPoints, splitReportedTokenUsage } from '@/domain/trace/stepTokenUsage'
import { groupTraceSteps, isExecutionStepGroup } from '@/domain/trace/stepGroups'
import { isFailedStep, toolKey } from '@/domain/trace/traceSteps'
import type { SessionTrace } from '@/domain/trace/types'

export type ToolMetric = 'calls' | 'failures'

const tokenParts = [['新输入', 'blue'], ['缓存写', 'slate'], ['输出', 'mint'], ['推理', 'step']] as const
const executionPart = ['STEP 执行', 'step'] as const
export const comparisonModes = {
  execution: { label: 'STEP 执行', totalLabel: 'STEP 执行', unit: '时间', parts: [executionPart] },
  wall: { label: '总耗时拆分', totalLabel: '总耗时', unit: '时间', parts: [executionPart, ['用户等待', 'wait'], ['其他间隔', 'slate'], ['未拆分耗时', 'neutral']] },
  fresh: { label: '扣除缓存读', totalLabel: 'Token · 扣除缓存读', unit: 'Token', parts: [...tokenParts, ['未拆分用量', 'neutral']] },
  reported: { label: '上报总量', totalLabel: 'Token · 上报总量', unit: 'Token', parts: [...tokenParts, ['缓存读', 'wait'], ['未拆分用量', 'neutral']] },
  steps: { label: 'STEP 构成', totalLabel: 'STEP', unit: '个', parts: [['含工具', 'blue'], ['无工具', 'step']] },
  parts: { label: 'PART 类型', totalLabel: 'PART', unit: '个', parts: [['工具', 'blue'], ['推理', 'step'], ['文本与消息', 'mint'], ['其他记录', 'slate']] },
  calls: { label: '按类型', totalLabel: '工具调用', unit: '次', parts: [['命令执行', 'blue'], ['查找读取', 'mint'], ['文件修改', 'step'], ['任务协调', 'wait'], ['其他', 'slate']] },
  repeats: { label: '重复动作', totalLabel: '读文件与命令', unit: '次', parts: [['首次出现', 'slate'], ['重复读文件', 'mint'], ['重复命令', 'step']] },
  events: { label: '事件类型', totalLabel: '诊断事件', unit: '条事件', parts: [['失败', 'red'], ['阶段失败', 'wait'], ['超时', 'step'], ['中止', 'blue'], ['部分成功', 'mint'], ['待确认', 'slate']] },
  recovery: { label: '恢复状态', totalLabel: '关联链', unit: '条关联链', parts: [['已恢复', 'mint'], ['未观测到恢复', 'red'], ['待确认', 'slate']] },
} as const

export type ComparisonMode = keyof typeof comparisonModes

interface MetricValue {
  parts: number[]
  source: string
}

interface ToolCounts {
  calls: number
  failures: number
}

export interface ComparisonSource {
  readonly id: string
  readonly title: string
  readonly fileName: string
  readonly content: string
}

export interface ComparisonSession {
  session: ComparisonSource
  values: Partial<Record<ComparisonMode, MetricValue>>
  tools?: Map<string | null, ToolCounts>
  tokenCoverage?: { reported: number; comparable: number; steps: number }
  repeatDetails?: { retry: number; seen: number }
  toolCount?: number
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

function wallDuration(metadata: SessionTrace['metadata']): MetricValue | undefined {
  const { durationMs, durationSource, reportedAssistantDurationMs } = metadata
  if (durationMs !== undefined && durationSource !== 'missing') {
    return { parts: [0, 0, 0, durationMs], source: durationSources[durationSource] }
  }
  if (reportedAssistantDurationMs !== undefined) {
    return { parts: [0, 0, 0, reportedAssistantDurationMs], source: 'Assistant 响应累计' }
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

export function summarizeSession(session: ComparisonSource): ComparisonSession {
  try {
    const trace = parseSession(session.content, session.fileName)
    const { metadata, steps, tokens, format, warnings } = trace
    const groups = groupTraceSteps(steps)
    const execution = groups.filter(isExecutionStepGroup)
    const { breakdown } = buildDurationTimeline(groups, [], metadata)
    const values: ComparisonSession['values'] = { wall: wallDuration(metadata) }
    if (breakdown) {
      const { executionMs, waitingMs, replyWaitingMs, otherMs } = breakdown
      values.execution = { parts: [executionMs], source: '已记录的 STEP 执行' }
      values.wall = { parts: [executionMs, waitingMs + replyWaitingMs, otherMs, 0], source: durationSources['wall-clock'] }
    }

    const reported = [0, 0, 0, 0, 0, 0]
    const fresh = [0, 0, 0, 0, 0]
    const tokenCoverage = { reported: 0, comparable: 0, steps: execution.length }
    for (const { usage } of buildStepTokenPoints(groups)) {
      const split = splitReportedTokenUsage(usage)
      if (!split) continue
      tokenCoverage.reported++
      const { parts, total, withoutCacheRead } = split
      if (parts) {
        const amounts = [parts.input, parts.cacheWrite, parts.output, parts.reasoning]
        amounts.forEach((amount, index) => { reported[index] += amount })
        reported[4] += parts.cacheRead
      } else {
        reported[5] += total
      }
      if (withoutCacheRead === undefined) continue
      tokenCoverage.comparable++
      if (parts) {
        fresh[0] += parts.input
        fresh[1] += parts.cacheWrite
        fresh[2] += parts.output
        fresh[3] += parts.reasoning
      } else {
        fresh[4] += withoutCacheRead
      }
    }
    const sessionTotal = tokens.source === 'reported' && tokens.total !== undefined && tokens.total >= 0 ? tokens.total : undefined
    if (tokenCoverage.reported && (sessionTotal === undefined || sessionTotal === totalParts(reported))) {
      values.reported = { parts: reported, source: '逐 STEP 上报总量' }
    } else if (sessionTotal !== undefined) {
      values.reported = { parts: [0, 0, 0, 0, 0, sessionTotal], source: '会话上报总量' }
    }
    // Keep the observed STEP population consistent between Token modes wherever possible.
    if (tokenCoverage.comparable && tokenCoverage.comparable === tokenCoverage.reported) {
      values.fresh = { parts: fresh, source: '逐 STEP 上报总量扣除缓存读' }
    }

    const tools = steps.length ? collectTools(steps) : undefined
    let repeatDetails: ComparisonSession['repeatDetails']
    let toolCount: number | undefined
    if (tools) {
      const stepSource = steps.some((step) => step.type === 'step-start' || step.type === 'step-finish')
        ? '执行步骤组'
        : format === 'harmonybot-markdown' ? 'HarmonyBot 原始步骤数' : 'JSON 原始步骤数'
      const withTool = execution.filter((group) => group.toolCount > 0).length
      values.steps = { parts: [withTool, execution.length - withTool], source: stepSource }
      const parts = { tool: 0, reasoning: 0, message: 0, other: 0 }
      for (const group of execution) {
        for (const { type } of group.steps) {
          if (type === 'tool') parts.tool++
          else if (type === 'reasoning' || type === 'thought') parts.reasoning++
          else if (type === 'text' || type === 'message' || type === 'user' || type === 'assistant') parts.message++
          else parts.other++
        }
      }
      values.parts = { parts: Object.values(parts), source: stepSource }

      const purposes = { command: 0, read: 0, edit: 0, coordination: 0, other: 0 }
      for (const part of steps) if (part.type === 'tool') purposes[toolPurpose(part)]++
      values.calls = { parts: Object.values(purposes), source: '已记录的工具调用' }

      const { counts: { read, command }, repeatReasons, chains, coverage } = analyzeSession(trace, groups)
      toolCount = coverage
      const recognized = read.recognized + command.recognized
      const seen = read.seen + command.seen
      if (recognized || !seen) {
        values.repeats = { parts: [recognized - read.repeated - command.repeated, read.repeated, command.repeated], source: '可识别的读文件与命令' }
      }
      repeatDetails = { retry: repeatReasons.retry, seen }

      const events = { failure: 0, phase: 0, timeout: 0, abort: 0, partial: 0, unknown: 0 }
      const recovery = { recovered: 0, pending: 0, unknown: 0 }
      for (const chain of chains) {
        recovery[chain.state]++
        for (const { kind } of chain.attempts) if (kind) events[kind]++
      }
      values.events = { parts: Object.values(events), source: '已记录的诊断事件' }
      values.recovery = { parts: Object.values(recovery), source: '已识别的诊断关联链' }
    }
    const { model, provider, startedAtMs } = metadata
    return { session, values, tools, tokenCoverage, repeatDetails, toolCount, startedAtMs, model: model && [provider, model].filter(Boolean).join('/'), error: steps.length ? undefined : warnings[0] }
  } catch (cause) {
    return { session, values: {}, error: cause instanceof Error ? cause.message : String(cause) }
  }
}

function totalParts(parts: number[]) {
  return parts.reduce((sum, value) => sum + value, 0)
}

export function compareMetric(sessions: ComparisonSession[], mode: ComparisonMode, baselineId?: string) {
  const baseline = sessions.find(({ session }) => session.id === baselineId)?.values[mode]
  const sources = new Map<string, number>()
  for (const { values } of sessions) {
    const source = values[mode]?.source
    if (source) sources.set(source, (sources.get(source) ?? 0) + 1)
  }
  const plotSource = baseline?.source ?? [...sources].sort((a, b) => b[1] - a[1])[0]?.[0]
  const rows = sessions.map((entry) => {
    const measure = entry.values[mode]
    const isBaseline = entry.session.id === baselineId
    const value = measure && totalParts(measure.parts)
    const delta = !isBaseline && measure && baseline && measure.source === baseline.source
      ? totalParts(measure.parts) - totalParts(baseline.parts)
      : undefined
    const plotted = !!measure && measure.source === plotSource
    return { entry, measure, value, delta, isBaseline, plotted }
  })
  const max = rows.reduce((largest, row) => row.plotted ? Math.max(largest, row.value ?? 0) : largest, 0)
  return { rows, max }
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
    const change = cells.reduce((max, { delta }) => Math.max(max, Math.abs(delta?.[metric] ?? 0)), 0)
    const largest = cells.reduce((max, { counts }) => Math.max(max, counts?.[metric] ?? 0), 0)
    return { name, cells, change, largest }
  }).sort((a, b) => b.change - a.change || b.largest - a.largest || (a.name ?? '').localeCompare(b.name ?? ''))
}
