<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChartNoAxesColumnIncreasing, ChevronRight, Folder, Plus, Search } from 'lucide-vue-next'
import type { StoredSessionGroup } from '../types'

const props = defineProps<{ groups: StoredSessionGroup[]; loading: boolean; error: string }>()
const emit = defineEmits<{ open: [group: StoredSessionGroup]; create: [] }>()
const query = ref('')
const visible = computed(() => {
  const search = query.value.trim().toLowerCase()
  return props.groups.filter((group) => `${group.name} ${group.description}`.toLowerCase().includes(search))
})
</script>

<template>
  <section class="session-history" aria-labelledby="groups-heading">
    <header class="page-heading">
      <div class="group-page-title"><span class="file-icon"><ChartNoAxesColumnIncreasing :size="20" /></span><h2 id="groups-heading" tabindex="-1">分组对比</h2></div>
      <button class="button primary" type="button" :disabled="loading" @click="emit('create')"><Plus :size="16" /> 新建分组</button>
    </header>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <section class="panel history-panel" aria-label="分组列表">
      <div class="history-tools">
        <label class="search-box"><Search :size="15" /><input v-model="query" type="search" placeholder="搜索分组名称或说明" aria-label="搜索分组" /></label>
        <span v-if="!loading" role="status">{{ visible.length }} 个分组</span>
      </div>
      <div v-if="loading" class="empty-state history-empty" role="status">正在读取本地分组…</div>
      <ul v-else-if="visible.length" class="group-list">
        <li v-for="group in visible" :key="group.id">
          <button class="group-row" type="button" @click="emit('open', group)">
            <span class="file-icon"><Folder :size="17" /></span>
            <span class="group-row-text"><strong>{{ group.name }}</strong><small v-if="group.description">{{ group.description }}</small></span>
            <span class="group-row-count">{{ group.sessionIds.length }} 条会话</span><ChevronRight :size="16" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <div v-else class="empty-state history-empty"><Folder :size="24" /><h3>{{ query.trim() ? '没有匹配的分组' : '暂无分组' }}</h3></div>
    </section>
  </section>
</template>
