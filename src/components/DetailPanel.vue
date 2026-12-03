<script setup lang="ts">
import { ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import PartDetails from './PartDetails.vue'
import type { TraceStep } from '@/types'

const props = defineProps<{ step?: TraceStep }>()
const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement>()

watch(() => props.step, (step) => {
  if (step && !dialog.value?.open) dialog.value?.showModal()
  else if (!step && dialog.value?.open) dialog.value.close()
}, { flush: 'post' })

function closeFromBackdrop(event: MouseEvent) {
  const bounds = dialog.value?.getBoundingClientRect()
  if (bounds && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.value?.close()
}
</script>

<template>
  <dialog ref="dialog" class="workspace-drawer detail-drawer" aria-labelledby="detail-drawer-heading" @close="emit('close')" @click.self="closeFromBackdrop">
    <template v-if="step">
    <header class="drawer-heading">
      <div>
        <p class="eyebrow">PART {{ String(step.index).padStart(3, '0') }}</p>
        <h2 id="detail-drawer-heading">{{ step.title || step.toolName || step.label }}</h2>
      </div>
      <button class="table-icon" type="button" title="关闭详情" aria-label="关闭详情" @click="dialog?.close()"><X :size="18" /></button>
    </header>

    <PartDetails :step="step" />
    </template>
  </dialog>
</template>
