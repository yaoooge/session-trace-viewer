<script setup lang="ts">
import { ChartNoAxesColumn, Check, Database, FileJson2, FileText, History, Pencil, Plus, Trash2, X } from 'lucide-vue-next'
import { computed, nextTick, ref } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import OpenCodeImport from '@/components/OpenCodeImport.vue'
import { comparisonLimit } from '@/model/sessionComparison'
import type { SessionDatabaseSource } from '@/api/sessionApi'
import type { StoredSession } from '@/types'

const props = defineProps<{
  sessions: StoredSession[]
  activeId?: string
  comparisonIds: string[]
  comparisonOpen: boolean
  sessionIdLoading?: boolean
  sessionIdError?: string
}>()
const importedPaths = computed(() => props.sessions.flatMap(({ databasePath }) => databasePath ? [databasePath] : []))

const emit = defineEmits<{
  open: [session: StoredSession]
  rename: [session: StoredSession, title: string]
  remove: [session: StoredSession]
  file: [file: File]
  sessionId: [sessionId: string, database?: SessionDatabaseSource]
  compare: []
  toggleComparison: [id: string]
}>()

const tabs = [
  { id: 'history', label: '历史', icon: History },
  { id: 'database', label: '数据库', icon: Database },
] as const
const activeTab = ref<(typeof tabs)[number]['id']>('history')
const renamingId = ref<string>()
const renameValue = ref('')
const renameInput = ref<HTMLInputElement>()

function setRenameInput(element: Element | ComponentPublicInstance | null) {
  renameInput.value = element instanceof HTMLInputElement ? element : undefined
}

function selectFile(files: FileList | null) {
  const file = files?.[0]
  if (file) emit('file', file)
}

function moveTab(event: KeyboardEvent) {
  switch (event.key) {
    case 'Home': activeTab.value = 'history'; break
    case 'End': activeTab.value = 'database'; break
    case 'ArrowLeft':
    case 'ArrowRight': activeTab.value = activeTab.value === 'history' ? 'database' : 'history'; break
    default: return
  }
  event.preventDefault()
  document.getElementById(`library-tab-${activeTab.value}`)?.focus()
}

async function startRename(session: StoredSession) {
  renamingId.value = session.id
  renameValue.value = session.title
  await nextTick()
  renameInput.value?.focus()
  renameInput.value?.select()
}

function cancelRename() {
  renamingId.value = undefined
  renameValue.value = ''
}

function submitRename(session: StoredSession) {
  const title = renameValue.value.trim()
  if (!title) {
    renameInput.value?.focus()
    return
  }
  if (title !== session.title) emit('rename', session, title)
  cancelRename()
}

function relativeTime(timestamp: number) {
  const difference = Date.now() - timestamp
  if (difference < 60_000) return '刚刚'
  if (difference < 3_600_000) return `${Math.floor(difference / 60_000)} 分钟前`
  if (difference < 86_400_000) return `${Math.floor(difference / 3_600_000)} 小时前`
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(timestamp)
}
</script>

<template>
  <aside class="session-library">
    <header>
      <div><History :size="16" /><strong>Sessions</strong></div>
      <label v-if="activeTab === 'history'" class="library-add" title="上传新 Session"><Plus :size="15" /><input class="sr-only" type="file" aria-label="上传新 Session" accept=".md,.markdown,.json" @change="selectFile(($event.target as HTMLInputElement).files)" /></label>
    </header>
    <div class="library-tabs" role="tablist" aria-label="Session 来源" @keydown="moveTab">
      <button
        v-for="tab in tabs"
        :id="`library-tab-${tab.id}`"
        :key="tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        :aria-controls="`library-panel-${tab.id}`"
        :tabindex="activeTab === tab.id ? 0 : -1"
        @click="activeTab = tab.id"
      ><component :is="tab.icon" :size="14" aria-hidden="true" /> {{ tab.label }}</button>
    </div>
    <div v-show="activeTab === 'database'" id="library-panel-database" class="library-database" role="tabpanel" aria-labelledby="library-tab-database">
      <OpenCodeImport :active="activeTab === 'database'" :imported-paths="importedPaths" :busy="sessionIdLoading" :error="sessionIdError" @load="(id, database) => emit('sessionId', id, database)" />
    </div>
    <div v-show="activeTab === 'history'" id="library-panel-history" class="library-history" role="tabpanel" aria-labelledby="library-tab-history">
      <div v-if="sessions.length" class="library-compare">
        <button
          type="button"
          :class="{ active: comparisonOpen }"
          :disabled="comparisonIds.length < 2"
          :title="comparisonIds.length < 2 ? '至少选择 2 条 Session' : '对比已选 Session'"
          @click="emit('compare')"
        ><ChartNoAxesColumn :size="15" /> 对比 Session<span>{{ comparisonIds.length }} / {{ comparisonLimit }}</span></button>
      </div>
      <div v-if="sessions.length" class="session-list">
        <div
          v-for="session in sessions"
          :key="session.id"
          class="session-card"
          :class="{ active: activeId === session.id, 'comparison-selected': comparisonIds.includes(session.id) }"
        >
          <label class="session-compare-choice" :title="`${session.title} · ${session.fileName}`">
            <input
              type="checkbox"
              :aria-label="`选择对比 ${session.title} · ${session.fileName}`"
              :checked="comparisonIds.includes(session.id)"
              :disabled="comparisonIds.length >= comparisonLimit && !comparisonIds.includes(session.id)"
              @change="emit('toggleComparison', session.id)"
            />
          </label>
          <button v-if="renamingId !== session.id" type="button" class="session-open" :title="session.title" @click="emit('open', session)">
            <span class="sr-only">打开 {{ session.title }} · {{ session.fileName }}</span>
          </button>
          <span class="session-format"><FileJson2 v-if="session.format === 'opencode-json'" :size="14" /><FileText v-else :size="14" /></span>
          <div class="session-copy">
            <form v-if="renamingId === session.id" class="session-rename-form" @submit.prevent="submitRename(session)">
              <input
                :ref="setRenameInput"
                v-model="renameValue"
                maxlength="120"
                aria-label="Session 名称"
                @keydown.esc.prevent="cancelRename"
              />
              <button type="submit" title="保存名称" aria-label="保存名称"><Check :size="12" /></button>
              <button type="button" title="取消重命名" aria-label="取消重命名" @click="cancelRename"><X :size="12" /></button>
            </form>
            <strong v-else :title="session.title">{{ session.title }}</strong>
            <small>{{ session.fileName }}</small>
            <small v-if="session.databasePath" :title="session.databasePath">{{ session.databasePath.split(/[\\/]/).at(-1) }}</small>
            <i>{{ session.stepCount }} STEP · {{ relativeTime(session.uploadedAt) }}</i>
          </div>
          <span v-if="renamingId !== session.id" class="session-actions">
            <button type="button" title="重命名" aria-label="重命名 Session" @click="startRename(session)"><Pencil :size="12" /></button>
            <button type="button" class="session-remove" title="从历史中删除" aria-label="从历史中删除" @click="emit('remove', session)"><Trash2 :size="13" /></button>
          </span>
        </div>
      </div>
      <div v-else class="library-empty"><FileText :size="21" /><p>暂无历史 Session</p></div>
    </div>
  </aside>
</template>
