import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Onboarding } from './onboarding'
import { hasSeenOnboarding, onboardingKey } from '@/lib/onboarding'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Einführung', () => {
  it('explains each step, permits navigation and remembers completion', async () => {
    const user = userEvent.setup()
    const view = render(<Onboarding />)
    expect(screen.getByRole('dialog')).toHaveTextContent('Schritt 1 von 5')
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Vergleichen Sie insbesondere den fälligen Betrag mit der Originalrechnung',
    )
    expect(screen.getByRole('dialog')).not.toHaveTextContent(
      'nicht für echte Rechnungen freigegeben',
    )
    await user.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html',
    )
    await user.click(screen.getByRole('button', { name: 'Zurück' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Schritt 1 von 5')
    for (let i = 0; i < 4; i++) {
      await user.click(screen.getByRole('button', { name: 'Weiter' }))
      expect(screen.getByRole('dialog')).not.toHaveTextContent(
        'nicht für echte Rechnungen freigegeben',
      )
    }
    expect(screen.getByRole('dialog')).toHaveTextContent('PDF/A-Prüfung')
    await user.click(screen.getByRole('button', { name: 'Fertig' }))
    expect(
      JSON.parse(window.localStorage.getItem(onboardingKey) ?? ''),
    ).toEqual({
      version: 1,
      result: 'completed',
    })
    view.unmount()
    render(<Onboarding />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Einführung' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Schritt 1 von 5')
  })

  it('remembers skipping and escape', async () => {
    const user = userEvent.setup()
    const view = render(<Onboarding />)
    await user.click(screen.getByRole('button', { name: 'Überspringen' }))
    expect(
      JSON.parse(window.localStorage.getItem(onboardingKey) ?? '').result,
    ).toBe('skipped')
    view.unmount()
    render(<Onboarding />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Einführung' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not repeat for a previous or future acknowledged version', () => {
    window.localStorage.setItem(
      onboardingKey,
      JSON.stringify({ version: 100, result: 'skipped' }),
    )
    expect(hasSeenOnboarding()).toBe(true)
    render(<Onboarding />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('handles malformed and unavailable storage without blocking the user', async () => {
    window.localStorage.setItem(onboardingKey, '{bad')
    expect(hasSeenOnboarding()).toBe(false)
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('unavailable')
    })
    render(<Onboarding />)
    await userEvent.click(screen.getByRole('button', { name: 'Überspringen' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'konnte nicht gespeichert werden',
    )
  })
})
