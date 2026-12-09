import { lazy, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IcoAlert, IcoPlus } from './icons'
import { BoardProvider, useMaybeBoard, useSyncMeta } from './store'
import type { BoardStore } from './store'
import type { StorageAdapter } from './storage/adapter'
import { GitHubAdapter } from './storage/github'
import { LocalAdapter } from './storage/local'
import { DEFAULT_DATA_REPO, getBoardSel, getCachedAuthApi, getDataRepoConfig, getSavedView, getSession, getToken, isDemoMode, OWNER_PASSWORD, setBoardSel, setCachedAuthApi, setIdentityId, setSavedView, setSession, setToken } from './config'
import { checkEmailSession, getAuthState, loadAuthApi, verifyEmailLogin } from './auth'
import type { EncryptedBlob } from './crypto'
import { Header, BottomNav, viewLabel } from './components/Header'
import { boardBgKey, findBoardBackground, legacyBgKey } from './boardBackgrounds'
import { Confetti } from './components/Confetti'
import { TaskStartChime } from './components/TaskStartChime'
import { NotifyPrompt } from './components/NotifyPrompt'
import { QuickAddSheet } from './components/QuickAddSheet'
import { IdentityScreen } from './components/IdentityScreen'
import { CommentsSeenProvider } from './components/commentsSeen'
import { LazyBoundary as Lazy, ViewFallback } from './components/LazyBoundary'
import { loadPriorityFilter, priorityForNew, savePriorityFilter } from './priorityFilter'
import type { PriorityKey } from './priorityFilter'
import { BootScreen } from './components/BootScreen'
import { clearBoardCache } from './boardCache'
import { isLiveTimelineHash, parseTimelineHash } from './timelineShare'
import { reportIdentityToNative } from './nativeBridge'
import { buildTimelineItems, publishTimeline } from './publicTimelinePublisher'
import type { TLItem } from './timelineShare'
import type { Card, ID } from './types'
import { hasContent } from './utils'
// Стили разделов, которые грузятся лениво (ниже), остаются в общем CSS и в
// прежнем порядке — каскад не меняется и нет «вспышки» без стилей.
import './components/subheader.css'
import './components/modal.css'
import './components/board.css'
import './components/gantt.css'
import './components/calendar.css'
import './components/eisenhower.css'
import './components/recurring.css'
import './components/notes.css'
import './components/settings.css'
import './app.css'

// ---------- Ленивые части ----------
// Разделы, карточка задачи (редактор TipTap), настройки и экраны входа — в
// отдельных чанках: стартовый бандл меньше, PWA открывается быстрее. Раздел,
// который откроется первым, начинаем грузить сразу, остальное — в простое после
// старта (prefetchChunks), чтобы переходы и открытие задачи были мгновенными.
const chunks = {
  board: () => import('./components/BoardView'),
  calendar: () => import('./components/CalendarView'),
  matrix: () => import('./components/EisenhowerView'),
  recurring: () => import('./components/RecurringView'),
  notes: () => import('./components/NotesView'),
  card: () => import('./components/CardModal'),
  settings: () => import('./components/SettingsModal'),
}
const BoardView = lazy(() => chunks.board().then((m) => ({ default: m.BoardView })))
const CalendarView = lazy(() => chunks.calendar().then((m) => ({ default: m.CalendarView })))
const EisenhowerView = lazy(() => chunks.matrix().then((m) => ({ default: m.EisenhowerView })))
const RecurringView = lazy(() => chunks.recurring().then((m) => ({ default: m.RecurringView })))
const NotesView = lazy(() => chunks.notes().then((m) => ({ default: m.NotesView })))
const CardModal = lazy(() => chunks.card().then((m) => ({ default: m.CardModal })))
const SettingsModal = lazy(() => chunks.settings().then((m) => ({ default: m.SettingsModal })))
const PasswordScreen = lazy(() => import('./components/PasswordScreen').then((m) => ({ default: m.PasswordScreen })))
const EmailLoginScreen = lazy(() => import('./components/EmailLoginScreen').then((m) => ({ default: m.EmailLoginScreen })))
const OwnerSetupScreen = lazy(() => import('./components/OwnerSetupScreen').then((m) => ({ default: m.OwnerSetupScreen })))
const PublicTimeline = lazy(() => import('./components/PublicTimeline').then((m) => ({ default: m.PublicTimeline })))

// Первый раздел — сразу, параллельно с запуском React и чтением кэша данных
if (!isLiveTimelineHash(location.hash) && !parseTimelineHash(location.hash)) void chunks[getSavedView()]().catch(() => {})

let prefetched = false
/** Подгрузить все чанки в простое (после первого показа) */
function prefetchChunks(): void {
  if (prefetched) return
  prefetched = true
  const run = () => {
    for (const load of Object.values(chunks)) void load().catch(() => {})
  }
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
  if (ric) ric(run, { timeout: 2500 })
  else setTimeout(run, 1200)
}

/** Пустой черновик задачи (создан кнопкой «+», но ничего не заполнено) — такой при закрытии удаляем. */
function isEmptyDraft(card: Card): boolean {
  const title = card.title.trim()
  const titleEmpty = title === '' || title === 'Без названия'
  const liveComments = card.comments ? card.comments.filter((c) => !c.deleted).length : 0
  return (
    titleEmpty &&
    !hasContent(card.description) &&
    card.checklist.length === 0 &&
    card.attachments.length === 0 &&
    liveComments === 0 &&
    card.assigneeIds.length === 0 &&
    // Дату не проверяем: черновик, созданный кликом по календарю, получает дату
    // автоматически — без названия и прочего содержимого он всё равно «пустой».
    !card.priority &&
    // Пустой черновик встречи тоже удаляем (тип задача/встреча не важен). Но если
    // встречу успели сделать повторяющейся (появился seriesId) — это уже не черновик.
    !card.seriesId &&
    !card.meetingUrl
  )
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'demo' }
  | { kind: 'token'; token: string }
  /** Вход по почте включён (есть воркер входа): форма входа / вошли */
  | { kind: 'email-login'; api: string; error?: string }
  | { kind: 'email-session'; api: string; session: string }
  | { kind: 'password'; blob: EncryptedBlob }
  | { kind: 'setup' }
  | { kind: 'error'; message: string }

export default function App() {
  // Публичный таймлайн (только просмотр) — до всякой авторизации и загрузки данных.
  const hash = location.hash
  if (isLiveTimelineHash(hash)) return <Lazy><PublicTimeline live /></Lazy> // живая ссылка-виджет: сама обновляется
  const snapshot = parseTimelineHash(hash) // старые одноразовые ссылки-снимки
  if (snapshot) return <Lazy><PublicTimeline items={snapshot} /></Lazy>

  return <MainApp />
}

function MainApp() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })

  // Вход по почте: включается, когда владелец развернул воркер входа
  // (его адрес — в app-config/auth-api.json). До этого работает вход по паролю.
  const startEmail = useCallback(async (api: string) => {
    setToken(null) // ключ GitHub из старого входа по паролю больше не нужен
    const params = new URLSearchParams(location.search)
    const link = params.get('login')
    if (link) {
      params.delete('login')
      const q = params.toString()
      history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash)
      try {
        const r = await verifyEmailLogin(api, { link })
        setSession({ token: r.session, memberId: r.memberId })
      } catch (e) {
        setPhase({ kind: 'email-login', api, error: e instanceof Error ? e.message : String(e) })
        return
      }
    }
    const session = getSession()
    if (!session) {
      setPhase({ kind: 'email-login', api })
      return
    }
    setIdentityId(session.memberId) // кто вошёл — тот и «я», выбирать не нужно
    setPhase({ kind: 'email-session', api, session: session.token })
    // В фоне: сессия ещё действует? (истекла или владелец убрал почту — на вход)
    void checkEmailSession(api, session.token).then((ok) => {
      if (ok === false) {
        setSession(null)
        void clearBoardCache()
        setPhase({ kind: 'email-login', api, error: 'Сессия закончилась или доступ закрыт. Войдите снова.' })
      }
    })
  }, [])

  const bootstrap = useCallback(async () => {
    if (isDemoMode()) {
      setPhase({ kind: 'demo' })
      return
    }
    const cachedApi = getCachedAuthApi()
    if (cachedApi) {
      void startEmail(cachedApi)
      // Адрес воркера мог смениться — сверяем в фоне
      void loadAuthApi()
        .then((api) => {
          if (api && api !== cachedApi) {
            setCachedAuthApi(api)
            void startEmail(api)
          }
        })
        .catch(() => {})
      return
    }
    const cached = getToken()
    if (cached) {
      setPhase({ kind: 'token', token: cached })
      // Владелец включил вход по почте — переключаемся на него
      void loadAuthApi()
        .then((api) => {
          if (api) {
            setCachedAuthApi(api)
            void startEmail(api)
          }
        })
        .catch(() => {})
      return
    }
    setPhase({ kind: 'loading' })
    try {
      const api = await loadAuthApi()
      if (api) {
        setCachedAuthApi(api)
        await startEmail(api)
        return
      }
    } catch {
      /* нет связи с GitHub — попробуем обычный вход ниже */
    }
    // Скрытый вход владельца для перенастройки: ...?setup=1 (кнопки на экране больше нет)
    if (new URLSearchParams(location.search).has('setup')) {
      setPhase({ kind: 'setup' })
      return
    }
    try {
      const state = await getAuthState()
      setPhase(state.kind === 'configured' ? { kind: 'password', blob: state.blob } : { kind: 'setup' })
    } catch (e) {
      setPhase({ kind: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  }, [startEmail])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  const onAuthenticated = (token: string) => {
    setToken(token)
    setPhase({ kind: 'token', token })
  }

  const onLogout = () => {
    setToken(null)
    setSession(null)
    void clearBoardCache() // копия доски на устройстве — только для вошедшего
    void bootstrap()
  }

  switch (phase.kind) {
    case 'loading':
      return <BootScreen text="Загрузка…" />
    case 'error':
      return (
        <div className="fullscreen-note">
          <IcoAlert size={40} strokeWidth={1.6} />
          <div style={{ fontWeight: 600, fontSize: 16, color: 'var(--text)' }}>Не удалось открыть приложение</div>
          <div style={{ maxWidth: 440 }}>{phase.message}</div>
          <button className="btn btn-primary" onClick={() => void bootstrap()}>
            Повторить
          </button>
        </div>
      )
    case 'demo':
      return <AppWithSession adapterKind="demo" onLogout={onLogout} />
    case 'token':
      return <AppWithSession adapterKind="github" token={phase.token} onLogout={onLogout} />
    case 'email-session':
      return <AppWithSession adapterKind="github" token={phase.session} apiBase={`${phase.api}/gh`} onLogout={onLogout} />
    case 'email-login':
      return (
        <Lazy fallback={<BootScreen text="Загрузка…" />}>
          <EmailLoginScreen
            api={phase.api}
            initialError={phase.error}
            onLogin={(session, memberId) => {
              setSession({ token: session, memberId })
              setIdentityId(memberId)
              setPhase({ kind: 'email-session', api: phase.api, session })
            }}
          />
        </Lazy>
      )
    case 'password':
      return <Lazy fallback={<BootScreen text="Загрузка…" />}><PasswordScreen blob={phase.blob} onUnlock={onAuthenticated} /></Lazy>
    case 'setup':
      return <Lazy fallback={<BootScreen text="Загрузка…" />}><OwnerSetupScreen onDone={onAuthenticated} /></Lazy>
  }
}

function AppWithSession({
  adapterKind,
  token,
  apiBase,
  onLogout,
}: {
  adapterKind: 'demo' | 'github'
  token?: string
  /** Вход по почте: запросы к GitHub идут через воркер (…/gh) с сессией вместо ключа */
  apiBase?: string
  onLogout: () => void
}) {
  const adapter = useMemo<StorageAdapter>(() => {
    if (adapterKind === 'demo') return new LocalAdapter()
    return new GitHubAdapter({ ...(apiBase ? DEFAULT_DATA_REPO : getDataRepoConfig()), token: token!, apiBase })
  }, [adapterKind, token, apiBase])

  return (
    <BoardProvider adapter={adapter}>
      {adapterKind === 'github' && token && <TimelinePublisher token={token} apiBase={apiBase} />}
      <CommentsSeenProvider>
        <Shell onLogout={onLogout} />
      </CommentsSeenProvider>
    </BoardProvider>
  )
}

/** Публикует публичный timeline.json при изменениях (для виджета на телефоне). */
function TimelinePublisher({ token, apiBase }: { token: string; apiBase?: string }) {
  const store = useMaybeBoard()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef<TLItem[] | null>(null)
  const lastJson = useRef<string>('')

  useEffect(() => {
    // Пока показана копия с устройства (сервер ещё не ответил) — не публикуем,
    // иначе виджет мог бы на миг получить устаревший таймлайн.
    if (!store?.fresh) return
    // Публичный таймлайн — общий файл для всех: собираем из ПОЛНОГО списка задач,
    // без фильтра доступа по доскам (иначе устройство участника с ограниченным
    // доступом перезаписало бы общий таймлайн урезанной версией).
    const items = buildTimelineItems({ liveCards: store.allLiveCards, members: store.members })
    const json = JSON.stringify(items)
    if (json === lastJson.current) return
    lastJson.current = json
    pending.current = items
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const it = pending.current
      pending.current = null
      if (it) void publishTimeline(token, it, apiBase)
    }, 4000)
  }, [store, token, apiBase])

  // Уходим в фон (например, назад к виджету) — публикуем сразу, не ждём дебаунс
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === 'hidden' && pending.current) {
        const it = pending.current
        pending.current = null
        clearTimeout(timer.current)
        void publishTimeline(token, it, apiBase)
      }
    }
    document.addEventListener('visibilitychange', flush)
    return () => document.removeEventListener('visibilitychange', flush)
  }, [token, apiBase])

  return null
}

export type ViewKind = 'board' | 'calendar' | 'matrix' | 'recurring' | 'notes'

function Shell({ onLogout }: { onLogout: () => void }) {
  const store = useMaybeBoard()
  const { status, lastError } = useSyncMeta()
  const [view, setView] = useState<ViewKind>(getSavedView)
  const [selectedCardId, setSelectedCardId] = useState<ID | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  // Настройки — только для владельца: при каждом открытии спрашиваем пароль.
  // Это UI-барьер от случайных правок сотрудниками (не криптозащита данных).
  const openSettings = () => {
    const p = prompt('Настройки доступны только владельцу.\nВведите пароль владельца:')
    if (p === null) return // отмена
    if (p === OWNER_PASSWORD) setSettingsOpen(true)
    else alert('Неверный пароль.')
  }
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  // «+» в нижнем меню в разделе «Заметки» создаёт заметку (функцию кладёт NotesView)
  const composeNoteRef = useRef<(() => void) | null>(null)
  // Фильтры по участникам и доскам (пустой набор — «все»). Запоминаются за
  // выбранным участником в board.json и восстанавливаются при следующем входе.
  const [memberFilter, setMemberFilterState] = useState<ReadonlySet<ID>>(new Set())
  const [boardFilter, setBoardFilterState] = useState<ReadonlySet<ID>>(new Set())
  // Фильтр по приоритету — общий для разделов с задачами, запоминается на устройстве
  const [priorityFilter, setPriorityFilterState] = useState<ReadonlySet<PriorityKey>>(loadPriorityFilter)
  const setPriorityFilter = useCallback((f: ReadonlySet<PriorityKey>) => {
    setPriorityFilterState(f)
    savePriorityFilter(f)
  }, [])
  // Раздел «Доска»: открытая доска — запоминается на устройстве
  const [boardSel, setBoardSelState] = useState<string>(getBoardSel)
  const changeBoardSel = useCallback((sel: string) => {
    setBoardSelState(sel)
    setBoardSel(sel)
  }, [])
  // Карточка, созданная кнопкой «+» и ещё не заполненная (черновик). Ref на
  // свежий store — чтобы после закрытия увидеть досохранённые название/описание.
  const draftIdRef = useRef<ID | null>(null)
  const storeRef = useRef(store)
  storeRef.current = store

  // При загрузке один раз пополняем будущие экземпляры повторяющихся встреч.
  // Только по свежим данным с сервера: по устаревшей копии с устройства можно
  // создать «пустой» экземпляр поверх уже заполненного на сервере.
  const toppedUp = useRef(false)
  useEffect(() => {
    if (store?.fresh && !toppedUp.current) {
      toppedUp.current = true
      store.topUpMeetings()
    }
  }, [store])

  // Вход (или смена участника): восстанавливаем его сохранённые фильтры. Участников,
  // которых уже нет (в архиве), отбрасываем; доски проверяет BoardTabs.
  const filtersLoadedFor = useRef<ID | null>(null)
  useEffect(() => {
    const me = store?.identity
    if (!store || !me || filtersLoadedFor.current === me.id) return
    filtersLoadedFor.current = me.id
    const alive = new Set(store.members.map((m) => m.id))
    setMemberFilterState(new Set((me.filters?.members ?? []).filter((id) => alive.has(id))))
    setBoardFilterState(new Set(me.filters?.boards ?? []))
  }, [store])

  // Кто выбран в «Кто вы?» — сообщаем Android-оболочке: виджет на рабочем столе
  // показывает задачи только этого участника. В браузере вызов ничего не делает.
  // Пока доска грузится (store == null) молчим, иначе виджет на секунду сбросил
  // бы фильтр и показал чужие задачи.
  const boardReady = !!store
  const identityId = store?.identity?.id ?? null
  const identityName = store?.identity?.name ?? null
  useEffect(() => {
    if (!boardReady) return
    reportIdentityToNative(identityId, identityName)
  }, [boardReady, identityId, identityName])

  // Заголовок вкладки браузера — по текущему разделу: «Заметки — Задачи», «Календарь — Задачи»…
  useEffect(() => {
    document.title = `${viewLabel(view)} — Задачи`
  }, [view])

  // Доска показана — в простое подгружаем остальные разделы и карточку задачи
  useEffect(() => {
    if (boardReady) prefetchChunks()
  }, [boardReady])

  // Диплинки из виджета Android: ...#card=<id> открывает задачу, ...#new — новая задача.
  useEffect(() => {
    const clearHash = () => history.replaceState(null, '', location.pathname + location.search)
    const openFromHash = () => {
      if (!store) return
      const cardM = location.hash.match(/^#card=(.+)$/)
      if (cardM) {
        const id = decodeURIComponent(cardM[1])
        if (store.card(id)) {
          setSelectedCardId(id)
          clearHash()
        }
        return
      }
      if (location.hash === '#new') {
        clearHash()
        const col = store.columnsOf(boardForNewTask(store, boardSel, new Set()))[0]
        if (col) {
          const id = store.addCard(col.id, '')
          draftIdRef.current = id // черновик: удалим при закрытии, если останется пустым
          setView('board')
          setSavedView('board')
          setSelectedCardId(id)
        }
      }
    }
    openFromHash()
    window.addEventListener('hashchange', openFromHash)
    return () => window.removeEventListener('hashchange', openFromHash)
  }, [store])

  // Фон открытой доски (общий для всех) — градиент за доской и под шапкой
  const openBoardId = store ? resolveBoardSel(store, boardSel) : ''
  const boardBg = findBoardBackground(
    store?.boardBackground(boardBgKey(openBoardId)) ?? store?.boardBackground(legacyBgKey(openBoardId)),
  )
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', boardBg.solid)
  }, [boardBg.solid])

  if (!store) {
    if (status === 'error') {
      return (
        <div className="fullscreen-note">
          <IcoAlert size={40} strokeWidth={1.6} />
          <div style={{ fontWeight: 600, fontSize: 16, color: 'var(--text)' }}>Не удалось загрузить данные</div>
          <div style={{ maxWidth: 420 }}>{lastError}</div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn btn-primary" onClick={() => location.reload()}>
              Повторить
            </button>
            <button className="btn" onClick={onLogout}>
              Выйти
            </button>
          </div>
        </div>
      )
    }
    return <BootScreen text="Загружаем задачи…" />
  }

  if (!store.identity) {
    return <IdentityScreen />
  }

  // Сохраняем фильтры за текущим участником (если что-то изменилось)
  const saveFilters = (members: ReadonlySet<ID>, boards: ReadonlySet<ID>) => {
    const me = store.identity
    if (!me) return
    const next = { members: [...members].sort(), boards: [...boards].sort() }
    const prev = { members: [...(me.filters?.members ?? [])].sort(), boards: [...(me.filters?.boards ?? [])].sort() }
    if (JSON.stringify(next) === JSON.stringify(prev)) return
    store.updateMember(me.id, { filters: next })
  }
  const setMemberFilter = (f: ReadonlySet<ID>) => {
    setMemberFilterState(f)
    saveFilters(f, boardFilter)
  }
  const setBoardFilter = (f: ReadonlySet<ID>) => {
    setBoardFilterState(f)
    saveFilters(memberFilter, f)
  }

  // В переходе: пока чанк нового раздела грузится, остаётся видным текущий (без мигания)
  const changeView = (v: ViewKind) => {
    startTransition(() => setView(v))
    setSavedView(v)
  }

  // Создание задачи-черновика: пустой заголовок (курсор сразу в поле), в колонке
  // «Нужно сделать». Черновик удаляем при закрытии, если так и остался пустым.
  // schedule — сразу поставить дату/время (клик по календарю).
  // В разделе «Доска» задача создаётся на открытой доске, в других разделах — на
  // доске из фильтра (если выбрана одна), иначе на последней открытой.
  const createDraft = (schedule?: { date: string; start: string | null }) => {
    const boardId = view === 'board' ? openBoardId : boardForNewTask(store, boardSel, boardFilter)
    const col = store.columnsOf(boardId)[0]
    if (!col) return
    const id = store.addCard(col.id, '')
    // Отмечен один приоритет — новая задача сразу с ним (иначе её скрыл бы фильтр)
    const priority = priorityForNew(priorityFilter)
    if (priority) store.updateCard(id, { priority })
    if (schedule) {
      if (schedule.start) store.scheduleCard(id, schedule.date, schedule.start, 60)
      else store.scheduleCard(id, schedule.date, null)
    }
    draftIdRef.current = id
    setSelectedCardId(id)
  }
  // Плавающая кнопка на десктопе / «+» в нижнем меню на телефоне.
  const createTask = () => createDraft()

  // Закрытие карточки. Если это был пустой черновик от кнопки «+» — не оставляем его.
  const closeCard = () => {
    const id = selectedCardId
    setSelectedCardId(null)
    if (id && id === draftIdRef.current) {
      draftIdRef.current = null
      // Небольшая задержка — чтобы модалка успела досохранить название/описание при закрытии.
      setTimeout(() => {
        const s = storeRef.current
        const card = s?.card(id)
        if (s && card && isEmptyDraft(card)) s.deleteCard(id)
      }, 60)
    }
  }

  return (
    <div
      className={'app-shell' + (boardBg.light ? ' bg-light' : '')}
      style={{ ['--board-bg' as string]: boardBg.css, ['--board-bg-solid' as string]: boardBg.solid }}
    >
      <Header
        view={view}
        onViewChange={changeView}
        onOpenSettings={openSettings}
        onOpenCard={setSelectedCardId}
        boardFilter={boardFilter}
        onBoardFilterChange={setBoardFilter}
      />
      <main className="app-main">
        <Lazy fallback={<ViewFallback />}>
        {(() => {
          const shared = {
            memberFilter,
            onMemberFilterChange: setMemberFilter,
            priorityFilter,
            onPriorityFilterChange: setPriorityFilter,
            boardFilter,
            onOpenCard: setSelectedCardId,
            onCreateDraft: createDraft,
          }
          if (view === 'board') return <BoardView {...shared} boardSel={openBoardId} onBoardSelChange={changeBoardSel} />
          if (view === 'calendar') return <CalendarView {...shared} />
          if (view === 'matrix') return <EisenhowerView {...shared} />
          if (view === 'notes') return <NotesView composeRef={composeNoteRef} boardFilter={boardFilter} />
          return <RecurringView {...shared} />
        })()}
        </Lazy>
      </main>
      <BottomNav
        view={view}
        onViewChange={changeView}
        onNewTask={() => {
          if (view === 'notes' && composeNoteRef.current) composeNoteRef.current()
          else setQuickAddOpen(true)
        }}
      />
      {/* Десктоп: плавающая кнопка быстрого создания — в «Заметках» жёлтая «Добавить заметку»,
          в остальных разделах «Добавить задачу» */}
      {view === 'notes' ? (
        <button
          className="fab fab-note"
          onClick={() => composeNoteRef.current?.()}
          title="Добавить заметку"
          aria-label="Добавить заметку"
        >
          <span className="fab-plus" aria-hidden><IcoPlus size={18} strokeWidth={2.4} /></span>
          <span className="fab-text">Добавить заметку</span>
        </button>
      ) : (
        <button className="fab" onClick={createTask} title="Добавить задачу" aria-label="Добавить задачу">
          <span className="fab-plus" aria-hidden><IcoPlus size={18} strokeWidth={2.4} /></span>
          <span className="fab-text">Добавить задачу</span>
        </button>
      )}
      <Lazy>
        {selectedCardId && <CardModal cardId={selectedCardId} onClose={closeCard} onOpenCard={setSelectedCardId} />}
        {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} onLogout={onLogout} />}
      </Lazy>
      {quickAddOpen && (
        <QuickAddSheet
          boardId={view === 'board' ? openBoardId : boardForNewTask(store, boardSel, boardFilter)}
          onClose={() => setQuickAddOpen(false)}
        />
      )}
      <Confetti />
      <TaskStartChime />
      <NotifyPrompt />
    </div>
  )
}

/** Открытая доска: сохранённая, если она ещё видна, иначе первая доступная */
function resolveBoardSel(store: BoardStore, sel: string): ID {
  return store.boards.some((b) => b.id === sel) ? sel : (store.boards[0]?.id ?? '')
}

/** Доска для новой задачи вне раздела «Доска»: единственная в фильтре, иначе открытая */
function boardForNewTask(store: BoardStore, sel: string, filter: ReadonlySet<ID>): ID {
  const only = filter.size === 1 ? [...filter][0] : undefined
  return only && store.boards.some((b) => b.id === only) ? only : resolveBoardSel(store, sel)
}
