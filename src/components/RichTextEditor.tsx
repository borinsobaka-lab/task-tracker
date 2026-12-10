// Редактор описания на TipTap v2: тулбар с базовым форматированием,
// onChange с debounce 700 мс и аккуратная синхронизация внешнего value
// (содержимое не перезаписывается, пока пользователь печатает).

import { IcoChecklist, IcoBold, IcoBullets, IcoClearFormat, IcoCode, IcoCodeBlock, IcoHr, IcoHeading, IcoItalic, IcoLink, IcoNumbers, IcoQuote, IcoStrike } from '../icons'
import { useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { ChainedCommands, Editor, EditorOptions, Extensions } from '@tiptap/core'
import { editorMarkdown, markdownExtension, richTextExtensions, taskListExtensions, toMarkdownValue } from './markdownKit'
import { NoteAttachment, TrailingParagraph } from './NoteAttachmentNode'
import { ImageButton, imagePasteDrop, InlineImagesProvider } from './inlineImages'
import type { ImageHost } from './inlineImages'
import './card/card.css'
import { promptDialog } from '../ui'

export { richTextExtensions } from './markdownKit'

const CHANGE_DEBOUNCE_MS = 700

export function RichTextEditor({
  value,
  onChange,
  placeholder,
  images,
}: {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  /** Фото в тексте: куда грузить и откуда показывать (вложения задачи) */
  images?: ImageHost
}) {
  // Описание хранится в Markdown; старый HTML переводится при открытии
  const md = useMemo(() => toMarkdownValue(value), [value])
  const imagesRef = useRef(images)
  imagesRef.current = images
  const editorRef = useRef<Editor | null>(null)
  const editor = useSyncedEditor({
    value: md,
    onChange,
    serialize: editorMarkdown,
    extensions: [...richTextExtensions(placeholder), ...taskListExtensions, NoteAttachment, TrailingParagraph, markdownExtension()],
    editorProps: imagePasteDrop(() => editorRef.current, () => imagesRef.current),
  })
  editorRef.current = editor
  const body = (
    <div className="rte">
      <EditorToolbar
        editor={editor}
        leading={
          <>
            <RteButton title="Чек-лист" active={!!editor?.isActive('taskList')} onClick={() => editor?.chain().focus().toggleTaskList().run()}>
              <IcoChecklist size={16} />
            </RteButton>
            {images && <ImageButton editor={editor} host={images} />}
            <span className="rte-sep" />
          </>
        }
      />
      <EditorContent editor={editor} />
    </div>
  )
  return images ? <InlineImagesProvider host={images}>{body}</InlineImagesProvider> : body
}

/**
 * Редактор TipTap, связанный с внешним значением: onChange с debounce, досылка
 * изменений при потере фокуса и размонтировании, аккуратное применение внешних
 * правок (пришедших по синхронизации). Общий для описания задачи и заметок.
 * extensions и editorProps читаются один раз — при создании редактора.
 */
export function useSyncedEditor({
  value,
  onChange,
  extensions,
  editorProps,
  className = 'rte-content',
  onLocalUpdate,
  serialize = (ed) => ed.getHTML(),
}: {
  value: string
  onChange: (html: string) => void
  extensions: Extensions
  editorProps?: EditorOptions['editorProps']
  className?: string
  /** Каждое изменение текста (без debounce) — например, чтобы помнить свежий HTML */
  onLocalUpdate?: (html: string) => void
  /** Во что сохранять текст: по умолчанию HTML (заметки — Markdown) */
  serialize?: (ed: Editor) => string
}): Editor | null {
  const serializeRef = useRef(serialize)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onLocalUpdateRef = useRef(onLocalUpdate)
  onLocalUpdateRef.current = onLocalUpdate

  // Последний HTML, порождённый самим редактором, — чтобы отличать
  // «своё» значение (round-trip через store) от внешних изменений.
  const localHtmlRef = useRef(value)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef = useRef<string | null>(null)

  // Использует только ref'ы, поэтому её можно безопасно захватывать в замыканиях
  const flush = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (pendingRef.current !== null) {
      const html = pendingRef.current
      pendingRef.current = null
      onChangeRef.current(html)
    }
  }

  const editor = useEditor({
    extensions,
    content: value,
    editorProps: {
      ...editorProps,
      attributes: { class: className },
    },
    onUpdate: ({ editor: ed }) => {
      const html = serializeRef.current(ed)
      localHtmlRef.current = html
      pendingRef.current = html
      onLocalUpdateRef.current?.(html)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(flush, CHANGE_DEBOUNCE_MS)
    },
    onBlur: () => flush(),
  })

  // Внешние изменения value (например, пришли по синхронизации):
  // применяем, только если редактор не в фокусе и это не наш же HTML.
  useEffect(() => {
    if (!editor || editor.isDestroyed || editor.isFocused) return
    if (value === localHtmlRef.current) return
    if (value === serializeRef.current(editor)) {
      localHtmlRef.current = value
      return
    }
    editor.commands.setContent(value || '', false)
    localHtmlRef.current = value
  }, [value, editor])

  // При размонтировании досылаем несохранённые изменения
  useEffect(() => {
    return () => flush()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return editor
}

/** Тулбар форматирования — переиспользуется в описании и в комментариях. */
export function EditorToolbar({
  editor,
  compact,
  leading,
  children,
}: {
  editor: Editor | null
  /** Короткий набор (для узкой панели над клавиатурой на телефоне) — без «убрать форматирование» */
  compact?: boolean
  /** Дополнительные кнопки в начале панели */
  leading?: ReactNode
  /** Дополнительные кнопки в конце панели */
  children?: ReactNode
}) {
  const run = (fn: (chain: ChainedCommands) => ChainedCommands) => {
    if (editor) fn(editor.chain().focus()).run()
  }

  const active = (name: string, attrs?: Record<string, unknown>) => !!editor?.isActive(name, attrs)

  const editLink = async () => {
    if (!editor) return
    const prev = (editor.getAttributes('link').href as string | undefined) ?? ''
    const input = await promptDialog({
      title: prev ? 'Изменить ссылку' : 'Добавить ссылку',
      text: 'Пустое поле убирает ссылку.',
      label: 'Адрес ссылки',
      type: 'url',
      defaultValue: prev || 'https://',
      confirmLabel: 'Сохранить',
    })
    if (input === null) {
      editor.commands.focus()
      return
    }
    const url = input.trim()
    if (!url || url === 'https://') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      return
    }
    const href = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
  }

  return (
    <div className="rte-toolbar" role="toolbar" aria-label="Форматирование">
      {leading}
      <RteButton title="Полужирный" active={active('bold')} onClick={() => run((c) => c.toggleBold())}>
        <IcoBold />
      </RteButton>
      <RteButton title="Курсив" active={active('italic')} onClick={() => run((c) => c.toggleItalic())}>
        <IcoItalic />
      </RteButton>
      <RteButton title="Зачёркнутый" active={active('strike')} onClick={() => run((c) => c.toggleStrike())}>
        <IcoStrike />
      </RteButton>
      <RteButton title="Код" active={active('code')} onClick={() => run((c) => c.toggleCode())}>
        <IcoCode />
      </RteButton>
      <span className="rte-sep" />
      <RteButton
        title="Заголовок"
        active={active('heading', { level: 2 })}
        onClick={() => run((c) => c.toggleHeading({ level: 2 }))}
      >
        <IcoHeading />
      </RteButton>
      <span className="rte-sep" />
      <RteButton
        title="Маркированный список"
        active={active('bulletList')}
        onClick={() => run((c) => c.toggleBulletList())}
      >
        <IcoBullets />
      </RteButton>
      <RteButton
        title="Нумерованный список"
        active={active('orderedList')}
        onClick={() => run((c) => c.toggleOrderedList())}
      >
        <IcoNumbers />
      </RteButton>
      <RteButton title="Цитата" active={active('blockquote')} onClick={() => run((c) => c.toggleBlockquote())}>
        <IcoQuote />
      </RteButton>
      <RteButton title="Блок кода" active={active('codeBlock')} onClick={() => run((c) => c.toggleCodeBlock())}>
        <IcoCodeBlock />
      </RteButton>
      <RteButton title="Разделитель" onClick={() => run((c) => c.setHorizontalRule())}>
        <IcoHr />
      </RteButton>
      <span className="rte-sep" />
      <RteButton title="Ссылка" active={active('link')} onClick={editLink}>
        <IcoLink size={16} />
      </RteButton>
      {!compact && (
        <RteButton title="Убрать форматирование" onClick={() => run((c) => c.clearNodes().unsetAllMarks())}>
          <IcoClearFormat />
        </RteButton>
      )}
      {children}
    </div>
  )
}

export function RteButton({
  title,
  active,
  onClick,
  children,
}: {
  title: string
  active?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={'rte-btn' + (active ? ' active' : '')}
      title={title}
      aria-pressed={active ?? false}
      // preventDefault на mousedown — чтобы кнопка не отбирала фокус у редактора
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

