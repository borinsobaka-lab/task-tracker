// Меню этапа «Действия с этапом»: переименовать, сдвинуть, сортировать,
// цвет (палитра Trello 5×2) и удалить

import { useState } from 'react'
import { useBoard } from '../../store'
import type { Column } from '../../types'
import { IcoCheck, IcoMenu, IcoX } from '../../icons'
import { IconButton, MenuHeader, MenuItem, MenuLabel, MenuSeparator } from '../../ui'

/** Цвета этапа — как палитра списков в Trello (2 ряда по 5) */
const STAGE_COLORS = ['#4bce97', '#f5cd47', '#fea362', '#f87168', '#9f8fef', '#579dff', '#6cc3e0', '#94c748', '#e774bb', '#8590a2']

export function ColumnMenu({
  column,
  count,
  index,
  total,
  onRename,
}: {
  column: Column
  count: number
  /** Место этапа на доске — для пунктов «Сдвинуть влево/вправо» */
  index: number
  total: number
  onRename: () => void
}) {
  const store = useBoard()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)

  // Пункт меню: действие + закрыть меню
  const act = (fn: () => void) => () => {
    close()
    fn()
  }
  const remove = () => {
    const what = count ? `\n\nВместе с ним удалятся задачи этапа (${count}). Это действие нельзя отменить.` : ''
    if (confirm(`Удалить этап «${column.title}»?${what}`)) store.deleteColumn(column.id)
  }

  return (
    <div className="col-menu-wrap" onPointerDown={(e) => e.stopPropagation()}>
      <IconButton icon={IcoMenu} label="Действия с этапом" onClick={() => setOpen((o) => !o)} />
      {open && (
        <>
          <div className="menu-backdrop" onClick={close} />
          <div className="menu col-menu" role="menu" aria-label="Действия с этапом">
            <MenuHeader title="Действия с этапом" onClose={close} />
            <MenuItem onClick={act(onRename)}>Переименовать</MenuItem>
            {index > 0 && <MenuItem onClick={act(() => store.moveColumn(column.id, -1))}>Сдвинуть влево</MenuItem>}
            {index < total - 1 && <MenuItem onClick={act(() => store.moveColumn(column.id, 1))}>Сдвинуть вправо</MenuItem>}
            <MenuItem onClick={act(() => store.sortColumn(column.id, 'due'))}>Сортировать по дате выполнения</MenuItem>
            <MenuItem onClick={act(() => store.sortColumn(column.id, 'created'))}>Сортировать по дате создания</MenuItem>
            <MenuItem onClick={act(() => store.sortColumn(column.id, 'priority'))}>Сортировать по приоритету</MenuItem>
            <MenuSeparator />
            <MenuLabel>Изменить цвет этапа</MenuLabel>
            <div className="col-menu-colors">
              {STAGE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={'col-color-swatch' + (column.color === c ? ' active' : '')}
                  style={{ background: c }}
                  onClick={() => store.setColumnColor(column.id, c)}
                  title={c}
                  aria-label={`Цвет ${c}`}
                >
                  {column.color === c && <IcoCheck size={16} />}
                </button>
              ))}
            </div>
            <button type="button" className="col-color-none" onClick={() => store.setColumnColor(column.id, undefined)} disabled={!column.color}>
              <IcoX size={14} /> Без цвета
            </button>
            <MenuSeparator />
            <MenuItem danger onClick={act(remove)}>
              Удалить этап
            </MenuItem>
          </div>
        </>
      )}
    </div>
  )
}
