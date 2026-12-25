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
  const op = body.op == null ? 'list' : String(body.op)
  if (op === 'list') return { eds: (await ctx.eds.limit(200).get()).data }
  if (op !== 'del' && op !== 'set') throw new Error('bad op')
  const uid = String(body.uid || '').trim()
  if (!uid) throw new Error('bad uid')
  let lv = 0
  if (op === 'set') {
    lv = Number(body.lv)
    if (!Number.isInteger(lv) || lv < 1 || lv >= user.lv) throw new Error('bad lv')
  }
  const at = new Date().toISOString()
  await ctx.runTx(async (tx) => {
    const ref = tx.collection('editors').doc(uid)
    const old = ctx.checked(await ref.get()).data
    if (old && Number(old.lv) >= user.lv) throw new Error('no permission')
    if (op === 'del') {
      ctx.checked(await ref.remove())
    } else {
      const name = String(body.name || '').trim()
      if (!name) throw new Error('bad name')
      const set = { name, lv, at }
      if (old) ctx.checked(await ref.update(set))
      else ctx.checked(await ref.set(set))
    }
  })
  for (const [k, v] of ctx.wc) if (v.uid === uid) ctx.wc.delete(k)
  return { ok: 1 }
}

module.exports = { me, eds }
