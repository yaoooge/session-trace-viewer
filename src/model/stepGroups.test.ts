import { describe, expect, it } from 'vitest'
import type { TraceStep } from '@/types'
import { groupTraceSteps } from './stepGroups'

function step(index: number, type: TraceStep['type'], extra: Partial<TraceStep> = {}): TraceStep {
  return { id: `s-${index}`, index, type, label: type, content: '', searchText: '', ...extra }
}

describe('groupTraceSteps', () => {
  it('groups markers and calculates elapsed time, tools and tokens', () => {
    const groups = groupTraceSteps([
      step(1, 'user'),
      step(2, 'step-start', { startMs: 100 }),
      step(3, 'tool', { startMs: 120, endMs: 180 }),
      step(4, 'step-finish', { endMs: 250, tokens: { total: 42, source: 'reported' } }),
    ])

    expect(groups).toHaveLength(2)
    expect(groups[1].steps).toHaveLength(3)
    expect(groups[1].durationMs).toBe(150)
    expect(groups[1].toolCount).toBe(1)
    expect(groups[1].tokens.total).toBe(42)
  })
})
