import type { TraceStep, TraceStepGroup } from './types'
import { isExecutionStepGroup } from './stepGroups'
import { toolKey } from './traceSteps'

export interface ToolUsage {
  key: string | null
  name: string
  calls: Array<{ part: TraceStep; step?: number }>
  steps: Set<number>
  contextCount: number
}

export function summarizeToolUsage(groups: TraceStepGroup[]): ToolUsage[] {
  const tools = new Map<string | null, ToolUsage>()

  for (const group of groups) {
    const step = isExecutionStepGroup(group) ? group.index : undefined
    for (const part of group.steps) {
      if (part.type !== 'tool') continue
      const key = toolKey(part)
      let tool = tools.get(key)
      if (!tool) {
        tool = { key, name: part.toolName?.trim() || '未命名工具', calls: [], steps: new Set(), contextCount: 0 }
        tools.set(key, tool)
      }
      tool.calls.push({ part, step })
      if (step === undefined) tool.contextCount += 1
      else tool.steps.add(step)
    }
  }

  return [...tools.values()].sort((a, b) => b.calls.length - a.calls.length || a.name.localeCompare(b.name, 'zh-CN'))
}
