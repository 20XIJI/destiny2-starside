'use strict'
const { execFileSync } = require('child_process')
const os = require('node:os')
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')
const { assert, fs, path, vm, root, site, test, readGz } = require('./harness.cjs')

const dimImport = require(path.join(site, 'builds/new/form.js'))
const source = require(path.join(site, 'builds/source.js'))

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

if (isMainThread) {
test('builds-dim: dim.py::loadout -> dimToMd -> source.js round-trip', () => {
  const V = readGz('builds/vocab.json.gz')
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
  const V = readGz('builds/vocab.json.gz')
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
}


function createMiniDom(html) {
  function kebab(s) { return s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) }
  function decodeEnt(s) {
    if (!s || !s.includes('&')) return s
    return s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  }

  const ATTR_INDEX = Object.assign(Object.create(null), {
    id: new Map(),
    'data-key': new Map(),
    'data-mirror': new Map(),
  })
  const INDEXED_ATTRS = Object.keys(ATTR_INDEX)
  function indexAdd(map, key, el) {
    if (!key) return
    let set = map.get(key)
    if (!set) { set = new Set(); map.set(key, set) }
    set.add(el)
  }
  function indexRemove(map, key, el) {
    if (!key) return
    const set = map.get(key)
    if (!set) return
    set.delete(el)
    if (!set.size) map.delete(key)
  }
  function syncSubtree(el, connected) {
    el._connected = connected
    const op = connected ? indexAdd : indexRemove
    for (let i = 0; i < INDEXED_ATTRS.length; i++) {
      const k = INDEXED_ATTRS[i]
      if (el.attrs[k]) op(ATTR_INDEX[k], el.attrs[k], el)
    }
    const ch = el.children
    for (let i = 0; i < ch.length; i++) syncSubtree(ch[i], connected)
  }
  function setClassAttr(el, raw) {
    el.attrs.class = raw
    if (!raw) { el._classSet = null; return }
    const s = new Set()
    const parts = raw.trim().split(/\s+/)
    for (let i = 0; i < parts.length; i++) if (parts[i]) s.add(parts[i])
    el._classSet = s.size ? s : null
  }
  function isDescendantOf(node, ancestor) {
    let cur = node.parentNode
    while (cur) {
      if (cur === ancestor) return true
      cur = cur.parentNode
    }
    return false
  }

  const selCache = new Map()
  function compileSimple(part) {
    let s = part.trim()
    let nots = null
    while (s.includes(':not(')) {
      const idx = s.indexOf(':not(')
      let depth = 0
      let end = -1
      for (let i = idx + 4; i < s.length; i++) {
        if (s[i] === '(') depth++
        else if (s[i] === ')') { depth--; if (depth === 0) { end = i; break } }
      }
      if (end < 0) return { impossible: true }
      const inner = compileSimple(s.slice(idx + 5, end))
      if (!nots) nots = []
      nots.push(inner)
      s = s.slice(0, idx) + s.slice(end + 1)
    }
    const tokens = s.match(/#[-\w]+|\.[-\w]+|\[[^\]]+\]|^[a-zA-Z][\w-]*/g) || []
    if (!tokens.length && s.trim()) return { impossible: true }
    let tag = null
    let ids = null
    let classes = null
    let attrs = null
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      const ch = tok[0]
      if (ch === '#') {
        if (!ids) ids = []
        ids.push(tok.slice(1))
      } else if (ch === '.') {
        if (!classes) classes = []
        classes.push(tok.slice(1))
      } else if (ch === '[') {
        const m = /^\[([\w-]+)(?:([$^]?=)"([^"]*)")?\]$/.exec(tok)
        if (!m) return { impossible: true }
        if (!attrs) attrs = []
        attrs.push({ attr: m[1], op: m[2] || '', val: m[3] || '' })
      } else {
        tag = tok.toUpperCase()
      }
    }
    return { impossible: false, tag, ids, classes, attrs, nots }
  }

  function splitTopLevel(str, sep) {
    const out = []
    let depthP = 0
    let depthB = 0
    let start = 0
    for (let i = 0; i < str.length; i++) {
      const c = str[i]
      if (c === '(') depthP++
      else if (c === ')') depthP--
      else if (c === '[') depthB++
      else if (c === ']') depthB--
      else if (c === sep && depthP === 0 && depthB === 0) {
        out.push(str.slice(start, i))
        start = i + 1
      }
    }
    out.push(str.slice(start))
    return out
  }

  function compileCompound(sel) {
    const trimmed = sel.trim()
    const tokens = []
    let depthP = 0
    let depthB = 0
    let cur = ''
    for (let i = 0; i < trimmed.length; i++) {
      const c = trimmed[i]
      if (c === '(') { depthP++; cur += c }
      else if (c === ')') { depthP--; cur += c }
      else if (c === '[') { depthB++; cur += c }
      else if (c === ']') { depthB--; cur += c }
      else if (depthP === 0 && depthB === 0 && (c === '>' || c === ' ' || c === '\t' || c === '\n' || c === '\r')) {
        if (cur) { tokens.push(cur); cur = '' }
        if (c === '>') tokens.push('>')
      } else {
        cur += c
      }
    }
    if (cur) tokens.push(cur)
    const steps = []
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (tokens[i] === '>') continue
      const direct = i > 0 && tokens[i - 1] === '>'
      steps.push({ simple: compileSimple(tokens[i]), direct })
    }
    const leftMost = steps[steps.length - 1]
    const anchorId = leftMost && leftMost.simple.ids && leftMost.simple.ids.length === 1
      ? leftMost.simple.ids[0] : null
    let anchorAttr = null
    if (!anchorId && steps.length === 1 && steps[0].simple.attrs) {
      for (const a of steps[0].simple.attrs) {
        if (a.op === '=' && (a.attr === 'data-key' || a.attr === 'data-mirror')) {
          anchorAttr = a
          break
        }
      }
    }
    return { steps, anchorId, anchorAttr }
  }

  function compileSelector(sel) {
    let compiled = selCache.get(sel)
    if (compiled) return compiled
    const branches = splitTopLevel(sel, ',').map(compileCompound)
    const singleBranch = branches.length === 1 ? branches[0] : null
    compiled = { branches, singleBranch }
    selCache.set(sel, compiled)
    return compiled
  }

  function matchCompiledSimple(el, rule) {
    if (rule.impossible) return false
    if (rule.tag !== null && el.tagName !== rule.tag) return false
    if (rule.ids !== null) {
      const eid = el.attrs.id || ''
      for (let i = 0; i < rule.ids.length; i++) if (eid !== rule.ids[i]) return false
    }
    if (rule.classes !== null) {
      const cs = el._classSet
      if (cs === null) return false
      for (let i = 0; i < rule.classes.length; i++) if (!cs.has(rule.classes[i])) return false
    }
    if (rule.attrs !== null) {
      const a = el.attrs
      for (let i = 0; i < rule.attrs.length; i++) {
        const { attr, op, val } = rule.attrs[i]
        if (!Object.prototype.hasOwnProperty.call(a, attr)) return false
        if (op) {
          const actual = a[attr]
          if (op === '=' && actual !== val) return false
          if (op === '$=' && !actual.endsWith(val)) return false
          if (op === '^=' && !actual.startsWith(val)) return false
        }
      }
    }
    if (rule.nots !== null) {
      for (let i = 0; i < rule.nots.length; i++) {
        if (matchCompiledSimple(el, rule.nots[i])) return false
      }
    }
    return true
  }

  function matchCompiledCompound(el, branch) {
    const steps = branch.steps
    if (!steps.length || !matchCompiledSimple(el, steps[0].simple)) return false
    let cur = el.parentNode
    for (let i = 1; i < steps.length; i++) {
      if (steps[i - 1].direct) {
        if (!cur || !cur.tagName || !matchCompiledSimple(cur, steps[i].simple)) return false
        cur = cur.parentNode
      } else {
        while (cur && cur.tagName && !matchCompiledSimple(cur, steps[i].simple)) cur = cur.parentNode
        if (!cur || !cur.tagName) return false
        cur = cur.parentNode
      }
    }
    return true
  }

  function matchCompiled(el, compiled) {
    const branches = compiled.branches
    for (let i = 0; i < branches.length; i++) {
      if (matchCompiledCompound(el, branches[i])) return true
    }
    return false
  }

  function resolveAnchor(compiled, root) {
    const sb = compiled.singleBranch
    if (!root._connected || !sb || (!sb.anchorId && !sb.anchorAttr)) return { walk: root }
    const set = sb.anchorId
      ? ATTR_INDEX.id.get(sb.anchorId)
      : ATTR_INDEX[sb.anchorAttr.attr].get(sb.anchorAttr.val)
    if (!set || !set.size) return { hit: null }
    if (set.size === 1) {
      const anchor = set.values().next().value
      if (sb.steps.length === 1) {
        return {
          hit: isDescendantOf(anchor, root) && matchCompiledSimple(anchor, sb.steps[0].simple)
            ? anchor : null,
        }
      }
      if (anchor === root || isDescendantOf(anchor, root)) return { walk: anchor }
      if (!isDescendantOf(root, anchor)) return { hit: null }
    }
    return { walk: root }
  }

  class MiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase()
      this.attrs = Object.create(null)
      this.children = []
      this.parentNode = null
      this._connected = false
      this._classSet = null
      this._text = ''
      this.value = ''
      this.disabled = false
      this.offsetParent = null
      this.scrollHeight = 0
      this.scrollTop = 0
      this.scrollLeft = 0
      this._listeners = null
      this._styleVars = null
      this._style = null
      this._dataset = null
      this._classList = null
    }
    get style() {
      if (!this._style) {
        this._styleVars = Object.create(null)
        this._style = new Proxy(this._styleVars, {
          get: (t, k) => {
            if (k === 'setProperty') return (p, v) => { t[p] = String(v) }
            if (k === 'getPropertyValue') return (p) => t[p] || ''
            return t[k] || ''
          },
          set: (t, k, v) => { t[k] = v; return true },
        })
      }
      return this._style
    }
    get dataset() {
      if (!this._dataset) {
        this._dataset = new Proxy(this, {
          get: (el, k) => {
            const ak = 'data-' + kebab(String(k))
            return Object.prototype.hasOwnProperty.call(el.attrs, ak) ? el.attrs[ak] : undefined
          },
          set: (el, k, v) => {
            const ak = 'data-' + kebab(String(k))
            el.setAttribute(ak, String(v))
            return true
          },
          has: (el, k) => Object.prototype.hasOwnProperty.call(el.attrs, 'data-' + kebab(String(k))),
          deleteProperty: (el, k) => { el.removeAttribute('data-' + kebab(String(k))); return true },
        })
      }
      return this._dataset
    }
    get classList() {
      if (!this._classList) {
        const self = this
        this._classList = {
          contains(c) { return self._classSet !== null && self._classSet.has(c) },
          add(...cs) {
            let changed = false
            for (const c of cs) {
              if (!c) continue
              if (!self._classSet) self._classSet = new Set()
              if (!self._classSet.has(c)) { self._classSet.add(c); changed = true }
            }
            if (changed) self.attrs.class = Array.from(self._classSet).join(' ')
          },
          remove(...cs) {
            if (!self._classSet) return
            let changed = false
            for (const c of cs) if (self._classSet.delete(c)) changed = true
            if (changed) {
              if (self._classSet.size) self.attrs.class = Array.from(self._classSet).join(' ')
              else { self._classSet = null; self.attrs.class = '' }
            }
          },
          toggle(c, force) {
            const has = this.contains(c)
            const want = force === undefined ? !has : Boolean(force)
            if (want) this.add(c)
            else this.remove(c)
            return want
          },
        }
      }
      return this._classList
    }
    get id() { return this.attrs.id || '' }
    set id(v) { this.setAttribute('id', v) }
    get className() { return this.attrs.class || '' }
    set className(v) { setClassAttr(this, String(v)) }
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
      if (this._connected && this.children.length) {
        for (let i = 0; i < this.children.length; i++) syncSubtree(this.children[i], false)
      }
      this.children = []
      this._text = String(v ?? '')
    }
    get innerHTML() { return this.textContent }
    set innerHTML(markup) {
      this.textContent = ''
      parseInto(this, String(markup || ''))
    }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null }
    setAttribute(k, v) {
      const s = String(v)
      if (k === 'class') { setClassAttr(this, s); return }
      const map = ATTR_INDEX[k]
      if (this._connected && map) {
        const prev = this.attrs[k] || ''
        if (prev !== s) { indexRemove(map, prev, this); indexAdd(map, s, this) }
      }
      this.attrs[k] = s
    }
    removeAttribute(k) {
      if (k === 'class') {
        this._classSet = null
        delete this.attrs.class
        return
      }
      const map = ATTR_INDEX[k]
      if (this._connected && map && this.attrs[k]) indexRemove(map, this.attrs[k], this)
      delete this.attrs[k]
    }
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) }
    appendChild(child) {
      if (child.parentNode) child.remove()
      child.parentNode = this
      this.children.push(child)
      if (this._connected) syncSubtree(child, true)
      return child
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child)
      if (child.parentNode) child.remove()
      const idx = this.children.indexOf(ref)
      child.parentNode = this
      if (idx < 0) this.children.push(child)
      else this.children.splice(idx, 0, child)
      if (this._connected) syncSubtree(child, true)
      return child
    }
    remove() {
      if (!this.parentNode) return
      const idx = this.parentNode.children.indexOf(this)
      if (idx >= 0) this.parentNode.children.splice(idx, 1)
      this.parentNode = null
      if (this._connected) syncSubtree(this, false)
    }
    addEventListener(type, fn) {
      if (!this._listeners) this._listeners = Object.create(null)
      ;(this._listeners[type] = this._listeners[type] || []).push(fn)
    }
    dispatchEvent(ev) {
      let cur = this
      while (cur) {
        const list = cur._listeners && cur._listeners[ev.type]
        if (list) for (let i = 0; i < list.length; i++) list[i](ev)
        cur = cur.parentNode
      }
    }
    matches(sel) { return matchCompiled(this, compileSelector(sel)) }
    closest(sel) {
      const compiled = compileSelector(sel)
      let cur = this
      while (cur) {
        if (cur.tagName && matchCompiled(cur, compiled)) return cur
        cur = cur.parentNode
      }
      return null
    }
    querySelectorAll(sel) {
      const compiled = compileSelector(sel)
      const res = resolveAnchor(compiled, this)
      if (!res.walk) return res.hit ? [res.hit] : []
      const out = []
      const walk = (n) => {
        const ch = n.children
        for (let i = 0; i < ch.length; i++) {
          const c = ch[i]
          if (matchCompiled(c, compiled)) out.push(c)
          if (c.children.length) walk(c)
        }
      }
      walk(res.walk)
      return out
    }
    querySelector(sel) {
      const compiled = compileSelector(sel)
      const res = resolveAnchor(compiled, this)
      if (!res.walk) return res.hit
      const walk = (n) => {
        const ch = n.children
        for (let i = 0; i < ch.length; i++) {
          const c = ch[i]
          if (matchCompiled(c, compiled)) return c
          if (c.children.length) {
            const hit = walk(c)
            if (hit) return hit
          }
        }
        return null
      }
      return walk(res.walk)
    }
  }

  const VOID = new Set(['meta', 'link', 'input', 'img', 'br', 'hr', 'path', 'use'])
  function parseInto(rootEl, markup) {
    if (!markup) return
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
        if (m[3]) {
          const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
          let am
          while ((am = attrRe.exec(m[3]))) {
            const val = decodeEnt(am[2] ?? am[3] ?? am[4] ?? '')
            if (am[1] === 'class') setClassAttr(el, val)
            else el.attrs[am[1]] = val
            if (am[1] === 'value') el.value = val
          }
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
  docRoot._connected = true
  const cleaned = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<svg[\s\S]*?<\/svg>/gi, '')
  parseInto(docRoot, cleaned)
  const doc = {
    body: docRoot.querySelector('body') || docRoot,
    head: docRoot.querySelector('head') || docRoot,
    currentScript: { dataset: {} },
    createElement: (tag) => new MiniEl(tag),
    getElementById: (id) => {
      const set = ATTR_INDEX.id.get(String(id))
      if (!set || !set.size) return null
      if (set.size === 1) return set.values().next().value
      return docRoot.querySelector('#' + id)
    },
    querySelector: (sel) => docRoot.querySelector(sel),
    querySelectorAll: (sel) => docRoot.querySelectorAll(sel),
    addEventListener: () => {},
  }
  return { doc }
}

async function bootRealForm(isSet, V, { fetch, guardLeave, importDialog } = {}) {
  const htmlPath = path.join(site, isSet ? 'builds/new/set/index.html' : 'builds/new/index.html')
  const { doc } = createMiniDom(fs.readFileSync(htmlPath, 'utf8'))
  const formSrc = fs.readFileSync(path.join(site, 'builds/new/form.js'), 'utf8')
  const dialect = require(path.join(site, 'admin/dialect.js'))
  const boundDialogs = []
  const win = {
    starsideSource: source,
    starsideDialect: dialect,
    starsideVocab: V,
    starsideBoot: { guardLeave },
    addEventListener: () => {},
    scrollTo: () => {},
  }
  const box = {
    window: win,
    document: doc,
    console,
    fetch,
    AbortController,
    setTimeout: (fn, ms, ...rest) => setTimeout(() => fn(...rest), ms).unref(),
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    getComputedStyle: () => ({ color: '', paddingRight: '0', borderLeftWidth: '0', borderRightWidth: '0' }),
    URL,
    __import: async (specifier) => {
      if (typeof importDialog === 'function') return importDialog(specifier)
      return { bindDialogDismiss: (dlg) => { boundDialogs.push(dlg) } }
    },
  }
  box.globalThis = box
  vm.createContext(box)
  const patchedSrc = formSrc.replace(/\bimport\(url\)/, '__import(url)')
  assert.notEqual(patchedSrc, formSrc, 'form.js must call dynamic import(url) inside getDialog()')
  vm.runInContext(patchedSrc, box, { filename: 'site/builds/new/form.js' })
  await win.starsideFormReady
  return { form: win.starsideForm, doc, boundDialogs }
}

async function interactiveForm(isSet, opts = {}) {
  const requests = []
  let dirty
  const { form, doc, boundDialogs } = await bootRealForm(isSet, readGz('builds/vocab.json.gz'), {
    importDialog: opts.importDialog,
    guardLeave(check) { dirty = check },
    // Even a cancelled request can have a response queued for delivery.
    fetch(url, init) {
      return new Promise((resolve, reject) => {
        requests.push({
          url, init, reject,
          respond(data, status = 200) {
            resolve(new Response(typeof data === 'string' ? data : JSON.stringify(data), { status }))
          },
        })
      })
    },
  })
  const el = (selector) => doc.querySelector(selector)
  const click = (selector) => {
    const target = el(selector)
    if (!target.disabled) target.dispatchEvent({ type: 'click', target })
  }
  const fill = (selector, value) => {
    const target = el(selector)
    target.value = value
    target.dispatchEvent({ type: 'input', target })
  }
  const dialog = el('#imp-dlg')
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false }
  el('#in').focus = () => {}
  const paste = (text) => {
    if (!dialog.open) click('#open-import')
    fill('#in', text)
    click('#do-import')
  }
  return { form, el, click, fill, requests, dirty, dialog, paste, boundDialogs }
}

async function runBuildBatch(builds, V, forms) {
  const solo = forms ? forms.solo : await bootRealForm(false, V)
  let setForm = forms ? forms.setForm : null
  const gunOrKeySkips = []
  const dateDrifts = []
  for (const [rel, md] of builds) {
    const isSet = source.isSet(md)
    if (isSet && !setForm) setForm = await bootRealForm(true, V)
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
  return { gunOrKeySkips, dateDrifts }
}

if (!isMainThread && workerData && workerData.buildsDimWorker) {
  runBuildBatch(workerData.builds, readGz('builds/vocab.json.gz'), null)
    .then((res) => parentPort.postMessage(res))
    .catch((err) => { throw err })
}

if (isMainThread) {
for (const isSet of [false, true]) {
  test(`forge: invalid import preserves the edited ${isSet ? 'collection and active member' : 'build'}`, async () => {
    const { form, el, click, fill, dirty, dialog, paste } = await interactiveForm(isSet)
    const title = '[data-key="配装名"]'
    if (isSet) {
      fill('[data-key="合集名"]', '我的合集')
      fill(title, '第一套')
      click('[data-set-add]')
    }
    fill(title, '未保存的配装')
    const before = form.read()
    const invalid = ['toString：foo', '# 标题\nvalueOf：bar']
    if (isSet) {
      for (const marker of ['', '合集：是\n']) {
        invalid.push(`# 其他合集\n${marker}# 一\n职业：猎人\n# 二\ntoString：foo`)
      }
    }
    for (const text of invalid) {
      paste(text)
      assert.equal(form.read(), before)
      assert.equal(el(title).value, '未保存的配装')
      assert.equal(dirty(), true)
      assert.equal(dialog.open, true)
      assert.match(el('#imp-tip').textContent, /未识别到有效/)
    }
    paste((isSet ? '# 新合集\n合集：是\n' : '') + '# 正常配装\ntoString：foo\nvalueOf：bar\n## 职业\n职业：猎人')
    assert.equal(dialog.open, false)
    assert.equal(el(title).value, '正常配装')
    assert.match(form.read(), /^职业：猎人/m)
  })
}

test('forge: cancelled and superseded DIM responses cannot change another import or member', async () => {
  const { form, el, click, requests, dialog, paste } = await interactiveForm(true)
  const share = (id) => {
    paste('https://dim.gg/' + id)
    const request = requests.shift()
    assert.equal(new URL(request.url).searchParams.get('shareId'), id)
    return request
  }
  const loadout = (name) => ({ loadout: { name, classType: 1, equipped: [] } })
  const cancelled = share('abc1234')
  click('[data-imp-close]')
  assert.equal(cancelled.init.signal.aborted, true)
  assert.equal(el('#do-import').disabled, false)
  const replaced = share('xyz1234')
  const current = share('xyz5678')
  const before = form.read()
  const loading = el('#imp-tip').textContent
  cancelled.respond(loadout('取消的配装'))
  replaced.reject(new Error('旧错误'))
  await new Promise(setImmediate)
  assert.equal(form.read(), before)
  assert.equal(dialog.open, true)
  assert.equal(el('#imp-tip').textContent, loading)
  assert.equal(el('#do-import').disabled, true)
  current.respond(loadout('本次配装'))
  await new Promise(setImmediate)
  assert.equal(el('[data-key="配装名"]').value, '本次配装')
  assert.equal(dialog.open, false)

  click('[data-set-add]')
  const previous = share('abc1234')
  click('[data-go="0"]')
  const switched = form.read()
  previous.respond(loadout('错误成员'))
  await new Promise(setImmediate)
  assert.equal(form.read(), switched)
  assert.equal(el('[data-key="配装名"]').value, '本次配装')
  assert.equal(el('#do-import').disabled, false)
  const failed = share('abc1234')
  failed.reject(new Error('本次错误'))
  await new Promise(setImmediate)
  assert.equal(el('#imp-tip').textContent, '本次错误')
  assert.equal(el('#do-import').disabled, false)
})

test('forge: a recommender in notes or review prose does not let an incomplete build through', async () => {
  const { form, fill, click, requests } = await interactiveForm(false)
  form.review(true)
  form.load('# 测试\n推荐人：甲\n场景：突袭\n强度：强力\n分支：烈日\n核心：星界夜鹰\n\n## 职业\n职业：猎人\n\n## 护甲\n异域护甲：星界夜鹰')
  fill('[data-key="推荐人"]', '')
  for (const field of ['注解', '审核意见']) {
    fill(`[data-key="${field}"]`, '推荐人：乙')
    assert.deepEqual(source.lacking(form.read()), ['推荐人'])
    click('#send')
    assert.equal(requests.length, 0)
    fill(`[data-key="${field}"]`, '')
  }
  fill('[data-key="推荐人"]', '甲')
  click('#send')
  assert.equal(JSON.parse(requests[0].init.body).md, form.read())
  requests[0].respond({ ok: 1 })
})

test('forge: submission acknowledges only the sent markdown, not edits made while pending', async () => {
  const { form, el, click, fill, requests, dirty } = await interactiveForm(false)
  form.load('# 初稿\n推荐人：甲\n场景：突袭\n强度：强力\n分支：烈日\n核心：星界夜鹰\n\n## 职业\n职业：猎人\n\n## 护甲\n异域护甲：星界夜鹰')
  const title = '[data-key="配装名"]'
  fill(title, '已投稿')
  const sent = form.read()
  assert.deepEqual(source.lacking(sent), [])
  click('#send')
  const first = requests.shift()
  assert.deepEqual(JSON.parse(first.init.body), { a: 'sub', md: sent })
  fill(title, '新修改')
  first.respond({ ok: 1 })
  await new Promise(setImmediate)
  assert.equal(dirty(), true)
  assert.match(el('#copy-tip').textContent, /未提交/)
  fill(title, '已投稿')
  assert.equal(dirty(), false)
  fill(title, '再投稿')
  const tip = el('#copy-tip')
  for (const [status, body, reason] of [
    [400, { error: '待审投稿过多，请稍后再试' }, /待审投稿过多，请稍后再试/],
    [502, '<html>Bad gateway</html>', /HTTP 502/],
    [500, { ok: 1 }, /HTTP 500/],
    [200, { error: '拒绝' }, /拒绝/],
    [200, {}, /响应格式错误/],
    [200, { ok: 0 }, /响应格式错误/],
  ]) {
    click('#send')
    requests.shift().respond(body, status)
    await new Promise(setImmediate)
    assert.match(tip.textContent, /投稿失败/)
    assert.match(tip.textContent, reason)
    assert.equal(dirty(), true)
    assert.equal(el('#send').disabled, false)
  }
  click('#send')
  requests.shift().respond({ ok: 1, dup: 1, updates: 1 })
  await new Promise(setImmediate)
  assert.equal(dirty(), false)
  assert.match(tip.textContent, /相同内容.*已收到/)
  assert.doesNotMatch(tip.textContent, /更新/)
})

test('I4: form.js loads all real s29 builds with 0 dropped guns/#key misses and preserves 更新 date', async () => {
  const V = readGz('builds/vocab.json.gz')
  const catalog = readGz('builds/catalog.json.gz')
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

  const envWorkers = Number(process.env.STARSIDE_DIM_WORKERS || 0)
  const capWorkers = envWorkers >= 1 ? Math.min(6, Math.floor(envWorkers)) : 4
  const workers = Math.max(1, Math.min(capWorkers, os.cpus().length, Math.ceil(allBuilds.length / 50)))
  const gunOrKeySkips = []
  const dateDrifts = []
  let solo
  if (workers === 1) {
    solo = await bootRealForm(false, V)
    const res = await runBuildBatch(allBuilds, V, { solo })
    gunOrKeySkips.push(...res.gunOrKeySkips)
    dateDrifts.push(...res.dateDrifts)
  } else {
    const chunks = Array.from({ length: workers }, () => [])
    const loads = Array.from({ length: workers }, () => 0)
    const bySize = allBuilds.slice().sort((a, b) => b[1].length - a[1].length)
    for (const item of bySize) {
      let best = 0
      for (let k = 1; k < workers; k++) if (loads[k] < loads[best]) best = k
      chunks[best].push(item)
      loads[best] += item[1].length
    }
    const settled = await Promise.all([
      bootRealForm(false, V),
      ...chunks.map((chunk) => new Promise((resolve, reject) => {
        const w = new Worker(__filename, { workerData: { buildsDimWorker: true, builds: chunk } })
        w.once('message', resolve)
        w.once('error', reject)
        w.once('exit', (code) => {
          if (code !== 0) reject(new Error(`builds-dim worker exited with code ${code}`))
        })
      })),
    ])
    solo = settled[0]
    for (let i = 1; i < settled.length; i++) {
      gunOrKeySkips.push(...settled[i].gunOrKeySkips)
      dateDrifts.push(...settled[i].dateDrifts)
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
  const sandbox = { console, module: { exports: {} }, window: {} }
  sandbox.window.starsideTerms = {
    terms: [], tokens: {}, classes: ['buff', 'deb-solar'], pageClasses: {},
    guard: [], items: [], keep: [], g3: [],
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

test('builds-dim: dimToMd prefers elements/class-abilities and skips cross-artifact mod hashes', () => {
  const V = readGz('builds/vocab.json.gz')
  const thrusterCa = (V.lists[V.slots['职业技能']] || []).find((r) => r[0] === '推进器' && r[2] === 'elements/class-abilities')
  assert.ok(thrusterCa && thrusterCa[7], 'vocab must include 推进器 on elements/class-abilities')
  const titanSub = Object.entries((V.dim && V.dim.sub) || {}).find(([, v]) => v[0] === '泰坦' && v[1] === '电弧')
  assert.ok(titanSub, 'vocab.dim.sub must include 泰坦·电弧')

  const artRows = V.lists[V.slots['神器']] || []
  const byHash = new Map()
  for (const r of artRows) {
    if (!r[7]) continue
    const list = byHash.get(r[7]) || []
    list.push(r)
    byHash.set(r[7], list)
  }
  const artEntries = Object.entries((V.dim && V.dim.art) || {})
  let wrongArtHash = null
  let chosenArt = null
  for (const [artHash, artName] of artEntries) {
    const other = artRows.find((r) => r[7] && !String(r[1] || '').startsWith(artName) && !byHash.get(r[7]).some((x) => String(x[1] || '').startsWith(artName)))
    if (other) {
      chosenArt = { artHash, artName }
      wrongArtHash = other[7]
      break
    }
  }
  assert.ok(chosenArt && wrongArtHash, 'must find a mod hash belonging only to another artifact')

  const { md, skip } = dimImport.dimToMd({
    name: '职业技能与神器校验',
    classType: 0,
    equipped: [
      { hash: Number(titanSub[0]), socketOverrides: { 0: Number(thrusterCa[7]) } },
      { hash: Number(chosenArt.artHash), socketOverrides: { 0: Number(wrongArtHash) } },
    ],
  }, V)
  assert.equal(fieldOf(md, '职业技能'), `${thrusterCa[0]}#${thrusterCa[7]}`)
  assert.equal(fieldOf(md, '模组'), '')
  assert.ok(skip.includes(`神器模组 #${wrongArtHash}`), `cross-artifact mod hash must be skipped, got: ${JSON.stringify(skip)}`)
})

test('forge: #imp-dlg binds dismiss cleanly and retries after dynamic import failure', async () => {
  let attempts = 0
  const bound = []
  const origError = console.error
  const errors = []
  console.error = (...args) => { errors.push(args) }
  try {
    const ui = await interactiveForm(false, {
      importDialog: async () => {
        attempts++
        if (attempts === 1) throw new Error('transient import failure')
        return { bindDialogDismiss: (dlg) => { bound.push(dlg) } }
      },
    })
    ui.click('#open-import')
    await new Promise((r) => setImmediate(r))
    assert.equal(attempts, 1)
    assert.equal(bound.length, 0)
    assert.equal(errors.length, 1)
    ui.click('#open-import')
    await new Promise((r) => setImmediate(r))
    assert.equal(attempts, 2)
    assert.deepEqual(bound, [ui.dialog])
  } finally {
    console.error = origError
  }
})

test('dim: 女王兰香炉 keeps 瓦解能量球 and 群敌飞梭 across all s29 builds', () => {
  const V = readGz('builds/vocab.json.gz')
  const S = readGz('builds/shards/s29.json.gz')
  const D = V.dim || {}
  let checked = 0
  for (const [slug, b] of Object.entries(S.builds || {})) {
    for (const m of (b.members || [])) {
      if (!m.dim) continue
      const all = (m.dim.equipped || []).concat(m.dim.unequipped || [])
      const art = all.find((it) => it && D.art && D.art[String(it.hash)] === '女王兰香炉')
      if (!art) continue
      const vals = Object.values(art.socketOverrides || {}).map(String)
      const wantOrb = vals.includes('3585856464')
      const wantTangle = vals.includes('2596646301')
      if (!wantOrb && !wantTangle) continue
      checked++
      const { md, skip } = dimImport.dimToMd(m.dim, V)
      if (wantOrb) {
        assert.ok(md.includes('瓦解能量球#51032919'), `${slug} lost 瓦解能量球 (${JSON.stringify(skip)})`)
      }
      if (wantTangle) {
        assert.ok(md.includes('群敌飞梭#1328115224'), `${slug} lost 群敌飞梭 (${JSON.stringify(skip)})`)
      }
    }
  }
  assert.ok(checked >= 20, `expected >=20 女王兰香炉 builds with 瓦解能量球/群敌飞梭, got ${checked}`)
})
}
