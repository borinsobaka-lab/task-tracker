// Заметки задачи и встречи: заметки из раздела «Заметки», прикреплённые к карточке.
// Можно прикрепить существующую или создать новую (она сразу попадает в «Заметки»),
// редактировать прямо здесь или открыть в разделе «Заметки» на весь экран.

import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent } from '@tiptap/react'
import { useBoard } from '../../store'
import type { Attachment, Card, ID, Note } from '../../types'
import { IcoChecklist, IcoChevronDown, IcoExpand, IcoNotes, IcoPlus, IcoSearch, IcoUnlink } from '../../icons'
import { noteDisplayTitle, notePreview, noteShortDate, NOTES_COLOR } from '../../notes'
import { Button, FieldLabel, IconButton, Popover, alertDialog, useAnchoredPopover } from '../../ui'
import { EditorToolbar, RteButton, useSyncedEditor } from '../RichTextEditor'
import { NoteAttContext } from '../NoteAttachmentNode'
import type { NoteAttContextValue } from '../NoteAttachmentNode'
import { editorMarkdown, noteExtensions } from '../notesMarkdown'
import { ImageViewer } from '../ImageViewer'
import { BoardAvatar } from '../Avatar'

export function NotesSection({ card, onOpenNote }: { card: Card; onOpenNote?: (id: ID) => void }) {
  const store = useBoard()
  const notes = store.notesForCard(card.id)
  // Раскрытые (редактируемые здесь) заметки; только что созданная — сразу раскрыта
  const [openIds, setOpenIds] = useState<ReadonlySet<ID>>(() => new Set())
  const [freshId, setFreshId] = useState<ID | null>(null)
  const pick = useAnchoredPopover(320)

  const toggle = (id: ID) =>
    setOpenIds((s) => {
      const next = new Set(s)
      if (next.has(id)) {
        next.delete(id)
        store.cleanupNote(id) // пустую заметку не оставляем
      } else next.add(id)
      return next
    })

  // Новая заметка — на доске задачи: её видят те же, кто видит задачу
  const create = () => {
    const id = store.addNote(card.boardId)
    store.linkNote(id, card.id)
    setFreshId(id)
    setOpenIds((s) => new Set([...s, id]))
  }

  const unlink = (note: Note) => {
    store.unlinkNote(note.id, card.id)
    setOpenIds((s) => {
      const next = new Set(s)
      next.delete(note.id)
      return next
    })
    store.cleanupNote(note.id)
  }

  // Закрыли задачу — пустые заметки, созданные здесь, удаляем
  const openRef = useRef(openIds)
  openRef.current = openIds
  const storeRef = useRef(store)
  storeRef.current = store
  const keepRef = useRef<ID | null>(null) // её открывают в «Заметках» — не трогаем
  useEffect(
    () => () => {
      const ids = [...openRef.current].filter((id) => id !== keepRef.current)
      setTimeout(() => ids.forEach((id) => storeRef.current.cleanupNote(id)), 80)
    },
    [],
  )

  return (
    <section className="cm-section cm-notes">
      <div className="cm-att-head">
        <FieldLabel icon={IcoNotes}>Заметки</FieldLabel>
        <div className="cm-notes-head-actions">
          <Button size="sm" ref={pick.anchorRef} onClick={pick.toggle} aria-haspopup="dialog" aria-expanded={pick.isOpen}>
            Прикрепить
          </Button>
          <Button size="sm" icon={IcoPlus} onClick={create}>
            Новая
          </Button>
        </div>
      </div>
      {notes.length > 0 && (
        <div className="cm-notes-list">
          {notes.map((n) => (
            <LinkedNote
              key={n.id}
              note={n}
              open={openIds.has(n.id)}
              autoFocus={n.id === freshId}
              onToggle={() => toggle(n.id)}
              onFullscreen={
                onOpenNote
                  ? () => {
                      keepRef.current = n.id
                      onOpenNote(n.id)
                    }
                  : undefined
              }
              onUnlink={() => unlink(n)}
            />
          ))}
        </div>
      )}
      {pick.pos && (
        <Popover ref={pick.panelRef} pos={pick.pos} role="dialog" className="cm-notes-pop">
          <NotePicker
            exclude={new Set(notes.map((n) => n.id))}
            onPick={(id) => {
              store.linkNote(id, card.id)
              pick.close()
            }}
          />
        </Popover>
      )}
    </section>
  )
}

/** Поиск заметки, чтобы прикрепить её к задаче */
function NotePicker({ exclude, onPick }: { exclude: ReadonlySet<ID>; onPick: (id: ID) => void }) {
  const store = useBoard()
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const query = q.trim().toLowerCase()
    return store.notes
      .filter((n) => !exclude.has(n.id))
      .filter((n) => !query || (noteDisplayTitle(n) + ' ' + notePreview(n) + ' ' + (n.tags ?? []).join(' ')).toLowerCase().includes(query))
      .slice(0, 50)
  }, [store.notes, exclude, q])

  return (
    <div className="cm-notes-picker">
      <label className="cm-notes-search">
        <IcoSearch size={15} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти заметку" aria-label="Найти заметку" />
      </label>
      <div className="cm-notes-options">
        {list.length === 0 ? (
          <div className="cm-notes-none muted">{q.trim() ? 'Ничего не найдено' : 'Других заметок нет'}</div>
        ) : (
          list.map((n) => {
            const board = n.boardId ? store.boards.find((b) => b.id === n.boardId) : undefined
            return (
              <button key={n.id} type="button" className="cm-notes-option" onClick={() => onPick(n.id)}>
                <span className="cm-notes-option-title">{noteDisplayTitle(n)}</span>
                <span className="cm-notes-option-sub">
                  {board && <BoardAvatar board={board} size="xs" />}
                  {noteShortDate(n.updatedAt)} · {notePreview(n)}
                </span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}

/** Одна прикреплённая заметка: свёрнута — название и превью, раскрыта — редактор */
function LinkedNote({
  note,
  open,
  autoFocus,
  onToggle,
  onFullscreen,
  onUnlink,
}: {
  note: Note
  open: boolean
  autoFocus: boolean
  onToggle: () => void
  onFullscreen?: () => void
  onUnlink: () => void
}) {
  return (
    <div className={'cm-note' + (open ? ' open' : '')} style={{ ['--notes-color' as string]: NOTES_COLOR }}>
      <div className="cm-note-head">
        <button type="button" className="cm-note-toggle" onClick={onToggle} aria-expanded={open} title={open ? 'Свернуть' : 'Редактировать здесь'}>
          <span className="cm-note-ico" aria-hidden>
            <IcoNotes size={16} color={NOTES_COLOR} />
          </span>
          <span className="cm-note-text">
            <span className="cm-note-title">{open ? 'Свернуть заметку' : noteDisplayTitle(note)}</span>
            {!open && <span className="cm-note-preview">{notePreview(note)}</span>}
          </span>
          <span className="cm-note-chev" aria-hidden>
            <IcoChevronDown size={16} />
          </span>
        </button>
        {onFullscreen && <IconButton icon={IcoExpand} size={16} label="Открыть в «Заметках»" onClick={onFullscreen} />}
        <IconButton icon={IcoUnlink} size={16} label="Открепить от задачи" onClick={onUnlink} />
      </div>
      {open && <InlineNoteEditor note={note} autoFocus={autoFocus} />}
    </div>
  )
}

const TITLE_DEBOUNCE_MS = 500

/** Редактор заметки внутри окна задачи: название и текст (как в разделе «Заметки») */
function InlineNoteEditor({ note, autoFocus }: { note: Note; autoFocus: boolean }) {
  const store = useBoard()
  const storeRef = useRef(store)
  storeRef.current = store
  const noteId = note.id

  const [title, setTitle] = useState(note.title)
  const focused = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<string | null>(null)
  const flush = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (pending.current !== null) {
      storeRef.current.updateNote(noteId, { title: pending.current })
      pending.current = null
    }
  }
  useEffect(() => {
    if (!focused.current && pending.current === null) setTitle(note.title)
  }, [note.title])
  useEffect(() => () => flush(), []) // eslint-disable-line react-hooks/exhaustive-deps

  const editor = useSyncedEditor({
    value: note.md ?? '',
    onChange: (md) => storeRef.current.updateNote(noteId, { md }),
    serialize: editorMarkdown,
    className: 'rte-content note-content cm-note-content',
    extensions: noteExtensions('Текст заметки…'),
  })

  const [viewerId, setViewerId] = useState<string | null>(null)
  const viewerAtt = viewerId ? note.attachments.find((a) => a.id === viewerId) : undefined
  const download = (att: Attachment) => {
    store.downloadAttachment(att).catch((e) => alertDialog(`Не удалось скачать файл: ${e instanceof Error ? e.message : String(e)}`))
  }
  const ctx: NoteAttContextValue = { attachments: note.attachments, load: store.attachmentBlob, openImage: setViewerId, download }

  return (
    <div className="cm-note-body">
      <input
        className="cm-note-title-input"
        value={title}
        autoFocus={autoFocus}
        placeholder="Название заметки"
        aria-label="Название заметки"
        onChange={(e) => {
          setTitle(e.target.value)
          pending.current = e.target.value
          if (timer.current) clearTimeout(timer.current)
          timer.current = setTimeout(flush, TITLE_DEBOUNCE_MS)
        }}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false
          flush()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && editor) {
            e.preventDefault()
            editor.view.focus() // сразу (commands.focus откладывает до следующего кадра)
            editor.commands.focus('start')
          }
        }}
      />
      <div className="rte">
        <EditorToolbar
          editor={editor}
          leading={
            <>
              <RteButton title="Чек-лист" active={!!editor?.isActive('taskList')} onClick={() => editor?.chain().focus().toggleTaskList().run()}>
                <IcoChecklist size={16} />
              </RteButton>
              <span className="rte-sep" />
            </>
          }
        />
        <NoteAttContext.Provider value={ctx}>
          <EditorContent editor={editor} />
        </NoteAttContext.Provider>
      </div>
      {viewerAtt && (
        <ImageViewer att={viewerAtt} load={store.attachmentBlob} onClose={() => setViewerId(null)} onDownload={() => download(viewerAtt)} />
      )}
    </div>
  )
}
