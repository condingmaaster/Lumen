// Fractal mist textures from the Nebula Float design (its `texture()`), generated once per session
// on idle time and cached as data URLs. Only transforms and opacity animate afterwards.

import { useEffect, useState } from 'react'
import { useReducedMotion } from '../lib/motion'
import { useSaverOn } from '../lib/saver'

const W = 240
const H = 144
const TONES = [
  [138, 85, 231],
  [211, 112, 202],
  [189, 149, 255],
]

let seed = 5959
const rand = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}

function texture(id: number): string | null {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const img = ctx.createImageData(W, H)
  const px = img.data
  const a = Float32Array.from({ length: 65536 }, rand)
  const noise = (x: number, y: number) => {
    const u = Math.floor(x)
    const v = Math.floor(y)
    let t = x - u
    let s = y - v
    t *= t * (3 - 2 * t)
    s *= s * (3 - 2 * s)
    const i = (u & 255) + 256 * (v & 255)
    return (a[i] * (1 - t) + a[(i + 1) & 65535] * t) * (1 - s) + (a[(i + 256) & 65535] * (1 - t) + a[(i + 257) & 65535] * t) * s
  }
  const tone = TONES[id]
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const X = x / W
      const Y = y / H
      let u = X * 6 + 8
      let v = Y * 4.2 + 12
      const dx = noise(u * 0.7, v * 0.7)
      const dy = noise(u * 0.53 + 8, v * 0.68 + 1)
      u += dx * 1.6
      v += dy * 1.3
      let f = 0
      let weight = 0.53
      for (let i = 0; i < 6; i++) {
        f += weight * noise(u, v)
        u = u * 2.08 + 4
        v = v * 2.04 + 13
        weight *= 0.5
      }
      const mask = Math.max(0, 1 - ((X - 0.5) * 2) ** 2 - ((Y - 0.55 + Math.sin(7 * X + id) * 0.07) * 2.1) ** 2)
      const density = Math.min(1, Math.max(0, (f - 0.26) * 1.8))
      const k = (x + y * W) * 4
      for (let i = 0; i < 3; i++) px[k + i] = tone[i] * (0.54 + 0.64 * density) + rand() * 3
      px[k + 3] = 255 * Math.pow(mask, 0.9) * density * density * 1.35
    }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL()
}

const cache: string[] = []
let pending: Promise<string[]> | null = null
const idle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 850 }) : setTimeout(fn, 120))

/** The two profile mist layers (west, east); one texture per idle slot. */
function loadMist(): Promise<string[]> {
  if (cache.length >= 2) return Promise.resolve(cache)
  pending ??= new Promise((resolve) => {
    const step = () => {
      const url = texture(cache.length)
      if (!url) return resolve([])
      cache.push(url)
      if (cache.length < 2) idle(step)
      else resolve(cache)
    }
    idle(step)
  })
  return pending
}

/**
 * Mist texture URLs under the Nebula theme (null while generating, when motion is reduced or the power
 * saver is on; generated again when either goes off).
 */
export function useMist(): string[] | null {
  const still = useReducedMotion()
  const saver = useSaverOn()
  const wants = document.documentElement.dataset.theme === 'nebula' && !still && !saver
  const [urls, setUrls] = useState<string[] | null>(() => (cache.length >= 2 ? cache : null))
  useEffect(() => {
    if (urls || !wants) return
    let live = true
    void loadMist().then((u) => live && u.length >= 2 && setUrls(u))
    return () => {
      live = false
    }
  }, [urls, wants])
  return wants ? urls : null
}
