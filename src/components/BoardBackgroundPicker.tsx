// Выбор фона доски (градиенты и цвета, как в Trello) — в настройках доски.
// Фон применяется сразу, без «Сохранить».

import { useBoard } from '../store'
import { BOARD_COLORS, BOARD_GRADIENTS, boardBgKey, findBoardBackground, legacyBgKey } from '../boardBackgrounds'
import type { BoardBackground } from '../boardBackgrounds'
import { IcoCheck } from '../icons'

export function BoardBackgroundGrid({ boardId }: { boardId: string }) {
  const store = useBoard()
  const key = boardBgKey(boardId)
  const currentId = findBoardBackground(store.boardBackground(key) ?? store.boardBackground(legacyBgKey(boardId))).id

  const tile = (bg: BoardBackground) => {
    const active = bg.id === currentId
    return (
      <button
        key={bg.id}
        type="button"
        className={'bg-tile' + (active ? ' active' : '') + (bg.light ? ' light' : '')}
        style={{ background: bg.css }}
        onClick={() => store.setBoardBackground(key, bg.id)}
        title={bg.name}
        aria-label={bg.name}
        aria-pressed={active}
      >
        {bg.emoji && <span className="bg-tile-emoji" aria-hidden>{bg.emoji}</span>}
        {active && <IcoCheck size={24} strokeWidth={2.4} className="bg-tile-check" />}
      </button>
    )
  }

  return (
    <div className="bg-picker">
      <div className="bg-dialog-label">Градиенты</div>
      <div className="bg-grid">{BOARD_GRADIENTS.map(tile)}</div>
      <div className="bg-dialog-label">Цвета</div>
      <div className="bg-grid">{BOARD_COLORS.map(tile)}</div>
    </div>
  )
}
