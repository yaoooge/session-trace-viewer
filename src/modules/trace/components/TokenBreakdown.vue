<script setup lang="ts">
import { computed } from 'vue'
import { tokenColors } from '@/shared/theme/chartColors'
import type { TokenUsage } from '@/domain/trace/types'

const props = defineProps<{ usage: TokenUsage }>()

const items = computed(() => [
  { label: '输入', value: props.usage.input, color: tokenColors[0] },
  { label: '输出', value: props.usage.output, color: tokenColors[1] },
  { label: '推理', value: props.usage.reasoning, color: tokenColors[2] },
  { label: '缓存读取', value: props.usage.cacheRead, color: tokenColors[3] },
  { label: '缓存写入', value: props.usage.cacheWrite, color: tokenColors[4] },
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
