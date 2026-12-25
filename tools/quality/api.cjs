'use strict'
const {
  assert, fs, path, vm, crypto, zlib, root, site, copy, digest,
  test, harness, md, FULL_BUILD, submission, edit, reviewSeed, jobs, rejectedBatch,
} = require('./harness.cjs')

test('likes: lost acknowledgements, replay, and legacy unlikes preserve counts', async () => {
  const id = 's29_example'
  const actor = 'a'.repeat(32)
  const h = harness({ likes: [{ _id: id, n: 10 }] })
  const like = { a: 'like', id, actor, seq: 1, before: false, on: true }
  assert.equal((await h.request(like, false)).ok, 1)
  assert.equal((await h.request(like, false)).ok, 1)
  assert.equal(h.store.likes.get(id).n, 11)
  const unlike = { ...like, seq: 2, before: true, on: false }
  assert.equal((await h.request(unlike, false)).ok, 1)
  assert.equal((await h.request(unlike, false)).ok, 1)
  assert.equal((await h.request(like, false)).status, 400)
  assert.equal(h.store.likes.get(id).n, 10)
  assert.equal((await h.request({ ...unlike, actor: 'b'.repeat(32), seq: 1 }, false)).ok, 1)
  assert.equal(h.store.likes.get(id).n, 9)
})

function likeIndexedDB() {
  const db = {
    createObjectStore() {}, close() {},
    transaction() {
      const tx = {
        objectStore() {
          return { get() {
            const req = {}
            queueMicrotask(() => { req.onsuccess(); queueMicrotask(() => tx.oncomplete()) })
            return req
          } }
        }
      }
      return tx
    }
  }
  return { open() {
    const req = { result: db }
    queueMicrotask(() => req.onsuccess())
    return req
  } }
}

function makeLikeButton(id, number = null) {
  return {
    tagName: 'BUTTON',
    dataset: { like: id },
    disabled: false,
    attrs: { 'aria-pressed': 'false' },
    querySelector: () => number,
    getAttribute(k) { return this.attrs[k] },
    setAttribute(k, v) { this.attrs[k] = v; this[k] = v },
    closest() { return this },
  }
}

function makeStorage(init = {}) {
  const data = { ...init }
  return {
    data,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
    setItem(k, v) { data[k] = String(v) },
    removeItem(k) { delete data[k] },
  }
}

const gzipMd = (text) => zlib.gzipSync(text).toString('base64')

test('likes: refresh retries an unacknowledged write without counting twice', async () => {
  const html = fs.readFileSync(path.join(site, 'builds/view/index.html'), 'utf8')
  assert.match(html, /<script src="\.\.\/view\.bundle\.js"[^>]*defer><\/script>/, 'generated build view page must reference view.bundle.js')
  const script = fs.readFileSync(path.join(site, 'builds/likes.js'), 'utf8')
  assert.ok(script.includes('starside-likes'), 'likes.js must contain the IndexedDB lock')
  const id = 's29_example'
  const h = harness({ likes: [{ _id: id, n: 10 }] })
  const storage = makeStorage()
  const indexedDB = likeIndexedDB()
  let lose = true
  const fetch = async (url, options) => {
    if (!options) return { ok: true, json: async () => ({ [id]: h.store.likes.get(id).n }) }
    const response = await h.request(JSON.parse(options.body), false)
    if (lose) { lose = false; throw new Error('connection lost') }
    return { ok: response.status === 200, status: response.status, json: async () => response }
  }
  function page() {
    let click
    const b = makeLikeButton(id)
    const ctx = {
      document: { querySelectorAll: () => [b], addEventListener(k, fn) { if (k === 'click') click = fn } },
      window: { indexedDB, crypto: crypto.webcrypto, addEventListener() {} },
      indexedDB, crypto: crypto.webcrypto, localStorage: storage, fetch
    }
    vm.runInNewContext(script, ctx)
    return { b, click: () => click({ target: b }) }
  }
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  let p = page()
  await flush()
  p.click()
  await flush()
  assert.equal(h.store.likes.get(id).n, 11)
  assert.match(p.b.textContent, /结果未知/)
  p = page()
  await flush()
  assert.match(p.b.textContent, /结果未知/)
  p.click()
  await flush()
  assert.equal(h.store.likes.get(id).n, 11)
  assert.equal(p.b['aria-pressed'], 'true')
  assert.equal(p.b.textContent, 11)
})

test('ordinary submission cannot overwrite a pending deletion snapshot', async () => {
  const h = harness()
  const subMd = FULL_BUILD('配装', '旧文')
  const drop = submission(h, 'delete', { md: subMd, drop: 1, by: '申请人', uid: 'u' })
  h.store.subs.set(drop._id, copy(drop))
  const result = await h.request({ a: 'sub', md: subMd.replace('旧文', '新文') }, false)
  assert.equal(result.dup, 0)
  assert.equal(result.updates, 0)
  assert.deepEqual(h.store.subs.get('delete'), drop)
  const normal = [...h.store.subs.values()].find((r) => r._id !== 'delete')
  assert.equal(normal.md, subMd.replace('旧文', '新文'))
  assert.equal(normal.drop, 0)
})

test('normal query includes missing/zero drop and filters deletion before limit', async () => {
  const subMd = FULL_BUILD('配装', '旧文')
  for (const fields of [{}, { drop: 0 }]) {
    const h = harness()
    h.signIn('author', 1, 'u-author')
    const drop = submission(h, 'first', { md: subMd, drop: 1, uid: 'u-author' })
    const normal = submission(h, 'normal', { md: subMd, ...fields, uid: 'u-author' })
    h.store.subs.set('first', copy(drop))
    h.store.subs.set('normal', copy(normal))
    assert.equal((await h.as('author', { a: 'sub', md: subMd.replace('旧文', '新文') })).dup, 1)
    assert.equal(h.store.subs.size, 2)
    assert.deepEqual(h.store.subs.get('first'), drop)
    assert.equal(h.store.subs.get('normal').md, subMd.replace('旧文', '新文'))
  }
})

test('only normal approved submissions may supply update destinations', async () => {
  const subMd = FULL_BUILD('配装', '旧文')
  const h = harness()
  h.store.subs.set('delete', submission(h, 'delete', { md: subMd, ok: 1, drop: 1 }))
  assert.equal((await h.request({ a: 'sub', md: subMd }, false)).updates, 0)
  assert.equal([...h.store.subs.values()].find((r) => r.ok === 0).updates, undefined)
  const other = harness()
  other.store.subs.set('delete', submission(other, 'delete', { md: subMd, ok: 1, drop: 1, slug: 'wrong' }))
  other.store.subs.set('normal', submission(other, 'normal', { md: subMd, ok: 1 }))
  assert.equal((await other.request({ a: 'sub', md: subMd }, false)).updates, 1)
  assert.equal([...other.store.subs.values()].find((r) => r.ok === 0).slug, 'a-hunter')
})

test('submission compare-and-update rejects concurrent status/type/key changes', async () => {
  const subMd = FULL_BUILD('配装', '旧文')
  for (const change of [{ ok: 1 }, { drop: 1 }, { key: 'another' }]) {
    const h = harness({}, { query({ name, query, store }) {
      if (name === 'subs' && query.ok === 0) Object.assign(store.subs.get('normal'), change)
    } })
    h.signIn('author', 1, 'u-author')
    h.store.subs.set('normal', submission(h, 'normal', { md: subMd, uid: 'u-author' }))
    const result = await h.as('author', { a: 'sub', md: subMd.replace('旧文', '新文') })
    assert.equal(result.error, 'conflict')
    assert.equal(h.store.subs.get('normal').md, subMd)
    assert.equal(h.store.subs.size, 1)
  }
})

test('editor save and explicit smark md cannot alter deletion snapshots', async () => {
  const h = harness()
  h.store.subs.set('delete', submission(h, 'delete', { drop: 1 }))
  const before = h.snapshot()
  assert.equal((await h.request({ a: 'ssave', id: 'missing', md })).error, 'no sub')
  for (const body of [{ a: 'ssave', id: 'delete', md },
    { a: 'smark', id: 'delete', ok: 1, md }, { a: 'smark', id: 'delete', ok: -1, md: null }]) {
    assert.equal((await h.request(body)).error, 'bad sub type')
    assert.deepEqual(h.snapshot(), before)
  }
  assert.equal((await h.request({ a: 'smark', id: 'delete', ok: 1 })).ok, 1)
  assert.equal(h.store.subs.get('delete').ok, 1)
  assert.equal(h.store.subs.get('delete').md, md)
})

test('only drafts may be incomplete: saving, approving, pushing and confirming use the same build rules', async () => {
  const k = 'isolated-quality-token'
  const season = 's29-test', slug = 'draft', id = `builds/${season}/${slug}`
  const full = FULL_BUILD('投稿')
  for (const invalid of [
    '# 投稿\n未填完',
    full.replace('推荐人：甲', '推荐人：甲 | example.com'),
    full.replace('推荐人：甲\n', '') + '\n推荐人：甲',
    full.replace('## 职业', '## 审核意见'),
    full.replace('## 职业\n\n', ''),
    full.replace('更新：2026.9.1\n', ''),
    full.replace('2026.9.1', '2026-9-1'),
    full.replace('星相：\n', '') + '\n星相：',
    full.replace('## 六维', '## 审核意见'),
    full.replace(' ｜ 职业 ~', ''),
    full.replace('近战 ~ ｜ 手雷 ~', '手雷 ~ ｜ 近战 ~'),
  ]) {
    const h = harness({ subs: [{ _id: 's', season, slug, ok: 0, md: full }] })
    const save = { a: 'ssave', id: 's', md: invalid }
    assert.equal((await h.request({ a: 'sub', md: invalid }, false)).error, 'bad md')
    assert.equal((await h.request(save)).ok, 1)
    assert.equal(h.store.subs.get('s').md, invalid)
    for (const a of ['mark', 'smark']) {
      assert.equal((await h.request({ a, k, id: 's', ok: 1 })).error, 'bad md')
      assert.equal(h.store.subs.get('s').ok, 0)
    }
    assert.equal((await h.request({ a: 'smark', id: 's', ok: 1, md: full })).ok, 1)
    const approved = h.snapshot()
    assert.equal((await h.request({ ...save, baseHash: digest(full) })).error, 'bad md')
    assert.equal((await h.request({ a: 'push', id, k, gz: gzipMd(invalid), baseHash: '' })).error, 'bad md')
    assert.deepEqual(h.snapshot(), approved)
    const revised = FULL_BUILD('改名')
    assert.equal((await h.request({ ...save, md: revised, baseOk: 1, baseHash: digest(full) })).ok, 1)
    assert.equal((await h.request({ a: 'sub', md: revised }, false)).updates, 1)
    h.store.docs.set(id, { _id: id, md: revised, hash: digest(revised), landed: digest(revised) })
    const live = h.snapshot()
    assert.equal((await h.request({ ...save, md: full, baseHash: digest(revised) })).error, 'conflict')
    const ack = { a: 'landed', id, k, gz: gzipMd(invalid), hash: digest(invalid), baseLandedVersion: '' }
    assert.equal((await h.request(ack)).error, 'bad landed')
    assert.deepEqual(h.snapshot(), live)
  }
})

test('pull flags invalid legacy builds without blocking access to valid bodies', async () => {
  const valid = FULL_BUILD('合规')
  const invalid = valid.replace('推荐人：甲', '推荐人：甲 | example.com')
  const h = harness({ docs: [
    { _id: 'builds/s29-test/good', md: valid, hash: digest(valid) },
    { _id: 'builds/s29-test/bad', md: invalid, hash: digest(invalid) },
  ] })
  const pull = await h.request({ a: 'pull', k: 'isolated-quality-token' })
  const good = pull.docs.find((d) => d.md === valid)
  const bad = pull.docs.find((d) => d.md === invalid)
  assert.equal(good.buildErrors, undefined)
  assert.match(bad.buildErrors.join('、'), /推荐人链接/)
  assert.equal(bad.landedVersion, '')
})

test('saving a submission cannot cross approval, withdrawal or the creation of its live document', async () => {
  const season = 's29-test', slug = 'stale', id = `builds/${season}/${slug}`
  const original = FULL_BUILD('投稿')
  const row = { _id: 's', season, slug, md: original, ok: 0 }
  const save = { a: 'ssave', id: 's', md: FULL_BUILD('修改'), baseHash: digest(original) }
  for (const ok of [0, 1]) {
    const h = harness({ subs: [{ ...row, ok }] })
    assert.equal((await h.request({ ...save, baseOk: 1 - ok })).error, 'conflict')
    assert.equal(h.store.subs.get('s').md, original)
  }
  const approving = harness({ subs: [row] }, {
    get({ name, store }) { if (name === 'subs') store.subs.get('s').ok = 1 },
  })
  assert.equal((await approving.request({ a: 'ssave', id: 's', md: '# 半稿' })).error, 'conflict')
  assert.equal(approving.store.subs.get('s').md, original)
  const landing = harness({ subs: [{ ...row, ok: 1 }] }, {
    get({ name, store }) { if (name === 'docs') store.docs.set(id, { _id: id, md: original, hash: digest(original) }) },
  })
  assert.equal((await landing.request(save)).error, 'conflict')
  assert.equal(landing.store.subs.get('s').md, original)
  const editing = harness({ subs: [row] }, {
    get({ name, tx, store }) { if (name === 'subs' && !tx) store.subs.get('s').md = save.md },
  })
  assert.equal((await editing.request({ a: 'smark', id: 's', ok: 1 })).error, 'conflict')
  assert.equal(editing.store.subs.get('s').ok, 0)
  assert.equal(editing.store.subs.get('s').md, save.md)
})

test('both verdicts withdraw back to pending, an approval only before it lands', async () => {
  const h = harness()
  h.store.subs.set('sub', submission(h, 'sub', { ok: 1 }))
  assert.equal((await h.request({ a: 'smark', id: 'sub', ok: 0 })).ok, 1)
  assert.equal(h.store.subs.get('sub').ok, 0)
  assert.equal(h.store.subs.get('sub').md, md)
  assert.equal(h.store.subs.get('sub').slug, 'a-hunter')

  const back = harness()
  back.store.subs.set('sub', submission(back, 'sub', { ok: -1 }))
  assert.equal((await back.request({ a: 'smark', id: 'sub', ok: 0 })).ok, 1)
  assert.equal(back.store.subs.get('sub').ok, 0)
  assert.equal(back.store.subs.get('sub').md, md)
  assert.equal(back.store.subs.get('sub').key, back.fingerprint(md))
  assert.equal(back.store.subs.get('sub').slug, 'a-hunter')

  const live = harness({ docs: [{ _id: 'builds/s29-测试/a-hunter', md, hash: digest(md) }] })
  live.store.subs.set('sub', submission(live, 'sub', { ok: 1 }))
  const landed = live.snapshot()
  assert.equal((await live.request({ a: 'smark', id: 'sub', ok: 0 })).error, '已上站，请移至待下线')
  assert.equal((await live.request({ a: 'smark', id: 'sub', ok: -1 })).error, '已上站，请移至待下线')
  assert.deepEqual(live.snapshot(), landed)

  const update = harness({ docs: [{ _id: 'builds/s29-测试/a-hunter', md, hash: digest(md) }] })
  update.store.subs.set('sub', submission(update, 'sub', { ok: -1, updates: 1 }))
  assert.equal((await update.request({ a: 'smark', id: 'sub', ok: 0 })).ok, 1)
  assert.equal(update.store.subs.get('sub').ok, 0)

  const race = harness()
  race.store.subs.set('sub', submission(race, 'sub', { ok: -1 }))
  race.store.subs.set('again', submission(race, 'again'))
  const queued = race.snapshot()
  assert.equal((await race.request({ a: 'smark', id: 'sub', ok: 0 })).error, '已有新的待审投稿')
  assert.deepEqual(race.snapshot(), queued)

  const undoDrop = harness()
  undoDrop.store.subs.set('sub', submission(undoDrop, 'sub', { drop: 1, ok: 1 }))
  assert.equal((await undoDrop.request({ a: 'smark', id: 'sub', ok: 0 })).ok, 1)
  assert.equal(undoDrop.store.subs.has('sub'), false, '撤销下线应直接删除 drop 记录，不留僵尸在驳回档')

  for (const fields of [{ drop: 1, ok: -1 }, { ok: 0 }]) {
    const g = harness()
    g.store.subs.set('sub', submission(g, 'sub', fields))
    const was = g.snapshot()
    assert.equal((await g.request({ a: 'smark', id: 'sub', ok: 0 })).error,
      fields.drop ? 'bad sub type' : 'already pending')
    assert.deepEqual(g.snapshot(), was)
  }
})

const approvals = (h, ...ids) => jobs(ids.map((id) => h.store.edits.get(id)))

test('emark never decides an unseen same-ID revision, even with the same timestamp', async () => {
  const h = harness(reviewSeed('旧文', []))
  const change = { a: 'chg', doc: 'docs/example', blk: 0, before: '旧文' }
  const { id } = await h.request({ ...change, after: '甲稿' })
  const view = { a: 'pend', doc: change.doc, judge: 1, md: 1 }
  const [seen] = (await h.request(view)).pend
  assert.equal(seen.after, '甲稿')
  assert.equal((await h.request({ ...change, after: '乙稿' })).id, id)
  h.store.edits.get(id).at = seen.at
  const before = h.snapshot()
  for (const ok of [1, -1]) {
    const result = await h.request({ a: 'emark', jobs: [{ id, ok, version: seen.version }] })
    assert.equal(result.error, 'conflict')
    assert.deepEqual(h.snapshot(), before)
  }
  const [current] = (await h.request(view)).pend
  assert.equal(current.after, '乙稿')
  assert.equal((await h.request({ a: 'emark', jobs: [{ id, ok: 1, version: current.version }] })).ok, 1)
  assert.equal(h.store.docs.get(change.doc).md, '乙稿')
})

test('a stale cross-page rejection from boot rolls back the chosen legacy candidate', async () => {
  const chosen = recEdit('chosen', TIER, 'T1', 'T0')
  const other = recEdit('other', TIER, 'T1', 'T2', { doc: 'keys/legendary-special' })
  const h = recHarness({ [TIER]: 'T1' }, [chosen, other])
  const batch = (await h.request({ a: 'boot', lite: 1 })).edits.map((e) => ({
    id: e._id, ok: e._id === chosen._id ? 1 : -1, version: e.version,
  }))
  h.store.edits.get(other._id).after = 'T3'
  const before = h.snapshot()
  assert.equal((await h.request({ a: 'emark', jobs: batch })).error, 'conflict')
  assert.deepEqual(h.snapshot(), before)
  const [fresh] = (await h.request({ a: 'pend', doc: other.doc, judge: 1 })).pend
  batch.find((j) => j.id === other._id).version = fresh.version
  assert.equal((await h.request({ a: 'emark', jobs: batch })).ok, 1)
  assert.equal(JSON.parse(h.store.recs.get(REC).json)[TIER], 'T0')
  assert.equal(h.store.edits.get(other._id).ok, -1)
})

test('one batch preserves two changes and writes final document once', async () => {
  const rows = [edit('a', 0, '甲', '甲新'), edit('b', 1, '乙', '乙新')]
  const h = harness(reviewSeed('甲\n乙', rows))
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows) })).ok, 1)
  assert.equal(h.store.docs.get('docs/example').md, '甲新\n乙新')
  assert.equal(h.store.docs.get('docs/example').hash, digest('甲新\n乙新'))
  assert.equal(h.store.docs.get('docs/example').by, 'b')
  assert.deepEqual([...h.store.edits.values()].map((e) => e.ok), [1, 1])
  assert.equal(h.calls.filter((c) => c.op === 'update' && c.name === 'docs').length, 1)
})

test('snapshot locations survive front insertion and later duplicate text', async () => {
  const rows = [edit('back', 3, '重复', '正确'), edit('front', 0, '头', '头\n新增')]
  const h = harness(reviewSeed('头\n重复\n中\n重复', rows))
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows) })).ok, 1)
  assert.equal(h.store.docs.get('docs/example').md, '头\n新增\n重复\n中\n正确')
  assert.equal(h.store.docs.get('docs/example').by, 'front', 'author follows request, not patch position')
})

test('same table row applies right-to-left and normalizes legacy newlines', async () => {
  const rows = [edit('a', 0, '甲', '甲长\n换行', { cell: 0 }), edit('b', 0, '{buff|乙}', '乙新', { cell: 1 })]
  const h = harness(reviewSeed('| 甲 | {buff|乙} | 邻格 |', rows))
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows) })).ok, 1)
  assert.equal(h.store.docs.get('docs/example').md, '| 甲长\\\\换行 | 乙新 | 邻格 |')
})

test('line breaks normalize across prose docs, record cells, and editor helpers', async () => {
  const MECH = 'mechanics/item:999767358'
  const h = recHarness({ [TIER]: '重建\\\\{perk|嫉妒军械库}' }, [],
    { docs: [{ _id: 'docs/example', md: '# 标题\n\n旧段', hash: digest('# 标题\n\n旧段') }] })
  h.store.recs.set(MECH, recRow(h, { details: '第一段' }, { _id: MECH }))
  const r1 = await h.request({
    a: 'chg', doc: 'keys/legendary-special', rec: REC, path: TIER,
    before: '重建\\\\{perk|嫉妒军械库}', after: '重建\\\\{perk|嫉妒军械库}\n{perk|金中藏弹}'
  })
  assert.equal(r1.ok, 1)
  assert.equal(h.store.edits.get(r1.id).after, '重建\\\\{perk|嫉妒军械库}\\\\{perk|金中藏弹}')
  const r2 = await h.request({
    a: 'chg', doc: 'keys/exotic-weapon', rec: MECH, path: 'details',
    before: '第一段', after: '第一段\n\n第二段'
  })
  assert.equal(r2.ok, 1)
  assert.equal(h.store.edits.get(r2.id).after, '第一段\n\n第二段')
  const r3 = await h.request({
    a: 'chg', doc: 'docs/example', blk: 2, cell: -1,
    before: '旧段', after: '一段\n\\\\\n二段\\\\三行'
  })
  assert.equal(r3.ok, 1)
  assert.equal(h.store.edits.get(r3.id).after, '一段\n\n二段\n三行')
})

test('all documents and edit states roll back on any invalid member', async () => {
  const first = edit('a', 0, '甲', '甲新')
  for (const second of [edit('b', 1, '不存在', '乙新'), edit('b', 1, '乙', '乙新', { ok: 1 })]) {
    await rejectedBatch(reviewSeed('甲\n乙', [first, second]), { jobs: jobs([first, second]) })
  }
  await rejectedBatch(reviewSeed('甲', [first]), { jobs: jobs([first, { ...first, _id: 'missing' }]) }, 'no edit')
  await rejectedBatch({ edits: [first] }, { jobs: jobs([first]) }, 'no doc')
})

test('overlapping blocks and block/cell mixtures reject the entire batch', async () => {
  for (const [text, rows] of [
    ['甲\n乙', [edit('a', 0, '甲\n乙', '合并'), edit('b', 1, '乙', '替换')]],
    ['| 甲 | 乙 |', [edit('a', 0, '| 甲 | 乙 |', '| 新 | 行 |'), edit('b', 0, '乙', '替换', { cell: 1 })]],
    ['| 甲 | 乙 |', [edit('a', 0, '甲', '一', { cell: 0 }), edit('b', 0, '甲', '二', { cell: 0 })]]
  ]) await rejectedBatch(reviewSeed(text, rows), { jobs: jobs(rows) })
})

test('failed document/edit writes and get codes abort the whole transaction', async () => {
  const rows = [edit('a', 0, '甲', '甲新'), edit('b', 1, '乙', '乙新')]
  for (const name of ['docs', 'edits']) {
    for (const response of [{ code: 'WRITE_FAILED', message: 'injected write failure' }, { updated: 0 }]) {
      await rejectedBatch(reviewSeed('甲\n乙', rows), { jobs: jobs(rows) },
        response.code ? 'injected write failure' : 'conflict', {
          update: (r) => r.name === name && (name === 'docs' || r.id === 'b') ? response : undefined
        })
    }
    await rejectedBatch(reviewSeed('甲\n乙', rows), { jobs: jobs(rows) }, 'injected read failure', {
      get: (r) => r.name === name ? { code: 'READ_FAILED', message: 'injected read failure' } : undefined
    })
  }
})

test('SDK conflict code is translated; unknown commit failures stay unknown', async () => {
  const rows = [edit('a', 0, '甲', '甲新')]
  await rejectedBatch(reviewSeed('甲', rows), { jobs: jobs(rows) }, 'conflict', {
    update: () => ({ code: 'DATABASE_TRANSACTION_CONFLICT', message: 'SDK conflict' })
  })
  await rejectedBatch(reviewSeed('甲', rows), { jobs: jobs(rows) }, 'commit outcome unknown', {
    commit() { throw Object.assign(new Error('commit outcome unknown'), { code: 'NETWORK_ERROR' }) }
  })
})

test('choose-one failure never rejects the alternative; rejection needs no doc', async () => {
  const rows = [edit('a', 0, '旧', '一'), edit('b', 0, '旧', '二')]
  await rejectedBatch(reviewSeed('新', rows), { jobs: [...jobs([rows[0]]), ...jobs([rows[1]], -1)] })
  const h = harness({ edits: rows })
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows, -1) })).ok, 1)
  assert.deepEqual([...h.store.edits.values()].map((e) => e.ok), [-1, -1])
  assert.equal(h.calls.some((c) => c.name === 'docs'), false)
})

test('batch input rejects legacy, empty, duplicate and non-strict jobs', async () => {
  const row = edit('a', 0, '甲', '甲新')
  const [valid] = jobs([row])
  for (const body of [{ id: 'a', ok: 1 }, { jobs: [] }, { jobs: {} }, { jobs: [null] },
    { jobs: [valid, { ...valid, ok: -1 }] },
    ...[{ id: '' }, { id: ' ' }, { id: 1 }, { ok: '1' }, { ok: 0 }, { ok: true },
      { version: undefined }, { version: undefined, ok: -1 }, { version: '' }, { version: 1 },
    ].map((patch) => ({ jobs: [{ ...valid, ...patch }] }))]) {
    await rejectedBatch(reviewSeed('甲', [row]), body, 'bad jobs')
  }
  const h = harness(reviewSeed('甲', [row]))
  assert.equal((await h.request({ a: 'emark', jobs: jobs([row]) }, false)).error, 'forbidden')
  assert.equal(h.calls.length, 0)
})

test('operation limits reject before writes and permit the exact boundary', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => edit('e' + i, i, '行' + i, '新' + i))
  const seed = reviewSeed(rows.map((e) => e.before).join('\n'), rows)
  const tooMany = await rejectedBatch(seed, { jobs: jobs(rows) }, 'batch too large')
  assert.equal(tooMany.calls.length, 0)
  const tooManyOps = await rejectedBatch(seed, { jobs: jobs(rows.slice(0, 49)) }, 'batch too large')
  assert.equal(tooManyOps.calls.some((c) => c.name === 'docs'), false)
  const h = harness(seed)
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows.slice(0, 48)) })).ok, 1)
  assert.equal(h.store.docs.get('docs/example').md, rows.map((e, i) => i < 48 ? e.after : e.before).join('\n'))
  const separate = rows.slice(0, 25).map((e, i) => ({ ...e, doc: 'docs/' + i, blk: 0 }))
  await rejectedBatch({ edits: separate, docs: separate.map((e) => ({ _id: e.doc, md: e.before })) },
    { jobs: jobs(separate) }, 'batch too large')
})

test('concurrent approvals cannot both succeed while losing one change', async () => {
  const rows = [edit('a', 0, '甲', '甲新'), edit('b', 1, '乙', '乙新')]
  let arrived = 0
  let release
  const barrier = new Promise((resolve) => { release = resolve })
  const h = harness(reviewSeed('甲\n乙', rows), { async get({ name }) {
    if (name !== 'docs') return
    if (++arrived === 2) release()
    await barrier
  } })
  let timer
  const results = await Promise.race([
    Promise.all(rows.map((e) => h.request({ a: 'emark', jobs: jobs([e]) }))),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('concurrency barrier not reached')), 2000) })
  ]).finally(() => clearTimeout(timer))
  assert.equal(results.filter((r) => r.ok === 1).length, 1)
  assert.equal(results.filter((r) => r.error === 'conflict').length, 1)
  const accepted = rows.find((e) => h.store.edits.get(e._id).ok === 1)
  const pending = rows.find((e) => h.store.edits.get(e._id).ok === 0)
  assert.equal(h.store.docs.get('docs/example').md, accepted._id === 'a' ? '甲新\n乙' : '甲\n乙新')
  assert.equal(h.store.edits.get(pending._id).after, pending.after)
  assert.equal(h.calls.filter((c) => c.op === 'begin').length, 2, 'no automatic retries')
})

test('cross-document write failure rolls back earlier staged documents', async () => {
  const rows = [edit('a', 0, '甲', '甲新'), edit('b', 0, '乙', '乙新', { doc: 'docs/second' })]
  const seed = reviewSeed('甲', rows)
  seed.docs.push({ _id: 'docs/second', md: '乙', hash: digest('乙') })
  await rejectedBatch(seed, { jobs: jobs(rows) }, 'second document failed', {
    update: ({ name, id }) => name === 'docs' && id === 'docs/second'
      ? { code: 'WRITE_FAILED', message: 'second document failed' } : undefined
  })
  const h = harness(seed)
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows) })).ok, 1)
  assert.equal(h.store.docs.get('docs/example').md, '甲新')
  assert.equal(h.store.docs.get('docs/second').md, '乙新')
  assert.deepEqual([...h.store.edits.values()].map((e) => e.ok), [1, 1])
})

test('choosing a candidate accepts it and rejects its alternative atomically', async () => {
  const rows = [edit('a', 0, '甲', '选中'), edit('b', 0, '甲', '备选')]
  const h = harness(reviewSeed('甲', rows))
  assert.equal((await h.request({ a: 'emark', jobs: [...jobs([rows[0]]), ...jobs([rows[1]], -1)] })).ok, 1)
  assert.equal(h.store.docs.get('docs/example').md, '选中')
  assert.deepEqual([...h.store.edits.values()].map((e) => e.ok), [1, -1])
  assert.equal(h.calls.filter((c) => c.op === 'commit').length, 1)
})

test('49 rejections fit the transaction boundary without reading documents', async () => {
  const rows = Array.from({ length: 49 }, (_, i) => edit('e' + i, i, '旧', '新'))
  const h = harness({ edits: rows })
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows, -1) })).ok, 1)
  assert.deepEqual([...h.store.edits.values()].map((e) => e.ok), Array(49).fill(-1))
  assert.equal(h.calls.some((c) => c.name === 'docs'), false)
})

const REC = 'reviews/lgpig/item:999767358'
const TIER = 'tier'
const WHY = 'tier_reason'
function recRow(h, flat, extra = {}) {
  const json = h.canon(flat)
  return { _id: REC, json, hash: digest(json), landed: digest(json), by: '本机', ...extra }
}
function recEdit(id, path, before, after, extra = {}) {
  return { _id: id, doc: 'keys/legendary-heavy', rec: REC, path, kind: 'rec', before, after, ok: 0, by: id, ...extra }
}
function recHarness(flat, edits = [], extra = {}) {
  const h = harness()
  h.store.recs.set(REC, recRow(h, flat))
  for (const e of edits) h.store.edits.set(e._id, copy(e))
  for (const d of extra.docs || []) h.store.docs.set(d._id, copy(d))
  return h
}

test('the cloud canon of a flat record matches what sync.py writes', () => {
  const h = harness()
  const flat = { 'i18n/zh-CN/效果': '伤害 +10%\n第二行 "引号" \\ 反斜杠\t制表', 'enhanced/0/realgame_details': '强化' }
  assert.equal(h.canon(flat),
    '{"enhanced/0/realgame_details":"强化","i18n/zh-CN/效果":"伤害 +10%\\n第二行 \\"引号\\" \\\\ 反斜杠\\t制表"}')
})

test('a record change is queued by record and path, and refused once the text moved on', async () => {
  const h = recHarness({ [TIER]: 'T1.5' })
  const body = { a: 'chg', doc: 'keys/legendary-heavy', rec: REC, path: TIER, before: 'T1.5', after: 'T1', label: '灾变 · 评级' }
  const r = await h.request(body)
  assert.equal(r.ok, 1)
  const e = h.store.edits.get(r.id)
  assert.equal(e.kind, 'rec')
  assert.equal(e.rec, REC)
  assert.equal(e.path, TIER)
  const again = await h.request({ ...body, doc: 'keys/legendary-special', after: 'T0.5' })
  assert.equal(again.id, r.id)
  assert.equal(h.store.edits.size, 1)
  assert.equal(h.store.edits.get(r.id).after, 'T0.5')
  assert.equal((await h.request({ ...body, before: 'T2' })).error, 'stale')
  assert.equal((await h.request({ ...body, path: 'name' })).error, 'bad path')
  assert.equal((await h.request({ ...body, rec: 'inventory-items/999767358' })).error, 'bad rec')
  assert.equal((await h.request({ ...body, rec: 'reviews/lgpig/999767358' })).error, 'bad rec')
  assert.equal((await h.request({ ...body, doc: 'docs/boss-hp' })).error, 'bad doc')
})

test('a bare pipe is judged by the field, not by the page it was sent from', async () => {
  const h = recHarness({ [WHY]: '旧', [TIER]: '伤害 2.8% | 5.6%' })
  const body = { a: 'chg', doc: 'keys/shopping-other', rec: REC, before: '旧', after: '甲 | 乙' }
  assert.match((await h.request({ ...body, path: WHY })).error, /竖线/)
  assert.equal((await h.request({ ...body, path: WHY, after: '{buff|甲|乙}' })).ok, 1, '标记里的竖线不是分隔符')
  assert.equal((await h.request({ ...body, path: TIER, before: '伤害 2.8% | 5.6%', after: '伤害 3% | 6%' })).ok, 1)
  const queued = [recEdit('old', WHY, '旧', '甲 | 乙')]
  await rejectedBatch({ recs: [recRow(h, { [WHY]: '旧' })], edits: queued }, { jobs: jobs(queued) },
    '表格格里不能写竖线，它是分隔符；要写就用全角｜')
})

test('only schema-whitelisted fields may be created on records and clearing optional fields deletes the key', async () => {
  const h = recHarness({ [TIER]: 'T1', notes: '旧备注' })
  const add = { a: 'chg', doc: 'keys/legendary-heavy', before: '', after: '新写的说明' }
  for (const [rec, path] of [
    ['mechanics/item:999767358', 'details'],
    ['reviews/lgpig/item:999767358', 'reason_1'],
    ['reviews/aegis/item:999767358', 'tier'],
    ['mechanics/set:222121557', 'source'],
  ]) {
    assert.equal((await h.request({ ...add, rec, path })).ok, 1, `${rec} ${path}`)
  }
  for (const [rec, path] of [
    ['mechanics/item:999767358', 'database_details'],
    ['mechanics/item:999767358', 'name'],
    ['reviews/lgpig/item:999767358', 'unknown_field'],
    ['reviews/aegis/item:999767358', 'notes'],
  ]) {
    assert.equal((await h.request({ ...add, rec, path })).error, 'bad path', `${rec} ${path}`)
  }
  const clr = await h.request({ a: 'chg', doc: 'keys/legendary-heavy', rec: REC, path: 'notes', before: '旧备注', after: '' })
  assert.equal(clr.ok, 1)
  assert.equal((await h.request({ a: 'emark', jobs: approvals(h, clr.id) })).ok, 1)
  const afterFlat = JSON.parse(h.store.recs.get(REC).json)
  assert.equal('notes' in afterFlat, false, '清空可选字段后必须 delete flat[path]，不得写入空串')
})

test('approving record changes patches the one field and rehashes, atomically with documents', async () => {
  const rows = [recEdit('a', TIER, 'T1.5', 'T1'), recEdit('b', WHY, '顶级 perk 池', '顶级 perk 池，多人场景更适合'),
                edit('c', 0, '甲', '甲新')]
  const h = recHarness({ [TIER]: 'T1.5', [WHY]: '顶级 perk 池' }, rows,
    { docs: [{ _id: 'docs/example', md: '甲', hash: digest('甲') }] })
  assert.equal((await h.request({ a: 'emark', jobs: jobs(rows) })).ok, 1)
  const got = h.store.recs.get(REC)
  const flat = JSON.parse(got.json)
  assert.equal(flat[TIER], 'T1')
  assert.equal(flat[WHY], '顶级 perk 池，多人场景更适合')
  assert.equal(got.json, h.canon(flat))
  assert.equal(got.hash, digest(got.json))
  assert.equal(got.landed, digest(h.canon({ [TIER]: 'T1.5', [WHY]: '顶级 perk 池' })), 'landed 只归 sync.py 写')
  assert.equal(h.store.docs.get('docs/example').md, '甲新')
  assert.equal(h.calls.filter((c) => c.op === 'update' && c.name === 'recs').length, 1)
})

test('a record change whose text moved on, or two changes to one field, reject the whole batch', async () => {
  const flat = { [TIER]: 'T1' }
  const stale = [recEdit('a', TIER, 'T1.5', 'T0'), edit('c', 0, '甲', '甲新')]
  const seed = (rows) => ({ recs: [{ _id: REC, json: JSON.stringify(flat), hash: 'x' }],
                            docs: [{ _id: 'docs/example', md: '甲', hash: digest('甲') }], edits: rows })
  await rejectedBatch(seed(stale), { jobs: jobs(stale) })
  const twice = [recEdit('a', TIER, 'T1', 'T0'), recEdit('b', TIER, 'T1', 'T2')]
  await rejectedBatch(seed(twice), { jobs: jobs(twice) })
  const gone = [recEdit('a', TIER, 'T1', 'T0')]
  await rejectedBatch({ edits: gone }, { jobs: jobs(gone) }, 'no rec')
})

test('a record page gets its pending changes from every page and only the records that moved', async () => {
  const other = 'reviews/lgpig/item:1'
  const rows = [recEdit('here', TIER, 'T1', 'T0'),
                recEdit('there', WHY, '旧', '新', { doc: 'keys/legendary-special' }),
                { ...recEdit('elsewhere', TIER, 'T1', 'T2'), rec: 'reviews/lgpig/item:2' }]
  const h = recHarness({ [TIER]: 'T1', [WHY]: '旧' }, rows)
  h.store.recs.set(other, recRow(h, { [TIER]: 'T3' }, { _id: other }))
  const r = await h.request({ a: 'pend', doc: 'keys/legendary-heavy',
    recs: { [REC]: 'hash-at-build', [other]: h.store.recs.get(other).hash } })
  assert.deepEqual(r.pend.map((e) => e._id).sort(), ['here', 'there'])
  assert.deepEqual(Object.keys(r.recs), [REC], '库里没变的那条不带回')
  assert.equal(r.recs[REC].json, h.store.recs.get(REC).json)
})

test('the review console learns which record changes went stale', async () => {
  const rows = [recEdit('fresh', TIER, 'T1', 'T0'), recEdit('old', WHY, '更早的文字', '新')]
  const h = recHarness({ [TIER]: 'T1', [WHY]: '现在的文字' }, rows,
    { docs: [{ _id: 'keys/legendary-heavy', md: '# 页', hash: digest('# 页') }] })
  const r = await h.request({ a: 'pend', doc: 'keys/legendary-heavy', judge: 1 })
  assert.deepEqual(Object.fromEntries(r.pend.map((e) => [e._id, e.stale])), { fresh: false, old: true })
})

test('sync pushes records in validated batches and pages through them in a stable order', async () => {
  const KEY = 'isolated-quality-token'
  const h = harness()
  const good = h.canon({ [TIER]: 'T1' })
  const gz = (rows) => zlib.gzipSync(Buffer.from(JSON.stringify(rows))).toString('base64')
  const siteRec = 'mechanics/site:mod-ammo-gen'
  assert.equal((await h.request({ a: 'rpush', k: KEY, gz: gz([[REC, good], [siteRec, h.canon({ details: '甲' })]]) })).ok, 1)
  assert.equal(h.store.recs.get(REC).landed, digest(good))
  for (const bad of [[REC, JSON.stringify({ [TIER]: 'T1' }, null, 1)], [REC, h.canon({ name: '甲' })], ['docs/x', good]]) {
    const before = h.snapshot()
    assert.equal((await h.request({ a: 'rpush', k: KEY, gz: gz([['reviews/lgpig/item:3', good], bad]) })).error, 'bad rec')
    assert.deepEqual(h.snapshot(), before)
  }
  const page = await h.request({ a: 'rpull', k: KEY, skip: 0 })
  assert.deepEqual(page.recs.map((r) => r._id), [siteRec, REC])
  assert.equal(page.more, 0)
  const minted = h.canon({ details: '甲' })
  const heads = await h.request({ a: 'rpull', k: KEY, skip: 0, heads: 1 })
  assert.equal(heads.more, 0)
  assert.deepEqual(heads.recs.map((r) => r._id), [siteRec, REC])
  const bodies = { [REC]: good, [siteRec]: minted }
  for (const row of heads.recs) {
    assert.equal('json' in row, false)
    assert.equal(row.hash, digest(bodies[row._id]))
    assert.equal(row.landed, digest(bodies[row._id]))
  }

  assert.equal((await h.request({ a: 'rlanded', k: KEY, items: [['reviews/lgpig/item:404', digest('x')]] })).error, 'no rec')
  assert.equal((await h.request({ a: 'rdrop', k: KEY, items: [[REC, digest(good)]] })).ok, 1)
  assert.equal(h.store.recs.has(REC), false)
})

const tableDoc = '# 标题\n\n## 一节\n\n| 名称 | 说明 |\n|---|---|\n| 甲 | 旧文 |\n\n正文一段\n'
function cellSeed() {
  return { docs: [{ _id: 'docs/example', md: tableDoc, hash: digest(tableDoc), by: 'original' }] }
}
async function change(after, before = '旧文', blk = 6, cell = 1) {
  const h = harness(cellSeed())
  const result = await h.request({ a: 'chg', doc: 'docs/example', before, after, blk, cell })
  return { h, result, queued: [...h.store.edits.values()] }
}

test('section replacements preserve Markdown level and structure at submission and approval', async () => {
  const doc = 'docs/seasons'
  const before = '## 第 1 年 · 猩红战争'
  const source = fs.readFileSync(path.join(root, 'references', doc + '.md'), 'utf8')
  const blk = source.split('\n').indexOf(before)
  assert.ok(blk > 0)
  const docs = [{ _id: doc, md: source, hash: digest(source) }]
  const h = harness({ docs })
  const invalid = ['猩红战争', '### 猩红战争', '##\t猩红战争', '##  ', '## 第 1 年 · ',
    '## 改名\n新行', '## 改名\\\\正文', '## 改名\r正文']
  const batch = await h.request({ a: 'chg_batch', items: invalid.map((after) => ({ doc, blk, before, after })) })
  assert.deepEqual(batch.results.map((r) => r.error), invalid.map(() => 'bad heading'))
  const block = { blk: blk - 1, before: '\n' + before, after: '\n改成正文' }
  assert.equal((await h.request({ a: 'chg', doc, ...block })).error, 'bad heading')
  assert.equal(h.store.edits.size, 0)

  for (const [line, text] of [[blk, before], [blk - 1, '\n' + before + '\n']]) {
    const deletion = edit('delete', line, text, '', { doc, op: 'delete' })
    const queued = await h.request({ a: 'chg', doc, op: 'delete', blk: line, before: text, after: '' })
    assert.match(queued.error, /bad heading/)
    assert.equal(h.store.edits.size, 0)
    await rejectedBatch({ docs, edits: [deletion] }, { jobs: jobs([deletion]) }, 'bad heading')
  }
  const legacy = edit('old', blk, before, '### 改层级', { doc })
  await rejectedBatch({ docs, edits: [legacy] }, { jobs: jobs([legacy]) }, 'bad heading')
  const after = '## 第 1 年 · 猩红战争（修订）'
  const change = await h.request({ a: 'chg', doc, blk, before, after })
  assert.equal(change.ok, 1)
  assert.equal((await h.request({ a: 'emark', jobs: approvals(h, change.id) })).ok, 1)
  assert.equal(h.store.docs.get(doc).md, source.replace(before, after))
})

test('a table cell change carries its row, and the queue reads the row as it is now', async () => {
  const md = '# 标题\n\n| 副本 | 首领 | 生命值 |\n|---|---|---|\n| 甲本 | 首领一 | 100 |\n|  | 首领二 | 200 |\n\n正文一段\n'
  const h = harness({ docs: [{ _id: 'docs/example', md, hash: digest(md), by: 'o' }] })
  assert.equal((await h.request({ a: 'chg', doc: 'docs/example', before: '200', after: '250', blk: 5, cell: 2 })).ok, 1)
  assert.equal((await h.request({ a: 'chg', doc: 'docs/example', before: '正文一段', after: '正文两段', blk: 7, cell: -1 })).ok, 1)
  const [cellEdit, blockEdit] = [...h.store.edits.values()]
  assert.deepEqual(cellEdit.ctx, { head: ['副本', '首领', '生命值'], cells: ['', '首领二', '200'], id: ['甲本', '首领二'] })
  assert.equal(blockEdit.ctx, undefined, '整块改动不在表格里，没有行的上下文')

  h.store.docs.get('docs/example').md = md.replace('首领二', '首领二改')
  const fresh = (await h.request({ a: 'pend', doc: 'docs/example', judge: 1 })).pend.find((e) => e.cell === 2)
  assert.equal(fresh.stale, false)
  assert.deepEqual(fresh.ctx.id, ['甲本', '首领二改'], '同一行别的格改过之后，审的人看到的是此刻的整行')

  h.store.docs.get('docs/example').md = md.replace('| 200 |', '| 210 |')
  const stale = (await h.request({ a: 'pend', doc: 'docs/example', judge: 1 })).pend.find((e) => e.cell === 2)
  assert.equal(stale.stale, true)
  assert.deepEqual(stale.ctx.id, ['甲本', '首领二'], '定位不到时沿用提交时记下的那一行')
})

test('a bare pipe in a table cell is refused before it reaches the queue', async () => {
  const { result, queued } = await change('新|文')
  assert.equal(result.status, 400)
  assert.match(result.error, /竖线/)
  assert.deepEqual(queued, [])
})

test('a body the gateway hands over as base64 reads the same as plain JSON', async () => {
  // 访问计数那一发不带 content-type（text/plain 免掉跨域预检），网关对非 JSON 的正文
  // 可能按 base64 转交、带 isBase64Encoded。当成 JSON 直接解会解成空对象，动作丢失。
  const h = harness()
  const headers = { authorization: 'Bearer isolated-quality-token' }
  const text = JSON.stringify({ a: 'edits' })
  const plain = await h.main({ httpMethod: 'POST', body: text, headers })
  const coded = await h.main({ httpMethod: 'POST', body: Buffer.from(text).toString('base64'),
    isBase64Encoded: true, headers })
  assert.equal(plain.statusCode, 200)
  assert.equal(coded.statusCode, plain.statusCode)
  assert.deepEqual(JSON.parse(coded.body), JSON.parse(plain.body))
})

test('a tint marker keeps its own pipe and its own braces', async () => {
  const { result, queued } = await change('{el-arc|电弧}伤害')
  assert.equal(result.ok, 1)
  assert.deepEqual(queued.map((e) => e.after), ['{el-arc|电弧}伤害'])
})

test('a pipe after a closed marker is still a separator and is refused', async () => {
  const { result, queued } = await change('{el-arc|电弧}|尾巴')
  assert.equal(result.status, 400)
  assert.match(result.error, /竖线/)
  assert.deepEqual(queued, [])
})

test('unbalanced tint braces are refused in both directions', async () => {
  for (const after of ['{el-arc|电弧', '电弧}', '{a|{b|c}']) {
    const { result, queued } = await change(after)
    assert.equal(result.status, 400, after)
    assert.match(result.error, /花括号/)
    assert.deepEqual(queued, [], after)
  }
})

test('a bare brace does not hide a pipe from the splitter', async () => {
  for (const after of ['见 { 注 | 旁 }', '{注}']) {
    const { result, queued } = await change(after)
    assert.equal(result.status, 400, after)
    assert.deepEqual(queued, [], after)
  }
})

test('replacing a whole row keeps the pipes that make it a row', async () => {
  const { result, queued } = await change('| 乙 | 新文 |', '| 甲 | 旧文 |', 6, -1)
  assert.equal(result.ok, 1)
  assert.deepEqual(queued.map((e) => e.after), ['| 乙 | 新文 |'])
})

test('outside a table row a pipe is ordinary text', async () => {
  const { result, queued } = await change('正文|两段', '正文一段', 8, -1)
  assert.equal(result.ok, 1)
  assert.deepEqual(queued.map((e) => e.after), ['正文|两段'])
})

test('approving a record queued before the guard existed still refuses it', async () => {
  const seed = cellSeed()
  seed.edits = [edit('e1', 6, '旧文', '新|文', { cell: 1 })]
  const h = harness(seed)
  const result = await h.request({ a: 'emark', jobs: jobs(seed.edits) })
  assert.equal(result.status, 400)
  assert.match(result.error, /竖线/)
  assert.equal(h.store.docs.get('docs/example').md, tableDoc)
  assert.equal(h.store.edits.get('e1').ok, 0)
})


test('every action that needs credentials refuses a request that carries none', async () => {
  const h = harness()
  for (const [action, need] of Object.entries(h.level)) {
    const r = await h.request({ a: action }, false)
    if (need === null) {
      assert.notEqual(r.error, 'forbidden', `${action} 是公开动作，不该要令牌`)
      continue
    }
    assert.equal(r.status, 400, `${action} 无凭据时该被拒`)
    assert.match(String(r.error), /forbidden|bad token/, `${action} 无凭据时放行了：${r.error}`)
  }
})

test('the permission table covers exactly the actions the router dispatches', () => {
  const source = fs.readFileSync(path.join(root, 'functions/api/index.js'), 'utf8')
  const dispatched = new Set([...source.matchAll(/if \(a === '([^']+)'\)/g)].map((m) => m[1]))
  const declared = new Set(Object.keys(harness().level))
  assert.deepEqual([...dispatched].filter((a) => !declared.has(a)), [], '这些 action 没在 LEVEL 里写门槛')
  assert.deepEqual([...declared].filter((a) => !dispatched.has(a)), [], 'LEVEL 里这些 action 已经没有分支了')
})

test('a signed-in editor below the bar is told it is a permission problem, not a bad token', async () => {
  const h = harness()
  h.signIn('lv1', 1)
  assert.equal((await h.as('lv1', { a: 'edits' })).error, undefined, 'lv 1 该进得了 edits')
  assert.equal((await h.as('lv1', { a: 'emark', jobs: [] })).error, 'no permission', 'lv 1 不该进得了 emark')
  assert.equal((await h.as('lv1', { a: 'eds', op: 'set', uid: 'x', lv: 1 })).error, 'no permission', 'lv 1 不该改得了编辑者')
  h.signIn('lv3', 3)
  assert.equal((await h.as('lv3', { a: 'eds', op: 'list' })).error, 'no permission', 'lv 3 不该看得到编辑者名单')
})

test('an editor cannot mint someone at or above their own level', async () => {
  const h = harness({
    editors: [{ _id: 'u4', name: '老四', lv: 4 }, { _id: 'u3', name: '老三', lv: 3 }]
  }, {
    async fetch() {
      return { ok: true, status: 200, async json() { return { sub: 'u3' } } }
    }
  })
  h.signIn('lv4', 4, 'u4')
  h.signIn('lv3', 3, 'u3')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'set', uid: 'new', lv: 4 })).error, 'bad lv', '不许造出与自己同级的')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'set', uid: 'new', lv: 5 })).error, 'bad lv', '不许造出高于自己的')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'set', uid: 'u4', lv: 1 })).error, 'no permission', '不许动与自己同级的人')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'set', uid: 'new', name: '新人', lv: 3 })).error, undefined, 'lv 3 该造得出来')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'set', uid: 'u3', name: '老三', lv: 1 })).ok, 1)
  assert.equal((await h.as('lv3', { a: 'emark', jobs: [] })).error, 'no permission', '降为 lv 1 后旧令牌缓存立即失效')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'del', uid: 'u3' })).ok, 1)
  assert.equal((await h.as('lv3', { a: 'edits' })).error, 'no permission', '移除后旧令牌缓存立即失效')
})


test('every live build comes back with its body, past any single page', async () => {
  const many = 450
  const rows = []
  for (let i = 0; i < many; i++) {
    const n = String(i).padStart(4, '0')
    rows.push({ _id: `builds/s29-测试/b${n}-hunter`, md: `# 第${n}套\n`, hash: 'h', landed: 'h', at: '1' })
  }
  rows.push({ _id: 'docs/example', md: '# 资料\n正文', hash: 'h', landed: 'h', at: '1' })

  const h = harness({ docs: rows })
  h.signIn('reviewer', 2)
  const out = await h.as('reviewer', { a: 'boot' })

  const builds = out.docs.filter((d) => d._id.indexOf('builds/') === 0)
  assert.equal(builds.length, many, '配装记录本身一条都不该少')
  const empty = builds.filter((d) => !d.meta || !d.meta.name)
  assert.deepEqual(empty.map((d) => d._id), [], '这些配装的摘要没带回来')
  const wrong = builds.filter((d) => d.meta.name !== `第${d._id.slice(-11, -7)}套`)
  assert.deepEqual(wrong.map((d) => d._id), [], '翻页把配装摘要串行了')

  const doc = out.docs.find((d) => d._id === 'docs/example')
  assert.equal(Object.hasOwn(doc, 'md'), false, '资料页不该带 md，投影就是为它存在的')
})


test('the visitor count is read from the database once a minute per instance', async () => {
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
  const h = harness({ counters: [{ _id: 'stat', pv: 17092, d: { [day]: 1288 } }] })
  assert.deepEqual(await h.request({ a: 'stats' }, false), { status: 200, today: 1288, total: 17092 })
  assert.deepEqual(await h.request({ a: 'stats' }, false), { status: 200, today: 1288, total: 17092 })
  assert.equal(h.calls.filter((c) => c.op === 'get' && c.name === 'counters').length, 1,
    '一分钟内第二次读计数又打了数据库')
})


test('build like waits for the existing count before allowing a cancellation', async () => {
  const html = fs.readFileSync(path.join(site, 'builds/view/index.html'), 'utf8')
  assert.match(html, /<script src="\.\.\/view\.bundle\.js"[^>]*defer><\/script>/, 'generated build view page must reference view.bundle.js')
  const code = fs.readFileSync(path.join(site, 'builds/likes.js'), 'utf8')
  assert.ok(code.includes('querySelectorAll'))
  const id = 's29_00vivy2a-hunter'
  const storage = makeStorage({ ['lk' + id]: '1' })
  const number = { textContent: '' }
  const button = makeLikeButton(id, number)
  let click
  let finishLoad
  let finishWrite
  const requests = []
  const indexedDB = likeIndexedDB()
  const ctx = {
    window: { indexedDB, crypto: crypto.webcrypto, addEventListener() {} },
    indexedDB, crypto: crypto.webcrypto,
    document: {
      querySelectorAll: () => [button],
      addEventListener(type, fn) { if (type === 'click') click = fn }
    },
    localStorage: storage,
    fetch(url, options) {
      requests.push({ url, options })
      return new Promise((resolve) => { if (options) finishWrite = resolve; else finishLoad = resolve })
    }
  }
  vm.runInNewContext(code, ctx)
  assert.equal(button.attrs['aria-pressed'], 'true')
  assert.equal(button.disabled, true)
  click({ target: button })
  assert.equal(requests.length, 1)
  finishLoad({ ok: true, json: () => Promise.resolve({ [id]: 10 }) })
  await new Promise((resolve) => setImmediate(resolve))
  click({ target: button })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(JSON.parse(requests[1].options.body).before, true)
  assert.equal(JSON.parse(requests[1].options.body).on, false)
  finishWrite({ ok: true, json: () => Promise.resolve({ ok: 1 }) })
  await new Promise((resolve) => setImmediate(resolve))
  finishLoad({ ok: true, json: () => Promise.resolve({ [id]: 9 }) })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(number.textContent, 9)
  assert.equal(button.attrs['aria-pressed'], 'false')
  assert.equal(button.disabled, false)
})

test('allDocs paginates past 500 across admin/editor list endpoints and drop cleans likes', async () => {
  const docs = Array.from({ length: 505 }, (_, i) => {
    const content = `# Build ${i}`
    return { _id: `builds/s29-test/b-${String(i).padStart(4, '0')}`, md: content, hash: digest(content) }
  })
  const subs = Array.from({ length: 505 }, (_, i) => ({
    _id: `sub-${String(i).padStart(4, '0')}`,
    md: `# Sub ${i}`,
    key: `k-${i}`,
    ok: 0,
    drop: 0,
    at: '2026-11-01T00:00:00Z',
  }))
  const edits = Array.from({ length: 505 }, (_, i) => edit(`ed-${String(i).padStart(4, '0')}`, i, '甲', '乙'))
  const h = harness({
    docs: [...docs, { _id: 'docs/example', md: '甲\n乙', hash: digest('甲\n乙') }],
    subs,
    edits,
    likes: [{ _id: 's29_b-0000', n: 7 }],
  })
  h.store.subs.set('sub-approved', {
    _id: 'sub-approved',
    season: 's29-test',
    slug: 'b-0000',
    ok: 1,
    md: '# Build 0',
  })

  const listed = await h.request({ a: 'list', k: 'isolated-quality-token' })
  assert.equal(listed.subs.length, 506)
  const pulled = await h.request({ a: 'pull', heads: 1, k: 'isolated-quality-token' })
  assert.equal(pulled.docs.length, 506)
  assert.equal(pulled.more, 0)
  const bootRes = await h.request({ a: 'boot' })
  assert.equal(bootRes.docs.length, 506)
  assert.equal(bootRes.subs.length, 506)
  assert.equal(bootRes.edits.length, 505)
  const editList = await h.request({ a: 'edits', closed: 1 })
  assert.equal(editList.edits.length, 0)

  assert.equal((await h.request({ a: 'drop', id: 'builds/s29-test/b-0000', k: 'isolated-quality-token' })).ok, 1)
  assert.equal(h.store.docs.has('builds/s29-test/b-0000'), false)
  assert.equal(h.store.subs.has('sub-approved'), false)
  assert.equal(h.store.likes.has('s29_b-0000'), false)
  const afterLikes = await h.request({ a: 'likes' }, false)
  assert.equal(afterLikes['s29_b-0000'], undefined)
})

test('chg, bsave, and ssave detect concurrent state or baseHash conflicts', async () => {
  const docBody = '甲\n乙'
  const h1 = harness({
    docs: [{ _id: 'docs/example', md: docBody, hash: digest(docBody) }],
    edits: [edit('e1', 0, '甲', '甲1', { uid: 'root', ok: 0 })],
  }, {
    query({ name, query, store }) {
      if (name === 'edits' && query.blk === 0) store.edits.get('e1').ok = 1
    },
  })
  const chgRes = await h1.request({ a: 'chg', doc: 'docs/example', blk: 0, cell: -1, before: '甲', after: '甲2' })
  assert.equal(chgRes.error, 'conflict')
  assert.equal(h1.store.edits.get('e1').after, '甲1')

  const bMd = FULL_BUILD('套一', '旧内容')
  const bMdNew = FULL_BUILD('套一', '新内容')
  const bId = 'builds/s29-test/b-1'
  const bHash = digest(bMd)
  const sMd = '# 投稿一\n旧内容'
  const h2 = harness({
    docs: [{ _id: bId, md: bMd, hash: bHash, landed: bHash }],
    subs: [submission({ canon: () => '', fingerprint: () => 'fp' }, 's1', { md: sMd, ok: 0 })],
  })
  assert.equal((await h2.request({ a: 'bsave', id: bId, md: '# 套一\n缺字段', baseHash: bHash })).error, 'bad md')
  assert.equal((await h2.request({ a: 'bsave', id: bId, md: bMdNew, baseHash: 'wrong' })).error, 'conflict')
  assert.equal((await h2.request({ a: 'ssave', id: 's1', md: '# 投稿一\n新', baseHash: 'wrong' })).error, 'conflict')
  const okB = await h2.request({ a: 'bsave', id: bId, md: bMdNew, baseHash: bHash })
  assert.equal(okB.ok, 1)
  assert.equal(okB.hash, digest(bMdNew))
  const okS = await h2.request({ a: 'ssave', id: 's1', md: '# 投稿一\n新', baseHash: digest(sMd) })
  assert.equal(okS.ok, 1)
  assert.equal(okS.hash, digest('# 投稿一\n新'))
})

test('who ignores SCF_NAMESPACE=default and targets CloudBase envId gateway', async () => {
  const seen = []
  let status = 401
  const h = harness({}, {
    env: { SCF_NAMESPACE: 'default' },
    async fetch(url) {
      seen.push(url)
      return { ok: false, status, async json() { return {} } }
    },
  })
  const denied400 = await h.as('user-token-400', { a: 'me' })
  assert.equal(denied400.status, 400)
  assert.equal(denied400.error, 'forbidden')
  assert.deepEqual(seen, ['https://dea-mods-d1g0j2rile2323f73.api.tcloudbasegateway.com/auth/v1/user/me'])

  status = 400
  const denied400Again = await h.as('user-token-400-b', { a: 'me' })
  assert.equal(denied400Again.status, 400)
  assert.equal(denied400Again.error, 'forbidden')

  status = 503
  const unavailable = await h.as('user-token-503', { a: 'me' })
  assert.equal(unavailable.status, 400)
  assert.equal(unavailable.error, 'auth unavailable')
})

test('drop: a failed commit leaves the full approval history, document and likes for retry', async () => {
  const season = 's29-test', slug = 'many-1', id = `builds/${season}/${slug}`
  const approved = { season, slug, ok: 1, md }
  const body = { a: 'drop', id, baseHash: digest(md), k: 'isolated-quality-token' }
  let interrupt = true
  const h = harness({
    docs: [{ _id: id, md, hash: digest(md) }],
    subs: [
      { _id: '0-delete', ...approved, drop: 1 },
      ...Array.from({ length: 55 }, (_, i) => ({ _id: `old-${i}`, ...approved })),
      { _id: 'pending', ...approved, ok: 0 },
      { _id: 'other', ...approved, slug: 'different' },
    ],
    likes: [{ _id: 's29_many-1', n: 7 }],
  }, {
    commit({ state }) {
      if (interrupt && !state.docs.has(id)) throw new Error('interrupted before final commit')
    },
  })
  const before = h.snapshot()
  assert.ok((await h.request(body)).error)
  assert.deepEqual(h.snapshot(), before)
  interrupt = false
  assert.equal((await h.request(body)).ok, 1)
  assert.equal(h.store.docs.has(id), false)
  assert.deepEqual([...h.store.subs.keys()], ['pending', 'other'])
  assert.equal(h.store.likes.has('s29_many-1'), false)
})

test('drop: a withdrawn removal cannot destroy even the first twenty historical submissions', async () => {
  const season = 's29-test', slug = 'many-1', id = `builds/${season}/${slug}`
  const history = Array.from({ length: 20 }, (_, i) => ({ _id: `old-${i}`, season, slug, ok: 1, md }))
  const h = harness({
    docs: [{ _id: id, md, hash: digest(md) }],
    subs: [...history, { _id: 'remove', season, slug, ok: 1, drop: 1, md }],
  }, {
    async query({ name, query }) {
      if (name === 'subs' && query.slug === slug) {
        assert.equal((await h.request({ a: 'smark', id: 'remove', ok: 0 })).ok, 1)
      }
    },
  })
  const res = await h.request({ a: 'drop', id, baseHash: digest(md), k: 'isolated-quality-token' })
  assert.equal(res.error, 'conflict')
  assert.equal(h.store.docs.get(id).md, md)
  assert.equal(h.store.subs.has('remove'), false)
  for (const row of history) assert.deepEqual(h.store.subs.get(row._id), row)
})

test('drop: approval followed by bdiscard invalidates the original snapshot even when the hash matches', async () => {
  const season = 's29-test', slug = 'revision', id = `builds/${season}/${slug}`
  const original = FULL_BUILD('原配装'), changed = FULL_BUILD('原配装', '已放弃的更新')
  const h = harness({
    docs: [{ _id: id, md: original, hash: digest(original), landed: digest(original) }],
    subs: [
      { _id: 'old', season, slug, md: original, ok: 1 },
      { _id: 'revision', season, slug, md: changed, ok: 0, updates: 1 },
    ],
  }, {
    async query({ name, query }) {
      if (name === 'subs' && query.slug === slug) {
        assert.equal((await h.request({ a: 'smark', id: 'revision', ok: 1 })).ok, 1)
        assert.equal((await h.request({ a: 'bdiscard', id, baseHash: digest(changed), baseLanded: digest(original) })).ok, 1)
      }
    },
  })
  const res = await h.request({ a: 'drop', id, baseHash: digest(original), k: 'isolated-quality-token' })
  assert.equal(res.error, 'conflict')
  assert.equal(h.store.docs.get(id).md, original)
  assert.equal(h.store.subs.get('old').ok, 1)
  assert.equal(h.store.subs.get('revision').ok, 1)
})

test('drop: mark of a new approval conflicts only for the destination being deleted', async () => {
  const season = 's29-test', slug = 'target', id = `builds/${season}/${slug}`
  for (const destination of [slug, 'other']) {
    const h = harness({
      docs: [{ _id: id, md, hash: digest(md) }],
      subs: [{ _id: 'moved', season, slug: 'previous', md: FULL_BUILD('已通过'), ok: 1 }],
    }, {
      async query({ name, query }) {
        if (name === 'subs' && query.slug === slug) {
          const mark = await h.request({ a: 'mark', id: 'moved', ok: 1, slug: destination, k: 'isolated-quality-token' })
          assert.equal(mark.ok, 1)
        }
      },
    })
    const res = await h.request({ a: 'drop', id, baseHash: digest(md), k: 'isolated-quality-token' })
    if (destination === slug) assert.equal(res.error, 'conflict')
    else assert.equal(res.ok, 1)
    assert.equal(h.store.docs.has(id), destination === slug)
    assert.equal(h.store.subs.get('moved').slug, destination)
  }
})

test('drop: sync --mine binds orphan cleanup to the exact approvals seen by list', async () => {
  const { execFileSync } = require('node:child_process')
  const season = 's29-test', slug = 'orphan', id = `builds/${season}/${slug}`
  const subs = [
    { _id: 'legacy', season, slug, md, ok: 1 },
    { _id: 'update', season, slug, md: `${md}\n"新"`, at: '2', ok: 1, drop: 0 },
    { _id: 'pending', season, slug, md, ok: 0 },
  ]
  const request = JSON.parse(execFileSync('python3', ['-B', '-c', `
import json, os, sys, tempfile
import sync
doc_id, subs = json.load(sys.stdin)
def offline(action, **kw):
    if action == 'pull':
        return {'docs': []}
    if action == 'list':
        return {'subs': subs}
    assert action == 'drop'
    print(json.dumps(dict(kw, a=action)))
with tempfile.TemporaryDirectory() as tmp:
    sync.api = offline
    sync.REFS = os.path.realpath(tmp)
    sync.BASE = os.path.join(tmp, 'base.json')
    sync.baseline({doc_id: 'a' * 40})
    sync.take_docs([doc_id], True)
`], { cwd: path.join(root, 'tools'), input: JSON.stringify([id, subs]), encoding: 'utf8' }).split('\n')[0])
  request.k = 'isolated-quality-token'
  const h = harness({ subs })
  h.store.subs.get('pending').ok = 1
  assert.equal((await h.request(request)).error, 'conflict')
  assert.deepEqual([...h.store.subs.keys()], ['legacy', 'update', 'pending'])
  h.store.subs.get('pending').ok = 0
  assert.equal((await h.request(request)).ok, 1)
  assert.deepEqual([...h.store.subs.keys()], ['pending'])
})

test('drop: a changed approval and a recreated document both invalidate orphan cleanup', async () => {
  const season = 's29-test', slug = 'orphan', id = `builds/${season}/${slug}`
  const sub = { _id: 'old', season, slug, md, ok: 1 }
  const body = { a: 'drop', id, baseHash: '', k: 'isolated-quality-token' }
  const h = harness({ subs: [sub] }, {
    query({ name, store }) {
      if (name === 'subs') store.subs.get('old').md = md + '已修订'
    },
  })
  assert.equal((await h.request(body)).error, 'conflict')
  assert.equal(h.store.subs.get('old').md, md + '已修订')
  h.store.docs.set(id, { _id: id, md, hash: digest(md) })
  assert.equal((await h.request(body)).error, 'conflict')
  assert.equal(h.store.docs.get(id).md, md)
  assert.equal(h.store.subs.get('old').md, md + '已修订')
})

test('sync: first publication binds the normalized push to the live approval and original text', async () => {
  const { execFileSync } = require('node:child_process')
  const season = 's29-test', slug = 'first', id = `builds/${season}/${slug}`
  const sub = { _id: 'approved', season, slug, md: FULL_BUILD('首次落盘'), ok: 1 }
  const [request, confirmation] = JSON.parse(execFileSync('python3', ['-B', '-c', `
import contextlib, io, json, pathlib, sys, tempfile
import sync
sub = json.load(sys.stdin)
requests = []
def offline(action, **kw):
    if action == 'pull':
        return {'docs': [], 'landedSnapshot': 2}
    if action == 'list':
        return {'subs': [sub]}
    requests.append(dict(kw, a=action))
    if action == 'push':
        assert kw['id'] not in sync.on_disk()
        return {'ok': 1, 'landedVersion': 'created'}
    assert action == 'landed', action
    assert sync.sha1(sync.on_disk()[kw['id']]) == kw['hash']
    return {'ok': 1}
with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
    sync.api = offline
    sync.sync_recs = lambda base: []
    sync.REFS = tmp
    sync.BASE = tmp + '/baseline.json'
    (pathlib.Path(tmp) / 'builds' / sub['season']).mkdir(parents=True)
    assert sync.sync() == 0
    assert [req['a'] for req in requests] == ['push', 'landed']
print(json.dumps(requests))
`], { cwd: path.join(root, 'tools'), input: JSON.stringify(sub), encoding: 'utf8' }))
  request.k = 'isolated-quality-token'
  assert.equal(request.id, id)
  assert.equal(request.baseHash, '')
  assert.deepEqual(request.approval, { id: sub._id, hash: digest(sub.md) })
  const canonical = zlib.gunzipSync(Buffer.from(request.gz, 'base64')).toString()
  assert.notEqual(canonical, sub.md)
  for (const change of [null, { ok: 0 }, { ok: -1 }, { drop: 1 }, { season: 's30-next' }, { slug: 'other' }, { md: sub.md + '\n' }]) {
    const h = harness({ subs: change ? [{ ...sub, ...change }] : [] })
    assert.equal((await h.request(request)).error, 'conflict')
    assert.equal(h.store.docs.has(id), false)
  }
  const race = harness({ subs: [sub] }, {
    get({ name, store }) { if (name === 'subs') store.subs.get(sub._id).ok = 0 },
  })
  assert.equal((await race.request(request)).error, 'conflict')
  assert.equal(race.store.docs.has(id), false)
  const h = harness({ subs: [sub] })
  const created = await h.request(request)
  assert.equal(created.ok, 1)
  assert.ok(created.landedVersion)
  const doc = h.store.docs.get(id)
  assert.equal(doc.md, canonical)
  assert.equal(doc.landed, '')
  assert.equal(doc.landingPending, true)
  assert.equal(doc.landedVersion, created.landedVersion)
  assert.equal((await h.request(request)).error, 'conflict')
  assert.equal(confirmation.baseLandedVersion, 'created')
  const ack = { ...confirmation, k: request.k, baseLandedVersion: created.landedVersion }
  assert.equal((await h.request(ack)).ok, 1)
  assert.equal(h.store.docs.get(id).landed, digest(canonical))
  assert.equal(h.store.docs.get(id).landingPending, false)
  assert.notEqual(h.store.docs.get(id).landedVersion, created.landedVersion)
})

test('sync: lost approval push receipt protects the restored document without blocking deletion of legacy builds', async () => {
  const { execFileSync } = require('node:child_process')
  const season = 's29-test', slug = 'restored', id = `builds/${season}/${slug}`
  const k = 'isolated-quality-token', legacy = `builds/${season}/legacy`
  const body = FULL_BUILD('同一份正文')
  const sub = { _id: 'approved', season, slug, ok: 1, md: body }
  const h = harness({ subs: [sub], docs: [{ _id: legacy, md: body, hash: digest(body), landed: '' }] })
  const approval = { id: sub._id, hash: digest(body) }
  assert.equal((await h.request({ a: 'push', k, id, gz: gzipMd(body), baseHash: '', approval })).ok, 1)
  const heads = await h.request({ a: 'pull', k, heads: 1 })
  const full = await h.request({ a: 'pull', k })
  const drop = JSON.parse(execFileSync('python3', ['-B', '-c', `
import contextlib, io, json, pathlib, sys, tempfile
import sync
heads, full, sub = json.load(sys.stdin)
drops = []
def offline(action, **kw):
    if action == 'pull':
        return heads if kw.get('heads') else full
    if action == 'list':
        return {'subs': [sub]}
    assert action == 'drop', action
    drops.append(dict(kw, a=action))
    return {'ok': 1}
with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
    sync.api = offline
    sync.sync_recs = lambda base: []
    sync.REFS = tmp
    sync.BASE = tmp + '/baseline.json'
    (pathlib.Path(tmp) / 'builds' / sub['season']).mkdir(parents=True)
    sync.baseline({d['_id']: d['hash'] for d in heads['docs']})
    assert sync.sync() != 0
    assert len(drops) == 1
print(json.dumps(drops[0]))
`], { cwd: path.join(root, 'tools'), input: JSON.stringify([heads, full, sub]), encoding: 'utf8' }))
  assert.equal(drop.id, legacy)
  assert.equal((await h.request({ ...drop, k })).ok, 1)
  assert.equal(h.store.docs.has(legacy), false)
  assert.equal(h.store.docs.get(id).md, body)
  assert.equal(h.store.subs.get(sub._id).ok, 1)
})

test('conditional push, drop, rpush, rdrop, smark, and live role lookup', async () => {
  const oldMd = '# 原文'
  const recJson1 = '{"details":"旧"}'
  const recJson2 = '{"details":"新"}'
  const subOld = FULL_BUILD('标题', '旧')
  const subNew = FULL_BUILD('标题', '改')
  const h = harness({
    docs: [{ _id: 'docs/x', md: oldMd, hash: digest(oldMd) }],
    recs: [{ _id: 'mechanics/item:1', json: recJson1, hash: digest(recJson1) }],
    subs: [
      { _id: 's-upd', md: subOld, ok: 0, drop: 0, updates: 1, season: 's29-test', slug: 'u-1' },
      ...Array.from({ length: 55 }, (_, i) => ({
        _id: 'done-' + i, season: 's29-test', slug: 'many-1', ok: 1, md: '# Old',
      })),
    ],
  })
  h.signIn('rev-tok', 2, 'u-rev')

  const pushConflict = await h.request({ a: 'push', id: 'docs/x', md: '# 新', baseHash: 'wrong', k: 'isolated-quality-token' })
  assert.equal(pushConflict.error, 'conflict')
  const dropConflict = await h.request({ a: 'drop', id: 'docs/x', baseHash: 'wrong', k: 'isolated-quality-token' })
  assert.equal(dropConflict.error, 'conflict')
  assert.equal(h.store.docs.has('docs/x'), true)

  const rpushBody = zlib.gzipSync(Buffer.from(JSON.stringify([['mechanics/item:1', recJson2, 'wrong']]))).toString('base64')
  const rpushConflict = await h.request({ a: 'rpush', gz: rpushBody, k: 'isolated-quality-token' })
  assert.equal(rpushConflict.error, 'conflict')
  const rdropConflict = await h.request({ a: 'rdrop', items: [['mechanics/item:1', 'wrong']], k: 'isolated-quality-token' })
  assert.equal(rdropConflict.error, 'conflict')
  assert.equal(h.store.recs.has('mechanics/item:1'), true)

  const smarkBadMd = await h.as('rev-tok', { a: 'smark', id: 's-upd', ok: 1, md: '# 缺字段', baseHash: digest(subOld) })
  assert.equal(smarkBadMd.error, 'bad md')
  const smarkConflict = await h.as('rev-tok', { a: 'smark', id: 's-upd', ok: 1, md: subNew, baseHash: 'wrong' })
  assert.equal(smarkConflict.error, 'conflict')
  const smarkOk = await h.as('rev-tok', {
    a: 'smark', id: 's-upd', ok: 1, md: subNew, baseHash: digest(subOld),
  })
  assert.equal(smarkOk.ok, 1)
  assert.equal(h.store.docs.get('builds/s29-test/u-1').md, subNew)
  assert.equal(h.store.subs.get('s-upd').ok, 1)

  h.store.editors.delete('u-rev')
  const revoked = await h.as('rev-tok', { a: 'smark', id: 's-upd', ok: -1 })
  assert.equal(revoked.error, 'no permission')

  h.store.docs.set('builds/s29-test/many-1', { _id: 'builds/s29-test/many-1', md: '# Old', hash: digest('# Old') })
  const dropMany = await h.request({ a: 'drop', id: 'builds/s29-test/many-1', baseHash: digest('# Old'), k: 'isolated-quality-token' })
  assert.equal(dropMany.ok, 1)
  const leftover = [...h.store.subs.values()].filter((r) => r.slug === 'many-1' && r.ok === 1)
  assert.equal(leftover.length, 0)
})

test('boot returns lightweight summaries, pending edits only, body fetches single md, and CORS caches preflight', async () => {
  const buildMd = FULL_BUILD('火刀猎').replace('## 职业', '## 审核意见\n\n注意换弹\n\n## 职业').replace('职业：猎人', '职业：猎人#1')
  const subMd = FULL_BUILD('新投稿')
  const h = harness({
    docs: [
      { _id: 'builds/s29-test/a-hunter', md: buildMd, hash: digest(buildMd), landed: digest(buildMd), at: '2' },
      { _id: 'docs/boss-hp', md: '# 首领生命值\n正文', hash: 'dh', landed: 'dh', at: '1' },
    ],
    subs: [
      { _id: 's-wait', md: subMd, ok: 0, drop: 0, at: '3' },
      { _id: 's-done', md: '# 旧稿\n', ok: 1, season: 's29-test', slug: 'a-hunter', at: '1' },
    ],
    edits: [
      { _id: 'e-wait', doc: 'docs/boss-hp', ok: 0, at: '2', before: '旧', after: '新' },
      { _id: 'e-done', doc: 'docs/boss-hp', ok: 1, at: '1', before: 'a', after: 'b', okBy: '审' },
    ],
  })

  h.signIn('stranger', 0, 'u0')
  const zero = await h.as('stranger', { a: 'boot' })
  assert.equal(zero.me.lv, 0)
  assert.equal(zero.docs, undefined)

  h.signIn('ed', 2, 'u2')
  const booted = await h.as('ed', { a: 'boot' })
  assert.equal(booted.me.lv, 2)
  const bDoc = booted.docs.find((d) => d._id === 'builds/s29-test/a-hunter')
  assert.equal(Object.hasOwn(bDoc, 'md'), false, 'boot 不应下发配装全文 md')
  assert.equal(bDoc.meta.name, '火刀猎')
  assert.equal(bDoc.meta.cls, '猎人')
  assert.equal(bDoc.meta.note, 1)
  const pDoc = booted.docs.find((d) => d._id === 'docs/boss-hp')
  assert.equal(Object.hasOwn(pDoc, 'md'), false)
  assert.equal(Object.hasOwn(pDoc, 'meta'), false)
  const sWait = booted.subs.find((s) => s._id === 's-wait')
  assert.equal(Object.hasOwn(sWait, 'md'), false, 'boot 不应下发投稿全文 md')
  assert.equal(sWait.meta.name, '新投稿')
  assert.equal(sWait.hash, digest(subMd))
  assert.deepEqual(booted.edits.map((e) => e._id), ['e-wait'], 'boot 首屏只取待审改动')

  const closed = await h.as('ed', { a: 'edits', closed: 1 })
  assert.deepEqual(closed.edits.map((e) => e._id), ['e-done'])

  const docBody = await h.as('ed', { a: 'body', kind: 'doc', id: 'builds/s29-test/a-hunter' })
  assert.equal(docBody.md, buildMd)
  assert.equal(docBody.hash, digest(buildMd))
  const subBody = await h.as('ed', { a: 'body', kind: 'sub', id: 's-wait' })
  assert.equal(subBody.md, subMd)
  assert.equal(subBody.hash, digest(subMd))
  const badDoc = await h.as('ed', { a: 'body', kind: 'doc', id: 'docs/boss-hp' })
  assert.equal(badDoc.error, 'bad id')

  const opt = await h.main({ httpMethod: 'OPTIONS' })
  assert.equal(opt.statusCode, 204)
  assert.equal(opt.headers['access-control-max-age'], '86400')
  const src = fs.readFileSync(path.join(root, 'functions/api/index.js'), 'utf8')
  assert.doesNotMatch(src, /^const Manager = require\('@cloudbase\/manager-node'\)/m)
})

test('unexpected TypeError is sanitized to server error and boot prefers persisted docs.meta', async () => {
  const savedMeta = { name: '预存摘要', cls: '术士', tier: 'T1', set: false, note: 0 }
  const h = harness({
    docs: [
      { _id: 'builds/s29-test/cached-warlock', md: '# 不应被重解析\n', meta: savedMeta, hash: 'h1', at: '1' }
    ]
  })
  h.signIn('ed', 2, 'u2')
  const booted = await h.as('ed', { a: 'boot' })
  const row = booted.docs.find((d) => d._id === 'builds/s29-test/cached-warlock')
  assert.deepEqual(row.meta, savedMeta, 'boot 应直接复用已持久化的 docs.meta')

  const hErr = harness({}, {
    query() { throw new TypeError('simulated internal null deref') }
  })
  hErr.signIn('ed', 2, 'u2')
  const res = await hErr.as('ed', { a: 'edits' })
  assert.equal(res.status, 500, '非预期内部 TypeError 必须返回 HTTP 500')
  assert.equal(res.error, 'server error', '非预期内部 TypeError 必须脱敏为 server error')
})

test('hit increments by 11, throttles static stats.json publishing, and likes publishes static snapshot', async () => {
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
  const h = harness({
    counters: [{ _id: 'stat', pv: 1000, d: { [day]: 50 } }],
    likes: [{ _id: 's29_demo', n: 5 }]
  })

  const r1 = await h.request({ a: 'hit', s: 0 }, false)
  assert.deepEqual(r1, { status: 200, ok: 1 })
  assert.equal(h.store.counters.get('stat').pv, 1011)
  assert.equal(h.store.counters.get('stat').d[day], 61)
  assert.deepEqual(h.published['destiny2-starside/rotation/stats.json'], {
    today: 61, total: 1011, d: day
  })
  const statGetsAfterFirst = h.calls.filter((c) => c.op === 'get' && c.name === 'counters').length
  assert.equal(statGetsAfterFirst, 1)

  const r2 = await h.request({ a: 'hit', s: 0 }, false)
  assert.deepEqual(r2, { status: 200, ok: 1 })
  assert.equal(h.store.counters.get('stat').pv, 1022)
  assert.equal(h.calls.filter((c) => c.op === 'get' && c.name === 'counters').length, 1,
    '10 分钟冷却期内第二次 hit 不应重读数据库发布 stats.json')

  const denied = await h.request({ a: 'stats', republish: true }, false)
  assert.equal(denied.status, 400)
  assert.equal(denied.error, 'forbidden')

  const repubStats = await h.request({ a: 'stats', republish: true, k: 'isolated-quality-token' })
  assert.equal(repubStats.status, 200)
  assert.equal(h.published['destiny2-starside/rotation/stats.json'].total, 1022)

  const actor = 'a'.repeat(32)
  const likeRes = await h.request({ a: 'like', id: 's29_demo', actor, seq: 1, before: false, on: true }, false)
  assert.deepEqual(likeRes, { status: 200, ok: 1 })
  assert.deepEqual(h.published['destiny2-starside/rotation/likes.json'], { s29_demo: 6 })

  const repubLikes = await h.request({ a: 'likes', republish: true, k: 'isolated-quality-token' })
  assert.deepEqual(repubLikes, { status: 200, ok: 1 })
})

test('hit skips DB write for known crawler UAs and concurrent stats coalesce publishStats', async () => {
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
  let uploads = 0
  let releaseUpload
  const uploadGate = new Promise((resolve) => { releaseUpload = resolve })
  const h = harness(
    { counters: [{ _id: 'stat', pv: 500, d: { [day]: 20 } }] },
    {
      async upload() {
        uploads += 1
        await uploadGate
      },
    }
  )

  const botRes = await h.main({
    httpMethod: 'POST',
    headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot' },
    body: JSON.stringify({ a: 'hit', s: 0 }),
  })
  assert.equal(botRes.statusCode, 200)
  assert.deepEqual(JSON.parse(botRes.body), { ok: 1 })
  assert.equal(h.store.counters.get('stat').pv, 500, '爬虫 UA 的 hit 不得写库污染 pv')
  assert.equal(h.store.counters.get('stat').d[day], 20, '爬虫 UA 的 hit 不得写库污染今日计数')

  const pending = Array.from({ length: 5 }, () => h.main({
    httpMethod: 'GET',
    queryStringParameters: { a: 'stats' },
    headers: {},
  }))
  await new Promise((resolve) => setTimeout(resolve, 10))
  releaseUpload()
  const results = await Promise.all(pending)
  assert.ok(results.every((r) => r.statusCode === 200))
  assert.equal(uploads, 1, '并发 stats 冷启发布应合并为单次 stats.json 上传')
})

test('likes.js reads static rotation/likes.json passively, falls back on 404, and refreshes live after click', async () => {
  const code = fs.readFileSync(path.join(site, 'builds/likes.js'), 'utf8')
  const id = 's29_static-test'
  const indexedDB = likeIndexedDB()
  const urls = []
  let staticStatus = 200
  let liveCount = 12
  const number = { textContent: '' }
  const button = makeLikeButton(id, number)
  const storage = makeStorage()
  let click
  const ctx = {
    URL,
    window: { indexedDB, crypto: crypto.webcrypto, addEventListener() {} },
    indexedDB, crypto: crypto.webcrypto,
    document: {
      querySelector: (sel) => (sel === '[rel=icon]' ? { href: 'https://starside.work/assets/favicon.svg' } : null),
      querySelectorAll: () => [button],
      addEventListener(type, fn) { if (type === 'click') click = fn }
    },
    localStorage: storage,
    async fetch(url, options) {
      urls.push({ url, method: options ? options.method : 'GET' })
      if (!options && url.endsWith('/rotation/likes.json')) {
        return { ok: staticStatus === 200, status: staticStatus, json: async () => ({ [id]: liveCount }) }
      }
      if (!options) return { ok: true, status: 200, json: async () => ({ [id]: liveCount }) }
      liveCount += 1
      return { ok: true, status: 200, json: async () => ({ ok: 1 }) }
    }
  }
  vm.runInNewContext(code, ctx)
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  await flush()
  assert.equal(urls.length, 1)
  assert.equal(urls[0].url, 'https://starside.work/rotation/likes.json')
  assert.equal(number.textContent, 12)

  click({ target: button })
  await flush()
  await flush()
  assert.equal(urls[1].method, 'POST')
  assert.match(urls[2].url, /\?a=likes$/, '用户点完赞后应走实时接口刷新，避免吃到静态缓存')
  assert.equal(number.textContent, 13)

  urls.length = 0
  delete storage.data.lkm
  staticStatus = 404
  ctx.window.starsideLikes.refresh()
  await flush()
  assert.equal(urls[0].url, 'https://starside.work/rotation/likes.json')
  assert.match(urls[1].url, /\?a=likes$/, '静态快照 404 时应自动回退到 ?a=likes')
})

test('I1: smark(ok=1, updates=1) preserves docs.landed and bdiscard reverts dirty bsave', async () => {
  const docId = 'builds/s29-test/landed-1'
  const origMd = FULL_BUILD('原配装', '已落盘')
  const origHash = digest(origMd)
  const updMd = FULL_BUILD('原配装', '更新提交')
  const h = harness({
    docs: [{ _id: docId, md: origMd, hash: origHash, landed: origHash }],
    subs: [
      { _id: 's-orig', md: origMd, key: 'old', ok: 1, drop: 0, season: 's29-test', slug: 'landed-1' },
      { _id: 's-upd', md: updMd, key: 'old', ok: 0, drop: 0, updates: 1, season: 's29-test', slug: 'landed-1' },
    ],
  })
  h.signIn('rev', 2, 'u-rev')

  const res = await h.as('rev', { a: 'smark', id: 's-upd', ok: 1 })
  assert.equal(res.ok, 1)
  const docAfter = h.store.docs.get(docId)
  assert.equal(docAfter.md, updMd)
  assert.equal(docAfter.landed, origHash, 'smark(updates=1) 必须保留原已落盘 landed')
  assert.notEqual(docAfter.hash, docAfter.landed)
  assert.equal(docAfter.prevMd, origMd)

  const renamedMd = FULL_BUILD('改名配装', '二改')
  const saved = await h.as('rev', { a: 'bsave', id: docId, md: renamedMd })
  assert.equal(saved.ok, 1)
  assert.equal(h.store.docs.get(docId).prevMd, origMd, '二次脏改不应覆盖首次记录的 prevMd')
  assert.equal(h.store.docs.get(docId).key, h.fingerprint(renamedMd))

  const disc = await h.as('rev', { a: 'bdiscard', id: docId, baseHash: saved.hash, baseLanded: origHash })
  assert.equal(disc.ok, 1)
  assert.equal(disc.hash, origHash)
  assert.equal(h.store.docs.get(docId).md, origMd)
  assert.equal(h.store.docs.get(docId).hash, origHash)
  assert.equal(h.store.docs.get(docId).landed, origHash)
  assert.equal(h.store.docs.get(docId).prevMd, '')
  assert.equal(h.store.docs.get(docId).key, h.fingerprint(origMd))
  assert.equal(h.store.subs.get('s-orig').key, 'old')

  const clean = { a: 'bdiscard', id: docId, baseHash: origHash, baseLanded: origHash }
  assert.equal((await h.as('rev', clean)).error, 'conflict', '干净文档不可再丢弃')
})

test('bdiscard requires the exact draft and revert point displayed to the reviewer', async () => {
  const id = 'builds/s29-test/discard'
  const orig = FULL_BUILD('原稿'), first = FULL_BUILD('编辑甲'), second = FULL_BUILD('编辑乙')
  const h = harness({ docs: [{ _id: id, md: first, hash: digest(first), landed: digest(orig), prevMd: orig }] })
  const discard = { a: 'bdiscard', id, baseHash: digest(first), baseLanded: digest(orig) }
  const save = await h.request({ a: 'bsave', id, md: second, baseHash: digest(first) })
  assert.equal(save.ok, 1)
  const current = { ...discard, baseHash: save.hash }
  const snapshot = h.snapshot()
  for (const req of [discard, { ...current, baseHash: undefined }, { ...current, baseLanded: undefined }]) {
    assert.equal((await h.request(req)).error, 'conflict')
    assert.deepEqual(h.snapshot(), snapshot)
  }
  const ack = { a: 'landed', k: 'isolated-quality-token', id, hash: digest(first), gz: gzipMd(first), baseLandedVersion: '' }
  assert.equal((await h.request(ack)).ok, 1)
  assert.equal((await h.request(current)).error, 'conflict')
  assert.equal(h.store.docs.get(id).md, second)
  assert.equal((await h.request({ ...current, baseLanded: digest(first) })).ok, 1)
  assert.equal(h.store.docs.get(id).md, first)
})

test('I2: anonymous sub never overwrites pending ok=0; bsave rename and local-first docs match updates=1', async () => {
  const b1 = FULL_BUILD('甲配装', '原稿')
  const b1Tamper = FULL_BUILD('甲配装', '匿名篡改')
  const h = harness()
  h.store.subs.set('pend-1', {
    _id: 'pend-1', md: b1, key: h.fingerprint(b1), ok: 0, drop: 0, at: '2026-12-01T00:00:00Z',
  })

  const anon = await h.request({ a: 'sub', md: b1Tamper }, false)
  assert.equal(anon.ok, 1)
  assert.equal(anon.dup, 0)
  assert.equal(h.store.subs.size, 2, '匿名提交必须新建独立待审条目，不能覆盖已有 ok=0')
  assert.equal(h.store.subs.get('pend-1').md, b1, '原待审稿内容必须完好')

  h.signIn('ed1', 1, 'u-ed1')
  h.signIn('ed2', 1, 'u-ed2')
  const own1 = await h.as('ed1', { a: 'sub', md: FULL_BUILD('乙配装', '初版') })
  assert.equal(own1.dup, 0)
  const otherUser = await h.as('ed2', { a: 'sub', md: FULL_BUILD('乙配装', '别人版') })
  assert.equal(otherUser.dup, 0, '不同协作者不能覆盖他人待审')
  const own2 = await h.as('ed1', { a: 'sub', md: FULL_BUILD('乙配装', '本人二版') })
  assert.equal(own2.dup, 1, '同一已登录作者可幂等更新本人待审')

  const docId = 'builds/s29-test/local-first'
  const localMd = FULL_BUILD('本地先入库', '旧注解')
  h.store.docs.set(docId, { _id: docId, md: localMd, hash: digest(localMd), landed: digest(localMd) })
  const localRes = await h.request({ a: 'sub', md: FULL_BUILD('本地先入库', '新注解') }, false)
  assert.equal(localRes.updates, 1, 'docs 中本地先入库配装重投也应识别 updates=1')

  h.signIn('rev', 2, 'u-rev')
  const renamed = FULL_BUILD('已改名配装', '审核员改名')
  assert.equal((await h.as('rev', { a: 'bsave', id: docId, md: renamed })).ok, 1)
  const afterRename = await h.request({ a: 'sub', md: FULL_BUILD('已改名配装', '改名后重投') }, false)
  assert.equal(afterRename.updates, 1, 'bsave 改名后重投必须识别 updates=1')

  assert.equal((await h.request({ a: 'sub', md: FULL_BUILD('换名修订', 'baseId'), baseId: docId }, false)).error, 'forbidden')
  const byBaseId = await h.as('ed1', { a: 'sub', md: FULL_BUILD('换名修订', 'baseId'), baseId: docId })
  assert.equal(byBaseId.ok, 1)
  assert.equal(byBaseId.updates, 1)

  const pendingSub = [...h.store.subs.values()].find((s) => s.ok === 0)
  assert.equal((await h.as('rev', { a: 'sdrop', id: pendingSub._id })).ok, 1, 'lv>=2 可删 ok=0 待审投稿')
})

test('I3: chg_batch, insert_after, delete, reorder, anchor, empty rec upsert, edrop, and cursor pagination', async () => {
  const docMd = [
    '# 测试文档',
    '',
    '## 一节',
    '',
    '| 副本 | 首领 | 血量 |',
    '|---|---|---|',
    '| 甲本 | 一号 | 100 |',
    '|  | 二号 | 200 |',
    '| 乙本 | 三号 | 300 |',
    '',
    '普通段',
  ].join('\n')
  const keysMd = [
    '# 白弹紫枪',
    '',
    '## 自动步枪',
    '',
    '列：武器 | 评级',
    'item:1801007332  毫不迟疑',
    'item:1850748385  迪凯特 02',
  ].join('\n')
  const farmMd = [
    '# 刷取指南',
    '',
    '卡片：exotic-weapons、exotic-armors、legendary-primary',
  ].join('\n')
  const newRecId = 'reviews/lgpig/item:1034055198'
  const newLeafPath = 'reason_1'

  const h = harness({
    docs: [
      { _id: 'docs/boss-hp', md: docMd, hash: digest(docMd) },
      { _id: 'keys/legendary-primary', md: keysMd, hash: digest(keysMd) },
      { _id: 'docs/pve-farming', md: farmMd, hash: digest(farmMd) },
    ],
    recs: [
      {
        _id: 'mechanics/item:777',
        json: '{"when":"条件"}',
        hash: digest('{"when":"条件"}'),
      },
      {
        _id: 'mechanics/set:888',
        json: '{"details":"套装效果"}',
        hash: digest('{"details":"套装效果"}'),
      },
    ],
  })
  h.signIn('ed1', 1, 'u-ed1')
  h.signIn('ed2', 1, 'u-ed2')
  h.signIn('rev', 2, 'u-rev')

  const batch = await h.as('ed1', {
    a: 'chg_batch',
    items: [
      { a: 'chg', doc: 'docs/boss-hp', op: 'insert_after', blk: 8, cell: -1, before: '| 乙本 | 三号 | 300 |', after: '| 丙本 | 四号 | 400 |' },
      { a: 'chg', doc: 'docs/boss-hp', op: 'insert_after', blk: 8, cell: -1, before: '| 乙本 | 三号 | 300 |', after: '| 列数错 | 只有两列 |' },
      { a: 'chg', doc: 'docs/boss-hp', op: 'delete', blk: 6, cell: -1, before: '| 甲本 | 一号 | 100 |', after: '' },
      { a: 'chg', doc: 'docs/boss-hp', op: 'delete', blk: 10, cell: -1, before: '普通段', after: '' },
      { a: 'chg', doc: 'keys/legendary-primary', op: 'reorder', blk: 5, cell: -1, before: 'item:1801007332  毫不迟疑\nitem:1850748385  迪凯特 02', after: 'item:1850748385  迪凯特 02\nitem:1801007332  毫不迟疑\nitem:1750388538  光鳃之调' },
      { a: 'chg', doc: 'keys/legendary-primary', op: 'reorder', blk: 5, cell: -1, before: 'item:1801007332  毫不迟疑\nitem:1850748385  迪凯特 02', after: 'badhash  假枪' },
      { a: 'chg', doc: 'docs/pve-farming', op: 'reorder', blk: 2, cell: -1, before: '卡片：exotic-weapons、exotic-armors、legendary-primary', after: '卡片：legendary-primary、exotic-weapons、exotic-armors' },
      { a: 'chg', doc: 'keys/exotic-weapon', rec: newRecId, path: newLeafPath, before: '', after: '坏疽实战理由' },
      { a: 'chg', doc: 'docs/boss-hp', op: 'replace', blk: 6, cell: 0, before: '甲本', after: '' },
      { a: 'chg', doc: 'keys/exotic-weapon', rec: 'mechanics/item:777', path: 'when', before: '条件', after: '   ' },
      { a: 'chg', doc: 'keys/armor-sets', rec: 'mechanics/set:888', path: 'details', before: '套装效果', after: '' },
    ],
  })
  assert.equal(batch.ok, 1)
  assert.equal(batch.results[0].ok, 1, '合法 insert_after 应入队')
  assert.equal(batch.results[1].error, 'bad cols', '列数错的 insert_after 必拒')
  assert.equal(batch.results[2].error, 'empty forbidden', '删 rowspan 首行必拒')
  assert.equal(batch.results[3].ok, 1, '合法 delete 应入队')
  assert.equal(batch.results[4].ok, 1, '合法 keys reorder + 加枪应入队')
  assert.equal(batch.results[5].error, 'bad reorder', '非法 hash 加枪必拒')
  assert.equal(batch.results[6].ok, 1, 'pve-farming 卡片调序应入队')
  assert.equal(batch.results[7].ok, 1, '空记录建档应入队')
  assert.equal(batch.results[8].error, 'empty forbidden', '清空合并首行首格必拒')
  assert.equal(batch.results[9].error, 'empty forbidden', '清空 when 必拒')
  assert.equal(batch.results[10].error, 'empty forbidden', '清空套装效果必拒')

  const okIds = [0, 3, 4, 6, 7].map((i) => batch.results[i].id)
  const pendCheck = await h.as('rev', { a: 'pend', doc: 'keys/exotic-weapon', judge: 1 })
  assert.equal(pendCheck.pend.find((e) => e._id === okIds[4]).stale, false, '空记录建档在 pend(judge) 中不应标 stale')

  assert.equal((await h.as('ed2', { a: 'edrop', id: okIds[0] })).error, 'conflict', '他人不可撤回')

  const em = await h.as('rev', { a: 'emark', jobs: approvals(h, ...okIds) })
  assert.equal(em.ok, 1)
  const newBossMd = h.store.docs.get('docs/boss-hp').md
  assert.ok(newBossMd.includes('| 丙本 | 四号 | 400 |'))
  assert.equal(newBossMd.includes('普通段'), false)
  assert.ok(h.store.docs.get('keys/legendary-primary').md.includes('item:1850748385  迪凯特 02\nitem:1801007332  毫不迟疑\nitem:1750388538  光鳃之调'))
  assert.ok(h.store.docs.get('docs/pve-farming').md.includes('卡片：legendary-primary、exotic-weapons、exotic-armors'))
  const createdRec = h.store.recs.get(newRecId)
  assert.ok(createdRec, 'emark 必须为空记录自动建档')
  assert.equal(createdRec.landed, '')
  assert.deepEqual(JSON.parse(createdRec.json), { [newLeafPath]: '坏疽实战理由' })

  assert.equal((await h.as('ed1', { a: 'edrop', id: okIds[0] })).error, 'conflict', '已审记录不可撤回')

  const tempEdit = await h.as('ed1', {
    a: 'chg', doc: 'docs/boss-hp', blk: 7, cell: 2, before: '200', after: '220',
    anchor: { sect: '一节', rowId: ['甲本', '二号'] },
  })
  assert.equal(tempEdit.ok, 1)
  assert.equal((await h.as('ed1', { a: 'edrop', id: tempEdit.id })).ok, 1, '本人可撤回 ok=0 待审')
  assert.equal(h.store.edits.has(tempEdit.id), false)
})

test('edits and boot support cursor pagination without losing older records', async () => {
  const closedEdits = Array.from({ length: 205 }, (_, i) => ({
    _id: `ed-${String(i).padStart(3, '0')}`,
    doc: 'docs/x',
    ok: 1,
    at: `2026-12-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
    before: 'a',
    after: 'b',
  }))
  const closedSubs = Array.from({ length: 205 }, (_, i) => ({
    _id: `sub-${String(i).padStart(3, '0')}`,
    md: FULL_BUILD(`套${i}`),
    ok: -1,
    at: `2026-12-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
  }))
  const h = harness({ edits: closedEdits, subs: closedSubs })
  h.signIn('rev', 2, 'u-rev')

  const e1 = await h.as('rev', { a: 'edits' })
  assert.equal(e1.edits.length, 200)
  assert.equal(e1.more, 1)
  assert.ok(e1.nextCursor)
  const e2 = await h.as('rev', { a: 'edits', cursor: e1.nextCursor })
  assert.equal(e2.edits.length, 5)
  assert.equal(e2.more, 0)
  assert.equal(e2.nextCursor, null)
  assert.equal(new Set([...e1.edits, ...e2.edits].map((x) => x._id)).size, 205)

  const b1 = await h.as('rev', { a: 'boot', lite: 1 })
  assert.equal(b1.subs.length, 200)
  assert.equal(b1.more, 1)
  assert.ok(b1.nextCursor)
  const b2 = await h.as('rev', { a: 'boot', cursor: b1.nextCursor })
  assert.equal(b2.subs.length, 5)
  assert.equal(b2.more, 0)
  assert.equal(b2.nextCursor, null)
  assert.equal(new Set([...b1.subs, ...b2.subs].map((x) => x._id)).size, 205)
})

test('rec-schema whitelist in edits.js matches tools/authored.py::is_valid_field across sample paths', () => {
  const { execFileSync } = require('node:child_process')
  const { isValidPath, isNewLeaf } = require(path.join(root, 'functions/api/routes/edits.js'))
  const cases = [
    ['mechanics/item:1', 'details'],
    ['mechanics/item:1', 'enhanced/0/details'],
    ['mechanics/item:1', 'weaponTypes/1/details'],
    ['mechanics/set:222121557', 'source'],
    ['mechanics/item:1', 'database_details'],
    ['reviews/lgpig/item:1', 'reason_1'],
    ['reviews/lgpig/item:1', 'tier_reason'],
    ['reviews/lgpig/item:1', 'reason_4'],
    ['reviews/aegis/item:1', 'tier'],
    ['reviews/aegis/item:1', 'notes'],
    ['reviews/other/item:1', 'notes'],
    ['inventory-items/1', 'details'],
  ]
  const pyOut = JSON.parse(execFileSync('python3', ['-c', `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(root, 'tools'))})
import authored
cases = json.loads(sys.argv[1])
out = []
for r, p in cases:
    if not authored.is_rec_id(r):
        out.append(False)
    else:
        dom, _ = authored.parse_rec_id(r)
        out.append(authored.is_valid_field(dom, p))
print(json.dumps(out))
`, JSON.stringify(cases)], { encoding: 'utf8' }))
  cases.forEach(([rec, p], i) => {
    assert.equal(isValidPath(rec, p), pyOut[i], `schema mismatch on ${rec} ${p}`)
  })
  assert.equal(isNewLeaf('mechanics/item:1', 'enhanced/0/details'), false, 'nested 路径不得视为可新建叶子')
  assert.equal(isNewLeaf('mechanics/item:1', 'weaponTypes/1/details'), false, 'nested 路径不得视为可新建叶子')
  assert.equal(isNewLeaf('mechanics/item:1', 'details'), true)
})

test('nested mechanics fields cannot be created when absent or cleared when present, and lgpig reviews fold newlines', async () => {
  const recWithNested = 'mechanics/item:555'
  const recWithoutNested = 'mechanics/item:556'
  const h = harness({
    recs: [
      {
        _id: recWithNested,
        json: '{"details":"原正文","enhanced/0/details":"原增强说明"}',
        hash: digest('{"details":"原正文","enhanced/0/details":"原增强说明"}'),
      },
      {
        _id: recWithoutNested,
        json: '{"details":"无增强"}',
        hash: digest('{"details":"无增强"}'),
      },
      {
        _id: REC,
        json: '{"reason_1":"旧理由"}',
        hash: digest('{"reason_1":"旧理由"}'),
      },
    ],
  })
  h.signIn('ed', 1, 'u-ed')
  h.signIn('rev', 2, 'u-rev')

  // (a) Creating enhanced/0/details on a record without enhanced (existing rec OR non-existent rec) must fail
  assert.equal(
    (await h.as('ed', { a: 'chg', doc: 'keys/weapon-perks', rec: recWithoutNested, path: 'enhanced/0/details', before: '', after: '凭空新增' })).error,
    'bad path',
    '已有记录缺 nested 键时禁止新建 enhanced/0/details'
  )
  assert.equal(
    (await h.as('ed', { a: 'chg', doc: 'keys/weapon-perks', rec: 'mechanics/item:557', path: 'enhanced/0/details', before: '', after: '凭空新增' })).error,
    'bad path',
    '空记录禁止新建 enhanced/0/details'
  )

  // (b) Clearing an existing enhanced/0/details must fail with empty forbidden, while updating it succeeds
  assert.equal(
    (await h.as('ed', { a: 'chg', doc: 'keys/weapon-perks', rec: recWithNested, path: 'enhanced/0/details', before: '原增强说明', after: '' })).error,
    'empty forbidden',
    '清空已有 enhanced/0/details 必须报 empty forbidden'
  )
  const okNested = await h.as('ed', {
    a: 'chg', doc: 'keys/weapon-perks', rec: recWithNested, path: 'enhanced/0/details', before: '原增强说明', after: '新增强说明',
  })
  assert.equal(okNested.ok, 1)
  assert.equal((await h.as('rev', { a: 'emark', jobs: approvals(h, okNested.id) })).ok, 1)
  assert.equal(JSON.parse(h.store.recs.get(recWithNested).json)['enhanced/0/details'], '新增强说明')

  // (c) reviews/lgpig has prose: [] so newlines fold to \\\\
  const lgEdit = await h.as('ed', {
    a: 'chg', doc: 'keys/legendary-primary', rec: REC, path: 'reason_1', before: '旧理由', after: '第一行\n第二行',
  })
  assert.equal(lgEdit.ok, 1)
  assert.equal(h.store.edits.get(lgEdit.id).after, '第一行\\\\第二行')
})

test('multiple insert_after at the same anchor persist distinctly and apply in order via emark', async () => {
  const docMd = [
    '# 表格',
    '',
    '| 副本 | 首领 | 血量 |',
    '|---|---|---|',
    '| 甲本 | 一号 | 100 |',
    '| 乙本 | 二号 | 200 |',
  ].join('\n')
  const h = harness({
    docs: [{ _id: 'docs/boss-hp', md: docMd, hash: digest(docMd) }],
  })
  h.signIn('ed1', 1, 'u-ed1')
  h.signIn('rev', 2, 'u-rev')

  const batch = await h.as('ed1', {
    a: 'chg_batch',
    items: [
      { a: 'chg', doc: 'docs/boss-hp', op: 'insert_after', blk: 5, cell: -1, before: '| 乙本 | 二号 | 200 |', after: '| 丙本 | 三号 | 300 |' },
      { a: 'chg', doc: 'docs/boss-hp', op: 'insert_after', blk: 5, cell: -1, before: '| 乙本 | 二号 | 200 |', after: '| 丁本 | 四号 | 400 |' },
    ],
  })
  assert.equal(batch.ok, 1)
  assert.equal(batch.results.length, 2)
  assert.equal(batch.results[0].ok, 1)
  assert.equal(batch.results[1].ok, 1)
  assert.notEqual(batch.results[0].id, batch.results[1].id, '同一锚点多条 insert_after 必须生成独立待审记录')
  assert.equal(h.store.edits.size, 2)

  h.store.edits.get(batch.results[0].id).at = '2026-12-01T00:00:01.000Z'
  h.store.edits.get(batch.results[1].id).at = '2026-12-01T00:00:02.000Z'

  const editUpdate = await h.as('ed1', {
    a: 'chg',
    editId: batch.results[1].id,
    doc: 'docs/boss-hp',
    op: 'insert_after',
    blk: 5,
    cell: -1,
    before: '| 乙本 | 二号 | 200 |',
    after: '| 丁本 | 四号改 | 450 |',
  })
  assert.equal(editUpdate.ok, 1)
  assert.equal(editUpdate.id, batch.results[1].id, '显式传 editId 时应更新对应 insert_after 记录')
  assert.equal(h.store.edits.size, 2)
  h.store.edits.get(batch.results[1].id).at = '2026-12-01T00:00:02.000Z'

  const em = await h.as('rev', {
    a: 'emark',
    jobs: approvals(h, batch.results[1].id, batch.results[0].id),
  })
  assert.equal(em.ok, 1)
  const lines = h.store.docs.get('docs/boss-hp').md.split('\n')
  assert.deepEqual(lines.slice(4), [
    '| 甲本 | 一号 | 100 |',
    '| 乙本 | 二号 | 200 |',
    '| 丙本 | 三号 | 300 |',
    '| 丁本 | 四号改 | 450 |',
  ], '同锚点多条 insert_after 须按提交时间顺序紧跟锚点依次插入')

  const deleteInsertConflict = [
    edit('ins1', 5, '| 乙本 | 二号 | 200 |', '| 戊本 | 五号 | 500 |', { op: 'insert_after' }),
    edit('del1', 5, '| 乙本 | 二号 | 200 |', '', { op: 'delete' }),
  ]
  await rejectedBatch(reviewSeed(docMd, deleteInsertConflict), { jobs: jobs(deleteInsertConflict) })
})

test('same-row cell replace + insert_after succeed in one batch and sequentially via anchorRowMatches', async () => {
  const docMd = [
    '# 首领生命值',
    '',
    '## 突袭',
    '',
    '| 副本名称 | 首领名称 | 生命值 | 距离 |',
    '|---|---|---|---|',
    '| 最后一愿 | 被腐化的卡丽 | 299440 | 近 |',
    '|  | 被腐化的秋露·知 | 253511 | 近至中 |',
    '|  | 守塔人摩格斯 | 125126 | 近 |',
    '|  | 千语魅痕 | 170255 | 近 |',
    '| 众神殿 | 战争祭司 | 868185 | 中 |',
    '|  | 守塔人摩格斯 | 794380 | 近至中 |',
  ].join('\n')
  const anchor = { sect: '突袭', rowId: ['最后一愿', '千语魅痕'] }
  const setupBossBatch = async () => {
    const h = harness({ docs: [{ _id: 'docs/boss-hp', md: docMd, hash: digest(docMd) }] })
    h.signIn('ed1', 1, 'u-ed1')
    h.signIn('rev', 2, 'u-rev')
    const batch = await h.as('ed1', {
      a: 'chg_batch',
      items: [
        { a: 'chg', doc: 'docs/boss-hp', op: 'replace', blk: 9, cell: 2, before: '170255', after: '172000', anchor },
        { a: 'chg', doc: 'docs/boss-hp', op: 'insert_after', blk: 9, cell: -1, before: '|  | 千语魅痕 | 170255 | 近 |', after: '|  | 新增首领 | 180000 | 中 |', anchor },
      ],
    })
    return { h, batch }
  }

  // 1) Same batch: cell replace + insert_after on row 9 (千语魅痕)
  const { h: hSame, batch: b1 } = await setupBossBatch()
  assert.equal(b1.ok, 1)
  assert.equal(b1.results[0].ok, 1)
  assert.equal(b1.results[1].ok, 1)
  const emSame = await hSame.as('rev', {
    a: 'emark',
    jobs: approvals(hSame, ...b1.results.map((r) => r.id)),
  })
  assert.equal(emSame.ok, 1, '同批改格 + 下方插行不应自冲突')
  const linesSame = hSame.store.docs.get('docs/boss-hp').md.split('\n')
  assert.equal(linesSame[9], '|  | 千语魅痕 | 172000 | 近 |')
  assert.equal(linesSame[10], '|  | 新增首领 | 180000 | 中 |')

  // 2) Sequential: approve replace first, then pend(judge) & approve insert_after
  const { h: hSeq, batch: b2 } = await setupBossBatch()
  assert.equal((await hSeq.as('rev', { a: 'emark', jobs: approvals(hSeq, b2.results[0].id) })).ok, 1)
  const judged = await hSeq.as('rev', { a: 'pend', doc: 'docs/boss-hp', judge: 1 })
  const insPend = judged.pend.find((e) => e._id === b2.results[1].id)
  assert.equal(insPend.stale, false, '逐条先审改格后，同行 insert_after 不应被判 stale')
  assert.equal((await hSeq.as('rev', { a: 'emark', jobs: [{ id: insPend._id, ok: 1, version: insPend.version }] })).ok, 1)
  const linesSeq = hSeq.store.docs.get('docs/boss-hp').md.split('\n')
  assert.equal(linesSeq[9], '|  | 千语魅痕 | 172000 | 近 |')
  assert.equal(linesSeq[10], '|  | 新增首领 | 180000 | 中 |')

  // 3) Duplicate boss name across groups disambiguated by anchor.rowId
  const morgAnchor = { sect: '突袭', rowId: ['最后一愿', '守塔人摩格斯'] }
  const b3 = await hSeq.as('ed1', {
    a: 'chg_batch',
    items: [
      { a: 'chg', doc: 'docs/boss-hp', op: 'replace', blk: 8, cell: 2, before: '125126', after: '130000', anchor: morgAnchor },
      { a: 'chg', doc: 'docs/boss-hp', op: 'insert_after', blk: 8, cell: -1, before: '|  | 守塔人摩格斯 | 125126 | 近 |', after: '|  | 摩格斯后 | 131000 | 近 |', anchor: morgAnchor },
    ],
  })
  assert.equal((await hSeq.as('rev', { a: 'emark', jobs: approvals(hSeq, b3.results[0].id) })).ok, 1)
  assert.equal((await hSeq.as('rev', { a: 'emark', jobs: approvals(hSeq, b3.results[1].id) })).ok, 1)
  const linesMorg = hSeq.store.docs.get('docs/boss-hp').md.split('\n')
  assert.equal(linesMorg[8], '|  | 守塔人摩格斯 | 130000 | 近 |')
  assert.equal(linesMorg[9], '|  | 摩格斯后 | 131000 | 近 |')

  // 4) Non-table insert_after still enforces strict before matching
  const proseMd = '# 标题\n\n旧段文本\n'
  const hProse = harness({ docs: [{ _id: 'docs/example', md: proseMd, hash: digest(proseMd) }] })
  hProse.signIn('ed1', 1, 'u-ed1')
  hProse.signIn('rev', 2, 'u-rev')
  const pRep = await hProse.as('ed1', { a: 'chg', doc: 'docs/example', op: 'replace', blk: 2, cell: -1, before: '旧段文本', after: '改后文本' })
  const pIns = await hProse.as('ed1', { a: 'chg', doc: 'docs/example', op: 'insert_after', blk: 2, cell: -1, before: '旧段文本', after: '新增段落' })
  assert.equal((await hProse.as('rev', { a: 'emark', jobs: approvals(hProse, pRep.id) })).ok, 1)
  assert.equal((await hProse.as('rev', { a: 'emark', jobs: approvals(hProse, pIns.id) })).error, 'conflict')
})

test('merged table forbids deleting group-first row but allows deleting middle and last child rows', async () => {
  const docMd = [
    '# 首领生命值',
    '',
    '| 副本名称 | 首领名称 | 生命值 |',
    '|---|---|---|',
    '| 最后一愿 | 被腐化的卡丽 | 299440 |',
    '|  | 被腐化的秋露·知 | 253511 |',
    '|  | 守塔人摩格斯 | 125126 |',
    '|  | 千语魅痕 | 170255 |',
    '| 救赎花园 | 崇圣首脑 | 153455 |',
  ].join('\n')
  const h = harness({ docs: [{ _id: 'docs/boss-hp', md: docMd, hash: digest(docMd) }] })
  h.signIn('ed1', 1, 'u-ed1')
  h.signIn('rev', 2, 'u-rev')

  const delFirst = await h.as('ed1', {
    a: 'chg', doc: 'docs/boss-hp', op: 'delete', blk: 4, cell: -1,
    before: '| 最后一愿 | 被腐化的卡丽 | 299440 |', after: '',
  })
  assert.equal(delFirst.error, 'empty forbidden', '合并分组首行仍必须禁止直接删除')

  const delMid = await h.as('ed1', {
    a: 'chg', doc: 'docs/boss-hp', op: 'delete', blk: 5, cell: -1,
    before: '|  | 被腐化的秋露·知 | 253511 |', after: '',
  })
  assert.equal(delMid.ok, 1, '首列为空的中间行应允许删除')

  const delLast = await h.as('ed1', {
    a: 'chg', doc: 'docs/boss-hp', op: 'delete', blk: 7, cell: -1,
    before: '|  | 千语魅痕 | 170255 |', after: '',
  })
  assert.equal(delLast.ok, 1, '首列为空的末行应允许删除')

  const em = await h.as('rev', {
    a: 'emark',
    jobs: approvals(h, delMid.id, delLast.id),
  })
  assert.equal(em.ok, 1)
  assert.deepEqual(h.store.docs.get('docs/boss-hp').md.split('\n').slice(4), [
    '| 最后一愿 | 被腐化的卡丽 | 299440 |',
    '|  | 守塔人摩格斯 | 125126 |',
    '| 救赎花园 | 崇圣首脑 | 153455 |',
  ])
})

test('docs/pve-farming reorder rejects duplicate slugs on a card line and allows adding a new valid slug', async () => {
  const farmMd = [
    '# 刷取指南',
    '',
    '卡片：exotic-weapons、exotic-armors、legendary-primary',
  ].join('\n')
  const h = harness({ docs: [{ _id: 'docs/pve-farming', md: farmMd, hash: digest(farmMd) }] })
  h.signIn('ed1', 1, 'u-ed1')
  h.signIn('rev', 2, 'u-rev')

  const dup = await h.as('ed1', {
    a: 'chg', doc: 'docs/pve-farming', op: 'reorder', blk: 2, cell: -1,
    before: '卡片：exotic-weapons、exotic-armors、legendary-primary',
    after: '卡片：exotic-weapons、exotic-armors、exotic-weapons',
  })
  assert.equal(dup.error, 'bad reorder', '卡片行包含重复 slug 必须被拒')

  const addValid = await h.as('ed1', {
    a: 'chg', doc: 'docs/pve-farming', op: 'reorder', blk: 2, cell: -1,
    before: '卡片：exotic-weapons、exotic-armors、legendary-primary',
    after: '卡片：exotic-weapons、exotic-armors、legendary-primary、crafting',
  })
  assert.equal(addValid.ok, 1, '添加合法新 slug 应放行')
  assert.equal((await h.as('rev', { a: 'emark', jobs: approvals(h, addValid.id) })).ok, 1)
  assert.ok(h.store.docs.get('docs/pve-farming').md.includes('卡片：exotic-weapons、exotic-armors、legendary-primary、crafting'))
})

test('composite cursor pagination preserves all 220 rows across identical-at emark boundaries', async () => {
  const closedEdits = []
  for (let i = 0; i < 195; i++) {
    closedEdits.push({
      _id: `new-${String(i).padStart(3, '0')}`,
      doc: 'docs/x',
      ok: 1,
      at: `2026-12-02T${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`,
      before: 'a',
      after: 'b',
    })
  }
  const sameAt = '2026-12-01T12:00:00.000Z'
  for (let i = 0; i < 20; i++) {
    closedEdits.push({
      _id: `same-${String(i).padStart(2, '0')}`,
      doc: 'docs/x',
      ok: 1,
      at: sameAt,
      before: 'a',
      after: 'b',
    })
  }
  for (let i = 0; i < 5; i++) {
    closedEdits.push({
      _id: `old-${String(i).padStart(2, '0')}`,
      doc: 'docs/x',
      ok: -1,
      at: `2026-11-30T00:00:0${i}.000Z`,
      before: 'a',
      after: 'b',
    })
  }
  const closedSubs = closedEdits.map((e, i) => ({
    _id: `sub-${e._id}`,
    md: FULL_BUILD(`套${i}`),
    ok: -1,
    at: e.at,
  }))
  const h = harness({ edits: closedEdits, subs: closedSubs })
  h.signIn('rev', 2, 'u-rev')

  const e1 = await h.as('rev', { a: 'edits' })
  assert.equal(e1.edits.length, 200)
  assert.equal(e1.more, 1)
  assert.ok(e1.nextCursor.includes('|'), 'nextCursor 应为 <at>|<_id> 复合游标')
  const e2 = await h.as('rev', { a: 'edits', cursor: e1.nextCursor })
  assert.equal(e2.edits.length, 20)
  assert.equal(e2.more, 0)
  assert.equal(e2.nextCursor, null)
  const allEditIds = new Set([...e1.edits, ...e2.edits].map((x) => x._id))
  assert.equal(allEditIds.size, 220, '195 newer + 20 same-at + 5 older 必须返回全部 220 条不丢不重')

  const legacyPage = await h.as('rev', { a: 'edits', cursor: sameAt })
  assert.equal(legacyPage.edits.length, 5, '纯 <at> 旧游标应向后兼容仅返回严格早于 cursor 的记录')

  const b1 = await h.as('rev', { a: 'boot', lite: 1 })
  assert.equal(b1.subs.length, 200)
  assert.equal(b1.more, 1)
  assert.ok(b1.nextCursor.includes('|'))
  const b2 = await h.as('rev', { a: 'boot', cursor: b1.nextCursor })
  assert.equal(b2.subs.length, 20)
  assert.equal(b2.more, 0)
  assert.equal(b2.nextCursor, null)
  assert.equal(new Set([...b1.subs, ...b2.subs].map((x) => x._id)).size, 220)

  const { edits: editsFn } = require(path.join(root, 'functions/api/routes/edits.js'))
  const { boot: bootFn } = require(path.join(root, 'functions/api/routes/builds.js'))
  const makeLteCol = (items) => {
    const queryOf = (filter = {}, orders = [], skipN = 0, limitN = Infinity) => ({
      where: (f) => queryOf(f, orders, skipN, limitN),
      orderBy: (field, dir) => queryOf(filter, [...orders, [field, dir]], skipN, limitN),
      skip: (n) => queryOf(filter, orders, n, limitN),
      limit: (n) => queryOf(filter, orders, skipN, n),
      async get() {
        let rows = items.filter((r) => Object.entries(filter).every(([k, v]) => {
          if (v && typeof v === 'object' && '$ne' in v) return r[k] !== v.$ne
          if (v && typeof v === 'object' && '$lte' in v) return String(r[k] || '') <= v.$lte
          return r[k] === v
        }))
        if (orders.length) {
          rows = rows.slice().sort((a, b) => {
            for (const [k, dir] of orders) {
              const xa = String(a[k] || '')
              const xb = String(b[k] || '')
              if (xa !== xb) return (xa < xb ? -1 : 1) * (dir === 'desc' ? -1 : 1)
            }
            return 0
          })
        }
        return { data: rows.slice(skipN, skipN + limitN) }
      },
    })
    return queryOf()
  }
  const idxSrc = fs.readFileSync(path.join(root, 'functions/api/index.js'), 'utf8')
  const lteCmd = { neq: (v) => ({ $ne: v }), lte: (v) => ({ $lte: v }) }
  const cursorBox = { _: lteCmd }
  const cursorFns = ['cmpDesc', 'parseCursor', 'afterCursor', 'makeCursor', 'closedPage'].map((name) => {
    const m = new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^\\}`, 'm').exec(idxSrc)
    assert.ok(m, `functions/api/index.js missing ${name}`)
    return m[0]
  }).join('\n')
  vm.runInNewContext(`${cursorFns}\nObject.assign(this, { cmpDesc, parseCursor, afterCursor, makeCursor, closedPage });`, cursorBox)
  const lteCtx = {
    _: lteCmd,
    edits: makeLteCol(closedEdits),
    subs: makeLteCol(closedSubs),
    closedPage: cursorBox.closedPage,
    buildSummary: () => ({ name: 'x' }),
    sha1: digest,
  }
  const le1 = await editsFn(lteCtx, {})
  assert.equal(le1.edits.length, 200)
  assert.equal(le1.more, 1)
  const le2 = await editsFn(lteCtx, { cursor: le1.nextCursor })
  assert.equal(le2.edits.length, 20)
  assert.equal(le2.more, 0)
  assert.equal(new Set([...le1.edits, ...le2.edits].map((x) => x._id)).size, 220, 'CloudBase lte 路径也必须返回全部 220 条')

  const lb2 = await bootFn(lteCtx, { cursor: le1.nextCursor.replace('|', '|sub-') }, { uid: 'u', name: 'r', lv: 2 })
  assert.equal(lb2.subs.length, 20)
  assert.equal(lb2.more, 0)
})

test('boot and pull(heads) exclude prevMd, while landed and push clear prevMd', async () => {
  const docId = 'builds/s29-test/prev-check'
  const origMd = FULL_BUILD('旧配装', '原版')
  const dirtyMd = FULL_BUILD('旧配装', '脏改版')
  const pushedMd = FULL_BUILD('旧配装', '本机推版')
  const h = harness({
    docs: [{
      _id: docId,
      md: dirtyMd,
      prevMd: origMd,
      hash: digest(dirtyMd),
      landed: digest(origMd),
      at: '2026-12-01T00:00:00.000Z',
    }],
  })
  h.signIn('rev', 2, 'u-rev')

  const booted = await h.as('rev', { a: 'boot', lite: 1 })
  const bootDoc = booted.docs.find((d) => d._id === docId)
  assert.equal(Object.hasOwn(bootDoc, 'md'), false)
  assert.equal(Object.hasOwn(bootDoc, 'prevMd'), false, 'boot() 投影必须排除 prevMd')

  const pulled = await h.request({ a: 'pull', heads: 1, k: 'isolated-quality-token' })
  const headDoc = pulled.docs.find((d) => d._id === docId)
  assert.equal(Object.hasOwn(headDoc, 'md'), false)
  assert.equal(Object.hasOwn(headDoc, 'prevMd'), false, 'pull({heads:1}) 投影必须排除 prevMd')

  assert.equal(pulled.landedSnapshot, 2)
  assert.equal(headDoc.landedVersion, '')
  assert.equal((await h.request({ a: 'landed', id: docId, hash: digest(dirtyMd), baseLandedVersion: headDoc.landedVersion, k: 'isolated-quality-token' })).ok, 1)
  assert.equal(h.store.docs.get(docId).prevMd, '', 'landed() 后必须清空 prevMd')

  h.store.docs.get(docId).prevMd = origMd
  assert.equal((await h.request({ a: 'push', id: docId, md: pushedMd, k: 'isolated-quality-token' })).ok, 1)
  assert.equal(h.store.docs.get(docId).prevMd, '', 'push() 后必须清空 prevMd')
})

test('hardening: JSON null/primitive/array bodies return 400 bad action without TypeError', async () => {
  const h = harness()
  for (const raw of ['null', '123', '"hello"', 'true', '[1,2,3]']) {
    const res = await h.main({ httpMethod: 'POST', body: raw })
    assert.equal(res.statusCode, 400, `body=${raw} must return 400`)
    assert.equal(JSON.parse(res.body).error, 'bad action')
  }
})

test('hardening: chg and emark forbid targeting builds/* or invalid doc prefixes', async () => {
  const buildId = 'builds/s29-test/protected'
  const buildMd = FULL_BUILD('受保护配装', '原注解')
  const h = harness({
    docs: [{ _id: buildId, md: buildMd, hash: digest(buildMd) }],
    edits: [edit('bad-doc-edit', 0, '# 受保护配装', '# 篡改配装', { doc: buildId })],
  })
  h.signIn('ed', 1, 'u-ed')
  h.signIn('rev', 2, 'u-rev')

  const chgRes = await h.as('ed', { a: 'chg', doc: buildId, blk: 0, cell: -1, before: '# 受保护配装', after: '# 篡改' })
  assert.equal(chgRes.error, 'bad doc')
  const badPrefix = await h.as('ed', { a: 'chg', doc: 'other/foo', blk: 0, cell: -1, before: 'a', after: 'b' })
  assert.equal(badPrefix.error, 'bad doc')

  const emRes = await h.as('rev', { a: 'emark', jobs: approvals(h, 'bad-doc-edit') })
  assert.equal(emRes.error, 'bad doc')
  assert.equal(h.store.docs.get(buildId).md, buildMd)
  assert.equal(h.store.edits.get('bad-doc-edit').ok, 0)
})

test('S5 backend: rekey updates builds docs, boot preserves drop:1 ok:1 past 200 closed subs, rec-schema doc: rule, eds/push validation', async () => {
  const k = 'isolated-quality-token'
  const buildId = 'builds/s29-test/rekey-hunter'
  const buildMd = FULL_BUILD('重算配装', '测试')
  const h = harness({
    docs: [
      { _id: buildId, md: buildMd, hash: digest(buildMd), key: 'stale-doc-key' },
      { _id: 'docs/boss-hp', md: '# 首领', hash: digest('# 首领'), key: 'untouched' },
    ],
    subs: [
      { _id: 'sub-rekey', md: buildMd, ok: 0, key: 'stale-sub-key' },
    ],
  })
  const rekeyRes = await h.request({ a: 'rekey', k })
  assert.equal(rekeyRes.ok, 1)
  assert.equal(rekeyRes.n, 1)
  assert.equal(rekeyRes.docN, 1)
  assert.equal(rekeyRes.docTotal, 1)
  const expectedKey = h.fingerprint(buildMd)
  assert.equal(h.store.subs.get('sub-rekey').key, expectedKey)
  assert.equal(h.store.docs.get(buildId).key, expectedKey)
  assert.equal(h.store.docs.get('docs/boss-hp').key, 'untouched')

  // boot() must always include active drop:1 ok:1 markers even when >200 newer closed subs exist
  const closedSubs = Array.from({ length: 205 }, (_, i) => ({
    _id: `sub-c-${String(i).padStart(3, '0')}`,
    md: FULL_BUILD(`关单${i}`),
    ok: -1,
    at: `2026-12-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
  }))
  const oldDrop = {
    _id: 'drop-old',
    season: 's29-test',
    slug: 'old-drop',
    drop: 1,
    ok: 1,
    md: FULL_BUILD('老下线'),
    at: '2025-01-01T00:00:00.000Z',
  }
  const hBoot = harness({ subs: [...closedSubs, oldDrop] })
  hBoot.signIn('rev', 2, 'u-rev')
  const booted = await hBoot.as('rev', { a: 'boot', lite: 1 })
  assert.equal(booted.more, 1)
  assert.ok(booted.subs.some((s) => s._id === 'drop-old' && s.drop === 1 && s.ok === 1), 'active drop marker beyond row 200 must be returned')
  assert.equal(booted.subs.length, 201)

  // push() rejects non-builds/ id that fails DOC_ID
  const badPush = await h.request({ a: 'push', k, id: 'other/invalid', md: '# 测试' })
  assert.equal(badPush.error, 'bad doc')

  // eds(op:'set') rejects empty/whitespace name
  h.signIn('super', 4, 'u-super')
  const badName = await h.as('super', { a: 'eds', op: 'set', uid: 'u-new', name: '   ', lv: 1 })
  assert.equal(badName.error, 'bad name')

  // rec-schema "doc:keys/armor-sets" rule rejects clearing details on keys/armor-sets only
  const recId = 'mechanics/set:888'
  const hRec = recHarness({}, [], {
    docs: [{ _id: 'keys/armor-sets', md: '# 套装', hash: digest('# 套装') }],
  })
  hRec.store.recs.set(recId, recRow(hRec, { details: '套装效果' }, { _id: recId }))
  const armorClr = await hRec.request({ a: 'chg', doc: 'keys/armor-sets', rec: recId, path: 'details', before: '套装效果', after: '' })
  assert.equal(armorClr.error, 'empty forbidden')
  const otherClr = await hRec.request({ a: 'chg', doc: 'keys/exotic-weapon', rec: recId, path: 'details', before: '套装效果', after: '' })
  assert.equal(otherClr.ok, 1)
})

test('hardening: smark serializes new-build slug collisions via approvalClock and rechecks docs inside tx', async () => {
  const season = 's29-test', slug = 'race-hunter', targetId = `builds/${season}/${slug}`
  const b1 = FULL_BUILD('抢占甲', '甲')
  const b2 = FULL_BUILD('抢占乙', '乙')
  let fired = false
  const h = harness({
    subs: [
      { _id: 'sub-a', md: b1, ok: 0, drop: 0, key: 'k1' },
      { _id: 'sub-b', md: b2, ok: 0, drop: 0, key: 'k2' },
    ],
  }, {
    async query({ name, query }) {
      if (!fired && name === 'subs' && query.slug === slug && query.ok === 1) {
        fired = true
        const second = await h.request({ a: 'smark', id: 'sub-b', ok: 1, season, slug })
        assert.equal(second.ok, 1)
      }
    },
  })
  const first = await h.request({ a: 'smark', id: 'sub-a', ok: 1, season, slug })
  assert.equal(first.error, 'conflict', '并发抢注同一 slug 必须被 approvalClock 拦住')
  assert.equal(h.store.subs.get('sub-a').ok, 0)
  assert.equal(h.store.subs.get('sub-b').ok, 1)

  let insertedDoc = false
  const hDocRace = harness({
    subs: [{ _id: 'sub-c', md: b1, ok: 0, drop: 0, key: 'k1' }],
  }, {
    get({ name, id, tx, store }) {
      if (!insertedDoc && !tx && name === 'docs' && id === targetId) {
        insertedDoc = true
        store.docs.set(targetId, { _id: targetId, md: b2, hash: digest(b2) })
        return { data: [] }
      }
    },
  })
  const docRaceRes = await hDocRace.request({ a: 'smark', id: 'sub-c', ok: 1, season, slug })
  assert.equal(docRaceRes.error, 'slug 重了')
  assert.equal(hDocRace.store.subs.get('sub-c').ok, 0)

  let insertedLive = false
  const hRevRace = harness({
    subs: [{ _id: 'sub-live', md: b1, ok: 1, drop: 0, season, slug, key: 'k1' }],
  }, {
    get({ name, id, tx, store }) {
      if (!insertedLive && !tx && name === 'docs' && id === targetId) {
        insertedLive = true
        store.docs.set(targetId, { _id: targetId, md: b1, hash: digest(b1) })
        return { data: [] }
      }
    },
  })
  const revRaceRes = await hRevRace.request({ a: 'smark', id: 'sub-live', ok: 0 })
  assert.equal(revRaceRes.error, '已上站，请移至待下线')
  assert.equal(hRevRace.store.subs.get('sub-live').ok, 1)
})

test('rename and discard keep historical approvals frozen and route updates by the current document', async () => {
  const season = 's29-test', slug = 'rename-1', docId = `builds/${season}/${slug}`
  const oldMd = FULL_BUILD('旧名字', '旧')
  const newMd = FULL_BUILD('新名字', '新')
  const h = harness()
  const oldKey = h.fingerprint(oldMd), newKey = h.fingerprint(newMd)
  h.store.docs.set(docId, { _id: docId, md: oldMd, hash: digest(oldMd), landed: digest(oldMd), key: oldKey })
  h.store.subs.set('s-orig', { _id: 's-orig', md: oldMd, ok: 1, season, slug, key: oldKey })
  h.store.subs.set('s-upd', { _id: 's-upd', md: newMd, ok: 0, updates: 1, season, slug, key: newKey })
  assert.equal((await h.request({ a: 'smark', id: 's-upd', ok: 1 })).ok, 1)
  const submit = (md) => h.request({ a: 'sub', md }, false)
  assert.equal(h.store.docs.get(docId).key, newKey)
  assert.equal(h.store.subs.get('s-orig').key, oldKey)
  assert.equal((await submit(oldMd)).updates, 0)
  assert.equal((await submit(newMd)).updates, 1)
  h.signIn('author', 1, 'u-author')
  assert.equal((await h.as('author', { a: 'sub', md: newMd })).updates, 1)
  const discard = { a: 'bdiscard', id: docId, baseHash: digest(newMd), baseLanded: digest(oldMd) }
  assert.equal((await h.request(discard)).ok, 1)
  assert.equal(h.store.subs.get('s-upd').key, newKey)
  assert.equal((await submit(newMd + '再投')).updates, 0)
  assert.equal((await submit(oldMd + '再投')).updates, 1)
  const renewed = await h.as('author', { a: 'sub', md: newMd + '二稿' })
  assert.equal(renewed.updates, 0)
  const pending = [...h.store.subs.values()].find((s) => s.uid === 'u-author')
  assert.equal(pending.md, newMd + '二稿')
  assert.ok(!pending.updates && !pending.slug && !pending.season)
})

test('stale approved keys cannot hide a matching legacy document or a different unlanded approval', async () => {
  const h = harness()
  const season = 's29-test', original = FULL_BUILD('原名'), renamed = FULL_BUILD('改名')
  const key = h.fingerprint(original)
  const stale = { _id: 'a', season, slug: 'renamed', key, md: original, ok: 1 }
  h.store.subs.set('a', stale)
  h.store.docs.set(`builds/${season}/renamed`, { _id: `builds/${season}/renamed`, md: renamed })
  h.store.subs.set('b', { ...stale, _id: 'b', slug: 'unlanded' })
  const destination = async (md) => {
    assert.equal((await h.request({ a: 'sub', md }, false)).updates, 1)
    return [...h.store.subs.values()].find((s) => s.ok === 0 && s.md === md).slug
  }
  assert.equal(await destination(original), 'unlanded')
  h.store.docs.set(`builds/${season}/legacy`, { _id: `builds/${season}/legacy`, md: original })
  assert.equal(await destination(original + '修订'), 'legacy')
  assert.equal(await destination(renamed), 'renamed')
})

test('unpublished updates use the latest approved body per target, not a stale or superseded key', async () => {
  const season = 's29-test', slug = 'waiting', id = `builds/${season}/${slug}`
  const a = FULL_BUILD('旧名'), b = FULL_BUILD('新名')
  for (const history of ['stale key', 'newer date', 'same date']) {
    const h = harness()
    const old = { _id: 'old', season, slug, md: a, ok: 1, key: h.fingerprint(a), at: '1' }
    const latest = { ...old, md: b }
    if (history !== 'stale key') {
      h.store.subs.set(old._id, old)
      latest.key = h.fingerprint(b)
      latest.at = history === 'same date' ? '1' : '2'
      latest._id = history === 'same date' ? 'z' : 'a'
    }
    h.store.subs.set(latest._id, latest)
    assert.equal((await h.request({ a: 'sub', md: a }, false)).updates, 0, history)
    const stale = [...h.store.subs.values()].find(s => !s.ok)
    assert.equal((await h.request({ a: 'smark', id: stale._id, season, slug, ok: 1 })).error, 'slug 重了')
    assert.equal(h.store.docs.has(id), false)
    assert.equal((await h.request({ a: 'sub', md: b }, false)).updates, 1, history)
    const current = [...h.store.subs.values()].find(s => !s.ok && s.md === b)
    assert.equal((await h.request({ a: 'smark', id: current._id, ok: 1 })).ok, 1)
    assert.equal(h.store.docs.get(id).md, b)
  }
})

test('hardening: rpush empty baseHash is transactional', async () => {
  const KEY = 'isolated-quality-token'
  const recId = 'mechanics/item:9001'
  const recJson = '{"details":"初版"}'
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify([[recId, recJson, '']]))).toString('base64')
  const h = harness()
  assert.equal((await h.request({ a: 'rpush', k: KEY, gz })).ok, 1)
  assert.ok(h.calls.some((c) => c.op === 'begin'), 'rpush(baseHash="") 必须走 runTx')
  assert.equal((await h.request({ a: 'rpush', k: KEY, gz })).error, 'conflict')
})

function syncBuildWrites(pull, previous, theirs) {
  const { execFileSync } = require('node:child_process')
  assert.equal(pull.landedSnapshot, 2)
  const receipts = JSON.parse(execFileSync('python3', ['-B', '-c', `
import contextlib, io, json, pathlib, sys, tempfile
import sync
pull, previous, theirs = json.load(sys.stdin)
doc = pull['docs'][0]
key = doc['_id']
receipts = []
def respond(req, timeout):
    body = json.loads(req.data)
    action = body['a']
    if action == 'push':
        assert sync.on_disk()[key] == previous
        receipts.append(body)
        out = {'ok': 1, 'landedVersion': 'normalized'}
    elif action == 'landed':
        assert sync.sha1(sync.on_disk()[key]) == body['hash']
        receipts.append(body)
        out = {'ok': 1}
    elif action == 'pull':
        out = pull
    elif action == 'list':
        out = {'subs': []}
    else:
        raise AssertionError(action)
    return io.BytesIO(json.dumps(out).encode())

sync.urllib.request.urlopen = respond
sync.token = lambda: 'isolated-quality-token'
sync.sync_recs = lambda base: []
capability = pull.pop('landedSnapshot')
for version in (None, 1):
    if version:
        pull['landedSnapshot'] = version
    try:
        sync.api('pull', heads=1)
    except RuntimeError as e:
        assert '云函数' in str(e)
    else:
        raise AssertionError('an old cloud function would ignore the snapshot version')
pull['landedSnapshot'] = capability
with tempfile.TemporaryDirectory() as td, contextlib.redirect_stdout(io.StringIO()):
    sync.REFS = td
    sync.BASE = td + '/baseline.json'
    path = pathlib.Path(sync.path_of(key))
    path.parent.mkdir(parents=True)
    path.write_text(sync.as_source(key, previous), encoding='utf8')
    assert sync.on_disk()[key] == previous
    sync.baseline({key: sync.sha1(previous)})
    if theirs:
        sync.take_docs([key], False)
    else:
        assert sync.sync() == 0
    canonical = sync.db_form(key, sync.as_source(key, doc['md']))
    assert sync.on_disk()[key] == canonical
    assert sync.baseline()[key] == sync.sha1(canonical)
print(json.dumps(receipts))
`], { cwd: path.join(root, 'tools'), input: JSON.stringify([pull, previous, theirs]), encoding: 'utf8' }))
  return receipts
}

function syncBuildReceipt(pull, previous, theirs) {
  const receipts = syncBuildWrites(pull, previous, theirs)
  assert.equal(receipts.length, 1, `${theirs ? '--theirs' : 'sync'} 写盘后必须确认一次，即使恢复到上次 landed 的正文`)
  const ack = receipts[0]
  assert.equal(ack.baseLandedVersion, pull.docs[0].landedVersion)
  assert.equal(ack.hash, pull.docs[0].hash)
  return ack
}

test('sync: normalizing a remote edit reserves its version without moving the revert point until disk acknowledgement', async () => {
  const k = 'isolated-quality-token', id = 'builds/s29-test/normalize'
  const disk = FULL_BUILD('落盘') + '\n', raw = FULL_BUILD('库稿'), canonical = raw + '\n'
  const h = harness()
  assert.equal((await h.request({ a: 'push', k, id, md: disk, baseHash: '' })).ok, 1)
  assert.equal((await h.request({ a: 'bsave', id, baseHash: digest(disk), md: raw })).ok, 1)
  const pull = await h.request({ a: 'pull', k })
  const writes = syncBuildWrites(pull, disk, false)
  assert.deepEqual(writes.map(w => w.a), ['push', 'landed'])
  const [push, ack] = writes
  assert.equal(push.baseHash, digest(raw))
  assert.equal(push.baseLandedVersion, pull.docs[0].landedVersion)
  assert.equal(zlib.gunzipSync(Buffer.from(push.gz, 'base64')).toString(), canonical)
  const before = h.snapshot()
  for (const stale of [{ baseHash: digest(disk) }, { baseLandedVersion: '' }]) {
    assert.equal((await h.request({ ...push, ...stale })).error, 'conflict')
    assert.deepEqual(h.snapshot(), before)
  }

  const reserved = await h.request(push)
  assert.equal(reserved.ok, 1)
  assert.ok(reserved.landedVersion)
  assert.notEqual(reserved.landedVersion, push.baseLandedVersion)
  const pending = h.store.docs.get(id)
  assert.equal(pending.md, canonical)
  assert.equal(pending.landed, digest(disk))
  assert.equal(pending.prevMd, disk)
  assert.equal(pending.landingPending, true)
  assert.equal(pending.landedVersion, reserved.landedVersion)
  const interrupted = harness({ docs: [pending] })
  assert.equal((await interrupted.request({ a: 'bdiscard', id, baseHash: digest(canonical), baseLanded: digest(disk) })).ok, 1)
  assert.equal(interrupted.store.docs.get(id).md, disk)

  assert.equal(ack.baseLandedVersion, 'normalized')
  assert.equal(ack.hash, digest(canonical))
  assert.equal((await h.request({ ...ack, baseLandedVersion: push.baseLandedVersion })).error, 'conflict')
  assert.equal((await h.request({ ...ack, baseLandedVersion: reserved.landedVersion })).ok, 1)
  const done = h.store.docs.get(id)
  assert.equal(done.landed, digest(canonical))
  assert.equal(done.prevMd, '')
  assert.equal(done.landingPending, false)
  assert.notEqual(done.landedVersion, reserved.landedVersion)
})

test('sync and --theirs: bdiscard restores what reached disk even if a second edit beat landed', async () => {
  const k = 'isolated-quality-token'
  const id = 'builds/s29-test/landed-race'
  const v0 = FULL_BUILD('并发落盘', 'v0') + '\n'
  const v1 = FULL_BUILD('并发落盘', 'v1') + '\n'
  const v2 = FULL_BUILD('并发落盘', 'v2')
  const h = harness()
  assert.equal((await h.request({ a: 'push', k, id, md: v0 })).ok, 1)
  assert.equal((await h.request({ a: 'bsave', id, md: v1 })).ok, 1)
  const pull = await h.request({ a: 'pull', k })
  for (const theirs of [false, true]) {
    const ack = syncBuildReceipt(pull, v0, theirs)
    const replay = harness({ docs: pull.docs })
    assert.equal((await replay.request({ a: 'bsave', id, md: v2 })).ok, 1)
    assert.equal((await replay.request(ack)).ok, 1)
    const live = replay.store.docs.get(id)
    assert.equal(live.md, v2)
    assert.equal(live.landed, digest(v1))
    assert.equal(live.prevMd, v1)
    const discard = { a: 'bdiscard', id, baseHash: digest(v2), baseLanded: digest(v1) }
    assert.equal((await replay.request(discard)).hash, digest(v1))
    assert.equal(replay.store.docs.get(id).md, v1)
    assert.equal(replay.store.docs.get(id).prevMd, '')
  }
})

for (const theirs of [false, true]) {
  test(`${theirs ? '--theirs' : 'sync'}: writing A again after bdiscard fences the delayed B receipt`, async () => {
    const k = 'isolated-quality-token', id = 'builds/s29-test/rewrite-after-discard'
    const [a, b, c] = ['A', 'B', 'C'].map(text => FULL_BUILD('恢复原文', text) + '\n')
    const h = harness()
    const discard = async () => {
      const { hash, landed } = (await h.request({ a: 'pull', k, heads: 1 })).docs[0]
      assert.equal((await h.request({ a: 'bdiscard', id, baseHash: hash, baseLanded: landed })).ok, 1)
      assert.equal(h.store.docs.get(id).md, a)
    }
    assert.equal((await h.request({ a: 'push', k, id, md: a, baseHash: '' })).ok, 1)
    assert.equal((await h.request({ a: 'bsave', id, md: b, baseHash: digest(a) })).ok, 1)
    const delayed = syncBuildReceipt(await h.request({ a: 'pull', k }), a, false)
    await discard()

    const restored = await h.request({ a: 'pull', k })
    assert.equal(restored.docs[0].landed, digest(a))
    const ack = syncBuildReceipt(restored, b, theirs)
    assert.equal((await h.request(ack)).ok, 1)
    const before = h.snapshot()
    assert.equal((await h.request(delayed)).error, 'conflict')
    assert.deepEqual(h.snapshot(), before)

    assert.equal((await h.request({ a: 'bsave', id, md: c, baseHash: digest(a) })).ok, 1)
    await discard()
  })
}

test('each push and landed replaces the version even at the same hash; delayed receipts cannot move the revert point', async () => {
  const id = 'builds/s29-test/order', k = 'isolated-quality-token'
  const a = FULL_BUILD('初版'), b = FULL_BUILD('第二版'), c = FULL_BUILD('第三版'), d = FULL_BUILD('当前草稿')
  const h = harness()
  const push = { a: 'push', k, id, md: a }
  const version = async () => {
    const head = (await h.request({ a: 'pull', k, heads: 1 })).docs[0]
    assert.equal(typeof head.landedVersion, 'string')
    assert.ok(head.landedVersion)
    return head.landedVersion
  }
  assert.equal((await h.request(push)).ok, 1)
  assert.equal(h.store.docs.get(id).landed, digest(a))
  const first = await version()
  assert.equal((await h.request({ ...push, baseHash: digest(a) })).ok, 1)
  const base = await version()
  assert.notEqual(base, first)
  const receipt = (text, baseLandedVersion) => ({ a: 'landed', k, id, hash: digest(text), gz: gzipMd(text), baseLandedVersion })
  for (const invalid of [undefined, 0, null]) assert.equal((await h.request(receipt(a, invalid))).error, 'bad landed')
  assert.equal((await h.request(receipt(a, first))).error, 'conflict')
  assert.equal((await h.request(receipt(a, base))).ok, 1)
  const current = await version()
  assert.notEqual(current, base)
  for (const md of [b, c, d]) assert.equal((await h.request({ a: 'bsave', id, md })).ok, 1)
  const delayed = receipt(b, current)
  assert.equal((await h.request(receipt(c, current))).ok, 1)
  assert.notEqual(await version(), current)
  const before = h.snapshot()
  assert.equal((await h.request(delayed)).error, 'conflict')
  assert.deepEqual(h.snapshot(), before)
  assert.equal((await h.request({ a: 'bdiscard', id, baseHash: digest(d), baseLanded: digest(c) })).ok, 1)
  assert.equal(h.store.docs.get(id).md, c)
})

test('approving an update after deletion does not inherit the old document’s empty receipt version', async () => {
  const season = 's29-test', slug = 'recreated', id = `builds/${season}/${slug}`
  const k = 'isolated-quality-token'
  const original = FULL_BUILD('原稿'), replacement = FULL_BUILD('重建稿')
  const h = harness({
    docs: [{ _id: id, md: original, hash: digest(original), landed: digest(original) }],
    subs: [{ _id: 'revision', season, slug, md: replacement, ok: 0, updates: 1 }],
  })
  const delayed = { a: 'landed', k, id, hash: digest(original), gz: gzipMd(original), baseLandedVersion: '' }
  assert.equal((await h.request({ a: 'drop', k, id, baseHash: digest(original) })).ok, 1)
  assert.equal((await h.request({ a: 'smark', id: 'revision', ok: 1 })).ok, 1)
  assert.equal((await h.request(delayed)).error, 'conflict')
  const doc = h.store.docs.get(id)
  assert.equal(doc.md, replacement)
  assert.equal(doc.landed, '')
  assert.ok(doc.landedVersion)
  const ack = { a: 'landed', k, id, hash: doc.hash, baseLandedVersion: doc.landedVersion }
  assert.equal((await h.request(ack)).ok, 1)
  assert.equal(h.store.docs.get(id).landed, digest(replacement))
})

test('a save racing a landed-only update cannot erase the new revert point', async () => {
  const id = 'builds/s29-test/save-race'
  const v0 = FULL_BUILD('已落盘')
  const v1 = FULL_BUILD('首次编辑')
  const v2 = FULL_BUILD('二次编辑')
  let confirm = true
  const h = harness({
    docs: [{ _id: id, md: v1, hash: digest(v1), landed: digest(v0), prevMd: v0 }],
  }, {
    async get({ name }) {
      if (!confirm || name !== 'docs') return
      confirm = false
      const ack = await h.request({ a: 'landed', id, hash: digest(v1), baseLandedVersion: '', k: 'isolated-quality-token' })
      assert.equal(ack.ok, 1)
    },
  })
  const save = { a: 'bsave', id, md: v2, baseHash: digest(v1) }
  assert.equal((await h.request(save)).error, 'conflict')
  assert.equal((await h.request(save)).ok, 1)
  assert.equal((await h.request({ a: 'bdiscard', id, baseHash: digest(v2), baseLanded: digest(v1) })).hash, digest(v1))
  assert.equal(h.store.docs.get(id).md, v1)
})

test('landed refuses missing or corrupt snapshots and never commits half a revert point', async () => {
  const id = 'builds/s29-test/refuse'
  const orig = FULL_BUILD('原配装')
  const next = FULL_BUILD('改名')
  const ack = { a: 'landed', k: 'isolated-quality-token', id, hash: digest(next), baseLandedVersion: '' }
  const seed = { docs: [{ _id: id, md: orig, hash: digest(orig), landed: digest(orig) }] }
  const h = harness(seed)
  const start = h.snapshot()
  for (const bad of [{}, { gz: 'bad' }, { gz: gzipMd(orig) }, { gz: gzipMd(next), hash: digest(orig) },
    { gz: gzipMd('not markdown'), hash: digest('not markdown') }]) {
    assert.equal((await h.request({ ...ack, ...bad })).status, 400)
    assert.deepEqual(h.snapshot(), start)
  }
  const failed = harness(seed, { commit() { throw new Error('interrupted') } })
  assert.equal((await failed.request({ ...ack, gz: gzipMd(next) })).error, 'interrupted')
  assert.deepEqual(failed.snapshot(), start)
})

test('anonymous submissions deduplicate and enforce both caps behind signed-in submissions', async () => {
  const h = harness()
  const build = (note) => FULL_BUILD('同一套', note)
  const submit = (md) => h.request({ a: 'sub', md }, false)
  const key = h.fingerprint(build('初稿'))
  for (let i = 0; i < 501; i++) {
    const uid = `editor-${i}`
    h.store.subs.set(uid, { _id: uid, key, uid, md: build('登录稿'), ok: 0 })
  }
  for (const [i, fields] of [{}, { uid: '' }, { uid: null }].entries()) {
    const id = `old-${i}`
    h.store.subs.set(id, { _id: id, md: build(`旧稿${i}`), key, ok: 0, ...fields })
  }
  assert.equal((await submit(build('旧稿2'))).dup, 1)
  assert.match((await submit(build('第四稿'))).error, /待审投稿过多/)
  for (let i = 0; i < 196; i++) {
    const id = `pending-${i}`
    h.store.subs.set(id, { _id: id, key: id, ok: 0 })
  }
  h.store.subs.set('remove', { _id: 'remove', ok: 0, drop: 1 })
  h.store.subs.set('done', { _id: 'done', ok: 1 })
  assert.equal((await submit(FULL_BUILD('第200套'))).dup, 0)
  assert.match((await submit(FULL_BUILD('第201套'))).error, /待审投稿过多/)
  assert.equal((await submit(build('旧稿0'))).dup, 1)
  assert.equal((await h.request({ a: 'sdrop', id: 'old-1' })).ok, 1)
  assert.equal((await submit(build('替补稿'))).dup, 0)
  h.signIn('author', 1)
  assert.equal((await h.as('author', { a: 'sub', md: build('新登录稿') })).dup, 0)
})

test('concurrent anonymous submissions cannot both take the final slot', async () => {
  for (const global of [false, true]) {
    const h = harness()
    const name = '并发投稿'
    const key = h.fingerprint(FULL_BUILD(name))
    for (let i = 0; i < (global ? 199 : 2); i++) {
      const id = `pending-${i}`
      h.store.subs.set(id, { _id: id, key: global ? id : key, md: FULL_BUILD(name, id), ok: 0 })
    }
    const replies = await Promise.all([0, 1].map((i) => h.request({
      a: 'sub', md: FULL_BUILD(global ? name + i : name, `新稿${i}`),
    }, false)))
    assert.equal(replies.filter((r) => r.ok).length, 1)
    assert.match(replies.find((r) => !r.ok).error, /conflict|待审投稿过多/)
    assert.equal(h.store.subs.size, global ? 200 : 3)
  }
})

test('hardening: sub validates lacking(), uses persisted docs.key without full scan, and caps anonymous spam', async () => {
  const KEY = 'isolated-quality-token'
  const docId = 'builds/s29-test/indexed-key'
  const liveMd = FULL_BUILD('索引配装', '初版')
  const h = harness()
  assert.equal((await h.request({ a: 'push', k: KEY, id: docId, md: liveMd })).ok, 1)
  assert.equal(h.store.docs.get(docId).key, h.fingerprint(liveMd))

  assert.equal((await h.request({ a: 'sub', md: '# 缺字段\n推荐人：甲\n' }, false)).error, 'bad md')

  h.calls.length = 0
  const upd = await h.request({ a: 'sub', md: FULL_BUILD('索引配装', '新版') }, false)
  assert.equal(upd.ok, 1)
  assert.equal(upd.updates, 1)
  assert.equal(
    h.calls.some((c) => c.op === 'query' && c.name === 'docs' && c.field && c.field.md === true),
    false,
    '全部 docs 均已持久化 key 时不得回退全量扫 allBuildBodies()'
  )

  const exactDup = await h.request({ a: 'sub', md: FULL_BUILD('索引配装', '新版') }, false)
  assert.equal(exactDup.ok, 1)
  assert.equal(exactDup.dup, 1, '匿名重复提交相同正文应幂等去重')

  assert.equal((await h.request({ a: 'sub', md: FULL_BUILD('索引配装', '版2') }, false)).ok, 1)
  assert.equal((await h.request({ a: 'sub', md: FULL_BUILD('索引配装', '版3') }, false)).ok, 1)
  const overKey = await h.request({ a: 'sub', md: FULL_BUILD('索引配装', '版4') }, false)
  assert.match(overKey.error, /待审投稿过多/)

  const hCap = harness({
    subs: [
      ...Array.from({ length: 505 }, (_, i) => ({
        _id: `auth-${String(i).padStart(3, '0')}`, md: FULL_BUILD(`认证${i}`), key: `ak-${i}`, uid: `u-${i}`, ok: 0, drop: 0, at: '2026-12-01T00:00:00Z',
      })),
      ...Array.from({ length: 200 }, (_, i) => ({
        _id: `anon-${String(i).padStart(3, '0')}`, md: FULL_BUILD(`占位${i}`), key: `k-${i}`, ok: 0, drop: 0, at: '2026-12-01T00:00:00Z',
      })),
    ],
  })
  const overTotal = await hCap.request({ a: 'sub', md: FULL_BUILD('新投稿') }, false)
  assert.match(overTotal.error, /待审投稿过多/, '505 条已认证待审不得挤掉 200 条匿名配额限制')

  const crowdMd = FULL_BUILD('同键挤占', '匿名甲')
  const hCrowd = harness({
    subs: [
      ...Array.from({ length: 6 }, (_, i) => ({
        _id: `a-key-${i}`, md: FULL_BUILD('同键挤占', `认证${i}`), key: h.fingerprint(crowdMd), uid: `u-${i}`, ok: 0, drop: 0, at: '2026-12-01T00:00:00Z',
      })),
      { _id: 'z-anon-0', md: crowdMd, key: h.fingerprint(crowdMd), ok: 0, drop: 0, at: '2026-12-01T00:00:00Z' },
      { _id: 'z-anon-1', md: FULL_BUILD('同键挤占', '匿名乙'), key: h.fingerprint(crowdMd), ok: 0, drop: 0, at: '2026-12-01T00:00:00Z' },
      { _id: 'z-anon-2', md: FULL_BUILD('同键挤占', '匿名丙'), key: h.fingerprint(crowdMd), ok: 0, drop: 0, at: '2026-12-01T00:00:00Z' },
    ],
  })
  const dedupCrowd = await hCrowd.request({ a: 'sub', md: crowdMd }, false)
  assert.equal(dedupCrowd.ok, 1)
  assert.equal(dedupCrowd.dup, 1, '已认证同键待审不得导致匿名相同正文去重失效')
  const capCrowd = await hCrowd.request({ a: 'sub', md: FULL_BUILD('同键挤占', '匿名丁') }, false)
  assert.match(capCrowd.error, /待审投稿过多/, '已认证同键待审不得导致 ANON_KEY_CAP 失效')
})

test('hardening: eds whitelists op, requires integer lv, and runs inside transaction', async () => {
  const h = harness({ editors: [{ _id: 'u4', name: '四级', lv: 4 }, { _id: 'u2', name: '二级', lv: 2 }] })
  h.signIn('lv4', 4, 'u4')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'invalid', uid: 'u2', lv: 1 })).error, 'bad op')
  assert.equal((await h.as('lv4', { a: 'eds', op: '', uid: 'u2', lv: 1 })).error, 'bad op')
  assert.equal((await h.as('lv4', { a: 'eds', op: 'set', uid: 'u2', lv: 1.5 })).error, 'bad lv')
  h.calls.length = 0
  assert.equal((await h.as('lv4', { a: 'eds', op: 'set', uid: 'u2', lv: 3, name: '三级' })).ok, 1)
  assert.ok(h.calls.some((c) => c.op === 'begin' || c.op === 'commit'), 'eds 写操作必须走 runTx')
  assert.equal(h.store.editors.get('u2').lv, 3)
})

test('hardening: pend filters kind!=rec in DB before limit and paginates pendRecsOf past 500', async () => {
  const doc = 'keys/legendary-primary'
  const rec = 'reviews/lgpig/item:999767358'
  const closedRecEdits = Array.from({ length: 505 }, (_, i) => ({
    _id: `rec-done-${String(i).padStart(3, '0')}`,
    doc, rec, kind: 'rec', ok: 1,
    at: `2026-12-02T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
  }))
  const closedDocEdit = {
    _id: 'doc-done-old', doc, ok: 1, at: '2026-12-01T00:00:00.000Z', before: 'a', after: 'b',
  }
  const pendingRecEdits = Array.from({ length: 505 }, (_, i) => ({
    _id: `rec-pend-${String(i).padStart(3, '0')}`,
    doc, rec, path: 'tier', kind: 'rec', ok: 0, before: 'T1', after: `T${i}`, at: '2026-12-01T00:00:00.000Z',
  }))
  const h = harness({
    docs: [{ _id: doc, md: '# 页', hash: digest('# 页') }],
    edits: [...closedRecEdits, closedDocEdit, ...pendingRecEdits],
  })
  h.signIn('rev', 2, 'u-rev')
  const res = await h.as('rev', { a: 'pend', doc, stale: 1, recs: { [rec]: 'old' } })
  assert.equal(res.done.length, 1, '505 条 rec 已审记录不得挤掉文档已审记录')
  assert.equal(res.done[0]._id, 'doc-done-old')
  assert.equal(res.pend.length, 505, 'pendRecsOf 必须翻页拿齐超过 500 条待审记录')
})

test('hardening: who clamps JWT cache TTL to exp and caps cache size at 200', async () => {
  let fetchCount = 0
  const makeJwt = (expSec) => {
    const hdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
    const pay = Buffer.from(JSON.stringify({ sub: 'u1', exp: expSec })).toString('base64url')
    return `${hdr}.${pay}.sig`
  }
  const h = harness({ editors: [{ _id: 'u1', name: '一', lv: 1 }] }, {
    async fetch() {
      fetchCount++
      return { ok: true, status: 200, async json() { return { sub: 'u1' } } }
    },
  })
  const expiredJwt = makeJwt(Math.floor(Date.now() / 1000) - 10)
  assert.equal((await h.as(expiredJwt, { a: 'me' })).uid, 'u1')
  assert.equal((await h.as(expiredJwt, { a: 'me' })).uid, 'u1')
  assert.equal(fetchCount, 2, '已过期的 JWT exp 不得写入缓存')

  const validJwt = makeJwt(Math.floor(Date.now() / 1000) + 60)
  assert.equal((await h.as(validJwt, { a: 'me' })).uid, 'u1')
  assert.equal((await h.as(validJwt, { a: 'me' })).uid, 'u1')
  assert.equal(fetchCount, 3, '有效 JWT 应命中缓存')

  for (let i = 0; i < 210; i++) {
    const tok = makeJwt(Math.floor(Date.now() / 1000) + 300 + i)
    assert.equal((await h.as(tok, { a: 'me' })).uid, 'u1')
  }
  const prevFetches = fetchCount
  assert.equal((await h.as(validJwt, { a: 'me' })).uid, 'u1')
  assert.equal(fetchCount, prevFetches + 1, '超过 200 条后最早缓存的令牌应被淘汰')
})

test('hardening: sync.py _rec_plan cleared {}, path_of whitelist, docs_in_db more guard, and take_docs --mine CAS order', () => {
  const { execFileSync } = require('node:child_process')
  const out = execFileSync('python3', ['-B', '-c', `
import json, os, pathlib, sys, tempfile
from unittest import mock
import sync

# 1. path_of whitelist & symlink check
for bad in ('other/foo', 'builds/badseason/slug', 'docs/a/b', 'builds/s29-test/BadSlug', '../escape'):
    try:
        sync.path_of(bad)
        raise AssertionError('should reject ' + bad)
    except RuntimeError as e:
        assert 'references/ 外面' in str(e)

with tempfile.TemporaryDirectory() as td:
    root = pathlib.Path(td).resolve()
    refs = root / 'references'
    (refs / 'docs').mkdir(parents=True)
    outside = root / 'outside.md'
    outside.write_text('secret', encoding='utf-8')
    os.symlink(outside, refs / 'docs' / 'link.md')
    with mock.patch.object(sync, 'REFS', str(refs)):
        try:
            sync.path_of('docs/link')
            raise AssertionError('symlink escape should fail')
        except RuntimeError:
            pass

# 2. docs_in_db fails loud when more=1
with mock.patch.object(sync, 'api', return_value={'docs': [], 'more': 1}):
    try:
        sync.docs_in_db(heads=True)
        raise AssertionError('more=1 should raise')
    except RuntimeError:
        pass

# 3. _rec_plan handles remote cleared {} record without false rdrop or stuck
with tempfile.TemporaryDirectory() as td:
    root = pathlib.Path(td)
    for rel in (
        'catalog/items.json', 'catalog/perks.json', 'catalog/traits.json',
        'catalog/stats.json', 'catalog/sets.json',
        'catalog/lookup/stat-groups.json', 'catalog/lookup/plug-sets.json',
        'catalog/lookup/socket-types.json',
        'authored/entities.json', 'authored/reviews/lgpig.json',
    ):
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text('{}\\n', encoding='utf-8')
    (root / 'catalog/items.json').write_text(json.dumps({'100': {'itemType': 3, 'i18n': {'zh-CN': {'name': '枪'}}}}), encoding='utf-8')
    rid = 'reviews/lgpig/item:100'
    db_rec = {rid: '{}'}
    base = {rid: sync.EMPTY_REC_HASH}
    calls = []
    def fake_api(action, **kw):
        calls.append(action)
        if action == 'rpull':
            rows = [{'_id': k, 'hash': sync.sha1(v), 'json': v, 'landed': sync.sha1(v)} for k, v in db_rec.items()]
            return {'recs': rows, 'more': 0}
        if action == 'rlanded':
            return {'ok': 1}
        raise AssertionError('unexpected ' + action)
    with mock.patch.object(sync, '_data_root', return_value=str(root)), \\
         mock.patch.object(sync, 'api', side_effect=fake_api), \\
         mock.patch.object(sync, 'baseline', side_effect=lambda save=None: base):
        assert sync.sync_recs(base) == []
        assert 'rdrop' not in calls
        db_rec[rid] = sync.facts.canon({'notes': '回填'})
        assert sync.sync_recs(base) == []
        assert base[rid] == sync.sha1(db_rec[rid])

# 4. take_docs --mine: doc_id in disk marks drop ok=-1 before push CAS; missing disk drops with targets directly
doc_id = 'builds/s29-test/cas-order'
subs = [{'_id': 'd1', 'ok': 1, 'drop': 1, 'season': 's29-test', 'slug': 'cas-order', 'md': '# a'}]
seen = []
def mark_then_push_api(action, **kw):
    seen.append(action)
    if action == 'pull':
        return {'docs': [{'_id': doc_id, 'hash': 'h1', 'landed': 'h1'}], 'more': 0}
    if action == 'list':
        return {'subs': subs}
    if action == 'mark':
        return {'ok': 1}
    if action == 'push':
        assert kw.get('baseHash') == 'h1'
        return {'ok': 1}
    raise AssertionError('unexpected ' + action)
with mock.patch.object(sync, 'api', side_effect=mark_then_push_api), \\
     mock.patch.object(sync, 'on_disk', return_value={doc_id: '# local'}), \\
     mock.patch.object(sync, 'baseline', return_value={doc_id: 'h0'}), \\
     mock.patch.object(sync, 'path_of', return_value='/tmp/nonexistent.json'):
    sync.take_docs([doc_id], True)
assert seen == ['pull', 'list', 'mark', 'push']

seen2 = []
def drop_direct_api(action, **kw):
    seen2.append((action, kw))
    if action == 'pull':
        return {'docs': [{'_id': doc_id, 'hash': 'h1', 'landed': 'h1'}], 'more': 0}
    if action == 'list':
        return {'subs': subs}
    if action == 'drop':
        return {'ok': 1}
    raise AssertionError('unexpected ' + action)
with mock.patch.object(sync, 'api', side_effect=drop_direct_api), \\
     mock.patch.object(sync, 'on_disk', return_value={}), \\
     mock.patch.object(sync, 'baseline', return_value={doc_id: 'h0'}), \\
     mock.patch.object(sync, 'path_of', return_value='/tmp/nonexistent.json'):
    sync.take_docs([doc_id], True)
assert [a for a, _ in seen2] == ['pull', 'list', 'drop']
print('OK')
`], { cwd: path.join(root, 'tools'), encoding: 'utf8' })
  assert.equal(out.trim().split('\n').pop(), 'OK')
})

test('bdrop requires lv>=2, writes ok=1 directly with approvalClock, is idempotent, and sbatch enforces no-approve batching', async () => {
  const idA = 'builds/s29-test/a-hunter'
  const idB = 'builds/s29-test/b-titan'
  const mdA = FULL_BUILD('配装甲')
  const mdB = FULL_BUILD('配装乙')
  const mdB2 = FULL_BUILD('配装乙', '线上脏改')
  const h = harness({
    editors: [
      { _id: 'ed1', name: '编辑甲', lv: 1 },
      { _id: 'rev1', name: '审核乙', lv: 2 },
    ],
    docs: [
      { _id: idA, md: mdA, hash: digest(mdA), landed: digest(mdA) },
      { _id: idB, md: mdB2, hash: digest(mdB2), landed: digest(mdB), prevMd: mdB },
    ],
    subs: [
      { _id: 'w1', md: mdA, key: 'k-w1', ok: 0, drop: 0, at: '2026-01-01T00:00:00.000Z' },
      { _id: 'w2', md: mdB, key: 'k-w2', ok: 0, drop: 0, at: '2026-01-01T00:00:01.000Z' },
      { _id: 'p1', md: mdA, key: 'k-p1', ok: 1, drop: 0, season: 's29-test', slug: 'c-warlock', at: '2026-01-01T00:00:02.000Z' },
      { _id: 'n1', md: mdB, key: 'k-n1', ok: -1, drop: 0, at: '2026-01-01T00:00:03.000Z' },
    ],
  })
  h.signIn('tok-ed1', 1, 'ed1')
  h.signIn('tok-rev1', 2, 'rev1')

  assert.equal((await h.as('tok-ed1', { a: 'bdrop', id: idA })).error, 'no permission', 'lv=1 不得直接下线')
  assert.equal((await h.as('tok-ed1', { a: 'sbatch', op: 'bdrop', items: [{ id: idA }] })).error, 'no permission')

  const d1 = await h.as('tok-rev1', { a: 'bdrop', id: idA })
  assert.equal(d1.ok, 1)
  const dropRec = h.store.subs.get(d1.id)
  assert.equal(dropRec.drop, 1)
  assert.equal(dropRec.ok, 1, 'bdrop 应直接写 ok=1 进入待下线，不进待审')
  assert.equal(dropRec.okBy, h.store.editors.get('rev1').name)
  const clockIdA = 'approvals-' + digest(idA)
  assert.equal(h.store.counters.get(clockIdA)?.version, 1, '首次 bdrop 必须推进 approvalClock')

  const d2 = await h.as('tok-rev1', { a: 'bdrop', id: idA })
  assert.equal(d2.id, d1.id, '重复 bdrop 应幂等复用同一记录，不产生双行')
  assert.equal(h.store.counters.get(clockIdA)?.version, 2, '重复 bdrop 亦须推进 approvalClock')

  assert.equal((await h.as('tok-rev1', { a: 'sbatch', op: 'approve', items: [{ id: 'w1' }] })).error, 'bad op', 'sbatch 禁止任何批量通过动作')
  assert.equal((await h.as('tok-rev1', { a: 'sbatch', op: 'reject', items: [] })).error, 'bad batch')
  assert.equal((await h.as('tok-rev1', {
    a: 'sbatch',
    op: 'reject',
    items: Array.from({ length: 31 }, (_, i) => ({ id: 'x' + i })),
  })).error, 'bad batch', '超过 30 条须拒绝')

  const rejRes = await h.as('tok-rev1', {
    a: 'sbatch',
    op: 'reject',
    items: [
      { id: 'w1', baseHash: digest(mdA) },
      { id: 'w2', baseHash: 'wrong-hash' },
      { id: 'w1' },
    ],
  })
  assert.equal(rejRes.ok, 1)
  assert.equal(rejRes.results[0].ok, 1)
  assert.equal(rejRes.results[1].ok, 0)
  assert.equal(rejRes.results[1].error, 'conflict')
  assert.equal(rejRes.results[2].ok, 0)
  assert.equal(rejRes.results[2].error, 'bad id')
  assert.equal(h.store.subs.get('w1').ok, -1)
  assert.equal(h.store.subs.get('w2').ok, 0)

  const reopenRes = await h.as('tok-rev1', {
    a: 'sbatch',
    op: 'reopen',
    items: [{ id: 'p1' }, { id: 'n1' }],
  })
  assert.deepEqual(reopenRes.results.map((r) => r.ok), [1, 1])
  assert.equal(h.store.subs.get('p1').ok, 0)
  assert.equal(h.store.subs.get('n1').ok, 0)

  const undropRes = await h.as('tok-rev1', {
    a: 'sbatch',
    op: 'undrop',
    items: [{ id: d1.id }],
  })
  assert.deepEqual(undropRes.results.map((r) => r.ok), [1])
  assert.equal(h.store.subs.has(d1.id), false, 'batch undrop 应删除 drop 记录')
  assert.equal(h.store.counters.get(clockIdA)?.version, 3, 'undrop 必须推进 approvalClock')

  const bdiscardRes = await h.as('tok-rev1', {
    a: 'sbatch',
    op: 'bdiscard',
    items: [{ id: idB, baseHash: digest(mdB2), baseLanded: digest(mdB) }],
  })
  assert.deepEqual(bdiscardRes.results.map((r) => r.ok), [1])
  assert.equal(h.store.docs.get(idB).md, mdB)

  const delRes = await h.as('tok-rev1', {
    a: 'sbatch',
    op: 'sdrop',
    items: [{ id: 'w1' }, { id: 'w2' }],
  })
  assert.deepEqual(delRes.results.map((r) => r.ok), [1, 1])
  assert.equal(h.store.subs.has('w1'), false)
  assert.equal(h.store.subs.has('w2'), false)
})

test('sbatch(reject) rejects concurrent approval via baseOk and bdrop refuses reviving a deleted legacy drop id', async () => {
  const season = 's29-test', slug = 'race-hunter', id = `builds/${season}/${slug}`
  const bodyMd = FULL_BUILD('竞态配装')

  // 1. Concurrent approval between sbatch('reject') dispatch and smark tx must conflict
  const hRej = harness({
    subs: [{ _id: 'sub-race', md: bodyMd, key: 'k-race', ok: 0, drop: 0, at: '2026-01-01T00:00:00.000Z' }],
  }, {
    async get({ name, id: docId, tx }) {
      if (!tx && name === 'subs' && docId === 'sub-race') {
        const cur = hRej.store.subs.get('sub-race')
        if (cur && cur.ok === 0) {
          cur.ok = 1
          cur.season = season
          cur.slug = slug
        }
      }
    },
  })
  hRej.signIn('rev', 2, 'u-rev')
  const rejOut = await hRej.as('rev', {
    a: 'sbatch',
    op: 'reject',
    items: [{ id: 'sub-race', baseHash: digest(bodyMd) }],
  })
  assert.equal(rejOut.results[0].ok, 0)
  assert.equal(rejOut.results[0].error, 'conflict')
  assert.equal(hRej.store.subs.get('sub-race').ok, 1, '并发已通过的投稿不得被 sbatch(reject) 覆写为驳回')

  // 2. Legacy random-id drop deleted concurrently before bdrop tx must conflict instead of reviving legacy id
  let raced = false
  const hDrop = harness({
    docs: [{ _id: id, md: bodyMd, hash: digest(bodyMd), landed: digest(bodyMd) }],
    subs: [{ _id: 'legacy-drop-id', drop: 1, ok: 1, season, slug, md: bodyMd, at: '2026-01-01T00:00:00.000Z' }],
  }, {
    async query({ name, query }) {
      if (!raced && name === 'subs' && query.drop === 1) {
        raced = true
        // Simulate concurrent undrop deleting legacy-drop-id, followed by a fresh canonical bdrop
        hDrop.store.subs.delete('legacy-drop-id')
        hDrop.store.subs.set('drop-' + digest(id), {
          _id: 'drop-' + digest(id), drop: 1, ok: 1, season, slug, md: bodyMd, at: '2026-01-01T00:00:01.000Z',
        })
      }
    },
  })
  hDrop.signIn('rev', 2, 'u-rev')
  const dropRace = await hDrop.as('rev', { a: 'bdrop', id })
  assert.equal(dropRace.error, 'conflict', '旧随机 _id 已被删时不得在事务内复活，防止出现双行待下线')
  assert.equal(hDrop.store.subs.has('legacy-drop-id'), false)
  assert.equal(hDrop.store.subs.size, 1)
})

test('sdrop and reopen enforce concurrent CAS via baseOk and baseHash across all 4 race scenarios', async () => {
  const md1 = FULL_BUILD('竞态配装一', '初稿')
  const md2 = FULL_BUILD('竞态配装一', '改稿')
  const h1 = digest(md1)
  const season = 's29-test'

  // (a) no -> approve -> sbatch(reopen with baseOk:-1) rejected
  const hA = harness({
    subs: [{ _id: 'sub-a', md: md1, key: 'k-a', ok: -1, drop: 0, at: '2026-01-01T00:00:00.000Z' }],
  })
  hA.signIn('rev', 2, 'u-rev')
  assert.equal((await hA.as('rev', { a: 'smark', id: 'sub-a', ok: 1, season, slug: 'race-a' })).ok, 1)
  const resA = await hA.as('rev', {
    a: 'sbatch',
    op: 'reopen',
    items: [{ id: 'sub-a', baseOk: -1, baseHash: h1 }],
  })
  assert.equal(resA.results[0].ok, 0)
  assert.equal(resA.results[0].error, 'conflict')
  assert.equal(hA.store.subs.get('sub-a').ok, 1, '已并发通过的投稿不得被旧驳回视图的 reopen 退回')

  // (b) pass -> reject -> sbatch(reopen with baseOk:1) rejected
  const hB = harness({
    subs: [{ _id: 'sub-b', md: md1, key: 'k-b', ok: 1, drop: 0, season, slug: 'race-b', at: '2026-01-01T00:00:00.000Z' }],
  })
  hB.signIn('rev', 2, 'u-rev')
  assert.equal((await hB.as('rev', { a: 'smark', id: 'sub-b', ok: -1 })).ok, 1)
  const resB = await hB.as('rev', {
    a: 'sbatch',
    op: 'reopen',
    items: [{ id: 'sub-b', baseOk: 1, baseHash: h1 }],
  })
  assert.equal(resB.results[0].ok, 0)
  assert.equal(resB.results[0].error, 'conflict')
  assert.equal(hB.store.subs.get('sub-b').ok, -1, '已并发驳回的投稿不得被旧通过视图的 reopen 覆写')

  // (c) no -> reopen+ssave -> sbatch(sdrop with baseOk:-1, baseHash) rejected & record intact
  const hC = harness({
    subs: [{ _id: 'sub-c', md: md1, key: 'k-c', ok: -1, drop: 0, at: '2026-01-01T00:00:00.000Z' }],
  })
  hC.signIn('rev', 2, 'u-rev')
  assert.equal((await hC.as('rev', { a: 'smark', id: 'sub-c', ok: 0 })).ok, 1)
  assert.equal((await hC.as('rev', { a: 'ssave', id: 'sub-c', md: md2, baseOk: 0, baseHash: h1 })).ok, 1)
  const resC = await hC.as('rev', {
    a: 'sbatch',
    op: 'sdrop',
    items: [{ id: 'sub-c', baseOk: -1, baseHash: h1 }],
  })
  assert.equal(resC.results[0].ok, 0)
  assert.equal(resC.results[0].error, 'conflict')
  assert.equal(hC.store.subs.get('sub-c')?.ok, 0)
  assert.equal(hC.store.subs.get('sub-c')?.md, md2, '已撤回并改稿的记录不得被旧驳回视图的 sdrop 误删')

  // (d) wait -> ssave -> sbatch(sdrop with baseOk:0, baseHash) rejected & record intact
  const hD = harness({
    subs: [{ _id: 'sub-d', md: md1, key: 'k-d', ok: 0, drop: 0, at: '2026-01-01T00:00:00.000Z' }],
  })
  hD.signIn('rev', 2, 'u-rev')
  assert.equal((await hD.as('rev', { a: 'ssave', id: 'sub-d', md: md2, baseOk: 0, baseHash: h1 })).ok, 1)
  const resD = await hD.as('rev', {
    a: 'sbatch',
    op: 'sdrop',
    items: [{ id: 'sub-d', baseOk: 0, baseHash: h1 }],
  })
  assert.equal(resD.results[0].ok, 0)
  assert.equal(resD.results[0].error, 'conflict')
  assert.equal(hD.store.subs.get('sub-d')?.md, md2, '已改稿的待审记录不得被旧 baseHash 的 sdrop 误删')

  // Invalid baseOk rejected on both reopen and sdrop
  const badReopen = await hD.as('rev', { a: 'sbatch', op: 'reopen', items: [{ id: 'sub-d', baseOk: 0 }] })
  assert.equal(badReopen.results[0].error, 'bad baseOk')
  assert.equal((await hD.as('rev', { a: 'sdrop', id: 'sub-d', baseOk: 1 })).error, 'bad baseOk')
  for (const bad of [null, '', false, true, []]) {
    assert.equal((await hD.as('rev', { a: 'sdrop', id: 'sub-d', baseOk: bad })).error, 'bad baseOk')
    assert.equal((await hD.as('rev', { a: 'smark', id: 'sub-d', ok: -1, baseOk: bad })).error, 'bad baseOk')
  }
  assert.equal(hD.store.subs.has('sub-d'), true)
})
