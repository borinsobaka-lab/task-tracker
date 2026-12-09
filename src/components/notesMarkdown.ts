// Заметки хранятся только в Markdown (GFM: заголовки, жирный, курсив, зачёркнутый,
// код, списки, чек-листы, цитаты, ссылки, разделитель). Вложение в тексте —
// картинка Markdown со ссылкой на файл: ![имя](att:<id>).

import { Editor } from '@tiptap/core'
import type { Extensions } from '@tiptap/core'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { Markdown } from 'tiptap-markdown'
import type { MarkdownStorage } from 'tiptap-markdown'
import { richTextExtensions } from './RichTextEditor'
import { NoteAttachment, TrailingParagraph } from './NoteAttachmentNode'

/** Расширения редактора заметки. html: false — сырой HTML в тексте не поддерживается. */
export function noteExtensions(placeholder?: string, html = false): Extensions {
  return [
    ...richTextExtensions(placeholder, { underline: false }),
    TaskList,
    TaskItem.configure({ nested: true }),
    NoteAttachment,
    TrailingParagraph,
    Markdown.configure({ html, tightLists: true, bulletListMarker: '-', linkify: true, breaks: false, transformPastedText: true }),
  ]
}

export function editorMarkdown(ed: Editor): string {
  return (ed.storage.markdown as MarkdownStorage).getMarkdown()
}

/** Перевод старой заметки (HTML) в Markdown — тем же редактором, без показа */
export function htmlToMarkdown(html: string): string {
  if (!html.trim()) return ''
  const ed = new Editor({ extensions: noteExtensions(undefined, true), content: html })
  try {
    return editorMarkdown(ed)
  } finally {
    ed.destroy()
  }
}
