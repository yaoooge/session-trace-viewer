import { describe, expect, it } from 'vitest'
import type { StoredSession } from '@/types'
import { buildComparisonChart, compareMetric, compareTools, summarizeSession } from './sessionComparison'

function stored(id: string, content: unknown, format: StoredSession['format'] = 'opencode-json'): StoredSession {
  const fileName = `${id}.${format === 'harmonybot-markdown' ? 'md' : 'json'}`
  return { id, fileName, title: '同一任务', uploadedAt: 1, size: 1, stepCount: 0, format, content: typeof content === 'string' ? content : JSON.stringify(content) }
}

function openCode(completed: number, parts: unknown[], total?: number) {
  return {
    info: { time: { created: 900 }, model: { providerID: 'test', modelID: 'sample' } },
    messages: [
      { info: { role: 'user', time: { created: 1000 } } },
      { info: { role: 'assistant', time: { created: 1100, completed }, tokens: { total } }, parts },
    ],
  }
}

function tool(name?: string, status?: string) {
  return { type: 'tool', tool: name, state: { status } }
}

describe('session comparison', () => {
  it('compares only compatible duration and STEP values and reads the current trace', () => {
    const parts = [{ type: 'step-start' }, tool('read'), { type: 'step-finish' }]
    const sessions = [
      summarizeSession(stored('first', openCode(2000, parts))),
      summarizeSession(stored('second', openCode(1500, parts))),
      summarizeSession(stored('step-sum', { parts: [{ type: 'text', time: { start: 1, end: 1001 } }] })),
      summarizeSession(stored('markdown', '# Task\n> duration: 400ms\n#### 1. tool_call\n- kind: read', 'harmonybot-markdown')),
    ]
    const [wallClock, stepSum, assistant] = compareMetric(sessions, 'duration', 'first')
    expect(wallClock.rows.map(({ value, delta, relative }) => [value, delta, relative])).toEqual([[1000, undefined, undefined], [500, -500, -0.5]])
    expect(stepSum.rows[0]).toMatchObject({ value: 1000, delta: undefined })
    expect(assistant.rows[0]).toMatchObject({ value: 400, delta: undefined })
    expect(sessions[0]).toMatchObject({ startedAtMs: 900, model: 'test/sample' })
    expect(compareMetric(sessions, 'steps', 'first').map(({ rows }) => rows.map(({ value, delta }) => [value, delta])))
      .toEqual([[[1, undefined], [1, 0]], [[1, undefined]], [[1, undefined]]])
  })

  it('treats a reported zero as real data and leaves unreported totals or unreadable traces unavailable', () => {
    const sessions = [
      summarizeSession(stored('baseline', openCode(2000, [], 0))),
      summarizeSession(stored('new', openCode(2000, [], 50))),
      summarizeSession(stored('missing', openCode(2000, []))),
      summarizeSession(stored('invalid', '{')),
    ]
    const [reported, missing] = compareMetric(sessions, 'tokens', 'baseline')
    expect(reported.rows[0]).toMatchObject({ value: 0, isBaseline: true })
    expect(reported.rows[1]).toMatchObject({ value: 50, delta: 50, relative: undefined })
    expect(missing.rows.every(({ value, delta }) => value === undefined && delta === undefined)).toBe(true)
    expect(sessions[3].error).toBeTruthy()
    expect(compareMetric(sessions, 'tokens', 'missing')[0].rows.every(({ delta }) => delta === undefined)).toBe(true)
  })

  it('scales each chart column within the baseline source and preserves missing and zero values', () => {
    const sessions = [
      summarizeSession(stored('first', openCode(2000, [tool('read')], 0))),
      summarizeSession(stored('second', openCode(1500, [tool('read')], 50))),
      summarizeSession(stored('markdown', '# Task\n> duration: 400ms\n#### 1. tool_call\n- kind: read', 'harmonybot-markdown')),
    ]
    const chart = buildComparisonChart(sessions, 'first')
    expect(chart.map(({ metric }) => metric)).toEqual(['duration', 'tokens', 'steps', 'calls', 'failures'])
    expect(chart[0].rows.map(({ percent, value }) => [percent, value])).toEqual([[100, 1000], [50, 500], [null, 400]])
    expect(chart[1].rows.map(({ percent }) => percent)).toEqual([0, 100, null])
    expect(chart[4].rows.map(({ percent }) => percent)).toEqual([0, 0, 0])

    const changed = buildComparisonChart(sessions, 'markdown')
    expect(changed[0].rows.map(({ percent }) => percent)).toEqual([null, null, 100])
    expect(changed[1].rows.map(({ percent }) => percent)).toEqual([0, 100, null])
  })

  it('sorts by the selected difference and counts only recorded tool failures', () => {
    const sessions = [
      summarizeSession(stored('first', openCode(2000, [tool(' Read ', 'completed'), tool('Read', 'completed'), tool('write', 'error')]))),
      summarizeSession(stored('second', openCode(2000, [tool('write', 'rejected'), tool('write', 'failed'), tool(undefined, 'completed'), { type: 'text', status: 'error' }]))),
      summarizeSession(stored('empty', {})),
    ]
    expect(compareTools(sessions, 'calls', 'first').map(({ name }) => name)).toEqual(['read', 'write', null])
    const [write, unnamed, read] = compareTools(sessions, 'failures', 'first')
    expect(write.name).toBe('write')
    expect(unnamed.name).toBeNull()
    expect(read.name).toBe('read')
    expect(write.cells[1]).toMatchObject({ counts: { calls: 2, failures: 2 }, delta: { calls: 1, failures: 1 } })
    expect(read.cells[1]).toMatchObject({ counts: { calls: 0, failures: 0 }, delta: { calls: -2, failures: 0 } })
    expect(read.cells[2].counts).toBeUndefined()
    expect(sessions[1].values.failures?.value).toBe(2)
  })
})
