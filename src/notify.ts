// Всплывающие уведомления браузера (Notification API) о начале задачи/встречи.
// Разрешение браузер спрашивает только по действию пользователя — по кнопке в
// плашке «Включить уведомления» или в настройках. В Android-оболочке (WebView) и
// в Safari на iPhone вне PWA API нет — там всё тихо выключено.

import type { Card } from './types'

export type NotifyPermission = NotificationPermission | 'unsupported'

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

/**
 * iPhone/iPad в обычной вкладке Safari: уведомления и push там есть только у
 * приложения, добавленного на экран «Домой» (iOS 16.4+), — подскажем это.
 */
export function iosNeedsHomeScreen(): boolean {
  if (typeof navigator === 'undefined') return false
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) // iPadOS притворяется Mac
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches)
  return ios && !standalone
}

export function notifyPermission(): NotifyPermission {
  return notificationsSupported() ? Notification.permission : 'unsupported'
}

/** Спросить разрешение (вызывать из обработчика клика). */
export async function requestNotifyPermission(): Promise<NotifyPermission> {
  if (!notificationsSupported()) return 'unsupported'
  if (Notification.permission !== 'default') return Notification.permission
  try {
    return await Notification.requestPermission()
  } catch {
    // Старый Safari: requestPermission только с колбэком
    return new Promise((resolve) => Notification.requestPermission((p) => resolve(p)))
  }
}

interface ShowOptions {
  title: string
  body: string
  /** Одинаковый tag заменяет уведомление, а не дублирует (несколько вкладок) */
  tag: string
  cardId?: string
  /** Раздел, который открыть по нажатию (если это не про задачу) */
  view?: 'focus'
  /** Висеть, пока не закроют (по умолчанию да) */
  sticky?: boolean
}

async function show({ title, body, tag, cardId, view, sticky = true }: ShowOptions): Promise<void> {
  if (notifyPermission() !== 'granted') return
  const icon = `${import.meta.env.BASE_URL}icon-192.png`
  // Висит, пока не закроют, — чтобы не пропустить, если отошли от компьютера.
  const options: NotificationOptions & { requireInteraction?: boolean } = {
    body,
    tag,
    icon,
    requireInteraction: sticky,
    data: { cardId, view },
  }
  // Сначала — через service worker: на iPhone и в Chrome на Android new Notification
  // не работает, а нажатие так обрабатывается одинаково с push (src/serviceWorker.js)
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    if (reg?.active) {
      await reg.showNotification(title, options)
      return
    }
  } catch {
    // не вышло — обычным способом
  }
  try {
    const n = new Notification(title, options)
    n.onclick = () => {
      n.close()
      window.focus()
      if (cardId) location.hash = `card=${encodeURIComponent(cardId)}`
      else if (view) location.hash = `view=${view}`
    }
  } catch {
    /* не получилось — останется звуковой сигнал */
  }
}

/** Уведомление «началась задача/встреча». */
export function notifyTaskStart(card: Card): void {
  const meeting = card.kind === 'meeting'
  const time = card.start ? `${card.start}–${endTime(card.start, card.durationMin ?? 60)}` : ''
  const body = [meeting ? 'Встреча начинается' : 'Пора начинать задачу', time].filter(Boolean).join(' · ')
  void show({
    title: card.title.trim() || (meeting ? 'Встреча' : 'Задача'),
    body,
    tag: `tt-start-${card.id}`,
    cardId: card.id,
  })
}

/** Пробное уведомление сразу после включения — видно, что всё работает. */
export function notifyTest(): void {
  void show({
    title: 'Уведомления включены',
    body: 'Здесь появятся события ваших задач и напоминания о встречах.',
    tag: 'tt-test',
  })
}

function endTime(start: string, durationMin: number): string {
  const [h, m] = start.split(':').map(Number)
  const total = (h * 60 + m + durationMin) % (24 * 60)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Системное уведомление о событии задачи (комментарий, смена этапа…) */
export function notifyEvent(id: string, title: string, body: string, cardId: string): void {
  void show({ title, body, tag: `tt-n-${id}`, cardId, sticky: false })
}

/** Уведомление фокус-таймера: помидор или перерыв закончился */
export function notifyFocus(title: string, body: string): void {
  void show({ title, body, tag: 'tt-focus', view: 'focus', sticky: false })
}
