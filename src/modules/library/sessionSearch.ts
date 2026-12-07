import type { StoredSession } from './types'

export function matchesSessionSearch(session: StoredSession, query: string): boolean {
  return [session.title, session.fileName, session.id, session.directory].some((value) => value?.toLowerCase().includes(query))
}
