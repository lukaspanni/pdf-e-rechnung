import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  effectiveSkipPdfaValidation,
  readPdfaCapability,
} from './pdfa-capability'

const { invoke, isTauri } = vi.hoisted(() => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }))

describe('PDF/A desktop capability', () => {
  beforeEach(() => {
    invoke.mockReset()
    isTauri.mockReturnValue(true)
  })

  it('uses the Tauri runtime capability rather than a build-mode flag', async () => {
    invoke.mockResolvedValue(true)

    await expect(readPdfaCapability()).resolves.toEqual({ kind: 'enabled' })
    expect(invoke).toHaveBeenCalledWith('pdfa_validation_available')
  })

  it('keeps web mode independent of the desktop capability command', async () => {
    isTauri.mockReturnValue(false)

    await expect(readPdfaCapability()).resolves.toEqual({ kind: 'web' })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('treats a definitive false result as disabled', async () => {
    invoke.mockResolvedValue(false)

    await expect(readPdfaCapability()).resolves.toEqual({ kind: 'disabled' })
  })

  it.each([undefined, null, 'false', 0, {}])(
    'keeps malformed capability response %s unknown',
    async (response) => {
      invoke.mockResolvedValue(response)

      await expect(readPdfaCapability()).resolves.toEqual({ kind: 'unknown' })
    },
  )

  it('keeps command failures unknown', async () => {
    invoke.mockRejectedValue(new Error('bridge unavailable'))

    await expect(readPdfaCapability()).resolves.toEqual({ kind: 'unknown' })
  })

  it('keeps runtime detection failures unknown', async () => {
    isTauri.mockImplementation(() => {
      throw new Error('runtime unavailable')
    })

    await expect(readPdfaCapability()).resolves.toEqual({ kind: 'unknown' })
    expect(invoke).not.toHaveBeenCalled()
  })
})

describe('effective PDF/A skip preference', () => {
  it('forces skip only for a definitively disabled bundle', () => {
    expect(effectiveSkipPdfaValidation({ kind: 'disabled' }, false)).toBe(true)
  })

  it.each([{ kind: 'enabled' }, { kind: 'unknown' }, { kind: 'web' }] as const)(
    'preserves a saved request to validate for capability %s',
    (capability) => {
      expect(effectiveSkipPdfaValidation(capability, false)).toBe(false)
    },
  )

  it('keeps the existing skip default when no preference exists', () => {
    expect(effectiveSkipPdfaValidation({ kind: 'unknown' }, undefined)).toBe(
      true,
    )
  })
})
