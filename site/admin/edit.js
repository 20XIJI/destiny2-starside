;(function () {
  'use strict'

  const API = 'https://dea-mods-d1g0j2rile2323f73.service.tcloudbase.com/api'
  const AUTH_URL = 'https://dea-mods-d1g0j2rile2323f73.api.tcloudbasegateway.com/auth/v1/token'
  const main = document.querySelector('main[data-src]')
  if (!main) return

  const DOC = main.getAttribute('data-src')
  const KIND = main.getAttribute('data-kind') || 'doc'
  const PAGE_HASH = main.getAttribute('data-src-hash') || ''
  const KEYS = DOC.startsWith('keys/')
  const cssLink = document.querySelector('link[href$="assets/site.css"]')
  const HERE = cssLink ? cssLink.getAttribute('href').replace('assets/site.css', '') : ''

  const S = {
    me: null, md: null, hash: '', lines: [], pend: [], done: [],
    on: false, loading: false, buildBase: null, buildHash: '',
    map: null, recNow: {}, desk: null, chip: null
  }

  function titleOf () {
    const h1 = document.querySelector('main h1, .page-head h1')
    return (h1 && h1.textContent.trim()) || DOC
  }

  function el (tag, cls, text) {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  const sayErr = e => (window.starsideShared ? window.starsideShared.say(e) : e.message)
  const postJson = (url, body, auth) => fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json' }, auth ? { authorization: 'Bearer ' + auth } : null),
    body: JSON.stringify(body)
  }).then(r => r.json().then(j => ({ ok: r.ok, status: r.status, j }), () => ({ ok: r.ok, status: r.status, j: null })))

  function tokenExpired (t) {
    if (window.starsideShared?.tokenExpired) return window.starsideShared.tokenExpired(t)
    if (!t || typeof t !== 'string') return false
    const parts = t.split('.')
    if (parts.length !== 3) return false
    try {
      let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      while (b64.length % 4) b64 += '='
      const payload = JSON.parse(atob(b64))
      return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now() + 60e3
    } catch { return false }
  }

  function clearAuth () {
    if (window.starsideShared?.tok) { window.starsideShared.tok(null); return }
    try { localStorage.removeItem('sa_at'); localStorage.removeItem('sa_rt') } catch {}
  }

  let renewing = null
  function refresh () {
    if (window.starsideShared?.refresh) return window.starsideShared.refresh()
    if (renewing) return renewing
    const rt = localStorage.getItem('sa_rt')
    if (!rt) return Promise.reject(new Error('forbidden'))
    renewing = postJson(AUTH_URL, { grant_type: 'refresh_token', refresh_token: rt }).then(x => {
      renewing = null
      if (!x.ok) {
        if (localStorage.getItem('sa_rt') !== rt) return
        const denied = x.status === 400 || x.status === 401 || x.status === 403
        const msg = (x.j && (x.j.error_description || x.j.error)) || ('HTTP ' + x.status)
        throw new Error(denied ? 'forbidden' : msg)
      }
      if (!x.j?.access_token) {
        if (localStorage.getItem('sa_rt') !== rt) return
        throw new Error('登录状态刷新失败')
      }
      if (localStorage.getItem('sa_rt') !== rt) return
      localStorage.setItem('sa_at', x.j.access_token)
      if (x.j.refresh_token) localStorage.setItem('sa_rt', x.j.refresh_token)
    }, e => { renewing = null; if (localStorage.getItem('sa_rt') !== rt) return; throw e })
    return renewing
  }

  function call (a, body, retry) {
    if (window.starsideShared?.call) return window.starsideShared.call(a, body, retry)
    const at = localStorage.getItem('sa_at') || ''
    if (!retry && tokenExpired(at) && localStorage.getItem('sa_rt')) return refresh().then(() => call(a, body, 1))
    return postJson(API, Object.assign({ a }, body || {}), at).then(x => {
      if (x.j?.error === 'forbidden' && !retry) return refresh().then(() => call(a, body, 1))
      if (x.j?.error) throw new Error(x.j.error)
      if (!x.ok || !x.j) throw new Error('HTTP ' + x.status)
      return x.j
    })
  }

  function script (src) {
    return new Promise((ok, no) => {
      const s = document.createElement('script')
      s.src = HERE + src
      s.onload = ok
      s.onerror = () => no(new Error('载入失败：' + src))
      document.head.appendChild(s)
    })
  }

  function needShared () {
    const need = []
    if (!window.starsideDialect) need.push(script('admin/dialect.js'))
    if (!window.starsideSource) need.push(script('builds/source.js'))
    if (!window.starsideShared) need.push(script('admin/shared.js'))
    return need.length ? Promise.all(need) : Promise.resolve()
  }

  const EMPTY = { terms: [], tokens: {}, classes: [], pageClasses: {}, guard: [], items: [], keep: [], g3: [], mech: [] }
  const terms = () => window.starsideTerms || EMPTY
  let termsAt = null

  function wantTerms () {
    if (window.starsideTerms) return Promise.resolve(window.starsideTerms)
    if (!termsAt) {
      const deps = []
      if (!window.starsideBoot?.load) deps.push(script('assets/boot.js').catch(() => {}))
      if (!window.starsideTermsVer) deps.push(script('admin/pages.js').catch(() => {}))
      termsAt = (deps.length ? Promise.all(deps) : Promise.resolve())
        .then(() => window.starsideShared.wantTerms(HERE))
        .catch(err => { termsAt = null; throw err })
    }
    return termsAt
  }

  const cellSpans = line => window.starsideDialect.cellSpans(line)

  const LINES = new Map()
  const ORIGIN = new Map()
  const RESOLVED = new Map()
  const SOURCES = new Map()
  let TABLE_INDEX = null
  let LINE_DELTAS = null
  let MATCHES = null

  function invalidate () {
    RESOLVED.clear()
    SOURCES.clear()
    TABLE_INDEX = null
    LINE_DELTAS = null
    MATCHES = null
  }

  function decode () {
    LINES.clear()
    invalidate()
    ORIGIN.clear()
    let top = -1
    document.querySelectorAll('main [data-e]').forEach(n => {
      if (n.closest && n.closest('[data-se-ignore]')) return
      ORIGIN.set(n, n.getAttribute('data-e').split(',').map(x => (x === '' ? ++top : Number(x))))
    })
    let prev = 0
    document.querySelectorAll('[data-b]').forEach(n => {
      const v = n.getAttribute('data-b').split('+')
      const a = prev + Number(v[0])
      prev = a + Number(v[1] || 0)
      LINES.set(n, [a, prev])
    })
    document.querySelectorAll('main table').forEach(table => {
      let last = null
      table.querySelectorAll('tr').forEach(row => {
        let at = LINES.get(row)
        if (!at && last) {
          at = [last[1] + 1, last[1] + 1]
          LINES.set(row, at)
        }
        last = at || null
      })
    })
  }

  function sidecar () {
    if (S.map) return Promise.resolve()
    if (window.starsideEngine?.active) return window.starsideEngine.hydrateAll().then(() => { S.map = window.starsideEngine.editMap() })
    if (!document.querySelector('main [data-e]')) return Promise.resolve()
    return fetch('edit.json', { cache: 'no-cache' }).then(r => {
      if (!r.ok) throw new Error('读取本页的编辑索引失败（HTTP ' + r.status + '）')
      return r.json()
    }).then(j => { S.map = j })
  }

  function recNowByKey (rec, path, fallback) {
    const now = S.recNow[rec]
    return !now ? (fallback || '') : (Object.prototype.hasOwnProperty.call(now.flat, path) ? now.flat[path] : '')
  }

  const recNow = i => { const e = S.map.e[i]; return recNowByKey(e[0], e[1], e[2]) }

  function recState (i) {
    const e = S.map.e[i]
    const p = S.pend.find(q => q.kind === 'rec' && q.rec === e[0] && q.path === e[1])
    if (p) return { ok: 0, after: p.after, by: p.by, uid: p.uid, _id: p._id }
    const now = recNow(i)
    return now !== e[2] ? { ok: 1, after: now, by: S.recNow[e[0]]?.by } : null
  }

  function lineOf (node) { return LINES.get(node) || null }

  function where (node) {
    const dc = node.closest('[data-cell]')
    const rb = dc && dc.closest('[data-b]')
    if (dc && rb) {
      const s0 = lineOf(rb)
      return s0 ? { blk: s0[0], end: s0[0], cell: Number(dc.getAttribute('data-cell')) } : null
    }
    const td = node.closest('td, th')
    const tr = node.closest('tr')
    if (td && tr) {
      const span = lineOf(tr)
      if (!span) return null
      if (tr.classList && tr.classList.contains('lane')) return { blk: span[0], end: span[1], cell: -1 }
      const shift = tr.parentElement && tr.parentElement.tagName === 'TBODY'
        && tr.firstElementChild && tr.firstElementChild.tagName === 'TD' ? 1 : 0
      return { blk: span[0], end: span[0], cell: td.cellIndex + shift }
    }
    const b = node.closest('[data-b]')
    const s2 = b && lineOf(b)
    return s2 ? { blk: s2[0], end: s2[1], cell: -1 } : null
  }

  function textAt (at) {
    const line = S.lines[at.blk]
    if (line == null || at.end >= S.lines.length) return null
    if (at.cell < 0) return S.lines.slice(at.blk, at.end + 1).join('\n')
    const sp = cellSpans(line)
    return sp && sp[at.cell] ? line.slice(sp[at.cell][0], sp[at.cell][1]) : null
  }

  function bare (t) {
    return String(t)
      .replace(/!\[\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]*>/g, '')
      .replace(/\{[\w-]+\|/g, '').replace(/\}/g, '')
      .replace(/\\\\/g, '')
      .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
      .replace(/[*\x60~,“”]/g, '')
      .replace(/\s/g, '')
  }

  function original (node) {
    const sel = '[data-se-ignore], .rg-unit, .na'
    if (ORIG.has(node)) {
      const copy = document.createElement('div')
      copy.innerHTML = ORIG.get(node)
      copy.querySelectorAll(sel).forEach(x => x.remove())
      return bare(copy.textContent)
    }
    if (node.querySelector && node.querySelector(sel)) {
      const clone = node.cloneNode(true)
      clone.querySelectorAll(sel).forEach(x => x.remove())
      return bare(clone.textContent)
    }
    return bare(node.textContent)
  }

  const PROSE_NON = /^(?:#{1,6}\s|\s*\||- |: )/
  const LANE_RE = /^\|\s*==\s*(.*?)\s*==\s*\|\s*$/
  const shape = (node, at) => (
    at.cell >= 0 ? 'cell'
      : node.closest?.('tr.lane') ? 'lane'
      : (/^(H[1-6]|P|LI|DT|DD|A)$/.test(node.tagName) ? node.tagName : '')
  )

  function content (kind, text) {
    const rows = text.split('\n')
    if (kind === 'cell') return rows.length === 1 ? bare(text) : null
    if (kind === 'lane') { const m = LANE_RE.exec(text); return m ? bare(m[1]) : null }
    if (/^H[1-6]$/.test(kind)) { const h = /^(#{1,6})\s+(.+)$/.exec(text); return h && h[1].length === Number(kind.slice(1)) ? bare(h[2]) : null }
    if (kind === 'LI') return /^- .+$/.test(text) ? bare(text.slice(2)) : null
    if (kind === 'A') {
      const gm = rows.length === 1 && /^-?\s*\[([^\]]+)\]\(([^)]+)\)(.*)$/.exec(text.trim())
      if (!gm) return null
      const gParts = gm[3].trim() ? gm[3].trim().replace(/^\|/, '').split('|').map(s => s.trim()).filter(Boolean) : []
      return bare((gParts[0] || '') + gm[1].replace(/\s*→\s*$/, '').trim() + (gParts[1] || ''))
    }
    if (kind === 'DD') {
      if (!rows[0].startsWith(': ') || !rows[rows.length - 1].startsWith(': ') || rows.some(s => s.trim() && !s.startsWith(': '))) return null
      return bare(rows.map(s => s.replace(/^: /, '')).join('\n'))
    }
    return (kind === 'P' || kind === 'DT') && !rows.some(s => !s.trim() || PROSE_NON.test(s)) ? bare(text) : null
  }

  function bounded (kind, start, end) {
    const prev = S.lines[start - 1] || ''
    const next = S.lines[end + 1] || ''
    if (kind === 'DT') return start === end && next.startsWith(': ')
    if (kind === 'DD') {
      return !prev.startsWith(': ') && !(prev === '' && (S.lines[start - 2] || '').startsWith(': '))
        && !next.startsWith(': ') && !(next === '' && (S.lines[end + 2] || '').startsWith(': '))
    }
    if (kind !== 'P') return true
    const prose = s => !!s.trim() && !PROSE_NON.test(s)
    return !prose(prev) && !prose(next) && !next.startsWith(': ')
  }

  function anchorFromLines (blk, cell) {
    const out = {}
    const sects = window.starsideDialect.sectionNamesAt(S.lines, blk)
    if (sects[0]) out.sect = sects[0]
    if (cell >= 0 && window.starsideDialect?.rowOf) {
      const row = window.starsideDialect.rowOf(S.lines, blk)
      if (row?.id?.length) out.rowId = row.id.slice()
    }
    return (out.sect || out.rowId) ? out : null
  }

  function domSectOf (node) {
    const blk = node?.closest?.('.block, section')
    if (!blk) return ''
    let best = ''
    for (const h of blk.querySelectorAll('h2, h3, h4')) {
      if (h === node) break
      if (typeof node.compareDocumentPosition !== 'function' || (h.compareDocumentPosition(node) & 4)) best = original(h)
    }
    return best
  }

  function domRowMeta (tr) {
    const first = tr?.firstElementChild
    const shift = first?.tagName === 'TD' ? 1 : 0
    let groupTitle = ''
    if (shift === 0 && first) {
      groupTitle = original(first)
    } else if (tr) {
      for (let cur = tr.previousElementSibling; cur; cur = cur.previousElementSibling) {
        if (!cur.classList?.contains('lane') && cur.firstElementChild?.tagName === 'TH') {
          groupTitle = original(cur.firstElementChild)
          break
        }
      }
    }
    const cells = tr ? Array.from(tr.children, original) : []
    const w = first ? where(first) : null
    return { tr, shift, groupTitle, sect: domSectOf(tr), cells, staticBlk: w ? w.blk : -1 }
  }

  function domRowInfo (node) {
    const dc = node.closest?.('[data-cell]')
    const rb = dc?.closest('[data-b]')
    if (dc && rb) {
      const c0 = rb.querySelector('[data-cell="0"]')
      return { inThead: false, rowId: c0 ? [original(c0)] : null, colCount: rb.querySelectorAll('[data-cell]').length, siblings: null }
    }
    const tr = node.closest?.('tr')
    if (!tr) return null
    if (tr.parentElement?.tagName === 'THEAD') {
      const heads = Array.from(tr.children, original)
      return { inThead: true, rowId: heads.length ? [heads[0]] : null, colCount: heads.length, siblings: heads }
    }
    const meta = domRowMeta(tr)
    const isMerged = Array.from(tr.parentElement?.children || []).some(r =>
      !r.classList?.contains('lane') && r.firstElementChild
      && (r.firstElementChild.tagName === 'TD' || Number(r.firstElementChild.getAttribute('rowspan') || 1) > 1))
    const rowId = isMerged ? [meta.groupTitle, meta.cells[1 - meta.shift] || ''] : [meta.groupTitle]
    return { inThead: false, rowId, colCount: meta.cells.length + meta.shift, siblings: meta.cells, shift: meta.shift }
  }

  function buildTableIndex () {
    if (TABLE_INDEX) return TABLE_INDEX
    TABLE_INDEX = []
    for (let i = 0; i < S.lines.length; i++) {
      const ln = S.lines[i] || ''
      if (ln.charAt(0) !== '|' || window.starsideDialect.isTableRule(ln) || LANE_RE.test(ln.trim())) continue
      const spans = cellSpans(ln)
      if (!spans?.length) continue
      const isHead = window.starsideDialect.isTableRule(S.lines[i + 1] || '')
      const row = !isHead ? window.starsideDialect?.rowOf?.(S.lines, i) : null
      const cells = spans.map(sp => ln.slice(sp[0], sp[1]))
      const rawId = row?.id || [cells[0] || '']
      const sects = window.starsideDialect.sectionNamesAt(S.lines, i)
      TABLE_INDEX.push({
        line: i, spans, cells, bareCells: cells.map(bare), isHead,
        rawId, bareId: rawId.map(bare), sects, bareSects: sects.map(bare)
      })
    }
    return TABLE_INDEX
  }

  function shiftLine (blk) {
    if (!LINE_DELTAS) {
      LINE_DELTAS = []
      for (const p of S.done) {
        if (!p || p.kind === 'rec') continue
        const op = p.op || 'replace'
        const nAfter = String(p.after || '').split('\n').length
        const nBefore = String(p.before || '').split('\n').length
        const delta = op === 'insert_after' ? nAfter : op === 'delete' ? -nBefore : (op === 'replace' && p.cell < 0 ? nAfter - nBefore : 0)
        if (delta !== 0 && Number.isInteger(Number(p.blk))) LINE_DELTAS.push({ blk: Number(p.blk), delta })
      }
    }
    let off = 0
    for (const d of LINE_DELTAS) if (d.blk < blk) off += d.delta
    return blk + off
  }

  const idMatches = (a, b) => Boolean(a && b && (a.length === b.length ? a.every((v, i) => v === b[i]) : a.length === 1 && b.length >= 1 && a[0] === b[0]))
  const sectMatches = (row, domSect) => !domSect || row.bareSects[0] === domSect || row.bareSects[1] === domSect

  function resolveTableRow (node, at, domText) {
    const info = domRowInfo(node)
    const domSect = domSectOf(node)
    const wantHead = info ? info.inThead : false
    const shifted = shiftLine(at.blk)
    const cands = buildTableIndex().filter(r => r.isHead === wantHead && r.spans[at.cell] != null)
    const byDist = (a, b) => Math.abs(a.line - shifted) - Math.abs(b.line - shifted)

    if (wantHead) {
      const hHits = cands.filter(r => sectMatches(r, domSect) && r.bareCells[at.cell] === domText)
      if (hHits.length === 1) return hHits[0]
      const hExact = cands.find(r => r.line === shifted && sectMatches(r, domSect))
      if (hExact) return hExact
      return hHits.length > 1 ? hHits.sort(byDist)[0] : null
    }

    if (info && info.rowId && info.rowId.some(Boolean)) {
      let byId = cands.filter(r => idMatches(info.rowId, r.bareId))
      if (byId.length > 1 && domSect) {
        const inSect = byId.filter(r => sectMatches(r, domSect))
        if (inSect.length) byId = inSect
      }
      if (byId.length === 1) return byId[0]
      if (byId.length > 1) {
        const byTxt = domText ? byId.filter(r => r.bareCells[at.cell] === domText) : []
        return (byTxt.length ? byTxt : byId).sort(byDist)[0]
      }
      for (const dp of S.done) {
        if (!dp || dp.kind === 'rec' || (dp.op && dp.op !== 'replace') || (dp.cell !== 0 && dp.cell !== 1)) continue
        const pb = bare(dp.before)
        const pa = bare(dp.after)
        if (!pb || pb === pa) continue
        for (let k = 0; k < info.rowId.length; k++) {
          if (info.rowId[k] !== pb) continue
          const altId = info.rowId.slice()
          altId[k] = pa
          const altHits = cands.filter(r => idMatches(altId, r.bareId) && sectMatches(r, domSect))
          if (altHits.length === 1) return altHits[0]
        }
      }
    }

    const atShift = cands.find(r => r.line === shifted)
    if (atShift && info && info.siblings) {
      const off = info.shift || 0
      const agrees = info.siblings.filter((s, i) => s && atShift.bareCells[i + off] === s).length
      if (agrees >= 2 || (info.colCount <= 2 && agrees >= 1)) return atShift
    }

    if (domText) {
      const uniq = cands.filter(r => r.bareCells[at.cell] === domText && sectMatches(r, domSect))
      if (uniq.length === 1) return uniq[0]
    }
    return null
  }

  function resolve (node) {
    if (RESOLVED.has(node)) return RESOLVED.get(node)
    const at = where(node)
    let found = null
    if (at) {
      if (S.hash && S.hash === PAGE_HASH && !KEYS) {
        const before = textAt(at)
        if (before != null) {
          found = { blk: at.blk, end: at.end, cell: at.cell, before, anchor: anchorFromLines(at.blk, at.cell) }
        }
      } else if (at.cell >= 0) {
        const row = resolveTableRow(node, at, original(node))
        if (row) {
          const anc = {}
          if (row.sects[0]) anc.sect = row.sects[0]
          if (row.rawId && row.rawId.length) anc.rowId = row.rawId.slice()
          found = {
            blk: row.line, end: row.line, cell: at.cell,
            before: row.cells[at.cell], anchor: (anc.sect || anc.rowId) ? anc : null
          }
        }
      } else {
        const kind = shape(node, at)
        const text = original(node)
        const size = at.end - at.blk + 1
        const shifted = shiftLine(at.blk)
        if (kind && shifted >= 0 && shifted + size <= S.lines.length) {
          const cand = { blk: shifted, end: shifted + size - 1, cell: -1 }
          const src = textAt(cand)
          const val = src == null ? null : content(kind, src)
          if (val != null && bounded(kind, shifted, cand.end)) {
            const approved = val !== text && S.done.find(p =>
              p.kind !== 'rec' && Number(p.cell) === -1 && (!p.op || p.op === 'replace')
              && content(kind, p.before) === text && bare(p.after) === bare(src))
            if (val === text || approved) {
              cand.before = src
              cand.anchor = anchorFromLines(shifted, -1)
              found = cand
            }
          }
        }
        if (!found && kind && text) {
          const key = kind + ':' + at.cell + ':' + size
          let index = SOURCES.get(key)
          if (!index) {
            index = new Map()
            for (let i = 0; i + size <= S.lines.length; i++) {
              const cand = { blk: i, end: i + size - 1, cell: at.cell }
              const src = textAt(cand)
              const val = src == null ? null : content(kind, src)
              if (!val || !bounded(kind, i, cand.end)) continue
              cand.before = src
              cand.anchor = anchorFromLines(i, at.cell)
              index.set(val, index.has(val) ? null : cand)
            }
            SOURCES.set(key, index)
          }
          found = index.get(text) || null
        }
        if (!found && kind && text) {
          for (const dp of S.done) {
            if (!dp || dp.kind === 'rec' || Number(dp.cell) !== -1 || (dp.op && dp.op !== 'replace') || content(kind, dp.before) !== text) continue
            const nLines = String(dp.after || '').split('\n').length
            for (let li = 0; li + nLines <= S.lines.length; li++) {
              if (S.lines.slice(li, li + nLines).join('\n') === dp.after) {
                found = { blk: li, end: li + nLines - 1, cell: -1, before: dp.after, anchor: anchorFromLines(li, -1) }
                break
              }
            }
            if (found) break
          }
        }
      }
    }
    RESOLVED.set(node, found)
    return found
  }

  function proposals (node) {
    if (!MATCHES) {
      MATCHES = new Map()
      const byExact = new Map()
      const byResolved = new Map()
      const byRowCell = new Map()
      const groups = new Map()

      for (const n of targets()) {
        const at = where(n)
        if (!at) continue
        byExact.set(at.blk + ':' + at.cell, n)
        const res = resolve(n)
        if (res) {
          byResolved.set(res.blk + ':' + res.cell, n)
          if (res.anchor && res.anchor.rowId) {
            const rKey = res.anchor.rowId.map(bare).join('\0') + ':' + res.cell
            byRowCell.set(rKey, byRowCell.has(rKey) ? null : n)
            if (res.anchor.sect) {
              const rsKey = bare(res.anchor.sect) + '\0' + rKey
              byRowCell.set(rsKey, byRowCell.has(rsKey) ? null : n)
            }
          }
        }
        const gKey = shape(n, at) + ':' + at.cell + ':' + (at.end - at.blk + 1)
        if (!groups.has(gKey)) groups.set(gKey, new Map())
        const pool = groups.get(gKey)
        const txt = original(n)
        if (txt) pool.set(txt, pool.has(txt) ? null : n)
      }

      const exactHash = Boolean(S.hash && S.hash === PAGE_HASH && !KEYS)
      for (const p of S.pend.concat(S.done)) {
        if (!p || p.kind === 'rec' || (p.op && p.op !== 'replace')) continue
        const pCell = p.cell == null ? -1 : Number(p.cell)
        const posKey = Number(p.blk) + ':' + pCell
        let hit = exactHash ? (byExact.get(posKey) || null) : null

        if (!hit) {
          const rowId = (p.anchor && p.anchor.rowId) || (p.ctx && p.ctx.id)
          if (rowId && pCell >= 0) {
            const baseKey = rowId.map(bare).join('\0') + ':' + pCell
            hit = (p.anchor && p.anchor.sect && byRowCell.get(bare(p.anchor.sect) + '\0' + baseKey))
              || byRowCell.get(baseKey) || null
          }
        }
        if (!hit && p.ok === 0) {
          const cand = byResolved.get(posKey)
          const rCand = cand && resolve(cand)
          if (rCand && rCand.before === p.before) hit = cand
        }
        if (!hit && p.ok === 1) {
          const cand = byResolved.get(posKey) || byExact.get(posKey)
          const rDone = cand && resolve(cand)
          if (rDone && rDone.before === p.after && bare(p.before) === original(cand)) hit = cand
        }
        if (!hit) {
          const lineCnt = String(p.before || '').split('\n').length
          const hits = []
          groups.forEach((pool, key) => {
            const bits = key.split(':')
            if (Number(bits[1]) !== pCell || Number(bits[2]) !== lineCnt) return
            const txt = content(bits[0], String(p.before || ''))
            if (txt && pool.has(txt)) hits.push(pool.get(txt))
          })
          if (hits.length === 1 && hits[0]) hit = hits[0]
        }
        if (!hit) continue
        if (p.ok === 1) {
          const rCheck = resolve(hit)
          if (!rCheck || bare(rCheck.before) === original(hit) || rCheck.before !== p.after) continue
        }
        if (!MATCHES.has(hit)) MATCHES.set(hit, [])
        MATCHES.get(hit).push(p)
      }
    }
    return MATCHES.get(node) || []
  }

  function unesc (s) {
    return String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<').replace(/&amp;/g, '&')
  }

  function safeUrl (raw) {
    const u = window.starsideDialect.safeUrl(unesc(raw))
    return u ? window.starsideDialect.esc(u) : ''
  }

  function show (t) {
    if (t == null || t === '') return ''
    const base = typeof HERE === 'string' ? HERE : ''
    return window.starsideDialect.paint(String(t))
      .replace(/\\\\|\r?\n/g, '<br>')
      .replace(/!\[\]\(([^)]+)\)/g, (all, u) => {
        const safe = safeUrl(u)
        if (!safe) return all
        const src = base && !/^(?:https?:|\/|\.\.?\/)/i.test(safe)
          && /^(?:assets|elements|raid-guides|armor-sets|rotation)\//.test(safe) ? base + safe : safe
        return '<img class="se-inline-ico" src="' + src + '" alt="">'
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (all, label, u) => {
        const safe = safeUrl(u)
        return safe ? '<a href="' + safe + '">' + label + '</a>' : all
      })
      .replace(/~~([^~]+)~~/g, '<s>$1</s>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  }

  const PROSE_REC = /^(?:details|(?:enhanced|weaponTypes)\/\d+\/details)$/

  function isLocked (node) {
    if (!node || !node.closest) return false
    if (DOC === 'docs/palette' && node.closest('table')) return true
    return !!(node.hasAttribute && node.hasAttribute('data-se-lock')) || !!node.closest('[data-se-lock]')
  }

  function targets () {
    const out = []
    const pushRow = tr => {
      if (tr.classList && tr.classList.contains('lane')) out.push(tr.querySelector('td, th') || tr)
      else tr.querySelectorAll('td, th').forEach(c => out.push(c))
    }
    document.querySelectorAll('main [data-b]').forEach(n => {
      if (n.closest && n.closest('[data-se-ignore]')) return
      if (n.tagName === 'TR') pushRow(n)
      else if (n.querySelector('[data-cell]')) n.querySelectorAll('[data-cell]').forEach(c => out.push(c))
      else out.push(n)
    })
    document.querySelectorAll('main table tr:not([data-b])').forEach(n => {
      if (!(n.closest && n.closest('[data-se-ignore]'))) pushRow(n)
    })
    return out.filter(n => !n.closest('[data-e]') && !n.querySelector('[data-e]')
      && !n.closest('[data-se-ignore]') && !isLocked(n))
  }

  function recTargets () {
    return Array.from(ORIGIN.keys()).filter(n => !isLocked(n))
  }

  function editable () {
    const doc = KEYS ? targets().filter(n => resolve(n)) : targets()
    return doc.concat(recTargets())
  }

  const ORIG = new Map()
  let HID = []

  function unshade () {
    ORIG.forEach((html, node) => { node.innerHTML = html })
    ORIG.clear()
    HID.forEach(n => { n.hidden = false })
    HID = []
    document.querySelectorAll('.se-hit, .se-draft').forEach(n => {
      n.classList.remove('se-hit', 'se-wait', 'se-pass', 'se-draft')
    })
    invalidate()
  }

  const byStatus = p => (p.by || '?') + (p.ok === 1 ? ' · 待上线' : ' · 待审')

  function wasBadge (tag, oldHtml, label) {
    const box = el(tag, 'se-was')
    if (oldHtml) { const s = el('s'); s.innerHTML = oldHtml; box.appendChild(s) }
    box.appendChild(el('span', 'se-by', label))
    return box
  }

  function shade () {
    unshade()
    if (!S.on) return
    for (const node of targets()) {
      const all = proposals(node)
      const p = all.find(q => q.ok === 0) || all.find(q => q.ok === 1 && bare(q.before) !== bare(q.after))
      if (!p) continue
      ORIG.set(node, node.innerHTML)
      node.classList.add('se-hit', p.ok === 1 ? 'se-pass' : 'se-wait')
      const was = wasBadge('span', ORIG.get(node), byStatus(p))
      node.innerHTML = show(p.after)
      node.appendChild(was)
    }
    if (S.map) recShade()
    window.starsideEditStudio?.paintDrafts?.()
    window.starsideChart?.redraw?.()
  }

  function recShade () {
    const lastNodeById = {}
    ORIGIN.forEach((ids, node) => {
      const hits = ids.map(i => [i, recState(i)]).filter(x => x[1])
      if (!hits.length) return
      ORIG.set(node, node.innerHTML)
      node.classList.add('se-hit', hits.some(x => x[1].ok === 0) ? 'se-wait' : 'se-pass')
      if (ids.length === 1) {
        const id0 = ids[0]
        const p = hits[0][1]
        const prev = lastNodeById[id0]
        if (prev && node.tagName === 'P' && prev.tagName === 'P'
            && node.previousElementSibling === prev && node.parentElement === prev.parentElement) {
          node.hidden = true
          HID.push(node)
          return
        }
        lastNodeById[id0] = node
        const oldHtml = S.map.e[id0][2] ? show(S.map.e[id0][2]) : ''
        if (node.tagName === 'UL') {
          const tags = String(p.after || '').split(/\\\\|[、，,\r\n]+/).map(s => s.trim()).filter(Boolean)
          node.innerHTML = tags.map(s => '<li>' + show(s) + '</li>').join('')
          node.appendChild(wasBadge('li', oldHtml, byStatus(p)))
          return
        }
        node.innerHTML = show(p.after)
        node.appendChild(wasBadge('span', oldHtml, byStatus(p)))
        return
      }
      hits.forEach(x => {
        const add = el('span', 'se-was se-add')
        add.innerHTML = show(x[1].after)
        add.appendChild(el('span', 'se-by', S.map.e[x[0]][3] + ' · ' + byStatus(x[1])))
        node.appendChild(add)
      })
    })
  }

  let EMPTY_SLOTS = []

  function mark (on) {
    document.body.classList.toggle('se-on', on)
    document.documentElement?.classList.toggle('se-on', on)
    if (!on) {
      EMPTY_SLOTS.forEach(n => { n.hidden = true })
      EMPTY_SLOTS = []
      document.querySelectorAll('.se-cell').forEach(n => n.classList.remove('se-cell'))
      return
    }
    document.querySelectorAll('.rg-boss-note-empty, .rg-boss-stat-empty, .r-empty-slot, .set-meta-empty').forEach(n => {
      if (n.hidden) { n.hidden = false; EMPTY_SLOTS.push(n) }
    })
    editable().forEach(n => n.classList.add('se-cell'))
  }

  function reload () {
    return sidecar()
      .then(() => call('pend', { doc: DOC, md: 1, hash: PAGE_HASH, recs: S.map ? S.map.recs : undefined }))
      .then(r => {
        S.md = r.md || ''
        S.hash = r.hash || ''
        S.lines = S.md.split('\n')
        S.pend = (r.pend || []).map(p => { p.ok = Number(p.ok); return p })
        S.done = (r.done || []).map(p => { p.ok = Number(p.ok); return p })
        S.recNow = {}
        Object.keys(r.recs || {}).forEach(id => {
          S.recNow[id] = { flat: JSON.parse(r.recs[id].json), by: r.recs[id].by }
        })
        invalidate()
        if (S.desk) S.desk.textContent = S.pend.length ? '编辑台 ' + S.pend.length : '编辑台'
      })
  }

  function buildBridge () {
    return {
      DOC, PAGE_HASH, KEYS, HERE, S, ORIG, ORIGIN, PROSE_REC,
      titleOf, call, terms, cellSpans, where, resolve, proposals, anchorFromLines,
      domSectOf, domRowMeta, targets, editable, recNow, recNowByKey, bare, original,
      show, isLocked, decode, shade, unshade, reload,
      inTableOf: at => !!(at && at.cell >= 0)
    }
  }

  function failOpen (chip, e) {
    S.loading = false
    chip.textContent = '编辑'
    void getDialog().then(d => d.alert({ title: '进入编辑失败', message: sayErr(e), okText: '知道了' }))
  }

  function toggle (chip) {
    if (S.loading) return Promise.resolve()
    if (S.on) {
      S.on = false
      window.starsideEditStudio?.unmount?.()
      mark(false)
      shade()
      window.starsideRota?.showTables?.(false)
      window.starsideChart?.showTable?.(false)
      chip.textContent = '编辑'
      chip.removeAttribute('aria-current')
      return Promise.resolve()
    }
    S.loading = true
    chip.textContent = '载入中…'
    const rest = window.starsideEngine?.active ? window.starsideEngine.hydrateAll() : null
    const studioP = window.starsideEditStudio ? Promise.resolve() : script('admin/edit-studio.js')
    return Promise.all([needShared().then(reload), studioP, rest]).then(() => {
      S.loading = false
      window.starsideRota?.showTables?.(true)
      window.starsideChart?.showTable?.(true)
      decode()
      S.on = true
      mark(true)
      shade()
      window.starsideEditStudio?.mount?.(buildBridge())
      chip.textContent = '退出编辑'
      chip.setAttribute('aria-current', 'true')
      ;(window.requestIdleCallback || (fn => setTimeout(fn, 1)))(() => { void wantTerms().catch(() => {}) })
    }, e => failOpen(chip, e))
  }

  var pane = null
  var dlgMod = null

  function getDialog () {
    return dlgMod || (dlgMod = import(HERE + 'assets/dialog.js'))
  }

  function buildRead () {
    const fr = pane && pane.querySelector('iframe')
    return fr ? window.starsideShared.readForm(fr.contentWindow) : null
  }

  function buildDirty () {
    if (!pane || S.buildBase === null) return false
    const now = buildRead()
    return now !== null && now !== S.buildBase
  }

  function buildShut (chip) {
    const close = () => {
      if (pane) pane.remove()
      pane = null
      S.buildBase = null
      chip.textContent = '编辑'
      chip.removeAttribute('aria-current')
    }
    if (buildDirty()) {
      void getDialog().then(d => d.confirm({
        title: '未保存的修改',
        message: '当前配装尚未保存，关闭后修改将丢失。',
        okText: '放弃修改',
        cancelText: '继续编辑',
        destructive: true
      })).then(ok => { if (ok) close() })
      return
    }
    close()
  }

  function buildPane (chip, md) {
    const kind = window.starsideShared.slotOf(md)
    pane = el('div', 'se-build')
    const bar = el('div', 'se-build-bar')
    const h1 = document.querySelector('.build-head h1')
    bar.appendChild(el('span', 'se-build-id', '编辑《' + ((h1 && h1.textContent.trim()) || DOC) + '》'))
    const msg = el('p', 'se-build-tip')
    const keep = el('button', 'op is-primary', S.me.lv >= 2 ? '保存' : '提交审核')
    keep.type = 'button'
    keep.onclick = () => {
      const now = buildRead()
      if (now === null) { msg.textContent = '配装工具尚未载入完成，请稍后再提交。'; return }
      if (S.me.lv < 2 && now === S.buildBase) { msg.textContent = '尚未做任何修改。'; return }
      const savingPane = pane
      keep.disabled = true
      const req = S.me.lv >= 2
        ? call('bsave', { id: DOC, md: now, baseHash: S.buildHash || undefined })
        : call('sub', { md: now, baseId: DOC })
      req.then(r => {
        if (pane !== savingPane) return
        keep.disabled = false
        S.buildBase = now
        if (r && r.hash) S.buildHash = r.hash
        msg.textContent = S.me.lv >= 2
          ? (buildRead() === now ? '已保存，下次站点更新时上线。' : '已保存提交时的内容；后续修改尚未保存。')
          : '已提交审核，通过后上线。'
      }, e => {
        if (pane !== savingPane) return
        keep.disabled = false
        msg.textContent = (S.me.lv >= 2 ? '保存失败：' : '提交失败：') + window.starsideShared.say(e)
      })
    }
    const off = el('button', 'op is-quiet', '关闭')
    off.type = 'button'
    off.onclick = () => buildShut(chip)
    bar.appendChild(keep)
    bar.appendChild(off)
    bar.appendChild(msg)
    pane.appendChild(bar)

    const fr = el('iframe')
    const currentPane = pane
    fr.src = HERE + window.starsideShared.formSrc(kind)
    fr.onload = async () => {
      try {
        const fdoc = fr.contentDocument
        if (fdoc && fdoc.head) {
          const st = fdoc.createElement('style')
          st.textContent = '.site-head,.site-foot{display:none!important} main{padding-top:16px!important}'
          fdoc.head.appendChild(st)
        }
      } catch {}
      try {
        let skipped = []
        const base = await window.starsideShared.mountForm(fr.contentWindow, md, S.me.lv >= 2, sk => {
          if (Array.isArray(sk)) skipped = sk
        })
        if (pane === currentPane) {
          S.buildBase = base
          if (skipped.length) {
            msg.className = 'se-build-tip se-build-warn'
            msg.textContent = '注意：载入时有 ' + skipped.length + ' 项未能匹配词表（'
              + skipped.slice(0, 6).join('、') + (skipped.length > 6 ? ' 等' : '') + '），提交前请核对。'
          }
        }
      } catch (err) {
        if (pane === currentPane) msg.textContent = '载入失败：' + err.message
      }
    }
    pane.appendChild(fr)
    document.body.appendChild(pane)
    chip.textContent = '退出编辑'
    chip.setAttribute('aria-current', 'true')
  }

  function buildOpen (chip) {
    if (S.loading) return Promise.resolve()
    if (pane) return buildShut(chip)
    S.loading = true
    chip.textContent = '载入中…'
    return Promise.all([needShared(), call('pend', { doc: DOC, md: 1 })]).then(r => {
      S.loading = false
      const got = r[1]
      if (!got.md) throw new Error('当前页面暂不支持在线编辑（尚未收录），请联系超级管理员')
      S.buildHash = got.hash || ''
      buildPane(chip, got.md)
    }).catch(e => failOpen(chip, e))
  }

  function boot (me) {
    if (!me || !me.lv) return
    S.me = me
    const css = document.createElement('link')
    css.rel = 'stylesheet'
    css.href = HERE + 'admin/edit.css'

    const chip = el('button', 'toggle se-chip', '编辑')
    chip.type = 'button'
    chip.onclick = () => { void (KIND === 'build' ? buildOpen(chip) : toggle(chip)) }
    const desk = el('a', 'chip se-desk', '编辑台')
    desk.href = HERE + 'admin/index.html'
    const nav = document.querySelector('.site-nav')
    const mountNav = () => {
      if (!nav || chip.isConnected) return
      const wrap = nav.querySelector('.tool-search-wrap')
      const bridge = nav.querySelector('.nav-bridge')
      const prevLeft = wrap ? wrap.getBoundingClientRect().left : 0
      const prevBridgeW = bridge ? bridge.getBoundingClientRect().width : 0
      chip.classList.add('se-in')
      desk.classList.add('se-in')
      nav.appendChild(chip)
      nav.appendChild(desk)
      const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!reduced && wrap && typeof wrap.animate === 'function') {
        const dx = prevLeft - wrap.getBoundingClientRect().left
        if (Math.abs(dx) > 1) {
          const opt = { duration: 240, easing: 'cubic-bezier(.22, 1, .36, 1)' }
          wrap.animate([{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }], opt)
          if (bridge && prevBridgeW > 0 && typeof bridge.animate === 'function') {
            const nextBridgeW = bridge.getBoundingClientRect().width
            if (nextBridgeW > 0) {
              bridge.animate([
                { transformOrigin: 'left center', transform: `scaleX(${prevBridgeW / nextBridgeW})` },
                { transformOrigin: 'left center', transform: 'scaleX(1)' }
              ], opt)
            }
          }
        }
      }
    }
    css.onload = mountNav
    css.onerror = mountNav
    document.head.appendChild(css)
    if (css.sheet) mountNav()
    S.desk = desk
    S.chip = chip

    document.addEventListener('click', ev => {
      if (!S.on || !ev.target?.closest || ev.target.closest('.se-studio-bar, .se-drawer, [data-se-ignore]')) return
      const locked = ev.target.closest('[data-se-lock]')
      if (locked) {
        ev.preventDefault()
        const msg = locked.getAttribute?.('data-se-lock') || ''
        window.starsideEditStudio?.toast?.(msg && msg !== '1' && msg !== 'true'
          ? msg : '此区域受页面结构或官方数据约束，为只读锁定状态，不可直接修改。')
        return
      }
      const cell = ev.target.closest('.se-cell')
      if (!cell) return
      ev.preventDefault()
      window.starsideEditStudio?.openNode?.(cell)
    })

    if (KIND === 'build' && window.starsideBoot && window.starsideBoot.guardLeave) {
      window.starsideBoot.guardLeave(buildDirty, () => getDialog().then(d => d.confirm({
        title: '未保存的修改',
        message: '当前配装尚未保存，关闭后修改将丢失。',
        okText: '放弃修改',
        cancelText: '继续编辑',
        destructive: true
      })))
    }

    document.addEventListener('keydown', ev => {
      if (ev.isComposing || ev.keyCode === 229 || ev.key !== 'Escape') return
      if (document.querySelector('dialog[open]')) return
      if (pane) buildShut(chip)
      else if (S.on) window.starsideEditStudio?.onEscape?.(ev)
    })
  }

  call('me').then(boot, function (e) {
    if (e && e.message === 'forbidden') clearAuth()
  })
})()
