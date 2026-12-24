import { describe, expect, it } from 'vitest'
import {
  confirmDraftField,
  editDraftField,
  effectiveInvoiceLines,
  setDuplicatePageDecision,
  verifyInvoiceDraft,
} from '@app/invoice-core'
import { runInvoiceExtraction } from '../src/runner'
import { anchor, header, item } from './article-fixtures'

describe('article occurrence review', () => {
  it.each(['edited', 'confirmed'] as const)(
    'retains a reviewer %s decision and exposes newly detected code evidence on rerun',
    async (decision) => {
      const doc = (includeCode: boolean) => ({
        sourcePdf: new Uint8Array([37, 80, 68, 70, 45, 7, 8, 9]),
        pages: [
          {
            number: 1,
            textItems: [
              ...header(1),
              ...anchor(1, 'a', '01', '000042 Synthetic part', 680),
              ...(includeCode
                ? [item('1:code', '01234.05678-90-12345', 160, 665, 90)]
                : []),
            ],
          },
        ],
      })
      const first = await runInvoiceExtraction(doc(false))
      const previous = first.draft!
      previous.lines[0]!.description =
        decision === 'edited'
          ? editDraftField(
              previous.lines[0]!.description,
              'Reviewer description',
            )
          : confirmDraftField(previous.lines[0]!.description)
      const rerun = await runInvoiceExtraction(doc(true), {
        existingDraft: previous,
      })
      const description = rerun.draft!.lines[0]!.description
      expect(description.value).toBe(
        decision === 'edited' ? 'Reviewer description' : 'Synthetic part',
      )
      expect(description.status).toBe(
        decision === 'edited' ? 'user-edited' : 'user-confirmed',
      )
      expect(description.competingEvidence?.value).toBe(
        'Synthetic part 01234.05678-90-12345',
      )
      expect(description.source?.sourceItemIds).toEqual([
        '1:aarticle',
        '1:code',
      ])
    },
  )

  it('keeps same-valued code-bearing rows and restores reviewable copies', async () => {
    const page = (number: number) => ({
      number,
      pageSize: { width: 600, height: 800 },
      textItems: [
        item(`${number}:title`, 'Synthetic invoice', 20, 750, 80),
        ...header(number),
        ...anchor(number, 'a', '01', '000042 Synthetic part', 680),
        item(`${number}:acode`, '003-098', 160, 665, 50),
        ...anchor(number, 'b', '02', '000042 Synthetic part', 630),
        item(`${number}:bcode`, '003-098', 160, 615, 50),
        item(`${number}:sum`, 'Nettosumme', 160, 560, 70),
        item(`${number}:sum-amount`, '0,06', 470, 560),
      ],
    })
    const result = await runInvoiceExtraction({ pages: [page(1), page(2)] })
    let draft = result.draft!
    expect(draft.lines).toHaveLength(4)
    expect(draft.lines.map((line) => line.description.value)).toEqual(
      Array(4).fill('Synthetic part 003-098'),
    )
    expect(draft.duplicatePageProposals?.[0]?.decision).toBe('pending')
    expect(() => verifyInvoiceDraft(draft)).toThrow(/Seitenkopien/)
    draft = setDuplicatePageDecision(draft, 1, 2, 'collapsed')
    expect(effectiveInvoiceLines(draft)).toHaveLength(2)
    expect(draft.lines[2]!.description.source).toMatchObject({
      page: 2,
      sourceItemIds: ['2:aarticle', '2:acode'],
    })
    draft = setDuplicatePageDecision(draft, 1, 2, 'kept')
    expect(effectiveInvoiceLines(draft)).toHaveLength(4)
  })
})
