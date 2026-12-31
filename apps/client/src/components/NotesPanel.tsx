// The notepad ("notes:mine", lib/dock): a scratch text to write in while reading, as a window or docked
// panel. It stays on this device only (localStorage), nothing goes to the server.

import { useState } from 'react'
import { load, save } from '../lib/storage'

const KEY = 'lumen.notes'
const MAX = 20000

export function NotesPanel() {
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
      <p className="border-t border-line px-3 py-1.5 text-[11px] text-faint">
        {kept ? 'Bleibt nur auf diesem Gerät.' : 'Konnte nicht gespeichert werden (Speicher voll oder gesperrt).'}
        {text.length > MAX * 0.9 && ` ${text.length} / ${MAX} Zeichen`}
      </p>
    </div>
  )
}
