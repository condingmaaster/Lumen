import { Bell, Check, ChevronLeft, ImagePlus, Keyboard, Laptop, Lightbulb, LockKeyhole, LogOut, Monitor, Moon, Palette, Play, Radio, Shield, Smile, Sparkles, Sticker, Sun, Tag, Trash2, User, UserCircle, Volume2, X, PictureInPicture2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { updateProfile, uploadImage } from '../lib/actions'
import { api } from '../lib/api'
import type { DiscordStart } from '../lib/api'
import { discordErrorMessage, runDiscordFlow, takePendingDiscord } from '../lib/discord'
import { hasDiscordActivity } from '../lib/discord-activity'
import type { DiscordReturn } from '../lib/discord'
import { isDemoMode, mediaUrl, rest } from '../lib/connection'
import { inQuietHours, usePrefs } from '../lib/prefs'
import { overlayBridge, setOverlay, useOverlayKey, useOverlaySettings } from '../lib/overlay'
import type { OverlayCorner } from '../lib/overlay'
import { useNow } from '../lib/timestamps'
import { MESSAGE_TONES, messageTone, previewTone, setMessageTone } from '../lib/sounds'
import { ToggleRow } from './Toggle'
import { MAX_KEYWORDS, addKeyword, removeKeyword, useKeywords } from '../lib/keywords'
import { useIsMobile, useNeedsSendButton } from '../lib/mobile'
import type { Me, Session } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useSession } from '../lib/session'
import { useStore } from '../lib/store'
import { THEMES, useTheme } from '../lib/theme'
import { setMotion, useMotion } from '../lib/motion'
import type { MotionPref } from '../lib/motion'
import { COLOR_PRESETS, MAX_CUSTOM, colorGradient, setColorTheme, setCustomAngle, setCustomColors, useColorTheme } from '../lib/colorTheme'
import { setEmoticons, useEmoticons } from '../lib/emoticons'
import { GAP_RANGE, LINE_RANGE, SATURATION_RANGE, SIZE_RANGE, SPEECH_RANGE, ZOOM_STEPS, canZoom, setZoom, setCompact, setContrast, setAnimEmoji, setEmbeds, setShowReactions, setStickerHints, setUnderline, setShowTyping, setSpellcheck, setSendButton, setShrinkUploads, setCompactAvatars, setGifs, setClock12, setNameColor, setNameStyles, setSaturation, setSpeechRate, setSpoilers, setReadGap, setReadLine, setReadSize, useReading } from '../lib/reading'
import { setSaver, useSaver } from '../lib/saver'
import { restartTour } from '../lib/tour'
import { setFewImages, useFewImages } from '../lib/fewImages'
import type { ModePref } from '../lib/theme'
import { buildLabel } from '../build'
import { canSpeak, speak } from '../lib/speak'
import { useUi } from '../lib/ui'
import { panelKey, popChat } from '../lib/dock'
import { dockable } from './dockParts'
import type { SettingsPage } from '../lib/ui'
import { AppIconPicker } from './AppIconPicker'
import { COSMETIC_KEYS, cosmeticsOf, decorationOf, effectOf, themeProps } from '../lib/cosmetics'
import type { Cosmetics } from '../lib/cosmetics'
import { LayoutSettings } from './LayoutSettings'
import { Avatar } from './Avatar'
import { ProfileFrame, StyledName } from './Cosmetics'
import { ProfileDecoPickers } from './ProfileDeco'
import { ProfileEffect } from './ProfileEffect'
import { AreaFxPicker } from './AreaFxPicker'
import { IDLE_CHOICES, setSleepPrefs, useSleepPrefs } from '../lib/fxSleep'
import { EASE, play } from '../lib/anim'
import { ConfirmDialog, Portal, useLayer, useOpenFx } from './Overlay'
import { DataPage, ShortcutsPage } from './SettingsExtra'
import { StartupSettings } from './StartupSettings'
import { UpdateSettings } from './UpdateSettings'
import { LightSettings } from './LightSettings'
import { StreamerSettings } from './StreamerSettings'
import { useStreamerHides } from '../lib/streamer'
import { rgbBridge } from '../lib/rgb/bridge'
import { SoundboardSettings } from './SoundboardSettings'
import { EmojisPage, ServerProfilePage, StickersPage } from './SpaceSettings'
import { VoiceSettings } from './voice/VoiceSettings'

const NAV: { group: string; items: [SettingsPage, string, LucideIcon][] }[] = [
  {
    group: 'Benutzereinstellungen',
    items: [
      ['account', 'Mein Account', UserCircle],
      ['profile', 'Profil', User],
    ],
  },
  {
    group: 'App-Einstellungen',
    items: [
      ['appearance', 'Darstellung', Palette],
      ['notifications', 'Benachrichtigungen', Bell],
      ['voice', 'Sprache & Video', Volume2],
      ['light', 'Licht', Lightbulb],
      ['data', 'Daten & Privatsphäre', LockKeyhole],
      ['streamer', 'Streamer-Modus', Radio],
      ['shortcuts', 'Tastenkürzel', Keyboard],
    ],
  },
  {
    group: 'Space-Einstellungen',
    items: [
      ['server-profile', 'Server-Profil', Tag],
      ['emojis', 'Emojis', Smile],
      ['stickers', 'Sticker', Sticker],
    ],
  },
]

export function SettingsModal() {
  const page = useUi((s) => s.settings)
  if (!page) return null
  return <Settings page={page} />
}

/** Set by the profile page while it has unsaved changes: leaving it then only flashes the bar, as in Discord. */
const unsaved = { current: false }
const blockedByUnsaved = () => {
  if (!unsaved.current) return false
  dispatchEvent(new Event('lm-unsaved'))
  return true
}

function Settings({ page }: { page: SettingsPage }) {
  const { demo, signOut } = useSession()
  const closeSettings = useUi((s) => s.closeSettings)
  const close = () => void (blockedByUnsaved() || closeSettings())
  const open = useUi((s) => s.openSettings)
  const ref = useRef<HTMLDivElement>(null)
  const [confirmLogout, setConfirmLogout] = useState(false)
  // Phones show the menu and the page one at a time, like iOS settings.
  const mobile = useIsMobile()
  const [menu, setMenu] = useState(page === 'account')
  useLayer(ref, close, false)
  useOpenFx(ref, ref, 'full')

  // Switching pages: the content slides in from the side of the new entry (an entry further down comes
  // from below), and the marker in the list glides to it.
  const pane = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const navBox = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLSpanElement>(null)
  const was = useRef<{ page: SettingsPage; y: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const order = NAV.flatMap((g) => g.items.map((i) => i[0]))
    const prev = was.current
    const btn = mobile ? null : navBox.current?.querySelector<HTMLElement>(`[data-page="${page}"]`)
    const m = marker.current
    let y = 0
    let h = 0
    if (btn && m) {
      y = btn.offsetTop
      h = btn.offsetHeight
      m.style.transform = `translateY(${y}px)`
      m.style.height = `${h}px`
      m.style.opacity = '1'
      if (prev && prev.h) play(m, [{ transform: `translateY(${prev.y}px)`, height: `${prev.h}px` }, { transform: `translateY(${y}px)`, height: `${h}px` }], { duration: 400, easing: EASE.glass, key: 'marker' })
    } else if (m) m.style.opacity = '0'
    was.current = { page, y, h }
    if (!prev || prev.page === page) return
    const dir = order.indexOf(page) >= order.indexOf(prev.page) ? 1 : -1
    play(body.current, [{ opacity: 0, transform: `translateY(${dir * 24}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, easing: EASE.out, key: 'tab' })
    if (pane.current) pane.current.scrollTop = 0
  }, [page, mobile])

  return (
    <Portal>
      <div ref={ref} role="dialog" aria-label="Einstellungen" data-fx="" className="lm-safe fixed inset-0 z-[55] flex bg-app" style={{ backgroundImage: 'var(--lm-bg-art)' }}>
        <nav
          className={`glass flex shrink-0 overflow-y-auto border-line bg-sidebar ${
            mobile ? (menu ? 'w-full flex-col px-3 pt-3 pb-8' : 'hidden') : 'w-[min(30%,280px)] justify-end border-r py-14 pr-2 pl-4'
          }`}
        >
          {mobile && (
            <div className="mb-4 flex items-center justify-between px-1">
              <h2 className="font-display text-xl font-bold">Einstellungen</h2>
              <button onClick={close} aria-label="Schließen" className="grid h-9 w-9 place-items-center rounded-full text-muted active:bg-surface-2">
                <X size={20} />
              </button>
            </div>
          )}
          <div ref={navBox} className={`relative ${mobile ? 'w-full' : 'w-[200px]'}`}>
            {!mobile && <span ref={marker} aria-hidden className="pointer-events-none absolute right-0 left-0 rounded-lg bg-accent-soft opacity-0" style={{ top: 0, height: 0 }} />}
            {NAV.map((g) => (
              <div key={g.group} className="mb-4">
                <div className="mb-1 px-2.5 text-[11px] font-bold uppercase tracking-wider text-faint">{g.group}</div>
                {/* No keyboard on phones, so no shortcuts page there. */}
                {/* "Licht" only in the desktop app with RGB support. */}
                {g.items.filter(([id]) => !(mobile && id === 'shortcuts') && (id !== 'light' || (!mobile && rgbBridge()))).map(([id, label, Icon]) => (
                  <button
                    key={id}
                    data-page={id}
                    onClick={() => {
                      if (id !== page && blockedByUnsaved()) return
                      open(id)
                      setMenu(false)
                    }}
                    className={`relative mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[15px] transition-colors ${mobile ? 'py-2.5' : 'py-1.5'} ${
                      page === id && !mobile ? 'font-medium text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'
                    }`}
                  >
                    <Icon size={17} />
                    {label}
                  </button>
                ))}
              </div>
            ))}
            <div className="my-2 h-px bg-line" />
            <button
              onClick={() => setConfirmLogout(true)}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[15px] text-danger hover:bg-danger/10"
            >
              {demo ? 'Vorschau beenden' : 'Abmelden'} <LogOut size={16} />
            </button>
            <p className="mt-6 px-2.5 text-xs text-faint">Lumen · {buildLabel()}</p>
          </div>
        </nav>

        <div ref={pane} className={`relative min-w-0 flex-1 overflow-y-auto ${mobile && menu ? 'hidden' : ''}`}>
          {mobile && (
            <div className="glass sticky top-0 z-10 flex h-12 items-center gap-1 border-b border-line bg-app/80 px-2">
              <button onClick={() => void (blockedByUnsaved() || setMenu(true))} aria-label="Zurück" className="grid h-9 w-9 place-items-center rounded-lg text-muted active:bg-surface-2">
                <ChevronLeft size={24} />
              </button>
              <span className="font-semibold">Einstellungen</span>
              <button onClick={close} aria-label="Schließen" className="ml-auto grid h-9 w-9 place-items-center rounded-full text-muted active:bg-surface-2">
                <X size={20} />
              </button>
            </div>
          )}
          <div ref={body} className={`@container ${mobile ? 'px-4 pt-5 pb-16' : 'max-w-[740px] px-10 pt-14 pb-24'}`}>
            <PageBody page={page} onLogout={() => setConfirmLogout(true)} />
          </div>
          <div className={`fixed top-14 right-[max(24px,calc(50%-560px))] flex-col items-center gap-1 ${mobile ? 'hidden' : 'flex'}`}>
            <button onClick={close} title="Schließen (Esc)" className="grid h-9 w-9 place-items-center rounded-full border-2 border-faint text-muted transition-colors hover:border-fg hover:text-fg">
              <X size={18} />
            </button>
            <span className="text-xs font-semibold text-faint">ESC</span>
            <button
              hidden={page === 'profile'}
              {...dockable(panelKey('settings', page), { after: closeSettings })}
              onClick={() => void (closeSettings(), popChat(panelKey('settings', page)))}
              title="Als Fenster (Einstellungen offen lassen, während du weitermachst; an den Rand ziehen = andocken)"
              className="mt-3 grid h-9 w-9 place-items-center rounded-full text-faint transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <PictureInPicture2 size={18} />
            </button>
          </div>
        </div>
      </div>
      {confirmLogout && (
        <ConfirmDialog
          title={demo ? 'Vorschau beenden' : 'Abmelden'}
          confirmLabel={demo ? 'Beenden' : 'Abmelden'}
          onConfirm={async () => {
            close()
            await signOut()
          }}
          onClose={() => setConfirmLogout(false)}
        >
          {demo ? 'Willst du den Vorschau-Modus verlassen?' : 'Willst du dich auf diesem Gerät wirklich abmelden?'}
        </ConfirmDialog>
      )}
    </Portal>
  )
}

function PageBody({ page, onLogout }: { page: SettingsPage; onLogout: () => void }) {
  return (
    <>
      {page === 'account' && <AccountPage onLogout={onLogout} />}
      {page === 'profile' && <ProfilePage />}
      {page === 'appearance' && <AppearancePage />}
      {page === 'notifications' && <NotificationsPage />}
      {page === 'data' && <DataPage />}
      {page === 'shortcuts' && <ShortcutsPage />}
      {page === 'emojis' && <EmojisPage />}
      {page === 'stickers' && <StickersPage />}
      {page === 'server-profile' && <ServerProfilePage />}
      {page === 'light' && <LightSettings />}
      {page === 'streamer' && <StreamerSettings />}
      {page === 'voice' && (
        <>
          <PageTitle>Sprache & Video</PageTitle>
          <VoiceSettings />
          <SoundboardSettings />
        </>
      )}
    </>
  )
}

/** "settings:<page>": the settings as a window or docked panel, the page picked at the top (logging out and the profile stay in the full settings). */
export function SettingsWindow({ start }: { start: string }) {
  // The profile page stays in the full settings: it has unsaved changes that closing a window would just drop.
  const pages = NAV.flatMap((g) => g.items).filter(([id]) => id !== 'profile' && (id !== 'light' || rgbBridge()))
  const [page, setPage] = useState<SettingsPage>(() => (pages.find(([id]) => id === start)?.[0] ?? 'appearance') as SettingsPage)
  const openFull = useUi((s) => s.openSettings)
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-app">
      <div className="flex items-center gap-2 border-b border-line bg-sidebar px-2 py-1.5">
        <select
          value={page}
          aria-label="Einstellungsseite"
          onChange={(e) => void (blockedByUnsaved() || setPage(e.target.value as SettingsPage))}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1 text-sm text-fg outline-none focus-visible:border-accent"
        >
          {NAV.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.items
                .filter((i) => pages.includes(i))
                .map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <button type="button" onClick={() => void (blockedByUnsaved() || openFull(page))} className="shrink-0 rounded-lg px-2 py-1 text-xs text-muted hover:bg-surface-2 hover:text-fg">
          Groß öffnen
        </button>
      </div>
      <div className="@container min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-4 pb-10">
        <PageBody page={page} onLogout={() => openFull('account')} />
      </div>
    </div>
  )
}

function PageTitle({ children }: { children: ReactNode }) {
  return <h2 className="mb-5 font-display text-xl font-bold">{children}</h2>
}

function SectionTitle({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <h3 className={`mb-2 text-[11px] font-bold uppercase tracking-wider text-faint ${className}`}>{children}</h3>
}

const inputClass =
  'w-full rounded-lg border border-line bg-app/50 px-3 py-2 text-[15px] outline-none transition-colors placeholder:text-faint focus:border-accent'

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-faint">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  )
}

// ---------- Mein Account ----------

function AccountPage({ onLogout }: { onLogout: () => void }) {
  const me = useStore((s) => s.me)
  const { user } = useSession()
  const open = useUi((s) => s.openSettings)
  const [showEmailRaw, setShowEmail] = useState(false)
  const hidePersonal = useStreamerHides('personal')
  const showEmail = showEmailRaw && !hidePersonal
  if (!me) return null
  const email = me.email ?? user?.email ?? ''
  const masked = email.replace(/^(.).*?(@.*)$/, (_, a: string, b: string) => `${a}${'•'.repeat(6)}${b}`)

  return (
    <>
      <PageTitle>Mein Account</PageTitle>
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <ProfileBanner me={me} height={100} />
        <div className="flex items-end gap-4 px-4">
          <div className="-mt-10 rounded-full border-[6px] border-surface bg-surface">
            <Avatar name={displayName(me)} src={me.avatar_url} size={80} />
          </div>
          <div className="min-w-0 flex-1 pb-2">
            <div className="truncate font-display text-xl font-bold">{displayName(me)}</div>
            <div className="text-sm text-muted">@{me.username}</div>
          </div>
          <button onClick={() => open('profile')} className="mb-3 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover">
            Profil bearbeiten
          </button>
        </div>
        <div className="m-4 space-y-4 rounded-lg bg-app/40 p-4">
          <InfoRow label="Anzeigename" value={me.display_name || <span className="text-faint">Nicht festgelegt</span>} />
          <InfoRow label="Benutzername" value={me.username} />
          <InfoRow
            label="E-Mail"
            value={
              <>
                {showEmail ? email : masked}{' '}
                {hidePersonal ? (
                  <span className="ml-1 text-sm text-faint">Streamer-Modus</span>
                ) : (
                  <button onClick={() => setShowEmail((v) => !v)} className="ml-1 text-sm text-accent hover:underline">
                    {showEmail ? 'Verbergen' : 'Anzeigen'}
                  </button>
                )}
              </>
            }
          />
        </div>
      </div>

      <PasswordSection me={me} />
      <DiscordSection me={me} />
      <SessionsSection />
      <StartupSettings />
      <UpdateSettings />

      <SectionTitle className="mt-10">Abmelden</SectionTitle>
      <button onClick={onLogout} className="flex items-center gap-2 rounded-lg border border-danger/60 px-4 py-2 text-sm font-semibold text-danger hover:bg-danger hover:text-white">
        <LogOut size={16} /> Auf diesem Gerät abmelden
      </button>
    </>
  )
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-[11px] font-bold uppercase tracking-wider text-faint">{label}</div>
      <div className="mt-0.5 text-[15px]">{value}</div>
    </div>
  )
}

function PasswordSection({ me }: { me: Me }) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const submit = async () => {
    if ([...next].length < 10) return setMsg({ ok: false, text: 'Das neue Passwort muss mindestens 10 Zeichen lang sein.' })
    if (next !== repeat) return setMsg({ ok: false, text: 'Die Passwörter stimmen nicht überein.' })
    setBusy(true)
    setMsg(null)
    try {
      await rest<void>('POST', '/me/password', { current_password: current, new_password: next })
      setMsg({ ok: true, text: 'Passwort geändert. Alle anderen Sitzungen wurden abgemeldet.' })
      dispatchEvent(new Event('lm-sessions-changed'))
      setCurrent('')
      setNext('')
      setRepeat('')
      setOpen(false)
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Ändern fehlgeschlagen.' })
    } finally {
      setBusy(false)
    }
  }

  const sendSetLink = async () => {
    setBusy(true)
    try {
      await api.forgot(me.email)
      setMsg({ ok: true, text: `Wir haben dir einen Link an ${me.email} geschickt.` })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Senden fehlgeschlagen.' })
    } finally {
      setBusy(false)
    }
  }

  if (me.has_password === false)
    return (
      <div className="mt-10">
        <SectionTitle>Passwort und Authentifizierung</SectionTitle>
        <p className="mb-3 text-sm text-muted">
          Du meldest dich mit Discord an und hast noch kein Passwort. Mit einem Passwort kannst du dich auch per E-Mail anmelden.
        </p>
        <div className="flex items-center gap-3">
          <button
            onClick={sendSetLink}
            disabled={busy || isDemoMode()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
          >
            Passwort per E-Mail festlegen
          </button>
          {msg && <span className={`text-sm ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</span>}
        </div>
      </div>
    )

  return (
    <div className="mt-10">
      <SectionTitle>Passwort und Authentifizierung</SectionTitle>
      {!open ? (
        <div className="flex items-center gap-3">
          <button
            onClick={() => setOpen(true)}
            disabled={isDemoMode()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
          >
            Passwort ändern
          </button>
          {msg && <span className={`text-sm ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</span>}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="space-y-3 rounded-card border border-line bg-surface p-4 animate-in"
        >
          <Field label="Aktuelles Passwort">
            <input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Neues Passwort" hint="Mindestens 10 Zeichen.">
            <input type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Neues Passwort bestätigen">
            <input type="password" autoComplete="new-password" required value={repeat} onChange={(e) => setRepeat(e.target.value)} className={inputClass} />
          </Field>
          {msg && !msg.ok && <p className="text-sm text-danger">{msg.text}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                setCurrent('')
                setNext('')
                setRepeat('')
                setMsg(null)
              }}
              className="rounded-lg px-4 py-2 text-sm text-muted hover:text-fg hover:underline"
            >
              Abbrechen
            </button>
            <button disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-50">
              Fertig
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function DiscordSection({ me }: { me: Me }) {
  const setMe = useStore((s) => s.setMe)
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  const act = async (fn: () => Promise<void>) => {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setMsg({ ok: false, text: e instanceof Error ? e.message : 'Das hat nicht geklappt.' })
    } finally {
      setBusy(false)
      setWaiting(false)
    }
  }

  const finish = async (r: DiscordReturn) => {
    if (r.error) throw new Error(discordErrorMessage(r.error))
    if (!r.link) throw new Error(discordErrorMessage(''))
    await rest<void>('POST', '/auth/discord/link/confirm', { code: r.link })
    setMe(await rest<Me>('GET', '/me'))
    setMsg({ ok: true, text: 'Discord ist jetzt verbunden.' })
  }

  // Web: back from Discord with a page reload (App.tsx opened this page).
  useEffect(() => {
    const back = takePendingDiscord()
    if (back) void act(() => finish(back))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const connect = () =>
    act(async () => {
      abort.current = new AbortController()
      setWaiting(true)
      const start = (loopback_port?: number) => rest<DiscordStart>('POST', '/auth/discord/link', { loopback_port })
      await finish(await runDiscordFlow(start, abort.current.signal))
    })

  const disconnect = () =>
    act(async () => {
      await rest<void>('DELETE', '/auth/discord/link')
      setMe({ ...(useStore.getState().me ?? me), discord_username: null })
    })

  return (
    <div className="mt-10">
      <SectionTitle>Verbindungen</SectionTitle>
      <div className="flex items-center gap-3 rounded-card border border-line bg-surface p-4">
        <div className="grid h-10 w-10 place-items-center rounded-full bg-[#5865F2] text-sm font-bold text-white">D</div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Discord</div>
          <div className="truncate text-sm text-muted">
            {me.discord_username ? `Verbunden als @${me.discord_username}` : 'Melde dich auch mit deinem Discord-Account an.'}
          </div>
        </div>
        {waiting && 'lumenDesktop' in window ? (
          <button onClick={() => abort.current?.abort()} className="rounded-lg px-3 py-2 text-sm text-muted hover:text-fg hover:underline">
            Abbrechen
          </button>
        ) : me.discord_username ? (
          <button
            onClick={disconnect}
            disabled={busy || isDemoMode()}
            className="rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-danger hover:text-danger disabled:opacity-40"
          >
            Trennen
          </button>
        ) : (
          <button
            onClick={connect}
            disabled={busy || isDemoMode()}
            className="rounded-lg bg-[#5865F2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#4752c4] disabled:opacity-40"
          >
            Verbinden
          </button>
        )}
      </div>
      {waiting && 'lumenDesktop' in window && <p className="mt-2 text-sm text-muted">Melde dich im Browser bei Discord an …</p>}
      {msg && <p className={`mt-2 text-sm ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</p>}
      {hasDiscordActivity() && <ActivityToggle />}
    </div>
  )
}

function ActivityToggle() {
  const on = usePrefs((s) => s.discordActivity)
  const set = usePrefs((s) => s.set)
  return (
    <ToggleRow
      title="Lumen als Aktivität in Discord zeigen"
      desc="Deine Discord-Freunde sehen „Lumen“ in deinem Profil, mit einem Download-Knopf. Klappt, wenn Discord auf diesem PC läuft."
      on={on}
      onChange={(v) => set({ discordActivity: v })}
    />
  )
}

function relTime(t: number) {
  const diff = Date.now() - t
  if (diff < 60_000) return 'gerade eben'
  if (diff < 3_600_000) return `vor ${Math.round(diff / 60_000)} Min.`
  if (diff < 86_400_000) return `vor ${Math.round(diff / 3_600_000)} Std.`
  return new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })
}

function SessionsSection() {
  const [sessions, setSessions] = useState<Session[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)

  const load = () =>
    rest<Session[]>('GET', '/me/sessions')
      .then((s) => {
        setError(null)
        setSessions(s.sort((a, b) => Number(b.current) - Number(a.current) || b.last_used_at - a.last_used_at))
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Sitzungen konnten nicht geladen werden.'))
  useEffect(() => {
    if (isDemoMode()) {
      setSessions([{ id: 'demo', device_name: 'Browser · Vorschau', ip: '127.0.0.1', created_at: Date.now(), last_used_at: Date.now(), current: true }])
      return
    }
    void load()
    // Changing the password signs the other devices out: the list follows.
    const onChange = () => void load()
    addEventListener('lm-sessions-changed', onChange)
    return () => removeEventListener('lm-sessions-changed', onChange)
  }, [])

  // A double click must not send a second request that fails after the first one worked.
  const revoking = useRef(new Set<string>())
  const revoke = async (id: string) => {
    if (revoking.current.has(id)) return
    revoking.current.add(id)
    try {
      await rest<void>('DELETE', `/me/sessions/${id}`)
      setError(null)
      setSessions((s) => s?.filter((x) => x.id !== id) ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Abmelden fehlgeschlagen.')
    } finally {
      revoking.current.delete(id)
    }
  }

  const others = sessions?.filter((s) => !s.current) ?? []
  return (
    <div className="mt-10">
      <SectionTitle>Geräte</SectionTitle>
      <p className="mb-3 text-sm text-muted">Hier siehst du alle Geräte, auf denen du gerade angemeldet bist.</p>
      {error && <p className="mb-2 text-sm text-danger">{error}</p>}
      {!sessions && !error && <p className="text-sm text-faint">Wird geladen…</p>}
      <div className="space-y-2">
        {sessions?.map((s) => (
          <div key={s.id} className="flex items-center gap-3 rounded-card border border-line bg-surface px-4 py-3">
            <div className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-muted">
              {/desktop/i.test(s.device_name) ? <Laptop size={20} /> : <Monitor size={20} />}
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate font-semibold">
                {s.device_name}
                {s.current && <span className="ml-2 rounded bg-success/15 px-1.5 py-0.5 text-[11px] font-bold text-success uppercase">Dieses Gerät</span>}
              </div>
              <div className="truncate text-xs text-muted">
                {s.ip} · zuletzt aktiv {relTime(s.last_used_at)} · angemeldet seit {relTime(s.created_at)}
              </div>
            </div>
            {!s.current && (
              <button onClick={() => void revoke(s.id)} title="Abmelden" className="rounded-lg p-2 text-muted hover:bg-danger/15 hover:text-danger">
                <X size={18} />
              </button>
            )}
          </div>
        ))}
      </div>
      {others.length > 0 && (
        <button onClick={() => setConfirmAll(true)} className="mt-3 flex items-center gap-2 rounded-lg border border-danger/60 px-3 py-1.5 text-sm font-semibold text-danger hover:bg-danger hover:text-white">
          <Shield size={15} /> Alle anderen Geräte abmelden
        </button>
      )}
      {confirmAll && (
        <ConfirmDialog
          title="Alle anderen Geräte abmelden"
          confirmLabel="Abmelden"
          onConfirm={async () => {
            await rest<void>('DELETE', '/me/sessions')
            setSessions((s) => s?.filter((x) => x.current) ?? null)
          }}
          onClose={() => setConfirmAll(false)}
        >
          {others.length} {others.length === 1 ? 'Gerät wird' : 'Geräte werden'} abgemeldet und {others.length === 1 ? 'muss' : 'müssen'} sich neu anmelden.
        </ConfirmDialog>
      )}
    </div>
  )
}

// ---------- Profil ----------

const ACCENTS = ['#8b5cf6', '#ec4899', '#f43f5e', '#f59e0b', '#22c55e', '#06b6d4', '#3b82f6', '#64748b']
const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp'

type ImageEdit = { file: File; url: string } | 'remove' | null

function ProfileBanner({ me, height, override }: { me: Pick<Me, 'banner_url' | 'accent_color'>; height: number; override?: string | null }) {
  const url = override !== undefined ? override : mediaUrl(me.banner_url)
  const accent = me.accent_color ?? 'var(--lm-accent)'
  return (
    <div
      className="w-full bg-cover bg-center"
      style={{
        height,
        backgroundColor: accent,
        backgroundImage: url ? `url("${url}")` : `linear-gradient(135deg, ${accent}, color-mix(in srgb, ${accent} 45%, black))`,
      }}
    />
  )
}

function ProfilePage() {
  const me = useStore((s) => s.me)
  const [displayNameV, setDisplayName] = useState(me?.display_name ?? '')
  const [bio, setBio] = useState(me?.bio ?? '')
  const [accent, setAccent] = useState<string | null>(me?.accent_color ?? null)
  const [avatar, setAvatar] = useState<ImageEdit>(null)
  const [banner, setBanner] = useState<ImageEdit>(null)
  const [deco, setDeco] = useState<Cosmetics>(() => cosmeticsOf(me ?? {}))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const avatarInput = useRef<HTMLInputElement>(null)
  const bannerInput = useRef<HTMLInputElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const [nag, setNag] = useState(false)

  // Free preview object URLs once they are replaced or the page closes.
  useEffect(() => () => void (avatar && avatar !== 'remove' && URL.revokeObjectURL(avatar.url)), [avatar])
  useEffect(() => () => void (banner && banner !== 'remove' && URL.revokeObjectURL(banner.url)), [banner])

  const dirty = useMemo(
    () =>
      !!me &&
      (displayNameV.trim() !== (me.display_name ?? '') ||
        bio !== (me.bio ?? '') ||
        accent !== (me.accent_color ?? null) ||
        avatar !== null ||
        banner !== null ||
        COSMETIC_KEYS.some((k) => deco[k] !== (me[k] ?? null))),
    [me, displayNameV, bio, accent, avatar, banner, deco],
  )

  useEffect(() => {
    unsaved.current = dirty
    return () => void (unsaved.current = false)
  }, [dirty])
  // Closing or switching pages with unsaved changes: the bar shakes and turns red for a moment.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onNag = () => {
      setNag(true)
      clearTimeout(timer)
      timer = setTimeout(() => setNag(false), 1600)
      play(bar.current, [0, -10, 9, -6, 4, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 420, key: 'nag' })
    }
    addEventListener('lm-unsaved', onNag)
    return () => {
      removeEventListener('lm-unsaved', onNag)
      clearTimeout(timer)
    }
  }, [])

  if (!me) return null

  const pick = (kind: 'avatar' | 'banner', file: File | undefined) => {
    if (!file) return
    if (!IMAGE_TYPES.split(',').includes(file.type)) return setMsg({ ok: false, text: 'Nur PNG, JPEG, GIF oder WebP.' })
    setMsg(null)
    const edit = { file, url: URL.createObjectURL(file) }
    if (kind === 'avatar') setAvatar(edit)
    else setBanner(edit)
  }

  const reset = () => {
    setDisplayName(me.display_name ?? '')
    setBio(me.bio ?? '')
    setAccent(me.accent_color ?? null)
    setDeco(cosmeticsOf(me))
    setAvatar(null)
    setBanner(null)
    setMsg(null)
  }

  const save = async () => {
    setBusy(true)
    setMsg(null)
    // What goes out now; anything changed while it is on its way stays as typed or picked.
    const sent = { bio, deco, avatar, banner }
    try {
      const patch: Parameters<typeof updateProfile>[0] = {}
      if (displayNameV.trim() !== (me.display_name ?? '')) patch.display_name = displayNameV.trim() || null
      if (bio !== (me.bio ?? '')) patch.bio = bio.trim() || null
      if (accent !== (me.accent_color ?? null)) patch.accent_color = accent
      for (const k of COSMETIC_KEYS) if (deco[k] !== (me[k] ?? null)) patch[k] = deco[k]?.trim() || null
      if (Object.keys(patch).length) await updateProfile(patch)
      if (avatar) await uploadImage('avatar', avatar === 'remove' ? null : avatar.file)
      if (banner) await uploadImage('banner', banner === 'remove' ? null : banner.file)
      // Back to what the server stored (trimmed pronouns), so the unsaved-changes bar goes away.
      const stored = useStore.getState().me ?? me
      setDeco((d) => (d === sent.deco ? cosmeticsOf(stored) : d))
      setBio((b) => (b === sent.bio ? (stored.bio ?? '') : b))
      setAvatar((a) => (a === sent.avatar ? null : a))
      setBanner((b) => (b === sent.banner ? null : b))
      setMsg({ ok: true, text: 'Profil gespeichert.' })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Speichern fehlgeschlagen.' })
    } finally {
      setBusy(false)
    }
  }

  const avatarPreview = avatar === 'remove' ? null : avatar ? avatar.url : me.avatar_url
  const bannerPreview = banner === 'remove' ? null : banner ? banner.url : mediaUrl(me.banner_url)
  const previewName = displayNameV.trim() || me.username
  // Everything the preview card shows, as the profile will look once saved.
  const preview = { ...me, ...deco, display_name: displayNameV.trim() || null, accent_color: accent }
  const previewEffect = effectOf(preview)

  return (
    <>
      <PageTitle>Profil</PageTitle>
      <div className="grid gap-8 @xl:grid-cols-[1fr_300px]">
        <div className="space-y-6">
          <Field label="Anzeigename" hint="So sehen dich andere. Leer lassen, um deinen Benutzernamen zu verwenden.">
            <input value={displayNameV} maxLength={32} onChange={(e) => setDisplayName(e.target.value)} placeholder={me.username} className={inputClass} />
          </Field>

          <div>
            <SectionTitle>Avatar</SectionTitle>
            <div className="flex gap-2">
              <button onClick={() => avatarInput.current?.click()} className="flex items-center gap-2 rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent hover:bg-accent-hover">
                <ImagePlus size={16} /> Avatar ändern
              </button>
              {(me.avatar_url || (avatar && avatar !== 'remove')) && avatar !== 'remove' && (
                <button onClick={() => setAvatar(me.avatar_url ? 'remove' : null)} className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-muted hover:text-danger">
                  <Trash2 size={15} /> Entfernen
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-faint">PNG, JPEG, WebP oder animiertes GIF.</p>
            <input ref={avatarInput} type="file" accept={IMAGE_TYPES} hidden onChange={(e) => (pick('avatar', e.target.files?.[0]), (e.target.value = ''))} />
          </div>

          <div>
            <SectionTitle>Profilbanner</SectionTitle>
            <div className="flex gap-2">
              <button onClick={() => bannerInput.current?.click()} className="flex items-center gap-2 rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent hover:bg-accent-hover">
                <ImagePlus size={16} /> Banner ändern
              </button>
              {(me.banner_url || (banner && banner !== 'remove')) && banner !== 'remove' && (
                <button onClick={() => setBanner(me.banner_url ? 'remove' : null)} className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-muted hover:text-danger">
                  <Trash2 size={15} /> Entfernen
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-faint">Empfohlen 600 × 240.</p>
            <input ref={bannerInput} type="file" accept={IMAGE_TYPES} hidden onChange={(e) => (pick('banner', e.target.files?.[0]), (e.target.value = ''))} />
          </div>

          <div>
            <SectionTitle>Akzentfarbe</SectionTitle>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setAccent(null)}
                title="Standard"
                className={`grid h-9 w-9 place-items-center rounded-lg border-2 bg-surface-2 text-xs text-muted ${accent === null ? 'border-fg' : 'border-transparent'}`}
              >
                Std
              </button>
              {ACCENTS.map((c) => (
                <button
                  key={c}
                  onClick={() => setAccent(c)}
                  title={c}
                  className={`grid h-9 w-9 place-items-center rounded-lg border-2 transition-transform hover:scale-105 ${accent === c ? 'border-fg' : 'border-transparent'}`}
                  style={{ background: c }}
                >
                  {accent === c && <Check size={16} className="text-white" />}
                </button>
              ))}
              <label className="relative grid h-9 w-9 cursor-pointer place-items-center overflow-hidden rounded-lg border-2 border-dashed border-faint text-faint hover:text-fg" title="Eigene Farbe">
                <Palette size={16} />
                <input type="color" value={accent ?? '#8b5cf6'} onChange={(e) => setAccent(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
              </label>
              {accent && !ACCENTS.includes(accent) && <span className="font-mono text-xs text-muted">{accent}</span>}
            </div>
          </div>

          <Field label="Über mich">
            <div className="relative">
              <textarea
                value={bio}
                maxLength={190}
                rows={4}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Erzähl etwas über dich…"
                className={`${inputClass} resize-none pb-6`}
              />
              <span className={`absolute right-3 bottom-2 text-xs tabular-nums ${bio.length >= 180 ? 'text-warning' : 'text-faint'}`}>{190 - bio.length}</span>
            </div>
          </Field>

          <div className="border-t border-line pt-6">
            <h3 className="mb-1 font-display text-lg font-bold">Profil-Deko</h3>
            <p className="mb-5 text-sm text-muted">Rahmen, Effekte, Namensstile und Themes – in Lumen für alle kostenlos, ohne Abo. Alle sehen deine Deko.</p>
            <ProfileDecoPickers value={deco} onChange={(p) => setDeco((d) => ({ ...d, ...p }))} name={previewName} />
          </div>
        </div>

        <div className="@xl:sticky @xl:top-0 @xl:self-start">
          <SectionTitle>Vorschau</SectionTitle>
          <div className="pf-card relative overflow-hidden rounded-card border border-line bg-elevated shadow-xl" {...themeProps(preview)}>
            <ProfileFrame user={preview} />
            {/* Picking another effect plays its intro again (a new id restarts the canvas). */}
            {previewEffect && <ProfileEffect id={previewEffect} />}
            <ProfileBanner me={{ banner_url: null, accent_color: accent }} height={110} override={bannerPreview} />
            <div className="-mt-11 px-4">
              <div className="inline-block rounded-full border-[6px] border-[color:var(--pf-top,var(--lm-elevated))] bg-[var(--pf-top,var(--lm-elevated))]">
                <Avatar
                  name={previewName}
                  src={avatarPreview}
                  size={80}
                  status="online"
                  ring="border-[color:var(--pf-top,var(--lm-elevated))]"
                  decoration={decorationOf(preview)}
                  decoAnim="loop"
                />
              </div>
              <StyledName user={preview} live={false} preview anim="loop" className="block font-display text-xl font-bold leading-tight" />
              <div className="text-sm text-muted">@{me.username}</div>
              {deco.pronouns?.trim() && <div className="text-sm text-muted">{deco.pronouns.trim()}</div>}
            </div>
            <div className="space-y-3 p-4">
              <div className="h-px bg-line" />
              <div>
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-faint">Über mich</div>
                <p className="text-sm break-words whitespace-pre-wrap">{bio || <span className="text-faint">Noch keine Beschreibung.</span>}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {msg && !dirty && <p className={`mt-6 text-sm ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</p>}

      {dirty && (
        <div ref={bar} className={`sticky bottom-4 mt-8 flex items-center gap-3 rounded-card border px-4 py-2.5 shadow-2xl transition-colors animate-in ${nag ? 'border-danger bg-danger/20' : 'border-line bg-elevated'}`}>
          <span className="min-w-0 flex-1 text-sm">
            {msg && !msg.ok ? <span className="text-danger">{msg.text}</span> : nag ? 'Erst speichern oder zurücksetzen!' : 'Achtung – du hast ungespeicherte Änderungen!'}
          </span>
          <button onClick={reset} className="rounded-lg px-3 py-1.5 text-sm text-muted hover:text-fg hover:underline">
            Zurücksetzen
          </button>
          <button onClick={() => void save()} disabled={busy} className="rounded-lg bg-success px-4 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50">
            {busy ? 'Speichert…' : 'Änderungen speichern'}
          </button>
        </div>
      )}
    </>
  )
}

// ---------- Darstellung ----------

/** When profile, area and name effects pause to spare the GPU (lib/fxSleep.ts). */
function FxSleepRows() {
  const { idle, background } = useSleepPrefs()
  return (
    <>
      <div className="flex flex-wrap items-center gap-4 border-b border-line py-4">
        <div className="min-w-0 flex-1">
          <div className="font-medium">Effekte pausieren</div>
          <div className="text-sm text-muted">Wenn du so lange nichts machst, halten Profil-, Bereichs- und Namenseffekte an. Schont Akku und Grafikkarte. Jede Bewegung startet sie wieder.</div>
        </div>
        <select
          value={idle}
          onChange={(e) => setSleepPrefs({ idle: Number(e.target.value) })}
          className="rounded-md border border-line bg-app/60 px-2 py-1.5 text-sm outline-none focus:border-accent"
          aria-label="Effekte pausieren nach"
        >
          {IDLE_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      <ToggleRow title="Im Hintergrund pausieren" desc="Effekte halten an, solange ein anderes Fenster vorne ist oder Lumen minimiert ist." on={background} onChange={(v) => setSleepPrefs({ background: v })} />
    </>
  )
}

const SWATCH: Record<string, string> = {
  nebula: 'radial-gradient(circle at 75% 30%,#ffce6d 0 14%,transparent 15%),linear-gradient(160deg,#2a1c41,#633b9e 60%,#16141f)',
  'glass-dark': 'linear-gradient(135deg,#1b1530,#7c3aed 140%)',
  'clean-dark': 'linear-gradient(135deg,#17171d,#26262f)',
  'modern-glass': 'linear-gradient(135deg,#a855f7,#ec4899 60%,#3b82f6)',
  minecraft: 'repeating-linear-gradient(90deg,#5fbf3a 0 12px,#4a9a2c 12px 24px)',
  neon: 'linear-gradient(135deg,#07060d 30%,#c026d3 70%,#22d3ee)',
}

function AppearancePage() {
  const { theme, mode, setTheme, setMode } = useTheme()
  const modes: [ModePref, string, typeof Sun][] = [
    ['system', 'System', Monitor],
    ['dark', 'Dunkel', Moon],
    ['light', 'Hell', Sun],
  ]
  return (
    <>
      <PageTitle>Darstellung</PageTitle>
      <SectionTitle>Design</SectionTitle>
      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {THEMES.map((t) => (
          <button
            key={t.id}
            onClick={() => setTheme(t.id)}
            className={`overflow-hidden rounded-card border text-left transition-all hover:-translate-y-0.5 ${theme === t.id ? 'border-accent ring-2 ring-accent/40' : 'border-line'}`}
          >
            <div className="relative h-20" style={{ background: SWATCH[t.id] }}>
              {theme === t.id && (
                <span className="absolute top-2 right-2 grid h-6 w-6 place-items-center rounded-full bg-accent text-on-accent">
                  <Check size={14} />
                </span>
              )}
            </div>
            <div className="bg-surface p-2.5">
              <div className="text-sm font-semibold">{t.name}</div>
              <div className="text-xs text-muted">{t.hint}</div>
            </div>
          </button>
        ))}
      </div>

      <SectionTitle>Farbverlauf</SectionTitle>
      <ColorThemePicker />

      <SectionTitle>Hell / Dunkel</SectionTitle>
      <div className="inline-flex rounded-card border border-line bg-surface p-1">
        {modes.map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setMode(id)}
            className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${mode === id ? 'bg-accent text-on-accent' : 'text-muted hover:text-fg'}`}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      <SectionTitle className="mt-8">Animationen</SectionTitle>
      <MotionPicker />
      <SaverRow />
      <FewImagesRow />
      <FxSleepRows />

      <SectionTitle className="mt-8">Bereichs-Effekte</SectionTitle>
      <AreaFxPicker />

      <SectionTitle className="mt-8">Lesbarkeit</SectionTitle>
      <ReadingControls />

      <SectionTitle className="mt-8">Layout</SectionTitle>
      <LayoutSettings />

      <SectionTitle className="mt-8">App-Symbol</SectionTitle>
      <AppIconPicker />

      <SectionTitle className="mt-8">Einführung</SectionTitle>
      <button type="button" onClick={restartTour} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm font-medium hover:border-accent hover:text-fg">
        <Sparkles size={16} className="text-accent" /> Einführung nochmal ansehen
      </button>
      <p className="mt-2 text-xs text-faint">Zeigt dir nochmal, wo alles ist, und lässt dich einen Effekt wählen.</p>
    </>
  )
}

/** App colour themes: a gradient over the whole app background, preset or own colours (kept on this device). */
function ColorThemePicker() {
  const ct = useColorTheme()
  const swatch = (id: string | null, name: string, bg: string) => (
    <button
      key={id ?? 'none'}
      type="button"
      onClick={() => setColorTheme(id)}
      title={name}
      aria-pressed={ct.id === id}
      className={`flex flex-col items-center gap-1 rounded-lg p-1 text-[11px] text-muted hover:text-fg ${ct.id === id ? 'text-fg' : ''}`}
    >
      <span
        className={`grid h-11 w-11 place-items-center rounded-full border transition-transform hover:scale-105 ${ct.id === id ? 'border-accent ring-2 ring-accent/50' : 'border-line'}`}
        style={{ background: bg }}
      >
        {ct.id === id && <Check size={16} className="text-white drop-shadow" />}
      </span>
      <span className="max-w-16 truncate">{name}</span>
    </button>
  )
  const setColor = (i: number, c: string) => setCustomColors(ct.custom.map((x, j) => (j === i ? c : x)))
  return (
    <div className="mb-8">
      <div className="flex flex-wrap gap-1">
        {swatch(null, 'Aus', 'var(--lm-surface-2)')}
        {COLOR_PRESETS.map((p) => swatch(p.id, p.name, colorGradient({ id: p.id, custom: [], angle: 0 }) ?? ''))}
        {swatch('custom', 'Eigener', colorGradient({ ...ct, id: 'custom' }) ?? '')}
      </div>
      {ct.id === 'custom' && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-3 text-sm">
          {ct.custom.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <input type="color" value={c} onChange={(e) => setColor(i, e.target.value)} aria-label={`Farbe ${i + 1}`} className="h-8 w-10 cursor-pointer rounded border border-line bg-transparent" />
              {ct.custom.length > 2 && (
                <button type="button" onClick={() => setCustomColors(ct.custom.filter((_, j) => j !== i))} aria-label={`Farbe ${i + 1} entfernen`} className="text-muted hover:text-danger">
                  <X size={14} />
                </button>
              )}
            </span>
          ))}
          {ct.custom.length < MAX_CUSTOM && (
            <button type="button" onClick={() => setCustomColors([...ct.custom, ct.custom[ct.custom.length - 1]])} className="rounded-lg border border-line px-2 py-1 text-xs text-muted hover:text-fg">
              + Farbe
            </button>
          )}
          <label className="flex min-w-40 flex-1 items-center gap-2">
            <span className="text-xs text-muted">Richtung</span>
            <input type="range" min={0} max={360} step={5} value={ct.angle} onChange={(e) => setCustomAngle(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--lm-accent)]" />
            <output className="w-10 text-right text-xs text-muted tabular-nums">{ct.angle}°</output>
          </label>
        </div>
      )}
      <p className="mt-2 text-xs text-faint">Liegt über dem gewählten Design. Bei Glas-Designs scheint der Verlauf durch die Leisten. Nur auf diesem Gerät.</p>
    </div>
  )
}

/** Message text size, line height and contrast, local to this device (Alt+L toggles the reading mode itself). */
function ReadingControls() {
  const { size, line, gap, contrast, compact, spoilers, embeds, animEmoji, reactions, stickerHints, underline, typing, spellcheck, sendButton, shrinkUploads, compactAvatars, gifs, clock12, nameStyles, saturation, speechRate, nameColor, zoom } = useReading()
  const forcedSend = useNeedsSendButton()
  const emoticons = useEmoticons((s) => s.on)
  const slider = (label: string, value: number | null, fallback: number, range: { min: number; max: number; step: number }, onChange: (v: number | null) => void, show: (v: number) => string) => (
    <label className="flex items-center gap-4 border-b border-line py-3 text-sm">
      <span className="w-28 shrink-0 font-medium">{label}</span>
      <input
        type="range"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value ?? fallback}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-w-0 flex-1 accent-[var(--lm-accent)]"
      />
      <output className="w-16 shrink-0 text-right text-muted tabular-nums">{value == null ? 'Standard' : show(value)}</output>
      <button type="button" onClick={() => onChange(null)} disabled={value == null} className="shrink-0 text-xs text-muted hover:text-fg disabled:opacity-40">
        Zurücksetzen
      </button>
    </label>
  )
  return (
    <>
      {slider('Schriftgröße', size, 15, SIZE_RANGE, setReadSize, (v) => `${v} px`)}
      {slider('Zeilenhöhe', line, 1.6, LINE_RANGE, setReadLine, (v) => v.toFixed(2).replace('.', ','))}
      {slider('Gruppenabstand', gap, 17, GAP_RANGE, setReadGap, (v) => `${v} px`)}
      {slider('Sättigung', saturation, 100, SATURATION_RANGE, setSaturation, (v) => `${v} %`)}
      {canZoom() && (
        <label className="flex items-center gap-4 border-b border-line py-3 text-sm">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Zoomstufe</span>
            <span className="block text-xs text-muted">Das ganze Fenster größer oder kleiner, auch mit Strg + und Strg − (Strg 0: 100 %). Gilt nur auf diesem Gerät.</span>
          </span>
          <select
            value={zoom ?? 1}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="shrink-0 rounded-lg border border-line bg-surface-2 px-2 py-1 tabular-nums outline-none focus:border-accent"
          >
            {ZOOM_STEPS.map((z) => (
              <option key={z} value={z}>
                {Math.round(z * 100)} %
              </option>
            ))}
          </select>
        </label>
      )}
      {canSpeak() && (
        <>
          {slider('Vorlese-Tempo', speechRate, 1, SPEECH_RANGE, setSpeechRate, (v) => `${v.toFixed(1).replace('.', ',')}×`)}
          <div className="flex justify-end border-b border-line py-2">
            <button type="button" onClick={() => speak('So klingt Vorlesen in Lumen.')} className="rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-medium text-fg hover:bg-accent-soft">
              Probe anhören
            </button>
          </div>
        </>
      )}
      <ToggleRow title="Mehr Kontrast" desc="Dunklerer Chat-Hintergrund und kräftigerer Nebentext. Gilt nur auf diesem Gerät." on={contrast} onChange={setContrast} />
      <ToggleRow title="Links immer unterstreichen" desc="Links in Nachrichten sind auch ohne Farbe gut zu erkennen, nicht erst beim Darüberfahren. Gilt nur auf diesem Gerät." on={underline} onChange={setUnderline} />
      <ToggleRow title="Kompakte Nachrichten" desc="Ohne Profilbilder, Name und Uhrzeit stehen direkt vor dem Text – mehr Nachrichten auf einen Blick. Gilt nur auf diesem Gerät." on={compact} onChange={setCompact} />
      {compact && <ToggleRow title="Avatare im kompakten Modus" desc="Ein kleines Profilbild vor dem Namen, damit du auch kompakt auf einen Blick siehst, wer schreibt. Gilt nur auf diesem Gerät." on={compactAvatars} onChange={setCompactAvatars} />}
      <ToggleRow title="Spoiler immer zeigen" desc="Verborgener Text und Spoiler-Bilder sind gleich zu sehen (Text lässt sich per Klick wieder verbergen). Gilt nur auf diesem Gerät." on={spoilers} onChange={setSpoilers} />
      <ToggleRow title="Emoticons in Emojis umwandeln" desc="Beim Senden wird aus :) ein 🙂, aus <3 ein ❤️ (nicht in Code oder Links). Gilt nur auf diesem Gerät." on={emoticons} onChange={setEmoticons} />
      <ToggleRow title="Link-Vorschauen anzeigen" desc="Verlinkte Videos bekommen einen Player unter der Nachricht. Aus: nur der Link. Einzelne Links ohne Vorschau: in <spitze Klammern> setzen. Gilt nur auf diesem Gerät." on={embeds} onChange={setEmbeds} />
      <ToggleRow title="Animierte Emojis und Sticker abspielen" desc="Aus: bewegte Server-Emojis und Sticker stehen still und bewegen sich erst, wenn du mit der Maus darauf zeigst. Gilt nur auf diesem Gerät." on={animEmoji} onChange={setAnimEmoji} />
      <ToggleRow title="GIFs automatisch abspielen" desc="Aus: hochgeladene GIF-Bilder stehen still und laufen erst, wenn du mit der Maus darauf zeigst. Gilt nur auf diesem Gerät." on={gifs} onChange={setGifs} />
      <ToggleRow title="24-Stunden-Uhr" desc="Aus: Uhrzeiten erscheinen im 12-Stunden-Format mit AM/PM (3:05 PM statt 15:05). Gilt nur auf diesem Gerät." on={!clock12} onChange={(v) => setClock12(!v)} />
      <ToggleRow title="Namensstile anzeigen" desc="Aus: Namen erscheinen überall in normaler Schrift, ohne Schriftarten, Farbverläufe und Effekte (die einfache Namensfarbe bleibt). Gilt nur auf diesem Gerät." on={nameStyles} onChange={setNameStyles} />
      <label className="flex items-center gap-4 border-b border-line py-3 text-sm">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Namensfarben</span>
          <span className="block text-xs text-muted">Wie die Farbe, die sich jemand ausgesucht hat, an seinem Namen erscheint. Gilt nur auf diesem Gerät.</span>
        </span>
        <select
          value={nameColor}
          onChange={(e) => setNameColor(e.target.value as 'name' | 'dot' | 'off')}
          className="shrink-0 rounded-lg border border-line bg-surface-2 px-2 py-1 outline-none focus:border-accent"
        >
          <option value="name">Im Namen</option>
          <option value="dot">Als Punkt davor</option>
          <option value="off">Nicht anzeigen</option>
        </select>
      </label>
      <ToggleRow title="Emoji-Reaktionen anzeigen" desc="Aus: unter Nachrichten stehen keine Reaktionen. Reagieren geht weiter über das Menü der Nachricht. Gilt nur auf diesem Gerät." on={reactions} onChange={setShowReactions} />
      <ToggleRow title="Sticker-Vorschläge" desc="Besteht deine Nachricht nur aus einem Wort oder Emoji, das zu einem Sticker passt, erscheint er über dem Eingabefeld; ein Klick schickt den Sticker statt des Textes. Gilt nur auf diesem Gerät." on={stickerHints} onChange={setStickerHints} />
      <ToggleRow title="Zeigen, wenn ich tippe" desc="Andere sehen „… tippt“, solange du schreibst. Aus: von diesem Gerät geht kein Tipp-Hinweis raus, du siehst das Tippen der anderen aber weiter." on={typing} onChange={setShowTyping} />
      <ToggleRow title="Rechtschreibprüfung" desc="Vertippte Wörter im Nachrichtenfeld werden rot unterstrichen (Prüfung durch Browser bzw. System). Gilt nur auf diesem Gerät." on={spellcheck} onChange={setSpellcheck} />
      {!forcedSend && <ToggleRow title="Senden-Knopf zeigen" desc="Der Pfeil rechts im Nachrichtenfeld. Aus: gesendet wird mit Enter (auf Handy und Tablet bleibt er immer). Gilt nur auf diesem Gerät." on={sendButton} onChange={setSendButton} />}
      <ToggleRow
        title="Bilder beim Hochladen verkleinern"
        desc="Fotos gehen ohne versteckte Angaben (Kamera, Aufnahmeort) hoch, große Bilder (über 1,5 MB oder 2560 Pixel) kleiner – schneller gesendet, weniger Platz auf dem Server. GIFs und bewegte Bilder bleiben, wie sie sind. Gilt nur auf diesem Gerät."
        on={shrinkUploads}
        onChange={setShrinkUploads}
      />
      <p className="mt-3 text-xs text-faint">Lesemodus: Alt + L blendet Server-, Kanal- und Mitgliederleiste aus und hält den Text auf 800 px. Esc beendet ihn.</p>
    </>
  )
}

function SaverRow() {
  const saver = useSaver((s) => s.saver)
  return (
    <div className="mt-6">
      <ToggleRow
        title="Sparmodus"
        desc="Deckende Flächen statt Glas, kein Nebel, kein Dunst, kein Lichtreflex und keine Pegelwelle. Schont Grafikkarte und Akku. Gilt nur auf diesem Gerät."
        on={saver}
        onChange={setSaver}
      />
    </div>
  )
}

function FewImagesRow() {
  const fewImages = useFewImages((s) => s.fewImages)
  return (
    <ToggleRow
      title="Bildarm"
      desc="Bilder im Chat erscheinen als kleiner Knopf „Bild anzeigen“ statt als große Vorschau. Ein Klick öffnet die Bildansicht. Gilt nur auf diesem Gerät."
      on={fewImages}
      onChange={setFewImages}
    />
  )
}

function MotionPicker() {
  const motion = useMotion((s) => s.motion)
  const options: [MotionPref, string][] = [
    ['on', 'Immer an'],
    ['system', 'Wie im System'],
    ['off', 'Aus'],
  ]
  return (
    <>
      <div className="inline-flex rounded-card border border-line bg-surface p-1">
        {options.map(([id, label]) => (
          <button
            key={id}
            onClick={() => setMotion(id)}
            className={`rounded-lg px-3 py-1.5 text-sm ${motion === id ? 'bg-accent text-on-accent' : 'text-muted hover:text-fg'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-faint">Übergänge, Nebel, Funken und die Anruf-Animation. „Aus“ hält alles still.</p>
    </>
  )
}

// ---------- Benachrichtigungen ----------

/** Picks the tone for new messages or mentions; choosing (or ▶) plays it. */
function TonePick({ kind, label }: { kind: 'message' | 'mention'; label: string }) {
  const [tone, setTone] = useState(() => messageTone(kind))
  return (
    <label className="flex items-center gap-2">
      <span className="w-28 shrink-0 text-muted">{label}</span>
      <select
        value={tone}
        onChange={(e) => {
          setTone(e.target.value)
          setMessageTone(kind, e.target.value)
        }}
        className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-2 py-1 outline-none focus:border-accent"
      >
        {MESSAGE_TONES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => previewTone(tone)} title="Anhören" aria-label={`${label}: Ton anhören`} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-fg">
        <Play size={14} />
      </button>
    </label>
  )
}

/** "Uhr · gerade aktiv", kept current while the page is open. */
function QuietNow() {
  useNow(true)
  return <span className="text-faint">Uhr{inQuietHours() ? ' · gerade aktiv' : ''}</span>
}

/** Stichwörter (lib/keywords): own words that notify and highlight like a mention. */
function KeywordRows() {
  const words = useKeywords((s) => s.words)
  const [draft, setDraft] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const add = () => {
    const w = draft.trim()
    if (!w) return
    if (addKeyword(w)) return void (setDraft(''), setNote(null))
    setNote(words.length >= MAX_KEYWORDS ? `Höchstens ${MAX_KEYWORDS} Stichwörter.` : 'Das Stichwort gibt es schon.')
  }
  return (
    <div className="border-b border-line py-4">
      <div className="font-medium">Stichwörter</div>
      <div className="text-sm text-muted">
        Schreibt jemand eines dieser Wörter, wirst du benachrichtigt wie bei einer Erwähnung und die Nachricht ist gelb markiert. Ganze Wörter, Groß- und Kleinschreibung egal. Stummgeschaltete Kanäle bleiben still. Nur auf diesem Gerät.
      </div>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          ref={input}
          value={draft}
          onChange={(e) => (setDraft(e.target.value), setNote(null))}
          aria-invalid={!!note || undefined}
          aria-describedby={note ? 'kw-note' : undefined}
          maxLength={40}
          placeholder="z. B. CousinSMP"
          aria-label="Neues Stichwort"
          className="min-w-0 flex-1 rounded-md border border-line bg-surface px-3 py-1.5 text-sm outline-none focus:border-accent"
        />
        <button type="submit" disabled={!draft.trim()} className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40">
          Hinzufügen
        </button>
      </form>
      {note && (
        <p id="kw-note" className="mt-2 text-sm text-danger" role="alert">
          {note}
        </p>
      )}
      {words.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Stichwörter">
          {words.map((w) => (
            <li key={w} className="flex items-center gap-1 rounded-full border border-warning/50 bg-warning/10 py-0.5 pr-1 pl-3 text-sm">
              {w}
              <button
                type="button"
                onClick={() => (removeKeyword(w), input.current?.focus())}
                aria-label={`„${w}“ entfernen`}
                className="grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-black/10 hover:text-fg"
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Einblendung über anderen Apps (lib/overlay); only the desktop app can lay a window over games. */
function OverlayRows() {
  const { on, corner } = useOverlaySettings()
  const key = useOverlayKey((s) => s.key)
  if (!overlayBridge()) return null
  const corners: [OverlayCorner, string][] = [
    ['top-left', 'Oben links'],
    ['top-right', 'Oben rechts'],
    ['bottom-left', 'Unten links'],
    ['bottom-right', 'Unten rechts'],
  ]
  return (
    <ToggleRow
      title="Einblendung über anderen Apps"
      desc="Während Lumen im Hintergrund ist (z. B. beim Spielen): wer gerade spricht und neue Nachrichten. Mit der Maus drüber kommen Anrufsteuerung und ein kleiner Chat dazu, sonst gehen Klicks durch."
      on={on}
      onChange={(v) => setOverlay({ on: v })}
    >
      {on && key && <p className="mt-2 text-sm text-faint">{key.replace('Shift', 'Umschalt')} blendet sie aus und wieder ein, auch im Spiel.</p>}
      {on && (
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          {corners.map(([c, label]) => (
            <button
              key={c}
              type="button"
              onClick={() => setOverlay({ corner: c })}
              className={`rounded-md border px-3 py-1 ${corner === c ? 'border-accent bg-accent-soft text-fg' : 'border-line text-muted hover:text-fg'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </ToggleRow>
  )
}

function NotificationsPage() {
  const prefs = usePrefs()
  const supported = typeof Notification !== 'undefined'
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(supported ? Notification.permission : 'unsupported')

  const request = async () => {
    if (!supported) return
    const p = await Notification.requestPermission()
    setPermission(p)
    if (p === 'granted') prefs.set({ desktopNotifications: true })
  }

  return (
    <>
      <PageTitle>Benachrichtigungen</PageTitle>
      <ToggleRow
        title="Desktop-Benachrichtigungen aktivieren"
        desc="Bei Direktnachrichten und Erwähnungen, wenn Lumen nicht im Vordergrund ist."
        on={prefs.desktopNotifications && permission === 'granted'}
        disabled={permission === 'unsupported' || permission === 'denied'}
        onChange={(v) => (v && permission !== 'granted' ? void request() : prefs.set({ desktopNotifications: v }))}
      >
        {permission === 'default' && (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
            <Bell size={16} className="text-accent" />
            <span className="flex-1">Dein Browser muss Benachrichtigungen erst erlauben.</span>
            <button onClick={() => void request()} className="rounded-md bg-accent px-3 py-1 font-semibold text-on-accent hover:bg-accent-hover">
              Erlauben
            </button>
          </div>
        )}
        {permission === 'denied' && <p className="mt-2 text-sm text-danger">Benachrichtigungen sind blockiert. Erlaube sie in den Browser- bzw. Systemeinstellungen.</p>}
        {permission === 'unsupported' && <p className="mt-2 text-sm text-faint">Diese Umgebung unterstützt keine Desktop-Benachrichtigungen.</p>}
      </ToggleRow>
      <OverlayRows />
      <ToggleRow
        title="Nachrichtentext verbergen"
        desc="Desktop-Benachrichtigungen zeigen nur, wer geschrieben hat – praktisch beim Bildschirm-Teilen oder Streamen."
        on={prefs.hidePreview}
        onChange={(v) => prefs.set({ hidePreview: v })}
      />
      {'lumenDesktop' in window && (
        <>
          <ToggleRow
            title="Ungelesen-Zähler in der Taskleiste"
            desc="Die Zahl ungelesener Direktnachrichten und Erwähnungen erscheint am Lumen-Symbol (unter Linux und macOS, wo die Taskleiste das kann)."
            on={prefs.taskbarBadge}
            onChange={(v) => prefs.set({ taskbarBadge: v })}
          />
          <ToggleRow
            title="Taskleiste blinken lassen"
            desc="Kommt eine Benachrichtigung, während Lumen im Hintergrund ist, blinkt der Eintrag in der Taskleiste, bis du Lumen wieder öffnest."
            on={prefs.flashTaskbar}
            onChange={(v) => prefs.set({ flashTaskbar: v })}
          />
        </>
      )}
      <ToggleRow
        title="Nur bei Erwähnungen"
        desc="Nur benachrichtigen, wenn dich jemand @erwähnt oder dir antwortet – auch in Direktnachrichten."
        on={prefs.mentionsOnly}
        onChange={(v) => prefs.set({ mentionsOnly: v })}
      />
      <KeywordRows />
      <ToggleRow title="Sounds" desc="Töne für Nachrichten, Anrufe und Sprachkanäle abspielen." on={prefs.sounds} onChange={(v) => prefs.set({ sounds: v })}>
        {prefs.sounds && (
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <TonePick kind="message" label="Neue Nachricht" />
            <TonePick kind="mention" label="Erwähnung" />
          </div>
        )}
      </ToggleRow>
      <ToggleRow
        title="Ruhezeit"
        desc="Jeden Tag zur gleichen Zeit still wie bei „Nicht stören“: keine Nachrichtentöne und keine Desktop-Benachrichtigungen. Ungelesen-Zähler bleiben."
        on={prefs.quiet}
        onChange={(v) => prefs.set({ quiet: v })}
      >
        {prefs.quiet && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Von</span>
            <input
              type="time"
              aria-label="Ruhezeit von"
              value={prefs.quietFrom}
              onChange={(e) => e.target.value && prefs.set({ quietFrom: e.target.value })}
              className="rounded-lg border border-line bg-surface-2 px-2 py-1 outline-none focus:border-accent"
            />
            <span className="text-muted">bis</span>
            <input
              type="time"
              aria-label="Ruhezeit bis"
              value={prefs.quietTo}
              onChange={(e) => e.target.value && prefs.set({ quietTo: e.target.value })}
              className="rounded-lg border border-line bg-surface-2 px-2 py-1 outline-none focus:border-accent"
            />
            <QuietNow />
          </div>
        )}
      </ToggleRow>
      <p className="mt-4 text-xs text-faint">Im Status „Nicht stören“ werden keine Desktop-Benachrichtigungen und Nachrichtentöne ausgegeben.</p>
    </>
  )
}
