// Code block colours (lib/highlight.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { highlight } from '../src/lib/highlight.ts'

const kinds = (code, lang) => highlight(code, lang).filter((x) => x.k).map((x) => `${x.k}:${x.t}`)

test('the pieces always add up to the code', () => {
  for (const [code, lang] of [['const a = "x" // y\n/* z', 'js'], ['def f():\n  """doc\n  more"""\n  return 1', 'py'], ['<a href="x">hi<!-- c', 'html'], ["fn f<'a>(x: &'a str) -> char { 'x' }", 'rust']])
    assert.equal(highlight(code, lang).map((x) => x.t).join(''), code)
})

test('unknown languages and prototype names stay plain', () => {
  assert.equal(highlight('x', 'constructor'), null)
  assert.equal(highlight('x', undefined), null)
  assert.equal(highlight('x', 'brainfuck'), null)
})

test('keywords, strings, numbers, comments', () => {
  assert.deepEqual(kinds('let x = 0x1F + "a\\"b" // hi', 'ts'), ['kw:let', 'num:0x1F', 'str:"a\\"b"', 'com:// hi'])
  assert.deepEqual(kinds('SELECT * FROM t', 'sql'), ['kw:SELECT', 'kw:FROM'])
  assert.deepEqual(kinds("x: &'a str = 'b'", 'rust'), ["str:'b'"])
})

test('python docstrings span lines', () => {
  assert.deepEqual(kinds('"""eins\nzwei"""\nx = 1', 'py'), ['str:"""eins\nzwei"""', 'num:1'])
  assert.deepEqual(kinds("'''a'''", 'py'), ["str:'''a'''"])
  assert.deepEqual(kinds('x = ""', 'py'), ['str:""'])
})

test('a # inside a shell word or yaml value is no comment', () => {
  assert.deepEqual(kinds('echo ${#arr[@]} # n', 'sh'), ['kw:echo', 'com:# n'])
  assert.deepEqual(kinds('# top\nurl: http://x/#a', 'yaml'), ['com:# top'])
})

test('lua block comments', () => {
  assert.deepEqual(kinds('--[[ eins\nzwei ]] local x', 'lua'), ['com:--[[ eins\nzwei ]]', 'kw:local'])
})
