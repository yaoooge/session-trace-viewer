export interface SessionDatabaseSource {
  path?: string
}

interface SessionSummary {
  id: string
  title: string | null
  directory?: string | null
  updatedAt: number | null
}

export type SessionListCursor = Pick<SessionSummary, 'id' | 'updatedAt'>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSessionSummary(value: unknown): value is SessionSummary {
  return isRecord(value) && typeof value.id === 'string'
    && (typeof value.title === 'string' || value.title === null)
    && (value.directory === undefined || typeof value.directory === 'string' || value.directory === null)
    && (typeof value.updatedAt === 'number' || value.updatedAt === null)
}

function isSessionListCursor(value: unknown): value is SessionListCursor {
  return isRecord(value) && typeof value.id === 'string' && !!value.id
    && (value.updatedAt === null || typeof value.updatedAt === 'number' && Number.isSafeInteger(value.updatedAt))
}

async function requestSession(endpoint: string, body?: object, signal?: AbortSignal) {
  const options: RequestInit = { signal, cache: 'no-store' }
  if (body) {
    options.method = 'POST'
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(body)
  }

  const response = await fetch(`/api/sessions/${endpoint}`, options).catch((cause: unknown) => {
    if (signal?.aborted) throw cause
    throw new Error('无法连接本地 Session 服务，请确认通过 npm run dev 或 npm start 启动 Viewer。')
  })
  const payload: unknown = await response.json().catch(() => undefined)
  if (!response.ok) {
    throw new Error(isRecord(payload) && typeof payload.error === 'string'
      ? payload.error
      : `读取 Session 失败（${response.status}）`)
  }
  if (!isRecord(payload)) throw new Error('本地 Session 服务未返回有效数据。')
  return payload
}

export async function fetchSessionById(sessionId: string, database?: SessionDatabaseSource) {
  const normalized = sessionId.trim()
  if (!/^ses_[A-Za-z0-9]+$/.test(normalized)) {
    throw new Error('Session ID 格式无效，应类似 ses_xxx')
  }

  const payload = await requestSession(
    encodeURIComponent(normalized),
    database && { databasePath: database.path },
  )
  const databasePath = isRecord(payload._viewer) ? payload._viewer.database : undefined
  return { content: JSON.stringify(payload), databasePath: typeof databasePath === 'string' ? databasePath : undefined }
}

export async function searchDatabaseSessions(database: SessionDatabaseSource, query: string, signal: AbortSignal, cursor?: SessionListCursor) {
  const { databasePath, sessions, nextCursor } = await requestSession('search', { databasePath: database.path, query, cursor }, signal)
  if (typeof databasePath !== 'string' || !Array.isArray(sessions) || !sessions.every(isSessionSummary)
    || (nextCursor !== undefined && !isSessionListCursor(nextCursor))) {
    throw new Error('本地 Session 服务未返回有效数据。')
  }
  return { databasePath, sessions, nextCursor }
}
