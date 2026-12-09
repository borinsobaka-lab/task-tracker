// Метки задач (как в Trello): у каждой доски свой набор цветных меток.
// Пока у доски меток нет — предлагаются шесть стандартных цветов без названий;
// они сохраняются в доску, как только метку впервые поставят задаче.

import type { BoardLabel, Card, CustomBoard, ID } from './types'

/** Палитра меток: [ключ, подпись, цвет плашки, цвет текста] */
export const LABEL_COLORS: { key: string; name: string; bg: string; fg: string }[] = [
  { key: 'green', name: 'Зелёная', bg: '#4bce97', fg: '#164b35' },
  { key: 'yellow', name: 'Жёлтая', bg: '#f5cd47', fg: '#533f04' },
  { key: 'orange', name: 'Оранжевая', bg: '#fea362', fg: '#702e00' },
  { key: 'red', name: 'Красная', bg: '#f87168', fg: '#5d1f1a' },
  { key: 'purple', name: 'Фиолетовая', bg: '#9f8fef', fg: '#352c63' },
  { key: 'blue', name: 'Синяя', bg: '#579dff', fg: '#09326c' },
  { key: 'sky', name: 'Голубая', bg: '#6cc3e0', fg: '#164555' },
  { key: 'lime', name: 'Лаймовая', bg: '#94c748', fg: '#37471f' },
  { key: 'pink', name: 'Розовая', bg: '#e774bb', fg: '#50253f' },
  { key: 'black', name: 'Серая', bg: '#8590a2', fg: '#ffffff' },
]

export function labelColor(key: string) {
  return LABEL_COLORS.find((c) => c.key === key) ?? LABEL_COLORS[LABEL_COLORS.length - 1]
}

/** Стандартные метки новой доски: id стабильны, чтобы совпадать на всех устройствах */
export function defaultLabels(boardId: ID): BoardLabel[] {
  return LABEL_COLORS.slice(0, 6).map((c) => ({ id: `${boardId}:${c.key}`, name: '', color: c.key }))
}

/** Метки доски (стандартные, если своих ещё нет) */
export function boardLabels(board: CustomBoard | undefined): BoardLabel[] {
  if (!board) return []
  return board.labels ?? defaultLabels(board.id)
}

/** Метки задачи — в порядке, как они заведены на доске */
export function cardLabels(card: Card, board: CustomBoard | undefined): BoardLabel[] {
  if (!card.labelIds?.length) return []
  return boardLabels(board).filter((l) => card.labelIds!.includes(l.id))
}
