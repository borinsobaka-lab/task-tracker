// Общие константы и помощники окна задачи

export const MAX_FILE_SIZE = 15 * 1024 * 1024 // 15 МБ
export const TITLE_DEBOUNCE_MS = 600

// Заглушка, которой store называет карточку без имени. В поле показываем её пустой,
// чтобы можно было сразу печатать (а не стирать «Без названия»).
const PLACEHOLDER_TITLE = 'Без названия'
export const shownTitle = (t: string): string => (t === PLACEHOLDER_TITLE ? '' : t)

export const DURATION_OPTIONS: { value: string; label: string }[] = [
  { value: '30', label: '30 мин' },
  { value: '60', label: '1 ч' },
  { value: '90', label: '1.5 ч' },
  { value: '120', label: '2 ч' },
  { value: '180', label: '3 ч' },
  { value: '240', label: '4 ч' },
  { value: 'allday', label: 'Весь день' },
]

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function durLabel(min: number): string {
  if (min < 60) return `${min} мин`
  return `${Math.round((min / 60) * 10) / 10} ч`
}
