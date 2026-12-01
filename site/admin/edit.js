// 就地编辑：登录之后在站内页面上直接点、直接改。站头最右端那一枚「编辑」是入口。
//
// 由 shell.EDIT 那一行引子拉进来——**有令牌才拉**，没登录的读者只多下那一行。
// 两条路，由 <main> 的 data-kind 分：
//
//   doc（资料页，缺省）  逐格改。定位靠生成器戳的 data-b（源稿行号），格号用
//                        DOM 的 cellIndex 现取；提交一处落一条待审，走 chg。
//                        主键页上来自记录的那几段戴 data-e，改的是记录上的一格
//                        （记录 + 字段路径），出处表在同目录的 edit.json 里。
//   build（配装详情页）  整篇替换。配装页没有 data-b，逐格无从落脚也无从校验，
//                        所以开一层遮罩载填表页，保存走 bsave。
//
// 这一份只负责「改哪一处、改成什么」；落盘、构建与部署仍在本机（tools/sync.py）。
;(function () {
  'use strict'

  var API = 'https://dea-mods-d1g0j2rile2323f73.service.tcloudbase.com/api'
  var main = document.querySelector('main[data-src]')
  if (!main) return                     // 没戴标记的页面（首页、索引页、填表页）不管

  var DOC = main.getAttribute('data-src')
  // 给编辑者看的这一页叫什么：页面标题，不是 docs/boss-hp 这种源稿编号。
  function titleOf () {
    var h1 = document.querySelector('main h1, .page-head h1')
    return (h1 && h1.textContent.trim()) || DOC
  }
  // 'doc'（缺省）逐格改，'build' 整篇替换。判据写在产出的 <main> 上，不靠猜路径：
  // 配装页没有 data-b，逐格那条路在它身上无从落脚。
  var KIND = main.getAttribute('data-kind') || 'doc'
  var PAGE_HASH = main.getAttribute('data-src-hash') || ''
  // 主键页：表格与记录那几段的正文在实体层的记录上，源稿里只有主键。页面上的
  // data-b 是展开之后的行号，与库里那份骨架对不上，所以散文一律按原文认，不信行号。
  var KEYS = DOC.indexOf('keys/') === 0
  var HERE = document.querySelector('link[href$="assets/site.css"]')
    .getAttribute('href').replace('assets/site.css', '')

  // buildBase 只有配装那条路用：刚灌完时填表页读回来的样子，脏判据比的就是它。
  // map 是本页的出处表（edit.json），recNow 是库里比页面新的那几条记录：{_id: {flat, by}}。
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

  // ── 后端 ───────────────────────────────────────────────────────────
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
      // 与编辑台同一条：只有令牌那一类才值得换一张再打，权限不足回的是另一个词。
      if (j && j.error === 'forbidden' && !retry) {
        return refresh().then(function () { return call(a, body, 1) })
      }
      if (j && j.error) throw new Error(j.error)
      if (!x.ok || !j) throw new Error('HTTP ' + x.status)
      return j
    })
  }

  // 与编辑台的 refresh() 同一套规则：认证服务拒了才报 forbidden（say() 据此清令牌），
  // 断网原样抛出；同一页并发共用一次刷新；sa_rt 已被别的标签页换掉时用那一张。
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

  // 闸门词表与那几条纯函数在编辑台那两份文件里，**开编辑态时才拉**：
  // terms.js 一份 104 KB，挂在每个资料页的首屏上不成立。
  function script (src) {
    return new Promise(function (ok, no) {
      var s = document.createElement('script')
      s.src = HERE + src
      s.onload = ok
      s.onerror = function () { no(new Error('载入失败：' + src)) }
      document.head.appendChild(s)
    })
  }

  /* 两条编辑路都要先把共用模块拉进来：按各自全局对象检查缺失项再并行加载，
     避免单个脚本失败时残留全局对象毒化后续重试。 */
  function needShared () {
    var need = []
    if (!window.starsideDialect) need.push(script('admin/dialect.js'))
    if (!window.starsideSource) need.push(script('builds/source.js'))
    if (!window.starsideShared) need.push(script('admin/shared.js'))
    return need.length ? Promise.all(need) : Promise.resolve()
  }

  // **词表不进「开编辑态」这条关键路径。**它 104 KB，只有闸门提示与调色板用得上；
  // 进编辑态之后空闲预取，点开某一块时若还没到就等它一次，到了再把调色板与提示
  // 补上。预览不等它——dialect 的 paint() 只认花括号，不查词表——所以改完当场就看得见渲染
  // 的样子；提示晚到不影响判断，它本来就是提示不拦截，真闸门在本机那套 Python。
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

  // ── 源稿定位 ───────────────────────────────────────────────────────
  // 切格走 admin/dialect.js：源稿方言在 JS 这一侧只有那一份定义。
  function cellSpans (line) { return window.starsideDialect.cellSpans(line) }

  // 元素 → 它占源稿的 [首行, 末行]。进编辑态时解一次。
  var LINES = new Map()

  // **产出里的 data-b 是增量**（见 markup.delta_bmarks）：文档顺序里行号单调递增，
  // 绝对值是一串互不相同的四位数、gzip 压不动，差值多在个位数、大量重复，神器模组
  // 页因此省下 2 KB gzip。按文档顺序累加还原；区间写成「差+跨度」。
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

  // ── 记录上的一格 ───────────────────────────────────────────────────
  // 元素 → 它指的出处序号（几段拼成的一格有几个）。**产出里新出处写成空串**，
  // 即「已出现的最大号 + 1」，指回前面某一处的才写号（见 tools/editmap.py 的 seal()）。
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

  // 出处表只在编辑态才要，读者不下载。RecPack 页直接从 starsideEngine.editMap() 取；
  // 静态页与出处表同一次构建产出、同一次部署，每次重新验一遍避免拿到旧版。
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

  // 出处 i 此刻的文字：库里比页面新就取库里的，否则就是构建时那一份。
  function recNow (i) {
    var e = S.map.e[i]
    var now = S.recNow[e[0]]
    if (!now) return e[2]
    return Object.prototype.hasOwnProperty.call(now.flat, e[1]) ? now.flat[e[1]] : ''
  }

  // 这一格有没有待审或待上站的改动。待审按记录与路径认，与从哪一页提的无关。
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

  // 一个块占源稿的哪几行。**多行段落是区间**，只取首行会让人改了一段却只落下第一行。
  // **没有 data-b 的 <tr> 就是上一行 +1**——生成器只在这条成立时才省掉标记，
  // 行组分界行（|---|）占一行却不出 <tr>，它后面那行照旧带号。
  function lineOf (node) {
    return LINES.get(node) || null
  }

  // 点中的东西在源稿里是哪一处。cell 为 -1 即整块。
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
      // **合并行没有 <th scope="row">**，cellIndex 整体前移一位，补回来。
      // 判据与列组隐藏那两条规则同源：body 里首格是 <td> 的行就是合并行。
      var shift = tr.parentElement.tagName === 'TBODY'
        && tr.firstElementChild.tagName === 'TD' ? 1 : 0
      return span ? { blk: span[0], end: span[0], cell: td.cellIndex + shift } : null
    }
    // 横幅行整块改：源稿写成 | == 组名 == |，那两个 == 是标记不是内容，
    // 按格给会让人以为可以把它删掉。
    var b = node.closest('[data-b]')
    if (!b) return null
    var s2 = lineOf(b)
    return s2 ? { blk: s2[0], end: s2[1], cell: -1 } : null
  }

  // 原坐标只描述已部署页面；只有 hash 相等时才可直接读当前源稿。
  function textAt (at) {
    var line = S.lines[at.blk]
    if (line == null || at.end >= S.lines.length) return null
    if (at.cell < 0) return S.lines.slice(at.blk, at.end + 1).join('\n')
    var sp = cellSpans(line)
    return sp && sp[at.cell] ? line.slice(sp[at.cell][0], sp[at.cell][1]) : null
  }

  // 页面与源稿共用这把尺子；千位逗号由生成器添加，图标不提供文字身份。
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

  // 永远读涂色前的 HTML，不把「新值 + 旧值 + 发起人」拿去定位。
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

  // 只剥这个节点类型的结构前缀。未知形状不拿旧行号兜底。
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

  // 边界也须相同：两行段落不能认领三行段落中恰好相等的前两行。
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

  // 提案必须凭 before 唯一认领页面原文；坐标相等本身不能认领另一格。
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

  // 把一段源稿渲染成页面上那个样子。**这是近似**：真正的渲染在
  // convert-doc.py 的 inline(rich=True) 里，浏览器里搬不动全套，只补格子里真会
  // 出现的那四样——换行（\\ 与 \n）、图标、链接、粗体。着色走 dialect.js 的 paint()，
  // 与 markup.inline() 同一条规则。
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

  // 源稿与编辑框之间的换行互转：编辑框里一律用真换行（回车即换行、空行即分段），
  // 导出时按目标落回源稿语法（表格与记录单格回 \\，记录段落保留 \n，散文清掉误敲的 \\）。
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

  // ── 编辑态 ─────────────────────────────────────────────────────────
  var TARGET = 'main [data-b]'

  // 按源稿定位的那些块。戴着 data-e 的、以及被它包着或包着它的不算：那一处
  // 的文字在记录上，走 recTargets()。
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
    // 省掉 data-b 的那些 <tr>（连号）也要能点
    document.querySelectorAll('main table tr:not([data-b])').forEach(function (n) {
      n.querySelectorAll('td, th').forEach(function (c) { out.push(c) })
    })
    return out.filter(function (n) { return !n.closest('[data-e]') && !n.querySelector('[data-e]') })
  }

  function recTargets () {
    return Array.from(ORIGIN.keys())
  }

  // 编辑态下哪些块点得开。主键页上源稿里找不到原文的那些（行标题、从主键现算的
  // 列）不挂：点了也只能报「无法定位」。
  function editable () {
    var doc = targets()
    if (KEYS) doc = doc.filter(function (n) { return resolve(n) })
    return doc.concat(recTargets())
  }

  var ORIG = new Map()          // 涂色之前那一格原样的 HTML，退出编辑态时还回去
  var HID = []                  // 同一个字段切成几段时，涂色把新值写进第一段，其余几段收起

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
      // **新值换进原位，旧值紧随其后。**旧值直接用页面上原本那一份——它是生成器
      // 渲染的，忠实；新值只能在浏览器里近似渲染。两半因此都是渲染态，能直接比，
      // 一边源稿一边成品是看不出改了什么的。
      // 表格里落成下一行：列宽被 table-layout: fixed 钉死，左右并排会把两半各压成
      // 半列宽；别处行内跟随。
      var was = el('span', 'se-was')
      var old = el('s')
      old.innerHTML = ORIG.get(node)
      was.appendChild(old)
      // 谁改的落成一枚小标签，不写成正文——**不写「原为」二字**，划掉那一道已经
      // 说完了。标签走 --font-disp 加字距、压暗、靠右，与正文明显不是一路：一页改
      // 十处时十个名字排在句子里是噪声，而要看时它还在。
      was.appendChild(el('span', 'se-by',
        (p.by || '?') + (p.ok === 1 ? ' · 待上线' : '')))
      node.innerHTML = show(p.after)
      node.appendChild(was)
    })
    if (S.map) recShade()
  }

  /* 记录那几格的涂色。一格只指一个字段时与源稿那一路同一种读法：新值换进原位，
     旧值划掉跟在后面。**同一个字段切成几段**（一段说明画成几个 <p>）时新值整段
     写进第一段，其余几段收起，不然每一段都各摆一遍整段新文。一格指几个字段
     （两位作者在同一栏的推荐）时原样留着，把有改动的那几个字段的新值排在后面。 */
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

  // ── 就地那个小框 ───────────────────────────────────────────────────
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

    // 这一处已经有我自己的待审时，接着那一版改——不然会从旧文重新起手，
    // 把自己刚提的那一下顶掉。别人的那一版不接：那是他的稿子。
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

    // **改完先看渲染出来的样子再提交。**{res|90% 减伤} 少一个花括号、token 写错一个
    // 字母，在源稿里眼睛查不出来，渲染一遍当场就露。
    var prev = el('div', 'se-prev')
    box.appendChild(prev)

    var pal = el('div', 'se-pal')
    box.appendChild(pal)
    var palette = function () {
      pal.textContent = ''
      Object.keys(terms().tokens).sort().forEach(function (cls) {
        var b = el('button', cls, cls)
        b.type = 'button'
        // 芯片要自己 preventDefault，否则按下去先让 textarea 失焦、选区没了。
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

    // G6「该着色的都着了」按页判，与 items.pages() 同一份范围（terms.js 的 g6）。
    // **表头行与行标题那一格跳过**：列名与行的身份已有结构身份，照 items.hits_in()
    // 的六处跳过原样搬——少一条就满屏误报。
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
      // 「该着色」是提示不是错，压暗一档排在错误后面
      r.warns.forEach(function (x) { notes.appendChild(el('li', 'warn', x)) })
      // 闸门是提示不是拦截（真闸门是本机那套 Python），但有错时把按钮上的字换掉，
      // 别让人一路点过去。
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

  /* 记录上的一格（或几格）。底稿是那一格此刻的文字：库里比页面新就取库里的。
     一处拼了几个字段（异域说明、两位作者同一栏）时一个字段一个框，各自提交。
     竖线由云函数按那一格的原文挡，与在哪一页提交无关。 */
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
      // 页面上显示的是官方描述、记录上还没有站内说明的那一格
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
      // 一格一条待审，逐个提交：一条失败时前面几条已经进了队列，照实说出来。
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

  // 选中文字 → 点芯片 → 包成着色标记；选中的整段已经是一个标记就取消。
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

  // ── 装载 ───────────────────────────────────────────────────────────
  function reload () {
    // **一发拿回正文、hash 与待审。**
    // **页面上那份 hash 与库里相等就没有待上站的改动**，一处都不必比；
    // 不等才把已通过的那些取回来认出「这一格站上还是旧的」，由后端一并判。
    // 主键页另带出处表里每条记录构建时的 hash，库里不同的那几条整条带回来。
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
    // RecPack 窗口水合完成前 data-b / data-e 尚不完整；先等全量水合再 decode()。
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

  /* ── 配装页那条：整篇替换 ────────────────────────────────────────────
     配装页没有 data-b（逐字保真闸门也不覆盖它），逐格改无从落脚也无从校验，
     所以这一条走填表页整篇替换——与审核台详情格里那一套是同一个动作、同一个落点
     （bsave），不新开一条状态流，也只处理已经上站的那些。

     **底稿从库里现拉，不拿页面上那份 `<pre id="src">`**：它是 markup.uncolor()
     剥过着色标记的（「复制配装」要的是能粘回配装工具的纯文本），拿它当底稿存回去，
     整套配装的着色会被洗掉。现拉走 pend 带 md 那一路，不新增接口：它本来就把正文
     与 hash 一并带回，代价只是顺带跑一次对配装恒为空的待审查询。 */
  var pane = null

  // 读法与审核台那条共用 shared.js 的 readForm()：脏判据两边比的必须是同一种读回来
  // 的样子，抄第二份就会漂。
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
    // 名字直接取页面上那个 h1，不另写一份解析：屏幕上写着什么，这里就写什么。
    var h1 = document.querySelector('.build-head h1')
    bar.appendChild(el('span', 'se-build-id',
      '编辑《' + ((h1 && h1.textContent.trim()) || DOC) + '》'))
    var msg = el('p', 'se-build-tip')
    if (S.me.lv >= 2) {
      // 素 .op，不挂 .go：go 是「通过」那一档的绿，而这一枚只是存一版，状态不动。
      // （.op.go 那条规则也只在 admin/style.css 里，配装页根本不引它。）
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
          // 与审核台同一张 MSG：同一个 bsave，两条路不该一边中文一边 no permission。
          msg.textContent = '保存失败：' + window.starsideShared.say(e)
        })
      }
      bar.appendChild(keep)
    } else {
      // lv 1 照样载得进可改的填表页，不说这一句，人在表里改半天找不到保存。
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
    // 地址与灌入都走 shared.js 那一份：review() 排在 load() 之前、基线取归一化之后
    // 读回来的那一份，两条规矩写在那里一处。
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
    // **两件一起等**：底稿那一发不依赖编辑台那两份脚本，串起来就是白等一段——
    // 90 KB 的脚本与一次云函数往返里较短的那一段，冷启时是几百毫秒，而 iframe
    // 要等两边都落地才开载。
    return Promise.all([needShared(), call('pend', { doc: DOC, md: 1 })])
      .then(function (r) {
        S.loading = false
        var got = r[1]
        if (!got.md) throw new Error('当前页面暂不支持在线编辑（尚未收录），请联系超级管理员')
        S.buildHash = got.hash || ''
        buildPane(chip, got.md)
      })
      /* **收尾用 .catch，不用 .then 的第二个参数。**那一份只接前一环的失败，
         接不住成功回调自己抛的——chip 会永远停在「载入中…」，控制台外一声不响。 */
      .catch(function (e) {
        S.loading = false
        chip.textContent = '编辑'
        // 走 say() 要 shared.js 已经在手里；载它那一步自己失败时退回原话。
        alert('进入编辑失败：'
          + (window.starsideShared ? window.starsideShared.say(e) : e.message))
      })
  }

  function boot (me) {
    if (!me.lv) return                  // 登录了但不在白名单，页面上什么都不加
    S.me = me

    var css = document.createElement('link')
    css.rel = 'stylesheet'
    css.href = HERE + 'admin/edit.css'
    document.head.appendChild(css)

    var chip = el('button', 'toggle se-chip', '编辑')
    chip.type = 'button'
    // 资料页与配装页共用这一枚与它的位置（.se-chip 那条 margin-left: auto 把它推到
    // 站头最右端），点下去分两条路：资料页逐格改，配装页整篇替换。
    chip.onclick = KIND === 'build'
      ? function () { void buildOpen(chip) }
      : function () { void toggle(chip) }
    // 通往审核台的那条边。编辑态里发现一处该改、想顺手看看别人提了什么时，
    // 不必回首页再找入口。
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
      // 编辑态下正文里的链接不跳走——点它是要改那一格，不是要去别的页面。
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

  call('me').then(boot, function () { /* 令牌过期就当没登录，页面照常 */ })
})()
