<script setup lang="ts">
import { ArrowRight, ChevronDown, Database, LoaderCircle, RefreshCw, Search } from 'lucide-vue-next'
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { searchDatabaseSessions, type SessionDatabaseSource } from '@/platform/openCodeSessionClient'

const props = defineProps<{ active: boolean; importedPaths: string[]; grouped?: boolean; busy?: boolean; error?: string }>()
const emit = defineEmits<{ load: [id: string, database?: SessionDatabaseSource] }>()
const formId = useId()

const pathHistoryKey = 'session-trace-viewer.database-paths'
const pathHistoryLimit = 12
const savedPaths = ref(readSavedPaths())
const pathHistory = computed(() => [...new Set([...savedPaths.value, ...props.importedPaths])].slice(0, pathHistoryLimit))
const source = ref<'default' | 'custom'>('default')
const path = ref('')
const query = ref('')
const directId = computed(() => /^ses_[A-Za-z0-9]+$/.test(query.value.trim()) ? query.value.trim() : '')
const appliedQuery = ref('')
const result = shallowRef<Awaited<ReturnType<typeof searchDatabaseSessions>>>()
const listError = ref('')
const listing = shallowRef<AbortController>()
const customPath = computed(() => source.value === 'custom' ? path.value.trim() : undefined)
const sourceReady = computed(() => source.value === 'default' || !!customPath.value)
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })

function readSavedPaths(): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(pathHistoryKey) ?? '[]')
    return Array.isArray(data) ? data.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()) : []
  } catch {
    return []
  }
}

function rememberPath(databasePath?: string) {
  if (!databasePath || savedPaths.value[0] === databasePath) return
  savedPaths.value = [databasePath, ...savedPaths.value.filter((saved) => saved !== databasePath)].slice(0, pathHistoryLimit)
  try {
    localStorage.setItem(pathHistoryKey, JSON.stringify(savedPaths.value))
  } catch {
    // Preserve access to the paths for the current page when storage is unavailable.
  }
}

function chooseHistoryPath(event: Event) {
  const select = event.target as HTMLSelectElement
  if (!select.value) return
  path.value = select.value
  rememberPath(select.value)
  select.value = ''
}

function commitPathOnEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  rememberPath(customPath.value)
}

function resetListing(clearQuery = false) {
  listing.value?.abort()
  listing.value = undefined
  result.value = undefined
  listError.value = ''
  if (clearQuery) appliedQuery.value = ''
}

watch(source, (selected) => {
  if (selected === 'custom' && !path.value.trim()) path.value = pathHistory.value[0] ?? ''
})

watch([sourceReady, customPath], () => {
  resetListing(true)
})

watch([() => props.active, sourceReady, customPath], ([active, ready, path], _, onCleanup) => {
  if (!active) {
    resetListing()
    return
  }
  if (!ready || result.value || listing.value) return
  const timer = setTimeout(() => void search(appliedQuery.value), path ? 350 : 0)
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })

async function search(term: string, append = false) {
  if (!sourceReady.value) return
  const previous = append ? result.value : undefined
  if (append && (listing.value || !previous?.nextCursor)) return
  listing.value?.abort()
  const request = new AbortController()
  listing.value = request
  if (!append) result.value = undefined
  listError.value = ''
  appliedQuery.value = term.trim()
  try {
    const found = await searchDatabaseSessions({ path: customPath.value }, appliedQuery.value, request.signal, previous?.nextCursor)
    if (request.signal.aborted) return
    if (previous) {
      const listed = new Set(previous.sessions.map(({ id }) => id))
      result.value = { ...found, sessions: [...previous.sessions, ...found.sessions.filter(({ id }) => !listed.has(id))] }
    } else result.value = found
    rememberPath(customPath.value)
  } catch (cause) {
    if (!request.signal.aborted) listError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    if (listing.value === request) listing.value = undefined
  }
}

function refresh() {
  if (!sourceReady.value || listing.value) return
  resetListing()
  void search(appliedQuery.value)
}

function openSession(id: string) {
  if (props.busy || !sourceReady.value || !id.trim()) return
  rememberPath(customPath.value)
  emit('load', id, { path: customPath.value })
}
</script>

<template>
  <div class="session-id-form">
    <label :for="formId + '-source'"><Database :size="13" /> 数据库来源</label>
    <select :id="formId + '-source'" v-model="source" :disabled="busy">
      <option value="default">默认 OpenCode</option>
      <option value="custom">自定义 SQLite</option>
    </select>
    <label v-if="source === 'custom'" class="session-database-field">
      <span class="sr-only">SQLite 数据库路径</span>
      <input
        v-model="path"
        :disabled="busy"
        autocomplete="off"
        spellcheck="false"
        placeholder="/path/to/opencode.db"
        @change="rememberPath(customPath)"
        @keydown.enter="commitPathOnEnter"
      />
    </label>
    <select
      v-if="source === 'custom' && pathHistory.length"
      class="session-database-history"
      aria-label="历史数据库地址"
      :disabled="busy"
      @change="chooseHistoryPath"
    >
      <option value="" disabled selected>历史数据库地址</option>
      <option v-for="saved in pathHistory" :key="saved" :value="saved">{{ saved }}</option>
    </select>
    <p v-if="error" class="session-source-error" role="alert">{{ error }}</p>
    <section v-if="sourceReady" class="session-db-preview" :aria-labelledby="formId + '-recent'">
      <form class="session-browser-search" @submit.prevent="search(query)">
        <input v-model="query" type="search" :disabled="busy" autocomplete="off" spellcheck="false" placeholder="搜索标题、目录或 ID" aria-label="搜索标题、工作目录或 Session ID" />
        <button class="button secondary" type="submit" :disabled="busy || !!listing"><Search :size="15" /> 搜索</button>
        <button class="button secondary" type="button" :disabled="busy || !!listing" @click="refresh"><RefreshCw :size="15" /> 刷新</button>
        <button v-if="directId" class="button secondary" type="button" :disabled="busy" @click="openSession(directId)"><ArrowRight :size="15" /> 读取 ID</button>
      </form>
      <h3 :id="formId + '-recent'">{{ appliedQuery ? '搜索结果' : '数据库最近会话' }}</h3>
      <p v-if="listing && !result" class="session-db-status" role="status"><LoaderCircle class="spin-icon" :size="13" /> 正在读取会话…</p>
      <template v-if="result">
        <p class="session-browser-path">SQLite 文件 {{ result.databasePath }}</p>
        <ul v-if="result.sessions.length" class="session-browser-results">
          <li v-for="session in result.sessions" :key="session.id">
            <button type="button" :disabled="busy" @click="openSession(session.id)">
              <strong>{{ session.title || session.id }}</strong>
              <small>工作目录 {{ session.directory?.trim() ? session.directory : '未提供' }}</small>
              <small>{{ session.id }} · {{ session.updatedAt === null ? '—' : dateTime.format(session.updatedAt) }}</small>
              <span>{{ grouped ? '导入并加入' : '导入' }} <ArrowRight :size="14" /></span>
            </button>
          </li>
        </ul>
        <p v-else class="session-db-status" role="status">{{ appliedQuery ? '没有匹配的会话。' : '此数据库中没有会话。' }}</p>
        <div v-if="result.sessions.length" class="session-browser-pagination">
          <span class="session-db-status" role="status">已显示 {{ result.sessions.length }} 条</span>
          <button v-if="result.nextCursor" class="button secondary" type="button" :disabled="busy || !!listing" @click="search(appliedQuery, true)">
            <LoaderCircle v-if="listing" class="spin-icon" :size="15" /><ChevronDown v-else :size="15" />
            {{ listing ? '正在读取…' : '加载更多' }}
          </button>
        </div>
      </template>
      <p v-if="listError" class="session-source-error" role="alert">{{ listError }}</p>
    </section>
  </div>
</template>
