<script setup lang="ts">
import { computed, nextTick, ref, toRef } from 'vue'
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, Check, Diff, Info, List, Repeat2, Search, TriangleAlert, X } from 'lucide-vue-next'
import PartDetails from './PartDetails.vue'
import FileDetails from './FileDetails.vue'
import DurationBreakdown from './DurationBreakdown.vue'
import { formatElapsed } from '../processFormat'
import type { buildDurationTimeline } from '@/domain/trace/durationTimeline'
import SessionToolUsage from './SessionToolUsage.vue'
import StepDetails from './StepDetails.vue'
import StepTokenChart from './StepTokenChart.vue'
import { analyzeSession, type DiagnosticAttempt, type DiagnosticChain, type DiagnosticKind, type Evidence, type RepeatGroup, type RepeatReason } from '@/domain/trace/sessionAnalysis'
import { summarizeToolUsage, type ToolUsage } from '@/domain/trace/sessionToolUsage'
import { contextCompactions, largestTokenSteps, type StepTokenMarker, type StepTokenPoint } from '@/domain/trace/stepTokenUsage'
import { isFailedStep, toolKey } from '@/domain/trace/traceSteps'
import { asRecord } from '@/domain/trace/values'
import type { FileDiffSummary, SessionTrace, TraceStep, TraceStepGroup } from '@/domain/trace/types'

const props = defineProps<{
  trace: SessionTrace
  groups: TraceStepGroup[]
  points: StepTokenPoint[]
  timeline: ReturnType<typeof buildDurationTimeline>
}>()
const emit = defineEmits<{ jump: [step: TraceStep, openPart: boolean] }>()
const analysis = computed(() => analyzeSession(props.trace, props.groups))
const changes = computed(() => analysis.value.changes)
const changeSource = computed(() => {
  if (changes.value?.source === 'message') return '用户消息快照'
  return changes.value?.overridesZeroSummary ? '会话文件明细' : '会话摘要'
})
const tools = computed(() => summarizeToolUsage(props.groups))
const points = toRef(props, 'points')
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
const resultLabels: Record<DiagnosticKind, string> = { failure: '失败', timeout: '已超时', abort: '已中止', phase: '阶段失败', partial: '部分成功', unknown: '结果待确认' }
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
  | { type: 'tool'; tool: ToolUsage }
  | ({ type: 'file'; path: string; calls: Evidence[]; showEdits?: boolean } & Partial<FileDiffSummary>)
  | { type: 'part'; evidence: Evidence; initialTab?: 'input' }
  | { type: 'events' | 'definitions' }
const detail = ref<Detail>()
const stepDetails = ref<InstanceType<typeof StepDetails>>()
const stack: Detail[] = []
const dialog = ref<HTMLDialogElement>()
const heading = ref<HTMLElement>()
const trigger = ref<HTMLElement>()
let jumping = false

function label(evidence: Evidence) {
  const group = evidence.step === undefined ? '会话上下文' : 'STEP ' + String(evidence.step).padStart(2, '0')
  return group + ' · PART ' + evidence.part.index
}

function displayName(part: TraceStep) {
  return part.title || part.toolName || part.label
}

function attemptLabel(attempt: DiagnosticAttempt) {
  if (attempt.kind === 'failure' && attempt.exitCode !== undefined) return `退出码 ${n(attempt.exitCode)}`
  return attempt.kind ? resultLabels[attempt.kind] : '后续尝试'
}

function chainLabel(chain: DiagnosticChain) {
  if (!chain.recovery) return attemptLabel(chain.attempts[0])
  return chain.recovery.kind === 'partial' ? '重试部分成功' : '重试成功'
}

function callSummary(part: TraceStep) {
  const title = part.title?.trim()
  if (title && title.toLowerCase() !== toolKey(part)) return title
  const input = asRecord(part.rawInput)
  return [input?.filePath, input?.file_path, input?.path, input?.command, input?.cmd, input?.pattern, input?.query]
    .find((value): value is string => typeof value === 'string' && value.trim() !== '')
}

const detailTitle = computed(() => {
  const value = detail.value
  if (!value) return ''
  if (value.type === 'events') return '诊断事件'
  if (value.type === 'definitions') return '数据口径'
  if (value.type === 'point') return 'STEP ' + String(value.point.index).padStart(2, '0')
  if (value.type === 'chain') return value.chain.title
  if (value.type === 'repeat') return value.group.kind === 'command' ? '命令重复记录' : '读取重复记录'
  if (value.type === 'tool') return value.tool.name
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
  if (detail.value?.type === 'point' && leaving?.type === 'part' && stepDetails.value) {
    stepDetails.value.focusPart(leaving.evidence.part)
    return
  }
  if ((detail.value?.type === 'tool' || detail.value?.type === 'file') && leaving?.type === 'part') {
    const call = document.getElementById('process-' + detail.value.type + '-call-' + leaving.evidence.part.id)
    if (call) {
      call.focus()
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
  const openPart = detail.value?.type !== 'point'
  jumping = true
  dialog.value?.close()
  emit('jump', part, openPart)
}

async function selectEvidence(tab: typeof evidenceTab.value, scroll = false) {
  if (tab !== evidenceTab.value) filter.value = ''
  evidenceTab.value = tab
  if (scroll) {
    await nextTick()
    evidencePane.value?.scrollIntoView({ block: 'start' })
  }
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
        <strong v-if="changes"><span class="process-positive">+{{ n(changes.additions) }}</span> <span class="process-negative">−{{ n(changes.deletions) }}</span></strong>
        <strong v-else>未提供</strong>
        <small v-if="changes">{{ n(changes.fileCount) }} 个文件 · {{ changeSource }}</small>
        <small v-else>未记录会话级 diff</small>
      </button>
      <button type="button" class="panel process-metric" @click="open({type:'events'})">
        <span class="process-metric-label"><i class="process-icon red"><TriangleAlert :size="15" /></i>诊断事件<ArrowUpRight :size="14" /></span>
        <strong>{{ analysis.coverage || analysis.eventCount ? n(analysis.eventCount) : '未提供' }}</strong>
        <small v-if="analysis.coverage || analysis.eventCount">{{ n(analysis.chains.length) }} 组诊断记录</small>
        <small v-else>未记录工具调用</small>
      </button>
    </div>

    <DurationBreakdown :timeline="timeline" />

    <div class="process-panels">
      <StepTokenChart :points="points" :markers="chartMarkers" @select="open({type:'point',point:$event})" />
      <section class="panel process-recovery">
        <div class="process-panel-heading">
          <h3>异常记录</h3>
          <button v-if="analysis.eventCount" type="button" class="process-text-button" @click="open({type:'events'})">查看全部 <ArrowRight :size="13" /></button>
        </div>
        <ul v-if="analysis.chains.length" class="process-cases">
          <li v-for="chain in analysis.chains.slice(0,4)" :key="chain.id">
            <button type="button" class="process-case" @click="open({type:'chain',chain})">
              <i class="process-icon" :class="chain.state === 'recovered' ? 'green' : chain.state === 'pending' ? 'red' : 'gray'"><Check v-if="chain.recovery" :size="14" /><TriangleAlert v-else :size="14" /></i>
              <span><strong>{{ chain.title }}</strong><small>{{ label(chain.attempts[0]) }}<template v-if="chain.recovery"> · {{ attemptLabel(chain.attempts[0]) }}</template></small></span>
              <span class="process-status" :class="chain.state">{{ chainLabel(chain) }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="process-empty">{{ analysis.coverage ? '没有识别到异常事件' : '未提供可分析的执行结果' }}</p>
      </section>
    </div>

    <SessionToolUsage :tools="tools" @select="open({ type: 'tool', tool: $event })"
      @inspect="open({ type: 'part', evidence: $event })" />

    <section ref="evidencePane" class="panel process-evidence">
      <header class="process-panel-heading">
        <div>
          <h3>动作与改动证据</h3>
          <p v-if="evidenceTab === 'repeat'">重复读文件 {{ analysis.counts.read.repeated }} / {{ analysis.counts.read.recognized }} · 重复命令 {{ analysis.counts.command.repeated }} / {{ analysis.counts.command.recognized }}</p>
          <p v-else-if="evidenceTab === 'diff'">
            <template v-if="changes">
              {{ n(changes.fileCount) }} 个文件 · +{{ n(changes.additions) }} / −{{ n(changes.deletions) }} · {{ changeSource }}<template v-if="changes.overridesZeroSummary">（会话摘要为 0）</template>
            </template>
            <template v-else>未提供会话改动摘要</template>
          </p>
          <p v-else>{{ analysis.editedFiles.reduce((total, file) => total + file.calls.length, 0) }} 次文件编辑 · {{ analysis.editedFiles.length }} 个文件</p>
        </div>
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
            <td class="process-path">
              <button type="button" class="process-text-button file-link" :title="file.path" aria-haspopup="dialog" @click="open({type:'file',...file})">
                <span class="mono">{{ file.path }}</span><span v-if="file.diff" class="diff-label">Diff</span>
              </button>
            </td>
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

    <dialog ref="dialog" class="workspace-drawer process-drawer" :class="{ 'diff-drawer': detail?.type === 'file' && detail.diff }" aria-labelledby="process-detail-heading" @close="closed" @click.self="dialog?.close()">
      <template v-if="detail">
        <header class="drawer-heading">
          <div>
            <p v-if="detail.type === 'part'" class="eyebrow">{{ label(detail.evidence) }}</p>
            <h2 id="process-detail-heading" ref="heading" tabindex="-1" :class="{ mono: detail.type === 'tool' }">{{ detailTitle }}</h2>
            <p v-if="detail.type === 'point'" class="process-step-title">{{ detail.point.group.title }}</p>
            <p v-else-if="detail.type === 'tool'">{{ n(detail.tool.calls.length) }} 次调用 · {{ n(detail.tool.steps.size) }} 个 STEP<template v-if="detail.tool.contextCount"> · {{ n(detail.tool.contextCount) }} 次在会话上下文</template></p>
          </div>
          <button class="table-icon" type="button" aria-label="关闭分析详情" @click="dialog?.close()"><X :size="18" /></button>
        </header>
        <div class="drawer-body" :class="{ 'process-part-body': detail.type === 'part', 'file-body': detail.type === 'file' }">
          <template v-if="detail.type === 'definitions'">
            <dl class="process-definitions">
              <dt>重复动作</dt><dd>读取按路径和范围分组，命令按工作目录和原文分组。每组从第二次起计入重复。已识别读 {{ analysis.counts.read.recognized }} / {{ analysis.counts.read.seen }}，命令 {{ analysis.counts.command.recognized }} / {{ analysis.counts.command.seen }}。</dd>
              <dt>上下文与消耗</dt><dd>优先使用 STEP 完成记录。含缓存输入按可验证的字段关系计算。消耗图使用上报总量，「扣除缓存读」只包含能确认缓存计法的记录。</dd>
              <dt>上下文增量</dt><dd>下一 STEP 观测输入减去当前 STEP 上报总量，包含工具回包和消息包装。负值表示上下文缩短。净变化仅累加可比的相邻步骤，跳过用户消息、上下文压缩、模型或会话切换、请求重叠和用量无法核实的情况。同一步内多个工具共享该增量，不能据此分别计算工具消耗。</dd>
              <dt>改动</dt><dd>优先采用会话摘要。若摘要缺失或文件数、增删行数均为 0，先查会话的逐文件明细，再查唯一一条用户消息的快照。编辑热区单独统计成功的编辑调用。</dd>
              <dt>异常与重试</dt><dd>根据日志显示退出码、中止、超时等结果。只有匹配到同一目标的后续尝试，且日志记录了成功结果，才标示重试成功。</dd>
              <dt>工具统计</dt><dd>按工具名称归组，每条工具记录计一次。同一 STEP 内的多次调用分别计数。STEP 外的记录标为会话上下文。</dd>
            </dl>
          </template>
          <template v-else-if="detail.type === 'events'">
            <label class="process-event-filter">诊断结果 <select v-model="eventFilter"><option value="all">全部</option><option value="pending">无成功重试记录</option><option value="recovered">重试成功或部分成功</option><option value="unknown">结果待确认</option></select></label>
            <p v-if="!visibleChains.length" class="process-empty">没有匹配的记录</p>
            <ul v-else class="process-detail-list"><li v-for="chain in visibleChains" :key="chain.id"><div><strong>{{ chain.title }}</strong><small>{{ label(chain.attempts[0]) }} · {{ chain.attempts.filter((item) => item.kind).length }} 条事件</small></div><button class="process-text-button" type="button" @click="open({type:'chain',chain})">{{ chainLabel(chain) }} <ArrowUpRight :size="13" /></button></li></ul>
          </template>
          <template v-else-if="detail.type === 'chain'">
            <p class="process-detail-summary"><span class="process-status" :class="detail.chain.state">{{ chainLabel(detail.chain) }}</span><span v-if="detail.chain.recoveryMs !== undefined">首次异常至重试结果 {{ n(Math.round(detail.chain.recoveryMs / 1000)) }} 秒</span></p>
            <ul class="process-detail-list"><li v-for="attempt in detail.chain.attempts" :key="attempt.part.id"><div><strong>{{ displayName(attempt.part) }}</strong><small>{{ label(attempt) }} · {{ attemptLabel(attempt) }}</small><p>{{ attempt.note }}</p></div><button class="process-text-button" type="button" @click="open({type:'part',evidence:attempt})">证据 <ArrowUpRight :size="13" /></button></li></ul>
          </template>
          <template v-else-if="detail.type === 'repeat'">
            <pre>{{ detail.group.label }}</pre><p class="process-detail-summary">{{ detail.group.scope }}</p>
            <ul class="process-detail-list"><li v-for="call in detail.group.calls" :key="call.part.id"><div><strong>{{ label(call) }}</strong><small>{{ call.reason ? repeatLabels[call.reason] : '首次出现' }}</small></div><button class="process-text-button" type="button" @click="open({type:'part',evidence:call})">证据 <ArrowUpRight :size="13" /></button></li></ul>
          </template>
          <template v-else-if="detail.type === 'tool'">
            <ul class="process-tool-calls">
              <li v-for="call in detail.tool.calls" :key="call.part.id">
                <button
                  :id="'process-tool-call-' + call.part.id"
                  type="button"
                  class="process-tool-call"
                  @click="open({ type: 'part', evidence: call })"
                >
                  <span class="process-tool-call-body">
                    <strong class="mono">{{ label(call) }} · {{ formatElapsed(call.durationMs) }}</strong>
                    <small v-if="callSummary(call.part)">{{ callSummary(call.part) }}</small>
                  </span>
                  <span class="process-status" :class="isFailedStep(call.part) ? 'pending' : 'unknown'">{{ call.part.status || '未提供状态' }}</span>
                  <ArrowRight :size="14" aria-hidden="true" />
                </button>
              </li>
            </ul>
          </template>
          <FileDetails v-else-if="detail.type === 'file'" v-model:show-edits="detail.showEdits" :file="detail" :source="changeSource" :edit-count="detail.calls.length">
            <ul class="process-detail-list">
              <li v-for="call in detail.calls" :key="call.part.id">
                <div><strong>{{ label(call) }}</strong><small>{{ displayName(call.part) }}</small></div>
                <button :id="'process-file-call-' + call.part.id" class="process-text-button" type="button" @click="open({type:'part',evidence:call})">证据 <ArrowUpRight :size="13" /></button>
              </li>
            </ul>
          </FileDetails>
          <template v-else-if="detail.type === 'point'">
            <StepDetails ref="stepDetails" :group="detail.point.group" :point="detail.point" @select="openStepPart" />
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

<style scoped>
.process-path .file-link { display: inline-flex; gap: 8px; }
.file-link .mono { overflow: hidden; text-overflow: ellipsis; }
.diff-label { flex: none; padding: 1px 5px; border-radius: 4px; color: var(--brand-deep); background: var(--brand-soft); font-size: 11px; }
.process-drawer.diff-drawer { width: min(860px, 100%); }
.file-body { display: flex; flex-direction: column; min-width: 0; }
.process-tool-calls { list-style: none; margin: 0; padding: 0; }
.process-tool-calls li + li { border-top: 1px solid var(--line); }
.process-tool-call { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, max-content) auto; align-items: center; gap: 8px; width: 100%; padding: 10px 4px; border: 0; background: transparent; text-align: left; cursor: pointer; }
.process-tool-call:hover { background: var(--brand-soft); }
.process-tool-call:focus-visible { outline-offset: -2px; }
.process-tool-call-body { min-width: 0; }
.process-tool-call-body strong { font-size: 12px; }
.process-tool-call-body small { display: block; overflow-wrap: anywhere; margin-top: 4px; color: var(--muted); font-size: 12px; line-height: 1.45; white-space: normal; }
.process-tool-call .process-status { max-width: 84px; overflow: hidden; text-overflow: ellipsis; }
.process-tool-call > svg { color: var(--brand-deep); }
</style>
