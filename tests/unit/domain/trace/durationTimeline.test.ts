import { describe, expect, it } from 'vitest'
import { buildDurationTimeline, timelineTickInterval } from '@/domain/trace/durationTimeline'
import { groupTraceSteps } from '@/domain/trace/stepGroups'
import { buildTaskPhases } from '@/domain/trace/taskPhases'
import { parseSession } from '@/domain/trace/parser/sessionParser'
import type { TraceStep } from '@/domain/trace/types'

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
    expect(timeline.replyWaits).toEqual([])
    expect(timeline.breakdown).toEqual({ waitingMs: 80, replyWaitingMs: 0, executionMs: 20, otherMs: 30 })
  })

  it('ends a marked interval at the first real reply and excludes an explicit wait', () => {
    const groups = groupTraceSteps([
      part(1, 'step-start', { startMs: 100 }),
      part(2, 'step-finish', { startMs: 150 }),
      part(3, 'tool', { toolName: 'question', status: 'completed', startMs: 170, endMs: 210 }),
      part(4, 'step-start', { startMs: 250 }),
      part(5, 'step-finish', { startMs: 310 }),
    ])
    const timeline = buildDurationTimeline(groups, [], {
      durationSource: 'step-sum', userReplyTimesMs: [95, 190, 220, 225, 330],
    })

    expect(timeline.breakdown).toBeUndefined()
    expect(timeline.replyWaits).toEqual([{ startMs: 210, endMs: 220 }])
  })

  it('uses human messages and skips synthetic user records from OpenCode exports', () => {
    const user = (created: number, userPart: object) => ({
      info: { role: 'user', time: { created } },
      parts: [userPart],
    })
    const assistant = (created: number, completed: number) => ({
      info: { role: 'assistant', time: { created, completed } },
      parts: [{ type: 'step-start', time: { start: created } }, { type: 'step-finish', time: { start: completed } }],
    })
    const trace = parseSession(JSON.stringify({ messages: [
      user(10, { type: 'text', text: 'Initial request' }),
      assistant(20, 70),
      user(75, { type: 'compaction' }),
      user(80, { type: 'text', text: 'Auto generated', synthetic: true }),
      user(90, { type: 'text', text: 'Ignored', ignored: true }),
      user(100, { type: 'text', text: 'Human reply' }),
      assistant(120, 200),
      assistant(250, 300),
    ] }), 'session.json')
    const timeline = buildDurationTimeline(groupTraceSteps(trace.steps), [], trace.metadata)

    expect(timeline.replyWaits).toEqual([{ startMs: 70, endMs: 100 }])
    expect(timeline.breakdown).toEqual({ waitingMs: 0, replyWaitingMs: 30, executionMs: 180, otherMs: 80 })
  })
})
