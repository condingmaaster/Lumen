// Dev-only lab for profile effects: http://127.0.0.1:5173/fxlab.html?id=<effect>&group=<group>
// Shows one or all effects on profile-card-sized boxes with a frame-time readout. Not in the build
// (vite only builds index.html).

import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import './index.css'
import './components/cosmetics.css'
import { ProfileEffect } from './components/ProfileEffect'
import { EFFECTS } from './lib/cosmetics'

function Fps() {
  const [ms, setMs] = useState(0)
  useEffect(() => {
    let last = performance.now()
    let acc = 0
    let n = 0
    let raf = 0
    const tick = (now: number) => {
      acc += now - last
      last = now
      if (++n === 30) {
        setMs(acc / n)
        acc = 0
        n = 0
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <div style={{ position: 'fixed', top: 8, right: 8, font: '12px monospace' }}>{ms.toFixed(1)} ms/frame</div>
}

function Card({ id, label }: { id: string; label: string }) {
  return (
    <div className="pf-card" style={{ position: 'relative', width: 300, height: 420, borderRadius: 16, overflow: 'hidden', background: 'linear-gradient(160deg,#3b1d6e,#140c26)' }}>
      <ProfileEffect id={id} />
      <div style={{ height: 96, background: 'linear-gradient(135deg,#7c3aed,#db2777)' }} />
      <div style={{ padding: 16 }}>
        <div style={{ width: 76, height: 76, borderRadius: '50%', background: '#a78bfa', marginTop: -50, border: '6px solid #140c26' }} />
        <div style={{ fontWeight: 700, fontSize: 20, marginTop: 8 }}>{label}</div>
        <div style={{ opacity: 0.7, fontSize: 13 }}>@{id}</div>
        <p style={{ fontSize: 13, opacity: 0.85 }}>Über mich: Ein Text, der lesbar bleiben muss, auch mit dem Effekt darüber.</p>
      </div>
    </div>
  )
}

const q = new URLSearchParams(location.search)
const id = q.get('id')
const group = q.get('group')
const list = EFFECTS.filter((e) => (id ? e.id === id : group ? e.group === group : true))

createRoot(document.getElementById('root')!).render(
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, padding: 16 }}>
    <Fps />
    {list.map((e) => (
      <Card key={e.id} id={e.id} label={`${e.icon} ${e.label}`} />
    ))}
  </div>,
)
