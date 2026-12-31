// Local tasks: a line "[ ] text" or "[x] text" in a message is a checkbox. Ticking one is stored on this
// device only (per message id, line and text), the message on the server stays as it was written.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

const FENCE = /```(?:([\w+#.-]{1,20})\n)?([\s\S]*?)```/g

export interface Part {
  code: boolean
  text: string
  /** Index of the part's first line within the whole message. */
  line: number
  /** Language word after the opening fence ("```js"), code parts only. */
  lang?: string
}

const newlines = (s: string) => s.split('\n').length - 1

/** Splits text into plain runs and ```code``` blocks (the code without its fence), in order. */
export function fenceParts(text: string): Part[] {
  const out: Part[] = []
  let last = 0
  for (const m of text.matchAll(FENCE)) {
    const at = m.index ?? 0
    out.push({ code: false, text: text.slice(last, at), line: newlines(text.slice(0, last)) })
    out.push({ code: true, text: m[2], line: 0, lang: m[1] })
    last = at + m[0].length
  }
  out.push({ code: false, text: text.slice(last), line: newlines(text.slice(0, last)) })
  return out
}

const TASK = /^\[([ xX])\] (.+)$/

/** The task in one line (its text, whether it was written as done), or null. Quotes start with "> " and so never match. */
export function taskOf(line: string): { text: string; checked: boolean } | null {
  const m = TASK.exec(line)
  return m ? { text: m[2], checked: m[1] !== ' ' } : null
}

export interface TaskLine {
  line: number
  text: string
  checked: boolean
}

/** Every task line of a message; lines inside code blocks do not count. */
export function taskLines(content: string): TaskLine[] {
  if (!content.includes('[')) return []
  const out: TaskLine[] = []
  for (const p of fenceParts(content)) {
    if (p.code) continue
    p.text.split('\n').forEach((l, i) => {
      const t = taskOf(l)
      if (t) out.push({ line: p.line + i, ...t })
    })
  }
  return out
}

export const hasTask = (content: string) => taskLines(content).length > 0

const read = () =>
  ((v) => ({ done: v && typeof v === 'object' && !Array.isArray(v) ? (Object.fromEntries(Object.entries(v).filter(([, d]) => typeof d === 'boolean')) as Record<string, boolean>) : {} }))(
    load<unknown>('lumen.tasks', {}),
  )
export const useTasks = create<{ done: Record<string, boolean> }>(read)
onOtherTab('lumen.tasks', () => useTasks.setState(read()))

/** The text is part of the key: after an edit that changes or moves the line, an old tick no longer applies. */
export const taskKey = (messageId: string, line: number, text: string) => `${messageId}:${line}:${text}`

/** Whether a task counts as done: a tick made here wins over how the line was written. */
export const taskDone = (done: Record<string, boolean>, key: string, checked: boolean) => (Object.hasOwn(done, key) ? done[key] : checked)

/** Flips a task; returns true when it is done now. */
export function toggleTask(key: string, checked: boolean): boolean {
  const { done } = useTasks.getState()
  const now = !taskDone(done, key, checked)
  // Back to how the line was written: nothing left to remember, so the list doesn't grow with every click.
  const next = { ...done, [key]: now }
  if (now === checked) delete next[key]
  useTasks.setState({ done: next })
  return now
}

useTasks.subscribe((s, prev) => {
  if (s.done !== prev.done) save('lumen.tasks', s.done)
})
