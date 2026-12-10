// Вложения задачи: загрузка (кнопкой и перетаскиванием на окно), список,
// просмотр картинок, скачивание и удаление

import { useCallback, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent, HTMLAttributes, RefObject } from 'react'
import { useBoard } from '../../store'
import type { Attachment, Card } from '../../types'
import { fmtDayMonth, formatBytes } from '../../utils'
import { IcoClose, IcoFile, IcoGallery, IcoPaperclip } from '../../icons'
import { isImageMime } from '../../notes'
import { Button, FieldLabel, IconButton, alertDialog, confirmDialog } from '../../ui'
import { ImageViewer } from '../ImageViewer'
import { errMsg, MAX_FILE_SIZE } from './cardUtils'

export type Upload = { key: number; name: string }

/** Загрузка файлов в карточку: все выбранные сразу видны как «загрузка…», грузятся по одному */
export function useAttachmentUploads(card: Card) {
  const store = useBoard()
  const [uploads, setUploads] = useState<Upload[]>([])
  const uploadKey = useRef(0)

  const upload = async (files: File[]) => {
    const tooBig = files.filter((f) => f.size > MAX_FILE_SIZE)
    if (tooBig.length) {
      void alertDialog(tooBig.map((f) => `Файл «${f.name}» весит ${formatBytes(f.size)}.`).join('\n') + '\nМаксимальный размер — 15 МБ.')
    }
    const queue = files.filter((f) => f.size <= MAX_FILE_SIZE).map((file) => ({ key: ++uploadKey.current, file }))
    if (!queue.length) return
    setUploads((u) => [...u, ...queue.map(({ key, file }) => ({ key, name: file.name }))])
    const failed: string[] = []
    for (const { key, file } of queue) {
      try {
        await store.uploadAttachment(card.id, file)
      } catch (e) {
        failed.push(`«${file.name}»: ${errMsg(e)}`)
      } finally {
        setUploads((u) => u.filter((x) => x.key !== key))
      }
    }
    if (failed.length) void alertDialog(`Не удалось загрузить ${failed.length > 1 ? 'файлы' : 'файл'}:\n${failed.join('\n')}`)
  }

  return { uploads, upload }
}

/** Перетаскивание файлов на окно: подсветка и обработчики для корневого элемента */
export function useFileDrop(enabled: boolean, onFiles: (files: File[]) => void) {
  const [dragActive, setDragActive] = useState(false)
  const depth = useRef(0)
  const hasFiles = (e: ReactDragEvent) => enabled && Array.from(e.dataTransfer.types).includes('Files')

  const dropProps: HTMLAttributes<HTMLDivElement> = {
    onDragEnter: (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current++
      setDragActive(true)
    },
    onDragOver: (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (e) => {
      if (!hasFiles(e)) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragActive(false)
    },
    onDrop: (e) => {
      if (!hasFiles(e)) return
      depth.current = 0
      setDragActive(false)
      if (e.defaultPrevented) return // файл уже вставлен в текст (фото в описании или комментарии)
      e.preventDefault()
      depth.current = 0
      setDragActive(false)
      const files = Array.from(e.dataTransfer.files)
      if (files.length) onFiles(files)
    },
  }
  return { dragActive, dropProps }
}

export function AttachmentsSection({
  card,
  uploads,
  onFiles,
  fileInputRef,
}: {
  card: Card
  uploads: Upload[]
  onFiles: (files: File[]) => void
  /** Скрытое поле выбора файлов — его открывает и кнопка «Вложение» в шапке */
  fileInputRef: RefObject<HTMLInputElement>
}) {
  const store = useBoard()
  const [viewerId, setViewerId] = useState<string | null>(null)
  const viewerAtt = viewerId ? card.attachments.find((a) => a.id === viewerId) : undefined
  const closeViewer = useCallback(() => setViewerId(null), [])

  const remove = async (att: Attachment): Promise<boolean> => {
    if (!(await confirmDialog({ title: `Удалить вложение «${att.name}»?`, confirmLabel: 'Удалить', danger: true }))) return false
    store.removeAttachment(card.id, att.id).catch((e) => alertDialog(`Не удалось удалить вложение: ${errMsg(e)}`))
    return true
  }
  const download = (att: Attachment) => {
    store.downloadAttachment(att).catch((e) => alertDialog(`Не удалось скачать файл: ${errMsg(e)}`))
  }
  // Картинка открывается в просмотрщике прямо в приложении, остальные файлы — скачиваются
  const open = (att: Attachment) => {
    if (isImageMime(att.mime)) setViewerId(att.id)
    else download(att)
  }

  return (
    <section className="cm-section">
      <div className="cm-att-head">
        <FieldLabel icon={IcoPaperclip}>Вложения</FieldLabel>
        <Button size="sm" onClick={() => fileInputRef.current?.click()}>
          Прикрепить файл
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : []
            e.currentTarget.value = ''
            if (files.length) onFiles(files)
          }}
        />
      </div>
      <div className="cm-att-list">
        {uploads.map((u) => (
          <div className="cm-att cm-att-uploading" key={`up-${u.key}`}>
            <span className="spinner" />
            <span className="cm-att-name-plain">{u.name}</span>
            <span className="muted">загрузка…</span>
          </div>
        ))}
        {card.attachments.map((att) => (
          <div className="cm-att" key={att.id}>
            <span className="cm-att-icon" aria-hidden="true">
              {isImageMime(att.mime) ? <IcoGallery size={18} /> : <IcoFile size={18} />}
            </span>
            <button type="button" className="cm-att-name" title={isImageMime(att.mime) ? 'Открыть' : 'Скачать'} onClick={() => open(att)}>
              {att.name}
            </button>
            <span className="cm-att-meta muted">
              {formatBytes(att.size)} · {fmtDayMonth(new Date(att.uploadedAt))}
            </span>
            <IconButton icon={IcoClose} size={16} label="Удалить вложение" className="cm-att-del" onClick={() => void remove(att)} />
          </div>
        ))}
        {uploads.length === 0 && card.attachments.length === 0 && (
          <div className="muted cm-att-empty">Файлов нет — перетащите их сюда или нажмите «Прикрепить файл»</div>
        )}
      </div>
      {viewerAtt && (
        <ImageViewer
          att={viewerAtt}
          load={store.attachmentBlob}
          onClose={closeViewer}
          onDownload={() => download(viewerAtt)}
          onRemove={() => void remove(viewerAtt).then((ok) => ok && closeViewer())}
          removeLabel="Удалить"
        />
      )}
    </section>
  )
}
