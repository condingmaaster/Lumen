// YouTube links in a message get a player card below it. Nothing is loaded from YouTube until it is clicked
// (no thumbnail either): then the privacy-enhanced player (youtube-nocookie.com) starts right away.

import { Play } from 'lucide-react'
import { useState } from 'react'
import { fenceParts } from '../lib/tasks'

const YT = /https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])(?:[^\s<]*?[?&#](?:t|start)=(\d+)s?)?/g

/** YouTube video ids (and start seconds) linked in the text, outside code blocks and spoilers, at most three. */
export function youtubeLinks(text: string): { id: string; start: number }[] {
  const out: { id: string; start: number }[] = []
  for (const part of fenceParts(text)) {
    if (part.code) continue
    // Spoilers stay hidden, inline `code` stays text, and "<link>" asks for no preview (as in Discord).
    for (const m of part.text.replace(/\|\|[\s\S]*?\|\||`[^`\n]+`/g, ' ').matchAll(YT)) {
      if (m.input[(m.index ?? 0) - 1] === '<' || out.some((x) => x.id === m[1])) continue
      out.push({ id: m[1], start: Number(m[2] ?? 0) })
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

function YouTubeCard({ id, start }: { id: string; start: number }) {
  const [playing, setPlaying] = useState(false)
  return (
    <div className="lm-embed relative aspect-video w-full max-w-[min(100%,420px)] overflow-hidden rounded-xl border border-line bg-black">
      {playing ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1${start ? `&start=${start}` : ''}`}
          title="YouTube-Video"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="absolute inset-0 h-full w-full"
        />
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
