// Раздел «Фокус»: таймер-помидор (или секундомер) на одной задаче, план на
// сегодня и статистика. Слева — что делать, по центру — таймер, справа — итоги.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { useBoard, useViewActive } from '../store'
import type { Card, FocusSession, ID } from '../types'
import { fmtDayMonth, parseDateKey, toDateKey } from '../utils'
import { searchAll } from '../search'
import { hasOpenLayer } from '../ui/layers'
import { Button, IconButton, Modal, ModalHeader, Switch, confirmDialog } from '../ui'
import { KbdHint } from '../hotkeys'
import { BoardInitial } from '../components/Avatar'
import {
  IcoCheck,
  IcoCoffee,
  IcoFlame,
  IcoInfo,
  IcoMinus,
  IcoPause,
  IcoPlay,
  IcoPlus,
  IcoSearch,
  IcoSettings,
  IcoSkip,
  IcoStop,
  IcoTomato,
  IcoTrash,
  IcoX,
} from '../icons'
import {
  addDistraction,
  elapsedMs,
  fmtClock,
  pauseFocus,
  remainingMs,
  resolveSettings,
  resumeFocus,
  setFocusCard,
  setFocusMode,
  startBreak,
  startWork,
  stopFocus,
  useFocus,
  useNow,
} from './timer'
import type { ResolvedSettings } from './timer'
import { dayWord, fmtMinutes, focusStats, pomoWord } from './stats'
import './focus.css'

const LS_GUIDE = 'tt.focusGuide'
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })

export function FocusView({ onOpenCard, inboxBoardId }: { onOpenCard: (id: ID) => void; inboxBoardId: ID }) {
  const store = useBoard()
  const active = useViewActive()
  const focus = useFocus()
  const me = store.identity
  const set = useMemo(() => resolveSettings(me?.focus), [me?.focus])
  const run = focus.run
  const now = useNow(active && !!run && !run.pausedAt)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(() => localStorage.getItem(LS_GUIDE) !== '0')
  const toggleGuide = (open: boolean) => {
    localStorage.setItem(LS_GUIDE, open ? '1' : '0')
    setGuideOpen(open)
  }

  const working = run?.phase === 'work'
  const onBreak = run?.phase === 'break'
  const cardId = working ? run.cardId : focus.cardId
  const card = cardId ? store.card(cardId) : undefined

  const stats = useMemo(() => focusStats(store.focusSessions, (id) => store.card(id)?.title.trim(), new Date()), [store])

  // Главное действие — кнопка под таймером и клавиша «Пробел»
  const primary = () => {
    if (run?.pausedAt) resumeFocus()
    else if (working) pauseFocus()
    else if (onBreak) stopFocus()
    else if (focus.next === 'break') startBreak(set)
    else startWork(set)
  }
  const primaryRef = useRef(primary)
  primaryRef.current = primary
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || hasOpenLayer()) return
      const t = e.target
      if (t instanceof HTMLElement) {
        // В поле ввода пробел — это пробел
        if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
        if (/^(BUTTON|A)$/.test(t.tagName)) {
          // Кнопки вне раздела (шапка, меню) пробел нажимает как обычно; внутри раздела
          // пробел — всегда таймер: снимаем фокус, чтобы кнопка не нажалась заодно
          if (!t.closest('.fx-root')) return
          t.blur()
        }
      }
      e.preventDefault()
      primaryRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active])

  const finishEarly = async () => {
    if (!run || run.phase !== 'work') return
    const min = Math.round(elapsedMs(run) / 60_000)
    if (run.mode === 'pomo' && min >= 1) {
      const ok = await confirmDialog({
        title: 'Завершить раньше?',
        text: `Время (${fmtMinutes(min)}) запишется, но помидор в счёт не пойдёт — он засчитывается, только если досидеть до сигнала.`,
        confirmLabel: 'Завершить',
      })
      if (!ok) return
    }
    stopFocus()
  }

  const patchSettings = (p: Partial<ResolvedSettings>) => me && store.updateMember(me.id, { focus: { ...me.focus, ...p } })

  // Кольцо: у помидора и перерыва убывает, у секундомера — круг за час
  const total = run?.duration ?? 0
  const elapsed = run ? elapsedMs(run, now) : 0
  const frac = run ? (total ? 1 - elapsed / total : (elapsed % 3_600_000) / 3_600_000) : 1
  const clock = run ? (total ? fmtClock(remainingMs(run, now)) : fmtClock(elapsed)) : focus.next === 'break' ? fmtClock(set.short * 60_000) : focus.mode === 'pomo' ? fmtClock(set.work * 60_000) : '00:00'
  const phaseLabel = run?.pausedAt
    ? 'Пауза'
    : working
      ? run.mode === 'pomo'
        ? 'Фокус'
        : 'Секундомер'
      : onBreak
        ? run.long
          ? 'Длинный перерыв'
          : 'Перерыв'
        : focus.next === 'break'
          ? 'Помидор готов — время перерыва'
          : focus.next === 'work'
            ? 'Перерыв окончен'
            : 'Готовы начать?'
  const tone = onBreak || (!run && focus.next === 'break') ? 'break' : 'work'
  const inRound = focus.round % set.every
  const toLong = set.every - inRound

  return (
    <div className={`fx-root tone-${tone}` + (run && !run.pausedAt ? ' running' : '')}>
      <div className="fx-grid">
        <TaskPicker selectedId={cardId} running={!!working} onPick={(id) => setFocusCard(id)} onStart={(id) => startWork(set, id)} />

        <section className="fx-center" aria-label="Таймер">
          <div className="fx-toolbar">
            <div className="fx-modes" role="tablist" aria-label="Режим таймера">
              {(['pomo', 'free'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={focus.mode === m}
                  className={'fx-mode' + (focus.mode === m ? ' active' : '')}
                  disabled={!!run}
                  title={run ? 'Режим меняется, когда таймер остановлен' : m === 'pomo' ? 'Обратный отсчёт и перерывы' : 'Без ограничения: остановите сами'}
                  onClick={() => setFocusMode(m)}
                >
                  {m === 'pomo' ? 'Помидор' : 'Секундомер'}
                </button>
              ))}
            </div>
            <span className="fx-toolbar-end">
              <IconButton icon={IcoInfo} label="Как это работает" className={guideOpen ? 'active' : ''} onClick={() => toggleGuide(!guideOpen)} />
              <IconButton icon={IcoSettings} label="Настройки таймера" onClick={() => setSettingsOpen(true)} />
            </span>
          </div>

          <div className="fx-ring-wrap">
            <Ring frac={frac} />
            <div className="fx-ring-in">
              <div className="fx-phase">
                {onBreak && <IcoCoffee size={16} />}
                {phaseLabel}
              </div>
              <div className="fx-clock" role="timer" aria-live="off">
                {clock}
              </div>
              {focus.mode === 'pomo' && (
                <div className="fx-round" title={`Длинный перерыв — после каждого ${set.every}-го помидора`}>
                  {Array.from({ length: set.every }, (_, i) => (
                    <IcoTomato key={i} size={16} muted={i >= inRound && !(inRound === 0 && focus.round > 0 && onBreak)} />
                  ))}
                </div>
              )}
            </div>
          </div>

          {!run && focus.mode === 'pomo' && focus.next !== 'break' && (
            <div className="fx-presets" role="group" aria-label="Длина помидора">
              {[15, 25, 45, 60].map((m) => (
                <button key={m} type="button" className={'fx-preset' + (set.work === m ? ' active' : '')} onClick={() => patchSettings({ work: m })}>
                  {m} мин
                </button>
              ))}
            </div>
          )}

          <CurrentTask card={card} missing={!!cardId && !card} working={!!working} onOpenCard={onOpenCard} onClear={() => setFocusCard(null)} />

          <div className="fx-controls">
            <button type="button" className="fx-primary" onClick={primary}>
              {run?.pausedAt ? (
                <>
                  <IcoPlay size={20} fill="currentColor" /> Продолжить
                </>
              ) : working ? (
                <>
                  <IcoPause size={20} fill="currentColor" /> Пауза
                </>
              ) : onBreak ? (
                <>
                  <IcoSkip size={20} /> Пропустить перерыв
                </>
              ) : focus.next === 'break' ? (
                <>
                  <IcoCoffee size={20} /> Начать перерыв
                </>
              ) : (
                <>
                  <IcoPlay size={20} fill="currentColor" /> {focus.next === 'work' ? 'Следующий помидор' : 'Начать фокус'}
                </>
              )}
              <KbdHint k="Пробел" />
            </button>
            {working && (
              <Button icon={IcoStop} onClick={() => void finishEarly()} title="Остановить и записать время">
                Завершить
              </Button>
            )}
            {!run && focus.next === 'break' && (
              <Button icon={IcoSkip} onClick={() => startWork(set)}>
                Без перерыва
              </Button>
            )}
          </div>

          <p className="fx-hint">
            {working
              ? run.mode === 'pomo'
                ? 'Делайте только эту задачу. Досидите до сигнала — помидор пойдёт в счёт.'
                : 'Секундомер идёт, пока вы не остановите. Время запишется на задачу.'
              : onBreak
                ? 'Отойдите от экрана: встаньте, разомнитесь, посмотрите вдаль. Не проверяйте почту.'
                : focus.next === 'break'
                  ? 'Перерыв — часть метода: без него к третьему помидору внимание падает.'
                  : focus.mode === 'pomo'
                    ? toLong === set.every
                      ? `${set.work} минут на одной задаче, затем ${set.short} минут отдыха.`
                      : `До длинного перерыва — ${toLong} ${pomoWord(toLong)}.`
                    : 'Без ограничения по времени — подходит, когда не хочется прерывать поток.'}
          </p>

          {guideOpen && !run && <Guide set={set} onClose={() => toggleGuide(false)} />}

          {working && <Distractions boardId={card?.boardId ?? inboxBoardId} onOpenCard={onOpenCard} />}
        </section>

        <StatsPanel stats={stats} goal={set.goal} onOpenCard={onOpenCard} />
      </div>
      {settingsOpen && <SettingsModal set={set} onChange={patchSettings} onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}

function Ring({ frac }: { frac: number }) {
  const r = 112
  const c = 2 * Math.PI * r
  return (
    <svg className="fx-ring" viewBox="0 0 240 240" aria-hidden="true">
      <circle className="fx-ring-bg" cx="120" cy="120" r={r} />
      <circle className="fx-ring-fg" cx="120" cy="120" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, frac)))} transform="rotate(-90 120 120)" />
    </svg>
  )
}

/** Короткая инструкция: что нажимать и зачем это нужно */
function Guide({ set, onClose }: { set: ResolvedSettings; onClose: () => void }) {
  return (
    <div className="fx-guide">
      <button type="button" className="fx-guide-x" onClick={onClose} title="Скрыть подсказку" aria-label="Скрыть подсказку">
        <IcoX size={16} />
      </button>
      <h3>Как работать с таймером</h3>
      <ol>
        <li>
          <b>Выберите одну задачу</b> — в списке «Что делаем»: там задачи на сегодня и поиск.
        </li>
        <li>
          <b>Нажмите «Начать фокус»</b> и {set.work} минут делайте только её. Пришла посторонняя мысль — запишите её в поле под таймером и вернитесь к делу.
        </li>
        <li>
          <b>Прозвенел сигнал — отдохните {set.short} минут.</b> После {set.every} помидоров подряд — длинный перерыв {set.long} минут.
        </li>
        <li>
          <b>Вечером загляните в блок «Сегодня»:</b> сколько помидоров сделано и на что ушло время.
        </li>
      </ol>
      <p>
        Зачем: короткий отрезок с понятным концом легче начать, чем «сесть за большую задачу», а обязательные перерывы не дают устать к середине дня.
        Оценка задач в помидорах со временем учит планировать день реалистично.
      </p>
    </div>
  )
}

/** Карточка текущей задачи под таймером: оценка, сделано, «готово» */
function CurrentTask({ card, missing, working, onOpenCard, onClear }: { card?: Card; missing: boolean; working: boolean; onOpenCard: (id: ID) => void; onClear: () => void }) {
  const store = useBoard()
  if (!card) {
    return (
      <div className="fx-task fx-task-empty">
        {missing ? 'Задача удалена или недоступна.' : 'Задача не выбрана — фокус запишется «без задачи».'} <span className="fx-task-tip">Выберите задачу в списке «Что делаем».</span>
      </div>
    )
  }
  const spent = store.focusOfCard(card.id)
  const est = card.estPomos ?? 0
  const setEst = (n: number) => store.updateCard(card.id, { estPomos: n > 0 ? Math.min(n, 99) : undefined })
  return (
    <div className={'fx-task' + (card.done ? ' done' : '')}>
      <div className="fx-task-head">
        <button type="button" className="fx-task-title" onClick={() => onOpenCard(card.id)} title="Открыть задачу">
          {card.title.trim() || 'Без названия'}
        </button>
        {!working && <IconButton icon={IcoX} size={16} label="Убрать задачу из фокуса" onClick={onClear} />}
      </div>
      <div className="fx-task-row">
        <span className="fx-est" title="Оценка: сколько помидоров нужно на задачу">
          <span className="fx-est-label">Оценка</span>
          <IconButton icon={IcoMinus} size={14} label="Меньше помидоров" disabled={est <= 0} onClick={() => setEst(est - 1)} />
          <span className="fx-est-val">
            <IcoTomato size={15} muted={!est} /> {est || '—'}
          </span>
          <IconButton icon={IcoPlus} size={14} label="Больше помидоров" onClick={() => setEst(est + 1)} />
        </span>
        <span className="fx-spent" title="Сколько уже ушло на задачу">
          Сделано: <b>{spent.pomos}</b>
          {est ? ` из ${est}` : ''} · {fmtMinutes(spent.minutes)}
        </span>
        {!card.done && (
          <Button size="sm" icon={IcoCheck} onClick={() => store.setCardDone(card.id, true)} title="Отметить задачу выполненной">
            Готово
          </Button>
        )}
      </div>
      {est >= 5 && <div className="fx-task-warn">Больше 4 помидоров — задачу лучше разбить на части (чек-лист в окне задачи).</div>}
    </div>
  )
}

/** «Записать и вернуться»: посторонняя мысль становится задачей, фокус не теряется */
function Distractions({ boardId, onOpenCard }: { boardId: ID; onOpenCard: (id: ID) => void }) {
  const store = useBoard()
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<{ id: ID; title: string }[]>([])
  const col = store.columnsOf(boardId)[0]
  const board = store.boards.find((b) => b.id === boardId)
  if (!col) return null
  const submit = () => {
    const title = text.trim()
    if (!title) return
    const id = store.addCard(col.id, title)
    addDistraction()
    setSaved((s) => [{ id, title }, ...s].slice(0, 5))
    setText('')
  }
  return (
    <div className="fx-distract">
      <label className="fx-distract-label" htmlFor="fx-distract-input">
        Отвлекла мысль? Запишите — и возвращайтесь к делу
      </label>
      <form
        className="fx-distract-form"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <input id="fx-distract-input" className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Например: ответить Петру про договор" maxLength={200} />
        <Button type="submit" disabled={!text.trim()}>
          Записать
        </Button>
      </form>
      <div className="fx-distract-note">
        Станет задачей в «{col.title}»{board ? ` на доске «${board.name}»` : ''} — разберёте после помидора.
      </div>
      {saved.map((s) => (
        <button key={s.id} type="button" className="fx-distract-item" onClick={() => onOpenCard(s.id)}>
          <IcoCheck size={14} /> {s.title}
        </button>
      ))}
    </div>
  )
}

/** Слева: что делать сегодня, недавние задачи и поиск по всем задачам */
function TaskPicker({ selectedId, running, onPick, onStart }: { selectedId?: ID; running: boolean; onPick: (id: ID) => void; onStart: (id: ID) => void }) {
  const store = useBoard()
  const [query, setQuery] = useState('')
  const me = store.identity?.id
  const todayKey = toDateKey(new Date())

  const { due, recent } = useMemo(() => {
    const tasks = store.liveCards().filter((c) => !c.done && c.kind !== 'meeting' && c.kind !== 'block')
    const due = tasks
      .filter((c) => c.date && c.date <= todayKey && (c.assigneeIds.length === 0 || (!!me && c.assigneeIds.includes(me))))
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.start ?? '').localeCompare(b.start ?? ''))
    const dueIds = new Set(due.map((c) => c.id))
    const recent: Card[] = []
    for (const s of store.focusSessions) {
      if (recent.length >= 5) break
      const c = s.cardId ? store.card(s.cardId) : undefined
      if (!c || c.done || c.archivedAt || dueIds.has(c.id) || recent.includes(c)) continue
      recent.push(c)
    }
    return { due, recent }
  }, [store, me, todayKey])

  const found = useMemo(() => {
    if (!query.trim()) return null
    return searchAll(store, query, 30)
      .filter((h) => h.kind === 'card' && h.type !== 'meeting' && !h.done && !h.archived)
      .map((h) => store.card(h.id))
      .filter((c): c is Card => !!c)
      .slice(0, 12)
  }, [store, query])

  const row = (c: Card) => <TaskRow key={c.id} card={c} todayKey={todayKey} selected={c.id === selectedId} running={running} onPick={onPick} onStart={onStart} />

  return (
    <section className="fx-side fx-tasks" aria-label="Задачи для фокуса">
      <h2 className="fx-h">Что делаем</h2>
      <label className="fx-search">
        <IcoSearch size={16} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти задачу на любой доске" aria-label="Найти задачу" />
        {query && (
          <button type="button" onClick={() => setQuery('')} aria-label="Очистить поиск">
            <IcoX size={14} />
          </button>
        )}
      </label>
      <div className="fx-list">
        {found ? (
          found.length ? (
            found.map(row)
          ) : (
            <p className="fx-empty">Ничего не найдено.</p>
          )
        ) : (
          <>
            <h3 className="fx-sub">Сегодня и просрочено</h3>
            {due.length ? due.map(row) : <p className="fx-empty">На сегодня задач со сроком нет. Найдите задачу поиском или начните фокус без задачи.</p>}
            {recent.length > 0 && (
              <>
                <h3 className="fx-sub">Недавно в фокусе</h3>
                {recent.map(row)}
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}

function TaskRow({ card, todayKey, selected, running, onPick, onStart }: { card: Card; todayKey: string; selected: boolean; running: boolean; onPick: (id: ID) => void; onStart: (id: ID) => void }) {
  const store = useBoard()
  const board = store.boards.find((b) => b.id === card.boardId)
  const spent = store.focusOfCard(card.id)
  const est = card.estPomos ?? 0
  const overdue = !!card.date && card.date < todayKey
  return (
    <div className={'fx-row' + (selected ? ' selected' : '')}>
      <button type="button" className="fx-row-main" onClick={() => onPick(card.id)} aria-pressed={selected} title={running ? 'Переключить фокус на эту задачу' : 'Выбрать задачу'}>
        <span className="fx-row-board" aria-hidden>
          {board ? board.icon ? <img src={board.icon} alt="" /> : <BoardInitial board={board} className="fx-row-ph" /> : null}
        </span>
        <span className="fx-row-text">
          <span className="fx-row-title">{card.title.trim() || 'Без названия'}</span>
          <span className="fx-row-meta">
            {board?.name}
            {card.date && (
              <span className={overdue ? 'overdue' : ''}>
                {' · '}
                {card.date === todayKey ? 'сегодня' : fmtDayMonth(parseDateKey(card.date))}
                {card.start ? `, ${card.start}` : ''}
              </span>
            )}
          </span>
        </span>
        {(est > 0 || spent.pomos > 0) && (
          <span className="fx-row-pomos" title={`Сделано ${spent.pomos}${est ? ` из ${est}` : ''}`}>
            <IcoTomato size={14} /> {spent.pomos}
            {est ? `/${est}` : ''}
          </span>
        )}
      </button>
      {!running && (
        <button type="button" className="fx-row-play" onClick={() => onStart(card.id)} title="Начать фокус на этой задаче" aria-label={`Начать фокус: ${card.title}`}>
          <IcoPlay size={15} fill="currentColor" />
        </button>
      )}
    </div>
  )
}

/** Справа: сегодня, неделя, журнал отрезков и разбивка по задачам */
function StatsPanel({ stats, goal, onOpenCard }: { stats: ReturnType<typeof focusStats>; goal: number; onOpenCard: (id: ID) => void }) {
  const store = useBoard()
  const { today, week } = stats
  const max = Math.max(60, ...week.map((d) => d.minutes))
  const pct = Math.min(100, Math.round((today.pomos / goal) * 100))
  const remove = async (s: FocusSession) => {
    if (await confirmDialog({ title: 'Удалить запись?', text: `${hhmm(s.start)}–${hhmm(s.end)}, ${fmtMinutes(s.minutes)}. Время уйдёт из статистики.`, confirmLabel: 'Удалить', danger: true })) store.deleteFocusSession(s.id)
  }
  return (
    <section className="fx-side fx-stats" aria-label="Статистика фокуса">
      <h2 className="fx-h">Сегодня</h2>
      <div className="fx-today">
        <div className="fx-today-main">
          <IcoTomato size={30} />
          <span className="fx-today-num">{today.pomos}</span>
          <span className="fx-today-goal">из {goal}</span>
        </div>
        <div className="fx-bar" role="progressbar" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(today.pomos, goal)} aria-label="Цель на день">
          <span style={{ width: `${pct}%` }} />
        </div>
        <div className="fx-today-sub">
          <span>
            <b>{fmtMinutes(today.minutes)}</b> в фокусе
          </span>
          {stats.streak > 1 && (
            <span className="fx-streak" title="Дней подряд с фокусом">
              <IcoFlame size={15} /> {stats.streak} {dayWord(stats.streak)} подряд
            </span>
          )}
        </div>
        {today.pomos >= goal && <div className="fx-goal-done">Цель дня выполнена. Можно остановиться.</div>}
      </div>

      <h3 className="fx-sub">Неделя · {fmtMinutes(stats.weekMinutes)}</h3>
      <div className="fx-week" role="img" aria-label={`Фокус за 7 дней: ${week.map((d) => `${d.label} ${d.minutes} мин`).join(', ')}`}>
        {week.map((d) => (
          <div key={d.key} className={'fx-day' + (d.today ? ' today' : '')} title={`${fmtDayMonth(parseDateKey(d.key))}: ${fmtMinutes(d.minutes)}, ${d.pomos} ${pomoWord(d.pomos)}`}>
            <span className="fx-day-val">{d.minutes ? (d.minutes >= 60 ? `${String(Math.round(d.minutes / 6) / 10).replace('.', ',')}ч` : `${d.minutes}м`) : ''}</span>
            <span className="fx-day-bar" style={{ '--h': `${Math.round((d.minutes / max) * 100)}%` } as CSSProperties} />
            <span className="fx-day-label">{d.label}</span>
          </div>
        ))}
      </div>
      {stats.peakHour !== null && (
        <p className="fx-peak">
          Чаще всего вы в фокусе около <b>{String(stats.peakHour).padStart(2, '0')}:00</b> — ставьте на это время сложное.
        </p>
      )}

      <h3 className="fx-sub">Журнал за сегодня</h3>
      {today.sessions.length === 0 ? (
        <p className="fx-empty">Пока пусто. Первый помидор — самый трудный.</p>
      ) : (
        <ul className="fx-log">
          {today.sessions.map((s) => {
            const title = (s.cardId && store.card(s.cardId)?.title.trim()) || s.title || 'Без задачи'
            const live = s.cardId && store.card(s.cardId)
            return (
              <li key={s.id} className="fx-log-item">
                <span className="fx-log-mark">{s.full ? <IcoTomato size={15} /> : <span className="fx-log-dot" />}</span>
                <span className="fx-log-text">
                  {live ? (
                    <button type="button" className="fx-log-title" onClick={() => onOpenCard(s.cardId!)}>
                      {title}
                    </button>
                  ) : (
                    <span className="fx-log-title">{title}</span>
                  )}
                  <span className="fx-log-meta">
                    {hhmm(s.start)}–{hhmm(s.end)} · {fmtMinutes(s.minutes)}
                    {s.distractions ? ` · отвлечений: ${s.distractions}` : ''}
                  </span>
                </span>
                <IconButton icon={IcoTrash} size={14} label="Удалить запись" className="fx-log-del" onClick={() => void remove(s)} />
              </li>
            )
          })}
        </ul>
      )}

      {stats.byTask.length > 0 && (
        <>
          <h3 className="fx-sub">На что ушла неделя</h3>
          <ul className="fx-bytask">
            {stats.byTask.slice(0, 6).map((t) => (
              <li key={t.cardId ?? '-'}>
                <span className="fx-bytask-title">{t.title}</span>
                <span className="fx-bytask-val">
                  {t.pomos > 0 && (
                    <>
                      <IcoTomato size={13} /> {t.pomos} ·{' '}
                    </>
                  )}
                  {fmtMinutes(t.minutes)}
                </span>
                <span className="fx-bytask-bar" style={{ width: `${Math.round((t.minutes / stats.byTask[0].minutes) * 100)}%` }} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function NumField({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="fx-set-row">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input
        className="input"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v) && v >= min && v <= max) onChange(Math.round(v))
        }}
      />
    </label>
  )
}

function SettingsModal({ set, onChange, onClose }: { set: ResolvedSettings; onChange: (p: Partial<ResolvedSettings>) => void; onClose: () => void }) {
  const sw = (label: string, hint: string, key: 'autoBreak' | 'autoWork' | 'sound') => (
    <div className="fx-set-row">
      <span>
        {label}
        <small>{hint}</small>
      </span>
      <Switch checked={set[key]} onChange={(v) => onChange({ [key]: v })} label={label} />
    </div>
  )
  return (
    <Modal onClose={onClose} className="dialog fx-settings" label="Настройки таймера">
      <ModalHeader title="Настройки таймера" onClose={onClose} />
      <NumField label="Помидор, минут" hint="Классика — 25. Для глубокой работы пробуют 45–50." value={set.work} min={1} max={180} onChange={(v) => onChange({ work: v })} />
      <NumField label="Короткий перерыв, минут" value={set.short} min={1} max={60} onChange={(v) => onChange({ short: v })} />
      <NumField label="Длинный перерыв, минут" value={set.long} min={1} max={90} onChange={(v) => onChange({ long: v })} />
      <NumField label="Длинный перерыв после" hint="помидоров подряд" value={set.every} min={2} max={12} onChange={(v) => onChange({ every: v })} />
      <NumField label="Цель на день" hint="помидоров; 8 — это около 3,5 часов чистой работы" value={set.goal} min={1} max={30} onChange={(v) => onChange({ goal: v })} />
      {sw('Перерыв начинается сам', 'сразу после сигнала', 'autoBreak')}
      {sw('Следующий помидор начинается сам', 'после перерыва, без нажатия', 'autoWork')}
      {sw('Звук в конце отрезка', 'сигнал слышен, пока вкладка открыта', 'sound')}
      <p className="muted fx-set-note">Изменения длительности применятся со следующего отрезка. Настройки сохраняются за вами на всех устройствах.</p>
    </Modal>
  )
}
