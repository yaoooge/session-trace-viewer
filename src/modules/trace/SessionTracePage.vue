<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, ref, toRef } from 'vue'
import { ArrowLeft, CalendarClock, ChartSpline, ChevronDown, ChevronsDown, ChevronsUp, Download, FileJson2, FileText, FileUp, Filter, Info, LayoutGrid, List, Pencil, Search, X } from 'lucide-vue-next'
import { countTraceSteps, groupTraceSteps, isExecutionStepGroup, summarizeTraceStepGroups } from '@/domain/trace/stepGroups'
import { buildTaskPhases, taskPhaseForStep, type TraceTaskPhase } from '@/domain/trace/taskPhases'
import { buildDurationTimeline } from '@/domain/trace/durationTimeline'
import { buildStepTokenPoints } from '@/domain/trace/stepTokenUsage'
import { isFailedStep, toolKey } from '@/domain/trace/traceSteps'
import type { SessionTrace, StepType, TraceStep, TraceStepGroup } from '@/domain/trace/types'
import type { TimelineFilter, TimelineStepEntry } from './types'
import DetailPanel from './components/DetailPanel.vue'
import DurationTimeline from './components/DurationTimeline.vue'
import StatsGrid from './components/StatsGrid.vue'
import StepGroup from './components/StepGroup.vue'
import StepSelectionSummary from './components/StepSelectionSummary.vue'
import TaskPhase from './components/TaskPhase.vue'
import TokenBreakdown from './components/TokenBreakdown.vue'

const props = defineProps<{
  trace: SessionTrace
  initialTimeline?: TimelineFilter
  fromGroup: boolean
  isStored: boolean
  canImport: boolean
  error?: string
}>()
const emit = defineEmits<{ back: []; export: []; import: []; rename: [opener: HTMLButtonElement] }>()
const trace = toRef(props, 'trace')
const SessionProcess = defineAsyncComponent(() => import('./components/SessionProcess.vue'))

const timelineDetails = ref<TimelineStepEntry & { part?: TraceStep }>()
const query = ref('')
const selectedTypes = ref<StepType[]>([])
const onlyFailed = ref(props.initialTimeline?.failedOnly ?? false)
const filterOpen = ref(false)
const expandedTaskPhaseIds = ref(new Set<string>())
const selectedGroupIds = ref(new Set<string>())
const timelineTool = ref<string | null | undefined>(props.initialTimeline?.tool)
const timelineHeading = ref<HTMLElement>()
const timelineView = ref<'list' | 'duration'>('list')
const sessionView = ref<'overview' | 'process' | 'timeline'>(props.initialTimeline ? 'timeline' : 'overview')
const processVisited = ref(false)
const sessionViews = [
  { id: 'overview', label: '会话概览', icon: LayoutGrid },
  { id: 'process', label: '过程分析', icon: ChartSpline },
  { id: 'timeline', label: '执行时间线', icon: List },
] as const
const sessionScroll: Partial<Record<typeof sessionView.value, number>> = {}
const traceHeading = ref<HTMLElement>()
const renameButton = ref<HTMLButtonElement>()

const viewLabel = computed(() => sessionViews.find(({ id }) => id === sessionView.value)?.label)
defineExpose({ viewLabel })

const traceFormat = computed(() => {
  if (trace.value.format === 'opencode-json') return 'OpenCode JSON'
  if (trace.value.format === 'harmonybot-markdown') return 'HarmonyBot Markdown'
  return 'JSON'
})

const formattedSessionStart = computed(() => {
  const startedAtMs = trace.value.metadata.startedAtMs
  if (startedAtMs === undefined) return ''
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(startedAtMs)
})

const typeOptions: Array<{ value: StepType; label: string }> = [
  { value: 'tool', label: '工具' },
  { value: 'thought', label: '思考' },
  { value: 'reasoning', label: '推理' },
  { value: 'message', label: '消息' },
  { value: 'text', label: '文本' },
  { value: 'plan', label: '计划' },
  { value: 'step-start', label: '开始' },
  { value: 'step-finish', label: '结束' },
]

const filteredSteps = computed(() => {
  const normalizedQuery = query.value.trim().toLowerCase()
  return trace.value.steps.filter((step) => {
    if (selectedTypes.value.length && !selectedTypes.value.includes(step.type)) return false
    if (onlyFailed.value && !isFailedStep(step)) return false
    if (timelineTool.value !== undefined && (step.type !== 'tool' || toolKey(step) !== timelineTool.value)) return false
    return !normalizedQuery || step.searchText.includes(normalizedQuery)
  })
})

const stepGroups = computed(() => groupTraceSteps(trace.value.steps))
const tokenPoints = computed(() => buildStepTokenPoints(stepGroups.value))
const selectedPoint = computed(() => {
  const group = timelineDetails.value?.group
  return group && isExecutionStepGroup(group) ? tokenPoints.value[group.index - 1] : undefined
})
const filteredStepIds = computed(() => new Set(filteredSteps.value.map((step) => step.id)))
const visibleGroups = computed(() => stepGroups.value
  .map((group) => ({ group, steps: group.steps.filter((step) => filteredStepIds.value.has(step.id)) }))
  .filter((entry) => entry.steps.length))
const visibleGroupIds = computed(() => new Set(visibleGroups.value.map(({ group }) => group.id)))
const usesExecutionStepGroups = computed(() => stepGroups.value.some(isExecutionStepGroup))
const totalTraceStepCount = computed(() => countTraceSteps(trace.value.steps))
const visibleTraceStepCount = computed(() => usesExecutionStepGroups.value
  ? visibleGroups.value.filter(({ group }) => isExecutionStepGroup(group)).length
  : filteredSteps.value.length)
const selectedGroups = computed(() => stepGroups.value.filter((group) => selectedGroupIds.value.has(group.id) && isExecutionStepGroup(group)))
const selectedGroupSummary = computed(() => summarizeTraceStepGroups(selectedGroups.value))
const taskPhases = computed(() => buildTaskPhases(trace.value.steps))
const durationTimeline = computed(() => buildDurationTimeline(
  stepGroups.value, taskPhases.value, trace.value.metadata,
))
const visibleTaskPhases = computed(() => taskPhases.value.flatMap((phase) => {
  const allEntries = stepGroups.value.filter((group) => {
    const lastStep = group.steps.at(-1)
    return lastStep && taskPhaseForStep(taskPhases.value, lastStep.index)?.id === phase.id
  })
  const entries = visibleGroups.value.filter(({ group }) => {
    const lastStep = group.steps.at(-1)
    return lastStep && taskPhaseForStep(taskPhases.value, lastStep.index)?.id === phase.id
  })
  const totalStepCount = usesExecutionStepGroups.value
    ? allEntries.filter(isExecutionStepGroup).length
    : phase.partCount
  const visibleStepCount = usesExecutionStepGroups.value
    ? entries.filter(({ group }) => isExecutionStepGroup(group)).length
    : entries.reduce((total, entry) => total + entry.steps.length, 0)
  return entries.length ? [{ phase, entries, totalStepCount, visibleStepCount }] : []
}))
const allTaskPhasesCollapsed = computed(() =>
  visibleTaskPhases.value.length > 0
  && visibleTaskPhases.value.every(({ phase }) => !expandedTaskPhaseIds.value.has(phase.id)),
)

const typeCounts = computed(() => {
  const counts = new Map<StepType, number>()
  for (const step of trace.value.steps) counts.set(step.type, (counts.get(step.type) ?? 0) + 1)
  return counts
})

function toggleType(type: StepType) {
  selectedTypes.value = selectedTypes.value.includes(type)
    ? selectedTypes.value.filter((item) => item !== type)
    : [...selectedTypes.value, type]
}

function openDurationStep(group: TraceStepGroup) {
  timelineDetails.value = visibleGroups.value.find((entry) => entry.group.id === group.id)
}

async function showSessionView(view: typeof sessionView.value, restoreScroll = true) {
  if (view === sessionView.value) return
  sessionScroll[sessionView.value] = window.scrollY
  sessionView.value = view
  if (view === 'process') processVisited.value = true
  await nextTick()
  if (restoreScroll) window.scrollTo(0, sessionScroll[view] ?? 0)
}

async function locateAnalysisStep(step: TraceStep, openPart: boolean) {
  const group = stepGroups.value.find((entry) => entry.steps.some((part) => part.id === step.id))
  if (!group) return
  query.value = ''
  selectedTypes.value = []
  onlyFailed.value = false
  timelineTool.value = undefined
  timelineView.value = 'list'
  const phase = taskPhaseForStep(taskPhases.value, group.steps.at(-1)?.index ?? step.index)
  if (phase) expandedTaskPhaseIds.value = new Set([...expandedTaskPhaseIds.value, phase.id])
  await showSessionView('timeline', false)
  const target = document.getElementById(group.id)?.querySelector<HTMLButtonElement>('.step-group-main')
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'center' })
  timelineDetails.value = { group, steps: group.steps, part: openPart ? step : undefined }
}

function toggleTaskPhase(phase: TraceTaskPhase) {
  const next = new Set(expandedTaskPhaseIds.value)
  if (next.has(phase.id)) next.delete(phase.id)
  else next.add(phase.id)
  expandedTaskPhaseIds.value = next
}

function toggleGroupSelection(group: TraceStepGroup) {
  const next = new Set(selectedGroupIds.value)
  if (next.has(group.id)) next.delete(group.id)
  else next.add(group.id)
  selectedGroupIds.value = next
}

function clearGroupSelection() {
  selectedGroupIds.value = new Set()
}

function expandVisibleTaskPhases() {
  expandedTaskPhaseIds.value = new Set([
    ...expandedTaskPhaseIds.value,
    ...visibleTaskPhases.value.map(({ phase }) => phase.id),
  ])
}

function toggleAllTaskPhases() {
  if (allTaskPhasesCollapsed.value) {
    expandVisibleTaskPhases()
    return
  }
  const next = new Set(expandedTaskPhaseIds.value)
  for (const { phase } of visibleTaskPhases.value) next.delete(phase.id)
  expandedTaskPhaseIds.value = next
}

if (props.initialTimeline?.tool !== undefined) expandVisibleTaskPhases()

onMounted(() => {
  if (props.initialTimeline) {
    timelineHeading.value?.focus({ preventScroll: true })
    timelineHeading.value?.scrollIntoView({ block: 'start' })
  } else {
    traceHeading.value?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
})
</script>

<template>
  <section class="workspace-header">
    <span class="file-icon"><component :is="trace.format === 'harmonybot-markdown' ? FileText : FileJson2" :size="20" /></span>
    <div class="file-heading">
      <div class="trace-title">
        <h2 ref="traceHeading" tabindex="-1">{{ trace.title }}</h2>
        <button v-if="isStored" ref="renameButton" class="table-icon" type="button" title="重命名会话" aria-label="重命名会话" @click="renameButton && emit('rename', renameButton)"><Pencil :size="14" /></button>
      </div>
      <p class="session-meta"><span>{{ traceFormat }}</span><span>{{ trace.fileName }}</span><span v-if="trace.metadata.model">{{ [trace.metadata.provider, trace.metadata.model].filter(Boolean).join('/') }}</span><span v-if="formattedSessionStart"><CalendarClock :size="13" /> {{ formattedSessionStart }}</span></p>
      <p class="session-directory">工作目录 <code v-if="trace.metadata.directory">{{ trace.metadata.directory }}</code><span v-else>未提供</span></p>
    </div>
    <div class="workspace-actions">
        <button v-if="fromGroup" class="button secondary" @click="emit('back')"><ArrowLeft :size="15" /> 返回分组</button>
        <button v-else class="button secondary" @click="emit('back')"><ArrowLeft :size="15" /> 返回历史</button>
        <button v-if="isStored" class="button secondary" type="button" @click="emit('export')"><Download :size="15" /> 导出会话</button>
        <button v-if="canImport" class="button primary" type="button" @click="emit('import')"><FileUp :size="15" /> 导入会话</button>
    </div>
  </section>

  <section class="dashboard">
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <nav class="process-tabs session-view-tabs" aria-label="会话视图">
      <button v-for="view in sessionViews" :key="view.id" type="button" :aria-current="sessionView === view.id ? 'page' : undefined" @click="showSessionView(view.id)"><component :is="view.icon" :size="15" /> {{ view.label }}</button>
    </nav>
    <div v-show="sessionView === 'overview'">
    <StatsGrid :trace="trace" :duration-breakdown="durationTimeline.breakdown" />

    <div v-if="trace.warnings.length" class="warning-stack">
      <details open>
        <summary><Info :size="15" /> 数据完整性提示 <span>{{ trace.warnings.length }}</span><ChevronDown :size="14" /></summary>
        <ul><li v-for="warning in trace.warnings" :key="warning">{{ warning }}</li></ul>
      </details>
    </div>

    <section class="overview-grid">
      <article class="panel token-overview">
        <div class="panel-heading"><h3>Token 构成</h3><span v-if="trace.tokens.source === 'reported'">原始数据</span></div>
        <TokenBreakdown :usage="trace.tokens" />
      </article>
      <article class="panel type-overview">
        <div class="panel-heading"><h3>STEP 内容构成</h3><span>共 {{ trace.steps.length.toLocaleString('zh-CN') }} 个 PART</span></div>
        <div class="type-bars">
          <div v-for="option in typeOptions.filter((item) => typeCounts.get(item.value))" :key="option.value">
            <span>{{ option.label }}</span>
            <i><b :style="{ width: `${((typeCounts.get(option.value) ?? 0) / trace.steps.length) * 100}%` }" /></i>
            <strong>{{ typeCounts.get(option.value) }}</strong>
          </div>
        </div>
      </article>
    </section>
    </div>

    <SessionProcess v-if="processVisited" v-show="sessionView === 'process'" :trace="trace" :groups="stepGroups"
      :timeline="durationTimeline" :points="tokenPoints" @jump="locateAnalysisStep" />

    <section v-if="sessionView === 'timeline'" class="trace-panel panel">
      <div class="trace-toolbar">
        <div>
          <h3 ref="timelineHeading" tabindex="-1" class="timeline-heading">执行时间线 <span>{{ visibleTraceStepCount }} / {{ totalTraceStepCount }} STEP</span></h3>
        </div>
        <div class="toolbar-controls">
          <div class="timeline-view-switch" role="group" aria-label="时间线视图">
            <button type="button" :aria-pressed="timelineView === 'list'" @click="timelineView = 'list'">列表</button>
            <button type="button" :aria-pressed="timelineView === 'duration'" @click="timelineView = 'duration'">耗时图</button>
          </div>
          <button v-if="timelineView === 'list' && taskPhases.length" class="button secondary group-toggle" @click="toggleAllTaskPhases">
            <ChevronsDown v-if="allTaskPhasesCollapsed" :size="15" />
            <ChevronsUp v-else :size="15" />
            {{ allTaskPhasesCollapsed ? '全部 Task 展开' : '全部 Task 折叠' }}
          </button>
          <label class="search-box"><Search :size="15" /><input v-model="query" type="search" aria-label="搜索命令、文件或输出" placeholder="搜索命令、文件或输出" /><button v-if="query" aria-label="清空搜索" @click="query = ''"><X :size="13" /></button></label>
          <button class="button secondary" :class="{ active: onlyFailed }" :aria-pressed="onlyFailed" type="button" @click="onlyFailed = !onlyFailed">仅异常</button>
          <div class="filter-wrap">
            <button class="button secondary" :class="{ active: selectedTypes.length || onlyFailed || timelineTool !== undefined }" @click="filterOpen = !filterOpen"><Filter :size="15" /> 筛选 <span v-if="selectedTypes.length">{{ selectedTypes.length }}</span></button>
            <div v-if="filterOpen" class="filter-popover">
              <p>步骤类型</p>
              <div class="filter-chips">
                <button v-for="option in typeOptions" :key="option.value" :class="{ active: selectedTypes.includes(option.value) }" @click="toggleType(option.value)">{{ option.label }} <span>{{ typeCounts.get(option.value) ?? 0 }}</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-if="timelineTool !== undefined" class="timeline-tool-filter">
        <span>工具 · <strong>{{ timelineTool ?? '未命名工具' }}</strong><template v-if="onlyFailed"> · 仅异常</template></span>
        <button type="button" class="button secondary" @click="timelineTool = undefined; onlyFailed = false"><X :size="14" /> 清除工具筛选</button>
      </div>
      <StepSelectionSummary v-if="selectedGroupSummary.stepCount" :summary="selectedGroupSummary" @clear="clearGroupSelection" />
      <DurationTimeline v-if="timelineView === 'duration'" :timeline="durationTimeline" :visible-ids="visibleGroupIds" :metadata="trace.metadata" @open-step="openDurationStep" />
      <div v-else-if="visibleGroups.length" class="timeline-list" :class="{ 'has-task-phases': taskPhases.length }">
        <template v-if="taskPhases.length">
          <TaskPhase
            v-for="entry in visibleTaskPhases"
            :key="entry.phase.id"
            :phase="entry.phase"
            :collapsed="!expandedTaskPhaseIds.has(entry.phase.id)"
            :visible-step-count="entry.visibleStepCount"
            :total-step-count="entry.totalStepCount"
            @toggle="toggleTaskPhase"
          >
            <StepGroup
              v-for="groupEntry in entry.entries"
              :key="groupEntry.group.id"
              :group="groupEntry.group"
              :visible-count="groupEntry.steps.length"
              :selectable="isExecutionStepGroup(groupEntry.group)"
              :selected="selectedGroupIds.has(groupEntry.group.id)"
              @open="timelineDetails = groupEntry"
              @select="toggleGroupSelection"
            />
          </TaskPhase>
        </template>
        <template v-else>
          <StepGroup
            v-for="entry in visibleGroups"
            :key="entry.group.id"
            :group="entry.group"
            :visible-count="entry.steps.length"
            :selectable="isExecutionStepGroup(entry.group)"
            :selected="selectedGroupIds.has(entry.group.id)"
            @open="timelineDetails = entry"
            @select="toggleGroupSelection"
          />
        </template>
      </div>
      <div v-else class="empty-state"><Search :size="24" /><h3>没有匹配步骤</h3><p>调整关键词或筛选条件后重试。</p></div>
    </section>
  </section>
  <DetailPanel :selection="timelineDetails" :point="selectedPoint" @close="timelineDetails = undefined" />
</template>
