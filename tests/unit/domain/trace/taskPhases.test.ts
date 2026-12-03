import { describe, expect, it } from 'vitest'
import type { TraceStep } from '@/domain/trace/types'
import { buildTaskPhases } from '@/domain/trace/taskPhases'

function step(index: number, extra: Partial<TraceStep> = {}): TraceStep {
  return { id: `s-${index}`, index, type: 'text', label: 'text', content: '', searchText: '', ...extra }
}

function todoStep(index: number, statuses: string[]): TraceStep {
  return step(index, {
    type: 'tool',
    toolName: 'todowrite',
    rawInput: {
      todos: statuses.map((status, taskIndex) => ({ content: `Task ${taskIndex + 1}`, status })),
    },
  })
}

describe('buildTaskPhases', () => {
  it('creates exact and combined task ranges from todo snapshots', () => {
    const steps = Array.from({ length: 12 }, (_, index) => step(index + 1))
    steps[2] = todoStep(3, ['in_progress', 'pending', 'pending', 'pending', 'pending', 'pending'])
    steps[3] = step(4, { durationMs: 80, tokens: { total: 10, source: 'reported' } })
    steps[4] = step(5, { type: 'tool', toolName: 'read', durationMs: 20, tokens: { total: 5, source: 'reported' } })
    steps[5] = todoStep(6, ['completed', 'in_progress', 'pending', 'pending', 'pending', 'pending'])
    steps[8] = todoStep(9, ['completed', 'completed', 'completed', 'in_progress', 'pending', 'pending'])
    steps[11] = todoStep(12, ['completed', 'completed', 'completed', 'completed', 'completed', 'completed'])

    const phases = buildTaskPhases(steps)

    expect(phases.map((phase) => [phase.label, phase.fromStep, phase.toStep, phase.confidence])).toEqual([
      ['PREP', 1, 2, 'untracked'],
      ['TASK 01', 3, 5, 'exact'],
      ['TASK 02–03', 6, 8, 'combined'],
      ['TASK 04–06', 9, 11, 'combined'],
      ['DONE', 12, 12, 'untracked'],
    ])
    expect(phases[1].partCount).toBe(3)
    expect(phases[1].durationMs).toBe(100)
    expect(phases[1].tokens.total).toBe(15)
    expect(phases[1].toolCount).toBe(2)
  })

  it('keeps sessions without todo snapshots on the regular timeline', () => {
    expect(buildTaskPhases([step(1), step(2)])).toEqual([])
  })
})
