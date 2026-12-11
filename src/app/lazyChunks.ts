// Разделы, карточка задачи (редактор TipTap), настройки и экраны входа — в
// отдельных чанках: стартовый бандл меньше, PWA открывается быстрее. Раздел,
// который откроется первым, начинаем грузить сразу, остальное — в простое после
// старта (prefetchChunks), чтобы переходы и открытие задачи были мгновенными.

import { lazy } from 'react'
import { getSavedView } from '../config'
import { isLiveTimelineHash, parseTimelineHash } from '../timelineShare'

const chunks = {
  board: () => import('../components/board/BoardView'),
  calendar: () => import('../components/calendar/CalendarView'),
  recurring: () => import('../components/RecurringView'),
  notes: () => import('../components/NotesView'),
  focus: () => import('../focus/FocusView'),
  card: () => import('../components/card/CardModal'),
  settings: () => import('../components/SettingsModal'),
  boardSwitcher: () => import('../components/BoardSwitcher'),
}

export const BoardView = lazy(() => chunks.board().then((m) => ({ default: m.BoardView })))
export const CalendarView = lazy(() => chunks.calendar().then((m) => ({ default: m.CalendarView })))
export const RecurringView = lazy(() => chunks.recurring().then((m) => ({ default: m.RecurringView })))
export const NotesView = lazy(() => chunks.notes().then((m) => ({ default: m.NotesView })))
export const FocusView = lazy(() => chunks.focus().then((m) => ({ default: m.FocusView })))
export const CardModal = lazy(() => chunks.card().then((m) => ({ default: m.CardModal })))
export const BoardSwitcher = lazy(() => chunks.boardSwitcher().then((m) => ({ default: m.BoardSwitcher })))
export const SettingsModal = lazy(() => chunks.settings().then((m) => ({ default: m.SettingsModal })))
export const PasswordScreen = lazy(() => import('../components/PasswordScreen').then((m) => ({ default: m.PasswordScreen })))
export const EmailLoginScreen = lazy(() => import('../components/EmailLoginScreen').then((m) => ({ default: m.EmailLoginScreen })))
export const OwnerSetupScreen = lazy(() => import('../components/OwnerSetupScreen').then((m) => ({ default: m.OwnerSetupScreen })))
export const PublicTimeline = lazy(() => import('../components/PublicTimeline').then((m) => ({ default: m.PublicTimeline })))

// Первый раздел — сразу, параллельно с запуском React и чтением кэша данных
if (!isLiveTimelineHash(location.hash) && !parseTimelineHash(location.hash)) void chunks[getSavedView()]().catch(() => {})

let prefetched = false
/** Подгрузить все чанки в простое (после первого показа) */
export function prefetchChunks(): void {
  if (prefetched) return
  prefetched = true
  const run = () => {
    for (const load of Object.values(chunks)) void load().catch(() => {})
  }
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
  if (ric) ric(run, { timeout: 2500 })
  else setTimeout(run, 1200)
}
