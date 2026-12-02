<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Braces, Check, Clipboard, Clock3, Coins, FileInput, FileOutput, Hash, X } from 'lucide-vue-next'
import TokenBreakdown from './TokenBreakdown.vue'
import type { TraceStep } from '@/types'

const props = defineProps<{ step?: TraceStep }>()
const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement>()
const activeTab = ref<'content' | 'input' | 'output' | 'tokens'>('content')
const copied = ref(false)

watch(() => props.step, (step) => {
  activeTab.value = 'content'
  copied.value = false
  if (step && !dialog.value?.open) dialog.value?.showModal()
  else if (!step && dialog.value?.open) dialog.value.close()
}, { flush: 'post' })

const displayValue = computed(() => {
  if (!props.step) return ''
  const value = activeTab.value === 'input'
    ? props.step.rawInput
    : activeTab.value === 'output'
      ? props.step.rawOutput
      : props.step.content
  if (typeof value === 'string') return value
  if (value === undefined) return '此步骤没有对应数据。'
  return JSON.stringify(value, null, 2)
})

async function copy() {
  await navigator.clipboard.writeText(displayValue.value)
  copied.value = true
  window.setTimeout(() => { copied.value = false }, 1200)
}

function duration(value?: number) {
  if (value === undefined) return '未提供'
  return value < 1000 ? `${value.toFixed(0)} ms` : `${(value / 1000).toFixed(2)} s`
}

function closeFromBackdrop(event: MouseEvent) {
  const bounds = dialog.value?.getBoundingClientRect()
  if (bounds && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.value?.close()
}
</script>

<template>
  <dialog ref="dialog" class="workspace-drawer detail-drawer" aria-labelledby="detail-drawer-heading" @close="emit('close')" @click.self="closeFromBackdrop">
    <template v-if="step">
    <header class="drawer-heading">
      <div>
        <p class="eyebrow">PART {{ String(step.index).padStart(3, '0') }}</p>
        <h2 id="detail-drawer-heading">{{ step.title || step.toolName || step.label }}</h2>
      </div>
      <button class="table-icon" type="button" title="关闭详情" aria-label="关闭详情" @click="dialog?.close()"><X :size="18" /></button>
    </header>

    <div class="detail-meta">
      <span><Braces :size="14" /> {{ step.type }}</span>
      <span v-if="step.status"><Check :size="14" /> {{ step.status }}</span>
      <span><Clock3 :size="14" /> {{ duration(step.durationMs) }}</span>
      <span v-if="step.callId"><Hash :size="14" /> {{ step.callId }}</span>
    </div>

    <nav class="drawer-tabs detail-tabs" aria-label="步骤数据">
      <button :class="{ active: activeTab === 'content' }" @click="activeTab = 'content'"><Braces :size="14" /> 内容</button>
      <button :class="{ active: activeTab === 'input' }" @click="activeTab = 'input'"><FileInput :size="14" /> 输入</button>
      <button :class="{ active: activeTab === 'output' }" @click="activeTab = 'output'"><FileOutput :size="14" /> 输出</button>
      <button :class="{ active: activeTab === 'tokens' }" @click="activeTab = 'tokens'"><Coins :size="14" /> Token</button>
    </nav>

    <div class="detail-content">
      <TokenBreakdown v-if="activeTab === 'tokens'" :usage="step.tokens ?? { source: 'missing' }" />
      <template v-else>
        <button class="copy-button" @click="copy"><component :is="copied ? Check : Clipboard" :size="14" />{{ copied ? '已复制' : '复制' }}</button>
        <pre>{{ displayValue }}</pre>
      </template>
    </div>
    </template>
  </dialog>
</template>
