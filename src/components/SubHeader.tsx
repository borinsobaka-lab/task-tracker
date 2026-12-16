import type { ReactNode } from 'react'
import { useBoard } from '../store'
import type { ID } from '../types'
import './subheader.css'
import { BoardFilters } from './board/BoardFilters'

/**
 * Второй хедер (панель раздела): слева — элементы раздела (children), справа —
 * кнопка «Фильтры» (ответственные). Во всех разделах фильтр в одном месте и одного
 * вида: раньше в календаре и «Повторе» был ряд аватарок, а на доске — кнопка.
 * На телефоне у кнопки остаётся только значок, чтобы панель помещалась в ширину.
 * Поиск вынесен в верхний хедер.
 */
export function SubHeader({
  memberFilter,
  onMemberFilterChange,
  children,
  right,
  className,
  compact,
  filterSections,
  filterExtraCount,
  onResetFilters,
}: {
  memberFilter: ReadonlySet<ID>
  onMemberFilterChange: (f: ReadonlySet<ID>) => void
  children?: ReactNode
  right?: ReactNode
  /** Доп. класс: на доске панель полупрозрачная поверх фона доски (как в Trello) */
  className?: string
  /** Свою кнопку фильтров раздел передаёт в right (доска — участники этой доски) */
  compact?: boolean
  /** Доп. разделы в меню «Фильтры» (см. BoardFilters) */
  filterSections?: ReactNode
  filterExtraCount?: number
  onResetFilters?: () => void
}) {
  const store = useBoard()

  return (
    <div className={'subheader' + (compact ? ' subheader-compact' : '') + (className ? ' ' + className : '')}>
      {children && <div className="subheader-controls">{children}</div>}

      {(right || !compact) && (
        <div className="subheader-right">
          {right}
          {!compact && (
            <BoardFilters
              className="subheader-filters"
              members={store.visibleMembers}
              memberFilter={memberFilter}
              onMemberFilterChange={onMemberFilterChange}
              sections={filterSections}
              extraCount={filterExtraCount}
              onResetExtra={onResetFilters}
            />
          )}
        </div>
      )}
    </div>
  )
}
