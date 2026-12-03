<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import { init, use, type ComposeOption, type EChartsType } from 'echarts/core'
import { BarChart, type BarSeriesOption } from 'echarts/charts'
import { GridComponent, TooltipComponent, type GridComponentOption, type TooltipComponentOption } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { formatDateTime } from '@/format/time'
import { buildComparisonChart, type ComparisonMetric, type ComparisonSession } from '@/model/sessionComparison'
import type { StoredSession } from '@/types'

use([BarChart, GridComponent, TooltipComponent, SVGRenderer])

type ChartOption = ComposeOption<BarSeriesOption | GridComponentOption | TooltipComponentOption>
type MetricColumn = ReturnType<typeof buildComparisonChart>[number]
type MetricRow = MetricColumn['rows'][number]

const props = defineProps<{ sessions: ComparisonSession[]; baselineId?: string; colors: ReadonlyMap<string, string> }>()
const emit = defineEmits<{ openTimeline: [session: StoredSession] }>()
const chartHost = ref<HTMLDivElement>()
const columns = computed(() => buildComparisonChart(props.sessions, props.baselineId))
const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const percents = new Intl.NumberFormat('zh-CN', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2 })
let chart: EChartsType | undefined
let observer: ResizeObserver | undefined

function shortId(id: string) {
  return id.length > 10 ? `…${id.slice(-8)}` : id
}

function sessionDetails(entry: ComparisonSession) {
  const { session, startedAtMs, model } = entry
  const time = `${startedAtMs === undefined ? '导入' : '开始'} ${formatDateTime(startedAtMs ?? session.uploadedAt).slice(0, 19)}`
  return [session.title, session.id, time, model].filter(Boolean).join(' · ')
}

function formatValue(metric: ComparisonMetric, value: number) {
  if (metric !== 'duration') return numbers.format(value)
  const magnitude = Math.abs(value)
  if (magnitude < 1000) return `${numbers.format(value)} ms`
  const minutes = Math.floor(magnitude / 60_000)
  const seconds = numbers.format((magnitude % 60_000) / 1000)
  const time = minutes ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`
  return value < 0 ? `−${time}` : time
}

function valueText(metric: ComparisonMetric, row: MetricRow) {
  return row.value === undefined ? '未提供' : formatValue(metric, row.value)
}

function deltaText(metric: ComparisonMetric, row: MetricRow) {
  if (row.isBaseline) return '基准'
  if (row.value === undefined) return ''
  if (row.delta === undefined) return '基准无同口径数据'
  if (row.delta === 0) return '持平'
  const amount = `${row.delta > 0 ? '+' : ''}${formatValue(metric, row.delta)}`
  return row.relative === undefined ? amount : `${amount}（${percents.format(row.relative)}）`
}

function tooltipContent(column: MetricColumn) {
  const content = document.createElement('div')
  content.className = 'comparison-tooltip'
  const heading = document.createElement('strong')
  heading.textContent = column.label
  content.append(heading)
  column.rows.forEach((row) => {
    const { session } = row.entry
    const line = document.createElement('div')
    line.className = 'comparison-tooltip-row'
    const swatch = document.createElement('span')
    swatch.className = 'comparison-swatch'
    swatch.style.backgroundColor = props.colors.get(session.id) ?? ''
    const text = document.createElement('span')
    text.textContent = `${session.title} · ${shortId(session.id)}  ${valueText(column.metric, row)}`
    const detail = document.createElement('small')
    detail.textContent = [row.source, deltaText(column.metric, row), row.value !== undefined && row.percent === null ? '未绘制' : '']
      .filter(Boolean).join(' · ')
    text.append(detail)
    line.append(swatch, text)
    content.append(line)
  })
  return content
}

function render() {
  const option: ChartOption = {
    animation: false,
    grid: { top: 12, right: 10, bottom: 28, left: 46 },
    xAxis: {
      type: 'category',
      data: columns.value.map(({ label }) => label),
      axisLabel: { interval: 0, fontSize: 11, color: '#4e5869' },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: '#b9c3d0' } },
    },
    yAxis: {
      type: 'value', min: 0, max: 100, interval: 25,
      axisLabel: { formatter: '{value}%', fontSize: 11, color: '#4e5869' },
      splitLine: { lineStyle: { color: '#dfe4ec' } },
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      confine: true,
      padding: [8, 10],
      formatter: (params) => {
        const entry = Array.isArray(params) ? params[0] : params
        const column = entry && columns.value[entry.dataIndex]
        return column ? tooltipContent(column) : ''
      },
    },
    series: props.sessions.map(({ session }, index) => ({
      id: session.id,
      name: session.title,
      type: 'bar',
      barMaxWidth: 28,
      itemStyle: { color: props.colors.get(session.id), borderRadius: [3, 3, 0, 0] },
      data: columns.value.map(({ rows }) => rows[index].percent),
    })),
  }
  chart?.setOption(option, { notMerge: true })
}

onMounted(() => {
  if (!chartHost.value) return
  chart = init(chartHost.value, undefined, { renderer: 'svg' })
  render()
  observer = new ResizeObserver(() => chart?.resize())
  observer.observe(chartHost.value)
})
watch([columns, () => props.colors], render, { flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  chart?.dispose()
})
</script>

<template>
  <figure class="comparison-chart" aria-labelledby="comparison-chart-heading">
    <figcaption class="sr-only" id="comparison-chart-heading">五项指标对比柱状图，100% 为各指标同口径最大值</figcaption>
    <div class="comparison-chart-scroll" tabindex="0" role="region" aria-label="指标对比图">
      <div ref="chartHost" class="comparison-chart-plot" :style="{ minWidth: `${60 + sessions.length * 70}px` }" aria-hidden="true" />
    </div>
    <ul class="comparison-legend" aria-label="对比 Session">
      <li v-for="entry in sessions" :key="entry.session.id">
        <button type="button" :title="sessionDetails(entry)" @click="emit('openTimeline', entry.session)">
          <span class="comparison-swatch" :style="{ backgroundColor: colors.get(entry.session.id) }" aria-hidden="true" />
          <strong>{{ entry.session.title }}</strong>
          <small>{{ shortId(entry.session.id) }}<template v-if="entry.session.id === baselineId"> · 基准</template></small>
          <ArrowUpRight :size="13" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <section class="comparison-metric-details" aria-labelledby="comparison-values-heading">
      <h3 id="comparison-values-heading">原始值与基准差</h3>
      <div class="comparison-table-scroll" tabindex="0" role="region" aria-label="指标原始值与基准差">
        <table class="comparison-table" :style="{ minWidth: `${120 + sessions.length * 155}px` }">
          <thead>
            <tr>
              <th scope="col">指标</th>
              <th v-for="{ session } in sessions" :key="session.id" scope="col">
                <span class="comparison-swatch" :style="{ backgroundColor: colors.get(session.id) }" aria-hidden="true" />
                {{ session.title }} <small>{{ shortId(session.id) }}</small>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="column in columns" :key="column.metric">
              <th scope="row">{{ column.label }}</th>
              <td v-for="row in column.rows" :key="row.entry.session.id">
                <strong :title="row.entry.error">{{ valueText(column.metric, row) }}</strong>
                <small v-if="row.source">{{ row.source }}</small>
                <small v-if="deltaText(column.metric, row)">{{ deltaText(column.metric, row) }}</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </figure>
</template>
