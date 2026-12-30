import { describe, expect, it, vi } from 'vitest'
import fc from 'fast-check'
import {
  createSemanticDocument,
  mapExtractionResultToDraft,
  runInvoiceExtraction,
} from '../src'
import * as semantic from '../src/semantic'
import { reconcileSummary } from '../src/summary-reconciliation'
import { page } from './copy-summary-fixture'
import type { ExtractionPluginContext } from '../src/contracts'

describe('extraction reconciliation boundary', () => {
  it('keeps candidate values stable across repeated reconciliation of varied totals', async () => {
    const result = await runInvoiceExtraction({ pages: [page(1), page(2)] })
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40000 }),
        fc.integer({ min: 0, max: 50000 }),
        fc.integer({ min: 0, max: 10000 }),
        (net, gross, tax) => {
          const input = structuredClone(result.candidates)
          input.netTotals[0]!.value.minor = net
          input.grossTotals[0]!.value.minor = gross
          const row = input.vatRows[0]!
          if (row.value.tax) row.value.tax.value.minor = tax
          const once = reconcileSummary(input).candidates
          const twice = reconcileSummary(once).candidates
          expect(twice).toEqual(once)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('does not assume diagnostics are stable after a conflicting summary is downgraded', async () => {
    const result = await runInvoiceExtraction({ pages: [page(1), page(2)] })
    const input = structuredClone(result.candidates)
    input.netTotals[0]!.value.minor = 33000
    const once = reconcileSummary(input)
    const twice = reconcileSummary(once.candidates)
    expect(
      once.diagnostics.some((item) => item.code === 'vat-totals-conflict'),
    ).toBe(true)
    expect(
      twice.diagnostics.some((item) => item.code === 'vat-totals-conflict'),
    ).toBe(false)
  })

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
    const printedIds = result.candidates.vatRows[0]?.value.rate.sourceItemIds
    expect(printedIds).toBeDefined()
    expect(
      deterministic.vatBreakdown[0]?.rateBasisPoints.source?.sourceItemIds,
    ).toBe(printedIds)
    expect(result.candidates).toEqual(first.candidates)
    expect(result.diagnostics).toEqual(first.diagnostics)
    expect(previous).toEqual(before)
    expect(document).toEqual(documentBefore)

    const candidatesBefore = structuredClone(result.candidates)
    const once = reconcileSummary(result.candidates)
    const again = reconcileSummary(result.candidates)
    expect(once.candidates).toEqual(result.candidates)
    expect(again).toEqual(once)
    expect(result.candidates).toEqual(candidatesBefore)
    expect(once.candidates.taxTotals[0]?.alternateLocations).toBeDefined()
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
})
