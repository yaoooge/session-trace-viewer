import type { SessionTrace, TraceStep } from '../types'
import { safeJsonParse } from '../values'
import { buildSearchText, normalizeStepType } from './utils'

interface HeadingMatch {
  start: number
  end: number
  number: number
  rawType: string
}

function extractFence(section: string, label: string): unknown {
  const marker = `${label}:`
  const markerIndex = section.indexOf(marker)
  if (markerIndex < 0) return undefined
  const fenceStart = section.indexOf('```', markerIndex + marker.length)
  if (fenceStart < 0) return undefined
  const contentStart = section.indexOf('\n', fenceStart)
  const fenceEnd = section.indexOf('```', contentStart + 1)
  if (contentStart < 0 || fenceEnd < 0) return undefined
  return safeJsonParse(section.slice(contentStart + 1, fenceEnd).trim())
}

function firstMatch(section: string, pattern: RegExp): string | undefined {
  return section.match(pattern)?.[1]?.trim()
}

function cleanSection(section: string): string {
  return section
    .replace(/^\s*rawInput:\s*```[\s\S]*?```/m, '')
    .replace(/^\s*rawOutput:\s*```[\s\S]*?```/m, '')
    .trim()
}

function parseHeadings(markdown: string): HeadingMatch[] {
  const headings: HeadingMatch[] = []
  const pattern = /^####\s+(\d+)\.\s+([^\n]+)$/gm
  for (const match of markdown.matchAll(pattern)) {
    headings.push({
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      number: Number(match[1]),
      rawType: match[2].trim(),
    })
  }
  return headings
}

export function parseHarmonyMarkdown(markdown: string, fileName: string): SessionTrace {
  const headings = parseHeadings(markdown)
  const steps: TraceStep[] = headings.map((heading, index) => {
    const nextStart = headings[index + 1]?.start ?? markdown.length
    const section = markdown.slice(heading.end, nextStart).trim()
    const type = normalizeStepType(heading.rawType)
    const title = firstMatch(section, /^- title:\s*(.+)$/m)
    const status = firstMatch(section, /^- status:\s*(.+)$/m)
    const kind = firstMatch(section, /^- kind:\s*(.+)$/m)
    const rawInput = extractFence(section, 'rawInput')
    const rawOutput = extractFence(section, 'rawOutput')
    const content = cleanSection(section)
    const toolName = type === 'tool'
      ? (kind ?? (typeof rawInput === 'object' && rawInput && 'command' in rawInput ? 'execute' : undefined))
      : undefined

    return {
      id: `md-${index + 1}`,
      index: index + 1,
      type,
      label: heading.rawType,
      title,
      status,
      kind,
      toolName,
      content,
      rawInput,
      rawOutput,
      tokens: { source: 'missing' },
      searchText: buildSearchText([heading.rawType, title, status, kind, content, rawInput, rawOutput]),
    }
  })

  const durationValues = [...markdown.matchAll(/^> duration:\s*(\d+)ms$/gm)].map((match) => Number(match[1]))
  const completedAt = [...markdown.matchAll(/^> completedAt:\s*(.+)$/gm)].at(-1)?.[1]?.trim()
  const firstHeading = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim()
  const title = firstHeading?.replace(/^#\s*/, '') || fileName
  const reportedAssistantDurationMs = durationValues.length
    ? durationValues.reduce((total, duration) => total + duration, 0)
    : undefined
  const warnings: string[] = []
  if (!steps.length) warnings.push('未识别到 “#### 序号. 类型” 形式的详细步骤。')
  warnings.push('Markdown 导出不包含逐次模型 token；token 面板将显示为未提供。')
  if (reportedAssistantDurationMs !== undefined) {
    warnings.push(`检测到 ${durationValues.length} 段 assistant duration；它们只代表响应耗时，不能作为完整 session 总历时。`)
  }
  if (!steps.some((step) => step.durationMs !== undefined)) {
    warnings.push('文件只提供回合级耗时，无法还原每个工具调用的真实耗时。')
  }

  return {
    fileName,
    title,
    format: 'harmonybot-markdown',
    metadata: {
      completedAt,
      durationSource: 'missing',
      reportedAssistantDurationMs,
      reportedAssistantTurnCount: durationValues.length || undefined,
    },
    steps,
    tokens: { source: 'missing' },
    warnings,
  }
}
