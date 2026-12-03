<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Clock3, Coins, Layers, Terminal, TriangleAlert, X } from 'lucide-vue-next'
import { compareMetric, comparisonModes, type ComparisonMode, type ComparisonSession } from '@/model/sessionComparison'

const props = defineProps<{ sessions: ComparisonSession[]; baselineId?: string; labels: ReadonlyMap<string, string> }>()
const panels = [
  { label: '耗时', icon: Clock3, modes: ['execution', 'wall'] },
  { label: 'Token', icon: Coins, modes: ['fresh', 'reported'] },
  { label: 'STEP 与 PART', icon: Layers, modes: ['steps', 'parts'] },
  { label: '工具调用', icon: Terminal, modes: ['calls', 'repeats'] },
  { label: '诊断事件与恢复', icon: TriangleAlert, modes: ['events', 'recovery'] },
] as const
const modes = ref<ComparisonMode[]>(panels.map((panel) => panel.modes[0]))
const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const compactNumbers = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const dialog = ref<HTMLDialogElement>()
const selectedDetail = ref<{ id: string; mode: ComparisonMode }>()
const hover = ref<{ x: number; y: number; session: string; label: string; value: string; tone: string }>()

const charts = computed(() => panels.map((panel, index) => {
  const mode = modes.value[index]
  const comparison = compareMetric(props.sessions, mode, props.baselineId)
  const config = comparisonModes[mode]
  const legend = config.parts.filter(([, tone], part) =>
    tone !== 'neutral' || comparison.rows.some(({ measure }) => (measure?.parts[part] ?? 0) > 0),
  )
  return { ...panel, mode, config, legend, ...comparison }
}))
type MetricRow = ReturnType<typeof compareMetric>['rows'][number]

const detail = computed(() => {
  const selected = selectedDetail.value
  if (!selected) return
  const comparison = charts.value.find((chart) => chart.mode === selected.mode)
  const row = comparison?.rows.find(({ entry }) => entry.session.id === selected.id)
  if (!comparison || !row) return
  const amounts = row.measure?.parts
  const unallocated = comparison.config.parts.at(-1)?.[1] === 'neutral' && (amounts?.at(-1) ?? 0) > 0
  const parts = comparison.config.parts.flatMap(([label, tone], index) => {
    const amount = amounts?.[index]
    if (amount === undefined || (tone === 'neutral' && amount === 0)) return []
    const value = amount === 0 && unallocated ? '未提供' : formatValue(selected.mode, amount)
    return [{ label, tone, value }]
  })
  return { mode: selected.mode, config: comparison.config, row, parts }
})

function formatValue(mode: ComparisonMode, value: number, compact = false) {
  const { unit } = comparisonModes[mode]
  if (unit === '时间') {
    const abs = Math.abs(value)
    const sign = value < 0 ? '−' : ''
    if (abs < 1000) return abs === 0 ? '0 秒' : `${sign}${numbers.format(abs)} ms`
    const displayed = compact ? Math.round(abs / 1000) * 1000 : abs
    const minutes = Math.floor(displayed / 60_000)
    const seconds = numbers.format((displayed % 60_000) / 1000)
    return minutes ? `${sign}${minutes} 分 ${seconds} 秒` : `${sign}${seconds} 秒`
  }
  if (unit === 'Token') return compact ? compactNumbers.format(value) : `${numbers.format(value)} Token`
  return `${numbers.format(value)} ${unit}`
}

function deltaText(mode: ComparisonMode, row: MetricRow, compact = false) {
  if (row.isBaseline) return '基准'
  if (row.delta === undefined) return row.value === undefined ? '' : '基准无同口径数据'
  if (row.delta === 0) return '持平'
  return `${row.delta > 0 ? '+' : '−'}${formatValue(mode, Math.abs(row.delta), compact)}`
}

function coverageText(entry: ComparisonSession, mode: ComparisonMode) {
  const coverage = entry.tokenCoverage
  if (!coverage?.steps) return '未提供'
  return `${mode === 'fresh' ? coverage.comparable : coverage.reported}/${coverage.steps}`
}

function rowLabel(mode: ComparisonMode, row: MetricRow) {
  const { session } = row.entry
  const value = row.value === undefined ? '未提供' : formatValue(mode, row.value)
  return [props.labels.get(session.id), session.title, comparisonModes[mode].totalLabel, value, deltaText(mode, row)].filter(Boolean).join(' · ')
}

function showSegment(event: PointerEvent, mode: ComparisonMode, row: MetricRow, index: number) {
  if (event.pointerType === 'touch') return
  const value = row.measure?.parts[index]
  if (value === undefined) return
  const [label, tone] = comparisonModes[mode].parts[index]
  hover.value = {
    x: event.clientX,
    y: event.clientY,
    session: props.labels.get(row.entry.session.id) ?? row.entry.session.title,
    label,
    value: formatValue(mode, value),
    tone,
  }
}

async function openDetail(id: string, mode: ComparisonMode) {
  hover.value = undefined
  selectedDetail.value = { id, mode }
  await nextTick()
  dialog.value?.showModal()
}

watch(charts, () => { hover.value = undefined })
</script>

<template>
  <div class="comparison-grid">
    <section v-for="(chart, index) in charts" :key="chart.label" class="panel comparison-metric-panel" :aria-labelledby="'comparison-metric-' + index">
      <header class="comparison-metric-header">
        <div>
          <h3 :id="'comparison-metric-' + index"><component :is="chart.icon" :size="15" aria-hidden="true" /> {{ chart.label }}</h3>
          <p>共同刻度 · {{ chart.config.unit === '时间' ? '分钟与秒' : chart.config.unit }}</p>
        </div>
        <div class="drawer-tabs comparison-modes" role="group" :aria-label="chart.label + '口径'">
          <button v-for="mode in chart.modes" :key="mode" type="button" :aria-pressed="chart.mode === mode" @click="modes[index] = mode">
            {{ comparisonModes[mode].label }}
          </button>
        </div>
      </header>

      <div class="comparison-bars">
        <button
          v-for="row in chart.rows" :key="row.entry.session.id"
          type="button" class="comparison-bar-row" :aria-label="rowLabel(chart.mode, row)"
          @click="openDetail(row.entry.session.id, chart.mode)" @pointerleave="hover = undefined"
        >
          <span class="comparison-bar-name" :class="{ 'is-baseline': row.isBaseline }">{{ labels.get(row.entry.session.id) }}</span>
          <span class="comparison-bar-track" aria-hidden="true">
            <template v-if="row.plotted && chart.max > 0">
              <span
                v-for="(amount, partIndex) in row.measure?.parts" v-show="amount > 0" :key="partIndex"
                class="comparison-bar-segment"
                :style="{ width: `${amount / chart.max * 100}%`, backgroundColor: `var(--comparison-${chart.config.parts[partIndex][1]})` }"
                @pointerenter="showSegment($event, chart.mode, row, partIndex)"
                @pointermove="showSegment($event, chart.mode, row, partIndex)"
                @pointerleave="hover = undefined"
              />
            </template>
          </span>
          <span class="comparison-bar-value">
            <strong>{{ row.value === undefined ? '未提供' : formatValue(chart.mode, row.value, true) }}</strong>
            <small v-if="row.value !== undefined && !row.plotted">口径不同</small>
            <small v-else-if="deltaText(chart.mode, row, true)">{{ deltaText(chart.mode, row, true) }}</small>
          </span>
        </button>
      </div>

      <ul class="comparison-part-legend" :aria-label="chart.label + '构成'">
        <li v-for="[label, tone] in chart.legend" :key="label">
          <span class="comparison-swatch" :style="{ backgroundColor: `var(--comparison-${tone})` }" aria-hidden="true" />{{ label }}
        </li>
      </ul>
      <p v-if="chart.mode === 'execution'" class="comparison-metric-note">已记录的 STEP 时段，扣除重叠的确认等待</p>
      <p v-else-if="chart.mode === 'parts'" class="comparison-metric-note">统计 STEP 内的 PART，其他记录含起止标记</p>
      <p v-else-if="chart.mode === 'repeats'" class="comparison-metric-note">分母为可识别的文件读取和命令调用</p>
      <p v-else-if="chart.mode === 'fresh' || chart.mode === 'reported'" class="comparison-metric-note">
        STEP 用量覆盖<span v-for="entry in sessions" :key="entry.session.id"> · {{ labels.get(entry.session.id) }} {{ coverageText(entry, chart.mode) }}</span>
      </p>
    </section>
  </div>

  <details class="panel comparison-metric-details">
    <summary>原始值与基准差</summary>
    <div class="comparison-table-scroll" tabindex="0" role="region" aria-label="指标原始值与基准差">
      <table class="comparison-table" :style="{ minWidth: `${120 + sessions.length * 135}px` }">
        <thead>
          <tr>
            <th scope="col">指标</th>
            <th v-for="{ session } in sessions" :key="session.id" scope="col" :title="session.title">
              {{ labels.get(session.id) }}<small v-if="session.id === baselineId">基准</small>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="chart in charts" :key="chart.label">
            <th scope="row">{{ chart.config.totalLabel }}</th>
            <td v-for="row in chart.rows" :key="row.entry.session.id">
              <strong>{{ row.value === undefined ? '未提供' : formatValue(chart.mode, row.value) }}</strong>
              <small v-if="row.measure">{{ row.measure.source }}</small>
              <small v-if="deltaText(chart.mode, row)">{{ deltaText(chart.mode, row) }}</small>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>

  <dialog ref="dialog" class="workspace-modal comparison-dialog" aria-labelledby="comparison-detail-heading" @close="selectedDetail = undefined">
    <template v-if="detail">
      <header class="drawer-heading">
        <div>
          <h2 id="comparison-detail-heading">{{ labels.get(detail.row.entry.session.id) }} · {{ detail.config.totalLabel }}</h2>
          <p>{{ detail.row.entry.session.title }}</p>
        </div>
        <button type="button" class="table-icon" title="关闭" aria-label="关闭" autofocus @click="dialog?.close()"><X :size="16" /></button>
      </header>
      <div class="drawer-body">
        <dl v-if="detail.row.measure" class="comparison-detail-fields">
          <template v-for="{ label, tone, value } in detail.parts" :key="label">
            <dt><span class="comparison-swatch" :style="{ backgroundColor: `var(--comparison-${tone})` }" aria-hidden="true" />{{ label }}</dt>
            <dd>{{ value }}</dd>
          </template>
          <dt>合计</dt><dd>{{ formatValue(detail.mode, detail.row.value!) }}</dd>
          <dt>较{{ labels.get(baselineId ?? '') ?? '基准' }}</dt><dd>{{ deltaText(detail.mode, detail.row) }}</dd>
          <template v-if="detail.mode === 'repeats' && detail.row.entry.repeatDetails">
            <dt>重复动作率</dt>
            <dd>{{ detail.row.value ? percent.format((detail.row.measure.parts[1] + detail.row.measure.parts[2]) / detail.row.value) : '—' }}</dd>
            <dt>其中失败后重试</dt><dd>{{ numbers.format(detail.row.entry.repeatDetails.retry) }} 次</dd>
            <dt>可识别 / 记录到的读取与命令</dt><dd>{{ detail.row.value }} / {{ detail.row.entry.repeatDetails.seen }}</dd>
          </template>
          <template v-if="detail.mode === 'fresh' || detail.mode === 'reported'">
            <dt>STEP 用量覆盖</dt><dd>{{ coverageText(detail.row.entry, detail.mode) }}</dd>
          </template>
          <template v-if="detail.mode === 'events' && detail.row.entry.toolCount !== undefined">
            <dt>工具调用总数</dt><dd>{{ numbers.format(detail.row.entry.toolCount) }} 次</dd>
          </template>
        </dl>
        <p v-else class="comparison-metric-note">{{ detail.row.entry.error || '未提供当前口径所需的数据。' }}</p>
        <p v-if="detail.row.measure" class="comparison-metric-note">{{ detail.row.measure.source }}</p>
      </div>
    </template>
  </dialog>

  <Teleport to="body">
    <div v-if="hover" class="comparison-segment-tooltip" role="tooltip"
      :style="{ '--hover-x': hover.x + 'px', top: (hover.y > 72 ? hover.y - 56 : hover.y + 14) + 'px' }">
      <small>{{ hover.session }}</small>
      <div>
        <span class="comparison-swatch" :style="{ backgroundColor: `var(--comparison-${hover.tone})` }" aria-hidden="true" />
        <span>{{ hover.label }}</span><strong>{{ hover.value }}</strong>
      </div>
    </div>
  </Teleport>
</template>
