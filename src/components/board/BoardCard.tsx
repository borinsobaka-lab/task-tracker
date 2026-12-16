// Карточка на доске: название, значки (срок, чек-лист,
// вложения, описание, комментарии) и быстрое назначение участников.
// Карточка мемоизирована: всё, что ей нужно из хранилища, приходит в пропсах
// (cardInfo), а действия берут свежий store через useBoardRef — поэтому правка
// одной задачи не перерисовывает остальные карточки доски.

import { memo, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useBoardRef } from '../../store'
import type { BoardItem, BoardStore } from '../../store'
import type { Card, CustomBoard, ID, Member } from '../../types'
import { boardAccentOf } from '../../boardBackgrounds'
import { fmtDayMonth, hasContent, parseDateKey, toDateKey } from '../../utils'
import { IcoBell, IcoCalendar, IcoCheck, IcoComment, IcoDescription, IcoMeeting, IcoMirror, IcoPaperclip, IcoPlus, IcoTomato } from '../../icons'
import { Avatar, AvatarStack, BoardAvatar } from '../Avatar'
import { CardLabelsView } from '../card/Labels'
import { QuickCardMenu } from './QuickCardMenu'
import { assignableMembers } from '../card/CardMeta'
import { hasUnseenComments, liveComments } from '../commentsSeen'
import { useDismiss, useGhostExit, useMenuKeys } from '../../ui'

/** Зеркало в «Готово» своей доски, у правила которого есть обратное соответствие:
 *  оно показано выполненным, хотя исходная задача уехала в другой этап (не done) */
const mirrorDone = (info?: CardInfo): boolean => !!info?.mirror?.backDone && !!info.mirror.inLast

export function cardClassName({ card, mirror }: BoardItem, info?: CardInfo): string {
  return 'board-card' + (card.done || mirrorDone(info) ? ' done' : '') + (mirror ? ' mirror' : '')
}

/** Зеркало: доска-источник, её цвет и «галочка» через обратное соответствие */
interface MirrorInfo {
  srcBoard?: CustomBoard
  color: string
  /** Галочка = перенос зеркала в последний этап этой доски */
  backDone: boolean
  /** Зеркало лежит в последнем этапе своей доски */
  inLast: boolean
}

/** Что карточке нужно из хранилища (кроме самой задачи) */
export interface CardInfo {
  /** Доска задачи (метки) */
  board?: CustomBoard
  unread: number
  unseen: boolean
  /** Сколько помидоров (отрезков фокуса) уже сделано по задаче */
  pomos: number
  mirror?: MirrorInfo
}

function lastColumnOf(store: BoardStore, boardId: ID) {
  const cols = store.columnsOf(boardId)
  return { cols, last: cols.length > 1 ? cols[cols.length - 1] : undefined }
}

/** Данные карточки из хранилища (считается в колонке на каждую перерисовку — дёшево) */
export function cardInfo(store: BoardStore, item: BoardItem, seenAt: string | null): CardInfo {
  const card = item.card
  const commentCount = card.comments ? liveComments(card).length : 0
  const info: CardInfo = {
    board: store.allBoards.find((b) => b.id === card.boardId),
    unread: store.unreadForCard(card.id),
    unseen: commentCount > 0 && hasUnseenComments(card, store.identity?.id ?? null, seenAt),
    pomos: store.focusOfCard(card.id).pomos,
  }
  const mirror = item.mirror
  if (mirror) {
    const { last } = lastColumnOf(store, mirror.boardId)
    const backDone =
      !!last &&
      !!store.boards.find((b) => b.id === mirror.boardId)?.automations?.find((r) => r.id === mirror.ruleId && r.enabled)?.back?.some((x) => x.from === last.id && x.to)
    info.mirror = {
      srcBoard: info.board,
      color: boardAccentOf((k) => store.boardBackground(k), card.boardId).solid,
      backDone,
      inLast: !!last && mirror.columnId === last.id,
    }
  }
  return info
}

function sameInfo(a: CardInfo, b: CardInfo): boolean {
  if (a.board !== b.board || a.unread !== b.unread || a.unseen !== b.unseen || a.pomos !== b.pomos) return false
  if (!a.mirror || !b.mirror) return a.mirror === b.mirror
  const x = a.mirror
  const y = b.mirror
  return x.srcBoard === y.srcBoard && x.color === y.color && x.backDone === y.backDone && x.inLast === y.inLast
}

interface BoardCardProps {
  item: BoardItem
  info: CardInfo
  members: Member[]
  suppressClickRef: MutableRefObject<boolean>
  onOpenCard: (id: ID) => void
}

export const BoardCard = memo(function BoardCard({ item, info, members, suppressClickRef, onOpenCard }: BoardCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    data: { type: 'card' },
  })
  const [quick, setQuick] = useState<DOMRect | null>(null)
  const onOpen = () => onOpenCard(item.card.id)

  return (
    <>
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        ...(info.mirror ? { ['--mirror-color' as string]: info.mirror.color } : {}),
      }}
      className={cardClassName(item, info) + (isDragging ? ' card-source' : '')}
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
      <CardContent item={item} info={info} members={members} interactive />
    </div>
    {quick && <QuickCardMenu card={item.card} rect={quick} onOpen={onOpen} onClose={() => setQuick(null)} />}
    </>
  )
}, (a, b) =>
  a.item.id === b.item.id &&
  a.item.card === b.item.card &&
  a.item.mirror === b.item.mirror &&
  a.members === b.members &&
  a.suppressClickRef === b.suppressClickRef &&
  a.onOpenCard === b.onOpenCard &&
  sameInfo(a.info, b.info),
)

// Быстрое назначение ответственного прямо на карточке доски
function QuickAssign({ card, assignees }: { card: Card; assignees: Member[] }) {
  const getStore = useBoardRef()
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

  const pickable = pos ? assignableMembers(getStore(), card) : []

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
    getStore().updateCard(card.id, {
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

export function CardContent({ item, info, members, interactive }: { item: BoardItem; info: CardInfo; members: Member[]; interactive?: boolean }) {
  const getStore = useBoardRef()
  const card = item.card
  const src = info.mirror
  const total = card.checklist.length
  const doneCount = card.checklist.reduce((n, i) => n + (i.done ? 1 : 0), 0)
  const attachments = card.attachments.length
  const withDescription = hasContent(card.description)
  const commentCount = card.comments ? liveComments(card).length : 0
  const unseenComments = info.unseen
  const assignees = card.assigneeIds
    .map((id) => members.find((m) => m.id === id))
    .filter((m): m is Member => !!m)

  let dateLabel: string | null = null
  let overdue = false
  if (card.date) {
    dateLabel = fmtDayMonth(parseDateKey(card.date))
    if (card.start) dateLabel += `, ${card.start}`
    overdue = !card.done && !mirrorDone(info) && card.date < toDateKey(new Date())
  }

  // Зеркало, у правила которого есть обратное соответствие для «Готово» этой доски:
  // галочка = зеркало в «Готово» (исходная задача при этом едет в указанный этап)
  const mirror = item.mirror
  const backDone = !!src?.backDone
  const shownDone = !!card.done || (backDone && !!src?.inLast)
  const toggleDone = () => {
    const store = getStore()
    if (!backDone || !mirror) return store.setCardDone(card.id, !card.done)
    const { cols, last } = lastColumnOf(store, mirror.boardId)
    if (!last) return
    const to = shownDone ? cols[0] : last
    store.moveCard(mirror.id, to.id, store.cardsInColumn(to.id).length)
  }

  const unreadNotifs = info.unread
  const estPomos = card.estPomos ?? 0
  const showPomos = estPomos > 0 || info.pomos > 0
  const hasMeta =
    unreadNotifs > 0 ||
    dateLabel !== null || showPomos || total > 0 || attachments > 0 || withDescription || commentCount > 0 || assignees.length > 0

  return (
    <>
      <CardLabelsView card={card} board={info.board} />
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
          {showPomos && (
            <span
              className="card-badge pomo plain"
              title={`Помидоров сделано: ${info.pomos}${estPomos ? ` из ${estPomos}` : ''}`}
            >
              <IcoTomato size={15} /> {info.pomos}
              {estPomos ? `/${estPomos}` : ''}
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
                <QuickAssign card={card} assignees={assignees} />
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
        <div className="card-mirror-src" title={`Зеркало задачи с доски «${src.srcBoard?.name ?? ''}»`}>
          <IcoMirror size={13} aria-hidden />
          {src.srcBoard && <BoardAvatar board={src.srcBoard} size="xs" />}
          <span className="card-mirror-name">{src.srcBoard?.name ?? 'Другая доска'}</span>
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
