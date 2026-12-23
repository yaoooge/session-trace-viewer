import { isExecutionStepGroup } from './stepGroups'
import type { TokenUsage, TraceStep, TraceStepGroup } from './types'

export interface StepTokenPoint {
  index: number
  group: TraceStepGroup
  step: TraceStep
  usage?: TokenUsage
  input?: number
  context?: number
  total?: number
  withoutCacheRead?: number
  contextDelta?: number
  nextContext?: number
  deltaUnavailable?: 'last' | 'boundary' | 'model' | 'usage' | 'overlap'
}

export interface StepTokenMarker {
  index: number
  type: 'compaction' | 'timeout'
}

export function splitReportedTokenUsage(usage?: TokenUsage) {
  if (usage?.source !== 'reported') return
  const { total, input, output, cacheRead, cacheWrite, reasoning = 0 } = usage
  if (total === undefined || total < 0) return
  const unsplit = {
    total,
    withoutCacheRead: cacheRead === 0 ? total : undefined,
    parts: undefined,
  }
  if (input === undefined || output === undefined || cacheRead === undefined
    || [input, output, cacheRead, cacheWrite ?? 0, reasoning].some((value) => value < 0)) return unsplit

  const write = cacheWrite ?? 0
  const cache = cacheRead + write
  // Without a reasoning field, input + output alone does not establish that
  // a positive cache counter is included in the reported total.
  if (cache > 0 && usage.reasoning === undefined && total === input + output) return unsplit
  // Check both conventions for input cache and output reasoning against each request total.
  const matches: Array<{ input: number; cacheWrite: number; output: number; reasoning: number; cacheRead: number }> = []
  for (const uncachedInput of new Set([input, input - cache])) {
    for (const plainOutput of new Set([output, output - reasoning])) {
      if (uncachedInput >= 0 && plainOutput >= 0 && uncachedInput + cache + plainOutput + reasoning === total) {
        matches.push({ input: uncachedInput, cacheWrite: write, output: plainOutput, reasoning, cacheRead })
      }
    }
  }
  const parts = matches.length === 1 ? matches[0] : undefined
  // Even when the components are ambiguous, all reconciled conventions include cache reads.
  const withoutCacheRead = matches.length || cacheRead === 0 ? total - cacheRead : undefined
  return { total, withoutCacheRead, parts }
}

export function contextCompactions(groups: TraceStepGroup[]): StepTokenMarker[] {
  let compacted = false
  const markers: StepTokenMarker[] = []
  for (const group of groups) {
    compacted ||= group.steps.some((step) => step.label === 'compaction')
    if (compacted && isExecutionStepGroup(group)) {
      markers.push({ index: group.index, type: 'compaction' })
      compacted = false
    }
  }
  return markers
}

function linkRequests(previous: StepTokenPoint, next: StepTokenPoint, boundary: boolean, verified: boolean) {
  const a = previous.step.request
  const b = next.step.request
  if (boundary || a?.turn !== b?.turn || a?.sessionId !== b?.sessionId) {
    previous.deltaUnavailable = 'boundary'
  } else if (!a?.model || a.model !== b?.model || a.provider !== b.provider) {
    previous.deltaUnavailable = 'model'
  } else if ((a !== b && a.completedMs !== undefined && b.createdMs !== undefined && a.completedMs > b.createdMs)
    || (previous.group.endMs !== undefined && next.group.startMs !== undefined && previous.group.endMs > next.group.startMs)) {
    previous.deltaUnavailable = 'overlap'
  } else if (!verified || previous.total === undefined || next.context === undefined) {
    previous.deltaUnavailable = 'usage'
  } else {
    previous.nextContext = next.context
    previous.contextDelta = next.context - previous.total
  }
}

export function buildStepTokenPoints(groups: TraceStepGroup[]): StepTokenPoint[] {
  const points: StepTokenPoint[] = []
  let boundary = false
  let previousVerified = false
  for (const group of groups) {
    const reset = group.steps.some(part => part.label === 'compaction' || part.type === 'user')
    if (!isExecutionStepGroup(group)) {
      boundary ||= reset
      continue
    }
    const finish = group.steps.find((step) => step.type === 'step-finish')
    const step = finish ?? group.steps.find((part) => part.tokens?.source === 'reported') ?? group.steps[0]
    const usage = step.tokens?.source === 'reported' ? step.tokens : undefined
    const { input, total, cacheRead, cacheWrite } = usage ?? {}
    const split = splitReportedTokenUsage(usage)
    const parts = split?.parts
    const point: StepTokenPoint = {
      index: group.index, group, step, usage, input, total,
      context: parts ? parts.input + parts.cacheRead + parts.cacheWrite
        : !cacheRead && !cacheWrite ? input : undefined,
      withoutCacheRead: split?.withoutCacheRead,
    }
    const previous = points.at(-1)
    if (previous) linkRequests(previous, point, boundary || reset, previousVerified && !!parts)
    points.push(point)
    previousVerified = !!parts
    boundary = reset
  }
  const last = points.at(-1)
  if (last) last.deltaUnavailable = 'last'
  return points
}

export function sumContextDelta(points: StepTokenPoint[]) {
  let net: number | undefined
  for (const { contextDelta } of points) {
    if (contextDelta !== undefined) net = (net ?? 0) + contextDelta
  }
  return net
}

export function largestTokenSteps(points: StepTokenPoint[], metric: 'input' | 'context' | 'total' | 'withoutCacheRead' | 'contextDelta', limit: number) {
  return points.filter((point) => point[metric] !== undefined && (metric !== 'contextDelta' || point[metric] > 0))
    .sort((a, b) => b[metric]! - a[metric]! || a.index - b.index)
    .slice(0, limit)
}
