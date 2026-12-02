<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, ref } from 'vue'
import {
  ArrowLeft,
  CalendarClock,
  ChartSpline,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  FileUp,
  FileJson2,
  FileText,
  Filter,
  Info,
  LayoutGrid,
  List,
  PanelsTopLeft,
  Search,
  Workflow,
  X,
} from 'lucide-vue-next'
import ImportDrawer from '@/components/ImportDrawer.vue'
import StatsGrid from '@/components/StatsGrid.vue'
import TimelineItem from '@/components/TimelineItem.vue'
import StepGroup from '@/components/StepGroup.vue'
import StepSelectionSummary from '@/components/StepSelectionSummary.vue'
import TaskPhase from '@/components/TaskPhase.vue'
import DetailPanel from '@/components/DetailPanel.vue'
import SessionLibrary from '@/components/SessionLibrary.vue'
import SessionHistory from '@/components/SessionHistory.vue'
import SessionComparison from '@/components/SessionComparison.vue'
import TokenBreakdown from '@/components/TokenBreakdown.vue'
import DurationTimeline from '@/components/DurationTimeline.vue'
import { fetchSessionById, type SessionDatabaseSource } from '@/api/sessionApi'
import { parseSession } from '@/parser/sessionParser'
import { countTraceSteps, groupTraceSteps, isExecutionStepGroup, summarizeTraceStepGroups } from '@/model/stepGroups'
import { buildTaskPhases, taskPhaseForStep } from '@/model/taskPhases'
import { buildDurationTimeline } from '@/model/durationTimeline'
import { comparisonLimit, summarizeSession, type ToolMetric } from '@/model/sessionComparison'
import { isFailedStep, toolKey } from '@/model/traceSteps'
import { deleteStoredSession, listStoredSessions, saveStoredSession } from '@/storage/sessionStore'
import type { TraceTaskPhase } from '@/model/taskPhases'
import type { SessionTrace, StepType, StoredSession, TraceStep, TraceStepGroup } from '@/types'

const SessionProcess = defineAsyncComponent(() => import('@/components/SessionProcess.vue'))

const trace = ref<SessionTrace>()
const selectedStep = ref<TraceStep>()
const query = ref('')
const selectedTypes = ref<StepType[]>([])
const onlyFailed = ref(false)
const error = ref('')
const importOpen = ref(false)
const historyLoading = ref(true)
const loading = ref(false)
const sessionIdLoading = ref(false)
const sessionIdError = ref('')
const filterOpen = ref(false)
const storedSessions = ref<StoredSession[]>([])
const activeSessionId = ref<string>()
const collapsedGroupIds = ref<Set<string>>(new Set())
const expandedTaskPhaseIds = ref<Set<string>>(new Set())
const selectedGroupIds = ref<Set<string>>(new Set())
const comparisonIds = ref<string[]>([])
const comparisonBaselineId = ref<string>()
const comparisonToolMetric = ref<ToolMetric>('calls')
const comparisonOpen = ref(false)
const fromComparison = ref(false)
const timelineTool = ref<string | null>()
const timelineHeading = ref<HTMLElement>()
const timelineView = ref<'list' | 'duration'>('list')
const sessionView = ref<'overview' | 'process' | 'timeline'>('overview')
const processVisited = ref(false)
const locatedStepId = ref<string>()
const sessionViews = [
  { id: 'overview', label: '会话概览', icon: LayoutGrid },
  { id: 'process', label: '过程分析', icon: ChartSpline },
  { id: 'timeline', label: '执行时间线', icon: List },
] as const
const sessionScroll: Partial<Record<typeof sessionView.value, number>> = {}
const traceHeading = ref<HTMLElement>()
const removeDialog = ref<HTMLDialogElement>()
const pendingRemoval = ref<StoredSession>()
const removing = ref(false)
const importedPaths = computed(() => storedSessions.value.flatMap(({ databasePath }) => databasePath ? [databasePath] : []))
const traceFormat = computed(() => {
  if (trace.value?.format === 'opencode-json') return 'OpenCode JSON'
  if (trace.value?.format === 'harmonybot-markdown') return 'HarmonyBot Markdown'
  return 'JSON'
})

const comparisonSessions = computed(() => {
  if (!comparisonOpen.value) return []
  const byId = new Map(storedSessions.value.map((session) => [session.id, session]))
  return comparisonIds.value.flatMap((id) => {
    const session = byId.get(id)
    return session ? [summarizeSession(session)] : []
  })
})

const formattedSessionStart = computed(() => {
  const startedAtMs = trace.value?.metadata.startedAtMs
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
  if (!trace.value) return []
  const normalizedQuery = query.value.trim().toLowerCase()
  return trace.value.steps.filter((step) => {
    if (selectedTypes.value.length && !selectedTypes.value.includes(step.type)) return false
    if (onlyFailed.value && !isFailedStep(step)) return false
    if (timelineTool.value !== undefined && (step.type !== 'tool' || toolKey(step) !== timelineTool.value)) return false
    return !normalizedQuery || step.searchText.includes(normalizedQuery)
  })
})

const maxDuration = computed(() => Math.max(0, ...filteredSteps.value.map((step) => step.durationMs ?? 0)))
const stepGroups = computed(() => groupTraceSteps(trace.value?.steps ?? []))
const filteredStepIds = computed(() => new Set(filteredSteps.value.map((step) => step.id)))
const visibleGroups = computed(() => stepGroups.value
  .map((group) => ({ group, steps: group.steps.filter((step) => filteredStepIds.value.has(step.id)) }))
  .filter((entry) => entry.steps.length))
const visibleGroupIds = computed(() => new Set(visibleGroups.value.map(({ group }) => group.id)))
const usesExecutionStepGroups = computed(() => stepGroups.value.some(isExecutionStepGroup))
const totalTraceStepCount = computed(() => countTraceSteps(trace.value?.steps ?? []))
const visibleTraceStepCount = computed(() => usesExecutionStepGroups.value
  ? visibleGroups.value.filter(({ group }) => isExecutionStepGroup(group)).length
  : filteredSteps.value.length)
const selectedGroups = computed(() => stepGroups.value.filter((group) => selectedGroupIds.value.has(group.id) && isExecutionStepGroup(group)))
const selectedGroupSummary = computed(() => summarizeTraceStepGroups(selectedGroups.value))
const taskPhases = computed(() => buildTaskPhases(trace.value?.steps ?? []))
const durationTimeline = computed(() => buildDurationTimeline(
  stepGroups.value, taskPhases.value, trace.value?.metadata ?? { durationSource: 'missing' },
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
const allGroupsCollapsed = computed(() =>
  visibleGroups.value.length > 0 && visibleGroups.value.every(({ group }) => collapsedGroupIds.value.has(group.id)),
)
const allTaskPhasesCollapsed = computed(() =>
  visibleTaskPhases.value.length > 0
  && visibleTaskPhases.value.every(({ phase }) => !expandedTaskPhaseIds.value.has(phase.id)),
)

const typeCounts = computed(() => {
  const counts = new Map<StepType, number>()
  for (const step of trace.value?.steps ?? []) counts.set(step.type, (counts.get(step.type) ?? 0) + 1)
  return counts
})

async function loadFile(file: File) {
  if (!file || loading.value || sessionIdLoading.value) return
  loading.value = true
  error.value = ''
  try {
    const content = await file.text()
    await loadContent(content, file.name, file.size)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    loading.value = false
  }
}

async function loadContent(content: string, fileName: string, size: number, preferredId?: string, databasePath?: string) {
  const parsed = parseSession(content, fileName)
  const id = preferredId ?? await contentId(content)
  const existingTitle = storedSessions.value.find((session) => session.id === id)?.title
  if (existingTitle) parsed.title = existingTitle
  await saveStoredSession({
    id,
    fileName,
    title: parsed.title,
    format: parsed.format,
    uploadedAt: Date.now(),
    size,
    stepCount: countTraceSteps(parsed.steps),
    content,
    databasePath,
  })
  storedSessions.value = await listStoredSessions()
  showTrace(parsed, id)
}

async function loadSessionId(sessionId: string, database?: SessionDatabaseSource) {
  if (loading.value || sessionIdLoading.value) return
  sessionIdLoading.value = true
  error.value = ''
  sessionIdError.value = ''
  try {
    const { content, databasePath } = await fetchSessionById(sessionId, database)
    const customPath = database?.path ? databasePath ?? database.path : undefined
    const storedId = customPath ? `${sessionId}:${await contentId(customPath)}` : sessionId
    await loadContent(content, `${sessionId}.json`, new Blob([content]).size, storedId, customPath)
  } catch (cause) {
    sessionIdError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    sessionIdLoading.value = false
  }
}

async function contentId(content: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  return [...new Uint8Array(digest)].slice(0, 12).map((value) => value.toString(16).padStart(2, '0')).join('')
}

function openStored(session: StoredSession) {
  try {
    const parsed = parseSession(session.content, session.fileName)
    parsed.title = session.title
    showTrace(parsed, session.id)
    return true
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
    return false
  }
}

function showTrace(parsed: SessionTrace, id: string) {
  importOpen.value = false
  comparisonOpen.value = false
  fromComparison.value = false
  activeSessionId.value = id
  trace.value = parsed
  selectedStep.value = undefined
  query.value = ''
  selectedTypes.value = []
  onlyFailed.value = false
  timelineTool.value = undefined
  timelineView.value = 'list'
  sessionView.value = 'overview'
  processVisited.value = false
  locatedStepId.value = undefined
  delete sessionScroll.overview
  delete sessionScroll.process
  delete sessionScroll.timeline
  filterOpen.value = false
  collapsedGroupIds.value = defaultCollapsedGroups(parsed.steps)
  expandedTaskPhaseIds.value = new Set()
  selectedGroupIds.value = new Set()
  error.value = ''
  void nextTick(() => {
    traceHeading.value?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  })
}

function removeComparisonSelection(id: string) {
  comparisonIds.value = comparisonIds.value.filter((selected) => selected !== id)
  if (comparisonBaselineId.value === id) comparisonBaselineId.value = comparisonIds.value[0]
}

function toggleComparisonSelection(id: string) {
  if (comparisonIds.value.includes(id)) {
    removeComparisonSelection(id)
  } else if (comparisonIds.value.length < comparisonLimit) {
    comparisonIds.value = [...comparisonIds.value, id]
    comparisonBaselineId.value ??= id
  }
}

async function openComparison() {
  if (comparisonIds.value.length < 2) return
  selectedStep.value = undefined
  comparisonOpen.value = true
  error.value = ''
  await nextTick()
  const heading = document.getElementById('session-comparison-heading')
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ block: 'start' })
}

async function openComparedTimeline(session: StoredSession, tool?: string | null, failedOnly = false) {
  if (!openStored(session)) return
  fromComparison.value = true
  timelineTool.value = tool
  onlyFailed.value = failedOnly
  if (tool !== undefined) {
    collapsedGroupIds.value = new Set()
    expandVisibleTaskPhases()
  }
  sessionView.value = 'timeline'
  await nextTick()
  timelineHeading.value?.focus({ preventScroll: true })
  timelineHeading.value?.scrollIntoView({ block: 'start' })
}

async function renameStored(session: StoredSession, title: string) {
  const normalizedTitle = title.trim()
  if (!normalizedTitle || normalizedTitle === session.title) return
  error.value = ''
  try {
    const renamedSession = { ...session, title: normalizedTitle }
    await saveStoredSession(renamedSession)
    storedSessions.value = await listStoredSessions()
    if (activeSessionId.value === session.id && trace.value) trace.value.title = normalizedTitle
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
}

function requestRemoval(session: StoredSession) {
  pendingRemoval.value = session
  removeDialog.value?.showModal()
}

async function removeStored() {
  const session = pendingRemoval.value
  if (!session || removing.value) return
  removing.value = true
  try {
    await deleteStoredSession(session.id)
    storedSessions.value = await listStoredSessions()
    removeComparisonSelection(session.id)
    removeDialog.value?.close()
    if (activeSessionId.value === session.id) {
      if (comparisonOpen.value) {
        trace.value = undefined
        activeSessionId.value = undefined
      } else {
        await backToHistory()
      }
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
    removeDialog.value?.close()
  } finally {
    removing.value = false
  }
}

function toggleType(type: StepType) {
  selectedTypes.value = selectedTypes.value.includes(type)
    ? selectedTypes.value.filter((item) => item !== type)
    : [...selectedTypes.value, type]
}

async function backToHistory() {
  comparisonOpen.value = false
  fromComparison.value = false
  trace.value = undefined
  selectedStep.value = undefined
  selectedGroupIds.value = new Set()
  error.value = ''
  activeSessionId.value = undefined
  await nextTick()
  document.getElementById('history-heading')?.focus({ preventScroll: true })
  window.scrollTo(0, 0)
}

function openImport() {
  error.value = ''
  sessionIdError.value = ''
  importOpen.value = true
}

function selectStep(step: TraceStep) {
  selectedStep.value = step
}

async function showSessionView(view: typeof sessionView.value, restoreScroll = true) {
  if (view === sessionView.value) return
  sessionScroll[sessionView.value] = window.scrollY
  sessionView.value = view
  if (view === 'process') processVisited.value = true
  await nextTick()
  if (restoreScroll) window.scrollTo(0, sessionScroll[view] ?? 0)
}

async function locateAnalysisStep(step: TraceStep) {
  const group = stepGroups.value.find((entry) => entry.steps.some((part) => part.id === step.id))
  if (!group) return
  query.value = ''
  selectedTypes.value = []
  onlyFailed.value = false
  timelineTool.value = undefined
  timelineView.value = 'list'
  collapsedGroupIds.value = new Set([...collapsedGroupIds.value].filter((id) => id !== group.id))
  const phase = taskPhaseForStep(taskPhases.value, group.steps.at(-1)?.index ?? step.index)
  if (phase) expandedTaskPhaseIds.value = new Set([...expandedTaskPhaseIds.value, phase.id])
  locatedStepId.value = step.id
  await showSessionView('timeline', false)
  await nextTick()
  const target = document.getElementById('timeline-part-' + step.id)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'center' })
}

function defaultCollapsedGroups(steps: TraceStep[]) {
  return new Set(groupTraceSteps(steps).map((group) => group.id))
}

function toggleGroup(group: TraceStepGroup) {
  const next = new Set(collapsedGroupIds.value)
  if (next.has(group.id)) next.delete(group.id)
  else next.add(group.id)
  collapsedGroupIds.value = next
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

function toggleAllGroups() {
  if (allGroupsCollapsed.value) {
    collapsedGroupIds.value = new Set()
    expandVisibleTaskPhases()
  } else {
    collapsedGroupIds.value = new Set(visibleGroups.value.map(({ group }) => group.id))
  }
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

onMounted(async () => {
  try {
    const sessions = await listStoredSessions()
    const normalized = sessions.map((session) => {
      try {
        const stepCount = countTraceSteps(parseSession(session.content, session.fileName).steps)
        return stepCount === session.stepCount ? session : { ...session, stepCount }
      } catch {
        return session
      }
    })
    await Promise.all(normalized
      .filter((session, index) => session.stepCount !== sessions[index].stepCount)
      .map(saveStoredSession))
    storedSessions.value = normalized
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    historyLoading.value = false
  }
})
</script>

<template>
  <div class="app-shell has-library">
    <header class="app-header">
      <div class="brand-block">
        <div class="brand-mark"><Workflow :size="20" /></div>
        <h1>Session Trace Viewer</h1>
      </div>
      <nav class="workspace-crumbs" aria-label="当前位置">
        <PanelsTopLeft :size="14" /><span>工作区</span><ChevronRight :size="13" />
        <template v-if="comparisonOpen || trace">
          <button type="button" @click="backToHistory">会话历史</button><ChevronRight :size="13" />
          <strong aria-current="page">{{ comparisonOpen ? '会话对比' : sessionViews.find(({ id }) => id === sessionView)?.label }}</strong>
        </template>
        <strong v-else aria-current="page">会话历史</strong>
      </nav>
      <div class="header-actions">
        <span class="local-badge"><i /> 本地</span>
      </div>
    </header>

    <SessionLibrary
      :sessions="storedSessions"
      :active-id="comparisonOpen ? undefined : activeSessionId"
      :comparison-ids="comparisonIds"
      :comparison-open="comparisonOpen"
      :session-id-loading="sessionIdLoading"
      :session-id-error="sessionIdError"
      @open="openStored"
      @rename="renameStored"
      @remove="requestRemoval"
      @file="loadFile"
      @session-id="loadSessionId"
      @compare="openComparison"
      @toggle-comparison="toggleComparisonSelection"
    />

    <main class="workspace">
    <SessionHistory
      v-show="!comparisonOpen && !trace"
      :sessions="storedSessions"
      :comparison-ids="comparisonIds"
      :loading="historyLoading"
      :error="importOpen ? '' : error"
      @open="openStored"
      @rename="renameStored"
      @remove="requestRemoval"
      @toggle-comparison="toggleComparisonSelection"
      @compare="openComparison"
      @import="openImport"
    />
    <SessionComparison
      v-if="comparisonOpen"
      v-model:baseline-id="comparisonBaselineId"
      v-model:tool-metric="comparisonToolMetric"
      :sessions="comparisonSessions"
      :error="error"
      @close="backToHistory"
      @open-timeline="openComparedTimeline"
    />

    <template v-else-if="trace">
      <section class="workspace-header">
        <span class="file-icon"><component :is="trace.format === 'harmonybot-markdown' ? FileText : FileJson2" :size="20" /></span>
        <div class="file-heading">
          <h2 ref="traceHeading" tabindex="-1">{{ trace.title }}</h2>
          <p class="session-meta"><span>{{ traceFormat }}</span><span>{{ trace.fileName }}</span><span v-if="trace.metadata.model">{{ [trace.metadata.provider, trace.metadata.model].filter(Boolean).join('/') }}</span><span v-if="formattedSessionStart"><CalendarClock :size="13" /> {{ formattedSessionStart }}</span></p>
        </div>
        <div class="workspace-actions">
            <button v-if="fromComparison && comparisonIds.length >= 2" class="button secondary" @click="openComparison"><ArrowLeft :size="15" /> 返回对比</button>
            <button v-else class="button secondary" @click="backToHistory"><ArrowLeft :size="15" /> 返回历史</button>
            <button class="button primary" type="button" @click="openImport"><FileUp :size="15" /> 导入会话</button>
        </div>
      </section>

      <section class="dashboard">
        <p v-if="error && !importOpen" class="notice error" role="alert">{{ error }}</p>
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

        <SessionProcess v-if="processVisited" v-show="sessionView === 'process'" :key="activeSessionId" :trace="trace" :groups="stepGroups" @jump="locateAnalysisStep" />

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
              <button v-if="timelineView === 'list'" class="button secondary group-toggle" @click="toggleAllGroups">
                <ChevronsDown v-if="allGroupsCollapsed" :size="15" />
                <ChevronsUp v-else :size="15" />
                {{ allGroupsCollapsed ? '全部 STEP 展开' : '全部 STEP 折叠' }}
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
          <DurationTimeline v-if="timelineView === 'duration'" :timeline="durationTimeline" :visible-ids="visibleGroupIds" :metadata="trace.metadata" />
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
                  :collapsed="collapsedGroupIds.has(groupEntry.group.id)"
                  :visible-count="groupEntry.steps.length"
                  :selectable="isExecutionStepGroup(groupEntry.group)"
                  :selected="selectedGroupIds.has(groupEntry.group.id)"
                  @toggle="toggleGroup"
                  @select="toggleGroupSelection"
                >
                  <TimelineItem v-for="step in groupEntry.steps" :id="'timeline-part-' + step.id" :key="step.id" :step="step" :selected="selectedStep?.id === step.id || locatedStepId === step.id" :max-duration="maxDuration" @select="selectStep" />
                </StepGroup>
              </TaskPhase>
            </template>
            <template v-else>
              <StepGroup
                v-for="entry in visibleGroups"
                :key="entry.group.id"
                :group="entry.group"
                :collapsed="collapsedGroupIds.has(entry.group.id)"
                :visible-count="entry.steps.length"
                :selectable="isExecutionStepGroup(entry.group)"
                :selected="selectedGroupIds.has(entry.group.id)"
                @toggle="toggleGroup"
                @select="toggleGroupSelection"
              >
                <TimelineItem v-for="step in entry.steps" :id="'timeline-part-' + step.id" :key="step.id" :step="step" :selected="selectedStep?.id === step.id || locatedStepId === step.id" :max-duration="maxDuration" @select="selectStep" />
              </StepGroup>
            </template>
          </div>
          <div v-else class="empty-state"><Search :size="24" /><h3>没有匹配步骤</h3><p>调整关键词或筛选条件后重试。</p></div>
        </section>
      </section>
    </template>
    </main>

    <DetailPanel :step="selectedStep" @close="selectedStep = undefined" />
    <ImportDrawer v-model="importOpen" :file-busy="loading" :database-busy="sessionIdLoading" :file-error="error" :database-error="sessionIdError" :imported-paths="importedPaths" @file="loadFile" @session-id="loadSessionId" />
    <dialog ref="removeDialog" class="workspace-modal" aria-labelledby="remove-heading" @close="pendingRemoval = undefined" @cancel="removing && $event.preventDefault()">
      <header class="drawer-heading"><h2 id="remove-heading">移除会话</h2></header>
      <p class="drawer-body">从本地历史中移除「{{ pendingRemoval?.title }}」。原始文件会保留。</p>
      <footer class="drawer-footer"><button class="button secondary" type="button" :disabled="removing" autofocus @click="removeDialog?.close()">取消</button><button class="button danger" type="button" :disabled="removing" @click="removeStored">移除会话</button></footer>
    </dialog>
  </div>
</template>
