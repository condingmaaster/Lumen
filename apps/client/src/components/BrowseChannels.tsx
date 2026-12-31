import { Hash, Search, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { setChannelHidden, useHiddenChannels } from '../lib/muted'
import { sortedCategories, sortedChannels, useOrder } from '../lib/order'
import type { Space } from '../lib/protocol'
import { Modal, ModalHeader } from './Overlay'

/** "Kanäle durchsuchen" (server menu): which channels this device's sidebar shows, per category. */
export function BrowseChannels({ space, onClose }: { space: Space; onClose: () => void }) {
  const hidden = useHiddenChannels((s) => s.ids)
  const lists = useOrder((s) => s.lists)
  const categories = sortedCategories(space, lists)
  const all = categories.flatMap((c) => c.channels.map((ch) => ch.id))
  const shown = all.filter((id) => !hidden.includes(id)).length
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  return (
    <Modal onClose={onClose} label="Kanäle durchsuchen">
      <ModalHeader title="Kanäle durchsuchen" subtitle={`${shown} von ${all.length} Kanälen in deiner Liste. Gilt nur auf diesem Gerät.`} onClose={onClose} />
      {all.length > 8 && (
        <label className="mx-5 mb-3 flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 focus-within:border-accent">
          <Search size={15} className="shrink-0 text-faint" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Kanal suchen" aria-label="Kanal suchen" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </label>
      )}
      <div className="max-h-[60vh] space-y-4 overflow-y-auto px-5 pb-5">
        {categories.map((cat) => {
          const matches = q ? sortedChannels(cat, lists).filter((ch) => ch.name.toLowerCase().includes(q) || cat.name.toLowerCase().includes(q)) : sortedChannels(cat, lists)
          if (q && !matches.length) return null
          const ids = matches.map((ch) => ch.id)
          const allOn = ids.every((id) => !hidden.includes(id))
          return (
            <section key={cat.id}>
              <div className="mb-1 flex items-center justify-between">
                <h3 className="text-[11px] font-bold tracking-wider text-faint uppercase">{cat.name}</h3>
                {ids.length > 1 && (
                  <button type="button" className="text-xs text-muted hover:text-fg" onClick={() => ids.forEach((id) => setChannelHidden(id, allOn))}>
                    {allOn ? 'Alle ausblenden' : 'Alle zeigen'}
                  </button>
                )}
              </div>
              {matches.map((ch) => {
                const on = !hidden.includes(ch.id)
                const Icon = ch.kind === 'text' ? Hash : Volume2
                return (
                  <label key={ch.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-2">
                    <Icon size={16} className="shrink-0 text-faint" />
                    <span className={`min-w-0 flex-1 truncate text-sm ${on ? 'text-fg' : 'text-faint'}`}>{ch.name}</span>
                    <input type="checkbox" checked={on} onChange={() => setChannelHidden(ch.id, on)} className="h-4 w-4 accent-[var(--lm-accent)]" aria-label={`${ch.name} anzeigen`} />
                  </label>
                )
              })}
            </section>
          )
        })}
      </div>
    </Modal>
  )
}
