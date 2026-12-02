<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  ChevronsDown,
  ChevronsUp,
  FileUp,
  Filter,
  Github,
  Info,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-vue-next'
import UploadPanel from '@/components/UploadPanel.vue'
import StatsGrid from '@/components/StatsGrid.vue'
import TimelineItem from '@/components/TimelineItem.vue'
import StepGroup from '@/components/StepGroup.vue'
import StepSelectionSummary from '@/components/StepSelectionSummary.vue'
import TaskPhase from '@/components/TaskPhase.vue'
import DetailPanel from '@/components/DetailPanel.vue'
import SessionLibrary from '@/components/SessionLibrary.vue'
import TokenBreakdown from '@/components/TokenBreakdown.vue'
import { fetchSessionById, type SessionDatabaseSource } from '@/api/sessionApi'
import { parseSession } from '@/parser/sessionParser'
import { countTraceSteps, groupTraceSteps, isExecutionStepGroup, summarizeTraceStepGroups } from '@/model/stepGroups'
import { buildTaskPhases, taskPhaseForStep } from '@/model/taskPhases'
import { deleteStoredSession, listStoredSessions, saveStoredSession } from '@/storage/sessionStore'
import type { TraceTaskPhase } from '@/model/taskPhases'
import type { SessionTrace, StepType, StoredSession, TraceStep, TraceStepGroup } from '@/types'

const trace = ref<SessionTrace>()
const selectedStep = ref<TraceStep>()
const query = ref('')
const selectedTypes = ref<StepType[]>([])
const onlyFailed = ref(false)
const error = ref('')
const loading = ref(false)
const sessionIdLoading = ref(false)
const sessionIdError = ref('')
const filterOpen = ref(false)
const storedSessions = ref<StoredSession[]>([])
const activeSessionId = ref<string>()
const collapsedGroupIds = ref<Set<string>>(new Set())
const collapsedTaskPhaseIds = ref<Set<string>>(new Set())
const selectedGroupIds = ref<Set<string>>(new Set())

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
    if (onlyFailed.value && !/fail|error|reject/i.test(step.status ?? '')) return false
    return !normalizedQuery || step.searchText.includes(normalizedQuery)
  })
})

const maxDuration = computed(() => Math.max(0, ...filteredSteps.value.map((step) => step.durationMs ?? 0)))
const stepGroups = computed(() => groupTraceSteps(trace.value?.steps ?? []))
const filteredStepIds = computed(() => new Set(filteredSteps.value.map((step) => step.id)))
const visibleGroups = computed(() => stepGroups.value
  .map((group) => ({ group, steps: group.steps.filter((step) => filteredStepIds.value.has(step.id)) }))
  .filter((entry) => entry.steps.length))
const usesExecutionStepGroups = computed(() => stepGroups.value.some(isExecutionStepGroup))
const totalTraceStepCount = computed(() => countTraceSteps(trace.value?.steps ?? []))
const visibleTraceStepCount = computed(() => usesExecutionStepGroups.value
  ? visibleGroups.value.filter(({ group }) => isExecutionStepGroup(group)).length
  : filteredSteps.value.length)
const selectedGroups = computed(() => stepGroups.value.filter((group) => selectedGroupIds.value.has(group.id) && isExecutionStepGroup(group)))
const selectedGroupSummary = computed(() => summarizeTraceStepGroups(selectedGroups.value))
const taskPhases = computed(() => buildTaskPhases(trace.value?.steps ?? []))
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
  && visibleTaskPhases.value.every(({ phase }) => collapsedTaskPhaseIds.value.has(phase.id)),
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
  trace.value = parsed
  activeSessionId.value = id
  selectedStep.value = undefined
  query.value = ''
  selectedTypes.value = []
  onlyFailed.value = false
  collapsedGroupIds.value = defaultCollapsedGroups(trace.value.steps)
  collapsedTaskPhaseIds.value = new Set()
  selectedGroupIds.value = new Set()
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
    trace.value = parseSession(session.content, session.fileName)
    trace.value.title = session.title
    selectedStep.value = undefined
    activeSessionId.value = session.id
    query.value = ''
    selectedTypes.value = []
    onlyFailed.value = false
    collapsedGroupIds.value = defaultCollapsedGroups(trace.value.steps)
    collapsedTaskPhaseIds.value = new Set()
    selectedGroupIds.value = new Set()
    error.value = ''
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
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

async function removeStored(session: StoredSession) {
  if (!window.confirm(`从本地历史中删除“${session.title}”？原始文件不会被删除。`)) return
  await deleteStoredSession(session.id)
  storedSessions.value = await listStoredSessions()
  if (activeSessionId.value === session.id) {
    trace.value = undefined
    selectedStep.value = undefined
    selectedGroupIds.value = new Set()
    activeSessionId.value = undefined
  }
}

function toggleType(type: StepType) {
  selectedTypes.value = selectedTypes.value.includes(type)
    ? selectedTypes.value.filter((item) => item !== type)
    : [...selectedTypes.value, type]
}

function reset() {
  trace.value = undefined
  selectedStep.value = undefined
  selectedGroupIds.value = new Set()
  error.value = ''
  activeSessionId.value = undefined
}

function selectStep(step: TraceStep) {
  selectedStep.value = step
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
  const next = new Set(collapsedTaskPhaseIds.value)
  if (next.has(phase.id)) next.delete(phase.id)
  else next.add(phase.id)
  collapsedTaskPhaseIds.value = next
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
  collapsedGroupIds.value = allGroupsCollapsed.value
    ? new Set()
    : new Set(visibleGroups.value.map(({ group }) => group.id))
}

function toggleAllTaskPhases() {
  collapsedTaskPhaseIds.value = allTaskPhasesCollapsed.value
    ? new Set()
    : new Set(visibleTaskPhases.value.map(({ phase }) => phase.id))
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
  }
})
</script>

<template>
  <div class="app-shell has-library" :class="{ 'has-detail': selectedStep }">
    <header class="app-header">
      <div class="brand-block">
        <div class="brand-mark"><Sparkles :size="20" /></div>
        <div>
          <h1>Session Trace Viewer</h1>
          <p>把 agent 的执行过程，从长文本还原成可审计轨迹</p>
        </div>
      </div>
      <div class="header-actions">
        <span class="local-badge"><i /> LOCAL ONLY</span>
        <a href="https://github.com" target="_blank" rel="noreferrer" title="项目说明"><Github :size="18" /></a>
      </div>
    </header>

    <SessionLibrary
      :sessions="storedSessions"
      :active-id="activeSessionId"
      :session-id-loading="sessionIdLoading"
      :session-id-error="sessionIdError"
      @open="openStored"
      @rename="renameStored"
      @remove="removeStored"
      @file="loadFile"
      @session-id="loadSessionId"
    />

    <main v-if="!trace" class="welcome-view">
      <div class="hero-copy">
        <p class="eyebrow">AGENT OBSERVABILITY · WITHOUT THE CLOUD</p>
        <h2>每一个 step，<br /><em>都应该看得清。</em></h2>
        <p>上传 HarmonyBot Markdown 或 OpenCode JSON。在本地查看工具调用、推理、耗时、Token 与异常，不上传任何会话内容。</p>
      </div>
      <UploadPanel @file="loadFile" />
      <div v-if="loading" class="notice"><span class="spinner" /> 正在解析会话…</div>
      <div v-if="error" class="notice error"><AlertTriangle :size="16" /> {{ error }}</div>
      <div class="capability-strip">
        <span><b>01</b> 步骤时间线</span>
        <span><b>02</b> 工具输入输出</span>
        <span><b>03</b> Token 分解</span>
        <span><b>04</b> 本地隐私</span>
      </div>
    </main>

    <template v-else>
      <section class="workspace-header">
        <div class="file-heading">
          <p class="eyebrow">{{ trace.format.replaceAll('-', ' ') }}</p>
          <h2>{{ trace.title }}</h2>
          <p>{{ trace.fileName }}<span v-if="trace.metadata.model"> · {{ trace.metadata.provider }}/{{ trace.metadata.model }}</span></p>
        </div>
        <div class="workspace-aside">
          <p v-if="formattedSessionStart" class="session-start"><CalendarClock :size="14" /> 开始时间 {{ formattedSessionStart }}</p>
          <div class="workspace-actions">
            <label class="button secondary"><FileUp :size="15" /> 更换文件<input class="sr-only" type="file" accept=".md,.markdown,.json" @change="loadFile(($event.target as HTMLInputElement).files?.[0] as File)" /></label>
            <button class="button ghost" @click="reset"><RotateCcw :size="15" /> 返回</button>
          </div>
        </div>
      </section>

      <section class="dashboard">
        <StatsGrid :trace="trace" />

        <div v-if="trace.warnings.length" class="warning-stack">
          <details open>
            <summary><Info :size="15" /> 数据完整性提示 <span>{{ trace.warnings.length }}</span><ChevronDown :size="14" /></summary>
            <ul><li v-for="warning in trace.warnings" :key="warning">{{ warning }}</li></ul>
          </details>
        </div>

        <section class="overview-grid">
          <article class="panel token-overview">
            <div class="panel-heading"><div><p class="eyebrow">USAGE</p><h3>Token 构成</h3></div><span>{{ trace.tokens.source === 'reported' ? '来源：原始数据' : '来源：不可用' }}</span></div>
            <TokenBreakdown :usage="trace.tokens" />
          </article>
          <article class="panel type-overview">
            <div class="panel-heading"><div><p class="eyebrow">PART COMPOSITION</p><h3>STEP 内容构成</h3></div><SlidersHorizontal :size="17" /></div>
            <div class="type-bars">
              <div v-for="option in typeOptions.filter((item) => typeCounts.get(item.value))" :key="option.value">
                <span>{{ option.label }}</span>
                <i><b :style="{ width: `${((typeCounts.get(option.value) ?? 0) / trace.steps.length) * 100}%` }" /></i>
                <strong>{{ typeCounts.get(option.value) }}</strong>
              </div>
            </div>
          </article>
        </section>

        <section class="trace-panel panel">
          <div class="trace-toolbar">
            <div>
              <p class="eyebrow">EXECUTION TRACE</p>
              <h3>执行时间线 <span>{{ visibleTraceStepCount }} / {{ totalTraceStepCount }} STEP</span></h3>
            </div>
            <div class="toolbar-controls">
              <button v-if="taskPhases.length" class="button secondary group-toggle" @click="toggleAllTaskPhases">
                <ChevronsDown v-if="allTaskPhasesCollapsed" :size="15" />
                <ChevronsUp v-else :size="15" />
                {{ allTaskPhasesCollapsed ? '全部 Task 展开' : '全部 Task 折叠' }}
              </button>
              <button class="button secondary group-toggle" @click="toggleAllGroups">
                <ChevronsDown v-if="allGroupsCollapsed" :size="15" />
                <ChevronsUp v-else :size="15" />
                {{ allGroupsCollapsed ? '全部 STEP 展开' : '全部 STEP 折叠' }}
              </button>
              <label class="search-box"><Search :size="15" /><input v-model="query" placeholder="搜索命令、文件、输出…" /><button v-if="query" @click="query = ''"><X :size="13" /></button></label>
              <div class="filter-wrap">
                <button class="button secondary" :class="{ active: selectedTypes.length || onlyFailed }" @click="filterOpen = !filterOpen"><Filter :size="15" /> 筛选 <span v-if="selectedTypes.length">{{ selectedTypes.length }}</span></button>
                <div v-if="filterOpen" class="filter-popover">
                  <p>步骤类型</p>
                  <div class="filter-chips">
                    <button v-for="option in typeOptions" :key="option.value" :class="{ active: selectedTypes.includes(option.value) }" @click="toggleType(option.value)">{{ option.label }} <span>{{ typeCounts.get(option.value) ?? 0 }}</span></button>
                  </div>
                  <label class="switch-row"><span>只看失败或异常</span><input v-model="onlyFailed" type="checkbox" /><i /></label>
                </div>
              </div>
            </div>
          </div>

          <StepSelectionSummary v-if="selectedGroupSummary.stepCount" :summary="selectedGroupSummary" @clear="clearGroupSelection" />
          <div class="timeline-legend"><span>STEP</span><span>TYPE & CONTENT</span><span>DURATION</span></div>
          <div v-if="visibleGroups.length" class="timeline-list" :class="{ 'has-task-phases': taskPhases.length }">
            <template v-if="taskPhases.length">
              <TaskPhase
                v-for="entry in visibleTaskPhases"
                :key="entry.phase.id"
                :phase="entry.phase"
                :collapsed="collapsedTaskPhaseIds.has(entry.phase.id)"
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
                  <TimelineItem v-for="step in groupEntry.steps" :key="step.id" :step="step" :selected="selectedStep?.id === step.id" :max-duration="maxDuration" @select="selectStep" />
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
                <TimelineItem v-for="step in entry.steps" :key="step.id" :step="step" :selected="selectedStep?.id === step.id" :max-duration="maxDuration" @select="selectStep" />
              </StepGroup>
            </template>
          </div>
          <div v-else class="empty-state"><Search :size="24" /><h3>没有匹配步骤</h3><p>调整关键词或筛选条件后重试。</p></div>
        </section>
      </section>
    </template>

    <DetailPanel :step="selectedStep" @close="selectedStep = undefined" />
  </div>
</template>
