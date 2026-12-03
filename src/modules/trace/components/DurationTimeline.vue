<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, toRef, useId, watch } from 'vue'
import { ChevronDown, ChevronRight, Maximize2, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { tokenColors } from '@/shared/theme/chartColors'
import { formatTime } from '@/shared/format/time'
import { timelineTickInterval, type buildDurationTimeline } from '@/domain/trace/durationTimeline'
import type { SessionMetadata, TraceStepGroup } from '@/domain/trace/types'

const props = defineProps<{
  timeline: ReturnType<typeof buildDurationTimeline>
  visibleIds: Set<string>
  metadata: SessionMetadata
}>()
const emit = defineEmits<{ openStep: [group: TraceStepGroup] }>()

type Row = ReturnType<typeof buildDurationTimeline>['rows'][number]
type TimedRow = Row & { span: NonNullable<Row['span']> }
type ReplyWait = ReturnType<typeof buildDurationTimeline>['replyWaits'][number]

const [taskColor, stepColor, waitColor] = tokenColors
const timeline = toRef(props, 'timeline')
const hasTaskColumn = computed(() => timeline.value.tasks.length > 0)
const rows = computed(() => timeline.value.rows.filter(({ group }) => props.visibleIds.has(group.id)))
const timedRows = computed(() => rows.value.filter((row): row is TimedRow => row.span !== undefined))
const missingTimeCount = computed(() => rows.value.length - timedRows.value.length)
const expandedTasks = ref(new Set<string>())
const chartGroups = computed(() => {
  const byPhase = new Map<string, TimedRow[]>()
  const unassigned: TimedRow[] = []
  for (const row of timedRows.value) {
    if (!row.phaseId) {
      unassigned.push(row)
      continue
    }
    const members = byPhase.get(row.phaseId) ?? []
    members.push(row)
    byPhase.set(row.phaseId, members)
  }

  const filtered = rows.value.length < timeline.value.rows.length
  const groups = timeline.value.tasks.flatMap((task) => {
    const id = task.phase.id
    const members = byPhase.get(id) ?? []
    if (!members.length && (filtered || !task.span)) return []
    return [{ id, task, members }]
  })
  return [...groups, { id: 'ungrouped', task: undefined, members: unassigned }]
})
const viewport = ref<HTMLElement>()
const viewportWidth = ref(0)
const scrollLeft = ref(0)
const zoomLevel = ref(0)
const maxZoomLevel = 8
const zoom = computed(() => 2 ** zoomLevel.value)
const axisLength = computed(() => {
  const bounds = timeline.value.bounds
  return bounds ? bounds.endMs - bounds.startMs : 1
})
const plotWidth = computed(() => Math.max(1, viewportWidth.value * zoom.value))
const visibleStart = computed(() => scrollLeft.value / plotWidth.value * axisLength.value)
const visibleEnd = computed(() => visibleStart.value + axisLength.value / zoom.value)
const percent = (offset: number) => `${offset / axisLength.value * 100}%`
const markedReplies = computed(() => timeline.value.replyWaits.filter((wait) =>
  (wait.endMs - wait.startMs) / axisLength.value * plotWidth.value >= 3,
))
const number = new Intl.NumberFormat('zh-CN')

function duration(ms?: number, axis = false) {
  if (ms === undefined) return '—'
  if (ms === 0 && axis) return '0'
  if (ms < 1000) return `${Math.round(ms)} ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${Number(seconds.toFixed(2))} s`
  const rounded = Math.round(seconds)
  const minutes = Math.floor(rounded / 60)
  const remainder = rounded % 60
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`
}

const ticks = computed(() => {
  const interval = timelineTickInterval(axisLength.value / zoom.value, viewportWidth.value)
  const first = Math.max(0, Math.floor(visibleStart.value / interval))
  const last = Math.min(Math.floor(axisLength.value / interval), Math.ceil(visibleEnd.value / interval))
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => (first + index) * interval)
})

const tasks = computed(() => {
  const origin = timeline.value.bounds?.startMs
  if (origin === undefined) return []
  return timeline.value.tasks.flatMap(({ phase, startMs }) => {
    if (startMs === undefined) return []
    return [{ phase, offset: Math.max(0, Math.min(axisLength.value, startMs - origin)) }]
  })
})

const unplacedTasks = computed(() => timeline.value.tasks.filter(({ startMs }) => startMs === undefined))

watch([viewport, hasTaskColumn], ([element], _, onCleanup) => {
  if (!element) return
  const measure = () => {
    const labelWidth = parseFloat(getComputedStyle(element).getPropertyValue('--task-column-width'))
    viewportWidth.value = Math.max(1, element.clientWidth - labelWidth)
    scrollLeft.value = element.scrollLeft
  }
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(element)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

async function changeZoom(level: number) {
  const element = viewport.value
  if (!element) return
  const center = viewportWidth.value / 2
  const anchor = (element.scrollLeft + center) / plotWidth.value
  zoomLevel.value = Math.max(0, Math.min(maxZoomLevel, level))
  hideTooltip()
  await nextTick()
  element.scrollLeft = anchor * plotWidth.value - center
  scrollLeft.value = element.scrollLeft
}

let pan: { id: number; x: number; y: number; left: number; top: number } | undefined
const panning = ref(false)

function startPan(event: PointerEvent) {
  const element = viewport.value
  if (!element || event.pointerType !== 'mouse' || event.button !== 0 || !(event.target instanceof Element)) return
  if (!event.target.closest('.plot-row') || event.target.closest('button')) return
  pan = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
  panning.value = true
  hideTooltip()
  element.setPointerCapture(event.pointerId)
}

function movePan(event: PointerEvent) {
  const element = viewport.value
  if (!element || !pan || pan.id !== event.pointerId) return
  element.scrollLeft = pan.left + pan.x - event.clientX
  element.scrollTop = pan.top + pan.y - event.clientY
}

function endPan() {
  pan = undefined
  panning.value = false
}

function onScroll(event: Event) {
  scrollLeft.value = (event.currentTarget as HTMLElement).scrollLeft
  hideTooltip()
}

function rowLabel(row: Row) {
  return `STEP ${String(row.group.index).padStart(2, '0')}`
}

function barStyle(span: NonNullable<Row['span']>) {
  const origin = timeline.value.bounds?.startMs ?? span.startMs
  return { left: percent(span.startMs - origin), width: percent(span.endMs - span.startMs) }
}

const tooltipId = useId()
const tooltip = ref<HTMLElement>()
const tooltipTarget = shallowRef<Row | ReplyWait>()
const hovered = computed(() => tooltipTarget.value && 'group' in tooltipTarget.value ? tooltipTarget.value : undefined)
const hoveredReply = computed(() => tooltipTarget.value && 'startMs' in tooltipTarget.value ? tooltipTarget.value : undefined)
const hoveredWaitMs = computed(() => {
  const span = hovered.value?.span
  if (!span) return 0
  return timeline.value.waits.reduce((total, wait) =>
    total + Math.max(0, Math.min(span.endMs, wait.endMs) - Math.max(span.startMs, wait.startMs)), 0)
})
const tooltipPosition = ref({ left: '0px', top: '0px', visibility: 'hidden' as 'hidden' | 'visible' })

async function showTooltip(target: Row | ReplyWait, event: MouseEvent | FocusEvent) {
  const trigger = event.currentTarget as HTMLElement
  const bounds = trigger.getBoundingClientRect()
  const x = event instanceof MouseEvent && (event.type === 'mouseenter' || event.detail !== 0)
    ? event.clientX
    : Math.max(0, bounds.left) + Math.min(bounds.width / 2, 16)
  tooltipTarget.value = target
  tooltipPosition.value.visibility = 'hidden'
  await nextTick()
  const popup = tooltip.value
  if (!popup || tooltipTarget.value !== target) return
  const left = Math.max(8, Math.min(x + 12, document.documentElement.clientWidth - popup.offsetWidth - 8))
  const below = bounds.bottom + 6
  const top = below + popup.offsetHeight <= window.innerHeight - 8 ? below : Math.max(8, bounds.top - popup.offsetHeight - 6)
  tooltipPosition.value = { left: `${left}px`, top: `${top}px`, visibility: 'visible' }
}

function hideTooltip() {
  tooltipTarget.value = undefined
}

function openStep(row: Row) {
  hideTooltip()
  emit('openStep', row.group)
}

function toggleTask(id: string) {
  hideTooltip()
  if (expandedTasks.value.has(id)) expandedTasks.value.delete(id)
  else expandedTasks.value.add(id)
}

watch(rows, hideTooltip)
</script>

<template>
  <section class="duration-timeline" aria-label="STEP 耗时图">
    <div v-if="!rows.length" class="empty-state"><h3>没有匹配步骤</h3></div>
    <div v-else-if="!timedRows.length || !timeline.bounds" class="empty-state"><h3>没有可绘制的 STEP 时间</h3><p>当前步骤没有完整的起止时间。</p></div>
    <template v-else>
      <div class="duration-controls">
        <div class="duration-summary">
          <span>会话总耗时 <strong>{{ duration(metadata.durationMs) }}</strong></span>
          <template v-if="timeline.breakdown">
            <span class="confirmation-duration" title="已完成的 OpenCode question 调用，按记录的起止时间统计">等待用户确认 <b>{{ duration(timeline.breakdown.waitingMs) }}</b></span>
            <span v-if="timeline.breakdown.replyWaitingMs" class="reply-duration" title="从前一段记录结束到实际收到用户消息">等待用户回复 <b>{{ duration(timeline.breakdown.replyWaitingMs) }}</b></span>
            <span class="execution-duration" title="有记录的 STEP 区间扣除确认等待">STEP 执行 <b>{{ duration(timeline.breakdown.executionMs) }}</b></span>
            <span title="STEP 执行和已记录的用户等待之外的墙钟时间">其他间隔 <b>{{ duration(timeline.breakdown.otherMs) }}</b></span>
          </template>
          <small v-else-if="metadata.durationSource === 'step-sum'">步骤求和</small>
          <span v-if="!timeline.breakdown && timeline.replyWaits.length" class="reply-duration">等待用户回复</span>
        </div>
        <div class="duration-zoom" role="group" aria-label="时间轴缩放">
          <button type="button" class="button secondary" aria-label="缩小时间轴" title="缩小" :disabled="zoomLevel === 0" @click="changeZoom(zoomLevel - 1)"><ZoomOut :size="15" /></button>
          <input type="range" aria-label="时间轴缩放倍率" :aria-valuetext="`${zoom} 倍`" min="0" :max="maxZoomLevel" :value="zoomLevel" @input="changeZoom(Number(($event.target as HTMLInputElement).value))" />
          <output aria-label="当前缩放倍率">{{ zoom }}×</output>
          <button type="button" class="button secondary" aria-label="放大时间轴" title="放大" :disabled="zoomLevel === maxZoomLevel" @click="changeZoom(zoomLevel + 1)"><ZoomIn :size="15" /></button>
          <button type="button" class="button secondary" aria-label="显示完整时间轴" title="显示全程" :disabled="zoomLevel === 0" @click="changeZoom(0)"><Maximize2 :size="14" /></button>
        </div>
      </div>
      <div
        ref="viewport"
        class="duration-viewport"
        :class="{ panning, 'has-task-column': hasTaskColumn }"
        role="region"
        aria-label="可上下左右滚动的 STEP 时间轴"
        tabindex="0"
        @scroll.passive="onScroll"
        @pointerdown="startPan"
        @pointermove="movePan"
        @pointerup="endPan"
        @pointercancel="endPan"
        @lostpointercapture="endPan"
        @keydown.esc="hideTooltip"
      >
        <div class="duration-surface" :style="{ '--zoom': zoom }">
          <div class="duration-header">
            <div v-if="hasTaskColumn" class="task-column task-column-heading">Task</div>
            <div class="time-axis" aria-label="距会话起点的时间">
              <button
                v-for="wait in markedReplies"
                :key="wait.startMs"
                type="button"
                class="reply-mark"
                :style="barStyle(wait)"
                :aria-label="`等待用户回复 ${duration(wait.endMs - wait.startMs)} · ${formatTime(wait.startMs)} → ${formatTime(wait.endMs)}`"
                :aria-describedby="hoveredReply === wait ? tooltipId : undefined"
                @mouseenter="showTooltip(wait, $event)"
                @mouseleave="hideTooltip"
                @focus="showTooltip(wait, $event)"
                @blur="hideTooltip"
                @click="showTooltip(wait, $event)"
              />
              <span v-for="tick in ticks" :key="tick" class="axis-tick" :style="{ left: percent(tick) }" :class="{ 'axis-start': tick === 0, 'axis-end': tick === axisLength }">{{ duration(tick, true) }}</span>
              <span v-for="wait in timeline.waits" :key="wait.startMs" class="wait-mark" :style="barStyle(wait)" :title="`等待用户确认 ${duration(wait.endMs - wait.startMs)} · ${formatTime(wait.startMs)} → ${formatTime(wait.endMs)}`"><span class="sr-only">等待用户确认 {{ duration(wait.endMs - wait.startMs) }}，{{ formatTime(wait.startMs) }} 至 {{ formatTime(wait.endMs) }}</span></span>
              <i v-for="task in tasks" :key="task.phase.id" class="task-divider" :style="{ left: percent(task.offset) }" aria-hidden="true" />
            </div>
          </div>
          <div class="duration-body">
            <div class="plot-lines" aria-hidden="true">
              <i v-for="wait in markedReplies" :key="wait.startMs" class="reply-band" :style="barStyle(wait)" />
              <i v-for="wait in timeline.waits" :key="wait.startMs" class="wait-band" :style="barStyle(wait)" />
              <i v-for="tick in ticks" :key="tick" class="tick-line" :style="{ left: percent(tick) }" />
              <i v-for="task in tasks" :key="task.phase.id" class="task-divider" :style="{ left: percent(task.offset) }" />
            </div>
            <template v-for="group in chartGroups" :key="group.id">
              <div v-if="group.task" class="plot-row task-row">
                <button
                  type="button"
                  class="task-bar"
                  :aria-expanded="expandedTasks.has(group.id)"
                  :disabled="!group.members.length"
                  :title="`${group.task.phase.title} · ${duration(group.task.phase.durationMs)} · ${number.format(group.members.length)} STEP`"
                  @click="toggleTask(group.id)"
                >
                  <span class="task-column task-bar-label">
                    <component v-if="group.members.length" :is="expandedTasks.has(group.id) ? ChevronDown : ChevronRight" :size="14" aria-hidden="true" />
                    <span class="task-bar-text">
                      <strong>{{ group.task.phase.label }}</strong>
                      <small>{{ duration(group.task.phase.durationMs) }} · {{ number.format(group.members.length) }} STEP</small>
                    </span>
                  </span>
                  <span v-if="group.task.span" class="task-track" aria-hidden="true"><span class="task-bar-fill" :style="barStyle(group.task.span)" /></span>
                </button>
              </div>
              <template v-if="!group.task || expandedTasks.has(group.id)">
                <div v-for="row in group.members" :key="row.group.id" v-memo="[row, timeline.bounds, hovered === row, hasTaskColumn]" class="plot-row">
                  <div v-if="hasTaskColumn" class="task-column" aria-hidden="true" />
                  <div class="step-track">
                    <button
                      type="button"
                      class="step-bar"
                      :class="{ failed: row.failed, point: row.span.startMs === row.span.endMs }"
                      :style="barStyle(row.span)"
                      :aria-label="`${rowLabel(row)} · ${row.group.title.slice(0, 120)}`"
                      aria-haspopup="dialog"
                      :aria-describedby="hovered === row ? tooltipId : undefined"
                      @mouseenter="showTooltip(row, $event)"
                      @mouseleave="hideTooltip"
                      @focus="showTooltip(row, $event)"
                      @blur="hideTooltip"
                      @click="openStep(row)"
                    ><span /></button>
                  </div>
                </div>
              </template>
            </template>
          </div>
        </div>
      </div>
      <p v-if="missingTimeCount || unplacedTasks.length" class="unplaced-timing">
        <span v-if="missingTimeCount">{{ missingTimeCount }} 个 STEP 缺少起止时间</span>
        <span v-if="unplacedTasks.length">缺少时间戳 · {{ unplacedTasks.map(({ phase }) => `${phase.label} ${duration(phase.durationMs)}`).join(' · ') }}</span>
      </p>
    </template>
    <Teleport to="body">
      <div v-if="hoveredReply" :id="tooltipId" ref="tooltip" class="duration-tooltip reply-tooltip" role="tooltip" :style="tooltipPosition">
        <div class="tooltip-heading"><strong>等待用户回复</strong></div>
        <dl>
          <dt>耗时</dt><dd>{{ duration(hoveredReply.endMs - hoveredReply.startMs) }}</dd>
          <dt>起止时间</dt><dd>{{ formatTime(hoveredReply.startMs) }} → {{ formatTime(hoveredReply.endMs) }}</dd>
        </dl>
      </div>
      <div v-else-if="hovered" :id="tooltipId" ref="tooltip" class="duration-tooltip" role="tooltip" :style="tooltipPosition">
        <div class="tooltip-heading"><strong>{{ rowLabel(hovered) }}</strong><span v-if="hovered.failed">工具异常</span></div>
        <p class="tooltip-title">{{ hovered.group.title.slice(0, 220) }}</p>
        <dl>
          <dt>耗时</dt><dd>{{ duration(hovered.durationMs) }}</dd>
          <template v-if="hoveredWaitMs"><dt>其中等待确认</dt><dd>{{ duration(hoveredWaitMs) }}</dd></template>
          <dt>起止时间</dt><dd>{{ formatTime(hovered.span?.startMs) }} → {{ formatTime(hovered.span?.endMs) }}</dd>
          <dt>总 Token</dt><dd>{{ hovered.group.tokens.total === undefined ? '未提供' : number.format(hovered.group.tokens.total) }}</dd>
          <template v-if="hovered.group.tokens.input !== undefined || hovered.group.tokens.output !== undefined">
            <dt>输入 / 输出</dt><dd>{{ hovered.group.tokens.input === undefined ? '—' : number.format(hovered.group.tokens.input) }} / {{ hovered.group.tokens.output === undefined ? '—' : number.format(hovered.group.tokens.output) }}</dd>
          </template>
          <dt>工具调用</dt><dd>{{ hovered.group.toolCount }} 次</dd>
        </dl>
        <ul v-if="hovered.tools.size" class="tooltip-tools"><li v-for="[name, count] in hovered.tools" :key="name">{{ name }}<span v-if="count > 1"> ×{{ count }}</span></li></ul>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.duration-timeline, .duration-tooltip {
  --timeline-header: #e9edf3;
  --timeline-grid: color-mix(in srgb, var(--line) 60%, var(--panel));
  --timeline-divider: color-mix(in srgb, var(--muted) 28%, var(--line));
  --timeline-task: v-bind(taskColor);
  --timeline-step: v-bind(stepColor);
  --timeline-wait: v-bind(waitColor);
  --timeline-wait-edge: #9b6518;
  --timeline-wait-fill: color-mix(in srgb, var(--timeline-wait) 15%, transparent);
  --timeline-reply: #526677;
  --timeline-reply-fill: color-mix(in srgb, var(--timeline-reply) 12%, transparent);
}
.duration-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 14px; padding: 6px 16px; }
.duration-summary { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; color: var(--muted); font-size: 12px; }
.duration-summary strong { color: var(--ink); font: 600 14px var(--mono); }
.duration-summary b { color: var(--ink); font: 600 11px var(--mono); }
.confirmation-duration::before, .execution-duration::before, .reply-duration::before, .task-column-heading::before, .tooltip-heading strong::before { content: ''; display: inline-block; width: 8px; height: 8px; margin-inline-end: 4px; border-radius: 2px; background: var(--timeline-step); }
.confirmation-duration::before { background: var(--timeline-wait); box-shadow: inset 0 0 0 1px var(--timeline-wait-edge); }
.reply-duration::before, .reply-tooltip .tooltip-heading strong::before { background: var(--timeline-reply); }
.task-column-heading::before { background: var(--timeline-task); }
.duration-zoom { display: flex; align-items: center; gap: 6px; }
.duration-zoom .button { width: 34px; height: 34px; padding: 0; justify-content: center; }
.duration-zoom input { width: 90px; margin: 0 2px; accent-color: var(--blue); }
.duration-zoom output { min-width: 4ch; text-align: center; font: 11px var(--mono); color: var(--muted); }
.duration-viewport {
  --step-row-height: 14px;
  --time-axis-height: 29px;
  --task-column-width: 0px;
  overflow: auto;
  max-height: calc(37 * var(--step-row-height) + var(--time-axis-height) + 1px);
  background: var(--panel);
  border-block: 1px solid var(--line);
  scroll-padding-inline-start: var(--task-column-width);
  scroll-padding-block: calc(var(--time-axis-height) + 3px) 6px;
}
.duration-viewport.has-task-column { --task-column-width: 164px; }
.duration-timeline .empty-state { min-height: 72px; border-bottom: 1px solid var(--line); }
.duration-surface { width: calc(var(--task-column-width) + (100% - var(--task-column-width)) * var(--zoom)); isolation: isolate; }
.duration-header { position: sticky; top: 0; z-index: 4; height: calc(var(--time-axis-height) + 1px); background: var(--timeline-header); border-bottom: 1px solid var(--line); color: var(--muted); }
.task-column { position: sticky; inset-inline-start: 0; z-index: 2; width: var(--task-column-width); height: 100%; background: var(--panel); border-inline-end: 1px solid var(--line); }
.task-column-heading { display: flex; align-items: center; padding-inline: 10px; background: var(--timeline-header); font: 600 11px var(--mono); }
.time-axis, .step-track, .task-track, .plot-lines { position: absolute; inset-block: 0; inset-inline: var(--task-column-width) 0; }
.time-axis { isolation: isolate; font: 11px var(--mono); }
.time-axis .axis-tick { position: absolute; top: 7px; padding: 0 3px; translate: -50% 0; background: var(--timeline-header); white-space: nowrap; z-index: 1; pointer-events: none; }
.wait-mark { position: absolute; inset-block: 0; min-width: 3px; z-index: 2; border-top: 3px solid var(--timeline-wait-edge); background: var(--timeline-wait-fill); }
.reply-mark { position: absolute; inset-block: 0; padding: 0; border: 0; border-top: 3px solid var(--timeline-reply); background: var(--timeline-reply-fill); cursor: help; }
.reply-mark:is(:hover, :focus-visible) { background: color-mix(in srgb, var(--timeline-reply) 21%, transparent); }
.reply-mark:focus-visible { outline-offset: -2px; }
.time-axis .axis-start { translate: 0; }
.time-axis .axis-end { translate: -100% 0; }
.duration-body { position: relative; }
.plot-lines { pointer-events: none; }
.wait-band { position: absolute; inset-block: 0; background: var(--timeline-wait-fill); }
.reply-band { position: absolute; inset-block: 0; background: var(--timeline-reply-fill); }
.tick-line, .task-divider { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--timeline-grid); pointer-events: none; }
.task-divider { background: var(--timeline-divider); }
.plot-row { position: relative; height: var(--step-row-height); cursor: grab; }
.step-track:has(.step-bar:is(:hover, :focus-visible)) { background: color-mix(in srgb, var(--timeline-step) 8%, transparent); }
.task-row { height: 30px; border-bottom: 1px solid var(--timeline-grid); }
.task-bar { position: absolute; inset: 0; display: flex; padding: 0; border: 0; background: none; text-align: start; pointer-events: none; }
.task-bar-label { display: flex; flex: none; align-items: center; gap: 6px; padding-inline: 9px; color: var(--muted); }
.task-bar-label svg { flex: none; }
.task-bar-text { min-width: 0; display: flex; flex-direction: column; gap: 1px; font: 11px/1.1 var(--mono); }
.task-bar-text strong { color: var(--ink); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task-bar-text small { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task-bar-fill { position: absolute; top: 50%; translate: 0 -50%; min-width: 4px; height: 10px; border-radius: 2px; background: var(--timeline-task); }
.task-bar:not(:disabled) :is(.task-bar-fill, .task-bar-label) { pointer-events: auto; cursor: pointer; }
.task-bar:is(:hover, :focus-visible) .task-bar-label { background: var(--blue-soft); }
.task-bar:is(:hover, :focus-visible) .task-bar-fill { filter: brightness(.86); }
.task-bar:focus-visible { outline: none; }
.task-bar:focus-visible .task-bar-label::after { content: ''; position: absolute; inset: 4px; border-radius: 4px; outline: 2px solid var(--brand); outline-offset: 2px; pointer-events: none; }
.panning .plot-row { cursor: grabbing; }
.duration-viewport.panning { user-select: none; }
.step-bar { position: absolute; inset-block: 0; min-width: 2px; padding: 0; border: 0; background: transparent; display: flex; align-items: center; cursor: pointer; }
.step-bar::before { content: ''; position: absolute; inset: 0; left: 50%; translate: -50% 0; width: max(100%, 8px); }
.step-bar span { width: 100%; min-width: 2px; height: 8px; border-radius: 2px; background: var(--timeline-step); }
.step-bar.point span { width: 4px; }
.step-bar.failed span { background: var(--danger); }
.step-bar:hover span, .step-bar:focus-visible span { filter: brightness(.78); }
.unplaced-timing { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 8px 16px; font-size: 11px; color: var(--muted); }
.duration-tooltip { position: fixed; z-index: 30; pointer-events: none; width: max-content; max-width: min(338px, calc(100vw - 16px)); padding: 10px 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 24px #12141f26; color: var(--ink); font-size: 12px; }
.tooltip-heading { display: flex; align-items: center; gap: 8px; }
.tooltip-heading strong { display: flex; align-items: center; font: 600 12px var(--mono); }
.tooltip-heading span { font-size: 11px; color: var(--danger); }
.reply-tooltip .tooltip-heading { margin-bottom: 6px; }
.tooltip-title { overflow-wrap: anywhere; margin: 4px 0 7px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.duration-tooltip dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 12px; margin: 0; }
.duration-tooltip dt { color: var(--muted); }
.duration-tooltip dd { margin: 0; font: 11px/1.5 var(--mono); overflow-wrap: anywhere; }
.tooltip-tools { padding: 0; margin: 6px 0 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px; }
.tooltip-tools li { background: var(--blue-soft); color: #2853b4; border-radius: 4px; padding: 2px 5px; font: 11px var(--mono); overflow-wrap: anywhere; }
@media (max-width: 600px) {
  .duration-viewport.has-task-column { --task-column-width: 148px; }
  .task-bar-label { gap: 4px; padding-inline: 6px; }
}
</style>
