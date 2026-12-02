<script setup lang="ts">
import { ArrowRight, Database, List, LoaderCircle, Search, X } from 'lucide-vue-next'
import { computed, ref, shallowRef, watch } from 'vue'
import { searchDatabaseSessions, type SessionDatabaseSource } from '@/api/sessionApi'

const props = defineProps<{ busy?: boolean; error?: string }>()
const emit = defineEmits<{ load: [id: string, database?: SessionDatabaseSource] }>()

const source = ref<'default' | 'custom'>('default')
const path = ref('')
const sessionId = ref('')
const dialog = ref<HTMLDialogElement>()
const query = ref('')
const result = shallowRef<Awaited<ReturnType<typeof searchDatabaseSessions>>>()
const listError = ref('')
const listing = shallowRef<AbortController>()
const customPath = computed(() => source.value === 'custom' ? path.value.trim() : undefined)
const sourceReady = computed(() => source.value === 'default' || !!customPath.value)
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
const recentSessions = shallowRef<Awaited<ReturnType<typeof searchDatabaseSessions>>['sessions']>()
const recentError = ref('')
const checkingPath = ref(false)

watch(customPath, (databasePath, _previous, onCleanup) => {
  recentSessions.value = undefined
  recentError.value = ''
  checkingPath.value = !!databasePath
  if (!databasePath) return

  const request = new AbortController()
  const timer = setTimeout(async () => {
    try {
      const preview = await searchDatabaseSessions({ path: databasePath }, '', request.signal)
      if (!request.signal.aborted) recentSessions.value = preview.sessions.slice(0, 5)
    } catch (cause) {
      if (!request.signal.aborted) recentError.value = cause instanceof Error ? cause.message : String(cause)
    } finally {
      if (!request.signal.aborted) checkingPath.value = false
    }
  }, 350)

  onCleanup(() => {
    clearTimeout(timer)
    request.abort()
  })
})

function submitId() {
  const id = sessionId.value.trim()
  if (!props.busy && id && sourceReady.value) emit('load', id, customPath.value ? { path: customPath.value } : undefined)
}

function openBrowser() {
  if (props.busy || !sourceReady.value || !dialog.value) return
  query.value = ''
  dialog.value.showModal()
  void search()
}

async function search() {
  if (listing.value) return
  const request = new AbortController()
  listing.value = request
  result.value = undefined
  listError.value = ''
  try {
    result.value = await searchDatabaseSessions({ path: customPath.value }, query.value.trim(), request.signal)
  } catch (cause) {
    if (!request.signal.aborted) listError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    if (listing.value === request) listing.value = undefined
  }
}

function cancelSearch() {
  if (dialog.value?.open) return
  listing.value?.abort()
  listing.value = undefined
}

function openSession(id: string) {
  if (props.busy) return
  sessionId.value = id
  dialog.value?.close()
  emit('load', id, { path: customPath.value })
}
</script>

<template>
  <form class="session-id-form" @submit.prevent="submitId">
    <label for="session-source"><Database :size="13" /> OpenCode 来源</label>
    <select id="session-source" v-model="source" :disabled="busy">
      <option value="default">默认 OpenCode</option>
      <option value="custom">自定义 SQLite</option>
    </select>
    <label v-if="source === 'custom'" class="session-database-field">
      <span class="sr-only">SQLite 数据库路径</span>
      <input v-model="path" :disabled="busy" autocomplete="off" spellcheck="false" placeholder="/path/to/opencode.db" />
    </label>
    <div class="session-id-row">
      <input v-model="sessionId" :disabled="busy" autocomplete="off" spellcheck="false" placeholder="ses_..." aria-label="OpenCode Session ID" />
      <button :disabled="busy || !sessionId.trim() || !sourceReady" type="submit" title="读取 Session" aria-label="读取 Session">
        <LoaderCircle v-if="busy" class="spin-icon" :size="14" />
        <ArrowRight v-else :size="14" />
      </button>
    </div>
    <button class="session-browse-button" type="button" :disabled="busy || !sourceReady" @click="openBrowser">
      <List :size="14" /> 浏览会话
    </button>
    <p v-if="error && error !== recentError" class="session-source-error" role="alert">{{ error }}</p>
    <section v-if="customPath" class="session-db-preview" aria-labelledby="session-db-preview-heading">
      <h3 id="session-db-preview-heading">数据库最近会话</h3>
      <p v-if="checkingPath" class="session-db-status" role="status"><LoaderCircle class="spin-icon" :size="13" /> 正在读取会话…</p>
      <p v-else-if="recentError" class="session-source-error" role="alert">{{ recentError }}</p>
      <ul v-else-if="recentSessions?.length" class="session-db-sessions">
        <li v-for="session in recentSessions" :key="session.id">
          <button type="button" :disabled="busy" :title="session.title || session.id" @click="openSession(session.id)">
            <span>{{ session.title || session.id }}</span>
            <small>{{ session.id }}</small>
            <ArrowRight :size="14" />
          </button>
        </li>
      </ul>
      <p v-else-if="recentSessions" class="session-db-status" role="status">此数据库中没有会话。</p>
    </section>
  </form>

  <dialog ref="dialog" class="session-browser" aria-labelledby="session-browser-title" @close="cancelSearch">
    <header>
      <h2 id="session-browser-title">浏览 OpenCode 会话</h2>
      <button class="icon-button" type="button" title="关闭" aria-label="关闭" @click="dialog?.close()"><X :size="17" /></button>
    </header>
    <form class="session-browser-search" @submit.prevent="search">
      <input v-model="query" type="search" autocomplete="off" placeholder="搜索标题或 Session ID" aria-label="搜索标题或 Session ID" autofocus />
      <button class="button secondary" type="submit" :disabled="!!listing"><Search :size="15" /> 搜索</button>
    </form>
    <p v-if="listing" class="session-browser-status" role="status"><LoaderCircle class="spin-icon" :size="15" /> 正在读取会话…</p>
    <p v-else-if="listError" class="session-source-error" role="alert">{{ listError }}</p>
    <template v-else-if="result">
      <p class="session-browser-path">{{ result.databasePath }}</p>
      <ul v-if="result.sessions.length" class="session-browser-results">
        <li v-for="session in result.sessions" :key="session.id">
          <button type="button" :disabled="busy" @click="openSession(session.id)">
            <strong>{{ session.title || session.id }}</strong>
            <small>{{ session.id }} · {{ dateTime.format(session.updatedAt) }}</small>
            <ArrowRight :size="16" />
          </button>
        </li>
      </ul>
      <p v-else class="session-browser-status" role="status">没有匹配的会话。</p>
      <p v-if="result.hasMore" class="session-browser-status">显示最近更新的 {{ result.sessions.length }} 条匹配会话。</p>
    </template>
  </dialog>
</template>
