// One alert per price: when any page tries to add an alert at a price that
// already has one on that ticker, the backend answers 409 and api/client.ts
// raises 'alert-duplicate' - this shows it as a pop-up. Mounted once in App.
import { useEffect } from 'react'
import { useConfirm } from '../ui/ConfirmDialog'

export function DuplicateAlertNotice() {
  const confirm = useConfirm()
  useEffect(() => {
    const on = (e: Event) =>
      void confirm({
        title: 'Alert Already Set',
        message: (e as CustomEvent<string>).detail,
        confirmLabel: 'OK',
        cancelLabel: null,
      })
    window.addEventListener('alert-duplicate', on)
    return () => window.removeEventListener('alert-duplicate', on)
  }, [confirm])
  return null
}
