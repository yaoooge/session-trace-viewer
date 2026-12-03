import type { StoredSession, StoredSessionGroup } from './types'

const DB_NAME = 'session-trace-viewer'
const DB_VERSION = 2
const SESSIONS = 'sessions'
const GROUPS = 'sessionGroups'

function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function openDatabase() {
  const request = indexedDB.open(DB_NAME, DB_VERSION)
  request.onupgradeneeded = () => {
    const database = request.result
    if (!database.objectStoreNames.contains(SESSIONS)) {
      database.createObjectStore(SESSIONS, { keyPath: 'id' }).createIndex('uploadedAt', 'uploadedAt')
    }
    if (!database.objectStoreNames.contains(GROUPS)) {
      database.createObjectStore(GROUPS, { keyPath: 'id' })
    }
  }
  return readRequest(request)
}

async function transact<T>(stores: string[], mode: IDBTransactionMode, action: (transaction: IDBTransaction) => Promise<T>): Promise<T> {
  const database = await openDatabase()
  database.onversionchange = () => database.close()
  try {
    const transaction = database.transaction(stores, mode)
    const completed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error('本地数据库操作已取消。'))
    })
    const result = action(transaction).catch((error: unknown) => {
      try {
        transaction.abort()
      } catch {
        // An unsuccessful request may already have aborted the transaction.
      }
      throw error
    })
    const [value] = await Promise.all([result, completed])
    return value
  } finally {
    database.close()
  }
}

function withMembers(group: StoredSessionGroup, ids: string[]): StoredSessionGroup {
  return {
    ...group,
    sessionIds: ids,
    baselineId: group.baselineId && ids.includes(group.baselineId) ? group.baselineId : ids[0],
  }
}

async function readGroup(store: IDBObjectStore, id: string): Promise<StoredSessionGroup> {
  const group: StoredSessionGroup | undefined = await readRequest(store.get(id))
  if (!group) throw new Error('分组已删除，请重新选择。')
  return group
}

async function addSessions(transaction: IDBTransaction, group: StoredSessionGroup, ids: readonly string[]) {
  const sessions = transaction.objectStore(SESSIONS)
  const existing = new Set(group.sessionIds)
  const additions = [...new Set(ids)].filter((id) => !existing.has(id))
  const keys = await Promise.all(additions.map((id) => readRequest(sessions.getKey(id))))
  if (keys.some((key) => key === undefined)) throw new Error('所选会话已从历史移除，请重新选择。')
  return withMembers(group, [...group.sessionIds, ...additions])
}

export function listStoredSessions(): Promise<StoredSession[]> {
  return transact([SESSIONS], 'readonly', async (transaction) => {
    const sessions: StoredSession[] = await readRequest(transaction.objectStore(SESSIONS).getAll())
    return sessions.sort((a, b) => b.uploadedAt - a.uploadedAt)
  })
}

export function listStoredGroups(): Promise<StoredSessionGroup[]> {
  return transact([GROUPS], 'readonly', async (transaction) => {
    const groups: StoredSessionGroup[] = await readRequest(transaction.objectStore(GROUPS).getAll())
    return groups.sort((a, b) => b.createdAt - a.createdAt)
  })
}

export function saveStoredSession(session: StoredSession, groupId?: string): Promise<void> {
  return transact(groupId ? [SESSIONS, GROUPS] : [SESSIONS], 'readwrite', async (transaction) => {
    await readRequest(transaction.objectStore(SESSIONS).put(session))
    if (!groupId) return
    const groups = transaction.objectStore(GROUPS)
    const group = await readGroup(groups, groupId)
    if (!group.sessionIds.includes(session.id)) {
      await readRequest(groups.put(withMembers(group, [...group.sessionIds, session.id])))
    }
  })
}

export function renameStoredSession(id: string, title: string): Promise<void> {
  return transact([SESSIONS], 'readwrite', async (transaction) => {
    const store = transaction.objectStore(SESSIONS)
    const session: StoredSession | undefined = await readRequest(store.get(id))
    if (!session) throw new Error('会话已从历史移除。')
    await readRequest(store.put({ ...session, title }))
  })
}

export function deleteStoredSession(id: string): Promise<void> {
  return transact([SESSIONS, GROUPS], 'readwrite', async (transaction) => {
    await readRequest(transaction.objectStore(SESSIONS).delete(id))
    const groups = transaction.objectStore(GROUPS)
    const records: StoredSessionGroup[] = await readRequest(groups.getAll())
    await Promise.all(records.filter((group) => group.sessionIds.includes(id))
      .map((group) => readRequest(groups.put(withMembers(group, group.sessionIds.filter((member) => member !== id))))))
  })
}

export function createStoredGroup(name: string, description: string, sessionIds: readonly string[]): Promise<StoredSessionGroup> {
  return transact([SESSIONS, GROUPS], 'readwrite', async (transaction) => {
    const group = await addSessions(transaction, {
      id: crypto.randomUUID(), name, description, sessionIds: [], createdAt: Date.now(),
    }, sessionIds)
    await readRequest(transaction.objectStore(GROUPS).add(group))
    return group
  })
}

export function addStoredGroupSessions(groupId: string, sessionIds: readonly string[], restore?: {
  index: number
  baseline?: string
  fallback?: string
}): Promise<StoredSessionGroup> {
  return transact([SESSIONS, GROUPS], 'readwrite', async (transaction) => {
    const groups = transaction.objectStore(GROUPS)
    const previous = await readGroup(groups, groupId)
    let group = await addSessions(transaction, previous, sessionIds)
    if (restore && group.sessionIds.length > previous.sessionIds.length) {
      const ids = [...previous.sessionIds]
      ids.splice(restore.index, 0, ...group.sessionIds.slice(previous.sessionIds.length))
      const baselineId = previous.baselineId === restore.fallback ? restore.baseline : previous.baselineId
      group = withMembers({ ...group, baselineId }, ids)
    }
    await readRequest(groups.put(group))
    return group
  })
}

export function updateStoredGroup(groupId: string, update: (group: StoredSessionGroup) => StoredSessionGroup): Promise<StoredSessionGroup> {
  return transact([GROUPS], 'readwrite', async (transaction) => {
    const groups = transaction.objectStore(GROUPS)
    const revised = update(await readGroup(groups, groupId))
    const group = withMembers(revised, revised.sessionIds)
    await readRequest(groups.put(group))
    return group
  })
}

export function deleteStoredGroup(id: string): Promise<void> {
  return transact([GROUPS], 'readwrite', async (transaction) => {
    await readRequest(transaction.objectStore(GROUPS).delete(id))
  })
}
