;(function () {
  'use strict'

  var API = 'https://dea-mods-d1g0j2rile2323f73.service.tcloudbase.com/api'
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
  var HERE = document.querySelector('link[href$="assets/site.css"]')
    .getAttribute('href').replace('assets/site.css', '')

  var S = { me: null, md: null, hash: '', lines: [], pend: [], done: [], on: false, loading: false,
            buildBase: null, buildHash: '', map: null, recNow: {} }

  var el = function (tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  function parseJson (r) {
    return r.json().then(function (j) {
      return { ok: r.ok, status: r.status, j: j }
    }, function () {
      return { ok: r.ok, status: r.status, j: null }
    })
  }

  function call (a, body, retry) {
    return fetch(API, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + (localStorage.getItem('sa_at') || '')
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

  var renewing = null
  function refresh () {
    if (renewing) return renewing
    var rt = localStorage.getItem('sa_rt')
    if (!rt) return Promise.reject(new Error('forbidden'))
    renewing = fetch('https://dea-mods-d1g0j2rile2323f73.api.tcloudbasegateway.com/auth/v1/token', {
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
      var denied = window.starsideShared
        ? window.starsideShared.authDenied(x.status)
        : (x.status === 400 || x.status === 401 || x.status === 403)
      throw new Error(denied ? 'forbidden' : 'auth unavailable')
    }, function (e) { renewing = null; throw e })
    return renewing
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

  var EMPTY = { terms: [], tokens: {}, classes: [], pageClasses: {}, guard: [], items: [], keep: [], g6: [] }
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
    if (window.starsideTerms) return Promise.resolve()
    if (!termsAt) {
      termsAt = ensureTermsDeps().then(function () {
        return window.starsideBoot.load(
          HERE + 'admin/terms.json.gz',
          window.starsideTermsVer || '',
          HERE + 'admin/terms.js',
          'starsideTerms'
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

  var ORIGIN = new Map()

  function origins () {
    ORIGIN.clear()
    var top = -1
    document.querySelectorAll('main [data-e]').forEach(function (n) {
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

  function recState (i) {
    var e = S.map.e[i]
    var p = S.pend.filter(function (q) {
      return q.kind === 'rec' && q.rec === e[0] && q.path === e[1]
    })[0]
    if (p) return { ok: 0, after: p.after, by: p.by }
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
    if (td && tr && !tr.classList.contains('lane')) {
      var span = lineOf(tr)
      var shift = tr.parentElement.tagName === 'TBODY'
        && tr.firstElementChild.tagName === 'TD' ? 1 : 0
      return span ? { blk: span[0], end: span[0], cell: td.cellIndex + shift } : null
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
  var MATCHES = null

  function invalidate () {
    RESOLVED.clear()
    SOURCES.clear()
    MATCHES = null
  }

  function original (node) {
    if (ORIG.has(node)) {
      var copy = document.createElement('div')
      copy.innerHTML = ORIG.get(node)
      copy.querySelectorAll('.rg-unit, .na').forEach(function (x) { x.remove() })
      return bare(copy.textContent)
    }
    if (node.querySelector && node.querySelector('.rg-unit, .na')) {
      var clone = node.cloneNode(true)
      clone.querySelectorAll('.rg-unit, .na').forEach(function (x) { x.remove() })
      return bare(clone.textContent)
    }
    return bare(node.textContent)
  }

  function shape (node, at) {
    if (at.cell >= 0) return 'cell'
    if (node.closest('tr.lane')) return 'lane'
    if (DOC === 'keys/artifact-mods' && node.tagName === 'H4') return 'mod'
    if (DOC === 'keys/artifact-mods' && node.tagName === 'H2') return 'artifact'
    return /^(H[1-6]|P|LI|DT|DD)$/.test(node.tagName) ? node.tagName : ''
  }

  function content (kind, text) {
    var rows = text.split('\n')
    if (kind === 'cell') return rows.length === 1 ? bare(text) : null
    if (kind === 'lane') {
      var lane = /^\|\s*==\s*(.*?)\s*==\s*\|\s*$/.exec(text)
      return lane ? bare(lane[1]) : null
    }
    if (kind === 'mod' || kind === 'artifact') {
      var title = (kind === 'mod' ? /^### (?:一级|二级|三级) · (.+)$/ : /^## 神器：(.+)$/).exec(text)
      return title ? bare(title[1]) : null
    }
    if (/^H[1-6]$/.test(kind)) {
      var heading = /^(#{1,6})\s+(.+)$/.exec(text)
      return heading && heading[1].length === Number(kind.slice(1)) ? bare(heading[2]) : null
    }
    if (kind === 'LI') return /^- .+$/.test(text) ? bare(text.slice(2)) : null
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

  function resolve (node) {
    if (RESOLVED.has(node)) return RESOLVED.get(node)
    var at = where(node)
    var found = null
    if (at) {
      if (S.hash && S.hash === PAGE_HASH && !KEYS) {
        var before = textAt(at)
        if (before != null) found = Object.assign({}, at, { before: before })
      } else {
        var kind = shape(node, at)
        var text = original(node)
        if (kind && text) {
          var size = at.end - at.blk + 1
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
              index.set(value, index.has(value) ? null : candidate)
            }
            SOURCES.set(key, index)
          }
          found = index.get(text) || null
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
      var groups = new Map()
      nodes.forEach(function (n) {
        var at = where(n)
        if (!at) return
        var kind = shape(n, at)
        var key = kind + ':' + at.cell + ':' + (at.end - at.blk + 1)
        if (!groups.has(key)) groups.set(key, new Map())
        var pool = groups.get(key)
        var text = original(n)
        if (text) pool.set(text, pool.has(text) ? null : n)
      })
      S.pend.concat(S.done).forEach(function (p) {
        if (p.kind === 'rec') return
        var hits = []
        groups.forEach(function (pool, key) {
          var bits = key.split(':')
          if (Number(bits[1]) !== p.cell || Number(bits[2]) !== p.before.split('\n').length) return
          var text = content(bits[0], p.before)
          if (!text) return
          if (pool.has(text)) hits.push(pool.get(text))
        })
        if (hits.length !== 1 || !hits[0]) return
        var n = hits[0]
        if (!MATCHES.has(n)) MATCHES.set(n, [])
        MATCHES.get(n).push(p)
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
    return window.starsideDialect.paint(String(t))
      .replace(/\\\\|\r?\n/g, '<br>')
      .replace(/!\[\]\(([^)]+)\)/g, function (all, u) {
        var safe = safeUrl(u)
        return safe ? '<img src="' + safe + '" alt="">' : all
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (all, label, u) {
        var safe = safeUrl(u)
        return safe ? '<a href="' + safe + '">' + label + '</a>' : all
      })
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  }

  var PROSE_REC = /\/(realgame_details(#\d+)?|效果|说明)$/
  function toEdit (s, cellBr) {
    s = String(s || '')
    return cellBr
      ? s.replace(/\\\\ ?\\\\/g, '\n\n').replace(/\\\\/g, '\n')
      : s
  }
  function fromEdit (s, mode) {
    s = String(s || '').replace(/\r\n/g, '\n')
    if (mode === 'cell') return s.replace(/\n+/g, '\\\\')
    if (mode === 'recPara') return s.replace(/\\\\ ?\\\\/g, '\n\n').replace(/\\\\/g, '\n')
    return s.replace(/^[ \t]*\\\\[ \t]*$/gm, '').replace(/\\\\/g, '\n')
  }

  var TARGET = 'main [data-b]'

  function targets () {
    var out = []
    document.querySelectorAll(TARGET).forEach(function (n) {
      if (n.tagName === 'TR') {
        n.querySelectorAll('td, th').forEach(function (c) { out.push(c) })
      } else if (n.querySelector('[data-cell]')) {
        n.querySelectorAll('[data-cell]').forEach(function (c) { out.push(c) })
      } else {
        out.push(n)
      }
    })
    document.querySelectorAll('main table tr:not([data-b])').forEach(function (n) {
      n.querySelectorAll('td, th').forEach(function (c) { out.push(c) })
    })
    return out.filter(function (n) { return !n.closest('[data-e]') && !n.querySelector('[data-e]') })
  }

  function recTargets () {
    return Array.from(ORIGIN.keys())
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
    document.querySelectorAll('.se-hit').forEach(function (n) {
      n.classList.remove('se-hit', 'se-wait', 'se-pass')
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
        (p.by || '?') + (p.ok === 1 ? ' · 待上线' : '')))
      node.innerHTML = show(p.after)
      node.appendChild(was)
    })
    if (S.map) recShade()
  }

  function recShade () {
    var first = {}
    ORIGIN.forEach(function (ids, node) {
      var hits = ids.map(function (i) { return [i, recState(i)] }).filter(function (x) { return x[1] })
      if (!hits.length) return
      ORIG.set(node, node.innerHTML)
      var wait = hits.some(function (x) { return x[1].ok === 0 })
      node.classList.add('se-hit', wait ? 'se-wait' : 'se-pass')
      if (ids.length === 1) {
        var p = hits[0][1]
        if (first[ids[0]]) {
          node.hidden = true
          HID.push(node)
          return
        }
        first[ids[0]] = 1
        if (node.tagName === 'UL') {
          var tags = String(p.after || '').split(/\\\\|\r?\n/).map(function (s) { return s.trim() }).filter(Boolean)
          node.innerHTML = tags.map(function (s) { return '<li>' + show(s) + '</li>' }).join('')
          var li = el('li', 'se-was')
          if (S.map.e[ids[0]][2]) {
            var oldUl = el('s')
            oldUl.innerHTML = show(S.map.e[ids[0]][2])
            li.appendChild(oldUl)
          }
          li.appendChild(el('span', 'se-by', (p.by || '?') + (p.ok === 1 ? ' · 待上线' : '')))
          node.appendChild(li)
          return
        }
        var was = el('span', 'se-was')
        if (S.map.e[ids[0]][2]) {
          var old = el('s')
          old.innerHTML = show(S.map.e[ids[0]][2])
          was.appendChild(old)
        }
        was.appendChild(el('span', 'se-by', (p.by || '?') + (p.ok === 1 ? ' · 待上线' : '')))
        node.innerHTML = show(p.after)
        node.appendChild(was)
        return
      }
      hits.forEach(function (x) {
        var add = el('span', 'se-was se-add')
        add.innerHTML = show(x[1].after)
        add.appendChild(el('span', 'se-by', S.map.e[x[0]][3] + ' · ' + (x[1].by || '?')
          + (x[1].ok === 1 ? ' · 待上线' : '')))
        node.appendChild(add)
      })
    })
  }

  function mark (on) {
    document.body.classList.toggle('se-on', on)
    if (!on) {
      document.querySelectorAll('.se-cell').forEach(function (n) { n.classList.remove('se-cell') })
      return
    }
    editable().forEach(function (n) { n.classList.add('se-cell') })
  }

  var box = null

  function shut () {
    if (box) { box.remove(); box = null }
  }

  function open (node) {
    if (ORIGIN.has(node)) return openRec(node)
    shut()
    var at = resolve(node)
    if (!at) {
      alert('这一处的原文已变更或无法唯一定位，请等页面更新后重新提交')
      return
    }
    var before = at.before

    var at_ = proposals(node).filter(function (p) { return p.before === before })
    var mine = at_.filter(function (p) { return p.ok === 0 && p.uid === S.me.uid })[0]
    var here = at_[0]

    box = el('div', 'se-box')
    box.appendChild(el('div', 'se-where', titleOf() + ' · 第 ' + (at.blk + 1) + ' 行'
      + (at.cell < 0 ? '' : ' · 第 ' + (at.cell + 1) + ' 格')
      + (mine ? ' · 你的待审'
        : here ? ' · ' + here.by + (here.ok === 1 ? ' 已通过' : ' 待审') : '')))
    var inTable = !!node.closest('table')
    var mode = inTable ? 'cell' : 'prose'
    var ta = el('textarea')
    ta.value = toEdit(mine ? mine.after : before, inTable)
    ta.rows = Math.min(12, ta.value.split('\n').length + Math.ceil(ta.value.length / 60))
    box.appendChild(ta)

    var prev = el('div', 'se-prev')
    box.appendChild(prev)

    var pal = el('div', 'se-pal')
    box.appendChild(pal)
    var palette = function () {
      pal.textContent = ''
      Object.keys(terms().tokens).sort().forEach(function (cls) {
        var b = el('button', cls, cls)
        b.type = 'button'
        b.onmousedown = function (ev) { ev.preventDefault() }
        b.onclick = function () { wrapSel(ta, cls) }
        pal.appendChild(b)
      })
    }

    var notes = el('ul', 'se-notes')
    box.appendChild(notes)

    var acts = el('div', 'se-acts')
    var send = el('button', 'op', '提交')
    var no = el('button', 'op', '取消')
    send.type = no.type = 'button'
    no.onclick = shut

    var head = !!node.closest('thead')

    var redraw = function () {
      var T = terms()
      var g6 = DOC.indexOf('docs/') === 0 && T.g6.indexOf(DOC.slice(5)) >= 0
        && !head && at.cell !== 0
      var raw = fromEdit(ta.value, mode)
      prev.innerHTML = show(raw) || '（空）'
      notes.textContent = ''
      var ok = T.classes.concat(T.pageClasses[DOC] || [])
      var r = window.starsideShared.lint(raw, { cols: 0, head: head }, g6, ok)
      r.errs.forEach(function (x) { notes.appendChild(el('li', null, x)) })
      r.warns.forEach(function (x) { notes.appendChild(el('li', 'warn', x)) })
      send.textContent = raw === before ? '无改动'
        : r.errs.length ? '仍要提交（' + r.errs.length + ' 处问题）'
          : '提交'
      send.disabled = raw === before
    }
    // **去抖 150 ms**：一轮 redraw 要重画预览再跑一遍闸门，而中文输入法逐字上屏时
    // 每个候选字都触发一次 input。
    var tick = 0
    ta.oninput = function () { clearTimeout(tick); tick = setTimeout(redraw, 150) }
    palette()
    redraw()
    wantTerms().then(function () { palette(); redraw() }, function () {})
    send.onclick = function () {
      var raw = fromEdit(ta.value, mode)
      if (raw === before) { shut(); return }
      send.disabled = true
      call('chg', { doc: DOC, blk: at.blk, cell: at.cell, before: before, after: raw })
        .then(function () { return reload() })
        .then(function () { shut(); shade() }, function (e) {
          send.disabled = false
          notes.textContent = ''
          notes.appendChild(el('li', null, e.message === 'stale'
            ? '这一处的原文已变更或无法唯一定位，请等页面更新后重新提交'
            : '提交失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message)))
        })
    }
    acts.appendChild(send)
    acts.appendChild(no)
    box.appendChild(acts)

    document.body.appendChild(box)
    var r = node.getBoundingClientRect()
    box.style.top = (window.scrollY + r.bottom + 6) + 'px'
    box.style.left = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8,
      window.scrollX + r.left)) + 'px'
    ta.focus()
    ta.setSelectionRange(ta.value.length, ta.value.length)
  }

  function openRec (node) {
    shut()
    var ids = ORIGIN.get(node)
    box = el('div', 'se-box')
    var fields = ids.map(function (i) {
      var e = S.map.e[i]
      var before = recNow(i)
      var mine = S.pend.filter(function (p) {
        return p.kind === 'rec' && p.rec === e[0] && p.path === e[1] && p.uid === S.me.uid
      })[0]
      var other = S.pend.filter(function (p) {
        return p.kind === 'rec' && p.rec === e[0] && p.path === e[1] && p.uid !== S.me.uid
      })[0]
      box.appendChild(el('div', 'se-where', e[3]
        + (mine ? ' · 你的待审' : other ? ' · ' + other.by + ' 待审' : '')
        + (S.recNow[e[0]] && before !== e[2] ? ' · 已有修改通过，页面尚未更新' : '')))
      var mode = PROSE_REC.test(e[1]) ? 'recPara' : 'cell'
      var ta = el('textarea')
      ta.value = toEdit(mine ? mine.after : before, true)
      if (!before) ta.placeholder = '本站尚未撰写这一格；填写后将替代页面上显示的官方描述'
      ta.rows = Math.min(12, ta.value.split('\n').length + Math.ceil(ta.value.length / 60))
      box.appendChild(ta)
      var prev = el('div', 'se-prev')
      box.appendChild(prev)
      var notes = el('ul', 'se-notes')
      box.appendChild(notes)
      return { e: e, before: before, mode: mode, ta: ta, prev: prev, notes: notes }
    })

    var pal = el('div', 'se-pal')
    box.appendChild(pal)
    var last = fields[0].ta
    fields.forEach(function (f) { f.ta.addEventListener('focus', function () { last = f.ta }) })
    var palette = function () {
      pal.textContent = ''
      Object.keys(terms().tokens).sort().forEach(function (cls) {
        var b = el('button', cls, cls)
        b.type = 'button'
        b.onmousedown = function (ev) { ev.preventDefault() }
        b.onclick = function () { wrapSel(last, cls) }
        pal.appendChild(b)
      })
    }

    var acts = el('div', 'se-acts')
    var send = el('button', 'op', '提交')
    var no = el('button', 'op', '取消')
    send.type = no.type = 'button'
    no.onclick = shut

    var redraw = function () {
      var T = terms()
      var errs = 0
      var dirty = 0
      fields.forEach(function (f) {
        var raw = fromEdit(f.ta.value, f.mode)
        f.prev.innerHTML = show(raw) || '（空）'
        f.notes.textContent = ''
        var r = window.starsideShared.lint(raw, { cols: 0, head: false }, false,
          T.classes.concat(T.pageClasses[DOC] || []))
        r.errs.forEach(function (x) { f.notes.appendChild(el('li', null, x)) })
        errs += r.errs.length
        if (raw !== f.before) dirty++
      })
      send.textContent = !dirty ? '无改动' : errs ? '仍要提交（' + errs + ' 处问题）' : '提交'
      send.disabled = !dirty
    }
    var tick = 0
    fields.forEach(function (f) {
      f.ta.oninput = function () { clearTimeout(tick); tick = setTimeout(redraw, 150) }
    })
    palette()
    redraw()
    wantTerms().then(function () { palette(); redraw() }, function () {})
    send.onclick = function () {
      var todo = fields.filter(function (f) { return fromEdit(f.ta.value, f.mode) !== f.before })
      if (!todo.length) { shut(); return }
      send.disabled = true
      var sent = 0
      todo.reduce(function (chain, f) {
        return chain.then(function () {
          return call('chg', { doc: DOC, rec: f.e[0], path: f.e[1], label: f.e[3],
                               before: f.before, after: fromEdit(f.ta.value, f.mode) })
            .then(function () { sent++ })
        })
      }, Promise.resolve())
        .then(function () { return reload() })
        .then(function () { shut(); shade() }, function (e) {
          send.disabled = false
          var n = fields[0].notes
          n.textContent = ''
          n.appendChild(el('li', null, (sent ? '已提交 ' + sent + ' 格；' : '')
            + (e.message === 'stale'
              ? '这一格已被他人修改，请刷新页面后重新提交'
              : '提交失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message))))
        })
    }
    acts.appendChild(send)
    acts.appendChild(no)
    box.appendChild(acts)

    document.body.appendChild(box)
    var r = node.getBoundingClientRect()
    box.style.top = (window.scrollY + r.bottom + 6) + 'px'
    box.style.left = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8,
      window.scrollX + r.left)) + 'px'
    fields[0].ta.focus()
    fields[0].ta.setSelectionRange(fields[0].ta.value.length, fields[0].ta.value.length)
  }

  function wrapSel (ta, cls) {
    var a = ta.selectionStart
    var b = ta.selectionEnd
    if (a === b) return
    var sel = ta.value.slice(a, b)
    var one = /^\{([\w-]+)\|([\s\S]*)\}$/.exec(sel)
    var put = one ? one[2] : '{' + cls + '|' + sel + '}'
    ta.value = ta.value.slice(0, a) + put + ta.value.slice(b)
    ta.setSelectionRange(a, a + put.length)
    ta.focus()
    ta.dispatchEvent(new Event('input'))
  }

  function reload () {
    return sidecar().then(function () {
      return call('pend', { doc: DOC, md: 1, hash: PAGE_HASH, recs: S.map ? S.map.recs : undefined })
    }).then(function (r) {
      S.md = r.md || ''
      S.hash = r.hash || ''
      S.lines = S.md.split('\n')
      S.pend = r.pend.map(function (p) { p.ok = Number(p.ok); return p })
      S.done = (r.done || []).map(function (p) { p.ok = Number(p.ok); return p })
      S.recNow = {}
      Object.keys(r.recs || {}).forEach(function (id) {
        S.recNow[id] = { flat: JSON.parse(r.recs[id].json), by: r.recs[id].by }
      })
      invalidate()
      if (S.desk) S.desk.textContent = S.pend.length ? '编辑台 ' + S.pend.length : '编辑台'
    })
  }

  function toggle (chip) {
    if (S.loading) return Promise.resolve()
    if (S.on) {
      S.on = false
      shut()
      mark(false)
      shade()
      chip.textContent = '编辑'
      chip.removeAttribute('aria-current')
      return Promise.resolve()
    }
    S.loading = true
    chip.textContent = '载入中…'
    var rest = (window.starsideEngine && window.starsideEngine.active)
      ? window.starsideEngine.hydrateAll()
      : null
    return Promise.all([needShared().then(reload), rest]).then(function () {
      S.loading = false
      decode()
      S.on = true
      mark(true)
      shade()
      chip.textContent = '退出编辑'
      chip.setAttribute('aria-current', 'true')
      // 两个分支分开调：合写成 (requestIdleCallback || setTimeout)(fn, 1) 时，
      // 1 在 Chrome 里不是 IdleRequestOptions，当场抛 TypeError。
      if (window.requestIdleCallback) requestIdleCallback(wantTerms)
      else setTimeout(wantTerms, 1)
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
    if (S.me.lv >= 2) {
      var keep = el('button', 'op', '保存')
      keep.type = 'button'
      keep.onclick = function () {
        var now = buildRead()
        if (now === null) { msg.textContent = '配装工具尚未载入完成，请稍后再保存。'; return }
        var savingPane = pane
        keep.disabled = true
        call('bsave', { id: DOC, md: now, baseHash: S.buildHash || undefined }).then(function (r) {
          if (pane !== savingPane) return
          keep.disabled = false
          S.buildBase = now
          if (r && r.hash) S.buildHash = r.hash
          msg.textContent = buildRead() === now
            ? '已保存，下次站点更新时上线。'
            : '已保存提交时的内容；后续修改尚未保存。'
        }, function (e) {
          if (pane !== savingPane) return
          keep.disabled = false
          msg.textContent = '保存失败：' + window.starsideShared.say(e)
        })
      }
      bar.appendChild(keep)
    } else {
      msg.textContent = '只读：保存需要审核员级别。'
    }
    var off = el('button', 'toggle', '关闭')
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
        var base = await window.starsideShared.mountForm(fr.contentWindow, md, S.me.lv >= 2)
        if (pane === currentPane) S.buildBase = base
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
    if (!me.lv) return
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

    document.addEventListener('click', function (ev) {
      if (!S.on) return
      if (box && box.contains(ev.target)) return
      var cell = ev.target.closest('.se-cell')
      if (!cell) { shut(); return }
      ev.preventDefault()
      open(cell)
    })
    document.addEventListener('keydown', function (ev) {
      if (ev.isComposing || ev.keyCode === 229) return
      if (ev.key !== 'Escape') return
      // 配装页开着遮罩时 Escape 关它（脏了会先问一声），资料页关那个小框。
      // 焦点落在 iframe 里时按键不冒泡到这一层，所以栏上另有一枚「关闭」。
      if (pane) buildShut(chip)
      else shut()
    })
  }

  call('me').then(boot, function () { })
})()
