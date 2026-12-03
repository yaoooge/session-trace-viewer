import { asNumber, asRecord, asString, safeJsonParse } from './values'
import { isFailedStep, toolKey } from './traceSteps'
import { isExecutionStepGroup } from './stepGroups'
import type { SessionTrace, TraceStep, TraceStepGroup } from './types'

export type RepeatReason = 'retry' | 'reread' | 'retest' | 'suspected' | 'unknown'
export type DiagnosticKind = 'failure' | 'timeout' | 'abort' | 'phase' | 'partial' | 'unknown'

export interface Evidence {
  part: TraceStep
  step?: number
}

export interface RepeatGroup {
  key: string
  kind: 'read' | 'command'
  label: string
  scope: string
  calls: Array<Evidence & { reason?: RepeatReason }>
}

export interface DiagnosticAttempt extends Evidence {
  kind?: DiagnosticKind
  note: string
  exitCode?: number
}

export interface DiagnosticChain {
  id: string
  title: string
  attempts: DiagnosticAttempt[]
  recovery?: DiagnosticAttempt
  state: 'pending' | 'recovered' | 'unknown'
  recoveryMs?: number
}

const reads = new Set(['read', 'read_file', 'readfile'])
const edits = new Set(['edit', 'write', 'edit_file', 'write_file', 'replace', 'apply_patch', 'multiedit'])
const commands = new Set(['bash', 'execute', 'shell', 'terminal', 'exec_command', 'run_command', 'powershell'])
const searches = new Set(['grep', 'glob', 'rg', 'list', 'list_files', 'search', 'search_files', 'find_files'])
const coordination = new Set(['todo', 'todowrite', 'todoread', 'update_plan', 'task', 'question', 'spawn_agent', 'wait_agent', 'send_message'])
const successful = /^(completed|success|succeeded|done|ok)$/i
const absolute = /^(?:\/|[a-z]:[\\/])/i
const simpleInspection = /^\s*(?:(?:pwd|ls|cat|head|tail|wc|stat|which)\b|git\s+(?:diff|status|log|show)\b)/
const testOrBuild = /^\s*(?:(?:pytest|vitest|jest)\b|(?:npm|pnpm|yarn|bun|go|cargo)\b.*\b(?:test|check|build)\b)/

export function toolPurpose(part: TraceStep) {
  const tool = toolKey(part) ?? ''
  if (reads.has(tool) || searches.has(tool)) return 'read'
  if (edits.has(tool)) return 'edit'
  if (coordination.has(tool)) return 'coordination'
  const input = asRecord(part.rawInput)
  if (commands.has(tool) || asString(input?.command) || asString(input?.cmd)) return 'command'
  return 'other'
}

function pathKey(path: string, directory?: string): string | undefined {
  const value = path.replaceAll('\\', '/')
  const full = absolute.test(value) ? value : directory && absolute.test(directory) ? directory.replaceAll('\\', '/') + '/' + value : undefined
  if (!full) return undefined
  const prefix = full.startsWith('//') ? '//' : full.startsWith('/') ? '/' : full.slice(0, 3)
  const segments: string[] = []
  for (const segment of full.slice(prefix.length).split('/')) {
    if (segment === '..') segments.pop()
    else if (segment && segment !== '.') segments.push(segment)
  }
  return prefix + segments.join('/')
}

function workingDirectory(part: TraceStep, input: Record<string, unknown> | undefined, workspace?: string) {
  const inherited = part.directory ?? workspace
  const explicit = asString(input?.workdir) ?? asString(input?.cwd) ?? asString(input?.work_dir)
  return explicit ? pathKey(explicit, inherited) : inherited && pathKey(inherited)
}

function pathsForEdit(input: Record<string, unknown> | undefined, directory?: string) {
  const path = asString(input?.filePath) ?? asString(input?.file_path) ?? asString(input?.path)
  const patch = asString(input?.patchText) ?? asString(input?.patch)
  const paths = path ? [path] : patch ? [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)].map((match) => (match[1] ?? match[2]).trim()) : []
  return [...new Set(paths.map((value) => pathKey(value, directory) ?? value).filter(Boolean))]
}

function structuredResult(output: unknown) {
  const findResult = (value: unknown) => {
    const record = asRecord(value)
    return record && typeof record.ok === 'boolean' && (asRecord(record.levels) || asString(record.action) || asString(record.taskStatus) || Array.isArray(record.errors) || (asString(record.mode) && asRecord(record.device))) ? record : undefined
  }
  if (typeof output !== 'string') return findResult(output)
  if (output.length > 128_000) return undefined
  const direct = findResult(safeJsonParse(output.trim()))
  if (direct) return direct
  for (const match of output.matchAll(/^\{[^\r\n]*\}$|^\{\r?\n[\s\S]*?^\}/gm)) {
    const result = findResult(safeJsonParse(match[0]))
    if (result) return result
  }
}

function commandPhase(command: string, directory: string | undefined, result: Record<string, unknown> | undefined) {
  if (!directory || !result) return undefined
  const script = command.match(/(?:^|[\n;])\s*(?:python[\d.]*|node|bash)\s+([\w./-]+\.(?:py|[cm]?js|sh))\s+([^\n;&|]+)/)
  if (!script) return undefined
  const args = script[2]
  const batch = args.match(/(?:^|\s)--batch-id(?:=|\s+)([\w.-]+)/)?.[1]
  const target = args.match(/^([\w./-]+)(?:\s+([\w./-]+))?/)
  if (batch && target?.[2]) return JSON.stringify([directory, script[1], target[1], target[2], batch])
  if (target?.[1] && !target[1].startsWith('-')) return JSON.stringify([directory, script[1], target[1]])
}

function phaseFailures(levels: Record<string, unknown>, parent = ''): string[] {
  return Object.entries(levels).flatMap(([label, value]) => {
    const name = parent ? parent + ' / ' + label.split(/[\\/]/).at(-1) : label
    if (typeof value === 'number' && value !== 0) return [name + ' = ' + value]
    const children = asRecord(value)
    return children ? phaseFailures(children, name) : []
  })
}

function inspectCall(part: TraceStep, command?: string, result?: Record<string, unknown>) {
  const output = asRecord(part.rawOutput)
  const exit = part.exitCode ?? asNumber(output?.exitCode) ?? asNumber(output?.exit_code) ?? asNumber(output?.exit)
  const rawError = asRecord(part.rawError)
  const status = (part.status ?? '') + ' ' + (asString(rawError?.name) ?? '')
  const shellText = typeof part.rawOutput === 'string' ? part.rawOutput.split('<shell_metadata>').at(-1) ?? '' : ''
  const timedOut = /timeout|timed.out/i.test(status) || output?.timedOut === true || /shell tool terminated command after exceeding timeout/i.test(shellText)
  const aborted = /abort|cancel|interrupt/i.test(status) || output?.aborted === true || /^(?:\s|<[^>]+>)*user aborted the command\b/i.test(shellText)
  const levels = asRecord(result?.levels)
  const failures = levels ? phaseFailures(levels) : []
  const expectedExit = exit === 1 && !!command && !/[\r\n;|&]/.test(command)
    && (/^\s*(?:[\w./-]+\/)?(?:rg|grep)\b/.test(command) || /^\s*git\s+diff\b.*\s--(?:exit-code|quiet)(?:\s|$)/.test(command))

  if (timedOut) return { kind: 'timeout', note: '记录到超时', confirmedSuccess: false } as const
  if (aborted) return { kind: 'abort', note: '记录到中止', confirmedSuccess: false } as const
  if (result?.ok === false || failures.length) {
    const detail = asString(result?.error) ?? (Array.isArray(result?.errors) ? result.errors.find((error) => typeof error === 'string') : undefined)
    return { kind: 'phase', note: failures.join(' · ') || detail?.slice(0, 240) || '脚本结果报告失败', confirmedSuccess: false } as const
  }
  if (exit !== undefined && exit !== 0 && !expectedExit) {
    if (result?.ok === true) return { kind: 'partial', note: '脚本阶段成功，外层命令退出 ' + exit, confirmedSuccess: true } as const
    const unknown = command?.includes('/dev/null') && !part.rawError && !isFailedStep(part)
    return { kind: unknown ? 'unknown' as const : 'failure' as const, note: '进程退出 ' + exit, exitCode: exit, confirmedSuccess: false }
  }
  if (part.rawError || isFailedStep(part)) return { kind: 'failure', note: '记录到工具或请求错误', confirmedSuccess: false } as const
  return { kind: undefined, note: expectedExit ? '命令记录到正常的空结果或差异' : exit === 0 || result?.ok === true || (!command && successful.test(part.status ?? '')) ? '记录到成功' : '未提供执行结果', confirmedSuccess: exit === 0 || expectedExit || result?.ok === true || (!command && successful.test(part.status ?? '')) } as const
}

export function analyzeSession(trace: SessionTrace, groups: TraceStepGroup[]) {
  const stepNumber = new Map<string, number>()
  for (const group of groups) {
    if (isExecutionStepGroup(group)) for (const part of group.steps) stepNumber.set(part.id, group.index)
  }
  const byEvidence = (part: TraceStep): Evidence => ({ part, step: stepNumber.get(part.id) })
  const directory = trace.metadata.directory
  const displayPath = (path: string) => {
    const root = directory && pathKey(directory)
    return root && path.startsWith(root.replace(/\/$/, '') + '/') ? path.slice(root.replace(/\/$/, '').length + 1) : path
  }
  const repeatGroups = new Map<string, RepeatGroup>()
  const editGroups = new Map<string, Evidence[]>()
  const diagnostic = new Map<string, DiagnosticChain>()
  const counts = { read: { seen: 0, recognized: 0, repeated: 0 }, command: { seen: 0, recognized: 0, repeated: 0 } }
  const repeatReasons: Record<RepeatReason, number> = { retry: 0, reread: 0, retest: 0, suspected: 0, unknown: 0 }
  const inspected = new Map<string, ReturnType<typeof inspectCall>>()
  const abortedMessages = new Set<string>()
  let lastEdit: TraceStep | undefined

  for (const part of trace.steps) {
    if (part.type !== 'tool' && !part.rawError) continue
    if (part.type !== 'tool' && part.messageId && abortedMessages.has(part.messageId)
      && /abort|cancel|interrupt/i.test(asString(asRecord(part.rawError)?.name) ?? '')) continue
    const tool = toolKey(part) ?? ''
    const input = asRecord(part.rawInput)
    const isRead = reads.has(tool)
    const command = asString(input?.command) ?? asString(input?.cmd)
    const isCommand = commands.has(tool) || command !== undefined
    const workdir = workingDirectory(part, input, directory)
    const readPath = asString(input?.filePath) ?? asString(input?.file_path) ?? asString(input?.path)
    const target = isRead && readPath ? pathKey(readPath, workdir) ?? (!absolute.test(readPath) && !workdir ? undefined : readPath) : undefined
    const startLine = asNumber(input?.offset) ?? asNumber(input?.start_line) ?? asNumber(input?.startLine)
    const endLine = asNumber(input?.end_line) ?? asNumber(input?.endLine)
    const limit = asNumber(input?.limit)
    const range = [startLine, endLine, limit]
    const kind = isRead ? 'read' as const : isCommand ? 'command' as const : undefined
    const key = isRead && target ? JSON.stringify(['read', target, range]) : isCommand && command?.trim() && workdir ? JSON.stringify(['command', workdir, command]) : undefined
    const structured = isCommand ? structuredResult(part.rawOutput) : undefined
    const phaseKey = commandPhase(command ?? '', workdir, structured)
    const result = inspectCall(part, command, phaseKey || asRecord(structured?.levels) || asString(structured?.action) ? structured : undefined)
    inspected.set(part.id, result)
    const evidence = byEvidence(part)

    if (part.messageId && part.type === 'tool' && result.kind === 'abort') abortedMessages.add(part.messageId)
    if (edits.has(tool) && result.confirmedSuccess) {
      for (const path of pathsForEdit(input, workdir)) {
        const calls = editGroups.get(path) ?? []
        calls.push(evidence)
        editGroups.set(path, calls)
        lastEdit = part
      }
    }

    if (kind) counts[kind].seen++
    if (kind && key) {
      counts[kind].recognized++
      const group = repeatGroups.get(key) ?? {
        key,
        kind,
        label: kind === 'read' ? displayPath(target!) : command!,
        scope: kind === 'read'
          ? range.every((value) => value === undefined) ? '读取范围未指定' : '起始行 ' + (range[0] ?? '未指定') + (endLine !== undefined ? ' · 结束行 ' + endLine : limit !== undefined ? ' · 行数 ' + limit : '')
          : workdir!,
        calls: [],
      }
      const previous = group.calls.at(-1)?.part
      let reason: RepeatReason | undefined
      if (previous) {
        const prior = inspected.get(previous.id)
        const overlaps = previous.endMs !== undefined && part.startMs !== undefined && previous.endMs > part.startMs
        const edited = isRead ? editGroups.get(target!)?.at(-1)?.part : lastEdit
        const changed = edited && edited.index > previous.index
        if (overlaps) reason = 'unknown'
        else if (prior?.kind && !prior.confirmedSuccess && prior.kind !== 'unknown') reason = 'retry'
        else if (isRead && changed) reason = 'reread'
        else if (isCommand && changed && testOrBuild.test(command ?? '')) reason = 'retest'
        else if ((isRead || (command && simpleInspection.test(command) && !/[\r\n;|&><$]/.test(command))) && prior?.confirmedSuccess && result.confirmedSuccess
          && !changed && typeof part.rawOutput === 'string' && part.rawOutput && part.rawOutput === previous.rawOutput) reason = 'suspected'
        else reason = 'unknown'
        counts[kind].repeated++
        repeatReasons[reason]++
      }
      group.calls.push({ ...evidence, reason })
      repeatGroups.set(key, group)
    }

    const diagnosticKey = phaseKey ?? key ?? part.id
    const existing = diagnostic.get(diagnosticKey)
    const lastAttempt = existing?.attempts.at(-1)?.part
    const sequential = !lastAttempt || lastAttempt.endMs === undefined || part.startMs === undefined || lastAttempt.endMs <= part.startMs
    if (result.kind || (existing && !existing.recovery && sequential)) {
      const chain: DiagnosticChain = existing && !existing.recovery && sequential ? existing : {
        id: part.id,
        title: part.title || part.toolName || part.label,
        attempts: [],
        state: 'pending',
      }
      const attempt = { ...evidence, kind: result.kind, note: result.note, exitCode: result.exitCode }
      chain.attempts.push(attempt)
      if (result.confirmedSuccess && chain.attempts.length > 1) {
        chain.recovery = attempt
        const start = chain.attempts[0].part.endMs
        const end = part.endMs
        if (start !== undefined && end !== undefined && end >= start) chain.recoveryMs = end - start
      }
      chain.state = chain.recovery ? 'recovered' : chain.attempts.every((entry) => entry.kind === 'unknown') ? 'unknown' : 'pending'
      // An exact target can fail again after a successful recovery.
      if (existing && chain !== existing) diagnostic.set(existing.id, existing)
      diagnostic.set(diagnosticKey, chain)
    }
  }

  const chains = [...new Set(diagnostic.values())].sort((a, b) => {
    const rank = { pending: 0, recovered: 1, unknown: 2 }
    return rank[a.state] - rank[b.state] || b.attempts[0].part.index - a.attempts[0].part.index
  })
  const editList = [...editGroups].map(([key, calls]) => ({ key, path: displayPath(key), calls })).sort((a, b) => b.calls.length - a.calls.length || a.path.localeCompare(b.path))
  const changedFiles = trace.changes?.files?.map((file) => {
    const key = pathKey(file.path, directory) ?? file.path
    return { ...file, path: displayPath(key), key, calls: editGroups.get(key) ?? [] }
  }).sort((a, b) => b.additions + b.deletions - a.additions - a.deletions || a.path.localeCompare(b.path))

  return {
    counts,
    repeatReasons,
    repeats: [...repeatGroups.values()].filter((group) => group.calls.length > 1).sort((a, b) => b.calls.length - a.calls.length),
    changes: trace.changes,
    changedFiles,
    editedFiles: editList,
    chains,
    eventCount: chains.reduce((total, chain) => total + chain.attempts.filter((attempt) => attempt.kind).length, 0),
    coverage: trace.steps.filter((part) => part.type === 'tool').length,
  }
}
