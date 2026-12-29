import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { relaunch } from '@tauri-apps/plugin-process'
import { check } from '@tauri-apps/plugin-updater'
import { toast } from 'sonner'
import type { Update } from '@tauri-apps/plugin-updater'
import { isReviewOpen } from '@/lib/review-status'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

type Action = 'close' | 'install'
type ListenerStatus = 'pending' | 'ready' | 'failed'

export function DesktopUpdater() {
  const [update, setUpdate] = useState<Update | null>(null)
  const [deferred, setDeferred] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [listener, setListener] = useState<ListenerStatus>('pending')
  const [confirmation, setConfirmation] = useState<Action | null>(null)
  const deferredUpdate = useRef<Update | null>(null)
  const actionInProgress = useRef(false)
  const confirmationPending = useRef(false)

  useEffect(() => {
    if (!isTauri()) return
    let active = true
    let unlisten: (() => void) | undefined
    const window = getCurrentWindow()
    void window
      .onCloseRequested((event) => {
        event.preventDefault()
        if (actionInProgress.current || confirmationPending.current) return
        if (isReviewOpen()) {
          confirmationPending.current = true
          setConfirmation('close')
        } else {
          void closeWindow()
        }
      })
      .then((stop) => {
        if (!active) stop()
        else {
          unlisten = stop
          setListener('ready')
        }
      })
      .catch(() => {
        if (!active) return
        setListener('failed')
        toast.error(
          'Der Schutz beim Schließen konnte nicht aktiviert werden. Bitte sichern Sie Ihre Prüfung vor dem Schließen.',
        )
      })
    return () => {
      active = false
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    if (!isTauri()) return
    const lifecycle = { active: true }
    let candidate: Update | null = null
    void (async () => {
      try {
        candidate = await check({ timeout: 15000 })
        if (!candidate) return
        await candidate.download(undefined, { timeout: 300000 })
        if (lifecycle.active) setUpdate(candidate)
        else await candidate.close()
      } catch {
        await candidate?.close().catch(() => {})
      }
    })()
    return () => {
      lifecycle.active = false
      if (candidate) void candidate.close().catch(() => {})
    }
  }, [])

  async function closeWindow() {
    if (actionInProgress.current) return
    actionInProgress.current = true
    try {
      try {
        await deferredUpdate.current?.install({ restartAfterInstall: false })
      } catch {
        // Closing remains possible even when the update cannot be installed.
      }
      await getCurrentWindow().destroy()
    } catch {
      actionInProgress.current = false
      toast.error('Das Fenster konnte nicht geschlossen werden.')
    }
  }

  async function installNow() {
    if (!update || actionInProgress.current || listener !== 'ready') return
    actionInProgress.current = true
    setBusy(true)
    setError(false)
    try {
      await update.install({ restartAfterInstall: true })
    } catch {
      actionInProgress.current = false
      setBusy(false)
      setError(true)
      return
    }
    try {
      await relaunch()
    } catch {
      actionInProgress.current = false
      setBusy(false)
      setUpdate(null)
      toast.error('Update installiert. Bitte starten Sie die App manuell neu.')
    }
  }

  function requestInstall() {
    if (isReviewOpen()) {
      confirmationPending.current = true
      setConfirmation('install')
    } else void installNow()
  }

  function finishConfirmation(confirmed: boolean) {
    const action = confirmation
    confirmationPending.current = false
    setConfirmation(null)
    if (!confirmed) return
    if (action === 'close') void closeWindow()
    if (action === 'install') void installNow()
  }

  return (
    <>
      {update && !deferred && !confirmation && (
        <Dialog open>
          <DialogContent
            onEscapeKeyDown={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => event.preventDefault()}
            hideClose
          >
            <DialogHeader>
              <DialogTitle>Update {update.version} verfügbar</DialogTitle>
              <DialogDescription>
                Das Update wurde heruntergeladen. Beim Installieren wird die App
                geschlossen; nicht gespeicherte Änderungen gehen verloren.
              </DialogDescription>
            </DialogHeader>
            {(error || listener === 'failed') && (
              <p role="alert" className="text-sm text-red-700">
                {listener === 'failed'
                  ? 'Der Schutz beim Schließen ist nicht verfügbar. Bitte sichern Sie Ihre Prüfung und starten Sie die App neu.'
                  : 'Das Update konnte nicht installiert werden. Bitte versuchen Sie es erneut.'}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  deferredUpdate.current = listener === 'ready' ? update : null
                  setDeferred(true)
                }}
              >
                {listener === 'ready'
                  ? 'Beim Schließen installieren'
                  : 'Später'}
              </Button>
              <Button
                disabled={busy || listener !== 'ready'}
                onClick={requestInstall}
              >
                Jetzt installieren
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {confirmation && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) finishConfirmation(false)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Prüfung verlassen?</DialogTitle>
              <DialogDescription>
                Eine Prüfung ist geöffnet. Nicht gespeicherte Änderungen können
                verloren gehen. Möchten Sie fortfahren?
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => finishConfirmation(false)}
              >
                Zur Prüfung zurück
              </Button>
              <Button onClick={() => finishConfirmation(true)}>
                {confirmation === 'close'
                  ? 'Trotzdem schließen'
                  : 'Trotzdem installieren'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
