import { describe, expect, it } from 'vitest'
import { attributeDuration, buildDurationTimeline } from '@/domain/trace/durationTimeline'
import { parseSession } from '@/domain/trace/parser/sessionParser'
import { groupTraceSteps } from '@/domain/trace/stepGroups'
import { buildStepTokenPoints, largestTokenSteps, sumContextDelta } from '@/domain/trace/stepTokenUsage'
import { summarizeToolUsage } from '@/domain/trace/sessionToolUsage'

const user = { info: { role: 'user', time: { created: 0 } }, parts: [{ type: 'text', text: 'test' }] }
function request(created: number, parts: object[], modelID = 'model', end = created + 50) {
  return { info: { role: 'assistant', modelID, time: { created, completed: end } }, parts }
}
function analyze(messages: object[]) {
  const trace = parseSession(JSON.stringify({ messages: [user, ...messages] }), 'example.json')
  const groups = groupTraceSteps(trace.steps)
  const timeline = buildDurationTimeline(groups, [], trace.metadata)
  return { cost: attributeDuration(timeline), points: buildStepTokenPoints(groups), tools: summarizeToolUsage(groups) }
}
function call(tool: string, start: number, end?: number, status = 'completed') {
  return { type: 'tool', tool, state: { status, time: { start, end } } }
}
function step(start: number, input: number, cacheRead = 0, included = false) {
  return [
    { type: 'step-start', time_created: start },
    { type: 'step-finish', time_created: start + 5, tokens: {
      input: included ? input + cacheRead : input, output: 4, reasoning: 1,
      total: input + cacheRead + 5, cache: { read: cacheRead, write: 0 },
    } },
  ]
}

describe('process costs', () => {
  it('partitions wall time with overlapping tools, reasoning, waiting and a reply gap', () => {
    const { cost } = analyze([
      request(5, [
        { type: 'step-start', time_created: 10 },
        { type: 'reasoning', time: { start: 11, end: 42 } },
        call('read', 13, 26), call('read', 18, 28), call('skill', 20, 35, 'error'),
        call('question', 30, 40),
        { type: 'step-finish', time_created: 50 },
      ]),
      { ...user, info: { role: 'user', time: { created: 70 } } },
      request(75, step(80, 42), 'model', 100),
    ])
    expect(cost).toEqual({
      totalMs: 100, waitingMs: 30, failedMs: 10, toolsMs: 7, reasoningMs: 4,
      otherStepMs: 14, outsideMs: 35, beforeStepMs: 10, afterStepMs: 15, remainingGapMs: 10, missing: 0,
    })
  })

  it('splits gaps around the first and last STEP without double counting concurrent messages', () => {
    const { cost } = analyze([
      request(2, [...step(5, 10), ...step(12, 20)], 'model', 25),
      request(20, step(28, 30), 'model', 40),
    ])
    expect(cost).toMatchObject({
      totalMs: 40, outsideMs: 25, beforeStepMs: 11, afterStepMs: 10, remainingGapMs: 4,
    })
  })

  it('clips intervals to the session, counts missing PART timing and only the first STEP per message', () => {
    const { cost } = analyze([request(1, [
      { type: 'step-start', time_created: 3 }, call('read', 4), { type: 'step-finish', time_created: 6 },
      { type: 'step-start', time_created: 10 }, call('read', 11, 120), { type: 'step-finish', time_created: 150 },
    ], 'model', 100)])
    expect(cost).toMatchObject({ totalMs: 100, beforeStepMs: 2, toolsMs: 89, missing: 1, outsideMs: 7 })
    expect(analyze([{ parts: [call('read', 1, 10)] }]).cost).toBeUndefined()
  })

  it('keeps concurrent call costs distinct and uses only measured durations, including zero', () => {
    const { tools } = analyze([request(1, [
      { type: 'step-start' }, call('read', 5, 15), call(' Read ', 8, 23, 'error'),
      call('read', 24, 24), call('read', 25), call('read', 29, 27, 'failed'),
      call('write', 31, undefined, 'error'), { type: 'step-finish' },
    ])])
    expect(tools[0]).toMatchObject({ totalMs: 25, timedCount: 3, averageMs: 25 / 3,
      longest: { durationMs: 15, step: 1 }, failedMs: 15, failedCount: 2, timedFailures: 1 })
    expect(tools[1].totalMs).toBeUndefined()
    expect(tools[1].failedMs).toBeUndefined()
    expect(tools[1].longest).toBeUndefined()
  })

  it('distinguishes unmeasured categories from zero length intervals', () => {
    const { cost } = analyze([request(1, [
      { type: 'step-start', time_created: 5 },
      call('read', 6), call('question', 7), call('bash', 8, 8, 'error'),
      { type: 'reasoning' }, { type: 'step-finish', time_created: 20 },
    ])])
    expect(cost).toMatchObject({
      toolsMs: undefined, waitingMs: undefined, reasoningMs: undefined, failedMs: 0, missing: 3, otherStepMs: 15,
    })
  })

  it('assigns an incoming change to the previous STEP once, with both cache conventions', () => {
    const { points } = analyze([request(1, [
      ...step(2, 10, 20), ...step(10, 7, 40, true), ...step(17, 52), ...step(25, 55),
    ])])
    expect(points.map(p => p.context)).toEqual([30, 47, 52, 55])
    expect(points.map(p => p.contextDelta)).toEqual([12, 0, -2, undefined])
    expect(sumContextDelta(points)).toBe(10)
    expect(sumContextDelta([points[1]])).toBe(0)
    expect(points[1].withoutCacheRead).toBe(12)
    expect(points[3].deltaUnavailable).toBe('last')
    expect(largestTokenSteps(points, 'contextDelta', 3)).toEqual([points[0]])
  })

  it('does not bridge user text, compaction, a model switch, missing data or ambiguous cache accounting', () => {
    const { points } = analyze([
      request(1, step(2, 10)),
      { ...user, info: { role: 'user', time: { created: 55 } } },
      request(60, [...step(61, 20), { type: 'compaction' }, ...step(70, 30)]),
      request(120, [
        ...step(122, 50), { type: 'step-start' }, { type: 'step-finish' }, ...step(133, 80),
        { type: 'step-start' }, { type: 'step-finish', tokens: {
          total: 24, input: 10, output: 10, reasoning: 4, cache: { read: 4 },
        } },
      ], 'other'),
    ])
    expect(points.map(p => p.deltaUnavailable)).toEqual(['boundary', 'boundary', 'model', 'usage', 'usage', 'usage', 'last'])
    expect(points.every(p => p.contextDelta === undefined)).toBe(true)
    expect(sumContextDelta(points)).toBeUndefined()
  })

  it('rejects overlapping requests and unreconciled totals even with zero cache reads', () => {
    const { points } = analyze([
      request(1, step(2, 10)), request(20, step(22, 12)),
      request(80, [{ type: 'step-start' }, { type: 'step-finish', tokens: {
        total: 500, input: 10, output: 4, cache: { read: 0, write: 0 },
      } }]),
      request(140, step(143, 55)),
    ])
    expect(points.map(p => p.deltaUnavailable)).toEqual(['overlap', 'usage', 'usage', 'last'])
    expect(sumContextDelta(points)).toBeUndefined()
  })
})
