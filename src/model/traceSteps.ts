import type { TraceStep } from '@/types'

export function isFailedStep(step: TraceStep): boolean {
  return /fail|error|reject/i.test(step.status ?? '')
}

export function toolKey(step: TraceStep): string | null {
  return step.toolName?.trim().toLowerCase() || null
}
