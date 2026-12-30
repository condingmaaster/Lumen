import { LoaderCircle, LogOut, RefreshCw, WifiOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChatView, findChannel } from './components/ChatView'
import { Column, ColumnStub } from './components/Columns'
import { useShellUp, widthIn, widthOut } from './lib/columnFx'
import { HomeSidebar, SpaceSidebar } from './components/ChannelSidebar'
import { GroupDialogHost } from './components/DmList'
import { ForwardDialogHost } from './components/ForwardDialog'
import { startShareIn } from './lib/shareIn'
import { closeGoneChats } from './components/dockParts'
import { FriendsPage } from './components/FriendsPage'
import { GroupMemberList, SpaceMemberList } from './components/MemberList'
import { useLayer } from './components/Overlay'
import { DmProfilePanel, ProfileModalHost, UserPopoutHost } from './components/Profile'
import { NicknameDialogHost } from './components/NicknameDialog'
import { FriendConfirmHost } from './components/UserMenu'
import { ThreadDialogHost, ThreadPanel } from './components/ThreadPanel'
import { DockArea } from './components/DockArea'
import { QuickListHost } from './components/QuickLists'
import { QuickSwitcherHost } from './components/QuickSwitcher'
import { ServerRail } from './components/ServerRail'
import { SettingsModal } from './components/SettingsModal'
import { TourHost } from './components/Tour'
import { CallOverlay } from './components/voice/CallOverlay'
import { CallHost } from './components/voice/CallWindow'
import { GameOverlay } from './components/GameOverlay'
import { VoiceStage } from './components/voice/VoiceStage'
import { applyOwnPresence } from './lib/actions'
import { onFrame, useConnection } from './lib/connection'
import { useReceiptSync } from './lib/receipts'
import { useSoundboardSync } from './lib/soundboard'
import { AreaEffects } from './components/AreaEffects'
import { setPendingDiscord, takeDiscordReturn } from './lib/discord'
import { useDiscordActivity } from './lib/discord-activity'
import { startDemo, stopDemo } from './lib/demo'
import { useMessageLinkOnStart } from './lib/links'
import { useNavShortcuts } from './lib/navKeys'
import { useNotifications } from './lib/notify'
import { setReading, useReading } from './lib/reading'
import { useSession } from './lib/session'
import { useIsMidWidth, useIsMobile } from './lib/mobile'
import { useColumnSort, useLayout } from './lib/layout'
import type { ColumnId } from './lib/layout'
import { InstallBanner } from './components/InstallBanner'
import { UpdateNotice } from './components/UpdateNotice'
import { EASE, motionOk, play, settled } from './lib/anim'
import { playIntro, takeIntro } from './lib/navFx'
import { useStore } from './lib/store'
import { useUi } from './lib/ui'
import { AuthScreen } from './screens/AuthScreen'

export default function App() {
  const { user, demo } = useSession()
  if (!user) return <AuthScreen />
  // Remount the client when switching between demo and a real account.
  return <Client key={demo ? 'demo' : user.id} />
}

function Client() {
  const { user, demo } = useSession()
  useConnection()
  useSoundboardSync()
  useReceiptSync()
  useNotifications()
  useDiscordActivity(!demo)
  useNavShortcuts()
  useMessageLinkOnStart()
  // Shared from the phone's share menu or "Senden an Lumen": the picker opens once signed in.
  useEffect(() => startShareIn(), [])
  // A deleted channel, thread or DM takes its docked panels and windows with it.
  useEffect(() => closeGoneChats(), [])

  useEffect(() => {
    if (!demo || !user) return
    startDemo(user.username)
    return () => stopDemo()
  }, [demo, user])

  // Back from linking Discord (web): the account page confirms the link and shows the result.
  useEffect(() => {
    const back = takeDiscordReturn()
    if (!back) return
    setPendingDiscord(back)
    useUi.getState().openSettings('account')
  }, [])

  // The gateway resets presence to "online" for every new socket: re-apply the chosen status after READY.
  useEffect(() => onFrame((f) => f.op === 'ready' && applyOwnPresence()), [])

  const me = useStore((s) => s.me)
  const mobile = useIsMobile()
  const mobileMain = useUi((s) => s.mobileMain)
  if (!me) return <Connecting />

  return (
    <>
      <div className={`flex h-full ${mobile ? (mobileMain ? 'lm-m-main' : 'lm-m-list') : ''}`}>
        <Shell mobile={mobile} mobileMain={mobileMain} />
      </div>
      <AreaEffects />
      <SettingsModal />
      <TourHost />
      <UserPopoutHost />
      <ProfileModalHost />
      <NicknameDialogHost />
      <FriendConfirmHost />
      <ThreadDialogHost />
      <ForwardDialogHost />
      <GroupDialogHost />
      <CallOverlay />
      <GameOverlay />
      <CallHost />
      <QuickSwitcherHost />
      <QuickListHost />
      <ReadingBadge />
      <UpdateNotice />
      {mobile && !mobileMain && <InstallBanner />}
    </>
  )
}

/**
 * Rail, sidebar, main view and side column for the current navigation target; repairs stale targets after
 * READY. On desktop the columns are siblings in one row, ordered and sized by lib/layout (Columns.tsx).
 */
function Shell({ mobile, mobileMain }: { mobile: boolean; mobileMain: boolean }) {
  const view = useUi((s) => s.view)
  const spaces = useStore((s) => s.spaces)
  const dms = useStore((s) => s.dms)
  const mid = useIsMidWidth()
  const showMembers = useUi((s) => (mid ? s.membersDrawer : s.showMembers))
  const space = view.kind === 'space' ? spaces.find((s) => s.id === view.spaceId) : undefined
  const channel = view.kind === 'space' && view.channelId ? findChannel(spaces, view.channelId) : undefined
  const dm = view.kind === 'home' && view.dmId ? dms[view.dmId] : undefined
  // The open thread, shown only beside its own parent channel.
  const threadId = useUi((s) => s.thread)
  const threadParent = useStore((s) => (threadId ? s.threads[threadId]?.parent_id : undefined))
  const openThreadId = threadId && channel && channel.kind === 'text' && threadParent === channel.id ? threadId : null

  useEffect(() => {
    const ui = useUi.getState()
    // Repairs pick a channel but must not flip the phone layout to the main view.
    const keep = ui.mobileMain
    if (view.kind === 'space') {
      if (!space) {
        if (spaces.length) ui.openSpace(spaces[0].id)
        else ui.openHome(null)
      } else if (!channel || channel.space_id !== space.id) {
        const first = space.categories.flatMap((c) => c.channels).find((c) => c.kind === 'text')
        if (first) ui.openSpace(space.id, first.id)
      }
    } else if (view.dmId && !dm) ui.openHome(null)
    if (ui.mobileMain !== keep) ui.setMobileMain(keep)
  }, [view, space, channel, dm, spaces])

  let main: React.ReactNode
  let side: React.ReactNode = null
  if (view.kind === 'space' && space) {
    if (channel?.kind === 'voice') main = <VoiceStage key={channel.id} channelId={channel.id} />
    else if (channel) {
      main = <ChatView key={channel.id} channelId={channel.id} />
      // Phones and narrow windows: the thread takes the whole main view (back button / X return to the channel).
      if ((mobile || mid) && openThreadId) main = <ThreadPanel key={openThreadId} threadId={openThreadId} mobile />
      // Desktop: the thread panel takes the member list's place while it is open.
      else if (showMembers && !openThreadId) side = <SpaceMemberList space={space} />
    } else main = <div className="flex-1 bg-surface" />
  } else if (dm) {
    main = <ChatView key={dm.id} channelId={dm.id} />
    if (showMembers) side = dm.kind === 'group_dm' ? <GroupMemberList dm={dm} /> : dm.recipients[0] ? <DmProfilePanel key={dm.recipients[0].id} userId={dm.recipients[0].id} dmId={dm.id} /> : null
  } else main = <FriendsPage />

  const showList = !mobile || !mobileMain
  const showMain = !mobile || mobileMain
  // Hiding the rail or the list is a desktop choice; the phone layout always has them.
  const hidden = useLayout((s) => s.hidden)
  const railOff = !mobile && !!hidden.rail
  const listOff = !mobile && !!hidden.sidebar
  const sideColumn = !mobile && !mid && side
  const shown: ColumnId[] = []
  if (showList && !railOff) shown.push('rail')
  if (showList && !listOff) shown.push('sidebar')
  if (showMain) shown.push('chat')
  if (sideColumn) shown.push('side')
  const sort = useColumnSort(shown, mobile)
  useShellUp()
  useShellMotion(view.kind, mobile)
  return (
    <>
      {showList &&
        (railOff ? (
          <ColumnStub id="rail" mobile={mobile} />
        ) : (
          <Column id="rail" sort={sort} mobile={mobile}>
            <ServerRail />
          </Column>
        ))}
      {showList &&
        (listOff ? (
          <ColumnStub id="sidebar" mobile={mobile} />
        ) : (
          <Column id="sidebar" sort={sort} mobile={mobile} widthKey="sidebar">
            {view.kind === 'space' && space ? <SpaceSidebar space={space} /> : <HomeSidebar />}
          </Column>
        ))}
      {showMain && (
        <Column id="chat" sort={sort} mobile={mobile}>
          <div className="flex min-w-0 flex-1 flex-col">
            <ConnectionBanner />
            <div className="flex min-h-0 flex-1">
              <DockArea>{main}</DockArea>
              {!mobile && !mid && openThreadId && <ThreadPanel key={openThreadId} threadId={openThreadId} mobile={false} />}
              {!mobile && mid && side && <MembersDrawer>{side}</MembersDrawer>}
            </div>
          </div>
        </Column>
      )}
      {sideColumn && (
        <Column id="side" sort={sort} mobile={mobile} widthKey={dm?.kind === 'dm' ? 'profile' : 'members'}>
          {side}
        </Column>
      )}
    </>
  )
}

/**
 * The shell's own effects: the app start once per session (A1), the channel column switching sides
 * between DMs and a server (A4) and the outer columns shutting for reading mode (A10).
 */
function useShellMotion(kind: 'home' | 'space', mobile: boolean) {
  useLayoutEffect(() => {
    if (takeIntro()) playIntro(document)
  }, [])

  // DMs come in from the left, a server from the right. The column's content moves inside the column,
  // which clips while it runs: nothing reaches past its edge (no sideways scroll on phones).
  const lastKind = useRef(kind)
  useLayoutEffect(() => {
    if (lastKind.current === kind) return
    lastKind.current = kind
    const list = document.querySelector<HTMLElement>('[data-col="sidebar"] .lm-sidebar')
    if (!list || !motionOk()) return
    const dx = kind === 'home' ? -24 : 24
    list.style.overflow = 'hidden'
    const runs = [...list.children].map((part) =>
      play(part, [{ opacity: 0.2, transform: `translateX(${dx}px)` }, { opacity: 1, transform: 'none' }], { duration: 320, easing: EASE.out, key: 'side' }),
    )
    void Promise.all(runs.map(settled)).then(() => list.style.removeProperty('overflow'))
  }, [kind])

  // Reading mode: lib/reading has already set <html data-reading>, which hides the columns in CSS. A
  // leaving column stays (data-leaving) until its width has shut; coming back it opens from where it is.
  const reading = useReading((s) => s.reading)
  const wasReading = useRef(reading)
  useLayoutEffect(() => {
    if (wasReading.current === reading || mobile) return
    wasReading.current = reading
    const cols = [...document.querySelectorAll<HTMLElement>('.lm-col[data-col]:not([data-col="chat"])')]
    if (reading) {
      for (const col of cols) col.dataset.leaving = ''
      for (const col of cols) {
        const a = widthOut(col)
        if (!a) delete col.dataset.leaving
        else
          a.addEventListener('finish', () => {
            delete col.dataset.leaving
            a.cancel()
          })
      }
    } else {
      // Reads first: a column still shutting starts from its current width.
      const from = cols.map((col) => (col.dataset.leaving !== undefined ? col.getBoundingClientRect().width : 0))
      cols.forEach((col, i) => {
        delete col.dataset.leaving
        widthIn(col, from[i])
      })
    }
  }, [reading, mobile])
}

/** Reminder (and mouse exit) while reading mode hides the outer columns. */
function ReadingBadge() {
  const on = useReading((s) => s.reading)
  if (!on) return null
  return (
    <button
      onClick={() => setReading(false)}
      className="lm-reading-badge fixed bottom-3 left-3 z-30 hidden items-center gap-2 rounded-full border border-line bg-elevated px-3 py-1 text-xs text-muted shadow-lg animate-in hover:text-fg min-[721px]:flex"
      title="Lesemodus beenden (Esc)"
    >
      Lesemodus <span className="lm-kbd">Esc</span>
    </button>
  )
}

/** Member list or DM profile over the chat at medium widths (768–1060px). */
function MembersDrawer({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useUi((s) => s.closeMembersDrawer)
  useLayer(ref, close)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    ref.current?.focus()
    return () => back?.focus?.()
  }, [])
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30 animate-in" aria-hidden="true" />
      <div ref={ref} tabIndex={-1} role="dialog" aria-label="Mitglieder" className="lm-drawer fixed inset-y-0 right-0 z-40 flex shadow-2xl outline-none">
        {children}
      </div>
    </>
  )
}

function ConnectionBanner() {
  const conn = useStore((s) => s.conn)
  const { demo } = useSession()
  // Only show after a short delay so quick reconnects don't flash.
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (conn === 'online' || demo) return setVisible(false)
    const t = setTimeout(() => setVisible(true), 1200)
    return () => clearTimeout(t)
  }, [conn, demo])
  if (!visible) return null
  return (
    <div className={`flex h-8 shrink-0 items-center justify-center gap-2 text-sm font-medium text-white animate-in ${conn === 'connecting' ? 'bg-warning/90' : 'bg-danger/90'}`}>
      {conn === 'connecting' ? <RefreshCw size={14} className="animate-spin" /> : <WifiOff size={14} />}
      {conn === 'connecting' ? 'Verbindung wird wiederhergestellt…' : 'Keine Verbindung zum Server – neuer Versuch läuft automatisch.'}
    </div>
  )
}

function Connecting() {
  const conn = useStore((s) => s.conn)
  const { signOut } = useSession()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 6000)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="glass flex w-full max-w-sm flex-col items-center rounded-card border border-line bg-surface p-8 text-center shadow-2xl animate-in">
        <div className="mb-4 grid h-16 w-16 place-items-center rounded-2xl bg-accent text-on-accent neon-glow pixel-edge">
          <LoaderCircle size={30} className="animate-spin" />
        </div>
        <h1 className="font-display text-xl font-bold">Lumen wird geladen…</h1>
        <p className="mt-1 text-sm text-muted">
          {conn === 'offline' ? 'Server nicht erreichbar – wir versuchen es weiter.' : 'Verbinde mit dem Server.'}
        </p>
        {slow && (
          <button onClick={() => void signOut()} className="mt-6 flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-fg">
            <LogOut size={15} /> Abmelden
          </button>
        )}
      </div>
    </div>
  )
}
