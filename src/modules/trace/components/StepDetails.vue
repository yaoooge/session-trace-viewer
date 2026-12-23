<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Coins, List } from 'lucide-vue-next'
import TimelineItem from './TimelineItem.vue'
import TokenBreakdown from './TokenBreakdown.vue'
import { formatTime } from '@/shared/format/time'
import { formatContextDelta } from '../processFormat'
import type { StepTokenPoint } from '@/domain/trace/stepTokenUsage'
import type { TraceStep, TraceStepGroup } from '@/domain/trace/types'

const props = defineProps<{ group: TraceStepGroup; parts?: TraceStep[]; point?: StepTokenPoint }>()
const emit = defineEmits<{ select: [part: TraceStep] }>()
const tab = ref<'parts' | 'tokens'>('parts')
const prefix = useId()
const parts = computed(() => props.parts ?? props.group.steps)
const maxDuration = computed(() => parts.value.reduce((max, part) => Math.max(max, part.durationMs ?? 0), 0))
const number = new Intl.NumberFormat('zh-CN')
const n = (value?: number) => value === undefined ? '未提供' : number.format(value)

function focusPart(part: TraceStep) {
  document.getElementById(prefix + '-' + part.id)?.focus()
}

defineExpose({ focusPart })
</script>

<template>
  <dl class="process-step-summary">
    <div><dt>PART</dt><dd>{{ parts.length === group.steps.length ? n(parts.length) : n(parts.length) + ' / ' + n(group.steps.length) }}</dd></div>
    <div><dt>工具调用</dt><dd>{{ n(group.toolCount) }} 次</dd></div>
    <div><dt>耗时</dt><dd>{{ group.durationMs === undefined ? '未提供' : n(group.durationMs) + ' ms' }}</dd></div>
  </dl>
  <p v-if="group.startMs !== undefined || group.endMs !== undefined" class="process-detail-summary mono" aria-label="STEP 起止时间">
    {{ formatTime(group.startMs) }} → {{ formatTime(group.endMs) }}
  </p>
  <div class="process-tabs process-step-tabs" role="group" aria-label="STEP 详情">
    <button type="button" :aria-pressed="tab === 'parts'" @click="tab = 'parts'"><List :size="15" /> PART 列表</button>
    <button type="button" :aria-pressed="tab === 'tokens'" @click="tab = 'tokens'"><Coins :size="15" /> Token</button>
  </div>
  <ul v-if="tab === 'parts'" class="process-step-parts" aria-label="STEP 的 PART">
    <li v-for="part in parts" :key="part.id">
      <TimelineItem :id="prefix + '-' + part.id" :step="part" :selected="false" :max-duration="maxDuration" aria-haspopup="dialog" @select="emit('select', $event)" />
    </li>
  </ul>
  <dl v-else-if="point" class="process-values process-step-tokens">
    <dt>上报总量</dt><dd>{{ n(point.total) }}</dd>
    <dt>扣除缓存读</dt><dd>{{ n(point.withoutCacheRead) }}</dd>
    <dt>观测输入</dt><dd>{{ n(point.context) }}</dd>
    <dt>下一 STEP 观测输入</dt><dd>{{ n(point.nextContext) }}</dd>
    <dt>上下文增量</dt><dd>{{ formatContextDelta(point) }}</dd>
    <dt>原始 input</dt><dd>{{ n(point.input) }}</dd>
    <dt>缓存读</dt><dd>{{ n(point.usage?.cacheRead) }}</dd>
    <dt>缓存写</dt><dd>{{ n(point.usage?.cacheWrite) }}</dd>
    <dt>输出</dt><dd>{{ n(point.usage?.output) }}</dd>
    <dt>推理</dt><dd>{{ n(point.usage?.reasoning) }}</dd>
  </dl>
  <TokenBreakdown v-else :usage="group.tokens" />
</template>
