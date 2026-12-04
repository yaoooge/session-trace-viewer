<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import { ChevronDown, ChevronRight, List, LoaderCircle, Settings2, Sparkles, X } from 'lucide-vue-next'
import { runAiComparison } from '@/platform/aiComparisonClient'
import { aiInputBudget, inputBytes, maxAiRequestBytes, type AiCoverage, type AiEvent, type AiMetric, type AiProvider, type AiReport } from '@/platform/aiProtocol'
import { aiMetricLabels, buildAiInput, type AiStepEvidence } from '../aiInput'
import type { ComparisonSession } from '../sessionComparison'

const props = defineProps<{ sessions: ComparisonSession[]; baselineId?: string; labels: ReadonlyMap<string, string>; provider?: AiProvider }>()
const emit = defineEmits<{ settings: []; step: [evidence: AiStepEvidence, opener: HTMLElement] }>()

type Snapshot = ReturnType<typeof buildAiInput>
type LogEntry = { time: Date; level: 'info' | 'warning' | 'error'; message: string }
const preview = shallowRef<{ snapshot: Snapshot; provider: AiProvider; key: string }>()
const report = shallowRef<{ snapshot: Snapshot; report: AiReport; coverage: AiCoverage; provider: AiProvider; key: string }>()
const progress = shallowRef<Extract<AiEvent, { type: 'progress' }>>()
const running = ref(false)
const message = ref('')
const failed = ref(false)
const taskGoal = ref('')
const metricOpen = ref('')
const evidenceOpen = ref('')
const openedRaw = ref(new Set<string>())
const confirmHeading = ref<HTMLElement>()
const newButton = ref<HTMLButtonElement>()
const logOpen = ref(false)
const runLog = ref<LogEntry[]>([])
const logViewport = ref<HTMLElement>()
let request: AbortController | undefined
const identities = new WeakMap<ComparisonSession['session'], number>()
let nextIdentity = 0
const scopeKey = computed(() => JSON.stringify([props.baselineId, props.sessions.map(({ session }) => {
  if (!identities.has(session)) identities.set(session, ++nextIdentity)
  return identities.get(session)
})]))
const canAnalyze = computed(() => !!props.baselineId && props.sessions.length >= 2)
const previewStale = computed(() => preview.value && (preview.value.key !== scopeKey.value || preview.value.provider.revision !== props.provider?.revision))
const size = computed(() => preview.value ? inputBytes({ providerId: preview.value.provider.id, providerRevision: preview.value.provider.revision,
  input: { ...preview.value.snapshot.input, taskGoal: taskGoal.value.trim() } }) : 0)
const segmented = computed(() => preview.value && size.value > aiInputBudget(preview.value.provider.contextTokens))
const shownMetrics = computed(() => {
  const input = report.value?.snapshot.input
  return input?.metrics.filter((metric) => metric.session !== input.baseline && ['wall', 'waiting', 'fresh'].includes(metric.kind)) ?? []
})
const metricsById = computed(() => new Map(report.value?.snapshot.input.metrics.map((item) => [item.id, item])))
const numbers = new Intl.NumberFormat('zh-CN')
const logTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

async function scrollLogToEnd() {
  await nextTick()
  const viewport = logViewport.value
  if (logOpen.value && viewport) viewport.scrollTop = viewport.scrollHeight
}

function addLog(level: LogEntry['level'], message: string) {
  const viewport = logViewport.value
  const following = viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 24
  runLog.value.push({ time: new Date(), level, message })
  if (logOpen.value && following) void scrollLogToEnd()
}

function toggleLog() {
  logOpen.value = !logOpen.value
  if (logOpen.value) void scrollLogToEnd()
}

function display(value: number | null, unit: AiMetric['unit'], signed = false) {
  if (value === null) return '未提供'
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : ''
  if (unit !== 'ms') return sign + numbers.format(Math.abs(value))
  const seconds = Math.abs(value) / 1000
  if (seconds > 0 && seconds < 1) return `${sign}${Math.abs(value)}ms`
  const minutes = Math.floor(seconds / 60)
  return `${sign}${minutes ? `${minutes}分` : ''}${Number((seconds % 60).toFixed(minutes ? 0 : 1))}秒`
}

async function prepare() {
  if (!props.provider) { emit('settings'); return }
  if (!props.baselineId || !canAnalyze.value || running.value) return
  message.value = ''
  try {
    preview.value = { key: scopeKey.value, provider: props.provider, snapshot: buildAiInput(props.sessions, props.baselineId, props.labels) }
    openedRaw.value = new Set()
    await nextTick()
    confirmHeading.value?.focus()
  } catch (error) {
    failed.value = true
    message.value = error instanceof Error ? error.message : '会话无法读取。'
  }
}

function closePreview() { preview.value = undefined; newButton.value?.focus() }

function showRaw(id: string, event: Event) {
  if (event.target instanceof HTMLDetailsElement && event.target.open) openedRaw.value.add(id)
}

async function generate() {
  const chosen = preview.value
  if (!chosen || previewStale.value || size.value > maxAiRequestBytes || running.value) return
  const controller = new AbortController()
  request = controller
  running.value = true
  failed.value = false
  message.value = ''
  progress.value = undefined
  runLog.value = []
  addLog('info', `已提交 ${chosen.snapshot.input.sessions.length} 条会话。`)
  preview.value = undefined
  try {
    const input = { ...chosen.snapshot.input, taskGoal: taskGoal.value.trim() || undefined }
    const result = await runAiComparison(chosen.provider, input, controller.signal, (event) => {
      if (request !== controller || controller.signal.aborted) return
      if (event.type === 'progress') progress.value = event
      else addLog(event.level, event.message)
    })
    if (controller.signal.aborted) return
    if (chosen.key !== scopeKey.value) {
      message.value = '分析范围已变化，请按当前选择重新分析。'
      addLog('warning', '报告已返回，但分析范围已变化。')
      return
    }
    report.value = { ...chosen, report: result.report, coverage: result.coverage }
    metricOpen.value = ''
    evidenceOpen.value = ''
    addLog('info', '报告已生成。')
  } catch (error) {
    if (controller.signal.aborted) return
    failed.value = true
    message.value = error instanceof Error ? error.message : '分析失败。'
    addLog('error', message.value)
  } finally {
    if (request === controller) { running.value = false; request = undefined }
  }
}

function cancel() {
  if (!request || request.signal.aborted) return
  request.abort()
  failed.value = false
  message.value = '已取消分析。'
  addLog('info', message.value)
}

function openStep(id: string, event: MouseEvent) {
  const evidence = report.value?.snapshot.evidence.get(id)
  if (evidence && event.currentTarget instanceof HTMLElement) emit('step', evidence, event.currentTarget)
}

function evidenceLabel(id: string) {
  const metric = metricsById.value.get(id)
  return metric ? `${metric.session} · ${aiMetricLabels[metric.kind]}` : report.value?.snapshot.evidence.get(id)?.label ?? id
}

onBeforeUnmount(() => request?.abort())
</script>

<template>
  <section class="ai-comparison" aria-label="AI 分析">
    <div class="ai-actions">
      <button type="button" class="button secondary" @click="emit('settings')"><Settings2 :size="15" /> 模型设置</button>
      <button type="button" class="button secondary" aria-controls="ai-run-log" :aria-expanded="logOpen" @click="toggleLog"><List :size="15" /> 分析日志</button>
      <button ref="newButton" type="button" class="button primary" :disabled="!canAnalyze || running" :aria-expanded="!!preview" @click="prepare"><Sparkles :size="15" /> 新建分析</button>
    </div>
    <p v-if="!canAnalyze" class="comparison-empty">至少勾选 2 条会话才能分析。</p>
    <p v-else-if="!provider && !report" class="comparison-empty">尚未配置模型。</p>
    <section v-if="preview" class="ai-confirm" aria-labelledby="ai-confirm-heading">
      <header class="ai-heading"><h3 id="ai-confirm-heading" ref="confirmHeading" tabindex="-1">确认分析范围</h3><button type="button" class="table-icon" title="收起确认区" aria-label="收起确认区" @click="closePreview"><X :size="16" /></button></header>
      <dl class="ai-preview-fields">
        <div><dt>目标服务</dt><dd>{{ preview.provider.url }} · {{ preview.provider.model }}</dd></div>
        <div><dt>范围</dt><dd>{{ preview.snapshot.input.sessions.length }} 条会话 · 基准 {{ preview.snapshot.input.baseline }}</dd></div>
        <div><dt>读取方式</dt><dd>{{ segmented ? '按原文分段读取' : '完整会话直读' }}</dd></div>
      </dl>
      <p>完整会话将发送至上述服务，包含对话、推理记录、工具输入输出和日志。</p>
      <p v-if="preview.provider.allowInsecureHttp" class="ai-http-warning">此地址使用明文 HTTP，API Key 和会话内容不会加密。</p>
      <details class="ai-raw"><summary>查看完整会话内容</summary>
        <details v-for="session in preview.snapshot.input.sessions" :key="session.id" @toggle="showRaw(session.id, $event)">
          <summary>{{ session.id }} · {{ preview.snapshot.names.get(session.id) }}</summary>
          <pre v-if="openedRaw.has(session.id)" tabindex="0">{{ session.content }}</pre>
        </details>
      </details>
      <div class="ai-confirm-actions">
        <label class="group-field">任务目标（可选）<input v-model="taskGoal" maxlength="500" /></label>
        <button type="button" class="button primary" :disabled="!!previewStale || size > maxAiRequestBytes" @click="generate">生成报告</button>
      </div>
      <p v-if="previewStale || size > maxAiRequestBytes" class="drawer-error" role="alert">{{ previewStale ? '选择或模型已变化，请重新确认。' : '所选会话超过 8 MiB，请减少选择。' }}</p>
    </section>
    <div v-if="running" class="ai-status" role="status"><LoaderCircle :size="16" class="ai-spinner" />
      <span>{{ progress?.phase === 'read' ? `正在读取分段 · ${progress.completed} / ${progress.total}` : '正在对比会话' }}</span>
      <button type="button" class="button secondary" @click="cancel">取消分析</button>
    </div>
    <p v-if="message" class="ai-status" :class="{ 'ai-failure': failed }" :role="failed ? 'alert' : 'status'">{{ message }}</p>
    <div v-show="logOpen" id="ai-run-log" ref="logViewport" class="ai-run-log" role="log" aria-label="本次分析日志" tabindex="0">
      <p v-if="!runLog.length">暂无分析日志。</p>
      <ol v-else>
        <li v-for="(entry, index) in runLog" :key="index" :class="`ai-log-${entry.level}`">
          <time :datetime="entry.time.toISOString()">{{ logTime.format(entry.time) }}</time><span>{{ entry.message }}</span>
        </li>
      </ol>
    </div>
    <template v-if="report">
      <p v-if="report.key !== scopeKey" class="ai-status" role="status">分析范围已变化。此报告对应 {{ [...report.snapshot.names.keys()].join('、') }}，以 {{ report.snapshot.input.baseline }} 为基准。</p>
      <p>{{ report.report.summary.text }}</p>
      <div v-if="shownMetrics.length" class="ai-metrics" aria-label="报告指标">
        <div class="ai-metric-header" aria-hidden="true"><span>指标</span><span>{{ report.snapshot.input.baseline }} · 基准</span><span>对比值</span><span>差值</span></div>
        <template v-for="metric in shownMetrics" :key="metric.id">
          <button type="button" class="ai-metric-row" :aria-controls="`ai-detail-${metric.id}`" :aria-expanded="metricOpen === metric.id" @click="metricOpen = metricOpen === metric.id ? '' : metric.id">
            <span>{{ metric.session }} · {{ aiMetricLabels[metric.kind] }}</span><span>{{ display(metric.baselineValue, metric.unit) }}</span><span>{{ display(metric.value, metric.unit) }}</span><strong>{{ display(metric.delta, metric.unit, true) }}</strong><ChevronDown :size="14" />
          </button>
          <dl v-show="metricOpen === metric.id" :id="`ai-detail-${metric.id}`" class="ai-metric-detail comparison-detail-fields"><dt>对比会话</dt><dd>{{ report.snapshot.names.get(metric.session) }}</dd><dt>数据口径</dt><dd>{{ metric.source }}</dd><template v-if="metric.coverage"><dt>STEP 用量覆盖</dt><dd>{{ metric.coverage.observed }} / {{ metric.coverage.total }}</dd></template></dl>
        </template>
      </div>
      <h3>优化建议</h3>
      <p v-if="!report.report.recommendations.length">本次分析未给出有足够证据的建议。</p>
      <article v-for="(item, index) in report.report.recommendations" :key="index" class="ai-recommendation">
        <header class="ai-heading"><h4>{{ item.title }}</h4><span :class="{ 'ai-priority-high': item.priority === 'high' }">{{ { high: '高优先', medium: '中优先', low: '低优先' }[item.priority] }}</span></header>
        <dl class="ai-advice"><dt>发现</dt><dd>{{ item.finding }}</dd><dt>为什么重要</dt><dd>{{ item.impact }}</dd><dt>怎么改</dt><dd>{{ item.action }}</dd></dl>
        <div class="ai-references">
          <template v-for="id in item.evidenceIds" :key="id">
            <button v-if="metricsById.has(id)" type="button" :aria-expanded="evidenceOpen === `${index}:${id}`" @click="evidenceOpen = evidenceOpen === `${index}:${id}` ? '' : `${index}:${id}`">{{ evidenceLabel(id) }} <ChevronDown :size="14" /></button>
            <button v-else type="button" aria-haspopup="dialog" @click="openStep(id, $event)">{{ evidenceLabel(id) }} <ChevronRight :size="14" /></button>
          </template>
        </div>
        <template v-for="id in item.evidenceIds" :key="`detail-${id}`">
          <dl v-if="evidenceOpen === `${index}:${id}` && metricsById.get(id)" class="ai-metric-detail comparison-detail-fields">
            <dt>数据口径</dt><dd>{{ metricsById.get(id)?.source }}</dd><dt>基准差</dt><dd>{{ display(metricsById.get(id)!.delta, metricsById.get(id)!.unit, true) }}</dd>
          </dl>
        </template>
      </article>
      <details class="ai-report-notes" :open="report.coverage.missing.length > 0">
        <summary>数据说明 <span>{{ report.provider.model }}</span></summary>
        <p>记录覆盖 {{ report.coverage.completed }} / {{ report.coverage.total }} {{ report.coverage.segmented ? '段' : '条' }}</p>
        <p v-if="report.coverage.segmented">终稿核对原文 {{ report.coverage.checked.length }} 处。</p>
        <p v-if="report.coverage.missing.length">缺失分段 {{ report.coverage.missing.join('、') }}</p>
        <ul v-if="report.report.limitations.length"><li v-for="limitation in report.report.limitations" :key="limitation">{{ limitation }}</li></ul>
      </details>
    </template>
  </section>
</template>
