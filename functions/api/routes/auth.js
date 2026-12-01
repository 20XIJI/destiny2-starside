'use strict'

async function me(ctx, body, user) {
  const out = { uid: user.uid, name: user.name, lv: user.lv }
  if (user.lv >= 2 && body.stale) {
    const stale = await ctx.shopStale()
    if (stale) out.stale = stale
  }
  return out
}

async function eds(ctx, body, user) {
  const op = String(body.op || 'list')
  if (op === 'list') return { eds: (await ctx.eds.limit(200).get()).data }
  const uid = String(body.uid || '')
  if (!uid) throw new Error('bad uid')
  const old = (await ctx.eds.doc(uid).get()).data[0]
  if (old && Number(old.lv) >= user.lv) throw new Error('no permission')
  if (op === 'del') {
    await ctx.eds.doc(uid).remove()
    for (const [k, v] of ctx.wc) if (v.uid === uid) ctx.wc.delete(k)
    return { ok: 1 }
  }
  const lv = Number(body.lv)
  if (!(lv >= 1 && lv < user.lv)) throw new Error('bad lv')
  const set = { name: String(body.name || ''), lv, at: new Date().toISOString() }
  if (old) await ctx.eds.doc(uid).update(set)
  else await ctx.eds.doc(uid).set(set)
  for (const [k, v] of ctx.wc) if (v.uid === uid) ctx.wc.delete(k)
  return { ok: 1 }
}

module.exports = { me, eds }
