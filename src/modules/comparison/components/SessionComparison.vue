<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChartNoAxesColumnIncreasing, CircleMinus, FolderOpen, Info, Pencil, Plus, Sparkles, Wrench, X } from 'lucide-vue-next'
import type { AiProvider } from '@/platform/aiProtocol'
import { comparisonColor } from '@/shared/theme/chartColors'
import type { AiStepEvidence } from '../aiInput'
import { compareTools, type ComparisonSession, type ComparisonSource, type ToolMetric } from '../sessionComparison'
import AiComparison from './AiComparison.vue'
import SessionComparisonChart from './SessionComparisonChart.vue'
interface ComparisonGroup {
  name: string
  description: string
  baselineId?: string
}

const props = defineProps<{ group: ComparisonGroup; sessions: ComparisonSession[]; error?: string; busy: boolean; removedTitle?: string; aiProvider?: AiProvider }>()
const toolMetric = defineModel<ToolMetric>('toolMetric', { required: true })
const tab = defineModel<'metrics' | 'tools' | 'ai'>('tab', { required: true })
const excludedIds = defineModel<Set<string>>('excludedIds', { required: true })
const emit = defineEmits<{
  add: []
  edit: []
  remove: [sessionId: string]
  undo: []
  baseline: [id: string]
  openSession: [sessionId: string]
  openTimeline: [sessionId: string, tool?: string | null, failedOnly?: boolean]
  aiSettings: []
  aiStep: [evidence: AiStepEvidence, opener: HTMLElement]
}>()

const aiVisited = ref(false)
watch(tab, (view) => { if (view === 'ai') aiVisited.value = true }, { immediate: true })

const colors = computed(() => new Map(props.sessions.map(({ session }, index) => [session.id, comparisonColor(index)])))
const labels = computed(() => new Map(props.sessions.map(({ session }, index) =>
  [session.id, '会话 ' + (index < 26 ? String.fromCharCode(65 + index) : index + 1)],
)))
const definitions = ref<HTMLDialogElement>()
const selected = computed(() => props.sessions.filter(({ session }) => !excludedIds.value.has(session.id)))
const baselineId = computed(() => {
  const preferredId = props.group.baselineId
  return selected.value.find(({ session }) => session.id === preferredId)?.session.id ?? selected.value[0]?.session.id
})
const tools = computed(() => tab.value === 'tools' && selected.value.length >= 2
  ? compareTools(selected.value, toolMetric.value, baselineId.value)
  : [],
)
const numbers = new Intl.NumberFormat('zh-CN')
const signs = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' })

function shortId(session: ComparisonSource) {
  return session.id.length > 10 ? `…${session.id.slice(-8)}` : session.id
}

function selectSession(id: string, checked: boolean) {
  const next = new Set(excludedIds.value)
  if (checked) next.delete(id)
  else next.add(id)
  excludedIds.value = next
}

function selectAll(checked: boolean) {
  excludedIds.value = new Set(checked ? [] : props.sessions.map(({ session }) => session.id))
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
        <button class="button secondary" type="button" @click="definitions?.showModal()"><Info :size="15" /> 数据口径</button>
        <button class="button secondary" type="button" :disabled="busy" @click="emit('edit')"><Pencil :size="15" /> 编辑分组</button>
        <button class="button primary" type="button" :disabled="busy" @click="emit('add')"><Plus :size="16" /> 添加会话</button>
      </div>
    </header>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <section class="group-members" aria-labelledby="group-members-heading">
      <header>
        <h3 id="group-members-heading">组内会话</h3>
        <span role="status">已选 {{ selected.length }} / {{ sessions.length }} 条</span>
        <label v-if="selected.length >= 2" class="comparison-baseline">
          <span>对比基准</span>
          <select :value="baselineId" :disabled="busy" @change="emit('baseline', ($event.target as HTMLSelectElement).value)">
            <option v-for="{ session } in selected" :key="session.id" :value="session.id">{{ labels.get(session.id) }} · {{ session.title }} · {{ shortId(session) }}</option>
          </select>
        </label>
        <label v-if="sessions.length" class="group-select-all">
          <input type="checkbox" :checked="selected.length === sessions.length" :indeterminate="selected.length > 0 && selected.length < sessions.length" @change="selectAll(($event.target as HTMLInputElement).checked)" />
          全选
        </label>
      </header>
      <div v-if="removedTitle" class="group-removal-notice">
        <span role="status">已移除「{{ removedTitle }}」</span>
        <button type="button" class="button secondary" :disabled="busy" @click="emit('undo')">撤销</button>
      </div>
      <ul v-if="sessions.length" class="group-member-list" :tabindex="sessions.length > 4 ? 0 : undefined">
        <li v-for="{ session, model } in sessions" :key="session.id" :class="{ 'group-member-baseline': session.id === baselineId, 'group-member-excluded': excludedIds.has(session.id) }">
          <input class="group-member-check" type="checkbox" :aria-label="'对比 ' + labels.get(session.id) + ' · ' + session.title" :checked="!excludedIds.has(session.id)" @change="selectSession(session.id, ($event.target as HTMLInputElement).checked)" />
          <div class="group-member-info">
            <div>
              <span class="comparison-swatch" :style="{ backgroundColor: colors.get(session.id) }" aria-hidden="true" />
              <span class="comparison-member-label">{{ labels.get(session.id) }}</span>
              <button class="group-member-name" type="button" :title="session.title" @click="emit('openSession', session.id)">{{ session.title }}</button>
              <span v-if="session.id === baselineId" class="group-baseline-tag">基准</span>
            </div>
            <small :title="session.id">{{ shortId(session) }}<template v-if="model"> · {{ model }}</template></small>
          </div>
          <button class="table-icon danger-action" type="button" title="从分组移除" :aria-label="'从分组移除 ' + session.title" :disabled="busy" @click="emit('remove', session.id)"><CircleMinus :size="15" /></button>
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
        <button type="button" :aria-current="tab === 'ai' ? 'page' : undefined" @click="tab = 'ai'"><Sparkles :size="15" /> AI 分析</button>
      </nav>
      <div v-if="selected.length < 2 && tab !== 'ai'" class="panel empty-state group-empty" role="status">
        <ChartNoAxesColumnIncreasing :size="25" />
        <h3>至少勾选 2 条会话才能对比</h3>
      </div>
      <section v-show="selected.length >= 2 && tab === 'metrics'" class="comparison-chart-panel" aria-label="指标对比">
        <SessionComparisonChart :sessions="selected" :baseline-id="baselineId" :labels="labels" />
      </section>

      <section v-if="selected.length >= 2 && tab === 'tools'" class="panel comparison-tool-section" aria-labelledby="comparison-tools-heading">
        <div class="comparison-tools-heading">
          <h3 id="comparison-tools-heading">工具调用差异</h3>
          <label v-if="tools.length" class="comparison-baseline">
            <span>按差异排序</span>
            <select v-model="toolMetric">
              <option value="calls">工具调用</option>
              <option value="failures">工具异常</option>
            </select>
          </label>
        </div>
        <div v-if="tools.length" class="comparison-table-scroll" tabindex="0" role="region" aria-label="工具差异表">
          <table class="comparison-table" :style="{ minWidth: `${120 + selected.length * 155}px` }">
            <thead>
              <tr>
                <th scope="col">工具</th>
                <th v-for="{ session } in selected" :key="session.id" scope="col" :title="session.id">
                  <span class="comparison-swatch" :style="{ backgroundColor: colors.get(session.id) }" aria-hidden="true" />
                  <span>{{ labels.get(session.id) }} · {{ session.title }}</span>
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
                        :title="`查看 ${session.title} 的${tool.name ?? '未命名工具'}${kind === 'calls' ? '调用' : '异常'}`"
                        @click="emit('openTimeline', session.id, tool.name, kind === 'failures')"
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
      <AiComparison v-if="aiVisited" v-show="tab === 'ai'" :sessions="selected" :baseline-id="baselineId" :labels="labels" :provider="aiProvider" @settings="emit('aiSettings')" @step="(evidence, opener) => emit('aiStep', evidence, opener)" />
    </template>
    <dialog ref="definitions" class="workspace-modal comparison-dialog" aria-labelledby="comparison-definitions-heading">
      <header class="drawer-heading">
        <h2 id="comparison-definitions-heading">数据口径</h2>
        <button type="button" class="table-icon" title="关闭" aria-label="关闭" autofocus @click="definitions?.close()"><X :size="16" /></button>
      </header>
      <div class="drawer-body">
        <dl class="comparison-definitions">
          <dt>耗时</dt><dd>墙钟耗时由 STEP 执行、可识别的用户等待和其他间隔组成。STEP 执行扣除重叠的确认等待。</dd>
          <dt>Token</dt><dd>按 STEP 核对输入、缓存和生成分项。未拆分用量保留已上报的数量。扣除缓存读需要能核实缓存读所占的用量。</dd>
          <dt>STEP 与 PART</dt><dd>STEP 按是否调用工具分类。PART 统计 STEP 内的记录类型，包含起止标记。</dd>
          <dt>工具调用</dt><dd>工具按用途归类。重复动作率以可识别的文件读取和命令调用为分母。</dd>
          <dt>诊断事件与恢复</dt><dd>事件类型按单次记录计数。恢复状态按能关联到一起的尝试计数。</dd>
          <dt>基准差</dt><dd>柱长使用面板内的共同刻度。统计来源不同的数值保留在明细中。</dd>
        </dl>
      </div>
    </dialog>
  </section>
</template>
