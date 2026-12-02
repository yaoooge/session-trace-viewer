export interface SessionDatabaseSource {
  path?: string
}

interface SessionSearchResult {
  databasePath: string
  sessions: Array<{ id: string; title: string | null; updatedAt: number }>
  hasMore: boolean
}

async function requestSession<T>(endpoint: string, body?: object, signal?: AbortSignal): Promise<T> {
  const options: RequestInit = { signal }
  if (body) {
    options.method = 'POST'
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(body)
  }

  const response = await fetch(`/api/sessions/${endpoint}`, options).catch(() => {
    throw new Error('无法连接本地 Session 服务，请确认通过 npm run dev 或 npm start 启动 Viewer。')
  })
  const payload = await response.json().catch(() => undefined)
  if (!response.ok) {
    throw new Error(typeof payload?.error === 'string' ? payload.error : `读取 Session 失败（${response.status}）`)
  }
  if (!payload || typeof payload !== 'object') throw new Error('本地 Session 服务未返回有效数据。')
  return payload as T
}

export async function fetchSessionById(sessionId: string, database?: SessionDatabaseSource) {
  const normalized = sessionId.trim()
  if (!/^ses_[A-Za-z0-9]+$/.test(normalized)) {
    throw new Error('Session ID 格式无效，应类似 ses_xxx')
  }

  const payload = await requestSession<{ _viewer?: { database?: string } }>(
    encodeURIComponent(normalized),
    database && { databasePath: database.path },
  )
  return { content: JSON.stringify(payload), databasePath: payload._viewer?.database }
}

export function searchDatabaseSessions(database: SessionDatabaseSource, query: string, signal: AbortSignal) {
  return requestSession<SessionSearchResult>('search', { databasePath: database.path, query }, signal)
}
