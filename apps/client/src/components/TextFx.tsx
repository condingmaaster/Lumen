import type { CSSProperties, ReactNode } from 'react'
import type { TextFx } from '../lib/textfx'
import './textfx.css'

/** One "{effect:text}" run. Letter effects get a span per letter with a staggered delay; the others style the whole run. */
export function TextFxRun({ fx, text, children }: { fx: TextFx; text: string; children: ReactNode }) {
  if (fx.letters)
    return (
      <span className={`lm-tfx lm-tfx-${fx.id}`} aria-label={text} style={{ '--n': [...text].length } as CSSProperties}>
        {[...text].map((ch, i) => (
          <span key={i} aria-hidden="true" style={{ '--i': i } as CSSProperties}>
            {ch === ' ' ? ' ' : ch}
          </span>
        ))}
      </span>
    )
  return (
    <span className={`lm-tfx lm-tfx-${fx.id}`} data-text={text} style={fx.id === 'tippen' ? ({ '--n': [...text].length } as CSSProperties) : undefined}>
      {children}
    </span>
  )
}
