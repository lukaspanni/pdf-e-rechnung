import { Toaster as Sonner } from 'sonner'

function Toaster() {
  return (
    <Sonner
      theme="light"
      position="bottom-right"
      closeButton
      toastOptions={{ closeButtonAriaLabel: 'Fehlermeldung schließen' }}
      customAriaLabel="Benachrichtigungen"
      containerAriaLabel="Benachrichtigungen"
    />
  )
}

export { Toaster }
