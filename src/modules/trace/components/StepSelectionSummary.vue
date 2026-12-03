<script setup lang="ts">
import { Braces, Clock3, Coins, Trash2, TriangleAlert, Wrench } from 'lucide-vue-next'
import type { StepGroupSummary } from '@/domain/trace/stepGroups'

defineProps<{ summary: StepGroupSummary }>()
defineEmits<{ clear: [] }>()

function duration(value?: number) {
  if (value === undefined) return '—'
  if (value < 1000) return `${value.toFixed(0)}ms`
  if (value < 60_000) return `${(value / 1000).toFixed(2)}s`
  return `${Math.floor(value / 60_000)}m ${Math.round((value % 60_000) / 1000)}s`
}

function number(value?: number) {
  if (value === undefined) return '—'
  return new Intl.NumberFormat('zh-CN', {
    notation: value > 9999 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(value)
}
</script>

<template>
  <section class="step-selection-summary">
    <strong>{{ summary.stepCount }} STEP 已选</strong>
    <span><Clock3 :size="13" /><i>耗时</i><b>{{ duration(summary.durationMs) }}</b></span>
    <span><Coins :size="13" /><i>Token</i><b>{{ number(summary.tokens.total) }}</b></span>
    <span><Wrench :size="13" /><i>工具</i><b>{{ summary.toolCount }}</b></span>
    <span><Braces :size="13" /><i>PART</i><b>{{ summary.partCount }}</b></span>
    <span><TriangleAlert :size="13" /><i>异常</i><b>{{ summary.failedCount }}</b></span>
    <button title="清空 STEP 选择" @click="$emit('clear')"><Trash2 :size="13" />清空</button>
  </section>
</template>
