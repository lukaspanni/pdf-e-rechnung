import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInvoiceDraft, sourcePdfIdentity } from '@app/invoice-core'
import {
  loadExtractionSettingsState,
  saveCoordinatedSettings,
  saveExtractionSettings,
  withSettingsLock,
} from './extraction-settings'
import {
  LOCAL_DRAFT_KEY,
  inspectLocalDraftSlot,
  saveLocalDraft,
} from './local-draft'

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
  }
}

describe('settings and draft coordination', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'locks')
  })

  it('holds the same lock as the draft slot while reading and writing consent', async () => {
    const target = storage()
    vi.stubGlobal('localStorage', target)
    const requests: Array<string> = []
    let tail: Promise<unknown> = Promise.resolve()
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (name: string, action: () => unknown) => {
          requests.push(name)
          const result = tail.then(action)
          tail = result.catch(() => {})
          return result
        },
      },
    })
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    const withdrawal = withSettingsLock((locked) => {
      const current = loadExtractionSettingsState().settings
      return saveCoordinatedSettings(
        { ...current, localDraftEnabled: false },
        locked,
        true,
      )
    })
    const staleSellerSave = withSettingsLock((locked) => {
      const current = loadExtractionSettingsState().settings
      return saveCoordinatedSettings(
        { ...current, sellerProfile: { name: 'Test' } },
        locked,
        false,
      )
    })
    expect(await withdrawal).toBeNull()
    expect(await staleSellerSave).toBeNull()
    expect(requests).toEqual([LOCAL_DRAFT_KEY, LOCAL_DRAFT_KEY])
    expect(loadExtractionSettingsState().settings).toMatchObject({
      localDraftEnabled: false,
      sellerProfile: { name: 'Test' },
    })
  })

  it('preserves ordinary settings without rewriting consent when locks are missing', async () => {
    const target = storage()
    vi.stubGlobal('localStorage', target)
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: undefined,
    })
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    const before = target.getItem('pdf-e-rechnung.settings.v3')
    const warning = await withSettingsLock((locked) =>
      saveCoordinatedSettings(
        {
          ...loadExtractionSettingsState().settings,
          invoiceNumberPatterns: ['INV'],
          localDraftEnabled: false,
        },
        locked,
        true,
      ),
    )
    expect(warning).toContain('Widerruf')
    expect(target.getItem('pdf-e-rechnung.settings.v3')).toBe(before)
    expect(
      loadExtractionSettingsState().settings.invoiceNumberPatterns,
    ).toEqual(['INV'])
  })

  it('warns that withdrawal may not persist when the unlocked fallback write fails', () => {
    const target = storage()
    saveExtractionSettings(
      { invoiceNumberPatterns: [], localDraftEnabled: true },
      target,
    )
    vi.stubGlobal('localStorage', {
      ...target,
      setItem: () => {
        throw new Error('quota')
      },
    })
    const warning = saveCoordinatedSettings(
      { ...loadExtractionSettingsState().settings, localDraftEnabled: false },
      false,
      true,
    )
    expect(warning).toContain('Widerruf')
    expect(warning).toContain('nach dem Neuladen')
    expect(loadExtractionSettingsState().settings.localDraftEnabled).toBe(true)
  })

  it('rejects a queued draft save after a withdrawal commits', async () => {
    const target = storage()
    vi.stubGlobal('localStorage', target)
    const queue: Array<() => void> = []
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, action: () => unknown) =>
          new Promise((resolve, reject) => {
            queue.push(() => {
              try {
                resolve(action())
              } catch (error) {
                reject(error)
              }
            })
          }),
      },
    })
    saveExtractionSettings({
      invoiceNumberPatterns: [],
      localDraftEnabled: true,
    })
    const pdf = new TextEncoder().encode('%PDF-test')
    const identity = await sourcePdfIdentity(pdf)
    if (!identity) throw new Error('Web Crypto unavailable')
    const draft = createInvoiceDraft()
    draft.documentIdentity = identity
    draft.sourcePdfIdentity = identity
    const slot = inspectLocalDraftSlot(target)
    if (slot.kind !== 'ok') throw new Error('slot unavailable')
    const guarded = {
      ...target,
      setItem: (key: string, value: string) => {
        if (!loadExtractionSettingsState().settings.localDraftEnabled)
          throw new Error('withdrawn')
        target.setItem(key, value)
      },
      getItem: (key: string) => {
        if (!loadExtractionSettingsState().settings.localDraftEnabled)
          throw new Error('withdrawn')
        return target.getItem(key)
      },
    }
    const withdrawal = withSettingsLock((locked) =>
      saveCoordinatedSettings(
        {
          ...loadExtractionSettingsState().settings,
          localDraftEnabled: false,
        },
        locked,
        true,
      ),
    )
    const save = saveLocalDraft({
      enabled: true,
      storage: guarded,
      pdf,
      draft,
      expectedSnapshot: slot.value,
    })
    await vi.waitFor(() => expect(queue).toHaveLength(2))
    queue.shift()?.()
    expect(await withdrawal).toBeNull()
    queue.shift()?.()
    expect((await save).kind).toBe('unavailable')
    expect(target.getItem(LOCAL_DRAFT_KEY)).toBeNull()
  })
})
