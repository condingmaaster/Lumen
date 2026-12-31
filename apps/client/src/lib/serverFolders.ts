// Server folders (as in Discord): servers grouped in the rail, only on this device. A folder sits where its
// first server is in the rail order (lib/order 'servers'); open, it shows its servers below its head.

import { create } from 'zustand'
import { load, save } from './storage'

export interface ServerFolder {
  id: string
  name: string
  color: string
  spaceIds: string[]
  open?: boolean
}

const KEY = 'lumen.serverFolders'
export const FOLDER_COLORS = ['#5865f2', '#3ba55c', '#faa61a', '#eb459e', '#ed4245', '#00a8fc', '#9b59b6']

const valid = (f: ServerFolder) => !!f && typeof f.id === 'string' && Array.isArray(f.spaceIds)
export const useServerFolders = create<{ folders: ServerFolder[] }>(() => ({ folders: load<ServerFolder[]>(KEY, []).filter(valid) }))

function put(next: ServerFolder[]) {
  // A folder without servers is gone.
  const folders = next.filter((f) => f.spaceIds.length)
  useServerFolders.setState({ folders })
  save(KEY, folders.length ? folders : null)
}
const edit = (id: string, change: (f: ServerFolder) => ServerFolder) => put(useServerFolders.getState().folders.map((f) => (f.id === id ? change(f) : f)))

export const folderOf = (folders: ServerFolder[], spaceId: string) => folders.find((f) => f.spaceIds.includes(spaceId))

/** Puts a server into a folder (out of any other one); without a folder id into a new one, which opens. */
export function addToFolder(spaceId: string, folderId: string | null) {
  const rest = useServerFolders.getState().folders.map((f) => ({ ...f, spaceIds: f.spaceIds.filter((id) => id !== spaceId) }))
  if (folderId) return put(rest.map((f) => (f.id === folderId ? { ...f, spaceIds: [...f.spaceIds, spaceId] } : f)))
  const color = FOLDER_COLORS[rest.length % FOLDER_COLORS.length]
  put([...rest, { id: Date.now().toString(36), name: 'Ordner', color, spaceIds: [spaceId], open: true }])
}

export const removeFromFolder = (spaceId: string) => put(useServerFolders.getState().folders.map((f) => ({ ...f, spaceIds: f.spaceIds.filter((id) => id !== spaceId) })))
export const toggleFolder = (id: string) => edit(id, (f) => ({ ...f, open: !f.open || undefined }))
export const renameFolder = (id: string, name: string) => edit(id, (f) => ({ ...f, name: name.trim().slice(0, 40) || 'Ordner' }))
export const recolorFolder = (id: string, color: string) => edit(id, (f) => ({ ...f, color }))
export const dissolveFolder = (id: string) => put(useServerFolders.getState().folders.filter((f) => f.id !== id))
