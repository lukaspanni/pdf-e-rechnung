import { createInvoiceDraft, sourcePdfIdentity } from '@app/invoice-core'
import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  LOCAL_DRAFT_KEY,
  LOCAL_DRAFT_RETENTION_MS,
  discardLocalDraft,
  inspectLocalDraftSlot,
  readLocalDraft,
  saveLocalDraft,
} from './local-draft'
import type { InvoiceDraft, localInvoiceDraftV2Schema } from '@app/invoice-core'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  }
}

function snapshot(storage: ReturnType<typeof memoryStorage>) {
  const result = inspectLocalDraftSlot(storage)
  if (result.kind !== 'ok') throw new Error('Storage unavailable')
  return result.value
}

const pdf = new TextEncoder().encode('%PDF-one')
const otherPdf = new TextEncoder().encode('%PDF-two')

async function setup() {
  const storage = memoryStorage()
  const identity = await sourcePdfIdentity(pdf)
  if (!identity) throw new Error('Web Crypto unavailable')
  const draft = createInvoiceDraft()
  draft.documentIdentity = identity
  draft.sourcePdfIdentity = identity
  const source = {
    page: 1,
    sourceText: 'invoice evidence',
    sourceItemIds: ['item'],
    fragments: [{ page: 1, sourceText: 'fragment', sourceItemIds: ['item'] }],
    textSegments: [{ start: 0, end: 3, itemId: 'item' }],
  }
  draft.number = {
    value: 'INV-1',
    status: 'user-confirmed',
    source,
    pdfEvidence: { value: 'INV-0', source },
    competingEvidence: { value: 'INV-2', source },
    competingEvidenceHistory: [{ value: 'INV-3', source }],
    alternatives: [{ value: 'INV-4', source, label: 'alternative' }],
    latestEvidenceMissing: true,
  }
  draft.lines = [
    {
      description: { status: 'uncertain', value: 'line', source },
      quantity: { status: 'extracted', value: 1 },
      unitCode: { status: 'missing' },
      unitPriceMinor: { status: 'missing' },
      netAmountMinor: { status: 'missing' },
      vatRateBasisPoints: { status: 'missing' },
      occurrence: { page: 1, sourceItemIds: ['item'], articleIdSource: source },
      reconciliationRequired: true,
    },
  ]
  draft.vatBreakdown = [
    {
      rateBasisPoints: { status: 'missing' },
      taxableAmountMinor: { status: 'missing' },
      taxAmountMinor: { status: 'missing' },
      retainedCopyReview: 'vat-copy',
      reconciliationRequired: true,
    },
  ]
  draft.removedLineKeys = ['removed']
  draft.removedLineSources = ['source']
  draft.removedLineContexts = [{ sourceKey: 's', contextKey: 'c' }]
  draft.removedVatRates = [1900]
  draft.duplicatePageProposals = [
    { originalPage: 1, copyPage: 2, fingerprint: 'fp', decision: 'kept' },
  ]
  draft.payment.payableObservations = [
    {
      amountMinor: 100,
      source: {
        page: 1,
        sourceText: 'invoice evidence',
        sourceItemIds: ['item'],
      },
    },
  ]
  draft.payment.conditions = {
    net: {
      status: 'uncertain',
      value: { kind: 'relative', days: 30, anchor: { kind: 'invoice-date' } },
    },
  }
  draft.payment.reviewBinding = 'payment-review'
  draft.zeroVatReviewBinding = 'zero-review'
  return {
    storage,
    draft,
    options: {
      enabled: true,
      storage,
      pdf,
      expectedSnapshot: snapshot(storage),
    },
  }
}

describe('local draft storage', () => {
  beforeEach(() => {
    let tail: Promise<unknown> = Promise.resolve()
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_name: string, callback: () => unknown) => {
          const result = tail.then(callback)
          tail = result.catch(() => {})
          return result
        },
      },
    })
  })
  it('keeps persisted object keys aligned with the draft model', () => {
    type Stored = ReturnType<typeof localInvoiceDraftV2Schema.parse>
    expectTypeOf<keyof Stored>().toEqualTypeOf<keyof InvoiceDraft>()
    expectTypeOf<keyof Stored['number']>().toEqualTypeOf<
      keyof InvoiceDraft['number']
    >()
    expectTypeOf<keyof Stored['payment']>().toEqualTypeOf<
      keyof InvoiceDraft['payment']
    >()
    expectTypeOf<keyof Stored['lines'][number]>().toEqualTypeOf<
      keyof InvoiceDraft['lines'][number]
    >()
    expectTypeOf<keyof Stored['vatBreakdown'][number]>().toEqualTypeOf<
      keyof InvoiceDraft['vatBreakdown'][number]
    >()
  })

  it('round-trips safety state but clears export reviews, without storing PDF bytes', async () => {
    const { storage, draft, options } = await setup()
    draft.buyer.name = {
      status: 'user-edited',
      value: 'Buyer',
      reviewRequired: true,
    }
    const line = draft.lines[0]
    if (!line) throw new Error('Missing fixture line')
    line.description.reviewRequired = true
    expect(await saveLocalDraft({ ...options, draft })).toMatchObject({
      kind: 'ok',
    })
    const raw = storage.getItem(LOCAL_DRAFT_KEY)!
    expect(JSON.parse(raw).version).toBe(2)
    expect(raw).not.toContain('%PDF-one')
    expect(raw).not.toContain('payment-review')
    expect(raw).not.toContain('zero-review')
    const result = await readLocalDraft(options)
    const expected = structuredClone(draft)
    delete expected.payment.reviewBinding
    delete expected.zeroVatReviewBinding
    expect(result).toEqual({
      kind: 'ok',
      value: { draft: expected, snapshot: snapshot(storage) },
    })
    expect(await discardLocalDraft(storage, snapshot(storage))).toEqual({
      kind: 'ok',
      value: null,
    })
    expect(await readLocalDraft(options)).toEqual({ kind: 'not-found' })
  })

  it.each([false, true])(
    'reads v1 in memory without rewriting and requires buyer review (writeId: %s)',
    async (writeId) => {
      const { storage, draft, options } = await setup()
      draft.buyer.name = { status: 'user-confirmed', value: 'Buyer' }
      draft.buyer.vatId = { status: 'user-edited', value: 'DE123' }
      const legacy = JSON.stringify({
        version: 1,
        identity: draft.documentIdentity,
        savedAt: Date.now(),
        ...(writeId ? { writeId: crypto.randomUUID() } : {}),
        draft,
      })
      storage.setItem(LOCAL_DRAFT_KEY, legacy)
      expect(await readLocalDraft({ ...options, enabled: false })).toEqual({
        kind: 'disabled',
      })
      expect(await readLocalDraft({ ...options, pdf: otherPdf })).toEqual({
        kind: 'different-pdf',
      })
      const result = await readLocalDraft(options)
      expect(result.kind).toBe('ok')
      if (result.kind !== 'ok') throw new Error('Legacy record was not read')
      expect(result.value.draft.buyer.name).toMatchObject({
        value: 'Buyer',
        reviewRequired: true,
      })
      expect(result.value.draft.buyer.vatId).toMatchObject({
        value: 'DE123',
        reviewRequired: true,
      })
      expect(result.value.draft.number).toEqual(draft.number)
      expect(result.value.draft.payment.reviewBinding).toBeUndefined()
      expect(storage.getItem(LOCAL_DRAFT_KEY)).toBe(legacy)
      expect(
        await saveLocalDraft({
          ...options,
          draft: result.value.draft,
          expectedSnapshot: result.value.snapshot,
        }),
      ).toMatchObject({ kind: 'ok' })
      expect(JSON.parse(storage.getItem(LOCAL_DRAFT_KEY)!).version).toBe(2)
      expect(await readLocalDraft(options)).toMatchObject({
        kind: 'ok',
        value: { draft: { buyer: { name: { reviewRequired: true } } } },
      })
    },
  )

  it('requires consent and exact matching source PDF identity', async () => {
    const { storage, draft, options } = await setup()
    expect(await saveLocalDraft({ ...options, enabled: false, draft })).toEqual(
      { kind: 'disabled' },
    )
    expect(storage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
    expect(await saveLocalDraft({ ...options, pdf: otherPdf, draft })).toEqual({
      kind: 'invalid',
    })
    expect(await saveLocalDraft({ ...options, draft })).toMatchObject({
      kind: 'ok',
    })
    expect(await readLocalDraft({ ...options, pdf: otherPdf })).toEqual({
      kind: 'different-pdf',
    })
    expect(await readLocalDraft({ ...options, enabled: false })).toEqual({
      kind: 'disabled',
    })
    expect(await readLocalDraft({ ...options, pdf: new Uint8Array() })).toEqual(
      { kind: 'invalid' },
    )
    draft.sourcePdfIdentity = 'text-sha256:fake'
    expect(await saveLocalDraft({ ...options, draft })).toEqual({
      kind: 'invalid',
    })
  })

  it('does not resurrect a discarded draft or let an older save win', async () => {
    const { storage, draft, options } = await setup()
    const pending = saveLocalDraft({ ...options, draft })
    expect(await discardLocalDraft(storage, snapshot(storage))).toEqual({
      kind: 'ok',
      value: null,
    })
    expect(await pending).toEqual({ kind: 'superseded' })
    expect(storage.getItem(LOCAL_DRAFT_KEY)).toBeNull()

    const newOptions = { ...options, expectedSnapshot: snapshot(storage) }
    const older = saveLocalDraft({ ...newOptions, draft })
    const newerDraft = structuredClone(draft)
    newerDraft.number.value = 'INV-new'
    const newer = saveLocalDraft({ ...newOptions, draft: newerDraft })
    expect(await older).toEqual({ kind: 'superseded' })
    expect(await newer).toMatchObject({ kind: 'ok' })
    const result = await readLocalDraft(options)
    expect(result.kind).toBe('ok')
    if (result.kind === 'ok')
      expect(result.value.draft.number.value).toBe('INV-new')
  })

  it('rejects unknown in-memory fields before JSON can silently drop them', async () => {
    const { draft, options } = await setup()
    const unsafeDraft = { ...draft, futureSafetyFlag: undefined }
    expect(await saveLocalDraft({ ...options, draft: unsafeDraft })).toEqual({
      kind: 'invalid',
    })
  })

  it('prevents stale tabs and refuses to replace other or unrecognized drafts', async () => {
    const { storage, draft, options } = await setup()
    // Distinct wrappers simulate tabs sharing one origin's storage.
    const otherStorage = { ...storage }
    const [first, second] = await Promise.all([
      saveLocalDraft({ ...options, draft }),
      saveLocalDraft({ ...options, storage: otherStorage, draft }),
    ])
    expect([first.kind, second.kind].sort()).toEqual(['ok', 'superseded'])
    const previous = snapshot(storage)
    expect(previous.data).not.toBeNull()
    const changed = { ...draft, number: { ...draft.number, value: 'changed' } }
    expect(
      await saveLocalDraft({
        ...options,
        expectedSnapshot: previous,
        draft: changed,
      }),
    ).toMatchObject({ kind: 'ok' })
    expect(
      await saveLocalDraft({ ...options, expectedSnapshot: previous, draft }),
    ).toEqual({ kind: 'superseded' })
    expect(await discardLocalDraft(otherStorage, previous)).toEqual({
      kind: 'superseded',
    })

    const newer = snapshot(storage)
    const otherIdentity = await sourcePdfIdentity(otherPdf)
    if (!otherIdentity) throw new Error('Web Crypto unavailable')
    const otherDraft = {
      ...draft,
      documentIdentity: otherIdentity,
      sourcePdfIdentity: otherIdentity,
    }
    expect(
      await saveLocalDraft({
        ...options,
        pdf: otherPdf,
        expectedSnapshot: newer,
        draft: otherDraft,
      }),
    ).toEqual({ kind: 'different-pdf' })
    storage.setItem(LOCAL_DRAFT_KEY, '{"version":2}')
    expect(
      await saveLocalDraft({
        ...options,
        expectedSnapshot: snapshot(storage),
        draft,
      }),
    ).toEqual({ kind: 'invalid' })
    expect(storage.getItem(LOCAL_DRAFT_KEY)).toBe('{"version":2}')
    expect(await discardLocalDraft(storage, snapshot(storage))).toEqual({
      kind: 'ok',
      value: null,
    })
  })

  it('fails closed without Web Locks', async () => {
    const { storage, draft, options } = await setup()
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: undefined,
    })
    expect(await saveLocalDraft({ ...options, draft })).toEqual({
      kind: 'unavailable',
    })
    expect(await readLocalDraft(options)).toEqual({ kind: 'unavailable' })
    expect(await discardLocalDraft(storage, snapshot(storage))).toEqual({
      kind: 'unavailable',
    })
  })

  it('invalidates an in-flight write in another tab even when the slot was empty', async () => {
    const { storage, draft, options } = await setup()
    const pending = saveLocalDraft({
      ...options,
      storage: { ...storage },
      draft,
    })
    expect(await discardLocalDraft(storage, options.expectedSnapshot)).toEqual({
      kind: 'ok',
      value: null,
    })
    expect(await pending).toEqual({ kind: 'superseded' })
    expect(storage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
  })

  it('rejects malformed, unsupported and unsafe records rather than dropping fields', async () => {
    const { storage, draft, options } = await setup()
    await saveLocalDraft({ ...options, draft })
    const original = JSON.parse(storage.getItem(LOCAL_DRAFT_KEY)!)
    const cases = [
      '{',
      JSON.stringify({ ...original, version: 3 }),
      JSON.stringify({
        ...original,
        draft: {
          ...original.draft,
          number: { ...original.draft.number, reviewRequired: false },
        },
      }),
      JSON.stringify({
        ...original,
        version: 1,
        draft: {
          ...original.draft,
          number: { ...original.draft.number, reviewRequired: true },
        },
      }),
      JSON.stringify({ ...original, extra: true }),
      JSON.stringify({ ...original, savedAt: Date.now() + 60_000 }),
      JSON.stringify({
        ...original,
        draft: { ...original.draft, unknownSafetyFlag: true },
      }),
      JSON.stringify({
        ...original,
        draft: {
          ...original.draft,
          number: {
            ...original.draft.number,
            source: { ...original.draft.number.source, unknown: true },
          },
        },
      }),
      JSON.stringify({
        ...original,
        draft: { ...original.draft, lines: null },
      }),
      JSON.stringify({
        ...original,
        draft: {
          ...original.draft,
          sourcePdfIdentity: 'sha256:' + '0'.repeat(64),
        },
      }),
      'x'.repeat(5_000_001),
    ]
    for (const data of cases) {
      storage.setItem(LOCAL_DRAFT_KEY, data)
      expect(await readLocalDraft(options)).toEqual({ kind: 'invalid' })
    }
  })

  it('expires the single slot on access and handles storage errors', async () => {
    const { storage, draft, options } = await setup()
    await saveLocalDraft({ ...options, draft })
    const original = JSON.parse(storage.getItem(LOCAL_DRAFT_KEY)!)
    storage.setItem(
      LOCAL_DRAFT_KEY,
      JSON.stringify({
        ...original,
        savedAt: Date.now() - LOCAL_DRAFT_RETENTION_MS - 1,
      }),
    )
    expect(await readLocalDraft(options)).toEqual({ kind: 'not-found' })
    expect(storage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
    const broken = {
      getItem: vi.fn(() => {
        throw new Error('denied')
      }),
      setItem: vi.fn(() => {
        throw new Error('quota')
      }),
      removeItem: vi.fn(() => {
        throw new Error('denied')
      }),
    }
    expect(
      await saveLocalDraft({ ...options, storage: broken, draft }),
    ).toEqual({ kind: 'unavailable' })
    expect(await readLocalDraft({ ...options, storage: broken })).toEqual({
      kind: 'unavailable',
    })
    expect(await discardLocalDraft(broken, options.expectedSnapshot)).toEqual({
      kind: 'unavailable',
    })
  })
})
