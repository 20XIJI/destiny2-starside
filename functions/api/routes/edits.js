'use strict'

const zlib = require('zlib')

const MAX_ONE = 8 * 1024
const MAX_BATCH = 30
const EDITS_PAGE = 200
const REC_ID = /^(inventory-items|sandbox-perks|traits|stats|equipable-item-sets|minted)\/\d+$/
const SET_REC_ID = /^equipable-item-sets\/\d+$/
const REC_PATH = /^(i18n\/zh-CN|enhanced|weaponTypes|authors|variants)(\/[^/]+)+$/
const NEW_LEAF_ANY = [
  /^i18n\/zh-CN\/realgame_details$/,
  /^i18n\/zh-CN\/site_authors\/(LGpig|Aegis)\/(role|lgpig_tier|lgpig_source|aegis_tier|aegis_source|dps|total_damage|barrel|magazine|perk1|perk2|origin|masterwork|notes|explanation_[1-3]|lgpig_tier_explanation)$/,
  /^authors\/LGpig\/(评级|应用场景|获取地点|notes)$/,
]
const NEW_LEAF_SET = /^i18n\/zh-CN\/(来源|赛季|更新|类型)$/
const PROSE_REC = /\/(realgame_details(#\d+)?|效果|说明)$/
const OP_SET = new Set(['replace', 'insert_after', 'delete', 'reorder'])
const KEY_ROW_RE = /^(?:(?:perk|trait|stat|set):)?\d+(?: (?:(?:perk|trait|stat|set):)?\d+)* {2}\S/
const NEW_WEAPON_ROW_RE = /^\d+ {2}\S+/
const CARD_LINE_RE = /^卡片：[\w-]+(?:、[\w-]+)*$/
const REC_BATCH = 500

function isNewLeaf(rec, path) {
  if (NEW_LEAF_ANY.some((re) => re.test(path))) return true
  return SET_REC_ID.test(String(rec || '')) && NEW_LEAF_SET.test(path)
}

function isGroupFirstRow(ctx, lines, idx) {
  const line = lines[idx] || ''
  if (!line.startsWith('|') || ctx.isTableRule(line) || ctx.firstCellEmpty(line)) return false
  return ctx.isTableRule(lines[idx - 1] || '') || ctx.isGroupHeaderRow(line, lines[idx + 1] || '')
}

function sanitizeAnchor(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out = {}
  if (typeof raw.sect === 'string' && raw.sect.trim()) out.sect = raw.sect.trim().slice(0, 200)
  if (Array.isArray(raw.rowId)) {
    const rowId = raw.rowId.slice(0, 4).map((x) => String(x ?? '').slice(0, 200))
    if (rowId.length) out.rowId = rowId
  }
  return (out.sect || out.rowId) ? out : null
}

function tableRowCtx(ctx, lines, idx) {
  const line = lines[idx] || ''
  if (!line.startsWith('|')) return null
  if (!ctx.isTableRule(line)) return ctx.rowOf(lines, idx)
  if (idx < 1) return null
  const headLine = lines[idx - 1] || ''
  const sp = ctx.cellSpans(headLine)
  if (!sp || !sp.length) return null
  return { head: sp.map(([a, b]) => headLine.slice(a, b)), cells: [], id: [] }
}

function patch(md, at, after, op = 'replace') {
  const lines = md.split('\n')
  if (op === 'insert_after') {
    lines.splice(at.line + (at.len || 1), 0, ...String(after).split('\n'))
  } else if (op === 'delete') {
    lines.splice(at.line, at.len || 1)
  } else if (at.span) {
    lines[at.line] = lines[at.line].slice(0, at.span[0]) + after + lines[at.line].slice(at.span[1])
  } else {
    lines.splice(at.line, at.len || 1, ...String(after).split('\n'))
  }
  return lines.join('\n')
}

function normDocAfter(after, isTable) {
  const s = String(after ?? '').replace(/\r\n/g, '\n')
  return isTable
    ? s.replace(/\n+/g, '\\\\')
    : s.replace(/^[ \t]*\\\\[ \t]*$/gm, '').replace(/\\\\/g, '\n')
}

function normRecAfter(after, path) {
  const s = String(after ?? '').replace(/\r\n/g, '\n')
  return PROSE_REC.test(path) ? s : s.replace(/\n+/g, '\\\\')
}

function checkRecRequired(doc, rec, path, text) {
  if (String(text).trim() !== '') return
  if (path.endsWith('/site_when')) throw new Error('empty forbidden')
  if (path.endsWith('/realgame_details') && (SET_REC_ID.test(String(rec || '')) || doc === 'keys/armor-sets')) {
    throw new Error('empty forbidden')
  }
}

function validateDocOp(ctx, doc, lines, op, at, cell, before, rawAfter, checkNoop) {
  const line0 = lines[at.line] || ''
  if (op === 'replace') {
    const text = normDocAfter(rawAfter, line0.startsWith('|'))
    if (checkNoop && text === before) throw new Error('没改动')
    if (at.span && cell === 0 && text.trim() === '' && isGroupFirstRow(ctx, lines, at.line)) {
      throw new Error('empty forbidden')
    }
    const unsafe = ctx.cellSafe(text, Boolean(at.span))
    if (unsafe) throw new Error(unsafe)
    return text
  }
  if (op === 'insert_after') {
    if (!/^docs\/[\w-]+$/.test(doc) || cell !== -1) throw new Error('bad op')
    if (line0.startsWith('|')) {
      if (ctx.isTableRule(lines[at.line + 1] || '')) throw new Error('bad op')
      const text = String(rawAfter ?? '').replace(/\r\n/g, '\n')
      if (!text.trim()) throw new Error('empty forbidden')
      if (text.includes('\n') || !text.startsWith('|')) throw new Error('bad cols')
      const wantCols = ctx.cells(line0)
      const gotCols = ctx.cells(text)
      if (!wantCols || gotCols !== wantCols) throw new Error('bad cols')
      const spans = ctx.cellSpans(text)
      if (!spans || spans.length !== wantCols) throw new Error('bad cols')
      if (ctx.isTableRule(line0) && ctx.firstCellEmpty(text)) throw new Error('empty forbidden')
      for (const [a, b] of spans) {
        const unsafe = ctx.cellSafe(text.slice(a, b), true)
        if (unsafe) throw new Error(unsafe)
      }
      return text
    }
    const text = normDocAfter(rawAfter, false)
    if (!text.trim()) throw new Error('empty forbidden')
    const unsafe = ctx.cellSafe(text, false)
    if (unsafe) throw new Error(unsafe)
    return text
  }
  if (op === 'delete') {
    if (!/^docs\/[\w-]+$/.test(doc) || cell !== -1) throw new Error('bad op')
    if (String(rawAfter ?? '') !== '') throw new Error('bad op')
    const nextLine = lines[at.line + (at.len || 1)] || ''
    if (ctx.isTableRule(line0) || (line0.startsWith('|') && ctx.isTableRule(nextLine))) throw new Error('bad op')
    if (ctx.isGroupHeaderRow(line0, nextLine)) {
      throw new Error('empty forbidden')
    }
    return ''
  }
  if (op === 'reorder') {
    const isKeys = /^keys\/[\w-]+$/.test(doc) && doc !== 'keys/artifact-mods' && doc !== 'keys/armor-sets'
    const isPveFarming = doc === 'docs/pve-farming'
    if ((!isKeys && !isPveFarming) || cell !== -1) throw new Error('bad op')
    const bNorm = String(before).replace(/\r\n/g, '\n')
    const aNorm = String(rawAfter ?? '').replace(/\r\n/g, '\n')
    if (checkNoop && aNorm === bNorm) throw new Error('没改动')
    if (!bNorm.trim() || !aNorm.trim()) throw new Error('bad reorder')
    const bLines = bNorm.split('\n')
    const aLines = aNorm.split('\n')
    if (isKeys) {
      if (!bLines.every((l) => KEY_ROW_RE.test(l))) throw new Error('bad reorder')
      const orig = new Set(bLines)
      if (new Set(aLines).size !== aLines.length) throw new Error('bad reorder')
      for (const l of aLines) {
        if (!orig.has(l) && !NEW_WEAPON_ROW_RE.test(l)) throw new Error('bad reorder')
      }
      return aNorm
    }
    if (!bLines.every((l) => CARD_LINE_RE.test(l)) || !aLines.every((l) => CARD_LINE_RE.test(l))) {
      throw new Error('bad reorder')
    }
    for (const l of aLines) {
      const slugs = l.slice(3).split('、')
      if (new Set(slugs).size !== slugs.length) throw new Error('bad reorder')
    }
    return aNorm
  }
  throw new Error('bad op')
}

function flatOf(cur) {
  const flat = JSON.parse(cur.json)
  if (!flat || typeof flat !== 'object' || Array.isArray(flat)
      || Object.values(flat).some((v) => typeof v !== 'string')) throw new Error('bad rec')
  return flat
}

function leaf(flat, path, rec) {
  if (Object.prototype.hasOwnProperty.call(flat, path)) return flat[path]
  return isNewLeaf(rec, path) ? '' : null
}

async function recsOf(ctx, ids, fields) {
  const out = {}
  const parts = []
  for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100))
  const got = await Promise.all(parts.map((part) => {
    const q = ctx.recs.where({ _id: ctx._.in(part) })
    return (fields ? q.field(fields) : q).limit(part.length).get()
  }))
  for (const r of got) for (const d of r.data) out[d._id] = d
  return out
}

async function hist(ctx, body) {
  const d = (await ctx.edits.doc(String(body.id)).get()).data[0]
  if (!d) throw new Error('no edit')
  return { diff: d.diff || '' }
}

async function edits(ctx, body = {}) {
  const cur = ctx.parseCursor(body && body.cursor)
  let rows
  if (typeof ctx._.lte === 'function') {
    rows = []
    const filter = cur.raw ? { ok: ctx._.neq(0), at: ctx._.lte(cur.at) } : { ok: ctx._.neq(0) }
    const baseQ = ctx.edits.where(filter).orderBy('at', 'desc').orderBy('_id', 'desc')
    let skip = 0
    while (rows.length <= EDITS_PAGE) {
      const r = await baseQ.skip(skip).limit(EDITS_PAGE + 1).get()
      for (const row of r.data) {
        if (ctx.afterCursor(row, cur)) {
          rows.push(row)
          if (rows.length > EDITS_PAGE) break
        }
      }
      if (r.data.length < EDITS_PAGE + 1) break
      skip += r.data.length
    }
  } else {
    const r = await ctx.allDocs(ctx.edits.where({ ok: ctx._.neq(0) }), EDITS_PAGE)
    rows = r.data.sort(ctx.cmpDesc).filter((row) => ctx.afterCursor(row, cur)).slice(0, EDITS_PAGE + 1)
  }
  const more = rows.length > EDITS_PAGE ? 1 : 0
  const page = more ? rows.slice(0, EDITS_PAGE) : rows
  const nextCursor = more ? ctx.makeCursor(page[page.length - 1]) : null
  return { edits: page, more, nextCursor }
}

async function chg(ctx, body, me) {
  const op = body.op == null ? 'replace' : String(body.op)
  if (!OP_SET.has(op)) throw new Error('bad op')

  if (body.rec !== undefined) {
    if (op !== 'replace') throw new Error('bad op')
    const doc = String(body.doc || '')
    const rec = String(body.rec || '')
    const path = String(body.path || '')
    if (!/^keys\/[\w-]+$/.test(doc)) throw new Error('bad doc')
    if (!REC_ID.test(rec)) throw new Error('bad rec')
    if (!REC_PATH.test(path)) throw new Error('bad path')
    const before = String(body.before ?? '')
    const after = normRecAfter(body.after, path)
    if (after === before) throw new Error('没改动')
    if (after.length > MAX_ONE || before.length > MAX_ONE) throw new Error('bad text')
    const cur = (await ctx.recs.doc(rec).get()).data[0]
    if (!cur) {
      if (!isNewLeaf(rec, path) || before !== '') throw new Error('no rec')
    } else if (leaf(flatOf(cur), path, rec) !== before) {
      throw new Error('stale')
    }
    checkRecRequired(doc, rec, path, after)
    const unsafe = ctx.cellSafe(after, !ctx.barePipe(before))
    if (unsafe) throw new Error(unsafe)
    const set = {
      doc, rec, path, label: String(body.label || '').slice(0, 200), kind: 'rec',
      before, after, ok: 0, at: new Date().toISOString(), by: me.name, uid: me.uid
    }
    const old = await ctx.edits.where({ rec, path, uid: me.uid, ok: 0 }).limit(1).get()
    if (old.data.length) {
      const u = await ctx.edits.where({ _id: old.data[0]._id, ok: 0 }).update(set)
      if (u.updated !== 1) throw new Error('conflict')
      return { ok: 1, id: old.data[0]._id }
    }
    const r = await ctx.edits.add(set)
    return { ok: 1, id: r.id }
  }

  const doc = String(body.doc || '')
  const cur = (await ctx.docs.doc(doc).get()).data[0]
  if (!cur) throw new Error('no doc')
  const before = String(body.before ?? '')
  const after = String(body.after ?? '')
  if (op === 'replace' && after === before) throw new Error('没改动')
  if (after.length > MAX_ONE || before.length > MAX_ONE) throw new Error('bad text')
  if (op !== 'replace' && !before) throw new Error('bad text')
  const blk = Number(body.blk)
  const cell = body.cell == null ? -1 : Number(body.cell)
  if (!Number.isInteger(blk) || blk < 0) throw new Error('bad blk')
  if (!Number.isInteger(cell) || cell < -1) throw new Error('bad cell')
  const anchor = sanitizeAnchor(body.anchor)
  const lines = cur.md.split('\n')
  const at0 = ctx.locateDocEdit(lines, { blk, cell, op, before, anchor })
  if (!at0) throw new Error('stale')
  const at = new Date().toISOString()
  const text = validateDocOp(ctx, doc, lines, op, at0, cell, before, after, true)
  const set = {
    doc, blk, cell, before, after: text, ok: 0, at, by: me.name, uid: me.uid,
    ...(op !== 'replace' ? { op } : {}),
    ...(anchor ? { anchor } : {}),
  }
  const rowCtx = at0.span ? ctx.rowOf(lines, at0.line) : tableRowCtx(ctx, lines, at0.line)
  if (rowCtx) set.ctx = rowCtx
  if (op === 'insert_after') {
    const editId = typeof body.editId === 'string' ? body.editId.trim() : ''
    if (editId) {
      const u = await ctx.edits.where({ _id: editId, doc, uid: me.uid, ok: 0, op: 'insert_after' }).update(set)
      if (u.updated !== 1) throw new Error('conflict')
      return { ok: 1, id: editId }
    }
    const r = await ctx.edits.add(set)
    return { ok: 1, id: r.id }
  }
  const old = await ctx.edits.where({ doc, uid: me.uid, ok: 0, blk, cell }).limit(10).get()
  const match = old.data.find((row) => (row.op || 'replace') === op)
  if (match) {
    const u = await ctx.edits.where({ _id: match._id, ok: 0 }).update(set)
    if (u.updated !== 1) throw new Error('conflict')
    return { ok: 1, id: match._id }
  }
  const r = await ctx.edits.add(set)
  return { ok: 1, id: r.id }
}

async function chgBatch(ctx, body, me) {
  const items = body.items
  if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH) throw new Error('bad batch')
  const results = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!item || typeof item !== 'object') {
      results.push({ i, ok: 0, error: 'bad batch' })
      continue
    }
    try {
      const r = await chg(ctx, item, me)
      results.push({ i, ok: 1, id: r.id })
    } catch (e) {
      results.push({ i, ok: 0, error: String(e && e.message ? e.message : e) })
    }
  }
  return { ok: 1, results }
}

async function edrop(ctx, body, me) {
  const id = String(body.id || '').trim()
  if (!id) throw new Error('bad id')
  const r = await ctx.edits.where({ _id: id, uid: me.uid, ok: 0 }).remove()
  if (r.deleted !== 1) throw new Error('conflict')
  return { ok: 1 }
}

async function pend(ctx, body) {
  const doc = String(body.doc || '')
  const want = body.recs && typeof body.recs === 'object'
    ? Object.keys(body.recs).filter((id) => REC_ID.test(id)) : null
  async function pendRecsOf(ids) {
    const parts = []
    for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100))
    const got = await Promise.all(parts.map((part) =>
      ctx.edits.where({ kind: 'rec', ok: 0, rec: ctx._.in(part) }).limit(500).get()))
    const rows = []
    for (const x of got) rows.push(...x.data)
    return rows
  }
  const [r, one, rp, rs] = await Promise.all([
    ctx.allDocs(ctx.edits.where({ doc, ok: 0 }), 200),
    (body.judge || body.md) ? ctx.docs.doc(doc).get() : Promise.resolve(null),
    want ? pendRecsOf(want) : Promise.resolve(null),
    want ? recsOf(ctx, want, { json: true, hash: true, by: true, at: true }) : Promise.resolve(null),
  ])
  const cur = one ? one.data[0] : null
  const md = cur ? cur.md : ''
  let pending = r.data
  if (want) {
    const on = new Set(want)
    pending = pending.filter((e) => e.kind !== 'rec').concat(rp.filter((e) => on.has(e.rec)))
  }
  if (body.judge) {
    const ids = [...new Set(pending.filter((e) => e.kind === 'rec').map((e) => e.rec))]
    const now = ids.length ? await recsOf(ctx, ids) : {}
    const lines = md ? md.split('\n') : []
    pending = pending.map((e) => {
      if (e.kind === 'rec') {
        const curVal = now[e.rec] ? leaf(flatOf(now[e.rec]), e.path, e.rec) : (isNewLeaf(e.rec, e.path) ? '' : null)
        return { ...e, stale: curVal !== e.before }
      }
      const at = ctx.locateDocEdit(lines, e)
      const rowCtx = at
        ? (at.span ? ctx.rowOf(lines, at.line) : tableRowCtx(ctx, lines, at.line)) || e.ctx
        : e.ctx
      return rowCtx ? { ...e, stale: !at, ctx: rowCtx } : { ...e, stale: !at }
    })
  }
  const out = { pend: pending }
  if (want) {
    out.recs = {}
    for (const id of want) {
      const got = rs[id]
      if (got && got.hash !== body.recs[id]) out.recs[id] = { json: got.json, hash: got.hash, by: got.by, at: got.at }
    }
  }
  if (body.md) { out.md = md; out.hash = cur ? cur.hash : '' }
  if (body.stale || (body.hash && out.hash && body.hash !== out.hash)) {
    out.done = (await ctx.edits.where({ doc, ok: 1 }).orderBy('at', 'desc').limit(500).get()).data
      .filter((e) => e.kind !== 'rec')
  }
  return out
}

async function emark(ctx, body, me) {
  const jobs = body.jobs
  if (!Array.isArray(jobs) || !jobs.length
      || jobs.some((j) => !j || typeof j.id !== 'string' || !j.id.trim()
        || (j.ok !== 1 && j.ok !== -1))
      || new Set(jobs.map((j) => j.id)).size !== jobs.length) throw new Error('bad jobs')
  if (jobs.length > 49) throw new Error('batch too large')
  const at = new Date().toISOString()
  const updated = (r) => {
    if (ctx.checked(r).updated !== 1) throw new Error('conflict')
  }
  return ctx.runTx(async (tx) => {
    const groups = new Map()
    const cells = new Map()
    for (const job of jobs) {
      const e = ctx.checked(await tx.collection('edits').doc(job.id).get()).data
      if (!e) throw new Error('no edit')
      if (Number(e.ok) !== 0) throw new Error('conflict')
      if (job.ok === 1) {
        const into = e.kind === 'rec' ? cells : groups
        const key = e.kind === 'rec' ? e.rec : e.doc
        if (!into.has(key)) into.set(key, [])
        into.get(key).push(e)
      }
    }
    if (2 * jobs.length + 2 * (groups.size + cells.size) + 2 > 100) throw new Error('batch too large')
    const recChanges = []
    for (const [id, proposals] of cells) {
      const cur = ctx.checked(await tx.collection('recs').doc(id).get()).data
      let flat
      let create = false
      if (!cur) {
        if (proposals.some((e) => !isNewLeaf(id, e.path) || e.before !== '')) throw new Error('no rec')
        flat = {}
        create = true
      } else {
        flat = flatOf(cur)
      }
      const seen = new Set()
      for (const e of proposals) {
        if (seen.has(e.path) || leaf(flat, e.path, id) !== e.before) throw new Error('conflict')
        seen.add(e.path)
        const text = normRecAfter(e.after, e.path)
        checkRecRequired(e.doc, id, e.path, text)
        const unsafe = ctx.cellSafe(text, !ctx.barePipe(e.before))
        if (unsafe) throw new Error(unsafe)
        flat[e.path] = text
      }
      recChanges.push({ id, json: ctx.canon(flat), by: proposals[proposals.length - 1].by, create })
    }
    const changes = []
    for (const [id, proposals] of groups) {
      const cur = ctx.checked(await tx.collection('docs').doc(id).get()).data
      if (!cur) throw new Error('no doc')
      const lines = cur.md.split('\n')
      const offsets = []
      let offset = 0
      for (const line of lines) { offsets.push(offset); offset += line.length + 1 }
      const hits = proposals.map((e, seq) => {
        const op = e.op == null ? 'replace' : String(e.op)
        if (!OP_SET.has(op)) throw new Error('bad op')
        const hit = ctx.locateDocEdit(lines, e)
        if (!hit) throw new Error('conflict')
        const last = hit.line + (hit.len || 1) - 1
        const lineEnd = offsets[last] + lines[last].length
        const start = op === 'insert_after'
          ? lineEnd
          : offsets[hit.line] + (hit.span ? hit.span[0] : 0)
        const end = op === 'insert_after'
          ? lineEnd
          : (hit.span ? offsets[hit.line] + hit.span[1] : lineEnd)
        const cell = e.cell == null ? -1 : Number(e.cell)
        const text = validateDocOp(ctx, id, lines, op, hit, cell, e.before, e.after, false)
        return { hit, op, start, end, text, at: String(e.at || ''), seq }
      }).sort((a, b) => a.start - b.start || a.end - b.end
        || (a.at === b.at ? 0 : a.at < b.at ? -1 : 1) || a.seq - b.seq)
      for (let i = 1; i < hits.length; i++) {
        const prev = hits[i - 1]
        const curHit = hits[i]
        const sameInsert = prev.op === 'insert_after' && curHit.op === 'insert_after'
          && prev.hit.line === curHit.hit.line && (prev.hit.len || 1) === (curHit.hit.len || 1)
        const touchesLineEnd = curHit.op === 'insert_after' && prev.op !== 'insert_after'
          && curHit.start === prev.end && !(prev.op === 'replace' && prev.hit.span)
        if (!sameInsert && (curHit.start < prev.end || curHit.start === prev.start || touchesLineEnd)) {
          throw new Error('conflict')
        }
      }
      let md = cur.md
      for (let i = hits.length - 1; i >= 0; i--) md = patch(md, hits[i].hit, hits[i].text, hits[i].op)
      changes.push({ id, md, by: proposals[proposals.length - 1].by })
    }
    for (const change of changes) {
      updated(await tx.collection('docs').doc(change.id).update({
        md: change.md, hash: ctx.sha1(change.md), at, by: change.by
      }))
    }
    for (const change of recChanges) {
      const hash = ctx.sha1(change.json)
      if (change.create) {
        ctx.checked(await tx.collection('recs').doc(change.id).set({
          json: change.json, hash, at, by: change.by, landed: ''
        }))
      } else {
        updated(await tx.collection('recs').doc(change.id).update({
          json: change.json, hash, at, by: change.by
        }))
      }
    }
    for (let i = 0; i < jobs.length; i++) {
      updated(await tx.collection('edits').doc(jobs[i].id).update({ ok: jobs[i].ok, okBy: me.name, at }))
    }
    return { ok: 1 }
  })
}

async function pull(ctx, body) {
  const q = body.heads ? ctx.docs.field({ md: false, prevMd: false }) : ctx.docs
  const r = await ctx.allDocs(q, 500)
  return { docs: r.data, more: r.more }
}

async function push(ctx, body) {
  const md = body.gz ? zlib.gunzipSync(ctx.Buffer.from(body.gz, 'base64')).toString() : String(body.md || '')
  const id = String(body.id || '')
  if (!id || md.length > ctx.MAX_MD) throw new Error('bad md')
  const hash = ctx.sha1(md)
  const meta = ctx.buildMeta(id, md)
  const set = { md, hash, ...(meta ? { meta } : {}), prevMd: '', at: new Date().toISOString(), by: '本机', landed: hash }
  if (body.baseHash !== undefined) {
    const expected = String(body.baseHash)
    await ctx.runTx(async (tx) => {
      const cur = ctx.checked(await tx.collection('docs').doc(id).get()).data
      if (expected === '') {
        if (cur) throw new Error('conflict')
        ctx.checked(await tx.collection('docs').doc(id).set(set))
      } else {
        if (!cur || cur.hash !== expected) throw new Error('conflict')
        ctx.checked(await tx.collection('docs').doc(id).update(set))
      }
    })
    return { ok: 1 }
  }
  const r = await ctx.docs.doc(id).update(set)
  if (!r.updated) await ctx.docs.doc(id).set(set)
  return { ok: 1 }
}

async function rpull(ctx, body) {
  const skip = Number(body.skip) || 0
  let q = ctx.recs.orderBy('_id', 'asc').skip(skip).limit(1000)
  if (body.heads) q = q.field({ json: false })
  const r = await q.get()
  return { recs: r.data, more: r.data.length >= 1000 ? 1 : 0 }
}

async function rpush(ctx, body) {
  const rows = JSON.parse(zlib.gunzipSync(ctx.Buffer.from(String(body.gz || ''), 'base64')).toString())
  if (!Array.isArray(rows) || !rows.length || rows.length > REC_BATCH) throw new Error('bad batch')
  const at = new Date().toISOString()
  const sets = rows.map((row) => {
    const id = String((row || [])[0] || '')
    const json = String((row || [])[1] || '')
    const baseHash = (row || []).length > 2 ? String(row[2] || '') : undefined
    if (!REC_ID.test(id)) throw new Error('bad rec')
    const flat = flatOf({ json })
    if (Object.keys(flat).some((k) => !REC_PATH.test(k)) || ctx.canon(flat) !== json) throw new Error('bad rec')
    return [id, { json, hash: ctx.sha1(json), landed: ctx.sha1(json), at, by: '本机' }, baseHash]
  })
  for (let i = 0; i < sets.length; i += 20) {
    await Promise.all(sets.slice(i, i + 20).map(async ([id, set, baseHash]) => {
      if (baseHash === undefined) return ctx.recs.doc(id).set(set)
      if (baseHash === '') {
        const cur = (await ctx.recs.doc(id).get()).data[0]
        if (cur) throw new Error('conflict')
        return ctx.recs.doc(id).set(set)
      }
      const r = await ctx.recs.where({ _id: id, hash: baseHash }).update(set)
      if (r.updated !== 1) throw new Error('conflict')
    }))
  }
  return { ok: 1, n: sets.length }
}

async function rdrop(ctx, body) {
  const items = Array.isArray(body.items) ? body.items : []
  if (!items.length || items.length > REC_BATCH) throw new Error('bad batch')
  for (const item of items) {
    const id = String((item || [])[0] || '')
    if (!REC_ID.test(id) || typeof (item || [])[1] !== 'string') throw new Error('bad batch')
  }
  for (let i = 0; i < items.length; i += 20) {
    await Promise.all(items.slice(i, i + 20).map(async ([id, baseHash]) => {
      await ctx.runTx(async (tx) => {
        const cur = ctx.checked(await tx.collection('recs').doc(String(id)).get()).data
        if (cur && cur.hash !== baseHash) throw new Error('conflict')
        if (cur) ctx.checked(await tx.collection('recs').doc(String(id)).remove())
      })
    }))
  }
  return { ok: 1 }
}

async function rlanded(ctx, body) {
  const items = Array.isArray(body.items) ? body.items : []
  if (!items.length || items.length > REC_BATCH) throw new Error('bad batch')
  for (const [id, hash] of items) {
    if (!REC_ID.test(String(id)) || !/^[0-9a-f]{40}$/.test(String(hash))) throw new Error('bad landed')
  }
  for (let i = 0; i < items.length; i += 20) {
    const r = await Promise.all(
      items.slice(i, i + 20).map(([id, hash]) => ctx.recs.doc(String(id)).update({ landed: String(hash) }))
    )
    if (r.some((x) => !x.updated)) throw new Error('no rec')
  }
  return { ok: 1 }
}

async function landed(ctx, body) {
  const id = String(body.id || '')
  const hash = String(body.hash || '')
  if (!id || !/^[0-9a-f]{40}$/.test(hash)) throw new Error('bad landed')
  const r = await ctx.docs.doc(id).update({ landed: hash, prevMd: '' })
  if (!r.updated) throw new Error('no doc')
  return { ok: 1 }
}

module.exports = { hist, edits, chg, chgBatch, edrop, pend, emark, pull, push, rpull, rpush, rdrop, rlanded, landed, isNewLeaf, MAX_BATCH }
