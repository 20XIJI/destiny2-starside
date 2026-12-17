'use strict'

const crypto = require('crypto')
const zlib = require('zlib')
const REC_SCHEMA = require('../rec-schema.json')

const MAX_ONE = 8 * 1024
const MAX_BATCH = 30
const REC_ID = new RegExp(REC_SCHEMA.idPattern)
const DOC_ID = /^(?:docs|keys)\/[\w-]+$/
const REC_DROP_ID = /^[a-z0-9][a-z0-9/_:-]*$/
const OP_SET = new Set(['replace', 'insert_after', 'delete', 'reorder'])
const KEY_ROW_RE = /^(?:(?:item|perk|trait|stat|set):\d+|site:[a-z0-9][a-z0-9-]+) {2}\S/
const NEW_WEAPON_ROW_RE = /^item:\d+ {2}\S+/
const CARD_LINE_RE = /^卡片：[\w-]+(?:、[\w-]+)*$/
const EXTRA_LINE_BREAKS = '\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029'
const REC_BATCH = 500

function compileGlob(pat) {
  return new RegExp('^' + pat.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\d+') + '$')
}

const DOMAIN_SPEC = Object.fromEntries(
  Object.entries(REC_SCHEMA.domains).map(([dom, spec]) => [dom, {
    leaves: new Set(spec.leaves || []),
    nested: (spec.nested || []).map(compileGlob),
    prose: (spec.prose || []).map(compileGlob),
    required: Object.entries(spec.required || {}).map(([pat, rule]) => [compileGlob(pat), rule]),
  }])
)

function parseRecId(rec) {
  const s = String(rec || '')
  const m = REC_ID.exec(s)
  if (!m) return null
  const domain = m[1]
  return { domain, ref: s.slice(domain.length + 1) }
}

function isValidPath(rec, path) {
  const p = parseRecId(rec)
  if (!p) return false
  const spec = DOMAIN_SPEC[p.domain]
  if (!spec) return false
  const k = String(path || '')
  return spec.leaves.has(k) || spec.nested.some((re) => re.test(k))
}

function isNewLeaf(rec, path) {
  const p = parseRecId(rec)
  if (!p) return false
  const spec = DOMAIN_SPEC[p.domain]
  if (!spec) return false
  return spec.leaves.has(String(path || ''))
}

function isProse(rec, path) {
  const p = parseRecId(rec)
  if (!p) return false
  const spec = DOMAIN_SPEC[p.domain]
  if (!spec) return false
  const k = String(path || '')
  return spec.prose.some((re) => re.test(k))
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

function normRecAfter(after, rec, path) {
  const s = String(after ?? '').replace(/\r\n/g, '\n')
  return isProse(rec, path) ? s : s.replace(/\n+/g, '\\\\')
}

function checkRecRequired(doc, rec, path, text) {
  if (String(text).trim() !== '') return
  const p = parseRecId(rec)
  if (!p) return
  const reqs = DOMAIN_SPEC[p.domain]?.required || []
  for (const [rx, rule] of reqs) {
    if (!rx.test(path)) continue
    if (rule === '*') throw new Error('empty forbidden')
    if (rule && rule.endsWith('*') && p.ref.startsWith(rule.slice(0, -1))) {
      throw new Error('empty forbidden')
    }
  }
  if (path === 'details' && doc === 'keys/armor-sets') {
    throw new Error('empty forbidden')
  }
}

// 每个年份必须仍有一张五列表和至少一季。审核还要检查整批合并后的结果。
function checkChronicle(ctx, md) {
  let rows = -1
  for (const raw of md.split('\n')) {
    if (raw.startsWith('## ')) {
      if (rows !== -1 && rows < 3) throw new Error('bad heading')
      rows = 0
      continue
    }
    const line = raw.trim()
    if (!line || rows === -1) continue
    const spans = ctx.cellSpans(line)
    if (spans?.length !== 5 || (rows === 1 && !ctx.isTableRule(line))) throw new Error('bad cols')
    if (rows >= 2 && (!/^S\d+$/.test(line.slice(...spans[0])) || !line.slice(...spans[1]).trim())) {
      throw new Error('bad cols')
    }
    rows++
  }
  if (rows < 3) throw new Error('bad heading')
}

function validateDocOp(ctx, doc, lines, op, at, cell, before, rawAfter, checkNoop) {
  if (!DOC_ID.test(doc)) throw new Error('bad doc')
  const line0 = lines[at.line] || ''
  const text = op === 'replace' || op === 'insert_after'
    ? normDocAfter(rawAfter, line0.startsWith('|')) : ''
  if (doc === 'docs/seasons') {
    // Python splitlines() 还会把这些字符当作换行。
    for (const sep of EXTRA_LINE_BREAKS) {
      if (text.includes(sep)) throw new Error('bad heading')
    }
    const rename = op === 'replace' && !at.span && /^#{1,6}[ \t]/.test(line0)
    if ((op === 'delete' && /^##[ \t]/m.test(before))
        || (!rename && !at.span && /^#{1,6}(?:[ \t]|$)/m.test(text))) throw new Error('bad heading')
  }
  if (op === 'replace') {
    if (checkNoop && text === before) throw new Error('没改动')
    const heading = !at.span && /^(#{1,6})[ \t]/m.exec(before)
    if (heading) {
      const prefix = heading[1] + ' '
      if (at.len !== 1 || !text.startsWith(prefix) || /[\r\n\u2028\u2029]/.test(text)) throw new Error('bad heading')
      const title = text.slice(prefix.length).trim()
      if (!title || /^#+$/.test(title) || (doc === 'docs/seasons' && prefix === '## ' && title.endsWith('·'))) {
        throw new Error('bad heading')
      }
    }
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
  const { rows, more, nextCursor } = await ctx.closedPage(ctx.edits, body && body.cursor)
  return { edits: rows, more, nextCursor }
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
    if (!isValidPath(rec, path)) throw new Error('bad path')
    const before = String(body.before ?? '')
    const after = normRecAfter(body.after, rec, path)
    if (after === before) throw new Error('没改动')
    if (after.length > MAX_ONE || before.length > MAX_ONE) throw new Error('bad text')
    const cur = (await ctx.recs.doc(rec).get()).data[0]
    if (!cur) {
      if (!isNewLeaf(rec, path)) throw new Error('bad path')
      if (before !== '') throw new Error('no rec')
    } else {
      const flat = flatOf(cur)
      if (!Object.prototype.hasOwnProperty.call(flat, path) && !isNewLeaf(rec, path)) {
        throw new Error('bad path')
      }
      if (leaf(flat, path, rec) !== before) throw new Error('stale')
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
  if (!DOC_ID.test(doc)) throw new Error('bad doc')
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
  if (doc === 'docs/seasons') checkChronicle(ctx, patch(cur.md, at0, text, op))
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

// 同一待审 ID 可原地改稿。按库中提案计算版本，不依赖时间戳唯一，也不要求旧记录补字段。
function editVersion(e) {
  return crypto.createHash('sha256').update(JSON.stringify([
    e._id, e.uid, e.by, e.at, e.doc, e.kind, e.rec, e.path, e.label,
    e.op, e.blk, e.cell, e.anchor?.sect, e.anchor?.rowId, e.before, e.after,
    e.ctx?.head, e.ctx?.cells, e.ctx?.id,
  ])).digest('hex')
}

async function pend(ctx, body) {
  const doc = String(body.doc || '')
  const want = body.recs && typeof body.recs === 'object'
    ? Object.keys(body.recs).filter((id) => REC_ID.test(id)) : null
  async function pendRecsOf(ids) {
    const parts = []
    for (let i = 0; i < ids.length; i += 100) parts.push(ids.slice(i, i + 100))
    const got = await Promise.all(parts.map((part) =>
      ctx.allDocs(ctx.edits.where({ kind: 'rec', ok: 0, rec: ctx._.in(part) }), 500)))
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
  for (const e of pending) e.version = editVersion(e)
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
    out.done = (await ctx.edits.where({ doc, ok: 1, kind: ctx._.neq('rec') }).orderBy('at', 'desc').limit(500).get()).data
  }
  return out
}

async function emark(ctx, body, me) {
  const jobs = body.jobs
  if (!Array.isArray(jobs) || !jobs.length
      || jobs.some((j) => !j || typeof j.id !== 'string' || !j.id.trim()
        || typeof j.version !== 'string' || !/^[a-f0-9]{64}$/.test(j.version)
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
      if (Number(e.ok) !== 0 || editVersion(e) !== job.version) throw new Error('conflict')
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
        const text = normRecAfter(e.after, id, e.path)
        checkRecRequired(e.doc, id, e.path, text)
        const unsafe = ctx.cellSafe(text, !ctx.barePipe(e.before))
        if (unsafe) throw new Error(unsafe)
        if (text === '') delete flat[e.path]
        else flat[e.path] = text
      }
      recChanges.push({ id, json: ctx.canon(flat), by: proposals[proposals.length - 1].by, create })
    }
    const changes = []
    for (const [id, proposals] of groups) {
      if (!DOC_ID.test(String(id || ''))) throw new Error('bad doc')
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
      if (id === 'docs/seasons') checkChronicle(ctx, md)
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
  for (const doc of r.data) {
    if (!doc._id.startsWith('builds/')) continue
    doc.landedVersion ??= ''
    if (!body.heads) {
      const errors = ctx.lacking(doc.md)
      if (!doc.md?.startsWith('# ')) errors.push('配装名')
      if (errors.length) doc.buildErrors = errors
    }
  }
  return { docs: r.data, more: r.more, landedSnapshot: 2 }
}

function buildRevision(cur, patch) {
  if (cur.landed && cur.landed === patch.hash) patch.prevMd = ''
  else if (cur.landed && cur.landed === cur.hash) patch.prevMd = cur.md
  return patch
}

async function push(ctx, body) {
  const md = body.gz ? zlib.gunzipSync(ctx.Buffer.from(body.gz, 'base64')).toString() : String(body.md || '')
  const id = String(body.id || '')
  if (!id || md.length > ctx.MAX_MD) throw new Error('bad md')
  const meta = ctx.buildMeta(id, md)
  if (id.startsWith('builds/') && (!meta || !md.startsWith('# ') || meta.miss.length)) throw new Error('bad md')
  const { approval } = body
  if (approval !== undefined && (body.baseHash !== '' || !meta || typeof approval?.id !== 'string'
      || !approval.id || typeof approval.hash !== 'string' || !/^[0-9a-f]{40}$/.test(approval.hash))) {
    throw new Error('conflict')
  }
  const normalize = body.baseLandedVersion !== undefined
  if (normalize && (!meta || typeof body.baseLandedVersion !== 'string'
      || typeof body.baseHash !== 'string' || !body.baseHash)) throw new Error('conflict')
  // 投稿建档与规范化回推都先于写盘，须等 landed 才能移动回退点。
  const landingPending = Boolean(approval) || normalize
  const hash = ctx.sha1(md)
  const set = {
    md, hash, at: new Date().toISOString(), by: '本机',
    ...(normalize ? {} : { prevMd: '', landed: approval ? '' : hash }),
    ...(meta ? { meta, key: ctx.fingerprint(md), landedVersion: crypto.randomUUID(), landingPending } : {}),
  }
  if (body.baseHash !== undefined) {
    const expected = String(body.baseHash)
    await ctx.runTx(async (tx) => {
      const cur = ctx.checked(await tx.collection('docs').doc(id).get()).data
      if (expected === '') {
        if (cur) throw new Error('conflict')
        if (approval) {
          const sub = ctx.checked(await tx.collection('subs').doc(approval.id).get()).data
          if (!sub || sub.ok !== 1 || sub.drop || sub.season !== meta.season || sub.slug !== meta.slug
              || typeof sub.md !== 'string' || ctx.sha1(sub.md) !== approval.hash) throw new Error('conflict')
          if (!sub.md.startsWith('# ') || ctx.lacking(sub.md).length) throw new Error('bad md')
        }
        ctx.checked(await tx.collection('docs').doc(id).set(set))
      } else {
        if (!cur || cur.hash !== expected) throw new Error('conflict')
        if (normalize) {
          if ((cur.landedVersion ?? '') !== body.baseLandedVersion) throw new Error('conflict')
          buildRevision(cur, set)
        }
        ctx.checked(await tx.collection('docs').doc(id).update(set))
      }
    })
    return landingPending ? { ok: 1, landedVersion: set.landedVersion } : { ok: 1 }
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
    if (Object.keys(flat).some((k) => !isValidPath(id, k)) || ctx.canon(flat) !== json) throw new Error('bad rec')
    return [id, { json, hash: ctx.sha1(json), landed: ctx.sha1(json), at, by: '本机' }, baseHash]
  })
  for (let i = 0; i < sets.length; i += 20) {
    await Promise.all(sets.slice(i, i + 20).map(async ([id, set, baseHash]) => {
      if (baseHash === undefined) return ctx.recs.doc(id).set(set)
      if (baseHash === '') {
        await ctx.runTx(async (tx) => {
          const cur = ctx.checked(await tx.collection('recs').doc(id).get()).data
          if (cur) throw new Error('conflict')
          ctx.checked(await tx.collection('recs').doc(id).set(set))
        })
        return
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
    if (!REC_DROP_ID.test(id) || typeof (item || [])[1] !== 'string') throw new Error('bad batch')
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
  const { id, hash, gz } = body
  if (typeof id !== 'string' || !id || typeof hash !== 'string' || !/^[0-9a-f]{40}$/.test(hash)) throw new Error('bad landed')
  const build = id.startsWith('builds/')
  if (build && typeof body.baseLandedVersion !== 'string') throw new Error('bad landed')
  let snapshot = ''
  if (gz !== undefined) {
    if (!build || typeof gz !== 'string') throw new Error('bad landed')
    try {
      snapshot = zlib.gunzipSync(ctx.Buffer.from(gz, 'base64'), { maxOutputLength: 3 * ctx.MAX_MD }).toString()
    } catch (err) {
      if (err.code === 'ERR_BUFFER_TOO_LARGE' || err.code?.startsWith('Z_')) throw new Error('bad landed')
      throw err
    }
    if (snapshot.length > ctx.MAX_MD || !snapshot.startsWith('# ') || ctx.sha1(snapshot) !== hash || ctx.lacking(snapshot).length) {
      throw new Error('bad landed')
    }
  }
  await ctx.runTx(async (tx) => {
    const ref = tx.collection('docs').doc(id)
    const cur = ctx.checked(await ref.get()).data
    if (!cur) throw new Error('no doc')
    const patch = { landed: hash, prevMd: '' }
    if (build) {
      if ((cur.landedVersion ?? '') !== body.baseLandedVersion) throw new Error('conflict')
      if (cur.hash !== hash) {
        if (!snapshot) throw new Error('conflict')
        patch.prevMd = snapshot
      } else if (!snapshot && (!cur.md?.startsWith('# ') || ctx.lacking(cur.md).length)) {
        throw new Error('bad landed')
      }
      patch.landedVersion = crypto.randomUUID()
      patch.landingPending = false
    }
    if (ctx.checked(await ref.update(patch)).updated !== 1) {
      throw new Error('conflict')
    }
  })
  return { ok: 1 }
}

module.exports = { hist, edits, chg, chgBatch, edrop, pend, emark, pull, push, rpull, rpush, rdrop, rlanded, landed, isValidPath, isNewLeaf, editVersion, buildRevision }
