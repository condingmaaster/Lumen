// "Login with Discord". The gateway sends the browser back with ?discord_code (login),
// ?discord_link (link) or ?discord_error. The web client gets these on its own URL; the desktop
// app runs the flow in the system browser and gets them through a one-shot loopback server in
// the main process. Either way the client then trades the code with the gateway.
import { ApiError } from './api'

interface DesktopDiscord {
  discordListen?: () => Promise<number>
  discordOpen: (url: string) => Promise<string | null>
  discordCancel: () => Promise<void>
}

const desktop = () => (window as unknown as { lumenDesktop?: DesktopDiscord }).lumenDesktop

const MESSAGES: Record<string, string> = {
  discord_expired: 'Die Discord-Anmeldung ist abgelaufen. Bitte versuche es noch einmal.',
  discord_denied: 'Die Anmeldung bei Discord wurde abgebrochen.',
  discord_failed: 'Discord hat nicht richtig geantwortet. Bitte versuche es später noch einmal.',
  discord_disabled: 'Die Anmeldung mit Discord ist auf diesem Server nicht eingerichtet.',
  discord_email_unverified:
    'Dein Discord-Account hat keine bestätigte E-Mail-Adresse. Bestätige sie zuerst bei Discord.',
  discord_email_taken:
    'Es gibt schon einen Lumen-Account mit dieser E-Mail-Adresse. Melde dich damit an und verbinde Discord unter Einstellungen → Mein Account.',
  discord_already_linked: 'Dieser Discord-Account ist schon mit einem anderen Lumen-Account verbunden.',
  discord_other_linked: 'Mit deinem Account ist schon ein anderer Discord-Account verbunden. Trenne ihn zuerst.',
}

export function discordErrorMessage(code: string): string {
  return MESSAGES[code] ?? 'Die Anmeldung mit Discord hat nicht geklappt.'
}

export interface DiscordReturn {
  code: string | null
  link: string | null
  error: string | null
}

function parseReturn(q: URLSearchParams): DiscordReturn {
  return { code: q.get('discord_code'), link: q.get('discord_link'), error: q.get('discord_error') }
}

/** Reads and removes the parameters the gateway's callback redirect put into the URL. */
export function takeDiscordReturn(): DiscordReturn | null {
  const q = new URLSearchParams(location.search)
  const result = parseReturn(q)
  if (!result.code && !result.link && !result.error) return null
  for (const k of ['discord_code', 'discord_link', 'discord_error']) q.delete(k)
  const rest = q.toString()
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : ''))
  return result
}

/**
 * Sends the user to Discord. `start` asks the gateway for the authorize URL (with the desktop
 * app's loopback port). Web: navigates away and never resolves. Desktop: resolves with the result.
 */
export async function runDiscordFlow(
  start: (loopbackPort?: number) => Promise<{ url: string }>,
  signal: AbortSignal,
): Promise<DiscordReturn> {
  const d = desktop()
  if (!d) {
    location.href = (await start()).url
    return new Promise(() => {})
  }
  if (!d.discordListen) throw new Error('Bitte aktualisiere Lumen auf die neueste Version, um Discord zu nutzen.')
  const port = await d.discordListen()
  const cancel = () => void d.discordCancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const { url } = await start(port)
    const query = await d.discordOpen(url)
    if (signal.aborted) throw new DOMException('aborted', 'AbortError')
    if (query == null) throw new ApiError('discord_expired', MESSAGES.discord_expired, 400)
    const result = parseReturn(new URLSearchParams(query))
    if (result.error) throw new ApiError(result.error, discordErrorMessage(result.error), 400)
    return result
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}

// A link result arrives with a page reload while logged in; the settings page finishes it.
let pending: DiscordReturn | null = null

export function setPendingDiscord(r: DiscordReturn) {
  pending = r
}

export function takePendingDiscord() {
  const p = pending
  pending = null
  return p
}
