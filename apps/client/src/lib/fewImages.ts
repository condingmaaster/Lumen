// Bildarm: a local, per-device switch that shows a small "Bild anzeigen" button instead of the large
// preview in the chat. Display only: files still arrive and are kept exactly as before.

import { create } from 'zustand'
import { load, save } from './storage'

export const useFewImages = create<{ fewImages: boolean }>(() => ({ fewImages: load<unknown>('lumen.fewImages', false) === true }))

export function setFewImages(fewImages: boolean) {
  useFewImages.setState({ fewImages })
  save('lumen.fewImages', fewImages)
}
