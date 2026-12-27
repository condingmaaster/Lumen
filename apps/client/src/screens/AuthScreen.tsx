import { ArrowLeft, Eye, Loader2, MailCheck, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError, api, deviceName } from '../lib/api'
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
  const { signIn, enterDemo } = useSession()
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

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setUnverified(e instanceof ApiError && e.code === 'email_not_verified')
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (mode !== 'verify' || !token) return
    void run(async () => {
      const r = await api.verify(token)
      clearUrl()
      signIn(r)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (mode === 'login') return run(async () => signIn(await api.login(email, password, deviceName())))
    if (mode === 'register')
      return run(async () => {
        if (password.length < 10) throw new Error('Das Passwort muss mindestens 10 Zeichen lang sein.')
        await api.register(email, username, password)
        go('check-mail')
      })
    if (mode === 'forgot')
      return run(async () => {
        await api.forgot(email)
        go('forgot-sent')
      })
    if (mode === 'reset' && token)
      return run(async () => {
        if (password.length < 10) throw new Error('Das Passwort muss mindestens 10 Zeichen lang sein.')
        await api.reset(token, password)
        clearUrl()
        setPassword('')
        go('reset-done')
      })
  }

  return (
    <div className="grid h-full place-items-center overflow-y-auto p-4">
      <div className="glass w-full max-w-md rounded-[22px] border border-line bg-elevated p-8 shadow-2xl animate-in">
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
            <div className="grid grid-cols-2 gap-2">
              <button disabled className="rounded-xl border border-line py-2 text-sm text-faint" title="Kommt in Phase 6">
                Discord (bald)
              </button>
              <button disabled className="rounded-xl border border-line py-2 text-sm text-faint" title="Kommt in Phase 6">
                Microsoft (bald)
              </button>
            </div>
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
