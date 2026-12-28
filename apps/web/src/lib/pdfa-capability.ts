import { invoke, isTauri } from '@tauri-apps/api/core'

export type PdfaCapability =
  | { kind: 'web' }
  | { kind: 'enabled' }
  | { kind: 'disabled' }
  | { kind: 'unknown' }

export async function readPdfaCapability(): Promise<PdfaCapability> {
  try {
    if (!isTauri()) return { kind: 'web' }
    const result: unknown = await invoke<unknown>('pdfa_validation_available')
    if (typeof result !== 'boolean') return { kind: 'unknown' }
    return result ? { kind: 'enabled' } : { kind: 'disabled' }
  } catch {
    return { kind: 'unknown' }
  }
}

export function effectiveSkipPdfaValidation(
  capability: PdfaCapability,
  savedPreference: boolean | undefined,
): boolean {
  if (capability.kind === 'disabled') return true
  return savedPreference ?? true
}
