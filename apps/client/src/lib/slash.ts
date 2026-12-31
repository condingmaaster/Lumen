// Built-in slash commands of the composer: "/shrug", "/me", "/nick" … Only these are taken; any other "/text"
// (Minecraft commands like "/tp 1 2 3", for instance) is sent as it is.

import { timeTokenFrom } from './timestamps'

export interface SlashCommand {
  name: string
  /** What follows the name, shown in the suggestions ("[Text]" is optional). */
  args?: string
  description: string
  /** Space channels only (server nickname). */
  spaceOnly?: boolean
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: 'shrug', args: '[Text]', description: 'Hängt ¯\\_(ツ)_/¯ an deine Nachricht' },
  { name: 'tableflip', args: '[Text]', description: 'Hängt (╯°□°)╯︵ ┻━┻ an deine Nachricht' },
  { name: 'unflip', args: '[Text]', description: 'Hängt ┬─┬ノ( º _ ºノ) an deine Nachricht' },
  { name: 'lenny', args: '[Text]', description: 'Hängt ( ͡° ͜ʖ ͡°) an deine Nachricht' },
  { name: 'me', args: 'Text', description: 'Schreibt deine Nachricht kursiv, als Handlung' },
  { name: 'spoiler', args: 'Text', description: 'Verdeckt deine Nachricht als Spoiler' },
  { name: 'nick', args: '[Name]', description: 'Ändert deinen Spitznamen auf diesem Server (leer = zurücksetzen)', spaceOnly: true },
  { name: 'würfel', args: '[Seiten]', description: 'Würfelt (6 Seiten, oder so viele wie angegeben)' },
  { name: 'münze', description: 'Wirft eine Münze: Kopf oder Zahl' },
  { name: 'zeit', args: '[morgen] 20:00', description: 'Schreibt eine Uhrzeit, die jeder in seiner Ortszeit sieht' },
  { name: 'umfrage', description: 'Startet eine Umfrage' },
  { name: 'event', description: 'Plant ein Event' },
  { name: 'msg', args: '@Name [Text]', description: 'Schreibt jemandem eine Direktnachricht und öffnet sie' },
]

const FACES: Record<string, string> = {
  shrug: '¯\\_(ツ)_/¯',
  tableflip: '(╯°□°)╯︵ ┻━┻',
  unflip: '┬─┬ノ( º _ ºノ)',
  lenny: '( ͡° ͜ʖ ͡°)',
}

/** Commands matching what is typed right after the "/" (only while the caret is still in the first word). */
export function slashSuggestions(before: string, inSpace: boolean): { query: string; commands: SlashCommand[] } | null {
  const m = /^\/([a-zäöü]{0,16})$/i.exec(before)
  if (!m) return null
  const q = m[1].toLowerCase()
  const commands = SLASH_COMMANDS.filter((c) => c.name.startsWith(q) && (inSpace || !c.spaceOnly))
  return commands.length ? { query: q, commands } : null
}

export type SlashResult =
  /** Send this text instead. */
  | { kind: 'send'; content: string }
  /** Goes into the field instead of the command, to write on. */
  | { kind: 'insert'; content: string }
  /** Something else happens (a dialog, the nickname). */
  | { kind: 'action'; name: 'nick' | 'umfrage' | 'event'; arg: string }
  /** "/msg @name text": a DM to that person (the text may be empty: then it only opens). */
  | { kind: 'dm'; who: string; content: string }
  /** Typed wrong; the text stays in the field. */
  | { kind: 'error'; message: string }

/** A known command in the text, or null to send the text as it is. */
export function runSlash(text: string, inSpace: boolean): SlashResult | null {
  const m = /^\/([a-zäöü]+)(?:\s+([\s\S]*))?$/i.exec(text)
  if (!m) return null
  const name = m[1].toLowerCase()
  const cmd = SLASH_COMMANDS.find((c) => c.name === name)
  if (!cmd) return null
  const arg = (m[2] ?? '').trim()
  if (name in FACES) return { kind: 'send', content: arg ? `${arg} ${FACES[name]}` : FACES[name] }
  if (name === 'me' || name === 'spoiler') {
    if (!arg) return { kind: 'error', message: `Hinter /${name} gehört noch ein Text.` }
    return { kind: 'send', content: name === 'me' ? `*${arg}*` : `||${arg}||` }
  }
  // Rolled on this device and sent as text: a game among friends, not a proof.
  if (name === 'würfel') {
    const digits = arg.replace(/^[wWdD]/, '')
    // Only plain digits: Number() would also take "0x14" or "1e3".
    const sides = !arg ? 6 : /^\d+$/.test(digits) ? Number(digits) : NaN
    if (!Number.isInteger(sides) || sides < 2 || sides > 1000) return { kind: 'error', message: 'Ein Würfel braucht 2 bis 1000 Seiten, z. B. „/würfel 20“.' }
    return { kind: 'send', content: `🎲 würfelt (W${sides}): **${1 + Math.floor(Math.random() * sides)}**` }
  }
  if (name === 'münze') return { kind: 'send', content: `🪙 wirft eine Münze: **${Math.random() < 0.5 ? 'Kopf' : 'Zahl'}**` }
  if (name === 'zeit') {
    const t = timeTokenFrom(arg)
    return 'error' in t ? { kind: 'error', message: t.error } : { kind: 'insert', content: `${t.token} ` }
  }
  if (name === 'msg') {
    const to = /^@?([\w.-]{1,32})(?:\s+([\s\S]*))?$/.exec(arg)
    if (!to) return { kind: 'error', message: 'Wem? Zum Beispiel „/msg @max Hallo“.' }
    return { kind: 'dm', who: to[1], content: (to[2] ?? '').trim() }
  }
  if (name === 'nick' && !inSpace) return { kind: 'error', message: 'Spitznamen gibt es nur auf Servern.' }
  return { kind: 'action', name: name as 'nick' | 'umfrage' | 'event', arg }
}
