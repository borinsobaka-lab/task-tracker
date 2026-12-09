// Вкладка «Автоматизация» в настройках доски: правила, по которым задачи других
// досок появляются на этой доске зеркалами. Логика применения — src/automation.ts.

import { useBoard } from '../store'
import type { AutomationRule, CustomBoard, ID } from '../types'
import { DONE_STAGE } from '../types'
import { stageKey } from '../automation'
import { uid } from '../utils'
import { IcoArrowRight, IcoCheck, IcoPlus, IcoTrash, IcoX } from '../icons'
import { BoardAvatar } from './Avatar'
import { Button, FieldLabel, IconButton } from '../ui'

const DONE_LABEL = '✓ Задача отмечена выполненной'

/** Названия этапов досок-источников (без повторов, без учёта регистра) */
function sourceStages(titlesOf: (boardId: ID) => string[], boardIds: ID[]): string[] {
  const seen = new Map<string, string>()
  for (const id of boardIds) for (const t of titlesOf(id)) if (!seen.has(stageKey(t))) seen.set(stageKey(t), t)
  return [...seen.values()]
}

export function AutomationEditor({
  board,
  rules,
  onChange,
}: {
  board: CustomBoard
  rules: AutomationRule[]
  onChange: (rules: AutomationRule[]) => void
}) {
  const store = useBoard()
  const others = store.boards.filter((b) => b.id !== board.id)
  const ownStages = store.columnsOf(board.id)
  const titlesOf = (id: ID) => store.columnsOf(id).map((c) => c.title)
  const sourcesOf = (r: AutomationRule) => (r.sourceBoardIds.length ? r.sourceBoardIds : others.map((b) => b.id))

  const update = (id: ID, patch: Partial<AutomationRule>) =>
    onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  const addRule = () => {
    // По умолчанию — свои задачи со всех досок; этапы с одинаковыми названиями сопоставлены сразу
    const titles = sourceStages(titlesOf, others.map((b) => b.id))
    const stages = titles
      .map((t) => ({ from: t, to: ownStages.find((c) => stageKey(c.title) === stageKey(t))?.id }))
      .filter((s): s is { from: string; to: ID } => !!s.to)
    onChange([
      ...rules,
      {
        id: uid(),
        enabled: true,
        sourceBoardIds: [],
        assigneeId: store.identity?.id ?? store.members[0]?.id ?? '',
        stages: stages.length ? stages : [{ from: titles[0] ?? '', to: ownStages[0]?.id ?? '' }],
        onUnmatch: 'remove',
      },
    ])
  }

  return (
    <div className="auto">
      <p className="muted board-editor-hint">
        Задачи других досок, где ответственный — выбранный участник, появятся на этой доске
        зеркалами в нужном этапе. Зеркало — та же задача: правки видны на обеих досках.
        Обратные соответствия задают, куда переезжает исходная задача, когда зеркало
        переносят по этапам этой доски.
      </p>

      {rules.map((r, n) => {
        const stageOptions = sourceStages(titlesOf, sourcesOf(r))
        const toggleSource = (id: ID) => {
          const cur = r.sourceBoardIds
          update(r.id, { sourceBoardIds: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] })
        }
        const setStage = (i: number, patch: Partial<{ from: string; to: ID }>) =>
          update(r.id, { stages: r.stages.map((s, k) => (k === i ? { ...s, ...patch } : s)) })
        const back = r.back ?? []
        const setBack = (i: number, patch: Partial<{ from: ID; to: string }>) =>
          update(r.id, { back: back.map((s, k) => (k === i ? { ...s, ...patch } : s)) })
        return (
          <section key={r.id} className={'auto-rule' + (r.enabled ? '' : ' off')} aria-label={`Правило ${n + 1}`}>
            <div className="auto-rule-head">
              <label className="auto-rule-toggle">
                <input type="checkbox" checked={r.enabled} onChange={(e) => update(r.id, { enabled: e.target.checked })} />
                <span>Правило {n + 1}</span>
              </label>
              <IconButton
                icon={IcoTrash}
                size={16}
                label="Удалить правило"
                onClick={() => confirm('Удалить правило? Зеркала, созданные им, пропадут.') && onChange(rules.filter((x) => x.id !== r.id))}
              />
            </div>

            <FieldLabel>Задачи с досок</FieldLabel>
            <div className="rec-members">
              <button
                type="button"
                className={'rec-member' + (r.sourceBoardIds.length === 0 ? ' on' : '')}
                aria-pressed={r.sourceBoardIds.length === 0}
                onClick={() => update(r.id, { sourceBoardIds: [] })}
              >
                Все доски
                {r.sourceBoardIds.length === 0 && <span className="rec-member-check"><IcoCheck size={15} /></span>}
              </button>
              {others.map((b) => {
                const on = r.sourceBoardIds.includes(b.id)
                return (
                  <button key={b.id} type="button" className={'rec-member' + (on ? ' on' : '')} aria-pressed={on} onClick={() => toggleSource(b.id)}>
                    <BoardAvatar board={b} size="sm" />
                    {b.name}
                    {on && <span className="rec-member-check"><IcoCheck size={15} /></span>}
                  </button>
                )
              })}
            </div>

            <FieldLabel>Где ответственный</FieldLabel>
            <select className="input auto-select" value={r.assigneeId} onChange={(e) => update(r.id, { assigneeId: e.target.value })} aria-label="Ответственный">
              {store.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.id === store.identity?.id ? ' (я)' : ''}
                </option>
              ))}
            </select>

            <FieldLabel>Соответствие этапов</FieldLabel>
            <div className="auto-stages">
              <div className="auto-stage-head muted">
                <span>Задача в этапе (на исходной доске)</span>
                <span />
                <span>Зеркало в этапе «{board.name}»</span>
              </div>
              {r.stages.map((s, i) => {
                const options = s.from && s.from !== DONE_STAGE && !stageOptions.some((t) => stageKey(t) === stageKey(s.from)) ? [s.from, ...stageOptions] : stageOptions
                return (
                  <div key={i} className="auto-stage-row">
                    <select className="input auto-select" value={s.from} onChange={(e) => setStage(i, { from: e.target.value })} aria-label="Этап исходной доски">
                      {!s.from && <option value="">— выберите —</option>}
                      {options.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                      <option value={DONE_STAGE}>{DONE_LABEL}</option>
                    </select>
                    <span className="auto-arrow" aria-hidden><IcoArrowRight size={16} /></span>
                    <select className="input auto-select" value={s.to} onChange={(e) => setStage(i, { to: e.target.value })} aria-label="Этап этой доски">
                      {!ownStages.some((c) => c.id === s.to) && <option value="">— выберите —</option>}
                      {ownStages.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                    <IconButton icon={IcoX} size={16} label="Убрать соответствие" onClick={() => update(r.id, { stages: r.stages.filter((_, k) => k !== i) })} />
                  </div>
                )
              })}
              <Button
                variant="ghost"
                size="sm"
                icon={IcoPlus}
                className="auto-add-stage"
                onClick={() => update(r.id, { stages: [...r.stages, { from: stageOptions[0] ?? '', to: ownStages[0]?.id ?? '' }] })}
              >
                Добавить соответствие
              </Button>
            </div>

            <FieldLabel>Обратно: зеркало перенесли на этой доске</FieldLabel>
            <div className="auto-stages">
              {back.length > 0 && (
                <div className="auto-stage-head muted">
                  <span>Зеркало в этапе «{board.name}»</span>
                  <span />
                  <span>Задача на исходной доске в этап</span>
                </div>
              )}
              {back.map((s, i) => {
                const options = s.to && !stageOptions.some((t) => stageKey(t) === stageKey(s.to)) ? [s.to, ...stageOptions] : stageOptions
                return (
                  <div key={i} className="auto-stage-row">
                    <select className="input auto-select" value={s.from} onChange={(e) => setBack(i, { from: e.target.value })} aria-label="Этап зеркала">
                      {!ownStages.some((c) => c.id === s.from) && <option value="">— выберите —</option>}
                      {ownStages.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                    <span className="auto-arrow" aria-hidden><IcoArrowRight size={16} /></span>
                    <select className="input auto-select" value={s.to} onChange={(e) => setBack(i, { to: e.target.value })} aria-label="Этап задачи на исходной доске">
                      {!s.to && <option value="">— выберите —</option>}
                      {options.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    <IconButton icon={IcoX} size={16} label="Убрать обратное соответствие" onClick={() => update(r.id, { back: back.filter((_, k) => k !== i) })} />
                  </div>
                )
              })}
              <Button
                variant="ghost"
                size="sm"
                icon={IcoPlus}
                className="auto-add-stage"
                onClick={() => update(r.id, { back: [...back, { from: ownStages[0]?.id ?? '', to: stageOptions[0] ?? '' }] })}
              >
                Добавить обратное соответствие
              </Button>
            </div>
            <p className="muted board-editor-hint">
              Без обратного соответствия исходная задача остаётся на месте; только перенос зеркала
              в «Готово» отмечает её выполненной и ставит в «Готово» исходной доски.
            </p>

            <FieldLabel>Если задача больше не подходит</FieldLabel>
            <select
              className="input auto-select"
              value={r.onUnmatch}
              onChange={(e) => update(r.id, { onUnmatch: e.target.value as AutomationRule['onUnmatch'] })}
              aria-label="Если задача больше не подходит"
            >
              <option value="remove">Убрать зеркало с доски</option>
              <option value="keep">Оставить зеркало, где лежит</option>
            </select>
            <p className="muted board-editor-hint">Не подходит — сняли ответственного или задача ушла в этап без соответствия.</p>
          </section>
        )
      })}

      {others.length === 0 ? (
        <p className="muted board-editor-hint">Других досок пока нет — правилам не из чего брать задачи.</p>
      ) : (
        <Button icon={IcoPlus} onClick={addRule}>
          Добавить правило
        </Button>
      )}
    </div>
  )
}
