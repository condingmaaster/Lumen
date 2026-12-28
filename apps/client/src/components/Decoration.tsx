// Avatar decorations: Lumen's own animated SVG frames. Drawn in a 120 × 120 box around the avatar
// (the avatar is the circle r=50 at 50,50), so the frame sticks out 10 % on every side like Discord's.
// Animation is CSS (cosmetics.css): looping in the profile, on hover in lists, still with motion off or the saver on.

import { useId } from 'react'
import type { ReactNode } from 'react'
import './cosmetics.css'

/** Points on a circle around the avatar centre. */
const around = (n: number, r: number, offset = -90) =>
  Array.from({ length: n }, (_, i) => {
    const a = ((offset + (360 / n) * i) * Math.PI) / 180
    return { x: 50 + r * Math.cos(a), y: 50 + r * Math.sin(a), deg: offset + (360 / n) * i + 90, i }
  })

/** A pixel-art shape from a row pattern ('#' = filled), centred on x/y. */
function Pixels({ rows, x, y, px, fill }: { rows: string[]; x: number; y: number; px: number; fill: string }) {
  const w = rows[0].length * px
  const h = rows.length * px
  return (
    <g transform={`translate(${x - w / 2} ${y - h / 2})`}>
      {rows.flatMap((row, r) => [...row].map((c, col) => (c === '#' ? <rect key={`${r}-${col}`} x={col * px} y={r * px} width={px + 0.05} height={px + 0.05} fill={fill} /> : null)))}
    </g>
  )
}

/** Invisible circle that centres a rotating group's box on the avatar (transform-box: fill-box). */
const Hub = () => <circle cx="50" cy="50" r="62" fill="none" />

const HEART = ['.##.##.', '#######', '#######', '.#####.', '..###..', '...#...']
const CREEPER = ['########', '#..##..#', '#..##..#', '###..###', '##....##', '##.##.##']

function Blossom({ x, y, r, fill, center }: { x: number; y: number; r: number; fill: string; center: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {[0, 72, 144, 216, 288].map((a) => (
        <ellipse key={a} cx={0} cy={-r} rx={r * 0.62} ry={r} fill={fill} transform={`rotate(${a})`} />
      ))}
      <circle r={r * 0.45} fill={center} />
    </g>
  )
}

function Sparkle({ x, y, s, fill, className = 'cz-twinkle', delay = 0 }: { x: number; y: number; s: number; fill: string; className?: string; delay?: number }) {
  return (
    <path
      className={className}
      style={{ animationDelay: `${delay}s` }}
      d={`M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`}
      fill={fill}
    />
  )
}

function design(id: string, u: string): ReactNode {
  const g = (n: string) => `${u}-${n}`
  const url = (n: string) => `url(#${g(n)})`
  switch (id) {
    case 'nebula':
      return (
        <>
          <defs>
            <linearGradient id={g('a')} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#c084fc" />
              <stop offset="0.5" stopColor="#f472b6" />
              <stop offset="1" stopColor="#38bdf8" />
            </linearGradient>
          </defs>
          <circle cx="50" cy="50" r="53" fill="none" stroke={url('a')} strokeWidth="4" opacity="0.9" />
          <g className="cz-spin">
            <circle cx="50" cy="50" r="57" fill="none" stroke={url('a')} strokeWidth="2.5" strokeDasharray="60 120" strokeLinecap="round" />
          </g>
          <g className="cz-spin-rev">
            <circle cx="50" cy="50" r="57" fill="none" stroke="#f0abfc" strokeWidth="1.5" strokeDasharray="20 160" strokeLinecap="round" opacity="0.8" />
          </g>
          <Sparkle x={92} y={14} s={6} fill="#fde68a" />
          <Sparkle x={8} y={88} s={4.5} fill="#e9d5ff" delay={0.8} />
          <Sparkle x={100} y={70} s={3.5} fill="#bae6fd" delay={1.6} />
        </>
      )
    case 'goldkrone':
      return (
        <>
          <defs>
            <linearGradient id={g('a')} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff3b0" />
              <stop offset="0.5" stopColor="#f5b301" />
              <stop offset="1" stopColor="#a86b00" />
            </linearGradient>
          </defs>
          <circle cx="50" cy="50" r="53" fill="none" stroke={url('a')} strokeWidth="4" />
          <circle cx="50" cy="50" r="56.5" fill="none" stroke="#f5b301" strokeWidth="1" opacity="0.6" />
          <g className="cz-bob">
            <path d="M28 6 L34 -6 L42 4 L50 -9 L58 4 L66 -6 L72 6 Q50 12 28 6Z" fill={url('a')} stroke="#7a4b00" strokeWidth="1.2" strokeLinejoin="round" />
            <circle cx="50" cy="1" r="2.6" fill="#ef4444" />
            <circle cx="38" cy="4" r="1.8" fill="#38bdf8" />
            <circle cx="62" cy="4" r="1.8" fill="#22c55e" />
          </g>
          <Sparkle x={80} y={0} s={5} fill="#fff7cc" />
          <Sparkle x={18} y={2} s={3.5} fill="#fff7cc" delay={1.1} />
        </>
      )
    case 'flammen':
      return (
        <>
          <defs>
            <linearGradient id={g('a')} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0" stopColor="#dc2626" />
              <stop offset="0.55" stopColor="#f97316" />
              <stop offset="1" stopColor="#fde047" />
            </linearGradient>
          </defs>
          <circle cx="50" cy="50" r="52.5" fill="none" stroke="#f97316" strokeWidth="3" />
          {around(14, 54, 0).map((p) => {
            // Flames lick upwards from the whole ring, tallest at the bottom.
            const h = 9 + 7 * Math.max(0, Math.sin(((p.deg - 90) * Math.PI) / 180))
            return (
              <g key={p.i} transform={`translate(${p.x} ${p.y}) rotate(${p.deg})`}>
                <path
                  className="cz-flicker"
                  style={{ animationDelay: `${(p.i % 5) * 0.17}s` }}
                  d={`M-4 2 Q-5 ${-h * 0.5} 0 ${-h} Q5 ${-h * 0.5} 4 2 Z`}
                  fill={url('a')}
                />
              </g>
            )
          })}
        </>
      )
    case 'frost':
      return (
        <>
          <circle cx="50" cy="50" r="53" fill="none" stroke="#bae6fd" strokeWidth="3.5" opacity="0.9" />
          <circle cx="50" cy="50" r="56" fill="none" stroke="#e0f2fe" strokeWidth="1" strokeDasharray="2 5" />
          {around(6, 55).map((p) => (
            <g key={p.i} transform={`translate(${p.x} ${p.y}) rotate(${p.deg})`}>
              <g className="cz-twinkle" style={{ animationDelay: `${p.i * 0.4}s` }}>
                {[0, 60, 120].map((a) => (
                  <g key={a} transform={`rotate(${a})`} stroke="#f0f9ff" strokeWidth="1.4" strokeLinecap="round">
                    <line x1="0" y1="-6.5" x2="0" y2="6.5" />
                    <line x1="0" y1="-4" x2="-2" y2="-6" />
                    <line x1="0" y1="-4" x2="2" y2="-6" />
                    <line x1="0" y1="4" x2="-2" y2="6" />
                    <line x1="0" y1="4" x2="2" y2="6" />
                  </g>
                ))}
              </g>
            </g>
          ))}
        </>
      )
    case 'kirschblueten':
      return (
        <>
          <circle cx="50" cy="50" r="53" fill="none" stroke="#7c4a3a" strokeWidth="2.5" strokeDasharray="40 12 25 18" strokeLinecap="round" />
          <g className="cz-sway">
            <Hub />
            {around(5, 54, -120).map((p) => (
              <Blossom key={p.i} x={p.x} y={p.y} r={p.i % 2 ? 4.5 : 6} fill={p.i % 2 ? '#fbcfe8' : '#f9a8d4'} center="#fde68a" />
            ))}
          </g>
          <g className="cz-fall">
            <ellipse cx="96" cy="30" rx="2.4" ry="1.4" fill="#fbcfe8" />
            <ellipse cx="6" cy="64" rx="2" ry="1.2" fill="#f9a8d4" />
          </g>
        </>
      )
    case 'pixelherzen':
      return (
        <>
          <circle cx="50" cy="50" r="53" fill="none" stroke="#fb7185" strokeWidth="2.5" strokeDasharray="3 3" />
          {around(6, 55, -60).map((p) => (
            <g key={p.i} className="cz-pulse" style={{ animationDelay: `${p.i * 0.25}s` }}>
              <Pixels rows={HEART} x={p.x} y={p.y} px={p.i % 2 ? 1.6 : 2} fill={p.i % 3 ? '#f43f5e' : '#fb7185'} />
            </g>
          ))}
        </>
      )
    case 'creeper':
      return (
        <>
          {around(28, 54).map((p) => (
            <rect
              key={p.i}
              x={p.x - 3.2}
              y={p.y - 3.2}
              width="6.4"
              height="6.4"
              transform={`rotate(${p.deg} ${p.x} ${p.y})`}
              fill={['#3f9b2b', '#5fbf3a', '#2f7d20', '#78d64b'][p.i % 4]}
            />
          ))}
          <g className="cz-bob">
            <rect x="80" y="80" width="22" height="22" rx="1" fill="#5fbf3a" stroke="#1f5a14" strokeWidth="1" />
            <Pixels rows={CREEPER} x={91} y={92} px={2.4} fill="#0d2608" />
          </g>
        </>
      )
    case 'enderaugen':
      return (
        <>
          <circle cx="50" cy="50" r="53" fill="none" stroke="#3b0764" strokeWidth="4.5" />
          <circle cx="50" cy="50" r="53" fill="none" stroke="#a855f7" strokeWidth="1" opacity="0.7" />
          <g className="cz-spin-slow">
            <Hub />
            {around(3, 55).map((p) => (
              <g key={p.i}>
                <circle cx={p.x} cy={p.y} r="6" fill="#0f766e" stroke="#042f2e" strokeWidth="1" />
                <circle cx={p.x} cy={p.y} r="3.6" fill="#2dd4bf" />
                <ellipse cx={p.x} cy={p.y} rx="1.1" ry="2.6" fill="#022c22" />
              </g>
            ))}
          </g>
          {around(8, 60, -70).map((p) => (
            <rect key={p.i} className="cz-twinkle" style={{ animationDelay: `${p.i * 0.3}s` }} x={p.x - 1} y={p.y - 1} width="2" height="2" fill="#d8b4fe" />
          ))}
        </>
      )
    case 'sternenstaub':
      return (
        <>
          <circle cx="50" cy="50" r="53" fill="none" stroke="#fef3c7" strokeWidth="1" opacity="0.5" />
          <g className="cz-spin-slow">
            <Hub />
            {around(18, 55).map((p) => (
              <circle key={p.i} className="cz-twinkle" style={{ animationDelay: `${(p.i % 6) * 0.35}s` }} cx={p.x} cy={p.y} r={p.i % 3 ? 1.1 : 1.9} fill={p.i % 4 ? '#fef9c3' : '#fcd34d'} />
            ))}
          </g>
          <Sparkle x={94} y={20} s={6} fill="#fde68a" />
          <Sparkle x={4} y={36} s={4} fill="#fef3c7" delay={0.6} />
          <Sparkle x={70} y={104} s={4.5} fill="#fde68a" delay={1.3} />
        </>
      )
    case 'neonpuls':
      return (
        <>
          <circle className="cz-glow" cx="50" cy="50" r="53" fill="none" stroke="#f0abfc" strokeWidth="3" />
          <circle className="cz-glow cz-glow-2" cx="50" cy="50" r="57" fill="none" stroke="#67e8f9" strokeWidth="2" />
        </>
      )
    case 'diamant':
      return (
        <>
          <defs>
            <linearGradient id={g('a')} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ecfeff" />
              <stop offset="0.5" stopColor="#5eead4" />
              <stop offset="1" stopColor="#0891b2" />
            </linearGradient>
          </defs>
          {around(16, 54).map((p) => (
            <path key={p.i} d={`M${p.x} ${p.y - 4} l3 4 -3 4 -3 -4z`} transform={`rotate(${p.deg} ${p.x} ${p.y})`} fill={url('a')} stroke="#155e75" strokeWidth="0.5" />
          ))}
          <g className="cz-bob">
            <path d="M40 -2 h20 l6 7 -16 16 -16 -16z" fill={url('a')} stroke="#0e7490" strokeWidth="1" strokeLinejoin="round" />
            <path d="M40 -2 l4 7 h12 l4 -7 M34 5 h32 M44 5 l6 16 6 -16" fill="none" stroke="#0e7490" strokeWidth="0.7" />
          </g>
          <circle className="cz-shine" cx="50" cy="50" r="54" fill="none" stroke="#ffffff" strokeWidth="3" strokeDasharray="14 326" strokeLinecap="round" />
        </>
      )
    case 'regenbogen':
      return (
        <>
          <defs>
            <linearGradient id={g('a')} x1="0" y1="0" x2="1" y2="1">
              {['#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#a855f7'].map((c, i) => (
                <stop key={c} offset={i / 5} stopColor={c} />
              ))}
            </linearGradient>
          </defs>
          <g className="cz-hue">
            <circle cx="50" cy="50" r="53.5" fill="none" stroke={url('a')} strokeWidth="5" />
          </g>
          <Sparkle x={90} y={10} s={5} fill="#ffffff" />
          <Sparkle x={10} y={92} s={4} fill="#ffffff" delay={1} />
        </>
      )
  }
  return null
}

/**
 * The frame around an avatar of `size` px. `anim`: 'loop' (profile cards), 'hover' (lists: plays while
 * the row under the pointer is hovered). Unknown ids render nothing.
 */
export function AvatarDecoration({ id, anim = 'hover' }: { id: string; anim?: 'loop' | 'hover' }) {
  const u = useId().replace(/:/g, '')
  const body = design(id, u)
  if (!body) return null
  return (
    <svg className="cz-deco" data-anim={anim} data-deco={id} viewBox="-10 -10 120 120" aria-hidden>
      {body}
    </svg>
  )
}
