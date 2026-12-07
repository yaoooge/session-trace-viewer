import type { SessionTrace } from '@/domain/trace/types'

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
  directory?: string
  databasePath?: string
}

export function isDatabaseSession(session: StoredSession): boolean {
  return session.id.startsWith('ses_')
}
