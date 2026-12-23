import { unconditionalPayableObservations } from '@app/invoice-core'
import type { PayableSourceObservation } from '@app/invoice-core'
import type { BoundingBox } from '@app/pdf-core'
import type { ExtractionContext, ExtractionLine } from './context'

function nearby(previous: ExtractionLine, next: ExtractionLine): boolean {
  const a = previous.boundingBox
  const b = next.boundingBox
  return (
    !!a &&
    !!b &&
    previous.page === next.page &&
    a.y > b.y &&
    a.y - b.y <= 18 &&
    Math.abs(a.x - b.x) <= 80
  )
}

function unionBoxes(boxes: Array<BoundingBox>): BoundingBox | undefined {
  if (!boxes.length) return undefined
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const top = Math.max(...boxes.map((box) => box.y + box.height))
  return { x, y, width: right - x, height: top - y }
}

function positionedTextItems(line: ExtractionLine) {
  return line.items.filter((item) => item.boundingBox && item.text.trim())
}

// A visual row can contain several unrelated columns. Keep large gaps from
// joining a label to a different column, while retaining nearby PDF fragments.
function rowFragments(line: ExtractionLine): Array<ExtractionLine> {
  const runs: Array<Array<ExtractionLine['items'][number]>> = []
  for (const item of positionedTextItems(line)) {
    if (!item.boundingBox) continue
    const run = runs.at(-1)
    const previous = run?.at(-1)?.boundingBox
    if (
      run &&
      previous &&
      item.boundingBox.x - (previous.x + previous.width) <= 80
    )
      run.push(item)
    else runs.push([item])
  }
  return runs.map((items) => {
    const boundingBox = unionBoxes(
      items.flatMap((item) => item.boundingBox ?? []),
    )
    return {
      page: line.page,
      items,
      text: items.map((item) => item.text.trim()).join(' '),
      ...(boundingBox ? { boundingBox } : {}),
    }
  })
}

function amountOnly(text: string): number | undefined {
  if (/\r|\n/.test(text)) return undefined
  const found = unconditionalPayableObservations(`Restbetrag:\n${text.trim()}`)
  return found.length === 1 && found[0]?.start === 0
    ? found[0].minor
    : undefined
}

function labelOnly(text: string): boolean {
  if (/\r|\n/.test(text)) return false
  const probe = `${text.trim()}\n0,00`
  const found = unconditionalPayableObservations(probe)
  return (
    found.length === 1 && found[0]?.start === 0 && found[0].end === probe.length
  )
}

// Currency symbols and numeric amounts can arrive as separate PDF text items.
function amountSegment(items: ExtractionLine['items'], start: number) {
  let result:
    | { items: Array<ExtractionLine['items'][number]>; amount: number }
    | undefined
  for (let end = start + 1; end <= Math.min(items.length, start + 3); end++) {
    const segment = items.slice(start, end)
    const amount = amountOnly(segment.map((item) => item.text.trim()).join(' '))
    if (amount !== undefined) result = { items: [...segment], amount }
  }
  return result
}

function amountSegments(items: ExtractionLine['items']) {
  const segments: Array<NonNullable<ReturnType<typeof amountSegment>>> = []
  for (let index = 0; index < items.length; index++) {
    const segment = amountSegment(items, index)
    if (!segment) continue
    segments.push(segment)
    index += segment.items.length - 1
  }
  return segments
}

/** Preserve both possible associations, but never treat either as proof. */
function competingAssociations(lines: ReadonlyArray<ExtractionLine>) {
  return lines.flatMap((line, index) => {
    const subsequent: Array<ExtractionLine> = []
    for (let nextIndex = index + 1; nextIndex < lines.length; nextIndex++) {
      const below = lines[nextIndex]!
      if (
        below.page !== line.page ||
        !line.boundingBox ||
        !below.boundingBox ||
        line.boundingBox.y - below.boundingBox.y > 18
      )
        break
      subsequent.push(below)
    }
    const items = positionedTextItems(line)
    return items.flatMap((label, itemIndex) => {
      const labelBox = label.boundingBox
      if (!labelBox) return []
      const inline = unconditionalPayableObservations(label.text.trim())
      const separate = labelOnly(label.text)
      const same = separate
        ? amountSegment(items, itemIndex + 1)
        : inline.length === 1 && inline[0]?.start === 0
          ? { items: [label], amount: inline[0].minor }
          : undefined
      const sameBox = same?.items[0]?.boundingBox
      if (!same || !sameBox) return []
      const gap = sameBox.x - (labelBox.x + labelBox.width)
      if (separate && (gap < 0 || gap > 80)) return []
      return subsequent.flatMap((below) => {
        return amountSegments(positionedTextItems(below)).flatMap((segment) => {
          const belowBox = segment.items[0]?.boundingBox
          if (
            !belowBox ||
            labelBox.y - belowBox.y <= 4 ||
            labelBox.y - belowBox.y > 18 ||
            Math.abs(labelBox.x - belowBox.x) > 80
          )
            return []
          const contributing = separate
            ? [label, ...same.items, ...segment.items]
            : [label, ...segment.items]
          const boundingBox = unionBoxes(
            contributing.flatMap((item) => item.boundingBox ?? []),
          )
          const source = {
            page: line.page,
            sourceText: `${label.text.trim()}${separate ? ` ${same.items.map((item) => item.text.trim()).join(' ')}` : ''}\n${segment.items.map((item) => item.text.trim()).join(' ')}`,
            sourceItemIds: contributing.map((item) => item.id),
            ...(boundingBox ? { boundingBox } : {}),
          }
          const observations: Array<PayableSourceObservation> = [
            same.amount,
            segment.amount,
          ].map((amountMinor) => ({ amountMinor, source, ambiguous: true }))
          return [
            {
              page: line.page,
              labelId: label.id,
              sameId: same.items[0]!.id,
              observations,
            },
          ]
        })
      })
    })
  })
}

/** Keep labelled passages and their PDF location; some contexts remain ambiguous. */
export function extractPayableEvidence(
  context: ExtractionContext,
): Array<PayableSourceObservation> {
  const competing = competingAssociations(context.lines)
  const groups: Array<Array<ExtractionLine>> = []
  for (const line of context.lines) {
    for (const fragment of rowFragments(line)) {
      let closest: Array<ExtractionLine> | undefined
      let distance = Infinity
      for (const group of groups) {
        const previous = group.at(-1)
        const previousBox = previous?.boundingBox
        const fragmentBox = fragment.boundingBox
        if (
          !previous ||
          !previousBox ||
          !fragmentBox ||
          !nearby(previous, fragment)
        )
          continue
        const candidateDistance = Math.abs(previousBox.x - fragmentBox.x)
        if (candidateDistance < distance) {
          closest = group
          distance = candidateDistance
        }
      }
      if (closest) closest.push(fragment)
      else groups.push([fragment])
    }
  }
  for (const page of context.pages) {
    for (const item of page.textItems.filter(
      (candidate) => !candidate.boundingBox,
    ))
      groups.push([
        { page: page.number, items: [item], text: item.text.trim() },
      ])
  }
  const observations = groups.flatMap((group) => {
    let offset = 0
    const spans = group.flatMap((line) => {
      const itemSpans = line.items.map((textItem) => {
        const start = offset
        offset += textItem.text.trim().length + 1
        return { textItem, start, end: offset - 1 }
      })
      return itemSpans
    })
    const text = group.map((line) => line.text).join('\n')
    return unconditionalPayableObservations(text).map((item) => {
      const items = spans
        .filter((span) => span.start < item.end && span.end > item.start)
        .map((span) => span.textItem)
      const boundingBox = unionBoxes(
        items.flatMap((textItem) => textItem.boundingBox ?? []),
      )
      return {
        amountMinor: item.minor,
        source: {
          page: group[0]!.page,
          sourceText: text.slice(item.start, item.end),
          sourceItemIds: items.map((textItem) => textItem.id),
          ...(boundingBox ? { boundingBox } : {}),
        },
      }
    })
  })
  return [
    ...observations.filter(
      (observation) =>
        !competing.some(
          (candidate) =>
            candidate.page === observation.source.page &&
            observation.source.sourceItemIds.includes(candidate.labelId) &&
            observation.source.sourceItemIds.includes(candidate.sameId),
        ),
    ),
    ...competing.flatMap((candidate) => candidate.observations),
  ]
}
