<script setup lang="ts">
import { ChevronDown, Clock3, Coins, Wrench } from 'lucide-vue-next'
import type { TraceStepGroup } from '@/types'

defineProps<{
  group: TraceStepGroup
  collapsed: boolean
  visibleCount: number
}>()

defineEmits<{ toggle: [group: TraceStepGroup] }>()

function duration(value?: number) {
  if (value === undefined) return '—'
  if (value < 1000) return `${value.toFixed(0)}ms`
  if (value < 60_000) return `${(value / 1000).toFixed(2)}s`
  return `${Math.floor(value / 60_000)}m ${Math.round((value % 60_000) / 1000)}s`
}

function number(value?: number) {
  if (value === undefined) return '—'
  return new Intl.NumberFormat('zh-CN', { notation: value > 9999 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value)
}
</script>

<template>
  <section :id="group.id" class="step-group" :class="{ collapsed }">
    <button class="step-group-header" :aria-expanded="!collapsed" @click="$emit('toggle', group)">
      <span class="step-group-chevron"><ChevronDown :size="15" /></span>
      <span class="step-group-number">{{ group.id.startsWith('context') ? 'CTX' : `STEP ${String(group.index).padStart(2, '0')}` }}</span>
      <span class="step-group-title">
        <strong>{{ group.title }}</strong>
        <small>{{ visibleCount === group.steps.length ? `${group.steps.length} 项` : `${visibleCount} / ${group.steps.length} 项` }}</small>
      </span>
      <span class="step-group-metrics">
        <i><Clock3 :size="12" />{{ duration(group.durationMs) }}</i>
        <i><Wrench :size="12" />{{ group.toolCount }}</i>
        <i><Coins :size="12" />{{ number(group.tokens.total) }}</i>
      </span>
    </button>
    <div v-show="!collapsed" class="step-group-content"><slot /></div>
  </section>
</template>
