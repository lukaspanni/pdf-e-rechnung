import { isTauri } from '@tauri-apps/api/core'
import { createDesktopEInvoiceGenerator } from './desktop-einvoice-generator'
import { createHttpEInvoiceGenerator } from './http-einvoice-generator'

// Desktop mode must never fall back to HTTP, even if the Tauri bridge is unavailable.
export const eInvoiceGenerator =
  import.meta.env.MODE === 'desktop' || isTauri()
    ? createDesktopEInvoiceGenerator()
    : createHttpEInvoiceGenerator()
