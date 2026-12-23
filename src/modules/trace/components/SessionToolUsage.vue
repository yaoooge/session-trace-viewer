<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, Search, Wrench } from 'lucide-vue-next'
import type { ToolCall, ToolUsage } from '@/domain/trace/sessionToolUsage'
import { formatElapsed } from '../processFormat'

const props = defineProps<{ tools: ToolUsage[] }>()
defineEmits<{ select: [tool: ToolUsage]; inspect: [call: ToolCall] }>()

const search = ref('')
const sort = ref<'count' | 'time'>('count')
const query = computed(() => search.value.trim().toLowerCase())
const format = new Intl.NumberFormat('zh-CN')
const total = computed(() => props.tools.reduce((sum, tool) => sum + tool.calls.length, 0))
const rows = computed(() => props.tools.map((tool) => ({
  tool,
  stepPreview: [...tool.steps].slice(0, 3),
})))
const visibleRows = computed(() => {
  const result = rows.value.filter(({ tool }) => tool.name.toLowerCase().includes(query.value))
  if (sort.value === 'time') result.sort((a, b) => (b.tool.totalMs ?? -1) - (a.tool.totalMs ?? -1))
  return result
})
</script>

<template>
  <section class="panel tool-usage" aria-labelledby="tool-usage-heading">
    <header class="process-panel-heading tool-usage-heading">
      <div class="tool-usage-title">
        <span class="process-icon violet"><Wrench :size="14" aria-hidden="true" /></span>
        <div>
          <h3 id="tool-usage-heading">工具统计</h3>
          <p>{{ format.format(total) }} 次调用 · {{ format.format(tools.length) }} 种工具 · 按有耗时的调用统计，并行调用分别累计</p>
        </div>
      </div>
      <div v-if="tools.length" class="timeline-view-switch" role="group" aria-label="工具排序">
        <button type="button" :aria-pressed="sort === 'count'" @click="sort = 'count'">按次数</button>
        <button type="button" :aria-pressed="sort === 'time'" @click="sort = 'time'">按耗时</button>
      </div>
      <label v-if="tools.length" class="search-box">
        <Search :size="14" aria-hidden="true" />
        <input v-model="search" type="search" aria-label="筛选工具名称" placeholder="筛选工具名称" />
      </label>
    </header>
    <div v-if="visibleRows.length" class="process-table-wrap">
      <table class="process-table tool-usage-table">
        <thead><tr>
          <th scope="col">工具</th><th scope="col" class="numeric">调用次数</th>
          <th scope="col" class="numeric">累计耗时</th><th scope="col" class="numeric">平均耗时</th>
          <th scope="col" class="numeric">最长调用</th><th scope="col" class="numeric">异常耗时</th>
          <th scope="col">触发 STEP</th>
        </tr></thead>
        <tbody>
          <tr v-for="{ tool, stepPreview } in visibleRows" :key="tool.key ?? ''">
            <td>
              <button type="button" class="process-text-button tool-usage-link" aria-haspopup="dialog" @click="$emit('select', tool)">
                <span class="mono">{{ tool.name }}</span><ArrowUpRight :size="13" aria-hidden="true" />
              </button>
            </td>
            <td class="numeric">
              <div class="tool-usage-volume">
                <span class="tool-usage-track" aria-hidden="true"><span :style="{ inlineSize: (tool.calls.length / tools[0].calls.length * 100) + '%' }" /></span>
                <strong>{{ format.format(tool.calls.length) }}</strong>
              </div>
            </td>
            <td class="numeric">
              {{ formatElapsed(tool.totalMs) }}
              <small v-if="tool.timedCount < tool.calls.length">有记录 {{ tool.timedCount }}/{{ tool.calls.length }}</small>
            </td>
            <td class="numeric">{{ formatElapsed(tool.averageMs) }}</td>
            <td class="numeric">
              <button v-if="tool.longest" type="button" class="process-text-button" aria-haspopup="dialog"
                :aria-label="tool.name + ' 最长调用 ' + formatElapsed(tool.longest.durationMs)"
                @click="$emit('inspect', tool.longest)">
                {{ formatElapsed(tool.longest.durationMs) }}<ArrowUpRight :size="12" aria-hidden="true" />
              </button>
              <template v-else>未提供</template>
            </td>
            <td class="numeric">
              {{ tool.failedCount ? formatElapsed(tool.failedMs) : '—' }}
              <small v-if="tool.failedCount">有记录 {{ tool.timedFailures }}/{{ tool.failedCount }}</small>
            </td>
            <td>
              <div class="tool-usage-steps">
                <span v-for="step in stepPreview" :key="step" class="tool-usage-step mono">STEP {{ String(step).padStart(2, '0') }}</span>
                <span v-if="tool.steps.size > stepPreview.length" class="tool-usage-more">+{{ format.format(tool.steps.size - stepPreview.length) }} 个 STEP</span>
                <span v-if="tool.contextCount" class="tool-usage-more">会话上下文</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="process-empty">{{ tools.length ? '没有匹配的工具' : '当前会话没有记录工具调用' }}</p>
  </section>
</template>

<style scoped>
.tool-usage { min-width: 0; }
.tool-usage-heading { align-items: center; padding-block: 12px; }
.tool-usage-heading .search-box { width: min(100%, 200px); }
.tool-usage-title { display: flex; align-items: center; gap: 8px; }
.tool-usage-title h3 { margin: 0 0 2px; }
.tool-usage-heading .timeline-view-switch { margin-left: auto; }
.tool-usage-table th:first-child { width: 17%; min-width: 96px; }
.tool-usage-table th:last-child { min-width: 104px; }
.tool-usage-table small { color: var(--muted); display: block; font-size: 11px; margin-top: 3px; }
.tool-usage-table .numeric .process-text-button { font-family: inherit; }
.tool-usage-table tbody tr:hover { background: #f5f4fb; }
.tool-usage-link { white-space: normal; text-align: left; }
.tool-usage-link span { overflow-wrap: anywhere; }
.tool-usage-link svg { flex: none; }
.tool-usage-volume { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.tool-usage-volume strong { min-width: 3ch; }
.tool-usage-track { display: block; width: 64px; height: 5px; border-radius: 4px; background: var(--brand-soft); }
.tool-usage-track span { display: block; height: 100%; min-width: 2px; border-radius: inherit; background: var(--brand); }
.tool-usage-steps { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.tool-usage-step, .tool-usage-more { padding: 2px 5px; font-size: 11px; white-space: nowrap; }
.tool-usage-step { color: var(--ink); background: #eef0f6; border-radius: 4px; }
.tool-usage-more { color: var(--muted); }

@media (max-width: 1180px) {
  .tool-usage-table th, .tool-usage-table td { padding-inline: 8px; }
  .tool-usage-track { display: none; }
}

@media (max-width: 480px) {
  .tool-usage-heading .search-box { width: 100%; }
}
</style>
