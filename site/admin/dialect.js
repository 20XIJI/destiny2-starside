// 源稿方言的切格与着色标记判读，JS 这一侧的唯一定义（与 Python 的 markup.py 对齐）。
// 两份实现由 check_quality.py 的 CellSplitting 拿全站表格行钉住。
//
// **functions/api/dialect.js 是构建复制过去的，不手改**：云函数只能 require 自己
// 目录下的东西，而 tcb 只上传 functions/api/。两份逐字相同由 npm test 钉住。
;(function (factory) {
  var api = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.starsideDialect = api
})(function () {
  'use strict'

  var BREAK = '\\\\'

  var MARK = /\{([\w-]+)\||[{}|]/g
  function scan (text) {
    var out = []
    var depth = 0
    var m
    MARK.lastIndex = 0
    while ((m = MARK.exec(text))) {
      var kind
      if (m[1] !== undefined) { kind = 'open'; depth++ } else if (m[0] === '{') {
        kind = 'bare'
      } else if (m[0] === '}') {
        if (depth) { kind = 'close'; depth-- } else kind = 'stray'
      } else if (depth) {
        continue
      } else {
        kind = 'pipe'
      }
      out.push({ at: m.index, end: MARK.lastIndex, kind: kind, token: m[1] })
    }
    return out
  }

  function cellSpans (line) {
    if (line[0] !== '|') return null
    var cuts = []
    scan(line).forEach(function (k) { if (k.kind === 'pipe') cuts.push(k.at) })
    cuts.push(line.length)
    var out = []
    for (var k = 0; k + 1 < cuts.length; k++) {
      var a = cuts[k] + 1
      var b = cuts[k + 1]
      while (a < b && line[a] === ' ') a++
      while (b > a && line[b - 1] === ' ') b--
      out.push([a, b])
    }
    return out.length > 1 ? out.slice(0, -1) : out
  }

  function cells (line) {
    var sp = cellSpans(line)
    return sp ? sp.length : 0
  }

  function titleEnd (line) {
    var sp = cellSpans(line)
    if (!sp || !sp.length) return 0
    var at = 0
    if (line.slice(sp[0][0], sp[0][1]).trim() === '') {
      if (sp.length < 2) return 0
      at = 1
    }
    var end = line.indexOf('|', sp[at][1]) + 1
    var brk = line.indexOf(BREAK, sp[at][0])
    return brk >= 0 && brk < end ? brk : end
  }

  var RULE = /^\|[-:| ]*-[-:| ]*\|$/
  function isTableRule (line) {
    return RULE.test(String(line == null ? '' : line).trim())
  }

  function firstCellEmpty (line) {
    var s = String(line == null ? '' : line)
    var sp = cellSpans(s)
    return Boolean(sp && sp.length && s.slice(sp[0][0], sp[0][1]).trim() === '')
  }

  function isGroupHeaderRow (line0, nextLine) {
    var a = String(line0 == null ? '' : line0)
    var b = String(nextLine == null ? '' : nextLine)
    return a.charAt(0) === '|' && !isTableRule(a) && !firstCellEmpty(a)
      && b.charAt(0) === '|' && !isTableRule(b) && firstCellEmpty(b)
  }

  function isNumericCell (s) {
    var plain = String(s == null ? '' : s).replace(/\{[\w-]+\|([^}]*)\}/g, '$1').replace(/,/g, '').trim()
    if (!plain) return false
    return /^[-+]?\d+(?:\.\d+)?(?:[%×xX秒s]|[~–—-][-+]?\d+(?:\.\d+)?%?)?$/.test(plain)
      || /^[—–-]+$/.test(plain)
  }

  function sectionNamesAt (lines, idx) {
    var nearest = ''
    var h2 = ''
    if (!Array.isArray(lines)) return [nearest, h2]
    var start = Math.min(idx - 1, lines.length - 1)
    for (var i = start; i >= 0; i--) {
      var m = /^(#{2,6})\s+(.+?)\s*$/.exec(lines[i] || '')
      if (!m) continue
      if (!nearest) nearest = m[2]
      if (m[1] === '##') { h2 = m[2]; break }
    }
    return [nearest, h2]
  }

  function anchorRowMatches (curLine, origLine, anchor) {
    var cur = String(curLine == null ? '' : curLine)
    var orig = String(origLine == null ? '' : origLine)
    if (cur === orig) return true
    if (cur.charAt(0) !== '|' || orig.charAt(0) !== '|') return false
    if (cur.indexOf('\n') >= 0 || orig.indexOf('\n') >= 0) return false
    if (isTableRule(cur) || isTableRule(orig)) return false
    var curSpans = cellSpans(cur)
    var origSpans = cellSpans(orig)
    if (!curSpans || !origSpans || curSpans.length !== origSpans.length || curSpans.length < 2) {
      return false
    }
    var curCells = curSpans.map(function (sp) { return cur.slice(sp[0], sp[1]).trim() })
    var origCells = origSpans.map(function (sp) { return orig.slice(sp[0], sp[1]).trim() })
    var id = anchor && Array.isArray(anchor.rowId) && anchor.rowId.length
      ? anchor.rowId.map(function (x) { return String(x == null ? '' : x).trim() })
      : null

    if (origCells[0] === '') {
      if (curCells[0] !== '') return false
      var want1 = id && id.length > 1 ? id[1] : origCells[1]
      return Boolean(want1 && !isNumericCell(want1) && curCells[1] === want1)
    }

    var want0 = id && id[0] ? id[0] : origCells[0]
    if (!want0 || isNumericCell(want0) || curCells[0] !== want0) return false
    if (id) {
      if (id.length > 1 && id[1] && !isNumericCell(id[1])) {
        return curCells[1] === id[1]
      }
      return true
    }
    if (origCells[1] && !isNumericCell(origCells[1])) {
      return curCells[1] === origCells[1]
    }
    return true
  }

  function rowOf (lines, i) {
    var own = cellSpans(lines[i] || '')
    if (!own || isTableRule(lines[i])) return null
    var first = function (k) {
      var sp = cellSpans(lines[k])
      return sp && sp.length ? lines[k].slice(sp[0][0], sp[0][1]) : ''
    }
    var h = i
    while (h > 0 && lines[h].charAt(0) === '|' && !isTableRule(lines[h])) h--
    if (h < 1 || !isTableRule(lines[h])) return null
    var head = cellSpans(lines[h - 1])
    if (!head) return null
    var end = h + 1
    while (end < lines.length && lines[end].charAt(0) === '|') end++
    var merged = false
    for (var k = h + 1; k < end && !merged; k++) merged = !first(k).trim()
    var up = i
    while (up > h + 1 && !first(up).trim()) up--
    var id = [first(up)]
    if (merged && own.length > 1) id.push(lines[i].slice(own[1][0], own[1][1]))
    var text = function (line) { return function (sp) { return line.slice(sp[0], sp[1]) } }
    return { head: head.map(text(lines[h - 1])), cells: own.map(text(lines[i])), id: id }
  }

  function normalizeAnchor (raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    var out = {}
    if (typeof raw.sect === 'string' && raw.sect.trim()) out.sect = raw.sect.trim().slice(0, 200)
    if (Array.isArray(raw.rowId)) {
      var rowId = raw.rowId.slice(0, 4).map(function (x) {
        return String(x == null ? '' : x).slice(0, 200)
      })
      if (rowId.length) out.rowId = rowId
    }
    return (out.sect || out.rowId) ? out : null
  }

  function pickDocHit (lines, hits, anchor, blk) {
    if (!hits.length) return null
    if (anchor) {
      var cand = hits
      if (anchor.rowId) {
        cand = cand.filter(function (h) {
          var row = rowOf(lines, h.line)
          return Boolean(row && row.id.length === anchor.rowId.length
            && row.id.every(function (v, idx) { return v === anchor.rowId[idx] }))
        })
      }
      if (anchor.sect) {
        cand = cand.filter(function (h) {
          var sects = sectionNamesAt(lines, h.line)
          return sects[0] === anchor.sect || sects[1] === anchor.sect
        })
      }
      if (cand.length === 1) return cand[0]
      return cand.find(function (h) { return h.line === Number(blk) }) || null
    }
    if (hits.length === 1) return hits[0]
    return hits.find(function (h) { return h.line === Number(blk) }) || null
  }

  function locateDocEdit (linesOrMd, e) {
    if (!e || e.kind === 'rec') return null
    var lines = Array.isArray(linesOrMd)
      ? linesOrMd
      : (typeof linesOrMd === 'string' && linesOrMd ? linesOrMd.split('\n') : null)
    if (!lines || !lines.length) return null
    var cell = e.cell == null ? -1 : Number(e.cell)
    var op = e.op == null ? 'replace' : String(e.op)
    var hits = []
    var want = cell < 0 ? String(e.before == null ? '' : e.before).split('\n') : null
    for (var i = 0; i < lines.length; i++) {
      if (cell < 0) {
        if (i + want.length <= lines.length
            && lines.slice(i, i + want.length).join('\n') === e.before) {
          hits.push({ line: i, span: null, len: want.length, exact: true })
        }
        continue
      }
      var spans = cellSpans(lines[i])
      if (!spans || !spans[cell]) continue
      if (lines[i].slice(spans[cell][0], spans[cell][1]) === e.before) {
        hits.push({ line: i, span: spans[cell], len: 1, exact: true })
      }
    }
    var anchor = normalizeAnchor(e.anchor)
    var exact = pickDocHit(lines, hits, anchor, e.blk)
    if (exact) return exact
    if (op === 'insert_after' && cell < 0 && want.length === 1) {
      var origLine = want[0]
      if (origLine.charAt(0) === '|' && !isTableRule(origLine)) {
        var fuzzy = []
        for (var j = 0; j < lines.length; j++) {
          if (isTableRule(lines[j + 1] || '')) continue
          if (anchorRowMatches(lines[j], origLine, anchor)) {
            fuzzy.push({ line: j, span: null, len: 1, exact: false })
          }
        }
        return pickDocHit(lines, fuzzy, anchor, e.blk)
      }
    }
    return null
  }

  function esc (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }

  function safeUrl (u) {
    var s = String(u == null ? '' : u).trim()
    if (!s || /["'<>\\]/.test(s) || s.slice(0, 2) === '//') return ''
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i)
      if (code <= 0x20 || code === 0x7f) return ''
    }
    var head = s.split(/[/?#]/, 1)[0]
    if (head.indexOf('&') !== -1) return ''
    if (head.indexOf(':') !== -1 && !/^https?:\/\//i.test(s) && !/^mailto:/i.test(s)) return ''
    return s
  }

  function paint (text) {
    var out = ''
    var at = 0
    var depth = 0
    scan(text).forEach(function (k) {
      if (k.kind !== 'open' && k.kind !== 'close') return
      out += esc(text.slice(at, k.at)) + (k.kind === 'open' ? '<span class="' + k.token + '">' : '</span>')
      depth += k.kind === 'open' ? 1 : -1
      at = k.end
    })
    out += esc(text.slice(at))
    while (depth-- > 0) out += '</span>'
    return out
  }

  function marked (text) {
    var span = []
    var stack = []
    scan(text).forEach(function (k) {
      if (k.kind === 'open') stack.push(k.at)
      else if (k.kind === 'close') span.push([stack.pop(), k.at])
    })
    return span
  }

  function whole (text) {
    var ks = scan(text).filter(function (k) { return k.kind === 'open' || k.kind === 'close' })
    if (!ks.length || ks[0].kind !== 'open' || ks[0].at !== 0) return null
    var depth = 0
    for (var i = 0; i < ks.length; i++) {
      depth += ks[i].kind === 'open' ? 1 : -1
      if (!depth) return ks[i].at === text.length - 1 ? text.slice(ks[0].end, ks[i].at) : null
    }
    return null
  }

  function unclosed (text) {
    var depth = 0
    scan(text).forEach(function (k) {
      if (k.kind === 'open') depth++
      else if (k.kind === 'close') depth--
    })
    return depth
  }

  function cellSafe (text, inCell) {
    var ks = scan(String(text))
    var depth = 0
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i].kind
      if (k === 'bare' || k === 'stray') return '着色标记的花括号没配对'
      if (k === 'open') depth++
      else if (k === 'close') depth--
      else if (inCell) return '表格格里不能写竖线，它是分隔符；要写就用全角｜'
    }
    return depth ? '着色标记的花括号没配对' : ''
  }

  function barePipe (text) {
    return scan(String(text)).some(function (k) { return k.kind === 'pipe' })
  }

  return { scan: scan, cellSpans: cellSpans, cells: cells, titleEnd: titleEnd, rowOf: rowOf,
           isTableRule: isTableRule, firstCellEmpty: firstCellEmpty,
           isGroupHeaderRow: isGroupHeaderRow, isNumericCell: isNumericCell,
           sectionNamesAt: sectionNamesAt, anchorRowMatches: anchorRowMatches,
           locateDocEdit: locateDocEdit, esc: esc, safeUrl: safeUrl,
           paint: paint, marked: marked, whole: whole, unclosed: unclosed,
           cellSafe: cellSafe, barePipe: barePipe }
})
