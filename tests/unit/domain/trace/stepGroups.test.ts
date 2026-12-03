import { describe, expect, it } from 'vitest'
import type { TraceStep } from '@/domain/trace/types'
import { countTraceSteps, groupTraceSteps, summarizeTraceStepGroups } from '@/domain/trace/stepGroups'

function step(index: number, type: TraceStep['type'], extra: Partial<TraceStep> = {}): TraceStep {
  return { id: `s-${index}`, index, type, label: type, content: '', searchText: '', ...extra }
}

describe('groupTraceSteps', () => {
  it('groups markers and sums step durations, tools and tokens', () => {
    const groups = groupTraceSteps([
      step(1, 'user'),
      step(2, 'step-start', { startMs: 100 }),
      step(3, 'tool', { startMs: 120, endMs: 180, durationMs: 60 }),
      step(4, 'step-finish', { endMs: 250, durationMs: 20, tokens: { total: 42, source: 'reported' } }),
    ])

    expect(groups).toHaveLength(2)
    expect(groups[1].steps).toHaveLength(3)
    expect(groups[1].durationMs).toBe(150)
    expect(groups[1].toolCount).toBe(1)
    expect(groups[1].tokens.total).toBe(42)
    expect(countTraceSteps(groups.flatMap((group) => group.steps))).toBe(1)
    expect(summarizeTraceStepGroups([groups[1]])).toMatchObject({
      stepCount: 1,
      partCount: 3,
      durationMs: 150,
      toolCount: 1,
      failedCount: 0,
      tokens: { total: 42, source: 'reported' },
    })
  })

  it('falls back to raw entries when a format has no execution markers', () => {
    const steps = [step(1, 'thought'), step(2, 'tool')]
    expect(countTraceSteps(steps)).toBe(2)
    expect(groupTraceSteps(steps).every((group) => group.id.startsWith('step-group-'))).toBe(true)
  })
})
