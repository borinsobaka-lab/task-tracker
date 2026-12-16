// Окно задачи: закреплённая шапка (доска, этап, тип, крестик) и начало левой
// колонки — отметка «выполнено», название и ряд кнопок «Участники / Метки / Даты / …»

import { useEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { useBoard } from '../../store'
import type { Card, CardKind } from '../../types'
import type { IconProps } from '../../icons'
import { IcoCheck, IcoChecklist, IcoChevronDown, IcoClock, IcoLabel, IcoMeeting, IcoPaperclip, IcoRecurring, IcoEvent, IcoUserPlus } from '../../icons'
import { CloseButton, Tabs, Popover, PopoverLabel, PopoverRow, useAnchoredPopover, Select } from '../../ui'
import { BoardAvatar } from '../Avatar'
import { CardMenu } from './CardMenu'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { shownTitle, TITLE_DEBOUNCE_MS } from './cardUtils'

export type CardActions = {
  onMembers: () => void
  onLabels: () => void
  onDates: () => void
  onChecklist: () => void
  onAttach: () => void
}

/** Закреплённая шапка окна: доска (как в Trello — слева), этап, тип и крестик */
export function CardTopBar({ card, onClose }: { card: Card; onClose: () => void }) {
  const isMeeting = card.kind === 'meeting'
  const isBlock = card.kind === 'block'
  const isTask = !isMeeting && !isBlock
  const isRecurring = !!card.seriesId

  return (
    <header className="cm-header">
      <div className="cm-header-top">
        <div className="cm-header-top-left">
          {!isBlock && <BoardChip card={card} />}
          {isTask && !isRecurring && <StageSelect card={card} />}
          {isRecurring ? (
            <span className="cm-recur-label">
              <span className="inline-ico"><IcoRecurring size={14} /></span>Повторяется
            </span>
          ) : (
            <KindToggle card={card} />
          )}
        </div>
        <div className="cm-header-top-right">
          {/* «Три точки» — удаление задачи (раньше было кнопкой внизу окна) */}
          <CardMenu card={card} onClose={onClose} />
          <CloseButton onClick={onClose} />
        </div>
      </div>
    </header>
  )
}

/** Начало левой колонки: отметка «выполнено», название и кнопки «Участники / Метки / Даты / …» */
export function CardTitleBlock({ card, actions }: { card: Card; actions: CardActions }) {
  const store = useBoard()
  const isMeeting = card.kind === 'meeting'
  const isBlock = card.kind === 'block'
  const isTask = !isMeeting && !isBlock

  return (
    <div className="cm-title-block">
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
          {isTask && <ActionButton icon={IcoLabel} onClick={actions.onLabels}>Метки</ActionButton>}
          <ActionButton icon={IcoClock} onClick={actions.onDates}>Даты</ActionButton>
          {isTask && <ActionButton icon={IcoChecklist} onClick={actions.onChecklist}>Чек-лист</ActionButton>}
          {isTask && <ActionButton icon={IcoPaperclip} onClick={actions.onAttach}>Вложение</ActionButton>}
        </div>
      )}
    </div>
  )
}

/** Доска задачи — кнопка в левом верхнем углу; в меню можно перенести задачу на другую доску */
function BoardChip({ card }: { card: Card }) {
  const store = useBoard()
  const pop = useAnchoredPopover(260)
  const board = store.allBoards.find((b) => b.id === card.boardId)
  const canMove = store.boards.length > 1
  return (
    <>
      <button
        ref={pop.anchorRef}
        type="button"
        className="cm-board-chip"
        title={canMove ? 'Перенести на другую доску' : 'Доска'}
        onClick={canMove ? pop.toggle : undefined}
        aria-haspopup={canMove ? 'menu' : undefined}
      >
        {board && <BoardAvatar board={board} size="xs" />}
        <span className="cm-board-chip-name">{board?.name || 'Доска'}</span>
        {canMove && <IcoChevronDown size={14} />}
      </button>
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="cm-board-pop">
          <PopoverLabel>Перенести на доску</PopoverLabel>
          {store.boards.map((b) => (
            <PopoverRow
              key={b.id}
              role="menuitemradio"
              active={b.id === card.boardId}
              leading={<BoardAvatar board={b} size="xs" />}
              onClick={() => {
                store.moveCardToBoard(card.id, b.id)
                pop.close()
              }}
            >
              {b.name || 'Доска'}
            </PopoverRow>
          ))}
        </Popover>
      )}
    </>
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
      <Select
        size="sm"
        inline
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
      </Select>
    </label>
  )
}

const KINDS: { kind: CardKind; label: string; Icon?: ComponentType<IconProps> }[] = [
  { kind: 'task', label: 'Задача' },
  { kind: 'meeting', label: 'Встреча', Icon: IcoMeeting },
  // 'block' в данных — «Событие» (пробуждение, обед…): личное, без выполнения, с цветом
  { kind: 'block', label: 'Событие', Icon: IcoEvent },
]

/** Переключатель типа: задача / встреча / событие */
function KindToggle({ card }: { card: Card }) {
  const store = useBoard()
  const current = card.kind ?? 'task'
  const setKind = (kind: CardKind) => {
    if (current === kind) return
    // Событие личное: без участников и зависимостей — его видит
    // только автор, и он не попадает в чужие календари.
    if (kind === 'block') store.updateCard(card.id, { kind, assigneeIds: [], blockedBy: undefined, done: false })
    else store.updateCard(card.id, { kind })
  }
  return (
    <Tabs
      className="cm-kind-toggle"
      size="sm"
      label="Тип"
      value={current}
      onChange={setKind}
      items={KINDS.map(({ kind, label, Icon }) => ({ value: kind, label, icon: Icon && <Icon size={14} /> }))}
    />
  )
}

function Subline({ card }: { card: Card }) {
  const text =
    card.seriesId && card.kind === 'meeting'
      ? 'Повторяющаяся встреча — видна только в календаре'
      : card.seriesId && card.kind === 'block'
        ? 'Повторяющееся событие — видно только вам; все повторения настраиваются в разделе «Повтор»'
      : card.seriesId
        ? 'Повторяющаяся задача — настраивается в разделе «Регулярное»'
        : card.kind === 'meeting'
          ? 'Встреча — видна только в календаре'
          : card.kind === 'block'
            ? 'Событие — видно только вам и только в календаре'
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
