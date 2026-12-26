import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { RecipientLegacyControls } from './recipient-legacy-controls'

const first = {
  id: 'one',
  name: 'Fiktiv GmbH',
  street: 'Musterweg 1',
  postalCode: '12345',
  city: 'Musterstadt',
  countryCode: 'DE',
}
const second = { ...first, id: 'two', name: 'Zweite GmbH' }

describe('legacy recipient recovery', () => {
  it('requires explicit selection and imports only selected records', async () => {
    const user = userEvent.setup()
    const onImport = vi.fn().mockResolvedValue(true)
    render(
      <RecipientLegacyControls
        legacy={{ kind: 'available', revision: 3, recipients: [first, second] }}
        changed={false}
        available
        onImport={onImport}
      />,
    )
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked()
    expect(
      screen.getByRole('button', {
        name: /Ausgewählte alte Einträge importieren/,
      }),
    ).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /Zweite GmbH/ }))
    expect(onImport).not.toHaveBeenCalled()
    await user.click(
      screen.getByRole('button', {
        name: /Ausgewählte alte Einträge importieren/,
      }),
    )
    expect(onImport).toHaveBeenCalledWith(['two'], 3)
  })

  it('does not offer an unsafe legacy deletion and explains manual removal', () => {
    render(
      <RecipientLegacyControls
        legacy={{ kind: 'available', revision: 3, recipients: [first] }}
        changed={false}
        available
        onImport={() => Promise.resolve(true)}
      />,
    )
    expect(
      screen.getByText(/Diese App löscht die alte Kopie nicht/),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Alte Kopie löschen/ }),
    ).not.toBeInTheDocument()
  })
})
