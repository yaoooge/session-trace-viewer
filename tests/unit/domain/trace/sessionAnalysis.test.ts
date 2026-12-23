import { describe, expect, it } from 'vitest'
import { parseSession } from '@/domain/trace/parser/sessionParser'
import { analyzeSession } from '@/domain/trace/sessionAnalysis'
import { groupTraceSteps } from '@/domain/trace/stepGroups'
import { buildStepTokenPoints, contextCompactions, largestTokenSteps } from '@/domain/trace/stepTokenUsage'

function parse(messages: unknown[], info: object = {}) {
  const trace = parseSession(JSON.stringify({ info: { directory: '/repo', ...info }, messages }), 'session.json')
  const groups = groupTraceSteps(trace.steps)
  return { trace, groups, points: buildStepTokenPoints(groups), analysis: analyzeSession(trace, groups) }
}

function tool(name: string, input: object, output?: unknown, exit?: number) {
  return { type: 'tool', tool: name, state: { status: 'completed', input, output, metadata: { exit } } }
}

describe('process analysis', () => {
  it('uses recorded part order and counts each model call once', () => {
    const usage = { total: 107, input: 20, output: 5, reasoning: 2, cache: { read: 80, write: 0 } }
    const { groups, points } = parse([
      { info: { id: 'first', role: 'assistant', time: { created: 1 }, tokens: usage }, parts: [
        { type: 'step-start' }, { type: 'tool', tool: 'read', state: { time: { start: 2 } } },
        { id: 'usage-part', type: 'step-finish', tokens: usage }, { type: 'compaction' },
      ] },
      { info: { id: 'second', role: 'assistant', time: { created: 3 }, error: { name: 'MessageAbortedError' }, tokens: { total: 0, input: 0 } }, parts: [{ type: 'step-start' }] },
    ])
    expect(points).toHaveLength(2)
    expect(points[0]).toMatchObject({ input: 20, context: 100, total: 107, withoutCacheRead: 27, step: { sourceId: 'usage-part' } })
    expect(points[1].total).toBeUndefined()
    expect(contextCompactions(groups)).toEqual([{ index: 2, type: 'compaction' }])
    expect(largestTokenSteps(points, 'total', 3)).toEqual([points[0]])
  })

  it('keeps total and raw input when cached input semantics are unclear', () => {
    const { points } = parse([{ info: { role: 'assistant' }, parts: [{ type: 'step-finish', tokens: {
      total: 30, input: 20, output: 10, cache: { read: 15, write: 0 },
    } }] }])
    expect(points).toHaveLength(1)
    expect(points[0]).toMatchObject({ total: 30, input: 20 })
    expect(points[0].context).toBeUndefined()
    expect(points[0].withoutCacheRead).toBeUndefined()
  })

  it('groups identical targets, tracks edits, and distinguishes a retry from a reread', () => {
    const { analysis } = parse([{ info: { role: 'assistant' }, parts: [
      tool('read', { filePath: './a.ts', offset: 2 }, 'v1'),
      tool('read', { filePath: './a.ts', offset: 4 }, 'different range'),
      tool('edit', { filePath: '/repo/a.ts' }, 'changed'),
      tool('read', { filePath: '/repo/a.ts', offset: 2 }, 'v2'),
      tool('bash', { command: 'npm test' }, 'failed', 2),
      tool('bash', { command: 'npm test', workdir: '/other' }, 'different project', 0),
      tool('bash', { command: 'npm test' }, 'passed', 0),
      tool('bash', { command: 'rg missing' }, '', 1),
    ] }])
    expect(analysis.counts.read).toEqual({ seen: 3, recognized: 3, repeated: 1 })
    expect(analysis.counts.command).toEqual({ seen: 4, recognized: 4, repeated: 1 })
    expect(analysis.repeatReasons).toMatchObject({ retry: 1, reread: 1 })
    expect(analysis.chains).toHaveLength(1)
    expect(analysis.chains[0]).toMatchObject({ state: 'recovered' })
  })

  it('checks script results and merges tool and message records of a single abort', () => {
    const { analysis } = parse([
      { info: { id: 'first', role: 'assistant' }, parts: [
        tool('bash', { command: 'python3 tools/select.py . --name A' }, '{"ok":false,"action":"select","error":"Missing device"}', 0),
        tool('bash', { command: 'python3 tools/select.py .' }, '{"ok":true,"mode":"full","device":{"name":"B"}}', 0),
        tool('bash', { command: 'python3 tools/verify.py .' }, { ok: false, levels: { build: 0, checks: { validate: 1 } } }, 0),
      ] },
      { info: { id: 'second', role: 'assistant', error: { name: 'MessageAbortedError' } }, parts: [
        tool('bash', { command: 'run-task' }, '(no output)\n\n<shell_metadata>\nUser aborted the command\n</shell_metadata>'),
      ] },
    ])
    expect(analysis.eventCount).toBe(3)
    expect(analysis.chains).toHaveLength(3)
    expect(analysis.chains.find((chain) => chain.state === 'recovered')?.attempts[0].note).toBe('Missing device')
    expect(analysis.chains.flatMap((chain) => chain.attempts.map((attempt) => attempt.kind))).toContain('abort')
  })

  it('uses matching message diffs and rejects a differently scoped file list', () => {
    const message = { info: { role: 'user', summary: { diffs: [{ file: 'other.ts', additions: 6, deletions: 2 }] } }, parts: [] }
    const summary = { summary_additions: 6, summary_deletions: 2, summary_files: 1 }
    expect(parse([message], summary).analysis.changedFiles?.[0]).toMatchObject({ path: 'other.ts', additions: 6, deletions: 2 })
    expect(parse([message], { ...summary, summary_files: 2 }).analysis.changedFiles).toBeUndefined()
  })

  it('uses the single user snapshot for both totals and file evidence when the SQLite summary is all zero', () => {
    const { analysis } = parse([
      { info: { role: 'user', summary: { diffs: [
        { file: 'config.json', additions: 2, deletions: 1 },
        { file: 'src/main.ts', additions: 8, deletions: 3 },
      ] } } },
      { info: { role: 'assistant' }, parts: [
        tool('edit', { filePath: '/repo/src/main.ts' }),
        tool('edit', { filePath: '/repo/src/main.ts' }),
        tool('write', { filePath: '/repo/tmp.log' }),
      ] },
    ], { summary_additions: 0, summary_deletions: 0, summary_files: 0, summary_diffs: null })

    expect(analysis.changes).toMatchObject({ additions: 10, deletions: 4, fileCount: 2, source: 'message', overridesZeroSummary: true })
    expect(analysis.changedFiles?.map((file) => [file.path, file.calls.length])).toEqual([['src/main.ts', 2], ['config.json', 0]])
    expect(analysis.editedFiles.map((file) => file.path)).toContain('tmp.log')
  })

  it('prefers nonempty session diffs to a message snapshot when the JSON summary is all zero', () => {
    const message = { info: { role: 'user', summary: { diffs: [{ file: 'earlier.ts', additions: 6, deletions: 2 }] } } }
    const summary = { additions: 0, deletions: 0, files: 0 }
    const diffs = [{ file: 'final.ts', additions: 0, deletions: 5 }]
    expect(parse([message], { summary: { ...summary, diffs } }).analysis.changes).toMatchObject({
      source: 'session', additions: 0, deletions: 5, fileCount: 1, files: [{ path: 'final.ts' }], overridesZeroSummary: true,
    })
    expect(parse([message], { summary: { ...summary, diffs: [] } }).analysis.changes).toMatchObject({
      source: 'message', additions: 6, deletions: 2, fileCount: 1,
    })
  })

  it('keeps real zero totals and rejects invalid or ambiguous message snapshots', () => {
    const summary = { additions: 0, deletions: 0, files: 0 }
    const diff = { file: 'a.ts', additions: 2, deletions: 0 }
    const user = (diffs: unknown[]) => ({ info: { role: 'user', summary: { diffs } } })
    for (const messages of [[], [user([])], [user([diff, diff])], [user([diff, { file: 'b.ts' }])], [user([diff]), user([])]]) {
      const { changes } = parse(messages, { summary }).analysis
      expect(changes).toMatchObject({ source: 'session', additions: 0, deletions: 0, fileCount: 0 })
      expect(changes?.overridesZeroSummary).toBeFalsy()
    }
    expect(parse([user([diff])], { summary: { ...summary, files: 1 } }).analysis.changes).toMatchObject({
      source: 'session', additions: 0, deletions: 0, fileCount: 1,
    })
  })
})
