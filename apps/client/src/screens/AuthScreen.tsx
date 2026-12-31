import { ArrowLeft, Eye, Loader2, MailCheck, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError, api, deviceName } from '../lib/api'
import { EASE, play, settled } from '../lib/anim'
import { discordErrorMessage, runDiscordFlow, takeDiscordReturn } from '../lib/discord'
import { armIntro } from '../lib/navFx'
import { useSession } from '../lib/session'

type Mode = 'login' | 'register' | 'check-mail' | 'forgot' | 'forgot-sent' | 'reset' | 'reset-done' | 'verify'

function initialMode(): { mode: Mode; token: string | null } {
  const token = new URLSearchParams(location.search).get('token')
  // Mail links point at <base>/verify and <base>/reset (base is /app on the hosted site).
  const path = location.pathname.replace(/\/+$/, '')
  if (path.endsWith('/verify') && token) return { mode: 'verify', token }
  if (path.endsWith('/reset') && token) return { mode: 'reset', token }
  return { mode: 'login', token: null }
}

function clearUrl() {
  history.replaceState(null, '', location.pathname.replace(/\/(verify|reset)\/?$/, '/'))
}

export function AuthScreen() {
  const { signIn: enterSession, enterDemo: enterPreview } = useSession()
  // A new session plays the app start again (A1).
  useEffect(armIntro, [])
  // Login → app (A2): the card shrinks to 96 % and fades, then the app builds up. Only on success: an
  // error never gets here, so the card stays. With motion off the session starts at once.
  const card = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  const leave = async (then: () => void) => {
    if (leaving.current) return
    leaving.current = true
    await settled(
      play(card.current, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], { duration: 240, easing: EASE.in, fill: 'forwards', key: 'leave' }),
    )
    then()
  }
  const signIn = (r: Parameters<typeof enterSession>[0]) => leave(() => enterSession(r))
  const enterDemo = () => void leave(enterPreview)
  const [{ mode, token }, setState] = useState(initialMode)
  const go = (m: Mode) => {
    setError(null)
    setState((s) => ({ ...s, mode: m }))
  }
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unverified, setUnverified] = useState(false)
  // Desktop only: waiting for the Discord login in the system browser.
  const [waiting, setWaiting] = useState(false)
  const discordAbort = useRef<AbortController | null>(null)

  // Answers that arrive after switching to another form (back to login, say) stay out of it.
  const modeNow = useRef(mode)
  modeNow.current = mode
  const goFrom = (from: Mode, to: Mode) => modeNow.current === from && go(to)
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    const from = modeNow.current
    try {
      await fn()
    } catch (e) {
      if (modeNow.current !== from) return
      setUnverified(e instanceof ApiError && e.code === 'email_not_verified')
      if (e instanceof DOMException && e.name === 'AbortError') return
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // Back from Discord (web): trade the one-time code for a session.
  useEffect(() => {
    const back = takeDiscordReturn()
    if (back?.error) setError(discordErrorMessage(back.error))
    if (back?.link) setError('Bitte melde dich zuerst an und verbinde Discord dann in den Einstellungen.')
    const code = back?.code
    if (code) void run(async () => signIn(await api.discordExchange(code, deviceName())))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => discordAbort.current?.abort(), [])

  const loginWithDiscord = () =>
    run(async () => {
      const ctrl = new AbortController()
      discordAbort.current = ctrl
      setWaiting(true)
      try {
        const r = await runDiscordFlow(api.discordStart, ctrl.signal)
        if (!r.code) throw new Error(discordErrorMessage(''))
        await signIn(await api.discordExchange(r.code, deviceName()))
      } finally {
        setWaiting(false)
      }
    })

  useEffect(() => {
    if (mode !== 'verify' || !token) return
    void run(async () => {
      const r = await api.verify(token)
      clearUrl()
      await signIn(r)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (mode === 'login') return run(async () => signIn(await api.login(email, password, deviceName())))
    if (mode === 'register')
      return run(async () => {
        // Counted like the server does: in characters, an emoji is one.
        if ([...password].length < 10) throw new Error('Das Passwort muss mindestens 10 Zeichen lang sein.')
        await api.register(email, username, password)
        goFrom('register', 'check-mail')
      })
    if (mode === 'forgot')
      return run(async () => {
        await api.forgot(email)
        goFrom('forgot', 'forgot-sent')
      })
    if (mode === 'reset' && token)
      return run(async () => {
        if ([...password].length < 10) throw new Error('Das Passwort muss mindestens 10 Zeichen lang sein.')
        await api.reset(token, password)
        clearUrl()
        setPassword('')
        goFrom('reset', 'reset-done')
      })
  }

  return (
    <div className="grid h-full place-items-center overflow-y-auto p-4">
      <div ref={card} className="glass w-full max-w-md rounded-[22px] border border-line bg-elevated p-8 shadow-2xl animate-in">
        <div className="mb-6 flex items-center gap-3">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="h-11 w-11" />
          <div>
            <div className="font-display text-2xl font-bold tracking-tight">Lumen</div>
            <div className="text-sm text-muted">Die Community-Plattform vom CousinSMP</div>
          </div>
        </div>

        {mode === 'verify' && (
          <Info icon={busy || !error ? <Loader2 className="animate-spin" /> : <MailCheck />} title="E-Mail wird bestätigt…">
            {error ?? 'Einen Moment.'}
            {error && <BackLink onClick={() => (clearUrl(), go('login'))} />}
          </Info>
        )}

        {mode === 'check-mail' && (
          <Info icon={<MailCheck />} title="Fast geschafft!">
            Wir haben eine Bestätigungs-Mail an <strong className="text-fg">{email}</strong> geschickt. Klick auf den Link
            darin, um deinen Account zu aktivieren.
            <SpamHint />
            <button
              className="mt-4 block text-sm text-accent hover:underline disabled:opacity-50"
              disabled={busy}
              onClick={() => run(() => api.resend(email))}
            >
              Mail erneut senden
            </button>
            <BackLink onClick={() => go('login')} />
          </Info>
        )}

        {mode === 'forgot-sent' && (
          <Info icon={<MailCheck />} title="Schau in dein Postfach">
            Falls es einen Account mit <strong className="text-fg">{email}</strong> gibt, ist ein Link zum Zurücksetzen
            unterwegs. Er ist 30 Minuten gültig.
            <SpamHint />
            <BackLink onClick={() => go('login')} />
          </Info>
        )}

        {mode === 'reset-done' && (
          <Info icon={<MailCheck />} title="Passwort geändert">
            Dein neues Passwort ist aktiv. Aus Sicherheitsgründen wurden alle Geräte abgemeldet.
            <BackLink onClick={() => go('login')} label="Zum Login" />
          </Info>
        )}

        {(mode === 'login' || mode === 'register' || mode === 'forgot' || mode === 'reset') && (
          <form onSubmit={submit} className="space-y-4">
            <h1 className="font-display text-xl font-semibold">
              {{ login: 'Willkommen zurück!', register: 'Account erstellen', forgot: 'Passwort vergessen', reset: 'Neues Passwort' }[mode]}
            </h1>

            {mode !== 'reset' && (
              <Field label="E-Mail">
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
            )}
            {mode === 'register' && (
              <Field label="Benutzername" hint="3–32 Zeichen: Buchstaben, Zahlen, _ und .">
                <input
                  required
                  minLength={3}
                  maxLength={32}
                  pattern="[a-zA-Z0-9_.]+"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </Field>
            )}
            {mode !== 'forgot' && (
              <Field label={mode === 'reset' ? 'Neues Passwort' : 'Passwort'} hint={mode === 'login' ? undefined : 'Mindestens 10 Zeichen'}>
                <input
                  type="password"
                  required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            )}

            {mode === 'login' && (
              <button type="button" onClick={() => go('forgot')} className="-mt-2 text-sm text-accent hover:underline">
                Passwort vergessen?
              </button>
            )}

            {error && (
              <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger animate-in">
                {error}
                {unverified && (
                  <button type="button" className="ml-1 underline" onClick={() => run(async () => (await api.resend(email), go('check-mail')))}>
                    Mail erneut senden
                  </button>
                )}
              </div>
            )}

            <button
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-2.5 font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {busy && <Loader2 size={18} className="animate-spin" />}
              {{ login: 'Anmelden', register: 'Registrieren', forgot: 'Link senden', reset: 'Passwort speichern' }[mode]}
            </button>

            <div className="text-sm text-muted">
              {mode === 'login' ? (
                <>
                  Noch keinen Account?{' '}
                  <button type="button" onClick={() => go('register')} className="text-accent hover:underline">
                    Registrieren
                  </button>
                </>
              ) : (
                <BackLink onClick={() => (clearUrl(), go('login'))} />
              )}
            </div>
          </form>
        )}

        {mode === 'login' && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-faint">
              <div className="h-px flex-1 bg-line" /> oder <div className="h-px flex-1 bg-line" />
            </div>
            {waiting && 'lumenDesktop' in window ? (
              <div className="rounded-xl border border-line bg-surface-2 p-3 text-center text-sm text-muted animate-in">
                <Loader2 size={16} className="mr-1.5 inline animate-spin" />
                Melde dich im Browser bei Discord an …
                <button type="button" onClick={() => discordAbort.current?.abort()} className="ml-2 text-accent hover:underline">
                  Abbrechen
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={loginWithDiscord}
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#5865F2] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#4752c4] disabled:opacity-60"
              >
                <DiscordIcon /> Mit Discord anmelden
              </button>
            )}
            <button
              onClick={enterDemo}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-2 text-sm text-muted hover:bg-surface-2 hover:text-fg"
            >
              <Eye size={16} /> Vorschau ohne Server ansehen <Sparkles size={14} className="text-accent" />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">{label}</span>
      <div className="[&>input]:w-full [&>input]:rounded-xl [&>input]:border [&>input]:border-line [&>input]:bg-surface-2 [&>input]:px-3 [&>input]:py-2.5 [&>input]:outline-none [&>input]:transition-colors [&>input:focus]:border-accent">
        {children}
      </div>
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  )
}

function Info({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="text-center animate-in">
      <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-accent-soft text-accent">{icon}</div>
      <h1 className="mb-2 font-display text-xl font-semibold">{title}</h1>
      <div className="text-muted">{children}</div>
    </div>
  )
}

function BackLink({ onClick, label = 'Zurück zum Login' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="mx-auto mt-4 flex items-center gap-1 text-sm text-accent hover:underline">
      <ArrowLeft size={14} /> {label}
    </button>
  )
}

function DiscordIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.61 1.25a18.3 18.3 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.7 19.7 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01l.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.78 1.36 1.23 1.99a.08.08 0 0 0 .08.03 19.8 19.8 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.09-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.33-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.15-1.09-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.33-.95 2.42-2.16 2.42Z" />
    </svg>
  )
}

/** New senders often land in spam (web.de and GMX also sort them into "Unbekannt"): say where to look. */
function SpamHint() {
  return (
    <p className="mt-3 text-xs text-faint">
      Nichts angekommen? Schau im <strong className="text-muted">Spam</strong>-Ordner, bei web.de und GMX auch unter{' '}
      <strong className="text-muted">„Unbekannt“</strong>. Markier die Mail als „Kein Spam“, dann kommen die nächsten richtig an. Absender:
      lumen@lumen.cousinsmp.de
    </p>
  )
}
