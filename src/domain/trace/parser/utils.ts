import type { StepType } from '../types'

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

export function buildSearchText(parts: unknown[]): string {
  return parts.map(compactText).join('\n').toLowerCase()
}
