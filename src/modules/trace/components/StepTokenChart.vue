<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUpRight, ChartNoAxesColumn, ChartSpline } from 'lucide-vue-next'
import { init, use, type ComposeOption, type EChartsType } from 'echarts/core'
import { BarChart, LineChart, type BarSeriesOption, type LineSeriesOption } from 'echarts/charts'
import { DataZoomComponent, GridComponent, MarkLineComponent, TooltipComponent, type DataZoomComponentOption, type GridComponentOption, type TooltipComponentOption } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { largestTokenSteps, type StepTokenMarker, type StepTokenPoint } from '@/domain/trace/stepTokenUsage'

use([BarChart, LineChart, GridComponent, TooltipComponent, MarkLineComponent, DataZoomComponent, CanvasRenderer])

type ChartOption = ComposeOption<LineSeriesOption | BarSeriesOption | GridComponentOption | TooltipComponentOption | DataZoomComponentOption>
type Metric = 'context' | 'input' | 'total' | 'withoutCacheRead'
const props = defineProps<{ points: StepTokenPoint[]; markers: StepTokenMarker[] }>()
const emit = defineEmits<{ select: [point: StepTokenPoint] }>()
const mode = ref<'context' | 'consumption'>('context')
const inputOnly = ref(false)
const excludeCache = ref(false)
const host = ref<HTMLDivElement>()
const number = new Intl.NumberFormat('zh-CN')
const labels: Record<Metric, string> = { context: '观测输入', input: '原始 input', total: '上报总量', withoutCacheRead: '扣除缓存读' }
const markerLabels = { compaction: '上下文压缩', timeout: '工具超时' }
const hasContext = computed(() => props.points.some((point) => point.context !== undefined))
const hasAdjustedTotal = computed(() => props.points.some((point) => point.withoutCacheRead !== undefined))
const metric = computed<Metric>(() => mode.value === 'context'
  ? inputOnly.value || !hasContext.value ? 'input' : 'context'
  : excludeCache.value ? 'withoutCacheRead' : 'total')
const largest = computed(() => largestTokenSteps(props.points, metric.value, mode.value === 'context' ? 1 : 3))
const count = computed(() => props.points.filter((point) => point[metric.value] !== undefined).length)
const isConsumption = computed(() => mode.value === 'consumption')
const markerTypes = computed(() => [...new Set(props.markers.map((marker) => marker.type))])
let chart: EChartsType | undefined
let observer: ResizeObserver | undefined

function stepLabel(point: StepTokenPoint) {
  return 'STEP ' + String(point.index).padStart(3, '0')
}

function render() {
  const key = metric.value
  const zoomed = props.points.length > 100
  const values = props.points.map((point) => point[key] ?? '-')
  const peak = largest.value[0]
  const option: ChartOption = {
    animation: false,
    grid: { top: 16, right: 14, bottom: zoomed ? 55 : 29, left: 48 },
    xAxis: {
      type: 'category',
      data: props.points.map((point) => point.index),
      axisLabel: { fontSize: 10, color: '#5f616f', hideOverlap: true },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: '#d8dce5' } },
    },
    yAxis: {
      type: 'value', min: 0, splitNumber: 4,
      axisLabel: { color: '#5f616f', fontSize: 10, formatter: (value: number) => value >= 1_000_000 ? (value / 1_000_000) + 'm' : value >= 1_000 ? (value / 1_000) + 'k' : String(value) },
      splitLine: { lineStyle: { color: '#e8e9f0' } },
    },
    dataZoom: zoomed ? [{ type: 'slider', height: 15, bottom: 7, showDetail: false, filterMode: 'none', brushSelect: false, borderColor: '#e3e4ea', fillerColor: '#6246ea20' }] : [],
    tooltip: {
      trigger: 'axis', confine: true, axisPointer: { type: isConsumption.value ? 'shadow' : 'line' },
      formatter: (params) => {
        const entry = Array.isArray(params) ? params[0] : params
        const point = entry && props.points[entry.dataIndex]
        if (!point) return ''
        const result = document.createElement('div')
        const title = document.createElement('strong')
        title.textContent = stepLabel(point)
        result.append(title, document.createElement('br'))
        result.append(labels[key] + ' · ' + (point[key] === undefined ? '未提供' : number.format(point[key]) + ' Token'))
        if (point.usage?.cacheRead !== undefined) {
          result.append(document.createElement('br'), '缓存读 · ' + number.format(point.usage.cacheRead))
        }
        if (!isConsumption.value) {
          const events = props.markers.filter((marker) => marker.index === point.index).map((marker) => markerLabels[marker.type])
          if (events.length) result.append(document.createElement('br'), events.join(' · '))
        }
        return result
      },
    },
    series: isConsumption.value ? [{
      type: 'bar', barMaxWidth: 18,
      data: values.map((value, index) => ({ value, itemStyle: { color: props.points[index] === peak ? '#452ec4' : '#846bf3', borderRadius: [2, 2, 0, 0] } })),
    }] : [{
      type: 'line', data: values, connectNulls: false, showSymbol: props.points.length <= 100,
      symbolSize: (_value, params) => props.points[params.dataIndex] === peak ? 8 : 3,
      lineStyle: { width: 2, color: '#6246ea' }, itemStyle: { color: '#6246ea' },
      areaStyle: { color: '#e8e1ff', opacity: 0.78 },
      markLine: {
        silent: true, symbol: 'none', label: { show: false },
        data: props.markers.map((marker) => ({
          xAxis: String(marker.index),
          lineStyle: { color: marker.type === 'timeout' ? '#9b6518' : '#526677', type: 'dashed' },
        })),
      },
    }],
  }
  chart?.setOption(option, { notMerge: true })
}

onMounted(() => {
  if (!host.value) return
  chart = init(host.value, undefined, { renderer: 'canvas' })
  chart.getZr().on('click', ({ offsetX, offsetY }) => {
    const pixel = [offsetX, offsetY]
    if (!chart?.containPixel({ gridIndex: 0 }, pixel)) return
    const [index] = chart.convertFromPixel({ gridIndex: 0 }, pixel) as number[]
    const point = props.points[Math.round(index)]
    if (point) emit('select', point)
  })
  observer = new ResizeObserver(() => chart?.resize())
  observer.observe(host.value)
  render()
})
watch([() => props.points, () => props.markers, metric], render, { flush: 'post' })
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose() })
</script>

<template>
  <section class="panel process-chart-panel" aria-label="STEP Token 分析">
    <header class="process-chart-heading">
      <div class="process-tabs" role="group" aria-label="Token 图表">
        <button type="button" :aria-pressed="mode === 'context'" @click="mode = 'context'"><ChartSpline :size="15" /> 上下文曲线</button>
        <button type="button" :aria-pressed="mode === 'consumption'" @click="mode = 'consumption'"><ChartNoAxesColumn :size="15" /> Token 消耗</button>
      </div>
      <div v-if="hasContext && !isConsumption" class="timeline-view-switch" role="group" aria-label="上下文口径">
        <button type="button" :aria-pressed="!inputOnly" @click="inputOnly = false">含缓存</button>
        <button type="button" :aria-pressed="inputOnly" @click="inputOnly = true">原始 input</button>
      </div>
      <div v-else-if="hasAdjustedTotal && isConsumption" class="timeline-view-switch" role="group" aria-label="消耗口径">
        <button type="button" :aria-pressed="!excludeCache" @click="excludeCache = false">上报总量</button>
        <button type="button" :aria-pressed="excludeCache" @click="excludeCache = true">扣除缓存读</button>
      </div>
    </header>
    <p class="process-chart-summary">
      {{ isConsumption ? '单 STEP 消耗 · ' + labels[metric] : '单次模型请求输入 · 窗口上限未提供' }}
      <span v-if="points.length">{{ count }} / {{ points.length }} STEP 有数据</span>
    </p>
    <div class="process-chart-body">
      <div ref="host" class="process-chart" role="img" :aria-label="labels[metric] + '，' + count + ' 个 STEP 有记录'" />
      <p v-if="!count" class="process-chart-empty">未提供逐 STEP {{ isConsumption ? '消耗' : '输入' }} Token</p>
    </div>
    <footer v-if="largest.length" class="process-chart-footer">
      <span>{{ isConsumption ? '用量最多' : '峰值' }}</span>
      <button v-for="point in largest" :key="point.step.id" type="button" class="process-chip" @click="emit('select', point)">
        {{ stepLabel(point) }} <strong>{{ number.format(point[metric]!) }}</strong><ArrowUpRight :size="12" />
      </button>
      <span v-for="marker in (isConsumption ? [] : markerTypes)" :key="marker" class="process-chart-marker" :class="marker">{{ markerLabels[marker] }}</span>
    </footer>
    <details v-if="count" class="process-chart-data">
      <summary>逐 STEP 数据</summary>
      <div class="process-table-wrap">
        <table class="process-table">
          <thead><tr><th scope="col">步骤</th><th scope="col" class="numeric">{{ labels[metric] }}</th></tr></thead>
          <tbody><tr v-for="point in points" :key="point.step.id"><td><button type="button" class="process-text-button" @click="emit('select', point)">{{ stepLabel(point) }}</button></td><td class="numeric">{{ point[metric] === undefined ? '未提供' : number.format(point[metric]!) }}</td></tr></tbody>
        </table>
      </div>
    </details>
  </section>
</template>
