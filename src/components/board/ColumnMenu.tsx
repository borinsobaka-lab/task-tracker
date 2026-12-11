// Меню этапа «Действия с этапом»: переименовать, сдвинуть, сортировать,
// цвет (палитра Trello 5×2) и удалить

import { useRef, useState } from 'react'
import { useBoard } from '../../store'
import type { Column } from '../../types'
import { IcoCheck, IcoMenu, IcoX } from '../../icons'
import { IconButton, MenuHeader, MenuItem, MenuLabel, MenuPanel, MenuSeparator, confirmDialog } from '../../ui'

/** Цвета этапа — как палитра списков в Trello (2 ряда по 5) */
const STAGE_COLORS = ['#4bce97', '#f5cd47', '#fea362', '#f87168', '#9f8fef', '#579dff', '#6cc3e0', '#94c748', '#e774bb', '#8590a2']
/** Имена цветов — для подсказки и экранного диктора (код цвета он читал бы буквами) */
const COLOR_NAMES: Record<string, string> = {
  '#4bce97': 'Зелёный',
  '#f5cd47': 'Жёлтый',
  '#fea362': 'Оранжевый',
  '#f87168': 'Красный',
  '#9f8fef': 'Фиолетовый',
  '#579dff': 'Синий',
  '#6cc3e0': 'Голубой',
  '#94c748': 'Салатовый',
  '#e774bb': 'Розовый',
  '#8590a2': 'Серый',
}

export function ColumnMenu({
  column,
  count,
  index,
  total,
  onRename,
  onOpenArchive,
}: {
  column: Column
  count: number
  /** Место этапа на доске — для пунктов «Сдвинуть влево/вправо» */
  index: number
  total: number
  onRename: () => void
  /** Открыть окно «Архив и корзина» */
  onOpenArchive?: () => void
}) {
  const store = useBoard()
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(false)

  // Пункт меню: действие + закрыть меню
  const act = (fn: () => void) => () => {
    close()
    fn()
  }
  const remove = async () => {
    const ok = await confirmDialog({
      title: `Удалить этап «${column.title}»?`,
      text: count ? `Задачи этапа (${count}) попадут в корзину — их можно вернуть в течение 30 дней. Сам этап восстановить нельзя.` : 'Это действие нельзя отменить.',
      confirmLabel: 'Удалить этап',
      danger: true,
    })
    if (ok) store.deleteColumn(column.id)
  }

  return (
    <div className="col-menu-wrap" onPointerDown={(e) => e.stopPropagation()}>
      <IconButton ref={btnRef} icon={IcoMenu} label="Действия с этапом" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} />
      {open && (
        <MenuPanel anchorRef={btnRef} onClose={close} label="Действия с этапом" className="col-menu">
            <MenuHeader title="Действия с этапом" onClose={close} />
            <MenuItem onClick={act(onRename)}>Переименовать</MenuItem>
            {index > 0 && <MenuItem onClick={act(() => store.moveColumn(column.id, -1))}>Сдвинуть влево</MenuItem>}
            {index < total - 1 && <MenuItem onClick={act(() => store.moveColumn(column.id, 1))}>Сдвинуть вправо</MenuItem>}
            <MenuItem onClick={act(() => store.sortColumn(column.id, 'due'))}>Сортировать по дате выполнения</MenuItem>
            <MenuItem onClick={act(() => store.sortColumn(column.id, 'created'))}>Сортировать по дате создания</MenuItem>
            {total > 1 && index === total - 1 && (
              <>
                <MenuSeparator />
                <MenuItem onClick={act(() => store.archiveDoneInColumn(column.id))}>Убрать выполненные в архив</MenuItem>
                {onOpenArchive && <MenuItem onClick={act(onOpenArchive)}>Открыть архив</MenuItem>}
              </>
            )}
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
                  title={COLOR_NAMES[c] ?? c}
                  aria-label={`Цвет: ${COLOR_NAMES[c] ?? c}`}
                  aria-pressed={column.color === c}
                >
                  {column.color === c && <IcoCheck size={16} />}
                </button>
              ))}
            </div>
            <button type="button" className="col-color-none" onClick={() => store.setColumnColor(column.id, undefined)} disabled={!column.color}>
              <IcoX size={14} /> Без цвета
            </button>
            <MenuSeparator />
            <MenuItem danger onClick={act(() => void remove())}>
              Удалить этап
            </MenuItem>
        </MenuPanel>
      )}
    </div>
  )
}
