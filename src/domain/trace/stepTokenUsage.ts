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

export function buildStepTokenPoints(groups: TraceStepGroup[]): StepTokenPoint[] {
  return groups.filter(isExecutionStepGroup).map((group) => {
    const finish = group.steps.find((step) => step.type === 'step-finish')
    const step = finish ?? group.steps.find((part) => part.tokens?.source === 'reported') ?? group.steps[0]
    const usage = step.tokens?.source === 'reported' ? step.tokens : undefined
    const { input, total, output, reasoning, cacheRead, cacheWrite } = usage ?? {}
    const cache = (cacheRead ?? 0) + (cacheWrite ?? 0)
    const base = input !== undefined && output !== undefined ? input + output : undefined
    // Both output conventions exist. Positive cache must be distinguishable from reasoning.
    const separateCache = base !== undefined && total !== undefined && cache > 0
      && total !== base && total !== base + (reasoning ?? 0)
      && (total === base + cache || total === base + cache + (reasoning ?? 0))
    return {
      index: group.index,
      group,
      step,
      usage,
      input,
      context: input === undefined ? undefined : separateCache ? input + cache : cache === 0 ? input : undefined,
      total,
      withoutCacheRead: (separateCache || cacheRead === 0) && total !== undefined ? total - (cacheRead ?? 0) : undefined,
    }
  })
}

export function largestTokenSteps(points: StepTokenPoint[], metric: 'input' | 'context' | 'total' | 'withoutCacheRead', limit: number) {
  return points.filter((point) => point[metric] !== undefined)
    .sort((a, b) => b[metric]! - a[metric]! || a.index - b.index)
    .slice(0, limit)
}
