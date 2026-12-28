import {
  ChevronLeft,
  ChevronRight,
  Download,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileText,
  FileVideo,
  ImageOff,
  Loader2,
  Maximize2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { downloadAttachment, formatSize, isImage, useAttachmentSrc } from '../lib/attachments'
import type { Attachment } from '../lib/protocol'
import { Portal, useLayer } from './Overlay'
import './attachments.css'

/** Images as a grid (click = lightbox), other files as download cards. */
export function AttachmentList({ attachments, pending }: { attachments: Attachment[]; pending?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  const images = attachments.filter(isImage)
  const files = attachments.filter((a) => !isImage(a))
  if (!attachments.length) return null
  return (
    <div className={`mt-1 flex flex-col gap-1.5 ${pending ? 'opacity-60' : ''}`}>
      {images.length > 0 && (
        <div className={images.length === 1 ? 'max-w-[min(100%,420px)]' : 'grid max-w-[min(100%,520px)] grid-cols-2 gap-1.5 sm:grid-cols-3'}>
          {images.map((a, i) => (
            <ImageTile key={a.id} a={a} single={images.length === 1} onOpen={() => setOpen(i)} />
          ))}
        </div>
      )}
      {files.map((a) => (
        <FileCard key={a.id} a={a} />
      ))}
      {open !== null && <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ImageTile({ a, single, onOpen }: { a: Attachment; single: boolean; onOpen: () => void }) {
  const src = useAttachmentSrc(a)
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
  return (
    <button
      onClick={onOpen}
      style={style}
      className="lm-att-tile group/img relative block w-full overflow-hidden rounded-xl border border-line bg-surface-2/60 transition-[transform,box-shadow] hover:shadow-card active:scale-[0.99]"
      title={a.filename}
    >
      {src.state === 'ready' ? (
        <img src={src.url} alt={a.filename} draggable={false} className={`h-full w-full ${single ? 'object-contain' : 'object-cover'} animate-in`} />
      ) : (
        <span className="absolute inset-0 animate-pulse bg-surface-2" />
      )}
      <span className="lm-att-expand pointer-events-none absolute top-2 right-2 grid h-7 w-7 place-items-center rounded-lg bg-black/55 text-white shadow">
        <Maximize2 size={15} />
      </span>
    </button>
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

function FileCard({ a }: { a: Attachment }) {
  const [state, setState] = useState<'idle' | 'busy' | 'expired' | 'offline'>('idle')
  const Icon = fileIcon(a.filename)
  const download = async () => {
    setState('busy')
    const r = await downloadAttachment(a)
    setState(r === 'ok' ? 'idle' : r)
  }
  return (
    <div className="lm-card flex w-full max-w-[420px] items-center gap-3 rounded-xl border border-line bg-surface-2/70 px-3 py-2.5">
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
  )
}

function Lightbox({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: Attachment[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayer(ref, onClose, false)
  const a = images[index]
  const src = useAttachmentSrc(a)
  const many = images.length > 1
  const step = (d: number) => onIndex((index + d + images.length) % images.length)

  useEffect(() => {
    if (!many) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  return (
    <Portal>
      <div
        ref={ref}
        role="dialog"
        aria-label={a.filename}
        className="fixed inset-0 z-[70] flex flex-col bg-black/90 animate-in"
        onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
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
          <button onClick={() => void downloadAttachment(a)} className="lm-att-dl rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white" title="Herunterladen">
            <Download size={20} />
          </button>
          <button onClick={onClose} className="rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white" title="Schließen (Esc)">
            <X size={22} />
          </button>
        </div>
        <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          {src.state === 'ready' ? (
            <img key={a.id} src={src.url} alt={a.filename} className="lm-picture max-h-full max-w-full rounded-lg object-contain shadow-2xl animate-pop" />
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
        </div>
      </div>
    </Portal>
  )
}
