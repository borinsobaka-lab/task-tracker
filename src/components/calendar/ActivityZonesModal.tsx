// Зоны активности в календаре: когда человек продуктивен (ставить рабочие задачи),
// а когда энергии меньше (ставить встречи). Хранятся в профиле участника и
// показываются тонкой цветной полоской у шкалы времени.

import { useState } from 'react'
import { useBoard } from '../../store'
import type { ActivityZone } from '../../types'
import { IcoPlus, IcoX } from '../../icons'
import { Button, Modal, ModalActions, ModalHeader, Select } from '../../ui'

export const ZONE_KINDS: Record<ActivityZone['kind'], { label: string; hint: string }> = {
  focus: { label: 'Продуктивное', hint: 'рабочие задачи' },
  low: { label: 'Непродуктивное', hint: 'встречи' },
}

const toTime = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
const fromTime = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}
export const zoneLabel = (z: ActivityZone) =>
  `${ZONE_KINDS[z.kind].label} время (${ZONE_KINDS[z.kind].hint}): ${toTime(z.start)}–${z.end >= 1440 ? '24:00' : toTime(z.end)}`

type Row = { id: number; kind: ActivityZone['kind']; start: string; end: string }

export function ActivityZonesModal({ onClose }: { onClose: () => void }) {
  const store = useBoard()
  const me = store.identity
  const [rows, setRows] = useState<Row[]>(() =>
    (me?.activityZones ?? []).map((z, i) => ({ id: i, kind: z.kind, start: toTime(z.start), end: toTime(z.end) })),
  )
  const [error, setError] = useState<string | null>(null)
  const patch = (id: number, p: Partial<Row>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...p } : r)))
  const add = () => {
    // Новый промежуток — сразу после последнего, по умолчанию на 2 часа
    const last = rows[rows.length - 1]
    const start = last ? Math.min(fromTime(last.end) || 1440, 22 * 60) : 10 * 60
    const kind = last?.kind === 'focus' ? 'low' : 'focus'
    setRows([...rows, { id: Date.now(), kind, start: toTime(start), end: toTime(Math.min(start + 120, 1439)) }])
  }

  const save = () => {
    if (!me) return
    const zones: ActivityZone[] = []
    for (const r of rows) {
      const start = fromTime(r.start)
      // 00:00 в конце — до полуночи
      const end = fromTime(r.end) || 1440
      if (end <= start) return setError('Конец промежутка должен быть позже начала.')
      zones.push({ kind: r.kind, start, end })
    }
    zones.sort((a, b) => a.start - b.start)
    store.updateMember(me.id, { activityZones: zones.length ? zones : undefined })
    onClose()
  }

  return (
    <Modal onClose={onClose} className="dialog zones-modal" label="Зоны активности">
      <ModalHeader title="Зоны активности" onClose={onClose} />
      <p className="muted zones-intro">
        Отметьте, когда вы продуктивны, а когда энергии меньше. В календаре у шкалы времени появится цветная полоска:{' '}
        <span className="zones-swatch focus" /> продуктивное время — для рабочих задач,{' '}
        <span className="zones-swatch low" /> непродуктивное — для встреч.
      </p>
      <div className="zones-list">
        {rows.length === 0 && <p className="muted zones-empty">Промежутков пока нет.</p>}
        {rows.map((r, i) => (
          <div key={r.id} className="zones-row">
            <span className={'zones-swatch ' + r.kind} aria-hidden />
            <Select value={r.kind} aria-label={`Тип промежутка ${i + 1}`} onChange={(e) => patch(r.id, { kind: e.target.value as ActivityZone['kind'] })}>
              {(Object.keys(ZONE_KINDS) as ActivityZone['kind'][]).map((k) => (
                <option key={k} value={k}>
                  {ZONE_KINDS[k].label} — {ZONE_KINDS[k].hint}
                </option>
              ))}
            </Select>
            <input type="time" className="input" aria-label={`Начало промежутка ${i + 1}`} value={r.start} onChange={(e) => patch(r.id, { start: e.target.value })} />
            <span className="muted">–</span>
            <input type="time" className="input" aria-label={`Конец промежутка ${i + 1}`} value={r.end} onChange={(e) => patch(r.id, { end: e.target.value })} />
            <button type="button" className="zones-remove" title="Удалить промежуток" aria-label="Удалить промежуток" onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>
              <IcoX size={16} />
            </button>
          </div>
        ))}
      </div>
      <Button size="sm" icon={IcoPlus} onClick={add} className="zones-add">
        Добавить промежуток
      </Button>
      {error && <div className="login-error" style={{ marginTop: 12 }}>{error}</div>}
      <ModalActions onCancel={onClose} onSave={save} />
    </Modal>
  )
}
