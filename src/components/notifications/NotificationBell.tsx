// Колокольчик в шапке и панель уведомлений, как в Trello: уведомления собраны
// по задачам. У группы — превью карточки (название, срок, отметка «выполнено»),
// полоса цвета доски «ДОСКА: этап» и события с автором и датой. Свежие события
// видны сразу, старые — по кнопке «Показать предыдущую активность карточки».

import { useState } from 'react'
import { useBoard } from '../../store'
import type { AppNotification, Card, ID, Member } from '../../types'
import { eventLine } from '../../notifications'
import { boardAccentOf } from '../../boardBackgrounds'
import { fmtDayMonth, parseDateKey, toDateKey } from '../../utils'
import { IcoBell, IcoCheckCircle, IcoChevronDown, IcoClock } from '../../icons'
import { AssistantAvatar, Avatar, actorName } from '../Avatar'
import { Button, IconButton, Popover, Switch, useAnchoredPopover } from '../../ui'
import { getNotifyOn, setNotifyOn } from '../../config'
import { iosNeedsHomeScreen, notifyPermission, notifyTest, requestNotifyPermission } from '../../notify'
import { canUsePush, ensurePushSubscription, isPushActive } from '../../pushClient'
import { nativeCanNotify } from '../../nativeBridge'
import { fmtEventTime } from './format'
import './notifications.css'

const WIDTH = 440
/** Сколько последних событий группы видно сразу */
const VISIBLE = 3
const LS_UNREAD_ONLY = 'tt.notifUnreadOnly'

interface Group {
  cardId: ID
  items: AppNotification[] // новые первыми
  unread: boolean
}

export function NotificationBell({ onOpenCard }: { onOpenCard: (id: ID) => void }) {
  const store = useBoard()
  const pop = useAnchoredPopover(WIDTH)
  const unread = store.unreadCount
  const [unreadOnly, setUnreadOnlyState] = useState(() => localStorage.getItem(LS_UNREAD_ONLY) !== '0')
  const setUnreadOnly = (v: boolean) => {
    localStorage.setItem(LS_UNREAD_ONLY, v ? '1' : '0')
    setUnreadOnlyState(v)
  }

  // Группы по задачам, свежие сверху
  const groups: Group[] = []
  const byCard = new Map<ID, Group>()
  for (const n of store.notifications.slice(0, 300)) {
    let g = byCard.get(n.cardId)
    if (!g) {
      g = { cardId: n.cardId, items: [], unread: false }
      byCard.set(n.cardId, g)
      groups.push(g)
    }
    g.items.push(n)
    if (!store.isRead(n)) g.unread = true
  }
  const shown = unreadOnly ? groups.filter((g) => g.unread) : groups

  const markGroup = (g: Group) => {
    const ids = g.items.filter((n) => !store.isRead(n)).map((n) => n.id)
    if (ids.length) store.markNotificationsRead(ids)
  }
  const open = (g: Group) => {
    markGroup(g)
    pop.close()
    onOpenCard(g.cardId)
  }

  return (
    <span className="notif-bell">
      <IconButton
        ref={pop.anchorRef}
        icon={IcoBell}
        size={20}
        label={unread ? `Уведомления: ${unread} новых` : 'Уведомления'}
        onClick={pop.toggle}
        aria-expanded={pop.isOpen}
      />
      {unread > 0 && <span className="notif-badge" aria-hidden>{unread > 99 ? '99+' : unread}</span>}
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="notif-panel" role="dialog" style={{ width: WIDTH }}>
          <div className="notif-panel-head">
            <span className="notif-panel-title">Уведомления</span>
            <label className="notif-unread-only">
              <span>Только непрочитанные</span>
              <Switch checked={unreadOnly} onChange={setUnreadOnly} label="Показывать только непрочитанные" />
            </label>
          </div>
          <div className="notif-panel-sub">
            <button type="button" className="notif-mark-all" disabled={unread === 0} onClick={() => store.markNotificationsRead('all')}>
              Отметить все как прочитанное
            </button>
          </div>
          <DeviceNotifications />
          <DigestSettings />
          <div className="notif-list">
            {shown.length === 0 ? (
              <div className="notif-empty muted">
                {unreadOnly && groups.length > 0
                  ? 'Непрочитанных уведомлений нет.'
                  : 'Пока ничего нет. Здесь появятся события задач, где вы ответственный, и упоминания.'}
              </div>
            ) : (
              shown.map((g) => <NotificationGroup key={g.cardId} g={g} onOpen={() => open(g)} onMarkRead={() => markGroup(g)} />)
            )}
          </div>
        </Popover>
      )}
    </span>
  )
}

/**
 * Системные уведомления на этом устройстве, если они не работают: включить или
 * подсказать, что мешает. Когда всё включено — ничего не показываем. Настройки
 * открывает только владелец, поэтому сотруднику включить их можно здесь.
 */
function DeviceNotifications() {
  const [permission, setPermission] = useState(() => notifyPermission())
  const [on, setOn] = useState(() => getNotifyOn() && permission === 'granted' && (!canUsePush() || isPushActive()))
  const [failed, setFailed] = useState(false)
  if (on || nativeCanNotify()) return null
  const ios = iosNeedsHomeScreen()
  if (permission === 'unsupported' && !ios) return null

  const enable = async () => {
    const p = await requestNotifyPermission() // клик — жест: появится запрос разрешения
    setPermission(p)
    if (p !== 'granted') return
    setNotifyOn(true)
    const ok = !canUsePush() || (await ensurePushSubscription())
    setFailed(!ok)
    setOn(ok)
    if (ok) notifyTest()
  }
  const text = ios
    ? 'Чтобы приходили на iPhone: «Поделиться» → «На экран „Домой“», откройте приложение оттуда и войдите по почте.'
    : permission === 'denied'
      ? 'Запрещены. Разрешите их для «Задач» в настройках телефона или браузера.'
      : failed
        ? 'Не удалось подключиться. Проверьте интернет и попробуйте ещё раз.'
        : 'Выключены: при закрытом приложении ничего не придёт.'
  return (
    <div className="notif-digest notif-device">
      <span className="notif-digest-title">
        Уведомления на этом устройстве
        <span className="notif-device-text">{text}</span>
      </span>
      {!ios && permission !== 'denied' && (
        <Button variant="primary" size="sm" onClick={() => void enable()}>
          Включить
        </Button>
      )}
    </div>
  )
}

/** Утренняя сводка в 9:00: push (по умолчанию включён) и письмо (включает сам участник) */
function DigestSettings() {
  const store = useBoard()
  const me = store.identity
  if (!me) return null
  const push = me.digest?.push !== false
  const email = me.digest?.email === true
  const set = (patch: { push?: boolean; email?: boolean }) => store.updateMember(me.id, { digest: { push, email, ...patch } })
  return (
    <div className="notif-digest" title="Раз в день в 9:00: что сегодня, что просрочено, встречи и подзадачи. Если на сегодня ничего нет — сводка не приходит.">
      <span className="notif-digest-title">Утренняя сводка в 9:00</span>
      <label>
        <span>Push</span>
        <Switch checked={push} onChange={(v) => set({ push: v })} label="Утренняя сводка: push-уведомление" />
      </label>
      {me.email && (
        <label>
          <span>Письмо</span>
          <Switch checked={email} onChange={(v) => set({ email: v })} label="Утренняя сводка: письмо на почту" />
        </label>
      )}
    </div>
  )
}

function NotificationGroup({ g, onOpen, onMarkRead }: { g: Group; onOpen: () => void; onMarkRead: () => void }) {
  const store = useBoard()
  const [expanded, setExpanded] = useState(false)
  const live = store.data.cards[g.cardId]
  const card = live && !live.deleted ? live : undefined
  const title = card?.title.trim() || g.items[0].cardTitle || 'Без названия'
  const board = card ? store.allBoards.find((b) => b.id === card.boardId) : undefined
  const column = card ? store.data.columns.find((c) => c.id === card.columnId) : undefined
  const accent = boardAccentOf((k) => store.boardBackground(k), card?.boardId ?? '')
  const meeting = card?.kind === 'meeting'

  // Старые события ниже; показываем последние VISIBLE (в хронологическом порядке)
  const hidden = expanded ? 0 : Math.max(0, g.items.length - VISIBLE)
  const events = g.items.slice(0, g.items.length - hidden).reverse()

  return (
    <div className={'notif-group' + (g.unread ? ' unread' : '')}>
      <div className="notif-group-box">
        <button
          type="button"
          className={'notif-card' + (accent.light ? ' light' : '')}
          style={{ ['--acc' as string]: accent.css }}
          onClick={onOpen}
          disabled={!card}
          title={card ? 'Открыть задачу' : 'Задача удалена'}
        >
          <span className={'notif-card-face' + (card?.done ? ' done' : '')}>
            <span className="notif-card-title">
              {card?.done && <IcoCheckCircle size={18} className="notif-card-check" />}
              {title}
            </span>
            {card?.date && <DueBadge card={card} />}
            {!card && <span className="notif-card-deleted">Задача удалена</span>}
          </span>
          {card && (
            <span className="notif-card-where">
              <b>{board?.name ?? 'Доска'}:</b> {column?.title ?? '—'}
            </span>
          )}
        </button>
        <div className="notif-events">
          {hidden > 0 && (
            <button type="button" className="notif-more" onClick={() => setExpanded(true)}>
              <IcoChevronDown size={16} /> Показать предыдущую активность карточки ({hidden})
            </button>
          )}
          {events.map((n, i) => (
            <EventRow key={n.id} n={n} meeting={meeting} sameActorAsPrev={i > 0 && events[i - 1].actorId === n.actorId && events[i - 1].via === n.via} />
          ))}
        </div>
      </div>
      {g.unread ? (
        <button type="button" className="notif-group-dot" onClick={onMarkRead} aria-label="Отметить прочитанным" title="Отметить прочитанным" />
      ) : (
        <span className="notif-group-dot-ph" />
      )}
    </div>
  )
}

function EventRow({ n, meeting, sameActorAsPrev }: { n: AppNotification; meeting: boolean; sameActorAsPrev: boolean }) {
  const store = useBoard()
  const actor: Member | undefined = store.data.members.find((m) => m.id === n.actorId)
  const { line, quote } = eventLine(n, meeting)
  const unread = !store.isRead(n)
  return (
    <div className={'notif-event' + (unread ? ' unread' : '') + (sameActorAsPrev ? ' cont' : '')}>
      <span className="notif-event-avatar">
        {sameActorAsPrev ? null : n.via ? <AssistantAvatar onBehalfOf={actor?.name} size="sm" /> : actor ? <Avatar member={actor} size="sm" /> : null}
      </span>
      <span className="notif-event-body">
        {!sameActorAsPrev && (actor || n.via) && <span className="notif-event-actor">{actorName(n.via, actor)}</span>}
        <span className="notif-event-line">
          {line} <span className="notif-event-time">{fmtEventTime(n.updatedAt)}</span>
        </span>
        {quote && <span className="notif-event-quote">{quote}</span>}
      </span>
    </div>
  )
}

/** Срок на превью карточки: просрочен — красный, сегодня/завтра — жёлтый, выполнена — зелёный */
function DueBadge({ card }: { card: Card }) {
  const today = toDateKey(new Date())
  const tomorrow = toDateKey(new Date(Date.now() + 864e5))
  const end = card.endDate ?? card.date!
  const tone = card.done ? 'done' : end < today ? 'overdue' : end <= tomorrow ? 'soon' : ''
  let label = fmtDayMonth(parseDateKey(card.date!))
  if (card.endDate) label += ` – ${fmtDayMonth(parseDateKey(card.endDate))}`
  if (card.start) label += `, ${card.start}`
  return (
    <span className={'notif-due' + (tone ? ' ' + tone : '')}>
      <IcoClock size={14} /> {label}
    </span>
  )
}
