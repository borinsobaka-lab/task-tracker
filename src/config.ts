// Настройки подключения к хранилищу.
//
// Схема «закрытые данные + пароль»:
//  - Код приложения и зашифрованный ключ (auth.json) — в ПУБЛИЧНОМ репозитории
//    task-tracker (ветка app-config). Читается без токена.
//  - Задачи и вложения — в ОТДЕЛЬНОМ ПРИВАТНОМ репозитории (по умолчанию
//    task-tracker-data). Доступ к ним даёт только расшифрованный паролем ключ.

export interface DataRepoConfig {
  owner: string
  repo: string
  branch: string
}

/** Приватный репозиторий с данными (по умолчанию). Владелец создаёт его сам. */
export const DEFAULT_DATA_REPO: DataRepoConfig = {
  owner: 'borinsobaka-lab',
  repo: 'task-tracker-data',
  branch: 'tasks-data',
}

/** Публичный репозиторий, где лежит зашифрованный ключ доступа. */
export const AUTH_REPO = {
  owner: 'borinsobaka-lab',
  repo: 'task-tracker',
  branch: 'app-config',
  path: 'auth.json',
}

/** Пароль владельца — запрашивается при открытии настроек. Это UI-барьер от
 *  случайных правок сотрудниками (настройки, участники),
 *  а не криптографическая защита данных. */
export const OWNER_PASSWORD = '1234'

const LS = {
  token: 'tt.token',
  session: 'tt.session',
  authApi: 'tt.authApi',
  identity: 'tt.identity',
  dataRepo: 'tt.dataRepo',
  view: 'tt.view',
  demo: 'tt.demo',
  commentsSeen: 'tt.commentsSeen',
}

export function getDataRepoConfig(): DataRepoConfig {
  try {
    const raw = localStorage.getItem(LS.dataRepo)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed.owner && parsed.repo && parsed.branch) return parsed
    }
  } catch {
    /* игнорируем битые данные */
  }
  return DEFAULT_DATA_REPO
}

export function setDataRepoConfig(cfg: DataRepoConfig | null): void {
  if (cfg) localStorage.setItem(LS.dataRepo, JSON.stringify(cfg))
  else localStorage.removeItem(LS.dataRepo)
}

/** Кэш расшифрованного токена на этом устройстве (чтобы не вводить пароль каждый раз). */
export function getToken(): string | null {
  return localStorage.getItem(LS.token)
}
export function setToken(token: string | null): void {
  if (token) localStorage.setItem(LS.token, token)
  else localStorage.removeItem(LS.token)
}

/** Сессия входа по почте (выдаёт воркер входа); вместе с ней — id участника. */
export interface EmailSession {
  token: string
  memberId: string
}
export function getSession(): EmailSession | null {
  try {
    const raw = localStorage.getItem(LS.session)
    const s = raw ? JSON.parse(raw) : null
    return s && s.token && s.memberId ? s : null
  } catch {
    return null
  }
}
export function setSession(s: EmailSession | null): void {
  if (s) localStorage.setItem(LS.session, JSON.stringify(s))
  else localStorage.removeItem(LS.session)
}

/** Последний известный адрес воркера входа по почте (из app-config/auth-api.json) */
export function getCachedAuthApi(): string | null {
  return localStorage.getItem(LS.authApi)
}
export function setCachedAuthApi(url: string | null): void {
  if (url) localStorage.setItem(LS.authApi, url)
  else localStorage.removeItem(LS.authApi)
}

export function getIdentity(): string | null {
  return localStorage.getItem(LS.identity)
}
export function setIdentityId(id: string | null): void {
  if (id) localStorage.setItem(LS.identity, id)
  else localStorage.removeItem(LS.identity)
}

export type SavedView = 'board' | 'calendar' | 'recurring' | 'notes' | 'focus'
export function getSavedView(): SavedView {
  const v = localStorage.getItem(LS.view)
  return v === 'calendar' || v === 'recurring' || v === 'notes' || v === 'focus' ? v : 'board'
}
export function setSavedView(v: SavedView): void {
  localStorage.setItem(LS.view, v)
}

/**
 * Какая доска открыта в разделе «Доска» (id доски; '' — первая доступная).
 * Старые значения 'p:<id>' / 'b:<id>' — проект и своя доска — тоже id доски.
 */
export function getBoardSel(): string {
  const v = localStorage.getItem('tt.boardSel') ?? ''
  return /^[pb]:/.test(v) ? v.slice(2) : v.startsWith('__') ? '' : v
}
export function setBoardSel(sel: string): void {
  localStorage.setItem('tt.boardSel', sel)
  if (sel) pushRecentBoard(sel)
}

/** Как показывать доску: этапы с карточками, Гант или таймлайн (на этом устройстве) */
export type BoardMode = 'board' | 'gantt' | 'timeline'
export function getBoardMode(): BoardMode {
  const v = localStorage.getItem('tt.boardMode')
  return v === 'gantt' || v === 'timeline' ? v : 'board'
}
export function setBoardMode(v: BoardMode): void {
  localStorage.setItem('tt.boardMode', v)
}

/** Недавно открытые доски на этом устройстве (свежие первыми) */
export function getRecentBoards(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem('tt.recentBoards') ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
function pushRecentBoard(id: string): void {
  localStorage.setItem('tt.recentBoards', JSON.stringify([id, ...getRecentBoards().filter((x) => x !== id)].slice(0, 8)))
}

/** Число дней, которым в настройке обозначен месячный вид */
export const CAL_MONTH = 30

/** Сколько дней показывать в календаре: 1 / 3 / 7 или месяц (CAL_MONTH). По умолчанию — 3 на телефоне, 7 иначе. */
export function getCalDays(): number {
  const v = Number(localStorage.getItem('tt.calDays'))
  if (v === 1 || v === 3 || v === 7 || v === CAL_MONTH) return v
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches) return 3
  return 7
}
export function setCalDays(n: number): void {
  localStorage.setItem('tt.calDays', String(n))
}

/** Режим «Таймлайн»: вертикальная хронология задач вместо сетки календаря. */
export function getCalGantt(): boolean {
  return localStorage.getItem('tt.calGantt') === '1'
}
export function setCalGantt(on: boolean): void {
  localStorage.setItem('tt.calGantt', on ? '1' : '0')
}

/**
 * Отметки «когда я в последний раз смотрел комментарии карточки» — локально на
 * этом устройстве (карта cardId -> ISO). По ним считаем непрочитанные (красный
 * бейдж). Синхронизировать между устройствами не нужно.
 */
export function getCommentsSeen(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LS.commentsSeen)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') return parsed as Record<string, string>
    }
  } catch {
    /* игнорируем битые данные */
  }
  return {}
}

export function setCommentsSeen(map: Record<string, string>): void {
  try {
    localStorage.setItem(LS.commentsSeen, JSON.stringify(map))
  } catch {
    /* переполнение хранилища игнорируем */
  }
}

/**
 * Свёрнута ли панель «Без даты» в календаре. Запоминаем только на телефоне —
 * на десктопе панель всегда открыта (это состояние не читается на десктопе).
 */
/** Открыта ли панель «Без даты»; не выбирали — defaultOpen (на телефоне свёрнута:
 *  иначе она забирает треть ширины, и колонки дней становятся слишком узкими) */
export function getCalPanelOpen(defaultOpen = true): boolean {
  const v = localStorage.getItem('tt.calPanel')
  return v === null ? defaultOpen : v !== '0'
}
export function setCalPanelOpen(open: boolean): void {
  localStorage.setItem('tt.calPanel', open ? '1' : '0')
}

/** Мобильная ширина экрана (телефон) — тот же порог, что у нижней навигации. */
export function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 720px)').matches
}

/**
 * Звуковой сигнал в момент начала запланированной задачи (только на этом
 * устройстве, где открыто приложение). По умолчанию включён.
 */
export function getSoundOn(): boolean {
  return localStorage.getItem('tt.sound') !== '0'
}
export function setSoundOn(on: boolean): void {
  localStorage.setItem('tt.sound', on ? '1' : '0')
}

/**
 * Всплывающие уведомления браузера в момент начала задачи/встречи (на этом
 * устройстве). По умолчанию включены — работают, когда браузер дал разрешение.
 */
export function getNotifyOn(): boolean {
  return localStorage.getItem('tt.notify') !== '0'
}
export function setNotifyOn(on: boolean): void {
  localStorage.setItem('tt.notify', on ? '1' : '0')
}
/** Плашку «Включить уведомления?» закрыли — больше не показываем (включить можно в настройках) */
export function getNotifyPromptDismissed(): boolean {
  return localStorage.getItem('tt.notifyPrompt') === '0'
}
export function setNotifyPromptDismissed(): void {
  localStorage.setItem('tt.notifyPrompt', '0')
}

/** Демо-режим: локальное хранилище вместо GitHub (для тестов и предпросмотра) */
export function isDemoMode(): boolean {
  if (typeof location === 'undefined') return false
  return new URLSearchParams(location.search).has('demo') || localStorage.getItem(LS.demo) === '1'
}
