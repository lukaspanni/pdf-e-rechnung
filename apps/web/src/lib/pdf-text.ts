import type { DocumentPage } from '@app/pdf-core'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'

/** Shared PDF.js-to-document mapping used by the viewer and extraction tests. */
export function mapPdfTextPage(
  number: number,
  content: TextContent,
  pageSize?: { width: number; height: number },
): DocumentPage {
  return {
    number,
    ...(pageSize ? { pageSize } : {}),
    textItems: content.items.flatMap((item, index) => {
      if (!('str' in item)) return []
      return [
        {
          id: `${number}:${index}`,
          text: item.str,
          boundingBox: {
            x: item.transform[4],
            y: item.transform[5],
            width: item.width,
            height: item.height,
          },
        },
      ]
    }),
  }
}
