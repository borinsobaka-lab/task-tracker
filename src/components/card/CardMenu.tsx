// Меню «три точки» в шапке окна задачи: удаление (у повторяющейся — «эту / все»)

import { useBoard } from '../../store'
import type { Card } from '../../types'
import { IcoArchive, IcoMenu, IcoRestore, IcoTrash } from '../../icons'
import { IconButton, MenuItem, MenuLabel, Popover, useAnchoredPopover, confirmDialog } from '../../ui'

export function CardMenu({ card, onClose }: { card: Card; onClose: () => void }) {
  const store = useBoard()
  const pop = useAnchoredPopover(240)
  const series = card.seriesId ? store.seriesById(card.seriesId) : undefined
  const canDeleteSeries = !!series && !series.deleted
  const isMeeting = card.kind === 'meeting'
  const noun = isMeeting ? 'встречу' : card.kind === 'block' ? 'событие' : 'карточку'

  const deleteThis = async () => {
    pop.close()
    if (!canDeleteSeries && !(await confirmDialog({ title: `Удалить ${noun}?`, text: `${card.kind === 'block' ? 'Оно попадёт' : 'Она попадёт'} в корзину (на доске — «Архив и корзина»): вернуть можно в течение 30 дней.`, confirmLabel: 'Удалить', danger: true }))) return
    store.deleteCard(card.id)
    onClose()
  }
  // В архив — обычные задачи (у встреч, блоков и повторов архива нет)
  const canArchive = !isMeeting && card.kind !== 'block' && !card.seriesId
  const toggleArchive = () => {
    pop.close()
    if (card.archivedAt) store.unarchiveCard(card.id)
    else {
      store.archiveCard(card.id)
      onClose()
    }
  }
  const deleteSeries = () => {
    if (series) store.deleteSeries(series.id)
    pop.close()
    onClose()
  }

  return (
    <>
      <IconButton ref={pop.anchorRef} icon={IcoMenu} size={20} label="Действия с задачей" className="cm-menu-btn" onClick={pop.toggle} />
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={{ left: pop.pos.left, top: pop.pos.top }} className="cm-menu-pop">
          {canArchive && (
            <MenuItem icon={card.archivedAt ? IcoRestore : IcoArchive} onClick={toggleArchive}>
              {card.archivedAt ? 'Вернуть из архива' : 'В архив'}
            </MenuItem>
          )}
          {canDeleteSeries ? (
            <>
              <MenuLabel>Удалить {isMeeting ? 'встречу' : card.kind === 'block' ? 'событие' : 'задачу'}</MenuLabel>
              <MenuItem icon={IcoTrash} danger onClick={deleteThis}>
                {card.kind === 'block' ? 'Только это' : 'Только эту'}
              </MenuItem>
              <MenuItem icon={IcoTrash} danger onClick={deleteSeries}>
                Все повторяющиеся
              </MenuItem>
            </>
          ) : (
            <MenuItem icon={IcoTrash} danger onClick={deleteThis}>
              Удалить {noun}
            </MenuItem>
          )}
        </Popover>
      )}
    </>
  )
}
