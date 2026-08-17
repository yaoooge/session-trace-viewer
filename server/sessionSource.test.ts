import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { exportFromDatabase, isSessionId } from './sessionSource.js'

const temporaryDirectories: string[] = []

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true })
})

describe('session source', () => {
  it('accepts OpenCode session IDs', () => {
    expect(isSessionId('ses_029f1cd35ffeEbvxfD0dCmLeOQ')).toBe(true)
  })

  it('rejects values that could alter a database query', () => {
    expect(isSessionId("ses_x' OR 1=1 --")).toBe(false)
    expect(isSessionId('../opencode.db')).toBe(false)
  })

  it('reads session rows directly without sqlite CLI JSON serialization', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'session-trace-viewer-'))
    temporaryDirectories.push(directory)
    const databaseFile = join(directory, 'opencode.db')
    execFileSync('sqlite3', [databaseFile, `
      CREATE TABLE session (id TEXT PRIMARY KEY, model TEXT, time_created INTEGER, time_updated INTEGER);
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
      INSERT INTO session VALUES ('ses_large', '{"providerID":"test"}', 10, 20);
      INSERT INTO message VALUES ('msg_1', 'ses_large', 11, 12, '{"role":"assistant"}');
      INSERT INTO part VALUES (
        'prt_1', 'msg_1', 'ses_large', 11, 12,
        json_object('type', 'text', 'text', printf('%.*c', 2000000, 'x'))
      );
    `])

    const exported = await exportFromDatabase('ses_large', databaseFile)

    expect(exported.info).toMatchObject({ id: 'ses_large', model: { providerID: 'test' } })
    expect(exported.messages).toHaveLength(1)
    expect((exported.messages as Array<{ parts: Array<{ text: string }> }>)[0].parts[0].text).toHaveLength(2_000_000)
  })
})
