// Unsent composer text per channel (this session only). Reactive, so channel rows can show a draft hint
// and the draft list (Alt+J) can offer them.

import { create } from 'zustand'

export const useDrafts = create<{ drafts: Record<string, string> }>(() => ({ drafts: {} }))

export const getDraft = (channelId: string) => useDrafts.getState().drafts[channelId] ?? ''

export function setDraft(channelId: string, text: string) {
  const { drafts } = useDrafts.getState()
  if ((drafts[channelId] ?? '') === text) return
  const next = { ...drafts }
  // A blank draft is no draft.
  if (text.trim()) next[channelId] = text
  else delete next[channelId]
  useDrafts.setState({ drafts: next })
}
