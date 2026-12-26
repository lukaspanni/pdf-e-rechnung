import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DecimalInput } from './decimal-input'

describe('DecimalInput', () => {
  it('localizes the displayed decimal without changing the raw edit state', () => {
    const onChange = vi.fn()
    render(
      <DecimalInput aria-label="Menge" value={1.125} onChange={onChange} />,
    )
    const input = screen.getByLabelText('Menge')

    expect(input).toHaveValue('1,125')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '1.250' } })
    expect(input).toHaveValue('1.250')
    expect(onChange).toHaveBeenCalledOnce()
    fireEvent.blur(input)
    expect(input).toHaveValue('1,125')
  })

  it('keeps fixed monetary precision and leaves native number inputs to the browser', () => {
    const { rerender } = render(
      <DecimalInput aria-label="Betrag" value="210.08" />,
    )
    expect(screen.getByLabelText('Betrag')).toHaveValue('210,08')

    rerender(<DecimalInput aria-label="Tage" type="number" value={1.5} />)
    expect(screen.getByLabelText('Tage')).toHaveValue(1.5)
  })
})
