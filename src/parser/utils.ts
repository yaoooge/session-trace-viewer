import type { StepType, TokenUsage, TraceStep } from '@/types'

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

export function compactText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (value === undefined) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function normalizeStepType(value: string | undefined): StepType {
  const type = value?.trim().toLowerCase().replaceAll('_', '-')
  if (type === 'tool-call' || type === 'tool') return 'tool'
  if (type === 'message-chunk' || type === 'message') return 'message'
  if (type === 'reasoning') return 'reasoning'
  if (type === 'thought') return 'thought'
  if (type === 'plan') return 'plan'
  if (type === 'text') return 'text'
  if (type === 'user') return 'user'
  if (type === 'assistant') return 'assistant'
  if (type === 'step-start') return 'step-start'
  if (type === 'step-finish') return 'step-finish'
  return 'unknown'
}

export function sumTokens(usages: Array<TokenUsage | undefined>): TokenUsage {
  const reported = usages.filter((usage): usage is TokenUsage => usage?.source === 'reported')
  if (!reported.length) return { source: 'missing' }
  const sum = (key: keyof Omit<TokenUsage, 'source'>) => {
    const values = reported.map((usage) => usage[key]).filter((value): value is number => typeof value === 'number')
    return values.length ? values.reduce((total, value) => total + value, 0) : undefined
  }
  return {
    total: sum('total'),
    input: sum('input'),
    output: sum('output'),
    reasoning: sum('reasoning'),
    cacheRead: sum('cacheRead'),
    cacheWrite: sum('cacheWrite'),
    source: 'reported',
  }
}

export function sumStepDurations(steps: Array<Pick<TraceStep, 'durationMs'>>): number | undefined {
  const durations = steps
    .map((step) => step.durationMs)
    .filter((value): value is number => value !== undefined && Number.isFinite(value) && value >= 0)
  return durations.length ? durations.reduce((total, duration) => total + duration, 0) : undefined
}

export function stepTimeSpan(steps: Array<Pick<TraceStep, 'startMs' | 'endMs'>>): number | undefined {
  const starts = steps.map((step) => step.startMs).filter((value): value is number => value !== undefined && Number.isFinite(value))
  const ends = steps.map((step) => step.endMs).filter((value): value is number => value !== undefined && Number.isFinite(value))
  if (!starts.length || !ends.length) return undefined
  return Math.max(0, Math.max(...ends) - Math.min(...starts))
}

export function buildSearchText(parts: unknown[]): string {
  return parts.map(compactText).join('\n').toLowerCase()
}
