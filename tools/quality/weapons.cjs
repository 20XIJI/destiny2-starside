'use strict'
const {
  assert, fs, path, vm, zlib, site,
  test, funcSource, readGz,
} = require('./harness.cjs')

const WPN_GZ = readGz('weapons/index.json.gz')
const POOL_GZ = readGz('weapons/pool.json.gz')
const TEXT_GZ = readGz('weapons/text.json.gz')
const APP_RAW = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
const POOL_FX = POOL_GZ.fx

function fakeEl(extra) {
  return Object.assign({
    innerHTML: '', outerHTML: '', value: '', hidden: false,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => '',
    addEventListener() {}, appendChild() {}, insertBefore() {}, insertAdjacentHTML() {}, prepend() {}, remove() {},
    getBoundingClientRect: () => ({ height: 47, top: 0, left: 0, right: 100, bottom: 47, width: 100 }),
    querySelector: () => fakeEl(), querySelectorAll: () => [],
  }, extra)
}

function makeAppCtx(opts = {}) {
  const win = Object.assign({
    WPN: WPN_GZ, WPN_POOL: POOL_GZ,
    addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {}, scrollX: 0, scrollY: 0, innerHeight: 900,
  }, opts.win)
  const doc = Object.assign({
    currentScript: { src: 'http://localhost/weapons/app.js' }, activeElement: null,
    documentElement: { clientWidth: 1440, style: { setProperty() {} } },
    body: { appendChild() {} }, head: { appendChild() {} },
    createElement: () => fakeEl(), createElementNS: () => fakeEl(),
    getElementById: () => fakeEl(), querySelector: () => fakeEl(), addEventListener() {},
  }, opts.doc)
  return Object.assign({
    window: win,
    location: { href: 'http://localhost/weapons/index.html', pathname: '/weapons/index.html', search: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams, URL,
    ResizeObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {},
    console: { error() {}, warn() {}, log() {} },
    document: doc,
  }, opts.extra)
}

function weaponFns(names, deps = '') {
  const ctx = { URLSearchParams }
  vm.createContext(ctx)
  vm.runInContext(deps + names.map((n) => funcSource('weapons/app.js', n)).join('\n') +
    '\nthis.f = {' + names.map((n) => n + ':' + n).join(',') + '}', ctx)
  return ctx.f
}

test('weapons: the stat curve clamps, never extrapolates, and rounds half to even', () => {
  const { bankers, interp, shown } = weaponFns(['bankers', 'interp', 'shown'])
  assert.equal(bankers(2.5), 2)
  assert.equal(bankers(3.5), 4)
  assert.equal(bankers(2.4999), 2)
  assert.equal(bankers(-0.5), 0)
  const curve = [10, 65, 100, 90]
  assert.equal(interp(0, curve), 65, '低于第一个点不外推')
  assert.equal(interp(150, curve), 90, '高于最后一个点不外推')
  assert.equal(interp(55, curve), 78, '中间按分段线性、半数取偶：77.5 → 78')
  assert.equal(shown(150, [0, 100, [0, 0, 200, 200], 0]), 100, '先按上限截断再插值')
  assert.equal(shown(7, [0, 100, [], 1]), 7, '属性组不缩放这一项时投资值就是显示值')
})

test('weapons: the query parser keeps DIM precedence and token positions', () => {
  const deps = 'function has(list, x) { return list.indexOf(x) !== -1; }\n'
  const { tokenize, parse } = weaponFns(['normQ', 'tokenize', 'parse'], deps)
  const keys = ['is', 'perk', 'stat', 'season', 'name']
  const q = (s) => JSON.parse(JSON.stringify(parse(tokenize(s), keys), (k, v) => k === 'tok' ? undefined : v))
  assert.deepEqual(q('is:手炮 perk:萤火虫'),
    { op: 'and', xs: [{ op: 'kw', k: 'is', v: '手炮' }, { op: 'kw', k: 'perk', v: '萤火虫' }] })
  assert.deepEqual(q('is:手炮 perk:萤火虫 or perk:狂乱'),
    { op: 'or', xs: [{ op: 'and', xs: [{ op: 'kw', k: 'is', v: '手炮' }, { op: 'kw', k: 'perk', v: '萤火虫' }] },
      { op: 'kw', k: 'perk', v: '狂乱' }] }, 'and 比 or 绑得紧')
  assert.deepEqual(q('is:手炮 (perk:萤火虫 or perk:狂乱)'),
    { op: 'and', xs: [{ op: 'kw', k: 'is', v: '手炮' }, { op: 'or', xs: [{ op: 'kw', k: 'perk', v: '萤火虫' },
      { op: 'kw', k: 'perk', v: '狂乱' }] }] }, '括号分组')
  assert.deepEqual(q('-is:专家'), { op: 'not', x: { op: 'kw', k: 'is', v: '专家' } })
  assert.deepEqual(q('not is:专家'), { op: 'not', x: { op: 'kw', k: 'is', v: '专家' } })
  assert.deepEqual(q('perk:"强力首发"'), { op: 'kw', k: 'perk', v: '强力首发', q: true }, '引号值')
  assert.deepEqual(q('stat:射程:>=60'), { op: 'kw', k: 'stat', v: '射程:>=60' })
  assert.deepEqual(q('is：手炮 （perk：萤火虫）'),
    { op: 'and', xs: [{ op: 'kw', k: 'is', v: '手炮' }, { op: 'kw', k: 'perk', v: '萤火虫' }] }, '全角标点按半角认')
  assert.deepEqual(q('foo:bar'), { op: 'w', v: 'foo:bar' }, '未知关键字当裸词')
  assert.deepEqual(q('is:手炮 or'), { op: 'kw', k: 'is', v: '手炮' }, '悬空的 or 忽略')
  assert.deepEqual(q('(is:手炮'), { op: 'kw', k: 'is', v: '手炮' }, '不配对的括号忽略')
  const t = tokenize('is:手炮  perk:萤火虫')
  assert.deepEqual(JSON.parse(JSON.stringify(t.map((x) => [x.a, x.b]))), [[0, 5], [7, 15]], 'token 记着它在原文里的位置')
})

test('weapons: launcher subtypes partition the catalog by slot without narrowing the generic type', () => {
  const { v, w } = WPN_GZ
  const deps = 'var V=' + JSON.stringify(v) + ',WR=' + JSON.stringify(w) +
    ',TYPE_FACETS={};V.qt.forEach(function(e){(TYPE_FACETS[e[2]]||=[]).push(e)});\n' +
    'var W_H=0,W_SUB=2,W_EL=3,W_AMMO=4,W_SLOT=5,W_BR=6,W_TIER=8,W_FLAG=9;\n' +
    'var F_CRAFT=4,F_ENH=32,F_TIER=8,F_ADEPT=1,F_HOLO=2,F_REISSUE=64;\n'
  const { isTable } = weaponFns(['has', 'typeFacet', 'isTable'], deps)
  const table = isTable('wpn')
  for (let i = 0; i < w.length; i++) {
    const launcher = w[i][2] === 23
    const heavy = v.slot[w[i][5]] === '威能'
    assert.equal(table['榴弹发射器'](i), launcher)
    assert.equal(table['后膛榴弹发射器'](i), launcher && !heavy, w[i][1])
    assert.equal(table['弹鼓榴弹发射器'](i), launcher && heavy, w[i][1])
  }
})

test('weapons: is: reads Chinese as written and English ignoring case, spaces and hyphens', () => {
  const deps = 'function fold(s) { return String(s).toLowerCase().replace(/\\s+/g, ""); }\n' +
    'var IS = { wpn: Object.assign(Object.create(null), { 手炮: function () {}, 虚空: function () {} }) };\n' +
    'var IS_ALIAS = Object.assign(Object.create(null), { armor: Object.assign(Object.create(null), { 胸部护甲: "胸甲", 腿部护甲: "腿甲" }) });\n' +
    'var ISEN = { wpn: Object.assign(Object.create(null), { handcannon: "手炮", void: "虚空" }) };\n'
  const { isKey, bareIs } = weaponFns(['enFold', 'isKey', 'bareIs'], deps)
  assert.equal(isKey('wpn', '手炮'), '手炮')
  assert.equal(isKey('wpn', 'HandCannon'), '手炮')
  assert.equal(isKey('wpn', 'hand-cannon'), '手炮')
  assert.equal(isKey('wpn', 'Hand Cannon'), '手炮', 'is:"Hand Cannon" 引号里的空格')
  assert.equal(isKey('wpn', 'toString'), '', '两张表都不带原型')
  assert.ok(bareIs('wpn', 'Void'), '裸词恰好是一个 is: 值（英文也算）时按 is: 算')
  assert.equal(bareIs('wpn', '虚'), null, '半个值照旧按字面搜')
  assert.equal(bareIs('wpn', '虚空', true), null, '加了引号照字面搜')
  for (const name of ['isTable', 'enTable']) {
    assert.match(funcSource('weapons/app.js', name), /var t = Object\.create\(null\);/, name)
  }
})

test('weapons: clicking a condition swaps it inside its exclusive group and leaves the query well-formed', () => {
  const deps = 'function has(list, x) { return list.indexOf(x) !== -1; }\n' +
    'var S = { scope: "wpn" };\n' +
    'var GROUPS = { wpn: { slot: ["is:主手", "is:副手", "is:威能"], ty: ["is:手炮", "is:脉冲步枪"] } };\n' +
    'function isKey(scope, v) { return v; }\n' +
    'function bareIs(scope, v, quoted) { return !quoted && /^(主手|副手|威能|手炮|脉冲步枪)$/.test(v); }\n'
  const { toggled, cutQuery } = weaponFns(['normQ', 'tokenize', 'tokKey', 'inGroup', 'cutQuery', 'toggled'], deps)
  assert.equal(toggled('', 'is:主手', 'slot'), 'is:主手')
  assert.equal(toggled('is:主手', 'is:副手', 'slot'), 'is:副手', '同组换掉')
  assert.equal(toggled('is:副手 is:手炮', 'is:脉冲步枪', 'ty'), 'is:副手 is:脉冲步枪', '别的组不动')
  assert.equal(toggled('is:副手', 'is:副手', 'slot'), '', '再点一次取消')
  assert.equal(toggled('主手 perk:萤火虫', 'is:副手', 'slot'), 'perk:萤火虫 is:副手', '按 is: 算的裸词也属于这一组')
  assert.equal(toggled('is:主手', 'is:手炮', null), 'is:主手 is:手炮', '没有组就只加')
  assert.equal(toggled('-is:主手', 'is:副手', 'slot'), '-is:主手 is:副手', '排除的不算这一组的值')
  assert.equal(toggled('-is:手炮 perk:萤火虫', 'is:手炮', 'ty'), 'perk:萤火虫 is:手炮', '点被排除的值是把排除换成它')
  assert.equal(toggled('is:主手 or is:副手', 'is:威能', 'slot'), 'is:威能', '同组的 or 一起换掉，不留悬空的 or')
  assert.equal(toggled('is：主手 perk:萤火虫', 'is:威能', 'slot'), 'perk:萤火虫 is:威能', '全角冒号照样认')
  assert.equal(cutQuery('(is:主手 or is:副手) perk:a', tokenizeAll('(is:主手 or is:副手) perk:a', 0, 1)), 'perk:a', '括号里的都去掉，空括号一起去')
  assert.equal(cutQuery('(perk:a or is:副手)', tokenizeAll('(perk:a or is:副手)', 1)), '(perk:a)', '括号里剩一个，or 与括号内侧的空白收干净')
  assert.equal(cutQuery('is:主手 perk:a', []), 'is:主手 perk:a')
  function tokenizeAll(q, ...at) {
    const { tokenize } = weaponFns(['normQ', 'tokenize'])
    const kws = tokenize(q).filter((t) => t.t === 'kw')
    return at.map((k) => kws[k])
  }
})

test('weapons: quoted frame: and source: match the whole name, unquoted ones match a part', () => {
  const { matchesName } = weaponFns(['matchesName'], '')
  assert.equal(matchesName(false, '熔炉竞技场行动', '熔炉竞技场'), true, '不加引号：包含')
  assert.equal(matchesName(true, '熔炉竞技场行动', '熔炉竞技场'), false, '加引号：整名')
  assert.equal(matchesName(true, '熔炉竞技场', '熔炉竞技场'), true)
  const deps = 'function has(list, x) { return list.indexOf(x) !== -1; }\n'
  const { tokenize, tokKey } = weaponFns(['normQ', 'tokenize', 'tokKey'], deps +
    'var S = { scope: "wpn" };\nfunction isKey() { return ""; }\nfunction bareIs() { return null; }\n')
  assert.equal(tokKey(tokenize('source:"仄"')[0]), 'source:"仄"')
  assert.equal(tokKey(tokenize('source:仄')[0]), 'source:仄')
})

test('weapons: source: ignores quotes, parentheses and spaces on both sides', () => {
  const deps = 'function fold(s) { return String(s).toLowerCase().replace(/\\s+/g, ""); }\n'
  const { stripQueryDelimiters } = weaponFns(['stripQueryDelimiters'], deps)
  assert.equal(stripQueryDelimiters('“飞狼再临”任务'), stripQueryDelimiters('飞狼再临任务'))
  assert.equal(stripQueryDelimiters('永恒沙漠（史诗）'), stripQueryDelimiters('永恒沙漠史诗'))
  assert.equal(stripQueryDelimiters('3v3 多人竞技'), stripQueryDelimiters('3v3多人竞技'))
  assert.notEqual(stripQueryDelimiters('永恒沙漠（史诗）'), stripQueryDelimiters('永恒沙漠'))
})

test('weapons: multi-source items match each source independently and format cleanly', () => {
  const deps = 'var V = { src: ["忠诚纪念碑", "萨瓦拉", "枪匠"] };\n' +
    'function fold(s) { return String(s).toLowerCase().replace(/\\s+/g, ""); }\n'
  const { srcsOf, srcOf, matchesName, stripQueryDelimiters } = weaponFns(['srcsOf', 'srcOf', 'matchesName', 'stripQueryDelimiters'], deps)
  const single = [0, '', 0, 0, 0, 0, 0, 0, 0, 0, '', '', 0, 0]
  const multi = [0, '', 0, 0, 0, 0, 0, 0, 0, 0, '', '', 0, [0, 1]]
  const none = [0, '', 0, 0, 0, 0, 0, 0, 0, 0, '', '', 0, -1]

  assert.deepEqual([...srcsOf(single, 13)], ['忠诚纪念碑'])
  assert.equal(srcOf(single, 13), '忠诚纪念碑')

  assert.deepEqual([...srcsOf(multi, 13)], ['忠诚纪念碑', '萨瓦拉'])
  assert.equal(srcOf(multi, 13), '忠诚纪念碑 · 萨瓦拉')

  assert.deepEqual([...srcsOf(none, 13)], [])
  assert.equal(srcOf(none, 13), '')

  const matchSource = (r, at, q, v) => srcsOf(r, at).some((s) => matchesName(q, stripQueryDelimiters(s), stripQueryDelimiters(v)))
  assert.equal(matchSource(multi, 13, true, '忠诚纪念碑'), true, '多来源武器全等匹配首个来源')
  assert.equal(matchSource(multi, 13, true, '萨瓦拉'), true, '多来源武器全等匹配第二个来源')
  assert.equal(matchSource(multi, 13, true, '枪匠'), false, '多来源武器不匹配未包含的来源')
  assert.equal(matchSource(multi, 13, false, '忠诚'), true, '多来源武器模糊匹配')

  const { valuesOf } = weaponFns(['valuesOf', 'srcsOf'], deps +
    'var S = { scope: "wpn" };\nvar WR = [' + JSON.stringify(multi) + '];\nvar W_SRC = 13, A_SRC = 9;\nfunction frameOf() { return [""]; }\nfunction setSrc() { return ""; }\n')
  assert.deepEqual([...valuesOf('source', 0)], ['忠诚纪念碑', '萨瓦拉'], '筛选栏 valuesOf 返回全部独立来源')
})

test('weapons: index.json.gz sources list contains no boilerplate or unparsed tags', () => {
  const srcs = WPN_GZ.v.src
  assert.equal(srcs.includes('随机特性：此物品无法从收藏品再次获取。'), false, 'V.src 包含 manifest 占位符')
  for (const s of srcs) {
    assert.equal(s.includes('{src|'), false, 'V.src 未脱出标记: ' + s)
    assert.equal(s.includes('\\'), false, 'V.src 包含反斜杠: ' + s)
  }
})

test('weapons: no two functions in app.js or pvp.js share a name', () => {
  for (const rel of ['weapons/app.js', 'weapons/pvp.js']) {
    const text = fs.readFileSync(path.join(site, rel), 'utf8')
    const names = [...text.matchAll(/function (\w+)\s*\(/g)].map((m) => m[1])
    const dup = names.filter((n, i) => names.indexOf(n) !== i)
    assert.deepEqual(dup, [], rel + ' 同名函数后写的会整个盖掉前一个')
  }
})

test('weapons: card grades step in three brightnesses and only the grade itself is marked', () => {
  const deps = 'function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }\n'
  const { gradeStep, gradeMarks } = weaponFns(['gradeStep', 'gradeMarks'], deps)
  for (const [tok, step] of [['S', 1], ['A', 1], ['B', 2], ['C', 2], ['D', 3], ['F', 3],
    ['T0', 1], ['T0.5', 1], ['T1', 2], ['T1.5', 2], ['T2', 3], ['T3', 3]]) {
    assert.equal(gradeStep(tok), step, tok)
  }
  assert.equal(gradeMarks('清怪T0 输出T1.5 高难T3', false),
    '清怪<b class="tg tg-1">T0</b> 输出<b class="tg tg-2">T1.5</b> 高难<b class="tg tg-3">T3</b>')
  assert.equal(gradeMarks('S', true), '<b class="tg tg-1">S</b>', 'Aegis 只有一个字母')
  assert.equal(gradeMarks('PVP', false), 'PVP', '不是档位的字不动')
  assert.equal(gradeMarks('特殊用途', false), '特殊用途')
  assert.equal(gradeMarks('T0（旧）', false), '<b class="tg tg-1">T0</b>（旧）', '括号里的备注不动')
})

test('weapons: every syntax row parses into known keywords', () => {
  const grab = (name) => {
    const m = new RegExp('var ' + name + ' = (\\[[\\s\\S]*?\\]);').exec(APP_RAW)
    assert.notEqual(m, null, 'app.js 里找不到 ' + name)
    return vm.runInNewContext(m[1])
  }
  const keys = grab('KEYS_WPN').concat(grab('KEYS_ARMOR'))
  const deps = 'function has(list, x) { return list.indexOf(x) !== -1; }\n'
  const { tokenize } = weaponFns(['normQ', 'tokenize'], deps)
  const samples = grab('SYNTAX_OPS').map((r) => r[3]).concat(grab('SYNTAX_KEYS').map((r) => r[0]))
  for (const s of samples) {
    for (const t of tokenize(s)) {
      if (t.t === 'kw') { assert.ok(keys.includes(t.k), s + ' 里的 ' + t.k + ': 不是关键字') }
    }
  }
})

test('weapons: perk1/perk2 match fixed trait columns 1 and 2 while col1-col5 match panel columns', () => {
  const deps = [
    'function has(list, x) { return list.indexOf(x) !== -1; }',
    'var W_NAME=1,W_BR=6,W_SSN=7,W_SRC=13,R_TRAIT=1,R_ORIGIN=2,P_NAME=1;',
    'var WR=[[1,"枪甲",0,0,0,0,0,29,5,0,0,0,0,-1,"",0,0],[2,"枪乙",0,0,0,0,0,29,5,0,0,0,0,-1,"",1,1],[3,"枪丙",0,0,0,0,0,29,5,0,0,0,0,-1,"",2,2]];',
    'var AR=[],SR=[],REPS={wpn:[0,1,2],armor:[],sets:[]},V={br:{}},T=null,hayCache={};',
    'var P={p:[[10,"枪管A"],[11,"弹匣B"],[12,"治疗弹匣"],[13,"狂乱"],[14,"墓碑"],[15,"连锁反应"],[16,"加速突击"]],L:[[[0,0]],[[1,0]],[[2,0]],[[3,0]],[[4,0]],[[5,0]],[[6,0]],[[2,0],[3,0]]],w:[' +
      '[0,[],[[0,0,0],[1,0,1],[2,1,2],[3,1,3],[4,2,6]]],' +
      '[0,[],[[0,0,0],[1,0,1],[2,1,3],[3,1,2],[4,2,6]]],' +
      '[0,[],[[0,0,0],[1,0,1],[2,1,7],[3,1,4],[4,2,6]]]' +
    '],s:[]};',
    'function poolRow(i){return P.w[i];}',
    'function cellsOf(col){return P.L[col[2]];}',
    'function shownPlug(cell){return cell[1]||cell[0];}',
    'function plugName(p){return P.p[p][P_NAME];}',
    'function bareIs(){return null;}',
    'function isIn(){return false;}',
    'function enOf(){return "";}',
    'function pyName(){return false;}',
    'function pyItem(){return false;}',
    'function pyMatch(){return false;}',
    'function anyPyMatch(){return false;}',
    'function frameOf(){return [""];}',
    'function srcsOf(){return [];}',
    'function named(){return false;}',
    'function srcFold(s){return s;}',
    'function cmp(){return false;}',
    'function hay(){return "";}',
    'function foldedTexts(){return "";}',
    'function defaultStat(){return -1;}',
    'function statIndex(){return -1;}',
  ].join('\n')
  const { tokenize, parse, run } = weaponFns(
    ['normQ', 'tokenize', 'parse', 'fold', 'cached', 'perkNames', 'colPerkNames', 'test', 'kw', 'run'],
    deps
  )
  const keys = ['perk', 'perk1', 'perk2', 'col1', 'col2', 'col3', 'col4', 'col5', 'origintrait']
  const q = (s) => Array.from(run('wpn', parse(tokenize(s), keys)))
  assert.deepEqual(q('perk1:治疗弹匣 perk2:狂乱'), [0], 'perk1/perk2 应严格匹配各自特性栏，不自动换列')
  assert.deepEqual(q('perk1:狂乱 perk2:治疗弹匣'), [1], '反写只命中反序武器')
  assert.deepEqual(q('(perk1:治疗弹匣 or perk1:墓碑) (perk2:狂乱 or perk2:墓碑)'), [0, 2], '括号组相与时各自按固定特性栏匹配')
  assert.deepEqual(q('perk1:墓碑'), [], 'perk1 不应命中只在第 2 特性栏出现的词条')
  assert.deepEqual(q('perk2:墓碑'), [2], 'perk2 应命中第 2 特性栏词条')
  assert.deepEqual(q('-perk1:墓碑'), [0, 1, 2], '-perk1 只排除第 1 特性栏含该词条的武器')
  assert.deepEqual(q('-perk2:墓碑'), [0, 1], '-perk2 排除第 2 特性栏含该词条的武器')
  assert.deepEqual(q('not (perk1:治疗弹匣 perk2:狂乱)'), [1, 2], '对组合取反只排除正序命中项')
  assert.deepEqual(q('perk1:治疗弹匣 -perk2:墓碑'), [0], '正向 perk1 与否定 perk2 各自按固定特性栏判定')
  assert.deepEqual(q('col3:治疗弹匣 col4:狂乱'), [0], 'col3/col4 固定列不换列')
  assert.deepEqual(q('col3:狂乱 col4:治疗弹匣'), [1], 'col3/col4 反写只命中反序枪')
  assert.deepEqual(q('col1:枪管A col2:弹匣B col5:加速突击'), [0, 1, 2], 'col1/col2/col5 固定匹配对应栏')
})

test('weapons: Spread Shot HC and Heavy Burst Shotgun use 1.2x ADS scalar and effectiveZoomScale scales Zoom display', () => {
  const grabObj = (name) => {
    const m = new RegExp('var ' + name + ' = (\\{[\\s\\S]*?\\n  \\});').exec(APP_RAW)
    assert.notEqual(m, null, 'app.js 里找不到 ' + name)
    return 'var ' + name + ' = ' + m[1] + ';\n'
  }
  const deps = grabObj('TYPE_EN') + grabObj('FRAME_EN') + grabObj('RANGE') + grabObj('ZOOM_OVERRIDES') +
    grabObj('EXOTIC_RANGES') + grabObj('NO_FALLOFF_FRAMES') + grabObj('RANGE_FRAME_ALIAS') +
    'var PVP = null;\n'
  const { rangeMeters, displayStatVal } = weaponFns(
    ['frameKey', 'rangeCurve', 'rangeMeters', 'displayStatVal'],
    deps
  )
  const spread = rangeMeters('手炮', '散射', 50, { intrinsicHash: 2427219599 })
  assert.equal(spread.zoom, 1.2, '散射手炮应使用 1.2x 开镜倍率')
  assert.ok(Math.abs(spread.ads - spread.hip * 1.2) < 1e-6)
  const hbShotgun = rangeMeters('霰弹枪', '重型点射', 50, { intrinsicHash: 3923638944 })
  assert.equal(hbShotgun.zoom, 1.2, '重型点射霰弹应使用 1.2x 开镜倍率')
  assert.ok(Math.abs(hbShotgun.ads - hbShotgun.hip * 1.2) < 1e-6)
  const lfr = rangeMeters('线性融合步枪', '精密框架', 50)
  assert.equal(lfr.zoom, 2.5, '线性融合步枪保持 2.5x')
  const sniper = rangeMeters('狙击步枪', '适配框架', 50)
  assert.equal(sniper.zoom, 4.5, '狙击步枪保持 4.5x')
  assert.equal(displayStatVal({ effectiveZoomScale: 1.1 }, { name: '变焦', value: 14 }), 15.4)
  assert.equal(displayStatVal({ effectiveZoomScale: 1.1 }, { name: '射程', value: 60 }), 60)
})

test('weapons: armor sets support pinning and split-view rail rendering', () => {
  const deps = 'function has(list, x) { return list.indexOf(x) !== -1; }\n' +
    'function esc(s) { return String(s); }\n' +
    'function pathImg(p) { return "<img src=\\"" + p + "\\">"; }\n' +
    'var T_H=0,T_NAME=1,T_SRC=3,T_KIND=4,T_SSN=5,T_FX=7;\n' +
    'var WR=[[10,"枪"]],AR=[[20,"甲"]],SR=[[30,"套装","Set","发射基地","目的地","S29","标签",[["两件",2,"a.webp"]]]];\n' +
    'var S={scope:"sets",q:""},pins=["t:30"];\n'
  const { pinKey, isPinned, railRow } = weaponFns(
    ['rowsOf', 'pinKey', 'isPinned', 'setSrc', 'link', 'railRow'], deps)
  assert.equal(pinKey('sets', 0), 't:30')
  assert.equal(isPinned('sets', 0), true)
  const html = railRow('sets', 0, 0)
  assert.match(html, /套装/)
  assert.match(html, /发射基地 · S29/)
  assert.match(html, /data-scope="sets"/)
})

test('weapons: group flags match holo/adept reps, mid-token parens stay intact, and perk text searches T.H/T.axs/T.au', () => {
  const deps = 'function has(list, x) { return list.indexOf(x) !== -1; }\n' +
    'var W_H=0,W_NAME=1,W_SUB=2,W_EL=3,W_AMMO=4,W_SLOT=5,W_BR=6,W_SSN=7,W_TIER=8,W_FLAG=9,W_REP=15,W_FAM=16;\n' +
    'var F_CRAFT=4,F_ENH=32,F_TIER=8,F_ADEPT=1,F_HOLO=2,F_REISSUE=64;\n' +
    'var WR=[[1,"召唤灵师",1,1,1,0,0,29,5,0,0,0,0,0,0,0,0],[2,"召唤灵师（专家）",1,1,1,0,0,29,5,F_ADEPT|F_HOLO,0,0,0,0,0,0,0]];\n' +
    'var AR=[],SR=[],TYPE_FACETS={},V={qt:[],ty:{1:["手炮"]},el:{1:["烈日"]},am:{1:["主弹药"]},slot:["主手"],rar:{5:"传说"},br:{},afam:[],fam:[[0,1]]},pins=[];\n' +
    'var GRP_FLAG={0:F_ADEPT|F_HOLO};\nfunction typeFacet(){return null;}\n'
  const { isTable, tokenize, fold } = weaponFns(['has', 'typeFacet', 'isTable', 'normQ', 'tokenize', 'fold'], deps)
  const tbl = isTable('wpn')
  assert.equal(tbl['全息'](0), true, 'rep inherits holofoil bit from member via GRP_FLAG')
  assert.equal(tbl['专家'](0), true, 'rep inherits adept bit from member via GRP_FLAG')
  const toks = tokenize('name:召唤灵师（专家） (is:手炮 or is:脉冲)')
  assert.equal(toks[0].t, 'kw')
  assert.equal(toks[0].v, '召唤灵师(专家)')
  assert.equal(toks[1].t, '(')
  assert.equal(fold('召唤灵师（专家）'), fold(toks[0].v))

  const searchDeps = 'var T={pd:[""],ps:[0],H:["<p>命中目标触发<b>灼烧</b></p>"],axs:{0:[["独有"], "<p>虚空手雷充能</p>"]},ap:{0:[["特性A","", "官方说明"]]},au:{0:[["Aegis",[["","S"]],[ "<p>主版本</p>"]]],2:[["LGpig",[["","T0"]],[ "<p>旧版本</p>"]]]}};\n' +
    'var WR=[[1,"无声",1,1,1,0,0,29,5,0,0,0,0,0,0,0,0],[2,"无声(S26)",1,1,1,0,0,26,5,0,0,0,0,0,0,1,0],[3,"无声26Rep",1,1,1,0,0,26,5,0,0,0,0,0,0,2,0]];\n' +
    'WR[0][16]=0;WR[2][16]=0;\n' +
    'var V={fam:[[0,1,2]]},W_REP=15,W_FAM=16,W_SSN=7,AUTHOR={Aegis:"Aegis",LGpig:"小棒猪"},AUTHOR_NOTE={Aegis:"顶级速通大神，理解偏速通",LGpig:"很小很小的棒猪，更符合国内理解"},hayCache={};\n' +
    'function esc(s){return String(s);} function fold(s){return String(s).toLowerCase().replace(/\\s+/g,"");}\n' +
    'function cached(k,fn){return fn();} function poolRow(){return [0,0,[["cols",[["0",[0]]]]]];} function cellsOf(c){return c[1];} function shownPlug(c){return c[0];} function chipHtml(c){return c[0];}\n'
  const { foldedTexts, weaponSays, saysHtml } = weaponFns(['plainHtml', 'foldedTexts', 'weaponSays', 'saysHtml'], searchDeps)
  assert.ok(foldedTexts(0).includes('灼烧'), 'foldedTexts searches stripped T.H[T.ps[p]]')
  const says = weaponSays(0)
  assert.equal(says.length, 2, 'cross-season missing author filled from V.fam')
  const html = saysHtml(says)
  assert.match(html, /S26 版/)
  assert.match(html, /顶级速通大神，理解偏速通/)
  assert.match(html, /很小很小的棒猪，更符合国内理解/)
  const longHtml = saysHtml([
    ['LGpig', [['', '输出工具枪'], ['清怪', 'T1（火伤场景更合适）'], ['', '割草、超能回转']], ['<p>测试</p>']],
  ])
  assert.match(longHtml, /<b class="is-txt">输出工具枪<\/b>/)
  assert.match(longHtml, /<b><span class="dim">清怪<\/span>T1<span class="aft">（火伤场景更合适）<\/span><\/b>/)
  assert.match(longHtml, /<b class="is-txt">割草、超能回转<\/b>/)
})
test('weapons: card, detail swap, resetroll, hoverRaf cancellation, and focusin/focusout invariants', () => {
  const appSrc = APP_RAW
    .replace(/\}\(\)\);\s*$/, 'window.__WPN_TEST = { S, card, weaponDetail, armorDetail, setDetail, factsHtml, defaultRoll, sameRoll, rollOf, renderDetail, renderBrowse, poolReady, textReady, getDetailKey: () => detailKey, getHoverRaf: () => hoverRaf, setHoverRaf: (id) => { hoverRaf = id } };\n}());\n')
  const docListeners = {}
  const canceledRafs = []
  let focusedSel = null
  const detailBox = {
    innerHTML: '',
    contains(el) { return el === activeBtn },
    querySelector(sel) {
      if (sel === '.pvp-stats') return null
      focusedSel = sel
      return { focus() {} }
    },
  }
  const activeBtn = {
    closest(sel) {
      if (sel !== '[data-act]') return null
      return {
        getAttribute(attr) {
          return { 'data-act': 'perk', 'data-col': '2', 'data-plug': '42' }[attr] ?? null
        },
      }
    },
  }
  const bodyEl = {
    innerHTML: '',
    appendChild() {},
    querySelector(sel) { return sel === '.wpn-detail' ? detailBox : null },
  }
  const ctx = makeAppCtx({
    win: { WPN_TEXT: TEXT_GZ },
    doc: {
      getElementById: (id) => id === 'find' ? fakeEl({ outerHTML: '<ol class="wpn-grid skel"></ol>', lastElementChild: {}, querySelector: (s) => s === '.wpn-body' ? bodyEl : fakeEl() }) : { getAttribute: () => '0 0 36 18' },
      querySelector: (s) => fakeEl({ outerHTML: '<ol class="wpn-grid skel"></ol>', lastElementChild: {}, querySelector: (sel) => (s === '#find' && sel === '.wpn-body') ? bodyEl : fakeEl() }),
      addEventListener(type, fn) { docListeners[type] = fn },
    },
    extra: {
      requestAnimationFrame: () => 77,
      cancelAnimationFrame: (id) => { canceledRafs.push(id) },
      console,
    },
  })
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__WPN_TEST
  T.poolReady()
  T.textReady()

  T.S.scope = 'armor'
  assert.match(T.card(0, 0), /class="wpn-card is-exo"/)

  T.S.scope = 'wpn'
  const rareIdx = WPN_GZ.w.findIndex((r) => r[8] === 4)
  const exoIdx = WPN_GZ.w.findIndex((r) => r[8] === 6)
  assert.ok(rareIdx >= 0 && exoIdx >= 0)
  for (const idx of [0, rareIdx, exoIdx]) {
    const fh = T.factsHtml(idx)
    assert.doesNotMatch(fh, /toggle (?:leg|exo)|data-el=/)
  }

  const defHtml = T.weaponDetail(0, false)
  assert.doesNotMatch(defHtml, /data-act="resetroll"/)
  assert.doesNotMatch(defHtml, /class="wpn-one swap"/)
  const roll = T.rollOf(0)
  roll.cat = 1
  const dirtyHtml = T.weaponDetail(0, true)
  assert.match(dirtyHtml, /<button type="button" class="op is-sm" data-act="resetroll">重置配置<\/button>/)
  assert.match(dirtyHtml, /class="wpn-one swap"/)
  delete T.S.rolls[WPN_GZ.w[0][0]]

  T.S.scope = 'wpn'
  T.S.sel = 0
  T.renderBrowse()
  assert.equal(T.getDetailKey(), '')
  T.setHoverRaf(99)
  ctx.document.activeElement = activeBtn
  T.renderDetail()
  assert.ok(canceledRafs.includes(99), 'renderDetail must cancel pending hoverRaf')
  assert.doesNotMatch(detailBox.innerHTML, /class="wpn-one swap"/, 'first open from browse does not replay swap')
  assert.equal(focusedSel, '[data-act="perk"][data-col="2"][data-plug="42"]')
  T.renderDetail()
  assert.doesNotMatch(detailBox.innerHTML, /class="wpn-one swap"/, 'same-weapon local click must not replay swap')
  T.S.sel = 1
  T.renderDetail()
  assert.match(detailBox.innerHTML, /class="wpn-one swap"/, 'switching weapons in split view plays swap')

  let matchesFocusVisible = false
  const perkTarget = {
    matches: (s) => s === ':focus-visible' && matchesFocusVisible,
    closest(s) { return s === '[data-act]' ? this : null },
    getAttribute(k) { return { 'data-act': 'perk', 'data-col': '0', 'data-plug': '1' }[k] || null },
    getBoundingClientRect: () => ({ left: 10, right: 40, top: 10, bottom: 40 }),
  }
  T.S.hoverPlug = null
  docListeners.focusin({ target: perkTarget })
  assert.equal(T.S.hoverPlug, null, 'pointer mousedown focusin without :focus-visible must not trigger hover preview')

  matchesFocusVisible = true
  docListeners.focusin({ target: perkTarget })
  assert.equal(T.S.hoverPlug && T.S.hoverPlug.col, 0, 'keyboard :focus-visible focusin triggers hover preview')
  assert.equal(T.S.hoverPlug && T.S.hoverPlug.plug, 1, 'keyboard :focus-visible focusin triggers hover preview')
  docListeners.focusout({ target: {} })
  assert.equal(T.S.hoverPlug && T.S.hoverPlug.plug, 1, 'unrelated focusout must not clear active hover preview')
  docListeners.focusout({ target: perkTarget })
  assert.equal(T.S.hoverPlug, null, 'blurring the focused perk clears hover preview')
})

test('weapons: PvP simulator, pool.fx, exotic overrides, and FX align with godroll.tv', () => {
  const appSrc = APP_RAW
    .replace(/\}\(\)\);\s*$/, 'poolReady(); textReady(); pvpReady(); window.__PVP_TEST = Object.assign({ S, WR, BY_HASH, V, P, HSTAT, SIDX, PIDX, typeName, handlingTimes, rollOf, defaultRoll, compute, plugButton, plugName, cellsOf, shownPlug, poolRow, fxDmgOf, fxAll, hasPerkBadge, perkSteps, perkStepOf, perkSpec, resolveAmmoSpec }, PVP);\n}());\n')
  const pvpSrc = fs.readFileSync(path.join(site, 'weapons/pvp.js'), 'utf8')
  const ctx = makeAppCtx({
    win: { WPN_TEXT: TEXT_GZ },
    extra: { console },
  })
  vm.runInNewContext(pvpSrc, ctx)
  vm.runInContext(appSrc, ctx)
  const T = ctx.window.__PVP_TEST
  const pickByName = (i, ci, pat) => {
    for (const c of T.cellsOf(T.poolRow(i)[2][ci])) {
      const p = T.shownPlug(c)
      if (T.plugName(p).includes(pat)) return p
    }
    throw new Error(`Missing perk matching ${pat} in col ${ci}`)
  }
  const cleanRoll = (i) => {
    const roll = T.rollOf(i)
    roll.mw = ''; roll.mod = -1; roll.cat = 0; roll.t = 1
    T.poolRow(i)[2].forEach((col, ci) => { roll.sel[ci] = T.shownPlug(T.cellsOf(col)[0]) })
    return roll
  }

  const iLt = T.BY_HASH.wpn['3813721211']
  const ltClean = T.pvpView(iLt, T.compute(iLt, cleanRoll(iLt)))
  assert.equal(ltClean.ttk.toFixed(2), '0.92')
  assert.equal(ltClean.kill, '6 精准，1 直击')
  assert.equal(ltClean.acc, 86)
  assert.equal(ltClean.dispRpm, 390)
  assert.equal(ltClean.bodyDmg.toFixed(2), '22.00')
  assert.equal(ltClean.headDmg.toFixed(2), '36.45')
  assert.equal(ltClean.rm.hip.toFixed(2), '19.30')
  assert.equal(ltClean.rm.ads.toFixed(2), '32.81')
  assert.equal(ltClean.rs.toFixed(2), '2.65')
  assert.equal(ltClean.handCur.ready.toFixed(2), '0.38')
  assert.equal(ltClean.handCur.stow.toFixed(2), '0.36')
  assert.equal(ltClean.handCur.ads.toFixed(2), '0.35')

  T.S.pvpStat = 50
  const ltWs50 = T.pvpView(iLt, T.compute(iLt, cleanRoll(iLt)))
  assert.equal(ltWs50.bodyDmg.toFixed(2), '22.00')
  assert.ok(Math.abs(ltWs50.rs - ltClean.rs * 0.95) < 1e-6)
  T.S.pvpStat = 150
  const ltWs150 = T.pvpView(iLt, T.compute(iLt, cleanRoll(iLt)))
  assert.equal(ltWs150.kill, '5 精准，2 直击')
  assert.equal(ltWs150.acc, 71)
  assert.equal(ltWs150.bodyDmg.toFixed(2), '22.55')
  assert.equal(ltWs150.headDmg.toFixed(2), '37.36')
  T.S.pvpStat = 200
  const ltWs200 = T.pvpView(iLt, T.compute(iLt, cleanRoll(iLt)))
  assert.equal(ltWs200.bodyDmg.toFixed(2), '23.10')
  assert.equal(ltWs200.headDmg.toFixed(2), '38.27')
  T.S.pvpStat = 0

  const iEc = T.BY_HASH.wpn['1886840007']
  const rollEc = T.rollOf(iEc)
  rollEc.sel[2] = pickByName(iEc, 2, '元素电容')
  const ecHash = String(T.P.p[rollEc.sel[2]][0])
  const ecBaseRes = T.compute(iEc, rollEc)
  const ecCell = T.cellsOf(T.poolRow(iEc)[2][2]).find((c) => T.shownPlug(c) === rollEc.sel[2])
  assert.match(T.plugButton(2, ecCell, {}, true, false, 'Primary', ecBaseRes), /class="perk-stack-badge deactivated"/)
  T.S.perkStep[ecHash] = 0
  const ecSolar = T.compute(iEc, rollEc)
  assert.ok(ecSolar.byStat[T.HSTAT[4188031367]].value > ecBaseRes.byStat[T.HSTAT[4188031367]].value)
  assert.match(T.plugButton(2, ecCell, {}, true, false, 'Primary', ecSolar), /element-badge.*element-icon/)
  T.S.perkStep[ecHash] = 1
  const ecArc = T.compute(iEc, rollEc)
  assert.ok(ecArc.byStat[T.HSTAT[943549884]].value > ecBaseRes.byStat[T.HSTAT[943549884]].value)
  delete T.S.perkStep[ecHash]

  const iGh = T.BY_HASH.wpn['214545213']
  const ghDef = T.pvpView(iGh, T.compute(iGh, T.rollOf(iGh)))
  assert.equal(ghDef.ttk.toFixed(2), '0.80')
  assert.equal(ghDef.kill, '8 精准，1 直击')
  assert.equal(ghDef.acc, 89)
  assert.equal(ghDef.bodyDmg.toFixed(2), '15.50')
  assert.equal(ghDef.headDmg.toFixed(2), '27.21')
  assert.equal(ghDef.dispRpm, 600)
  const rollGh = T.rollOf(iGh)
  rollGh.sel[3] = pickByName(iGh, 3, '狂暴')
  const rampHash = String(T.P.p[rollGh.sel[3]][0])
  assert.equal(T.pvpView(iGh, T.compute(iGh, rollGh)).showPerks.length, 0)
  T.S.perkStep[rampHash] = 2
  const ghRamp = T.pvpView(iGh, T.compute(iGh, rollGh))
  assert.equal(ghRamp.ttk.toFixed(2), '0.60')
  assert.equal(ghRamp.kill, '6 精准，1 直击')
  assert.equal(ghRamp.bodyDmg.toFixed(2), '20.62')
  delete T.S.perkStep[rampHash]
  const iKc = T.BY_HASH.wpn['3332538050']
  const rollKc = T.rollOf(iKc)
  rollKc.sel[3] = pickByName(iKc, 3, '杀戮弹匣')
  const ghKc = T.pvpView(iKc, T.compute(iKc, rollKc))
  assert.equal(ghKc.ttk.toFixed(2), '0.60')
  assert.equal(ghKc.bodyDmg.toFixed(2), '19.38')
  assert.equal(ghKc.showPerks[0].name, '杀戮弹匣')
  rollGh.sel[3] = pickByName(iGh, 3, '目标锁定')
  const ghTl = T.pvpView(iGh, T.compute(iGh, rollGh))
  assert.equal(ghTl.showPerks[0].name, '目标锁定')

  const iFus = T.BY_HASH.wpn['2290416']
  const rollFus = cleanRoll(iFus)
  rollFus.sel[1] = pickByName(iFus, 1, '加速线圈')
  rollFus.sel[3] = pickByName(iFus, 3, '脆弱专注')
  const fusAcc = T.pvpView(iFus, T.compute(iFus, rollFus))
  assert.equal(fusAcc.ttk.toFixed(2), '1.13')
  assert.equal(fusAcc.kill, '4 发弹丸')
  assert.equal(fusAcc.bodyDmg.toFixed(2), '76.08')
  assert.equal(fusAcc.dispRpm, 967)
  assert.equal(fusAcc.flatBadges[0].dmgIncrease, false)
  rollFus.sel[1] = pickByName(iFus, 1, '液态线圈')
  const fusLiq = T.pvpView(iFus, T.compute(iFus, rollFus))
  assert.equal(fusLiq.ttk.toFixed(2), '1.14')
  assert.equal(fusLiq.kill, '3 发弹丸')
  assert.equal(fusLiq.bodyDmg.toFixed(2), '80.80')
  assert.equal(fusLiq.flatBadges[0].dmgIncrease, true)

  const viewEn = (en) => {
    const i = T.P.en.indexOf(en)
    return T.pvpView(i, T.compute(i, T.rollOf(i)))
  }
  assert.equal(viewEn('Graviton Lance').ttk.toFixed(2), '0.90')
  assert.equal(viewEn('Crimson').ttk.toFixed(3), '0.867')
  assert.equal(viewEn('Vex Mythoclast').ttk.toFixed(2), '0.75')
  assert.equal(viewEn('The Chaperone').kill, '1 精准')
  assert.equal(viewEn('Forerunner').ttk.toFixed(2), '0.60')
  const heirloomV = viewEn('Heirloom')
  assert.equal(heirloomV.ttk, null)
  assert.equal(heirloomV.kill, '2 直击')
  const lsV = viewEn('Lost Signal')
  assert.equal(lsV.ttk.toFixed(2), '2.75')
  assert.equal(lsV.kill, '1 次发射 + 领域')

  const iBow = T.BY_HASH.wpn['2485400469']
  const rollBow = T.rollOf(iBow)
  rollBow.sel[2] = pickByName(iBow, 2, '弓手节奏')
  const bowV = T.pvpView(iBow, T.compute(iBow, rollBow))
  assert.equal(bowV.ttk.toFixed(2), '0.50')
  assert.equal(bowV.dispRpm, 667)

  const iHgl = T.BY_HASH.wpn['2452936817']
  const hglV = T.pvpView(iHgl, T.compute(iHgl, T.rollOf(iHgl)))
  assert.equal(hglV.ttk, 0)
  assert.ok(hglV.blastInfo && hglV.bodyDmg > 290)

  const iPi = T.BY_HASH.wpn['120706239']
  const piTtkNoBase = T.getTtkData(iPi, [], null)
  assert.equal(piTtkNoBase.bodyDmg, 45.32)
  assert.equal(piTtkNoBase.headDmg, 70.64)
  const piSub = T.WR[iPi][2]
  const piRpmMap = T.V.fr[T.WR[iPi][12]][2]
  const piOrigRpm = piRpmMap[piSub]
  try {
    piRpmMap[piSub] = 140
    const piTtk140 = T.getTtkData(iPi, [], null)
    assert.equal(piTtk140.bodyDmg, 44.53, 'getTtkData 无 baseRpm 时应通过 r[W_SUB] 命中 rpmOverrides[140]')
    assert.equal(piTtk140.headDmg, 79.88)
  } finally {
    piRpmMap[piSub] = piOrigRpm
  }
  const rollPi = T.rollOf(iPi)
  rollPi.sel[3] = pickByName(iPi, 3, '精准工具')
  const piPlug = rollPi.sel[3]
  const piHash = String(T.P.p[piPlug][0])
  assert.equal(T.hasPerkBadge(piPlug, 'Primary', 12, false), true, '精准工具必须显示多叠层角标')
  assert.equal(T.perkSteps(T.resolveAmmoSpec(T.perkSpec(piPlug), 'Primary'), piPlug, 'Primary', 12), 6)
  assert.equal(T.perkStepOf(piPlug, 'Primary', false, false), -1, '精准工具默认从 0 层起步')
  assert.equal(T.pvpView(iPi, T.compute(iPi, rollPi)).kill, '2 精准，2 直击')
  assert.ok(!T.pvpPanel(iPi, T.compute(iPi, rollPi)).includes('×0'), 'PvP 卡片在 0 层起步时不显示 ×0')
  T.S.perkStep[piHash] = 0
  const piAct = T.pvpView(iPi, T.compute(iPi, rollPi))
  assert.equal(piAct.kill, '3 精准')
  assert.equal(piAct.ttk.toFixed(3), '0.667')
  assert.ok(T.pvpPanel(iPi, T.compute(iPi, rollPi)).includes('×1'), 'PvP 卡片在初始 1 层时显示 ×1')
  delete T.S.perkStep[piHash]

  const enhOvb = T.PIDX[65604327]
  assert.ok(enhOvb != null, '强化超充弹匣存在于词条池')
  assert.equal(T.hasPerkBadge(enhOvb, 'Primary', 40, false), true, '强化超充弹匣必须有溢流多步角标')
  assert.ok(T.perkSteps(T.resolveAmmoSpec(T.perkSpec(enhOvb), 'Primary'), enhOvb, 'Primary', 40) > 1)
  for (const slHash of [31345821, 639190697]) {
    const slPlug = T.PIDX[slHash]
    assert.ok(slPlug != null, `邪剑守则 ${slHash} 存在于词条池`)
    assert.equal(T.hasPerkBadge(slPlug, 'Primary', 30, false), true, `邪剑守则 ${slHash} 必须有多叠层角标`)
    assert.equal(T.perkSteps(T.resolveAmmoSpec(T.perkSpec(slPlug), 'Primary'), slPlug, 'Primary', 30), 2)
  }

  const iRb = T.BY_HASH.wpn['852069910']
  const rollRb = T.rollOf(iRb)
  rollRb.sel[3] = pickByName(iRb, 3, '洪涝')
  T.S.pvpMag = null
  assert.equal(T.pvpView(iRb, T.compute(iRb, rollRb)).bodyDmg.toFixed(2), '105.36')
  T.S.pvpMag = 2
  assert.equal(T.pvpView(iRb, T.compute(iRb, rollRb)).bodyDmg.toFixed(2), '79.22')
  T.S.pvpMag = null

  const iHir = T.BY_HASH.wpn['3654744298']
  const rollHir = T.rollOf(iHir)
  rollHir.sel[3] = pickByName(iHir, 3, '高强度型弹药储备')
  const hirFull = T.pvpView(iHir, T.compute(iHir, rollHir))
  T.S.pvpMag = 1
  const hirLow = T.pvpView(iHir, T.compute(iHir, rollHir))
  assert.ok(hirLow.bodyDmg > hirFull.bodyDmg)
  T.S.pvpMag = null

  const iBb = T.BY_HASH.wpn['3215649176']
  const rollBb = T.rollOf(iBb)
  rollBb.sel[3] = pickByName(iBb, 3, '盒式呼吸法')
  assert.equal(T.pvpView(iBb, T.compute(iBb, rollBb)).headDmg.toFixed(2), '598.15')

  assert.equal(T.getPerkDamageModifier({ dmg: 1.5 }, 0, true, '1545231802', 'Pulse Rifle', 'Primary'), null)
  assert.equal(T.getPerkDamageModifier(POOL_FX['1954620775'], 0, true, '1954620775', 'Hand Cannon', 'Primary'), null)
  assert.equal(T.getPerkDamageModifier(POOL_FX['1954620775'], 0, false, '1954620775', 'Hand Cannon', 'Primary').dmg, 1.165)

  T.S.fx = ['508515818']
  const bakrisFx = T.fxAll().find((f) => f.id === '508515818')
  assert.equal(T.fxDmgOf(bakrisFx, true), 1)
  assert.ok(T.fxDmgOf(bakrisFx, false) > 1)
  T.S.fx = ['1449897496']
  assert.equal(T.pvpView(iBow, T.compute(iBow, rollBow)).dispRpm, 634)
  T.S.fx = ['2586562813']
  const ghLoader = T.pvpView(iGh, T.compute(iGh, T.rollOf(iGh)))
  assert.ok(ghLoader.rs < ghDef.rs * 0.86)
  T.S.fx = []

  const iVex = T.BY_HASH.wpn['4289226715']
  const vexResOff = T.compute(iVex, T.rollOf(iVex))
  assert.equal(T.pvpView(iVex, vexResOff).activeKill.ttk.toFixed(2), '0.75')
  const vexPerkCell = T.cellsOf(T.poolRow(iVex)[2][2])[0]
  assert.match(T.plugButton(2, vexPerkCell, {}, true, true, 'Primary', vexResOff), /class="plug fixed has-badge"[^>]*>.*<span class="perk-stack-badge deactivated">/)
  T.S.perkStep['806917387'] = 0
  const vexResOn = T.compute(iVex, T.rollOf(iVex))
  assert.equal(T.pvpView(iVex, vexResOn).activeKill.ttk.toFixed(2), '0.15')
  assert.match(T.plugButton(2, vexPerkCell, {}, true, true, 'Primary', vexResOn), /class="plug fixed has-badge"[^>]*>.*<span class="perk-stack-badge">.*✓/)
  T.S.perkStep = {}

  // Base perks must never inherit enhanced passive bonuses; same-name collisions must never cross-bind
  for (const baseHash of [706527188, 2387244414, 957782887, 3038247973, 4270598587]) {
    const pIdx = T.PIDX[baseHash]
    assert.ok(pIdx != null, `词条 ${baseHash} 应存在于词条池`)
    assert.equal(T.perkSpec(pIdx), null, `词条 ${baseHash} 不应反向或按同名错误继承 site_fx`)
  }
  assert.equal(T.perkSpec(T.PIDX[806159697]).dmg, 1.5, '战嚎炮管 806159697 应通过 canonical 继承基础版 perk_fx')
  assert.equal(T.perkSpec(T.PIDX[1279785143])['2961396640'], -40, '强化加速线圈 1279785143 应保留 -40 充能时间')
  assert.equal(T.perkSpec(T.PIDX[2777563320])['2961396640'], 40, '强化液态线圈 2777563320 应保留 +40 充能时间')

  // 战斗咆哮 (base & enhanced) must apply +20 stability and +20 handling
  for (const h of ['1673863459', '4236235115']) {
    const spec = T.perkSpec(T.PIDX[+h])
    assert.equal(spec['155624089'], 20, `战斗咆哮 ${h} 稳定性应为 +20`)
    assert.equal(spec['943549884'], 20, `战斗咆哮 ${h} 操控性应为 +20`)
  }
  assert.equal(T.perkSpec(T.PIDX[4008116374])['943549884'], 30, 'Suros协同基础版操控性应为 +30')
  assert.equal(T.perkSpec(T.PIDX[1292971594])['943549884'], 35, 'Suros协同强化版操控性应为 +35')
  assert.deepEqual(T.perkSpec(T.PIDX[4071163871])['155624089'], [15, 50], '威胁探测基础版稳定性应为 [15, 50]')
  assert.deepEqual(T.perkSpec(T.PIDX[494941759])['155624089'], [16, 55], '威胁探测强化版稳定性应为 [16, 55]')

  // PvP boxBreathing: Scout Rifle 1.4x, Glaive 1.3x, Heavy Sniper 1.3x
  assert.equal(T.getPerkDamageModifier(POOL_FX['2551157718'], 0, true, '2551157718', 'Scout Rifle', 'Primary').shotEffects[0].precisionMultiplier, 1.4)
  assert.equal(T.getPerkDamageModifier(POOL_FX['2551157718'], 0, true, '2551157718', 'Glaive', 'Special').shotEffects[0].precisionMultiplier, 1.3)
  assert.equal(T.getPerkDamageModifier(POOL_FX['2551157718'], 0, true, '2551157718', 'Sniper Rifle', 'Heavy').shotEffects[0].precisionMultiplier, 1.3)

  // PvE-only damage buffs must be stripped in PvP while kept in PvE (including every canonical peer)
  const invItemsPvp = JSON.parse(fs.readFileSync(path.join(site, '../data/catalog/items.json'), 'utf8'))
  for (const pveOnlyHash of ['1968497646', '2172195298', '2600715579', '816963252', '2710582428', '3879154694', '3128171290', '2327629476', '2034764268']) {
    const pvpMod = T.getPerkDamageModifier(POOL_FX[pveOnlyHash], 0, true, pveOnlyHash, 'Auto Rifle', 'Primary')
    const pveMod = T.getPerkDamageModifier(POOL_FX[pveOnlyHash], 0, false, pveOnlyHash, 'Auto Rifle', 'Primary')
    assert.ok(!pvpMod || pvpMod.dmg == null, `PvE 专属增伤词条 ${pveOnlyHash} 在 PvP 中必须剥离 dmg`)
    assert.ok(pveMod && pveMod.dmg != null, `PvE 专属增伤词条 ${pveOnlyHash} 在 PvE 中应保留 dmg`)
  }
  // Every peer whose base dmg is stripped in PvP must also be stripped
  const hasPvpDmgEffect = (m) => Boolean(m && (m.dmg != null || m.shotEffects || m.precDmg != null || m.blastDmg != null))
  const strippedNames = new Set(
    Object.keys(POOL_FX)
      .filter((h) => {
        const mPve = T.getPerkDamageModifier(POOL_FX[h], 0, false, h, 'Auto Rifle', 'Primary')
        const mPvp = T.getPerkDamageModifier(POOL_FX[h], 0, true, h, 'Auto Rifle', 'Primary')
        return mPve && mPve.dmg != null && !hasPvpDmgEffect(mPvp)
      })
      .map((h) => {
        const it = invItemsPvp[h]
        const en = it && it.i18n && (it.i18n.en && it.i18n.en.name || it.i18n['zh-CN'] && it.i18n['zh-CN'].name)
        const pci = it && it.plug && it.plug.plugCategoryIdentifier
        return en && pci ? `${en}\0${pci}` : null
      })
      .filter(Boolean)
  )
  for (const h of Object.keys(POOL_FX)) {
    const it = invItemsPvp[h]
    const en = it && it.i18n && (it.i18n.en && it.i18n.en.name || it.i18n['zh-CN'] && it.i18n['zh-CN'].name)
    const pci = it && it.plug && it.plug.plugCategoryIdentifier
    if (en && pci && strippedNames.has(`${en}\0${pci}`)) {
      const mPvp = T.getPerkDamageModifier(POOL_FX[h], 0, true, h, 'Auto Rifle', 'Primary')
      assert.ok(!hasPvpDmgEffect(mPvp), `强化/同源词条 ${h} 在 PvP 中必须同步剥离 dmg`)
    }
  }
  // Target Acquired (939227542) is base tier 2, must NOT be misclassified as enhanced
  assert.equal(TEXT_GZ.pvps['939227542'], TEXT_GZ.pvps['365154968'], '目标锁定 939227542 不应被误判为强化 PvP 模板')
  // Base Icarus Grip (941997506) must not inherit enhanced-only +5 handling; enhanced Alloy Magazine (550838496) uses [0.875, 0.75]
  assert.equal(T.perkSpec(T.PIDX[941997506])['943549884'], undefined, '基础伊卡洛斯握把 941997506 不得带强化版 +5 操控性')
  assert.deepEqual(T.perkSpec(T.PIDX[550838496]).reloadDurationMod, [0.875, 0.75], '强化合金弹匣 550838496 填装倍率应为 [0.875, 0.75]')
  // Updated pvp_summary texts stay aligned with pvp.js simulation
  assert.match(TEXT_GZ.pvps['1754714824'], /−15% 充能时间/, '快速启动 pvp_summary 应为 −15% 充能时间')
  assert.match(TEXT_GZ.pvps['2652708987'], /−35% 充能\/蓄力时间 · 持续 6 秒/, '小试牛刀基础 pvp_summary 应为 −35% / 6 秒')
  assert.match(TEXT_GZ.pvps['617966211'], /−35% 充能\/蓄力时间 · 持续 6\.5 秒/, '小试牛刀强化 pvp_summary 应为 −35% / 6.5 秒')
  assert.match(TEXT_GZ.pvps['2889515627'], /持续 7\.5 秒/, '柔缓强化 pvp_summary 应为 7.5 秒')

  // FX_GROUPS alignment checks
  T.S.fx = ['3469412970', '537774543', '531057500', '4208512216', '2586562813', 'ability_amplified', '2722573683', '2722573681', '858592012', '593361144', '1694242448', '3241194941', '3066103999', '2272984657']
  const fxById = Object.fromEntries(T.fxAll().map((f) => [f.id, JSON.parse(JSON.stringify(f))]))
  assert.deepEqual(fxById['3469412970'].stats, { '稳定性': 20, '辅助瞄准': 15, '空中效率': 40 })
  assert.deepEqual(fxById['537774543'].stats, { '操控性': 100 })
  assert.deepEqual(fxById['531057500'].stats, { '充能效率': [30, 53, 60] })
  assert.equal(fxById['4208512216'].reloadDurationMod, 0.922)
  assert.equal(fxById['4208512216'].handlingDurationMod, 0.922)
  assert.deepEqual(fxById['2586562813'].stats, { '填装速度': [10, 15, 17] })
  assert.deepEqual(fxById['ability_amplified'].stats, { '操控性': 30 })
  assert.equal(fxById['ability_amplified'].readyDurationMod, 0.9)
  assert.equal(fxById['ability_amplified'].handlingDurationMod, undefined)
  assert.equal(fxById['2722573683'].dmg, 1.5)
  assert.equal(fxById['2722573681'].dmg, 1.5)
  assert.deepEqual(fxById['858592012'].stats, { '操控性': [15, 18, 21, 24, 30], '填装速度': [35, 40, 46, 52, 60] })
  assert.deepEqual(fxById['858592012'].reloadDurationMod, [0.95, 0.94, 0.93, 0.92, 0.9])
  assert.deepEqual(fxById['593361144'].stats, { '稳定性': [10, 25], '操控性': [25, 35] })
  assert.deepEqual(fxById['593361144'].readyDurationMod, [0.95, 0.9])
  assert.deepEqual(fxById['593361144'].stowDurationMod, [0.95, 0.9])
  assert.equal(fxById['1694242448'].readyDurationMod, 0.2)
  assert.equal(fxById['1694242448'].stowDurationMod, 0.2)
  assert.equal(fxById['3241194941'].readyDurationMod, 0.55)
  assert.deepEqual(fxById['3066103999'].stats, { '填装速度': [4.5, 9, 13.5, 18, 22.5, 27, 31.5, 36, 40.5, 45] })
  assert.deepEqual(fxById['3066103999'].reloadDurationMod, [0.9855, 0.971, 0.9565, 0.942, 0.9275, 0.913, 0.8985, 0.884, 0.8695, 0.855])
  assert.equal(fxById['2272984657'], undefined, '霸道回声已不再提供稳定性，不应留在 FX_GROUPS')
  assert.deepEqual(T.perkSpec(T.PIDX[288411554]).dmg, [1.11, 1.22, 1.33])
  assert.deepEqual(T.perkSpec(T.PIDX[3425386926]).dmg, [1.11, 1.22, 1.33])
  assert.deepEqual(T.perkSpec(T.PIDX[557221067]).dmg, [1.1, 1.2, 1.3])
  assert.deepEqual(T.perkSpec(T.PIDX[2896748467]).dmg, [1.1, 1.2, 1.3])

  // Cross-weapon-type isolation: hidden exotic FX must NOT leak into pvpView() on Pulse Rifle
  T.S.fx = ['1694242448', '3241194941', '481860151', '569260333']
  const ltWithHiddenFx = T.pvpView(iLt, T.compute(iLt, cleanRoll(iLt)))
  assert.equal(ltWithHiddenFx.bodyDmg.toFixed(2), ltClean.bodyDmg.toFixed(2), '跨枪型隐藏异域增益不得污染 PvP 伤害')
  assert.equal(ltWithHiddenFx.ttk.toFixed(2), ltClean.ttk.toFixed(2), '跨枪型隐藏异域增益不得污染 PvP TTK')
  assert.equal(ltWithHiddenFx.rs.toFixed(2), ltClean.rs.toFixed(2), '跨枪型隐藏异域增益不得污染 PvP 填装')
  assert.equal(ltWithHiddenFx.handCur.ready.toFixed(3), ltClean.handCur.ready.toFixed(3), '跨枪型隐藏异域增益不得污染举枪时间')
  assert.equal(ltWithHiddenFx.handCur.ads.toFixed(3), ltClean.handCur.ads.toFixed(3), '跨枪型隐藏异域增益不得污染开镜时间')

  // Per-axis handling modifiers: Lucky Pants scales ready+stow by 0.2x (not ADS, stow unclamped); Peacekeepers scales ready only
  const iHc = T.WR.findIndex((_, idx) => T.typeName(T.WR[idx]) === '手炮' && T.poolRow(idx))
  assert.ok(iHc >= 0, '应存在可模拟手炮')
  T.S.fx = []
  const hcBaseRes = T.compute(iHc, cleanRoll(iHc))
  const hc100 = T.handlingTimes('手炮', hcBaseRes.intrinsicHash, 100, 1, hcBaseRes.activeHashes)
  T.S.fx = ['1694242448']
  const hcLpPvp = T.pvpView(iHc, T.compute(iHc, cleanRoll(iHc)))
  assert.ok(Math.abs(hcLpPvp.handCur.ready - hc100.ready * 0.2) < 1e-6, '幸运裤举枪时间应为 100 操控 ×0.2')
  assert.ok(Math.abs(hcLpPvp.handCur.stow - hc100.stow * 0.2) < 1e-6, '幸运裤收枪时间应吃满 ×0.2 不被 100 操控下限截断')
  assert.ok(Math.abs(hcLpPvp.handCur.ads - hc100.ads) < 1e-6, '幸运裤不得缩短开镜时间')

  const iSmg = T.WR.findIndex((_, idx) => T.typeName(T.WR[idx]) === '微型冲锋枪' && T.poolRow(idx))
  assert.ok(iSmg >= 0, '应存在可模拟微冲')
  T.S.fx = ['3241194941']
  const smgPkRes = T.compute(iSmg, cleanRoll(iSmg))
  const smgPkPvp = T.pvpView(iSmg, smgPkRes)
  const smgStat = smgPkRes.byStat[T.SIDX['操控性']].value
  const smgNoMul = T.handlingTimes('微型冲锋枪', smgPkRes.intrinsicHash, smgStat, 1, smgPkRes.activeHashes)
  assert.ok(Math.abs(smgPkPvp.handCur.ready - smgNoMul.ready * 0.55) < 1e-6, '和平守护者举枪时间应吃 ×0.55')
  assert.ok(Math.abs(smgPkPvp.handCur.stow - smgNoMul.stow) < 1e-6, '和平守护者不得缩放收枪时间')
  assert.ok(Math.abs(smgPkPvp.handCur.ads - smgNoMul.ads) < 1e-6, '和平守护者不得缩放开镜时间')
  T.S.fx = []
})

test('weapons: pool.fx stat entries stay synced with site_text (no enhanced fallback drift or scalar mismatch)', () => {
  const invItems = JSON.parse(fs.readFileSync(path.join(site, '../data/catalog/items.json'), 'utf8'))
  const statMap = [
    ['稳定性', '155624089'], ['操控性', '943549884'], ['操控', '943549884'],
    ['填装速度', '4188031367'], ['填装', '4188031367'],
    ['射程', '1240592695'], ['瞄准辅助', '1345609583'], ['辅助瞄准', '1345609583'],
    ['助瞄', '1345609583'], ['空中效率', '2714457168'], ['后坐方向', '2715839340'],
    ['变焦', '3555269338'], ['爆炸范围', '3614673599'], ['弹头速度', '2523465841'],
    ['充能效率', '3022301683'], ['防御抗性', '209426660'], ['防御持久', '3736848092'],
    ['弹药生成', '1931675084'], ['精度', '1591432999'], ['蓄力时间', '447667954'],
    ['充能时间', '2961396640'],
  ]
  const statLookup = Object.fromEntries(statMap)
  const statPat = statMap.map(([k]) => k).join('|')
  const patBefore = new RegExp(`([+\\-−]\\d+(?:\\.\\d+)?)\\s*(?:↑\\s*([+\\-−]?\\d+(?:\\.\\d+)?))?\\s*(${statPat})(?!时长|动画|倍率|衰减|锥|距离|惩罚|速度|性)`, 'g')
  const patAfter = new RegExp(`(${statPat})(?!时长|动画|倍率|衰减|锥|距离|惩罚|速度|性)\\s*([+\\-−]\\d+(?:\\.\\d+)?)\\s*(?:↑\\s*([+\\-−]?\\d+(?:\\.\\d+)?))?`, 'g')
  const parseNum = (s) => {
    if (!s) return null
    return Number(s.replace('−', '-'))
  }
  const stripHtml = (s, isEnh) => {
    let t = s
    if (!isEnh) {
      t = t.replace(/<span class="enh">([^<]*)<\/span>/g, (m, inner) => (inner.includes('↑') ? m : ''))
    }
    return t.replace(/<br\s*\/?>/g, ' | ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  }
  const extract = (txt) => {
    const out = {}
    for (const m of txt.matchAll(patBefore)) {
      const b = parseNum(m[1])
      let e = parseNum(m[2])
      if (e != null && /^[-−]/.test(m[1]) && !/^[+\-−]/.test(m[2])) e = -Math.abs(e)
      const sh = statLookup[m[3]]
      ;(out[sh] ||= []).push([b, e])
    }
    for (const m of txt.matchAll(patAfter)) {
      const sh = statLookup[m[1]]
      const b = parseNum(m[2])
      let e = parseNum(m[3])
      if (e != null && /^[-−]/.test(m[2]) && !/^[+\-−]/.test(m[3])) e = -Math.abs(e)
      ;(out[sh] ||= []).push([b, e])
    }
    return out
  }
  const recs = POOL_GZ.p.map((p, i) => {
    const h = String(p[0])
    const pt = POOL_GZ.pt[p[3]] || ''
    const itemRec = invItems[h]
    const isEnh = pt.startsWith('强化') || Boolean(itemRec && itemRec.inventory && itemRec.inventory.tierType === 3)
    const stIdx = TEXT_GZ.ps[i]
    const txt = stIdx != null && stIdx >= 0 ? stripHtml(TEXT_GZ.H[stIdx], isEnh) : ''
    const native = new Set(p[4].map((x) => String(POOL_GZ.s[x[0]][0])))
    return { h, name: p[1], pt, isEnh, native, txt, mentions: txt ? extract(txt) : {} }
  })
  const drifts = []
  for (const rec of recs) {
    if (!rec.txt) continue
    const spec = POOL_FX[rec.h]
    if (!spec) continue
    for (const [sh, raw] of Object.entries(spec)) {
      if (!/^\d+$/.test(sh) || sh === '3871231066') continue
      if (rec.native.has(sh) && !Array.isArray(raw)) continue
      const val = raw && typeof raw === 'object' && 'v' in raw ? raw.v : raw
      const pairs = rec.mentions[sh]
      if (!pairs || !pairs.length) continue
      const expected = new Set(pairs.map(([b, e]) => (rec.isEnh && e != null ? e : b)))
      if (typeof val === 'number') {
        if (!expected.has(val)) {
          drifts.push(`标量属性漂移: ${rec.name}(${rec.h}/${rec.pt}) stat=${sh} pool.fx=${val} vs site_text=[${[...expected].join(',')}]`)
        }
      } else if (Array.isArray(val) && val.every((x) => typeof x === 'number')) {
        if (!expected.has(val[0]) && !expected.has(val[val.length - 1])) {
          drifts.push(`数组属性漂移: ${rec.name}(${rec.h}/${rec.pt}) stat=${sh} pool.fx=${JSON.stringify(val)} vs site_text=[${[...expected].join(',')}]`)
        }
      }
    }
  }
  assert.deepEqual(drifts, [], `pool.fx 与站内实测存在漂移:\n${drifts.join('\n')}`)
})

test('weapons: completing an unused prefetch preserves loaded browse results', async () => {
  let resolveFetch
  const cards = Array.from({ length: 240 }, (_, i) => i)
  const poolBuf = zlib.gzipSync(Buffer.from(JSON.stringify({ p: [], s: [], fx: {} }), 'utf8'))
  const ctx = {
    URL, Promise, Uint8Array, TextDecoder, Blob, Response, DecompressionStream, JSON,
    HERE: 'https://example.test/weapons/app.js', loads: {}, window: {},
    loadGzData() {
      return new Promise((r) => { resolveFetch = r }).then(() => JSON.parse(zlib.gunzipSync(poolBuf).toString('utf8')))
    },
    fetch() { return new Promise(() => {}) },
    poolReady() {}, textReady() {},
    render() { cards.length = 120 }
  }
  vm.createContext(ctx)
  vm.runInContext(funcSource('weapons/app.js', 'need'), ctx)
  ctx.need('pool')
  resolveFetch()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(cards.length, 240)
})

test('weapons: tokenized search box commits on space, preserves draft on unpill, and pops chip on backspace', () => {
  const inputListeners = {}
  const docListeners = {}
  let focused = false
  let selStart = 0
  let selEnd = 0
  const inputEl = fakeEl({
    value: '',
    get selectionStart() { return selStart },
    set selectionStart(v) { selStart = v },
    get selectionEnd() { return selEnd },
    set selectionEnd(v) { selEnd = v },
    focus() { focused = true },
    setSelectionRange(a, b) { selStart = a; selEnd = b },
    addEventListener(k, fn) { (inputListeners[k] ||= []).push(fn) },
  })
  const chipsEl = fakeEl()
  const clearEl = fakeEl({ hidden: true })
  const boxEl = fakeEl()
  const acListEl = fakeEl({ scrollTop: 0 })
  const acBoxEl = fakeEl({ hidden: true, querySelector: (sel) => sel === '.wpn-suggest-list' ? acListEl : fakeEl() })
  const barEl = fakeEl({
    querySelector: (sel) => ({
      '.wpn-box': boxEl,
      '.wpn-chips': chipsEl,
      '.wpn-input': inputEl,
      '.wpn-clear': clearEl,
      '.wpn-suggest': acBoxEl,
    }[sel] || fakeEl()),
  })
  const ctx = makeAppCtx({
    doc: {
      get activeElement() { return focused ? inputEl : null },
      querySelector: (sel) => sel === '.wpn-bar' ? barEl : fakeEl(),
      addEventListener(k, fn) { (docListeners[k] ||= []).push(fn) },
    },
  })
  const appSrc = APP_RAW
    .replace(/\}\(\)\);\s*$/, 'poolReady(); window.__CHIP = { S, getCommitted: () => committed, splitCommittable, keysOf, acceptAc, suggest, ac };\n}());\n')
  vm.runInNewContext(appSrc, ctx)
  const api = ctx.window.__CHIP
  const keys = api.keysOf('wpn')

  const split = (s, force) => {
    const r = api.splitCommittable(s, keys, force)
    return { commit: r.commit, rest: r.rest }
  }
  assert.deepEqual(split('is:微型冲锋枪', false), { commit: '', rest: 'is:微型冲锋枪' }, '无尾空格时不提前卡片化')
  assert.deepEqual(split('is:微型冲锋枪 ', false), { commit: 'is:微型冲锋枪', rest: '' }, '输入空格立即卡片化')
  assert.deepEqual(split('is: ', false), { commit: '', rest: 'is: ' }, '未完成关键字不卡片化')
  assert.deepEqual(split('stat:射程:>= ', false), { commit: '', rest: 'stat:射程:>= ' }, '未完成属性比较不卡片化')
  assert.deepEqual(split('name:"苍白 ', false), { commit: '', rest: 'name:"苍白 ' }, '未闭合引号内空格不拆卡')
  assert.deepEqual(split('name:"苍白之心" ', false), { commit: 'name:"苍白之心"', rest: '' }, '引号闭合后空格正常成卡')
  assert.deepEqual(split('(is:手炮 ', false), { commit: '(is:手炮', rest: '' }, '括号与条件一起成卡')
  assert.deepEqual(split('is:手炮 perk:', false), { commit: 'is:手炮', rest: 'perk:' }, '仅卡片化已完成前缀')
  assert.deepEqual(split('is:手炮 perk:', true), { commit: 'is:手炮', rest: 'perk:' }, '强制提交也不吞未完成尾项')

  const clickAct = (attrs) => {
    const el = { getAttribute: (k) => attrs[k] || '', closest: () => null }
    for (const fn of docListeners.click || []) fn({ target: { closest: () => el }, shiftKey: false, stopPropagation() {} })
  }
  const fireInput = (val) => {
    inputEl.value = val
    selStart = selEnd = val.length
    for (const fn of inputListeners.input || []) fn({})
  }

  clickAct({ 'data-act': 'preset', 'data-g': 'ty', 'data-v': 'is:微型冲锋枪' })
  assert.equal(api.getCommitted(), 'is:微型冲锋枪', '点图标直接成卡')
  assert.equal(inputEl.value, '', '点图标后输入框留空，可直接继续输入下一条')
  assert.match(chipsEl.innerHTML, /data-act="editpill"/)

  focused = true
  fireInput('aegis:A ')
  assert.equal(api.getCommitted(), 'is:微型冲锋枪 aegis:A', '手动敲空格成卡并拼接到已有卡片后')
  assert.equal(inputEl.value, '')

  fireInput('冰')
  clickAct({ 'data-act': 'unpill', 'data-src': 'box', 'data-a': '0', 'data-b': '8' })
  assert.equal(api.getCommitted(), 'aegis:A')
  assert.equal(inputEl.value, '冰', '删除已有卡片时保留输入框未提交草稿')

  fireInput('')
  let prevented = false
  for (const fn of inputListeners.keydown || []) fn({ key: 'Backspace', repeat: false, isComposing: false, preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  assert.equal(api.getCommitted(), '', '空输入按一次 Backspace 弹出最后一张卡片')
  assert.equal(inputEl.value, 'aegis:A', '弹出卡片回到输入框供直接编辑')
})

test('weapons: pvp module loads only on demand, sets high priority, and surfaces load errors', () => {
  const inserted = []
  const findEl = fakeEl()
  const ctx = makeAppCtx({
    win: { WPN_TEXT: TEXT_GZ },
    doc: {
      head: { appendChild(el) { inserted.push(el) } },
      getElementById: (id) => id === 'find' ? findEl : fakeEl(),
    },
  })
  const appSrc = APP_RAW
    .replace(/\}\(\)\);\s*$/, 'poolReady(); textReady(); window.__PVP_LAZY = { S, statsBlock, compute, renderDetail, need };\n}());\n')
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__PVP_LAZY
  const emptyRoll = () => ({ sel: {}, mw: '', lv: 1, t: 1, mod: -1, cat: 0 })
  const pveHtml = T.statsBlock(0, T.compute(0, emptyRoll()), null)
  assert.equal(inserted.some((el) => String(el.src).endsWith('/weapons/pvp.js')), false, 'PvE 不应加载 pvp.js')
  assert.doesNotMatch(pveHtml, /PvP 模拟器载入中/)

  T.S.sel = 0
  T.S.statsMode = 'pvp'
  const loadingHtml = T.statsBlock(0, T.compute(0, emptyRoll()), null)
  assert.match(loadingHtml, /PvP 模拟器载入中/)
  const pvpTag = inserted.find((el) => String(el.src).endsWith('/weapons/pvp.js'))
  assert.ok(pvpTag, '切到 PvP 模式时应插入 weapons/pvp.js')
  assert.equal(pvpTag.fetchPriority, 'high')

  pvpTag.onerror()
  const errHtml = T.statsBlock(0, T.compute(0, emptyRoll()), null)
  assert.match(errHtml, /data-act="retry-load" data-v="pvp"/)
  const beforeRetryCount = inserted.filter((el) => String(el.src).endsWith('/weapons/pvp.js')).length
  let retried = 0
  assert.equal(ctx.window.__PVP_LAZY.need('pvp', () => { retried++ }, true), false, 'retry should dispatch new script load')
  const retryTags = inserted.filter((el) => String(el.src).endsWith('/weapons/pvp.js'))
  assert.equal(retryTags.length, beforeRetryCount + 1)

  vm.runInContext(fs.readFileSync(path.join(site, 'weapons/pvp.js'), 'utf8'), ctx)
  retryTags[retryTags.length - 1].onload()
  assert.ok(retried >= 1, 'retry callback should run after pvp.js finishes loading')
  const readyHtml = T.statsBlock(0, T.compute(0, emptyRoll()), null)
  assert.match(readyHtml, /class="pvp-stats"/)
})

test('weapons: usedByHtml toggles Aegis builds cleanly and evaluate defers text.json.gz on name hits', async () => {
  const fetched = []
  const wpnIndex = WPN_GZ
  const docListeners = {}
  const storeMap = new Map()
  const ctx = makeAppCtx({
    doc: { addEventListener(type, fn) { docListeners[type] = fn } },
    extra: {
      localStorage: { getItem: (k) => storeMap.get(k) ?? null, setItem: (k, v) => storeMap.set(k, v) },
      Uint8Array, DecompressionStream: function () {},
      fetch(u) { fetched.push(u); return new Promise(() => {}) },
    },
  })
  const appSrc = APP_RAW
    .replace(/\}\(\)\);\s*$/, 'poolReady(); window.__B3 = { S, evaluate, usedByHtml, getT: () => T, setT: (v) => { T = v }, resetTextLoad: () => { waiting.text = false; delete loads.text; } };\n}());\n')
  vm.runInNewContext(appSrc, ctx)
  const B = ctx.window.__B3

  B.S.q = '枯萎囤积'
  B.evaluate()
  await Promise.resolve()
  assert.equal(fetched.some((u) => /\/weapons\/text\.json\.gz(?:\?|$)/.test(String(u))), false,
    '仅搜武器名命中时不应请求 text.json.gz')

  fetched.length = 0
  B.S.scope = 'sets'
  B.S.q = wpnIndex.t[0][1]
  B.evaluate()
  await Promise.resolve()
  assert.equal(fetched.some((u) => /\/weapons\/text\.json\.gz(?:\?|$)/.test(String(u))), true,
    '套装范围裸词检索仍需拉取 text.json.gz 以匹配套装效果正文')

  fetched.length = 0
  B.resetTextLoad()
  B.S.scope = 'wpn'
  B.S.q = '-不存在的描述词'
  B.evaluate()
  await Promise.resolve()
  assert.equal(fetched.some((u) => /\/weapons\/text\.json\.gz(?:\?|$)/.test(String(u))), true,
    '带否定裸词且存在非命中结果时仍需拉取 text.json.gz')

  fetched.length = 0
  B.resetTextLoad()
  B.S.q = '绝无此枪描述词'
  B.evaluate()
  await Promise.resolve()
  assert.equal(fetched.some((u) => /\/weapons\/text\.json\.gz(?:\?|$)/.test(String(u))), true,
    '零命中降级回查说明时应当触发载入 text.json.gz')

  const cardCtx = { window: {} }
  vm.createContext(cardCtx)
  vm.runInContext(fs.readFileSync(path.join(site, 'builds/card.js'), 'utf8'), cardCtx)
  ctx.window.starsideCard = cardCtx.window.starsideCard
  ctx.window.starsideCatalog = {
    ver: 'testver',
    season: 's29',
    classes: ['猎人', '泰坦', '术士'],
    clsIcons: { 猎人: 0, 泰坦: 0, 术士: 0 },
    icons: ['assets/icons/test.webp'],
    builds: [
      { id: 's29/aegis-one', s: 's29', slug: 'aegis-one', t: 'Aegis 速通', u: '2026.11.8', by: ['Aegis'], cls: '猎人', br: '虚空', sc: ['突袭'], tr: 'meta', tag: ['输出'], set: 0, d: '测试', v: null, core: [0], strip: [], st: [], q: [] },
      { id: 's29/other-one', s: 's29', slug: 'other-one', t: '路人甲配装', u: '2026.11.8', by: ['路人甲'], cls: '泰坦', br: '烈日', sc: ['地牢'], tr: '强力', tag: ['输出'], set: 0, d: '测试', v: null, core: [0], strip: [], st: [], q: [] }
    ]
  }
  B.setT({ bd: { '123': [0, 1] }, bdv: 'testver' })
  B.S.hideAegis = false
  const allHtml = B.usedByHtml('123')
  assert.match(allHtml, /href="\.\.\/builds\/view\/index\.html\?id=s29\/aegis-one"/)
  assert.match(allHtml, /隐藏 Aegis \(1\)/)
  assert.match(allHtml, /<b class="n">2<\/b>/)

  B.S.hideAegis = true
  const hiddenHtml = B.usedByHtml('123')
  assert.match(hiddenHtml, /<b class="n">1 \/ 2<\/b>/)
  assert.doesNotMatch(hiddenHtml, /data-by="Aegis"/)
  assert.match(hiddenHtml, /data-by="路人甲"/)
})

test('builds form: byGun resolves reissue duplicates by item hash before bare name', () => {
  const formBox = {}
  vm.createContext(formBox)
  vm.runInContext(funcSource('builds/new/form.js', 'byGun') + '\nthis.byGun = byGun', formBox)
  const map = { '111': ['PerkOld'], '222': ['PerkNew'], '同名枪': ['LegacyFallback'] }
  assert.deepEqual(formBox.byGun(map, ['同名枪', '', '', '', '', '', '', '222']), ['PerkNew'])
  assert.deepEqual(formBox.byGun(map, ['同名枪', '', '', '', '', '', '', '999']), ['LegacyFallback'])
  assert.equal(formBox.byGun(map, ['未知枪', '', '', '', '', '', '', '999']), null)
})

test('weapons: decodeGzBuffer, loadGzData cache lifecycle, and ensurePinyin lazy loader', async () => {
  const cacheMap = new Map()
  const deletedKeys = []
  const fakeCache = {
    async match(u) { return cacheMap.get(u) || null },
    async put(u, res) { cacheMap.set(u, res) },
    async keys() { return Array.from(cacheMap.keys(), (url) => ({ url })) },
    async delete(k) {
      const u = typeof k === 'string' ? k : k.url
      deletedKeys.push(u)
      return cacheMap.delete(u)
    },
  }
  const fetchCalls = []
  let fetchPayload = null
  const appendedScripts = []
  let evalCount = 0
  let renderCount = 0
  let suggestCount = 0
  const fakeInput = {}
  const pinyinCalls = []
  const ctx = {
    URL, Blob, Response, TextDecoder, DecompressionStream, Promise, Uint8Array, Error, JSON,
    HERE: 'https://starside.work/weapons/app.js',
    WPN_CACHE: 'starside-wpn-v1',
    IS_LOCAL: false,
    caches: { async open() { return fakeCache } },
    async fetch(u, opts) {
      fetchCalls.push({ u, opts })
      return {
        ok: true,
        status: 200,
        async arrayBuffer() { return fetchPayload },
      }
    },
    window: {
      starsideBoot: {
        load() { return Promise.resolve({}) },
        ensurePinyin(cb, opts) { pinyinCalls.push({ cb, opts }) },
      },
    },
    location: { protocol: 'https:', hostname: 'starside.work', href: 'https://starside.work/weapons/index.html' },
    S: { q: 'wmbl' },
    hayCache: { old: 1 },
    pyCache: { stale: { a: true } },
    pyCacheKeys: 1,
    bootLoading: null,
    input: fakeInput,
    document: {
      activeElement: fakeInput,
      createElement: () => ({}),
      head: { appendChild(el) { appendedScripts.push(el) } },
    },
    evaluate() { evalCount++ },
    render() { renderCount++ },
    suggest() { suggestCount++ },
  }
  vm.createContext(ctx)
  vm.runInContext(
    funcSource('weapons/app.js', 'decodeGzBuffer') + '\n' +
    funcSource('weapons/app.js', 'loadGzData') + '\n' +
    funcSource('weapons/app.js', 'onPinyinReady') + '\n' +
    funcSource('weapons/app.js', 'loadPinyin'),
    ctx
  )

  const rawJson = JSON.stringify({ ver: 'v2', p: [], s: [], fx: {} })
  const gzBuf = zlib.gzipSync(Buffer.from(rawJson, 'utf8'))
  const gzAB = gzBuf.buffer.slice(gzBuf.byteOffset, gzBuf.byteOffset + gzBuf.byteLength)
  const plainBuf = Buffer.from(rawJson, 'utf8')
  const plainAB = plainBuf.buffer.slice(plainBuf.byteOffset, plainBuf.byteOffset + plainBuf.byteLength)
  assert.equal(await ctx.decodeGzBuffer(gzAB), rawJson)
  assert.equal(await ctx.decodeGzBuffer(plainAB), rawJson)

  const staleUrl = 'https://starside.work/weapons/pool.json.gz?v=v1'
  cacheMap.set(staleUrl, new Response(gzAB))
  fetchPayload = gzAB
  const got1 = await ctx.loadGzData('pool', 'v2', true)
  assert.equal(got1.ver, 'v2')
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].opts.priority, 'high')
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(cacheMap.has('https://starside.work/weapons/pool.json.gz?v=v2'))
  assert.ok(!cacheMap.has(staleUrl), 'stale version key should be pruned')

  const got2 = await ctx.loadGzData('pool', 'v2', false)
  assert.equal(got2.ver, 'v2')
  assert.equal(fetchCalls.length, 1, 'second call should hit Cache API without network fetch')

  const legacyPoolUrl = 'https://starside.work/weapons/pool.json.gz?v=legacy'
  const legacyPoolBuf = zlib.gzipSync(Buffer.from(JSON.stringify({ ver: 'legacy', p: [], s: [] }), 'utf8'))
  cacheMap.set(legacyPoolUrl, new Response(legacyPoolBuf.buffer.slice(legacyPoolBuf.byteOffset, legacyPoolBuf.byteOffset + legacyPoolBuf.byteLength)))
  await assert.rejects(() => ctx.loadGzData('pool', 'legacy', true))
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(!cacheMap.has(legacyPoolUrl), 'cached legacy pool missing fx must be rejected and evicted')

  const badUrl = 'https://starside.work/weapons/text.json.gz?v=v2'
  const badBuf = Buffer.from('<html>502</html>', 'utf8')
  cacheMap.set(badUrl, new Response(badBuf.buffer.slice(badBuf.byteOffset, badBuf.byteOffset + badBuf.byteLength)))
  await assert.rejects(() => ctx.loadGzData('text', 'v2', true))
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(!cacheMap.has(badUrl), 'poisoned cache entry must be evicted on validation failure')

  const malformedBuf = zlib.gzipSync(Buffer.from(JSON.stringify({ ver: 'v3' }), 'utf8'))
  fetchPayload = malformedBuf.buffer.slice(malformedBuf.byteOffset, malformedBuf.byteOffset + malformedBuf.byteLength)
  await assert.rejects(() => ctx.loadGzData('text', 'v3', true))
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(!cacheMap.has('https://starside.work/weapons/text.json.gz?v=v3'), 'malformed payload must not be cached')

  ctx.loadPinyin()
  assert.equal(pinyinCalls.length, 1)
  assert.equal(pinyinCalls[0].opts.base, 'https://starside.work/assets/')
  ctx.window.starsidePy = { match: () => true }
  pinyinCalls[0].cb()
  assert.equal(evalCount, 1)
  assert.equal(renderCount, 1)
  assert.equal(suggestCount, 1, '焦点在搜索框时加载完 pinyin-match.js 应刷新补全下拉')
  assert.equal(Object.keys(ctx.hayCache).length, 0)
  assert.equal(Object.keys(ctx.pyCache).length, 0)
  assert.equal(ctx.pyCacheKeys, 0)
  assert.equal(appendedScripts.length, 0, 'starsideBoot 已就绪时不应重复插入 boot.js')
})

test('weapons: aegis: and lgpig: query matchers handle tiers, comparisons, paired scenes, and armor roles', () => {
  const deps = 'var window = {};\nfunction has(list, x) { return list.indexOf(x) !== -1; }\nfunction pyMatch() { return false; }\nfunction anyPyMatch() { return false; }\n'
  const { tokenize, isIncompleteTok, matchAegis, matchLgWpn, matchLgArmor } =
    weaponFns(['normQ', 'tokenize', 'isIncompleteTok', 'fold', 'cmpScore', 'aegisScore', 'lgpigScore', 'matchAegis', 'parseLgTokens', 'matchLgWpn', 'matchLgArmor'], deps)

  const t1 = tokenize('小棒猪:输出: >= T0.5 aegis:>= A lgpig:输出>=')
  assert.equal(t1[0].k, 'lgpig')
  assert.equal(t1[0].v, '输出:>=T0.5')
  assert.equal(t1[1].k, 'aegis')
  assert.equal(t1[1].v, '>=A')
  assert.equal(isIncompleteTok(t1[2], ['lgpig', 'aegis']), true)
  assert.equal(isIncompleteTok(t1[0], ['lgpig', 'aegis']), false)

  /** @type {[string[], string, boolean][]} */
  const aegisCases = [
    [['S', ''], 's', true], [['A', ''], '>=A', true], [['S', ''], '>=A', true],
    [['B', ''], '>=A', false], [['C', ''], '<=B', true], [['A', ''], 'any', true], [['', 'T0'], 'any', false],
  ]
  for (const [grades, q, want] of aegisCases) {
    assert.equal(matchAegis(grades, q), want, `aegis ${grades.join('/')} ${q}`)
  }

  /** @type {[string[], string, boolean][]} */
  const lgWpnCases = [
    [['', 'T0'], 'T0', true], [['', 'T0.5'], 'T0', false], [['', 'T0（旧）'], 'T0', true],
    [['', '独一档'], '>=T0', true], [['', '清怪T0 输出T1.5 高难T3'], '输出T0', false],
    [['', '清怪T0 输出T1.5 高难T3'], '清怪T0', true], [['', '清怪T0 输出T1.5 高难T3'], '输出:>=T2', true],
    [['', '清怪T0 输出T1.5 高难T3'], '输出:>=T1', false], [['', '输出工具枪 清怪T0'], '工具枪', true],
    [['', '输出工具枪 清怪T0'], '输出:工具枪', true], [['', '输出T0 高难T0.5'], '输出', true],
    [['', '输出T0 高难T0.5'], '清怪', false], [['A', '特殊'], '特殊', true],
    [['', '特殊用途'], '特殊用途', true], [['', '输出T0'], 'any', true], [['S', ''], 'any', false],
  ]
  for (const [grades, q, want] of lgWpnCases) {
    assert.equal(matchLgWpn(grades, q), want, `lgWpn ${grades.join('/')} ${q}`)
  }

  for (const [role, q, want] of [
    ['输出 高难', '输出', true], ['输出 高难', '清怪', false], ['输出 高难', 'any', true], ['', 'any', false],
  ]) assert.equal(matchLgArmor(role, q), want, `lgArmor ${role} ${q}`)
})

test('weapons: pinyin matches perks, structured fields, and autocomplete across scopes', () => {
  const wpnBox = { window: { WPN: WPN_GZ, WPN_POOL: POOL_GZ } }
  vm.createContext(wpnBox)
  vm.runInContext(fs.readFileSync(path.join(site, 'assets/pinyin-match.js'), 'utf8'), wpnBox)
  wpnBox.window.starsidePyInit(readGz('assets/pinyin-dict.json.gz'))
  const inputEl = fakeEl({ hidden: true, selectionStart: 0, textContent: '', scrollTop: 0 })
  const acListEl = fakeEl({ hidden: true, selectionStart: 0, textContent: '', scrollTop: 0 })
  const acBoxEl = fakeEl({ hidden: true, selectionStart: 0, textContent: '', scrollTop: 0, querySelector: (sel) => sel === '.wpn-suggest-list' ? acListEl : fakeEl() })
  const barEl = fakeEl({ querySelector: (sel) => sel === '.wpn-suggest' ? acBoxEl : sel === '.wpn-input' ? inputEl : fakeEl() })
  const ctx = makeAppCtx({
    win: { starsidePy: wpnBox.window.starsidePy },
    doc: { activeElement: inputEl, querySelector: (sel) => sel === '.wpn-bar' ? barEl : fakeEl() },
  })
  const appSrc = APP_RAW
    .replace(/\}\(\)\);\s*$/, 'poolReady(); window.__PY = { S, run, parse, tokenize, isIncompleteTok, keysOf, suggest, ac };\n}());\n')
  vm.runInNewContext(appSrc, ctx)
  const api = ctx.window.__PY
  const query = (scope, q) => Array.from(api.run(scope, api.parse(api.tokenize(q), api.keysOf(scope))))

  const yhcZh = query('wpn', 'perk:萤火虫')
  assert.ok(yhcZh.length > 0, '基线：应存在带萤火虫的武器')
  assert.ok(yhcZh.every((i) => query('wpn', 'perk:yhc').includes(i)), 'perk: 简拼应包含全部萤火虫武器')
  assert.ok(yhcZh.every((i) => query('wpn', 'yinghuochong').includes(i)), '裸词拼音应命中带该词条的武器')

  for (const [scope, pyQ, zhQ, requireNonEmpty, msg] of [
    ['wpn', 'perk:yinghuochong', 'perk:萤火虫', false, 'perk: 全拼应与中文一致'],
    ['wpn', 'perk1:zhiliaodanxia perk2:kuangluan', 'perk1:治疗弹匣 perk2:狂乱', true, 'perk1/perk2 拼音应与中文一致'],
    ['wpn', 'col3:zhiliaodanxia col4:kuangluan', 'col3:治疗弹匣 col4:狂乱', false, 'col1-col5 拼音应与中文一致'],
    ['wpn', 'origintrait:jiasutuji', 'origintrait:加速突击', true, 'origintrait: 全拼应与中文一致'],
    ['wpn', 'frame:shipeikuangjia', 'frame:适配框架', true, '未加引号 frame: 支持拼音'],
    ['wpn', 'source:boligongding', 'source:玻璃拱顶', true, '未加引号 source: 支持拼音'],
    ['wpn', 'breaker:fanpingzhang', 'breaker:反屏障', false, 'breaker: 支持拼音'],
    ['wpn', 'is:shoupao', 'is:手炮', false, 'is: 手炮支持拼音'],
    ['wpn', 'is:xukong', 'is:虚空', false, 'is: 虚空支持拼音'],
    ['wpn', 'stat:shecheng:>=60', 'stat:射程:>=60', false, 'stat: 支持拼音'],
    ['wpn', 'lgpig:shuchu:>=T1', 'lgpig:输出:>=T1', false, 'lgpig: 场景+比较支持拼音'],
    ['wpn', 'lgpig:shuchut0', 'lgpig:输出T0', false, 'lgpig: 输出T0 支持拼音'],
    ['wpn', 'lgpig:duyidang', 'lgpig:独一档', false, 'lgpig: 独一档支持拼音'],
    ['wpn', 'lgpig:gongjuqiang', 'lgpig:工具枪', false, 'lgpig: 工具枪支持拼音'],
    ['armor', 'perk:changmaojingjie', 'perk:长矛警戒', true, '护甲 perk: 支持拼音'],
    ['armor', 'is:lieren', 'is:猎人', false, '护甲 is: 支持拼音'],
    ['armor', 'lgpig:shuchu', 'lgpig:输出', true, '护甲 lgpig: 定位支持拼音'],
    ['sets', 'source:fashejidi', 'source:发射基地', false, '套装 source: 支持拼音'],
    ['sets', 'perk:zhuyaoliansuo', 'perk:主要链锁', true, '套装 perk: 效果名支持拼音'],
    ['wpn', 'source:地窖', 'source:深岩墓室', true, 'source:地窖 应与 source:深岩墓室 一致'],
    ['wpn', 'source:dsc', 'source:深岩墓室', false, 'source:dsc 应与 source:深岩墓室 一致'],
    ['wpn', 'source:vog', 'source:玻璃拱顶', false, 'source:vog 应与 source:玻璃拱顶 一致'],
    ['wpn', 'source:kf', 'source:国王的陨落', false, 'source:kf 应与 source:国王的陨落 一致'],
    ['wpn', 'source:深坑', 'source:异端深渊', false, 'source:深坑 应与 source:异端深渊 一致'],
    ['sets', 'is:地窖', 'is:深岩墓室', true, 'sets is:地窖 应与 is:深岩墓室 一致'],
    ['sets', 'is:dsc', 'is:深岩墓室', false, 'sets is:dsc 应与 is:深岩墓室 一致'],
    ['sets', 'source:地窖', 'source:深岩墓室', false, 'sets source:地窖 应与 source:深岩墓室 一致'],
    ['sets', 'source:edp', 'source:永恒沙漠（史诗）', false, 'sets source:edp 应与 source:永恒沙漠（史诗） 一致'],
  ]) {
    const zh = query(scope, zhQ)
    if (requireNonEmpty) assert.ok(zh.length > 0, `基线：${scope} ${zhQ}`)
    assert.deepEqual(query(scope, pyQ), zh, msg)
  }

  for (const [q, msg] of [
    ['"yinghuochong"', '加引号裸词应保持字面搜索，不走拼音'],
    ['"shoupao"', '加引号裸词不走拼音也不走 is:'],
    ['perkname:yinghuochong', 'perkname: 精确词条名不走拼音'],
    ['frame:"shipeikuangjia"', '加引号 frame: 保持字面精确匹配'],
    ['source:"boligongding"', '加引号 source: 保持字面精确匹配'],
    ['source:"地窖"', '加引号 source:"地窖" 应保持字面匹配'],
  ]) assert.deepEqual(query('wpn', q), [], msg)

  const teshuUnion = Array.from(new Set(query('wpn', 'lgpig:特殊').concat(query('wpn', 'lgpig:特殊用途')))).sort((a, b) => a - b)
  assert.deepEqual(query('wpn', 'lgpig:teshu').sort((a, b) => a - b), teshuUnion, 'lgpig:teshu 应同时命中「特殊」与「特殊用途」')
  for (const partial of ['lgpig:shuchu:', 'lgpig:shuchu:>=', 'lgpig:sc>']) {
    const tok = api.tokenize(partial)[0]
    assert.equal(api.isIncompleteTok(tok, api.keysOf('wpn')), true, partial + ' 应判为未完成 token')
    assert.equal(api.parse(api.tokenize(partial), api.keysOf('wpn')), null, partial + ' 未输完前不应过滤为 0 条')
  }

  assert.ok(wpnBox.window.WPN.t.find((t) => t[3] === '发射基地'))
  const dscZh = query('wpn', 'source:深岩墓室')
  assert.ok(dscZh.every((i) => query('wpn', '地窖').includes(i)), '裸词「地窖」应包含全部深岩墓室武器')

  const runSuggest = (scope, q) => {
    api.S.scope = scope
    inputEl.value = q
    inputEl.selectionStart = q.length
    api.suggest()
    return api.ac.items.map((x) => x.label)
  }
  for (const [scope, q, want, exact] of [
    ['wpn', 'perk:yhc', '萤火虫', true],
    ['wpn', 'frame:shipei', '适配框架', true],
    ['wpn', 'is:shoupao', '手炮', true],
    ['wpn', 'breaker:fpz', '反屏障', true],
    ['wpn', 'stat:sc', '射程', true],
    ['wpn', 'lgpig:shuchu', '输出', true],
    ['wpn', 'source:地窖', '深岩墓室', false],
    ['wpn', 'source:kf', '国王的陨落', false],
    ['sets', 'is:地窖', '深岩墓室', false],
    ['sets', 'is:dsc', '深岩墓室', false],
    ['sets', '地窖', '深岩墓室', false],
  ]) {
    const labels = runSuggest(scope, q)
    assert.ok(exact ? labels.includes(want) : labels.some((s) => s.includes(want)), `${scope} ${q} 补全应提示 ${want}`)
  }
})

test('weapons: tiered weapons expose enhanced mods at T4-T5, base mods at T1-T3, and sync mod on tier switch', () => {
  const ctx = makeAppCtx({ win: { WPN_TEXT: TEXT_GZ } })
  const appSrc = APP_RAW.replace(
    /\}\(\)\);\s*$/,
    'poolReady(); window.__MOD_TEST = { BY_HASH, P, PIDX, rollOf, decodeRoll, visibleModsOf, syncModForTier, isEnhancedMod, plugName, compute };\n}());\n'
  )
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__MOD_TEST

  const iScholar = T.BY_HASH.wpn['3790632261']
  assert.ok(iScholar != null, '应包含可升阶武器 渊博学者')
  const roll = T.rollOf(iScholar)
  assert.equal(roll.t, 5)

  const modsT5 = T.visibleModsOf(iScholar, roll)
  const namesT5 = modsT5.map((p) => T.plugName(p))
  assert.equal(new Set(namesT5).size, namesT5.length, 'T5 模组列表不应出现同名重复项')
  const hashesT5 = new Set(modsT5.map((p) => T.P.p[p][0]))
  for (const enhHash of [3656042814, 285783873, 1523545668, 3115937974, 414077027, 1772241052, 2057879635]) {
    assert.ok(hashesT5.has(enhHash), `T5 应展示强化模组 ${enhHash}`)
  }
  assert.ok(hashesT5.has(3785661089), '无强化版的普通模组（雷达增强装置）在 T5 应照常保留')
  assert.ok(!hashesT5.has(941997506), 'T5 不应同时列出普通版伊卡洛斯握把')

  // Switching T5 -> T3 downgrades enhanced Icarus Grip to base Icarus Grip and unequips standalone enhanced mods
  roll.mod = T.PIDX[3656042814]
  roll.t = 3
  T.syncModForTier(iScholar, roll)
  assert.equal(T.P.p[roll.mod][0], 941997506, 'T5→T3 应将强化伊卡洛斯握把自动降级为普通版')

  const modsT3 = T.visibleModsOf(iScholar, roll)
  assert.ok(modsT3.every((p) => !T.isEnhancedMod(p)), 'T1-T3 不得展示任何强化武器模组')
  assert.ok(modsT3.some((p) => T.P.p[p][0] === 941997506), 'T3 应展示普通版伊卡洛斯握把')

  // Switching T3 -> T5 upgrades base Icarus Grip back to enhanced Icarus Grip
  roll.t = 5
  T.syncModForTier(iScholar, roll)
  assert.equal(T.P.p[roll.mod][0], 3656042814, 'T3→T5 应将普通伊卡洛斯握把自动升级为强化版')

  // Standalone enhanced mod unequips when dropping to T3
  roll.mod = T.PIDX[2057879635]
  roll.t = 3
  T.syncModForTier(iScholar, roll)
  assert.equal(roll.mod, -1, '独立强化模组（强化稳定性）降到 T3 时应自动卸下')

  // URL decode normalizes base mod hash on T5 to enhanced version
  const decoded = T.decodeRoll(iScholar, { t: '5', mod: '941997506' })
  assert.equal(T.P.p[decoded.mod][0], 3656042814, 'URL 解码 T5 + 普通模组哈希应自动归一化为强化版')

  // Non-tiered weapon stays ordinary only
  const iOld = T.BY_HASH.wpn['2290416']
  assert.ok(iOld != null, '应包含非升阶武器 睿智责难')
  const oldMods = T.visibleModsOf(iOld, T.rollOf(iOld))
  assert.ok(oldMods.every((p) => !T.isEnhancedMod(p)), '非升阶武器不应出现强化武器模组')
  assert.ok(oldMods.some((p) => T.P.p[p][0] === 941997506), '非升阶武器应保留普通伊卡洛斯握把')
})

test('weapons: timing and magazine tooltips explain each change shown in the stat panel', () => {
  const ctx = makeAppCtx({ win: { WPN_TEXT: TEXT_GZ } })
  vm.runInNewContext(APP_RAW.replace(/\}\(\)\);\s*$/,
    'poolReady(); window.__stats = { S, WR, readUrl, decodeRoll, compute, statsPanel, statTip };\n}());\n'), ctx)
  const T = ctx.window.__stats
  function breakdown(query, stat, base, total) {
    ctx.location.search = '?' + query
    T.readUrl()
    const i = T.S.sel
    const roll = T.decodeRoll(i, T.S.urlRoll)
    T.S.rolls[T.WR[i][0]] = roll
    const res = T.compute(i, roll)
    const row = res.rows.find((r) => r.name === stat)
    assert.ok(T.statsPanel(i, res).includes(`data-num="${row.s}">${total}<`), query)
    const tip = T.statTip(i, row.s)
    const rows = Array.from(tip.matchAll(/<td>([^<]+)<\/td><td class="n">([+-]?\d+)<\/td>/g), (m) => [m[1], Number(m[2])])
    assert.deepEqual(rows.shift(), ['基础', base], query)
    assert.deepEqual(rows.pop(), ['合计', total], query)
    assert.equal(rows.reduce((value, [, delta]) => value + delta, base), total, tip)
    return rows
  }
  const charge = breakdown('w=852069910&mod=3779301690', '充能时间', 967, 934)
  assert.equal(charge.length, 1, '强化模组与大师杰作并列最高，只计入一次')
  assert.match(charge[0][0], /强化充能时间/)
  assert.match(charge[0][0], /大师杰作/)
  assert.doesNotMatch(charge[0][0], /T5/)
  assert.deepEqual(breakdown('w=852069910&mw=稳定性', '充能时间', 967, 951), [['T5', -16]])
  assert.deepEqual(breakdown('w=2485400469&perks=3956406253&mw=拔枪速度&mod=2274738792', '蓄力时间', 667, 516),
    [['弹性弓弦', -67], ['大师杰作', -34], ['T5', -17], ['强化拔枪速度', -33]])
  assert.deepEqual(breakdown('w=2485400469&perks=4185607275', '蓄力时间', 667, 700), [['高弹力弓弦', 33]])
  assert.deepEqual(breakdown('w=1715391576&perks=1783397184&mw=-', '弹匣', 5, 6), [['战术弹匣（强化保底）', 1]])
  assert.deepEqual(breakdown('w=1715391576&perks=1065371964&mw=-', '弹匣', 5, 6), [['附加弹匣', 1]])
})

test('weapons: statTip matches compute on double-counted perks, part specs, and P_CD stats', () => {
  const ctx = makeAppCtx({ win: { WPN_TEXT: TEXT_GZ } })
  const appSrc = APP_RAW.replace(
    /\}\(\)\);\s*$/,
    'poolReady(); window.__STATTIP_TEST = { WR, P, BY_HASH, compute, statTip, rollOf, poolRow, cellsOf, shownPlug, plugName };\n}());\n'
  )
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__STATTIP_TEST

  const findWeaponWithPlug = (nameSub, pred) => {
    for (let i = 0; i < T.WR.length; i++) {
      const pr = T.poolRow(i)
      if (!pr) continue
      for (let c = 0; c < pr[2].length; c++) {
        for (const cell of T.cellsOf(pr[2][c])) {
          const p = T.shownPlug(cell)
          if (T.plugName(p).includes(nameSub) && (!pred || pred(p))) return { i, c, p }
        }
      }
    }
    throw new Error(`No weapon found with plug ${nameSub}`)
  }

  const cases = [
    { nameSub: '钢铁握把', statName: '稳定性', pred: (p) => T.P.p[p][4].length > 0 },
    { nameSub: '高爆载荷', statName: '填装速度', pred: (p) => T.P.p[p][4].length > 0 },
    { nameSub: '禅意时刻', statName: '稳定性', pred: (p) => T.P.p[p][4].length > 0 },
    { nameSub: '防御握把', statName: '防御抗性', pred: null },
    { nameSub: '嫉妒军械库', statName: '弹药生成', pred: (p) => T.P.p[p][5].length > 0 },
  ]
  for (const { nameSub, statName, pred } of cases) {
    const hit = findWeaponWithPlug(nameSub, pred)
    const roll = T.rollOf(hit.i)
    roll.sel[hit.c] = hit.p
    const res = T.compute(hit.i, roll)
    const row = res.rows.find((r) => r.name === statName)
    assert.ok(row, `${nameSub} weapon must expose ${statName}`)
    const html = T.statTip(hit.i, row.s)
    const sumMatch = /<tr class="sum"><td>合计<\/td><td class="n">([^<]+)<\/td><\/tr>/.exec(html)
    assert.ok(sumMatch, `${nameSub} statTip must include 合计`)
    assert.equal(Number(sumMatch[1]), row.value, `${nameSub} statTip 合计应与属性条一致`)
    const occurrences = html.split(T.plugName(hit.p)).length - 1
    assert.equal(occurrences, 1, `${nameSub} 不应在 statTip 中重复计入两次`)
  }
})

test('weapons: BY_HASH null-prototype, andExpr incomplete token recovery, S.urlRoll race, and corrupted localStorage', async () => {
  const deps = 'function has(list, x) { return list.indexOf(x) !== -1; }\n'
  const { tokenize, parse } = weaponFns(['normQ', 'tokenize', 'parse'], deps)
  const keys = ['is', 'perk', 'stat', 'season', 'name']
  const q = (s) => JSON.parse(JSON.stringify(parse(tokenize(s), keys), (k, v) => k === 'tok' ? undefined : v))
  assert.deepEqual(q('() is:手炮'), { op: 'kw', k: 'is', v: '手炮' })
  assert.deepEqual(q('is: is:手炮'), { op: 'kw', k: 'is', v: '手炮' })
  assert.deepEqual(q('stat: is:手炮'), { op: 'kw', k: 'is', v: '手炮' })

  const ls = {
    'wpn.pins': '{"bad":1}',
    'wpn.rolls.v2': '[]',
    'wpn.rail': '"240px\\"><img src=x>"',
    'wpn.view': '"evil"',
  }
  const splitBody = fakeEl()
  const ctxCorrupt = makeAppCtx({
    win: { WPN_TEXT: TEXT_GZ },
    doc: {
      getElementById: (id) => id === 'find'
        ? fakeEl({ outerHTML: '<ol class="wpn-grid skel"></ol>', querySelector: (s) => s === '.wpn-body' ? splitBody : fakeEl() })
        : fakeEl(),
    },
    extra: {
      location: { href: 'http://localhost/weapons/index.html?w=constructor', pathname: '/weapons/index.html', search: '?w=constructor' },
      localStorage: { getItem: (k) => Object.prototype.hasOwnProperty.call(ls, k) ? ls[k] : null, setItem() {} },
    },
  })
  const appSrc = APP_RAW.replace(
    /\}\(\)\);\s*$/,
    'window.__EDGE_TEST = { S, WR, BY_HASH, pins, rollOf, defaultRoll, renderSplit, poolReady, textReady, open, syncFromUrl };\n}());\n'
  )
  vm.runInNewContext(appSrc, ctxCorrupt)
  const C = ctxCorrupt.window.__EDGE_TEST
  assert.equal(Object.getPrototypeOf(C.BY_HASH.wpn), null)
  assert.equal(Object.getPrototypeOf(C.BY_HASH.armor), null)
  assert.equal(Object.getPrototypeOf(C.BY_HASH.sets), null)
  assert.equal(C.S.sel, null, '?w=constructor 不得命中 Object.prototype')
  assert.deepEqual([...C.pins], [])
  assert.equal(C.S.rail, 240)
  assert.equal(C.S.view, 'grid')
  C.poolReady()
  C.textReady()
  C.S.rolls[C.WR[0][0]] = { sel: [] }
  const r0 = C.rollOf(0)
  assert.ok(r0 && !Array.isArray(r0.sel) && typeof r0.sel === 'object', '损坏的 roll.sel 应回退到 defaultRoll')
  C.S.rolls[C.WR[0][0]] = { sel: { 0: 9999999 } }
  const r0b = C.rollOf(0)
  assert.deepEqual(JSON.stringify(r0b), JSON.stringify(C.defaultRoll(0)))
  C.S.rail = 9999
  C.S.sel = 0
  C.renderSplit()
  assert.match(splitBody.innerHTML, /style="--rail:280px"/, 'renderSplit 应对 --rail 做数值范围夹紧')

  let resolvePool = null
  const poolGzBuf = zlib.gzipSync(Buffer.from(JSON.stringify(POOL_GZ)))
  const textGzBuf = zlib.gzipSync(Buffer.from(JSON.stringify(TEXT_GZ)))
  const wpnA = WPN_GZ.w[0][0]
  const idxB = WPN_GZ.w.findIndex((r, idx) => idx !== 0 && POOL_GZ.w[idx] && POOL_GZ.w[idx][4])
  assert.ok(idxB > 0, 'need a tiered weapon B to verify S.urlRoll does not overwrite its default tier')
  const wpnB = WPN_GZ.w[idxB][0]
  const ctxRace = makeAppCtx({
    win: { WPN_POOL: null, WPN_TEXT: null },
    extra: {
      Blob,
      TextDecoder,
      Response,
      DecompressionStream,
      fetch(url) {
        if (String(url).includes('pool.json.gz')) {
          return new Promise((resolve) => { resolvePool = () => resolve(new Response(poolGzBuf)) })
        }
        return Promise.resolve(new Response(textGzBuf))
      },
      location: {
        href: `http://localhost/weapons/index.html?w=${wpnA}&t=1&mw=-`,
        pathname: '/weapons/index.html',
        search: `?w=${wpnA}&t=1&mw=-`,
      },
    },
  })
  vm.runInNewContext(appSrc, ctxRace)
  const R = ctxRace.window.__EDGE_TEST
  assert.equal(R.S.sel, 0)
  assert.equal(R.S.urlRoll && R.S.urlRoll.sel, 0)
  await new Promise((r) => setImmediate(r))
  R.open('wpn', idxB)
  assert.equal(R.S.sel, idxB)
  assert.equal(R.S.urlRoll, null, '切到另一把武器时必须清除旧 S.urlRoll')
  assert.ok(typeof resolvePool === 'function', 'pool.json.gz 应处于异步加载中')
  resolvePool()
  for (let k = 0; k < 20 && !ctxRace.window.WPN_POOL; k++) await new Promise((r) => setTimeout(r, 10))
  assert.ok(ctxRace.window.WPN_POOL, 'pool.json.gz 应已完成异步加载')
  assert.equal(R.rollOf(idxB).t, 5, '延迟到达的 pool 不得把旧武器 URL roll (t=1) 写入新武器')
  assert.deepEqual(JSON.stringify(R.S.rolls[wpnB]), JSON.stringify(R.defaultRoll(idxB)))
})

test('weapons armor scope renders class quick chips in canonical order via wpn-boot icon pack', () => {
  const presetBox = fakeEl()
  const ctx = makeAppCtx({
    win: {
      WPN_PACKS: {
        ver: { 'wpn-boot': 'deadbeef' },
        loaded: {},
        failed: {},
        load: () => new Promise(() => {}),
      },
    },
    doc: {
      getElementById: (id) => id === 'find'
        ? fakeEl({
          outerHTML: '<ol class="wpn-grid skel"></ol>',
          querySelector: (s) => s === '.wpn-presets' ? presetBox : fakeEl(),
        })
        : fakeEl(),
    },
    extra: {
      location: { href: 'http://localhost/weapons/index.html?s=armor', pathname: '/weapons/index.html', search: '?s=armor' },
    },
  })
  const appSrc = APP_RAW.replace(
    /\}\(\)\);\s*$/,
    'window.__ARMOR_PRESET_TEST = { V, S, quickGroups, renderPresets };\n}());\n'
  )
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__ARMOR_PRESET_TEST
  assert.equal(T.S.scope, 'armor')
  T.renderPresets()
  const groups = T.quickGroups()
  assert.equal(groups.length, 1)
  assert.equal(groups[0][0], 'cls')
  assert.deepEqual(Array.from(groups[0][1], (x) => x[0]), ['is:猎人', 'is:泰坦', 'is:术士'])
  const html = presetBox.innerHTML
  for (const c of ['猎人', '泰坦', '术士']) {
    const rel = T.V.o.cls[c]
    assert.ok(rel && rel.startsWith('elements/class-abilities/icons/'), `${c} 缺少职业图标路径`)
    assert.ok(html.includes(`data-ico-k="${rel}"`), `${c} 职业图标未走 SSIP pack key`)
    assert.ok(html.includes('data-ico-g="boot"'), `${c} 职业图标未归属 boot 包`)
    assert.match(html, new RegExp(`aria-label="${c} · \\d+"`), `${c} 缺少 aria-label`)
  }
  const mf = readGz('assets/packs/index.json.gz')
  for (const c of ['猎人', '泰坦', '术士']) {
    assert.ok((mf.m['wpn-boot'] || []).includes(T.V.o.cls[c]), `${T.V.o.cls[c]} 未打入 wpn-boot 包`)
  }
})

test('weapons: isEnhancedPlug ignores substring matches on base perks and adept mods', () => {
  const ctx = makeAppCtx()
  const appSrc = APP_RAW.replace(
    /\}\(\)\);\s*$/,
    'poolReady(); window.__ENH_TEST = { P, isEnhancedPlug };\n}());\n'
  )
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__ENH_TEST
  const byHash = Object.fromEntries(T.P.p.map((p, idx) => [String(p[0]), idx]))
  for (const baseHash of ['2680121939', '3523296417', '1225726778', '5699512']) {
    assert.ok(byHash[baseHash] != null, `基础词条/模组 ${baseHash} 应在池中`)
    assert.equal(T.isEnhancedPlug(byHash[baseHash], null), false, `${baseHash} 不得按名称子串误判为强化插件`)
  }
  assert.equal(T.isEnhancedPlug(byHash['3839493627'], null), true, '真正强化电池 3839493627 应判为强化插件')
})

test('weapons S2: STAT_EN/STAT_TAG, armor is: aliases, lowerBetter from pool.s[i][3], and wpn.rolls.v2 hash persistence', () => {
  const saved = {}
  const ctx = makeAppCtx({
    extra: {
      performance: { now: () => 0 },
      localStorage: {
        getItem: (k) => Object.prototype.hasOwnProperty.call(saved, k) ? saved[k] : null,
        setItem: (k, v) => { saved[k] = String(v) },
      },
    },
  })
  const appSrc = APP_RAW.replace(
    /\}\(\)\);\s*$/,
    'poolReady(); window.__S2_TEST = { P, WR, S, STAT_EN, STAT_TAG, isKey, IS, IS_GLYPH, rollOf, saveRoll, defaultRoll, poolRow, cellsOf, shownPlug, modsOf, syncStatsDom };\n}());\n'
  )
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__S2_TEST
  assert.equal(T.STAT_EN.draw, '蓄力时间')
  assert.equal(T.STAT_EN.drawtime, '蓄力时间')
  assert.equal(T.STAT_EN.chargerate, '充能效率')
  assert.equal('guard' in T.STAT_EN, false)
  assert.equal('guardefficiency' in T.STAT_EN, false)
  assert.equal(T.STAT_TAG['蓄力时间'], 'draw')
  assert.equal(T.STAT_TAG['充能效率'], 'chargerate')
  assert.equal('拉弓时间' in T.STAT_TAG, false)
  assert.equal('防御效率' in T.STAT_TAG, false)
  assert.equal('充能速率' in T.STAT_TAG, false)
  assert.ok(T.IS_GLYPH['胸甲'] && T.IS_GLYPH['腿甲'])
  assert.equal(Boolean(T.isKey('armor', '胸部护甲')), true)
  assert.equal(Boolean(T.isKey('armor', '腿部护甲')), true)
  for (const name of ['蓄力时间', '充能时间', '发热量']) {
    const sIdx = T.P.s.findIndex((s) => s[1] === name)
    assert.ok(sIdx >= 0 && T.P.s[sIdx][3] === 1, `${name} should be marked lower-better in pool.s[i][3]`)
  }
  const rangeIdx = T.P.s.findIndex((s) => s[1] === '射程')
  assert.ok(rangeIdx >= 0 && !T.P.s[rangeIdx][3], '射程 should be higher-better in pool.s[i][3]')
  const numEls = {}
  const makeNumEl = () => {
    const classes = new Set()
    return {
      textContent: '',
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      _classes: classes,
    }
  }
  const testStatNames = ['蓄力时间', '充能时间', '发热量', '射程']
  const testStatIdxs = testStatNames.map((n) => T.P.s.findIndex((s) => s[1] === n))
  for (const sIdx of testStatIdxs) numEls[String(sIdx)] = makeNumEl()
  const pane = {
    firstChild: {},
    isConnected: true,
    querySelectorAll: (sel) => sel === '[data-num]'
      ? testStatIdxs.map((sIdx) => Object.assign(numEls[String(sIdx)], { getAttribute: () => String(sIdx) }))
      : [],
  }
  const mkRes = (val) => ({
    rows: testStatIdxs.map((sIdx, k) => ({ s: sIdx, name: testStatNames[k], value: val, numeric: true })),
    byStat: {},
  })
  T.syncStatsDom(pane, 0, mkRes(500), null, false)
  T.syncStatsDom(pane, 0, mkRes(600), null, true)
  for (const [k, name] of testStatNames.entries()) {
    const el = numEls[String(testStatIdxs[k])]
    if (name === '射程') {
      assert.equal(el.classList.contains('is-up'), true, `${name} increasing should mark is-up`)
      assert.equal(el.classList.contains('is-dn'), false)
    } else {
      assert.equal(el.classList.contains('is-dn'), true, `${name} increasing should mark is-dn`)
      assert.equal(el.classList.contains('is-up'), false)
    }
  }
  T.syncStatsDom(pane, 0, mkRes(400), null, true)
  for (const [k, name] of testStatNames.entries()) {
    const el = numEls[String(testStatIdxs[k])]
    if (name === '射程') {
      assert.equal(el.classList.contains('is-dn'), true, `${name} decreasing should mark is-dn`)
      assert.equal(el.classList.contains('is-up'), false)
    } else {
      assert.equal(el.classList.contains('is-up'), true, `${name} decreasing should mark is-up`)
      assert.equal(el.classList.contains('is-dn'), false)
    }
  }

  const wIdx = T.WR.findIndex((_, i) => T.poolRow(i)[2].some((c) => T.cellsOf(c).length > 1) && T.modsOf(i).length > 0)
  assert.ok(wIdx >= 0, 'need weapon with selectable column and mod pool')
  const pr = T.poolRow(wIdx)
  const cIdx = pr[2].findIndex((c) => T.cellsOf(c).length > 1)
  const altPlugIdx = T.shownPlug(T.cellsOf(pr[2][cIdx])[1])
  const altModIdx = T.modsOf(wIdx)[0]
  const roll = T.rollOf(wIdx)
  roll.sel[cIdx] = altPlugIdx
  roll.mod = altModIdx
  T.saveRoll(wIdx)
  assert.equal('wpn.rolls' in saved, false)
  const dumped = JSON.parse(saved['wpn.rolls.v2'])
  const wh = T.WR[wIdx][0]
  assert.equal(dumped[wh].sel[cIdx], T.P.p[altPlugIdx][0])
  assert.equal(dumped[wh].mod, T.P.p[altModIdx][0])

  const saved2 = {
    'wpn.rolls.v2': JSON.stringify({
      [wh]: { sel: { [cIdx]: T.P.p[altPlugIdx][0], 99: 12345 }, mw: '', lv: 10, t: 5, mod: 99999999, cat: 0 },
    }),
  }
  const ctx2 = makeAppCtx({
    extra: {
      localStorage: {
        getItem: (k) => Object.prototype.hasOwnProperty.call(saved2, k) ? saved2[k] : null,
        setItem: (k, v) => { saved2[k] = String(v) },
      },
    },
  })
  vm.runInNewContext(appSrc, ctx2)
  const T2 = ctx2.window.__S2_TEST
  const restored = T2.rollOf(wIdx)
  assert.equal(restored.sel[cIdx], altPlugIdx, 'valid plug hash should restore')
  assert.equal(99 in restored.sel, false, 'out-of-range column should be dropped')
  assert.equal(restored.mod, -1, 'invalid mod hash should fall back to -1')
})
