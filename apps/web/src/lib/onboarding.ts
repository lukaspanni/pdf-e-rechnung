export const onboardingKey = 'pdf-e-rechnung.onboarding'
export const onboardingVersion = 1

type OnboardingResult = 'completed' | 'skipped'

// Acknowledgement is independent of the current content version. Future releases
// can introduce explicitly selected incremental steps without replaying the tour.
export function hasSeenOnboarding(): boolean {
  try {
    const raw = window.localStorage.getItem(onboardingKey)
    if (!raw) return false
    const value: unknown = JSON.parse(raw)
    return (
      typeof value === 'object' &&
      value !== null &&
      'version' in value &&
      typeof value.version === 'number' &&
      Number.isInteger(value.version) &&
      value.version > 0 &&
      'result' in value &&
      (value.result === 'completed' || value.result === 'skipped')
    )
  } catch {
    return false
  }
}

export function saveOnboarding(result: OnboardingResult): boolean {
  try {
    window.localStorage.setItem(
      onboardingKey,
      JSON.stringify({ version: onboardingVersion, result }),
    )
    return true
  } catch {
    return false
  }
}
