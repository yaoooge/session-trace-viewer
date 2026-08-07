<script setup lang="ts">
import { ref } from 'vue'
import { FileJson2, FileText, FolderOpen, ShieldCheck } from 'lucide-vue-next'

const emit = defineEmits<{
  file: [file: File]
}>()

const input = ref<HTMLInputElement>()
const dragging = ref(false)

function pickFile() {
  input.value?.click()
}

function accept(files: FileList | null) {
  const file = files?.[0]
  if (file) emit('file', file)
}

function drop(event: DragEvent) {
  dragging.value = false
  accept(event.dataTransfer?.files ?? null)
}
</script>

<template>
  <section
    class="upload-panel"
    :class="{ dragging }"
    @click="pickFile"
    @dragenter.prevent="dragging = true"
    @dragover.prevent="dragging = true"
    @dragleave.prevent="dragging = false"
    @drop.prevent="drop"
  >
    <input ref="input" class="sr-only" type="file" accept=".md,.markdown,.json,text/markdown,application/json" @change="accept(($event.target as HTMLInputElement).files)" />
    <div class="upload-icon"><FolderOpen :size="28" /></div>
    <div>
      <p class="eyebrow">LOCAL FILE</p>
      <h2>拖入 session，开始还原执行轨迹</h2>
      <p class="muted">支持 HarmonyBot Markdown 与 OpenCode JSON，或点击选择文件</p>
    </div>
    <div class="format-pills">
      <span><FileText :size="14" /> .md</span>
      <span><FileJson2 :size="14" /> .json</span>
      <span class="safe"><ShieldCheck :size="14" /> 仅本机解析</span>
    </div>
  </section>
</template>
