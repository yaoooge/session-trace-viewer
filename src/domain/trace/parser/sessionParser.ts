import type { SessionTrace } from '../types'
import { parseHarmonyMarkdown } from './markdownParser'
import { parseOpenCodeJson } from './jsonParser'
import { asRecord } from '../values'

const archiveFormat = 'session-trace-viewer.archive'
const archiveVersion = 1

interface SessionArchiveSource {
  fileName: string
  title: string
  content: string
  databasePath?: string
}

export function serializeSessionArchive(session: SessionArchiveSource): string {
  return JSON.stringify({
    format: archiveFormat,
    version: archiveVersion,
    fileName: session.fileName,
    title: session.title,
    content: session.content,
    databasePath: session.databasePath,
  })
}

export function parseSession(content: string, fileName: string): SessionTrace {
  return parseSessionFile(content, fileName).trace
}

export function parseSessionFile(content: string, fileName: string) {
  const json = readSessionJson(content, fileName)
  const archive = asRecord(json)
  if (archive?.format !== archiveFormat) return { content, trace: parseSource(content, fileName, json) }

  if (archive.version !== archiveVersion) throw new Error('当前 Viewer 不支持此会话导出版本。')
  const { content: original, fileName: originalName, title, databasePath } = archive
  if (typeof original !== 'string' || typeof originalName !== 'string' || !originalName.trim()
    || typeof title !== 'string' || (databasePath !== undefined && typeof databasePath !== 'string')) {
    throw new Error('会话导出文件缺少必要数据或格式无效。')
  }

  const sourceJson = readSessionJson(original, originalName)
  if (asRecord(sourceJson)?.format === archiveFormat) throw new Error('会话导出文件包含嵌套的导出文件。')
  const trace = parseSource(original, originalName, sourceJson)
  return { content: original, trace: { ...trace, title }, databasePath }
}

function readSessionJson(content: string, fileName: string): unknown {
  const jsonFile = fileName.toLowerCase().endsWith('.json')
  const trimmed = content.trim()
  if (!jsonFile && !trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined
  try {
    return JSON.parse(trimmed)
  } catch (error) {
    if (jsonFile) throw new Error(`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

function parseSource(content: string, fileName: string, json: unknown): SessionTrace {
  return json === undefined ? parseHarmonyMarkdown(content, fileName) : parseOpenCodeJson(json, fileName)
}
