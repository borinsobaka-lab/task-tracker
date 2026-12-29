// Горячие клавиши (десктоп). Клавиши определяются по физической кнопке (e.code),
// поэтому работают и в русской раскладке. Не срабатывают, когда курсор в поле
// ввода, открыто окно или меню, или зажаты Ctrl/Alt/⌘.

import { useLayoutEffect, useRef } from 'react'
import { hasOpenLayer } from './ui/layers'

/** Ключ обработчика: код клавиши, с «Shift+» — при зажатом Shift (например 'KeyN', 'Shift+Slash') */
export type HotkeyMap = Record<string, (() => void) | undefined>

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

export function useHotkeys(active: boolean, map: HotkeyMap) {
  const ref = useRef(map)
  ref.current = map
  // До отрисовки: раздел уже на экране — значит, и клавиши работают
  useLayoutEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if (isTyping(e.target) || hasOpenLayer()) return
      const fn = ref.current[(e.shiftKey ? 'Shift+' : '') + e.code]
      if (!fn) return
      e.preventDefault()
      fn()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active])
}

/** Список для окна «Горячие клавиши» */
export const HOTKEY_GROUPS: { title: string; items: { keys: string[]; text: string; combo?: boolean }[] }[] = [
  {
    title: 'Везде',
    items: [
      { keys: ['/'], text: 'Поиск задач и заметок' },
      { keys: ['N'], text: 'Создать задачу (в «Заметках» — заметку)' },
      { keys: ['1'], text: 'Раздел «Доска»; на доске — выбор доски' },
      { keys: ['2'], text: 'Раздел «Календарь»' },
      { keys: ['3'], text: 'Раздел «Заметки»' },
      { keys: ['4'], text: 'Раздел «Повтор»' },
      { keys: ['5'], text: 'Раздел «Фокус»' },
      { keys: ['B'], text: 'Выбрать другую доску' },
      { keys: ['?'], text: 'Этот список' },
      { keys: ['Esc'], text: 'Закрыть окно, меню или поиск' },
    ],
  },
  {
    title: 'Поиск',
    items: [
      { keys: ['↓', '↑'], text: 'Ходить по результатам' },
      { keys: ['Enter'], text: 'Открыть выбранное' },
    ],
  },
  {
    title: 'Доска',
    items: [
      { keys: ['1…9'], text: 'В окне выбора доски — открыть доску с этим номером' },
      { keys: ['D'], text: 'Вид «Доска»' },
      { keys: ['G'], text: 'Вид «Гант»' },
      { keys: ['L'], text: 'Вид «Таймлайн»' },
      { keys: ['T'], text: 'Сегодня (в Ганте и таймлайне)' },
      { keys: ['A'], text: 'Архив и корзина' },
      { keys: ['F'], text: 'Фильтры по участникам' },
    ],
  },
  {
    title: 'Фокус',
    items: [{ keys: ['Пробел'], text: 'Начать, пауза, продолжить, пропустить перерыв' }],
  },
  {
    title: 'Календарь',
    items: [
      { keys: ['T'], text: 'Сегодня' },
      { keys: ['←', '→'], text: 'Листать назад и вперёд' },
      { keys: ['D'], text: 'День' },
      { keys: ['W'], text: 'Неделя' },
      { keys: ['M'], text: 'Месяц' },
      { keys: ['G'], text: 'Гант' },
    ],
  },
  {
    title: 'Окно задачи и редактор',
    items: [
      { keys: ['Ctrl', 'B'], text: 'Жирный', combo: true },
      { keys: ['Ctrl', 'I'], text: 'Курсив', combo: true },
      { keys: ['Ctrl', 'Enter'], text: 'Отправить комментарий', combo: true },
      { keys: ['@'], text: 'Упомянуть участника в комментарии' },
    ],
  },
]

const LS_HINTS = 'tt.kbdHints'

/** Показывать ли подсказки клавиш в интерфейсе (значки «/», «N», «1»…) */
export function getKbdHints(): boolean {
  return localStorage.getItem(LS_HINTS) !== '0'
}
export function setKbdHints(on: boolean): void {
  localStorage.setItem(LS_HINTS, on ? '1' : '0')
  applyKbdHints()
}
export function applyKbdHints(): void {
  document.documentElement.classList.toggle('kbd-hints-off', !getKbdHints())
}

/** Значок клавиши-подсказки рядом с кнопкой или в поле (только десктоп, см. .kbd-hint в app.css) */
export function KbdHint({ k, className }: { k: string; className?: string }) {
  return (
    <kbd className={'kbd-hint' + (className ? ' ' + className : '')} aria-hidden>
      {k}
    </kbd>
  )
}
