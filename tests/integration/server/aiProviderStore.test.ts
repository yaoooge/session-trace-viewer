import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ModelConfig } from '../../../server/ai/model'
import { createProviderStore } from '../../../server/ai/providerStore'

const fixture: ModelConfig = { kind: 'custom', url: 'http://127.0.0.1:4182/v1/chat/completions', model: 'fixture-a', contextTokens: 8192 }

describe('model history', () => {
  it('persists multiple configurations and exposes only their metadata by default', () => {
    const directory = mkdtempSync(join(tmpdir(), 'viewer-model-history-'))
    let store = createProviderStore(directory)
    try {
      const first = store.save({ ...fixture, apiKey: 'fixture-private-key' })
      const second = store.save({ ...fixture, model: 'fixture-b' })
      expect(first).not.toHaveProperty('apiKey')
      store.close()
      store = createProviderStore(directory)

      expect(store.list()).toEqual(expect.arrayContaining([first, second]))
      expect(store.get(first.id)).toEqual(first)
      expect(store.get(first.id, true)).toEqual({ ...first, apiKey: 'fixture-private-key' })
      expect(readFileSync(join(directory, 'models.sqlite')).includes(Buffer.from('fixture-private-key'))).toBe(false)
    } finally {
      store.close()
      rmSync(directory, { recursive: true })
    }
  })

  it('replaces a configuration only at the revision that was edited', () => {
    const directory = mkdtempSync(join(tmpdir(), 'viewer-model-history-'))
    const firstStore = createProviderStore(directory)
    const secondStore = createProviderStore(directory)
    try {
      const original = firstStore.save(fixture)
      const edited = secondStore.save({ ...fixture, model: 'edited' }, original)
      expect(edited.id).toBe(original.id)
      expect(edited.revision).not.toBe(original.revision)
      expect(() => firstStore.save({ ...fixture, model: 'stale' }, original)).toThrow('模型配置已更新')
      expect(firstStore.list()).toEqual([edited])
    } finally {
      firstStore.close()
      secondStore.close()
      rmSync(directory, { recursive: true })
    }
  })
})
