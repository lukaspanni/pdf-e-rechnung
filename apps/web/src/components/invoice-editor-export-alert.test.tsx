import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createInvoiceDraft } from '@app/invoice-core'
import { InvoiceReview } from './invoice-editor-review'

describe('invoice export warning', () => {
  it('shows the persistent PDF/A warning beside the download action', () => {
    const message = 'PDF/A-Prüfung wurde für diesen Export übersprungen.'
    render(
      <InvoiceReview
        draft={createInvoiceDraft()}
        reviewQueue={[]}
        reviewItems={[]}
        completedReviews={new Map()}
        selectedPath={null}
        canGenerate
        generating={false}
        exportAlert={{ kind: 'warning', message }}
      />,
    )

    const alert = screen.getByRole('status')
    const download = screen.getByRole('button', {
      name: 'ZUGFeRD herunterladen',
    })
    const reviewHeader = document.getElementById('invoice-review-global')

    expect(alert).toHaveTextContent(message)
    expect(reviewHeader).toContainElement(download)
    expect(reviewHeader).toContainElement(alert)
    expect(
      Boolean(
        download.compareDocumentPosition(alert) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true)
  })
})
