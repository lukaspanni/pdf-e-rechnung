import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusReviewTarget } from './invoice-editor-focus'

function rect(top: number, bottom: number): DOMRect {
  return new DOMRect(0, top, 200, bottom - top)
}

function makeScrollport(
  element: HTMLElement,
  {
    clientHeight,
    scrollHeight,
  }: { clientHeight: number; scrollHeight: number },
) {
  element.style.overflowY = 'auto'
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: clientHeight },
    scrollHeight: { configurable: true, value: scrollHeight },
  })
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('review focus scrolling', () => {
  it('does not scroll a field exactly within the safe boundaries', () => {
    const aside = document.createElement('aside')
    const toolbar = document.createElement('div')
    toolbar.id = 'invoice-review-global'
    const field = document.createElement('div')
    field.setAttribute('data-invoice-field', '')
    const input = document.createElement('input')
    field.append(input)
    aside.append(toolbar, field)
    document.body.append(aside)
    makeScrollport(aside, { clientHeight: 200, scrollHeight: 1000 })
    aside.scrollTop = 50

    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue(rect(0, 200))
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 80))
    vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(rect(88, 192))

    focusReviewTarget(input)

    expect(input).toHaveFocus()
    expect(aside.scrollTop).toBe(50)
  })

  it('accounts for the current wrapped toolbar height', () => {
    const aside = document.createElement('aside')
    const toolbar = document.createElement('div')
    toolbar.id = 'invoice-review-global'
    const field = document.createElement('div')
    field.setAttribute('data-invoice-field', '')
    const input = document.createElement('input')
    field.append(input)
    aside.append(toolbar, field)
    document.body.append(aside)
    makeScrollport(aside, { clientHeight: 500, scrollHeight: 1000 })
    aside.scrollTop = 50

    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue(rect(0, 500))
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 140))
    vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(rect(120, 180))

    focusReviewTarget(input)

    expect(input).toHaveFocus()
    expect(aside.scrollTop).toBe(22)
  })

  it('scrolls nested containers from nearest outward', () => {
    const aside = document.createElement('aside')
    const toolbar = document.createElement('div')
    toolbar.id = 'invoice-review-global'
    const inner = document.createElement('div')
    const field = document.createElement('div')
    field.setAttribute('data-invoice-field', '')
    const input = document.createElement('input')
    field.append(input)
    inner.append(field)
    aside.append(toolbar, inner)
    document.body.append(aside)
    makeScrollport(aside, { clientHeight: 400, scrollHeight: 1000 })
    makeScrollport(inner, { clientHeight: 130, scrollHeight: 500 })
    aside.scrollTop = 100

    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue(rect(0, 400))
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 100))
    vi.spyOn(inner, 'getBoundingClientRect').mockReturnValue(rect(20, 150))
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => {
      const top = 280 - inner.scrollTop - aside.scrollTop
      return rect(top, top + 40)
    })

    focusReviewTarget(input)

    expect(input).toHaveFocus()
    expect(inner.scrollTop).toBe(78)
    expect(aside.scrollTop).toBe(94)
  })

  it('keeps the label and focused control visible for an oversized field', () => {
    const aside = document.createElement('aside')
    const toolbar = document.createElement('div')
    toolbar.id = 'invoice-review-global'
    const field = document.createElement('div')
    field.setAttribute('data-invoice-field', '')
    const label = document.createElement('label')
    const input = document.createElement('input')
    field.append(label, input)
    aside.append(toolbar, field)
    document.body.append(aside)
    makeScrollport(aside, { clientHeight: 200, scrollHeight: 1000 })
    aside.scrollTop = 100

    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue(rect(0, 200))
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 80))
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => {
      const top = 300 - aside.scrollTop
      return rect(top, top + 350)
    })
    vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() => {
      const top = 300 - aside.scrollTop
      return rect(top, top + 16)
    })
    vi.spyOn(input, 'getBoundingClientRect').mockImplementation(() => {
      const top = 320 - aside.scrollTop
      return rect(top, top + 32)
    })

    focusReviewTarget(input)

    expect(aside.scrollTop).toBe(212)
    expect(label.getBoundingClientRect().top).toBe(88)
    expect(input.getBoundingClientRect().top).toBe(108)
    expect(input.getBoundingClientRect().bottom).toBeLessThan(192)
  })

  it('moves an oversized field only as far as needed to keep its target visible', () => {
    const aside = document.createElement('aside')
    const toolbar = document.createElement('div')
    toolbar.id = 'invoice-review-global'
    const field = document.createElement('div')
    field.setAttribute('data-invoice-field', '')
    const label = document.createElement('label')
    const input = document.createElement('input')
    field.append(label, input)
    aside.append(toolbar, field)
    document.body.append(aside)
    makeScrollport(aside, { clientHeight: 300, scrollHeight: 1000 })
    aside.scrollTop = 20

    vi.spyOn(aside, 'getBoundingClientRect').mockReturnValue(rect(0, 300))
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(rect(0, 100))
    vi.spyOn(field, 'getBoundingClientRect').mockImplementation(() => {
      const top = 100 - aside.scrollTop
      return rect(top, top + 600)
    })
    vi.spyOn(label, 'getBoundingClientRect').mockImplementation(() => {
      const top = 100 - aside.scrollTop
      return rect(top, top + 16)
    })
    vi.spyOn(input, 'getBoundingClientRect').mockImplementation(() => {
      const top = 270 - aside.scrollTop
      return rect(top, top + 32)
    })

    focusReviewTarget(input)

    expect(aside.scrollTop).toBe(10)
    expect(input.getBoundingClientRect().top).toBe(260)
    expect(input.getBoundingClientRect().bottom).toBe(292)
  })

  it('falls back to window scrolling when no ancestor scrollport exists', () => {
    const root = document.documentElement
    const originalScrollingElement = Object.getOwnPropertyDescriptor(
      document,
      'scrollingElement',
    )
    Object.defineProperty(document, 'scrollingElement', {
      configurable: true,
      value: root,
    })
    const originalClientHeight = Object.getOwnPropertyDescriptor(
      root,
      'clientHeight',
    )
    const originalScrollHeight = Object.getOwnPropertyDescriptor(
      root,
      'scrollHeight',
    )
    Object.defineProperties(root, {
      clientHeight: { configurable: true, value: 768 },
      scrollHeight: { configurable: true, value: 2000 },
    })
    const field = document.createElement('div')
    field.setAttribute('data-invoice-field', '')
    const input = document.createElement('input')
    field.append(input)
    document.body.append(field)
    vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(rect(1000, 1100))
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(rect(1016, 1048))
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})

    try {
      focusReviewTarget(input)

      expect(input).toHaveFocus()
      expect(scrollBy).toHaveBeenCalledWith(0, 340)
    } finally {
      if (originalClientHeight)
        Object.defineProperty(root, 'clientHeight', originalClientHeight)
      else Reflect.deleteProperty(root, 'clientHeight')
      if (originalScrollHeight)
        Object.defineProperty(root, 'scrollHeight', originalScrollHeight)
      else Reflect.deleteProperty(root, 'scrollHeight')
      if (originalScrollingElement)
        Object.defineProperty(
          document,
          'scrollingElement',
          originalScrollingElement,
        )
      else Reflect.deleteProperty(document, 'scrollingElement')
    }
  })
})
