// Settings page "Licht": RGB lighting for HID LampArray keyboards (Lumen Desktop on Linux), in the
// spirit of Armoury Crate: devices, live preview, Lumen's own effects (each with a live preview),
// Spiel-Licht (screen sync), per-key painting, profiles, the keyboard's own hardware effects and a
// restore button that always brings back the keyboard's own setup.
// No native <select>: on Linux it ignores the dark theme (white on white), so choices are buttons.

import { Cable, Check, ChevronDown, ChevronRight, Gamepad2, Keyboard, MonitorUp, Music, Paintbrush, Play, RefreshCw, RotateCcw, Save, Square, Trash2, Wifi, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AUDIO_SOURCES, DEFAULT_GAIN, audioApps, useAudioInput } from '../lib/rgb/audio'
import type { AudioApp, AudioSource } from '../lib/rgb/audio'
import { mcBridge, rgbBridge } from '../lib/rgb/bridge'
import type { HardwareEffect, RgbDevice } from '../lib/rgb/bridge'
import { DEFAULT_EFFECT, effectInfo, hexToRgb, hsv, paintKey, rgbToHex } from '../lib/rgb/effects'
import type { Direction, EffectSettings, ScreenMode } from '../lib/rgb/effects'
import {
  applyHardwareEffect,
  confirmReplugged,
  deleteProfile,
  loadProfile,
  refreshDevices,
  restoreAll,
  saveProfile,
  saveToKeyboard,
  setDeviceEnabled,
  setLightOn,
  startScreenSync,
  updateSettings,
  useLight,
  useLightDevices,
  useLightStats,
} from '../lib/rgb/engine'
import { layoutOf } from '../lib/rgb/layout'
import { DEFAULT_MC_LAYERS, DEMO_S, MC_LAYERS, STALE_S, playDemo, useMinecraft } from '../lib/rgb/minecraft'
import type { McState } from '../lib/rgb/minecraft'
import type { Layout } from '../lib/rgb/layout'
import { useCapture } from '../lib/rgb/screen'
import { screenBridge } from '../lib/screenshare'
import type { ScreenSource } from '../lib/screenshare'
import { EffectGrid } from './LightEffects'
import { LightPreview } from './LightPreview'
import { ConfirmDialog } from './Overlay'

const message = (e: unknown) => (e instanceof Error ? e.message : 'Das hat nicht geklappt.')

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 mt-8 border-b border-line pb-2 text-xs font-bold uppercase tracking-wider text-muted">{children}</h3>
}

const smallButton =
  'inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-fg/85 transition-colors hover:border-accent/40 hover:text-fg disabled:opacity-50'
const primaryButton = 'inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-50'
const field = 'rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-sm text-fg outline-none focus:border-accent'
const colorInput = 'h-8 w-10 cursor-pointer rounded border border-line bg-transparent'

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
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

function Slider({ label, value, min, max, step = 1, show, onChange }: { label: string; value: number; min: number; max: number; step?: number; show: string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-4 py-2 text-sm">
      <span className="w-36 shrink-0 font-medium">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--lm-accent)]" />
      <output className="w-14 shrink-0 text-right text-muted tabular-nums">{show}</output>
    </label>
  )
}

/** Button group instead of a <select>; readable in every theme. */
function Choice<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup">
      {options.map(([v, label]) => (
        <button
          key={String(v)}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${value === v ? 'border-accent bg-accent-soft text-fg' : 'border-line bg-surface-2 text-fg/75 hover:text-fg'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function ColorList({ colors, onChange, max = 6 }: { colors: string[]; onChange: (c: string[]) => void; max?: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {colors.map((c, i) => (
        <span key={i} className="relative">
          <input type="color" value={c} onChange={(e) => onChange(colors.map((x, j) => (j === i ? e.target.value : x)))} className={colorInput} aria-label={`Farbe ${i + 1}`} />
          {colors.length > 1 && (
            <button onClick={() => onChange(colors.filter((_, j) => j !== i))} aria-label="Farbe entfernen" className="absolute -top-1.5 -right-1.5 grid h-4 w-4 place-items-center rounded-full bg-surface-2 text-muted hover:text-danger">
              <X size={10} />
            </button>
          )}
        </span>
      ))}
      {colors.length < max && (
        <button onClick={() => onChange([...colors, colors.at(-1) ?? '#ffffff'])} className={smallButton}>
          + Farbe
        </button>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 text-sm">
      <span className="w-36 shrink-0 font-medium">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Folded section (Tastatur-eigene Effekte, Einfach). */
function Fold({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <details className="group/f mt-8 rounded-xl border border-line bg-surface-2/40">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold hover:text-fg">
        <ChevronRight size={16} className="text-muted transition-transform group-open/f:rotate-90" />
        {title}
        {hint && <span className="text-xs font-normal text-muted">{hint}</span>}
      </summary>
      <div className="border-t border-line px-4 pb-4 pt-2">{children}</div>
    </details>
  )
}

/* ------------------------------------------------------------------ status */

/** Frames per second the keyboard gets right now (helper stats are at most a few seconds old). */
function useKeyboardFps(devices: RgbDevice[]) {
  const { fps, at } = useLightStats()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 2000)
    return () => clearInterval(id)
  }, [])
  if (now - at > 5000) return null
  const values = devices.map((d) => fps[d.id]).filter((v) => v != null)
  return values.length ? Math.round(Math.max(...values)) : null
}

function StatusCard({ devices }: { devices: RgbDevice[] }) {
  const on = useLight((s) => s.on)
  const effect = useLight((s) => s.settings.effect)
  const kfps = useKeyboardFps(devices)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const volatile = devices.some((d) => d.hwVolatile)
  const host = devices.some((d) => d.host)
  const shows = on
    ? `Lumen-Licht · ${effectInfo(effect).label}${kfps != null ? ` · ${kfps} Änderungen/s` : host ? '' : ' · wird gestartet …'}`
    : volatile
      ? 'Tastatur-eigener Effekt aus Lumen (bis zum Ab- und Anstecken)'
      : 'dein eigenes Setup'
  const restore = async () => {
    setBusy(true)
    setError(null)
    try {
      await restoreAll()
      setDone(true)
      setTimeout(() => setDone(false), 2500)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-4">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="font-medium">Lumen-Licht</div>
          <div className="text-sm text-muted">Lumen steuert die Beleuchtung deiner Tastatur. Aus = deine Tastatur zeigt wieder ihr eigenes Setup.</div>
        </div>
        <Toggle on={on} onChange={(v) => void setLightOn(v).catch((e) => setError(message(e)))} label="Lumen-Licht" />
      </div>
      <p className="mt-3 text-sm" aria-live="polite">
        Tastatur zeigt: <span className={`font-semibold ${on ? 'text-accent' : volatile ? 'text-warning' : 'text-success'}`}>{shows}</span>
      </p>
      <button
        onClick={() => void restore()}
        disabled={busy}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-[15px] font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
      >
        {done ? <Check size={18} /> : <RotateCcw size={18} />}
        {done ? 'Wiederhergestellt' : 'Vorherigen Stand wiederherstellen'}
      </button>
      <p className="mt-2 text-xs text-faint">
        Stoppt alle Effekte und das Spiel-Licht und gibt jede Taste an die Tastatur zurück. Passiert auch automatisch, wenn du Lumen schließt oder Lumen abstürzt.
        {volatile && ' Nach einem Tastatur-eigenen Effekt aus Lumen kommt dein gespeichertes Setup erst nach kurzem Ab- und Anstecken (bzw. Aus- und Einschalten) der Tastatur zurück.'}
      </p>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  )
}

/* ----------------------------------------------------------------- devices */

const prettyName = (n: string) => n.replace(/^ASUSTeK\s+/i, 'ASUS ').replace(/\b([A-Z]{2,})\b/g, (w) => (['ROG', 'ASUS', 'RGB', 'USB'].includes(w) ? w : w[0] + w.slice(1).toLowerCase()))

function DeviceList({ devices }: { devices: RgbDevice[] }) {
  const disabled = useLight((s) => s.disabled)
  const [scanning, setScanning] = useState(false)
  const rescan = async () => {
    setScanning(true)
    await refreshDevices(true)
    setScanning(false)
  }
  return (
    <>
      <Heading>Geräte</Heading>
      {devices.map((d) => (
        <div key={d.id} className="flex items-center gap-3 border-b border-line py-3 text-sm">
          <Keyboard size={22} className="shrink-0 text-muted" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{prettyName(d.name)}</div>
            <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
              <span className="inline-flex items-center gap-1">
                {d.connection === 'funk' ? <Wifi size={12} /> : <Cable size={12} />}
                {d.connection === 'funk' ? 'Funk (Empfänger)' : 'Kabel'}
              </span>
              <span>{d.lampCount} Lampen</span>
              {d.firmware && <span>Firmware {d.firmware}</span>}
              {d.hwVolatile && <span className="text-warning">Tastatur-eigener Effekt aus Lumen aktiv</span>}
            </div>
          </div>
          <Toggle on={!disabled.includes(d.id)} onChange={(v) => void setDeviceEnabled(d.id, v)} label={`${d.name} steuern`} />
        </div>
      ))}
      <p className="mt-2 text-xs text-faint">Kabel und Funk erkennt Lumen von selbst – beim Umstecken macht das Licht einfach weiter.</p>
      <button onClick={() => void rescan()} disabled={scanning} className={`${smallButton} mt-3`}>
        <RefreshCw size={13} className={scanning ? 'animate-spin' : ''} /> Neu suchen
      </button>
    </>
  )
}

function NoDevices({ error }: { error: string | null }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-4 text-sm">
      <p className="font-medium">{error ? 'Das Licht ist gerade nicht verfügbar.' : 'Keine RGB-Tastatur gefunden.'}</p>
      {error && <p className="mt-1 text-danger">{error}</p>}
      <p className="mt-2 text-muted">
        Lumen braucht eine Tastatur mit dem HID-LampArray-Standard und Schreibrechte auf ihr <code>/dev/hidraw*</code>-Gerät. Dafür einmalig eine udev-Regel anlegen, z. B.{' '}
        <code>/etc/udev/rules.d/70-lumen-rgb.rules</code>:
      </p>
      <pre className="mt-2 overflow-x-auto rounded-lg bg-black/30 p-2 text-xs">{'SUBSYSTEM=="hidraw", ATTRS{idVendor}=="0b05", ATTRS{idProduct}=="1aae|1ace", TAG+="uaccess"'}</pre>
      <p className="mt-2 text-xs text-faint">Für andere Hersteller idVendor/idProduct anpassen (siehe lsusb). Danach Tastatur neu anstecken.</p>
      <button onClick={() => void refreshDevices(true)} className={`${smallButton} mt-3`}>
        <RefreshCw size={13} /> Neu suchen
      </button>
    </div>
  )
}

/* ------------------------------------------------------------- spiel-licht */

function ScreenSync({ devices }: { devices: RgbDevice[] }) {
  const s = useLight((x) => x.settings)
  const on = useLight((x) => x.on)
  const capture = useCapture()
  const kfps = useKeyboardFps(devices)
  const bridge = screenBridge()
  const desktop = !!rgbBridge()
  const [sources, setSources] = useState<ScreenSource[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const start = (id: string | null) => {
    setError(null)
    setSources(null)
    startScreenSync(id).catch((e) => setError(useCapture.getState().message ?? message(e)))
  }
  const pick = async () => {
    if (!bridge) return start(null) // Wayland: the system asks which screen/window
    try {
      setSources((await bridge.getScreenSources({ width: 192, height: 108 })).filter((x) => x.thumbnail))
    } catch (e) {
      setError(message(e))
    }
  }
  const live = capture.state === 'live'
  const status = !desktop
    ? 'Nur in der Lumen-Desktop-App'
    : live
      ? `Bildschirm wird erfasst · ${capture.fps ?? 0} Bilder/s · Tastatur: ${on ? `Lumen-Licht${kfps != null ? ` (${kfps} Änderungen/s)` : ''}` : 'aus'}`
      : capture.state === 'starting'
        ? 'Bildschirm wird gestartet …'
        : 'Aus – die Tastatur zeigt, was auf dem Bildschirm passiert, sobald du startest.'
  return (
    <>
      <div className="rounded-lg border border-line bg-surface-2/50 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <Gamepad2 size={18} className="text-accent" />
          <span className="min-w-0 flex-1 font-medium" aria-live="polite">
            {status}
          </span>
          {live ? (
            <button onClick={() => void setLightOn(false)} className={smallButton} title="Stoppt das Spiel-Licht; die Tastatur zeigt wieder ihr eigenes Setup.">
              <Square size={13} /> Stoppen
            </button>
          ) : (
            <button disabled={!desktop || capture.state === 'starting'} onClick={() => start(useLight.getState().screenSource)} className={primaryButton}>
              <Play size={15} /> Spiel-Licht starten
            </button>
          )}
          <button disabled={!desktop} onClick={() => void pick()} className={smallButton}>
            <MonitorUp size={13} /> Quelle wählen
          </button>
        </div>
        {live && capture.source && <p className="mt-1 text-xs text-muted">Quelle: {capture.source}</p>}
        {live && capture.fps === 0 && <p className="mt-1 text-xs text-faint">0 Bilder/s heißt meist: auf dem Bildschirm bewegt sich gerade nichts.</p>}
        {(error || capture.state === 'error') && <p className="mt-2 text-danger">{error ?? capture.message}</p>}
        {!bridge && desktop && <p className="mt-2 text-xs text-faint">Unter Wayland fragt das System nach dem Bildschirm. Nach einem Neustart von Lumen musst du das Spiel-Licht einmal neu starten.</p>}
        {sources && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {sources.map((src) => (
              <button key={src.id} onClick={() => start(src.id)} className="overflow-hidden rounded-lg border border-line text-left hover:border-accent">
                {src.thumbnail && <img src={src.thumbnail} alt="" className="aspect-video w-full object-cover" />}
                <span className="block truncate px-2 py-1 text-xs">{src.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <Row label="Aufteilung">
        <Choice<ScreenMode>
          value={s.screenMode}
          options={[
            ['full', 'Ganzer Bildschirm'],
            ['edges', 'Ränder'],
            ['average', 'Durchschnitt'],
          ]}
          onChange={(screenMode) => updateSettings({ screenMode })}
        />
      </Row>
      <Slider label="Farbsättigung" value={s.saturation} min={50} max={250} step={10} show={`${s.saturation} %`} onChange={(saturation) => updateSettings({ saturation })} />
      <Slider label="Aufhellen" value={s.screenBoost} min={100} max={300} step={10} show={`${s.screenBoost} %`} onChange={(screenBoost) => updateSettings({ screenBoost })} />
      <Slider label="Glättung" value={s.smoothing} min={0} max={90} step={5} show={`${s.smoothing} %`} onChange={(smoothing) => updateSettings({ smoothing })} />
      <p className="text-xs text-faint">Schwarze Balken (Kinoformat) werden übersprungen. Das Bild wird nur auf diesem Gerät verkleinert ausgewertet und nirgendwohin geschickt.</p>
    </>
  )
}

/* ------------------------------------------------------------------- audio */

/** Custom dark dropdown (a native <select> ignores the theme on Linux). */
function Dropdown({ value, options, placeholder, onOpen, onChange }: { value: string; options: [string, string, string?][]; placeholder: string; onOpen?: () => void; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    addEventListener('pointerdown', close)
    addEventListener('keydown', close)
    return () => {
      removeEventListener('pointerdown', close)
      removeEventListener('keydown', close)
    }
  }, [open])
  const current = options.find(([v]) => v === value)
  return (
    <div ref={ref} className="relative max-w-sm">
      <button
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.()
          setOpen(!open)
        }}
        className={`${field} flex w-full items-center gap-2 text-left`}
      >
        <span className={`min-w-0 flex-1 truncate ${current ? '' : 'text-muted'}`}>{current ? current[1] : value || placeholder}</span>
        <ChevronDown size={14} className="shrink-0 text-muted" />
      </button>
      {open && (
        <div role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-card">
          {options.length ? (
            options.map(([v, label, sub]) => (
              <button
                key={v}
                role="option"
                aria-selected={v === value}
                onClick={() => {
                  onChange(v)
                  setOpen(false)
                }}
                className={`block w-full rounded-md px-2.5 py-1.5 text-left text-sm text-fg hover:bg-accent-soft ${v === value ? 'bg-accent-soft font-semibold' : ''}`}
              >
                <span className="block truncate">{label}</span>
                {sub && <span className="block truncate text-xs text-muted">{sub}</span>}
              </button>
            ))
          ) : (
            <p className="px-2.5 py-2 text-sm text-muted">Gerade spielt keine App Ton ab. Starte die Musik und öffne die Liste noch einmal.</p>
          )}
        </div>
      )}
    </div>
  )
}

function AudioOptions() {
  const s = useLight((x) => x.settings)
  const audio = useAudioInput()
  const [apps, setApps] = useState<AudioApp[]>([])
  const loadApps = () =>
    void audioApps()
      .then(setApps)
      .catch(() => {})
  useEffect(loadApps, [])
  const source = s.audioSource
  const gain = s.audioGains[source] ?? DEFAULT_GAIN[source]
  const appOptions: [string, string, string?][] = apps.map((a) => [a.binary || a.app, a.app, a.title || undefined])
  if (s.audioApp && !appOptions.some(([v]) => v === s.audioApp)) appOptions.unshift([s.audioApp, `${s.audioApp} (spielt gerade nichts)`])
  const label = source === 'pc' ? 'PC-Ton' : source === 'mic' ? 'Mikrofon' : s.audioApp || 'Musik-App'
  return (
    <>
      <div className="mt-1 flex items-center gap-2 text-sm">
        <Music size={16} className="text-accent" />
        <span className="font-medium" aria-live="polite">
          {audio.state === 'live' ? `Hört zu: ${label}` : audio.state === 'starting' ? 'Audio wird gestartet …' : audio.state === 'error' ? audio.message : 'Startet gleich …'}
        </span>
      </div>
      <Row label="Quelle">
        <Choice<AudioSource> value={source} options={AUDIO_SOURCES} onChange={(audioSource) => updateSettings({ audioSource })} />
      </Row>
      {source === 'app' && (
        <Row label="App">
          <Dropdown value={s.audioApp} options={appOptions} placeholder="App wählen (z. B. Spotify, Cider, Browser) …" onOpen={loadApps} onChange={(audioApp) => updateSettings({ audioApp })} />
        </Row>
      )}
      <Slider
        label="Empfindlichkeit"
        value={gain}
        min={10}
        max={300}
        step={10}
        show={`${gain} %`}
        onChange={(v) => updateSettings({ audioGains: { ...s.audioGains, [source]: v } })}
      />
      <p className="text-xs text-faint">
        {source === 'pc' && 'PC-Ton: alles, was deine Lautsprecher gerade abspielen (Musik, Spiele, Sprachchat). '}
        {source === 'app' && 'Musik-App: nur der Ton dieser einen App – andere Geräusche stören nicht. '}
        {source === 'mic' && 'Mikrofon: eigener Analyse-Zugriff, leise Geräusche unter −50 dB werden ignoriert. Dein Mikrofon im Sprachchat bleibt unverändert. '}
        Der Ton wird nur auf diesem Gerät ausgewertet, nicht aufgenommen oder verschickt.
      </p>
    </>
  )
}

/* --------------------------------------------------------------- minecraft */

const DIMENSIONS: Record<string, string> = { overworld: 'Oberwelt', the_nether: 'Nether', the_end: 'End' }

const mcTokenHint = () => (navigator.userAgent.includes('Windows') ? '%APPDATA%\\Lumen\\minecraft-token' : '~/.config/Lumen/minecraft-token')

function mcSummary(st: McState) {
  if (st.paused) return 'Spiel pausiert'
  const parts = [DIMENSIONS[st.dimension] ?? st.dimension]
  if (st.gameMode !== 'creative' && st.gameMode !== 'spectator') parts.push(`${Math.round(st.health) / 2} ♥`, `Hunger ${st.food / 2}`)
  parts.push(`Level ${st.xpLevel}`)
  if (st.weather !== 'clear') parts.push(st.weather === 'rain' ? 'Regen' : st.weather === 'snow' ? 'Schnee' : 'Gewitter')
  return parts.join(' · ')
}

/** "Minecraft live": connection status, demo, which layers are shown and how to install the mod. */
function MinecraftLive() {
  const on = useLight((x) => x.on)
  const stored = useLight((x) => x.settings.mc)
  const layers = { ...DEFAULT_MC_LAYERS, ...stored }
  const mc = useMinecraft()
  const desktop = !!mcBridge()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const demo = mc.demoStart != null
  const fresh = mc.lastAt > 0 && now - mc.lastAt < STALE_S * 1000
  const silent = mc.lastAt === 0 || now - mc.lastAt > 10_000
  let tone = 'text-muted'
  let status: string
  if (!desktop) status = 'Nur in der Lumen-Desktop-App'
  else if (!on) status = 'Aus – schalte Lumen-Licht oben ein, dann wartet Lumen auf Minecraft.'
  else if (mc.error) {
    status = mc.error
    tone = 'text-danger'
  } else if (!mc.listening) status = 'Wird gestartet …'
  else if (fresh) {
    status = mc.state?.inWorld ? `Verbunden · ${mcSummary(mc.state)}` : 'Verbunden · im Menü'
    tone = 'text-success'
  } else if (now - mc.badTokenAt < 10_000) {
    status = 'Minecraft meldet sich mit einem alten Schlüssel – der Mod liest ihn gleich neu ein …'
    tone = 'text-warning'
  } else if (mc.minecraft && silent) {
    status = 'Minecraft läuft, aber der Mod meldet sich nicht – Mod fehlt?'
    tone = 'text-warning'
  } else status = 'Warte auf Minecraft …'
  return (
    <>
      <div className="mt-1 rounded-lg border border-line bg-surface-2/50 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <Gamepad2 size={18} className={fresh ? 'text-success' : 'text-accent'} />
          <span className={`min-w-0 flex-1 font-medium ${tone}`} aria-live="polite">
            {status}
          </span>
          <button onClick={() => playDemo(!demo)} className={demo ? smallButton : primaryButton} title={`Spielt ${DEMO_S} Sekunden Regen, Schaden, Tauchen, Nether und Level-up ab – ganz ohne Minecraft.`}>
            {demo ? <Square size={13} /> : <Play size={15} />} {demo ? 'Vorschau stoppen' : 'Vorschau'}
          </button>
        </div>
        {demo && <p className="mt-1 text-xs text-muted">Vorschau läuft {on ? 'auf der Tastatur und ' : ''}in der Vorschau oben: Regen, Gewitter, Gift, Tauchen, Nether, Totem, Level-up, End.</p>}
      </div>
      <div className="mt-2 grid gap-x-4 sm:grid-cols-2">
        {MC_LAYERS.map(([key, label, hint]) => (
          <label key={key} className="flex cursor-pointer items-center gap-3 py-1.5 text-sm">
            <input
              type="checkbox"
              checked={layers[key]}
              onChange={(e) => updateSettings({ mc: { ...layers, [key]: e.target.checked } })}
              className="h-4 w-4 accent-[var(--lm-accent)]"
            />
            <span>
              <span className="font-medium">{label}</span>
              <span className="block text-xs text-muted">{hint}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-2 text-xs text-faint">
        Tasten: Herzen auf 1–0 (Gold = Absorption auf ß ´ ⌫), Hunger auf Q–P, Luft auf A–Ö, Rüstung auf Y–-, XP auf F1–F12, gewählter Hotbar-Slot hell auf 1–9, Item in der Hand auf der Leertaste,
        Bossleiste auf Einfg, Pos1, Bild↑, Entf, Ende, Bild↓.
      </p>
      <details className="group/m mt-3 rounded-lg border border-line bg-surface-2/40">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium hover:text-fg">
          <ChevronRight size={14} className="text-muted transition-transform group-open/m:rotate-90" />
          So richtest du Minecraft ein
        </summary>
        <ol className="list-decimal space-y-1 border-t border-line px-3 pb-3 pl-8 pt-2 text-xs text-muted">
          <li>Fabric-Instanz für Minecraft 26.3 anlegen (Fabric Loader, Java 25) – z. B. im Launcher deiner Wahl.</li>
          <li>
            <b>Fabric API</b> (für 26.3) und <code>lumenlicht-….jar</code> in den <code>mods</code>-Ordner der Instanz legen.
          </li>
          <li>Hier „Minecraft live“ wählen und Lumen-Licht einschalten. Lumen legt dabei einen geheimen Schlüssel für den Mod an ({mcTokenHint()}).</li>
          <li>Minecraft starten und eine Welt betreten – die Tastatur macht sofort mit. Der Mod spricht nur mit Lumen auf diesem PC.</li>
        </ol>
        <p className="px-3 pb-3 text-xs text-faint">Ein- und ausschalten im Spiel: Optionen → Steuerung → „Lumen Licht an/aus“.</p>
      </details>
    </>
  )
}

/* --------------------------------------------------------------- pomodoro */

function PomodoroOptions() {
  const s = useLight((x) => x.settings)
  const start = useLight((x) => x.timerStart)
  return (
    <>
      <Row label="Dauer">
        <Choice<number>
          value={s.minutes}
          options={[
            [5, '5 min'],
            [15, '15 min'],
            [25, '25 min'],
            [45, '45 min'],
            [60, '60 min'],
          ]}
          onChange={(minutes) => updateSettings({ minutes })}
        />
      </Row>
      <div className="flex gap-2 py-2">
        <button onClick={() => useLight.setState({ timerStart: Date.now() })} className={primaryButton}>
          <Play size={15} /> {start ? 'Neu starten' : 'Starten'}
        </button>
        {start && (
          <button onClick={() => useLight.setState({ timerStart: null })} className={smallButton}>
            <Square size={13} /> Stoppen
          </button>
        )}
      </div>
      <p className="text-xs text-faint">Der Balken füllt sich über die ganze Tastatur; ist die Zeit um, blinkt sie grün.</p>
    </>
  )
}

/* ----------------------------------------------------------------- paint */

const mix = (a: number[], b: number[], k: number): [number, number, number] => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * Math.max(0, Math.min(1, k)))) as [number, number, number]

function paintPreset(layout: Layout, preset: string): Record<string, string> {
  const out: Record<string, string> = {}
  const keys = new Set([0x1a, 0x04, 0x16, 0x07, 0x4f, 0x50, 0x51, 0x52, 0x2c]) // WASD, arrows, space
  for (const l of layout.lamps) {
    let c: string
    if (preset === 'cousinsmp') c = rgbToHex(mix(hexToRgb('#7c3aed'), hexToRgb('#ec4899'), l.u))
    else if (preset === 'rainbow') c = rgbToHex(hsv(l.u * 0.85).map(Math.round) as [number, number, number])
    else if (preset === 'fire') c = rgbToHex(mix(hexToRgb('#ffd000'), hexToRgb('#ff1a00'), l.v))
    else if (preset === 'ocean') c = rgbToHex(mix(hexToRgb('#00e5ff'), hexToRgb('#1d2bff'), (l.u + l.v) / 2))
    else c = keys.has(l.key) ? '#ff2040' : '#1a1030'
    out[paintKey(l)] = c
  }
  return out
}

function PaintTools({ layout, brush, setBrush }: { layout: Layout | null; brush: string; setBrush: (c: string) => void }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 py-2 text-sm">
        <Paintbrush size={16} className="text-muted" />
        <input type="color" value={brush} onChange={(e) => setBrush(e.target.value)} className={colorInput} aria-label="Pinselfarbe" />
        <span className="text-xs text-muted">Tasten in der Vorschau anklicken oder darüberziehen.</span>
        <span className="flex-1" />
        <button onClick={() => layout && updateSettings({ paint: Object.fromEntries(layout.lamps.map((l) => [paintKey(l), brush])) })} className={smallButton}>
          Alle füllen
        </button>
        <button onClick={() => updateSettings({ paint: {} })} className={smallButton}>
          Leeren
        </button>
      </div>
      {layout && (
        <Row label="Vorlage">
          <div className="flex flex-wrap gap-1.5">
            {[
              ['cousinsmp', 'CousinSMP'],
              ['wasd', 'Gaming (WASD)'],
              ['rainbow', 'Regenbogen'],
              ['fire', 'Feuer'],
              ['ocean', 'Ozean'],
            ].map(([id, label]) => (
              <button key={id} onClick={() => updateSettings({ paint: { ...useLight.getState().settings.paint, ...paintPreset(layout, id) } })} className={smallButton}>
                {label}
              </button>
            ))}
          </div>
        </Row>
      )}
    </>
  )
}

/* ---------------------------------------------------------- effect options */

function EffectOptions({ devices, layout, brush, setBrush }: { devices: RgbDevice[]; layout: Layout | null; brush: string; setBrush: (c: string) => void }) {
  const s = useLight((x) => x.settings)
  const set = (patch: Partial<EffectSettings>) => updateSettings(patch)
  const info = effectInfo(s.effect)
  const has = (o: (typeof info.options)[number]) => info.options.includes(o)
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface-2/40 p-4">
      <div className="mb-1 text-sm font-semibold">{info.label}</div>
      <p className="mb-2 text-xs text-muted">{info.hint}</p>
      {s.effect === 'screen' && <ScreenSync devices={devices} />}
      {info.needs === 'audio' && <AudioOptions />}
      {info.needs === 'minecraft' && <MinecraftLive />}
      {s.effect === 'pomodoro' && <PomodoroOptions />}
      {s.effect === 'paint' && <PaintTools layout={layout} brush={brush} setBrush={setBrush} />}
      {info.needs === 'keys' && <p className="py-1 text-xs text-faint">Reagiert auf jede Taste – auch wenn Lumen im Hintergrund ist (die Tastatur meldet Lumen nur, dass gedrückt wurde, nicht was du schreibst).</p>}
      {info.needs === 'sys' && <p className="py-1 text-xs text-faint">Zahlenreihe: CPU-Auslastung · F-Tasten: CPU-Temperatur. Grün → Gelb → Rot.</p>}
      {has('color') && (
        <Row label="Farbe">
          <input type="color" value={s.color} onChange={(x) => set({ color: x.target.value })} className={colorInput} aria-label="Farbe" />
        </Row>
      )}
      {(has('colors') || has('rainbow')) && (
        <Row label="Farben">
          <div className="flex flex-wrap items-center gap-3">
            {has('rainbow') && (
              <Choice<string>
                value={s.rainbow ? 'r' : 'c'}
                options={[
                  ['r', 'Regenbogen'],
                  ['c', 'Eigene Farben'],
                ]}
                onChange={(v) => set({ rainbow: v === 'r' })}
              />
            )}
            {has('colors') && (!has('rainbow') || !s.rainbow) && <ColorList colors={s.colors.length ? s.colors : [s.color]} onChange={(colors) => set({ colors })} />}
          </div>
        </Row>
      )}
      {(has('background') || s.effect === 'paint') && (
        <Row label="Hintergrund">
          <input type="color" value={s.background} onChange={(x) => set({ background: x.target.value })} className={colorInput} aria-label="Hintergrundfarbe" />
        </Row>
      )}
      {has('direction') && (
        <Row label="Richtung">
          <Choice<Direction>
            value={s.direction}
            options={[
              ['left', '← Links'],
              ['right', 'Rechts →'],
              ['up', '↑ Hoch'],
              ['down', '↓ Runter'],
              ['out', 'Von innen'],
            ]}
            onChange={(direction) => set({ direction })}
          />
        </Row>
      )}
      {has('speed') && <Slider label={s.effect === 'gradient' ? 'Bewegung' : 'Tempo'} value={s.speed} min={1} max={10} show={s.effect === 'gradient' && s.speed <= 1 ? 'steht' : String(s.speed)} onChange={(speed) => set({ speed })} />}
      {has('density') && <Slider label="Menge" value={s.density} min={1} max={10} show={String(s.density)} onChange={(density) => set({ density })} />}
    </div>
  )
}

/* ---------------------------------------------------------------- profiles */

function Profiles() {
  const profiles = useLight((s) => s.profiles)
  const [name, setName] = useState('')
  return (
    <>
      <Heading>Profile auf diesem Gerät</Heading>
      {profiles.length ? (
        <div className="flex flex-col">
          {profiles.map((p) => (
            <div key={p.id} className="flex items-center gap-2 border-b border-line py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
              <span className="text-xs text-muted">{effectInfo(p.settings.effect).label}</span>
              <button onClick={() => loadProfile(p.id)} className={smallButton}>
                Laden
              </button>
              <button onClick={() => deleteProfile(p.id)} className={smallButton} aria-label={`Profil ${p.name} löschen`}>
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">Noch keine Profile – speichere deine aktuellen Einstellungen unter einem Namen.</p>
      )}
      <div className="flex flex-wrap items-center gap-2 py-2">
        <input value={name} onChange={(e) => setName(e.target.value.slice(0, 40))} placeholder="Name, z. B. Minecraft" className={`${field} min-w-0 flex-1`} aria-label="Profilname" />
        <button
          disabled={!name.trim()}
          onClick={() => {
            saveProfile(name.trim())
            setName('')
          }}
          className={smallButton}
        >
          <Save size={13} /> Aktuelle Einstellungen speichern
        </button>
      </div>
      <button onClick={() => updateSettings({ ...DEFAULT_EFFECT })} className={`${smallButton} mt-1`}>
        Auf Standard zurücksetzen
      </button>
    </>
  )
}

/* --------------------------------------------------------- hardware effects */

const HW_MODES: [number, string][] = [
  [0, 'Statisch'],
  [1, 'Atmen'],
  [2, 'Farbzyklus'],
  [3, 'Reaktiv'],
  [4, 'Welle'],
  [5, 'Wellenring'],
  [6, 'Sternenhimmel'],
  [7, 'Treibsand'],
  [8, 'Strom'],
  [9, 'Regentropfen'],
]
// UI speed 1..10 → firmware value (255 slowest … 0 fastest, ASUS default 30).
const HW_SPEED = [255, 200, 150, 110, 80, 60, 45, 30, 15, 0]

function HardwareEffects({ device }: { device: RgbDevice }) {
  const [mode, setMode] = useState(0)
  const [speed, setSpeed] = useState(8)
  const [brightness, setBrightness] = useState(100)
  const [colorMode, setColorMode] = useState(0)
  const [direction, setDirection] = useState(0)
  const [colors, setColors] = useState(['#8b5cf6', '#ec4899'])
  const [background, setBackground] = useState('#000000')
  const [confirm, setConfirm] = useState<'apply' | 'flash' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const wave = mode === 4 || mode === 5
  const effect = (): HardwareEffect => ({
    id: device.id,
    mode,
    speed: HW_SPEED[speed - 1],
    brightness,
    colorMode,
    direction,
    colors: colors.map(hexToRgb),
    background: hexToRgb(background),
  })
  return (
    <>
      <p className="text-sm text-muted">
        Diese Effekte berechnet die Tastatur selbst – sie laufen auch ohne Lumen. Sie gelten nur bis zum nächsten Ab- und Anstecken, außer du sicherst sie ausdrücklich im Tastaturspeicher.
        {device.connection === 'funk' && ' Über den Funk-Empfänger.'}
      </p>
      <Row label="Effekt">
        <Choice<number> value={mode} options={HW_MODES} onChange={setMode} />
      </Row>
      <Row label="Farbmodus">
        <Choice<number>
          value={colorMode}
          options={[
            [0, 'Eigene Farbe'],
            [16, 'Zwei Farben'],
            [1, 'Zufällig'],
          ]}
          onChange={setColorMode}
        />
      </Row>
      <Row label={wave ? 'Farbverlauf' : 'Farben'}>
        <ColorList colors={colors} onChange={setColors} max={wave ? 7 : 2} />
      </Row>
      {!wave && (
        <Row label="Hintergrund">
          <input type="color" value={background} onChange={(e) => setBackground(e.target.value)} className={colorInput} aria-label="Hintergrund" />
        </Row>
      )}
      <Row label="Richtung">
        <Choice<number>
          value={direction}
          options={[
            [4, '← Links'],
            [0, 'Rechts →'],
            [6, '↑ Hoch'],
            [2, '↓ Runter'],
          ]}
          onChange={setDirection}
        />
      </Row>
      <Slider label="Tempo" value={speed} min={1} max={10} show={String(speed)} onChange={setSpeed} />
      <Slider label="Helligkeit" value={brightness} min={0} max={100} step={25} show={`${brightness} %`} onChange={setBrightness} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => setConfirm('apply')} className={primaryButton}>
          Auf Tastatur anwenden
        </button>
        <button onClick={() => setConfirm('flash')} className="rounded-lg border border-danger/50 px-3 py-1.5 text-sm font-semibold text-danger hover:bg-danger/10">
          Im Tastaturspeicher sichern …
        </button>
        {device.hwVolatile && (
          <button onClick={() => void confirmReplugged(device.id)} className={smallButton}>
            Ich habe die Tastatur neu angesteckt
          </button>
        )}
      </div>
      {saved && <p className="mt-2 text-sm text-success">Im Tastaturspeicher gesichert.</p>}
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      {confirm === 'apply' && (
        <ConfirmDialog
          title="Tastatur-eigenen Effekt anwenden?"
          confirmLabel="Anwenden"
          danger={false}
          onConfirm={async () => {
            setError(null)
            await applyHardwareEffect(effect())
          }}
          onClose={() => setConfirm(null)}
        >
          Die Tastatur zeigt danach diesen Effekt statt deines eigenen Setups. Dein gespeichertes Setup ist nicht verloren: Es kommt zurück, sobald du die Tastatur kurz ab- und wieder ansteckst (oder aus- und einschaltest). „Wiederherstellen“ allein reicht dafür nicht.
        </ConfirmDialog>
      )}
      {confirm === 'flash' && (
        <ConfirmDialog
          title="Im Tastaturspeicher sichern?"
          confirmLabel="Überschreiben und sichern"
          onConfirm={async () => {
            setError(null)
            await applyHardwareEffect(effect())
            await saveToKeyboard(device.id)
            setSaved(true)
          }}
          onClose={() => setConfirm(null)}
        >
          Das überschreibt dein aktuelles Setup im Speicher der Tastatur dauerhaft mit diesem Effekt. Dein bisheriges Setup kann nicht ausgelesen oder gesichert werden – es ist danach weg und lässt sich nur von Hand neu einstellen (z. B. mit Armoury Crate unter Windows). Wenn du unsicher bist: Abbrechen.
        </ConfirmDialog>
      )}
    </>
  )
}

function KeyboardEffects({ devices }: { devices: RgbDevice[] }) {
  const able = devices.filter((d) => d.hardwareEffects)
  return (
    <Fold title="Tastatur-eigene Effekte" hint="die Effekte, die deine Tastatur selbst kann">
      {able.length ? (
        able.map((d) => (
          <div key={d.id}>
            {able.length > 1 && <div className="mt-2 text-sm font-semibold">{prettyName(d.name)}</div>}
            <HardwareEffects device={d} />
          </div>
        ))
      ) : (
        <p className="py-2 text-sm text-muted">Tastatur-eigene Effekte nur per Kabel – stecke die Tastatur mit dem USB-Kabel an, dann erscheinen sie hier. Alle Lumen-Effekte oben funktionieren auch über Funk.</p>
      )}
    </Fold>
  )
}

/* -------------------------------------------------------------------- page */

export function LightSettings() {
  const { devices, error, loaded } = useLightDevices()
  const prefs = useLight()
  const [selected, setSelected] = useState<string | null>(null)
  const [brush, setBrush] = useState('#ff2040')

  useEffect(() => {
    void refreshDevices()
  }, [])

  const device = devices.find((d) => d.id === selected) ?? devices[0] ?? null
  const layout = useMemo(() => (device ? layoutOf(device) : null), [device])
  const paintable = prefs.settings.effect === 'paint'

  return (
    <>
      <h2 className="mb-5 font-display text-xl font-bold">Licht</h2>
      <StatusCard devices={devices} />

      {!loaded ? (
        <p className="mt-6 text-sm text-muted">Suche Geräte …</p>
      ) : !devices.length ? (
        <div className="mt-6">
          <NoDevices error={error} />
        </div>
      ) : (
        <>
          <DeviceList devices={devices} />

          {device && (
            <>
              <Heading>Vorschau</Heading>
              {devices.length > 1 && (
                <div className="mb-2">
                  <Choice<string> value={device.id} options={devices.map((d) => [d.id, prettyName(d.name)])} onChange={setSelected} />
                </div>
              )}
              <LightPreview
                device={device}
                onPaint={
                  paintable
                    ? (lamp) => {
                        const key = paintKey(lamp)
                        const paint = useLight.getState().settings.paint
                        if (paint[key] !== brush) updateSettings({ paint: { ...paint, [key]: brush } })
                      }
                    : undefined
                }
              />
              {!prefs.on && <p className="mt-2 text-xs text-faint">Nur Vorschau – schalte Lumen-Licht oben ein oder klicke einen Effekt an, damit die Tastatur mitmacht.</p>}
              <EffectOptions devices={devices} layout={layout} brush={brush} setBrush={setBrush} />
            </>
          )}

          <Heading>Lumen-Effekte</Heading>
          <p className="mb-3 text-xs text-muted">Ein Klick startet den Effekt auf der Tastatur. Alle laufen per Kabel und über Funk.</p>
          <EffectGrid layout={layout} />

          <Heading>Allgemein</Heading>
          <Slider label="Helligkeit" value={prefs.brightness} min={5} max={100} step={5} show={`${prefs.brightness} %`} onChange={(brightness) => useLight.setState({ brightness })} />
          <label className="flex cursor-pointer items-center gap-3 py-2 text-sm">
            <input type="checkbox" checked={prefs.ledGamma} onChange={(e) => useLight.setState({ ledGamma: e.target.checked })} className="h-4 w-4 accent-[var(--lm-accent)]" />
            <span>
              <span className="font-medium">LED-Farbkorrektur</span>
              <span className="block text-xs text-muted">Dunkle und gemischte Farben sehen auf der Tastatur aus wie in der Vorschau statt blass.</span>
            </span>
          </label>
          <label className="flex cursor-pointer items-center gap-3 py-2 text-sm">
            <input type="checkbox" checked={prefs.events} onChange={(e) => useLight.setState({ events: e.target.checked })} className="h-4 w-4 accent-[var(--lm-accent)]" />
            <span>
              <span className="font-medium">Lumen-Ereignisse anzeigen</span>
              <span className="block text-xs text-muted">Kurzes lila Pulsieren bei @Erwähnungen, grünes bei eingehenden Anrufen.</span>
            </span>
          </label>

          <Profiles />

          <KeyboardEffects devices={devices} />
        </>
      )}
    </>
  )
}
