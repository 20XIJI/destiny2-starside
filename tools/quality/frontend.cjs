'use strict'
const {
  assert, fs, path, vm, zlib, site,
  test, funcSource,
} = require('./harness.cjs')

test('app.js and the page-specific modules it lazy-loads stay in step', () => {
  // 三段页面专属的东西拆出去之后，app.js 里只剩一句 lazy('x.js')。少了那个文件、
  // 或者拆的时候漏改了分发（还在直接调已经搬走的函数），页面上是整个 app.js
  // 抛异常、工具条与分节高亮一起没了，而构建、闸门、npm test 全都看不见。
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
  // 索引按页面、分节分组写，条目上只有名称与压过的全文，首页由 home.js 的 unpack()
  // 展开。这里走同一个 unpack()：展开错了（页面或分节没挂上、¶ 没换回名称），
  // 搜索框照样出结果，只是来处与摘要是错的。
  //
  // 搜 One-Two Punch 要搜得到雪上加霜。英文名一直在事实层里，这一条钉住它露在
  // 展开后的全文末尾。掉了的症状是「搜中文照样能搜到」，没有人会发现。
  const ctx = {}
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/search.js'), 'utf8'), ctx,
    { filename: 'assets/search.js' })
  vm.runInContext(funcSource('assets/home.js', 'unpack') + '\nthis.unpack = unpack', ctx)
  const rows = ctx.unpack(ctx.starsideIndex)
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

test('homepage search ranks Compendium pages first and jumps to the weapons library', () => {
  // 重合条目（故我在既在详解也在刷取清单）要把 Destiny Data Compendium 那一页
  // 排到同档最前；武器名再补一条跳到装备库。掉了的症状是搜得到、只是顺序错，
  // 闸门看不见。
  const ctx = {}
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/search.js'), 'utf8'), ctx,
    { filename: 'assets/search.js' })
  vm.runInContext(
    ['unpack', 'isDdc', 'libJump', 'ranked'].map((n) => funcSource('assets/home.js', n)).join('\n')
    + '\nthis.unpack=unpack;this.isDdc=isDdc;this.libJump=libJump;this.ranked=ranked',
    ctx)
  const packed = ctx.starsideIndex
  const flag = (url) => packed.some((r) => r && r.u === url && r.c === 1)
  assert.equal(flag('exotic-weapon/index.html'), true, '异域武器详解该标 c:1')
  assert.equal(flag('exotic-armor/index.html'), true, '异域护甲详解该标 c:1')
  assert.equal(flag('weapon-perks/index.html'), true, '武器 PERK 该标 c:1')
  assert.equal(flag('exotic-weapons/index.html'), false, '刷取清单-异域武器不该标 c')
  assert.equal(flag('shopping-primary/index.html'), false, '购物清单不该标 c')

  const index = ctx.unpack(packed)
  const pages = {}
  index.forEach((r) => {
    if (!r.n) r._t = ((r.t || '') + ' ' + (r.d || '')).toLowerCase()
    else { r._n = r.n.toLowerCase(); r._x = (r.x || '').toLowerCase() }
    if (r.d) pages[r.u] = r
  })
  function hit(hay, terms) {
    for (let i = 0; i < terms.length; i++) if (hay.indexOf(terms[i]) === -1) return false
    return true
  }
  function run(q) {
    return ctx.ranked(index, pages, [q.toLowerCase()], hit, q)
  }

  const gun = run('枯萎囤积')
  const same = gun.filter((r) => r.n === '枯萎囤积' && !r.jump)
  assert.ok(same.length >= 2, `枯萎囤积该同时命中详解与刷取清单，实际 ${same.length} 条`)
  assert.equal(same[0].u, 'exotic-weapon/index.html',
    `枯萎囤积第一条该是异域武器详解，实际是 ${same[0].u}`)
  const jumpAt = gun.findIndex((r) => r.jump)
  assert.ok(jumpAt > 0, '枯萎囤积该有一条跳到装备库')
  assert.equal(gun[jumpAt].u, 'weapons/index.html')
  assert.equal(gun[jumpAt].n, '枯萎囤积')
  const farm = gun.findIndex((r) => r.n === '枯萎囤积' && r.u === 'exotic-weapons/index.html')
  assert.ok(farm > jumpAt, '装备库跳转该夹在详解与刷取清单之间')

  const pagesHit = run('异域武器').filter((r) => !r.n && !r.jump)
  assert.ok(pagesHit.length, '搜异域武器该命中页面')
  assert.equal(pagesHit[0].u, 'exotic-weapon/index.html',
    `异域武器第一条页面该是详解，实际是 ${pagesHit[0].u}`)
  assert.ok(run('异域武器').some((r) => r.jump), '搜异域武器该有装备库跳转')

  const armorPages = run('异域护甲').filter((r) => !r.n && !r.jump)
  assert.ok(armorPages.length, '搜异域护甲该命中页面')
  assert.equal(armorPages[0].u, 'exotic-armor/index.html',
    `异域护甲第一条页面该是详解，实际是 ${armorPages[0].u}`)
  assert.ok(!run('异域护甲').some((r) => r.jump), '搜异域护甲不该跳出装备库')

  assert.ok(!run('卡鲁斯大帝').some((r) => r.jump), '搜首领不该跳出装备库')

  // 三档范围：name 只命中名称/标题，body 只命中详情/描述，all 合集
  const nameOnly = ctx.ranked(index, pages, ['悬停爆破'], hit, '悬停爆破', 'name')
  const bodyOnly = ctx.ranked(index, pages, ['悬停爆破'], hit, '悬停爆破', 'body')
  const allRows = ctx.ranked(index, pages, ['悬停爆破'], hit, '悬停爆破', 'all')
  assert.equal(nameOnly.length, 0, '按名称搜正文词不该命中')
  assert.ok(bodyOnly.length > 0, '按详情搜正文词应当命中')
  assert.ok(allRows.length >= bodyOnly.length, '全部搜索应包含详情命中')
})

test('item names match full pinyin, initials, and mixed input, descriptions do not', () => {
  // 拼音与英文只打在资料库物品名上：故我在能用 guwozai / gwz / ergo sum 搜到；
  // 介绍、首领名、副本名用拼音或英文搜不到。匹配函数与首页 ranked() 走同一份。
  const ctx = {}
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/pinyin.js'), 'utf8'), ctx,
    { filename: 'assets/pinyin.js' })
  const py = ctx.starsidePy
  assert.ok(py && typeof py.match === 'function', 'pinyin.js 没挂上 starsidePy')
  assert.equal(py.isItem('故我在'), true)
  assert.equal(py.isItem('故我在（电弧元素）'), true, '站内消歧括注剥掉后仍是物品名')
  assert.equal(py.isItem('虹吸'), true)
  assert.equal(py.isItem('埃希恩记忆'), true)
  assert.equal(py.isItem('卡鲁斯大帝'), false)
  assert.equal(py.isItem('最后一愿'), false)
  assert.equal(py.enOf('枯萎囤积'), 'Witherhoard')
  assert.equal(py.enOf('故我在'), 'Ergo Sum')
  assert.equal(py.enOf('故我在（电弧元素）'), 'Ergo Sum')
  assert.equal(py.enOf('虹吸'), '')
  assert.equal(py.hit('故我在', ['gwz']), true)
  assert.equal(py.hit('虹吸', ['hx']), true)
  assert.equal(py.hit('枯萎囤积', ['witherhoard']), true)
  assert.equal(py.hit('雪上加霜', ['one-two']), true)
  assert.equal(py.hit('雪上加霜', ['onetwopunch']), true)
  assert.equal(py.hit('旅行者的选择', ['travelers']), true)
  assert.equal(py.hit('卡鲁斯大帝', ['kalusidadi']), false)
  assert.equal(py.hit('卡鲁斯大帝', ['calus']), false)
  assert.equal(py.match('故我在', 'guwozai'), true)
  assert.equal(py.match('故我在', 'gwz'), true)
  assert.equal(py.match('故我在', '故wo'), true)
  assert.equal(py.match('故我在', 'gwozai'), true)
  assert.equal(py.match('雪上加霜', 'xsjs'), true)
  assert.equal(py.match('雪上加霜', 'xueshangjiashuang'), true)
  assert.equal(py.match('行者', 'xingzhe'), true)
  assert.equal(py.match('行者', 'hangzhe'), true)
  assert.equal(py.match('侏罗纪绿', 'lv'), true)
  assert.equal(py.match('侏罗纪绿', 'lu'), true)
  assert.equal(py.match('旅行者的选择', 'lvxingzhe'), true)
  assert.equal(py.match('旅行者的选择', 'luxingzhe'), true)
  assert.equal(py.match('故我在', 'wz'), true, '从名字中间连着匹配（我在）')
  assert.equal(py.match('故我在', 'gz'), false, '简拼不能跳过中间的字')
  assert.equal(py.match('故我在', 'daojian'), false, '介绍里的字不该靠拼音命中名字')

  vm.runInContext(fs.readFileSync(path.join(site, 'assets/search.js'), 'utf8'), ctx,
    { filename: 'assets/search.js' })
  vm.runInContext(
    ['unpack', 'isDdc', 'libJump', 'ranked'].map((n) => funcSource('assets/home.js', n)).join('\n')
    + '\nthis.unpack=unpack;this.ranked=ranked',
    ctx)
  const index = ctx.unpack(ctx.starsideIndex)
  const pages = {}
  index.forEach((r) => {
    if (!r.n) r._t = ((r.t || '') + ' ' + (r.d || '')).toLowerCase()
    else { r._n = r.n.toLowerCase(); r._x = (r.x || '').toLowerCase() }
    if (r.d) pages[r.u] = r
  })
  function hit(hay, terms) {
    for (let i = 0; i < terms.length; i++) if (hay.indexOf(terms[i]) === -1) return false
    return true
  }
  function run(q) {
    return ctx.ranked(index, pages, q.toLowerCase().split(/\s+/).filter(Boolean), hit, q)
  }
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
// ── 索引页工具条 ─────────────────────────────────────────────────────────
// assets/app.js 的工具条全在运行时建，三道闸门与上面那些测试一个都看不见它：
// 配装索引页改成「一张网格、不分节」之后，app.js 那句 `if (!slot ||
// !sections.length) return` 让整条工具条一件都不建——搜索框、计数、四维筛选
// 全没了，而 npm run build 与 npm test 照旧全绿。这一段就是为那种情形存在的。
//
// **不引 jsdom。**下面这个壳只实现 app.js 真的碰到的那几个接口，四十来行。
function domStub () {
  function El (tag, cls) {
    this.tagName = (tag || 'div').toUpperCase()
    this.className = cls || ''; this.children = []; this.parentNode = null
    this.dataset = {}; this.attrs = {}; this._text = ''; this.hidden = false
    this.classList = { toggle () {}, add () {}, remove () {}, contains () { return false } }
    this.value = ''          // 搜索框：filter() 每次都读它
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
    // `li:not([hidden])`：filter() 判分节空不空用的就是它。壳认不得的话整条
    // 落到 tagName 比较上、恒为 false，于是每一节都被判成空——分节可见性的断言
    // 就全是空过，怎么改都绿。
    const not = /^(.*?):not\(\[hidden\]\)$/.exec(sel)
    if (not) return this.matches(not[1]) && !this.hidden
    if (sel[0] === '.') return (' ' + this.className + ' ').includes(' ' + sel.slice(1) + ' ')
    // [data-x="v"] 或 [data-x] → dataset.x：app.js 按维度名或属性名找页面容器。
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

// 卡片按真实产出的形状给：多值 data-* 用制表符隔开，标签可以整个不写。
const CARDS = [
  // **两张相邻的组合卡**：只有一张时它的 nextElementSibling 恒为 null，
  // 「搬走再搬回来」那条路怎么写都不会撞上锚点问题。产出里 raid/猎人 那一列
  // 13 张里相邻的组合卡一大片，测试要照着那个形状给。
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
  // 场景与强度是两条主轴，各填进页面给的一个空容器，不进工具条。
  const bar = body.appendChild(new El('nav', 'facet-bar'))
  bar.dataset = { facet: '场景' }
  const tierBar = body.appendChild(new El('nav', 'facet-bar'))
  tierBar.dataset = { facet: '强度' }
  // 一节一个场景；多场景的配装落在它第一个场景那一节——与产出同形。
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
    // 小节按「这个场景下所有配装」的职业集合出——搬过来的卡要有落点，空的那张
    // 网格照样在 DOM 里。与生成器同形。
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
  // 场景与强度在页面那两个容器里，其余三维是工具条上那块共用面板里的三行。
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
    // 某个场景那一节此刻装着几张可见的卡。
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
    // 面板里此刻立着的那几行，按顺序给。
    tucked: () => {
      const box = panel()
      if (!box || box.hidden) return []
      return box.querySelectorAll('.tuck-row').filter((r) => !r.hidden)
        .map((r) => r.querySelector('.facet-label')._text)
    },
    // 触发器上那个数：三维已选之和。
    tally: () => {
      const box = panel()
      return box ? box.querySelector('summary').querySelector('b')._text : null
    },
    live: () => lis.filter((li) => !li.hidden).length,
    // 五维同一个画法，所以点法也只有一种：正文那两排与面板里那三行都是素字开关。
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
  // 场景填进页面给的容器，「全部」排在最前。
  assert.deepEqual(t.values('场景'), ['全部', 'raid', '地牢', '宗师/终极', 'PVP'])
  assert.equal(t.bar.querySelector('.facet-label')._text, '场景')
  assert.deepEqual(t.values('强度'), ['全部', 'meta', '强力', '创意'],
    '强度没填进页面那条主轴')
  // 低频那三维收进工具条上同一块面板，一维一行，三行都常驻。
  assert.deepEqual(t.tucked(), ['职业', '分支', '标签'],
    '面板里那三行不对：三维应当各占一行且都在')
  assert.equal(t.slot.querySelectorAll('.drop').length, 1,
    '面板不止一块：三维合用一枚触发器，一维一枚就退回了老样子')
  // 大节就是场景，跳转 chip 那一排因此不出：同一批字不给第二个来源。
  assert.equal(t.slot.querySelector('.tool-chips'), null, '不该有跳转 chip 那一排')
})

test('every tucked dimension is there from the start and keeps its values', () => {
  const t = toolbar()
  const all = ['3V3', '6V6', '推图', '机制', '输出'].sort()
  // 标签一进来就在。以前它随场景现算取值，没选场景时整个控件不出、选了突袭才
  // 冒出来——控件凭空出现又凭空消失，读者学不会。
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
  // 面板收起来之后就看不见还筛着什么了，那个数是唯一的提示，必须是三维之和。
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
  // 默认：两张 raid·地牢 归 raid，没有第三节。
  assert.equal(t.inSection('raid'), 4, '默认 raid 就该是 纯 raid + raid·地牢')
  assert.equal(t.inSection('地牢'), 1)
  assert.equal(t.sectionShown('raid'), true, '默认视图里 raid 那一节应当立着')

  // 点 raid：本来就在这儿，不动。
  t.click('场景', 'raid')
  assert.equal(t.inSection('raid'), 4)

  // 点地牢：那两张搬到地牢去，raid 只剩纯 raid 的两张、都不命中，整节收起。
  t.click('场景', '地牢')
  assert.equal(t.inSection('地牢'), 3, '地牢 = 纯地牢 + raid·地牢，没搬过来')
  assert.equal(t.inSection('raid'), 0)
  assert.equal(t.sectionShown('raid'), false, '搬空之后 raid 那一节还立着')

  // 回到全部：搬回第一个场景那一节。**两张组合卡相邻**，所以这一步会踩到
  // 「拿原来的下一个兄弟当锚点」那个坑——真 DOM 会抛 NotFoundError。
  t.click('场景', '全部')
  assert.equal(t.inSection('raid'), 4)
  assert.equal(t.inSection('地牢'), 1)
  assert.equal(t.live(), CARDS.length, '搬来搬去之后总数变了，说明卡被复制或丢了')

  // 顺序也要还原：生成器排好的「强度在前、同档按时间降序」不能被搬乱。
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

// 页脚访客数那段脚本从手写首页里现取：check_shell.py 钉着它与 shell.HIT 逐字一致，
// 测的因此就是每一页上线的那一份。时钟、localStorage 与 fetch 换成桩。
function footerCounter() {
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8')
  const code = html.match(/<script>(\(function\(\)\{var d=new Date[\s\S]*?)<\/script>/)
  assert.ok(code, 'index.html 里找不到访客计数那段脚本')
  const store = new Map()
  const sent = []
  let clock = 0
  let reply = null
  class Clock extends Date {
    constructor(...a) { super(...(a.length ? a : [clock])) }
    static now() { return clock }
  }
  return {
    store, sent,
    at(iso) { clock = Date.parse(iso) },
    later(ms) { clock += ms },
    answer(today, total) { reply = { today, total } },
    async open(home) {
      const sv = { textContent: '' }
      const body = reply
      vm.runInNewContext(code[1], {
        Date: Clock,
        document: { getElementById: (id) => (id === 'sv' && home ? sv : null) },
        localStorage: {
          getItem: (k) => (store.has(k) ? store.get(k) : null),
          setItem: (k, v) => store.set(k, String(v)),
        },
        fetch(url, init) {
          sent.push(init ? JSON.parse(init.body) : url.slice(url.indexOf('?')))
          return Promise.resolve({ json: () => body })
        },
      })
      await new Promise(setImmediate)
      return sv.textContent
    },
  }
}

test('the footer count is fresh when the day began on a page without it', async () => {
  // 当天先开别的页、再进首页：svd 已是今天，svt 却是首页上次写的那一句。
  // 借 svd 判当天，首页就照搬几天前的数，连着几天不动。
  const f = footerCounter()
  f.at('2026-09-06T04:00:00Z')
  f.answer(712, 11217)
  assert.equal(await f.open(true), '今日 712 位访客 · 累计 11217')
  f.at('2026-09-10T04:00:00Z')
  f.answer(1288, 17092)
  assert.equal(await f.open(false), '')
  assert.deepEqual(f.sent.at(-1), { a: 'hit', s: 0 }, '当天第一页要计数，且没有 sv 的页不要数')
  assert.equal(await f.open(true), '今日 1288 位访客 · 累计 17092', '首页照搬了几天前那一句')
  assert.equal(f.sent.at(-1), '?a=stats', '当天已计过数，首页只该读')
  assert.equal(f.sent.length, 3)
})

test('the footer count is reused for ten minutes, then read again', async () => {
  const f = footerCounter()
  f.at('2026-09-10T04:00:00Z')
  f.answer(10, 100)
  assert.equal(await f.open(true), '今日 10 位访客 · 累计 100')
  assert.deepEqual(f.sent, [{ a: 'hit', s: 1 }])
  f.answer(20, 110)
  f.later(9 * 60e3)
  assert.equal(await f.open(true), '今日 10 位访客 · 累计 100', '十分钟内不该再打后端')
  assert.equal(f.sent.length, 1)
  f.later(2 * 60e3)
  assert.equal(await f.open(true), '今日 20 位访客 · 累计 110')
  assert.deepEqual(f.sent.slice(1), ['?a=stats'], '过了十分钟只该读，不该再计一次数')
})

test('a footer count cached as bare text is read again, not shown', async () => {
  // 线上浏览器里存的 svt 可能只有文本、没有时刻：不认它，读一次新的。
  const f = footerCounter()
  f.at('2026-09-10T04:00:00Z')
  f.store.set('svd', '2026-09-10')
  f.store.set('svt', '今日 712 位访客 · 累计 11217')
  f.answer(1288, 17092)
  assert.equal(await f.open(true), '今日 1288 位访客 · 累计 17092')
  assert.deepEqual(f.sent, ['?a=stats'])
})

test('pinyin-match accepts literal separators as well as skipping them', () => {
  const ctx = {}
  ctx.window = ctx
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/pinyin.js'), 'utf8'), ctx,
    { filename: 'assets/pinyin.js' })
  const py = ctx.starsidePy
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

test('home search defers index load until interaction, sets role=presentation, and rewrites alias ?q= targets', async () => {
  const homeCode = fs.readFileSync(path.join(site, 'assets/home.js'), 'utf8')
    .replace('export default function init', 'function initHome')
  const El = domStub()
  const bootCalls = []
  const inputListeners = {}
  const body = new El('body')
  const box = body.appendChild(new El('div', 'hero-search'))
  box.setAttribute('data-search-ver', 'abcd1234')
  const sampleData = [
    { u: 'power-delta/index.html', t: '压光伤害', d: '压光对照表', ns: 1 },
    { a: 'sec-1', l: '总览' },
    ['枯萎囤积', '¶ 详情'],
    { u: 'exotic-weapon/index.html', t: '异域武器详解', d: '全部异域', c: 1 },
    { a: 'sec-2', l: '动能' },
    ['枯萎囤积', '¶ 榴弹']
  ]
  const ctx = {
    window: {
      starsideBoot: {
        load(url, ver, fb, key) {
          bootCalls.push({ url, ver, fb, key })
          return Promise.resolve({ v: ver, data: sampleData })
        }
      },
      starsidePy: {
        hit(name, terms) {
          return terms.every((t) => name.includes(t) || (name === '枯萎囤积' && t === 'witherhoard'))
        }
      },
      addEventListener() {}
    },
    document: {
      readyState: 'complete',
      head: { appendChild() {} },
      createElement(tag) {
        const el = new El(tag)
        if (tag === 'input') {
          el.addEventListener = (k, fn) => { inputListeners[k] = fn }
        }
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
  ctx.initHome(box, { words, hit })
  assert.equal(bootCalls.length, 0, '首屏加载完成不应提前请求 assets/search.json.gz')

  const input = box.querySelector('.tool-search')
  input.value = 'witherhoard'
  inputListeners.input()
  assert.equal(bootCalls.length, 1, '首次输入时才触发加载 assets/search.json.gz')
  assert.deepEqual(bootCalls[0], {
    url: 'assets/search.json.gz',
    ver: 'abcd1234',
    fb: 'assets/search.js',
    key: 'starsideIndex',
  })
  await new Promise((r) => setTimeout(r, 0))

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
    '英文/拼音别名命中非装备库页面时 ?q= 应当改传中文条目名'
  )
})

test('assets/boot.js handles Cache API, deploy-skew protection, HTTP errors, plain JSON, and file:// fallback', async () => {
  const bootCode = fs.readFileSync(path.join(site, 'assets/boot.js'), 'utf8')
  const cacheMap = new Map()
  const fakeCache = {
    async match(u) { return cacheMap.get(u) || null },
    async put(u, res) { cacheMap.set(u, res) },
    async keys() { return Array.from(cacheMap.keys(), (url) => ({ url })) },
    async delete(k) { return cacheMap.delete(typeof k === 'string' ? k : k.url) },
  }
  const fetchCalls = []
  let nextResp = null

  function makeBootCtx(proto = 'https:', host = 'starside.work') {
    const scripts = []
    const ctx = {
      URL, Blob, Response, TextDecoder, DecompressionStream, Promise, Uint8Array, Error, JSON,
      encodeURIComponent,
      location: { protocol: proto, hostname: host, href: proto + '//' + host + '/index.html' },
      document: {
        baseURI: proto + '//' + host + '/index.html',
        createElement: () => ({}),
        head: { appendChild(el) { scripts.push(el) } },
      },
      caches: { async open() { return fakeCache } },
      async fetch(u) {
        fetchCalls.push(u)
        return nextResp(u)
      },
      window: {},
    }
    vm.createContext(ctx)
    vm.runInContext(bootCode, ctx, { filename: 'assets/boot.js' })
    return { boot: ctx.window.starsideBoot, ctx, scripts }
  }

  // 1. Deploy-skew protection (I2): ?v=old receives {"v":"new",...} -> resolves cleanly, stores under ?v=new, never pollutes ?v=old
  const skewBuf = zlib.gzipSync(Buffer.from(JSON.stringify({ v: 'new', data: [1, 2, 3] }), 'utf8'))
  const skewAB = skewBuf.buffer.slice(skewBuf.byteOffset, skewBuf.byteOffset + skewBuf.byteLength)
  cacheMap.set('https://starside.work/assets/search.json.gz?v=older', new Response(skewAB))
  nextResp = () => ({ ok: true, status: 200, async arrayBuffer() { return skewAB } })
  const r1 = makeBootCtx()
  const d1 = await r1.boot.load('assets/search.json.gz', 'old', 'assets/search.js', 'starsideIndex')
  assert.deepEqual(d1, { v: 'new', data: [1, 2, 3] })
  await new Promise((r) => setTimeout(r, 15))
  assert.ok(!cacheMap.has('https://starside.work/assets/search.json.gz?v=old'), '偏斜响应绝不能写入 ?v=old 键')
  assert.ok(!cacheMap.has('https://starside.work/assets/search.json.gz?v=older'), '旧版本键应被清理')
  assert.ok(cacheMap.has('https://starside.work/assets/search.json.gz?v=new'), '偏斜响应应按 ?v=new 写入缓存')

  // 2. Second load in fresh context with ver='new' hits Cache API with 0 network fetch
  const beforeFetch = fetchCalls.length
  const r2 = makeBootCtx()
  const d2 = await r2.boot.load('assets/search.json.gz', 'new', 'assets/search.js', 'starsideIndex')
  assert.deepEqual(d2, { v: 'new', data: [1, 2, 3] })
  assert.equal(fetchCalls.length, beforeFetch, '命中 starside-data-v1 缓存时不应发起网络请求')

  // 3. HTTP 500 rejects loudly and does not cache
  nextResp = () => ({ ok: false, status: 500, async arrayBuffer() { return new ArrayBuffer(0) } })
  const r3 = makeBootCtx()
  await assert.rejects(
    () => r3.boot.load('assets/fail.json.gz', 'v1', 'assets/fail.js', 'failKey'),
    /HTTP 500/
  )
  assert.ok(!cacheMap.has('https://starside.work/assets/fail.json.gz?v=v1'))

  // 4. Plain UTF-8 JSON (non-gzip magic bytes) decodes cleanly
  const plainBuf = Buffer.from(JSON.stringify({ v: 'p1', ok: true }), 'utf8')
  const plainAB = plainBuf.buffer.slice(plainBuf.byteOffset, plainBuf.byteOffset + plainBuf.byteLength)
  nextResp = () => ({ ok: true, status: 200, async arrayBuffer() { return plainAB } })
  const r4 = makeBootCtx()
  const d4 = await r4.boot.load('assets/plain.json.gz', 'p1', 'assets/plain.js', 'plainKey')
  assert.deepEqual(d4, { v: 'p1', ok: true })

  // 5. file:// protocol injects fallbackJs and resolves window[globalKey]
  const r5 = makeBootCtx('file:', '')
  const p5 = r5.boot.load('assets/search.json.gz', 'v1', 'assets/search.js', 'starsideIndex')
  assert.equal(r5.scripts.length, 1)
  assert.ok(r5.scripts[0].src.endsWith('/assets/search.js'))
  r5.ctx.window.starsideIndex = ['ok']
  r5.scripts[0].onload()
  assert.deepEqual(await p5, ['ok'])

  // 6. sw.js KEEP_CACHES includes starside-data-v1
  const swText = fs.readFileSync(path.join(site, 'sw.js'), 'utf8')
  assert.match(swText, /'starside-data-v1':\s*1/, 'sw.js KEEP_CACHES 必须登记 starside-data-v1')
})

test('generated search.json.gz and pinyin-dict.json.gz match JS fallbacks and preserve key lookups (I3)', () => {
  // search.json.gz matches search.js
  const sGz = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(site, 'assets/search.json.gz'))).toString('utf8'))
  assert.match(sGz.v, /^[0-9a-f]{8}$/)
  const sCtx = {}; sCtx.window = sCtx
  vm.createContext(sCtx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/search.js'), 'utf8'), sCtx)
  assert.deepEqual(sGz.data, JSON.parse(JSON.stringify(sCtx.starsideIndex)), 'search.json.gz 载荷应与 search.js 逐项同构')

  // pinyin-dict.json.gz + pinyin-match.js matches pinyin.js on key Chinese/English/polyphonic queries
  const pGz = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(site, 'assets/pinyin-dict.json.gz'))).toString('utf8'))
  assert.match(pGz.v, /^[0-9a-f]{8}$/)
  const pCtx = { Promise, window: {} }
  vm.createContext(pCtx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/pinyin-match.js'), 'utf8'), pCtx)
  const py = pCtx.window.starsidePyInit(pGz)
  assert.ok(py.hit('枯萎囤积', ['kwtj']), 'pinyin-dict.json.gz 简拼应命中枯萎囤积')
  assert.ok(py.hit('雪上加霜', ['onetwopunch']), 'pinyin-dict.json.gz 英文名应命中雪上加霜')
  assert.ok(py.hit('雪上加霜', ['xsjs']), 'pinyin-dict.json.gz 简拼应命中雪上加霜')
  assert.equal(py.isItem('卡鲁斯大帝'), false, '首领名卡鲁斯大帝不应进入物品白名单')
  assert.ok(py.match('重击', 'zhongji') && py.match('重击', 'chongji'), '多音字重应同时匹配 zhong/chong')
})

test('service worker unpacks real SSIP icon packs, handles fetch/activate/fallback/cache errors, and skips non-icons', async () => {
  const swSrc = fs.readFileSync(path.join(site, 'sw.js'), 'utf8')
  const ORIGIN = 'https://starside.work'
  const store = new Map()
  let failCacheOpen = false
  const netHits = []

  class FakeResponse {
    constructor(body, init = {}) {
      this._buf = Buffer.isBuffer(body)
        ? body
        : body instanceof Uint8Array
          ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
          : body instanceof ArrayBuffer
            ? Buffer.from(new Uint8Array(body))
            : Buffer.from(String(body || ''))
      this.status = init.status || 200
      this.ok = this.status >= 200 && this.status < 300
      this.type = init.type || 'basic'
      this.headers = init.headers || {}
    }
    clone() { return new FakeResponse(Buffer.from(this._buf), { status: this.status, type: this.type, headers: this.headers }) }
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
        return Array.from(bucket.keys()).map((u) => ({ url: u }))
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

  async function fakeFetch(req) {
    const url = typeof req === 'string' ? req : req.url
    netHits.push(url)
    const u = new URL(url)
    const rel = decodeURIComponent(u.pathname.replace(/^\//, ''))
    const disk = path.join(site, rel)
    if (fs.existsSync(disk)) {
      const raw = fs.readFileSync(disk)
      return new FakeResponse(raw.slice(0, 2).equals(Buffer.from([0x1f, 0x8b])) ? zlib.gunzipSync(raw) : raw, { status: 200, type: 'basic' })
    }
    if (rel === 'rotation/icons/deadbeef00.webp') {
      return new FakeResponse(Buffer.from('RIFFFAKEWEBP'), { status: 200, type: 'basic' })
    }
    return new FakeResponse('not found', { status: 404, type: 'basic' })
  }

  const listeners = {}
  let claimed = false
  const ctx = {
    self: null,
    URL,
    Uint8Array,
    DataView,
    TextDecoder,
    JSON,
    Promise,
    Error,
    Response: FakeResponse,
    caches: fakeCaches,
    fetch: fakeFetch,
    location: { origin: ORIGIN },
    registration: { scope: ORIGIN + '/' },
    clients: { async claim() { claimed = true } },
    async skipWaiting() {},
    importScripts(p) {
      const target = path.join(site, p.replace(/^\.\//, ''))
      vm.runInContext(fs.readFileSync(target, 'utf8'), ctx)
    },
    addEventListener(type, fn) { listeners[type] = fn },
  }
  ctx.self = ctx
  vm.createContext(ctx)
  vm.runInContext(
    swSrc + '\nthis._sw = { PACK_VER, SEMANTIC_SKIP, HASHED_WEBP, FONT_WOFF2, MAX_MEM_PACKS, parsePack, expandManifest, lookupPack, pageKeyFromReferrer, allowColdPack, rememberPack, memPacks, memOrder, inflightPacks };',
    ctx,
    { filename: 'sw.js' }
  )
  const sw = ctx._sw
  assert.ok(sw.PACK_VER && sw.PACK_VER.length === 10, 'sw-ver.js 应当提供 10 位清单版本')
  assert.ok(listeners.install && listeners.activate && listeners.fetch, 'sw.js 应注册 install/activate/fetch')

  const rawManifest = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(site, 'assets/packs/index.json.gz'))).toString('utf8'))
  assert.equal(rawManifest.ver, sw.PACK_VER)
  const manifest = sw.expandManifest(rawManifest)

  function dispatchFetch(relPath, method = 'GET', referrer = '') {
    let responded = null
    listeners.fetch({
      request: { method, url: ORIGIN + '/' + relPath, referrer },
      respondWith(p) { responded = p },
    })
    return responded
  }
  async function fetchHandled(relPath, method = 'GET', referrer = '') {
    const p = dispatchFetch(relPath, method, referrer)
    assert.ok(p, `${relPath} 应被 SW 拦截`)
    return Promise.resolve(p)
  }

  // 1a. 稀疏引用页冷未命中大包时，不拉整包，改为单图回源并落 starside-ico-v1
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

  // 1b. 无 referrer 时，跨区大包不冷拉，但 sets/local-* 专属包允许冷拉
  assert.equal(sw.allowColdPack(manifest, 'wpn-boot', ''), false)
  assert.equal(sw.allowColdPack(manifest, 'sets', ''), true)
  assert.equal(sw.allowColdPack(manifest, 'local-dps-ranking', ''), true)

  // 1c. 高密度页冷未命中允许整包拉取，且包落盘后稀疏页也能 0 网络切片命中
  const setsBin = fs.readFileSync(path.join(site, 'assets/packs/sets.bin'))
  const setsParsed = sw.parsePack(setsBin.buffer.slice(setsBin.byteOffset, setsBin.byteOffset + setsBin.byteLength))
  const setsIcon = Object.keys(setsParsed.map)[0]
  netHits.length = 0
  const denseRes = await fetchHandled(setsIcon, 'GET', ORIGIN + '/armor-sets/index.html')
  assert.equal(denseRes.status, 200)
  assert.deepEqual(Buffer.from(await denseRes.arrayBuffer()), fs.readFileSync(path.join(site, setsIcon)))
  assert.equal(netHits.some((u) => u.includes('/assets/packs/sets.bin')), true, '高密度页冷态应拉取整包 sets.bin')

  // 包已在 starside-packs-v1 / 内存缓存时，即使是稀疏页也直接从包切片返回、零网络请求
  netHits.length = 0
  const warmSparseRes = await fetchHandled(setsIcon, 'GET', ORIGIN + '/index.html')
  assert.equal(warmSparseRes.status, 200)
  assert.deepEqual(Buffer.from(await warmSparseRes.arrayBuffer()), fs.readFileSync(path.join(site, setsIcon)))
  assert.equal(netHits.length, 0, '包已缓存后稀疏页应零网络直接切片返回')

  // 1d. 并发命中 inflightPacks 且 .bin 拉取失败时，所有在途请求都应降级单图 200，不抛错也不重复拉包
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

  // 2. dir_map 目录内未进包的哈希图：应降级进 CACHE_IMMUTABLE，第二次命中缓存不回源
  netHits.length = 0
  const miss1 = await fetchHandled('rotation/icons/deadbeef00.webp')
  assert.equal(miss1.status, 200)
  assert.equal(netHits.filter((u) => u.endsWith('deadbeef00.webp')).length, 1, '首次未进包图应回源一次')
  netHits.length = 0
  const miss2 = await fetchHandled('rotation/icons/deadbeef00.webp')
  assert.equal(miss2.status, 200)
  assert.equal(netHits.filter((u) => u.endsWith('deadbeef00.webp')).length, 0, '二次应命中 starside-ico-v1 不再回源')

  // 3. 语义名货币图标、HTML、动态 JSON 与 POST 请求全部透传不拦截
  for (const passthrough of ['assets/icons/dust.webp', 'assets/icons/coin.webp', 'weapons/index.html', 'rotation/eververse.json']) {
    assert.equal(dispatchFetch(passthrough), null, `${passthrough} 应透传不被 SW 拦截`)
  }
  assert.equal(dispatchFetch('assets/fonts/chakra-petch-600.woff2', 'POST'), null)

  // 4. caches.open() 抛错时，字体请求降级网络不炸，且 inflightPacks 不被毒化
  failCacheOpen = true
  const fontRes = await fetchHandled('assets/fonts/chakra-petch-600.woff2')
  assert.equal(fontRes.status, 200, 'caches.open 失败时字体请求应降级回源成功')
  assert.equal(Object.keys(sw.inflightPacks).length, 0, 'inflightPacks 不应残留失败句柄')
  failCacheOpen = false

  // 5. activate 清理旧版包缓存与无关桶，保留 starside-wpn-v1
  store.set('legacy-cache-v0', new Map([['x', new FakeResponse('old')]]))
  store.set('starside-wpn-v1', new Map([['keep', new FakeResponse('wpn')]]))
  await makeCache('starside-packs-v1').put(ORIGIN + '/assets/packs/wpn-boot.bin?v=00000000', new FakeResponse('stale'))
  await new Promise((resolve) => {
    listeners.activate({ waitUntil(p) { resolve(p) } })
  })
  assert.equal(claimed, true)
  assert.equal(store.has('legacy-cache-v0'), false, '无关旧桶应被清理')
  assert.equal(store.has('starside-wpn-v1'), true, '装备库数据桶应保留')
  assert.equal(store.get('starside-packs-v1').has(ORIGIN + '/assets/packs/wpn-boot.bin?v=00000000'), false, '过期包版本应被驱逐')

  // 6. LRU 内存上限生效
  for (let i = 0; i < sw.MAX_MEM_PACKS + 3; i++) {
    sw.rememberPack('p' + i, { u8: new Uint8Array(0), map: {} })
  }
  assert.equal(sw.memOrder.length, sw.MAX_MEM_PACKS)
  assert.equal(sw.memPacks.p0, undefined, '最早的包应当被 LRU 淘汰')
  assert.ok(sw.memPacks['p' + (sw.MAX_MEM_PACKS + 2)], '最新的包应当保留在内存中')
})

test('weapons boot_script disables WPN_PACKS cleanly on file:// without hanging icons', () => {
  const html = fs.readFileSync(path.join(site, 'weapons/index.html'), 'utf8')
  const m = html.match(/<script>\(function\(\)\{var V="[^"]+",C="starside-wpn-v1"[\s\S]*?<\/script>/)
  assert.ok(m, 'weapons/index.html 缺少 boot_script')
  const js = m[0].replace(/^<script>|<\/script>$/g, '')
  const appended = []
  const ctx = {
    location: { hostname: '', protocol: 'file:', href: 'file:///site/weapons/index.html', search: '' },
    window: null,
    document: {
      head: { appendChild(s) { appended.push(s.src) } },
      createElement() { return {} },
      getElementById() { return null },
    },
    URL, URLSearchParams, Promise, Uint8Array, DataView, TextDecoder, JSON, Error, setTimeout, console,
    fetch() { throw new Error('file:// should not fetch') },
  }
  ctx.window = ctx
  vm.runInNewContext(js, ctx)
  assert.equal(ctx.window.WPN_PACKS, null, 'file:// 下 WPN_PACKS 应为 null，避免 1500ms 空白占位')
  assert.ok(appended.some((s) => s.startsWith('index.js?v=')), 'file:// 应降级加载 index.js')
})

test('builds/card.js renders real catalog.json.gz into solo and set index grids with drop targets', () => {
  const cat = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(site, 'builds/catalog.json.gz'))).toString('utf8'))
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

  // 索引页声明的每一个 data-facets 属性都必须出现在渲染出的卡片上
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
  const pack = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(site, 'assets/rec/exotic-armor.json.gz'))).toString('utf8'))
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

  const dict = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(site, 'assets/pinyin-dict.json.gz'))).toString('utf8'))
  const pyCtx = { window: {} }
  vm.createContext(pyCtx)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/pinyin-match.js'), 'utf8'), pyCtx)
  const py = pyCtx.window.starsidePyInit(dict)
  assert.ok(py && typeof py.hit === 'function', 'pinyin-match.js 应通过 starsidePyInit 初始化 starsidePy')

  let ckzlHits = 0
  for (const row of spRows) {
    const names = engine.itemNames(row)
    assert.ok(names.length >= 1, 'sp-row 应拆出独立技能名数组')
    if (names.some((nm) => py.hit(nm, ['ckzl']))) ckzlHits++
  }
  assert.ok(ckzlHits > 0, 'sp-row 拆分后的独立名应能被拼音 ckzl 命中「刺客之灵」')
})

test('assets/boot.js and builds/boot.js reuse window.__ssPre without duplicate fetch and propagate errors', async () => {
  const payload = JSON.stringify({ v: 'abc12345', ver: 'abc12345', ok: 1 })
  const gz = zlib.gzipSync(Buffer.from(payload, 'utf8'))
  const gzAb = gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength)

  async function runBoot(scriptRel) {
    let netCalls = 0
    let putCalls = 0
    const cacheMap = new Map()
    const ctx = {
      URL, Promise, Uint8Array, TextDecoder, JSON, Error, Blob, Response, DecompressionStream,
      location: { hostname: 'starside.work', protocol: 'https:', href: 'https://starside.work/exotic-weapons/index.html' },
      document: { baseURI: 'https://starside.work/exotic-weapons/index.html' },
      caches: {
        async open() {
          return {
            async match(u) { return cacheMap.get(u) || null },
            async put(u, r) { putCalls++; cacheMap.set(u, r) },
            async keys() { return [...cacheMap.keys()].map((url) => ({ url })) },
            async delete(k) { cacheMap.delete(typeof k === 'string' ? k : k.url) },
          }
        },
      },
      fetch() { netCalls++; throw new Error('should not issue duplicate fetch when __ssPre exists') },
      window: null,
    }
    ctx.window = ctx
    vm.createContext(ctx)
    vm.runInContext(fs.readFileSync(path.join(site, scriptRel), 'utf8'), ctx)
    return { ctx, getNet: () => netCalls, getPut: () => putCalls }
  }

  // 1. assets/boot.js: 消费冷未命中 __ssPre（写缓存、不重复 fetch）+ 透传错误
  const a1 = await runBoot('assets/boot.js')
  const urlA = 'https://starside.work/assets/rec/demo.json.gz?v=abc12345'
  a1.ctx.window.__ssPre = { [urlA]: Promise.resolve({ b: gzAb, h: false }) }
  const dataA = await a1.ctx.window.starsideBoot.load('../assets/rec/demo.json.gz', 'abc12345')
  assert.equal(dataA.ok, 1)
  assert.equal(a1.getNet(), 0, 'assets/boot.js 应复用 __ssPre 不重复发请求')
  assert.equal(a1.getPut(), 1, '冷未命中 __ssPre 应写入 Cache API')
  assert.equal(a1.ctx.window.__ssPre[urlA], undefined, '__ssPre 消费后应清理')

  const urlAErr = 'https://starside.work/assets/rec/err.json.gz?v=abc12345'
  a1.ctx.window.__ssPre = { [urlAErr]: Promise.resolve({ e: new Error('HTTP 503') }) }
  await assert.rejects(() => a1.ctx.window.starsideBoot.load('../assets/rec/err.json.gz', 'abc12345'), /HTTP 503/)

  // 2. builds/boot.js: 消费热命中 __ssPre（跳过重复 put、不发网络）
  const b1 = await runBoot('builds/boot.js')
  const urlB = 'https://starside.work/builds/shards/s29.json.gz?v=abc12345'
  b1.ctx.window.__ssPre = { [urlB]: Promise.resolve({ b: gzAb, h: true }) }
  const dataB = await b1.ctx.window.starsideBoot.loadGz('/builds/shards/s29.json.gz?v=abc12345')
  assert.equal(dataB.ok, 1)
  assert.equal(b1.getNet(), 0, 'builds/boot.js 应复用 __ssPre 不重复发请求')
  assert.equal(b1.getPut(), 0, '热命中 __ssPre 不应重复写 Cache API')
})
