// Шапка окна задачи: этап, тип (задача/встреча/блок), приоритет, крестик,
// отметка «выполнено», название и ряд кнопок «Участники / Даты / Чек-лист / Вложение»

import { useEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { useBoard } from '../../store'
import type { Card, CardKind } from '../../types'
import type { IconProps } from '../../icons'
import { IcoCheck, IcoChecklist, IcoClock, IcoMeeting, IcoPaperclip, IcoRecurring, IcoTimeBlock, IcoUserPlus } from '../../icons'
import { CloseButton } from '../../ui'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { PriorityPicker } from './PriorityPicker'
import { shownTitle, TITLE_DEBOUNCE_MS } from './cardUtils'

export type CardActions = {
  onMembers: () => void
  onDates: () => void
  onChecklist: () => void
  onAttach: () => void
}

export function CardHeader({ card, onClose, actions }: { card: Card; onClose: () => void; actions: CardActions }) {
  const store = useBoard()
  const isMeeting = card.kind === 'meeting'
  const isBlock = card.kind === 'block'
  const isTask = !isMeeting && !isBlock
  const isRecurring = !!card.seriesId

  return (
    <header className="cm-header">
      <div className="cm-header-top">
        <div className="cm-header-top-left">
          {isTask && !isRecurring && <StageSelect card={card} />}
          {isRecurring ? (
            <span className="cm-recur-label">
              <span className="inline-ico"><IcoRecurring size={14} /></span>Повторяется
            </span>
          ) : (
            <KindToggle card={card} />
          )}
          {/* Приоритет по матрице — только у задач (не у встреч и блоков) */}
          {isTask && <PriorityPicker card={card} />}
        </div>
        <CloseButton onClick={onClose} />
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
          <CardTitle card={card} />
          <Subline card={card} />
        </div>
      </div>
      {!isBlock && (
        <div className="cm-actions">
          <ActionButton icon={IcoUserPlus} onClick={actions.onMembers}>Участники</ActionButton>
          <ActionButton icon={IcoClock} onClick={actions.onDates}>Даты</ActionButton>
          {isTask && <ActionButton icon={IcoChecklist} onClick={actions.onChecklist}>Чек-лист</ActionButton>}
          {isTask && <ActionButton icon={IcoPaperclip} onClick={actions.onAttach}>Вложение</ActionButton>}
        </div>
      )}
    </header>
  )
}

function ActionButton({ icon: Icon, onClick, children }: { icon: ComponentType<IconProps>; onClick: () => void; children: string }) {
  return (
    <button type="button" className="cm-action" onClick={onClick}>
      <Icon size={15} /> {children}
    </button>
  )
}

/** Этап — чип в левом верхнем углу, как список в карточке Trello */
function StageSelect({ card }: { card: Card }) {
  const store = useBoard()
  return (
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
  )
}

const KINDS: { kind: CardKind; label: string; Icon?: ComponentType<IconProps> }[] = [
  { kind: 'task', label: 'Задача' },
  { kind: 'meeting', label: 'Встреча', Icon: IcoMeeting },
  { kind: 'block', label: 'Блок', Icon: IcoTimeBlock },
]

/** Переключатель типа: задача / встреча / блок */
function KindToggle({ card }: { card: Card }) {
  const store = useBoard()
  const current = card.kind ?? 'task'
  const setKind = (kind: CardKind) => {
    if (current === kind) return
    // Блок личный: без участников, приоритета и зависимостей — его видит
    // только автор, и он не попадает в чужие календари.
    if (kind === 'block') store.updateCard(card.id, { kind, assigneeIds: [], priority: undefined, blockedBy: undefined, done: false })
    else store.updateCard(card.id, { kind })
  }
  return (
    <div className="cm-kind-toggle" role="tablist" aria-label="Тип">
      {KINDS.map(({ kind, label, Icon }) => (
        <button key={kind} type="button" role="tab" aria-selected={current === kind} className={current === kind ? 'active' : ''} onClick={() => setKind(kind)}>
          {Icon && (
            <span className="inline-ico">
              <Icon size={14} />
            </span>
          )}
          {label}
        </button>
      ))}
    </div>
  )
}

function Subline({ card }: { card: Card }) {
  const text =
    card.seriesId && card.kind === 'meeting'
      ? 'Повторяющаяся встреча — видна только в календаре'
      : card.seriesId
        ? 'Повторяющаяся задача — настраивается в разделе «Регулярное»'
        : card.kind === 'meeting'
          ? 'Встреча — видна только в календаре'
          : card.kind === 'block'
            ? 'Блок времени — виден только вам и только в календаре'
            : null
  return text ? <span className="cm-subline muted">{text}</span> : null
}

/** Название: сохраняется с задержкой; внешние изменения подхватываются, когда поле не в фокусе */
function CardTitle({ card }: { card: Card }) {
  const store = useBoard()
  const [title, setTitle] = useState(shownTitle(card.title))
  const [focused, setFocused] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const lastCardTitle = useRef(card.title)

  const { run, flush } = useDebouncedValue((v) => {
    const t = v.trim()
    if (t && t !== card.title) store.updateCard(card.id, { title: t })
  }, TITLE_DEBOUNCE_MS)

  // Внешнее изменение (синхронизация): подхватываем, когда поле не в фокусе. Пока
  // пользователь редактирует — ref не трогаем, чтобы синхронизировать сразу после blur.
  useEffect(() => {
    if (card.title === lastCardTitle.current || focused) return
    lastCardTitle.current = card.title
    setTitle(shownTitle(card.title))
  }, [card.title, focused])

  // Высота по содержимому
  useEffect(() => {
    const el = ref.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
    }
  }, [title])

  // Новая (пустая) карточка: курсор сразу в названии
  useEffect(() => {
    if (!shownTitle(card.title).trim()) ref.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <textarea
      ref={ref}
      className="cm-title"
      value={title}
      rows={1}
      placeholder="Название карточки"
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        setTitle(e.target.value)
        run(e.target.value)
      }}
      onBlur={() => {
        flush()
        if (!title.trim()) setTitle(shownTitle(card.title))
        setFocused(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}
