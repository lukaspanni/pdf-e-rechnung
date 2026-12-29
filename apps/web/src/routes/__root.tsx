import { Outlet, createRootRoute } from '@tanstack/react-router'
import { Toaster } from '@/components/ui/sonner'
import { DesktopUpdater } from '@/components/desktop-updater'

function RootLayout() {
  return (
    <>
      <Outlet />
      <DesktopUpdater />
      <Toaster />
    </>
  )
}

export const Route = createRootRoute({
  component: RootLayout,
})
