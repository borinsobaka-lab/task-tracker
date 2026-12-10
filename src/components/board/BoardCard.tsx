// Карточка на доске: название, значки (срок, чек-лист,
// вложения, описание, комментарии) и быстрое назначение участников

import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useBoard } from '../../store'
import type { BoardItem } from '../../store'
import type { Card, CustomBoard, ID, Member } from '../../types'
import { boardAccentOf } from '../../boardBackgrounds'
import { fmtDayMonth, hasContent, parseDateKey, toDateKey } from '../../utils'
import { IcoBell, IcoCalendar, IcoCheck, IcoComment, IcoDescription, IcoMeeting, IcoMirror, IcoPaperclip, IcoPlus } from '../../icons'
import { Avatar, AvatarStack, BoardAvatar } from '../Avatar'
import { CardLabels } from '../card/Labels'
import { QuickCardMenu } from './QuickCardMenu'
import { assignableMembers } from '../card/CardMeta'
import { hasUnseenComments, liveComments, useCommentsSeen } from '../commentsSeen'
import { useDismiss, useGhostExit, useMenuKeys } from '../../ui'

export function cardClassName({ card, mirror }: BoardItem): string {
  return 'board-card' + (card.done ? ' done' : '') + (mirror ? ' mirror' : '')
}

/** Доска-источник зеркала и её цвет (цвет фона доски) */
function useMirrorSource(item: BoardItem): { board?: CustomBoard; color: string } | null {
  const store = useBoard()
  if (!item.mirror) return null
  const id = item.card.boardId
  const board = store.allBoards.find((b) => b.id === id)
  return { board, color: boardAccentOf((k) => store.boardBackground(k), id).solid }
}

export function BoardCard({
  item,
  members,
  suppressClickRef,
  onOpen,
}: {
  item: BoardItem
  members: Member[]
  suppressClickRef: MutableRefObject<boolean>
  onOpen: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    data: { type: 'card' },
  })
  const src = useMirrorSource(item)
  const [quick, setQuick] = useState<DOMRect | null>(null)

  return (
    <>
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        ...(src ? { ['--mirror-color' as string]: src.color } : {}),
      }}
      className={cardClassName(item) + (isDragging ? ' card-source' : '')}
      onClick={() => {
        if (!suppressClickRef.current) onOpen()
      }}
      // Правый клик — быстрое меню карточки (как в Trello)
      onContextMenu={(e) => {
        if (matchMedia('(pointer: coarse)').matches) return // на телефоне долгое нажатие — перетаскивание
        e.preventDefault()
        setQuick(e.currentTarget.getBoundingClientRect())
      }}
      {...attributes}
      {...listeners}
    >
      <CardContent item={item} members={members} interactive />
    </div>
    {quick && <QuickCardMenu card={item.card} rect={quick} onOpen={onOpen} onClose={() => setQuick(null)} />}
    </>
  )
}

// Быстрое назначение ответственного прямо на карточке доски
function QuickAssign({ card, members, assignees }: { card: Card; members: Member[]; assignees: Member[] }) {
  const store = useBoard()
  const [pos, setPos] = useState<{ right: number; bottom: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  // Клик мимо и Escape — закрыть (общий useDismiss: Escape получает верхний слой)
  useDismiss(!!pos, [popRef, btnRef], () => setPos(null))
  useEffect(() => {
    if (!pos) return
    // Поповер fixed — при прокрутке доски закрываем. Прокрутка самого списка
    // (длинный список участников) — не повод: раньше он закрывался от неё.
    const onScroll = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return
      setPos(null)
    }
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [pos])

  const pickable = assignableMembers(store, card)

  const openPop = () => {
    if (pos) {
      setPos(null)
      return
    }
    const r = btnRef.current!.getBoundingClientRect()
    setPos({ right: window.innerWidth - r.right, bottom: window.innerHeight - r.top + 6 })
  }

  const toggle = (id: ID) => {
    const has = card.assigneeIds.includes(id)
    store.updateCard(card.id, {
      assigneeIds: has ? card.assigneeIds.filter((x) => x !== id) : [...card.assigneeIds, id],
    })
  }

  return (
    <div className="card-assign" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <button
        ref={btnRef}
        type="button"
        className="card-assign-btn"
        title="Назначить ответственного"
        aria-label="Назначить ответственного"
        onClick={openPop}
        aria-haspopup="menu"
        aria-expanded={!!pos}
      >
        {assignees.length > 0 ? <AvatarStack members={assignees} size="sm" /> : <span className="card-add-avatar"><IcoPlus size={13} strokeWidth={2.4} /></span>}
      </button>
      {pos && (
        <AssignPop popRef={popRef} pos={pos}>
          {pickable.length === 0 && <div className="muted card-assign-empty">Добавьте участников в настройках</div>}
          {pickable.map((m) => {
            const on = card.assigneeIds.includes(m.id)
            return (
              <button key={m.id} type="button" role="menuitemcheckbox" aria-checked={on} className="card-assign-row" onClick={() => toggle(m.id)}>
                <Avatar member={m} size="sm" />
                <span className="card-assign-name">{m.name}</span>
                {on && <span className="card-assign-check"><IcoCheck size={15} /></span>}
              </button>
            )
          })}
        </AssignPop>
      )}
    </div>
  )
}

/** Список выбора ответственного: растёт из кнопки (открыт над ней), стрелки, уход тем же путём */
function AssignPop({ popRef, pos, children }: { popRef: MutableRefObject<HTMLDivElement | null>; pos: { right: number; bottom: number }; children: React.ReactNode }) {
  useMenuKeys(true, popRef)
  useGhostExit(popRef, 'menu')
  return (
    <div className="card-assign-pop pop-in" role="menu" aria-label="Ответственные" ref={popRef} style={{ right: pos.right, bottom: pos.bottom }}>
      {children}
    </div>
  )
}

export function CardContent({ item, members, interactive }: { item: BoardItem; members: Member[]; interactive?: boolean }) {
  const store = useBoard()
  const card = item.card
  const src = useMirrorSource(item)
  const { seenAt } = useCommentsSeen()
  const total = card.checklist.length
  const doneCount = card.checklist.reduce((n, i) => n + (i.done ? 1 : 0), 0)
  const attachments = card.attachments.length
  const withDescription = hasContent(card.description)
  const commentCount = liveComments(card).length
  const unseenComments = commentCount > 0 && hasUnseenComments(card, store.identity?.id ?? null, seenAt(card.id))
  const assignees = card.assigneeIds
    .map((id) => members.find((m) => m.id === id))
    .filter((m): m is Member => !!m)

  let dateLabel: string | null = null
  let overdue = false
  if (card.date) {
    dateLabel = fmtDayMonth(parseDateKey(card.date))
    if (card.start) dateLabel += `, ${card.start}`
    overdue = !card.done && card.date < toDateKey(new Date())
  }

  // Зеркало, у правила которого есть обратное соответствие для «Готово» этой доски:
  // галочка = зеркало в «Готово» (исходная задача при этом едет в указанный этап)
  const mirror = item.mirror
  const myCols = mirror ? store.columnsOf(mirror.boardId) : []
  const lastCol = myCols.length > 1 ? myCols[myCols.length - 1] : undefined
  const backDone =
    !!mirror && !!lastCol &&
    !!store.boards.find((b) => b.id === mirror.boardId)?.automations?.find((r) => r.id === mirror.ruleId && r.enabled)?.back?.some((x) => x.from === lastCol.id && x.to)
  const shownDone = !!card.done || (backDone && mirror!.columnId === lastCol!.id)
  const toggleDone = () => {
    if (!backDone) return store.setCardDone(card.id, !card.done)
    const to = shownDone ? myCols[0] : lastCol!
    store.moveCard(mirror!.id, to.id, store.cardsInColumn(to.id).length)
  }

  const unreadNotifs = store.unreadForCard(card.id)
  const hasMeta =
    unreadNotifs > 0 ||
    dateLabel !== null || total > 0 || attachments > 0 || withDescription || commentCount > 0 || assignees.length > 0

  return (
    <>
      <CardLabels card={card} />
      <div className="board-card-title">
        {interactive && card.kind !== 'meeting' && card.kind !== 'block' ? (
          // Как в Trello: кружок появляется при наведении, название сдвигается
          <button
            type="button"
            className={'card-done-toggle' + (shownDone ? ' on' : '')}
            title={shownDone ? 'Отметить невыполненной' : 'Отметить выполненной'}
            aria-label={shownDone ? 'Отметить невыполненной' : 'Отметить выполненной'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              toggleDone()
            }}
          >
            <CheckIcon />
          </button>
        ) : (
          card.done && (
            <span className="card-done-check" title="Выполнено" aria-label="Выполнено">
              <CheckIcon />
            </span>
          )
        )}
        {card.kind === 'meeting' && (
          <span className="card-meeting-ico" aria-hidden>
            <IcoMeeting size={14} />
          </span>
        )}
        <span className="board-card-title-text">{card.title}</span>
      </div>
      {(hasMeta || interactive) && (
        // Только кнопка «назначить» — она не занимает строку и видна при наведении (как в Trello)
        <div className={'board-card-meta' + (hasMeta ? '' : ' only-assign')}>
          {unreadNotifs > 0 && (
            <span className="card-badge notif" title={`Новых уведомлений: ${unreadNotifs}`}>
              <IcoBell size={15} /> {unreadNotifs}
            </span>
          )}
          {dateLabel && (
            <span className={'card-badge' + (overdue ? ' overdue' : '')} title={overdue ? 'Срок прошёл' : 'Дата'}>
              <CalendarIcon />
              {dateLabel}
            </span>
          )}
          {total > 0 && (
            <span
              className={'card-badge' + (doneCount === total ? ' complete' : '')}
              title={`Чек-лист: ${doneCount} из ${total}`}
            >
              <IcoCheck size={15} /> {doneCount}/{total}
            </span>
          )}
          {attachments > 0 && (
            <span className="card-badge plain" title={`Вложений: ${attachments}`}>
              <PaperclipIcon />
              {attachments}
            </span>
          )}
          {withDescription && (
            <span className="card-badge plain" title="Есть описание">
              <DescriptionIcon />
            </span>
          )}
          {commentCount > 0 && (
            <span
              className={'card-badge' + (unseenComments ? ' unseen' : ' plain')}
              title={unseenComments ? 'Есть непрочитанные комментарии' : `Комментариев: ${commentCount}`}
            >
              <IcoComment size={15} /> {commentCount}
            </span>
          )}
          {(interactive || assignees.length > 0) && (
            <span className="card-people">
              {interactive ? (
                <QuickAssign card={card} members={members} assignees={assignees} />
              ) : (
                assignees.length > 0 && (
                  <span className="card-assignees">
                    <AvatarStack members={assignees} size="sm" />
                  </span>
                )
              )}
            </span>
          )}
        </div>
      )}
      {src && (
        <div className="card-mirror-src" title={`Зеркало задачи с доски «${src.board?.name ?? ''}»`}>
          <IcoMirror size={13} aria-hidden />
          {src.board && <BoardAvatar board={src.board} size="xs" />}
          <span className="card-mirror-name">{src.board?.name ?? 'Другая доска'}</span>
        </div>
      )}
    </>
  )
}

function CheckIcon() {
  return <IcoCheck size={13} color="currentColor" aria-hidden />
}

function CalendarIcon() {
  return <IcoCalendar size={12} aria-hidden />
}

function PaperclipIcon() {
  return <IcoPaperclip size={15} aria-hidden />
}

function DescriptionIcon() {
  return <IcoDescription size={16} aria-hidden />
}
