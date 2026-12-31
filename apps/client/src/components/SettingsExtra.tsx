import { Database, HardDrive, MessageSquareX, Server, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { clearAttachmentCopies, formatSize } from '../lib/attachments'
import { isDemoMode, rest } from '../lib/connection'
import { clearHistory } from '../lib/history'
import { forgetHabits, habitCount, intentOn, setIntentOn } from '../lib/intent'
import { updateProfile } from '../lib/actions'
import { useStore } from '../lib/store'
import { ConfirmDialog } from './Overlay'
import { ToggleRow } from './Toggle'

function Title({ children }: { children: ReactNode }) {
  return <h2 className="mb-5 font-display text-xl font-bold">{children}</h2>
}

function Fact({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="lm-card flex gap-3 rounded-2xl border border-line bg-surface-2/60 p-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">{icon}</span>
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        <div className="mt-0.5 text-sm text-muted">{children}</div>
      </div>
    </div>
  )
}

/** "Lesebestätigungen senden": reciprocal like WhatsApp, so off also hides the others' read state. */
function ReadReceiptsRow() {
  const on = useStore((s) => s.me?.read_receipts !== false)
  const ready = useStore((s) => !!s.me)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (v: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await updateProfile({ read_receipts: v })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Speichern fehlgeschlagen')
    } finally {
      setBusy(false)
    }
  }
  return (
    <ToggleRow
      title="Lesebestätigungen senden"
      desc={
        <>
          In DMs und Gruppen sehen die anderen, wann du ihre Nachrichten gelesen hast. Gilt in beide Richtungen: Schaltest du sie aus, siehst du auch bei
          niemandem, ob deine Nachrichten gelesen wurden. „Zugestellt“ funktioniert weiterhin.
          {error && <span className="mt-1 block text-danger">{error}</span>}
        </>
      }
      on={on}
      onChange={(v) => void change(v)}
      disabled={!ready || busy}
    />
  )
}

/** Vorausladen: on or off, and forgetting what it learned. All of it stays on this device. */
function IntentRow() {
  const [on, setOn] = useState(intentOn)
  const [learned, setLearned] = useState(habitCount)
  return (
    <ToggleRow
      title="Vorausladen"
      desc={
        <>
          Lumen lädt einen Chat schon, wenn deine Maus auf dem Weg dorthin ist, und merkt sich, welchen Chat du meistens als Nächstes öffnest. Was es
          lernt, bleibt auf diesem Gerät – der Server erfährt davon nichts.
          <span className="mt-1.5 flex flex-wrap items-center gap-2">
            <span>{learned === 0 ? 'Noch keine Gewohnheiten gelernt.' : `Gewohnheiten zu ${learned} ${learned === 1 ? 'Chat' : 'Chats'} gelernt.`}</span>
            {learned > 0 && (
              <button
                onClick={() => {
                  forgetHabits()
                  setLearned(0)
                }}
                className="rounded-md border border-line px-2 py-0.5 text-xs font-semibold text-fg transition-colors hover:bg-white/5"
              >
                Gewohnheiten vergessen
              </button>
            )}
          </span>
        </>
      }
      on={on}
      onChange={(v) => {
        setIntentOn(v)
        setOn(v)
      }}
    />
  )
}

export function DataPage() {
  const me = useStore((s) => s.me)
  const count = useStore((s) => Object.values(s.messages).reduce((n, l) => n + l.length, 0))
  const [usage, setUsage] = useState<number | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [confirmMine, setConfirmMine] = useState(false)
  const [mineDone, setMineDone] = useState(false)

  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((e) => setUsage(e.usage ?? null))
      .catch(() => {})
  }, [])

  return (
    <>
      <Title>Daten & Privatsphäre</Title>
      <div className="lm-hero mb-6 rounded-2xl px-6 py-5">
        <div className="font-display text-lg font-bold">Deine Nachrichten gehören dir.</div>
        <p className="mt-1 text-sm text-muted">
          Der Server ist nur ein Briefkasten: Er hält Nachrichten höchstens 7 Tage, damit sie auch ankommen, wenn jemand offline ist.
          Bilder und Dateien löscht er schon, sobald alle Empfänger sie haben. Dein Verlauf liegt auf diesem Gerät.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Fact icon={<Server size={20} />} title="Auf dem Server">
          Nachrichten max. 7 Tage. Anhänge nur bis alle sie haben, max. 7 Tage. Ungesendete Uploads 1 Stunde. Anrufe werden nie aufgezeichnet. Für Lesebestätigungen nur ein Merker pro DM: bis wohin zugestellt und gelesen.
        </Fact>
        <Fact icon={<HardDrive size={20} />} title="Auf diesem Gerät">
          {count.toLocaleString('de-DE')} {count === 1 ? 'Nachricht' : 'Nachrichten'} geladen
          {usage !== null && <> · {formatSize(usage)} belegt</>}
        </Fact>
      </div>

      <h3 className="mt-8 mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Lesebestätigungen</h3>
      <ReadReceiptsRow />

      <h3 className="mt-8 mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Vorausladen</h3>
      <IntentRow />

      <h3 className="mt-8 mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Meine Nachrichten</h3>
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-danger/30 bg-danger/[0.06] p-4">
        <MessageSquareX size={22} className="shrink-0 text-danger" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Alle meine Nachrichten löschen</div>
          <div className="text-sm text-muted">
            {mineDone
              ? 'Erledigt – deine Nachrichten sind vom Server und von allen Geräten verschwunden.'
              : 'Löscht alles, was du je geschrieben hast – auf dem Server und auf den Geräten aller anderen, auch bei denen, die gerade offline sind. Nachrichten der anderen bleiben.'}
          </div>
        </div>
        <button
          disabled={isDemoMode() || !me}
          onClick={() => setConfirmMine(true)}
          className="flex items-center gap-2 rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white transition-all hover:brightness-110 disabled:opacity-40"
        >
          <Trash2 size={16} /> Alle löschen
        </button>
      </div>
      {confirmMine && (
        <ConfirmDialog
          title="Alle meine Nachrichten löschen"
          confirmLabel="Alle löschen"
          onConfirm={async () => {
            await rest('DELETE', '/me/messages')
            setMineDone(true)
          }}
          onClose={() => setConfirmMine(false)}
        >
          Jede Nachricht, die du in Kanälen, DMs und Gruppen geschrieben hast, wird überall gelöscht – samt Bildern und Dateien. Die Nachrichten der anderen
          bleiben stehen. Das lässt sich <strong className="text-fg">nicht rückgängig machen</strong>.
        </ConfirmDialog>
      )}

      <h3 className="mt-8 mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Lokaler Verlauf</h3>
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-danger/30 bg-danger/[0.06] p-4">
        <Database size={22} className="shrink-0 text-danger" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Verlauf auf diesem Gerät löschen</div>
          <div className="text-sm text-muted">
            Entfernt alle gespeicherten Nachrichten und Anhänge dieses Accounts von diesem Gerät. Was älter als 7 Tage ist, ist danach weg – genau wie schon abgeholte Bilder und Dateien.
          </div>
        </div>
        <button
          disabled={isDemoMode() || !me}
          onClick={() => setConfirm(true)}
          className="flex items-center gap-2 rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white transition-all hover:brightness-110 disabled:opacity-40"
        >
          <Trash2 size={16} /> Löschen
        </button>
      </div>
      {confirm && me && (
        <ConfirmDialog
          title="Lokalen Verlauf löschen"
          confirmLabel="Endgültig löschen"
          onConfirm={async () => {
            await clearHistory(me.id)
            await clearAttachmentCopies()
            location.reload()
          }}
          onClose={() => setConfirm(false)}
        >
          Alle Nachrichten und Anhänge auf diesem Gerät werden gelöscht. Nachrichten der letzten 7 Tage lädt Lumen danach neu vom Server, alles
          Ältere und schon abgeholte Bilder und Dateien sind <strong className="text-fg">unwiderruflich weg</strong>.
        </ConfirmDialog>
      )}
    </>
  )
}

const mod = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Strg'
const SHORTCUTS: [string, [string, string[]][]][] = [
  [
    'Navigation',
    [
      ['Schnellwechsel öffnen', [mod, 'K']],
      ['Im Kanal suchen', [mod, 'F']],
      ['Zurück / vor im Besuchsverlauf', ['Alt', '←', '→']],
      ['Kanal wechseln', ['Alt', '↑', '↓']],
      ['Server wechseln', [mod, 'Alt', '↑', '↓']],
      ['Nächster ungelesener Kanal', ['Alt', 'U']],
      ['Vorheriger / nächster ungelesener Kanal', ['Alt', 'Shift', '↑', '↓']],
      ['Vorheriger / nächster Kanal mit Erwähnung', ['Strg', 'Alt', 'Shift', '↑', '↓']],
      ['Favoriten', ['Alt', 'P']],
      ['Entwürfe', ['Alt', 'J']],
      ['Offene Aufgaben', ['Alt', 'T']],
      ['Lesemodus', ['Alt', 'L']],
      ['Fokussierten Eintrag in einer Liste verschieben', ['Alt', 'Shift', '↑', '↓']],
      ['Spalte verschieben (Griff oben fokussiert)', ['Alt', 'Shift', '←', '→']],
      ['Angeheftete Nachrichten', [mod, 'P']],
      ['Erwähnungen', [mod, 'I']],
      ['Mitgliederliste an/aus', [mod, 'U']],
      ['Zoom größer / kleiner / 100 % (Desktop-App)', [mod, '+', '−', '0']],
      ['Zur ersten ungelesenen Nachricht', ['Shift', 'Bild↑']],
      ['Chat als gelesen markieren', ['Esc']],
      ['Ganzen Server als gelesen markieren', ['Shift', 'Esc']],
      ['Eingehenden Anruf annehmen', [mod, 'Enter']],
      ['Mikrofon an/aus', [mod, 'Shift', 'M']],
      ['Ton an/aus', [mod, 'Shift', 'D']],
      ['Diese Liste', [mod, '/']],
      ['Einstellungen schließen / Dialog schließen', ['Esc']],
    ],
  ],
  [
    'Nachrichten mit der Tastatur',
    [
      ['Aus dem Nachrichtenfeld zu den Nachrichten', ['Shift', 'Tab']],
      ['Vorherige / nächste Nachricht', ['↑', '↓']],
      ['Seitenweise / erste / letzte Nachricht', ['Bild↑', 'Bild↓', 'Pos1', 'Ende']],
      ['Antworten / Bearbeiten', ['R', 'E']],
      ['Reaktion hinzufügen', ['+']],
      ['Anheften / Thread / Weiterleiten', ['P', 'T', 'F']],
      ['Text kopieren / Merken', ['C', 'S']],
      ['Löschen (Shift: ohne Nachfrage)', ['Rück']],
      ['Ab hier als ungelesen markieren', ['Alt', 'Enter']],
      ['Zurück ins Nachrichtenfeld', ['Esc']],
    ],
  ],
  [
    'Andocken und Fenster',
    [
      ['Offenen Chat oder Thread andocken (oben, unten, links, rechts)', [mod, 'Shift', '↑', '↓', '←', '→']],
      ['Offenen Chat oder Thread als Fenster lösen', [mod, 'Shift', 'Enter']],
      ['Angedocktes Feld umdocken oder lösen', ['Titelleiste ziehen']],
      ['Andock-Fläche größer / kleiner (Rand fokussiert)', ['←', '→', '↑', '↓']],
      ['Andock-Fläche auf Standardgröße', ['Doppelklick']],
      ['Reiter schließen', ['Mittlere Maustaste']],
      ['Gespeichertes Andock-Layout laden', [mod, 'Shift', '1 … 9']],
      ['Alles Angedockte kurz ausblenden / zurückholen', [mod, 'Shift', '0']],
      ['Nächstes Fenster nach vorn', [mod, '^']],
      ['Zuletzt geschlossenes Fenster/Feld zurückholen', [mod, 'Shift', 'T']],
      ['Fenster einrasten: Hälfte, Viertel, maximiert, zurück (Fenster fokussiert)', [mod, 'Alt', '←', '→', '↑', '↓']],
      ['Fenster an Bildschirmrand / -ecke ziehen', ['Hälfte / Viertel / oben maximiert']],
      ['Fenster auf Standardgröße', ['Doppelklick auf Größen-Ecke']],
      ['Kanal, Thread, Person, Link als Fenster öffnen', ['Mittlere Maustaste']],
      ['Kanal, Thread, Person, Link andocken', ['In die Mitte ziehen']],
      ['Ziehen abbrechen', ['Esc']],
    ],
  ],
  [
    'Nachrichten',
    [
      ['Einfach lostippen (nichts ausgewählt) = ins Nachrichtenfeld', ['A … Z']],
      ['Senden', ['Enter']],
      ['Neue Zeile', ['Shift', 'Enter']],
      ['Letzte eigene Nachricht bearbeiten', ['↑']],
      ['Antwort abbrechen', ['Esc']],
      ['Emoji per Kürzel', [':', 'name']],
      ['Auf die letzte Nachricht reagieren', ['+:name:', '+😂']],
      ['Eigene letzte Nachricht verbessern', ['s/alt/neu']],
      ['Jemanden erwähnen', ['@', 'name']],
      ['Auf einen Kanal verweisen', ['#', 'name']],
      ['Datei einfügen', [mod, 'V']],
      ['Datei hochladen', [mod, 'Shift', 'U']],
      ['Ab dieser Nachricht ungelesen', ['Alt', 'Klick']],
      ['Befehle (/shrug, /me, /msg, /nick, /zeit, /würfel …)', ['/']],
      ['Auswahl fett', [mod, 'B']],
      ['Auswahl kursiv (ohne Auswahl: Erwähnungen)', [mod, 'I']],
      ['Auswahl unterstrichen (ohne Auswahl: Mitgliederliste)', [mod, 'U']],
      ['Auswahl durchgestrichen', [mod, 'Shift', 'X']],
      ['Auswahl als Code (ohne Auswahl: Emojis)', [mod, 'E']],
      ['Sticker', [mod, 'S']],
      ['Auswahl verbergen', [mod, 'Shift', 'S']],
      ['Koordinate teilen', ['XYZ', '80 64 -30']],
    ],
  ],
  [
    'Bilder',
    [
      ['Vorheriges / nächstes Bild', ['←', '→']],
      ['Bildansicht schließen', ['Esc']],
    ],
  ],
]

export function ShortcutsPage() {
  return (
    <>
      <Title>Tastenkürzel</Title>
      <div className="space-y-6">
        {SHORTCUTS.map(([group, items]) => (
          <section key={group}>
            <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">{group}</h3>
            <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-2/50">
              {items.map(([label, keys]) => (
                <div key={label} className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <span className="text-sm">{label}</span>
                  <span className="flex shrink-0 items-center gap-1">
                    {keys.map((k, i) => (
                      <span key={i} className="lm-kbd">
                        {k}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  )
}
