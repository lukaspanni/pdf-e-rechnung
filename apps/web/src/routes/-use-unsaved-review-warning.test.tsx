import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useUnsavedReviewWarning } from './-use-unsaved-review-warning'
import { isReviewOpen } from '@/lib/review-status'

describe('unsaved review warning', () => {
  it('only prevents unloading while a review is open', () => {
    const { rerender, unmount } = renderHook(
      ({ open }) => useUnsavedReviewWarning(open),
      { initialProps: { open: false } },
    )
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    expect(unload()).toBe(false)
    expect(isReviewOpen()).toBe(false)
    rerender({ open: true })
    expect(unload()).toBe(true)
    expect(isReviewOpen()).toBe(true)
    rerender({ open: false })
    expect(unload()).toBe(false)
    expect(isReviewOpen()).toBe(false)
    unmount()
    expect(unload()).toBe(false)
  })
})
