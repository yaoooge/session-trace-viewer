import { computed, ref, watch, type Ref } from 'vue'
import { summarizeSession, type ComparisonSession, type ComparisonSource, type ToolMetric } from './sessionComparison'

export function useSessionComparison(
  groupId: Readonly<Ref<string | undefined>>,
  members: Readonly<Ref<readonly ComparisonSource[]>>,
) {
  const tab = ref<'metrics' | 'tools' | 'ai'>('metrics')
  const toolMetric = ref<ToolMetric>('calls')
  const excludedIds = ref(new Set<string>())
  const summaries = new WeakMap<ComparisonSource, ComparisonSession>()

  watch(groupId, () => {
    tab.value = 'metrics'
    toolMetric.value = 'calls'
    excludedIds.value = new Set()
  }, { flush: 'sync' })

  const sessions = computed(() => members.value.map((session) => {
    const previous = summaries.get(session)
    if (previous) return previous
    const summary = summarizeSession(session)
    summaries.set(session, summary)
    return summary
  }))

  return { tab, toolMetric, excludedIds, sessions }
}
