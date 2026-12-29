import { webcrypto } from 'node:crypto'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { createInvoiceDraft, sourcePdfIdentity } from '@app/invoice-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalDraftControls } from './-local-draft-controls'
import type { InvoiceDraft } from '@app/invoice-core'
import {
  LOCAL_DRAFT_KEY,
  discardLocalDraft,
  inspectLocalDraftSlot,
  saveLocalDraft,
} from '@/lib/local-draft'
import { saveExtractionSettings } from '@/lib/extraction-settings'

const pdf = new TextEncoder().encode('%PDF-recovery')

async function fixture(bytes = pdf) {
  const identity = await sourcePdfIdentity(bytes)
  if (!identity) throw new Error('Web Crypto unavailable')
  const draft = createInvoiceDraft()
  draft.documentIdentity = identity
  draft.sourcePdfIdentity = identity
  draft.number = { status: 'user-edited', value: 'INV-42' }
  const file = new File([bytes], 'invoice.pdf')
  Object.defineProperty(file, 'arrayBuffer', {
    configurable: true,
    value: () => Promise.resolve(bytes.buffer),
  })
  return { file, draft }
}

async function seed(draft: InvoiceDraft, bytes = pdf) {
  const snapshot = inspectLocalDraftSlot(localStorage)
  if (snapshot.kind !== 'ok') throw new Error('Storage unavailable')
  const result = await saveLocalDraft({
    storage: localStorage,
    enabled: true,
    pdf: bytes,
    draft,
    expectedSnapshot: snapshot.value,
  })
  expect(result.kind).toBe('ok')
}

function setup({
  file,
  draft,
  enabled = true,
  ready = true,
  isCurrent = () => true,
}: {
  file: File
  draft: InvoiceDraft
  enabled?: boolean
  ready?: boolean
  isCurrent?: (snapshot: InvoiceDraft | null) => boolean
}) {
  const onRestore = vi.fn((_draft: InvoiceDraft) => true)
  const view = render(
    <LocalDraftControls
      enabled={enabled}
      file={file}
      draft={draft}
      ready={ready}
      isCurrent={isCurrent}
      onRestore={onRestore}
    />,
  )
  return { onRestore, ...view }
}

describe('local draft controls', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    vi.stubGlobal('crypto', webcrypto)
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, {
        locks: {
          value: {
            request: (_name: string, callback: () => unknown) =>
              Promise.resolve(callback()),
          },
        },
      }),
    )
    expect(
      saveExtractionSettings({
        invoiceNumberPatterns: [],
        localDraftEnabled: true,
      }),
    ).toBeNull()
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('does not save while disabled or before extraction is ready', async () => {
    const { file, draft } = await fixture()
    const view = setup({ file, draft, enabled: false })
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
    view.rerender(
      <LocalDraftControls
        enabled
        file={file}
        draft={draft}
        ready={false}
        isCurrent={() => true}
        onRestore={() => true}
      />,
    )
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('automatically saves an empty slot after opt-in', async () => {
    const { file, draft } = await fixture()
    setup({ file, draft })
    await waitFor(
      () => expect(localStorage.getItem(LOCAL_DRAFT_KEY)).not.toBeNull(),
      { timeout: 2000 },
    )
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('fails closed when persisted consent cannot be parsed', async () => {
    const { file, draft } = await fixture()
    localStorage.setItem('pdf-e-rechnung.settings.v3', '{invalid')
    setup({ file, draft })
    expect(await screen.findByRole('status')).toHaveTextContent(
      'nicht verfügbar',
    )
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
  })

  it('waits for a recovery decision before writing a matching slot', async () => {
    const { file, draft } = await fixture()
    await seed(draft)
    const original = localStorage.getItem(LOCAL_DRAFT_KEY)
    const current = {
      ...draft,
      number: { status: 'user-edited' as const, value: 'NEW' },
    }
    const { onRestore } = setup({ file, draft: current })
    await screen.findByRole('region')
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBe(original)
    fireEvent.click(screen.getByRole('button', { name: 'Wiederherstellen' }))
    expect(onRestore).toHaveBeenCalledOnce()
    expect(onRestore.mock.calls[0]?.[0].number.value).toBe('INV-42')
  })

  it('warns that current work is not saved when another PDF occupies the slot', async () => {
    const other = await fixture(new TextEncoder().encode('%PDF-other'))
    await seed(other.draft, new TextEncoder().encode('%PDF-other'))
    const original = localStorage.getItem(LOCAL_DRAFT_KEY)
    const { file, draft } = await fixture()
    setup({ file, draft })
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Ihre aktuelle Bearbeitung wird nicht lokal gespeichert',
    )
    expect(screen.getByRole('status')).toHaveTextContent('Einstellungen')
    await new Promise((resolve) => setTimeout(resolve, 800))
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBe(original)
    expect(screen.queryByRole('region')).toBeNull()
    const snapshot = inspectLocalDraftSlot(localStorage)
    if (snapshot.kind !== 'ok') throw new Error('Storage unavailable')
    expect((await discardLocalDraft(localStorage, snapshot.value)).kind).toBe(
      'ok',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Erneut prüfen' }))
    await waitFor(
      () => expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toContain('INV-42'),
      { timeout: 2000 },
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('rejects a stale recovery decision after another tab changes the slot', async () => {
    const { file, draft } = await fixture()
    await seed(draft)
    const { onRestore } = setup({ file, draft })
    await screen.findByRole('region')
    localStorage.setItem(LOCAL_DRAFT_KEY, 'changed')
    fireEvent.click(screen.getByRole('button', { name: 'Wiederherstellen' }))
    expect(onRestore).not.toHaveBeenCalled()
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBe('changed')
    expect(screen.getByRole('status')).toHaveTextContent('hat sich geändert')
  })

  it('does not save after the setting is disabled during an in-flight save', async () => {
    const { file, draft } = await fixture()
    let calls = 0
    let finish: (value: ArrayBuffer) => void = () => {}
    Object.defineProperty(file, 'arrayBuffer', {
      value: () => {
        calls += 1
        if (calls === 1) return Promise.resolve(pdf.buffer)
        return new Promise<ArrayBuffer>((resolve) => {
          finish = resolve
        })
      },
    })
    const view = setup({ file, draft })
    await waitFor(() => expect(calls).toBe(2), { timeout: 2000 })
    view.rerender(
      <LocalDraftControls
        enabled={false}
        file={file}
        draft={draft}
        ready
        isCurrent={() => true}
        onRestore={() => true}
      />,
    )
    finish(pdf.buffer)
    await waitFor(() =>
      expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBeNull(),
    )
  })

  it('checks persisted consent after acquiring the lock, even before a storage event', async () => {
    const { file, draft } = await fixture()
    let calls = 0
    let release: () => void = () => {}
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, {
        locks: {
          value: {
            request: (_name: string, callback: () => unknown) => {
              calls += 1
              if (calls === 1) return Promise.resolve(callback())
              return new Promise((resolve, reject) => {
                release = () =>
                  void Promise.resolve().then(callback).then(resolve, reject)
              })
            },
          },
        },
      }),
    )
    setup({ file, draft })
    await waitFor(() => expect(calls).toBe(2), { timeout: 2000 })
    expect(
      saveExtractionSettings({
        invoiceNumberPatterns: [],
        localDraftEnabled: false,
      }),
    ).toBeNull()
    release()
    expect(await screen.findByRole('status')).toHaveTextContent(
      'konnte nicht gespeichert werden',
    )
    expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toBeNull()
    expect(localStorage.getItem(`${LOCAL_DRAFT_KEY}:revision`)).toBeNull()
  })

  it('retries newer edits when an older save fails late', async () => {
    const { file, draft } = await fixture()
    let calls = 0
    let rejectOldSave: (reason: Error) => void = () => {}
    Object.defineProperty(file, 'arrayBuffer', {
      value: () => {
        calls += 1
        if (calls !== 2) return Promise.resolve(pdf.buffer)
        return new Promise<ArrayBuffer>((_resolve, reject) => {
          rejectOldSave = reject
        })
      },
    })
    let current = draft
    const isCurrent = (snapshot: InvoiceDraft | null) => snapshot === current
    const view = setup({ file, draft, isCurrent })
    await waitFor(() => expect(calls).toBe(2), { timeout: 2000 })
    current = {
      ...draft,
      number: { status: 'user-edited', value: 'NEW' },
    }
    view.rerender(
      <LocalDraftControls
        enabled
        file={file}
        draft={current}
        ready
        isCurrent={isCurrent}
        onRestore={() => true}
      />,
    )
    rejectOldSave(new Error('old read failed'))
    await waitFor(
      () => expect(localStorage.getItem(LOCAL_DRAFT_KEY)).toContain('NEW'),
      { timeout: 2000 },
    )
    expect(screen.queryByRole('status')).toBeNull()
  })
})
