import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { Onboarding } from './onboarding'
import { SettingsDialog } from './settings-dialog'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('restarts the introduction at the first step from settings', async () => {
  vi.stubGlobal('localStorage', {
    getItem: () => JSON.stringify({ version: 1, result: 'completed' }),
    setItem: vi.fn(),
  })
  const user = userEvent.setup()
  render(
    <>
      <Onboarding />
      <SettingsDialog
        settings={{ invoiceNumberPatterns: [] }}
        onSave={vi.fn()}
        onRestartOnboarding={() =>
          window.dispatchEvent(new Event('restart-onboarding'))
        }
      />
    </>,
  )

  await user.click(screen.getByRole('button', { name: 'Einführung' }))
  await user.click(screen.getByRole('button', { name: 'Weiter' }))
  await user.click(screen.getByRole('button', { name: 'Überspringen' }))
  await user.click(screen.getByRole('button', { name: 'Einstellungen öffnen' }))
  await user.click(screen.getByRole('button', { name: 'Hilfe' }))
  await user.click(
    screen.getByRole('button', { name: 'Einführung erneut starten' }),
  )
  expect(await screen.findByRole('dialog')).toHaveTextContent('Schritt 1 von 5')
  expect(screen.getByRole('dialog')).toHaveTextContent(
    'Willkommen bei PDF E-Rechnung',
  )
})
