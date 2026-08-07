import { describe, expect, it } from 'vitest'
import { parseSession } from './sessionParser'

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
      info: { title: 'Demo session' },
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
  })
})
