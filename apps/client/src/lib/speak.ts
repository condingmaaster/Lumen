// "Vorlesen": the browser's own speech (speechSynthesis) reads a message aloud, on this device only.

import { plainText } from './customEmoji'
import { useReading } from './reading'
import { toast } from './toast'

export const canSpeak = () => typeof speechSynthesis !== 'undefined'

/** The message as it would be said: no markdown signs, links as "Link". */
export function speakable(content: string): string {
  return plainText(content)
    .replace(/▒▒▒/g, ' Spoiler ')
    .replace(/```[\s\S]*?```/g, ' Codeblock. ')
    .replace(/\[([^\]\n]+)\]\(<?https?:\/\/[^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'Link')
    .replace(/:([a-z0-9_]{2,32}):/g, '$1')
    .replace(/^(?:>|#{1,3}|-#)\s+/gm, '')
    .replace(/[*_~|`]+/g, '')
    .trim()
}

export function speak(content: string) {
  if (!canSpeak()) return
  speechSynthesis.cancel()
  const text = speakable(content)
  if (!text) return
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'de-DE'
  u.rate = useReading.getState().speechRate ?? 1
  const voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('de'))
  if (voice) u.voice = voice
  // Without an installed voice (often on Linux) nothing happens at all: then say so instead of staying silent.
  const noVoice = () => toast('Vorlesen geht auf diesem Gerät nicht – es ist keine Vorlese-Stimme installiert.', { kind: 'error' })
  let started = false
  const silent = setTimeout(() => started || noVoice(), 2000)
  u.onstart = () => (started = true)
  u.onend = () => clearTimeout(silent)
  u.onerror = (e) => {
    clearTimeout(silent)
    if (e.error === 'canceled' || e.error === 'interrupted') return
    if (!speechSynthesis.getVoices().length) noVoice()
    else toast('Vorlesen geht auf diesem Gerät gerade nicht.', { kind: 'error' })
  }
  speechSynthesis.speak(u)
}
