import { describe, expect, it } from 'vitest'
import {
  applySellerProfile,
  confirmDraftField,
  confirmRetainedVatCopy,
  createInvoiceDraft,
  editDraftField,
  occurrenceContextKey,
  profileAssociationIsCurrent,
  retainedVatCopyConflict,
  setDuplicatePageDecision,
} from '@app/invoice-core'
import { runInvoiceExtraction } from '@app/invoice-extraction'
import {
  extractionLineKey,
  extractionLineSourceKey,
  reconcileExtraction,
} from './reconcile-extraction'

describe('reconcileExtraction', () => {
  it('retains the current copy review across an in-flight extraction only for unchanged evidence', () => {
    const extracted = createInvoiceDraft()
    extracted.documentIdentity = 'synthetic'
    extracted.duplicatePageProposals = [
      {
        originalPage: 1,
        copyPage: 2,
        fingerprint: 'synthetic',
        decision: 'pending',
      },
    ]
    const source = {
      page: 1,
      sourceText: 'synthetic VAT',
      sourceItemIds: ['1:vat'],
      fragments: [
        { page: 2, sourceText: 'synthetic VAT', sourceItemIds: ['2:vat'] },
      ],
    }
    extracted.vatBreakdown = [
      {
        rateBasisPoints: {
          value: 1900,
          extractedValue: 1900,
          source,
          status: 'extracted',
        },
        taxableAmountMinor: {
          value: 10000,
          extractedValue: 10000,
          source,
          status: 'extracted',
        },
        taxAmountMinor: {
          value: 1900,
          extractedValue: 1900,
          source,
          status: 'extracted',
        },
      },
    ]
    let current = structuredClone(extracted)
    current.vatBreakdown[0]!.taxAmountMinor = editDraftField(
      current.vatBreakdown[0]!.taxAmountMinor,
      3800,
    )
    current = setDuplicatePageDecision(current, 1, 2, 'kept')
    const unresolved = reconcileExtraction(extracted, current)
    expect(unresolved.vatBreakdown[0]!.taxAmountMinor.value).toBe(3800)
    expect(
      retainedVatCopyConflict(unresolved, unresolved.vatBreakdown[0]!),
    ).toBe(true)
    current.vatBreakdown[0] = confirmRetainedVatCopy(
      current,
      current.vatBreakdown[0]!,
    )
    const reviewed = reconcileExtraction(extracted, current)
    expect(retainedVatCopyConflict(reviewed, reviewed.vatBreakdown[0]!)).toBe(
      false,
    )
    const changed = structuredClone(extracted)
    changed.vatBreakdown[0]!.taxAmountMinor.source!.sourceItemIds = [
      '1:new-vat',
    ]
    const fresh = reconcileExtraction(changed, current)
    expect(fresh.vatBreakdown[0]!.taxAmountMinor.value).toBe(3800)
    expect(retainedVatCopyConflict(fresh, fresh.vatBreakdown[0]!)).toBe(true)
  })

  it('keeps in-flight description edits when real extraction finds an additional article code', async () => {
    const item = (
      id: string,
      text: string,
      x: number,
      y: number,
      width = 25,
    ) => ({ id, text, boundingBox: { x, y, width, height: 10 } })
    const doc = (includeCode: boolean) => ({
      sourcePdf: new Uint8Array([37, 80, 68, 70, 45, 3, 4, 5]),
      pages: [
        {
          number: 1,
          textItems: [
            item('hp', 'Pos', 20, 700),
            item('hq', 'Menge', 90, 700, 30),
            item('hd', 'Artikel', 160, 700, 35),
            item('hb', 'PE', 330, 700),
            item('hu', 'E-Preis', 390, 700, 30),
            item('ht', 'G-Preis', 470, 700, 30),
            item('p', '01', 20, 680),
            item('q', '3 Stk', 90, 680, 30),
            item('a', '000042 Synthetic part', 160, 680, 100),
            item('b', '100', 330, 680),
            item('u', '1,00', 390, 680),
            item('t', '0,03', 470, 680),
            ...(includeCode
              ? [item('code', '01234.05678-90-12345', 160, 665, 90)]
              : []),
          ],
        },
      ],
    })
    const first = await runInvoiceExtraction(doc(false))
    const profile = { name: 'Fictional Seller', iban: 'DE89370400440532013000' }
    const current = applySellerProfile(first.draft!, profile)
    current.lines[0]!.description = editDraftField(
      current.lines[0]!.description,
      'Reviewer description',
    )
    const fresh = await runInvoiceExtraction(doc(true))
    const result = applySellerProfile(
      reconcileExtraction(fresh.draft!, current),
      profile,
    )
    expect(result.lines[0]!.description).toMatchObject({
      value: 'Reviewer description',
      status: 'user-edited',
      competingEvidence: { value: 'Synthetic part 01234.05678-90-12345' },
      source: { sourceItemIds: ['a', 'code'] },
    })
    expect(profileAssociationIsCurrent(result)).toBe(true)
  })
  it('keeps edits and clears made after a run started while accepting fresh evidence elsewhere', () => {
    const current = createInvoiceDraft()
    current.seller.name = editDraftField(current.seller.name, '')
    current.payment.iban = editDraftField(
      current.payment.iban,
      'DE89370400440532013000',
    )
    const extracted = createInvoiceDraft()
    current.documentIdentity = extracted.documentIdentity = 'synthetic'
    extracted.seller.name = { value: 'Synthetic seller', status: 'extracted' }
    extracted.payment.iban = {
      value: 'DE00123456789012345678',
      status: 'uncertain',
    }
    extracted.number = { value: 'INV-42', status: 'extracted' }

    const result = reconcileExtraction(extracted, current)
    expect(result.seller.name).toMatchObject({
      ...current.seller.name,
      competingEvidence: { value: 'Synthetic seller' },
    })
    expect(result.payment.iban).toMatchObject({
      ...current.payment.iban,
      competingEvidence: { value: 'DE00123456789012345678' },
    })
    expect(result.number).toEqual(extracted.number)
  })

  it('keeps manually added lines and does not restore deleted lines', () => {
    const makeLine = (id: string) => ({
      description: {
        value: id,
        status: 'extracted' as const,
        source: { page: 1, sourceText: id, sourceItemIds: [id] },
      },
      quantity: { value: 1, status: 'extracted' as const },
      unitCode: { value: 'C62', status: 'missing' as const },
      unitPriceMinor: { value: 100, status: 'extracted' as const },
      netAmountMinor: { value: 100, status: 'extracted' as const },
      vatRateBasisPoints: { value: 1900, status: 'extracted' as const },
    })
    const current = createInvoiceDraft()
    const line = makeLine('line-a')
    line.quantity = { ...line.quantity, value: 1 }
    current.lines = [
      line,
      {
        ...makeLine('manual'),
        description: { value: 'manual', status: 'user-edited' },
      },
    ]
    current.removedLineKeys = [extractionLineKey(makeLine('deleted'))!]
    const extracted = createInvoiceDraft()
    current.documentIdentity = extracted.documentIdentity = 'synthetic'
    extracted.lines = [
      makeLine('deleted'),
      { ...makeLine('line-a'), quantity: { value: 2, status: 'extracted' } },
    ]
    const result = reconcileExtraction(extracted, current)
    expect(result.lines.map((item) => item.description.value)).toEqual([
      'line-a',
      'manual',
    ])
    expect(result.lines[0]?.quantity.value).toBe(2)
  })

  it('adds newly detected lines while preserving explicit deletions', () => {
    const extracted = createInvoiceDraft()
    const line = (value: string) => ({
      description: {
        value,
        status: 'extracted' as const,
        source: { page: 1, sourceText: value, sourceItemIds: [value] },
      },
      quantity: { value: 1, status: 'extracted' as const },
      unitCode: { status: 'missing' as const },
      unitPriceMinor: { status: 'missing' as const },
      netAmountMinor: { status: 'missing' as const },
      vatRateBasisPoints: { status: 'missing' as const },
    })
    extracted.lines = [line('removed'), line('new')]
    const current = createInvoiceDraft()
    current.documentIdentity = extracted.documentIdentity = 'synthetic'
    current.removedLineKeys = [extractionLineKey(extracted.lines[0]!)!]
    expect(
      reconcileExtraction(extracted, current).lines.map(
        (item) => item.description.value,
      ),
    ).toEqual(['new'])
  })

  it('keeps ambiguous source matches unresolved and exposes changed evidence on a unique match', () => {
    const make = (value: string) => ({
      description: {
        value,
        extractedValue: value,
        status: 'extracted' as const,
        source: { page: 1, sourceText: 'synthetic', sourceItemIds: ['shared'] },
      },
      quantity: { value: 1, status: 'extracted' as const },
      unitCode: { status: 'missing' as const },
      unitPriceMinor: { status: 'missing' as const },
      netAmountMinor: { status: 'missing' as const },
      vatRateBasisPoints: { status: 'missing' as const },
    })
    const current = createInvoiceDraft()
    current.lines = [make('First')]
    current.lines[0]!.description = editDraftField(
      current.lines[0]!.description,
      'Reviewer value',
    )
    const extracted = createInvoiceDraft()
    current.documentIdentity = extracted.documentIdentity = 'synthetic'
    extracted.lines = [make('First'), make('Second')]
    const ambiguous = reconcileExtraction(extracted, current)
    expect(ambiguous.lines.map((line) => line.description.value)).toEqual([
      'First',
      'Second',
      'Reviewer value',
    ])
    expect(ambiguous.lines[2]?.reconciliationRequired).toBe(true)
    extracted.lines = [make('Changed PDF')]
    const changed = reconcileExtraction(extracted, current)
    expect(changed.lines).toHaveLength(1)
    expect(changed.lines[0]?.description.competingEvidence?.value).toBe(
      'Changed PDF',
    )
    delete current.documentIdentity
    const unscoped = reconcileExtraction(extracted, current)
    expect(unscoped.lines).toEqual(extracted.lines)
  })

  it('retains multiple competing PDF values until the reviewer explicitly resolves them', () => {
    const current = createInvoiceDraft()
    current.payment.iban = editDraftField(
      current.payment.iban,
      'DE89370400440532013000',
    )
    const first = createInvoiceDraft()
    first.payment.iban = {
      value: 'DE00123456789012345678',
      status: 'uncertain',
    }
    const second = createInvoiceDraft()
    current.documentIdentity = first.documentIdentity = second.documentIdentity = 'synthetic'
    second.payment.iban = {
      value: 'DE99123456789012345678',
      status: 'extracted',
    }
    const withFirst = reconcileExtraction(first, current)
    const withSecond = reconcileExtraction(second, withFirst)
    expect(withSecond.payment.iban.competingEvidence?.value).toBe(
      'DE99123456789012345678',
    )
    expect(
      withSecond.payment.iban.competingEvidenceHistory?.map(
        (evidence) => evidence.value,
      ),
    ).toEqual(['DE00123456789012345678'])
    withSecond.payment.iban = confirmDraftField(withSecond.payment.iban)
    const retried = reconcileExtraction(second, withSecond)
    expect(retried.payment.iban.competingEvidence).toBeUndefined()
    expect(retried.payment.iban.competingEvidenceHistory).toBeUndefined()
  })

  it('keeps deletion tombstones when continuation anchors change and blocks ambiguous matches', () => {
    const make = (ids: Array<string>) => ({
      occurrence: { page: 1, sourceItemIds: ids },
      description: { value: 'Synthetic', status: 'extracted' as const },
      quantity: { status: 'missing' as const },
      unitCode: { status: 'missing' as const },
      unitPriceMinor: { status: 'missing' as const },
      netAmountMinor: { status: 'missing' as const },
      vatRateBasisPoints: { status: 'missing' as const },
    })
    const current = createInvoiceDraft()
    current.removedLineSources = [
      extractionLineSourceKey(make(['anchor', 'old']))!,
    ]
    const extracted = createInvoiceDraft()
    current.documentIdentity = extracted.documentIdentity = 'synthetic'
    extracted.lines = [make(['anchor', 'new'])]
    expect(reconcileExtraction(extracted, current).lines).toHaveLength(0)
    extracted.lines = [make(['anchor', 'new']), make(['anchor', 'other'])]
    const ambiguous = reconcileExtraction(extracted, current)
    expect(ambiguous.lines).toHaveLength(2)
    expect(ambiguous.lines.every((line) => line.reconciliationRequired)).toBe(
      true,
    )
  })

  it('reconciles by unambiguous table context while preserving seller/account profile decisions', () => {
    const make = (position: string, id: string) => ({
      occurrence: {
        page: 1,
        position,
        tableContext: 'table-a',
        sourceItemIds: [id],
      },
      description: {
        value: 'Same description',
        extractedValue: 'Same description',
        status: 'extracted' as const,
        source: {
          page: 1,
          sourceText: 'Same description',
          sourceItemIds: [id],
        },
      },
      quantity: { value: 1, status: 'extracted' as const },
      unitCode: { status: 'missing' as const },
      unitPriceMinor: { status: 'missing' as const },
      netAmountMinor: { status: 'missing' as const },
      vatRateBasisPoints: { status: 'missing' as const },
    })
    const profile = { name: 'Fictional Seller', iban: 'DE89370400440532013000' }
    const initial = createInvoiceDraft()
    initial.documentIdentity = 'document'
    initial.lines = [make('01', 'old-a'), make('02', 'old-b')]
    const current = applySellerProfile(initial, profile)
    current.lines[0]!.description = editDraftField(
      current.lines[0]!.description,
      'Reviewed first',
    )
    const extracted = createInvoiceDraft()
    extracted.documentIdentity = 'document'
    extracted.lines = [make('02', 'new-b'), make('01', 'new-a')]
    const result = applySellerProfile(
      reconcileExtraction(extracted, current),
      profile,
    )
    expect(result.lines.map((line) => line.description.value)).toEqual([
      'Same description',
      'Reviewed first',
    ])
    expect(result.lines[1]!.description.source?.sourceItemIds).toEqual([
      'new-a',
    ])
    expect(result.seller.name).toMatchObject({
      value: profile.name,
      status: 'profile-suggested',
    })
    expect(result.payment.iban).toMatchObject({
      value: profile.iban,
      status: 'profile-suggested',
    })
    expect(profileAssociationIsCurrent(result)).toBe(true)
    const ambiguous = createInvoiceDraft()
    ambiguous.documentIdentity = 'document'
    ambiguous.lines = [make('01', 'new-1'), make('01', 'new-2')]
    const unresolved = reconcileExtraction(ambiguous, current)
    expect(
      unresolved.lines.find(
        (line) => line.description.value === 'Reviewed first',
      )?.reconciliationRequired,
    ).toBe(true)
  })

  it('keeps an unambiguous context tombstone and flags ambiguous replacements', () => {
    const make = (id: string) => ({
      occurrence: {
        page: 1,
        position: '01',
        tableContext: 'table-a',
        sourceItemIds: [id],
      },
      description: { value: 'Synthetic', status: 'extracted' as const },
      quantity: { status: 'missing' as const },
      unitCode: { status: 'missing' as const },
      unitPriceMinor: { status: 'missing' as const },
      netAmountMinor: { status: 'missing' as const },
      vatRateBasisPoints: { status: 'missing' as const },
    })
    const removed = make('old')
    const current = createInvoiceDraft()
    current.documentIdentity = 'document'
    current.removedLineSources = [extractionLineSourceKey(removed)!]
    current.removedLineContexts = [
      {
        sourceKey: extractionLineSourceKey(removed)!,
        contextKey: occurrenceContextKey(removed)!,
      },
    ]
    const extracted = createInvoiceDraft()
    extracted.documentIdentity = 'document'
    extracted.lines = [make('new')]
    expect(reconcileExtraction(extracted, current).lines).toEqual([])
    extracted.lines = [make('new-a'), make('new-b')]
    expect(
      reconcileExtraction(extracted, current).lines.every(
        (line) => line.reconciliationRequired,
      ),
    ).toBe(true)
    extracted.lines = [
      make('new'),
      {
        ...make('old'),
        occurrence: { ...make('old').occurrence, position: '02' },
      },
    ]
    const anchored = reconcileExtraction(extracted, current)
    expect(anchored.lines).toHaveLength(1)
    expect(anchored.lines[0]!.occurrence?.sourceItemIds).toEqual(['new'])
  })
})
