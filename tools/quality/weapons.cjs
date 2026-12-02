'use strict'
const {
  assert, fs, path, vm, zlib, site,
  test, funcSource,
} = require('./harness.cjs')

// ── 武器库：weapons/app.js 的纯函数 ─────────────────────────────────────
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
  const catalog = {}
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/index.js'), 'utf8'), { window: catalog })
  const { v, w } = catalog.WPN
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
  // is: 的表不带原型：普通对象上 is:toString 取到原型函数，调用为真，整库都算命中。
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

test('weapons: index.js sources list contains no boilerplate or unparsed tags', () => {
  const text = fs.readFileSync(path.join(site, 'weapons/index.js'), 'utf8')
  const ctx = { window: {} }
  vm.createContext(ctx)
  vm.runInContext(text, ctx)
  const srcs = ctx.window.WPN.v.src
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
  const text = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
  const grab = (name) => {
    const m = new RegExp('var ' + name + ' = (\\[[\\s\\S]*?\\]);').exec(text)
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
  // 枪甲: 治疗弹匣|狂乱, 枪乙: 狂乱|治疗弹匣, 枪丙: 治疗弹匣+狂乱|墓碑
  assert.deepEqual(q('perk1:治疗弹匣 perk2:狂乱'), [0], 'perk1/perk2 应严格匹配各自特性栏，不自动换列')
  assert.deepEqual(q('perk1:狂乱 perk2:治疗弹匣'), [1], '反写只命中反序武器')
  assert.deepEqual(q('(perk1:治疗弹匣 or perk1:墓碑) (perk2:狂乱 or perk2:墓碑)'), [0, 2], '括号组相与时各自按固定特性栏匹配')
  assert.deepEqual(q('perk1:墓碑'), [], 'perk1 不应命中只在第 2 特性栏出现的词条')
  assert.deepEqual(q('perk2:墓碑'), [2], 'perk2 应命中第 2 特性栏词条')
  assert.deepEqual(q('-perk1:墓碑'), [0, 1, 2], '-perk1 只排除第 1 特性栏含该词条的武器')
  assert.deepEqual(q('-perk2:墓碑'), [0, 1], '-perk2 排除第 2 特性栏含该词条的武器')
  assert.deepEqual(q('not (perk1:治疗弹匣 perk2:狂乱)'), [1, 2], '对组合取反只排除正序命中项')
  assert.deepEqual(q('perk1:治疗弹匣 -perk2:墓碑'), [0], '正向 perk1 与否定 perk2 各自按固定特性栏判定')
  // col1-col5 stay strictly fixed
  assert.deepEqual(q('col3:治疗弹匣 col4:狂乱'), [0], 'col3/col4 固定列不换列')
  assert.deepEqual(q('col3:狂乱 col4:治疗弹匣'), [1], 'col3/col4 反写只命中反序枪')
  assert.deepEqual(q('col1:枪管A col2:弹匣B col5:加速突击'), [0, 1, 2], 'col1/col2/col5 固定匹配对应栏')
})

test('weapons: Spread Shot HC and Heavy Burst Shotgun use 1.2x ADS scalar and effectiveZoomScale scales Zoom display', () => {
  const appText = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
  const grabObj = (name) => {
    const m = new RegExp('var ' + name + ' = (\\{[\\s\\S]*?\\n  \\});').exec(appText)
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
})
test('weapons: card, detail swap, resetroll, hoverRaf cancellation, and focusin/focusout invariants', () => {
  const appSrc = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
    .replace(/\}\(\)\);\s*$/, 'window.__WPN_TEST = { S, card, weaponDetail, armorDetail, setDetail, factsHtml, defaultRoll, sameRoll, rollOf, renderDetail, renderBrowse, poolReady, textReady, getDetailKey: () => detailKey, getHoverRaf: () => hoverRaf, setHoverRaf: (id) => { hoverRaf = id } };\n}());\n')
  const wpnBox = { window: {} }
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/index.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/pool.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/text.js'), 'utf8'), wpnBox)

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
    querySelector(sel) {
      if (sel === '.wpn-detail') return detailBox
      return null
    },
  }
  const fakeEl = () => ({
    innerHTML: '',
    outerHTML: '<ol class="wpn-grid skel"></ol>',
    value: '',
    hidden: false,
    lastElementChild: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    removeAttribute() {},
    getAttribute: () => '',
    addEventListener() {},
    appendChild() {},
    insertBefore() {},
    insertAdjacentHTML() {},
    prepend() {},
    remove() {},
    getBoundingClientRect: () => ({ height: 47, top: 0, left: 0, right: 100, bottom: 47, width: 100 }),
    querySelector: (s) => s === '.wpn-body' ? bodyEl : fakeEl(),
    querySelectorAll: () => [],
  })
  const ctx = {
    window: {
      WPN: wpnBox.window.WPN,
      WPN_POOL: wpnBox.window.WPN_POOL,
      WPN_TEXT: wpnBox.window.WPN_TEXT,
      addEventListener() {},
      matchMedia: () => ({ matches: false }),
      scrollTo() {},
      scrollX: 0,
      scrollY: 0,
      innerHeight: 900,
    },
    location: { href: 'http://localhost/weapons/index.html', pathname: '/weapons/index.html', search: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams,
    URL,
    ResizeObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    requestAnimationFrame: () => 77,
    cancelAnimationFrame: (id) => { canceledRafs.push(id) },
    setTimeout: () => 1,
    clearTimeout() {},
    console,
    document: {
      currentScript: { src: 'http://localhost/weapons/app.js' },
      activeElement: null,
      documentElement: { clientWidth: 1440, style: { setProperty() {} } },
      body: { appendChild() {} },
      head: { appendChild() {} },
      createElement: () => fakeEl(),
      createElementNS: () => fakeEl(),
      getElementById: (id) => id === 'find' ? fakeEl() : { getAttribute: () => '0 0 36 18' },
      querySelector: () => fakeEl(),
      addEventListener(type, fn) { docListeners[type] = fn },
    },
  }
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__WPN_TEST
  T.poolReady()
  T.textReady()

  // 1. Exotic armor cards include .is-exo class
  T.S.scope = 'armor'
  assert.match(T.card(0, 0), /class="wpn-card is-exo"/)

  // 2. .facts chips render plain .toggle buttons without rarity/element border classes for all weapon rarities
  T.S.scope = 'wpn'
  const rareIdx = wpnBox.window.WPN.w.findIndex((r) => r[8] === 4)
  const exoIdx = wpnBox.window.WPN.w.findIndex((r) => r[8] === 6)
  assert.ok(rareIdx >= 0 && exoIdx >= 0)
  for (const idx of [0, rareIdx, exoIdx]) {
    const fh = T.factsHtml(idx)
    assert.doesNotMatch(fh, /toggle (?:leg|exo)|data-el=/)
  }

  // 3. weaponDetail only shows 重置配置 when roll differs from defaultRoll
  const defHtml = T.weaponDetail(0, false)
  assert.doesNotMatch(defHtml, /data-act="resetroll"/)
  assert.doesNotMatch(defHtml, /class="wpn-one swap"/)
  const roll = T.rollOf(0)
  roll.cat = 1
  const dirtyHtml = T.weaponDetail(0, true)
  assert.match(dirtyHtml, /<button type="button" class="op" data-act="resetroll">重置配置<\/button>/)
  assert.match(dirtyHtml, /class="wpn-one swap"/)
  delete T.S.rolls[wpnBox.window.WPN.w[0][0]]

  // 4. renderDetail cancels pending hoverRaf, only applies .swap when item changes, and restores focus inside .wpn-detail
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

  // 5. focusin ignores non-:focus-visible (pointer click) and focusout ignores unrelated blur targets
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

test('weapons: PvP simulator, perk-fx, exotic overrides, and FX align with godroll.tv', () => {
  const perkFx = JSON.parse(fs.readFileSync(path.join(site, 'weapons/perk-fx.json'), 'utf8'))
  const wpnBox = { window: {} }
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/index.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/pool.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/text.js'), 'utf8'), wpnBox)
  const appSrc = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
    .replace(/\}\(\)\);\s*$/, 'PERK_FX = __PFX; poolReady(); textReady(); pvpReady(); window.__PVP_TEST = Object.assign({ S, WR, BY_HASH, V, P, HSTAT, SIDX, PIDX, rollOf, defaultRoll, compute, plugButton, plugName, cellsOf, shownPlug, poolRow, fxDmgOf, fxAll, resolvedPerkSpec, basePlugFor, hasPerkBadge, perkSteps, perkStepOf, perkSpec, resolveAmmoSpec }, PVP);\n}());\n')
  const pvpSrc = fs.readFileSync(path.join(site, 'weapons/pvp.js'), 'utf8')
  const fakeEl = () => ({
    innerHTML: '', outerHTML: '', value: '', hidden: false,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => '',
    addEventListener() {}, appendChild() {}, insertBefore() {}, insertAdjacentHTML() {}, prepend() {}, remove() {},
    getBoundingClientRect: () => ({ height: 47, top: 0, left: 0, right: 100, bottom: 47, width: 100 }),
    querySelector: () => fakeEl(), querySelectorAll: () => [],
  })
  const ctx = {
    __PFX: perkFx,
    window: { WPN: wpnBox.window.WPN, WPN_POOL: wpnBox.window.WPN_POOL, WPN_TEXT: wpnBox.window.WPN_TEXT, addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {}, scrollX: 0, scrollY: 0, innerHeight: 900 },
    location: { href: 'http://localhost/weapons/index.html', pathname: '/weapons/index.html', search: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams, URL,
    ResizeObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {},
    console,
    document: {
      currentScript: { src: 'http://localhost/weapons/app.js' }, activeElement: null,
      documentElement: { clientWidth: 1440, style: { setProperty() {} } },
      body: { appendChild() {} }, head: { appendChild() {} },
      createElement: () => fakeEl(), createElementNS: () => fakeEl(),
      getElementById: () => fakeEl(), querySelector: () => fakeEl(), addEventListener() {},
    },
  }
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

  // 1. Last Thursday (3813721211): clean, default, and Weapons Stat sweep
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

  // 2. Elemental Capacitor (711234314 on Timeworn Wayfarer 1886840007)
  const iEc = T.BY_HASH.wpn['1886840007']
  const rollEc = T.rollOf(iEc)
  rollEc.sel[2] = pickByName(iEc, 2, '元素电容')
  const ecHash = String(T.P.p[rollEc.sel[2]][0])
  const ecBaseRes = T.compute(iEc, rollEc)
  const ecCell = T.cellsOf(T.poolRow(iEc)[2][2]).find((c) => T.shownPlug(c) === rollEc.sel[2])
  assert.match(T.plugButton(2, ecCell, {}, true, false, 'Primary', ecBaseRes), /class="perk-stack-badge deactivated"/)
  T.S.perkStep[ecHash] = 0 // Solar -> Reload
  const ecSolar = T.compute(iEc, rollEc)
  assert.ok(ecSolar.byStat[T.HSTAT[4188031367]].value > ecBaseRes.byStat[T.HSTAT[4188031367]].value)
  assert.match(T.plugButton(2, ecCell, {}, true, false, 'Primary', ecSolar), /element-badge.*element-icon/)
  T.S.perkStep[ecHash] = 1 // Arc -> Handling
  const ecArc = T.compute(iEc, rollEc)
  assert.ok(ecArc.byStat[T.HSTAT[943549884]].value > ecBaseRes.byStat[T.HSTAT[943549884]].value)
  delete T.S.perkStep[ecHash]

  // 3. Gnawing Hunger (214545213): default + Rampage step + Kill Clip + Target Lock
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
  assert.equal(ghRamp.bodyDmg.toFixed(2), '20.63')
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

  // 4. The Wizened Rebuke (2290416): Accelerated Coils & Liquid Coils (enhanced battery -> basePlugFor)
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

  // 5. Exotics & Area Denial
  const byEn = (en) => T.P.en.indexOf(en)
  assert.equal(T.pvpView(byEn('Graviton Lance'), T.compute(byEn('Graviton Lance'), T.rollOf(byEn('Graviton Lance')))).ttk.toFixed(2), '0.90')
  assert.equal(T.pvpView(byEn('Crimson'), T.compute(byEn('Crimson'), T.rollOf(byEn('Crimson')))).ttk.toFixed(3), '0.867')
  assert.equal(T.pvpView(byEn('Vex Mythoclast'), T.compute(byEn('Vex Mythoclast'), T.rollOf(byEn('Vex Mythoclast')))).ttk.toFixed(2), '0.75')
  assert.equal(T.pvpView(byEn('The Chaperone'), T.compute(byEn('The Chaperone'), T.rollOf(byEn('The Chaperone')))).kill, '1 精准')
  assert.equal(T.pvpView(byEn('Forerunner'), T.compute(byEn('Forerunner'), T.rollOf(byEn('Forerunner')))).ttk.toFixed(2), '0.60')
  const heirloomV = T.pvpView(byEn('Heirloom'), T.compute(byEn('Heirloom'), T.rollOf(byEn('Heirloom'))))
  assert.equal(heirloomV.ttk, null)
  assert.equal(heirloomV.kill, '2 直击')
  const lsV = T.pvpView(byEn('Lost Signal'), T.compute(byEn('Lost Signal'), T.rollOf(byEn('Lost Signal'))))
  assert.equal(lsV.ttk.toFixed(2), '2.75')
  assert.equal(lsV.kill, '1 次发射 + 领域')

  // 6. Bow + Archer's Tempo, Heavy GL Impact+Blast split, and Stateful Chrono Perks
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

  // Enhanced Overcharged Battery (65604327) & Sword Logic (31345821 / 639190697) multi-stack badge regression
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

  // 7. PVP_DISABLED, PVP_STRIP_DMG, and FX_GROUPS (Bakris PvE-only, Oathkeeper -33ms drawTime, Loader 0.85)
  assert.equal(T.getPerkDamageModifier({ dmg: 1.5 }, 0, true, '1545231802', 'Pulse Rifle', 'Primary'), null)
  assert.equal(T.getPerkDamageModifier(perkFx['1954620775'], 0, true, '1954620775', 'Hand Cannon', 'Primary'), null)
  assert.equal(T.getPerkDamageModifier(perkFx['1954620775'], 0, false, '1954620775', 'Hand Cannon', 'Primary').dmg, 1.3)

  T.S.fx = ['508515818'] // Mask of Bakris (pveDmg only)
  const bakrisFx = T.fxAll().find((f) => f.id === '508515818')
  assert.equal(T.fxDmgOf(bakrisFx, true), 1)
  assert.ok(T.fxDmgOf(bakrisFx, false) > 1)
  T.S.fx = ['1449897496'] // Oathkeeper (+10 draw time stat -> -33ms on Bow)
  assert.equal(T.pvpView(iBow, T.compute(iBow, rollBow)).dispRpm, 634)
  T.S.fx = ['2586562813'] // Loader (0.85 reload duration)
  const ghLoader = T.pvpView(iGh, T.compute(iGh, T.rollOf(iGh)))
  assert.ok(ghLoader.rs < ghDef.rs * 0.86)
  T.S.fx = []

  // 8. Fixed single-cell conditional traits start deactivated and toggle via badge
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
})

test('weapons: completing an unused prefetch preserves loaded browse results', () => {
  let script
  const cards = Array.from({ length: 240 }, (_, i) => i)
  const ctx = {
    URL, HERE: 'https://example.test/weapons/app.js', loads: {}, window: {},
    document: { createElement: () => ({}), head: { appendChild(el) { script = el } } },
    poolReady() {}, textReady() {},
    render() { cards.length = 120 }
  }
  vm.createContext(ctx)
  vm.runInContext(funcSource('weapons/app.js', 'need'), ctx)
  ctx.need('pool')
  ctx.window.WPN_POOL = { p: [], s: [] }
  script.onload()
  assert.equal(cards.length, 240)
})

test('weapons: removing a filter preserves an uncommitted search', () => {
  const src = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
  const query = src.slice(src.indexOf('  function setQuery(q, push)'), src.indexOf('  function addToken(tok)'))
  const events = src.slice(src.indexOf("  input.addEventListener('beforeinput',"), src.indexOf("  input.addEventListener('click', suggest)"))
  const remove = src.slice(src.indexOf("      case 'unpill':"), src.indexOf("      case 'open':", src.indexOf("      case 'unpill':")))
  function edit(old, next, start, end, tokens, a, b) {
    const listeners = {}
    const timers = new Map()
    let timer = 0
    const ctx = {
      S: { q: old },
      input: { value: old, selectionStart: start, selectionEnd: end, addEventListener(k, fn) { listeners[k] = fn } },
      tokens, typing: 0, draft: null, inputEdit: null,
      el: { getAttribute(k) { return { 'data-a': String(a), 'data-b': String(b) }[k] } },
      clearTimeout(id) { timers.delete(id) },
      setTimeout(fn) { timers.set(++timer, fn); return timer },
      evaluate() {}, writeUrl() {}, render() {}, closeAc() {}, suggest() {}
    }
    vm.createContext(ctx)
    vm.runInContext(query + events, ctx)
    listeners.beforeinput({ inputType: 'insertText' })
    ctx.input.value = next
    listeners.input()
    vm.runInContext('(function(){switch("unpill"){' + remove + '}})()', ctx)
    for (const fn of timers.values()) fn()
    return ctx.S.q
  }
  const filter = 'perk:火'
  const token = [{ a: 0, b: filter.length }]
  assert.equal(edit(filter, filter + ' 冰', filter.length, filter.length, token, 0, filter.length).trim(), '冰')
  assert.equal(edit(filter, '冰 ' + filter, 0, 0, token, 0, filter.length).trim(), '冰')
  assert.equal(edit(filter, 'perk:水', 5, 6, token, 0, filter.length), 'perk:水')
  const repeated = filter + ' ' + filter
  const tokens = [{ a: 0, b: filter.length }, { a: filter.length + 1, b: repeated.length }]
  assert.equal(edit(repeated, repeated + ' 冰', repeated.length, repeated.length, tokens, filter.length + 1, repeated.length).trim().replace(/\s+/g, ' '), filter + ' 冰')
})

test('weapons: pvp module loads only on demand, sets high priority, and surfaces load errors', () => {
  const inserted = []
  const wpnBox = { window: {} }
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/index.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/pool.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/text.js'), 'utf8'), wpnBox)
  const fakeEl = () => ({
    innerHTML: '', outerHTML: '', value: '', hidden: false,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => '',
    addEventListener() {}, appendChild() {}, insertBefore() {}, insertAdjacentHTML() {}, prepend() {}, remove() {},
    getBoundingClientRect: () => ({ height: 47, top: 0, left: 0, right: 100, bottom: 47, width: 100 }),
    querySelector: () => fakeEl(), querySelectorAll: () => [],
  })
  const findEl = fakeEl()
  const ctx = {
    __PFX: JSON.parse(fs.readFileSync(path.join(site, 'weapons/perk-fx.json'), 'utf8')),
    window: { WPN: wpnBox.window.WPN, WPN_POOL: wpnBox.window.WPN_POOL, WPN_TEXT: wpnBox.window.WPN_TEXT, addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {}, scrollX: 0, scrollY: 0, innerHeight: 900 },
    location: { href: 'http://localhost/weapons/index.html', pathname: '/weapons/index.html', search: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams, URL,
    ResizeObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {},
    console: { error() {}, warn() {}, log() {} },
    document: {
      currentScript: { src: 'http://localhost/weapons/app.js' }, activeElement: null,
      documentElement: { clientWidth: 1440, style: { setProperty() {} } },
      body: { appendChild() {} },
      head: { appendChild(el) { inserted.push(el) } },
      createElement: () => fakeEl(), createElementNS: () => fakeEl(),
      getElementById: (id) => id === 'find' ? findEl : fakeEl(),
      querySelector: () => fakeEl(), addEventListener() {},
    },
  }
  const appSrc = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
    .replace(/\}\(\)\);\s*$/, 'PERK_FX = __PFX; poolReady(); textReady(); window.__PVP_LAZY = { S, statsBlock, compute, renderDetail, need };\n}());\n')
  vm.runInNewContext(appSrc, ctx)
  const T = ctx.window.__PVP_LAZY
  const pveHtml = T.statsBlock(0, T.compute(0, { sel: {}, mw: '', lv: 1, t: 1, mod: -1, cat: 0 }), null)
  assert.equal(inserted.some((el) => String(el.src).endsWith('/weapons/pvp.js')), false, 'PvE 不应加载 pvp.js')
  assert.doesNotMatch(pveHtml, /PvP 模拟器载入中/)

  T.S.sel = 0
  T.S.statsMode = 'pvp'
  const loadingHtml = T.statsBlock(0, T.compute(0, { sel: {}, mw: '', lv: 1, t: 1, mod: -1, cat: 0 }), null)
  assert.match(loadingHtml, /PvP 模拟器载入中/)
  const pvpTag = inserted.find((el) => String(el.src).endsWith('/weapons/pvp.js'))
  assert.ok(pvpTag, '切到 PvP 模式时应插入 weapons/pvp.js')
  assert.equal(pvpTag.fetchPriority, 'high')

  pvpTag.onerror()
  const errHtml = T.statsBlock(0, T.compute(0, { sel: {}, mw: '', lv: 1, t: 1, mod: -1, cat: 0 }), null)
  assert.match(errHtml, /data-act="retry-load" data-v="pvp"/)
  const beforeRetryCount = inserted.filter((el) => String(el.src).endsWith('/weapons/pvp.js')).length
  let retried = 0
  assert.equal(ctx.window.__PVP_LAZY.need('pvp', () => { retried++ }, true), false, 'retry should dispatch new script load')
  const retryTags = inserted.filter((el) => String(el.src).endsWith('/weapons/pvp.js'))
  assert.equal(retryTags.length, beforeRetryCount + 1)

  vm.runInContext(fs.readFileSync(path.join(site, 'weapons/pvp.js'), 'utf8'), ctx)
  retryTags[retryTags.length - 1].onload()
  assert.ok(retried >= 1, 'retry callback should run after pvp.js finishes loading')
  const readyHtml = T.statsBlock(0, T.compute(0, { sel: {}, mw: '', lv: 1, t: 1, mod: -1, cat: 0 }), null)
  assert.match(readyHtml, /class="pvp-stats"/)
})

test('weapons: usedByHtml toggles Aegis builds cleanly and evaluate defers text.js on name hits', () => {
  const inserted = []
  const wpnBox = { window: {} }
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/index.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/pool.js'), 'utf8'), wpnBox)
  const docListeners = {}
  const fakeEl = () => ({
    innerHTML: '', outerHTML: '', value: '', hidden: false,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => '',
    addEventListener() {}, appendChild() {}, insertBefore() {}, insertAdjacentHTML() {}, prepend() {}, remove() {},
    getBoundingClientRect: () => ({ height: 47, top: 0, left: 0, right: 100, bottom: 47, width: 100 }),
    querySelector: () => fakeEl(), querySelectorAll: () => [],
  })
  const findEl = fakeEl()
  const storeMap = new Map()
  const ctx = {
    window: {
      WPN: wpnBox.window.WPN,
      WPN_POOL: wpnBox.window.WPN_POOL,
      addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {}, scrollX: 0, scrollY: 0, innerHeight: 900,
    },
    location: { href: 'http://localhost/weapons/index.html', pathname: '/weapons/index.html', search: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: (k) => storeMap.get(k) ?? null, setItem: (k, v) => storeMap.set(k, v) },
    URLSearchParams, URL,
    ResizeObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {},
    console: { error() {}, warn() {}, log() {} },
    document: {
      currentScript: { src: 'http://localhost/weapons/app.js' }, activeElement: null,
      documentElement: { clientWidth: 1440, style: { setProperty() {} } },
      body: { appendChild() {} },
      head: { appendChild(el) { inserted.push(el) } },
      createElement: () => fakeEl(), createElementNS: () => fakeEl(),
      getElementById: (id) => id === 'find' ? findEl : fakeEl(),
      querySelector: () => fakeEl(),
      addEventListener(type, fn) { docListeners[type] = fn },
    },
  }
  const appSrc = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
    .replace(/\}\(\)\);\s*$/, 'poolReady(); window.__B3 = { S, evaluate, usedByHtml, getT: () => T, setT: (v) => { T = v }, resetTextLoad: () => { waiting.text = false; delete loads.text; } };\n}());\n')
  vm.runInNewContext(appSrc, ctx)
  const B = ctx.window.__B3

  // 1. Bare-word query matching index.js should NOT fetch text.js upfront
  B.S.q = '枯萎囤积'
  B.evaluate()
  assert.equal(inserted.some((el) => /\/weapons\/text\.js(?:\?|$)/.test(String(el.src))), false,
    '仅搜武器名命中时不应请求 2.1MB 的 text.js')

  // 2. sets scope bare-word hitting set name SHOULD still fetch text.js for bonus body text
  inserted.length = 0
  B.S.scope = 'sets'
  B.S.q = wpnBox.window.WPN.t[0][1]
  B.evaluate()
  assert.equal(inserted.some((el) => /\/weapons\/text\.js(?:\?|$)/.test(String(el.src))), true,
    '套装范围裸词检索仍需拉取 text.js 以匹配套装效果正文')

  // 3. Negated bare word with non-empty results SHOULD still fetch text.js
  inserted.length = 0
  B.resetTextLoad()
  B.S.scope = 'wpn'
  B.S.q = '-不存在的描述词'
  B.evaluate()
  assert.equal(inserted.some((el) => /\/weapons\/text\.js(?:\?|$)/.test(String(el.src))), true,
    '带否定裸词且存在非命中结果时仍需拉取 text.js')

  // 4. 0-hit bare-word or explicit perk: keyword SHOULD fetch text.js
  inserted.length = 0
  B.resetTextLoad()
  B.S.q = '绝无此枪描述词'
  B.evaluate()
  assert.equal(inserted.some((el) => /\/weapons\/text\.js(?:\?|$)/.test(String(el.src))), true,
    '零命中降级回查说明时应当触发载入 text.js')

  // 5. usedByHtml renders via builds/card.js + catalog and toggles Aegis builds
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

  // 1. decodeGzBuffer handles both raw gzip bytes and already-decompressed UTF-8 JSON
  const rawJson = JSON.stringify({ ver: 'v2', p: [], s: [] })
  const gzBuf = zlib.gzipSync(Buffer.from(rawJson, 'utf8'))
  const gzAB = gzBuf.buffer.slice(gzBuf.byteOffset, gzBuf.byteOffset + gzBuf.byteLength)
  const plainBuf = Buffer.from(rawJson, 'utf8')
  const plainAB = plainBuf.buffer.slice(plainBuf.byteOffset, plainBuf.byteOffset + plainBuf.byteLength)
  assert.equal(await ctx.decodeGzBuffer(gzAB), rawJson)
  assert.equal(await ctx.decodeGzBuffer(plainAB), rawJson)

  // 2. loadGzData validates before caching, prunes older version keys, and serves cache hits without fetch
  const staleUrl = 'https://starside.work/weapons/pool.json.gz?v=v1'
  cacheMap.set(staleUrl, new Response(gzAB))
  fetchPayload = gzAB
  const got1 = await ctx.loadGzData('pool', 'v2', true)
  assert.equal(got1.ver, 'v2')
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].opts.priority, 'high')
  // Wait a microtask for async cache write + stale key prune
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(cacheMap.has('https://starside.work/weapons/pool.json.gz?v=v2'))
  assert.ok(!cacheMap.has(staleUrl), 'stale version key should be pruned')

  const got2 = await ctx.loadGzData('pool', 'v2', false)
  assert.equal(got2.ver, 'v2')
  assert.equal(fetchCalls.length, 1, 'second call should hit Cache API without network fetch')

  // 3. Poisoned cache entry fails validation and self-heals via cache.delete
  const badUrl = 'https://starside.work/weapons/text.json.gz?v=v2'
  const badBuf = Buffer.from('<html>502</html>', 'utf8')
  cacheMap.set(badUrl, new Response(badBuf.buffer.slice(badBuf.byteOffset, badBuf.byteOffset + badBuf.byteLength)))
  await assert.rejects(() => ctx.loadGzData('text', 'v2', true))
  await new Promise((r) => setTimeout(r, 10))
  assert.ok(!cacheMap.has(badUrl), 'poisoned cache entry must be evicted on validation failure')

  // 3b. Valid ver but structurally malformed payload is rejected and never cached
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

  // Tokenizer aliases, space tolerance, and incomplete-token detection
  const t1 = tokenize('小棒猪:输出: >= T0.5 aegis:>= A lgpig:输出>=')
  assert.equal(t1[0].k, 'lgpig')
  assert.equal(t1[0].v, '输出:>=T0.5')
  assert.equal(t1[1].k, 'aegis')
  assert.equal(t1[1].v, '>=A')
  assert.equal(isIncompleteTok(t1[2], ['lgpig', 'aegis']), true)
  assert.equal(isIncompleteTok(t1[0], ['lgpig', 'aegis']), false)

  // Aegis exact, comparison, any
  assert.equal(matchAegis(['S', ''], 's'), true)
  assert.equal(matchAegis(['A', ''], '>=A'), true)
  assert.equal(matchAegis(['S', ''], '>=A'), true)
  assert.equal(matchAegis(['B', ''], '>=A'), false)
  assert.equal(matchAegis(['C', ''], '<=B'), true)
  assert.equal(matchAegis(['A', ''], 'any'), true)
  assert.equal(matchAegis(['', 'T0'], 'any'), false)

  // LGpig weapon: exact T0 must not match T0.5; paired scene must not cross-match
  assert.equal(matchLgWpn(['', 'T0'], 'T0'), true)
  assert.equal(matchLgWpn(['', 'T0.5'], 'T0'), false)
  assert.equal(matchLgWpn(['', 'T0（旧）'], 'T0'), true)
  assert.equal(matchLgWpn(['', '独一档'], '>=T0'), true)
  assert.equal(matchLgWpn(['', '清怪T0 输出T1.5 高难T3'], '输出T0'), false)
  assert.equal(matchLgWpn(['', '清怪T0 输出T1.5 高难T3'], '清怪T0'), true)
  assert.equal(matchLgWpn(['', '清怪T0 输出T1.5 高难T3'], '输出:>=T2'), true)
  assert.equal(matchLgWpn(['', '清怪T0 输出T1.5 高难T3'], '输出:>=T1'), false)
  assert.equal(matchLgWpn(['', '输出工具枪 清怪T0'], '工具枪'), true)
  assert.equal(matchLgWpn(['', '输出工具枪 清怪T0'], '输出:工具枪'), true)
  assert.equal(matchLgWpn(['', '输出T0 高难T0.5'], '输出'), true)
  assert.equal(matchLgWpn(['', '输出T0 高难T0.5'], '清怪'), false)
  assert.equal(matchLgWpn(['A', '特殊'], '特殊'), true)
  assert.equal(matchLgWpn(['', '特殊用途'], '特殊用途'), true)
  assert.equal(matchLgWpn(['', '输出T0'], 'any'), true)
  assert.equal(matchLgWpn(['S', ''], 'any'), false)

  // LGpig armor roles
  assert.equal(matchLgArmor('输出 高难', '输出'), true)
  assert.equal(matchLgArmor('输出 高难', '清怪'), false)
  assert.equal(matchLgArmor('输出 高难', 'any'), true)
  assert.equal(matchLgArmor('', 'any'), false)
})

test('weapons: pinyin matches perks, structured fields, and autocomplete across scopes', () => {
  const wpnBox = { window: {} }
  vm.runInNewContext(fs.readFileSync(path.join(site, 'assets/pinyin.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/index.js'), 'utf8'), wpnBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'weapons/pool.js'), 'utf8'), wpnBox)
  const fakeEl = () => ({
    innerHTML: '', outerHTML: '', value: '', hidden: true, selectionStart: 0, textContent: '',
    scrollTop: 0,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => '',
    addEventListener() {}, appendChild() {}, insertBefore() {}, insertAdjacentHTML() {}, prepend() {}, remove() {},
    getBoundingClientRect: () => ({ height: 47, top: 0, left: 0, right: 100, bottom: 47, width: 100 }),
    querySelector: () => fakeEl(), querySelectorAll: () => [],
  })
  const inputEl = fakeEl()
  const acListEl = fakeEl()
  const acBoxEl = fakeEl()
  acBoxEl.querySelector = (sel) => sel === '.wpn-suggest-list' ? acListEl : fakeEl()
  const barEl = fakeEl()
  barEl.querySelector = (sel) => sel === '.wpn-suggest' ? acBoxEl : sel === '.wpn-input' ? inputEl : fakeEl()
  const ctx = {
    window: {
      starsidePy: wpnBox.window.starsidePy,
      WPN: wpnBox.window.WPN,
      WPN_POOL: wpnBox.window.WPN_POOL,
      addEventListener() {}, matchMedia: () => ({ matches: false }), scrollTo() {}, scrollX: 0, scrollY: 0, innerHeight: 900,
    },
    location: { href: 'http://localhost/weapons/index.html', pathname: '/weapons/index.html', search: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams, URL,
    ResizeObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    IntersectionObserver: function () { this.observe = () => {}; this.disconnect = () => {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {},
    console: { error() {}, warn() {}, log() {} },
    document: {
      currentScript: { src: 'http://localhost/weapons/app.js' },
      activeElement: inputEl,
      documentElement: { clientWidth: 1440, style: { setProperty() {} } },
      body: { appendChild() {} },
      head: { appendChild() {} },
      createElement: () => fakeEl(), createElementNS: () => fakeEl(),
      getElementById: () => fakeEl(),
      querySelector: (sel) => sel === '.wpn-bar' ? barEl : fakeEl(),
      addEventListener() {},
    },
  }
  const appSrc = fs.readFileSync(path.join(site, 'weapons/app.js'), 'utf8')
    .replace(/\}\(\)\);\s*$/, 'poolReady(); window.__PY = { S, run, parse, tokenize, isIncompleteTok, keysOf, suggest, ac };\n}());\n')
  vm.runInNewContext(appSrc, ctx)
  const api = ctx.window.__PY
  const query = (scope, q) => Array.from(api.run(scope, api.parse(api.tokenize(q), api.keysOf(scope))))

  // Perk keywords (full pinyin & initials) match the same weapons as Chinese
  const yhcZh = query('wpn', 'perk:萤火虫')
  assert.ok(yhcZh.length > 0, '基线：应存在带萤火虫的武器')
  assert.deepEqual(query('wpn', 'perk:yinghuochong'), yhcZh, 'perk: 全拼应与中文一致')
  assert.ok(yhcZh.every((i) => query('wpn', 'perk:yhc').includes(i)), 'perk: 简拼应包含全部萤火虫武器')

  const dualZh = query('wpn', 'perk1:治疗弹匣 perk2:狂乱')
  assert.ok(dualZh.length > 0, '基线：应存在治疗弹匣+狂乱武器')
  assert.deepEqual(query('wpn', 'perk1:zhiliaodanxia perk2:kuangluan'), dualZh, 'perk1/perk2 拼音应与中文一致')
  assert.deepEqual(query('wpn', 'col3:zhiliaodanxia col4:kuangluan'), query('wpn', 'col3:治疗弹匣 col4:狂乱'), 'col1-col5 拼音应与中文一致')

  const origZh = query('wpn', 'origintrait:加速突击')
  assert.ok(origZh.length > 0, '基线：应存在加速突击起源特性武器')
  assert.deepEqual(query('wpn', 'origintrait:jiasutuji'), origZh, 'origintrait: 全拼应与中文一致')

  // Bare word matches perk pinyin, but quoted bare word stays literal
  const barePy = query('wpn', 'yinghuochong')
  assert.ok(yhcZh.every((i) => barePy.includes(i)), '裸词拼音应命中带该词条的武器')
  assert.deepEqual(query('wpn', '"yinghuochong"'), [], '加引号裸词应保持字面搜索，不走拼音')
  assert.deepEqual(query('wpn', '"shoupao"'), [], '加引号裸词不走拼音也不走 is:')

  // Exact perkname: and quoted frame:/source: stay literal
  assert.deepEqual(query('wpn', 'perkname:yinghuochong'), [], 'perkname: 精确词条名不走拼音')
  const frZh = query('wpn', 'frame:适配框架')
  assert.ok(frZh.length > 0)
  assert.deepEqual(query('wpn', 'frame:shipeikuangjia'), frZh, '未加引号 frame: 支持拼音')
  assert.deepEqual(query('wpn', 'frame:"shipeikuangjia"'), [], '加引号 frame: 保持字面精确匹配')

  const srcZh = query('wpn', 'source:玻璃拱顶')
  assert.ok(srcZh.length > 0)
  assert.deepEqual(query('wpn', 'source:boligongding'), srcZh, '未加引号 source: 支持拼音')
  assert.deepEqual(query('wpn', 'source:"boligongding"'), [], '加引号 source: 保持字面精确匹配')

  // breaker:, is:, stat:, lgpig: pinyin (including special tiers & incomplete prefix)
  assert.deepEqual(query('wpn', 'breaker:fanpingzhang'), query('wpn', 'breaker:反屏障'))
  assert.deepEqual(query('wpn', 'is:shoupao'), query('wpn', 'is:手炮'))
  assert.deepEqual(query('wpn', 'is:xukong'), query('wpn', 'is:虚空'))
  assert.deepEqual(query('wpn', 'stat:shecheng:>=60'), query('wpn', 'stat:射程:>=60'))
  assert.deepEqual(query('wpn', 'lgpig:shuchu:>=T1'), query('wpn', 'lgpig:输出:>=T1'))
  assert.deepEqual(query('wpn', 'lgpig:shuchut0'), query('wpn', 'lgpig:输出T0'))
  assert.deepEqual(query('wpn', 'lgpig:duyidang'), query('wpn', 'lgpig:独一档'))
  assert.deepEqual(query('wpn', 'lgpig:gongjuqiang'), query('wpn', 'lgpig:工具枪'))
  const teshuUnion = Array.from(new Set(query('wpn', 'lgpig:特殊').concat(query('wpn', 'lgpig:特殊用途')))).sort((a, b) => a - b)
  assert.deepEqual(query('wpn', 'lgpig:teshu').sort((a, b) => a - b), teshuUnion, 'lgpig:teshu 应同时命中「特殊」与「特殊用途」')
  for (const partial of ['lgpig:shuchu:', 'lgpig:shuchu:>=', 'lgpig:sc>']) {
    const tok = api.tokenize(partial)[0]
    assert.equal(api.isIncompleteTok(tok, api.keysOf('wpn')), true, partial + ' 应判为未完成 token')
    assert.equal(api.parse(api.tokenize(partial), api.keysOf('wpn')), null, partial + ' 未输完前不应过滤为 0 条')
  }

  // Armor exotic perk, is:, & role pinyin; armor set perk & source pinyin
  const armorPerkZh = query('armor', 'perk:长矛警戒')
  assert.ok(armorPerkZh.length > 0)
  assert.deepEqual(query('armor', 'perk:changmaojingjie'), armorPerkZh, '护甲 perk: 支持拼音')
  assert.deepEqual(query('armor', 'is:lieren'), query('armor', 'is:猎人'), '护甲 is: 支持拼音')
  assert.ok(query('armor', 'lgpig:shuchu').length > 0, '护甲 lgpig: 定位支持拼音')
  assert.deepEqual(query('armor', 'lgpig:shuchu'), query('armor', 'lgpig:输出'))

  const setWithSrc = wpnBox.window.WPN.t.find((t) => t[3] === '发射基地')
  assert.ok(setWithSrc)
  assert.deepEqual(query('sets', 'source:fashejidi'), query('sets', 'source:发射基地'))
  const setPerkZh = query('sets', 'perk:主要链锁')
  assert.ok(setPerkZh.length > 0)
  assert.deepEqual(query('sets', 'perk:zhuyaoliansuo'), setPerkZh, '套装 perk: 效果名支持拼音')

  // Autocomplete suggest() filters perks, frames, is:, breaker:, stat:, lgpig: by pinyin
  api.S.scope = 'wpn'
  const runSuggest = (q) => {
    inputEl.value = q
    inputEl.selectionStart = q.length
    api.suggest()
    return api.ac.items.map((x) => x.label)
  }
  assert.ok(runSuggest('perk:yhc').includes('萤火虫'), 'perk:yhc 补全应提示萤火虫')
  assert.ok(runSuggest('frame:shipei').includes('适配框架'), 'frame:shipei 补全应提示适配框架')
  assert.ok(runSuggest('is:shoupao').includes('手炮'), 'is:shoupao 补全应提示手炮')
  assert.ok(runSuggest('breaker:fpz').includes('反屏障'), 'breaker:fpz 补全应提示反屏障')
  assert.ok(runSuggest('stat:sc').includes('射程'), 'stat:sc 补全应提示射程')
  assert.ok(runSuggest('lgpig:shuchu').includes('输出'), 'lgpig:shuchu 补全应提示输出')
})
