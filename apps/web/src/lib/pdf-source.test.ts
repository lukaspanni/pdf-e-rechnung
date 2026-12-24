import { describe, expect, it } from 'vitest'
import { findSourceBoxes, pdfBoxToOverlay } from './pdf-source'

describe('PDF source coordinates', () => {
  it('converts PDF coordinates through the viewport into responsive percentages', () => {
    const viewport = {
      width: 1200,
      height: 1600,
      convertToViewportPoint: (x: number, y: number) => [x * 2, 1600 - y * 2],
    }

    expect(
      pdfBoxToOverlay({ x: 60, y: 160, width: 120, height: 40 }, viewport),
    ).toEqual({ left: 10, top: 75, width: 20, height: 5 })
  })

  it('looks up every source item on the source page', () => {
    const boxes = findSourceBoxes(
      {
        pages: [
          {
            number: 2,
            textItems: [
              {
                id: '2:1',
                text: 'Multi-line',
                boundingBox: { x: 10, y: 30, width: 40, height: 10 },
              },
              {
                id: '2:2',
                text: 'description',
                boundingBox: { x: 10, y: 20, width: 50, height: 10 },
              },
            ],
          },
        ],
      },
      { page: 2, sourceText: '', sourceItemIds: ['2:1', '2:2'] },
    )

    expect(boxes).toHaveLength(2)
  })

  it('resolves a split address only on its representative page', () => {
    const first = { x: 10, y: 30, width: 40, height: 10 }
    const postal = { x: 10, y: 15, width: 25, height: 10 }
    const city = { x: 38, y: 15, width: 35, height: 10 }
    const boxes = findSourceBoxes(
      {
        pages: [
          {
            number: 1,
            textItems: [
              { id: '1:name', text: 'Example GmbH', boundingBox: first },
              { id: '1:postal', text: '75001', boundingBox: postal },
              { id: '1:city', text: 'Paris', boundingBox: city },
            ],
          },
          {
            number: 2,
            textItems: [
              {
                id: '2:name',
                text: 'Example GmbH',
                boundingBox: { ...first, x: 200 },
              },
            ],
          },
        ],
      },
      {
        page: 1,
        sourceText: 'Example GmbH\n75001 Paris',
        sourceItemIds: ['1:name', '1:postal', '1:city', '2:name'],
      },
    )
    expect(boxes).toEqual([first, postal, city])
  })
})
