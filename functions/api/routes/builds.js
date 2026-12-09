'use strict'

const crypto = require('crypto')

const SUB_PAGE = 200

function stripSubBody(ctx, s) {
  const { md, ...rest } = s
  return { ...rest, meta: ctx.buildSummary(md || ''), hash: ctx.sha1(String(md || '')) }
}

function cmpDesc(a, b) {
  const xa = String(a.at || '')
  const xb = String(b.at || '')
  if (xa !== xb) return xa < xb ? 1 : -1
  const ia = String(a._id || '')
  const ib = String(b._id || '')
  return ia === ib ? 0 : ia < ib ? 1 : -1
}

async function closedSubsPage(ctx, cursor) {
  const rawCursor = cursor ? String(cursor) : ''
  const sep = rawCursor.indexOf('|')
  const cursorAt = sep >= 0 ? rawCursor.slice(0, sep) : rawCursor
  const cursorId = sep >= 0 ? rawCursor.slice(sep + 1) : ''
  const afterCursor = (row) => {
    if (!rawCursor) return true
    const rowAt = String(row.at || '')
    if (rowAt < cursorAt) return true
    if (rowAt > cursorAt) return false
    return cursorId ? String(row._id || '') < cursorId : false
  }
  let rows
  if (typeof ctx._.lte === 'function') {
    rows = []
    const filter = rawCursor ? { ok: ctx._.neq(0), at: ctx._.lte(cursorAt) } : { ok: ctx._.neq(0) }
    const baseQ = ctx.subs.where(filter).orderBy('at', 'desc').orderBy('_id', 'desc')
    let skip = 0
    while (rows.length <= SUB_PAGE) {
      const r = await baseQ.skip(skip).limit(SUB_PAGE + 1).get()
      for (const row of r.data) {
        if (afterCursor(row)) {
          rows.push(row)
          if (rows.length > SUB_PAGE) break
        }
      }
      if (r.data.length < SUB_PAGE + 1) break
      skip += r.data.length
    }
  } else {
    const r = await ctx.allDocs(ctx.subs.where({ ok: ctx._.neq(0) }), SUB_PAGE)
    rows = r.data.sort(cmpDesc).filter(afterCursor).slice(0, SUB_PAGE + 1)
  }
  const more = rows.length > SUB_PAGE ? 1 : 0
  const page = more ? rows.slice(0, SUB_PAGE) : rows
  const last = page[page.length - 1]
  const nextCursor = more && last ? `${String(last.at || '')}|${String(last._id || '')}` : null
  return { rows: page, more, nextCursor }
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
    const page = await closedSubsPage(ctx, String(body.cursor))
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
    closedSubsPage(ctx, ''),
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
  return { me: meOut, docs: docList, subs: subList, edits: editWait.data, more, nextCursor: subClosed.nextCursor }
}

async function getBody(ctx, body) {
  const kind = String(body.kind || '')
  const id = String(body.id || '')
  if (kind === 'doc') {
    if (!/^builds\/[^/]+\/[^/]+$/.test(id)) throw new Error('bad id')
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
  const m = /^builds\/([^/]+)\/([^/]+)$/.exec(id)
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
  const oldKey = ctx.fingerprint(String(cur.md || ''))
  const newKey = ctx.fingerprint(md)
  if (newKey !== oldKey) {
    await ctx.subs.where({ season: m[1], slug: m[2], ok: 1, drop: ctx._.neq(1) }).update({ key: newKey })
  }
  return { ok: 1, hash }
}

async function bdiscard(ctx, body, me) {
  const id = String(body.id || '')
  const m = /^builds\/([^/]+)\/([^/]+)$/.exec(id)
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
  if (ctx.fingerprint(prevMd) !== ctx.fingerprint(oldMd)) {
    await ctx.subs.where({ season: m[1], slug: m[2], ok: 1, drop: ctx._.neq(1) }).update({ key: ctx.fingerprint(prevMd) })
  }
  return { ok: 1, hash: restoredHash }
}

async function sdrop(ctx, body, me) {
  if (!body.id && me.lv < 4) throw new Error('no permission')
  if (body.id) {
    const one = (await ctx.subs.doc(String(body.id)).get()).data[0]
    if (!one) throw new Error('no sub')
    const st = Number(one.ok)
    if (st !== -1 && st !== 0) throw new Error('已通过的投稿不能直接删除')
    await ctx.subs.doc(String(body.id)).remove()
    return { ok: 1, n: 1 }
  }
  const r = await ctx.subs.where({ ok: -1 }).remove()
  return { ok: 1, n: r.deleted || 0 }
}

async function bdrop(ctx, body, me) {
  const id = String(body.id || '')
  const m = /^builds\/([^/]+)\/([^/]+)$/.exec(id)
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
    await ctx.subs.doc(old.data[0]._id).update(set)
    return { ok: 1, id: old.data[0]._id }
  }
  const r = await ctx.subs.add(set)
  return { ok: 1, id: r.id }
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
  if (ok === 0) {
    if (cur.drop) {
      if (was === 1) {
        set.ok = -1
      } else {
        throw new Error('bad sub type')
      }
    } else {
      if (was !== 1 && was !== -1) throw new Error('already pending')
      if (was === 1 && cur.season && cur.slug &&
          (await ctx.docs.doc(ctx.buildId(cur.season, cur.slug)).get()).data.length) {
        throw new Error('已上站，请走申请移除')
      }
      if (was === -1 && cur.key) {
        const q = await ctx.subs.where({ key: cur.key, ok: 0, drop: ctx._.neq(1) }).limit(1).get()
        if (q.data.length) throw new Error('已有新的待审投稿')
      }
    }
  } else if (!cur.drop && ok === -1 && was === 1 && cur.season && cur.slug &&
      (await ctx.docs.doc(ctx.buildId(cur.season, cur.slug)).get()).data.length) {
    throw new Error('已上站，请走申请移除')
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
    if (Number(live.ok) !== was) throw new Error('conflict')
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
    ctx.checked(await tx.collection('subs').doc(subId).update(set))
  })
  return { ok: 1 }
}

async function list(ctx) {
  const r = await ctx.allDocs(ctx.subs, 500)
  return { subs: r.data }
}

async function mark(ctx, body) {
  const set = { ok: Number(body.ok) }
  if (body.season) set.season = String(body.season)
  if (body.slug) set.slug = String(body.slug)
  await ctx.subs.doc(String(body.id)).update(set)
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
    const bm = /^builds\/([^/]+)\/([^/]+)$/.exec(baseId)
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
          const dm = /^builds\/([^/]+)\/([^/]+)$/.exec(docId)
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
    await ctx.subs.add({ md, key, at, ok: 0, drop: 0, by: me.name, uid: me.uid, ...link })
    return { ok: 1, dup: 0, updates: link.updates ? 1 : 0 }
  }

  await ctx.subs.add({ md, key, at, ok: 0, drop: 0, ...link })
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
  if (body.baseHash !== undefined) {
    const expected = String(body.baseHash)
    await ctx.runTx(async (tx) => {
      const cur = ctx.checked(await tx.collection('docs').doc(id).get()).data
      if (expected === '') {
        if (cur) throw new Error('conflict')
      } else {
        if (!cur || cur.hash !== expected) throw new Error('conflict')
        ctx.checked(await tx.collection('docs').doc(id).remove())
      }
    })
  } else {
    await ctx.docs.doc(id).remove()
  }
  const m = /^builds\/([^/]+)\/([^/]+)$/.exec(id)
  if (m) {
    await ctx.subs.where({ season: m[1], slug: m[2], ok: 1 }).remove()
    await ctx.likes.doc(`${m[1].split('-')[0]}_${m[2]}`).remove()
    ctx.invalidateLikes()
    await ctx.publishLikes()
  }
  return { ok: 1 }
}

module.exports = { boot, body: getBody, ssave, bsave, bdiscard, sdrop, bdrop, smark, list, mark, like, sub, rekey, drop }
