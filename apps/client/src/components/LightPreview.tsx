// Live keyboard picture for the "Licht" page: one rounded key per lamp, drawn from the lamp
// positions the device reports, in the colours Lumen is rendering right now. Doubles as the
// per-key paint editor (click/drag). Saver mode and reduced motion slow the preview down (the
// keyboard itself is not affected).

import { useEffect, useRef } from 'react'
import { useReducedMotion } from '../lib/motion'
import type { RgbDevice } from '../lib/rgb/bridge'
import { latestFrame, holdPreviewLoop } from '../lib/rgb/engine'
import { keyLabel, layoutOf } from '../lib/rgb/layout'
import type { Lamp } from '../lib/rgb/layout'
import { useSaverOn } from '../lib/saver'

const PAD = 9000 // µm around the keys

export function LightPreview({ device, onPaint }: { device: RgbDevice; onPaint?: (lamp: Lamp) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reduced = useReducedMotion()
  const saver = useSaverOn()
  const slow = reduced || saver
  const paintRef = useRef(onPaint)
  useEffect(() => {
    paintRef.current = onPaint
  })

  useEffect(() => holdPreviewLoop(), [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const layout = layoutOf(device)
    const W = layout.width + 2 * PAD
    const H = layout.height + 2 * PAD
    let raf = 0
    let last = 0
    let scale = 1
    const resize = () => {
      const dpr = devicePixelRatio || 1
      const w = canvas.clientWidth
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(((w * H) / W) * dpr)
      scale = canvas.width / W
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      if (now - last < (slow ? 500 : 30)) return
      last = now
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const frame = latestFrame.get(device.id)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#0d0b14'
      ctx.beginPath()
      ctx.roundRect(0, 0, canvas.width, canvas.height, 14 * scale * 1000)
      ctx.fill()
      const fontPx = Math.max(7, layout.pitch * scale * 0.26)
      ctx.font = `600 ${fontPx}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const { lamp, w, h } of layout.rects) {
        const i = lamp.index * 3
        const r = frame?.[i] ?? 40
        const g = frame?.[i + 1] ?? 40
        const b = frame?.[i + 2] ?? 48
        const x = (lamp.x + PAD - w / 2) * scale
        const y = (lamp.y + PAD - h / 2) * scale
        // Dark key cap with the lamp's light glowing through.
        ctx.fillStyle = '#1a1724'
        ctx.beginPath()
        ctx.roundRect(x, y, w * scale, h * scale, 2600 * scale)
        ctx.fill()
        ctx.fillStyle = `rgb(${r},${g},${b})`
        ctx.globalAlpha = 0.18 + 0.82 * (Math.max(r, g, b) / 255)
        ctx.beginPath()
        ctx.roundRect(x + 1, y + 1, w * scale - 2, h * scale - 2, 2400 * scale)
        ctx.fill()
        ctx.globalAlpha = 1
        const label = lamp.key ? keyLabel(lamp.key) : ''
        if (label && w * scale > fontPx * 1.2) {
          const lum = r * 0.3 + g * 0.59 + b * 0.11
          ctx.fillStyle = lum > 150 ? 'rgba(0,0,0,.7)' : 'rgba(255,255,255,.75)'
          ctx.fillText(label, x + (w * scale) / 2, y + (h * scale) / 2, w * scale - 4)
        }
      }
    }
    raf = requestAnimationFrame(draw)

    // Painting: pointer down + drag over keys.
    let painting = false
    const hit = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      const px = ((e.clientX - rect.left) / rect.width) * W - PAD
      const py = ((e.clientY - rect.top) / rect.height) * H - PAD
      return layout.rects.find(({ lamp, w, h }) => Math.abs(px - lamp.x) <= w / 2 && Math.abs(py - lamp.y) <= h / 2)?.lamp
    }
    const down = (e: PointerEvent) => {
      if (!paintRef.current) return
      painting = true
      canvas.setPointerCapture(e.pointerId)
      const l = hit(e)
      if (l) paintRef.current(l)
    }
    const move = (e: PointerEvent) => {
      if (!painting || !paintRef.current) return
      const l = hit(e)
      if (l) paintRef.current(l)
    }
    const up = () => (painting = false)
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
    }
  }, [device, slow])

  return (
    <canvas
      ref={canvasRef}
      className={`block w-full touch-none rounded-xl border border-line ${onPaint ? 'cursor-crosshair' : ''}`}
      role="img"
      aria-label={`Vorschau: ${device.name}`}
    />
  )
}
