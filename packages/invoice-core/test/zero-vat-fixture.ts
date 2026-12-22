import { reviewedProfileDraft } from './reviewed-profile-fixture'

export function zeroVatDraft() {
  const draft = reviewedProfileDraft()
  const set = <T>(value: T) => ({ value, status: 'user-confirmed' as const })
  draft.lines = [
    {
      description: set('Synthetic service'),
      quantity: set(1),
      unitCode: set('C62'),
      unitPriceMinor: set(10000),
      netAmountMinor: set(10000),
      vatRateBasisPoints: set(0),
    },
  ]
  draft.vatBreakdown = [
    {
      rateBasisPoints: set(0),
      taxableAmountMinor: set(10000),
      taxAmountMinor: set(0),
    },
  ]
  draft.netTotalMinor = set(10000)
  draft.taxTotalMinor = set(0)
  draft.grossTotalMinor = set(10000)
  return draft
}
