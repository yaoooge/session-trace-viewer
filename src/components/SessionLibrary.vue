<script setup lang="ts">
import { ArrowRight, Check, Database, FileJson2, FileText, History, LoaderCircle, Pencil, Plus, Trash2, X } from 'lucide-vue-next'
import { nextTick, ref } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import type { StoredSession } from '@/types'

defineProps<{
  sessions: StoredSession[]
  activeId?: string
  sessionIdLoading?: boolean
}>()

const emit = defineEmits<{
  open: [session: StoredSession]
  rename: [session: StoredSession, title: string]
  remove: [session: StoredSession]
  file: [file: File]
  sessionId: [sessionId: string]
}>()

const sessionId = ref('')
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

function submitSessionId() {
  const value = sessionId.value.trim()
  if (value) emit('sessionId', value)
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
      <label class="library-add" title="上传新 session"><Plus :size="15" /><input class="sr-only" type="file" accept=".md,.markdown,.json" @change="selectFile(($event.target as HTMLInputElement).files)" /></label>
    </header>
    <form class="session-id-form" @submit.prevent="submitSessionId">
      <label for="session-id"><Database :size="12" /> 从 OpenCode 读取</label>
      <div>
        <input id="session-id" v-model="sessionId" autocomplete="off" spellcheck="false" placeholder="ses_..." aria-label="OpenCode Session ID" />
        <button :disabled="sessionIdLoading || !sessionId.trim()" title="读取 Session" type="submit">
          <LoaderCircle v-if="sessionIdLoading" class="spin-icon" :size="13" />
          <ArrowRight v-else :size="13" />
        </button>
      </div>
    </form>
    <div v-if="sessions.length" class="session-list">
      <div
        v-for="session in sessions"
        :key="session.id"
        class="session-card"
        :class="{ active: activeId === session.id, renaming: renamingId === session.id }"
        role="button"
        tabindex="0"
        @click="$emit('open', session)"
        @keydown.enter.self="$emit('open', session)"
      >
        <span class="session-format"><FileJson2 v-if="session.format === 'opencode-json'" :size="14" /><FileText v-else :size="14" /></span>
        <span class="session-copy">
          <form v-if="renamingId === session.id" class="session-rename-form" @click.stop @submit.prevent="submitRename(session)">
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
          <i>{{ session.stepCount }} STEP · {{ relativeTime(session.uploadedAt) }}</i>
        </span>
        <span v-if="renamingId !== session.id" class="session-actions">
          <button title="重命名" aria-label="重命名 Session" @click.stop="startRename(session)"><Pencil :size="12" /></button>
          <button class="session-remove" title="从历史中删除" aria-label="从历史中删除" @click.stop="$emit('remove', session)"><Trash2 :size="13" /></button>
        </span>
      </div>
    </div>
    <div v-else class="library-empty"><FileText :size="21" /><p>上传过的 session<br />会保存在这里</p></div>
    <footer>OpenCode + IndexedDB · 仅限本机</footer>
  </aside>
</template>
