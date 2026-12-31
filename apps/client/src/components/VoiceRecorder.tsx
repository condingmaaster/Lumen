// Voice messages as on Discord's phone app: record in the composer, send as a sound file (an ordinary
// attachment, played in the chat by the file card). Has nothing to do with the voice channels' audio.

import { Mic, SendHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from '../lib/toast'
import { hasOpenLayer } from './Overlay'

/** A voice message stops (and goes out) by itself after this long. */
const MAX_SECS = 5 * 60

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** The recording bar over the composer's input row. It records from mounting until sent or thrown away. */
export function VoiceRecorder({ onSend, onClose }: { onSend: (file: File) => void; onClose: () => void }) {
  const [state, setState] = useState<'starting' | 'recording' | 'denied'>('starting')
  const [secs, setSecs] = useState(0)
  const rec = useRef<MediaRecorder | null>(null)
  const started = useRef(0)
  const send = useRef(onSend)
  send.current = onSend
  const close = useRef(onClose)
  close.current = onClose
  // Only a stop the user asked for sends; the browser ending the recording (microphone unplugged) does not.
  const wanted = useRef(false)

  const finish = (keep: boolean) => {
    const r = rec.current
    if (r && r.state !== 'inactive') {
      wanted.current = keep
      if (!keep) r.onstop = () => r.stream.getTracks().forEach((t) => t.stop())
      r.stop()
    }
    close.current()
  }
  const finishRef = useRef(finish)
  finishRef.current = finish

  useEffect(() => {
    let live = true
    let tick: ReturnType<typeof setInterval> | undefined
    const chunks: Blob[] = []
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(
      (stream) => {
        if (!live) return stream.getTracks().forEach((t) => t.stop())
        const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
        let r: MediaRecorder
        try {
          r = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48_000 } : undefined)
        } catch {
          // No usable recorder: the microphone must not stay open behind a bar that never starts.
          stream.getTracks().forEach((t) => t.stop())
          toast('Aufnehmen klappt hier gerade nicht.', { kind: 'error' })
          return close.current()
        }
        r.ondataavailable = (e) => e.data.size && chunks.push(e.data)
        r.onstop = () => {
          stream.getTracks().forEach((t) => t.stop())
          if (!wanted.current) {
            toast('Die Aufnahme wurde unterbrochen (Mikrofon weg?) und nicht gesendet.', { kind: 'error' })
            return close.current()
          }
          const mime = (r.mimeType || type || 'audio/webm').split(';')[0]
          const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'weba'
          const now = new Date()
          const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`
          send.current(new File(chunks, `Sprachnachricht-${stamp}.${ext}`, { type: mime }))
        }
        try {
          r.start(1000)
        } catch {
          stream.getTracks().forEach((t) => t.stop())
          toast('Aufnehmen klappt hier gerade nicht.', { kind: 'error' })
          return close.current()
        }
        rec.current = r
        started.current = Date.now()
        setState('recording')
        tick = setInterval(() => {
          const s = Math.floor((Date.now() - started.current) / 1000)
          setSecs(s)
          if (s >= MAX_SECS) finishRef.current(true)
        }, 250)
      },
      () => live && setState('denied'),
    )
    // Esc throws the recording away (and stays away from the chat's own Esc).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || hasOpenLayer()) return
      e.preventDefault()
      e.stopImmediatePropagation()
      finishRef.current(false)
    }
    addEventListener('keydown', onKey, true)
    return () => {
      live = false
      clearInterval(tick)
      removeEventListener('keydown', onKey, true)
      // Unmounted mid-recording (channel switch): nothing is sent.
      const r = rec.current
      if (r && r.state !== 'inactive') {
        r.onstop = () => r.stream.getTracks().forEach((t) => t.stop())
        r.stop()
      }
    }
  }, [])

  return (
    <div role="group" aria-label="Sprachnachricht" className="absolute inset-0 z-10 flex items-center gap-3 rounded-[inherit] bg-surface px-3 animate-in">
      <button onClick={() => finish(false)} className="rounded-lg p-1.5 text-faint transition-colors hover:bg-surface-2 hover:text-danger" title="Verwerfen (Esc)">
        <Trash2 size={20} />
      </button>
      {state === 'denied' ? (
        <span className="flex-1 text-sm text-danger">Kein Zugriff aufs Mikrofon. Erlaube es in den Einstellungen des Geräts oder Browsers.</span>
      ) : (
        <span className="flex flex-1 items-center gap-2 text-sm" aria-live="polite">
          <span className={`h-2.5 w-2.5 rounded-full bg-danger ${state === 'recording' ? 'animate-pulse' : 'opacity-40'}`} />
          <span className="font-mono tabular-nums text-fg">{clock(secs)}</span>
          <span className="truncate text-faint">{state === 'recording' ? 'Aufnahme läuft …' : 'Mikrofon wird geöffnet …'}</span>
        </span>
      )}
      <button
        onClick={() => {
          // Shorter than a second is almost always a slip.
          if (Date.now() - started.current < 1000) return finish(false)
          finish(true)
        }}
        disabled={state !== 'recording'}
        className="rounded-lg bg-accent p-1.5 text-on-accent shadow-glow transition-all hover:bg-accent-hover disabled:opacity-30 disabled:shadow-none"
        title="Sprachnachricht senden"
      >
        <SendHorizontal size={18} />
      </button>
    </div>
  )
}

export function MicButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className="group/mic rounded-lg p-1.5 text-faint transition-colors hover:text-fg disabled:opacity-40" title="Sprachnachricht aufnehmen">
      <Mic size={20} className="transition-transform group-hover/mic:scale-110" />
    </button>
  )
}
