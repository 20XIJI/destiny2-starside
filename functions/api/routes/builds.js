'use strict'

const crypto = require('crypto')
const { editVersion, buildRevision } = require('./edits.js')

const BUILD_ID_RE = /^builds\/([^/]+)\/([^/]+)$/
const ANON_KEY_CAP = 3
const ANON_PEND_CAP = 200
const MAX_BUILD_BATCH = 30

function stripSubBody(ctx, s) {
  const { md, ...rest } = s
  return { ...rest, meta: ctx.buildSummary(md || ''), hash: ctx.sha1(String(md || '')) }
}

function buildText(ctx, raw, draft = false) {
  const md = String(raw || '')
  if (!md.startsWith('# ') || md.length > ctx.MAX_MD || (!draft && ctx.lacking(md).length)) throw new Error('bad md')
  return md
}

async function applyLike(ctx, id, actor, seq, before, on) {
  return ctx.runTx(async (tx) => {
    const receiptId = crypto.createHash('sha256').update(id + ':' + actor).digest('hex')
    const receipt = tx.collection('counters').doc('like-' + receiptId)
    const prior = ctx.checked(await receipt.get()).data
    if (prior && seq === prior.seq) {
      if (prior.on !== on) throw new Error('operation mismatch')
      return
    }
    if (seq !== (prior ? prior.seq + 1 : 1) || (prior && prior.on !== before)) {
      throw new Error('stale operation')
    }
    const doc = tx.collection('likes').doc(id)
    const current = ctx.checked(await doc.get()).data
    const n = Math.max(0, (current ? current.n : 0) + (on ? 1 : -1))
    if (current) {
      if (ctx.checked(await doc.set({ n })).updated !== 1) throw new Error('conflict')
    } else {
      ctx.checked(await doc.create({ n }))
    }
    if (prior) {
      if (ctx.checked(await receipt.set({ seq, on })).updated !== 1) throw new Error('conflict')
    } else {
      ctx.checked(await receipt.create({ seq, on }))
    }
  })
}

async function boot(ctx, body, me) {
  const meOut = { uid: me.uid, name: me.name, lv: me.lv }
  if (me.lv < 1) return { me: meOut }
  if (body && body.cursor) {
    const page = await ctx.closedPage(ctx.subs, String(body.cursor))
    return {
      me: meOut,
      subs: page.rows.map((s) => stripSubBody(ctx, s)),
      more: page.more,
      nextCursor: page.nextCursor,
    }
  }
  const [docRes, subWait, subClosed, subDrops, editWait, stale] = await Promise.all([
    ctx.allDocs(ctx.docs.field({ md: false, prevMd: false }), 500),
    ctx.allDocs(ctx.subs.where({ ok: 0 }), 500),
    ctx.closedPage(ctx.subs, ''),
    ctx.allDocs(ctx.subs.where({ drop: 1, ok: 1 }), 500),
    ctx.allDocs(ctx.edits.where({ ok: 0 }), 500),
    me.lv >= 2 && !body.lite ? ctx.shopStale() : Promise.resolve(null),
  ])
  if (stale) meOut.stale = stale
  const needBodies = docRes.data.some((d) => d._id.startsWith('builds/') && !(d.meta && typeof d.meta === 'object' && d.meta.name !== undefined))
  const mds = needBodies ? await ctx.allBuildBodies() : {}
  const docList = docRes.data.map((d) => {
    if (!d._id.startsWith('builds/')) return d
    if (d.meta && typeof d.meta === 'object' && d.meta.name !== undefined) return d
    return mds[d._id] === undefined ? d : { ...d, meta: ctx.buildSummary(mds[d._id]) }
  })
  const seenSubs = new Set()
  const subList = []
  for (const s of subWait.data.concat(subClosed.rows, subDrops.data)) {
    if (seenSubs.has(s._id)) continue
    seenSubs.add(s._id)
    subList.push(stripSubBody(ctx, s))
  }
  const more = (docRes.more || subWait.more || subClosed.more || subDrops.more || editWait.more) ? 1 : 0
  for (const e of editWait.data) e.version = editVersion(e)
  return { me: meOut, docs: docList, subs: subList, edits: editWait.data, more, nextCursor: subClosed.nextCursor }
}

async function getBody(ctx, body) {
  const kind = String(body.kind || '')
  const id = String(body.id || '')
  if (kind === 'doc') {
    if (!BUILD_ID_RE.test(id)) throw new Error('bad id')
    const cur = (await ctx.docs.doc(id).get()).data[0]
    if (!cur) throw new Error('no doc')
    return { md: cur.md || '', hash: cur.hash || ctx.sha1(String(cur.md || '')) }
  }
  if (kind === 'sub') {
    if (!id) throw new Error('bad id')
    const cur = (await ctx.subs.doc(id).get()).data[0]
    if (!cur) throw new Error('no sub')
    return { md: cur.md || '', hash: ctx.sha1(String(cur.md || '')) }
  }
  throw new Error('bad kind')
}

async function ssave(ctx, body, me) {
  return ctx.runTx(async (tx) => {
    const ref = tx.collection('subs').doc(String(body.id))
    const cur = ctx.checked(await ref.get()).data
    if (!cur) throw new Error('no sub')
    if (cur.drop) throw new Error('bad sub type')
    const ok = Number(cur.ok)
    if (body.baseOk !== undefined && body.baseOk !== ok) throw new Error('conflict')
    if (body.baseHash !== undefined && body.baseHash !== ctx.sha1(String(cur.md || ''))) throw new Error('conflict')
    const md = buildText(ctx, body.md, ok !== 1)
    if (ok === 1 && cur.season && cur.slug) {
      const doc = tx.collection('docs').doc(ctx.buildId(cur.season, cur.slug))
      if (ctx.checked(await doc.get()).data) throw new Error('conflict')
    }
    const patch = { md, key: ctx.fingerprint(md), at: new Date().toISOString(), edBy: me.name }
    if (ctx.checked(await ref.update(patch)).updated !== 1) throw new Error('conflict')
    return { ok: 1, hash: ctx.sha1(md) }
  })
}

async function bsave(ctx, body, me) {
  const id = String(body.id || '')
  if (!BUILD_ID_RE.test(id)) throw new Error('bad id')
  const md = buildText(ctx, body.md)
  const hash = ctx.sha1(md)
  const meta = ctx.buildMeta(id, md)
  const patch = { md, hash, ...(meta ? { meta } : {}), key: ctx.fingerprint(md), at: new Date().toISOString(), by: me.name }
  // landed 可能只改变回退点而不改变 hash。读取回退点与写入正文必须在同一事务内。
  await ctx.runTx(async (tx) => {
    const ref = tx.collection('docs').doc(id)
    const cur = ctx.checked(await ref.get()).data
    if (!cur) throw new Error('no doc')
    if (!cur.hash) cur.hash = ctx.sha1(String(cur.md || ''))
    if (body.baseHash && cur.hash !== String(body.baseHash)) throw new Error('conflict')
    if (ctx.checked(await ref.update(buildRevision(cur, patch))).updated !== 1) throw new Error('conflict')
  })
  return { ok: 1, hash }
}

async function bdiscard(ctx, body, me) {
  const id = String(body.id || '')
  if (!BUILD_ID_RE.test(id)) throw new Error('bad id')
  return ctx.runTx(async (tx) => {
    const ref = tx.collection('docs').doc(id)
    const cur = ctx.checked(await ref.get()).data
    if (!cur) throw new Error('no doc')
    if (!body.baseHash || body.baseHash !== cur.hash || body.baseLanded !== cur.landed) throw new Error('conflict')
    if (!cur.landed || cur.hash === cur.landed || !cur.prevMd || ctx.sha1(cur.prevMd) !== cur.landed) throw new Error('conflict')
    const md = cur.prevMd
    const patch = {
      md, hash: cur.landed, meta: ctx.buildMeta(id, md), key: ctx.fingerprint(md),
      prevMd: '', at: new Date().toISOString(), by: me.name,
    }
    if (ctx.checked(await ref.update(patch)).updated !== 1) throw new Error('conflict')
    return { ok: 1, hash: cur.landed }
  })
}

async function sdrop(ctx, body, me) {
  if (!body.id && me.lv < 4) throw new Error('no permission')
  if (body.id) {
    const id = String(body.id)
    const expOk = body.baseOk
    if (expOk !== undefined && (typeof expOk !== 'number' || !Number.isInteger(expOk) || (expOk !== -1 && expOk !== 0))) {
      throw new Error('bad baseOk')
    }
    const expHash = body.baseHash !== undefined ? String(body.baseHash) : undefined
    await ctx.runTx(async (tx) => {
      const ref = tx.collection('subs').doc(id)
      const live = ctx.checked(await ref.get()).data
      if (!live) throw new Error('no sub')
      const st = Number(live.ok)
      if (expOk !== undefined && st !== expOk) throw new Error('conflict')
      if (st !== -1 && st !== 0) throw new Error('已通过的投稿不能直接删除')
      if (expHash !== undefined && ctx.sha1(String(live.md || '')) !== expHash) throw new Error('conflict')
      if (ctx.checked(await ref.remove()).deleted !== 1) throw new Error('conflict')
    })
    return { ok: 1, n: 1 }
  }
  const r = await ctx.subs.where({ ok: -1 }).remove()
  return { ok: 1, n: r.deleted || 0 }
}

async function bdrop(ctx, body, me) {
  const id = String(body.id || '')
  const m = BUILD_ID_RE.exec(id)
  if (!m) throw new Error('bad id')
  const canonicalId = 'drop-' + ctx.sha1(id)
  const old = await ctx.subs.where({ season: m[1], slug: m[2], drop: 1, ok: ctx._.neq(-1) }).limit(1).get()
  const targetId = old.data.length ? old.data[0]._id : canonicalId
  const at = new Date().toISOString()
  return ctx.runTx(async (tx) => {
    const cur = ctx.checked(await tx.collection('docs').doc(id).get()).data
    if (!cur) throw new Error('no doc')
    const set = {
      md: cur.md, season: m[1], slug: m[2], drop: 1, ok: 1, at,
      by: me.name, uid: me.uid, okBy: me.name, key: ctx.fingerprint(cur.md),
    }
    await advanceClock(ctx, approvalClock(ctx, tx, id))
    const ref = tx.collection('subs').doc(targetId)
    const prev = ctx.checked(await ref.get()).data
    if (prev) {
      if (ctx.checked(await ref.update(set)).updated !== 1) throw new Error('conflict')
    } else {
      if (targetId !== canonicalId) throw new Error('conflict')
      ctx.checked(await ref.create(set))
    }
    return { ok: 1, id: targetId }
  })
}

// CloudBase 事务只能按 doc 操作。审批与删除争写同一配装的版本，防止列完候选后
// 新通过一份修订，再放弃修订把正文 hash 还原，单靠正文 CAS 察觉不到。
function approvalClock(ctx, db, id) {
  return db.collection('counters').doc('approvals-' + ctx.sha1(id))
}

async function advanceClock(ctx, ref, expected) {
  const current = ctx.checked(await ref.get()).data
  const version = current ? current.version : 0
  if (expected !== undefined && version !== expected) throw new Error('conflict')
  if (current) {
    if (ctx.checked(await ref.update({ version: version + 1 })).updated !== 1) throw new Error('conflict')
  } else {
    ctx.checked(await ref.create({ version: 1 }))
  }
}

async function writeVerdict(ctx, tx, live, set, expectedClocks) {
  const targets = new Set()
  for (const s of [live, { ...live, ...set }]) {
    if (s.ok === 1 && s.season && s.slug) targets.add(ctx.buildId(s.season, s.slug))
  }
  for (const id of targets) {
    const expected = expectedClocks && expectedClocks.has(id) ? expectedClocks.get(id) : undefined
    await advanceClock(ctx, approvalClock(ctx, tx, id), expected)
  }
  const r = ctx.checked(await tx.collection('subs').doc(live._id).update(set))
  if (r.updated !== 1) throw new Error('conflict')
}

async function smark(ctx, body, me) {
  const raw = Number(body.ok)
  const ok = raw === 1 ? 1 : raw === 0 ? 0 : -1
  const set = { ok, okBy: me.name, at: new Date().toISOString() }
  const subId = String(body.id)
  const cur = (await ctx.subs.doc(subId).get()).data[0]
  if (!cur) throw new Error('no sub')
  const expectedHash = body.baseHash !== undefined ? String(body.baseHash) : null
  if (expectedHash !== null && ctx.sha1(String(cur.md || '')) !== expectedHash) throw new Error('conflict')
  if (body.expectDrop !== undefined && Boolean(cur.drop) !== Boolean(body.expectDrop)) throw new Error('bad sub type')
  const was = Number(cur.ok)
  if (body.baseOk !== undefined) {
    if (typeof body.baseOk !== 'number' || !Number.isInteger(body.baseOk)) throw new Error('bad baseOk')
    const expOk = body.baseOk
    if (ok === 0 && !cur.drop && expOk !== -1 && expOk !== 1) throw new Error('bad baseOk')
    if (was !== expOk) throw new Error('conflict')
  }

  if (body.md !== undefined && String(body.md) !== cur.md) set.edBy = me.name

  const expectedClocks = new Map()
  let revertTargetId = ''
  let newBuildTargetId = ''
  let removeDrop = false
  if (ok === 0 && cur.drop) {
    if (was !== 1) throw new Error('bad sub type')
    removeDrop = true
  } else if (!cur.drop) {
    if (ok === 0 && was !== 1 && was !== -1) throw new Error('already pending')
    if ((ok === 0 || ok === -1) && was === 1 && cur.season && cur.slug) {
      revertTargetId = ctx.buildId(cur.season, cur.slug)
      if ((await ctx.docs.doc(revertTargetId).get()).data.length) {
        throw new Error('已上站，请移至待下线')
      }
    }
    if (ok === 0 && was === -1 && cur.key) {
      const q = await ctx.subs.where({ key: cur.key, ok: 0, drop: ctx._.neq(1) }).limit(1).get()
      if (q.data.length) throw new Error('已有新的待审投稿')
    }
  }
  if (cur.drop && Object.prototype.hasOwnProperty.call(body, 'md')) throw new Error('bad sub type')

  let docId = ''
  let doc = null
  if (!cur.drop && ok === 1) {
    const md = buildText(ctx, body.md === undefined ? cur.md : body.md)
    set.md = md

    let season, slug
    if (cur.updates && cur.season && cur.slug) {
      season = cur.season
      slug = cur.slug
    } else {
      season = String(body.season || cur.season || '')
      slug = String(body.slug || cur.slug || '').toLowerCase()
      if (!/^s\d+-[^\s/\\]+$/.test(season) || season.includes('..')) throw new Error('bad season')
      if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('bad slug')
      newBuildTargetId = ctx.buildId(season, slug)
      const clock = ctx.checked(await approvalClock(ctx, ctx.db, newBuildTargetId).get()).data[0]
      expectedClocks.set(newBuildTargetId, clock ? clock.version : 0)
      const dup = await ctx.subs.where({ season, slug, ok: 1 }).limit(1).get()
      if (dup.data.length && dup.data[0]._id !== subId) throw new Error('slug 重了')
      if ((await ctx.docs.doc(newBuildTargetId).get()).data.length) {
        throw new Error('slug 重了')
      }
    }
    set.season = season
    set.slug = slug
    set.key = ctx.fingerprint(md)

    if (cur.updates) {
      docId = ctx.buildId(season, slug)
      const meta = ctx.buildMeta(docId, md)
      doc = { md, hash: ctx.sha1(md), ...(meta ? { meta } : {}), key: set.key, at: set.at, by: me.name }
    }
  }
  await ctx.runTx(async (tx) => {
    const live = ctx.checked(await tx.collection('subs').doc(subId).get()).data
    if (!live) throw new Error('no sub')
    if (live.md !== cur.md) throw new Error('conflict')
    if (Number(live.ok) !== was || live.season !== cur.season || live.slug !== cur.slug ||
        live.drop !== cur.drop || live.updates !== cur.updates) throw new Error('conflict')
    if (revertTargetId) {
      const liveDoc = ctx.checked(await tx.collection('docs').doc(revertTargetId).get()).data
      if (liveDoc) throw new Error('已上站，请移至待下线')
    }
    if (newBuildTargetId) {
      const existingTarget = ctx.checked(await tx.collection('docs').doc(newBuildTargetId).get()).data
      if (existingTarget) throw new Error('slug 重了')
    }
    if (docId) {
      const existing = ctx.checked(await tx.collection('docs').doc(docId).get()).data
      if (existing) {
        ctx.checked(await tx.collection('docs').doc(docId).update(buildRevision(existing, doc)))
      } else {
        ctx.checked(await tx.collection('docs').doc(docId).set({ ...doc, landed: '', landedVersion: crypto.randomUUID() }))
      }
    }
    if (removeDrop) {
      if (live.season && live.slug) {
        await advanceClock(ctx, approvalClock(ctx, tx, ctx.buildId(live.season, live.slug)))
      }
      if (ctx.checked(await tx.collection('subs').doc(live._id).remove()).deleted !== 1) throw new Error('conflict')
      return
    }
    await writeVerdict(ctx, tx, live, set, expectedClocks)
  })
  return { ok: 1 }
}

const BATCH_OPS = {
  bdrop: async (ctx, raw, id, me) => ({ subId: (await bdrop(ctx, { id }, me)).id }),
  sdrop: async (ctx, raw, id, me) => {
    await sdrop(ctx, {
      id,
      ...(raw.baseOk !== undefined ? { baseOk: raw.baseOk } : {}),
      ...(raw.baseHash !== undefined ? { baseHash: raw.baseHash } : {}),
    }, me)
  },
  bdiscard: async (ctx, raw, id, me) => {
    await bdiscard(ctx, { id, baseHash: raw.baseHash, baseLanded: raw.baseLanded }, me)
  },
  undrop: async (ctx, raw, id, me) => {
    await smark(ctx, { id, ok: 0, baseOk: 1, expectDrop: 1 }, me)
  },
  reject: async (ctx, raw, id, me) => {
    await smark(ctx, {
      id, ok: -1, baseOk: 0, expectDrop: 0,
      ...(raw.baseHash !== undefined ? { baseHash: raw.baseHash } : {}),
    }, me)
  },
  reopen: async (ctx, raw, id, me) => {
    await smark(ctx, {
      id, ok: 0, expectDrop: 0,
      ...(raw.baseOk !== undefined ? { baseOk: raw.baseOk } : {}),
      ...(raw.baseHash !== undefined ? { baseHash: raw.baseHash } : {}),
    }, me)
  },
}

async function sbatch(ctx, body, me) {
  const op = String(body.op || '')
  const items = body.items
  if (!Object.hasOwn(BATCH_OPS, op)) throw new Error('bad op')
  if (!Array.isArray(items) || !items.length || items.length > MAX_BUILD_BATCH) throw new Error('bad batch')
  const handler = BATCH_OPS[op]
  const seen = new Set()
  const results = []
  for (let i = 0; i < items.length; i++) {
    const raw = items[i]
    const id = raw && typeof raw === 'object' ? String(raw.id || '').trim() : ''
    if (!id || seen.has(id)) {
      results.push({ i, id, ok: 0, error: 'bad id' })
      continue
    }
    seen.add(id)
    try {
      const extra = await handler(ctx, raw, id, me)
      results.push(extra ? { i, id, ok: 1, ...extra } : { i, id, ok: 1 })
    } catch (e) {
      results.push({ i, id, ok: 0, error: String(e && e.message ? e.message : e) })
    }
  }
  return { ok: 1, results }
}

async function list(ctx) {
  const r = await ctx.allDocs(ctx.subs, 500)
  if (r.more) throw new Error('too many submissions')
  return { subs: r.data }
}

async function mark(ctx, body) {
  const set = { ok: Number(body.ok) }
  if (body.season) set.season = String(body.season)
  if (body.slug) set.slug = String(body.slug)
  await ctx.runTx(async (tx) => {
    const live = ctx.checked(await tx.collection('subs').doc(String(body.id)).get()).data
    if (!live) throw new Error('no sub')
    if (set.ok === 1 && !live.drop) set.key = ctx.fingerprint(buildText(ctx, live.md))
    await writeVerdict(ctx, tx, live, set)
  })
  return { ok: 1 }
}

async function like(ctx, body) {
  const id = String(body.id || '')
  if (!/^[a-z0-9]+_[a-z0-9-]+$/.test(id)) throw new Error('bad id')
  const { actor, seq, before, on } = body
  if (typeof actor !== 'string' || !/^[a-f0-9]{32}$/.test(actor)
      || !Number.isSafeInteger(seq) || seq < 1
      || typeof before !== 'boolean' || typeof on !== 'boolean' || before === on) {
    throw new Error('bad operation')
  }
  await applyLike(ctx, id, actor, seq, before, on)
  ctx.invalidateLikes()
  await ctx.publishLikes()
  return { ok: 1 }
}

async function findUpdateTarget(ctx, key) {
  const byKey = await ctx.docs.where({ key }).field({ _id: true }).limit(1).get()
  const hit = byKey.data[0] && BUILD_ID_RE.exec(byKey.data[0]._id)
  if (hit) return { season: hit[1], slug: hit[2], updates: 1 }

  const buildPrefix = ctx.db.RegExp({ regexp: '^builds/', options: '' })
  const legacy = await ctx.allDocs(ctx.docs.where({ _id: buildPrefix, key: ctx._.exists(false) }).field({ md: true }), 200)
  if (legacy.more) throw new Error('too many builds')
  for (const d of legacy.data) {
    if (ctx.fingerprint(d.md || '') !== key) continue
    const m = BUILD_ID_RE.exec(d._id)
    if (m) return { season: m[1], slug: m[2], updates: 1 }
  }

  // 旧版 ssave 可能只改了 md。按 sync.land 的 (at, _id) 取每个未建档目标的最新稿，
  // 再取这些稿件的正文算指纹，避免每次投稿下载全部历史正文。
  const normal = { ok: 1, drop: ctx._.neq(1) }
  const [approved, docs] = await Promise.all([
    ctx.allDocs(ctx.subs.where(normal).field({ season: true, slug: true, at: true })),
    ctx.allDocs(ctx.docs.where({ _id: buildPrefix }).field({ _id: true })),
  ])
  if (approved.more) throw new Error('too many submissions')
  if (docs.more) throw new Error('too many builds')
  const live = new Set(docs.data.map(d => d._id))
  const latest = new Map()
  for (const s of approved.data) {
    if (!s.season || !s.slug) continue
    const id = ctx.buildId(s.season, s.slug)
    if (live.has(id)) continue
    const last = latest.get(id)
    const at = s.at || ''
    if (!last || at > (last.at || '') || (at === (last.at || '') && s._id > last._id)) latest.set(id, s)
  }
  const ids = Array.from(latest.values(), s => s._id)
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ctx.subs.where({ ...normal, _id: ctx._.in(ids.slice(i, i + 100)) })
    const rows = ctx.checked(await batch.field({ season: true, slug: true, md: true }).limit(100).get())
    for (const { _id, season, slug, md } of rows.data) {
      if (ctx.fingerprint(md || '') !== key) continue
      const id = ctx.buildId(season, slug)
      if (latest.get(id)?._id !== _id) continue
      if (!ctx.checked(await ctx.docs.doc(id).get()).data.length) return { season, slug, updates: 1 }
    }
  }
  return {}
}

function anonymousClock(db) {
  return db.collection('counters').doc('anonymous-submissions')
}

async function addAnonymous(ctx, entry) {
  // 版本只用来发现并发投稿。名额直接查待审原稿，不另存计数，审核或删除后自动释放。
  const clock = ctx.checked(await anonymousClock(ctx.db).get()).data[0]
  const pending = (fields) => {
    const filter = { ok: 0, drop: ctx._.neq(1), ...fields }
    return ctx.subs.where(ctx._.or([
      { ...filter, uid: ctx._.exists(false) },
      { ...filter, uid: ctx._.in(['', null]) },
    ]))
  }
  const dup = ctx.checked(await pending({ key: entry.key, md: entry.md }).field({ _id: true }).limit(1).get())
  if (dup.data.length) return 1
  const rows = ctx.checked(await pending().field({ key: true }).limit(ANON_PEND_CAP).get()).data
  let sameKey = 0
  for (const row of rows) {
    if (row.key === entry.key) sameKey++
  }
  if (rows.length >= ANON_PEND_CAP || sameKey >= ANON_KEY_CAP) throw new Error('待审投稿过多，请稍后再试')
  await ctx.runTx(async (tx) => {
    await advanceClock(ctx, anonymousClock(tx), clock ? clock.version : 0)
    ctx.checked(await tx.collection('subs').doc(crypto.randomUUID()).create(entry))
  })
  return 0
}

async function sub(ctx, body, me = null) {
  const md = buildText(ctx, body.md)
  const key = ctx.fingerprint(md)
  const at = new Date().toISOString()

  let link = {}
  if (body.baseId !== undefined) {
    if (!me || me.lv < 1) throw new Error('no permission')
    const baseId = String(body.baseId || '')
    const bm = BUILD_ID_RE.exec(baseId)
    if (!bm) throw new Error('bad id')
    const exist = (await ctx.docs.doc(baseId).get()).data[0]
    if (!exist) throw new Error('no doc')
    link = { season: bm[1], slug: bm[2], updates: 1 }
  } else {
    link = await findUpdateTarget(ctx, key)
  }

  const entry = { md, key, at, ok: 0, drop: 0, ...link }
  const updates = link.updates ? 1 : 0
  if (!me || !me.uid) return { ok: 1, dup: await addAnonymous(ctx, entry), updates }

  const own = { key, uid: me.uid, ok: 0, drop: ctx._.neq(1) }
  const old = await ctx.subs.where(own).limit(1).get()
  if (old.data.length) {
    if (!updates && old.data[0].updates) link = { updates: 0, season: '', slug: '' }
    const r = await ctx.subs.where({ _id: old.data[0]._id, ...own }).update({ md, at, ...link })
    if (r.updated !== 1) throw new Error('conflict')
    return { ok: 1, dup: 1, updates }
  }
  await ctx.subs.add({ ...entry, by: me.name, uid: me.uid })
  return { ok: 1, dup: 0, updates }
}

async function rekey(ctx) {
  const buildPrefix = ctx.db.RegExp({ regexp: '^builds/', options: '' })
  const [r, dRes] = await Promise.all([
    ctx.allDocs(ctx.subs, 500),
    ctx.allDocs(ctx.docs.where({ _id: buildPrefix }).field({ md: true, key: true }), 500),
  ])
  if (r.more) throw new Error('too many submissions')
  if (dRes.more) throw new Error('too many builds')
  let n = 0
  for (const d of r.data) {
    const key = ctx.fingerprint(String(d.md || ''))
    if (key !== d.key) {
      await ctx.subs.doc(d._id).update({ key })
      n++
    }
  }
  let docN = 0
  for (const d of dRes.data) {
    const key = ctx.fingerprint(String(d.md || ''))
    if (key !== d.key) {
      await ctx.docs.doc(d._id).update({ key })
      docN++
    }
  }
  return { ok: 1, n, docN, total: r.data.length, docTotal: dRes.data.length }
}

async function drop(ctx, body) {
  const id = String(body.id)
  const expected = body.baseHash === undefined ? undefined : String(body.baseHash)
  const m = BUILD_ID_RE.exec(id)
  let rows = []
  let version
  if (m) {
    const clock = ctx.checked(await approvalClock(ctx, ctx.db, id).get()).data[0]
    version = clock ? clock.version : 0
    const approved = await ctx.allDocs(ctx.subs.where({ season: m[1], slug: m[2], ok: 1 }))
    if (approved.more) throw new Error('too many submissions')
    rows = approved.data
    if (body.subsHash !== undefined) {
      const versions = rows.map((s) => ctx.sha1(JSON.stringify([s._id, s.drop || 0, s.at || '', s.md || ''])))
      if (ctx.sha1(versions.sort().join('')) !== body.subsHash) throw new Error('conflict')
    }
  }
  // 一次提交所有清理。事务超时也必须完整回滚，不能在撤销移除后留下半套历史。
  await ctx.runTx(async (tx) => {
    const doc = tx.collection('docs').doc(id)
    const cur = ctx.checked(await doc.get()).data
    if (expected !== undefined && (expected === '' ? cur : !cur || cur.hash !== expected)) {
      throw new Error('conflict')
    }
    if (m) await advanceClock(ctx, approvalClock(ctx, tx, id), version)
    for (const snap of rows) {
      const ref = tx.collection('subs').doc(snap._id)
      const live = ctx.checked(await ref.get()).data
      if (!live || live.ok !== 1 || live.season !== snap.season || live.slug !== snap.slug ||
          live.drop !== snap.drop || live.md !== snap.md || live.at !== snap.at) throw new Error('conflict')
      if (ctx.checked(await ref.remove()).deleted !== 1) throw new Error('conflict')
    }
    if (cur && ctx.checked(await doc.remove()).deleted !== 1) throw new Error('conflict')
    if (m) ctx.checked(await tx.collection('likes').doc(`${m[1].split('-')[0]}_${m[2]}`).remove())
  })
  if (m) {
    ctx.invalidateLikes()
    await ctx.publishLikes()
  }
  return { ok: 1 }
}

module.exports = { boot, body: getBody, ssave, bsave, bdiscard, sdrop, bdrop, smark, sbatch, list, mark, like, sub, rekey, drop }
