import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { relaunch } from '@tauri-apps/plugin-process'
import { check } from '@tauri-apps/plugin-updater'
import { toast } from 'sonner'
import type { Update } from '@tauri-apps/plugin-updater'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function DesktopUpdater() {
  const [update, setUpdate] = useState<Update | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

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

  async function installNow() {
    if (!update || busy) return
    setBusy(true)
    setError(false)
    try {
      await update.install({ restartAfterInstall: true })
    } catch {
      setBusy(false)
      setError(true)
      return
    }
    try {
      await relaunch()
    } catch {
      setUpdate(null)
      toast.error('Update installiert. Bitte starten Sie die App manuell neu.')
    }
  }

  async function installOnClose() {
    if (!update || busy) return
    setBusy(true)
    setError(false)
    try {
      const window = getCurrentWindow()
      let installing = false
      const unlisten = await window.onCloseRequested((event) => {
        event.preventDefault()
        if (installing) return
        installing = true
        void (async () => {
          try {
            await update.install({ restartAfterInstall: false })
          } catch {
            // Closing remains possible even when the update cannot be installed.
          } finally {
            unlisten()
            await window.destroy()
          }
        })()
      })
      setUpdate(null)
    } catch {
      setBusy(false)
      setError(true)
    }
  }

  if (!update) return null
  return (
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
        {error && (
          <p role="alert" className="text-sm text-red-700">
            Das Update konnte nicht vorbereitet oder installiert werden. Bitte
            versuchen Sie es erneut.
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void installOnClose()}
          >
            Beim Schließen installieren
          </Button>
          <Button disabled={busy} onClick={() => void installNow()}>
            Jetzt installieren
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
