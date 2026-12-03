import { isExecutionStepGroup } from './stepGroups'
import type { TokenUsage, TraceStep, TraceStepGroup } from '@/types'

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
