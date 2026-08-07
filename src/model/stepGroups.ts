import type { TraceStep, TraceStepGroup } from '@/types'
import { sumTokens } from '@/parser/utils'

function firstSummary(steps: TraceStep[]): string {
  const candidate = steps.find((step) =>
    step.type !== 'step-start' && step.type !== 'step-finish' && (step.title || step.content),
  )
  return candidate?.title || candidate?.content.split('\n')[0] || '执行步骤'
}

function buildGroup(steps: TraceStep[], index: number, context = false): TraceStepGroup {
  const starts = steps.map((step) => step.startMs).filter((value): value is number => value !== undefined)
  const ends = steps.map((step) => step.endMs ?? step.startMs).filter((value): value is number => value !== undefined)
  const startMs = starts.length ? Math.min(...starts) : undefined
  const endMs = ends.length ? Math.max(...ends) : undefined
  const elapsed = startMs !== undefined && endMs !== undefined ? Math.max(0, endMs - startMs) : undefined
  const knownDurations = steps.map((step) => step.durationMs).filter((value): value is number => value !== undefined)

  return {
    id: context ? `context-${index}` : `step-group-${index}`,
    index,
    title: context ? '会话上下文' : firstSummary(steps),
    steps,
    startMs,
    endMs,
    durationMs: elapsed ?? (knownDurations.length ? knownDurations.reduce((sum, value) => sum + value, 0) : undefined),
    toolCount: steps.filter((step) => step.type === 'tool').length,
    tokens: sumTokens(steps.map((step) => step.tokens)),
  }
}

export function groupTraceSteps(steps: TraceStep[]): TraceStepGroup[] {
  const groups: TraceStepGroup[] = []
  let current: TraceStep[] = []
  let insideStep = false
  let executionIndex = 0
  let contextIndex = 0

  const flush = () => {
    if (!current.length) return
    if (insideStep) {
      executionIndex += 1
      groups.push(buildGroup(current, executionIndex))
    } else {
      contextIndex += 1
      groups.push(buildGroup(current, contextIndex, true))
    }
    current = []
  }

  for (const step of steps) {
    if (step.type === 'step-start') {
      flush()
      insideStep = true
      current.push(step)
      continue
    }
    current.push(step)
    if (step.type === 'step-finish' && insideStep) {
      executionIndex += 1
      groups.push(buildGroup(current, executionIndex))
      current = []
      insideStep = false
    }
  }
  flush()
  return groups
}
