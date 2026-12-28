// Регистрация service worker (мгновенный запуск PWA из кэша) и тихое обновление:
// новая версия скачивается в фоне, а включается, когда приложение свёрнуто и
// ничего не потеряется (нет несохранённых правок, открытых карточек и форм).

import { hasUnsavedChanges } from './store'

/** Версия этой сборки — её пишет в index.html плагин в vite.config.ts */
const BUILD = document.querySelector<HTMLMetaElement>('meta[name="tt-build"]')?.content ?? ''
/** Не чаще чем раз в столько проверяем обновление при возврате в приложение */
const UPDATE_CHECK_MS = 60 * 1000
/** Новая версия пришла сразу после запуска — перезагружаемся сразу, пока ничего не начали делать */
const FRESH_START_MS = 15 * 1000
const startedAt = Date.now()

/** Нажатие старше этого уже не открываем (приложение открыли позже и по другому поводу) */
const OPEN_TTL_MS = 60 * 1000
let lastOpenAt = 0
let reloading = false

function reload(): void {
  reloading = true
  location.reload()
}

/** Открыть то, на что вело нажатое уведомление: '#card=…' или '#view=…' разбирает Shell */
function openTarget(t: { hash?: string; at?: number } | null): void {
  // Страница перезагружается — нажатие заберёт из кэша уже новая
  if (reloading || !t?.hash || !t.at || t.at <= lastOpenAt || Date.now() - t.at > OPEN_TTL_MS) return
  lastOpenAt = t.at
  location.hash = t.hash
}

/** Нажатие на уведомление, которое сохранил service worker (сообщение могло не дойти) */
async function takePendingOpen(): Promise<void> {
  if (!('caches' in window) || reloading) return
  try {
    const url = `${location.origin}${import.meta.env.BASE_URL}__open`
    const res = await caches.match(url, { cacheName: 'tt-open' })
    if (!res) return
    const target = (await res.json()) as { hash?: string; at?: number }
    if (reloading) return
    await (await caches.open('tt-open')).delete(url)
    openTarget(target)
  } catch {
    /* кэш недоступен — остаётся сообщение от service worker */
  }
}

export function setupServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return
  let updateReady = false
  let interacted = false
  for (const ev of ['pointerdown', 'keydown'] as const) {
    window.addEventListener(ev, () => (interacted = true), { once: true, capture: true })
  }
  navigator.serviceWorker.addEventListener('message', (e) => {
    const msg = e.data as { type?: string; version?: string; hash?: string; at?: number } | null
    if (msg?.type === 'tt-sw-activated' && msg.version && msg.version !== BUILD) {
      updateReady = true
      // Только что открыли приложение (из кэша — прошлая версия), а уже скачалась
      // новая: включаем её сразу, иначе человек работает со старой до сворачивания
      if (Date.now() - startedAt < FRESH_START_MS && !interacted && safeToReload()) reload()
    }
    // Клик по уведомлению — открыть задачу или раздел
    if (msg?.type === 'tt-open-card') openTarget(msg)
  })
  void takePendingOpen()

  const register = () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((reg) => {
        let lastCheck = Date.now()
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') {
            if (updateReady && safeToReload()) reload()
            return
          }
          void takePendingOpen()
          if (updateReady && safeToReload()) {
            // Свёрнутое приложение не перезагрузилось (WebView мог не сообщить
            // о сворачивании) — включаем новую версию при возврате
            reload()
          } else if (Date.now() - lastCheck > UPDATE_CHECK_MS) {
            lastCheck = Date.now()
            reg.update().catch(() => {})
          }
        })
      })
      .catch(() => {})
  }
  // Первый визит: регистрируем после загрузки, чтобы скачивание оболочки не
  // мешало первому показу. Дальше SW уже установлен, и это ничего не стоит.
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

/** Можно ли перезагрузить незаметно: нет несохранённого, открытых окон и ввода */
function safeToReload(): boolean {
  if (hasUnsavedChanges()) return false
  const a = document.activeElement as HTMLElement | null
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return false
  return !document.querySelector('[role="dialog"], .modal-overlay, .qa-overlay, .view-pane:not([hidden]) .notes-has-open')
}

/** Чанк не загрузился (вышла новая версия, старых файлов уже нет) — один раз перезагружаемся */
export function reloadOnStaleChunks(): void {
  window.addEventListener('vite:preloadError', (e) => {
    try {
      const key = 'tt.chunkReload'
      const last = Number(sessionStorage.getItem(key) || 0)
      if (Date.now() - last < 30_000) return // уже пробовали — пусть покажет ошибку
      sessionStorage.setItem(key, String(Date.now()))
    } catch {
      return
    }
    e.preventDefault()
    location.reload()
  })
}
