const toolbarId = 'invoice-review-global'
const fieldSelector = '[data-invoice-field]'
const scrollMargin = 8

function isScrollable(element: HTMLElement): boolean {
  const overflowY = window.getComputedStyle(element).overflowY
  return (
    (overflowY === 'auto' ||
      overflowY === 'scroll' ||
      overflowY === 'overlay') &&
    element.scrollHeight > element.clientHeight
  )
}

function scrollableAncestors(element: HTMLElement): Array<HTMLElement> {
  const ancestors: Array<HTMLElement> = []
  let ancestor = element.parentElement
  while (ancestor) {
    if (isScrollable(ancestor)) ancestors.push(ancestor)
    ancestor = ancestor.parentElement
  }
  return ancestors
}

function focusScrollDelta({
  region,
  target,
  safeTop,
  safeBottom,
}: {
  region: DOMRect
  target: DOMRect
  safeTop: number
  safeBottom: number
}): number {
  const availableHeight = Math.max(0, safeBottom - safeTop)
  const targetHeight = target.bottom - target.top
  if (region.bottom - region.top <= availableHeight) {
    if (region.top < safeTop) return region.top - safeTop
    if (region.bottom > safeBottom) return region.bottom - safeBottom
    return 0
  }

  if (targetHeight > availableHeight) return target.top - safeTop

  const minDelta = target.bottom - safeBottom
  const maxDelta = target.top - safeTop
  return Math.min(maxDelta, Math.max(minDelta, region.top - safeTop))
}

function scrollWindowIfNeeded(
  region: HTMLElement,
  target: HTMLElement,
  toolbar: HTMLElement | null,
): void {
  const root = document.scrollingElement
  if (!root || root.scrollHeight <= root.clientHeight) return

  const bounds = new DOMRect(0, 0, window.innerWidth, window.innerHeight)
  const toolbarBottom = toolbar?.getBoundingClientRect().bottom ?? bounds.top
  const safeTop = Math.min(
    bounds.bottom - scrollMargin,
    Math.max(bounds.top + scrollMargin, toolbarBottom + scrollMargin),
  )
  const safeBottom = Math.max(safeTop, bounds.bottom - scrollMargin)
  const scrollDelta = focusScrollDelta({
    region: region.getBoundingClientRect(),
    target: target.getBoundingClientRect(),
    safeTop,
    safeBottom,
  })
  if (scrollDelta) window.scrollBy(0, scrollDelta)
}

export function focusReviewTarget(target: HTMLElement): void {
  target.focus({ preventScroll: true })
  if (target.closest(`#${toolbarId}`)) return

  const region = target.closest<HTMLElement>(fieldSelector) ?? target
  const toolbar = document.getElementById(toolbarId)

  const containers = scrollableAncestors(region)
  for (const container of containers) {
    const bounds = container.getBoundingClientRect()
    const toolbarBottom =
      toolbar && container.contains(toolbar)
        ? toolbar.getBoundingClientRect().bottom
        : bounds.top
    const safeTop = Math.min(
      bounds.bottom - scrollMargin,
      Math.max(bounds.top + scrollMargin, toolbarBottom + scrollMargin),
    )
    const safeBottom = Math.max(safeTop, bounds.bottom - scrollMargin)
    const scrollDelta = focusScrollDelta({
      region: region.getBoundingClientRect(),
      target: target.getBoundingClientRect(),
      safeTop,
      safeBottom,
    })

    if (scrollDelta) container.scrollTop += scrollDelta
  }
  scrollWindowIfNeeded(region, target, toolbar)
}
