<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Check, Download, FileJson2, FileText, FolderOpen, FolderPlus, History, Inbox, Pencil, Plus, Search, Trash2, X } from 'lucide-vue-next'
import { formatDateTime } from '@/shared/format/time'
import { matchesSessionSearch } from '../sessionSearch'
import { isDatabaseSession, type StoredSession } from '../types'

const props = defineProps<{
  sessions: StoredSession[]
  loading: boolean
  error: string
}>()
const emit = defineEmits<{
  open: [session: StoredSession]
  export: [session: StoredSession]
  rename: [session: StoredSession, title: string]
  remove: [session: StoredSession]
  addToGroup: [ids: string[]]
  import: []
}>()
const selectedIds = defineModel<string[]>('selectedIds', { required: true })
const selected = computed(() => new Set(selectedIds.value))

const sourceNames: Record<StoredSession['format'], string> = {
  'opencode-json': 'OpenCode JSON',
  'harmonybot-markdown': 'HarmonyBot Markdown',
  'generic-json': 'JSON',
}
const query = ref('')
const directoryQuery = ref('')
const directoryInput = ref<HTMLInputElement>()
const source = ref('')
const renaming = ref<string>()
const title = ref('')
const input = ref<HTMLInputElement[]>([])
const visibleSessions = computed(() => {
  const filter = query.value.trim().toLowerCase()
  const directoryFilter = directoryQuery.value.trim().toLowerCase()
  return props.sessions.filter((session) =>
    (!source.value || session.format === source.value)
    && matchesSessionSearch(session, filter)
    && (!directoryFilter || session.directory?.toLowerCase().includes(directoryFilter)),
  )
})
const visibleSelected = computed(() => visibleSessions.value.filter(({ id }) => selected.value.has(id)).length)

function clearDirectoryFilter() {
  directoryQuery.value = ''
  directoryInput.value?.focus()
}

function selectSessions(ids: string[], checked: boolean) {
  const next = new Set(selectedIds.value)
  for (const id of ids) {
    if (checked) next.add(id)
    else next.delete(id)
  }
  selectedIds.value = [...next]
}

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
      <div class="group-page-title"><span class="file-icon"><History :size="20" /></span><h2 id="history-heading" tabindex="-1">历史会话</h2></div>
      <div class="workspace-actions">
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
        <label class="search-box"><Search :size="15" /><input v-model="query" type="search" placeholder="搜索会话名称、文件或目录" aria-label="搜索会话名称、文件或目录" /></label>
        <div class="search-box history-directory-filter">
          <FolderOpen :size="15" aria-hidden="true" />
          <input ref="directoryInput" v-model="directoryQuery" type="search" placeholder="按工作目录筛选" aria-label="按工作目录筛选" spellcheck="false" />
          <button v-if="directoryQuery" type="button" title="清除工作目录筛选" aria-label="清除工作目录筛选" @click="clearDirectoryFilter"><X :size="13" /></button>
        </div>
        <select v-model="source" aria-label="会话来源">
          <option value="">全部来源</option>
          <option v-for="(label, format) in sourceNames" :key="format" :value="format">{{ label }}</option>
        </select>
        <div class="history-selection">
          <span role="status">{{ selectedIds.length ? `已选 ${selectedIds.length} 条` : `${visibleSessions.length} 条会话` }}</span>
          <button class="button secondary" type="button" :disabled="!selectedIds.length" @click="emit('addToGroup', selectedIds)"><FolderPlus :size="15" /> 加入分组</button>
        </div>
      </div>
      <div v-if="visibleSessions.length" class="history-table-scroll" role="region" aria-label="会话历史列表" tabindex="0">
        <table class="history-table">
          <thead>
            <tr>
              <th scope="col" class="history-choice"><input type="checkbox" aria-label="选择筛选结果" :checked="visibleSelected === visibleSessions.length" :indeterminate="visibleSelected > 0 && visibleSelected < visibleSessions.length" @change="selectSessions(visibleSessions.map(({ id }) => id), ($event.target as HTMLInputElement).checked)" /></th>
              <th scope="col">会话</th>
              <th scope="col">来源</th>
              <th scope="col" class="history-database">数据库来源</th>
              <th scope="col">导入时间</th>
              <th scope="col" class="numeric-cell">STEP</th>
              <th scope="col" class="numeric-cell">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="session in visibleSessions" :key="session.id">
              <td class="history-choice">
                <input type="checkbox" :aria-label="'选择 ' + session.title" :checked="selected.has(session.id)" @change="selectSessions([session.id], ($event.target as HTMLInputElement).checked)" />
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
                <small>{{ session.fileName }}</small>
                <small v-if="session.directory">工作目录 {{ session.directory }}</small>
              </th>
              <td><span class="source-tag" :class="session.format">{{ sourceNames[session.format] }}</span></td>
              <td class="history-database">
                <span v-if="session.databasePath" class="history-database-path">{{ session.databasePath }}</span>
                <span v-else-if="isDatabaseSession(session)" title="该记录未保存数据库路径">默认 OpenCode</span>
                <span v-else>-</span>
              </td>
              <td class="history-date">{{ formatDateTime(session.uploadedAt) }}</td>
              <td class="numeric-cell">{{ session.stepCount.toLocaleString('zh-CN') }}</td>
              <td>
                <div class="history-actions">
                  <button class="table-icon" type="button" title="导出会话" :aria-label="'导出 ' + session.title" @click="emit('export', session)"><Download :size="14" /></button>
                  <button class="table-icon" type="button" title="加入分组" :aria-label="'将 ' + session.title + ' 加入分组'" @click="emit('addToGroup', [session.id])"><FolderPlus :size="14" /></button>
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
