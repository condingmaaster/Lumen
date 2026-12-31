// Syntax colours for ```lang code blocks, as Discord does: a small own scanner (comments, strings, numbers,
// keywords) for the common languages, no library. Unknown languages stay plain. Display only: the copied code is
// the same text.

export type Tok = { t: string; k?: 'kw' | 'str' | 'com' | 'num' | 'lit' | 'tag' }

interface Spec {
  line?: string[]
  block?: [string, string][]
  /** Quote characters strings may use. */
  quotes: string
  kw: string
  lit?: string
  /** 'x' / '\n' char literals, one character long (Rust: a longer ' run is a lifetime). */
  char?: boolean
  /** Keywords regardless of case (SQL). */
  ci?: boolean
  /** A line comment starts only at a word's start ("${#arr}", "url: a#b" are none). */
  wordStart?: boolean
  /** """Strings""" over several lines (Python). */
  triple?: boolean
}

const C_LIKE_LIT = 'true false null undefined nil NaN Infinity this self super'
const JS_KW =
  'abstract as async await break case catch class const continue debugger default delete do else enum export extends finally for from function get if implements import in instanceof interface let new of package private protected public readonly return set static switch throw try type typeof var void while with yield satisfies keyof declare namespace module'
const RUST_KW = 'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return static struct trait type unsafe use where while Self Some None Ok Err'
const JAVA_KW =
  'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized throw throws transient try void volatile while var record'
const C_KW = 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool class namespace template typename using virtual public private protected new delete include define'
const GO_KW = 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'
const PY_KW = 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case print'
const SH_KW = 'if then else elif fi for while until do done case esac in function return local export source echo exit set unset sudo cd'
const SQL_KW = 'select from where and or not insert into values update set delete create table drop alter add join left right inner outer on group by order having limit offset as distinct union all null is in like between primary key index'
const LUA_KW = 'and break do else elseif end for function goto if in local not or repeat return then until while'

const C_LIKE = (kw: string): Spec => ({ line: ['//'], block: [['/*', '*/']], quotes: `"'\``, kw, lit: C_LIKE_LIT })
const SPECS: Record<string, Spec> = {
  js: C_LIKE(JS_KW),
  // ' opens lifetimes ('a) too, so only one-character literals count as strings.
  rust: { ...C_LIKE(RUST_KW), quotes: '"', char: true },
  java: C_LIKE(JAVA_KW),
  c: C_LIKE(C_KW),
  go: C_LIKE(GO_KW),
  py: { line: ['#'], quotes: `"'`, kw: PY_KW, lit: 'True False None self', triple: true },
  sh: { line: ['#'], quotes: `"'`, kw: SH_KW, lit: 'true false', wordStart: true },
  json: { quotes: '"', kw: '', lit: 'true false null' },
  yaml: { line: ['#'], quotes: `"'`, kw: '', lit: 'true false null yes no', wordStart: true },
  css: { block: [['/*', '*/']], quotes: `"'`, kw: 'important media import keyframes from to root' },
  sql: { line: ['--'], block: [['/*', '*/']], quotes: `'"`, kw: SQL_KW, lit: 'true false', ci: true },
  lua: { line: ['--'], block: [['--[[', ']]']], quotes: `"'`, kw: LUA_KW, lit: 'true false nil self' },
}
const ALIAS: Record<string, string> = {
  javascript: 'js', jsx: 'js', ts: 'js', tsx: 'js', typescript: 'js', mjs: 'js', cjs: 'js', kotlin: 'java', kt: 'java', cs: 'java', csharp: 'java', swift: 'js', dart: 'js', php: 'js',
  rs: 'rust', cpp: 'c', 'c++': 'c', h: 'c', hpp: 'c', golang: 'go', python: 'py', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', yml: 'yaml', scss: 'css', mysql: 'sql', postgres: 'sql', sqlite: 'sql',
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const compiled = new Map<string, { re: RegExp; kw: Set<string>; lit: Set<string>; ci: boolean }>()

function compile(id: string) {
  const known = compiled.get(id)
  if (known) return known
  const s = SPECS[id]!
  const parts: string[] = []
  for (const [a, b] of s.block ?? []) parts.push(`${esc(a)}[\\s\\S]*?(?:${esc(b)}|$)`)
  for (const l of s.line ?? []) parts.push(`${s.wordStart ? '(?<!\\S)' : ''}${esc(l)}[^\\n]*`)
  const com = parts.length ? `(${parts.join('|')})` : '(?!)'
  const triple = s.triple ? ['"""[\\s\\S]*?(?:"""|$)', "'''[\\s\\S]*?(?:'''|$)"] : []
  const str = `(${[...triple, ...[...(s.char ? ["'"] : []), ...s.quotes].map((q) => (s.char && q === "'" ? "'(?:\\\\[^\\n]|[^'\\\\\\n])'" : q === '`' ? '`(?:\\\\[\\s\\S]|[^`\\\\])*`?' : `${esc(q)}(?:\\\\.|[^${esc(q)}\\\\\\n])*${esc(q)}?`))].join('|')})`
  const num = '(\\b(?:0x[\\da-fA-F_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b)'
  const word = '([A-Za-z_$][\\w$]*)'
  const out = { re: new RegExp(`${com}|${str}|${num}|${word}`, 'g'), kw: new Set(s.ci ? s.kw.split(' ') : s.kw.split(' ').filter(Boolean)), lit: new Set((s.lit ?? '').split(' ').filter(Boolean)), ci: !!s.ci }
  compiled.set(id, out)
  return out
}

// HTML/XML: comments, tags with their attribute values.
function markup(code: string): Tok[] {
  const out: Tok[] = []
  let last = 0
  for (const m of code.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?[\w:-]+|\/?>|"[^"\n]*"|'[^'\n]*'/g)) {
    const i = m.index ?? 0
    if (i > last) out.push({ t: code.slice(last, i) })
    const t = m[0]
    out.push({ t, k: t.startsWith('<!--') ? 'com' : t.startsWith('<') || t.endsWith('>') ? 'tag' : 'str' })
    last = i + t.length
  }
  if (last < code.length) out.push({ t: code.slice(last) })
  return out
}

/** Coloured pieces of `code`, or null when the language is unknown (or the code too long to bother). */
export function highlight(code: string, lang: string | undefined): Tok[] | null {
  if (!lang || code.length > 20_000) return null
  const l = lang.toLowerCase()
  if (l === 'html' || l === 'xml' || l === 'svg' || l === 'vue') return markup(code)
  // Own keys only: "```constructor" must not find Object.prototype.constructor.
  const id = Object.hasOwn(SPECS, l) ? l : Object.hasOwn(ALIAS, l) ? ALIAS[l] : undefined
  if (!id) return null
  const { re, kw, lit, ci } = compile(id)
  const out: Tok[] = []
  let last = 0
  for (const m of code.matchAll(re)) {
    const i = m.index ?? 0
    if (i > last) out.push({ t: code.slice(last, i) })
    const [t, com, str, num, word] = m
    const w = word && (ci ? word.toLowerCase() : word)
    const k = com ? 'com' : str ? 'str' : num ? 'num' : w && kw.has(w) ? 'kw' : w && lit.has(w) ? 'lit' : undefined
    // Plain words merge with the text around them, so the result stays a few spans, not one per word.
    if (!k && out.length && !out[out.length - 1].k) out[out.length - 1].t += t
    else out.push(k ? { t, k } : { t })
    last = i + t.length
  }
  if (last < code.length) out.push({ t: code.slice(last) })
  return out
}
