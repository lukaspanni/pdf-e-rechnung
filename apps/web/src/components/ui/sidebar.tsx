// Non-collapsible sidebar primitives adapted from shadcn/ui's sidebar.
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

function Sidebar({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar"
      className={cn('flex flex-col bg-stone-100 text-stone-950', className)}
      {...props}
    />
  )
}

function SidebarContent({ className, ...props }: ComponentProps<'nav'>) {
  return (
    <nav
      data-slot="sidebar-content"
      className={cn('min-h-0 overflow-auto', className)}
      {...props}
    />
  )
}

function SidebarMenu({ className, ...props }: ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu"
      className={cn('flex w-full min-w-0 flex-col gap-1', className)}
      {...props}
    />
  )
}

function SidebarMenuItem({ className, ...props }: ComponentProps<'li'>) {
  return (
    <li
      data-slot="sidebar-menu-item"
      className={cn('relative', className)}
      {...props}
    />
  )
}

function SidebarMenuButton({
  isActive = false,
  className,
  ...props
}: ComponentProps<'button'> & { isActive?: boolean }) {
  return (
    <button
      data-slot="sidebar-menu-button"
      data-active={isActive}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-md p-2 text-left text-sm outline-none hover:bg-stone-200 focus-visible:ring-2 focus-visible:ring-stone-700 data-[active=true]:bg-stone-200 data-[active=true]:font-medium',
        className,
      )}
      {...props}
    />
  )
}

export {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
}
