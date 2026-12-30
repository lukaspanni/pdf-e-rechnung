import {
  clearExportReviews,
  localInvoiceDraftV1Schema,
  localInvoiceDraftV2Schema,
  sourcePdfIdentity,
} from '@app/invoice-core'
import { DRAFT_LOCK_NAME } from './extraction-settings'
import type { InvoiceDraft } from '@app/invoice-core'

/** One local slot. Data is not encrypted. */
export const LOCAL_DRAFT_KEY = DRAFT_LOCK_NAME
export const LOCAL_DRAFT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const MAX_LENGTH = 5_000_000
const REVISION_KEY = `${LOCAL_DRAFT_KEY}:revision`
type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Options = { storage: StoragePort; enabled: boolean; pdf: Uint8Array }
/** Opaque slot snapshot; contains sensitive invoice data. Do not log or persist it. */
export type LocalDraftSnapshot = {
  data: string | null
  revision: string | null
}
const writeVersions = new WeakMap<StoragePort, number>()

function nextWriteVersion(storage: StoragePort): number {
  const version = (writeVersions.get(storage) ?? 0) + 1
  writeVersions.set(storage, version)
  return version
}

export type LocalDraftResult<T> =
  | { kind: 'ok'; value: T }
  | {
      kind:
        | 'disabled'
        | 'invalid'
        | 'not-found'
        | 'different-pdf'
        | 'unavailable'
        | 'superseded'
    }

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function withSlotLock<T>(
  action: () => LocalDraftResult<T>,
): Promise<LocalDraftResult<T>> {
  try {
    // Older browsers and insecure contexts do not expose Web Locks.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (typeof navigator === 'undefined' || !navigator.locks)
      return { kind: 'unavailable' }
    return await navigator.locks.request(LOCAL_DRAFT_KEY, action)
  } catch {
    return { kind: 'unavailable' }
  }
}

/** Capture before editing; pass this snapshot to save/discard to detect stale tabs. */
export function inspectLocalDraftSlot(
  storage: StoragePort,
): LocalDraftResult<LocalDraftSnapshot> {
  try {
    return { kind: 'ok', value: slotSnapshot(storage) }
  } catch {
    return { kind: 'unavailable' }
  }
}

function slotSnapshot(storage: StoragePort): LocalDraftSnapshot {
  return {
    revision: storage.getItem(REVISION_KEY),
    data: storage.getItem(LOCAL_DRAFT_KEY),
  }
}

function snapshotMatches(
  left: LocalDraftSnapshot,
  right: LocalDraftSnapshot,
): boolean {
  return left.data === right.data && left.revision === right.revision
}

function advanceRevision(storage: StoragePort): void {
  storage.setItem(REVISION_KEY, crypto.randomUUID())
}

/**
 * Explicit opt-in is required for every save/read. Includes sensitive PDF-derived
 * text and invoice data, but never the PDF bytes. Caller must disclose this.
 */
export async function saveLocalDraft(
  options: Options & {
    draft: InvoiceDraft
    expectedSnapshot: LocalDraftSnapshot
  },
): Promise<LocalDraftResult<LocalDraftSnapshot>> {
  if (!options.enabled) return { kind: 'disabled' }
  const version = nextWriteVersion(options.storage)
  let serialized: string
  let pdf: Uint8Array
  try {
    pdf = Uint8Array.from(options.pdf)
    const parsed = localInvoiceDraftV2Schema.safeParse(
      clearExportReviews(options.draft),
    )
    if (!parsed.success) return { kind: 'invalid' }
    serialized = JSON.stringify(parsed.data)
  } catch {
    return { kind: 'invalid' }
  }
  if (!serialized || serialized.length > MAX_LENGTH) return { kind: 'invalid' }
  let raw: unknown
  try {
    raw = JSON.parse(serialized)
  } catch {
    return { kind: 'invalid' }
  }
  const parsed = localInvoiceDraftV2Schema.safeParse(raw)
  if (!parsed.success) return { kind: 'invalid' }
  try {
    const identity = await sourcePdfIdentity(pdf)
    if (
      !identity ||
      parsed.data.documentIdentity !== identity ||
      parsed.data.sourcePdfIdentity !== identity
    )
      return { kind: 'invalid' }
    return await withSlotLock(() => {
      if (
        writeVersions.get(options.storage) !== version ||
        !snapshotMatches(
          slotSnapshot(options.storage),
          options.expectedSnapshot,
        )
      )
        return { kind: 'superseded' }
      if (options.expectedSnapshot.data !== null) {
        const existing = parseRecord(options.expectedSnapshot.data)
        if (!existing) return { kind: 'invalid' }
        if (existing.identity !== identity) return { kind: 'different-pdf' }
      }
      const data = JSON.stringify({
        version: 2,
        identity,
        savedAt: Date.now(),
        writeId: crypto.randomUUID(),
        draft: parsed.data,
      })
      if (data.length > MAX_LENGTH) return { kind: 'invalid' }
      advanceRevision(options.storage)
      options.storage.setItem(LOCAL_DRAFT_KEY, data)
      return { kind: 'ok', value: slotSnapshot(options.storage) }
    })
  } catch {
    return { kind: 'unavailable' }
  }
}

function parseRecord(
  data: string,
): { identity: string; savedAt: number; draft: InvoiceDraft } | undefined {
  if (data.length > MAX_LENGTH) return undefined
  let record: unknown
  try {
    record = JSON.parse(data)
  } catch {
    return undefined
  }
  if (
    !isRecord(record) ||
    (Object.keys(record).length !== 4 && Object.keys(record).length !== 5) ||
    (Object.keys(record).length === 5 &&
      (typeof record['writeId'] !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
          record['writeId'],
        ))) ||
    (record['version'] !== 1 && record['version'] !== 2) ||
    typeof record['identity'] !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(record['identity']) ||
    typeof record['savedAt'] !== 'number' ||
    !Number.isSafeInteger(record['savedAt']) ||
    record['savedAt'] < 0 ||
    record['savedAt'] > Date.now()
  )
    return undefined
  const parsed = (
    record['version'] === 1
      ? localInvoiceDraftV1Schema
      : localInvoiceDraftV2Schema
  ).safeParse(record['draft'])
  if (
    !parsed.success ||
    parsed.data.documentIdentity !== record['identity'] ||
    parsed.data.sourcePdfIdentity !== record['identity']
  )
    return undefined
  // JSON cannot contain undefined; Zod's optional output type includes it.
  const draft = parsed.data as InvoiceDraft
  if (record['version'] === 1) {
    // V1 did not record recipient-change review state. Never treat its absence
    // as proof that the saved buyer values were confirmed for this identity.
    for (const key of [
      'name',
      'street',
      'postalCode',
      'city',
      'countryCode',
      'vatId',
    ] as const) {
      const field = draft.buyer[key]
      if (field?.value) field.reviewRequired = true
    }
  }
  return {
    identity: record['identity'],
    savedAt: record['savedAt'],
    draft,
  }
}

/**
 * Hashes the selected PDF, then validates the entire persisted draft. No other
 * invoice can be recovered by filename or extracted text alone. The hash is not
 * an authenticity check; local data is writable by other same-origin scripts.
 */
export async function readLocalDraft(
  options: Options,
): Promise<
  LocalDraftResult<{ draft: InvoiceDraft; snapshot: LocalDraftSnapshot }>
> {
  if (!options.enabled) return { kind: 'disabled' }
  try {
    const pdf = Uint8Array.from(options.pdf)
    const identity = await sourcePdfIdentity(pdf)
    if (!identity) return { kind: 'invalid' }
    return await withSlotLock(() => {
      const snapshot = slotSnapshot(options.storage)
      const data = snapshot.data
      if (data === null) return { kind: 'not-found' }
      const record = parseRecord(data)
      if (!record) return { kind: 'invalid' }
      if (Date.now() - record.savedAt > LOCAL_DRAFT_RETENTION_MS) {
        advanceRevision(options.storage)
        options.storage.removeItem(LOCAL_DRAFT_KEY)
        return { kind: 'not-found' }
      }
      if (record.identity !== identity) return { kind: 'different-pdf' }
      return {
        kind: 'ok',
        value: { draft: clearExportReviews(record.draft), snapshot },
      }
    })
  } catch {
    return { kind: 'unavailable' }
  }
}

/** Discard remains available after consent is withdrawn. */
export async function discardLocalDraft(
  storage: StoragePort,
  expectedSnapshot: LocalDraftSnapshot,
): Promise<LocalDraftResult<null>> {
  nextWriteVersion(storage)
  return withSlotLock(() => {
    if (!snapshotMatches(slotSnapshot(storage), expectedSnapshot))
      return { kind: 'superseded' }
    advanceRevision(storage)
    storage.removeItem(LOCAL_DRAFT_KEY)
    return { kind: 'ok', value: null }
  })
}
