// Заметки: тот же Markdown-редактор, плюс вложения в тексте — ![имя](att:<id>).

import type { Extensions } from '@tiptap/core'
import { NoteAttachment, TrailingParagraph } from './NoteAttachmentNode'
import { htmlToMarkdown as convert, markdownExtension, richTextExtensions, taskListExtensions } from './markdownKit'

export { editorMarkdown } from './markdownKit'

export function noteExtensions(placeholder?: string): Extensions {
  return [...richTextExtensions(placeholder), ...taskListExtensions, NoteAttachment, TrailingParagraph, markdownExtension()]
}

/** Перевод старого описания или комментария (HTML) в Markdown */
export function textHtmlToMarkdown(html: string): string {
  return convert(html)
}

/** Перевод старой заметки (HTML) в Markdown */
export function htmlToMarkdown(html: string): string {
  return convert(html, [NoteAttachment])
}
