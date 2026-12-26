import { useState } from 'react'
import { Input } from '@/components/ui/input'

type Props = Omit<React.ComponentProps<'input'>, 'type' | 'value'> & {
  value: string | number
  inputMode?: 'decimal' | 'numeric'
  type?: 'number' | 'text'
}

export function DecimalInput({
  value,
  inputMode = 'decimal',
  type = 'text',
  onChange,
  onFocus,
  onBlur,
  ...props
}: Props) {
  const [editingValue, setEditingValue] = useState<string | null>(null)
  const displayValue =
    type === 'number' ? String(value) : String(value).replace('.', ',')

  return (
    <Input
      {...props}
      type={type}
      inputMode={inputMode}
      value={editingValue ?? displayValue}
      onFocus={(event) => {
        onFocus?.(event)
      }}
      onChange={(event) => {
        setEditingValue(event.currentTarget.value)
        onChange?.(event)
      }}
      onBlur={(event) => {
        setEditingValue(null)
        onBlur?.(event)
      }}
    />
  )
}
