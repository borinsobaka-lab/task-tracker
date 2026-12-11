// Общая механика всплывающих слоёв: окна, листы, меню, поповеры, просмотр картинки.
//
// 1. ESCAPE ЗАКРЫВАЕТ ТОЛЬКО ВЕРХНИЙ СЛОЙ. Раньше каждое окно слушало keydown
//    само, и два открытых окна (подтверждение поверх карточки, просмотр
//    картинки поверх заметки) закрывались одним нажатием вместе. Теперь
//    слои стоят в одном стеке, Escape получает последний открытый.
//    Поле, которое само обрабатывает Escape (отмена правки, список
//    подсказок), зовёт e.stopPropagation() — до document событие не доходит.
// 2. ПОКА ОТКРЫТО ОКНО, СТРАНИЦА ПОД НИМ НЕ ПРОКРУЧИВАЕТСЯ (счётчик — ради
//    вложенных окон; полосу прокрутки заменяет отступ той же ширины).
// 3. ЛОВУШКА ФОКУСА: Tab не уходит под затемнение, по закрытию фокус
//    возвращается туда, откуда окно открыли. Всё — без прокрутки страницы
//    (`preventScroll`): иначе список под окном прыгал бы к началу.
// 4. УХОД ТЕМ ЖЕ ПУТЁМ, ЧТО ПОЯВЛЕНИЕ. Окна и меню у нас снимает родитель
//    (условный рендер), и элемент пропадал на первом кадре. Перед
//    удалением из разметки снимается «призрак» — копия узла, которая
//    доигрывает уход (прозрачность и масштаб) и удаляется сама. Копия
//    глухая: inert, aria-hidden, без нажатий.

import { useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'

// ---------- Время и кривые (те же числа, что в tokens.css) ----------

export const MODAL_MS = 250
export const SHEET_MS = 280
export const MENU_MS = 200
export const TOAST_MS = 200

export const isPhoneLayout = () => window.matchMedia?.('(max-width: 720px)').matches ?? false

// ---------- 1. Стек слоёв для Escape ----------

type Layer = { onEscape: () => void }
const stack: Layer[] = []

/** Открыт хотя бы один слой (окно, меню, поповер) — горячие клавиши страницы молчат */
export const hasOpenLayer = () => stack.length > 0

function onKeyDown(e: KeyboardEvent) {
  // defaultPrevented не смотрим: ProseMirror гасит Escape у себя (выделение
  // родительского узла), и окно с открытым редактором не закрывалось бы.
  // Кто обработал Escape сам, зовёт stopPropagation — сюда событие не дойдёт.
  if (e.key !== 'Escape' || e.isComposing) return
  const top = stack[stack.length - 1]
  if (!top) return
  e.preventDefault()
  e.stopPropagation()
  top.onEscape()
}

/** Слой, который закрывается Escape. Слой, открытый позже, — выше. */
export function useEscapeLayer(active: boolean, onEscape: () => void) {
  const cb = useRef(onEscape)
  cb.current = onEscape
  useEffect(() => {
    if (!active) return
    const layer: Layer = { onEscape: () => cb.current() }
    stack.push(layer)
    if (stack.length === 1) document.addEventListener('keydown', onKeyDown)
    return () => {
      const i = stack.lastIndexOf(layer)
      if (i >= 0) stack.splice(i, 1)
      if (stack.length === 0) document.removeEventListener('keydown', onKeyDown)
    }
  }, [active])
}

// ---------- 2. Запирание прокрутки страницы ----------

let scrollLocks = 0

export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return
    const body = document.body
    if (scrollLocks === 0) {
      const gap = window.innerWidth - document.documentElement.clientWidth
      body.dataset.ttOverflow = body.style.overflow
      body.dataset.ttPadding = body.style.paddingRight
      body.style.overflow = 'hidden'
      if (gap > 0) body.style.paddingRight = `${gap}px`
    }
    scrollLocks += 1
    return () => {
      scrollLocks -= 1
      if (scrollLocks > 0) return
      body.style.overflow = body.dataset.ttOverflow ?? ''
      body.style.paddingRight = body.dataset.ttPadding ?? ''
      delete body.dataset.ttOverflow
      delete body.dataset.ttPadding
    }
  }, [active])
}

// ---------- 3. Ловушка фокуса ----------

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * Фокус внутри окна. Начальный фокус — элемент с autoFocus, если он уже
 * взял фокус, иначе само окно: на телефоне фокус в первом поле поднимал бы
 * клавиатуру на каждое открытие карточки.
 */
export function useFocusTrap(active: boolean, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active) return
    const box = ref.current
    if (!box) return
    const prev = document.activeElement as HTMLElement | null
    if (!box.contains(document.activeElement)) {
      if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1')
      box.focus({ preventScroll: true })
    }
    const visible = () => Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      // Фокус во вложенном слое (подтверждение поверх окна) — не наше дело
      const active = document.activeElement
      if (active && !box.contains(active) && active !== document.body) return
      const items = visible()
      if (items.length === 0) {
        e.preventDefault()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      if (e.shiftKey ? active === first || active === box : active === last) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (prev && prev !== document.body && prev.isConnected && typeof prev.focus === 'function') prev.focus({ preventScroll: true })
    }
  }, [active, ref])
}

// ---------- 4. Уход «призраком» ----------

/** Копия поддерева с текущими значениями полей и прокруткой — то, что видел человек */
function snapshot(el: HTMLElement): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement
  const src = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]
  const dst = [copy, ...Array.from(copy.querySelectorAll<HTMLElement>('*'))]
  src.forEach((s, i) => {
    const d = dst[i]
    if (!d) return
    if (s.scrollTop || s.scrollLeft) {
      // Прокрутку копии выставляем после вставки в документ
      d.dataset.ghostScroll = `${s.scrollTop},${s.scrollLeft}`
    }
    if (s instanceof HTMLInputElement || s instanceof HTMLTextAreaElement || s instanceof HTMLSelectElement) {
      ;(d as HTMLInputElement).value = s.value
    }
  })
  copy.removeAttribute('id')
  copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
  return copy
}

export type GhostKind = 'modal' | 'sheet' | 'menu' | 'toast'

/**
 * Доиграть уход элемента после того, как React его снимет. `panel` — часть,
 * которая уезжает/сжимается (окно внутри затемнения); без неё уходит сам
 * элемент. Вариант задаёт класс `ghost-out-<kind>` в components.css.
 */
export function playGhostExit(el: HTMLElement, kind: GhostKind, panelSelector?: string) {
  // Автотесты выключают анимацию ухода: копия окна четверть секунды держит те же
  // тексты, и поиск по тексту находил бы их дважды
  if ((window as { __ttNoExitAnim?: boolean }).__ttNoExitAnim) return
  if (!el.isConnected) return
  const rect = el.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return
  const copy = snapshot(el)
  const fixedLike = getComputedStyle(el).position === 'fixed'
  copy.setAttribute('inert', '')
  copy.setAttribute('aria-hidden', 'true')
  copy.removeAttribute('role')
  copy.classList.add('ghost')
  if (!fixedLike) {
    // Меню в потоке (absolute внутри кнопки) — пришпиливаем на том же месте экрана
    Object.assign(copy.style, {
      position: 'fixed',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      right: 'auto',
      bottom: 'auto',
      margin: '0',
    })
  }
  // Вставляем, только если React действительно снял узел. В разработке
  // StrictMode нарочно «снимает и ставит обратно» каждый компонент — узел
  // при этом остаётся в документе, и призрак не нужен.
  queueMicrotask(() => {
    if (el.isConnected) return
    showGhost(copy, kind, panelSelector)
  })
}

function showGhost(copy: HTMLElement, kind: GhostKind, panelSelector?: string) {
  document.body.appendChild(copy)
  copy.querySelectorAll<HTMLElement>('[data-ghost-scroll]').forEach((n) => {
    const [t, l] = (n.dataset.ghostScroll ?? '0,0').split(',').map(Number)
    n.scrollTop = t
    n.scrollLeft = l
  })
  if (copy.dataset.ghostScroll) {
    const [t, l] = copy.dataset.ghostScroll.split(',').map(Number)
    copy.scrollTop = t
    copy.scrollLeft = l
  }
  const panel = panelSelector ? copy.querySelector<HTMLElement>(panelSelector) : null
  // Переход — с того места, где элемент стоит сейчас (в т.ч. с протянутого вниз листа)
  if (panel) panel.style.animation = 'none'
  copy.style.animation = 'none'
  void copy.offsetWidth
  copy.classList.add('ghost-out-' + kind)
  const ms = kind === 'sheet' ? SHEET_MS : kind === 'modal' ? MODAL_MS : kind === 'toast' ? TOAST_MS : MENU_MS
  window.setTimeout(() => copy.remove(), ms + 40)
}

/**
 * Хук: при снятии компонента доиграть уход элемента `ref`.
 * kind 'modal' на телефоне становится 'sheet' (окно там — лист снизу).
 */
export function useGhostExit(ref: RefObject<HTMLElement | null>, kind: GhostKind, panelSelector?: string) {
  const k = useRef(kind)
  k.current = kind
  useLayoutEffect(() => {
    const el = ref.current
    return () => {
      // Узел ещё в документе: React снимает его после уборки эффектов
      if (!el) return
      let kind = k.current
      if (kind === 'modal' && isPhoneLayout() && el.classList.contains('modal-overlay')) kind = 'sheet'
      playGhostExit(el, kind, panelSelector)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

// ---------- Клавиши в меню (role="menu") ----------

/**
 * Стрелки вверх/вниз, Home/End ходят по пунктам меню. Фокус при открытии
 * встаёт на первый пункт — с клавиатуры меню сразу управляемо, а после
 * клика мышью кольцо фокуса браузер не рисует (:focus-visible).
 */
export function useMenuKeys(active: boolean, ref: RefObject<HTMLElement | null>, { autoFocus = true } = {}) {
  useEffect(() => {
    if (!active) return
    const box = ref.current
    if (!box) return
    const items = () =>
      Array.from(box.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled]), button:not([disabled])')).filter(
        (el) => el.getClientRects().length > 0 && !el.closest('[data-menu-skip]'),
      )
    if (autoFocus && !box.contains(document.activeElement)) {
      // Первый пункт меню, а не крестик в шапке меню
      const list = items()
      ;(list.find((el) => el.matches('[role^="menuitem"]')) ?? list[0])?.focus({ preventScroll: true })
    }
    const onKey = (e: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
      const t = e.target as HTMLElement
      if (t.matches('input, textarea, [contenteditable="true"]') && (e.key === 'Home' || e.key === 'End')) return
      const list = items()
      if (!list.length) return
      e.preventDefault()
      const i = list.indexOf(document.activeElement as HTMLElement)
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length
      list[next].focus({ preventScroll: true })
    }
    box.addEventListener('keydown', onKey)
    return () => box.removeEventListener('keydown', onKey)
  }, [active, ref, autoFocus])
}
