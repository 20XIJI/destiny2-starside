'use strict'
const {
  assert, fs, path, vm, zlib, root, site,
  test, funcSource, tableRows, readGz,
} = require('./harness.cjs')


test('the shared modules are byte-identical in both places they have to live', () => {
  for (const [rel, fn] of [
    ['site/admin/dialect.js', 'dialect.js'],
    ['site/builds/source.js', 'source.js'],
  ]) {
    const one = fs.readFileSync(path.join(root, rel), 'utf8')
    const two = fs.readFileSync(path.join(root, 'functions/api', fn), 'utf8')
    assert.equal(two, one, `functions/api/${fn} 与 ${rel} 不一样了——跑 npm run build 重新复制`)
  }
})

test('no consumer keeps a private copy of the splitter', () => {
  const MARK = "while (b > a && line[b - 1] === ' ') b--"
  const owns = ['site/admin/dialect.js', 'functions/api/dialect.js']
  for (const rel of [...owns, 'functions/api/index.js', 'site/admin/edit.js', 'site/admin/shared.js', 'site/admin/admin.js']) {
    const has = fs.readFileSync(path.join(root, rel), 'utf8').includes(MARK)
    assert.equal(has, owns.includes(rel),
      has ? `${rel} 又自己实现了一遍切格，应该转给 dialect.js`
          : `${rel} 里找不到切格实现——dialect.js 被改动了？`)
  }
})


test('both entry points load the shared modules before the console that uses them', () => {
  const html = fs.readFileSync(path.join(site, 'admin/index.html'), 'utf8')
  const at = (src) => html.indexOf(`<script src="${src}"`)
  for (const src of ['dialect.js', '../builds/source.js', 'shared.js']) {
    assert.notEqual(at(src), -1, `admin/index.html 没有引 ${src}`)
    assert.ok(at(src) < at('admin.js'), `admin/index.html 里 ${src} 要排在 admin.js 前面`)
  }
  assert.ok(at('dialect.js') < at('shared.js') && at('../builds/source.js') < at('shared.js'),
    'admin/index.html 里 dialect.js 与 source.js 要排在 shared.js 前面')

  const edit = fs.readFileSync(path.join(site, 'admin/edit.js'), 'utf8')
  const chain = /script\('admin\/dialect\.js'\)[\s\S]{0,120}script\('builds\/source\.js'\)[\s\S]{0,120}script\('admin\/shared\.js'\)/
  assert.match(edit, chain, 'edit.js 注入 shared.js 之前没有先注入 dialect.js 与 source.js')
  assert.doesNotMatch(edit, /script\('admin\/admin\.js'\)/, 'edit.js 不应再注入完整的 admin/admin.js')
})

test('the dialect splits every real table row into cells that agree with its own count', () => {
  const D = require(path.join(site, 'admin/dialect.js'))
  const rows = tableRows()
  assert.ok(rows.length > 1800, `只扫到 ${rows.length} 行表格行，语料挪走了？`)
  for (const [where, n, line] of rows) {
    const spans = D.cellSpans(line)
    assert.notEqual(spans, null, `${where}:${n} 整行不认——那一格永远改不了`)
    assert.equal(D.cells(line), spans.length, `${where}:${n} cells() 与 cellSpans() 数不一致`)
    assert.ok(spans.every(([a, b]) => a <= b && b <= line.length), `${where}:${n} 区间越界`)
  }
})
function adminApi(extra) {
  const sandbox = { console, atob, module: { exports: {} }, window: { addEventListener() {} }, ...extra }
  sandbox.window.starsideTerms = readGz('admin/terms.json.gz').data
  vm.createContext(sandbox)
  for (const rel of ['admin/dialect.js', 'builds/source.js', 'admin/shared.js', 'admin/admin.js']) {
    vm.runInContext(fs.readFileSync(path.join(site, rel), 'utf8'), sandbox, { filename: rel })
  }
  return { api: sandbox.module.exports, shared: sandbox.window.starsideShared, terms: sandbox.window.starsideTerms }
}

test('admin/shared.js provides all shared helpers standalone without admin.js', async () => {
  const sandbox = { console, module: { exports: {} }, window: {} }
  vm.createContext(sandbox)
  for (const rel of ['admin/dialect.js', 'builds/source.js', 'admin/shared.js']) {
    vm.runInContext(fs.readFileSync(path.join(site, rel), 'utf8'), sandbox, { filename: rel })
  }
  const S = sandbox.window.starsideShared
  for (const fn of ['tok', 'say', 'lint', 'slotOf', 'formSrc', 'readForm', 'mountForm']) {
    assert.equal(typeof S[fn], 'function', 'shared.js 缺少 ' + fn)
  }
  assert.equal(typeof S.MSG, 'object')
  assert.equal(S.slotOf('# 配装\n'), 'one')
  assert.equal(S.formSrc('set'), 'builds/new/set/index.html')
  assert.equal(S.say({ message: 'no doc' }), '库中没有这一篇，请刷新')

  const calls = []
  let removed = false
  let readyResolve
  const ready = new Promise((resolve) => { readyResolve = resolve })
  const fakeWin = {
    starsideFormReady: ready,
    starsideForm: null,
    document: { getElementById: (id) => (id === 'send' ? { remove() { removed = true } } : null) }
  }
  const mountP = S.mountForm(fakeWin, '# 旧稿\n', true)
  fakeWin.starsideForm = {
    review(on) { calls.push(['review', on]) },
    load(md) { calls.push(['load', md]) },
    read() { return '# 归一化稿\n' }
  }
  readyResolve(fakeWin.starsideForm)
  const base = await mountP
  assert.deepEqual(calls, [['review', true], ['load', '# 旧稿\n']])
  assert.equal(removed, true)
  assert.equal(base, '# 归一化稿\n')
})

test('admin.js edSay uses shared MSG and kindOf returns one before body load', () => {
  const sandbox = { console, module: { exports: {} }, window: {}, BODY_CACHE: {}, EMPTY_META: {} }
  vm.createContext(sandbox)
  for (const rel of ['admin/dialect.js', 'builds/source.js', 'admin/shared.js']) {
    vm.runInContext(fs.readFileSync(path.join(site, rel), 'utf8'), sandbox, { filename: rel })
  }
  const code = [
    funcSource('admin/admin.js', 'SH'),
    funcSource('admin/admin.js', 'B'),
    funcSource('admin/admin.js', 'bodyKey'),
    funcSource('admin/admin.js', 'cachedBody'),
    funcSource('admin/admin.js', 'hasBody'),
    funcSource('admin/admin.js', 'metaOf'),
    funcSource('admin/admin.js', 'kindOf'),
    funcSource('admin/admin.js', 'edSay'),
  ].join('\n')
  vm.runInContext(code, sandbox)
  assert.ok(sandbox.SH().MSG['no permission'], 'shared.js MSG must define no permission')
  assert.equal(sandbox.edSay({ message: 'no permission' }), sandbox.SH().MSG['no permission'])
  assert.equal(sandbox.edSay({ message: 'no doc' }), '库中没有这一篇，请刷新')
  assert.equal(sandbox.edSay({ message: 'custom error' }), 'custom error')
  assert.equal(sandbox.kindOf({ id: 'builds/s29/a', doc: { _id: 'builds/s29/a' }, meta: { set: false } }), 'one', 'unloaded single build must map to FORM_WRAP key one')
  assert.equal(sandbox.kindOf({ id: 'builds/s29/s', doc: { _id: 'builds/s29/s' }, meta: { set: true } }), 'set', 'unloaded build set must map to FORM_WRAP key set')
})

const BOUND = /(?<=[\u4e00-\u9fff])(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])(?=[\u4e00-\u9fff])/g

test('the editing console flags item names written with the typographic space', () => {
  const { api, terms } = adminApi()
  const mixed = terms.items.filter((row) => BOUND.test(row[0]) && (BOUND.lastIndex = 0, true))
  assert.ok(mixed.length > 20, `terms.json.gz 里中英混排的名字只有 ${mixed.length} 个，词表挪走了？`)
  const missed = []
  for (const [word, token] of mixed) {
    const spaced = word.replace(BOUND, ' ')
    if (spaced === word) continue
    const { warns } = api.lint('拿' + spaced + '打一发。', { cols: 0, head: false }, true)
    if (!warns.some((w) => w.startsWith('「' + spaced + '」该着 ' + token))) missed.push(spaced)
  }
  assert.deepEqual(missed, [],
    `这些名字按源稿的写法出现时，编辑台不提示该着色，而 npm run build 的 G3 会报：${missed.slice(0, 5).join('、')}`)
})

test('the editing console asks for no tint the build does not ask for', () => {
  const { api, terms } = adminApi()
  const RULE = /^\|[-| ]+\|$/
  const docs = path.join(root, 'references/docs')
  const extra = []
  for (const f of fs.readdirSync(docs).filter((n) => n.endsWith('.md'))) {
    const slug = f.slice(0, -3)
    const g6 = terms.g6.includes(slug)
    const ok = terms.classes.concat(terms.pageClasses['docs/' + slug] || [])
    const lines = fs.readFileSync(path.join(docs, f), 'utf8').split('\n')
    lines.forEach((line, i) => {
      if (!line.trim() || RULE.test(line.trim())) return
      const head = RULE.test((lines[i + 1] || '').trim())
      for (const w of api.lint(line, { cols: 0, head }, g6 && !head, ok).warns) extra.push(`docs/${slug}:${i + 1} ${w}`)
    })
  }
  assert.deepEqual(extra.slice(0, 5), [], `编辑台多报了 ${extra.length} 条构建不要求的提示`)
})

test('the review console opens the next pending build after a verdict', () => {
  const { api } = adminApi()
  const order = ['a', 'b', 'c', 'd']
  assert.equal(api.nextWait(order, 'b', ['c', 'd']), 'c', '往后找第一条仍待审的')
  assert.equal(api.nextWait(order, 'b', ['a', 'd']), 'd', '已经审过的那几条要跳过')
  assert.equal(api.nextWait(order, 'd', ['a']), 'a', '到底了从头找')
  assert.equal(api.nextWait(order, 'a', []), null, '队列审空了就回列表')
  assert.equal(api.nextWait(order, 'b', ['b']), null, '刚审的那一条不算下一条')
})

test('the review diff marks only the stretch that changed', () => {
  const { api } = adminApi()
  const same = (a, b) => Array.from(api.changed(a, b))
  assert.deepEqual(same('不需要携带多个层层不绝，通常只需要', '不需要携带多个完全充能，通常只需要'), [7, 6])
  assert.deepEqual(same('ab', 'aXb'), [1, 1], '插进去的字：旧的一侧没有要标的')
  assert.deepEqual(same('aa', 'aaa'), [2, 0])
  assert.deepEqual(same('同一句', '同一句'), [3, 0], '只改了着色时文字相同，没有要标的')
})


test('a live build whose body did not come back never falls back to the submission', () => {
  const { api } = adminApi()
  const rows = api.builds(
    [{ _id: 'builds/s29-x/a-hunter', hash: 'h', landed: 'h', at: '2' }],
    [{ _id: 's1', ok: 1, season: 's29-x', slug: 'a-hunter', md: '# 投稿时那份陈稿\n', at: '1' }])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].state, 'live')
  assert.equal(rows[0].md, '', '拿不到库里那份就交空的，不退回 s.md')
})


function buildSources() {
  const render = require(path.join(site, 'builds/render.js'))
  const shardsDir = path.join(site, 'builds/shards')
  const out = []
  for (const name of fs.readdirSync(shardsDir).sort()) {
    if (!name.endsWith('.json.gz')) continue
    const shard = readGz('builds/shards/' + name)
    for (const [slug, b] of Object.entries(shard.builds || {})) {
      const members = b.members || []
      members.forEach((_, i) => {
        out.push([`${slug}${members.length > 1 ? '#' + (i + 1) : ''}`, render.toMarkdown(b, i, shard.pool)])
      })
    }
  }
  assert.ok(out.length > 50, `builds/shards/ 下只读到 ${out.length} 段导出文本，路径变了？`)
  return out
}

test('a source the build accepts is complete by the shared source module', () => {
  const B = require(path.join(site, 'builds/source.js'))
  const bad = []
  for (const [file, md] of buildSources()) {
    const lack = B.lacking(md)
    if (lack.length) bad.push(`${file}（${B.isSet(md) ? '合集' : '单套'}）→ ${lack.join('、')}`)
  }
  assert.deepEqual(bad, [], `这些构建得过的源稿会被填表页拦下、被审核台报缺：\n  ${bad.join('\n  ')}`)
})


test('the form strips line-leading hashes and stray braces but keeps color markers', () => {
  const { tidy } = require(path.join(site, 'builds/new/form.js'))
  const t = (s) => tidy(s).text
  assert.equal(t('#1 刚需圣贤2\n## 注解\n  #② 神器'), '1 刚需圣贤2\n注解\n② 神器')
  assert.equal(t('见 #3 那条'), '见 #3 那条', '行中的 # 不动')
  assert.equal(t('能{持续产绿弹}的'), '能持续产绿弹的')
  assert.equal(t('a}b{'), 'ab')
  assert.equal(t('吃{el-arc|增幅 同款'), '吃增幅 同款', '没闭合的开头连 token| 一起去掉')
  for (const ok of ['{el-arc|增幅}同款{bar-yellow|首领}', '{a|x{b|y}z}', '名字 | https://x.y/#z']) {
    assert.equal(t(ok), ok)
  }
  assert.deepEqual(tidy('#ab', 3), { text: 'ab', at: 2 }, '光标按它之前去掉的字往前挪')
  assert.deepEqual(tidy('x{y}z', 2), { text: 'xyz', at: 1 })

  const bad = []
  for (const [file, md] of buildSources()) {
    const parts = (md.match(/^描述：.*$/gm) || [])
      .concat(md.split('\n## 注解').slice(1).map((p) => p.split(/\n#/)[0]))
    if (parts.some((p) => t(p) !== p)) bad.push(file)
  }
  assert.deepEqual(bad, [], `填表页会改动这些源稿的注解或描述：\n  ${bad.join('\n  ')}`)
})


test('prose markers split into text and spans, shift with edits and weave back verbatim', () => {
  const { unmark, remark, shiftSpans } = require(path.join(site, 'builds/new/form.js'))
  for (const src of ['先转{el-prismatic|超凡}（头', '{a|x{b|y}z}', '{a|{b|x}}', '{a|x{b|y}}', '无色']) {
    const u = unmark(src)
    assert.ok(u.ok, src)
    assert.equal(remark(u.text, u.spans), src, src)
  }
  assert.equal(unmark('先转{el-prismatic|超凡}（头').text, '先转超凡（头')
  for (const bad of ['能{持续产绿弹}的', '吃{el-arc|增幅 同款', 'a}b']) {
    assert.deepEqual(Object.assign({}, unmark(bad)), { text: bad, spans: [], ok: false }, bad)
  }

  const s = unmark('甲{el-arc|增幅}乙')
  const edit = (after) => remark(after, shiftSpans(s.spans, s.text, after))
  assert.equal(edit('前甲增幅乙'), '前甲{el-arc|增幅}乙', '改动在前：整体平移')
  assert.equal(edit('甲增幅乙后'), '甲{el-arc|增幅}乙后', '改动在后：不动')
  assert.equal(edit('甲增幅者乙'), '甲{el-arc|增幅}者乙', '紧贴词尾打字：词还是原来的颜色')
  assert.equal(edit('甲增X幅乙'), '甲增X幅乙', '改到词里：去掉颜色，交给构建重判')
  assert.equal(edit('甲乙'), '甲乙')

  const bad = []
  for (const [file, md] of buildSources()) {
    const parts = (md.match(/^描述：.*$/gm) || []).map((l) => l.slice(3))
    for (const head of ['## 注解', '## 合集介绍', '## 审核意见']) {
      for (const p of md.split('\n' + head).slice(1)) parts.push(p.split(/\n#/)[0])
    }
    if (parts.some((p) => { const u = unmark(p); return !u.ok || remark(u.text, u.spans) !== p })) {
      bad.push(file)
    }
  }
  assert.deepEqual(bad, [], `这些源稿的散文拆开再拼回对不上：\n  ${bad.join('\n  ')}`)
})

test('copyTitle increments duplicate suffixes without stacking 副本 副本', () => {
  const { copyTitle } = require(path.join(site, 'builds/new/form.js'))
  assert.equal(copyTitle('# 清怪\n\n职业：猎人'), '# 清怪 副本\n\n职业：猎人')
  assert.equal(copyTitle('# 清怪 副本\n\n职业：猎人'), '# 清怪 副本 2\n\n职业：猎人')
  assert.equal(copyTitle('# 清怪 副本 2\n\n职业：猎人'), '# 清怪 副本 3\n\n职业：猎人')
})

test('form pages contain every focusMissing target and starsidePy.hit matches item strings', () => {
  const soloHtml = fs.readFileSync(path.join(site, 'builds/new/index.html'), 'utf8')
  const setHtml = fs.readFileSync(path.join(site, 'builds/new/set/index.html'), 'utf8')
  for (const html of [soloHtml, setHtml]) {
    assert.match(html, /class="tags tagset"[^>]*>[\s\S]*?<\/span><input type="hidden" data-key="场景"/)
    assert.match(html, /class="tags tagset"[^>]*>[\s\S]*?<\/span><input type="hidden" data-key="强度"/)
    assert.match(html, /data-key="推荐人"/)
    assert.match(html, /data-key="配装名"/)
    assert.match(html, /id="f-core-art"/)
  }
  assert.match(setHtml, /data-key="合集名"/)
  assert.match(setHtml, /data-set-add/)
  assert.match(setHtml, /<button type="button" class="op" data-set-copy>创建副本<\/button>/)

  const { syncPreviewRoot, PREVIEW_SLOT_SEL } = require(path.join(site, 'builds/new/form.js'))

  const makeSlot = (editN, filledLiCount, hasSpirit) => {
    const vars = { '--n': editN }
    return {
      dataset: {},
      style: {
        getPropertyValue: (k) => vars[k] || '',
        setProperty: (k, v) => { vars[k] = String(v) },
      },
      querySelectorAll: (sel) => sel === '.cells > li:has(.item:not(.empty))' ? Array.from({ length: filledLiCount }) : [],
      querySelector: (sel) => sel === '.pair > .spirits .item:not(.empty)' && hasSpirit ? {} : null,
      getN: () => vars['--n'],
    }
  }
  const makeRig = (isEx, editN, editC, hasGun, perkCount) => {
    const vars = { '--n': editN, '--c': editC }
    return {
      dataset: {},
      classList: { contains: (c) => c === 'ex-rig' && isEx },
      style: {
        getPropertyValue: (k) => vars[k] || '',
        setProperty: (k, v) => { vars[k] = String(v) },
      },
      querySelector: (sel) => {
        if (sel === '.item:not(.empty)') return hasGun ? {} : null
        if (sel === '.ex-perks .item:not(.empty)') return perkCount > 0 ? {} : null
        return null
      },
      querySelectorAll: (sel) => sel === '.item.perk-cell:not(.empty)' ? Array.from({ length: perkCount }) : [],
      getVars: () => ({ n: vars['--n'], c: vars['--c'] }),
    }
  }
  const artSlot = makeSlot('7', 2, false)
  const leadSlot = makeSlot('3', 1, true)
  const exRig = makeRig(true, '25', '2', true, 0)
  const legRig = makeRig(false, '35', '3', true, 2)
  const fakeRoot = {
    querySelectorAll: (sel) => {
      if (sel === PREVIEW_SLOT_SEL) return [artSlot, leadSlot]
      if (sel === '.rig') return [exRig, legRig]
      return []
    },
  }
  syncPreviewRoot(fakeRoot, true)
  assert.equal(artSlot.getN(), '2', '预览态将神器槽 --n 收紧为已填模组数')
  assert.equal(leadSlot.getN(), '2', '预览态异域职业物品含之灵时占 2 列')
  assert.deepEqual(exRig.getVars(), { n: '15', c: '1' }, '预览态无词条异域武器收紧为 15/1')
  assert.deepEqual(legRig.getVars(), { n: '35', c: '3' }, '预览态双词条传说武器保持 35/3')
  syncPreviewRoot(fakeRoot, false)
  assert.equal(artSlot.getN(), '7', '退出预览态恢复编辑态 --n')
  assert.equal(leadSlot.getN(), '3', '退出预览态恢复主角行编辑态 --n')
  assert.deepEqual(exRig.getVars(), { n: '25', c: '2' }, '退出预览态恢复武器编辑态 --n/--c')
  assert.deepEqual(legRig.getVars(), { n: '35', c: '3' }, '退出预览态恢复传说武器编辑态 --n/--c')

  const pyBox = { window: {} }
  pyBox.window = pyBox
  vm.createContext(pyBox)
  vm.runInNewContext(fs.readFileSync(path.join(site, 'assets/pinyin-match.js'), 'utf8'), pyBox)
  pyBox.starsidePyInit(readGz('assets/pinyin-dict.json.gz'))
  assert.ok(pyBox.starsidePy.hit('加拉尔号角', ['jlehj']), '拼音首字母应当命中加拉尔号角')
  assert.ok(pyBox.starsidePy.hit('加拉尔号角', ['gjallarhorn']), '英文名应当命中加拉尔号角')
})


test('a build that is live reads its body from the library, not the frozen submission', () => {
  const { api } = adminApi()
  const rows = api.builds(
    [{ _id: 'builds/s29-x/a-hunter', md: '# 新名字\n', hash: 'h2', landed: 'h1', at: '2', by: '我' }],
    [{ _id: 's1', ok: 1, season: 's29-x', slug: 'a-hunter', md: '# 投稿时的旧名字\n', at: '1' }])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].md, '# 新名字\n')
  assert.equal(rows[0].state, 'live')
  assert.ok(rows[0].dirty, 'hash 与 landed 不等就该标成改过')
})

test('a pending or approved removal leaves one row, a rejected one gives the build back', () => {
  const { api } = adminApi()
  const docs = [{ _id: 'builds/s29-x/a-hunter', md: '# 甲\n', hash: 'h', landed: 'h', at: '1' }]
  const one = { _id: 's1', ok: 1, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '1' }

  const done = api.builds(docs,
    [one, { _id: 's2', drop: 1, ok: 1, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '2' }])
  // **Array.from，不是 .map。**行是 vm 沙箱里造的，它的原型是那个 realm 的
  // Array.prototype，deepStrictEqual 连原型一起比，内容一样也过不去。
  assert.deepEqual(Array.from(done, (b) => b.state), ['dropping'])

  const asking = api.builds(docs,
    [one, { _id: 's2', drop: 1, ok: 0, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '2' },
      { _id: 's3', ok: 0, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '3' }])
  assert.deepEqual(Array.from(asking, (b) => b.sub._id).sort((a, b) => a.localeCompare(b)), ['s2', 's3'])
  assert.deepEqual(Array.from(asking, (b) => b.state), ['wait', 'wait'])

  const kept = api.builds(docs,
    [one, { _id: 's2', drop: 1, ok: -1, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '2' }])
  assert.deepEqual(Array.from(kept, (b) => b.state), ['live'])
})

test('a build updated after going live lists once, under its latest approval', () => {
  const { api } = adminApi()
  const docs = [{ _id: 'builds/s29-x/a-hunter', md: '# 甲\n', hash: 'h', landed: 'h', at: '5' }]
  const rows = api.builds(docs, [
    { _id: 's1', ok: 1, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '1', okBy: '首审' },
    { _id: 's2', ok: 1, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '3', okBy: '再审' },
    { _id: 's3', ok: -1, season: 's29-x', slug: 'a-hunter', md: '# 甲\n', at: '2' }])
  const live = Array.from(rows).filter((b) => b.state === 'live')
  assert.deepEqual(live.map((b) => b.sub._id), ['s2'])
  assert.equal(live[0].at, '5', '时间仍取两边较新的那个')
  assert.deepEqual(Array.from(rows, (b) => b.state).sort((a, b) => a.localeCompare(b)), ['live', 'no'])
})

test('only a refresh the auth service rejects counts as a lost login', async () => {
  /** @type {Record<string, string>} */
  const store = {}
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v) },
    removeItem: (k) => { delete store[k] }
  }
  let reply = null
  let sent = 0
  const fetch = () => { sent += 1; return reply() }
  const answer = (status, body) => () =>
    Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) })
  const { api } = adminApi({ fetch, localStorage })

  store.sa_rt = 'rt1'
  reply = answer(200, { access_token: 'at2', refresh_token: 'rt2' })
  await Promise.all([api.refresh(), api.refresh(), api.refresh()])
  assert.equal(sent, 1, '同一页并发的三发只该换一次')
  assert.equal(store.sa_at, 'at2')
  assert.equal(store.sa_rt, 'rt2')

  reply = answer(400, { error: 'invalid_grant' })
  await assert.rejects(api.refresh(), (e) => e.message === 'forbidden')

  reply = () => Promise.reject(new TypeError('Failed to fetch'))
  await assert.rejects(api.refresh(), (e) => e.message === 'Failed to fetch', '断网不算登录失效')

  reply = () => { store.sa_rt = 'rt3'; store.sa_at = 'at3'; return answer(400, { error: 'invalid_grant' })() }
  await api.refresh()
  assert.equal(store.sa_at, 'at3')

  reply = answer(429, { error: 'rate_limited' })
  await assert.rejects(api.refresh(), (e) => e.message !== 'forbidden', '429 限流不算登录失效')
  reply = answer(503, { error: 'service_unavailable' })
  await assert.rejects(api.refresh(), (e) => e.message !== 'forbidden', '503 暂时不可用不算登录失效')

  delete store.sa_rt
  await assert.rejects(api.refresh(), (e) => e.message === 'forbidden', '没有 refresh_token 就是没登录')
})

test('edit preview show() neutralizes XSS attributes and dangerous URLs', () => {
  const dialect = require(path.join(root, 'site/admin/dialect.js'))
  const box = { window: { starsideDialect: dialect } }
  const src = ['unesc', 'safeUrl', 'show'].map((n) => funcSource('admin/edit.js', n)).join('\n')
  vm.runInNewContext(src + '\nthis.show = show;', box)
  const { show } = box
  assert.equal(show('![](/a/b.webp)'), '<img class="se-inline-ico" src="/a/b.webp" alt="">')
  assert.equal(show('[电弧](../arc/index.html)'), '<a href="../arc/index.html">电弧</a>')
  assert.doesNotMatch(show('![](x" onerror="alert(1))'), /<img/i)
  assert.doesNotMatch(show('[点我](javascript:alert(1))'), /<a\b|href=/i)
  assert.doesNotMatch(show('[点我](java&#x09;script:alert(1))'), /<a\b|href=/i)
  assert.doesNotMatch(show('[点我](//evil.example/x)'), /<a\b|href=/i)
})

test('console timestamps read in Beijing time', () => {
  const { api } = adminApi()
  assert.equal(api.when('2026-09-10T07:59:28.522Z'), '2026-09-10 15:59')
  assert.equal(api.when('2026-09-10T16:30:00.000Z'), '2026-09-11 00:30', '过北京零点要进到次日')
  assert.equal(api.when(''), '')
})



test('build editing warns before discarding changes made during save', async () => {
  let current = '甲'
  let submitted
  let complete
  let warnings = 0
  const pending = new Promise((resolve) => { complete = resolve })
  function element(tag, cls, text) {
    return {
      tag, cls, textContent: text, children: [],
      appendChild(child) { this.children.push(child) },
      remove() {},
      querySelector() { return this.children.find((child) => child.tag === 'iframe') },
      setAttribute() {},
      removeAttribute() {}
    }
  }
  const ctx = {
    el: element,
    document: { querySelector: () => ({ textContent: '配装' }), body: { appendChild() {} } },
    window: {
      starsideShared: { slotOf: () => 'single', formSrc: () => 'form', readForm: () => current }
    },
    getDialog: () => Promise.resolve({ confirm() { warnings++; return Promise.resolve(false) } }),
    S: { me: { lv: 2 }, buildBase: '甲' },
    DOC: 'builds/example',
    HERE: '/',
    call(action, body) { submitted = body.md; return pending }
  }
  vm.createContext(ctx)
  vm.runInContext('var pane = null;\n'
    + ['buildRead', 'buildDirty', 'buildShut', 'buildPane'].map((n) => funcSource('admin/edit.js', n)).join('\n'), ctx)
  ctx.buildPane(element('button'), '甲')
  const bar = ctx.pane.children[0]
  bar.children[1].onclick()
  current = '乙'
  complete()
  await pending
  await Promise.resolve()
  bar.children[2].onclick()
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(submitted, '甲')
  assert.equal(warnings, 1, 'editing during save must not be silently discarded')
  assert.ok(ctx.pane, 'canceling the warning keeps the editor open')
})

test('defaultSlug uses -set for build sets, and edit.js resolves data-cell & formatted numbers', () => {
  const { api, shared } = adminApi()
  assert.equal(typeof shared.MSG['auth unavailable'], 'string')
  assert.equal(typeof shared.MSG['bad action'], 'string')
  const { defaultSlug } = (() => {
    const c = { B: () => require(path.join(site, 'builds/source.js')), RAND: 'a', LATIN: { 猎人: 'hunter', 泰坦: 'titan', 术士: 'warlock' } }
    vm.createContext(c)
    vm.runInContext(funcSource('admin/admin.js', 'defaultSlug') + '\nthis.defaultSlug=defaultSlug', c)
    return c
  })()
  assert.ok(defaultSlug('# 合集\n合集：是\n# 单套\n\n## 职业\n职业：猎人\n').endsWith('-set'))
  assert.ok(defaultSlug('# 单套\n\n## 审核意见\n职业：术士\n\n## 职业\n职业：猎人#1\n').endsWith('-hunter'))

  const cellEl = {
    getAttribute: (k) => (k === 'data-cell' ? '1' : null),
    closest: (sel) => (sel === '[data-cell]' ? cellEl : sel === '[data-b]' ? bossEl : null),
    querySelector: () => ({}),
    cloneNode: () => ({ querySelectorAll: () => [], textContent: '1,234,567' }),
    textContent: '1,234,567',
  }
  const bossEl = {}
  const ctx = {
    ORIG: new Map(), LINES: new Map([[bossEl, [10, 10]]]),
    lineOf: (n) => ctx.LINES.get(n) || null,
  }
  vm.createContext(ctx)
  vm.runInContext(['where', 'bare', 'original'].map((n) => funcSource('admin/edit.js', n)).join('\n'), ctx)
  assert.deepEqual({ ...ctx.where(cellEl) }, { blk: 10, end: 10, cell: 1 })
  assert.equal(ctx.original(cellEl), '1234567')

  const makeJwt = (exp) => 'eyJhbGciOiJub25lIn0.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.sig'
  const nowSec = Math.floor(Date.now() / 1000)
  assert.equal(api.tokenExpired(makeJwt(nowSec - 10)), true)
  assert.equal(api.tokenExpired(makeJwt(nowSec + 30)), true, '距过期不足 60 秒即提前刷新')
  assert.equal(api.tokenExpired(makeJwt(nowSec + 600)), false)
  assert.equal(api.tokenExpired('opaque-token'), false)

  const src = require(path.join(site, 'builds/source.js'))
  const setSum = src.summary('# 双职业合集\n合集：是\n推荐人：甲\n场景：突袭\n强度：强力\n核心：核心A\n# 第一套\n分支：烈日\n核心：核心1\n描述：清怪\n\n## 职业\n职业：猎人#1\n# 第二套\n分支：虚空\n核心：核心2\n描述：输出\n\n## 职业\n职业：术士#2\n')
  assert.equal(setSum.name, '双职业合集')
  assert.equal(setSum.cls, '多职业')
  assert.equal(setSum.set, 2)
  assert.deepEqual(setSum.cores, ['核心A', '核心1', '核心2'])
  const liveRows = api.builds(
    [{ _id: 'builds/s29-x/a-hunter', meta: { name: '库里新版', cls: '猎人', branch: '烈日', scene: '突袭', tier: 'S', by: '甲', tag: '', cores: [], set: 0, miss: [], note: 0 }, hash: 'h2', landed: 'h1', at: '2' }],
    [{ _id: 's1', ok: 1, season: 's29-x', slug: 'a-hunter', meta: { name: '投稿旧版' }, at: '1' }])
  assert.equal(liveRows[0].meta.name, '库里新版')
  assert.equal(liveRows[0].md, '')
})

test('admin/terms.json.gz carries deterministic version hash and palette tokens (I3)', () => {
  const gz = readGz('admin/terms.json.gz')
  assert.match(gz.v, /^[0-9a-f]{8}$/)
  assert.ok(Array.isArray(gz.data.terms) && gz.data.terms.length > 0)
  assert.ok(gz.data.tokens && gz.data.tokens['el-arc'])
})

test('admin/pages.js exposes starsideTermsVer and boot.load hits starside-data-v1 with 0 network fetches on second call', async () => {
  const gzBuf = fs.readFileSync(path.join(site, 'admin/terms.json.gz'))
  const gz = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8'))
  const pagesCtx = { window: {} }
  vm.createContext(pagesCtx)
  vm.runInContext(fs.readFileSync(path.join(site, 'admin/pages.js'), 'utf8'), pagesCtx)
  const ver = pagesCtx.window.starsideTermsVer
  assert.equal(ver, gz.v, 'admin/pages.js 的 starsideTermsVer 应与 admin/terms.json.gz 的 v 严格一致')

  const bootCode = fs.readFileSync(path.join(site, 'assets/boot.js'), 'utf8')
  const cacheMap = new Map()
  const openedCaches = []
  const fakeCache = {
    async match(u) { return cacheMap.get(u) || null },
    async put(u, res) { cacheMap.set(u, res) },
    async keys() { return Array.from(cacheMap.keys(), (url) => ({ url })) },
    async delete(k) { return cacheMap.delete(typeof k === 'string' ? k : k.url) },
  }
  const gzAB = gzBuf.buffer.slice(gzBuf.byteOffset, gzBuf.byteOffset + gzBuf.byteLength)
  let fetchCount = 0

  function makeBoot() {
    const ctx = {
      URL, Blob, Response, TextDecoder, DecompressionStream, Promise, Uint8Array, Error, JSON,
      encodeURIComponent,
      location: { protocol: 'https:', hostname: 'starside.work', href: 'https://starside.work/exotic-armor/index.html' },
      document: { baseURI: 'https://starside.work/exotic-armor/index.html', createElement: () => ({}), head: { appendChild() {} } },
      caches: { async open(name) { openedCaches.push(name); return fakeCache } },
      async fetch() {
        fetchCount++
        return { ok: true, status: 200, async arrayBuffer() { return gzAB } }
      },
      window: {},
    }
    vm.createContext(ctx)
    vm.runInContext(bootCode, ctx, { filename: 'assets/boot.js' })
    return ctx.window.starsideBoot
  }

  const d1 = await makeBoot().load('../admin/terms.json.gz', ver)
  assert.equal(d1.v, ver)
  assert.equal(fetchCount, 1, '首次加载应走一次网络')
  await new Promise((r) => setTimeout(r, 15))
  assert.ok(openedCaches.includes('starside-data-v1'), '应写入 starside-data-v1 缓存')

  const d2 = await makeBoot().load('../admin/terms.json.gz', ver)
  assert.equal(d2.v, ver)
  assert.equal(fetchCount, 1, '二次加载携带 starsideTermsVer 应命中 Cache API 且 0 次网络请求')
})

function makeFakeDom() {
  function makeNode(tag) {
    const attrs = {}
    const node = {
      tagName: String(tag).toUpperCase(),
      className: '',
      children: [],
      dataset: {},
      style: { cssText: '', setProperty() {}, removeProperty() {} },
      disabled: false,
      hidden: false,
      isConnected: true,
      _text: '',
      _html: '',
      get textContent() {
        if (this._text) return this._text
        return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('')
      },
      set textContent(v) { this._text = String(v == null ? '' : v); this.children = [] },
      get innerHTML() { return this._html || this.textContent },
      set innerHTML(v) { this._html = String(v == null ? '' : v) },
      appendChild(c) { this.children.push(c); return c },
      setAttribute(k, v) { attrs[k] = String(v) },
      getAttribute(k) { return k in attrs ? attrs[k] : null },
      removeAttribute(k) { delete attrs[k] },
      querySelector() { return null },
      querySelectorAll() { return [] },
      classList: {
        _set: new Set(),
        toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c) },
        add(c) { this._set.add(c) },
        remove(c) { this._set.delete(c) },
      },
    }
    return node
  }
  const byId = {}
  return {
    createElement: makeNode,
    createTextNode: (t) => String(t),
    getElementById: (id) => byId[id] || null,
    _setId: (id, node) => { byId[id] = node },
  }
}

test('mark() dynamically packs emark jobs within 100 tx ops, invalidates cross-page PEND on approve, and preserves PEND_MD on pure reject (I11)', async () => {
  const batches = []
  const store = { sa_at: 'tok' }
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v) },
    removeItem: (k) => { delete store[k] },
  }
  const fetch = async (_url, init) => {
    const body = JSON.parse(init.body)
    assert.equal(body.a, 'emark')
    for (const job of body.jobs) assert.equal(job.version, 'seen-' + job.id)
    const recs = new Set(body.jobs.filter((j) => j.ok === 1).map((j) => 'rec-' + j.id))
    const txOps = 2 * body.jobs.length + 2 * recs.size + 2
    assert.ok(body.jobs.length <= 49 && txOps <= 100, `batch tx ops ${txOps} exceeded 100 limit`)
    batches.push(body.jobs.length)
    return { ok: true, status: 200, json: async () => ({ ok: 1 }) }
  }
  const doc = makeFakeDom()
  const { api } = adminApi({ fetch, localStorage, document: doc })
  assert.equal(api.EMARK_MAX_JOBS, 49)
  assert.equal(api.EMARK_MAX_OPS, 100)
  api._state.me = { uid: 'u1', name: '审校甲', lv: 2 }
  const edits = []
  for (let i = 0; i < 35; i++) {
    const e = {
      _id: 'e' + i,
      version: 'seen-e' + i,
      doc: 'keys/exotic-weapon',
      kind: 'rec',
      rec: 'inventory-items/' + (1000 + i),
      path: 'i18n/zh-CN/realgame_details',
      before: '旧' + i,
      after: '新' + i,
      ok: 0,
      at: '2026-01-01T00:00:00.000Z',
    }
    edits.push(e)
  }
  const otherEdit = {
    _id: 'e_other',
    version: 'seen-e_other',
    doc: 'keys/exotic-weapons',
    kind: 'rec',
    rec: 'inventory-items/1000',
    path: 'i18n/zh-CN/realgame_details',
    before: '旧0',
    after: '另一版',
    ok: 0,
    at: '2026-01-01T00:01:00.000Z',
  }
  edits.push(otherEdit)
  api._state.edits = edits
  api._pend['keys/exotic-weapon'] = edits.slice(0, 35)
  api._pend['keys/exotic-weapons'] = [otherEdit]

  await api.mark({ doc: 'keys/exotic-weapon' }, edits.slice(0, 35), [])
  assert.deepEqual(batches, [24, 11], '35 条不同 rec 应按 100-op 预算动态拆为 24 + 11 两批')
  assert.ok(edits.slice(0, 35).every((e) => e.ok === 1 && e.okBy === '审校甲' && e.at > '2026-01-01T00:00:00.000Z'),
    '已通过条目应乐观更新 ok、okBy 与 at')
  assert.equal(api._pend['keys/exotic-weapon'], undefined, '本页 PEND 缓存应失效')
  assert.equal(api._pend['keys/exotic-weapons'], undefined, '命中同一 rec 的跨页 PEND 缓存应同步失效')

  // Verify dynamic packing for same-doc approvals (48 in 1 tx) and pure rejections (49 in 1 tx)
  const docEdits = Array.from({ length: 49 }, (_, i) => ({ _id: 'd' + i, doc: 'docs/boss-hp', version: 'v' + i }))
  assert.deepEqual(Array.from(api.chunkEmarkJobs(docEdits.slice(0, 48), []), (c) => c.length), [48])
  assert.deepEqual(Array.from(api.chunkEmarkJobs(docEdits, []), (c) => c.length), [48, 1])
  assert.deepEqual(Array.from(api.chunkEmarkJobs([], docEdits), (c) => c.length), [49])
  assert.deepEqual(Array.from(api.chunkEmarkJobs([], docEdits.concat([{ _id: 'd49', doc: 'docs/boss-hp', version: 'v49' }])), (c) => c.length), [49, 1])
  assert.equal(api.chunkEmarkJobs([{ _id: 'bad', doc: 'docs/boss-hp' }], []), null)

  // Pure reject keeps PEND_MD and prunes rejected entries in place
  const r1 = { _id: 'r1', doc: 'docs/a', ok: 0, version: 'seen-r1' }
  const r2 = { _id: 'r2', doc: 'docs/a', ok: 0, version: 'seen-r2' }
  api._state.edits = [r1, r2]
  api._pend['docs/a'] = [r1, r2]
  api._pendMd['docs/a'] = '# 原文缓存'
  await api.mark({ doc: 'docs/a' }, [], [r1])
  assert.equal(api._pendMd['docs/a'], '# 原文缓存', '纯驳回不应清空 PEND_MD')
  assert.deepEqual(Array.from(api._pend['docs/a'], (x) => x._id), ['r2'], '纯驳回后本地 PEND 仅保留未驳回项')
})

test('mark submits the rendered versions even after cross-page refresh and never retries a conflict', async () => {
  const requests = []
  const doc = makeFakeDom()
  const head = doc.createElement('div')
  doc._setId('stage-head', head)
  const { api } = adminApi({
    document: doc, localStorage: { getItem: () => 'tok' },
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body)
      requests.push(body)
      if (body.a === 'boot') throw new Error('offline')
      return { ok: false, status: 400, json: async () => ({ error: 'conflict' }) }
    },
  })
  const chosen = { _id: 'a', doc: 'keys/first', ok: 0, version: 'shown-a' }
  const other = { _id: 'b', doc: 'keys/second', ok: 0, version: 'shown-b' }
  api._state.edits = [chosen, other]
  api._pend[other.doc] = [{ ...other, version: 'unseen-b' }]
  await api.mark({ doc: chosen.doc }, [chosen], [other])
  assert.deepEqual(requests.map((r) => r.a), ['emark', 'boot'])
  assert.deepEqual(requests[0].jobs, [
    { id: 'a', ok: 1, version: 'shown-a' },
    { id: 'b', ok: -1, version: 'shown-b' },
  ])
  assert.match(head.textContent, /已变更.*重新审核/)
  assert.equal(chosen.ok, 0)
  assert.equal(other.ok, 0)
  await api.mark({ doc: chosen.doc }, [chosen], [{ ...other, version: undefined }])
  assert.equal(requests.length, 2, '缺版本时整批不应发出')
  assert.match(head.textContent, /刷新页面后重新审核/)
})

test('reorderDiff and rowView render human-readable rank delta without raw hash blobs', () => {
  const doc = makeFakeDom()
  const { api } = adminApi({ document: doc })
  const before = [
    '347366834  黑桃A',
    '1833195496  阿格尔的权杖',
    '2350354266  阿莱索尼姆',
  ].join('\n')
  const after = [
    '1833195496  阿格尔的权杖',
    '347366834  黑桃A',
    '999888777  新增神枪',
  ].join('\n')
  const diff = api.reorderDiff(before, after)
  assert.equal(diff.added, 1)
  assert.equal(diff.removed, 1)
  assert.equal(diff.moved, 2)
  assert.deepEqual(
    Array.from(diff.rows, (r) => [r.kind, r.label, r.from, r.to, r.delta]),
    [
      ['up', '阿格尔的权杖', 2, 1, 1],
      ['down', '黑桃A', 1, 2, -1],
      ['added', '新增神枪', 0, 3, 0],
      ['removed', '阿莱索尼姆', 3, 0, 0],
    ]
  )
  const view = api.rowView({ op: 'reorder', blk: 10, cell: -1, before, after })
  const rendered = view.textContent
  assert.match(rendered, /#2 → #1/)
  assert.match(rendered, /↑1/)
  assert.match(rendered, /↓1/)
  assert.match(rendered, /新增入榜/)
  assert.match(rendered, /移出清单/)
  assert.match(rendered, /新增神枪/)
  assert.doesNotMatch(rendered, /347366834|1833195496|2350354266|999888777/, '名次变动表不应直接倾倒原始 hash')
})

test('crossRecConflicts aggregates pending rec edits sharing (rec, path) across different pages', () => {
  const { api } = adminApi()
  const edits = [
    { _id: 'a1', doc: 'keys/exotic-weapon', kind: 'rec', rec: 'inventory-items/1034055198', path: 'i18n/zh-CN/realgame_details', ok: 0 },
    { _id: 'b1', doc: 'keys/exotic-weapons', kind: 'rec', rec: 'inventory-items/1034055198', path: 'i18n/zh-CN/realgame_details', ok: 0 },
    { _id: 'c1', doc: 'keys/exotic-weapon', kind: 'rec', rec: 'inventory-items/999', path: 'i18n/zh-CN/realgame_details', ok: 0 },
  ]
  const res = api.crossRecConflicts(edits)
  const key = 'inventory-items/1034055198|i18n/zh-CN/realgame_details'
  assert.equal(res.byKey[key].length, 2)
  assert.equal(res.byDoc['keys/exotic-weapon'].count, 1)
  assert.equal(res.byDoc['keys/exotic-weapons'].count, 1)
  assert.equal(res.byKey['inventory-items/999|i18n/zh-CN/realgame_details'], undefined)
})

test('buildActs restricts drop to lv>=2, exposes revoke for dropping, and bdiscard for dirty live builds (D10)', () => {
  const doc = makeFakeDom()
  const { api } = adminApi({ document: doc })
  const labelsOf = (nodes) => Array.from(nodes).filter((n) => n && n.tagName === 'BUTTON').map((n) => n.textContent)

  api._state.me = { uid: 'u1', name: '编辑甲', lv: 1 }
  const liveBuild = { id: 'builds/s29/a-hunter', state: 'live', dirty: false, doc: { _id: 'builds/s29/a-hunter' }, meta: { name: '测试' } }
  const lv1Btns = labelsOf(api.buildActs(liveBuild, { _id: 'builds/s29/a-hunter' }, false))
  assert.ok(!lv1Btns.includes('移至待下线') && !lv1Btns.includes('申请移除'), 'lv=1 在已上线配装详情页不得可见下线按钮')
  assert.ok(!lv1Btns.includes('保存'), 'lv=1 不可见「保存」')

  api._state.me = { uid: 'u2', name: '审核乙', lv: 2 }
  assert.ok(labelsOf(api.buildActs(liveBuild, { _id: 'builds/s29/a-hunter' }, false)).includes('移至待下线'),
    'lv>=2 在 live 状态必须可见「移至待下线」')
  const droppingBuild = { id: 'builds/s29/a-hunter', state: 'dropping', sub: { _id: 's_drop', drop: 1, ok: 1 }, meta: { name: '测试' } }
  assert.ok(labelsOf(api.buildActs(droppingBuild, droppingBuild.sub, false)).includes('撤销下线'),
    'lv>=2 在 dropping 状态必须可见「撤销下线」')

  const dirtyLive = { id: 'builds/s29/a-hunter', state: 'live', dirty: true, doc: { _id: 'builds/s29/a-hunter', hash: 'h2', landed: 'h1' }, meta: { name: '测试' } }
  assert.ok(labelsOf(api.buildActs(dirtyLive, { _id: 'builds/s29/a-hunter' }, false)).includes('放弃未上线修改'),
    'lv>=2 在未上线脏改配装必须可见「放弃未上线修改」')
})

test('discard sends the displayed body hash and revert point, not the list or a refreshed cache', async () => {
  const id = 'builds/s29/a-hunter'
  const doc = { _id: id, hash: 'list', landed: 'shown-revert' }
  const cache = { ['doc:' + id]: { md: '# 展示稿', hash: 'shown-body' } }
  const requests = []
  const ctx = {
    document: makeFakeDom(), S: { me: { lv: 2 } }, BODY_CACHE: cache,
    shotBtn: () => null, askConfirm: async () => true, titleOf: () => '展示稿',
    async call(a, payload) { requests.push({ a, ...payload }); throw new Error('conflict') },
    load() { assert.fail('冲突时不应放弃当前稿件') },
    opsOf: () => null, say: (e) => e.message, tip() {},
  }
  vm.createContext(ctx)
  vm.runInContext(['h', 'put', 'btn', 'cut', 'bodyKey', 'cachedBody', 'buildActs']
    .map((name) => funcSource('admin/admin.js', name)).join('\n'), ctx)
  const buttons = ctx.buildActs({ id, state: 'live', dirty: true, doc }, { _id: id }, false)
  cache['doc:' + id].hash = 'unseen-body'
  doc.landed = 'unseen-revert'
  await buttons.find((b) => b && b.textContent === '放弃未上线修改').onclick()
  assert.deepEqual(requests, [{ a: 'bdiscard', id, baseHash: 'shown-body', baseLanded: 'shown-revert' }])
})

test('groupsOf keeps multiple insert_after at the same anchor separate while grouping conflicting replaces', () => {
  const { api } = adminApi()
  const groups = api.groupsOf([
    { _id: 'ins-2', doc: 'docs/boss-hp', op: 'insert_after', blk: 8, cell: -1, at: '2026-12-01T00:00:02.000Z' },
    { _id: 'ins-1', doc: 'docs/boss-hp', op: 'insert_after', blk: 8, cell: -1, at: '2026-12-01T00:00:01.000Z' },
    { _id: 'rep-1', doc: 'docs/boss-hp', op: 'replace', blk: 6, cell: 1, at: '2026-12-01T00:00:01.000Z' },
    { _id: 'rep-2', doc: 'docs/boss-hp', op: 'replace', blk: 6, cell: 1, at: '2026-12-01T00:00:03.000Z' },
  ])
  assert.equal(groups.length, 3, '同锚点两条 insert_after 须各自独立成组，同格两条 replace 合并为一组')
  assert.equal(groups[0].list.length, 2)
  assert.deepEqual(Array.from(groups[0].list, (e) => e._id), ['rep-1', 'rep-2'])
  assert.equal(groups[1].list.length, 1)
  assert.equal(groups[1].list[0]._id, 'ins-1')
  assert.equal(groups[2].list.length, 1)
  assert.equal(groups[2].list[0]._id, 'ins-2')
})

test('dupKeyMap detects same-key pending builds while excluding drops and non-wait submissions', () => {
  const { api } = adminApi()
  const list = [
    { state: 'wait', at: '2026-12-01T02:00:00.000Z', sub: { _id: 's2', key: 'fp-same', ok: 0, drop: 0 } },
    { state: 'wait', at: '2026-12-01T01:00:00.000Z', sub: { _id: 's1', key: 'fp-same', ok: 0, drop: 0 } },
    { state: 'wait', at: '2026-12-01T03:00:00.000Z', sub: { _id: 's-drop', key: 'fp-same', ok: 0, drop: 1 } },
    { state: 'wait', at: '2026-12-01T01:00:00.000Z', sub: { _id: 's-solo', key: 'fp-solo', ok: 0, drop: 0 } },
    { state: 'pass', at: '2026-12-01T01:00:00.000Z', sub: { _id: 's-pass', key: 'fp-solo', ok: 1, drop: 0 } },
  ]
  const dups = api.dupKeyMap(list)
  assert.deepEqual(Object.keys(dups), ['fp-same'])
  assert.deepEqual(Array.from(dups['fp-same'], (b) => b.sub._id), ['s1', 's2'])
})

test('chart.js cellText ignores .se-was and [data-se-ignore] overlays', () => {
  const src = fs.readFileSync(path.join(site, 'assets/chart.js'), 'utf8')
  const match = /function cellText\(el\) \{[\s\S]*?\n    \}/.exec(src)
  assert.ok(match, 'chart.js 必须定义 cellText(el) 忽略编辑态叠加层')
  const box = {}
  vm.createContext(box)
  vm.runInContext(match[0] + '\nthis.cellText = cellText;', box)
  const makeCell = (newText, hasOverlay) => {
    const removed = []
    return {
      textContent: hasOverlay ? newText + '0.80' : newText,
      querySelector: (sel) => (hasOverlay && sel.includes('.se-was') ? {} : null),
      cloneNode() {
        const clone = {
          textContent: newText + '0.80',
          querySelectorAll: () => [{ remove() { removed.push(1); clone.textContent = newText } }],
        }
        return clone
      },
      _removed: removed,
    }
  }
  assert.equal(box.cellText(makeCell('0.85', false)), '0.85')
  assert.equal(box.cellText(makeCell('0.85', true)), '0.85')
})

test('rowView resolves table thead from md and preserves empty first cell alignment on insert_after and delete', () => {
  const doc = makeFakeDom()
  const { api } = adminApi({ document: doc })
  const md = [
    '# 首领生命值',
    '',
    '## 突袭',
    '',
    '| 副本名称 | 首领名称 | 生命值 | 距离 |',
    '|---|---|---|---|',
    '| 救赎花园 | 崇圣首脑·太阳系固有 | 153455 | 近至中 |',
    '|  | 圣洁首脑·太阳系固有 | 196586 | 远 |',
  ].join('\n')

  const delEdit = {
    doc: 'docs/boss-hp',
    op: 'delete',
    blk: 7,
    cell: -1,
    before: '|  | 圣洁首脑·太阳系固有 | 196586 | 远 |',
    after: '',
  }
  const delView = api.rowView(delEdit, md)
  const delTable = delView.children[0]
  assert.equal(delTable.children[0].tagName, 'THEAD', '删除行卡片缺少表头 thead')
  const delThs = delTable.children[0].children[0].children.map((th) => th.textContent)
  assert.deepEqual(delThs, ['副本名称', '首领名称', '生命值', '距离'])
  const delTds = delTable.children[1].children[0].children
  assert.equal(delTds.length, 4)
  assert.equal(delTds[0].children.length, 0, '首列空占位不可被吞掉')
  assert.equal(delTds[0].innerHTML, '', '首列空占位不可被吞掉')
  assert.equal(delTds[1].children[0].tagName, 'S')
  assert.match(delTds[1].children[0].innerHTML, /圣洁首脑·太阳系固有/, '首领名必须对齐第二列，不可左移到第一列')

  const insEdit = {
    doc: 'docs/boss-hp',
    op: 'insert_after',
    blk: 7,
    cell: -1,
    before: '|  | 圣洁首脑·太阳系固有 | 196586 | 远 |',
    after: '|  | 新增首领 | 200000 | 中 |',
  }
  const insView = api.rowView(insEdit, md)
  const insTable = insView.children[0]
  assert.equal(insTable.children[0].tagName, 'THEAD', '新增行卡片缺少表头 thead')
  const insThs = insTable.children[0].children[0].children.map((th) => th.textContent)
  assert.deepEqual(insThs, ['副本名称', '首领名称', '生命值', '距离'])
  const addTds = insTable.children[1].children[1].children
  assert.equal(addTds.length, 4)
  assert.equal(addTds[0].innerHTML, '', '新增行首列空占位必须保留')
  assert.equal(addTds[1].innerHTML, '新增首领')
})

test('isEditStale matches insert_after anchor row after same-row cell replace, and docLintOf aligns title col and token names', () => {
  const { api } = adminApi()
  const updatedMd = [
    '# 首领生命值',
    '',
    '## 突袭',
    '',
    '| 副本名称 | 首领名称 | 生命值 | 距离 | 时间（秒） | 击杀 DPS | 一波 DPS | 注解 |',
    '|---|---|---|---|---|---|---|---|',
    '| 最后一愿 | 被腐化的卡丽 | 299440 | 近 | 72 | 116 | 347 |  |',
    '|  | 千语魅痕 | 172000 | 近 | 14.95 | {na|—} | 1898 |  |',
    '',
    '已修改的普通段',
  ].join('\n')

  const insSameRow = {
    doc: 'docs/boss-hp',
    op: 'insert_after',
    blk: 7,
    cell: -1,
    before: '|  | 千语魅痕 | 170255 | 近 | 14.95 | {na|—} | 1898 |  |',
    after: '|  | 新增首领 | 180000 | 中 | 20 | 100 | 300 |  |',
    anchor: { sect: '突袭', rowId: ['最后一愿', '千语魅痕'] },
    stale: true,
  }
  assert.equal(api.isEditStale(insSameRow, updatedMd), false, '同行改格后，insert_after 不应被判原文已变更')

  const insWrongRow = {
    ...insSameRow,
    before: '|  | 不存在的首领 | 170255 | 近 | 14.95 | {na|—} | 1898 |  |',
    anchor: { sect: '突袭', rowId: ['最后一愿', '不存在的首领'] },
  }
  assert.equal(api.isEditStale(insWrongRow, updatedMd), true, '锚点实体不存在时仍应判为 stale')

  const insProse = {
    doc: 'docs/boss-hp',
    op: 'insert_after',
    blk: 9,
    cell: -1,
    before: '旧普通段',
    after: '新增普通段',
  }
  assert.equal(api.isEditStale(insProse, updatedMd), true, '非表格块 insert_after 仍保持严格匹配')

  const entityColLint = api.docLintOf({
    doc: 'docs/boss-hp',
    op: 'replace',
    blk: 7,
    cell: 1,
    before: '千语魅痕',
    after: '凯尔的祸根·暴动首领',
    ctx: { head: ['副本名称', '首领名称', '生命值', '距离', '时间（秒）', '击杀 DPS', '一波 DPS', '注解'], cells: ['', '千语魅痕', '172000', '近', '14.95', '{na|—}', '1898', ''], id: ['最后一愿', '千语魅痕'] },
  }, updatedMd)
  assert.deepEqual(Array.from(entityColLint.warns), [], 'boss-hp 合并行首领名称列不应误报首领需着色')

  const noteColLint = api.docLintOf({
    doc: 'docs/boss-hp',
    op: 'replace',
    blk: 7,
    cell: 7,
    before: '',
    after: '演出首领测试',
    ctx: { head: ['副本名称', '首领名称', '生命值', '距离', '时间（秒）', '击杀 DPS', '一波 DPS', '注解'], cells: ['', '千语魅痕', '172000', '近', '14.95', '{na|—}', '1898', ''], id: ['最后一愿', '千语魅痕'] },
  }, updatedMd)
  assert.ok(noteColLint.warns.length > 0, '注解列裸写首领应提示着色')
  assert.ok(noteColLint.warns.every((w) => !w.includes('bar-yellow') && w.includes('初级首领与首领')),
    'lint 告警应使用可读中文名称而非裸 CSS 类名 bar-yellow')
})

test('dialect.safeUrl blocks HTML-entity scheme bypasses and quotes while allowing standard safe URLs', () => {
  const D = require(path.join(site, 'admin/dialect.js'))
  for (const bad of [
    'javascript&#58;alert`1`',
    'javascript&colon;alert`1`',
    'data&#58;text/html,x',
    'x" onmouseover="alert(1)',
    "x' onclick='alert(1)",
    'javascript:alert(1)',
    'https:evil.example',
    '//evil.example/x',
    'https://a.example/\x01x',
  ]) {
    assert.equal(D.safeUrl(bad), '', `safeUrl 应拒绝：${bad}`)
  }
  for (const ok of [
    'https://starside.work/a?x=1&y=2',
    'http://starside.work/page',
    'mailto:admin@starside.work',
    '../weapons/index.html?q=a&b=1',
    '#anchor',
    '/a/b.webp',
  ]) {
    assert.equal(D.safeUrl(ok), ok, `safeUrl 应放行：${ok}`)
  }
})

test('admin.js guards stale async view callbacks and preserves search focus/IME during judgeAll', async () => {
  function makeInteractiveDom() {
    const byId = {}
    const doc = {
      activeElement: null,
      createElement(tag) {
        const attrs = {}
        const listeners = {}
        const node = {
          tagName: String(tag).toUpperCase(),
          className: '',
          parentNode: null,
          _root: false,
          children: [],
          dataset: {},
          style: { cssText: '', setProperty() {}, removeProperty() {} },
          disabled: false,
          hidden: false,
          value: '',
          selectionStart: 0,
          selectionEnd: 0,
          _text: '',
          _html: '',
          get isConnected() {
            let cur = this
            while (cur) {
              if (cur._root) return true
              cur = cur.parentNode
            }
            return false
          },
          get type() { return attrs.type || '' },
          get textContent() { return this._text || this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('') },
          set textContent(v) {
            this.children.forEach((c) => { if (c && typeof c === 'object') c.parentNode = null })
            this._text = String(v == null ? '' : v)
            this.children = []
          },
          get innerHTML() { return this._html || this.textContent },
          set innerHTML(v) { this._html = String(v) },
          appendChild(c) {
            if (c && typeof c === 'object') c.parentNode = this
            this.children.push(c)
            return c
          },
          setAttribute(k, v) { attrs[k] = String(v) },
          getAttribute(k) { return k in attrs ? attrs[k] : null },
          removeAttribute(k) { delete attrs[k] },
          addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn) },
          dispatch(ev) { (listeners[ev] || []).forEach((fn) => fn()) },
          contains(target) {
            if (target === this) return true
            return this.children.some((c) => typeof c !== 'string' && c.contains(target))
          },
          focus() { doc.activeElement = this },
          setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b },
          querySelector(sel) { return this.querySelectorAll(sel)[0] || null },
          querySelectorAll(sel) {
            const out = []
            const walk = (n) => {
              for (const c of n.children) {
                if (typeof c === 'string') continue
                if (sel === 'input[type="search"]' && c.tagName === 'INPUT' && c.type === 'search') out.push(c)
                walk(c)
              }
            }
            walk(this)
            return out
          },
          classList: { toggle() {}, add() {}, remove() {} },
        }
        return node
      },
      createTextNode: (t) => String(t),
      getElementById: (id) => byId[id] || null,
      querySelectorAll: () => [],
      _setId: (id, node) => { byId[id] = node },
    }
    for (const id of ['detail', 'stage', 'stage-head', 'stage-foot', 'pane', 'views', 'ib', 'queue']) {
      const rootNode = doc.createElement('div')
      rootNode._root = true
      doc._setId(id, rootNode)
    }
    return doc
  }

  const pendingCalls = []
  const doc = makeInteractiveDom()
  const sandbox = {
    console,
    atob,
    document: doc,
    history: { replaceState() {}, pushState() {} },
    location: { search: '', pathname: '/admin/index.html' },
    localStorage: { getItem: () => 'tok', setItem() {}, removeItem() {} },
    Option: function () { return doc.createElement('option') },
    module: { exports: {} },
    window: { addEventListener() {}, starsidePages: [['docs/a', '页A', 'a/index.html', '分组', '../', '']] },
    fetch(_u, init) {
      const body = JSON.parse(init.body)
      return new Promise((resolve, reject) => { pendingCalls.push({ body, resolve, reject }) })
    },
  }
  sandbox.window.starsideTerms = readGz('admin/terms.json.gz').data
  vm.createContext(sandbox)
  for (const rel of ['admin/dialect.js', 'builds/source.js', 'admin/shared.js']) {
    vm.runInContext(fs.readFileSync(path.join(site, rel), 'utf8'), sandbox, { filename: rel })
  }
  const adminSrc = fs.readFileSync(path.join(site, 'admin/admin.js'), 'utf8')
    .replace(
      'var api = {',
      'var api = { _V: V, _pageDetail: pageDetail, _histInbox: histInbox, _edsView: edsView, _judgeAll: judgeAll, _queueView: queueView,'
    )
  vm.runInContext(adminSrc, sandbox, { filename: 'admin/admin.js' })
  const api = sandbox.module.exports
  api._state.me = { uid: 'u1', name: '审校', lv: 4 }
  api._state.edits = [
    { _id: 'e1', doc: 'docs/a', ok: 0, blk: 1, cell: 0, before: '旧', after: '新', at: '2026-12-01T00:00:00.000Z', by: '甲' },
    { _id: 'h1', doc: 'docs/a', ok: 1, at: '2026-12-01T00:00:00.000Z', by: '甲', okBy: '审' },
  ]
  api._state.histLoaded = true

  // 1. pageDetail reject/resolve after switching away must not overwrite #pane
  api._V.view = 'queue'
  api._V.sel = 'p:docs/a'
  const pObj = { doc: 'docs/a', page: { title: '页A', url: 'a/index.html', group: '分组' }, list: [api._state.edits[0]], people: ['甲'], bad: 0, cross: 0, oldest: '2026-12-01T00:00:00.000Z' }
  const pdP = api._pageDetail(pObj)
  api._V.sel = 'b:other'
  doc.getElementById('pane').textContent = 'OTHER_VIEW'
  pendingCalls.shift().reject(new Error('boom'))
  await pdP
  assert.equal(doc.getElementById('pane').textContent, 'OTHER_VIEW', '切走后 pageDetail 失败回调不得覆写 #pane')

  api._V.view = 'queue'
  api._V.sel = 'p:docs/a'
  const pdP2 = api._pageDetail(pObj)
  api._V.view = 'hist'
  doc.getElementById('pane').textContent = 'HIST_VIEW'
  pendingCalls.shift().resolve({ ok: true, status: 200, json: async () => ({ pend: [], md: '' }) })
  await pdP2
  assert.equal(doc.getElementById('pane').textContent, 'HIST_VIEW', '切走后 pageDetail 成功回调不得覆写 #pane')

  // 2. histInbox reject after switching away must not overwrite #pane
  api._V.view = 'hist'
  api._V.hsel = 'h1'
  api._histInbox()
  api._V.view = 'queue'
  api._V.hsel = null
  doc.getElementById('pane').textContent = 'QUEUE_PANE'
  pendingCalls.shift().reject(new Error('hist fail'))
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(doc.getElementById('pane').textContent, 'QUEUE_PANE', '切走后 histInbox 失败回调不得覆写 #pane')

  // 3. edsView reject after switching away must not overwrite #views
  api._V.view = 'eds'
  const edsP = api._edsView(true)
  api._V.view = 'queue'
  doc.getElementById('views').textContent = 'QUEUE_VIEWS'
  pendingCalls.shift().reject(new Error('eds fail'))
  await edsP
  assert.equal(doc.getElementById('views').textContent, 'QUEUE_VIEWS', '切走后 edsView 失败回调不得覆写 #views')

  // 4. judgeAll preserves focus on search box and defers redraw during IME composition
  delete api._pend['docs/a']
  api._V.view = 'queue'
  api._V.sel = null
  api._queueView()
  const search1 = doc.getElementById('views').querySelector('input[type="search"]')
  assert.ok(search1, 'queueView 应渲染搜索框')
  search1.focus()
  search1.dispatch('compositionstart')
  assert.equal(pendingCalls.length, 1, 'queueView 应触发后台 judgeAll')
  pendingCalls.shift().resolve({ ok: true, status: 200, json: async () => ({ pend: [api._state.edits[0]] }) })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(doc.activeElement, search1, 'IME 组字期间 judgeAll 回调不得重建搜索框打断输入法')

  search1.dispatch('compositionend')
  const search2 = doc.getElementById('views').querySelector('input[type="search"]')
  assert.notEqual(search2, search1, 'compositionend 后应补跑被推迟的重绘')
  assert.equal(doc.activeElement, search2, '补跑重绘后搜索框仍应保持焦点')

  // 5. Detached composing input must not permanently block future judgeAll redraws
  search2.focus()
  search2.dispatch('compositionstart')
  doc.getElementById('views').textContent = ''
  assert.equal(search2.isConnected, false, '外部重绘移除旧搜索框后 isConnected 应为 false')
  delete api._pend['docs/a']
  api._judgeAll([pObj])
  assert.equal(pendingCalls.length, 1)
  pendingCalls.shift().resolve({ ok: true, status: 200, json: async () => ({ pend: [api._state.edits[0]] }) })
  await new Promise((r) => setTimeout(r, 0))
  const search3 = doc.getElementById('views').querySelector('input[type="search"]')
  assert.ok(search3 && search3 !== search2, '旧组字输入框已脱离 DOM 时，judgeAll 必须清理失效引用并正常重绘')
})

test('planPendSelection handles partial selection, conflict auto-reject, stale and cross-page guards', () => {
  const { api } = adminApi()
  const eClean = { _id: 'e1', doc: 'keys/a', blk: 1, cell: 0, ok: 0, version: 'v1' }
  const eDupA = { _id: 'e2a', doc: 'keys/a', blk: 2, cell: 0, ok: 0, version: 'v2a' }
  const eDupB = { _id: 'e2b', doc: 'keys/a', blk: 2, cell: 0, ok: 0, version: 'v2b' }
  const eStale = { _id: 'e3', doc: 'keys/a', blk: 3, cell: 0, ok: 0, stale: true, version: 'v3' }
  const eCross = { _id: 'e4', doc: 'keys/a', kind: 'rec', rec: 'mechanics/item:1', path: 'details', ok: 0, version: 'v4' }
  const eOther = { _id: 'e5', doc: 'keys/b', kind: 'rec', rec: 'mechanics/item:1', path: 'details', ok: 0, version: 'v5' }
  const pend = [eClean, eDupA, eDupB, eStale, eCross]
  const groups = api.groupsOf(pend)
  const cross = api.crossRecConflicts(pend.concat([eOther]))

  const p1 = api.planPendSelection('keys/a', pend, groups, cross, { e1: 1, e2a: 1 })
  assert.equal(p1.canApprove, true)
  assert.deepEqual(Array.from(p1.approvals, (x) => x._id), ['e1', 'e2a'])
  assert.deepEqual(Array.from(p1.autoRejects, (x) => x._id), ['e2b'], '同格冲突仅选一份时自动附带驳回同组其余项')

  const p2 = api.planPendSelection('keys/a', pend, groups, cross, { e2a: 1, e2b: 1 })
  assert.equal(p2.canApprove, false)
  assert.match(p2.reason, /多份改动/)

  const p3 = api.planPendSelection('keys/a', pend, groups, cross, { e1: 1, e3: 1 })
  assert.equal(p3.canApprove, false)
  assert.match(p3.reason, /原文已变更/)

  const p4 = api.planPendSelection('keys/a', pend, groups, cross, { e4: 1 })
  assert.equal(p4.canApprove, false)
  assert.match(p4.reason, /跨页冲突/)

  // Overlapping docs/ spans and drifted blk targeting same cell must be blocked by docSpanConflicts / planPendSelection
  const md = [
    '| 名称 | 数值 |',
    '|---|---|',
    '| 甲 | 100 |',
    '| 乙 | 200 |',
  ].join('\n')
  const delRow = { _id: 'd-del', doc: 'docs/a', op: 'delete', blk: 2, cell: -1, before: '| 甲 | 100 |', after: '', ok: 0, version: 'vd1' }
  const repCell = { _id: 'd-rep', doc: 'docs/a', op: 'replace', blk: 2, cell: 1, before: '100', after: '150', ok: 0, version: 'vd2' }
  const insRow = { _id: 'd-ins', doc: 'docs/a', op: 'insert_after', blk: 2, cell: -1, before: '| 甲 | 100 |', after: '| 丙 | 300 |', ok: 0, version: 'vd3' }
  const driftA = { _id: 'd-da', doc: 'docs/a', op: 'replace', blk: 3, cell: 1, before: '200', after: '210', ok: 0, version: 'vd4' }
  const driftB = { _id: 'd-db', doc: 'docs/a', op: 'replace', blk: 9, cell: 1, before: '200', after: '220', ok: 0, version: 'vd5' }

  const ov1 = api.planPendSelection('docs/a', [delRow, repCell], api.groupsOf([delRow, repCell]), { byKey: {}, byDoc: {} }, { 'd-del': 1, 'd-rep': 1 }, md)
  assert.equal(ov1.canApprove, false, '同行 delete + cell replace 必须拦截')
  assert.match(ov1.reason, /位置重叠/)

  const ov2 = api.planPendSelection('docs/a', [delRow, insRow], api.groupsOf([delRow, insRow]), { byKey: {}, byDoc: {} }, { 'd-del': 1, 'd-ins': 1 }, md)
  assert.equal(ov2.canApprove, false, '同行 delete + insert_after 必须拦截')

  const ov3 = api.planPendSelection('docs/a', [driftA, driftB], api.groupsOf([driftA, driftB]), { byKey: {}, byDoc: {} }, { 'd-da': 1, 'd-db': 1 }, md)
  assert.equal(ov3.canApprove, false, '行号漂移后落入同一格的两条 replace 必须拦截')

  // chunkEmarkJobs keeps a group's autoReject adjacent to its winning approval
  const recWins = Array.from({ length: 24 }, (_, i) => ({
    _id: 'w' + i, doc: 'keys/a', kind: 'rec', rec: 'mechanics/item:' + i, path: 'details', version: 'vw' + i,
  }))
  const pairedRej = { _id: 'rj0', doc: 'keys/a', kind: 'rec', rec: 'mechanics/item:0', path: 'details', version: 'vrj0' }
  const packed = api.chunkEmarkJobs(recWins, [pairedRej])
  assert.ok(packed[0].some((j) => j.id === 'w0') && packed[0].some((j) => j.id === 'rj0'),
    '同组胜出项与自动驳回项应优先打包进同一事务')
})

test('buildBatchActions exposes stage-specific actions without any bulk approve and runBuildBatch chunks by 30', async () => {
  const calls = []
  const doc = makeFakeDom()
  const { api } = adminApi({
    document: doc,
    localStorage: { getItem: () => 'tok' },
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body)
      calls.push(body)
      if (body.a === 'sbatch') {
        if (body.op === 'sdrop') {
          return { ok: false, status: 400, json: async () => ({ error: 'server error' }) }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: 1,
            results: body.items.map((it, i) => (i === 0 ? { i, id: it.id, ok: 0, error: 'conflict' } : { i, id: it.id, ok: 1 })),
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ me: { uid: 'u', name: '审', lv: 2 }, docs: [], subs: [], edits: [] }) }
    },
  })
  const labels = (st, items) => Array.from(api.buildBatchActions(st, items)).map((n) => n.textContent)
  const waitLabels = labels('wait', [{ state: 'wait', sub: { _id: 'w1', hash: 'h1' } }])
  assert.deepEqual(waitLabels, ['批量驳回（1）', '批量删除（1）'])
  assert.ok(!waitLabels.some((t) => t.includes('通过')), '待审批量动作严禁包含通过')

  const passLabels = labels('pass', [
    { state: 'pass', sub: { _id: 'p1', hash: 'h1' } },
    { state: 'live', dirty: true, id: 'builds/s29/a', doc: { hash: 'h2', landed: 'h1' } },
  ])
  assert.deepEqual(passLabels, ['退回待审（1）', '放弃未上线修改（1）'])
  assert.deepEqual(labels('live', [{ state: 'live', id: 'builds/s29/a' }]), ['移至待下线（1）'])
  assert.deepEqual(labels('dropping', [{ state: 'dropping', sub: { _id: 'd1', drop: 1 } }]), ['撤销下线（1）'])
  assert.deepEqual(labels('no', [{ state: 'no', sub: { _id: 'n1', hash: 'h1' } }]), ['撤回驳回（1）', '批量删除（1）'])

  const items = Array.from({ length: 35 }, (_, i) => ({ id: 'builds/s29/b-' + i }))
  const res = await api.runBuildBatch('bdrop', items, '移至待下线')
  assert.deepEqual(calls.map((c) => c.a), ['sbatch', 'sbatch', 'boot'])
  assert.equal(calls[0].items.length, 30)
  assert.equal(calls[1].items.length, 5)
  assert.equal(res.okCount, 33)
  assert.equal(res.failCount, 2)

  // First-chunk failure (okCount === 0) must not trigger unnecessary boot refresh
  calls.length = 0
  const failRes = await api.runBuildBatch('sdrop', [{ id: 'w1' }], '删除')
  assert.deepEqual(calls.map((c) => c.a), ['sbatch'], '首批即失败时不应触发多余的 boot 刷新')
  assert.equal(failRes.okCount, 0)
  assert.equal(failRes.failCount, 1)
})

test('mark() pure-reject in-place redraw keeps 全部通过 enabled after clearing last stale blocker', async () => {
  const byId = {}
  const makeNode = (tag) => {
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      className: '',
      children: [],
      parentNode: null,
      style: { removeProperty() {}, setProperty() {} },
      dataset: {},
      disabled: false,
      hidden: false,
      get isConnected() {
        let p = this
        while (p) { if (p._root) return true; p = p.parentNode }
        return false
      },
      setAttribute(k, v) { if (k === 'class') this.className = v },
      getAttribute() { return null },
      removeAttribute() {},
      addEventListener() {},
      appendChild(c) {
        if (c && typeof c === 'object') c.parentNode = this
        this.children.push(c)
        return c
      },
      classList: { toggle() {}, add() {}, remove() {} },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null },
      querySelectorAll(sel) {
        const out = []
        const parts = sel.split(',').map((s) => s.trim())
        const match = (n) => parts.some((p) => {
          if (p.startsWith('.')) return String(n.className || '').split(/\s+/).includes(p.slice(1))
          return n.tagName === p.toUpperCase()
        })
        const walk = (n) => {
          for (const c of n.children || []) {
            if (!c || typeof c === 'string') continue
            if (match(c)) out.push(c)
            walk(c)
          }
        }
        walk(this)
        return out
      },
      get textContent() { return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('') },
      set textContent(v) {
        for (const c of this.children) if (c && typeof c === 'object') c.parentNode = null
        this.children = v ? [String(v)] : []
      },
    }
    return node
  }
  const doc = {
    createElement: makeNode,
    createTextNode: (t) => String(t),
    getElementById: (id) => byId[id] || null,
    querySelectorAll: () => [],
  }
  for (const id of ['detail', 'stage', 'stage-head', 'stage-foot', 'pane', 'views', 'ib', 'queue', 'n-wait']) {
    const n = makeNode('div')
    n._root = true
    byId[id] = n
  }
  byId.detail.appendChild(byId['stage-head'])
  byId.detail.appendChild(byId.pane)
  const clean = { _id: 'e-clean', doc: 'docs/a', blk: 0, cell: -1, before: '甲', after: '甲改', ok: 0, at: '2026-12-01T00:00:00.000Z', by: '编', version: 'a'.repeat(64) }
  const stale = { _id: 'e-stale', doc: 'docs/a', blk: 1, cell: -1, before: '已不存在', after: '乙改', ok: 0, at: '2026-12-01T00:00:01.000Z', by: '编', version: 'b'.repeat(64) }
  const sandbox = {
    console,
    atob,
    document: doc,
    history: { replaceState() {}, pushState() {} },
    location: { search: '', pathname: '/admin/index.html' },
    localStorage: { getItem: () => 'tok', setItem() {}, removeItem() {} },
    Option: function () { return makeNode('option') },
    module: { exports: {} },
    window: { addEventListener() {}, starsidePages: [['docs/a', '页A', 'a/index.html', '分组', '', '']] },
    fetch: async (_u, init) => {
      const body = JSON.parse(init.body)
      if (body.a === 'pend') {
        return { ok: true, status: 200, json: async () => ({ pend: [clean, { ...stale, stale: true }], md: '甲\n丙' }) }
      }
      if (body.a === 'emark') return { ok: true, status: 200, json: async () => ({ ok: 1 }) }
      return { ok: true, status: 200, json: async () => ({ ok: 1 }) }
    },
  }
  sandbox.window.starsideTerms = readGz('admin/terms.json.gz').data
  vm.createContext(sandbox)
  for (const rel of ['admin/dialect.js', 'builds/source.js', 'admin/shared.js']) {
    vm.runInContext(fs.readFileSync(path.join(site, rel), 'utf8'), sandbox, { filename: rel })
  }
  const adminSrc = fs.readFileSync(path.join(site, 'admin/admin.js'), 'utf8')
    .replace('var api = {', 'var api = { _V: V, _pageDetail: pageDetail,')
  vm.runInContext(adminSrc, sandbox, { filename: 'admin/admin.js' })
  const api = sandbox.module.exports
  api._state.me = { uid: 'u1', name: '审校', lv: 2 }
  api._state.edits = [clean, stale]
  api._V.view = 'queue'
  api._V.sel = 'p:docs/a'
  await api._pageDetail({ doc: 'docs/a', page: { title: '页A', url: 'a/index.html', group: '分组' }, list: [clean, stale], people: ['编'] })

  const allBtn = byId['stage-head'].querySelectorAll('button').find((b) => b.textContent.startsWith('全部通过'))
  assert.ok(allBtn && allBtn.disabled === true, '存在陈旧项时「全部通过」初始须禁用')
  await api.mark({ doc: 'docs/a', page: { title: '页A' } }, [], [{ ...stale, stale: true }])
  assert.equal(allBtn.textContent, '全部通过（1）')
  assert.equal(allBtn.disabled, false, '纯驳回清除最后冲突后，.finally() 不得把「全部通过」重新锁死')
})
