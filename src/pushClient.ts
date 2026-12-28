// Подписка на Web Push (PWA и браузер): когда вход по почте включён (есть воркер)
// и браузер разрешил уведомления, подписываем это устройство — воркер присылает
// уведомления о задачах и встречах, даже когда приложение закрыто.

import { getCachedAuthApi, getSession } from './config'
import { fetchWithTimeout } from './net'

const LS_KEY = 'tt.pushEndpoint'

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** Это устройство подписано на push — системные уведомления присылает сервер */
export function isPushActive(): boolean {
  return pushSupported() && !!localStorage.getItem(LS_KEY) && Notification.permission === 'granted'
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4))
  return Uint8Array.from(s, (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const k = sub.options.applicationServerKey
  if (!k) return false
  const a = new Uint8Array(k)
  return a.length === key.length && a.every((b, i) => b === key[i])
}

/** Устройство может получать push: вошли по почте и браузер это умеет */
export function canUsePush(): boolean {
  return pushSupported() && !!getCachedAuthApi() && !!getSession()
}

/** Подписать устройство (тихо ничего не делает, если push недоступен) */
export async function ensurePushSubscription(): Promise<boolean> {
  const api = getCachedAuthApi()
  const session = getSession()
  if (!api || !session || !pushSupported() || Notification.permission !== 'granted') return false
  try {
    const reg = await navigator.serviceWorker.ready
    const res = await fetchWithTimeout(`${api}/push/key`)
    if (!res.ok) return false
    const { key } = (await res.json()) as { key?: string }
    if (!key) return false
    const appKey = keyBytes(key)
    let sub = await reg.pushManager.getSubscription()
    if (sub && !sameKey(sub, appKey)) {
      await sub.unsubscribe().catch(() => {})
      sub = null
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey })
    const r = await fetchWithTimeout(`${api}/push/subscribe`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    })
    if (!r.ok) return false
    localStorage.setItem(LS_KEY, sub.endpoint)
    return true
  } catch {
    return false
  }
}

/** Отписать устройство (выход из аккаунта или уведомления выключены) */
export async function dropPushSubscription(): Promise<void> {
  const endpoint = localStorage.getItem(LS_KEY)
  localStorage.removeItem(LS_KEY)
  // До первого await: при выходе сессию стирают сразу после вызова
  const api = getCachedAuthApi()
  const session = getSession()
  if (!pushSupported()) return
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    if (api && session && (sub || endpoint)) {
      await fetchWithTimeout(`${api}/push/unsubscribe`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub?.endpoint ?? endpoint }),
      }).catch(() => {})
    }
    await sub?.unsubscribe()
  } catch {
    /* не важно */
  }
}
