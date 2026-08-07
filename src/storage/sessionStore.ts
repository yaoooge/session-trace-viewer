import type { StoredSession } from '@/types'

const DB_NAME = 'session-trace-viewer'
const DB_VERSION = 1
const STORE_NAME = 'sessions'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onerror = () => reject(request.error ?? new Error('无法打开本地 session 数据库。'))
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('uploadedAt', 'uploadedAt')
      }
    }
    request.onsuccess = () => resolve(request.result)
  })
}

function transact<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, resolve: (value: T) => void, reject: (reason?: unknown) => void) => void): Promise<T> {
  return openDatabase().then((database) => new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode)
    const store = transaction.objectStore(STORE_NAME)
    transaction.oncomplete = () => database.close()
    transaction.onerror = () => reject(transaction.error ?? new Error('本地 session 数据库操作失败。'))
    action(store, resolve, reject)
  }))
}

export function listStoredSessions(): Promise<StoredSession[]> {
  return transact('readonly', (store, resolve, reject) => {
    const request = store.getAll()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve((request.result as StoredSession[]).sort((a, b) => b.uploadedAt - a.uploadedAt))
  })
}

export function saveStoredSession(session: StoredSession): Promise<void> {
  return transact('readwrite', (store, resolve, reject) => {
    const request = store.put(session)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve()
  })
}

export function deleteStoredSession(id: string): Promise<void> {
  return transact('readwrite', (store, resolve, reject) => {
    const request = store.delete(id)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve()
  })
}
