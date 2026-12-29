// The route publishes review state for desktop actions that bypass browser unload.
let reviewOpen = false

export function setReviewOpen(open: boolean) {
  reviewOpen = open
}

export function isReviewOpen() {
  return reviewOpen
}
