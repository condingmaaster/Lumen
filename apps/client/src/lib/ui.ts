// Client-only UI state (navigation, modals, popouts). Kept separate from the gateway store.

import { create } from 'zustand'
import { isMidWidth, useIsMidWidth } from './mobile'
import { load, save } from './storage'

export type View =
  | { kind: 'home'; dmId: string | null } // dmId null = friends page
  | { kind: 'space'; spaceId: string; channelId: string | null }

export type SettingsPage = 'account' | 'profile' | 'appearance' | 'notifications' | 'voice' | 'data' | 'shortcuts'

export interface Popout {
  userId: string
  /** Anchor rectangle in viewport coordinates. */
  x: number
  y: number
  w: number
  h: number
  /** Preferred side of the anchor. */
  side?: 'right' | 'left' | 'top' | 'bottom'
}

export type GroupDialog = { mode: 'create' } | { mode: 'add'; dmId: string }

interface UiState {
  view: View
  /** Last opened channel per space so switching back restores it. */
  lastChannel: Record<string, string>
  /** Last opened DM, restored when clicking the home button. */
  lastDm: string | null
  settings: SettingsPage | null
  profileUserId: string | null
  popout: Popout | null
  groupDialog: GroupDialog | null
  showMembers: boolean
  /** Member list / profile as a drawer at medium widths; never persisted, so it never opens by itself. */
  membersDrawer: boolean
  /** Reply target per channel. */
  replyTo: Record<string, string | undefined>
  /** Phone layout: main view (chat, stage, friends) instead of the channel list. */
  mobileMain: boolean

  openHome: (dmId?: string | null) => void
  openSpace: (spaceId: string, channelId?: string | null) => void
  openSettings: (page?: SettingsPage) => void
  closeSettings: () => void
  openProfile: (userId: string | null) => void
  openPopout: (userId: string, el: Element, side?: Popout['side']) => void
  closePopout: () => void
  setGroupDialog: (d: GroupDialog | null) => void
  toggleMembers: () => void
  closeMembersDrawer: () => void
  setReply: (channelId: string, messageId: string | undefined) => void
  setMobileMain: (main: boolean) => void
}

export const useUi = create<UiState>((set, get) => ({
  view: load<View>('lumen.view', { kind: 'home', dmId: null }),
  lastChannel: load<Record<string, string>>('lumen.lastChannel', {}),
  lastDm: null,
  settings: null,
  profileUserId: null,
  popout: null,
  groupDialog: null,
  showMembers: load('lumen.showMembers', true),
  membersDrawer: false,
  replyTo: {},
  mobileMain: false,

  // Opening a concrete DM or channel shows it full screen on phones; a bare space/home shows the list.
  openHome: (dmId = null) => set({ view: { kind: 'home', dmId }, lastDm: dmId, mobileMain: dmId != null }),
  openSpace: (spaceId, channelId) => {
    const ch = channelId === undefined ? (get().lastChannel[spaceId] ?? null) : channelId
    set((s) => ({
      view: { kind: 'space', spaceId, channelId: ch },
      lastChannel: ch ? { ...s.lastChannel, [spaceId]: ch } : s.lastChannel,
      mobileMain: channelId != null,
    }))
  },
  openSettings: (page = 'account') => set({ settings: page, popout: null }),
  closeSettings: () => set({ settings: null }),
  openProfile: (userId) => set({ profileUserId: userId, popout: null }),
  openPopout: (userId, el, side = 'right') => {
    const r = el.getBoundingClientRect()
    set({ popout: { userId, x: r.left, y: r.top, w: r.width, h: r.height, side } })
  },
  closePopout: () => set({ popout: null }),
  setGroupDialog: (groupDialog) => set({ groupDialog }),
  toggleMembers: () => set((s) => (isMidWidth() ? { membersDrawer: !s.membersDrawer } : { showMembers: !s.showMembers })),
  closeMembersDrawer: () => set({ membersDrawer: false }),
  setReply: (channelId, messageId) => set((s) => ({ replyTo: { ...s.replyTo, [channelId]: messageId } })),
  setMobileMain: (mobileMain) => set({ mobileMain }),
}))

useUi.subscribe((s) => {
  save('lumen.view', s.view)
  save('lumen.lastChannel', s.lastChannel)
  save('lumen.showMembers', s.showMembers)
})

/** Whether the member list / profile is open in the current layout (column or drawer). */
export function useMembersShown() {
  const mid = useIsMidWidth()
  return useUi((s) => (mid ? s.membersDrawer : s.showMembers))
}
