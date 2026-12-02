<script setup lang="ts">
import { CalendarClock, Check, ChevronDown, Clock3, Coins, Wrench } from 'lucide-vue-next'
import type { TraceStepGroup } from '@/types'
import { formatDateTime, formatTime } from '@/format/time'

defineProps<{
  group: TraceStepGroup
  collapsed: boolean
  visibleCount: number
  selectable?: boolean
  selected?: boolean
}>()

defineEmits<{
  toggle: [group: TraceStepGroup]
  select: [group: TraceStepGroup]
}>()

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
  <section :id="group.id" class="step-group" :class="{ collapsed, selected }">
    <div class="step-group-header">
      <button class="step-group-chevron" :aria-expanded="!collapsed" title="折叠/展开 STEP" @click="$emit('toggle', group)"><ChevronDown :size="15" /></button>
      <button
        v-if="selectable"
        class="step-group-select"
        :class="{ selected }"
        :aria-pressed="selected"
        :title="selected ? '取消选择 STEP' : '选择 STEP'"
        @click="$emit('select', group)"
      ><Check v-if="selected" :size="13" /></button>
      <span v-else class="step-group-select-placeholder" />
      <button class="step-group-main" :aria-expanded="!collapsed" @click="$emit('toggle', group)">
        <span class="step-group-number">{{ group.id.startsWith('context') ? 'CTX' : `STEP ${String(group.index).padStart(2, '0')}` }}</span>
        <span class="step-group-title">
          <strong>{{ group.title }}</strong>
          <small>{{ visibleCount === group.steps.length ? `${group.steps.length} PART` : `${visibleCount} / ${group.steps.length} PART` }}</small>
        </span>
        <span class="step-group-metrics">
          <i class="step-start-time" :title="group.startMs === undefined ? '开始时间未知' : `开始时间 ${formatDateTime(group.startMs)}`"><CalendarClock :size="12" />{{ formatTime(group.startMs) }}</i>
          <i class="step-elapsed-time" title="耗时"><Clock3 :size="12" />{{ duration(group.durationMs) }}</i>
          <i title="工具调用"><Wrench :size="12" />{{ group.toolCount }}</i>
          <i title="Token"><Coins :size="12" />{{ number(group.tokens.total) }}</i>
        </span>
      </button>
    </div>
    <div v-show="!collapsed" class="step-group-content"><slot /></div>
  </section>
</template>
