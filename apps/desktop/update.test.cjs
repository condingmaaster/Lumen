// Run with: node --test apps/desktop/update.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const u = require('./update.cjs')

const asset = (name, digest) => ({ name, browser_download_url: `https://github.com/condingmaaster/Lumen/releases/download/v9/${name}`, size: 1, digest })
const ASSETS = [asset('Lumen-Setup.exe'), asset('Lumen-Setup.exe.blockmap'), asset('Lumen-Linux.deb'), asset('Lumen-Linux.AppImage')]

test('version numbers from different spellings', () => {
  assert.deepEqual(u.parseVersion('v0.2.0'), [0, 2, 0])
  assert.deepEqual(u.parseVersion('Beta-Release-0.1.3'), [0, 1, 3])
  assert.deepEqual(u.parseVersion('0.2'), [0, 2])
  assert.deepEqual(u.parseVersion('v0.2.0-beta.1'), [0, 2, 0])
  assert.deepEqual(u.parseVersion('ohne Zahlen'), [])
})

test('newer versions are detected, equal or older ones are not', () => {
  assert.ok(u.isNewer('0.2.0', '0.1.3'))
  assert.ok(u.isNewer('v1.0.0', '0.9.9'))
  assert.ok(u.isNewer('0.1.10', '0.1.9'))
  assert.ok(!u.isNewer('0.1.3', '0.1.3'))
  assert.ok(!u.isNewer('0.1.2', '0.1.3'))
  assert.ok(!u.isNewer('0.2', '0.2.0'))
  assert.ok(!u.isNewer('kaputt', '0.1.0'))
})

test('pre-releases are older than their release and ordered among each other', () => {
  assert.deepEqual(u.parsePrerelease('v0.2.0-beta.1'), ['beta', '1'])
  assert.deepEqual(u.parsePrerelease('Beta-Release-0.1.3'), [])
  assert.ok(!u.isNewer('0.2.0-beta.1', '0.2.0'))
  assert.ok(u.isNewer('0.2.0', '0.2.0-beta.1'))
  assert.ok(u.isNewer('0.2.0-beta.1', '0.1.9'))
  assert.ok(u.isNewer('0.2.0-beta.2', '0.2.0-beta.1'))
  assert.ok(u.isNewer('0.2.0-beta.10', '0.2.0-beta.2'))
  assert.ok(u.isNewer('0.2.0-rc.1', '0.2.0-beta.9'))
  assert.ok(u.isNewer('0.2.0-beta.1.1', '0.2.0-beta.1'))
  assert.ok(u.isNewer('0.2.0-beta', '0.2.0-1'))
  assert.ok(!u.isNewer('0.2.0-beta.1', '0.2.0-beta.1'))
  assert.equal(u.compareVersions('v0.2.0', '0.2'), 0)
})

test('release notes: at most three clean lines, long lines cut', () => {
  const body = '## Neu in 0.2.0\n\n- **Updates** mit Prüfsumme\n* CousinSMP-Server\n\n- `Forge` läuft\n- vierter Punkt\n'
  assert.deepEqual(u.summarize(body, 3), ['Updates mit Prüfsumme', 'CousinSMP-Server', 'Forge läuft'])
  assert.deepEqual(u.summarize('', 3), [])
  assert.ok(Array.from(u.summarize('x'.repeat(200))[0]).length <= 108)
})

test('the asset always matches the install kind, never a foreign package', () => {
  const name = (k) => u.matchingAsset(ASSETS, k)?.name
  assert.equal(name('nsis'), 'Lumen-Setup.exe')
  assert.equal(name('deb'), 'Lumen-Linux.deb')
  assert.equal(name('appimage'), 'Lumen-Linux.AppImage')
  for (const k of ['dev', 'store', 'manual']) assert.equal(name(k), undefined)
  assert.equal(u.matchingAsset([asset('Lumen-Linux.deb')], 'appimage'), null)
  assert.equal(u.matchingAsset([asset('other.deb')], 'deb'), null)
  assert.equal(u.matchingAsset([], 'nsis'), null)
})

test('install kind detection', () => {
  const d = (o) => u.detectKind({ isPackaged: true, env: {}, execPath: '', exists: () => false, ...o })
  const nsis = (p) => p === 'C:\\Users\\a\\AppData\\Local\\Programs\\Lumen\\Uninstall Lumen.exe'
  assert.equal(d({ platform: 'win32', execPath: 'C:\\Users\\a\\AppData\\Local\\Programs\\Lumen\\Lumen.exe', exists: nsis }), 'nsis')
  // MSI or zip: no NSIS uninstaller, so no Setup.exe over it.
  assert.equal(d({ platform: 'win32', execPath: 'C:\\Users\\a\\AppData\\Local\\Programs\\Lumen\\Lumen.exe' }), 'manual')
  assert.equal(d({ platform: 'win32', execPath: 'C:\\Program Files\\WindowsApps\\X.Lumen_1\\Lumen.exe' }), 'store')
  assert.equal(d({ platform: 'linux', env: { APPIMAGE: '/home/a/Lumen.AppImage' }, execPath: '/tmp/.mount_x/lumen' }), 'appimage')
  assert.equal(d({ platform: 'linux', execPath: '/opt/Lumen/lumen' }), 'deb')
  assert.equal(d({ platform: 'linux', execPath: '/home/a/unpacked/lumen' }), 'manual')
  assert.equal(d({ platform: 'linux', execPath: '/usr/local/bin/lumen' }), 'manual')
  assert.equal(d({ platform: 'linux', execPath: '/usr/lib/lumen/lumen' }), 'manual')
  assert.equal(d({ platform: 'linux', execPath: '/opt/Lumenfake/lumen' }), 'manual')
  assert.equal(d({ platform: 'darwin' }), 'manual')
  assert.equal(d({ platform: 'linux', isPackaged: false, execPath: '/opt/Lumen/lumen' }), 'dev')
})

test('sha256 digest and file names', () => {
  const hex = 'ab'.repeat(32)
  assert.equal(u.parseDigest(`sha256:${hex.toUpperCase()}`), hex)
  assert.equal(u.parseDigest('sha1:abc'), null)
  assert.equal(u.parseDigest(undefined), null)
  assert.ok(u.safeFilename('Lumen-Setup.exe'))
  for (const bad of ['', '../x.deb', 'a/b.deb', 'a b.exe', 'a&b.exe', 'a"b']) assert.ok(!u.safeFilename(bad), bad)
})

test('release selection: newest matching, prereleases and drafts only when allowed', () => {
  const rel = (tag, extra = {}) => ({ tag_name: tag, body: '- Neu', assets: ASSETS, ...extra })
  const list = [rel('v0.1.4'), rel('v0.2.0-beta.1', { prerelease: true }), rel('v0.3.0', { draft: true }), rel('v0.1.2'), rel('v0.1.5', { assets: [] })]
  assert.equal(u.pickRelease(list, '0.1.3', 'deb', false).version, '0.1.4')
  assert.equal(u.pickRelease(list, '0.1.3', 'deb', true).version, '0.2.0-beta.1')
  assert.equal(u.pickRelease(list, '0.2.0', 'deb', true), null)
  assert.equal(u.pickRelease(list, '0.1.4', 'deb', false), null)
  assert.equal(u.pickRelease(list, '0.1.3', 'manual', false), null)
  assert.equal(u.pickRelease([], '0.1.3', 'deb', false), null)
  const d = 'sha256:' + 'cd'.repeat(32)
  const info = u.pickRelease([rel('v0.1.4', { assets: [asset('Lumen-Linux.deb', d)] })], '0.1.3', 'deb', false)
  assert.equal(info.sha256, 'cd'.repeat(32))
  assert.deepEqual(info.summary, ['Neu'])
})

test('download: verifies the hash, follows redirects, leaves nothing behind on mismatch', async (t) => {
  const payload = crypto.randomBytes(300_000)
  const server = http.createServer((req, res) => {
    if (req.url === '/go') return res.writeHead(302, { location: '/file' }).end()
    res.writeHead(200, { 'content-length': payload.length }).end(payload)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}`
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-update-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const good = path.join(dir, 'good.bin')
  let seen = 0
  const digest = crypto.createHash('sha256').update(payload).digest('hex')
  await u.downloadVerified(`${base}/go`, good, digest, (got) => (seen = got), { size: payload.length, allowRedirect: () => true })
  assert.deepEqual(fs.readFileSync(good), payload)
  assert.equal(seen, payload.length)

  const bad = path.join(dir, 'bad.bin')
  await assert.rejects(u.downloadVerified(`${base}/file`, bad, '00'.repeat(32)), /Prüfsumme/)
  assert.deepEqual(fs.readdirSync(dir), ['good.bin'])

  // Beyond the announced size (plus slack) the download is aborted and leaves nothing behind.
  const big = path.join(dir, 'big.bin')
  await assert.rejects(u.downloadVerified(`${base}/file`, big, digest, undefined, { size: 1000 }), /größer als angekündigt/)
  assert.deepEqual(fs.readdirSync(dir), ['good.bin'])
})

test('redirects only go to https GitHub hosts', async (t) => {
  for (const ok of ['https://github.com/a/b', 'https://api.github.com/x', 'https://objects.githubusercontent.com/y', 'https://release-assets.githubusercontent.com/z'])
    assert.ok(u.isGithubUrl(ok), ok)
  for (const bad of ['http://github.com/a', 'https://evil.example/github.com', 'https://github.com.evil.example/', 'https://githubusercontent.com.evil.example/', 'https://notgithub.com/', 'ftp://github.com/', 'kaputt'])
    assert.ok(!u.isGithubUrl(bad), bad)

  const server = http.createServer((req, res) => res.writeHead(302, { location: req.url.slice(1) }).end())
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-update-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const base = `http://127.0.0.1:${server.address().port}`
  for (const target of ['http://github.com/x', 'https://evil.example/x'])
    await assert.rejects(u.downloadVerified(`${base}/${target}`, path.join(dir, 'x.bin'), '00'.repeat(32)), /Weiterleitung/)
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('staged copy is verified in a private directory', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-stage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'Lumen-Linux.deb')
  fs.writeFileSync(file, 'package')
  const sha = crypto.createHash('sha256').update('package').digest('hex')
  const staged = await u.stageVerified(file, sha, dir)
  assert.equal(fs.readFileSync(staged.copy, 'utf8'), 'package')
  assert.notEqual(path.dirname(staged.copy), dir)
  if (process.platform !== 'win32') assert.equal(fs.statSync(staged.dir).mode & 0o777, 0o700)
  // Swapped after the download: refused, and no directory is left behind.
  fs.writeFileSync(file, 'evil')
  const before = fs.readdirSync(dir).length
  await assert.rejects(u.stageVerified(file, sha, dir), /Prüfsumme/)
  assert.equal(fs.readdirSync(dir).length, before)
})

test('AppImage replacement is atomic and executable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-appimage-'))
  const src = path.join(dir, 'new')
  const target = path.join(dir, 'Lumen.AppImage')
  fs.writeFileSync(src, 'new')
  fs.writeFileSync(target, 'old')
  u.replaceFile(src, target)
  assert.equal(fs.readFileSync(target, 'utf8'), 'new')
  assert.ok(fs.statSync(target).mode & 0o100)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Lumen.AppImage', 'new'])
  fs.rmSync(dir, { recursive: true })
})

test('exec path of a replaced binary and wait for previous process', async () => {
  assert.equal(u.cleanExecPath('/opt/Lumen/lumen (deleted)'), '/opt/Lumen/lumen')
  assert.equal(u.cleanExecPath('/opt/Lumen/lumen'), '/opt/Lumen/lumen')
  const t = Date.now()
  await u.waitForPrevious(['x']) // no marker: returns at once
  await u.waitForPrevious(['x', '--after-update', '99999999']) // dead pid: returns at once
  assert.ok(Date.now() - t < 1000)
})
