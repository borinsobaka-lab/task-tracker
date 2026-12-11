// Быстрое меню карточки по правому клику (как в Trello): карточка поверх
// затемнения, название сразу можно поправить и сохранить, справа — действия:
// открыть, метки, участники, даты, копировать, удалить.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBoard } from '../../store'
import type { Card } from '../../types'
import type { IconProps } from '../../icons'
import { IcoArchive, IcoCard, IcoClock, IcoCopy, IcoLabel, IcoTrash, IcoUserPlus } from '../../icons'
import { Button, confirmDialog, useEscape, useBodyScrollLock, useFocusTrap, useGhostExit } from '../../ui'
import { CardLabels, LabelPicker } from '../card/Labels'
import { DatePicker, MemberPicker } from '../card/CardMeta'

type Panel = 'labels' | 'members' | 'dates' | null

export function QuickCardMenu({ card, rect, onOpen, onClose }: { card: Card; rect: DOMRect; onOpen: () => void; onClose: () => void }) {
  const store = useBoard()
  const [title, setTitle] = useState(card.title)
  const [panel, setPanel] = useState<Panel>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const sideRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [sideTop, setSideTop] = useState(0)
  // Escape — отмена (как в Trello): закрыть панель, затем меню без сохранения
  useEscape(() => (panel ? setPanel(null) : onClose()))
  useFocusTrap(true, menuRef)
  useBodyScrollLock(true)
  useGhostExit(overlayRef, 'modal', '.quick-menu')

  // Курсор — в конец названия, текст выделен (как в Trello)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
    }
  }, [title])

  // Нажатие мимо — НЕ ОТМЕНА: правку названия сохраняем (правило EVENTBASE —
  // промах мимо не стирает набранное). Отменить — Escape.
  const save = () => {
    const t = title.trim()
    if (t && t !== card.title) store.updateCard(card.id, { title: t })
    onClose()
  }
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Удалить карточку?', text: 'Она попадёт в корзину: вернуть можно в течение 30 дней.', confirmLabel: 'Удалить', danger: true }))) return
    store.deleteCard(card.id)
    onClose()
  }
  const copy = () => {
    store.copyCard(card.id)
    onClose()
  }
  const togglePanel = (p: Panel, e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const side = sideRef.current?.getBoundingClientRect()
    setSideTop(side ? r.top - side.top : 0)
    setPanel(panel === p ? null : p)
  }

  // Карточка остаётся на своём месте; действия — справа, если не помещаются — слева
  const width = Math.max(rect.width, 240)
  const room = window.innerWidth - rect.left - width
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  const sideLeft = room > 220
  const top = Math.max(8, Math.min(rect.top, window.innerHeight - 360))

  return createPortal(
    <div ref={overlayRef} className="quick-overlay" onMouseDown={(e) => e.target === e.currentTarget && save()} onContextMenu={(e) => e.preventDefault()}>
      <div ref={menuRef} className={'quick-menu' + (sideLeft ? '' : ' side-left')} style={{ left, top }} role="dialog" aria-modal="true" aria-label="Быстрое меню карточки">
        <div className="quick-card" style={{ width }}>
          <CardLabels card={card} />
          <textarea
            ref={ref}
            className="quick-title"
            value={title}
            rows={1}
            aria-label="Название карточки"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                save()
              }
            }}
          />
          <Button variant="primary" className="quick-save" onClick={save}>
            Сохранить
          </Button>
        </div>
        <div className="quick-actions" ref={sideRef} role="menu">
          <QuickAction icon={IcoCard} onClick={() => { onClose(); onOpen() }}>Открыть карточку</QuickAction>
          <QuickAction icon={IcoLabel} active={panel === 'labels'} onClick={(e) => togglePanel('labels', e)}>Изменить метки</QuickAction>
          <QuickAction icon={IcoUserPlus} active={panel === 'members'} onClick={(e) => togglePanel('members', e)}>Изменить участников</QuickAction>
          <QuickAction icon={IcoClock} active={panel === 'dates'} onClick={(e) => togglePanel('dates', e)}>Изменить даты</QuickAction>
          <QuickAction icon={IcoCopy} onClick={copy}>Копировать карточку</QuickAction>
          {!card.seriesId && card.kind !== 'meeting' && card.kind !== 'block' && (
            <QuickAction icon={IcoArchive} onClick={() => { store.archiveCard(card.id); onClose() }}>В архив</QuickAction>
          )}
          <QuickAction icon={IcoTrash} danger onClick={() => void remove()}>Удалить</QuickAction>
          {panel && (
            <div className={'quick-panel cm-pop pop-in' + (panel === 'dates' ? ' cm-pop-date' : '')} style={{ top: sideTop }}>
              {panel === 'labels' && <LabelPicker card={card} />}
              {panel === 'members' && <MemberPicker card={card} />}
              {panel === 'dates' && <DatePicker card={card} onDone={() => setPanel(null)} />}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function QuickAction({
  icon: Icon,
  active,
  danger,
  onClick,
  children,
}: {
  icon: ComponentType<IconProps>
  active?: boolean
  danger?: boolean
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}) {
  return (
    <button type="button" role="menuitem" className={'quick-action' + (active ? ' active' : '') + (danger ? ' danger' : '')} onClick={onClick}>
      <Icon size={16} />
      {children}
    </button>
  )
}
