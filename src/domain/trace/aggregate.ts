import type { TokenUsage, TraceStep } from './types'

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
