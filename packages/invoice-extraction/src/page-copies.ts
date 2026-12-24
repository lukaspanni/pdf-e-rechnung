import type { InvoiceDraft } from '@app/invoice-core'
import type { ExtractionContext } from './context'

/** Compare every text item and box, not merely invoice rows or totals. */
export function proposePageCopies(
  context: ExtractionContext,
  draft: InvoiceDraft,
  previous?: InvoiceDraft,
): NonNullable<InvoiceDraft['duplicatePageProposals']> {
  const pages = context.pages.map((page) => ({
    page: page.number,
    fingerprint: JSON.stringify([
      page.pageSize,
      page.textItems.map((item) => [item.text, item.boundingBox ?? null]),
    ]),
    count: page.textItems.length,
    sized: Boolean(
      page.pageSize &&
      page.pageSize.width > 0 &&
      page.pageSize.height > 0 &&
      Number.isFinite(page.pageSize.width) &&
      Number.isFinite(page.pageSize.height),
    ),
    hasGeometry: page.textItems.every(
      (item) =>
        !item.text.trim() ||
        Boolean(
          item.boundingBox &&
          [
            item.boundingBox.x,
            item.boundingBox.y,
            item.boundingBox.width,
            item.boundingBox.height,
          ].every(Number.isFinite) &&
          item.boundingBox.width >= 0 &&
          item.boundingBox.height > 0,
        ),
    ),
  }))
  const proposals: NonNullable<InvoiceDraft['duplicatePageProposals']> = []
  const hasPageContext = (page: number) => {
    const pageItems =
      context.pages.find((entry) => entry.number === page)?.textItems ?? []
    const rowItems = draft.lines
      .filter((line) => line.occurrence?.page === page)
      .flatMap((line) => line.occurrence?.sourceItemIds ?? [])
      .flatMap((id) => pageItems.find((item) => item.id === id) ?? [])
    const ys = rowItems.flatMap((item) =>
      item.boundingBox ? [item.boundingBox.y] : [],
    )
    if (!ys.length) return false
    const pageLines = context.lines.filter(
      (line) => line.page === page && line.text.trim(),
    )
    return (
      pageLines.filter(
        (line) => (line.boundingBox?.y ?? -Infinity) > Math.max(...ys),
      ).length >= 2 &&
      pageLines.some(
        (line) => (line.boundingBox?.y ?? Infinity) < Math.min(...ys),
      )
    )
  }
  for (let index = 1; index < pages.length; index++) {
    const copy = pages[index]!
    // A table alone is not sufficient evidence for a page copy.
    if (
      !copy.sized ||
      !copy.hasGeometry ||
      copy.count < 10 ||
      !hasPageContext(copy.page)
    )
      continue
    const original = pages
      .slice(0, index)
      .find(
        (candidate) =>
          candidate.fingerprint === copy.fingerprint &&
          hasPageContext(candidate.page),
      )
    if (!original) continue
    const prior = previous?.duplicatePageProposals?.find(
      (item) =>
        item.originalPage === original.page &&
        item.copyPage === copy.page &&
        item.fingerprint === copy.fingerprint,
    )
    proposals.push({
      originalPage: original.page,
      copyPage: copy.page,
      fingerprint: copy.fingerprint,
      decision: prior?.decision ?? 'pending',
    })
  }
  return proposals
}
