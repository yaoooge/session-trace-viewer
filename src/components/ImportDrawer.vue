<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Database, FileUp, FolderOpen, Upload, X } from 'lucide-vue-next'
import OpenCodeImport from './OpenCodeImport.vue'
import type { SessionDatabaseSource } from '@/api/sessionApi'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{
  fileBusy: boolean
  databaseBusy: boolean
  fileError: string
  databaseError: string
  importedPaths: string[]
}>()
const emit = defineEmits<{ file: [file: File]; sessionId: [id: string, source?: SessionDatabaseSource] }>()
const dialog = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const mode = ref<'file' | 'database'>('file')
const file = ref<File>()
const error = ref('')
const dragging = ref(false)
const busy = computed(() => props.fileBusy || props.databaseBusy)
const fileError = computed(() => error.value || props.fileError)

watch(open, async (visible) => {
  if (!visible) {
    dialog.value?.close()
    return
  }
  mode.value = 'file'
  file.value = undefined
  error.value = ''
  await nextTick()
  if (open.value && !dialog.value?.open) dialog.value?.showModal()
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
  const bounds = dialog.value?.getBoundingClientRect()
  if (bounds && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) close()
}
</script>

<template>
  <dialog ref="dialog" class="workspace-drawer import-drawer" aria-labelledby="import-drawer-heading" @close="open = false" @cancel="cancel" @click.self="closeFromBackdrop">
    <header class="drawer-heading">
      <div><h2 id="import-drawer-heading">导入会话</h2><p>本地文件或 OpenCode 数据库</p></div>
      <button class="table-icon" type="button" title="关闭" aria-label="关闭导入" :disabled="busy" @click="close"><X :size="16" /></button>
    </header>
    <div class="drawer-body">
      <div class="drawer-tabs" role="group" aria-label="导入方式">
        <button type="button" :aria-pressed="mode === 'file'" :disabled="busy" @click="mode = 'file'"><FileUp :size="15" /> 本地文件</button>
        <button type="button" :aria-pressed="mode === 'database'" :disabled="busy" @click="mode = 'database'"><Database :size="15" /> OpenCode 数据库</button>
      </div>
      <form v-if="mode === 'file'" id="drawer-file-form" @submit.prevent="file ? emit('file', file) : error = '请选择要导入的文件。'">
        <div class="drawer-drop" :class="{ dragging }" @dragover.prevent="dragging = !busy" @dragleave.prevent="dragging = false" @drop.prevent="dropFile">
          <Upload :size="25" /><strong>{{ file?.name ?? '将会话文件拖到这里' }}</strong>
          <button type="button" class="button secondary" :disabled="busy" @click="input?.click()"><FolderOpen :size="15" /> {{ file ? '更换文件' : '选择文件' }}</button>
          <small>OpenCode JSON 或 HarmonyBot Markdown</small>
          <input ref="input" type="file" accept=".md,.markdown,.json" aria-label="会话文件" hidden @change="changeFile" />
        </div>
        <p v-if="fileError" class="drawer-error" role="alert">{{ fileError }}</p>
      </form>
      <OpenCodeImport v-else :active="open" :imported-paths="importedPaths" :busy="databaseBusy" :error="databaseError" @load="(id, source) => emit('sessionId', id, source)" />
    </div>
    <footer class="drawer-footer">
      <button class="button secondary" type="button" :disabled="busy" @click="close">取消</button>
      <button v-if="mode === 'file'" class="button primary" type="submit" form="drawer-file-form" :disabled="busy">{{ fileBusy ? '正在解析…' : '导入会话' }}</button>
    </footer>
  </dialog>
</template>
