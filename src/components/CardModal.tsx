// Модальное окно карточки: заголовок и колонка, участники, срок/время,
// описание (TipTap), чек-лист, вложения (включая drag&drop), удаление.
// Все изменения данных — только через методы store (useBoard()).

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useBoard } from '../store'
import type { BoardStore } from '../store'
import type { Attachment, Card, CardKind, ChecklistItem, EisenhowerQuadrant, ID, Member, RecurFreq, RecurrenceRule } from '../types'
import { fmtDayMonth, fmtFullDate, formatBytes, parseDateKey, toDateKey } from '../utils'
import { QUADRANT_COLOR, QUADRANT_LABEL, QUADRANTS } from '../eisenhower'
import { describeRule, ruleIsValid } from '../recurrence'
import { IcoCalendar, IcoCheck, IcoChecklist, IcoClock, IcoUserPlus, IcoChevronDown, IcoClose, IcoDescription, IcoFile, IcoGallery, IcoLock, IcoMeeting, IcoNone, IcoPaperclip, IcoPlus, IcoRecurring, IcoTimeBlock, IcoX } from '../icons'
import { Avatar } from './Avatar'
import { RichTextEditor } from './RichTextEditor'
import { RecurrenceFields } from './RecurrenceFields'
import { SheetGrabber } from './SheetGrabber'
import { CommentsPanel } from './Comments'
import { ImageViewer } from './ImageViewer'
import { isImageMime } from '../notes'
import './modal.css'

const MAX_FILE_SIZE = 15 * 1024 * 1024 // 15 МБ
const TITLE_DEBOUNCE_MS = 600
// Заглушка, которой store называет карточку без имени. В поле показываем её пустой,
// чтобы можно было сразу печатать (а не стирать «Без названия»).
const PLACEHOLDER_TITLE = 'Без названия'
const shownTitle = (t: string): string => (t === PLACEHOLDER_TITLE ? '' : t)

const DURATION_OPTIONS: { value: string; label: string }[] = [
  { value: '30', label: '30 мин' },
  { value: '60', label: '1 ч' },
  { value: '90', label: '1.5 ч' },
  { value: '120', label: '2 ч' },
  { value: '180', label: '3 ч' },
  { value: '240', label: '4 ч' },
  { value: 'allday', label: 'Весь день' },
]

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function durLabel(min: number): string {
  if (min < 60) return `${min} мин`
  return `${Math.round((min / 60) * 10) / 10} ч`
}

/** debounce со сбросом на unmount: несохранённое значение досылается */
function useDebouncedValue(fn: (v: string) => void, ms: number): { run: (v: string) => void; flush: () => void } {
  const fnRef = useRef(fn)
  fnRef.current = fn
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<string | null>(null)

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (pending.current !== null) {
      const v = pending.current
      pending.current = null
      fnRef.current(v)
    }
  }, [])

  const run = useCallback(
    (v: string) => {
      pending.current = v
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, ms)
    },
    [flush, ms],
  )

  useEffect(() => flush, [flush]) // flush при размонтировании

  return { run, flush }
}

// ---------- Корневой компонент ----------

/** Выбор приоритета по матрице Эйзенхауэра прямо из карточки. */
/** Доска задачи/встречи: можно перенести на другую доступную доску. */
function BoardPickerSection({ card }: { card: Card }) {
  const store = useBoard()
  const boards = store.boards
  if (boards.length < 2) return null // доска одна — выбирать не из чего
  return (
    <section className="cm-section">
      <span className="field-label">Доска</span>
      <div className="cm-projects">
        {boards.map((b) => (
          <button
            key={b.id}
            type="button"
            className={'cm-project' + (card.boardId === b.id ? ' active' : '')}
            title={b.name}
            aria-pressed={card.boardId === b.id}
            onClick={() => store.moveCardToBoard(card.id, b.id)}
          >
            {b.icon ? (
              <img className="cm-project-icon" src={b.icon} alt="" />
            ) : (
              <span className="cm-project-ph" aria-hidden>
                {(b.name || 'Д').charAt(0).toUpperCase()}
              </span>
            )}
            <span className="cm-project-name">{b.name || 'Доска'}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** Одна ссылка-чип на связанную задачу (перейти / убрать зависимость). */
function BlkChip({
  card,
  tone,
  onOpen,
  onRemove,
}: {
  card: Card
  tone: 'blocked' | 'blocks'
  onOpen: () => void
  onRemove: () => void
}) {
  return (
    <span className={'cm-blk-chip ' + tone + (card.done ? ' done' : '')}>
      <button type="button" className="cm-blk-open" onClick={onOpen} title="Перейти к задаче">
        {card.done && (
          <span className="inline-ico" aria-hidden>
            <IcoCheck size={12} />
          </span>
        )}
        {card.title.trim() || 'Без названия'}
      </button>
      <button
        type="button"
        className="cm-blk-x"
        onClick={onRemove}
        title="Убрать зависимость"
        aria-label="Убрать зависимость"
      >
        <IcoClose size={12} />
      </button>
    </span>
  )
}

/** Раздел «Блокировки»: чем заблокирована задача и какие задачи блокирует она сама.
 *  Показывается только если зависимости есть (создаются перетягиванием на Ганте). */
function BlockersSection({ card, onOpenCard }: { card: Card; onOpenCard?: (id: ID) => void }) {
  const store = useBoard()
  const all = store.liveCards()
  const blockers = (card.blockedBy ?? [])
    .map((id) => all.find((c) => c.id === id))
    .filter((c): c is Card => !!c)
  const blocking = all.filter((c) => (c.blockedBy ?? []).includes(card.id))
  if (blockers.length === 0 && blocking.length === 0) return null

  return (
    <section className="cm-section cm-blockers">
      <span className="field-label">
        <span className="inline-ico" aria-hidden><IcoLock size={14} /></span>Блокировки
      </span>
      {blockers.length > 0 && (
        <div className="cm-blk-group">
          <span className="cm-blk-label blocked">Заблокирована задачей:</span>
          <div className="cm-blk-list">
            {blockers.map((b) => (
              <BlkChip
                key={b.id}
                card={b}
                tone="blocked"
                onOpen={() => onOpenCard?.(b.id)}
                onRemove={() => store.removeDependency(b.id, card.id)}
              />
            ))}
          </div>
        </div>
      )}
      {blocking.length > 0 && (
        <div className="cm-blk-group">
          <span className="cm-blk-label blocks">Блокирует задачи:</span>
          <div className="cm-blk-list">
            {blocking.map((b) => (
              <BlkChip
                key={b.id}
                card={b}
                tone="blocks"
                onOpen={() => onOpenCard?.(b.id)}
                onRemove={() => store.removeDependency(card.id, b.id)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function PriorityPicker({ card }: { card: Card }) {
  const store = useBoard()
  const [open, setOpen] = useState(false)
  const cur = card.priority

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const pick = (q: EisenhowerQuadrant | undefined) => {
    store.setPriority(card.id, q)
    setOpen(false)
  }
  const color = cur ? QUADRANT_COLOR[cur] : undefined

  return (
    <div className="cm-prio">
      <button
        type="button"
        className={'cm-prio-btn' + (cur ? ' set' : '')}
        style={color ? ({ ['--pc' as string]: color } as CSSProperties) : undefined}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Приоритет (матрица Эйзенхауэра)"
      >
        <span
          className="cm-prio-dot"
          style={{ background: color ?? 'transparent', borderColor: color ?? 'var(--border-strong)' }}
        />
        <span className="cm-prio-label">{cur ? QUADRANT_LABEL[cur] : 'Приоритет'}</span>
        <span className="cm-prio-caret" aria-hidden>
          <IcoChevronDown size={14} />
        </span>
      </button>
      {open && (
        <>
          <div className="cm-prio-backdrop" onClick={() => setOpen(false)} />
          <div className="cm-prio-menu" role="menu">
            {QUADRANTS.map((q) => (
              <button
                key={q.key}
                type="button"
                className={'cm-prio-item' + (cur === q.key ? ' active' : '')}
                role="menuitemradio"
                aria-checked={cur === q.key}
                onClick={() => pick(q.key)}
              >
                <span className="cm-prio-dot" style={{ background: q.color, borderColor: q.color }} />
                <span className="cm-prio-item-text">
                  {q.title}
                  <span className="cm-prio-hint">{q.hint}</span>
                </span>
                {cur === q.key && <span className="cm-prio-check"><IcoCheck size={16} /></span>}
              </button>
            ))}
            <div className="cm-prio-sep" />
            <button
              type="button"
              className={'cm-prio-item' + (!cur ? ' active' : '')}
              role="menuitemradio"
              aria-checked={!cur}
              onClick={() => pick(undefined)}
            >
              <span className="cm-prio-dot none" />
              <span className="cm-prio-item-text">Без приоритета</span>
              {!cur && <span className="cm-prio-check"><IcoCheck size={16} /></span>}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** Повторение встречи: включить/выключить и настроить (неделя/месяц + дни). */
function MeetingRecurrence({ card }: { card: Card }) {
  const store = useBoard()
  const series = card.seriesId ? store.seriesById(card.seriesId) : undefined
  const isRec = !!series && series.kind === 'meeting' && !series.deleted
  const [on, setOn] = useState(isRec)
  const [freq, setFreq] = useState<RecurFreq>(series?.rule.freq ?? 'weekly')
  const [weekdays, setWeekdays] = useState<number[]>(
    series?.rule.weekdays ?? [card.date ? parseDateKey(card.date).getDay() : new Date().getDay()],
  )
  const [monthdays, setMonthdays] = useState<number[]>(
    series?.rule.monthdays ?? [card.date ? parseDateKey(card.date).getDate() : new Date().getDate()],
  )
  const [month, setMonth] = useState<number>(
    series?.rule.month ?? (card.date ? parseDateKey(card.date).getMonth() + 1 : new Date().getMonth() + 1),
  )
  const [day, setDay] = useState<number>(
    series?.rule.day ?? (card.date ? parseDateKey(card.date).getDate() : new Date().getDate()),
  )
  const first = useRef(true)

  const buildRule = (): RecurrenceRule =>
    freq === 'weekly'
      ? { freq, weekdays }
      : freq === 'monthly'
        ? { freq, monthdays }
        : freq === 'yearly'
          ? { freq, month, day }
          : { freq: 'daily' }

  // Применяем изменения частоты/дней, когда повтор включён (первый рендер пропускаем)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (!on) return
    const rule = buildRule()
    if (ruleIsValid(rule)) store.applyMeetingRecurrence(card.id, rule)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freq, weekdays, monthdays, month, day])

  const toggle = (checked: boolean) => {
    setOn(checked)
    if (checked) {
      const rule = buildRule()
      if (ruleIsValid(rule)) store.applyMeetingRecurrence(card.id, rule)
    } else {
      store.stopMeetingRecurrence(card.id)
    }
  }

  const rule = buildRule()
  return (
    <section className="cm-section">
      <label className="rec-time-toggle">
        <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />
        Повторяющаяся встреча
      </label>
      {on && (
        <div className="cm-recur-fields">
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
          {!ruleIsValid(rule) && (
            <div className="login-error" style={{ marginTop: 8 }}>
              {freq === 'weekly' ? 'Выберите хотя бы один день недели.' : 'Выберите хотя бы одно число месяца.'}
            </div>
          )}
          {ruleIsValid(rule) && <div className="cm-subline muted" style={{ marginTop: 6 }}>{describeRule(rule)}</div>}
        </div>
      )}
    </section>
  )
}

export function CardModal({
  cardId,
  onClose,
  onOpenCard,
}: {
  cardId: ID
  onClose: () => void
  onOpenCard?: (id: ID) => void
}) {
  const store = useBoard()
  const card = store.card(cardId)

  // Карточку удалили (в т.ч. с другого устройства) — закрываемся
  useEffect(() => {
    if (!card) onClose()
  }, [card, onClose])

  if (!card) return null
  return <CardModalInner key={cardId} card={card} store={store} onClose={onClose} onOpenCard={onOpenCard} />
}

// ---------- Содержимое (карточка гарантированно существует) ----------

function CardModalInner({
  card,
  store,
  onClose,
  onOpenCard,
}: {
  card: Card
  store: BoardStore
  onClose: () => void
  onOpenCard?: (id: ID) => void
}) {
  // --- заголовок ---
  const [title, setTitle] = useState(shownTitle(card.title))
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const lastCardTitle = useRef(card.title)

  const { run: runTitle, flush: flushTitle } = useDebouncedValue((v) => {
    const t = v.trim()
    if (t && t !== card.title) store.updateCard(card.id, { title: t })
  }, TITLE_DEBOUNCE_MS)

  const [titleFocused, setTitleFocused] = useState(false)

  // Внешнее изменение заголовка (синхронизация): подхватываем, когда поле не
  // в фокусе. Если пользователь в этот момент редактирует — НЕ трогаем ref,
  // чтобы синхронизировать сразу после blur (иначе заголовок в модалке навсегда
  // остался бы рассинхронизирован со свежим значением из хранилища).
  useEffect(() => {
    if (card.title === lastCardTitle.current) return
    if (titleFocused) return
    lastCardTitle.current = card.title
    setTitle(shownTitle(card.title))
  }, [card.title, titleFocused])

  // autosize
  useEffect(() => {
    const el = titleRef.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
    }
  }, [title])

  // Новая (пустая) карточка: ставим курсор сразу в поле названия, чтобы можно
  // было начать печатать без лишних кликов (кнопка «+», клик по календарю и т.п.).
  useEffect(() => {
    if (!shownTitle(card.title).trim()) titleRef.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- поповеры ---
  const [membersOpen, setMembersOpen] = useState(false)
  const [dateOpen, setDateOpen] = useState(false)
  const membersBlockRef = useRef<HTMLDivElement>(null)
  const dateBlockRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!membersOpen) return
    const onDown = (e: MouseEvent) => {
      if (membersBlockRef.current && !membersBlockRef.current.contains(e.target as Node)) setMembersOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [membersOpen])

  useEffect(() => {
    if (!dateOpen) return
    const onDown = (e: MouseEvent) => {
      if (dateBlockRef.current && !dateBlockRef.current.contains(e.target as Node)) setDateOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [dateOpen])

  // Открытая на весь экран картинка-вложение (см. «вложения» ниже)
  const [viewerId, setViewerId] = useState<ID | null>(null)

  // Escape: сначала закрывает открытый поповер, затем — модалку
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (viewerId) return // сначала закрывается просмотр картинки (это делает сам просмотрщик)
      if (membersOpen) {
        setMembersOpen(false)
        return
      }
      if (dateOpen) {
        setDateOpen(false)
        return
      }
      onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [viewerId, membersOpen, dateOpen, onClose])

  // --- срок/время: локальное состояние поповера ---
  const [dateVal, setDateVal] = useState('')
  const [endDateVal, setEndDateVal] = useState('')
  const [rangeMode, setRangeMode] = useState(false)
  const [timeVal, setTimeVal] = useState('')
  const [durVal, setDurVal] = useState('allday')

  const openDatePopover = () => {
    setDateVal(card.date ?? toDateKey(new Date()))
    setEndDateVal(card.endDate ?? '')
    setRangeMode(!!card.endDate)
    setTimeVal(card.start ?? '')
    setDurVal(card.start ? String(card.durationMin ?? 60) : 'allday')
    setDateOpen(true)
  }

  const saveDate = () => {
    if (!dateVal) return
    if (rangeMode) {
      const end = endDateVal && endDateVal >= dateVal ? endDateVal : dateVal
      store.setCardSpan(card.id, dateVal, end)
    } else if (durVal === 'allday' || !timeVal) {
      store.scheduleCard(card.id, dateVal, null)
    } else {
      store.scheduleCard(card.id, dateVal, timeVal, Number(durVal))
    }
    setDateOpen(false)
  }

  const clearDate = () => {
    store.scheduleCard(card.id, null)
    setDateOpen(false)
  }

  // --- тип карточки: задача / встреча / блок ---
  const isMeeting = card.kind === 'meeting'
  // Блок — личное занятое время (сон, спорт…): только название, описание и время
  const isBlock = card.kind === 'block'
  const isTask = !isMeeting && !isBlock
  const isRecurring = !!card.seriesId
  const series = card.seriesId ? store.seriesById(card.seriesId) : undefined
  const canDeleteSeries = !!series && !series.deleted
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const setKind = (kind: CardKind) => {
    if ((card.kind ?? 'task') === kind) return
    // Блок личный: без участников, приоритета и зависимостей — его видит
    // только автор, и он не попадает в чужие календари.
    if (kind === 'block')
      store.updateCard(card.id, { kind, assigneeIds: [], priority: undefined, blockedBy: undefined, done: false })
    else store.updateCard(card.id, { kind })
  }

  // --- ссылка на созвон (у встреч) ---
  const [meetingUrl, setMeetingUrl] = useState(card.meetingUrl ?? '')
  const urlFocused = useRef(false)
  const { run: runUrl, flush: flushUrl } = useDebouncedValue((v: string) => {
    store.updateCard(card.id, { meetingUrl: v.trim() || undefined })
  }, 600)
  useEffect(() => {
    if (!urlFocused.current) setMeetingUrl(card.meetingUrl ?? '')
  }, [card.meetingUrl])

  // --- чек-лист ---
  const [newItem, setNewItem] = useState('')
  const checklistDone = card.checklist.filter((i) => i.done).length
  const checklistTotal = card.checklist.length

  const addChecklistItem = () => {
    const t = newItem.trim()
    if (!t) return
    store.addChecklistItem(card.id, t)
    setNewItem('')
  }

  // --- вложения ---
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploads, setUploads] = useState<{ key: number; name: string }[]>([])
  const uploadKey = useRef(0)
  const [dragActive, setDragActive] = useState(false)
  const dragDepth = useRef(0)

  const handleFiles = async (files: File[]) => {
    if (!isTask) return // у встреч и блоков вложений нет
    const tooBig = files.filter((f) => f.size > MAX_FILE_SIZE)
    if (tooBig.length) {
      alert(
        tooBig.map((f) => `Файл «${f.name}» весит ${formatBytes(f.size)}.`).join('\n') + '\nМаксимальный размер — 15 МБ.',
      )
    }
    // Все выбранные файлы сразу видны в списке как «загрузка…», а грузятся по одному
    const queue = files.filter((f) => f.size <= MAX_FILE_SIZE).map((file) => ({ key: ++uploadKey.current, file }))
    if (!queue.length) return
    setUploads((u) => [...u, ...queue.map(({ key, file }) => ({ key, name: file.name }))])
    const failed: string[] = []
    for (const { key, file } of queue) {
      try {
        await store.uploadAttachment(card.id, file)
      } catch (e) {
        failed.push(`«${file.name}»: ${errMsg(e)}`)
      } finally {
        setUploads((u) => u.filter((x) => x.key !== key))
      }
    }
    if (failed.length) alert(`Не удалось загрузить ${failed.length > 1 ? 'файлы' : 'файл'}:\n${failed.join('\n')}`)
  }

  // Файлы можно перетащить только в задачу — у встреч и блоков вложений нет
  const hasFiles = (e: ReactDragEvent) => isTask && Array.from(e.dataTransfer.types).includes('Files')

  const onDragEnter = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth.current++
    setDragActive(true)
  }
  const onDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const onDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragActive(false)
  }
  const onDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth.current = 0
    setDragActive(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length) void handleFiles(files)
  }

  const removeAttachment = (att: Attachment): boolean => {
    if (!confirm(`Удалить вложение «${att.name}»?`)) return false
    store.removeAttachment(card.id, att.id).catch((e) => alert(`Не удалось удалить вложение: ${errMsg(e)}`))
    return true
  }

  const downloadAttachment = (att: Attachment) => {
    store.downloadAttachment(att).catch((e) => alert(`Не удалось скачать файл: ${errMsg(e)}`))
  }

  // Картинка открывается в просмотрщике прямо в приложении, остальные файлы — скачиваются
  const viewerAtt = viewerId ? card.attachments.find((a) => a.id === viewerId) : undefined
  const closeViewer = useCallback(() => setViewerId(null), [])
  const openAttachment = (att: Attachment) => {
    if (isImageMime(att.mime)) setViewerId(att.id)
    else downloadAttachment(att)
  }

  // --- участники ---
  const assignees = card.assigneeIds
    .map((id) => store.members.find((m) => m.id === id))
    .filter((m): m is Member => !!m)

  const toggleMember = (memberId: ID) => {
    const has = card.assigneeIds.includes(memberId)
    store.updateCard(card.id, {
      assigneeIds: has ? card.assigneeIds.filter((x) => x !== memberId) : [...card.assigneeIds, memberId],
    })
  }

  // --- удаление карточки ---
  const deleteCard = () => {
    // Повторяющаяся карточка — показываем выбор (эту / все); иначе обычное подтверждение.
    if (canDeleteSeries) {
      setConfirmingDelete(true)
      return
    }
    if (!confirm('Удалить карточку? Это действие нельзя отменить.')) return
    store.deleteCard(card.id)
    onClose()
  }
  const deleteThisInstance = () => {
    store.deleteCard(card.id)
    onClose()
  }
  const deleteWholeSeries = () => {
    if (series) store.deleteSeries(series.id)
    onClose()
  }

  // --- закрытие по клику именно по оверлею ---
  const overlayDown = useRef(false)

  const chipLabel = card.date
    ? card.endDate
      ? `${fmtDayMonth(parseDateKey(card.date))} – ${fmtDayMonth(parseDateKey(card.endDate))}`
      : `${fmtDayMonth(parseDateKey(card.date))}${
          card.start ? `, ${card.start} · ${durLabel(card.durationMin ?? 60)}` : ' · весь день'
        }`
    : 'Добавить дату'

  const durationOptions = DURATION_OPTIONS.some((o) => o.value === durVal)
    ? DURATION_OPTIONS
    : [{ value: durVal, label: durLabel(Number(durVal)) }, ...DURATION_OPTIONS]

  return (
    <div
      className="modal-overlay"
      // Закрытие по клику на подложку — на pointer-, а не mouse-событиях. Иначе на
      // телефоне тап по календарю, создающий черновик, порождает «фантомные» mouse-
      // события, которые прилетают уже на только что открывшуюся подложку и сразу её
      // закрывают (карточка мелькала и пропадала). Pointer-события открывающий тап
      // повторно не порождает — модалка остаётся открытой.
      onPointerDown={(e) => {
        overlayDown.current = e.target === e.currentTarget
      }}
      onPointerUp={(e) => {
        if (overlayDown.current && e.target === e.currentTarget) onClose()
        overlayDown.current = false
      }}
    >
      <div
        className={'modal cm' + (isTask ? ' cm-wide' : '') + (dragActive ? ' dragging' : '')}
        role="dialog"
        aria-modal="true"
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <SheetGrabber onClose={onClose} />
        {dragActive && <div className="cm-drop-hint">Отпустите, чтобы прикрепить файлы</div>}

        {/* ---------- Шапка ---------- */}
        <header className="cm-header">
          <div className="cm-header-top">
            <div className="cm-header-top-left">
              {/* Этап — чип в левом верхнем углу, как список в карточке Trello */}
              {isTask && !isRecurring && (
                <label className="cm-stage-chip" title="Этап">
                  <select
                    className="cm-col-select"
                    aria-label="Этап"
                    value={card.columnId}
                    onChange={(e) => {
                      const colId = e.target.value
                      if (colId !== card.columnId) store.moveCard(card.id, colId, store.cardsInColumn(colId).length)
                    }}
                  >
                    {store.columnsOf(card.boardId).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {isRecurring ? (
                <span className="cm-recur-label"><span className="inline-ico"><IcoRecurring size={14} /></span>Повторяется</span>
              ) : (
                <div className="cm-kind-toggle" role="tablist" aria-label="Тип">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isTask}
                    className={isTask ? 'active' : ''}
                    onClick={() => setKind('task')}
                  >
                    Задача
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isMeeting}
                    className={isMeeting ? 'active' : ''}
                    onClick={() => setKind('meeting')}
                  >
                    <span className="inline-ico"><IcoMeeting size={14} /></span>Встреча
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isBlock}
                    className={isBlock ? 'active' : ''}
                    onClick={() => setKind('block')}
                  >
                    <span className="inline-ico"><IcoTimeBlock size={14} /></span>Блок
                  </button>
                </div>
              )}
              {/* Приоритет по матрице — только у задач (не у встреч и блоков) */}
              {isTask && <PriorityPicker card={card} />}
            </div>
            <button type="button" className="cm-close" title="Закрыть" aria-label="Закрыть" onClick={onClose}>
              <IcoX size={22} />
            </button>
          </div>
          <div className="cm-header-title-row">
            {/* Встречи и блоки не отмечают выполненными — они просто проходят по времени */}
            {isTask && (
              <button
                type="button"
                className={'cm-done' + (card.done ? ' on' : '')}
                title={card.done ? 'Отметить невыполненной' : 'Отметить выполненной'}
                aria-label={card.done ? 'Отметить невыполненной' : 'Отметить выполненной'}
                onClick={() => store.setCardDone(card.id, !card.done)}
              >
                <IcoCheck size={18} color="currentColor" />
              </button>
            )}
            <div className="cm-header-main">
              <textarea
                ref={titleRef}
                className="cm-title"
                value={title}
                rows={1}
                placeholder="Название карточки"
                onFocus={() => setTitleFocused(true)}
                onChange={(e) => {
                  setTitle(e.target.value)
                  runTitle(e.target.value)
                }}
                onBlur={() => {
                  flushTitle()
                  if (!title.trim()) setTitle(shownTitle(card.title))
                  setTitleFocused(false)
                }}
                onKeyDown={(e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.currentTarget.blur()
                  }
                }}
              />
              {isRecurring && isMeeting ? (
                <span className="cm-subline muted">Повторяющаяся встреча — видна только в календаре</span>
              ) : isRecurring ? (
                <span className="cm-subline muted">Повторяющаяся задача — настраивается в разделе «Регулярное»</span>
              ) : isMeeting ? (
                <span className="cm-subline muted">Встреча — видна только в календаре</span>
              ) : isBlock ? (
                <span className="cm-subline muted">Блок времени — виден только вам и только в календаре</span>
              ) : null}
            </div>
          </div>
          {!isBlock && (
            <div className="cm-actions">
              <button type="button" className="cm-action" onClick={() => setMembersOpen(true)}>
                <IcoUserPlus size={15} /> Участники
              </button>
              <button type="button" className="cm-action" onClick={() => openDatePopover()}>
                <IcoClock size={15} /> Даты
              </button>
              {isTask && (
                <button
                  type="button"
                  className="cm-action"
                  onClick={(e) => e.currentTarget.closest('.cm')?.querySelector<HTMLInputElement>('.cm-check-add')?.focus()}
                >
                  <IcoChecklist size={15} /> Чек-лист
                </button>
              )}
              {isTask && (
                <button type="button" className="cm-action" onClick={() => fileInputRef.current?.click()}>
                  <IcoPaperclip size={15} /> Вложение
                </button>
              )}
            </div>
          )}
        </header>

        <div className="cm-body">
        <div className="cm-main">

        {/* ---------- Мета: участники и срок ---------- */}
        <div className="cm-meta">
          {/* У блока участников нет — он личный */}
          {!isBlock && (
          <div className="cm-meta-block" ref={membersBlockRef}>
            <span className="field-label">Участники</span>
            <div className="cm-members">
              {assignees.map((m) => (
                <Avatar key={m.id} member={m} />
              ))}
              <button
                type="button"
                className="cm-add-member"
                title="Назначить участников"
                aria-label="Назначить участников"
                onClick={() => setMembersOpen((o) => !o)}
              >
                <IcoPlus size={16} />
              </button>
            </div>
            {membersOpen && (
              <div className="cm-pop cm-pop-members">
                {store.members.length === 0 ? (
                  <div className="muted cm-pop-empty">Участников пока нет — добавьте их в настройках</div>
                ) : (
                  store.members.map((m) => {
                    const on = card.assigneeIds.includes(m.id)
                    return (
                      <button type="button" key={m.id} className="cm-member-row" onClick={() => toggleMember(m.id)}>
                        <Avatar member={m} size="sm" />
                        <span className="cm-member-name">{m.name}</span>
                        {on && <span className="cm-member-check"><IcoCheck size={15} /></span>}
                      </button>
                    )
                  })
                )}
              </div>
            )}
          </div>
          )}

          <div className="cm-meta-block" ref={dateBlockRef}>
            <span className="field-label">{isBlock ? 'Время' : 'Срок'}</span>
            <button
              type="button"
              className={'chip cm-date-chip' + (card.date ? ' active' : '')}
              onClick={() => (dateOpen ? setDateOpen(false) : openDatePopover())}
            >
              <CalendarGlyph />
              {chipLabel}
            </button>
            {dateOpen && (
              <div className="cm-pop cm-pop-date">
                <div>
                  <span className="field-label">{rangeMode ? 'Дата начала' : 'Дата'}</span>
                  <input type="date" className="input" value={dateVal} onChange={(e) => setDateVal(e.target.value)} />
                </div>
                {rangeMode ? (
                  <div>
                    <span className="field-label">Дата окончания</span>
                    <input
                      type="date"
                      className="input"
                      value={endDateVal}
                      min={dateVal}
                      onChange={(e) => setEndDateVal(e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="cm-date-grid">
                    <div>
                      <span className="field-label">Время</span>
                      <input
                        type="time"
                        className="input"
                        value={timeVal}
                        onChange={(e) => {
                          const v = e.target.value
                          setTimeVal(v)
                          if (v && durVal === 'allday') setDurVal('60')
                          if (!v) setDurVal('allday')
                        }}
                      />
                    </div>
                    <div>
                      <span className="field-label">Длительность</span>
                      <select
                        className="input"
                        value={durVal}
                        onChange={(e) => {
                          const v = e.target.value
                          setDurVal(v)
                          if (v === 'allday') setTimeVal('')
                        }}
                      >
                        {durationOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
                <label className="cm-range-toggle">
                  <input
                    type="checkbox"
                    checked={rangeMode}
                    onChange={(e) => {
                      const on = e.target.checked
                      setRangeMode(on)
                      if (on) {
                        setTimeVal('')
                        setDurVal('allday')
                        if (!endDateVal || endDateVal < dateVal) setEndDateVal(dateVal)
                      } else {
                        setEndDateVal('')
                      }
                    }}
                  />
                  Несколько дней (диапазон)
                </label>
                <div className="cm-pop-actions">
                  <button type="button" className="btn btn-primary btn-sm" disabled={!dateVal} onClick={saveDate}>
                    Сохранить
                  </button>
                  <button type="button" className="btn btn-sm" disabled={!card.date} onClick={clearDate}>
                    Убрать дату
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ---------- Доска (у блока нет) ---------- */}
        {!isBlock && <BoardPickerSection card={card} />}

        {/* ---------- Ссылка на созвон (у встреч) ---------- */}
        {isMeeting && (
          <section className="cm-section">
            <span className="field-label">Ссылка на созвон</span>
            <div className="cm-meeting-url">
              <input
                className="input"
                type="url"
                inputMode="url"
                placeholder="https://meet.google.com/…  ·  https://zoom.us/…"
                value={meetingUrl}
                onFocus={() => (urlFocused.current = true)}
                onChange={(e) => {
                  setMeetingUrl(e.target.value)
                  runUrl(e.target.value)
                }}
                onBlur={() => {
                  urlFocused.current = false
                  flushUrl()
                }}
              />
              {meetingUrl.trim() && (
                <a className="btn btn-sm" href={meetingUrl.trim()} target="_blank" rel="noreferrer">
                  Открыть
                </a>
              )}
            </div>
          </section>
        )}

        {/* ---------- Повторение (у встреч) ---------- */}
        {isMeeting && <MeetingRecurrence card={card} />}

        {/* ---------- Блокировки (зависимости, задаются на Ганте) ---------- */}
        {!isBlock && <BlockersSection card={card} onOpenCard={onOpenCard} />}

        {/* ---------- Описание ---------- */}
        <section className="cm-section">
          <span className="field-label"><span className="inline-ico" aria-hidden><IcoDescription size={14} /></span>Описание</span>
          <RichTextEditor
            value={card.description}
            onChange={(html) => store.updateCard(card.id, { description: html })}
            placeholder="Добавьте описание…"
          />
        </section>

        {/* ---------- Чек-лист (только у задач) ---------- */}
        {isTask && (
        <section className="cm-section">
          <div className="cm-check-head">
            <span className="field-label"><span className="inline-ico" aria-hidden><IcoCheck size={14} /></span>Чек-лист</span>
            {checklistTotal > 0 && (
              <span className="cm-check-count">
                {checklistDone}/{checklistTotal}
              </span>
            )}
          </div>
          {checklistTotal > 0 && (
            <div className="cm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={checklistTotal} aria-valuenow={checklistDone}>
              <div style={{ width: `${(checklistDone / checklistTotal) * 100}%` }} />
            </div>
          )}
          <div className="cm-check-list">
            {card.checklist.map((item) => (
              <ChecklistRow
                key={item.id}
                item={item}
                onToggle={(done) => store.updateChecklistItem(card.id, item.id, { done })}
                onRename={(text) => store.updateChecklistItem(card.id, item.id, { text })}
                onRemove={() => store.removeChecklistItem(card.id, item.id)}
              />
            ))}
          </div>
          <input
            className="input cm-check-add"
            placeholder="Добавить пункт…"
            value={newItem}
            onChange={(e) => setNewItem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addChecklistItem()
              }
              if (e.key === 'Escape' && newItem) {
                setNewItem('')
                e.stopPropagation()
              }
            }}
          />
        </section>
        )}

        {/* ---------- Вложения (только у задач) ---------- */}
        {isTask && (
        <section className="cm-section">
          <div className="cm-att-head">
            <span className="field-label"><span className="inline-ico" aria-hidden><IcoPaperclip size={14} /></span>Вложения</span>
            <button type="button" className="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
              Прикрепить файл
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : []
                e.currentTarget.value = ''
                if (files.length) void handleFiles(files)
              }}
            />
          </div>
          <div className="cm-att-list">
            {uploads.map((u) => (
              <div className="cm-att cm-att-uploading" key={`up-${u.key}`}>
                <span className="spinner" />
                <span className="cm-att-name-plain">{u.name}</span>
                <span className="muted">загрузка…</span>
              </div>
            ))}
            {card.attachments.map((att) => (
              <div className="cm-att" key={att.id}>
                <span className="cm-att-icon" aria-hidden="true">
                  {isImageMime(att.mime) ? <IcoGallery size={18} /> : <IcoFile size={18} />}
                </span>
                <button
                  type="button"
                  className="cm-att-name"
                  title={isImageMime(att.mime) ? 'Открыть' : 'Скачать'}
                  onClick={() => openAttachment(att)}
                >
                  {att.name}
                </button>
                <span className="cm-att-meta muted">
                  {formatBytes(att.size)} · {fmtDayMonth(new Date(att.uploadedAt))}
                </span>
                <button
                  type="button"
                  className="icon-btn cm-att-del"
                  title="Удалить вложение"
                  aria-label="Удалить вложение"
                  onClick={() => removeAttachment(att)}
                >
                  <IcoClose size={16} />
                </button>
              </div>
            ))}
            {uploads.length === 0 && card.attachments.length === 0 && (
              <div className="muted cm-att-empty">Файлов нет — перетащите их сюда или нажмите «Прикрепить файл»</div>
            )}
          </div>
          {viewerAtt && (
            <ImageViewer
              att={viewerAtt}
              load={store.attachmentBlob}
              onClose={closeViewer}
              onDownload={() => downloadAttachment(viewerAtt)}
              onRemove={() => removeAttachment(viewerAtt) && closeViewer()}
              removeLabel="Удалить"
            />
          )}
        </section>
        )}

        {/* ---------- Футер ---------- */}
        <footer className="cm-footer">
          <span className="muted">Создано {fmtFullDate(new Date(card.createdAt))}</span>
          {confirmingDelete && canDeleteSeries ? (
            <div className="cm-del-choice">
              <span className="cm-del-q">Удалить {isMeeting ? 'встречу' : 'задачу'}:</span>
              <button type="button" className="btn btn-danger btn-sm" onClick={deleteThisInstance}>
                только эту
              </button>
              <button type="button" className="btn btn-danger btn-sm" onClick={deleteWholeSeries}>
                все повторяющиеся
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setConfirmingDelete(false)}>
                Отмена
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-danger btn-sm" onClick={deleteCard}>
              Удалить {isMeeting ? 'встречу' : isBlock ? 'блок' : 'карточку'}
            </button>
          )}
        </footer>
        </div>
        {isTask && <CommentsPanel card={card} />}
        </div>
      </div>
    </div>
  )
}

// ---------- Пункт чек-листа ----------

function ChecklistRow({
  item,
  onToggle,
  onRename,
  onRemove,
}: {
  item: ChecklistItem
  onToggle: (done: boolean) => void
  onRename: (text: string) => void
  onRemove: () => void
}) {
  const [text, setText] = useState(item.text)
  const inputRef = useRef<HTMLInputElement>(null)

  // Внешнее изменение текста — подхватываем, если пункт сейчас не редактируется
  useEffect(() => {
    if (document.activeElement !== inputRef.current) setText(item.text)
  }, [item.text])

  const commit = () => {
    const t = text.trim()
    if (!t) {
      setText(item.text)
      return
    }
    if (t !== item.text) onRename(t)
  }

  return (
    <div className={'cm-check-row' + (item.done ? ' done' : '')}>
      <input
        type="checkbox"
        className="cm-checkbox"
        checked={item.done}
        onChange={(e) => onToggle(e.target.checked)}
        aria-label={item.done ? 'Снять отметку' : 'Отметить выполненным'}
      />
      <input
        ref={inputRef}
        className="cm-check-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') {
            setText(item.text)
            e.currentTarget.blur()
            e.stopPropagation()
          }
        }}
      />
      <button type="button" className="icon-btn cm-check-del" title="Удалить пункт" aria-label="Удалить пункт" onClick={onRemove}>
        <IcoClose size={16} />
      </button>
    </div>
  )
}

function CalendarGlyph() {
  return <IcoCalendar size={14} aria-hidden />
}
