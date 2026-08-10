import type { TokenUsage, TraceStep } from '@/types'
import { stepTimeSpan, sumStepDurations, sumTokens } from '@/parser/utils'

export interface TodoTask {
  number: number
  content: string
  status?: string
}

export interface TraceTaskPhase {
  id: string
  fromStep: number
  toStep: number
  kind: 'preparation' | 'task' | 'completed'
  tasks: TodoTask[]
  confidence: 'exact' | 'combined' | 'untracked'
  label: string
  title: string
  partCount: number
  durationMs?: number
  toolCount: number
  tokens: TokenUsage
}

interface TodoSnapshot {
  stepIndex: number
  todos: TodoTask[]
}

function todoSnapshot(step: TraceStep): TodoSnapshot | undefined {
  if (step.type !== 'tool' || step.toolName?.toLowerCase() !== 'todowrite') return undefined
  const input = step.rawInput && typeof step.rawInput === 'object' && !Array.isArray(step.rawInput)
    ? step.rawInput as Record<string, unknown>
    : undefined
  if (!Array.isArray(input?.todos)) return undefined
  const todos = input.todos.flatMap((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return []
    const todo = value as Record<string, unknown>
    if (typeof todo.content !== 'string') return []
    return [{
      number: index + 1,
      content: todo.content,
      status: typeof todo.status === 'string' ? todo.status : undefined,
    }]
  })
  return todos.length ? { stepIndex: step.index, todos } : undefined
}

function activeTaskNumbers(snapshot: TodoSnapshot): number[] {
  return snapshot.todos.filter((todo) => todo.status === 'in_progress').map((todo) => todo.number)
}

function taskRange(snapshot: TodoSnapshot, next?: TodoSnapshot): TodoTask[] {
  const active = activeTaskNumbers(snapshot)
  if (!active.length) return []
  const first = Math.min(...active)
  const nextActive = next ? activeTaskNumbers(next) : []
  let last = Math.max(...active)

  if (nextActive.length && Math.min(...nextActive) > first) {
    last = Math.min(...nextActive) - 1
  } else if (next && !nextActive.length) {
    const completedAfter = next.todos
      .filter((todo) => todo.number >= first && todo.status === 'completed')
      .map((todo) => todo.number)
    if (completedAfter.length) last = Math.max(...completedAfter)
  }

  return snapshot.todos.filter((todo) => todo.number >= first && todo.number <= last)
}

function taskLabel(tasks: TodoTask[]): string {
  if (tasks.length === 1) return `TASK ${String(tasks[0].number).padStart(2, '0')}`
  return `TASK ${String(tasks[0].number).padStart(2, '0')}–${String(tasks.at(-1)?.number).padStart(2, '0')}`
}

export function buildTaskPhases(steps: TraceStep[]): TraceTaskPhase[] {
  const snapshots = steps.map(todoSnapshot).filter((value): value is TodoSnapshot => value !== undefined)
  if (!snapshots.length) return []

  const phases: TraceTaskPhase[] = []
  if (snapshots[0].stepIndex > 1) {
    phases.push({
      id: 'task-preparation',
      fromStep: 1,
      toStep: snapshots[0].stepIndex - 1,
      kind: 'preparation',
      tasks: [],
      confidence: 'untracked',
      label: 'PREP',
      title: '建立待办清单前',
      partCount: 0,
      toolCount: 0,
      tokens: { source: 'missing' },
    })
  }

  snapshots.forEach((snapshot, index) => {
    const next = snapshots[index + 1]
    const tasks = taskRange(snapshot, next)
    const completed = !tasks.length
    phases.push({
      id: `task-phase-${index + 1}`,
      fromStep: snapshot.stepIndex,
      toStep: (next?.stepIndex ?? steps.length + 1) - 1,
      kind: completed ? 'completed' : 'task',
      tasks,
      confidence: completed ? 'untracked' : tasks.length === 1 ? 'exact' : 'combined',
      label: completed ? 'DONE' : taskLabel(tasks),
      title: completed
        ? '清单完成后'
        : tasks.map((task) => task.content).join(' / '),
      partCount: 0,
      toolCount: 0,
      tokens: { source: 'missing' },
    })
  })

  return phases.filter((phase) => phase.fromStep <= phase.toStep).map((phase) => {
    const phaseSteps = steps.filter((step) => step.index >= phase.fromStep && step.index <= phase.toStep)
    return {
      ...phase,
      partCount: phaseSteps.length,
      durationMs: stepTimeSpan(phaseSteps) ?? sumStepDurations(phaseSteps),
      toolCount: phaseSteps.filter((step) => step.type === 'tool').length,
      tokens: sumTokens(phaseSteps.map((step) => step.tokens)),
    }
  })
}

export function taskPhaseForStep(phases: TraceTaskPhase[], stepIndex: number): TraceTaskPhase | undefined {
  return phases.find((phase) => stepIndex >= phase.fromStep && stepIndex <= phase.toStep)
}
