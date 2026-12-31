// YouTube links in a message get a player card below it. Nothing is loaded from YouTube until it is clicked
// (no thumbnail either): then the privacy-enhanced player (youtube-nocookie.com) starts right away. A video can
// also float as a window ("video:<id>~<start>", lib/dock) and keep playing while one reads on.

import { PictureInPicture2, Play } from 'lucide-react'
import { useState } from 'react'
import { panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { fenceParts } from '../lib/tasks'
import { dockable } from './dockParts'

const YT = /https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])(?:[^\s<]*?[?&#](?:t|start)=((?:\d+h)?(?:\d+m)?(?:\d+s?)?))?/g

/** "90", "90s", "1m30s", "1h2m3s" in seconds. */
const seconds = (t: string | undefined) => {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t ?? '')
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0
}

/** YouTube video ids (and start seconds) linked in the text, outside code blocks and spoilers, at most three. */
export function youtubeLinks(text: string): { id: string; start: number }[] {
  const out: { id: string; start: number }[] = []
  for (const part of fenceParts(text)) {
    if (part.code) continue
    // Spoilers stay hidden, inline `code` stays text, and "<link>" asks for no preview (as in Discord).
    for (const m of part.text.replace(/\|\|[\s\S]*?\|\||`[^`\n]+`/g, ' ').matchAll(YT)) {
      if (m.input[(m.index ?? 0) - 1] === '<' || out.some((x) => x.id === m[1])) continue
      out.push({ id: m[1], start: seconds(m[2]) })
      if (out.length === 3) return out
    }
  }
  return out
}

export function VideoEmbeds({ text }: { text: string }) {
  const links = youtubeLinks(text)
  if (!links.length) return null
  return (
    <div className="mt-1 flex flex-col gap-1.5">
      {links.map((l) => (
        <YouTubeCard key={l.id} id={l.id} start={l.start} />
      ))}
    </div>
  )
}

function Player({ id, start }: { id: string; start: number }) {
  return (
    <iframe
      src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1${start ? `&start=${start}` : ''}`}
      title="YouTube-Video"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      className="absolute inset-0 h-full w-full"
    />
  )
}

export const videoPanel = (id: string, start: number) => panelKey('video', `${id}~${start}`)

/** "video:<id>~<start>": the player as a window or docked panel. */
export function VideoWindow({ id }: { id: string }) {
  const [vid, start] = id.split('~')
  if (!/^[A-Za-z0-9_-]{11}$/.test(vid)) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Kein Video.</p>
  return (
    <div className="relative min-h-0 flex-1 bg-black">
      <Player id={vid} start={Number(start) || 0} />
    </div>
  )
}

function YouTubeCard({ id, start }: { id: string; start: number }) {
  const [playing, setPlaying] = useState(false)
  return (
    <div className="lm-embed group/yt relative aspect-video w-full max-w-[min(100%,420px)] overflow-hidden rounded-xl border border-line bg-black">
      {!isMobile() && (
        <button
          type="button"
          {...dockable(videoPanel(id, start), { after: () => setPlaying(false) })}
          onClick={() => (setPlaying(false), popChat(videoPanel(id, start)))}
          title="Als Fenster abspielen (weiterlesen, während es läuft; an den Rand ziehen = andocken)"
          className="absolute top-1.5 right-1.5 z-10 rounded-lg bg-black/60 p-1.5 text-white/80 opacity-0 transition-opacity group-hover/yt:opacity-100 hover:text-white focus-visible:opacity-100"
        >
          <PictureInPicture2 size={16} />
        </button>
      )}
      {playing ? (
        <Player id={id} start={start} />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          className="group absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#2a0d0d] to-[#0d0d14] text-white"
        >
          <span className="grid h-14 w-20 place-items-center rounded-2xl bg-[#ff0033] shadow-lg transition-transform group-hover:scale-110">
            <Play size={28} className="fill-current" />
          </span>
          <span className="text-sm font-semibold">YouTube-Video abspielen</span>
          <span className="px-6 text-center text-[11px] text-white/60">Erst beim Klick wird etwas von YouTube geladen.</span>
        </button>
      )}
    </div>
  )
}
