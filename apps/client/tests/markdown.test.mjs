// Message formatting (components/Markdown.tsx), rendered to HTML on the server side of React.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { Markdown } = await import('../src/components/Markdown.tsx')
const html = (text) => renderToStaticMarkup(createElement(Markdown, { text }))

test('a backslash writes markers out', () => {
  assert.ok(!html('\\*nicht kursiv\\*').includes('<em>'))
  assert.ok(html('\\*nicht kursiv\\*').includes('*nicht kursiv*'))
  assert.ok(html('a \\\\ b').includes('a \\ b'))
})

test('italics inside bold, links inside styles and spoilers', () => {
  assert.match(html('**fett *kursiv* text**'), /<strong>fett <em>kursiv<\/em> text<\/strong>/)
  assert.match(html('**https://x.de**'), /<strong><a href="https:\/\/x.de"/)
  assert.ok(!html('||**x**||').includes('**'))
})

test('a bare link leaves an unmatched ] outside', () => {
  assert.match(html('[https://x.de]'), /href="https:\/\/x.de"/)
})

test('hostile input stays fast', () => {
  for (const text of ['**a*'.repeat(1000), '[x](https://'.repeat(330), '[x](<https://'.repeat(300), '\\*'.repeat(2000), '*a'.repeat(2000), '||a'.repeat(1300)]) {
    const t = performance.now()
    html(text)
    assert.ok(performance.now() - t < 500, `${text.slice(0, 12)}… ${Math.round(performance.now() - t)} ms`)
  }
})

test('a * inside a code span never closes an italic; code inside bold stays code', () => {
  assert.match(html('a*b `c*d` e*'), /a<em>b <code[^>]*>c\*d<\/code> e<\/em>/)
  assert.match(html('**`x`** *`y`*'), /<strong><code[^>]*>x<\/code><\/strong> <em><code[^>]*>y<\/code><\/em>/)
  assert.match(html('*kursiv*'), /<em>kursiv<\/em>/)
  assert.ok(!html('2 * 3 * 4').includes('<em>'))
})

test('_italic_ as a whole word, not inside snake_case', () => {
  assert.match(html('ganz _kursiv_ hier'), /ganz <em>kursiv<\/em> hier/)
  assert.ok(!html('my_var_name').includes('<em>'))
  assert.ok(!html('a_b_ c').includes('<em>'))
  assert.match(html('__unter__'), /<u>unter<\/u>/)
})

test('[text](<url>) is a masked link too', () => {
  const out = html('[Seite](<https://x.de/a>)')
  assert.match(out, /<a href="https:\/\/x.de\/a"[^>]*>Seite<\/a>/)
  assert.ok(!out.includes('&lt;'))
})

test('a skipped _ or xyz does not swallow what follows; a lone ` stays inside bold', () => {
  assert.match(html('snake_case hi @bob, see you_ later'), /<span role="button"[^>]*>@bob<\/span>/)
  assert.match(html('snake_case is *cool* and foo_ bar'), /<em>cool<\/em>/)
  assert.match(html('**Achtung ` wichtig**'), /<strong>Achtung ` wichtig<\/strong>/)
})

test('@mention: not in links or code', async () => {
  const { mentions } = await import('../src/components/Markdown.tsx')
  assert.ok(mentions('hey @jona!', 'jona'))
  assert.ok(mentions('(@jona)', 'jona'))
  assert.ok(!mentions('https://example.com/@jona/post', 'jona'))
  assert.ok(!mentions('`@jona` ist die Schreibweise', 'jona'))
  assert.ok(!mentions('```\n@jona\n```', 'jona'))
  assert.ok(!mentions('foo@jona.de', 'jona'))
  assert.ok(mentions('`x` und @jona', 'jona'))
})

test('bold inside italics, pipes in spoilers, single underscores in underline', () => {
  assert.match(html('*kursiv **fett** text*'), /<em>kursiv <strong>fett<\/strong> text<\/em>/)
  assert.match(html('***a**'), /<strong>\*a<\/strong>/)
  assert.match(html('***x***'), /<strong><em>x<\/em><\/strong>/)
  assert.ok(!html('||ls | grep foo||').includes('||'))
  assert.match(html('__a_b__'), /<u>a_b<\/u>/)
  assert.ok(!html('foo_bar_baz').includes('<em>'))
})

test('underline with an underscore inside a masked link', () => {
  assert.match(html('[__a_b__](https://x.de)'), /<u>a_b<\/u>/)
})
