<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { PlugZap, Save, X } from 'lucide-vue-next'
import { isBackdropClick } from '@/shared/ui/dialog'
import { listAiProviders, saveAiProvider, testAiProvider } from '@/platform/aiComparisonClient'
import { isRemoteHttpModelUrl, providerPresets, type AiProvider, type ProviderDraft, type ProviderKind } from '@/platform/aiProtocol'

const open = defineModel<boolean>('open', { required: true })
const provider = defineModel<AiProvider | undefined>('provider', { required: true })
const dialog = ref<HTMLDialogElement>()
const opener = ref<HTMLElement>()
const kind = ref<ProviderKind>('deepseek')
const url = ref<string>(providerPresets.deepseek.url)
const model = ref<string>(providerPresets.deepseek.model)
const contextTokens = ref<number>(providerPresets.deepseek.contextTokens)
const apiKey = ref('')
const consentedHttpUrl = ref('')
const remoteHttp = computed(() => kind.value === 'custom' && isRemoteHttpModelUrl(url.value))
const allowInsecureHttp = computed({
  get: () => remoteHttp.value && consentedHttpUrl.value === url.value,
  set: (checked) => { consentedHttpUrl.value = checked ? url.value : '' },
})
const busy = ref<'test' | 'save'>()
const message = ref('')
const failed = ref(false)
const history = shallowRef<AiProvider[]>([])
const editing = shallowRef<AiProvider>()
const unchanged = computed(() => {
  const current = editing.value
  return current && !apiKey.value.trim() && current.kind === kind.value && current.url === url.value
    && current.model === model.value && current.contextTokens === contextTokens.value && !!current.allowInsecureHttp === allowInsecureHttp.value
})
let testController: AbortController | undefined
let historyController: AbortController | undefined
let visit = 0

function loadForm(current?: AiProvider) {
  editing.value = current
  kind.value = current?.kind ?? 'deepseek'
  const preset = providerPresets[kind.value]
  url.value = current?.url ?? preset.url
  consentedHttpUrl.value = current?.allowInsecureHttp ? current.url : ''
  model.value = current?.model ?? preset.model
  contextTokens.value = current?.contextTokens ?? preset.contextTokens
  apiKey.value = ''
  message.value = ''
  failed.value = false
}

watch(open, async (visible) => {
  if (!visible) { dialog.value?.close(); return }
  const current = provider.value
  history.value = current ? [current] : []
  loadForm(current)
  await nextTick()
  if (!open.value || !dialog.value || dialog.value.open) return
  opener.value = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  dialog.value.showModal()
  const request = new AbortController()
  historyController = request
  try {
    const saved = await listAiProviders(request.signal)
    if (request.signal.aborted) return
    history.value = saved
    // Switch an already-selected configuration to its latest revision when the user has left the form untouched.
    if (current && unchanged.value && editing.value?.id === current.id) {
      const latest = history.value.find(({ id }) => id === current.id)
      if (latest && latest.revision !== current.revision) loadForm(latest)
    }
  } catch (error) {
    if (!request.signal.aborted && !busy.value) {
      message.value = error instanceof Error ? error.message : '无法读取已保存模型。'
      failed.value = true
    }
  }
}, { immediate: true, flush: 'post' })

function chooseSaved(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return
  const id = event.target.value
  loadForm(history.value.find((entry) => entry.id === id))
}

function preset() {
  const defaults = providerPresets[kind.value]
  url.value = defaults.url
  model.value = defaults.model
  contextTokens.value = defaults.contextTokens
  consentedHttpUrl.value = ''
  apiKey.value = ''
}

function close() {
  visit++
  testController?.abort()
  historyController?.abort()
  apiKey.value = ''
  busy.value = undefined
  open.value = false
  if (opener.value?.isConnected) opener.value.focus({ preventScroll: true })
}

async function submit(action: 'test' | 'save') {
  if (busy.value) return
  const current = editing.value
  const draft: ProviderDraft = { kind: kind.value, url: url.value, model: model.value, contextTokens: contextTokens.value,
    apiKey: apiKey.value, allowInsecureHttp: allowInsecureHttp.value, providerId: current?.id, providerRevision: current?.revision }
  const savedOnly = unchanged.value && current
  busy.value = action
  message.value = ''
  failed.value = false
  const token = ++visit
  try {
    if (action === 'test') {
      testController = new AbortController()
      await testAiProvider(savedOnly ? { providerId: savedOnly.id, providerRevision: savedOnly.revision } : draft, testController.signal)
      if (token === visit) message.value = '连接成功。'
    } else {
      const saved = savedOnly || await saveAiProvider(draft)
      if (token !== visit) return
      provider.value = saved
      open.value = false
    }
  } catch (error) {
    if (token !== visit) return
    failed.value = true
    message.value = error instanceof Error ? error.message : '模型配置失败。'
  } finally {
    if (token === visit) busy.value = undefined
  }
}

onBeforeUnmount(() => { testController?.abort(); historyController?.abort() })
</script>

<template>
  <dialog ref="dialog" class="workspace-drawer ai-provider-drawer" aria-labelledby="ai-provider-heading" @close="close" @click.self="isBackdropClick($event, dialog) && dialog?.close()">
    <header class="drawer-heading">
      <h2 id="ai-provider-heading">模型设置</h2>
      <button type="button" class="table-icon" aria-label="关闭模型设置" title="关闭模型设置" @click="dialog?.close()"><X :size="16" /></button>
    </header>
    <form id="ai-provider-form" class="drawer-body ai-provider-form" autocomplete="off" @input="message = ''" @submit.prevent="submit('save')">
      <label class="group-field">已保存模型
        <select :value="editing?.id ?? ''" autofocus :disabled="!!busy" @change="chooseSaved">
          <option value="">新建配置</option>
          <option v-for="item in history" :key="item.id" :value="item.id">{{ providerPresets[item.kind].label }} · {{ item.model }}{{ item.kind === 'custom' ? ` · ${item.url}` : '' }}</option>
        </select>
      </label>
      <label class="group-field">服务商<select v-model="kind" :disabled="!!busy" @change="preset"><option v-for="(item, key) in providerPresets" :key="key" :value="key">{{ item.label }}</option></select></label>
      <label class="group-field">接口 URL<input v-model.trim="url" type="url" required :readonly="kind !== 'custom'" :disabled="!!busy" placeholder="http://127.0.0.1:11434/v1" /></label>
      <div v-if="remoteHttp">
        <label class="ai-http-opt-in"><input v-model="allowInsecureHttp" type="checkbox" :disabled="!!busy" aria-describedby="ai-http-warning" /> 允许此地址使用明文 HTTP</label>
        <p id="ai-http-warning" class="ai-http-warning">API Key 和会话内容会以明文传输。</p>
      </div>
      <label class="group-field">Model ID<input v-model.trim="model" required maxlength="160" :disabled="!!busy" /></label>
      <label class="group-field">API Key<input v-model="apiKey" type="password" maxlength="4096" autocomplete="new-password" :disabled="!!busy" :placeholder="editing && editing.kind === kind && editing.url === url ? '留空沿用已保存 Key' : '可用本机环境变量或留空'" /></label>
      <label class="group-field">上下文窗口（Token）<input v-model.number="contextTokens" type="number" min="8192" max="2000000" required :disabled="!!busy" /></label>
      <p v-if="message" class="ai-provider-status" :class="{ 'drawer-error': failed }" :role="failed ? 'alert' : 'status'">{{ message }}</p>
    </form>
    <footer class="drawer-footer">
      <button type="button" class="button secondary ai-test-button" :disabled="!!busy" @click="submit('test')"><PlugZap :size="15" />{{ busy === 'test' ? '测试中' : '测试连接' }}</button>
      <button type="submit" form="ai-provider-form" class="button primary" :disabled="!!busy"><Save :size="15" />{{ unchanged ? '使用模型' : editing ? '更新并使用' : '保存模型' }}</button>
    </footer>
  </dialog>
</template>
