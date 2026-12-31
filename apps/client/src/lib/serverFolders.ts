// Server folders (as in Discord): servers grouped in the rail, only on this device. A folder sits where its
// first server is in the rail order (lib/order 'servers'); open, it shows its servers below its head.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

export interface ServerFolder {
  id: string
  name: string
  color: string
  spaceIds: string[]
  open?: boolean
}

const KEY = 'lumen.serverFolders'
export const FOLDER_COLORS = ['#5865f2', '#3ba55c', '#faa61a', '#eb459e', '#ed4245', '#00a8fc', '#9b59b6']

const valid = (f: ServerFolder) =>
  !!f && typeof f.id === 'string' && typeof f.name === 'string' && /^#[0-9a-f]{6}$/i.test(f.color) && Array.isArray(f.spaceIds) && f.spaceIds.every((id) => typeof id === 'string')
const read = () => ((v) => ({ folders: Array.isArray(v) ? v.filter(valid) : [] }))(load<unknown>(KEY, []))
export const useServerFolders = create<{ folders: ServerFolder[] }>(read)
onOtherTab(KEY, () => useServerFolders.setState(read()))

function put(next: ServerFolder[]) {
  // A folder without servers is gone.
  const folders = next.filter((f) => f.spaceIds.length)
  useServerFolders.setState({ folders })
  save(KEY, folders.length ? folders : null)
}
const edit = (id: string, change: (f: ServerFolder) => ServerFolder) => put(useServerFolders.getState().folders.map((f) => (f.id === id ? change(f) : f)))

export const folderOf = (folders: ServerFolder[], spaceId: string) => folders.find((f) => f.spaceIds.includes(spaceId))

/** Puts a server into a folder (out of any other one); without a folder id into a new one, which opens. Gives the folder's id. */
export function addToFolder(spaceId: string, folderId: string | null): string {
  const rest = useServerFolders.getState().folders.map((f) => ({ ...f, spaceIds: f.spaceIds.filter((id) => id !== spaceId) }))
  if (folderId) {
    put(rest.map((f) => (f.id === folderId ? { ...f, spaceIds: [...f.spaceIds, spaceId] } : f)))
    return folderId
  }
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
  const color = FOLDER_COLORS[rest.length % FOLDER_COLORS.length]
  put([...rest, { id, name: 'Ordner', color, spaceIds: [spaceId], open: true }])
  return id
}

/** A server dragged onto another one: into that one's folder, or both into a new folder. A closed folder goes along whole. */
export function mergeServers(id: string, onto: string) {
  const folders = useServerFolders.getState().folders
  const mine = folderOf(folders, id)
  const there = folderOf(folders, onto)
  if (mine && mine === there) return
  const target = there ? there.id : addToFolder(onto, null)
  for (const m of mine && !mine.open ? mine.spaceIds : [id]) addToFolder(m, target)
}

export const removeFromFolder = (spaceId: string) => put(useServerFolders.getState().folders.map((f) => ({ ...f, spaceIds: f.spaceIds.filter((id) => id !== spaceId) })))
export const toggleFolder = (id: string) => edit(id, (f) => ({ ...f, open: !f.open || undefined }))
export const renameFolder = (id: string, name: string) => edit(id, (f) => ({ ...f, name: [...name.trim()].slice(0, 40).join('') || 'Ordner' }))
export const recolorFolder = (id: string, color: string) => edit(id, (f) => ({ ...f, color }))
export const dissolveFolder = (id: string) => put(useServerFolders.getState().folders.filter((f) => f.id !== id))
