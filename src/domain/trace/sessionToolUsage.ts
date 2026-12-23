import type { TraceStep, TraceStepGroup } from './types'
import { isExecutionStepGroup } from './stepGroups'
import { isFailedStep, toolKey } from './traceSteps'

export interface ToolCall {
  part: TraceStep
  step?: number
  durationMs?: number
}

export interface ToolUsage {
  key: string | null
  name: string
  calls: ToolCall[]
  steps: Set<number>
  contextCount: number
  timedCount: number
  totalMs?: number
  averageMs?: number
  longest?: ToolCall
  failedMs?: number
  failedCount: number
  timedFailures: number
}

function callDuration(part: TraceStep) {
  const { startMs, endMs, durationMs } = part
  const ms = startMs !== undefined && endMs !== undefined ? endMs - startMs : durationMs
  return ms !== undefined && Number.isFinite(ms) && ms >= 0 ? ms : undefined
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
        tool = {
          key, name: part.toolName?.trim() || '未命名工具', calls: [], steps: new Set(), contextCount: 0,
          timedCount: 0, failedCount: 0, timedFailures: 0,
        }
        tools.set(key, tool)
      }
      const durationMs = callDuration(part)
      const call = { part, step, durationMs }
      tool.calls.push(call)
      const failed = isFailedStep(part)
      if (failed) tool.failedCount++
      if (durationMs !== undefined) {
        tool.timedCount++
        tool.totalMs = (tool.totalMs ?? 0) + durationMs
        tool.averageMs = tool.totalMs / tool.timedCount
        if (durationMs > (tool.longest?.durationMs ?? -1)) tool.longest = call
        if (failed) {
          tool.timedFailures++
          tool.failedMs = (tool.failedMs ?? 0) + durationMs
        }
      }
      if (step === undefined) tool.contextCount += 1
      else tool.steps.add(step)
    }
  }

  return [...tools.values()].sort((a, b) => b.calls.length - a.calls.length || a.name.localeCompare(b.name, 'zh-CN'))
}
