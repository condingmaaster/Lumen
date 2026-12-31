// The notepad ("notes:mine", lib/dock): a scratch text to write in while reading, as a window or docked
// panel; more of them as "notes:<id>". It stays on this device only (localStorage), nothing goes to the server.

import { Plus } from 'lucide-react'
import { useState } from 'react'
import { panelKey, popChat } from '../lib/dock'
import { load, save } from '../lib/storage'

const MAX = 20000
export const notesKey = (id: string) => (id === 'mine' ? 'lumen.notes' : `lumen.notes.${id}`)

export function NotesPanel({ id }: { id: string }) {
  const KEY = notesKey(id)
  const [text, setText] = useState(() => load(KEY, ''))
  const [kept, setKept] = useState(true)
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface">
      <textarea
        value={text}
        maxLength={MAX}
        spellCheck
        autoFocus
        aria-label="Notizzettel"
        placeholder="Hier kannst du dir etwas aufschreiben, während du liest …"
        onChange={(e) => {
          setText(e.target.value)
          setKept(save(KEY, e.target.value || null))
        }}
        className="min-h-0 flex-1 resize-none bg-transparent p-3 text-sm leading-relaxed text-fg outline-none placeholder:text-faint"
      />
      <div className="flex items-center gap-2 border-t border-line px-3 py-1">
        <p className="min-w-0 flex-1 truncate text-[11px] text-faint">
          {kept ? 'Bleibt nur auf diesem Gerät.' : 'Konnte nicht gespeichert werden (Speicher voll oder gesperrt).'}
          {text.length > MAX * 0.9 && ` ${text.length} / ${MAX} Zeichen`}
        </p>
        <button
          type="button"
          onClick={() => popChat(panelKey('notes', Date.now().toString(36)))}
          className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface-2 hover:text-fg"
          title="Noch einen Notizzettel öffnen"
        >
          <Plus size={12} /> Neuer Zettel
        </button>
      </div>
    </div>
  )
}
