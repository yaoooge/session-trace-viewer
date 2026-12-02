<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ChartNoAxesColumn, Check, FileJson2, FileText, Inbox, Pencil, Plus, Search, Trash2, X } from 'lucide-vue-next'
import { comparisonLimit } from '@/model/sessionComparison'
import { formatDateTime } from '@/format/time'
import type { StoredSession } from '@/types'

const props = defineProps<{
  sessions: StoredSession[]
  comparisonIds: string[]
  loading: boolean
  error: string
}>()
const emit = defineEmits<{
  open: [session: StoredSession]
  rename: [session: StoredSession, title: string]
  remove: [session: StoredSession]
  toggleComparison: [id: string]
  compare: []
  import: []
}>()

const sourceNames: Record<StoredSession['format'], string> = {
  'opencode-json': 'OpenCode JSON',
  'harmonybot-markdown': 'HarmonyBot Markdown',
  'generic-json': 'JSON',
}
const query = ref('')
const source = ref('')
const renaming = ref<string>()
const title = ref('')
const input = ref<HTMLInputElement[]>([])
const visibleSessions = computed(() => {
  const filter = query.value.trim().toLowerCase()
  return props.sessions.filter((session) =>
    (!source.value || session.format === source.value)
    && [session.title, session.fileName, session.id].some((value) => value.toLowerCase().includes(filter)),
  )
})

async function startRename(session: StoredSession) {
  renaming.value = session.id
  title.value = session.title
  await nextTick()
  input.value[0]?.focus()
  input.value[0]?.select()
}

function submitRename(session: StoredSession) {
  if (!title.value.trim()) return
  emit('rename', session, title.value)
  renaming.value = undefined
}
</script>

<template>
  <section class="session-history" aria-labelledby="history-heading">
    <header class="page-heading">
      <h2 id="history-heading" tabindex="-1">会话历史</h2>
      <div class="workspace-actions">
        <button class="button secondary" type="button" :disabled="comparisonIds.length < 2" @click="emit('compare')"><ChartNoAxesColumn :size="15" /> 对比所选</button>
        <button class="button primary" type="button" @click="emit('import')"><Plus :size="16" /> 导入会话</button>
      </div>
    </header>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <div v-if="loading" class="empty-state history-empty" role="status">正在读取本地历史…</div>
    <div v-else-if="!sessions.length" class="empty-state history-empty">
      <Inbox :size="26" /><h3>暂无会话记录</h3>
    </div>
    <section v-else class="panel history-panel">
      <div class="history-tools">
        <label class="search-box"><Search :size="15" /><input v-model="query" type="search" placeholder="搜索会话名称或文件" aria-label="搜索会话名称或文件" /></label>
        <select v-model="source" aria-label="会话来源">
          <option value="">全部来源</option>
          <option v-for="(label, format) in sourceNames" :key="format" :value="format">{{ label }}</option>
        </select>
        <span role="status">{{ visibleSessions.length }} 条会话 · 已选 {{ comparisonIds.length }} 条</span>
      </div>
      <div v-if="visibleSessions.length" class="history-table-scroll" role="region" aria-label="会话历史列表" tabindex="0">
        <table class="history-table">
          <thead><tr><th scope="col"><span class="sr-only">选择对比</span></th><th scope="col">会话</th><th scope="col">来源</th><th scope="col">导入时间</th><th scope="col" class="numeric-cell">STEP</th><th scope="col" class="numeric-cell">操作</th></tr></thead>
          <tbody>
            <tr v-for="session in visibleSessions" :key="session.id">
              <td class="history-choice">
                <input type="checkbox" :aria-label="'选择对比 ' + session.title" :checked="comparisonIds.includes(session.id)" :disabled="comparisonIds.length >= comparisonLimit && !comparisonIds.includes(session.id)" @change="emit('toggleComparison', session.id)" />
              </td>
              <th scope="row">
                <form v-if="renaming === session.id" class="history-rename" @submit.prevent="submitRename(session)" @keydown.esc.prevent="renaming = undefined">
                  <input ref="input" v-model="title" aria-label="会话名称" maxlength="120" required />
                  <button class="table-icon" type="submit" title="保存名称" aria-label="保存名称"><Check :size="14" /></button>
                  <button class="table-icon" type="button" title="取消重命名" aria-label="取消重命名" @click="renaming = undefined"><X :size="14" /></button>
                </form>
                <button v-else class="history-open" type="button" @click="emit('open', session)">
                  <component :is="session.format === 'harmonybot-markdown' ? FileText : FileJson2" :size="15" /> {{ session.title }}
                </button>
                <small :title="session.databasePath">{{ session.fileName }}</small>
              </th>
              <td><span class="source-tag" :class="session.format">{{ sourceNames[session.format] }}</span></td>
              <td class="history-date">{{ formatDateTime(session.uploadedAt) }}</td>
              <td class="numeric-cell">{{ session.stepCount.toLocaleString('zh-CN') }}</td>
              <td>
                <div class="history-actions">
                  <button class="table-icon" type="button" title="重命名" :aria-label="'重命名 ' + session.title" @click="startRename(session)"><Pencil :size="14" /></button>
                  <button class="table-icon danger-action" type="button" title="移除会话" :aria-label="'移除 ' + session.title" @click="emit('remove', session)"><Trash2 :size="14" /></button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="empty-state history-empty"><Search :size="25" /><h3>没有匹配的会话</h3></div>
    </section>
  </section>
</template>
