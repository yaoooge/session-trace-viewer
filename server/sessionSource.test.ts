import { describe, expect, it } from 'vitest'
import { isSessionId } from './sessionSource.js'

describe('session source', () => {
  it('accepts OpenCode session IDs', () => {
    expect(isSessionId('ses_029f1cd35ffeEbvxfD0dCmLeOQ')).toBe(true)
  })

  it('rejects values that could alter a database query', () => {
    expect(isSessionId("ses_x' OR 1=1 --")).toBe(false)
    expect(isSessionId('../opencode.db')).toBe(false)
  })
})
