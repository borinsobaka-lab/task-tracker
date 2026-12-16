import { Suspense, lazy, useState } from 'react'
import { useBoard } from '../store'
import type { SeriesInput } from '../store'
import type { Card, ID, Member, RecurFreq, RecurrenceRule, Series } from '../types'
import { describeRule, ruleIsValid } from '../recurrence'
import type { ViewProps } from '../viewProps'
import { fmtDayMonth, inBoardFilter, parseDateKey, toDateKey, uid } from '../utils'
import { hasText, mdToPlain } from '../markdownText'
import { IcoCheck, IcoCheckSquare, IcoEvent, IcoNone, IcoRecurring, IcoX } from '../icons'
import { Avatar, AvatarStack, BoardAvatar, BoardInitial } from './Avatar'
import { RecurrenceFields } from './RecurrenceFields'
import { SubHeader } from './SubHeader'
import { boardAccentOf } from '../boardBackgrounds'
import { Button, EmptyState, Modal, ModalActions, ModalHeader, PopoverLabel, PopoverRow, Tabs, confirmDialog, Select } from '../ui'
import { CAL_COLORS, calColor } from '../calendarColors'
import './recurring.css'

// Редактор описания (TipTap) — отдельным чанком, только когда открыта форма серии
const RichTextEditor = lazy(() => import('./RichTextEditor').then((m) => ({ default: m.RichTextEditor })))

const DURATIONS: { v: number; label: string }[] = [
  { v: 30, label: '30 мин' },
  { v: 60, label: '1 ч' },
  { v: 90, label: '1.5 ч' },
  { v: 120, label: '2 ч' },
  { v: 180, label: '3 ч' },
  { v: 240, label: '4 ч' },
]

// Фильтры раздела — в меню кнопки «Фильтры» в шапке (ничего не выбрано — все)
const FREQ_FILTERS: { v: RecurFreq; label: string }[] = [
  { v: 'daily', label: 'Ежедневные' },
  { v: 'weekly', label: 'Еженедельные' },
  { v: 'monthly', label: 'Ежемесячные' },
  { v: 'yearly', label: 'Ежегодные' },
]
type RecKind = 'task' | 'block'
const KIND_FILTERS: { v: RecKind; label: string }[] = [
  { v: 'task', label: 'Задачи' },
  { v: 'block', label: 'События' },
]

function toggled<T>(set: ReadonlySet<T>, v: T): Set<T> {
  const next = new Set(set)
  if (next.has(v)) next.delete(v)
  else next.add(v)
  return next
}

export function RecurringView({ memberFilter, onMemberFilterChange, boardFilter }: ViewProps) {
  const store = useBoard()
  const [editing, setEditing] = useState<Series | 'new' | null>(null)
  const [freqFilter, setFreqFilter] = useState<ReadonlySet<RecurFreq>>(new Set())
  const [kindFilter, setKindFilter] = useState<ReadonlySet<RecKind>>(new Set())
  const resetFilters = () => {
    setFreqFilter(new Set())
    setKindFilter(new Set())
  }

  const inFilter = (c: Card) =>
    c.kind === 'block'
      ? // Событие личное: без участников и вне досок — видно, если в фильтре я (или фильтра нет)
        memberFilter.size === 0 || (!!store.identity && memberFilter.has(store.identity.id))
      : (memberFilter.size === 0 || c.assigneeIds.some((id) => memberFilter.has(id))) && inBoardFilter(c.boardId, boardFilter)
  const freqOf = (c: Card) => (c.seriesId ? store.seriesById(c.seriesId)?.rule.freq : undefined)
  const inFreq = (c: Card) => {
    const f = freqOf(c)
    return freqFilter.size === 0 || (!!f && freqFilter.has(f))
  }
  const inKind = (c: Card) => kindFilter.size === 0 || kindFilter.has(c.kind === 'block' ? 'block' : 'task')
  // Раздел «Повтор» — задачи и события; повторяющиеся встречи живут в календаре.
  // У события в календаре заранее лежат несколько повторений — здесь из них одна
  // строка на серию: ближайшее (сегодня или позже), иначе последнее.
  const all = store.recurringCards().filter((c) => c.kind !== 'meeting')
  const todayKey = toDateKey(new Date())
  const eventRow = new Map<ID, Card>()
  for (const c of all) {
    if (c.kind !== 'block') continue
    const cur = eventRow.get(c.seriesId!)
    const key = c.date ?? ''
    const better = !cur || (key >= todayKey ? (cur.date ?? '') < todayKey || key < (cur.date ?? '') : (cur.date ?? '') < todayKey && key > (cur.date ?? ''))
    if (better) eventRow.set(c.seriesId!, c)
  }
  const tasks = all.filter((c) => c.kind !== 'block' || eventRow.get(c.seriesId!) === c)
  const insts = tasks.filter((c) => inFilter(c) && inFreq(c) && inKind(c))
  const active = insts
    .filter((c) => !c.done)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.title.localeCompare(b.title, 'ru'))
  const completed = insts.filter((c) => c.done).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  // Пусто из-за фильтров (при наличии регулярных задач вообще) — своё сообщение
  const emptyByFilter = active.length === 0 && completed.length === 0 && tasks.length > 0

  const memberById = new Map(store.members.map((m) => [m.id, m]))
  const assigneesOf = (c: Card): Member[] =>
    c.assigneeIds.map((id) => memberById.get(id)).filter((m): m is Member => !!m)

  const openEdit = (c: Card) => {
    const s = c.seriesId ? store.seriesById(c.seriesId) : undefined
    if (s) setEditing(s)
  }

  return (
    <div className="rec-root">
      <SubHeader
        className="subheader-board"
        memberFilter={memberFilter}
        onMemberFilterChange={onMemberFilterChange}
        filterExtraCount={freqFilter.size + kindFilter.size}
        onResetFilters={resetFilters}
        filterSections={
          <>
            <PopoverLabel>Тип</PopoverLabel>
            {KIND_FILTERS.map((k) => (
              <PopoverRow
                key={k.v}
                role="menuitemcheckbox"
                active={kindFilter.has(k.v)}
                onClick={() => setKindFilter(toggled(kindFilter, k.v))}
                leading={k.v === 'block' ? <IcoEvent size={16} /> : <IcoCheckSquare size={16} />}
              >
                {k.label}
              </PopoverRow>
            ))}
            <PopoverLabel>Повторение</PopoverLabel>
            {FREQ_FILTERS.map((f) => (
              <PopoverRow key={f.v} role="menuitemcheckbox" active={freqFilter.has(f.v)} onClick={() => setFreqFilter(toggled(freqFilter, f.v))}>
                {f.label}
              </PopoverRow>
            ))}
          </>
        }
      >
        <Button variant="primary" size="sm" onClick={() => setEditing('new')} title="Новая регулярная задача или событие">
          {/* На телефоне короче — иначе панель не помещается в ширину экрана */}
          <span className="label-wide">+ Задача или событие</span>
          <span className="label-narrow">+ Добавить</span>
        </Button>
      </SubHeader>

      <div className="rec-list">
        {/* Какие фильтры включены — видно над списком, сброс в один клик */}
        {(freqFilter.size > 0 || kindFilter.size > 0) && (
          <div className="rec-active-filters">
            {[...KIND_FILTERS.filter((k) => kindFilter.has(k.v)), ...FREQ_FILTERS.filter((f) => freqFilter.has(f.v))].map((f) => (
              <span key={f.v} className="rec-filter-chip">
                {f.label}
              </span>
            ))}
            <button type="button" className="rec-filter-reset" onClick={resetFilters}>
              Сбросить
            </button>
          </div>
        )}
        {active.length === 0 && completed.length === 0 && (
          emptyByFilter ? (
            <EmptyState className="rec-empty" icon={<IcoRecurring size={40} color="#22c55e" />} title="Ничего не найдено">
              Нет повторов под выбранные фильтры.
            </EmptyState>
          ) : (
            <EmptyState
              className="rec-empty"
              icon={<IcoRecurring size={40} color="#22c55e" />}
              title="Повторов пока нет"
              action={
                <Button variant="primary" onClick={() => setEditing('new')}>
                  Добавить первую
                </Button>
              }
            >
              Задачи и события (обед, пробуждение…), которые повторяются каждый день, неделю или месяц. Следующие повторения видны в календаре заранее.
            </EmptyState>
          )
        )}

        {active.map((c) => (
          <RecRow key={c.id} card={c} rule={store.seriesById(c.seriesId!)?.rule} members={assigneesOf(c)} onEdit={() => openEdit(c)} onToggle={() => store.setCardDone(c.id, true)} />
        ))}

        {completed.length > 0 && <div className="rec-sep">Выполненные</div>}
        {completed.map((c) => (
          <RecRow key={c.id} card={c} rule={store.seriesById(c.seriesId!)?.rule} members={assigneesOf(c)} done onEdit={() => openEdit(c)} onToggle={() => store.setCardDone(c.id, false)} />
        ))}
      </div>

      {editing && (
        <RecurringEditor
          series={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

function RecRow({
  card,
  rule,
  members,
  done,
  onEdit,
  onToggle,
}: {
  card: Card
  rule?: RecurrenceRule
  members: Member[]
  done?: boolean
  onEdit: () => void
  onToggle: () => void
}) {
  const store = useBoard()
  const isEvent = card.kind === 'block'
  const project = !isEvent && store.boards.length > 1 ? store.tagOf(card) : undefined
  const color = calColor(card.color)
  let dateLabel = ''
  if (card.date) {
    dateLabel = fmtDayMonth(parseDateKey(card.date))
    if (card.start) dateLabel += `, ${card.start}`
  }
  return (
    <div
      className={'rec-row' + (done ? ' done' : '')}
      style={{ borderLeftColor: color ? color.hex : isEvent ? 'var(--border-strong)' : boardAccentOf((k) => store.boardBackground(k), card.boardId).solid }}
    >
      {isEvent ? (
        // Событие не выполняется — вместо галочки значок события его цветом
        <span className="rec-event-ico" style={color ? { color: color.hex } : undefined} aria-hidden>
          <IcoEvent size={18} />
        </span>
      ) : (
      <button
        type="button"
        className={'rec-check' + (done ? ' on' : '')}
        title={done ? 'Вернуть в невыполненные' : 'Отметить выполненной'}
        aria-label={done ? 'Вернуть в невыполненные' : 'Отметить выполненной'}
        onClick={onToggle}
      >
        <IcoCheck size={17} color="currentColor" />
      </button>
      )}
      <button className="rec-body" onClick={onEdit} title="Настроить повторение">
        <div className="rec-title">
          <span className="inline-ico" aria-hidden><IcoRecurring size={15} /></span>
          {card.title}
        </div>
        {hasText(card.description) && <div className="rec-desc">{mdToPlain(card.description, 80)}</div>}
        <div className="rec-meta">
          {dateLabel && <span className="rec-date">{dateLabel}</span>}
          {rule && <span className="rec-rule">{describeRule(rule)}</span>}
        </div>
      </button>
      {(project || members.length > 0) && (
        <div className="rec-right">
          {project && <BoardAvatar board={project} size="sm" />}
          {members.length > 0 && <AvatarStack members={members} size="sm" />}
        </div>
      )}
    </div>
  )
}

// ---------- Редактор серии ----------

function RecurringEditor({ series, onClose }: { series: Series | null; onClose: () => void }) {
  const store = useBoard()
  // Содержимое берём из активного повторения в календаре: оно синхронно с серией,
  // а у старых серий только в нём и есть правки, сделанные в календаре.
  const active = series
    ? store
        .recurringCards()
        .filter((c) => c.seriesId === series.id && !c.done)
        .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))[0]
    : undefined
  const src = active ?? series
  // Тип повтора: задача или событие (пробуждение, обед…: без выполнения, с цветом, личное)
  const [kind, setKind] = useState<'task' | 'block'>(series?.kind === 'block' ? 'block' : 'task')
  const isEvent = kind === 'block'
  const [color, setColor] = useState<string | undefined>(src?.color)
  const [title, setTitle] = useState(src?.title ?? '')
  const [description, setDescription] = useState(src?.description ?? '')
  const [assignees, setAssignees] = useState<ID[]>(src?.assigneeIds ?? [])
  const [checklist, setChecklist] = useState<{ id: ID; text: string }[]>(
    (active?.checklist ?? series?.checklist ?? []).map((i) => ({ id: i.id, text: i.text })),
  )
  const [newItem, setNewItem] = useState('')
  const [freq, setFreq] = useState<RecurFreq>(series?.rule.freq ?? 'weekly')
  const [weekdays, setWeekdays] = useState<number[]>(series?.rule.weekdays ?? [new Date().getDay()])
  const [monthdays, setMonthdays] = useState<number[]>(series?.rule.monthdays ?? [new Date().getDate()])
  const [month, setMonth] = useState<number>(series?.rule.month ?? new Date().getMonth() + 1)
  const [day, setDay] = useState<number>(series?.rule.day ?? new Date().getDate())
  const [hasTime, setHasTime] = useState(!!series?.start)
  const [time, setTime] = useState(series?.start ?? '10:00')
  const [duration, setDuration] = useState(series?.durationMin ?? 60)
  const [boardId, setBoardId] = useState<ID | undefined>(src?.boardId ?? store.boards[0]?.id)
  const [error, setError] = useState<string | null>(null)
  // Ответственные — только участники выбранной доски (и уже назначенные, чтобы их можно было снять)
  const boardPeople = store.membersOfBoard(boardId)
  const pickable = [...boardPeople, ...store.members.filter((m) => assignees.includes(m.id) && !boardPeople.includes(m))]

  const buildRule = (): RecurrenceRule => {
    if (freq === 'weekly') return { freq, weekdays }
    if (freq === 'monthly') return { freq, monthdays }
    if (freq === 'yearly') return { freq, month, day }
    return { freq: 'daily' }
  }

  const save = () => {
    if (!title.trim()) return setError('Введите название.')
    const rule = buildRule()
    if (!ruleIsValid(rule)) {
      return setError(freq === 'weekly' ? 'Выберите хотя бы один день недели.' : 'Выберите хотя бы одно число месяца.')
    }
    const input: SeriesInput = isEvent
      ? {
          kind: 'block',
          title,
          description,
          assigneeIds: [],
          rule,
          ...(boardId ? { boardId } : {}),
          ...(hasTime ? { start: time, durationMin: duration } : {}),
          ...(color ? { color } : {}),
        }
      : {
          title,
          description,
          assigneeIds: assignees,
          rule,
          ...(boardId ? { boardId } : {}),
          ...(hasTime ? { start: time, durationMin: duration } : {}),
          checklist: newItem.trim() ? [...checklist, { id: uid(), text: newItem }] : checklist,
        }
    if (series) store.updateSeries(series.id, input)
    else store.addSeries(input)
    onClose()
  }

  const remove = async () => {
    if (!series) return
    if (await confirmDialog({ title: isEvent ? 'Удалить повторяющееся событие?' : 'Удалить регулярную задачу?', text: 'Её будущие и активные повторения исчезнут.', confirmLabel: 'Удалить', danger: true })) {
      store.deleteSeries(series.id)
      onClose()
    }
  }

  return (
    <Modal onClose={onClose} className="dialog rec-editor">
        <ModalHeader
          title={series ? (isEvent ? 'Повторяющееся событие' : 'Регулярная задача') : isEvent ? 'Новое повторяющееся событие' : 'Новая регулярная задача'}
          onClose={onClose}
        />

        {/* Тип выбирается при создании; у готовой серии не меняется */}
        {!series && (
          <Tabs
            className="rec-kind"
            label="Тип"
            value={kind}
            onChange={(k) => {
              setKind(k)
              // Событию обычно нужно время (обед в 13:00) — включаем сразу
              if (k === 'block') setHasTime(true)
            }}
            items={[
              { value: 'task', label: 'Задача', icon: <IcoCheck size={14} /> },
              { value: 'block', label: 'Событие', icon: <IcoEvent size={14} /> },
            ]}
          />
        )}

        <label className="field-label" style={!series ? { marginTop: 14 } : undefined}>Название</label>
        <input className="input" placeholder={isEvent ? 'Например: Обед' : 'Например: Планёрка'} value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />

        <label className="field-label" style={{ marginTop: 14 }}>
          Описание
        </label>
        <Suspense fallback={<div className="rte" style={{ minHeight: 120 }} />}>
          <RichTextEditor value={description} onChange={setDescription} placeholder={`Добавьте описание… (появится в ${isEvent ? "событии" : "задаче"} в календаре)`} />
        </Suspense>

        {isEvent ? (
          <>
            <label className="field-label" style={{ marginTop: 14 }}>
              Цвет
            </label>
            <div className="rec-colors" role="listbox" aria-label="Цвет в календаре">
              <button type="button" role="option" aria-selected={!color} aria-label="По умолчанию" title="По умолчанию" className={'rec-color none' + (!color ? ' on' : '')} onClick={() => setColor(undefined)} />
              {CAL_COLORS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="option"
                  aria-selected={color === c.key}
                  aria-label={c.name}
                  title={c.name}
                  className={'rec-color' + (color === c.key ? ' on' : '')}
                  style={{ background: c.hex }}
                  onClick={() => setColor(c.key)}
                >
                  {color === c.key && <IcoCheck size={13} />}
                </button>
              ))}
            </div>
          </>
        ) : (
        <>
        <label className="field-label" style={{ marginTop: 14 }}>
          Чек-лист
        </label>
        <div className="rec-checklist" data-testid="rec-checklist">
          {checklist.map((item, idx) => (
            <div key={item.id} className="rec-check-row">
              <input
                className="input"
                value={item.text}
                aria-label={`Пункт ${idx + 1}`}
                onChange={(e) => setChecklist(checklist.map((x) => (x.id === item.id ? { ...x, text: e.target.value } : x)))}
              />
              <button
                type="button"
                className="rec-check-remove"
                title="Удалить пункт"
                aria-label="Удалить пункт"
                onClick={() => setChecklist(checklist.filter((x) => x.id !== item.id))}
              >
                <IcoX size={16} />
              </button>
            </div>
          ))}
          <input
            className="input"
            placeholder="Добавить пункт… (Enter)"
            value={newItem}
            onChange={(e) => setNewItem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newItem.trim()) {
                e.preventDefault()
                setChecklist([...checklist, { id: uid(), text: newItem.trim() }])
                setNewItem('')
              }
            }}
          />
        </div>

        <label className="field-label" style={{ marginTop: 14 }}>
          Ответственные
        </label>
        <div className="rec-members">
          {pickable.length === 0 && <span className="muted">Сначала добавьте участников в настройках.</span>}
          {pickable.map((m) => {
            const on = assignees.includes(m.id)
            return (
              <button
                key={m.id}
                type="button"
                className={'rec-member' + (on ? ' on' : '')}
                onClick={() => setAssignees(on ? assignees.filter((x) => x !== m.id) : [...assignees, m.id])}
              >
                <Avatar member={m} size="sm" />
                {m.name}
                {on && <span className="rec-member-check"><IcoCheck size={15} /></span>}
              </button>
            )
          })}
        </div>

        {store.boards.length > 1 && (
          <>
            <label className="field-label" style={{ marginTop: 14 }}>
              Доска
            </label>
            <div className="cm-projects">
              {store.boards.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={'cm-project' + (boardId === b.id ? ' active' : '')}
                  title={b.name}
                  onClick={() => setBoardId(b.id)}
                >
                  {b.icon ? (
                    <img className="cm-project-icon" src={b.icon} alt="" />
                  ) : (
                    <BoardInitial board={b} className="cm-project-ph" />
                  )}
                  <span className="cm-project-name">{b.name || 'Доска'}</span>
                </button>
              ))}
            </div>
          </>
        )}

        </>
        )}

        <label className="field-label" style={{ marginTop: 14 }}>
          Повторять
        </label>
        <RecurrenceFields
          freq={freq}
          setFreq={setFreq}
          weekdays={weekdays}
          setWeekdays={setWeekdays}
          monthdays={monthdays}
          setMonthdays={setMonthdays}
          month={month}
          setMonth={setMonth}
          day={day}
          setDay={setDay}
        />

        <label className="rec-time-toggle" style={{ marginTop: 14 }}>
          <input type="checkbox" checked={hasTime} onChange={(e) => setHasTime(e.target.checked)} />
          Указать время (иначе {isEvent ? 'событие' : 'задача'} закрепляется вверху дня в календаре)
        </label>
        {hasTime && (
          <div className="rec-time-row">
            <input type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} />
            <Select  value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {DURATIONS.map((d) => (
                <option key={d.v} value={d.v}>
                  {d.label}
                </option>
              ))}
            </Select>
          </div>
        )}

        {error && <div className="login-error" style={{ marginTop: 12 }}>{error}</div>}

        <ModalActions onDelete={series ? remove : undefined} onCancel={onClose} onSave={save} />
    </Modal>
  )
}
