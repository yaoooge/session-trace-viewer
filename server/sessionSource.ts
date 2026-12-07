import { execFile } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const requireRuntimeModule = createRequire(import.meta.url)
const MAX_OUTPUT = 256 * 1024 * 1024

type JsonRecord = Record<string, unknown>

interface DatabaseRow {
  id: string
  time_created: number
  time_updated: number
  data: string
  message_id?: string
  [key: string]: unknown
}

export class SessionNotFoundError extends Error {}
export class SessionDatabaseError extends Error {}

export function isSessionId(value: string): boolean {
  return /^ses_[A-Za-z0-9]+$/.test(value)
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function parseRecord(value: string): JsonRecord {
  return asRecord(JSON.parse(value))
}

async function run(command: string, args: string[]) {
  return execFileAsync(command, args, {
    encoding: 'utf8',
    maxBuffer: MAX_OUTPUT,
    timeout: 20_000,
  })
}

async function exportWithOpenCode(sessionId: string): Promise<JsonRecord> {
  const { stdout } = await run('opencode', ['export', sessionId])
  const exported = asRecord(JSON.parse(stdout))
  const messages = exported.messages
  if (asRecord(exported.info).id !== sessionId || !Array.isArray(messages) || !messages.some(hasMessageContent)) {
    throw new Error('OpenCode returned an invalid or empty export')
  }
  return { ...exported, _viewer: { source: 'opencode-export' } }
}

function hasMessageContent(value: unknown): boolean {
  const message = asRecord(value)
  const parts = message.parts ?? message.part
  const info = asRecord(message.info ?? message.data ?? message)
  return (Array.isArray(parts) && parts.some((part) => Object.keys(asRecord(part)).length > 0))
    || [info.content, info.text].some((content) => typeof content === 'string' && !!content.trim())
}

function databasePath(): string {
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share')
  return process.env.OPENCODE_DB_PATH || join(dataHome, 'opencode', 'opencode.db')
}

function resolveDatabasePath(path?: string): string {
  if (!path) return resolve(databasePath())
  const absolute = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  if (!isAbsolute(absolute)) throw new TypeError('请输入 SQLite 数据库的绝对路径或以 ~/ 开头的路径。')
  return absolute
}

function withDatabase<T>(path: string, read: (database: DatabaseSync, databaseFile: string) => T): T {
  let databaseFile: string
  try {
    databaseFile = realpathSync(path)
    if (!statSync(databaseFile).isFile()) throw new Error()
  } catch {
    throw new SessionDatabaseError(`无法读取 OpenCode 数据库：${path}。请确认路径指向可读取的数据库文件。`)
  }

  // createRequire keeps older Vite/Vitest resolvers from rewriting the newer
  // Node built-in specifier to a nonexistent `sqlite` npm package.
  const { DatabaseSync } = requireRuntimeModule('node:sqlite') as typeof import('node:sqlite')
  try {
    const database = new DatabaseSync(databaseFile, { readOnly: true })
    try {
      return read(database, databaseFile)
    } finally {
      database.close()
    }
  } catch (error) {
    if (error instanceof SessionNotFoundError) throw error
    if (error instanceof Error && /not a database|no such (table|column)/i.test(error.message)) {
      throw new SessionDatabaseError(`文件不是可用的 OpenCode SQLite 数据库：${databaseFile}`)
    }
    throw error
  }
}

function queryRows<T>(database: DatabaseSync, sql: string, ...params: SQLInputValue[]): T[] {
  return database.prepare(sql).all(...params) as T[]
}

export async function exportFromDatabase(sessionId: string, databaseFile = resolveDatabasePath()): Promise<JsonRecord> {
  return withDatabase(databaseFile, (database, resolvedFile) => {
    const sessions = queryRows<JsonRecord>(database, 'SELECT * FROM session WHERE id=? LIMIT 1;', sessionId)
    const session = sessions[0]
    if (!session) throw new SessionNotFoundError(`所选数据库中找不到 Session：${sessionId}`)

    const messageRows = queryRows<DatabaseRow>(
      database,
      'SELECT id, time_created, time_updated, data FROM message WHERE session_id=? ORDER BY time_created, id;',
      sessionId,
    )
    const partRows = queryRows<DatabaseRow>(
      database,
      'SELECT id, message_id, time_created, time_updated, data FROM part WHERE session_id=? ORDER BY time_created, id;',
      sessionId,
    )

    const partsByMessage = new Map<string, JsonRecord[]>()
    for (const row of partRows) {
      const part = {
        id: row.id,
        ...parseRecord(row.data),
        time_created: row.time_created,
        time_updated: row.time_updated,
      }
      const parts = partsByMessage.get(row.message_id ?? '') ?? []
      parts.push(part)
      partsByMessage.set(row.message_id ?? '', parts)
    }

    const messages = messageRows.map((row) => ({
      info: {
        id: row.id,
        sessionID: sessionId,
        ...parseRecord(row.data),
        time_created: row.time_created,
        time_updated: row.time_updated,
      },
      parts: partsByMessage.get(row.id) ?? [],
    }))

    const model = typeof session.model === 'string' && session.model.startsWith('{')
      ? parseRecord(session.model)
      : session.model

    return {
      info: {
        ...session,
        model,
        time: { created: session.time_created, updated: session.time_updated },
      },
      messages,
      _viewer: {
        source: 'opencode-sqlite',
        database: resolvedFile,
      },
    }
  })
}

interface SessionSummary {
  id: string
  title: string | null
  directory: string | null
  updatedAt: number | null
}

export type SessionListCursor = Pick<SessionSummary, 'id' | 'updatedAt'>

export function listDatabaseSessions(path?: string, query = '', cursor?: SessionListCursor) {
  return withDatabase(resolveDatabasePath(path), (database, databaseFile) => {
    const limit = 30
    const hasDirectory = database.prepare("SELECT 1 FROM pragma_table_info('session') WHERE name = 'directory'").get()
    const directory = hasDirectory ? 'CASE WHEN length(trim(directory)) > 0 THEN directory END' : 'NULL'
    const after = cursor ? `AND (
      (? IS NOT NULL AND (time_updated < ? OR time_updated IS NULL))
      OR (time_updated IS ? AND id > ?)
    )` : ''
    const bindings = cursor ? [cursor.updatedAt, cursor.updatedAt, cursor.updatedAt, cursor.id] : []
    const sessions = queryRows<SessionSummary>(database, `
      SELECT id, title, ${directory} AS directory, time_updated AS updatedAt
      FROM session
      WHERE (instr(lower(id), lower(?1)) > 0
        OR instr(lower(coalesce(title, '')), lower(?1)) > 0
        OR instr(lower(coalesce(${directory}, '')), lower(?1)) > 0)
      ${after}
      ORDER BY time_updated DESC, id
      LIMIT ?;
    `, query, ...bindings, limit + 1)
    const last = sessions[limit - 1]
    const nextCursor = sessions.length > limit ? { id: last.id, updatedAt: last.updatedAt } : undefined
    return { databasePath: databaseFile, sessions: sessions.slice(0, limit), hasMore: nextCursor !== undefined, nextCursor }
  })
}

export async function getSession(sessionId: string, database?: { path?: string }): Promise<JsonRecord> {
  if (!isSessionId(sessionId)) throw new TypeError('Session ID 格式无效，应类似 ses_xxx')
  if (database || process.env.OPENCODE_DB_PATH) return exportFromDatabase(sessionId, resolveDatabasePath(database?.path))
  try {
    return await exportWithOpenCode(sessionId)
  } catch {
    const exported = await exportFromDatabase(sessionId)
    return { ...exported, _viewer: { ...asRecord(exported._viewer), exportFallback: true } }
  }
}
