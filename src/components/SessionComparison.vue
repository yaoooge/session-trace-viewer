<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { ArrowLeft } from 'lucide-vue-next'
import { comparisonColors } from '@/format/chartColors'
import { compareTools, comparisonMetrics, type ComparisonSession, type ToolMetric } from '@/model/sessionComparison'
import type { StoredSession } from '@/types'

const SessionComparisonChart = defineAsyncComponent(() => import('@/components/SessionComparisonChart.vue'))
const props = defineProps<{ sessions: ComparisonSession[]; error?: string }>()
const baselineId = defineModel<string | undefined>('baselineId', { required: true })
const toolMetric = defineModel<ToolMetric>('toolMetric', { required: true })
const emit = defineEmits<{
  close: []
  openTimeline: [session: StoredSession, tool?: string | null, failedOnly?: boolean]
}>()

const tools = computed(() => compareTools(props.sessions, toolMetric.value, baselineId.value))
const numbers = new Intl.NumberFormat('zh-CN')
const signs = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' })

function shortId(session: StoredSession) {
  return session.id.length > 10 ? `…${session.id.slice(-8)}` : session.id
}
</script>

<template>
  <section class="session-comparison" aria-labelledby="session-comparison-heading">
    <header class="comparison-heading">
      <h2 id="session-comparison-heading" tabindex="-1">会话对比</h2>
      <button class="button secondary" type="button" @click="emit('close')"><ArrowLeft :size="15" /> 返回历史</button>
    </header>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="sessions.length < 2" class="comparison-empty" role="status">至少选择 2 条历史 Session。</p>
    <template v-else>
      <section class="panel comparison-chart-panel" aria-labelledby="comparison-metric-heading">
        <div class="comparison-controls">
          <div><h3 id="comparison-metric-heading">指标对比</h3><p>100% = 各指标同口径最大值</p></div>
          <label class="comparison-baseline">
            <span>对比基准</span>
            <select v-model="baselineId">
              <option v-for="{ session } in sessions" :key="session.id" :value="session.id">{{ session.title }} · {{ shortId(session) }}</option>
            </select>
          </label>
        </div>
        <SessionComparisonChart :sessions="sessions" :baseline-id="baselineId" @open-timeline="emit('openTimeline', $event)" />
      </section>

      <section class="panel comparison-tool-section" aria-labelledby="comparison-tools-heading">
        <div class="comparison-tools-heading">
          <h3 id="comparison-tools-heading">工具差异</h3>
          <label v-if="tools.length" class="comparison-baseline">
            <span>按差异排序</span>
            <select v-model="toolMetric">
              <option value="calls">工具调用</option>
              <option value="failures">工具异常</option>
            </select>
          </label>
        </div>
        <div v-if="tools.length" class="comparison-table-scroll" tabindex="0" role="region" aria-label="工具差异表">
          <table class="comparison-table">
            <thead>
              <tr>
                <th scope="col">工具</th>
                <th v-for="({ session }, index) in sessions" :key="session.id" scope="col" :title="session.id">
                  <span class="comparison-swatch" :style="{ backgroundColor: comparisonColors[index] }" aria-hidden="true" />
                  <span>{{ session.title }}</span>
                  <small>{{ shortId(session) }}<template v-if="session.id === baselineId"> · 基准</template></small>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="tool in tools" :key="tool.name ?? ''">
                <th scope="row">{{ tool.name ?? '未命名工具' }}</th>
                <td v-for="{ session, counts, delta } in tool.cells" :key="session.id">
                  <template v-if="counts">
                    <div v-for="kind of (['calls', 'failures'] as const)" :key="kind" class="comparison-tool-value" :class="{ 'tool-alert': kind === 'failures' && counts[kind] }">
                      <button
                        type="button"
                        :disabled="counts[kind] === 0"
                        :title="`查看 ${session.title} 的${tool.name ?? '未命名工具'}${comparisonMetrics[kind]}`"
                        @click="emit('openTimeline', session, tool.name, kind === 'failures')"
                      >{{ numbers.format(counts[kind]) }} {{ kind === 'calls' ? '次' : '异常' }}</button>
                      <small v-if="delta?.[kind]" :aria-label="`较基准 ${signs.format(delta[kind])}`">{{ signs.format(delta[kind]) }}</small>
                    </div>
                  </template>
                  <small v-else>未提供</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="comparison-empty">无工具调用记录。</p>
      </section>
    </template>
  </section>
</template>
