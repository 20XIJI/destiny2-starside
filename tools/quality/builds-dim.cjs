'use strict'
const { execFileSync } = require('child_process')
const { assert, fs, path, zlib, root, site, test } = require('./harness.cjs')

const dimImport = require(path.join(site, 'builds/new/form.js'))
const source = require(path.join(site, 'builds/source.js'))

function loadVocab() {
  const gz = fs.readFileSync(path.join(site, 'builds/vocab.json.gz'))
  return JSON.parse(zlib.gunzipSync(gz).toString('utf8'))
}

function realDimLoadoutFromPython() {
  const py = `
import glob, json, os, sys
sys.path.insert(0, os.path.join(${JSON.stringify(root)}, 'tools'))
import dim, resolve

resolve.shared()
picked = None
for p in sorted(glob.glob(os.path.join(${JSON.stringify(root)}, 'references/builds/*/*.json'))):
    with open(p, encoding='utf-8') as f:
        doc = json.load(f)
    secs = doc.get('节') or {}
    if not isinstance(secs, dict):
        continue
    cls_raw = (secs.get('职业') or {}).get('职业')
    cls = cls_raw.get('名字') if isinstance(cls_raw, dict) else cls_raw
    branch = doc.get('分支')
    art = secs.get('神器') or {}
    if not cls or not branch or not art.get('神器'):
        continue
    try:
        lo = dim.loadout(doc, 'https://starside.work/builds/')
    except SystemExit:
        continue
    if lo and lo.get('equipped') and (lo.get('parameters') or {}).get('mods'):
        picked = {
            'path': os.path.relpath(p, ${JSON.stringify(root)}),
            'title': doc.get('标题') or '',
            'cls': cls,
            'branch': branch,
            'loadout': lo,
        }
        break
assert picked is not None, 'no build with artifact and mods found'
sys.stdout.write(json.dumps(picked, ensure_ascii=False))
`
  const out = execFileSync('python3', ['-c', py], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  return JSON.parse(out)
}

function fieldOf(md, key) {
  const m = md.match(new RegExp('^' + key + '：(.*)$', 'm'))
  return m ? m[1].trim() : ''
}

test('builds-dim: dim.py::loadout -> dimToMd -> source.js round-trip', () => {
  const V = loadVocab()
  const { title, cls, branch, loadout } = realDimLoadoutFromPython()

  const url = 'https://app.destinyitemmanager.com/loadouts?loadout=' + encodeURIComponent(JSON.stringify(loadout))
  const parsedUrl = dimImport.parseDimInput(url)
  assert.equal(parsedUrl.kind, 'json')
  assert.equal(parsedUrl.loadout.name, loadout.name)
  assert.deepEqual(dimImport.parseDimInput('https://dim.gg/abc1234/Equipped'), { kind: 'share', id: 'abc1234' })
  assert.equal(dimImport.parseDimInput('{bad json').kind, 'error')
  assert.equal(dimImport.parseDimInput('https://app.destinyitemmanager.com/loadouts').kind, 'error')

  const { md, skip } = dimImport.dimToMd(loadout, V)
  assert.deepEqual(skip, [], `real build round-trip should have no skipped items, got: ${skip.join(', ')}`)
  const sum = source.summary(md)
  const hd = source.head(md)
  assert.equal(sum.name, title.trim())
  assert.equal(sum.cls, cls)
  assert.equal(sum.branch, branch)
  assert.equal(hd['分支'], branch)
  assert.ok(fieldOf(md, '超能'), '超能 should survive round-trip')
  assert.ok(fieldOf(md, '星相'), '星相 should survive round-trip')
  assert.ok(fieldOf(md, '碎片'), '碎片 should survive round-trip')
  assert.ok(fieldOf(md, '神器'), '神器 should survive round-trip')
})

test('builds-dim: 4-piece armor set expansion and params.mods overflow/unknown skip', () => {
  const V = loadVocab()
  const setRow = (V.lists[V.slots['套装']] || []).find((r) => typeof r[7] === 'string' && r[7].startsWith('set:'))
  assert.ok(setRow, 'vocab must contain at least one set: armor set entry')
  const setHash = setRow[7].slice(4)

  const sep = V.sep
  const helmetMods = (V.lists[V.slots['护甲模组']] || []).filter(
    (r) => String(r[1] || '').split(sep)[0].trim() === '头盔' && r[7]
  )
  assert.ok(helmetMods.length >= 4, 'vocab must contain at least 4 helmet mods')

  const loadout = {
    name: '套装与模组边界测试',
    classType: 1,
    equipped: [],
    parameters: {
      setBonuses: { [setHash]: 4 },
      mods: [
        Number(helmetMods[0][7]),
        Number(helmetMods[1][7]),
        Number(helmetMods[2][7]),
        Number(helmetMods[3][7]),
        9999999999,
      ],
    },
  }
  const { md, skip } = dimImport.dimToMd(loadout, V)
  assert.equal(source.summary(md).name, '套装与模组边界测试')
  const setField = fieldOf(md, '套装')
  assert.ok(setField.includes('4 件') && setField.includes('2 件'), `4-piece set must expand to 4 件 and 2 件, got: ${setField}`)
  const headMods = fieldOf(md, '头盔').split('、').filter(Boolean)
  assert.equal(headMods.length, 3, 'helmet mods must cap at 3')
  assert.ok(skip.some((s) => s.includes('超出 3 格上限')), `4th helmet mod must be recorded in skip, got: ${JSON.stringify(skip)}`)
  assert.ok(skip.includes('护甲模组 #9999999999'), `unknown mod hash must be recorded in skip, got: ${JSON.stringify(skip)}`)

  const pieceMap = (V.dim && V.dim.piece) || {}
  const pieceHashes = Object.entries(pieceMap).filter(([, sh]) => sh === setHash).map(([ph]) => Number(ph))
  if (pieceHashes.length >= 4) {
    const byPiece = dimImport.dimToMd({
      name: '按件计数测试',
      classType: 1,
      equipped: pieceHashes.slice(0, 4).map((hash) => ({ hash })),
      parameters: {},
    }, V)
    const byPieceSet = fieldOf(byPiece.md, '套装')
    assert.ok(byPieceSet.includes('4 件') && byPieceSet.includes('2 件'), 'piece fallback must expand 4 pieces to 4 件 and 2 件')
  }
})

test('builds-dim: malformed stat paste input is safely rejected via allowlist map without throwing', () => {
  const formSrc = fs.readFileSync(path.join(site, 'builds/new/form.js'), 'utf8')
  assert.ok(
    formSrc.includes('Object.prototype.hasOwnProperty.call(statCells, m[1])'),
    'form.js must look up stat cells via allowlist map instead of CSS attribute selector interpolation'
  )
  assert.doesNotMatch(
    formSrc,
    /querySelector\([^)]*data-stat="\s*\+\s*m\[1\]/,
    'form.js must never interpolate untrusted pasted stat names into querySelector'
  )

  const statCells = Object.create(null)
  const STATS = ['生命', '近战', '手雷', '超能', '职业', '武器']
  for (const name of STATS) {
    statCells[name] = { dataset: { stat: name, mode: '~', a: '', b: '' } }
  }
  const clampStat = (raw) => {
    const n = parseInt(String(raw || '').trim(), 10)
    return Number.isNaN(n) ? '' : String(Math.max(0, Math.min(200, n)))
  }
  const skip = []
  const pasted = '手雷"] 100+ ｜ __proto__ 200 ｜ 手雷 abc ｜ 手雷 100+ ｜ 武器 150～200'
  for (const seg of pasted.split('｜').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\S+)\s*(.*)$/.exec(seg)
    const cell = m && Object.prototype.hasOwnProperty.call(statCells, m[1]) ? statCells[m[1]] : null
    if (!cell) { skip.push('六维：' + seg); continue }
    const v = (m[2] || '~').trim()
    let hit
    if (v === '~' || v === '') cell.dataset.mode = '~'
    else if ((hit = /^(\d+)\+$/.exec(v))) { cell.dataset.mode = '+'; cell.dataset.a = clampStat(hit[1]) }
    else if ((hit = /^(\d+)\s*[～~-]\s*(\d+)$/.exec(v))) {
      cell.dataset.mode = '-'
      cell.dataset.a = clampStat(hit[1])
      cell.dataset.b = clampStat(hit[2])
    } else if ((hit = /^(\d+)$/.exec(v))) { cell.dataset.mode = '='; cell.dataset.a = clampStat(hit[1]) }
    else { skip.push('六维：' + seg) }
  }
  assert.equal(statCells['手雷'].dataset.mode, '+')
  assert.equal(statCells['手雷'].dataset.a, '100')
  assert.equal(statCells['武器'].dataset.mode, '-')
  assert.equal(statCells['武器'].dataset.a, '150')
  assert.equal(statCells['武器'].dataset.b, '200')
  assert.deepEqual(skip, ['六维：手雷"] 100+', '六维：__proto__ 200', '六维：手雷 abc'])
})


function createMiniDom(html) {
  function camel(s) { return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase()) }
  function kebab(s) { return s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) }
  function decodeEnt(s) {
    return s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  }

  class MiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase()
      this.attrs = Object.create(null)
      this.children = []
      this.parentNode = null
      this._text = ''
      this.value = ''
      this.disabled = false
      this.offsetParent = null
      this.scrollHeight = 0
      this.scrollTop = 0
      this.scrollLeft = 0
      this._listeners = Object.create(null)
      this._styleVars = Object.create(null)
      this.style = new Proxy(this._styleVars, {
        get: (t, k) => {
          if (k === 'setProperty') return (p, v) => { t[p] = String(v) }
          if (k === 'getPropertyValue') return (p) => t[p] || ''
          return t[k] || ''
        },
        set: (t, k, v) => { t[k] = v; return true },
      })
      this.dataset = new Proxy(this, {
        get: (el, k) => {
          const ak = 'data-' + kebab(String(k))
          return Object.prototype.hasOwnProperty.call(el.attrs, ak) ? el.attrs[ak] : undefined
        },
        set: (el, k, v) => { el.attrs['data-' + kebab(String(k))] = String(v); return true },
        has: (el, k) => Object.prototype.hasOwnProperty.call(el.attrs, 'data-' + kebab(String(k))),
        deleteProperty: (el, k) => { delete el.attrs['data-' + kebab(String(k))]; return true },
      })
      const self = this
      this.classList = {
        _list() { return String(self.attrs.class || '').trim().split(/\s+/).filter(Boolean) },
        _save(arr) { self.attrs.class = arr.join(' ') },
        contains(c) { return this._list().includes(c) },
        add(...cs) {
          const l = this._list()
          for (const c of cs) if (c && !l.includes(c)) l.push(c)
          this._save(l)
        },
        remove(...cs) { this._save(this._list().filter((x) => !cs.includes(x))) },
        toggle(c, force) {
          const has = this.contains(c)
          const want = force === undefined ? !has : Boolean(force)
          if (want) this.add(c)
          else this.remove(c)
          return want
        },
      }
    }
    get id() { return this.attrs.id || '' }
    set id(v) { this.attrs.id = String(v) }
    get className() { return this.attrs.class || '' }
    set className(v) { this.attrs.class = String(v) }
    get type() { return this.attrs.type || (this.tagName === 'INPUT' ? 'text' : '') }
    set type(v) { this.attrs.type = String(v) }
    get hidden() { return Object.prototype.hasOwnProperty.call(this.attrs, 'hidden') }
    set hidden(v) {
      if (v) this.attrs.hidden = ''
      else delete this.attrs.hidden
    }
    get firstChild() { return this.children[0] || null }
    get textContent() {
      if (this.children.length) return this.children.map((c) => c.textContent).join('')
      return this._text
    }
    set textContent(v) {
      this.children = []
      this._text = String(v ?? '')
    }
    get innerHTML() { return this.textContent }
    set innerHTML(markup) {
      this.children = []
      this._text = ''
      parseInto(this, String(markup || ''))
    }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null }
    setAttribute(k, v) { this.attrs[k] = String(v) }
    removeAttribute(k) { delete this.attrs[k] }
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) }
    appendChild(child) {
      if (child.parentNode) child.remove()
      child.parentNode = this
      this.children.push(child)
      return child
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child)
      if (child.parentNode) child.remove()
      const idx = this.children.indexOf(ref)
      child.parentNode = this
      if (idx < 0) this.children.push(child)
      else this.children.splice(idx, 0, child)
      return child
    }
    remove() {
      if (!this.parentNode) return
      const idx = this.parentNode.children.indexOf(this)
      if (idx >= 0) this.parentNode.children.splice(idx, 1)
      this.parentNode = null
    }
    addEventListener(type, fn) {
      (this._listeners[type] = this._listeners[type] || []).push(fn)
    }
    dispatchEvent(ev) {
      let cur = this
      while (cur) {
        for (const fn of cur._listeners[ev.type] || []) fn(ev)
        cur = cur.parentNode
      }
    }
    matches(sel) { return matchSelector(this, sel) }
    closest(sel) {
      let cur = this
      while (cur) {
        if (cur.tagName && matchSelector(cur, sel)) return cur
        cur = cur.parentNode
      }
      return null
    }
    querySelectorAll(sel) {
      const out = []
      const walk = (n) => {
        for (const c of n.children) {
          if (matchSelector(c, sel)) out.push(c)
          walk(c)
        }
      }
      walk(this)
      return out
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  }

  function matchSimple(el, part) {
    let s = part.trim()
    while (s.includes(':not(')) {
      const idx = s.indexOf(':not(')
      let depth = 0
      let end = -1
      for (let i = idx + 4; i < s.length; i++) {
        if (s[i] === '(') depth++
        else if (s[i] === ')') { depth--; if (depth === 0) { end = i; break } }
      }
      const inner = s.slice(idx + 5, end)
      if (matchSimple(el, inner)) return false
      s = s.slice(0, idx) + s.slice(end + 1)
    }
    const tokens = s.match(/#[-\w]+|\.[-\w]+|\[[^\]]+\]|^[a-zA-Z][\w-]*/g) || []
    if (!tokens.length && s.trim()) return false
    for (const tok of tokens) {
      if (tok[0] === '#') {
        if (el.id !== tok.slice(1)) return false
      } else if (tok[0] === '.') {
        if (!el.classList.contains(tok.slice(1))) return false
      } else if (tok[0] === '[') {
        const m = /^\[([\w-]+)(?:([$^]?=)"([^"]*)")?\]$/.exec(tok)
        if (!m) return false
        const [, attr, op, val] = m
        if (!el.hasAttribute(attr)) return false
        const actual = el.getAttribute(attr)
        if (op === '=' && actual !== val) return false
        if (op === '$=' && !actual.endsWith(val)) return false
        if (op === '^=' && !actual.startsWith(val)) return false
      } else {
        if (el.tagName !== tok.toUpperCase()) return false
      }
    }
    return true
  }

  function matchCompound(el, sel) {
    const tokens = sel.trim().split(/\s*(>)\s*|\s+/).filter(Boolean)
    let i = tokens.length - 1
    if (!matchSimple(el, tokens[i])) return false
    i--
    let cur = el.parentNode
    while (i >= 0) {
      if (tokens[i] === '>') {
        i--
        if (!cur || !cur.tagName || !matchSimple(cur, tokens[i])) return false
        cur = cur.parentNode
        i--
      } else {
        while (cur && cur.tagName && !matchSimple(cur, tokens[i])) cur = cur.parentNode
        if (!cur || !cur.tagName) return false
        cur = cur.parentNode
        i--
      }
    }
    return true
  }

  function matchSelector(el, sel) {
    return sel.split(',').some((part) => matchCompound(el, part))
  }

  const VOID = new Set(['meta', 'link', 'input', 'img', 'br', 'hr', 'path', 'use'])
  function parseInto(rootEl, markup) {
    const stack = [rootEl]
    const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/g
    let m
    while ((m = re.exec(markup))) {
      const top = stack[stack.length - 1]
      if (m[1]) {
        const closeTag = m[1].toUpperCase()
        while (stack.length > 1) {
          const popped = stack.pop()
          if (popped.tagName === closeTag) break
        }
      } else if (m[2]) {
        const tag = m[2].toLowerCase()
        if (tag === 'script' || tag === 'style') continue
        const el = new MiniEl(tag)
        const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
        let am
        while ((am = attrRe.exec(m[3] || ''))) {
          const val = decodeEnt(am[2] ?? am[3] ?? am[4] ?? '')
          el.attrs[am[1]] = val
          if (am[1] === 'value') el.value = val
        }
        top.appendChild(el)
        if (!m[4] && !VOID.has(tag)) stack.push(el)
      } else if (m[5]) {
        const text = decodeEnt(m[5])
        if (!top.children.length) top._text += text
      }
    }
  }

  const docRoot = new MiniEl('document')
  const cleaned = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<svg[\s\S]*?<\/svg>/gi, '')
  parseInto(docRoot, cleaned)
  const doc = {
    body: docRoot.querySelector('body') || docRoot,
    head: docRoot.querySelector('head') || docRoot,
    currentScript: { dataset: {} },
    createElement: (tag) => new MiniEl(tag),
    getElementById: (id) => docRoot.querySelector('#' + id),
    querySelector: (sel) => docRoot.querySelector(sel),
    querySelectorAll: (sel) => docRoot.querySelectorAll(sel),
    addEventListener: () => {},
  }
  return { doc, camel }
}

async function bootRealForm(isSet, V) {
  const htmlPath = path.join(site, isSet ? 'builds/new/set/index.html' : 'builds/new/index.html')
  const { doc } = createMiniDom(fs.readFileSync(htmlPath, 'utf8'))
  const formSrc = fs.readFileSync(path.join(site, 'builds/new/form.js'), 'utf8')
  const dialect = require(path.join(site, 'admin/dialect.js'))
  const win = {
    starsideSource: source,
    starsideDialect: dialect,
    starsideVocab: V,
    addEventListener: () => {},
    scrollTo: () => {},
  }
  const box = {
    window: win,
    document: doc,
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    getComputedStyle: () => ({ color: '', paddingRight: '0', borderLeftWidth: '0', borderRightWidth: '0' }),
    URL,
  }
  box.globalThis = box
  const vm = require('node:vm')
  vm.createContext(box)
  vm.runInContext(formSrc, box, { filename: 'site/builds/new/form.js' })
  await win.starsideFormReady
  return { form: win.starsideForm, doc }
}

test('I4: form.js loads all real s29 builds with 0 dropped guns/#key misses and preserves 更新 date', async () => {
  const V = loadVocab()
  const catalog = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'site/builds/catalog.json.gz'))).toString('utf8'))
  const wantS29 = (catalog.builds || []).filter((b) => (b.season || catalog.season) === 's29').length
  const allBuilds = JSON.parse(execFileSync('python3', ['-c', `
import glob, json, os, sys
sys.path.insert(0, os.path.join(${JSON.stringify(root)}, 'tools'))
import migrate
out = []
for p in sorted(glob.glob(os.path.join(${JSON.stringify(root)}, 'references/builds/s29-*/*.json'))):
    out.append([os.path.relpath(p, ${JSON.stringify(root)}), migrate.write(migrate.load(p))])
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))

  assert.ok(allBuilds.length >= 250, `expected >=250 real s29 builds, got ${allBuilds.length}`)
  assert.equal(allBuilds.length, wantS29, `s29 source count (${allBuilds.length}) != catalog.json.gz (${wantS29})`)

  const solo = await bootRealForm(false, V)
  const setForm = await bootRealForm(true, V)
  const gunOrKeySkips = []
  const dateDrifts = []

  for (const [rel, md] of allBuilds) {
    const isSet = source.isSet(md)
    const { form } = isSet ? setForm : solo
    const skip = form.load(md)
    const bad = skip.filter((s) => /传说武器|Perk|异域武器|异域词条|推荐人/.test(s))
    if (bad.length) gunOrKeySkips.push(`${rel}: ${bad.join('; ')}`)

    const origDate = fieldOf(md, '更新')
    const outMd = form.read()
    const gotDate = fieldOf(outMd, '更新')
    if (origDate && gotDate !== origDate) {
      dateDrifts.push(`${rel}: ${origDate} -> ${gotDate}`)
    }
  }
  assert.deepEqual(gunOrKeySkips, [], `3 枪或 #key 失配静默丢失：\n${gunOrKeySkips.slice(0, 10).join('\n')}`)
  assert.deepEqual(dateDrifts, [], `未编辑直接 read() 不得篡改原更新日期：\n${dateDrifts.slice(0, 10).join('\n')}`)

  const multiAuthorMd = [
    '# 多推荐人测试',
    '',
    '推荐人：作者甲 | https://space.bilibili.com/1',
    '推荐人：作者乙 | https://space.bilibili.com/2',
    '描述：测试说明',
    '更新：2026.9.1',
    '场景：突袭',
    '强度：强力',
    '分支：烈日',
    '核心：星界夜鹰',
    '',
    '## 职业',
    '职业：猎人',
    '超能：黄金枪：神枪手',
    '',
    '## 护甲',
    '异域护甲：星界夜鹰',
  ].join('\n')
  const multiSkip = solo.form.load(multiAuthorMd)
  assert.equal(multiSkip.some((s) => s.includes('推荐人')), false, '多推荐人不得被丢弃')
  const roundMd = solo.form.read()
  assert.ok(roundMd.includes('推荐人：作者甲 | https://space.bilibili.com/1'))
  assert.ok(roundMd.includes('推荐人：作者乙 | https://space.bilibili.com/2'))
  assert.equal(fieldOf(roundMd, '更新'), '2026.9.1', '未编辑应保留原日期')

  const titleInput = solo.doc.querySelector('[data-key="配装名"]')
  titleInput.value = '改名后'
  titleInput.dispatchEvent({ type: 'input', target: titleInput, isComposing: false })
  assert.notEqual(fieldOf(solo.form.read(), '更新'), '2026.9.1', '实际编辑后应刷新更新日期')
})

test('shared.js mountForm exposes skip warnings and lint checks T.mech when enabled', async () => {
  const vm = require('node:vm')
  const sandbox = { console, module: { exports: {} }, window: {} }
  sandbox.window.starsideTerms = {
    terms: [], tokens: {}, classes: ['buff', 'deb-solar'], pageClasses: {},
    guard: [], items: [], keep: [], g6: [],
    mech: [['点燃', 'deb-solar', '烈日机制']],
  }
  vm.createContext(sandbox)
  for (const rel of ['admin/dialect.js', 'builds/source.js', 'admin/shared.js']) {
    vm.runInContext(fs.readFileSync(path.join(site, rel), 'utf8'), sandbox, { filename: rel })
  }
  const S = sandbox.window.starsideShared
  assert.ok(S.MSG['bad op'] && S.MSG['bad cols'] && S.MSG['bad reorder'] && S.MSG['empty forbidden'])

  const noMech = S.lint('触发点燃造成爆发。', { cols: 0, head: false }, false)
  assert.equal(noMech.warns.length, 0)
  const withMech = S.lint('触发点燃造成爆发。', { cols: 0, head: false }, false, null, true)
  assert.ok(withMech.warns.some((w) => w.includes('点燃') && w.includes('deb-solar')))

  let cbSkip = null
  const fakeWin = {
    starsideFormReady: Promise.resolve(),
    starsideForm: {
      review() {},
      load() { return ['传说武器：旧枪'] },
      read() { return '# 配装\n' },
    },
    document: { getElementById: () => null },
  }
  const base = await S.mountForm(fakeWin, '# 配装\n', true, (s) => { cbSkip = s })
  assert.equal(base, '# 配装\n')
  assert.deepEqual(Array.from(S.mountForm.lastSkip), ['传说武器：旧枪'])
  assert.deepEqual(Array.from(cbSkip), ['传说武器：旧枪'])
})
