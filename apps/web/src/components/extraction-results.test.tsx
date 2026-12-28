import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ExtractionResults } from './extraction-results'
import type { InvoiceExtractionCandidates } from '@app/invoice-extraction'

const emptyCandidates = (): InvoiceExtractionCandidates => ({
  ibans: [],
  vatIds: [],
  dates: [],
  deliveryDates: [],
  amounts: [],
  taxRates: [],
  vatRows: [],
  currencies: [],
  invoiceNumbers: [],
  dueDates: [],
  netTotals: [],
  taxTotals: [],
  grossTotals: [],
  paymentTerms: [],
  sellerBlocks: [],
  buyerBlocks: [],
  lines: [],
})

describe('ExtractionResults', () => {
  it('formats amounts with and without currency using German decimal commas', () => {
    const candidates = emptyCandidates()
    candidates.amounts = [
      {
        value: { minor: 12345 },
        certainty: 'high',
        page: 1,
        sourceText: '123.45',
        sourceItemIds: ['no-currency'],
      },
      {
        value: { minor: 12345, currency: 'EUR' },
        certainty: 'high',
        page: 1,
        sourceText: '123,45 EUR',
        sourceItemIds: ['currency'],
      },
    ]

    render(<ExtractionResults candidates={candidates} />)

    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('123,45')
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent(/123,45/)
  })
})
