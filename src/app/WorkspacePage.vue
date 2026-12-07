<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { ChartNoAxesColumnIncreasing, ChevronRight, History, PanelsTopLeft, Settings2, Workflow } from 'lucide-vue-next'
import type { SessionTrace } from '@/domain/trace/types'
import { ImportDrawer, SessionGroupDialog, SessionGroups, SessionHistory, SessionRenameDialog, useSessionLibrary, type StoredSession } from '@/modules/library'
import { AiProviderDialog, SessionComparison, useSessionComparison, type AiStepEvidence } from '@/modules/comparison'
import { SessionTracePage, TraceDetailPanel, type TimelineFilter } from '@/modules/trace'
import { getAiProvider } from '@/platform/aiComparisonClient'
import type { AiProvider } from '@/platform/aiProtocol'

const section = ref<'history' | 'groups'>('history')
const activeGroupId = ref<string>()
const activeSessionId = ref<string>()
const trace = shallowRef<SessionTrace>()
const traceVisit = ref(0)
const tracePage = ref<InstanceType<typeof SessionTracePage>>()
const initialTimeline = shallowRef<TimelineFilter>()
const pendingRename = shallowRef<StoredSession>()
let renameOpener: HTMLButtonElement | undefined
const aiProvider = shallowRef<AiProvider>()
const openAiSettingsOnLoad = new URLSearchParams(window.location.search).get('ai-settings') === '1'
const aiSettingsOpen = ref(false)
const aiStep = shallowRef<AiStepEvidence>()
let aiStepOpener: HTMLElement | undefined
const aiProviderStorageKey = 'trace-viewer-ai-provider'

onMounted(async () => {
  const id = localStorage.getItem(aiProviderStorageKey) ?? sessionStorage.getItem(aiProviderStorageKey)
  if (id) {
    const restored = await getAiProvider(id).catch(() => undefined)
    if (!aiProvider.value) {
      if (restored) aiProvider.value = restored
      else if (localStorage.getItem(aiProviderStorageKey) === id) localStorage.removeItem(aiProviderStorageKey)
      sessionStorage.removeItem(aiProviderStorageKey)
    }
  }
  if (openAiSettingsOnLoad) aiSettingsOpen.value = true
})
watch(aiProvider, (provider) => { if (provider) localStorage.setItem(aiProviderStorageKey, provider.id) })

function openAiStep(evidence: AiStepEvidence, opener: HTMLElement) {
  aiStepOpener = opener
  aiStep.value = evidence
}

function closeAiStep() {
  aiStep.value = undefined
  aiStepOpener?.focus({ preventScroll: true })
  aiStepOpener = undefined
}

const {
  activeGroup, groups, groupsLoading, groupListError, storedSessions, sessionsById, historyLoading,
  historySelection, error, importOpen, importGroup, importedPaths, loading, sessionIdLoading,
  sessionIdError, groupImportError, groupBusy, groupDialog, groupDialogMode, groupDialogError,
  groupSelection, removedMember, removeDialog, pendingRemoval, removing,
  openImport, loadFile, loadSessionId, readStoredTrace, exportSession, renameStored, renameFromHistory, requestRemoval,
  removeStored, openGroupDialog, closeGroupDialog, saveGroup, joinGroup, deleteGroup,
  addGroupMembers, setBaseline, removeMember, undoRemoveMember,
} = useSessionLibrary({
  activeGroupId,
  openTrace: showTrace,
  showGroups: (id) => showWorkspace('groups', id),
  renamed(id, title) {
    if (activeSessionId.value === id && trace.value) trace.value = { ...trace.value, title }
  },
  async removed(id) {
    if (activeSessionId.value === id) await showWorkspace('history')
  },
})

const activeSession = computed(() => activeSessionId.value ? sessionsById.value.get(activeSessionId.value) : undefined)
const comparisonMembers = computed(() => (activeGroup.value?.sessionIds ?? []).flatMap((id) => {
  const session = sessionsById.value.get(id)
  return session ? [session] : []
}))
const {
  tab: comparisonTab, toolMetric: comparisonToolMetric,
  excludedIds: excludedComparisonIds, sessions: comparisonSessions,
} = useSessionComparison(activeGroupId, comparisonMembers)

function showTrace(parsed: SessionTrace, id: string, fromGroup = false, timeline?: TimelineFilter) {
  importOpen.value = false
  section.value = fromGroup ? 'groups' : 'history'
  if (!fromGroup) activeGroupId.value = undefined
  activeSessionId.value = id
  initialTimeline.value = timeline
  trace.value = parsed
  traceVisit.value++
  error.value = ''
}

function openStored(session: StoredSession, fromGroup = false, timeline?: TimelineFilter) {
  const parsed = readStoredTrace(session)
  if (parsed) showTrace(parsed, session.id, fromGroup, timeline)
}

function openComparedSession(id: string) {
  const session = sessionsById.value.get(id)
  if (session) openStored(session, true)
}

function openComparedTimeline(id: string, tool?: string | null, failedOnly = false) {
  const session = sessionsById.value.get(id)
  if (session) openStored(session, true, { tool, failedOnly })
}

async function showWorkspace(destination: 'history' | 'groups', groupId?: string) {
  section.value = destination
  activeGroupId.value = groupId
  trace.value = undefined
  activeSessionId.value = undefined
  error.value = ''
  await nextTick()
  const heading = destination === 'history' ? 'history-heading' : groupId ? 'session-comparison-heading' : 'groups-heading'
  document.getElementById(heading)?.focus({ preventScroll: true })
  window.scrollTo(0, 0)
}

function openComparison(id = activeGroupId.value) {
  if (id) return showWorkspace('groups', id)
}

function returnFromTrace() {
  if (section.value === 'groups' && activeGroup.value) return openComparison()
  return showWorkspace('history')
}

function exportActiveSession() {
  if (activeSession.value) exportSession(activeSession.value)
}

function requestActiveRename(opener: HTMLButtonElement) {
  if (!activeSession.value) return
  renameOpener = opener
  pendingRename.value = activeSession.value
}

function closeActiveRename() {
  pendingRename.value = undefined
  renameOpener?.focus({ preventScroll: true })
  renameOpener = undefined
}
</script>

<template>
  <div class="app-shell">
    <header class="app-header">
      <div class="brand-block">
        <div class="brand-mark"><Workflow :size="20" /></div>
        <h1>Session Trace Viewer</h1>
      </div>
      <nav class="workspace-crumbs" aria-label="当前位置">
        <PanelsTopLeft :size="14" /><span>工作区</span><ChevronRight :size="13" />
        <template v-if="section === 'groups' && activeGroup">
          <button type="button" @click="showWorkspace('groups')">分组对比</button><ChevronRight :size="13" />
          <template v-if="trace">
            <button type="button" @click="openComparison()">{{ activeGroup.name }}</button><ChevronRight :size="13" />
            <strong aria-current="page">{{ tracePage?.viewLabel ?? '会话概览' }}</strong>
          </template>
          <strong v-else aria-current="page">{{ activeGroup.name }}</strong>
        </template>
        <template v-else-if="trace">
          <button type="button" @click="showWorkspace('history')">历史会话</button><ChevronRight :size="13" />
          <strong aria-current="page">{{ tracePage?.viewLabel ?? '会话概览' }}</strong>
        </template>
        <strong v-else aria-current="page">{{ section === 'groups' ? '分组对比' : '历史会话' }}</strong>
      </nav>
      <div class="header-actions">
        <button class="button secondary ai-global-settings" type="button" @click="aiSettingsOpen = true"><Settings2 :size="15" /> 模型设置</button>
        <span class="local-badge"><i /> 本地</span>
      </div>
    </header>

    <aside class="session-library">
      <nav class="workspace-nav" aria-label="会话和分组">
        <button type="button" :aria-current="section === 'history' ? 'page' : undefined" @click="showWorkspace('history')"><History :size="17" /> 历史会话</button>
        <button type="button" :aria-current="section === 'groups' ? 'page' : undefined" @click="showWorkspace('groups')"><ChartNoAxesColumnIncreasing :size="17" /> 分组对比</button>
      </nav>
    </aside>

    <main class="workspace">
    <SessionHistory
      v-show="section === 'history' && !trace"
      v-model:selected-ids="historySelection"
      :sessions="storedSessions"
      :loading="historyLoading"
      :error="importOpen ? '' : error"
      @open="openStored($event)"
      @export="exportSession"
      @rename="renameFromHistory"
      @remove="requestRemoval"
      @add-to-group="openGroupDialog('choose', $event)"
      @import="openImport()"
    />
    <SessionGroups
      v-show="section === 'groups' && !activeGroup && !trace"
      :groups="groups"
      :loading="groupsLoading || historyLoading"
      :error="groupListError"
      @open="openComparison($event.id)"
      @create="openGroupDialog('create')"
    />
    <SessionComparison
      v-if="section === 'groups' && activeGroup && !trace"
      :key="activeGroup.id"
      v-model:tab="comparisonTab"
      v-model:tool-metric="comparisonToolMetric"
      v-model:excluded-ids="excludedComparisonIds"
      :group="activeGroup"
      :sessions="comparisonSessions"
      :error="error"
      :busy="groupBusy"
      :ai-provider="aiProvider"
      :removed-title="removedMember?.groupId === activeGroup.id ? removedMember.session.title : undefined"
      @add="openImport(activeGroup.id)"
      @edit="openGroupDialog('edit')"
      @remove="removeMember"
      @undo="undoRemoveMember"
      @baseline="setBaseline"
      @open-session="openComparedSession"
      @open-timeline="openComparedTimeline"
      @ai-settings="aiSettingsOpen = true"
      @ai-step="openAiStep"
    />

    <SessionTracePage
      v-else-if="trace"
      :key="traceVisit"
      ref="tracePage"
      :trace="trace"
      :initial-timeline="initialTimeline"
      :from-group="section === 'groups' && !!activeGroup"
      :is-stored="!!activeSession"
      :can-import="section === 'history'"
      :error="importOpen ? '' : error"
      @back="returnFromTrace"
      @export="exportActiveSession"
      @rename="requestActiveRename"
      @import="openImport()"
    />
    </main>

    <AiProviderDialog v-model:open="aiSettingsOpen" v-model:provider="aiProvider" />
    <TraceDetailPanel :selection="aiStep" @close="closeAiStep" />
    <SessionRenameDialog v-if="pendingRename" :session="pendingRename" :save="renameStored" @closed="closeActiveRename" />

    <ImportDrawer v-model="importOpen" :group="importGroup" :sessions="storedSessions" :file-busy="loading" :database-busy="sessionIdLoading" :history-busy="groupBusy" :file-error="error" :database-error="sessionIdError" :history-error="groupImportError" :imported-paths="importedPaths" @file="loadFile" @session-id="loadSessionId" @add-sessions="addGroupMembers" />
    <SessionGroupDialog
      v-if="groupDialogMode"
      ref="groupDialog"
      :mode="groupDialogMode"
      :group="groupDialogMode === 'edit' || groupDialogMode === 'delete' ? activeGroup : undefined"
      :groups="groups"
      :session-ids="groupSelection"
      :busy="groupBusy"
      :error="groupDialogError"
      @close="closeGroupDialog"
      @create="openGroupDialog('create', groupSelection)"
      @confirm-delete="openGroupDialog('delete')"
      @save="saveGroup"
      @join="joinGroup"
      @remove="deleteGroup"
    />
    <dialog ref="removeDialog" class="workspace-modal" aria-labelledby="remove-heading" @close="pendingRemoval = undefined" @cancel="removing && $event.preventDefault()">
      <header class="drawer-heading"><h2 id="remove-heading">移除会话</h2></header>
      <p class="drawer-body">从本地历史和所有分组中移除「{{ pendingRemoval?.title }}」。原始文件会保留。</p>
      <footer class="drawer-footer"><button class="button secondary" type="button" :disabled="removing" autofocus @click="removeDialog?.close()">取消</button><button class="button danger" type="button" :disabled="removing" @click="removeStored">移除会话</button></footer>
    </dialog>
  </div>
</template>
