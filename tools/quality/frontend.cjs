'use strict'
const {
  assert, fs, path, vm, zlib, site,
  test, funcSource, readGz, loadPinyin, createBootSandbox,
} = require('./harness.cjs')

test('app.js and the page-specific modules it lazy-loads stay in step', () => {
  const app = fs.readFileSync(path.join(site, 'assets/app.js'), 'utf8')
  const code = app.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [file, gone] of [['chart.js', 'chart'], ['rota.js', 'rota'], ['home.js', 'home']]) {
    assert.ok(fs.existsSync(path.join(site, 'assets', file)), `assets/${file} 不在`)
    assert.match(code, new RegExp(`lazy\\('${file}'\\)`), `app.js 没有 lazy('${file}')`)
    assert.doesNotMatch(code, new RegExp(`(?<![.\\w])${gone}\\s*\\(`),
      `app.js 还在直接调 ${gone}()，但它已经搬进 assets/${file} 了`)
    const mod = fs.readFileSync(path.join(site, 'assets', file), 'utf8')
    assert.match(mod, /export default function init\s*\(/, `assets/${file} 没有 export default init`)
  }
  assert.match(code, /document\.currentScript/,
    'app.js 要按自己的 src 算模块路径：classic script 里 import() 的相对路径按文档基址解')
})

test('the site search index unpacks into full records that carry the English names', () => {
  const ctx = {}
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(funcSource('assets/home.js', 'unpack') + '\nthis.unpack = unpack', ctx)
  const rows = ctx.unpack(readGz('assets/search.json.gz').data)
  const pages = new Set(rows.filter((r) => !r.n).map((r) => r.u))
  const entries = rows.filter((r) => r.n)
  assert.ok(entries.length > 3000, `只读到 ${entries.length} 个条目`)
  for (const r of entries) {
    assert.ok(pages.has(r.u), `${r.n} 没挂到页面上：${r.u}`)
    assert.ok(typeof r.a === 'string' && r.a && typeof r.l === 'string' && r.l,
      `${r.u} 的 ${r.n} 没挂到分节上`)
    assert.ok(typeof r.x === 'string' && !r.x.includes('¶'), `${r.u} 的 ${r.n} 全文没展开`)
  }
  const got = entries.filter((r) => r.n === '雪上加霜')
  assert.ok(got.length, '搜索索引里没有雪上加霜')
  for (const r of got) {
    assert.ok(r.x.endsWith('One-Two Punch'), `雪上加霜的全文没带上英文名：${r.x.slice(-40)}`)
  }
  const withEn = entries.filter((r) => /[A-Za-z][A-Za-z .,'-]{2,}$/.test(r.x)).length
  assert.ok(withEn > 1500, `只有 ${withEn} 个条目带英文名，英文没接进来`)
})

function loadHomeSearch(extra = {}) {
  const ctx = { ...extra }
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(
    ['unpack', 'isDdc', 'libJump', 'ranked'].map((n) => funcSource('assets/home.js', n)).join('\n')
    + '\nthis.unpack=unpack;this.isDdc=isDdc;this.libJump=libJump;this.ranked=ranked',
    ctx
  )
  const packed = readGz('assets/search.json.gz').data
  const index = ctx.unpack(packed)
  const pages = {}
  index.forEach((r) => {
    if (!r.n) {
      r._title = (r.t || '').toLowerCase()
      r._desc = (r.d || '').toLowerCase()
      r._t = (r._title + ' ' + r._desc).trim()
      pages[r.u] = r
    } else {
      r._n = r.n.toLowerCase()
      r._x = (r.x || '').toLowerCase()
    }
  })
  const hit = (hay, terms) => terms.every((t) => hay.includes(t))
  const run = (q, scope) => ctx.ranked(index, pages, q.toLowerCase().split(/\s+/).filter(Boolean), hit, q, scope)
  return { ctx, packed, index, pages, hit, run }
}

test('homepage search ranks Compendium pages first and jumps to the weapons library', () => {
  const { packed, run } = loadHomeSearch()
  const flag = (url) => packed.some((r) => r && r.u === url && r.c === 1)
  assert.equal(flag('exotic-weapon/index.html'), true, '异域武器详解该标 c:1')
  assert.equal(flag('exotic-armor/index.html'), true, '异域护甲详解该标 c:1')
  assert.equal(flag('weapon-perks/index.html'), true, '武器 PERK 该标 c:1')
  assert.equal(flag('exotic-weapons/index.html'), false, '刷取清单-异域武器不该标 c')
  assert.equal(flag('shopping-primary/index.html'), false, '购物清单不该标 c')

  const gun = run('枯萎囤积')
  const same = gun.filter((r) => r.n === '枯萎囤积' && !r.jump)
  assert.ok(same.length >= 2, `枯萎囤积该同时命中详解与刷取清单，实际 ${same.length} 条`)
  assert.equal(same[0].u, 'exotic-weapon/index.html',
    `枯萎囤积第一条该是异域武器详解，实际是 ${same[0].u}`)
  const jumpAt = gun.findIndex((r) => r.jump)
  assert.ok(jumpAt > 0, '枯萎囤积该有一条跳到军械库')
  assert.equal(gun[jumpAt].u, 'weapons/index.html')
  assert.equal(gun[jumpAt].n, '枯萎囤积')
  const farm = gun.findIndex((r) => r.n === '枯萎囤积' && r.u === 'exotic-weapons/index.html')
  assert.ok(farm > jumpAt, '军械库跳转该夹在详解与刷取清单之间')

  const pagesHit = run('异域武器').filter((r) => !r.n && !r.jump)
  assert.ok(pagesHit.length, '搜异域武器该命中页面')
  assert.equal(pagesHit[0].u, 'exotic-weapon/index.html',
    `异域武器第一条页面该是详解，实际是 ${pagesHit[0].u}`)
  assert.ok(run('异域武器').some((r) => r.jump), '搜异域武器该有军械库跳转')

  const armorPages = run('异域护甲').filter((r) => !r.n && !r.jump)
  assert.ok(armorPages.length, '搜异域护甲该命中页面')
  assert.equal(armorPages[0].u, 'exotic-armor/index.html',
    `异域护甲第一条页面该是详解，实际是 ${armorPages[0].u}`)
  assert.ok(!run('异域护甲').some((r) => r.jump), '搜异域护甲不该跳出军械库')

  assert.ok(!run('卡鲁斯大帝').some((r) => r.jump), '搜首领不该跳出军械库')

  const nameOnly = run('悬停爆破', 'name')
  const bodyOnly = run('悬停爆破', 'body')
  const allRows = run('悬停爆破', 'all')
  assert.equal(nameOnly.length, 0, '按名称搜正文词不该命中')
  assert.ok(bodyOnly.length > 0, '按详情搜正文词应当命中')
  assert.ok(allRows.length >= bodyOnly.length, '全部搜索应包含详情命中')
})

test('item names match full pinyin, initials, and mixed input, descriptions do not', () => {
  const ctx = { window: {} }
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/pinyin-match.js'), 'utf8'), ctx,
    { filename: 'assets/pinyin-match.js' })
  const py = ctx.starsidePyInit(readGz('assets/pinyin-dict.json.gz'))
  assert.ok(py && typeof py.match === 'function', 'pinyin-match.js 没挂上 starsidePy')
  for (const [name, want, msg] of [
    ['故我在', true], ['故我在（电弧元素）', true, '站内消歧括注剥掉后仍是物品名'],
    ['虹吸', true], ['埃希恩记忆', true], ['卡鲁斯大帝', false], ['最后一愿', false],
  ]) assert.equal(py.isItem(name), want, msg || name)

  for (const [name, want] of [
    ['枯萎囤积', 'Witherhoard'], ['故我在', 'Ergo Sum'], ['故我在（电弧元素）', 'Ergo Sum'], ['虹吸', ''],
  ]) assert.equal(py.enOf(name), want, name)

  for (const [name, q, want] of [
    ['故我在', 'gwz', true], ['虹吸', 'hx', true], ['枯萎囤积', 'witherhoard', true],
    ['雪上加霜', 'one-two', true], ['雪上加霜', 'onetwopunch', true], ['旅行者的选择', 'travelers', true],
    ['卡鲁斯大帝', 'kalusidadi', false], ['卡鲁斯大帝', 'calus', false],
  ]) assert.equal(py.hit(name, [q]), want, `${name}/${q}`)

  for (const [name, q, want, msg] of [
    ['故我在', 'guwozai', true], ['故我在', 'gwz', true], ['故我在', '故wo', true], ['故我在', 'gwozai', true],
    ['雪上加霜', 'xsjs', true], ['雪上加霜', 'xueshangjiashuang', true],
    ['行者', 'xingzhe', true], ['行者', 'hangzhe', true],
    ['侏罗纪绿', 'lv', true], ['侏罗纪绿', 'lu', true],
    ['旅行者的选择', 'lvxingzhe', true], ['旅行者的选择', 'luxingzhe', true],
    ['故我在', 'wz', true, '从名字中间连着匹配（我在）'],
    ['故我在', 'gz', false, '简拼不能跳过中间的字'],
    ['故我在', 'daojian', false, '介绍里的字不该靠拼音命中名字'],
  ]) assert.equal(py.match(name, q), want, msg || `${name}/${q}`)

  const { run } = loadHomeSearch({ starsidePy: py })
  const named = (q) => run(q).filter((r) => r.n && !r.jump)
  const gwz = named('gwz')
  assert.ok(gwz.some((r) => r.n === '故我在' || r.n.startsWith('故我在')),
    'gwz 该命中故我在')
  for (const r of gwz) {
    assert.ok(py.match(r.n, 'gwz'), `${r.n} 不该仅因介绍被 gwz 命中`)
  }
  const full = named('guwozai')
  assert.ok(full.some((r) => r.n === '故我在' || r.n.startsWith('故我在')),
    'guwozai 该命中故我在')
  const rest = run('guwozai').filter((r) => r.n && !r.jump && !py.match(r.n, 'guwozai'))
  assert.equal(rest.length, 0, '介绍里写到故我在的条目不该靠拼音进名字档')
  assert.equal(named('kalusidadi').length, 0, '首领名不是物品，不该被拼音搜到')
  assert.equal(named('zuihouyiyuan').length, 0, '副本名不是物品，不该被拼音搜到')
  assert.ok(named('hx').some((r) => r.n === '虹吸'), 'hx 该命中护甲模组族虹吸')
  assert.ok(named('witherhoard').some((r) => r.n === '枯萎囤积'),
    'witherhoard 该作为条目名命中枯萎囤积')
  assert.ok(named('ergosum').some((r) => r.n === '故我在' || r.n.startsWith('故我在')),
    'ergosum 该命中故我在')
  assert.equal(named('calus').filter((r) => r.n === '卡鲁斯大帝').length, 0,
    '首领英文名不在物品表里')
})
function domStub () {
  function El (tag, cls) {
    this.tagName = (tag || 'div').toUpperCase()
    this.className = cls || ''; this.children = []; this.parentNode = null
    this.dataset = {}; this.attrs = {}; this._text = ''; this.hidden = false
    this.classList = { toggle () {}, add () {}, remove () {}, contains () { return false } }
    this.value = ''
    this.style = { setProperty () {} }
  }
  El.prototype.appendChild = function (c) {
    if (c && c.tagName === 'FRAG') {
      c.children.slice().forEach((x) => this.insertBefore(x, null))
      return c
    }
    this.insertBefore(c, null); return c
  }
  El.prototype.insertBefore = function (c, ref) {
    // 真 DOM 在参照节点不是自己的孩子时抛 NotFoundError。**壳必须照抛**：
    // 静默 append 会让「搬走再搬回来」那条路在测试里一路绿，而线上第一次点就崩。
    if (ref && ref.parentNode !== this) {
      throw new Error('NotFoundError: 参照节点不在这个列表里')
    }
    if (c.parentNode) c.parentNode.children.splice(c.parentNode.children.indexOf(c), 1)
    c.parentNode = this
    const at = ref ? this.children.indexOf(ref) : -1
    if (at < 0) this.children.push(c); else this.children.splice(at, 0, c)
    return c
  }
  Object.defineProperty(El.prototype, 'firstChild', {
    get () { return this.children[0] || null }
  })
  Object.defineProperty(El.prototype, 'nextElementSibling', {
    get () {
      if (!this.parentNode) return null
      return this.parentNode.children[this.parentNode.children.indexOf(this) + 1] || null
    }
  })
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v) }
  El.prototype.removeAttribute = function (k) { delete this.attrs[k] }
  El.prototype.getAttribute = function (k) { return k in this.attrs ? this.attrs[k] : null }
  El.prototype.hasAttribute = function (k) { return k in this.attrs }
  El.prototype.toggleAttribute = function (k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k] }
  El.prototype.addEventListener = function () {}
  El.prototype.closest = function () { return null }
  El.prototype.contains = function (n) { return n === this || this.all().includes(n) }
  El.prototype.all = function (out) {
    out = out || []
    this.children.forEach((c) => { out.push(c); c.all(out) })
    return out
  }
  El.prototype.matches = function (sel) {
    const not = /^(.*?):not\(\[hidden\]\)$/.exec(sel)
    if (not) return this.matches(not[1]) && !this.hidden
    const tagClass = /^(\w+)(\.[\w-]+)$/.exec(sel)
    if (tagClass) return this.matches(tagClass[1]) && this.matches(tagClass[2])
    if (sel[0] === '.') return (' ' + this.className + ' ').includes(' ' + sel.slice(1) + ' ')
    const attr = /^\[data-([\w-]+)(?:="(.*)")?\]$/.exec(sel)
    if (attr) {
      const key = attr[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      return attr[2] === undefined ? key in this.dataset : this.dataset[key] === attr[2]
    }
    return this.tagName === sel.toUpperCase()
  }
  El.prototype.querySelectorAll = function (sel) {
    const want = sel.split(',')[0].trim().split(/[ >]+/).pop()
    return this.all().filter((e) => e.matches(want))
  }
  El.prototype.querySelector = function (s) { return this.querySelectorAll(s)[0] || null }
  Object.defineProperty(El.prototype, 'textContent', {
    get () { return this._text + this.children.map((c) => c.textContent).join('') },
    set (v) { this._text = v; this.children = [] }
  })
  return El
}

const CARDS = [
  { scene: 'raid\t地牢', cls: '猎人', tier: 'meta', branch: '烈日', tag: '输出\t推图' },
  { scene: 'raid\t地牢', cls: '猎人', tier: '强力', branch: '棱镜', tag: '推图' },
  { scene: 'raid', cls: '猎人', tier: '创意', branch: '虚空', tag: '机制' },
  { scene: 'raid', cls: '泰坦', tier: '强力', branch: '棱镜', tag: '机制' },
  { scene: '地牢', cls: '猎人', tier: '创意', branch: '烈日', tag: '推图' },
  { scene: '宗师/终极', cls: '术士', tier: '强力', branch: '虚空' },
  { scene: 'PVP', cls: '泰坦', tier: '强力', branch: '棱镜', tag: '6V6' },
  { scene: 'PVP', cls: '术士', tier: '创意', branch: '虚空', tag: '3V3' }
]

function toolbar (opts = {}) {
  const El = domStub()
  const body = new El('body')
  const slot = body.appendChild(new El('div', 'site-head')).appendChild(new El('div', 'toolbar'))
  slot.dataset = { section: '.block', item: '.entries > li', label: '', noun: '配装',
    facets: '场景=scene:single:groups;强度=tier:single;职业=cls:tuck;分支=branch:tuck;标签=tag:tuck' }
  if (opts.hint) slot.dataset.hint = opts.hint
  let hideBtn = null
  if (opts.hideBy) {
    hideBtn = body.appendChild(new El('button', 'toggle'))
    hideBtn.dataset = { hideBy: opts.hideBy }
    hideBtn.setAttribute('aria-pressed', 'true')
  }
  const bar = body.appendChild(new El('nav', 'facet-bar'))
  bar.dataset = { facet: '场景' }
  const tierBar = body.appendChild(new El('nav', 'facet-bar'))
  tierBar.dataset = { facet: '强度' }
  const main = body.appendChild(new El('main'))
  const lis = []
  const cards = opts.cards || CARDS
  for (const [scene, group] of Object.entries(
    cards.reduce((by, c) => {
      const first = c.scene.split('\t')[0]
      ;(by[first] = by[first] || []).push(c)
      return by
    }, {}))) {
    const sec = main.appendChild(new El('section', 'block'))
    sec.id = 'sec-' + scene
    sec.dataset = { scene }
    sec.appendChild(new El('h2', 'sect-label')).textContent = scene
    const mine = new Set(group.map((c) => c.cls))
    const kin = cards.filter((c) => c.scene.split('\t').includes(scene))
    for (const cls of ['猎人', '泰坦', '术士']) {
      if (!kin.some((c) => c.cls === cls)) continue
      sec.appendChild(new El('h3', 'sub-label')).textContent = cls
      const ul = sec.appendChild(new El('ul', 'entries'))
      ul.dataset = { cls }
      if (!mine.has(cls)) continue
      for (const card of group.filter((c) => c.cls === cls)) {
        const li = ul.appendChild(new El('li', 'b-solar'))
        li.dataset = Object.assign({}, card)
        lis.push(li)
      }
    }
  }
  const sandbox = {
    document: {
      currentScript: null,
      documentElement: new El('html'),
      body,
      querySelector: (s) => body.querySelector(s),
      querySelectorAll: (s) => body.querySelectorAll(s),
      createElement: (t) => new El(t),
      createTextNode: (t) => Object.assign(new El('#text'), { _text: t }),
      addEventListener () {}
    },
    location: { href: 'http://x/builds/index.html', search: '' },
    history: { replaceState () {} },
    matchMedia: () => ({ matches: false }),
    addEventListener () {},
    requestAnimationFrame: (f) => f(),
    IntersectionObserver: function () { this.observe = this.disconnect = () => {} },
    getComputedStyle: () => ({ getPropertyValue: () => '0' }),
    URL,
    URLSearchParams,
    console
  }
  sandbox.window = sandbox
  vm.runInNewContext(fs.readFileSync(path.join(site, 'assets/app.js'), 'utf8'), sandbox)
  const bars = { 场景: bar, 强度: tierBar }
  const panel = () => slot.children.find((c) => c.className === 'drop')
  const host = (dim) => {
    if (bars[dim]) return bars[dim]
    const box = panel()
    if (!box) return undefined
    return box.querySelectorAll('.tuck-row').find((r) => {
      const lab = r.querySelector('.facet-label')
      return lab && lab._text === dim
    })
  }
  const secOf = (scene) => main.children.find((c) => c.dataset.scene === scene)
  return {
    sandbox,
    slot,
    bar,
    main,
    hideBtn,
    inSection: (scene) => {
      const sec = secOf(scene)
      return sec ? sec.querySelectorAll('li').filter((li) => !li.hidden).length : 0
    },
    tiersIn: (scene) => {
      const sec = secOf(scene)
      return sec ? sec.querySelectorAll('li').map((li) => li.dataset.tier) : []
    },
    sectionShown: (scene) => {
      const sec = secOf(scene)
      return !!sec && !sec.hidden
    },
    tucked: () => {
      const box = panel()
      if (!box || box.hidden) return []
      return box.querySelectorAll('.tuck-row').filter((r) => !r.hidden)
        .map((r) => r.querySelector('.facet-label')._text)
    },
    tally: () => {
      const box = panel()
      return box ? box.querySelector('summary').querySelector('b')._text : null
    },
    live: () => lis.filter((li) => !li.hidden).length,
    click (dim, value) {
      const box = host(dim)
      assert.ok(box && !box.hidden, `维度「${dim}」的控件不在`)
      const btn = box.querySelectorAll('button').find((b) => b.textContent === value)
      assert.ok(btn, `维度「${dim}」上没有「${value}」`)
      btn.onclick()
    },
    values (dim) {
      const box = host(dim)
      if (!box || box.hidden) return []
      return box.querySelectorAll('button').map((b) => b.textContent)
    }
  }
}

test('the two main axes render into page containers and the rest into one shared panel', () => {
  const t = toolbar()
  assert.ok(t.slot.querySelector('.tool-search'), '搜索框没建出来')
  assert.deepEqual(t.values('场景'), ['全部', 'raid', '地牢', '宗师/终极', 'PVP'])
  assert.equal(t.bar.querySelector('.facet-label')._text, '场景')
  assert.deepEqual(t.values('强度'), ['全部', 'meta', '强力', '创意'],
    '强度没填进页面那条主轴')
  assert.deepEqual(t.tucked(), ['职业', '分支', '标签'],
    '面板里那三行不对：三维应当各占一行且都在')
  assert.equal(t.slot.querySelectorAll('.drop').length, 1,
    '面板不止一块：三维合用一枚触发器，一维一枚就退回了老样子')
  assert.equal(t.slot.querySelector('.tool-chips'), null, '不该有跳转 chip 那一排')
})

test('every tucked dimension is there from the start and keeps its values', () => {
  const t = toolbar()
  const all = ['3V3', '6V6', '推图', '机制', '输出'].sort()
  assert.deepEqual(t.values('标签').sort(), all,
    '没选场景时标签那一行就该在，取值是全站并集')
  t.click('场景', 'PVP')
  assert.deepEqual(t.values('标签').sort(), all,
    '选了场景之后标签的取值变了：控件不该在读者没碰它的时候自己少几枚')
  t.click('场景', 'PVP')
  assert.deepEqual(t.values('职业').sort(), ['猎人', '泰坦', '术士'].sort(),
    '职业那一行的取值也不该随别的维收窄')
})

test('the shared trigger counts picks across all three tucked dimensions', () => {
  const t = toolbar()
  assert.equal(t.tally(), '', '一个都没选时触发器上不该有数字')
  t.click('职业', '猎人')
  assert.equal(t.tally(), '1')
  t.click('标签', '输出')
  assert.equal(t.tally(), '2', '触发器上的数不是三维之和')
  t.click('职业', '猎人')
  assert.equal(t.tally(), '1', '取消之后没减回去')
})

test('picks union inside a dimension and intersect across dimensions', () => {
  const t = toolbar()
  t.click('职业', '猎人')
  assert.equal(t.live(), 4, '同一维度内应当取并集')
  t.click('职业', '泰坦')
  assert.equal(t.live(), 6)
  t.click('强度', '创意')
  assert.equal(t.live(), 2, '维度之间应当取交集')
})

test('a single-select dimension replaces its pick instead of adding to it', () => {
  const t = toolbar()
  t.click('场景', 'raid')
  assert.equal(t.live(), 4)
  t.click('场景', '地牢')
  assert.equal(t.live(), 3, '场景是 :single，点第二枚应当换掉第一枚而不是取并集')
  t.click('场景', '地牢')
  assert.equal(t.live(), CARDS.length, '再点一次同一枚应当清空这一维')
})

test('the main axis carries an 全部 reset that clears the dimension', () => {
  const t = toolbar()
  t.click('场景', 'PVP')
  assert.equal(t.live(), 2)
  t.click('场景', '全部')
  assert.equal(t.live(), CARDS.length, '「全部」没把场景清干净')
})

test('zero hits show an empty state whose reset button clears all filters', () => {
  const t = toolbar()
  t.click('场景', '地牢')
  t.click('职业', '术士')
  assert.equal(t.live(), 0)
  const empty = t.main.querySelector('.tool-empty')
  assert.ok(empty && !empty.hidden, '零命中时没出空状态提示')
  const reset = empty.querySelector('button')
  assert.ok(reset, '空状态里没有重置按钮')
  reset.onclick()
  assert.equal(t.live(), CARDS.length, '点重置筛选后没把全部卡片恢复回来')
  assert.equal(empty.hidden, true, '恢复后空状态没收起来')
})

test('an overlapping build sits in its first scene and moves to whichever is picked', () => {
  const t = toolbar()
  assert.equal(t.inSection('raid'), 4, '默认 raid 就该是 纯 raid + raid·地牢')
  assert.equal(t.inSection('地牢'), 1)
  assert.equal(t.sectionShown('raid'), true, '默认视图里 raid 那一节应当立着')

  t.click('场景', 'raid')
  assert.equal(t.inSection('raid'), 4)

  t.click('场景', '地牢')
  assert.equal(t.inSection('地牢'), 3, '地牢 = 纯地牢 + raid·地牢，没搬过来')
  assert.equal(t.inSection('raid'), 0)
  assert.equal(t.sectionShown('raid'), false, '搬空之后 raid 那一节还立着')

  t.click('场景', '全部')
  assert.equal(t.inSection('raid'), 4)
  assert.equal(t.inSection('地牢'), 1)
  assert.equal(t.live(), CARDS.length, '搬来搬去之后总数变了，说明卡被复制或丢了')

  const raidTiers = t.tiersIn('raid')
  assert.deepEqual(raidTiers, ['meta', '强力', '创意', '强力'].slice(0, raidTiers.length),
    '搬回来之后节内顺序乱了')
})

test('tucked filter footer shows picked names and clears them, and scene-share banner merges overlapping builds', () => {
  const t = toolbar()
  const box = t.slot.children.find((c) => c.className === 'drop')
  const foot = box.querySelector('.tuck-foot')
  assert.ok(foot && foot.hidden, '未选任何折叠维度时 .tuck-foot 应当隐藏')
  t.click('职业', '猎人')
  t.click('标签', '输出')
  assert.equal(foot.hidden, false, '选中折叠维度后 .tuck-foot 应当显示')
  assert.equal(box.querySelector('summary').getAttribute('title'), '已选：猎人、输出')
  foot.querySelector('button').onclick()
  assert.equal(t.tally(), '', '点清空已选后应当清空折叠维度计数')
  assert.equal(foot.hidden, true, '点清空已选后 .tuck-foot 应当收起')

  const dungeonSec = t.main.children.find((c) => c.dataset.scene === '地牢')
  const shareBtn = dungeonSec.querySelector('.scene-share')
  assert.ok(shareBtn && !shareBtn.hidden, '地牢分节默认应当显示跨场景通用配装并入提示')
  shareBtn.onclick()
  assert.equal(t.inSection('地牢'), 3, '点击并入提示后应当将 raid·地牢 通用卡并入地牢分节')
  assert.equal(shareBtn.hidden, true, '并入地牢后提示按钮自身应当收起')
})

test('data-hide-by hides matching author cards by default and toggles them on click', () => {
  const cards = CARDS.concat([
    { scene: 'raid\t地牢', cls: '猎人', tier: 'meta', branch: '烈日', tag: '输出', by: 'Aegis' },
    { scene: 'raid\t地牢', cls: '术士', tier: '强力', branch: '虚空', tag: '输出', by: 'Aegis' }
  ])
  const t = toolbar({ hideBy: 'Aegis', cards })
  assert.equal(t.live(), CARDS.length, '加载时应当默认隐藏 Aegis 配装')
  assert.equal(t.slot.querySelector('.tool-search').placeholder, `搜索 ${CARDS.length} 个配装`)
  assert.equal(t.slot.querySelector('.tool-count').textContent, '', '默认隐藏不计入筛选计数状态')
  const dungeonSec = t.main.children.find((c) => c.dataset.scene === '地牢')
  const shareBtn = dungeonSec.querySelector('.scene-share')
  assert.ok(shareBtn.textContent.includes('2 套'), '默认隐藏时跨节通用提示不应计入 Aegis 配装')
  t.hideBtn.onclick()
  assert.equal(t.hideBtn.getAttribute('aria-pressed'), 'false')
  assert.equal(t.live(), cards.length, '取消隐藏后应当显示全部配装（含 Aegis）')
  assert.equal(t.slot.querySelector('.tool-search').placeholder, `搜索 ${cards.length} 个配装`)
  assert.ok(shareBtn.textContent.includes('4 套'), '显示 Aegis 配装后跨节通用提示应当更新套数')
  t.hideBtn.onclick()
  assert.equal(t.hideBtn.getAttribute('aria-pressed'), 'true')
  assert.equal(t.live(), CARDS.length, '再次点击应当恢复隐藏 Aegis 配装')
})

function footerCounter() {
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8')
  const code = html.match(/<script>(\(function\(\)\{var d=new Date[\s\S]*?)<\/script>/)
  assert.ok(code, 'index.html 里找不到访客计数那段脚本')
  const store = new Map()
  const sent = []
  let clock = 0
  let reply = null
  let rand = 0.01
  let staticOk = true
  let vis = 'visible'
  class Clock extends Date {
    constructor(...a) { super(...(a.length ? a : [clock])) }
    static now() { return clock }
  }
  return {
    store, sent,
    at(iso) { clock = Date.parse(iso) },
    later(ms) { clock += ms },
    roll(v) { rand = v },
    staticStatus(ok) { staticOk = ok },
    visibility(v) { vis = v },
    answer(today, total, d) { reply = d ? { today, total, d } : { today, total } },
    async open(home) {
      const sv = { textContent: '' }
      const body = reply
      const ok = staticOk
      vm.runInNewContext(code[1], {
        Date: Clock,
        URL,
        Math: Object.assign(Object.create(Math), { random: () => rand }),
        document: {
          visibilityState: vis,
          getElementById: (id) => (id === 'sv' && home ? sv : null),
          querySelector: (sel) => (sel === '[rel=icon]' ? { href: 'https://starside.work/assets/favicon.svg' } : null),
        },
        localStorage: {
          getItem: (k) => (store.has(k) ? store.get(k) : null),
          setItem: (k, v) => store.set(k, String(v)),
        },
        fetch(url, init) {
          if (init) {
            sent.push(JSON.parse(init.body))
            return Promise.resolve({ ok: true, json: () => ({ ok: 1 }) })
          }
          if (url.endsWith('/rotation/stats.json')) {
            sent.push('stats.json')
            return Promise.resolve({ ok, status: ok ? 200 : 404, json: () => body })
          }
          sent.push(url.slice(url.indexOf('?')))
          return Promise.resolve({ ok: true, status: 200, json: () => body })
        },
      })
      await new Promise(setImmediate)
      await new Promise(setImmediate)
      return sv.textContent
    },
  }
}

test('the footer count is fresh when the day began on a page without it', async () => {
  const f = footerCounter()
  f.at('2026-09-06T04:00:00Z')
  f.answer(712, 11217, '2026-09-06')
  assert.equal(await f.open(true), '今日 712 位访客 · 累计 11217')
  f.at('2026-09-10T04:00:00Z')
  f.answer(1288, 17092, '2026-09-10')
  assert.equal(await f.open(false), '')
  assert.deepEqual(f.sent.at(-1), { a: 'hit', s: 0 }, '抽中时当天第一页要上报 hit，且无 sv 页不读 stats')
  assert.equal(await f.open(true), '今日 1288 位访客 · 累计 17092', '首页照搬了几天前那一句')
  assert.equal(f.sent.at(-1), 'stats.json', '首页应读静态 stats.json')
  assert.equal(f.sent.length, 4)
})

test('the footer count is reused for ten minutes, samples 1/11 hits, and falls back on 404', async () => {
  const f = footerCounter()
  f.at('2026-09-10T04:00:00Z')
  f.roll(0.5)
  f.answer(10, 100, '2026-09-10')
  assert.equal(await f.open(true), '今日 10 位访客 · 累计 100')
  assert.deepEqual(f.sent, ['stats.json'], '未抽中 1/11 时不应上报 hit，仅读静态 stats.json')
  f.answer(20, 110, '2026-09-10')
  f.later(9 * 60e3)
  assert.equal(await f.open(true), '今日 10 位访客 · 累计 100', '十分钟内不该再请求')
  assert.equal(f.sent.length, 1)
  f.later(2 * 60e3)
  f.staticStatus(false)
  assert.equal(await f.open(true), '今日 20 位访客 · 累计 110')
  assert.deepEqual(f.sent.slice(1), ['stats.json', '?a=stats'], '静态文件 404 时应回退到 ?a=stats')
})

test('a footer count cached as bare text is read again, not shown', async () => {
  const f = footerCounter()
  f.at('2026-09-10T04:00:00Z')
  f.store.set('svd', '2026-09-10')
  f.store.set('svt', '今日 712 位访客 · 累计 11217')
  f.answer(1288, 17092, '2026-09-09')
  assert.equal(await f.open(true), '今日 0 位访客 · 累计 17092', '静态快照日期落后于今天时今日数应归零')
  assert.deepEqual(f.sent, ['stats.json'])
})

test('pinyin-match accepts literal separators as well as skipping them', () => {
  const py = loadPinyin()
  assert.equal(py.hit('雪上加霜', ['one-two']), true, '英文别名命中支持连字符')
  assert.equal(py.hit('雪上加霜', ['onetwo']), true, '英文别名命中可跳过连字符')
  assert.equal(py.match('故我在（电弧）', 'gwz（dh'), true, '中文非字母分隔符亦可字面匹配')
  assert.equal(py.match('故我在（电弧）', 'gwzdh'), true, '中文分隔符亦可跳过匹配')
  assert.equal(py.match('A-B', 'a-b'), true, 'ASCII 分隔符字面匹配')
  assert.equal(py.match('A-B', 'ab'), true, 'ASCII 分隔符跳过匹配')
})

test('data-hide-by reports hidden-hit count on active filter and resetAll clears hide state', () => {
  const cards = CARDS.concat([
    { scene: '宗师/终极', cls: '猎人', tier: 'meta', branch: '烈日', tag: '输出', by: 'Aegis' }
  ])
  const t = toolbar({ hideBy: 'Aegis', cards })
  t.click('场景', '宗师/终极')
  t.click('职业', '猎人')
  assert.equal(t.live(), 0, 'Aegis 隐藏开启时不显示匹配的 Aegis 卡片')
  assert.match(t.slot.querySelector('.tool-count').textContent, /另有 1 个已隐藏/,
    '激活筛选但结果被隐藏时，计数应当提示另有隐藏命中')
  const emptyBox = t.main.querySelector('.tool-empty')
  assert.ok(emptyBox && !emptyBox.hidden, '隐藏导致空态后提示框应当显示')
  assert.match(emptyBox.textContent, /1 个/)
  const reset = emptyBox.querySelector('button')
  assert.ok(reset, '隐藏导致空态后重置按钮应当可用')
  reset.onclick()
  assert.equal(t.hideBtn.getAttribute('aria-pressed'), 'false', 'resetAll 应当一并取消默认隐藏作者')
  assert.equal(t.live(), cards.length, '重置后应当展示含 Aegis 的全部卡片')
})

test('data-q enables cross-field search over weapons, exotics, skills, supers, and artifacts (Chinese + pinyin/English)', () => {
  const cards = [
    { scene: '突袭', cls: '猎人', tier: 'meta', branch: '棱镜', tag: '输出', q: '星界夜鹰\t黄金枪：神枪手\t飞升\t狙击手冥想' },
    { scene: '突袭', cls: '术士', tier: '强力', branch: '烈日', tag: '机制', q: '神圣裁决\t光焰之井\t银白箭袋' }
  ]
  const t = toolbar({ cards, hint: '武器、金装、技能、超能、神器…' })
  assert.match(t.slot.querySelector('.tool-search').placeholder, /武器、金装、技能、超能、神器/,
    'data-hint 应当落进搜索框提示文案')
  const filter = t.sandbox.window.starsideFilter
  t.sandbox.window.starsidePy = {
    hit(name, terms) {
      const map = { '星界夜鹰': 'celestial xjyy', '黄金枪：神枪手': 'goldengun hjq', '狙击手冥想': 'jjsmx' }
      const hay = (name + ' ' + (map[name] || '')).toLowerCase()
      return terms.every((w) => hay.includes(w))
    }
  }
  assert.equal(filter('飞升'), 1, '按星相/技能中文名应当命中配装')
  assert.equal(filter('狙击手冥想'), 1, '按神器模组中文名应当命中配装')
  assert.equal(filter('celestial 飞升'), 1, '英文金装名 + 中文技能名跨字段组合应当同时命中')
  assert.equal(filter('xjyy jjsmx'), 1, '拼音首字母跨装备组合应当同时命中')
  assert.equal(filter('星界夜鹰 光焰之井'), 0, '跨卡词不应误命中')
  assert.equal(filter(''), 2, '清空搜索词应恢复全部卡片')
})

test('facet bars support data-no-all, data-order, and data-icons for icon-only filters', () => {
  const El = domStub()
  const body = new El('body')
  const slot = body.appendChild(new El('div', 'toolbar'))
  slot.dataset = {
    section: '.block',
    item: '.entries > li',
    label: '',
    noun: '配装',
    facets: '职业=cls:single;属性=branch:single'
  }
  const clsBar = body.appendChild(new El('nav', 'facet-bar'))
  const resetBtn = body.appendChild(new El('button', 'facet-reset'))
  resetBtn.dataset = { facetReset: '' }
  resetBtn.disabled = true
  clsBar.dataset = {
    facet: '职业',
    noAll: '',
    noLabel: '',
    order: '猎人,泰坦,术士',
    icons: JSON.stringify({ 猎人: '<img src="h.webp">', 泰坦: '<img src="t.webp">', 术士: '<img src="w.webp">' })
  }
  const elBar = body.appendChild(new El('nav', 'facet-bar'))
  elBar.dataset = {
    facet: '属性',
    noAll: '',
    noLabel: '',
    order: '棱镜,烈日,虚空',
    icons: JSON.stringify({ 棱镜: '<svg></svg>', 烈日: '<img src="s.webp">', 虚空: '<img src="v.webp">' })
  }
  const sec = body.appendChild(new El('section', 'block'))
  sec.id = 'sec-1'
  const ul = sec.appendChild(new El('ul', 'entries'))
  const cards = [
    { cls: '术士', branch: '虚空' },
    { cls: '猎人', branch: '棱镜' },
    { cls: '泰坦', branch: '烈日' }
  ]
  const lis = cards.map((c) => {
    const li = ul.appendChild(new El('li'))
    li.dataset = c
    return li
  })
  const doc = {
    documentElement: new El('html'),
    body,
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
    createElement: (t) => new El(t),
    addEventListener () {}
  }
  const sandbox = {
    window: { location: { search: '', hash: '', pathname: '/builds/index.html' }, history: { replaceState () {} }, addEventListener () {} },
    document: doc,
    location: { search: '', hash: '', pathname: '/builds/index.html' },
    history: { replaceState () {} },
    matchMedia: () => ({ matches: false }),
    URLSearchParams,
    addEventListener () {},
    setTimeout () {},
    console
  }
  vm.runInNewContext(fs.readFileSync(path.join(site, 'assets/app.js'), 'utf8'), sandbox)

  const clsBtns = clsBar.querySelectorAll('button')
  assert.deepEqual(clsBtns.map((b) => b.dataset.v), ['猎人', '泰坦', '术士'], 'data-no-all 不出「全部」且按 data-order 排序')
  assert.ok(clsBtns.every((b) => b.className === 'toggle is-ico'), '带 data-icons 的选项应当渲染为 is-ico')
  assert.equal(clsBtns[0].getAttribute('aria-label'), '猎人')
  assert.equal(clsBtns[0].title, '猎人')
  assert.equal(clsBtns[0].innerHTML, '<img src="h.webp">')

  assert.equal(clsBar.querySelectorAll('.facet-label').length, 0, 'data-no-label 不应渲染维度前缀标签')
  const elBtns = elBar.querySelectorAll('button')
  assert.deepEqual(elBtns.map((b) => b.dataset.v), ['棱镜', '烈日', '虚空'], '属性图标应当严格遵循 data-order 顺序')

  clsBtns[0].onclick()
  assert.equal(lis.filter((li) => !li.hidden).length, 1, '点选猎人图标应当仅保留猎人配装')
  clsBtns[0].onclick()
  assert.equal(lis.filter((li) => !li.hidden).length, 3, '再点一次已选图标应当取消筛选回到全部')
  elBtns[0].onclick()
  elBtns[1].onclick()
  assert.equal(elBtns[0].getAttribute('aria-pressed'), 'false', '属性维度互斥：选烈日应自动取消棱镜')
  assert.equal(elBtns[1].getAttribute('aria-pressed'), 'true')
  assert.equal(resetBtn.disabled, false, '选中任意维度后重置按钮应当激活可点')
  resetBtn.onclick()
  assert.equal(elBtns[1].getAttribute('aria-pressed'), 'false', '点击重置应当清空全部已选维度')
  assert.equal(lis.filter((li) => !li.hidden).length, 3, '点击重置应当恢复全部卡片')
  assert.equal(resetBtn.disabled, true, '重置后无激活筛选时重置按钮应当回到禁用态')
})

test('site-head toolbar docks reticle search into site-nav before admin chips, supports Enter and clear, and hides chipless toolbar', () => {
  function runNavCase (withChips) {
    const El = domStub()
    const listeners = { doc: {}, el: new Map() }
    El.prototype.addEventListener = function (ev, fn) {
      const m = listeners.el.get(this) || {}
      ;(m[ev] = m[ev] || []).push(fn)
      listeners.el.set(this, m)
    }
    const body = new El('body')
    const head = body.appendChild(new El('div', 'site-head'))
    const nav = head.appendChild(new El('nav', 'site-nav'))
    nav.appendChild(new El('a', 'home')).textContent = 'Starside'
    const seChip = nav.appendChild(new El('button', 'toggle se-chip'))
    const slot = head.appendChild(new El('div', 'toolbar'))
    slot.dataset = {
      section: '.block',
      item: '.ch-row',
      label: withChips ? '.sect-label' : '',
      noun: '赛季'
    }
    const main = body.appendChild(new El('main'))
    const sec = main.appendChild(new El('section', 'block'))
    sec.id = 'sec-1'
    sec.appendChild(new El('h2', 'sect-label')).textContent = '第 1 年'
    ;['猩红战争', '冥王诅咒'].forEach((t) => {
      sec.appendChild(new El('article', 'ch-row')).textContent = t
    })
    const doc = {
      currentScript: null,
      documentElement: new El('html'),
      body,
      activeElement: body,
      querySelector: (s) => {
        if (s === 'dialog[open]') return doc._openDialog || null
        return body.querySelector(s)
      },
      querySelectorAll: (s) => body.querySelectorAll(s),
      createElement: (t) => new El(t),
      createTextNode: (t) => Object.assign(new El('#text'), { _text: t }),
      addEventListener (ev, fn) { (listeners.doc[ev] = listeners.doc[ev] || []).push(fn) }
    }
    const sandbox = {
      document: doc,
      location: { href: 'http://x/seasons/index.html', search: '' },
      history: { replaceState () {} },
      matchMedia: () => ({ matches: false }),
      addEventListener () {},
      requestAnimationFrame: (f) => f(),
      IntersectionObserver: function () { this.observe = this.disconnect = () => {} },
      URL,
      URLSearchParams,
      console
    }
    sandbox.window = sandbox
    vm.runInNewContext(fs.readFileSync(path.join(site, 'assets/app.js'), 'utf8'), sandbox)
    return { head, nav, slot, seChip, doc, listeners, filter: sandbox.window.starsideFilter }
  }

  const a = runNavCase(true)
  assert.equal(a.slot.hidden, false, '有分节 chip 时 toolbar 保持可见')
  assert.equal(a.slot.querySelector('.tool-search'), null, '搜索框已并入 site-nav，不再留在 toolbar')
  const bridge = a.nav.querySelector('.nav-bridge')
  const wrap = a.nav.querySelector('.tool-search-wrap')
  assert.ok(bridge && wrap, 'site-nav 应挂入星桥与准星搜索槽')
  assert.ok(a.nav.children.indexOf(wrap) < a.nav.children.indexOf(a.seChip),
    '搜索槽必须插在管理员编辑按钮之前')

  const input = wrap.querySelector('.tool-search')
  const clearBtn = wrap.querySelector('.tool-search-clear')
  const countEl = wrap.querySelector('.tool-count')
  let focused = 0
  input.focus = () => { focused++ }
  input.select = () => {}

  // Enter shortcut focuses search when idle, ignores when on interactive control or dialog open
  assert.equal(wrap.querySelector('.tool-search-kbd').textContent, 'Enter')
  let prevented = false
  a.listeners.doc.keydown.forEach((fn) => fn({ key: 'Enter', preventDefault () { prevented = true } }))
  assert.equal(prevented, true)
  assert.equal(focused, 1, '按回车应聚焦顶栏搜索框')

  a.doc.activeElement = input
  a.listeners.doc.keydown.forEach((fn) => fn({ key: 'Enter', preventDefault () {} }))
  assert.equal(focused, 1, '输入框内按回车不应劫持')

  a.doc.activeElement = a.nav.querySelector('.home')
  a.listeners.doc.keydown.forEach((fn) => fn({ key: 'Enter', preventDefault () {} }))
  assert.equal(focused, 1, '链接聚焦时按回车不应劫持导航')

  a.doc.activeElement = a.doc.body
  a.doc._openDialog = {}
  a.listeners.doc.keydown.forEach((fn) => fn({ key: 'Enter', preventDefault () {} }))
  assert.equal(focused, 1, '弹窗打开时按回车不应抢焦点')
  a.doc._openDialog = null

  // Filter hit, miss, and clear button
  input.value = '猩红'
  assert.equal(a.filter('猩红'), 1)
  assert.equal(clearBtn.hidden, false, '有输入时清空按钮应显示')
  assert.equal(countEl.textContent, '1 / 2')
  assert.equal(a.head.hasAttribute('data-miss'), false)

  input.value = '不存在'
  assert.equal(a.filter('不存在'), 0)
  assert.equal(a.head.hasAttribute('data-miss'), true, '0 命中时 site-head 应标 data-miss')

  ;(a.listeners.el.get(clearBtn).click || []).forEach((fn) => fn())
  assert.equal(input.value, '', '点击清空应清掉搜索词')
  assert.equal(clearBtn.hidden, true)
  assert.equal(a.head.hasAttribute('data-miss'), false)

  const b = runNavCase(false)
  assert.equal(b.slot.hidden, true, '无分节 chip 的纯搜索页应折叠空的 toolbar')
  assert.ok(b.nav.querySelector('.tool-search-wrap'), '无 chip 页的搜索框照样并入 site-nav')
})

function homeSearchBox(sampleData) {
  const homeCode = fs.readFileSync(path.join(site, 'assets/home.js'), 'utf8')
    .replace('export default function init', 'function initHome')
  const El = domStub()
  const bootCalls = []
  let onPyReady
  const body = new El('body')
  const box = body.appendChild(new El('div', 'hero-search'))
  box.setAttribute('data-search-ver', 'abcd1234')
  const ctx = {
    window: {
      starsideBoot: {
        load(url, ver) {
          bootCalls.push({ url, ver })
          return Promise.resolve({ v: ver, data: sampleData })
        }
      },
      addEventListener() {}
    },
    location: {},
    document: {
      readyState: 'complete',
      head: { appendChild() {} },
      createElement(tag) {
        const el = new El(tag)
        el.listeners = {}
        el.addEventListener = (k, fn) => { el.listeners[k] = fn }
        return el
      },
      createDocumentFragment() { return new El('frag') },
      createTextNode(t) { return Object.assign(new El('#text'), { _text: t }) },
    },
    encodeURIComponent,
    console
  }
  vm.createContext(ctx)
  vm.runInContext(homeCode + '\nthis.initHome=initHome', ctx)
  const hit = (hay, terms) => terms.every((t) => hay.includes(t))
  const words = (q) => q.toLowerCase().trim().split(/\s+/).filter(Boolean)
  ctx.initHome(box, { words, hit, ensurePinyin(cb) { onPyReady = cb } })
  const input = box.querySelector('.tool-search')
  const press = (key) => input.listeners.keydown({ key, preventDefault() {} })
  const selected = () => box.querySelectorAll('a.hit').find((a) => a.getAttribute('aria-selected') === 'true')
  const scope = (mode) => box.querySelectorAll('.hero-scope-btn').find((btn) => btn.getAttribute('data-mode') === mode).listeners.click()
  function readyPinyin() {
    ctx.window.starsidePy = loadPinyin()
    onPyReady()
  }
  return { box, input, bootCalls, press, selected, scope, readyPinyin, location: ctx.location }
}

test('home search loads on demand, keeps keyboard selection across pinyin reranking, and rewrites alias ?q= targets', async () => {
  const { box, input, bootCalls, press, selected, scope, readyPinyin, location } = homeSearchBox([
    { u: 'power-delta/index.html', t: '压光伤害', d: '压光对照表', ns: 1 },
    { a: 'sec-1', l: '总览' },
    ['枯萎囤积', '¶ 详情'],
    { a: 'sec-a', l: '甲' },
    ['witherhoard', '¶ 甲'],
    { a: 'sec-b', l: '乙' },
    ['witherhoard II', '¶ 乙'],
    { u: 'exotic-weapon/index.html', t: '异域武器详解', d: '全部异域', c: 1 },
    { a: 'sec-2', l: '动能' },
    ['枯萎囤积', '¶ 榴弹'],
    ...Array.from({ length: 40 }, (_, i) => ({ u: `builds/${i}/index.html`, t: `witherhoard ${i}`, d: '配装' }))
  ])
  assert.equal(bootCalls.length, 0, '首屏加载完成不应提前请求 assets/search.json.gz')
  input.value = 'witherhoard'
  input.listeners.input()
  assert.equal(bootCalls.length, 1, '首次输入时才触发加载 assets/search.json.gz')
  assert.deepEqual(bootCalls[0], {
    url: 'assets/search.json.gz',
    ver: 'abcd1234',
  })
  await new Promise((r) => setTimeout(r, 0))

  box.querySelector('.hits-more').listeners.click()
  press('ArrowUp')
  const chosen = 'power-delta/index.html#sec-b'
  assert.equal(selected().href, chosen)
  readyPinyin()
  press('Enter')
  assert.equal(location.href, chosen, '拼音结果插到前面后，回车仍应打开已选链接')
  assert.equal(selected().href, chosen)
  assert.equal(input.getAttribute('aria-activedescendant'), selected().id)

  const lis = box.querySelector('.hits').children
  assert.ok(lis.length >= 2)
  for (const li of lis) {
    assert.equal(li.getAttribute('role'), 'presentation', 'listbox 下的 li 应当带 role=presentation')
  }
  const nsAnchor = lis.find((li) => li.children[0].href.startsWith('power-delta/index.html')).children[0]
  assert.equal(nsAnchor.href, 'power-delta/index.html#sec-1', 'ns 页面不应当附加 ?q=')
  const docAnchor = lis.find((li) => li.children[0].href.startsWith('exotic-weapon/index.html')).children[0]
  assert.equal(
    docAnchor.href,
    'exotic-weapon/index.html?q=' + encodeURIComponent('枯萎囤积') + '#sec-2',
    '英文/拼音别名命中非军械库页面时 ?q= 应当改传中文条目名'
  )

  scope('all')
  assert.equal(selected(), undefined, '切换搜索范围后不沿用旧选择')
  box.querySelector('.hits-more').listeners.click()
  press('ArrowUp')
  assert.equal(selected().href, chosen)
  input.value = 'wither'
  input.listeners.input()
  assert.equal(selected(), undefined, '搜索词变化后不沿用旧选择')
})

test('home search keeps the selected detail when pinyin rewrites its landing query', async () => {
  const { input, press, selected, scope, readyPinyin, location } = homeSearchBox([
    { u: 'armor-sets/index.html', t: '护甲套装', d: '套装效果' },
    { a: 'set-1-10', l: '艾昂复兴' },
    ['艾昂复兴', '¶ AION Renewal'],
    { a: 'set-1-11', l: '艾昂适配' },
    ['艾昂适配', '¶ AION Adapter'],
  ])
  scope('body')
  input.value = 'aion'
  input.listeners.input()
  await new Promise((resolve) => setImmediate(resolve))
  press('ArrowDown')
  press('ArrowDown')
  assert.equal(selected().href, 'armor-sets/index.html?q=aion#set-1-11')
  readyPinyin()
  press('Enter')
  const expected = 'armor-sets/index.html?q=' + encodeURIComponent('艾昂适配') + '#set-1-11'
  assert.equal(location.href, expected)
  assert.equal(selected().href, expected)
  assert.equal(input.getAttribute('aria-activedescendant'), selected().id)
})

test('armor-set 2-piece and 4-piece bonus names are searchable by Chinese, pinyin, and English', () => {
  const py = loadPinyin()
  const { run } = loadHomeSearch({ starsidePy: py })
  for (const [q, wantName, wantSect] of [
    ['集体之力', '集体之力', '埃希恩记忆 4 件'],
    ['jtzl', '集体之力', '埃希恩记忆 4 件'],
    ['Collective Power', '集体之力', '埃希恩记忆 4 件'],
    ['拉斯普廷的报复', '拉斯普廷的报复', '第七炽天使 4 件'],
    ['lsptdbf', '拉斯普廷的报复', '第七炽天使 4 件'],
    ["Rasputin's Reprisal", '拉斯普廷的报复', '第七炽天使 4 件'],
    ['活性放射体液裂隙', '活性放射体液裂隙', '埃希恩记忆 2 件'],
    ['Radiolaria Breach', '活性放射体液裂隙', '埃希恩记忆 2 件'],
    ['守望塔', '守望塔', '野木 2 件'],
    ['Watchtower', '守望塔', '野木 2 件'],
    ['Shoot to Scoot', '滑行射击', '凯旋圣歌 4 件'],
    ['Bittersweet', '苦乐参半', '深渊探索者 4 件'],
    ['Veritas', '真相', '目的地'],
  ]) {
    const hits = run(q, 'name').filter((r) => r.u === 'armor-sets/index.html')
    assert.ok(
      hits.some((r) => r.n === wantName && r.l === wantSect),
      `首页名称模式搜 ${q} 应命中 ${wantName}（${wantSect}），实际：${JSON.stringify(hits.map((h) => [h.n, h.l]))}`
    )
  }
  const allHits = run('集体之力', 'all').filter((r) => r.u === 'armor-sets/index.html')
  assert.equal(allHits.length, 1, '全部模式搜四件套名不应与父套装重复命中')
  assert.equal(allHits[0].n, '集体之力')
  const setHits = run('埃希恩记忆', 'all').filter((r) => r.u === 'armor-sets/index.html')
  assert.equal(setHits.length, 1, '全部模式搜套装名不应与效果行重复命中')
  assert.equal(setHits[0].n, '埃希恩记忆')
  for (const [q, mode, wantName] of [
    ['埃希恩记忆 集体之力', 'name', '集体之力'],
    ['埃希恩记忆 集体之力', 'all', '集体之力'],
    ['埃希恩记忆 4 件', 'all', '埃希恩记忆'],
    ['野木 瞄准', 'all', '野木'],
    ['发射基地 战争思维', 'all', '第七炽天使'],
    ['第七炽天使 拉斯普廷的报复', 'all', '拉斯普廷的报复'],
  ]) {
    const hits = run(q, mode).filter((r) => r.u === 'armor-sets/index.html')
    assert.ok(
      hits.some((r) => r.n === wantName),
      `多词跨字段搜 ${q}（${mode}）应命中 ${wantName}，实际：${JSON.stringify(hits.map((h) => [h.n, h.l]))}`
    )
  }
})

test('home search activates full-screen mobile sheet on narrow/coarse viewports and restores scroll on cancel', async () => {
  const homeCode = fs.readFileSync(path.join(site, 'assets/home.js'), 'utf8')
    .replace('export default function init', 'function initHome')
  const El = domStub()
  const docEl = new El('html')
  const docClasses = new Set()
  docEl.classList = {
    add(c) { docClasses.add(c) },
    remove(c) { docClasses.delete(c) },
    contains(c) { return docClasses.has(c) },
    toggle(c, on) { if (on === undefined ? !docClasses.has(c) : on) docClasses.add(c); else docClasses.delete(c) },
  }
  const body = new El('body')
  const box = body.appendChild(new El('div', 'hero-search'))
  box.setAttribute('data-search-ver', 'mob12345')
  const styles = new Map()
  box.style = {
    setProperty(k, v) { styles.set(k, v) },
    removeProperty(k) { styles.delete(k) },
  }
  const vvListeners = {}
  const winListeners = {}
  const scrollCalls = []
  let blurred = 0
  let coarseMatch = true
  const hist = { state: null, replaceState(s) { this.state = s } }
  const ctx = {
    history: hist,
    screen: { width: 390, height: 844 },
    window: {
      innerWidth: 1188,
      scrollX: 120,
      scrollY: 260,
      matchMedia: (q) => ({ matches: q === '(pointer: coarse)' && coarseMatch }),
      visualViewport: {
        width: 390,
        height: 520,
        offsetTop: 12,
        addEventListener(k, fn) { vvListeners[k] = fn },
        removeEventListener(k) { delete vvListeners[k] },
      },
      scrollTo(arg, y) {
        if (arg && typeof arg === 'object') scrollCalls.push([arg.left, arg.top, arg.behavior])
        else scrollCalls.push([arg, y, undefined])
      },
      starsideBoot: {
        load() {
          return Promise.resolve({
            v: 'mob12345',
            data: [
              { u: 'armor-sets/index.html', t: '护甲套装效果', d: '套装效果', c: 1 },
              { a: 'set-5-1', l: '埃希恩记忆 4 件' },
              ['集体之力', '4 件 ¶ 处于任意元素增益期间造成 5 次伤害时', '埃希恩记忆'],
            ],
          })
        },
      },
      addEventListener(k, fn) { winListeners[k] = fn },
      removeEventListener(k) { delete winListeners[k] },
    },
    location: {},
    document: {
      documentElement: docEl,
      readyState: 'complete',
      activeElement: null,
      head: { appendChild() {} },
      createElement(tag) {
        const el = new El(tag)
        el.listeners = {}
        el.addEventListener = (k, fn) => { el.listeners[k] = fn }
        if (tag === 'input') {
          el.blur = () => { blurred++; ctx.document.activeElement = null }
          el.focus = () => { ctx.document.activeElement = el }
        }
        return el
      },
      createDocumentFragment() { return new El('frag') },
      createTextNode(t) { return Object.assign(new El('#text'), { _text: t }) },
    },
    encodeURIComponent,
    console,
  }
  vm.createContext(ctx)
  vm.runInContext(homeCode + '\nthis.initHome=initHome', ctx)
  const hit = (hay, terms) => terms.every((t) => hay.includes(t))
  const words = (q) => q.toLowerCase().trim().split(/\s+/).filter(Boolean)
  ctx.initHome(box, { words, hit })

  const input = box.querySelector('.tool-search')
  const cancel = box.querySelector('.hero-cancel')
  const panelBody = box.querySelector('.hero-panel-body')
  assert.equal(input.getAttribute('enterkeyhint'), 'search')
  assert.equal(cancel.hidden, true, '未展开搜索前取消按钮应隐藏')

  input.listeners.pointerdown()
  assert.equal(docEl.classList.contains('hero-mob-open'), false, 'pointerdown 不得提前瞬移输入框，避免吞掉合成 click/focus')

  input.focus()
  input.listeners.focus()
  assert.equal(docEl.classList.contains('hero-mob-open'), true, '触屏手机即使被 min-width 撑到 1188px 也应切入移动端搜索浮层')
  assert.equal(cancel.hidden, false)
  assert.equal(styles.get('--vv-h'), '520px')
  assert.equal(styles.get('--vv-top'), '12px')
  assert.deepEqual(scrollCalls[0], [0, 0, 'instant'])

  ctx.window.visualViewport.height = 460
  vvListeners.resize()
  assert.equal(styles.get('--vv-h'), '460px', '虚拟键盘高度变化应同步 --vv-h')

  input.value = '集体之力'
  input.listeners.input()
  await new Promise((r) => setTimeout(r, 0))
  input.listeners.keydown({ key: 'Enter', preventDefault() {} })
  assert.equal(ctx.location.href, undefined, '移动端按搜索键未选中条目时应先收起键盘而非盲跳')
  assert.equal(blurred, 1)

  input.focus()
  panelBody.listeners.touchmove()
  assert.equal(blurred, 2, '滑动结果列表时应主动收起虚拟键盘')

  ctx.window.visualViewport.height = 844
  winListeners.pageshow()
  assert.equal(styles.get('--vv-h'), '844px', 'BFCache pageshow 返回时应刷新 --vv-h')

  cancel.listeners.click()
  assert.equal(docEl.classList.contains('hero-mob-open'), false)
  assert.equal(cancel.hidden, true)
  assert.equal(styles.has('--vv-h'), false)
  assert.deepEqual(scrollCalls[scrollCalls.length - 1], [120, 260, 'instant'], '关闭移动端搜索应即时恢复原滚动位置')
  assert.equal(hist.state && hist.state.heroClosed, true)

  winListeners.pageshow()
  assert.equal(docEl.classList.contains('hero-mob-open'), false, '取消后经 pageshow 返回首页不得强行弹回全屏搜索浮层')
  assert.equal(box.querySelector('.hero-panel').hidden, true)

  // Resize from mobile -> desktop exits mobOpen; desktop -> mobile with open panel enters mobOpen
  input.focus()
  input.listeners.focus()
  assert.equal(docEl.classList.contains('hero-mob-open'), true)
  coarseMatch = false
  ctx.screen.width = 1440
  ctx.window.innerWidth = 1440
  ctx.window.visualViewport.width = 1440
  winListeners.resize()
  assert.equal(docEl.classList.contains('hero-mob-open'), false, '拉宽到桌面视口应自动退出移动浮层')
  assert.equal(box.querySelector('.hero-panel').hidden, false)

  ctx.window.innerWidth = 390
  ctx.window.visualViewport.width = 390
  winListeners.resize()
  assert.equal(docEl.classList.contains('hero-mob-open'), true, '展开结果面板时收窄到移动视口应自动切入移动浮层')
})

test('assets/boot.js handles Cache API, deploy-skew protection, HTTP errors, plain JSON, and __ssPre', async () => {
  const cacheMap = new Map()
  const fetchCalls = []
  let nextResp = null
  const bootOpts = {
    cacheMap,
    async fetch(u) {
      fetchCalls.push(u)
      return nextResp(u)
    },
  }

  const skewBuf = zlib.gzipSync(Buffer.from(JSON.stringify({ ver: 'new', data: [1, 2, 3] }), 'utf8'))
  const skewAB = skewBuf.buffer.slice(skewBuf.byteOffset, skewBuf.byteOffset + skewBuf.byteLength)
  cacheMap.set('https://starside.work/assets/search.json.gz?v=older', new Response(skewAB))
  nextResp = () => ({ ok: true, status: 200, async arrayBuffer() { return skewAB } })
  const r1 = createBootSandbox(bootOpts)
  const d1 = await r1.boot.load('assets/search.json.gz', 'old')
  assert.deepEqual(d1, { ver: 'new', data: [1, 2, 3] })
  await new Promise((r) => setTimeout(r, 15))
  assert.ok(!cacheMap.has('https://starside.work/assets/search.json.gz?v=old'), '偏斜响应绝不能写入 ?v=old 键')
  assert.ok(!cacheMap.has('https://starside.work/assets/search.json.gz?v=older'), '旧版本键应被清理')
  assert.ok(cacheMap.has('https://starside.work/assets/search.json.gz?v=new'), '偏斜响应应按 ?v=new 写入缓存')

  const beforeFetch = fetchCalls.length
  const r2 = createBootSandbox(bootOpts)
  const d2 = await r2.boot.load('assets/search.json.gz', 'new')
  assert.deepEqual(d2, { ver: 'new', data: [1, 2, 3] })
  assert.equal(fetchCalls.length, beforeFetch, '命中 starside-data-v2 缓存时不应发起网络请求')

  nextResp = () => ({ ok: false, status: 500, async arrayBuffer() { return new ArrayBuffer(0) } })
  const r3 = createBootSandbox(bootOpts)
  await assert.rejects(
    () => r3.boot.load('assets/fail.json.gz', 'v1'),
    /HTTP 500/
  )
  assert.ok(!cacheMap.has('https://starside.work/assets/fail.json.gz?v=v1'))

  const plainBuf = Buffer.from(JSON.stringify({ ver: 'p1', ok: true }), 'utf8')
  const plainAB = plainBuf.buffer.slice(plainBuf.byteOffset, plainBuf.byteOffset + plainBuf.byteLength)
  nextResp = () => ({ ok: true, status: 200, async arrayBuffer() { return plainAB } })
  const r4 = createBootSandbox(bootOpts)
  const d4 = await r4.boot.load('assets/plain.json.gz', 'p1')
  assert.deepEqual(d4, { ver: 'p1', ok: true })

  const preBuf = zlib.gzipSync(Buffer.from(JSON.stringify({ ver: 'abc12345', ok: 1 }), 'utf8'))
  const preAB = preBuf.buffer.slice(preBuf.byteOffset, preBuf.byteOffset + preBuf.byteLength)
  nextResp = () => { throw new Error('should not issue duplicate fetch when __ssPre exists') }
  const rPre = createBootSandbox(bootOpts)
  const urlA = 'https://starside.work/assets/rec/demo.json.gz?v=abc12345'
  rPre.ctx.window.__ssPre = { [urlA]: Promise.resolve({ b: preAB, h: false }) }
  assert.equal((await rPre.boot.load('assets/rec/demo.json.gz', 'abc12345')).ok, 1)
  assert.equal(rPre.ctx.window.__ssPre[urlA], undefined, '__ssPre 消费后应清理')
  await new Promise((r) => setTimeout(r, 15))
  assert.ok(cacheMap.has(urlA), '冷未命中 __ssPre 应写入 Cache API')

  const urlAErr = 'https://starside.work/assets/rec/err.json.gz?v=abc12345'
  rPre.ctx.window.__ssPre = { [urlAErr]: Promise.resolve({ e: new Error('HTTP 503') }) }
  await assert.rejects(() => rPre.boot.load('assets/rec/err.json.gz', 'abc12345'), /HTTP 503/)

  const urlB = 'https://starside.work/builds/shards/s29.json.gz?v=abc12345'
  rPre.ctx.window.__ssPre = { [urlB]: Promise.resolve({ b: preAB, h: true }) }
  assert.equal((await rPre.boot.loadGz('/builds/shards/s29.json.gz?v=abc12345')).ok, 1)

  nextResp = () => ({ ok: true, status: 200, async arrayBuffer() { return preAB } })
  const badVerUrl = 'https://starside.work/builds/shards/s29.json.gz?v=stale000'
  cacheMap.set(badVerUrl, new Response(preAB))
  const rStrict = createBootSandbox(bootOpts)
  await assert.rejects(
    () => rStrict.boot.loadGz('/builds/shards/s29.json.gz?v=stale000'),
    /数据版本不匹配/
  )
  await new Promise((r) => setTimeout(r, 15))
  assert.ok(!cacheMap.has(badVerUrl), 'strict 版本不匹配且命中缓存时应清理坏缓存键')

  const noVerBuf = zlib.gzipSync(Buffer.from(JSON.stringify({ ver: 'nv1', ok: 2 }), 'utf8'))
  const noVerAB = noVerBuf.buffer.slice(noVerBuf.byteOffset, noVerBuf.byteOffset + noVerBuf.byteLength)
  nextResp = () => ({ ok: true, status: 200, async arrayBuffer() { return noVerAB } })
  const rNoVer = createBootSandbox(bootOpts)
  assert.equal((await rNoVer.boot.loadGz('/builds/catalog.json.gz')).ok, 2)
  assert.equal((await rNoVer.boot.load('assets/nover-plain.json.gz', '')).ok, 2)
  await new Promise((r) => setTimeout(r, 15))
  assert.ok(!Array.from(cacheMap.keys()).some((k) => k.includes('/builds/catalog.json.gz')), '无 ?v= 的 strict loadGz 不应写入 Cache API')
  assert.ok(!Array.from(cacheMap.keys()).some((k) => k.includes('assets/nover-plain.json.gz')), 'ver 为空的 load 不应写入 Cache API')

  const rPy = createBootSandbox(bootOpts)
  let pyDone = 0
  rPy.ctx.document.querySelector = () => null
  rPy.boot.ensurePinyin(() => { pyDone += 1 }, { base: 'https://starside.work/assets/boot.js' })
  assert.equal(rPy.scripts.length, 1)
  assert.equal(rPy.scripts[0].src, 'https://starside.work/assets/pinyin-match.js')
  rPy.ctx.window.starsidePy = { hit: () => true }
  rPy.scripts[0].onload()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(pyDone, 1, 'ensurePinyin 加载 pinyin-match.js 后应执行回调')

  const rBundlePy = createBootSandbox(bootOpts)
  rBundlePy.ctx.document.querySelector = () => null
  rBundlePy.boot.ensurePinyin(() => {}, { base: 'https://starside.work/builds/view.bundle.js?v=123456' })
  assert.equal(rBundlePy.scripts[0].src, 'https://starside.work/assets/pinyin-match.js')

  const swText = fs.readFileSync(path.join(site, 'sw.js'), 'utf8')
  assert.match(swText, /'starside-data-v2':\s*1/, 'sw.js KEEP_CACHES 必须登记 starside-data-v2')
  assert.match(swText, /'starside-shell-v1':\s*1/, 'sw.js KEEP_CACHES 必须登记 starside-shell-v1')
})

test('generated search.json.gz and pinyin-dict.json.gz carry deterministic hashes and key lookups (I3)', () => {
  const sGz = readGz('assets/search.json.gz')
  assert.match(sGz.ver, /^[0-9a-f]{8}$/)
  assert.ok(Array.isArray(sGz.data) && sGz.data.length > 3000)

  const pGz = readGz('assets/pinyin-dict.json.gz')
  assert.match(pGz.ver, /^[0-9a-f]{8}$/)
  const py = loadPinyin(pGz)
  assert.ok(py.hit('枯萎囤积', ['kwtj']), 'pinyin-dict.json.gz 简拼应命中枯萎囤积')
  assert.ok(py.hit('雪上加霜', ['onetwopunch']), 'pinyin-dict.json.gz 英文名应命中雪上加霜')
  assert.ok(py.hit('雪上加霜', ['xsjs']), 'pinyin-dict.json.gz 简拼应命中雪上加霜')
  assert.equal(py.isItem('卡鲁斯大帝'), false, '首领名卡鲁斯大帝不应进入物品白名单')
  assert.ok(py.match('重击', 'zhongji') && py.match('重击', 'chongji'), '多音字重应同时匹配 zhong/chong')
})

test('tier/app.js ensurePinyin uses callback contract and matches pinyin + folded English', () => {
  const py = loadPinyin()

  let pyMatchCalls = 0
  const calls = []
  let renders = 0
  const ctx = {
    window: {},
    pinyinLoading: false,
    queryText: 'xzzs',
    BOOT: {
      ensurePinyin(cb, opts) {
        calls.push({ cb, opts })
      },
    },
    renderLibrary() { renders += 1 },
  }
  vm.createContext(ctx)
  vm.runInContext(
    funcSource('tier/app.js', 'ensurePinyin') + '\n'
    + funcSource('tier/app.js', 'foldEn') + '\n'
    + funcSource('tier/app.js', 'matchTerm') + '\n'
    + funcSource('tier/app.js', 'matchQuery'),
    ctx
  )

  ctx.ensurePinyin()
  assert.equal(calls.length, 1, 'ensurePinyin 应以回调形式调用 BOOT.ensurePinyin')
  assert.equal(typeof calls[0].cb, 'function')
  assert.equal(typeof calls[0].opts.onError, 'function')
  assert.equal(ctx.pinyinLoading, true)
  calls[0].opts.onError(new Error('net'))
  assert.equal(ctx.pinyinLoading, false, '加载失败后应重置 pinyinLoading 以便重试')

  ctx.ensurePinyin()
  assert.equal(calls.length, 2)
  ctx.window.starsidePy = {
    match(text, q) {
      pyMatchCalls += 1
      return py.match(text, q)
    },
  }
  calls[1].cb()
  assert.equal(renders, 1, '拼音字典就绪后若已有搜索词应重绘素材库')

  const item = { n: '先知之视', e: "Speaker's Sight" }
  assert.equal(ctx.matchQuery(item, 'xzzs'), true)
  assert.equal(ctx.matchQuery(item, 'xian zhi'), true)
  assert.equal(ctx.matchQuery(item, 'speakerssight'), true)
  const beforeNoAscii = pyMatchCalls
  assert.equal(ctx.matchQuery(item, '不存在'), false)
  assert.equal(pyMatchCalls, beforeNoAscii, '无拉丁字母的查询不应触发 starsidePy.match')
})

function createSwEnv(origin = 'https://starside.work') {
  const swSrc = fs.readFileSync(path.join(site, 'sw.js'), 'utf8')
  const store = new Map()
  let failCacheOpen = false

  class FakeResponse {
    constructor(body, init = {}) {
      this._buf = Buffer.isBuffer(body)
        ? body
        : body instanceof Uint8Array
          ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
          : body instanceof ArrayBuffer
            ? Buffer.from(new Uint8Array(body))
            : Buffer.from(String(body || ''))
      this.body = this._buf
      this.status = init.status || 200
      this.statusText = init.statusText || ''
      this.ok = this.status >= 200 && this.status < 300
      this.type = init.type || 'basic'
      this.redirected = !!init.redirected
      this.headers = init.headers instanceof Headers ? new Headers(init.headers) : new Headers(init.headers || {})
    }
    clone() {
      return new FakeResponse(Buffer.from(this._buf), {
        status: this.status,
        statusText: this.statusText,
        type: this.type,
        redirected: this.redirected,
        headers: this.headers,
      })
    }
    async arrayBuffer() { return this._buf.buffer.slice(this._buf.byteOffset, this._buf.byteOffset + this._buf.byteLength) }
    async text() { return this._buf.toString('utf8') }
  }

  function makeCache(name) {
    if (!store.has(name)) store.set(name, new Map())
    const bucket = store.get(name)
    return {
      async match(req) {
        const key = typeof req === 'string' ? req : req.url
        const hit = bucket.get(key)
        return hit ? hit.clone() : undefined
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url
        bucket.set(key, res.clone())
      },
      async delete(req) {
        const key = typeof req === 'string' ? req : req.url
        return bucket.delete(key)
      },
      async keys() {
        return Array.from(bucket.keys(), (u) => ({ url: u }))
      },
    }
  }

  const fakeCaches = {
    async open(name) {
      if (failCacheOpen) throw new Error('StorageQuotaError')
      return makeCache(name)
    },
    async keys() { return Array.from(store.keys()) },
    async delete(name) { return store.delete(name) },
  }

  function mount({ packVer, fetchImpl, exposeInternals = false, Date: dateImpl }) {
    const listeners = {}
    const state = { claimed: false, skipWaitingCalls: 0, updateCalls: 0 }
    const ctx = {
      self: null,
      Date: dateImpl || Date,
      URL,
      Uint8Array,
      DataView,
      TextDecoder,
      JSON,
      Promise,
      Error,
      Headers,
      Response: FakeResponse,
      caches: fakeCaches,
      fetch: fetchImpl,
      location: { origin },
      registration: {
        scope: origin + '/',
        async update() { state.updateCalls += 1 },
      },
      clients: { async claim() { state.claimed = true } },
      async skipWaiting() { state.skipWaitingCalls += 1 },
      importScripts(p) {
        if (packVer !== undefined) {
          ctx.SS_PACK_VER = packVer
        } else {
          vm.runInContext(fs.readFileSync(path.join(site, p.replace(/^\.\//, '')), 'utf8'), ctx)
        }
      },
      addEventListener(type, fn) { listeners[type] = fn },
    }
    ctx.self = ctx
    vm.createContext(ctx)
    const tail = exposeInternals
      ? '\nthis._sw = { PACK_VER, SEMANTIC_SKIP, HASHED_WEBP, FONT_WOFF2, MAX_MEM_PACKS, decodeGz, parsePack, expandManifest, lookupPack, pageKeyFromReferrer, allowColdPack, rememberPack, memPacks, memOrder, inflightPacks };'
      : ''
    vm.runInContext(swSrc + tail, ctx, { filename: 'sw.js' })

    function dispatchRaw(url, opts = {}) {
      let responded = null
      const bg = []
      listeners.fetch({
        request: {
          method: opts.method || 'GET',
          url,
          referrer: opts.referrer || '',
          mode: opts.mode || 'cors',
          headers: opts.headers instanceof Headers ? opts.headers : new Headers(opts.headers || {}),
        },
        clientId: opts.clientId || '',
        resultingClientId: opts.resultingClientId || '',
        respondWith(p) { responded = p },
        waitUntil(p) { bg.push(p) },
      })
      return { responded, bg }
    }
    async function fetchSw(relPath, opts = {}) {
      const { responded, bg } = dispatchRaw(origin + '/' + relPath, opts)
      assert.ok(responded, `${relPath} 应被 SW 拦截`)
      const res = await Promise.resolve(responded)
      return { res, waitBg: () => Promise.all(bg) }
    }
    async function runLifecycle(type) {
      const waits = []
      listeners[type]({ waitUntil(p) { waits.push(p) } })
      await Promise.all(waits)
    }
    return {
      ctx,
      sw: ctx._sw,
      listeners,
      state,
      dispatchRaw,
      fetchSw,
      runInstall: () => runLifecycle('install'),
      runActivate: () => runLifecycle('activate'),
    }
  }

  return {
    origin,
    store,
    FakeResponse,
    makeCache,
    mount,
    setFailCacheOpen(v) { failCacheOpen = v },
  }
}

test('service worker unpacks real SSIP icon packs, handles fetch/activate/fallback/cache errors, and skips non-icons', async () => {
  const env = createSwEnv()
  const { origin: ORIGIN, store, FakeResponse, makeCache } = env
  const netHits = []

  async function fakeFetch(req) {
    const url = typeof req === 'string' ? req : req.url
    netHits.push(url)
    const u = new URL(url)
    const rel = decodeURIComponent(u.pathname.replace(/^\//, ''))
    const disk = path.join(site, rel)
    if (fs.existsSync(disk)) {
      const raw = fs.readFileSync(disk)
      return new FakeResponse(raw.slice(0, 2).equals(Buffer.from([0x1f, 0x8b])) ? zlib.gunzipSync(raw) : raw)
    }
    if (rel === 'rotation/icons/deadbeef00.webp') {
      return new FakeResponse(Buffer.from('RIFFFAKEWEBP'))
    }
    return new FakeResponse('not found', { status: 404 })
  }

  const inst = env.mount({ fetchImpl: fakeFetch, exposeInternals: true })
  const { sw, ctx, listeners, state } = inst
  assert.ok(sw.PACK_VER && sw.PACK_VER.length === 10, 'sw-ver.js 应当提供 10 位清单版本')
  assert.ok(listeners.install && listeners.activate && listeners.fetch, 'sw.js 应注册 install/activate/fetch')

  const rawManifest = readGz('assets/packs/index.json.gz')
  assert.equal(rawManifest.ver, sw.PACK_VER)
  const manifest = sw.expandManifest(rawManifest)

  const dispatchFetch = (relPath, method = 'GET', referrer = '') =>
    inst.dispatchRaw(ORIGIN + '/' + relPath, { method, referrer }).responded
  const fetchHandled = async (relPath, method = 'GET', referrer = '') =>
    (await inst.fetchSw(relPath, { method, referrer })).res

  const wpnBootBin = fs.readFileSync(path.join(site, 'assets/packs/wpn-boot.bin'))
  const wpnBootParsed = sw.parsePack(wpnBootBin.buffer.slice(wpnBootBin.byteOffset, wpnBootBin.byteOffset + wpnBootBin.byteLength))
  const wpnBootIcon = Object.keys(wpnBootParsed.map)[0]
  assert.equal(sw.lookupPack(manifest, wpnBootIcon), 'wpn-boot')
  netHits.length = 0
  const sparseRes = await fetchHandled(wpnBootIcon, 'GET', ORIGIN + '/raid-guides/salvations-edge/index.html')
  assert.equal(sparseRes.status, 200)
  assert.deepEqual(Buffer.from(await sparseRes.arrayBuffer()), fs.readFileSync(path.join(site, wpnBootIcon)))
  assert.equal(netHits.some((u) => u.includes('/assets/packs/wpn-boot.bin')), false, '稀疏页冷态不应拉取整包 wpn-boot.bin')
  assert.equal(netHits.some((u) => u.endsWith('/' + wpnBootIcon)), true, '稀疏页冷态应单图直出')

  assert.equal(sw.allowColdPack(manifest, 'wpn-boot', ''), false)
  assert.equal(sw.allowColdPack(manifest, 'sets', ''), true)
  assert.equal(sw.allowColdPack(manifest, 'local-dps-ranking', ''), true)

  const setsBin = fs.readFileSync(path.join(site, 'assets/packs/sets.bin'))
  const setsParsed = sw.parsePack(setsBin.buffer.slice(setsBin.byteOffset, setsBin.byteOffset + setsBin.byteLength))
  const setsIcon = Object.keys(setsParsed.map)[0]
  netHits.length = 0
  const denseRes = await fetchHandled(setsIcon, 'GET', ORIGIN + '/armor-sets/index.html')
  assert.equal(denseRes.status, 200)
  assert.deepEqual(Buffer.from(await denseRes.arrayBuffer()), fs.readFileSync(path.join(site, setsIcon)))
  assert.equal(netHits.some((u) => u.includes('/assets/packs/sets.bin')), true, '高密度页冷态应拉取整包 sets.bin')

  netHits.length = 0
  const warmSparseRes = await fetchHandled(setsIcon, 'GET', ORIGIN + '/index.html')
  assert.equal(warmSparseRes.status, 200)
  assert.deepEqual(Buffer.from(await warmSparseRes.arrayBuffer()), fs.readFileSync(path.join(site, setsIcon)))
  assert.equal(netHits.length, 0, '包已缓存后稀疏页应零网络直接切片返回')

  const dpsBin = fs.readFileSync(path.join(site, 'assets/packs/local-dps-ranking.bin'))
  const dpsParsed = sw.parsePack(dpsBin.buffer.slice(dpsBin.byteOffset, dpsBin.byteOffset + dpsBin.byteLength))
  const [dpsIcon1, dpsIcon2] = Object.keys(dpsParsed.map)
  const origFetch = ctx.fetch
  let failPackHits = 0
  ctx.fetch = async (reqOrUrl) => {
    const u = typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url
    if (u.includes('/assets/packs/local-dps-ranking.bin')) {
      failPackHits++
      await new Promise((r) => setTimeout(r, 10))
      return { ok: false, status: 503, type: 'basic' }
    }
    return origFetch(reqOrUrl)
  }
  try {
    const [r1, r2] = await Promise.all([
      fetchHandled(dpsIcon1, 'GET', ORIGIN + '/dps-ranking/index.html'),
      fetchHandled(dpsIcon2, 'GET', ORIGIN + '/dps-ranking/index.html'),
    ])
    assert.equal(r1.status, 200, '首个并发请求在 .bin 失败时应降级单图返回 200')
    assert.equal(r2.status, 200, '命中 inflightPacks 的并发请求在 .bin 失败时也应降级单图返回 200')
    assert.equal(failPackHits, 1, '并发请求共享同一在途 .bin，不应触发重复拉包风暴')
  } finally {
    ctx.fetch = origFetch
  }

  netHits.length = 0
  const miss1 = await fetchHandled('rotation/icons/deadbeef00.webp')
  assert.equal(miss1.status, 200)
  assert.equal(netHits.filter((u) => u.endsWith('deadbeef00.webp')).length, 1, '首次未进包图应回源一次')
  netHits.length = 0
  const miss2 = await fetchHandled('rotation/icons/deadbeef00.webp')
  assert.equal(miss2.status, 200)
  assert.equal(netHits.filter((u) => u.endsWith('deadbeef00.webp')).length, 0, '二次应命中 starside-ico-v1 不再回源')

  for (const passthrough of [
    'assets/icons/dust.webp',
    'assets/icons/coin.webp',
    'rotation/eververse.json',
    'rotation/index.html',
    'rotation/style.css',
    'admin/index.html',
    'admin/edit.js',
    'api',
    'api/auth',
    'sw.js',
    'assets/packs/sw-ver.js',
  ]) {
    assert.equal(dispatchFetch(passthrough), null, `${passthrough} 应透传不被 SW 拦截`)
  }
  assert.equal(dispatchFetch('assets/fonts/chakra-petch-600.woff2', 'POST'), null)
  if (rawManifest.s) {
    assert.match(manifest.shell['assets/app.js'] || '', /^[0-9a-f]{8}$/, '真实清单 shell 表应包含 assets/app.js 8 位哈希')
    assert.equal(manifest.shell['sw.js'], undefined)
    assert.equal(manifest.shell['assets/packs/sw-ver.js'], undefined)
    assert.equal(manifest.shell['admin/edit.js'], undefined)
    assert.equal(manifest.shell['rotation/style.css'], undefined)
  }

  env.setFailCacheOpen(true)
  const fontRes = await fetchHandled('assets/fonts/chakra-petch-600.woff2')
  assert.equal(fontRes.status, 200, 'caches.open 失败时字体请求应降级回源成功')
  assert.equal(Object.keys(sw.inflightPacks).length, 0, 'inflightPacks 不应残留失败句柄')
  env.setFailCacheOpen(false)

  store.set('legacy-cache-v0', new Map([['x', new FakeResponse('old')]]))
  store.set('starside-wpn-v1', new Map([['keep', new FakeResponse('wpn')]]))
  await makeCache('starside-packs-v1').put(ORIGIN + '/assets/packs/wpn-boot.bin?v=00000000', new FakeResponse('stale'))
  await inst.runActivate()
  assert.equal(state.claimed, true)
  assert.equal(store.has('legacy-cache-v0'), false, '无关旧桶应被清理')
  assert.equal(store.has('starside-wpn-v1'), true, '军械库数据桶应保留')
  assert.equal(store.get('starside-packs-v1').has(ORIGIN + '/assets/packs/wpn-boot.bin?v=00000000'), false, '过期包版本应被驱逐')

  for (let i = 0; i < sw.MAX_MEM_PACKS + 3; i++) {
    sw.rememberPack('p' + i, { u8: new Uint8Array(0), map: {} })
  }
  assert.equal(sw.memOrder.length, sw.MAX_MEM_PACKS)
  assert.equal(sw.memPacks.p0, undefined, '最早的包应当被 LRU 淘汰')
  assert.ok(sw.memPacks['p' + (sw.MAX_MEM_PACKS + 2)], '最新的包应当保留在内存中')
})

test('service worker v2 busts HTTP cache on shell assets, uses network-first for strict HTML shells, SWR for other HTML, rejects install on missing manifest, and evicts on version bump', async () => {
  const env = createSwEnv()
  const { origin: ORIGIN, store, FakeResponse, makeCache } = env

  const VER1 = 'aaaa111100'
  const VER2 = 'bbbb222200'
  const manifest1 = {
    ver: VER1,
    packs: {},
    dirs: {},
    a: {},
    m: {},
    s: {
      'assets/app.js': '1111aaaa',
      'assets/site.css': '2222bbbb',
      'assets/removed.js': '9999dddd',
    },
  }
  const manifest2 = {
    ver: VER2,
    packs: {},
    dirs: {},
    a: {},
    m: {},
    s: {
      'assets/app.js': '3333cccc',
      'assets/site.css': '2222bbbb',
    },
  }

  const originHtml = {
    'index.html': '<html>home-v1</html>',
    'exotic-weapon/index.html': '<html>doc-v1</html>',
    'weapons/index.html': '<html>weapons-v1</html>',
    'builds/index.html': '<html>builds-v1</html>',
    'builds/sets/index.html': '<html>sets-v1</html>',
    'builds/view/index.html': '<html>build-v1</html>',
  }
  let originAppJs = 'console.log("app-v1")'
  let originSiteCss = 'body{color:#fff}'
  let offlineStrict = false
  let offlineDoc = false
  let redirectOnWeaponsHtml = false
  const netLog = []

  async function fakeNet(req, init) {
    const isStr = typeof req === 'string'
    const url = isStr ? req : req.url
    netLog.push({ url, init, isStr })
    const u = new URL(url)
    const rel = u.pathname.replace(/^\//, '')
    if (rel === 'assets/packs/sw-ver.js') {
      return new FakeResponse(`self.SS_PACK_VER = "${VER1}";\n`)
    }
    if (rel === 'assets/packs/index.json.gz') {
      const v = u.searchParams.get('v')
      const body = v === VER1 ? manifest1 : v === VER2 ? manifest2 : null
      if (!body) return new FakeResponse('missing', { status: 404 })
      return new FakeResponse(JSON.stringify(body))
    }
    if (rel === 'assets/app.js') return new FakeResponse(originAppJs)
    if (rel === 'assets/site.css') return new FakeResponse(originSiteCss)
    if (rel === 'assets/unlisted.js') return new FakeResponse('unlisted')
    if (rel === '' || rel === 'index.html') return new FakeResponse(originHtml['index.html'])
    if (rel === 'exotic-weapon/index.html') {
      if (offlineDoc) throw new Error('network offline')
      return new FakeResponse(originHtml['exotic-weapon/index.html'])
    }
    if (rel === 'weapons/' || rel === 'weapons/index.html') {
      if (offlineStrict) throw new Error('network offline')
      return new FakeResponse(originHtml['weapons/index.html'], { redirected: redirectOnWeaponsHtml })
    }
    if (rel in originHtml) {
      if (offlineStrict) throw new Error('network offline')
      return new FakeResponse(originHtml[rel])
    }
    return new FakeResponse('not found', { status: 404 })
  }

  const brokenManifestSw = env.mount({ packVer: 'deadbeef99', fetchImpl: fakeNet })
  await assert.rejects(
    () => brokenManifestSw.runInstall(),
    /manifest unavailable/,
    '清单不可用时 install 必须 reject 以保留旧 SW'
  )
  assert.equal(brokenManifestSw.state.skipWaitingCalls, 0, 'install 失败时不得调用 skipWaiting')

  const failOpenJs = await brokenManifestSw.fetchSw('assets/app.js')
  assert.equal(await failOpenJs.res.text(), 'console.log("app-v1")', '清单加载失败时 fetch 仍应 fail-open 回源')
  await failOpenJs.waitBg()

  let now = 1_700_000_000_000
  const FakeDate = Object.assign(function (...a) { return new Date(...(a.length ? a : [now])) }, {
    now: () => now,
  })
  const sw1 = env.mount({ packVer: VER1, Date: FakeDate, fetchImpl: fakeNet })
  await sw1.runInstall()
  assert.equal(sw1.state.skipWaitingCalls, 1, '清单可用时 install 应调用 skipWaiting')

  await makeCache('starside-shell-v1').put(
    ORIGIN + '/assets/app.js?__ssv=0000old0',
    new FakeResponse('stale-app')
  )
  await makeCache('starside-shell-v1').put(
    ORIGIN + '/assets/removed.js?__ssv=9999dddd',
    new FakeResponse('removed-v1')
  )

  netLog.length = 0
  const jsMiss = await sw1.fetchSw('assets/app.js')
  assert.equal(await jsMiss.res.text(), 'console.log("app-v1")')
  await jsMiss.waitBg()
  const jsReq = netLog.find((x) => x.url === ORIGIN + '/assets/app.js?v=1111aaaa')
  assert.ok(jsReq, 'serveShellAsset 未命中时应以 ?v=<ver> 穿透回源')
  assert.equal(jsReq.init && jsReq.init.cache, 'no-cache', 'serveShellAsset 应携带 cache: no-cache')
  const shellBucket = store.get('starside-shell-v1')
  assert.ok(shellBucket.has(ORIGIN + '/assets/app.js?__ssv=1111aaaa'), '应写入带 ?__ssv= 的版本键')
  assert.equal(shellBucket.has(ORIGIN + '/assets/app.js?__ssv=0000old0'), false, '写入新版本时应清理同路径旧 ?__ssv= 键')

  netLog.length = 0
  const jsHit = await sw1.fetchSw('assets/app.js')
  assert.equal(await jsHit.res.text(), 'console.log("app-v1")')
  await jsHit.waitBg()
  assert.equal(netLog.length, 0, 'JS Cache-First 命中应零网络')

  netLog.length = 0
  const cssMiss = await sw1.fetchSw('assets/site.css')
  assert.equal(await cssMiss.res.text(), 'body{color:#fff}')
  await cssMiss.waitBg()
  assert.ok(netLog.some((x) => x.url === ORIGIN + '/assets/site.css?v=2222bbbb' && x.init && x.init.cache === 'no-cache'))
  assert.ok(shellBucket.has(ORIGIN + '/assets/site.css?__ssv=2222bbbb'))
  netLog.length = 0
  const cssHit = await sw1.fetchSw('assets/site.css')
  assert.equal(await cssHit.res.text(), 'body{color:#fff}')
  assert.equal(netLog.length, 0, 'CSS Cache-First 命中应零网络')

  netLog.length = 0
  const unlisted = await sw1.fetchSw('assets/unlisted.js')
  assert.equal(await unlisted.res.text(), 'unlisted')
  await unlisted.waitBg()
  assert.equal(netLog.filter((x) => x.url.endsWith('/assets/unlisted.js')).length, 1, '清单外 JS 应 fail-open 回源')
  assert.equal(Array.from(shellBucket.keys()).some((k) => k.includes('unlisted.js')), false, '清单外 JS 不应写入 starside-shell-v1')

  for (const [reqRel, canonRel] of [
    ['weapons/index.html?q=a', 'weapons/index.html'],
    ['builds/index.html', 'builds/index.html'],
    ['builds/sets/index.html', 'builds/sets/index.html'],
    ['builds/view/index.html?id=s29/alpha', 'builds/view/index.html'],
  ]) {
    netLog.length = 0
    const first = await sw1.fetchSw(reqRel, { mode: 'navigate' })
    assert.equal(await first.res.text(), originHtml[canonRel])
    await first.waitBg()
    const htmlReq1 = netLog.find((x) => x.url === ORIGIN + '/' + reqRel)
    assert.ok(htmlReq1, `${canonRel} 应回源拉取 HTML`)
    assert.equal(htmlReq1.isStr, true, 'serveHtml 必须传 URL 字符串避免 navigate Request TypeError')
    assert.equal(htmlReq1.init && htmlReq1.init.cache, 'no-cache', `${canonRel} Network-First 应携带 cache: no-cache`)
    assert.ok(shellBucket.has(ORIGIN + '/' + canonRel + '?__ssv=' + VER1), `${canonRel} 应按规范键回写缓存`)

    originHtml[canonRel] = `<html>${canonRel}-v2</html>`
    netLog.length = 0
    const fresh = await sw1.fetchSw(reqRel, { mode: 'navigate' })
    assert.equal(await fresh.res.text(), `<html>${canonRel}-v2</html>`, `${canonRel} 在线时必须 Network-First 立即返回新 HTML`)
    await fresh.waitBg()
    const htmlReq2 = netLog.find((x) => x.url === ORIGIN + '/' + reqRel)
    assert.ok(htmlReq2)
    assert.equal(htmlReq2.init && htmlReq2.init.cache, 'no-cache')

    offlineStrict = true
    const cached = await sw1.fetchSw(reqRel, { mode: 'navigate' })
    assert.equal(await cached.res.text(), `<html>${canonRel}-v2</html>`, `${canonRel} 离线时应回退到缓存 HTML`)
    await cached.waitBg()
    offlineStrict = false
  }

  netLog.length = 0
  const docMiss = await sw1.fetchSw('exotic-weapon/index.html?q=alpha', { mode: 'navigate' })
  assert.equal(await docMiss.res.text(), '<html>doc-v1</html>')
  await docMiss.waitBg()
  const docMissReq = netLog.find((x) => x.url === ORIGIN + '/exotic-weapon/index.html?q=alpha')
  assert.ok(docMissReq)
  assert.equal(docMissReq.isStr, true)
  assert.equal(docMissReq.init && docMissReq.init.cache, 'no-cache', 'SWR HTML 未命中回源应携带 cache: no-cache')
  const canonicalDocKey = ORIGIN + '/exotic-weapon/index.html?__ssv=' + VER1
  assert.ok(shellBucket.has(canonicalDocKey), '普通资料页 HTML 应按规范路径 + PACK_VER 落桶')

  originHtml['exotic-weapon/index.html'] = '<html>doc-v2</html>'
  netLog.length = 0
  const docSwrCool = await sw1.fetchSw('exotic-weapon/index.html?q=beta0', { mode: 'navigate' })
  assert.equal(await docSwrCool.res.text(), '<html>doc-v1</html>', '冷却期内 SWR 命中应直接返回缓存 HTML')
  await docSwrCool.waitBg()
  assert.equal(
    netLog.some((x) => x.url === ORIGIN + '/exotic-weapon/index.html?q=beta0'),
    false,
    '同版本 5 分钟冷却期内不应重拉整份 HTML'
  )

  now += 301_000
  netLog.length = 0
  const docSwr = await sw1.fetchSw('exotic-weapon/index.html?q=beta', { mode: 'navigate' })
  assert.equal(await docSwr.res.text(), '<html>doc-v1</html>', '普通页面不同查询串应命中同一 SWR 缓存立即返回旧内容')
  await docSwr.waitBg()
  const docSwrReq = netLog.find((x) => x.url === ORIGIN + '/exotic-weapon/index.html?q=beta')
  assert.ok(docSwrReq)
  assert.equal(docSwrReq.init && docSwrReq.init.cache, 'no-cache', '超过冷却期后 SWR 后台刷新应携带 cache: no-cache')

  now += 301_000
  const docRefreshed = await sw1.fetchSw('exotic-weapon/index.html?q=gamma', { mode: 'navigate' })
  assert.equal(await docRefreshed.res.text(), '<html>doc-v2</html>', '后续访问应拿到后台刷新的 v2 HTML')
  await docRefreshed.waitBg()

  now += 301_000
  offlineDoc = true
  const docOffline = await sw1.fetchSw('exotic-weapon/index.html?q=delta', { mode: 'navigate' })
  assert.equal(await docOffline.res.text(), '<html>doc-v2</html>', '后台 SWR 失败不应破坏已命中的缓存响应')
  await docOffline.waitBg()
  offlineDoc = false

  const rootMiss = await sw1.fetchSw('', { mode: 'navigate' })
  assert.equal(await rootMiss.res.text(), '<html>home-v1</html>')
  await rootMiss.waitBg()
  assert.ok(shellBucket.has(ORIGIN + '/index.html?__ssv=' + VER1), '根路径 / 应规范化为 index.html')

  originHtml['index.html'] = '<html>home-v2</html>'
  const indexHit = await sw1.fetchSw('index.html', { mode: 'navigate' })
  assert.equal(await indexHit.res.text(), '<html>home-v1</html>', '/ 与 /index.html 应共享同一规范 HTML 缓存键')
  await indexHit.waitBg()

  shellBucket.delete(ORIGIN + '/weapons/index.html?__ssv=' + VER1)
  redirectOnWeaponsHtml = true
  const redirRes = await sw1.fetchSw('weapons/', { mode: 'navigate' })
  assert.equal(redirRes.res.redirected, true)
  await redirRes.waitBg()
  assert.equal(shellBucket.has(ORIGIN + '/weapons/index.html?__ssv=' + VER1), false, '重定向 HTML 响应不应写入缓存')
  redirectOnWeaponsHtml = false

  for (const bypass of [
    'api',
    'api/auth',
    'admin',
    'admin/',
    'admin/index.html',
    'admin/edit.js',
    'admin/style.css',
    'rotation/',
    'rotation/eververse.json',
    'rotation/index.html',
    'rotation/style.css',
    'sw.js',
    'assets/packs/sw-ver.js',
  ]) {
    assert.equal(sw1.dispatchRaw(ORIGIN + '/' + bypass, { mode: 'navigate' }).responded, null, `${bypass} 必须严格透传`)
  }
  assert.equal(sw1.dispatchRaw(ORIGIN + '/assets/app.js', { method: 'POST' }).responded, null, '非 GET 请求必须透传')
  assert.equal(sw1.dispatchRaw('https://other.example/assets/app.js').responded, null, '跨域请求必须透传')

  env.setFailCacheOpen(true)
  const quotaJs = await sw1.fetchSw('assets/app.js')
  assert.equal(await quotaJs.res.text(), 'console.log("app-v1")', 'caches.open 失败时 JS 应降级直连')
  const quotaHtml = await sw1.fetchSw('builds/view/index.html?id=s29/z', { mode: 'navigate' })
  assert.equal(await quotaHtml.res.text(), '<html>builds/view/index.html-v2</html>', 'caches.open 失败时 HTML 应降级直连')
  env.setFailCacheOpen(false)

  await makeCache('starside-shell-v1').put(
    ORIGIN + '/index.html?__ssv=' + VER2,
    new FakeResponse('<html>home-new-ver</html>')
  )
  const sw2 = env.mount({ packVer: VER2, fetchImpl: fakeNet })
  await sw2.runActivate()
  assert.equal(store.has('starside-shell-v1'), true, 'activate 后应保留 starside-shell-v1 桶')
  assert.equal(shellBucket.has(ORIGIN + '/assets/site.css?__ssv=2222bbbb'), true, '跨版本未变更的 CSS 应保留')
  assert.equal(shellBucket.has(ORIGIN + '/assets/app.js?__ssv=1111aaaa'), false, '版本变更的旧 JS 应被 activate 驱逐')
  assert.equal(shellBucket.has(ORIGIN + '/assets/removed.js?__ssv=9999dddd'), false, '清单中已删除的 JS 应被 activate 驱逐')
  assert.equal(shellBucket.has(ORIGIN + '/index.html?__ssv=' + VER1), false, '旧 PACK_VER 的 HTML 应被 activate 驱逐')
  assert.equal(shellBucket.has(canonicalDocKey), false, '旧 PACK_VER 的资料页 HTML 应被 activate 驱逐')
  assert.equal(shellBucket.has(ORIGIN + '/builds/view/index.html?__ssv=' + VER1), false, '旧 PACK_VER 的详情页 HTML 应被 activate 驱逐')
  assert.equal(shellBucket.has(ORIGIN + '/index.html?__ssv=' + VER2), true, '当前 PACK_VER 的 HTML 应保留')
})

test('service worker prevents HTML/CSS/JS version skew across deploy boundaries (cache miss, SWR hit, strict HTML, multi-tab isolation, probe failure)', async () => {
  const VER1 = 'f62218acc7'
  const VER2 = 'cbaa649769'
  const manifest1 = {
    ver: VER1,
    packs: {},
    dirs: {},
    a: {},
    m: {},
    s: {
      'assets/home.css': '0e667c68',
      'assets/app.js': '1111aaaa',
    },
  }

  function makeScenario() {
    const env = createSwEnv()
    const { origin: ORIGIN, store, FakeResponse, makeCache } = env
    const netLog = []
    const server = {
      packVer: VER1,
      verStatus: 200,
      offlineHtml: false,
      homeHtml: '<html>home-v1</html>',
      weaponsHtml: '<html>weapons-v1</html>',
      homeCss: '.old-home{}',
      appJs: '/*app-v1*/',
    }
    async function fakeNet(req, init) {
      const url = typeof req === 'string' ? req : req.url
      netLog.push({ url, init })
      const u = new URL(url)
      const rel = u.pathname.replace(/^\//, '')
      if (rel === 'assets/packs/sw-ver.js') {
        if (server.verStatus !== 200) return new FakeResponse('err', { status: server.verStatus })
        return new FakeResponse(`self.SS_PACK_VER="${server.packVer}";`)
      }
      if (rel === 'assets/packs/index.json.gz') {
        return new FakeResponse(JSON.stringify(manifest1))
      }
      if (rel === '' || rel === 'index.html') {
        if (server.offlineHtml) throw new Error('offline')
        return new FakeResponse(server.homeHtml)
      }
      if (rel === 'weapons/index.html') {
        if (server.offlineHtml) throw new Error('offline')
        return new FakeResponse(server.weaponsHtml)
      }
      if (rel === 'assets/home.css') {
        return new FakeResponse(server.homeCss, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=600' } })
      }
      if (rel === 'assets/app.js') {
        return new FakeResponse(server.appJs, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=600' } })
      }
      return new FakeResponse('not found', { status: 404 })
    }
    const sw = env.mount({ packVer: VER1, fetchImpl: fakeNet })
    return { env, ORIGIN, store, FakeResponse, makeCache, netLog, server, sw }
  }

  // Case 1: Cache-miss skew (old home.css cached in starside-shell-v1, index.html?__ssv=VER1 absent)
  {
    const { ORIGIN, store, FakeResponse, makeCache, netLog, server, sw } = makeScenario()
    await sw.runInstall()
    await makeCache('starside-shell-v1').put(
      ORIGIN + '/assets/home.css?__ssv=0e667c68',
      new FakeResponse('.old-home{}')
    )
    server.packVer = VER2
    server.homeHtml = '<html>home-v2</html>'
    server.homeCss = '.arm-stage{}'

    netLog.length = 0
    const nav = await sw.fetchSw('', { mode: 'navigate', resultingClientId: 'tab-miss' })
    assert.equal(await nav.res.text(), '<html>home-v2</html>')
    await nav.waitBg()
    assert.equal(sw.state.updateCalls, 1, '检测到远端新 PACK_VER 后应主动触发 registration.update()')
    assert.equal(
      store.get('starside-shell-v1').has(ORIGIN + '/index.html?__ssv=' + VER1),
      false,
      '远端新版 HTML 不得写入旧 PACK_VER 缓存槽'
    )

    netLog.length = 0
    const css = await sw.fetchSw('assets/home.css', { clientId: 'tab-miss' })
    assert.equal(await css.res.text(), '.arm-stage{}', '下发新版 HTML 的文档必须拿到配套新版 home.css')
    assert.equal(css.res.headers.get('cache-control'), 'no-cache', 'serveShellAsset 必须剥离 max-age 防止 Blink MemoryCache 绕过 SW')
    await css.waitBg()
    assert.ok(
      netLog.some((x) => x.url === ORIGIN + '/assets/home.css?v=' + VER2 && x.init && x.init.cache === 'no-cache'),
      '偏斜客户端的 CSS 应带新版本号 ?v=<VER2> + no-cache 回源穿透'
    )
  }

  // Case 2: SWR hit skew + multi-tab isolation + offline fallback coherence
  {
    const { ORIGIN, FakeResponse, makeCache, server, sw } = makeScenario()
    await sw.runInstall()
    const shellCache = makeCache('starside-shell-v1')
    await shellCache.put(ORIGIN + '/index.html?__ssv=' + VER1, new FakeResponse('<html>home-v1</html>'))
    await shellCache.put(ORIGIN + '/assets/home.css?__ssv=0e667c68', new FakeResponse('.old-home{}'))
    await shellCache.put(ORIGIN + '/assets/app.js?__ssv=1111aaaa', new FakeResponse('/*app-v1*/'))

    server.packVer = VER2
    server.homeHtml = '<html>home-v2</html>'
    server.homeCss = '.arm-stage{}'
    server.appJs = '/*app-v2*/'

    const tab1Nav = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 'tab-1' })
    assert.equal(await tab1Nav.res.text(), '<html>home-v1</html>', 'SWR 首访返回旧版 HTML')
    await tab1Nav.waitBg()
    assert.equal(sw.state.updateCalls, 1, 'SWR 后台发现新版本应触发 registration.update()')
    const stillV1 = await shellCache.match(ORIGIN + '/index.html?__ssv=' + VER1)
    assert.equal(await stillV1.text(), '<html>home-v1</html>', 'SWR 后台发现新版本时不得用新版 HTML 覆写旧缓存槽')

    const tab1Css = await sw.fetchSw('assets/home.css', { clientId: 'tab-1' })
    assert.equal(await tab1Css.res.text(), '.old-home{}', '拿到 v1 HTML 的 Tab 1 必须继续拿到一致的 v1 CSS')
    assert.equal(tab1Css.res.headers.get('cache-control'), 'no-cache', 'Cache-First 命中也必须输出 Cache-Control: no-cache 防止 MemoryCache 绕过 SW')
    const tab1Js = await sw.fetchSw('assets/app.js', { clientId: 'tab-1' })
    assert.equal(await tab1Js.res.text(), '/*app-v1*/', '拿到 v1 HTML 的 Tab 1 必须继续拿到一致的 v1 JS')

    const tab2Nav = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 'tab-2' })
    assert.equal(await tab2Nav.res.text(), '<html>home-v2</html>', '新 SW 尚未激活前的二次导航应直接下发新版 HTML')
    await tab2Nav.waitBg()
    const tab2Css = await sw.fetchSw('assets/home.css', { clientId: 'tab-2' })
    assert.equal(await tab2Css.res.text(), '.arm-stage{}', 'Tab 2 应拿到与新版 HTML 配套的新版 CSS')
    assert.equal(
      await (await sw.fetchSw('assets/home.css', { clientId: 'tab-1' })).res.text(),
      '.old-home{}',
      'Tab 2 升级不得反向污染仍在运行 v1 DOM 的 Tab 1'
    )

    server.offlineHtml = true
    const tab3Nav = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 'tab-3' })
    assert.equal(await tab3Nav.res.text(), '<html>home-v1</html>', '断网时应回退到旧版缓存 HTML')
    await tab3Nav.waitBg()
    const tab3Css = await sw.fetchSw('assets/home.css', { clientId: 'tab-3' })
    assert.equal(await tab3Css.res.text(), '.old-home{}', '离线回退到 v1 HTML 的 Tab 3 应匹配 v1 CSS')
  }

  // Case 3: STRICT_HTML (weapons/) first-visit skew
  {
    const { ORIGIN, store, FakeResponse, makeCache, server, sw } = makeScenario()
    await sw.runInstall()
    await makeCache('starside-shell-v1').put(
      ORIGIN + '/assets/app.js?__ssv=1111aaaa',
      new FakeResponse('/*app-v1*/')
    )
    server.packVer = VER2
    server.weaponsHtml = '<html>weapons-v2</html>'
    server.appJs = '/*app-v2*/'

    const wpnNav = await sw.fetchSw('weapons/index.html', { mode: 'navigate', resultingClientId: 'tab-wpn' })
    assert.equal(await wpnNav.res.text(), '<html>weapons-v2</html>')
    await wpnNav.waitBg()
    assert.equal(store.get('starside-shell-v1').has(ORIGIN + '/weapons/index.html?__ssv=' + VER1), false)
    const wpnJs = await sw.fetchSw('assets/app.js', { clientId: 'tab-wpn' })
    assert.equal(await wpnJs.res.text(), '/*app-v2*/', 'STRICT_HTML 跨版首访不得混配旧 JS')
  }

  // Case 4: sw-ver.js probe failure fails safe (no cache write, bypass stale shell assets)
  {
    const { ORIGIN, store, FakeResponse, makeCache, server, sw } = makeScenario()
    await sw.runInstall()
    await makeCache('starside-shell-v1').put(
      ORIGIN + '/assets/home.css?__ssv=0e667c68',
      new FakeResponse('.old-home{}')
    )
    server.verStatus = 503
    server.homeHtml = '<html>home-v2</html>'
    server.homeCss = '.arm-stage{}'

    const nav = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 'tab-err' })
    assert.equal(await nav.res.text(), '<html>home-v2</html>')
    await nav.waitBg()
    assert.equal(store.get('starside-shell-v1').has(ORIGIN + '/index.html?__ssv=' + VER1), false)
    const css = await sw.fetchSw('assets/home.css', { clientId: 'tab-err' })
    assert.equal(await css.res.text(), '.arm-stage{}', 'sw-ver.js 探测失败时应保守回源，避免旧 CSS 破坏新版 HTML')
  }
})

test('weapons boot_script fails loud without DecompressionStream and avoids null-fetch', () => {
  const html = fs.readFileSync(path.join(site, 'weapons/index.html'), 'utf8')
  const m = html.match(/<script>\(function\(\)\{var V="[^"]+",C="starside-wpn-v1"[\s\S]*?<\/script>/)
  assert.ok(m, 'weapons/index.html 缺少 boot_script')
  const js = m[0].replace(/^<script>|<\/script>$/g, '')
  const findEl = { innerHTML: '' }
  const ctx = {
    location: { hostname: 'starside.work', protocol: 'https:', href: 'https://starside.work/weapons/index.html', search: '' },
    window: null,
    document: {
      head: { appendChild() {} },
      createElement() { return {} },
      getElementById(id) { return id === 'find' ? findEl : null },
    },
    URL, URLSearchParams, Promise, Uint8Array, DataView, TextDecoder, JSON, Error, setTimeout,
    console: { error() {} },
    fetch() { throw new Error('must not fetch without DecompressionStream') },
  }
  ctx.window = ctx
  vm.runInNewContext(js, ctx)
  assert.match(findEl.innerHTML, /武器数据载入失败/, '缺少 DecompressionStream 时应直接提示载入失败')
})

test('builds/card.js renders real catalog.json.gz into solo and set index grids with drop targets', () => {
  const cat = readGz('builds/catalog.json.gz')
  const cardCtx = { window: {} }
  vm.createContext(cardCtx)
  vm.runInContext(fs.readFileSync(path.join(site, 'builds/card.js'), 'utf8'), cardCtx)
  const { renderIndexHtml } = cardCtx.window.starsideCard

  const soloCount = cat.builds.filter((b) => !b.set).length
  const setCount = cat.builds.filter((b) => b.set > 0).length
  assert.ok(soloCount > 100 && setCount > 50, `配装数量异常：solo=${soloCount}, set=${setCount}`)

  const soloHtml = renderIndexHtml(cat, { sets: false, up: 1 })
  const setHtml = renderIndexHtml(cat, { sets: true, up: 2 })
  assert.equal((soloHtml.match(/<li class="b-/g) || []).length, soloCount, '单套渲染卡片数与 catalog 不一致')
  assert.equal((setHtml.match(/<li class="b-/g) || []).length, setCount, '合集渲染卡片数与 catalog 不一致')
  assert.match(soloHtml, /data-like="s29_/, '单套卡缺少 s29_<slug> 点赞锚点')
  assert.match(setHtml, /<span class="n-sets">\d+ 套<\/span>/, '合集卡缺少套数角标')
  assert.match(setHtml, /<div class="set-stages">/, '合集卡缺少阶段时间轴')

  const indexPage = fs.readFileSync(path.join(site, 'builds/index.html'), 'utf8')
  const spec = indexPage.match(/data-facets="([^"]+)"/)[1]
  for (const part of spec.split(';')) {
    const key = part.split('=')[1].split(':')[0]
    const attr = 'data-' + key.replace(/([A-Z])/g, '-$1').toLowerCase()
    assert.ok(soloHtml.includes(attr + '="'), `card.js 渲染结果缺少筛选属性 ${attr}`)
  }
})

test('exotic-armor sp-row exposes individual spirit names for pinyin matching (ckzl -> 刺客之灵)', () => {
  const engine = require(path.join(site, 'assets/engine.js'))
  const pack = readGz('assets/rec/exotic-armor.json.gz')
  const page = pack.pages['exotic-armor']
  const spRows = []
  for (const sec of page.secs || []) {
    for (const grp of sec.groups || []) {
      for (const item of grp.items || []) {
        if (item.kind === 'sp-row') spRows.push(item)
      }
    }
  }
  assert.ok(spRows.length > 0, 'exotic-armor 应包含 sp-row 条目')

  const py = loadPinyin()
  assert.ok(py && typeof py.hit === 'function', 'pinyin-match.js 应通过 starsidePyInit 初始化 starsidePy')

  let ckzlHits = 0
  for (const row of spRows) {
    const names = engine.itemNames(row)
    assert.ok(names.length >= 1, 'sp-row 应拆出独立技能名数组')
    if (names.some((nm) => py.hit(nm, ['ckzl']))) ckzlHits++
  }
  assert.ok(ckzlHits > 0, 'sp-row 拆分后的独立名应能被拼音 ckzl 命中「刺客之灵」')
})

test('raid/dungeon search aliases expand cleanly in pinyin-match, home.js, and app.js without short-token false positives', () => {
  const dict = readGz('assets/pinyin-dict.json.gz')
  assert.ok(dict.a && typeof dict.a === 'object', 'pinyin-dict.json.gz 应包含副本别名表 a')
  const py = loadPinyin(dict)

  for (const [alias, want, msg] of [
    ['地窖', ['深岩墓室']], ['dsc', ['深岩墓室']], ['深坑', ['异端深渊']], ['poh', ['异端深渊']],
    ['kf', ['国王的陨落']], ['vog', ['玻璃拱顶']], ['se', ['救赎的边缘']], ['duali', ['二象性']],
    ['e', [], '单字母不应误触发短英文缩写别名'],
    ['s', [], '单字母 s 不应误触发 se/st/sd'],
    ['地', [], '单汉字不应误触发中文别名'],
    ['dss', [], '已移除的 dss 不应再命中'],
    ['瓜园', [], '已移除的瓜园不应再命中'],
  ]) assert.deepEqual(Array.from(py.expand(alias)), want, msg || alias)

  const { run } = loadHomeSearch({ starsidePy: py })
  const dscHits = run('地窖', 'name')
  assert.ok(dscHits.some((r) => !r.n && r.u === 'raid-guides/deep-stone-crypt/index.html'), '首页搜「地窖」应命中深岩墓室整页')
  assert.ok(dscHits.some((r) => r.n === '深岩墓室' && r.u === 'boss-hp/index.html'), '首页搜「地窖」应命中首领生命值中的深岩墓室条目')

  const pohHits = run('深坑', 'name')
  assert.ok(pohHits.some((r) => !r.n && r.u === 'raid-guides/pit-of-heresy/index.html'), '首页搜「深坑」应命中异端深渊整页')

  const kfHits = run('kf', 'name')
  assert.ok(kfHits.some((r) => !r.n && r.u === 'raid-guides/kings-fall/index.html'), '首页搜 kf 应命中国王的陨落整页')

  const t = toolbar({
    cards: [
      { scene: '突袭', cls: '猎人', tier: 'meta', branch: '棱镜', tag: '输出', q: '深岩墓室' },
      { scene: '地牢', cls: '术士', tier: '强力', branch: '烈日', tag: '机制', q: '异端深渊' },
    ],
  })
  t.sandbox.window.starsidePy = py
  assert.equal(t.sandbox.window.starsideFilter('地窖'), 1, '资料页工具条搜「地窖」应命中深岩墓室条目')
  assert.equal(t.sandbox.window.starsideFilter('深坑'), 1, '资料页工具条搜「深坑」应命中异端深渊条目')
  assert.equal(t.sandbox.window.starsideFilter('dsc'), 1, '资料页工具条搜 dsc 应命中深岩墓室条目')
})

test('engine.js inline() blocks unsafe URLs and HTML-entity schemes while escaping safe href attributes', () => {
  const engine = require(path.join(site, 'assets/engine.js'))
  for (const bad of [
    '[点我](javascript:alert`1`)',
    '[点我](javascript&#58;alert`1`)',
    '[点我](javascript&colon;alert`1`)',
    '[点我](data&#58;text/html,x)',
    '[点我](x" onmouseover="alert`1`)',
    '[点我](//evil.example/x)',
    '[点我](java\tscript:alert`1`)',
  ]) {
    const html = engine.inline(bad, true)
    assert.equal(html, '点我', `危险链接应退化为纯文本：${bad}`)
    assert.doesNotMatch(html, /<a\b|href=|onmouseover=/i)
  }
  assert.doesNotMatch(engine.inline('[点我](javascript:alert(1))', true), /<a\b|href=/i)
  assert.equal(
    engine.inline('[武器库](../weapons/index.html?q=a&b=1)', true),
    '<a href="../weapons/index.html?q=a&amp;b=1">武器库</a>'
  )
  assert.equal(
    engine.inline('[锚点](#sec-1)', true),
    '<a href="#sec-1">锚点</a>'
  )
  assert.equal(
    engine.inline('[外链](https://starside.work/a?x=1&y=2)', true),
    '<a href="https://starside.work/a?x=1&amp;y=2" target="_blank" rel="noopener">外链</a>'
  )
  assert.equal(
    engine.inline('[邮件](mailto:test@example.com)', true),
    '<a href="mailto:test@example.com">邮件</a>'
  )
  assert.equal(
    engine.inline('[click](https://example.com/{void|x})', true),
    '<a href="https://example.com/{void|x}" target="_blank" rel="noopener">click</a>',
    '链接 href 内的花括号着色语法不得被展开破坏属性边界'
  )
  assert.equal(
    engine.inline('[**{el-solar|烈日}**与~~旧~~](https://example.com/*a*~~b~~{el-arc|c})', true),
    '<a href="https://example.com/*a*~~b~~{el-arc|c}" target="_blank" rel="noopener"><strong><span class="el-solar">烈日</span></strong>与<s>旧</s></a>',
    '链接标签内仍应正常渲染粗体、删除线与着色，同时保护 href 不被后续格式化污染'
  )
})

test('service worker retries update after cooldown, refreshes remoteNewVer after TTL, and handles short decodeGz buffers', async () => {
  let now = 1_700_000_000_000
  const FakeDate = Object.assign(function (...a) { return new Date(...(a.length ? a : [now])) }, {
    now: () => now,
  })
  const VER1 = 'aaaa111100'
  const VER2 = 'bbbb222200'
  const VER3 = 'cccc333300'
  const env = createSwEnv()
  const { FakeResponse } = env
  let remoteVer = VER2
  let verProbes = 0
  const sw = env.mount({
    packVer: VER1,
    Date: FakeDate,
    exposeInternals: true,
    async fetchImpl(req) {
      const url = typeof req === 'string' ? req : req.url
      const rel = new URL(url).pathname.replace(/^\//, '')
      if (rel === 'assets/packs/sw-ver.js') {
        verProbes += 1
        return new FakeResponse(`self.SS_PACK_VER="${remoteVer}";`)
      }
      if (rel === 'assets/packs/index.json.gz') {
        return new FakeResponse(JSON.stringify({ ver: VER1, packs: {}, dirs: {}, a: {}, m: {}, s: {} }))
      }
      return new FakeResponse('<html>ok</html>')
    },
  })

  assert.equal(await sw.sw.decodeGz(new ArrayBuffer(0)), '', '0 字节缓冲区不应抛 RangeError')
  assert.equal(await sw.sw.decodeGz(Uint8Array.from([65]).buffer), 'A', '1 字节缓冲区不应抛 RangeError')

  const nav1 = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 't1' })
  await nav1.waitBg()
  assert.equal(sw.state.updateCalls, 1)
  assert.equal(verProbes, 1)

  now += 5000
  const nav2 = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 't2' })
  await nav2.waitBg()
  assert.equal(sw.state.updateCalls, 1, '冷却期内不应重复触发 registration.update()')
  assert.equal(verProbes, 1, 'TTL 内应复用 remoteNewVer')

  now += 35000
  const nav3 = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 't3' })
  await nav3.waitBg()
  assert.equal(sw.state.updateCalls, 2, '超过冷却期后应允许重试 registration.update()')
  assert.equal(verProbes, 1, '60 秒 TTL 内仍不重复探测 sw-ver.js')

  remoteVer = VER3
  now += 30000
  const nav4 = await sw.fetchSw('index.html', { mode: 'navigate', resultingClientId: 't4' })
  await nav4.waitBg()
  assert.equal(verProbes, 2, '超过 60 秒 TTL 后应重新探测 sw-ver.js')
  assert.equal(sw.state.updateCalls, 3, '再次过冷却期后应再次尝试更新')
})

test('spark.js dropRects invalidates cached svgRect on parsed rows after scroll/resize', () => {
  const src = fs.readFileSync(path.join(site, 'assets/spark.js'), 'utf8')
    .replace(/^\s*export default function init/, 'function init')
  let rectCalls = 0
  const winListeners = {}
  const tableListeners = {}
  const mkAttrEl = () => ({
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v) },
    removeAttribute(k) { delete this.attrs[k] },
  })
  const curEl = mkAttrEl()
  const focusEl = mkAttrEl()
  const svgEl = {
    querySelector: (sel) => (sel === '.spk-cur' ? curEl : sel === '.spk-focus' ? focusEl : null),
    getBoundingClientRect() { rectCalls += 1; return { left: 10, width: 86, top: 0, bottom: 26 } },
  }
  const td0 = {
    textContent: '100',
    dataset: {},
    children: [],
    appendChild(child) { this.children.push(child); return child },
    getBoundingClientRect() { return { left: 10, width: 86, top: 0, bottom: 26 } },
    closest: (s) => (s === 'td' ? td0 : null),
  }
  const td1 = { textContent: '120', dataset: {} }
  const tr = { children: [td0, td1] }
  const heads = [
    { textContent: '10s', setAttribute() {} },
    { textContent: '20s', setAttribute() {} },
  ]
  const table = {
    querySelectorAll: (s) => (s === 'tbody tr' ? [tr] : []),
    addEventListener(ev, fn) { (tableListeners[ev] = tableListeners[ev] || []).push(fn) },
    setAttribute() {},
  }
  const rafQueue = []
  const flushRaf = () => { while (rafQueue.length) rafQueue.shift()() }
  const sandbox = {
    window: {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener(ev, fn) { (winListeners[ev] = winListeners[ev] || []).push(fn) },
    },
    document: {
      querySelector: (s) => (s === '.gen' ? table : null),
      createElement(tag) {
        const el = {
          tagName: tag.toUpperCase(),
          className: '',
          hidden: false,
          children: [],
          style: {},
          offsetWidth: 60,
          offsetHeight: 30,
          setAttribute() {},
          get firstChild() { return svgEl },
        }
        return el
      },
      body: { appendChild() {} },
    },
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length },
    cancelAnimationFrame() { rafQueue.length = 0 },
    Map, Math, Number, parseFloat, isNaN, Infinity, String,
  }
  vm.createContext(sandbox)
  vm.runInContext(src + '\nthis.init = init;', sandbox)
  sandbox.init(heads, [0, 1])

  tableListeners.pointermove[0]({ target: td0, clientX: 20 })
  flushRaf()
  assert.equal(rectCalls, 1)
  tableListeners.pointermove[0]({ target: td0, clientX: 60 })
  flushRaf()
  assert.equal(rectCalls, 1, '未滚动或缩放时应复用 svgRect 缓存')
  winListeners.resize[0]()
  tableListeners.pointermove[0]({ target: td0, clientX: 40 })
  flushRaf()
  assert.equal(rectCalls, 2, 'resize 调用 dropRects 后必须重新测量 parsed 行上的 svgRect')
  winListeners.scroll[0]()
  tableListeners.pointermove[0]({ target: td0, clientX: 50 })
  flushRaf()
  assert.equal(rectCalls, 3, 'scroll 调用 dropRects 后必须重新测量 parsed 行上的 svgRect')
})

test('sky-page resizes the starfield after a non-bubbling recpack event on document', () => {
  const El = domStub()
  const canvas = Object.assign(new El('canvas'), {
    clientWidth: 320, clientHeight: 200,
    getContext: () => ({ setTransform() {} }),
  })
  const header = new El('header')
  header.offsetHeight = 40
  const title = { textContent: '配装', getBoundingClientRect: () => ({ bottom: 120 }) }
  const page = Object.assign(new El('div'), { querySelector: () => title })
  const main = Object.assign(new El('main'), { getBoundingClientRect: () => ({ right: 300 }) })
  const document = Object.assign(new EventTarget(), {
    body: { prepend() {} },
    fonts: { ready: new Promise(() => {}) },
    createElement: () => canvas,
    createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ right: 200 }) }),
    querySelector: (s) => ({ '.site-head': header, '.page-head': page, main }[s]),
    querySelectorAll: () => [],
  })
  const window = new EventTarget()
  const core = fs.readFileSync(path.join(site, 'assets/sky-core.js'), 'utf8').replace(/^export /gm, '')
  const sky = fs.readFileSync(path.join(site, 'assets/sky-page.js'), 'utf8').replace(/^import .*;/m, '')
  vm.runInNewContext(core + '\n' + sky, {
    document, window, addEventListener: window.addEventListener.bind(window),
    performance, devicePixelRatio: 2, scrollX: 0, scrollY: 0,
    getComputedStyle: () => ({ getPropertyValue: () => '#ffffff' }),
    matchMedia: () => ({ matches: true }),
    ResizeObserver: class { observe() {} },
    requestAnimationFrame: () => 1,
    setTimeout(fn) { fn() }, clearTimeout() {},
  })
  assert.equal(canvas.width, 640)
  canvas.clientWidth = 460
  document.dispatchEvent(new Event('starside:recpack'))
  assert.equal(canvas.width, 920)
})

test('image studio closes only on uninterrupted backdrop presses released outside the dialog', () => {
  const El = domStub()
  const stage = new El('div')
  stage.querySelector = () => new El('img')
  const dialogSrc = fs.readFileSync(path.join(site, 'assets/dialog.js'), 'utf8').replace(/^export /gm, '')
  const dialog = Object.assign(new EventTarget(), {
    setAttribute() {},
    hasAttribute: () => false,
    querySelector: (s) => s === '.ss-studio-stage' ? stage : new El(),
    getBoundingClientRect: () => ({ left: 50, right: 350, top: 50, bottom: 250 }),
    showModal() { this.open = true },
    close() { this.open = false; this.dispatchEvent(new Event('close')) },
  })
  const ctx = {
    window: new EventTarget(), clearTimeout,
    HTMLDialogElement: function HTMLDialogElement() {},
    document: {
      head: new El('head'), body: new El('body'),
      getElementById: () => null,
      createElement: (tag) => tag === 'dialog' ? dialog : new El(tag),
    },
  }
  const studio = fs.readFileSync(path.join(site, 'assets/img-studio.js'), 'utf8')
    .replace(/^import\s+.*?;$/gm, '')
    .replace(/^export /gm, '')
  vm.runInNewContext(dialogSrc + '\n' + studio, ctx)
  const dlg = ctx.open({ title: '测试预览' })
  const fire = (type, x) => dlg.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: 100, button: 0 }))
  const release = (x) => { fire('pointerup', x); fire('click', x) }
  fire('pointerdown', 100)
  release(10)
  assert.equal(dlg.open, true, '在对话框内按下，拖到遮罩上松开不关闭')
  fire('pointerdown', 10)
  release(100)
  assert.equal(dlg.open, true, '从遮罩拖到对话框内不关闭')
  fire('pointerdown', 10)
  fire('pointercancel', 10)
  fire('click', 10)
  assert.equal(dlg.open, true, '取消的按压不能触发关闭')
  fire('pointerdown', 10)
  release(10)
  assert.equal(dlg.open, false)
})

function xurPage() {
  const El = domStub()
  const head = new El('head')
  head.removeChild = function (el) {
    this.children.splice(this.children.indexOf(el), 1)
    el.parentNode = null
  }
  const content = new El('div')
  let host
  Object.defineProperty(content, 'innerHTML', {
    set(html) {
      host = html.includes('id="xur-armor-calc"') ? new El('div') : null
      if (!host) return
      Object.defineProperty(host, 'innerHTML', {
        get() { return this.html },
        set(markup) {
          this.html = markup
          this.children = []
          if (markup.includes('data-xur-retry')) {
            const btn = this.appendChild(new El('button'))
            btn.dataset.xurRetry = ''
            btn.addEventListener = (event, fn) => { btn[event] = fn }
          }
        },
      })
    },
  })
  let send
  const inventory = new Promise((resolve) => { send = resolve })
  const ctx = {
    location: { hash: '#xur' },
    addEventListener() {}, setInterval() {},
    document: {
      head, body: new El('body'), readyState: 'complete',
      createElement: (tag) => new El(tag),
      getElementById: (id) => ({ 'xur-content': content, 'xur-armor-calc': host }[id]),
      querySelector: (sel) => head.querySelector(sel),
      querySelectorAll: () => [],
    },
    async fetch(url) {
      return { ok: true, json: () => url.includes('xur.json') ? inventory : { items: [{}] } }
    },
  }
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'eververse/app.js'), 'utf8'), ctx)
  const asset = (tag) => head.children.find((el) => el.tagName === tag)
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  return {
    get host() { return host },
    async stock() {
      send({ items: [{ group: '异域护甲', cls: '泰坦', name: '陨星胸甲' }] })
      await settle()
    },
    async finish(tag, failed = false) {
      const el = asset(tag)
      assert.ok(el, '缺少资源请求：' + tag)
      if (failed) {
        el.onerror()
        assert.ok(!head.children.includes(el), '失败资源应移除，允许重新加载')
      } else {
        if (tag === 'SCRIPT') vm.runInContext(fs.readFileSync(path.join(site, 'assets/armor-rng.js'), 'utf8'), ctx)
        el.onload()
      }
      await settle()
    },
    retry() {
      const button = host.querySelector('[data-xur-retry]')
      assert.ok(button && !button.disabled, '失败后应提供可用的重试按钮')
      button.click()
    },
  }
}

test('Xur calculator recovers when CSS fails after the script and inventory have arrived', async () => {
  const page = xurPage()
  await page.finish('SCRIPT')
  await page.stock()
  const beforeStyle = page.host.innerHTML
  await page.finish('LINK', true)
  page.retry()
  await page.finish('LINK')
  assert.match(page.host.innerHTML, /泰坦 · 陨星胸甲/)
  assert.doesNotMatch(beforeStyle || '', /陨星胸甲/, '样式未就绪前不应挂载')
  assert.equal(page.host.querySelector('[data-xur-retry]'), null)
})

test('Xur calculator keeps pending CSS on script retry and waits for both resources', async () => {
  const page = xurPage()
  await page.finish('SCRIPT', true)
  await page.stock()
  page.retry()
  await page.finish('SCRIPT')
  assert.doesNotMatch(page.host.innerHTML, /陨星胸甲/)
  await page.finish('LINK')
  assert.match(page.host.innerHTML, /泰坦 · 陨星胸甲/)
})

test('Xur calculator shows retry instead of mounting when inventory arrives after CSS failure', async () => {
  const page = xurPage()
  await page.finish('LINK', true)
  await page.finish('SCRIPT')
  await page.stock()
  page.retry()
  await page.finish('LINK')
  assert.match(page.host.innerHTML, /泰坦 · 陨星胸甲/)
})

test('generated FARM_FACETS weapon pages declare ordered wpn-boot icons covering every RecPack elem and champ value', () => {
  const pages = [
    'exotic-weapon', 'exotic-weapons',
    'legendary-primary', 'legendary-special', 'legendary-heavy',
    'shopping-primary', 'shopping-special', 'shopping-heavy', 'shopping-other',
  ]
  const mf = readGz('assets/packs/index.json.gz')
  const bootStems = new Set(mf.a['wpn-boot'] || [])
  const decodeAttr = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  const collectVals = (node, key, out) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) { for (const x of node) collectVals(x, key, out); return }
    if (node.attrs && Array.isArray(node.attrs[key])) {
      for (const v of node.attrs[key]) if (v) out.add(String(v))
    }
    for (const v of Object.values(node)) collectVals(v, key, out)
  }
  for (const slug of pages) {
    const html = fs.readFileSync(path.join(site, slug, 'index.html'), 'utf8')
    const rec = readGz(`assets/rec/${slug}.json.gz`)
    for (const [label, key] of [['元素', 'elem'], ['勇士', 'champ']]) {
      const m = new RegExp(`<nav class="facet-bar" data-facet="${label}"([^>]*)>`).exec(html)
      assert.ok(m, `${slug} 缺少 ${label} facet-bar`)
      const attrs = m[1]
      const ordM = /data-order="([^"]+)"/.exec(attrs)
      const icoM = /data-icons="([^"]+)"/.exec(attrs)
      assert.ok(ordM && icoM, `${slug} ${label} 缺少 data-order 或 data-icons`)
      const order = ordM[1].split(',')
      const icons = JSON.parse(decodeAttr(icoM[1]))
      const actual = new Set()
      collectVals(rec.pages, key, actual)
      assert.ok(actual.size > 0, `${slug} RecPack 缺少 ${key} 值`)
      for (const v of actual) {
        assert.ok(order.includes(v), `${slug} ${label} data-order 缺少 ${v}`)
        assert.ok(icons[v], `${slug} ${label} data-icons 缺少 ${v}`)
        const srcM = /src="\.\.\/([^"]+)"/.exec(icons[v])
        assert.ok(srcM, `${slug} ${label} ${v} 图标缺少相对路径`)
        assert.ok(fs.existsSync(path.join(site, srcM[1])), `${slug} ${label} ${v} 图标文件不存在：${srcM[1]}`)
        const stemM = /^assets\/icons\/([^.]+)\.webp$/.exec(srcM[1])
        assert.ok(stemM && bootStems.has(stemM[1]), `${slug} ${label} ${v} 图标未打入 wpn-boot 包：${srcM[1]}`)
      }
    }
  }
})

test('service worker serveHashedMp4 falls back cleanly to fetch(request) when caches.open fails', async () => {
  const env = createSwEnv()
  const { origin: ORIGIN, store, FakeResponse } = env
  const mp4Bytes = Buffer.from('0123456789ABCDEF')
  const netCalls = []

  const sw = env.mount({
    packVer: 'aaaa111100',
    async fetchImpl(req) {
      const url = typeof req === 'string' ? req : req.url
      const range = typeof req === 'object' && req.headers ? req.headers.get('range') : null
      netCalls.push({ isReq: typeof req === 'object', url, range })
      if (range === 'bytes=0-3') {
        return new FakeResponse(mp4Bytes.subarray(0, 4), {
          status: 206,
          headers: { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-3/16' },
        })
      }
      return new FakeResponse(mp4Bytes, {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
      })
    },
  })

  env.setFailCacheOpen(true)
  const full = await sw.fetchSw('assets/0123456789.mp4')
  assert.equal(full.res.status, 200)
  assert.deepEqual(Buffer.from(await full.res.arrayBuffer()), mp4Bytes, '无缓存且无 Range 时应直连返回完整 mp4')
  assert.equal(netCalls.length, 1)
  assert.equal(netCalls[0].isReq, true, 'caches.open 失败时应透传原 request 对象')
  assert.equal(netCalls[0].url, ORIGIN + '/assets/0123456789.mp4')
  assert.equal(netCalls[0].range, null)

  const ranged = await sw.fetchSw('assets/0123456789.mp4', { headers: { Range: 'bytes=0-3' } })
  assert.equal(ranged.res.status, 206)
  assert.equal(ranged.res.headers.get('content-range'), 'bytes 0-3/16')
  assert.deepEqual(Buffer.from(await ranged.res.arrayBuffer()), mp4Bytes.subarray(0, 4), '无缓存且带 Range 时应直连透传 Range 头')
  assert.equal(netCalls.length, 2)
  assert.equal(netCalls[1].isReq, true)
  assert.equal(netCalls[1].range, 'bytes=0-3')
  assert.equal(store.has('starside-ico-v1'), false, 'caches.open 失败时不得写入缓存')

  env.setFailCacheOpen(false)
  const cachedFirst = await sw.fetchSw('assets/0123456789.mp4', { headers: { Range: 'bytes=0-3' } })
  assert.equal(cachedFirst.res.status, 206)
  assert.equal(cachedFirst.res.headers.get('content-range'), 'bytes 0-3/16')
  assert.deepEqual(Buffer.from(await cachedFirst.res.arrayBuffer()), mp4Bytes.subarray(0, 4))
  assert.equal(netCalls.length, 3)
  assert.equal(netCalls[2].isReq, false, '缓存可用时应拉取整文件 URL 写入缓存再本地切片')

  const cachedSecond = await sw.fetchSw('assets/0123456789.mp4', { headers: { Range: 'bytes=4-7' } })
  assert.equal(cachedSecond.res.status, 206)
  assert.equal(cachedSecond.res.headers.get('content-range'), 'bytes 4-7/16')
  assert.deepEqual(Buffer.from(await cachedSecond.res.arrayBuffer()), mp4Bytes.subarray(4, 8))
  assert.equal(netCalls.length, 3, '命中 starside-ico-v1 后二次 Range 切片应零网络')
})

test('rota.js latestWeeklySyncMs advances 3 steps on Wednesday BJT and stays monotonically at 02:10 from Thursday through Tuesday', () => {
  let fakeNow = 0
  const FakeDate = Object.assign(
    function (...a) { return new Date(...(a.length ? a : [fakeNow])) },
    { now: () => fakeNow, UTC: Date.UTC }
  )
  const ctx = { Date: FakeDate }
  vm.createContext(ctx)
  vm.runInContext(funcSource('assets/rota.js', 'latestWeeklySyncMs') + '\nthis.latestWeeklySyncMs = latestWeeklySyncMs', ctx)

  const bjt = (y, m, d, h, mi) => Date.UTC(y, m - 1, d, h - 8, mi, 0)
  const evalAt = ([y, m, d, h, mi]) => {
    fakeNow = bjt(y, m, d, h, mi)
    return ctx.latestWeeklySyncMs()
  }

  const prevWed0210 = bjt(2026, 6, 3, 2, 10)
  const wed0103 = bjt(2026, 6, 10, 1, 3)
  const wed0110 = bjt(2026, 6, 10, 1, 10)
  const wed0210 = bjt(2026, 6, 10, 2, 10)
  const nextWed0103 = bjt(2026, 6, 17, 1, 3)

  const cases = [
    { at: [2026, 6, 10, 1, 3], expected: prevWed0210, msg: '周三 01:03 BJT 尚未触发首次同步，应停在上周三 02:10' },
    { at: [2026, 6, 10, 1, 4], expected: wed0103, msg: '周三 01:04 BJT 应进入第 1 档 01:03' },
    { at: [2026, 6, 10, 1, 10], expected: wed0103, msg: '周三 01:10 BJT 仍停在第 1 档 01:03' },
    { at: [2026, 6, 10, 1, 11], expected: wed0110, msg: '周三 01:11 BJT 应推进到第 2 档 01:10' },
    { at: [2026, 6, 10, 2, 10], expected: wed0110, msg: '周三 02:10 BJT 仍停在第 2 档 01:10' },
    { at: [2026, 6, 10, 2, 11], expected: wed0210, msg: '周三 02:11 BJT 应推进到第 3 档 02:10' },
    { at: [2026, 6, 10, 23, 59], expected: wed0210, msg: '周三晚间应停在 02:10' },
    { at: [2026, 6, 11, 0, 0], expected: wed0210, msg: '周四 00:00 BJT（daysBack=1）不得回退到 01:03' },
    { at: [2026, 6, 11, 0, 30], expected: wed0210, msg: '周四 00:30 BJT 应保持周三 02:10' },
    { at: [2026, 6, 12, 0, 0], expected: wed0210, msg: '周五 00:00 BJT（daysBack=2）应保持周三 02:10' },
    { at: [2026, 6, 13, 1, 5], expected: wed0210, msg: '周六 01:05 BJT（daysBack=3）应保持周三 02:10' },
    { at: [2026, 6, 14, 1, 20], expected: wed0210, msg: '周日 01:20 BJT（daysBack=4）应保持周三 02:10' },
    { at: [2026, 6, 15, 0, 1], expected: wed0210, msg: '周一 00:01 BJT（daysBack=5）应保持周三 02:10' },
    { at: [2026, 6, 16, 0, 0], expected: wed0210, msg: '周二 00:00 BJT（daysBack=6）应保持周三 02:10' },
    { at: [2026, 6, 16, 23, 59], expected: wed0210, msg: '周二 23:59 BJT（daysBack=6）应保持周三 02:10' },
    { at: [2026, 6, 17, 1, 3], expected: wed0210, msg: '下周三 01:03 BJT 应保持本周三 02:10' },
    { at: [2026, 6, 17, 1, 4], expected: nextWed0103, msg: '下周三 01:04 BJT 应进入新一周第 1 档 01:03' },
  ]

  let prev = -Infinity
  for (const { at, expected, msg } of cases) {
    const got = evalAt(at)
    assert.equal(got, expected, msg)
    assert.ok(got >= prev, `时间戳应单调不减：${at.join('-')} 得到 ${got} < ${prev}`)
    prev = got
  }
})

test('eververse/app.js latestExpectedSyncMs(xur) advances 3 steps on Saturday BJT and stays monotonically at 03:03 from Sunday through Friday', () => {
  let fakeNow = 0
  const FakeDate = Object.assign(
    function (...a) { return new Date(...(a.length ? a : [fakeNow])) },
    { now: () => fakeNow, UTC: Date.UTC }
  )
  const ctx = { Date: FakeDate }
  vm.createContext(ctx)
  vm.runInContext(funcSource('eververse/app.js', 'latestExpectedSyncMs') + '\nthis.latestExpectedSyncMs = latestExpectedSyncMs', ctx)

  const bjt = (y, m, d, h, mi) => Date.UTC(y, m - 1, d, h - 8, mi, 0)
  const evalAt = ([y, m, d, h, mi]) => {
    fakeNow = bjt(y, m, d, h, mi)
    return ctx.latestExpectedSyncMs('xur')
  }

  const prevSat0303 = bjt(2026, 6, 6, 3, 3)
  const sat0103 = bjt(2026, 6, 13, 1, 3)
  const sat0203 = bjt(2026, 6, 13, 2, 3)
  const sat0303 = bjt(2026, 6, 13, 3, 3)
  const nextSat0103 = bjt(2026, 6, 20, 1, 3)

  const cases = [
    { at: [2026, 6, 13, 1, 3], expected: prevSat0303, msg: '周六 01:03 BJT 尚未触发首次同步，应停在上周六 03:03' },
    { at: [2026, 6, 13, 1, 4], expected: sat0103, msg: '周六 01:04 BJT 应进入第 1 档 01:03' },
    { at: [2026, 6, 13, 2, 3], expected: sat0103, msg: '周六 02:03 BJT 仍停在第 1 档 01:03' },
    { at: [2026, 6, 13, 2, 4], expected: sat0203, msg: '周六 02:04 BJT 应推进到第 2 档 02:03' },
    { at: [2026, 6, 13, 3, 3], expected: sat0203, msg: '周六 03:03 BJT 仍停在第 2 档 02:03' },
    { at: [2026, 6, 13, 3, 4], expected: sat0303, msg: '周六 03:04 BJT 应推进到第 3 档 03:03' },
    { at: [2026, 6, 13, 23, 59], expected: sat0303, msg: '周六晚间应停在 03:03' },
    { at: [2026, 6, 14, 0, 0], expected: sat0303, msg: '周日 00:00 BJT（daysBack=1）不得回退到 01:03' },
    { at: [2026, 6, 16, 12, 0], expected: sat0303, msg: '周二 12:00 BJT（daysBack=3）应保持周六 03:03' },
    { at: [2026, 6, 19, 23, 59], expected: sat0303, msg: '周五 23:59 BJT（daysBack=6）应保持周六 03:03' },
    { at: [2026, 6, 20, 1, 3], expected: sat0303, msg: '下周六 01:03 BJT 应保持本周六 03:03' },
    { at: [2026, 6, 20, 1, 4], expected: nextSat0103, msg: '下周六 01:04 BJT 应进入新一周第 1 档 01:03' },
  ]

  let prev = -Infinity
  for (const { at, expected, msg } of cases) {
    const got = evalAt(at)
    assert.equal(got, expected, msg)
    assert.ok(got >= prev, `时间戳应单调不减：${at.join('-')} 得到 ${got} < ${prev}`)
    prev = got
  }
})

test('changelog/app.js mounts cl-ready, wraps post-.act siblings in .cl-txt, filters via .cl-f, clears .is-cur on 0 hits, and updates .is-cur on .cl-m click', () => {
  class Node {
    constructor(tag, cls = '') {
      this.tagName = tag === '#text' ? '#TEXT' : tag.toUpperCase()
      this.className = cls
      this.id = ''
      this.href = ''
      this.type = ''
      this.placeholder = ''
      this.value = ''
      this.hidden = false
      this.children = []
      this.parentNode = null
      this.dataset = {}
      this.attrs = {}
      this.style = {}
      this.listeners = {}
      this._text = ''
      this.scrollCalls = []
      const self = this
      this.classList = {
        _list() { return self.className.split(/\s+/).filter(Boolean) },
        contains(c) { return this._list().includes(c) },
        add(...cs) {
          const list = this._list()
          for (const c of cs) if (c && !list.includes(c)) list.push(c)
          self.className = list.join(' ')
        },
        remove(...cs) {
          self.className = this._list().filter((c) => !cs.includes(c)).join(' ')
        },
        toggle(c, force) {
          const on = force === undefined ? !this.contains(c) : Boolean(force)
          if (on) this.add(c)
          else this.remove(c)
          return on
        },
      }
    }
    get nextSibling() {
      if (!this.parentNode) return null
      const idx = this.parentNode.children.indexOf(this)
      return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null
    }
    get textContent() {
      if (this.tagName === '#TEXT') return this._text
      return this._text + this.children.map((c) => c.textContent).join('')
    }
    set textContent(v) {
      this._text = String(v)
      this.children = []
    }
    appendChild(c) {
      if (c.parentNode) {
        const i = c.parentNode.children.indexOf(c)
        if (i >= 0) c.parentNode.children.splice(i, 1)
      }
      c.parentNode = this
      this.children.push(c)
      return c
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n)
    }
    setAttribute(k, v) { this.attrs[k] = String(v) }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null }
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn) }
    dispatch(ev, payload = {}) {
      for (const fn of this.listeners[ev] || []) fn(payload)
    }
    scrollIntoView(opts) { this.scrollCalls.push(opts) }
    all(out = []) {
      for (const c of this.children) {
        out.push(c)
        c.all(out)
      }
      return out
    }
    matches(sel) {
      if (sel === 'main[data-src="docs/changelog"]') {
        return this.tagName === 'MAIN' && this.attrs['data-src'] === 'docs/changelog'
      }
      const tagCls = /^(\w+)\.([\w-]+)$/.exec(sel)
      if (tagCls) return this.tagName === tagCls[1].toUpperCase() && this.classList.contains(tagCls[2])
      if (sel[0] === '.') return this.classList.contains(sel.slice(1))
      return this.tagName === sel.toUpperCase()
    }
    querySelectorAll(sel) { return this.all().filter((n) => n.matches(sel)) }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  }

  const mkText = (t) => {
    const n = new Node('#text')
    n._text = t
    return n
  }
  const mkItem = (actText, ...rest) => {
    const li = new Node('li')
    const act = new Node('span', 'act')
    act.textContent = actText
    li.appendChild(act)
    for (const r of rest) li.appendChild(typeof r === 'string' ? mkText(r) : r)
    return li
  }
  const mkSection = (id, dateLabel, items) => {
    const sec = new Node('section', 'block')
    sec.id = id
    const h = new Node('h2', 'sect-label')
    h.textContent = dateLabel
    sec.appendChild(h)
    const ul = new Node('ul')
    for (const li of items) ul.appendChild(li)
    sec.appendChild(ul)
    return sec
  }

  const rootDoc = new Node('body')
  const main = new Node('main')
  main.setAttribute('data-src', 'docs/changelog')
  const link = new Node('a')
  link.href = '../emblems/index.html'
  link.textContent = '名片图鉴'
  const liAdd1 = mkItem('新增', ' 上线 ', link, ' 页面')
  const liAdd2 = mkItem('新增', ' 补充军械库筛选')
  const liFix = mkItem('订正', ' 修复 DDC 伤害数值')
  const secMay = mkSection('sec-may', '2026.5.2', [liAdd1, liAdd2])
  const secApr = mkSection('sec-apr', '2026.4.18', [liFix])
  main.append(secMay, secApr)
  rootDoc.appendChild(main)

  const historyCalls = []
  const winListeners = {}
  const timers = new Map()
  let nextTimer = 1
  let ioCb = null
  function MockIntersectionObserver(cb) {
    ioCb = cb
    this.observe = () => {}
  }
  const win = {
    onscrollend: null,
    addEventListener(ev, fn) { (winListeners[ev] = winListeners[ev] || []).push(fn) },
    IntersectionObserver: MockIntersectionObserver,
  }
  const ctx = {
    window: win,
    IntersectionObserver: MockIntersectionObserver,
    setTimeout(fn, ms) {
      const id = nextTimer++
      timers.set(id, { fn, ms })
      return id
    },
    clearTimeout(id) { timers.delete(id) },
    history: { replaceState(...a) { historyCalls.push(a) } },
    document: {
      querySelector: (sel) => rootDoc.querySelector(sel),
      createElement: (tag) => new Node(tag),
      createTextNode: (t) => mkText(t),
    },
  }
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'changelog/app.js'), 'utf8'), ctx, { filename: 'changelog/app.js' })

  assert.equal(main.classList.contains('cl-ready'), true, '初始化后应给 <main> 挂上 cl-ready')

  assert.equal(liAdd1.children.length, 2, '.act 后的多个兄弟节点应统一包进单个 .cl-txt')
  assert.equal(liAdd1.children[0].classList.contains('act'), true)
  const txtWrap = liAdd1.children[1]
  assert.equal(txtWrap.classList.contains('cl-txt'), true)
  assert.equal(txtWrap.children.length, 3, '文本节点与内联链接均应移入 .cl-txt')
  assert.equal(txtWrap.textContent, ' 上线 名片图鉴 页面')

  assert.equal(liAdd2.classList.contains('is-cont'), true, '连续同类型条目应标 is-cont')
  assert.equal(liAdd2.querySelector('.act').classList.contains('is-same'), true, '连续同类型 .act 应标 is-same')

  const btns = main.querySelectorAll('.cl-f')
  const btnByKind = Object.fromEntries(btns.map((b) => [b.dataset.kind, b]))
  assert.deepEqual(
    Object.fromEntries(btns.map((b) => [b.dataset.kind, b.querySelector('small').textContent])),
    { all: '3', add: '2', mod: '0', fix: '1' },
    '.cl-f 按钮应统计全部与各类型条目数'
  )
  const status = main.querySelector('.cl-count')
  const empty = main.querySelector('.cl-empty')
  const mLinks = main.querySelectorAll('.cl-m')
  assert.equal(status.textContent, '共 2 个更新日')
  assert.equal(empty.hidden, true)
  assert.deepEqual(mLinks.map((a) => [a.dataset.ym, a.classList.contains('is-cur')]), [
    ['2026.05', true],
    ['2026.04', false],
  ])

  btnByKind.fix.dispatch('click')
  assert.equal(btnByKind.fix.classList.contains('is-on'), true)
  assert.equal(btnByKind.fix.getAttribute('aria-pressed'), 'true')
  assert.equal(btnByKind.all.getAttribute('aria-pressed'), 'false')
  assert.equal(liAdd1.hidden, true)
  assert.equal(liAdd2.hidden, true)
  assert.equal(liFix.hidden, false)
  assert.equal(secMay.hidden, true, '无可见条目的日期块应隐藏')
  assert.equal(secApr.hidden, false)
  assert.equal(status.textContent, '1 条 · 1 天')
  assert.equal(mLinks[0].classList.contains('is-empty'), true)
  assert.equal(mLinks[0].querySelector('span').textContent, '0 条')
  assert.equal(mLinks[1].classList.contains('is-cur'), true, '当前月份变空时 is-cur 应切到首个可见月份')
  assert.equal(mLinks[1].querySelector('span').textContent, '1 条')

  btnByKind.all.dispatch('click')
  assert.equal(status.textContent, '共 2 个更新日')
  assert.equal(secMay.hidden, false)
  assert.equal(secApr.hidden, false)

  const input = main.querySelector('.cl-search')
  input.value = '不存在的条目关键词'
  input.dispatch('input')
  assert.equal(empty.hidden, false, '搜索 0 命中时应显示空态提示')
  assert.equal(status.textContent, '0 条 · 0 天')
  assert.equal(mLinks.some((a) => a.classList.contains('is-cur')), false, '搜索 0 命中时应清空全部 .cl-m 的 is-cur')
  assert.equal(mLinks.every((a) => a.classList.contains('is-empty')), true)

  input.dispatch('keydown', { key: 'Escape', preventDefault() {} })
  assert.equal(input.value, '')
  assert.equal(empty.hidden, true)
  assert.equal(mLinks[0].classList.contains('is-cur'), true, '清空搜索后应恢复首个可见月份的 is-cur')

  let prevented = false
  mLinks[1].dispatch('click', { preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  assert.equal(mLinks[0].classList.contains('is-cur'), false, '点击 .cl-m 后旧月份应立即移除 is-cur')
  assert.equal(mLinks[1].classList.contains('is-cur'), true, '点击 .cl-m 后目标月份应立即获得 is-cur')
  assert.deepEqual(historyCalls.at(-1), [null, '', '#sec-apr'])
  assert.equal(secApr.scrollCalls.length, 1)
  assert.equal(secApr.scrollCalls[0].behavior, 'smooth')
  assert.equal(secApr.scrollCalls[0].block, 'start')

  // During programmatic smooth scroll, IO callbacks for preceding months must not overwrite .is-cur
  ioCb([{ isIntersecting: true, target: secMay, boundingClientRect: { top: 90 } }])
  assert.equal(mLinks[1].classList.contains('is-cur'), true, '程序化滚动锁期间 IO 不得把 is-cur 回退到前一个月')
  assert.equal(mLinks[0].classList.contains('is-cur'), false)

  // Manual wheel immediately releases scroll lock and resumes IO tracking
  for (const fn of winListeners.wheel || []) fn()
  ioCb([{ isIntersecting: true, target: secMay, boundingClientRect: { top: 90 } }])
  assert.equal(mLinks[0].classList.contains('is-cur'), true, '手动滚轮后应立即恢复 IO 追踪')
  assert.equal(mLinks[1].classList.contains('is-cur'), false)

  // Clicking again re-locks across long smooth scrolls until scrollend + grace timer settles
  mLinks[1].dispatch('click', { preventDefault() {} })
  const initialTimerId = timers.keys().next().value
  for (const fn of winListeners.scroll || []) fn()
  assert.equal(timers.has(initialTimerId), false, '持续滚动期间 scroll 事件应续期解锁计时器')
  ioCb([{ isIntersecting: true, target: secMay, boundingClientRect: { top: 90 } }])
  assert.equal(mLinks[1].classList.contains('is-cur'), true, '长距离平滑滚动期间 IO 不得回弹 is-cur')
  for (const fn of winListeners.scrollend || []) fn()
  ioCb([{ isIntersecting: true, target: secMay, boundingClientRect: { top: 90 } }])
  assert.equal(mLinks[1].classList.contains('is-cur'), true, 'scrollend 当帧 IO 不得回弹 is-cur')
  for (const t of Array.from(timers.values())) t.fn()
  ioCb([{ isIntersecting: true, target: secMay, boundingClientRect: { top: 90 } }])
  assert.equal(mLinks[0].classList.contains('is-cur'), true, '解锁计时结束后应恢复 IO 追踪')
})

test('bindDialogDismiss handles outside primary click, drag guard, pointercancel, close, right-click, dedup, and cleanup', async () => {
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, 'HTMLDialogElement')
  Object.defineProperty(globalThis, 'HTMLDialogElement', {
    value: function HTMLDialogElement() {},
    configurable: true,
    writable: true,
  })
  try {
    const { bindDialogDismiss } = await import('../../site/assets/dialog.js')
    const mkDialog = () => {
      const attrs = new Map()
      const listeners = new Map()
      return {
        open: true,
        closeCalls: 0,
        hasAttribute: (k) => attrs.has(k),
        getAttribute: (k) => attrs.get(k) ?? null,
        setAttribute: (k, v) => attrs.set(k, String(v)),
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set())
          listeners.get(type).add(fn)
        },
        removeEventListener(type, fn) {
          const set = listeners.get(type)
          if (set) set.delete(fn)
        },
        listenerCount: (type) => listeners.get(type)?.size || 0,
        emit(type, evt = {}) {
          for (const fn of Array.from(listeners.get(type) || [])) fn(evt)
        },
        getBoundingClientRect: () => ({ left: 100, top: 100, right: 300, bottom: 200 }),
        close() {
          this.closeCalls += 1
          this.open = false
          this.emit('close', {})
        },
      }
    }

    const dlg = mkDialog()
    const cleanup = bindDialogDismiss(dlg)
    assert.equal(dlg.getAttribute('closedby'), 'any')
    assert.equal(bindDialogDismiss(dlg), cleanup, '重复绑定应返回同一 cleanup 函数')
    for (const ev of ['pointerdown', 'pointerup', 'pointercancel', 'close']) {
      assert.equal(dlg.listenerCount(ev), 1, `绑定后应注册 ${ev} 监听`)
    }

    dlg.emit('pointerdown', { button: 0, clientX: 20, clientY: 20 })
    dlg.emit('pointerup', { button: 0, clientX: 20, clientY: 20 })
    assert.equal(dlg.closeCalls, 1, '遮罩外主按键按下并抬起应关闭弹窗')

    dlg.open = true
    dlg.emit('pointerdown', { button: 0, clientX: 150, clientY: 150 })
    dlg.emit('pointerup', { button: 0, clientX: 20, clientY: 20 })
    assert.equal(dlg.closeCalls, 1, '弹窗内按下拖出遮罩抬起不得关闭')

    dlg.emit('pointerdown', { button: 0, clientX: 20, clientY: 20 })
    dlg.emit('pointercancel', {})
    dlg.emit('pointerup', { button: 0, clientX: 20, clientY: 20 })
    assert.equal(dlg.closeCalls, 1, 'pointercancel 应清除 downOut')

    dlg.emit('pointerdown', { button: 0, clientX: 20, clientY: 20 })
    dlg.emit('close', {})
    dlg.emit('pointerup', { button: 0, clientX: 20, clientY: 20 })
    assert.equal(dlg.closeCalls, 1, 'close 事件应清除 downOut')

    dlg.emit('pointerdown', { button: 2, clientX: 20, clientY: 20 })
    dlg.emit('pointerup', { button: 2, clientX: 20, clientY: 20 })
    assert.equal(dlg.closeCalls, 1, '右键 (button: 2) 不得关闭弹窗')

    cleanup()
    for (const ev of ['pointerdown', 'pointerup', 'pointercancel', 'close']) {
      assert.equal(dlg.listenerCount(ev), 0, `cleanup 应移除 ${ev} 监听`)
    }

    const cleanup2 = bindDialogDismiss(dlg)
    assert.notEqual(cleanup2, cleanup, 'cleanup 后应允许重新绑定')
    dlg.emit('pointerdown', { button: 0, clientX: 20, clientY: 20 })
    dlg.emit('pointerup', { button: 0, clientX: 20, clientY: 20 })
    assert.equal(dlg.closeCalls, 2, '重新绑定后遮罩外点击应再次生效')
    cleanup2()
  } finally {
    if (prevDesc) Object.defineProperty(globalThis, 'HTMLDialogElement', prevDesc)
    else delete globalThis.HTMLDialogElement
  }
})

test('packs index exposes non-empty tier/ pack list and rota.js shows overdue badge when resetAt passed >4 min', async () => {
  const mf = readGz('assets/packs/index.json.gz')
  assert.ok(Array.isArray(mf?.p?.['tier/']) && mf.p['tier/'].length > 0, 'assets/packs/index.json.gz["p"]["tier/"] 不能为空')

  const src = fs.readFileSync(path.join(site, 'assets/rota.js'), 'utf8')
    .replace(/^export default function init/m, 'function init')
  const nodes = []
  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(),
    className: '',
    innerHTML: '',
    textContent: '',
    attrs: {},
    style: {},
    children: [],
    parentNode: null,
    classList: { contains: () => false, toggle() {}, add() {}, remove() {} },
    setAttribute(k, v) { this.attrs[k] = String(v) },
    appendChild(c) { c.parentNode = this; this.children.push(c); nodes.push(c); return c },
    insertBefore(c) { c.parentNode = this; this.children.unshift(c); nodes.push(c); return c },
    querySelector() { return null },
    querySelectorAll() { return [] },
  })
  const main = makeEl('main')
  const sec1 = makeEl('section')
  main.appendChild(sec1)
  const pastReset = new Date(Date.now() - 5 * 60e3).toISOString()
  const ctx = {
    console, Date, Math, Object, Array, String, Number, Boolean, RegExp, JSON,
    setTimeout() { return 1 },
    setInterval() { return 1 },
    document: {
      documentElement: makeEl('html'),
      querySelector: (sel) => (sel === 'main' ? main : null),
      querySelectorAll: () => [],
      getElementById: (id) => (id === 'sec-1' ? sec1 : null),
      createElement: makeEl,
    },
    fetch: async () => ({
      status: 200,
      ok: true,
      async json() {
        return {
          cycleStart: new Date(Date.now() - 7 * 86400e3).toISOString(),
          resetAt: pastReset,
          updatedAt: new Date(Date.now() - 7 * 86400e3).toISOString(),
          stale: null,
          pantheon: [],
          alerts: [{ kind: '宗师', kindEn: 'GRANDMASTER', name: '测试夜幕', weapons: [] }],
          zavala: null,
          modifiers: { surges: [], overcharges: [] },
        }
      },
    }),
  }
  ctx.window = ctx
  vm.runInNewContext(src + '\ninit(null, { tuck() {} })', ctx)
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  const alertNode = nodes.find((n) => n.className === 'block wk-alerts')
  assert.ok(alertNode, 'rota.js 应渲染先锋警报区块')
  assert.ok(alertNode.innerHTML.includes('wk-stale') && alertNode.innerHTML.includes('沿用上期 · 待刷新'),
    'resetAt 逾期超过 4 分钟且 stale 为 null 时，rota.js 仍应显示逾期/沿用上期徽章')
})
