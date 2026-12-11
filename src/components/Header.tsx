import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType, CSSProperties } from 'react'
import type { ViewKind } from '../viewProps'
import { useBoard } from '../store'
import type { ID } from '../types'
import { NO_BOARD, fmtDayMonth, parseDateKey } from '../utils'
import { highlightParts, searchAll } from '../search'
import type { SearchHit } from '../search'
import { HOTKEY_GROUPS, KbdHint, getKbdHints, setKbdHints } from '../hotkeys'
import { IcoCheckCircle, IcoCheckSquare, IcoMeeting, IcoRecurring, IcoChevronDown, IcoKeyboard, IcoNotes, IcoNavBoard, IcoNavCalendar, IcoNavNotes, IcoNavFocus, IcoNavRecurring, IcoNone, IcoPlus, IcoSearch, IcoSettings, IcoSwitchBoard } from '../icons'
import type { IconProps } from '../icons'
import { NOTES_COLOR } from '../notes'
import './header.css'
import { Button, IconButton, Modal, ModalHeader, Switch, Popover, PopoverLabel, PopoverRow, useAnchoredPopover, useDismiss, useMenuKeys, useEscape, useFocusTrap, useGhostExit } from '../ui'
import { NotificationBell } from './notifications/NotificationBell'
import { BoardInitial } from './Avatar'
import { FocusChip } from '../focus/FocusChip'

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
  { key: 'focus', label: 'Фокус', Icon: IcoNavFocus, color: '#e5484d' }, // томатный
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
  onOpenNote,
  onOpenHotkeys,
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
  /** Открыть заметку из поиска (в разделе «Заметки») */
  onOpenNote: (id: ID) => void
  /** Окно «Горячие клавиши» */
  onOpenHotkeys: () => void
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
      {/* Мобильная версия: разделы переехали в нижнюю навигацию, в шапке — название текущего.
          На доске здесь кнопка выбора доски (BoardView кладёт её сюда порталом). */}
      <div className={'header-title-mobile' + (view === 'board' ? ' has-board-pick' : '')}>
        {/* Свой пустой слот: React не трогает его содержимое, иначе смена подписи
            стирала бы кнопку, положенную порталом */}
        <span className="header-board-slot" />
        {view === 'board' ? null : viewLabel(view)}
      </div>

      {/* В разделе «Доска» открыта одна доска — она выбирается в панели доски */}
      {view !== 'board' && view !== 'focus' && <BoardTabs boardFilter={boardFilter} onChange={onBoardFilterChange} />}
      {/* Телефон: вместо ряда логотипов (не помещался) — одна кнопка с меню досок */}
      {view !== 'board' && view !== 'focus' && <BoardFilterMenu boardFilter={boardFilter} onChange={onBoardFilterChange} />}

      <div className="header-center">
        {/* Общий поиск — в одном месте во всех разделах (в «Заметках» тоже) */}
        <SearchBox onOpenCard={onOpenCard} onOpenNote={onOpenNote} />
        <button
          type="button"
          className={'fab header-create' + (isNotes ? ' fab-note' : '')}
          onClick={onCreate}
          title={isNotes ? 'Создать заметку (N)' : 'Создать задачу (N)'}
          aria-keyshortcuts="N"
          aria-label={isNotes ? 'Создать заметку' : 'Создать задачу'}
        >
          <span className="fab-plus" aria-hidden><IcoPlus size={16} strokeWidth={2.4} /></span>
          <span className="fab-text">Создать</span>
          <KbdHint k="N" />
        </button>
      </div>

      <div className="header-right">
        <span
          className={`sync-status ${status.cls}`}
          title={store.lastError ?? (store.lastSyncAt ? `${status.text}. Синхронизировано: ${new Date(store.lastSyncAt).toLocaleTimeString('ru-RU')}` : status.text)}
        >
          <span className="sync-dot" />
          <span className="sync-text">{status.text}</span>
        </span>
        <FocusChip active={view === 'focus'} onOpen={() => onViewChange('focus')} />
        <IconButton icon={IcoKeyboard} size={20} label="Горячие клавиши (?)" className="header-hotkeys-btn" onClick={onOpenHotkeys} />
        <NotificationBell onOpenCard={onOpenCard} />
        <IconButton icon={IcoSettings} size={20} label="Настройки" onClick={onOpenSettings} />
      </div>

      {/* Плавающая панель разделов снизу по центру (как в Trello) */}
      <nav className="view-tabs" aria-label="Вид">
        {VIEWS.map((v, i) => (
          <button
            key={v.key}
            className={v.key === view ? 'active' : ''}
            onClick={() => onViewChange(v.key)}
            title={`${v.label} (${i + 1})`}
            aria-keyshortcuts={String(i + 1)}
            aria-current={v.key === view ? 'page' : undefined}
            style={{ '--section-color': v.color } as CSSProperties}
          >
            <span className="view-ico" aria-hidden>
              <v.Icon size={18} color={v.color} />
            </span>
            <span className="view-tab-label">{v.label}</span>
            <KbdHint k={String(i + 1)} />
          </button>
        ))}
        <span className="view-tabs-sep" aria-hidden />
        <button type="button" className="view-tabs-switch" onClick={onSwitchBoard} title="Выбрать другую доску (B)" aria-keyshortcuts="B">
          <span className="view-ico" aria-hidden>
            <IcoSwitchBoard size={18} />
          </span>
          <span className="view-tab-label">Выбрать другую доску</span>
          <KbdHint k="B" />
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

/** Общий поиск по задачам, встречам и заметкам: поле на десктопе, кнопка+полноэкранный оверлей на телефоне. */
/** Вид результата поиска: подпись и значок плашки (цвет — в header.css, .type-*) */
const SEARCH_TYPES = {
  task: { label: 'Задача', Icon: IcoCheckSquare },
  meeting: { label: 'Встреча', Icon: IcoMeeting },
  recurring: { label: 'Повтор', Icon: IcoRecurring },
  note: { label: 'Заметка', Icon: IcoNotes },
} as const

function SearchBox({ onOpenCard, onOpenNote }: { onOpenCard: (id: ID) => void; onOpenNote: (id: ID) => void }) {
  const store = useBoard()
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  // Поиск идёт по текстам всех задач — набор в поле не должен его ждать
  const q = useDeferredValue(query)

  const results = useMemo(() => searchAll(store, q), [q, store])
  const boardById = useMemo(() => new Map(store.boards.map((b) => [b.id, b])), [store.boards])

  // Клик вне и Escape — закрыть выпадашку на десктопе (на телефоне Escape
  // закрывает полноэкранный поиск — он верхний слой)
  const dropOpen = focused && !!query.trim() && !mobileOpen
  useDismiss(dropOpen, [boxRef], () => setFocused(false))
  const listRef = useRef<HTMLDivElement>(null)
  useMenuKeys(dropOpen, listRef, { autoFocus: false })
  /** Стрелка вниз из поля — к первому результату; Enter — открыть первый; Escape в пустом поле — убрать фокус */
  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && !query) {
      e.currentTarget.blur()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'Enter') return
    const first = (e.currentTarget.closest('.header-search, .search-overlay') as HTMLElement | null)?.querySelector<HTMLElement>('.search-result')
    if (!first) return
    e.preventDefault()
    if (e.key === 'Enter') first.click()
    else first.focus()
  }

  const pick = (h: SearchHit) => {
    if (h.kind === 'note') onOpenNote(h.id)
    else onOpenCard(h.id)
    setQuery('')
    setFocused(false)
    setMobileOpen(false)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
  }

  const closeMobile = () => {
    setMobileOpen(false)
    setQuery('')
  }

  const mark = (text: string) => highlightParts(text, q).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))

  const list = (
    <div ref={listRef} className={'search-results' + (mobileOpen ? '' : ' pop-in')} role="listbox" aria-label="Результаты поиска">
      {results.length === 0 ? (
        <div className="search-empty muted">{query.trim() ? 'Ничего не найдено' : 'Название, описание, комментарий, пункт чек-листа или заметка'}</div>
      ) : (
        results.map((h) => {
          const t = SEARCH_TYPES[h.type]
          const board = h.boardId ? boardById.get(h.boardId) : undefined
          return (
            <button key={h.kind + h.id} type="button" className={`search-result type-${h.type}` + (h.done ? ' done' : '')} role="option" onClick={() => pick(h)}>
              <span className="search-result-board" title={board?.name} aria-hidden>
                {board ? (
                  board.icon ? <img className="search-board-icon" src={board.icon} alt="" /> : <BoardInitial board={board} className="search-board-ph" />
                ) : (
                  <span className="search-board-ph search-board-none"><t.Icon size={15} /></span>
                )}
              </span>
              <span className="search-result-main">
                <span className="search-result-title">
                  {h.done && <IcoCheckCircle size={14} className="search-result-ico ok" />}
                  <span>{mark(h.title)}</span>
                </span>
                {h.snippet && (
                  <span className="search-result-snippet">
                    {h.field && <b>{h.field}: </b>}
                    {mark(h.snippet)}
                  </span>
                )}
                <span className="search-result-tags">
                  <span className="search-result-type">
                    <t.Icon size={12} />
                    {t.label}
                  </span>
                  <span className="search-result-status">
                    {h.dot && <span className="search-status-dot" style={{ background: h.dot }} />}
                    {h.where}
                  </span>
                  {h.date && (
                    <span className="search-result-date">
                      {fmtDayMonth(parseDateKey(h.date))}
                      {h.time ? `, ${h.time}` : ''}
                    </span>
                  )}
                  {h.archived && <span className="search-result-archived">в архиве</span>}
                </span>
              </span>
            </button>
          )
        })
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
          placeholder="Поиск задач и заметок"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onKeyDown={onInputKey}
          aria-label="Поиск задач и заметок"
          aria-expanded={dropOpen}
          aria-keyshortcuts="/"
        />
        {!query && <KbdHint k="/" className="header-search-kbd" />}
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
              placeholder="Поиск задач и заметок"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onInputKey}
              aria-label="Поиск задач и заметок"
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

/** Окно «Горячие клавиши»: список сочетаний и переключатель подсказок в интерфейсе */
export function HotkeysModal({ onClose }: { onClose: () => void }) {
  const [hints, setHints] = useState(getKbdHints)
  return (
    <Modal onClose={onClose} className="dialog hotkeys-modal" label="Горячие клавиши">
      <ModalHeader title="Горячие клавиши" onClose={onClose} />
      <p className="muted hotkeys-note">Работают, когда курсор не в поле ввода и не открыто окно. Раскладка (рус/англ) не важна.</p>
      <div className="hotkeys-groups">
        {HOTKEY_GROUPS.map((g) => (
          <section key={g.title} className="hotkeys-group">
            <h4>{g.title}</h4>
            {g.items.map((it) => (
              <div key={it.text} className="hotkeys-row">
                <span className="hotkeys-keys">
                  {it.keys.map((k, i) => (
                    <span key={k}>
                      {i > 0 && <span className="hotkeys-plus">{it.combo ? '+' : '/'}</span>}
                      <kbd>{k}</kbd>
                    </span>
                  ))}
                </span>
                <span className="hotkeys-text">{it.text}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      <label className="hotkeys-hints">
        <span>Показывать подсказки клавиш на кнопках</span>
        <Switch
          checked={hints}
          onChange={(v) => {
            setKbdHints(v)
            setHints(v)
          }}
          label="Показывать подсказки клавиш на кнопках"
        />
      </label>
    </Modal>
  )
}
