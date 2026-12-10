// Раздел «Заметки» — по мотивам Apple Notes.
// Десктоп: слева список (закреплённые сверху, дальше группы по дате изменения),
// справа открытая заметка. Телефон: список на весь экран, заметка открывается
// поверх (кнопка «‹ Заметки» и системное «назад» возвращают к списку), панель
// форматирования стоит над клавиатурой. Всё сохраняется само, пустые заметки
// при уходе удаляются.

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties, MutableRefObject, PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { EditorContent } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { NodeSelection, Selection } from '@tiptap/pm/state'
import { useBoard, useViewActive } from '../store'
import type { Attachment, CustomBoard, ID, Member, Note } from '../types'
import { isMobileViewport } from '../config'
import {
  addPendingUpload,
  cleanTagName,
  collectNoteTags,
  finishPendingUpload,
  NOTE_MAX_FILE_SIZE,
  noteDisplayTitle,
  noteGroupLabel,
  noteHasTag,
  noteLongDate,
  noteMatchesQuery,
  notePreview,
  noteShortDate,
  noteThumb,
  NOTES_COLOR,
  prepareNoteFile,
} from '../notes'
import { formatBytes, inBoardFilter, uid } from '../utils'
import { EditorToolbar, RteButton, useSyncedEditor } from './RichTextEditor'
import { NoteAttContext } from './NoteAttachmentNode'
import { editorMarkdown, htmlToMarkdown, noteExtensions } from './notesMarkdown'
import { ImageViewer } from './ImageViewer'
import type { NoteAttContextValue } from './NoteAttachmentNode'
import { BoardAvatar } from './Avatar'
import {
  IcoArrowLeft,
  IcoCamera,
  IcoCard,
  IcoMeeting,
  IcoCheck,
  IcoChecklist,
  IcoChevronDown,
  IcoCompose,
  IcoFile,
  IcoGallery,
  IcoLabel,
  IcoNone,
  IcoNotes,
  IcoPaperclip,
  IcoPin,
  IcoPlus,
  IcoSearch,
  IcoTrash,
  IcoX,
} from '../icons'
import './notes.css'
import { Button, IconButton, alertDialog, confirmDialog, MenuPanel } from '../ui'

/** Загрузки файлов идут по одной: параллельные коммиты в одну ветку GitHub конфликтуют. */
let uploadQueue: Promise<unknown> = Promise.resolve()
function enqueueUpload<T>(fn: () => Promise<T>): Promise<T> {
  const run = uploadQueue.then(fn, fn)
  uploadQueue = run.catch(() => {})
  return run
}

/**
 * composeRef — сюда раздел кладёт функцию «новая заметка», чтобы кнопка «+» в нижнем
 * меню вызывала её прямо в обработчике нажатия (важно для клавиатуры на iOS).
 * boardFilter — выбранные в шапке доски (пустой набор — «Все»): показываем только их заметки.
 */
export function NotesView({
  composeRef,
  boardFilter,
  openRequest,
  onOpenCard,
}: {
  composeRef: MutableRefObject<(() => void) | null>
  boardFilter: ReadonlySet<ID>
  /** Открыть эту заметку (пришли из задачи по кнопке «Открыть в Заметках») */
  openRequest?: { id: ID; seq: number } | null
  /** Перейти к задаче, к которой прикреплена заметка */
  onOpenCard?: (id: ID) => void
}) {
  const store = useBoard()
  // Старые заметки (HTML) — один раз переводим в Markdown
  useEffect(() => {
    store.migrateNotesToMarkdown(htmlToMarkdown)
  }, [store])
  const [openId, setOpenId] = useState<ID | null>(null)
  const [query, setQuery] = useState('')
  const [swipedId, setSwipedId] = useState<ID | null>(null)
  const [freshId, setFreshId] = useState<ID | null>(null) // только что созданная — фокус в название
  const openIdRef = useRef(openId)
  openIdRef.current = openId
  const pushedRef = useRef(false) // на телефоне открытие заметки кладёт шаг в историю («назад» закрывает)

  // store.notes — уже без заметок закрытых для участника досок
  const notes = useMemo(
    () => (boardFilter.size === 0 ? store.notes : store.notes.filter((n) => inBoardFilter(n.boardId, boardFilter))),
    [store.notes, boardFilter],
  )
  // Теги под поиском: все теги видимых заметок; выбранный тег фильтрует список
  const allTags = useMemo(() => collectNoteTags(notes), [notes])
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const activeTag = tagFilter && allTags.some((t) => t.name.toLowerCase() === tagFilter.toLowerCase()) ? tagFilter : null
  const visible = useMemo(
    () => notes.filter((n) => noteMatchesQuery(n, query) && (!activeTag || noteHasTag(n, activeTag))),
    [notes, query, activeTag],
  )
  const openNote = openId ? store.note(openId) : undefined

  // Уход из заметки: пустую удаляем, вложения, убранные из текста, стираем.
  // С задержкой — чтобы редактор успел досохранить текст при размонтировании.
  const leave = (id: ID | null) => {
    if (!id) return
    setTimeout(() => store.cleanupNote(id), 80)
  }

  // «Назад» по истории асинхронный: пока он не отработал, новую заметку не
  // открываем (иначе запоздалый popstate закрыл бы уже её) — откладываем.
  const backPending = useRef(false)
  const deferred = useRef<(() => void) | null>(null)
  const goBackInHistory = () => {
    pushedRef.current = false
    backPending.current = true
    history.back()
    setTimeout(settleBack, 700) // на случай, если popstate так и не придёт
  }
  const settleBack = () => {
    if (!backPending.current) return
    backPending.current = false
    const fn = deferred.current
    deferred.current = null
    fn?.()
  }

  const open = (id: ID) => {
    setSwipedId(null)
    if (backPending.current) {
      deferred.current = () => open(id)
      return
    }
    if (openIdRef.current === id) return
    leave(openIdRef.current)
    setOpenId(id)
    if (isMobileViewport() && !pushedRef.current) {
      history.pushState({ ttNote: true }, '')
      pushedRef.current = true
    }
  }

  const close = () => {
    leave(openIdRef.current)
    setOpenId(null)
    if (pushedRef.current) goBackInHistory()
  }

  // iOS показывает клавиатуру, только если фокус поставлен прямо в обработчике
  // нажатия. Заметка появится чуть позже — поэтому сразу фокусируем невидимое поле,
  // а название заметки перехватит фокус (клавиатура при этом не закрывается).
  const kbProxyRef = useRef<HTMLInputElement>(null)

  const compose = () => {
    if (isMobileViewport()) kbProxyRef.current?.focus({ preventScroll: true })
    // Выбраны доски в шапке — новая заметка сразу относится к первой из них
    // (иначе пропала бы из отфильтрованного списка)
    const id = store.addNote(store.boards.find((b) => boardFilter.has(b.id))?.id)
    // Выбран тег — новая заметка сразу с ним (иначе пропала бы из списка)
    if (activeTag) store.updateNote(id, { tags: [activeTag] })
    setFreshId(id)
    setQuery('')
    open(id)
  }

  // Системное «назад» (телефон, Android-оболочка) закрывает открытую заметку
  useEffect(() => {
    const onPop = () => {
      if (backPending.current) {
        settleBack() // это наш собственный шаг назад
        return
      }
      if (!pushedRef.current) return
      pushedRef.current = false
      leave(openIdRef.current)
      setOpenId(null)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Уходим из раздела — прибираем открытую заметку и шаг истории. Раздел при
  // переходе не размонтируется (остаётся скрытым), поэтому — и при скрытии.
  const viewActive = useViewActive()
  const leaveSection = () => {
    leave(openIdRef.current)
    if (pushedRef.current) {
      pushedRef.current = false
      history.back()
    }
  }
  useEffect(() => {
    if (!viewActive) {
      leaveSection()
      // На телефоне список, а не открытая заметка — как при новом входе в раздел
      if (isMobileViewport()) setOpenId(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewActive])
  useEffect(() => {
    return leaveSection
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // «+» в нижнем меню телефона в этом разделе создаёт заметку
  useEffect(() => {
    composeRef.current = compose
    return () => {
      composeRef.current = null
    }
  })

  // Пришли из задачи — открываем её заметку (сбросив поиск и тег, чтобы она была в списке)
  useEffect(() => {
    if (!openRequest || !store.note(openRequest.id)) return
    setQuery('')
    setTagFilter(null)
    open(openRequest.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest?.seq])

  // Десктоп: как в Apple Notes, сразу открыта самая свежая заметка
  useEffect(() => {
    if (!openId && !isMobileViewport() && visible.length > 0) setOpenId(visible[0].id)
  }, [openId, visible])

  // Открытую заметку удалили (здесь или на другом устройстве) — закрываем
  useEffect(() => {
    if (openId && !openNote) {
      setOpenId(null)
      if (pushedRef.current) goBackInHistory()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, openNote])

  const remove = async (note: Note) => {
    setSwipedId(null)
    const t = noteDisplayTitle(note)
    if (!(await confirmDialog({ title: `Удалить заметку «${t}»?`, confirmLabel: 'Удалить', danger: true }))) return
    store.deleteNote(note.id)
  }

  const togglePin = (note: Note) => {
    setSwipedId(null)
    store.setNotePinned(note.id, !note.pinned)
  }

  // Действия строк списка — стабильные функции (строки мемоизированы и не
  // перерисовываются, пока их заметка не изменилась)
  const rowHandlers = useRef({ open, togglePin, remove, setSwipedId })
  rowHandlers.current = { open, togglePin, remove, setSwipedId }
  const rowActions = useMemo<RowActions>(
    () => ({
      swipe: (id, isOpen) => rowHandlers.current.setSwipedId(isOpen ? id : null),
      open: (id) => rowHandlers.current.open(id),
      pin: (note) => rowHandlers.current.togglePin(note),
      remove: (note) => rowHandlers.current.remove(note),
    }),
    [],
  )
  const memberById = useMemo(() => new Map(store.members.map((m) => [m.id, m])), [store.data.members])

  // Группы: «Закреплённые», затем по дате изменения
  const groups = useMemo(() => {
    const out: { label: string; items: Note[] }[] = []
    const now = new Date()
    for (const n of visible) {
      const label = n.pinned ? 'Закреплённые' : noteGroupLabel(n.updatedAt, now)
      const last = out[out.length - 1]
      if (last && last.label === label) last.items.push(n)
      else out.push({ label, items: [n] })
    }
    return out
  }, [visible])

  return (
    <div className={'notes' + (openNote ? ' notes-has-open' : '')} style={{ '--notes-color': NOTES_COLOR } as CSSProperties}>
      <input ref={kbProxyRef} className="notes-kb-proxy" aria-hidden tabIndex={-1} />
      <aside className="notes-list-pane">
        <div className="notes-list-head">
          <div className="notes-list-title">
            <span className="notes-list-ico" aria-hidden>
              <IcoNotes size={20} color={NOTES_COLOR} />
            </span>
            Заметки
            <span className="notes-count">{notes.length || ''}</span>
          </div>
          <button type="button" className="icon-btn notes-compose" onClick={compose} title="Новая заметка" aria-label="Новая заметка">
            <IcoCompose size={22} color={NOTES_COLOR} />
          </button>
        </div>
        <div className="notes-search">
          <span className="notes-search-ico" aria-hidden>
            <IcoSearch size={16} />
          </span>
          <input
            type="search"
            className="notes-search-input"
            placeholder="Поиск"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Поиск заметок"
          />
        </div>
        {allTags.length > 0 && (
          <div className="notes-tags" role="toolbar" aria-label="Фильтр по тегам">
            <button
              type="button"
              className={'notes-tag-chip' + (!activeTag ? ' on' : '')}
              aria-pressed={!activeTag}
              onClick={() => setTagFilter(null)}
            >
              Все
            </button>
            {allTags.map((t) => {
              const on = activeTag?.toLowerCase() === t.name.toLowerCase()
              return (
                <button
                  key={t.name.toLowerCase()}
                  type="button"
                  className={'notes-tag-chip' + (on ? ' on' : '')}
                  aria-pressed={on}
                  onClick={() => setTagFilter(on ? null : t.name)}
                >
                  #{t.name}
                  <span className="notes-tag-count">{t.count}</span>
                </button>
              )
            })}
          </div>
        )}
        <div className="notes-list" onScroll={() => swipedId && setSwipedId(null)}>
          {notes.length === 0 ? (
            <div className="notes-empty">
              <div className="notes-empty-ico" aria-hidden>
                <IcoNotes size={44} color={NOTES_COLOR} />
              </div>
              <div className="notes-empty-title">{boardFilter.size ? 'На выбранных досках заметок пока нет' : 'Заметок пока нет'}</div>
              <div className="muted">Записывайте мысли, списки, фото и файлы — всё сохранится само.</div>
              <Button variant="primary" className="notes-empty-btn" onClick={compose}>
                Новая заметка
              </Button>
            </div>
          ) : visible.length === 0 ? (
            <div className="notes-empty muted">{activeTag && !query.trim() ? `Нет заметок с тегом #${activeTag}` : 'Ничего не найдено'}</div>
          ) : (
            groups.map((g) => (
              <section className="notes-group" key={g.label}>
                <h3 className="notes-group-title">
                  {g.label === 'Закреплённые' && (
                    <span className="notes-group-pin" aria-hidden>
                      <IcoPin size={13} />
                    </span>
                  )}
                  {g.label}
                </h3>
                <div className="notes-group-items">
                  {g.items.map((n) => (
                    <NoteRow
                      key={n.id}
                      note={n}
                      active={n.id === openId}
                      swiped={n.id === swipedId}
                      author={n.authorId ? memberById.get(n.authorId) : undefined}
                      project={n.boardId ? store.boards.find((b) => b.id === n.boardId) : undefined}
                      linkedTo={store.cardsForNote(n.id).map((c) => c.title.trim() || 'Без названия').join(', ')}
                      actions={rowActions}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </aside>

      <section className="notes-editor-pane">
        {openNote ? (
          <NoteEditor
            key={openNote.id}
            note={openNote}
            autoFocus={openNote.id === freshId}
            onBack={close}
            onPin={() => togglePin(openNote)}
            onDelete={() => remove(openNote)}
            onOpenCard={onOpenCard}
          />
        ) : (
          <div className="notes-editor-empty muted">
            {notes.length ? 'Выберите заметку слева' : 'Создайте первую заметку'}
          </div>
        )}
      </section>
    </div>
  )
}

// ---------- Строка списка (со свайпом на телефоне) ----------

const ACTIONS_W = 148 // ширина кнопок, открывающихся свайпом влево

interface RowActions {
  swipe: (id: ID, open: boolean) => void
  open: (id: ID) => void
  pin: (note: Note) => void
  remove: (note: Note) => void
}

const NoteRow = memo(function NoteRow({
  note,
  active,
  swiped,
  author,
  project,
  linkedTo,
  actions,
}: {
  note: Note
  active: boolean
  swiped: boolean
  author: Member | undefined
  project: CustomBoard | undefined
  /** Названия задач, к которым прикреплена заметка (через запятую) */
  linkedTo: string
  actions: RowActions
}) {
  const onSwipe = (open: boolean) => actions.swipe(note.id, open)
  const onOpen = () => actions.open(note.id)
  const onPin = () => actions.pin(note)
  const onDelete = () => actions.remove(note)
  const thumb = noteThumb(note)
  const contentRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; dx: number; axis: 'x' | 'y' | null } | null>(null)
  const suppressClick = useRef(false)

  const setX = (x: number, animate: boolean) => {
    const el = contentRef.current
    if (!el) return
    el.style.transition = animate ? 'transform 0.2s ease' : 'none'
    el.style.transform = x ? `translateX(${x}px)` : ''
    // Кнопки под строкой показываем, пока она сдвинута (и до конца анимации возврата)
    const row = el.parentElement
    if (!row) return
    clearTimeout(hideActs.current)
    if (x) row.classList.add('show-acts')
    else if (animate) hideActs.current = window.setTimeout(() => row.classList.remove('show-acts'), 220)
    else row.classList.remove('show-acts')
  }
  const hideActs = useRef<number | undefined>(undefined)

  useEffect(() => {
    setX(swiped ? -ACTIONS_W : 0, true)
  }, [swiped])

  const down = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') return // на десктопе — кнопки при наведении
    drag.current = { x: e.clientX, y: e.clientY, dx: 0, axis: null }
  }
  const move = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      d.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      if (d.axis === 'x') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    }
    if (d.axis !== 'x') return
    const base = swiped ? -ACTIONS_W : 0
    d.dx = dx
    setX(Math.min(0, Math.max(-ACTIONS_W - 40, base + dx)), false)
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (!d || d.axis !== 'x') return
    suppressClick.current = true
    const base = swiped ? -ACTIONS_W : 0
    const openNow = base + d.dx < -ACTIONS_W / 2
    setX(openNow ? -ACTIONS_W : 0, true)
    onSwipe(openNow)
  }

  const click = () => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if (swiped) {
      onSwipe(false)
      return
    }
    onOpen()
  }

  return (
    <div className={'note-row' + (active ? ' active' : '')}>
      <div className="note-row-actions" aria-hidden={!swiped}>
        <button type="button" className="note-row-act pin" onClick={onPin} tabIndex={swiped ? 0 : -1}>
          <IcoPin size={20} />
          <span>{note.pinned ? 'Открепить' : 'Закрепить'}</span>
        </button>
        <button type="button" className="note-row-act del" onClick={onDelete} tabIndex={swiped ? 0 : -1}>
          <IcoTrash size={20} />
          <span>Удалить</span>
        </button>
      </div>
      <div
        ref={contentRef}
        className="note-row-main"
        role="button"
        tabIndex={0}
        onClick={click}
        onKeyDown={(e) => e.key === 'Enter' && onOpen()}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <div className="note-row-text">
          <div className="note-row-title">{noteDisplayTitle(note)}</div>
          <div className="note-row-sub">
            <span className="note-row-date">{noteShortDate(note.updatedAt)}</span>
            <span className="note-row-preview">{notePreview(note)}</span>
          </div>
          {!!note.tags?.length && (
            <div className="note-row-tags">
              {note.tags.map((t) => (
                <span key={t} className="note-row-tag">
                  #{t}
                </span>
              ))}
            </div>
          )}
          {linkedTo && (
            <div className="note-row-cards">
              <IcoCard size={12} />
              <span>{linkedTo}</span>
            </div>
          )}
          {(project || author) && (
            <div className="note-row-author">
              {project && (
                <span className="note-row-project">
                  <BoardAvatar board={project} size="xs" />
                  {project.name || 'Доска'}
                </span>
              )}
              {project && author && <span aria-hidden>·</span>}
              {author && <span>{author.name}</span>}
            </div>
          )}
        </div>
        {thumb && <img className="note-row-thumb" src={thumb} alt="" draggable={false} />}
        <div className="note-row-hover" onClick={(e) => e.stopPropagation()}>
          <IconButton icon={IcoPin} size={16} label={note.pinned ? 'Открепить' : 'Закрепить'} onClick={onPin} />
          <IconButton icon={IcoTrash} size={16} label="Удалить" onClick={onDelete} />
        </div>
      </div>
    </div>
  )
})

// ---------- Открытая заметка ----------

/** Видимая часть экрана над клавиатурой (телефон) — чтобы панель форматирования стояла над ней. */
function useVisualViewportBox(): { top: number; height: number } | null {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => setBox({ top: vv.offsetTop, height: vv.height })
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  return box
}

const TITLE_DEBOUNCE_MS = 500
const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches

function NoteEditor({
  note,
  autoFocus,
  onBack,
  onPin,
  onDelete,
  onOpenCard,
}: {
  note: Note
  autoFocus: boolean
  onBack: () => void
  onPin: () => void
  onDelete: () => void
  onOpenCard?: (id: ID) => void
}) {
  const store = useBoard()
  const storeRef = useRef(store)
  storeRef.current = store
  const noteId = note.id
  const box = useVisualViewportBox()

  // --- название: локальное состояние + отложенное сохранение ---
  const [title, setTitle] = useState(note.title)
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const titleFocused = useRef(false)
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingTitle = useRef<string | null>(null)
  const flushTitle = () => {
    if (titleTimer.current) clearTimeout(titleTimer.current)
    titleTimer.current = null
    if (pendingTitle.current !== null) {
      storeRef.current.updateNote(noteId, { title: pendingTitle.current })
      pendingTitle.current = null
    }
  }
  const changeTitle = (v: string) => {
    const clean = v.replace(/\n/g, ' ')
    setTitle(clean)
    pendingTitle.current = clean
    if (titleTimer.current) clearTimeout(titleTimer.current)
    titleTimer.current = setTimeout(flushTitle, TITLE_DEBOUNCE_MS)
  }
  useEffect(() => {
    if (!titleFocused.current && pendingTitle.current === null) setTitle(note.title)
  }, [note.title])
  useEffect(() => () => flushTitle(), []) // eslint-disable-line react-hooks/exhaustive-deps

  // Высота поля названия по содержимому
  useEffect(() => {
    const el = titleRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [title])

  // --- вставка файлов (кнопки, вставка из буфера, перетаскивание) ---
  const editorRef = useRef<Editor | null>(null)
  const insertFiles = async (files: File[], pos?: number) => {
    const ed = editorRef.current
    if (!ed) return
    let at = pos
    for (const raw of files) {
      if (raw.size > NOTE_MAX_FILE_SIZE) {
        void alertDialog(`Файл «${raw.name}» весит ${formatBytes(raw.size)}. Максимальный размер — 15 МБ.`)
        continue
      }
      const { file, thumb, w, h } = await prepareNoteFile(raw)
      const id = uid()
      addPendingUpload(id, file)
      const node = {
        type: 'noteAttachment',
        attrs: { id, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, w: w ?? null, h: h ?? null },
      }
      if (ed.isDestroyed) break
      if (at !== undefined) {
        ed.chain().insertContentAt(at, node).run()
        at = undefined // следующие — сразу после вставленного
      } else {
        ed.chain().focus().insertContent(node).run()
      }
      // После вставки выделен сам узел — переносим курсор за него, иначе следующая
      // вставка (или набранный текст) заменила бы только что вставленный файл.
      const sel = ed.state.selection
      if (sel instanceof NodeSelection) {
        ed.view.dispatch(ed.state.tr.setSelection(Selection.near(ed.state.doc.resolve(sel.to), 1)))
      }
      const store = storeRef.current
      enqueueUpload(() => store.uploadNoteAttachment(noteId, file, { id, thumb, w, h }))
        .then(() => finishPendingUpload(id))
        .catch((e) => {
          finishPendingUpload(id, true)
          void alertDialog(`Не удалось загрузить «${file.name}»: ${e instanceof Error ? e.message : String(e)}`)
        })
    }
  }
  const insertRef = useRef(insertFiles)
  insertRef.current = insertFiles

  // Текст заметки — только Markdown
  const editor = useSyncedEditor({
    value: note.md ?? '',
    onChange: (md) => storeRef.current.updateNote(noteId, { md }),
    serialize: editorMarkdown,
    className: 'rte-content note-content',
    extensions: noteExtensions('Начните писать…'),
    editorProps: {
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? [])
        if (files.length === 0) return false
        event.preventDefault()
        void insertRef.current(files)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (files.length === 0) return false
        event.preventDefault()
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        void insertRef.current(files, pos)
        return true
      },
    },
  })
  editorRef.current = editor

  // Новая заметка — курсор сразу в названии (до отрисовки, чтобы не терялись первые буквы)
  useLayoutEffect(() => {
    if (autoFocus) titleRef.current?.focus({ preventScroll: true })
  }, [autoFocus])

  // --- меню «Прикрепить» ---
  const [attachOpen, setAttachOpen] = useState(false)
  const attachWrapRef = useRef<HTMLSpanElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const pick = (input: RefObject<HTMLInputElement>) => {
    setAttachOpen(false)
    input.current?.click()
  }
  const onPicked = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : []
    e.currentTarget.value = ''
    if (files.length) void insertFiles(files)
  }

  // --- просмотр картинки ---
  const [viewerId, setViewerId] = useState<string | null>(null)
  const viewerAtt = viewerId ? note.attachments.find((a) => a.id === viewerId) : undefined

  const download = (att: Attachment) => {
    store.downloadAttachment(att).catch((e) => alertDialog(`Не удалось скачать файл: ${e instanceof Error ? e.message : String(e)}`))
  }

  const removeNodeById = (id: string) => {
    const ed = editorRef.current
    if (!ed) return
    let from = -1
    let size = 0
    ed.state.doc.descendants((n, pos) => {
      if (from < 0 && n.type.name === 'noteAttachment' && n.attrs.id === id) {
        from = pos
        size = n.nodeSize
      }
      return from < 0
    })
    if (from >= 0) ed.view.dispatch(ed.state.tr.delete(from, from + size))
  }

  const ctx: NoteAttContextValue = {
    attachments: note.attachments,
    load: store.attachmentBlob,
    openImage: setViewerId,
    download,
  }

  const author = note.authorId ? store.members.find((m) => m.id === note.authorId) : undefined
  const style = box ? ({ '--vv-top': `${box.top}px`, '--vv-h': `${box.height}px` } as CSSProperties) : undefined

  return (
    <div className="note-editor" style={style}>
      <div className="note-topbar">
        <button type="button" className="note-back" onClick={onBack}>
          <IcoArrowLeft size={22} />
          Заметки
        </button>
        <div className="note-topbar-actions">
          <button
            type="button"
            className={'icon-btn note-pin-btn' + (note.pinned ? ' on' : '')}
            onClick={onPin}
            title={note.pinned ? 'Открепить' : 'Закрепить'}
            aria-label={note.pinned ? 'Открепить' : 'Закрепить'}
            aria-pressed={!!note.pinned}
          >
            <IcoPin size={20} />
          </button>
          <IconButton icon={IcoTrash} size={20} label="Удалить заметку" onClick={onDelete} />
        </div>
      </div>

      <NoteAttContext.Provider value={ctx}>
        <div className="note-scroll">
          <div className="note-paper">
            <div className="note-date">
              {noteLongDate(note.updatedAt)}
              {author ? ` · ${author.name}` : ''}
            </div>
            <NoteBoardPicker note={note} />
            <NoteCardLinks note={note} onOpenCard={onOpenCard} />
            <NoteTagPicker note={note} />
            <textarea
              ref={titleRef}
              className="note-title"
              rows={1}
              placeholder="Название"
              value={title}
              onChange={(e) => changeTitle(e.target.value)}
              onFocus={() => (titleFocused.current = true)}
              onBlur={() => {
                titleFocused.current = false
                flushTitle()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && editor) {
                  e.preventDefault()
                  editor.view.focus() // сразу (commands.focus откладывает до следующего кадра)
                  editor.commands.focus('start')
                }
              }}
              aria-label="Название заметки"
            />
            <EditorContent editor={editor} />
          </div>
        </div>
      </NoteAttContext.Provider>

      <div className="note-format">
        {/* Чек-лист и вложения — первыми: на телефоне панель узкая и прокручивается */}
        <EditorToolbar
          editor={editor}
          compact
          leading={
            <>
              <RteButton title="Чек-лист" active={!!editor?.isActive('taskList')} onClick={() => editor?.chain().focus().toggleTaskList().run()}>
                <IcoChecklist size={17} />
              </RteButton>
              {/* Фото — сразу выбор картинки, как в описании задачи и комментариях */}
              <RteButton title="Фото" onClick={() => pick(photoInput)}>
                <IcoGallery size={17} />
              </RteButton>
              <span className="note-attach-wrap" ref={attachWrapRef}>
                <RteButton title="Прикрепить фото или файл" active={attachOpen} onClick={() => setAttachOpen((v) => !v)}>
                  <IcoPaperclip size={17} />
                </RteButton>
                {attachOpen && (
                  <MenuPanel anchorRef={attachWrapRef} onClose={() => setAttachOpen(false)} label="Прикрепить" base="note-attach-menu">
                      <button type="button" role="menuitem" onClick={() => pick(photoInput)}>
                        <IcoGallery size={18} /> Фото или видео
                      </button>
                      {isTouch() && (
                        <button type="button" role="menuitem" onClick={() => pick(cameraInput)}>
                          <IcoCamera size={18} /> Сделать фото
                        </button>
                      )}
                      <button type="button" role="menuitem" onClick={() => pick(fileInput)}>
                        <IcoFile size={18} /> Файл
                      </button>
                  </MenuPanel>
                )}
              </span>
              <span className="rte-sep" />
            </>
          }
        />
        <input ref={photoInput} type="file" accept="image/*,video/*" multiple hidden onChange={onPicked} />
        <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={onPicked} />
        <input ref={fileInput} type="file" multiple hidden onChange={onPicked} />
      </div>

      {viewerAtt && (
        <ImageViewer
          att={viewerAtt}
          load={store.attachmentBlob}
          onClose={() => setViewerId(null)}
          onDownload={() => download(viewerAtt)}
          onRemove={async () => {
            if (!(await confirmDialog({ title: 'Убрать картинку из заметки?', confirmLabel: 'Убрать', danger: true }))) return
            removeNodeById(viewerAtt.id)
            setViewerId(null)
          }}
        />
      )}
    </div>
  )
}

// ---------- Доска заметки (кто её видит) ----------

/** Кто видит заметку: без доски — только автор; с доской — «все» или участники доски. */
function useAudience(): (board: CustomBoard | undefined, note?: Note) => string {
  const store = useBoard()
  return (board, note) => {
    if (!board) return note && !note.authorId ? 'видят все' : 'видите только вы'
    if (!board.memberIds?.length) return 'видят все'
    const ids = [...new Set([...(board.createdBy ? [board.createdBy] : []), ...board.memberIds])]
    const names = ids.map((id) => store.members.find((m) => m.id === id)?.name).filter(Boolean)
    return names.length ? `видят только: ${names.join(', ')}` : 'видят только участники доски'
  }
}

/**
 * Доска заметки. Без доски заметка личная — её видит только автор;
 * с доской — те, кому видна доска.
 */
function NoteBoardPicker({ note }: { note: Note }) {
  const store = useBoard()
  const audience = useAudience()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const boards = store.boards
  const current = note.boardId ? boards.find((b) => b.id === note.boardId) : undefined

  const pick = (boardId: ID | null) => {
    setOpen(false)
    store.updateNote(note.id, { boardId })
  }

  return (
    <div className="note-project" ref={wrapRef}>
      <button
        type="button"
        className={'note-project-btn' + (current ? ' set' : '')}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Доска заметки — от неё зависит, кто её видит"
      >
        {current ? <BoardAvatar board={current} size="xs" /> : <IcoNone size={16} />}
        <span className="note-project-name">{current ? current.name || 'Доска' : 'Личная'}</span>
        <IcoChevronDown size={14} />
      </button>
      <span className="note-project-who">{audience(current, note)}</span>
      {open && (
        <MenuPanel anchorRef={wrapRef} onClose={() => setOpen(false)} label="Доска заметки" base="note-project-menu">
            <button type="button" role="menuitemradio" aria-checked={!current} onClick={() => pick(null)}>
              <span className="note-project-opt-ico">
                <IcoNone size={18} />
              </span>
              <span className="note-project-opt-text">
                <span className="note-project-opt-name">Личная</span>
                <span className="note-project-opt-who">видите только вы</span>
              </span>
              {!current && <IcoCheck size={16} />}
            </button>
            {boards.map((b) => (
              <button key={b.id} type="button" role="menuitemradio" aria-checked={current?.id === b.id} onClick={() => pick(b.id)}>
                <span className="note-project-opt-ico">
                  <BoardAvatar board={b} size="xs" />
                </span>
                <span className="note-project-opt-text">
                  <span className="note-project-opt-name">{b.name || 'Доска'}</span>
                  <span className="note-project-opt-who">{audience(b)}</span>
                </span>
                {current?.id === b.id && <IcoCheck size={16} />}
              </button>
            ))}
        </MenuPanel>
      )}
    </div>
  )
}

// ---------- Теги заметки ----------

/** Теги открытой заметки: чипы с крестиком и «+ Тег» — выбрать из существующих или создать новый. */
function NoteTagPicker({ note }: { note: Note }) {
  const store = useBoard()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [text, setText] = useState('')
  const tags = note.tags ?? []
  const all = useMemo(() => collectNoteTags(store.notes), [store.notes])
  const q = cleanTagName(text).toLowerCase()
  const options = all.filter((t) => !q || t.name.toLowerCase().includes(q))
  const exists = !!q && all.some((t) => t.name.toLowerCase() === q)

  const setTags = (next: string[]) => store.updateNote(note.id, { tags: next })
  const toggle = (name: string) => {
    if (noteHasTag(note, name)) setTags(tags.filter((t) => t.toLowerCase() !== name.toLowerCase()))
    else setTags([...tags, name])
  }
  const create = () => {
    const name = cleanTagName(text)
    if (!name) return
    if (!noteHasTag(note, name)) setTags([...tags, all.find((t) => t.name.toLowerCase() === name.toLowerCase())?.name ?? name])
    setText('')
  }
  const close = () => {
    setOpen(false)
    setText('')
  }

  return (
    <div className="note-tags" ref={wrapRef}>
      {tags.map((t) => (
        <span key={t} className="note-tag">
          #{t}
          <button type="button" className="note-tag-x" onClick={() => toggle(t)} aria-label={`Убрать тег ${t}`} title="Убрать тег">
            <IcoX size={12} />
          </button>
        </span>
      ))}
      <button
        type="button"
        className="note-tag-add"
        onClick={() => (open ? close() : setOpen(true))}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Добавить тег"
      >
        {tags.length ? <IcoPlus size={14} /> : <IcoLabel size={14} />}
        {tags.length ? '' : 'Тег'}
      </button>
      {open && (
        <MenuPanel anchorRef={wrapRef} onClose={close} label="Теги заметки" base="note-project-menu" className="note-tag-menu" autoFocus={false}>
            <input
              className="note-tag-input"
              autoFocus
              placeholder={all.length ? 'Найти или создать тег' : 'Название нового тега'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (exists) {
                    toggle(all.find((t) => t.name.toLowerCase() === q)!.name)
                    setText('')
                  } else create()
                } else if (e.key === 'Escape') {
                  e.stopPropagation()
                  close()
                }
              }}
              aria-label="Тег"
            />
            {q && !exists && (
              <button type="button" role="menuitem" onClick={create}>
                <span className="note-project-opt-ico">
                  <IcoPlus size={16} />
                </span>
                <span className="note-project-opt-text">
                  <span className="note-project-opt-name">Создать тег «{cleanTagName(text)}»</span>
                </span>
              </button>
            )}
            {options.map((t) => {
              const on = noteHasTag(note, t.name)
              return (
                <button key={t.name} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => toggle(t.name)}>
                  <span className="note-project-opt-ico">
                    <IcoLabel size={16} />
                  </span>
                  <span className="note-project-opt-text">
                    <span className="note-project-opt-name">{t.name}</span>
                    <span className="note-project-opt-who">{t.count === 1 ? '1 заметка' : `заметок: ${t.count}`}</span>
                  </span>
                  {on && <IcoCheck size={16} />}
                </button>
              )
            })}
            {!q && options.length === 0 && <div className="note-tag-empty">Тегов пока нет — введите название нового</div>}
        </MenuPanel>
      )}
    </div>
  )
}

// ---------- Задачи, к которым прикреплена заметка ----------

/** Чипы задач и встреч, к которым прикреплена заметка: нажатие открывает задачу */
function NoteCardLinks({ note, onOpenCard }: { note: Note; onOpenCard?: (id: ID) => void }) {
  const store = useBoard()
  const cards = store.cardsForNote(note.id)
  if (cards.length === 0) return null
  return (
    <div className="note-cards" aria-label="Прикреплена к задачам">
      {cards.map((c) => {
        const Icon = c.kind === 'meeting' ? IcoMeeting : IcoCard
        return (
          <span key={c.id} className={'note-card-chip' + (c.done ? ' done' : '')}>
            <button type="button" className="note-card-open" onClick={() => onOpenCard?.(c.id)} title={c.kind === 'meeting' ? 'Перейти к встрече' : 'Перейти к задаче'}>
              <Icon size={14} />
              <span className="note-card-name">{c.title.trim() || 'Без названия'}</span>
            </button>
            <button
              type="button"
              className="note-card-x"
              onClick={() => store.unlinkNote(note.id, c.id)}
              title="Открепить"
              aria-label={`Открепить от «${c.title.trim() || 'Без названия'}»`}
            >
              <IcoX size={12} />
            </button>
          </span>
        )
      })}
    </div>
  )
}
