// Discord-style screen-share source picker (desktop app only). Opened via pickScreenSource() from
// voice.ts toggleScreen(); rendered once from CallOverlay.

import { AppWindow, Check, Layers, Monitor, Radio, RefreshCw, Volume2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ALL_SCREENS,
  QUALITIES,
  canShareAudio,
  loadScreenPrefs,
  resolveScreenPicker,
  saveScreenPrefs,
  screenBridge,
  useScreenPickerChanging,
  useScreenPickerOpen,
} from '../../lib/screenshare'
import type { ScreenQuality, ScreenSource } from '../../lib/screenshare'
import { useVoice } from '../../lib/voice'
import { Modal, ModalHeader } from '../Overlay'

type Tab = 'screens' | 'windows'
const REFRESH_MS = 2000

export function ScreenPicker() {
  const open = useScreenPickerOpen()
  return open ? <PickerDialog /> : null
}

function PickerDialog() {
  const v = useVoice()
  const changing = useScreenPickerChanging()
  const [sources, setSources] = useState<ScreenSource[] | null>(null)
  const [tab, setTab] = useState<Tab>('screens')
  const [selected, setSelected] = useState<string | null>(null)
  const prefs = useMemo(loadScreenPrefs, [])
  const [quality, setQuality] = useState<ScreenQuality>(prefs.quality && QUALITIES[prefs.quality] ? prefs.quality : '1080p60')
  const [audio, setAudio] = useState(prefs.audio ?? true)
  const audioAvailable = canShareAudio()

  // Live thumbnails while open.
  useEffect(() => {
    const bridge = screenBridge()
    if (!bridge) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      try {
        const list = await bridge.getScreenSources({ width: 384, height: 216 })
        if (alive) setSources(list)
      } catch (e) {
        console.warn('[screenpicker]', e)
        if (alive) setSources((s) => s ?? [])
      }
      if (alive) timer = setTimeout(tick, REFRESH_MS)
    }
    void tick()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])

  // Left the voice channel while picking → close.
  useEffect(() => {
    if (v.state !== 'connected') resolveScreenPicker(null)
  }, [v.state])

  const screens = useMemo(() => sources?.filter((s) => s.kind === 'screen') ?? [], [sources])
  const windows = useMemo(() => sources?.filter((s) => s.kind === 'window') ?? [], [sources])
  const multi = screens.length > 1

  // Preselect the first screen; drop a selection whose source went away.
  useEffect(() => {
    if (!sources) return
    setSelected((cur) => {
      if (cur === ALL_SCREENS ? multi : cur && sources.some((s) => s.id === cur)) return cur
      return (tab === 'windows' ? windows : screens)[0]?.id ?? null
    })
  }, [sources, screens, windows, multi, tab])

  const go = (id = selected) => {
    if (!id) return
    saveScreenPrefs({ quality, audio })
    resolveScreenPicker({ sourceId: id, quality, audio: audioAvailable && audio })
  }
  const cancel = () => resolveScreenPicker(null)

  const list = tab === 'screens' ? screens : windows

  return (
    <Modal onClose={cancel} label={changing ? 'Stream ändern' : 'Bildschirm teilen'} className="flex max-h-[min(720px,calc(100vh-2rem))] max-w-3xl flex-col">
      <ModalHeader
        title={changing ? 'Stream ändern' : 'Bildschirm teilen'}
        subtitle={changing ? 'Wechsle Quelle oder Qualität – dein Stream läuft weiter.' : 'Wähle aus, was du übertragen möchtest.'}
        onClose={cancel}
      />

      <div className="px-5">
        <div role="tablist" className="inline-flex gap-1 rounded-lg border border-line bg-surface p-1">
          {(
            [
              ['screens', 'Bildschirme', Monitor, screens.length],
              ['windows', 'Fenster', AppWindow, windows.length],
            ] as const
          ).map(([id, label, Icon, n]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                setTab(id)
                // "Live gehen" shares what this tab shows as picked, never a pick hidden on the other tab.
                const shown = id === 'screens' ? screens : windows
                setSelected((cur) => (cur === ALL_SCREENS ? id === 'screens' : shown.some((s) => s.id === cur)) ? cur : (shown[0]?.id ?? null))
              }}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                tab === id ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:bg-surface-2 hover:text-fg'
              }`}
            >
              <Icon size={15} />
              {label}
              {sources && <span className={`text-xs ${tab === id ? 'opacity-80' : 'text-faint'}`}>{n}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {!sources ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i}>
                <div className="aspect-video animate-pulse rounded-card bg-surface-2" />
                <div className="mt-2 h-3.5 w-2/3 animate-pulse rounded bg-surface-2" />
              </div>
            ))}
          </div>
        ) : list.length === 0 ? (
          <div className="grid h-40 place-items-center text-center text-sm text-muted">
            {tab === 'screens' ? 'Keine Bildschirme gefunden.' : 'Keine Fenster gefunden.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tab === 'screens' && multi && (
              <Tile
                selected={selected === ALL_SCREENS}
                onSelect={() => setSelected(ALL_SCREENS)}
                onGo={() => go(ALL_SCREENS)}
                name="Alle Bildschirme"
                icon={<Layers size={15} className="shrink-0 text-accent" />}
                badge={`${screens.length} Monitore`}
              >
                <div className="flex h-full w-full items-center justify-center gap-0.5 p-2">
                  {screens.map((s) =>
                    s.thumbnail ? (
                      <img key={s.id} src={s.thumbnail} alt="" draggable={false} className="min-w-0 flex-1 rounded-sm object-contain" />
                    ) : (
                      <div key={s.id} className="aspect-video min-w-0 flex-1 rounded-sm bg-surface-2" />
                    ),
                  )}
                </div>
              </Tile>
            )}
            {list.map((s) => (
              <Tile
                key={s.id}
                selected={selected === s.id}
                onSelect={() => setSelected(s.id)}
                onGo={() => go(s.id)}
                name={s.name}
                icon={
                  s.appIcon ? (
                    <img src={s.appIcon} alt="" className="h-4 w-4 shrink-0" />
                  ) : s.kind === 'screen' ? (
                    <Monitor size={15} className="shrink-0 text-muted" />
                  ) : (
                    <AppWindow size={15} className="shrink-0 text-muted" />
                  )
                }
              >
                {s.thumbnail ? (
                  <img src={s.thumbnail} alt="" draggable={false} className="h-full w-full object-contain" />
                ) : (
                  <div className="grid h-full w-full place-items-center text-faint">
                    {s.kind === 'screen' ? <Monitor size={28} /> : <AppWindow size={28} />}
                  </div>
                )}
              </Tile>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line bg-surface px-5 py-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Qualität</span>
          <div className="inline-flex gap-0.5 rounded-lg border border-line bg-surface-2 p-0.5">
            {(Object.keys(QUALITIES) as ScreenQuality[]).map((id) => {
              const p = QUALITIES[id]
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={quality === id}
                  onClick={() => setQuality(id)}
                  title={
                    id === '4k-up'
                      ? 'Du sendest scharfes 1440p, Zuschauer rechnen es auf ihrem Gerät auf 4K hoch – ohne 4K-Internet.'
                      : `${p.label} · ${p.hint}`
                  }
                  className={`flex flex-col items-center rounded-md px-2.5 py-1 leading-tight transition-colors ${
                    quality === id ? 'bg-accent text-on-accent shadow-sm' : 'text-muted hover:bg-elevated hover:text-fg'
                  }`}
                >
                  <span className="text-xs font-semibold">{p.label}</span>
                  <span className={`text-[10px] ${quality === id ? 'opacity-80' : 'text-faint'}`}>{p.hint}</span>
                </button>
              )
            })}
          </div>
        </div>

        {audioAvailable && (
          <label className="flex cursor-pointer select-none items-center gap-2 text-sm">
            <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} className="peer sr-only" />
            <span
              className={`grid h-[18px] w-[18px] place-items-center rounded border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50 ${
                audio ? 'border-accent bg-accent text-on-accent' : 'border-faint'
              }`}
            >
              {audio && <Check size={13} strokeWidth={3} />}
            </span>
            <Volume2 size={15} className="text-muted" />
            Ton teilen
          </label>
        )}

        <div className="ml-auto flex items-center gap-2">
          <button onClick={cancel} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
            Abbrechen
          </button>
          <button
            type="button"
            autoFocus
            disabled={!selected}
            onClick={() => go()}
            className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {changing ? <RefreshCw size={16} /> : <Radio size={16} />}
            {changing ? 'Übernehmen' : 'Live gehen'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function Tile({
  selected,
  onSelect,
  onGo,
  name,
  icon,
  badge,
  children,
}: {
  selected: boolean
  onSelect: () => void
  onGo: () => void
  name: string
  icon: ReactNode
  badge?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      onDoubleClick={onGo}
      aria-pressed={selected}
      title={name}
      className="group min-w-0 text-left"
    >
      <div
        className={`relative aspect-video overflow-hidden rounded-card border bg-black/40 transition-all ${
          selected ? 'border-accent ring-2 ring-accent/40' : 'border-line group-hover:border-accent/50'
        }`}
      >
        {children}
        {badge && (
          <span className="absolute left-1.5 top-1.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white">{badge}</span>
        )}
        {selected && (
          <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-accent text-on-accent shadow">
            <Check size={13} strokeWidth={3} />
          </span>
        )}
      </div>
      <div className={`mt-1.5 flex items-center gap-1.5 px-0.5 text-sm ${selected ? 'text-fg' : 'text-muted group-hover:text-fg'}`}>
        {icon}
        <span className="min-w-0 truncate font-medium">{name}</span>
      </div>
    </button>
  )
}
