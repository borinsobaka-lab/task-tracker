// Хранилище состояния доски + движок синхронизации.
// Все изменения проходят через SyncEngine.update(), который штампует updatedAt,
// откладывает сохранение (debounce), а при конфликтах сливает версии и повторяет.

import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { produce } from 'immer'
import type { Attachment, BoardData, Card, CardKind, ChecklistItem, Column, ColumnRole, Comment, Contact, CrmData, CrmRecord, CustomBoard, Deal, EisenhowerQuadrant, ID, Member, Note, Partner, Project, RecurrenceRule, Series } from './types'
import type { RemoteState, StorageAdapter } from './storage/adapter'
import { ConflictError } from './storage/adapter'
import { emptyBoard, mergeBoards, normalizeBoard } from './merge'
import { dateMatchesRule, firstOccurrence, nextOccurrence } from './recurrence'
import { getIdentity, setIdentityId } from './config'
import { clamp, hasContent, nowISO, toDateKey, uid } from './utils'
import { celebrate } from './confetti'
import { STAGE_BY_KEY } from './crm'
import { flushBoardCache, readBoardCache, writeBoardCache } from './boardCache'

export interface SeriesInput {
  title: string
  description?: string
  assigneeIds: ID[]
  rule: RecurrenceRule
  kind?: CardKind
  meetingUrl?: string
  projectId?: ID
  start?: string
  durationMin?: number
  /** Пункты чек-листа (без отметок). Не передан — чек-лист серии не меняется. */
  checklist?: { id: ID; text: string }[]
  /** Приоритет. Не передан (нет ключа) — не меняется; undefined — снять. */
  priority?: EisenhowerQuadrant
}

const MAX_DONE_INSTANCES = 8 // сколько выполненных экземпляров серии храним
const MEETING_WINDOW = 8 // сколько ближайших экземпляров повторяющейся встречи держим готовыми
const MEETING_MAX_PAST = 4 // сколько прошедших встреч серии храним

function makeInstance(seriesId: ID, s: Series, dateKey: string, ts: string): Card {
  const c: Card = {
    // Детерминированный id (серия + дата): два устройства, независимо создавшие
    // экземпляр на одну и ту же дату, дадут ОДИН id и сольются в одну карточку при
    // синхронизации — без дублей.
    id: `${seriesId}:${dateKey}`,
    seriesId,
    title: s.title,
    description: s.description,
    columnId: '',
    assigneeIds: [...s.assigneeIds],
    checklist: [],
    attachments: [],
    date: dateKey,
    createdAt: ts,
    updatedAt: ts,
  }
  if (s.projectId) c.projectId = s.projectId
  if (s.createdBy) c.createdBy = s.createdBy
  if (s.kind !== 'meeting') {
    // Чек-лист и приоритет регулярной задачи — из шаблона; галочки новое повторение
    // начинает со снятыми. id пунктов те же, что в шаблоне, — по ним сверяем правки.
    if (s.checklist) c.checklist = s.checklist.map((i) => ({ id: i.id, text: i.text, done: false, updatedAt: ts }))
    if (s.priority) c.priority = s.priority
  }
  if (s.kind === 'meeting') {
    c.kind = 'meeting'
    if (s.meetingUrl) c.meetingUrl = s.meetingUrl
  }
  if (s.start) {
    c.start = s.start
    c.durationMin = s.durationMin ?? 60
  }
  return c
}

/**
 * Пополняет серию-встречу будущими экземплярами до окна MEETING_WINDOW и
 * подчищает старые прошедшие. Работает по времени (встречи не «выполняются»).
 */
function topUpMeetingSeries(d: BoardData, s: Series): void {
  if (s.deleted || s.kind !== 'meeting') return
  const today = toDateKey(new Date())
  const own = () => Object.values(d.cards).filter((c) => c.seriesId === s.id && !c.deleted)
  // Правило могло измениться (например, поменяли дни недели) — удаляем будущие
  // экземпляры, которые больше не попадают под текущее правило, чтобы они не «зависали».
  for (const c of own()) {
    if (c.date && c.date >= today && !dateMatchesRule(c.date, s.rule)) {
      c.deleted = true
      touch(c)
    }
  }
  const dates = new Set(own().map((c) => c.date).filter(Boolean) as string[])
  const ex = new Set(s.exdates ?? []) // даты, удалённые пользователем по одной — не пересоздаём
  // Идём по ближайшим MEETING_WINDOW датам ПО ПОРЯДКУ (по всем дням правила —
  // и понедельникам, и четвергам, и всем числам месяца) и досоздаём недостающие.
  // Важно перебирать по порядку, а не «добивать до количества»: иначе при
  // добавлении дня недели окно уже занято старыми датами и новые не появляются.
  let key = firstOccurrence(today, s.rule)
  let count = 0
  let guard = 0
  while (key && count < MEETING_WINDOW && guard++ < 400) {
    if (!dates.has(key) && !ex.has(key)) {
      const inst = makeInstance(s.id, s, key, nowISO())
      d.cards[inst.id] = inst
      dates.add(key)
    }
    count++
    key = nextOccurrence(key, s.rule)
  }
  // Приводим «шапку» будущих экземпляров к шаблону серии (на случай, если они
  // разошлись — например, старые экземпляры остались без названия).
  applySharedToInstances(d, s, today)
  const past = own()
    .filter((c) => (c.date ?? '') < today)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  for (let i = 0; i < past.length - MEETING_MAX_PAST; i++) {
    past[i].deleted = true
    touch(past[i])
  }
}

/**
 * Приводит общие поля (название, описание, ответственные, ссылка на созвон) всех
 * живых экземпляров серии-встречи к шаблону серии — у одной встречи «шапка»
 * одинакова везде. sinceKey — синхронизировать только начиная с этой даты.
 * Время и дату не трогаем: они у каждого экземпляра свои.
 */
function applySharedToInstances(d: BoardData, s: Series, sinceKey = ''): void {
  for (const c of Object.values(d.cards)) {
    if (c.seriesId !== s.id || c.deleted) continue
    if (sinceKey && (c.date ?? '') < sinceKey) continue
    let ch = false
    if (c.title !== s.title) {
      c.title = s.title
      ch = true
    }
    if (c.description !== s.description) {
      c.description = s.description
      ch = true
    }
    if (c.assigneeIds.join(',') !== s.assigneeIds.join(',')) {
      c.assigneeIds = [...s.assigneeIds]
      ch = true
    }
    if ((s.meetingUrl ?? '') !== (c.meetingUrl ?? '')) {
      if (s.meetingUrl) c.meetingUrl = s.meetingUrl
      else delete c.meetingUrl
      ch = true
    }
    if ((s.projectId ?? '') !== (c.projectId ?? '')) {
      if (s.projectId) c.projectId = s.projectId
      else delete c.projectId
      ch = true
    }
    if (ch) touch(c)
  }
}

// ---------- Регулярные задачи: шаблон серии ⇄ экземпляры в календаре ----------
// Название, описание, ответственные, проект, приоритет и пункты чек-листа у серии
// и её невыполненных экземпляров одинаковы: правка в «Повторе» уходит в задачу в
// календаре, а правка задачи в календаре — в серию (и в остальные активные
// экземпляры). У каждого повторения свои только дата, время, отметка «выполнено»,
// галочки чек-листа, комментарии и вложения. Выполненные повторения — история,
// их не переписываем.

const SERIES_SHARED_KEYS = ['title', 'description', 'assigneeIds', 'projectId', 'priority', 'checklist'] as const

function isTaskSeries(s: Series | undefined): s is Series {
  return !!s && !s.deleted && s.kind !== 'meeting'
}

/** Чек-лист экземпляра → шаблон серии (без отметок). */
function checklistTemplate(list: ChecklistItem[]): ChecklistItem[] {
  return list.map((i) => ({ id: i.id, text: i.text, done: false, updatedAt: i.updatedAt }))
}

/** Пункты шаблона с сохранением галочек экземпляра (по id пункта). */
function mergeChecklist(tpl: ChecklistItem[], cur: ChecklistItem[], ts: string): ChecklistItem[] {
  const byId = new Map(cur.map((i) => [i.id, i]))
  return tpl.map((t) => {
    const c = byId.get(t.id)
    if (!c) return { id: t.id, text: t.text, done: false, updatedAt: ts }
    return c.text === t.text ? c : { ...c, text: t.text, updatedAt: ts }
  })
}

const checklistKey = (list: ChecklistItem[]): string => JSON.stringify(list.map((i) => [i.id, i.text, !!i.done]))

/**
 * Старые серии не хранили чек-лист и приоритет — они жили только в экземпляре.
 * Перед первой синхронизацией переносим их в шаблон из активного экземпляра,
 * чтобы правка в «Повторе» их не стёрла.
 */
function adoptLegacyTemplate(d: BoardData, s: Series): void {
  if (s.kind === 'meeting' || s.checklist !== undefined) return
  const insts = Object.values(d.cards)
    .filter((c) => c.seriesId === s.id && !c.deleted)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  const src = insts.filter((c) => !c.done).pop() ?? insts.pop()
  s.checklist = src ? checklistTemplate(src.checklist) : []
  if (src?.priority) s.priority = src.priority
  touch(s)
}

/** Общие поля серии → в её живые невыполненные экземпляры (кроме exceptId). */
function applySeriesToTaskInstances(d: BoardData, s: Series, exceptId?: ID): void {
  const ts = nowISO()
  for (const c of Object.values(d.cards)) {
    if (c.seriesId !== s.id || c.deleted || c.done || c.id === exceptId) continue
    let ch = false
    if (c.title !== s.title) {
      c.title = s.title
      ch = true
    }
    if (c.description !== s.description) {
      c.description = s.description
      ch = true
    }
    if (c.assigneeIds.join(',') !== s.assigneeIds.join(',')) {
      c.assigneeIds = [...s.assigneeIds]
      ch = true
    }
    if ((s.projectId ?? '') !== (c.projectId ?? '')) {
      if (s.projectId) c.projectId = s.projectId
      else delete c.projectId
      ch = true
    }
    if ((s.priority ?? '') !== (c.priority ?? '')) {
      if (s.priority) c.priority = s.priority
      else delete c.priority
      ch = true
    }
    if (s.checklist) {
      const merged = mergeChecklist(s.checklist, c.checklist, ts)
      if (checklistKey(merged) !== checklistKey(c.checklist)) {
        c.checklist = merged
        ch = true
      }
    }
    if (ch) touch(c)
  }
}

/** Правка экземпляра регулярной задачи (в календаре) → в серию и её остальные активные экземпляры. */
function syncTaskSeriesFromCard(d: BoardData, card: Card): void {
  const s = card.seriesId ? d.series?.[card.seriesId] : undefined
  if (!isTaskSeries(s) || (card.kind && card.kind !== 'task')) return
  s.title = card.title
  s.description = card.description
  s.assigneeIds = [...card.assigneeIds]
  if (card.projectId) s.projectId = card.projectId
  else delete s.projectId
  if (card.priority) s.priority = card.priority
  else delete s.priority
  s.checklist = checklistTemplate(card.checklist)
  touch(s)
  applySeriesToTaskInstances(d, s, card.id)
}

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

// ---------- Страховка заметок и CRM от старых версий приложения ----------
// Версии до раздела «Заметки» (и до «CRM», и до своих досок) при слиянии конфликтующих правок
// собирали доску заново и теряли незнакомое поле — notes или crm — целиком.
// Пока такие версии могут быть открыты (старый адрес, Android-оболочка), новая
// версия держит копию заметок и CRM на устройстве и, увидев данные без этого
// поля, возвращает его обратно.

function notesCacheKey(adapter: StorageAdapter): string {
  return `tt.notesCache.${adapter.kind}`
}
function crmCacheKey(adapter: StorageAdapter): string {
  return `tt.crmCache.${adapter.kind}`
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
  crm?: CrmData | null
  boards?: CustomBoard[] | null
}

/** Что известно о заметках и CRM: из текущих данных, а нет их — из копии на устройстве. */
function knownFields(adapter: StorageAdapter, data?: BoardData | null): KnownFields {
  return {
    notes: data?.notes ?? readJson<Record<ID, Note>>(notesCacheKey(adapter)),
    crm: data?.crm ?? readJson<CrmData>(crmCacheKey(adapter)),
    boards: data?.boards ?? readJson<CustomBoard[]>(boardsCacheKey(adapter)),
  }
}

/** Данные без поля notes/crm (их сохранила старая версия) + известное нам → доска с ними. Нечего чинить — null. */
function healLost(data: BoardData, known: KnownFields): BoardData | null {
  let out: BoardData | null = null
  if (data.notes === undefined && known.notes && Object.keys(known.notes).length > 0) out = { ...(out ?? data), notes: known.notes }
  const crm = known.crm
  if (data.crm === undefined && crm && Object.keys(crm.deals ?? {}).length + Object.keys(crm.records ?? {}).length + Object.keys(crm.partners ?? {}).length + Object.keys(crm.contacts ?? {}).length > 0)
    out = { ...(out ?? data), crm }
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
  private cachedCrm: BoardData['crm'] = undefined
  private cachedBoards: BoardData['boards'] = undefined

  private emit(): void {
    // Копия заметок и CRM на устройстве (см. healLost) — только когда они изменились
    const notes = this.data?.notes
    if (notes && notes !== this.cachedNotes) {
      this.cachedNotes = notes
      try {
        localStorage.setItem(notesCacheKey(this.adapter), JSON.stringify(notes))
      } catch {
        /* нет места — не страшно, это страховка */
      }
    }
    const crm = this.data?.crm
    if (crm && crm !== this.cachedCrm) {
      this.cachedCrm = crm
      try {
        localStorage.setItem(crmCacheKey(this.adapter), JSON.stringify(crm))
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
          // Заметки или CRM потеряны старой версией приложения — возвращаем из копии на устройстве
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
    if (document.visibilityState !== 'hidden') return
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

  update(mutator: (d: BoardData) => void): void {
    if (!this.data) return
    this.pendingCelebrate = false
    const prev = this.data
    const next = produce(prev, (draft) => {
      mutator(draft)
    })
    // Мутатор ничего не изменил (immer вернул тот же объект) — не помечаем dirty,
    // не бампаем updatedAt и не сохраняем. Иначе автодействия вроде topUpMeetings()
    // в устоявшемся состоянии плодили бы «пустые» коммиты board.json и лишние
    // гонки/пересохранения между одновременно открытыми устройствами.
    if (next === prev) {
      this.pendingCelebrate = false
      return
    }
    this.data = produce(next, (draft) => {
      draft.updatedAt = nowISO()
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
          this.retryTimer = setTimeout(() => void this.flush(), 100)
          return
        }
        this.status = 'error'
        this.lastError = 'Не удаётся согласовать изменения — попробуйте обновить страницу'
      } else {
        this.status = typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error'
        this.lastError = e instanceof Error ? e.message : String(e)
        // Повтор с растущим интервалом
        this.retryTimer = setTimeout(() => void this.flush(), this.errorBackoffMs)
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
    if (this.saving || this.stopped || !this.data) return
    if (this.dirty) {
      // Есть несохранённые изменения — просто ускоряем сохранение,
      // конфликт (если будет) разрешится слиянием.
      void this.flush()
      return
    }
    const genBefore = this.saveGen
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
        // Старая версия приложения сохранила доску без заметок, CRM или своих досок — возвращаем наши
        const fixed = healLost(remote.data, { notes: this.data.notes, crm: this.data.crm, boards: this.data.boards })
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
    }
  }
}

// ---------- React-контекст ----------

export interface BoardStore {
  data: BoardData
  /** false — пока показана копия с устройства и сервер ещё не ответил */
  fresh: boolean
  status: SyncStatus
  lastSyncAt: number | null
  lastError: string | null

  members: Member[] // без архивных
  /** Колонки (без удалённых) — один набор на всю систему: общий для всех проектов и досок */
  columns: Column[]
  /** Карточка по id; карточки закрытых для текущего участника проектов не возвращаются */
  card(id: ID): Card | undefined
  cardsInColumn(columnId: ID): Card[]
  /** Живые карточки, ВИДИМЫЕ текущему участнику (задачи закрытых проектов скрыты) */
  liveCards(): Card[]
  /** Все живые карточки без фильтра доступа — для системных вещей (публикация таймлайна) */
  allLiveCards(): Card[]

  identity: Member | null
  setIdentity(id: ID | null): void

  // Участники
  addMember(name: string, color: string): Member
  updateMember(id: ID, patch: Partial<Pick<Member, 'name' | 'color' | 'sleepUntil' | 'tgUsername' | 'avatar' | 'filters'>>): void
  archiveMember(id: ID): void

  // Проекты (табы в шапке; фильтр задач; группа Telegram; доступ по участникам)
  /** Проекты, видимые текущему участнику (у проекта пустой memberIds — виден всем) */
  projects: Project[]
  /** Все проекты без фильтра доступа — для настроек владельца */
  allProjects: Project[]
  /** Добавить новый (пустой) проект; возвращает его id. */
  addProject(): ID
  updateProject(id: ID, patch: { name?: string; icon?: string | undefined; tgGroupId?: string; memberIds?: ID[] }): void
  /** Удалить проект (надгробие) и снять его со всех карточек, серий и заметок. */
  deleteProject(id: ID): void

  // Свои доски (спринт, марафон…): свои задачи (в общих колонках), доступ по участникам
  /** Доски, видимые текущему участнику (пустой memberIds — видна всем) */
  boards: CustomBoard[]
  /** Создать доску; возвращает её id */
  addBoard(init: { name: string; icon?: string; memberIds: ID[] }): ID
  updateBoard(id: ID, patch: { name?: string; icon?: string | undefined; memberIds?: ID[] }): void
  /** Удалить доску вместе с её колонками и задачами */
  deleteBoard(id: ID): void
  /** Фон доски (id пресета) по ключу доски (см. boardBgKey) */
  boardBackground(key: string): string | undefined
  setBoardBackground(key: string, bg: string): void
  /** Проект задачи, а у задачи своей доски — доска (для аватарки на карточке) */
  tagOf(card: Card): Pick<Project, 'name' | 'icon'> | undefined

  // Колонки (набор и порядок фиксированы: добавлять, удалять и переставлять нельзя)
  renameColumn(id: ID, title: string): void
  setColumnRole(id: ID, role: ColumnRole | undefined): void
  setColumnColor(id: ID, color: string | undefined): void
  /** Разовая сортировка карточек колонки (порядок сохраняется в cardIds) */
  sortColumn(id: ID, by: 'due' | 'created' | 'priority'): void

  // Карточки
  /** Новая карточка в колонке; tag — сразу в проект или на свою доску */
  addCard(columnId: ID, title: string, tag?: { projectId?: ID; boardId?: ID }): ID
  updateCard(id: ID, patch: Partial<Omit<Card, 'id' | 'createdAt' | 'updatedAt' | 'attachments'>>): void
  deleteCard(id: ID): void
  moveCard(id: ID, toColumnId: ID, toIndex: number): void
  /** Отметить выполненной/невыполненной; при done=true переносит в колонку «Готово», если она задана */
  setCardDone(id: ID, done: boolean): void
  /** Приоритет по матрице Эйзенхауэра (undefined — снять с матрицы) */
  setPriority(id: ID, priority: EisenhowerQuadrant | undefined): void

  // Повторяющиеся (регулярные) задачи
  series: Series[]
  seriesById(id: ID): Series | undefined
  /** Живые экземпляры повторяющихся задач (карточки со seriesId) */
  recurringCards(): Card[]
  addSeries(input: SeriesInput): void
  updateSeries(id: ID, input: SeriesInput): void
  deleteSeries(id: ID): void
  /** Сделать встречу повторяющейся (или изменить правило) — генерирует будущие экземпляры */
  applyMeetingRecurrence(cardId: ID, rule: RecurrenceRule): void
  /** Отключить повторение у встречи: убрать серию и будущие экземпляры, текущую оставить */
  stopMeetingRecurrence(cardId: ID): void
  /** Пополнить будущие экземпляры повторяющихся встреч (вызывается при загрузке) */
  topUpMeetings(): void

  // Чек-лист
  addChecklistItem(cardId: ID, text: string): void
  updateChecklistItem(cardId: ID, itemId: ID, patch: Partial<ChecklistItem>): void
  removeChecklistItem(cardId: ID, itemId: ID): void

  // Комментарии
  addComment(cardId: ID, html: string): void
  updateComment(cardId: ID, commentId: ID, html: string): void
  removeComment(cardId: ID, commentId: ID): void

  // Календарь
  scheduleCard(id: ID, date: string | null, start?: string | null, durationMin?: number): void
  /** Многодневная задача: диапазон [startKey, endKey]. Если endKey > startKey — тянется
   *  на несколько дней (без времени); иначе — обычный однодневный «весь день». */
  setCardSpan(id: ID, startKey: string, endKey: string): void

  // Зависимости между задачами (Гант). blockerId должен быть готов раньше blockedId.
  /** Добавить зависимость: blockerId блокирует blockedId (blockedId ждёт blockerId).
   *  Игнорирует дубли, само-ссылку и рёбра, образующие цикл. */
  addDependency(blockerId: ID, blockedId: ID): void
  /** Убрать зависимость blockerId → blockedId. */
  removeDependency(blockerId: ID, blockedId: ID): void

  // Вложения
  uploadAttachment(cardId: ID, file: File): Promise<void>
  removeAttachment(cardId: ID, attId: ID): Promise<void>
  downloadAttachment(att: Attachment): Promise<void>
  /** Содержимое вложения (для показа картинок) */
  attachmentBlob(att: Attachment): Promise<Blob>

  // Заметки
  /** Живые заметки, ВИДИМЫЕ текущему участнику (заметки закрытых для него проектов
   *  скрыты): закреплённые сверху, дальше — по дате изменения (новые выше) */
  notes: Note[]
  note(id: ID): Note | undefined
  /** Новая заметка; projectId — сразу отнести к проекту */
  addNote(projectId?: ID): ID
  /** projectId: null — снять проект (заметку видят все) */
  updateNote(id: ID, patch: { title?: string; html?: string; projectId?: ID | null }): void
  setNotePinned(id: ID, pinned: boolean): void
  /** Удалить заметку (надгробие) вместе с файлами вложений */
  deleteNote(id: ID): void
  /** Загрузить файл и добавить в заметку. meta.id — заранее выбранный id (узел в тексте уже вставлен). */
  uploadNoteAttachment(noteId: ID, file: File, meta: { id: ID; thumb?: string; w?: number; h?: number }): Promise<void>
  /** Уход из заметки: пустую удаляем, а вложения, убранные из текста, стираем вместе с файлами */
  cleanupNote(id: ID): void

  // CRM. Сделки и партнёры с проектом видят те, кому виден проект; без проекта — все.
  // Записи истории видны вместе со своей сделкой / партнёром.
  /** Живые сделки, видимые участнику (в порядке создания) */
  deals: Deal[]
  deal(id: ID): Deal | undefined
  addDeal(init: Partial<Omit<Deal, 'id' | 'createdAt' | 'updatedAt'>>): ID
  /** Пустая строка / undefined в патче — поле очищается. Смена этапа сама пишет запись
   *  «Смена этапа» в историю и заполняет пустые даты (КП, выигрыша / проигрыша). */
  updateDeal(id: ID, patch: Partial<Omit<Deal, 'id' | 'createdAt' | 'updatedAt'>>): void
  /** Удалить сделку (надгробие) вместе с её историей */
  deleteDeal(id: ID): void
  /** Комментарии к сделке — как у задач: писать может любой, править и удалять — только свои */
  addDealComment(dealId: ID, html: string): void
  updateDealComment(dealId: ID, commentId: ID, html: string): void
  removeDealComment(dealId: ID, commentId: ID): void
  /** Живые записи «Задачи и история», видимые участнику (новые выше) */
  crmRecords: CrmRecord[]
  addCrmRecord(init: Partial<Omit<CrmRecord, 'id' | 'createdAt' | 'updatedAt'>>): ID
  updateCrmRecord(id: ID, patch: Partial<Omit<CrmRecord, 'id' | 'createdAt' | 'updatedAt'>>): void
  deleteCrmRecord(id: ID): void
  /** Живые компании (раздел «Компании», в данных — partners), видимые участнику */
  partners: Partner[]
  partner(id: ID): Partner | undefined
  addPartner(init: Partial<Omit<Partner, 'id' | 'createdAt' | 'updatedAt'>>): ID
  updatePartner(id: ID, patch: Partial<Omit<Partner, 'id' | 'createdAt' | 'updatedAt'>>): void
  /** Удалить партнёра (надгробие); ссылки сделок на него снимаются */
  deletePartner(id: ID): void
  /** Живые контакты, видимые участнику */
  contacts: Contact[]
  contact(id: ID): Contact | undefined
  addContact(init: Partial<Omit<Contact, 'id' | 'createdAt' | 'updatedAt'>>): ID
  /** Переименование контакта обновляет имя во всех его сделках */
  updateContact(id: ID, patch: Partial<Omit<Contact, 'id' | 'createdAt' | 'updatedAt'>>): void
  /** Удалить контакт; в сделках остаётся только имя */
  deleteContact(id: ID): void
  /** Компания и контакт сделки, введённые текстом, — в справочники: находит такие же
   *  по названию / имени или заводит новые и связывает со сделкой. */
  ensureDealLinks(dealId: ID): void
  /** Правка контакта прямо из карточки сделки: если контакт ещё не в справочнике
   *  (имя только что ввели), он заводится тут же */
  updateDealContact(dealId: ID, patch: Partial<Pick<Contact, 'role' | 'phone' | 'email'>>): void
  /** То же для всех сделок — перенос данных, заведённых до справочников компаний и контактов */
  migrateCrmLinks(): void

  flush(): Promise<void>
  refresh(): Promise<void>
}

let activeEngine: SyncEngine | null = null

/** Есть несохранённые правки (например, перед тихой перезагрузкой для обновления) */
export function hasUnsavedChanges(): boolean {
  return !!activeEngine?.busy
}

const StoreContext = createContext<BoardStore | null>(null)
const EngineContext = createContext<SyncEngine | null>(null)

export function BoardProvider({ adapter, children }: { adapter: StorageAdapter; children: React.ReactNode }) {
  const engine = useMemo(() => new SyncEngine(adapter), [adapter])

  useEffect(() => {
    activeEngine = engine
    void engine.start()
    return () => {
      engine.stop()
      if (activeEngine === engine) activeEngine = null
    }
  }, [engine])

  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot)

  const store = useMemo<BoardStore | null>(() => {
    if (!snap.data) return null
    return buildStore(engine, snap)
  }, [engine, snap])

  return (
    <EngineContext.Provider value={engine}>
      <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
    </EngineContext.Provider>
  )
}

/** Статус синхронизации до того, как данные загрузились */
export function useSyncMeta(): { status: SyncStatus; lastError: string | null } {
  const engine = useContext(EngineContext)
  if (!engine) throw new Error('useSyncMeta вне BoardProvider')
  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot)
  return { status: snap.status, lastError: snap.lastError }
}

export function useBoard(): BoardStore {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useBoard вызван до загрузки данных или вне BoardProvider')
  return store
}

/** Как useBoard, но возвращает null, пока данные не загрузились */
export function useMaybeBoard(): BoardStore | null {
  return useContext(StoreContext)
}

/** Удаление файлов вложений в хранилище (в фоне; ошибки — только в консоль). */
function deleteFiles(engine: SyncEngine, files: Attachment[]): void {
  for (const att of files) {
    engine.adapter.deleteAttachment(att).catch((e) => console.warn('Не удалось удалить файл вложения', e))
  }
}

function touch(e: { updatedAt: string }): void {
  e.updatedAt = nowISO()
}

/** CRM в черновике immer (создаёт пустую, если её ещё нет) */
function crmOf(d: BoardData): CrmData {
  if (!d.crm) d.crm = { deals: {}, records: {}, partners: {} }
  if (!d.crm.deals) d.crm.deals = {}
  if (!d.crm.records) d.crm.records = {}
  if (!d.crm.partners) d.crm.partners = {}
  if (!d.crm.contacts) d.crm.contacts = {}
  return d.crm
}

/** Постоянный id по тексту: одна и та же компания / контакт, заведённые при переносе
 *  на двух устройствах, получают один id и при синхронизации не двоятся. */
function stableId(prefix: string, text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${prefix}-${(h >>> 0).toString(36)}`
}

const normName = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** Телефон / email одной строкой (как в старых сделках) → отдельно телефон и email */
function splitContactInfo(info: string): { phone?: string; email?: string } {
  const emails = info.match(/[^\s,;]+@[^\s,;]+/g) ?? []
  const phone = emails.reduce((t, e) => t.replace(e, ' '), info).replace(/[\s,;/]+$/g, '').replace(/^[\s,;/]+/g, '').replace(/\s{2,}/g, ' ').trim()
  return { ...(phone ? { phone } : {}), ...(emails.length ? { email: emails.join(', ') } : {}) }
}

/**
 * Связать сделку с компанией и контактом из справочников по тексту в её полях.
 * touchDeal = false — при переносе старых данных: сделку не помечаем изменённой, чтобы
 * не перебить чужую правку при синхронизации (перенос на всех устройствах одинаков).
 */
function linkDeal(crm: CrmData, deal: Deal, identity: Member | null, touchDeal: boolean): void {
  const contacts = (crm.contacts ??= {})
  const ts = nowISO()
  let changed = false
  const live = <T extends { deleted?: boolean }>(x: T | undefined): T | undefined => (x && !x.deleted ? x : undefined)

  // Компания
  const name = deal.company.trim()
  const linked = live(deal.partnerId ? crm.partners[deal.partnerId] : undefined)
  if (name && (!linked || normName(linked.name) !== normName(name))) {
    // В старых версиях поле «Партнёр» было отдельным: запомним его в истории сделки
    if (linked) {
      const rid = stableId('rec', `partner|${deal.id}`)
      if (!crm.records[rid])
        crm.records[rid] = { id: rid, dealId: deal.id, date: deal.createdAt.slice(0, 10), type: 'other', result: `Партнёр сделки: ${linked.name}`, status: 'done', createdAt: ts, updatedAt: ts }
    }
    let company = Object.values(crm.partners).find((p) => !p.deleted && normName(p.name) === normName(name))
    if (!company) {
      const id = stableId('co', normName(name))
      company = { id, name, kind: 'client', status: 'contact', createdAt: ts, updatedAt: ts }
      if (identity) company.ownerId = identity.id
      if (deal.projectId) company.projectId = deal.projectId
      crm.partners[id] = company
    }
    deal.partnerId = company.id
    changed = true
  } else if (!name && linked) {
    deal.company = linked.name
    changed = true
  } else if (deal.partnerId && !linked) {
    delete deal.partnerId
    changed = true
  }

  // Контактное лицо
  const contactName = deal.contactName?.trim() || (deal.contactInfo?.trim() ? 'Без имени' : '')
  const linkedContact = live(deal.contactId ? contacts[deal.contactId] : undefined)
  if (contactName && !linkedContact) {
    const same = Object.values(contacts).filter((c) => !c.deleted && normName(c.name) === normName(contactName))
    let contact = same.find((c) => c.companyId === deal.partnerId) ?? same.find((c) => !c.companyId)
    if (!contact) {
      const id = stableId('ct', `${deal.partnerId ?? ''}|${normName(contactName)}`)
      contact = { id, name: contactName, ...splitContactInfo(deal.contactInfo ?? ''), createdAt: ts, updatedAt: ts }
      if (deal.partnerId) contact.companyId = deal.partnerId
      if (deal.projectId) contact.projectId = deal.projectId
      if (identity) contact.createdBy = identity.id
      contacts[id] = contact
    }
    deal.contactId = contact.id
    deal.contactName = contact.name
    changed = true
  } else if (deal.contactId && !linkedContact) {
    delete deal.contactId
    changed = true
  }
  if (changed && touchDeal) touch(deal)
}

/** Нужно ли связывать сделку со справочниками (есть текст без ссылки или ссылка битая) */
function dealNeedsLinks(crm: CrmData, d: Deal): boolean {
  const p = d.partnerId ? crm.partners[d.partnerId] : undefined
  const c = d.contactId ? crm.contacts?.[d.contactId] : undefined
  if (d.partnerId && (!p || p.deleted)) return true
  if (d.contactId && (!c || c.deleted)) return true
  if (d.company.trim() && (!p || normName(p.name) !== normName(d.company))) return true
  return !d.contactId && !!(d.contactName?.trim() || d.contactInfo?.trim())
}

/** Обязательные текстовые поля сущностей CRM: их не удаляем, а держим пустой строкой */
const CRM_REQUIRED = new Set(['company', 'name'])

/** Комментарий от текущего участника — в конец списка (задачи или сделки). */
function pushComment(target: { comments?: Comment[] }, html: string, identity: Member | null): void {
  const ts = nowISO()
  const comment: Comment = {
    id: uid(),
    ...(identity ? { authorId: identity.id } : {}),
    authorName: identity?.name ?? 'Аноним',
    html,
    createdAt: ts,
    updatedAt: ts,
  }
  if (!target.comments) target.comments = []
  target.comments.push(comment)
}

/** Правка своего комментария. true — что-то изменилось. */
function editComment(target: { comments?: Comment[] }, commentId: ID, html: string, identity: Member | null): boolean {
  const c = target.comments?.find((x) => x.id === commentId)
  if (!c || c.deleted) return false
  // Редактировать можно только свои комментарии
  if (identity && c.authorId && c.authorId !== identity.id) return false
  const ts = nowISO()
  c.html = html
  c.updatedAt = ts
  c.editedAt = ts
  return true
}

/** Удаление своего комментария (надгробие). true — что-то изменилось. */
function dropComment(target: { comments?: Comment[] }, commentId: ID, identity: Member | null): boolean {
  const c = target.comments?.find((x) => x.id === commentId)
  if (!c || c.deleted) return false
  if (identity && c.authorId && c.authorId !== identity.id) return false
  // Надгробие: сохраняем факт удаления для синхронизации, содержимое стираем
  c.deleted = true
  c.html = ''
  c.updatedAt = nowISO()
  return true
}

/** Применить патч к сущности CRM: пустое значение удаляет поле (JSON не раздувается).
 *  Возвращает, изменилось ли что-нибудь. */
function applyCrmPatch(target: object, patch: object): boolean {
  const t = target as Record<string, unknown>
  let changed = false
  for (const [k, v] of Object.entries(patch)) {
    const empty = v === undefined || v === null || v === ''
    if (empty && CRM_REQUIRED.has(k)) {
      if (t[k] !== '') {
        t[k] = ''
        changed = true
      }
    } else if (empty) {
      if (k in t) {
        delete t[k]
        changed = true
      }
    } else if (t[k] !== v) {
      t[k] = v
      changed = true
    }
  }
  return changed
}

function buildStore(engine: SyncEngine, snap: StoreSnapshot): BoardStore {
  const data = snap.data!
  const liveColumns = data.columns.filter((c) => !c.deleted)
  const activeMembers = data.members.filter((m) => !m.archived)
  const identity = snap.identityId ? data.members.find((m) => m.id === snap.identityId && !m.archived) ?? null : null

  // Доступ к проектам: проект с непустым memberIds видят только его участники.
  // Задачи/встречи/серии закрытого проекта скрываются из всех разделов, поиска и
  // выбора проекта. «Без проекта» и проекты без списка участников видят все.
  const allProjects = (data.projects ?? []).filter((p) => !p.deleted)
  const visibleProjects = allProjects.filter(
    (p) => !p.memberIds?.length || (identity !== null && p.memberIds.includes(identity.id)),
  )
  const hiddenProjectIds = new Set(allProjects.filter((p) => !visibleProjects.includes(p)).map((p) => p.id))
  // Личные задачи (без проекта) видят только их исполнители и автор. Если нет ни
  // исполнителей, ни автора (старые карточки) — владельца не определить, видят все.
  const isOwn = (assigneeIds: ID[], createdBy?: ID): boolean => {
    if (assigneeIds.length === 0 && !createdBy) return true
    return identity !== null && (assigneeIds.includes(identity.id) || createdBy === identity.id)
  }
  // Свои доски: с непустым memberIds видят только отмеченные. Задачи доски видны
  // тем, кому видна доска (личными они не считаются — это общая доска процесса).
  const visibleBoards = (data.boards ?? []).filter(
    (b) => !b.deleted && (!b.memberIds?.length || (identity !== null && b.memberIds.includes(identity.id))),
  )
  const visibleBoardIds = new Set(visibleBoards.map((b) => b.id))
  const cardVisible = (c: Card): boolean =>
    c.boardId
      ? visibleBoardIds.has(c.boardId)
      : c.projectId
        ? !hiddenProjectIds.has(c.projectId)
        : isOwn(c.assigneeIds, c.createdBy)
  // Заметки — по тому же правилу: без проекта видят все, с проектом — кому виден проект
  // Заметки: с проектом — кому виден проект; без проекта — личная заметка, её видит
  // только автор (у старых заметок без автора владельца не определить — видят все)
  const noteVisible = (n: Note): boolean =>
    n.projectId ? !hiddenProjectIds.has(n.projectId) : !n.authorId || (identity !== null && n.authorId === identity.id)

  // CRM: с проектом — кому виден проект; без проекта — всем (общая база продаж)
  const crmVisible = (x: { projectId?: ID }): boolean => !x.projectId || !hiddenProjectIds.has(x.projectId)
  const crm = data.crm
  const dealOk = (id: ID | undefined): boolean => {
    if (!id) return true
    const dl = crm?.deals?.[id]
    return !!dl && !dl.deleted && crmVisible(dl)
  }
  const partnerOk = (id: ID | undefined): boolean => {
    if (!id) return true
    const p = crm?.partners?.[id]
    return !!p && !p.deleted && crmVisible(p)
  }

  const getCard = (id: ID): Card | undefined => {
    const c = data.cards[id]
    return c && !c.deleted && cardVisible(c) ? c : undefined
  }

  return {
    data,
    fresh: snap.fresh,
    status: snap.status,
    lastSyncAt: snap.lastSyncAt,
    lastError: snap.lastError,

    members: activeMembers,
    projects: visibleProjects,
    allProjects,
    columns: liveColumns,
    card: getCard,
    cardsInColumn: (columnId) => {
      const col = liveColumns.find((c) => c.id === columnId)
      if (!col) return []
      return col.cardIds.map((id) => getCard(id)).filter((c): c is Card => !!c)
    },
    liveCards: () => Object.values(data.cards).filter((c) => !c.deleted && cardVisible(c)),
    allLiveCards: () => Object.values(data.cards).filter((c) => !c.deleted),

    series: Object.values(data.series ?? {}).filter(
      (s) => !s.deleted && (s.projectId ? !hiddenProjectIds.has(s.projectId) : isOwn(s.assigneeIds, s.createdBy)),
    ),
    seriesById: (id) => data.series?.[id],
    recurringCards: () => Object.values(data.cards).filter((c) => !c.deleted && !!c.seriesId && cardVisible(c)),

    identity,
    setIdentity: (id) => engine.setIdentity(id),

    addMember: (name, color) => {
      const ts = nowISO()
      const member: Member = { id: uid(), name: name.trim(), color, createdAt: ts, updatedAt: ts }
      engine.update((d) => {
        d.members.push(member)
      })
      return member
    },
    updateMember: (id, patch) =>
      engine.update((d) => {
        const m = d.members.find((x) => x.id === id)
        if (!m) return
        Object.assign(m, patch)
        touch(m)
      }),
    archiveMember: (id) =>
      engine.update((d) => {
        const m = d.members.find((x) => x.id === id)
        if (!m) return
        m.archived = true
        touch(m)
      }),

    addProject: () => {
      const ts = nowISO()
      const id = uid()
      engine.update((d) => {
        if (!d.projects) d.projects = []
        d.projects.push({ id, name: '', createdAt: ts, updatedAt: ts })
      })
      return id
    },
    updateProject: (id, patch) =>
      engine.update((d) => {
        const p = d.projects?.find((x) => x.id === id)
        if (!p || p.deleted) return
        if (patch.name !== undefined) p.name = patch.name
        if ('icon' in patch) {
          if (patch.icon) p.icon = patch.icon
          else delete p.icon
        }
        if (patch.tgGroupId !== undefined) {
          const g = patch.tgGroupId.trim()
          if (g) p.tgGroupId = g
          else delete p.tgGroupId
        }
        if (patch.memberIds !== undefined) {
          if (patch.memberIds.length) p.memberIds = [...patch.memberIds]
          else delete p.memberIds // пустой список = проект видят все
        }
        touch(p)
      }),
    deleteProject: (id) =>
      engine.update((d) => {
        const p = d.projects?.find((x) => x.id === id)
        if (!p || p.deleted) return
        p.deleted = true
        touch(p)
        // Снимаем проект с карточек и серий, чтобы они не «висели» на удалённом
        for (const c of Object.values(d.cards)) {
          if (c.projectId === id) {
            delete c.projectId
            touch(c)
          }
        }
        for (const s of Object.values(d.series ?? {})) {
          if (s.projectId === id) {
            delete s.projectId
            touch(s)
          }
        }
        for (const n of Object.values(d.notes ?? {})) {
          if (n.projectId === id) {
            delete n.projectId
            touch(n)
          }
        }
        for (const x of [...Object.values(d.crm?.deals ?? {}), ...Object.values(d.crm?.partners ?? {}), ...Object.values(d.crm?.contacts ?? {})]) {
          if (x.projectId === id) {
            delete x.projectId
            touch(x)
          }
        }
      }),

    boards: visibleBoards,
    addBoard: (init) => {
      const ts = nowISO()
      const id = uid()
      engine.update((d) => {
        if (!d.boards) d.boards = []
        d.boards.push({
          id,
          name: init.name.trim() || 'Новая доска',
          ...(init.icon ? { icon: init.icon } : {}),
          ...(init.memberIds.length ? { memberIds: [...init.memberIds] } : {}),
          createdAt: ts,
          updatedAt: ts,
        })
      })
      return id
    },
    updateBoard: (id, patch) =>
      engine.update((d) => {
        const b = d.boards?.find((x) => x.id === id)
        if (!b || b.deleted) return
        if (patch.name !== undefined) b.name = patch.name
        if ('icon' in patch) {
          if (patch.icon) b.icon = patch.icon
          else delete b.icon
        }
        if (patch.memberIds !== undefined) {
          if (patch.memberIds.length) b.memberIds = [...patch.memberIds]
          else delete b.memberIds // пустой список = доску видят все
        }
        touch(b)
      }),
    boardBackground: (key) => data.boardBackgrounds?.[key]?.bg,
    setBoardBackground: (key, bg) =>
      engine.update((d) => {
        if (!d.boardBackgrounds) d.boardBackgrounds = {}
        d.boardBackgrounds[key] = { bg, updatedAt: nowISO() }
      }),
    deleteBoard: (id) =>
      engine.update((d) => {
        const b = d.boards?.find((x) => x.id === id)
        if (!b || b.deleted) return
        b.deleted = true
        touch(b)
        for (const c of Object.values(d.cards)) {
          if (c.boardId === id && !c.deleted) {
            c.deleted = true
            touch(c)
            const col = d.columns.find((x) => x.id === c.columnId)
            if (col) {
              col.cardIds = col.cardIds.filter((x) => x !== c.id)
              touch(col)
            }
          }
        }
      }),
    tagOf: (card) => {
      if (card.boardId) return visibleBoards.find((b) => b.id === card.boardId)
      return card.projectId ? visibleProjects.find((p) => p.id === card.projectId) : undefined
    },

    renameColumn: (id, title) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id)
        if (!col) return
        col.title = title.trim() || col.title
        touch(col)
      }),
    setColumnRole: (id, role) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id)
        if (!col) return
        if (role) col.role = role
        else delete col.role
        touch(col)
        // Приводим отметку «выполнено» у карточек колонки в соответствие с ролью
        for (const cardId of col.cardIds) {
          const card = d.cards[cardId]
          if (!card || card.deleted) continue
          const shouldBeDone = role === 'done'
          if (!!card.done !== shouldBeDone && (role === 'done' || card.done)) {
            card.done = shouldBeDone
            touch(card)
          }
        }
      }),
    setColumnColor: (id, color) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id)
        if (!col) return
        if (color) col.color = color
        else delete col.color
        touch(col)
      }),
    sortColumn: (id, by) =>
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === id)
        if (!col) return
        const live = col.cardIds
          .map((cid) => d.cards[cid])
          .filter((c): c is Card => !!c && !c.deleted)
        const dueKey = (c: Card) => (c.date ? `${c.date}T${c.start ?? '99:99'}` : '￿') // без даты — в конец
        // Приоритет: q1 (срочно и важно) → q4 (не срочно, не важно), без приоритета — в конец
        const RANK: Record<string, number> = { q1: 0, q2: 1, q3: 2, q4: 3 }
        const prioRank = (c: Card) => (c.priority ? RANK[c.priority] : 4)
        live.sort((a, b) => {
          if (by === 'created') return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
          if (by === 'priority') return prioRank(a) - prioRank(b) || a.createdAt.localeCompare(b.createdAt)
          return dueKey(a).localeCompare(dueKey(b)) || a.createdAt.localeCompare(b.createdAt)
        })
        col.cardIds = live.map((c) => c.id)
        touch(col)
      }),
    addCard: (columnId, title, tag) => {
      const id = uid()
      engine.update((d) => {
        const col = d.columns.find((c) => c.id === columnId && !c.deleted)
        if (!col) return
        const ts = nowISO()
        d.cards[id] = {
          id,
          title: title.trim() || 'Без названия',
          description: '',
          columnId,
          assigneeIds: [],
          checklist: [],
          attachments: [],
          ...(tag?.boardId ? { boardId: tag.boardId } : tag?.projectId ? { projectId: tag.projectId } : {}),
          ...(identity ? { createdBy: identity.id } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
        col.cardIds.push(id)
        touch(col)
      })
      return id
    },
    updateCard: (id, patch) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        Object.assign(card, patch)
        touch(card)
        // Повторяющаяся встреча: название/описание/ответственные/ссылка одинаковы
        // у всех экземпляров серии — распространяем правку на серию и остальные.
        if (card.kind === 'meeting' && card.seriesId && ('title' in patch || 'description' in patch || 'assigneeIds' in patch || 'meetingUrl' in patch || 'projectId' in patch)) {
          const s = d.series?.[card.seriesId]
          if (s && !s.deleted) {
            s.title = card.title
            s.description = card.description
            s.assigneeIds = [...card.assigneeIds]
            if (card.meetingUrl) s.meetingUrl = card.meetingUrl
            else delete s.meetingUrl
            if (card.projectId) s.projectId = card.projectId
            else delete s.projectId
            touch(s)
            applySharedToInstances(d, s)
          }
        }
        // Регулярная задача: правка в календаре уходит в шаблон серии («Повтор»)
        if (card.seriesId && card.kind !== 'meeting' && SERIES_SHARED_KEYS.some((k) => k in patch)) {
          syncTaskSeriesFromCard(d, card)
        }
      }),
    deleteCard: (id) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card) return
        // Удаление одного экземпляра повторяющейся встречи: запоминаем дату как
        // исключение, иначе автопополнение серии создаст встречу на неё заново.
        const s = card.seriesId ? d.series?.[card.seriesId] : undefined
        if (s && s.kind === 'meeting' && !s.deleted && card.date) {
          if (!s.exdates) s.exdates = []
          if (!s.exdates.includes(card.date)) {
            s.exdates.push(card.date)
            touch(s)
          }
        }
        card.deleted = true
        touch(card)
        const col = d.columns.find((c) => c.id === card.columnId)
        if (col) {
          col.cardIds = col.cardIds.filter((x) => x !== id)
          touch(col)
        }
        // Снимаем зависимости, ссылающиеся на удалённую задачу
        for (const other of Object.values(d.cards)) {
          if (other.blockedBy?.includes(id)) {
            other.blockedBy = other.blockedBy.filter((x) => x !== id)
            if (other.blockedBy.length === 0) delete other.blockedBy
            touch(other)
          }
        }
      }),
    moveCard: (id, toColumnId, toIndex) =>
      engine.update((d) => {
        const card = d.cards[id]
        const to = d.columns.find((c) => c.id === toColumnId && !c.deleted)
        if (!card || card.deleted || !to) return
        const from = d.columns.find((c) => c.id === card.columnId)
        if (from) {
          from.cardIds = from.cardIds.filter((x) => x !== id)
          if (from.id !== to.id) touch(from)
        }
        // На случай рассинхрона убираем дубликаты
        to.cardIds = to.cardIds.filter((x) => x !== id)
        to.cardIds.splice(clamp(toIndex, 0, to.cardIds.length), 0, id)
        card.columnId = toColumnId
        // Перемещение в колонку с ролью синхронизирует отметку «выполнено»:
        // в «Готово» → выполнено; в любую другую колонку с ролью → не выполнено.
        const wasDone = !!card.done
        if (to.role === 'done') card.done = true
        else if (to.role) card.done = false
        if (card.done && !wasDone) engine.requestCelebrate() // задача стала «Готово» → конфетти
        touch(card)
        touch(to)
      }),
    setCardDone: (id, done) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        const wasDone = !!card.done
        card.done = done
        if (done && !wasDone) engine.requestCelebrate() // задача выполнена → конфетти
        touch(card)
        if (!done) {
          // Отмена выполнения повторяющейся задачи — «шаг назад»: задача снова
          // становится активной, а автоматически созданный следующий экземпляр
          // (тот, что появился при отметке «выполнено») удаляется.
          if (card.seriesId) {
            for (const c of Object.values(d.cards)) {
              if (c.seriesId === card.seriesId && !c.deleted && !c.done && c.id !== id) {
                c.deleted = true
                touch(c)
              }
            }
          }
          return
        }

        // Экземпляр повторяющейся задачи: не переносим на доску, а порождаем
        // следующий экземпляр и подчищаем старые выполненные.
        if (card.seriesId) {
          const s = d.series?.[card.seriesId]
          if (s && !s.deleted) {
            // Старая серия без шаблона чек-листа: актуальное содержимое — в экземпляре,
            // переносим его в серию, чтобы следующее повторение его унаследовало.
            if (isTaskSeries(s) && s.checklist === undefined) syncTaskSeriesFromCard(d, card)
            const hasActive = Object.values(d.cards).some(
              (c) => c.seriesId === card.seriesId && !c.deleted && !c.done && c.id !== id,
            )
            if (!hasActive) {
              const nextKey = nextOccurrence(card.date ?? toDateKey(new Date()), s.rule)
              if (nextKey) {
                const inst = makeInstance(card.seriesId, s, nextKey, nowISO())
                d.cards[inst.id] = inst
              }
            }
            const completed = Object.values(d.cards)
              .filter((c) => c.seriesId === card.seriesId && !c.deleted && c.done)
              .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
            for (let i = 0; i < completed.length - MAX_DONE_INSTANCES; i++) {
              completed[i].deleted = true
              touch(completed[i])
            }
          }
          return
        }

        // Обычная задача: переносим в колонку с ролью «Готово», если она есть
        const doneCol = d.columns.find((c) => !c.deleted && c.role === 'done')
        if (!doneCol || card.columnId === doneCol.id) return
        const from = d.columns.find((c) => c.id === card.columnId)
        if (from) {
          from.cardIds = from.cardIds.filter((x) => x !== id)
          touch(from)
        }
        doneCol.cardIds = doneCol.cardIds.filter((x) => x !== id)
        doneCol.cardIds.push(id)
        card.columnId = doneCol.id
        touch(doneCol)
      }),
    setPriority: (id, priority) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        if (priority) card.priority = priority
        else delete card.priority
        touch(card)
        if (card.seriesId) syncTaskSeriesFromCard(d, card)
      }),
    addSeries: (input) =>
      engine.update((d) => {
        const ts = nowISO()
        const sid = uid()
        if (!d.series) d.series = {}
        const s: Series = {
          id: sid,
          title: input.title.trim() || 'Регулярная задача',
          description: input.description ?? '',
          assigneeIds: [...input.assigneeIds],
          rule: input.rule,
          ...(input.projectId ? { projectId: input.projectId } : {}),
          ...(identity ? { createdBy: identity.id } : {}),
          ...(input.start ? { start: input.start, durationMin: input.durationMin ?? 60 } : {}),
          checklist: (input.checklist ?? [])
            .filter((i) => i.text.trim())
            .map((i) => ({ id: i.id, text: i.text.trim(), done: false, updatedAt: ts })),
          ...(input.priority ? { priority: input.priority } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
        d.series[sid] = s
        const firstKey = firstOccurrence(toDateKey(new Date()), s.rule)
        if (firstKey) {
          const inst = makeInstance(sid, s, firstKey, ts)
          d.cards[inst.id] = inst
        }
      }),
    updateSeries: (id, input) =>
      engine.update((d) => {
        const s = d.series?.[id]
        if (!s || s.deleted) return
        const ts = nowISO()
        adoptLegacyTemplate(d, s)
        const ruleChanged = JSON.stringify(input.rule) !== JSON.stringify(s.rule)
        // Время у каждого повторения может быть своим (перенесли в календаре) —
        // переписываем его у активного экземпляра, только если время серии изменили.
        const timeChanged =
          (input.start ?? '') !== (s.start ?? '') || (!!input.start && (input.durationMin ?? 60) !== (s.durationMin ?? 60))
        s.title = input.title.trim() || s.title
        s.description = input.description ?? ''
        s.assigneeIds = [...input.assigneeIds]
        s.rule = input.rule
        if (input.projectId) s.projectId = input.projectId
        else delete s.projectId
        if (input.start) {
          s.start = input.start
          s.durationMin = input.durationMin ?? 60
        } else {
          delete s.start
          delete s.durationMin
        }
        if (input.checklist) {
          const prev = new Map((s.checklist ?? []).map((i) => [i.id, i]))
          s.checklist = input.checklist
            .filter((i) => i.text.trim())
            .map((i) => {
              const text = i.text.trim()
              const old = prev.get(i.id)
              return { id: i.id, text, done: false, updatedAt: old && old.text === text ? old.updatedAt : ts }
            })
        }
        if ('priority' in input) {
          if (input.priority) s.priority = input.priority
          else delete s.priority
        }
        touch(s)
        // Общие поля — во все активные экземпляры (галочки чек-листа сохраняются)
        if (s.kind !== 'meeting') applySeriesToTaskInstances(d, s)
        // Дата/время — только если поменяли правило/время серии
        const active = Object.values(d.cards).find((c) => c.seriesId === id && !c.deleted && !c.done)
        if (active && (timeChanged || ruleChanged)) {
          if (timeChanged) {
            if (s.start) {
              active.start = s.start
              active.durationMin = s.durationMin
            } else {
              delete active.start
              delete active.durationMin
            }
          }
          if (ruleChanged) {
            const k = firstOccurrence(toDateKey(new Date()), s.rule)
            if (k) active.date = k
          }
          touch(active)
        }
      }),
    deleteSeries: (id) =>
      engine.update((d) => {
        const s = d.series?.[id]
        if (!s) return
        s.deleted = true
        touch(s)
        for (const c of Object.values(d.cards)) {
          if (c.seriesId === id && !c.deleted) {
            c.deleted = true
            touch(c)
          }
        }
      }),

    // ---------- Повторяющиеся встречи ----------
    applyMeetingRecurrence: (cardId, rule) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        const ts = nowISO()
        let s = card.seriesId ? d.series?.[card.seriesId] : undefined
        if (s && s.kind === 'meeting' && !s.deleted) {
          // Обновляем существующую серию-встречу по данным карточки + новое правило
          s.rule = rule
          s.title = card.title
          s.description = card.description
          s.assigneeIds = [...card.assigneeIds]
          if (card.meetingUrl) s.meetingUrl = card.meetingUrl
          else delete s.meetingUrl
          if (card.projectId) s.projectId = card.projectId
          else delete s.projectId
          if (card.start) {
            s.start = card.start
            s.durationMin = card.durationMin ?? 60
          } else {
            delete s.start
            delete s.durationMin
          }
          touch(s)
        } else {
          // Создаём новую серию-встречу из текущей карточки
          if (!d.series) d.series = {}
          const sid = uid()
          s = {
            id: sid,
            kind: 'meeting',
            title: card.title,
            description: card.description,
            assigneeIds: [...card.assigneeIds],
            rule,
            ...(card.meetingUrl ? { meetingUrl: card.meetingUrl } : {}),
            ...(card.projectId ? { projectId: card.projectId } : {}),
            ...(card.createdBy ? { createdBy: card.createdBy } : {}),
            ...(card.start ? { start: card.start, durationMin: card.durationMin ?? 60 } : {}),
            createdAt: ts,
            updatedAt: ts,
          }
          d.series[sid] = s
          card.seriesId = sid
          touch(card)
        }
        topUpMeetingSeries(d, s)
      }),
    stopMeetingRecurrence: (cardId) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || !card.seriesId) return
        const sid = card.seriesId
        const s = d.series?.[sid]
        if (s) {
          s.deleted = true
          touch(s)
        }
        // Удаляем будущие экземпляры этой серии, текущую карточку оставляем разовой
        const today = toDateKey(new Date())
        for (const c of Object.values(d.cards)) {
          if (c.seriesId === sid && c.id !== cardId && !c.deleted && (c.date ?? '') >= today) {
            c.deleted = true
            touch(c)
          }
        }
        delete card.seriesId
        touch(card)
      }),
    topUpMeetings: () =>
      engine.update((d) => {
        if (!d.series) return
        for (const s of Object.values(d.series)) topUpMeetingSeries(d, s)
      }),

    addChecklistItem: (cardId, text) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        card.checklist.push({ id: uid(), text: text.trim(), done: false, updatedAt: nowISO() })
        touch(card)
        if (card.seriesId) syncTaskSeriesFromCard(d, card)
      }),
    updateChecklistItem: (cardId, itemId, patch) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        const item = card.checklist.find((i) => i.id === itemId)
        if (!item) return
        Object.assign(item, patch)
        item.updatedAt = nowISO()
        touch(card)
        // Текст пункта общий у регулярной задачи, галочка — своя у каждого повторения
        if (card.seriesId && 'text' in patch) syncTaskSeriesFromCard(d, card)
      }),
    removeChecklistItem: (cardId, itemId) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        card.checklist = card.checklist.filter((i) => i.id !== itemId)
        touch(card)
        if (card.seriesId) syncTaskSeriesFromCard(d, card)
      }),

    addComment: (cardId, html) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        pushComment(card, html, identity)
        touch(card)
      }),
    updateComment: (cardId, commentId, html) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (card && !card.deleted && editComment(card, commentId, html, identity)) touch(card)
      }),
    removeComment: (cardId, commentId) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (card && !card.deleted && dropComment(card, commentId, identity)) touch(card)
      }),

    scheduleCard: (id, date, start, durationMin) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        if (date === null) {
          delete card.date
          delete card.endDate
          delete card.start
          delete card.durationMin
        } else {
          card.date = date
          delete card.endDate // однодневное расписание — снимаем многодневный диапазон
          if (start === null) {
            delete card.start
            delete card.durationMin
          } else if (start !== undefined) {
            card.start = start
            card.durationMin = durationMin ?? card.durationMin ?? 60
          } else if (durationMin !== undefined) {
            card.durationMin = durationMin
          }
        }
        touch(card)
      }),
    setCardSpan: (id, startKey, endKey) =>
      engine.update((d) => {
        const card = d.cards[id]
        if (!card || card.deleted) return
        // Нормализуем порядок дат на всякий случай
        const start = startKey <= endKey ? startKey : endKey
        const end = startKey <= endKey ? endKey : startKey
        card.date = start
        if (end > start) {
          card.endDate = end
          // Многодневная задача — «весь день», без конкретного времени
          delete card.start
          delete card.durationMin
        } else {
          delete card.endDate // однодневная — время (если было) сохраняем
        }
        touch(card)
      }),

    addDependency: (blockerId, blockedId) =>
      engine.update((d) => {
        if (blockerId === blockedId) return
        const blocker = d.cards[blockerId]
        const blocked = d.cards[blockedId]
        if (!blocker || blocker.deleted || !blocked || blocked.deleted) return
        if ((blocked.blockedBy ?? []).includes(blockerId)) return // уже есть
        // Защита от циклов: blocker не должен (транзитивно) зависеть от blocked.
        const stack = [blockerId]
        const seen = new Set<ID>()
        while (stack.length) {
          const cur = stack.pop() as ID
          const c = d.cards[cur]
          if (!c || c.deleted) continue
          for (const pred of c.blockedBy ?? []) {
            if (pred === blockedId) return // ребро замкнуло бы цикл
            if (!seen.has(pred)) {
              seen.add(pred)
              stack.push(pred)
            }
          }
        }
        blocked.blockedBy = [...(blocked.blockedBy ?? []), blockerId]
        touch(blocked)
      }),
    removeDependency: (blockerId, blockedId) =>
      engine.update((d) => {
        const blocked = d.cards[blockedId]
        if (!blocked || !blocked.blockedBy?.includes(blockerId)) return
        blocked.blockedBy = blocked.blockedBy.filter((x) => x !== blockerId)
        if (blocked.blockedBy.length === 0) delete blocked.blockedBy
        touch(blocked)
      }),

    uploadAttachment: async (cardId, file) => {
      const att = await engine.adapter.uploadAttachment(cardId, file, snap.identityId ?? undefined)
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        card.attachments.push(att)
        touch(card)
      })
    },
    removeAttachment: async (cardId, attId) => {
      // Берём метаданные из текущего снапшота (обычный замороженный объект),
      // а НЕ из immer-черновика внутри update — тот отзывается после produce.
      const att = data.cards[cardId]?.attachments.find((a) => a.id === attId)
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card) return
        card.attachments = card.attachments.filter((a) => a.id !== attId)
        // Надгробие: иначе слияние с версией, где вложение ещё есть, вернёт его
        card.removedAttachmentIds = [...new Set([...(card.removedAttachmentIds ?? []), attId])]
        touch(card)
      })
      if (att) {
        try {
          await engine.adapter.deleteAttachment(att)
        } catch (e) {
          console.warn('Не удалось удалить файл вложения', e)
        }
      }
    },
    attachmentBlob: (att) => engine.adapter.downloadAttachment(att),

    notes: Object.values(data.notes ?? {})
      .filter((n) => !n.deleted && noteVisible(n))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt)),
    note: (id) => {
      const n = data.notes?.[id]
      return n && !n.deleted && noteVisible(n) ? n : undefined
    },
    addNote: (projectId) => {
      const id = uid()
      const ts = nowISO()
      engine.update((d) => {
        if (!d.notes) d.notes = {}
        d.notes[id] = {
          id,
          title: '',
          html: '',
          attachments: [],
          ...(identity ? { authorId: identity.id } : {}),
          ...(projectId ? { projectId } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
      })
      return id
    },
    updateNote: (id, patch) =>
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted) return
        let changed = false
        if (patch.title !== undefined && patch.title !== n.title) {
          n.title = patch.title
          changed = true
        }
        if (patch.html !== undefined && patch.html !== n.html) {
          n.html = patch.html
          changed = true
        }
        if (patch.projectId !== undefined && patch.projectId !== (n.projectId ?? null)) {
          if (patch.projectId) n.projectId = patch.projectId
          else {
            delete n.projectId
            // Заметка стала личной; у старой заметки без автора им становится тот,
            // кто снял проект, — иначе её видели бы все
            if (!n.authorId && identity) n.authorId = identity.id
          }
          changed = true
        }
        if (changed) touch(n)
      }),
    setNotePinned: (id, pinned) =>
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted || !!n.pinned === pinned) return
        if (pinned) n.pinned = true
        else delete n.pinned
        // updatedAt не трогаем через touch: закрепление не должно поднимать заметку
        // в «Сегодня». Но для слияния (LWW) нужна отметка — сдвигаем на 1 мс вперёд.
        n.updatedAt = new Date(Date.parse(n.updatedAt) + 1).toISOString()
      }),
    deleteNote: (id) => {
      const files: Attachment[] = []
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted) return
        files.push(...n.attachments.map((a) => ({ ...a })))
        n.deleted = true
        n.title = ''
        n.html = ''
        n.attachments = []
        touch(n)
      })
      deleteFiles(engine, files)
    },
    cleanupNote: (id) => {
      const files: Attachment[] = []
      engine.update((d) => {
        const n = d.notes?.[id]
        if (!n || n.deleted) return
        const empty = !n.title.trim() && !hasContent(n.html) && !n.html.includes('data-note-att') && n.attachments.length === 0
        if (empty) {
          n.deleted = true
          touch(n)
          return
        }
        // Вложения, которых больше нет в тексте (узел удалили), — убираем вместе с файлом
        const orphans = n.attachments.filter((a) => !n.html.includes(`data-note-att="${a.id}"`))
        if (orphans.length === 0) return
        files.push(...orphans.map((a) => ({ ...a })))
        n.attachments = n.attachments.filter((a) => !orphans.includes(a))
        n.removedAttachmentIds = [...new Set([...(n.removedAttachmentIds ?? []), ...orphans.map((a) => a.id)])]
        touch(n)
      })
      deleteFiles(engine, files)
    },
    uploadNoteAttachment: async (noteId, file, meta) => {
      const uploaded = await engine.adapter.uploadAttachment(`note-${noteId}`, file, snap.identityId ?? undefined, meta.id)
      const att: Attachment = { ...uploaded }
      if (meta.thumb) att.thumb = meta.thumb
      if (meta.w && meta.h) {
        att.w = meta.w
        att.h = meta.h
      }
      engine.update((d) => {
        const n = d.notes?.[noteId]
        if (!n || n.deleted) return
        if (n.attachments.some((a) => a.id === att.id)) return
        n.attachments.push(att)
        touch(n)
      })
    },

    deals: Object.values(crm?.deals ?? {})
      .filter((x) => !x.deleted && crmVisible(x))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
    deal: (id) => {
      const x = crm?.deals?.[id]
      return x && !x.deleted && crmVisible(x) ? x : undefined
    },
    addDeal: (init) => {
      const id = uid()
      const ts = nowISO()
      engine.update((d) => {
        const deal: Deal = { id, company: '', stage: 'new', createdAt: ts, updatedAt: ts }
        applyCrmPatch(deal, { ...(identity ? { createdBy: identity.id, ownerId: identity.id } : {}), ...init })
        crmOf(d).deals[id] = deal
      })
      return id
    },
    updateDeal: (id, patch) =>
      engine.update((d) => {
        const deal = d.crm?.deals?.[id]
        if (!deal || deal.deleted) return
        const from = deal.stage
        const p: Partial<Deal> = { ...patch }
        const stageChanged = !!p.stage && p.stage !== from
        if (stageChanged) {
          const today = toDateKey(new Date())
          // Даты, которые подтверждают переход, — если их ещё не заполнили
          if (p.stage === 'proposal' && !deal.proposalDate && !p.proposalDate) p.proposalDate = today
          if ((p.stage === 'won' || p.stage === 'lost') && !deal.closedDate && !p.closedDate) p.closedDate = today
          if (p.stage === 'won' && deal.orderAmount === undefined && p.orderAmount === undefined && deal.amount !== undefined) p.orderAmount = deal.amount
        }
        if (!applyCrmPatch(deal, p)) return
        touch(deal)
        if (stageChanged) {
          const today = toDateKey(new Date())
          const rid = uid()
          const ts = nowISO()
          const label = (k: Deal['stage']) => STAGE_BY_KEY[k]?.label ?? k
          const rec: CrmRecord = {
            id: rid,
            dealId: id,
            date: today,
            type: 'stage',
            result: `${label(from)} → ${label(deal.stage)}`,
            status: 'done',
            doneDate: today,
            createdAt: ts,
            updatedAt: ts,
          }
          if (identity) {
            rec.ownerId = identity.id
            rec.createdBy = identity.id
          }
          crmOf(d).records[rid] = rec
        }
      }),
    deleteDeal: (id) =>
      engine.update((d) => {
        const deal = d.crm?.deals?.[id]
        if (!deal || deal.deleted) return
        d.crm!.deals[id] = { id, company: '', stage: deal.stage, deleted: true, createdAt: deal.createdAt, updatedAt: nowISO() }
        for (const r of Object.values(d.crm!.records ?? {})) {
          if (r.dealId === id && !r.deleted) {
            r.deleted = true
            touch(r)
          }
        }
      }),
    addDealComment: (dealId, html) =>
      engine.update((d) => {
        const deal = d.crm?.deals?.[dealId]
        if (!deal || deal.deleted) return
        pushComment(deal, html, identity)
        touch(deal)
      }),
    updateDealComment: (dealId, commentId, html) =>
      engine.update((d) => {
        const deal = d.crm?.deals?.[dealId]
        if (deal && !deal.deleted && editComment(deal, commentId, html, identity)) touch(deal)
      }),
    removeDealComment: (dealId, commentId) =>
      engine.update((d) => {
        const deal = d.crm?.deals?.[dealId]
        if (deal && !deal.deleted && dropComment(deal, commentId, identity)) touch(deal)
      }),

    crmRecords: Object.values(crm?.records ?? {})
      .filter((r) => !r.deleted && dealOk(r.dealId) && partnerOk(r.partnerId))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)),
    addCrmRecord: (init) => {
      const id = uid()
      const ts = nowISO()
      engine.update((d) => {
        const rec: CrmRecord = { id, date: toDateKey(new Date()), type: 'call', status: 'done', createdAt: ts, updatedAt: ts }
        applyCrmPatch(rec, { ...(identity ? { createdBy: identity.id, ownerId: identity.id } : {}), ...init })
        crmOf(d).records[id] = rec
      })
      return id
    },
    updateCrmRecord: (id, patch) =>
      engine.update((d) => {
        const r = d.crm?.records?.[id]
        if (!r || r.deleted) return
        const p = { ...patch }
        // Отметили выполненной — дата выполнения сегодня, если не указана
        if (p.status === 'done' && r.status !== 'done' && !r.doneDate && !p.doneDate) p.doneDate = toDateKey(new Date())
        if (applyCrmPatch(r, p)) touch(r)
      }),
    deleteCrmRecord: (id) =>
      engine.update((d) => {
        const r = d.crm?.records?.[id]
        if (!r || r.deleted) return
        r.deleted = true
        touch(r)
      }),

    partners: Object.values(crm?.partners ?? {})
      .filter((x) => !x.deleted && crmVisible(x))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
    partner: (id) => {
      const x = crm?.partners?.[id]
      return x && !x.deleted && crmVisible(x) ? x : undefined
    },
    addPartner: (init) => {
      const id = uid()
      const ts = nowISO()
      engine.update((d) => {
        const p: Partner = { id, name: '', status: 'contact', createdAt: ts, updatedAt: ts }
        applyCrmPatch(p, { ...(identity ? { ownerId: identity.id } : {}), ...init })
        crmOf(d).partners[id] = p
      })
      return id
    },
    updatePartner: (id, patch) =>
      engine.update((d) => {
        const p = d.crm?.partners?.[id]
        if (!p || p.deleted) return
        if (!applyCrmPatch(p, patch)) return
        touch(p)
        // Название компании в сделках — копия: обновляем вслед за переименованием
        if (patch.name !== undefined && p.name.trim())
          for (const dl of Object.values(d.crm!.deals ?? {})) {
            if (dl.partnerId === id && !dl.deleted && dl.company !== p.name) {
              dl.company = p.name
              touch(dl)
            }
          }
      }),
    deletePartner: (id) =>
      engine.update((d) => {
        const p = d.crm?.partners?.[id]
        if (!p || p.deleted) return
        p.deleted = true
        touch(p)
        for (const dl of Object.values(d.crm!.deals ?? {})) {
          if (dl.partnerId === id) {
            delete dl.partnerId
            touch(dl)
          }
        }
        for (const r of Object.values(d.crm!.records ?? {})) {
          if (r.partnerId === id && !r.deleted) {
            r.deleted = true
            touch(r)
          }
        }
        for (const c of Object.values(d.crm!.contacts ?? {})) {
          if (c.companyId === id) {
            delete c.companyId
            touch(c)
          }
        }
      }),

    contacts: Object.values(crm?.contacts ?? {})
      .filter((x) => !x.deleted && crmVisible(x))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id)),
    contact: (id) => {
      const x = crm?.contacts?.[id]
      return x && !x.deleted && crmVisible(x) ? x : undefined
    },
    addContact: (init) => {
      const id = uid()
      const ts = nowISO()
      engine.update((d) => {
        const c: Contact = { id, name: '', createdAt: ts, updatedAt: ts }
        applyCrmPatch(c, { ...(identity ? { createdBy: identity.id } : {}), ...init })
        crmOf(d).contacts![id] = c
      })
      return id
    },
    updateContact: (id, patch) =>
      engine.update((d) => {
        const c = d.crm?.contacts?.[id]
        if (!c || c.deleted) return
        if (!applyCrmPatch(c, patch)) return
        touch(c)
        if (patch.name !== undefined && c.name.trim())
          for (const dl of Object.values(d.crm!.deals ?? {})) {
            if (dl.contactId === id && !dl.deleted && dl.contactName !== c.name) {
              dl.contactName = c.name
              touch(dl)
            }
          }
      }),
    deleteContact: (id) =>
      engine.update((d) => {
        const c = d.crm?.contacts?.[id]
        if (!c || c.deleted) return
        d.crm!.contacts![id] = { id, name: '', deleted: true, createdAt: c.createdAt, updatedAt: nowISO() }
        for (const dl of Object.values(d.crm!.deals ?? {})) {
          if (dl.contactId === id) {
            delete dl.contactId
            touch(dl)
          }
        }
      }),
    ensureDealLinks: (dealId) => {
      const dl = crm?.deals?.[dealId]
      if (!crm || !dl || dl.deleted || !dealNeedsLinks(crm, dl)) return
      engine.update((d) => {
        const deal = d.crm?.deals?.[dealId]
        if (deal && !deal.deleted) linkDeal(crmOf(d), deal, identity, true)
      })
    },
    updateDealContact: (dealId, patch) =>
      engine.update((d) => {
        const deal = d.crm?.deals?.[dealId]
        if (!deal || deal.deleted || !deal.contactName?.trim()) return
        const c = crmOf(d)
        if (dealNeedsLinks(c, deal)) linkDeal(c, deal, identity, true)
        const contact = deal.contactId ? c.contacts![deal.contactId] : undefined
        if (contact && !contact.deleted && applyCrmPatch(contact, patch)) touch(contact)
      }),
    migrateCrmLinks: () => {
      if (!crm || !Object.values(crm.deals ?? {}).some((x) => !x.deleted && dealNeedsLinks(crm, x))) return
      engine.update((d) => {
        const c = crmOf(d)
        for (const deal of Object.values(c.deals)) if (!deal.deleted && dealNeedsLinks(c, deal)) linkDeal(c, deal, identity, false)
      })
    },

    downloadAttachment: async (att) => {
      const blob: Blob = await engine.adapter.downloadAttachment(att)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = att.name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    },

    flush: () => engine.flush(),
    refresh: () => engine.poll(),
  }
}
