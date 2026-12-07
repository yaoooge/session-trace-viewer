import { computed, onMounted, ref, type Ref } from 'vue'
import { parseSession, parseSessionFile, serializeSessionArchive } from '@/domain/trace/parser/sessionParser'
import { asRecord } from '@/domain/trace/values'
import { countTraceSteps } from '@/domain/trace/stepGroups'
import type { SessionTrace } from '@/domain/trace/types'
import { fetchSessionById, type SessionDatabaseSource } from '@/platform/openCodeSessionClient'
import SessionGroupDialog from './components/SessionGroupDialog.vue'
import { addStoredGroupSessions, createStoredGroup, deleteStoredGroup, deleteStoredSession, listStoredGroups, listStoredSessions, renameStoredSession, saveStoredSession, updateStoredGroup } from './sessionStore'
import { isDatabaseSession, type StoredSession, type StoredSessionGroup } from './types'

interface LibraryNavigation {
  activeGroupId: Readonly<Ref<string | undefined>>
  openTrace: (trace: SessionTrace, id: string) => void
  showGroups: (id?: string) => Promise<void>
  renamed: (id: string, title: string) => void
  removed: (id: string) => Promise<void>
}

export function useSessionLibrary(navigation: LibraryNavigation) {
  const { activeGroupId } = navigation
  const error = ref('')
  const importOpen = ref(false)
  const historyLoading = ref(true)
  const loading = ref(false)
  const sessionIdLoading = ref(false)
  const sessionIdError = ref('')
  const storedSessions = ref<StoredSession[]>([])
  const groups = ref<StoredSessionGroup[]>([])
  const groupsLoading = ref(true)
  const groupListError = ref('')
  const activeGroup = computed(() => groups.value.find(({ id }) => id === activeGroupId.value))
  const importGroupId = ref<string>()
  const importGroup = computed(() => groups.value.find(({ id }) => id === importGroupId.value))
  const historySelection = ref<string[]>([])
  const groupBusy = ref(false)
  const groupDialog = ref<InstanceType<typeof SessionGroupDialog>>()
  const groupDialogMode = ref<'create' | 'edit' | 'choose' | 'delete'>()
  const groupDialogError = ref('')
  const groupSelection = ref<string[]>([])
  const groupImportError = ref('')
  const removedMember = ref<{ groupId: string; session: StoredSession; index: number; baseline?: string; fallback?: string }>()
  const removeDialog = ref<HTMLDialogElement>()
  const pendingRemoval = ref<StoredSession>()
  const removing = ref(false)
  const importedPaths = computed(() => storedSessions.value.flatMap(({ id, databasePath }) =>
    databasePath && id.includes(':') ? [databasePath] : [],
  ))
  const sessionsById = computed(() => new Map(storedSessions.value.map((session) => [session.id, session])))

  async function loadFile(file: File) {
    if (!file || loading.value || sessionIdLoading.value) return
    loading.value = true
    error.value = ''
    try {
      const content = await file.text()
      await loadContent(content, file.name, file.size)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      loading.value = false
    }
  }

  async function loadContent(content: string, fileName: string, size: number, preferredId?: string, databasePath?: string) {
    const groupId = importGroupId.value
    const source = parseSessionFile(content, fileName)
    const parsed = source.trace
    const id = preferredId ?? await contentId(source.content)
    const existing = sessionsById.value.get(id)
    if (existing?.title) parsed.title = existing.title
    await saveStoredSession({
      id,
      fileName: parsed.fileName,
      title: parsed.title,
      format: parsed.format,
      uploadedAt: Date.now(),
      size: source.content === content ? size : new Blob([source.content]).size,
      stepCount: countTraceSteps(parsed.steps),
      content: source.content,
      directory: parsed.metadata.directory,
      databasePath: databasePath ?? source.databasePath ?? existing?.databasePath,
    }, groupId)
    if (groupId) {
      const [sessions, updatedGroups] = await Promise.all([readSessions(), listStoredGroups()])
      storedSessions.value = sessions
      groups.value = updatedGroups
      importOpen.value = false
    } else {
      storedSessions.value = await readSessions()
      importOpen.value = false
      navigation.openTrace(parsed, id)
    }
  }

  async function loadSessionId(sessionId: string, database?: SessionDatabaseSource) {
    if (loading.value || sessionIdLoading.value) return
    sessionIdLoading.value = true
    error.value = ''
    sessionIdError.value = ''
    try {
      const { content, databasePath } = await fetchSessionById(sessionId, database)
      const customPath = database?.path ? databasePath ?? database.path : undefined
      const storedId = customPath ? `${sessionId}:${await contentId(customPath)}` : sessionId
      await loadContent(content, `${sessionId}.json`, new Blob([content]).size, storedId, databasePath ?? customPath)
    } catch (cause) {
      sessionIdError.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      sessionIdLoading.value = false
    }
  }

  async function contentId(content: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
    return [...new Uint8Array(digest)].slice(0, 12).map((value) => value.toString(16).padStart(2, '0')).join('')
  }

  function readStoredTrace(session: StoredSession) {
    try {
      const parsed = parseSession(session.content, session.fileName)
      parsed.title = session.title
      return parsed
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      return undefined
    }
  }

  function exportSession(session: StoredSession) {
    error.value = ''
    try {
      const archive = new Blob([serializeSessionArchive(session)], { type: 'application/json' })
      const link = document.createElement('a')
      const fileName = session.fileName.replace(/[\\/]/g, '_').replace(/\.(json|md|markdown)$/i, '')
      const url = URL.createObjectURL(archive)
      link.href = url
      link.download = `${fileName || 'session'}.session.json`
      try {
        link.click()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
      }
    } catch (cause) {
      error.value = `导出失败：${cause instanceof Error ? cause.message : String(cause)}`
    }
  }

  function updateGroupList(group: StoredSessionGroup) {
    const index = groups.value.findIndex(({ id }) => id === group.id)
    if (index < 0) groups.value.unshift(group)
    else groups.value[index] = group
  }

  function openGroupDialog(mode: 'create' | 'edit' | 'choose' | 'delete', ids: string[] = []) {
    groupSelection.value = ids
    groupDialogError.value = ''
    groupDialogMode.value = mode
  }

  async function closeGroupDialog() {
    await groupDialog.value?.close()
    groupDialogMode.value = undefined
  }

  async function runGroupAction(action: () => Promise<void>, errorMessage = error) {
    if (groupBusy.value) return
    groupBusy.value = true
    errorMessage.value = ''
    try {
      await action()
    } catch (cause) {
      errorMessage.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      groupBusy.value = false
    }
  }

  function saveGroup(name: string, description: string) {
    return runGroupAction(async () => {
      const editing = groupDialogMode.value === 'edit' ? activeGroup.value : undefined
      if (groups.value.some((group) => group.id !== editing?.id && group.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('已存在同名分组，请更换名称。')
      }
      const group = editing
        ? await updateStoredGroup(editing.id, (group) => ({ ...group, name, description }))
        : await createStoredGroup(name, description, groupSelection.value)
      updateGroupList(group)
      clearHistorySelection()
      await closeGroupDialog()
      if (!editing) await navigation.showGroups(group.id)
    }, groupDialogError)
  }

  function clearHistorySelection() {
    const used = new Set(groupSelection.value)
    historySelection.value = historySelection.value.filter((id) => !used.has(id))
  }

  function joinGroup(id: string) {
    return runGroupAction(async () => {
      const group = await addStoredGroupSessions(id, groupSelection.value)
      updateGroupList(group)
      clearHistorySelection()
      await closeGroupDialog()
      await navigation.showGroups(group.id)
    }, groupDialogError)
  }

  function deleteGroup() {
    const id = activeGroupId.value
    if (!id) return
    return runGroupAction(async () => {
      await deleteStoredGroup(id)
      groups.value = groups.value.filter((group) => group.id !== id)
      await closeGroupDialog()
      await navigation.showGroups()
    }, groupDialogError)
  }

  function addGroupMembers(ids: string[]) {
    const id = importGroupId.value
    if (!id) return
    return runGroupAction(async () => {
      updateGroupList(await addStoredGroupSessions(id, ids))
      importOpen.value = false
    }, groupImportError)
  }

  function setBaseline(id: string) {
    const groupId = activeGroupId.value
    if (!groupId) return
    return runGroupAction(async () => {
      updateGroupList(await updateStoredGroup(groupId, (group) => ({ ...group, baselineId: id })))
    })
  }

  function removeMember(id: string) {
    const group = activeGroup.value
    const session = sessionsById.value.get(id)
    if (!group || !session) return
    const index = group.sessionIds.indexOf(session.id)
    if (index < 0) return
    return runGroupAction(async () => {
      const updated = await updateStoredGroup(group.id, (stored) => ({
        ...stored, sessionIds: stored.sessionIds.filter((id) => id !== session.id),
      }))
      updateGroupList(updated)
      removedMember.value = { groupId: group.id, session, index, baseline: group.baselineId, fallback: updated.baselineId }
    })
  }

  function undoRemoveMember() {
    const removed = removedMember.value
    if (!removed || removed.groupId !== activeGroupId.value) return
    return runGroupAction(async () => {
      updateGroupList(await addStoredGroupSessions(removed.groupId, [removed.session.id], removed))
      removedMember.value = undefined
    })
  }

  async function renameStored(session: StoredSession, title: string) {
    const normalizedTitle = title.trim()
    if (!normalizedTitle || normalizedTitle === session.title) return
    await renameStoredSession(session.id, normalizedTitle)
    storedSessions.value = storedSessions.value.map((entry) =>
      entry.id === session.id ? { ...entry, title: normalizedTitle } : entry,
    )
    navigation.renamed(session.id, normalizedTitle)
  }

  async function renameFromHistory(session: StoredSession, title: string) {
    error.value = ''
    try {
      await renameStored(session, title)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
    }
  }

  function requestRemoval(session: StoredSession) {
    pendingRemoval.value = session
    removeDialog.value?.showModal()
  }

  async function removeStored() {
    const session = pendingRemoval.value
    if (!session || removing.value) return
    removing.value = true
    try {
      await deleteStoredSession(session.id)
      const [sessions, updatedGroups] = await Promise.all([readSessions(), listStoredGroups()])
      storedSessions.value = sessions
      groups.value = updatedGroups
      historySelection.value = historySelection.value.filter((id) => id !== session.id)
      if (removedMember.value?.session.id === session.id) removedMember.value = undefined
      removeDialog.value?.close()
      await navigation.removed(session.id)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      removeDialog.value?.close()
    } finally {
      removing.value = false
    }
  }

  function openImport(groupId?: string) {
    error.value = ''
    sessionIdError.value = ''
    groupImportError.value = ''
    importGroupId.value = groupId
    importOpen.value = true
  }

  function recoverDatabasePath(session: StoredSession): string | undefined {
    if (!isDatabaseSession(session)) return
    try {
      const data: unknown = JSON.parse(session.content)
      const path = asRecord(asRecord(data)?._viewer)?.database
      return typeof path === 'string' && path.trim() ? path : undefined
    } catch {
      return undefined
    }
  }

  async function readSessions() {
    const sessions = await listStoredSessions()
    const previous = sessionsById.value
    return sessions.map((session) => {
      const old = previous.get(session.id)
      const sameContent = old?.content === session.content ? old : undefined
      const databasePath = session.databasePath ?? (sameContent ? sameContent.databasePath : recoverDatabasePath(session))
      let directory = session.directory ?? sameContent?.directory
      let stepCount = sameContent?.stepCount ?? session.stepCount
      try {
        if (!sameContent) {
          const trace = parseSession(session.content, session.fileName)
          stepCount = countTraceSteps(trace.steps)
          directory ??= trace.metadata.directory
        }
      } catch {
        // An unreadable trace still belongs in history with its stored STEP count.
      }
      return stepCount === session.stepCount && databasePath === session.databasePath && directory === session.directory
        ? session
        : { ...session, stepCount, databasePath, directory }
    })
  }

  onMounted(async () => {
    void listStoredGroups().then((records) => {
      groups.value = records
    }).catch((cause: unknown) => {
      groupListError.value = cause instanceof Error ? cause.message : String(cause)
    }).finally(() => { groupsLoading.value = false })
    try {
      storedSessions.value = await readSessions()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      historyLoading.value = false
    }
  })

  return {
    activeGroup, groups, groupsLoading, groupListError, storedSessions, sessionsById, historyLoading,
    historySelection, error, importOpen, importGroup, importedPaths, loading, sessionIdLoading,
    sessionIdError, groupImportError, groupBusy, groupDialog, groupDialogMode, groupDialogError,
    groupSelection, removedMember, removeDialog, pendingRemoval, removing,
    openImport, loadFile, loadSessionId, readStoredTrace, exportSession, renameStored, renameFromHistory, requestRemoval,
    removeStored, openGroupDialog, closeGroupDialog, saveGroup, joinGroup, deleteGroup,
    addGroupMembers, setBaseline, removeMember, undoRemoveMember,
  }
}
