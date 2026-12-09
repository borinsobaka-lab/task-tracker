// Выбор приоритета по матрице Эйзенхауэра прямо из карточки

import { useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useBoard } from '../../store'
import type { Card, EisenhowerQuadrant } from '../../types'
import { QUADRANT_COLOR, QUADRANT_LABEL, QUADRANTS } from '../../eisenhower'
import { IcoCheck, IcoChevronDown } from '../../icons'
import { useDismiss } from '../../ui'

export function PriorityPicker({ card }: { card: Card }) {
  const store = useBoard()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  useDismiss(open, [wrapRef], () => setOpen(false))
  const cur = card.priority

  const pick = (q: EisenhowerQuadrant | undefined) => {
    store.setPriority(card.id, q)
    setOpen(false)
  }
  const color = cur ? QUADRANT_COLOR[cur] : undefined

  const item = (key: EisenhowerQuadrant | undefined, dot: CSSProperties | null, text: ReactNode) => {
    const active = cur === key
    return (
      <button
        key={key ?? 'none'}
        type="button"
        className={'cm-prio-item' + (active ? ' active' : '')}
        role="menuitemradio"
        aria-checked={active}
        onClick={() => pick(key)}
      >
        <span className={'cm-prio-dot' + (dot ? '' : ' none')} style={dot ?? undefined} />
        <span className="cm-prio-item-text">{text}</span>
        {active && <span className="cm-prio-check"><IcoCheck size={16} /></span>}
      </button>
    )
  }

  return (
    <div className="cm-prio" ref={wrapRef}>
      <button
        type="button"
        className={'cm-prio-btn' + (cur ? ' set' : '')}
        style={color ? ({ ['--pc' as string]: color } as CSSProperties) : undefined}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Приоритет (матрица Эйзенхауэра)"
      >
        <span className="cm-prio-dot" style={{ background: color ?? 'transparent', borderColor: color ?? 'var(--border-strong)' }} />
        <span className="cm-prio-label">{cur ? QUADRANT_LABEL[cur] : 'Приоритет'}</span>
        <span className="cm-prio-caret" aria-hidden>
          <IcoChevronDown size={14} />
        </span>
      </button>
      {open && (
        <div className="cm-prio-menu" role="menu">
          {QUADRANTS.map((q) =>
            item(q.key, { background: q.color, borderColor: q.color }, <>
              {q.title}
              <span className="cm-prio-hint">{q.hint}</span>
            </>),
          )}
          <div className="cm-prio-sep" />
          {item(undefined, null, 'Без приоритета')}
        </div>
      )}
    </div>
  )
}
