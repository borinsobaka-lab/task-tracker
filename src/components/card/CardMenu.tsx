// Меню «три точки» в шапке окна задачи: удаление (у повторяющейся — «эту / все»)

import { useBoard } from '../../store'
import type { Card } from '../../types'
import { IcoMenu, IcoTrash } from '../../icons'
import { IconButton, MenuItem, MenuLabel, Popover, useAnchoredPopover, confirmDialog } from '../../ui'

export function CardMenu({ card, onClose }: { card: Card; onClose: () => void }) {
  const store = useBoard()
  const pop = useAnchoredPopover(240)
  const series = card.seriesId ? store.seriesById(card.seriesId) : undefined
  const canDeleteSeries = !!series && !series.deleted
  const isMeeting = card.kind === 'meeting'
  const noun = isMeeting ? 'встречу' : card.kind === 'block' ? 'блок' : 'карточку'

  const deleteThis = async () => {
    pop.close()
    if (!canDeleteSeries && !(await confirmDialog({ title: `Удалить ${noun}?`, text: 'Это действие нельзя отменить.', confirmLabel: 'Удалить', danger: true }))) return
    store.deleteCard(card.id)
    onClose()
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
          {canDeleteSeries ? (
            <>
              <MenuLabel>Удалить {isMeeting ? 'встречу' : 'задачу'}</MenuLabel>
              <MenuItem icon={IcoTrash} danger onClick={deleteThis}>
                Только эту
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
