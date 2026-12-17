'use strict'
const {
  assert, fs, path, vm, root, site,
  test: harnessTest, funcSource, readGz, loadPinyin,
} = require('./harness.cjs')

const runTest = process.execArgv.includes('--test')
  ? require('node:test').test
  : harnessTest

const dialect = require(path.join(site, 'admin/dialect.js'))
const dialectSrc = fs.readFileSync(path.join(site, 'admin/dialect.js'), 'utf8')
const sharedSrc = fs.readFileSync(path.join(site, 'admin/shared.js'), 'utf8')
const studioSrc = fs.readFileSync(path.join(site, 'admin/edit-studio.js'), 'utf8')
const STD_GLOBALS = { console, Promise, Map, Set, Array, Object, Number, String, RegExp, Boolean, Math, Date, Error, JSON }
const VOID_TAGS = new Set(['BR', 'IMG', 'HR', 'META', 'LINK', 'INPUT', 'COL', 'AREA', 'BASE', 'SOURCE', 'WBR'])
const RICH_VOIDS = new Set(['BR', 'IMG'])
const KEYS_DEMO_HTML = `
    <link rel="stylesheet" href="../assets/site.css">
    <div class="site-head"><nav class="site-nav"><span aria-current="page">白弹紫枪</span></nav></div>
    <main data-src="keys/legendary-primary" data-src-hash="h1">
      <section class="block"><h2 class="sect-label" data-b="1">自动步枪</h2></section>
    </main>`
const KEYS_DEMO_MD = '# 白弹紫枪\n## 自动步枪\nitem:1111111111  枪甲\nitem:2222222222  枪乙'

function loadStudio(sandbox) {
  vm.createContext(sandbox)
  if (!sandbox.window.starsideDialect) {
    vm.runInContext(dialectSrc, sandbox, { filename: 'site/admin/dialect.js' })
  }
  if (!sandbox.window.starsideShared) {
    vm.runInContext(sharedSrc, sandbox, { filename: 'site/admin/shared.js' })
  }
  vm.runInContext(studioSrc, sandbox, { filename: 'site/admin/edit-studio.js' })
  return sandbox.window.starsideEditStudio
}

const studio = loadStudio({ window: { starsideDialect: dialect }, ...STD_GLOBALS })
const E = studio.engine

function unescHtml(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
}

function populateHtml(rootNode, html, opts) {
  const voids = opts.voids || VOID_TAGS
  const append = opts.append || ((p, c) => p.childNodes.push(c))
  const createText = opts.createText || ((v) => ({ nodeType: 3, nodeValue: v }))
  const cleaned = opts.clean
    ? html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
    : html
  const stack = [rootNode]
  const re = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g
  let m
  while ((m = re.exec(cleaned))) {
    const parent = stack[stack.length - 1]
    if (m[4] !== undefined) {
      append(parent, createText(unescHtml(m[4])))
      continue
    }
    const tag = m[2].toUpperCase()
    if (m[1] === '/') {
      while (stack.length > 1 && stack[stack.length - 1].tagName !== tag) stack.pop()
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs = {}
    const attrRe = /([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g
    let am
    while ((am = attrRe.exec(m[3] || ''))) {
      attrs[am[1]] = am[2] !== undefined ? unescHtml(am[2]) : (am[3] !== undefined ? unescHtml(am[3]) : '')
    }
    const el = opts.createEl(tag, attrs, parent)
    append(parent, el)
    if (!voids.has(tag) && !/\/\s*$/.test(m[3] || '')) stack.push(el)
  }
  return rootNode
}

function parseRichHtml(html) {
  const rootNode = { nodeType: 1, tagName: 'DIV', attrs: {}, childNodes: [], getAttribute: () => null, classList: { contains: () => false } }
  return populateHtml(rootNode, html, {
    voids: RICH_VOIDS,
    createEl(tag, attrs) {
      const clsSet = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean))
      return {
        nodeType: 1,
        tagName: tag,
        attrs,
        childNodes: [],
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null },
        classList: { contains(c) { return clsSet.has(c) } },
      }
    },
  })
}

function collectDocStrings(relPath) {
  const lines = fs.readFileSync(path.join(root, relPath), 'utf8').split('\n')
  const out = []
  for (const line of lines) {
    if (!line.trim()) continue
    if (line.startsWith('|')) {
      if (/^\|[-:| ]*-[-:| ]*\|$/.test(line.trim()) || /^\|\s*==/.test(line.trim())) continue
      const sp = dialect.cellSpans(line)
      if (sp) sp.forEach(([a, b]) => out.push({ text: line.slice(a, b), inCell: true }))
    } else if (!/^[\u4e00-\u9fff]{1,6}(（[^）]*）)?：/.test(line) && !line.startsWith('#')) {
      out.push({ text: line, inCell: false })
    }
  }
  return out
}

runTest('I8: WYSIWYG DOM <-> Starside Dialect lossless round-trip across 4 real corpora', () => {
  const corpora = [
    ...collectDocStrings('references/docs/boss-hp.md'),
    ...collectDocStrings('references/docs/raid-crotas-end.md'),
  ]
  for (const gzRel of ['assets/rec/exotic-weapon.json.gz', 'assets/rec/legendary-primary.json.gz']) {
    const pack = readGz(gzRel)
    for (const row of pack.e || []) {
      if (typeof row[2] === 'string' && row[2]) {
        corpora.push({ text: row[2], inCell: true })
      }
    }
  }
  assert.ok(corpora.length > 900, `语料条数异常：仅 ${corpora.length} 条`)

  let checked = 0
  for (const item of corpora) {
    const html = E.dialectToRichHtml(item.text, { here: '../../' })
    const dom = parseRichHtml(html)
    const back = E.richElToDialect(dom, { lineBreak: item.inCell ? '\\\\' : '\n' })
    assert.equal(back, item.text, `往返不等价：\n原：${item.text}\n后：${back}\nHTML：${html}`)
    checked++
  }
  assert.equal(checked, corpora.length)

  // Complex synthetic constructs: bold, strike, link-with-token, icon, nested-span prevention
  const synth = [
    '**{el-solar|烈日}**与~~旧数值~~和[{exotic|坏疽}](../weapons/index.html?w=1034055198)',
    '![](../../assets/icons/52e8bb636771f4731da3f73f06fcad04.webp) {el-arc|电弧} · 武器\\\\第二行',
    '段落一\\\\ \\\\ 段落二',
  ]
  for (const s of synth) {
    const back = E.richElToDialect(parseRichHtml(E.dialectToRichHtml(s, { here: '../../' })), { lineBreak: '\\\\' })
    assert.equal(back, s)
  }

  // Whole-cell wrapper with inner token (valid in Starside dialect, e.g. boss-hp.md) round-trips cleanly
  const wholeNested = '{res|对{orb|非超能}伤害 35% 减伤}'
  assert.equal(E.richElToDialect(parseRichHtml(E.dialectToRichHtml(wholeNested, { here: '' })), { lineBreak: '\\\\' }), wholeNested)

  // Non-whole nested token flattening prevents illegal nested spans
  const nestedHtml = E.dialectToRichHtml('前缀 {el-arc|外层{el-solar|内层}}', { here: '' })
  assert.doesNotMatch(nestedHtml, /<span[^>]*data-tok[^>]*>[^<]*<span[^>]*data-tok/)
  assert.equal(E.richElToDialect(parseRichHtml(nestedHtml), { lineBreak: '\\\\' }), '前缀 {el-arc|外层内层}')

  // Perk chips lossless round-trip
  const perkSample = '{perk|医治}\\\\~~{perk|旧词条}~~\\\\{perk|燃烧野心}'
  assert.equal(E.serializePerkChips(E.parsePerkChips(perkSample), 'perk'), perkSample)

  // Auto-fix G1 / G2 / G3 / bare pipe (hits real window.starsideShared.lint)
  const T = readGz('admin/terms.json.gz').data
  const g1Sample = T.terms.find((row) => Array.isArray(row[2]) && row[2].length && row[1])
  assert.ok(g1Sample, 'terms.json.gz 应包含带禁用词与着色的词条')
  const wrongTok = g1Sample[1] === 'el-void' ? 'el-arc' : 'el-void'
  const dirty = `使用 ${g1Sample[2][0]} | 测试 {${wrongTok}|${g1Sample[0]}}`
  const issues = E.lintDialect(dirty, { inCell: true, okClasses: T.classes }, T)
  assert.ok(issues.some((x) => x.msg.includes('半角竖线')))
  assert.ok(issues.some((x) => x.msg.includes(g1Sample[2][0])))
  assert.ok(issues.some((x) => x.msg.includes(g1Sample[0]) && x.msg.includes(wrongTok)))
  const fixed = E.autoFixAll(dirty, { inCell: true, okClasses: T.classes }, T)
  assert.ok(!fixed.includes(' | '), '半角竖线应转为全角｜')
  assert.ok(fixed.includes(`{${g1Sample[1]}|${g1Sample[0]}}`), '禁用词应纠正并修正为正确着色')
  const nestedIssues = E.lintDialect('前缀 {el-arc|外层{el-solar|内层}}', { okClasses: T.classes }, T)
  assert.ok(nestedIssues.some((x) => x.msg.includes('嵌套')), 'shared.lint 应拦下非法嵌套着色')
  const unclosedIssues = E.lintDialect('缺少右括号 {el-arc|电弧', { okClasses: T.classes }, T)
  assert.ok(unclosedIssues.some((x) => x.msg.includes('闭合')), 'shared.lint 应拦下未闭合花括号')

  // Reorder block detection on keys/legendary-primary, docs/pve-farming, and exclusion of artifact-mods/armor-sets
  const legLines = fs.readFileSync(path.join(root, 'references/keys/legendary-primary.md'), 'utf8').split('\n')
  const legBlocks = E.findReorderBlocks(legLines, 'keys/legendary-primary')
  assert.ok(legBlocks.length >= 5, 'legendary-primary 应识别出多个可排序枪型分节')
  const pveLines = fs.readFileSync(path.join(root, 'references/docs/pve-farming.md'), 'utf8').split('\n')
  const pveBlocks = E.findReorderBlocks(pveLines, 'docs/pve-farming')
  assert.ok(pveBlocks.length >= 2 && pveBlocks.every((b) => b.kind === 'cards'))
  assert.deepEqual(Array.from(E.findReorderBlocks(legLines, 'keys/artifact-mods')), [])
  assert.deepEqual(Array.from(E.findReorderBlocks(legLines, 'keys/armor-sets')), [])
})

// Minimal DOM tree builder for real HTML pages (boss-hp, raid-guides, etc.)
function parseHtmlDom(html) {
  function makeEl(tag, attrs, parent) {
    const clsList = String(attrs.class || '').split(/\s+/).filter(Boolean)
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      attrs: { ...attrs },
      parentElement: parent || null,
      parentNode: parent || null,
      childNodes: [],
      get children() { return this.childNodes.filter((c) => c.nodeType === 1) },
      get firstElementChild() { return this.children[0] || null },
      get previousElementSibling() {
        if (!this.parentElement) return null
        const kids = this.parentElement.children
        const i = kids.indexOf(this)
        return i > 0 ? kids[i - 1] : null
      },
      get nextElementSibling() {
        if (!this.parentElement) return null
        const kids = this.parentElement.children
        const i = kids.indexOf(this)
        return i >= 0 && i + 1 < kids.length ? kids[i + 1] : null
      },
      get cellIndex() {
        if (!this.parentElement) return -1
        return this.parentElement.children.indexOf(this)
      },
      get textContent() {
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('')
      },
      set textContent(v) { this.childNodes = [{ nodeType: 3, nodeValue: String(v) }] },
      get innerHTML() { return this._rawHtml || this.textContent },
      set innerHTML(v) {
        this._rawHtml = String(v)
        const parsed = parseHtmlDom(String(v))
        this.childNodes = parsed.childNodes
        this.childNodes.forEach((c) => { c.parentElement = this; c.parentNode = this })
      },
      get className() { return Array.from(this.classList._set).join(' ') },
      set className(v) {
        this.classList._set = new Set(String(v || '').split(/\s+/).filter(Boolean))
        this.attrs.class = String(v || '')
      },
      classList: {
        _set: new Set(clsList),
        contains(c) { return this._set.has(c) },
        add(...cs) { cs.forEach((c) => this._set.add(c)) },
        remove(...cs) { cs.forEach((c) => this._set.delete(c)) },
        toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c) },
      },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) },
      setAttribute(k, v) { this.attrs[k] = String(v) },
      focus() {},
      addEventListener(type, listener) {
        this.events ||= new EventTarget()
        this.events.addEventListener(type, listener)
      },
      dispatchEvent(event) { return this.events.dispatchEvent(event) },
      removeAttribute(k) { delete this.attrs[k] },
      appendChild(c) { c.parentElement = this; c.parentNode = this; this.childNodes.push(c); return c },
      insertBefore(c, ref) {
        c.parentElement = this
        c.parentNode = this
        const idx = ref ? this.childNodes.indexOf(ref) : -1
        if (idx >= 0) this.childNodes.splice(idx, 0, c)
        else this.childNodes.push(c)
        return c
      },
      get nextSibling() {
        if (!this.parentElement) return null
        const i = this.parentElement.childNodes.indexOf(this)
        return i >= 0 && i + 1 < this.parentElement.childNodes.length ? this.parentElement.childNodes[i + 1] : null
      },
      remove() {
        if (!this.parentElement) return
        const i = this.parentElement.childNodes.indexOf(this)
        if (i >= 0) this.parentElement.childNodes.splice(i, 1)
      },
      removeChild(c) { c.remove(); return c },
      cloneNode() {
        const copy = makeEl(this.tagName, this.attrs, null)
        copy.classList._set = new Set(this.classList._set)
        this.childNodes.forEach((c) => {
          if (c.nodeType === 3) copy.childNodes.push({ nodeType: 3, nodeValue: c.nodeValue })
          else copy.appendChild(c.cloneNode(true))
        })
        return copy
      },
      matches(sel) {
        return sel.split(',').some((part) => matchSimple(this, part.trim()))
      },
      closest(sel) {
        let cur = this
        while (cur && cur.nodeType === 1) {
          if (cur.matches(sel)) return cur
          cur = cur.parentElement
        }
        return null
      },
      querySelectorAll(sel) {
        const res = []
        const walk = (n) => {
          for (const c of n.children) {
            if (c.matches(sel)) res.push(c)
            walk(c)
          }
        }
        walk(this)
        return res
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null },
    }
    return node
  }

  function matchSimple(el, sel) {
    if (!sel) return false
    const parts = sel.split(/\s+/)
    const last = parts[parts.length - 1]
    if (!matchAtom(el, last)) return false
    if (parts.length === 1) return true
    let cur = el.parentElement
    for (let i = parts.length - 2; i >= 0; i--) {
      let ok = false
      while (cur) {
        if (matchAtom(cur, parts[i])) { ok = true; cur = cur.parentElement; break }
        cur = cur.parentElement
      }
      if (!ok) return false
    }
    return true
  }

  function matchAtom(el, atom) {
    const notM = /:not\(([^)]+)\)/.exec(atom)
    if (notM) {
      if (matchAtom(el, notM[1])) return false
      atom = atom.replace(notM[0], '')
    }
    const attrRe = /\[([\w-]+)(?:="([^"]*)")?\]/g
    let am
    while ((am = attrRe.exec(atom))) {
      if (!el.hasAttribute(am[1])) return false
      if (am[2] !== undefined && el.getAttribute(am[1]) !== am[2]) return false
    }
    atom = atom.replace(attrRe, '')
    const idM = /#([\w-]+)/.exec(atom)
    if (idM) {
      if (el.getAttribute('id') !== idM[1]) return false
      atom = atom.replace(idM[0], '')
    }
    const clsRe = /\.([\w-]+)/g
    let cm
    while ((cm = clsRe.exec(atom))) {
      if (!el.classList.contains(cm[1])) return false
    }
    const tag = atom.replace(clsRe, '').trim()
    if (tag && tag !== '*' && el.tagName !== tag.toUpperCase()) return false
    return true
  }

  return populateHtml(makeEl('DOCUMENT', {}, null), html, { clean: true, createEl: makeEl })
}

function mountStudioDom(dom, bridge, opts = {}) {
  const store = opts.store || {}
  const mainEl = dom.querySelector('main')
  const bodyEl = opts.attachBody === false ? null : (mainEl && mainEl.parentElement)
  const docObj = {
    querySelector: (s) => dom.querySelector(s),
    querySelectorAll: (s) => dom.querySelectorAll(s),
    createElement: (tag) => parseHtmlDom(`<${tag}></${tag}>`).children[0],
    body: {
      classList: { toggle() {}, add() {}, remove() {} },
      insertBefore(n, ref) { return bodyEl ? bodyEl.insertBefore(n, ref) : undefined },
      appendChild(n) { return bodyEl ? bodyEl.appendChild(n) : undefined },
      firstChild: bodyEl ? (bodyEl.childNodes[0] || null) : null,
    },
    documentElement: { style: { setProperty() {}, removeProperty() {} }, clientWidth: 1280 },
  }
  const winObj = { starsideDialect: dialect, innerWidth: 1280, ...opts.win }
  const stApi = loadStudio({
    window: winObj,
    document: docObj,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v) },
      removeItem: (k) => { delete store[k] },
    },
    setTimeout, clearTimeout,
    ...STD_GLOBALS,
  })
  if (opts.autoMount !== false) stApi.mount(bridge)
  return { studio: stApi, store, win: winObj }
}

function loadEditCoreWithDom(html) {
  const dom = parseHtmlDom(html)
  let capturedBridge = null
  const document = {
    querySelector: (s) => dom.querySelector(s),
    querySelectorAll: (s) => dom.querySelectorAll(s),
    createElement: (tag) => parseHtmlDom(`<${tag}></${tag}>`).children[0],
    head: { appendChild() {} },
    body: { classList: { toggle() {}, add() {}, remove() {} }, appendChild() {} },
    addEventListener() {},
  }
  const win = {
    starsideDialect: dialect,
    starsideSource: {},
    starsideShared: {
      tokenExpired: () => false,
      tok: () => '',
      say: (e) => e.message,
      call: () => Promise.resolve({ lv: 0 }),
    },
    starsideEditStudio: {
      mount(b) { capturedBridge = b },
      unmount() {},
      paintDrafts() {},
    },
    addEventListener() {},
  }
  const editSrc = fs.readFileSync(path.join(site, 'admin/edit.js'), 'utf8')
    .replace(
      "call('me').then(boot, function (e) {",
      "window.__editBridge = buildBridge();\n  call('me').then(boot, function (e) {"
    )
  const sandbox = {
    window: win,
    document,
    localStorage: { getItem: () => '', setItem() {}, removeItem() {} },
    fetch: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ lv: 0 }) }),
    atob, setTimeout, clearTimeout,
    ...STD_GLOBALS,
  }
  vm.createContext(sandbox)
  vm.runInContext(editSrc, sandbox, { filename: 'site/admin/edit.js' })
  return { bridge: win.__editBridge || capturedBridge, dom }
}

runTest('I9: 100% locator resolution across all 504 cells of boss-hp.md under stale hash + exact hash + re-editing approved cell', () => {
  const bossHtml = fs.readFileSync(path.join(site, 'boss-hp/index.html'), 'utf8')
  const bossMd = fs.readFileSync(path.join(root, 'references/docs/boss-hp.md'), 'utf8')
  const { bridge, dom } = loadEditCoreWithDom(bossHtml)
  bridge.decode()

  const allDomCells = dom.querySelectorAll('main table td, main table th')
  const editableCells = bridge.targets().filter((n) => n.tagName === 'TD' || n.tagName === 'TH')
  const mdLines = bossMd.split('\n').filter((l) => l.startsWith('|') && !/^\|[-:| ]+\|$/.test(l.trim()))
  const totalMdCells = mdLines.reduce((acc, l) => acc + dialect.cells(l), 0)
  const omittedRowspan = mdLines.filter((l) => {
    const sp = dialect.cellSpans(l)
    return sp && l.slice(sp[0][0], sp[0][1]).trim() === ''
  }).length
  assert.equal(totalMdCells, 504, 'boss-hp.md 应有 504 格')
  assert.equal(allDomCells.length + omittedRowspan, totalMdCells, 'DOM 格数 + rowspan 省略格应等于 504')
  assert.ok(editableCells.length >= 464, `可编辑格数异常：${editableCells.length}`)
  const tableCells = allDomCells

  // 1. Exact hash: S.hash === PAGE_HASH -> 100% resolve + exact (blk, cell) proposals on duplicate '近'
  bridge.S.md = bossMd
  bridge.S.lines = bossMd.split('\n')
  bridge.S.hash = bridge.PAGE_HASH
  bridge.S.pend = []
  bridge.S.done = []
  bridge.unshade()

  const nearCells = tableCells.filter((c) => bridge.original(c) === '近')
  assert.ok(nearCells.length > 20, 'boss-hp 应有大量重复的「近」单元格')
  const firstNearAt = bridge.resolve(nearCells[0])
  assert.ok(firstNearAt && firstNearAt.before === '近')
  bridge.S.pend = [{
    _id: 'e-near', doc: 'docs/boss-hp', blk: firstNearAt.blk, cell: firstNearAt.cell,
    before: '近', after: '近至中', ok: 0, by: '甲', uid: 'u1', anchor: firstNearAt.anchor,
  }]
  bridge.unshade()
  assert.equal(bridge.proposals(nearCells[0]).length, 1, '同 hash 下重复「近」必须按 (blk, cell) 精确命中')
  assert.equal(bridge.proposals(nearCells[1]).length, 0, '其他「近」单元格不应误中')

  // 2. Stale hash (S.hash !== PAGE_HASH): approve 1 edit on 千语魅痕 HP (170255 -> 185000)
  const rivenLineIdx = bridge.S.lines.findIndex((l) => l.includes('千语魅痕'))
  assert.ok(rivenLineIdx > 0, 'boss-hp.md 应包含千语魅痕')
  const rivenOrigLine = bridge.S.lines[rivenLineIdx]
  const rivenSpans = dialect.cellSpans(rivenOrigLine)
  const rivenOldHp = rivenOrigLine.slice(rivenSpans[2][0], rivenSpans[2][1])
  const rivenNewHp = '185000'
  const mutatedLines = bossMd.split('\n')
  mutatedLines[rivenLineIdx] = rivenOrigLine.slice(0, rivenSpans[2][0]) + rivenNewHp + rivenOrigLine.slice(rivenSpans[2][1])

  bridge.S.md = mutatedLines.join('\n')
  bridge.S.lines = mutatedLines
  bridge.S.hash = 'stale-different-hash-00000000000000000000'
  bridge.S.pend = []
  bridge.S.done = [{
    _id: 'e-riven', doc: 'docs/boss-hp', blk: rivenLineIdx, cell: 2,
    before: rivenOldHp, after: rivenNewHp, ok: 1, by: '审核员',
    anchor: { sect: '突袭', rowId: ['最后一愿', '千语魅痕'] },
  }]
  bridge.unshade()

  let resolvedCount = 0
  let rivenCellNode = null
  for (const cell of tableCells) {
    const res = bridge.resolve(cell)
    if (res) {
      resolvedCount++
      if (res.blk === rivenLineIdx && res.cell === 2) rivenCellNode = cell
    }
  }
  assert.equal(resolvedCount, tableCells.length, `stale-hash 定位率应为 100%（${resolvedCount}/${tableCells.length}）`)
  assert.ok(rivenCellNode, '已通过待上线的千语魅痕生命值格必须可定位')
  assert.equal(bridge.resolve(rivenCellNode).before, rivenNewHp, '已通过格应返回最新 S.lines 值作为二次编辑的 before')
  assert.equal(bridge.proposals(rivenCellNode).length, 1, '已通过格应命中 ok=1 提案以便高亮待上线')

  // 3. Stale hash + structural insert_after shifting subsequent lines by +1
  const shiftedLines = mutatedLines.slice()
  shiftedLines.splice(rivenLineIdx + 1, 0, '|  | 模拟新增首领 | 100000 | 近 | 20 | 500 | 500 |  |')
  bridge.S.md = shiftedLines.join('\n')
  bridge.S.lines = shiftedLines
  bridge.S.done.unshift({
    _id: 'e-ins', doc: 'docs/boss-hp', op: 'insert_after', blk: rivenLineIdx, cell: -1,
    before: mutatedLines[rivenLineIdx],
    after: '|  | 模拟新增首领 | 100000 | 近 | 20 | 500 | 500 |  |',
    ok: 1, by: '审核员',
  })
  bridge.unshade()
  const shiftedResolved = tableCells.filter((c) => Boolean(bridge.resolve(c))).length
  assert.equal(shiftedResolved, tableCells.length, `插行偏移后定位率仍应为 100%（${shiftedResolved}/${tableCells.length}）`)
})

runTest('D5/D6/D7/D8/D9 & I10: raid data-cell, tr.lane, data-se-ignore stripping, recShade multi-pill, and script loading invariants', () => {
  // 1. Static checks for D5-D9 & I10
  const editSrc = fs.readFileSync(path.join(site, 'admin/edit.js'), 'utf8')
  assert.equal(editSrc.includes("inTable = !!node.closest('table')"), false, 'D5 violation')
  assert.equal(editSrc.includes("!tr.classList.contains('lane')"), false, 'D6 violation')
  assert.equal(editSrc.includes('if (first[ids[0]])'), false, 'D7 violation')
  assert.equal(editSrc.includes("call('me').then(boot, function () { })"), false, 'D8 violation')
  assert.equal(editSrc.includes("kind === 'mod' ? /^###"), false, 'D9 violation')
  assert.doesNotMatch(editSrc, /script\('admin\/admin\.js'\)/, 'I10: edit.js 不得注入 admin.js')
  assert.match(editSrc, /script\('admin\/dialect\.js'\)[\s\S]{0,120}script\('builds\/source\.js'\)[\s\S]{0,120}script\('admin\/shared\.js'\)/)
  assert.match(editSrc, /script\('admin\/edit-studio\.js'\)/)

  // 2. Runtime check: tr.lane maps to cell: -1, raid [data-cell] maps to inTable=true, data-se-ignore stripped
  const sampleHtml = `
    <link rel="stylesheet" href="../../assets/site.css">
    <main data-src="docs/raid-crotas-end" data-src-hash="h0">
      <section class="block">
        <h2 data-b="1">首领数值</h2>
        <article class="rg-boss" data-b="2">
          <h3 data-cell="0">欧里克斯之子·克洛塔<span data-se-ignore="1">派生副标题</span></h3>
          <dd data-cell="1">180,000<span class="rg-unit">HP</span></dd>
        </article>
        <table><tbody>
          <tr class="lane" data-b="2"><td colspan="2">分割线标题</td></tr>
        </tbody></table>
      </section>
    </main>`
  const { bridge, dom } = loadEditCoreWithDom(sampleHtml)
  bridge.decode()
  const raidCell = dom.querySelector('[data-cell="0"]')
  const raidAt = bridge.where(raidCell)
  assert.deepEqual({ ...raidAt }, { blk: 3, end: 3, cell: 0 })
  assert.equal(bridge.inTableOf(raidAt), true, 'D5: raid [data-cell] 必须判为 inTable=true')
  assert.equal(bridge.original(raidCell), '欧里克斯之子·克洛塔', 'original() 必须剔除 [data-se-ignore]')

  const laneTd = dom.querySelector('tr.lane td')
  const laneAt = bridge.where(laneTd)
  assert.deepEqual({ ...laneAt }, { blk: 5, end: 5, cell: -1 }, 'D6: tr.lane 必须映射到 cell: -1')

  // 3. D7 check: recShade keeps distinct pills visible while collapsing split sibling <p>
  const recHtml = `
    <link rel="stylesheet" href="../assets/site.css">
    <main data-src="keys/exotic-weapon" data-src-hash="h0">
      <div class="pf-tiers"><b class="pf-tier-pill" data-e="0">旧评级</b><b class="pf-tier-pill" data-e="0">旧评级</b></div>
      <div class="prose"><p data-e="1">第一段</p><p data-e="1">第二段</p></div>
    </main>`
  const { bridge: rb, dom: rdom } = loadEditCoreWithDom(recHtml)
  rb.decode()
  rb.S.on = true
  rb.S.map = {
    recs: { 'reviews/lgpig/item:1': 'h1', 'mechanics/item:1': 'h2' },
    e: [
      ['reviews/lgpig/item:1', 'tier', '旧评级', '评级'],
      ['mechanics/item:1', 'details', '第一段\\\\第二段', '说明'],
    ],
  }
  rb.S.pend = [
    { kind: 'rec', rec: 'reviews/lgpig/item:1', path: 'tier', after: '新评级', ok: 0, by: '甲' },
    { kind: 'rec', rec: 'mechanics/item:1', path: 'details', after: '合并新说明', ok: 0, by: '甲' },
  ]
  rb.shade()
  const pills = rdom.querySelectorAll('.pf-tier-pill')
  assert.equal(Boolean(pills[0].hidden), false)
  assert.equal(Boolean(pills[1].hidden), false, 'D7: 同 data-e 的后续 pill 不应被隐藏')
  assert.ok(pills[1].innerHTML.includes('新评级'), 'D7: 后续 pill 应同步渲染新值')
  const paras = rdom.querySelectorAll('.prose p')
  assert.equal(Boolean(paras[0].hidden), false)
  assert.equal(Boolean(paras[1].hidden), true, '连续拆分的同源 <p> 应合并隐藏后续段落')
})

function createRichDomEnv() {
  function makeText(val, parent) {
    return {
      nodeType: 3,
      nodeValue: String(val),
      parentNode: parent || null,
      get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null },
      get previousSibling() {
        if (!this.parentNode) return null
        const i = this.parentNode.childNodes.indexOf(this)
        return i > 0 ? this.parentNode.childNodes[i - 1] : null
      },
      get nextSibling() {
        if (!this.parentNode) return null
        const i = this.parentNode.childNodes.indexOf(this)
        return i >= 0 && i + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[i + 1] : null
      },
      get textContent() { return this.nodeValue },
      set textContent(v) { this.nodeValue = String(v) },
    }
  }

  function makeNode(nodeType, tagName, attrs) {
    const clsSet = new Set(String((attrs && attrs.class) || '').split(/\s+/).filter(Boolean))
    const node = {
      nodeType,
      tagName: tagName || '',
      attrs: { ...attrs },
      parentNode: null,
      childNodes: [],
      get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null },
      get firstChild() { return this.childNodes[0] || null },
      get children() { return this.childNodes.filter((c) => c.nodeType === 1) },
      get previousSibling() {
        if (!this.parentNode) return null
        const i = this.parentNode.childNodes.indexOf(this)
        return i > 0 ? this.parentNode.childNodes[i - 1] : null
      },
      get nextSibling() {
        if (!this.parentNode) return null
        const i = this.parentNode.childNodes.indexOf(this)
        return i >= 0 && i + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[i + 1] : null
      },
      get className() { return Array.from(clsSet).join(' ') },
      set className(v) {
        clsSet.clear()
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => clsSet.add(c))
        this.attrs.class = Array.from(clsSet).join(' ')
      },
      classList: {
        contains(c) { return clsSet.has(c) },
        add(...cs) { cs.forEach((c) => clsSet.add(c)); node.attrs.class = Array.from(clsSet).join(' ') },
        remove(...cs) { cs.forEach((c) => clsSet.delete(c)); node.attrs.class = Array.from(clsSet).join(' ') },
      },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) },
      setAttribute(k, v) {
        this.attrs[k] = String(v)
        if (k === 'class') this.className = String(v)
      },
      appendChild(child) {
        return this.insertBefore(child, null)
      },
      insertBefore(child, ref) {
        if (child.nodeType === 11) {
          const kids = child.childNodes.slice()
          for (const k of kids) this.insertBefore(k, ref)
          return child
        }
        if (child.parentNode) child.parentNode.removeChild(child)
        child.parentNode = this
        if (ref == null) {
          this.childNodes.push(child)
        } else {
          const idx = this.childNodes.indexOf(ref)
          if (idx < 0) this.childNodes.push(child)
          else this.childNodes.splice(idx, 0, child)
        }
        return child
      },
      removeChild(child) {
        const idx = this.childNodes.indexOf(child)
        if (idx >= 0) this.childNodes.splice(idx, 1)
        child.parentNode = null
        return child
      },
      contains(target) {
        let cur = target
        while (cur) {
          if (cur === this) return true
          cur = cur.parentNode
        }
        return false
      },
      get textContent() {
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('')
      },
      set textContent(v) {
        this.childNodes.forEach((c) => { c.parentNode = null })
        this.childNodes = []
        if (v !== '') this.appendChild(makeText(v))
      },
      querySelectorAll(sel) {
        const out = []
        const walk = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType !== 1) continue
            if (sel === '[data-tok]' && c.hasAttribute('data-tok')) out.push(c)
            else if (sel === '.se-img-chip' && c.classList.contains('se-img-chip')) out.push(c)
            else if (sel === 'a' && c.tagName === 'A') out.push(c)
            walk(c)
          }
        }
        walk(this)
        return out
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null },
      focus() {},
    }
    return node
  }

  function parseInto(rootNode, html) {
    rootNode.childNodes = []
    return populateHtml(rootNode, html, {
      voids: RICH_VOIDS,
      createText: makeText,
      createEl: (tag, attrs) => makeNode(1, tag, attrs),
      append: (p, c) => p.appendChild(c),
    })
  }

  function commonAncestor(a, b) {
    const setA = new Set()
    for (let cur = a; cur; cur = cur.parentNode) setA.add(cur)
    for (let cur = b; cur; cur = cur.parentNode) if (setA.has(cur)) return cur
    return null
  }

  function createRange() {
    const r = {
      startContainer: null,
      startOffset: 0,
      endContainer: null,
      endOffset: 0,
      get collapsed() { return this.startContainer === this.endContainer && this.startOffset === this.endOffset },
      get commonAncestorContainer() { return commonAncestor(this.startContainer, this.endContainer) },
      setStart(n, o) { this.startContainer = n; this.startOffset = o },
      setEnd(n, o) { this.endContainer = n; this.endOffset = o },
      setStartAfter(n) {
        this.startContainer = n.parentNode
        this.startOffset = n.parentNode.childNodes.indexOf(n) + 1
      },
      setEndAfter(n) {
        this.endContainer = n.parentNode
        this.endOffset = n.parentNode.childNodes.indexOf(n) + 1
      },
      collapse(toStart) {
        if (toStart) { this.endContainer = this.startContainer; this.endOffset = this.startOffset }
        else { this.startContainer = this.endContainer; this.startOffset = this.endOffset }
      },
      selectNodeContents(n) {
        this.startContainer = n
        this.startOffset = 0
        this.endContainer = n
        this.endOffset = n.nodeType === 3 ? n.nodeValue.length : n.childNodes.length
      },
      insertNode(node) {
        if (this.startContainer.nodeType === 3) {
          const t = this.startContainer
          const head = t.nodeValue.slice(0, this.startOffset)
          const tail = t.nodeValue.slice(this.startOffset)
          t.nodeValue = head
          const parent = t.parentNode
          const ref = t.nextSibling
          parent.insertBefore(node, ref)
          if (tail) parent.insertBefore(makeText(tail), ref)
          return
        }
        const ref = this.startContainer.childNodes[this.startOffset] || null
        this.startContainer.insertBefore(node, ref)
      },
      extractContents() {
        const frag = makeNode(11, '#fragment', {})
        if (this.collapsed) return frag
        if (this.startContainer === this.endContainer && this.startContainer.nodeType === 3) {
          const t = this.startContainer
          const mid = t.nodeValue.slice(this.startOffset, this.endOffset)
          const tail = t.nodeValue.slice(this.endOffset)
          t.nodeValue = t.nodeValue.slice(0, this.startOffset)
          const parent = t.parentNode
          const idx = parent.childNodes.indexOf(t)
          if (tail) parent.insertBefore(makeText(tail), t.nextSibling)
          frag.appendChild(makeText(mid))
          this.startContainer = parent
          this.startOffset = idx + 1
          this.endContainer = parent
          this.endOffset = idx + 1
          return frag
        }
        if (this.startContainer === this.endContainer && this.startContainer.nodeType === 1) {
          const el = this.startContainer
          const taken = el.childNodes.slice(this.startOffset, this.endOffset)
          for (const c of taken) frag.appendChild(c)
          this.endOffset = this.startOffset
          return frag
        }
        const host = this.startContainer
        if (host.nodeType === 1) {
          let endIdx
          if (this.endContainer === host) {
            endIdx = this.endOffset
          } else {
            let cur = this.endContainer
            let cutOff = this.endOffset
            if (cur.nodeType === 3) {
              const tail = cur.nodeValue.slice(cutOff)
              cur.nodeValue = cur.nodeValue.slice(0, cutOff)
              if (tail) cur.parentNode.insertBefore(makeText(tail), cur.nextSibling)
            }
            while (cur && cur.parentNode !== host) cur = cur.parentNode
            endIdx = cur ? host.childNodes.indexOf(cur) + 1 : host.childNodes.length
          }
          const taken = host.childNodes.slice(this.startOffset, endIdx)
          for (const c of taken) frag.appendChild(c)
          this.endContainer = host
          this.endOffset = this.startOffset
          return frag
        }
        return frag
      },
    }
    return r
  }

  let ranges = []
  const sel = {
    get rangeCount() { return ranges.length },
    get anchorNode() { return ranges[0] ? ranges[0].startContainer : null },
    get anchorOffset() { return ranges[0] ? ranges[0].startOffset : 0 },
    get isCollapsed() { return !ranges[0] || ranges[0].collapsed },
    getRangeAt(i) { return ranges[i] },
    removeAllRanges() { ranges = [] },
    addRange(r) { ranges = [r] },
  }

  const document = {
    createElement: (tag) => makeNode(1, tag.toUpperCase(), {}),
    createTextNode: (v) => makeText(v),
    createDocumentFragment: () => makeNode(11, '#fragment', {}),
    createRange,
  }
  const win = {
    starsideDialect: dialect,
    getSelection: () => sel,
  }
  const sandbox = {
    window: win,
    document,
    localStorage: { getItem: () => '', setItem() {}, removeItem() {} },
    setTimeout, clearTimeout,
    ...STD_GLOBALS,
  }
  loadStudio(sandbox)
  return {
    engine: win.starsideEditStudio.engine,
    makeRich(md) {
      const root = makeNode(1, 'DIV', { class: 'se-wysiwyg' })
      parseInto(root, win.starsideEditStudio.engine.dialectToRichHtml(md, { here: '' }))
      return root
    },
    selectRange(sc, so, ec, eo) {
      const r = createRange()
      r.setStart(sc, so)
      r.setEnd(ec, eo)
      sel.removeAllRanges()
      sel.addRange(r)
      return r
    },
    sel,
  }
}

runTest('WYSIWYG applyTokenInRich splits ancestor token, preserves inline chips, unwrap preserves children, and applyAcHit splits colored span', () => {
  const env = createRichDomEnv()
  const SE = env.engine

  // 1. Recoloring substring inside an existing token splits into sibling tokens without nesting
  const rich1 = env.makeRich('{el-arc|电弧烈日虚空}')
  const tokSpan = rich1.childNodes[0]
  env.selectRange(tokSpan.childNodes[0], 2, tokSpan.childNodes[0], 4)
  SE.applyTokenInRich(rich1, 'el-solar')
  assert.equal(rich1.querySelectorAll('[data-tok]').length, 3, '应拆分为 3 个相邻兄弟着色节点')
  assert.equal(SE.richElToDialect(rich1, { lineBreak: '\\\\' }), '{el-arc|电弧}{el-solar|烈日}{el-arc|虚空}')

  // 2. Coloring a selection containing .se-img-chip preserves the icon chip
  const rich2 = env.makeRich('![](assets/icons/a.webp) 电弧')
  env.selectRange(rich2, 0, rich2, rich2.childNodes.length)
  SE.applyTokenInRich(rich2, 'el-arc')
  assert.equal(rich2.querySelectorAll('.se-img-chip').length, 1, '着色选区后图标 chip 必须保留')
  assert.equal(SE.richElToDialect(rich2, { lineBreak: '\\\\' }), '{el-arc|![](assets/icons/a.webp) 电弧}')

  // 3. unwrapTokenInRich preserves inner .se-img-chip, <a>, and inner whole-cell token
  const rich3 = env.makeRich('{el-arc|![](assets/icons/a.webp) [异域](https://example.com)}')
  const wrap3 = rich3.childNodes[0]
  env.selectRange(wrap3, 0, wrap3, 0)
  SE.unwrapTokenInRich(rich3)
  assert.equal(rich3.querySelectorAll('[data-tok]').length, 0)
  assert.equal(rich3.querySelectorAll('.se-img-chip').length, 1, '清色不得销毁内部图标 chip')
  assert.equal(rich3.querySelectorAll('a').length, 1, '清色不得销毁内部链接')
  assert.equal(SE.richElToDialect(rich3, { lineBreak: '\\\\' }), '![](assets/icons/a.webp) [异域](https://example.com)')

  const richWhole = env.makeRich('{res|对{orb|非超能}伤害}')
  env.selectRange(richWhole.childNodes[0], 0, richWhole.childNodes[0], 0)
  SE.unwrapTokenInRich(richWhole)
  assert.equal(SE.richElToDialect(richWhole, { lineBreak: '\\\\' }), '对{orb|非超能}伤害', '外层清色应保留内层着色')

  // 4. applyAcHitAt inside an existing colored span splits ancestor span into siblings
  const rich4 = env.makeRich('{el-arc|电弧/烈日后缀}')
  const acText = rich4.childNodes[0].childNodes[0]
  SE.applyAcHitAt({
    rich: rich4,
    node: acText,
    start: 2,
    end: 5,
    hits: [['烈日', 'el-solar', '正名']],
  }, 0)
  assert.equal(rich4.querySelectorAll('[data-tok]').length, 3, '/ 联想在着色 span 内应拆分为兄弟节点')
  assert.equal(SE.richElToDialect(rich4, { lineBreak: '\\\\' }), '{el-arc|电弧}{el-solar|烈日}{el-arc|后缀}')
})

runTest('buildPaletteGroups consumes real terms.json.gz tokenMeta object, weapons parser maps real columns, and findReorderBlocks captures == groups', () => {
  // 1. Real terms.json.gz tokenMeta consumption
  const T = readGz('admin/terms.json.gz').data
  assert.ok(T.tokenMeta && typeof T.tokenMeta === 'object' && !Array.isArray(T.tokenMeta))
  const groups = E.buildPaletteGroups(T, 'docs/boss-hp')
  const allToks = new Set(groups.flatMap((g) => g.items.map((it) => it[0])))
  for (const k of Object.keys(T.tokenMeta)) {
    assert.ok(allToks.has(k), `tokenMeta 中的 ${k} 必须进入调色板`)
  }
  assert.ok(allToks.has('amp') && allToks.has('res'), '应追加当前页 pageClasses (docs/boss-hp)')

  // 2. Real weapons/index.json.gz column mapping
  const wData = readGz('weapons/index.json.gz')
  const byName = new Map(wData.w.map((row) => [row[1], row]))
  assert.equal(E.formatWeaponMeta(byName.get('单人合唱'), wData.v), '异域 · 副手 · 虚空 · 自动步枪')
  assert.equal(E.formatWeaponMeta(byName.get('赫沃斯托夫7G-0X'), wData.v), '异域 · 主手 · 动能 · 自动步枪')
  assert.equal(E.formatWeaponMeta(byName.get('真相'), wData.v), '异域 · 威能 · 虚空 · 火箭发射器')
  assert.equal(E.formatWeaponMeta(byName.get('叛贼'), wData.v), '异域 · 副手 · 虚空 · 手炮')

  // 3. findReorderBlocks captures == group headers on legendary-special.md (## 霰弹枪)
  const spLines = fs.readFileSync(path.join(root, 'references/keys/legendary-special.md'), 'utf8').split('\n')
  const sgBlocks = E.findReorderBlocks(spLines, 'keys/legendary-special').filter((b) => b.sect === '霰弹枪')
  assert.equal(sgBlocks.length, 7, '霰弹枪分节应有 7 个 == 框架子组')
  assert.ok(sgBlocks.every((b) => Boolean(b.group)), '每个子组块必须携带非空 group')
  assert.ok(sgBlocks[0].group.startsWith('攻击 T0'))
  assert.ok(sgBlocks[6].group.startsWith('速射重弹 T4'))
})

runTest('paintDrafts revert restores original DOM without .se-hit, and edit.js resolves <a class="rg-guide-item"> under stale hash', () => {
  // 1. edit.js::shape() + content() resolves <a class="rg-guide-item"> under stale hash
  const raidHtml = fs.readFileSync(path.join(site, 'raid-guides/crotas-end/index.html'), 'utf8')
  const raidMd = fs.readFileSync(path.join(root, 'references/docs/raid-crotas-end.md'), 'utf8')
  const { bridge, dom } = loadEditCoreWithDom(raidHtml)
  bridge.decode()
  bridge.S.md = raidMd
  bridge.S.lines = raidMd.split('\n')
  bridge.S.hash = 'stale-hash-for-guide-test'
  bridge.S.pend = []
  bridge.S.done = []
  bridge.unshade()
  const guideA = dom.querySelector('a.rg-guide-item')
  assert.ok(guideA, 'raid-guides/crotas-end 应包含 <a class="rg-guide-item">')
  const res = bridge.resolve(guideA)
  assert.ok(res, 'stale hash 下 <a class="rg-guide-item"> 必须可定位')
  assert.ok(res.before.includes('克洛塔的末日') && res.before.includes('https://docs.qq.com/doc/'))

  // 2. paintDrafts() revert restores original DOM and removes .se-hit / .se-draft
  const pHtml = `
    <link rel="stylesheet" href="../assets/site.css">
    <main data-src="docs/demo" data-src-hash="h0">
      <section class="block"><h2 data-b="1">节</h2><p data-b="1">原值</p></section>
    </main>`
  const { bridge: b2, dom: d2 } = loadEditCoreWithDom(pHtml)
  b2.decode()
  b2.S.md = '# 演示\n## 节\n原值'
  b2.S.lines = b2.S.md.split('\n')
  b2.S.hash = 'h0'
  b2.S.on = true
  const pNode = d2.querySelector('main p')
  const pRes = b2.resolve(pNode)
  const store = {
    sa_studio_drafts_v1: JSON.stringify({
      'docs/demo::blk:2:cell:-1': {
        key: 'docs/demo::blk:2:cell:-1',
        doc: 'docs/demo',
        kind: 'doc',
        op: 'replace',
        blk: pRes.blk,
        cell: -1,
        before: '原值',
        after: '改动值',
      },
    }),
  }
  const { studio: stApi } = mountStudioDom(d2, b2, { store, attachBody: false })
  assert.equal(pNode.classList.contains('se-hit'), true)
  assert.equal(pNode.classList.contains('se-draft'), true)
  assert.ok(pNode.textContent.includes('改动值') && pNode.textContent.includes('本地草稿'))

  // Revert draft and repaint: original DOM must be restored and .se-hit removed
  store.sa_studio_drafts_v1 = '{}'
  stApi.mount(b2)
  assert.equal(pNode.classList.contains('se-hit'), false, '草稿还原后不得残留 .se-hit')
  assert.equal(pNode.classList.contains('se-draft'), false, '草稿还原后不得残留 .se-draft')
  assert.equal(pNode.textContent, '原值', '草稿还原后必须恢复原 DOM 文案')
})

runTest('Studio P1 fixes: merged-group middle row delete, inline icon class, palette pair order, weapon add paths & non-overwrite, pve-farming Chinese cards, structural pending counts', () => {
  // 1. Merged-group middle row delete allowed (boss-hp.md 最后一愿: 卡莉 disabled, 秋露·知 / 守塔人摩格斯 / 千语魅痕 allowed)
  const bossLines = fs.readFileSync(path.join(root, 'references/docs/boss-hp.md'), 'utf8').split('\n')
  const kaliIdx = bossLines.findIndex((l) => l.includes('最后一愿') && l.includes('卡丽'))
  const shuroIdx = bossLines.findIndex((l) => l.includes('秋露·知'))
  const morgethIdx = bossLines.findIndex((l) => l.includes('守塔人摩格斯'))
  const rivenIdx = bossLines.findIndex((l) => l.includes('千语魅痕'))
  assert.ok(kaliIdx > 0 && shuroIdx === kaliIdx + 1 && morgethIdx > shuroIdx && rivenIdx > morgethIdx)
  assert.equal(E.isGroupFirstRow(bossLines, kaliIdx), true, '合并分组首行（卡莉）必须禁止删除')
  assert.equal(E.isGroupFirstRow(bossLines, shuroIdx), false, '合并分组中间行（秋露·知）必须允许删除')
  assert.equal(E.isGroupFirstRow(bossLines, morgethIdx), false, '合并分组中间行（守塔人摩格斯）必须允许删除')
  assert.equal(E.isGroupFirstRow(bossLines, rivenIdx), false, '合并分组末行（千语魅痕）必须允许删除')
  const singleRowLines = ['| A | B |', '| C | D |']
  assert.equal(E.isGroupFirstRow(singleRowLines, 0), false, '单行分组首行允许删除')

  // 2. edit.js::show() emits class="se-inline-ico" on images and preserves XSS filtering
  const showBox = { window: { starsideDialect: dialect }, HERE: '' }
  vm.runInNewContext(
    ['unesc', 'safeUrl', 'show'].map((n) => funcSource('admin/edit.js', n)).join('\n') + '\nthis.show = show;',
    showBox
  )
  assert.equal(showBox.show('![](/a/b.webp)'), '<img class="se-inline-ico" src="/a/b.webp" alt="">')
  assert.doesNotMatch(showBox.show('![](x" onerror="alert(1))'), /<img/i)

  // 3. Canonical paired ordering of element palette group
  const T = readGz('admin/terms.json.gz').data
  const groups = E.buildPaletteGroups(T, 'docs/boss-hp')
  const elGrp = groups.find((g) => g.id === 'el')
  assert.ok(elGrp, '应存在元素色板分组')
  const elOrder = elGrp.items.map((it) => it[0])
  const expectedPairs = [
    'el-solar', 'deb-solar', 'el-arc', 'deb-arc', 'el-void', 'deb-void',
    'el-stasis', 'deb-stasis', 'el-strand', 'deb-strand', 'el-kinetic', 'el-prismatic',
  ]
  const filteredOrder = Array.from(elOrder.filter((k) => expectedPairs.includes(k)))
  assert.deepEqual(filteredOrder, expectedPairs, '元素色板应按烈日/灼烧、电弧/震颤、虚空/虚弱、冰影/冻结、缚丝/割裂、动能、棱镜成对排序')

  // 4. Add-weapon explain path, rarity filter, and perk normalization (no silent overwrite)
  assert.equal(
    E.resolveLgpigExplainPath('keys/legendary-primary', { e: [['reviews/lgpig/item:1', 'tier_reason', '', '']] }),
    'tier_reason'
  )
  assert.equal(E.resolveLgpigExplainPath('keys/legendary-primary', null), 'tier_reason')
  assert.equal(E.resolveLgpigExplainPath('keys/exotic-weapon', null), 'reason_1')

  const wData = readGz('weapons/index.json.gz')
  const rarByHash = new Map(wData.w.map((r) => [String(r[0]), String(r[8])]))
  const legOnly = E.searchGearIcons(wData, '', 'weapon', { doc: 'keys/legendary-primary', showAll: false, requireIcon: false, limit: 999 })
  assert.ok(legOnly.length > 0 && legOnly.every((r) => rarByHash.get(r.hash) === '5'), '传说武器榜单默认仅显示传说（紫枪）武器')
  const allRar = E.searchGearIcons(wData, '', 'weapon', { doc: 'keys/legendary-primary', showAll: true, requireIcon: false, limit: 999 })
  assert.ok(allRar.some((r) => rarByHash.get(r.hash) === '6'), '勾选显示全部稀有度时应包含异域武器')

  assert.equal(E.formatPerkForSimpleInput('{perk|医治}\\\\{perk|混沌重塑}'), '医治、混沌重塑')
  assert.equal(E.normalizePerkSimpleInput('医治、混沌重塑'), '{perk|医治}\\\\{perk|混沌重塑}')
  assert.equal(E.normalizePerkSimpleInput('{perk|医治}'), '{perk|医治}')
  assert.equal(E.formatPerkForSimpleInput('~~{perk|旧}~~\\\\{perk|新}'), '~~{perk|旧}~~\\\\{perk|新}')

  // 5. pve-farming Chinese card names, add-card candidates, and human-readable reorder diffs
  const pveHtml = fs.readFileSync(path.join(site, 'pve-farming/index.html'), 'utf8')
  const pveDom = parseHtmlDom(pveHtml)
  const pagesWin = {}
  vm.runInNewContext(fs.readFileSync(path.join(site, 'admin/pages.js'), 'utf8'), { window: pagesWin })
  const cardMap = E.buildCardTitleMap(pveDom, pagesWin.starsidePages)
  assert.equal(cardMap['legendary-primary'], '刷取清单 · 白弹紫枪')
  assert.equal(cardMap.crafting, '锻造武器来源')

  const cands = E.cardCandidates(['exotic-weapons', 'legendary-primary'], ['exotic-weapons'], pagesWin.starsidePages, cardMap)
  assert.deepEqual(Array.from(cands.removed, (r) => ({ ...r })), [{ slug: 'legendary-primary', title: '刷取清单 · 白弹紫枪' }])
  assert.ok(cands.available.some((c) => c.slug === 'crafting' && c.title === '锻造武器来源'))
  assert.ok(!cands.available.some((c) => c.slug === 'pve-farming' || c.slug === 'exotic-weapons'))

  const cardDiffHtml = E.formatReorderDiffHtml(
    '卡片：exotic-weapons、legendary-primary',
    '卡片：legendary-primary、exotic-weapons、crafting',
    { cardMap }
  )
  assert.ok(cardDiffHtml.includes('刷取清单 · 白弹紫枪') && cardDiffHtml.includes('锻造武器来源'))
  assert.ok(!cardDiffHtml.includes('legendary-primary'), '卡片 Diff 不应裸露英文 slug')

  const keyDiffHtml = E.formatReorderDiffHtml(
    '1234567890  武器甲\n9876543210  武器乙',
    '9876543210  武器乙\n1234567890  武器甲',
    {}
  )
  assert.ok(keyDiffHtml.includes('武器乙') && keyDiffHtml.includes('#2 → #1') && keyDiffHtml.includes('#1 → #2'))
  assert.ok(!keyDiffHtml.includes('1234567890') && !keyDiffHtml.includes('9876543210'), '榜单调序 Diff 不应暴露 10 位裸 hash')

  // 6. Structural pending/approved counts & rendering (insert_after, delete, reorder)
  const stHtml = `
    <link rel="stylesheet" href="../assets/site.css">
    <div class="site-head"><nav class="site-nav"><span aria-current="page">测试页</span></nav></div>
    <main data-src="docs/demo" data-src-hash="h0">
      <section class="block">
        <h2 class="sect-label" data-b="1">表格节</h2>
        <table>
          <thead><tr><th>首列</th><th>说明</th></tr></thead>
          <tbody>
            <tr data-b="3"><th>甲</th><td>内容甲</td></tr>
            <tr data-b="1"><th>乙</th><td>内容乙</td></tr>
          </tbody>
        </table>
      </section>
    </main>`
  const { bridge: b3, dom: d3 } = loadEditCoreWithDom(stHtml)
  b3.decode()
  b3.S.me = { uid: 'u1', lv: 1 }
  b3.S.md = '# 测试\n## 表格节\n| 首列 | 说明 |\n|---|---|\n| 甲 | 内容甲 |\n| 乙 | 内容乙 |'
  b3.S.lines = b3.S.md.split('\n')
  b3.S.hash = 'h0'
  b3.S.on = true
  b3.S.pend = [
    { _id: 'p-ins', doc: 'docs/demo', op: 'insert_after', blk: 4, cell: -1, before: '| 甲 | 内容甲 |', after: '| 新 | 新增内容 |', ok: 0, by: '测试者', uid: 'u1' },
    { _id: 'p-del', doc: 'docs/demo', op: 'delete', blk: 5, cell: -1, before: '| 乙 | 内容乙 |', after: '', ok: 0, by: '测试者', uid: 'u1' },
  ]
  b3.S.done = []
  mountStudioDom(d3, b3)

  const waitPill = d3.querySelector('#se-pill-wait')
  assert.ok(waitPill && !waitPill.hidden, '有结构性待审时应显示本页待审药丸')
  assert.equal(waitPill.querySelector('b').textContent, '2', '本页待审计数必须覆盖 insert_after 和 delete，与 S.pend.length 一致')
  const addedTr = d3.querySelector('tr.se-row-added.se-wait')
  assert.ok(addedTr && addedTr.textContent.includes('新增内容'), '待审 insert_after 应在原表渲染持久化预览行')
  const deletedTr = d3.querySelector('tr.se-row-deleted.se-wait')
  assert.ok(deletedTr && deletedTr.textContent.includes('内容乙'), '待审 delete 应在原行标出删除线与待审态')

  // 7. Keys page reorder pending badge & non-overwriting add-weapon drafts
  const { bridge: b4, dom: d4 } = loadEditCoreWithDom(KEYS_DEMO_HTML)
  b4.decode()
  b4.S.me = { uid: 'u1', lv: 1 }
  b4.S.md = KEYS_DEMO_MD
  b4.S.lines = b4.S.md.split('\n')
  b4.S.hash = 'h1'
  b4.S.on = true
  b4.S.pend = [
    { _id: 'p-ro', doc: 'keys/legendary-primary', op: 'reorder', blk: 2, cell: -1, before: 'item:1111111111  枪甲\nitem:2222222222  枪乙', after: 'item:2222222222  枪乙\nitem:1111111111  枪甲', anchor: { sect: '自动步枪' }, ok: 0, by: '测试者', uid: 'u1' },
  ]
  b4.S.done = []
  b4.S.recNow = {
    'reviews/lgpig/item:3333333333': {
      flat: {
        tier: '清怪 T1',
        perk1: '{perk|医治}',
        tier_reason: '已有原简评',
      },
      by: '原编辑',
    },
  }
  const { store: store4 } = mountStudioDom(d4, b4, { win: { starsideBoot: { load: () => Promise.resolve(wData) } } })

  const roBadge = d4.querySelector('.se-sect-ctl .se-tag-wait.se-wait')
  assert.ok(roBadge && !roBadge.hidden && roBadge.textContent === '待审', '待审 reorder 应在分节按钮旁挂上待审角标')
  assert.equal(d4.querySelector('#se-pill-wait b').textContent, '1', 'reorder 待审也必须计入顶栏本页待审数')

  // Open reorder drawer: pending banner & self-withdraw buttons must appear
  const sectBtn = d4.querySelector('.se-sect-btn')
  sectBtn.onclick({ stopPropagation() {} })
  const drawerBody = d4.querySelector('#se-drawer-body')
  assert.ok(drawerBody.textContent.includes('待审') && Boolean(d4.querySelector('#se-ro-withdraw')), '本人待审 reorder 抽屉应显示待审横幅与撤回按钮')
  assert.ok(Boolean(d4.querySelector('#se-wpn-all-rar')), 'legendary-primary 加枪器应提供显示全部稀有度开关')
  assert.equal(Object.keys(JSON.parse(store4.sa_studio_drafts_v1 || '{}')).length, 0, '仅打开与拉取已有武器评价时不得生成覆盖草稿')
})

runTest('Add-weapon live backfill preserves untouched server values, writes lgpig_tier_explanation, and auto-wraps perk inputs', async () => {
  const wData = readGz('weapons/index.json.gz')
  const sampleLeg = wData.w.find((r) => String(r[8]) === '5')
  assert.ok(sampleLeg, '武器库应包含传说武器')
  const [wHash, wName] = sampleLeg
  const recId = 'reviews/lgpig/item:' + wHash

  const { bridge: b, dom: d } = loadEditCoreWithDom(KEYS_DEMO_HTML)
  b.decode()
  b.S.me = { uid: 'u1', lv: 1 }
  b.S.md = KEYS_DEMO_MD
  b.S.lines = b.S.md.split('\n')
  b.S.hash = 'h1'
  b.S.on = true
  b.S.pend = []
  b.S.done = []
  b.call = (action) => {
    if (action === 'pend') {
      return Promise.resolve({
        recs: {
          [recId]: {
            json: JSON.stringify({
              tier: '清怪 T1',
              perk1: '{perk|医治}',
              tier_reason: '已有简评',
            }),
            by: '原编辑',
          },
        },
      })
    }
    return Promise.resolve({})
  }

  const { store } = mountStudioDom(d, b, { win: { starsideBoot: { load: () => Promise.resolve(wData) } } })

  d.querySelector('.se-sect-btn').onclick({ stopPropagation() {} })
  await Promise.resolve()
  await Promise.resolve()

  const wq = d.querySelector('#se-wpn-q')
  wq.value = wName
  wq.oninput()
  const hitBtn = d.querySelector('[data-whash="' + wHash + '"]')
  assert.ok(hitBtn, '检索结果应包含该传说武器')
  hitBtn.onclick()
  await Promise.resolve()
  await Promise.resolve()

  const tierInp = d.querySelector('[data-nw-path="tier"]')
  const perk1Inp = d.querySelector('[data-nw-path="perk1"]')
  const perk2Inp = d.querySelector('[data-nw-path="perk2"]')
  const expInp = d.querySelector('[data-nw-path="tier_reason"]')
  assert.ok(tierInp && perk1Inp && perk2Inp && expInp, 'legendary-primary 应使用 tier_reason 而非 reason_1')
  assert.equal(tierInp.getAttribute('value'), '清怪 T1', '应自动回填已有评级')
  assert.equal(perk1Inp.getAttribute('value'), '医治', '应以自然中文回填已有 Perk')
  assert.equal(expInp.getAttribute('value'), '已有简评', '应自动回填已有简评')

  let saved = JSON.parse(store.sa_studio_drafts_v1 || '{}')
  assert.deepEqual(Object.keys(saved), ['keys/legendary-primary::reorder:2'], '未修改已有评价前不得生成任何 rec 覆盖草稿')

  // Edit only perk2 with plain Chinese names; untouched tier/perk1/exp must remain unstaged
  perk2Inp.value = '燃烧野心、狂暴'
  perk2Inp.oninput()
  saved = JSON.parse(store.sa_studio_drafts_v1 || '{}')
  const p2Draft = saved['rec::' + recId + '::perk2']
  assert.ok(p2Draft, '修改第 4 栏应生成 rec 草稿')
  assert.equal(p2Draft.after, '{perk|燃烧野心}\\\\{perk|狂暴}', '纯中文词条名应自动包裹为 {perk|...}')
  assert.equal(p2Draft.label, wName + ' · 推荐第 4 栏', '草稿篮标签应使用中文短名')
  assert.equal(saved['rec::' + recId + '::tier'], undefined, '未修改的已有评级不得被覆盖')
  assert.equal(saved['rec::' + recId + '::perk1'], undefined, '未修改的已有第 3 栏不得被覆盖')
  assert.equal(saved['rec::' + recId + '::tier_reason'], undefined, '未修改的已有简评不得被覆盖')
})

runTest('Stale-hash approved structural batch on real boss-hp.html: delete 守塔人摩格斯 + edit 千语魅痕 + insert_after 千语魅痕 anchors accurately without drift or badge overflow', () => {
  const bossHtml = fs.readFileSync(path.join(site, 'boss-hp/index.html'), 'utf8')
  const bossMd = fs.readFileSync(path.join(root, 'references/docs/boss-hp.md'), 'utf8')
  const origLines = bossMd.split('\n')

  const morgethLwIdx = origLines.findIndex((l) => l.includes('守塔人摩格斯') && l.includes('125126'))
  const rivenOrigIdx = origLines.findIndex((l) => l.includes('千语魅痕'))
  assert.ok(morgethLwIdx > 0 && rivenOrigIdx === morgethLwIdx + 1)

  const morgethOrigLine = origLines[morgethLwIdx]
  const rivenOrigLine = origLines[rivenOrigIdx]
  const rivenSpans = dialect.cellSpans(rivenOrigLine)
  const rivenOldHp = rivenOrigLine.slice(rivenSpans[2][0], rivenSpans[2][1])
  const rivenNewHp = '185000'
  const rivenNewLine = rivenOrigLine.slice(0, rivenSpans[2][0]) + rivenNewHp + rivenOrigLine.slice(rivenSpans[2][1])
  const insertedLine = '|  | 测试首领·星界投影 | 180000 | 近 | 25 | 400 | 1200 | 模拟新增 |'

  // Simulate post-approval remote S.lines: morgeth deleted (-1), riven HP edited, new row inserted after riven (+1)
  const nextLines = origLines.slice()
  nextLines[rivenOrigIdx] = rivenNewLine
  nextLines.splice(rivenOrigIdx + 1, 0, insertedLine)
  nextLines.splice(morgethLwIdx, 1)

  const { bridge, dom } = loadEditCoreWithDom(bossHtml)
  bridge.decode()
  bridge.S.me = { uid: 'u1', lv: 2 }
  bridge.S.md = nextLines.join('\n')
  bridge.S.lines = nextLines
  bridge.S.hash = 'stale-approved-hash-batch-001'
  bridge.S.on = true
  bridge.S.pend = []
  bridge.S.done = [
    {
      _id: 'd-del',
      doc: 'docs/boss-hp',
      op: 'delete',
      blk: morgethLwIdx,
      cell: -1,
      before: morgethOrigLine,
      after: '',
      ok: 1,
      by: '协作者甲',
      anchor: { sect: '突袭', rowId: ['最后一愿', '守塔人摩格斯'] },
    },
    {
      _id: 'd-edit',
      doc: 'docs/boss-hp',
      op: 'replace',
      blk: rivenOrigIdx - 1,
      cell: 2,
      before: rivenOldHp,
      after: rivenNewHp,
      ok: 1,
      by: '协作者甲',
      anchor: { sect: '突袭', rowId: ['最后一愿', '千语魅痕'] },
    },
    {
      _id: 'd-ins',
      doc: 'docs/boss-hp',
      op: 'insert_after',
      blk: rivenOrigIdx - 1,
      cell: -1,
      before: rivenNewLine,
      after: insertedLine,
      ok: 1,
      by: '协作者甲',
      anchor: { sect: '突袭', rowId: ['最后一愿', '千语魅痕'] },
    },
  ]

  const { studio: st5 } = mountStudioDom(dom, bridge, { autoMount: false })
  bridge.shade()
  st5.mount(bridge)

  const tbodyRows = dom.querySelectorAll('main table tbody tr')
  const lwMorgethTr = tbodyRows.find((tr) => tr.textContent.includes('守塔人摩格斯') && tr.textContent.includes('125'))
  const panMorgethTr = tbodyRows.find((tr) => tr.textContent.includes('守塔人摩格斯') && tr.textContent.includes('794'))
  const rivenTr = tbodyRows.find((tr) => tr.textContent.includes('千语魅痕'))

  assert.ok(lwMorgethTr && panMorgethTr && rivenTr, '静态 DOM 应包含最后一愿与众神殿的守塔人摩格斯及千语魅痕')
  assert.equal(lwMorgethTr.classList.contains('se-row-deleted'), true, '待上线删除必须精准挂在最后一愿的守塔人摩格斯上')
  assert.equal(lwMorgethTr.classList.contains('se-pass'), true)
  assert.equal(lwMorgethTr.firstElementChild.classList.contains('se-has-tag'), true, '合并子行删除标签应落在首领名列并标记 se-has-tag')
  assert.ok(lwMorgethTr.firstElementChild.textContent.includes('待上线删除'))

  assert.equal(panMorgethTr.classList.contains('se-row-deleted'), false, '众神殿的同名守塔人摩格斯不得被误标删除')
  assert.equal(rivenTr.classList.contains('se-row-deleted'), false, '千语魅痕不得被位移错标删除')
  assert.ok(rivenTr.textContent.includes('185000'), '千语魅痕生命值应显示已通过待上线新值')

  const addedTr = rivenTr.nextElementSibling
  assert.ok(addedTr && addedTr.classList.contains('se-row-added') && addedTr.classList.contains('se-pass'), '待上线新增行必须精准插入在千语魅痕正下方')
  assert.ok(addedTr.textContent.includes('测试首领·星界投影') && addedTr.textContent.includes('待上线新增行'))
  assert.equal(addedTr.children[1].classList.contains('se-has-tag'), true, '新增行标签宿格必须标记 se-has-tag 防止列间溢出')

  // Verify edit.css rules for Defect #1 & Defect #2
  const editCss = fs.readFileSync(path.join(site, 'admin/edit.css'), 'utf8')
  assert.match(editCss, /td > \.se-tag,\s*th > \.se-tag\s*\{[\s\S]*?display:\s*block;[\s\S]*?white-space:\s*normal;/, '表格内 .se-tag 必须块级换行不溢出')
  assert.match(editCss, /\.se-on \.r-empty-slot\[title\][\s\S]*?attr\(title\)/, '空槽必须支持读取 title 属性')
  assert.match(editCss, /\.se-on \.r-empty-slot\[data-hint\][\s\S]*?attr\(data-hint\)/, '空槽必须支持读取 data-hint 属性')
})

runTest('Plan B: icon classification, lossless round-trip, gear icon search (weapons + exotic armor), in-place chip replacement, and locked-chip adjacency guard', () => {
  const wData = readGz('weapons/index.json.gz')
  assert.equal(wData.w.length, 2208, '武器库应有 2208 把武器')
  assert.equal(wData.a.length, 348, '异域护甲库应有 348 件异域护甲')

  // 1. classifyImgSrc distinguishes gear (assets/icons/<32hex>.webp) vs locked (page-private icons/<10hex>.webp etc.)
  const sampleWHash = '52e8bb636771f4731da3f73f06fcad04'
  assert.deepEqual({ ...E.classifyImgSrc(`assets/icons/${sampleWHash}.webp`) }, { kind: 'gear', hash: sampleWHash })
  assert.deepEqual({ ...E.classifyImgSrc(`../assets/icons/${sampleWHash.toUpperCase()}.webp`) }, { kind: 'gear', hash: sampleWHash })
  assert.deepEqual({ ...E.classifyImgSrc(`../../assets/icons/${sampleWHash}.webp`) }, { kind: 'gear', hash: sampleWHash })
  assert.deepEqual({ ...E.classifyImgSrc('icons/1a2b3c4d5e.webp') }, { kind: 'locked', hash: '' })
  assert.deepEqual({ ...E.classifyImgSrc('../icons/1a2b3c4d5e.webp') }, { kind: 'locked', hash: '' })
  assert.deepEqual({ ...E.classifyImgSrc('assets/icons/short123.webp') }, { kind: 'locked', hash: '' })

  // 2. dialectToRichHtml emits .se-img-gear vs .se-img-locked and round-trips 100% losslessly via richElToDialect
  const mixedMd = `![](../../assets/icons/${sampleWHash}.webp) {el-arc|电弧} · ![](icons/1a2b3c4d5e.webp) 首领技能`
  const mixedHtml = E.dialectToRichHtml(mixedMd, { here: '../../' })
  assert.match(mixedHtml, /class="se-img-chip se-img-gear"[^>]*data-src="\.\.\/\.\.\/assets\/icons\/52e8bb636771f4731da3f73f06fcad04\.webp"[^>]*data-ico-hash="52e8bb636771f4731da3f73f06fcad04"/)
  assert.match(mixedHtml, /class="se-img-chip se-img-locked"[^>]*data-src="icons\/1a2b3c4d5e\.webp"[^>]*data-img-lock="1"/)
  assert.equal(E.richElToDialect(parseRichHtml(mixedHtml), { lineBreak: '\\\\' }), mixedMd)

  // 3. searchGearIcons across real weapons & exotic armor + canonical B.HERE path generation
  const soloHits = E.searchGearIcons(wData, '单人合唱', 'weapon', { here: '../../' })
  assert.ok(soloHits.length >= 1)
  assert.equal(soloHits[0].kind, 'weapon')
  assert.equal(soloHits[0].name, '单人合唱')
  assert.equal(soloHits[0].src, `../../assets/icons/${soloHits[0].iconHash}.webp`)
  assert.equal(soloHits[0].meta, '异域 · 自动步枪 · 虚空')

  const armorHits = E.searchGearIcons(wData, '星火协议', 'armor', { here: '../' })
  assert.equal(armorHits.length, 1, '同名同图标的异域护甲多版本应去重')
  assert.equal(armorHits[0].kind, 'armor')
  assert.equal(armorHits[0].name, '星火协议')
  assert.equal(armorHits[0].src, `../assets/icons/${armorHits[0].iconHash}.webp`)
  assert.equal(armorHits[0].meta, '异域护甲 · 术士 · 胸部护甲')

  const byHashHits = E.searchGearIcons(wData, armorHits[0].iconHash, 'all', { here: '' })
  assert.ok(byHashHits.some((h) => h.name === '星火协议' && h.src === `assets/icons/${armorHits[0].iconHash}.webp`))
  const capped = E.searchGearIcons(wData, '', 'all', { here: '../' })
  assert.equal(capped.length, 30, '默认空查询结果上限应为 30 条防卡顿')

  // findGearByIconHash resolves known weapon/armor and returns null for non-library icon
  assert.equal(E.findGearByIconHash(wData, soloHits[0].iconHash).name, '单人合唱')
  assert.equal(E.findGearByIconHash(wData, armorHits[0].iconHash).name, '星火协议')
  assert.equal(E.findGearByIconHash(wData, '00000000000000000000000000000000'), null)

  // Pinyin matching in searchGearIcons when window.starsidePy is ready
  const py = loadPinyin()
  const pyStudio = loadStudio({ window: { starsideDialect: dialect, starsidePy: py }, ...STD_GLOBALS })
  const pySolo = pyStudio.engine.searchGearIcons(wData, 'drhc', 'weapon', { here: '../../', limit: 20 })
  assert.ok(pySolo.some((h) => h.name === '单人合唱'), 'searchGearIcons 应支持武器简拼检索')
  const pyArmor = pyStudio.engine.searchGearIcons(wData, 'xhxy', 'armor', { here: '../../', limit: 20 })
  assert.ok(pyArmor.some((h) => h.name === '星火协议'), 'searchGearIcons 应支持异域护甲简拼检索')

  // 4. Replacing .se-img-gear data-src in DOM serializes with new icon and preserves surrounding text
  const env = createRichDomEnv()
  const SE = env.engine
  const rich = env.makeRich(`前缀 ![](../../assets/icons/${sampleWHash}.webp) {exotic|旧武器} 与 ![](icons/1a2b3c4d5e.webp) 私有图`)
  const gearChip = rich.querySelectorAll('.se-img-chip').find((c) => c.classList.contains('se-img-gear'))
  const lockedChip = rich.querySelectorAll('.se-img-chip').find((c) => c.classList.contains('se-img-locked'))
  assert.ok(gearChip && lockedChip)
  gearChip.setAttribute('data-src', soloHits[0].src)
  gearChip.setAttribute('data-ico-hash', soloHits[0].iconHash)
  assert.equal(
    SE.richElToDialect(rich, { lineBreak: '\\\\' }),
    `前缀 ![](${soloHits[0].src}) {exotic|旧武器} 与 ![](icons/1a2b3c4d5e.webp) 私有图`
  )

  // 5. adjacentLockedChip catches Backspace/Delete next to .se-img-locked while allowing .se-img-gear
  const textAfterLocked = lockedChip.nextSibling
  const rBackLocked = env.selectRange(textAfterLocked, 0, textAfterLocked, 0)
  assert.equal(SE.adjacentLockedChip(rich, rBackLocked, -1), lockedChip, 'Backspace 紧邻私图必须被拦截')
  const textBeforeLocked = lockedChip.previousSibling
  const rDelLocked = env.selectRange(textBeforeLocked, textBeforeLocked.nodeValue.length, textBeforeLocked, textBeforeLocked.nodeValue.length)
  assert.equal(SE.adjacentLockedChip(rich, rDelLocked, 1), lockedChip, 'Delete 紧邻私图必须被拦截')
  const textAfterGear = gearChip.nextSibling
  const rBackGear = env.selectRange(textAfterGear, 0, textAfterGear, 0)
  assert.equal(SE.adjacentLockedChip(rich, rBackGear, -1), null, '装备图标不锁定，允许正常退格')
})

runTest('Flat rec paths perk1 and masterwork open in perk mode with isMw flag', () => {
  const { bridge: b, dom: d } = loadEditCoreWithDom(KEYS_DEMO_HTML)
  b.decode()
  b.S.me = { uid: 'u1', lv: 1 }
  b.S.md = KEYS_DEMO_MD
  b.S.lines = b.S.md.split('\n')
  b.S.hash = 'h1'
  b.S.on = true
  b.S.pend = []
  b.S.done = []
  b.S.recNow = {}
  b.S.map = {
    e: [
      ['reviews/lgpig/item:1111111111', 'perk1', '{perk|医治}', '测试枪 · 推荐第 3 栏'],
      ['reviews/lgpig/item:1111111111', 'masterwork', '射程', '测试枪 · 大师杰作'],
    ],
  }
  const tdP1 = d.querySelector('h2') || d.querySelector('main')
  const tdMw = d.querySelector('section') || d.querySelector('body')
  b.ORIGIN.set(tdP1, [0])
  b.ORIGIN.set(tdMw, [1])
  const { studio } = mountStudioDom(d, b)

  studio.openNode(tdP1)
  const p1ModeBtn = d.querySelector('.se-mode-btn[data-mode="perk"]')
  const p1Input = d.querySelector('.se-perk-in')
  assert.ok(p1ModeBtn && p1ModeBtn.getAttribute('aria-pressed') === 'true', 'flat perk1 应触发 perk 模式')
  assert.ok(p1Input && p1Input.getAttribute('placeholder').includes('Perk'), 'perk1 不应误判为 masterwork')

  studio.openNode(tdMw)
  const mwModeBtn = d.querySelector('.se-mode-btn[data-mode="perk"]')
  const mwInput = d.querySelector('.se-perk-in')
  assert.ok(mwModeBtn && mwModeBtn.getAttribute('aria-pressed') === 'true', 'flat masterwork 应触发 perk 模式')
  assert.ok(mwInput && mwInput.getAttribute('placeholder').includes('大师属性'), 'flat masterwork 应置 isMw: true')
})

function submissionPage(count = 0) {
  const rows = Array.from({ length: count || 1 }, (_, i) => `甲${i}`)
  const { bridge: b, dom: d } = loadEditCoreWithDom(`
    <link rel="stylesheet" href="../assets/site.css">
    <main data-src="docs/demo" data-src-hash="h1">
      <p data-b="1">原段落</p>
      <table><tbody>${rows.map(label => `<tr data-b="1"><th>${label}</th><td>原值</td></tr>`).join('')}</tbody></table>
    </main>`)
  b.decode()
  const md = '# 演示\n原段落\n' + rows.map(label => `| ${label} | 原值 |`).join('\n')
  Object.assign(b.S, { me: { uid: 'u1', lv: 1 }, md, lines: md.split('\n'), hash: 'h1', on: true, pend: [], done: [] })
  const drafts = {}
  for (let i = 0; i < count; i++) {
    const key = `docs/demo::blk:${i + 2}:cell:1`
    drafts[key] = { key, doc: b.DOC, kind: 'doc', op: 'replace', blk: i + 2, cell: 1, before: '原值', after: `改动${i}` }
  }
  const store = { sa_studio_drafts_v1: JSON.stringify(drafts) }
  const requests = []
  const pending = new Map()
  let nextId = 0
  b.call = (action, body) => new Promise((resolve, reject) => {
    if (action === 'edrop') {
      if (pending.delete(body.id)) resolve({ ok: 1 })
      else reject(new Error('conflict'))
      return
    }
    assert.equal(action, 'chg_batch')
    requests.push({ items: body.items, resolve, reject })
  })
  b.reload = async () => { b.S.pend = [...pending.values()] }
  const { studio } = mountStudioDom(d, b, { store })
  b.shade = studio.paintDrafts
  const $ = sel => d.querySelector(sel)
  const input = (value, idx = 0) => {
    const field = $(`.se-field[data-fidx="${idx}"]`)
    field.querySelector('[data-mode="src"]').onclick()
    const ta = field.querySelector('.se-src-ta')
    ta.value = value
    ta.dispatchEvent(new Event('input'))
  }
  const accept = (errors = {}) => {
    const req = requests.at(-1)
    const results = req.items.map((item, i) => {
      if (errors[i]) return { ok: 0, error: errors[i] }
      const id = item.editId || `edit-${nextId++}`
      if (item.editId && !pending.has(id)) return { ok: 0, error: 'conflict' }
      pending.set(id, { ...item, _id: id, ok: 0, uid: b.S.me.uid })
      return { ok: 1, id }
    })
    return async () => {
      req.resolve({ results })
      await new Promise(setImmediate)
    }
  }
  const reply = errors => accept(errors)()
  return { $, input, studio, bridge: b, requests, accept, reply, drafts: () => Object.values(JSON.parse(store.sa_studio_drafts_v1)) }
}

for (const failLast of [true, false]) {
  runTest(`submitBasket preserves same-cell edits made in flight when chunk 2 ${failLast ? 'fails' : 'succeeds'}`, async () => {
    const { $, input, studio, requests, reply, drafts } = submissionPage(31)
    $('#se-pill-draft').onclick()
    $('#se-btn-submit').onclick()
    $('#se-basket-submit').onclick()
    assert.equal(requests.length, 1, '并发点击不得重复发包')
    assert.equal(requests[0].items.length, 30)
    assert.equal(requests[0].items[0].after, '改动0')
    assert.equal($('#se-btn-submit').disabled, true)
    assert.equal($('#se-basket-submit').disabled, true)

    studio.openNode($('main td'))
    input('新草稿')
    $('#se-close-drawer').onclick()
    await reply()
    assert.equal(requests[1].items.length, 1)
    assert.equal(requests[1].items[0].after, '改动30')
    assert.deepEqual(drafts().map(it => it.after), ['新草稿', '改动30'], '已确认的改动不应滞留到下一批返回')
    if (failLast) {
      requests[1].reject(new Error('network reset'))
      await new Promise(setImmediate)
      assert.match($('.se-toast').textContent, /network reset/)
    } else await reply()

    const left = failLast ? ['新草稿', '改动30'] : ['新草稿']
    assert.deepEqual(drafts().map(it => it.after), left)
    assert.equal($('#se-pill-wait b').textContent, failLast ? '30' : '31')
    assert.match($('main td').textContent, /新草稿/)
    assert.equal($('#se-btn-submit').disabled, false)
    $('#se-pill-draft').onclick()
    const retry = $('#se-basket-submit')
    assert.equal(Boolean(retry.disabled) || retry.hasAttribute('disabled'), false)
    assert.ok(retry.textContent.includes(`(${left.length})`))
    retry.onclick()
    assert.deepEqual(Array.from(requests[2].items, it => it.after), left)
    await reply()
    assert.deepEqual(drafts(), [])
    assert.equal($('#se-btn-submit').disabled, true)
  })
}

runTest('submitBasket applies failures only to the submitted version and does not re-stage the active editor', async () => {
  const { $, input, studio, requests, reply, drafts } = submissionPage(3)
  $('#se-btn-submit').onclick()
  studio.openNode($('main td'))
  input('新草稿')
  await reply({ 0: 'stale', 2: 'bad cell' })
  assert.deepEqual(drafts().map(d => [d.after, d.error]), [['新草稿', undefined], ['改动2', '格号不合法']])
  $('#se-pill-draft').onclick()
  assert.match($('.se-basket-err').textContent, /格号不合法/)
  studio.openNode($('main td'))
  $('#se-btn-submit').onclick()
  assert.deepEqual(Array.from(requests[1].items, it => it.after), ['新草稿', '改动2'])
  await reply()
  assert.deepEqual(drafts(), [], '成功后收起仍打开的编辑器不得重新暂存旧值')
})

runTest('submitBasket preserves updated row and block insertions and resubmits against their accepted IDs', async () => {
  const { $, studio, input, requests, reply, drafts } = submissionPage()
  studio.openNode($('main td'))
  $('[data-sact="dup-row"]').onclick()
  studio.openNode($('main p'))
  $('[data-sact="ins-blk"]').onclick()
  input('新增段落')
  $('#se-btn-submit').onclick()
  assert.deepEqual(Array.from(requests[0].items, it => it.after), ['| 甲0 | 原值 |', '新增段落'])
  $('.se-row-added').onclick()
  input('新版行', 1)
  $('.se-blk-added').onclick()
  input('新版块')
  $('#se-close-drawer').onclick()
  await reply()
  assert.deepEqual(drafts().map(d => d.after), ['| 甲0 | 新版行 |', '新版块'])
  assert.deepEqual(drafts()[0].meta.cells, ['甲0', '新版行'])
  $('#se-btn-submit').onclick()
  assert.deepEqual(Array.from(requests[1].items, it => [it.editId, it.after]), [
    ['edit-0', '| 甲0 | 新版行 |'], ['edit-1', '新版块'],
  ])
  await reply()
  assert.deepEqual(drafts(), [])
})

runTest('submitBasket links receipts across remounts without reviving a discarded insertion or binding its replacement', async () => {
  const { $, studio, bridge, input, requests, reply, drafts } = submissionPage()
  studio.openNode($('main td'))
  $('[data-sact="dup-row"]').onclick()
  studio.openNode($('main p'))
  $('[data-sact="ins-blk"]').onclick()
  input('旧段落')
  $('#se-btn-submit').onclick()
  studio.unmount()
  studio.mount({ ...bridge })
  $('.se-row-added').onclick()
  input('重进后改行', 1)
  $('.se-blk-added').onclick()
  $('#se-revert-cur').onclick()
  studio.openNode($('main p'))
  $('[data-sact="ins-blk"]').onclick()
  input('另一个段落')
  await reply()
  assert.deepEqual(drafts().map(d => [d.after, d.editId]), [
    ['| 甲0 | 重进后改行 |', 'edit-0'], ['另一个段落', undefined],
  ])
  $('#se-btn-submit').onclick()
  assert.deepEqual(Array.from(requests[1].items, d => [d.after, d.editId]), [
    ['| 甲0 | 重进后改行 |', 'edit-0'], ['另一个段落', undefined],
  ])
  await reply()
  assert.deepEqual(bridge.S.pend.map(p => p.after), ['| 甲0 | 重进后改行 |', '旧段落', '另一个段落'])
})

for (const failRefresh of [false, true]) {
  runTest(`withdrawProposal releases only the withdrawn insertion when refresh ${failRefresh ? 'fails' : 'succeeds'}`, async () => {
    const { $, studio, bridge, input, requests, reply, drafts } = submissionPage()
    studio.openNode($('main td'))
    $('[data-sact="dup-row"]').onclick()
    studio.openNode($('main p'))
    $('[data-sact="ins-blk"]').onclick()
    input('旧段落')
    $('#se-btn-submit').onclick()
    $('.se-row-added').onclick()
    input('新版行', 1)
    $('.se-blk-added').onclick()
    input('新版块')
    await reply()

    $('.se-blk-added.se-wait').onclick()
    const reload = bridge.reload
    if (failRefresh) bridge.reload = async () => { throw new Error('refresh unavailable') }
    $('#se-srv-withdraw').onclick()
    await new Promise(setImmediate)
    assert.deepEqual(drafts().map(d => [d.after, d.editId]), [
      ['| 甲0 | 新版行 |', 'edit-0'], ['新版块', undefined],
    ])
    assert.equal($('.se-blk-added.se-wait'), null)
    if (failRefresh) assert.match($('.se-toast').textContent, /已撤回.*刷新待审失败.*refresh unavailable/)

    bridge.reload = reload
    studio.unmount()
    studio.mount({ ...bridge })
    $('#se-btn-submit').onclick()
    assert.deepEqual(Array.from(requests[1].items, d => [d.after, d.editId]), [
      ['| 甲0 | 新版行 |', 'edit-0'], ['新版块', undefined],
    ])
    await reply()
    assert.deepEqual(drafts(), [])
    assert.deepEqual(bridge.S.pend.map(p => p.after), ['| 甲0 | 新版行 |', '新版块'])
  })
}

for (const action of ['edit', 'keep', 'clear', 'reject withdrawal']) {
  runTest(`submitBasket handles withdrawal before the insertion receipt after remount: ${action}`, async () => {
    const { $, studio, bridge, input, requests, accept, reply, drafts } = submissionPage()
    studio.openNode($('main p'))
    $('[data-sact="ins-blk"]').onclick()
    input('初稿')
    $('#se-btn-submit').onclick()
    if (action !== 'keep') input('新版')
    const deliver = accept()
    studio.unmount()
    await bridge.reload()
    const remounted = { ...bridge }
    studio.mount(remounted)
    $('.se-blk-added.se-wait').onclick()
    if (action === 'reject withdrawal') remounted.call = async () => { throw new Error('permission denied') }
    await $('#se-srv-withdraw').onclick()
    remounted.call = bridge.call
    if (action === 'clear') {
      $('#se-pill-draft').onclick()
      $('#se-basket-clear').onclick()
    }
    await deliver()
    if (action === 'clear') {
      assert.deepEqual(drafts(), [])
      assert.equal($('#se-btn-submit').disabled, true)
      return
    }
    const next = action === 'keep' ? '初稿' : '新版'
    const id = action === 'reject withdrawal' ? 'edit-0' : undefined
    assert.deepEqual(drafts().map(d => [d.after, d.editId]), [[next, id]])
    $('#se-btn-submit').onclick()
    assert.deepEqual(Array.from(requests[1].items, d => [d.after, d.editId]), [[next, id]])
    await reply()
    assert.deepEqual(drafts(), [])
    assert.deepEqual(bridge.S.pend.map(p => p.after), [next])
  })
}

runTest('submitBasket snapshots queued insertions and reports refresh errors separately from accepted writes', async () => {
  const { $, studio, input, requests, reply, drafts, bridge } = submissionPage(30)
  studio.openNode($('main p'))
  $('[data-sact="ins-blk"]').onclick()
  input('提交时的段落')
  $('#se-btn-submit').onclick()
  input('下一版段落')
  await reply()
  assert.equal(requests[1].items[0].after, '提交时的段落')
  bridge.reload = async () => { throw new Error('refresh unavailable') }
  await reply()
  assert.deepEqual(drafts().map(d => d.after), ['下一版段落'])
  assert.match($('.se-toast').textContent, /已提交 31 处.*刷新待审失败.*refresh unavailable/)
  assert.doesNotMatch($('.se-toast').textContent, /提交失败/)
  assert.equal($('#se-btn-submit').disabled, false)
})

runTest('Reorder view strips item: prefix on added weapon delete and prefetchRec catches JSON.parse throw', async () => {
  const wData = readGz('weapons/index.json.gz')
  const sampleLeg = wData.w.find((r) => String(r[8]) === '5')
  assert.ok(sampleLeg)
  const [wHash, wName] = sampleLeg
  const recId = 'reviews/lgpig/item:' + wHash

  const { bridge: b, dom: d } = loadEditCoreWithDom(KEYS_DEMO_HTML)
  b.decode()
  b.S.me = { uid: 'u1', lv: 1 }
  b.S.md = KEYS_DEMO_MD
  b.S.lines = b.S.md.split('\n')
  b.S.hash = 'h1'
  b.S.on = true
  b.S.pend = []
  b.S.done = []
  b.call = (action) => {
    if (action === 'pend') {
      return Promise.resolve({ recs: { [recId]: { json: '{broken-json', by: '甲' } } })
    }
    return Promise.resolve({})
  }

  mountStudioDom(d, b, { win: { starsideBoot: { load: () => Promise.resolve(wData) } } })
  d.querySelector('.se-sect-btn').onclick({ stopPropagation() {} })
  await Promise.resolve()
  await Promise.resolve()

  const wq = d.querySelector('#se-wpn-q')
  wq.value = wName
  wq.oninput()
  d.querySelector('[data-whash="' + wHash + '"]').onclick()
  await new Promise((r) => setTimeout(r, 0))

  // prefetchRec must catch JSON.parse error, reset loading, and render error + retry button
  assert.ok(d.querySelector('#se-nw-retry'), 'JSON.parse 异常应被 catch 并显示重试按钮而非卡死在 loading')
  assert.doesNotMatch(d.querySelector('#se-drawer-body').textContent, /正在读取该武器当前站内字段/)

  // Delete newly added weapon from reorder list -> must strip item: prefix and remove backfill card
  const delBtns = d.querySelectorAll('[data-ro-act="del"]')
  assert.ok(delBtns.length >= 3)
  delBtns[delBtns.length - 1].onclick()
  assert.equal(d.querySelector('.se-new-wpn-card'), null, '删除刚加入的武器后须剥离 item: 前缀并移除补录卡片')
})

if (require.main === module && !process.execArgv.includes('--test')) {
  void require('./harness.cjs').main()
}
