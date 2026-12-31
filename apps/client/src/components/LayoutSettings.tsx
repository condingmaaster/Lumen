// Settings → Darstellung → Layout: column order and visibility, and the way back to the default layout
// and to the shared list orders, plus the docked panels and floating windows (lib/dock). Everything here is local to this device (lib/layout, lib/order).

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, PanelsTopLeft, RotateCcw, Save, Trash2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { DOCK_SIDES, SIDE_NAMES, resetDock, setDockTabs, useDock } from '../lib/dock'
import { COLUMN_NAMES, isDefaultLayout, resetLayout, setColumnHidden, shiftColumn, useLayout } from '../lib/layout'
import type { ColumnId } from '../lib/layout'
import { clearOrders, useOrder } from '../lib/order'
import { useIsMobile } from '../lib/mobile'
import { useUi } from '../lib/ui'
import { MAX_LAYOUTS, applyDockLayoutId, deleteDockLayout, layoutSummary, moveDockLayout, renameDockLayout, saveDockLayout, useDockLayouts } from '../lib/dockLayouts'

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
      <DockLayouts empty={empty} />
    </div>
  )
}

/** Saved dock layouts (lib/dockLayouts): save the dock as it is, put one back, Ctrl+Shift+number. */
function DockLayouts({ empty }: { empty: boolean }) {
  const layouts = useDockLayouts((s) => s.layouts)
  const [name, setName] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  // Escape cancels: the blur that may follow must not save the name.
  const cancelled = useRef(false)
  const full = layouts.length >= MAX_LAYOUTS
  const add = () => {
    if (saveDockLayout(name)) setName('')
  }
  return (
    <div className="mt-5">
      <h5 className="mb-1 text-sm font-semibold">Gespeicherte Layouts</h5>
      <p className="mb-2 text-sm text-muted">
        Die Anordnung von gerade (angedockte Felder, Größen, Reiter und Fenster) unter einem Namen merken und später mit einem Klick oder Strg+Shift+Zahl zurückholen (auf deutscher Tastatur ist Strg+Shift+7 die Kürzel-Liste, Layout 7 dann per Klick).
      </p>
      <div className="flex gap-2">
        <input
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !full && add()}
          placeholder={full ? `Höchstens ${MAX_LAYOUTS} Layouts` : `Name, z. B. „Zocken“`}
          disabled={full}
          aria-label="Name für das neue Layout"
          className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-app/50 px-2.5 text-sm outline-none placeholder:text-faint focus:border-accent/60 disabled:opacity-50"
        />
        <button
          type="button"
          disabled={full || empty}
          onClick={add}
          title={empty ? 'Erst etwas andocken oder als Fenster lösen' : 'Aktuelle Anordnung speichern'}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-semibold text-on-accent transition-[filter] hover:brightness-110 disabled:opacity-40 disabled:hover:brightness-100"
        >
          <Save size={14} /> Speichern
        </button>
      </div>
      {layouts.length > 0 && (
        <ol className="mt-3 overflow-hidden rounded-card border border-line">
          {layouts.map((l, i) => (
            <li key={l.id} className="flex items-center gap-2 border-b border-line px-3 py-2 last:border-b-0">
              <span className="lm-kbd shrink-0" title={`Strg+Shift+${i + 1}`}>
                {i + 1}
              </span>
              {renaming?.id === l.id ? (
                <input
                  autoFocus
                  value={renaming.name}
                  maxLength={40}
                  onChange={(e) => setRenaming({ id: l.id, name: e.target.value })}
                  onBlur={() => {
                    if (!cancelled.current) renameDockLayout(l.id, renaming.name)
                    cancelled.current = false
                    setRenaming(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      cancelled.current = true
                      e.currentTarget.blur()
                    }
                  }}
                  aria-label="Layout umbenennen"
                  className="h-7 min-w-0 flex-1 rounded-md bg-surface-2 px-2 text-sm outline-none ring-2 ring-accent/50"
                />
              ) : (
                <button type="button" onDoubleClick={() => setRenaming({ id: l.id, name: l.name })} title="Doppelklick: umbenennen" className="min-w-0 flex-1 truncate text-left text-sm font-medium">
                  {l.name} <span className="text-xs font-normal text-faint">{layoutSummary(l.dock)}</span>
                </button>
              )}
              <button type="button" onClick={() => applyDockLayoutId(l.id)} className="rounded-md bg-surface-2 px-2 py-1 text-xs font-semibold hover:bg-accent-soft hover:text-fg">
                Laden
              </button>
              <button type="button" disabled={empty} onClick={() => saveDockLayout('', l.id)} title="Mit der aktuellen Anordnung überschreiben" aria-label={`${l.name} überschreiben`} className="lm-win-btn disabled:opacity-40">
                <Save size={14} />
              </button>
              <button type="button" disabled={i === 0} onClick={() => moveDockLayout(l.id, -1)} title="Nach oben" aria-label={`${l.name} nach oben`} className="lm-win-btn disabled:opacity-30">
                <ArrowUp size={14} />
              </button>
              <button type="button" disabled={i === layouts.length - 1} onClick={() => moveDockLayout(l.id, 1)} title="Nach unten" aria-label={`${l.name} nach unten`} className="lm-win-btn disabled:opacity-30">
                <ArrowDown size={14} />
              </button>
              <button type="button" onClick={() => deleteDockLayout(l.id)} title="Löschen" aria-label={`${l.name} löschen`} className="lm-win-btn hover:text-danger">
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
