// Settings → Darstellung → Layout: column order and visibility, and the way back to the default layout
// and to the shared list orders, plus the docked panels and floating windows (lib/dock). Everything here is local to this device (lib/layout, lib/order).

import { ArrowLeft, ArrowRight, Check, PanelsTopLeft, RotateCcw, X } from 'lucide-react'
import { DOCK_SIDES, SIDE_NAMES, resetDock, setDockTabs, useDock } from '../lib/dock'
import { COLUMN_NAMES, isDefaultLayout, resetLayout, setColumnHidden, shiftColumn, useLayout } from '../lib/layout'
import type { ColumnId } from '../lib/layout'
import { clearOrders, useOrder } from '../lib/order'
import { useIsMobile } from '../lib/mobile'
import { useUi } from '../lib/ui'

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-success' : 'bg-faint/60'}`}
    >
      <span className={`absolute top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`}>
        {on ? <Check size={12} className="text-success" /> : <X size={12} className="text-faint" />}
      </span>
    </button>
  )
}

export function LayoutSettings() {
  const layout = useLayout()
  const showMembers = useUi((s) => s.showMembers)
  const ownOrders = useOrder((s) => Object.keys(s.lists).length > 0)
  const mobile = useIsMobile()
  const visible = (id: ColumnId) => (id === 'side' ? showMembers : id === 'chat' ? true : !layout.hidden[id])
  const setVisible = (id: ColumnId, on: boolean) => {
    if (id === 'side') useUi.setState({ showMembers: on })
    else if (id !== 'chat') setColumnHidden(id, !on)
  }
  const btn = 'grid h-7 w-7 place-items-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent'

  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        {mobile
          ? 'Auf dem Handy bleibt die Spaltenanordnung fest. Am Computer lassen sich die Spalten hier und an der Griffleiste oben an jeder Spalte verschieben.'
          : 'Spalten an der Griffleiste oben verschieben, ihren Rand ziehen für die Breite (Doppelklick setzt sie zurück). Server, Kanäle, Favoriten und andere Listen lassen sich ebenfalls ziehen oder mit Alt+Umschalt+↑/↓ verschieben.'}{' '}
        Gilt nur auf diesem Gerät.
      </p>
      <ol className="overflow-hidden rounded-card border border-line">
        {layout.order.map((id, i) => (
          <li key={id} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
            <span className="w-5 text-center text-xs text-faint tabular-nums">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{COLUMN_NAMES[id]}</span>
            <button type="button" className={btn} disabled={i === 0} onClick={() => shiftColumn(id, -1)} title="Nach links" aria-label={`${COLUMN_NAMES[id]} nach links`}>
              <ArrowLeft size={15} />
            </button>
            <button type="button" className={btn} disabled={i === layout.order.length - 1} onClick={() => shiftColumn(id, 1)} title="Nach rechts" aria-label={`${COLUMN_NAMES[id]} nach rechts`}>
              <ArrowRight size={15} />
            </button>
            {id === 'chat' ? <span className="w-11 shrink-0" /> : <Switch on={visible(id)} onChange={(on) => setVisible(id, on)} label={`${COLUMN_NAMES[id]} anzeigen`} />}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={isDefaultLayout(layout) && showMembers}
          onClick={resetLayout}
          className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <RotateCcw size={14} /> Layout zurücksetzen
        </button>
        <button
          type="button"
          disabled={!ownOrders}
          onClick={clearOrders}
          title="Server, Kategorien, Kanäle, Gemerkt, Aufgaben, Entwürfe und Anruf-Kacheln wieder in der normalen Reihenfolge"
          className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <RotateCcw size={14} /> Eigene Reihenfolgen zurücksetzen
        </button>
      </div>
      {!mobile && <DockSettings />}
    </div>
  )
}

/** Andocken: what is docked or floating right now, tabs per side, and the way back to an empty dock. */
function DockSettings() {
  const dock = useDock()
  const empty = !dock.chats.length && !dock.pops.length && !Object.keys(dock.sizes).length && !Object.values(dock.tabs).some(Boolean)
  return (
    <div className="mt-6">
      <h4 className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <PanelsTopLeft size={15} /> Andocken und Fenster
      </h4>
      <p className="mb-3 text-sm text-muted">
        Kanäle, Direktnachrichten, Threads und den laufenden Anruf per Rechtsklick (oder Strg+Shift+Pfeil) oben, unten, links oder rechts neben dem Chat andocken, oder als
        schwebendes Fenster lösen (Strg+Shift+Enter). Titelleisten lassen sich zu einem Rand ziehen. Gerade {dock.chats.length} angedockt, {dock.pops.length} als Fenster.
      </p>
      <ol className="overflow-hidden rounded-card border border-line">
        {DOCK_SIDES.map((side) => {
          const n = dock.chats.filter((c) => c.side === side).length + (dock.call === side ? 1 : 0)
          return (
            <li key={side} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {SIDE_NAMES[side]} <span className="text-xs font-normal text-faint">{n ? `${n} Feld${n === 1 ? '' : 'er'}` : 'leer'}</span>
              </span>
              <span className="text-xs text-muted">Als Reiter</span>
              <Switch on={!!dock.tabs[side]} onChange={(on) => setDockTabs(side, on)} label={`${SIDE_NAMES[side]}: als Reiter zeigen`} />
            </li>
          )
        })}
      </ol>
      <div className="mt-3">
        <button
          type="button"
          disabled={empty}
          onClick={resetDock}
          className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <RotateCcw size={14} /> Alles abdocken und Fenster schließen
        </button>
      </div>
    </div>
  )
}
