// Reading tools, all local to this device: reading mode (Alt+L, outer columns hidden, narrow text column),
// message text size, line height, a higher-contrast switch, compact messages (no avatars, name on the text line), spoilers shown right away, video previews on/off, animated emoji playing or still, reactions shown or hidden and sticker suggestions while typing, links underlined, my typing shown to others or not, spell checking, the send button. Size and line height stay "null" until the
// user moves a slider, so the theme's own values are untouched by default.

import { create } from 'zustand'
import { load, save } from './storage'

export const SIZE_RANGE = { min: 14, max: 21, step: 1 }
export const LINE_RANGE = { min: 1.35, max: 1.95, step: 0.05 }
export const GAP_RANGE = { min: 0, max: 24, step: 1 }
export const SATURATION_RANGE = { min: 0, max: 100, step: 5 }
export const SPEECH_RANGE = { min: 0.5, max: 2, step: 0.1 }
/** Discord's zoom steps (desktop app only: in a browser its own zoom does this). */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]
const bridge = () => (window as unknown as { lumenDesktop?: { setZoom?: (f: number) => void; onZoomKey?: (cb: (dir: 1 | -1 | 0) => void) => () => void } }).lumenDesktop
const desktopZoom = () => bridge()?.setZoom
export const canZoom = () => !!desktopZoom()
/** Ctrl + (also = and the number pad), Ctrl − and Ctrl 0 as a zoom step, or null. Shift+0 stays free (it is "=" on German keys). The same test runs in the desktop main process. */
export const zoomDir = (key: string, code: string, shift: boolean): 1 | -1 | 0 | null =>
  key === '+' || code === 'NumpadAdd' || (key === '=' && !shift) ? 1 : key === '-' || code === 'NumpadSubtract' ? -1 : code === 'Digit0' && !shift ? 0 : null

/** A stored number outside its slider's range (edited by hand, an older version) counts as unset. */
const inRange = (v: number | null, r: { min: number; max: number }) => (typeof v === 'number' && v >= r.min && v <= r.max ? v : null)

interface ReadingState {
  /** Reading mode is a momentary view: never persisted, so the app never starts with hidden columns. */
  reading: boolean
  size: number | null
  line: number | null
  /** Space above each message group in px ("Abstand zwischen Nachrichtengruppen"); null = the theme's. */
  gap: number | null
  contrast: boolean
  compact: boolean
  /** Spoilers (text and pictures) shown right away, as Discord's "Spoiler-Inhalte zeigen: immer". */
  spoilers: boolean
  /** Player cards for linked videos below messages ("Link-Vorschauen anzeigen"). */
  embeds: boolean
  /** Animated custom emoji move; off, they stand still until pointed at ("Animierte Emojis abspielen"). */
  animEmoji: boolean
  /** Reaction chips below messages ("Emoji-Reaktionen auf Nachrichten anzeigen"). */
  reactions: boolean
  /** Stickers offered above the message field when the text is just a sticker's name or emoji ("Sticker-Vorschläge"). */
  stickerHints: boolean
  /** Links in messages always underlined, not only on hover ("Links immer unterstreichen"). */
  underline: boolean
  /** Others see "… tippt" while I write (off: no typing frames are sent from this device). */
  typing: boolean
  /** Misspelled words underlined in the message box (the browser's / system's own spell checker). */
  spellcheck: boolean
  /** The send button beside the message box (off: Enter only, as Discord's default; always there on phones). */
  sendButton: boolean
  /** Compact messages: a small avatar in front of the name (Discord's "Avatare im kompakten Modus anzeigen"). */
  compactAvatars: boolean
  /** Uploaded GIF pictures move in the chat; off, they stand still until pointed at ("GIFs automatisch abspielen"). */
  gifs: boolean
  /** Times as "3:05 PM" instead of "15:05" (Discord's "24-Stunden-Uhr" switched off). */
  clock12: boolean
  /** Others' name styles (font, colors, effects) shown; off, every name in plain text ("Namensstile anzeigen"). */
  nameStyles: boolean
  /** Colour strength of the whole app in percent, Discord's "Sättigung" (null: full colour, no filter at all). */
  saturation: number | null
  /** Speed of "Vorlesen" (speechSynthesis rate, null: the voice's normal 1). */
  speechRate: number | null
  /** The plain name colour: in the name, as a dot beside it, or not at all (Discord's "Rollenfarben anzeigen"). */
  nameColor: 'name' | 'dot' | 'off'
  /** Zoom of the whole desktop window, Discord's "Zoomstufe" (null: 100 %). */
  zoom: number | null
  /** Big photos go up smaller and without their hidden data (lib/shrinkImage). */
  shrinkUploads: boolean
}

// Valid JSON of the wrong type (hand-edited or from an old version) falls back to the default.
const bool = (key: string, d: boolean) => ((v) => (typeof v === 'boolean' ? v : d))(load<unknown>(key, d))
const num = (key: string) => ((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))(load<unknown>(key, null))

const read = (): Omit<ReadingState, 'reading'> => ({
  size: inRange(num('lumen.read.size'), SIZE_RANGE),
  line: inRange(num('lumen.read.line'), LINE_RANGE),
  gap: inRange(num('lumen.read.gap'), GAP_RANGE),
  contrast: bool('lumen.read.contrast', false),
  compact: bool('lumen.read.compact', false),
  spoilers: bool('lumen.read.spoilers', false),
  embeds: bool('lumen.read.embeds', true),
  animEmoji: bool('lumen.read.animEmoji', true),
  reactions: bool('lumen.read.reactions', true),
  stickerHints: bool('lumen.read.stickerHints', true),
  underline: bool('lumen.read.underline', false),
  typing: bool('lumen.read.typing', true),
  spellcheck: bool('lumen.read.spellcheck', true),
  sendButton: bool('lumen.read.sendButton', true),
  compactAvatars: bool('lumen.read.compactAvatars', false),
  gifs: bool('lumen.read.gifs', true),
  clock12: bool('lumen.read.clock12', false),
  nameStyles: bool('lumen.read.nameStyles', true),
  saturation: inRange(num('lumen.read.saturation'), SATURATION_RANGE),
  speechRate: inRange(num('lumen.read.speechRate'), SPEECH_RANGE),
  nameColor: ((v) => (v === 'dot' || v === 'off' ? v : 'name'))(load<unknown>('lumen.read.nameColor', 'name')),
  shrinkUploads: bool('lumen.read.shrinkUploads', false),
  zoom: ((v) => (typeof v === 'number' && ZOOM_STEPS.includes(v) ? v : null))(load<unknown>('lumen.read.zoom', null)),
})

export const useReading = create<ReadingState>(() => ({ reading: false, ...read() }))

// Changed in another tab: this one follows (it saves every setting on each change, so it would
// otherwise write its old values back over the other tab's). Reading mode itself stays per tab.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    if (e.key === null || e.key.startsWith('lumen.read.')) useReading.setState(read())
  })

export const toggleReading = () => useReading.setState((s) => ({ reading: !s.reading }))
export const setReading = (reading: boolean) => useReading.setState({ reading })
export const setReadSize = (size: number | null) => useReading.setState({ size })
export const setReadLine = (line: number | null) => useReading.setState({ line })
export const setReadGap = (gap: number | null) => useReading.setState({ gap })
export const setContrast = (contrast: boolean) => useReading.setState({ contrast })
export const setCompact = (compact: boolean) => useReading.setState({ compact })
export const setSpoilers = (spoilers: boolean) => useReading.setState({ spoilers })
export const setEmbeds = (embeds: boolean) => useReading.setState({ embeds })
export const setAnimEmoji = (animEmoji: boolean) => useReading.setState({ animEmoji })
export const setShowReactions = (reactions: boolean) => useReading.setState({ reactions })
export const setStickerHints = (stickerHints: boolean) => useReading.setState({ stickerHints })
export const setUnderline = (underline: boolean) => useReading.setState({ underline })
export const setShowTyping = (typing: boolean) => useReading.setState({ typing })
export const setSpellcheck = (spellcheck: boolean) => useReading.setState({ spellcheck })
export const setSendButton = (sendButton: boolean) => useReading.setState({ sendButton })
export const setCompactAvatars = (compactAvatars: boolean) => useReading.setState({ compactAvatars })
export const setGifs = (gifs: boolean) => useReading.setState({ gifs })
export const setClock12 = (clock12: boolean) => useReading.setState({ clock12 })
/** Hour and minute as this device shows them: "15:05", or "3:05 PM" with the 12-hour clock. */
export const clockOpts = (): Intl.DateTimeFormatOptions => (useReading.getState().clock12 ? { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' } : { hour: '2-digit', minute: '2-digit' })
export const setNameStyles = (nameStyles: boolean) => useReading.setState({ nameStyles })
export const setSpeechRate = (speechRate: number | null) => useReading.setState({ speechRate: speechRate === 1 ? null : speechRate })
export const setNameColor = (nameColor: 'name' | 'dot' | 'off') => useReading.setState({ nameColor })
export const setShrinkUploads = (shrinkUploads: boolean) => useReading.setState({ shrinkUploads })
export const setZoom = (zoom: number | null) => useReading.setState({ zoom: zoom === 1 ? null : zoom })
/** Ctrl +/−: the next of Discord's steps up or down from the current zoom; 0 back to 100 %. */
export const stepZoom = (dir: 1 | -1 | 0) => {
  const now = useReading.getState().zoom ?? 1
  if (dir === 0) return setZoom(null)
  const next = dir > 0 ? ZOOM_STEPS.find((z) => z > now + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < now - 0.001)
  if (next != null) setZoom(next)
}
export const setSaturation = (saturation: number | null) => useReading.setState({ saturation: saturation === 100 ? null : saturation })

// CSS reads <html data-reading data-contrast data-compact data-underline data-compact-av data-read-size data-read-line> and --lm-read-size / --lm-read-line / --lm-group-gap.
function apply(s: ReadingState) {
  const root = document.documentElement
  root.dataset.reading = s.reading ? 'on' : 'off'
  root.dataset.contrast = s.contrast ? 'on' : 'off'
  root.dataset.compact = s.compact ? 'on' : 'off'
  root.dataset.underline = s.underline ? 'on' : 'off'
  root.dataset.compactAv = s.compactAvatars ? 'on' : 'off'
  root.dataset.nameColor = s.nameColor
  if (s.size == null) {
    delete root.dataset.readSize
    root.style.removeProperty('--lm-read-size')
  } else {
    root.dataset.readSize = ''
    root.style.setProperty('--lm-read-size', `${s.size}px`)
  }
  if (s.line == null) {
    delete root.dataset.readLine
    root.style.removeProperty('--lm-read-line')
  } else {
    root.dataset.readLine = ''
    root.style.setProperty('--lm-read-line', `${s.line}`)
  }
  // The filter makes <html> the containing block of fixed layers; the page never scrolls, so they stay put.
  if (s.saturation == null) root.style.removeProperty('filter')
  else root.style.filter = `saturate(${s.saturation}%)`
  desktopZoom()?.(s.zoom ?? 1)
  if (s.gap == null) root.style.removeProperty('--lm-group-gap')
  else root.style.setProperty('--lm-group-gap', `${s.gap}px`)
}
apply(useReading.getState())
// The desktop app hands Ctrl +/−/0 over from its main process (before its own menu would zoom).
let onZoomed: ((zoom: number | null) => void) | null = null
/** Who tells the user the new zoom after a key (navKeys flashes it). */
export const onZoomKey = (cb: (zoom: number | null) => void) => void (onZoomed = cb)
const offZoomKey = bridge()?.onZoomKey?.((dir) => {
  stepZoom(dir)
  onZoomed?.(useReading.getState().zoom)
})
// A module swap while developing would add a second listener: every key would step twice.
import.meta.hot?.dispose(() => offZoomKey?.())
useReading.subscribe((s) => {
  apply(s)
  save('lumen.read.size', s.size)
  save('lumen.read.line', s.line)
  save('lumen.read.gap', s.gap)
  save('lumen.read.saturation', s.saturation)
  save('lumen.read.speechRate', s.speechRate)
  save('lumen.read.nameColor', s.nameColor)
  save('lumen.read.zoom', s.zoom)
  save('lumen.read.shrinkUploads', s.shrinkUploads)
  save('lumen.read.contrast', s.contrast)
  save('lumen.read.compact', s.compact)
  save('lumen.read.spoilers', s.spoilers)
  save('lumen.read.embeds', s.embeds)
  save('lumen.read.animEmoji', s.animEmoji)
  save('lumen.read.reactions', s.reactions)
  save('lumen.read.stickerHints', s.stickerHints)
  save('lumen.read.underline', s.underline)
  save('lumen.read.typing', s.typing)
  save('lumen.read.spellcheck', s.spellcheck)
  save('lumen.read.sendButton', s.sendButton)
  save('lumen.read.compactAvatars', s.compactAvatars)
  save('lumen.read.gifs', s.gifs)
  save('lumen.read.clock12', s.clock12)
  save('lumen.read.nameStyles', s.nameStyles)
})
