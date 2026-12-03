import { describe, expect, it } from 'vitest'
import type { SessionTrace } from '@/domain/trace/types'
import { compareMetric, compareTools, summarizeSession, type ComparisonSource } from '@/modules/comparison/sessionComparison'

function stored(id: string, content: unknown, format: SessionTrace['format'] = 'opencode-json'): ComparisonSource {
  const fileName = `${id}.${format === 'harmonybot-markdown' ? 'md' : 'json'}`
  return { id, fileName, title: '同一任务', content: typeof content === 'string' ? content : JSON.stringify(content) }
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
    const wall = compareMetric(sessions, 'wall', 'first')
    expect(wall.max).toBe(1000)
    expect(wall.rows.map(({ value, delta, plotted }) => [value, delta, plotted]))
      .toEqual([[1000, undefined, true], [500, -500, true], [1000, undefined, false], [400, undefined, false]])
    expect(sessions[0]).toMatchObject({ startedAtMs: 900, model: 'test/sample' })
    expect(compareMetric(sessions, 'steps', 'first').rows.map(({ value, delta }) => [value, delta]))
      .toEqual([[1, undefined], [1, 0], [1, undefined], [1, undefined]])
    expect(compareMetric(sessions, 'wall', 'markdown').rows.map(({ plotted }) => plotted)).toEqual([false, false, false, true])
  })

  it('treats a reported zero as real data and leaves unreported totals or unreadable traces unavailable', () => {
    const sessions = [
      summarizeSession(stored('baseline', openCode(2000, [], 0))),
      summarizeSession(stored('new', openCode(2000, [], 50))),
      summarizeSession(stored('missing', openCode(2000, []))),
      summarizeSession(stored('invalid', '{')),
    ]
    const { rows, max } = compareMetric(sessions, 'reported', 'baseline')
    expect(max).toBe(50)
    expect(rows[0]).toMatchObject({ value: 0, isBaseline: true, plotted: true })
    expect(rows[1]).toMatchObject({ value: 50, delta: 50, plotted: true })
    expect(rows.slice(2).every(({ value, delta, plotted }) => value === undefined && delta === undefined && !plotted)).toBe(true)
    expect(sessions[3].error).toBeTruthy()
    expect(compareMetric(sessions, 'reported', 'missing').rows.every(({ delta }) => delta === undefined)).toBe(true)
    expect(sessions[0].values.fresh).toBeUndefined()
  })

  it('separates execution, confirmation waits and genuine user replies on the wall clock', () => {
    const first = openCode(1600, [
      { type: 'step-start', time: { start: 1100 } },
      { type: 'tool', tool: 'question', state: { status: 'completed', time: { start: 1200, end: 1400 } } },
      { type: 'step-finish', time: { end: 1600 } },
    ])
    const session = summarizeSession(stored('wait', { messages: [
      ...first.messages,
      { info: { role: 'user', time: { created: 2100 } }, parts: [{ type: 'text', text: 'internal', synthetic: true }] },
      { info: { role: 'user', time: { created: 2400 } }, parts: [{ type: 'text', text: 'continue' }] },
      { info: { role: 'assistant', time: { created: 2500, completed: 3000 } }, parts: [
        { type: 'step-start', time: { start: 2500 } },
        { type: 'text', text: 'done' },
        { type: 'step-finish', time: { end: 3000 } },
      ] },
    ] }))
    expect(session.values.execution?.parts).toEqual([800])
    expect(session.values.wall?.parts).toEqual([800, 1000, 200, 0])
    expect(session.values.steps?.parts).toEqual([1, 1])
    expect(session.values.parts?.parts).toEqual([1, 0, 1, 4])
    expect(session.values.calls?.parts).toEqual([0, 0, 0, 1, 0])
  })

  it('reconciles inclusive token fields per STEP and keeps ambiguous breakdowns separate', () => {
    const step = (tokens?: unknown) => [{ type: 'step-start' }, { type: 'step-finish', tokens }]
    const session = summarizeSession(stored('tokens', openCode(2000, [
      ...step({ total: 110, input: 10, output: 15, reasoning: 10, cache: { read: 70, write: 5 } }),
      ...step({ total: 110, input: 85, output: 25, reasoning: 10, cache: { read: 70, write: 5 } }),
      ...step({ total: 24, input: 10, output: 10, reasoning: 4, cache: { read: 4, write: 0 } }),
      ...step(),
    ])))
    expect(session.values.reported?.parts).toEqual([20, 10, 30, 20, 140, 24])
    expect(session.values.fresh?.parts).toEqual([20, 10, 30, 20, 20])
    expect(session.tokenCoverage).toEqual({ steps: 4, reported: 3, comparable: 3 })

    const unknown = summarizeSession(stored('unknown', openCode(2000, [
      ...step({ total: 120, input: 80, output: 20, cacheRead: 3 }),
    ])))
    expect(unknown.values.reported?.parts).toEqual([0, 0, 0, 0, 0, 120])
    expect(unknown.values.fresh).toBeUndefined()
  })

  it('keeps retries inside repeats and counts diagnostic events and recovery chains separately', () => {
    const read = (status: string) => ({ type: 'tool', tool: 'read', state: { status, input: { filePath: '/workspace/file.ts' } } })
    const session = summarizeSession(stored('retry', openCode(2000, [
      read('error'), read('completed'), tool('glob', 'completed'), tool('edit', 'completed'),
      { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'npm test', cwd: '/workspace' }, metadata: { exit: 0 } } },
    ])))
    expect(session.values.calls?.parts).toEqual([1, 3, 1, 0, 0])
    expect(session.values.repeats?.parts).toEqual([2, 1, 0])
    expect(session.repeatDetails).toEqual({ retry: 1, seen: 3 })
    expect(session.values.events?.parts).toEqual([1, 0, 0, 0, 0, 0])
    expect(session.values.recovery?.parts).toEqual([1, 0, 0])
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
    expect(sessions[1].values.events?.parts[0]).toBe(2)
  })
})
