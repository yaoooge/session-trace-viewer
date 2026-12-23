<script setup lang="ts">
import { computed } from 'vue'
import { attributeDuration, type buildDurationTimeline } from '@/domain/trace/durationTimeline'
import { comparisonColor } from '@/shared/theme/chartColors'
import { formatElapsed } from '../processFormat'

const props = defineProps<{ timeline: ReturnType<typeof buildDurationTimeline> }>()
const cost = computed(() => attributeDuration(props.timeline))
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const categories = [
  ['reasoningMs', '推理片段', 1],
  ['failedMs', '异常工具', 4],
  ['toolsMs', '其他工具', 0],
  ['otherStepMs', 'STEP 内其他', 3],
  ['waitingMs', '等待用户', 2],
  ['outsideMs', 'STEP 外间隔', 5],
] as const
const rows = computed(() => {
  const value = cost.value
  if (!value) return []
  return categories.map(([key, label, color]) => ({
    label, color: comparisonColor(color), ms: value[key], ratio: (value[key] ?? 0) / value.totalMs,
  }))
})
</script>

<template>
  <section class="panel attribution" aria-labelledby="attribution-title">
    <header class="panel-heading">
      <h3 id="attribution-title">耗时归因</h3>
      <span v-if="cost">总计 {{ formatElapsed(cost.totalMs) }} · 重叠区间只计一次</span>
    </header>
    <template v-if="cost">
      <div class="distribution" aria-hidden="true">
        <i v-for="row in rows" :key="row.label" :style="{ width: row.ratio * 100 + '%', background: row.color }" />
      </div>
      <dl>
        <div v-for="row in rows" :key="row.label">
          <dt><i :style="{ background: row.color }" />{{ row.label }}</dt>
          <dd>{{ formatElapsed(row.ms) }} <small v-if="row.ms !== undefined">{{ percent.format(row.ratio) }}</small></dd>
        </div>
      </dl>
      <p v-if="cost.missing" class="coverage">{{ cost.missing }} 个工具或推理片段缺少有效时间，分类仅含已观测区间。</p>
      <details>
        <summary>查看毫秒明细与统计口径</summary>
        <div class="process-table-wrap">
          <table class="process-table">
            <thead><tr><th>分类</th><th class="numeric">耗时 (ms)</th><th class="numeric">占比</th></tr></thead>
            <tbody><tr v-for="row in rows" :key="row.label">
              <td>{{ row.label }}</td><td class="numeric">{{ row.ms?.toLocaleString('zh-CN') ?? '未提供' }}</td><td class="numeric">{{ row.ms === undefined ? '—' : percent.format(row.ratio) }}</td>
            </tr></tbody>
            <tfoot><tr><th scope="row">总计</th><td class="numeric">{{ cost.totalMs.toLocaleString('zh-CN') }}</td><td class="numeric">100%</td></tr></tfoot>
          </table>
        </div>
        <p>会话按首次请求至最终完成计时。重叠部分依次归入等待用户确认或回复、状态异常的工具、其他工具、推理片段。STEP 内剩余时间含文本生成等活动。STEP 外间隔已扣除用户等待。</p>
        <p v-if="cost.beforeStepMs !== undefined || cost.afterStepMs !== undefined">
          STEP 外间隔中，助手消息创建到首个 STEP 开始为 {{ formatElapsed(cost.beforeStepMs) }}，
          最后一个 STEP 结束到消息完成为 {{ formatElapsed(cost.afterStepMs) }}<template v-if="cost.remainingGapMs !== undefined">，其余间隔为 {{ formatElapsed(cost.remainingGapMs) }}</template>。
        </p>
      </details>
    </template>
    <p v-else class="process-empty">缺少会话起止时间或 STEP 区间，无法拆分总耗时。</p>
  </section>
</template>

<style scoped>
.attribution { padding: 13px 15px 10px; container-type: inline-size; }
.distribution { display: flex; height: 10px; overflow: hidden; border-radius: 4px; margin: 12px 0; }
dl { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); row-gap: 12px; margin: 0; }
dt { display: flex; gap: 6px; align-items: center; font-size: 12px; color: var(--muted); }
dt i { width: 9px; height: 9px; border-radius: 2px; }
dd { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; margin: 4px 0 0; font: 600 13px var(--mono); }
small, details, .coverage { font-size: 11px; color: var(--muted); line-height: 1.6; font-weight: 400; }
summary { cursor: pointer; width: fit-content; margin-top: 9px; }
details p, .coverage { margin: 6px 0 0; }
@container (max-width: 890px) { dl { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container (max-width: 490px) { dl { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
