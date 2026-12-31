import { dragAttachment } from '../lib/dropTo'
import { canShareOut, shareOut } from '../lib/shareIn'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Share2,
  ImageIcon,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileText,
  FileVideo,
  FolderOpen,
  Hourglass,
  ImageOff,
  Loader2,
  Maximize2,
  Minus,
  PictureInPicture2,
  Play,
  Plus,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SyntheticEvent } from 'react'
import {
  deliveryText,
  downloadAttachment,
  downloadLarge,
  formatRemaining,
  formatSize,
  isImage,
  isSpoiler,
  mediaType,
  largeGone,
  localCopy,
  openLocalCopy,
  revealLocalCopy,
  useAttachmentSrc,
  type LocalCopy,
} from '../lib/attachments'
import { useFewImages } from '../lib/fewImages'
import { panelKey, popChat } from '../lib/dock'
import { dockable } from './dockParts'
import { isMobile } from '../lib/mobile'
import { useStore } from '../lib/store'
import { load, save } from '../lib/storage'
import { reducedMotion } from '../lib/motion'
import { toast } from '../lib/toast'
import type { Attachment } from '../lib/protocol'
import { useReading } from '../lib/reading'
import { StillImage } from './CustomEmoji'
import { MenuItem, Portal, useContextMenu, useLayer } from './Overlay'
import './attachments.css'

/** Images as a grid (click = lightbox), other files as download cards. */
export function AttachmentList({ attachments, pending, mine, msg }: { attachments: Attachment[]; pending?: boolean; mine?: boolean; msg?: MsgOf }) {
  const [open, setOpen] = useState<number | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const images = attachments.filter(isImage)
  const files = attachments.filter((a) => !isImage(a))
  if (!attachments.length) return null
  return (
    <div className={`mt-1 flex flex-col gap-1.5 ${pending ? 'opacity-60' : ''}`}>
      {images.length > 0 && (
        <div ref={grid} className={images.length === 1 ? 'max-w-[min(100%,420px)]' : 'grid max-w-[min(100%,520px)] grid-cols-2 gap-1.5 sm:grid-cols-3'}>
          {images.map((a, i) => (
            <ImageTile key={a.id} a={a} msg={msg} single={images.length === 1} onOpen={() => setOpen(i)} />
          ))}
        </div>
      )}
      {files.map((a) => (a.large ? <LargeFileCard key={a.id} a={a} mine={!!mine} /> : <FileCard key={a.id} a={a} />))}
      {open !== null && (
        <Lightbox
          images={images}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          // Only real picture tiles (not the Bildarm button): the flight crops the picture to the tile.
          tileOf={(i) => {
            const el = grid.current?.children[i]
            return el instanceof HTMLElement && el.classList.contains('lm-att-tile') ? el : null
          }}
        />
      )}
    </div>
  )
}

/** Hands the picture to the system's share sheet (as a file where it takes files, else its name). */
async function shareImage(a: Attachment, url: string) {
  const blob = await fetch(url).then((r) => r.blob()).catch(() => null)
  const file = blob && new globalThis.File([blob], a.filename, { type: a.content_type || blob.type })
  await shareOut(file && canShareOut([file]) ? { files: [file], title: a.filename } : { title: a.filename, text: a.filename })
}

/** The message a file belongs to (for dragging it on to another chat). */
type MsgOf = { channel_id: string; id: string }

export function ImageTile({ a, single, onOpen, msg }: { a: Attachment; single: boolean; onOpen: () => void; msg?: MsgOf }) {
  // Keeps loading in Bildarm too, so the lightbox opens at once and the local copy stays as before.
  const src = useAttachmentSrc(a)
  const fewImages = useFewImages((s) => s.fewImages)
  const showSpoilers = useReading((s) => s.spoilers)
  const stillGif = !useReading((s) => s.gifs) && (a.content_type === 'image/gif' || /\.gif$/i.test(a.filename))
  const [covered, setHidden] = useState(() => isSpoiler(a.filename))
  const hidden = covered && !showSpoilers
  const menu = useContextMenu()
  if (fewImages) {
    return (
      <button
        onClick={() => (hidden ? setHidden(false) : onOpen())}
        className="flex h-[45px] w-full max-w-[220px] items-center gap-2 rounded-xl border border-line bg-surface-2/60 px-3 text-sm text-accent transition-colors hover:bg-surface-2"
        title={a.filename}
      >
        <ImageIcon size={18} className="shrink-0" />
        <span className="truncate">{hidden ? 'Spoiler – aufdecken' : 'Bild anzeigen'}</span>
      </button>
    )
  }
  // Reserve the final size up front so the chat doesn't jump while images load.
  const ratio = a.width && a.height ? a.width / a.height : 4 / 3
  const style = single
    ? { aspectRatio: String(Math.min(Math.max(ratio, 0.5), 3)), maxHeight: 350, maxWidth: a.width ?? undefined }
    : { aspectRatio: '1' }
  if (src.state === 'expired') {
    return (
      <div style={style} className="grid w-full place-items-center rounded-xl border border-dashed border-line bg-surface-2/60 p-3 text-center text-xs text-faint">
        <span className="flex flex-col items-center gap-1.5">
          <ImageOff size={22} />
          Bild nicht auf diesem Gerät
        </span>
      </div>
    )
  }
  if (hidden) {
    // The first click only uncovers the picture; the next one opens it.
    return (
      <button
        onClick={() => setHidden(false)}
        style={style}
        className="lm-att-tile relative block w-full overflow-hidden rounded-xl border border-line bg-surface-2/60"
        title="Spoiler anzeigen"
      >
        {src.state === 'ready' && <img src={src.url} alt="" draggable={false} className="h-full w-full scale-110 object-cover blur-2xl brightness-75" />}
        <span className="absolute inset-0 grid place-items-center">
          <span className="rounded-full bg-black/75 px-3 py-1 text-xs font-bold tracking-wider text-white">SPOILER</span>
        </span>
      </button>
    )
  }
  return (
    <>
    {/* Right click: the picture's own menu, as in Discord (the message menu stays on the text). */}
    {menu.render((close) => (
      <>
        <MenuItem icon={<Maximize2 size={16} />} label="Bild öffnen" onClick={() => (close(), onOpen())} />
        {src.state === 'ready' && 'ClipboardItem' in window && <MenuItem icon={<Copy size={16} />} label="Bild kopieren" onClick={() => (close(), void copyImage(src.url))} />}
        <MenuItem icon={<Download size={16} />} label="Herunterladen" onClick={() => (close(), void saveAttachment(a))} />
        {src.state === 'ready' && canShareOut() && <MenuItem icon={<Share2 size={16} />} label="Teilen …" onClick={() => (close(), void shareImage(a, src.url))} />}
      </>
    ))}
    <button
      onClick={onOpen}
      onContextMenu={menu.open}
      draggable={!!msg && src.state === 'ready'}
      onDragStart={(e) => msg && src.state === 'ready' && dragAttachment(e, msg, a, src.url)}
      style={style}
      className="lm-att-tile group/img relative block w-full overflow-hidden rounded-xl border border-line bg-surface-2/60 transition-[transform,box-shadow] hover:shadow-card active:scale-[0.99]"
      title={a.filename}
    >
      {src.state === 'ready' ? (
        stillGif ? (
          <>
            <StillImage src={src.url} label={a.filename} className={`h-full w-full ${single ? 'object-contain' : 'object-cover'} animate-in`} />
            <span className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-bold tracking-wider text-white transition-opacity group-hover/img:opacity-0">GIF</span>
          </>
        ) : (
          <img src={src.url} alt={a.filename} draggable={false} className={`h-full w-full ${single ? 'object-contain' : 'object-cover'} animate-in`} />
        )
      ) : (
        <span className="absolute inset-0 animate-pulse bg-surface-2" />
      )}
      <span className="lm-att-expand pointer-events-none absolute top-2 right-2 grid h-7 w-7 place-items-center rounded-lg bg-black/55 text-white shadow">
        <Maximize2 size={15} />
      </span>
    </button>
    </>
  )
}

function fileIcon(name: string) {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (['zip', 'rar', '7z', 'tar', 'gz', 'xz', 'jar', 'mcpack', 'mcworld', 'mrpack'].includes(ext)) return FileArchive
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'opus'].includes(ext)) return FileAudio
  if (['mp4', 'webm', 'mkv', 'mov', 'avi'].includes(ext)) return FileVideo
  if (['js', 'ts', 'json', 'yml', 'yaml', 'toml', 'java', 'py', 'rs', 'sh', 'html', 'css', 'properties', 'mcfunction'].includes(ext)) return FileCode
  if (['txt', 'md', 'pdf', 'doc', 'docx', 'log', 'csv'].includes(ext)) return FileText
  return File
}

const TEXT_EXT = /\.(txt|log|md|json|ya?ml|toml|cfg|conf|ini|properties|csv|js|ts|py|java|kt|rs|sh|lua|mcfunction|sk)$/i
/** Small text files get a preview in the chat, like Discord's "message.txt". */
const previewable = (a: Attachment) => a.size > 0 && a.size <= 64 * 1024 && (a.content_type.startsWith('text/') || TEXT_EXT.test(a.filename))

/** The file's text; 'gone' when neither the server nor this device has it any more. */
function useText(a: Attachment): string | null | 'gone' {
  const src = useAttachmentSrc(a)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (src.state !== 'ready') return
    let live = true
    fetch(src.url)
      .then((r) => r.text())
      .then((t) => live && setText(t.replace(/\r\n?/g, '\n').trimEnd()), () => {})
    return () => {
      live = false
    }
  }, [src])
  return src.state === 'expired' ? 'gone' : text
}

function TextPreview({ a }: { a: Attachment }) {
  const text = useText(a)
  const [open, setOpen] = useState(false)
  if (text === null || text === 'gone' || !text) return null
  const lines = text.split('\n')
  const long = lines.length > 8 || text.length > 900
  return (
    <div className="group/text relative border-t border-line">
      {!isMobile() && (
        <button
          type="button"
          {...dockable(() => rememberAttachment(a, 'file'))}
          onClick={() => popChat(rememberAttachment(a, 'file'))}
          className="pointer-events-none absolute top-1 right-1 rounded-md bg-surface/90 p-1 text-muted opacity-0 transition-opacity group-hover/text:pointer-events-auto group-hover/text:opacity-100 hover:text-fg focus-visible:pointer-events-auto focus-visible:opacity-100"
          title="Als Fenster öffnen (an den Rand ziehen = andocken)"
          aria-label={`${a.filename} als Fenster öffnen`}
        >
          <PictureInPicture2 size={14} />
        </button>
      )}
      <pre className={`overflow-x-auto px-3 py-2 font-mono text-[12px] leading-snug whitespace-pre-wrap break-words text-fg/90 ${open ? 'max-h-[420px] overflow-y-auto' : ''}`}>
        {open || !long ? text : `${lines.slice(0, 8).join('\n').slice(0, 900)}…`}
      </pre>
      {long && (
        <button onClick={() => setOpen(!open)} className="w-full border-t border-line px-3 py-1 text-left text-[11px] font-semibold text-accent hover:bg-surface">
          {open ? 'Weniger anzeigen' : `Ganzen Text anzeigen (${lines.length} Zeilen)`}
        </button>
      )}
    </div>
  )
}

/** Videos and sounds play right in the chat. Nothing is fetched before the click (a clip can be 100 MB). */
function MediaPlayer({ a, type }: { a: Attachment; type: string }) {
  const [on, setOn] = useState(false)
  const video = type.startsWith('video/')
  const pop = !isMobile() && <ClipPopButton a={a} overlay={on && video} />
  if (!on)
    return (
      <div className="flex border-t border-line">
        <button onClick={() => setOn(true)} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-accent hover:bg-surface">
          <Play size={14} className="fill-current" />
          {video ? 'Video hier abspielen' : 'Hier anhören'}
        </button>
        {pop}
      </div>
    )
  return video ? (
    <div className="group/clip relative">
      <MediaSource a={a} type={type} />
      {pop}
    </div>
  ) : (
    <div className="flex items-center">
      <div className="min-w-0 flex-1">
        <MediaSource a={a} type={type} />
      </div>
      {pop}
    </div>
  )
}

// A clip popped out while it plays goes on in the window from the same moment; the chat's copy pauses. The window
// takes over when it opens (a click or a finished drag), so a cancelled drag changes nothing. Asked for a short
// while ago only: a window that comes back after a reload neither starts nor seeks.
const freshClips = new Map<string, number>()
const FRESH_MS = 60_000
const chatCopy = (id: string) =>
  [...document.querySelectorAll<HTMLMediaElement>(`[data-clip="${CSS.escape(id)}"]`)].find((el) => !el.closest('[data-clip-window]'))
function popClip(a: Attachment) {
  // Already open: that window jumps to where the chat is and plays on there.
  const win = document.querySelector<HTMLMediaElement>(`[data-clip-window="${CSS.escape(a.id)}"] video, [data-clip-window="${CSS.escape(a.id)}"] audio`)
  const chat = chatCopy(a.id)
  if (win && chat) {
    if (chat.currentTime > 0) win.currentTime = chat.currentTime
    if (!chat.paused) void win.play().catch(() => {})
    chat.pause()
  }
  freshClips.set(a.id, Date.now())
  popChat(rememberAttachment(a, 'clip'))
}

function ClipPopButton({ a, overlay }: { a: Attachment; overlay: boolean }) {
  return (
    <button
      type="button"
      {...dockable(() => {
        freshClips.set(a.id, Date.now())
        return rememberAttachment(a, 'clip')
      })}
      onClick={() => popClip(a)}
      className={
        overlay
          ? 'absolute top-2 right-2 rounded-md bg-black/60 p-1.5 text-white opacity-0 transition-opacity group-hover/clip:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'
          : 'shrink-0 px-2.5 text-muted hover:bg-surface hover:text-fg'
      }
      title="Als Fenster öffnen (an den Rand ziehen = andocken)"
      aria-label={`${a.filename} als Fenster öffnen`}
    >
      <PictureInPicture2 size={14} />
    </button>
  )
}

function MediaSource({ a, type, fill, autoPlay = true, startAt }: { a: Attachment; type: string; fill?: boolean; autoPlay?: boolean; startAt?: number }) {
  const src = useAttachmentSrc(a)
  // The local copy has no media type; Safari won't play it without one, so it gets a typed copy.
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  // By the address, not the object: an edited message brings new attachment objects, the clip must play on.
  const ready = src.state === 'ready' ? src.url : null
  useEffect(() => {
    // Another source: start over (the old copy is freed below, and its error was about it).
    setUrl(null)
    setFailed(false)
    if (!ready) return
    let live = true
    let made: string | null = null
    fetch(ready)
      .then((r) => r.blob())
      .then((b) => {
        if (!live) return
        made = URL.createObjectURL(new Blob([b], { type }))
        setUrl(made)
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [ready, type])
  const edge = fill ? '' : 'border-t border-line'
  if (src.state === 'expired' || failed) return <p className={`${edge} px-3 py-2 text-xs text-faint`}>Nicht mehr auf dem Server und nicht auf diesem Gerät.</p>
  if (!url)
    return (
      <p className={`flex items-center gap-2 ${edge} px-3 py-2 text-xs text-faint`}>
        <Loader2 size={14} className="animate-spin" /> Lädt …
      </p>
    )
  const start = startAt
    ? (e: SyntheticEvent<HTMLMediaElement>) => {
        const el = e.currentTarget
        if (startAt < el.duration) el.currentTime = startAt
      }
    : undefined
  const lost = () => setFailed(true)
  return type.startsWith('video/') ? (
    <video data-clip={a.id} src={url} onError={lost} controls autoPlay={autoPlay} playsInline onPlay={pauseOthers} onLoadedMetadata={start} className={`lm-att-media block bg-black ${fill ? 'h-full w-full object-contain' : 'max-h-[360px] w-full border-t border-line'}`} />
  ) : (
    <audio data-clip={a.id} src={url} onError={lost} controls autoPlay={autoPlay} onPlay={pauseOthers} onLoadedMetadata={start} className={`lm-att-media block w-full px-2 py-1.5 ${fill ? '' : 'border-t border-line'}`} />
  )
}

/** One clip at a time, as in Discord: starting one pauses the other chat clips (voice chat audio is not one of them). */
function pauseOthers(e: SyntheticEvent<HTMLMediaElement>) {
  for (const el of document.querySelectorAll<HTMLMediaElement>('.lm-att-media')) if (el !== e.currentTarget && !el.paused) el.pause()
}

/** Download with a notice when it can't happen (the file cards show their own state instead). */
async function saveAttachment(a: Attachment) {
  const r = await downloadAttachment(a)
  if (r === 'offline') toast('Herunterladen geht gerade nicht – keine Verbindung.', { kind: 'error' })
  else if (r === 'expired') toast('Diese Datei ist nicht mehr auf dem Server und nicht auf diesem Gerät.', { kind: 'error' })
}

export function FileCard({ a, preview = true }: { a: Attachment; preview?: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'expired' | 'offline'>('idle')
  const Icon = fileIcon(a.filename)
  const download = async () => {
    setState('busy')
    const r = await downloadAttachment(a)
    setState(r === 'ok' ? 'idle' : r)
  }
  return (
    <div className="lm-card w-full max-w-[420px] overflow-hidden rounded-xl border border-line bg-surface-2/70">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
          <Icon size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <button onClick={download} className="block max-w-full truncate text-left font-medium text-accent hover:underline" title={a.filename}>
            {a.filename}
          </button>
          <span className="block text-xs text-faint">{state === 'expired'
              ? 'Nicht auf diesem Gerät – vom Server schon abgeholt'
              : state === 'offline'
                ? 'Server nicht erreichbar – versuch es gleich nochmal'
                : formatSize(a.size)}</span>
        </span>
        <button
          onClick={download}
          disabled={state === 'busy'}
          className="lm-att-dl rounded-lg p-2 text-muted transition-colors hover:bg-surface hover:text-fg disabled:opacity-50"
          title="Herunterladen"
        >
          {state === 'busy' ? <Loader2 size={20} className="animate-spin" /> : <Download size={20} />}
        </button>
      </div>
      {preview && previewable(a) && <TextPreview a={a} />}
      {preview && mediaType(a.filename) && <MediaPlayer a={a} type={mediaType(a.filename)} />}
    </div>
  )
}

/** Re-renders every `ms` (for countdowns). */
function useNow(ms = 60_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/**
 * A large file (> 100 MB): never stored on this device automatically. Shows how long it stays on
 * the server, and to the sender who already has it. Once the server dropped it, it still looks like
 * a file if this device has it (sent or saved here; the desktop app can open it), else "Abgelaufen".
 */
export function LargeFileCard({ a, mine }: { a: Attachment; mine: boolean }) {
  const now = useNow()
  const [state, setState] = useState<'idle' | 'busy' | 'started' | 'done' | 'expired' | 'offline'>('idle')
  const [progress, setProgress] = useState<number | null>(null)
  const [copy, setCopy] = useState<LocalCopy>(null)
  const Icon = fileIcon(a.filename)
  const gone = largeGone(a, now) || state === 'expired'
  const everyone = a.recipients !== undefined && a.recipients > 0 && (a.delivered ?? 0) >= a.recipients
  useEffect(() => {
    if (!gone) return
    let live = true
    void localCopy(a).then((c) => live && setCopy(c))
    return () => {
      live = false
    }
  }, [a, gone])
  const kept = gone && copy !== null
  const download = async () => {
    if (gone || state === 'busy') return
    setState('busy')
    setProgress(null)
    const r = await downloadLarge(a, setProgress)
    setProgress(null)
    setState(r === 'ok' ? ('lumenDesktop' in window ? 'done' : 'started') : r === 'canceled' ? 'idle' : r)
  }
  const remaining = a.expires_at !== undefined ? formatRemaining(a.expires_at, now) : null
  let status: string
  if (kept) {
    status = [formatSize(a.size), copy.how === 'sent' ? 'Von diesem Gerät gesendet' : 'Auf diesem Gerät gespeichert'].join(' · ')
  } else if (gone) {
    status = everyone
      ? 'Bei allen angekommen – nicht mehr auf dem Server'
      : a.expires_at !== undefined && a.expires_at <= now
        ? 'Abgelaufen – große Dateien bleiben nur 24 Stunden auf dem Server'
        : 'Nicht mehr auf dem Server'
  } else if (state === 'offline') {
    status = 'Server nicht erreichbar – versuch es gleich nochmal'
  } else if (state === 'busy' && progress !== null) {
    status = `Wird gespeichert … ${Math.floor(progress * 100)} %`
  } else {
    status = [formatSize(a.size), remaining && `${remaining} auf dem Server`, state === 'started' && 'Download gestartet', state === 'done' && 'Gespeichert']
      .filter(Boolean)
      .join(' · ')
  }
  // Hourglass and faded only for files that expired before everyone had them.
  const dim = gone && !kept && !everyone
  const canOpen = kept && copy.desktop
  return (
    <div className={`lm-card flex w-full max-w-[420px] flex-col gap-1.5 rounded-xl border border-line bg-surface-2/70 px-3 py-2.5 ${dim ? 'opacity-75' : ''}`}>
      <div className="flex items-center gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${dim ? 'bg-surface text-faint' : 'bg-accent-soft text-accent'}`}>
          {dim ? <Hourglass size={20} /> : <Icon size={22} />}
        </span>
        <span className="min-w-0 flex-1">
          {gone && !canOpen ? (
            <span className={`block max-w-full truncate font-medium ${dim ? 'text-muted' : 'text-fg'}`} title={a.filename}>
              {a.filename}
            </span>
          ) : (
            <button
              onClick={canOpen ? () => void openLocalCopy(a) : download}
              className="block max-w-full truncate text-left font-medium text-accent hover:underline"
              title={canOpen ? `${a.filename} öffnen` : a.filename}
            >
              {a.filename}
            </button>
          )}
          <span className="block text-xs text-faint">{status}</span>
          {mine && <span className="block text-xs text-muted">{everyone && gone ? 'Bei allen angekommen' : deliveryText(a)}</span>}
        </span>
        {canOpen ? (
          <button
            onClick={() => void revealLocalCopy(a)}
            className="lm-att-dl rounded-lg p-2 text-muted transition-colors hover:bg-surface hover:text-fg"
            title="Im Ordner zeigen"
          >
            <FolderOpen size={20} />
          </button>
        ) : (
          !gone && (
            <button
              onClick={download}
              disabled={state === 'busy'}
              className="lm-att-dl rounded-lg p-2 text-muted transition-colors hover:bg-surface hover:text-fg disabled:opacity-50"
              title="Herunterladen"
            >
              {state === 'busy' ? <Loader2 size={20} className="animate-spin" /> : <Download size={20} />}
            </button>
          )
        )}
      </div>
      {state === 'busy' && progress !== null && (
        <div className="h-1 overflow-hidden rounded-full bg-surface">
          <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </div>
  )
}

// Lightbox zoom: 100–400 % in quarter steps, panned by pointer drag or arrow keys (40 px).
const ZOOM_MIN = 1
const ZOOM_MAX = 4
const ZOOM_STEP = 0.25
const PAN_STEP = 40
const FIT = { z: 1, x: 0, y: 0 }
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

// Lightbox flight between the chat tile and the open picture.
const FLIGHT_OPEN = { duration: 380, easing: 'cubic-bezier(0.2, 0.82, 0.22, 1)' }
const FLIGHT_CLOSE = { duration: 260, easing: 'cubic-bezier(0.4, 0, 0.6, 1)', fill: 'forwards' as const }

/** The element's box, or null when it is gone or scrolled out of view (then there is nothing to fly to). */
function visibleRect(el: HTMLElement | null | undefined) {
  const r = el?.getBoundingClientRect()
  if (!r || !r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return null
  return r
}

/** Keyframes that move the picture at `at` onto `tile` (cropped like the tile's cover image) and back. */
function flight(at: DOMRect, tile: DOMRect, toTile: boolean): Keyframe[] {
  const s = Math.max(tile.width / at.width, tile.height / at.height)
  const dx = tile.left + tile.width / 2 - (at.left + at.width / 2)
  const dy = tile.top + tile.height / 2 - (at.top + at.height / 2)
  // Crop to the tile in the picture's own (unscaled) pixels; the tile's 12 px corners scale along.
  const ix = Math.max(0, (at.width - tile.width / s) / 2)
  const iy = Math.max(0, (at.height - tile.height / s) / 2)
  const onTile = { transform: `translate(${dx}px, ${dy}px) scale(${s})`, clipPath: `inset(${iy}px ${ix}px round ${12 / s}px)` }
  const placed = { transform: 'none', clipPath: 'inset(0px 0px round 8px)' }
  return toTile ? [placed, onTile] : [onTile, placed]
}

// Portal events still bubble through the React tree into the message; keep them inside the lightbox.
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()

/** Puts the picture on the clipboard, to paste anywhere. Clipboards take PNG only, so it is redrawn as one. */
async function copyImage(url: string) {
  try {
    const png = (async () => {
      const bitmap = await createImageBitmap(await (await fetch(url)).blob())
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
      bitmap.close()
      return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'))
    })()
    // Safari wants the write started right in the click, with the picture still to come.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    toast('Bild kopiert', { kind: 'ok' })
  } catch {
    toast('Das Bild ließ sich nicht kopieren.', { kind: 'error' })
  }
}

// Pictures, text files and clips opened as a window ("image:…", "file:…", "clip:<attachment id>"): remembered on
// this device (the last few), so the window still shows them after a reload; else looked up in the loaded messages.
const IMAGES_KEY = 'lumen.imageWindows'
const storedImages = load<unknown>(IMAGES_KEY, [])
const openImages = new Map<string, Attachment>(
  (Array.isArray(storedImages) ? storedImages : []).filter((e): e is [string, Attachment] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1]?.id === 'string' && typeof e[1]?.url === 'string'),
)
function rememberAttachment(a: Attachment, kind: 'image' | 'file' | 'clip' = 'image') {
  openImages.delete(a.id)
  openImages.set(a.id, a)
  save(IMAGES_KEY, [...openImages].slice(-12))
  return panelKey(kind, a.id)
}
const rememberImage = (a: Attachment) => rememberAttachment(a)
export const popImage = (a: Attachment) => popChat(rememberImage(a))
function findImage(s: ReturnType<typeof useStore.getState>, id: string): Attachment | undefined {
  const known = openImages.get(id)
  if (known) return known
  for (const list of Object.values(s.messages)) for (const m of list) for (const a of m.attachments ?? []) if (a.id === id) return a
}
export const imageName = (s: ReturnType<typeof useStore.getState>, id: string) => findImage(s, id)?.filename

/** A text file as a dockable window ("file:<attachment id>"): the whole text, to copy from or read beside the chat. */
export function TextFileWindow({ id }: { id: string }) {
  const a = useStore((s) => findImage(s, id))
  if (!a) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Die Datei ist nicht mehr geladen.</p>
  return <TextFileBody key={a.id} a={a} />
}

function TextFileBody({ a }: { a: Attachment }) {
  const loaded = useText(a)
  if (loaded === 'gone') return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Diese Datei ist nicht mehr auf dem Server und nicht auf diesem Gerät.</p>
  const text = loaded
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? '')
      toast('Text kopiert', { kind: 'ok' })
    } catch {
      toast('Der Text ließ sich nicht kopieren.', { kind: 'error' })
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface">
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1 text-xs text-muted">
        <span className="min-w-0 flex-1 truncate">{text === null ? 'Lädt …' : `${text.split('\n').length} Zeilen · ${formatSize(a.size)}`}</span>
        <button type="button" onClick={copy} disabled={!text} className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-surface-2 hover:text-fg disabled:opacity-40">
          <Copy size={13} /> Kopieren
        </button>
        <button type="button" onClick={() => void saveAttachment(a)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-surface-2 hover:text-fg">
          <Download size={13} /> Speichern
        </button>
      </div>
      <pre className="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[12px] leading-snug whitespace-pre-wrap break-words text-fg/90 select-text">{text}</pre>
    </div>
  )
}

/** A video or sound as a dockable window ("clip:<attachment id>"): it plays on beside the chat. */
export function ClipWindow({ id }: { id: string }) {
  const a = useStore((s) => findImage(s, id))
  // Just asked for (not back after a reload): take over from the chat's copy, from where it is.
  const [handoff] = useState(() => {
    const asked = freshClips.get(id)
    freshClips.delete(id)
    if (!asked || Date.now() - asked > FRESH_MS) return { play: false, startAt: undefined }
    const chat = chatCopy(id)
    const startAt = chat && chat.currentTime > 0 ? chat.currentTime : undefined
    chat?.pause()
    return { play: true, startAt }
  })
  const type = a && mediaType(a.filename)
  if (!a || !type) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Der Clip ist nicht mehr geladen.</p>
  const video = type.startsWith('video/')
  return (
    <div data-clip-window={a.id} className={`flex min-h-0 flex-1 flex-col ${video ? 'bg-black' : 'justify-center gap-2 bg-surface px-3'}`}>
      {!video && <p className="truncate text-center text-sm font-medium text-fg">{a.filename}</p>}
      <div className={video ? 'min-h-0 flex-1' : ''}>
        <MediaSource key={a.id} a={a} type={type} fill autoPlay={handoff.play} startAt={handoff.startAt} />
      </div>
    </div>
  )
}

/** A picture as a dockable window: fitted, a click switches to full size (scrolls), with copy and download. */
export function ImageWindow({ id }: { id: string }) {
  const a = useStore((s) => findImage(s, id))
  if (!a) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Das Bild ist nicht mehr geladen.</p>
  return <ImageWindowBody key={a.id} a={a} />
}

function ImageWindowBody({ a }: { a: Attachment }) {
  const src = useAttachmentSrc(a)
  const ready = src.state === 'ready'
  // Zoom as in the lightbox: the wheel steps around the pointer, a drag moves the zoomed picture, a double click fits.
  const [view, setView] = useState(FIT)
  const stage = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const pan = useRef<{ id: number; dx: number; dy: number } | null>(null)
  const bound = (z: number, x: number, y: number) => {
    const mx = ((z - 1) * (img.current?.offsetWidth ?? 0)) / 2
    const my = ((z - 1) * (img.current?.offsetHeight ?? 0)) / 2
    return { z, x: clamp(x, -mx, mx), y: clamp(y, -my, my) }
  }
  const zoomBy = (dir: number, at?: { clientX: number; clientY: number }) =>
    setView((v) => {
      const z = clamp(v.z + dir * ZOOM_STEP, ZOOM_MIN, ZOOM_MAX)
      if (z === 1) return FIT
      const r = stage.current?.getBoundingClientRect()
      // The spot under the pointer stays put.
      const px = at && r ? at.clientX - (r.left + r.width / 2) : 0
      const py = at && r ? at.clientY - (r.top + r.height / 2) : 0
      const k = z / v.z
      return bound(z, px - (px - v.x) * k, py - (py - v.y) * k)
    })
  const zoomRef = useRef(zoomBy)
  useEffect(() => {
    zoomRef.current = zoomBy
  })
  // Native listener: React's onWheel is passive and could not keep the page from scrolling.
  useEffect(() => {
    const el = stage.current
    if (!el || !ready) return
    let wheel = 0
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      // As in the lightbox: a mouse notch is one step, a trackpad's small deltas add up to one.
      wheel = Math.max(-100, Math.min(100, wheel + (e.deltaMode ? e.deltaY * 40 : e.deltaY)))
      if (Math.abs(wheel) < 100) return
      zoomRef.current(wheel < 0 ? 1 : -1, e)
      wheel = 0
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ready])
  const endPan = () => (pan.current = null)
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-black/90">
      <div className="flex items-center gap-1 px-2 py-1 text-xs text-white/60">
        <span className="min-w-0 flex-1 truncate">
          {a.width && a.height ? `${a.width} × ${a.height} · ` : ''}
          {formatSize(a.size)}
          {view.z > 1 && ` · ${Math.round(view.z * 100)} %`}
        </span>
        {ready && 'ClipboardItem' in window && (
          <button onClick={() => void copyImage(src.url)} className="rounded-full p-1.5 text-white/80 hover:bg-white/10 hover:text-white" title="Bild kopieren">
            <Copy size={15} />
          </button>
        )}
        <button onClick={() => void saveAttachment(a)} className="rounded-full p-1.5 text-white/80 hover:bg-white/10 hover:text-white" title="Herunterladen">
          <Download size={15} />
        </button>
      </div>
      <div ref={stage} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
        {ready ? (
          <img
            ref={img}
            src={src.url}
            alt={a.filename}
            draggable={false}
            title="Mausrad = zoomen, Doppelklick = einpassen"
            onDoubleClick={(e) => (view.z > 1 ? setView(FIT) : zoomBy(4, e))}
            onPointerDown={(e) => {
              if (view.z <= 1 || e.button !== 0) return
              e.stopPropagation()
              pan.current = { id: e.pointerId, dx: e.clientX - view.x, dy: e.clientY - view.y }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              const d = pan.current
              if (d?.id === e.pointerId) setView((v) => bound(v.z, e.clientX - d.dx, e.clientY - d.dy))
            }}
            onPointerUp={endPan}
            onPointerCancel={endPan}
            style={{ transform: view.z > 1 ? `translate(${view.x}px, ${view.y}px) scale(${view.z})` : undefined }}
            className={`max-h-full max-w-full rounded object-contain select-none ${view.z > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
          />
        ) : src.state === 'expired' ? (
          <span className="flex flex-col items-center gap-2 text-sm text-white/70">
            <ImageOff size={28} />
            Nicht auf diesem Gerät gespeichert.
          </span>
        ) : (
          <Loader2 size={26} className="animate-spin text-white/70" />
        )}
      </div>
    </div>
  )
}

export function Lightbox({
  images,
  index,
  onIndex,
  onClose,
  tileOf,
}: {
  images: Attachment[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  /** The chat tile of image `i`: the picture flies out of it on open and back into it on close. */
  tileOf?: (i: number) => HTMLElement | null
}) {
  const ref = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null)
  // Where the opened picture flies from: the visible chat tile it was clicked on (none with reduced motion).
  const [origin] = useState(() => (reducedMotion() ? null : visibleRect(tileOf?.(index))))
  const closing = useRef(false)
  const close = () => {
    if (closing.current) return
    closing.current = true
    const el = img.current
    const to = view.z === 1 && el && !reducedMotion() ? visibleRect(tileOf?.(index)) : null
    if (!el || !to) return onClose()
    const anim = el.animate(flight(el.getBoundingClientRect(), to, true), FLIGHT_CLOSE)
    ref.current?.animate([{ backgroundColor: 'rgb(0 0 0 / 0)' }], { duration: FLIGHT_CLOSE.duration, easing: 'ease-out', fill: 'forwards' })
    ref.current?.firstElementChild?.animate([{ opacity: 0 }], { duration: 150, fill: 'forwards' })
    anim.onfinish = anim.oncancel = () => onClose()
  }
  useLayer(ref, close, false)
  const a = images[index]
  const src = useAttachmentSrc(a)
  // A spoiler picture reached with the arrows stays covered until clicked (the opened one was chosen on purpose).
  const [revealed, setRevealed] = useState(() => new Set([a.id]))
  const veiled = isSpoiler(a.filename) && !revealed.has(a.id) && !useReading.getState().spoilers
  const ready = src.state === 'ready'
  const many = images.length > 1
  const step = (d: number) => onIndex((index + d + images.length) % images.length)

  const [view, setView] = useState(FIT)
  const [panning, setPanning] = useState(false)
  // Every image starts fitted.
  const [shown, setShown] = useState(index)
  if (shown !== index) {
    setShown(index)
    setView(FIT)
  }

  // The image edge limits the offset: a zoomed picture never uncovers its own fitted box.
  const bound = (z: number, x: number, y: number) => {
    const w = img.current?.offsetWidth ?? 0
    const h = img.current?.offsetHeight ?? 0
    const mx = ((z - 1) * w) / 2
    const my = ((z - 1) * h) / 2
    return { z, x: clamp(x, -mx, mx), y: clamp(y, -my, my) }
  }

  /** Zooms to `next(z)`; with a pointer position the spot under it stays put. */
  const zoom = (next: (z: number) => number, at?: { clientX: number; clientY: number }) =>
    setView((v) => {
      const z = clamp(Math.round(next(v.z) / ZOOM_STEP) * ZOOM_STEP, ZOOM_MIN, ZOOM_MAX)
      if (z === 1) return FIT
      let rx = 0
      let ry = 0
      const s = stage.current
      const f = frame.current
      if (at && s && f) {
        // Untransformed center of the frame (getBoundingClientRect on it would include the zoom).
        const r = s.getBoundingClientRect()
        rx = at.clientX - (r.left + f.offsetLeft + f.offsetWidth / 2)
        ry = at.clientY - (r.top + f.offsetTop + f.offsetHeight / 2)
      }
      return bound(z, rx - ((rx - v.x) * z) / v.z, ry - ((ry - v.y) * z) / v.z)
    })

  // Focus the picture right away, so keys work without a click, and open it with a growing mask
  // (unless it flies out of its chat tile, below).
  useEffect(() => {
    const s = stage.current
    if (!s) return
    s.focus({ preventScroll: true })
    if (!reducedMotion() && !origin)
      s.animate([{ clipPath: 'inset(12% 9% round 24px)' }, { clipPath: 'inset(0% 0% round 0px)' }], {
        duration: 420,
        easing: 'cubic-bezier(0.2, 0.82, 0.22, 1)',
      })
  }, [])

  // The first picture flies from its tile to its place once it has a size (the tile's copy is cached, so at once).
  // Before paint, so the picture never shows a frame at its final place first.
  const flown = useRef(!origin)
  useLayoutEffect(() => {
    const el = img.current
    if (!ready || !el || flown.current || !origin) return
    el.style.animation = 'none'
    const fly = () => {
      if (flown.current) return
      flown.current = true
      el.style.opacity = ''
      el.animate(flight(el.getBoundingClientRect(), origin, false), FLIGHT_OPEN)
    }
    if (el.complete && el.naturalWidth) return fly()
    el.style.opacity = '0'
    el.addEventListener('load', fly, { once: true })
    return () => el.removeEventListener('load', fly)
  }, [ready, origin])

  // Wheel zoom around the pointer. Native listener: React's onWheel is passive and can't stop page zoom.
  const zoomRef = useRef(zoom)
  useEffect(() => {
    zoomRef.current = zoom
  })
  useEffect(() => {
    const s = stage.current
    if (!s || !ready) return
    let wheel = 0
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      // A mouse notch (~100 px) is one step; a trackpad's many small deltas add up to one, not a jump to 400%.
      wheel = Math.max(-100, Math.min(100, wheel + (e.deltaMode ? e.deltaY * 40 : e.deltaY)))
      if (Math.abs(wheel) < 100) return
      const dir = wheel < 0 ? 1 : -1
      wheel = 0
      zoomRef.current((z) => z + dir * ZOOM_STEP, e)
    }
    s.addEventListener('wheel', onWheel, { passive: false })
    return () => s.removeEventListener('wheel', onWheel)
  }, [ready])

  // On the window (capture, as the original arrow handling did): keys keep working when focus falls to
  // <body>, e.g. after the +/− button it was on turns disabled. Escape stays with useLayer.
  const onKey = (e: KeyboardEvent) => {
    // Leave Strg/Cmd combinations (app zoom, copy) and Alt alone; Escape belongs to useLayer. Flying back closed: no more steps.
    if (e.ctrlKey || e.metaKey || e.altKey || closing.current) return
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (ready && (e.key === '+' || e.key === '=')) zoom((z) => z + ZOOM_STEP)
    else if (ready && e.key === '-') zoom((z) => z - ZOOM_STEP)
    else if (ready && e.key === '0') setView(FIT)
    // Zoomed in, the arrows move the picture; fitted, left and right switch images.
    else if (arrow && view.z > 1) setView((v) => bound(v.z, v.x + arrow[0] * PAN_STEP, v.y + arrow[1] * PAN_STEP))
    else if (many && e.key === 'ArrowLeft') step(-1)
    else if (many && e.key === 'ArrowRight') step(1)
    else return
    e.preventDefault()
  }
  const keyRef = useRef(onKey)
  useEffect(() => {
    keyRef.current = onKey
  })
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keyRef.current(e)
    addEventListener('keydown', onKeyDown, true)
    return () => removeEventListener('keydown', onKeyDown, true)
  }, [])

  const endPan = () => {
    drag.current = null
    setPanning(false)
  }

  return (
    <Portal>
      <div
        ref={ref}
        role="dialog"
        aria-label={a.filename}
        tabIndex={-1}
        className="fixed inset-0 z-[70] flex flex-col bg-black/90 outline-none animate-in"
        onMouseDown={(e) => e.target === e.currentTarget && close()}
        onClick={stop}
        onContextMenu={stop}
        onDoubleClick={stop}
        onPointerDown={stop}
        onKeyDown={stop}
      >
        <div className="flex items-center gap-3 px-4 py-3 text-white">
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{a.filename}</div>
            <div className="text-xs text-white/60">
              {a.width && a.height ? `${a.width} × ${a.height} · ` : ''}
              {formatSize(a.size)}
              {many && ` · ${index + 1} von ${images.length}`}
            </div>
          </div>
          {ready && 'ClipboardItem' in window && (
            <button onClick={() => void copyImage(src.url)} className="rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white" title="Bild kopieren">
              <Copy size={20} />
            </button>
          )}
          <button onClick={() => void saveAttachment(a)} className="lm-att-dl rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white" title="Herunterladen">
            <Download size={20} />
          </button>
          {!isMobile() && (
            <button {...dockable(() => rememberImage(a), { after: onClose })} onClick={() => (popImage(a), onClose())} className="rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white" title="Als Fenster (weiterlesen, während das Bild offen bleibt; an den Rand ziehen = andocken)">
              <PictureInPicture2 size={20} />
            </button>
          )}
          <button onClick={close} className="rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white" title="Schließen (Esc)">
            <X size={22} />
          </button>
        </div>
        <div
          ref={stage}
          tabIndex={0}
          aria-label="Bild vergrößern und verschieben"
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4 pb-6 outline-none"
          onMouseDown={(e) => e.target === e.currentTarget && close()}
        >
          {veiled ? (
            <button
              onClick={() => setRevealed((r) => new Set(r).add(a.id))}
              className="rounded-xl bg-white/10 px-5 py-3 font-semibold text-white backdrop-blur hover:bg-white/20"
            >
              Spoiler – aufdecken
            </button>
          ) : ready ? (
            <div
              ref={frame}
              className={`lm-att-zoom flex h-full w-full items-center justify-center ${view.z > 1 ? 'is-zoomed' : ''} ${panning ? 'is-pan' : ''}`}
              style={{ transform: view.z > 1 ? `translate(${view.x}px, ${view.y}px) scale(${view.z})` : undefined }}
              // Pointer capture retargets the drag's compatibility mousedown to this frame: that is no backdrop click.
              onMouseDown={(e) => e.target === e.currentTarget && !drag.current && close()}
              onPointerDown={(e) => {
                if (view.z <= 1 || drag.current || e.button !== 0 || e.target !== img.current) return
                drag.current = { id: e.pointerId, dx: e.clientX - view.x, dy: e.clientY - view.y }
                e.currentTarget.setPointerCapture(e.pointerId)
                setPanning(true)
              }}
              onPointerMove={(e) => {
                const d = drag.current
                if (d?.id === e.pointerId) setView((v) => bound(v.z, e.clientX - d.dx, e.clientY - d.dy))
              }}
              onPointerUp={endPan}
              onPointerCancel={endPan}
              onLostPointerCapture={endPan}
            >
              <img
                ref={img}
                key={a.id}
                src={src.url}
                alt={a.filename}
                draggable={false}
                onDoubleClick={(e) => zoom((z) => (z === 1 ? 2 : 1), e)}
                className="lm-picture max-h-full max-w-full rounded-lg object-contain shadow-2xl animate-pop select-none"
              />
            </div>
          ) : src.state === 'expired' ? (
            <span className="flex flex-col items-center gap-2 text-white/70">
              <ImageOff size={36} />
              Dieses Bild ist nicht auf diesem Gerät gespeichert.
            </span>
          ) : (
            <Loader2 size={32} className="animate-spin text-white/70" />
          )}
          {many && (
            <>
              <button onClick={() => step(-1)} className="absolute top-1/2 left-4 -translate-y-1/2 rounded-full bg-white/10 p-2.5 text-white hover:bg-white/20" title="Vorheriges (←)">
                <ChevronLeft size={24} />
              </button>
              <button onClick={() => step(1)} className="absolute top-1/2 right-4 -translate-y-1/2 rounded-full bg-white/10 p-2.5 text-white hover:bg-white/20" title="Nächstes (→)">
                <ChevronRight size={24} />
              </button>
            </>
          )}
          {ready && (
            <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center rounded-full border border-white/20 bg-black/70 p-0.5 text-white shadow-lg">
              <button
                onClick={() => zoom((z) => z - ZOOM_STEP)}
                disabled={view.z <= ZOOM_MIN}
                className="grid h-8 w-9 place-items-center rounded-full hover:bg-white/15 disabled:opacity-35 disabled:hover:bg-transparent"
                title="Verkleinern (−)"
              >
                <Minus size={16} />
              </button>
              <button onClick={() => setView(FIT)} className="h-8 min-w-16 rounded-full px-2 font-mono text-xs tabular-nums hover:bg-white/15" title="Einpassen (0)">
                {Math.round(view.z * 100)} %
              </button>
              <button
                onClick={() => zoom((z) => z + ZOOM_STEP)}
                disabled={view.z >= ZOOM_MAX}
                className="grid h-8 w-9 place-items-center rounded-full hover:bg-white/15 disabled:opacity-35 disabled:hover:bg-transparent"
                title="Vergrößern (+)"
              >
                <Plus size={16} />
              </button>
            </div>
          )}
        </div>
      </div>
    </Portal>
  )
}
