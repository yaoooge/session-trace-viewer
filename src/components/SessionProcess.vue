<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, Check, Coins, Diff, Info, List, Repeat2, Search, TriangleAlert, X } from 'lucide-vue-next'
import PartDetails from './PartDetails.vue'
import StepTokenChart from './StepTokenChart.vue'
import TimelineItem from './TimelineItem.vue'
import { formatTime } from '@/format/time'
import { analyzeSession, type DiagnosticChain, type DiagnosticKind, type Evidence, type RepeatGroup, type RepeatReason } from '@/model/sessionAnalysis'
import { buildStepTokenPoints, contextCompactions, largestTokenSteps, type StepTokenMarker, type StepTokenPoint } from '@/model/stepTokenUsage'
import type { SessionTrace, TraceStep, TraceStepGroup } from '@/types'

const props = defineProps<{ trace: SessionTrace; groups: TraceStepGroup[] }>()
const emit = defineEmits<{ jump: [step: TraceStep] }>()
const analysis = computed(() => analyzeSession(props.trace, props.groups))
const points = computed(() => buildStepTokenPoints(props.groups))
const chartMarkers = computed(() => {
  const markers = contextCompactions(props.groups)
  const timeouts = new Set(analysis.value.chains.flatMap((chain) => chain.attempts)
    .flatMap((attempt) => attempt.kind === 'timeout' && attempt.step !== undefined ? [attempt.step] : []))
  return [...markers, ...[...timeouts].map<StepTokenMarker>((index) => ({ index, type: 'timeout' }))]
})
const peak = computed(() => largestTokenSteps(points.value, points.value.some((point) => point.context !== undefined) ? 'context' : 'input', 1)[0])
const coverage = computed(() => points.value.filter((point) => point.usage).length)
const repeatCount = computed(() => analysis.value.counts.read.repeated + analysis.value.counts.command.repeated)
const repeatPopulation = computed(() => analysis.value.counts.read.recognized + analysis.value.counts.command.recognized)
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const fmt = new Intl.NumberFormat('zh-CN')
const n = (number?: number) => number === undefined ? '未提供' : fmt.format(number)
const repeatLabels: Record<RepeatReason, string> = { retry: '失败后重试', reread: '修改后重读', retest: '修改后复测', suspected: '疑似冗余', unknown: '用途待确认' }
const resultLabels: Record<DiagnosticKind, string> = { failure: '失败', timeout: '超时', abort: '中止', phase: '阶段失败', partial: '部分成功', unknown: '待确认' }
const stateLabels = { pending: '未观测到恢复', recovered: '已恢复', unknown: '待确认' }
const evidencePane = ref<HTMLElement>()
const evidenceTab = ref<'repeat' | 'diff' | 'edit'>('repeat')
const filter = ref('')
const eventFilter = ref<DiagnosticChain['state'] | 'all'>('all')
const matches = (text: string) => text.toLowerCase().includes(filter.value.trim().toLowerCase())
const repeats = computed(() => analysis.value.repeats.filter((group) => matches(group.label + ' ' + group.scope)))
const files = computed(() => analysis.value.changedFiles?.filter((file) => matches(file.path)))
const edits = computed(() => analysis.value.editedFiles.filter((file) => matches(file.path)))
const visibleChains = computed(() => analysis.value.chains.filter((chain) => eventFilter.value === 'all' || chain.state === eventFilter.value))
type Detail =
  | { type: 'point'; point: StepTokenPoint }
  | { type: 'chain'; chain: DiagnosticChain }
  | { type: 'repeat'; group: RepeatGroup }
  | { type: 'file'; path: string; additions?: number; deletions?: number; calls: Evidence[] }
  | { type: 'part'; evidence: Evidence; initialTab?: 'input' }
  | { type: 'events' | 'definitions' }
const detail = ref<Detail>()
const stepTab = ref<'parts' | 'tokens'>('parts')
const stepPartMaxDuration = computed(() => detail.value?.type === 'point'
  ? detail.value.point.group.steps.reduce((max, part) => Math.max(max, part.durationMs ?? 0), 0)
  : 0)
const stack: Detail[] = []
const dialog = ref<HTMLDialogElement>()
const heading = ref<HTMLElement>()
const trigger = ref<HTMLElement>()
let jumping = false

function label(evidence: Evidence) {
  return (evidence.step === undefined ? '' : 'STEP ' + evidence.step + ' · ') + 'PART ' + evidence.part.index
}

function displayName(part: TraceStep) {
  return part.title || part.toolName || part.label
}

const detailTitle = computed(() => {
  const value = detail.value
  if (!value) return ''
  if (value.type === 'events') return '诊断事件'
  if (value.type === 'definitions') return '数据口径'
  if (value.type === 'point') return 'STEP ' + String(value.point.index).padStart(2, '0')
  if (value.type === 'chain') return value.chain.title
  if (value.type === 'repeat') return value.group.kind === 'command' ? '命令重复记录' : '读取重复记录'
  if (value.type === 'file') return value.path.split(/[\\/]/).at(-1)
  if (value.type === 'part') return displayName(value.evidence.part)
  return ''
})
const location = computed(() => {
  const value = detail.value
  if (value?.type === 'point') return value.point.step
  if (value?.type === 'chain') return value.chain.attempts[0].part
  if (value?.type === 'repeat') return value.group.calls[1].part
  if (value?.type === 'file') return value.calls[0]?.part
  if (value?.type === 'part') return value.evidence.part
})

async function open(value: Detail) {
  if (detail.value) stack.push(detail.value)
  else trigger.value = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  if (value.type === 'point') stepTab.value = 'parts'
  detail.value = value
  await nextTick()
  if (!dialog.value?.open) dialog.value?.showModal()
  heading.value?.focus()
}

function openStepPart(part: TraceStep) {
  if (detail.value?.type !== 'point') return
  void open({
    type: 'part',
    evidence: { part, step: detail.value.point.index },
    initialTab: part.rawInput === undefined ? undefined : 'input',
  })
}

async function back() {
  const leaving = detail.value
  detail.value = stack.pop()
  await nextTick()
  if (detail.value?.type === 'point' && leaving?.type === 'part') {
    const row = document.getElementById('analysis-part-' + leaving.evidence.part.id)
    if (row) {
      row.focus()
      return
    }
  }
  heading.value?.focus()
}

function closed() {
  detail.value = undefined
  stack.length = 0
  if (!jumping) trigger.value?.focus({ preventScroll: true })
  jumping = false
}

function jump(part: TraceStep) {
  jumping = true
  dialog.value?.close()
  emit('jump', part)
}

function selectEvidence(tab: typeof evidenceTab.value, scroll = false) {
  if (tab !== evidenceTab.value) filter.value = ''
  evidenceTab.value = tab
  if (scroll) evidencePane.value?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <div class="process-analysis">
    <div class="process-metrics" aria-label="过程指标">
      <button type="button" class="panel process-metric" @click="selectEvidence('repeat', true)">
        <span class="process-metric-label"><i class="process-icon blue"><Repeat2 :size="15" /></i>重复动作<ArrowUpRight :size="14" /></span>
        <strong>{{ repeatPopulation ? percent.format(repeatCount / repeatPopulation) : '未提供' }}</strong>
        <small v-if="repeatPopulation">{{ repeatCount }} / {{ repeatPopulation }} 次<template v-if="analysis.repeatReasons.retry"> · {{ analysis.repeatReasons.retry }} 次重试</template></small>
        <small v-else>缺少可识别的路径、范围或命令</small>
      </button>
      <button type="button" class="panel process-metric" :disabled="!peak" @click="peak && open({type:'point',point:peak})">
        <span class="process-metric-label"><i class="process-icon violet"><Activity :size="15" /></i>观测上下文峰值<ArrowUpRight :size="14" /></span>
        <strong>{{ n(peak?.context ?? peak?.input) }}</strong>
        <small v-if="peak">STEP {{ peak.index }} · {{ peak.context === undefined ? '原始 input' : '观测输入' }} · {{ coverage }}/{{ points.length }} STEP 有用量</small>
        <small v-else>未记录逐 STEP 输入 Token</small>
      </button>
      <button type="button" class="panel process-metric" @click="selectEvidence('diff', true)">
        <span class="process-metric-label"><i class="process-icon green"><Diff :size="15" /></i>会话改动<ArrowUpRight :size="14" /></span>
        <strong v-if="analysis.changes"><span class="process-positive">+{{ n(analysis.changes.additions) }}</span> <span class="process-negative">−{{ n(analysis.changes.deletions) }}</span></strong>
        <strong v-else>未提供</strong>
        <small v-if="analysis.changes">{{ n(analysis.changes.fileCount) }} 个文件 · {{ analysis.changes.source === 'session' ? '会话摘要' : '用户消息快照' }}</small>
        <small v-else>未记录会话级 diff</small>
      </button>
      <button type="button" class="panel process-metric" @click="open({type:'events'})">
        <span class="process-metric-label"><i class="process-icon red"><TriangleAlert :size="15" /></i>诊断事件<ArrowUpRight :size="14" /></span>
        <strong>{{ analysis.coverage || analysis.eventCount ? n(analysis.eventCount) : '未提供' }}</strong>
        <small v-if="analysis.coverage || analysis.eventCount">{{ analysis.chains.length }} 条关联链 · {{ analysis.chains.filter((chain) => chain.state === 'pending').length }} 条未观测到恢复</small>
        <small v-else>未记录工具调用</small>
      </button>
    </div>

    <div class="process-panels">
      <StepTokenChart :points="points" :markers="chartMarkers" @select="open({type:'point',point:$event})" />
      <section class="panel process-recovery">
        <div class="process-panel-heading">
          <div><h3>异常与恢复</h3><p>按恢复状态和发生顺序排列</p></div>
          <button v-if="analysis.eventCount" type="button" class="process-text-button" @click="open({type:'events'})">查看全部 {{ analysis.eventCount }} 条 <ArrowRight :size="13" /></button>
        </div>
        <ul v-if="analysis.chains.length" class="process-cases">
          <li v-for="chain in analysis.chains.slice(0,4)" :key="chain.id">
            <button type="button" class="process-case" @click="open({type:'chain',chain})">
              <i class="process-icon" :class="chain.state === 'recovered' ? 'green' : chain.state === 'pending' ? 'red' : 'gray'"><Check v-if="chain.recovery" :size="14" /><TriangleAlert v-else :size="14" /></i>
              <span><strong>{{ chain.title }}</strong><small>{{ label(chain.attempts[0]) }} · {{ chain.attempts[0].note }}</small></span>
              <span class="process-status" :class="chain.state">{{ stateLabels[chain.state] }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="process-empty">{{ analysis.coverage ? '没有识别到异常事件' : '未提供可分析的执行结果' }}</p>
      </section>
    </div>

    <section ref="evidencePane" class="panel process-evidence">
      <header class="process-panel-heading">
        <div><h3>动作与改动证据</h3><p v-if="evidenceTab === 'repeat'">重复读文件 {{ analysis.counts.read.repeated }} / {{ analysis.counts.read.recognized }} · 重复命令 {{ analysis.counts.command.repeated }} / {{ analysis.counts.command.recognized }}</p><p v-else-if="evidenceTab === 'diff'">{{ analysis.changes ? n(analysis.changes.fileCount) + ' 个文件 · +' + n(analysis.changes.additions) + ' / −' + n(analysis.changes.deletions) : '未提供会话改动摘要' }}</p><p v-else>{{ analysis.editedFiles.reduce((total, file) => total + file.calls.length, 0) }} 次文件编辑 · {{ analysis.editedFiles.length }} 个文件</p></div>
        <button type="button" class="button secondary" @click="open({type:'definitions'})"><Info :size="14" /> 数据口径</button>
      </header>
      <div class="process-table-toolbar">
        <div class="process-tabs" role="group" aria-label="证据类型">
          <button type="button" :aria-pressed="evidenceTab === 'repeat'" @click="selectEvidence('repeat')">重复动作 <b>{{ analysis.repeats.length }}</b></button>
          <button type="button" :aria-pressed="evidenceTab === 'diff'" @click="selectEvidence('diff')">改动文件 <b v-if="analysis.changedFiles">{{ analysis.changedFiles.length }}</b></button>
          <button type="button" :aria-pressed="evidenceTab === 'edit'" @click="selectEvidence('edit')">编辑热区 <b>{{ analysis.editedFiles.length }}</b></button>
        </div>
        <label class="search-box"><Search :size="14" /><input v-model="filter" type="search" aria-label="筛选证据" placeholder="筛选命令或路径" /></label>
      </div>
      <div v-if="evidenceTab === 'repeat' && repeats.length" class="process-table-wrap">
        <table class="process-table">
          <thead><tr><th scope="col">动作</th><th scope="col">重复原因</th><th scope="col" class="numeric">出现</th><th scope="col">关联步骤</th></tr></thead>
          <tbody><tr v-for="group in repeats" :key="group.key">
            <td class="process-path"><button type="button" class="process-text-button mono" :title="group.label" @click="open({type:'repeat',group})">{{ group.label }}</button><small :title="group.scope">{{ group.scope }}</small></td>
            <td>{{ [...new Set(group.calls.flatMap((call) => call.reason ? [repeatLabels[call.reason]] : []))].join(' · ') }}</td>
            <td class="numeric">{{ group.calls.length }}</td>
            <td>{{ label(group.calls[0]) }} → {{ label(group.calls[group.calls.length - 1]) }}</td>
          </tr></tbody>
        </table>
      </div>
      <div v-else-if="evidenceTab === 'diff' && files?.length" class="process-table-wrap">
        <table class="process-table">
          <thead><tr><th scope="col">文件</th><th scope="col" class="numeric">新增</th><th scope="col" class="numeric">删除</th></tr></thead>
          <tbody><tr v-for="file in files" :key="file.key">
            <td class="process-path"><button type="button" class="process-text-button mono" :title="file.path" @click="open({type:'file',...file})">{{ file.path }}</button></td>
            <td class="numeric process-positive">+{{ n(file.additions) }}</td><td class="numeric process-negative">−{{ n(file.deletions) }}</td>
          </tr></tbody>
        </table>
      </div>
      <div v-else-if="evidenceTab === 'edit' && edits.length" class="process-table-wrap">
        <table class="process-table">
          <thead><tr><th scope="col">文件</th><th scope="col" class="numeric">编辑次数</th><th scope="col">最近步骤</th></tr></thead>
          <tbody><tr v-for="file in edits" :key="file.key">
            <td class="process-path"><button type="button" class="process-text-button mono" :title="file.path" @click="open({type:'file',...analysis.changedFiles?.find((entry) => entry.key === file.key),...file})">{{ file.path }}</button></td>
            <td class="numeric">{{ file.calls.length }}</td><td>{{ label(file.calls[file.calls.length - 1]) }}</td>
          </tr></tbody>
        </table>
      </div>
      <p v-else class="process-empty">{{ filter ? '没有匹配的记录' : evidenceTab === 'repeat' ? (repeatPopulation ? '没有识别到重复动作' : '没有可分组的读文件或命令记录') : evidenceTab === 'diff' ? (analysis.changedFiles ? '没有改动文件' : '未提供可核对的逐文件 diff') : '没有识别到成功的文件编辑' }}</p>
    </section>

    <dialog ref="dialog" class="workspace-drawer process-drawer" aria-labelledby="process-detail-heading" @close="closed" @click.self="dialog?.close()">
      <template v-if="detail">
        <header class="drawer-heading">
          <div>
            <p v-if="detail.type === 'part'" class="eyebrow">{{ label(detail.evidence) }}</p>
            <h2 id="process-detail-heading" ref="heading" tabindex="-1">{{ detailTitle }}</h2>
            <p v-if="detail.type === 'point'" class="process-step-title">{{ detail.point.group.title }}</p>
          </div>
          <button class="table-icon" type="button" aria-label="关闭分析详情" @click="dialog?.close()"><X :size="18" /></button>
        </header>
        <div class="drawer-body" :class="{ 'process-part-body': detail.type === 'part' }">
          <template v-if="detail.type === 'definitions'">
            <dl class="process-definitions">
              <dt>重复动作</dt><dd>读取按路径和范围分组，命令按工作目录和原文分组。每组从第二次起计入重复。已识别读 {{ analysis.counts.read.recognized }} / {{ analysis.counts.read.seen }}，命令 {{ analysis.counts.command.recognized }} / {{ analysis.counts.command.seen }}。</dd>
              <dt>上下文与消耗</dt><dd>优先使用 STEP 完成记录。含缓存输入按可验证的字段关系计算。消耗图使用上报总量，「扣除缓存读」只包含能确认缓存计法的记录。</dd>
              <dt>改动</dt><dd>增删行取会话摘要或可识别的消息快照。编辑次数取成功的编辑调用。</dd>
              <dt>异常与恢复</dt><dd>依据工具状态、退出码、超时或中止字段及结构化阶段结果。按已识别的相同目标关联后续尝试。</dd>
            </dl>
          </template>
          <template v-else-if="detail.type === 'events'">
            <label class="process-event-filter">恢复状态 <select v-model="eventFilter"><option value="all">全部</option><option value="pending">未观测到恢复</option><option value="recovered">已恢复</option><option value="unknown">待确认</option></select></label>
            <p v-if="!visibleChains.length" class="process-empty">没有匹配的关联链</p>
            <ul v-else class="process-detail-list"><li v-for="chain in visibleChains" :key="chain.id"><div><strong>{{ chain.title }}</strong><small>{{ label(chain.attempts[0]) }} · {{ chain.attempts.filter((item) => item.kind).length }} 条事件</small></div><button class="process-text-button" type="button" @click="open({type:'chain',chain})">{{ stateLabels[chain.state] }} <ArrowUpRight :size="13" /></button></li></ul>
          </template>
          <template v-else-if="detail.type === 'chain'">
            <p class="process-detail-summary"><span class="process-status" :class="detail.chain.state">{{ stateLabels[detail.chain.state] }}</span><span v-if="detail.chain.recoveryMs !== undefined">恢复耗时 {{ n(Math.round(detail.chain.recoveryMs / 1000)) }} 秒</span></p>
            <ul class="process-detail-list"><li v-for="attempt in detail.chain.attempts" :key="attempt.part.id"><div><strong>{{ displayName(attempt.part) }}</strong><small>{{ label(attempt) }} · {{ attempt.kind ? resultLabels[attempt.kind] : '后续尝试' }}</small><p>{{ attempt.note }}</p></div><button class="process-text-button" type="button" @click="open({type:'part',evidence:attempt})">证据 <ArrowUpRight :size="13" /></button></li></ul>
          </template>
          <template v-else-if="detail.type === 'repeat'">
            <pre>{{ detail.group.label }}</pre><p class="process-detail-summary">{{ detail.group.scope }}</p>
            <ul class="process-detail-list"><li v-for="call in detail.group.calls" :key="call.part.id"><div><strong>{{ label(call) }}</strong><small>{{ call.reason ? repeatLabels[call.reason] : '首次出现' }}</small></div><button class="process-text-button" type="button" @click="open({type:'part',evidence:call})">证据 <ArrowUpRight :size="13" /></button></li></ul>
          </template>
          <template v-else-if="detail.type === 'file'">
            <p class="process-detail-summary mono">{{ detail.path }}</p>
            <p v-if="detail.additions !== undefined">新增 {{ n(detail.additions) }} · 删除 {{ n(detail.deletions) }}</p>
            <p>显式编辑调用 {{ detail.calls.length }} 次</p>
            <ul class="process-detail-list"><li v-for="call in detail.calls" :key="call.part.id"><div><strong>{{ label(call) }}</strong><small>{{ displayName(call.part) }}</small></div><button class="process-text-button" type="button" @click="open({type:'part',evidence:call})">证据 <ArrowUpRight :size="13" /></button></li></ul>
          </template>
          <template v-else-if="detail.type === 'point'">
            <dl class="process-step-summary">
              <div><dt>PART</dt><dd>{{ n(detail.point.group.steps.length) }}</dd></div>
              <div><dt>工具调用</dt><dd>{{ n(detail.point.group.toolCount) }} 次</dd></div>
              <div><dt>耗时</dt><dd>{{ detail.point.group.durationMs === undefined ? '未提供' : n(detail.point.group.durationMs) + ' ms' }}</dd></div>
            </dl>
            <p v-if="detail.point.group.startMs !== undefined || detail.point.group.endMs !== undefined" class="process-detail-summary mono" aria-label="STEP 起止时间">
              {{ formatTime(detail.point.group.startMs) }} → {{ formatTime(detail.point.group.endMs) }}
            </p>
            <div class="process-tabs process-step-tabs" role="group" aria-label="STEP 详情">
              <button type="button" :aria-pressed="stepTab === 'parts'" @click="stepTab = 'parts'"><List :size="15" /> PART 列表</button>
              <button type="button" :aria-pressed="stepTab === 'tokens'" @click="stepTab = 'tokens'"><Coins :size="15" /> Token</button>
            </div>
            <ul v-if="stepTab === 'parts'" class="process-step-parts" aria-label="STEP 的 PART">
              <li v-for="part in detail.point.group.steps" :key="part.id">
                <TimelineItem
                  :id="'analysis-part-' + part.id"
                  :step="part"
                  :selected="false"
                  :max-duration="stepPartMaxDuration"
                  @select="openStepPart"
                />
              </li>
            </ul>
            <dl v-else class="process-values process-step-tokens">
              <dt>上报总量</dt><dd>{{ n(detail.point.total) }}</dd>
              <dt>扣除缓存读</dt><dd>{{ n(detail.point.withoutCacheRead) }}</dd>
              <dt>观测输入</dt><dd>{{ n(detail.point.context) }}</dd>
              <dt>原始 input</dt><dd>{{ n(detail.point.input) }}</dd>
              <dt>缓存读</dt><dd>{{ n(detail.point.usage?.cacheRead) }}</dd>
              <dt>缓存写</dt><dd>{{ n(detail.point.usage?.cacheWrite) }}</dd>
              <dt>输出</dt><dd>{{ n(detail.point.usage?.output) }}</dd>
              <dt>推理</dt><dd>{{ n(detail.point.usage?.reasoning) }}</dd>
            </dl>
          </template>
          <template v-else-if="detail.type === 'part'">
            <PartDetails
              :key="detail.evidence.part.id"
              :step="detail.evidence.part"
              :initial-tab="detail.initialTab ?? (detail.evidence.part.rawError == null && detail.evidence.part.rawOutput !== undefined ? 'output' : 'content')"
            />
          </template>
        </div>
        <footer class="drawer-footer">
          <button v-if="stack.length" type="button" class="button secondary" @click="back"><ArrowLeft :size="14" /> 返回上一级</button>
          <button v-if="location" type="button" class="button primary" @click="jump(location)"><List :size="15" /> 定位到执行时间线</button>
          <button v-else-if="!stack.length" type="button" class="button secondary" @click="dialog?.close()">关闭</button>
        </footer>
      </template>
    </dialog>
  </div>
</template>
