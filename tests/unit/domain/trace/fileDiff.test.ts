import { describe, expect, it } from 'vitest'
import { parseSession } from '@/domain/trace/parser/sessionParser'

describe('file diffs', () => {
  const patch = 'Index: a.ts\n=====\n--- a.ts\n+++ a.ts\n@@ -2,2 +2,3 @@\n same\n-old\n+new\n+\n@@ -15 +16 @@\n-x\n+y\n'
  const info = { summary_additions: 0, summary_deletions: 0, summary_files: 0 }
  const file = { file: 'a.ts', additions: 3, deletions: 2 }
  const messages = [{ info: { role: 'user', summary: { diffs: [{ ...file, patch }] } } }]

  it('preserves the selected OpenCode patch and reads serialized SQLite diffs', () => {
    const fromMessage = parseSession(JSON.stringify({ info, messages }), 'demo.json')
    expect(fromMessage.changes?.files?.[0].diff).toEqual({ patch })
    const stored = { summary_diffs: JSON.stringify([{ ...file, before: '', after: 'example' }]) }
    const fromDatabase = parseSession(JSON.stringify({ info: stored, messages: [] }), 'demo.json')
    expect(fromDatabase.changes?.files?.[0].diff).toEqual({ before: '', after: 'example' })
  })

  it('only fills missing patches from a single matching snapshot, without replacing native patches', () => {
    const withSummary = (entry: object) => parseSession(JSON.stringify({
      info: { summary: { diffs: [entry] } }, messages,
    }), 'demo.json').changes?.files?.[0].diff
    expect(withSummary(file)).toEqual({ patch })
    expect(withSummary({ ...file, patch: 'original' })).toEqual({ patch: 'original' })
    expect(withSummary({ ...file, file: 'b.ts' })).toBeUndefined()
    expect(withSummary({ ...file, additions: 4 })).toBeUndefined()
    expect(parseSession(JSON.stringify({ info: { summary: { diffs: [{ ...file, before: 'x', patch: 42 }] } } }), 'demo.json')
      .changes?.files?.[0].diff).toBeUndefined()
  })
})
