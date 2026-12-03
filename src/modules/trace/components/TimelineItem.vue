<script setup lang="ts">
import { computed } from 'vue'
import {
  Bot,
  BrainCircuit,
  CheckCircle2,
  CircleDot,
  ListChecks,
  MessageSquareText,
  Play,
  Square,
  UserRound,
  Wrench,
} from 'lucide-vue-next'
import { isFailedStep } from '@/domain/trace/traceSteps'
import type { TraceStep } from '@/domain/trace/types'

const props = defineProps<{
  step: TraceStep
  selected: boolean
  maxDuration: number
}>()

defineEmits<{ select: [step: TraceStep] }>()

const icon = computed(() => {
  if (props.step.type === 'tool') return Wrench
  if (props.step.type === 'thought' || props.step.type === 'reasoning') return BrainCircuit
  if (props.step.type === 'message' || props.step.type === 'text') return MessageSquareText
  if (props.step.type === 'plan') return ListChecks
  if (props.step.type === 'user') return UserRound
  if (props.step.type === 'assistant') return Bot
  if (props.step.type === 'step-start') return Play
  if (props.step.type === 'step-finish') return Square
  return CircleDot
})

const failed = computed(() => isFailedStep(props.step))
const durationWidth = computed(() => {
  if (props.step.durationMs === undefined || !props.maxDuration) return 0
  return Math.max(3, (props.step.durationMs / props.maxDuration) * 100)
})

function duration(value?: number) {
  if (value === undefined) return '—'
  return value < 1000 ? `${value.toFixed(0)}ms` : `${(value / 1000).toFixed(2)}s`
}
</script>

<template>
  <button class="timeline-item" :class="[{ selected, failed }, `type-${step.type}`]" @click="$emit('select', step)">
    <span class="step-index">PART {{ String(step.index).padStart(3, '0') }}</span>
    <span class="step-node"><component :is="icon" :size="15" /></span>
    <span class="step-main">
      <span class="step-kicker">
        <b>{{ step.toolName || step.label }}</b>
        <i v-if="step.status" :class="{ bad: failed }"><CheckCircle2 v-if="!failed" :size="11" />{{ step.status }}</i>
      </span>
      <strong>{{ step.title || step.content.split('\n')[0] || step.label }}</strong>
      <span class="duration-track" :class="{ empty: step.durationMs === undefined }"><i :style="{ width: `${durationWidth}%` }" /></span>
    </span>
    <span class="step-duration">{{ duration(step.durationMs) }}</span>
  </button>
</template>
