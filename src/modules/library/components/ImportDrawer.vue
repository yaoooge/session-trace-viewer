<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Database, FileUp, FolderOpen, History, Search, Upload, X } from 'lucide-vue-next'
import OpenCodeImport from './OpenCodeImport.vue'
import type { SessionDatabaseSource } from '@/platform/openCodeSessionClient'
import { formatDateTime } from '@/shared/format/time'
import { isBackdropClick } from '@/shared/ui/dialog'
import { matchesSessionSearch } from '../sessionSearch'
import type { StoredSession, StoredSessionGroup } from '../types'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{
  fileBusy: boolean
  databaseBusy: boolean
  fileError: string
  databaseError: string
  importedPaths: string[]
  group?: StoredSessionGroup
  sessions: StoredSession[]
  historyBusy: boolean
  historyError: string
}>()
const emit = defineEmits<{ file: [file: File]; sessionId: [id: string, source?: SessionDatabaseSource]; addSessions: [ids: string[]] }>()
const dialog = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const mode = ref<'history' | 'file' | 'database'>('file')
const searchInput = ref<HTMLInputElement>()
const query = ref('')
const selected = ref<string[]>([])
const members = computed(() => new Set(props.group?.sessionIds))
const visible = computed(() => {
  const search = query.value.trim().toLowerCase()
  return props.sessions.filter((session) => matchesSessionSearch(session, search))
})
const file = ref<File>()
const error = ref('')
const dragging = ref(false)
const busy = computed(() => props.fileBusy || props.databaseBusy || props.historyBusy)
const fileError = computed(() => error.value || props.fileError)

watch(open, async (visible) => {
  if (!visible) {
    dialog.value?.close()
    return
  }
  mode.value = props.group ? 'history' : 'file'
  query.value = ''
  selected.value = []
  file.value = undefined
  error.value = ''
  await nextTick()
  if (open.value && !dialog.value?.open) {
    dialog.value?.showModal()
    if (props.group) searchInput.value?.focus()
  }
})

function choose(files: FileList | null) {
  if (!files) return
  const selected = files.item(0)
  if (!selected) return
  if (files.length !== 1 || !/\.(json|md|markdown)$/i.test(selected.name)) {
    error.value = '请选择一个 JSON 或 Markdown 文件。'
    return
  }
  file.value = selected
  error.value = ''
}

function changeFile(event: Event) {
  const target = event.target as HTMLInputElement
  choose(target.files)
  target.value = ''
}

function dropFile(event: DragEvent) {
  dragging.value = false
  if (!busy.value) choose(event.dataTransfer?.files ?? null)
}

function close() {
  if (!busy.value) open.value = false
}

function cancel(event: Event) {
  event.preventDefault()
  close()
}

function closeFromBackdrop(event: MouseEvent) {
  if (isBackdropClick(event, dialog.value)) close()
}
</script>

<template>
  <dialog ref="dialog" class="workspace-drawer import-drawer" aria-labelledby="import-drawer-heading" @close="open = false" @cancel="cancel" @click.self="closeFromBackdrop">
    <header class="drawer-heading">
      <div><h2 id="import-drawer-heading">{{ group ? '添加会话' : '导入会话' }}</h2><p v-if="group">加入「{{ group.name }}」</p></div>
      <button class="table-icon" type="button" title="关闭" aria-label="关闭抽屉" :disabled="busy" @click="close"><X :size="16" /></button>
    </header>
    <div class="drawer-body">
      <div class="drawer-tabs" role="group" aria-label="会话来源">
        <button v-if="group" type="button" :aria-pressed="mode === 'history'" :disabled="busy" @click="mode = 'history'"><History :size="15" /> 历史会话</button>
        <button type="button" :aria-pressed="mode === 'file'" :disabled="busy" @click="mode = 'file'"><FileUp :size="15" /> 文件上传</button>
        <button type="button" :aria-pressed="mode === 'database'" :disabled="busy" @click="mode = 'database'"><Database :size="15" /> OpenCode 数据库</button>
      </div>
      <form v-if="group" v-show="mode === 'history'" id="drawer-history-form" class="drawer-history" @submit.prevent="selected.length && emit('addSessions', selected)">
        <label class="search-box"><Search :size="15" /><input ref="searchInput" v-model="query" type="search" placeholder="搜索标题、目录或 ID" aria-label="搜索历史会话" /></label>
        <p class="picker-count" role="status">{{ visible.length }} 条会话</p>
        <ul v-if="visible.length" class="drawer-picker">
          <li v-for="session in visible" :key="session.id">
            <label class="picker-row" :class="{ 'picker-unavailable': members.has(session.id) }">
              <input v-if="members.has(session.id)" type="checkbox" checked disabled />
              <input v-else v-model="selected" type="checkbox" :value="session.id" :disabled="busy" />
              <span>
                <strong>{{ session.title }}</strong>
                <small>工作目录 {{ session.directory ?? '未提供' }}</small>
                <small>{{ session.id }} · {{ formatDateTime(session.uploadedAt) }}</small>
              </span>
              <small v-if="members.has(session.id)" class="source-tag">已在组内</small>
            </label>
          </li>
        </ul>
        <p v-else class="picker-count">{{ query.trim() ? '没有匹配的会话。' : '暂无历史会话。' }}</p>
        <p v-if="historyError" class="drawer-error" role="alert">{{ historyError }}</p>
      </form>
      <form v-show="mode === 'file'" id="drawer-file-form" @submit.prevent="file ? emit('file', file) : error = '请选择要导入的文件。'">
        <div class="drawer-drop" :class="{ dragging }" @dragover.prevent="dragging = !busy" @dragleave.prevent="dragging = false" @drop.prevent="dropFile">
          <Upload :size="25" /><strong>{{ file?.name ?? '将会话文件拖到这里' }}</strong>
          <button type="button" class="button secondary" :disabled="busy" @click="input?.click()"><FolderOpen :size="15" /> {{ file ? '更换文件' : '选择文件' }}</button>
          <small>OpenCode JSON、HarmonyBot Markdown 或 Viewer 导出文件</small>
          <input ref="input" type="file" accept=".md,.markdown,.json" aria-label="会话文件" hidden @change="changeFile" />
        </div>
        <p v-if="fileError" class="drawer-error" role="alert">{{ fileError }}</p>
      </form>
      <OpenCodeImport v-show="mode === 'database'" :active="open && mode === 'database'" :imported-paths="importedPaths" :grouped="!!group" :busy="databaseBusy" :error="databaseError" @load="(id, source) => emit('sessionId', id, source)" />
    </div>
    <footer class="drawer-footer">
      <button class="button secondary" type="button" :disabled="busy" @click="close">取消</button>
      <button v-if="mode === 'file'" class="button primary" type="submit" form="drawer-file-form" :disabled="busy || !file">{{ fileBusy ? '正在解析…' : group ? '导入并加入' : '导入会话' }}</button>
      <button v-else-if="mode === 'history'" class="button primary" type="submit" form="drawer-history-form" :disabled="busy || !selected.length">{{ selected.length ? `添加 ${selected.length} 条会话` : '添加会话' }}</button>
    </footer>
  </dialog>
</template>
