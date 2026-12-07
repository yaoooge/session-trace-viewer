<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { StoredSession } from '../types'

const props = defineProps<{
  session: StoredSession
  save: (session: StoredSession, title: string) => Promise<void>
}>()
const emit = defineEmits<{ closed: [] }>()
const dialog = ref<HTMLDialogElement>()
const nameInput = ref<HTMLInputElement>()
const title = ref(props.session.title)
const saving = ref(false)
const error = ref('')

onMounted(() => {
  dialog.value?.showModal()
  nameInput.value?.select()
})

async function submit() {
  if (saving.value || !title.value.trim()) return
  error.value = ''
  saving.value = true
  try {
    await props.save(props.session, title.value)
    dialog.value?.close()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
    nameInput.value?.focus()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="workspace-modal" aria-labelledby="session-rename-heading" @close="emit('closed')" @cancel="saving && $event.preventDefault()">
    <header class="drawer-heading"><h2 id="session-rename-heading">重命名会话</h2></header>
    <form @submit.prevent="submit">
      <div class="drawer-body">
        <label class="group-field">会话名称
          <input ref="nameInput" v-model="title" maxlength="120" required autofocus :readonly="saving" />
        </label>
        <p v-if="error" class="drawer-error" role="alert">{{ error }}</p>
      </div>
      <footer class="drawer-footer">
        <button class="button secondary" type="button" :disabled="saving" @click="dialog?.close()">取消</button>
        <button class="button primary" type="submit" :disabled="saving || !title.trim()">{{ saving ? '保存中…' : '保存' }}</button>
      </footer>
    </form>
  </dialog>
</template>
