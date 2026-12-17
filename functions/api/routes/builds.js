'use strict'

const crypto = require('crypto')
const { editVersion } = require('./edits.js')

const BUILD_ID_RE = /^builds\/([^/]+)\/([^/]+)$/

function stripSubBody(ctx, s) {
  const { md, ...rest } = s
  return { ...rest, meta: ctx.buildSummary(md || ''), hash: ctx.sha1(String(md || '')) }
}

async function syncSubKey(ctx, season, slug, oldMd, newMd) {
  const newKey = ctx.fingerprint(String(newMd || ''))
  if (newKey !== ctx.fingerprint(String(oldMd || ''))) {
    await ctx.subs.where({ season, slug, ok: 1, drop: ctx._.neq(1) }).update({ key: newKey })
  }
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
  const [docRes, subWait, subClosed, editWait, stale] = await Promise.all([
    ctx.allDocs(ctx.docs.field({ md: false, prevMd: false }), 500),
    ctx.allDocs(ctx.subs.where({ ok: 0 }), 500),
    ctx.closedPage(ctx.subs, ''),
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
  const subList = subWait.data.concat(subClosed.rows).map((s) => stripSubBody(ctx, s))
  const more = (docRes.more || subWait.more || subClosed.more || editWait.more) ? 1 : 0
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
  const cur = (await ctx.subs.doc(String(body.id)).get()).data[0]
  if (!cur) throw new Error('no sub')
  if (cur.drop) throw new Error('bad sub type')
  if (body.baseHash && ctx.sha1(String(cur.md || '')) !== String(body.baseHash)) throw new Error('conflict')
  const md = String(body.md || '')
  if (!md.startsWith('# ') || md.length > ctx.MAX_MD) throw new Error('bad md')
  const q = body.baseHash ? ctx.subs.where({ _id: String(body.id), ok: cur.ok, md: cur.md }) : ctx.subs.doc(String(body.id))
  const r = await q.update({ md, at: new Date().toISOString(), edBy: me.name })
  if (body.baseHash && r.updated !== 1) throw new Error('conflict')
  return { ok: 1, hash: ctx.sha1(md) }
}

async function bsave(ctx, body, me) {
  const id = String(body.id || '')
  const m = BUILD_ID_RE.exec(id)
  if (!m) throw new Error('bad id')
  const md = String(body.md || '')
  if (!md.startsWith('# ') || md.length > ctx.MAX_MD || ctx.lacking(md).length) throw new Error('bad md')
  const cur = (await ctx.docs.doc(id).get()).data[0]
  if (!cur) throw new Error('no doc')
  const curHash = cur.hash || ctx.sha1(String(cur.md || ''))
  if (body.baseHash && curHash !== String(body.baseHash)) throw new Error('conflict')
  const hash = ctx.sha1(md)
  const q = body.baseHash && cur.hash ? ctx.docs.where({ _id: id, hash: cur.hash }) : ctx.docs.doc(id)
  const meta = ctx.buildMeta(id, md)
  const patch = { md, hash, ...(meta ? { meta } : {}), at: new Date().toISOString(), by: me.name }
  if (cur.landed && curHash === cur.landed && hash !== curHash) {
    patch.prevMd = String(cur.md || '')
  }
  const r = await q.update(patch)
  if (body.baseHash && r.updated !== 1) throw new Error('conflict')
  await syncSubKey(ctx, m[1], m[2], cur.md, md)
  return { ok: 1, hash }
}

async function bdiscard(ctx, body, me) {
  const id = String(body.id || '')
  const m = BUILD_ID_RE.exec(id)
  if (!m) throw new Error('bad id')
  const at = new Date().toISOString()
  let restoredHash = ''
  let oldMd = ''
  let prevMd = ''
  await ctx.runTx(async (tx) => {
    const cur = ctx.checked(await tx.collection('docs').doc(id).get()).data
    if (!cur) throw new Error('no doc')
    if (!cur.landed || cur.hash === cur.landed || !cur.prevMd) throw new Error('conflict')
    if (ctx.sha1(String(cur.prevMd)) !== cur.landed) throw new Error('conflict')
    oldMd = String(cur.md || '')
    prevMd = String(cur.prevMd)
    restoredHash = cur.landed
    const meta = ctx.buildMeta(id, prevMd)
    ctx.checked(await tx.collection('docs').doc(id).update({
      md: prevMd,
      hash: restoredHash,
      ...(meta ? { meta } : {}),
      prevMd: '',
      at,
      by: me.name,
    }))
  })
  await syncSubKey(ctx, m[1], m[2], oldMd, prevMd)
  return { ok: 1, hash: restoredHash }
}

async function sdrop(ctx, body, me) {
  if (!body.id && me.lv < 4) throw new Error('no permission')
  if (body.id) {
    const one = (await ctx.subs.doc(String(body.id)).get()).data[0]
    if (!one) throw new Error('no sub')
    const st = Number(one.ok)
    if (st !== -1 && st !== 0) throw new Error('已通过的投稿不能直接删除')
    const r = ctx.checked(await ctx.subs.where({ _id: one._id, ok: one.ok }).remove())
    if (r.deleted !== 1) throw new Error('conflict')
    return { ok: 1, n: 1 }
  }
  const r = await ctx.subs.where({ ok: -1 }).remove()
  return { ok: 1, n: r.deleted || 0 }
}

async function bdrop(ctx, body, me) {
  const id = String(body.id || '')
  const m = BUILD_ID_RE.exec(id)
  if (!m) throw new Error('bad id')
  const cur = (await ctx.docs.doc(id).get()).data[0]
  if (!cur) throw new Error('no doc')
  const at = new Date().toISOString()
  const old = await ctx.subs.where({ season: m[1], slug: m[2], drop: 1, ok: 0 }).limit(1).get()
  const set = {
    md: cur.md, season: m[1], slug: m[2], drop: 1, ok: 0, at,
    by: me.name, uid: me.uid, key: ctx.fingerprint(cur.md)
  }
  if (old.data.length) {
    const r = ctx.checked(await ctx.subs.where({ _id: old.data[0]._id, drop: 1, ok: 0 }).update(set))
    if (r.updated !== 1) throw new Error('conflict')
    return { ok: 1, id: old.data[0]._id }
  }
  const r = await ctx.subs.add(set)
  return { ok: 1, id: r.id }
}

// CloudBase 事务只能按 doc 操作。审批与删除争写同一配装的版本，防止列完候选后
// 新通过一份修订，再放弃修订把正文 hash 还原，单靠正文 CAS 察觉不到。
function approvalClock(ctx, db, id) {
  return db.collection('counters').doc('approvals-' + ctx.sha1(id))
}

async function advanceApprovals(ctx, tx, id, expected) {
  const ref = approvalClock(ctx, tx, id)
  const current = ctx.checked(await ref.get()).data
  const version = current ? current.version : 0
  if (expected !== undefined && version !== expected) throw new Error('conflict')
  if (current) {
    if (ctx.checked(await ref.update({ version: version + 1 })).updated !== 1) throw new Error('conflict')
  } else {
    ctx.checked(await ref.create({ version: 1 }))
  }
}

async function writeVerdict(ctx, tx, live, set) {
  const targets = new Set()
  for (const s of [live, { ...live, ...set }]) {
    if (s.ok === 1 && s.season && s.slug) targets.add(ctx.buildId(s.season, s.slug))
  }
  for (const id of targets) await advanceApprovals(ctx, tx, id)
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

  if (body.md !== undefined && String(body.md) !== cur.md) set.edBy = me.name

  const was = Number(cur.ok)
  if (ok === 0 && cur.drop) {
    if (was !== 1) throw new Error('bad sub type')
    set.ok = -1
  } else if (!cur.drop) {
    if (ok === 0 && was !== 1 && was !== -1) throw new Error('already pending')
    if ((ok === 0 || ok === -1) && was === 1 && cur.season && cur.slug &&
        (await ctx.docs.doc(ctx.buildId(cur.season, cur.slug)).get()).data.length) {
      throw new Error('已上站，请走申请移除')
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
    const md = String(body.md || cur.md || '')
    if (!md.startsWith('# ') || md.length > ctx.MAX_MD || ctx.lacking(md).length) throw new Error('bad md')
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
      const dup = await ctx.subs.where({ season, slug, ok: 1 }).limit(1).get()
      if (dup.data.length && dup.data[0]._id !== subId) throw new Error('slug 重了')
      if ((await ctx.docs.doc(ctx.buildId(season, slug)).get()).data.length) {
        throw new Error('slug 重了')
      }
    }
    set.season = season
    set.slug = slug
    set.key = ctx.fingerprint(md)

    if (cur.updates) {
      docId = ctx.buildId(season, slug)
      const meta = ctx.buildMeta(docId, md)
      doc = { md, hash: ctx.sha1(md), ...(meta ? { meta } : {}), at: set.at, by: me.name }
    }
  }
  await ctx.runTx(async (tx) => {
    const live = ctx.checked(await tx.collection('subs').doc(subId).get()).data
    if (!live) throw new Error('no sub')
    if (expectedHash !== null && ctx.sha1(String(live.md || '')) !== expectedHash) throw new Error('conflict')
    if (Number(live.ok) !== was || live.season !== cur.season || live.slug !== cur.slug ||
        live.drop !== cur.drop || live.updates !== cur.updates) throw new Error('conflict')
    if (docId) {
      const existing = ctx.checked(await tx.collection('docs').doc(docId).get()).data
      if (existing) {
        const patchDoc = { ...doc }
        if (existing.landed && existing.hash === existing.landed && existing.md !== doc.md) {
          patchDoc.prevMd = String(existing.md || '')
        }
        ctx.checked(await tx.collection('docs').doc(docId).update(patchDoc))
      } else {
        ctx.checked(await tx.collection('docs').doc(docId).set({ ...doc, landed: '' }))
      }
    }
    await writeVerdict(ctx, tx, live, set)
  })
  return { ok: 1 }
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

async function sub(ctx, body, me = null) {
  const md = String(body.md || '')
  if (!md.startsWith('# ') || md.length > ctx.MAX_MD) throw new Error('bad md')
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
    const done = await ctx.subs.where({ key, ok: 1, drop: ctx._.neq(1) }).limit(1).get()
    const was = done.data[0]
    if (was && was.season && was.slug) {
      link = { season: was.season, slug: was.slug, updates: 1 }
    } else {
      const liveDocs = await ctx.allBuildBodies()
      for (const [docId, docMd] of Object.entries(liveDocs)) {
        if (ctx.fingerprint(String(docMd || '')) === key) {
          const dm = BUILD_ID_RE.exec(docId)
          if (dm) {
            link = { season: dm[1], slug: dm[2], updates: 1 }
            break
          }
        }
      }
    }
  }

  if (me && me.uid) {
    const old = await ctx.subs.where({ key, uid: me.uid, ok: 0, drop: ctx._.neq(1) }).limit(1).get()
    if (old.data.length) {
      const r = await ctx.subs.where({ _id: old.data[0]._id, key, uid: me.uid, ok: 0, drop: ctx._.neq(1) })
        .update({ md, at, ...link })
      if (r.updated !== 1) throw new Error('conflict')
      return { ok: 1, dup: 1, updates: link.updates ? 1 : 0 }
    }
  }

  await ctx.subs.add({
    md, key, at, ok: 0, drop: 0,
    ...(me && me.uid ? { by: me.name, uid: me.uid } : {}),
    ...link,
  })
  return { ok: 1, dup: 0, updates: link.updates ? 1 : 0 }
}

async function rekey(ctx) {
  const r = await ctx.allDocs(ctx.subs, 500)
  let n = 0
  for (const d of r.data) {
    const key = ctx.fingerprint(String(d.md || ''))
    if (key !== d.key) {
      await ctx.subs.doc(d._id).update({ key })
      n++
    }
  }
  return { ok: 1, n, total: r.data.length }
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
    if (m) await advanceApprovals(ctx, tx, id, version)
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

module.exports = { boot, body: getBody, ssave, bsave, bdiscard, sdrop, bdrop, smark, list, mark, like, sub, rekey, drop }
