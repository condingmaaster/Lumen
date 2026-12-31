import { useEffect, useRef } from 'react'
import { frameLoop } from '../../lib/fxSleep'
import { reducedMotion } from '../../lib/motion'
import { useSaverOn } from '../../lib/saver'

/** The design's bar shape: gives every bar its own character on top of the live level. */
const shapeOf = (bars: number) =>
  Array.from({ length: bars }, (_, i) =>
    0.25 + 0.75 * Math.min(1, Math.abs(Math.sin(i * 0.88) * Math.cos(i * 0.17) * Math.sin(i * 0.053 + 0.3)) + Math.sin(i * 3.86) ** 2 * 0.15),
  )
// Same colour split as the design's dock wave (47 / 59 of 78 bars).
const barColor = (i: number, bars: number) =>
  i < bars * 0.6 ? 'var(--lm-accent)' : i < bars * 0.76 ? '#dfbaff' : 'var(--lm-accent-2)'

/**
 * Live voice waveform: `read()` (0..1) is sampled every 45 ms and scrolls in from the right. The power
 * saver drops it (and its render loop); the tile's speaking ring still shows who is talking.
 */
export function VoiceWave(props: { read: () => number; bars?: number; className?: string }) {
  return useSaverOn() ? null : <LiveWave {...props} />
}

function LiveWave({ read, bars = 78, className }: { read: () => number; bars?: number; className?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const readRef = useRef(read)
  useEffect(() => {
    readRef.current = read
  })
  const shape = useRef(shapeOf(bars)).current
  useEffect(() => {
    const rects = ref.current ? [...ref.current.querySelectorAll('rect')] : []
    const history = new Array<number>(bars).fill(0)
    let smooth = 0
    // Holds still while Lumen is in the background (not when merely idle: in a call nobody touches anything).
    return frameLoop(() => {
      const level = readRef.current()
      // Fast attack, slower release, like a real meter.
      smooth = level > smooth ? smooth + (level - smooth) * 0.7 : smooth + (level - smooth) * 0.25
      history.shift()
      history.push(smooth)
      for (let i = 0; i < bars; i++) {
        const h = 2 + history[i] * shape[i] * 44
        rects[i].setAttribute('y', String(24 - h / 2))
        rects[i].setAttribute('height', String(h))
      }
    }, 22, true)
  }, [bars, shape])
  return (
    <svg ref={ref} className={className} viewBox={`0 0 ${bars * 3.6 - 1.5} 48`} preserveAspectRatio="none" aria-hidden>
      {shape.map((_, i) => (
        <rect key={i} x={i * 3.6} y={23} width={2.1} height={2} rx={1} fill={barColor(i, bars)} />
      ))}
    </svg>
  )
}

/**
 * D3: a soft halo behind a tile's avatar that swells and settles with the speaker's level, so the
 * speaking state breathes in and out instead of switching hard. Only reads the existing level; off
 * in the power saver and with motion off (the speaking ring alone remains).
 */
export function SpeakHalo({ read }: { read: () => number }) {
  const saver = useSaverOn()
  return saver || reducedMotion() ? null : <LiveHalo read={read} />
}

function LiveHalo({ read }: { read: () => number }) {
  const ref = useRef<HTMLDivElement>(null)
  const readRef = useRef(read)
  useEffect(() => {
    readRef.current = read
  })
  useEffect(() => {
    let smooth = 0
    let shown = ''
    // Holds still while Lumen is in the background, hidden then (stage.css) so it never hangs lit.
    return frameLoop(() => {
      const level = Math.min(1, readRef.current() * 1.6)
      smooth = level > smooth ? smooth + (level - smooth) * 0.45 : smooth + (level - smooth) * 0.08
      // Nobody talking: the value stays put, so no style work at all.
      const next = smooth.toFixed(2)
      if (next === shown) return
      shown = next
      ref.current?.style.setProperty('--lm-lv', next)
    }, 30, true)
  }, [])
  return <div ref={ref} className="lm-halo" aria-hidden />
}
