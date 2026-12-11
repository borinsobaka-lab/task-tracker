// Новые уведомления (по времени создания), пока приложение открыто: на экране — всплывающая плашка в
// интерфейсе, в фоне — системное уведомление (браузер или Android-оболочка).
// Если устройство подписано на push, системные уведомления присылает сервер —
// тогда здесь их не дублируем. Что уже показано, помним на устройстве.

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useBoard } from '../../store'
import type { AppNotification, ID } from '../../types'
import { getNotifyOn } from '../../config'
import { notifyEvent, notifyPermission } from '../../notify'
import { isPushActive } from '../../pushClient'
import { nativeCanNotify, nativeNotify, nativeSeenUntil } from '../../nativeBridge'
import { IcoBell } from '../../icons'
import { CloseButton, useGhostExit } from '../../ui'
import { AssistantAvatar, Avatar } from '../Avatar'
import { notificationMessage } from './format'
import './notifications.css'

const TOAST_MS = 7000
const MAX_TOASTS = 3

const seenKey = (me: ID) => `tt.notifSeen.${me}`

interface Toast {
  n: AppNotification
  title: string
  line: string
  where: string
  body: string
}

export function NotificationWatcher({ onOpenCard }: { onOpenCard: (id: ID) => void }) {
  const store = useBoard()
  const me = store.identity?.id
  const [toasts, setToasts] = useState<Toast[]>([])
  const timers = useRef(new Map<ID, ReturnType<typeof setTimeout>>())

  const dismiss = (id: ID) => {
    setToasts((t) => t.filter((x) => x.n.id !== id))
    const tm = timers.current.get(id)
    if (tm) clearTimeout(tm)
    timers.current.delete(id)
  }

  useEffect(() => {
    if (!me) return
    const key = seenKey(me)
    const seen = localStorage.getItem(key)
    const fresh = store.notifications.filter((n) => !store.isRead(n) && n.actorId !== me && (!seen || n.createdAt > seen))
    const latest = store.notifications.reduce<string | undefined>((m, n) => (!m || n.createdAt > m ? n.createdAt : m), undefined)
    // Первый запуск: запоминаем «сейчас», чтобы следующие события уже показывать
    if (!seen && !latest) localStorage.setItem(key, new Date().toISOString())
    if (latest && (!seen || latest > seen)) {
      localStorage.setItem(key, latest)
      // На экране — оболочке Android повторять в фоне не нужно
      if (document.visibilityState === 'visible') nativeSeenUntil(latest)
    }
    // Первый запуск на устройстве — старое не показываем
    if (!seen || fresh.length === 0) return

    const items = fresh.slice(0, MAX_TOASTS).map((n) => ({ n, ...notificationMessage(n, store.data) }))
    if (document.visibilityState === 'visible') {
      setToasts((t) => [...items, ...t.filter((x) => !items.some((i) => i.n.id === x.n.id))].slice(0, MAX_TOASTS))
      for (const it of items) {
        const old = timers.current.get(it.n.id)
        if (old) clearTimeout(old)
        timers.current.set(it.n.id, setTimeout(() => dismiss(it.n.id), TOAST_MS))
      }
      return
    }
    for (const it of items) {
      if (nativeCanNotify()) nativeNotify(it.n.id, it.title, it.body, it.n.cardId)
      else if (!isPushActive() && getNotifyOn() && notifyPermission() === 'granted') notifyEvent(it.n.id, it.title, it.body, it.n.cardId)
    }
  }, [store, me])

  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), [])

  // Прочитанное (например, открыли из колокольчика) больше не показываем
  const visible = toasts.filter((t) => !store.isRead(store.data.notifications?.[t.n.id] ?? t.n))
  if (visible.length === 0) return null
  return (
    <div className="notif-toasts" role="status" aria-live="polite">
      {visible.map(({ n, title, line, where }) => {
        const actor = store.data.members.find((m) => m.id === n.actorId)
        return (
          <ToastItem key={n.id}>
            <button
              type="button"
              className="notif-toast-main"
              onClick={() => {
                dismiss(n.id)
                store.markNotificationsRead([n.id])
                onOpenCard(n.cardId)
              }}
            >
              <span className="notif-row-avatar">{n.via ? <AssistantAvatar onBehalfOf={actor?.name} size="sm" /> : actor ? <Avatar member={actor} size="sm" /> : <span className="notif-row-sys"><IcoBell size={16} /></span>}</span>
              <span className="notif-row-body">
                <span className="notif-row-card">{title}</span>
                <span className="notif-row-line">{line}</span>
                {where && <span className="notif-row-where">{where}</span>}
              </span>
            </button>
            <CloseButton onClick={() => dismiss(n.id)} />
          </ToastItem>
        )
      })}
    </div>
  )
}

/** Плашка уведомления: появляется снизу на 8 точек, уходит тем же путём */
function ToastItem({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useGhostExit(ref, 'toast')
  return (
    <div ref={ref} className="notif-toast">
      {children}
    </div>
  )
}
