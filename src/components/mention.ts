// @-упоминания участников в комментариях: набираете «@» — всплывает список
// участников. В Markdown упоминание — [@Имя](mention:<id>);
// по нему упомянутому приходит уведомление (см. notifications.ts).

import { MarkdownMention as Mention } from './markdownKit'
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion'
import type { Member } from '../types'

interface Item {
  id: string
  label: string
  color: string
}

/** Расширение упоминаний; getMembers читается при каждом наборе «@» */
export function mentionExtension(getMembers: () => Member[]) {
  return Mention.configure({
    HTMLAttributes: { class: 'mention' },
    renderText: ({ node }) => `@${node.attrs.label ?? node.attrs.id}`,
    suggestion: {
      char: '@',
      items: ({ query }): Item[] => {
        const q = query.trim().toLowerCase()
        return getMembers()
          .filter((m) => !q || m.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || m.name.toLowerCase().startsWith(q))
          .slice(0, 8)
          .map((m) => ({ id: m.id, label: m.name, color: m.color }))
      },
      render: () => {
        let el: HTMLDivElement | null = null
        let props: SuggestionProps<Item> | null = null
        let index = 0

        const draw = () => {
          if (!el || !props) return
          el.replaceChildren()
          if (props.items.length === 0) {
            const empty = document.createElement('div')
            empty.className = 'mention-empty'
            empty.textContent = 'Нет такого участника'
            el.appendChild(empty)
          }
          props.items.forEach((it, i) => {
            const b = document.createElement('button')
            b.type = 'button'
            b.className = 'mention-item' + (i === index ? ' active' : '')
            const dot = document.createElement('span')
            dot.className = 'mention-dot'
            dot.style.background = it.color
            dot.textContent = it.label.charAt(0).toUpperCase()
            const name = document.createElement('span')
            name.textContent = it.label
            b.append(dot, name)
            b.addEventListener('mousedown', (e) => {
              e.preventDefault()
              props?.command({ id: it.id, label: it.label })
            })
            el!.appendChild(b)
          })
          const r = props.clientRect?.()
          if (r) {
            const w = 220
            el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`
            const below = r.bottom + 6
            const h = el.offsetHeight || 200
            el.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`
          }
        }

        return {
          onStart: (p) => {
            props = p
            index = 0
            el = document.createElement('div')
            el.className = 'popover mention-pop'
            el.setAttribute('role', 'listbox')
            document.body.appendChild(el)
            draw()
          },
          onUpdate: (p) => {
            props = p
            index = Math.min(index, Math.max(0, p.items.length - 1))
            draw()
          },
          onKeyDown: ({ event }: SuggestionKeyDownProps) => {
            if (!props) return false
            const n = props.items.length
            if (event.key === 'ArrowDown' && n) {
              index = (index + 1) % n
              draw()
              return true
            }
            if (event.key === 'ArrowUp' && n) {
              index = (index - 1 + n) % n
              draw()
              return true
            }
            if ((event.key === 'Enter' || event.key === 'Tab') && n) {
              const it = props.items[index]
              props.command({ id: it.id, label: it.label })
              return true
            }
            if (event.key === 'Escape') {
              // Закрываем только подсказки, не окно с редактором
              event.stopPropagation()
              el?.remove()
              el = null
              return true
            }
            return false
          },
          onExit: () => {
            el?.remove()
            el = null
            props = null
          },
        }
      },
    },
  })
}
