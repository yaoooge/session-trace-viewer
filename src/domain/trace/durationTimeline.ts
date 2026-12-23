import { isExecutionStepGroup } from './stepGroups'
import { isFailedStep, toolKey } from './traceSteps'
import { sumStepDurations } from './aggregate'
import type { TraceTaskPhase } from './taskPhases'
import type { SessionMetadata, TraceStep, TraceStepGroup } from './types'

interface TimeSpan {
  startMs: number
  endMs: number
}

export interface DurationBreakdown {
  waitingMs: number
  replyWaitingMs: number
  executionMs: number
  otherMs: number
}

function stepSpan(group: TraceStepGroup) {
  let startMs = Infinity
  let endMs = -Infinity
  for (const part of group.steps) {
    const duration = part.durationMs
    const start = part.startMs ?? (part.endMs !== undefined && duration !== undefined ? part.endMs - duration : undefined)
    const end = part.endMs ?? (start !== undefined && duration !== undefined ? start + duration : undefined)
    if (start !== undefined) startMs = Math.min(startMs, start)
    const finish = end ?? (part.type === 'step-finish' ? start : undefined)
    if (finish !== undefined) endMs = Math.max(endMs, finish)
  }
  return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
    ? { startMs, endMs }
    : undefined
}

function mergeSpans(spans: TimeSpan[], bounds?: TimeSpan) {
  const sorted = spans.map(({ startMs, endMs }) => ({
    startMs: Math.max(startMs, bounds?.startMs ?? startMs),
    endMs: Math.min(endMs, bounds?.endMs ?? endMs),
  })).sort((a, b) => a.startMs - b.startMs)
  const merged: TimeSpan[] = []
  for (const span of sorted) {
    if (!(span.endMs > span.startMs)) continue
    const previous = merged.at(-1)
    if (previous && span.startMs <= previous.endMs) previous.endMs = Math.max(previous.endMs, span.endMs)
    else merged.push(span)
  }
  return merged
}

function totalDuration(spans: TimeSpan[]) {
  return spans.reduce((total, { startMs, endMs }) => total + (endMs - startMs), 0)
}

function gapsBetweenSpans(bounds: TimeSpan, occupied: TimeSpan[]) {
  const gaps: TimeSpan[] = []
  let cursor = bounds.startMs
  for (const span of mergeSpans(occupied, bounds)) {
    if (span.startMs > cursor) gaps.push({ startMs: cursor, endMs: span.startMs })
    cursor = span.endMs
  }
  if (cursor < bounds.endMs) gaps.push({ startMs: cursor, endMs: bounds.endMs })
  return gaps
}

function waitsForReplies(gaps: TimeSpan[], replyTimes: number[], firstStepStart: number) {
  const times = [...replyTimes].sort((a, b) => a - b)
  let index = 0
  return gaps.flatMap(({ startMs, endMs }) => {
    if (startMs < firstStepStart) return []
    while (times[index] !== undefined && times[index] <= startMs) index++
    const replyAt = times[index]
    return replyAt !== undefined && replyAt <= endMs ? [{ startMs, endMs: replyAt }] : []
  })
}

function overlapDuration(spans: TimeSpan[], other: TimeSpan[]) {
  let total = 0
  let i = 0
  let j = 0
  while (i < spans.length && j < other.length) {
    const a = spans[i]
    const b = other[j]
    total += Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs))
    if (a.endMs <= b.endMs) i++
    else j++
  }
  return total
}

export function buildDurationTimeline(groups: TraceStepGroup[], phases: TraceTaskPhase[], metadata: SessionMetadata) {
  let earliest = Infinity
  let latest = -Infinity
  let phaseIndex = 0
  const phaseTimes = new Map<string, { startMs?: number; endMs?: number }>()
  const recordedWaits: TimeSpan[] = []
  const executionSpans: TimeSpan[] = []
  const rows = []

  for (const group of groups) {
    for (const part of group.steps) {
      while (phases[phaseIndex] && part.index > phases[phaseIndex].toStep) phaseIndex++
      const phase = phases[phaseIndex]
      if (phase && part.index >= phase.fromStep) {
        const times = phaseTimes.get(phase.id) ?? {}
        if (part.startMs !== undefined) times.startMs = Math.min(times.startMs ?? part.startMs, part.startMs)
        if (part.endMs !== undefined) times.endMs = Math.max(times.endMs ?? part.endMs, part.endMs)
        phaseTimes.set(phase.id, times)
      }
      if (part.type === 'tool' && toolKey(part) === 'question' && part.status === 'completed'
        && part.startMs !== undefined && part.endMs !== undefined) {
        recordedWaits.push({ startMs: part.startMs, endMs: part.endMs })
      }
    }
    if (!isExecutionStepGroup(group)) continue

    const span = stepSpan(group)
    if (span) {
      earliest = Math.min(earliest, span.startMs)
      latest = Math.max(latest, span.endMs)
      executionSpans.push(span)
    }
    const tools = new Map<string, number>()
    let failed = false
    for (const part of group.steps) {
      if (part.type !== 'tool') continue
      const name = part.toolName?.trim() || '未命名工具'
      tools.set(name, (tools.get(name) ?? 0) + 1)
      failed ||= isFailedStep(part)
    }
    const durationMs = span ? span.endMs - span.startMs : sumStepDurations(group.steps)
    const phase = phases[phaseIndex]
    const lastPart = group.steps.at(-1)
    const phaseId = lastPart && phase && lastPart.index >= phase.fromStep ? phase.id : undefined
    rows.push({ group, span, phaseId, durationMs, tools, failed })
  }

  const tasks = phases.map((phase) => {
    const { startMs, endMs } = phaseTimes.get(phase.id) ?? {}
    const span = startMs !== undefined && endMs !== undefined && endMs >= startMs ? { startMs, endMs } : undefined
    return { phase, startMs: startMs ?? endMs, span }
  })
  const { durationStartMs, durationEndMs, durationSource } = metadata
  const sessionSpan = durationSource === 'wall-clock' && durationStartMs !== undefined
    && durationEndMs !== undefined && durationEndMs > durationStartMs
    ? { startMs: durationStartMs, endMs: durationEndMs }
    : undefined
  const waits = mergeSpans(recordedWaits, sessionSpan)
  const gapBounds = sessionSpan ?? (earliest < latest ? { startMs: earliest, endMs: latest } : undefined)
  const gaps = gapBounds && executionSpans.length ? gapsBetweenSpans(gapBounds, [...executionSpans, ...waits]) : []
  const replyWaits = waitsForReplies(gaps, metadata.userReplyTimesMs ?? [], earliest)
  let breakdown: DurationBreakdown | undefined
  if (sessionSpan && executionSpans.length) {
    const execution = mergeSpans(executionSpans, sessionSpan)
    const waitingMs = totalDuration(waits)
    const replyWaitingMs = totalDuration(replyWaits)
    const executionMs = totalDuration(execution) - overlapDuration(execution, waits)
    const otherMs = totalDuration(gaps) - replyWaitingMs
    breakdown = { waitingMs, replyWaitingMs, executionMs, otherMs }
  }

  if (!Number.isFinite(earliest)) return { rows, tasks, waits, replyWaits, breakdown, sessionSpan, bounds: undefined }
  for (const task of tasks) {
    if (!task.span) continue
    earliest = Math.min(earliest, task.span.startMs)
    latest = Math.max(latest, task.span.endMs)
  }
  const startMs = Math.min(earliest, durationStartMs ?? metadata.startedAtMs ?? earliest, waits[0]?.startMs ?? earliest)
  const endMs = Math.max(latest, durationEndMs ?? latest, waits.at(-1)?.endMs ?? latest, startMs + 1)
  return { rows, tasks, waits, replyWaits, breakdown, sessionSpan, bounds: { startMs, endMs } }
}

/** Partition the existing timeline without counting concurrent PARTs twice. */
export function attributeDuration(timeline: ReturnType<typeof buildDurationTimeline>) {
  const { breakdown, sessionSpan, rows, waits, replyWaits } = timeline
  if (!breakdown || !sessionSpan) return

  const failed: TimeSpan[] = []
  const tools: TimeSpan[] = []
  const reasoning: TimeSpan[] = []
  const beforeSteps: TimeSpan[] = []
  const lastEnds = new Map<NonNullable<TraceStep['request']>, number | undefined>()
  const incomplete = new Set<TimeSpan[]>()
  let missing = 0
  for (const { group, span } of rows) {
    for (const part of group.steps) {
      const request = part.request
      if (request && part.type === 'step-start') {
        const startMs = request.createdMs
        if (!lastEnds.has(request) && startMs !== undefined && part.startMs !== undefined && part.startMs >= startMs) {
          beforeSteps.push({ startMs, endMs: part.startMs })
        }
        lastEnds.set(request, undefined)
      } else if (request && part.type === 'step-finish') {
        lastEnds.set(request, span?.endMs)
      }
      if (part.type !== 'tool' && part.type !== 'reasoning' && part.type !== 'thought') continue
      const { startMs, endMs } = part
      const target = part.type !== 'tool' ? reasoning
        : part.status === 'completed' && toolKey(part) === 'question' ? waits
        : isFailedStep(part) ? failed : tools
      if (!span || startMs === undefined || endMs === undefined || endMs < startMs) {
        missing++
        incomplete.add(target)
        continue
      }
      if (target !== waits) target.push({ startMs, endMs })
    }
  }

  // Precedence: confirmed waits, failed tools, remaining tools, reasoning.
  let occupied = waits
  function take(spans: TimeSpan[]) {
    const next = mergeSpans([...occupied, ...spans], sessionSpan)
    const ms = totalDuration(next) - totalDuration(occupied)
    occupied = next
    return !spans.length && incomplete.has(spans) ? undefined : ms
  }
  const failedMs = take(failed)
  const toolsMs = take(tools)
  const reasoningMs = take(reasoning)
  const gaps = gapsBetweenSpans(sessionSpan, [...waits, ...replyWaits, ...rows.flatMap(row => row.span ?? [])])
  const afterSteps: TimeSpan[] = []
  for (const [{ completedMs }, startMs] of lastEnds) {
    if (startMs !== undefined && completedMs !== undefined && completedMs >= startMs) {
      afterSteps.push({ startMs, endMs: completedMs })
    }
  }
  // If messages overlap, attribute shared gap time to the next request only once.
  const before = mergeSpans(beforeSteps, sessionSpan)
  const beforeStepMs = beforeSteps.length ? overlapDuration(gaps, before) : undefined
  const afterStepMs = afterSteps.length
    ? overlapDuration(gaps, mergeSpans([...before, ...afterSteps], sessionSpan)) - (beforeStepMs ?? 0)
    : undefined
  const { executionMs, waitingMs, replyWaitingMs, otherMs } = breakdown
  return {
    totalMs: sessionSpan.endMs - sessionSpan.startMs,
    waitingMs: incomplete.has(waits) && !waits.length && !replyWaits.length ? undefined : waitingMs + replyWaitingMs,
    failedMs, toolsMs, reasoningMs,
    otherStepMs: executionMs - (failedMs ?? 0) - (toolsMs ?? 0) - (reasoningMs ?? 0),
    outsideMs: otherMs,
    beforeStepMs, afterStepMs,
    remainingGapMs: beforeStepMs !== undefined && afterStepMs !== undefined ? otherMs - beforeStepMs - afterStepMs : undefined,
    missing,
  }
}

export function timelineTickInterval(visibleDurationMs: number, widthPx: number) {
  const rough = Math.max(1, visibleDurationMs / Math.max(1, widthPx / 88))
  const intervals = [
    1, 2, 5, 10, 20, 50, 100, 200, 500,
    1000, 2000, 5000, 10_000, 15_000, 30_000,
    60_000, 120_000, 180_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000,
  ]
  return intervals.find((interval) => interval >= rough) ?? Math.ceil(rough / 3_600_000) * 3_600_000
}
