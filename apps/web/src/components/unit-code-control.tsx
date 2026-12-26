import { useEffect, useState } from 'react'
import { unitCodeListHref, unitCodeOptions } from './unit-code-options'
import { Input } from '@/components/ui/input'

type UnitCodeControlProps = {
  id: string
  name: string
  label: string
  value: string
  onChange: (value: string) => void
  onFocus?: () => void
  invalid?: boolean
  describedBy?: string | undefined
  selected?: boolean
  needsReview?: boolean
  allowNone?: boolean
}

const customUnitCodeOption = '__custom_unit_code__'
const noStandardUnitOption = '__no_standard_unit__'

export function UnitCodeControl({
  id,
  name,
  label,
  value,
  onChange,
  onFocus,
  invalid,
  describedBy,
  selected,
  needsReview,
  allowNone = false,
}: UnitCodeControlProps) {
  const selectedUnitCode =
    unitCodeOptions.find((option) => option.code === value) ?? null
  const hasExistingCustomCode = Boolean(value && !selectedUnitCode)
  const [customUnitCodeSelected, setCustomUnitCodeSelected] = useState(false)

  useEffect(() => {
    if (selectedUnitCode) setCustomUnitCodeSelected(false)
  }, [selectedUnitCode])

  const showCustomUnitCode =
    !selectedUnitCode && (hasExistingCustomCode || customUnitCodeSelected)
  const selectValue = selectedUnitCode
    ? selectedUnitCode.code
    : showCustomUnitCode
      ? customUnitCodeOption
      : allowNone && !value
        ? noStandardUnitOption
        : ''
  const className = `h-8 w-full min-w-0 rounded-md border border-stone-300 bg-white px-2 text-sm font-normal text-stone-900 ${
    selected ? 'ring-2 ring-stone-600' : ''
  } ${needsReview ? 'border-amber-600' : ''}`

  return (
    <>
      <select
        id={id}
        name={name}
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={className}
        value={selectValue}
        onFocus={onFocus}
        onChange={(event) => {
          const nextCode = event.currentTarget.value
          if (nextCode === customUnitCodeOption) {
            setCustomUnitCodeSelected(true)
            if (selectedUnitCode) onChange('')
            return
          }
          setCustomUnitCodeSelected(false)
          onChange(nextCode === noStandardUnitOption ? '' : nextCode)
        }}
      >
        <option value="" disabled>
          Einheit auswählen …
        </option>
        {allowNone && (
          <option value={noStandardUnitOption}>Kein Standard</option>
        )}
        {unitCodeOptions.map((option) => (
          <option key={option.code} value={option.code}>
            {option.label} — {option.code}
          </option>
        ))}
        <option value={customUnitCodeOption}>Eigener Code …</option>
      </select>
      {showCustomUnitCode && (
        <>
          <Input
            id={`${id}-custom`}
            name={`${name}-custom`}
            aria-label={`${label} – eigener Code`}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            type="text"
            value={value}
            onFocus={onFocus}
            onChange={(event) => onChange(event.target.value)}
            className={className}
          />
          <span className="font-normal text-stone-500">
            Eigener UNECE-Einheitencode.{' '}
            <a
              className="underline hover:text-stone-900"
              href={unitCodeListHref}
              target="_blank"
              rel="noreferrer"
            >
              Einheitencodes nachschlagen
            </a>
          </span>
        </>
      )}
    </>
  )
}
