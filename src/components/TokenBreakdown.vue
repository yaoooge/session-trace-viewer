<script setup lang="ts">
import { computed } from 'vue'
import type { TokenUsage } from '@/types'

const props = defineProps<{ usage: TokenUsage }>()

const items = computed(() => [
  { label: 'Input', value: props.usage.input, color: '#5b8def' },
  { label: 'Output', value: props.usage.output, color: '#9d7bea' },
  { label: 'Reasoning', value: props.usage.reasoning, color: '#f0a84b' },
  { label: 'Cache read', value: props.usage.cacheRead, color: '#40b891' },
  { label: 'Cache write', value: props.usage.cacheWrite, color: '#ef6b73' },
])

const maximum = computed(() => Math.max(1, ...items.value.map((item) => item.value ?? 0)))

function format(value?: number) {
  return value === undefined ? '—' : new Intl.NumberFormat('zh-CN').format(value)
}
</script>

<template>
  <div v-if="usage.source === 'reported'" class="token-breakdown">
    <div v-for="item in items" :key="item.label" class="token-row">
      <span>{{ item.label }}</span>
      <div class="token-track"><i :style="{ width: `${((item.value ?? 0) / maximum) * 100}%`, background: item.color }" /></div>
      <strong>{{ format(item.value) }}</strong>
    </div>
  </div>
  <div v-else class="empty-inline">当前文件没有提供真实 token usage。</div>
</template>
