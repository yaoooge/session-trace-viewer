<script setup lang="ts">
import { CalendarClock, Check, Clock3, Coins, PanelRightOpen, Wrench } from 'lucide-vue-next'
import type { TraceStepGroup } from '@/domain/trace/types'
import { formatDateTime, formatTime } from '@/shared/format/time'

defineProps<{
  group: TraceStepGroup
  visibleCount: number
  selectable?: boolean
  selected?: boolean
}>()

defineEmits<{
  open: []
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
  <section :id="group.id" class="step-group" :class="{ selected }">
    <div class="step-group-header">
      <button
        v-if="selectable"
        type="button"
        class="step-group-select"
        :class="{ selected }"
        :aria-pressed="selected"
        :title="selected ? '取消选择 STEP' : '选择 STEP'"
        @click="$emit('select', group)"
      ><Check v-if="selected" :size="13" /></button>
      <span v-else class="step-group-select-placeholder" />
      <button type="button" class="step-group-main" aria-haspopup="dialog" @click="$emit('open')">
        <span class="step-group-number"><PanelRightOpen :size="13" aria-hidden="true" />{{ group.id.startsWith('context') ? 'CTX' : `STEP ${String(group.index).padStart(2, '0')}` }}</span>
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
  </section>
</template>
