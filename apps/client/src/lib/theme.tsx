import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { load, save } from './storage'

export const THEMES = [
  { id: 'nebula', name: 'Nebula', hint: 'Standard – Nachtviolett mit Gold und Glas' },
  { id: 'glass-dark', name: 'Glass Dark', hint: 'Clean Dark mit Glas-Effekten' },
  { id: 'clean-dark', name: 'Clean Dark', hint: 'Flach, scharf, ohne Blur' },
  { id: 'modern-glass', name: 'Modern Glass', hint: 'Luftig, bunte Verläufe' },
  { id: 'minecraft', name: 'Minecraft', hint: 'Blockig, Pixel-Akzente' },
  { id: 'neon', name: 'Neon', hint: 'Leuchtende Gamer-Akzente' },
] as const

export type ThemeId = (typeof THEMES)[number]['id']
export type ModePref = 'system' | 'dark' | 'light'

interface ThemeApi {
  theme: ThemeId
  mode: ModePref
  setTheme: (t: ThemeId) => void
  setMode: (m: ModePref) => void
}

const Ctx = createContext<ThemeApi | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeId>(() => {
    // Glass Dark used to be the default and was saved for everyone: move them to Nebula once.
    if (!load('lumen.nebula', false)) {
      save('lumen.nebula', true)
      if (load('lumen.theme', 'glass-dark') === 'glass-dark') return 'nebula'
    }
    return load('lumen.theme', 'nebula')
  })
  const [mode, setMode] = useState<ModePref>(() => load('lumen.mode', 'system'))
  const [systemLight, setSystemLight] = useState(() => matchMedia('(prefers-color-scheme: light)').matches)

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: light)')
    const on = () => setSystemLight(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.dataset.mode = mode === 'system' ? (systemLight ? 'light' : 'dark') : mode
    save('lumen.theme', theme)
    save('lumen.mode', mode)
  }, [theme, mode, systemLight])

  const value = useMemo(() => ({ theme, mode, setTheme, setMode }), [theme, mode])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useTheme(): ThemeApi {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useTheme outside ThemeProvider')
  return ctx
}
