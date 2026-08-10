<script setup lang="ts">
import { computed } from 'vue'
import { Braces, Clock3, Coins, TriangleAlert, Wrench } from 'lucide-vue-next'
import { countTraceSteps } from '@/model/stepGroups'
import type { SessionTrace } from '@/types'

const props = defineProps<{ trace: SessionTrace }>()

const toolCount = computed(() => props.trace.steps.filter((step) => step.type === 'tool').length)
const stepCount = computed(() => countTraceSteps(props.trace.steps))
const failedCount = computed(() => props.trace.steps.filter((step) => /fail|error|reject/i.test(step.status ?? '')).length)

function formatDuration(value?: number) {
  if (value === undefined) return '—'
  if (value < 1000) return `${value.toFixed(0)} ms`
  if (value < 60_000) return `${(value / 1000).toFixed(1)} s`
  return `${Math.floor(value / 60_000)}m ${Math.round((value % 60_000) / 1000)}s`
}

function formatNumber(value?: number) {
  if (value === undefined) return '—'
  return new Intl.NumberFormat('zh-CN', { notation: value > 9999 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value)
}

const durationLabel = computed(() => {
  if (props.trace.metadata.durationMs !== undefined) {
    const sourceLabel = props.trace.metadata.durationSource === 'step-sum'
      ? '步骤求和'
      : props.trace.metadata.durationSource === 'wall-clock' ? '首次 Prompt → 最终完成'
      : props.trace.metadata.durationSource === 'derived' ? '时间戳推导' : '上报'
    return `总耗时 · ${sourceLabel}`
  }
  if (props.trace.metadata.reportedAssistantDurationMs !== undefined) {
    return `总耗时不可算 · 响应累计 ${formatDuration(props.trace.metadata.reportedAssistantDurationMs)}`
  }
  return '总耗时 · 未提供'
})
</script>

<template>
  <div class="stats-grid">
    <article class="stat-card accent-blue">
      <span class="stat-icon"><Braces :size="17" /></span>
      <div><strong>{{ stepCount }}</strong><span>STEP</span></div>
    </article>
    <article class="stat-card accent-violet">
      <span class="stat-icon"><Wrench :size="17" /></span>
      <div><strong>{{ toolCount }}</strong><span>工具调用</span></div>
    </article>
    <article class="stat-card accent-amber">
      <span class="stat-icon"><Clock3 :size="17" /></span>
      <div><strong>{{ formatDuration(trace.metadata.durationMs) }}</strong><span>{{ durationLabel }}</span></div>
    </article>
    <article class="stat-card accent-green">
      <span class="stat-icon"><Coins :size="17" /></span>
      <div><strong>{{ formatNumber(trace.tokens.total) }}</strong><span>Token · {{ trace.tokens.source === 'reported' ? '真实' : '未提供' }}</span></div>
    </article>
    <article class="stat-card accent-red">
      <span class="stat-icon"><TriangleAlert :size="17" /></span>
      <div><strong>{{ failedCount }}</strong><span>失败 / 异常</span></div>
    </article>
  </div>
</template>
