// Инструменты MCP «Задач»: просмотр, поиск, анализ и любые правки — задачи,
// встречи и блоки времени (календарь), этапы, доски, повторы, заметки,
// комментарии, уведомления. Все правки идут через действия хранилища приложения
// (engine.ts), поэтому ведут себя так же, как в интерфейсе.

import type { BoardData, Card, ChecklistItem, CustomBoard, ID, Member, Note, RecurrenceRule, Series } from '../../../src/types'
import { LABEL_COLORS, boardLabels } from '../../../src/labels'
import { describeRule, firstOccurrence, ruleIsValid } from '../../../src/recurrence'
import { makeInstance } from '../../../src/store/seriesSync'
import { mdToPlain } from '../../../src/markdownText'
import { nowISO, uid } from '../../../src/utils'
import { HeadlessEngine, loadBoard, withBoard, type Env, type Store } from './engine'

export class ToolError extends Error {}

export interface ToolCtx {
  env: Env
  memberId: ID
  /** Внешние календари участника (Google, Яндекс) — из calendar.js */
  external: {
    events(fromIso: string, toIso: string): Promise<any>
    respond(body: Record<string, unknown>): Promise<any>
  }
}

interface Tool {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  readOnly?: boolean
  destructive?: boolean
  run(args: any, ctx: ToolCtx): Promise<unknown>
}

// ---------- Даты (часовой пояс приложения) ----------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/

function nowLocal(env: Env): Date {
  return new Date(Date.now() + Number(env.TZ_OFFSET_MIN || 180) * 60000)
}
function todayKey(env: Env): string {
  return nowLocal(env).toISOString().slice(0, 10)
}
function addDaysKey(key: string, n: number): string {
  const d = new Date(key + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const WEEKDAY = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота']

function checkDate(v: unknown, field: string): string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) throw new ToolError(`${field}: нужна дата в формате YYYY-MM-DD`)
  return v
}
function checkTime(v: unknown, field: string): string {
  if (typeof v !== 'string' || !TIME_RE.test(v)) throw new ToolError(`${field}: нужно время в формате HH:MM`)
  const [h, m] = v.split(':')
  return `${h.padStart(2, '0')}:${m}`
}

// ---------- Поиск сущностей по id или названию ----------

const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase().replace(/ё/g, 'е')

function me(st: Store): Member {
  const m = st.ctx.identity
  if (!m) throw new ToolError('Участник не найден или в архиве')
  return m
}

function findMember(st: Store, ref: string): Member {
  const r = norm(ref)
  if (r === 'me' || r === 'я') return me(st)
  const list = st.ctx.activeMembers
  const m =
    list.find((x) => x.id === ref) ??
    list.find((x) => norm(x.email) === r) ??
    list.find((x) => norm(x.name) === r) ??
    (list.filter((x) => norm(x.name).startsWith(r)).length === 1 ? list.find((x) => norm(x.name).startsWith(r)) : undefined) ??
    (list.filter((x) => norm(x.name).includes(r)).length === 1 ? list.find((x) => norm(x.name).includes(r)) : undefined)
  if (!m) throw new ToolError(`Участник «${ref}» не найден. Участники: ${list.map((x) => x.name).join(', ')}`)
  return m
}

function findBoard(st: Store, ref: string): CustomBoard {
  const r = norm(ref)
  const list = st.boards
  const b =
    list.find((x) => x.id === ref) ??
    list.find((x) => norm(x.name) === r) ??
    (list.filter((x) => norm(x.name).includes(r)).length === 1 ? list.find((x) => norm(x.name).includes(r)) : undefined)
  if (!b) throw new ToolError(`Доска «${ref}» не найдена. Доски: ${list.map((x) => x.name).join(', ')}`)
  return b
}

function stagesOf(st: Store, boardId: ID) {
  return st.columnsOf(boardId)
}

function findStage(st: Store, boardId: ID, ref: string) {
  const cols = stagesOf(st, boardId)
  const r = norm(ref)
  const c = cols.find((x) => x.id === ref) ?? cols.find((x) => norm(x.title) === r) ?? (r === 'готово' || r === 'done' ? cols[cols.length - 1] : undefined)
  if (!c) throw new ToolError(`Этап «${ref}» не найден на доске. Этапы: ${cols.map((x) => x.title).join(', ')}`)
  return c
}

function findCard(st: Store, id: unknown): Card {
  const c = typeof id === 'string' ? st.ctx.getCard(id) : undefined
  if (!c) throw new ToolError(`Задача ${String(id)} не найдена (или нет доступа)`)
  return c
}

function findNote(st: Store, id: unknown): Note {
  const n = typeof id === 'string' ? st.note(id) : undefined
  if (!n) throw new ToolError(`Заметка ${String(id)} не найдена (или нет доступа)`)
  return n
}

function labelIdsFor(st: Store, boardId: ID, refs: string[]): ID[] {
  const board = st.allBoards.find((b) => b.id === boardId)
  const labels = boardLabels(board)
  return refs.map((ref) => {
    const r = norm(ref)
    const l = labels.find((x) => x.id === ref) ?? labels.find((x) => x.name && norm(x.name) === r) ?? labels.find((x) => !x.name && x.color === r)
    if (!l) throw new ToolError(`Метка «${ref}» не найдена на доске. Метки: ${labels.map((x) => x.name || x.color).join(', ')}`)
    return l.id
  })
}

// ---------- Представление для ассистента ----------

const memberName = (st: Store, id: ID | undefined) => (id ? st.ctx.data.members.find((m) => m.id === id)?.name ?? id : undefined)

function stageOfCard(st: Store, c: Card): { title: string; isDone: boolean } | undefined {
  const col = st.ctx.data.columns.find((x) => x.id === c.columnId && !x.deleted)
  if (!col) return undefined
  const cols = stagesOf(st, col.boardId)
  return { title: col.title, isDone: cols[cols.length - 1]?.id === col.id }
}

function brief(st: Store, c: Card) {
  const board = st.allBoards.find((b) => b.id === c.boardId)
  const labels = c.labelIds?.length ? boardLabels(board).filter((l) => c.labelIds!.includes(l.id)).map((l) => l.name || l.color) : undefined
  const done = c.checklist.filter((i) => i.done).length
  const liveComments = (c.comments ?? []).filter((x) => !x.deleted).length
  return {
    id: c.id,
    title: c.title,
    ...(c.kind && c.kind !== 'task' ? { kind: c.kind } : {}),
    board: board?.name,
    stage: stageOfCard(st, c)?.title,
    done: !!c.done,
    assignees: c.assigneeIds.map((id) => memberName(st, id)),
    ...(c.date ? { date: c.date } : {}),
    ...(c.endDate ? { endDate: c.endDate } : {}),
    ...(c.start ? { start: c.start, durationMin: c.durationMin ?? 60 } : {}),
    ...(labels?.length ? { labels } : {}),
    ...(c.checklist.length ? { checklist: `${done}/${c.checklist.length}` } : {}),
    ...(liveComments ? { comments: liveComments } : {}),
    ...(c.blockedBy?.length ? { blockedBy: c.blockedBy } : {}),
    ...(c.seriesId ? { seriesId: c.seriesId } : {}),
    ...(c.meetingUrl ? { meetingUrl: c.meetingUrl } : {}),
    createdBy: memberName(st, c.createdBy),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }
}

function fullCard(st: Store, c: Card) {
  const all = Object.values(st.ctx.data.cards)
  const blocks = all.filter((x) => !x.deleted && x.blockedBy?.includes(c.id) && st.ctx.cardVisible(x)).map((x) => ({ id: x.id, title: x.title }))
  const series = c.seriesId ? st.ctx.data.series?.[c.seriesId] : undefined
  const mirrors = Object.values(st.ctx.data.mirrors ?? {})
    .filter((m) => m.cardId === c.id && !m.deleted)
    .map((m) => ({ board: st.allBoards.find((b) => b.id === m.boardId)?.name, stage: st.ctx.data.columns.find((x) => x.id === m.columnId)?.title }))
  return {
    ...brief(st, c),
    description: c.description,
    checklist: c.checklist.map((i) => ({ id: i.id, text: i.text, done: i.done, ...(i.assigneeId ? { assigneeId: i.assigneeId } : {}), ...(i.date ? { due: i.date } : {}) })),
    comments: (c.comments ?? [])
      .filter((x) => !x.deleted)
      .map((x) => ({
        id: x.id,
        author: x.authorName,
        text: x.md ?? mdToPlain(x.html ?? ''),
        at: x.createdAt,
        ...(x.editedAt ? { editedAt: x.editedAt } : {}),
        ...(x.replyTo ? { replyTo: { id: x.replyTo.id, author: x.replyTo.authorName } } : {}),
      })),
    attachments: c.attachments.map((a) => ({ name: a.name, size: a.size, mime: a.mime })),
    ...(c.blockedBy?.length ? { blockedBy: c.blockedBy.map((id) => ({ id, title: st.ctx.data.cards[id]?.title, done: !!st.ctx.data.cards[id]?.done })) } : {}),
    ...(blocks.length ? { blocks } : {}),
    ...(series ? { recurrence: { seriesId: series.id, rule: series.rule, text: describeRule(series.rule) } } : {}),
    ...(mirrors.length ? { mirrors } : {}),
    notes: st.notesForCard(c.id).map((n) => ({ id: n.id, title: n.title })),
    history: (c.history ?? []).slice(-40).map((h) => ({
      kind: h.kind,
      by: memberName(st, h.actorId),
      ...(h.memberId ? { member: memberName(st, h.memberId) } : {}),
      ...(h.text ? { text: h.text } : {}),
      at: h.at,
    })),
  }
}

function noteBrief(st: Store, n: Note) {
  return {
    id: n.id,
    title: n.title || mdToPlain(n.md, 60),
    ...(n.boardId ? { board: st.allBoards.find((b) => b.id === n.boardId)?.name } : { personal: true }),
    ...(n.tags?.length ? { tags: n.tags } : {}),
    ...(n.pinned ? { pinned: true } : {}),
    author: memberName(st, n.authorId),
    updatedAt: n.updatedAt,
  }
}

function seriesView(st: Store, s: Series) {
  return {
    id: s.id,
    title: s.title,
    kind: s.kind === 'meeting' ? 'meeting' : 'task',
    rule: s.rule,
    ruleText: describeRule(s.rule),
    board: st.allBoards.find((b) => b.id === s.boardId)?.name,
    assignees: s.assigneeIds.map((id) => memberName(st, id)),
    ...(s.start ? { start: s.start, durationMin: s.durationMin ?? 60 } : {}),
    ...(s.description ? { description: s.description } : {}),
    ...(s.checklist?.length ? { checklist: s.checklist.map((i) => i.text) } : {}),
  }
}

// ---------- Общие куски схем ----------

const S = {
  str: (description: string) => ({ type: 'string', description }),
  strs: (description: string) => ({ type: 'array', items: { type: 'string' }, description }),
  bool: (description: string) => ({ type: 'boolean', description }),
  int: (description: string) => ({ type: 'integer', description }),
  nullableStr: (description: string) => ({ type: ['string', 'null'], description }),
}

const RULE_SCHEMA = {
  type: 'object',
  description:
    'Правило повторения. freq: daily | weekly | monthly | yearly. weekly — weekdays (0=Вс … 6=Сб), monthly — monthdays (1..31), yearly — month (1..12) и day (1..31).',
  properties: {
    freq: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
    weekdays: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 } },
    monthdays: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 31 } },
    month: { type: 'integer', minimum: 1, maximum: 12 },
    day: { type: 'integer', minimum: 1, maximum: 31 },
  },
  required: ['freq'],
}

function parseRule(v: any): RecurrenceRule {
  if (!v || typeof v !== 'object') throw new ToolError('recurrence: нужно правило повторения')
  const rule: RecurrenceRule = { freq: v.freq }
  if (Array.isArray(v.weekdays)) rule.weekdays = v.weekdays.map(Number)
  if (Array.isArray(v.monthdays)) rule.monthdays = v.monthdays.map(Number)
  if (v.month) rule.month = Number(v.month)
  if (v.day) rule.day = Number(v.day)
  if (!ruleIsValid(rule)) throw new ToolError('recurrence: правило неполное (weekly — weekdays, monthly — monthdays, yearly — month и day)')
  return rule
}

const KINDS = ['task', 'meeting', 'block']

// ---------- Чтение ----------

async function readStore(ctx: ToolCtx): Promise<Store> {
  const { data } = await loadBoard(ctx.env)
  return new HeadlessEngine(data, ctx.memberId).store()
}

/** Правка: действие получает свежий API хранилища; после него — актуальный снимок */
async function write<T>(ctx: ToolCtx, fn: (st: () => Store, engine: HeadlessEngine) => T): Promise<T> {
  return withBoard(ctx.env, ctx.memberId, (engine) => fn(() => engine.store(), engine))
}

function cardMatches(c: Card, q: string): boolean {
  const r = norm(q)
  if (norm(c.title).includes(r) || norm(c.description).includes(r)) return true
  if (c.checklist.some((i) => norm(i.text).includes(r))) return true
  return (c.comments ?? []).some((x) => !x.deleted && norm(x.md ?? x.html).includes(r))
}

const overlaps = (c: Card, from: string, to: string) => !!c.date && c.date <= to && (c.endDate ?? c.date) >= from

export const TOOLS: Tool[] = [
  {
    name: 'get_overview',
    title: 'Обзор трекера',
    readOnly: true,
    description:
      'Начни с этого: кто я (текущий участник), сегодняшняя дата и время (часовой пояс трекера), участники, доски с этапами (по порядку; последний этап — «Готово»: задача там считается выполненной), метки досок и число открытых задач. Id отсюда используй в остальных инструментах (вместо id можно передавать названия и имена).',
    inputSchema: { type: 'object', properties: {} },
    async run(_a, ctx) {
      const st = await readStore(ctx)
      const now = nowLocal(ctx.env)
      const live = st.liveCards()
      return {
        me: { id: me(st).id, name: me(st).name },
        today: todayKey(ctx.env),
        weekday: WEEKDAY[now.getUTCDay()],
        time: now.toISOString().slice(11, 16),
        timezoneOffsetMin: Number(ctx.env.TZ_OFFSET_MIN || 180),
        members: st.ctx.visibleMembers.map((m) => ({ id: m.id, name: m.name, ...(m.email ? { email: m.email } : {}) })),
        boards: st.boards.map((b) => ({
          id: b.id,
          name: b.name,
          members: b.memberIds?.length ? b.memberIds.map((id) => memberName(st, id)) : 'все',
          stages: stagesOf(st, b.id).map((c) => ({ id: c.id, title: c.title, tasks: c.cardIds.filter((id) => st.ctx.data.cards[id] && !st.ctx.data.cards[id].deleted).length })),
          labels: boardLabels(b).map((l) => ({ id: l.id, name: l.name, color: l.color })),
        })),
        openTasks: live.filter((c) => !c.done && c.kind !== 'meeting' && c.kind !== 'block').length,
        labelColors: LABEL_COLORS.map((c) => c.key),
        textFormat: 'Описания, комментарии и заметки — Markdown. Упоминание участника в комментарии: [@Имя](mention:<id участника>) — ему придёт уведомление.',
      }
    },
  },
  {
    name: 'search_tasks',
    title: 'Поиск задач',
    readOnly: true,
    description:
      'Поиск и фильтрация задач, встреч и событий (block). Все фильтры необязательны и сочетаются. По умолчанию — только невыполненные (status=open). Для полной карточки (описание, чек-лист, комментарии, история) вызывай get_task.',
    inputSchema: {
      type: 'object',
      properties: {
        query: S.str('Текст в названии, описании, чек-листе или комментариях'),
        board: S.str('Доска: id или название'),
        stage: S.str('Этап: id или название (вместе с board)'),
        assignee: S.str('Ответственный: id, имя, почта или "me"'),
        unassigned: S.bool('Только без ответственных'),
        createdBy: S.str('Автор задачи: id, имя или "me"'),
        kind: { type: 'string', enum: ['task', 'meeting', 'block', 'any'], description: 'Тип; по умолчанию any' },
        status: { type: 'string', enum: ['open', 'done', 'all'], description: 'По умолчанию open' },
        dateFrom: S.str('Срок/дата с (YYYY-MM-DD)'),
        dateTo: S.str('Срок/дата по (YYYY-MM-DD)'),
        overdue: S.bool('Только просроченные (срок раньше сегодня, не выполнены)'),
        noDate: S.bool('Только без срока'),
        label: S.str('Метка: название, цвет или id'),
        blocked: S.bool('Только заблокированные невыполненными зависимостями'),
        updatedSince: S.str('Изменённые после (YYYY-MM-DD или ISO)'),
        sort: { type: 'string', enum: ['date', 'updated', 'created', 'board'], description: 'Сортировка; по умолчанию date' },
        limit: S.int('Сколько вернуть (по умолчанию 50, максимум 500)'),
      },
    },
    async run(a, ctx) {
      const st = await readStore(ctx)
      const today = todayKey(ctx.env)
      let list = st.liveCards()
      const status = a.status ?? 'open'
      if (status === 'open') list = list.filter((c) => !c.done)
      if (status === 'done') list = list.filter((c) => c.done)
      if (a.kind && a.kind !== 'any') list = list.filter((c) => (c.kind ?? 'task') === a.kind)
      if (a.board) {
        const b = findBoard(st, a.board)
        list = list.filter((c) => c.boardId === b.id)
        if (a.stage) {
          const col = findStage(st, b.id, a.stage)
          list = list.filter((c) => c.columnId === col.id)
        }
      } else if (a.stage) {
        list = list.filter((c) => norm(stageOfCard(st, c)?.title) === norm(a.stage))
      }
      if (a.assignee) {
        const m = findMember(st, a.assignee)
        list = list.filter((c) => c.assigneeIds.includes(m.id))
      }
      if (a.unassigned) list = list.filter((c) => c.assigneeIds.length === 0)
      if (a.createdBy) {
        const m = findMember(st, a.createdBy)
        list = list.filter((c) => c.createdBy === m.id)
      }
      if (a.dateFrom || a.dateTo) {
        const from = a.dateFrom ? checkDate(a.dateFrom, 'dateFrom') : '0000-01-01'
        const to = a.dateTo ? checkDate(a.dateTo, 'dateTo') : '9999-12-31'
        list = list.filter((c) => overlaps(c, from, to))
      }
      if (a.overdue) list = list.filter((c) => !c.done && !!c.date && (c.endDate ?? c.date) < today)
      if (a.noDate) list = list.filter((c) => !c.date)
      if (a.label) {
        const r = norm(a.label)
        list = list.filter((c) => {
          const b = st.allBoards.find((x) => x.id === c.boardId)
          return boardLabels(b).some((l) => c.labelIds?.includes(l.id) && (l.id === a.label || norm(l.name) === r || l.color === r))
        })
      }
      if (a.blocked) list = list.filter((c) => (c.blockedBy ?? []).some((id) => st.ctx.data.cards[id] && !st.ctx.data.cards[id].deleted && !st.ctx.data.cards[id].done))
      if (a.updatedSince) list = list.filter((c) => c.updatedAt >= a.updatedSince)
      if (a.query) list = list.filter((c) => cardMatches(c, a.query))
      const sort = a.sort ?? 'date'
      list.sort((x, y) => {
        if (sort === 'updated') return y.updatedAt.localeCompare(x.updatedAt)
        if (sort === 'created') return y.createdAt.localeCompare(x.createdAt)
        if (sort === 'board') return (x.boardId + x.columnId).localeCompare(y.boardId + y.columnId)
        return (x.date ?? '9999') + (x.start ?? '') < (y.date ?? '9999') + (y.start ?? '') ? -1 : 1
      })
      const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 500)
      return { total: list.length, shown: Math.min(limit, list.length), tasks: list.slice(0, limit).map((c) => brief(st, c)) }
    },
  },
  {
    name: 'get_task',
    title: 'Карточка задачи',
    readOnly: true,
    description: 'Полная карточка задачи или встречи: описание (Markdown), чек-лист с id пунктов, комментарии, вложения, зависимости, повторение, прикреплённые заметки и история изменений.',
    inputSchema: { type: 'object', properties: { id: S.str('id задачи') }, required: ['id'] },
    async run(a, ctx) {
      const st = await readStore(ctx)
      return fullCard(st, findCard(st, a.id))
    },
  },
  {
    name: 'get_calendar',
    title: 'Календарь',
    readOnly: true,
    description:
      'Календарь за период: задачи со сроком, встречи и события (по дням, со временем), плюс по желанию события из подключённых Google/Яндекс Календарей участника. Период — не больше 70 дней.',
    inputSchema: {
      type: 'object',
      properties: {
        from: S.str('С (YYYY-MM-DD), по умолчанию сегодня'),
        to: S.str('По (YYYY-MM-DD) включительно, по умолчанию from + 6 дней'),
        member: S.str('Только где этот участник ответственный/приглашён: id, имя или "me"'),
        includeDone: S.bool('Показывать выполненные (по умолчанию да)'),
        includeExternal: S.bool('Добавить события внешних календарей (Google/Яндекс), если подключены. По умолчанию да'),
      },
    },
    async run(a, ctx) {
      const st = await readStore(ctx)
      const from = a.from ? checkDate(a.from, 'from') : todayKey(ctx.env)
      const to = a.to ? checkDate(a.to, 'to') : addDaysKey(from, 6)
      if (to < from) throw new ToolError('to раньше from')
      if (addDaysKey(from, 70) < to) throw new ToolError('Период больше 70 дней')
      let list = st.liveCards().filter((c) => overlaps(c, from, to))
      if (a.includeDone === false) list = list.filter((c) => !c.done)
      if (a.member) {
        const m = findMember(st, a.member)
        list = list.filter((c) => c.assigneeIds.includes(m.id) || (c.kind === 'block' && c.createdBy === m.id))
      }
      list.sort((x, y) => ((x.date ?? '') + (x.start ?? '00:00') < (y.date ?? '') + (y.start ?? '00:00') ? -1 : 1))
      const days: Record<string, unknown[]> = {}
      for (const c of list) {
        const key = c.date! < from ? from : c.date!
        ;(days[key] ??= []).push(brief(st, c))
      }
      let external: unknown
      if (a.includeExternal !== false) {
        const off = Number(ctx.env.TZ_OFFSET_MIN || 180)
        const fromIso = new Date(Date.parse(from + 'T00:00:00Z') - off * 60000).toISOString()
        const toIso = new Date(Date.parse(addDaysKey(to, 1) + 'T00:00:00Z') - off * 60000).toISOString()
        try {
          const res = await ctx.external.events(fromIso, toIso)
          external = res?.events
            ? {
                events: res.events
                  .filter((e: any) => !e.cardId) // отправленные из «Задач» уже есть выше
                  .map((e: any) => ({
                    provider: e.provider,
                    calendar: e.calendarName,
                    calendarId: e.calendarId,
                    eventId: e.eventId ?? e.id,
                    ...(e.href ? { href: e.href } : {}),
                    title: e.title,
                    start: e.start,
                    end: e.end,
                    allDay: !!e.allDay,
                    ...(e.location ? { location: e.location } : {}),
                    ...(e.conference?.video?.[0]?.uri ? { videoUrl: e.conference.video[0].uri } : {}),
                    ...(e.myStatus ? { myStatus: e.myStatus } : {}),
                    ...(e.canRespond ? { canRespond: true } : {}),
                    ...(e.organizer ? { organizer: e.organizer.name || e.organizer.email } : {}),
                    ...(e.attendees?.length ? { attendees: e.attendees.map((x: any) => `${x.name || x.email} (${x.status})`) } : {}),
                  })),
                ...(res.errors?.length ? { errors: res.errors } : {}),
              }
            : res
        } catch (e) {
          external = { error: String((e as Error).message || e) }
        }
      }
      return { from, to, days, ...(external !== undefined ? { external } : {}) }
    },
  },
  {
    name: 'respond_to_invitation',
    title: 'Ответить на приглашение',
    description: 'Ответ на приглашение из внешнего календаря (Google/Яндекс): принять, отклонить или «возможно». Данные события — из get_calendar (external.events).',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', enum: ['google', 'yandex'] },
        calendarId: S.str('calendarId события'),
        eventId: S.str('eventId события'),
        href: S.str('href события (для Яндекса)'),
        status: { type: 'string', enum: ['accepted', 'declined', 'tentative'] },
      },
      required: ['provider', 'eventId', 'status'],
    },
    async run(a, ctx) {
      return ctx.external.respond(a)
    },
  },
  {
    name: 'list_recurring',
    title: 'Повторяющиеся задачи и встречи',
    readOnly: true,
    description: 'Все регулярные задачи и повторяющиеся встречи (раздел «Повтор»): правило, доска, ответственные, время.',
    inputSchema: { type: 'object', properties: {} },
    async run(_a, ctx) {
      const st = await readStore(ctx)
      return st.series.map((s) => seriesView(st, s))
    },
  },
  {
    name: 'list_notes',
    title: 'Заметки',
    readOnly: true,
    description: 'Список заметок (личные и заметки досок), с поиском по тексту, доске и тегу.',
    inputSchema: {
      type: 'object',
      properties: {
        query: S.str('Текст в названии или содержимом'),
        board: S.str('Доска: id или название'),
        tag: S.str('Тег'),
        limit: S.int('По умолчанию 50'),
      },
    },
    async run(a, ctx) {
      const st = await readStore(ctx)
      let list = st.notes
      if (a.board) {
        const b = findBoard(st, a.board)
        list = list.filter((n) => n.boardId === b.id)
      }
      if (a.tag) list = list.filter((n) => n.tags?.some((t) => norm(t) === norm(a.tag)))
      if (a.query) list = list.filter((n) => norm(n.title).includes(norm(a.query)) || norm(n.md).includes(norm(a.query)))
      const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 500)
      return { total: list.length, notes: list.slice(0, limit).map((n) => noteBrief(st, n)) }
    },
  },
  {
    name: 'get_note',
    title: 'Заметка',
    readOnly: true,
    description: 'Текст заметки (Markdown) и задачи, к которым она прикреплена.',
    inputSchema: { type: 'object', properties: { id: S.str('id заметки') }, required: ['id'] },
    async run(a, ctx) {
      const st = await readStore(ctx)
      const n = findNote(st, a.id)
      return { ...noteBrief(st, n), text: n.md, attachments: n.attachments.map((x) => x.name), tasks: st.cardsForNote(n.id).map((c) => ({ id: c.id, title: c.title })) }
    },
  },
  {
    name: 'get_notifications',
    title: 'Уведомления',
    readOnly: true,
    description: 'Мои уведомления (колокольчик): назначения, комментарии, упоминания, смены этапа и сроков. Новые сверху.',
    inputSchema: { type: 'object', properties: { unreadOnly: S.bool('Только непрочитанные'), limit: S.int('По умолчанию 30') } },
    async run(a, ctx) {
      const st = await readStore(ctx)
      let list = st.notifications
      if (a.unreadOnly) list = list.filter((n) => !st.isRead(n))
      const limit = Math.min(Math.max(Number(a.limit) || 30, 1), 200)
      return {
        unread: st.unreadCount,
        notifications: list.slice(0, limit).map((n) => ({
          id: n.id,
          kind: n.kind,
          task: { id: n.cardId, title: n.cardTitle },
          by: memberName(st, n.actorId),
          ...(n.text ? { text: n.text } : {}),
          read: st.isRead(n),
          at: n.createdAt,
        })),
      }
    },
  },
  {
    name: 'export_data',
    title: 'Выгрузка для анализа',
    readOnly: true,
    description:
      'Выгрузка всех доступных данных одним ответом для анализа (нагрузка, сроки, застрявшие задачи, статистика): участники, доски с этапами, задачи с описаниями и чек-листами, повторы, заметки. Объёмно — используй, когда нужен полный срез.',
    inputSchema: {
      type: 'object',
      properties: {
        includeDone: S.bool('Включать выполненные задачи (по умолчанию да)'),
        includeComments: S.bool('Включать комментарии (по умолчанию да)'),
        includeHistory: S.bool('Включать историю изменений задач (по умолчанию нет)'),
        includeNotes: S.bool('Включать заметки (по умолчанию да)'),
        board: S.str('Только одна доска: id или название'),
      },
    },
    async run(a, ctx) {
      const st = await readStore(ctx)
      let cards = st.liveCards()
      if (a.includeDone === false) cards = cards.filter((c) => !c.done)
      let boards = st.boards
      if (a.board) {
        const b = findBoard(st, a.board)
        boards = [b]
        cards = cards.filter((c) => c.boardId === b.id)
      }
      return {
        today: todayKey(ctx.env),
        members: st.ctx.visibleMembers.map((m) => ({ id: m.id, name: m.name })),
        boards: boards.map((b) => ({ id: b.id, name: b.name, stages: stagesOf(st, b.id).map((c) => ({ id: c.id, title: c.title })) })),
        tasks: cards.map((c) => {
          const full: any = { ...brief(st, c), description: c.description }
          if (c.checklist.length) full.checklist = c.checklist.map((i) => ({ text: i.text, done: i.done }))
          if (a.includeComments !== false && c.comments?.some((x) => !x.deleted))
            full.comments = c.comments.filter((x) => !x.deleted).map((x) => ({ author: x.authorName, text: x.md ?? mdToPlain(x.html ?? ''), at: x.createdAt }))
          if (a.includeHistory) full.history = (c.history ?? []).map((h) => ({ kind: h.kind, by: memberName(st, h.actorId), text: h.text, at: h.at }))
          return full
        }),
        recurring: st.series.map((s) => seriesView(st, s)),
        ...(a.includeNotes !== false && !a.board ? { notes: st.notes.map((n) => ({ ...noteBrief(st, n), text: n.md })) } : {}),
      }
    },
  },

  // ---------- Задачи, встречи, блоки (календарь) ----------
  {
    name: 'create_task',
    title: 'Создать задачу / встречу / событие',
    description:
      'Создать задачу, встречу (kind=meeting) или блок личного времени (kind=block) — это и есть добавление события в календарь: дата + время. Без stage задача ложится в первый этап доски. С recurrence — регулярная задача или повторяющаяся встреча. Встречи и задачи со временем сами уходят в подключённые Google/Яндекс Календари ответственных.',
    inputSchema: {
      type: 'object',
      properties: {
        title: S.str('Название'),
        description: S.str('Описание (Markdown)'),
        kind: { type: 'string', enum: KINDS, description: 'task (по умолчанию), meeting — встреча, block — личное событие в календаре (пробуждение, обед…; без отметки «выполнено», видно только мне)' },
        board: S.str('Доска: id или название. По умолчанию — первая доступная'),
        stage: S.str('Этап: id или название. По умолчанию — первый этап доски'),
        assignees: S.strs('Ответственные / участники встречи: id, имена, почты или "me"'),
        date: S.str('Дата/срок (YYYY-MM-DD)'),
        endDate: S.str('Дата окончания для многодневной задачи (YYYY-MM-DD, без времени)'),
        start: S.str('Время начала HH:MM (без него — на весь день)'),
        durationMin: S.int('Длительность в минутах (по умолчанию 60)'),
        meetingUrl: S.str('Ссылка на созвон (для встреч)'),
        labels: S.strs('Метки доски: названия, цвета или id'),
        checklist: S.strs('Пункты чек-листа'),
        blockedBy: S.strs('id задач, которые должны быть выполнены до этой'),
        recurrence: RULE_SCHEMA,
      },
      required: ['title'],
    },
    async run(a, ctx) {
      if (a.kind && !KINDS.includes(a.kind)) throw new ToolError('kind: task | meeting | block')
      if (a.date) checkDate(a.date, 'date')
      if (a.endDate) checkDate(a.endDate, 'endDate')
      if (a.start) a.start = checkTime(a.start, 'start')
      if (a.start && !a.date && !a.recurrence) throw new ToolError('Для времени нужна дата (date)')
      return write(ctx, (st, engine) => {
        const s0 = st()
        const board = a.board ? findBoard(s0, a.board) : s0.boards[0]
        if (!board) throw new ToolError('Нет доступных досок')
        const assigneeIds = (a.assignees ?? []).map((r: string) => findMember(s0, r).id)
        const labelIds = a.labels?.length ? labelIdsFor(s0, board.id, a.labels) : []
        const rule = a.recurrence ? parseRule(a.recurrence) : undefined

        // Регулярная задача — серия (раздел «Повтор»), первое повторение создаётся само
        if (rule && a.kind !== 'meeting') {
          const before = new Set(Object.keys(s0.ctx.data.series ?? {}))
          s0.addSeries({
            title: a.title,
            description: a.description ?? '',
            assigneeIds,
            rule,
            boardId: board.id,
            ...(a.start ? { start: a.start, durationMin: a.durationMin ?? 60 } : {}),
            checklist: (a.checklist ?? []).map((text: string) => ({ id: uid(), text })),
          })
          const sid = Object.keys(st().ctx.data.series ?? {}).find((id) => !before.has(id))!
          // Первое повторение приложение считает от «сегодня» по местному времени
          // устройства; у воркера часы в UTC — сдвигаем на сегодня по поясу трекера.
          const today = todayKey(ctx.env)
          const first = Object.values(st().ctx.data.cards).find((c) => c.seriesId === sid && !c.deleted)
          if (first?.date && first.date < today) {
            const key = firstOccurrence(today, rule)
            engine.update((d) => {
              delete d.cards[first.id]
              if (key) {
                const inst = makeInstance(sid, d.series![sid], key, nowISO())
                d.cards[inst.id] = inst
              }
            })
          }
          const s1 = st()
          const inst = Object.values(s1.ctx.data.cards).find((c) => c.seriesId === sid && !c.deleted)
          return { created: 'recurring_task', series: seriesView(s1, s1.ctx.data.series![sid]), firstInstance: inst ? brief(s1, inst) : null }
        }

        const col = a.stage ? findStage(s0, board.id, a.stage) : stagesOf(s0, board.id)[0]
        if (!col) throw new ToolError('У доски нет этапов')
        const id = s0.addCard(col.id, a.title)
        const patch: Partial<Card> = {}
        if (a.description) patch.description = a.description
        if (a.kind && a.kind !== 'task') patch.kind = a.kind
        if (assigneeIds.length) patch.assigneeIds = assigneeIds
        if (a.meetingUrl) patch.meetingUrl = a.meetingUrl
        if (labelIds.length) patch.labelIds = labelIds
        if (Object.keys(patch).length) st().updateCard(id, patch)
        if (a.date) {
          if (a.endDate && a.endDate > a.date) st().setCardSpan(id, a.date, a.endDate)
          else st().scheduleCard(id, a.date, a.start ?? null, a.durationMin ?? 60)
        }
        for (const text of a.checklist ?? []) if (String(text).trim()) st().addChecklistItem(id, String(text))
        for (const b of a.blockedBy ?? []) st().addDependency(findCard(st(), b).id, id)
        if (rule) {
          if (!a.date) throw new ToolError('Для повторяющейся встречи нужна дата первой встречи (date)')
          st().applyMeetingRecurrence(id, rule)
        }
        const s1 = st()
        return { created: brief(s1, s1.ctx.data.cards[id]) }
      })
    },
  },
  {
    name: 'update_task',
    title: 'Изменить задачу',
    description:
      'Изменить поля задачи/встречи/блока: название, описание, тип, ответственных, метки, ссылку на созвон, дату и время (перенос в календаре). Передавай только то, что меняешь. date=null — убрать из календаря, start=null — сделать «на весь день». Правки повторяющейся встречи (название, описание, участники, ссылка) применяются ко всей серии.',
    inputSchema: {
      type: 'object',
      properties: {
        id: S.str('id задачи'),
        title: S.str('Новое название'),
        description: S.str('Новое описание целиком (Markdown)'),
        kind: { type: 'string', enum: KINDS },
        assignees: S.strs('Заменить ответственных целиком'),
        addAssignees: S.strs('Добавить ответственных'),
        removeAssignees: S.strs('Убрать ответственных'),
        labels: S.strs('Заменить метки целиком'),
        meetingUrl: S.nullableStr('Ссылка на созвон; null — убрать'),
        date: S.nullableStr('Дата YYYY-MM-DD; null — снять срок'),
        endDate: S.nullableStr('Окончание многодневной задачи; null — сделать однодневной'),
        start: S.nullableStr('Время HH:MM; null — на весь день'),
        durationMin: S.int('Длительность в минутах'),
      },
      required: ['id'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const card = findCard(st(), a.id)
        const patch: Partial<Card> = {}
        if (a.title !== undefined) patch.title = String(a.title).trim() || card.title
        if (a.description !== undefined) patch.description = String(a.description)
        if (a.kind !== undefined) {
          if (!KINDS.includes(a.kind)) throw new ToolError('kind: task | meeting | block')
          patch.kind = a.kind
        }
        if (a.meetingUrl !== undefined) patch.meetingUrl = a.meetingUrl || undefined
        if (a.assignees || a.addAssignees || a.removeAssignees) {
          let ids = a.assignees ? a.assignees.map((r: string) => findMember(st(), r).id) : [...card.assigneeIds]
          for (const r of a.addAssignees ?? []) {
            const m = findMember(st(), r).id
            if (!ids.includes(m)) ids.push(m)
          }
          const drop = new Set((a.removeAssignees ?? []).map((r: string) => findMember(st(), r).id))
          ids = ids.filter((x: ID) => !drop.has(x))
          patch.assigneeIds = ids
        }
        if (a.labels) patch.labelIds = labelIdsFor(st(), card.boardId, a.labels)
        if (Object.keys(patch).length) st().updateCard(card.id, patch)

        if ('date' in a || 'start' in a || 'endDate' in a || 'durationMin' in a) {
          const date = 'date' in a ? a.date : card.date
          if (date === null || date === undefined || date === '') {
            if ('date' in a) st().scheduleCard(card.id, null)
            else throw new ToolError('У задачи нет даты — передай date')
          } else {
            checkDate(date, 'date')
            const endDate = 'endDate' in a ? a.endDate : card.endDate
            if (endDate && !('start' in a && a.start)) {
              st().setCardSpan(card.id, date, checkDate(endDate, 'endDate'))
            } else {
              const start = 'start' in a ? (a.start ? checkTime(a.start, 'start') : null) : card.start ?? null
              st().scheduleCard(card.id, date, start, a.durationMin ?? card.durationMin ?? 60)
            }
          }
        }
        const s1 = st()
        return { updated: brief(s1, s1.ctx.data.cards[card.id]) }
      })
    },
  },
  {
    name: 'move_task',
    title: 'Сменить этап / доску',
    description:
      'Перенести задачу в другой этап (смена статуса) и/или на другую доску. Перенос в последний этап («Готово») отмечает задачу выполненной, обратно — снимает отметку (как в приложении).',
    inputSchema: {
      type: 'object',
      properties: {
        id: S.str('id задачи'),
        stage: S.str('Этап: id или название'),
        board: S.str('Доска: id или название (перенос на другую доску; этап с тем же названием, иначе первый)'),
        position: { description: '"top", "bottom" (по умолчанию) или номер позиции с 0', type: ['string', 'integer'] },
      },
      required: ['id'],
    },
    async run(a, ctx) {
      if (!a.stage && !a.board) throw new ToolError('Укажи stage и/или board')
      return write(ctx, (st) => {
        const card = findCard(st(), a.id)
        if (a.board) {
          const b = findBoard(st(), a.board)
          if (b.id !== card.boardId) st().moveCardToBoard(card.id, b.id)
        }
        if (a.stage) {
          const c = findCard(st(), card.id)
          const col = findStage(st(), c.boardId, a.stage)
          const size = col.cardIds.filter((x) => x !== c.id).length
          const pos = a.position === 'top' ? 0 : a.position === undefined || a.position === 'bottom' ? size : Math.max(0, Number(a.position) || 0)
          st().moveCard(c.id, col.id, pos)
        }
        const s1 = st()
        return { moved: brief(s1, s1.ctx.data.cards[card.id]) }
      })
    },
  },
  {
    name: 'set_task_done',
    title: 'Отметить выполненной',
    description: 'Отметить задачу выполненной (переезжает в «Готово»; у регулярной задачи появляется следующее повторение) или снять отметку.',
    inputSchema: { type: 'object', properties: { id: S.str('id задачи'), done: S.bool('true — выполнена, false — снять отметку') }, required: ['id', 'done'] },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const card = findCard(st(), a.id)
        st().setCardDone(card.id, !!a.done)
        const s1 = st()
        return { updated: brief(s1, s1.ctx.data.cards[card.id]) }
      })
    },
  },
  {
    name: 'delete_task',
    title: 'Удалить задачу / событие',
    destructive: true,
    description:
      'Удалить задачу, встречу или блок (событие календаря). Удалённое попадает в корзину: 30 дней его можно восстановить в приложении (на доске — «Архив и корзина»). scope=series — удалить всю серию повторений (регулярную задачу или повторяющуюся встречу целиком), иначе только это повторение.',
    inputSchema: {
      type: 'object',
      properties: { id: S.str('id задачи'), scope: { type: 'string', enum: ['this', 'series'], description: 'По умолчанию this' } },
      required: ['id'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const card = findCard(st(), a.id)
        if (a.scope === 'series') {
          if (!card.seriesId) throw new ToolError('Задача не повторяющаяся')
          st().deleteSeries(card.seriesId)
          return { deleted: 'series', seriesId: card.seriesId, title: card.title }
        }
        st().deleteCard(card.id)
        return { deleted: card.id, title: card.title }
      })
    },
  },
  {
    name: 'copy_task',
    title: 'Копировать задачу',
    description: 'Копия задачи рядом с исходной (с чек-листом, без комментариев и вложений).',
    inputSchema: { type: 'object', properties: { id: S.str('id задачи') }, required: ['id'] },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const card = findCard(st(), a.id)
        const id = st().copyCard(card.id)
        const s1 = st()
        return { created: id ? brief(s1, s1.ctx.data.cards[id]) : null }
      })
    },
  },
  {
    name: 'update_checklist',
    title: 'Чек-лист задачи',
    description: 'Правка чек-листа: добавить пункты, отметить/снять, переименовать, удалить. Пункт можно сделать подзадачей (assign): назначить ответственного и срок — он появится в календаре и в утренней сводке. id пунктов — из get_task.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: S.str('id задачи'),
        add: S.strs('Новые пункты'),
        check: S.strs('id пунктов — отметить'),
        uncheck: S.strs('id пунктов — снять отметку'),
        rename: { type: 'array', items: { type: 'object', properties: { itemId: { type: 'string' }, text: { type: 'string' } }, required: ['itemId', 'text'] } },
        remove: S.strs('id пунктов — удалить'),
        assign: {
          type: 'array',
          description: 'Подзадачи: ответственный (id участника) и срок YYYY-MM-DD пункта; пустая строка — снять',
          items: { type: 'object', properties: { itemId: { type: 'string' }, assigneeId: { type: 'string' }, due: { type: 'string' } }, required: ['itemId'] },
        },
      },
      required: ['taskId'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const card = findCard(st(), a.taskId)
        const has = (itemId: string): ChecklistItem => {
          const i = findCard(st(), card.id).checklist.find((x) => x.id === itemId)
          if (!i) throw new ToolError(`Пункт ${itemId} не найден`)
          return i
        }
        for (const text of a.add ?? []) if (String(text).trim()) st().addChecklistItem(card.id, String(text))
        for (const id of a.check ?? []) st().updateChecklistItem(card.id, has(id).id, { done: true })
        for (const id of a.uncheck ?? []) st().updateChecklistItem(card.id, has(id).id, { done: false })
        for (const r of a.rename ?? []) st().updateChecklistItem(card.id, has(r.itemId).id, { text: String(r.text).trim() })
        for (const r of a.assign ?? []) {
          if (r.due && !/^\d{4}-\d{2}-\d{2}$/.test(r.due)) throw new ToolError('Срок пункта — в формате YYYY-MM-DD')
          if (r.assigneeId && !st().ctx.activeMembers.some((m) => m.id === r.assigneeId)) throw new ToolError(`Участник ${r.assigneeId} не найден`)
          st().updateChecklistItem(card.id, has(r.itemId).id, {
            ...(r.assigneeId !== undefined ? { assigneeId: r.assigneeId || null } : {}),
            ...(r.due !== undefined ? { date: r.due || null } : {}),
          })
        }
        for (const id of a.remove ?? []) st().removeChecklistItem(card.id, has(id).id)
        return { checklist: findCard(st(), card.id).checklist.map((i) => ({ id: i.id, text: i.text, done: i.done, ...(i.assigneeId ? { assigneeId: i.assigneeId } : {}), ...(i.date ? { due: i.date } : {}) })) }
      })
    },
  },
  {
    name: 'add_comment',
    title: 'Комментарий',
    description: 'Написать комментарий к задаче (Markdown) от моего имени. Упоминание: [@Имя](mention:<id участника>). replyTo — id комментария, на который отвечаем.',
    inputSchema: { type: 'object', properties: { taskId: S.str('id задачи'), text: S.str('Текст (Markdown)'), replyTo: S.str('id комментария') }, required: ['taskId', 'text'] },
    async run(a, ctx) {
      if (!String(a.text ?? '').trim()) throw new ToolError('Пустой комментарий')
      return write(ctx, (st) => {
        const card = findCard(st(), a.taskId)
        st().addComment(card.id, String(a.text), a.replyTo || undefined)
        const list = findCard(st(), card.id).comments!
        const c = list[list.length - 1]
        return { commentId: c.id, taskId: card.id }
      })
    },
  },
  {
    name: 'edit_comment',
    title: 'Изменить / удалить комментарий',
    destructive: true,
    description: 'Изменить или удалить свой комментарий.',
    inputSchema: {
      type: 'object',
      properties: { taskId: S.str('id задачи'), commentId: S.str('id комментария'), text: S.str('Новый текст; не передавай вместе с delete'), delete: S.bool('Удалить комментарий') },
      required: ['taskId', 'commentId'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const card = findCard(st(), a.taskId)
        const c = card.comments?.find((x) => x.id === a.commentId && !x.deleted)
        if (!c) throw new ToolError('Комментарий не найден')
        if (c.authorId && c.authorId !== ctx.memberId) throw new ToolError('Менять можно только свои комментарии')
        if (a.delete) st().removeComment(card.id, c.id)
        else if (a.text) st().updateComment(card.id, c.id, String(a.text))
        else throw new ToolError('Передай text или delete')
        return { ok: true }
      })
    },
  },
  {
    name: 'set_dependency',
    title: 'Зависимость задач',
    description: 'Добавить или убрать зависимость: blockerId должна быть выполнена до blockedId. Циклы не создаются.',
    inputSchema: {
      type: 'object',
      properties: { blockerId: S.str('Задача-предшественник'), blockedId: S.str('Задача, которая ждёт'), remove: S.bool('Убрать зависимость') },
      required: ['blockerId', 'blockedId'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const blocker = findCard(st(), a.blockerId)
        const blocked = findCard(st(), a.blockedId)
        if (a.remove) st().removeDependency(blocker.id, blocked.id)
        else st().addDependency(blocker.id, blocked.id)
        return { blockedBy: findCard(st(), blocked.id).blockedBy ?? [] }
      })
    },
  },

  // ---------- Повторы ----------
  {
    name: 'update_recurring',
    title: 'Изменить повторение',
    description:
      'Изменить регулярную задачу или повторяющуюся встречу (серию): правило, название, описание, ответственных, время, доску, чек-лист. id серии — из list_recurring или seriesId задачи. Чтобы встреча перестала повторяться, используй stop=true с taskId.',
    inputSchema: {
      type: 'object',
      properties: {
        seriesId: S.str('id серии'),
        taskId: S.str('Или id любой задачи/встречи серии'),
        stop: S.bool('Только для встречи: перестать повторять (эта встреча остаётся разовой, будущие удаляются)'),
        recurrence: RULE_SCHEMA,
        title: S.str('Название'),
        description: S.str('Описание (Markdown)'),
        assignees: S.strs('Ответственные'),
        board: S.str('Доска'),
        start: S.nullableStr('Время HH:MM; null — без времени'),
        durationMin: S.int('Длительность'),
        checklist: S.strs('Чек-лист шаблона целиком (только для регулярной задачи)'),
      },
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const s0 = st()
        let sid = a.seriesId as string | undefined
        if (!sid && a.taskId) sid = findCard(s0, a.taskId).seriesId
        const s = sid ? s0.seriesById(sid) : undefined
        if (!s || s.deleted || !s0.ctx.visibleBoardIds.has(s.boardId)) throw new ToolError('Серия не найдена')
        if (a.stop) {
          const inst = a.taskId ? findCard(s0, a.taskId) : Object.values(s0.ctx.data.cards).find((c) => c.seriesId === s.id && !c.deleted)
          if (!inst) throw new ToolError('Нет экземпляра серии')
          if (s.kind === 'meeting') s0.stopMeetingRecurrence(inst.id)
          else s0.deleteSeries(s.id)
          return { stopped: s.id }
        }
        if (s.kind === 'meeting') {
          const inst =
            (a.taskId ? findCard(s0, a.taskId) : undefined) ??
            Object.values(s0.ctx.data.cards)
              .filter((c) => c.seriesId === s.id && !c.deleted && (c.date ?? '') >= todayKey(ctx.env))
              .sort((x, y) => (x.date ?? '').localeCompare(y.date ?? ''))[0]
          if (!inst) throw new ToolError('Нет будущих встреч серии')
          const patch: Partial<Card> = {}
          if (a.title) patch.title = a.title
          if (a.description !== undefined) patch.description = a.description
          if (a.assignees) patch.assigneeIds = a.assignees.map((r: string) => findMember(s0, r).id)
          if (Object.keys(patch).length) st().updateCard(inst.id, patch)
          if (a.board) st().moveCardToBoard(inst.id, findBoard(st(), a.board).id)
          if (a.recurrence) st().applyMeetingRecurrence(inst.id, parseRule(a.recurrence))
          if ('start' in a || a.durationMin) {
            const series = st().seriesById(s.id)!
            const start = 'start' in a ? (a.start ? checkTime(a.start, 'start') : undefined) : series.start
            st().updateSeries(s.id, {
              title: series.title,
              description: series.description,
              assigneeIds: series.assigneeIds,
              rule: series.rule,
              kind: 'meeting',
              ...(series.meetingUrl ? { meetingUrl: series.meetingUrl } : {}),
              boardId: series.boardId,
              ...(start ? { start, durationMin: a.durationMin ?? series.durationMin ?? 60 } : {}),
            })
          }
        } else {
          const start = 'start' in a ? (a.start ? checkTime(a.start, 'start') : undefined) : s.start
          s0.updateSeries(s.id, {
            title: a.title ?? s.title,
            description: a.description ?? s.description,
            assigneeIds: a.assignees ? a.assignees.map((r: string) => findMember(s0, r).id) : s.assigneeIds,
            rule: a.recurrence ? parseRule(a.recurrence) : s.rule,
            boardId: a.board ? findBoard(s0, a.board).id : s.boardId,
            ...(start ? { start, durationMin: a.durationMin ?? s.durationMin ?? 60 } : {}),
            ...(a.checklist
              ? {
                  checklist: a.checklist.map((text: string) => {
                    const old = s.checklist?.find((i) => i.text === text)
                    return { id: old?.id ?? uid(), text }
                  }),
                }
              : {}),
          })
        }
        const s1 = st()
        return { updated: seriesView(s1, s1.seriesById(s.id)!) }
      })
    },
  },

  // ---------- Доски и этапы ----------
  {
    name: 'create_board',
    title: 'Создать доску',
    description: 'Новая доска с этапами «Нужно сделать», «В работе», «Готово». members — кто видит доску (пусто — все участники).',
    inputSchema: { type: 'object', properties: { name: S.str('Название'), members: S.strs('Участники доски') }, required: ['name'] },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const memberIds = (a.members ?? []).map((r: string) => findMember(st(), r).id)
        const id = st().addBoard({ name: a.name, memberIds })
        return { created: { id, name: a.name, stages: stagesOf(st(), id).map((c) => ({ id: c.id, title: c.title })) } }
      })
    },
  },
  {
    name: 'update_board',
    title: 'Изменить доску',
    description: 'Переименовать доску, сменить участников (кто её видит), дублировать или удалить (вместе со всеми задачами).',
    destructive: true,
    inputSchema: {
      type: 'object',
      properties: {
        board: S.str('Доска: id или название'),
        name: S.str('Новое название'),
        members: S.strs('Участники целиком; пустой список — видят все'),
        duplicate: S.bool('Сделать копию доски (этапы, участники; без задач)'),
        delete: S.bool('Удалить доску со всеми задачами'),
      },
      required: ['board'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const b = findBoard(st(), a.board)
        if (a.delete) {
          st().deleteBoard(b.id)
          return { deleted: b.id, name: b.name }
        }
        if (a.duplicate) {
          const id = st().duplicateBoard(b.id)
          return { duplicated: id }
        }
        const patch: { name?: string; memberIds?: ID[] } = {}
        if (a.name) patch.name = a.name
        if (a.members) patch.memberIds = a.members.map((r: string) => findMember(st(), r).id)
        st().updateBoard(b.id, patch)
        const nb = st().allBoards.find((x) => x.id === b.id)!
        return { updated: { id: nb.id, name: nb.name, members: nb.memberIds?.map((id) => memberName(st(), id)) ?? 'все' } }
      })
    },
  },
  {
    name: 'manage_stage',
    title: 'Этапы доски',
    description: 'Этапы (колонки) доски: add — новый этап (встаёт перед «Готово»), rename, move (влево/вправо), color (#hex или null), sort (по сроку/созданию), delete — удалить вместе с задачами.',
    destructive: true,
    inputSchema: {
      type: 'object',
      properties: {
        board: S.str('Доска'),
        action: { type: 'string', enum: ['add', 'rename', 'move_left', 'move_right', 'color', 'sort', 'delete'] },
        stage: S.str('Этап: id или название (кроме add)'),
        title: S.str('Название (add, rename)'),
        color: S.nullableStr('Цвет #hex; null — убрать'),
        sortBy: { type: 'string', enum: ['due', 'created'] },
      },
      required: ['board', 'action'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const b = findBoard(st(), a.board)
        if (a.action === 'add') {
          if (!a.title) throw new ToolError('Нужно title')
          st().addColumn(b.id, a.title)
        } else {
          if (!a.stage) throw new ToolError('Нужно stage')
          const col = findStage(st(), b.id, a.stage)
          if (a.action === 'rename') st().renameColumn(col.id, a.title ?? col.title)
          else if (a.action === 'move_left') st().moveColumn(col.id, -1)
          else if (a.action === 'move_right') st().moveColumn(col.id, 1)
          else if (a.action === 'color') st().setColumnColor(col.id, a.color || undefined)
          else if (a.action === 'sort') st().sortColumn(col.id, a.sortBy ?? 'due')
          else if (a.action === 'delete') st().deleteColumn(col.id)
          else throw new ToolError('Неизвестное действие')
        }
        return { stages: stagesOf(st(), b.id).map((c) => ({ id: c.id, title: c.title })) }
      })
    },
  },
  {
    name: 'manage_label',
    title: 'Метки доски',
    description: 'Создать/изменить метку доски (название и цвет) или удалить её (снимается со всех задач). Ставить метки задаче — update_task labels.',
    inputSchema: {
      type: 'object',
      properties: {
        board: S.str('Доска'),
        labelId: S.str('id метки (для изменения/удаления)'),
        name: S.str('Название'),
        color: { type: 'string', enum: LABEL_COLORS.map((c) => c.key) },
        delete: S.bool('Удалить метку'),
      },
      required: ['board'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const b = findBoard(st(), a.board)
        if (a.delete) {
          if (!a.labelId) throw new ToolError('Нужно labelId')
          st().removeBoardLabel(b.id, a.labelId)
        } else {
          const old = boardLabels(b).find((l) => l.id === a.labelId)
          st().saveBoardLabel(b.id, { id: old?.id ?? uid(), name: a.name ?? old?.name ?? '', color: a.color ?? old?.color ?? 'blue' })
        }
        return { labels: boardLabels(st().allBoards.find((x) => x.id === b.id)) }
      })
    },
  },

  // ---------- Заметки ----------
  {
    name: 'create_note',
    title: 'Создать заметку',
    description: 'Новая заметка (Markdown). Без board — личная (видна только мне). taskId — сразу прикрепить к задаче/встрече.',
    inputSchema: {
      type: 'object',
      properties: {
        title: S.str('Название'),
        text: S.str('Текст (Markdown)'),
        board: S.str('Доска'),
        tags: S.strs('Теги'),
        pinned: S.bool('Закрепить'),
        taskId: S.str('Прикрепить к задаче'),
      },
      required: ['title'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const boardId = a.board ? findBoard(st(), a.board).id : undefined
        const id = st().addNote(boardId)
        st().updateNote(id, { title: a.title, md: a.text ?? '', ...(a.tags ? { tags: a.tags } : {}) })
        if (a.pinned) st().setNotePinned(id, true)
        if (a.taskId) st().linkNote(id, findCard(st(), a.taskId).id)
        return { created: noteBrief(st(), st().note(id)!) }
      })
    },
  },
  {
    name: 'update_note',
    title: 'Изменить / удалить заметку',
    destructive: true,
    description: 'Изменить заметку (название, текст целиком, доска — null делает личной, теги, закрепление), прикрепить/открепить к задаче или удалить.',
    inputSchema: {
      type: 'object',
      properties: {
        id: S.str('id заметки'),
        title: S.str('Название'),
        text: S.str('Текст целиком (Markdown)'),
        board: S.nullableStr('Доска; null — личная'),
        tags: S.strs('Теги целиком'),
        pinned: S.bool('Закрепить / открепить'),
        linkTask: S.str('Прикрепить к задаче (id)'),
        unlinkTask: S.str('Открепить от задачи (id)'),
        delete: S.bool('Удалить заметку'),
      },
      required: ['id'],
    },
    async run(a, ctx) {
      return write(ctx, (st) => {
        const n = findNote(st(), a.id)
        if (a.delete) {
          st().deleteNote(n.id)
          return { deleted: n.id }
        }
        const patch: { title?: string; md?: string; boardId?: ID | null; tags?: string[] } = {}
        if (a.title !== undefined) patch.title = a.title
        if (a.text !== undefined) patch.md = a.text
        if (a.board !== undefined) patch.boardId = a.board === null ? null : findBoard(st(), a.board).id
        if (a.tags) patch.tags = a.tags
        if (Object.keys(patch).length) st().updateNote(n.id, patch)
        if (a.pinned !== undefined) st().setNotePinned(n.id, !!a.pinned)
        if (a.linkTask) st().linkNote(n.id, findCard(st(), a.linkTask).id)
        if (a.unlinkTask) st().unlinkNote(n.id, a.unlinkTask)
        return { updated: noteBrief(st(), st().note(n.id)!) }
      })
    },
  },
  {
    name: 'mark_notifications_read',
    title: 'Прочитать уведомления',
    description: 'Отметить уведомления прочитанными: список id или all=true.',
    inputSchema: { type: 'object', properties: { ids: S.strs('id уведомлений'), all: S.bool('Все') } },
    async run(a, ctx) {
      return write(ctx, (st) => {
        st().markNotificationsRead(a.all ? 'all' : (a.ids ?? []))
        return { unread: st().unreadCount }
      })
    },
  },
]

export type { BoardData }
