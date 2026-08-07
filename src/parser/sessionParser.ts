import type { SessionTrace } from '@/types'
import { parseHarmonyMarkdown } from './markdownParser'
import { parseOpenCodeJson } from './jsonParser'

export function parseSession(content: string, fileName: string): SessionTrace {
  const normalizedName = fileName.toLowerCase()
  const trimmed = content.trim()
  if (normalizedName.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return parseOpenCodeJson(JSON.parse(trimmed), fileName)
    } catch (error) {
      if (normalizedName.endsWith('.json')) {
        throw new Error(`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  return parseHarmonyMarkdown(content, fileName)
}
