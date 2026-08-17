import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
  if (!Object.keys(exported).length) throw new Error('OpenCode returned an empty export')
  return { ...exported, _viewer: { source: 'opencode-export' } }
}

function databasePath(): string {
  return process.env.OPENCODE_DB_PATH || join(homedir(), '.local', 'share', 'opencode', 'opencode.db')
}

function queryRows<T>(database: DatabaseSync, sql: string, ...params: SQLInputValue[]): T[] {
  return database.prepare(sql).all(...params) as T[]
}

export async function exportFromDatabase(
  sessionId: string,
  databaseFile = databasePath(),
): Promise<JsonRecord> {
  // createRequire keeps older Vite/Vitest resolvers from rewriting the newer
  // Node built-in specifier to a nonexistent `sqlite` npm package.
  const { DatabaseSync } = requireRuntimeModule('node:sqlite') as typeof import('node:sqlite')
  const database = new DatabaseSync(databaseFile, { readOnly: true })
  try {
    const sessions = queryRows<JsonRecord>(database, 'SELECT * FROM session WHERE id=? LIMIT 1;', sessionId)
    const session = sessions[0]
    if (!session) throw new SessionNotFoundError(`找不到 Session：${sessionId}`)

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
        database: databaseFile,
        exportFallback: true,
      },
    }
  } finally {
    database.close()
  }
}

export async function getSession(sessionId: string): Promise<JsonRecord> {
  if (!isSessionId(sessionId)) throw new TypeError('Session ID 格式无效，应类似 ses_xxx')
  try {
    return await exportWithOpenCode(sessionId)
  } catch {
    return exportFromDatabase(sessionId)
  }
}
