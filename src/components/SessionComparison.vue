<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import { ChartNoAxesColumnIncreasing, CircleMinus, FolderOpen, Pencil, Plus, Wrench } from 'lucide-vue-next'
import { comparisonColor } from '@/format/chartColors'
import { compareTools, comparisonMetrics, type ComparisonSession, type ToolMetric } from '@/model/sessionComparison'
import type { StoredSession, StoredSessionGroup } from '@/types'

const SessionComparisonChart = defineAsyncComponent(() => import('@/components/SessionComparisonChart.vue'))
const props = defineProps<{ group: StoredSessionGroup; sessions: ComparisonSession[]; error?: string; busy: boolean; removedTitle?: string }>()
const toolMetric = defineModel<ToolMetric>('toolMetric', { required: true })
const tab = defineModel<'metrics' | 'tools'>('tab', { required: true })
const emit = defineEmits<{
  add: []
  edit: []
  remove: [session: StoredSession]
  undo: []
  baseline: [id: string]
  openSession: [session: StoredSession]
  openTimeline: [session: StoredSession, tool?: string | null, failedOnly?: boolean]
}>()

const baselineId = computed(() => props.group.baselineId)
const tools = computed(() => tab.value === 'tools' ? compareTools(props.sessions, toolMetric.value, baselineId.value) : [])
const numbers = new Intl.NumberFormat('zh-CN')
const signs = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' })

function shortId(session: StoredSession) {
  return session.id.length > 10 ? `…${session.id.slice(-8)}` : session.id
}
</script>

<template>
  <section class="session-comparison" aria-labelledby="session-comparison-heading">
    <header class="page-heading">
      <div class="group-page-title">
        <span class="file-icon"><FolderOpen :size="20" /></span>
        <div><h2 id="session-comparison-heading" tabindex="-1">{{ group.name }}</h2><p v-if="group.description">{{ group.description }}</p></div>
      </div>
      <div class="workspace-actions">
        <button class="button secondary" type="button" :disabled="busy" @click="emit('edit')"><Pencil :size="15" /> 编辑分组</button>
        <button class="button primary" type="button" :disabled="busy" @click="emit('add')"><Plus :size="16" /> 添加会话</button>
      </div>
    </header>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <section class="group-members" aria-labelledby="group-members-heading">
      <header><h3 id="group-members-heading">组内会话</h3><span>{{ sessions.length }} 条</span></header>
      <div v-if="removedTitle" class="group-removal-notice">
        <span role="status">已移除「{{ removedTitle }}」</span>
        <button type="button" class="button secondary" :disabled="busy" @click="emit('undo')">撤销</button>
      </div>
      <ul v-if="sessions.length" class="group-member-list" :tabindex="sessions.length > 4 ? 0 : undefined">
        <li v-for="({ session, model }, index) in sessions" :key="session.id" :class="{ 'group-member-baseline': session.id === baselineId }">
          <span class="comparison-swatch" :style="{ backgroundColor: comparisonColor(index) }" aria-hidden="true" />
          <div class="group-member-info">
            <div>
              <button class="group-member-name" type="button" :title="session.title" @click="emit('openSession', session)">{{ session.title }}</button>
              <span v-if="session.id === baselineId" class="group-baseline-tag">基准</span>
            </div>
            <small :title="session.id">{{ shortId(session) }}<template v-if="model"> · {{ model }}</template></small>
          </div>
          <button class="table-icon danger-action" type="button" title="从分组移除" :aria-label="'从分组移除 ' + session.title" :disabled="busy" @click="emit('remove', session)"><CircleMinus :size="15" /></button>
        </li>
      </ul>
    </section>
    <div v-if="sessions.length < 2" class="panel empty-state group-empty" role="status">
      <ChartNoAxesColumnIncreasing :size="25" />
      <h3>{{ sessions.length ? '再添加 1 条会话即可对比' : '分组中暂无会话' }}</h3>
      <p v-if="!sessions.length">加入至少 2 条会话开始对比。</p>
    </div>
    <template v-else>
      <nav class="process-tabs group-comparison-tabs" aria-label="对比视图">
        <button type="button" :aria-current="tab === 'metrics' ? 'page' : undefined" @click="tab = 'metrics'"><ChartNoAxesColumnIncreasing :size="15" /> 指标对比</button>
        <button type="button" :aria-current="tab === 'tools' ? 'page' : undefined" @click="tab = 'tools'"><Wrench :size="15" /> 工具差异</button>
      </nav>
      <section v-if="tab === 'metrics'" class="panel comparison-chart-panel" aria-labelledby="comparison-metric-heading">
        <div class="comparison-controls">
          <div><h3 id="comparison-metric-heading">指标概览</h3><p>100% 为各指标同口径最大值</p></div>
          <label class="comparison-baseline">
            <span>对比基准</span>
            <select :value="baselineId" :disabled="busy" @change="emit('baseline', ($event.target as HTMLSelectElement).value)">
              <option v-for="{ session } in sessions" :key="session.id" :value="session.id">{{ session.title }} · {{ shortId(session) }}</option>
            </select>
          </label>
        </div>
        <SessionComparisonChart :sessions="sessions" :baseline-id="baselineId" @open-timeline="emit('openTimeline', $event)" />
      </section>

      <section v-else class="panel comparison-tool-section" aria-labelledby="comparison-tools-heading">
        <div class="comparison-tools-heading">
          <h3 id="comparison-tools-heading">工具调用差异</h3>
          <div class="workspace-actions">
          <label class="comparison-baseline">
            <span>对比基准</span>
            <select :value="baselineId" :disabled="busy" @change="emit('baseline', ($event.target as HTMLSelectElement).value)">
              <option v-for="{ session } in sessions" :key="session.id" :value="session.id">{{ session.title }} · {{ shortId(session) }}</option>
            </select>
          </label>
          <label v-if="tools.length" class="comparison-baseline">
            <span>按差异排序</span>
            <select v-model="toolMetric">
              <option value="calls">工具调用</option>
              <option value="failures">工具异常</option>
            </select>
          </label>
          </div>
        </div>
        <div v-if="tools.length" class="comparison-table-scroll" tabindex="0" role="region" aria-label="工具差异表">
          <table class="comparison-table" :style="{ minWidth: `${120 + sessions.length * 155}px` }">
            <thead>
              <tr>
                <th scope="col">工具</th>
                <th v-for="({ session }, index) in sessions" :key="session.id" scope="col" :title="session.id">
                  <span class="comparison-swatch" :style="{ backgroundColor: comparisonColor(index) }" aria-hidden="true" />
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
