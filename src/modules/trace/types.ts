import type { TraceStep, TraceStepGroup } from '@/domain/trace/types'

export interface TimelineStepEntry {
  group: TraceStepGroup
  steps: TraceStep[]
}

export interface TimelineFilter {
  tool?: string | null
  failedOnly: boolean
}
