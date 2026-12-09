;(function () {
  'use strict'

  var STORAGE_KEY = 'sa_studio_drafts_v1'
  var MAX_BATCH = 30
  var PERK_PATH_RE = /\/(barrel|magazine|perk1|perk2|origin|masterwork)$/
  var KEY_ROW_RE = /^(?:(?:perk|trait|stat|set):)?\d+(?: (?:(?:perk|trait|stat|set):)?\d+)* {2}\S/
  var CARD_LINE_RE = /^卡片：[\w-]+(?:、[\w-]+)*$/

  var DEFAULT_PALETTE_GROUPS = [
    {
      id: 'el',
      label: '元素与减益',
      items: [
        ['el-solar', '烈日', '元素'],
        ['deb-solar', '灼烧/点燃', '烈日减益'],
        ['el-arc', '电弧', '元素'],
        ['deb-arc', '震颤/致盲', '电弧减益'],
        ['el-void', '虚空', '元素'],
        ['deb-void', '虚弱/压制', '虚空减益'],
        ['el-stasis', '冰影', '元素'],
        ['deb-stasis', '冻结/减速', '冰影减益'],
        ['el-strand', '缚丝', '元素'],
        ['deb-strand', '割裂/瓦解', '缚丝减益'],
        ['el-kinetic', '动能', '元素'],
        ['el-prismatic', '棱镜/超凡', '元素']
      ]
    },
    {
      id: 'gear',
      label: '装备与词条',
      items: [
        ['exotic', '异域装备', '金装/专属'],
        ['perk', '武器 Perk', '特性名'],
        ['art-perk', '神器模组', '赛季神器'],
        ['enh', '强化数值', '强化效果'],
        ['kind', '武器类别', '传说/类别'],
        ['ammo-special', '特殊弹药', '绿弹'],
        ['ammo-heavy', '威能弹药', '紫弹']
      ]
    },
    {
      id: 'mech',
      label: '机制与增益',
      items: [
        ['buff', '增益 Buff', '正面状态'],
        ['debuff', '减益', '负面限定'],
        ['orb', '能量球/超能', '超能资源'],
        ['stack', '精准/层数', '叠层与精准'],
        ['armor-charge', '护甲充能', '充能消耗'],
        ['pickup', '元素拾取物', '拾取物'],
        ['health', '生命/治疗', '血量回复'],
        ['enemy', '战斗人员', '敌方/勇士']
      ]
    },
    {
      id: 'page',
      label: '血条与本页专属',
      items: [
        ['bar-red', '红血', '普通怪'],
        ['bar-orange', '橙血', '精英/守护者'],
        ['bar-yellow', '黄血首领', '首领/初级首领'],
        ['pvp', 'PvP 数值', '熔炉数值'],
        ['unsure', '待测数值', '[?]'],
        ['note', '注解说明', '限制/备注'],
        ['na', '无数值', '— / 未测']
      ]
    }
  ]

  var EXTRA_LABELS = {
    amp: ['易伤', '首领易伤'],
    res: ['减伤', '首领减伤'],
    act: ['日志类型', '新增/改动/订正'],
    term: ['术语', '专有名词']
  }

  var TOKEN_LABEL = {}
  var TOKEN_ORDER = {}
  var _tokSeq = 0
  DEFAULT_PALETTE_GROUPS.forEach(function (g) {
    g.items.forEach(function (it) {
      TOKEN_LABEL[it[0]] = it[1]
      TOKEN_ORDER[it[0]] = _tokSeq++
    })
  })
  Object.keys(EXTRA_LABELS).forEach(function (k) { TOKEN_LABEL[k] = EXTRA_LABELS[k][0] })

  var IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')
  var GRIP_SVG = '<svg class="se-ro-grip" width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">'
    + '<circle cx="3" cy="3" r="1.2"/><circle cx="7" cy="3" r="1.2"/>'
    + '<circle cx="3" cy="7" r="1.2"/><circle cx="7" cy="7" r="1.2"/>'
    + '<circle cx="3" cy="11" r="1.2"/><circle cx="7" cy="11" r="1.2"/></svg>'

  function escHtml (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function escRx (s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  function safeUrl (raw) {
    var u = String(raw || '').trim()
    if (!u || /["'<>\\]/.test(u) || u.startsWith('//')) return ''
    for (var i = 0; i < u.length; i++) {
      var code = u.charCodeAt(i)
      if (code <= 0x20 || code === 0x7f) return ''
    }
    var noEnt = u.replace(/&[#a-z0-9]+;?/gi, '')
    var head = noEnt.split(/[/?#]/, 1)[0]
    if (head.indexOf(':') !== -1 && !/^https?:$/i.test(head)) return ''
    return u
  }

  var GEAR_ICON_RE = /(?:^|\/)assets\/icons\/([0-9a-f]{32})\.webp$/i

  function classifyImgSrc (rawSrc) {
    var s = String(rawSrc || '').trim()
    var m = GEAR_ICON_RE.exec(s)
    if (m) return { kind: 'gear', hash: m[1].toLowerCase() }
    return { kind: 'locked', hash: '' }
  }

  function buildGearIconSrc (iconHash, here) {
    var h = String(iconHash || '').trim().toLowerCase()
    if (!/^[0-9a-f]{32}$/.test(h)) return ''
    return (here || '') + 'assets/icons/' + h + '.webp'
  }

  function resolveImgUrl (raw, here) {
    var safe = safeUrl(raw)
    if (!safe) return ''
    if (here && !/^(?:https?:|\/|\.\.?\/)/i.test(safe)) {
      if (/^(?:assets|elements|raid-guides|armor-sets|rotation)\//.test(safe)) return here + safe
    }
    return safe
  }

  function scanMarks (text) {
    if (typeof window !== 'undefined' && window.starsideDialect && typeof window.starsideDialect.scan === 'function') {
      return window.starsideDialect.scan(text)
    }
    var out = []
    var re = /\{([\w-]+)\||[{}|]/g
    var depth = 0
    var m
    while ((m = re.exec(text))) {
      var kind
      if (m[1] !== undefined) { kind = 'open'; depth++ }
      else if (m[0] === '{') kind = 'bare'
      else if (m[0] === '}') { if (depth) { kind = 'close'; depth-- } else kind = 'stray' }
      else if (depth) continue
      else kind = 'pipe'
      out.push({ at: m.index, end: re.lastIndex, kind: kind, token: m[1] })
    }
    return out
  }

  function findMatchingBrace (text, openEnd) {
    var depth = 1
    var i = openEnd
    while (i < text.length) {
      if (text.charCodeAt(i) === 123) {
        var om = /^\{([\w-]+)\|/.exec(text.slice(i))
        if (om) {
          depth++
          i += om[0].length
          continue
        }
      } else if (text.charCodeAt(i) === 125) {
        depth--
        if (depth === 0) return i
      }
      i++
    }
    return -1
  }

  function findLinkClose (text, start) {
    var depth = 1
    var i = start + 1
    while (i < text.length) {
      var ch = text.charAt(i)
      if (ch === '[') depth++
      else if (ch === ']') {
        depth--
        if (depth === 0) {
          if (text.charAt(i + 1) !== '(') return null
          var closeParen = text.indexOf(')', i + 2)
          if (closeParen < 0) return null
          return { labelEnd: i, urlStart: i + 2, end: closeParen + 1 }
        }
      } else if (ch === '\n') {
        return null
      }
      i++
    }
    return null
  }

  function parseInline (text, opts, insideTok, allowWholeNest) {
    var s = String(text == null ? '' : text)
    var forEditor = Boolean(opts && opts.forEditor)
    var here = (opts && opts.here) || ''
    var out = ''
    var i = 0
    while (i < s.length) {
      var ch = s.charAt(i)
      if (ch === '{') {
        var om = /^\{([\w-]+)\|/.exec(s.slice(i))
        if (om) {
          var closeAt = findMatchingBrace(s, i + om[0].length)
          if (closeAt >= 0) {
            var tok = om[1]
            var innerRaw = s.slice(i + om[0].length, closeAt)
            var isWhole = !insideTok && allowWholeNest && i === 0 && closeAt === s.length - 1 && /\{[\w-]+\|/.test(innerRaw)
            var inner = parseInline(innerRaw, opts, !isWhole, false)
            if (insideTok) {
              out += inner
            } else {
              out += forEditor
                ? '<span class="se-tok ' + escHtml(tok) + '" data-tok="' + escHtml(tok) + '"'
                  + (isWhole ? ' data-whole="1"' : '') + '>' + inner + '</span>'
                : '<span class="' + escHtml(tok) + '">' + inner + '</span>'
            }
            i = closeAt + 1
            continue
          }
        }
      }
      if (ch === '!' && s.slice(i, i + 4) === '![](') {
        var imgEnd = s.indexOf(')', i + 4)
        if (imgEnd > i + 4) {
          var rawSrc = s.slice(i + 4, imgEnd)
          var imgUrl = resolveImgUrl(rawSrc, here)
          if (imgUrl) {
            if (forEditor) {
              var imgInfo = classifyImgSrc(rawSrc)
              if (imgInfo.kind === 'gear') {
                out += '<span class="se-img-chip se-img-gear" contenteditable="false" data-src="' + escHtml(rawSrc)
                  + '" data-ico-hash="' + escHtml(imgInfo.hash)
                  + '" title="点击替换装备图标"><img src="' + escHtml(imgUrl) + '" alt=""></span>'
              } else {
                out += '<span class="se-img-chip se-img-locked" contenteditable="false" data-src="' + escHtml(rawSrc)
                  + '" data-img-lock="1" title="页面私有图标（已锁定防误删）"><img src="' + escHtml(imgUrl) + '" alt=""></span>'
              }
            } else {
              out += '<img class="se-inline-ico" src="' + escHtml(imgUrl) + '" alt="">'
            }
            i = imgEnd + 1
            continue
          }
        }
      }
      if (ch === '[') {
        var lk = findLinkClose(s, i)
        if (lk) {
          var rawHref = s.slice(lk.urlStart, lk.end - 1)
          var hrefSafe = safeUrl(rawHref)
          if (hrefSafe) {
            var labelHtml = parseInline(s.slice(i + 1, lk.labelEnd), opts, insideTok, false)
            out += '<a href="' + escHtml(hrefSafe) + '" data-href="' + escHtml(rawHref)
              + '" target="_blank" rel="noopener">' + labelHtml + '</a>'
            i = lk.end
            continue
          }
        }
      }
      if (ch === '*' && s.charAt(i + 1) === '*') {
        var bEnd = s.indexOf('**', i + 2)
        if (bEnd > i + 2 && s.slice(i + 2, bEnd).indexOf('\n') < 0) {
          out += '<strong>' + parseInline(s.slice(i + 2, bEnd), opts, insideTok, false) + '</strong>'
          i = bEnd + 2
          continue
        }
      }
      if (ch === '~' && s.charAt(i + 1) === '~') {
        var sEnd = s.indexOf('~~', i + 2)
        if (sEnd > i + 2 && s.slice(i + 2, sEnd).indexOf('\n') < 0) {
          out += '<s>' + parseInline(s.slice(i + 2, sEnd), opts, insideTok, false) + '</s>'
          i = sEnd + 2
          continue
        }
      }
      if (ch === '\\' && s.charAt(i + 1) === '\\') {
        out += forEditor ? '<br data-raw="\\\\">' : '<br>'
        i += 2
        continue
      }
      if (ch === '\r' && s.charAt(i + 1) === '\n') {
        out += forEditor ? '<br data-raw="\n">' : '<br>'
        i += 2
        continue
      }
      if (ch === '\n') {
        out += forEditor ? '<br data-raw="\n">' : '<br>'
        i += 1
        continue
      }
      out += escHtml(ch)
      i += 1
    }
    return out
  }

  function dialectToRichHtml (md, opts) {
    if (!md) return ''
    return parseInline(md, Object.assign({ forEditor: true }, opts || {}), false, true)
  }

  function dialectToDisplayHtml (md, opts) {
    if (!md) return ''
    return parseInline(md, Object.assign({ forEditor: false }, opts || {}), false, true)
  }

  function serializeNode (node, lineBreak, insideTok) {
    if (!node) return ''
    if (node.nodeType === 3) {
      return String(node.nodeValue || '').replace(/\u200B/g, '')
    }
    if (node.nodeType !== 1) return ''
    var tag = String(node.tagName || '').toUpperCase()
    if (tag === 'BR') {
      var raw = node.getAttribute && node.getAttribute('data-raw')
      return raw != null && raw !== '' ? raw : lineBreak
    }
    var cls = (node.getAttribute && node.getAttribute('class')) || ''
    if ((node.classList && node.classList.contains('se-img-chip')) || /\bse-img-chip\b/.test(cls)) {
      var src = node.getAttribute('data-src') || ''
      return src ? '![](' + src + ')' : ''
    }
    var walkKids = function (nested) {
      var res = ''
      var kids = node.childNodes || []
      for (var k = 0; k < kids.length; k++) res += serializeNode(kids[k], lineBreak, nested)
      return res
    }
    var tok = node.getAttribute && node.getAttribute('data-tok')
    if (tok) {
      var isWhole = !insideTok && node.getAttribute('data-whole') === '1'
      var innerTok = walkKids(!isWhole)
      if (!innerTok) return ''
      return insideTok ? innerTok : '{' + tok + '|' + innerTok + '}'
    }
    if (tag === 'STRONG' || tag === 'B') {
      var innerB = walkKids(insideTok)
      return innerB ? '**' + innerB + '**' : ''
    }
    if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') {
      var innerS = walkKids(insideTok)
      return innerS ? '~~' + innerS + '~~' : ''
    }
    if (tag === 'A') {
      var href = (node.getAttribute('data-href') || node.getAttribute('href') || '').trim()
      var innerA = walkKids(insideTok)
      return href && innerA ? '[' + innerA + '](' + href + ')' : innerA
    }
    if (tag === 'DIV' || tag === 'P') {
      var kids2 = node.childNodes || []
      if (kids2.length === 1 && kids2[0].nodeType === 1 && String(kids2[0].tagName || '').toUpperCase() === 'BR'
          && !(kids2[0].getAttribute && kids2[0].getAttribute('data-raw'))) {
        return lineBreak
      }
      return lineBreak + walkKids(insideTok)
    }
    return walkKids(insideTok)
  }

  function richElToDialect (root, opts) {
    var lineBreak = typeof opts === 'boolean'
      ? (opts ? '\\\\' : '\n')
      : (opts && opts.lineBreak) || (opts && opts.inCell ? '\\\\' : '\n')
    var kids = (root && root.childNodes) || []
    var len = kids.length
    if (len > 0) {
      var last = kids[len - 1]
      if (last && last.nodeType === 1 && String(last.tagName || '').toUpperCase() === 'BR'
          && !(last.getAttribute && last.getAttribute('data-raw'))) {
        len--
      }
    }
    var out = ''
    var first = true
    for (var i = 0; i < len; i++) {
      var c = kids[i]
      if (c && c.nodeType === 1 && /^(DIV|P)$/i.test(c.tagName || '')) {
        var sub = c.childNodes || []
        var onlyBr = sub.length === 1 && sub[0].nodeType === 1
          && String(sub[0].tagName || '').toUpperCase() === 'BR'
          && !(sub[0].getAttribute && sub[0].getAttribute('data-raw'))
        if (!first) out += lineBreak
        if (!onlyBr) {
          for (var j = 0; j < sub.length; j++) out += serializeNode(sub[j], lineBreak, false)
        }
        first = false
      } else {
        out += serializeNode(c, lineBreak, false)
        first = false
      }
    }
    return out
  }

  function markedSpans (text) {
    var spans = []
    var st = []
    scanMarks(text).forEach(function (k) {
      if (k.kind === 'open') st.push(k.at)
      else if (k.kind === 'close' && st.length) spans.push([st.pop(), k.end])
    })
    return spans
  }

  function findRanges (text, res) {
    var out = []
    res.forEach(function (re) {
      re.lastIndex = 0
      var m
      while ((m = re.exec(text))) {
        out.push([m.index, m.index + m[0].length])
        if (!m[0].length) re.lastIndex++
      }
    })
    return out
  }

  function inAny (spans, a, b) {
    return spans.some(function (sp) { return a < sp[1] && b > sp[0] })
  }

  function replaceBarePipes (s) {
    var ks = scanMarks(s).filter(function (k) { return k.kind === 'pipe' })
    if (!ks.length) return s
    var out = s
    for (var i = ks.length - 1; i >= 0; i--) {
      out = out.slice(0, ks[i].at) + '｜' + out.slice(ks[i].end)
    }
    return out
  }

  function replaceOutside (text, bad, good, keep) {
    if (text.indexOf(bad) < 0) return text
    var blocked = findRanges(text, [/\]\(([^)]*)\)/g, /!\[\]\(([^)]*)\)/g])
    ;(keep || []).forEach(function (k) {
      var at = 0
      while ((at = text.indexOf(k, at)) >= 0) { blocked.push([at, at + k.length]); at += k.length }
    })
    var out = ''
    var pos = 0
    while (pos < text.length) {
      var idx = text.indexOf(bad, pos)
      if (idx < 0) { out += text.slice(pos); break }
      if (inAny(blocked, idx, idx + bad.length)) {
        out += text.slice(pos, idx + bad.length)
      } else {
        out += text.slice(pos, idx) + good
      }
      pos = idx + bad.length
    }
    return out
  }

  function colorOneWord (text, word, tok, guard) {
    var marked = markedSpans(text)
    var blocked = findRanges(text, [/\]\(([^)]*)\)/g, /!\[\]\(([^)]*)\)/g])
    ;(guard || []).forEach(function (g) {
      var at = 0
      while ((at = text.indexOf(g, at)) >= 0) { blocked.push([at, at + g.length]); at += g.length }
    })
    var out = ''
    var pos = 0
    while (pos < text.length) {
      var idx = text.indexOf(word, pos)
      if (idx < 0) { out += text.slice(pos); break }
      if (inAny(marked, idx, idx + word.length) || inAny(blocked, idx, idx + word.length)) {
        out += text.slice(pos, idx + word.length)
      } else {
        out += text.slice(pos, idx) + '{' + tok + '|' + word + '}'
      }
      pos = idx + word.length
    }
    return out
  }

  function lintDialect (text, opts, T) {
    opts = opts || {}
    T = T || {}
    var inCell = Boolean(opts.inCell)
    var okSet = new Set((opts.okClasses || T.classes || []))
    var issues = []
    var trimmed = String(text || '').trim()
    var wholeOm = /^\{([\w-]+)\|/.exec(trimmed)
    var hasWholeWrap = Boolean(wholeOm && findMatchingBrace(trimmed, wholeOm[0].length) === trimmed.length - 1)
    var maxDepth = hasWholeWrap ? 2 : 1
    var ks = scanMarks(text)
    var depth = 0
    for (var ki = 0; ki < ks.length; ki++) {
      var k = ks[ki]
      if (k.kind === 'bare' || k.kind === 'stray') {
        issues.push({ level: 'err', msg: '花括号未配对（存在孤立的 { 或 }）' })
        break
      }
      if (k.kind === 'open') {
        depth++
        if (depth > maxDepth) issues.push({ level: 'err', msg: '着色标记不能嵌套，请拆分为相邻两段' })
        if (okSet.size && !okSet.has(k.token)) {
          issues.push({ level: 'err', msg: '着色标记「' + k.token + '」在当前页面未定义' })
        }
      } else if (k.kind === 'close') {
        depth--
      } else if (k.kind === 'pipe' && inCell) {
        issues.push({
          level: 'err',
          msg: '表格格内不能写半角竖线 |，请改为全角｜',
          fix: function (s) { return replaceBarePipes(s) }
        })
      }
    }
    if (depth > 0) issues.push({ level: 'err', msg: '着色标记缺少 ' + depth + ' 个右括号 }' })

    if (opts.numericOnly && text.trim() && text.trim() !== '—') {
      var stripped = text.replace(/\{[\w-]+\|([^}]*)\}/g, '$1').replace(/,/g, '').trim()
      if (!/^-?\d+(?:\.\d+)?%?$/.test(stripped)) {
        issues.push({ level: 'warn', msg: '此列为色阶数值列，建议填写纯数字或「—」' })
      }
    }

    var keepSpans = findRanges(text, [/\]\(([^)]*)\)/g])
    ;(T.keep || []).forEach(function (kp) {
      var at = 0
      while ((at = text.indexOf(kp, at)) >= 0) { keepSpans.push([at, at + kp.length]); at += kp.length }
    })
    ;(T.terms || []).forEach(function (row) {
      var good = row[0]
      ;(row[2] || []).forEach(function (bad) {
        var at = 0
        while ((at = text.indexOf(bad, at)) >= 0) {
          if (!inAny(keepSpans, at, at + bad.length)) {
            issues.push({
              level: 'err',
              msg: '禁用词「' + bad + '」→ 正名「' + good + '」',
              fix: function (s) { return replaceOutside(s, bad, good, T.keep || []) }
            })
            break
          }
          at += bad.length
        }
      })
    })

    ;(T.terms || []).forEach(function (row) {
      var good = row[0]
      var tok = row[1]
      if (!tok) return
      var re = new RegExp('\\{([\\w-]+)\\|' + escRx(good) + '\\}', 'g')
      var m
      while ((m = re.exec(text))) {
        if (m[1] !== tok) {
          var wrong = m[1]
          issues.push({
            level: 'err',
            msg: '「' + good + '」应着色为 ' + (TOKEN_LABEL[tok] || tok) + '（' + tok + '），误写为 ' + wrong,
            fix: (function (w, g, t) {
              return function (s) { return s.replace(new RegExp('\\{' + escRx(w) + '\\|' + escRx(g) + '\\}', 'g'), '{' + t + '|' + g + '}') }
            })(wrong, good, tok)
          })
        }
      }
    })

    var marked = markedSpans(text)
    var guardSpans = findRanges(text, [/\]\(([^)]*)\)/g, /!\[\]\(([^)]*)\)/g])
    ;(T.guard || []).forEach(function (g) {
      var at = 0
      while ((at = text.indexOf(g, at)) >= 0) { guardSpans.push([at, at + g.length]); at += g.length }
    })
    var warnCount = 0
    var seenWarn = new Set()
    var pool = (T.items || []).concat(T.mech || [])
    for (var pi = 0; pi < pool.length && warnCount < 6; pi++) {
      var entry = pool[pi]
      var word = entry[0]
      var tok2 = entry[1]
      var kind2 = entry[2] || '术语'
      if (!word || word.length < 2 || seenWarn.has(word)) continue
      if (okSet.size && !okSet.has(tok2)) continue
      var pos = 0
      while ((pos = text.indexOf(word, pos)) >= 0) {
        if (!inAny(marked, pos, pos + word.length) && !inAny(guardSpans, pos, pos + word.length)) {
          seenWarn.add(word)
          warnCount++
          issues.push({
            level: 'warn',
            msg: '「' + word + '」建议着 ' + (TOKEN_LABEL[tok2] || tok2) + '（' + kind2 + '）',
            fix: (function (w, t) {
              return function (s) { return colorOneWord(s, w, t, T.guard || []) }
            })(word, tok2)
          })
          break
        }
        pos += word.length
      }
    }
    return issues
  }

  function autoFixAll (text, opts, T) {
    opts = opts || {}
    T = T || {}
    var okSet = new Set(opts.okClasses || T.classes || [])
    var s = String(text)
    if (opts.inCell) s = replaceBarePipes(s)
    ;(T.terms || []).forEach(function (row) {
      var good = row[0]
      ;(row[2] || []).forEach(function (bad) { s = replaceOutside(s, bad, good, T.keep || []) })
    })
    ;(T.terms || []).forEach(function (row) {
      var good = row[0]
      var tok = row[1]
      if (!tok) return
      if (okSet.size && !okSet.has(tok)) return
      s = s.replace(new RegExp('\\{([\\w-]+)\\|' + escRx(good) + '\\}', 'g'), '{' + tok + '|' + good + '}')
    })
    var pool = (T.items || []).concat(T.mech || []).slice().sort(function (a, b) {
      return String(b[0] || '').length - String(a[0] || '').length
    })
    for (var i = 0; i < pool.length; i++) {
      var word = pool[i][0]
      var tok2 = pool[i][1]
      if (!word || word.length < 2) continue
      if (okSet.size && !okSet.has(tok2)) continue
      if (s.indexOf(word) < 0) continue
      s = colorOneWord(s, word, tok2, T.guard || [])
    }
    return s
  }

  function parsePerkChips (md) {
    var raw = String(md || '').trim()
    if (!raw) return []
    return raw.split(/\\\\|\r?\n/).map(function (part) {
      var s = part.trim()
      if (!s) return null
      var strike = false
      var sm = /^~~([\s\S]+)~~$/.exec(s)
      if (sm) { strike = true; s = sm[1].trim() }
      var tm = /^\{([\w-]+)\|([^}]+)\}$/.exec(s)
      if (tm) return { name: tm[2], tok: tm[1], strike: strike }
      return { name: s, tok: '', strike: strike }
    }).filter(Boolean)
  }

  function serializePerkChips (chips, defaultTok) {
    return (chips || []).map(function (c) {
      var name = String(c.name || '').trim()
      if (!name) return ''
      var tok = c.tok !== undefined ? c.tok : (defaultTok || '')
      var body = tok ? '{' + tok + '|' + name + '}' : name
      return c.strike ? '~~' + body + '~~' : body
    }).filter(Boolean).join('\\\\')
  }

  var PALETTE_GROUP_MAP = {
    七个元素: { id: 'el', label: '元素与减益', order: 0 },
    游戏内的其他编码: { id: 'game', label: '装备与机制', order: 1 },
    站点自己的话: { id: 'site', label: '标注与本页', order: 2 }
  }

  function buildPaletteGroups (T, doc) {
    T = T || {}
    var groups
    var tm = T.tokenMeta
    if (tm && typeof tm === 'object' && !Array.isArray(tm) && Object.keys(tm).length) {
      var byRaw = {}
      var list = []
      var extraIdx = 0
      Object.keys(tm).forEach(function (tok) {
        var pair = tm[tok]
        var rawGrp = (Array.isArray(pair) && pair[0]) || '站点自己的话'
        var usage = (Array.isArray(pair) && pair[1]) || ''
        if (!byRaw[rawGrp]) {
          var mapped = PALETTE_GROUP_MAP[rawGrp]
          var g = {
            id: mapped ? mapped.id : 'grp-' + (++extraIdx),
            label: mapped ? mapped.label : rawGrp,
            order: mapped ? mapped.order : 100 + extraIdx,
            items: []
          }
          byRaw[rawGrp] = g
          list.push(g)
        }
        var shortLabel = TOKEN_LABEL[tok] || (usage ? usage.split(/[：、，,]/)[0] : tok)
        byRaw[rawGrp].items.push([tok, shortLabel, usage])
      })
      list.sort(function (a, b) { return a.order - b.order })
      list.forEach(function (g) {
        g.items = g.items.map(function (it, idx) {
          var ord = Object.prototype.hasOwnProperty.call(TOKEN_ORDER, it[0]) ? TOKEN_ORDER[it[0]] : 10000 + idx
          return { it: it, ord: ord, idx: idx }
        }).sort(function (a, b) {
          return a.ord !== b.ord ? a.ord - b.ord : a.idx - b.idx
        }).map(function (x) { return x.it })
      })
      groups = list.map(function (g) { return { id: g.id, label: g.label, items: g.items } })
    } else {
      groups = DEFAULT_PALETTE_GROUPS.map(function (g) {
        return { id: g.id, label: g.label, items: g.items.slice() }
      })
    }
    var seen = new Set()
    groups.forEach(function (g) { g.items.forEach(function (it) { seen.add(it[0]) }) })
    var pageGrp = groups[groups.length - 1]
    if (Array.isArray(T.classes) && T.classes.indexOf('na') >= 0 && !seen.has('na')) {
      pageGrp.items.push(['na', TOKEN_LABEL.na || '无数值', '— / 未测'])
      seen.add('na')
    }
    var pageExtras = (doc && T.pageClasses && T.pageClasses[doc]) || []
    pageExtras.forEach(function (cls) {
      if (seen.has(cls)) return
      var meta = EXTRA_LABELS[cls]
      pageGrp.items.push([cls, meta ? meta[0] : cls, meta ? meta[1] : '本页专属'])
      seen.add(cls)
    })
    return groups
  }

  function formatWeaponMeta (row, v) {
    v = v || {}
    var rar = (v.rar && v.rar[row[8]]) || ''
    var slot = (v.slot && v.slot[row[5]]) || ''
    var elName = (v.el && v.el[row[3]] && v.el[row[3]][0]) || ''
    var tyName = (v.ty && v.ty[row[2]] && v.ty[row[2]][0]) || ''
    return [rar, slot, elName, tyName].filter(Boolean).join(' · ')
  }

  function formatGearWeaponMeta (row, v) {
    v = v || {}
    var rar = (v.rar && v.rar[row[8]]) || ''
    var tyName = (v.ty && v.ty[row[2]] && v.ty[row[2]][0]) || ''
    var elName = (v.el && v.el[row[3]] && v.el[row[3]][0]) || ''
    return [rar, tyName, elName].filter(Boolean).join(' · ')
  }

  function formatGearArmorMeta (row, v) {
    v = v || {}
    var clsName = (v.cls && v.cls[row[3]]) || ''
    var partName = (v.part && v.part[row[2]]) || ''
    return ['异域护甲', clsName, partName].filter(Boolean).join(' · ')
  }

  function findGearByIconHash (index, iconHash) {
    if (!index || !iconHash) return null
    var h = String(iconHash).trim().toLowerCase()
    var v = index.v || {}
    var ws = Array.isArray(index.w) ? index.w : []
    for (var i = 0; i < ws.length; i++) {
      var w = ws[i]
      if (w && String(w[10] || '').toLowerCase() === h) {
        return { kind: 'weapon', hash: String(w[0] || ''), name: String(w[1] || ''), iconHash: h, meta: formatGearWeaponMeta(w, v) }
      }
    }
    var as = Array.isArray(index.a) ? index.a : []
    for (var j = 0; j < as.length; j++) {
      var a = as[j]
      if (a && String(a[5] || '').toLowerCase() === h) {
        return { kind: 'armor', hash: String(a[0] || ''), name: String(a[1] || ''), iconHash: h, meta: formatGearArmorMeta(a, v) }
      }
    }
    return null
  }

  function searchGearIcons (index, query, filter, opts) {
    if (!index) return []
    var q = String(query || '').trim().toLowerCase()
    var mode = filter === 'weapon' || filter === 'armor' ? filter : 'all'
    var here = (opts && typeof opts.here === 'string') ? opts.here : ((B && B.HERE) || '')
    var limit = (opts && typeof opts.limit === 'number' && opts.limit > 0) ? opts.limit : 30
    var v = index.v || {}
    var exact = []
    var prefix = []
    var sub = []
    var seen = new Set()

    var pushRow = function (kind, hash, name, iconHash, meta) {
      var ih = String(iconHash || '').trim().toLowerCase()
      if (!/^[0-9a-f]{32}$/.test(ih)) return
      var nm = String(name || '')
      var nmLo = nm.toLowerCase()
      var idStr = String(hash || '')
      var rank = 2
      if (q) {
        if (nmLo === q || idStr === q || ih === q) rank = 0
        else if (nmLo.indexOf(q) === 0 || idStr.indexOf(q) === 0 || ih.indexOf(q) === 0) rank = 1
        else if (nmLo.indexOf(q) >= 0 || idStr.indexOf(q) >= 0 || ih.indexOf(q) >= 0) rank = 2
        else return
      }
      var dedupKey = kind + ':' + nm + ':' + ih
      if (seen.has(dedupKey)) return
      seen.add(dedupKey)
      var item = {
        kind: kind,
        hash: idStr,
        name: nm,
        iconHash: ih,
        src: buildGearIconSrc(ih, here),
        meta: meta
      }
      if (!q) {
        if (sub.length < limit) sub.push(item)
      } else if (rank === 0) {
        exact.push(item)
      } else if (rank === 1) {
        prefix.push(item)
      } else {
        sub.push(item)
      }
    }

    if (mode === 'all' || mode === 'weapon') {
      var ws = Array.isArray(index.w) ? index.w : []
      for (var i = 0; i < ws.length; i++) {
        var w = ws[i]
        if (!w) continue
        pushRow('weapon', w[0], w[1], w[10], formatGearWeaponMeta(w, v))
        if (!q && sub.length >= limit) break
      }
    }
    if (mode === 'all' || mode === 'armor') {
      var as = Array.isArray(index.a) ? index.a : []
      for (var j = 0; j < as.length; j++) {
        var a = as[j]
        if (!a) continue
        pushRow('armor', a[0], a[1], a[5], formatGearArmorMeta(a, v))
        if (!q && sub.length >= limit) break
      }
    }
    if (!q) return sub.slice(0, limit)
    return exact.concat(prefix, sub).slice(0, limit)
  }

  function shortGroupLabel (group) {
    if (!group) return ''
    var head = String(group).split('：')[0].trim()
    return head || String(group).trim()
  }

  function findReorderBlocks (lines, doc) {
    var isKeys = /^keys\/[\w-]+$/.test(doc) && doc !== 'keys/artifact-mods' && doc !== 'keys/armor-sets'
    var isPve = doc === 'docs/pve-farming'
    if (!isKeys && !isPve) return []
    var blocks = []
    var curSect = ''
    var curGroup = ''
    var i = 0
    while (i < lines.length) {
      var hm = /^##\s+(.+?)\s*$/.exec(lines[i] || '')
      if (hm) { curSect = hm[1]; curGroup = ''; i++; continue }
      var gm = /^==\s*(.+?)\s*==\s*$/.exec(lines[i] || '')
      if (gm) { curGroup = gm[1]; i++; continue }
      if (isKeys && KEY_ROW_RE.test(lines[i] || '')) {
        var start = i
        while (i < lines.length && KEY_ROW_RE.test(lines[i] || '')) i++
        blocks.push({
          sect: curSect,
          group: curGroup,
          start: start,
          end: i - 1,
          kind: 'keys',
          lines: lines.slice(start, i)
        })
        continue
      }
      if (isPve && CARD_LINE_RE.test((lines[i] || '').trim())) {
        var cStart = i
        while (i < lines.length && CARD_LINE_RE.test((lines[i] || '').trim())) i++
        blocks.push({
          sect: curSect,
          group: curGroup,
          start: cStart,
          end: i - 1,
          kind: 'cards',
          lines: lines.slice(cStart, i)
        })
        continue
      }
      i++
    }
    return blocks
  }

  function highlightRange (root, a, b) {
    if (a >= b || typeof document === 'undefined' || typeof NodeFilter === 'undefined') return
    var walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    var nodes = []
    var n
    while ((n = walk.nextNode())) nodes.push(n)
    var pos = 0
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i]
      var len = node.nodeValue.length
      var lo = Math.max(a, pos) - pos
      var hi = Math.min(b, pos + len) - pos
      pos += len
      if (lo >= hi) continue
      var mid = node.splitText(lo)
      mid.splitText(hi - lo)
      var mk = document.createElement('mark')
      mid.parentNode.insertBefore(mk, mid)
      mk.appendChild(mid)
    }
  }

  function diffPairHtml (before, after, opts) {
    var a = String(before || '')
    var b = String(after || '')
    if (typeof document === 'undefined') {
      return {
        delHtml: dialectToDisplayHtml(a, opts) || '<span class="na">（空）</span>',
        addHtml: dialectToDisplayHtml(b, opts) || '<span class="na">（空）</span>'
      }
    }
    var boxA = document.createElement('div')
    var boxB = document.createElement('div')
    boxA.innerHTML = dialectToDisplayHtml(a, opts) || '<span class="na">（空）</span>'
    boxB.innerHTML = dialectToDisplayHtml(b, opts) || '<span class="na">（空）</span>'
    var tA = boxA.textContent || ''
    var tB = boxB.textContent || ''
    var pre = 0
    var lim = Math.min(tA.length, tB.length)
    while (pre < lim && tA.charAt(pre) === tB.charAt(pre)) pre++
    var suf = 0
    while (suf < lim - pre && tA.charAt(tA.length - 1 - suf) === tB.charAt(tB.length - 1 - suf)) suf++
    highlightRange(boxA, pre, tA.length - suf)
    highlightRange(boxB, pre, tB.length - suf)
    return { delHtml: boxA.innerHTML, addHtml: boxB.innerHTML }
  }

  function resolveLgpigExplainPath (doc, map) {
    var hasTierExp = false
    var hasExp1 = false
    var list = (map && Array.isArray(map.e)) ? map.e : []
    for (var i = 0; i < list.length; i++) {
      var p = list[i] && list[i][1]
      if (p === 'i18n/zh-CN/site_authors/LGpig/lgpig_tier_explanation') { hasTierExp = true; break }
      if (p === 'i18n/zh-CN/site_authors/LGpig/explanation_1') hasExp1 = true
    }
    if (hasTierExp) return 'i18n/zh-CN/site_authors/LGpig/lgpig_tier_explanation'
    if (hasExp1) return 'i18n/zh-CN/site_authors/LGpig/explanation_1'
    if (/^keys\/(legendary-|shopping-)/.test(doc || '')) {
      return 'i18n/zh-CN/site_authors/LGpig/lgpig_tier_explanation'
    }
    return 'i18n/zh-CN/site_authors/LGpig/explanation_1'
  }

  function formatPerkForSimpleInput (raw) {
    var s = String(raw || '').trim()
    if (!s) return ''
    var parts = s.split('\\\\')
    var names = []
    for (var i = 0; i < parts.length; i++) {
      var m = /^\{perk\|([^{}]+)\}$/.exec(parts[i].trim())
      if (!m) return s
      names.push(m[1])
    }
    return names.join('、')
  }

  function normalizePerkSimpleInput (raw) {
    var s = String(raw || '').trim()
    if (!s) return ''
    if (s.indexOf('{') >= 0 || s.indexOf('~~') >= 0) return s
    var parts = s.split(/\\\\|[、，,/\r\n]+/).map(function (x) { return x.trim() }).filter(Boolean)
    return parts.map(function (p) { return '{perk|' + p + '}' }).join('\\\\')
  }

  function filterWeaponsByDoc (rows, doc, showAll) {
    var list = Array.isArray(rows) ? rows : []
    if (showAll) return list
    if (/^keys\/(legendary-|shopping-)/.test(doc || '')) {
      return list.filter(function (row) { return String(row[8]) === '5' })
    }
    if (String(doc || '').startsWith('keys/exotic-weapon')) {
      return list.filter(function (row) { return String(row[8]) === '6' })
    }
    return list
  }

  function buildCardTitleMap (docRoot, pagesArr) {
    var map = {}
    if (docRoot && typeof docRoot.querySelectorAll === 'function') {
      docRoot.querySelectorAll('a.pf-card[href], .entries a[href]').forEach(function (a) {
        var href = a.getAttribute('href') || ''
        var m = /(?:^|\/)([\w-]+)\/index\.html(?:[#?].*)?$/.exec(href)
        if (!m) return
        var h3 = a.querySelector && a.querySelector('h3')
        var txt = (h3 ? h3.textContent : a.textContent || '').trim()
        if (txt) map[m[1]] = txt
      })
    }
    ;(Array.isArray(pagesArr) ? pagesArr : []).forEach(function (row) {
      if (!Array.isArray(row) || !row[0] || !row[1]) return
      var slugUrl = String(row[2] || '').replace(/\/index\.html$/, '')
      if (slugUrl && slugUrl.indexOf('/') < 0) map[slugUrl] = row[1]
      var slugDoc = String(row[0]).replace(/^(?:docs|keys)\//, '')
      if (slugDoc && !map[slugDoc]) map[slugDoc] = row[1]
    })
    return map
  }

  function cardCandidates (origItems, curItems, pagesArr, cardMap) {
    var curSet = new Set(curItems || [])
    var remSet = new Set()
    var removed = []
    ;(origItems || []).forEach(function (slug) {
      if (!curSet.has(slug) && !remSet.has(slug)) {
        remSet.add(slug)
        removed.push({ slug: slug, title: (cardMap && cardMap[slug]) || slug })
      }
    })
    var available = []
    var seen = new Set()
    ;(Array.isArray(pagesArr) ? pagesArr : []).forEach(function (row) {
      if (!Array.isArray(row) || !row[1] || !row[2]) return
      var slug = String(row[2]).replace(/\/index\.html$/, '')
      if (!slug || slug.indexOf('/') >= 0 || slug === 'pve-farming') return
      if (curSet.has(slug) || remSet.has(slug) || seen.has(slug)) return
      seen.add(slug)
      available.push({ slug: slug, title: row[1], cat: row[3] || '' })
    })
    return { removed: removed, available: available }
  }

  function parseReorderEntries (text, cardMap) {
    var raw = String(text || '').trim()
    if (!raw) return []
    if (CARD_LINE_RE.test(raw)) {
      return raw.replace(/^卡片：/, '').split('、').filter(Boolean).map(function (slug) {
        return { id: slug, name: (cardMap && cardMap[slug]) || slug }
      })
    }
    return raw.split('\n').filter(Boolean).map(function (line) {
      var parts = line.split('  ')
      if (parts.length > 1) return { id: parts[0].trim(), name: parts.slice(1).join('  ').trim() }
      return { id: line.trim(), name: (cardMap && cardMap[line.trim()]) || line.trim() }
    })
  }

  function formatReorderDiffHtml (before, after, opts) {
    var cardMap = (opts && opts.cardMap) || {}
    var oldList = parseReorderEntries(before, cardMap)
    var newList = parseReorderEntries(after, cardMap)
    var oldPos = {}
    var newPos = {}
    oldList.forEach(function (it, i) { oldPos[it.id] = i + 1 })
    newList.forEach(function (it, i) { newPos[it.id] = i + 1 })
    var rows = []
    var sameCnt = 0
    newList.forEach(function (it, i) {
      var n = i + 1
      var o = oldPos[it.id]
      if (!o) {
        rows.push('<div class="se-ro-diff-row is-add"><span class="se-ro-diff-pos">#' + n + '</span>'
          + '<span class="se-ro-diff-name">' + escHtml(it.name) + '</span>'
          + '<span class="se-tag se-tag-add">新增</span></div>')
      } else if (o !== n) {
        var dir = n < o ? '上移' : '下移'
        rows.push('<div class="se-ro-diff-row"><span class="se-ro-diff-pos">#' + o + ' → #' + n + '</span>'
          + '<span class="se-ro-diff-name">' + escHtml(it.name) + '</span>'
          + '<span class="se-tag se-tag-draft">' + dir + '</span></div>')
      } else {
        sameCnt++
      }
    })
    oldList.forEach(function (it, i) {
      if (!newPos[it.id]) {
        rows.push('<div class="se-ro-diff-row is-del"><span class="se-ro-diff-pos">原 #' + (i + 1) + '</span>'
          + '<span class="se-ro-diff-name"><s>' + escHtml(it.name) + '</s></span>'
          + '<span class="se-tag se-tag-del">移出</span></div>')
      }
    })
    if (sameCnt > 0) {
      rows.push('<div class="se-ro-diff-same">其余 ' + sameCnt + ' 项顺序未变</div>')
    }
    return '<div class="se-ro-diff">' + (rows.length ? rows.join('') : '<div class="se-ro-diff-same">顺序无变化</div>') + '</div>'
  }

  function cellSpansSafe (line) {
    if (B && typeof B.cellSpans === 'function') return B.cellSpans(line)
    if (typeof window !== 'undefined' && window.starsideDialect && typeof window.starsideDialect.cellSpans === 'function') {
      return window.starsideDialect.cellSpans(line)
    }
    if (typeof require === 'function') {
      try { return require('./dialect.js').cellSpans(line) } catch {}
    }
    return null
  }

  function isGroupFirstRow (lines, blk, tr) {
    if (Array.isArray(lines) && Number.isInteger(blk) && blk >= 0 && blk < lines.length) {
      var curLine = lines[blk] || ''
      var nextLine = lines[blk + 1] || ''
      var curSp = cellSpansSafe(curLine)
      var nextSp = cellSpansSafe(nextLine)
      if (curSp && curSp.length && nextSp && nextSp.length) {
        var curFirst = curLine.slice(curSp[0][0], curSp[0][1]).trim()
        var nextFirst = nextLine.slice(nextSp[0][0], nextSp[0][1]).trim()
        return Boolean(curFirst && !nextFirst)
      }
      return false
    }
    if (!tr || tr.tagName !== 'TR') return false
    if (!tr.firstElementChild || tr.firstElementChild.tagName !== 'TH') return false
    var next = tr.nextElementSibling
    if (!next || next.tagName !== 'TR') return false
    if (next.classList && next.classList.contains('lane')) return false
    return !!(next.firstElementChild && next.firstElementChild.tagName === 'TD')
  }

  var engine = {
    DEFAULT_PALETTE_GROUPS: DEFAULT_PALETTE_GROUPS,
    TOKEN_LABEL: TOKEN_LABEL,
    PERK_PATH_RE: PERK_PATH_RE,
    escHtml: escHtml,
    safeUrl: safeUrl,
    classifyImgSrc: classifyImgSrc,
    buildGearIconSrc: buildGearIconSrc,
    resolveImgUrl: resolveImgUrl,
    dialectToRichHtml: dialectToRichHtml,
    dialectToDisplayHtml: dialectToDisplayHtml,
    richElToDialect: richElToDialect,
    lintDialect: lintDialect,
    autoFixAll: autoFixAll,
    parsePerkChips: parsePerkChips,
    serializePerkChips: serializePerkChips,
    buildPaletteGroups: buildPaletteGroups,
    formatWeaponMeta: formatWeaponMeta,
    findGearByIconHash: findGearByIconHash,
    searchGearIcons: searchGearIcons,
    findReorderBlocks: findReorderBlocks,
    diffPairHtml: diffPairHtml,
    applyTokenInRich: applyTokenInRich,
    unwrapTokenInRich: unwrapTokenInRich,
    applyAcHitAt: applyAcHitAt,
    adjacentLockedChip: adjacentLockedChip,
    rangeContainsLocked: rangeContainsLocked,
    isGroupFirstRow: isGroupFirstRow,
    resolveLgpigExplainPath: resolveLgpigExplainPath,
    formatPerkForSimpleInput: formatPerkForSimpleInput,
    normalizePerkSimpleInput: normalizePerkSimpleInput,
    filterWeaponsByDoc: filterWeaponsByDoc,
    buildCardTitleMap: buildCardTitleMap,
    cardCandidates: cardCandidates,
    formatReorderDiffHtml: formatReorderDiffHtml
  }

  var B = null
  var UI = {
    bar: null,
    drawer: null,
    toastEl: null,
    toastTimer: 0,
    drawerOpen: false,
    drawerTab: 'edit',
    palGroup: 'el',
    xray: true,
    activeTarget: null,
    activeNode: null,
    drafts: {},
    acState: null,
    icoState: null,
    injected: [],
    reorderBtns: [],
    weaponsCache: null,
    weaponsLoading: null,
    pagesLoading: null,
    chromeRO: null,
    onWinResize: null,
    jumpIdx: {}
  }

  function loadAllDrafts () {
    try {
      var raw = localStorage.getItem(STORAGE_KEY)
      var parsed = raw ? JSON.parse(raw) : {}
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {}
    } catch {
      return {}
    }
  }

  function saveAllDrafts () {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(UI.drafts)) } catch {}
  }

  function docDrafts () {
    if (!B) return []
    return Object.keys(UI.drafts).map(function (k) { return UI.drafts[k] }).filter(function (d) {
      return d && d.doc === B.DOC
    })
  }

  function toast (msg) {
    if (typeof document === 'undefined') return
    if (!UI.toastEl) {
      var wrap = document.createElement('div')
      wrap.className = 'se-toast-wrap'
      wrap.setAttribute('role', 'status')
      wrap.setAttribute('aria-live', 'polite')
      wrap.setAttribute('data-se-ignore', '1')
      var box = document.createElement('div')
      box.className = 'se-toast'
      wrap.appendChild(box)
      document.body.appendChild(wrap)
      UI.toastEl = box
    }
    UI.toastEl.textContent = msg
    UI.toastEl.classList.add('show')
    clearTimeout(UI.toastTimer)
    UI.toastTimer = setTimeout(function () {
      if (UI.toastEl) UI.toastEl.classList.remove('show')
    }, 2600)
  }

  function paletteGroups () {
    return buildPaletteGroups(B ? B.terms() : {}, B ? B.DOC : '')
  }

  function okClasses () {
    var T = B ? B.terms() : {}
    return (T.classes || []).concat((B && T.pageClasses && T.pageClasses[B.DOC]) || [])
  }

  function lineBreakForField (f) {
    if (f.inCell) return '\\\\'
    if (f.kind === 'rec') {
      if (B && B.PROSE_REC.test(f.path || '')) {
        var orig = String(f.before || '')
        if (orig.indexOf('\\\\') >= 0 && orig.indexOf('\n') < 0) return '\\\\'
        return '\n'
      }
      return '\\\\'
    }
    return '\n'
  }

  function syncChromeMetrics () {
    if (typeof document === 'undefined' || !document.documentElement || !document.documentElement.style) return
    var head = document.querySelector('.site-head')
    var headH = 45
    if (head && typeof head.getBoundingClientRect === 'function') {
      var h = Math.round(head.getBoundingClientRect().height)
      if (h > 0) headH = h
    }
    var barH = 44
    if (UI.bar && typeof UI.bar.getBoundingClientRect === 'function') {
      var bh = Math.round(UI.bar.getBoundingClientRect().height)
      if (bh > 0) barH = bh
    }
    var st = document.documentElement.style
    st.setProperty('--se-bar-top', headH + 'px')
    st.setProperty('--se-drawer-top', (headH + barH) + 'px')
    var vw = document.documentElement.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0)
    if (vw > 0) st.setProperty('--se-vw', vw + 'px')
  }

  function ensurePagesList () {
    if (typeof window !== 'undefined' && Array.isArray(window.starsidePages)) {
      return Promise.resolve(window.starsidePages)
    }
    if (typeof document === 'undefined' || !document.head) return Promise.resolve([])
    if (UI.pagesLoading) return UI.pagesLoading
    UI.pagesLoading = new Promise(function (resolve) {
      var s = document.createElement('script')
      s.src = (B ? B.HERE : '') + 'admin/pages.js'
      s.onload = function () {
        UI.pagesLoading = null
        resolve(Array.isArray(window.starsidePages) ? window.starsidePages : [])
      }
      s.onerror = function () {
        UI.pagesLoading = null
        resolve([])
      }
      document.head.appendChild(s)
    })
    return UI.pagesLoading
  }

  function getCardTitleMap () {
    var pages = (typeof window !== 'undefined' && Array.isArray(window.starsidePages)) ? window.starsidePages : []
    var root = typeof document !== 'undefined' ? document : null
    return buildCardTitleMap(root, pages)
  }

  function labelForRaidCell (node) {
    if (!node || !node.classList) return ''
    if (node.classList.contains('rg-boss-name')) return '首领名称'
    if (node.classList.contains('rg-hp')) return '生命值'
    if (node.classList.contains('rg-boss-note')) return '首领注解'
    if (node.classList.contains('rg-enc-name')) return '关卡'
    if (node.classList.contains('rg-cell-wpns')) return '武器掉落'
    if (node.classList.contains('rg-cell-arms')) return '护甲部位'
    if (node.tagName === 'DD' && node.parentElement) {
      var dt = node.parentElement.querySelector && node.parentElement.querySelector('dt')
      if (dt && dt.textContent.trim()) return dt.textContent.trim()
    }
    return ''
  }

  function tableHeadersOf (table) {
    var heads = []
    if (!table) return heads
    var tr = table.querySelector('thead tr:last-child')
    if (!tr) return heads
    Array.prototype.forEach.call(tr.children, function (c) {
      heads.push(c.textContent.trim())
    })
    return heads
  }

  function tierColsOf (table) {
    var set = {}
    if (!table) return set
    var rows = table.querySelectorAll('tbody tr')
    for (var i = 0; i < rows.length; i++) {
      var tr = rows[i]
      if (tr.classList && tr.classList.contains('lane')) continue
      var shift = tr.firstElementChild && tr.firstElementChild.tagName === 'TD' ? 1 : 0
      for (var c = 0; c < tr.children.length; c++) {
        if (tr.children[c].hasAttribute('data-tier')) set[c + shift] = true
      }
    }
    return set
  }

  function buildChrome () {
    if (!UI.bar) {
      var bar = document.createElement('div')
      bar.className = 'se-studio-bar'
      bar.setAttribute('data-se-ignore', '1')
      bar.innerHTML = ''
        + '<div class="se-bar-inner">'
        + '  <span class="se-bar-badge"><span class="se-bar-dot"></span>编辑工作台</span>'
        + '  <div class="se-bar-pills">'
        + '    <button type="button" class="se-pill se-pill-draft" id="se-pill-draft"><span class="dot"></span>草稿篮 <b>0</b></button>'
        + '    <button type="button" class="se-pill se-pill-wait" id="se-pill-wait" hidden><span class="dot"></span>本页待审 <b>0</b></button>'
        + '    <button type="button" class="se-pill se-pill-pass" id="se-pill-pass" hidden><span class="dot"></span>待上线 <b>0</b></button>'
        + '  </div>'
        + '  <div class="se-bar-acts">'
        + '    <button type="button" class="se-btn" id="se-btn-xray" aria-pressed="true">可编辑边界</button>'
        + '    <button type="button" class="se-btn se-btn-primary" id="se-btn-submit" disabled>提交审核</button>'
        + '  </div>'
        + '</div>'
      var head = document.querySelector('.site-head')
      if (head && head.parentNode) head.parentNode.insertBefore(bar, head.nextSibling)
      else document.body.insertBefore(bar, document.body.firstChild)
      UI.bar = bar

      bar.querySelector('#se-pill-draft').onclick = function () {
        openDrawerTab('basket')
      }
      bar.querySelector('#se-pill-wait').onclick = function () { jumpToSelector('.se-wait') }
      bar.querySelector('#se-pill-pass').onclick = function () { jumpToSelector('.se-pass') }
      bar.querySelector('#se-btn-xray').onclick = function () {
        UI.xray = !UI.xray
        this.setAttribute('aria-pressed', String(UI.xray))
        document.body.classList.toggle('se-xray', UI.xray)
      }
      bar.querySelector('#se-btn-submit').onclick = function () { void submitBasket() }

      if (typeof ResizeObserver === 'function' && !UI.chromeRO) {
        UI.chromeRO = new ResizeObserver(syncChromeMetrics)
        if (head) UI.chromeRO.observe(head)
        UI.chromeRO.observe(bar)
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !UI.onWinResize) {
        UI.onWinResize = syncChromeMetrics
        window.addEventListener('resize', UI.onWinResize)
      }
      syncChromeMetrics()
    }

    if (!UI.drawer) {
      var dr = document.createElement('aside')
      dr.className = 'se-drawer'
      dr.setAttribute('aria-label', '页内编辑工作台')
      dr.setAttribute('data-se-ignore', '1')
      dr.innerHTML = ''
        + '<div class="se-resizer" title="拖拽调整宽度"></div>'
        + '<div class="se-drawer-head">'
        + '  <div class="se-drawer-tabs" role="tablist">'
        + '    <button type="button" class="se-dtab" role="tab" data-dtab="edit" aria-selected="true">当前编辑</button>'
        + '    <button type="button" class="se-dtab" role="tab" data-dtab="basket" aria-selected="false">草稿篮 (<span id="se-tab-cnt">0</span>)</button>'
        + '  </div>'
        + '  <button type="button" class="se-btn se-btn-ghost se-close-btn" id="se-close-drawer" aria-label="收起工作台">✕</button>'
        + '</div>'
        + '<div class="se-drawer-body" id="se-drawer-body"></div>'
        + '<div class="se-drawer-foot" id="se-drawer-foot"></div>'
      document.body.appendChild(dr)
      UI.drawer = dr

      dr.querySelectorAll('.se-dtab').forEach(function (btn) {
        btn.onclick = function () {
          commitActiveDraftSilent()
          UI.drawerTab = btn.getAttribute('data-dtab')
          renderDrawer()
        }
      })
      dr.querySelector('#se-close-drawer').onclick = closeDrawer

      var resizer = dr.querySelector('.se-resizer')
      resizer.onmousedown = function (ev) {
        ev.preventDefault()
        document.body.classList.add('se-resizing')
        var onMove = function (e) {
          var w = Math.max(380, Math.min(740, window.innerWidth - e.clientX))
          document.documentElement.style.setProperty('--se-drawer-w', w + 'px')
        }
        var onUp = function () {
          document.body.classList.remove('se-resizing')
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      }
    }
  }

  function updateBar () {
    if (!UI.bar || !B) return
    var drafts = docDrafts()
    var waitCount = (B.S.pend || []).length
    var domPass = document.querySelectorAll('main .se-pass').length
    var passCount = Math.max((B.S.done || []).length, domPass)
    var dPill = UI.bar.querySelector('#se-pill-draft')
    dPill.classList.toggle('has', drafts.length > 0)
    dPill.querySelector('b').textContent = String(drafts.length)

    var wPill = UI.bar.querySelector('#se-pill-wait')
    wPill.hidden = !waitCount
    wPill.querySelector('b').textContent = String(waitCount)

    var pPill = UI.bar.querySelector('#se-pill-pass')
    pPill.hidden = !passCount
    pPill.querySelector('b').textContent = String(passCount)

    var subBtn = UI.bar.querySelector('#se-btn-submit')
    subBtn.disabled = drafts.length === 0
    subBtn.textContent = drafts.length ? '提交审核 (' + drafts.length + ')' : '提交审核'

    if (UI.drawer) {
      var cnt = UI.drawer.querySelector('#se-tab-cnt')
      if (cnt) cnt.textContent = String(drafts.length)
    }
    syncChromeMetrics()
  }

  function jumpToSelector (sel) {
    var nodes = Array.prototype.slice.call(document.querySelectorAll('main ' + sel))
    if (!nodes.length) { toast('本页没有此类标记'); return }
    var idx = (UI.jumpIdx[sel] || 0) % nodes.length
    UI.jumpIdx[sel] = idx + 1
    var target = nodes[idx]
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    target.classList.remove('se-flash')
    void target.offsetWidth
    target.classList.add('se-flash')
  }

  function openDrawerTab (tab) {
    commitActiveDraftSilent()
    UI.drawerOpen = true
    UI.drawerTab = tab
    document.body.classList.add('se-drawer-open')
    renderDrawer()
  }

  function closeDrawer () {
    closeIconPicker(false)
    commitActiveDraftSilent()
    UI.drawerOpen = false
    UI.activeTarget = null
    if (UI.activeNode) {
      UI.activeNode.classList.remove('se-active')
      UI.activeNode = null
    }
    document.body.classList.remove('se-drawer-open')
    updateBar()
  }

  function clearInjected () {
    UI.injected.forEach(function (n) { if (n && n.parentNode) n.parentNode.removeChild(n) })
    UI.injected = []
    UI.reorderBtns = []
    document.querySelectorAll('.se-row-deleted, .se-blk-deleted, .se-active, .se-has-tag').forEach(function (n) {
      n.classList.remove('se-row-deleted', 'se-blk-deleted', 'se-active', 'se-has-tag')
    })
  }

  function injectHelpers () {
    clearInjected()
    if (!B) return

    var blocks = findReorderBlocks(B.S.lines, B.DOC)
    if (blocks.length) {
      var sections = Array.prototype.slice.call(document.querySelectorAll('main section.block'))
      blocks.forEach(function (blk) {
        var wantBare = B.bare(blk.sect)
        var sec = sections.find(function (s) {
          var h2 = s.querySelector('h2.sect-label, h2')
          return h2 && B.original(h2) === wantBare
        })
        if (!sec) return
        var h2 = sec.querySelector('h2.sect-label, h2')
        if (!h2) return
        var host = h2
        var label = '调整排序 / 管理条目'
        if (blk.group) {
          var wantGrp = B.bare(blk.group)
          var grps = Array.prototype.slice.call(sec.querySelectorAll('.r-grp'))
          var grpEl = grps.find(function (g) { return B.original(g) === wantGrp })
          if (grpEl) {
            host = grpEl
          } else {
            label = '调整排序 · ' + shortGroupLabel(blk.group)
          }
        }
        var ctl = document.createElement('span')
        ctl.className = 'se-sect-ctl'
        ctl.setAttribute('data-se-ignore', '1')
        var badge = document.createElement('span')
        badge.className = 'se-tag'
        badge.hidden = true
        var btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'se-btn se-sect-btn'
        btn.setAttribute('data-se-ignore', '1')
        btn.textContent = label
        btn.onclick = function (ev) {
          ev.stopPropagation()
          openReorderTarget(blk)
        }
        ctl.appendChild(badge)
        ctl.appendChild(btn)
        host.appendChild(ctl)
        UI.injected.push(ctl)
        UI.reorderBtns.push({ blk: blk, ctl: ctl, badge: badge, btn: btn })
      })
    }

    if (B.DOC.indexOf('docs/') === 0 && B.DOC !== 'docs/palette') {
      document.querySelectorAll('main table').forEach(function (tbl) {
        if (B.isLocked(tbl)) return
        var rows = Array.prototype.slice.call(tbl.querySelectorAll('tbody tr')).filter(function (r) {
          return !r.classList.contains('lane') && !r.hasAttribute('data-se-ignore')
        })
        if (!rows.length) return
        var lastTr = rows[rows.length - 1]
        var atLast = B.resolve(lastTr.firstElementChild || lastTr)
        if (!atLast) return
        var wrap = document.createElement('div')
        wrap.className = 'se-tbl-foot'
        wrap.setAttribute('data-se-ignore', '1')
        var addBtn = document.createElement('button')
        addBtn.type = 'button'
        addBtn.className = 'se-add-slot'
        addBtn.textContent = '+ 在表尾新增一行'
        addBtn.onclick = function () { startInsertTableRow(tbl, lastTr, false) }
        wrap.appendChild(addBtn)
        var host = tbl.closest('.tbl-wrap') || tbl
        if (host.parentNode) host.parentNode.insertBefore(wrap, host.nextSibling)
        UI.injected.push(wrap)
      })
    }

    if (B.KEYS && window.starsideEngine && window.starsideEngine.active && Array.isArray(window.starsideEngine.records)) {
      var allowNewAu = /^keys\/(exotic-weapon|exotic-armor|exotic-weapons|exotic-armors|shopping-|legendary-)/.test(B.DOC)
      if (allowNewAu) {
        window.starsideEngine.records.forEach(function (rec) {
          if (!rec || !rec.el || !rec.item || !rec.item.key) return
          if (!/^\d+$/.test(String(rec.item.key))) return
          var k = rec.item.kind
          var missingAu = (k === 'r-exotic' || k === 'r-farm-exo' || k === 'r-farm-plain') && !rec.item.au_box
          if (!missingAu) return
          var host = rec.el.querySelector('.r-farm-main') || rec.el
          var slot = document.createElement('button')
          slot.type = 'button'
          slot.className = 'se-add-slot se-au-slot'
          slot.setAttribute('data-se-ignore', '1')
          slot.textContent = '+ 补充作者评价'
          slot.onclick = function (ev) {
            ev.stopPropagation()
            openNewAuthorTarget(rec)
          }
          host.appendChild(slot)
          UI.injected.push(slot)
        })
      }
    }
  }

  function findServerReorderForBlock (blk, list) {
    if (!blk || !Array.isArray(list)) return null
    var wantSect = B.bare(blk.sect || '')
    var blkSet = new Set(blk.lines || [])
    for (var i = 0; i < list.length; i++) {
      var p = list[i]
      if (!p || p.kind === 'rec' || p.op !== 'reorder') continue
      if (Number(p.blk) === blk.start) return p
      if (p.anchor && p.anchor.sect && B.bare(p.anchor.sect) === wantSect) {
        if (!blk.group) return p
        var pLines = String(p.before || '').split('\n').concat(String(p.after || '').split('\n'))
        if (pLines.some(function (l) { return l && blkSet.has(l) })) return p
      }
    }
    return null
  }

  function domSectTitle (node) {
    var blk = node && node.closest && node.closest('.block, section')
    if (!blk) return ''
    var hs = blk.querySelectorAll('h2, h3, h4')
    var best = ''
    for (var i = 0; i < hs.length; i++) {
      if (hs[i] === node) break
      if (typeof node.compareDocumentPosition === 'function') {
        if (hs[i].compareDocumentPosition(node) & 4) best = B.original(hs[i])
      } else {
        best = B.original(hs[i])
      }
    }
    return best
  }

  function domRowMeta (tr) {
    var first = tr.firstElementChild
    var shift = first && first.tagName === 'TD' ? 1 : 0
    var groupTitle = ''
    if (shift === 0 && first) {
      groupTitle = B.original(first)
    } else {
      var cur = tr.previousElementSibling
      while (cur) {
        if ((!cur.classList || !cur.classList.contains('lane'))
            && cur.firstElementChild && cur.firstElementChild.tagName === 'TH') {
          groupTitle = B.original(cur.firstElementChild)
          break
        }
        cur = cur.previousElementSibling
      }
    }
    var cells = []
    for (var i = 0; i < tr.children.length; i++) {
      cells.push(B.original(tr.children[i]))
    }
    var w = first ? B.where(first) : null
    return {
      tr: tr,
      shift: shift,
      groupTitle: groupTitle,
      sect: domSectTitle(tr),
      cells: cells,
      staticBlk: w ? w.blk : -1
    }
  }

  function rowMetaCellAt (meta, colIdx) {
    if (colIdx === 0 && meta.shift === 1) return ''
    var idx = colIdx - meta.shift
    return idx >= 0 && idx < meta.cells.length ? meta.cells[idx] : ''
  }

  function findServerRowOrBlock (p) {
    if (!B || !p) return null
    var isTable = String(p.before || '').trim().charAt(0) === '|' || String(p.after || '').trim().charAt(0) === '|'
    var blkNum = Number(p.blk)
    var exactHash = Boolean(B.S.hash && B.S.hash === B.PAGE_HASH)
    var anchorSect = (p.anchor && p.anchor.sect) ? B.bare(p.anchor.sect) : ''
    if (isTable) {
      var rows = Array.prototype.slice.call(document.querySelectorAll('main table tbody tr')).filter(function (tr) {
        return !tr.classList.contains('lane') && !tr.hasAttribute('data-se-ignore')
      })
      var metas = rows.map(domRowMeta)
      var beforeLine = String(p.before || '')
      var bSpans = cellSpansSafe(beforeLine)
      var bCells = bSpans && bSpans.length
        ? bSpans.map(function (sp) { return B.bare(beforeLine.slice(sp[0], sp[1])) })
        : []
      var anchorRowId = (p.anchor && Array.isArray(p.anchor.rowId)) ? p.anchor.rowId.map(B.bare).filter(Boolean) : []
      var wantGroup = anchorRowId.length >= 2 ? anchorRowId[0] : (bCells[0] || '')

      var agreeCount = function (meta) {
        var n = 0
        for (var ci = 0; ci < bCells.length; ci++) {
          if (bCells[ci] && rowMetaCellAt(meta, ci) === bCells[ci]) n++
        }
        return n
      }
      var pickBest = function (cands) {
        if (!cands.length) return null
        var pool = cands
        if (pool.length > 1 && anchorSect) {
          var sHits = pool.filter(function (m) { return m.sect === anchorSect })
          if (sHits.length) pool = sHits
        }
        if (pool.length > 1 && wantGroup) {
          var gHits = pool.filter(function (m) { return m.groupTitle === wantGroup })
          if (gHits.length) pool = gHits
        }
        if (pool.length === 1) return { type: 'tr', node: pool[0].tr }
        pool = pool.slice().sort(function (a, b) {
          var diff = agreeCount(b) - agreeCount(a)
          if (diff !== 0) return diff
          if (exactHash && a.staticBlk >= 0 && b.staticBlk >= 0) {
            return Math.abs(a.staticBlk - blkNum) - Math.abs(b.staticBlk - blkNum)
          }
          return 0
        })
        return { type: 'tr', node: pool[0].tr }
      }

      var ownKeyCol = -1
      var ownKeyVal = ''
      for (var ki = 0; ki < bCells.length; ki++) {
        if (bCells[ki]) { ownKeyCol = ki; ownKeyVal = bCells[ki]; break }
      }
      if (ownKeyCol >= 0) {
        var keyCands = metas.filter(function (m) { return rowMetaCellAt(m, ownKeyCol) === ownKeyVal })
        if (ownKeyCol === 0 && bCells[1] && keyCands.length > 1) {
          var col1Hits = keyCands.filter(function (m) { return rowMetaCellAt(m, 1) === bCells[1] })
          if (col1Hits.length) keyCands = col1Hits
        }
        if (wantGroup && keyCands.length) {
          var grpFiltered = keyCands.filter(function (m) { return m.groupTitle === wantGroup })
          if (grpFiltered.length) keyCands = grpFiltered
        }
        if (anchorSect && keyCands.length) {
          var sectFiltered = keyCands.filter(function (m) { return m.sect === anchorSect })
          if (sectFiltered.length) keyCands = sectFiltered
        }
        var hitA = pickBest(keyCands)
        if (hitA) return hitA
      }

      if (anchorRowId.length) {
        var idCands = metas.filter(function (m) {
          if (anchorRowId.length >= 2) {
            return m.groupTitle === anchorRowId[0] && rowMetaCellAt(m, 1) === anchorRowId[1]
          }
          return m.groupTitle === anchorRowId[0] || m.cells[0] === anchorRowId[0]
        })
        var hitB = pickBest(idCands)
        if (hitB) return hitB
      }

      if (exactHash) {
        var byStatic = metas.find(function (m) { return m.staticBlk === blkNum })
        if (byStatic) return { type: 'tr', node: byStatic.tr }
      }
      return null
    }
    var tgs = B.targets()
    var bareB = B.bare(p.before || '')
    if (bareB) {
      var blkCands = tgs.filter(function (n) { return B.original(n) === bareB })
      if (blkCands.length > 1 && anchorSect) {
        var inSectBlk = blkCands.filter(function (n) { return domSectTitle(n) === anchorSect })
        if (inSectBlk.length) blkCands = inSectBlk
      }
      if (blkCands.length === 1) return { type: 'blk', node: blkCands[0] }
    }
    if (exactHash) {
      for (var ti = 0; ti < tgs.length; ti++) {
        var w2 = B.where(tgs[ti])
        if (w2 && w2.blk === blkNum && w2.cell === -1) return { type: 'blk', node: tgs[ti] }
      }
    }
    return null
  }

  function openServerStructuralTarget (p) {
    if (!B || !p) return
    commitActiveDraftSilent()
    setActiveNode(null)
    var isWait = p.ok === 0
    var isMine = isWait && B.S.me && p.uid === B.S.me.uid
    var opName = p.op === 'insert_after' ? '新增内容' : (p.op === 'delete' ? '删除内容' : '调整排序')
    UI.activeTarget = {
      key: 'srv::' + (p._id || (p.op + ':' + p.blk)),
      kind: 'server-struct',
      proposal: p,
      title: B.titleOf() + ' · ' + opName + (isWait ? '（待审）' : '（待上线）'),
      sub: (p.by || '?') + ' 提交 · 第 ' + (Number(p.blk) + 1) + ' 行',
      isMine: isMine,
      isWait: isWait
    }
    UI.drawerOpen = true
    UI.drawerTab = 'edit'
    document.body.classList.add('se-drawer-open')
    renderDrawer()
  }

  function paintServerStructural () {
    if (!B) return
    var all = (B.S.pend || []).concat(B.S.done || [])
    all.forEach(function (p) {
      if (!p || p.kind === 'rec') return
      if (p.op !== 'insert_after' && p.op !== 'delete') return
      var statusCls = p.ok === 1 ? 'se-pass' : 'se-wait'
      var tagCls = p.ok === 1 ? 'se-tag-pass' : 'se-tag-wait'
      var who = (p.by || '?') + (p.ok === 1 ? ' · 待上线' : ' · 待审')
      var anchor = findServerRowOrBlock(p)
      if (!anchor || !anchor.node) return

      if (p.op === 'delete') {
        var host = anchor.node
        host.classList.add(anchor.type === 'tr' ? 'se-row-deleted' : 'se-blk-deleted', statusCls)
        var isSubRow = anchor.type === 'tr' && host.firstElementChild && host.firstElementChild.tagName === 'TD'
        var badgeHost = anchor.type === 'tr'
          ? (isSubRow ? host.firstElementChild : (host.children[1] || host.firstElementChild))
          : host
        if (badgeHost) {
          if (anchor.type === 'tr') badgeHost.classList.add('se-has-tag')
          var dTag = document.createElement('span')
          dTag.className = 'se-tag ' + tagCls
          dTag.setAttribute('data-se-ignore', '1')
          dTag.setAttribute('data-se-preview', '1')
          dTag.textContent = who + '删除'
          dTag.onclick = function (ev) {
            ev.stopPropagation()
            openServerStructuralTarget(p)
          }
          badgeHost.appendChild(dTag)
        }
      } else if (p.op === 'insert_after' && anchor.type === 'tr' && anchor.node.parentNode) {
        var line = String(p.after || '')
        var spans = cellSpansSafe(line)
        var cells = spans && spans.length ? spans.map(function (sp) { return line.slice(sp[0], sp[1]) }) : [line]
        var tr = document.createElement('tr')
        tr.className = 'se-row-added ' + statusCls
        tr.setAttribute('data-se-ignore', '1')
        tr.setAttribute('data-se-preview', '1')
        cells.forEach(function (val, idx) {
          var td = document.createElement(idx === 0 ? 'th' : 'td')
          td.innerHTML = dialectToDisplayHtml(val, { here: B.HERE }) || '<span class="se-empty-hint">（未填）</span>'
          if (idx === 1 || (cells.length === 1 && idx === 0)) {
            td.classList.add('se-has-tag')
            var b = document.createElement('span')
            b.className = 'se-tag ' + tagCls
            b.textContent = who + '新增行'
            td.appendChild(b)
          }
          tr.appendChild(td)
        })
        tr.onclick = function () { openServerStructuralTarget(p) }
        anchor.node.parentNode.insertBefore(tr, anchor.node.nextSibling)
      } else if (p.op === 'insert_after' && anchor.type === 'blk' && anchor.node.parentNode) {
        var div = document.createElement('div')
        div.className = 'se-blk-added ' + statusCls
        div.setAttribute('data-se-ignore', '1')
        div.setAttribute('data-se-preview', '1')
        div.innerHTML = dialectToDisplayHtml(p.after, { here: B.HERE })
          + ' <span class="se-tag ' + tagCls + '">' + escHtml(who + '新增') + '</span>'
        div.onclick = function () { openServerStructuralTarget(p) }
        anchor.node.parentNode.insertBefore(div, anchor.node.nextSibling)
      }
    })

    UI.reorderBtns.forEach(function (entry) {
      var pendRo = findServerReorderForBlock(entry.blk, B.S.pend)
      var doneRo = !pendRo ? findServerReorderForBlock(entry.blk, B.S.done) : null
      var draftRo = UI.drafts[B.DOC + '::reorder:' + entry.blk.start]
      var b = entry.badge
      b.className = 'se-tag'
      if (pendRo) {
        b.hidden = false
        b.classList.add('se-tag-wait', 'se-wait')
        b.textContent = '待审'
      } else if (doneRo) {
        b.hidden = false
        b.classList.add('se-tag-pass', 'se-pass')
        b.textContent = '待上线'
      } else if (draftRo) {
        b.hidden = false
        b.classList.add('se-tag-draft')
        b.textContent = '草稿'
      } else {
        b.hidden = true
        b.textContent = ''
      }
    })
  }

  function paintDrafts () {
    if (!B) return
    document.querySelectorAll('[data-se-preview="1"]').forEach(function (n) { n.remove() })
    document.querySelectorAll('.se-has-tag').forEach(function (n) { n.classList.remove('se-has-tag') })
    document.querySelectorAll('.se-row-deleted, .se-blk-deleted, .se-draft').forEach(function (n) {
      if (n.classList.contains('se-draft') && !n.classList.contains('se-wait') && !n.classList.contains('se-pass')) {
        if (B.ORIG.has(n)) {
          n.innerHTML = B.ORIG.get(n)
          B.ORIG.delete(n)
        }
        n.classList.remove('se-hit')
      }
      if ((n.classList.contains('se-row-deleted') || n.classList.contains('se-blk-deleted')) && !n.classList.contains('se-hit')) {
        n.classList.remove('se-wait', 'se-pass')
      }
      n.classList.remove('se-row-deleted', 'se-blk-deleted', 'se-draft')
    })

    paintServerStructural()

    var drafts = docDrafts()
    var byDocPos = {}
    var byRecPath = {}
    drafts.forEach(function (d) {
      if (d.kind === 'rec') byRecPath[d.rec + '\0' + d.path] = d
      else if (d.op === 'replace') byDocPos[d.blk + ':' + d.cell] = d
    })

    B.targets().forEach(function (node) {
      var res = B.resolve(node)
      if (!res) return
      var d = byDocPos[res.blk + ':' + res.cell]
      if (!d) return
      if (!B.ORIG.has(node)) B.ORIG.set(node, node.innerHTML)
      node.classList.add('se-hit', 'se-draft')
      var was = document.createElement('span')
      was.className = 'se-was'
      var old = document.createElement('s')
      old.innerHTML = dialectToDisplayHtml(d.before, { here: B.HERE })
      was.appendChild(old)
      var tag = document.createElement('span')
      tag.className = 'se-by se-by-draft'
      tag.textContent = '本地草稿'
      was.appendChild(tag)
      node.innerHTML = dialectToDisplayHtml(d.after, { here: B.HERE }) || '<span class="na">（空）</span>'
      node.appendChild(was)
    })

    if (B.S.map) {
      B.ORIGIN.forEach(function (ids, node) {
        var matched = []
        ids.forEach(function (i) {
          var e = B.S.map.e[i]
          var d = byRecPath[e[0] + '\0' + e[1]]
          if (d) matched.push([i, d])
        })
        if (!matched.length) return
        if (!B.ORIG.has(node)) B.ORIG.set(node, node.innerHTML)
        node.classList.add('se-hit', 'se-draft')
        if (ids.length === 1) {
          var d0 = matched[0][1]
          if (node.tagName === 'UL') {
            var parts = String(d0.after || '').split(/\\\\|[、，,\r\n]+/).map(function (s) { return s.trim() }).filter(Boolean)
            node.innerHTML = parts.map(function (s) { return '<li>' + dialectToDisplayHtml(s, { here: B.HERE }) + '</li>' }).join('')
          } else {
            node.innerHTML = dialectToDisplayHtml(d0.after, { here: B.HERE }) || '<span class="na">（空）</span>'
          }
          var was2 = document.createElement(node.tagName === 'UL' ? 'li' : 'span')
          was2.className = 'se-was'
          var tag2 = document.createElement('span')
          tag2.className = 'se-by se-by-draft'
          tag2.textContent = '本地草稿'
          was2.appendChild(tag2)
          node.appendChild(was2)
        } else {
          matched.forEach(function (pair) {
            var e = B.S.map.e[pair[0]]
            var d = pair[1]
            var add = document.createElement('span')
            add.className = 'se-was se-add'
            add.setAttribute('data-se-preview', '1')
            add.innerHTML = dialectToDisplayHtml(d.after, { here: B.HERE }) || '<span class="na">（空）</span>'
            var tag = document.createElement('span')
            tag.className = 'se-by se-by-draft'
            tag.textContent = e[3] + ' · 本地草稿'
            add.appendChild(tag)
            node.appendChild(add)
          })
        }
      })
    }

    drafts.forEach(function (d) {
      if (d.op === 'delete') {
        B.targets().forEach(function (node) {
          var res = B.resolve(node)
          if (!res || res.blk !== d.blk) return
          var host = node.closest('tr') || node
          host.classList.add(host.tagName === 'TR' ? 'se-row-deleted' : 'se-blk-deleted')
        })
      } else if (d.op === 'insert_after' && d.meta && d.meta.isTable) {
        var anchorTr = null
        document.querySelectorAll('main table tbody tr').forEach(function (tr) {
          if (anchorTr || tr.hasAttribute('data-se-ignore')) return
          var cell = tr.firstElementChild
          var res = cell ? B.resolve(cell) : null
          if (res && res.blk === d.blk) anchorTr = tr
        })
        if (anchorTr && anchorTr.parentNode) {
          var previewTr = document.createElement('tr')
          previewTr.className = 'se-row-added'
          previewTr.setAttribute('data-se-ignore', '1')
          previewTr.setAttribute('data-se-preview', '1')
          var cells = d.meta.cells || []
          cells.forEach(function (val, idx) {
            var td = document.createElement(idx === 0 ? 'th' : 'td')
            td.innerHTML = dialectToDisplayHtml(val, { here: B.HERE }) || '<span class="se-empty-hint">（未填）</span>'
            if (idx === 1 || (cells.length === 1 && idx === 0)) {
              td.classList.add('se-has-tag')
              var badge = document.createElement('span')
              badge.className = 'se-tag se-tag-add'
              badge.textContent = '本地新增行'
              td.appendChild(badge)
            }
            previewTr.appendChild(td)
          })
          previewTr.onclick = function () { openInsertRowDraft(d) }
          anchorTr.parentNode.insertBefore(previewTr, anchorTr.nextSibling)
        }
      } else if (d.op === 'insert_after' && (!d.meta || !d.meta.isTable)) {
        var anchorNode = null
        B.targets().forEach(function (n) {
          if (anchorNode) return
          var r = B.resolve(n)
          if (r && r.blk === d.blk && r.cell === -1) anchorNode = n
        })
        if (anchorNode && anchorNode.parentNode) {
          var div = document.createElement('div')
          div.className = 'se-blk-added'
          div.setAttribute('data-se-ignore', '1')
          div.setAttribute('data-se-preview', '1')
          div.innerHTML = dialectToDisplayHtml(d.after, { here: B.HERE })
            + ' <span class="se-tag se-tag-add">本地新增块</span>'
          div.onclick = function () { openInsertBlkDraft(d) }
          anchorNode.parentNode.insertBefore(div, anchorNode.nextSibling)
        }
      }
    })

    updateBar()
  }

  function setActiveNode (node) {
    if (UI.activeNode) UI.activeNode.classList.remove('se-active')
    UI.activeNode = node || null
    if (UI.activeNode) UI.activeNode.classList.add('se-active')
  }

  function openNode (node) {
    if (!B || !node) return
    commitActiveDraftSilent()
    if (B.ORIGIN.has(node)) {
      openRecNode(node)
      return
    }
    var hostRowOrNode = (node.closest && node.closest('tr')) || node
    var matchServerDel = function (list) {
      return (list || []).filter(function (p) {
        if (!p || p.kind === 'rec' || p.op !== 'delete') return false
        var hit = findServerRowOrBlock(p)
        return Boolean(hit && hit.node === hostRowOrNode)
      })[0] || null
    }
    var delPend = matchServerDel(B.S.pend)
    var delDone = !delPend ? matchServerDel(B.S.done) : null
    var res = B.resolve(node)
    if (!res) {
      if (delPend || delDone) {
        openServerStructuralTarget(delPend || delDone)
        return
      }
      toast('这一处的原文已变更或无法唯一定位，请刷新页面后重试')
      return
    }
    setActiveNode(node)
    var before = res.before
    var inTable = B.inTableOf(res)
    var draftKey = B.DOC + '::blk:' + res.blk + ':cell:' + res.cell
    var existingDraft = UI.drafts[draftKey]

    var props = B.proposals(node)
    var mine = props.filter(function (p) { return p.ok === 0 && p.uid === B.S.me.uid })[0]
    var other = props.filter(function (p) { return p.ok === 0 && p.uid !== B.S.me.uid })[0]
    var approved = props.filter(function (p) { return p.ok === 1 && B.bare(p.before) !== B.bare(p.after) })[0]

    var curVal = existingDraft ? existingDraft.after : (mine ? mine.after : before)
    var alerts = []
    if (mine) {
      alerts.push({ cls: 'wait', text: '你此前已提交待审修改；继续修改将覆盖你的待审，或可一键撤回。', withdrawId: mine._id })
    } else if (other) {
      alerts.push({ cls: 'wait', text: (other.by || '他人') + ' 已有待审提案：', otherAfter: other.after })
    } else if (approved) {
      alerts.push({ cls: 'pass', text: '此格已由 ' + (approved.by || '?') + ' 修改通过（待上线）。当前可直接基于已审新版二次编辑。' })
    }

    if (delPend) {
      var delMine = Boolean(B.S.me && delPend.uid === B.S.me.uid)
      alerts.push({
        cls: 'wait',
        text: (delMine ? '你已提交删除此行/块（待审）。' : (delPend.by || '他人') + ' 已提交删除此行/块（待审）。'),
        withdrawId: delMine ? delPend._id : ''
      })
    } else if (delDone) {
      alerts.push({
        cls: 'pass',
        text: '此行/块已由 ' + (delDone.by || '?') + ' 审核通过删除（待上线）。'
      })
    }

    var tr = node.closest && node.closest('tr')
    var tbl = tr && tr.closest('table')
    var isDocTableRow = Boolean(B.DOC.indexOf('docs/') === 0 && B.DOC !== 'docs/palette'
      && tr && tr.parentElement && tr.parentElement.tagName === 'TBODY' && !tr.classList.contains('lane') && tbl)
    var isDocProse = Boolean(B.DOC.indexOf('docs/') === 0 && B.DOC !== 'docs/palette' && !inTable
      && /^(P|LI|DT|DD)$/.test(node.tagName))
    var tierCols = tbl ? tierColsOf(tbl) : {}
    var head = Boolean(node.closest && node.closest('thead'))
    var T = B.terms()
    var g6 = B.DOC.indexOf('docs/') === 0 && (T.g6 || []).indexOf(B.DOC.slice(5)) >= 0 && !head && res.cell !== 0

    var colLabel = '正文'
    var fallbackCellLabel = false
    if (tbl && inTable) {
      var hs = tableHeadersOf(tbl)
      if (hs[res.cell]) colLabel = hs[res.cell]
    } else if (inTable) {
      var raidLbl = labelForRaidCell(node)
      if (raidLbl) colLabel = raidLbl
      else { colLabel = '第 ' + (res.cell + 1) + ' 格'; fallbackCellLabel = true }
    }

    var rowTitle = (res.anchor && res.anchor.rowId && res.anchor.rowId.length)
      ? res.anchor.rowId.map(B.bare).filter(Boolean).join(' · ')
      : B.titleOf()

    var subText = B.titleOf() + ' · 第 ' + (res.blk + 1) + ' 行'
      + (res.cell >= 0 && !fallbackCellLabel ? ' · 第 ' + (res.cell + 1) + ' 格' : '')

    UI.activeTarget = {
      key: draftKey,
      kind: 'doc',
      op: 'replace',
      blk: res.blk,
      end: res.end,
      cell: res.cell,
      anchor: res.anchor,
      title: rowTitle + ' · ' + colLabel,
      sub: subText,
      alerts: alerts,
      struct: isDocTableRow
        ? { type: 'table-row', table: tbl, tr: tr, blk: res.blk, groupFirst: isGroupFirstRow(B.S.lines, res.blk, tr) }
        : (isDocProse ? { type: 'prose-blk', node: node, blk: res.blk, end: res.end, tag: node.tagName } : null),
      fields: [{
        draftKey: draftKey,
        kind: 'doc',
        label: colLabel,
        inCell: inTable,
        numericOnly: Boolean(inTable && tierCols[res.cell]),
        g6: g6,
        head: head,
        blk: res.blk,
        cell: res.cell,
        anchor: res.anchor,
        before: before,
        value: curVal,
        mode: 'rich'
      }]
    }
    UI.drawerOpen = true
    UI.drawerTab = 'edit'
    document.body.classList.add('se-drawer-open')
    renderDrawer()
    focusFirstEditor()
  }

  function openRecNode (node) {
    setActiveNode(node)
    var ids = B.ORIGIN.get(node) || []
    if (!ids.length || !B.S.map) return
    var fields = ids.map(function (i) {
      var e = B.S.map.e[i]
      var before = B.recNow(i)
      var dk = 'rec::' + e[0] + '::' + e[1]
      var existing = UI.drafts[dk]
      var mine = B.S.pend.filter(function (p) {
        return p.kind === 'rec' && p.rec === e[0] && p.path === e[1] && p.uid === B.S.me.uid
      })[0]
      var other = B.S.pend.filter(function (p) {
        return p.kind === 'rec' && p.rec === e[0] && p.path === e[1] && p.uid !== B.S.me.uid
      })[0]
      var isPerk = PERK_PATH_RE.test(e[1])
      var isMw = e[1].endsWith('/masterwork')
      var curVal = existing ? existing.after : (mine ? mine.after : before)
      return {
        draftKey: dk,
        kind: 'rec',
        rec: e[0],
        path: e[1],
        label: e[3],
        inCell: !B.PROSE_REC.test(e[1]),
        isPerk: isPerk,
        isMw: isMw,
        before: before,
        value: curVal,
        mode: isPerk ? 'perk' : 'rich',
        mine: mine || null,
        other: other || null,
        approved: Boolean(B.S.recNow[e[0]] && before !== e[2])
      }
    })

    var f0 = fields[0]
    var alerts = []
    fields.forEach(function (f) {
      var prefix = fields.length > 1 ? '【' + f.label + '】' : ''
      if (f.mine) {
        alerts.push({ cls: 'wait', text: prefix + '你已有待审提案；修改将覆盖你的待审，或点击下方撤回。', withdrawId: f.mine._id })
      } else if (f.other) {
        alerts.push({ cls: 'wait', text: prefix + (f.other.by || '他人') + ' 已有待审提案：', otherAfter: f.other.after })
      } else if (f.approved) {
        alerts.push({ cls: 'pass', text: prefix + '此记录已有已通过修改（待上线），当前展示最新已审内容，可直接继续编辑。' })
      }
    })

    UI.activeTarget = {
      key: f0.draftKey,
      kind: 'rec',
      title: fields.length > 1 ? f0.label.split(' · ')[0] + '（' + fields.length + ' 个字段）' : f0.label,
      sub: B.titleOf() + ' · 共享条目字段',
      subTitle: f0.rec + ' → ' + f0.path,
      alerts: alerts,
      fields: fields
    }
    UI.drawerOpen = true
    UI.drawerTab = 'edit'
    document.body.classList.add('se-drawer-open')
    renderDrawer()
    focusFirstEditor()
  }

  function openNewAuthorTarget (rec) {
    commitActiveDraftSilent()
    setActiveNode(rec.el)
    var recId = 'inventory-items/' + rec.item.key
    var name = rec.name || rec.item.key
    var explainPath = resolveLgpigExplainPath(B.DOC, B.S.map)
    var defs = [
      ['i18n/zh-CN/site_authors/LGpig/lgpig_tier', name + ' · 小棒猪评级', false],
      [explainPath, name + ' · 小棒猪简评', false],
      ['i18n/zh-CN/site_authors/LGpig/notes', name + ' · 补充备注', false]
    ]
    var fields = defs.map(function (def) {
      var dk = 'rec::' + recId + '::' + def[0]
      var before = B.recNowByKey(recId, def[0], '')
      var existing = UI.drafts[dk]
      return {
        draftKey: dk,
        kind: 'rec',
        rec: recId,
        path: def[0],
        label: def[1],
        inCell: true,
        isPerk: false,
        before: before,
        value: existing ? existing.after : before,
        mode: 'rich'
      }
    })
    UI.activeTarget = {
      key: fields[0].draftKey,
      kind: 'rec',
      title: name + ' · 补充作者评价',
      sub: '尚未录入作者评价，填写后将随改动一并提交审核',
      subTitle: recId,
      alert: { cls: 'pass', text: '填写任意一项后将自动加入草稿篮，审核通过后立即生效。' },
      fields: fields
    }
    UI.drawerOpen = true
    UI.drawerTab = 'edit'
    document.body.classList.add('se-drawer-open')
    renderDrawer()
    focusFirstEditor()
  }

  function startInsertTableRow (tbl, tr, duplicate) {
    commitActiveDraftSilent()
    var firstCell = tr.firstElementChild
    var res = firstCell ? B.resolve(firstCell) : null
    if (!res) { toast('无法定位锚点行，请刷新后重试'); return }
    var rowLine = B.S.lines[res.blk] || ''
    var spans = B.cellSpans(rowLine)
    if (!spans || !spans.length) { toast('无法读取该行格数'); return }
    var headers = tableHeadersOf(tbl)
    while (headers.length < spans.length) headers.push('第 ' + (headers.length + 1) + ' 列')
    var cells = duplicate
      ? spans.map(function (sp) { return rowLine.slice(sp[0], sp[1]) })
      : spans.map(function () { return '' })
    var tierCols = tierColsOf(tbl)
    var key = B.DOC + '::ins:' + res.blk + ':' + Date.now()
    var draft = {
      key: key,
      doc: B.DOC,
      kind: 'doc',
      op: 'insert_after',
      blk: res.blk,
      cell: -1,
      before: rowLine,
      after: '| ' + cells.join(' | ') + ' |',
      anchor: B.anchorFromLines(res.blk, 0),
      label: B.titleOf() + ' · 在第 ' + (res.blk + 1) + ' 行后' + (duplicate ? '复制插入行' : '插入新行'),
      meta: { isTable: true, headers: headers, cells: cells, tierCols: tierCols }
    }
    UI.drafts[key] = draft
    saveAllDrafts()
    paintDrafts()
    openInsertRowDraft(draft)
  }

  function openInsertRowDraft (draft) {
    var headers = (draft.meta && draft.meta.headers) || []
    var cells = (draft.meta && draft.meta.cells) || []
    var tierCols = (draft.meta && draft.meta.tierCols) || {}
    UI.activeTarget = {
      key: draft.key,
      kind: 'row-add',
      op: 'insert_after',
      focusedColIdx: 0,
      title: draft.label,
      sub: '逐列填写，共 ' + headers.length + ' 列；聚焦到某一列时展开工具栏',
      fields: headers.map(function (h, i) {
        return {
          draftKey: draft.key,
          colIdx: i,
          kind: 'row-add',
          label: h,
          inCell: true,
          numericOnly: Boolean(tierCols[i]),
          before: '',
          value: cells[i] || '',
          mode: 'rich'
        }
      })
    }
    UI.drawerOpen = true
    UI.drawerTab = 'edit'
    document.body.classList.add('se-drawer-open')
    renderDrawer()
    focusFirstEditor()
  }

  function startInsertBlk (blkInfo) {
    commitActiveDraftSilent()
    var origText = B.S.lines.slice(blkInfo.blk, blkInfo.end + 1).join('\n')
    var isChangelog = B.DOC === 'docs/changelog'
    var isList = blkInfo.tag === 'LI' || isChangelog
    var initAfter = isChangelog ? '- {act|新增}' : (isList ? '- ' : '')
    var key = B.DOC + '::ins:' + blkInfo.blk + ':' + Date.now()
    var draft = {
      key: key,
      doc: B.DOC,
      kind: 'doc',
      op: 'insert_after',
      blk: blkInfo.blk,
      cell: -1,
      before: origText,
      after: initAfter,
      anchor: B.anchorFromLines(blkInfo.blk, -1),
      label: B.titleOf() + ' · 在第 ' + (blkInfo.blk + 1) + ' 行后新增' + (isList ? '条目' : '段落'),
      meta: { isTable: false, isChangelog: isChangelog, isList: isList }
    }
    UI.drafts[key] = draft
    saveAllDrafts()
    paintDrafts()
    openInsertBlkDraft(draft)
  }

  function openInsertBlkDraft (draft) {
    var isChangelog = Boolean(draft.meta && draft.meta.isChangelog)
    UI.activeTarget = {
      key: draft.key,
      kind: 'blk-add',
      op: 'insert_after',
      isChangelog: isChangelog,
      title: draft.label,
      sub: '填写完成后自动暂存进草稿篮',
      fields: [{
        draftKey: draft.key,
        kind: 'blk-add',
        label: isChangelog ? '更新日志条目（类型自动同步）' : '新增正文内容',
        inCell: false,
        before: '',
        value: draft.after || '',
        mode: 'rich'
      }]
    }
    UI.drawerOpen = true
    UI.drawerTab = 'edit'
    document.body.classList.add('se-drawer-open')
    renderDrawer()
    focusFirstEditor()
  }

  function stageDeleteTarget (struct) {
    commitActiveDraftSilent()
    if (struct.type === 'table-row') {
      if (struct.groupFirst) {
        toast('此行为合并分组首行，不能直接删除，避免破坏合并单元格结构')
        return
      }
      var rowLine = B.S.lines[struct.blk] || ''
      var key = B.DOC + '::del:' + struct.blk
      UI.drafts[key] = {
        key: key,
        doc: B.DOC,
        kind: 'doc',
        op: 'delete',
        blk: struct.blk,
        cell: -1,
        before: rowLine,
        after: '',
        anchor: B.anchorFromLines(struct.blk, 0),
        label: B.titleOf() + ' · 删除第 ' + (struct.blk + 1) + ' 行'
      }
      saveAllDrafts()
      paintDrafts()
      toast('已标记删除此行（提交前可在草稿篮随时撤销）')
      return
    }
    if (struct.type === 'prose-blk') {
      var orig = B.S.lines.slice(struct.blk, struct.end + 1).join('\n')
      var key2 = B.DOC + '::del:' + struct.blk
      UI.drafts[key2] = {
        key: key2,
        doc: B.DOC,
        kind: 'doc',
        op: 'delete',
        blk: struct.blk,
        cell: -1,
        before: orig,
        after: '',
        anchor: B.anchorFromLines(struct.blk, -1),
        label: B.titleOf() + ' · 删除第 ' + (struct.blk + 1) + ' 行块'
      }
      saveAllDrafts()
      paintDrafts()
      toast('已标记删除此块（提交前可在草稿篮随时撤销）')
    }
  }

  function loadWeaponsIndex () {
    if (UI.weaponsCache) return Promise.resolve(UI.weaponsCache)
    if (UI.weaponsLoading) return UI.weaponsLoading
    var url = (B ? B.HERE : '') + 'weapons/index.json.gz'
    var p
    if (window.starsideBoot && typeof window.starsideBoot.load === 'function') {
      p = window.starsideBoot.load(url, '')
    } else if (typeof fetch === 'function') {
      p = fetch(url).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status)
        if (typeof DecompressionStream === 'function') {
          return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json()
        }
        return r.json()
      })
    } else {
      return Promise.reject(new Error('fetch unavailable'))
    }
    UI.weaponsLoading = p.then(function (res) {
      var data = (res && res.data && res.data.w) ? res.data : res
      UI.weaponsCache = data
      UI.weaponsLoading = null
      return data
    }, function (err) {
      UI.weaponsLoading = null
      throw err
    })
    return UI.weaponsLoading
  }

  function openReorderTarget (blk) {
    commitActiveDraftSilent()
    setActiveNode(null)
    var key = B.DOC + '::reorder:' + blk.start
    var origText = blk.lines.join('\n')
    var existing = UI.drafts[key]
    var curLines = existing ? String(existing.after || '').split('\n').filter(Boolean) : blk.lines.slice()
    var items = blk.kind === 'cards'
      ? String(curLines[0] || '').replace(/^卡片：/, '').split('、').filter(Boolean)
      : curLines.slice()
    var origItems = blk.kind === 'cards'
      ? String(blk.lines[0] || '').replace(/^卡片：/, '').split('、').filter(Boolean)
      : blk.lines.slice()
    var grpShort = shortGroupLabel(blk.group)

    UI.activeTarget = {
      key: key,
      kind: 'reorder',
      op: 'reorder',
      blk: blk.start,
      blockRef: blk,
      sect: blk.sect,
      group: blk.group || '',
      rKind: blk.kind,
      origText: origText,
      origItems: origItems,
      items: items,
      addedWeapon: null,
      showAllRarity: false,
      previewPend: false,
      title: (blk.sect || B.titleOf()) + (grpShort ? ' · ' + grpShort : '') + ' · 调整排序与管理条目',
      sub: blk.kind === 'cards' ? '拖拽或使用上下箭头调整卡片顺序，底部可添加站内卡片' : '拖拽调整名次、移出条目，或从武器库加入新武器'
    }
    UI.drawerOpen = true
    UI.drawerTab = 'edit'
    document.body.classList.add('se-drawer-open')
    renderDrawer()
    if (blk.kind === 'cards' && !(typeof window !== 'undefined' && Array.isArray(window.starsidePages))) {
      void ensurePagesList().then(function () {
        if (UI.activeTarget && UI.activeTarget.key === key) renderDrawer()
      })
    }
    if (blk.kind === 'keys' && /^keys\/(legendary-|shopping-|exotic-weapon)/.test(B.DOC) && !UI.weaponsCache) {
      void loadWeaponsIndex().then(function () {
        if (UI.activeTarget && UI.activeTarget.key === key) {
          var lbl = UI.drawer && UI.drawer.querySelector('#se-wpn-lbl')
          if (lbl && UI.weaponsCache && UI.weaponsCache.w) {
            lbl.textContent = '+ 从武器库加入武器（共 ' + UI.weaponsCache.w.length + ' 把已入库）'
          }
        }
      }, function () {})
    }
  }

  function stageReorderDraft (T) {
    var nextText = T.rKind === 'cards' ? '卡片：' + T.items.join('、') : T.items.join('\n')
    var grpShort = shortGroupLabel(T.group)
    if (nextText === T.origText || !T.items.length) {
      delete UI.drafts[T.key]
    } else {
      UI.drafts[T.key] = {
        key: T.key,
        doc: B.DOC,
        kind: 'doc',
        op: 'reorder',
        blk: T.blk,
        cell: -1,
        before: T.origText,
        after: nextText,
        anchor: T.sect ? { sect: T.sect } : null,
        label: (T.sect || B.titleOf()) + (grpShort ? ' · ' + grpShort : '') + ' · 榜单排序与条目管理'
      }
    }
    saveAllDrafts()
    paintDrafts()
    updateBar()
  }

  function prefetchAddedWeaponRec (T, aw) {
    if (!B || !aw) return
    var recId = 'inventory-items/' + aw.hash
    aw.loading = true
    aw.error = ''
    var reqRecs = {}
    reqRecs[recId] = ''
    B.call('pend', { doc: B.DOC, recs: reqRecs }).then(function (r) {
      var entry = r && r.recs && r.recs[recId]
      var flat = entry && entry.json ? JSON.parse(entry.json) : {}
      B.S.recNow[recId] = { flat: flat, by: (entry && entry.by) || '' }
      aw.loading = false
      aw.error = ''
      if (UI.activeTarget === T && T.addedWeapon === aw) renderDrawer()
    }, function (e) {
      aw.loading = false
      aw.error = '读取该武器当前站内字段失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message)
      if (UI.activeTarget === T && T.addedWeapon === aw) renderDrawer()
    })
  }

  function renderReorderView (body, foot, T) {
    var cardMap = T.rKind === 'cards' ? getCardTitleMap() : {}
    var pendRo = findServerReorderForBlock(T.blockRef, B.S.pend)
    var doneRo = !pendRo ? findServerReorderForBlock(T.blockRef, B.S.done) : null
    var pendMine = Boolean(pendRo && B.S.me && pendRo.uid === B.S.me.uid)

    var html = '<div class="se-ctx">'
      + '<div class="se-ctx-title">' + escHtml(T.title) + '</div>'
      + '<div class="se-ctx-sub">' + escHtml(T.sub) + '</div>'

    if (pendRo) {
      html += '<div class="se-ctx-alert">'
        + '<div>' + escHtml((pendMine ? '你' : (pendRo.by || '他人')) + '已提交本分节的排序调整（待审）。') + '</div>'
        + '<div class="se-ctx-act-row">'
        + '<button type="button" class="se-mini" id="se-ro-toggle-pend">' + (T.previewPend ? '返回编辑列表' : '查看待审新序') + '</button>'
      if (pendMine) {
        html += '<button type="button" class="se-btn" id="se-ro-withdraw">撤回我的待审</button>'
          + '<button type="button" class="se-btn" id="se-ro-withdraw-keep">撤回并留回草稿</button>'
      }
      html += '</div></div>'
    } else if (doneRo) {
      html += '<div class="se-ctx-alert pass">'
        + '<div>' + escHtml('本分节排序调整已由 ' + (doneRo.by || '?') + ' 审核通过（待上线）。') + '</div>'
        + '</div>'
    }
    html += '</div>'

    var isWeaponList = T.rKind === 'keys' && /^keys\/(legendary-|shopping-|exotic-weapon)/.test(B.DOC)
    if (isWeaponList && !T.previewPend) {
      var wCount = UI.weaponsCache && Array.isArray(UI.weaponsCache.w) ? UI.weaponsCache.w.length : 0
      var rarScoped = /^keys\/(legendary-|shopping-|exotic-weapon)/.test(B.DOC)
      html += '<div class="se-add-wpn-box">'
        + '<div class="se-add-wpn-head">'
        + '<label class="se-field-label" id="se-wpn-lbl" for="se-wpn-q">+ 从武器库加入武器' + (wCount ? '（共 ' + wCount + ' 把已入库）' : '') + '</label>'
        + (rarScoped
          ? '<label class="se-chk"><input type="checkbox" id="se-wpn-all-rar"' + (T.showAllRarity ? ' checked' : '') + '> 显示全部稀有度</label>'
          : '')
        + '</div>'
        + '<input type="search" id="se-wpn-q" class="se-input" placeholder="搜索武器名称或编号">'
        + '<div class="se-wpn-hits" id="se-wpn-hits" hidden></div>'
        + '</div>'
    }

    var explainPath = resolveLgpigExplainPath(B.DOC, B.S.map)
    var nwDefs = [
      { path: 'i18n/zh-CN/site_authors/LGpig/lgpig_tier', label: '小棒猪评级', ph: '如：清怪 T1', isPerk: false },
      { path: 'i18n/zh-CN/site_authors/LGpig/perk1', label: '推荐第 3 栏', ph: '如：医治、混沌重塑', isPerk: true },
      { path: 'i18n/zh-CN/site_authors/LGpig/perk2', label: '推荐第 4 栏', ph: '如：燃烧野心、狂暴', isPerk: true },
      { path: explainPath, label: '小棒猪简评', ph: '一句话说明获取理由与适用场景', isPerk: false }
    ]

    if (T.addedWeapon && !T.previewPend) {
      var aw = T.addedWeapon
      var recId = 'inventory-items/' + aw.hash
      html += '<div class="se-new-wpn-card">'
        + '<div class="se-ctx-title">已加入「' + escHtml(aw.name) + '」· 可选补录站内评价</div>'
      if (aw.loading) {
        html += '<div class="se-ctx-sub">正在读取该武器当前站内字段…</div>'
      } else if (aw.error) {
        html += '<div class="se-basket-err">' + escHtml(aw.error) + '</div>'
          + '<button type="button" class="se-mini" id="se-nw-retry">重试读取</button>'
      }
      html += '<div class="se-new-wpn-grid">'
      nwDefs.forEach(function (def, di) {
        var p = def.path
        var dk = 'rec::' + recId + '::' + p
        var beforeVal = B.recNowByKey(recId, p, '')
        var rawVal = UI.drafts[dk] ? UI.drafts[dk].after : beforeVal
        var dispVal = def.isPerk ? formatPerkForSimpleInput(rawVal) : rawVal
        var inpId = 'se-nw-' + di
        html += '<div class="se-nw-row">'
          + '<div class="se-nw-lbl"><label for="' + inpId + '">' + escHtml(def.label) + '</label>'
          + (beforeVal && !aw.loading && !aw.error ? '<span class="se-nw-hint">已有数据，未改则保留原值</span>' : '')
          + '</div>'
          + '<input type="text" id="' + inpId + '" class="se-input" data-nw-idx="' + di + '" data-nw-path="' + escHtml(p) + '" placeholder="' + escHtml(def.ph)
          + '" value="' + escHtml(dispVal) + '"' + (aw.loading || aw.error ? ' disabled' : '') + '>'
          + '</div>'
      })
      html += '</div></div>'
    }

    var displayItems = T.items
    if (T.previewPend && pendRo) {
      var pRaw = String(pendRo.after || '').trim()
      displayItems = T.rKind === 'cards'
        ? pRaw.replace(/^卡片：/, '').split('、').filter(Boolean)
        : pRaw.split('\n').filter(Boolean)
      html += '<div class="se-ctx-sub se-ro-pend-note">以下为待审提案的新顺序预览（只读）：</div>'
    }

    html += '<ul class="se-ro-list" id="se-ro-list">'
    displayItems.forEach(function (line, idx) {
      var name
      if (T.rKind === 'cards') {
        name = cardMap[line] || line
      } else {
        var parts = line.split('  ')
        name = parts.length > 1 ? parts.slice(1).join('  ') : line
      }
      var isNew = T.origItems.indexOf(line) < 0
      html += '<li class="se-ro-item' + (isNew ? ' is-new' : '') + '"' + (T.previewPend ? '' : ' draggable="true"') + ' data-ro-idx="' + idx + '">'
        + '<span class="se-ro-drag" aria-hidden="true">' + GRIP_SVG + '</span>'
        + '<span class="se-ro-num">#' + (idx + 1) + '</span>'
        + '<span class="se-ro-name" title="' + escHtml(line) + '">' + escHtml(name) + (isNew ? ' <span class="se-tag se-tag-add">新增</span>' : '') + '</span>'
      if (!T.previewPend) {
        html += '<span class="se-ro-ops">'
          + '  <button type="button" class="se-mini" data-ro-act="top" data-ro-i="' + idx + '" title="置顶"' + (idx === 0 ? ' disabled' : '') + '>顶</button>'
          + '  <button type="button" class="se-mini" data-ro-act="up" data-ro-i="' + idx + '" title="上移"' + (idx === 0 ? ' disabled' : '') + '>↑</button>'
          + '  <button type="button" class="se-mini" data-ro-act="down" data-ro-i="' + idx + '" title="下移"' + (idx === displayItems.length - 1 ? ' disabled' : '') + '>↓</button>'
          + '  <button type="button" class="se-mini" data-ro-act="del" data-ro-i="' + idx + '" title="移出本清单"' + (displayItems.length <= 1 ? ' disabled' : '') + '>移出</button>'
          + '</span>'
      }
      html += '</li>'
    })
    html += '</ul>'

    if (T.rKind === 'cards' && !T.previewPend) {
      var pagesArr = (typeof window !== 'undefined' && Array.isArray(window.starsidePages)) ? window.starsidePages : []
      var cands = cardCandidates(T.origItems, T.items, pagesArr, cardMap)
      html += '<div class="se-add-card-box">'
        + '<label class="se-field-label" for="se-card-q">+ 添加卡片</label>'
      if (cands.removed.length) {
        html += '<div class="se-card-restore">'
        cands.removed.forEach(function (rc) {
          html += '<button type="button" class="se-mini se-mini-add" data-add-card="' + escHtml(rc.slug) + '">+ 恢复：' + escHtml(rc.title) + '</button>'
        })
        html += '</div>'
      }
      html += '<input type="search" id="se-card-q" class="se-input" placeholder="搜索站内资料页添加卡片…">'
        + '<div class="se-wpn-hits" id="se-card-hits" hidden></div>'
        + '</div>'
    }

    body.innerHTML = html

    var tPend = body.querySelector('#se-ro-toggle-pend')
    if (tPend) {
      tPend.onclick = function () {
        T.previewPend = !T.previewPend
        renderDrawer()
      }
    }
    var doWithdrawReorder = function (keepInDraft) {
      if (!pendRo || !pendRo._id) return
      var afterKeep = pendRo.after
      var wBtn = body.querySelector('#se-ro-withdraw')
      var kBtn = body.querySelector('#se-ro-withdraw-keep')
      if (wBtn) wBtn.disabled = true
      if (kBtn) kBtn.disabled = true
      B.call('edrop', { id: pendRo._id }).then(function () {
        return B.reload()
      }).then(function () {
        if (keepInDraft && afterKeep) {
          var keptItems = T.rKind === 'cards'
            ? String(afterKeep).replace(/^卡片：/, '').split('、').filter(Boolean)
            : String(afterKeep).split('\n').filter(Boolean)
          T.items = keptItems
          T.previewPend = false
          stageReorderDraft(T)
        } else {
          T.previewPend = false
        }
        B.shade()
        renderDrawer()
        toast(keepInDraft ? '已撤回待审并保留至草稿篮' : '已撤回你的待审排序')
      }, function (e) {
        if (wBtn) wBtn.disabled = false
        if (kBtn) kBtn.disabled = false
        toast('撤回失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message))
      })
    }
    var roWd = body.querySelector('#se-ro-withdraw')
    if (roWd) roWd.onclick = function () { doWithdrawReorder(false) }
    var roWdKeep = body.querySelector('#se-ro-withdraw-keep')
    if (roWdKeep) roWdKeep.onclick = function () { doWithdrawReorder(true) }

    if (!T.previewPend) {
      var dragFrom = -1
      var list = body.querySelector('#se-ro-list')
      list.querySelectorAll('.se-ro-item').forEach(function (li) {
        li.ondragstart = function () {
          dragFrom = Number(li.getAttribute('data-ro-idx'))
          li.classList.add('is-dragging')
        }
        li.ondragend = function () { li.classList.remove('is-dragging') }
        li.ondragover = function (ev) { ev.preventDefault(); li.classList.add('is-over') }
        li.ondragleave = function () { li.classList.remove('is-over') }
        li.ondrop = function (ev) {
          ev.preventDefault()
          li.classList.remove('is-over')
          var to = Number(li.getAttribute('data-ro-idx'))
          if (dragFrom >= 0 && to >= 0 && dragFrom !== to) {
            var moved = T.items.splice(dragFrom, 1)[0]
            T.items.splice(to, 0, moved)
            stageReorderDraft(T)
            renderDrawer()
          }
        }
      })

      list.querySelectorAll('[data-ro-act]').forEach(function (btn) {
        btn.onclick = function () {
          var act = btn.getAttribute('data-ro-act')
          var i = Number(btn.getAttribute('data-ro-i'))
          if (act === 'top' && i > 0) {
            T.items.unshift(T.items.splice(i, 1)[0])
          } else if (act === 'up' && i > 0) {
            var a = T.items[i]; T.items[i] = T.items[i - 1]; T.items[i - 1] = a
          } else if (act === 'down' && i < T.items.length - 1) {
            var b = T.items[i]; T.items[i] = T.items[i + 1]; T.items[i + 1] = b
          } else if (act === 'del' && T.items.length > 1) {
            T.items.splice(i, 1)
          }
          stageReorderDraft(T)
          renderDrawer()
        }
      })
    }

    if (T.addedWeapon && !T.previewPend) {
      var awRec = 'inventory-items/' + T.addedWeapon.hash
      var awName = T.addedWeapon.name
      var retryBtn = body.querySelector('#se-nw-retry')
      if (retryBtn) {
        retryBtn.onclick = function () {
          prefetchAddedWeaponRec(T, T.addedWeapon)
          renderDrawer()
        }
      }
      body.querySelectorAll('[data-nw-path]').forEach(function (inp) {
        inp.oninput = function () {
          var di = Number(inp.getAttribute('data-nw-idx'))
          var def = nwDefs[di]
          var p = inp.getAttribute('data-nw-path')
          var dk = 'rec::' + awRec + '::' + p
          var before = B.recNowByKey(awRec, p, '')
          var v = def && def.isPerk ? normalizePerkSimpleInput(inp.value) : inp.value.trim()
          if (v === before) delete UI.drafts[dk]
          else {
            UI.drafts[dk] = {
              key: dk, doc: B.DOC, kind: 'rec', op: 'replace',
              rec: awRec, path: p, label: awName + ' · ' + (def ? def.label : p.split('/').pop()),
              before: before, after: v
            }
          }
          saveAllDrafts()
          updateBar()
        }
      })
    }

    var wq = body.querySelector('#se-wpn-q')
    var wh = body.querySelector('#se-wpn-hits')
    var allRar = body.querySelector('#se-wpn-all-rar')
    if (wq && wh) {
      var runSearch = function () {
        var q = wq.value.trim().toLowerCase()
        if (!q) { wh.hidden = true; return }
        wh.hidden = false
        if (!UI.weaponsCache) {
          wh.textContent = '正在载入武器库索引…'
          void loadWeaponsIndex().then(runSearch, function (e) {
            wh.textContent = '载入武器库失败：' + e.message
          })
          return
        }
        var lbl = body.querySelector('#se-wpn-lbl')
        if (lbl && UI.weaponsCache.w) {
          lbl.textContent = '+ 从武器库加入武器（共 ' + UI.weaponsCache.w.length + ' 把已入库）'
        }
        var v = UI.weaponsCache.v || {}
        var pool = filterWeaponsByDoc(UI.weaponsCache.w || [], B.DOC, T.showAllRarity)
        var hits = pool.filter(function (row) {
          return String(row[1] || '').toLowerCase().indexOf(q) >= 0 || String(row[0] || '').indexOf(q) >= 0
        }).slice(0, 10)
        if (!hits.length) {
          wh.textContent = T.showAllRarity ? '未找到匹配武器' : '未找到匹配的当前稀有度武器（可勾选「显示全部稀有度」）'
          return
        }
        wh.innerHTML = hits.map(function (row) {
          return '<button type="button" class="se-ac-item" data-whash="' + escHtml(row[0]) + '" data-wname="' + escHtml(row[1]) + '">'
            + '<span>' + escHtml(row[1]) + '</span>'
            + '<span class="se-ac-kind">' + escHtml(formatWeaponMeta(row, v)) + '</span>'
            + '</button>'
        }).join('')
        wh.querySelectorAll('[data-whash]').forEach(function (btn) {
          btn.onclick = function () {
            var hash = btn.getAttribute('data-whash')
            var name = btn.getAttribute('data-wname')
            var entryLine = hash + '  ' + name
            if (T.items.some(function (l) { return l.indexOf(hash + ' ') === 0 })) {
              toast('「' + name + '」已在本清单中')
              return
            }
            T.items.push(entryLine)
            T.addedWeapon = { hash: hash, name: name, loading: true, error: '' }
            stageReorderDraft(T)
            renderDrawer()
            toast('已加入「' + name + '」到清单末尾')
            prefetchAddedWeaponRec(T, T.addedWeapon)
          }
        })
      }
      wq.onfocus = function () { if (!UI.weaponsCache) void loadWeaponsIndex().catch(function () {}) }
      wq.oninput = runSearch
      if (allRar) {
        allRar.onchange = function () {
          T.showAllRarity = Boolean(allRar.checked)
          runSearch()
        }
      }
    }

    if (T.rKind === 'cards' && !T.previewPend) {
      var addCardSlug = function (slug) {
        if (!slug || T.items.indexOf(slug) >= 0) {
          toast('该卡片已在本组中')
          return
        }
        T.items.push(slug)
        stageReorderDraft(T)
        renderDrawer()
        toast('已添加卡片「' + (cardMap[slug] || slug) + '」')
      }
      body.querySelectorAll('[data-add-card]').forEach(function (btn) {
        btn.onclick = function () { addCardSlug(btn.getAttribute('data-add-card')) }
      })
      var cq = body.querySelector('#se-card-q')
      var ch = body.querySelector('#se-card-hits')
      if (cq && ch) {
        var renderCardHits = function () {
          var q = cq.value.trim().toLowerCase()
          var pagesArr2 = (typeof window !== 'undefined' && Array.isArray(window.starsidePages)) ? window.starsidePages : []
          if (!pagesArr2.length) {
            ch.hidden = false
            ch.textContent = '正在载入站内页面清单…'
            void ensurePagesList().then(renderCardHits)
            return
          }
          var cands2 = cardCandidates(T.origItems, T.items, pagesArr2, getCardTitleMap())
          var pool2 = cands2.removed.map(function (r) { return { slug: r.slug, title: r.title, cat: '刚移出' } })
            .concat(cands2.available)
          var hits2 = pool2.filter(function (c) {
            return !q || c.title.toLowerCase().indexOf(q) >= 0 || c.slug.toLowerCase().indexOf(q) >= 0 || c.cat.toLowerCase().indexOf(q) >= 0
          }).slice(0, 12)
          ch.hidden = false
          if (!hits2.length) { ch.textContent = '没有可添加的匹配页面'; return }
          ch.innerHTML = hits2.map(function (c) {
            return '<button type="button" class="se-ac-item" data-pick-card="' + escHtml(c.slug) + '">'
              + '<span>' + escHtml(c.title) + '</span>'
              + '<span class="se-ac-kind">' + escHtml(c.cat || c.slug) + '</span>'
              + '</button>'
          }).join('')
          ch.querySelectorAll('[data-pick-card]').forEach(function (b) {
            b.onclick = function () { addCardSlug(b.getAttribute('data-pick-card')) }
          })
        }
        cq.onfocus = renderCardHits
        cq.oninput = renderCardHits
      }
    }

    foot.innerHTML = ''
      + '<button type="button" class="se-btn se-btn-primary" id="se-ro-done">完成并查看草稿篮</button>'
      + '<button type="button" class="se-btn" id="se-ro-reset">还原原排序</button>'
    foot.querySelector('#se-ro-done').onclick = function () {
      stageReorderDraft(T)
      openDrawerTab('basket')
    }
    foot.querySelector('#se-ro-reset').onclick = function () {
      T.items = T.origItems.slice()
      T.addedWeapon = null
      T.previewPend = false
      stageReorderDraft(T)
      renderDrawer()
      toast('已还原原始排序')
    }
  }

  function renderServerStructView (body, foot, T) {
    var p = T.proposal
    var previewHtml = p.op === 'reorder'
      ? formatReorderDiffHtml(p.before, p.after, { cardMap: getCardTitleMap() })
      : (p.op === 'delete'
        ? '<div class="se-diff-del">' + dialectToDisplayHtml(p.before, { here: B.HERE }) + '</div>'
        : '<div class="se-diff-add">' + dialectToDisplayHtml(p.after, { here: B.HERE }) + '</div>')
    body.innerHTML = '<div class="se-ctx">'
      + '<div class="se-ctx-title">' + escHtml(T.title) + '</div>'
      + '<div class="se-ctx-sub">' + escHtml(T.sub) + '</div>'
      + '<div class="se-ctx-alert' + (T.isWait ? '' : ' pass') + '">'
      + '<div>' + escHtml(T.isWait ? '此结构性改动正在等待审核。' : '此结构性改动已审核通过，下次站点更新时上线。') + '</div>'
      + '</div></div>'
      + '<div class="se-diff-box">'
      + '<div class="se-diff-title"><span>改动内容</span><span>' + escHtml(p.op === 'insert_after' ? '新增' : (p.op === 'delete' ? '删除' : '排序')) + '</span></div>'
      + previewHtml
      + '</div>'
    if (T.isMine && p._id) {
      foot.innerHTML = '<button type="button" class="se-btn" id="se-srv-withdraw">撤回我的待审</button>'
      var wb = foot.querySelector('#se-srv-withdraw')
      wb.onclick = function () {
        wb.disabled = true
        B.call('edrop', { id: p._id }).then(function () {
          return B.reload()
        }).then(function () {
          B.shade()
          closeDrawer()
          toast('已撤回你的待审提案')
        }, function (e) {
          wb.disabled = false
          toast('撤回失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message))
        })
      }
    } else {
      foot.innerHTML = ''
    }
  }

  function renderDrawer () {
    if (!UI.drawer || !B) return
    closeIconPicker(false)
    var body = UI.drawer.querySelector('#se-drawer-body')
    var foot = UI.drawer.querySelector('#se-drawer-foot')
    UI.drawer.querySelectorAll('.se-dtab').forEach(function (btn) {
      btn.setAttribute('aria-selected', String(btn.getAttribute('data-dtab') === UI.drawerTab))
    })

    if (UI.drawerTab === 'basket') {
      renderBasket(body, foot)
      return
    }
    var T = UI.activeTarget
    if (!T) {
      body.innerHTML = '<div class="se-ctx"><div class="se-ctx-title">点击左侧页面任意可编辑区域</div>'
        + '<div class="se-ctx-sub">所有修改自动暂存至「草稿篮」，切换位置或收起面板均不会丢稿。</div></div>'
      foot.innerHTML = ''
      return
    }
    if (T.kind === 'reorder') {
      renderReorderView(body, foot, T)
      return
    }
    if (T.kind === 'server-struct') {
      renderServerStructView(body, foot, T)
      return
    }

    var html = '<div class="se-ctx">'
      + '<div class="se-ctx-title">' + escHtml(T.title) + '</div>'
      + '<div class="se-ctx-sub"' + (T.subTitle ? ' title="' + escHtml(T.subTitle) + '"' : '') + '>' + escHtml(T.sub || '') + '</div>'

    var alertList = Array.isArray(T.alerts) ? T.alerts : (T.alert ? [T.alert] : [])
    alertList.forEach(function (al) {
      html += '<div class="se-ctx-alert ' + escHtml(al.cls || '') + '">'
        + '<div>' + escHtml(al.text) + '</div>'
      if (al.otherAfter != null) {
        html += '<div class="se-other-preview">' + dialectToDisplayHtml(al.otherAfter, { here: B.HERE }) + '</div>'
      }
      if (al.withdrawId) {
        html += '<div class="se-ctx-act-row"><button type="button" class="se-btn" data-withdraw-id="' + escHtml(al.withdrawId) + '">撤回我的待审</button></div>'
      }
      html += '</div>'
    })

    if (T.struct && T.struct.type === 'table-row') {
      html += '<div class="se-struct-bar">'
        + '<button type="button" class="se-mini se-mini-add" data-sact="ins-row">+ 下方插入新行</button>'
        + '<button type="button" class="se-mini" data-sact="dup-row">复制此行</button>'
        + '<span class="op-sep" aria-hidden="true"></span>'
        + '<button type="button" class="se-mini" data-sact="del-row"'
        + (T.struct.groupFirst ? ' disabled title="此行为合并分组首行，不能直接删除"' : '') + '>删除此行</button>'
        + '</div>'
    } else if (T.struct && T.struct.type === 'prose-blk') {
      html += '<div class="se-struct-bar">'
        + '<button type="button" class="se-mini se-mini-add" data-sact="ins-blk">+ 下方新增段落/条目</button>'
        + '<span class="op-sep" aria-hidden="true"></span>'
        + '<button type="button" class="se-mini" data-sact="del-blk">删除此块</button>'
        + '</div>'
    }

    if (T.kind === 'blk-add' && T.isChangelog) {
      html += '<div class="se-struct-bar">'
        + '<span class="se-field-label">日志类型：</span>'
        + '<select id="se-chlog-act" class="se-select">'
        + '<option value="新增">新增</option><option value="改动">改动</option><option value="订正">订正</option>'
        + '</select></div>'
    }
    html += '</div>'

    var groups = paletteGroups()
    var activeGrp = groups.find(function (g) { return g.id === UI.palGroup }) || groups[0]
    var focusedIdx = T.kind === 'row-add' ? (Number.isInteger(T.focusedColIdx) ? T.focusedColIdx : 0) : -1
    T.fields.forEach(function (f, idx) {
      html += renderFieldHtml(f, idx, groups, activeGrp, T.kind === 'row-add', idx === focusedIdx)
    })

    body.innerHTML = html
    wireDrawerContext(body, T)
    wireFieldWidgets(body, T)

    var enterKey = IS_MAC ? '⌘↵' : 'Ctrl+↵'
    foot.innerHTML = ''
      + '<button type="button" class="se-btn se-btn-primary" id="se-stage-next">暂存并下一格</button>'
      + '<button type="button" class="se-btn" id="se-revert-cur">还原当前改动</button>'
      + '<span class="se-kbd-hint"><kbd>' + enterKey + '</kbd> 下格 · <kbd>Tab</kbd> 切换 · <kbd>Esc</kbd> 收起</span>'

    foot.querySelector('#se-stage-next').onclick = function () {
      commitActiveDraftSilent()
      paintDrafts()
      toast('已暂存至草稿篮')
      moveToNextEditable(1)
    }
    foot.querySelector('#se-revert-cur').onclick = function () {
      if (T.kind === 'row-add' || T.kind === 'blk-add') {
        delete UI.drafts[T.key]
        saveAllDrafts()
        closeDrawer()
        B.shade()
        toast('已移除新增草稿')
        return
      }
      T.fields.forEach(function (f) {
        delete UI.drafts[f.draftKey]
        f.value = f.before
      })
      saveAllDrafts()
      B.shade()
      renderDrawer()
      toast('已还原为原文')
    }
  }

  function wireDrawerContext (body, T) {
    body.querySelectorAll('[data-withdraw-id]').forEach(function (wd) {
      var wid = wd.getAttribute('data-withdraw-id')
      if (!wid) return
      wd.onclick = function () {
        wd.disabled = true
        B.call('edrop', { id: wid }).then(function () {
          return B.reload()
        }).then(function () {
          B.shade()
          toast('已撤回你的待审提案')
          if (UI.activeNode) openNode(UI.activeNode)
          else closeDrawer()
        }, function (e) {
          wd.disabled = false
          toast('撤回失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message))
        })
      }
    })
    body.querySelectorAll('[data-sact]').forEach(function (btn) {
      btn.onclick = function () {
        var act = btn.getAttribute('data-sact')
        if (act === 'ins-row') startInsertTableRow(T.struct.table, T.struct.tr, false)
        else if (act === 'dup-row') startInsertTableRow(T.struct.table, T.struct.tr, true)
        else if (act === 'del-row' || act === 'del-blk') stageDeleteTarget(T.struct)
        else if (act === 'ins-blk') startInsertBlk(T.struct)
      }
    })
    var chSel = body.querySelector('#se-chlog-act')
    if (chSel && T.fields[0]) {
      chSel.onchange = function () {
        var f = T.fields[0]
        var next = String(f.value || '').replace(/^- \{act\|[^}]*\}/, '- {act|' + chSel.value + '}')
        if (next === f.value && next.indexOf('{act|') < 0) next = '- {act|' + chSel.value + '}' + next.replace(/^- /, '')
        f.value = next
        stageFieldDraft(T, f)
        renderDrawer()
      }
    }
  }

  function renderFieldHtml (f, idx, groups, activeGrp, isCompact, isFocused) {
    var modeBtns = (f.isPerk
      ? '<button type="button" class="se-mode-btn" data-mode="perk" aria-pressed="' + (f.mode === 'perk') + '">Perk 胶囊</button>'
      : '')
      + '<button type="button" class="se-mode-btn" data-mode="rich" aria-pressed="' + (f.mode === 'rich') + '">可视化</button>'
      + '<button type="button" class="se-mode-btn" data-mode="src" aria-pressed="' + (f.mode === 'src') + '">源码</button>'

    var perkHtml = ''
    if (f.isPerk) {
      var chips = parsePerkChips(f.value)
      perkHtml = '<div class="se-perk-box"' + (f.mode !== 'perk' ? ' hidden' : '') + '>'
        + '<div class="se-perk-chips">'
        + chips.map(function (c, ci) {
          return '<span class="se-pchip' + (c.strike ? ' is-strike' : '') + '">'
            + '<span class="' + escHtml(c.tok || 'perk') + '">' + escHtml(c.name) + '</span>'
            + '<button type="button" class="se-pchip-x" data-pdel="' + ci + '" aria-label="移除 ' + escHtml(c.name) + '">×</button>'
            + '</span>'
        }).join('')
        + '</div>'
        + '<div class="se-perk-add-row">'
        + '<input type="text" class="se-input se-perk-in" placeholder="' + (f.isMw ? '输入大师属性（如 射程）按回车加入…' : '检索或输入 Perk 名按回车加入…') + '">'
        + '<div class="se-ac-menu se-perk-ac" hidden></div>'
        + '</div></div>'
    }

    var fieldCls = 'se-field' + (isCompact ? ' se-field-compact' + (isFocused ? ' is-focused' : '') : '')
    return '<div class="' + fieldCls + '" data-fidx="' + idx + '">'
      + '<div class="se-field-head">'
      + '  <span class="se-field-label">' + escHtml(f.label) + '</span>'
      + '  <div class="se-mode-sw" role="group" aria-label="编辑模式">' + modeBtns + '</div>'
      + '</div>'
      + perkHtml
      + '<div class="se-rich-area"' + (f.mode === 'perk' ? ' hidden' : '') + '>'
      + '  <div class="se-fmt-bar" role="toolbar" aria-label="格式工具栏">'
      + '    <button type="button" class="se-fmt-btn" data-cmd="bold" title="加粗"><b>B</b></button>'
      + '    <button type="button" class="se-fmt-btn" data-cmd="strike" title="删除线"><s>S</s></button>'
      + '    <button type="button" class="se-fmt-btn" data-cmd="link" title="插入链接">链接</button>'
      + '    <button type="button" class="se-fmt-btn" data-cmd="icon" title="从武器库或异域护甲库插入装备图标">装备图</button>'
      + '    <button type="button" class="se-fmt-btn" data-cmd="uncolor" title="清除着色">清色</button>'
      + '    <span class="se-fmt-sep" role="separator" aria-orientation="vertical"></span>'
      + '    <button type="button" class="se-fmt-btn se-fmt-auto" data-cmd="autofix" title="自动替换禁用词并补齐术语着色">规范并着色</button>'
      + '  </div>'
      + '  <div class="se-pal-tabs" role="tablist">'
      + groups.map(function (g) {
        return '<button type="button" class="se-pal-tab" role="tab" data-pg="' + escHtml(g.id) + '" aria-selected="' + (g.id === activeGrp.id) + '">' + escHtml(g.label) + '</button>'
      }).join('')
      + '  </div>'
      + '  <div class="se-pal-grid">'
      + activeGrp.items.map(function (it) {
        return '<button type="button" class="se-tok-chip ' + escHtml(it[0]) + '" data-tok-btn="' + escHtml(it[0])
          + '" title="{' + escHtml(it[0]) + '|…} · ' + escHtml(it[2] || '') + '"><span class="se-tok-dot"></span>' + escHtml(it[1]) + '</button>'
      }).join('')
      + '  </div>'
      + '  <div class="se-wysiwyg-wrap">'
      + '    <div class="se-wysiwyg" contenteditable="true"' + (f.mode !== 'rich' ? ' hidden' : '')
      + ' data-placeholder="输入内容，输入 / 或 @ 联想术语…">' + dialectToRichHtml(f.value, { here: B.HERE }) + '</div>'
      + '    <textarea class="se-src-ta" spellcheck="false"' + (f.mode !== 'src' ? ' hidden' : '') + '>' + escHtml(f.value) + '</textarea>'
      + '    <div class="se-ac-menu" hidden></div>'
      + '    <div class="se-ico-pop" hidden></div>'
      + '  </div>'
      + '</div>'
      + '<div class="se-lint-bar"><span class="se-lint-sum"></span></div>'
      + '<ul class="se-lint-list"></ul>'
      + '<div class="se-diff-slot"></div>'
      + '</div>'
  }

  function wireFieldWidgets (container, T) {
    container.querySelectorAll('.se-field').forEach(function (blk) {
      var idx = Number(blk.getAttribute('data-fidx'))
      var f = T.fields[idx]
      var rich = blk.querySelector('.se-wysiwyg')
      var ta = blk.querySelector('.se-src-ta')
      var acMenu = blk.querySelector('.se-wysiwyg-wrap .se-ac-menu')
      var icoPop = blk.querySelector('.se-wysiwyg-wrap .se-ico-pop')
      var richArea = blk.querySelector('.se-rich-area')
      var perkBox = blk.querySelector('.se-perk-box')
      var lb = lineBreakForField(f)
      var composing = false

      if (T.kind === 'row-add') {
        var setColFocus = function () {
          T.focusedColIdx = idx
          container.querySelectorAll('.se-field.se-field-compact').forEach(function (el) {
            el.classList.toggle('is-focused', el === blk)
          })
        }
        blk.addEventListener('focusin', setColFocus)
        blk.addEventListener('mousedown', setColFocus)
      }

      var onValueChanged = function () {
        var deleted = stageFieldDraft(T, f)
        refreshLintAndDiff(blk, f, syncToDom)
        updateBar()
        if (!deleted) paintDrafts()
      }
      var syncFromRich = function () {
        f.value = richElToDialect(rich, { lineBreak: lb })
        ta.value = f.value
        onValueChanged()
      }
      var syncFromSrc = function () {
        f.value = ta.value
        rich.innerHTML = dialectToRichHtml(f.value, { here: B.HERE })
        onValueChanged()
      }
      var syncToDom = function (newVal) {
        f.value = newVal
        ta.value = newVal
        rich.innerHTML = dialectToRichHtml(newVal, { here: B.HERE })
        if (f.isPerk && perkBox) renderPerkChipsInBox(perkBox, f, syncToDom)
        onValueChanged()
      }

      if (f.isPerk && perkBox) wirePerkBox(perkBox, f, syncToDom)

      rich.addEventListener('compositionstart', function () { composing = true })
      rich.addEventListener('compositionend', function () {
        composing = false
        syncFromRich()
        checkAutocomplete(rich, acMenu, syncFromRich)
      })
      rich.addEventListener('input', function () {
        if (composing) return
        syncFromRich()
        checkAutocomplete(rich, acMenu, syncFromRich)
      })
      rich.addEventListener('paste', function (ev) {
        ev.preventDefault()
        var sel = window.getSelection()
        if (sel && sel.rangeCount && !sel.isCollapsed && rangeContainsLocked(rich, sel.getRangeAt(0))) {
          toast('选区包含受保护的页面私有图标，请避开图标编辑周边文字')
          return
        }
        var txt = (ev.clipboardData || window.clipboardData).getData('text/plain')
        insertPlainTextAtCaret(txt)
        syncFromRich()
      })
      rich.addEventListener('cut', function (ev) {
        var sel = window.getSelection()
        if (sel && sel.rangeCount && !sel.isCollapsed && rangeContainsLocked(rich, sel.getRangeAt(0))) {
          ev.preventDefault()
          toast('选区包含受保护的页面私有图标，请避开图标编辑周边文字')
        }
      })
      rich.addEventListener('beforeinput', function (ev) {
        var sel = window.getSelection()
        if (sel && sel.rangeCount && !sel.isCollapsed && rich.contains(sel.anchorNode)
            && rangeContainsLocked(rich, sel.getRangeAt(0))) {
          ev.preventDefault()
          toast('选区包含受保护的页面私有图标，请避开图标编辑周边文字')
        }
      })
      rich.addEventListener('click', function (ev) {
        var chip = ev.target && ev.target.closest ? ev.target.closest('.se-img-chip') : null
        if (!chip || !rich.contains(chip)) return
        if (chip.classList.contains('se-img-locked')) {
          ev.preventDefault()
          toast('此为页面私有图标（技能/首领等），已锁定防误删，请编辑周边文字')
          return
        }
        if (chip.classList.contains('se-img-gear') && icoPop) {
          ev.preventDefault()
          ev.stopPropagation()
          if (UI.icoState && UI.icoState.chip === chip) {
            closeIconPicker(true)
            return
          }
          openIconPicker({
            pop: icoPop,
            mode: 'replace',
            fieldMode: 'rich',
            rich: rich,
            ta: ta,
            chip: chip,
            syncFromRich: syncFromRich,
            syncFromSrc: syncFromSrc
          })
        }
      })
      rich.addEventListener('keydown', function (ev) {
        if (handleAcKeydown(ev, acMenu)) return
        if ((ev.key === 'Backspace' || ev.key === 'Delete') && !ev.isComposing) {
          var sel = window.getSelection()
          if (sel && sel.rangeCount && rich.contains(sel.anchorNode)) {
            var r = sel.getRangeAt(0)
            var dir = ev.key === 'Backspace' ? -1 : 1
            if (!r.collapsed) {
              if (rangeContainsLocked(rich, r)) {
                ev.preventDefault()
                toast('选区包含受保护的页面私有图标，请避开图标编辑周边文字')
                return
              }
            } else {
              var adj = adjacentLockedChip(rich, r, dir)
              if (adj) {
                ev.preventDefault()
                var skip = document.createRange()
                if (dir < 0) skip.setStartBefore(adj)
                else skip.setStartAfter(adj)
                skip.collapse(true)
                sel.removeAllRanges()
                sel.addRange(skip)
                toast('页面私有图标已锁定防误删，请直接编辑周边文字')
                return
              }
              if ((ev.metaKey || ev.ctrlKey || ev.altKey) && lineHasLockedInDir(rich, r, dir)) {
                ev.preventDefault()
                toast('页面私有图标已锁定防误删，请直接编辑周边文字')
                return
              }
            }
          }
        }
        if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
          ev.preventDefault()
          commitActiveDraftSilent()
          paintDrafts()
          toast('已暂存至草稿篮')
          moveToNextEditable(1)
          return
        }
        if (ev.key === 'Tab' && !ev.isComposing) {
          ev.preventDefault()
          commitActiveDraftSilent()
          paintDrafts()
          moveToNextEditable(ev.shiftKey ? -1 : 1)
        }
      })
      rich.addEventListener('keyup', function () { updateActiveTokenChips(blk, rich) })
      rich.addEventListener('mouseup', function () { updateActiveTokenChips(blk, rich) })

      ta.addEventListener('input', syncFromSrc)
      ta.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
          ev.preventDefault()
          commitActiveDraftSilent()
          paintDrafts()
          toast('已暂存至草稿篮')
          moveToNextEditable(1)
        }
      })

      blk.querySelectorAll('.se-mode-btn').forEach(function (btn) {
        btn.onclick = function () {
          var m = btn.getAttribute('data-mode')
          if (f.mode === m) return
          closeIconPicker(false)
          if (f.mode === 'rich') f.value = richElToDialect(rich, { lineBreak: lb })
          else if (f.mode === 'src') f.value = ta.value
          f.mode = m
          blk.querySelectorAll('.se-mode-btn').forEach(function (x) {
            x.setAttribute('aria-pressed', String(x === btn))
          })
          if (perkBox) perkBox.hidden = m !== 'perk'
          richArea.hidden = m === 'perk'
          rich.hidden = m !== 'rich'
          ta.hidden = m !== 'src'
          if (m === 'src') { ta.value = f.value; ta.focus() }
          else if (m === 'rich') { rich.innerHTML = dialectToRichHtml(f.value, { here: B.HERE }); rich.focus() }
          else if (perkBox) { renderPerkChipsInBox(perkBox, f, syncToDom) }
        }
      })

      blk.querySelectorAll('.se-pal-tab').forEach(function (tab) {
        tab.onclick = function () {
          UI.palGroup = tab.getAttribute('data-pg')
          commitActiveDraftSilent()
          renderDrawer()
        }
      })

      blk.querySelectorAll('[data-tok-btn]').forEach(function (btn) {
        btn.onmousedown = function (ev) { ev.preventDefault() }
        btn.onclick = function () {
          var tok = btn.getAttribute('data-tok-btn')
          if (f.mode === 'src') {
            wrapTextareaToken(ta, tok)
            syncFromSrc()
          } else {
            applyTokenInRich(rich, tok)
            syncFromRich()
            updateActiveTokenChips(blk, rich)
          }
        }
      })

      blk.querySelectorAll('[data-cmd]').forEach(function (btn) {
        btn.onmousedown = function (ev) { ev.preventDefault() }
        btn.onclick = function () {
          var cmd = btn.getAttribute('data-cmd')
          if (cmd === 'autofix') {
            var cur = f.mode === 'rich' ? richElToDialect(rich, { lineBreak: lb }) : ta.value
            var fixed = autoFixAll(cur, { inCell: f.inCell, okClasses: okClasses() }, B.terms())
            if (fixed === cur) { toast('已符合全站术语与着色规范，无需修改'); return }
            syncToDom(fixed)
            toast('已完成规范纠错与术语着色')
            return
          }
          if (cmd === 'uncolor' && f.mode === 'rich') {
            unwrapTokenInRich(rich); syncFromRich(); updateActiveTokenChips(blk, rich); return
          }
          if (cmd === 'bold' && f.mode === 'rich') {
            wrapInlineTagInRich(rich, 'strong'); syncFromRich(); return
          }
          if (cmd === 'strike' && f.mode === 'rich') {
            wrapInlineTagInRich(rich, 's'); syncFromRich(); return
          }
          if (cmd === 'icon' && icoPop) {
            if (UI.icoState && UI.icoState.pop === icoPop && UI.icoState.mode === 'insert') {
              closeIconPicker(true)
              return
            }
            openIconPicker({
              pop: icoPop,
              mode: 'insert',
              fieldMode: f.mode,
              rich: rich,
              ta: ta,
              chip: null,
              syncFromRich: syncFromRich,
              syncFromSrc: syncFromSrc
            })
            return
          }
          if (cmd === 'link') {
            var url = window.prompt('输入链接地址（https:// 或相对路径）：', 'https://')
            if (!url || !safeUrl(url)) return
            if (f.mode === 'rich') { wrapLinkInRich(rich, url); syncFromRich() }
          }
        }
      })

      refreshLintAndDiff(blk, f, syncToDom)
    })
  }

  function renderPerkChipsInBox (perkBox, f, syncToDom) {
    var chips = parsePerkChips(f.value)
    var wrap = perkBox.querySelector('.se-perk-chips')
    wrap.innerHTML = chips.map(function (c, ci) {
      return '<span class="se-pchip' + (c.strike ? ' is-strike' : '') + '">'
        + '<span class="' + escHtml(c.tok || 'perk') + '">' + escHtml(c.name) + '</span>'
        + '<button type="button" class="se-pchip-x" data-pdel="' + ci + '" aria-label="移除 ' + escHtml(c.name) + '">×</button>'
        + '</span>'
    }).join('')
    wrap.querySelectorAll('[data-pdel]').forEach(function (btn) {
      btn.onclick = function () {
        var list = parsePerkChips(f.value)
        list.splice(Number(btn.getAttribute('data-pdel')), 1)
        syncToDom(serializePerkChips(list, f.isMw ? '' : 'perk'))
      }
    })
  }

  function wirePerkBox (perkBox, f, syncToDom) {
    renderPerkChipsInBox(perkBox, f, syncToDom)
    var inp = perkBox.querySelector('.se-perk-in')
    var ac = perkBox.querySelector('.se-perk-ac')
    var addOne = function (name, tok) {
      var clean = String(name || '').trim()
      if (!clean) return
      var list = parsePerkChips(f.value)
      list.push({ name: clean, tok: tok !== undefined ? tok : (f.isMw ? '' : 'perk'), strike: false })
      inp.value = ''
      ac.hidden = true
      syncToDom(serializePerkChips(list, f.isMw ? '' : 'perk'))
    }
    inp.oninput = function () {
      var q = inp.value.trim().toLowerCase()
      if (!q || f.isMw) { ac.hidden = true; return }
      var items = (B.terms().items || []).filter(function (row) {
        return row[1] === 'perk' && row[0].toLowerCase().indexOf(q) >= 0
      }).slice(0, 8)
      if (!items.length) { ac.hidden = true; return }
      ac.hidden = false
      ac.innerHTML = items.map(function (row) {
        return '<button type="button" class="se-ac-item" data-pname="' + escHtml(row[0]) + '">'
          + '<span class="perk">' + escHtml(row[0]) + '</span>'
          + '<span class="se-ac-kind">武器 Perk</span></button>'
      }).join('')
      positionAcMenu(ac)
      ac.querySelectorAll('[data-pname]').forEach(function (b) {
        b.onmousedown = function (ev) { ev.preventDefault(); addOne(b.getAttribute('data-pname'), 'perk') }
      })
    }
    inp.onkeydown = function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault()
        addOne(inp.value, f.isMw ? '' : 'perk')
      }
    }
  }

  function refreshLintAndDiff (blk, f, syncToDom) {
    var issues = lintDialect(f.value, {
      inCell: f.inCell,
      numericOnly: f.numericOnly,
      okClasses: okClasses()
    }, B.terms())
    var sum = blk.querySelector('.se-lint-sum')
    var list = blk.querySelector('.se-lint-list')
    var errs = issues.filter(function (x) { return x.level === 'err' }).length
    var warns = issues.filter(function (x) { return x.level === 'warn' }).length
    if (!issues.length) {
      sum.className = 'se-lint-sum ok'
      sum.textContent = '✓ 术语与着色检查通过'
    } else {
      sum.className = 'se-lint-sum'
      sum.textContent = '发现 ' + errs + ' 处错误 · ' + warns + ' 处建议着色'
    }
    list.textContent = ''
    issues.forEach(function (it) {
      var li = document.createElement('li')
      li.className = 'se-lint-row ' + it.level
      var sp = document.createElement('span')
      sp.textContent = it.msg
      li.appendChild(sp)
      if (it.fix) {
        var btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'se-mini'
        btn.textContent = '一键修复'
        btn.onclick = function () {
          syncToDom(it.fix(f.value))
          toast('已修复该项')
        }
        li.appendChild(btn)
      }
      list.appendChild(li)
    })

    var diffSlot = blk.querySelector('.se-diff-slot')
    if (f.value !== f.before) {
      var pair = diffPairHtml(f.before, f.value, { here: B.HERE })
      diffSlot.innerHTML = '<div class="se-diff-box">'
        + '<div class="se-diff-title"><span>改动对比</span><span>' + (f.before ? '修改' : '新增') + '</span></div>'
        + (f.before ? '<div class="se-diff-del">' + pair.delHtml + '</div>' : '')
        + '<div class="se-diff-add">' + pair.addHtml + '</div>'
        + '</div>'
    } else {
      diffSlot.textContent = ''
    }
  }

  function focusFirstEditor () {
    if (!UI.drawer) return
    var first = UI.drawer.querySelector('.se-wysiwyg:not([hidden]), .se-perk-in, .se-src-ta:not([hidden])')
    if (!first) return
    first.focus()
    if (first.classList.contains('se-wysiwyg')) placeCaretEnd(first)
  }

  function placeCaretEnd (node) {
    try {
      var r = document.createRange()
      r.selectNodeContents(node)
      r.collapse(false)
      var sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(r)
    } catch {}
  }

  function insertPlainTextAtCaret (text) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount) return
    var r = sel.getRangeAt(0)
    r.deleteContents()
    var frag = document.createDocumentFragment()
    var lines = String(text).replace(/\r\n/g, '\n').split('\n')
    var lastNode = null
    lines.forEach(function (ln, i) {
      if (i > 0) { lastNode = document.createElement('br'); frag.appendChild(lastNode) }
      if (ln) { lastNode = document.createTextNode(ln); frag.appendChild(lastNode) }
    })
    r.insertNode(frag)
    if (lastNode) {
      var nr = document.createRange()
      nr.setStartAfter(lastNode)
      nr.collapse(true)
      sel.removeAllRanges()
      sel.addRange(nr)
    }
  }

  function closestTok (node, root) {
    var cur = node && node.nodeType === 3 ? node.parentElement : node
    while (cur && cur !== root) {
      if (cur.hasAttribute && cur.hasAttribute('data-tok')) return cur
      cur = cur.parentElement
    }
    return null
  }

  function updateActiveTokenChips (blk, rich) {
    var sel = window.getSelection()
    var hit = sel && sel.rangeCount && rich.contains(sel.anchorNode) ? closestTok(sel.anchorNode, rich) : null
    var tok = hit ? hit.getAttribute('data-tok') : ''
    blk.querySelectorAll('[data-tok-btn]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-tok-btn') === tok))
    })
  }

  function makeTokSpan (tok) {
    var sp = document.createElement('span')
    sp.className = 'se-tok ' + tok
    sp.setAttribute('data-tok', tok)
    return sp
  }

  function unwrapNodeKeepChildren (el) {
    if (!el || !el.parentNode) return null
    var parent = el.parentNode
    var last = null
    while (el.firstChild) {
      last = el.firstChild
      parent.insertBefore(last, el)
    }
    parent.removeChild(el)
    return last
  }

  function hasMeaningfulContent (node) {
    if (!node) return false
    var kids = node.childNodes || []
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i]
      if (c.nodeType === 3) {
        if (String(c.nodeValue || '').replace(/\u200B/g, '').length > 0) return true
      } else if (c.nodeType === 1) {
        var tag = String(c.tagName || '').toUpperCase()
        if (tag === 'BR' || tag === 'IMG') return true
        if (c.classList && c.classList.contains('se-img-chip')) return true
        if (hasMeaningfulContent(c)) return true
      }
    }
    return false
  }

  function stripNestedToks (root) {
    if (!root || !root.querySelector) return
    var nested
    while ((nested = root.querySelector('[data-tok]'))) {
      unwrapNodeKeepChildren(nested)
    }
  }

  function applyTokenInRich (rich, tok) {
    if (typeof rich.focus === 'function') rich.focus()
    var sel = window.getSelection()
    if (!sel.rangeCount || !rich.contains(sel.anchorNode)) placeCaretEnd(rich)
    var range = sel.getRangeAt(0)
    var existing = closestTok(range.commonAncestorContainer, rich)

    if (range.collapsed) {
      if (existing) {
        if (existing.getAttribute('data-tok') === tok) {
          var last0 = unwrapNodeKeepChildren(existing)
          if (last0) {
            var nr0 = document.createRange()
            nr0.setStartAfter(last0); nr0.collapse(true)
            sel.removeAllRanges(); sel.addRange(nr0)
          }
        } else {
          existing.className = 'se-tok ' + tok
          existing.setAttribute('data-tok', tok)
        }
        return
      }
      var sp0 = makeTokSpan(tok)
      var zw = document.createTextNode('\u200B')
      sp0.appendChild(zw)
      range.insertNode(sp0)
      var nr1 = document.createRange()
      nr1.setStart(zw, 1); nr1.collapse(true)
      sel.removeAllRanges(); sel.addRange(nr1)
      return
    }

    var midFrag = range.extractContents()
    if (!hasMeaningfulContent(midFrag)) return
    stripNestedToks(midFrag)
    var sp = makeTokSpan(tok)
    sp.appendChild(midFrag)

    if (existing && existing.parentNode && (existing.getAttribute('data-whole') !== '1' || !hasMeaningfulContent(existing))) {
      var oldTok = existing.getAttribute('data-tok')
      var preRange = document.createRange()
      preRange.setStart(existing, 0)
      preRange.setEnd(range.startContainer, range.startOffset)
      var preFrag = preRange.extractContents()
      var parent = existing.parentNode
      if (hasMeaningfulContent(preFrag)) {
        var preSpan = makeTokSpan(oldTok)
        preSpan.appendChild(preFrag)
        parent.insertBefore(preSpan, existing)
      }
      parent.insertBefore(sp, existing)
      if (!hasMeaningfulContent(existing)) parent.removeChild(existing)
    } else {
      range.insertNode(sp)
    }

    Array.prototype.slice.call(rich.querySelectorAll('[data-tok]')).forEach(function (el) {
      if (el !== sp && !hasMeaningfulContent(el) && el.parentNode) {
        el.parentNode.removeChild(el)
      }
    })

    var nr2 = document.createRange()
    nr2.selectNodeContents(sp)
    sel.removeAllRanges(); sel.addRange(nr2)
  }

  function unwrapTokenInRich (rich) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount || !rich.contains(sel.anchorNode)) return
    var existing = closestTok(sel.anchorNode, rich)
    if (!existing) return
    var last = unwrapNodeKeepChildren(existing)
    if (last) {
      var nr = document.createRange()
      nr.setStartAfter(last); nr.collapse(true)
      sel.removeAllRanges(); sel.addRange(nr)
    }
  }

  function wrapInlineTagInRich (rich, tag) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount || !rich.contains(sel.anchorNode)) return
    var range = sel.getRangeAt(0)
    if (range.collapsed) return
    var wrap = document.createElement(tag)
    wrap.appendChild(range.extractContents())
    range.insertNode(wrap)
  }

  function wrapLinkInRich (rich, url) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount || !rich.contains(sel.anchorNode)) return
    var range = sel.getRangeAt(0)
    var label = range.toString() || '链接文字'
    range.deleteContents()
    var a = document.createElement('a')
    a.href = safeUrl(url)
    a.setAttribute('data-href', url)
    a.target = '_blank'
    a.rel = 'noopener'
    a.textContent = label
    range.insertNode(a)
  }

  function wrapTextareaToken (ta, tok) {
    var a = ta.selectionStart
    var b = ta.selectionEnd
    var sel = ta.value.slice(a, b)
    var put = '{' + tok + '|' + sel + '}'
    ta.value = ta.value.slice(0, a) + put + ta.value.slice(b)
    var pos = sel ? a + put.length : a + tok.length + 2
    ta.setSelectionRange(pos, pos)
    ta.focus()
  }

  function checkAutocomplete (rich, acMenu, onDone) {
    var sel = window.getSelection()
    if (!sel || !sel.rangeCount || !sel.isCollapsed || !rich.contains(sel.anchorNode)) {
      acMenu.hidden = true; UI.acState = null; return
    }
    var node = sel.anchorNode
    if (node.nodeType !== 3) { acMenu.hidden = true; UI.acState = null; return }
    var before = node.nodeValue.slice(0, sel.anchorOffset)
    var m = /([/@])([\u4e00-\u9fff\w-]{0,12})$/.exec(before)
    if (!m) { acMenu.hidden = true; UI.acState = null; return }
    var q = m[2].toLowerCase()
    var T = B.terms()
    var seen = new Set()
    var hits = []
    var pushHit = function (w, tok, kind) {
      if (!w || !tok || seen.has(w)) return
      if (q && w.toLowerCase().indexOf(q) < 0) return
      seen.add(w)
      hits.push([w, tok, kind || '术语'])
    }
    ;(T.terms || []).forEach(function (r) { if (r[1]) pushHit(r[0], r[1], '正名') })
    ;(T.mech || []).forEach(function (r) { pushHit(r[0], r[1], r[2] || '机制') })
    ;(T.items || []).forEach(function (r) { if (hits.length < 24) pushHit(r[0], r[1], r[2]) })
    hits = hits.slice(0, 8)
    if (!hits.length) { acMenu.hidden = true; UI.acState = null; return }
    UI.acState = { rich: rich, node: node, start: sel.anchorOffset - m[0].length, end: sel.anchorOffset, hits: hits, idx: 0, onDone: onDone, acMenu: acMenu }
    renderAcMenu()
  }

  function positionAcMenu (acMenu) {
    if (!acMenu || acMenu.hidden) return
    var parent = acMenu.parentElement
    if (!parent || typeof parent.getBoundingClientRect !== 'function') return
    var drawerBody = UI.drawer && UI.drawer.querySelector('#se-drawer-body')
    var boundBottom = typeof window !== 'undefined' ? window.innerHeight - 60 : 600
    var boundTop = 90
    if (drawerBody && typeof drawerBody.getBoundingClientRect === 'function') {
      var br = drawerBody.getBoundingClientRect()
      if (br.height > 0) {
        boundBottom = br.bottom
        boundTop = br.top
      }
    }
    var pr = parent.getBoundingClientRect()
    var spaceBelow = boundBottom - pr.bottom - 8
    var spaceAbove = pr.top - boundTop - 8
    var flipUp = spaceBelow < 160 && spaceAbove > spaceBelow
    acMenu.classList.toggle('is-up', flipUp)
    var avail = flipUp ? spaceAbove : spaceBelow
    if (avail > 0) {
      acMenu.style.maxHeight = Math.max(96, Math.min(220, Math.floor(avail))) + 'px'
    } else {
      acMenu.style.maxHeight = ''
    }
  }

  function renderAcMenu () {
    var st = UI.acState
    if (!st) return
    st.acMenu.hidden = false
    st.acMenu.innerHTML = st.hits.map(function (h, i) {
      return '<button type="button" class="se-ac-item' + (i === st.idx ? ' on' : '') + '" data-aci="' + i + '">'
        + '<span class="' + escHtml(h[1]) + '">' + escHtml(h[0]) + '</span>'
        + '<span class="se-ac-kind">' + escHtml((TOKEN_LABEL[h[1]] || h[1]) + ' · ' + h[2]) + '</span>'
        + '</button>'
    }).join('')
    positionAcMenu(st.acMenu)
    st.acMenu.querySelectorAll('.se-ac-item').forEach(function (b) {
      b.onmousedown = function (ev) { ev.preventDefault(); applyAcHit(Number(b.getAttribute('data-aci'))) }
    })
  }

  function applyAcHitAt (st, i) {
    if (!st) return
    var hit = st.hits[i]
    var n = st.node
    var head = n.nodeValue.slice(0, st.start)
    var tail = n.nodeValue.slice(st.end)
    var sp = makeTokSpan(hit[1])
    sp.textContent = hit[0]
    var afterText = document.createTextNode(tail)
    var ancestorTok = st.rich ? closestTok(n, st.rich) : null
    if (ancestorTok && ancestorTok.getAttribute('data-whole') !== '1' && ancestorTok.parentNode) {
      var oldTok = ancestorTok.getAttribute('data-tok')
      n.nodeValue = head
      n.parentNode.insertBefore(afterText, n.nextSibling)
      var preRange = document.createRange()
      preRange.setStart(ancestorTok, 0)
      preRange.setEndAfter(n)
      var preFrag = preRange.extractContents()
      var hostParent = ancestorTok.parentNode
      if (hasMeaningfulContent(preFrag)) {
        var preSpan = makeTokSpan(oldTok)
        preSpan.appendChild(preFrag)
        hostParent.insertBefore(preSpan, ancestorTok)
      }
      hostParent.insertBefore(sp, ancestorTok)
      if (!hasMeaningfulContent(ancestorTok)) {
        hostParent.insertBefore(afterText, ancestorTok)
        hostParent.removeChild(ancestorTok)
      }
    } else {
      var parent = n.parentNode
      n.nodeValue = head
      parent.insertBefore(sp, n.nextSibling)
      parent.insertBefore(afterText, sp.nextSibling)
    }
    var nr = document.createRange()
    nr.setStart(afterText, 0); nr.collapse(true)
    var sel = window.getSelection()
    sel.removeAllRanges(); sel.addRange(nr)
  }

  function applyAcHit (i) {
    var st = UI.acState
    if (!st) return
    applyAcHitAt(st, i)
    st.acMenu.hidden = true
    var cb = st.onDone
    UI.acState = null
    cb()
  }

  function handleAcKeydown (ev, acMenu) {
    if (!UI.acState || acMenu.hidden) return false
    if (ev.key === 'ArrowDown') { ev.preventDefault(); UI.acState.idx = (UI.acState.idx + 1) % UI.acState.hits.length; renderAcMenu(); return true }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); UI.acState.idx = (UI.acState.idx - 1 + UI.acState.hits.length) % UI.acState.hits.length; renderAcMenu(); return true }
    if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); applyAcHit(UI.acState.idx); return true }
    if (ev.key === 'Escape') { ev.preventDefault(); acMenu.hidden = true; UI.acState = null; return true }
    return false
  }

  function stepSiblingOrUp (node, root, dir) {
    var cur = node
    while (cur && cur !== root) {
      var sib = dir < 0 ? cur.previousSibling : cur.nextSibling
      if (sib) return sib
      cur = cur.parentNode
    }
    return null
  }

  function adjacentLockedChip (rich, range, dir) {
    if (!rich || !range || !range.collapsed) return null
    var c = range.startContainer
    var off = range.startOffset
    var cand = null
    if (c.nodeType === 3) {
      var rest = dir < 0 ? String(c.nodeValue || '').slice(0, off) : String(c.nodeValue || '').slice(off)
      if (rest.replace(/\u200B/g, '').length > 0) return null
      cand = stepSiblingOrUp(c, rich, dir)
    } else if (c.nodeType === 1) {
      if (dir < 0) cand = off > 0 ? c.childNodes[off - 1] : stepSiblingOrUp(c, rich, dir)
      else cand = off < c.childNodes.length ? c.childNodes[off] : stepSiblingOrUp(c, rich, dir)
    }
    while (cand && rich.contains(cand)) {
      if (cand.nodeType === 3) {
        if (String(cand.nodeValue || '').replace(/\u200B/g, '').length > 0) return null
        cand = stepSiblingOrUp(cand, rich, dir)
        continue
      }
      if (cand.nodeType === 1) {
        if (cand.classList && cand.classList.contains('se-img-locked')) return cand
        if (cand.classList && cand.classList.contains('se-img-chip')) return null
        var tag = String(cand.tagName || '').toUpperCase()
        if (tag === 'BR' || tag === 'IMG') return null
        if (cand.childNodes && cand.childNodes.length) {
          cand = dir < 0 ? cand.childNodes[cand.childNodes.length - 1] : cand.childNodes[0]
          continue
        }
        cand = stepSiblingOrUp(cand, rich, dir)
        continue
      }
      cand = stepSiblingOrUp(cand, rich, dir)
    }
    return null
  }

  function rangeContainsLocked (rich, range) {
    if (!rich || !range || range.collapsed) return false
    var locked = rich.querySelectorAll('.se-img-locked')
    if (!locked || !locked.length) return false
    for (var i = 0; i < locked.length; i++) {
      var el = locked[i]
      if (typeof range.intersectsNode === 'function') {
        if (range.intersectsNode(el)) return true
      } else if (range.commonAncestorContainer && range.commonAncestorContainer.contains && range.commonAncestorContainer.contains(el)) {
        return true
      }
    }
    return false
  }

  function lineHasLockedInDir (rich, range, dir) {
    if (!rich || !range) return false
    var c = range.startContainer
    var off = range.startOffset
    var cand = null
    if (c.nodeType === 3) {
      cand = stepSiblingOrUp(c, rich, dir)
    } else if (c.nodeType === 1) {
      if (dir < 0) cand = off > 0 ? c.childNodes[off - 1] : stepSiblingOrUp(c, rich, dir)
      else cand = off < c.childNodes.length ? c.childNodes[off] : stepSiblingOrUp(c, rich, dir)
    }
    while (cand && rich.contains(cand)) {
      if (cand.nodeType === 1) {
        if (cand.classList && cand.classList.contains('se-img-locked')) return true
        var tag = String(cand.tagName || '').toUpperCase()
        if (tag === 'BR') return false
        if (cand.childNodes && cand.childNodes.length && !(cand.classList && cand.classList.contains('se-img-chip'))) {
          cand = dir < 0 ? cand.childNodes[cand.childNodes.length - 1] : cand.childNodes[0]
          continue
        }
      }
      cand = stepSiblingOrUp(cand, rich, dir)
    }
    return false
  }

  function makeGearChipNode (rawSrc, iconHash, here) {
    var sp = document.createElement('span')
    sp.className = 'se-img-chip se-img-gear'
    sp.setAttribute('contenteditable', 'false')
    sp.setAttribute('data-src', rawSrc)
    sp.setAttribute('data-ico-hash', iconHash)
    sp.setAttribute('title', '点击替换装备图标')
    var img = document.createElement('img')
    img.setAttribute('src', resolveImgUrl(rawSrc, here))
    img.setAttribute('alt', '')
    sp.appendChild(img)
    return sp
  }

  function positionIcoPop (pop) {
    if (!pop || pop.hidden) return
    var parent = pop.parentElement
    if (!parent || typeof parent.getBoundingClientRect !== 'function') return
    var drawerBody = UI.drawer && UI.drawer.querySelector('#se-drawer-body')
    var boundBottom = typeof window !== 'undefined' ? window.innerHeight - 60 : 600
    var boundTop = 90
    if (drawerBody && typeof drawerBody.getBoundingClientRect === 'function') {
      var br = drawerBody.getBoundingClientRect()
      if (br.height > 0) {
        boundBottom = br.bottom
        boundTop = br.top
      }
    }
    var pr = parent.getBoundingClientRect()
    var spaceBelow = boundBottom - pr.bottom - 8
    var spaceAbove = pr.top - boundTop - 8
    var flipUp = spaceBelow < 240 && spaceAbove > spaceBelow
    pop.classList.toggle('is-up', flipUp)
    var list = pop.querySelector('.se-ico-list')
    if (list) {
      var avail = (flipUp ? spaceAbove : spaceBelow) - 128
      list.style.maxHeight = avail > 0 ? Math.max(120, Math.min(220, Math.floor(avail))) + 'px' : ''
    }
  }

  function closeIconPicker (restoreFocus) {
    var st = UI.icoState
    if (!st) return
    if (st.onDocMousedown && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('mousedown', st.onDocMousedown)
    }
    if (st.pop) {
      st.pop.hidden = true
      st.pop.textContent = ''
    }
    UI.icoState = null
    if (restoreFocus) {
      if (st.fieldMode === 'src' && st.ta && typeof st.ta.focus === 'function') {
        st.ta.focus()
      } else if (st.rich && typeof st.rich.focus === 'function') {
        st.rich.focus()
      }
    }
  }

  function openIconPicker (cfg) {
    closeIconPicker(false)
    if (UI.acState && UI.acState.acMenu) {
      UI.acState.acMenu.hidden = true
      UI.acState = null
    }
    var savedRange = null
    var savedTaStart = null
    var savedTaEnd = null
    if (cfg.mode === 'insert') {
      if (cfg.fieldMode === 'rich' && typeof window !== 'undefined' && typeof window.getSelection === 'function') {
        var sel = window.getSelection()
        if (sel && sel.rangeCount && cfg.rich && cfg.rich.contains(sel.anchorNode)) {
          var r0 = sel.getRangeAt(0)
          savedRange = typeof r0.cloneRange === 'function' ? r0.cloneRange() : r0
        }
      } else if (cfg.fieldMode === 'src' && cfg.ta) {
        savedTaStart = typeof cfg.ta.selectionStart === 'number' ? cfg.ta.selectionStart : cfg.ta.value.length
        savedTaEnd = typeof cfg.ta.selectionEnd === 'number' ? cfg.ta.selectionEnd : savedTaStart
      }
    }
    var st = {
      pop: cfg.pop,
      mode: cfg.mode,
      fieldMode: cfg.fieldMode,
      rich: cfg.rich,
      ta: cfg.ta,
      chip: cfg.chip || null,
      savedRange: savedRange,
      savedTaStart: savedTaStart,
      savedTaEnd: savedTaEnd,
      filter: 'all',
      query: '',
      withName: cfg.mode === 'insert',
      hits: [],
      idx: 0,
      loadErr: '',
      syncFromRich: cfg.syncFromRich,
      syncFromSrc: cfg.syncFromSrc,
      onDocMousedown: null
    }
    UI.icoState = st
    st.onDocMousedown = function (ev) {
      if (!UI.icoState || UI.icoState !== st) return
      var target = ev.target
      if (st.pop && st.pop.contains(target)) return
      if (st.chip && (target === st.chip || st.chip.contains(target))) return
      var cmdBtn = target && target.closest ? target.closest('[data-cmd="icon"]') : null
      if (cmdBtn) return
      closeIconPicker(false)
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('mousedown', st.onDocMousedown)
    }
    renderIconPickerShell(st)
    if (!UI.weaponsCache) {
      fetchGearIndexForPicker(st)
    } else {
      updateIconPickerHeader(st)
      renderIconPickerResults(st)
    }
    var inp = st.pop.querySelector('.se-ico-q')
    if (inp && typeof inp.focus === 'function') inp.focus()
  }

  function fetchGearIndexForPicker (st) {
    st.loadErr = ''
    renderIconPickerResults(st)
    void loadWeaponsIndex().then(function () {
      if (UI.icoState !== st) return
      updateIconPickerHeader(st)
      renderIconPickerResults(st)
    }, function (err) {
      if (UI.icoState !== st) return
      st.loadErr = (err && err.message) ? err.message : '未知错误'
      updateIconPickerHeader(st)
      renderIconPickerResults(st)
    })
  }

  function updateIconPickerHeader (st) {
    if (!st || !st.pop || st.mode !== 'replace' || !st.chip) return
    var nameEl = st.pop.querySelector('.se-ico-cur-name')
    var subEl = st.pop.querySelector('.se-ico-cur-sub')
    if (!nameEl || !subEl) return
    var hash = st.chip.getAttribute('data-ico-hash') || classifyImgSrc(st.chip.getAttribute('data-src')).hash
    if (!UI.weaponsCache) {
      nameEl.textContent = st.loadErr ? '未识别图标' : '正在识别装备图标…'
      subEl.textContent = st.loadErr ? '装备库载入失败' : '请稍候'
      return
    }
    var found = findGearByIconHash(UI.weaponsCache, hash)
    if (found) {
      nameEl.textContent = found.name
      subEl.textContent = found.meta || '点击下方结果替换'
    } else {
      nameEl.textContent = '非武器库图标'
      subEl.textContent = '不在武器或异域护甲库中，可直接替换或移除'
    }
  }

  function renderIconPickerShell (st) {
    var pop = st.pop
    var here = (B && B.HERE) || ''
    var headHtml
    if (st.mode === 'replace' && st.chip) {
      var curSrc = st.chip.getAttribute('data-src') || ''
      var curUrl = resolveImgUrl(curSrc, here)
      headHtml = '<div class="se-ico-cur">'
        + '<img class="se-ico-thumb" src="' + escHtml(curUrl) + '" alt="" width="24" height="24">'
        + '<div class="se-ico-cur-info">'
        + '  <div class="se-ico-cur-name">正在识别装备图标…</div>'
        + '  <div class="se-ico-cur-sub">点击下方结果替换</div>'
        + '</div>'
        + '<span class="op-sep" aria-hidden="true"></span>'
        + '<button type="button" class="se-mini" data-ico-act="remove">移除图标</button>'
        + '<button type="button" class="se-mini" data-ico-act="close" aria-label="关闭选图面板">关闭</button>'
        + '</div>'
    } else {
      headHtml = '<div class="se-ico-head">'
        + '<span class="se-ico-title">插入装备图标</span>'
        + '<button type="button" class="se-mini" data-ico-act="close" aria-label="关闭选图面板">关闭</button>'
        + '</div>'
    }

    pop.innerHTML = headHtml
      + '<input type="search" class="se-input se-ico-q" placeholder="搜索武器或异域护甲名称…" value="' + escHtml(st.query) + '">'
      + '<div class="se-ico-bar">'
      + '  <div class="se-ico-tabs" role="tablist" aria-label="装备类型">'
      + '    <button type="button" class="se-ico-tab" role="tab" data-ico-filter="all" aria-selected="' + (st.filter === 'all') + '">全部</button>'
      + '    <button type="button" class="se-ico-tab" role="tab" data-ico-filter="weapon" aria-selected="' + (st.filter === 'weapon') + '">武器</button>'
      + '    <button type="button" class="se-ico-tab" role="tab" data-ico-filter="armor" aria-selected="' + (st.filter === 'armor') + '">异域护甲</button>'
      + '  </div>'
      + '  <label class="se-chk"><input type="checkbox" class="se-ico-with-name"' + (st.withName ? ' checked' : '') + '> 同时填入装备名</label>'
      + '</div>'
      + '<div class="se-ico-list"></div>'
    pop.hidden = false

    var closeBtn = pop.querySelector('[data-ico-act="close"]')
    if (closeBtn) closeBtn.onclick = function () { closeIconPicker(true) }
    var removeBtn = pop.querySelector('[data-ico-act="remove"]')
    if (removeBtn) removeBtn.onclick = function () { removeGearChip(st) }

    pop.querySelectorAll('[data-ico-filter]').forEach(function (tab) {
      tab.onclick = function () {
        st.filter = tab.getAttribute('data-ico-filter') || 'all'
        st.idx = 0
        pop.querySelectorAll('[data-ico-filter]').forEach(function (t) {
          t.setAttribute('aria-selected', String(t === tab))
        })
        renderIconPickerResults(st)
      }
    })

    var chk = pop.querySelector('.se-ico-with-name')
    if (chk) {
      chk.onchange = function () { st.withName = Boolean(chk.checked) }
    }

    var inp = pop.querySelector('.se-ico-q')
    if (inp) {
      inp.oninput = function () {
        st.query = inp.value
        st.idx = 0
        renderIconPickerResults(st)
      }
      inp.onkeydown = function (ev) {
        if (ev.key === 'Escape') {
          ev.preventDefault()
          ev.stopPropagation()
          closeIconPicker(true)
          return
        }
        if (!st.hits.length) return
        if (ev.key === 'ArrowDown') {
          ev.preventDefault()
          st.idx = (st.idx + 1) % st.hits.length
          highlightIconPickerItem(st)
          return
        }
        if (ev.key === 'ArrowUp') {
          ev.preventDefault()
          st.idx = (st.idx - 1 + st.hits.length) % st.hits.length
          highlightIconPickerItem(st)
          return
        }
        if (ev.key === 'Enter') {
          ev.preventDefault()
          var hit = st.hits[st.idx]
          if (hit) applyIconPick(st, hit)
        }
      }
    }
    positionIcoPop(pop)
  }

  function highlightIconPickerItem (st) {
    if (!st || !st.pop) return
    var items = st.pop.querySelectorAll('.se-ico-item')
    items.forEach(function (el, i) {
      var on = i === st.idx
      el.classList.toggle('on', on)
      if (on && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
    })
  }

  function renderIconPickerResults (st) {
    if (!st || !st.pop) return
    var list = st.pop.querySelector('.se-ico-list')
    if (!list) return
    if (st.loadErr) {
      st.hits = []
      list.innerHTML = '<div class="se-ico-state is-err"><span>载入装备库失败：' + escHtml(st.loadErr) + '</span>'
        + '<button type="button" class="se-mini" data-ico-act="retry">重试</button></div>'
      var retry = list.querySelector('[data-ico-act="retry"]')
      if (retry) retry.onclick = function () { fetchGearIndexForPicker(st) }
      positionIcoPop(st.pop)
      return
    }
    if (!UI.weaponsCache) {
      st.hits = []
      list.innerHTML = '<div class="se-ico-state">正在载入武器与异域护甲库…</div>'
      positionIcoPop(st.pop)
      return
    }
    var here = (B && B.HERE) || ''
    var hits = searchGearIcons(UI.weaponsCache, st.query, st.filter, { here: here, limit: 30 })
    st.hits = hits
    if (st.idx >= hits.length) st.idx = 0
    if (!hits.length) {
      list.innerHTML = '<div class="se-ico-state">未找到匹配的武器或异域护甲</div>'
      positionIcoPop(st.pop)
      return
    }
    list.innerHTML = hits.map(function (it, i) {
      var url = resolveImgUrl(it.src, here)
      return '<button type="button" class="se-ico-item' + (i === st.idx ? ' on' : '') + '" data-ico-idx="' + i + '">'
        + '<img class="se-ico-thumb" src="' + escHtml(url) + '" alt="" width="24" height="24" loading="lazy">'
        + '<span class="se-ico-meta">'
        + '  <span class="se-ico-name">' + escHtml(it.name) + '</span>'
        + '  <span class="se-ico-sub">' + escHtml(it.meta) + '</span>'
        + '</span>'
        + '</button>'
    }).join('')
    list.querySelectorAll('.se-ico-item').forEach(function (btn) {
      btn.onmousedown = function (ev) { ev.preventDefault() }
      btn.onclick = function () {
        var i = Number(btn.getAttribute('data-ico-idx'))
        if (st.hits[i]) applyIconPick(st, st.hits[i])
      }
    })
    positionIcoPop(st.pop)
  }

  function applyIconPick (st, item) {
    if (!st || !item) return
    var here = (B && B.HERE) || ''
    var rawSrc = item.src || buildGearIconSrc(item.iconHash, here)
    var imgUrl = resolveImgUrl(rawSrc, here)

    if (st.mode === 'replace' && st.chip) {
      st.chip.setAttribute('data-src', rawSrc)
      st.chip.setAttribute('data-ico-hash', item.iconHash)
      st.chip.setAttribute('title', '点击替换装备图标')
      var img = st.chip.querySelector('img')
      if (img) {
        img.setAttribute('src', imgUrl)
      } else {
        var newImg = document.createElement('img')
        newImg.setAttribute('src', imgUrl)
        newImg.setAttribute('alt', '')
        st.chip.appendChild(newImg)
      }
      var afterNode = st.chip
      if (st.withName && st.chip.parentNode) {
        var txtNode = document.createTextNode(' ' + item.name)
        st.chip.parentNode.insertBefore(txtNode, st.chip.nextSibling)
        afterNode = txtNode
      }
      closeIconPicker(false)
      if (st.rich && typeof st.rich.focus === 'function') st.rich.focus()
      try {
        var nr = document.createRange()
        nr.setStartAfter(afterNode)
        nr.collapse(true)
        var sel = window.getSelection()
        sel.removeAllRanges()
        sel.addRange(nr)
      } catch {}
      st.syncFromRich()
      return
    }

    if (st.fieldMode === 'src' && st.ta) {
      var snippet = '![](' + rawSrc + ')' + (st.withName ? ' ' + item.name : '')
      var a = typeof st.savedTaStart === 'number' ? st.savedTaStart : st.ta.value.length
      var b = typeof st.savedTaEnd === 'number' ? st.savedTaEnd : a
      st.ta.value = st.ta.value.slice(0, a) + snippet + st.ta.value.slice(b)
      var pos = a + snippet.length
      closeIconPicker(false)
      if (typeof st.ta.focus === 'function') st.ta.focus()
      if (typeof st.ta.setSelectionRange === 'function') st.ta.setSelectionRange(pos, pos)
      st.syncFromSrc()
      return
    }

    if (st.rich) {
      var chip = makeGearChipNode(rawSrc, item.iconHash, here)
      var r = st.savedRange
      if (!r || !st.rich.contains(r.startContainer)) {
        r = document.createRange()
        r.selectNodeContents(st.rich)
        r.collapse(false)
      } else if (!r.collapsed) {
        if (rangeContainsLocked(st.rich, r)) r.collapse(false)
        else r.deleteContents()
      }
      var lastInserted = chip
      if (st.withName) {
        var frag = document.createDocumentFragment()
        frag.appendChild(chip)
        var nameTxt = document.createTextNode(' ' + item.name)
        frag.appendChild(nameTxt)
        lastInserted = nameTxt
        r.insertNode(frag)
      } else {
        r.insertNode(chip)
      }
      closeIconPicker(false)
      if (typeof st.rich.focus === 'function') st.rich.focus()
      try {
        var nr2 = document.createRange()
        nr2.setStartAfter(lastInserted)
        nr2.collapse(true)
        var sel2 = window.getSelection()
        sel2.removeAllRanges()
        sel2.addRange(nr2)
      } catch {}
      st.syncFromRich()
    }
  }

  function removeGearChip (st) {
    if (!st || !st.chip || !st.chip.parentNode) {
      closeIconPicker(true)
      return
    }
    var parent = st.chip.parentNode
    var idx = Array.prototype.indexOf.call(parent.childNodes, st.chip)
    parent.removeChild(st.chip)
    if (parent !== st.rich && parent.hasAttribute && parent.hasAttribute('data-tok')
        && !hasMeaningfulContent(parent) && parent.parentNode) {
      var gp = parent.parentNode
      idx = Array.prototype.indexOf.call(gp.childNodes, parent)
      gp.removeChild(parent)
      parent = gp
    }
    closeIconPicker(false)
    if (st.rich && typeof st.rich.focus === 'function') st.rich.focus()
    try {
      var nr = document.createRange()
      nr.setStart(parent, Math.max(0, Math.min(idx, parent.childNodes.length)))
      nr.collapse(true)
      var sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(nr)
    } catch {}
    st.syncFromRich()
    toast('已移除该装备图标')
  }

  function stageFieldDraft (T, f) {
    if (!B) return false
    if (T.kind === 'row-add') {
      var dr = UI.drafts[T.key]
      if (dr) {
        dr.meta.cells[f.colIdx] = f.value
        dr.after = '| ' + dr.meta.cells.join(' | ') + ' |'
        delete dr.error
        saveAllDrafts()
      }
      return false
    }
    if (T.kind === 'blk-add') {
      var db = UI.drafts[T.key]
      if (db) {
        db.after = f.value
        delete db.error
        saveAllDrafts()
      }
      return false
    }
    if (f.value === f.before) {
      var existed = Object.prototype.hasOwnProperty.call(UI.drafts, f.draftKey)
      delete UI.drafts[f.draftKey]
      saveAllDrafts()
      if (existed) {
        B.shade()
        paintDrafts()
      }
      return existed
    } else if (f.kind === 'rec') {
      UI.drafts[f.draftKey] = {
        key: f.draftKey,
        doc: B.DOC,
        kind: 'rec',
        op: 'replace',
        rec: f.rec,
        path: f.path,
        label: f.label,
        before: f.before,
        after: f.value
      }
    } else {
      UI.drafts[f.draftKey] = {
        key: f.draftKey,
        doc: B.DOC,
        kind: 'doc',
        op: 'replace',
        blk: f.blk,
        cell: f.cell,
        anchor: f.anchor || null,
        label: T.title,
        before: f.before,
        after: f.value
      }
    }
    saveAllDrafts()
    return false
  }

  function commitActiveDraftSilent () {
    var T = UI.activeTarget
    if (!T || !UI.drawer || T.kind === 'reorder') return
    UI.drawer.querySelectorAll('.se-field').forEach(function (blk) {
      var idx = Number(blk.getAttribute('data-fidx'))
      var f = T.fields[idx]
      if (!f) return
      if (f.mode === 'rich') {
        var rich = blk.querySelector('.se-wysiwyg')
        if (rich) f.value = richElToDialect(rich, { lineBreak: lineBreakForField(f) })
      } else if (f.mode === 'src') {
        var ta = blk.querySelector('.se-src-ta')
        if (ta) f.value = ta.value
      }
      stageFieldDraft(T, f)
    })
  }

  function moveToNextEditable (delta) {
    if (!B) return
    var list = B.editable()
    if (!list.length) return
    var cur = UI.activeNode ? list.indexOf(UI.activeNode) : -1
    var next = list[(cur + delta + list.length) % list.length]
    if (next) {
      next.scrollIntoView({ behavior: 'smooth', block: 'center' })
      openNode(next)
    }
  }

  function renderBasket (body, foot) {
    var items = docDrafts()
    if (!items.length) {
      body.innerHTML = '<div class="se-ctx"><div class="se-ctx-title">本页草稿篮为空</div>'
        + '<div class="se-ctx-sub">在左侧页面任意点击修改、补录空字段、增删行或调整排序，改动都会暂存到这里，支持一次批量提交。</div></div>'
      foot.innerHTML = ''
      return
    }
    var hasCardReorder = items.some(function (it) {
      return it.op === 'reorder' && (CARD_LINE_RE.test(String(it.before || '').trim()) || CARD_LINE_RE.test(String(it.after || '').trim()))
    })
    if (hasCardReorder && !(typeof window !== 'undefined' && Array.isArray(window.starsidePages))) {
      void ensurePagesList().then(function () {
        if (UI.drawerOpen && UI.drawerTab === 'basket') renderDrawer()
      })
    }
    var cardMap = hasCardReorder ? getCardTitleMap() : {}
    var opTag = function (d) {
      if (d.op === 'insert_after') return ['se-tag-add', d.meta && d.meta.isTable ? '新增表格行' : '新增块']
      if (d.op === 'delete') return ['se-tag-del', '删除']
      if (d.op === 'reorder') return ['se-tag-add', '榜单调序']
      return ['se-tag-draft', d.kind === 'rec' ? '共享条目' : '内容修改']
    }
    body.innerHTML = items.map(function (it) {
      var tg = opTag(it)
      var diffHtml
      if (it.op === 'reorder') {
        diffHtml = formatReorderDiffHtml(it.before, it.after, { cardMap: cardMap })
      } else {
        var pair = diffPairHtml(it.before, it.after, { here: B.HERE })
        diffHtml = it.op === 'delete'
          ? '<div class="se-diff-del">' + pair.delHtml + '</div>'
          : it.op === 'insert_after'
            ? '<div class="se-diff-add">' + pair.addHtml + '</div>'
            : (it.before ? '<div class="se-diff-del">' + pair.delHtml + '</div>' : '') + '<div class="se-diff-add">' + pair.addHtml + '</div>'
      }
      return '<div class="se-basket-item' + (it.error ? ' has-err' : '') + '">'
        + '<div class="se-basket-top">'
        + '  <span class="se-basket-loc">' + escHtml(it.label || it.key) + ' <span class="se-tag ' + tg[0] + '">' + tg[1] + '</span></span>'
        + '  <button type="button" class="se-mini" data-drop-draft="' + escHtml(it.key) + '">撤销</button>'
        + '</div>'
        + (it.error ? '<div class="se-basket-err">提交失败：' + escHtml(it.error) + '</div>' : '')
        + diffHtml
        + '</div>'
    }).join('')

    body.querySelectorAll('[data-drop-draft]').forEach(function (btn) {
      btn.onclick = function () {
        var k = btn.getAttribute('data-drop-draft')
        delete UI.drafts[k]
        saveAllDrafts()
        if (UI.activeTarget && UI.activeTarget.key === k) UI.activeTarget = null
        B.shade()
        renderDrawer()
        toast('已撤销该条草稿')
      }
    })

    foot.innerHTML = ''
      + '<button type="button" class="se-btn se-btn-primary" id="se-basket-submit">提交审核 (' + items.length + ')</button>'
      + '<span class="op-sep" aria-hidden="true"></span>'
      + '<button type="button" class="se-btn" id="se-basket-clear">清空本页草稿</button>'
    foot.querySelector('#se-basket-submit').onclick = function () { void submitBasket() }
    foot.querySelector('#se-basket-clear').onclick = function () {
      items.forEach(function (it) { delete UI.drafts[it.key] })
      saveAllDrafts()
      B.shade()
      renderDrawer()
      toast('已清空本页草稿篮')
    }
  }

  function draftToPayload (d) {
    if (d.kind === 'rec') {
      return { doc: d.doc, rec: d.rec, path: d.path, label: d.label || '', before: d.before, after: d.after }
    }
    var p = {
      doc: d.doc,
      op: d.op || 'replace',
      blk: d.blk,
      cell: d.cell,
      before: d.before,
      after: d.after
    }
    if (d.anchor) p.anchor = d.anchor
    return p
  }

  async function submitBasket () {
    if (!B) return
    commitActiveDraftSilent()
    var items = docDrafts()
    if (!items.length) return
    var subBtn = UI.bar && UI.bar.querySelector('#se-btn-submit')
    if (subBtn) { subBtn.disabled = true; subBtn.textContent = '提交中…' }
    var okCount = 0
    var failCount = 0
    try {
      for (var off = 0; off < items.length; off += MAX_BATCH) {
        var chunk = items.slice(off, off + MAX_BATCH)
        var res = await B.call('chg_batch', { items: chunk.map(draftToPayload) })
        var results = (res && Array.isArray(res.results)) ? res.results : []
        for (var i = 0; i < chunk.length; i++) {
          var r = results[i]
          if (r && r.ok === 1) {
            delete UI.drafts[chunk[i].key]
            okCount++
          } else {
            var rawErr = (r && r.error) || '未知错误'
            var msg = (window.starsideShared && window.starsideShared.MSG && window.starsideShared.MSG[rawErr]) || rawErr
            chunk[i].error = msg
            failCount++
          }
        }
      }
      saveAllDrafts()
      await B.reload()
      B.shade()
      if (failCount === 0) {
        toast('已提交 ' + okCount + ' 处改动，等待审核')
        closeDrawer()
      } else {
        toast('已提交 ' + okCount + ' 处，' + failCount + ' 处需处理（保留在草稿篮）')
        openDrawerTab('basket')
      }
    } catch (e) {
      toast('批量提交失败：' + (window.starsideShared ? window.starsideShared.say(e) : e.message))
    } finally {
      updateBar()
    }
  }

  function mount (bridge) {
    B = bridge
    UI.drafts = loadAllDrafts()
    buildChrome()
    document.body.classList.toggle('se-xray', UI.xray)
    injectHelpers()
    paintDrafts()
    updateBar()
  }

  function unmount () {
    closeIconPicker(false)
    commitActiveDraftSilent()
    closeDrawer()
    clearInjected()
    if (UI.chromeRO) { UI.chromeRO.disconnect(); UI.chromeRO = null }
    if (UI.onWinResize && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', UI.onWinResize)
      UI.onWinResize = null
    }
    if (typeof document !== 'undefined' && document.documentElement && document.documentElement.style) {
      document.documentElement.style.removeProperty('--se-bar-top')
      document.documentElement.style.removeProperty('--se-drawer-top')
      document.documentElement.style.removeProperty('--se-vw')
    }
    document.body.classList.remove('se-xray', 'se-drawer-open', 'se-resizing')
    document.querySelectorAll('[data-se-preview="1"]').forEach(function (n) { n.remove() })
    if (UI.bar) { UI.bar.remove(); UI.bar = null }
    if (UI.drawer) { UI.drawer.remove(); UI.drawer = null }
    B = null
  }

  function onEscape () {
    if (UI.icoState) {
      closeIconPicker(true)
      return
    }
    if (UI.acState && UI.acState.acMenu) {
      UI.acState.acMenu.hidden = true
      UI.acState = null
      return
    }
    if (UI.drawerOpen) {
      closeDrawer()
      toast('工作台已收起，草稿已自动保留')
    }
  }

  var api = {
    engine: engine,
    mount: mount,
    unmount: unmount,
    openNode: openNode,
    paintDrafts: paintDrafts,
    onEscape: onEscape,
    toast: toast
  }
  if (typeof window !== 'undefined') window.starsideEditStudio = api
  if (typeof module !== 'undefined' && module.exports) module.exports = api
})()
