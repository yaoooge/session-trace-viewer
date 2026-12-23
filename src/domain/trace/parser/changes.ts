import type { FileDiffContent, FileDiffSummary, TraceChanges } from '../types'
import { asNumber, asRecord, asString, safeJsonParse } from '../values'

function fileContent(record: Record<string, unknown>): FileDiffContent | undefined {
  const patch = asString(record.patch) ?? asString(record.diff)
  if (patch?.trim()) return { patch }
  const before = asString(record.before)
  const after = asString(record.after)
  if (before !== undefined && after !== undefined) return { before, after }
}

function fileDiffs(value: unknown): FileDiffSummary[] | undefined {
  if (!Array.isArray(value)) return undefined
  const files: FileDiffSummary[] = []
  const paths = new Set<string>()
  for (const item of value) {
    const record = asRecord(item)
    if (!record) return undefined
    const path = asString(record.file) ?? asString(record.path)
    const additions = asNumber(record.additions)
    const deletions = asNumber(record.deletions)
    if (!path?.trim() || paths.has(path) || additions === undefined || deletions === undefined
      || ![additions, deletions].every((count) => Number.isInteger(count) && count >= 0)) return undefined
    paths.add(path)
    files.push({ path, additions, deletions, status: asString(record.status), diff: fileContent(record) })
  }
  return files
}

function summarizeDiffs(files: FileDiffSummary[]) {
  return {
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
    fileCount: files.length,
  }
}

// A session may list just the counts while the same snapshot carries the patches.
function attachMatchingDiffs(files: FileDiffSummary[], snapshot: FileDiffSummary[]) {
  if (files.length !== snapshot.length || files.every((file) => file.diff)) return
  const byPath = new Map(snapshot.map((file) => [file.path, file]))
  const matches = files.every((file) => {
    const entry = byPath.get(file.path)
    return entry && entry.additions === file.additions && entry.deletions === file.deletions
  })
  if (matches) {
    for (const file of files) file.diff ??= byPath.get(file.path)?.diff
  }
}

export function readChanges(info: Record<string, unknown> | undefined, messages: Record<string, unknown>[]): TraceChanges | undefined {
  const summary = asRecord(info?.summary)
  const stored = typeof info?.summary_diffs === 'string' ? safeJsonParse(info.summary_diffs) : info?.summary_diffs
  const files = fileDiffs(summary?.diffs ?? (Array.isArray(summary?.files) ? summary.files : stored))
  const additions = asNumber(summary?.additions) ?? asNumber(info?.summary_additions)
  const deletions = asNumber(summary?.deletions) ?? asNumber(info?.summary_deletions)
  const fileCount = asNumber(summary?.files) ?? asNumber(info?.summary_files)
  const userMessages = messages.filter((message) => message.role === 'user')
  const snapshot = userMessages.length === 1 ? fileDiffs(asRecord(userMessages[0].summary)?.diffs) : undefined
  if (files && snapshot) attachMatchingDiffs(files, snapshot)
  const hasSummary = additions !== undefined && deletions !== undefined && fileCount !== undefined
  const overridesZeroSummary = additions === 0 && deletions === 0 && fileCount === 0
    && Boolean(files?.length || snapshot?.length)
  if (hasSummary && !overridesZeroSummary) {
    const matching = [files, snapshot].find((candidate) => {
      if (!candidate) return false
      const totals = summarizeDiffs(candidate)
      return totals.additions === additions && totals.deletions === deletions && totals.fileCount === fileCount
    })
    return { additions, deletions, fileCount, files: matching, source: 'session' }
  }
  if (files && (files.length || !snapshot?.length)) {
    return { ...summarizeDiffs(files), files, source: 'session', overridesZeroSummary }
  }
  if (snapshot) return { ...summarizeDiffs(snapshot), files: snapshot, source: 'message', overridesZeroSummary }
}
