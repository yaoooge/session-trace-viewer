import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isAiProvider, type AiProvider } from '../../src/platform/aiProtocol.js'
import { AiError, type ModelConfig } from './model.js'

const requireRuntimeModule = createRequire(import.meta.url)

export type StoredModel = AiProvider & { apiKey?: string }

type ProviderPointer = Pick<AiProvider, 'id' | 'revision'>

function metadata(raw: unknown): AiProvider {
  const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : undefined
  if (!isAiProvider(value)) throw new AiError('本机模型配置文件无法读取。', 500)
  return value
}

function encryptionKey(directory: string) {
  const file = join(directory, 'models.key')
  if (!existsSync(file)) {
    const temporary = join(directory, `models-${randomUUID()}.tmp`)
    writeFileSync(temporary, randomBytes(32), { flag: 'wx', mode: 0o600 })
    try { linkSync(temporary, file) }
    catch (error) {
      if (!existsSync(file)) throw error
    } finally { rmSync(temporary, { force: true }) }
  }
  const key = readFileSync(file)
  if (key.length !== 32) throw new AiError('本机模型凭据密钥无法读取。', 500)
  return key
}

export function createProviderStore(directory = process.env.SESSION_TRACE_VIEWER_CONFIG_DIR
  || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'session-trace-viewer')) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, 'models.sqlite')
  closeSync(openSync(file, 'a', 0o600))
  const { DatabaseSync } = requireRuntimeModule('node:sqlite') as typeof import('node:sqlite')
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS model_configs (
      id TEXT PRIMARY KEY, revision TEXT NOT NULL, updated_at INTEGER NOT NULL,
      metadata TEXT NOT NULL, credential BLOB
    );`)
  let key: Buffer | undefined

  function credentialKey() {
    key ??= encryptionKey(directory)
    return key
  }

  function encrypt(apiKey: string, config: AiProvider) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', credentialKey(), nonce)
    cipher.setAAD(Buffer.from(`${config.id}\0${config.url}`))
    const encrypted = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted])
  }

  function decrypt(encrypted: Uint8Array, config: AiProvider) {
    try {
      // Read the key directly. A missing key must never be replaced while decrypting existing credentials.
      key ??= readFileSync(join(directory, 'models.key'))
      const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12))
      decipher.setAAD(Buffer.from(`${config.id}\0${config.url}`))
      decipher.setAuthTag(encrypted.subarray(12, 28))
      return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8')
    } catch { throw new AiError('无法解密模型凭据，请重新填写 API Key。', 500) }
  }

  function list() {
    return db.prepare('SELECT metadata FROM model_configs ORDER BY updated_at DESC, id').all().map((row) => metadata(row.metadata))
  }

  function get(id: string, withKey = false): StoredModel | undefined {
    const row = withKey
      ? db.prepare('SELECT metadata, credential FROM model_configs WHERE id = ?').get(id)
      : db.prepare('SELECT metadata FROM model_configs WHERE id = ?').get(id)
    if (!row) return undefined
    const config = metadata(row.metadata)
    return row.credential instanceof Uint8Array ? { ...config, apiKey: decrypt(row.credential, config) } : config
  }

  function save(model: ModelConfig, previous?: ProviderPointer): AiProvider {
    const { apiKey, ...display } = model
    const config = { ...display, id: previous?.id ?? randomUUID(), revision: randomUUID() }
    const encrypted = apiKey ? encrypt(apiKey, config) : null
    const encoded = JSON.stringify(config)
    if (previous) {
      const result = db.prepare('UPDATE model_configs SET revision = ?, updated_at = ?, metadata = ?, credential = ? WHERE id = ? AND revision = ?')
        .run(config.revision, Date.now(), encoded, encrypted, previous.id, previous.revision)
      if (!result.changes) throw new AiError('模型配置已更新，请重新选择后再保存。', 409)
    } else {
      db.prepare('INSERT INTO model_configs VALUES (?, ?, ?, ?, ?)').run(config.id, config.revision, Date.now(), encoded, encrypted)
    }
    return config
  }

  return { list, get, save, close: () => db.close() }
}
