export type StepType =
  | 'user'
  | 'assistant'
  | 'thought'
  | 'reasoning'
  | 'message'
  | 'text'
  | 'tool'
  | 'plan'
  | 'step-start'
  | 'step-finish'
  | 'unknown'

export interface TokenUsage {
  total?: number
  input?: number
  output?: number
  reasoning?: number
  cacheRead?: number
  cacheWrite?: number
  source: 'reported' | 'estimated' | 'missing'
}

export interface TraceStep {
  id: string
  index: number
  type: StepType
  label: string
  title?: string
  status?: string
  kind?: string
  toolName?: string
  callId?: string
  sourceId?: string
  messageId?: string
  /** Provenance of a completed model request, for adjacent STEP comparisons. */
  request?: {
    model?: string
    provider?: string
    sessionId?: string
    turn: number
    createdMs?: number
    completedMs?: number
  }
  directory?: string
  exitCode?: number
  rawError?: unknown
  content: string
  rawInput?: unknown
  rawOutput?: unknown
  startMs?: number
  endMs?: number
  durationMs?: number
  tokens?: TokenUsage
  searchText: string
}

export interface TraceStepGroup {
  id: string
  index: number
  title: string
  steps: TraceStep[]
  startMs?: number
  endMs?: number
  durationMs?: number
  toolCount: number
  tokens: TokenUsage
}

export interface SessionMetadata {
  directory?: string
  startedAtMs?: number
  completedAt?: string
  model?: string
  provider?: string
  agent?: string
  durationMs?: number
  durationSource: 'reported' | 'derived' | 'step-sum' | 'wall-clock' | 'missing'
  durationStartMs?: number
  durationEndMs?: number
  userReplyTimesMs?: number[]
  reportedAssistantDurationMs?: number
  reportedAssistantTurnCount?: number
}

export type FileDiffContent = { patch: string } | { before: string; after: string }

export interface FileDiffSummary {
  path: string
  additions: number
  deletions: number
  status?: string
  diff?: FileDiffContent
}

export interface TraceChanges {
  additions: number
  deletions: number
  fileCount: number
  files?: FileDiffSummary[]
  source: 'session' | 'message'
  overridesZeroSummary?: boolean
}

export interface SessionTrace {
  fileName: string
  title: string
  format: 'harmonybot-markdown' | 'opencode-json' | 'generic-json'
  metadata: SessionMetadata
  steps: TraceStep[]
  tokens: TokenUsage
  changes?: TraceChanges
  warnings: string[]
}
