import { ChevronLeft } from 'lucide-react'
import { useUi } from '../lib/ui'
import { useIsMobile } from '../lib/mobile'

/** Phone layout: back from the main view to the channel list. Renders nothing on wider screens. */
export function MobileBack() {
  const mobile = useIsMobile()
  if (!mobile) return null
  return (
    <button
      type="button"
      onClick={() => useUi.getState().setMobileMain(false)}
      aria-label="Zurück"
      className="-ml-2 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted active:bg-surface-2"
    >
      <ChevronLeft size={24} />
    </button>
  )
}
