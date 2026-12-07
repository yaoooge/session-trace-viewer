import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportFromDatabase, getSession, isSessionId, listDatabaseSessions, SessionDatabaseError, SessionNotFoundError } from '../../../server/sessionSource.js'

const temporaryDirectories: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true })
})

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'session-trace-viewer-'))
  temporaryDirectories.push(directory)
  return directory
}

function createDatabase(databaseFile: string, rows: string) {
  execFileSync('sqlite3', [databaseFile, `
    CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT, model TEXT, time_created INTEGER, time_updated INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
    ${rows}
  `])
}

describe('session source', () => {
  it('accepts OpenCode session IDs', () => {
    expect(isSessionId('ses_029f1cd35ffeEbvxfD0dCmLeOQ')).toBe(true)
  })

  it('rejects values that could alter a database query', () => {
    expect(isSessionId("ses_x' OR 1=1 --")).toBe(false)
    expect(isSessionId('../opencode.db')).toBe(false)
  })

  it('reads session rows directly without sqlite CLI JSON serialization', async () => {
    const databaseFile = join(temporaryDirectory(), 'opencode.db')
    createDatabase(databaseFile, `
      INSERT INTO session VALUES ('ses_large', 'Large', '{"providerID":"test"}', 10, 20);
      INSERT INTO message VALUES ('msg_1', 'ses_large', 11, 12, '{"role":"assistant"}');
      INSERT INTO part VALUES (
        'prt_1', 'msg_1', 'ses_large', 11, 12,
        json_object('type', 'text', 'text', printf('%.*c', 2000000, 'x'))
      );
    `)

    const exported = await exportFromDatabase('ses_large', databaseFile)

    expect(exported.info).toMatchObject({ id: 'ses_large', model: { providerID: 'test' } })
    expect(exported.messages).toHaveLength(1)
    expect((exported.messages as Array<{ parts: Array<{ text: string }> }>)[0].parts[0].text).toHaveLength(2_000_000)
  })

  it('lists and opens sessions from the selected database even when the configured database has the same ID', async () => {
    const directory = temporaryDirectory()
    const defaultDb = join(directory, 'default.db')
    const customDb = join(directory, 'OpenCode backup.db')
    createDatabase(defaultDb, "INSERT INTO session VALUES ('ses_shared', 'Default session', null, 10, 20);")
    createDatabase(customDb, `
      INSERT INTO session VALUES ('ses_shared', '自定义 Restore', null, 10, 40);
      INSERT INTO session VALUES ('ses_older', '自定义 Old', null, 10, 30);
      INSERT INTO session VALUES ('ses_literal', '100% complete', null, 10, 50);
      INSERT INTO message VALUES ('msg_1', 'ses_shared', 11, 12, '{"role":"assistant"}');
      INSERT INTO part VALUES ('prt_1', 'msg_1', 'ses_shared', 11, 12, '{"type":"text","text":"From the backup"}');
    `)
    vi.stubEnv('OPENCODE_DB_PATH', defaultDb)

    expect(listDatabaseSessions().sessions).toMatchObject([{ id: 'ses_shared', title: 'Default session', directory: null }])
    expect(listDatabaseSessions(customDb, '自定义').sessions.map(({ id }) => id)).toEqual(['ses_shared', 'ses_older'])
    expect(listDatabaseSessions(customDb, 'RESTORE').sessions).toHaveLength(1)
    expect(listDatabaseSessions(customDb, 'ses_older').sessions).toHaveLength(1)
    expect(listDatabaseSessions(customDb, '%').sessions).toMatchObject([{ id: 'ses_literal' }])
    const result = await getSession('ses_shared', { path: customDb })
    expect(result).toMatchObject({
      info: { title: '自定义 Restore' },
      messages: [{ parts: [{ text: 'From the backup' }] }],
      _viewer: { database: realpathSync(customDb), source: 'opencode-sqlite' },
    })
    await expect(getSession('ses_older', {})).rejects.toBeInstanceOf(SessionNotFoundError)
    expect(() => listDatabaseSessions(join(directory, 'missing.db'))).toThrow(SessionDatabaseError)
  })

  it('pages recent and searched sessions through tied and missing timestamps', () => {
    const databaseFile = join(temporaryDirectory(), 'pagination.db')
    createDatabase(databaseFile, `
      WITH RECURSIVE ids(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM ids WHERE value < 65)
      INSERT INTO session
      SELECT printf('ses_%03d', value), CASE WHEN value <= 62 THEN 'Matched history' ELSE 'Other' END,
        null, 10, CASE WHEN value <= 35 THEN 20 ELSE null END FROM ids;
      ALTER TABLE session ADD COLUMN directory TEXT;
      UPDATE session SET directory = '/workspaces/Viewer_%' WHERE id <= 'ses_062';
      UPDATE session SET directory = '   ' WHERE id = 'ses_064';
    `)

    for (const [query, end] of [['', 65], ['matched', 62], ['viewer_%', 62]] as const) {
      const first = listDatabaseSessions(databaseFile, query)
      expect(first.sessions).toHaveLength(30)
      expect(first.sessions[0].directory).toBe('/workspaces/Viewer_%')
      expect(first.nextCursor).toEqual({ id: 'ses_030', updatedAt: 20 })
      const second = listDatabaseSessions(databaseFile, query, first.nextCursor)
      expect(second.nextCursor).toEqual({ id: 'ses_060', updatedAt: null })
      const last = listDatabaseSessions(databaseFile, query, second.nextCursor)
      expect(last.nextCursor).toBeUndefined()
      expect(last.hasMore).toBe(false)
      const ids = [...first.sessions, ...second.sessions, ...last.sessions].map(({ id }) => id)
      expect(ids).toEqual(Array.from({ length: end }, (_, index) => `ses_${String(index + 1).padStart(3, '0')}`))
    }
    expect(listDatabaseSessions(databaseFile, 'ses_064').sessions).toMatchObject([{ directory: null }])
    expect(listDatabaseSessions(databaseFile, 'viewerA').sessions).toEqual([])
  })

  it('falls back to SQLite when the OpenCode export contains metadata but no messages', async () => {
    const directory = temporaryDirectory()
    const dataDirectory = join(directory, 'opencode')
    mkdirSync(dataDirectory)
    createDatabase(join(dataDirectory, 'opencode.db'), `
      INSERT INTO session VALUES ('ses_fallback', 'From SQLite', null, 10, 20);
      INSERT INTO message VALUES ('msg_1', 'ses_fallback', 11, 12, '{"role":"user"}');
      INSERT INTO part VALUES ('prt_1', 'msg_1', 'ses_fallback', 11, 12, '{"type":"text","text":"Restored"}');
    `)
    const binDirectory = join(directory, 'bin')
    mkdirSync(binDirectory)
    writeFileSync(join(binDirectory, 'opencode'), '#!/bin/sh\nprintf \'%s\' \'{"info":{"id":"ses_fallback"},"messages":[]}\'\n', { mode: 0o755 })
    vi.stubEnv('PATH', binDirectory)
    vi.stubEnv('XDG_DATA_HOME', directory)
    vi.stubEnv('OPENCODE_DB_PATH', undefined)

    await expect(getSession('ses_fallback')).resolves.toMatchObject({
      messages: [{ parts: [{ text: 'Restored' }] }],
      _viewer: { source: 'opencode-sqlite', exportFallback: true },
    })
  })
})
