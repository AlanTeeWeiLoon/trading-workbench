/* Phone push notifications (Web Push). The backend (services/push_service.py)
 * watches your names and sends; this file only turns it on or off for THIS
 * device. Needs a secure context and the service worker, so it works on the
 * HTTPS URL (`tailscale serve`) and the Home Screen app, not on dev :5173.
 * On iOS (16.4+) only the Home Screen app can receive pushes, not Safari. */
import { getPushKey, getPushStatus, pushSubscribe, pushTest, pushUnsubscribe } from '../api/client'

export type PushSupport = 'ok' | 'insecure' | 'no-sw' | 'ios-browser' | 'unsupported'

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported'
  if (!window.isSecureContext) return 'insecure'
  if (!('serviceWorker' in navigator)) return 'no-sw'
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone
  if (!('PushManager' in window) || !('Notification' in window)) return ios && !standalone ? 'ios-browser' : 'unsupported'
  return 'ok'
}

const fromB64 = (s: string) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) throw new Error('The offline app (service worker) is not installed here. Open the HTTPS URL once, then try again.')
  return navigator.serviceWorker.ready
}

/** This device's current subscription, if any (and whether the server has it). */
export async function currentPush(): Promise<{ endpoint: string; onServer: boolean; kinds: string[] } | null> {
  if (pushSupport() !== 'ok') return null
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return null
  const st = await getPushStatus(sub.endpoint).catch(() => null)
  return { endpoint: sub.endpoint, onServer: !!st?.subscribed, kinds: st?.kinds ?? [] }
}

/** Ask permission, subscribe, and register with the backend. */
export async function enablePush(kinds: string[]): Promise<string> {
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Notifications are blocked for this app. Allow them in the phone settings, then try again.')
  const reg = await registration()
  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    const { key } = await getPushKey()
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(key) })
  }
  await pushSubscribe(sub.toJSON(), kinds)
  return sub.endpoint
}

/** Update which kinds this device gets (no-op when it isn't subscribed). */
export async function updatePushKinds(kinds: string[]): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) await pushSubscribe(sub.toJSON(), kinds)
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await pushUnsubscribe(sub.endpoint).catch(() => undefined)
  await sub.unsubscribe()
}

export async function testPush(endpoint: string): Promise<boolean> {
  return (await pushTest(endpoint)).ok
}
