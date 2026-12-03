<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowLeft, X } from 'lucide-vue-next'
import PartDetails from './PartDetails.vue'
import StepDetails from './StepDetails.vue'
import { isExecutionStepGroup } from '@/model/stepGroups'
import { buildStepTokenPoints } from '@/model/stepTokenUsage'
import type { TimelineStepEntry, TraceStep } from '@/types'

const props = defineProps<{ selection?: TimelineStepEntry & { part?: TraceStep } }>()
const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement>()
const heading = ref<HTMLElement>()
const stepDetails = ref<InstanceType<typeof StepDetails>>()
const part = ref<TraceStep>()
const group = computed(() => props.selection?.group)
const point = computed(() => group.value && buildStepTokenPoints([group.value])[0])
const stepLabel = computed(() => group.value && isExecutionStepGroup(group.value)
  ? 'STEP ' + String(group.value.index).padStart(2, '0')
  : '会话上下文')

watch(() => props.selection, async (selection) => {
  part.value = selection?.part
  if (!selection) {
    dialog.value?.close()
    return
  }
  await nextTick()
  if (props.selection !== selection) return
  if (!dialog.value?.open) dialog.value?.showModal()
  heading.value?.focus()
})

async function selectPart(value: TraceStep) {
  part.value = value
  await nextTick()
  heading.value?.focus()
}

async function backToStep() {
  const leaving = part.value
  part.value = undefined
  await nextTick()
  if (leaving && stepDetails.value) stepDetails.value.focusPart(leaving)
  else heading.value?.focus()
}

function closeFromBackdrop(event: MouseEvent) {
  const bounds = dialog.value?.getBoundingClientRect()
  if (bounds && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.value?.close()
}
</script>

<template>
  <dialog ref="dialog" class="workspace-drawer detail-drawer" aria-labelledby="detail-drawer-heading" @close="emit('close')" @click.self="closeFromBackdrop">
    <template v-if="selection">
    <header class="drawer-heading">
      <div>
        <p v-if="part" class="eyebrow">PART {{ String(part.index).padStart(3, '0') }}</p>
        <h2 id="detail-drawer-heading" ref="heading" tabindex="-1">{{ part ? part.title || part.toolName || part.label : stepLabel }}</h2>
        <p v-if="!part && selection.group.title !== stepLabel" class="process-step-title">{{ selection.group.title }}</p>
      </div>
      <button class="table-icon" type="button" title="关闭详情" aria-label="关闭详情" @click="dialog?.close()"><X :size="18" /></button>
    </header>

    <PartDetails v-if="part" :step="part" :initial-tab="part.rawInput === undefined ? undefined : 'input'" />
    <div v-else class="drawer-body">
      <StepDetails ref="stepDetails" :group="selection.group" :parts="selection.steps" :point="point" @select="selectPart" />
    </div>
    <footer v-if="part" class="drawer-footer">
      <button type="button" class="button secondary" @click="backToStep"><ArrowLeft :size="14" /> 返回 PART 列表</button>
    </footer>
    </template>
  </dialog>
</template>
