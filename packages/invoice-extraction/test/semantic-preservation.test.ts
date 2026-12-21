import { describe, expect, it } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { runInvoiceExtraction } from '../src/runner'
import { createSemanticDocument, mergeSemanticResult } from '../src/semantic'
import { emptyInvoiceCandidates } from '../src/candidate-tools'

describe('semantic enrichment', () => {
  it('does not shorten a more complete deterministic payment clause', async () => {
    const text = 'Zahlbar innerhalb von 14 Tagen ohne Abzug'
    const result = await runInvoiceExtraction({
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: 'terms',
              text,
              boundingBox: { x: 20, y: 100, width: 240, height: 10 },
            },
          ],
        },
      ],
    })
    expect(result.draft!.payment.terms.value).toBe(text)
    expect(result.draft!.payment.terms.source?.sourceItemIds).toEqual(['terms'])
  })

  it('keeps high-confidence injected fragments or conflicts as review evidence', async () => {
    const text = 'innerhalb 10 Tagen 2 % Skonto, ansonsten 30 Tage netto'
    const doc = { pages: [{ number: 1, textItems: [{ id: 'terms', text, boundingBox: { x: 20, y: 100, width: 280, height: 10 } }] }] }
    const result = await runInvoiceExtraction(doc)
    const semantic = createSemanticDocument(doc, result)
    const merged = mergeSemanticResult(result.draft!, { fields: [
      { path: 'payment.terms', value: 'innerhalb 10 Tagen', confidence: 'high', sourceBlockIds: ['terms'] },
      { path: 'payment.terms', value: '45 Tage netto', confidence: 'high', sourceBlockIds: ['terms'] },
    ] }, semantic, doc)
    expect(merged.payment.terms.value).toBe(text)
    expect(merged.payment.terms.status).toBe('uncertain')
    expect(merged.payment.terms.alternatives).toContainEqual(expect.objectContaining({ value: '45 Tage netto' }))
    expect(merged.payment.terms.source?.sourceItemIds).toEqual(['terms'])
  })

  it('keeps semantic evidence on its actual pages', () => {
    const doc = {
      pages: [
        {
          number: 1,
          textItems: [
            {
              id: '1:one',
              text: 'first',
              boundingBox: { x: 10, y: 30, width: 20, height: 10 },
            },
          ],
        },
        {
          number: 2,
          textItems: [
            {
              id: '2:two',
              text: 'second',
              boundingBox: { x: 40, y: 60, width: 20, height: 10 },
            },
          ],
        },
      ],
    }
    const semantic = createSemanticDocument(doc, {
      candidates: emptyInvoiceCandidates(),
      diagnostics: [],
    })
    const draft = mergeSemanticResult(
      createInvoiceDraft(),
      {
        fields: [
          {
            path: 'payment.terms',
            value: 'first second',
            confidence: 'medium',
            sourceBlockIds: ['1:one', '2:two'],
          },
        ],
      },
      semantic,
      doc,
    )
    expect(draft.payment.terms.source).toMatchObject({
      page: 1,
      sourceItemIds: ['1:one'],
      fragments: [{ page: 2, sourceItemIds: ['2:two'] }],
    })
  })
})
