<script setup lang="ts">
import { computed, ref } from 'vue'
import { FileDiff, FoldVertical, List, UnfoldVertical, WrapText } from 'lucide-vue-next'
import { buildFileDiff, type DiffRow } from '../fileDiff'
import type { FileDiffSummary } from '@/domain/trace/types'

const props = defineProps<{
  file: Partial<FileDiffSummary> & { path: string }
  source: string
  editCount: number
}>()
const showEdits = defineModel<boolean>('showEdits')
const scroller = ref<HTMLElement>()
const wrap = ref(true)
const expanded = ref(new Set<DiffRow>())
const view = computed(() => props.file.diff && buildFileDiff(props.file.diff))
const rows = computed(() => view.value?.kind === 'rows' ? view.value.rows : [])
const folds = computed(() => rows.value.filter((row) => row.kind === 'fold'))
const allExpanded = computed(() => expanded.value.size === folds.value.length)
const visibleRows = computed(() => rows.value.flatMap<DiffRow>((row) =>
  row.kind === 'fold' && expanded.value.has(row) ? row.lines : [row]))
const numbers = new Intl.NumberFormat('zh-CN')

function expand(row: DiffRow) {
  expanded.value.add(row)
  scroller.value?.focus({ preventScroll: true })
}
</script>

<template>
  <p class="file-path mono">{{ file.path }}</p>
  <p v-if="file.additions !== undefined && file.deletions !== undefined" class="file-totals">
    <strong class="mono process-positive">+{{ numbers.format(file.additions) }}</strong>
    <strong class="mono process-negative">−{{ numbers.format(file.deletions) }}</strong>
    {{ source }}
  </p>
  <div v-if="file.diff" class="file-toolbar">
    <div class="process-tabs" role="group" aria-label="文件详情">
      <button type="button" :aria-pressed="!showEdits" @click="showEdits = false"><FileDiff :size="15" />代码差异</button>
      <button type="button" :aria-pressed="!!showEdits" @click="showEdits = true"><List :size="15" />编辑记录 <b>{{ editCount }}</b></button>
    </div>
    <div v-if="!showEdits && (rows.length || view?.kind === 'raw')" class="diff-actions">
      <button v-if="folds.length" type="button" :aria-expanded="allExpanded" @click="expanded = new Set(allExpanded ? [] : folds)">
        <component :is="allExpanded ? FoldVertical : UnfoldVertical" :size="14" />{{ allExpanded ? '折叠上下文' : '展开全部' }}
      </button>
      <button type="button" :aria-pressed="wrap" @click="wrap = !wrap"><WrapText :size="14" />自动换行</button>
    </div>
  </div>
  <template v-if="!file.diff || showEdits">
    <p v-if="!file.diff" class="file-note">会话未提供该文件的逐行差异。编辑记录 {{ editCount }} 次。</p>
    <slot v-if="editCount" />
    <p v-else-if="file.diff" class="process-empty">没有关联的成功编辑调用。</p>
  </template>
  <template v-else>
    <p v-if="view?.kind === 'raw'" class="file-note">无法逐行展示，以下为原始补丁。</p>
    <p v-if="view?.kind === 'too-large'" class="process-empty">文件过大或改动过多，未生成逐行差异。</p>
    <p v-else-if="view?.kind === 'unchanged'" class="process-empty">记录中的修改前后文本相同。</p>
    <div v-else ref="scroller" class="diff-scroll" :class="{ wrap }" tabindex="0" role="region" aria-label="文件代码差异">
      <pre v-if="view?.kind === 'raw'">{{ view.text }}</pre>
      <div v-else class="diff-lines">
        <template v-for="(row, index) in visibleRows" :key="index">
          <button v-if="row.kind === 'fold'" type="button" class="fold" @click="expand(row)">
            <UnfoldVertical :size="14" />展开 {{ numbers.format(row.lines.length) }} 行未改动代码
          </button>
          <div v-else-if="row.kind === 'hunk'" class="hunk">{{ row.text }}</div>
          <div v-else class="diff-line" :class="row.kind">
            <span class="gutter">
              <span title="原行号">{{ row.oldLine }}</span><span title="新行号">{{ row.newLine }}</span>
              <b>{{ row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : '' }}</b>
            </span>
            <code>{{ row.text }}</code>
          </div>
        </template>
      </div>
    </div>
  </template>
</template>

<style scoped>
.file-path { margin: 0 0 8px; font-size: 12px; overflow-wrap: anywhere; }
.file-totals, .file-note { color: var(--muted); font-size: 12px; margin: 0 0 10px; }
.file-totals { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.file-totals strong { font-size: 14px; }
.file-toolbar, .diff-actions, .diff-actions button, .fold { display: flex; align-items: center; gap: 6px; }
.file-toolbar { justify-content: space-between; flex-wrap: wrap; border-bottom: 1px solid var(--line); margin-bottom: 10px; }
.diff-actions { padding-bottom: 3px; }
.diff-actions button, .fold { border: 0; font: 500 12px/1.5 system-ui, sans-serif; cursor: pointer; }
.diff-actions button { border-radius: 6px; padding: 5px 8px; color: var(--muted); background: none; }
.diff-actions button[aria-pressed="true"], .diff-actions button:hover { background: var(--brand-soft); color: var(--brand-deep); }
.diff-scroll { min-height: 140px; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: white; font: 12px/20px var(--mono); tab-size: 2; }
.diff-lines { width: max-content; min-width: 100%; }
.wrap .diff-lines { width: 100%; }
.diff-line { display: flex; min-height: 20px; background: white; }
.diff-line.added { background: #e4f7ed; color: #064632; }
.diff-line.removed { background: #ffebed; color: #7d202c; }
.diff-line.note { color: var(--muted); font-style: italic; }
.gutter { display: grid; grid-template-columns: repeat(2, 5.5ch) 3ch; flex: none; position: sticky; left: 0; text-align: right; user-select: none; background: inherit; color: var(--muted); }
.gutter span { padding-right: 0.6ch; border-right: 1px solid #12141f12; }
.gutter b { text-align: center; }
.added .gutter { color: var(--green); background: #cdf0dc; }
.removed .gutter { color: var(--danger); background: #ffdadf; }
.diff-line code, .diff-scroll pre { font: inherit; white-space: pre; padding-inline: 8px; margin: 0; }
.wrap code, .wrap pre { white-space: pre-wrap; overflow-wrap: anywhere; min-width: 0; }
.fold, .hunk { width: 100%; background: #eff3fa; color: #34527c; padding: 4px 12px; }
.fold:hover { color: var(--brand-deep); background: var(--brand-soft); }
.fold:focus-visible { outline-offset: -2px; }
</style>
