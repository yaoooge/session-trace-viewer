import { describe, expect, it } from 'vitest'
import { buildFileDiff } from '@/modules/trace/fileDiff'

describe('file diff display', () => {
  const patch = 'Index: a.ts\n=====\n--- a.ts\n+++ a.ts\n@@ -2,2 +2,3 @@\n same\n-old\n+new\n+\n@@ -15 +16 @@\n-x\n+y\n'

  it('numbers both sides independently across hunks, preserving blank additions and removing CRLF delimiters', () => {
    const view = buildFileDiff({ patch: patch.replaceAll('\n', '\r\n') })
    expect(view).toEqual({ kind: 'rows', rows: [
      { kind: 'hunk', text: '@@ -2,2 +2,3 @@' },
      { kind: 'context', text: 'same', oldLine: 2, newLine: 2 },
      { kind: 'removed', text: 'old', oldLine: 3 },
      { kind: 'added', text: 'new', newLine: 3 },
      { kind: 'added', text: '', newLine: 4 },
      { kind: 'hunk', text: '@@ -15,1 +16,1 @@' },
      { kind: 'removed', text: 'x', oldLine: 15 },
      { kind: 'added', text: 'y', newLine: 16 },
    ] })
  })

  it('folds only unchanged lines and keeps three context lines around each change', () => {
    const before = Array.from({ length: 40 }, (_, i) => 'line ' + (i + 1) + '\n').join('')
    const after = before.replace('line 10\n', 'first\n').replace('line 30\n', 'second\n')
    const view = buildFileDiff({ before, after })
    if (view.kind !== 'rows') throw new Error('Expected numbered lines')
    expect(view.rows.flatMap((row) => row.kind === 'fold' ? [row.lines.length] : [])).toEqual([6, 13, 7])
    const lines = view.rows.flatMap((row) => row.kind === 'fold' ? row.lines : row.kind === 'hunk' ? [] : [row])
    expect(lines.filter((line) => line.oldLine).map((line) => line.text + '\n').join('')).toBe(before)
    expect(lines.filter((line) => line.newLine).map((line) => line.text + '\n').join('')).toBe(after)
  })

  it('supports new and deleted files and falls back to raw patch text on malformed input', () => {
    expect(buildFileDiff({ before: '', after: 'x\n' })).toEqual({ kind: 'rows', rows: [{ kind: 'added', newLine: 1, text: 'x' }] })
    expect(buildFileDiff({ before: 'x\n', after: '' })).toEqual({ kind: 'rows', rows: [{ kind: 'removed', oldLine: 1, text: 'x' }] })
    expect(buildFileDiff({ before: '', after: '' })).toEqual({ kind: 'unchanged' })
    for (const text of ['<script>example</script>', '@@ -1,20 +1,4 @@\n-broken\n']) {
      expect(buildFileDiff({ patch: text })).toEqual({ kind: 'raw', text })
    }
  })
})
