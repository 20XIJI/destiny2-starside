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
  function rowOf (lines, i) {
    var own = cellSpans(lines[i] || '')
    if (!own || RULE.test(lines[i].trim())) return null
    var first = function (k) {
      var sp = cellSpans(lines[k])
      return sp && sp.length ? lines[k].slice(sp[0][0], sp[0][1]) : ''
    }
    var h = i
    while (h > 0 && lines[h].charAt(0) === '|' && !RULE.test(lines[h].trim())) h--
    if (h < 1 || !RULE.test(lines[h].trim())) return null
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

  function esc (s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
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
           paint: paint, marked: marked, whole: whole, unclosed: unclosed,
           cellSafe: cellSafe, barePipe: barePipe }
})
