import { parsePatch, structuredPatch, type StructuredPatchHunk } from 'diff'
import type { FileDiffContent } from '@/domain/trace/types'

interface DiffLine {
  kind: 'added' | 'removed' | 'context' | 'note'
  oldLine?: number
  newLine?: number
  text: string
}

export type DiffRow = DiffLine | { kind: 'fold'; lines: DiffLine[] } | { kind: 'hunk'; text: string }
export type FileDiffView =
  | { kind: 'rows'; rows: DiffRow[] }
  | { kind: 'raw'; text: string }
  | { kind: 'unchanged' | 'too-large' }

const context = 3
const maxChars = 1_000_000
const maxLines = 10_000

function hunkRows(hunk: StructuredPatchHunk): DiffRow[] {
  let oldLine = hunk.oldStart
  let newLine = hunk.newStart
  const rows: DiffRow[] = []
  let pending: DiffLine[] = []

  function flush(atEnd: boolean) {
    const head = rows.length ? context : 0
    const tail = atEnd ? 0 : context
    if (pending.length > head + tail + 1) {
      rows.push(...pending.slice(0, head))
      rows.push({ kind: 'fold', lines: pending.slice(head, pending.length - tail) })
      if (tail) rows.push(...pending.slice(-tail))
    } else {
      rows.push(...pending)
    }
    pending = []
  }

  for (const line of hunk.lines) {
    const text = line.slice(1).replace(/\r$/, '')
    if (line.startsWith(' ')) {
      pending.push({ kind: 'context', oldLine: oldLine++, newLine: newLine++, text })
      continue
    }
    flush(false)
    if (line.startsWith('+')) rows.push({ kind: 'added', newLine: newLine++, text })
    else if (line.startsWith('-')) rows.push({ kind: 'removed', oldLine: oldLine++, text })
    else rows.push({ kind: 'note', text: line })
  }
  flush(true)
  return rows
}

// Called only when a file is opened. Never read a live worktree to fill in missing context.
export function buildFileDiff(content: FileDiffContent): FileDiffView {
  let hunks: StructuredPatchHunk[]
  if ('patch' in content) {
    const raw = { kind: 'raw', text: content.patch } as const
    if (content.patch.length > maxChars) return raw
    try {
      const patches = parsePatch(content.patch)
      if (patches.length !== 1 || !patches[0].hunks.length) return raw
      hunks = patches[0].hunks
      if (hunks.reduce((total, hunk) => total + hunk.lines.length, 0) > maxLines) return raw
    } catch {
      return raw
    }
  } else {
    if (content.before === content.after) return { kind: 'unchanged' }
    if (content.before.length + content.after.length > maxChars) return { kind: 'too-large' }
    const patch = structuredPatch('', '', content.before, content.after, '', '', {
      context: Infinity, maxEditLength: 2000, timeout: 100,
    })
    if (!patch || patch.hunks.some((hunk) => hunk.lines.length > maxLines)) return { kind: 'too-large' }
    hunks = patch.hunks
  }

  const rows: DiffRow[] = []
  for (const hunk of hunks) {
    if (hunks.length > 1 || hunk.oldStart > 1 || hunk.newStart > 1) {
      rows.push({ kind: 'hunk', text: '@@ -' + hunk.oldStart + ',' + hunk.oldLines + ' +' + hunk.newStart + ',' + hunk.newLines + ' @@' })
    }
    rows.push(...hunkRows(hunk))
  }
  return { kind: 'rows', rows }
}
