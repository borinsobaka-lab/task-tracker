// Повторяющиеся задачи и встречи.

import type { Series } from '../types'
import { firstOccurrence } from '../recurrence'
import { nowISO, toDateKey, uid } from '../utils'
import { makeInstance, topUpMeetingSeries, adoptLegacyTemplate, applySeriesToTaskInstances } from './seriesSync'
import { touch } from './helpers'
import type { StoreCtx } from './context'
import type { SeriesActions } from './types'

export function seriesActions(ctx: StoreCtx): SeriesActions {
  const { engine, data, identity, visibleBoards, visibleBoardIds, cardVisible } = ctx
  return {
    series: Object.values(data.series ?? {}).filter(
      (s) => !s.deleted && visibleBoardIds.has(s.boardId),
    ),
    seriesById: (id) => data.series?.[id],
    recurringCards: () => Object.values(data.cards).filter((c) => !c.deleted && !!c.seriesId && cardVisible(c)),
    addSeries: (input) =>
      engine.update((d) => {
        const ts = nowISO()
        const sid = uid()
        if (!d.series) d.series = {}
        const s: Series = {
          id: sid,
          title: input.title.trim() || 'Регулярная задача',
          description: input.description ?? '',
          assigneeIds: [...input.assigneeIds],
          rule: input.rule,
          boardId: input.boardId ?? visibleBoards[0]?.id ?? '',
          ...(identity ? { createdBy: identity.id } : {}),
          ...(input.start ? { start: input.start, durationMin: input.durationMin ?? 60 } : {}),
          checklist: (input.checklist ?? [])
            .filter((i) => i.text.trim())
            .map((i) => ({ id: i.id, text: i.text.trim(), done: false, updatedAt: ts })),
          ...(input.priority ? { priority: input.priority } : {}),
          createdAt: ts,
          updatedAt: ts,
        }
        d.series[sid] = s
        const firstKey = firstOccurrence(toDateKey(new Date()), s.rule)
        if (firstKey) {
          const inst = makeInstance(sid, s, firstKey, ts)
          d.cards[inst.id] = inst
        }
      }),
    updateSeries: (id, input) =>
      engine.update((d) => {
        const s = d.series?.[id]
        if (!s || s.deleted) return
        const ts = nowISO()
        adoptLegacyTemplate(d, s)
        const ruleChanged = JSON.stringify(input.rule) !== JSON.stringify(s.rule)
        // Время у каждого повторения может быть своим (перенесли в календаре) —
        // переписываем его у активного экземпляра, только если время серии изменили.
        const timeChanged =
          (input.start ?? '') !== (s.start ?? '') || (!!input.start && (input.durationMin ?? 60) !== (s.durationMin ?? 60))
        s.title = input.title.trim() || s.title
        s.description = input.description ?? ''
        s.assigneeIds = [...input.assigneeIds]
        s.rule = input.rule
        if (input.boardId) s.boardId = input.boardId
        if (input.start) {
          s.start = input.start
          s.durationMin = input.durationMin ?? 60
        } else {
          delete s.start
          delete s.durationMin
        }
        if (input.checklist) {
          const prev = new Map((s.checklist ?? []).map((i) => [i.id, i]))
          s.checklist = input.checklist
            .filter((i) => i.text.trim())
            .map((i) => {
              const text = i.text.trim()
              const old = prev.get(i.id)
              return { id: i.id, text, done: false, updatedAt: old && old.text === text ? old.updatedAt : ts }
            })
        }
        if ('priority' in input) {
          if (input.priority) s.priority = input.priority
          else delete s.priority
        }
        touch(s)
        // Общие поля — во все активные экземпляры (галочки чек-листа сохраняются)
        if (s.kind !== 'meeting') applySeriesToTaskInstances(d, s)
        // Дата/время — только если поменяли правило/время серии
        const active = Object.values(d.cards).find((c) => c.seriesId === id && !c.deleted && !c.done)
        if (active && (timeChanged || ruleChanged)) {
          if (timeChanged) {
            if (s.start) {
              active.start = s.start
              active.durationMin = s.durationMin
            } else {
              delete active.start
              delete active.durationMin
            }
          }
          if (ruleChanged) {
            const k = firstOccurrence(toDateKey(new Date()), s.rule)
            if (k) active.date = k
          }
          touch(active)
        }
      }),
    deleteSeries: (id) =>
      engine.update((d) => {
        const s = d.series?.[id]
        if (!s) return
        s.deleted = true
        touch(s)
        for (const c of Object.values(d.cards)) {
          if (c.seriesId === id && !c.deleted) {
            c.deleted = true
            touch(c)
          }
        }
      }),
    // ---------- Повторяющиеся встречи ----------
    applyMeetingRecurrence: (cardId, rule) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || card.deleted) return
        const ts = nowISO()
        let s = card.seriesId ? d.series?.[card.seriesId] : undefined
        if (s && s.kind === 'meeting' && !s.deleted) {
          // Обновляем существующую серию-встречу по данным карточки + новое правило
          s.rule = rule
          s.title = card.title
          s.description = card.description
          s.assigneeIds = [...card.assigneeIds]
          if (card.meetingUrl) s.meetingUrl = card.meetingUrl
          else delete s.meetingUrl
          s.boardId = card.boardId
          if (card.start) {
            s.start = card.start
            s.durationMin = card.durationMin ?? 60
          } else {
            delete s.start
            delete s.durationMin
          }
          touch(s)
        } else {
          // Создаём новую серию-встречу из текущей карточки
          if (!d.series) d.series = {}
          const sid = uid()
          s = {
            id: sid,
            kind: 'meeting',
            title: card.title,
            description: card.description,
            assigneeIds: [...card.assigneeIds],
            rule,
            ...(card.meetingUrl ? { meetingUrl: card.meetingUrl } : {}),
            boardId: card.boardId,
            ...(card.createdBy ? { createdBy: card.createdBy } : {}),
            ...(card.start ? { start: card.start, durationMin: card.durationMin ?? 60 } : {}),
            createdAt: ts,
            updatedAt: ts,
          }
          d.series[sid] = s
          card.seriesId = sid
          touch(card)
        }
        topUpMeetingSeries(d, s)
      }),
    stopMeetingRecurrence: (cardId) =>
      engine.update((d) => {
        const card = d.cards[cardId]
        if (!card || !card.seriesId) return
        const sid = card.seriesId
        const s = d.series?.[sid]
        if (s) {
          s.deleted = true
          touch(s)
        }
        // Удаляем будущие экземпляры этой серии, текущую карточку оставляем разовой
        const today = toDateKey(new Date())
        for (const c of Object.values(d.cards)) {
          if (c.seriesId === sid && c.id !== cardId && !c.deleted && (c.date ?? '') >= today) {
            c.deleted = true
            touch(c)
          }
        }
        delete card.seriesId
        touch(card)
      }),
    topUpMeetings: () =>
      engine.update((d) => {
        if (!d.series) return
        for (const s of Object.values(d.series)) topUpMeetingSeries(d, s)
      }),
  }
}
