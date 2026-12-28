import { Outlet, createRootRoute } from '@tanstack/react-router'
import { Toaster } from '@/components/ui/sonner'

function RootLayout() {
  return (
    <>
      <Outlet />
      <Toaster />
    </>
  )
}

export const Route = createRootRoute({
  component: RootLayout,
})
