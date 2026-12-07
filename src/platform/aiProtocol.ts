const defaultContextTokens = 65_536

export const providerPresets = {
  deepseek: { label: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', contextTokens: defaultContextTokens },
  glm: { label: 'GLM', url: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7', contextTokens: defaultContextTokens },
  kimi: { label: 'Kimi', url: 'https://api.kimi.com/coding/v1', model: 'k3', contextTokens: 1_000_000 },
  custom: { label: '自定义 URL', url: '', model: '', contextTokens: defaultContextTokens },
} as const

export type ProviderKind = keyof typeof providerPresets
export interface ProviderDraft {
  kind: ProviderKind
  url: string
  model: string
  contextTokens: number
  apiKey?: string
  allowInsecureHttp?: boolean
  providerId?: string
  providerRevision?: string
}
export type AiProvider = Omit<ProviderDraft, 'apiKey' | 'providerId' | 'providerRevision'> & { id: string; revision: string }

export function isLoopbackModelHost(host: string) {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
}

export function isRemoteHttpModelUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' && !isLoopbackModelHost(url.hostname)
  } catch { return false }
}

export interface AiLocation { id: string; step?: number; part?: string; pointer: string; offset?: number }
export interface AiSession { id: string; format: string; content: string; locations: AiLocation[] }
export interface AiMetric {
  id: string
  session: string
  kind: string
  unit: 'ms' | 'token' | 'count'
  source: string
  value: number | null
  baselineValue: number | null
  delta: number | null
  coverage?: { observed: number; total: number }
}
export interface AiInput { schemaVersion: 2; baseline: string; taskGoal?: string; sessions: AiSession[]; metrics: AiMetric[] }
export interface AiRecommendation {
  priority: 'high' | 'medium' | 'low'
  title: string
  finding: string
  impact: string
  action: string
  evidenceIds: string[]
}
export interface AiReport {
  summary: { text: string; evidenceIds: string[] }
  recommendations: AiRecommendation[]
  limitations: string[]
}
export interface AiCoverage {
  segmented: boolean
  total: number
  completed: number
  missing: string[]
  checked: string[]
}
export type AiRunUpdate =
  | { type: 'progress'; phase: 'read' | 'compare'; completed: number; total: number }
  | { type: 'log'; level: 'info' | 'warning'; message: string }
export type AiEvent = AiRunUpdate
  | { type: 'report'; report: AiReport; coverage: AiCoverage }
  | { type: 'error'; error: string }

export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function isProviderKind(value: unknown): value is ProviderKind {
  return typeof value === 'string' && Object.hasOwn(providerPresets, value)
}

export function isAiProvider(value: unknown): value is AiProvider {
  return isObject(value) && isProviderKind(value.kind) && typeof value.id === 'string'
    && typeof value.revision === 'string' && typeof value.url === 'string' && typeof value.model === 'string' && typeof value.contextTokens === 'number'
    && (value.allowInsecureHttp === undefined || typeof value.allowInsecureHttp === 'boolean')
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

export function isAiReport(value: unknown): value is AiReport {
  if (!isObject(value) || !isObject(value.summary) || typeof value.summary.text !== 'string'
    || !strings(value.summary.evidenceIds) || !strings(value.limitations) || !Array.isArray(value.recommendations)) return false
  return value.recommendations.every((item: unknown) => isObject(item)
    && (item.priority === 'high' || item.priority === 'medium' || item.priority === 'low')
    && typeof item.title === 'string' && typeof item.finding === 'string' && typeof item.impact === 'string'
    && typeof item.action === 'string' && strings(item.evidenceIds))
}

export function isAiEvent(value: unknown): value is AiEvent {
  if (!isObject(value)) return false
  if (value.type === 'error') return typeof value.error === 'string'
  if (value.type === 'log') return (value.level === 'info' || value.level === 'warning') && typeof value.message === 'string'
  if (value.type === 'progress') return (value.phase === 'read' || value.phase === 'compare')
    && typeof value.completed === 'number' && typeof value.total === 'number'
  if (value.type !== 'report' || !isAiReport(value.report) || !isObject(value.coverage)) return false
  const { coverage } = value
  return typeof coverage.segmented === 'boolean' && typeof coverage.total === 'number'
    && typeof coverage.completed === 'number' && strings(coverage.missing) && strings(coverage.checked)
}

export const maxAiRequestBytes = 8 * 1024 * 1024
export const aiInputBudget = (contextTokens: number) => contextTokens - 6500
export const inputBytes = (input: unknown) => new TextEncoder().encode(JSON.stringify(input)).length
