<script setup lang="ts">
import { ArrowRight, Database, FileJson2, FileText, History, LoaderCircle, Plus, Trash2 } from 'lucide-vue-next'
import { ref } from 'vue'
import type { StoredSession } from '@/types'

defineProps<{
  sessions: StoredSession[]
  activeId?: string
  sessionIdLoading?: boolean
}>()

const emit = defineEmits<{
  open: [session: StoredSession]
  remove: [session: StoredSession]
  file: [file: File]
  sessionId: [sessionId: string]
}>()

const sessionId = ref('')

function selectFile(files: FileList | null) {
  const file = files?.[0]
  if (file) emit('file', file)
}

function submitSessionId() {
  const value = sessionId.value.trim()
  if (value) emit('sessionId', value)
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
      <button v-for="session in sessions" :key="session.id" class="session-card" :class="{ active: activeId === session.id }" @click="$emit('open', session)">
        <span class="session-format"><FileJson2 v-if="session.format === 'opencode-json'" :size="14" /><FileText v-else :size="14" /></span>
        <span class="session-copy">
          <strong>{{ session.title }}</strong>
          <small>{{ session.fileName }}</small>
          <i>{{ session.stepCount }} steps · {{ relativeTime(session.uploadedAt) }}</i>
        </span>
        <span class="session-remove" title="从历史中删除" role="button" tabindex="0" @click.stop="$emit('remove', session)" @keydown.enter.stop="$emit('remove', session)"><Trash2 :size="13" /></span>
      </button>
    </div>
    <div v-else class="library-empty"><FileText :size="21" /><p>上传过的 session<br />会保存在这里</p></div>
    <footer>OpenCode + IndexedDB · 仅限本机</footer>
  </aside>
</template>
