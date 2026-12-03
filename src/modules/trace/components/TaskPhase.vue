<script setup lang="ts">
import { ChevronDown, Clock3, Coins, ListChecks, Wrench } from 'lucide-vue-next'
import type { TraceTaskPhase } from '@/domain/trace/taskPhases'

defineProps<{
  phase: TraceTaskPhase
  collapsed: boolean
  visibleStepCount: number
  totalStepCount: number
}>()

defineEmits<{ toggle: [phase: TraceTaskPhase] }>()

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

function confidenceLabel(phase: TraceTaskPhase) {
  if (phase.confidence === 'combined') return '合并区间 · 清单跨级更新'
  if (phase.confidence === 'exact') return '精确边界'
  return '未跟踪阶段'
}
</script>

<template>
  <section class="task-phase" :class="[`confidence-${phase.confidence}`, { collapsed }]">
    <button class="task-phase-header" :aria-expanded="!collapsed" @click="$emit('toggle', phase)">
      <span class="task-phase-chevron"><ChevronDown :size="15" /></span>
      <span class="task-phase-icon"><ListChecks :size="15" /></span>
      <span class="task-phase-label">{{ phase.label }}</span>
      <span class="task-phase-title">
        <strong>{{ phase.title }}</strong>
        <small>
          {{ confidenceLabel(phase) }} ·
          {{ visibleStepCount === totalStepCount ? `${totalStepCount} STEP` : `${visibleStepCount} / ${totalStepCount} STEP` }}
        </small>
      </span>
      <span class="task-phase-metrics">
        <i title="Task 耗时"><Clock3 :size="12" />{{ duration(phase.durationMs) }}</i>
        <i title="Task Token"><Coins :size="12" />{{ number(phase.tokens.total) }}</i>
        <i title="Task 工具调用"><Wrench :size="12" />{{ phase.toolCount }}</i>
      </span>
    </button>
    <div v-show="!collapsed" class="task-phase-content"><slot /></div>
  </section>
</template>
