// Оболочка приложения после входа: шапка, раздел, нижнее меню, карточка задачи,
// настройки. Состояние фильтров — useViewFilters, черновики — useCardDrafts.

import { startTransition, useEffect, useRef, useState } from 'react'
import { KeepAlive, useMaybeBoard, useSyncMeta } from '../store'
import type { BoardStore } from '../store'
import { getBoardSel, getNotifyOn, getSavedView, OWNER_PASSWORD, setBoardSel, setSavedView } from '../config'
import { Header, BottomNav, HotkeysModal, viewLabel } from '../components/Header'
import { applyKbdHints, useHotkeys } from '../hotkeys'
import { boardBackgroundOf } from '../boardBackgrounds'
import { setFavicon } from './favicon'
import { Confetti } from '../components/Confetti'
import { TaskStartChime } from '../components/TaskStartChime'
import { NotifyPrompt } from '../components/NotifyPrompt'
import { NotificationWatcher } from '../components/notifications/NotificationWatcher'
import { FocusRunner } from '../focus/FocusRunner'
import { ensurePushSubscription } from '../pushClient'
import { QuickAddSheet } from '../components/QuickAddSheet'
import { IdentityScreen } from '../components/IdentityScreen'
import { LazyBoundary as Lazy, ViewFallback } from '../components/LazyBoundary'
import { BootScreen } from '../components/BootScreen'
import { nativeStatusBar, reportIdentityToNative } from '../nativeBridge'
import { headerTopColor } from './headerColor'
import type { ViewKind, ViewProps } from '../viewProps'
import { BoardSwitcher, BoardView, CalendarView, CardModal, FocusView, NotesView, RecurringView, SettingsModal, prefetchChunks } from './lazyChunks'
import { boardForNewTask, resolveBoardSel } from './boardSelection'
import { FullscreenError } from './FullscreenError'
import { useCardDrafts } from './useCardDrafts'
import { useViewFilters } from './useViewFilters'
import { Button, alertDialog, promptDialog } from '../ui'

/** Значение, которое запоминается на устройстве */
function useSaved<T>(get: () => T, set: (v: T) => void): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(get)
  return [value, (v: T) => (set(v), setValue(v))]
}

/** Фоновые обязанности оболочки, не связанные с разметкой */
function useShellEffects(store: BoardStore | null, view: ViewKind) {
  // При загрузке один раз пополняем будущие экземпляры повторяющихся встреч.
  // Только по свежим данным с сервера: по устаревшей копии с устройства можно
  // создать «пустой» экземпляр поверх уже заполненного на сервере.
  const toppedUp = useRef(false)
  useEffect(() => {
    if (store?.fresh && !toppedUp.current) {
      toppedUp.current = true
      store.topUpMeetings()
      store.autoArchive() // выполненные, залежавшиеся в «Готово», — в архив
    }
  }, [store])

  // Кто вошёл — сообщаем Android-оболочке: виджет на рабочем столе показывает
  // задачи только этого участника. В браузере вызов ничего не делает. Пока доска
  // грузится (store == null) молчим, иначе виджет на секунду показал бы чужие задачи.
  const boardReady = !!store
  const identityId = store?.identity?.id ?? null
  const identityName = store?.identity?.name ?? null
  useEffect(() => {
    if (boardReady) reportIdentityToNative(identityId, identityName)
  }, [boardReady, identityId, identityName])

  // Push-уведомления: подписываем устройство, если браузер уже разрешил уведомления
  useEffect(() => {
    if (boardReady && identityId && getNotifyOn()) void ensurePushSubscription()
  }, [boardReady, identityId])

  // Доска показана — в простое подгружаем остальные разделы и карточку задачи
  useEffect(() => {
    if (boardReady) prefetchChunks()
  }, [boardReady])

  // Старые тексты (HTML) — один раз в Markdown: описания, комментарии, заметки
  const storeRef = useRef(store)
  storeRef.current = store
  useEffect(() => {
    if (!boardReady) return
    const t = setTimeout(() => {
      void import('../components/notesMarkdown').then((m) => {
        storeRef.current?.migrateTextToMarkdown(m.textHtmlToMarkdown)
        storeRef.current?.migrateNotesToMarkdown(m.htmlToMarkdown)
      })
    }, 1500)
    return () => clearTimeout(t)
  }, [boardReady])

}

export function Shell({ onLogout }: { onLogout: () => void }) {
  const store = useMaybeBoard()
  const { status, lastError } = useSyncMeta()
  const [view, setView] = useSaved<ViewKind>(getSavedView, setSavedView)
  // Открытые раньше разделы остаются смонтированными (скрытыми) — возврат мгновенный
  const [visited, setVisited] = useState<ReadonlySet<ViewKind>>(() => new Set([view]))
  if (!visited.has(view)) setVisited(new Set([...visited, view]))
  // Раздел «Доска»: открытая доска — запоминается на устройстве
  const [boardSel, changeBoardSel] = useSaved<string>(getBoardSel, setBoardSel)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [hotkeysOpen, setHotkeysOpen] = useState(false)
  // Окно выбора доски: 'center' — повторным нажатием на «Доску», 'docked' — над панелью разделов
  const [switcherOpen, setSwitcherOpen] = useState<false | 'center' | 'docked'>(false)
  // «+» в разделе «Заметки» создаёт заметку (функцию кладёт NotesView)
  const composeNoteRef = useRef<(() => void) | null>(null)
  // Заметку попросили открыть в разделе «Заметки» (из задачи); seq — чтобы повторный
  // запрос той же заметки тоже сработал
  const [noteRequest, setNoteRequest] = useState<{ id: string; seq: number } | null>(null)
  const filters = useViewFilters(store)
  const cards = useCardDrafts(store)
  useShellEffects(store, view)

  // Диплинки из виджета Android: ...#card=<id> открывает задачу, ...#new — новая задача;
  // из уведомлений — ещё и ...#view=focus|calendar (раздел).
  const deepLink = useRef<() => void>(() => {})
  deepLink.current = () => {
    if (!store) return
    const clearHash = () => history.replaceState(null, '', location.pathname + location.search)
    const cardM = location.hash.match(/^#card=(.+)$/)
    if (cardM) {
      const id = decodeURIComponent(cardM[1])
      if (store.card(id)) {
        cards.openCard(id)
        clearHash()
      }
    } else if (/^#view=(focus|calendar)$/.test(location.hash)) {
      const v = location.hash.slice('#view='.length) as ViewKind
      clearHash()
      cards.closeCard()
      startTransition(() => setView(v))
    } else if (location.hash === '#new') {
      clearHash()
      if (cards.createDraft(boardForNewTask(store, boardSel, new Set()))) setView('board')
    }
  }
  useEffect(() => {
    const open = () => deepLink.current()
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [store])

  // Фон открытой доски (общий для всех) — градиент за доской и под шапкой
  const openBoardId = store ? resolveBoardSel(store, boardSel) : ''
  const boardBg = boardBackgroundOf((k) => store?.boardBackground(k), openBoardId)
  useEffect(() => {
    // Строка состояния телефона — в цвет верха шапки (браузер — theme-color, APK — мост)
    const bar = headerTopColor(boardBg)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bar)
    nativeStatusBar(bar, !!boardBg.light)
    setFavicon(boardBg.solid, !!boardBg.light) // значок вкладки — цвета доски
  }, [boardBg])
  // Заголовок вкладки: «Название доски | Задачи» (в других разделах — название раздела)
  const boardName = store?.boards.find((b) => b.id === openBoardId)?.name
  // (сам заголовок ставит FocusRunner: при идущем таймере впереди — оставшееся время)
  const pageTitle = `${view === 'board' && boardName ? boardName : viewLabel(view)} | Задачи`
  useEffect(() => {
    if (!store?.identity) document.title = pageTitle
  }, [pageTitle, store?.identity])

  // «Начать фокус» из окна задачи или меню карточки — открыть раздел «Фокус»
  const openFocus = useRef<() => void>(() => {})
  useEffect(() => {
    const open = () => openFocus.current()
    window.addEventListener('tt:focus-open', open)
    return () => window.removeEventListener('tt:focus-open', open)
  }, [])

  // Горячие клавиши (десктоп): работают после входа, когда не открыто окно и курсор не в поле
  const keys = useRef<Record<string, () => void>>({})
  useHotkeys(!!store?.identity, {
    Slash: () => keys.current.search?.(),
    KeyN: () => keys.current.create?.(),
    Digit1: () => keys.current.view1?.(),
    Digit2: () => keys.current.view2?.(),
    Digit3: () => keys.current.view3?.(),
    Digit4: () => keys.current.view4?.(),
    Digit5: () => keys.current.view5?.(),
    KeyB: () => setSwitcherOpen('center'),
    'Shift+Slash': () => setHotkeysOpen(true),
  })
  useEffect(applyKbdHints, [])

  if (!store) {
    if (status !== 'error') return <BootScreen text="Загружаем задачи…" />
    return (
      <FullscreenError title="Не удалось загрузить данные" message={lastError}>
        <Button variant="primary" onClick={() => location.reload()}>
          Повторить
        </Button>
        <Button onClick={onLogout}>
          Выйти
        </Button>
      </FullscreenError>
    )
  }

  if (!store.identity) return <IdentityScreen />

  // Настройки — только для владельца: при каждом открытии спрашиваем пароль.
  // Это UI-барьер от случайных правок сотрудниками (не криптозащита данных).
  const openSettings = async () => {
    // Своё окно с полем-паролем: системный prompt() показывал пароль открытым текстом
    const p = await promptDialog({
      title: 'Настройки',
      text: 'Настройки доступны только владельцу.',
      label: 'Пароль владельца',
      type: 'password',
      confirmLabel: 'Открыть',
    })
    if (p === null) return // отмена
    if (p === OWNER_PASSWORD) setSettingsOpen(true)
    else void alertDialog('Неверный пароль.')
  }

  // В переходе: пока чанк нового раздела грузится, остаётся видным текущий (без мигания)
  // Повторное нажатие на «Доску», когда она уже открыта, — окно выбора другой доски
  const changeView = (v: ViewKind) => {
    if (v === 'board' && view === 'board') setSwitcherOpen('center')
    else startTransition(() => setView(v))
  }

  // Доска для новой задачи: в разделе «Доска» — открытая, в других — из фильтра
  // (если выбрана одна), иначе последняя открытая.
  const newTaskBoard = view === 'board' ? openBoardId : boardForNewTask(store, boardSel, filters.boardFilter)
  // Черновик с пустым заголовком (курсор сразу в поле)
  const createDraft: ViewProps['onCreateDraft'] = (schedule) => void cards.createDraft(newTaskBoard, { schedule })

  const openNote = (id: string) => {
    setNoteRequest((r) => ({ id, seq: (r?.seq ?? 0) + 1 }))
    startTransition(() => setView('notes'))
  }
  const onCreate = () => (view === 'notes' ? composeNoteRef.current?.() : createDraft())
  openFocus.current = () => {
    cards.closeCard()
    startTransition(() => setView('focus'))
  }
  keys.current = {
    // «/» — в общее поле поиска в шапке
    search: () => document.querySelector<HTMLInputElement>('.header-search-input')?.focus(),
    create: onCreate,
    // На открытой доске «1» ещё раз — окно выбора доски (как повторное нажатие на «Доску»)
    view1: () => changeView('board'),
    view2: () => startTransition(() => setView('calendar')),
    view3: () => startTransition(() => setView('notes')),
    view4: () => startTransition(() => setView('recurring')),
    view5: () => startTransition(() => setView('focus')),
  }

  const shared: ViewProps = {
    memberFilter: filters.memberFilter,
    onMemberFilterChange: filters.setMemberFilter,
    boardFilter: filters.boardFilter,
    onOpenCard: cards.openCard,
    onCreateDraft: createDraft,
  }

  return (
    <div
      className={'app-shell' + (boardBg.light ? ' bg-light' : '')}
      style={{
        ['--board-bg-d' as string]: boardBg.css,
        // Телефон: градиент сверху вниз — верх шапки одного цвета, без шва со строкой состояния
        ['--board-bg-v' as string]: boardBg.css.replace('135deg', '180deg'),
        ['--board-bg-solid' as string]: boardBg.solid,
      }}
    >
      <Header
        view={view}
        onViewChange={changeView}
        onSwitchBoard={() => setSwitcherOpen('docked')}
        onOpenSettings={openSettings}
        onOpenCard={cards.openCard}
        onOpenNote={openNote}
        onOpenHotkeys={() => setHotkeysOpen(true)}
        onCreate={onCreate}
        boardFilter={filters.boardFilter}
        onBoardFilterChange={filters.setBoardFilter}
      />
      <main className="app-main">
        <Lazy fallback={<ViewFallback />}>
          {visited.has('board') && (
            <KeepAlive active={view === 'board'}>
              <BoardView {...shared} boardSel={openBoardId} onBoardSelChange={changeBoardSel} />
            </KeepAlive>
          )}
          {visited.has('calendar') && (
            <KeepAlive active={view === 'calendar'}>
              <CalendarView {...shared} />
            </KeepAlive>
          )}
          {visited.has('notes') && (
            <KeepAlive active={view === 'notes'}>
              <NotesView composeRef={composeNoteRef} boardFilter={filters.boardFilter} openRequest={noteRequest} onOpenCard={cards.openCard} />
            </KeepAlive>
          )}
          {visited.has('recurring') && (
            <KeepAlive active={view === 'recurring'}>
              <RecurringView {...shared} />
            </KeepAlive>
          )}
          {visited.has('focus') && (
            <KeepAlive active={view === 'focus'}>
              <FocusView onOpenCard={cards.openCard} inboxBoardId={newTaskBoard} />
            </KeepAlive>
          )}
        </Lazy>
      </main>
      <BottomNav
        view={view}
        onViewChange={changeView}
        onNewTask={() => (view === 'notes' && composeNoteRef.current ? composeNoteRef.current() : setQuickAddOpen(true))}
      />
      <Lazy>
        {cards.selectedCardId && (
          <CardModal
            cardId={cards.selectedCardId}
            onClose={cards.closeCard}
            onOpenCard={cards.openCard}
            colorPicker={view === 'calendar'}
            onOpenNote={(id) => {
              cards.closeCard()
              openNote(id)
            }}
          />
        )}
        {switcherOpen && (
          <BoardSwitcher
            value={openBoardId}
            docked={switcherOpen === 'docked'}
            onPick={(id) => {
              // Выбранная доска открывается в разделе «Доска», откуда бы ни выбирали
              changeBoardSel(id)
              if (view !== 'board') startTransition(() => setView('board'))
            }}
            onClose={() => setSwitcherOpen(false)}
          />
        )}
        {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} onLogout={onLogout} />}
      </Lazy>
      {hotkeysOpen && <HotkeysModal onClose={() => setHotkeysOpen(false)} />}
      {quickAddOpen && <QuickAddSheet boardId={newTaskBoard} onClose={() => setQuickAddOpen(false)} />}
      <Confetti />
      <TaskStartChime />
      <NotifyPrompt />
      <NotificationWatcher onOpenCard={cards.openCard} />
      <FocusRunner baseTitle={pageTitle} />
    </div>
  )
}
