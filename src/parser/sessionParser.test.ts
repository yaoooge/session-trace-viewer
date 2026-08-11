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
