// Фото прямо в тексте (описание задачи, комментарии): кнопка «Фото» на панели,
// вставка из буфера и перетаскивание. Картинка грузится в вложения задачи, а в
// Markdown хранится ![имя](att:<id>) — тем же узлом, что и в заметках.

import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Editor, EditorOptions } from '@tiptap/core'
import { NodeSelection, Selection } from '@tiptap/pm/state'
import type { Attachment } from '../types'
import { addPendingUpload, finishPendingUpload, isImageMime, NOTE_MAX_FILE_SIZE, prepareNoteFile } from '../notes'
import { formatBytes, uid } from '../utils'
import { IcoGallery } from '../icons'
import { NoteAttContext } from './NoteAttachmentNode'
import { ImageViewer } from './ImageViewer'
import { RteButton } from './RichTextEditor'
import { alertDialog } from '../ui'

/** Куда грузить картинки и откуда их брать */
export interface ImageHost {
  attachments: Attachment[]
  upload: (file: File, meta: { id: string; thumb?: string; w?: number; h?: number }) => Promise<void>
  load: (att: Attachment) => Promise<Blob>
  download: (att: Attachment) => void
}

/** Вставить картинки в редактор (на место курсора или pos) и загрузить их */
export async function insertImages(ed: Editor | null, files: File[], host: ImageHost, pos?: number): Promise<void> {
  if (!ed) return
  let at = pos
  for (const raw of files) {
    if (!isImageMime(raw.type)) {
      void alertDialog(`«${raw.name}» — не картинка. Файлы прикрепляйте через «Вложение».`)
      continue
    }
    if (raw.size > NOTE_MAX_FILE_SIZE) {
      void alertDialog(`Файл «${raw.name}» весит ${formatBytes(raw.size)}. Максимальный размер — 15 МБ.`)
      continue
    }
    const { file, thumb, w, h } = await prepareNoteFile(raw)
    const id = uid()
    addPendingUpload(id, file)
    const node = { type: 'noteAttachment', attrs: { id, name: file.name, mime: file.type, size: file.size, w: w ?? null, h: h ?? null } }
    if (ed.isDestroyed) break
    if (at !== undefined) {
      ed.chain().insertContentAt(at, node).run()
      at = undefined
    } else {
      ed.chain().focus().insertContent(node).run()
    }
    // Курсор — за картинку, чтобы следующий ввод не заменил её
    const sel = ed.state.selection
    if (sel instanceof NodeSelection) ed.view.dispatch(ed.state.tr.setSelection(Selection.near(ed.state.doc.resolve(sel.to), 1)))
    host
      .upload(file, { id, thumb, w, h })
      .then(() => finishPendingUpload(id))
      .catch((e) => {
        finishPendingUpload(id, true)
        void alertDialog(`Не удалось загрузить «${file.name}»: ${e instanceof Error ? e.message : String(e)}`)
      })
  }
}

/** Вставка картинок из буфера и перетаскиванием (для editorProps) */
export function imagePasteDrop(getEditor: () => Editor | null, getHost: () => ImageHost | undefined): NonNullable<EditorOptions['editorProps']> {
  const images = (list: FileList | undefined | null) => Array.from(list ?? []).filter((f) => isImageMime(f.type))
  return {
    handlePaste: (_view, event) => {
      const host = getHost()
      const files = images(event.clipboardData?.files)
      if (!host || files.length === 0) return false
      event.preventDefault()
      void insertImages(getEditor(), files, host)
      return true
    },
    handleDrop: (view, event, _slice, moved) => {
      const host = getHost()
      if (moved || !host) return false
      const files = images(event.dataTransfer?.files)
      if (files.length === 0) return false
      event.preventDefault()
      const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
      void insertImages(getEditor(), files, host, pos)
      return true
    },
  }
}

/** Кнопка «Фото» панели форматирования: выбор картинки с компьютера или телефона */
export function ImageButton({ editor, host }: { editor: Editor | null; host: ImageHost }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <RteButton title="Фото" onClick={() => input.current?.click()}>
        <IcoGallery size={16} />
      </RteButton>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : []
          e.currentTarget.value = ''
          if (files.length) void insertImages(editor, files, host)
        }}
      />
    </>
  )
}

/** Картинки в тексте показываются из вложений host; по клику — просмотр на весь экран */
export function InlineImagesProvider({ host, children }: { host: ImageHost; children: ReactNode }) {
  const [viewerId, setViewerId] = useState<string | null>(null)
  const viewerAtt = viewerId ? host.attachments.find((a) => a.id === viewerId) : undefined
  return (
    <NoteAttContext.Provider value={{ attachments: host.attachments, load: host.load, openImage: setViewerId, download: host.download }}>
      {children}
      {viewerAtt && <ImageViewer att={viewerAtt} load={host.load} onClose={() => setViewerId(null)} onDownload={() => host.download(viewerAtt)} />}
    </NoteAttContext.Provider>
  )
}
