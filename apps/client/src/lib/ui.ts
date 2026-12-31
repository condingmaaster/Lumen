// Client-only UI state (navigation, modals, popouts). Kept separate from the gateway store.

import { create } from 'zustand'
import { isMidWidth, useIsMidWidth } from './mobile'
import { load, save } from './storage'

export type View =
  | { kind: 'home'; dmId: string | null } // dmId null = friends page
  | { kind: 'space'; spaceId: string; channelId: string | null }

// The view saved last time; anything else (null, hand-edited, an old shape) opens the friends page.
const id = (v: unknown) => (typeof v === 'string' ? v : null)
function viewOr(v: unknown): View {
  const x = v as Record<string, unknown> | null
  if (x?.kind === 'space' && typeof x.spaceId === 'string') return { kind: 'space', spaceId: x.spaceId, channelId: id(x.channelId) }
  return { kind: 'home', dmId: x?.kind === 'home' ? id(x.dmId) : null }
}

export const SETTINGS_PAGES = ['account', 'profile', 'appearance', 'notifications', 'voice', 'data', 'shortcuts', 'emojis', 'stickers', 'light', 'server-profile', 'streamer'] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]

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

/** Same place? Channel switches inside a space count as different places, DM switches too. */
function samePlace(a: View, b: View): boolean {
  if (a.kind === 'home' && b.kind === 'home') return a.dmId === b.dmId
  return a.kind === 'space' && b.kind === 'space' && a.spaceId === b.spaceId && a.channelId === b.channelId
}

const HISTORY_MAX = 50

/** Append to a history stack; a space without a channel is transient (App repairs it) and is skipped. */
function remember(stack: View[], v: View): View[] {
  if (v.kind === 'space' && !v.channelId) return stack
  return [...stack, v].slice(-HISTORY_MAX)
}

/** Keep the "last channel / last DM" memories in step when history restores a place. */
function restore(s: { lastChannel: Record<string, string> }, v: View) {
  if (v.kind === 'home') return { lastDm: v.dmId }
  return v.channelId ? { lastChannel: { ...s.lastChannel, [v.spaceId]: v.channelId } } : {}
}

/** One-shot "put the cursor there" request from a menu or list; the target component consumes and clears it. */
/** True once a focus request is too old to act on (its channel took more than 2 s to show up, or never did). */
export const staleFocus = (r: FocusRequest) => Date.now() - (r.at ?? 0) > 2000

export interface FocusRequest {
  kind: 'composer' | 'search'
  channelId: string
  /** For search: the query to put into the field. */
  text?: string
  /** Set by requestFocus; a request whose channel never mounted goes stale instead of firing much later. */
  at?: number
}

export type GroupDialog = { mode: 'create' } | { mode: 'add'; dmId: string }

interface UiState {
  view: View
  /** Visit history for Alt+Left / Alt+Right (session only). A new visit drops the forward branch. */
  back: View[]
  forward: View[]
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
  focusRequest: FocusRequest | null
  /** A search hit in another channel: the chat that opens scrolls to it. */
  pendingJump: { channelId: string; messageId: string; at?: number } | null
  /** Thread open in the side panel (next to its parent channel); closed when the channel changes. */
  thread: string | null

  openHome: (dmId?: string | null) => void
  openSpace: (spaceId: string, channelId?: string | null) => void
  goBack: () => void
  goForward: () => void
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
  requestFocus: (r: FocusRequest | null) => void
  setPendingJump: (j: { channelId: string; messageId: string } | null) => void
  /** Use lib/threads `openThread` to also show its parent channel. */
  setThread: (id: string | null) => void
}

export const useUi = create<UiState>((set, get) => ({
  view: viewOr(load<unknown>('lumen.view', null)),
  back: [],
  forward: [],
  lastChannel: ((v): Record<string, string> => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, c]) => typeof c === 'string')) : {}))(
    load<unknown>('lumen.lastChannel', {}),
  ),
  lastDm: null,
  settings: null,
  profileUserId: null,
  popout: null,
  groupDialog: null,
  showMembers: load('lumen.showMembers', true),
  membersDrawer: false,
  replyTo: {},
  mobileMain: false,
  focusRequest: null,
  pendingJump: null,
  thread: null,

  // Opening a concrete DM or channel shows it full screen on phones; a bare space/home shows the list.
  openHome: (dmId = null) =>
    set((s) => {
      const view: View = { kind: 'home', dmId }
      if (samePlace(s.view, view)) return { lastDm: dmId, mobileMain: dmId != null }
      return { view, lastDm: dmId, mobileMain: dmId != null, back: remember(s.back, s.view), forward: [], thread: null }
    }),
  openSpace: (spaceId, channelId) => {
    const ch = channelId === undefined ? (get().lastChannel[spaceId] ?? null) : channelId
    set((s) => {
      const view: View = { kind: 'space', spaceId, channelId: ch }
      const same = samePlace(s.view, view)
      return {
        view,
        back: same ? s.back : remember(s.back, s.view),
        forward: same ? s.forward : [],
        lastChannel: ch ? { ...s.lastChannel, [spaceId]: ch } : s.lastChannel,
        mobileMain: channelId != null,
        thread: same ? s.thread : null,
      }
    })
  },
  goBack: () =>
    set((s) => {
      const view = s.back[s.back.length - 1]
      if (!view) return {}
      return { view, back: s.back.slice(0, -1), forward: [...s.forward, s.view], thread: null, ...restore(s, view) }
    }),
  goForward: () =>
    set((s) => {
      const view = s.forward[s.forward.length - 1]
      if (!view) return {}
      return { view, forward: s.forward.slice(0, -1), back: [...s.back, s.view], thread: null, ...restore(s, view) }
    }),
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
  requestFocus: (focusRequest) => set({ focusRequest: focusRequest && { ...focusRequest, at: Date.now() } }),
  setPendingJump: (pendingJump) => set({ pendingJump: pendingJump && { ...pendingJump, at: Date.now() } }),
  setThread: (thread) => set({ thread }),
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
