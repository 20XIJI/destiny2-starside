;(function () {
  'use strict'

  var API = 'https://dea-mods-d1g0j2rile2323f73.service.tcloudbase.com/api'
  var AUTH_URL = 'https://dea-mods-d1g0j2rile2323f73.api.tcloudbasegateway.com/auth/v1/token'
  var main = document.querySelector('main[data-src]')
  if (!main) return

  var DOC = main.getAttribute('data-src')
  function titleOf () {
    var h1 = document.querySelector('main h1, .page-head h1')
    return (h1 && h1.textContent.trim()) || DOC
  }
  var KIND = main.getAttribute('data-kind') || 'doc'
  var PAGE_HASH = main.getAttribute('data-src-hash') || ''
  var KEYS = DOC.indexOf('keys/') === 0
  var cssLink = document.querySelector('link[href$="assets/site.css"]')
  var HERE = cssLink ? cssLink.getAttribute('href').replace('assets/site.css', '') : ''

  var S = {
    me: null, md: null, hash: '', lines: [], pend: [], done: [],
    on: false, loading: false, buildBase: null, buildHash: '',
    map: null, recNow: {}, desk: null, chip: null
  }

  var el = function (tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  function tokenExpired (t) {
    if (window.starsideShared && typeof window.starsideShared.tokenExpired === 'function') {
      return window.starsideShared.tokenExpired(t)
    }
    if (!t || typeof t !== 'string') return false
    var parts = t.split('.')
    if (parts.length !== 3) return false
    try {
      var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      while (b64.length % 4) b64 += '='
      var payload = JSON.parse(atob(b64))
      return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now() + 60e3
    } catch {
      return false
    }
  }

  function clearAuth () {
    if (window.starsideShared && typeof window.starsideShared.tok === 'function') {
      window.starsideShared.tok(null)
      return
    }
    try {
      localStorage.removeItem('sa_at')
      localStorage.removeItem('sa_rt')
    } catch {}
  }

  function parseJson (r) {
    return r.json().then(function (j) {
      return { ok: r.ok, status: r.status, j: j }
    }, function () {
      return { ok: r.ok, status: r.status, j: null }
    })
  }

  var renewing = null
  function refresh () {
    if (window.starsideShared && typeof window.starsideShared.refresh === 'function') {
      return window.starsideShared.refresh()
    }
    if (renewing) return renewing
    var rt = localStorage.getItem('sa_rt')
    if (!rt) return Promise.reject(new Error('forbidden'))
    renewing = fetch(AUTH_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: rt })
    }).then(parseJson).then(function (x) {
      renewing = null
      if (x.ok && x.j && x.j.access_token) {
        localStorage.setItem('sa_at', x.j.access_token)
        if (x.j.refresh_token) localStorage.setItem('sa_rt', x.j.refresh_token)
        return
      }
      if (localStorage.getItem('sa_rt') !== rt) return
      if (x.ok) throw new Error('登录状态刷新失败')
      var denied = x.status === 400 || x.status === 401 || x.status === 403
      throw new Error(denied ? 'forbidden' : 'auth unavailable')
    }, function (e) { renewing = null; throw e })
    return renewing
  }

  function call (a, body, retry) {
    if (window.starsideShared && typeof window.starsideShared.call === 'function') {
      return window.starsideShared.call(a, body, retry)
    }
    var at = localStorage.getItem('sa_at') || ''
    if (!retry && tokenExpired(at) && localStorage.getItem('sa_rt')) {
      return refresh().then(function () { return call(a, body, 1) })
    }
    return fetch(API, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + at
      },
      body: JSON.stringify(Object.assign({ a: a }, body || {}))
    }).then(parseJson).then(function (x) {
      var j = x.j
      if (j && j.error === 'forbidden' && !retry) {
        return refresh().then(function () { return call(a, body, 1) })
      }
      if (j && j.error) throw new Error(j.error)
      if (!x.ok || !j) throw new Error('HTTP ' + x.status)
      return j
    })
  }

  function script (src) {
    return new Promise(function (ok, no) {
      var s = document.createElement('script')
      s.src = HERE + src
      s.onload = ok
      s.onerror = function () { no(new Error('载入失败：' + src)) }
      document.head.appendChild(s)
    })
  }

  function needShared () {
    var need = []
    if (!window.starsideDialect) need.push(script('admin/dialect.js'))
    if (!window.starsideSource) need.push(script('builds/source.js'))
    if (!window.starsideShared) need.push(script('admin/shared.js'))
    return need.length ? Promise.all(need) : Promise.resolve()
  }

  function needStudio () {
    return window.starsideEditStudio ? Promise.resolve() : script('admin/edit-studio.js')
  }

  var EMPTY = { terms: [], tokens: {}, classes: [], pageClasses: {}, guard: [], items: [], keep: [], g6: [], mech: [] }
  function terms () { return window.starsideTerms || EMPTY }
  var termsAt = null

  function ensureTermsDeps () {
    var need = []
    if (!(window.starsideBoot && typeof window.starsideBoot.load === 'function')) {
      need.push(script('assets/boot.js'))
    }
    if (!window.starsideTermsVer) {
      need.push(script('admin/pages.js').catch(function () {}))
    }
    return need.length ? Promise.all(need) : Promise.resolve()
  }

  function wantTerms () {
    if (window.starsideTerms) return Promise.resolve(window.starsideTerms)
    if (!termsAt) {
      termsAt = ensureTermsDeps().then(function () {
        return window.starsideBoot.load(
          HERE + 'admin/terms.json.gz',
          window.starsideTermsVer || ''
        )
      }).then(function (res) {
        var data = (res && res.data && typeof res.data === 'object') ? res.data : res
        if (!data || !Array.isArray(data.terms)) throw new Error('词表格式错误')
        window.starsideTerms = data
        return data
      }, function (err) {
        termsAt = null
        throw err
      })
    }
    return termsAt
  }

  function cellSpans (line) { return window.starsideDialect.cellSpans(line) }

  var LINES = new Map()
  var ORIGIN = new Map()

  function decode () {
    LINES.clear()
    invalidate()
    origins()
    var prev = 0
    document.querySelectorAll('[data-b]').forEach(function (n) {
      var v = n.getAttribute('data-b').split('+')
      var a = prev + Number(v[0])
      prev = a + Number(v[1] || 0)
      LINES.set(n, [a, prev])
    })
    document.querySelectorAll('main table').forEach(function (table) {
      var last = null
      table.querySelectorAll('tr').forEach(function (row) {
        var at = LINES.get(row)
        if (!at && last) {
          at = [last[1] + 1, last[1] + 1]
          LINES.set(row, at)
        }
        last = at || null
      })
    })
  }

  function origins () {
    ORIGIN.clear()
    var top = -1
    document.querySelectorAll('main [data-e]').forEach(function (n) {
      if (n.closest && n.closest('[data-se-ignore]')) return
      ORIGIN.set(n, n.getAttribute('data-e').split(',').map(function (x) {
        return x === '' ? ++top : Number(x)
      }))
    })
  }

  function sidecar () {
    if (S.map) return Promise.resolve()
    if (window.starsideEngine && window.starsideEngine.active) {
      return window.starsideEngine.hydrateAll().then(function () {
        S.map = window.starsideEngine.editMap()
      })
    }
    if (!document.querySelector('main [data-e]')) return Promise.resolve()
    return fetch('edit.json', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('读取本页的编辑索引失败（HTTP ' + r.status + '）')
      return r.json()
    }).then(function (j) { S.map = j })
  }

  function recNow (i) {
    var e = S.map.e[i]
    var now = S.recNow[e[0]]
    if (!now) return e[2]
    return Object.prototype.hasOwnProperty.call(now.flat, e[1]) ? now.flat[e[1]] : ''
  }

  function recNowByKey (rec, path, fallback) {
    var now = S.recNow[rec]
    if (!now) return fallback || ''
    return Object.prototype.hasOwnProperty.call(now.flat, path) ? now.flat[path] : ''
  }

  function recState (i) {
    var e = S.map.e[i]
    var p = S.pend.filter(function (q) {
      return q.kind === 'rec' && q.rec === e[0] && q.path === e[1]
    })[0]
    if (p) return { ok: 0, after: p.after, by: p.by, uid: p.uid, _id: p._id }
    var now = recNow(i)
    if (now !== e[2]) return { ok: 1, after: now, by: (S.recNow[e[0]] || {}).by }
    return null
  }

  function lineOf (node) {
    return LINES.get(node) || null
  }

  function where (node) {
    var dc = node.closest('[data-cell]')
    var rb = dc && dc.closest('[data-b]')
    if (dc && rb) {
      var s0 = lineOf(rb)
      return s0 ? { blk: s0[0], end: s0[0], cell: Number(dc.getAttribute('data-cell')) } : null
    }
    var td = node.closest('td, th')
    var tr = node.closest('tr')
    if (td && tr) {
      var span = lineOf(tr)
      if (!span) return null
      if (tr.classList && tr.classList.contains('lane')) return { blk: span[0], end: span[1], cell: -1 }
      var shift = tr.parentElement && tr.parentElement.tagName === 'TBODY'
        && tr.firstElementChild && tr.firstElementChild.tagName === 'TD' ? 1 : 0
      return { blk: span[0], end: span[0], cell: td.cellIndex + shift }
    }
    var b = node.closest('[data-b]')
    if (!b) return null
    var s2 = lineOf(b)
    return s2 ? { blk: s2[0], end: s2[1], cell: -1 } : null
  }

  function textAt (at) {
    var line = S.lines[at.blk]
    if (line == null || at.end >= S.lines.length) return null
    if (at.cell < 0) return S.lines.slice(at.blk, at.end + 1).join('\n')
    var sp = cellSpans(line)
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

  var RESOLVED = new Map()
  var SOURCES = new Map()
  var TABLE_INDEX = null
  var LINE_DELTAS = null
  var MATCHES = null

  function invalidate () {
    RESOLVED.clear()
    SOURCES.clear()
    TABLE_INDEX = null
    LINE_DELTAS = null
    MATCHES = null
  }

  function original (node) {
    if (ORIG.has(node)) {
      var copy = document.createElement('div')
      copy.innerHTML = ORIG.get(node)
      copy.querySelectorAll('[data-se-ignore], .rg-unit, .na').forEach(function (x) { x.remove() })
      return bare(copy.textContent)
    }
    if (node.querySelector && node.querySelector('[data-se-ignore], .rg-unit, .na')) {
      var clone = node.cloneNode(true)
      clone.querySelectorAll('[data-se-ignore], .rg-unit, .na').forEach(function (x) { x.remove() })
      return bare(clone.textContent)
    }
    return bare(node.textContent)
  }

  function shape (node, at) {
    if (at.cell >= 0) return 'cell'
    if (node.closest && node.closest('tr.lane')) return 'lane'
    return /^(H[1-6]|P|LI|DT|DD|A)$/.test(node.tagName) ? node.tagName : ''
  }

  function content (kind, text) {
    var rows = text.split('\n')
    if (kind === 'cell') return rows.length === 1 ? bare(text) : null
    if (kind === 'lane') {
      var lane = /^\|\s*==\s*(.*?)\s*==\s*\|\s*$/.exec(text)
      return lane ? bare(lane[1]) : null
    }
    if (/^H[1-6]$/.test(kind)) {
      var heading = /^(#{1,6})\s+(.+)$/.exec(text)
      return heading && heading[1].length === Number(kind.slice(1)) ? bare(heading[2]) : null
    }
    if (kind === 'LI') return /^- .+$/.test(text) ? bare(text.slice(2)) : null
    if (kind === 'A') {
      if (rows.length !== 1) return null
      var gm = /^-?\s*\[([^\]]+)\]\(([^)]+)\)(.*)$/.exec(text.trim())
      if (!gm) return null
      var gTitle = gm[1].replace(/\s*→\s*$/, '').trim()
      var gRest = gm[3].trim()
      var gParts = gRest ? gRest.replace(/^\|/, '').split('|').map(function (s) { return s.trim() }).filter(Boolean) : []
      var gKind = gParts[0] || ''
      var gNote = gParts[1] || ''
      return bare(gKind + gTitle + gNote)
    }
    if (kind === 'DD') {
      if (!rows[0].startsWith(': ') || !rows[rows.length - 1].startsWith(': ')) return null
      if (rows.some(function (s) { return s.trim() && !s.startsWith(': ') })) return null
      return bare(rows.map(function (s) { return s.replace(/^: /, '') }).join('\n'))
    }
    if (kind !== 'P' && kind !== 'DT') return null
    if (rows.some(function (s) { return !s.trim() || /^(?:#{1,6}\s|\s*\||- |: )/.test(s) })) return null
    return bare(text)
  }

  function bounded (kind, start, end) {
    var prev = S.lines[start - 1] || ''
    var next = S.lines[end + 1] || ''
    if (kind === 'DT') return start === end && next.startsWith(': ')
    if (kind === 'DD') {
      return !prev.startsWith(': ') && !(prev === '' && (S.lines[start - 2] || '').startsWith(': '))
        && !next.startsWith(': ') && !(next === '' && (S.lines[end + 2] || '').startsWith(': '))
    }
    if (kind !== 'P') return true
    var prose = function (s) { return !!s.trim() && !/^(?:#{1,6}\s|\s*\||- |: )/.test(s) }
    return !prose(prev) && !prose(next) && !next.startsWith(': ')
  }

  var RULE_RE = /^\|[-:| ]*-[-:| ]*\|$/
  var LANE_RE = /^\|\s*==\s*(.*?)\s*==\s*\|\s*$/

  function sectionNamesAt (lines, idx) {
    var nearest = ''
    var h2 = ''
    for (var i = idx - 1; i >= 0; i--) {
      var m = /^(#{2,6})\s+(.+?)\s*$/.exec(lines[i] || '')
      if (!m) continue
      if (!nearest) nearest = m[2]
      if (m[1] === '##') { h2 = m[2]; break }
    }
    return [nearest, h2]
  }

  function anchorFromLines (blk, cell) {
    var out = {}
    var sects = sectionNamesAt(S.lines, blk)
    if (sects[0]) out.sect = sects[0]
    if (cell >= 0 && window.starsideDialect && typeof window.starsideDialect.rowOf === 'function') {
      var row = window.starsideDialect.rowOf(S.lines, blk)
      if (row && row.id && row.id.length) out.rowId = row.id.slice()
    }
    return (out.sect || out.rowId) ? out : null
  }

  function domSectOf (node) {
    var blk = node.closest && node.closest('.block, section')
    if (blk) {
      var hs = blk.querySelectorAll('h2, h3, h4')
      var best = ''
      for (var i = 0; i < hs.length; i++) {
        if (hs[i] === node) break
        if (typeof node.compareDocumentPosition === 'function') {
          var rel = hs[i].compareDocumentPosition(node)
          if (rel & 4) best = original(hs[i])
        } else {
          best = original(hs[i])
        }
      }
      if (best) return best
    }
    return ''
  }

  function domRowInfo (node) {
    var dc = node.closest && node.closest('[data-cell]')
    var rb = dc && dc.closest('[data-b]')
    if (dc && rb) {
      var c0 = rb.querySelector('[data-cell="0"]')
      return {
        inThead: false,
        rowId: c0 ? [original(c0)] : null,
        colCount: rb.querySelectorAll('[data-cell]').length,
        siblings: null
      }
    }
    var tr = node.closest && node.closest('tr')
    if (!tr) return null
    var inThead = !!(tr.parentElement && tr.parentElement.tagName === 'THEAD')
    if (inThead) {
      var headTexts = []
      for (var hi = 0; hi < tr.children.length; hi++) headTexts.push(original(tr.children[hi]))
      return { inThead: true, rowId: headTexts.length ? [headTexts[0]] : null, colCount: tr.children.length, siblings: headTexts }
    }
    var tbody = tr.parentElement
    var isMerged = false
    if (tbody) {
      var rows = tbody.children
      for (var ri = 0; ri < rows.length; ri++) {
        var r = rows[ri]
        if (r.classList && r.classList.contains('lane')) continue
        if (r.firstElementChild && r.firstElementChild.tagName === 'TD') { isMerged = true; break }
        if (r.firstElementChild && Number(r.firstElementChild.getAttribute('rowspan') || 1) > 1) { isMerged = true; break }
      }
    }
    var cur = tr
    while (cur && cur.firstElementChild && cur.firstElementChild.tagName === 'TD') {
      cur = cur.previousElementSibling
    }
    var g0 = cur && cur.firstElementChild ? original(cur.firstElementChild) : ''
    var shift = tr.firstElementChild && tr.firstElementChild.tagName === 'TD' ? 1 : 0
    var rowId = [g0]
    if (isMerged) {
      var c1 = tr.children[1 - shift]
      rowId.push(c1 ? original(c1) : '')
    }
    var sibs = []
    for (var ci = 0; ci < tr.children.length; ci++) sibs.push(original(tr.children[ci]))
    return { inThead: false, rowId: rowId, colCount: tr.children.length + shift, siblings: sibs, shift: shift }
  }

  function buildTableIndex () {
    if (TABLE_INDEX) return TABLE_INDEX
    TABLE_INDEX = []
    for (var i = 0; i < S.lines.length; i++) {
      var ln = S.lines[i] || ''
      if (ln.charAt(0) !== '|' || RULE_RE.test(ln.trim()) || LANE_RE.test(ln.trim())) continue
      var spans = cellSpans(ln)
      if (!spans || !spans.length) continue
      var isHead = RULE_RE.test((S.lines[i + 1] || '').trim())
      var row = !isHead && window.starsideDialect && typeof window.starsideDialect.rowOf === 'function'
        ? window.starsideDialect.rowOf(S.lines, i)
        : null
      var cells = spans.map(function (sp) { return ln.slice(sp[0], sp[1]) })
      var bareCells = cells.map(bare)
      var rawId = row && row.id ? row.id : [cells[0] || '']
      var bareId = rawId.map(bare)
      var sects = sectionNamesAt(S.lines, i)
      TABLE_INDEX.push({
        line: i,
        spans: spans,
        cells: cells,
        bareCells: bareCells,
        isHead: isHead,
        rawId: rawId,
        bareId: bareId,
        sects: sects,
        bareSects: sects.map(bare)
      })
    }
    return TABLE_INDEX
  }

  function computeLineDeltas () {
    if (LINE_DELTAS) return LINE_DELTAS
    LINE_DELTAS = []
    for (var i = 0; i < S.done.length; i++) {
      var p = S.done[i]
      if (!p || p.kind === 'rec') continue
      var op = p.op || 'replace'
      var delta = 0
      if (op === 'insert_after') delta = String(p.after || '').split('\n').length
      else if (op === 'delete') delta = -String(p.before || '').split('\n').length
      else if (op === 'replace' && p.cell < 0) {
        delta = String(p.after || '').split('\n').length - String(p.before || '').split('\n').length
      }
      if (delta !== 0 && Number.isInteger(Number(p.blk))) {
        LINE_DELTAS.push({ blk: Number(p.blk), delta: delta })
      }
    }
    return LINE_DELTAS
  }

  function shiftLine (blk) {
    var ds = computeLineDeltas()
    var off = 0
    for (var i = 0; i < ds.length; i++) {
      if (ds[i].blk < blk) off += ds[i].delta
    }
    return blk + off
  }

  function idMatches (a, b) {
    if (!a || !b) return false
    if (a.length === b.length) {
      for (var i = 0; i < a.length; i++) { if (a[i] !== b[i]) return false }
      return true
    }
    return a.length === 1 && b.length >= 1 && a[0] === b[0]
  }

  function sectMatches (row, domSect) {
    if (!domSect) return true
    return row.bareSects[0] === domSect || row.bareSects[1] === domSect
  }

  function resolveTableRow (node, at, domText) {
    var rows = buildTableIndex()
    var info = domRowInfo(node)
    var domSect = domSectOf(node)
    var wantHead = info ? info.inThead : false
    var shifted = shiftLine(at.blk)
    var cands = rows.filter(function (r) {
      return r.isHead === wantHead && r.spans[at.cell] != null
    })

    if (wantHead) {
      var hHits = cands.filter(function (r) {
        return sectMatches(r, domSect) && r.bareCells[at.cell] === domText
      })
      if (hHits.length === 1) return hHits[0]
      var hExact = cands.find(function (r) { return r.line === shifted && (!domSect || sectMatches(r, domSect)) })
      if (hExact) return hExact
      if (hHits.length > 1) {
        hHits.sort(function (a, b) { return Math.abs(a.line - shifted) - Math.abs(b.line - shifted) })
        return hHits[0]
      }
      return null
    }

    if (info && info.rowId && info.rowId.some(Boolean)) {
      var byId = cands.filter(function (r) { return idMatches(info.rowId, r.bareId) })
      if (byId.length > 1 && domSect) {
        var inSect = byId.filter(function (r) { return sectMatches(r, domSect) })
        if (inSect.length) byId = inSect
      }
      if (byId.length === 1) return byId[0]
      if (byId.length > 1) {
        var byTxt = domText ? byId.filter(function (r) { return r.bareCells[at.cell] === domText }) : []
        var pool = byTxt.length ? byTxt : byId
        pool.sort(function (a, b) { return Math.abs(a.line - shifted) - Math.abs(b.line - shifted) })
        return pool[0]
      }

      // Row identity cell itself may have been renamed in an undeployed approved edit.
      for (var di = 0; di < S.done.length; di++) {
        var dp = S.done[di]
        if (!dp || dp.kind === 'rec' || (dp.op && dp.op !== 'replace')) continue
        if (dp.cell !== 0 && dp.cell !== 1) continue
        var pb = bare(dp.before)
        var pa = bare(dp.after)
        if (!pb || pb === pa) continue
        for (var k = 0; k < info.rowId.length; k++) {
          if (info.rowId[k] !== pb) continue
          var altId = info.rowId.slice()
          altId[k] = pa
          var altHits = cands.filter(function (r) { return idMatches(altId, r.bareId) && sectMatches(r, domSect) })
          if (altHits.length === 1) return altHits[0]
        }
      }
    }

    // Fallback: shifted line check when sibling columns corroborate the row.
    var atShift = cands.find(function (r) { return r.line === shifted })
    if (atShift && info && info.siblings) {
      var agrees = 0
      var off = info.shift || 0
      for (var si = 0; si < info.siblings.length; si++) {
        if (info.siblings[si] && atShift.bareCells[si + off] === info.siblings[si]) agrees++
      }
      if (agrees >= 2 || (info.colCount <= 2 && agrees >= 1)) return atShift
    }

    if (domText) {
      var uniq = cands.filter(function (r) { return r.bareCells[at.cell] === domText && sectMatches(r, domSect) })
      if (uniq.length === 1) return uniq[0]
    }
    return null
  }

  function resolve (node) {
    if (RESOLVED.has(node)) return RESOLVED.get(node)
    var at = where(node)
    var found = null
    if (at) {
      if (S.hash && S.hash === PAGE_HASH && !KEYS) {
        var before = textAt(at)
        if (before != null) {
          found = { blk: at.blk, end: at.end, cell: at.cell, before: before, anchor: anchorFromLines(at.blk, at.cell) }
        }
      } else if (at.cell >= 0) {
        var domText = original(node)
        var row = resolveTableRow(node, at, domText)
        if (row) {
          var cellText = row.cells[at.cell]
          var anc = {}
          if (row.sects[0]) anc.sect = row.sects[0]
          if (row.rawId && row.rawId.length) anc.rowId = row.rawId.slice()
          found = { blk: row.line, end: row.line, cell: at.cell, before: cellText, anchor: (anc.sect || anc.rowId) ? anc : null }
        }
      } else {
        var kind = shape(node, at)
        var text = original(node)
        var size = at.end - at.blk + 1
        var shifted = shiftLine(at.blk)
        if (kind && shifted >= 0 && shifted + size <= S.lines.length) {
          var directCand = { blk: shifted, end: shifted + size - 1, cell: -1 }
          var directSrc = textAt(directCand)
          var directVal = directSrc == null ? null : content(kind, directSrc)
          if (directVal != null && bounded(kind, shifted, directCand.end)) {
            if (directVal === text) {
              directCand.before = directSrc
              directCand.anchor = anchorFromLines(shifted, -1)
              found = directCand
            } else {
              var approvedHit = S.done.find(function (p) {
                return p.kind !== 'rec' && Number(p.cell) === -1 && (!p.op || p.op === 'replace')
                  && content(kind, p.before) === text && bare(p.after) === bare(directSrc)
              })
              if (approvedHit) {
                directCand.before = directSrc
                directCand.anchor = anchorFromLines(shifted, -1)
                found = directCand
              }
            }
          }
        }
        if (!found && kind && text) {
          var key = kind + ':' + at.cell + ':' + size
          var index = SOURCES.get(key)
          if (!index) {
            index = new Map()
            for (var i = 0; i + size <= S.lines.length; i++) {
              var candidate = { blk: i, end: i + size - 1, cell: at.cell }
              var src = textAt(candidate)
              var value = src == null ? null : content(kind, src)
              if (!value || !bounded(kind, i, candidate.end)) continue
              candidate.before = src
              candidate.anchor = anchorFromLines(i, at.cell)
              index.set(value, index.has(value) ? null : candidate)
            }
            SOURCES.set(key, index)
          }
          found = index.get(text) || null
        }
        if (!found && kind && text) {
          for (var dj = 0; dj < S.done.length; dj++) {
            var dp2 = S.done[dj]
            if (!dp2 || dp2.kind === 'rec' || Number(dp2.cell) !== -1 || (dp2.op && dp2.op !== 'replace')) continue
            if (content(kind, dp2.before) !== text) continue
            var afterLines = String(dp2.after || '').split('\n')
            for (var li = 0; li + afterLines.length <= S.lines.length; li++) {
              if (S.lines.slice(li, li + afterLines.length).join('\n') === dp2.after) {
                found = { blk: li, end: li + afterLines.length - 1, cell: -1, before: dp2.after, anchor: anchorFromLines(li, -1) }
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
      var nodes = targets()
      var byExact = new Map()
      var byResolved = new Map()
      var byRowCell = new Map()
      var groups = new Map()

      nodes.forEach(function (n) {
        var at = where(n)
        if (!at) return
        byExact.set(at.blk + ':' + at.cell, n)
        var res = resolve(n)
        if (res) {
          byResolved.set(res.blk + ':' + res.cell, n)
          if (res.anchor && res.anchor.rowId) {
            var rKey = res.anchor.rowId.map(bare).join('\0') + ':' + res.cell
            byRowCell.set(rKey, byRowCell.has(rKey) ? null : n)
            if (res.anchor.sect) {
              var rsKey = bare(res.anchor.sect) + '\0' + rKey
              byRowCell.set(rsKey, byRowCell.has(rsKey) ? null : n)
            }
          }
        }
        var kind = shape(n, at)
        var gKey = kind + ':' + at.cell + ':' + (at.end - at.blk + 1)
        if (!groups.has(gKey)) groups.set(gKey, new Map())
        var pool = groups.get(gKey)
        var txt = original(n)
        if (txt) pool.set(txt, pool.has(txt) ? null : n)
      })

      var exactHash = Boolean(S.hash && S.hash === PAGE_HASH && !KEYS)
      S.pend.concat(S.done).forEach(function (p) {
        if (!p || p.kind === 'rec') return
        var op = p.op || 'replace'
        if (op !== 'replace') return
        var pCell = p.cell == null ? -1 : Number(p.cell)
        var hit = null

        if (exactHash) {
          hit = byExact.get(Number(p.blk) + ':' + pCell) || null
        }

        if (!hit) {
          var rowId = (p.anchor && p.anchor.rowId) || (p.ctx && p.ctx.id) || null
          if (rowId && pCell >= 0) {
            var baseKey = rowId.map(bare).join('\0') + ':' + pCell
            if (p.anchor && p.anchor.sect) {
              hit = byRowCell.get(bare(p.anchor.sect) + '\0' + baseKey) || null
            }
            if (!hit) hit = byRowCell.get(baseKey) || null
          }
        }

        if (!hit && p.ok === 0) {
          var cand = byResolved.get(Number(p.blk) + ':' + pCell) || null
          if (cand) {
            var rCand = resolve(cand)
            if (rCand && rCand.before === p.before) hit = cand
          }
        }

        if (!hit && p.ok === 1) {
          var candDone = byResolved.get(Number(p.blk) + ':' + pCell) || byExact.get(Number(p.blk) + ':' + pCell) || null
          if (candDone) {
            var rDone = resolve(candDone)
            if (rDone && rDone.before === p.after && bare(p.before) === original(candDone)) hit = candDone
          }
        }

        if (!hit) {
          var hits = []
          groups.forEach(function (pool, key) {
            var bits = key.split(':')
            if (Number(bits[1]) !== pCell || Number(bits[2]) !== String(p.before || '').split('\n').length) return
            var txt = content(bits[0], String(p.before || ''))
            if (!txt) return
            if (pool.has(txt)) hits.push(pool.get(txt))
          })
          if (hits.length === 1 && hits[0]) hit = hits[0]
        }

        if (!hit) return
        if (p.ok === 1) {
          var rCheck = resolve(hit)
          if (!rCheck || bare(rCheck.before) === original(hit)) return
          if (rCheck.before !== p.after) return
        }
        if (!MATCHES.has(hit)) MATCHES.set(hit, [])
        MATCHES.get(hit).push(p)
      })
    }
    return MATCHES.get(node) || []
  }

  function unesc (s) {
    return String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<').replace(/&amp;/g, '&')
  }

  function safeUrl (raw) {
    var u = unesc(raw).trim()
    if (!u || /["'<>\\]/.test(u) || u.startsWith('//')) return ''
    for (var i = 0; i < u.length; i++) {
      var code = u.charCodeAt(i)
      if (code <= 0x20 || code === 0x7f) return ''
    }
    var noEnt = u.replace(/&[#a-z0-9]+;?/gi, '')
    var head = noEnt.split(/[/?#]/, 1)[0]
    if (head.indexOf(':') !== -1 && !/^https?:$/i.test(head)) return ''
    return u.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }

  function show (t) {
    var base = typeof HERE === 'string' ? HERE : ''
    return window.starsideDialect.paint(String(t))
      .replace(/\\\\|\r?\n/g, '<br>')
      .replace(/!\[\]\(([^)]+)\)/g, function (all, u) {
        var safe = safeUrl(u)
        if (!safe) return all
        var src = safe
        if (base && !/^(?:https?:|\/|\.\.?\/)/i.test(src)) {
          if (/^(?:assets|elements|raid-guides|armor-sets|rotation)\//.test(src)) src = base + src
        }
        return '<img class="se-inline-ico" src="' + src + '" alt="">'
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (all, label, u) {
        var safe = safeUrl(u)
        return safe ? '<a href="' + safe + '">' + label + '</a>' : all
      })
      .replace(/~~([^~]+)~~/g, '<s>$1</s>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  }

  var PROSE_REC = /\/(realgame_details(#\d+)?|效果|说明)$/
  function toEdit (s, cellBr) {
    s = String(s || '')
    return cellBr
      ? s.replace(/\\\\ ?\\\\/g, '\n\n').replace(/\\\\/g, '\n')
      : s
  }
  function fromEdit (s, mode, orig) {
    s = String(s || '').replace(/\r\n/g, '\n')
    if (mode === 'cell') return s.replace(/\n{2,}/g, '\\\\ \\\\').replace(/\n/g, '\\\\')
    if (mode === 'recPara') {
      var slashOrig = typeof orig === 'string' && orig.indexOf('\\\\') >= 0 && orig.indexOf('\n') < 0
      if (slashOrig) return s.replace(/\n{2,}/g, '\\\\ \\\\').replace(/\n/g, '\\\\')
      return s.replace(/\\\\ ?\\\\/g, '\n\n').replace(/\\\\/g, '\n')
    }
    return s.replace(/^[ \t]*\\\\[ \t]*$/gm, '').replace(/\\\\/g, '\n')
  }

  function isLocked (node) {
    if (!node || !node.closest) return false
    if (DOC === 'docs/palette' && node.closest('table')) return true
    return !!(node.hasAttribute && node.hasAttribute('data-se-lock')) || !!node.closest('[data-se-lock]')
  }

  function targets () {
    var out = []
    document.querySelectorAll('main [data-b]').forEach(function (n) {
      if (n.closest && n.closest('[data-se-ignore]')) return
      if (n.tagName === 'TR') {
        if (n.classList && n.classList.contains('lane')) {
          var lc = n.querySelector('td, th') || n
          out.push(lc)
        } else {
          n.querySelectorAll('td, th').forEach(function (c) { out.push(c) })
        }
      } else if (n.querySelector('[data-cell]')) {
        n.querySelectorAll('[data-cell]').forEach(function (c) { out.push(c) })
      } else {
        out.push(n)
      }
    })
    document.querySelectorAll('main table tr:not([data-b])').forEach(function (n) {
      if (n.closest && n.closest('[data-se-ignore]')) return
      if (n.classList && n.classList.contains('lane')) {
        var lc2 = n.querySelector('td, th') || n
        out.push(lc2)
      } else {
        n.querySelectorAll('td, th').forEach(function (c) { out.push(c) })
      }
    })
    return out.filter(function (n) {
      return !n.closest('[data-e]') && !n.querySelector('[data-e]')
        && !n.closest('[data-se-ignore]') && !isLocked(n)
    })
  }

  function recTargets () {
    return Array.from(ORIGIN.keys()).filter(function (n) { return !isLocked(n) })
  }

  function editable () {
    var doc = targets()
    if (KEYS) doc = doc.filter(function (n) { return resolve(n) })
    return doc.concat(recTargets())
  }

  var ORIG = new Map()
  var HID = []

  function unshade () {
    ORIG.forEach(function (html, node) { node.innerHTML = html })
    ORIG.clear()
    HID.forEach(function (n) { n.hidden = false })
    HID = []
    document.querySelectorAll('.se-hit, .se-draft').forEach(function (n) {
      n.classList.remove('se-hit', 'se-wait', 'se-pass', 'se-draft')
    })
    invalidate()
  }

  function shade () {
    unshade()
    if (!S.on) return
    targets().forEach(function (node) {
      var all = proposals(node)
      var p = all.filter(function (q) { return q.ok === 0 })[0]
        || all.filter(function (q) { return q.ok === 1 && bare(q.before) !== bare(q.after) })[0]
      if (!p) return
      ORIG.set(node, node.innerHTML)
      node.classList.add('se-hit', p.ok === 1 ? 'se-pass' : 'se-wait')
      var was = el('span', 'se-was')
      var old = el('s')
      old.innerHTML = ORIG.get(node)
      was.appendChild(old)
      was.appendChild(el('span', 'se-by',
        (p.by || '?') + (p.ok === 1 ? ' · 待上线' : ' · 待审')))
      node.innerHTML = show(p.after)
      node.appendChild(was)
    })
    if (S.map) recShade()
    if (window.starsideEditStudio && typeof window.starsideEditStudio.paintDrafts === 'function') {
      window.starsideEditStudio.paintDrafts()
    }
    if (window.starsideChart && typeof window.starsideChart.redraw === 'function') {
      window.starsideChart.redraw()
    }
  }

  function recShade () {
    var lastNodeById = {}
    ORIGIN.forEach(function (ids, node) {
      var hits = ids.map(function (i) { return [i, recState(i)] }).filter(function (x) { return x[1] })
      if (!hits.length) return
      ORIG.set(node, node.innerHTML)
      var wait = hits.some(function (x) { return x[1].ok === 0 })
      node.classList.add('se-hit', wait ? 'se-wait' : 'se-pass')
      if (ids.length === 1) {
        var id0 = ids[0]
        var p = hits[0][1]
        var prev = lastNodeById[id0]
        if (prev && node.tagName === 'P' && prev.tagName === 'P'
            && node.previousElementSibling === prev && node.parentElement === prev.parentElement) {
          node.hidden = true
          HID.push(node)
          return
        }
        lastNodeById[id0] = node
        if (node.tagName === 'UL') {
          var tags = String(p.after || '').split(/\\\\|[、，,\r\n]+/).map(function (s) { return s.trim() }).filter(Boolean)
          node.innerHTML = tags.map(function (s) { return '<li>' + show(s) + '</li>' }).join('')
          var li = el('li', 'se-was')
          if (S.map.e[id0][2]) {
            var oldUl = el('s')
            oldUl.innerHTML = show(S.map.e[id0][2])
            li.appendChild(oldUl)
          }
          li.appendChild(el('span', 'se-by', (p.by || '?') + (p.ok === 1 ? ' · 待上线' : ' · 待审')))
          node.appendChild(li)
          return
        }
        var was = el('span', 'se-was')
        if (S.map.e[id0][2]) {
          var old = el('s')
          old.innerHTML = show(S.map.e[id0][2])
          was.appendChild(old)
        }
        was.appendChild(el('span', 'se-by', (p.by || '?') + (p.ok === 1 ? ' · 待上线' : ' · 待审')))
        node.innerHTML = show(p.after)
        node.appendChild(was)
        return
      }
      hits.forEach(function (x) {
        var add = el('span', 'se-was se-add')
        add.innerHTML = show(x[1].after)
        add.appendChild(el('span', 'se-by', S.map.e[x[0]][3] + ' · ' + (x[1].by || '?')
          + (x[1].ok === 1 ? ' · 待上线' : ' · 待审')))
        node.appendChild(add)
      })
    })
  }

  var EMPTY_SLOTS = []

  function mark (on) {
    document.body.classList.toggle('se-on', on)
    if (document.documentElement) document.documentElement.classList.toggle('se-on', on)
    if (!on) {
      EMPTY_SLOTS.forEach(function (n) { n.hidden = true })
      EMPTY_SLOTS = []
      document.querySelectorAll('.se-cell').forEach(function (n) { n.classList.remove('se-cell') })
      return
    }
    document.querySelectorAll('.rg-boss-note-empty, .r-empty-slot, .set-meta-empty').forEach(function (n) {
      if (n.hidden) {
        n.hidden = false
        EMPTY_SLOTS.push(n)
      }
    })
    editable().forEach(function (n) { n.classList.add('se-cell') })
  }

  function reload () {
    return sidecar().then(function () {
      return call('pend', { doc: DOC, md: 1, hash: PAGE_HASH, recs: S.map ? S.map.recs : undefined })
    }).then(function (r) {
      S.md = r.md || ''
      S.hash = r.hash || ''
      S.lines = S.md.split('\n')
      S.pend = (r.pend || []).map(function (p) { p.ok = Number(p.ok); return p })
      S.done = (r.done || []).map(function (p) { p.ok = Number(p.ok); return p })
      S.recNow = {}
      Object.keys(r.recs || {}).forEach(function (id) {
        S.recNow[id] = { flat: JSON.parse(r.recs[id].json), by: r.recs[id].by }
      })
      invalidate()
      if (S.desk) S.desk.textContent = S.pend.length ? '编辑台 ' + S.pend.length : '编辑台'
    })
  }

  function buildBridge () {
    return {
      DOC: DOC,
      PAGE_HASH: PAGE_HASH,
      KEYS: KEYS,
      HERE: HERE,
      S: S,
      ORIG: ORIG,
      ORIGIN: ORIGIN,
      PROSE_REC: PROSE_REC,
      titleOf: titleOf,
      call: call,
      terms: terms,
      cellSpans: cellSpans,
      where: where,
      resolve: resolve,
      proposals: proposals,
      anchorFromLines: anchorFromLines,
      targets: targets,
      editable: editable,
      recNow: recNow,
      recNowByKey: recNowByKey,
      bare: bare,
      original: original,
      toEdit: toEdit,
      fromEdit: fromEdit,
      isLocked: isLocked,
      decode: decode,
      shade: shade,
      unshade: unshade,
      reload: reload,
      inTableOf: function (at) { return !!(at && at.cell >= 0) }
    }
  }

  function showLockNotice (target) {
    var msg = (target && target.getAttribute && target.getAttribute('data-se-lock')) || ''
    var text = msg && msg !== '1' && msg !== 'true'
      ? msg
      : '此区域受页面结构或官方数据约束，为只读锁定状态，不可直接修改。'
    if (window.starsideEditStudio && typeof window.starsideEditStudio.toast === 'function') {
      window.starsideEditStudio.toast(text)
    }
  }

  function toggle (chip) {
    if (S.loading) return Promise.resolve()
    if (S.on) {
      S.on = false
      if (window.starsideEditStudio && typeof window.starsideEditStudio.unmount === 'function') {
        window.starsideEditStudio.unmount()
      }
      mark(false)
      shade()
      if (window.starsideRota && typeof window.starsideRota.showTables === 'function') {
        window.starsideRota.showTables(false)
      }
      if (window.starsideChart && typeof window.starsideChart.showTable === 'function') {
        window.starsideChart.showTable(false)
      }
      chip.textContent = '编辑'
      chip.removeAttribute('aria-current')
      return Promise.resolve()
    }
    S.loading = true
    chip.textContent = '载入中…'
    var rest = (window.starsideEngine && window.starsideEngine.active)
      ? window.starsideEngine.hydrateAll()
      : null
    return Promise.all([needShared().then(reload), needStudio(), rest]).then(function () {
      S.loading = false
      if (window.starsideRota && typeof window.starsideRota.showTables === 'function') {
        window.starsideRota.showTables(true)
      }
      if (window.starsideChart && typeof window.starsideChart.showTable === 'function') {
        window.starsideChart.showTable(true)
      }
      decode()
      S.on = true
      mark(true)
      shade()
      if (window.starsideEditStudio && typeof window.starsideEditStudio.mount === 'function') {
        window.starsideEditStudio.mount(buildBridge())
      }
      chip.textContent = '退出编辑'
      chip.setAttribute('aria-current', 'true')
      if (window.requestIdleCallback) requestIdleCallback(function () { void wantTerms().catch(function () {}) })
      else setTimeout(function () { void wantTerms().catch(function () {}) }, 1)
    }, function (e) {
      S.loading = false
      chip.textContent = '编辑'
      alert('进入编辑失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message))
    })
  }

  var pane = null

  function buildRead () {
    var fr = pane && pane.querySelector('iframe')
    return fr ? window.starsideShared.readForm(fr.contentWindow) : null
  }

  function buildShut (chip) {
    var now = buildRead()
    if (now !== null && now !== S.buildBase
        && !window.confirm('有未保存的修改，关闭后将丢失。仍要关闭？')) return
    if (pane) pane.remove()
    pane = null
    S.buildBase = null
    chip.textContent = '编辑'
    chip.removeAttribute('aria-current')
  }

  function buildPane (chip, md) {
    var kind = window.starsideShared.slotOf(md)
    pane = el('div', 'se-build')
    var bar = el('div', 'se-build-bar')
    var h1 = document.querySelector('.build-head h1')
    bar.appendChild(el('span', 'se-build-id',
      '编辑《' + ((h1 && h1.textContent.trim()) || DOC) + '》'))
    var msg = el('p', 'se-build-tip')
    var keep = el('button', 'op is-primary', S.me.lv >= 2 ? '保存' : '提交审核')
    keep.type = 'button'
    keep.onclick = function () {
      var now = buildRead()
      if (now === null) { msg.textContent = '配装工具尚未载入完成，请稍后再提交。'; return }
      if (S.me.lv < 2 && now === S.buildBase) { msg.textContent = '尚未做任何修改。'; return }
      var savingPane = pane
      keep.disabled = true
      var req = S.me.lv >= 2
        ? call('bsave', { id: DOC, md: now, baseHash: S.buildHash || undefined })
        : call('sub', { md: now, baseId: DOC })
      req.then(function (r) {
        if (pane !== savingPane) return
        keep.disabled = false
        S.buildBase = now
        if (r && r.hash) S.buildHash = r.hash
        if (S.me.lv >= 2) {
          msg.textContent = buildRead() === now
            ? '已保存，下次站点更新时上线。'
            : '已保存提交时的内容；后续修改尚未保存。'
        } else {
          msg.textContent = '已提交审核，通过后上线。'
        }
      }, function (e) {
        if (pane !== savingPane) return
        keep.disabled = false
        msg.textContent = (S.me.lv >= 2 ? '保存失败：' : '提交失败：') + window.starsideShared.say(e)
      })
    }
    bar.appendChild(keep)
    var off = el('button', 'op is-quiet', '关闭')
    off.type = 'button'
    off.onclick = function () { buildShut(chip) }
    bar.appendChild(off)
    bar.appendChild(msg)
    pane.appendChild(bar)

    var fr = el('iframe')
    var currentPane = pane
    fr.src = HERE + window.starsideShared.formSrc(kind)
    fr.onload = async function () {
      try {
        var fdoc = fr.contentDocument
        if (fdoc && fdoc.head) {
          var st = fdoc.createElement('style')
          st.textContent = '.site-head,.site-foot{display:none!important} main{padding-top:16px!important}'
          fdoc.head.appendChild(st)
        }
      } catch {}
      try {
        var skipped = []
        var base = await window.starsideShared.mountForm(fr.contentWindow, md, S.me.lv >= 2, function (sk) {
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
    return Promise.all([needShared(), call('pend', { doc: DOC, md: 1 })])
      .then(function (r) {
        S.loading = false
        var got = r[1]
        if (!got.md) throw new Error('当前页面暂不支持在线编辑（尚未收录），请联系超级管理员')
        S.buildHash = got.hash || ''
        buildPane(chip, got.md)
      })
      .catch(function (e) {
        S.loading = false
        chip.textContent = '编辑'
        alert('进入编辑失败：'
          + (window.starsideShared ? window.starsideShared.say(e) : e.message))
      })
  }

  function boot (me) {
    if (!me || !me.lv) return
    S.me = me

    var css = document.createElement('link')
    css.rel = 'stylesheet'
    css.href = HERE + 'admin/edit.css'
    document.head.appendChild(css)

    var chip = el('button', 'toggle se-chip', '编辑')
    chip.type = 'button'
    chip.onclick = KIND === 'build'
      ? function () { void buildOpen(chip) }
      : function () { void toggle(chip) }
    var desk = el('a', 'chip se-desk', '编辑台')
    desk.href = HERE + 'admin/index.html'
    var nav = document.querySelector('.site-nav')
    if (nav) {
      nav.appendChild(chip)
      nav.appendChild(desk)
    }
    S.desk = desk
    S.chip = chip

    document.addEventListener('click', function (ev) {
      if (!S.on) return
      var target = ev.target
      if (!target || !target.closest) return
      if (target.closest('.se-studio-bar, .se-drawer, [data-se-ignore]')) return
      var locked = target.closest('[data-se-lock]')
      if (locked) {
        ev.preventDefault()
        showLockNotice(locked)
        return
      }
      var cell = target.closest('.se-cell')
      if (!cell) return
      ev.preventDefault()
      if (window.starsideEditStudio && typeof window.starsideEditStudio.openNode === 'function') {
        window.starsideEditStudio.openNode(cell)
      }
    })

    document.addEventListener('keydown', function (ev) {
      if (ev.isComposing || ev.keyCode === 229) return
      if (ev.key !== 'Escape') return
      if (pane) {
        buildShut(chip)
      } else if (S.on && window.starsideEditStudio && typeof window.starsideEditStudio.onEscape === 'function') {
        window.starsideEditStudio.onEscape(ev)
      }
    })
  }

  call('me').then(boot, function (e) {
    if (e && e.message === 'forbidden') clearAuth()
  })
})()
