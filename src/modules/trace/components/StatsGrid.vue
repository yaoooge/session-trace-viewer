<script setup lang="ts">
import { computed } from 'vue'
import { Braces, Clock3, Coins, TriangleAlert, Wrench } from 'lucide-vue-next'
import { countTraceSteps } from '@/domain/trace/stepGroups'
import { isFailedStep } from '@/domain/trace/traceSteps'
import type { DurationBreakdown } from '@/domain/trace/durationTimeline'
import type { SessionTrace } from '@/domain/trace/types'

const props = defineProps<{ trace: SessionTrace; durationBreakdown?: DurationBreakdown }>()

const toolCount = computed(() => props.trace.steps.filter((step) => step.type === 'tool').length)
const stepCount = computed(() => countTraceSteps(props.trace.steps))
const failedCount = computed(() => props.trace.steps.filter(isFailedStep).length)

function formatDuration(value?: number) {
  if (value === undefined) return '—'
  if (value < 1000) return `${value.toFixed(0)} ms`
  if (value < 60_000) return `${(value / 1000).toFixed(1)} s`
  return `${Math.floor(value / 60_000)}m ${Math.round((value % 60_000) / 1000)}s`
}

function formatNumber(value?: number) {
  if (value === undefined) return '—'
  return new Intl.NumberFormat('zh-CN').format(value)
}

const durationLabel = computed(() => {
  if (props.trace.metadata.durationMs !== undefined) {
    const sourceLabel = props.trace.metadata.durationSource === 'step-sum'
      ? '步骤求和'
      : props.trace.metadata.durationSource === 'wall-clock' ? '首次 Prompt → 最终完成'
      : props.trace.metadata.durationSource === 'derived' ? '时间戳推导' : '上报'
    return sourceLabel
  }
  if (props.trace.metadata.reportedAssistantDurationMs !== undefined) {
    return `响应累计 ${formatDuration(props.trace.metadata.reportedAssistantDurationMs)}`
  }
  return '未提供'
})
</script>

<template>
  <div class="stats-grid panel" aria-label="会话关键指标">
    <article class="stat-card accent-amber">
      <span class="stat-icon"><Clock3 :size="17" /></span>
      <div>
        <span>总耗时</span><strong :title="durationLabel">{{ formatDuration(trace.metadata.durationMs) }}</strong>
        <template v-if="durationBreakdown">
          <small title="已记录的确认工具等待和用户回复间隔">等待用户 {{ formatDuration(durationBreakdown.waitingMs + durationBreakdown.replyWaitingMs) }}</small>
          <small title="STEP 执行为有时间记录的 STEP 区间扣除确认等待，其他间隔为剩余墙钟时间">执行 {{ formatDuration(durationBreakdown.executionMs) }} · 其他 {{ formatDuration(durationBreakdown.otherMs) }}</small>
        </template>
        <small v-else>{{ durationLabel }}</small>
      </div>
    </article>
    <article class="stat-card accent-green">
      <span class="stat-icon"><Coins :size="17" /></span>
      <div><span>总 Token</span><strong>{{ formatNumber(trace.tokens.total) }}</strong><small>{{ trace.tokens.source === 'reported' ? '原始数据' : '未提供' }}</small></div>
    </article>
    <article class="stat-card accent-blue">
      <span class="stat-icon"><Braces :size="17" /></span>
      <div><span>STEP</span><strong>{{ formatNumber(stepCount) }}</strong><small>执行步骤</small></div>
    </article>
    <article class="stat-card accent-violet">
      <span class="stat-icon"><Wrench :size="17" /></span>
      <div><span>工具调用</span><strong>{{ formatNumber(toolCount) }}</strong></div>
    </article>
    <article class="stat-card accent-red">
      <span class="stat-icon"><TriangleAlert :size="17" /></span>
      <div><span>工具异常</span><strong>{{ formatNumber(failedCount) }}</strong></div>
    </article>
  </div>
</template>
