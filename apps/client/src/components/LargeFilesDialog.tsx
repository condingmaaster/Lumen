import { CheckCircle2, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { deleteLargeFile, deliveryText, formatRemaining, formatSize, listLargeFiles } from '../lib/attachments'
import type { StoredLargeFile, StoredLargeFiles } from '../lib/attachments'
import { Modal, ModalHeader } from './Overlay'

/**
 * Shown when a large upload hits the "files stored at once" limit: lists the user's large files on
 * the server, marks those every recipient already has as safe to delete, and asks again before
 * deleting one that hasn't arrived everywhere. `onFreed` runs after a delete (the upload continues).
 */
export function LargeFilesDialog({ message, onFreed, onClose }: { message: string; onFreed: () => void; onClose: () => void }) {
  const [data, setData] = useState<StoredLargeFiles | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    listLargeFiles().then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : 'Die Liste konnte nicht geladen werden.'),
    )
    return () => {
      live = false
    }
  }, [])

  const remove = async (f: StoredLargeFile) => {
    if (!f.delivered_to_all && confirm !== f.attachment.id) {
      setConfirm(f.attachment.id)
      return
    }
    setBusy(f.attachment.id)
    setError(null)
    try {
      await deleteLargeFile(f.attachment.id)
      onFreed()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Löschen hat nicht geklappt.')
      setBusy(null)
    }
  }

  return (
    <Modal onClose={onClose} label="Große Dateien auf dem Server" className="max-w-lg">
      <ModalHeader title="Große Dateien auf dem Server" subtitle={message} onClose={onClose} />
      <div className="max-h-[50vh] space-y-2 overflow-y-auto px-5 pb-4">
        {!data && !error && (
          <div className="flex justify-center py-6 text-muted">
            <Loader2 className="animate-spin" />
          </div>
        )}
        {data?.files.map((f) => {
          const a = f.attachment
          const asking = confirm === a.id
          return (
            <div key={a.id} className="rounded-xl border border-line bg-surface-2/70 px-3 py-2.5">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium" title={a.filename}>
                    {a.filename}
                  </div>
                  <div className="text-xs text-faint">
                    {[formatSize(a.size), a.expires_at !== undefined && formatRemaining(a.expires_at), !f.message_id && 'noch nicht gesendet']
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-xs">
                    {f.delivered_to_all ? (
                      <span className="flex items-center gap-1 font-medium text-success">
                        <CheckCircle2 size={13} /> Bei allen angekommen – sicher löschbar
                      </span>
                    ) : (
                      <span className="text-muted">{f.message_id ? deliveryText(a) : 'Noch bei niemandem angekommen'}</span>
                    )}
                  </div>
                </div>
                {!asking && (
                  <button
                    onClick={() => void remove(f)}
                    disabled={busy !== null}
                    className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
                  >
                    {busy === a.id ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                    Löschen
                  </button>
                )}
              </div>
              {asking && (
                <div className="mt-2 rounded-lg bg-danger/10 px-3 py-2 text-sm">
                  <p className="text-fg">
                    Diese Datei ist noch nicht bei allen angekommen. Wenn du sie löschst, kann sie niemand mehr herunterladen.
                    Trotzdem löschen?
                  </p>
                  <div className="mt-2 flex justify-end gap-2">
                    <button onClick={() => setConfirm(null)} className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:text-fg hover:underline">
                      Behalten
                    </button>
                    <button
                      onClick={() => void remove(f)}
                      disabled={busy !== null}
                      className="flex items-center gap-1.5 rounded-lg bg-danger px-3 py-1.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
                    >
                      {busy === a.id && <Loader2 size={14} className="animate-spin" />}
                      Trotzdem löschen
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
        {data && data.uploads_in_progress > 0 && (
          <p className="text-sm text-muted">
            {data.uploads_in_progress === 1 ? 'Ein weiterer Upload läuft' : `${data.uploads_in_progress} weitere Uploads laufen`} gerade und zählt
            mit. Höchstens {data.max_files} große Dateien gleichzeitig.
          </p>
        )}
        {data && data.files.length === 0 && data.uploads_in_progress === 0 && (
          <p className="text-sm text-muted">Gerade liegt keine große Datei von dir auf dem Server. Versuch es einfach nochmal.</p>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line bg-surface px-5 py-3">
        <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
          Abbrechen
        </button>
      </div>
    </Modal>
  )
}
