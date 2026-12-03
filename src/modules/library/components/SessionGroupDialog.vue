<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import type { StoredSessionGroup } from '../types'

const props = defineProps<{
  mode: 'create' | 'edit' | 'choose' | 'delete'
  group?: StoredSessionGroup
  groups: StoredSessionGroup[]
  sessionIds: string[]
  busy: boolean
  error: string
}>()
const emit = defineEmits<{
  close: []
  create: []
  confirmDelete: []
  save: [name: string, description: string]
  join: [id: string]
  remove: []
}>()
const dialog = ref<HTMLDialogElement>()
const nameInput = ref<HTMLInputElement>()
const name = ref(props.group?.name ?? '')
const description = ref(props.group?.description ?? '')
const destination = ref('')
const title = computed(() => ({ create: '新建分组', edit: '编辑分组', choose: '加入分组', delete: '删除分组' })[props.mode])
const eligible = computed(() => new Set(props.groups.filter((group) => {
  const members = new Set(group.sessionIds)
  return props.sessionIds.some((id) => !members.has(id))
}).map((group) => group.id)))

onMounted(() => dialog.value?.showModal())
watch(() => props.mode, async (mode) => {
  await nextTick()
  if (mode === 'create') nameInput.value?.focus()
  if (mode === 'delete') dialog.value?.querySelector<HTMLElement>('[autofocus]')?.focus()
})

function cancel(event: Event) {
  event.preventDefault()
  if (!props.busy) emit('close')
}

async function close() {
  dialog.value?.close()
  await nextTick()
}

defineExpose({ close })
</script>

<template>
  <dialog ref="dialog" class="workspace-modal group-dialog" aria-labelledby="group-dialog-heading" @cancel="cancel">
    <header class="drawer-heading"><div>
      <h2 id="group-dialog-heading">{{ title }}</h2>
      <p v-if="mode === 'choose' || (mode === 'create' && sessionIds.length)">已选 {{ sessionIds.length }} 条历史会话</p>
    </div></header>
    <form v-if="mode === 'choose'" @submit.prevent="destination && emit('join', destination)">
      <div class="drawer-body">
        <label class="group-field">目标分组
          <select v-model="destination" :disabled="busy" required autofocus>
            <option value="" disabled>请选择分组</option>
            <option v-for="entry in groups" :key="entry.id" :value="entry.id" :disabled="!eligible.has(entry.id)">
              {{ entry.name }} · {{ entry.sessionIds.length }} 条会话{{ eligible.has(entry.id) ? '' : ' · 已添加' }}
            </option>
          </select>
        </label>
        <p v-if="error" class="drawer-error" role="alert">{{ error }}</p>
      </div>
      <footer class="drawer-footer">
        <button class="button secondary group-dialog-leading" type="button" :disabled="busy" @click="emit('create')"><Plus :size="15" /> 新建分组</button>
        <button class="button secondary" type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button class="button primary" type="submit" :disabled="!destination || busy">加入分组</button>
      </footer>
    </form>
    <form v-else-if="mode === 'delete'" @submit.prevent="emit('remove')">
      <div class="drawer-body">
        <p>删除「{{ group?.name }}」及其成员关系。组内会话仍可在历史会话中打开。</p>
        <p v-if="error" class="drawer-error" role="alert">{{ error }}</p>
      </div>
      <footer class="drawer-footer">
        <button class="button secondary" type="button" :disabled="busy" autofocus @click="emit('close')">取消</button>
        <button class="button danger" type="submit" :disabled="busy">删除分组</button>
      </footer>
    </form>
    <form v-else @submit.prevent="name.trim() && emit('save', name.trim(), description.trim())">
      <div class="drawer-body group-fields">
        <label class="group-field">分组名称<input ref="nameInput" v-model="name" maxlength="36" placeholder="例如：会话索引优化" :disabled="busy" required autofocus /></label>
        <label class="group-field">分组说明（选填）<input v-model="description" maxlength="100" placeholder="记录本组的对比目的" :disabled="busy" /></label>
        <p v-if="error" class="drawer-error" role="alert">{{ error }}</p>
      </div>
      <footer class="drawer-footer">
        <button v-if="mode === 'edit'" class="button secondary group-dialog-leading" type="button" :disabled="busy" @click="emit('confirmDelete')"><Trash2 :size="15" /> 删除分组</button>
        <button class="button secondary" type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button class="button primary" type="submit" :disabled="!name.trim() || busy">{{ mode === 'create' ? '创建分组' : '保存' }}</button>
      </footer>
    </form>
  </dialog>
</template>
