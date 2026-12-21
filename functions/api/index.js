const crypto = require('crypto')
const tcb = require('@cloudbase/node-sdk')
const {
  cellSpans, cells, rowOf, cellSafe, barePipe,
  isTableRule, firstCellEmpty, isGroupHeaderRow, locateDocEdit,
} = require('./dialect.js')
const { same, id: buildId, summary: buildSummary, lacking } = require('./source.js')
const authRoutes = require('./routes/auth.js')
const editsRoutes = require('./routes/edits.js')
const buildsRoutes = require('./routes/builds.js')
const rotationRoutes = require('./routes/rotation.js')

let _eververseMod = null
let _xurMod = null
let _weeklyMod = null
const eververseMod = () => (_eververseMod || (_eververseMod = require('./eververse.js')))
const xurMod = () => (_xurMod || (_xurMod = require('./xur.js')))
const weeklyMod = () => (_weeklyMod || (_weeklyMod = require('./weekly.js')))

const app = tcb.init({ env: tcb.SYMBOL_CURRENT_ENV })
const db = app.database()
const _ = db.command
const stat = db.collection('counters').doc('stat')
const rot = db.collection('counters').doc('rotation')
const xurDoc = db.collection('counters').doc('xur')
const weeklyDoc = db.collection('counters').doc('weekly')
const likes = db.collection('likes')
const subs = db.collection('subs')
const docs = db.collection('docs')
const recs = db.collection('recs')
const edits = db.collection('edits')
const eds = db.collection('editors')

const ADMIN = process.env.ADMIN_TOKEN || ''
const BUNGIE_KEY = process.env.BUNGIE_API_KEY || ''
const ENV = process.env.TCB_ENV || 'dea-mods-d1g0j2rile2323f73'
const AUTH = `https://${ENV}.api.tcloudbasegateway.com`

const MAX_MD = 256 * 1024
const SEED_PV = 4668
const HIT_STEP = 11
const STATS_PUBLISH_MS = 10 * 60e3
const BODY_PAGE = 200
const BODY_CAP = 20000

const HEAD = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, authorization',
  'access-control-max-age': '86400',
  'cache-control': 'no-store',
}

const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
const sha1 = (t) => crypto.createHash('sha1').update(t).digest('hex')

function fingerprint(md) {
  return crypto.createHash('sha1').update(same(md).join('\u0001')).digest('hex')
}

function canon(flat) {
  return '{' + Object.keys(flat).sort().map((k) => JSON.stringify(k) + ':' + JSON.stringify(flat[k])).join(',') + '}'
}

function buildMeta(id, md) {
  const m = /^builds\/([^/]+)\/([^/]+)$/.exec(String(id || ''))
  if (!m) return null
  const s = buildSummary(md || '')
  return { ...s, title: s.name, season: m[1], slug: m[2] }
}

function cmpDesc(a, b) {
  const xa = String(a.at || '')
  const xb = String(b.at || '')
  if (xa !== xb) return xa < xb ? 1 : -1
  const ia = String(a._id || '')
  const ib = String(b._id || '')
  return ia === ib ? 0 : ia < ib ? 1 : -1
}

function parseCursor(raw) {
  const s = raw ? String(raw) : ''
  if (!s) return { raw: '', at: '', id: '' }
  const sep = s.indexOf('|')
  return sep >= 0
    ? { raw: s, at: s.slice(0, sep), id: s.slice(sep + 1) }
    : { raw: s, at: s, id: '' }
}

function afterCursor(item, cur) {
  if (!cur || !cur.raw) return true
  const rowAt = String(item.at || '')
  if (rowAt < cur.at) return true
  if (rowAt > cur.at) return false
  return cur.id ? String(item._id || '') < cur.id : false
}

function makeCursor(item) {
  return item ? `${String(item.at || '')}|${String(item._id || '')}` : null
}

async function closedPage(col, cursor, pageSize = 200) {
  const cur = parseCursor(cursor)
  let rows
  if (typeof _.lte === 'function') {
    rows = []
    const filter = cur.raw ? { ok: _.neq(0), at: _.lte(cur.at) } : { ok: _.neq(0) }
    const baseQ = col.where(filter).orderBy('at', 'desc').orderBy('_id', 'desc')
    let skip = 0
    while (rows.length <= pageSize) {
      const r = await baseQ.skip(skip).limit(pageSize + 1).get()
      for (const row of r.data) {
        if (afterCursor(row, cur)) {
          rows.push(row)
          if (rows.length > pageSize) break
        }
      }
      if (r.data.length < pageSize + 1) break
      skip += r.data.length
    }
  } else {
    const r = await allDocs(col.where({ ok: _.neq(0) }), pageSize)
    rows = r.data.sort(cmpDesc).filter((row) => afterCursor(row, cur)).slice(0, pageSize + 1)
  }
  const more = rows.length > pageSize ? 1 : 0
  const page = more ? rows.slice(0, pageSize) : rows
  const nextCursor = more ? makeCursor(page[page.length - 1]) : null
  return { rows: page, more, nextCursor }
}

async function allDocs(q, pageSize = 500, maxPages = 40) {
  const out = []
  for (let p = 0; p < maxPages; p++) {
    const r = await q.orderBy('_id', 'asc').skip(out.length).limit(pageSize).get()
    out.push(...r.data)
    if (r.data.length < pageSize) return { data: out, more: 0 }
  }
  return { data: out, more: 1 }
}

async function allBuildBodies() {
  const out = {}
  const q = docs.where({ _id: db.RegExp({ regexp: '^builds/', options: '' }) }).field({ md: true })
  for (let skip = 0; skip < BODY_CAP; skip += BODY_PAGE) {
    const page = await q.orderBy('_id', 'asc').skip(skip).limit(BODY_PAGE).get()
    for (const d of page.data) out[d._id] = d.md
    if (page.data.length < BODY_PAGE) return out
  }
  throw new Error('too many builds')
}

function checked(r) {
  if (r && r.code) throw Object.assign(new Error(r.message || r.code), { code: r.code })
  return r
}

async function runTx(fn) {
  try {
    return await db.runTransaction(fn, 0)
  } catch (e) {
    if (e && e.code === 'DATABASE_TRANSACTION_CONFLICT') throw new Error('conflict')
    throw e
  }
}

async function hit() {
  const d = today()
  const r = await stat.update({ pv: _.inc(HIT_STEP), d: { [d]: _.inc(HIT_STEP) } })
  if (!r.updated) await stat.set({ pv: SEED_PV + HIT_STEP, d: { [d]: HIT_STEP } })
}

let lk = { t: 0, m: null }
let likesPublished = false
async function likeMap() {
  if (lk.m && Date.now() - lk.t < 3e5) return lk.m
  const r = await allDocs(likes, 1000)
  const m = {}
  for (const d of r.data) m[d._id] = d.n
  lk = { t: Date.now(), m }
  return m
}
function invalidateLikes() {
  lk = { t: 0, m: null }
}
async function publishLikes() {
  const m = await likeMap()
  await rotationRoutes.publish(ctx, 'likes.json', m)
  likesPublished = true
  return m
}

const BOT_UA_RE = /OAI-SearchBot|GPTBot|ChatGPT-User|ClaudeBot|Claude-Web|anthropic-ai|Bytespider|CCBot|PerplexityBot|Amazonbot|Meta-ExternalAgent|Applebot|PetalBot|Googlebot|Bingbot|Baiduspider|YandexBot|DuckDuckBot|SemrushBot|AhrefsBot|MJ12bot|DotBot/i
function isBot(event) {
  const h = (event && event.headers) || {}
  const ua = String(h['user-agent'] || h['User-Agent'] || '')
  return Boolean(ua && BOT_UA_RE.test(ua))
}

let sc = { t: 0, d: '', v: null }
let sp = { t: 0, d: '' }
let spInflight = null
async function stats(force = false) {
  const d = today()
  if (!force && sc.d === d && Date.now() - sc.t < 6e4) return sc.v
  const c = (await stat.get()).data[0] || {}
  sc = { t: Date.now(), d, v: { today: (c.d || {})[d] || 0, total: c.pv || 0 } }
  return sc.v
}
async function publishStats(force = false, prefetched = null) {
  const d = today()
  if (!force && sp.d === d && Date.now() - sp.t < STATS_PUBLISH_MS) return null
  if (!force && spInflight) return spInflight
  let task
  task = (async () => {
    try {
      const v = (!force && prefetched && sc.d === d) ? prefetched : await stats(true)
      await rotationRoutes.publish(ctx, 'stats.json', { ...v, d })
      sp = { t: Date.now(), d }
      return v
    } finally {
      if (spInflight === task) spInflight = null
    }
  })()
  if (!force) spInflight = task
  return task
}

const ADMIN_DIGEST = ADMIN ? crypto.createHash('sha256').update(ADMIN).digest() : null
function isAdminToken(v) {
  if (!ADMIN_DIGEST || typeof v !== 'string' || !v) return false
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(v).digest(), ADMIN_DIGEST)
}

function admin(body) {
  if (!isAdminToken(body && body.k)) throw new Error('forbidden')
}

const wc = new Map()
const WC_TTL = 3e5
const WC_MAX = 200

function jwtExpMs(token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (payload && typeof payload === 'object' && typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      return payload.exp * 1000
    }
  } catch {}
  return null
}

async function who(event, need) {
  const t = String((event.headers || {}).authorization || '').replace(/^Bearer\s+/i, '')
  if (!t) throw new Error('forbidden')
  if (isAdminToken(t)) return { uid: 'root', name: '本机', lv: 5 }

  const now = Date.now()
  const cached = wc.get(t)
  const valid = cached && (cached.exp !== undefined ? now <= cached.exp : now - cached.t <= WC_TTL)
  let uid = valid ? cached.uid : ''
  if (cached && !valid) wc.delete(t)
  if (!uid) {
    const sig = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
    let r
    try {
      r = await fetch(AUTH + '/auth/v1/user/me', { headers: { authorization: 'Bearer ' + t }, ...(sig ? { signal: sig } : {}) })
    } catch {
      throw new Error('auth unavailable')
    }
    if (!r.ok) {
      if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error('forbidden')
      throw new Error('auth unavailable')
    }
    uid = String(((await r.json()) || {}).sub || '')
    if (!uid) throw new Error('forbidden')
    const now2 = Date.now()
    const tokenExp = jwtExpMs(t)
    const exp = tokenExp !== null ? Math.min(now2 + WC_TTL, tokenExp) : now2 + WC_TTL
    if (exp > now2) {
      if (wc.size >= WC_MAX) {
        for (const [k, v] of wc) {
          if (v.exp !== undefined ? now2 > v.exp : now2 - v.t > WC_TTL) wc.delete(k)
        }
        while (wc.size >= WC_MAX) {
          const oldest = wc.keys().next().value
          if (oldest === undefined) break
          wc.delete(oldest)
        }
      }
      wc.set(t, { t: now2, exp, uid })
    }
  }
  const row = (await eds.doc(uid).get()).data[0]
  const me = { uid, name: row ? row.name : '', lv: row ? Number(row.lv) || 0 : 0 }
  if (me.lv < need) throw new Error('no permission')
  return me
}

const LEVEL = {
  me: 0, boot: 0,
  hist: 1, edits: 1, chg: 1, chg_batch: 1, edrop: 1, pend: 1, body: 1,
  ssave: 2, bsave: 2, bdiscard: 2, bdrop: 2, smark: 2, sbatch: 2, emark: 2, sdrop: 2, sync_rotation: 2, sync_xur: 2, sync_weekly: 2,
  eds: 4,
  stats: null, hit: null, likes: null, like: null, sub: null,
  list: 'admin', mark: 'admin', pull: 'admin', push: 'admin', rekey: 'admin', drop: 'admin',
  landed: 'admin', rpull: 'admin', rpush: 'admin', rdrop: 'admin', rlanded: 'admin',
}

async function guard(a, body, event) {
  if (!Object.prototype.hasOwnProperty.call(LEVEL, a)) throw new Error('bad action')
  const need = LEVEL[a]
  if (need === null) return null
  if (need === 'admin') { admin(body); return null }
  if (isAdminToken(body && body.k)) return { uid: 'root', name: '本机', lv: 5 }
  return who(event, need)
}

const ctx = {
  db, _, rot, xurDoc, weeklyDoc, likes, subs, docs, recs, edits, eds,
  ENV, BUNGIE_KEY, MAX_MD, wc, Buffer,
  eververseMod, xurMod, weeklyMod,
  cellSpans, cells, rowOf, cellSafe, barePipe,
  isTableRule, firstCellEmpty, isGroupHeaderRow, locateDocEdit,
  closedPage,
  buildId, buildSummary, buildMeta, lacking,
  sha1, fingerprint, canon,
  allDocs, allBuildBodies, checked, runTx, invalidateLikes, publishLikes,
  shopStale: () => rotationRoutes.shopStale(ctx),
}

async function route(a, body, event) {
  const me = await guard(a, body, event)
  if (a === 'stats') {
    if (body.republish) {
      admin(body)
      return { ok: 1, ...(await publishStats(true)) }
    }
    const v = await stats()
    await publishStats(false, v)
    return v
  }
  if (a === 'sync_rotation') return rotationRoutes.syncRotation(ctx, body.slots, body.adaSlots, { force: Boolean(body.force), republish: Boolean(body.republish) })
  if (a === 'sync_xur') return rotationRoutes.syncXurInventory(ctx, body.kyber, { force: Boolean(body.force), republish: Boolean(body.republish) })
  if (a === 'sync_weekly') return rotationRoutes.syncWeeklyRotation(ctx, { force: Boolean(body.force), republish: Boolean(body.republish) })
  if (a === 'me') return authRoutes.me(ctx, body, me)
  if (a === 'eds') return authRoutes.eds(ctx, body, me)
  if (a === 'boot') return buildsRoutes.boot(ctx, body, me)
  if (a === 'body') return buildsRoutes.body(ctx, body)
  if (a === 'ssave') return buildsRoutes.ssave(ctx, body, me)
  if (a === 'bsave') return buildsRoutes.bsave(ctx, body, me)
  if (a === 'bdiscard') return buildsRoutes.bdiscard(ctx, body, me)
  if (a === 'sdrop') return buildsRoutes.sdrop(ctx, body, me)
  if (a === 'bdrop') return buildsRoutes.bdrop(ctx, body, me)
  if (a === 'smark') return buildsRoutes.smark(ctx, body, me)
  if (a === 'sbatch') return buildsRoutes.sbatch(ctx, body, me)
  if (a === 'list') return buildsRoutes.list(ctx)
  if (a === 'mark') return buildsRoutes.mark(ctx, body)
  if (a === 'like') return buildsRoutes.like(ctx, body)
  if (a === 'sub') {
    let subMe = null
    if (body.baseId !== undefined) {
      subMe = isAdminToken(body && body.k) ? { uid: 'root', name: '本机', lv: 5 } : await who(event, 1)
    } else if (isAdminToken(body && body.k)) {
      subMe = { uid: 'root', name: '本机', lv: 5 }
    } else if ((event.headers || {}).authorization) {
      try { subMe = await who(event, 1) } catch { subMe = null }
    }
    return buildsRoutes.sub(ctx, body, subMe)
  }
  if (a === 'rekey') return buildsRoutes.rekey(ctx)
  if (a === 'drop') return buildsRoutes.drop(ctx, body)
  if (a === 'hist') return editsRoutes.hist(ctx, body)
  if (a === 'edits') return editsRoutes.edits(ctx, body)
  if (a === 'chg') return editsRoutes.chg(ctx, body, me)
  if (a === 'chg_batch') return editsRoutes.chgBatch(ctx, body, me)
  if (a === 'edrop') return editsRoutes.edrop(ctx, body, me)
  if (a === 'pend') return editsRoutes.pend(ctx, body)
  if (a === 'emark') return editsRoutes.emark(ctx, body, me)
  if (a === 'pull') return editsRoutes.pull(ctx, body)
  if (a === 'push') return editsRoutes.push(ctx, body)
  if (a === 'landed') return editsRoutes.landed(ctx, body)
  if (a === 'rpull') return editsRoutes.rpull(ctx, body)
  if (a === 'rpush') return editsRoutes.rpush(ctx, body)
  if (a === 'rdrop') return editsRoutes.rdrop(ctx, body)
  if (a === 'rlanded') return editsRoutes.rlanded(ctx, body)
  if (a === 'hit') {
    if (isBot(event)) return body.s === 0 ? { ok: 1 } : stats()
    await hit()
    const v = await publishStats(false)
    return body.s === 0 ? { ok: 1 } : (v || stats())
  }
  if (a === 'likes') {
    if (body.republish) {
      admin(body)
      invalidateLikes()
      await publishLikes()
      return { ok: 1 }
    }
    const m = await likeMap()
    if (!likesPublished) {
      await rotationRoutes.publish(ctx, 'likes.json', m)
      likesPublished = true
    }
    return m
  }
  throw new Error('bad action')
}

const INTERNAL_NAMES = new Set(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError'])
function isInternalError(e) {
  if (!e || typeof e !== 'object') return true
  if (typeof e.code === 'string' && e.code.startsWith('ERR_')) return true
  return e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError
    || e instanceof SyntaxError || e instanceof URIError || e instanceof EvalError
    || INTERNAL_NAMES.has(e.name)
}

exports.main = async (event = {}) => {
  if (event.Type === 'Timer' || (event.TriggerName && !event.httpMethod)) {
    const trig = String(event.TriggerName || '')
    try {
      if (trig.includes('xur')) return await rotationRoutes.syncXurInventory(ctx)
      if (trig.includes('weekly')) return await rotationRoutes.syncWeeklyRotation(ctx)
      return await rotationRoutes.syncRotation(ctx)
    } catch (e) {
      return { ok: 0, error: String(e.message || e) }
    }
  }
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: HEAD, body: '' }
  const q = (event.queryStringParameters && typeof event.queryStringParameters === 'object') ? event.queryStringParameters : {}
  let body = {}
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body
    body = JSON.parse(raw || '{}')
  } catch {
    body = {}
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) body = {}
  try {
    const a = q.a || body.a
    if (process.env.TENCENTCLOUD_RUNENV && Math.random() < 0.05) {
      const h = event.headers || {}
      console.log('[SAMPLE]', JSON.stringify({
        a,
        m: event.httpMethod || '',
        xff: h['x-forwarded-for'] || h['X-Forwarded-For'] || '',
        ori: h.origin || h.Origin || '',
        ref: h.referer || h.Referer || '',
        ua: h['user-agent'] || h['User-Agent'] || '',
      }))
    }
    const out = await route(a, body, event)
    return { statusCode: 200, headers: HEAD, body: JSON.stringify(out) }
  } catch (e) {
    if (isInternalError(e)) {
      console.error(e)
      return { statusCode: 500, headers: HEAD, body: JSON.stringify({ error: 'server error' }) }
    }
    return { statusCode: 400, headers: HEAD, body: JSON.stringify({ error: String(e && e.message ? e.message : e) }) }
  }
}
