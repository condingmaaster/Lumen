import { Component } from 'react'
import type { ReactNode } from 'react'

/** Last line of defence: one broken component shows this instead of a blank window. */
export class CrashGuard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error('[lumen] crash', error)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="grid h-full place-items-center bg-app p-6 text-center text-fg">
        <div className="max-w-sm">
          <h1 className="font-display text-xl font-bold">Hoppla, da ist etwas schiefgelaufen.</h1>
          <p className="mt-2 text-sm text-muted">Lumen hat einen Fehler abgefangen. Nach dem Neuladen geht es normal weiter.</p>
          <p className="mt-3 truncate font-mono text-xs text-faint" title={this.state.error.message}>
            {this.state.error.message}
          </p>
          <button onClick={() => location.reload()} className="mt-5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover">
            Neu laden
          </button>
        </div>
      </div>
    )
  }
}
