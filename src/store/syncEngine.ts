// Движок синхронизации: все изменения проходят через SyncEngine.update(), который
// штампует updatedAt, откладывает сохранение (debounce), а при конфликтах сливает
// версии и повторяет. Плюс страховка заметок и досок от старых версий приложения.

import type { BoardData, CustomBoard, ID, Note } from '../types'
import { produce } from 'immer'
import { ConflictError } from '../storage/adapter'
import { emptyBoard, mergeBoards, normalizeBoard } from '../merge'
import { getIdentity, setIdentityId } from '../config'
import { nowISO } from '../utils'
import { celebrate } from '../confetti'
import { recordNotifications } from '../notifications'
import { recordHistory } from '../cardHistory'
import { applyAutomations, applyDueRules } from '../automation'
import { flushBoardCache, readBoardCache, writeBoardCache } from '../boardCache'
import type { RemoteState, StorageAdapter } from '../storage/adapter'

export type SyncStatus = 'loading' | 'synced' | 'saving' | 'offline' | 'error'

export interface StoreSnapshot {
  data: BoardData | null
  status: SyncStatus
  lastSyncAt: number | null
  lastError: string | null
  identityId: ID | null
  /** Данные сверены с сервером в этом запуске (а не только копия с устройства) */
  fresh: boolean
}

// ---------- Страховка заметок и своих досок от старых версий приложения ----------
// Версии до раздела «Заметки» (и до своих досок) при слиянии конфликтующих правок
// собирали доску заново и теряли незнакомое поле целиком.
// Пока такие версии могут быть открыты (старый адрес, Android-оболочка), новая
// версия держит копию заметок и досок на устройстве и, увидев данные без этого
// поля, возвращает его обратно.

function notesCacheKey(adapter: StorageAdapter): string {
  return `tt.notesCache.${adapter.kind}`
}
function boardsCacheKey(adapter: StorageAdapter): string {
  return `tt.boardsCache.${adapter.kind}`
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

interface KnownFields {
  notes?: Record<ID, Note> | null
  boards?: CustomBoard[] | null
}

/** Что известно о заметках и досках: из текущих данных, а нет их — из копии на устройстве. */
function knownFields(adapter: StorageAdapter, data?: BoardData | null): KnownFields {
  return {
    notes: data?.notes ?? readJson<Record<ID, Note>>(notesCacheKey(adapter)),
    boards: data?.boards ?? readJson<CustomBoard[]>(boardsCacheKey(adapter)),
  }
}

/** Данные без поля notes/boards (их сохранила старая версия) + известное нам → доска с ними. Нечего чинить — null. */
function healLost(data: BoardData, known: KnownFields): BoardData | null {
  let out: BoardData | null = null
  if (data.notes === undefined && known.notes && Object.keys(known.notes).length > 0) out = { ...(out ?? data), notes: known.notes }
  if (data.boards === undefined && known.boards && known.boards.length > 0) out = { ...(out ?? data), boards: known.boards }
  return out
}

const SAVE_DEBOUNCE_MS = 1200
/** Копию старше этого не показываем: на сервере давно удалённое (надгробия
 *  живут 45 дней) могло бы «воскреснуть» при слиянии с правками поверх неё */
const MAX_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000
const POLL_INTERVAL_MS = 25_000
const MAX_CONFLICT_RETRIES = 6

export class SyncEngine {
  private data: BoardData | null = null
  private rev: string | null = null
  /** ETag серверной ревизии rev (для условных запросов «изменилось ли?») */
  private etag: string | undefined
  private dirty = false
  private saving = false
  private stopped = false
  /** Токен текущего запуска. Каждый start()/stop() его увеличивает, поэтому
   *  «зависший» в await прошлый start() (React 18 StrictMode) аборится. */
  private epoch = 0
  /** Растёт при каждом успешном сохранении; poll использует его, чтобы
   *  не перезаписать данные ответом GET, снятым до параллельного save */
  private saveGen = 0
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private conflictRetries = 0
  /** Опрос уже идёт: focus + visibilitychange + таймер не должны слать запросы пачкой */
  private polling = false
  private errorBackoffMs = 5000
  private listeners = new Set<() => void>()
  private snapshot: StoreSnapshot
  /** Взводится мутатором, когда задача перешла в «Готово»; после применения
   *  изменений выпускаем конфетти. */
  private pendingCelebrate = false

  status: SyncStatus = 'loading'
  lastSyncAt: number | null = null
  lastError: string | null = null
  identityId: ID | null = getIdentity()
  fresh = false

  constructor(public readonly adapter: StorageAdapter) {
    this.snapshot = this.buildSnapshot()
  }

  // ---------- подписка для React ----------

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = (): StoreSnapshot => this.snapshot

  private buildSnapshot(): StoreSnapshot {
    return {
      data: this.data,
      status: this.status,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      identityId: this.identityId,
      fresh: this.fresh,
    }
  }

  private cachedNotes: BoardData['notes'] = undefined
  private cachedBoards: BoardData['boards'] = undefined

  private emit(): void {
    // Копия заметок и досок на устройстве (см. healLost) — только когда они изменились
    const notes = this.data?.notes
    if (notes && notes !== this.cachedNotes) {
      this.cachedNotes = notes
      try {
        localStorage.setItem(notesCacheKey(this.adapter), JSON.stringify(notes))
      } catch {
        /* нет места — не страшно, это страховка */
      }
    }
    const boards = this.data?.boards
    if (boards && boards !== this.cachedBoards) {
      this.cachedBoards = boards
      try {
        localStorage.setItem(boardsCacheKey(this.adapter), JSON.stringify(boards))
      } catch {
        /* нет места — не страшно, это страховка */
      }
    }
    this.snapshot = this.buildSnapshot()
    for (const fn of this.listeners) fn()
  }

  // ---------- жизненный цикл ----------

  async start(): Promise<void> {
    // React 18 StrictMode делает mount→unmount→mount на одном движке.
    // Каждый запуск получает свой epoch; если во время await движок
    // остановили или перезапустили, продолжение аборится.
    const myEpoch = ++this.epoch
    this.stopped = false
    const aborted = () => this.stopped || this.epoch !== myEpoch
    const cacheKey = this.adapter.cacheKey

    // 1) Копия доски на устройстве — показываем сразу, не дожидаясь сети
    const cached = cacheKey ? await readBoardCache(cacheKey) : null
    if (aborted()) return
    if (cached && !this.data && Date.now() - cached.savedAt < MAX_CACHE_AGE_MS) {
      const healed = healLost(cached.data, knownFields(this.adapter))
      this.data = healed ?? cached.data
      this.rev = cached.rev
      this.etag = cached.etag
      if (healed) this.dirty = true
      this.status = 'loading' // в шапке «Загрузка…», пока не сверились с сервером
      this.lastSyncAt = cached.savedAt
      this.emit()
    }

    // 2) Сервер. С копией — условный запрос: если ничего не менялось, GitHub
    //    отвечает 304 без тела, и доска уже актуальна.
    const genBefore = this.saveGen
    try {
      let remote = this.data ? await this.loadRemote() : await this.adapter.load()
      if (aborted()) return
      if (remote === null) remote = await this.adapter.init(emptyBoard())
      if (aborted()) return
      if (remote !== 'unchanged') {
        this.cacheRemote(remote.data, remote.rev, remote.etag)
        if (this.saving || this.saveGen !== genBefore) {
          // Сохранение поверх копии уже идёт/прошло — оно само сольётся с сервером
        } else if (this.data && this.dirty) {
          // Пока грузились, поверх копии успели что-то поменять — сливаем
          // с сервером так же, как при конфликте сохранения (LWW по updatedAt)
          this.data = mergeBoards(this.data, remote.data)
          this.rev = remote.rev
          this.etag = remote.etag
        } else {
          // Заметки или доски потеряны старой версией приложения — возвращаем из копии на устройстве
          const healed = healLost(remote.data, knownFields(this.adapter, this.data))
          this.data = healed ?? remote.data
          this.rev = remote.rev
          this.etag = remote.etag
          if (healed) this.dirty = true
        }
      } else if (!this.dirty && this.data && this.rev) {
        // 304: копия совпадает с сервером — обновляем её «свежесть» (savedAt)
        this.cacheRemote(this.data, this.rev, this.etag)
      }
      this.fresh = true
      if (this.status === 'loading') this.status = this.saving ? 'saving' : 'synced'
      this.lastSyncAt = Date.now()
      this.lastError = null
      this.emit()
    } catch (e) {
      if (aborted()) return
      this.status = this.data && (e instanceof TypeError || !navigator.onLine) ? 'offline' : 'error'
      this.lastError = e instanceof Error ? e.message : String(e)
      this.emit()
      // Без копии показывать нечего — экран ошибки с «Повторить». С копией
      // работаем дальше (офлайн) и сверимся при следующем опросе.
      if (!this.data) return
    }

    if (aborted()) return
    this.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.poll()
    }, POLL_INTERVAL_MS)
    window.addEventListener('focus', this.onFocus)
    window.addEventListener('online', this.onOnline)
    window.addEventListener('beforeunload', this.onBeforeUnload)
    document.addEventListener('visibilitychange', this.onVisibility)
    if (this.dirty) this.scheduleSave()
  }

  /** Загрузка с сервера; если адаптер умеет — условная («изменилось ли с rev?») */
  private loadRemote(): Promise<RemoteState | null | 'unchanged'> {
    const a = this.adapter
    return a.loadIfChanged && this.rev ? a.loadIfChanged(this.rev, this.etag) : a.load()
  }

  /** Подтверждённое сервером состояние — в копию на устройстве */
  private cacheRemote(data: BoardData, rev: string, etag?: string): void {
    const key = this.adapter.cacheKey
    if (key && !this.stopped) writeBoardCache({ key, data, rev, etag }) // после выхода — не пишем
  }

  stop(): void {
    this.stopped = true
    this.epoch++
    if (this.pollTimer) clearInterval(this.pollTimer)
    if (this.saveTimer) clearTimeout(this.saveTimer)
    if (this.retryTimer) clearTimeout(this.retryTimer)
    window.removeEventListener('focus', this.onFocus)
    window.removeEventListener('online', this.onOnline)
    window.removeEventListener('beforeunload', this.onBeforeUnload)
    document.removeEventListener('visibilitychange', this.onVisibility)
  }

  /** Уход в фон (свернули PWA): не ждём дебаунс — отправляем правки сразу и
   *  дописываем копию доски, пока приложение ещё живо */
  private onVisibility = (): void => {
    if (document.visibilityState !== 'hidden') {
      // Вернулись в приложение (PWA на телефоне событие focus не присылает) —
      // сверяемся сразу, не дожидаясь очередного опроса
      void this.poll()
      return
    }
    if (this.dirty) void this.flush()
    void flushBoardCache()
  }

  private onFocus = (): void => {
    void this.poll()
  }

  private onOnline = (): void => {
    if (this.dirty) void this.flush()
    else void this.poll()
  }

  private onBeforeUnload = (e: BeforeUnloadEvent): void => {
    if (this.dirty || this.saving) {
      e.preventDefault()
    }
  }

  // ---------- изменения ----------

  /** quiet — служебное изменение (перевод формата и т.п.): без уведомлений участникам */
  update(mutator: (d: BoardData) => void, opts: { quiet?: boolean } = {}): void {
    if (!this.data) return
    this.pendingCelebrate = false
    const prev = this.data
    const next = produce(prev, (draft) => {
      mutator(draft)
      applyDueRules(draft, prev) // задача получила срок — в этап по правилу доски
      applyAutomations(draft) // зеркала задач по правилам досок
    })
    // Мутатор ничего не изменил (immer вернул тот же объект) — не помечаем dirty,
    // не бампаем updatedAt и не сохраняем. Иначе автодействия вроде topUpMeetings()
    // в устоявшемся состоянии плодили бы «пустые» коммиты board.json и лишние
    // гонки/пересохранения между одновременно открытыми устройствами.
    if (next === prev) {
      this.pendingCelebrate = false
      return
    }
    const ts = nowISO()
    this.data = produce(next, (draft) => {
      draft.updatedAt = ts
      if (!opts.quiet) {
        recordNotifications(prev, next, draft, this.identityId, ts) // уведомления участникам
        recordHistory(prev, next, draft, this.identityId, ts) // история задач
      }
    })
    this.dirty = true
    this.conflictRetries = 0
    this.emit()
    this.scheduleSave()
    // Конфетти — после применения и рендера состояния (вне мутатора immer).
    if (this.pendingCelebrate) {
      this.pendingCelebrate = false
      celebrate()
    }
  }

  /** Есть правки, ещё не записанные на сервер */
  get busy(): boolean {
    return this.dirty || this.saving
  }

  /** Пометить, что в текущем update() задача выполнена — выпустить конфетти. */
  requestCelebrate(): void {
    this.pendingCelebrate = true
  }

  setIdentity(id: ID | null): void {
    this.identityId = id
    setIdentityId(id)
    this.emit()
  }

  /** Один таймер повтора: иначе каждая неудача при живом прошлом таймере
   *  добавляла бы ещё одну цепочку повторов, и офлайн сыпались бы лишние запросы */
  private scheduleRetry(ms: number): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.flush()
    }, ms)
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => void this.flush(), SAVE_DEBOUNCE_MS)
  }

  async flush(): Promise<void> {
    if (this.saving || !this.dirty || !this.data || this.rev === null || this.stopped) return
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.saving = true
    this.status = 'saving'
    this.emit()

    const snapshot = normalizeBoard(this.data)
    this.dirty = false

    try {
      const { rev } = await this.adapter.save(snapshot, this.rev)
      this.rev = rev
      this.etag = undefined // ETag новой ревизии неизвестен — адаптер выведет его из rev
      this.cacheRemote(snapshot, rev)
      this.saveGen++
      this.conflictRetries = 0
      this.errorBackoffMs = 5000
      this.lastSyncAt = Date.now()
      this.lastError = null
      this.status = this.dirty ? 'saving' : 'synced'
    } catch (e) {
      this.dirty = true
      if (e instanceof ConflictError) {
        this.conflictRetries++
        if (this.conflictRetries <= MAX_CONFLICT_RETRIES) {
          this.data = mergeBoards(this.data!, e.remote.data)
          this.rev = e.remote.rev
          this.etag = e.remote.etag
          this.saving = false
          this.emit()
          // Немедленный повтор поверх свежей ревизии
          this.scheduleRetry(100)
          return
        }
        this.status = 'error'
        this.lastError = 'Не удаётся согласовать изменения — попробуйте обновить страницу'
      } else {
        this.status = typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error'
        this.lastError = e instanceof Error ? e.message : String(e)
        // Повтор с растущим интервалом
        this.scheduleRetry(this.errorBackoffMs)
        this.errorBackoffMs = Math.min(this.errorBackoffMs * 2, 60_000)
      }
    } finally {
      this.saving = false
    }
    this.emit()
    // Пока сохраняли, пользователь мог внести новую правку (dirty снова true).
    // Перепланируем, если нет уже поставленного повтора (retryTimer) из
    // веток ошибки/конфликта — они планируют сами.
    if (this.dirty && this.lastError === null) this.scheduleSave()
  }

  async poll(): Promise<void> {
    if (this.saving || this.polling || this.stopped || !this.data) return
    if (this.dirty) {
      // Есть несохранённые изменения — просто ускоряем сохранение,
      // конфликт (если будет) разрешится слиянием.
      void this.flush()
      return
    }
    const genBefore = this.saveGen
    this.polling = true
    try {
      const remote = await this.loadRemote()
      // Пока летел GET, могло начаться/завершиться сохранение или появиться
      // локальная правка — тогда ответ устарел, применять его нельзя (иначе
      // откатим только что сохранённое и регрессируем rev).
      if (!remote || this.saving || this.dirty || this.stopped || this.saveGen !== genBefore) return
      // 'unchanged' — сервер ответил 304: ревизия та же, данные не скачивали
      const revChanged = remote !== 'unchanged' && remote.rev !== this.rev
      let healed = false
      if (remote !== 'unchanged' && revChanged) {
        this.cacheRemote(remote.data, remote.rev, remote.etag)
        // Старая версия приложения сохранила доску без заметок или своих досок — возвращаем наши
        const fixed = healLost(remote.data, { notes: this.data.notes, boards: this.data.boards })
        this.data = fixed ?? remote.data
        this.rev = remote.rev
        this.etag = remote.etag
        if (fixed) {
          healed = true
          this.dirty = true
          this.scheduleSave()
        }
      } else if (remote !== 'unchanged' && remote.etag) {
        this.etag = remote.etag
      }
      this.lastSyncAt = Date.now() // обновляем тихо: подхватится следующим emit
      let statusChanged = !this.fresh
      this.fresh = true
      if (this.status === 'offline' || this.status === 'error' || this.status === 'loading') {
        this.status = 'synced'
        this.lastError = null
        statusChanged = true
      }
      // Не эмитим на каждый опрос при неизменных данных — иначе весь UI
      // (все карточки доски) перерисовывался бы каждые 25 секунд впустую.
      if (revChanged || statusChanged || healed) this.emit()
    } catch {
      // Ошибки фонового опроса не показываем — покажем при сохранении
    } finally {
      this.polling = false
    }
  }
}
