import { describe, expect, it } from 'vitest'
import { parseSession, parseSessionFile, serializeSessionArchive } from '@/domain/trace/parser/sessionParser'

describe('parseSession', () => {
  it('parses HarmonyBot markdown steps and tool payloads', () => {
    const trace = parseSession(`# demo

> duration: 1200ms
> completedAt: 08-06 16:12

### Steps

#### 1. thought

Plan the work.

#### 2. tool_call

- title: Build project
- status: completed
- kind: execute

rawInput:
\`\`\`json
{"command":"npm run build"}
\`\`\`

rawOutput:
\`\`\`json
{"output":"ok"}
\`\`\`
`, 'demo.md')

    expect(trace.steps).toHaveLength(2)
    expect(trace.steps[1].type).toBe('tool')
    expect(trace.steps[1].title).toBe('Build project')
    expect(trace.steps[1].rawInput).toEqual({ command: 'npm run build' })
    expect(trace.metadata.durationMs).toBeUndefined()
    expect(trace.metadata.durationSource).toBe('missing')
    expect(trace.metadata.reportedAssistantDurationMs).toBe(1200)
    expect(trace.warnings.some((warning) => warning.includes('不能作为完整 session 总历时'))).toBe(true)
  })

  it('parses OpenCode message tokens and parts', () => {
    const trace = parseSession(JSON.stringify({
      info: { title: 'Demo session', time: { created: 1_723_456_789_000 } },
      messages: [{
        info: {
          role: 'assistant',
          tokens: { total: 30, input: 10, output: 5, reasoning: 3, cache: { read: 12, write: 0 } },
        },
        parts: [{ type: 'reasoning', text: 'Think', time: { start: 100, end: 180 } }],
      }],
    }), 'demo.json')

    expect(trace.format).toBe('opencode-json')
    expect(trace.tokens.total).toBe(30)
    expect(trace.steps[0].durationMs).toBe(80)
    expect(trace.metadata.startedAtMs).toBe(1_723_456_789_000)
    expect(trace.metadata.durationMs).toBe(80)
    expect(trace.metadata.durationSource).toBe('step-sum')
  })

  it('calculates total duration by summing steps instead of including gaps between them', () => {
    const trace = parseSession(JSON.stringify({
      info: { title: 'Session with a long idle gap' },
      messages: [{
        info: { role: 'assistant' },
        parts: [
          { type: 'reasoning', text: 'First', time: { start: 100, end: 180 } },
          { type: 'tool', tool: 'build', state: { time: { start: 1_000_000, end: 1_000_050 } } },
        ],
      }],
    }), 'gap.json')

    expect(trace.steps.map((step) => step.durationMs)).toEqual([80, 50])
    expect(trace.metadata.durationMs).toBe(130)
    expect(trace.metadata.durationSource).toBe('step-sum')
  })

  it('calculates wall-clock duration from the first user prompt to final assistant completion', () => {
    const trace = parseSession(JSON.stringify({
      info: { title: 'Confirmed session' },
      messages: [
        { info: { role: 'user', time: { created: 100 } } },
        { info: { role: 'assistant', time: { created: 110, completed: 500 } }, parts: [{ type: 'text', text: 'Proposal', time: { start: 110, end: 200 } }] },
        { info: { role: 'user', time: { created: 1_000 } } },
        { info: { role: 'assistant', time: { created: 1_010, completed: 2_200 } }, parts: [{ type: 'tool', tool: 'build', state: { time: { start: 1_100, end: 1_300 } } }] },
      ],
    }), 'confirmed.json')

    expect(trace.metadata.durationMs).toBe(2_100)
    expect(trace.metadata.durationSource).toBe('wall-clock')
    expect(trace.metadata.startedAtMs).toBe(100)
    expect(trace.metadata.durationStartMs).toBe(100)
    expect(trace.metadata.durationEndMs).toBe(2_200)
  })
})

describe('session archive round trip', () => {
  it('restores the original OpenCode source, metadata, timings, tokens and tool data', () => {
    const tokens = { total: 31, input: 10, output: 5, reasoning: 2, cache: { read: 12, write: 2 } }
    const content = JSON.stringify({
      info: { title: 'Original', directory: '/workspaces/Viewer project', time: { created: 100 } },
      messages: [
        { info: { role: 'user', time: { created: 100 } }, parts: [{ type: 'text', text: '运行检查' }] },
        {
          info: { role: 'assistant', time: { created: 110, completed: 520 }, tokens },
          parts: [
            { type: 'step-start', time: { start: 110 } },
            { type: 'tool', tool: 'read', state: { status: 'completed', input: { path: 'demo.txt' }, output: 'ok', time: { start: 180, end: 300 } } },
            { type: 'step-finish', time: { end: 520 }, tokens },
          ],
        },
      ],
      additionalData: { opaque: ['完整', 0, false] },
    }, null, 2) + '\n'
    const fileName = 'original.json'
    const title = 'Renamed session'
    const databasePath = '/tmp/opencode.db'
    const archive = serializeSessionArchive({ fileName, content, title, databasePath })
    const imported = parseSessionFile(archive, 'renamed-export.session.json')

    expect(imported).toEqual({ content, databasePath, trace: { ...parseSession(content, fileName), title } })
    expect(imported.trace.metadata).toMatchObject({ directory: '/workspaces/Viewer project', durationMs: 420, durationSource: 'wall-clock' })
    expect(imported.trace.tokens).toMatchObject({ total: 31, reasoning: 2, cacheRead: 12, cacheWrite: 2 })
    expect(imported.trace.steps.map(({ type }) => type)).toEqual(['text', 'step-start', 'tool', 'step-finish'])
    expect(imported.trace.steps[2]).toMatchObject({ durationMs: 120, rawInput: { path: 'demo.txt' }, rawOutput: 'ok' })
    expect(imported.trace.steps[3].tokens).toMatchObject({ total: 31, cacheRead: 12 })
    expect(serializeSessionArchive({ ...imported.trace, content: imported.content, databasePath: imported.databasePath })).toBe(archive)
  })

  it('keeps HarmonyBot Markdown verbatim and parses it with its original filename', () => {
    const content = ['# 会话', '', '> duration: 1200ms', '', '### Steps', '', '#### 1. thought', '', '检查文件', ''].join('\r\n')
    const fileName = 'harmony.markdown'
    const trace = parseSession(content, fileName)
    const archive = serializeSessionArchive({ fileName, content, title: trace.title })
    const imported = parseSessionFile(archive, 'harmony.session.json')

    expect(imported.content).toBe(content)
    expect(imported.trace).toEqual(trace)
    expect(imported.trace.format).toBe('harmonybot-markdown')
    expect(imported.trace.metadata.reportedAssistantDurationMs).toBe(1200)
    expect(imported.trace.tokens.source).toBe('missing')
  })

  it('rejects unsupported versions and missing data in recognized archives', () => {
    const archive = JSON.parse(serializeSessionArchive({ fileName: 'original.json', content: '{}', title: 'Original' }))

    expect(() => parseSessionFile(JSON.stringify({ ...archive, version: 2 }), 'export.json')).toThrow('不支持此会话导出版本')
    expect(() => parseSessionFile(JSON.stringify({ ...archive, content: null }), 'export.json')).toThrow('缺少必要数据')
  })
})
