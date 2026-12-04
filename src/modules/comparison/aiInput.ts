import { parseSession } from '@/domain/trace/parser/sessionParser'
import { groupTraceSteps, isExecutionStepGroup } from '@/domain/trace/stepGroups'
import type { TraceStep, TraceStepGroup } from '@/domain/trace/types'
import type { AiInput, AiMetric, AiSession } from '@/platform/aiProtocol'
import { compareMetric, type ComparisonMode, type ComparisonSession } from './sessionComparison'

export interface AiStepEvidence { group: TraceStepGroup; steps: TraceStep[]; part?: TraceStep; label: string }
export const aiMetricLabels: Record<string, string> = {
  wall: '总耗时', waiting: '用户等待', execution: 'STEP 执行', fresh: 'Token · 扣除缓存读',
  reported: 'Token · 上报总量', calls: '工具调用', repeats: '重复动作', events: '诊断事件', steps: 'STEP 数',
}

function offsetsForJson(content: string) {
  const offsets = new Map<string, number | undefined>()
  for (const match of content.matchAll(/"id"\s*:\s*("(?:\\.|[^"\\])*")/g)) {
    try {
      const id: unknown = JSON.parse(match[1])
      if (typeof id === 'string') offsets.set(id, offsets.has(id) ? undefined : match.index)
    } catch { continue }
  }
  return offsets
}

export function buildAiInput(selected: ComparisonSession[], baselineId: string, labels: ReadonlyMap<string, string>) {
  const aliases = new Map(selected.map(({ session }, index) => [session.id, labels.get(session.id)?.replace(/^会话 /, '') ?? `${index + 1}`]))
  const names = new Map(selected.map(({ session }) => [aliases.get(session.id)!, session.title]))
  const evidence = new Map<string, AiStepEvidence>()
  const sessions: AiSession[] = selected.map(({ session }) => {
    const id = aliases.get(session.id)!
    const trace = parseSession(session.content, session.fileName)
    const offsets = trace.format === 'harmonybot-markdown' ? undefined : offsetsForJson(session.content)
    const markdown = trace.format === 'harmonybot-markdown' ? [...session.content.matchAll(/^####\s+\d+\.\s+[^\n]+$/gm)] : []
    const locations = groupTraceSteps(trace.steps).flatMap((group) => {
      const step = isExecutionStepGroup(group) ? group.index : undefined
      return group.steps.flatMap((part) => {
        if (part.type === 'step-start' || part.type === 'step-finish') return []
        const ref = `E-${id}-${part.index}`
        const offset = markdown[part.index - 1]?.index ?? (part.sourceId ? offsets?.get(part.sourceId) : undefined)
        const pointer = markdown.length ? `Markdown 第 ${part.index} 个步骤标题` : part.sourceId ? `id=${part.sourceId}` : `Viewer PART ${part.index}（${part.type}）`
        evidence.set(ref, { label: `${id} · ${step === undefined ? 'PART ' + part.index : 'STEP ' + step}`, group, steps: group.steps, part })
        return [{ id: ref, step, part: part.toolName ?? part.type, pointer, offset }]
      })
    })
    return { id, format: trace.format, content: session.content, locations }
  })
  const baseline = aliases.get(baselineId)!
  const metrics: AiMetric[] = []
  for (const kind of Object.keys(aiMetricLabels)) {
    const unit = kind === 'wall' || kind === 'waiting' || kind === 'execution' ? 'ms'
      : kind === 'fresh' || kind === 'reported' ? 'token' : 'count'
    const rows = compareMetric(selected, kind === 'waiting' ? 'wall' : kind as ComparisonMode, baselineId).rows
    const base = rows.find((row) => row.isBaseline)
    const baseValue = kind === 'waiting' ? base?.entry.values.execution && base.measure?.parts[1] : base?.value
    for (const row of rows) {
      const session = aliases.get(row.entry.session.id)!
      const value = kind === 'waiting' ? row.entry.values.execution && row.measure?.parts[1] : row.value
      const counts = row.entry.tokenCoverage
      const baseCounts = base?.entry.tokenCoverage
      const observed = kind === 'fresh' ? counts?.comparable : counts?.reported
      const baseObserved = kind === 'fresh' ? baseCounts?.comparable : baseCounts?.reported
      const coverage = unit === 'token' && counts && counts.steps > 0 && observed !== undefined ? { observed, total: counts.steps } : undefined
      const coverageComparable = !coverage || (coverage.total === coverage.observed && baseCounts?.steps === baseObserved)
      const delta = kind === 'waiting' && !row.isBaseline && row.measure?.source === base?.measure?.source && value !== undefined && baseValue !== undefined
        ? value - baseValue : kind === 'waiting' ? undefined : row.delta
      metrics.push({ id: `M-${kind}-${session}`, session, kind, unit, source: row.measure?.source ?? '未提供',
        value: value ?? null, baselineValue: baseValue ?? null, delta: coverageComparable ? delta ?? null : null, coverage })
    }
  }
  const input: AiInput = { schemaVersion: 2, baseline, sessions, metrics }
  return { input, names, evidence }
}
