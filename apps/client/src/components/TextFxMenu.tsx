import { TEXT_FX } from '../lib/textfx'
import { TextFxRun } from './TextFx'

/** Effect list for the composer: each entry previews itself; picking wraps the selection in "{effect:…}". */
export function TextFxMenu({ onPick }: { onPick: (id: string) => void }) {
  return (
    <div className="w-64 rounded-card border border-line bg-elevated p-1.5 shadow-card">
      <div className="px-2 pt-1 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">Texteffekte</div>
      <div className="grid max-h-80 grid-cols-2 gap-1 overflow-y-auto">
        {TEXT_FX.map((fx) => (
          <button
            key={fx.id}
            type="button"
            onClick={() => onPick(fx.id)}
            title={`${fx.hint} – {${fx.id}:Text}`}
            className="truncate rounded-lg px-2 py-2 text-left text-sm hover:bg-surface-2"
          >
            <TextFxRun fx={fx.id === 'gross' ? { ...fx, id: 'gluehen' } : fx} text={fx.name}>
              {fx.name}
            </TextFxRun>
          </button>
        ))}
      </div>
      <p className="px-2 pt-1.5 pb-1 text-[11px] text-faint">Text markieren und Effekt wählen, oder tippen: {'{welle:Hallo}'}</p>
    </div>
  )
}
