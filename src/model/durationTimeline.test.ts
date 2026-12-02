import { describe, expect, it } from 'vitest'
import { buildDurationTimeline, timelineTickInterval } from '@/model/durationTimeline'
import { groupTraceSteps } from '@/model/stepGroups'
import { buildTaskPhases } from '@/model/taskPhases'
import type { TraceStep } from '@/types'

function part(index: number, type: TraceStep['type'], details: Partial<TraceStep> = {}): TraceStep {
  return { id: `part-${index}`, index, type, label: type, content: '', searchText: '', ...details }
}

describe('duration timeline', () => {
  it('plots grouped STEP spans and uses the recorded task transition within a STEP', () => {
    const parts = [
      part(1, 'user', { startMs: 100 }),
      part(2, 'step-start', { startMs: 110 }),
      part(3, 'tool', {
        startMs: 120,
        endMs: 140,
        toolName: 'todowrite',
        rawInput: { todos: [{ content: 'Build', status: 'in_progress' }] },
      }),
      part(4, 'tool', { startMs: 140, endMs: 150, toolName: 'bash', status: 'error' }),
      part(5, 'step-finish', { startMs: 160, tokens: { source: 'reported', total: 500 } }),
    ]
    const timeline = buildDurationTimeline(groupTraceSteps(parts), buildTaskPhases(parts), {
      durationSource: 'wall-clock', durationStartMs: 100, durationEndMs: 180,
    })

    expect(timeline.bounds).toEqual({ startMs: 100, endMs: 180 })
    expect(timeline.rows).toHaveLength(1)
    expect(timeline.rows[0]).toMatchObject({
      span: { startMs: 110, endMs: 160 },
      phaseId: 'task-phase-1',
      durationMs: 50,
      tools: new Map([['todowrite', 1], ['bash', 1]]),
      failed: true,
      group: { tokens: { total: 500 } },
    })
    expect(timeline.tasks.map(({ startMs }) => startMs)).toEqual([100, 120])
    expect(timeline.tasks.map(({ span }) => span)).toEqual([undefined, { startMs: 120, endMs: 150 }])
  })

  it('preserves available duration without inventing its position and uses whole-minute ticks for long sessions', () => {
    const groups = groupTraceSteps([
      part(1, 'tool', { startMs: 123 }),
      part(2, 'tool', { durationMs: 0 }),
    ])
    const timeline = buildDurationTimeline(groups, [], { durationSource: 'step-sum' })

    expect(timeline.bounds).toBeUndefined()
    expect(timeline.breakdown).toBeUndefined()
    expect(timeline.rows.map(({ span, durationMs }) => [span, durationMs])).toEqual([
      [undefined, undefined],
      [undefined, 0],
    ])
    expect(timeline.rows.every(({ phaseId }) => phaseId === undefined)).toBe(true)
    expect(timelineTickInterval(3_200_000, 990)).toBe(300_000)
  })

  it('counts overlapping confirmation and STEP spans once and keeps other gaps separate', () => {
    const groups = groupTraceSteps([
      part(1, 'step-start', { startMs: 100 }),
      part(2, 'tool', { toolName: 'question', status: 'completed', startMs: 120, endMs: 170 }),
      part(3, 'step-finish', { startMs: 180 }),
      part(4, 'step-start', { startMs: 160 }),
      part(5, 'tool', { toolName: 'question', status: 'completed', startMs: 165, endMs: 200 }),
      part(6, 'tool', { toolName: 'question', status: 'running', startMs: 200 }),
      part(7, 'tool', { toolName: 'bash', status: 'completed', startMs: 200, endMs: 210 }),
      part(8, 'step-finish', { startMs: 210 }),
    ])
    const timeline = buildDurationTimeline(groups, [], {
      durationSource: 'wall-clock', durationStartMs: 110, durationEndMs: 240,
    })

    expect(timeline.waits).toEqual([{ startMs: 120, endMs: 200 }])
    expect(timeline.breakdown).toEqual({ waitingMs: 80, executionMs: 20, otherMs: 30 })
  })
})
