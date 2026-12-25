;(function () {
  'use strict'

  var FALLBACK = { terms: [], tokens: {}, classes: [], pageClasses: {}, guard: [], items: [], keep: [], g3: [], mech: [] }
  function terms () { return window.starsideTerms || FALLBACK }

  function tok (v) {
    if (v === undefined) return localStorage.getItem('sa_at') || ''
    if (v === null) {
      localStorage.removeItem('sa_at')
      localStorage.removeItem('sa_rt')
      return ''
    }
    localStorage.setItem('sa_at', v.access_token || '')
    if (v.refresh_token) localStorage.setItem('sa_rt', v.refresh_token)
    return ''
  }

  function D () { return window.starsideDialect }
  function B () { return window.starsideSource }

  var KEY_LINE = /^[\u4e00-\u9fff]{1,6}(（[^）]*）)?：/
  var RULE_LINE = /^\|[-| ]+\|$/

  function ranges (text, res) {
    var out = []
    res.forEach(function (re) {
      var m
      re.lastIndex = 0
      while ((m = re.exec(text))) {
        out.push(m[1] === undefined ? [m.index, m.index + m[0].length]
                                    : [m.index + m[0].indexOf(m[1]), m.index + m[0].indexOf(m[1]) + m[1].length])
        if (!m[0].length) re.lastIndex++
      }
    })
    return out
  }
  function within (rs, a, b) {
    return rs.some(function (r) { return a >= r[0] && b <= r[1] })
  }

  var g2Src = null
  var g2Of = null
  function g2res (rows) {
    if (g2Src === rows) return g2Of
    var out = []
    rows.forEach(function (row) {
      if (!row[1]) return
      out.push([row, new RegExp('\\{([\\w-]+)\\|'
        + row[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\}', 'g')])
    })
    g2Src = rows
    g2Of = out
    return out
  }

  var bkSrc = null
  var bkOf = null
  function buckets (items) {
    if (bkSrc === items) return bkOf
    var b = {}
    items.forEach(function (row, i) {
      var c = row[0].charAt(0)
      if (!b[c]) b[c] = []
      b[c].push([i, row])
    })
    bkSrc = items
    bkOf = b
    return b
  }

  function lint (text, at, g3, ok, checkMech) {
    var T = terms()
    at = at || { cols: 0, head: false }
    ok = ok || T.classes
    var useMech = Boolean(checkMech || (at && at.mech))
    var okSet = new Set(ok)
    var errs = []
    var warns = []
    var m

    var d = D().unclosed(text)
    if (d) errs.push('花括号没闭合，少 ' + d + ' 个右括号')

    var inner = D().whole(text.trim())
    if (/<span[^>]*>[^<]*<span/.test(D().paint(inner === null ? text : inner))) {
      errs.push('着色标记不能嵌套，请将外层文字移入标记内或拆分为两段')
    }

    var t2 = /\{([\w-]+)\|/g
    while ((m = t2.exec(text))) {
      if (!okSet.has(m[1])) errs.push('着色标记「' + m[1] + '」在当前页面未定义')
    }

    var keep = ranges(text, [/\]\(([^)]*)\)/g])
    T.keep.forEach(function (k) {
      var at = 0
      while ((at = text.indexOf(k, at)) >= 0) { keep.push([at, at + k.length]); at += k.length }
    })
    T.terms.forEach(function (row) {
      row[2].forEach(function (bad) {
        var at = 0
        while ((at = text.indexOf(bad, at)) >= 0) {
          if (!within(keep, at, at + bad.length)) {
            errs.push('用了「' + bad + '」，正名是「' + row[0] + '」')
            break
          }
          at += bad.length
        }
      })
    })

    g2res(T.terms).forEach(function (e) {
      var row = e[0]
      var one = e[1]
      var k
      one.lastIndex = 0
      while ((k = one.exec(text))) {
        if (k[1] !== row[1]) errs.push('「' + row[0] + '」该着 ' + row[1] + '，写成了 ' + k[1])
      }
    })

    var lines = text.split('\n')
    lines.forEach(function (line, n) {
      var isHead = at.head || RULE_LINE.test((lines[n + 1] || '').trim())
      if (at.cols && line.charAt(0) === '|' && !RULE_LINE.test(line.trim()) && !/^\|\s*==/.test(line)) {
        var c = D().cells(line)
        if (c !== at.cols) errs.push('这一行 ' + c + ' 格，表头是 ' + at.cols + ' 格')
      }
      if ((!g3 && !useMech) || isHead || !line || line.charAt(0) === '#' || KEY_LINE.test(line)) return
      var end = D().titleEnd(line)
      var taken = ranges(line, [/\]\([^)]*\)/g])
      T.guard.forEach(function (g) {
        var at = 0
        while ((at = line.indexOf(g, at)) >= 0) { taken.push([at, at + g.length]); at += g.length }
      })
      var span = D().marked(line)
      var matchedWords = {}
      if (g3) {
        var bk = buckets(T.items)
        var seen = {}
        var hit = []
        for (var i = 0; i < line.length; i++) {
          var bag = bk[line.charAt(i)]
          if (!bag) continue
          for (var j = 0; j < bag.length; j++) {
            var k = bag[j][0]
            if (seen[k] !== undefined || line.slice(i, i + bag[j][1][0].length) !== bag[j][1][0]) continue
            seen[k] = i
            hit.push(bag[j])
          }
        }
        hit.sort(function (a, b) { return a[0] - b[0] })
        hit.forEach(function (e) {
          var row = e[1]
          var at = seen[e[0]]
          if (at < end) return
          var to = at + row[0].length
          if (within(taken, at, to) || within(span, at, to - 1)) return
          matchedWords[row[0]] = 1
          warns.push('「' + row[0] + '」该着 ' + row[1] + '（' + row[2] + '）')
        })
      }
      if (useMech && Array.isArray(T.mech) && T.mech.length) {
        T.mech.forEach(function (row) {
          var word = row[0]
          if (!word || matchedWords[word]) return
          var pos = 0
          while ((pos = line.indexOf(word, pos)) >= 0) {
            if (pos >= end && !within(taken, pos, pos + word.length) && !within(span, pos, pos + word.length - 1)) {
              matchedWords[word] = 1
              warns.push('「' + word + '」该着 ' + row[1] + '（' + (row[2] || '机制') + '）')
              break
            }
            pos += word.length
          }
        })
      }
    })

    return { errs: errs, warns: warns }
  }

  var MSG = {
    forbidden: '登录已过期，正在返回登录页',
    'no permission': '权限不足：此操作需要审核员级别',
    'auth unavailable': '认证服务暂时不可用，请稍后重试',
    'no sub': '该投稿已不存在，请刷新',
    'no doc': '库中没有这一篇，请刷新',
    'bad id': '编号不合法',
    'bad md': '正文不合法：需以「# 」开头，且不超过 256 KB',
    'bad sub type': '这是下线记录，不能按普通投稿处理',
    'bad season': '赛季格式不正确（应形如 s29-…）',
    'bad slug': '标识格式不正确（仅限小写字母、数字与连字符）',
    'already pending': '该条已在待审中',
    conflict: '该条刚被他人修改，请刷新后重新审核',
    'bad jobs': '本批数据格式不正确',
    'batch too large': '待审过多，请逐处审核',
    'no edit': '该改动记录已不存在，请刷新',
    'no rec': '库中还没有这条记录，请稍后再改',
    'bad rec': '该格指向的记录不合法',
    'bad path': '该格指向的字段不合法',
    'too many builds': '库中配装数量异常，请联系超级管理员',
    'bad doc': '文档标识不合法',
    'bad text': '改动文本超过长度限制',
    'bad blk': '行号不合法',
    'bad cell': '格号不合法',
    'bad op': '不支持的编辑操作',
    'bad cols': '表格列数或格式与表头不一致',
    'bad reorder': '调序或加枪格式不合法',
    'empty forbidden': '该字段为必填或受合并行约束，不能清空或直接删除',
    stale: '这一处的原文已变更或无法唯一定位，请刷新页面',
    'bad action': '请求动作不合法',
    'bad batch': '批次数量过多或为空',
    'bad landed': '同步摘要不合法',
    'bad operation': '操作参数不合法',
    'operation mismatch': '操作状态不一致',
    'stale operation': '操作序号已过期，请刷新',
    'bad lv': '级别不合法',
    'bad uid': 'UID 不能为空',
    'bad name': '名称不能为空',
    'bad heading': '标题级别或结构不合法',
    'bad baseOk': '状态校验参数不合法',
    'bad kind': '记录类型不合法',
    'too many submissions': '投稿数量超过单次上限',
    'bad slots': '光尘轮换槽位格式不合法',
    'bad adaSlots': '艾达-1 轮换槽位格式不合法',
    'bad kyber': '仄轮换数据格式不合法',
    'missing BUNGIE_API_KEY': '未配置 Bungie API 密钥',
    'server error': '服务端异常，请稍后重试'
  }

  function isAdminPage () {
    if (typeof document !== 'undefined' && document.getElementById && document.getElementById('gate')) return true
    if (typeof location !== 'undefined' && location && typeof location.pathname === 'string'
      && /(?:^|\/)admin(?:\/|$)/.test(location.pathname)) return true
    return false
  }

  function say (e) {
    var m = (e && e.message) || ''
    if (m === 'forbidden') {
      tok(null)
      if (isAdminPage()) {
        setTimeout(function () { location.reload() }, 1500)
        return MSG.forbidden
      }
      return '登录已过期，请在新标签页前往编辑台重新登录后重试'
    }
    return MSG[m] || m || '未知错误'
  }

  function slotOf (md) { return B().isSet(md) ? 'set' : 'one' }

  function formSrc (kind) {
    return kind === 'set' ? 'builds/new/set/index.html' : 'builds/new/index.html'
  }

  function readForm (w) {
    try {
      var md = w.starsideForm.read()
      return /^#\s+\S/.test(md) ? md : null
    } catch { return null }
  }

  async function mountForm (w, md, reviewer, onSkip) {
    if (w.starsideFormReady) await w.starsideFormReady
    if (!w.starsideForm) throw new Error('填表页未就绪')
    if (w.starsideForm.review) w.starsideForm.review(reviewer)
    var skip = w.starsideForm.load(md) || []
    mountForm.lastSkip = skip
    if (typeof onSkip === 'function') onSkip(skip)
    var send = w.document.getElementById('send')
    if (send) send.remove()
    return readForm(w)
  }
  mountForm.lastSkip = []

  function authDenied (status) {
    return status === 400 || status === 401 || status === 403
  }

  var API = 'https://dea-mods-d1g0j2rile2323f73.service.tcloudbase.com/api'
  var AUTH = 'https://dea-mods-d1g0j2rile2323f73.api.tcloudbasegateway.com'

  function tokenExpired (t) {
    if (!t || typeof t !== 'string') return false
    var parts = t.split('.')
    if (parts.length !== 3) return false
    try {
      var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      while (b64.length % 4) b64 += '='
      var json = typeof atob === 'function'
        ? atob(b64)
        : (typeof Buffer !== 'undefined' ? Buffer.from(b64, 'base64').toString('utf8') : '')
      var payload = JSON.parse(json)
      return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now() + 60e3
    } catch {
      return false
    }
  }

  function parseJson (r) {
    return r.json().then(function (j) {
      return { ok: r.ok, status: r.status, j: j }
    }, function () {
      return { ok: r.ok, status: r.status, j: null }
    })
  }

  function auth (path, body) {
    return fetch(AUTH + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(parseJson).then(function (x) {
      if (!x.ok) {
        var e = new Error((x.j && (x.j.error_description || x.j.error)) || ('HTTP ' + x.status))
        e.denied = authDenied(x.status)
        throw e
      }
      if (!x.j) throw new Error('HTTP ' + x.status)
      return x.j
    })
  }

  var renewing = null
  function refresh () {
    if (renewing) return renewing
    var rt = localStorage.getItem('sa_rt')
    if (!rt) return Promise.reject(new Error('forbidden'))
    renewing = auth('/auth/v1/token', { grant_type: 'refresh_token', refresh_token: rt })
      .then(function (j) {
        renewing = null
        if (!j || !j.access_token) {
          if (localStorage.getItem('sa_rt') !== rt) return
          throw new Error('登录状态刷新失败')
        }
        if (localStorage.getItem('sa_rt') !== rt) return
        tok(j)
      }, function (e) {
        renewing = null
        if (localStorage.getItem('sa_rt') !== rt) return
        throw e.denied ? new Error('forbidden') : e
      })
    return renewing
  }

  function call (a, body, retry) {
    var t = tok()
    if (!retry && tokenExpired(t) && localStorage.getItem('sa_rt')) {
      return refresh().then(function () { return call(a, body, 1) })
    }
    return fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t },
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

  function decodeGzText (buf) {
    var head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength))
    if (head.length < 2 || head[0] !== 0x1f || head[1] !== 0x8b) {
      return Promise.resolve(new TextDecoder().decode(buf))
    }
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new Error('浏览器不支持 DecompressionStream'))
    }
    return new Response(
      new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text()
  }

  function loadGzJson (url, ver) {
    var req = ver && String(url).indexOf('?') < 0 ? url + '?v=' + encodeURIComponent(String(ver)) : url
    if (typeof window !== 'undefined' && window.starsideBoot) {
      if (typeof window.starsideBoot.load === 'function') {
        return window.starsideBoot.load(url, ver || '')
      }
      if (typeof window.starsideBoot.loadGz === 'function') {
        return window.starsideBoot.loadGz(req)
      }
    }
    if (typeof fetch !== 'function') {
      return Promise.reject(new Error('fetch unavailable'))
    }
    return fetch(req).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status)
      return r.arrayBuffer()
    }).then(decodeGzText).then(function (txt) {
      return JSON.parse(txt)
    })
  }

  var termsPromise = null
  function wantTerms (here) {
    if (typeof window !== 'undefined' && window.starsideTerms && Array.isArray(window.starsideTerms.terms)) {
      return Promise.resolve(window.starsideTerms)
    }
    if (!termsPromise) {
      var url = (here || '') + 'admin/terms.json.gz'
      var ver = (typeof window !== 'undefined' && window.starsideTermsVer) || ''
      termsPromise = loadGzJson(url, ver).then(function (res) {
        var data = (res && res.data && typeof res.data === 'object') ? res.data : res
        if (!data || !Array.isArray(data.terms)) {
          termsPromise = null
          throw new Error('词表格式错误')
        }
        if (typeof window !== 'undefined') window.starsideTerms = data
        return data
      }, function (err) {
        termsPromise = null
        throw err
      })
    }
    return termsPromise
  }

  var api = { API: API, AUTH: AUTH, tok: tok, MSG: MSG, say: say, authDenied: authDenied,
              tokenExpired: tokenExpired, auth: auth, refresh: refresh, call: call,
              loadGzJson: loadGzJson, wantTerms: wantTerms,
              lint: lint, slotOf: slotOf, formSrc: formSrc, readForm: readForm,
              mountForm: mountForm }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.starsideShared = api
})()
