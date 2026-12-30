import type { DocumentModel, DocumentTextItem } from '@app/pdf-core'

export const cell = (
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
export function page(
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
