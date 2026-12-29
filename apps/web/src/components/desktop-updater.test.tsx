import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopUpdater } from './desktop-updater'
import { setReviewOpen } from '@/lib/review-status'

const mocks = vi.hoisted(() => ({
  isTauri: vi.fn(),
  check: vi.fn(),
  relaunch: vi.fn(),
  onCloseRequested: vi.fn(),
  destroy: vi.fn(),
  unlisten: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: mocks.onCloseRequested,
    destroy: mocks.destroy,
  }),
}))
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: mocks.relaunch }))

function availableUpdate() {
  return {
    version: '1.2.3',
    download: vi.fn().mockResolvedValue(undefined),
    install: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  }
}

describe('desktop updater', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setReviewOpen(false)
    mocks.isTauri.mockReturnValue(true)
    mocks.onCloseRequested.mockResolvedValue(mocks.unlisten)
    mocks.destroy.mockResolvedValue(undefined)
    mocks.relaunch.mockResolvedValue(undefined)
  })

  it('does nothing in the browser or when checking fails', async () => {
    mocks.isTauri.mockReturnValue(false)
    const view = render(<DesktopUpdater />)
    expect(mocks.check).not.toHaveBeenCalled()
    view.unmount()
    mocks.isTauri.mockReturnValue(true)
    mocks.check.mockRejectedValue(new Error('offline'))
    render(<DesktopUpdater />)
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('stays silent when there is no update or download fails', async () => {
    mocks.check.mockResolvedValueOnce(null)
    const view = render(<DesktopUpdater />)
    await waitFor(() => expect(mocks.check).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    view.unmount()
    const update = availableUpdate()
    update.download.mockRejectedValue(new Error('invalid signature'))
    mocks.check.mockResolvedValueOnce(update)
    render(<DesktopUpdater />)
    await waitFor(() => expect(update.close).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('offers installation only after download and restarts on immediate install', async () => {
    const update = availableUpdate()
    mocks.check.mockResolvedValue(update)
    render(<DesktopUpdater />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Jetzt installieren' }),
    )
    await waitFor(() =>
      expect(update.install).toHaveBeenCalledWith({
        restartAfterInstall: true,
      }),
    )
    expect(update.download).toHaveBeenCalled()
    expect(mocks.relaunch).toHaveBeenCalled()
  })

  it('defers installation until close and still closes if installation fails', async () => {
    const update = availableUpdate()
    update.install.mockRejectedValue(new Error('installer failed'))
    mocks.check.mockResolvedValue(update)
    render(<DesktopUpdater />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Beim Schließen installieren',
      }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    expect(update.install).not.toHaveBeenCalled()
    const preventDefault = vi.fn()
    const call = mocks.onCloseRequested.mock.calls[0]
    if (!call) throw new Error('Close handler was not registered')
    const handler = call[0]
    handler({ preventDefault })
    handler({ preventDefault })
    await waitFor(() => expect(mocks.destroy).toHaveBeenCalledOnce())
    expect(preventDefault).toHaveBeenCalledTimes(2)
    expect(update.install).toHaveBeenCalledOnce()
    expect(update.install).toHaveBeenCalledWith({ restartAfterInstall: false })
  })

  it('shows an error when immediate installation fails', async () => {
    const update = availableUpdate()
    update.install.mockRejectedValue(new Error('failure'))
    mocks.check.mockResolvedValue(update)
    render(<DesktopUpdater />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Jetzt installieren' }),
    )
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(mocks.relaunch).not.toHaveBeenCalled()
  })

  it('disables installation if registering the close handler fails', async () => {
    const update = availableUpdate()
    mocks.check.mockResolvedValue(update)
    mocks.onCloseRequested.mockRejectedValue(new Error('listener failure'))
    render(<DesktopUpdater />)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Jetzt installieren' }),
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Später' })).toBeEnabled()
    expect(update.install).not.toHaveBeenCalled()
  })

  it('guards native close without an update and ignores repeated requests', async () => {
    setReviewOpen(true)
    mocks.check.mockResolvedValue(null)
    render(<DesktopUpdater />)
    await waitFor(() => expect(mocks.onCloseRequested).toHaveBeenCalledOnce())
    const call = mocks.onCloseRequested.mock.calls[0]
    if (!call) throw new Error('Close handler was not registered')
    const handler = call[0]
    const preventDefault = vi.fn()
    handler({ preventDefault })
    handler({ preventDefault })
    expect(await screen.findByText('Prüfung verlassen?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Zur Prüfung zurück' }))
    expect(mocks.destroy).not.toHaveBeenCalled()
    handler({ preventDefault })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Trotzdem schließen' }),
    )
    await waitFor(() => expect(mocks.destroy).toHaveBeenCalledOnce())
    expect(preventDefault).toHaveBeenCalledTimes(3)
  })

  it('keeps a deferred update after cancelling close', async () => {
    const update = availableUpdate()
    mocks.check.mockResolvedValue(update)
    setReviewOpen(true)
    render(<DesktopUpdater />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Beim Schließen installieren',
      }),
    )
    const call = mocks.onCloseRequested.mock.calls[0]
    if (!call) throw new Error('Close handler was not registered')
    const handler = call[0]
    handler({ preventDefault: vi.fn() })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Zur Prüfung zurück' }),
    )
    expect(update.install).not.toHaveBeenCalled()
    handler({ preventDefault: vi.fn() })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Trotzdem schließen' }),
    )
    await waitFor(() => expect(mocks.destroy).toHaveBeenCalledOnce())
    expect(update.install).toHaveBeenCalledOnce()
  })

  it('guards immediate installation and allows returning to review', async () => {
    const update = availableUpdate()
    mocks.check.mockResolvedValue(update)
    setReviewOpen(true)
    render(<DesktopUpdater />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Jetzt installieren' }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Zur Prüfung zurück' }),
    )
    expect(update.install).not.toHaveBeenCalled()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Jetzt installieren' }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Trotzdem installieren' }),
    )
    await waitFor(() => expect(update.install).toHaveBeenCalledOnce())
  })
})
