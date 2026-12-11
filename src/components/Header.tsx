import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, CSSProperties } from 'react'
import type { ViewKind } from '../viewProps'
import { useBoard } from '../store'
import type { ID } from '../types'
import { cardMatchesQuery, NO_BOARD } from '../utils'
import { IcoChevronDown, IcoNavBoard, IcoNavCalendar, IcoNavNotes, IcoNavRecurring, IcoNone, IcoPlus, IcoSearch, IcoSettings, IcoSwitchBoard } from '../icons'
import type { IconProps } from '../icons'
import { NOTES_COLOR } from '../notes'
import './header.css'
import { Button, IconButton, Popover, PopoverLabel, PopoverRow, useAnchoredPopover, useDismiss, useMenuKeys, useEscape, useFocusTrap, useGhostExit } from '../ui'
import { NotificationBell } from './notifications/NotificationBell'
import { BoardInitial } from './Avatar'

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  synced: { text: 'Сохранено', cls: 'ok' },
  saving: { text: 'Сохранение…', cls: 'busy' },
  loading: { text: 'Загрузка…', cls: 'busy' },
  offline: { text: 'Офлайн — изменения сохранятся позже', cls: 'warn' },
  error: { text: 'Ошибка сохранения', cls: 'err' },
}

const VIEWS: { key: ViewKind; label: string; Icon: ComponentType<IconProps>; color: string }[] = [
  { key: 'board', label: 'Доска', Icon: IcoNavBoard, color: '#3b82f6' }, // синий
  { key: 'calendar', label: 'Календарь', Icon: IcoNavCalendar, color: '#f97316' }, // оранжевый
  { key: 'notes', label: 'Заметки', Icon: IcoNavNotes, color: NOTES_COLOR }, // жёлтый, как у Apple Notes
  { key: 'recurring', label: 'Повтор', Icon: IcoNavRecurring, color: '#22c55e' }, // зелёный
]

/** Название раздела — для шапки на телефоне и заголовка вкладки браузера */
export function viewLabel(view: ViewKind): string {
  return VIEWS.find((v) => v.key === view)?.label ?? ''
}

/**
 * Верхний хедер (как в Trello): название слева, по центру широкий поиск и кнопка
 * «Создать», справа статус сохранения и настройки. Разделы — в плавающей панели
 * снизу по центру (на телефоне вместо неё нижнее меню).
 */
export function Header({
  view,
  onViewChange,
  onSwitchBoard,
  onOpenSettings,
  onOpenCard,
  onCreate,
  boardFilter,
  onBoardFilterChange,
}: {
  view: ViewKind
  onViewChange: (v: ViewKind) => void
  /** «Выбрать другую доску» в панели разделов — окно выбора доски */
  onSwitchBoard: () => void
  onOpenSettings: () => void
  onOpenCard: (id: ID) => void
  /** «Создать»: задача, а в «Заметках» — заметка */
  onCreate: () => void
  boardFilter: ReadonlySet<ID>
  onBoardFilterChange: (f: ReadonlySet<ID>) => void
}) {
  const store = useBoard()
  const status = STATUS_LABEL[store.status] ?? STATUS_LABEL.synced
  const isNotes = view === 'notes'

  return (
    <header className="app-header">
      {/* Мобильная версия: разделы переехали в нижнюю навигацию, в шапке — название текущего */}
      <div className="header-title-mobile">{viewLabel(view)}</div>

      {/* В разделе «Доска» открыта одна доска — она выбирается в панели доски */}
      {view !== 'board' && <BoardTabs boardFilter={boardFilter} onChange={onBoardFilterChange} />}
      {/* Телефон: вместо ряда логотипов (не помещался) — одна кнопка с меню досок */}
      {view !== 'board' && <BoardFilterMenu boardFilter={boardFilter} onChange={onBoardFilterChange} />}

      <div className="header-center">
        {/* Поиск задач к заметкам не относится — у них свой поиск */}
        {!isNotes && <SearchBox onOpenCard={onOpenCard} />}
        <button
          type="button"
          className={'fab header-create' + (isNotes ? ' fab-note' : '')}
          onClick={onCreate}
          title={isNotes ? 'Создать заметку' : 'Создать задачу'}
          aria-label={isNotes ? 'Создать заметку' : 'Создать задачу'}
        >
          <span className="fab-plus" aria-hidden><IcoPlus size={16} strokeWidth={2.4} /></span>
          <span className="fab-text">Создать</span>
        </button>
      </div>

      <div className="header-right">
        <span
          className={`sync-status ${status.cls}`}
          title={store.lastError ?? (store.lastSyncAt ? `Синхронизировано: ${new Date(store.lastSyncAt).toLocaleTimeString('ru-RU')}` : '')}
        >
          <span className="sync-dot" />
          {status.text}
        </span>
        <NotificationBell onOpenCard={onOpenCard} />
        <IconButton icon={IcoSettings} size={20} label="Настройки" onClick={onOpenSettings} />
      </div>

      {/* Плавающая панель разделов снизу по центру (как в Trello) */}
      <nav className="view-tabs" aria-label="Вид">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            className={v.key === view ? 'active' : ''}
            onClick={() => onViewChange(v.key)}
            title={v.label}
            aria-current={v.key === view ? 'page' : undefined}
            style={{ '--section-color': v.color } as CSSProperties}
          >
            <span className="view-ico" aria-hidden>
              <v.Icon size={18} color={v.color} />
            </span>
            <span className="view-tab-label">{v.label}</span>
          </button>
        ))}
        <span className="view-tabs-sep" aria-hidden />
        <button type="button" className="view-tabs-switch" onClick={onSwitchBoard} title="Выбрать другую доску">
          <span className="view-ico" aria-hidden>
            <IcoSwitchBoard size={18} />
          </span>
          <span className="view-tab-label">Выбрать другую доску</span>
        </button>
      </nav>
    </header>
  )
}

/** Нижняя навигация по разделам — только в мобильной версии (иконка + подпись).
 *  Справа после разделов — кнопка «+» для быстрого создания задачи. */
export function BottomNav({
  view,
  onViewChange,
  onNewTask,
}: {
  view: ViewKind
  onViewChange: (v: ViewKind) => void
  onNewTask: () => void
}) {
  const addLabel = view === 'notes' ? 'Новая заметка' : 'Добавить задачу'
  return (
    <nav className="bottom-nav" aria-label="Разделы">
      {VIEWS.map((v) => {
        const active = v.key === view
        return (
          <button
            key={v.key}
            type="button"
            className={'bottom-nav-item' + (active ? ' active' : '')}
            style={active ? { color: v.color } : undefined}
            onClick={() => onViewChange(v.key)}
            aria-current={active ? 'page' : undefined}
          >
            <span className="bottom-nav-ico" aria-hidden>
              <v.Icon size={23} />
            </span>
            <span className="bottom-nav-label">{v.label}</span>
          </button>
        )
      })}
      <button
        type="button"
        className={'bottom-nav-item bottom-nav-add' + (view === 'notes' ? ' notes' : '')}
        onClick={onNewTask}
        title={addLabel}
        aria-label={addLabel}
      >
        <span className="bottom-nav-add-circle" aria-hidden><IcoPlus size={28} strokeWidth={2.4} /></span>
      </button>
    </nav>
  )
}

/**
 * Табы досок в шапке (календарь, повтор, заметки): по логотипу на каждую
 * доску и таб «Все». Это набор, как и фильтр участников: можно выбрать одну доску,
 * несколько (клик включает и выключает) или «Все» (пустой набор). В разделе
 * «Доска» не показываются — там открыта одна доска.
 */
function BoardTabs({ boardFilter, onChange }: { boardFilter: ReadonlySet<ID>; onChange: (f: ReadonlySet<ID>) => void }) {
  const store = useBoard()
  const boards = store.boards

  // В фильтре есть удалённые/недоступные доски (например, из сохранённого
  // фильтра) — убираем их, иначе фильтр «молча» прятал бы всё
  useEffect(() => {
    const live = [...boardFilter].filter((id) => id === NO_BOARD || boards.some((b) => b.id === id))
    if (live.length !== boardFilter.size) onChange(new Set(live))
  }, [boardFilter, boards, onChange])

  if (boards.length < 1) return null

  const toggle = (id: ID) => {
    const next = new Set(boardFilter)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange(next)
  }

  return (
    <div className="project-tabs" role="group" aria-label="Фильтр по доскам">
      {boards.map((b) => {
        const label = b.name?.trim() || 'Доска'
        const selected = boardFilter.has(b.id)
        return (
          <button
            key={b.id}
            type="button"
            aria-pressed={selected}
            aria-label={label}
            title={selected ? `${label} — убрать из фильтра` : `${label} — показать задачи доски`}
            className={'project-tab project-tab-logo' + (selected ? ' active' : '')}
            onClick={() => toggle(b.id)}
          >
            {b.icon ? (
              <img className="project-tab-icon" src={b.icon} alt="" />
            ) : (
              <BoardInitial board={b} className="project-tab-ph" />
            )}
          </button>
        )
      })}
      <button
        type="button"
        aria-pressed={boardFilter.has(NO_BOARD)}
        aria-label="Без доски"
        title={boardFilter.has(NO_BOARD) ? 'Без доски — убрать из фильтра' : 'Без доски — показать задачи и встречи, не привязанные к доске'}
        className={'project-tab project-tab-logo' + (boardFilter.has(NO_BOARD) ? ' active' : '')}
        onClick={() => toggle(NO_BOARD)}
      >
        <span className="project-tab-ph project-tab-none" aria-hidden>
          <IcoNone size={16} />
        </span>
      </button>
      <button
        type="button"
        aria-pressed={boardFilter.size === 0}
        className={'project-tab project-tab-all' + (boardFilter.size === 0 ? ' active' : '')}
        onClick={() => onChange(new Set())}
      >
        Все
      </button>
    </div>
  )
}

/**
 * Фильтр по доскам на телефоне: кнопка с логотипами выбранных досок (или «Все»),
 * по нажатию — меню с отметками. Тот же набор, что и у табов на десктопе.
 */
function BoardFilterMenu({ boardFilter, onChange }: { boardFilter: ReadonlySet<ID>; onChange: (f: ReadonlySet<ID>) => void }) {
  const store = useBoard()
  const boards = store.boards
  const pop = useAnchoredPopover(260)
  if (boards.length < 1) return null

  const toggle = (id: ID) => {
    const next = new Set(boardFilter)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange(next)
  }
  const picked = boards.filter((b) => boardFilter.has(b.id))
  const none = boardFilter.has(NO_BOARD)
  const shown = picked.slice(0, 2)
  const extra = picked.length - shown.length + (none ? 1 : 0)
  const summary = boardFilter.size === 0 ? 'Все доски' : [...picked.map((b) => b.name?.trim() || 'Доска'), ...(none ? ['Без доски'] : [])].join(', ')

  const logo = (b: (typeof boards)[number]) =>
    b.icon ? <img className="project-tab-icon" src={b.icon} alt="" /> : <BoardInitial board={b} className="project-tab-ph" />

  return (
    <>
      <button
        ref={pop.anchorRef}
        type="button"
        className={'board-filter-menu-btn' + (boardFilter.size ? ' active' : '')}
        onClick={pop.toggle}
        aria-haspopup="menu"
        aria-expanded={pop.isOpen}
        aria-label={`Доски: ${summary}`}
        title={`Доски: ${summary}`}
      >
        {boardFilter.size === 0 ? (
          <span className="board-filter-menu-all">Все</span>
        ) : (
          <span className="board-filter-menu-logos">
            {shown.map((b) => (
              <span key={b.id} className="board-filter-menu-logo">{logo(b)}</span>
            ))}
            {shown.length === 0 && none && (
              <span className="board-filter-menu-logo"><span className="project-tab-ph project-tab-none"><IcoNone size={14} /></span></span>
            )}
            {extra > 0 && shown.length > 0 && <span className="board-filter-menu-more">+{extra}</span>}
          </span>
        )}
        <IcoChevronDown size={14} />
      </button>
      {pop.pos && (
        <Popover ref={pop.panelRef} pos={pop.pos} className="board-filter-menu-pop">
          <PopoverLabel>Доски</PopoverLabel>
          <PopoverRow role="menuitemradio" active={boardFilter.size === 0} onClick={() => onChange(new Set())}>
            Все доски
          </PopoverRow>
          {boards.map((b) => (
            <PopoverRow key={b.id} role="menuitemcheckbox" active={boardFilter.has(b.id)} onClick={() => toggle(b.id)} leading={<span className="board-filter-menu-logo">{logo(b)}</span>}>
              {b.name?.trim() || 'Доска'}
            </PopoverRow>
          ))}
          <PopoverRow
            role="menuitemcheckbox"
            active={none}
            onClick={() => toggle(NO_BOARD)}
            leading={<span className="board-filter-menu-logo"><span className="project-tab-ph project-tab-none"><IcoNone size={14} /></span></span>}
          >
            Без доски
          </PopoverRow>
        </Popover>
      )}
    </>
  )
}

/** Полноэкранный поиск на телефоне: слой со своим Escape, фокусом и уходом */
function SearchOverlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEscape(onClose)
  useFocusTrap(true, ref)
  useGhostExit(ref, 'menu')
  return (
    <div ref={ref} className="search-overlay" role="dialog" aria-modal="true" aria-label="Поиск задач">
      {children}
    </div>
  )
}

/** Глобальный поиск задач: поле на десктопе, кнопка+полноэкранный оверлей на телефоне. */
function SearchBox({ onOpenCard }: { onOpenCard: (id: ID) => void }) {
  const store = useBoard()
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  const results = useMemo(() => {
    const q = query.trim()
    if (!q) return []
    const cols = new Map(store.columns.map((c) => [c.id, c]))
    // Ищем задачи на доске (у них есть статус-колонка); встречи и регулярные вне доски пропускаем.
    // Блоки (сон, спорт…) — не задачи, в поиске им не место.
    return store
      .liveCards()
      .filter((c) => c.kind !== 'block' && cols.has(c.columnId) && cardMatchesQuery(c, q))
      .slice(0, 30)
      .map((c) => ({ card: c, column: cols.get(c.columnId)! }))
  }, [query, store])

  // Клик вне и Escape — закрыть выпадашку на десктопе (на телефоне Escape
  // закрывает полноэкранный поиск — он верхний слой)
  const dropOpen = focused && !!query.trim() && !mobileOpen
  useDismiss(dropOpen, [boxRef], () => setFocused(false))
  const listRef = useRef<HTMLDivElement>(null)
  useMenuKeys(dropOpen, listRef, { autoFocus: false })
  /** Стрелка вниз из поля — к первому результату */
  const toResults = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown') return
    const first = (e.currentTarget.closest('.header-search, .search-overlay') as HTMLElement | null)?.querySelector<HTMLElement>('.search-result')
    if (first) {
      e.preventDefault()
      first.focus()
    }
  }

  const pick = (id: ID) => {
    onOpenCard(id)
    setQuery('')
    setFocused(false)
    setMobileOpen(false)
  }

  const closeMobile = () => {
    setMobileOpen(false)
    setQuery('')
  }

  const list = (
    <div ref={listRef} className={'search-results' + (mobileOpen ? '' : ' pop-in')} role="listbox" aria-label="Найденные задачи">
      {results.length === 0 ? (
        <div className="search-empty muted">{query.trim() ? 'Ничего не найдено' : 'Начните вводить название задачи'}</div>
      ) : (
        results.map(({ card, column }) => (
          <button key={card.id} type="button" className="search-result" role="option" onClick={() => pick(card.id)}>
            <span className="search-result-title">{card.title}</span>
            <span className="search-result-tags">
              <span className="search-result-status" title="Статус">
                {column.color && <span className="search-status-dot" style={{ background: column.color }} />}
                {column.title}
              </span>
            </span>
          </button>
        ))
      )}
    </div>
  )

  return (
    <div className="header-search" ref={boxRef}>
      {/* Десктоп: поле после табов */}
      <div className="header-search-field">
        <span className="header-search-ico" aria-hidden>
          <IcoSearch size={16} />
        </span>
        <input
          className="header-search-input"
          type="search"
          placeholder="Поиск задач"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onKeyDown={toResults}
          aria-label="Поиск задач"
          aria-expanded={dropOpen}
        />
        {focused && query.trim() && list}
      </div>

      {/* Мобильный: квадратная кнопка → полноэкранный поиск */}
      <IconButton icon={IcoSearch} size={20} label="Поиск" className="header-search-btn" onClick={() => setMobileOpen(true)} />
      {mobileOpen && (
        <SearchOverlay onClose={closeMobile}>
          <div className="search-overlay-bar">
            <span className="header-search-ico" aria-hidden>
              <IcoSearch size={18} />
            </span>
            <input
              className="search-overlay-input"
              type="search"
              placeholder="Поиск задач"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={toResults}
              aria-label="Поиск задач"
            />
            <Button variant="ghost" size="sm" onClick={closeMobile}>
              Отмена
            </Button>
          </div>
          <div className="search-overlay-results">{list}</div>
        </SearchOverlay>
      )}
    </div>
  )
}
