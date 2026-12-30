import { describe, expect, it, vi } from 'vitest'
import {
  confirmRetainedVatCopy,
  retainedVatCopyConflict,
  setDuplicatePageDecision,
  validateInvoiceDraft,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import {
  createSemanticDocument,
  mapExtractionResultToDraft,
  runInvoiceExtraction,
} from '../src'
import * as semantic from '../src/semantic'
import { reconcileSummary } from '../src/summary-reconciliation'
import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'
import type { ExtractionPluginContext } from '../src/contracts'

const cell = (
  id: string,
  text: string,
  x: number,
  y: number,
): DocumentTextItem => ({
  id,
  text,
  boundingBox: { x, y, width: Math.max(5, text.length * 5), height: 10 },
})

/** Invented page with a tax label offset from, but geometrically near, totals. */
function page(
  number: number,
  title = 'Synthetic invoice',
): DocumentModel['pages'][number] {
  const c = (id: string, text: string, x: number, y: number) =>
    cell(`${number}:${id}`, text, x, y)
  return {
    number,
    pageSize: { width: 800, height: 900 },
    textItems: [
      c('title', title, 30, 850),
      c('header-description', 'Description', 30, 810),
      c('header-quantity', 'Quantity', 140, 810),
      c('header-price', 'Unit price', 265, 810),
      c('header-total', 'Line total', 390, 810),
      c('description', 'Synthetic work', 30, 780),
      c('quantity', '1', 140, 780),
      c('price', '320,00', 265, 780),
      c('line-total', '320,00', 390, 780),
      c('subtotal', 'G e s a m t b e t r a g', 330, 460),
      c('subtotal-amount', '320,00 EUR', 500, 460),
      c('vat-label', 'zuzueglich MwSt', 160, 427),
      c('rate', '19,00', 260, 427),
      c('percent-base', '% aus', 285, 427),
      c('base', '320,00', 390, 427),
      c('tax', '60,80', 515, 427),
      c('final', 'E n d b e t r a g', 335, 394),
      c('final-amount', '380,80 EUR', 500, 394),
    ],
  }
}

describe('full-page VAT copy association', () => {
  it('passes independently reconciled evidence to the actual semantic plug-in', async () => {
    const document = { pages: [page(1), page(2)] }
    const documentBefore = structuredClone(document)
    const first = await runInvoiceExtraction(document)
    const previous = structuredClone(first.draft)
    previous.number = { value: 'manual', status: 'user-edited' }
    const before = structuredClone(previous)
    const contexts: Array<ExtractionPluginContext> = []
    const factory = semantic.createMockSemanticPlugin
    const spy = vi
      .spyOn(semantic, 'createMockSemanticPlugin')
      .mockImplementation(() => {
        const plugin = factory()
        return {
          ...plugin,
          run(context, options) {
            contexts.push(context)
            return plugin.run(context, options)
          },
        }
      })
    let result: Awaited<ReturnType<typeof runInvoiceExtraction>>
    try {
      result = await runInvoiceExtraction(document, { existingDraft: previous })
    } finally {
      spy.mockRestore()
    }

    expect(contexts).toHaveLength(1)
    const context = contexts[0]!
    expect(context.phase).toBe('semantic')
    expect(context.semantic?.sourceDocument).toBe(document)
    const reviewed = context.semantic!.draft
    const deterministic = context.semantic!.document.deterministicExtraction
    expect(reviewed.number.value).toBe('manual')
    expect(deterministic.number.value).not.toBe('manual')
    expect(deterministic).toEqual(mapExtractionResultToDraft(result.candidates))
    expect(reviewed.taxTotalMinor.source?.fragments).toBeDefined()
    expect(deterministic.taxTotalMinor.source?.fragments).toEqual(
      reviewed.taxTotalMinor.source?.fragments,
    )
    expect(deterministic.taxTotalMinor.source?.fragments).not.toBe(
      reviewed.taxTotalMinor.source?.fragments,
    )
    // Unchanged printed evidence historically remains shared with candidates.
    expect(
      deterministic.vatBreakdown[0]?.rateBasisPoints.source?.sourceItemIds,
    ).toBe(result.candidates.vatRows[0]?.value.rate.sourceItemIds)
    expect(result.candidates).toEqual(first.candidates)
    expect(result.diagnostics).toEqual(first.diagnostics)
    expect(previous).toEqual(before)
    expect(document).toEqual(documentBefore)

    const candidatesBefore = structuredClone(result.candidates)
    const once = reconcileSummary(result.candidates)
    const again = reconcileSummary(result.candidates)
    expect(again).toEqual(once)
    expect(result.candidates).toEqual(candidatesBefore)
    expect(once.candidates.taxTotals[0]?.alternateLocations).not.toBe(
      again.candidates.taxTotals[0]?.alternateLocations,
    )
  })

  it('exposes reconciled candidates and a separately mapped semantic view', async () => {
    const document = { pages: [page(1), page(2)] }
    const result = await runInvoiceExtraction(document)
    const mapped = mapExtractionResultToDraft(result)

    expect(result.draft.duplicatePageProposals).toHaveLength(1)
    expect(result.candidates.vatRows).toHaveLength(1)
    expect(
      result.diagnostics.filter((item) => item.code === 'vat-row-conflict'),
    ).toEqual([])
    expect(mapped.vatBreakdown).toEqual(result.draft.vatBreakdown)
    expect(mapExtractionResultToDraft(result.candidates)).toEqual(mapped)
    expect(
      createSemanticDocument(document, result).deterministicExtraction,
    ).toEqual(mapped)

    const previous = structuredClone(result.draft)
    previous.number = { value: 'manual', status: 'user-edited' }
    previous.duplicatePageProposals![0]!.decision = 'kept'
    const rerun = await runInvoiceExtraction(document, {
      existingDraft: previous,
    })
    expect(rerun.draft.number).toEqual(previous.number)
    expect(rerun.candidates.vatRows).toHaveLength(2)
    expect(
      rerun.diagnostics.some((item) => item.code === 'vat-row-conflict'),
    ).toBe(true)
    expect(
      createSemanticDocument(document, rerun).deterministicExtraction.number,
    ).toEqual(mapExtractionResultToDraft(rerun.candidates).number)
    expect(
      createSemanticDocument(document, rerun).deterministicExtraction.number
        .value,
    ).not.toBe('manual')
  })

  it('keeps a bounded printed-tax proposal and its missing base across proven copies', async () => {
    const partialPage = (number: number) => {
      const current = page(number)
      return {
        ...current,
        textItems: current.textItems
          .filter(
            (item) =>
              !['rate', 'percent-base', 'base'].some(
                (name) => item.id === `${number}:${name}`,
              ),
          )
          .map((item) => {
            if (item.id === `${number}:subtotal`)
              return { ...item, text: 'Nettosumme:' }
            if (item.id === `${number}:vat-label`)
              return { ...item, text: '19% Mehrwertsteuer:' }
            if (item.id === `${number}:tax` && item.boundingBox)
              return {
                ...item,
                text: '60,80 EUR',
                boundingBox: { ...item.boundingBox, x: 505, width: 45 },
              }
            if (item.id === `${number}:final`)
              return { ...item, text: 'Brutto:' }
            return item
          }),
      }
    }
    const document = { pages: [partialPage(1), partialPage(2)] }
    const result = await runInvoiceExtraction(document)
    expect(result.draft!.duplicatePageProposals).toHaveLength(1)
    expect(result.draft!.vatBreakdown).toHaveLength(1)
    expect(
      result.draft!.vatBreakdown[0]!.taxableAmountMinor.value,
    ).toBeUndefined()
    expect(
      result.draft!.vatBreakdown[0]!.taxAmountMinor.source?.fragments?.[0]
        ?.page,
    ).toBe(2)
    expect(result.draft!.taxTotalMinor).toMatchObject({
      value: 6080,
      status: 'uncertain',
      source: { provenance: { description: 'single-row-tax-total' } },
    })
    const kept = structuredClone(result.draft!)
    kept.duplicatePageProposals![0]!.decision = 'kept'
    expect(
      validateInvoiceDraft(kept).some(
        (issue) =>
          issue.path === 'vatBreakdown.0.rateBasisPoints' &&
          issue.severity === 'error',
      ),
    ).toBe(true)
    const rerun = await runInvoiceExtraction(document, { existingDraft: kept })
    expect(rerun.draft!.vatBreakdown).toHaveLength(2)
    expect(rerun.draft!.taxTotalMinor.value).toBeUndefined()
  })
  it('proposes one logical VAT row with independent evidence on both identical pages', async () => {
    const document: DocumentModel = { pages: [page(1), page(2)] }
    const result = await runInvoiceExtraction(document)
    const draft = result.draft!
    expect(draft.duplicatePageProposals).toHaveLength(1)
    expect(draft.duplicatePageProposals![0]!.decision).toBe('pending')
    expect(draft.netTotalMinor).toMatchObject({
      value: 32000,
      status: 'extracted',
    })
    expect(draft.taxTotalMinor).toMatchObject({
      value: 6080,
      status: 'uncertain',
    })
    expect(draft.grossTotalMinor.value).toBe(38080)
    expect(draft.vatBreakdown).toHaveLength(1)
    expect(draft.vatBreakdown[0]).toMatchObject({
      rateBasisPoints: {
        value: 1900,
        source: {
          sourceItemIds: ['1:vat-label', '1:rate', '1:percent-base'],
          fragments: [
            {
              page: 2,
              sourceItemIds: ['2:vat-label', '2:rate', '2:percent-base'],
            },
          ],
        },
      },
      taxableAmountMinor: {
        value: 32000,
        source: {
          sourceItemIds: ['1:percent-base', '1:base'],
          fragments: [{ page: 2, sourceItemIds: ['2:percent-base', '2:base'] }],
        },
      },
      taxAmountMinor: {
        value: 6080,
        source: {
          sourceItemIds: ['1:vat-label', '1:tax'],
          fragments: [{ page: 2, sourceItemIds: ['2:vat-label', '2:tax'] }],
        },
      },
    })
    expect(mapExtractionResultToDraft(result.candidates).vatBreakdown).toEqual(
      draft.vatBreakdown,
    )

    const kept = setDuplicatePageDecision(draft, 1, 2, 'kept')
    expect(validateInvoiceDraft(kept)).toContainEqual(
      expect.objectContaining({
        path: 'vatBreakdown.0.rateBasisPoints',
        severity: 'error',
      }),
    )
    expect(() => verifyInvoiceDraft(kept)).toThrow(/Seitenkopien/)
    const reextracted = await runInvoiceExtraction(document, {
      existingDraft: kept,
    })
    expect(reextracted.draft!.duplicatePageProposals![0]!.decision).toBe('kept')
    expect(reextracted.draft!.vatBreakdown).toHaveLength(2)
    expect(
      reextracted.draft!.vatBreakdown.every(
        (vat) => vat.taxAmountMinor.status === 'uncertain',
      ),
    ).toBe(true)
  })

  it('associates the tax amount column rather than its separately positioned currency', async () => {
    const withSeparateCurrency = (number: number) => {
      const original = page(number)
      return {
        ...original,
        textItems: [
          ...original.textItems.map((item) =>
            item.id === `${number}:subtotal-amount` ||
            item.id === `${number}:final-amount`
              ? {
                  ...item,
                  text: item.text.replace(' EUR', ''),
                  boundingBox: { ...item.boundingBox!, width: 30 },
                }
              : item,
          ),
          cell(`${number}:subtotal-currency`, 'EUR', 545, 460),
          cell(`${number}:tax-currency`, 'EUR', 565, 427),
          cell(`${number}:final-currency`, 'EUR', 545, 394),
        ],
      }
    }
    const result = await runInvoiceExtraction({
      pages: [withSeparateCurrency(1), withSeparateCurrency(2)],
    })
    expect(result.draft!.duplicatePageProposals).toHaveLength(1)
    expect(result.draft!.netTotalMinor.value).toBe(32000)
    expect(result.draft!.taxTotalMinor.value).toBe(6080)
    expect(result.draft!.grossTotalMinor.value).toBe(38080)
    expect(result.draft!.vatBreakdown).toHaveLength(1)
    expect(result.draft!.vatBreakdown[0]!.taxAmountMinor.source).toMatchObject({
      sourceItemIds: ['1:vat-label', '1:tax', '1:tax-currency'],
      fragments: [
        { page: 2, sourceItemIds: ['2:vat-label', '2:tax', '2:tax-currency'] },
      ],
    })
  })

  it('associates individually positioned labels and separate percent and base markers', async () => {
    const splitPage = (number: number) => {
      const original = page(number)
      const retained = original.textItems.filter(
        (item) =>
          ![
            `${number}:subtotal`,
            `${number}:vat-label`,
            `${number}:percent-base`,
          ].includes(item.id),
      )
      return {
        ...original,
        textItems: [
          ...retained,
          ...[...'Gesamtbetrag'].map((letter, index) =>
            cell(`${number}:subtotal-${index}`, letter, 330 + index * 7, 460),
          ),
          cell(`${number}:prefix`, 'zuzueglich', 160, 427),
          ...[...'MwSt'].map((letter, index) =>
            cell(`${number}:vat-${index}`, letter, 220 + index * 6, 427),
          ),
          cell(`${number}:percent`, '%', 285, 427),
          cell(`${number}:aus`, 'aus', 315, 427),
        ],
      }
    }
    const result = await runInvoiceExtraction({
      pages: [splitPage(1), splitPage(2)],
    })
    expect(result.draft!.duplicatePageProposals).toHaveLength(1)
    expect(result.draft!.netTotalMinor.value).toBe(32000)
    expect(result.draft!.taxTotalMinor.value).toBe(6080)
    expect(result.draft!.grossTotalMinor.value).toBe(38080)
    expect(result.draft!.vatBreakdown).toHaveLength(1)
    expect(
      result.draft!.vatBreakdown[0]!.taxableAmountMinor.source,
    ).toMatchObject({
      sourceItemIds: ['1:aus', '1:base'],
      fragments: [{ page: 2, sourceItemIds: ['2:aus', '2:base'] }],
    })
  })

  it('does not infer a total or merge incomplete copied VAT rows', async () => {
    const incomplete = (number: number) => {
      const original = page(number)
      return {
        ...original,
        textItems: original.textItems.filter(
          (item) => item.id !== `${number}:tax`,
        ),
      }
    }
    const result = await runInvoiceExtraction({
      pages: [incomplete(1), incomplete(2)],
    })
    expect(result.draft!.duplicatePageProposals).toHaveLength(1)
    expect(result.draft!.vatBreakdown).toHaveLength(2)
    expect(
      result.draft!.vatBreakdown.every(
        (vat) => vat.taxAmountMinor.value === undefined,
      ),
    ).toBe(true)
    expect(result.draft!.netTotalMinor.value).toBeUndefined()
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not infer a total from copies containing another unparsed VAT row', async () => {
    const withUnparsedRow = (number: number) => {
      const current = page(number)
      return {
        ...current,
        textItems: [
          ...current.textItems,
          cell(`${number}:extra-vat`, '0,123% MwSt 0,00 EUR', 160, 350),
        ],
      }
    }
    const document = { pages: [withUnparsedRow(1), withUnparsedRow(2)] }
    const result = await runInvoiceExtraction(document)
    expect(result.draft!.duplicatePageProposals).toHaveLength(1)
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
    expect(
      mapExtractionResultToDraft(result.candidates).taxTotalMinor.value,
    ).toBeUndefined()
    const kept = setDuplicatePageDecision(result.draft!, 1, 2, 'kept')
    const rerun = await runInvoiceExtraction(document, { existingDraft: kept })
    expect(rerun.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('preserves reviewer edits when a proven page copy is collapsed', async () => {
    const document: DocumentModel = { pages: [page(1), page(2)] }
    const first = await runInvoiceExtraction(document)
    let previous = setDuplicatePageDecision(first.draft!, 1, 2, 'collapsed')
    previous.vatBreakdown[0]!.taxAmountMinor = {
      ...previous.vatBreakdown[0]!.taxAmountMinor,
      value: 6081,
      status: 'user-edited',
    }
    const next = await runInvoiceExtraction(document, {
      existingDraft: previous,
    })
    expect(next.draft!.duplicatePageProposals![0]!.decision).toBe('collapsed')
    expect(next.draft!.vatBreakdown).toHaveLength(1)
    expect(next.draft!.vatBreakdown[0]!.taxAmountMinor).toMatchObject({
      value: 6081,
      status: 'user-edited',
    })

    previous = setDuplicatePageDecision(previous, 1, 2, 'kept')
    const kept = await runInvoiceExtraction(document, {
      existingDraft: previous,
    })
    expect(
      kept.draft!.vatBreakdown.some(
        (vat) =>
          vat.taxAmountMinor.value === 6081 && vat.reconciliationRequired,
      ),
    ).toBe(true)
    expect(() => verifyInvoiceDraft(kept.draft!)).toThrow()
  })

  it('preserves edited VAT through keep, explicit review, collapse and reruns', async () => {
    const document: DocumentModel = { pages: [page(1), page(2)] }
    const first = await runInvoiceExtraction(document)
    let draft = setDuplicatePageDecision(first.draft!, 1, 2, 'collapsed')
    draft.vatBreakdown[0]!.taxAmountMinor = {
      ...draft.vatBreakdown[0]!.taxAmountMinor,
      value: 6081,
      status: 'user-edited',
    }
    draft = setDuplicatePageDecision(draft, 1, 2, 'kept')
    expect(retainedVatCopyConflict(draft, draft.vatBreakdown[0]!)).toBe(true)
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Seitenkopien/)
    draft.vatBreakdown[0] = confirmRetainedVatCopy(
      draft,
      draft.vatBreakdown[0]!,
    )
    expect(retainedVatCopyConflict(draft, draft.vatBreakdown[0])).toBe(false)
    // Explicit copy review does not resolve an independently incorrect amount.
    expect(validateInvoiceDraft(draft)).toContainEqual(
      expect.objectContaining({
        path: 'vatBreakdown.0.taxAmountMinor',
        severity: 'error',
      }),
    )

    const keptRerun = await runInvoiceExtraction(document, {
      existingDraft: draft,
    })
    expect(
      keptRerun.draft!.vatBreakdown.some(
        (vat) =>
          vat.taxAmountMinor.value === 6081 && vat.reconciliationRequired,
      ),
    ).toBe(true)
    expect(() => verifyInvoiceDraft(keptRerun.draft!)).toThrow()
    const collapsedAfterRerun = setDuplicatePageDecision(
      keptRerun.draft!,
      1,
      2,
      'collapsed',
    )
    const rerunAgain = await runInvoiceExtraction(document, {
      existingDraft: collapsedAfterRerun,
    })
    expect(
      rerunAgain.draft!.vatBreakdown.some(
        (vat) =>
          vat.taxAmountMinor.value === 6081 && vat.reconciliationRequired,
      ),
    ).toBe(true)
    expect(() => verifyInvoiceDraft(rerunAgain.draft!)).toThrow()

    const collapsed = setDuplicatePageDecision(draft, 1, 2, 'collapsed')
    const rerun = await runInvoiceExtraction(document, {
      existingDraft: collapsed,
    })
    expect(rerun.draft!.vatBreakdown).toHaveLength(1)
    expect(rerun.draft!.vatBreakdown[0]!.taxAmountMinor).toMatchObject({
      value: 6081,
      status: 'user-edited',
    })
    const keptAgain = setDuplicatePageDecision(rerun.draft!, 1, 2, 'kept')
    expect(retainedVatCopyConflict(keptAgain, keptAgain.vatBreakdown[0]!)).toBe(
      true,
    )
  })

  it('does not merge matching summaries from pages with different content', async () => {
    const result = await runInvoiceExtraction({
      pages: [page(1), page(2, 'Another invoice')],
    })
    expect(result.draft!.duplicatePageProposals).toBeUndefined()
    expect(result.draft!.vatBreakdown).toHaveLength(2)
    expect(
      result.draft!.vatBreakdown.every(
        (vat) => vat.taxAmountMinor.status === 'uncertain',
      ),
    ).toBe(true)
    expect(result.draft!.netTotalMinor.status).toBe('uncertain')
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
    expect(result.draft!.grossTotalMinor.status).toBe('uncertain')
  })

  it('does not collapse pages with conflicting summary amounts or dimensions', async () => {
    const changed = page(2)
    changed.textItems = changed.textItems.map((item) =>
      item.id === '2:final-amount' ? { ...item, text: '381,80 EUR' } : item,
    )
    const conflict = await runInvoiceExtraction({ pages: [page(1), changed] })
    expect(conflict.draft!.duplicatePageProposals).toBeUndefined()
    expect(conflict.draft!.vatBreakdown).toHaveLength(2)
    expect(conflict.draft!.netTotalMinor.status).toBe('uncertain')
    expect(conflict.draft!.grossTotalMinor.alternatives).toHaveLength(1)
    expect(conflict.draft!.taxTotalMinor.value).toBeUndefined()

    const resized = { ...page(2), pageSize: { width: 810, height: 900 } }
    const differentSize = await runInvoiceExtraction({
      pages: [page(1), resized],
    })
    expect(differentSize.draft!.duplicatePageProposals).toBeUndefined()
    expect(differentSize.draft!.vatBreakdown).toHaveLength(2)
    expect(differentSize.draft!.taxTotalMinor.value).toBeUndefined()
  })

  it('does not merge identical same-rate rows on the same page', async () => {
    const original = page(1)
    const duplicate = original.textItems
      .filter((item) => item.boundingBox?.y === 427)
      .map((item) => ({
        ...item,
        id: `${item.id}-other`,
        boundingBox: { ...item.boundingBox!, y: 411 },
      }))
    const result = await runInvoiceExtraction({
      pages: [
        { ...original, textItems: [...original.textItems, ...duplicate] },
      ],
    })
    expect(result.draft!.vatBreakdown).toHaveLength(2)
    expect(
      result.draft!.vatBreakdown.every(
        (vat) => vat.taxAmountMinor.status === 'uncertain',
      ),
    ).toBe(true)
    expect(result.draft!.taxTotalMinor.value).toBeUndefined()
  })
})
