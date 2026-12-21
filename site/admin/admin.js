// 在线编辑台。资料源稿在库里改、在库里审，落盘、构建与部署仍在本机（tools/sync.py）。
//
// 身份认证 v2 是裸 HTTP 接口，**不引 @cloudbase/js-sdk**：auth-only 入口 65 KB gzip，
// 比整站首屏（46 KB）还大，而这里要的只有 signin 与 refresh 两个 POST。
;(function () {
  'use strict'

  function SH () { return (typeof window !== 'undefined' && window.starsideShared) || require('./shared.js') }
  function tok (v) { return SH().tok(v) }
  function say (e) { return SH().say(e) }
  function auth (path, body) { return SH().auth(path, body) }
  function refresh () { return SH().refresh() }
  function call (a, body, retry) { return SH().call(a, body, retry) }
  function tokenExpired (t) { return SH().tokenExpired(t) }
  function lint (text, at, g6, ok, checkMech) { return SH().lint(text, at, g6, ok, checkMech) }

  var dlgMod = null
  function askConfirm (opts) {
    return (dlgMod || (dlgMod = import('../assets/dialog.js'))).then(function (d) { return d.confirm(opts) })
  }
  function confirmLeave () {
    return askConfirm({
      title: '未保存的修改',
      message: '当前配装尚未保存，离开后修改将丢失。',
      okText: '放弃修改',
      cancelText: '继续编辑',
      destructive: true
    })
  }
  function slotOf (md) { return SH().slotOf(md) }
  function formSrc (kind) { return SH().formSrc(kind) }
  function readForm (w) { return SH().readForm(w) }
  function mountForm (w, md, reviewer, onSkip) { return SH().mountForm(w, md, reviewer, onSkip) }
  function wantTerms () { return SH().wantTerms('../').catch(function () { return null }) }

  var EMARK_MAX_JOBS = 49
  var EMARK_MAX_OPS = 100
  var BUILD_BATCH_MAX = 30
  var $ = function (id) { return document.getElementById(id) }
  var LV = { 1: '编辑', 2: '审核员', 3: '管理员', 4: '超级管理员', 5: '本机' }
  var S = { me: null, docs: [], edits: [], subs: [], more: false, subsCursor: null, subsMore: false, histLoaded: false, histMore: false, histCursor: null }

  function D () { return window.starsideDialect }

  function h (tag, a) {
    var n = document.createElement(tag)
    a = a || {}
    Object.keys(a).forEach(function (k) {
      var v = a[k]
      if (v == null || v === false) return
      if (k === 'class') n.className = v
      else if (k === 'text') n.textContent = v
      else if (k === 'html') n.innerHTML = v
      else if (k === 'style') n.style.cssText = v
      else if (k.slice(0, 2) === 'on') n[k] = v
      else n.setAttribute(k, v === true ? '' : v)
    })
    for (var i = 2; i < arguments.length; i++) put(n, arguments[i])
    return n
  }
  function put (n, kid) {
    if (kid == null || kid === false) return
    if (Array.isArray(kid)) return kid.forEach(function (k) { put(n, k) })
    n.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid)
  }
  function btn (text, cls, extra) {
    var a = { type: 'button', class: 'x-btn' + (cls ? ' ' + cls : '') }
    Object.keys(extra || {}).forEach(function (k) { a[k] = extra[k] })
    return h('button', a, text)
  }
  function cut () { return h('span', { class: 'x-cut', 'aria-hidden': 'true' }) }
  function kbd (k) { return h('kbd', { text: k }) }
  function num (v, hot) { return h('span', { class: 'x-n' + (hot && v ? ' hot' : ''), text: String(v) }) }

  function tip (node, msg, bad) {
    var p = node.querySelector('.x-tip')
    if (!p) { p = h('p', { class: 'x-tip' }); node.appendChild(p) }
    p.setAttribute('role', 'status')
    p.setAttribute('aria-live', 'polite')
    p.textContent = msg
    p.classList.toggle('bad', !!bad)
  }

  var PAGES = window.starsidePages || []
  var BY_ID = {}
  PAGES.forEach(function (r) {
    BY_ID[r[0]] = { id: r[0], title: r[1], url: r[2], group: r[3], up: r[4], at: r[5] }
  })

  function pageOf (id) {
    return BY_ID[id] || { id: id, title: id, url: '', group: '其他', up: '', at: '' }
  }

  function trail (id) {
    var p = pageOf(id)
    return [p.group].concat(p.up ? [pageOf(p.up).title] : []).concat([p.title]).join(' › ')
  }

  function changed (a, b) {
    var n = Math.min(a.length, b.length)
    var p = 0
    while (p < n && a.charAt(p) === b.charAt(p)) p++
    var s = 0
    while (s < n - p && a.charAt(a.length - 1 - s) === b.charAt(b.length - 1 - s)) s++
    return [p, s]
  }

  function highlight (box, from, to) {
    if (from >= to) return
    var walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    var at = 0
    var hits = []
    for (var t = walk.nextNode(); t; t = walk.nextNode()) {
      var a = Math.max(from, at)
      var z = Math.min(to, at + t.data.length)
      if (a < z) hits.push([t, a - at, z - at])
      at += t.data.length
    }
    hits.forEach(function (x) {
      if (x[2] < x[0].data.length) x[0].splitText(x[2])
      var mid = x[1] ? x[0].splitText(x[1]) : x[0]
      var m = document.createElement('mark')
      mid.parentNode.insertBefore(m, mid)
      m.appendChild(mid)
    })
  }

  function unescHtml (s) {
    return String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<').replace(/&amp;/g, '&')
  }
  function resolveDiffImg (raw, doc) {
    var safe = D().safeUrl(unescHtml(raw))
    if (!safe || /^[a-z][a-z0-9+.-]*:/i.test(safe)) return ''
    var parts
    if (safe.charAt(0) === '/') {
      parts = []
      safe = safe.slice(1)
    } else {
      var pageUrl = doc ? pageOf(doc).url : ''
      parts = pageUrl ? pageUrl.split('/').slice(0, -1) : []
    }
    safe.split('/').forEach(function (seg) {
      if (!seg || seg === '.') return
      if (seg === '..') { if (parts.length) parts.pop() }
      else parts.push(seg)
    })
    return parts.length ? '../' + parts.join('/') : ''
  }
  var IMG = /!\[[^\]]*\]\(([^)]*)\)/g
  function paintCell (t, doc) {
    return D().paint(String(t || ''))
      .replace(IMG, function (all, u) {
        var src = resolveDiffImg(u, doc)
        if (!src) return all
        return '<img class="se-diff-img" src="' + D().esc(src)
          + '" alt="" width="18" height="18" loading="lazy" style="width:18px;height:18px;vertical-align:-3px;margin-right:3px;object-fit:contain;border-radius:2px">'
      })
      .replace(/\\\\|\r?\n/g, '<span class="br"></span>')
  }
  function plain (t) {
    return D().paint(String(t || '').replace(IMG, '').replace(/\\\\|\r?\n/g, ' '))
      .replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ').trim()
  }

  function opOf (e) { return e && e.op ? String(e.op) : 'replace' }
  function parseCells (line) {
    var s = String(line || '').trim()
    if (!s || s.charAt(0) !== '|' || s.indexOf('\n') >= 0) return null
    var sp = D().cellSpans(s)
    return sp ? sp.map(function (p) { return s.slice(p[0], p[1]) }) : null
  }
  function isEditStale (e, md) {
    if (!e || e.kind === 'rec' || !md) return Boolean(e && e.stale)
    return !D().locateDocEdit(md, e)
  }
  function tableHeadOf (md, e, colCount) {
    if (e && e.ctx && Array.isArray(e.ctx.head) && (!colCount || e.ctx.head.length === colCount)) {
      return e.ctx.head
    }
    if (!md) return null
    var lines = String(md).split('\n')
    var hit = D().locateDocEdit(lines, e)
    var idx = hit ? hit.line : Number(e && e.blk)
    if (!Number.isInteger(idx) || idx < 0 || idx >= lines.length) return null
    var row = idx
    while (row > 0 && lines[row].trim().charAt(0) === '|' && !D().isTableRule(lines[row])) row--
    if (row < 1 || !D().isTableRule(lines[row])) return null
    var head = parseCells(lines[row - 1])
    if (!head || (colCount && head.length !== colCount)) return null
    return head
  }
  function opBadge (e) {
    var op = opOf(e)
    if (op === 'insert_after') {
      return h('span', { class: 'x-op add', text: parseCells(e.after || e.before) ? '新增行' : '新增块' })
    }
    if (op === 'delete') {
      return h('span', { class: 'x-op del', text: parseCells(e.before) ? '删除行' : '删除块' })
    }
    if (op === 'reorder') {
      return h('span', { class: 'x-op ro', text: '调整排序 / 条目' })
    }
    return null
  }

  function parseReorderItems (text) {
    var lines = String(text || '').replace(/\r\n/g, '\n').split('\n').map(function (l) { return l.trim() }).filter(Boolean)
    if (!lines.length) return []
    if (lines.every(function (l) { return l.indexOf('卡片：') === 0 })) {
      var cards = []
      lines.forEach(function (l) {
        l.slice(3).split('、').forEach(function (slug) {
          slug = slug.trim()
          if (!slug) return
          var page = BY_ID['docs/' + slug] || BY_ID['keys/' + slug]
          cards.push({ key: slug, label: page ? page.title : slug })
        })
      })
      return cards
    }
    return lines.map(function (l) {
      var m = /^(\S+(?: \S+)*?)  (.+)$/.exec(l)
      return m ? { key: m[1], label: m[2].trim() } : { key: l, label: l }
    })
  }

  function reorderDiff (before, after) {
    var bList = parseReorderItems(before)
    var aList = parseReorderItems(after)
    var oldPos = {}
    bList.forEach(function (it, idx) {
      if (oldPos[it.key] === undefined) oldPos[it.key] = idx + 1
    })
    var seenNew = {}
    var rows = []
    var added = 0
    var removed = 0
    var moved = 0
    aList.forEach(function (it, idx) {
      var to = idx + 1
      seenNew[it.key] = 1
      if (oldPos[it.key] !== undefined) {
        var from = oldPos[it.key]
        var delta = from - to
        if (delta !== 0) moved++
        rows.push({ kind: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same', key: it.key, label: it.label, from: from, to: to, delta: delta })
      } else {
        added++
        rows.push({ kind: 'added', key: it.key, label: it.label, from: 0, to: to, delta: 0 })
      }
    })
    bList.forEach(function (it, idx) {
      if (!seenNew[it.key]) {
        removed++
        rows.push({ kind: 'removed', key: it.key, label: it.label, from: idx + 1, to: 0, delta: 0 })
      }
    })
    return { rows: rows, totalBefore: bList.length, totalAfter: aList.length, added: added, removed: removed, moved: moved }
  }

  function reorderView (e) {
    var diff = reorderDiff(e.before, e.after)
    var compact = diff.rows.length > 16
    var shown = compact ? diff.rows.filter(function (r) { return r.kind !== 'same' }) : diff.rows
    var hiddenSame = diff.rows.length - shown.length
    var bodyRows = shown.map(function (r) {
      var tag = r.kind === 'added' ? h('span', { class: 'rk-tag add', text: '新增入榜' })
        : r.kind === 'removed' ? h('span', { class: 'rk-tag del', text: '移出清单' })
        : r.kind === 'up' ? h('span', { class: 'rk-tag up', text: '↑' + r.delta })
        : r.kind === 'down' ? h('span', { class: 'rk-tag down', text: '↓' + (-r.delta) })
        : h('span', { class: 'rk-tag same', text: '不变' })
      var pos = r.kind === 'added' ? '— → #' + r.to
        : r.kind === 'removed' ? '#' + r.from + ' → —'
        : '#' + r.from + ' → #' + r.to
      return h('tr', { class: 'rk-' + r.kind },
        h('td', { class: 'rk-pos' }, pos),
        h('td', { class: 'rk-chg' }, tag),
        h('td', { class: 'rk-name' }, r.kind === 'removed' ? h('s', { text: r.label }) : r.label))
    })
    if (hiddenSame > 0) {
      bodyRows.push(h('tr', { class: 'rk-same' },
        h('td', { colspan: '3', class: 'x-dim', text: '另有 ' + hiddenSame + ' 项名次未变（共 ' + diff.totalBefore + ' → ' + diff.totalAfter + ' 项）' })))
    }
    return h('div', { class: 'x-row x-rank' }, h('table', null,
      h('thead', null, h('tr', null,
        h('th', { text: '名次' }),
        h('th', { text: '变动' }),
        h('th', { text: '条目' }))),
      h('tbody', null, bodyRows)))
  }

  function pair (e, tagA, tagB) {
    var was = h('span', { html: paintCell(e.before, e.doc) })
    var now = h('span', { html: paintCell(e.after, e.doc) })
    var ps = changed(was.textContent, now.textContent)
    if (ps[0] || ps[1]) {
      highlight(was, ps[0], was.textContent.length - ps[1])
      highlight(now, ps[0], now.textContent.length - ps[1])
    }
    return [h(tagA || 'div', { class: 'del' }, was), h(tagB || 'div', { class: 'add' }, now)]
  }
  function oneView (e) {
    var op = opOf(e)
    if (op === 'reorder') return reorderView(e)
    if (op === 'insert_after') {
      return h('div', { class: 'x-diff' },
        e.before ? h('div', { class: 'ctx' }, h('span', { html: '锚点：' + paintCell(e.before, e.doc) })) : null,
        h('div', { class: 'add' }, h('span', { html: paintCell(e.after, e.doc) })))
    }
    if (op === 'delete') {
      return h('div', { class: 'x-diff' },
        h('div', { class: 'del' }, h('s', { html: paintCell(e.before, e.doc) })))
    }
    return h('div', { class: 'x-diff' }, pair(e))
  }

  function spot (e) {
    if (e.kind === 'rec') return e.label || e.rec + ' · ' + e.path
    return '第 ' + (Number(e.blk) + 1) + ' 行'
      + (Number(e.cell) < 0 ? '' : '第 ' + (Number(e.cell) + 1) + ' 格')
  }
  function whereOf (e) {
    if (e.kind === 'rec') {
      var parts = String(e.label || '').split(' · ')
      return parts.length > 1 ? { id: [parts[0]], col: parts.slice(1).join(' · ') } : { id: [spot(e)], col: '' }
    }
    var c = Number(e.cell)
    if (e.ctx && c >= 0 && e.ctx.head[c] !== undefined) {
      return { id: e.ctx.id.map(plain), col: plain(e.ctx.head[c]) }
    }
    if (e.anchor && (e.anchor.sect || (e.anchor.rowId && e.anchor.rowId.length))) {
      var aid = []
      if (e.anchor.sect) aid.push(plain(e.anchor.sect))
      if (e.anchor.rowId) e.anchor.rowId.forEach(function (x) { if (plain(x)) aid.push(plain(x)) })
      if (aid.length) return { id: aid, col: opOf(e) !== 'replace' ? spot(e) : '' }
    }
    return { id: [spot(e)], col: '' }
  }
  function whereView (e) {
    var w = whereOf(e)
    return h('div', { class: 'x-where' },
      opBadge(e),
      w.id.length > 1 ? h('span', { class: 'x-mute', text: w.id.slice(0, -1).join(' › ') }) : null,
      h('b', { text: w.id[w.id.length - 1] }),
      w.col ? h('span', { class: 'col', text: w.col }) : null)
  }
  var whereMemo = new WeakMap()
  function whereText (e) {
    if (whereMemo.has(e)) return whereMemo.get(e)
    var w = whereOf(e)
    var text = w.id.join(' › ') + (w.col ? ' · ' + w.col : '')
    whereMemo.set(e, text)
    return text
  }
  function rowView (e, md) {
    var op = opOf(e)
    if (op === 'reorder') return reorderView(e)
    if (op === 'insert_after') {
      var aCells = parseCells(e.after)
      if (!aCells) return oneView(e)
      var bCells = parseCells(e.before)
      var head = tableHeadOf(md, e, aCells.length)
      return h('div', { class: 'x-row x-row-add' }, h('table', null,
        head ? h('thead', null, h('tr', null, head.map(function (t) { return h('th', { text: plain(t) }) }))) : null,
        h('tbody', null,
          bCells && bCells.length === aCells.length
            ? h('tr', { class: 'ctx-row' }, bCells.map(function (t) { return h('td', { class: 'x-mute', html: paintCell(t, e.doc) }) }))
            : null,
          h('tr', { class: 'add-row' }, aCells.map(function (t, i) {
            return h('td', { class: i === 0 ? 'id' : null, html: paintCell(t, e.doc) })
          })))))
    }
    if (op === 'delete') {
      var dCells = parseCells(e.before)
      if (!dCells) return oneView(e)
      var dHead = tableHeadOf(md, e, dCells.length)
      return h('div', { class: 'x-row x-row-del' }, h('table', null,
        dHead ? h('thead', null, h('tr', null, dHead.map(function (t) { return h('th', { text: plain(t) }) }))) : null,
        h('tbody', null, h('tr', { class: 'del-row' }, dCells.map(function (t, i) {
          return h('td', { class: i === 0 ? 'id' : null }, t ? h('s', { html: paintCell(t, e.doc) }) : null)
        })))))
    }
    var c = Number(e.cell)
    var ctx = e.ctx
    if (e.kind === 'rec' || !ctx || c < 0 || ctx.cells[c] === undefined) return oneView(e)
    var ab = pair(e, 's', 'ins')
    var merged = ctx.id.length > 1
    return h('div', { class: 'x-row' }, h('table', null,
      h('thead', null, h('tr', null, ctx.head.map(function (t, i) {
        return h('th', { class: i === c ? 'hit' : null, text: plain(t) })
      }))),
      h('tbody', null, h('tr', null, ctx.cells.map(function (t, i) {
        if (i === c) return h('td', { class: 'hit' }, ab)
        if (i === 0 && merged && !String(t).trim()) return h('td', { class: 'id x-mute', text: plain(ctx.id[0]) })
        return h('td', { class: i < ctx.id.length ? 'id' : null, html: paintCell(t, e.doc) })
      })))))
  }

  function when (t) {
    return t ? new Date(Date.parse(t) + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : ''
  }
  function waited (t) {
    var hr = Math.floor((Date.now() - Date.parse(t)) / 36e5)
    return !t ? '' : hr < 1 ? '不足 1 小时' : hr + ' 小时'
  }
  function dayOf (t) {
    var d = when(t)
    return d ? Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8, 10)) + ' 日' : ''
  }

  function B () { return window.starsideSource }
  var MIXED = '多职业'
  var EMPTY_META = { name: '', by: '', cls: '', branch: '', scene: '', tier: '', tag: '', cores: [], set: 0, miss: [], note: 0 }
  var BODY_CACHE = {}
  var bodyInflight = {}

  function bodyKey (b) { return b.doc ? 'doc:' + b.id : b.sub ? 'sub:' + b.sub._id : '' }
  function cachedBody (b) {
    var k = bodyKey(b)
    return k && BODY_CACHE[k] ? BODY_CACHE[k] : null
  }
  function mdOf (b) {
    var c = cachedBody(b)
    return c ? c.md : (b.md || '')
  }
  function hasBody (b) {
    if (cachedBody(b)) return true
    if (b.doc) return Object.prototype.hasOwnProperty.call(b.doc, 'md')
    return !!(b.sub && Object.prototype.hasOwnProperty.call(b.sub, 'md'))
  }
  function metaOf (b) {
    var c = cachedBody(b)
    if (c) return B().summary(c.md)
    if (b.meta) return b.meta
    if (b.md) return B().summary(b.md)
    return EMPTY_META
  }
  function kindOf (b) {
    if (hasBody(b)) return slotOf(mdOf(b))
    return metaOf(b).set ? 'set' : 'one'
  }
  function loadBody (b) {
    var k = bodyKey(b)
    if (!k) return Promise.resolve({ md: b.md || '', hash: '' })
    if (BODY_CACHE[k]) return Promise.resolve(BODY_CACHE[k])
    if (hasBody(b)) return Promise.resolve({ md: b.md || '', hash: (b.doc && b.doc.hash) || (b.sub && b.sub.hash) || '' })
    if (bodyInflight[k]) return bodyInflight[k]
    var req = b.doc ? { kind: 'doc', id: b.id } : { kind: 'sub', id: b.sub._id }
    bodyInflight[k] = call('body', req).then(function (r) {
      var val = { md: r.md || '', hash: r.hash || '' }
      BODY_CACHE[k] = val
      delete bodyInflight[k]
      return val
    }, function (e) {
      delete bodyInflight[k]
      throw e
    })
    return bodyInflight[k]
  }

  function dirtyOf (d) { return !!(d && d.landed && d.hash !== d.landed) }

  function bodyOf (d) {
    return Object.prototype.hasOwnProperty.call(d, 'md') ? (d.md || '') : ''
  }
  function docMetaOf (d) {
    if (d && d.meta) return d.meta
    if (d && Object.prototype.hasOwnProperty.call(d, 'md')) return B().summary(d.md || '')
    return null
  }
  function subMetaOf (s) {
    if (s && s.meta) return s.meta
    if (s && s.md) return B().summary(s.md)
    return null
  }

  function builds (docs, subs) {
    docs = docs || S.docs
    subs = subs || S.subs
    var live = {}
    docs.forEach(function (d) {
      if (d._id.indexOf('builds/') === 0) live[d._id] = d
    })
    var going = {}
    subs.forEach(function (s) {
      if (s.drop && Number(s.ok) !== -1 && s.season && s.slug) {
        var k = B().id(s.season, s.slug)
        going[k] = Math.max(going[k] || 0, Number(s.ok))
      }
    })
    var last = {}
    subs.forEach(function (s) {
      if (s.drop || Number(s.ok) !== 1 || !s.season || !s.slug) return
      var id = B().id(s.season, s.slug)
      if (!last[id] || (s.at || '') > (last[id].at || '')) last[id] = s
    })
    var seen = {}
    var out = []
    subs.forEach(function (s) {
      var ok = Number(s.ok)
      var id = s.season && s.slug ? B().id(s.season, s.slug) : ''
      if (s.drop) {
        if (ok === -1) return
        out.push({ sub: s, id: id, md: s.md || '', meta: subMetaOf(s), at: s.at,
          state: ok === 0 ? 'wait' : 'dropping' })
        return
      }
      if (ok === 1 && id && last[id] !== s) return
      var d = ok === 1 && id ? live[id] : null
      if (d) seen[id] = 1
      if (id in going && (going[id] === 1 || ok === 1)) return
      out.push({ sub: s, id: ok === 1 ? id : '', doc: d,
        md: d ? bodyOf(d) : (s.md || ''),
        meta: d ? docMetaOf(d) : subMetaOf(s),
        at: d && d.at > (s.at || '') ? d.at : s.at,
        dirty: dirtyOf(d),
        state: ok === 0 ? 'wait' : ok === -1 ? 'no' : d ? 'live' : 'pass' })
    })
    Object.keys(live).forEach(function (id) {
      if (!seen[id] && !(id in going)) {
        out.push({ sub: null, id: id, doc: live[id], md: bodyOf(live[id]), meta: docMetaOf(live[id]), at: live[id].at,
          dirty: dirtyOf(live[id]), state: 'live' })
      }
    })
    return out
  }

  var STAGES = [
    ['wait', '待审', '等待审核', '投稿与改动提交后尚未审核'],
    ['pass', '通过', '待上线', '已通过，下次站点更新时上线'],
    ['live', '完成', '已上线', '已在站上'],
    ['dropping', '待移除', '待下线', '已移至待下线，下次站点更新时下线；此前可随时撤销'],
    ['no', '驳回', '可撤回', '已驳回的投稿，可撤回；删除后不可恢复']
  ]
  var STATE = {}
  STAGES.forEach(function (s) { STATE[s[0]] = s[1] })
  function bucket (b) { return b.dirty ? 'pass' : b.state }

  function handOf (b) {
    return (b.dirty && b.doc ? b.doc.by : '') || (b.sub && b.sub.edBy) || ''
  }

  var VOCAB = Object.assign(
    { classes: [], scenes: [], tiers: [], sceneTags: {}, branch: {}, season: '' },
    window.starsideBuilds || {})

  function clsOf (b) { return metaOf(b).cls }
  function scenesOf (b) { return (metaOf(b).scene || '').split('、').filter(Boolean) }
  function byOf (b) { return (metaOf(b).by || '').split('|')[0].trim() }
  function idOf (b) { return b.sub ? b.sub._id : b.id }

  function nextWait (order, id, waiting) {
    var at = order.indexOf(id)
    var seq = order.slice(at + 1).concat(order.slice(0, Math.max(at, 0)))
    for (var i = 0; i < seq.length; i++) {
      if (seq[i] !== id && waiting.indexOf(seq[i]) >= 0) return seq[i]
    }
    return null
  }

  var V = { view: 'queue', status: 'wait', kind: 'all', scene: '', cls: '', q: '', hideAegis: false, sel: null,
            hok: 0, hdoc: '', hwho: '', hq: '', hsel: null, add: false }
  var PEND = {}
  var PEND_MD = {}
  var pendPicked = {}
  var buildPicked = {}
  var lastBuildPick = null
  var buildBatchBusy = false
  var buildBatchMsg = ''
  var pendingFocusChk = null
  var pendTip = ''

  function clearBuildSelection () {
    buildPicked = {}
    lastBuildPick = null
  }

  function allPendingEdits (extra) {
    var byId = {}
    var out = []
    var putOne = function (e) {
      if (!e || Number(e.ok) !== 0) return
      if (e._id && byId[e._id] !== undefined) {
        out[byId[e._id]] = e
        return
      }
      if (e._id) byId[e._id] = out.length
      out.push(e)
    }
    S.edits.forEach(putOne)
    Object.keys(PEND).forEach(function (doc) {
      ;(PEND[doc] || []).forEach(putOne)
    })
    ;(extra || []).forEach(putOne)
    return out
  }

  function crossRecConflicts (edits) {
    var src = edits || allPendingEdits()
    var byKey = {}
    src.forEach(function (e) {
      if (!e || Number(e.ok) !== 0 || e.kind !== 'rec' || !e.rec || !e.path) return
      var k = e.rec + '|' + e.path
      if (!byKey[k]) byKey[k] = []
      byKey[k].push(e)
    })
    var hits = {}
    var byDoc = {}
    Object.keys(byKey).forEach(function (k) {
      var list = byKey[k]
      var docs = {}
      list.forEach(function (e) { if (e.doc) docs[e.doc] = 1 })
      var docNames = Object.keys(docs)
      if (docNames.length < 2) return
      hits[k] = list
      docNames.forEach(function (d) {
        if (!byDoc[d]) byDoc[d] = { count: 0, keys: [] }
        byDoc[d].count++
        byDoc[d].keys.push(k)
      })
    })
    return { byKey: hits, byDoc: byDoc }
  }

  function pendPages () {
    var at = {}
    var out = []
    var cross = crossRecConflicts()
    S.edits.forEach(function (e) {
      if (e.ok !== 0) return
      if (!at[e.doc]) { at[e.doc] = { doc: e.doc, page: pageOf(e.doc), list: [] }; out.push(at[e.doc]) }
      at[e.doc].list.push(e)
    })
    out.forEach(function (p) {
      var judged = PEND[p.doc]
      p.groups = groupsOf(judged || p.list)
      p.cross = (cross.byDoc[p.doc] && cross.byDoc[p.doc].count) || 0
      p.bad = judged ? badOf(p.groups) : p.groups.filter(function (g) { return g.list.length > 1 }).length
      p.people = p.list.map(function (e) { return e.by || '?' }).filter(function (x, i, a) { return a.indexOf(x) === i })
      p.oldest = p.list.map(function (e) { return e.at || '' }).sort()[0]
    })
    return out.sort(function (a, b) { return a.oldest < b.oldest ? -1 : 1 })
  }
  function groupsOf (pend) {
    var groups = []
    var at = {}
    pend.forEach(function (e, idx) {
      var op = opOf(e)
      var k = e.kind === 'rec' ? e.rec + '|' + e.path
        : op === 'insert_after' ? (e._id ? String(e._id) : 'insert_after:' + idx)
        : op + ':' + e.blk + ':' + e.cell
      if (!at[k]) { at[k] = { key: k, list: [] }; groups.push(at[k]) }
      at[k].list.push(e)
    })
    return groups.sort(function (a, b) {
      var x = a.list[0]
      var y = b.list[0]
      if ((x.kind === 'rec') !== (y.kind === 'rec')) return x.kind === 'rec' ? 1 : -1
      if (x.kind === 'rec') return spot(x).localeCompare(spot(y))
      return (x.blk - y.blk) || String(x.at || '').localeCompare(String(y.at || ''))
    })
  }
  function dupKeyMap (list) {
    var src = list || builds()
    var byKey = {}
    src.forEach(function (b) {
      if (!b || b.state !== 'wait' || !b.sub || b.sub.drop || !b.sub.key) return
      var k = String(b.sub.key)
      if (!byKey[k]) byKey[k] = []
      byKey[k].push(b)
    })
    var out = {}
    Object.keys(byKey).forEach(function (k) {
      if (byKey[k].length < 2) return
      out[k] = byKey[k].slice().sort(function (a, b) {
        var xa = String(a.at || '')
        var xb = String(b.at || '')
        return xa === xb ? String(idOf(a)).localeCompare(String(idOf(b))) : (xa < xb ? -1 : 1)
      })
    })
    return out
  }
  function badOf (groups) {
    return groups.filter(function (g) {
      return g.list.length > 1 || g.list.some(function (e) { return e.stale })
    }).length
  }

  function ensurePinyin (cb) {
    if (typeof window === 'undefined' || window.starsidePy) return
    var boot = window.starsideBoot
    if (boot && typeof boot.ensurePinyin === 'function') boot.ensurePinyin(cb)
  }
  function textHit (text, q) {
    if (!q) return true
    var s = String(text || '')
    if (s.toLowerCase().indexOf(q) >= 0) return true
    if (/[a-z]/.test(q) && typeof window !== 'undefined' && window.starsidePy && typeof window.starsidePy.match === 'function') {
      return !!window.starsidePy.match(s, q)
    }
    return false
  }

  function findQ () { return V.q.trim().toLowerCase() }
  function inFind (b, q) {
    if (!q) return true
    var m = metaOf(b)
    return [m.name, m.by, b.id].concat(m.cores || []).some(function (x) { return textHit(x, q) })
  }

  function buildsIn (st, all) {
    var q = findQ()
    return (all || builds()).filter(function (b) {
      return bucket(b) === st && (!V.scene || scenesOf(b).indexOf(V.scene) >= 0)
        && (!V.cls || clsOf(b) === V.cls) && inFind(b, q)
        && (!V.hideAegis || st !== 'live' || !/^Aegis\b/i.test(byOf(b)))
    }).sort(function (a, b) {
      var x = a.at || ''
      var y = b.at || ''
      return (x === y ? 0 : x < y ? -1 : 1) * (st === 'wait' ? 1 : -1)
    })
  }
  function pagesIn (st, pages) {
    if (st !== 'wait') return []
    var q = findQ()
    return (pages || pendPages()).filter(function (p) {
      return !q || [p.page.title].concat(p.people).some(function (x) { return textHit(x, q) })
    })
  }
  function stageCount (st, all, pages) {
    return all.filter(function (b) { return bucket(b) === st }).length
      + (st === 'wait' ? pages.length : 0)
  }
  function queueIds () {
    var out = []
    if (V.kind !== 'page') buildsIn(V.status).forEach(function (b) { out.push('b:' + idOf(b)) })
    if (V.kind !== 'build') pagesIn(V.status).forEach(function (p) { out.push('p:' + p.doc) })
    return out
  }
  function lookup (sel) {
    if (!sel) return null
    var id = sel.slice(2)
    if (sel.charAt(0) === 'b') {
      var b = builds().filter(function (x) { return idOf(x) === id })[0]
      return b ? { b: b } : null
    }
    var p = pendPages().filter(function (x) { return x.doc === id })[0]
    return p ? { p: p } : null
  }

  function urlOf () {
    if (V.view !== 'queue' || !V.sel) return location.pathname
    return location.pathname + '?' + (V.sel.charAt(0) === 'b' ? 'b=' : 'p=') + encodeURIComponent(V.sel.slice(2))
  }
  function stateOf () { return { v: V.view, sel: V.sel, hsel: V.hsel } }
  function inbox () { return !!((V.view === 'queue' && V.sel) || (V.view === 'hist' && V.hsel)) }

  var calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches
  function morph (patch, how) {
    var was = inbox()
    var old = {}
    Object.keys(patch).forEach(function (k) { old[k] = V[k]; V[k] = patch[k] })
    var will = inbox()
    if (how) history[how](stateOf(), '', urlOf())
    Object.keys(old).forEach(function (k) { V[k] = old[k] })
    var go = function () {
      Object.keys(patch).forEach(function (k) { V[k] = patch[k] })
      render()
      if (inbox() && (patch.sel || patch.hsel)) $('detail').scrollTop = 0
    }
    if (was !== will && !calm && document.startViewTransition) document.startViewTransition(go)
    else go()
  }

  function mayLeave (sel) {
    if (!sel || sel.charAt(0) !== 'b' || !formDirty()) return Promise.resolve(true)
    var it = lookup(sel)
    if (!it || (hasBody(it.b) && mdOf(it.b) === formFed)) return Promise.resolve(true)
    return confirmLeave()
  }
  function open (sel) {
    void mayLeave(sel).then(function (ok) {
      if (!ok) return
      morph({ sel: sel }, history.state && history.state.sel ? 'replaceState' : 'pushState')
    })
  }
  function openHist (id) {
    morph({ hsel: id }, history.state && history.state.hsel ? 'replaceState' : 'pushState')
  }
  function toList (msg) {
    var go = function () {
      if (msg) pendTip = msg
      if (history.state && (history.state.sel || history.state.hsel)) return history.back()
      morph({ sel: null, hsel: null }, 'replaceState')
    }
    if (!msg && formDirty()) {
      void confirmLeave().then(function (ok) { if (ok) go() })
      return
    }
    go()
  }
  function tab (v) {
    var go = function () {
      if (v === 'eds') edsCache = null
      clearBuildSelection()
      morph({ view: v, sel: null, hsel: null }, 'replaceState')
    }
    if (formDirty()) {
      void confirmLeave().then(function (ok) { if (ok) go() })
      return
    }
    go()
  }

  function render () {
    Array.prototype.forEach.call(document.querySelectorAll('[data-view]'), function (n) {
      if (n.dataset.view === V.view) n.setAttribute('aria-current', 'true')
      else n.removeAttribute('aria-current')
    })
    var ib = inbox()
    $('views').hidden = ib
    $('ib').hidden = !ib
    if (V.view === 'eds') return edsView()
    if (V.view === 'hist') return ib ? histInbox() : histView()
    if (ib) return queueInbox()
    queueView()
  }

  /* 搜索框。打字会整块重画，输入框是新建的那一个，所以记下光标、重画之后放回去。
     **组字期间一律不重画**：oninput 在输入法逐个候选字上屏的过程中也会触发，
     而重画一次就把正在组字的那个输入框换掉，候选框当场消失、这个词打不完。
     compositionend 之后字已上屏，那时再过一遍。redraw 是这一框该重画的那一块：
     收件箱里只重画队列，不动右边的详情。 */
  var typing = null
  var searchImeEl = null
  var judgeRedrawPending = false
  function searchBox (key, holder, redraw) {
    if (searchImeEl && (!searchImeEl.isConnected || (searchImeEl.dataset && searchImeEl.dataset.searchKey === key))) {
      searchImeEl = null
    }
    var box = h('input', { class: 'x-in', type: 'search', placeholder: holder, 'aria-label': holder })
    box.value = V[key]
    box.dataset.searchKey = key
    var ime = false
    var onPy = function () {
      if (!V[key] || ime) return
      if (document.activeElement === box) typing = { key: key, at: box.selectionStart, end: box.selectionEnd }
      redraw()
    }
    var apply = function () {
      if (V[key] === box.value) return
      V[key] = box.value
      ensurePinyin(onPy)
      typing = { key: key, at: box.selectionStart, end: box.selectionEnd }
      redraw()
    }
    box.onfocus = function () { ensurePinyin(onPy) }
    box.oninput = function (ev) { if (!ime && !(ev && ev.isComposing)) apply() }
    box.addEventListener('compositionstart', function () { ime = true; searchImeEl = box })
    box.addEventListener('compositionend', function () {
      ime = false
      if (searchImeEl === box) searchImeEl = null
      if (V[key] !== box.value) {
        judgeRedrawPending = false
        apply()
      } else if (judgeRedrawPending) {
        judgeRedrawPending = false
        if (document.activeElement === box) typing = { key: key, at: box.selectionStart, end: box.selectionEnd }
        redraw()
      }
    })
    box.addEventListener('blur', function () {
      if (!ime) return
      ime = false
      if (searchImeEl === box) searchImeEl = null
      if (judgeRedrawPending) {
        judgeRedrawPending = false
        if (V.view === 'queue') { if (inbox()) drawQueue(); else render() }
      }
    })
    return box
  }
  function refocus (root) {
    if (!typing) return
    var box = root.querySelector('input[type="search"]')
    if (box) {
      box.focus()
      var len = String(box.value || '').length
      var at = typing.at != null ? Math.min(typing.at, len) : len
      var end = typing.end != null ? Math.min(typing.end, len) : at
      if (box.setSelectionRange) box.setSelectionRange(at, end)
    }
    typing = null
  }
  function flushJudgeRedraw () {
    if (V.view !== 'queue') return
    if (buildBatchBusy) { judgeRedrawPending = true; return }
    if (searchImeEl) {
      if (searchImeEl.isConnected) { judgeRedrawPending = true; return }
      searchImeEl = null
    }
    var host = inbox() ? $('queue') : $('views')
    var active = document.activeElement
    var isSearch = active && active.tagName === 'INPUT'
      && (active.type === 'search' || (active.getAttribute && active.getAttribute('type') === 'search'))
      && (!host || !host.contains || host.contains(active))
    if (isSearch) {
      typing = { key: (active.dataset && active.dataset.searchKey) || 'q', at: active.selectionStart, end: active.selectionEnd }
    }
    if (inbox()) drawQueue()
    else render()
  }

  function select (label, value, options, on) {
    var s = h('select', { class: 'x-in', 'aria-label': label })
    options.forEach(function (o) { s.appendChild(new Option(o[1], o[0], false, o[0] === value)) })
    s.onchange = function () { on(s.value) }
    return s
  }
  function kinds (small, b, p) {
    return h('div', { class: 'x-seg', role: 'group', 'aria-label': '类型' },
      [['all', '全部', b + p], ['build', '配装', b], ['page', '资料页', p]].map(function (k) {
        return h('button', { type: 'button', 'aria-pressed': V.kind === k[0] ? 'true' : 'false',
          onclick: function () { V.kind = k[0]; if (inbox()) drawQueue(); else render() } },
        k[1], small ? null : num(k[2]))
      }))
  }

  function flow (all, pages) {
    var out = []
    STAGES.forEach(function (s, i) {
      var c = stageCount(s[0], all, pages)
      out.push(h('button', { type: 'button', title: s[3],
        class: 'stage' + (s[0] === 'wait' && c ? ' hot' : '') + (c ? '' : ' zero'),
        'aria-pressed': V.status === s[0] ? 'true' : 'false',
        onclick: function () { V.status = s[0]; V.kind = 'all'; clearBuildSelection(); render() } },
      h('b', { text: String(c) }), h('span', { text: s[1] }), h('small', { text: s[2] })))
      if (i < 2) out.push(h('span', { class: 'arrow', 'aria-hidden': 'true', text: '→' }))
      if (i === 2) out.push(h('span', { class: 'gap', 'aria-hidden': 'true' }))
    })
    return h('nav', { class: 'flow', 'aria-label': '状态' }, out)
  }

  function flagsOf (b, dups) {
    var m = metaOf(b)
    var dupList = dups && b.state === 'wait' && b.sub && !b.sub.drop && b.sub.key ? dups[b.sub.key] : null
    return [
      dupList && dupList.length > 1 && h('span', { class: 'x-cross-pill', text: '同配置 ' + dupList.length + ' 份待审' }),
      b.sub && b.sub.drop && h('span', { class: 'x-flag warn', text: b.state === 'dropping' ? '待下线' : '移除申请' }),
      b.dirty && h('span', { class: 'x-flag', text: '线上已修改' }),
      m.set && h('span', { class: 'x-flag', text: '合集，' + m.set + ' 套' }),
      b.sub && b.sub.updates && h('span', { class: 'x-flag', text: '更新已上线配装' }),
      m.note && h('span', { class: 'x-flag', text: '含审核意见' })
    ].filter(Boolean)
  }
  function titleOf (b) { return metaOf(b).name || (b.id ? b.id.split('/').pop() : '未命名') }

  function runBuildBatch (op, items, label) {
    if (buildBatchBusy || !Array.isArray(items) || !items.length) {
      return Promise.resolve({ okCount: 0, failCount: 0, errors: [] })
    }
    buildBatchBusy = true
    var totalChunks = Math.ceil(items.length / BUILD_BATCH_MAX)
    buildBatchMsg = totalChunks > 1 ? '正在' + label + '（第 1/' + totalChunks + ' 批）…' : '正在' + label + '…'
    var liveTipHost = function () {
      var v = typeof document !== 'undefined' ? $('views') : null
      if (!v) return null
      return v.querySelector('.b-batch') || v.querySelector('.bar') || v
    }
    if (typeof document !== 'undefined' && $('views') && V.view === 'queue' && !inbox()) render()
    var okCount = 0
    var failCount = 0
    var errors = []
    var run = Promise.resolve()
    for (var off = 0, idx = 0; off < items.length; off += BUILD_BATCH_MAX, idx++) {
      ;(function (chunk, chunkIdx) {
        run = run.then(function () {
          buildBatchMsg = totalChunks > 1
            ? '正在' + label + '（第 ' + (chunkIdx + 1) + '/' + totalChunks + ' 批）…'
            : '正在' + label + '…'
          var host = liveTipHost()
          if (host) tip(host, buildBatchMsg)
          return call('sbatch', { op: op, items: chunk }).then(function (r) {
            var res = Array.isArray(r && r.results) ? r.results : []
            chunk.forEach(function (it, i) {
              var one = res[i]
              if (one && one.ok === 1) {
                okCount++
              } else {
                failCount++
                var rawErr = (one && one.error) || '未知错误'
                var msg = SH().MSG[rawErr] || rawErr
                if (errors.indexOf(msg) < 0) errors.push(msg)
              }
            })
          })
        })
      })(items.slice(off, off + BUILD_BATCH_MAX), idx)
    }
    var finishMsg = function (msg, bad) {
      var v = typeof document !== 'undefined' ? $('views') : null
      if (!v) return
      buildBatchBusy = false
      buildBatchMsg = ''
      judgeRedrawPending = false
      if (bad) {
        pendTip = ''
        render()
        tip(liveTipHost() || v, msg, 1)
      } else {
        pendTip = msg
        render()
      }
    }
    return run.then(function () {
      var msg = failCount
        ? label + '完成：成功 ' + okCount + ' 条，失败 ' + failCount + ' 条' + (errors.length ? '（' + errors.slice(0, 2).join('；') + '）' : '')
        : '已' + label + ' ' + okCount + ' 条'
      if (okCount === 0) {
        finishMsg(msg, true)
        return { okCount: okCount, failCount: failCount, errors: errors }
      }
      clearBuildSelection()
      return load().then(function () {
        finishMsg(msg, failCount > 0)
        return { okCount: okCount, failCount: failCount, errors: errors }
      }, function (e) {
        finishMsg(msg + '；刷新列表失败：' + say(e), true)
        return { okCount: okCount, failCount: failCount, errors: errors }
      })
    }, function (e) {
      var errText = say(e)
      var msg = okCount
        ? '已' + label + ' ' + okCount + ' 条，后续批次失败：' + errText
        : label + '失败：' + errText
      if (okCount === 0 || (e && e.message === 'forbidden')) {
        finishMsg(msg, true)
        return { okCount: okCount, failCount: items.length - okCount, errors: errors.concat([errText]) }
      }
      clearBuildSelection()
      return load().then(function () {
        finishMsg(msg, true)
        return { okCount: okCount, failCount: items.length - okCount, errors: errors.concat([errText]) }
      }, function (err) {
        finishMsg(msg + '；刷新失败：' + say(err), true)
        return { okCount: okCount, failCount: items.length - okCount, errors: errors.concat([errText]) }
      })
    }).finally(function () {
      var wasBusy = buildBatchBusy
      buildBatchBusy = false
      buildBatchMsg = ''
      if (wasBusy && typeof document !== 'undefined' && $('views') && V.view === 'queue' && !inbox()) render()
      if (judgeRedrawPending) {
        judgeRedrawPending = false
        flushJudgeRedraw()
      }
    })
  }

  function buildBatchActions (status, picked) {
    var out = []
    if (!picked.length) return out
    var runConfirm = function (opts, op, items, label) {
      return async function () {
        if (opts && !(await askConfirm(opts))) return
        void runBuildBatch(op, items, label)
      }
    }
    if (status === 'wait') {
      var normal = picked.filter(function (b) { return b.sub && !b.sub.drop })
      var deletable = picked.filter(function (b) { return b.sub })
      if (normal.length) {
        out.push(btn('批量驳回（' + normal.length + '）', 'sm', {
          onclick: runConfirm({
            title: '批量驳回投稿',
            message: '驳回所选 ' + normal.length + ' 条待审投稿？可在「驳回」中撤回。',
            okText: '批量驳回',
            cancelText: '取消'
          }, 'reject', normal.map(function (b) {
            return b.sub.hash ? { id: b.sub._id, baseHash: b.sub.hash } : { id: b.sub._id }
          }), '驳回')
        }))
      }
      if (deletable.length) {
        out.push(btn('批量删除（' + deletable.length + '）', 'danger sm', {
          onclick: runConfirm({
            title: '批量删除待审投稿',
            message: '永久删除所选 ' + deletable.length + ' 条待审投稿，不可恢复。',
            okText: '永久删除',
            cancelText: '取消',
            destructive: true
          }, 'sdrop', deletable.map(function (b) { return { id: b.sub._id } }), '删除')
        }))
      }
    } else if (status === 'pass') {
      var passSubs = picked.filter(function (b) { return b.state === 'pass' && b.sub })
      var dirtyLives = picked.filter(function (b) { return b.state === 'live' && b.dirty && b.doc })
      if (passSubs.length) {
        out.push(btn('退回待审（' + passSubs.length + '）', 'sm', {
          onclick: runConfirm(null, 'reopen', passSubs.map(function (b) {
            return b.sub.hash ? { id: b.sub._id, baseHash: b.sub.hash } : { id: b.sub._id }
          }), '退回待审')
        }))
      }
      if (dirtyLives.length) {
        out.push(btn('放弃未上线修改（' + dirtyLives.length + '）', 'danger sm', {
          onclick: runConfirm({
            title: '批量放弃未上线修改',
            message: '放弃所选 ' + dirtyLives.length + ' 套配装未上线的修改，还原为已上线版本？',
            okText: '放弃修改',
            cancelText: '取消',
            destructive: true
          }, 'bdiscard', dirtyLives.map(function (b) {
            return { id: b.id, baseHash: b.doc.hash, baseLanded: b.doc.landed }
          }), '放弃未上线修改')
        }))
      }
    } else if (status === 'live') {
      out.push(btn('移至待下线（' + picked.length + '）', 'danger sm', {
        onclick: runConfirm({
          title: '批量移至待下线',
          message: '将所选 ' + picked.length + ' 套配装移至待下线？将在下次站点更新时下线，此前可随时撤销。',
          okText: '移至待下线',
          cancelText: '取消',
          destructive: true
        }, 'bdrop', picked.map(function (b) { return { id: b.id } }), '移至待下线')
      }))
    } else if (status === 'dropping') {
      var drops = picked.filter(function (b) { return b.sub && b.sub.drop })
      if (drops.length) {
        out.push(btn('撤销下线（' + drops.length + '）', 'sm', {
          onclick: runConfirm({
            title: '批量撤销下线',
            message: '撤销所选 ' + drops.length + ' 套配装的下线标记？这些配装将继续保留在站上。',
            okText: '撤销下线',
            cancelText: '取消'
          }, 'undrop', drops.map(function (b) { return { id: b.sub._id } }), '撤销下线')
        }))
      }
    } else if (status === 'no') {
      var reopenNos = picked.filter(function (b) { return b.sub && !b.sub.drop })
      var delNos = picked.filter(function (b) { return b.sub })
      if (reopenNos.length) {
        out.push(btn('撤回驳回（' + reopenNos.length + '）', 'sm', {
          onclick: runConfirm(null, 'reopen', reopenNos.map(function (b) {
            return b.sub.hash ? { id: b.sub._id, baseHash: b.sub.hash } : { id: b.sub._id }
          }), '撤回驳回')
        }))
      }
      if (delNos.length) {
        out.push(btn('批量删除（' + delNos.length + '）', 'danger sm', {
          onclick: runConfirm({
            title: '批量删除驳回稿',
            message: '永久删除所选 ' + delNos.length + ' 条驳回稿，不可恢复。',
            okText: '永久删除',
            cancelText: '取消',
            destructive: true
          }, 'sdrop', delNos.map(function (b) { return { id: b.sub._id } }), '删除')
        }))
      }
    }
    return out
  }

  function queueView () {
    var box = $('views')
    box.textContent = ''
    var all = builds()
    var dups = dupKeyMap(all)
    var pages = pendPages()
    var allBs = buildsIn(V.status, all)
    var allPs = pagesIn(V.status, pages)
    var bs = V.kind === 'page' ? [] : allBs
    var ps = V.kind === 'build' ? [] : allPs
    var nb = allBs.length
    var np = allPs.length
    var canReview = !!(S.me && S.me.lv >= 2)
    var scenes = VOCAB.scenes.slice()
    var classes = VOCAB.classes.concat([MIXED])
    var bar = h('div', { class: 'bar' }, kinds(false, nb, np),
      select('场景', V.scene, [['', '全部场景']].concat(scenes.map(function (s) { return [s, s] })),
        function (v) { V.scene = v; render() }),
      select('职业', V.cls, [['', '全部职业']].concat(classes.map(function (s) { return [s, s] })),
        function (v) { V.cls = v; render() }),
      V.status === 'live' && V.kind !== 'page'
        ? h('button', { type: 'button', class: 'x-btn quiet', 'aria-pressed': V.hideAegis ? 'true' : 'false',
            onclick: function () { V.hideAegis = !V.hideAegis; render() } }, '隐藏 Aegis')
        : null,
      searchBox('q', '搜索名称、推荐人、核心或页面', render))
    var junk = all.filter(function (b) { return b.state === 'no' && !(b.sub && b.sub.drop) }).length
    if (V.status === 'no' && junk && S.me.lv >= 4) {
      var wipe = btn('清空全部驳回（' + junk + '）', 'quiet', { title: '删除后不可恢复' })
      wipe.onclick = async function () {
        if (!(await askConfirm({
          title: '清空驳回稿',
          message: '将永久删除全部 ' + junk + ' 条驳回稿，不可恢复。',
          okText: '全部删除',
          cancelText: '取消',
          destructive: true
        }))) return
        wipe.disabled = true
        call('sdrop', {}).then(load).then(function () { clearBuildSelection(); render(); tip(box.querySelector('.bar'), '已清空驳回稿') }, function (e) {
          wipe.disabled = false
          tip(box, '删除失败：' + say(e), 1)
        })
      }
      bar.appendChild(h('span', { class: 'end x-acts' }, cut(), wipe))
    }
    put(box, [flow(all, pages), bar])
    if (S.more && !S.subsMore) box.appendChild(h('p', { class: 'more', text: '已达单次读取上限，部分记录未列出。' }))

    if (bs.length) {
      var visibleIds = bs.map(function (b) { return idOf(b) })
      var pickedBs = canReview ? bs.filter(function (b) { return !!buildPicked[idOf(b)] }) : []
      box.appendChild(h('div', { class: 'sect' }, h('h2', { text: '配装' }), num(bs.length)))
      if (canReview && pickedBs.length) {
        var batchActs = buildBatchActions(V.status, pickedBs)
        var cancelBtn = btn('取消选择', 'quiet sm', {
          disabled: buildBatchBusy,
          onclick: function () { clearBuildSelection(); render() }
        })
        if (buildBatchBusy) {
          batchActs.forEach(function (n) { if (n && n.tagName === 'BUTTON') n.disabled = true })
        }
        box.appendChild(h('div', { class: 'x-batch b-batch on', 'aria-busy': buildBatchBusy ? 'true' : null },
          h('span', { class: 'x-batch-cnt' }, '已选 ', h('b', { text: String(pickedBs.length) }), ' / ' + bs.length + ' 项'),
          buildBatchMsg ? h('p', { class: 'x-tip', role: 'status', text: buildBatchMsg }) : null,
          h('div', { class: 'x-acts' }, cancelBtn, batchActs)))
      }
      var allChk = null
      if (canReview) {
        allChk = h('input', {
          type: 'checkbox',
          class: 'x-chk',
          disabled: buildBatchBusy,
          'data-bchk': 'all',
          'aria-label': '全选当前列表配装'
        })
        allChk.checked = pickedBs.length === bs.length
        allChk.indeterminate = pickedBs.length > 0 && pickedBs.length < bs.length
        allChk.onchange = function () {
          if (buildBatchBusy) return
          if (allChk.checked) {
            visibleIds.forEach(function (id) { buildPicked[id] = 1 })
          } else {
            visibleIds.forEach(function (id) { delete buildPicked[id] })
          }
          lastBuildPick = null
          pendingFocusChk = 'all'
          render()
        }
      }
      var headCols = ['名称', '职业', '分支', '场景', '强度', '推荐人',
        V.status === 'wait' ? '等待时长' : '更新日期'].map(function (t) { return h('span', { text: t }) })
      box.appendChild(h('div', { class: 'grid builds' + (canReview ? ' has-chk' : '') },
        h('div', { class: 'th' },
          canReview ? h('label', { class: 'chk-cell', title: '全选当前筛选结果' }, allChk) : null,
          headCols),
        bs.map(function (b, idx) {
          var m = metaOf(b)
          var slug = VOCAB.branch[m.branch]
          var miss = m.miss || []
          var who = handOf(b)
          var bid = idOf(b)
          var picked = canReview && !!buildPicked[bid]
          if (!canReview) {
            return h('button', { type: 'button', class: 'tr' + (slug ? ' br-' + slug : ''),
              title: who ? '最后由 ' + who + ' 修改' : null, onclick: function () { open('b:' + bid) } },
            h('span', { class: 'name' }, h('b', { text: titleOf(b) }), flagsOf(b, dups)),
            h('span', { text: m.cls || '未填写' }),
            h('span', { class: 'x-dim', text: m.branch }),
            h('span', { class: 'x-dim', text: m.scene || '未填写' }),
            h('span', { class: 'x-dim', text: m.tier }),
            h('span', { class: 'x-dim', text: byOf(b) || '未填写' }),
            h('span', { class: 'at', text: V.status === 'wait' ? waited(b.at) : when(b.at).slice(5, 10) }),
            miss.length ? h('span', { class: 'sub', text: '缺少：' + miss.join('、') }) : null)
          }
          var chk = h('input', {
            type: 'checkbox',
            class: 'x-chk',
            disabled: buildBatchBusy,
            'data-bchk': bid,
            'aria-label': '选择 ' + titleOf(b)
          })
          chk.checked = picked
          chk.onclick = function (ev) {
            ev.stopPropagation()
            if (buildBatchBusy) return
            var next = chk.checked
            if (ev.shiftKey && lastBuildPick !== null) {
              var from = visibleIds.indexOf(lastBuildPick)
              if (from >= 0) {
                var lo = Math.min(from, idx)
                var hi = Math.max(from, idx)
                for (var j = lo; j <= hi; j++) {
                  if (next) buildPicked[visibleIds[j]] = 1
                  else delete buildPicked[visibleIds[j]]
                }
              }
            }
            if (next) buildPicked[bid] = 1
            else delete buildPicked[bid]
            lastBuildPick = bid
            pendingFocusChk = bid
            render()
          }
          var chkWrap = h('label', { class: 'chk-cell', onclick: function (ev) { ev.stopPropagation() } }, chk)
          var titleBtn = h('button', {
            type: 'button',
            class: 'tr-link',
            onclick: function (ev) { ev.stopPropagation(); open('b:' + bid) }
          }, h('b', { text: titleOf(b) }))
          return h('div', {
            class: 'tr' + (slug ? ' br-' + slug : '') + (picked ? ' picked' : ''),
            title: who ? '最后由 ' + who + ' 修改' : null,
            onclick: function () { open('b:' + bid) }
          }, chkWrap,
          h('span', { class: 'name' }, titleBtn, flagsOf(b, dups)),
          h('span', { text: m.cls || '未填写' }),
          h('span', { class: 'x-dim', text: m.branch }),
          h('span', { class: 'x-dim', text: m.scene || '未填写' }),
          h('span', { class: 'x-dim', text: m.tier }),
          h('span', { class: 'x-dim', text: byOf(b) || '未填写' }),
          h('span', { class: 'at', text: V.status === 'wait' ? waited(b.at) : when(b.at).slice(5, 10) }),
          miss.length ? h('span', { class: 'sub', text: '缺少：' + miss.join('、') }) : null)
        })))
      if (V.status !== 'wait' && S.subsMore && S.subsCursor) {
        var moreSubBtn = btn('加载更多配装记录', '', { onclick: function () { void loadMoreSubs(moreSubBtn, box) } })
        box.appendChild(h('div', { class: 'x-more-row' }, moreSubBtn))
      }
    }
    if (ps.length) {
      box.appendChild(h('div', { class: 'sect' }, h('h2', { text: '资料页' }), num(ps.length)))
      box.appendChild(h('div', { class: 'grid pages' },
        h('div', { class: 'th' }, ['页面', '分组', '待审', '提交人', '冲突', '等待时长']
          .map(function (t) { return h('span', { text: t }) })),
        ps.map(function (p) {
          var badSum = p.bad + (p.cross || 0)
          return h('button', { type: 'button', class: 'tr', onclick: function () { open('p:' + p.doc) } },
            h('span', { class: 'name' }, h('b', { text: p.page.title }),
              p.cross ? h('span', { class: 'x-cross-pill', text: '跨页冲突 ' + p.cross + ' 处' }) : null),
            h('span', { class: 'x-dim', text: p.page.group }),
            h('span', null, num(p.list.length, true), h('span', { class: 'x-dim', text: ' 处' })),
            h('span', { class: 'x-dim', text: p.people.join('、') }),
            judgeErr[p.doc] ? h('span', { class: 'x-note', text: '读取失败', title: judgeErr[p.doc] })
              : PEND[p.doc] || badSum ? h('span', { class: badSum ? 'x-note' : 'x-mute', text: badSum ? badSum + ' 处' : '无' })
                : h('i', { class: 'sk', style: 'width:28px;height:9px', 'aria-label': '读取中' }),
            h('span', { class: 'at', text: waited(p.oldest) }))
        })))
      judgeAll(ps)
    }
    if (!bs.length && !ps.length) {
      var idle = V.status === 'wait' && !findQ() && !V.scene && !V.cls
      var st = STAGES.filter(function (s) { return s[0] === V.status })[0]
      box.appendChild(h('div', { class: 'x-empty' },
        h('h3', { text: idle ? '暂无待审内容' : findQ() || V.scene || V.cls ? '没有符合条件的条目' : '「' + st[1] + '」暂无内容' }),
        h('p', { text: idle ? '配装投稿与资料页改动提交后显示在此，按等待时长排序；已审核的资料页记录可在顶栏「记录」中查看。'
          + (stageCount('pass', all, pages) ? '已通过的 ' + stageCount('pass', all, pages) + ' 套配装将在下次站点更新时上线。' : '')
          : findQ() || V.scene || V.cls ? '可调整筛选条件或清空搜索。' : '可在上方切换其他状态。' }),
        idle ? h('div', { class: 'x-acts' },
          stageCount('pass', all, pages) ? btn('查看已通过（' + stageCount('pass', all, pages) + '）', '', { onclick: function () { V.status = 'pass'; render() } }) : null,
          btn('查看审核记录', 'quiet', { onclick: function () { tab('hist') } })) : null))
    }
    if (pendTip) { tip(bar, pendTip); pendTip = '' }
    refocus(box)
    if (pendingFocusChk !== null) {
      var wantKey = pendingFocusChk
      pendingFocusChk = null
      var allChks = box.querySelectorAll('input.x-chk[data-bchk]')
      for (var ci = 0; ci < allChks.length; ci++) {
        if (allChks[ci].getAttribute('data-bchk') === wantKey) {
          allChks[ci].focus()
          break
        }
      }
    }
  }

  var judging = {}
  var judgeErr = {}
  function judgeAll (ps) {
    var want = ps.filter(function (p) { return !PEND[p.doc] && !judging[p.doc] && !judgeErr[p.doc] })
    if (!want.length) return
    void Promise.all(want.map(function (p) {
      judging[p.doc] = 1
      return call('pend', { doc: p.doc, judge: 1 }).then(function (r) {
        PEND[p.doc] = r.pend.map(function (e) { e.ok = Number(e.ok); return e })
      }, function (e) { judgeErr[p.doc] = SH().MSG[e.message] || e.message }).then(function () { delete judging[p.doc] })
    })).then(function () {
      flushJudgeRedraw()
    })
  }

  function queueInbox () {
    var it = lookup(V.sel)
    if (!it) {
      V.sel = null
      history.replaceState(stateOf(), '', urlOf())
      return render()
    }
    if (it.b) buildDetail(it.b)
    else void pageDetail(it.p)
    drawQueue()
  }

  function drawQueue () {
    var q = $('queue')
    q.textContent = ''
    var all = builds()
    var dups = dupKeyMap(all)
    var pages = pendPages()
    var bs = V.kind === 'page' ? [] : buildsIn(V.status, all)
    var ps = V.kind === 'build' ? [] : pagesIn(V.status, pages)
    q.appendChild(h('div', { class: 'q-top' },
      h('div', { class: 'q-back' }, btn('列表', 'quiet sm', { onclick: function () { toList() } }), kbd('Esc'),
        h('span', { class: 'keys' }, kbd('J'), ' ', kbd('K'), ' 上下切换')),
      h('div', { class: 'q-flow', role: 'group', 'aria-label': '状态' }, STAGES.map(function (s) {
        var c = stageCount(s[0], all, pages)
        return h('button', { type: 'button', title: s[3],
          class: (s[0] === 'wait' && c ? 'hot' : '') + (c ? '' : ' zero'),
          'aria-pressed': V.status === s[0] ? 'true' : 'false',
          onclick: function () { V.status = s[0]; V.kind = 'all'; drawQueue() } },
        h('b', { text: String(c) }), s[1])
      })),
      h('div', { class: 'q-kinds' }, kinds(true), searchBox('q', '搜索', drawQueue))))
    var list = h('div', { class: 'q-list' })
    if (bs.length) {
      list.appendChild(h('p', { class: 'q-sec' }, h('span', { text: '配装' }), h('span', { text: String(bs.length) })))
      bs.forEach(function (b) {
        var m = metaOf(b)
        var slug = VOCAB.branch[m.branch]
        var sel = 'b:' + idOf(b)
        var miss = m.miss || []
        var dupList = b.state === 'wait' && b.sub && !b.sub.drop && b.sub.key ? dups[b.sub.key] : null
        list.appendChild(h('button', { type: 'button', class: 'item' + (slug ? ' br-' + slug : '') + (V.sel === sel ? ' on' : ''),
          onclick: function () { open(sel) } },
        h('span', { class: 'l1' }, h('b', { text: titleOf(b) }),
          h('span', { text: V.status === 'wait' ? waited(b.at) : when(b.at).slice(5, 10) })),
        h('span', { class: 'l2' }, b.sub && b.sub.drop ? h('i', { text: b.state === 'dropping' ? '待下线' : '移除申请' }) : null,
          h('span', { text: m.cls }), h('span', { text: m.branch }), h('span', { text: byOf(b) || '推荐人未填写' })),
        (dupList || miss.length) ? h('span', { class: 'l3' },
          dupList ? h('span', { class: 'x-cross-pill', text: '同配置 ' + dupList.length + ' 份待审' }) : null,
          miss.length ? h('span', { text: '缺少 ' + miss.length + ' 项' }) : null) : null))
      })
      if (V.status !== 'wait' && S.subsMore && S.subsCursor) {
        var qMore = btn('加载更多配装记录', 'sm', { onclick: function () { void loadMoreSubs(qMore, q) } })
        list.appendChild(h('div', { class: 'q-more' }, qMore))
      }
    }
    if (ps.length) {
      list.appendChild(h('p', { class: 'q-sec' }, h('span', { text: '资料页' }), h('span', { text: String(ps.length) })))
      ps.forEach(function (p) {
        var sel = 'p:' + p.doc
        var warnParts = []
        if (p.bad) warnParts.push(p.bad + ' 处冲突')
        if (p.cross) warnParts.push('跨页冲突 ' + p.cross + ' 处')
        list.appendChild(h('button', { type: 'button', class: 'item' + (V.sel === sel ? ' on' : ''), onclick: function () { open(sel) } },
          h('span', { class: 'l1' }, h('b', { text: p.page.title }), num(p.list.length + ' 处', true), h('span', { text: waited(p.oldest) })),
          h('span', { class: 'l2' }, h('span', { text: p.page.group }), h('span', { text: p.people.join('、') })),
          warnParts.length ? h('span', { class: 'l3', text: warnParts.join(' · ') }) : null))
      })
      judgeAll(ps)
    }
    if (!bs.length && !ps.length) list.appendChild(h('p', { class: 'q-none', text: '这一档没有条目。' }))
    q.appendChild(list)
    refocus(q)
    var on = list.querySelector('.item.on')
    if (on && on.scrollIntoViewIfNeeded) on.scrollIntoViewIfNeeded(false)
  }

  function detailHead (left, ops) {
    var head = $('stage-head')
    head.textContent = ''
    head.appendChild(h('div', { class: 'd-col' }, h('div', null, left),
      h('div', { class: 'ops' }, h('div', { class: 'x-acts' }, ops), h('p', { class: 'x-tip' }))))
    return head.querySelector('.ops')
  }

  function stageNotes () {
    var st = $('stage')
    var n = st.querySelector('#stage-notes')
    if (!n) {
      n = h('div', { id: 'stage-notes', class: 'd-col x-stage-notes' })
      st.insertBefore(n, st.firstChild)
    }
    return n
  }

  function buildPageClasses (T) {
    if (!T || !T.pageClasses) return []
    var ks = Object.keys(T.pageClasses)
    for (var i = 0; i < ks.length; i++) {
      if (ks[i].indexOf('builds/') === 0) return T.pageClasses[ks[i]] || []
    }
    return []
  }

  function tokenName (tok, T) {
    var tm = T && T.tokenMeta
    if (tm && tm[tok]) {
      var desc = Array.isArray(tm[tok]) ? tm[tok][1] : tm[tok]
      if (desc) return String(desc).split(/[：:]/)[0]
    }
    return tok
  }

  function formatLintMsg (msg, T) {
    var s = String(msg || '')
    s = s.replace(/^(「[^」]+」该着 )([\w-]+)(，写成了 )([\w-]+)$/, function (_, a, t1, b, t2) {
      return a + '「' + tokenName(t1, T) + '」' + b + '「' + tokenName(t2, T) + '」'
    })
    s = s.replace(/^(「[^」]+」该着 )([\w-]+)(（[^）]+）)$/, function (_, a, t1, b) {
      return a + '「' + tokenName(t1, T) + '」' + b
    })
    s = s.replace(/^(着色标记「)([\w-]+)(」在当前页面未定义)$/, function (_, a, t1, b) {
      var name = tokenName(t1, T)
      return a + (name !== t1 ? name : t1) + b
    })
    return s
  }

  function mergeLint (a, b) {
    var errs = []
    var warns = []
    var seenE = {}
    var seenW = {}
    ;[a, b].forEach(function (r) {
      if (!r) return
      ;(r.errs || []).forEach(function (x) { if (!seenE[x]) { seenE[x] = 1; errs.push(x) } })
      ;(r.warns || []).forEach(function (x) { if (!seenW[x]) { seenW[x] = 1; warns.push(x) } })
    })
    return { errs: errs, warns: warns }
  }

  function lintBadgesNode (res, heading) {
    if (!res || (!res.errs.length && !res.warns.length)) return null
    var T = window.starsideTerms
    var items = res.errs.map(function (t) { return h('span', { class: 'x-lint-pill err', text: formatLintMsg(t, T) }) })
      .concat(res.warns.map(function (t) { return h('span', { class: 'x-lint-pill warn', text: formatLintMsg(t, T) }) }))
    return h('div', { class: 'x-lint' },
      heading ? h('span', { class: 'x-lint-head', text: heading }) : null,
      items)
  }

  function docLintOf (e, md) {
    var T = window.starsideTerms
    if (!T || !Array.isArray(T.terms)) return null
    var op = opOf(e)
    if (op === 'delete' || op === 'reorder') return null
    var text = String(e.after || '')
    if (!text.trim()) return null
    var slug = String(e.doc || '').replace(/^(docs|keys)\//, '')
    var g6 = Array.isArray(T.g6) && T.g6.indexOf(slug) >= 0
    var ok = (T.classes || []).concat((T.pageClasses && T.pageClasses[e.doc]) || [])
    var cell = e.cell == null ? -1 : Number(e.cell)
    var lines = md ? String(md).split('\n') : null
    var hit = lines ? D().locateDocEdit(lines, e) : null
    var isHead = Boolean(lines && hit && D().isTableRule(lines[hit.line + 1] || ''))
    var rep
    if (op === 'insert_after') {
      var head = tableHeadOf(md, e)
      var cols = head ? head.length : 0
      rep = lint(text, { cols: cols, head: false }, g6, ok, false)
    } else if (e.kind !== 'rec' && cell >= 0) {
      var rowCells = (e.ctx && Array.isArray(e.ctx.cells)) ? e.ctx.cells
        : (lines && hit ? parseCells(lines[hit.line]) : null)
      var firstEmpty = Boolean(rowCells && String(rowCells[0] || '').trim() === '')
      var titleCol = firstEmpty ? 1 : 0
      if (!isHead && cell === titleCol) {
        var brk = text.indexOf('\\\\')
        if (brk < 0) {
          rep = lint(text, { cols: 0, head: false }, false, ok, false)
        } else {
          rep = mergeLint(
            lint(text, { cols: 0, head: false }, false, ok, false),
            lint(text.slice(brk + 2), { cols: 0, head: false }, g6, ok, false)
          )
        }
      } else {
        rep = lint(text, { cols: 0, head: isHead }, g6, ok, false)
      }
    } else {
      rep = lint(text, { cols: 0, head: isHead }, g6, ok, false)
    }
    return {
      errs: rep.errs.map(function (m) { return formatLintMsg(m, T) }),
      warns: rep.warns.map(function (m) { return formatLintMsg(m, T) })
    }
  }

  function buildLintOf (md) {
    var T = window.starsideTerms
    if (!T || !Array.isArray(T.terms) || !md) return null
    var ok = (T.classes || []).concat(buildPageClasses(T))
    var parts = []
    var descRe = /^描述：(.*)$/gm
    var m
    while ((m = descRe.exec(md))) { if (m[1].trim()) parts.push(m[1]) }
    ;['## 注解', '## 合集介绍', '## 审核意见'].forEach(function (head) {
      md.split('\n' + head).slice(1).forEach(function (sec) {
        var body = sec.split(/\n#/)[0].trim()
        if (body) parts.push(body)
      })
    })
    return parts.reduce(function (acc, part) {
      return mergeLint(acc, lint(part, { cols: 0, head: false }, false, ok, true))
    }, { errs: [], warns: [] })
  }

  function buildDetail (b) {
    var ready = hasBody(b)
    var md = ready ? mdOf(b) : ''
    var s = b.sub || { _id: b.id, md: md }
    var m = metaOf(b)
    $('detail').style.setProperty('--dw', FORM_WRAP[kindOf(b)] + 'px')
    $('pane').hidden = true
    $('pane').textContent = ''
    $('stage').hidden = false
    var notes = stageNotes()
    notes.textContent = ''
    var dupSlot = h('div', { class: 'x-dup-slot' })
    var skipSlot = h('div', { class: 'x-skip-slot' })
    var lintSlot = h('div', { class: 'x-lint-slot' })
    notes.appendChild(dupSlot)
    notes.appendChild(skipSlot)
    notes.appendChild(lintSlot)
    var dups = dupKeyMap()
    var sameKeyOthers = (b.state === 'wait' && b.sub && !b.sub.drop && b.sub.key && dups[b.sub.key])
      ? dups[b.sub.key].filter(function (x) { return idOf(x) !== idOf(b) })
      : []
    if (sameKeyOthers.length) {
      dupSlot.appendChild(h('div', { class: 'x-cross x-dup-banner', role: 'alert' },
        h('p', { class: 'x-cross-head' },
          h('span', { class: 'x-cross-pill', text: '同配置 ' + (sameKeyOthers.length + 1) + ' 份待审' }),
          ' 队列中另有 ' + sameKeyOthers.length + ' 份相同核心配置的待审投稿，请核对后再通过，避免站上出现重复配装：'),
        sameKeyOthers.map(function (o) {
          var who = (o.sub && o.sub.by) || byOf(o) || '匿名投稿'
          var waitText = waited(o.at)
          var rejectOther = S.me && S.me.lv >= 2 ? btn('驳回对方', 'sm') : null
          if (rejectOther) {
            rejectOther.onclick = function () {
              rejectOther.disabled = true
              var reqBody = { id: o.sub._id, ok: -1 }
              if (o.sub.hash) reqBody.baseHash = o.sub.hash
              call('smark', reqBody).then(load).then(function () {
                render()
                tip(opsOf(), '已驳回重复投稿')
              }, function (e) {
                rejectOther.disabled = false
                tip(opsOf(), '驳回失败：' + say(e), 1)
              })
            }
          }
          return h('div', { class: 'x-cross-row' },
            h('div', { class: 'x-cross-info' },
              h('b', { text: titleOf(o) }),
              h('span', { class: 'x-dim', text: ' · ' + who + (waitText ? ' · 等待 ' + waitText : '') + (o.at ? '（' + when(o.at).slice(5) + '）' : '') })),
            h('div', { class: 'x-acts' },
              btn('查看', 'quiet sm', { onclick: function () { open('b:' + idOf(o)) } }),
              rejectOther))
        })))
    }
    var st = bucket(b)
    var facts = [['职业', m.cls], ['分支', m.branch], ['场景', m.scene],
      ['标签', m.tag], ['强度', m.tier],
      ['核心', (m.cores && m.cores[0]) || ''], ['推荐人', byOf(b) || '未填写']].filter(function (f) { return f[1] })
    var edBy = handOf(b)
    var okBy = (b.sub && b.sub.okBy) || ''
    var miss = m.miss || []
    var ops = detailHead([
      h('p', { class: 'crumb' }, h('span', { class: 'x-st ' + st, text: b.sub && b.sub.drop ? (b.state === 'dropping' ? '待下线' : '移除申请') : STATE[st] }),
        b.state === 'wait' ? '，已等待 ' + waited(b.at) : ''),
      h('h2', { text: titleOf(b) }),
      h('p', { class: 'facts' }, facts.map(function (f) { return h('span', null, h('i', { text: f[0] }), f[1]) })),
      h('p', { class: 'meta' }, h('span', { text: [edBy ? edBy + ' 修改过' : '', okBy ? okBy + ' 审核' : '',
        b.at ? '最后更新于 ' + when(b.at).slice(5) : ''].filter(Boolean).join('，') || '无经手记录' }), flagsOf(b, dups)),
      miss.length ? h('p', { class: 'x-note', style: 'margin-top:6px', text: '缺少：' + miss.join('、') }) : null
    ], buildActs(b, s, !ready))
    var foot = $('stage-foot')
    foot.textContent = ''
    var reqSel = 'b:' + idOf(b)
    if (!ready) {
      foot.appendChild(h('p', { class: 'x-dim', text: '正在载入配装正文…' }))
      loadBody(b).then(function () {
        if (V.sel === reqSel && V.view === 'queue') buildDetail(b)
      }, function (err) {
        if (V.sel !== reqSel || V.view !== 'queue') return
        foot.textContent = ''
        foot.appendChild(h('div', { class: 'x-alert', role: 'alert' },
          h('p', null, h('b', { text: '载入正文失败。' }), ' ' + say(err)),
          btn('重试', '', { onclick: function () { buildDetail(b) } })))
      })
      return
    }
    var showSkip = function (skip) {
      if (V.sel !== reqSel || V.view !== 'queue') return
      skipSlot.textContent = ''
      if (!Array.isArray(skip) || !skip.length) return
      skipSlot.appendChild(h('div', { class: 'x-alert x-skip-alert', role: 'alert' },
        h('p', null,
          h('b', { text: '未匹配词表提醒：' }),
          '以下 ' + skip.length + ' 项未能匹配词表，直接保存会导致这些配置丢失，请先核对原文：',
          h('code', { text: skip.join('、') }))))
    }
    feed(md, function (err) { tip(ops, '载入失败：' + err.message, 1) }, showSkip)
    void wantTerms().then(function () {
      if (V.sel !== reqSel || V.view !== 'queue') return
      lintSlot.textContent = ''
      var rep = buildLintOf(md)
      var node = lintBadgesNode(rep, '文案检查')
      if (node) lintSlot.appendChild(node)
    })
    foot.appendChild(h('details', null, h('summary', { text: '原文' }), h('pre', { text: md })))
  }

  function current (b) {
    var base = mdOf(b)
    var md = formOf(kindOf(b))
    return md === null ? base : md
  }

  function buildActs (b, s, loading) {
    var out = []
    var shot = shotBtn(function () { return kindOf(b) })
    var canReview = !!(S.me && S.me.lv >= 2)
    var busy = function (on) {
      out.forEach(function (x) {
        if (x && (x.tagName === 'BUTTON' || x.tagName === 'INPUT')) x.disabled = on
      })
    }
    var fail = function (what) { return function (e) { busy(false); tip(opsOf(), what + '失败：' + say(e), 1) } }
    var dropBuildBtn = function () {
      return btn('移至待下线', '', { onclick: async function () {
        if (!(await askConfirm({
          title: '移至待下线',
          message: '将《' + titleOf(b) + '》移至待下线？将在下次站点更新时下线，此前可随时撤销。',
          okText: '移至待下线',
          cancelText: '取消',
          destructive: true
        }))) return
        busy(true)
        call('bdrop', { id: b.id }).then(load).then(function () { toList('已移至待下线') }, fail('操作'))
      } })
    }
    var deleteSubBtn = function (cls, titleAttr, dlgTitle, dlgMsg) {
      var attrs = { onclick: async function () {
        if (!(await askConfirm({
          title: dlgTitle,
          message: dlgMsg,
          okText: '删除',
          cancelText: '取消',
          destructive: true
        }))) return
        busy(true)
        var order = queueIds()
        call('sdrop', { id: s._id }).then(load).then(function () { advance('b:' + idOf(b), order) }, fail('删除'))
      } }
      if (titleAttr) attrs.title = titleAttr
      return btn('删除', cls, attrs)
    }
    var reopenSub = function (doneMsg, failLabel) {
      busy(true)
      call('smark', { id: s._id, ok: 0 }).then(load).then(function () {
        render()
        tip(opsOf(), doneMsg)
      }, fail(failLabel))
    }
    if (!canReview) {
      out.push(shot)
      out.push(h('span', { class: 'x-dim', style: 'font-size:12px', text: '只读：保存、通过、驳回与下线需要审核员级别。' }))
      if (loading) busy(true)
      return out
    }
    if (b.sub && b.sub.drop) {
      if (b.state === 'dropping') {
        out.push(btn('撤销下线', '', { onclick: async function () {
          if (!(await askConfirm({
            title: '撤销下线',
            message: '撤销《' + titleOf(b) + '》的下线标记？该配装将继续保留在站上。',
            okText: '撤销下线',
            cancelText: '取消'
          }))) return
          busy(true)
          var order = queueIds()
          call('smark', { id: s._id, ok: 0 }).then(load).then(function () {
            var next = nextWait(order, 'b:' + idOf(b), queueIds())
            if (next) morph({ sel: next }, 'replaceState')
            else toList('已撤销下线')
          }, fail('撤销'))
        } }))
        if (loading) busy(true)
        return out
      }
      if (b.state !== 'wait') return out
      var dmark = function (ok) {
        busy(true)
        var order = queueIds()
        call('smark', { id: s._id, ok: ok }).then(load).then(function () { advance('b:' + idOf(b), order) }, fail('操作'))
      }
      out.push(btn('驳回申请', '', { onclick: function () { dmark(-1) } }), cut(),
        btn('批准下线', '', { onclick: async function () {
          if (await askConfirm({
            title: '移至待下线',
            message: '将《' + titleOf(b) + '》移至待下线？将在下次站点更新时下线。',
            okText: '移至待下线',
            cancelText: '取消',
            destructive: true
          })) dmark(1)
        } }))
      return out
    }
    out.push(shot)
    var sha1Hex = function (text) {
      if (typeof crypto === 'undefined' || !crypto.subtle || typeof TextEncoder === 'undefined') return Promise.resolve(null)
      return crypto.subtle.digest('SHA-1', new TextEncoder().encode(String(text || ''))).then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (x) {
          return (x < 16 ? '0' : '') + x.toString(16)
        }).join('')
      })
    }
    var shown = cachedBody(b)
    var baseHash = (shown && shown.hash) || (b.doc ? b.doc.hash : s.hash)
    var baseOk = Number(s.ok)
    var subHashOf = function () {
      return baseHash ? Promise.resolve(baseHash) : sha1Hex(mdOf(b))
    }
    var keep = btn('保存', '')
    keep.onclick = function () {
      busy(true)
      var md = current(b)
      var act = b.state === 'live' ? 'bsave' : 'ssave'
      var payload = { id: b.state === 'live' ? b.id : s._id, md: md }
      Promise.resolve().then(function () {
        if (b.state === 'live') {
          if (baseHash) payload.baseHash = baseHash
          return
        }
        payload.baseOk = baseOk
        return subHashOf().then(function (h) { if (h) payload.baseHash = h })
      }).then(function () {
        return call(act, payload)
      }).then(function (saved) {
        var key = bodyKey(b)
        var seed = key && saved && saved.hash ? { key: key, md: md, hash: saved.hash } : null
        return load(seed).then(function () {
          formSynced(md)
          render()
          tip(opsOf(), b.state === 'live' ? '已保存，下次站点更新时上线' : '已保存')
        }, function (e) { busy(false); tip(opsOf(), '已保存，但列表未刷新：' + say(e), 1) })
      }, fail('保存'))
    }
    out.push(keep)
    if (b.state === 'wait') {
      var slugInput = null
      if (!(b.sub && b.sub.updates)) {
        var initSlug = hasBody(b) ? defaultSlug(mdOf(b)) : ''
        slugInput = h('input', {
          class: 'x-in x-slug mono',
          value: initSlug,
          placeholder: '自动生成链接标识',
          'aria-label': '配装链接标识',
          title: '新配装的 URL 标识（仅限小写字母、数字与连字符）'
        })
        slugInput.dataset.auto = initSlug
        out.push(slugInput)
      }
      var markBuild = function (ok, retry) {
        busy(true)
        var body = { id: s._id, ok: ok }
        if (ok === 1) {
          body.md = current(b)
          body.season = VOCAB.season
          if (!(b.sub && b.sub.updates)) {
            var rawSlug = slugInput ? slugInput.value.trim().toLowerCase() : ''
            var isCustom = !!(rawSlug && (!slugInput || rawSlug !== slugInput.dataset.auto))
            if (rawSlug && !/^[a-z0-9][a-z0-9-]*$/.test(rawSlug)) {
              busy(false)
              tip(opsOf(), '标识格式不正确（仅限小写字母、数字与连字符，且须以字母或数字开头）', 1)
              return
            }
            body.slug = (retry && !isCustom) || !rawSlug ? defaultSlug(body.md) : rawSlug
            if (slugInput && !isCustom) {
              slugInput.value = body.slug
              slugInput.dataset.auto = body.slug
            }
          }
        }
        var order = queueIds()
        subHashOf().then(function (h) {
          if (h) body.baseHash = h
          return call('smark', body)
        }).then(load).then(function () {
          formBase = null
          advance('b:' + idOf(b), order)
        }, function (e) {
          busy(false)
          if (e.message === 'slug 重了' && !retry && (!slugInput || !slugInput.value.trim() || slugInput.value.trim().toLowerCase() === slugInput.dataset.auto)) {
            return markBuild(ok, 1)
          }
          tip(opsOf(), '操作失败：' + say(e), 1)
        })
      }
      out.push(btn('驳回', '', { onclick: function () { markBuild(-1) } }),
        btn('通过并继续', 'go', { title: '通过后打开队列中的下一条', onclick: function () { markBuild(1) } }),
        cut(),
        deleteSubBtn('quiet', '永久删除此待审投稿', '删除待审投稿', '永久删除这条投稿，不可恢复。'))
    }
    if (b.state === 'pass' || b.state === 'no') {
      out.push(btn(b.state === 'pass' ? '退回待审' : '撤回驳回', '', { onclick: function () {
        reopenSub('已退回待审', '撤回')
      } }))
    }
    if (b.state === 'live' && b.dirty) {
      var baseLanded = b.doc.landed
      out.push(cut(), btn('放弃未上线修改', '', { onclick: async function () {
        if (!(await askConfirm({
          title: '放弃未上线修改',
          message: '放弃《' + titleOf(b) + '》未上线的修改，还原为已上线版本？',
          okText: '放弃修改',
          cancelText: '取消',
          destructive: true
        }))) return
        busy(true)
        return call('bdiscard', { id: b.id, baseHash: baseHash, baseLanded: baseLanded }).then(load).then(function () {
          formFed = null
          formBase = null
          render()
          tip(opsOf(), '已放弃未上线修改')
        }, fail('放弃修改'))
      } }))
    }
    if (b.state === 'live') {
      out.push(cut(), dropBuildBtn())
    }
    if (b.state === 'no') {
      out.push(cut(), deleteSubBtn('', '', '删除驳回稿', '永久删除这条驳回稿，不可恢复。'))
    }
    if (loading) busy(true)
    return out
  }
  function opsOf () {
    var head = typeof document !== 'undefined' ? $('stage-head') : null
    return head ? (head.querySelector('.ops') || head) : null
  }

  function advance (sel, order) {
    var next = nextWait(order, sel, queueIds())
    if (!next) return toList(V.status === 'wait' ? '待审已全部处理' : '')
    morph({ sel: next }, 'replaceState')
  }

  var shotTurn = 0
  function shotBtn (kindOf) {
    var b = btn('导出图片', 'quiet')
    b.onclick = function () {
      var myTurn = ++shotTurn
      var selAt = V.sel
      b.disabled = true
      var was = b.textContent
      b.textContent = '生成中'
      var done = function () { b.disabled = false; b.textContent = was }
      var capture = function (opts) {
        var w = stageFrame(kindOf()).contentWindow
        return Promise.resolve(w.starsideFormReady).then(function () {
          return w.starsideForm.shot(opts)
        })
      }
      Promise.resolve().then(function () {
        return capture()
      }).then(function (res) {
        if (myTurn !== shotTurn || V.sel !== selAt) return
        return import('../builds/shot.js').then(function (m) {
          if (myTurn !== shotTurn || V.sel !== selAt) return
          m.show(res, {
            rerender: function (compact) { return capture({ compact: compact }) }
          })
        })
      }).then(done, function (e) {
        done()
        if (myTurn === shotTurn && V.sel === selAt) tip(opsOf(), '截图失败：' + e.message, 1)
      })
    }
    return b
  }

  var reviewBusy = false
  var pageTurn = 0
  var pageViewCtx = null

  function emarkTargetKey (e, ok) {
    if (ok !== 1) return ''
    return e.kind === 'rec' ? 'r:' + e.rec : 'd:' + e.doc
  }

  function editGroupKey (e) {
    if (!e) return ''
    var op = opOf(e)
    return e.kind === 'rec' ? ('r:' + e.rec + '|' + e.path)
      : op === 'insert_after' ? ('i:' + e._id)
      : ('d:' + e.doc + ':' + op + ':' + e.blk + ':' + e.cell)
  }

  function chunkEmarkJobs (approvals, rejections) {
    var rejByGroup = {}
    var tailRej = []
    var appKeys = {}
    ;(approvals || []).forEach(function (e) {
      if (e) appKeys[editGroupKey(e)] = 1
    })
    ;(rejections || []).forEach(function (e) {
      var k = editGroupKey(e)
      if (e && appKeys[k]) {
        if (!rejByGroup[k]) rejByGroup[k] = []
        rejByGroup[k].push(e)
      } else {
        tailRej.push(e)
      }
    })
    var entries = []
    ;(approvals || []).forEach(function (e) {
      entries.push({ e: e, ok: 1 })
      var k = editGroupKey(e)
      if (rejByGroup[k]) {
        rejByGroup[k].forEach(function (r) { entries.push({ e: r, ok: -1 }) })
        delete rejByGroup[k]
      }
    })
    tailRej.forEach(function (e) { entries.push({ e: e, ok: -1 }) })
    var chunks = []
    var cur = null
    var targets = null
    for (var i = 0; i < entries.length; i++) {
      var item = entries[i]
      if (!item.e || !item.e.version) return null
      var tk = emarkTargetKey(item.e, item.ok)
      var nextLen = cur ? cur.length + 1 : 1
      var nextTargets = targets ? targets.size + (tk && !targets.has(tk) ? 1 : 0) : (tk ? 1 : 0)
      if (!cur || nextLen > EMARK_MAX_JOBS || 2 * nextLen + 2 * nextTargets + 2 > EMARK_MAX_OPS) {
        cur = []
        targets = new Set()
        chunks.push(cur)
      }
      cur.push({ id: item.e._id, ok: item.ok, version: item.e.version })
      if (tk) targets.add(tk)
    }
    return chunks
  }

  function docSpanConflicts (edits, md) {
    var out = new Set()
    if (!md || !Array.isArray(edits) || edits.length < 2) return out
    var lines = String(md).split('\n')
    var offsets = []
    var offset = 0
    for (var li = 0; li < lines.length; li++) {
      offsets.push(offset)
      offset += lines[li].length + 1
    }
    var hits = []
    for (var i = 0; i < edits.length; i++) {
      var e = edits[i]
      if (!e || e.kind === 'rec' || e.stale) continue
      var op = opOf(e)
      var hit = D().locateDocEdit(lines, e)
      if (!hit) continue
      var last = hit.line + (hit.len || 1) - 1
      var lineEnd = offsets[last] + lines[last].length
      var start = op === 'insert_after'
        ? lineEnd
        : offsets[hit.line] + (hit.span ? hit.span[0] : 0)
      var end = op === 'insert_after'
        ? lineEnd
        : (hit.span ? offsets[hit.line] + hit.span[1] : lineEnd)
      hits.push({ id: e._id, hit: hit, op: op, start: start, end: end, at: String(e.at || ''), seq: i })
    }
    hits.sort(function (a, b) {
      return a.start - b.start || a.end - b.end
        || (a.at === b.at ? 0 : a.at < b.at ? -1 : 1) || a.seq - b.seq
    })
    for (var aIdx = 0; aIdx < hits.length; aIdx++) {
      var a = hits[aIdx]
      for (var bIdx = aIdx + 1; bIdx < hits.length; bIdx++) {
        var b = hits[bIdx]
        if (b.start > a.end) break
        var sameInsert = a.op === 'insert_after' && b.op === 'insert_after'
          && a.hit.line === b.hit.line && (a.hit.len || 1) === (b.hit.len || 1)
        var touchesLineEnd = b.op === 'insert_after' && a.op !== 'insert_after'
          && b.start === a.end && !(a.op === 'replace' && a.hit.span)
        if (!sameInsert && (b.start < a.end || b.start === a.start || touchesLineEnd)) {
          out.add(a.id)
          out.add(b.id)
        }
      }
    }
    return out
  }

  function planPendSelection (doc, pend, groups, cross, pickedMap, md) {
    pickedMap = pickedMap || {}
    var picked = pend.filter(function (e) { return !!pickedMap[e._id] })
    var staleCount = 0
    var dupGroups = 0
    var crossSelected = 0
    var autoRejects = []
    var seenRej = {}
    groups.forEach(function (g) {
      var inG = g.list.filter(function (e) { return !!pickedMap[e._id] })
      if (!inG.length) return
      if (inG.length > 1) dupGroups++
      else if (g.list.length > 1) {
        g.list.forEach(function (x) {
          if (!pickedMap[x._id] && !seenRej[x._id]) {
            seenRej[x._id] = 1
            autoRejects.push(x)
          }
        })
      }
      inG.forEach(function (e) {
        if (e.stale) staleCount++
        if (e.kind === 'rec' && cross && cross.byKey && cross.byKey[g.key]) {
          var others = cross.byKey[g.key].filter(function (x) { return x.doc !== doc })
          if (others.length) crossSelected++
        }
      })
    })
    var overlapIds = docSpanConflicts(picked, md)
    var overlapCount = overlapIds.size
    var reason = staleCount ? '所选含 ' + staleCount + ' 处原文已变更项，仅可驳回'
      : dupGroups ? '同一格选中了多份改动，无法同时通过'
        : overlapCount ? '所选含位置重叠的文档改动，无法同时通过'
          : crossSelected ? '所选含 ' + crossSelected + ' 处跨页冲突项，请先处理对方页面'
            : ''
    var canApprove = picked.length > 0 && !reason
    return {
      picked: picked,
      approvals: canApprove ? picked : [],
      autoRejects: canApprove ? autoRejects : [],
      canApprove: canApprove,
      staleCount: staleCount,
      dupGroups: dupGroups,
      overlapCount: overlapCount,
      crossSelected: crossSelected,
      reason: reason
    }
  }

  function pageDetail (p) {
    $('detail').style.removeProperty('--dw')
    $('stage').hidden = true
    $('stage-foot').textContent = ''
    var pane = $('pane')
    pane.hidden = false
    pane.classList.remove('is-static')
    pane.textContent = ''
    var canReview = !!(S.me && S.me.lv >= 2)
    var rejAll = canReview ? btn('全部驳回（' + p.list.length + '）', '', { disabled: true }) : null
    var all = canReview ? btn('全部通过（' + p.list.length + '）', 'go', { disabled: true }) : null
    var ops = detailHead([
      h('p', { class: 'crumb', text: '资料页 · ' + trail(p.doc) }),
      h('h2', { text: p.page.title }),
      h('p', { class: 'meta', text: summaryOf(p) })
    ], [
      p.page.url ? h('a', { class: 'x-btn quiet', href: '../' + p.page.url, target: '_blank', rel: 'noopener' }, '打开页面') : null,
      canReview ? rejAll : null,
      canReview ? all : h('span', { class: 'x-dim', style: 'font-size:12px', text: '只读：审核资料页改动需要审核员级别。' })
    ])
    pageViewCtx = { doc: p.doc, all: all, rejAll: rejAll, ops: ops }
    pane.appendChild(h('div', { style: 'display:grid;gap:10px' },
      h('i', { class: 'sk', style: 'height:14px;width:280px' }), h('i', { class: 'sk', style: 'height:90px' }), h('i', { class: 'sk', style: 'height:90px' })))
    var turn = ++pageTurn
    judging[p.doc] = 1
    return Promise.all([call('pend', { doc: p.doc, judge: 1, md: 1 }), wantTerms()]).then(function (res) {
      var r = res[0]
      delete judging[p.doc]
      PEND_MD[p.doc] = r.md || ''
      PEND[p.doc] = r.pend.map(function (e) {
        e.ok = Number(e.ok)
        if (r.md && e.kind !== 'rec') e.stale = isEditStale(e, r.md)
        return e
      })
      if (turn !== pageTurn || V.view !== 'queue' || V.sel !== 'p:' + p.doc) return
      drawPend(p, PEND[p.doc], all, ops, rejAll)
      flushJudgeRedraw()
    }, function (err) {
      delete judging[p.doc]
      if (turn !== pageTurn || V.view !== 'queue' || V.sel !== 'p:' + p.doc) return
      pane.textContent = ''
      pane.appendChild(h('div', { class: 'x-alert', role: 'alert' },
        h('p', null, h('b', { text: '读取待审改动失败：' }), say(err)),
        btn('重试', '', { onclick: function () { void pageDetail(p) } })))
    })
  }
  function summaryOf (p) {
    return [p.list.length + ' 处待审', p.bad ? '其中 ' + p.bad + ' 处冲突' : '',
      p.cross ? '跨页冲突 ' + p.cross + ' 处' : '', '提交人：' + p.people.join('、')]
      .filter(Boolean).join('，')
  }

  function drawPend (p, pend, all, ops, rejAll) {
    var pane = $('pane')
    pane.textContent = ''
    var canReview = !!(S.me && S.me.lv >= 2)
    if (!pend.length) {
      delete pendPicked[p.doc]
      pane.appendChild(h('div', { class: 'x-empty' }, h('h3', { text: '这一页没有待审改动' }),
        h('p', { text: '可能刚被他人审完。' })))
      return
    }
    var validIds = {}
    pend.forEach(function (e) { validIds[e._id] = 1 })
    var pickedMap = pendPicked[p.doc] || (pendPicked[p.doc] = {})
    Object.keys(pickedMap).forEach(function (id) { if (!validIds[id]) delete pickedMap[id] })

    var groups = groupsOf(pend)
    var bad = badOf(groups)
    var cross = crossRecConflicts(allPendingEdits(pend))
    var crossCount = (cross.byDoc[p.doc] && cross.byDoc[p.doc].count) || 0
    var pageMd = PEND_MD[p.doc] || ''
    var overlapIds = docSpanConflicts(pend, pageMd)
    p.list = pend
    p.bad = bad
    p.cross = crossCount
    ops.parentNode.querySelector('.meta').textContent = summaryOf(p)
    var allChunks = chunkEmarkJobs(pend, [])
    if (all) {
      all.textContent = '全部通过（' + pend.length + '）'
      all.disabled = !!bad || !!crossCount || overlapIds.size > 0
      all.title = bad ? '存在 ' + bad + ' 处冲突，需逐处处理或勾选无冲突项'
        : overlapIds.size > 0 ? '存在位置重叠的文档改动，需逐处处理或勾选无冲突项'
          : crossCount ? '存在 ' + crossCount + ' 处跨页冲突，需逐处处理或勾选无冲突项'
            : allChunks && allChunks.length > 1 ? '将自动分 ' + allChunks.length + ' 批提交' : ''
      all.onclick = function () { void mark(p, pend, []) }
    }
    if (rejAll) {
      rejAll.textContent = '全部驳回（' + pend.length + '）'
      rejAll.disabled = false
      rejAll.onclick = async function () {
        if (!(await askConfirm({
          title: '全部驳回改动',
          message: '驳回《' + p.page.title + '》的全部 ' + pend.length + ' 处待审改动？',
          okText: '全部驳回',
          cancelText: '取消',
          destructive: true
        }))) return
        void mark(p, [], pend)
      }
    }
    var rerender = function () {
      pane.classList.add('is-static')
      drawPend(p, pend, all, ops, rejAll)
    }
    if (canReview) {
      var plan = planPendSelection(p.doc, pend, groups, cross, pickedMap, pageMd)
      var cleanIds = []
      var staleEdits = []
      groups.forEach(function (g) {
        var hasCross = g.list[0].kind === 'rec' && cross.byKey[g.key]
          && cross.byKey[g.key].some(function (x) { return x.doc !== p.doc })
        if (g.list.length === 1 && !g.list[0].stale && !hasCross && !overlapIds.has(g.list[0]._id)) {
          cleanIds.push(g.list[0]._id)
        }
        g.list.forEach(function (e) { if (e.stale) staleEdits.push(e) })
      })
      var allBox = h('input', { type: 'checkbox', class: 'x-chk', 'aria-label': '全选本页待审改动' })
      allBox.checked = plan.picked.length === pend.length
      allBox.indeterminate = plan.picked.length > 0 && plan.picked.length < pend.length
      allBox.onchange = function () {
        if (allBox.checked) pend.forEach(function (e) { pickedMap[e._id] = 1 })
        else Object.keys(pickedMap).forEach(function (id) { delete pickedMap[id] })
        rerender()
      }
      var batchActs = []
      if (plan.picked.length) {
        if (plan.reason) batchActs.push(h('span', { class: 'x-batch-note', text: plan.reason }))
        batchActs.push(
          btn('取消选择', 'quiet sm', { onclick: function () {
            Object.keys(pickedMap).forEach(function (id) { delete pickedMap[id] })
            rerender()
          } }),
          btn('驳回所选（' + plan.picked.length + '）', 'sm', { onclick: function () {
            void mark(p, [], plan.picked)
          } }),
          btn('通过所选（' + plan.picked.length + '）', 'go sm', {
            disabled: !plan.canApprove,
            title: plan.canApprove
              ? (plan.autoRejects.length ? '采用所选并自动驳回同格其余 ' + plan.autoRejects.length + ' 份改动' : '')
              : plan.reason,
            onclick: function () {
              void mark(p, plan.approvals, plan.autoRejects)
            }
          }))
      }
      pane.appendChild(h('div', { class: 'x-batch p-batch' + (plan.picked.length ? ' on' : '') },
        h('label', { class: 'x-batch-all' }, allBox,
          h('span', { text: plan.picked.length ? '已选 ' + plan.picked.length + ' / ' + pend.length + ' 处' : '全选（' + pend.length + '）' })),
        cleanIds.length > 0 && cleanIds.length < pend.length
          ? btn('选无冲突项（' + cleanIds.length + '）', 'quiet sm', { onclick: function () {
              Object.keys(pickedMap).forEach(function (id) { delete pickedMap[id] })
              cleanIds.forEach(function (id) { pickedMap[id] = 1 })
              rerender()
            } })
          : null,
        staleEdits.length
          ? btn('驳回陈旧项（' + staleEdits.length + '）', 'sm', { onclick: function () {
              void mark(p, [], staleEdits)
            } })
          : null,
        batchActs.length ? h('div', { class: 'x-acts' }, batchActs) : null))
    }
    groups.forEach(function (g) {
      var many = g.list.length > 1
      var stale = g.list.some(function (e) { return e.stale })
      var others = g.list[0].kind === 'rec'
        ? (cross.byKey[g.key] || []).filter(function (x) { return x.doc !== p.doc })
        : []
      pane.appendChild(h('section', { class: 'x-change' }, whereView(g.list[0]),
        many ? h('p', { class: 'x-note', style: 'margin-top:6px', text: '同一格有 ' + g.list.length + ' 份改动：采用其中一份，其余自动驳回。' }) : null,
        others.length ? h('div', { class: 'x-cross' },
          h('p', { class: 'x-cross-head' },
            h('span', { class: 'x-cross-pill', text: '跨页冲突' }),
            ' 同一条目字段在以下页面也有待审改动：'),
          others.map(function (o) {
            return h('div', { class: 'x-cross-row' },
              h('div', { class: 'x-cross-info' },
                h('b', { text: pageOf(o.doc).title }),
                h('span', { class: 'x-dim', text: ' · ' + (o.by || '?') + ' · ' + when(o.at).slice(5) }),
                h('div', { class: 'x-cross-val', html: paintCell(o.after, o.doc) })),
              h('div', { class: 'x-acts' },
                btn('查看对方页面', 'quiet sm', { onclick: function () { open('p:' + o.doc) } }),
                canReview ? btn('驳回对方', 'sm', { onclick: function () { void mark(p, [], [o]) } }) : null))
          })) : null,
        g.list.map(function (e) {
          var docMd = PEND_MD[p.doc] || ''
          var lintNode = lintBadgesNode(docLintOf(e, docMd))
          var isPicked = canReview && !!pickedMap[e._id]
          var chk = null
          if (canReview) {
            chk = h('input', { type: 'checkbox', class: 'x-chk', 'aria-label': '选择此改动' })
            chk.checked = isPicked
            chk.onchange = function () {
              if (chk.checked) pickedMap[e._id] = 1
              else delete pickedMap[e._id]
              rerender()
            }
          }
          return h('div', { class: 'x-cand' + (canReview ? ' has-chk' : '') + (isPicked ? ' picked' : '') },
            canReview ? h('label', { class: 'x-cand-chk' }, chk) : null,
            h('p', { class: 'by' }, h('b', { text: e.by || '?' }), when(e.at).slice(5)),
            h('div', { class: 'x-cand-main' }, rowView(e, docMd), lintNode),
            canReview ? h('div', { class: 'x-acts' },
              btn(many ? '采用此版' : '通过', 'go sm', { disabled: e.stale, onclick: function () {
                void mark(p, [e], g.list.filter(function (x) { return x._id !== e._id }))
              } }),
              btn('驳回', 'sm', { onclick: function () { void mark(p, [], [e]) } })) : null)
        }),
        stale ? h('div', { class: 'x-stale' },
          h('span', { text: '原文已变更：提交之后，这一格已被其他改动修改，此改动不能通过。请在资料页按最新内容重新提交。' }),
          canReview ? btn('保持现状', 'sm', { title: '驳回这一格的全部改动', onclick: function () {
            void mark(p, [], g.list)
          } }) : null) : null))
    })
  }

  function invalidateRecPages (doc, touchedRecs) {
    delete PEND[doc]
    delete PEND_MD[doc]
    if (!touchedRecs || !touchedRecs.size) return
    Object.keys(PEND).forEach(function (otherDoc) {
      var list = PEND[otherDoc]
      if (Array.isArray(list) && list.some(function (e) { return e && e.kind === 'rec' && touchedRecs.has(e.rec) })) {
        delete PEND[otherDoc]
      }
    })
    S.edits.forEach(function (e) {
      if (e && e.kind === 'rec' && touchedRecs.has(e.rec) && e.doc && PEND[e.doc]) {
        delete PEND[e.doc]
      }
    })
  }

  function pruneRejectedPend (doneIds) {
    Object.keys(PEND).forEach(function (doc) {
      if (!Array.isArray(PEND[doc])) return
      PEND[doc] = PEND[doc].filter(function (e) { return !doneIds[e._id] })
      if (!PEND[doc].length) delete PEND[doc]
    })
    Object.keys(pendPicked).forEach(function (doc) {
      var m = pendPicked[doc]
      if (!m) return
      Object.keys(doneIds).forEach(function (id) { delete m[id] })
    })
  }

  function mark (p, approvals, rejections) {
    if (reviewBusy) return Promise.resolve()
    approvals = approvals || []
    rejections = rejections || []
    var opsEl = opsOf()
    var chunks = chunkEmarkJobs(approvals, rejections)
    if (!chunks) {
      if (opsEl) tip(opsEl, '未取得改动版本，请刷新页面后重新审核。', 1)
      return Promise.resolve()
    }
    if (!chunks.length) return Promise.resolve()
    var touchedRecs = new Set()
    approvals.forEach(function (e) { if (e && e.kind === 'rec') touchedRecs.add(e.rec) })
    var pureReject = approvals.length === 0
    reviewBusy = true
    var region = $('detail')
    var buttons = region ? Array.prototype.map.call(region.querySelectorAll('button, input'), function (b) {
      var was = b.disabled
      b.disabled = true
      return [b, was]
    }) : []
    if (region && region.setAttribute) region.setAttribute('aria-busy', 'true')
    if (opsEl) tip(opsEl, chunks.length > 1 ? '正在提交审核（共 ' + chunks.length + ' 批）…' : '正在提交本批审核…')
    var order = typeof document !== 'undefined' && $('queue') ? queueIds() : []
    var sel = 'p:' + p.doc
    var doneIds = {}
    var redrew = false
    var after = function (msg, bad) {
      if (pureReject && !bad) {
        pruneRejectedPend(doneIds)
      } else {
        delete pendPicked[p.doc]
        invalidateRecPages(p.doc, touchedRecs)
      }
      if (typeof document === 'undefined' || !$('views')) return
      redrew = true
      var it = lookup(sel)
      if (!it) return bad ? toList(msg) : advance(sel, order)
      if (pureReject && !bad && PEND[p.doc] && pageViewCtx && pageViewCtx.doc === p.doc
          && V.view === 'queue' && V.sel === sel && $('pane')) {
        $('pane').classList.add('is-static')
        drawPend(it.p, PEND[p.doc], pageViewCtx.all, pageViewCtx.ops, pageViewCtx.rejAll)
        drawQueue()
        if (msg) tip(opsOf(), msg, bad)
        return
      }
      render()
      if (msg) tip(opsOf(), msg, bad)
    }
    var committedChunks = 0
    var run = Promise.resolve()
    chunks.forEach(function (chunk, idx) {
      run = run.then(function () {
        if (chunks.length > 1 && opsEl) {
          tip(opsEl, '正在提交审核（第 ' + (idx + 1) + '/' + chunks.length + ' 批）…')
        }
        return call('emark', { jobs: chunk }).then(function (r) {
          if (!r || r.ok !== 1) throw new Error('unconfirmed')
          committedChunks++
          var nowIso = new Date().toISOString()
          var done = {}
          chunk.forEach(function (j) { done[j.id] = j.ok; doneIds[j.id] = 1 })
          S.edits.forEach(function (e) {
            if (done[e._id] === undefined) return
            e.ok = done[e._id]
            e.okBy = S.me && S.me.name
            e.at = nowIso
          })
          if (typeof document !== 'undefined' && $('n-wait')) badges()
        })
      })
    })
    return run.then(function () {
      after(chunks.length > 1 ? '已分 ' + chunks.length + ' 批全部生效' : '本批已生效')
    }, function (e) {
      var prefix = committedChunks > 0
        ? '第 ' + (committedChunks + 1) + '/' + chunks.length + ' 批未生效（前 ' + committedChunks + ' 批已生效）：'
        : '本次操作未生效：'
      var msg = e && e.message === 'conflict'
        ? prefix + '待审改动或原文已变更，请核对最新内容后重新审核。'
        : e && SH().MSG[e.message]
          ? prefix + SH().MSG[e.message]
          : '结果未确认，正在刷新队列'
      return load().then(function () { after(msg, 1) }, function (err) {
        if (opsEl) tip(opsOf(), msg + '；刷新失败：' + err.message, 1)
      })
    }).catch(function () {
      return load().then(function () { after('结果未确认，队列已刷新，请核实本批状态', 1) }, function (err) {
        if (opsEl) tip(opsOf(), '结果未确认；刷新失败：' + err.message, 1)
      })
    }).finally(function () {
      reviewBusy = false
      if (region && region.removeAttribute) region.removeAttribute('aria-busy')
      if (!redrew) buttons.forEach(function (b) { if (b[0].isConnected) b[0].disabled = b[1] })
    })
  }

  var FORM_MIN = { one: 1104, set: 1400 }
  var FORM_WRAP = { one: 1060, set: 1356 }
  function stageFrame (kind) {
    kind = kind || 'one'
    ;[].forEach.call($('stage').querySelectorAll('iframe.prev'), function (f) {
      f.hidden = f.dataset.kind !== kind
    })
    var fr = $('stage').querySelector('iframe.prev[data-kind="' + kind + '"]')
    if (fr) return fr
    fr = h('iframe', { class: 'prev', 'data-kind': kind, title: kind === 'set' ? '合集填表页' : '配装填表页',
      scrolling: 'no', style: 'min-width:' + FORM_MIN[kind] + 'px' })
    fr.src = '../' + formSrc(kind)
    $('stage').appendChild(fr)
    return fr
  }
  function fitForm (fr) {
    var d = fr.contentDocument
    var fit = function () { if (!fr.hidden) fr.style.height = d.documentElement.scrollHeight + 'px' }
    if (!fr.dataset.fitted) {
      fr.dataset.fitted = '1'
      var st = d.createElement('style')
      st.textContent = '.site-head,.site-foot{display:none!important}'
        + 'body{min-height:0!important;background:transparent!important}'
        + 'main{padding-top:4px!important}'
      d.head.appendChild(st)
      new fr.contentWindow.ResizeObserver(fit).observe(d.body)
    }
    fit()
  }

  function formOf (kind) {
    var fr = $('stage').querySelector('iframe.prev[data-kind="' + kind + '"]')
    if (!fr || !fr.dataset.ready) return null
    return readForm(fr.contentWindow)
  }

  var formFed = null
  var formBase = null

  function formDirty () {
    if (formBase === null) return false
    var now = formOf(slotOf(formFed))
    return now !== null && now !== formBase
  }

  function formSynced (md) {
    formFed = md
    formBase = formOf(slotOf(md))
  }

  var feedToken = 0
  function feed (md, onerr, onSkip) {
    var kind = slotOf(md)
    if (md === formFed) {
      stageFrame(kind)
      if (typeof onSkip === 'function') onSkip(SH().mountForm.lastSkip || [])
      return
    }
    var fr = stageFrame(kind)
    var myFeed = ++feedToken
    var go = async function () {
      if (myFeed !== feedToken) return
      try {
        var base = await mountForm(fr.contentWindow, md, !!(S.me && S.me.lv >= 2), function (skip) {
          if (myFeed === feedToken && typeof onSkip === 'function') onSkip(skip || [])
        })
        if (myFeed !== feedToken) return
        formFed = md
        formBase = base
        fitForm(fr)
      } catch (err) {
        if (myFeed === feedToken) onerr(err)
      }
    }
    if (fr.dataset.ready) void go()
    else {
      fr.onload = function () {
        fr.dataset.ready = '1'
        try { fitForm(fr) } catch (err) { if (myFeed === feedToken) onerr(err) }
        void go()
      }
    }
  }

  function closed () {
    return S.edits.filter(function (e) { return e.ok === 1 || e.ok === -1 })
      .sort(function (a, b) { return (a.at || '') < (b.at || '') ? 1 : -1 })
  }
  function histList () {
    var q = V.hq.trim().toLowerCase()
    return closed().filter(function (e) {
      if (V.hok && e.ok !== V.hok) return false
      if (V.hdoc && e.doc !== V.hdoc) return false
      if (V.hwho && e.by !== V.hwho && e.okBy !== V.hwho) return false
      if (!q) return true
      return [pageOf(e.doc).title, e.by, e.okBy, e.before, e.after, whereText(e)].some(function (x) { return textHit(x, q) })
    })
  }
  function byDay (list) {
    var at = {}
    var out = []
    list.forEach(function (e) {
      var d = when(e.at).slice(0, 10)
      if (!at[d]) { at[d] = { day: dayOf(e.at), list: [] }; out.push(at[d]) }
      at[d].list.push(e)
    })
    return out
  }
  function verdict (e) { return h('span', { class: 'x-st ' + (e.ok === 1 ? 'pass' : 'no'), text: e.ok === 1 ? '通过' : '驳回' }) }

  var histBusy = null
  var subsMoreBusy = false
  function appendEdits (list) {
    var seen = {}
    S.edits.forEach(function (e) { seen[e._id] = 1 })
    ;(list || []).forEach(function (e) {
      e.ok = Number(e.ok)
      if (!seen[e._id]) { seen[e._id] = 1; S.edits.push(e) }
    })
  }
  function ensureHist () {
    if (S.histLoaded) return Promise.resolve()
    if (histBusy) return histBusy
    histBusy = call('edits', { closed: 1 }).then(function (r) {
      appendEdits(r.edits)
      S.histMore = !!r.more
      S.histCursor = r.nextCursor || null
      S.histLoaded = true
      histBusy = null
    }, function (e) {
      histBusy = null
      throw e
    })
    return histBusy
  }
  function loadMoreHist (button, host) {
    if (!S.histMore || !S.histCursor || histBusy) return Promise.resolve()
    if (button) { button.disabled = true; button.textContent = '加载中…' }
    histBusy = call('edits', { closed: 1, cursor: S.histCursor }).then(function (r) {
      appendEdits(r.edits)
      S.histMore = !!r.more
      S.histCursor = r.nextCursor || null
      histBusy = null
      if (V.view === 'hist') { if (inbox()) drawHistQueue(); else render() }
    }, function (e) {
      histBusy = null
      if (button) { button.disabled = false; button.textContent = '加载更多' }
      if (host) tip(host, '加载失败：' + say(e), 1)
    })
    return histBusy
  }
  function loadMoreSubs (button, host) {
    if (!S.subsMore || !S.subsCursor || subsMoreBusy) return Promise.resolve()
    subsMoreBusy = true
    if (button) { button.disabled = true; button.textContent = '加载中…' }
    return call('boot', { cursor: S.subsCursor }).then(function (r) {
      var seen = {}
      S.subs.forEach(function (s) { seen[s._id] = 1 })
      ;(r.subs || []).forEach(function (s) {
        if (!seen[s._id]) { seen[s._id] = 1; S.subs.push(s) }
      })
      S.subsMore = !!r.more
      S.subsCursor = r.nextCursor || null
      subsMoreBusy = false
      badges()
      if (V.view === 'queue') { if (inbox()) drawQueue(); else render() }
    }, function (e) {
      subsMoreBusy = false
      if (button) { button.disabled = false; button.textContent = '加载更多配装记录' }
      if (host) tip(host, '加载失败：' + say(e), 1)
    })
  }

  function histView () {
    var box = $('views')
    if (!S.histLoaded) {
      box.textContent = ''
      box.appendChild(h('div', { class: 'sect' }, h('h1', { text: '记录' })))
      var rows = []
      for (var i = 0; i < 6; i++) {
        rows.push(h('div', { class: 'tr', style: 'cursor:default' },
          h('i', { class: 'sk', style: 'height:12px;width:32px' }),
          h('i', { class: 'sk', style: 'height:12px;width:' + (42 + (i * 11 % 35)) + '%' }),
          h('i', { class: 'sk', style: 'height:10px;width:65%' }),
          h('i', { class: 'sk', style: 'height:10px;width:44px;justify-self:end' })))
      }
      box.appendChild(h('div', { class: 'grid hist' }, rows))
      ensureHist().then(function () {
        if (V.view === 'hist') render()
      }, function (e) {
        if (V.view !== 'hist') return
        box.textContent = ''
        box.appendChild(h('div', { class: 'x-alert', role: 'alert' },
          h('p', null, h('b', { text: '读取改动记录失败。' }), ' ' + say(e)),
          btn('重试', '', { onclick: function () { histView() } })))
      })
      return
    }
    box.textContent = ''
    var all = closed()
    var list = histList()
    var docs = []
    var who = []
    all.forEach(function (e) {
      if (docs.indexOf(e.doc) < 0) docs.push(e.doc)
      ;[e.by, e.okBy].forEach(function (n) { if (n && who.indexOf(n) < 0) who.push(n) })
    })
    var pass = all.filter(function (e) { return e.ok === 1 }).length
    box.appendChild(h('div', { class: 'sect' }, h('h1', { text: '记录' }),
      h('span', { class: 'x-dim', text: '已结案 ' + all.length + ' 处：通过 ' + pass + '，驳回 ' + (all.length - pass) })))
    box.appendChild(h('div', { class: 'bar' },
      h('div', { class: 'x-seg', role: 'group', 'aria-label': '结果' }, [[0, '全部'], [1, '通过'], [-1, '驳回']].map(function (o) {
        return h('button', { type: 'button', 'aria-pressed': V.hok === o[0] ? 'true' : 'false', onclick: function () { V.hok = o[0]; render() } }, o[1])
      })),
      select('页面', V.hdoc, [['', '全部页面']].concat(docs.map(function (d) { return [d, pageOf(d).title] })),
        function (v) { V.hdoc = v; render() }),
      select('人员', V.hwho, [['', '全部人员']].concat(who.map(function (n) { return [n, n] })),
        function (v) { V.hwho = v; render() }),
      searchBox('hq', '搜索改动内容', render)))
    if (S.histMore) box.appendChild(h('p', { class: 'more', text: S.histCursor ? '当前仅列出部分记录，可在下方点击「加载更多」。' : '已达单次读取上限，部分记录未列出。' }))
    if (!list.length) {
      box.appendChild(h('div', { class: 'x-empty' }, h('h3', { text: all.length ? '没有符合条件的记录' : '暂无记录' }),
        h('p', { text: all.length ? '可调整筛选条件或清空搜索。' : '资料页改动审核后记录在此。' })))
    }
    byDay(list).forEach(function (g) {
      box.appendChild(h('p', { class: 'day', text: g.day }))
      box.appendChild(h('div', { class: 'grid hist' }, g.list.map(function (e) {
        return h('button', { type: 'button', class: 'tr', onclick: function () { openHist(e._id) } },
          verdict(e),
          h('span', { class: 'name' }, opBadge(e), h('b', { text: pageOf(e.doc).title }), h('span', { class: 'x-dim', text: whereText(e) })),
          h('span', { class: 'x-dim', text: (e.by || '?') + ' 提交，' + (e.okBy || '?') + ' 审核' }),
          h('span', { class: 'at', text: when(e.at).slice(11) }))
      })))
    })
    if (S.histMore && S.histCursor) {
      var moreBtn = btn('加载更多', '', { onclick: function () { void loadMoreHist(moreBtn, box) } })
      box.appendChild(h('div', { class: 'x-more-row' }, moreBtn))
    }
    refocus(box)
  }

  function histInbox () {
    var e0 = S.edits.filter(function (e) { return e._id === V.hsel })[0]
    if (!e0) {
      V.hsel = null
      history.replaceState(stateOf(), '', urlOf())
      return render()
    }
    drawHistQueue()
    $('detail').style.removeProperty('--dw')
    $('stage').hidden = true
    $('stage-foot').textContent = ''
    detailHead([
      h('p', { class: 'crumb', text: trail(e0.doc) }),
      h('h2', null, opBadge(e0), opBadge(e0) ? ' ' : null, whereText(e0)),
      h('p', { class: 'meta' }, verdict(e0), h('span', { text: (e0.by || '?') + ' 提交；' + (e0.okBy || '?') + ' 于 ' + when(e0.at).slice(5)
        + (e0.ok === 1 ? ' 通过' : ' 驳回') }))
    ], [pageOf(e0.doc).url ? h('a', { class: 'x-btn quiet', href: '../' + pageOf(e0.doc).url, target: '_blank', rel: 'noopener' }, '打开页面') : null])
    var pane = $('pane')
    pane.hidden = false
    pane.classList.remove('is-static')
    pane.textContent = ''
    histBody(e0).then(function (node) {
      if (V.view === 'hist' && V.hsel === e0._id) { pane.textContent = ''; pane.appendChild(node) }
    }, function (err) {
      if (V.view !== 'hist' || V.hsel !== e0._id) return
      pane.textContent = ''
      pane.appendChild(h('div', { class: 'x-alert', role: 'alert' }, h('p', null, h('b', { text: '读取失败。' }), ' ' + err.message)))
    })
  }

  function drawHistQueue () {
    var q = $('queue')
    q.textContent = ''
    q.appendChild(h('div', { class: 'q-top' },
      h('div', { class: 'q-back' }, btn('列表', 'quiet sm', { onclick: function () { toList() } }), kbd('Esc'),
        h('span', { class: 'keys' }, kbd('J'), ' ', kbd('K'), ' 上下切换')),
      searchBox('hq', '搜索页面、人员或改动内容', drawHistQueue)))
    var list = h('div', { class: 'q-list' })
    var groups = byDay(histList())
    groups.forEach(function (g) {
      list.appendChild(h('p', { class: 'q-sec' }, h('span', { text: g.day }), h('span', { text: String(g.list.length) })))
      g.list.forEach(function (e) {
        var w = whereOf(e)
        list.appendChild(h('button', { type: 'button', class: 'item' + (V.hsel === e._id ? ' on' : ''), onclick: function () { openHist(e._id) } },
          h('span', { class: 'l1' }, h('b', { text: w.id[w.id.length - 1] + (w.col ? ' · ' + w.col : '') }), verdict(e)),
          h('span', { class: 'l2' }, h('span', { text: pageOf(e.doc).title }), h('span', { text: '审核：' + (e.okBy || '?') }),
            h('span', { text: when(e.at).slice(11) }))))
      })
    })
    if (S.histMore && S.histCursor) {
      var qHistMore = btn('加载更多', 'sm', { onclick: function () { void loadMoreHist(qHistMore, q) } })
      list.appendChild(h('div', { class: 'q-more' }, qHistMore))
    }
    if (!groups.length) list.appendChild(h('p', { class: 'q-none', text: '没有符合条件的记录。' }))
    q.appendChild(list)
    refocus(q)
    var on = list.querySelector('.item.on')
    if (on) {
      if (on.scrollIntoViewIfNeeded) on.scrollIntoViewIfNeeded(false)
      else if (on.scrollIntoView) on.scrollIntoView({ block: 'nearest' })
    }
  }

  function histBody (e) {
    if (e.after !== undefined) return Promise.resolve(rowView(e))
    return call('hist', { id: e._id }).then(function (r) {
      var box = h('div', { class: 'x-diff' })
      ;(r.diff || '（无增删）').split('\n').forEach(function (l) {
        box.appendChild(h('div', { class: l.charAt(0) === '-' ? 'del' : l.charAt(0) === '+' ? 'add' : 'ctx' },
          h('span', { html: D().paint(l.slice(2)) })))
      })
      return box
    })
  }

  var LATIN = { 猎人: 'hunter', 泰坦: 'titan', 术士: 'warlock' }
  var RAND = 'abcdefghijklmnopqrstuvwxyz0123456789'

  function defaultSlug (md) {
    var fields = B().head(md)
    var cls = (fields['职业'] || '').split('#')[0].trim()
    var tail = fields['合集'] === '是' ? 'set' : (LATIN[cls] || 'build')
    var head = ''
    for (var i = 0; i < 8; i++) head += RAND.charAt(Math.floor(Math.random() * RAND.length))
    return head + '-' + tail
  }

  var LV_CAN = {
    1: '在资料页提交改动，查看待审内容与审核记录。',
    2: '另可保存、通过或驳回配装投稿与资料页改动，将配装移至待下线，以及删除驳回稿。',
    3: '权限目前与审核员相同。',
    4: '另可管理编辑者名单，并一次清空全部驳回稿。'
  }
  function edSay (e) { return SH().MSG[e.message] || e.message }

  function activity (u) {
    var sub = 0
    var rev = 0
    var last = ''
    S.edits.forEach(function (e) {
      if (e.uid === u._id) { sub++; if ((e.at || '') > last) last = e.at }
      if (e.ok !== 0 && e.okBy === u.name) { rev++; if ((e.at || '') > last) last = e.at }
    })
    S.subs.forEach(function (s) {
      if (Number(s.ok) !== 0 && s.okBy === u.name) { rev++; if ((s.at || '') > last) last = s.at }
    })
    return ['提交 ' + sub + ' 处', '审核 ' + rev + ' 条', last ? '最近活动 ' + when(last).slice(5, 10) : '尚无活动']
  }

  var edsCache = null
  var renaming = ''
  function edsView (fresh) {
    var box = $('views')
    if (!edsCache || fresh || !S.histLoaded) {
      if (!edsCache) {
        box.textContent = ''
        box.appendChild(h('div', { class: 'eds' }, h('main', null, h('i', { class: 'sk', style: 'height:22px;width:120px' }),
          h('div', { class: 'people' }, [0, 1, 2, 3].map(function () { return h('i', { class: 'sk', style: 'height:40px;margin:16px 0' }) })))))
      }
      var jobs = [!edsCache || fresh ? call('eds', { op: 'list' }) : Promise.resolve({ eds: edsCache }), ensureHist()]
      return Promise.all(jobs).then(function (r) {
        edsCache = r[0].eds
        if (V.view === 'eds') void edsView()
      }, function (e) {
        if (V.view !== 'eds') return
        box.textContent = ''
        box.appendChild(h('div', { class: 'x-alert', role: 'alert' }, h('p', null, h('b', { text: '读取编辑者名单失败。' }), ' ' + edSay(e)),
          btn('重试', '', { onclick: function () { void edsView(true) } })))
      })
    }
    box.textContent = ''
    var grantable = [1, 2, 3, 4].filter(function (i) { return i < S.me.lv })
    var list = edsCache.slice().sort(function (a, b) { return Number(b.lv) - Number(a.lv) || String(a.name).localeCompare(String(b.name)) })
    var main = h('main', null,
      h('div', { class: 'eds-head' }, h('h1', { text: '编辑者' }), h('span', { class: 'x-dim', text: list.length + ' 人' }),
        V.add ? null : btn('添加编辑者', '', { onclick: function () { V.add = true; void edsView() } })))
    if (V.add) main.appendChild(addPanel(grantable))
    main.appendChild(h('div', { class: 'people' }, list.map(function (u) { return person(u, grantable) })))
    box.appendChild(h('div', { class: 'eds' }, main,
      h('aside', { class: 'levels' },
        h('h3', { text: '级别与权限' }),
        h('dl', null, [1, 2, 3, 4].map(function (i) { return h('div', null, h('dt', { text: LV[i] }), h('dd', { text: LV_CAN[i] })) })),
        h('p', { text: '仅可调整级别低于本人的编辑者。改名不追溯历史，已有记录保留当时的名称。移除仅删除名单条目，其提交与审核记录保留。' }))))
    var focus = box.querySelector('[autofocus]')
    if (focus) focus.focus()
  }

  function setEd (row, body, done) {
    Array.prototype.forEach.call(row.querySelectorAll('button, input'), function (b) { b.disabled = true })
    return call('eds', body).then(function () {
      return edsView(true).then(function () { if (done) tip(document.querySelector('.eds-head'), done) })
    }, function (e) {
      Array.prototype.forEach.call(row.querySelectorAll('button, input'), function (b) { b.disabled = false })
      tip(row, edSay(e), 1)
    })
  }

  function person (u, grantable) {
    var lv = Number(u.lv)
    var mine = lv >= S.me.lv
    var row = h('div', { class: 'person' })
    var who = h('div', { class: 'who' })
    if (renaming === u._id) {
      var input = h('input', { class: 'x-in', value: u.name, 'aria-label': '新名称', autofocus: true })
      var save = function () {
        var name = input.value.trim()
        if (!name || name === u.name) { renaming = ''; return edsView() }
        renaming = ''
        setEd(row, { op: 'set', uid: u._id, name: name, lv: lv }, '已改名为「' + name + '」')
      }
      input.onkeydown = function (ev) {
        if (ev.key === 'Enter') void save()
        if (ev.key === 'Escape') { renaming = ''; void edsView() }
      }
      who.appendChild(h('div', { class: 'x-acts' }, input, btn('保存', 'sm', { onclick: save }),
        btn('取消', 'quiet sm', { onclick: function () { renaming = ''; void edsView() } })))
    } else {
      who.appendChild(h('b', null, u.name || '未命名', u._id === S.me.uid ? h('small', { text: '本人' }) : null))
    }
    who.appendChild(h('span', { class: 'line' }, h('code', { text: u._id }), activity(u).map(function (t) { return h('span', { text: t }) })))
    put(row, [h('span', { class: 'mono-mark', 'aria-hidden': 'true', text: String(u.name || '?').charAt(0) }), who])
    if (mine) {
      put(row, [h('span', { class: 'fixed', text: LV[lv] || String(lv) }), h('span', { class: 'x-acts' })])
    } else {
      put(row, [h('div', { class: 'x-seg', role: 'group', 'aria-label': u.name + ' 的级别' }, grantable.map(function (i) {
        return h('button', { type: 'button', 'aria-pressed': i === lv ? 'true' : 'false', title: LV_CAN[i],
          onclick: function () {
            if (i === lv) return
            setEd(row, { op: 'set', uid: u._id, name: u.name, lv: i }, u.name + ' 已改为' + LV[i])
          } }, LV[i])
      })),
      h('span', { class: 'x-acts' },
        btn('改名', 'quiet sm', { onclick: function () { renaming = u._id; void edsView() } }), cut(),
        btn('移除', 'quiet sm', { onclick: async function () {
          if (!(await askConfirm({
            title: '移除编辑者',
            message: '从名单中移除「' + u.name + '」？其历史提交与审核记录保留。',
            okText: '移除',
            cancelText: '取消',
            destructive: true
          }))) return
          setEd(row, { op: 'del', uid: u._id }, '已移除「' + u.name + '」')
        } }))])
    }
    return row
  }

  function addPanel (grantable) {
    var level = grantable[0]
    var uid = h('input', { class: 'x-in mono', name: 'uid', required: true, placeholder: '对方页面上显示的 UID', autofocus: true })
    var name = h('input', { class: 'x-in', name: 'name', required: true, placeholder: '显示在审核记录中' })
    var seg = h('div', { class: 'x-seg', role: 'group', 'aria-label': '级别' })
    var drawSeg = function () {
      seg.textContent = ''
      grantable.forEach(function (i) {
        seg.appendChild(h('button', { type: 'button', 'aria-pressed': i === level ? 'true' : 'false', title: LV_CAN[i],
          onclick: function () { level = i; drawSeg() } }, LV[i]))
      })
    }
    drawSeg()
    var form = h('form', { class: 'add-panel' },
      h('p', { text: '对方需先登录编辑台一次，页面会显示其 UID。' }),
      h('div', { class: 'row' },
        h('label', { class: 'x-field' }, h('span', { text: 'UID' }), uid),
        h('label', { class: 'x-field' }, h('span', { text: '名称' }), name),
        h('div', { class: 'x-field' }, h('span', { text: '级别' }), seg)),
      h('div', { class: 'x-acts' }, h('button', { type: 'submit', class: 'x-btn fill' }, '添加'),
        btn('取消', 'quiet', { onclick: function () { V.add = false; void edsView() } })),
      h('p', { class: 'x-tip' }))
    form.onsubmit = function (ev) {
      ev.preventDefault()
      var n = name.value.trim()
      call('eds', { op: 'set', uid: uid.value.trim(), name: n, lv: level }).then(function () {
        V.add = false
        return edsView(true).then(function () { tip(document.querySelector('.eds-head'), '已添加「' + n + '」') })
      }, function (e) { tip(form, edSay(e), 1) })
    }
    return form
  }

  function applyBoot (r, seed) {
    S.docs = r.docs || []
    S.edits = (r.edits || []).map(function (e) { e.ok = Number(e.ok); return e })
    S.subs = r.subs || []
    S.more = !!r.more
    S.subsCursor = r.nextCursor || null
    S.subsMore = !!(r.nextCursor && r.more)
    S.histLoaded = false
    S.histMore = false
    S.histCursor = null
    histBusy = null
    Object.keys(PEND).forEach(function (k) { delete PEND[k] })
    Object.keys(PEND_MD).forEach(function (k) { delete PEND_MD[k] })
    pendPicked = {}
    clearBuildSelection()
    judgeErr = {}
    BODY_CACHE = {}
    bodyInflight = {}
    if (seed && seed.key) BODY_CACHE[seed.key] = { md: seed.md, hash: seed.hash }
    if (typeof document !== 'undefined' && $('n-wait')) badges()
  }

  function load (seed) {
    return call('boot', { lite: 1 }).then(function (r) {
      applyBoot(r, seed)
    })
  }

  function badges () {
    var n = stageCount('wait', builds(), pendPages())
    $('n-wait').textContent = n ? String(n) : ''
  }

  function skeleton () {
    var box = $('views')
    box.hidden = false
    box.textContent = ''
    var rows = []
    for (var i = 0; i < 9; i++) {
      rows.push(h('div', { class: 'tr', style: 'cursor:default' }, [0, 1, 2, 3, 4, 5, 6].map(function (j) {
        return h('i', { class: 'sk', style: 'height:' + (j ? 9 : 12) + 'px;width:' + (j ? 40 + ((i * 7 + j * 13) % 50) : 30 + (i * 11 % 30)) + '%' })
      })))
    }
    put(box, [h('div', { class: 'flow' }, [0, 1, 2, 3, 4].map(function () {
      return h('div', { class: 'stage', style: 'cursor:default' }, h('i', { class: 'sk', style: 'width:36px;height:28px' }),
        h('i', { class: 'sk', style: 'width:48px;height:12px;margin-top:6px' }))
    })), h('div', { class: 'bar' }, h('i', { class: 'sk', style: 'width:220px;height:32px' }), h('i', { class: 'sk', style: 'width:260px;height:32px' })),
    h('div', { class: 'sect' }, h('i', { class: 'sk', style: 'width:60px;height:14px' })),
    h('div', { class: 'grid builds' }, rows)])
  }

  function boot () {
    return call('boot').then(function (r) {
      var me = r.me
      S.me = me
      if (!me.lv) {
        $('top').hidden = true
        $('views').hidden = true
        $('ib').hidden = true
        $('gate').hidden = false
        document.documentElement.classList.remove('signed')
        $('login').hidden = true
        $('stranger').hidden = false
        $('my-uid').textContent = me.uid
        return null
      }
      $('gate').hidden = true
      $('top').hidden = false
      $('me-name').textContent = me.name || '未登记'
      $('me-lv').textContent = LV[me.lv] || '无权限'
      $('sync-shop').hidden = me.lv < 2
      if (me.lv >= 2 && me.stale) {
        var st = []
        if (me.stale.eververse) st.push('光尘未更新(' + (me.stale.eververse.attempts || 1) + ')')
        if (me.stale.ada) st.push('艾达异常：' + me.stale.ada.reason)
        if (me.stale.xur) st.push('仄未更新(' + (me.stale.xur.attempts || 1) + ')')
        if (me.stale.weekly) st.push('周常未更新(' + (me.stale.weekly.attempts || 1) + ')')
        if (me.stale.weeklyMod) st.push('周常激涌异常：' + me.stale.weeklyMod.reason)
        if (st.length) {
          $('sync-tip').classList.add('bad')
          $('sync-tip').textContent = st.join(' · ')
        }
      }
      document.querySelector('[data-view="eds"]').hidden = me.lv < 4
      var qs = new URLSearchParams(location.search)
      var want = qs.get('b') ? 'b:' + qs.get('b') : qs.get('p') ? 'p:' + qs.get('p') : null
      history.replaceState(stateOf(), '', urlOf())
      applyBoot(r)
      if (want && lookup(want)) {
        V.sel = want
        history.pushState(stateOf(), '', urlOf())
      }
      render()
      return null
    })
  }

  // ── 登录页 ─────────────────────────────────────────────────────────
  // 只有账号密码一条。**账号由管理员在云开发控制台手工建**，没有自助注册：
  // 网关默认策略对任何自注册的注册用户都放行云函数，少一条注册入口就少一整类要挡的东西。
  function gate () {
    var pw = $('f-pw')
    var eye = $('pw-toggle')
    if (eye) {
      eye.onclick = function () {
        var show = pw.password.type === 'password'
        pw.password.type = show ? 'text' : 'password'
        eye.setAttribute('aria-pressed', String(show))
        eye.setAttribute('aria-label', show ? '隐藏密码' : '显示密码')
      }
    }
    pw.onsubmit = function (ev) {
      ev.preventDefault()
      var t = $('gate-tip')
      var sub = pw.querySelector('[type="submit"]')
      if (sub) sub.disabled = true
      t.classList.remove('bad')
      t.textContent = '登录中…'
      Array.prototype.forEach.call(pw.querySelectorAll('.x-in'), function (n) { n.classList.remove('bad') })
      auth('/auth/v1/signin', {
        username: pw.username.value.trim(),
        password: pw.password.value
      }).then(function (j) {
        tok(j)
        t.textContent = ''
        return boot()
      }).catch(function (e) {
        t.classList.add('bad')
        t.textContent = e.denied ? '用户名或密码错误。' : '登录失败：' + e.message
        if (e.denied) Array.prototype.forEach.call(pw.querySelectorAll('.x-in'), function (n) { n.classList.add('bad') })
      }).finally(function () {
        if (sub) sub.disabled = false
      })
    }
    $('copy-uid').onclick = function () {
      var done = function (ok) { tip($('stranger'), ok ? '已复制' : '复制失败，请手动选中后复制', !ok) }
      if (navigator.clipboard) navigator.clipboard.writeText($('my-uid').textContent).then(function () { done(true) }, function () { done(false) })
      else done(false)
    }
    $('reload').onclick = function () { location.reload() }
    $('switch').onclick = function () { tok(null); location.reload() }
  }

  function start () {
    if (window.starsideBoot && window.starsideBoot.guardLeave) {
      window.starsideBoot.guardLeave(formDirty, confirmLeave)
    }
    window.addEventListener('popstate', function (ev) {
      if (!S.me || !S.me.lv) return
      var st = ev.state || {}
      morph({ view: st.v || 'queue', sel: st.sel || null, hsel: st.hsel || null })
    })

    document.addEventListener('keydown', function (ev) {
      var t = ev.target
      if (!inbox() || ev.metaKey || ev.ctrlKey || ev.altKey) return
      if (document.querySelector('dialog[open]')) return
      if (t.closest && t.closest('input, textarea, select, [contenteditable]')) return
      if (ev.key === 'Escape') return toList()
      var key = ev.key && ev.key.toLowerCase()
      if (key !== 'j' && key !== 'k') return
      var ids = V.view === 'hist' ? histList().map(function (e) { return e._id }) : queueIds()
      var cur = V.view === 'hist' ? V.hsel : V.sel
      var i = ids.indexOf(cur) + (key === 'j' ? 1 : -1)
      if (i < 0 || i >= ids.length) return
      if (V.view === 'hist') openHist(ids[i])
      else open(ids[i])
    })
    $('out').onclick = function () {
      var go = function () { formBase = null; tok(null); location.reload() }
      if (formDirty()) {
        void confirmLeave().then(function (ok) { if (ok) go() })
        return
      }
      go()
    }
    $('sync-shop').onclick = function () {
      var b = $('sync-shop')
      var t = $('sync-tip')
      b.disabled = true
      b.textContent = '同步中…'
      t.classList.remove('bad')
      t.textContent = ''
      void Promise.allSettled([call('sync_rotation', { force: true }), call('sync_xur', { force: true }), call('sync_weekly', { force: true })]).then(function (res) {
        var evR = res[0]
        var xurR = res[1]
        var wkR = res[2]
        var parts = []
        var bad = false
        if (evR.status === 'fulfilled') {
          var ev = evR.value
          var evTag = ev.skipped ? '光尘已是最新 ' : '已同步光尘 '
          var adaNote = ev.adaError ? (' · 艾达失败：' + ev.adaError) : (' · 艾达 ' + (ev.adaTotal || 0))
          if (ev.adaError) bad = true
          parts.push(evTag + ev.total + adaNote)
        } else {
          bad = true
          parts.push('光尘失败：' + say(evR.reason))
        }
        if (xurR.status === 'fulfilled') {
          var xur = xurR.value
          var xurTag = xur.skipped ? '仄已是最新 ' : '仄 '
          parts.push(xurTag + xur.total)
        } else {
          bad = true
          parts.push('仄失败：' + say(xurR.reason))
        }
        if (wkR.status === 'fulfilled') {
          var wk = wkR.value
          var wkTag = wk.skipped ? '周常已是最新' : ('周常警报 ' + (wk.alerts || 0))
          var modNote = wk.modError ? (' · 激涌失败：' + wk.modError) : (' · 激涌 ' + (wk.surges || 0))
          if (wk.modError) bad = true
          parts.push(wkTag + modNote)
        } else {
          bad = true
          parts.push('周常失败：' + say(wkR.reason))
        }
        t.classList.toggle('bad', bad)
        t.textContent = parts.join(' · ')
      }).finally(function () {
        b.disabled = false
        b.textContent = '同步商店'
      })
    }
    $('tabs').onclick = function (ev) {
      var b = ev.target.closest('[data-view]')
      if (b) tab(b.dataset.view)
    }
    gate()
    if (tok()) {
      $('top').hidden = false
      skeleton()
      boot().catch(function (e) {
        if (e.message === 'forbidden') {
          tok(null)
          $('top').hidden = true
          $('views').hidden = true
          $('ib').hidden = true
          $('gate').hidden = false
          document.documentElement.classList.remove('signed')
          return
        }
        $('gate').hidden = true
        var box = $('views')
        box.hidden = false
        box.textContent = ''
        box.appendChild(h('div', { class: 'x-alert', role: 'alert' },
          h('p', null, h('b', { text: '载入失败：' }), say(e) + '。登录状态仍然有效，可稍后重试。'),
          btn('重试', '', { onclick: function () { location.reload() } })))
      })
    } else {
      document.documentElement.classList.remove('signed')
    }
  }

  var api = { lint: lint, EMARK_MAX_JOBS: EMARK_MAX_JOBS, EMARK_MAX_OPS: EMARK_MAX_OPS,
              BUILD_BATCH_MAX: BUILD_BATCH_MAX, chunkEmarkJobs: chunkEmarkJobs,
              docSpanConflicts: docSpanConflicts, planPendSelection: planPendSelection,
              buildBatchActions: buildBatchActions, runBuildBatch: runBuildBatch,
              builds: builds, when: when, refresh: refresh, start: start,
              nextWait: nextWait, changed: changed, tokenExpired: tokenExpired,
              groupsOf: groupsOf, dupKeyMap: dupKeyMap,
              reorderDiff: reorderDiff, crossRecConflicts: crossRecConflicts,
              anchorRowMatches: function (cur, orig, anchor) { return D().anchorRowMatches(cur, orig, anchor) },
              isEditStale: isEditStale,
              tableHeadOf: tableHeadOf, docLintOf: docLintOf, formatLintMsg: formatLintMsg,
              rowView: rowView, buildActs: buildActs, mark: mark,
              _state: S, _pend: PEND, _pendMd: PEND_MD }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof document !== 'undefined') {
    window.starsideAdmin = api
    if ($('f-pw')) start()
  }
})()
