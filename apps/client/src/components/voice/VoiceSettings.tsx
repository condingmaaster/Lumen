import { Camera, Headphones, Keyboard, Mic, Play, RotateCcw, Square, Volume2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { usePrefs } from '../../lib/prefs'
import { playSound, startLoop } from '../../lib/sounds'
import type { SoundName } from '../../lib/sounds'
import {
  createDenoiser,
  DEFAULT_VOICE_SETTINGS,
  micConstraints,
  mouseButtonCode,
  setPttCaptureActive,
  updateVoiceSettings,
  useAiNoiseStatus,
  useVoice,
  useVoiceSettings,
  vadThresholdDb,
} from '../../lib/voice'
import type { Denoiser, PttKey } from '../../lib/voice'

/* ------------------------------------------------------------ primitives */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-7">
      <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-faint">{title}</h3>
      {children}
    </section>
  )
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-sm font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  )
}

function Switch({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  description?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-card px-3 py-2.5 text-left transition-colors hover:bg-surface-2"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </span>
      <span
        className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-surface-2 ring-1 ring-line'}`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  )
}

function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  label,
}: {
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  format: (v: number) => string
  label: string
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-w-0 flex-1 accent-[var(--lm-accent)]"
      />
      <span className="w-12 shrink-0 text-right text-sm tabular-nums text-muted">{format(value)}</span>
    </div>
  )
}

const selectCls =
  'w-full truncate rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg outline-none transition-colors hover:border-accent/50 focus:border-accent disabled:opacity-50'

/* ------------------------------------------------------------ devices */

function useDevices() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const refresh = useCallback(async () => {
    try {
      setDevices(await navigator.mediaDevices.enumerateDevices())
    } catch {
      setDevices([])
    }
  }, [])
  useEffect(() => {
    void refresh()
    const md = navigator.mediaDevices
    md?.addEventListener?.('devicechange', refresh)
    return () => md?.removeEventListener?.('devicechange', refresh)
  }, [refresh])
  return { devices, refresh }
}

function deviceLabel(d: MediaDeviceInfo, i: number, fallback: string) {
  if (d.deviceId === 'default') return d.label ? d.label.replace(/^Default - /, 'Standard – ') : 'Standard'
  return d.label || `${fallback} ${i + 1}`
}

function DeviceSelect({
  kind,
  devices,
  value,
  onChange,
  fallback,
  allowDefault = true,
}: {
  kind: MediaDeviceKind
  devices: MediaDeviceInfo[]
  value: string
  onChange: (id: string) => void
  fallback: string
  allowDefault?: boolean
}) {
  const list = devices.filter((d) => d.kind === kind && d.deviceId !== 'communications')
  const hasDefault = list.some((d) => d.deviceId === 'default')
  const fallbackValue = hasDefault || kind !== 'videoinput' ? 'default' : ''
  // A saved device that is no longer connected is shown (and used) as the default.
  const known = !value || value === 'default' || list.some((d) => d.deviceId === value) || !list.some((d) => d.label)
  const shown = known ? value : fallbackValue
  return (
    <select className={selectCls} value={shown} onChange={(e) => onChange(e.target.value)} disabled={list.length === 0}>
      {allowDefault && !hasDefault && <option value={kind === 'videoinput' ? '' : 'default'}>Standard</option>}
      {list.length === 0 && !allowDefault && <option value="">Keine Geräte gefunden</option>}
      {list.map((d, i) => (
        <option key={d.deviceId || i} value={d.deviceId}>
          {deviceLabel(d, i, fallback)}
        </option>
      ))}
    </select>
  )
}

/* ------------------------------------------------------------ mic meter */

const METER_MIN = -80
const dbToPct = (db: number) => Math.max(0, Math.min(100, ((db - METER_MIN) / -METER_MIN) * 100))
const pctToDb = (pct: number) => METER_MIN + (pct / 100) * -METER_MIN

/** Opens its own mic stream (with the configured device/constraints) and drives a level bar. */
function useMicMeter(active: boolean, monitor: boolean) {
  const barRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const s = useVoiceSettings()
  const constraintsKey = `${s.inputDeviceId}|${s.noiseSuppression}|${s.aiNoiseSuppression}|${s.aiNoiseModel}|${s.echoCancellation}|${s.autoGainControl}`
  const gainRef = useRef<GainNode | null>(null)
  const monitorRef = useRef<GainNode | null>(null)

  useEffect(() => {
    if (!active) return
    let stopped = false
    let stream: MediaStream | null = null
    let ctx: AudioContext | null = null
    let denoise: Denoiser | null = null
    let raf = 0
    const bar = barRef.current
    setError(null)
    ;(async () => {
      try {
        const c = micConstraints(useVoiceSettings.getState())
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: c })
        } catch (e) {
          const n = e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : ''
          // saved device unplugged → default device
          if (!c.deviceId || (n !== 'NotFoundError' && n !== 'OverconstrainedError')) throw e
          stream = await navigator.mediaDevices.getUserMedia({ audio: { ...c, deviceId: undefined } })
        }
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        // RNNoise only runs at 48 kHz (same as the real mic pipeline in lib/voice.ts).
        ctx = new AudioContext({ sampleRate: 48000 })
        const st = useVoiceSettings.getState()
        const sink = (ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> }).setSinkId
        if (sink && st.outputDeviceId !== 'default') void sink.call(ctx, st.outputDeviceId).catch(() => {})
        const src = ctx.createMediaStreamSource(stream)
        const gain = ctx.createGain()
        gain.gain.value = st.inputVolume / 100
        gainRef.current = gain
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 1024
        const mon = ctx.createGain()
        mon.gain.value = 0
        monitorRef.current = mon
        // Same AI filter as in voice, so the test sounds like what the others hear.
        let input: AudioNode = src
        if (st.aiNoiseSuppression) {
          try {
            const dn = await createDenoiser(ctx, stream.getAudioTracks()[0])
            if (stopped) return dn.destroy()
            denoise = dn
            input = dn.output
          } catch (e) {
            console.warn('[voice] mic test without AI noise suppression', e)
          }
        }
        input.connect(gain)
        gain.connect(analyser)
        gain.connect(mon).connect(ctx.destination)
        const buf = new Float32Array(analyser.fftSize)
        let smooth = METER_MIN
        let lastOver = false
        const tick = () => {
          analyser.getFloatTimeDomainData(buf)
          let sum = 0
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
          const db = 20 * Math.log10(Math.sqrt(sum / buf.length) || 1e-5)
          smooth = db > smooth ? db : smooth * 0.85 + db * 0.15
          if (barRef.current) barRef.current.style.width = `${dbToPct(smooth)}%`
          const o = db > vadThresholdDb(useVoiceSettings.getState())
          if (o !== lastOver) {
            lastOver = o
            setOver(o)
          }
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch (e) {
        const n = e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : ''
        setError(
          n === 'NotAllowedError'
            ? 'Mikrofon-Zugriff wurde verweigert. Erlaube ihn in den Browser- bzw. Systemeinstellungen.'
            : n === 'NotFoundError' || n === 'OverconstrainedError'
              ? 'Kein Mikrofon gefunden.'
              : 'Mikrofon konnte nicht geöffnet werden.',
        )
      }
    })()
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      denoise?.destroy()
      void ctx?.close().catch(() => {})
      gainRef.current = null
      monitorRef.current = null
      if (bar) bar.style.width = '0%'
      setOver(false)
    }
  }, [active, constraintsKey])

  // live gain / monitor without reopening the device
  useEffect(() => {
    if (gainRef.current) gainRef.current.gain.value = s.inputVolume / 100
  }, [s.inputVolume])
  useEffect(() => {
    if (monitorRef.current) monitorRef.current.gain.value = monitor ? s.outputVolume / 100 : 0
  }, [monitor, s.outputVolume])

  return { barRef, error, over }
}

/* ------------------------------------------------------------ record test */

const REC_SECONDS = 6
type RecPhase = 'idle' | 'recording' | 'ready'
type Take = 'raw' | 'filtered'

/**
 * Voice-like test signal for the echo test (stands in for a friend talking through your speakers):
 * formant-filtered syllables with pauses. A continuous buzz would be treated as noise by the AI filter
 * and drag your own voice down with it, which a real friend's voice doesn't.
 */
function playEchoProbe(ctx: AudioContext, seconds: number) {
  const out = ctx.createGain()
  out.gain.value = 0.3
  out.connect(ctx.destination)
  const vowels = [
    [800, 1200, 2500],
    [300, 2300, 3000],
    [500, 900, 2400],
    [400, 2000, 2600],
    [650, 1100, 2450],
  ]
  let t = ctx.currentTime + 0.3
  const stopAt = ctx.currentTime + seconds - 0.3
  let k = 0
  while (t < stopAt) {
    const words = 2 + (k % 3)
    for (let w = 0; w < words && t < stopAt; w++) {
      const syl = 0.14 + ((k * 37) % 10) / 100
      const f0 = 130 + ((k * 53) % 40)
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(f0, t)
      osc.frequency.linearRampToValueAtTime(f0 * (k % 2 ? 0.9 : 1.1), t + syl)
      const env = ctx.createGain()
      env.gain.setValueAtTime(0, t)
      env.gain.linearRampToValueAtTime(1, t + 0.03)
      env.gain.setValueAtTime(1, t + syl - 0.04)
      env.gain.linearRampToValueAtTime(0, t + syl)
      vowels[k % vowels.length].forEach((f, i) => {
        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.frequency.value = f
        bp.Q.value = 8
        const g = ctx.createGain()
        g.gain.value = [4, 2, 1][i]
        osc.connect(bp).connect(g).connect(env)
      })
      env.connect(out)
      osc.start(t)
      osc.stop(t + syl)
      t += syl + 0.04
      k++
    }
    t += 0.35
  }
}

/**
 * Discord-style "record, then listen" test: works without headphones because nothing is played
 * while recording. One take is recorded twice at once – with and without the AI filter – so you can
 * compare. The optional echo test plays a probe sound through your speakers during the take: if you
 * can hear it in the playback, the others would hear themselves too.
 */
function RecordTest({ disabled }: { disabled: boolean }) {
  const [phase, setPhase] = useState<RecPhase>('idle')
  const [left, setLeft] = useState(0)
  const [echo, setEcho] = useState(false)
  const [playing, setPlaying] = useState<Take | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hadAi, setHadAi] = useState(true)
  const urls = useRef<Partial<Record<Take, string>>>({})
  const player = useRef<HTMLAudioElement | null>(null)
  const abort = useRef<(() => void) | null>(null)

  const clearTakes = () => {
    Object.values(urls.current).forEach((u) => u && URL.revokeObjectURL(u))
    urls.current = {}
  }
  const stopPlayback = () => {
    player.current?.pause()
    player.current = null
    setPlaying(null)
  }
  useEffect(
    () => () => {
      abort.current?.()
      stopPlayback()
      clearTakes()
    },
    [],
  )

  const record = async () => {
    stopPlayback()
    clearTakes()
    setError(null)
    const st = useVoiceSettings.getState()
    let stream: MediaStream | null = null
    let ctx: AudioContext | null = null
    let denoise: Denoiser | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    let cancelled = false
    const cleanup = () => {
      clearInterval(timer)
      stream?.getTracks().forEach((t) => t.stop())
      denoise?.destroy()
      void ctx?.close().catch(() => {})
      abort.current = null
    }
    abort.current = () => {
      cancelled = true
      cleanup()
    }
    try {
      const c = micConstraints(st)
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: c })
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { ...c, deviceId: undefined } })
      }
      if (cancelled) return cleanup()
      ctx = new AudioContext({ sampleRate: 48000 })
      const sink = (ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> }).setSinkId
      if (sink && st.outputDeviceId !== 'default') await sink.call(ctx, st.outputDeviceId).catch(() => {})
      const src = ctx.createMediaStreamSource(stream)
      const gain = ctx.createGain()
      gain.gain.value = st.inputVolume / 100
      src.connect(gain)
      const rawDest = ctx.createMediaStreamDestination()
      gain.connect(rawDest)
      const filtDest = ctx.createMediaStreamDestination()
      let ai = false
      try {
        denoise = await createDenoiser(ctx, stream.getAudioTracks()[0])
        const filtGain = ctx.createGain()
        filtGain.gain.value = st.inputVolume / 100
        denoise.output.connect(filtGain).connect(filtDest)
        ai = true
      } catch (e) {
        console.warn('[voice] record test without AI filter', e)
      }
      if (cancelled) return cleanup()
      setHadAi(ai)
      const takes: [Take, MediaStream][] = [['raw', rawDest.stream]]
      if (ai) takes.push(['filtered', filtDest.stream])
      const done = takes.map(
        ([name, ms]) =>
          new Promise<void>((resolve) => {
            const rec = new MediaRecorder(ms)
            const chunks: Blob[] = []
            rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
            rec.onstop = () => {
              if (!cancelled) urls.current[name] = URL.createObjectURL(new Blob(chunks, { type: rec.mimeType }))
              resolve()
            }
            rec.start()
            setTimeout(() => rec.state !== 'inactive' && rec.stop(), REC_SECONDS * 1000)
          }),
      )
      if (echo) playEchoProbe(ctx, REC_SECONDS)
      setPhase('recording')
      setLeft(REC_SECONDS)
      const start = Date.now()
      timer = setInterval(() => setLeft(Math.max(0, REC_SECONDS - Math.floor((Date.now() - start) / 1000))), 200)
      await Promise.all(done)
      cleanup()
      if (!cancelled) setPhase('ready')
    } catch (e) {
      cleanup()
      const n = e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : ''
      setError(n === 'NotAllowedError' ? 'Mikrofon-Zugriff wurde verweigert.' : 'Aufnahme nicht möglich.')
      setPhase('idle')
    }
  }

  const play = (take: Take) => {
    const url = urls.current[take]
    if (!url) return
    if (playing === take) return stopPlayback()
    stopPlayback()
    const a = new Audio(url)
    const st = useVoiceSettings.getState()
    a.volume = Math.min(1, st.outputVolume / 100)
    const sinkable = a as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }
    if (sinkable.setSinkId && st.outputDeviceId !== 'default') void sinkable.setSinkId(st.outputDeviceId).catch(() => {})
    a.onended = () => player.current === a && stopPlayback()
    player.current = a
    setPlaying(take)
    void a.play().catch(() => stopPlayback())
  }

  const btn = 'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50'
  return (
    <div className="mt-3 rounded-card border border-line bg-surface p-4">
      <div className="text-sm font-semibold">Aufnahme-Test (ohne Kopfhörer)</div>
      <div className="mt-0.5 text-xs text-muted">
        {error ??
          (phase === 'recording'
            ? `Nimmt auf … noch ${left} s. Sprich und mach Geräusche (tippen, klopfen, Lüfter).`
            : phase === 'ready'
              ? 'Hör dir beide Versionen an. So klingst du für die anderen.'
              : `Nimmt ${REC_SECONDS} Sekunden auf, danach kannst du dich anhören – einmal mit, einmal ohne KI-Filter.`)}
      </div>
      <label className="mt-3 flex cursor-pointer items-start gap-2 text-xs text-muted">
        <input
          type="checkbox"
          checked={echo}
          disabled={phase === 'recording'}
          onChange={(e) => setEcho(e.target.checked)}
          className="mt-0.5 accent-[var(--lm-accent)]"
        />
        <span>
          <span className="font-medium text-fg">Echo-Test:</span> Während der Aufnahme spielt Lumen eine künstliche Stimme über deine Lautsprecher – so, als würde
          ein Freund reden. Hörst du sie nachher deutlich in der Aufnahme, würden sich die anderen bei dir doppelt hören.
        </span>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled || phase === 'recording'}
          onClick={() => void record()}
          className={`${btn} ${phase === 'recording' ? 'bg-danger text-white' : 'bg-accent text-on-accent hover:bg-accent-hover'}`}
        >
          {phase === 'recording' ? <Square size={14} /> : <Mic size={15} />}
          {phase === 'recording' ? `Aufnahme … ${left}` : phase === 'ready' ? 'Neu aufnehmen' : 'Aufnahme starten'}
        </button>
        {phase === 'ready' && (
          <>
            {hadAi && (
              <button type="button" onClick={() => play('filtered')} className={`${btn} ${playing === 'filtered' ? 'bg-success text-white' : 'bg-surface-2 hover:bg-elevated'}`}>
                {playing === 'filtered' ? <Square size={14} /> : <Play size={15} />} Mit KI-Filter
              </button>
            )}
            <button type="button" onClick={() => play('raw')} className={`${btn} ${playing === 'raw' ? 'bg-warning text-white' : 'bg-surface-2 hover:bg-elevated'}`}>
              {playing === 'raw' ? <Square size={14} /> : <Play size={15} />} Ohne KI-Filter
            </button>
          </>
        )}
      </div>
      {phase === 'ready' && !hadAi && <div className="mt-2 text-xs text-danger">Der KI-Filter konnte nicht gestartet werden – nur die ungefilterte Aufnahme ist da.</div>}
    </div>
  )
}

/* ------------------------------------------------------------ keybind */

const KEY_NAMES: Record<string, string> = {
  Space: 'Leertaste',
  ShiftLeft: 'Umschalt links',
  ShiftRight: 'Umschalt rechts',
  ControlLeft: 'Strg links',
  ControlRight: 'Strg rechts',
  AltLeft: 'Alt',
  AltRight: 'Alt Gr',
  MetaLeft: 'Meta',
  MetaRight: 'Meta rechts',
  CapsLock: 'Feststelltaste',
  Tab: 'Tab',
  Backquote: '^',
  Enter: 'Enter',
  Mouse3: 'Mausrad-Klick',
  Mouse4: 'Maustaste 4',
  Mouse5: 'Maustaste 5',
}

function keyLabel(e: KeyboardEvent): string {
  if (KEY_NAMES[e.code]) return KEY_NAMES[e.code]
  if (/^Key[A-Z]$/.test(e.code)) return e.key.length === 1 ? e.key.toUpperCase() : e.code.slice(3)
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5)
  if (/^Numpad/.test(e.code)) return `Num ${e.code.slice(6)}`
  if (/^F\d+$/.test(e.code)) return e.code
  return e.key.length === 1 ? e.key.toUpperCase() : e.key || e.code
}

function KeybindCapture({ value, onChange }: { value: PttKey | null; onChange: (k: PttKey | null) => void }) {
  const [capturing, setCapturing] = useState(false)

  useEffect(() => {
    if (!capturing) return
    setPttCaptureActive(true)
    const done = (k: PttKey | null | undefined) => {
      if (k !== undefined) onChange(k)
      setCapturing(false)
    }
    const key = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') return done(undefined)
      done({ code: e.code, label: keyLabel(e) })
    }
    const mouse = (e: MouseEvent) => {
      const code = mouseButtonCode(e.button)
      if (!code) return
      e.preventDefault()
      done({ code, label: KEY_NAMES[code] })
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('mousedown', mouse, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('mousedown', mouse, true)
      setPttCaptureActive(false)
    }
  }, [capturing, onChange])

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setCapturing((c) => !c)}
        className={`flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 text-left text-sm transition-colors ${
          capturing ? 'border-danger bg-danger/10 text-danger' : 'border-line bg-surface hover:border-accent/50'
        }`}
      >
        <Keyboard size={16} className="shrink-0 opacity-70" />
        {capturing ? (
          <span className="truncate animate-pulse">Drück eine Taste… (Esc bricht ab)</span>
        ) : value ? (
          <kbd className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-sans text-xs font-semibold">{value.label}</kbd>
        ) : (
          <span className="truncate text-muted">Keine Taste festgelegt</span>
        )}
      </button>
      <button
        type="button"
        onClick={() => setCapturing((c) => !c)}
        className="h-10 shrink-0 rounded-lg bg-surface-2 px-3 text-sm font-medium hover:bg-elevated"
      >
        {capturing ? 'Abbrechen' : value ? 'Ändern' : 'Festlegen'}
      </button>
    </div>
  )
}

/* ------------------------------------------------------------ camera preview */

function CameraPreview({ deviceId }: { deviceId: string }) {
  const [on, setOn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (!on) return
    let stream: MediaStream | null = null
    let stopped = false
    const video = ref.current
    setError(null)
    navigator.mediaDevices
      .getUserMedia({ video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: 1280, height: 720 } })
      .then((s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop())
        stream = s
        if (video) video.srcObject = s
      })
      .catch((e) => {
        const n = e?.name
        setError(n === 'NotAllowedError' ? 'Kamera-Zugriff verweigert.' : n === 'NotFoundError' ? 'Keine Kamera gefunden.' : 'Kamera konnte nicht gestartet werden.')
        setOn(false)
      })
    return () => {
      stopped = true
      stream?.getTracks().forEach((t) => t.stop())
      if (video) video.srcObject = null
    }
  }, [on, deviceId])

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-card border border-line bg-black/40">
      {on ? (
        <video ref={ref} autoPlay playsInline muted className="h-full w-full object-cover" style={{ transform: 'scaleX(-1)' }} />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-full bg-accent-soft text-accent">
            <Camera size={26} />
          </div>
          {error && <div className="px-4 text-sm text-danger">{error}</div>}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOn((o) => !o)}
        className={`absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold shadow-lg transition-all active:scale-95 ${
          on ? 'bg-black/60 text-white hover:bg-black/75' : 'bg-accent text-on-accent hover:bg-accent-hover'
        }`}
      >
        {on ? <Square size={14} /> : <Play size={14} />} {on ? 'Vorschau beenden' : 'Kamera testen'}
      </button>
    </div>
  )
}

/* ------------------------------------------------------------ page */

const sinkSupported = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype

/** Content of the "Sprache & Video" settings page. */
export function VoiceSettings() {
  const s = useVoiceSettings()
  const sounds = usePrefs((p) => p.sounds)
  const setPrefs = usePrefs((p) => p.set)
  const { devices, refresh } = useDevices()
  const [permError, setPermError] = useState<string | null>(null)
  const [monitor, setMonitor] = useState(false)
  const hasMic = devices.some((d) => d.kind === 'audioinput')
  const granted = devices.some((d) => d.kind === 'audioinput' && d.label)
  const meter = useMicMeter(granted, monitor)
  const threshold = vadThresholdDb(s)

  const askPermission = async () => {
    setPermError(null)
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: true })
      st.getTracks().forEach((t) => t.stop())
      await refresh()
    } catch {
      setPermError('Zugriff wurde verweigert. Erlaube das Mikrofon in den Browser- bzw. Systemeinstellungen.')
    }
  }

  const setKey = useCallback((k: PttKey | null) => updateVoiceSettings({ pttKey: k }), [])
  const desktopPtt = !!(window as unknown as { lumenDesktop?: { registerPttHotkey?: unknown } }).lumenDesktop?.registerPttHotkey

  return (
    <div className="animate-in">
      <Section title="Geräte">
        {!granted && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-card border border-accent/30 bg-accent-soft px-4 py-3">
            <div className="min-w-0 text-sm">
              <div className="font-semibold">{hasMic ? 'Mikrofon-Zugriff nötig' : 'Kein Mikrofon erkannt'}</div>
              <div className="text-muted">
                {permError ?? 'Damit du deine Geräte auswählen und testen kannst, braucht Lumen Zugriff auf dein Mikrofon.'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void askPermission()}
              className="shrink-0 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover"
            >
              Zugriff erlauben
            </button>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Eingabegerät">
            <DeviceSelect
              kind="audioinput"
              devices={devices}
              value={s.inputDeviceId}
              onChange={(id) => updateVoiceSettings({ inputDeviceId: id })}
              fallback="Mikrofon"
            />
          </Field>
          <Field label="Ausgabegerät" hint={sinkSupported ? undefined : 'Wird von diesem Browser nicht unterstützt – es wird das Systemgerät genutzt.'}>
            {sinkSupported ? (
              <DeviceSelect
                kind="audiooutput"
                devices={devices}
                value={s.outputDeviceId}
                onChange={(id) => updateVoiceSettings({ outputDeviceId: id })}
                fallback="Lautsprecher"
              />
            ) : (
              <select className={selectCls} disabled>
                <option>Standard</option>
              </select>
            )}
          </Field>
          <Field label="Eingabelautstärke">
            <Slider
              label="Eingabelautstärke"
              value={s.inputVolume}
              min={0}
              max={200}
              onChange={(v) => updateVoiceSettings({ inputVolume: v })}
              format={(v) => `${v}%`}
            />
          </Field>
          <Field label="Ausgabelautstärke">
            <Slider
              label="Ausgabelautstärke"
              value={s.outputVolume}
              min={0}
              max={200}
              onChange={(v) => updateVoiceSettings({ outputVolume: v })}
              format={(v) => `${v}%`}
            />
          </Field>
        </div>

        <div className="mt-4 rounded-card border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold">Mikrofontest</div>
              <div className="text-xs text-muted">
                {meter.error ?? (granted ? 'Sag etwas – der Balken zeigt deinen Pegel.' : 'Erlaube zuerst den Mikrofon-Zugriff.')}
              </div>
            </div>
            <button
              type="button"
              disabled={!granted}
              onClick={() => setMonitor((m) => !m)}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
                monitor ? 'bg-danger text-white hover:brightness-110' : 'bg-surface-2 hover:bg-elevated'
              }`}
              title="Hör dich selbst (Kopfhörer empfohlen)"
            >
              <Headphones size={15} /> {monitor ? 'Abhören beenden' : 'Selbst abhören'}
            </button>
          </div>
          <div className="relative h-3 overflow-hidden rounded-full bg-surface-2">
            <div
              ref={meter.barRef}
              className={`absolute inset-y-0 left-0 rounded-full transition-colors duration-75 ${
                s.mode === 'vad' && meter.over ? 'bg-success' : s.mode === 'vad' ? 'bg-warning' : 'bg-success'
              }`}
              style={{ width: '0%' }}
            />
            {s.mode === 'vad' && (
              <div className="absolute inset-y-0 w-0.5 bg-fg/80" style={{ left: `${dbToPct(threshold)}%` }} title="Schwelle" />
            )}
          </div>
        </div>
        <RecordTest disabled={!granted} />
      </Section>

      <Section title="Eingabemodus">
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ['vad', 'Sprachaktivierung', 'Dein Mikro geht automatisch an, wenn du sprichst.', Mic],
              ['ptt', 'Push-to-Talk', 'Dein Mikro ist nur an, solange du die Taste hältst.', Keyboard],
            ] as const
          ).map(([id, title, desc, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => updateVoiceSettings({ mode: id })}
              className={`flex items-start gap-3 rounded-card border p-3.5 text-left transition-all ${
                s.mode === id ? 'border-accent bg-accent-soft ring-2 ring-accent/30' : 'border-line bg-surface hover:border-accent/40'
              }`}
            >
              <span
                className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${
                  s.mode === id ? 'border-accent' : 'border-faint'
                }`}
              >
                {s.mode === id && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  <Icon size={15} /> {title}
                </span>
                <span className="mt-0.5 block text-xs text-muted">{desc}</span>
              </span>
            </button>
          ))}
        </div>

        {s.mode === 'vad' ? (
          <div className="mt-4 rounded-card border border-line bg-surface p-2">
            <Switch
              checked={s.vadAuto}
              onChange={(v) => updateVoiceSettings({ vadAuto: v })}
              label="Empfindlichkeit automatisch festlegen"
              description="Lumen entscheidet selbst, ab wann du sprichst."
            />
            {!s.vadAuto && (
              <div className="px-3 pb-2 pt-1">
                <div className="mb-1.5 flex justify-between text-xs text-muted">
                  <span>Empfindlichkeit</span>
                  <span className="tabular-nums">{Math.round(s.vadThreshold)} dB</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={0.5}
                  value={dbToPct(s.vadThreshold)}
                  onChange={(e) => updateVoiceSettings({ vadThreshold: Math.round(pctToDb(Number(e.target.value))) })}
                  aria-label="Empfindlichkeit"
                  className="w-full accent-[var(--lm-accent)]"
                />
                <div className="text-xs text-faint">
                  Alles rechts von der Markierung im Mikrofontest wird übertragen – grün heißt: du wirst gehört.
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 grid gap-4 rounded-card border border-line bg-surface p-4 sm:grid-cols-2">
            <Field
              label="Tastenbelegung"
              hint={
                desktopPtt
                  ? 'Funktioniert auch, wenn Lumen im Hintergrund ist.'
                  : 'Funktioniert, solange das Lumen-Fenster aktiv ist.'
              }
            >
              <KeybindCapture value={s.pttKey} onChange={setKey} />
            </Field>
            <Field label="Verzögerung beim Loslassen">
              <Slider
                label="Verzögerung beim Loslassen"
                value={s.pttReleaseMs}
                min={0}
                max={1000}
                step={20}
                onChange={(v) => updateVoiceSettings({ pttReleaseMs: v })}
                format={(v) => `${v} ms`}
              />
            </Field>
          </div>
        )}
      </Section>

      <Section title="Sprachverarbeitung">
        <div className="rounded-card border border-line bg-surface p-1">
          <Switch
            checked={s.aiNoiseSuppression}
            onChange={(v) => updateVoiceSettings({ aiNoiseSuppression: v })}
            label="KI-Rauschunterdrückung"
            description="Entfernt Tastatur, Lüfter, Hund & Co. mit einem neuronalen Netz – läuft komplett auf deinem Gerät, wie Krisp bei Discord."
          />
          {s.aiNoiseSuppression && (
            <div className="grid grid-cols-2 gap-2 px-3 pb-2">
              {(
                [
                  ['rnnoise', 'Wie OBS (empfohlen)', 'RNNoise + Noise Gate, Kompressor und Limiter – klar und natürlich.'],
                  ['dfn', 'DeepFilterNet (extra stark)', 'Entfernt noch mehr, kann die Stimme aber leicht verfärben.'],
                ] as const
              ).map(([id, title, desc]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateVoiceSettings({ aiNoiseModel: id })}
                  className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                    s.aiNoiseModel === id ? 'border-accent bg-accent-soft' : 'border-line hover:border-accent/40'
                  }`}
                >
                  <div className="text-sm font-semibold">{title}</div>
                  <div className="text-xs text-muted">{desc}</div>
                </button>
              ))}
            </div>
          )}
          {s.aiNoiseSuppression && <AiNoiseBadge />}
          {!s.aiNoiseSuppression && (
            <Switch
              checked={s.noiseSuppression}
              onChange={(v) => updateVoiceSettings({ noiseSuppression: v })}
              label="Einfache Rauschunterdrückung"
              description="Der eingebaute Filter des Browsers. Schwächer als die KI-Variante."
            />
          )}
          <Switch
            checked={s.echoCancellation}
            onChange={(v) => updateVoiceSettings({ echoCancellation: v })}
            label="Echounterdrückung"
            description="Verhindert, dass andere sich über deine Lautsprecher selbst hören."
          />
          <Switch
            checked={s.autoGainControl}
            onChange={(v) => updateVoiceSettings({ autoGainControl: v })}
            label="Automatische Verstärkung"
            description="Gleicht zu leise oder zu laute Stimme automatisch aus."
          />
        </div>
      </Section>

      <Section title="Video">
        <div className="grid gap-4 sm:grid-cols-[1fr_1.3fr] sm:items-start">
          <Field label="Kamera">
            <DeviceSelect
              kind="videoinput"
              devices={devices}
              value={s.videoDeviceId}
              onChange={(id) => updateVoiceSettings({ videoDeviceId: id })}
              fallback="Kamera"
            />
          </Field>
          <CameraPreview deviceId={s.videoDeviceId} />
        </div>
        <div className="mt-3 rounded-card border border-line bg-surface p-1">
          <Switch
            checked={s.upscaleScreens}
            onChange={(v) => updateVoiceSettings({ upscaleScreens: v })}
            label="Geteilte Bildschirme hochrechnen (bis 4K)"
            description="Rechnet Übertragungen anderer auf deinem Gerät scharf auf die angezeigte Größe hoch, z. B. im Vollbild auf 4K – wie AMD FSR. Braucht kein extra Internet, nur etwas Grafikleistung."
          />
        </div>
      </Section>

      <Section title="Sounds">
        <div className="rounded-card border border-line bg-surface p-1">
          <Switch
            checked={sounds}
            onChange={(v) => setPrefs({ sounds: v })}
            label="Soundeffekte"
            description="Töne beim Beitreten und Verlassen, Stummschalten, Anrufen und Nachrichten."
          />
          <div className="flex items-center gap-3 px-3 pb-2.5 pt-1">
            <Volume2 size={16} className="shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <Slider
                label="Lautstärke der Soundeffekte"
                value={s.soundVolume}
                min={0}
                max={100}
                onChange={(v) => updateVoiceSettings({ soundVolume: v })}
                format={(v) => `${v}%`}
              />
            </div>
            <button
              type="button"
              onClick={() => playSound('join', { force: true })}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-surface-2 px-3 py-1.5 text-sm font-medium hover:bg-elevated"
            >
              <Play size={14} /> Testton
            </button>
          </div>
          <SoundPreview />
        </div>
      </Section>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => updateVoiceSettings({ ...DEFAULT_VOICE_SETTINGS })}
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted hover:bg-surface-2 hover:text-fg"
        >
          <RotateCcw size={15} /> Auf Standard zurücksetzen
        </button>
      </div>
    </div>
  )
}

function AiNoiseBadge() {
  const { status, reason } = useAiNoiseStatus()
  const inVoice = useVoice().state === 'connected'
  const [text, cls] = !inVoice
    ? ['Wird beim nächsten Sprachkanal-Beitritt aktiv.', 'text-muted']
    : status === 'active'
      ? ['● Aktiv auf deinem Mikrofon', 'text-success']
      : status === 'failed'
        ? [`✕ Konnte nicht gestartet werden${reason ? `: ${reason}` : ''}`, 'text-danger']
        : ['Noch nicht aktiv – tritt dem Sprachkanal neu bei.', 'text-warning']
  return <p className={`px-3 pb-2 text-xs ${cls}`}>{text}</p>
}

const PREVIEW: [SoundName, string][] = [
  ['message', 'Nachricht'],
  ['mention', 'Erwähnung'],
  ['join', 'Beitreten'],
  ['leave', 'Verlassen'],
  ['userJoin', 'Jemand kommt'],
  ['userLeave', 'Jemand geht'],
  ['mute', 'Stumm'],
  ['unmute', 'Stumm aus'],
  ['deafen', 'Taub'],
  ['undeafen', 'Taub aus'],
  ['ringIncoming', 'Anruf kommt'],
  ['ringOutgoing', 'Anruf geht raus'],
  ['callEnd', 'Anruf beendet'],
]

/** Every sound once, to hear them in the settings. Rings play one round. */
function SoundPreview() {
  return (
    <div className="flex flex-wrap gap-1.5 px-3 pb-3">
      {PREVIEW.map(([name, label]) => (
        <button
          key={name}
          type="button"
          onClick={() => {
            if (name === 'ringIncoming' || name === 'ringOutgoing') {
              const stop = startLoop(name)
              setTimeout(stop, name === 'ringIncoming' ? 2300 : 2900)
            } else playSound(name, { force: true })
          }}
          className="flex items-center gap-1 rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-accent/40 hover:text-fg"
        >
          <Play size={11} /> {label}
        </button>
      ))}
    </div>
  )
}
