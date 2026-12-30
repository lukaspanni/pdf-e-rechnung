import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useReviewSession } from './-use-review-session'
import type { DocumentModel } from '@app/pdf-core'
import type { EInvoiceGenerator } from '@/lib/einvoice-generator'
import type { PdfaCapability } from '@/lib/pdfa-capability'

const generator: EInvoiceGenerator = {
  generate: vi.fn(),
}
const loadCapability = (): Promise<PdfaCapability> =>
  Promise.resolve({ kind: 'unknown' })

describe('review session', () => {
  it('rejects callbacks from an earlier opening of the exact same File object', () => {
    const { result } = renderHook(() =>
      useReviewSession({ generator, loadCapability }),
    )
    const file = new File(['pdf'], 'invoice.pdf', { type: 'application/pdf' })
    act(() => result.current.selectFile(file))
    const oldLoaded = result.current.extractCandidates
    const oldError = result.current.handleViewerError
    act(() => result.current.selectFile(file))
    const document: DocumentModel = { pages: [] }
    act(() => {
      oldLoaded(document)
      oldError()
    })
    expect(result.current.loadedDocument).toBeNull()
    expect(result.current.viewerError).toBe(false)
  })
})
