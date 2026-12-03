<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Braces, Check, Clipboard, Clock3, Coins, FileInput, FileOutput, Hash, Terminal } from 'lucide-vue-next'
import TokenBreakdown from './TokenBreakdown.vue'
import type { TraceStep } from '@/domain/trace/types'

type DetailTab = 'content' | 'input' | 'output' | 'tokens'
const props = defineProps<{ step: TraceStep; initialTab?: DetailTab }>()
const activeTab = ref<DetailTab>(props.initialTab ?? 'content')
const copied = ref(false)
let copyTimer: number | undefined

watch(() => props.step, () => { activeTab.value = props.initialTab ?? 'content' })
watch([activeTab, () => props.step], () => {
  window.clearTimeout(copyTimer)
  copied.value = false
})
onBeforeUnmount(() => window.clearTimeout(copyTimer))

const displayValue = computed(() => {
  const value = activeTab.value === 'input'
    ? props.step.rawInput
    : activeTab.value === 'output'
      ? props.step.rawOutput
      : props.step.rawError ?? (props.step.content || undefined)
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
})

async function copy() {
  const value = displayValue.value
  if (value === undefined) return
  await navigator.clipboard.writeText(value)
  copied.value = true
  window.clearTimeout(copyTimer)
  copyTimer = window.setTimeout(() => { copied.value = false }, 1200)
}

function duration(value?: number) {
  if (value === undefined) return '未提供'
  return value < 1000 ? value.toFixed(0) + ' ms' : (value / 1000).toFixed(2) + ' s'
}
</script>

<template>
  <div class="part-detail">
    <div class="detail-meta">
      <span><Braces :size="14" /> {{ step.type }}</span>
      <span v-if="step.status"><Check :size="14" /> {{ step.status }}</span>
      <span title="耗时"><Clock3 :size="14" /> {{ duration(step.durationMs) }}</span>
      <span v-if="step.exitCode !== undefined" title="进程退出码"><Terminal :size="14" /> 退出码 {{ step.exitCode }}</span>
      <span v-if="step.callId" title="工具调用 ID"><Hash :size="14" /> {{ step.callId }}</span>
      <span v-if="step.sourceId && step.sourceId !== step.callId" title="原始记录 ID"><Hash :size="14" /> {{ step.sourceId }}</span>
    </div>

    <nav class="drawer-tabs detail-tabs" aria-label="步骤数据">
      <button type="button" :aria-pressed="activeTab === 'content'" @click="activeTab = 'content'"><Braces :size="14" /> 内容</button>
      <button type="button" :aria-pressed="activeTab === 'input'" @click="activeTab = 'input'"><FileInput :size="14" /> 输入</button>
      <button type="button" :aria-pressed="activeTab === 'output'" @click="activeTab = 'output'"><FileOutput :size="14" /> 输出</button>
      <button type="button" :aria-pressed="activeTab === 'tokens'" @click="activeTab = 'tokens'"><Coins :size="14" /> Token</button>
    </nav>

    <div class="detail-content">
      <TokenBreakdown v-if="activeTab === 'tokens'" :usage="step.tokens ?? { source: 'missing' }" />
      <template v-else-if="displayValue !== undefined">
        <button class="copy-button" type="button" @click="copy"><component :is="copied ? Check : Clipboard" :size="14" />{{ copied ? '已复制' : '复制' }}</button>
        <pre>{{ displayValue }}</pre>
      </template>
      <p v-else class="empty-inline">此步骤没有对应数据。</p>
    </div>
  </div>
</template>
