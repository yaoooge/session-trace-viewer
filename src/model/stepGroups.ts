import type { TraceStep, TraceStepGroup } from '@/types'
import { sumStepDurations, sumTokens } from '@/parser/utils'
import { isFailedStep } from '@/model/traceSteps'

export interface StepGroupSummary {
  stepCount: number
  partCount: number
  durationMs?: number
  toolCount: number
  failedCount: number
  tokens: TraceStepGroup['tokens']
}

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

  return {
    id: context ? `context-${index}` : `step-group-${index}`,
    index,
    title: context ? '会话上下文' : firstSummary(steps),
    steps,
    startMs,
    endMs,
    durationMs: startMs !== undefined && endMs !== undefined
      ? Math.max(0, endMs - startMs)
      : sumStepDurations(steps),
    toolCount: steps.filter((step) => step.type === 'tool').length,
    tokens: sumTokens(steps.map((step) => step.tokens)),
  }
}

export function groupTraceSteps(steps: TraceStep[]): TraceStepGroup[] {
  const hasExecutionMarkers = steps.some((step) => step.type === 'step-start' || step.type === 'step-finish')
  if (!hasExecutionMarkers) return steps.map((step, index) => buildGroup([step], index + 1))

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
    if (step.type === 'step-finish' && !insideStep) {
      flush()
      executionIndex += 1
      groups.push(buildGroup([step], executionIndex))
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

export function isExecutionStepGroup(group: TraceStepGroup): boolean {
  return group.id.startsWith('step-group-')
}

export function countTraceSteps(steps: TraceStep[]): number {
  return groupTraceSteps(steps).filter(isExecutionStepGroup).length
}

export function summarizeTraceStepGroups(groups: TraceStepGroup[]): StepGroupSummary {
  const durations = groups.map((group) => group.durationMs).filter((value): value is number => value !== undefined)
  const parts = groups.flatMap((group) => group.steps)
  return {
    stepCount: groups.length,
    partCount: parts.length,
    durationMs: durations.length ? durations.reduce((total, duration) => total + duration, 0) : undefined,
    toolCount: groups.reduce((total, group) => total + group.toolCount, 0),
    failedCount: parts.filter(isFailedStep).length,
    tokens: sumTokens(groups.map((group) => group.tokens)),
  }
}
