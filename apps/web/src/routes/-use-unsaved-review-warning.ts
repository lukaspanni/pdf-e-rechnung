import { useEffect, useLayoutEffect } from 'react'
import { setReviewOpen } from '@/lib/review-status'

export function useUnsavedReviewWarning(hasReview: boolean) {
  useLayoutEffect(() => {
    setReviewOpen(hasReview)
    return () => setReviewOpen(false)
  }, [hasReview])
  useEffect(() => {
    if (!hasReview) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasReview])
}
