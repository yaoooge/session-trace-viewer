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

export interface TimelineStepEntry {
  group: TraceStepGroup
  steps: TraceStep[]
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

export interface FileDiffSummary {
  path: string
  additions: number
  deletions: number
  status?: string
}

export interface TraceChanges {
  additions: number
  deletions: number
  fileCount: number
  files?: FileDiffSummary[]
  source: 'session' | 'message'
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

export interface StepFilter {
  query: string
  types: StepType[]
  onlyFailed: boolean
}

export interface StoredSessionGroup {
  id: string
  name: string
  description: string
  sessionIds: string[]
  baselineId?: string
  createdAt: number
}

export interface StoredSession {
  id: string
  fileName: string
  title: string
  format: SessionTrace['format']
  uploadedAt: number
  size: number
  stepCount: number
  content: string
  databasePath?: string
}

export function isDatabaseSession(session: StoredSession): boolean {
  return session.id.startsWith('ses_')
}
