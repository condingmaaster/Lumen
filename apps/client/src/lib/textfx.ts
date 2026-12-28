// Text effects in messages: "{regenbogen:Hallo}" wraps a short run of text in an effect. Only the client draws them,
// the message itself stays plain text (signed and relayed as typed). Lumen has them, Discord does not.

export interface TextFx {
  id: string
  name: string
  hint: string
  /** Letters animate one by one (each gets its own span). */
  letters?: boolean
}

export const TEXT_FX: TextFx[] = [
  { id: 'regenbogen', name: 'Regenbogen', hint: 'Fließende Regenbogenfarben' },
  { id: 'welle', name: 'Welle', hint: 'Buchstaben schwingen auf und ab', letters: true },
  { id: 'wackeln', name: 'Wackeln', hint: 'Zittert vor Aufregung', letters: true },
  { id: 'huepfen', name: 'Hüpfen', hint: 'Buchstaben springen nacheinander', letters: true },
  { id: 'gluehen', name: 'Glühen', hint: 'Pulsierendes Leuchten' },
  { id: 'neon', name: 'Neon', hint: 'Flackernde Leuchtreklame' },
  { id: 'glitzer', name: 'Glitzer', hint: 'Ein Lichtstreif zieht durch' },
  { id: 'feuer', name: 'Feuer', hint: 'Lodernde Flammenfarben' },
  { id: 'glitch', name: 'Glitch', hint: 'Verrutschte Farbkanäle' },
  { id: 'tippen', name: 'Tippen', hint: 'Erscheint wie getippt' },
  { id: 'pixel', name: 'Pixel', hint: 'Blockschrift wie im Spiel' },
  { id: 'gross', name: 'Groß', hint: 'Doppelt so groß' },
]

// Umlaut spellings are accepted too, so "{glühen:…}" works as typed.
const ALIASES: Record<string, string> = { glühen: 'gluehen', hüpfen: 'huepfen', groß: 'gross' }

export const fxById = (name: string): TextFx | undefined => {
  const id = ALIASES[name] ?? name
  return TEXT_FX.find((f) => f.id === id)
}

/** Length cap for the wrapped text, keeps per-letter effects cheap. */
export const MAX_FX_TEXT = 200

/** Source of the token for Markdown's TOKEN regex (no flags, no outer group). */
export const FX_TOKEN = `\\{(?:${[...TEXT_FX.map((f) => f.id), ...Object.keys(ALIASES)].join('|')}):[^{}\\n]{1,${MAX_FX_TEXT}}\\}`

/** Splits "{name:text}" into its parts, or null. */
export function parseFx(token: string): { fx: TextFx; text: string } | null {
  const m = /^\{([^:{}]+):([^{}\n]+)\}$/.exec(token)
  const fx = m && fxById(m[1])
  return fx && m ? { fx, text: m[2] } : null
}

/** The text with every effect run reduced to its words, for notifications and previews. */
export const plainFx = (text: string) => text.replace(new RegExp(FX_TOKEN, 'g'), (t) => parseFx(t)?.text ?? t)
