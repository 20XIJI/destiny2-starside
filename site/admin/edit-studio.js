;(function () {
  'use strict'

  const STORAGE_KEY = 'sa_studio_drafts_v1'
  const MAX_BATCH = 30
  const PERK_PATH_RE = /^(?:barrel|magazine|perk1|perk2|origin|masterwork)$/
  const KEY_ROW_RE = /^(?:(?:item|perk|trait|stat|set):\d+|site:[a-z0-9][a-z0-9-]+) {2}\S/
  const CARD_LINE_RE = /^卡片：[\w-]+(?:、[\w-]+)*$/
  const GEAR_ICON_RE = /(?:^|\/)assets\/icons\/([0-9a-f]{32})\.webp$/i
  const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')
  const GRIP_SVG = '<svg class="se-ro-grip" width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">'
    + '<circle cx="3" cy="3" r="1.2"/><circle cx="7" cy="3" r="1.2"/><circle cx="3" cy="7" r="1.2"/>'
    + '<circle cx="7" cy="7" r="1.2"/><circle cx="3" cy="11" r="1.2"/><circle cx="7" cy="11" r="1.2"/></svg>'

  const DEFAULT_PALETTE_GROUPS = [
    ['el', '元素与减益', [
      ['el-solar', '烈日', '元素'], ['deb-solar', '灼烧/点燃', '烈日减益'],
      ['el-arc', '电弧', '元素'], ['deb-arc', '震颤/致盲', '电弧减益'],
      ['el-void', '虚空', '元素'], ['deb-void', '虚弱/压制', '虚空减益'],
      ['el-stasis', '冰影', '元素'], ['deb-stasis', '冻结/减速', '冰影减益'],
      ['el-strand', '缚丝', '元素'], ['deb-strand', '割裂/瓦解', '缚丝减益'],
      ['el-kinetic', '动能', '元素'], ['el-prismatic', '棱镜/超凡', '元素']
    ]],
    ['gear', '装备与词条', [
      ['exotic', '异域装备', '金装/专属'], ['perk', '武器 Perk', '特性名'],
      ['art-perk', '神器模组', '赛季神器'], ['enh', '强化数值', '强化效果'],
      ['kind', '武器类别', '传说/类别'], ['ammo-special', '特殊弹药', '绿弹'], ['ammo-heavy', '威能弹药', '紫弹']
    ]],
    ['mech', '机制与增益', [
      ['buff', '增益 Buff', '正面状态'], ['debuff', '减益', '负面限定'],
      ['orb', '能量球/超能', '超能资源'], ['stack', '精准/层数', '叠层与精准'],
      ['armor-charge', '护甲充能', '充能消耗'], ['pickup', '元素拾取物', '拾取物'],
      ['health', '生命/治疗', '血量回复'], ['enemy', '战斗人员', '敌方/勇士']
    ]],
    ['page', '血条与本页专属', [
      ['bar-red', '红血', '普通怪'], ['bar-orange', '橙血', '精英/守护者'],
      ['bar-yellow', '黄血首领', '首领/初级首领'], ['pvp', 'PvP 数值', '熔炉数值'],
      ['unsure', '待测数值', '[?]'], ['note', '注解说明', '限制/备注'], ['na', '无数值', '— / 未测']
    ]]
  ].map(([id, label, items]) => ({ id, label, items }))

  const EXTRA_LABELS = { amp: ['易伤', '首领易伤'], res: ['减伤', '首领减伤'], act: ['日志类型', '新增/改动/订正'], term: ['术语', '专有名词'] }
  const PALETTE_GROUP_MAP = {
    七个元素: { id: 'el', label: '元素与减益', order: 0 },
    游戏内的其他编码: { id: 'game', label: '装备与机制', order: 1 },
    站点自己的话: { id: 'site', label: '标注与本页', order: 2 }
  }
  const TOKEN_LABEL = {}
  const TOKEN_ORDER = {}
  let _tokSeq = 0
  DEFAULT_PALETTE_GROUPS.forEach(g => g.items.forEach(it => { TOKEN_LABEL[it[0]] = it[1]; TOKEN_ORDER[it[0]] = _tokSeq++ }))
  Object.keys(EXTRA_LABELS).forEach(k => { TOKEN_LABEL[k] = EXTRA_LABELS[k][0] })

  function getDialect () {
    if (typeof window !== 'undefined' && window.starsideDialect) return window.starsideDialect
    if (typeof require === 'function') { try { return require('./dialect.js') } catch {} }
    return null
  }

  const getShared = () => (typeof window !== 'undefined' ? window.starsideShared || null : null)
  const escHtml = s => getDialect()?.esc(s) ?? String(s == null ? '' : s)
  const safeUrl = raw => getDialect()?.safeUrl(raw) || ''
  const escRx = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const scanMarks = text => getDialect()?.scan(text) || []
  const cellSpansSafe = line => B?.cellSpans?.(line) ?? getDialect()?.cellSpans(line) ?? null
  const showDisplay = md => (!md ? '' : (B?.show ? B.show(md) : (getDialect()?.paint(String(md)) || escHtml(md))))

  function classifyImgSrc (rawSrc) {
    const m = GEAR_ICON_RE.exec(String(rawSrc || '').trim())
    return m ? { kind: 'gear', hash: m[1].toLowerCase() } : { kind: 'locked', hash: '' }
  }

  function buildGearIconSrc (iconHash, here) {
    const h = String(iconHash || '').trim().toLowerCase()
    return /^[0-9a-f]{32}$/.test(h) ? `${here || ''}assets/icons/${h}.webp` : ''
  }

  function resolveImgUrl (raw, here) {
    const safe = safeUrl(raw)
    if (!safe) return ''
    return here && !/^(?:https?:|\/|\.\.?\/)/i.test(safe) && /^(?:assets|elements|raid-guides|armor-sets|rotation)\//.test(safe)
      ? here + safe : safe
  }

  function findMatchingBrace (text, openEnd) {
    let depth = 1
    for (let i = openEnd; i < text.length; i++) {
      if (text.charCodeAt(i) === 123) {
        const om = /^\{([\w-]+)\|/.exec(text.slice(i))
        if (om) { depth++; i += om[0].length - 1 }
      } else if (text.charCodeAt(i) === 125 && --depth === 0) return i
    }
    return -1
  }

  function parseInline (text, opts, insideTok, allowWholeNest) {
    const s = String(text == null ? '' : text)
    const here = opts?.here || ''
    let out = ''
    for (let i = 0; i < s.length;) {
      const ch = s.charAt(i)
      if (ch === '{') {
        const om = /^\{([\w-]+)\|/.exec(s.slice(i))
        const closeAt = om ? findMatchingBrace(s, i + om[0].length) : -1
        if (om && closeAt >= 0) {
          const innerRaw = s.slice(i + om[0].length, closeAt)
          const isWhole = !insideTok && allowWholeNest
            && i === 0 && closeAt === s.length - 1 && /\{[\w-]+\|/.test(innerRaw)
          const inner = parseInline(innerRaw, opts, !isWhole, false)
          const tok = escHtml(om[1])
          out += insideTok
            ? inner
            : `<span class="se-tok ${tok}" data-tok="${tok}"${isWhole ? ' data-whole="1"' : ''}>${inner}</span>`
          i = closeAt + 1; continue
        }
      }
      if (ch === '!' && s.slice(i, i + 4) === '![](') {
        const imgEnd = s.indexOf(')', i + 4)
        const rawSrc = imgEnd > i + 4 ? s.slice(i + 4, imgEnd) : ''
        const imgUrl = rawSrc && resolveImgUrl(rawSrc, here)
        if (imgUrl) {
          const info = classifyImgSrc(rawSrc)
          const cls = info.kind === 'gear' ? 'se-img-gear' : 'se-img-locked'
          const extra = info.kind === 'gear'
            ? `data-ico-hash="${escHtml(info.hash)}" title="点击替换装备图标"`
            : 'data-img-lock="1" title="页面私有图标（已锁定防误删）"'
          out += `<span class="se-img-chip ${cls}" contenteditable="false" data-src="${escHtml(rawSrc)}"`
            + ` ${extra}><img src="${escHtml(imgUrl)}" alt=""></span>`
          i = imgEnd + 1; continue
        }
      }
      if (ch === '[') {
        let depth = 1
        let lk = null
        for (let j = i + 1; j < s.length && s.charAt(j) !== '\n'; j++) {
          if (s.charAt(j) === '[') depth++
          else if (s.charAt(j) === ']' && --depth === 0) {
            const cp = s.charAt(j + 1) === '(' ? s.indexOf(')', j + 2) : -1
            if (cp >= 0) lk = [j, j + 2, cp + 1]
            break
          }
        }
        const rawHref = lk ? s.slice(lk[1], lk[2] - 1) : ''
        const hrefSafe = rawHref && safeUrl(rawHref)
        if (lk && hrefSafe) {
          const inner = parseInline(s.slice(i + 1, lk[0]), opts, insideTok, false)
          out += `<a href="${escHtml(hrefSafe)}" data-href="${escHtml(rawHref)}"`
            + ` target="_blank" rel="noopener">${inner}</a>`
          i = lk[2]; continue
        }
      }
      if ((ch === '*' || ch === '~') && s.charAt(i + 1) === ch) {
        const endAt = s.indexOf(ch + ch, i + 2)
        if (endAt > i + 2 && !s.slice(i + 2, endAt).includes('\n')) {
          const tag = ch === '*' ? 'strong' : 's'
          out += `<${tag}>${parseInline(s.slice(i + 2, endAt), opts, insideTok, false)}</${tag}>`
          i = endAt + 2; continue
        }
      }
      if (ch === '\\' && s.charAt(i + 1) === '\\') { out += '<br data-raw="\\\\">'; i += 2; continue }
      if (ch === '\n' || (ch === '\r' && s.charAt(i + 1) === '\n')) {
        out += '<br data-raw="\n">'; i += ch === '\r' ? 2 : 1; continue
      }
      out += escHtml(ch); i++
    }
    return out
  }

  const dialectToRichHtml = (md, opts) => (md ? parseInline(md, opts || {}, false, true) : '')
  const isPlainBr = n => Boolean(
    n && n.nodeType === 1 && String(n.tagName || '').toUpperCase() === 'BR' && !n.getAttribute?.('data-raw')
  )

  function serializeNode (node, lineBreak, insideTok) {
    if (!node) return ''
    if (node.nodeType === 3) return String(node.nodeValue || '').replace(/\u200B/g, '')
    if (node.nodeType !== 1) return ''
    const tag = String(node.tagName || '').toUpperCase()
    if (tag === 'BR') { const raw = node.getAttribute?.('data-raw'); return raw != null && raw !== '' ? raw : lineBreak }
    if (node.classList?.contains('se-img-chip') || /\bse-img-chip\b/.test(node.getAttribute?.('class') || '')) {
      const src = node.getAttribute('data-src') || ''
      return src ? `![](${src})` : ''
    }
    const walk = nested => Array.from(node.childNodes || []).map(c => serializeNode(c, lineBreak, nested)).join('')
    const tok = node.getAttribute?.('data-tok')
    if (tok) {
      const inner = walk(!(!insideTok && node.getAttribute('data-whole') === '1'))
      return !inner ? '' : (insideTok ? inner : `{${tok}|${inner}}`)
    }
    if (tag === 'STRONG' || tag === 'B') { const s = walk(insideTok); return s ? `**${s}**` : '' }
    if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') { const s = walk(insideTok); return s ? `~~${s}~~` : '' }
    if (tag === 'A') {
      const href = (node.getAttribute('data-href') || node.getAttribute('href') || '').trim()
      const s = walk(insideTok)
      return href && s ? `[${s}](${href})` : s
    }
    if (tag === 'DIV' || tag === 'P') {
      const kids = node.childNodes || []
      return kids.length === 1 && isPlainBr(kids[0]) ? lineBreak : lineBreak + walk(insideTok)
    }
    return walk(insideTok)
  }

  function richElToDialect (root, opts) {
    const lineBreak = typeof opts === 'boolean' ? (opts ? '\\\\' : '\n') : (opts?.lineBreak || (opts?.inCell ? '\\\\' : '\n'))
    const kids = root?.childNodes || []
    let len = kids.length
    if (len > 0 && isPlainBr(kids[len - 1])) len--
    let out = ''
    for (let i = 0; i < len; i++) {
      const c = kids[i]
      if (c && c.nodeType === 1 && /^(DIV|P)$/i.test(c.tagName || '')) {
        const sub = c.childNodes || []
        if (i > 0) out += lineBreak
        if (!(sub.length === 1 && isPlainBr(sub[0]))) sub.forEach(s => { out += serializeNode(s, lineBreak, false) })
      } else out += serializeNode(c, lineBreak, false)
    }
    return out
  }

  function blockedSpans (text, extras) {
    const out = []
    for (const re of [/\]\(([^)]*)\)/g, /!\[\]\(([^)]*)\)/g]) {
      for (const m of text.matchAll(re)) out.push([m.index, m.index + m[0].length])
    }
    for (const k of (extras || [])) {
      for (let at = 0; (at = text.indexOf(k, at)) >= 0; at += k.length) out.push([at, at + k.length])
    }
    return out
  }

  const inAny = (spans, a, b) => spans.some(sp => a < sp[1] && b > sp[0])

  function replaceBarePipes (s) {
    return scanMarks(s)
      .filter(k => k.kind === 'pipe')
      .reduceRight((acc, k) => acc.slice(0, k.at) + '｜' + acc.slice(k.end), s)
  }

  function markedSpans (text) {
    const [sp, st] = [[], []]
    scanMarks(text).forEach(k => {
      if (k.kind === 'open') st.push(k.at)
      else if (k.kind === 'close' && st.length) sp.push([st.pop(), k.end])
    })
    return sp
  }

  function replaceGuarded (text, needle, replacement, extras, skipMarked) {
    if (!text.includes(needle)) return text
    const blocked = blockedSpans(text, extras)
    const marked = skipMarked ? markedSpans(text) : null
    let out = ''
    for (let pos = 0; pos < text.length;) {
      const idx = text.indexOf(needle, pos)
      if (idx < 0) { out += text.slice(pos); break }
      const end = idx + needle.length
      out += (inAny(blocked, idx, end) || (marked && inAny(marked, idx, end)))
        ? text.slice(pos, end)
        : (text.slice(pos, idx) + replacement)
      pos = end
    }
    return out
  }

  function lintDialect (text, opts = {}, T = {}) {
    const src = String(text == null ? '' : text)
    const okList = opts.okClasses || T.classes || []
    const okSet = new Set(okList)
    const issues = []
    const trimmed = src.trim()
    const ks = scanMarks(src)
    if (ks.some(k => k.kind === 'bare' || k.kind === 'stray')) issues.push({ level: 'err', msg: '花括号未配对（存在孤立的 { 或 }）' })
    if (opts.inCell && ks.some(k => k.kind === 'pipe')) {
      issues.push({ level: 'err', msg: '表格格内不能写半角竖线 |，请改为全角｜', fix: replaceBarePipes })
    }
    const plainNum = src.replace(/\{[\w-]+\|([^}]*)\}/g, '$1').replace(/,/g, '').trim()
    if (opts.numericOnly && trimmed && trimmed !== '—' && !/^-?\d+(?:\.\d+)?%?$/.test(plainNum)) {
      issues.push({ level: 'warn', msg: '此列为色阶数值列，建议填写纯数字或「—」' })
    }
    const shared = getShared()
    if (!shared?.lint) return issues

    const normT = Array.isArray(T?.terms) && Array.isArray(T.keep) && Array.isArray(T.guard) && Array.isArray(T.items)
      ? T
      : Object.assign({
        terms: [], tokens: {}, classes: [], pageClasses: {}, guard: [], items: [], keep: [], g6: [], mech: []
      }, T || {})
    const prevTerms = window.starsideTerms
    let res
    try {
      if (prevTerms !== normT) window.starsideTerms = normT
      res = shared.lint(src, { cols: 0, head: false, mech: true }, true, okList, true)
    } finally {
      if (prevTerms !== normT) {
        if (prevTerms === undefined) delete window.starsideTerms
        else window.starsideTerms = prevTerms
      }
    }

    const seen = new Set()
    for (const e of res.errs) {
      const g1 = /^用了「(.+)」，正名是「(.+)」$/.exec(e)
      if (g1) {
        issues.push({
          level: 'err', msg: `禁用词「${g1[1]}」→ 正名「${g1[2]}」`,
          fix: s => replaceGuarded(s, g1[1], g1[2], normT.keep, false)
        })
        continue
      }
      const g2 = /^「(.+)」该着 ([\w-]+)，写成了 ([\w-]+)$/.exec(e)
      if (g2) {
        const [, good, tok, wrong] = g2
        issues.push({
          level: 'err', msg: `「${good}」应着色为 ${TOKEN_LABEL[tok] || tok}（${tok}），误写为 ${wrong}`,
          fix: s => s.replace(new RegExp('\\{' + escRx(wrong) + '\\|' + escRx(good) + '\\}', 'g'), `{${tok}|${good}}`)
        })
        continue
      }
      if (okSet.size || !e.endsWith('在当前页面未定义')) issues.push({ level: 'err', msg: e })
    }
    for (const w of res.warns) {
      const g3 = /^「(.+)」该着 ([\w-]+)（(.+)）$/.exec(w)
      if (!g3) continue
      const [, word, tok, kind] = g3
      if (seen.size >= 6 || word.length < 2 || seen.has(word) || (okSet.size && !okSet.has(tok))) continue
      seen.add(word)
      issues.push({
        level: 'warn', msg: `「${word}」建议着 ${TOKEN_LABEL[tok] || tok}（${kind}）`,
        fix: s => replaceGuarded(s, word, `{${tok}|${word}}`, normT.guard, true)
      })
    }
    return issues
  }

  function autoFixAll (text, opts = {}, T = {}) {
    const okSet = new Set(opts.okClasses || T.classes || [])
    let s = opts.inCell ? replaceBarePipes(String(text)) : String(text)
    for (const [good, , bads] of (T.terms || [])) for (const bad of (bads || [])) s = replaceGuarded(s, bad, good, T.keep, false)
    for (const [good, tok] of (T.terms || [])) if (tok && (!okSet.size || okSet.has(tok))) s = s.replace(new RegExp('\\{([\\w-]+)\\|' + escRx(good) + '\\}', 'g'), `{${tok}|${good}}`)
    const pool = (T.items || []).concat(T.mech || []).slice().sort((a, b) => String(b[0] || '').length - String(a[0] || '').length)
    for (const [word, tok2] of pool) if (word?.length >= 2 && (!okSet.size || okSet.has(tok2)) && s.includes(word)) s = replaceGuarded(s, word, `{${tok2}|${word}}`, T.guard, true)
    return s
  }

  function parsePerkChips (md) {
    const raw = String(md || '').trim()
    if (!raw) return []
    return raw.split(/\\\\|\r?\n/).map(part => {
      let s = part.trim()
      if (!s) return null
      let strike = false
      const sm = /^~~([\s\S]+)~~$/.exec(s)
      if (sm) { strike = true; s = sm[1].trim() }
      const tm = /^\{([\w-]+)\|([^}]+)\}$/.exec(s)
      return tm ? { name: tm[2], tok: tm[1], strike } : { name: s, tok: '', strike }
    }).filter(Boolean)
  }

  function serializePerkChips (chips, defaultTok) {
    return (chips || []).map(c => {
      const name = String(c.name || '').trim()
      if (!name) return ''
      const tok = c.tok !== undefined ? c.tok : (defaultTok || '')
      const body = tok ? `{${tok}|${name}}` : name
      return c.strike ? `~~${body}~~` : body
    }).filter(Boolean).join('\\\\')
  }

  function buildPaletteGroups (T, doc) {
    T = T || {}
    const tm = T.tokenMeta
    let groups
    if (tm && typeof tm === 'object' && !Array.isArray(tm) && Object.keys(tm).length) {
      const byRaw = {}
      const list = []
      let extraIdx = 0
      Object.keys(tm).forEach(tok => {
        const [rawGrp = '站点自己的话', usage = ''] = Array.isArray(tm[tok]) ? tm[tok] : []
        if (!byRaw[rawGrp]) {
          const mp = PALETTE_GROUP_MAP[rawGrp]
          byRaw[rawGrp] = { id: mp ? mp.id : 'grp-' + (++extraIdx), label: mp ? mp.label : rawGrp, order: mp ? mp.order : 100 + extraIdx, items: [] }
          list.push(byRaw[rawGrp])
        }
        byRaw[rawGrp].items.push([tok, TOKEN_LABEL[tok] || (usage ? usage.split(/[：、，,]/)[0] : tok), usage])
      })
      list.sort((a, b) => a.order - b.order)
      groups = list.map(g => ({
        id: g.id, label: g.label,
        items: g.items
          .map((it, idx) => ({ it, ord: Object.prototype.hasOwnProperty.call(TOKEN_ORDER, it[0]) ? TOKEN_ORDER[it[0]] : 10000 + idx, idx }))
          .sort((a, b) => (a.ord !== b.ord ? a.ord - b.ord : a.idx - b.idx))
          .map(x => x.it)
      }))
    } else groups = DEFAULT_PALETTE_GROUPS.map(g => ({ id: g.id, label: g.label, items: g.items.slice() }))

    const seen = new Set(groups.flatMap(g => g.items.map(it => it[0])))
    const pageGrp = groups[groups.length - 1]
    if (Array.isArray(T.classes) && T.classes.includes('na') && !seen.has('na')) {
      pageGrp.items.push(['na', TOKEN_LABEL.na || '无数值', '— / 未测']); seen.add('na')
    }
    for (const cls of (doc && T.pageClasses?.[doc]) || []) {
      if (seen.has(cls)) continue
      const meta = EXTRA_LABELS[cls]
      pageGrp.items.push([cls, meta ? meta[0] : cls, meta ? meta[1] : '本页专属'])
      seen.add(cls)
    }
    return groups
  }

  const formatWeaponMeta = (row, v = {}) => [v.rar?.[row[8]], v.slot?.[row[5]], v.el?.[row[3]]?.[0], v.ty?.[row[2]]?.[0]].filter(Boolean).join(' · ')
  const formatGearMeta = (kind, row, v = {}) => (kind === 'weapon'
    ? [v.rar?.[row[8]], v.ty?.[row[2]]?.[0], v.el?.[row[3]]?.[0]]
    : ['异域护甲', v.cls?.[row[3]], v.part?.[row[2]]]).filter(Boolean).join(' · ')

  const docRarity = (doc, showAll) => (showAll || !doc ? ''
    : /^keys\/(legendary-|shopping-)/.test(doc) ? '5' : String(doc).startsWith('keys/exotic-weapon') ? '6' : '')

  const GEAR_SEARCH_CACHE = new WeakMap()

  function prepareGearIndex (index) {
    const cached = GEAR_SEARCH_CACHE.get(index)
    if (cached) return cached
    const byIcon = new Map()
    const build = (kind, rows, iconCol) => {
      const out = []
      for (const r of (rows || [])) {
        if (!r) continue
        const ih = String(r[iconCol] || '').trim().toLowerCase()
        const nm = String(r[1] || '')
        const entry = { kind, raw: r, ih, validIcon: /^[0-9a-f]{32}$/.test(ih), nm, nmLo: nm.toLowerCase(), idStr: String(r[0] || ''), rar: kind === 'weapon' ? String(r[8] || '') : '' }
        out.push(entry)
        if (ih && !byIcon.has(ih)) byIcon.set(ih, entry)
      }
      return out
    }
    const prep = { w: build('weapon', index.w, 10), a: build('armor', index.a, 5), byIcon }
    GEAR_SEARCH_CACHE.set(index, prep)
    return prep
  }

  function findGearByIconHash (index, iconHash) {
    if (!index || !iconHash) return null
    const h = String(iconHash).trim().toLowerCase()
    const hit = prepareGearIndex(index).byIcon.get(h)
    if (!hit) return null
    return { kind: hit.kind, hash: hit.idStr, name: hit.nm, iconHash: h, meta: formatGearMeta(hit.kind, hit.raw, index.v || {}) }
  }

  function ensurePinyin (cb) {
    if (typeof window === 'undefined' || window.starsidePy) return
    const boot = window.starsideBoot
    if (boot && typeof boot.ensurePinyin === 'function') boot.ensurePinyin(cb)
  }

  function pyMatch (text, q) {
    if (!q || !/[a-z]/.test(q) || typeof window === 'undefined') return false
    const py = window.starsidePy
    return Boolean(py && typeof py.match === 'function' && py.match(text, q))
  }

  function searchGearIcons (index, query, filter, opts) {
    if (!index) return []
    const q = String(query || '').trim().toLowerCase()
    const mode = filter === 'weapon' || filter === 'armor' ? filter : 'all'
    const here = typeof opts?.here === 'string' ? opts.here : (B?.HERE || '')
    const limit = typeof opts?.limit === 'number' && opts.limit > 0 ? opts.limit : 30
    const requireIcon = opts?.requireIcon !== false
    const v = index.v || {}
    const prep = prepareGearIndex(index)
    const needRar = docRarity(opts?.doc, opts?.showAll)
    const buckets = [[], [], []]
    const seen = new Set()

    const scan = (kind, entries, metaFn) => {
      for (const e of entries) {
        if (kind === 'weapon' && needRar && e.rar !== needRar) continue
        if (requireIcon && !e.validIcon) continue
        let rank = 2
        if (q) {
          if (e.nmLo === q || e.idStr === q || (e.ih && e.ih === q)) rank = 0
          else if (e.nmLo.startsWith(q) || e.idStr.startsWith(q) || (e.ih && e.ih.startsWith(q))) rank = 1
          else if (!e.nmLo.includes(q) && !e.idStr.includes(q) && !(e.ih && e.ih.includes(q)) && !pyMatch(e.nm, q)) continue
        }
        const key = requireIcon ? `${kind}:${e.nm}:${e.ih}` : `${kind}:${e.idStr}`
        if (seen.has(key)) continue
        seen.add(key)
        buckets[q ? rank : 2].push({ kind, hash: e.idStr, name: e.nm, iconHash: e.ih, src: buildGearIconSrc(e.ih, here), meta: metaFn(e.raw) })
        if (!q && buckets[2].length >= limit) break
      }
    }
    if (mode !== 'armor') scan('weapon', prep.w, w => (opts?.fullMeta ? formatWeaponMeta(w, v) : formatGearMeta('weapon', w, v)))
    if (mode !== 'weapon') scan('armor', prep.a, a => formatGearMeta('armor', a, v))
    return (!q ? buckets[2] : buckets[0].concat(buckets[1], buckets[2])).slice(0, limit)
  }

  const shortGroupLabel = g => (g ? (String(g).split('：')[0].trim() || String(g).trim()) : '')

  function findReorderBlocks (lines, doc) {
    const isKeys = /^keys\/[\w-]+$/.test(doc) && doc !== 'keys/artifact-mods' && doc !== 'keys/armor-sets'
    const isPve = doc === 'docs/pve-farming'
    if (!isKeys && !isPve) return []
    const blocks = []
    let curSect = ''
    let curGroup = ''
    const match = ln => (isKeys ? KEY_ROW_RE.test(ln || '') : CARD_LINE_RE.test((ln || '').trim()))
    for (let i = 0; i < lines.length;) {
      const hm = /^##\s+(.+?)\s*$/.exec(lines[i] || '')
      if (hm) { curSect = hm[1]; curGroup = ''; i++; continue }
      const gm = /^==\s*(.+?)\s*==\s*$/.exec(lines[i] || '')
      if (gm) { curGroup = gm[1]; i++; continue }
      if (match(lines[i])) {
        const start = i
        while (i < lines.length && match(lines[i])) i++
        blocks.push({ sect: curSect, group: curGroup, start, end: i - 1, kind: isKeys ? 'keys' : 'cards', lines: lines.slice(start, i) })
        continue
      }
      i++
    }
    return blocks
  }

  function diffPairHtml (before, after) {
    const htmlA = showDisplay(before) || '<span class="na">（空）</span>'
    const htmlB = showDisplay(after) || '<span class="na">（空）</span>'
    if (typeof document === 'undefined') return { delHtml: htmlA, addHtml: htmlB }
    const [boxA, boxB] = [document.createElement('div'), document.createElement('div')]
    boxA.innerHTML = htmlA; boxB.innerHTML = htmlB
    const [tA, tB] = [boxA.textContent || '', boxB.textContent || '']
    const lim = Math.min(tA.length, tB.length)
    let pre = 0
    while (pre < lim && tA.charAt(pre) === tB.charAt(pre)) pre++
    let suf = 0
    while (suf < lim - pre && tA.charAt(tA.length - 1 - suf) === tB.charAt(tB.length - 1 - suf)) suf++
    const mark = (root, s, e) => {
      if (s >= e || typeof NodeFilter === 'undefined') return
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const nodes = []
      for (let n; (n = walk.nextNode());) nodes.push(n)
      let pos = 0
      for (const node of nodes) {
        const len = node.nodeValue.length
        const [lo, hi] = [Math.max(s, pos) - pos, Math.min(e, pos + len) - pos]
        pos += len
        if (lo >= hi) continue
        const mid = node.splitText(lo)
        mid.splitText(hi - lo)
        const mk = document.createElement('mark')
        mid.parentNode.insertBefore(mk, mid); mk.appendChild(mid)
      }
    }
    mark(boxA, pre, tA.length - suf); mark(boxB, pre, tB.length - suf)
    return { delHtml: boxA.innerHTML, addHtml: boxB.innerHTML }
  }

  function resolveLgpigExplainPath (doc, map) {
    const list = Array.isArray(map?.e) ? map.e : []
    const TIER_EXP = 'tier_reason'
    const EXP1 = 'reason_1'
    if (list.some(r => r && r[1] === TIER_EXP)) return TIER_EXP
    if (list.some(r => r && r[1] === EXP1)) return EXP1
    return /^keys\/(legendary-|shopping-)/.test(doc || '') ? TIER_EXP : EXP1
  }

  function formatPerkForSimpleInput (raw) {
    const s = String(raw || '').trim()
    if (!s) return ''
    const names = []
    for (const part of s.split('\\\\')) {
      const m = /^\{perk\|([^{}]+)\}$/.exec(part.trim())
      if (!m) return s
      names.push(m[1])
    }
    return names.join('、')
  }

  function normalizePerkSimpleInput (raw) {
    const s = String(raw || '').trim()
    if (!s || s.includes('{') || s.includes('~~')) return s
    return s.split(/\\\\|[、，,/\r\n]+/).map(x => x.trim()).filter(Boolean).map(p => `{perk|${p}}`).join('\\\\')
  }

  function buildCardTitleMap (docRoot, pagesArr) {
    const map = {}
    docRoot?.querySelectorAll?.('a.pf-card[href], .entries a[href]').forEach(a => {
      const m = /(?:^|\/)([\w-]+)\/index\.html(?:[#?].*)?$/.exec(a.getAttribute('href') || '')
      const txt = m && (a.querySelector?.('h3')?.textContent || a.textContent || '').trim()
      if (txt) map[m[1]] = txt
    })
    for (const row of (Array.isArray(pagesArr) ? pagesArr : [])) {
      if (!Array.isArray(row) || !row[0] || !row[1]) continue
      const slugUrl = String(row[2] || '').replace(/\/index\.html$/, '')
      if (slugUrl && !slugUrl.includes('/')) map[slugUrl] = row[1]
      const slugDoc = String(row[0]).replace(/^(?:docs|keys)\//, '')
      if (slugDoc && !map[slugDoc]) map[slugDoc] = row[1]
    }
    return map
  }

  function cardCandidates (origItems, curItems, pagesArr, cardMap) {
    const curSet = new Set(curItems || [])
    const remSet = new Set()
    const removed = []
    for (const slug of (origItems || [])) {
      if (!curSet.has(slug) && !remSet.has(slug)) { remSet.add(slug); removed.push({ slug, title: cardMap?.[slug] || slug }) }
    }
    const available = []
    const seen = new Set()
    for (const row of (Array.isArray(pagesArr) ? pagesArr : [])) {
      if (!Array.isArray(row) || !row[1] || !row[2]) continue
      const slug = String(row[2]).replace(/\/index\.html$/, '')
      if (!slug || slug.includes('/') || slug === 'pve-farming' || curSet.has(slug) || remSet.has(slug) || seen.has(slug)) continue
      seen.add(slug)
      available.push({ slug, title: row[1], cat: row[3] || '' })
    }
    return { removed, available }
  }

  function formatReorderDiffHtml (before, after, opts) {
    const cardMap = opts?.cardMap || {}
    const parse = text => {
      const raw = String(text || '').trim()
      if (!raw) return []
      if (CARD_LINE_RE.test(raw)) return raw.replace(/^卡片：/, '').split('、').filter(Boolean).map(slug => ({ id: slug, name: cardMap[slug] || slug }))
      return raw.split('\n').filter(Boolean).map(line => {
        const parts = line.split('  ')
        return parts.length > 1
          ? { id: parts[0].trim(), name: parts.slice(1).join('  ').trim() }
          : { id: line.trim(), name: cardMap[line.trim()] || line.trim() }
      })
    }
    const oldList = parse(before)
    const newList = parse(after)
    const oldPos = Object.fromEntries(oldList.map((it, i) => [it.id, i + 1]))
    const newPos = Object.fromEntries(newList.map((it, i) => [it.id, i + 1]))
    const rows = []
    let sameCnt = 0
    newList.forEach((it, i) => {
      const n = i + 1
      const o = oldPos[it.id]
      if (!o) rows.push(`<div class="se-ro-diff-row is-add"><span class="se-ro-diff-pos">#${n}</span><span class="se-ro-diff-name">${escHtml(it.name)}</span><span class="se-tag se-tag-add">新增</span></div>`)
      else if (o !== n) rows.push(`<div class="se-ro-diff-row"><span class="se-ro-diff-pos">#${o} → #${n}</span><span class="se-ro-diff-name">${escHtml(it.name)}</span><span class="se-tag se-tag-draft">${n < o ? '上移' : '下移'}</span></div>`)
      else sameCnt++
    })
    oldList.forEach((it, i) => {
      if (!newPos[it.id]) rows.push(`<div class="se-ro-diff-row is-del"><span class="se-ro-diff-pos">原 #${i + 1}</span><span class="se-ro-diff-name"><s>${escHtml(it.name)}</s></span><span class="se-tag se-tag-del">移出</span></div>`)
    })
    if (sameCnt > 0) rows.push(`<div class="se-ro-diff-same">其余 ${sameCnt} 项顺序未变</div>`)
    return `<div class="se-ro-diff">${rows.length ? rows.join('') : '<div class="se-ro-diff-same">顺序无变化</div>'}</div>`
  }

  function isGroupFirstRow (lines, blk, tr) {
    if (Array.isArray(lines) && Number.isInteger(blk) && blk >= 0 && blk < lines.length) {
      return Boolean(getDialect()?.isGroupHeaderRow(lines[blk], lines[blk + 1]))
    }
    const next = tr?.tagName === 'TR' && tr.firstElementChild?.tagName === 'TH' ? tr.nextElementSibling : null
    return Boolean(
      next && next.tagName === 'TR' && !next.classList?.contains('lane')
      && next.firstElementChild?.tagName === 'TD'
    )
  }

  const engine = {
    DEFAULT_PALETTE_GROUPS, TOKEN_LABEL, PERK_PATH_RE,
    escHtml, safeUrl, classifyImgSrc, buildGearIconSrc, resolveImgUrl,
    dialectToRichHtml, richElToDialect,
    lintDialect, autoFixAll, parsePerkChips, serializePerkChips,
    buildPaletteGroups, formatWeaponMeta, findGearByIconHash, searchGearIcons,
    findReorderBlocks, diffPairHtml, applyTokenInRich, unwrapTokenInRich,
    applyAcHitAt, adjacentLockedChip, rangeContainsLocked, isGroupFirstRow,
    resolveLgpigExplainPath, formatPerkForSimpleInput, normalizePerkSimpleInput,
    buildCardTitleMap, cardCandidates, formatReorderDiffHtml
  }

  let B = null
  const UI = {
    bar: null, drawer: null, toastEl: null, toastTimer: 0,
    drawerOpen: false, drawerTab: 'edit', palGroup: 'el', xray: true,
    activeTarget: null, activeNode: null, drafts: {}, submitting: null,
    acState: null, icoState: null, injected: [], reorderBtns: [],
    weaponsCache: null, weaponsLoading: null, pagesLoading: null,
    chromeRO: null, onWinResize: null, jumpIdx: {},
    cancelRoDrag: null, drawerCleanups: []
  }

  function clearDrawerTasks () {
    UI.cancelRoDrag?.()
    while (UI.drawerCleanups.length) UI.drawerCleanups.pop()()
  }

  function bindSearchInput (inp, onSearch, onFocus) {
    let composing = false
    let timer = 0
    const cancel = () => { if (timer) { clearTimeout(timer); timer = 0 } }
    const flush = () => { cancel(); onSearch() }
    const schedule = () => {
      cancel()
      if (!inp.value.trim() || typeof requestAnimationFrame !== 'function') { onSearch(); return }
      timer = setTimeout(() => { timer = 0; onSearch() }, 60)
    }
    if (onFocus) inp.onfocus = onFocus
    inp.oncompositionstart = () => { composing = true; cancel() }
    inp.oncompositionend = () => { composing = false; schedule() }
    inp.oninput = ev => { if (!composing && !ev?.isComposing) schedule() }
    return { cancel, flush }
  }

  const sayErr = e => (window.starsideShared ? window.starsideShared.say(e) : e.message)
  const docDrafts = () => (!B ? [] : Object.values(UI.drafts).filter(d => d && d.doc === B.DOC))
  const saveAllDrafts = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(UI.drafts)) } catch {} }
  const okClasses = () => { const T = B ? B.terms() : {}; return (T.classes || []).concat(B && T.pageClasses?.[B.DOC] || []) }
  const tableHeadersOf = tbl => Array.from(tbl?.querySelector('thead tr:last-child')?.children || [], c => c.textContent.trim())
  const pagesList = () => (typeof window !== 'undefined' && Array.isArray(window.starsidePages) ? window.starsidePages : [])
  const getCardTitleMap = () => buildCardTitleMap(typeof document !== 'undefined' ? document : null, pagesList())
  const lineBreakForField = f => (f.inCell ? '\\\\'
    : f.kind !== 'rec' ? '\n'
    : (B?.PROSE_REC.test(f.path || '') && !(String(f.before || '').includes('\\\\') && !String(f.before || '').includes('\n')) ? '\n' : '\\\\'))

  function mkEl (tag, cls, text, attrs) {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    if (attrs) Object.keys(attrs).forEach(k => n.setAttribute(k, attrs[k]))
    return n
  }
  const bindClick = (root, sel, fn) => root?.querySelectorAll(sel).forEach(el => { el.onclick = ev => fn(el, ev) })

  function toast (msg) {
    if (typeof document === 'undefined') return
    if (!UI.toastEl) {
      const wrap = mkEl('div', 'se-toast-wrap', null, { role: 'status', 'aria-live': 'polite', 'data-se-ignore': '1' })
      UI.toastEl = mkEl('div', 'se-toast')
      wrap.appendChild(UI.toastEl)
      document.body.appendChild(wrap)
    }
    UI.toastEl.textContent = msg
    UI.toastEl.classList.add('show')
    clearTimeout(UI.toastTimer)
    UI.toastTimer = setTimeout(() => UI.toastEl?.classList.remove('show'), 2600)
  }

  function syncChromeMetrics () {
    const st = typeof document !== 'undefined' && document.documentElement?.style
    if (!st) return
    const headH = Math.round(document.querySelector('.site-head')?.getBoundingClientRect?.().height || 0) || 45
    const barH = Math.round(UI.bar?.getBoundingClientRect?.().height || 0) || 44
    st.setProperty('--se-bar-top', headH + 'px')
    st.setProperty('--se-drawer-top', (headH + barH) + 'px')
    const vw = document.documentElement.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0)
    if (vw > 0) st.setProperty('--se-vw', vw + 'px')
  }

  function ensurePagesList () {
    if (typeof window !== 'undefined' && Array.isArray(window.starsidePages)) return Promise.resolve(window.starsidePages)
    if (typeof document === 'undefined' || !document.head) return Promise.resolve([])
    if (!UI.pagesLoading) {
      UI.pagesLoading = new Promise(resolve => {
        const s = document.createElement('script')
        s.src = (B ? B.HERE : '') + 'admin/pages.js'
        s.onload = () => { UI.pagesLoading = null; resolve(Array.isArray(window.starsidePages) ? window.starsidePages : []) }
        s.onerror = () => { UI.pagesLoading = null; resolve([]) }
        document.head.appendChild(s)
      })
    }
    return UI.pagesLoading
  }

  function tierColsOf (table) {
    const set = {}
    for (const tr of (table?.querySelectorAll('tbody tr') || [])) {
      if (tr.classList?.contains('lane')) continue
      const shift = tr.firstElementChild?.tagName === 'TD' ? 1 : 0
      for (let c = 0; c < tr.children.length; c++) if (tr.children[c].hasAttribute('data-tier')) set[c + shift] = true
    }
    return set
  }

  async function withdrawProposal (id, btns, onOk) {
    if (!id) return
    const bridge = B
    const list = (Array.isArray(btns) ? btns : [btns]).filter(Boolean)
    list.forEach(b => { b.disabled = true })
    try { await bridge.call('edrop', { id }) }
    catch (e) {
      list.forEach(b => { b.disabled = false })
      toast('撤回失败：' + sayErr(e))
      return
    }

    // 重进编辑时服务端可能已列出待审，但本批的投稿回执还在路上。
    UI.submitting?.withdrawn.add(id)
    // 撤回已经生效，即使刷新失败，下一版也不能再更新这条待审。
    const draft = Object.values(UI.drafts).find(d => d?.op === 'insert_after' && d.editId === id)
    if (draft) { delete draft.editId; saveAllDrafts() }
    let feedback = ''
    try { await bridge.reload() }
    catch (e) {
      bridge.S.pend = bridge.S.pend.filter(p => p._id !== id)
      feedback = '已撤回；刷新待审失败：' + sayErr(e)
    }
    if (B?.S === bridge.S) B.shade()
    if (B === bridge) onOk()
    if (feedback) toast(feedback)
  }

  function buildChrome () {
    const jump = sel => {
      const nodes = Array.from(document.querySelectorAll('main ' + sel))
      if (!nodes.length) { toast('本页没有此类标记'); return }
      const idx = (UI.jumpIdx[sel] || 0) % nodes.length
      UI.jumpIdx[sel] = idx + 1
      const target = nodes[idx]
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
      target.classList.remove('se-flash'); void target.offsetWidth; target.classList.add('se-flash')
    }
    if (!UI.bar) {
      const bar = mkEl('div', 'se-studio-bar', null, { 'data-se-ignore': '1' })
      bar.innerHTML = '<div class="se-bar-inner"><span class="se-bar-badge"><span class="se-bar-dot"></span>编辑工作台</span>'
        + '<div class="se-bar-pills"><button type="button" class="se-pill se-pill-draft" id="se-pill-draft"><span class="dot"></span>草稿篮 <b>0</b></button>'
        + '<button type="button" class="se-pill se-pill-wait" id="se-pill-wait" hidden><span class="dot"></span>本页待审 <b>0</b></button>'
        + '<button type="button" class="se-pill se-pill-pass" id="se-pill-pass" hidden><span class="dot"></span>待上线 <b>0</b></button>'
        + '</div><div class="se-bar-acts"><button type="button" class="op se-btn" id="se-btn-xray" aria-pressed="true">可编辑边界</button>'
        + '<button type="button" class="op is-primary se-btn" id="se-btn-submit" disabled>提交审核</button></div></div>'
      const head = document.querySelector('.site-head')
      if (head?.parentNode) head.parentNode.insertBefore(bar, head.nextSibling)
      else document.body.insertBefore(bar, document.body.firstChild)
      UI.bar = bar
      bar.querySelector('#se-pill-draft').onclick = () => openDrawer(null, false, 'basket')
      bar.querySelector('#se-pill-wait').onclick = () => jump('.se-wait')
      bar.querySelector('#se-pill-pass').onclick = () => jump('.se-pass')
      bar.querySelector('#se-btn-xray').onclick = function () { UI.xray = !UI.xray; this.setAttribute('aria-pressed', String(UI.xray)); document.body.classList.toggle('se-xray', UI.xray) }
      bar.querySelector('#se-btn-submit').onclick = () => { void submitBasket() }
      if (typeof ResizeObserver === 'function' && !UI.chromeRO) { UI.chromeRO = new ResizeObserver(syncChromeMetrics); if (head) UI.chromeRO.observe(head); UI.chromeRO.observe(bar) }
      if (typeof window !== 'undefined' && window.addEventListener && !UI.onWinResize) { UI.onWinResize = syncChromeMetrics; window.addEventListener('resize', UI.onWinResize) }
      syncChromeMetrics()
    }
    if (!UI.drawer) {
      const dr = mkEl('aside', 'se-drawer', null, { 'aria-label': '页内编辑工作台', 'data-se-ignore': '1' })
      dr.innerHTML = '<div class="se-resizer" title="拖拽调整宽度"></div><div class="se-drawer-head"><div class="se-drawer-tabs" role="tablist">'
        + '<button type="button" class="se-dtab" role="tab" data-dtab="edit" aria-selected="true">当前编辑</button>'
        + '<button type="button" class="se-dtab" role="tab" data-dtab="basket" aria-selected="false">草稿篮 (<span id="se-tab-cnt">0</span>)</button>'
        + '</div><button type="button" class="op se-btn se-btn-ghost se-close-btn" id="se-close-drawer" aria-label="收起工作台">×</button></div>'
        + '<div class="se-drawer-body" id="se-drawer-body"></div><div class="se-drawer-foot" id="se-drawer-foot"></div>'
      document.body.appendChild(dr)
      UI.drawer = dr
      dr.querySelectorAll('.se-dtab').forEach(btn => { btn.onclick = () => { commitActiveDraftSilent(); UI.drawerTab = btn.getAttribute('data-dtab'); renderDrawer() } })
      dr.querySelector('#se-close-drawer').onclick = closeDrawer
      dr.querySelector('.se-resizer').onmousedown = ev => {
        ev.preventDefault(); document.body.classList.add('se-resizing')
        const onMove = e => document.documentElement.style.setProperty('--se-drawer-w', Math.max(380, Math.min(740, window.innerWidth - e.clientX)) + 'px')
        const onUp = () => { document.body.classList.remove('se-resizing'); window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp) }
        window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp)
      }
    }
  }

  function updateBar () {
    if (!UI.bar || !B) return
    const nDraft = docDrafts().length
    const nWait = (B.S.pend || []).length
    const nPass = Math.max((B.S.done || []).length, document.querySelectorAll('main .se-pass').length)
    const setPill = (id, n, toggleHas) => {
      const p = UI.bar.querySelector(id)
      if (toggleHas) p.classList.toggle('has', n > 0)
      else p.hidden = !n
      p.querySelector('b').textContent = String(n)
    }
    setPill('#se-pill-draft', nDraft, true)
    setPill('#se-pill-wait', nWait, false)
    setPill('#se-pill-pass', nPass, false)
    const subBtn = UI.bar.querySelector('#se-btn-submit')
    subBtn.disabled = Boolean(UI.submitting) || nDraft === 0
    subBtn.textContent = UI.submitting ? '提交中…' : (nDraft ? `提交审核 (${nDraft})` : '提交审核')
    const cnt = UI.drawer?.querySelector('#se-tab-cnt')
    if (cnt) cnt.textContent = String(nDraft)
    syncChromeMetrics()
  }

  function openDrawer (target, focus, tab) {
    if (tab) { commitActiveDraftSilent(); UI.drawerTab = tab }
    else { UI.activeTarget = target; UI.drawerTab = 'edit' }
    UI.drawerOpen = true
    document.body.classList.add('se-drawer-open')
    renderDrawer()
    if (focus) {
      const first = UI.drawer?.querySelector('.se-wysiwyg:not([hidden]), .se-perk-in, .se-src-ta:not([hidden])')
      if (first) { first.focus(); if (first.classList.contains('se-wysiwyg')) setCollapsedCaret(first, 0, 'end') }
    }
  }

  function closeDrawer () {
    clearDrawerTasks()
    closeAcMenu()
    closeIconPicker(false)
    commitActiveDraftSilent()
    UI.drawerOpen = false
    UI.activeTarget = null
    UI.activeNode?.classList.remove('se-active')
    UI.activeNode = null
    document.body.classList.remove('se-drawer-open')
    updateBar()
  }

  function injectHelpers () {
    UI.injected.forEach(n => n?.parentNode?.removeChild(n))
    UI.injected = []; UI.reorderBtns = []
    document.querySelectorAll('.se-row-deleted, .se-blk-deleted, .se-active, .se-has-tag').forEach(n => n.classList.remove('se-row-deleted', 'se-blk-deleted', 'se-active', 'se-has-tag'))
    if (!B) return

    const blocks = findReorderBlocks(B.S.lines, B.DOC)
    if (blocks.length) {
      const sections = Array.from(document.querySelectorAll('main section.block'))
      blocks.forEach(blk => {
        const sec = sections.find(s => {
          const h2 = s.querySelector('h2.sect-label, h2')
          const name = h2 ? B.original(h2) : (s.dataset.secTitle || '')
          return name && name === B.bare(blk.sect)
        })
        if (!sec) return
        const h2 = sec.querySelector('h2.sect-label, h2')
        const grpEl = blk.group ? Array.from(sec.querySelectorAll('.r-grp')).find(g => B.original(g) === B.bare(blk.group)) : null
        const ctl = mkEl('span', 'se-sect-ctl', null, { 'data-se-ignore': '1' })
        const badge = mkEl('span', 'se-tag')
        badge.hidden = true
        const btn = mkEl('button', 'op se-btn se-sect-btn', blk.group && !grpEl ? '调整排序 · ' + shortGroupLabel(blk.group) : '调整排序 / 管理条目', { type: 'button', 'data-se-ignore': '1' })
        btn.onclick = ev => { ev.stopPropagation(); openReorderTarget(blk) }
        ctl.appendChild(badge); ctl.appendChild(btn)
        if (grpEl || h2) (grpEl || h2).appendChild(ctl)
        else sec.insertBefore(ctl, sec.firstChild)
        UI.injected.push(ctl); UI.reorderBtns.push({ blk, ctl, badge, btn })
      })
    }

    if (B.DOC.startsWith('docs/') && B.DOC !== 'docs/palette') {
      document.querySelectorAll('main table').forEach(tbl => {
        if (B.isLocked(tbl)) return
        const rows = Array.from(tbl.querySelectorAll('tbody tr')).filter(r => !r.classList.contains('lane') && !r.hasAttribute('data-se-ignore'))
        const lastTr = rows[rows.length - 1]
        if (!lastTr || !B.resolve(lastTr.firstElementChild || lastTr)) return
        const wrap = mkEl('div', 'se-tbl-foot', null, { 'data-se-ignore': '1' })
        const addBtn = mkEl('button', 'se-add-slot', '+ 在表尾新增一行', { type: 'button' })
        addBtn.onclick = () => startInsert('row', { tbl, tr: lastTr, duplicate: false })
        wrap.appendChild(addBtn)
        const host = tbl.closest('.tbl-wrap') || tbl
        host.parentNode?.insertBefore(wrap, host.nextSibling)
        UI.injected.push(wrap)
      })
    }

    if (B.KEYS && window.starsideEngine?.active && Array.isArray(window.starsideEngine.records)
        && /^keys\/(exotic-weapon|exotic-armor|exotic-weapons|exotic-armors|shopping-|legendary-)/.test(B.DOC)) {
      window.starsideEngine.records.forEach(rec => {
        if (!rec?.el || !/^\d+$/.test(String(rec.item?.key || '')) || !/^(?:r-exotic|r-farm-exo|r-farm-plain)$/.test(rec.item.kind) || rec.item.au_box) return
        const slot = mkEl('button', 'se-add-slot se-au-slot', '+ 补充作者评价', { type: 'button', 'data-se-ignore': '1' })
        slot.onclick = ev => { ev.stopPropagation(); openNewAuthorTarget(rec) }
        ;(rec.el.querySelector('.r-farm-main') || rec.el).appendChild(slot)
        UI.injected.push(slot)
      })
    }
  }

  function findServerReorderForBlock (blk, list) {
    if (!blk || !Array.isArray(list)) return null
    const wantSect = B.bare(blk.sect || '')
    const blkSet = new Set(blk.lines || [])
    return list.find(p => {
      if (!p || p.kind === 'rec' || p.op !== 'reorder') return false
      if (Number(p.blk) === blk.start) return true
      if (!p.anchor?.sect || B.bare(p.anchor.sect) !== wantSect) return false
      return !blk.group || String(p.before || '').split('\n').concat(String(p.after || '').split('\n')).some(l => l && blkSet.has(l))
    }) || null
  }

  function findServerRowOrBlock (p) {
    if (!B || !p) return null
    const isTable = String(p.before || '').trim().startsWith('|') || String(p.after || '').trim().startsWith('|')
    const blkNum = Number(p.blk)
    const exactHash = Boolean(B.S.hash && B.S.hash === B.PAGE_HASH)
    const anchorSect = p.anchor?.sect ? B.bare(p.anchor.sect) : ''

    if (isTable) {
      const metas = Array.from(document.querySelectorAll('main table tbody tr'))
        .filter(tr => !tr.classList.contains('lane') && !tr.hasAttribute('data-se-ignore'))
        .map(tr => B.domRowMeta(tr))
      const cellAt = (m, c) => (c === 0 && m.shift === 1 ? '' : (m.cells[c - m.shift] || ''))
      const beforeLine = String(p.before || '')
      const bCells = (cellSpansSafe(beforeLine) || []).map(sp => B.bare(beforeLine.slice(sp[0], sp[1])))
      const anchorRowId = Array.isArray(p.anchor?.rowId) ? p.anchor.rowId.map(B.bare).filter(Boolean) : []
      const wantGroup = anchorRowId.length >= 2 ? anchorRowId[0] : (bCells[0] || '')
      const narrow = (pool, fn) => { const h = pool.filter(fn); return h.length ? h : pool }
      const pick = cands => {
        if (!cands.length) return null
        let pool = cands
        if (pool.length > 1 && anchorSect) pool = narrow(pool, m => m.sect === anchorSect)
        if (pool.length > 1 && wantGroup) pool = narrow(pool, m => m.groupTitle === wantGroup)
        if (pool.length > 1) {
          const agree = m => bCells.filter((v, ci) => v && cellAt(m, ci) === v).length
          pool = pool.slice().sort((a, b) => (agree(b) - agree(a)) || (exactHash && a.staticBlk >= 0 && b.staticBlk >= 0 ? Math.abs(a.staticBlk - blkNum) - Math.abs(b.staticBlk - blkNum) : 0))
        }
        return { type: 'tr', node: pool[0].tr }
      }
      const ownCol = bCells.findIndex(Boolean)
      if (ownCol >= 0) {
        let cands = metas.filter(m => cellAt(m, ownCol) === bCells[ownCol])
        if (ownCol === 0 && bCells[1] && cands.length > 1) cands = narrow(cands, m => cellAt(m, 1) === bCells[1])
        if (wantGroup && cands.length) cands = narrow(cands, m => m.groupTitle === wantGroup)
        if (anchorSect && cands.length) cands = narrow(cands, m => m.sect === anchorSect)
        const hit = pick(cands)
        if (hit) return hit
      }
      if (anchorRowId.length) {
        const hit = pick(metas.filter(m => (anchorRowId.length >= 2 ? m.groupTitle === anchorRowId[0] && cellAt(m, 1) === anchorRowId[1] : m.groupTitle === anchorRowId[0] || m.cells[0] === anchorRowId[0])))
        if (hit) return hit
      }
      const hit = exactHash && metas.find(m => m.staticBlk === blkNum)
      return hit ? { type: 'tr', node: hit.tr } : null
    }

    const tgs = B.targets()
    const bareB = B.bare(p.before || '')
    if (bareB) {
      let cands = tgs.filter(n => B.original(n) === bareB)
      if (cands.length > 1 && anchorSect) { const s = cands.filter(n => B.domSectOf?.(n) === anchorSect); if (s.length) cands = s }
      if (cands.length === 1) return { type: 'blk', node: cands[0] }
    }
    const hit = exactHash && tgs.find(n => { const w = B.where(n); return w && w.blk === blkNum && w.cell === -1 })
    return hit ? { type: 'blk', node: hit } : null
  }

  function renderStructOverlay (anchor, spec) {
    const host = anchor?.node
    if (!host) return
    if (spec.op === 'delete') {
      host.classList.add(anchor.type === 'tr' ? 'se-row-deleted' : 'se-blk-deleted')
      if (spec.statusCls) host.classList.add(spec.statusCls)
      if (!spec.tagText) return
      const badgeHost = anchor.type === 'tr'
        ? (host.firstElementChild?.tagName === 'TD' ? host.firstElementChild : (host.children[1] || host.firstElementChild))
        : host
      if (!badgeHost) return
      if (anchor.type === 'tr') badgeHost.classList.add('se-has-tag')
      const tag = mkEl('span', 'se-tag ' + spec.tagCls, spec.tagText, { 'data-se-ignore': '1', 'data-se-preview': '1' })
      if (spec.onClick) tag.onclick = ev => { ev.stopPropagation(); spec.onClick() }
      badgeHost.appendChild(tag)
      return
    }
    if (!host.parentNode) return
    const suffix = spec.statusCls ? ' ' + spec.statusCls : ''
    let el
    if (anchor.type === 'tr') {
      el = mkEl('tr', 'se-row-added' + suffix, null, { 'data-se-ignore': '1', 'data-se-preview': '1' })
      const cells = spec.cells || []
      cells.forEach((val, idx) => {
        const td = document.createElement(idx === 0 ? 'th' : 'td')
        td.innerHTML = showDisplay(val) || '<span class="se-empty-hint">（未填）</span>'
        if (idx === 1 || (cells.length === 1 && idx === 0)) {
          td.classList.add('se-has-tag')
          td.appendChild(mkEl('span', 'se-tag ' + spec.tagCls, spec.tagText))
        }
        el.appendChild(td)
      })
    } else {
      el = mkEl('div', 'se-blk-added' + suffix, null, { 'data-se-ignore': '1', 'data-se-preview': '1' })
      el.innerHTML = `${showDisplay(spec.after)} <span class="se-tag ${spec.tagCls}">${escHtml(spec.tagText)}</span>`
    }
    if (spec.onClick) el.onclick = spec.onClick
    host.parentNode.insertBefore(el, host.nextSibling)
  }

  function paintDrafts () {
    if (!B) return
    document.querySelectorAll('[data-se-preview="1"]').forEach(n => n.remove())
    document.querySelectorAll('.se-has-tag').forEach(n => n.classList.remove('se-has-tag'))
    document.querySelectorAll('.se-row-deleted, .se-blk-deleted, .se-draft').forEach(n => {
      if (n.classList.contains('se-draft') && !n.classList.contains('se-wait') && !n.classList.contains('se-pass')) {
        if (B.ORIG.has(n)) { n.innerHTML = B.ORIG.get(n); B.ORIG.delete(n) }
        n.classList.remove('se-hit')
      }
      if ((n.classList.contains('se-row-deleted') || n.classList.contains('se-blk-deleted')) && !n.classList.contains('se-hit')) {
        n.classList.remove('se-wait', 'se-pass')
      }
      n.classList.remove('se-row-deleted', 'se-blk-deleted', 'se-draft')
    })

    for (const p of (B.S.pend || []).concat(B.S.done || [])) {
      if (!p || p.kind === 'rec' || (p.op !== 'insert_after' && p.op !== 'delete')) continue
      const anchor = findServerRowOrBlock(p)
      if (!anchor) continue
      const isPass = p.ok === 1
      const who = (p.by || '?') + (isPass ? ' · 待上线' : ' · 待审')
      const line = String(p.after || '')
      const spans = anchor.type === 'tr' && p.op === 'insert_after' ? cellSpansSafe(line) : null
      renderStructOverlay(anchor, {
        op: p.op, statusCls: isPass ? 'se-pass' : 'se-wait', tagCls: isPass ? 'se-tag-pass' : 'se-tag-wait',
        tagText: p.op === 'delete' ? who + '删除' : (anchor.type === 'tr' ? who + '新增行' : who + '新增'),
        cells: spans?.length ? spans.map(sp => line.slice(sp[0], sp[1])) : [line],
        after: p.after, onClick: () => openServerStructuralTarget(p)
      })
    }

    UI.reorderBtns.forEach(entry => {
      const pendRo = findServerReorderForBlock(entry.blk, B.S.pend)
      const doneRo = !pendRo && findServerReorderForBlock(entry.blk, B.S.done)
      const spec = pendRo ? ['se-tag se-tag-wait se-wait', '待审'] : doneRo ? ['se-tag se-tag-pass se-pass', '待上线']
        : UI.drafts[`${B.DOC}::reorder:${entry.blk.start}`] ? ['se-tag se-tag-draft', '草稿'] : null
      entry.badge.className = spec ? spec[0] : 'se-tag'
      entry.badge.hidden = !spec
      entry.badge.textContent = spec ? spec[1] : ''
    })

    const drafts = docDrafts()
    const byDocPos = {}
    const byRecPath = {}
    drafts.forEach(d => { if (d.kind === 'rec') byRecPath[`${d.rec}\0${d.path}`] = d; else if (d.op === 'replace') byDocPos[`${d.blk}:${d.cell}`] = d })

    const stampDraft = (node, after, before, label) => {
      if (!B.ORIG.has(node)) B.ORIG.set(node, node.innerHTML)
      node.classList.add('se-hit', 'se-draft')
      const isUl = node.tagName === 'UL'
      node.innerHTML = isUl
        ? String(after || '')
          .split(/\\\\|[、，,\r\n]+/)
          .map(s => s.trim())
          .filter(Boolean)
          .map(s => `<li>${showDisplay(s)}</li>`)
          .join('')
        : (showDisplay(after) || '<span class="na">（空）</span>')
      const was = mkEl(isUl ? 'li' : 'span', 'se-was')
      if (before != null) {
        const old = mkEl('s')
        old.innerHTML = showDisplay(before)
        was.appendChild(old)
      }
      was.appendChild(mkEl('span', 'se-by se-by-draft', label || '本地草稿'))
      node.appendChild(was)
    }

    const tgs = B.targets()
    tgs.forEach(node => {
      const res = B.resolve(node)
      const d = res && byDocPos[`${res.blk}:${res.cell}`]
      if (d) stampDraft(node, d.after, d.before)
    })

    if (B.S.map) {
      B.ORIGIN.forEach((ids, node) => {
        const matched = ids
          .map(i => { const e = B.S.map.e[i]; return [i, byRecPath[`${e[0]}\0${e[1]}`]] })
          .filter(x => x[1])
        if (!matched.length) return
        if (ids.length === 1) { stampDraft(node, matched[0][1].after, null); return }
        if (!B.ORIG.has(node)) B.ORIG.set(node, node.innerHTML)
        node.classList.add('se-hit', 'se-draft')
        matched.forEach(([i, d]) => {
          const add = mkEl('span', 'se-was se-add', null, { 'data-se-preview': '1' })
          add.innerHTML = showDisplay(d.after) || '<span class="na">（空）</span>'
          add.appendChild(mkEl('span', 'se-by se-by-draft', B.S.map.e[i][3] + ' · 本地草稿'))
          node.appendChild(add)
        })
      })
    }

    const tbodyRows = Array.from(document.querySelectorAll('main table tbody tr')).filter(tr => !tr.hasAttribute('data-se-ignore'))
    drafts.forEach(d => {
      if (d.op === 'delete') {
        tgs.forEach(node => {
          if (B.resolve(node)?.blk !== d.blk) return
          const host = node.closest('tr') || node
          renderStructOverlay({ type: host.tagName === 'TR' ? 'tr' : 'blk', node: host }, { op: 'delete' })
        })
      } else if (d.op === 'insert_after' && d.meta?.isTable) {
        const anchorTr = tbodyRows.find(tr => tr.firstElementChild && B.resolve(tr.firstElementChild)?.blk === d.blk)
        if (anchorTr) renderStructOverlay({ type: 'tr', node: anchorTr }, { op: 'insert_after', tagCls: 'se-tag-add', tagText: '本地新增行', cells: d.meta.cells || [], onClick: () => openInsertDraft(d) })
      } else if (d.op === 'insert_after') {
        const anchorNode = tgs.find(n => { const r = B.resolve(n); return r && r.blk === d.blk && r.cell === -1 })
        if (anchorNode) renderStructOverlay({ type: 'blk', node: anchorNode }, { op: 'insert_after', tagCls: 'se-tag-add', tagText: '本地新增块', after: d.after, onClick: () => openInsertDraft(d) })
      }
    })
    updateBar()
  }

  const setActiveNode = node => { UI.activeNode?.classList.remove('se-active'); UI.activeNode = node || null; UI.activeNode?.classList.add('se-active') }
  const pushProposalAlert = (alerts, mine, other, approved, prefix, rec) => {
    if (mine) alerts.push({ cls: 'wait', text: prefix + (rec ? '你已有待审提案；修改将覆盖你的待审，或点击下方撤回。' : '你此前已提交待审修改；继续修改将覆盖你的待审，或可一键撤回。'), withdrawId: mine._id })
    else if (other) alerts.push({ cls: 'wait', text: `${prefix}${other.by || '他人'} 已有待审提案：`, otherAfter: other.after })
    else if (approved) alerts.push({ cls: 'pass', text: prefix + (rec ? '此记录已有已通过修改（待上线），当前展示最新已审内容，可直接继续编辑。' : `此格已由 ${approved.by || '?'} 修改通过（待上线）。当前可直接基于已审新版二次编辑。`) })
  }

  function openServerStructuralTarget (p) {
    if (!B || !p) return
    commitActiveDraftSilent(); setActiveNode(null)
    const isWait = p.ok === 0
    openDrawer({
      key: 'srv::' + (p._id || `${p.op}:${p.blk}`), kind: 'server-struct', proposal: p,
      title: `${B.titleOf()} · ${p.op === 'insert_after' ? '新增内容' : p.op === 'delete' ? '删除内容' : '调整排序'}${isWait ? '（待审）' : '（待上线）'}`,
      sub: `${p.by || '?'} 提交 · 第 ${Number(p.blk) + 1} 行`, isMine: Boolean(isWait && B.S.me && p.uid === B.S.me.uid), isWait
    }, false)
  }

  function openNode (node) {
    if (!B || !node) return
    commitActiveDraftSilent()
    if (B.ORIGIN.has(node)) {
      setActiveNode(node)
      const ids = B.ORIGIN.get(node) || []
      if (!ids.length || !B.S.map) return
      const fields = ids.map(i => {
        const e = B.S.map.e[i]
        const before = B.recNow(i)
        const dk = `rec::${e[0]}::${e[1]}`
        const mine = B.S.pend.find(p => p.kind === 'rec' && p.rec === e[0] && p.path === e[1] && p.uid === B.S.me.uid)
        const isPerk = PERK_PATH_RE.test(e[1])
        return {
          draftKey: dk, kind: 'rec', rec: e[0], path: e[1], label: e[3], inCell: !B.PROSE_REC.test(e[1]),
          isPerk, isMw: e[1] === 'masterwork', before, value: UI.drafts[dk] ? UI.drafts[dk].after : (mine ? mine.after : before),
          mode: isPerk ? 'perk' : 'rich', mine: mine || null,
          other: B.S.pend.find(p => p.kind === 'rec' && p.rec === e[0] && p.path === e[1] && p.uid !== B.S.me.uid) || null,
          approved: Boolean(B.S.recNow[e[0]] && before !== e[2])
        }
      })
      const alerts = []
      fields.forEach(f => pushProposalAlert(alerts, f.mine, f.other, f.approved, fields.length > 1 ? `【${f.label}】` : '', true))
      const f0 = fields[0]
      openDrawer({
        key: f0.draftKey, kind: 'rec', title: fields.length > 1 ? `${f0.label.split(' · ')[0]}（${fields.length} 个字段）` : f0.label,
        sub: `${B.titleOf()} · 共享条目字段`, subTitle: `${f0.rec} → ${f0.path}`, alerts, fields
      }, true)
      return
    }
    const hostRow = node.closest?.('tr') || node
    const matchDel = list => (list || []).find(p => p && p.kind !== 'rec' && p.op === 'delete' && findServerRowOrBlock(p)?.node === hostRow) || null
    const delPend = matchDel(B.S.pend)
    const delDone = !delPend ? matchDel(B.S.done) : null
    const res = B.resolve(node)
    if (!res) {
      if (delPend || delDone) openServerStructuralTarget(delPend || delDone)
      else toast('这一处的原文已变更或无法唯一定位，请刷新页面后重试')
      return
    }
    setActiveNode(node)
    const inTable = B.inTableOf(res)
    const draftKey = `${B.DOC}::blk:${res.blk}:cell:${res.cell}`
    const props = B.proposals(node)
    const mine = props.find(p => p.ok === 0 && p.uid === B.S.me.uid)
    const alerts = []
    pushProposalAlert(alerts, mine, props.find(p => p.ok === 0 && p.uid !== B.S.me.uid), props.find(p => p.ok === 1 && B.bare(p.before) !== B.bare(p.after)), '', false)
    if (delPend) {
      const delMine = Boolean(B.S.me && delPend.uid === B.S.me.uid)
      alerts.push({ cls: 'wait', text: delMine ? '你已提交删除此行/块（待审）。' : `${delPend.by || '他人'} 已提交删除此行/块（待审）。`, withdrawId: delMine ? delPend._id : '' })
    } else if (delDone) alerts.push({ cls: 'pass', text: `此行/块已由 ${delDone.by || '?'} 审核通过删除（待上线）。` })

    const tr = node.closest?.('tr')
    const tbl = tr?.closest('table')
    const canStruct = B.DOC.startsWith('docs/') && B.DOC !== 'docs/palette'
    const isDocRow = Boolean(canStruct && tr?.parentElement?.tagName === 'TBODY' && !tr.classList.contains('lane') && tbl)
    const isDocProse = Boolean(canStruct && !inTable && /^(P|LI|DT|DD)$/.test(node.tagName))
    const tierCols = tbl ? tierColsOf(tbl) : {}
    const head = Boolean(node.closest?.('thead'))
    const raidLabels = { 'rg-boss-name': '首领名称', 'rg-hp': '生命值', 'rg-boss-note': '首领注解', 'rg-enc-name': '关卡', 'rg-cell-wpns': '武器掉落', 'rg-cell-arms': '护甲部位' }
    let colLabel = '正文'
    let fallbackCellLabel = false
    if (tbl && inTable) colLabel = tableHeadersOf(tbl)[res.cell] || colLabel
    else if (inTable) {
      const rk = node.classList && Object.keys(raidLabels).find(k => node.classList.contains(k))
      const raidLbl = rk ? raidLabels[rk] : (node.tagName === 'DD' ? node.parentElement?.querySelector?.('dt')?.textContent.trim() : '')
      if (raidLbl) colLabel = raidLbl
      else { colLabel = `第 ${res.cell + 1} 格`; fallbackCellLabel = true }
    }
    const rowTitle = res.anchor?.rowId?.length ? res.anchor.rowId.map(B.bare).filter(Boolean).join(' · ') : B.titleOf()
    openDrawer({
      key: draftKey, kind: 'doc', op: 'replace', blk: res.blk, end: res.end, cell: res.cell, anchor: res.anchor,
      title: `${rowTitle} · ${colLabel}`,
      sub: `${B.titleOf()} · 第 ${res.blk + 1} 行${res.cell >= 0 && !fallbackCellLabel ? ` · 第 ${res.cell + 1} 格` : ''}`, alerts,
      struct: isDocRow ? { type: 'table-row', table: tbl, tr, blk: res.blk, groupFirst: isGroupFirstRow(B.S.lines, res.blk, tr) }
        : (isDocProse ? { type: 'prose-blk', node, blk: res.blk, end: res.end, tag: node.tagName } : null),
      fields: [{
        draftKey, kind: 'doc', label: colLabel, inCell: inTable, numericOnly: Boolean(inTable && tierCols[res.cell]),
        g6: B.DOC.startsWith('docs/') && (B.terms().g6 || []).includes(B.DOC.slice(5)) && !head && res.cell !== 0,
        head, blk: res.blk, cell: res.cell, anchor: res.anchor,
        before: res.before, value: UI.drafts[draftKey] ? UI.drafts[draftKey].after : (mine ? mine.after : res.before), mode: 'rich'
      }]
    }, true)
  }

  function openNewAuthorTarget (rec) {
    commitActiveDraftSilent(); setActiveNode(rec.el)
    const ref = String(rec.item.key).includes(':') ? rec.item.key : 'item:' + rec.item.key
    const recId = 'reviews/lgpig/' + ref
    const name = rec.name || rec.item.key
    const fields = [
      ['tier', `${name} · 小棒猪评级`],
      [resolveLgpigExplainPath(B.DOC, B.S.map), `${name} · 小棒猪简评`],
      ['notes', `${name} · 补充备注`]
    ].map(([path, label]) => {
      const dk = `rec::${recId}::${path}`
      const before = B.recNowByKey(recId, path, '')
      return { draftKey: dk, kind: 'rec', rec: recId, path, label, inCell: true, isPerk: false, before, value: UI.drafts[dk] ? UI.drafts[dk].after : before, mode: 'rich' }
    })
    openDrawer({
      key: fields[0].draftKey, kind: 'rec', title: `${name} · 补充作者评价`, sub: '尚未录入作者评价，填写后将随改动一并提交审核',
      subTitle: recId, alert: { cls: 'pass', text: '填写任意一项后将自动加入草稿篮，审核通过后立即生效。' }, fields
    }, true)
  }

  let insertSerial = 0
  function startInsert (kind, cfg) {
    commitActiveDraftSilent()
    let draft
    if (kind === 'row') {
      const res = cfg.tr.firstElementChild && B.resolve(cfg.tr.firstElementChild)
      if (!res) { toast('无法定位锚点行，请刷新后重试'); return }
      const rowLine = B.S.lines[res.blk] || ''
      const spans = B.cellSpans(rowLine)
      if (!spans?.length) { toast('无法读取该行格数'); return }
      const headers = tableHeadersOf(cfg.tbl)
      while (headers.length < spans.length) headers.push(`第 ${headers.length + 1} 列`)
      const cells = cfg.duplicate ? spans.map(sp => rowLine.slice(sp[0], sp[1])) : spans.map(() => '')
      draft = {
        doc: B.DOC, kind: 'doc', op: 'insert_after', blk: res.blk, cell: -1,
        before: rowLine, after: '| ' + cells.join(' | ') + ' |', anchor: B.anchorFromLines(res.blk, 0),
        label: `${B.titleOf()} · 在第 ${res.blk + 1} 行后${cfg.duplicate ? '复制插入行' : '插入新行'}`,
        meta: { isTable: true, headers, cells, tierCols: tierColsOf(cfg.tbl) }
      }
    } else {
      const isChangelog = B.DOC === 'docs/changelog'
      const isList = cfg.tag === 'LI' || isChangelog
      draft = {
        doc: B.DOC, kind: 'doc', op: 'insert_after', blk: cfg.blk, cell: -1,
        before: B.S.lines.slice(cfg.blk, cfg.end + 1).join('\n'), after: isChangelog ? '- {act|新增}' : (isList ? '- ' : ''),
        anchor: B.anchorFromLines(cfg.blk, -1), label: `${B.titleOf()} · 在第 ${cfg.blk + 1} 行后新增${isList ? '条目' : '段落'}`,
        meta: { isTable: false, isChangelog, isList }
      }
    }
    draft.key = `${draft.doc}::ins:${draft.blk}:${Date.now()}:${++insertSerial}`
    UI.drafts[draft.key] = draft; saveAllDrafts(); paintDrafts(); openInsertDraft(draft)
  }

  function openInsertDraft (draft) {
    const isTbl = Boolean(draft.meta?.isTable)
    const { headers = [], cells = [], tierCols = {}, isChangelog = false } = draft.meta || {}
    openDrawer({
      key: draft.key, kind: isTbl ? 'row-add' : 'blk-add', op: 'insert_after', draft,
      focusedColIdx: 0, isChangelog: Boolean(isChangelog), title: draft.label,
      sub: isTbl ? `逐列填写，共 ${headers.length} 列；聚焦到某一列时展开工具栏` : '填写完成后自动暂存进草稿篮',
      fields: isTbl
        ? headers.map((h, i) => ({ draftKey: draft.key, colIdx: i, kind: 'row-add', label: h, inCell: true, numericOnly: Boolean(tierCols[i]), before: '', value: cells[i] || '', mode: 'rich' }))
        : [{ draftKey: draft.key, kind: 'blk-add', label: isChangelog ? '更新日志条目（类型自动同步）' : '新增正文内容', inCell: false, before: '', value: draft.after || '', mode: 'rich' }]
    }, true)
  }

  function loadWeaponsIndex () {
    if (UI.weaponsCache) return Promise.resolve(UI.weaponsCache)
    if (UI.weaponsLoading) return UI.weaponsLoading
    const url = (B?.HERE || '') + 'weapons/index.json.gz'
    return (UI.weaponsLoading = window.starsideShared.loadGzJson(url).then(res => {
      UI.weaponsCache = res?.data?.w ? res.data : res
      prepareGearIndex(UI.weaponsCache)
      UI.weaponsLoading = null
      return UI.weaponsCache
    }, err => { UI.weaponsLoading = null; throw err }))
  }

  const splitReorderVal = (raw, isCards) => (isCards ? String(raw || '').trim().replace(/^卡片：/, '').split('、') : String(raw || '').trim().split('\n')).filter(Boolean)

  function openReorderTarget (blk) {
    commitActiveDraftSilent(); setActiveNode(null)
    const key = `${B.DOC}::reorder:${blk.start}`
    const origText = blk.lines.join('\n')
    const isCards = blk.kind === 'cards'
    const grpShort = shortGroupLabel(blk.group)
    openDrawer({
      key, kind: 'reorder', op: 'reorder', blk: blk.start, blockRef: blk, sect: blk.sect, group: blk.group || '', rKind: blk.kind, origText,
      origItems: splitReorderVal(isCards ? blk.lines[0] : origText, isCards),
      items: splitReorderVal(UI.drafts[key] ? UI.drafts[key].after : (isCards ? blk.lines[0] : origText), isCards),
      addedWeapons: [], activeAddedHash: '', showAllRarity: false, previewPend: false,
      title: `${blk.sect || B.titleOf()}${grpShort ? ' · ' + grpShort : ''} · 调整排序与管理条目`,
      sub: isCards ? '拖拽或使用上下箭头调整卡片顺序，底部可添加站内卡片' : '拖拽调整名次、移出条目，或从武器库加入新武器'
    }, false)
    if (isCards && !pagesList().length) void ensurePagesList().then(() => { if (UI.activeTarget?.key === key) renderDrawer() })
    if (blk.kind === 'keys' && /^keys\/(legendary-|shopping-|exotic-weapon)/.test(B.DOC) && !UI.weaponsCache) {
      void loadWeaponsIndex().then(() => {
        const lbl = UI.activeTarget?.key === key && UI.drawer?.querySelector('#se-wpn-lbl')
        if (lbl && UI.weaponsCache?.w) lbl.textContent = `+ 从武器库加入武器（共 ${UI.weaponsCache.w.length} 把已入库）`
      }, () => {})
    }
  }

  function stageReorderDraft (T) {
    const nextText = T.rKind === 'cards' ? '卡片：' + T.items.join('、') : T.items.join('\n')
    const grpShort = shortGroupLabel(T.group)
    if (nextText === T.origText || !T.items.length) delete UI.drafts[T.key]
    else UI.drafts[T.key] = {
      key: T.key, doc: B.DOC, kind: 'doc', op: 'reorder', blk: T.blk, cell: -1,
      before: T.origText, after: nextText, anchor: T.sect ? { sect: T.sect } : null,
      label: `${T.sect || B.titleOf()}${grpShort ? ' · ' + grpShort : ''} · 榜单排序与条目管理`
    }
    saveAllDrafts(); paintDrafts(); updateBar()
  }

  function attachReorderDrag (list, scrollBox, onDrop) {
    let drag = null
    const onInvalidate = () => { if (drag?.active) { drag.rectsDirty = true; scheduleFrame() } }
    const onCancel = ev => { if (drag && (ev?.pointerId == null || ev.pointerId === drag.pointerId)) cancelDrag() }
    const onKey = ev => { if (ev.key === 'Escape' && drag) { ev.preventDefault(); ev.stopPropagation(); cancelDrag() } }
    const winOn = on => {
      const m = on ? 'addEventListener' : 'removeEventListener'
      if (typeof window !== 'undefined') {
        for (const [t, fn, opt] of [['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onCancel], ['keydown', onKey, true], ['blur', onCancel], ['resize', onInvalidate, { passive: true }]]) window[m]?.(t, fn, opt)
      }
      scrollBox[m]?.('scroll', onInvalidate, { passive: true })
      list[m]?.('lostpointercapture', onCancel)
    }
    const cancelDrag = () => {
      if (!drag) return
      const st = drag
      drag = null
      if (UI.cancelRoDrag === cancelDrag) UI.cancelRoDrag = null
      if (st.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(st.raf)
      winOn(false)
      if (st.captured) { try { list.releasePointerCapture?.(st.pointerId) } catch {} }
      st.li.classList.remove('is-dragging')
      document.body.classList.remove('se-ro-dragging')
      st.ghost?.remove(); st.caret?.remove()
    }
    const computeGap = (st, y) => {
      if (st.rectsDirty || !st.rows?.length) {
        st.listRect = list.getBoundingClientRect()
        st.scrollRect = scrollBox.getBoundingClientRect()
        st.rows = Array.from(list.children, el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2 } })
        st.rectsDirty = false
      }
      const idx = st.rows.findIndex(r => y < r.mid)
      return idx < 0 ? st.rows.length : idx
    }
    const paintDrag = () => {
      const st = drag
      if (!st) return
      st.raf = 0
      if (!st.active) return
      const gap = computeGap(st, st.curY)
      st.ghost.style.transform = `translate3d(${Math.round(st.ghostLeft)}px,${Math.round(st.curY - st.grabY)}px,0)`
      const noOp = gap === st.fromIdx || gap === st.fromIdx + 1
      st.caret.hidden = noOp
      if (!noOp && st.rows.length) {
        const rawY = gap === 0 ? st.rows[0].top - 3 : gap >= st.rows.length ? st.rows[st.rows.length - 1].bottom + 2 : (st.rows[gap - 1].bottom + st.rows[gap].top) / 2
        const cy = Math.max(st.scrollRect.top, Math.min(st.scrollRect.bottom, rawY))
        st.caret.style.width = Math.round(st.listRect.width) + 'px'
        st.caret.style.transform = `translate3d(${Math.round(st.listRect.left)}px,${Math.round(cy)}px,0)`
      }
      const up = st.scrollRect.top + 48 - st.curY
      const dn = st.curY - (st.scrollRect.bottom - 48)
      const speed = up > 0 && scrollBox.scrollTop > 0 ? -Math.max(2, Math.min(18, Math.ceil((up / 48) * 14)))
        : dn > 0 && scrollBox.scrollTop + scrollBox.clientHeight < scrollBox.scrollHeight ? Math.max(2, Math.min(18, Math.ceil((dn / 48) * 14))) : 0
      if (speed) { scrollBox.scrollTop += speed; st.rectsDirty = true; scheduleFrame() }
    }
    const scheduleFrame = () => {
      if (!drag || drag.raf) return
      if (typeof requestAnimationFrame === 'function') drag.raf = requestAnimationFrame(paintDrag)
      else paintDrag()
    }
    const onMove = ev => {
      if (!drag || ev.pointerId !== drag.pointerId) return
      drag.curY = ev.clientY
      if (!drag.active) {
        if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < 4) return
        drag.active = true
        window.getSelection?.()?.removeAllRanges?.()
        const liRect = drag.li.getBoundingClientRect()
        drag.grabY = drag.startY - liRect.top; drag.ghostLeft = liRect.left
        drag.li.classList.add('is-dragging'); document.body.classList.add('se-ro-dragging')
        const ghost = mkEl('div', 'se-ro-ghost', null, { 'data-se-ignore': '1', 'aria-hidden': 'true' })
        ghost.style.width = Math.round(liRect.width) + 'px'
        ;['.se-ro-drag', '.se-ro-num', '.se-ro-name'].forEach(sel => { const part = drag.li.querySelector(sel); if (part) ghost.appendChild(part.cloneNode(true)) })
        document.body.appendChild(ghost); drag.ghost = ghost
        const caret = mkEl('div', 'se-ro-caret', null, { 'data-se-ignore': '1', 'aria-hidden': 'true' })
        caret.hidden = true; document.body.appendChild(caret); drag.caret = caret
        try { list.setPointerCapture?.(drag.pointerId); drag.captured = true } catch {}
        drag.rectsDirty = true
      }
      scheduleFrame()
    }
    const onUp = ev => {
      if (!drag || ev.pointerId !== drag.pointerId) return
      const st = drag
      const gap = st.active ? computeGap(st, ev.clientY) : -1
      const committed = st.active && gap >= 0 && gap !== st.fromIdx && gap !== st.fromIdx + 1
      cancelDrag()
      if (committed) onDrop(st.li, st.fromIdx, gap)
    }
    list.onpointerdown = ev => {
      if (ev.button !== 0 || ev.isPrimary === false || ev.target?.closest?.('button, input, a, select, textarea')) return
      const li = ev.target?.closest?.('.se-ro-item')
      if (!li || li.parentNode !== list || list.children.length <= 1) return
      if (drag) cancelDrag()
      const fromIdx = Array.prototype.indexOf.call(list.children, li)
      if (fromIdx < 0) return
      drag = { pointerId: ev.pointerId, li, fromIdx, startX: ev.clientX, startY: ev.clientY, curY: ev.clientY, rectsDirty: true }
      UI.cancelRoDrag = cancelDrag
      winOn(true)
    }
  }

  function renderReorderView (body, foot, T) {
    const isCards = T.rKind === 'cards'
    const cardMap = isCards ? getCardTitleMap() : {}
    const pendRo = findServerReorderForBlock(T.blockRef, B.S.pend)
    const doneRo = !pendRo ? findServerReorderForBlock(T.blockRef, B.S.done) : null
    const pendMine = Boolean(pendRo && B.S.me && pendRo.uid === B.S.me.uid)
    const nwDefs = [
      ['tier', '小棒猪评级', '如：清怪 T1', false],
      ['perk1', '推荐第 3 栏', '如：医治、混沌重塑', true],
      ['perk2', '推荐第 4 栏', '如：燃烧野心、狂暴', true],
      [resolveLgpigExplainPath(B.DOC, B.S.map), '小棒猪简评', '一句话说明获取理由与适用场景', false]
    ]
    const prefetchRec = aw => {
      const recId = 'reviews/lgpig/item:' + aw.hash
      aw.loading = true; aw.error = ''
      const redraw = () => { if (UI.activeTarget === T && T.activeAddedHash === aw.hash) renderDrawer() }
      B.call('pend', { doc: B.DOC, recs: { [recId]: '' } }).then(r => {
        const entry = r?.recs?.[recId]
        B.S.recNow[recId] = { flat: entry?.json ? JSON.parse(entry.json) : {}, by: entry?.by || '' }
        aw.loading = false
        redraw()
      }).catch(e => {
        aw.loading = false
        aw.error = '读取该武器当前站内字段失败：' + sayErr(e)
        redraw()
      })
    }

    let html = `<div class="se-ctx"><div class="se-ctx-title">${escHtml(T.title)}</div><div class="se-ctx-sub">${escHtml(T.sub)}</div>`
    if (pendRo) {
      html += `<div class="se-ctx-alert"><div>${escHtml((pendMine ? '你' : (pendRo.by || '他人')) + '已提交本分节的排序调整（待审）。')}</div>`
        + `<div class="se-ctx-act-row"><button type="button" class="se-mini" id="se-ro-toggle-pend">${T.previewPend ? '返回编辑列表' : '查看待审新序'}</button>`
        + (pendMine ? '<button type="button" class="op se-btn" id="se-ro-withdraw">撤回我的待审</button><button type="button" class="op se-btn" id="se-ro-withdraw-keep">撤回并留回草稿</button>' : '')
        + '</div></div>'
    } else if (doneRo) {
      html += `<div class="se-ctx-alert pass"><div>${escHtml(`本分节排序调整已由 ${doneRo.by || '?'} 审核通过（待上线）。`)}</div></div>`
    }
    html += '</div>'

    if (T.rKind === 'keys' && /^keys\/(legendary-|shopping-|exotic-weapon)/.test(B.DOC) && !T.previewPend) {
      const wCount = Array.isArray(UI.weaponsCache?.w) ? UI.weaponsCache.w.length : 0
      html += `<div class="se-add-wpn-box"><div class="se-add-wpn-head"><label class="se-field-label" id="se-wpn-lbl" for="se-wpn-q">+ 从武器库加入武器${wCount ? `（共 ${wCount} 把已入库）` : ''}</label>`
        + `<label class="se-chk"><input type="checkbox" id="se-wpn-all-rar"${T.showAllRarity ? ' checked' : ''}> 显示全部稀有度</label></div>`
        + '<input type="search" id="se-wpn-q" class="se-input" placeholder="搜索武器名称或编号"><div class="se-wpn-hits" id="se-wpn-hits" hidden></div></div>'
    }

    const addedList = Array.isArray(T.addedWeapons) ? T.addedWeapons : (T.addedWeapons = [])
    const activeAw = addedList.find(x => x.hash === T.activeAddedHash) || addedList[addedList.length - 1] || null
    if (activeAw && T.activeAddedHash !== activeAw.hash) T.activeAddedHash = activeAw.hash

    if (activeAw && !T.previewPend) {
      const aw = activeAw
      const recId = 'reviews/lgpig/item:' + aw.hash
      const nwTabs = addedList.length > 1
        ? '<div class="se-ctx-act-row" role="group" aria-label="切换新增武器补录">'
          + addedList.map(w => `<button type="button" class="se-mode-btn" data-nw-pick="${escHtml(w.hash)}" aria-pressed="${w.hash === aw.hash}">${escHtml(w.name)}</button>`).join('')
          + '</div>'
        : ''
      html += `<div class="se-new-wpn-card"><div class="se-ctx-title">已加入「${escHtml(aw.name)}」· 可选补录站内评价</div>${nwTabs}`
        + (aw.loading ? '<div class="se-ctx-sub">正在读取该武器当前站内字段…</div>'
          : aw.error ? `<div class="se-basket-err">${escHtml(aw.error)}</div><button type="button" class="se-mini" id="se-nw-retry">重试读取</button>` : '')
        + '<div class="se-new-wpn-grid">' + nwDefs.map(([p, lbl, ph, isPerk], di) => {
          const beforeVal = B.recNowByKey(recId, p, '')
          const rawVal = UI.drafts[`rec::${recId}::${p}`] ? UI.drafts[`rec::${recId}::${p}`].after : beforeVal
          return `<div class="se-nw-row"><div class="se-nw-lbl"><label for="se-nw-${di}">${escHtml(lbl)}</label>`
            + (beforeVal && !aw.loading && !aw.error ? '<span class="se-nw-hint">已有数据，未改则保留原值</span>' : '')
            + `</div><input type="text" id="se-nw-${di}" class="se-input" data-nw-idx="${di}" data-nw-path="${escHtml(p)}" placeholder="${escHtml(ph)}" value="${escHtml(isPerk ? formatPerkForSimpleInput(rawVal) : rawVal)}"${aw.loading || aw.error ? ' disabled' : ''}></div>`
        }).join('') + '</div></div>'
    }

    const displayItems = T.previewPend && pendRo ? splitReorderVal(pendRo.after, isCards) : T.items
    if (T.previewPend && pendRo) html += '<div class="se-ctx-sub se-ro-pend-note">以下为待审提案的新顺序预览（只读）：</div>'

    const restoreBtnsHtml = removed => removed.map(rc => `<button type="button" class="se-mini se-mini-add" data-add-card="${escHtml(rc.slug)}">+ 恢复：${escHtml(rc.title)}</button>`).join('')
    html += `<ul class="se-ro-list${T.previewPend ? ' is-readonly' : ''}" id="se-ro-list">` + displayItems.map((line, idx) => {
      const parts = line.split('  ')
      const name = isCards ? (cardMap[line] || line) : (parts.length > 1 ? parts.slice(1).join('  ') : line)
      const isNew = !T.origItems.includes(line)
      const nwAttr = !isCards && isNew && !T.previewPend ? ` data-nw-hash="${escHtml(parts[0].replace(/^item:/, ''))}" data-nw-name="${escHtml(name)}"` : ''
      const ops = T.previewPend ? '' : '<span class="se-ro-ops">'
        + [['top', '置顶', '顶', idx === 0], ['up', '上移', '↑', idx === 0], ['down', '下移', '↓', idx === displayItems.length - 1], ['del', '移出本清单', '移出', displayItems.length <= 1]]
          .map(([a, t, l, dis]) => `<button type="button" class="se-mini" data-ro-act="${a}" title="${t}"${dis ? ' disabled' : ''}>${l}</button>`).join('') + '</span>'
      return `<li class="se-ro-item${isNew ? ' is-new' : ''}"${nwAttr}>`
        + `<span class="se-ro-drag" aria-hidden="true">${GRIP_SVG}</span><span class="se-ro-num">#${idx + 1}</span>`
        + `<span class="se-ro-name" title="${escHtml(line)}">${escHtml(name)}${isNew ? ' <span class="se-tag se-tag-add">新增</span>' : ''}</span>${ops}</li>`
    }).join('') + '</ul>'

    if (isCards && !T.previewPend) {
      const cands = cardCandidates(T.origItems, T.items, pagesList(), cardMap)
      html += '<div class="se-add-card-box"><label class="se-field-label" for="se-card-q">+ 添加卡片</label>'
        + (cands.removed.length ? '<div class="se-card-restore">' + restoreBtnsHtml(cands.removed) + '</div>' : '')
        + '<input type="search" id="se-card-q" class="se-input" placeholder="搜索站内资料页添加卡片…"><div class="se-wpn-hits" id="se-card-hits" hidden></div></div>'
    }
    body.innerHTML = html

    const tPend = body.querySelector('#se-ro-toggle-pend')
    if (tPend) tPend.onclick = () => { T.previewPend = !T.previewPend; renderDrawer() }
    const roBtns = ['#se-ro-withdraw', '#se-ro-withdraw-keep'].map(s => body.querySelector(s))
    roBtns.forEach((btn, idx) => {
      if (btn) btn.onclick = () => {
        const afterKeep = pendRo?.after
        return withdrawProposal(pendRo?._id, roBtns, () => {
          T.previewPend = false
          if (idx === 1 && afterKeep) { T.items = splitReorderVal(afterKeep, isCards); stageReorderDraft(T) }
          renderDrawer(); toast(idx === 1 ? '已撤回待审并保留至草稿篮' : '已撤回你的待审排序')
        })
      }
    })

    const renderAcHits = (box, hits, emptyMsg, rowHtml, attr, onPick) => {
      box.hidden = false
      if (!hits.length) { box.textContent = emptyMsg; return }
      box.innerHTML = hits.map(rowHtml).join('')
      bindClick(box, `[${attr}]`, onPick)
    }

    let syncCardRestore = null
    if (isCards && !T.previewPend) {
      const addCard = slug => {
        if (!slug || T.items.includes(slug)) { toast('该卡片已在本组中'); return }
        T.items.push(slug); stageReorderDraft(T); renderDrawer(); toast(`已添加卡片「${cardMap[slug] || slug}」`)
      }
      const cardBox = body.querySelector('.se-add-card-box')
      if (cardBox) cardBox.onclick = ev => { const btn = ev.target?.closest?.('[data-add-card]'); if (btn) addCard(btn.getAttribute('data-add-card')) }
      const [cq, ch] = ['#se-card-q', '#se-card-hits'].map(s => body.querySelector(s))
      const runCards = cq && ch ? () => {
        const pagesArr = pagesList()
        if (!pagesArr.length) { ch.hidden = false; ch.textContent = '正在载入站内页面清单…'; void ensurePagesList().then(runCards); return }
        const q = cq.value.trim().toLowerCase()
        const cands2 = cardCandidates(T.origItems, T.items, pagesArr, getCardTitleMap())
        const hits = cands2.removed.map(r => ({ slug: r.slug, title: r.title, cat: '刚移出' })).concat(cands2.available)
          .filter(c => !q || c.title.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q) || c.cat.toLowerCase().includes(q) || pyMatch(c.title, q) || pyMatch(c.cat, q)).slice(0, 12)
        renderAcHits(ch, hits, '没有可添加的匹配页面',
          c => `<button type="button" class="se-ac-item" data-pick-card="${escHtml(c.slug)}"><span>${escHtml(c.title)}</span><span class="se-ac-kind">${escHtml(c.cat || c.slug)}</span></button>`,
          'data-pick-card', b => addCard(b.getAttribute('data-pick-card')))
      } : null
      if (runCards) {
        const onCardPy = () => { if (cq.value.trim()) runCards() }
        const triggerCards = () => { ensurePinyin(onCardPy); runCards() }
        UI.drawerCleanups.push(bindSearchInput(cq, triggerCards, triggerCards).cancel)
      }
      syncCardRestore = () => {
        if (!cardBox) return
        const cands = cardCandidates(T.origItems, T.items, pagesList(), getCardTitleMap())
        let rest = cardBox.querySelector('.se-card-restore')
        if (!cands.removed.length) rest?.remove()
        else {
          if (!rest) { rest = mkEl('div', 'se-card-restore'); cardBox.insertBefore(rest, cq || null) }
          rest.innerHTML = restoreBtnsHtml(cands.removed)
        }
        if (ch && !ch.hidden) runCards?.()
      }
    }

    if (!T.previewPend) {
      const list = body.querySelector('#se-ro-list')
      const syncRoIndices = () => {
        const items = Array.from(list.children)
        const last = items.length - 1
        const onlyOne = items.length <= 1
        items.forEach((li, idx) => {
          const numEl = li.querySelector('.se-ro-num')
          if (numEl) numEl.textContent = '#' + (idx + 1)
          li.querySelectorAll('[data-ro-act]').forEach(btn => {
            const a = btn.getAttribute('data-ro-act')
            btn.disabled = a === 'del' ? onlyOne : (a === 'down' ? idx === last : idx === 0)
          })
        })
      }
      attachReorderDrag(list, body, (li, fromIdx, gapIdx) => {
        const toIdx = gapIdx > fromIdx ? gapIdx - 1 : gapIdx
        if (fromIdx < 0 || fromIdx >= T.items.length || toIdx < 0 || toIdx >= T.items.length || fromIdx === toIdx) return
        const [moved] = T.items.splice(fromIdx, 1)
        T.items.splice(toIdx, 0, moved)
        list.insertBefore(li, list.children[gapIdx] || null)
        syncRoIndices(); stageReorderDraft(T)
      })
      bindClick(list, '[data-ro-act]', btn => {
        const act = btn.getAttribute('data-ro-act')
        const li = btn.closest('.se-ro-item')
        const i = li ? Array.prototype.indexOf.call(list.children, li) : -1
        if (i < 0 || i >= T.items.length) return
        if (act === 'top' && i > 0) { T.items.unshift(T.items.splice(i, 1)[0]); list.insertBefore(li, list.firstElementChild) }
        else if (act === 'up' && i > 0) { [T.items[i - 1], T.items[i]] = [T.items[i], T.items[i - 1]]; list.insertBefore(li, li.previousElementSibling) }
        else if (act === 'down' && i < T.items.length - 1) { [T.items[i], T.items[i + 1]] = [T.items[i + 1], T.items[i]]; list.insertBefore(li.nextElementSibling, li) }
        else if (act === 'del' && T.items.length > 1) {
          const [removed] = T.items.splice(i, 1)
          li.remove(); syncCardRestore?.()
          const rHash = !isCards ? String(removed || '').split('  ')[0].replace(/^item:/, '') : ''
          const ai = rHash ? addedList.findIndex(x => x.hash === rHash) : -1
          if (ai >= 0) {
            addedList.splice(ai, 1)
            if (T.activeAddedHash === rHash) T.activeAddedHash = addedList[addedList.length - 1]?.hash || ''
            stageReorderDraft(T); renderDrawer(); return
          }
        }
        else return
        syncRoIndices(); stageReorderDraft(T)
      })
      if (!isCards) {
        list.onclick = ev => {
          if (ev.target?.closest?.('[data-ro-act]')) return
          const li = ev.target?.closest?.('.se-ro-item[data-nw-hash]')
          if (!li) return
          const hash = li.getAttribute('data-nw-hash')
          const name = li.getAttribute('data-nw-name') || hash
          let entry = addedList.find(x => x.hash === hash)
          let needFetch = false
          if (!entry) {
            needFetch = !B.S.recNow['reviews/lgpig/item:' + hash]
            entry = { hash, name, loading: needFetch, error: '' }
            addedList.push(entry)
          }
          T.activeAddedHash = hash
          renderDrawer()
          if (needFetch) prefetchRec(entry)
        }
      }
    }

    if (activeAw && !T.previewPend) {
      const awRec = 'reviews/lgpig/item:' + activeAw.hash
      bindClick(body, '[data-nw-pick]', btn => { T.activeAddedHash = btn.getAttribute('data-nw-pick'); renderDrawer() })
      bindClick(body, '#se-nw-retry', () => { prefetchRec(activeAw); renderDrawer() })
      body.querySelectorAll('[data-nw-path]').forEach(inp => {
        inp.oninput = () => {
          const def = nwDefs[Number(inp.getAttribute('data-nw-idx'))]
          const p = inp.getAttribute('data-nw-path')
          const dk = `rec::${awRec}::${p}`
          const before = B.recNowByKey(awRec, p, '')
          const v = def?.[3] ? normalizePerkSimpleInput(inp.value) : inp.value.trim()
          if (v === before) delete UI.drafts[dk]
          else UI.drafts[dk] = { key: dk, doc: B.DOC, kind: 'rec', op: 'replace', rec: awRec, path: p, label: `${activeAw.name} · ${def ? def[1] : p.split('/').pop()}`, before, after: v }
          saveAllDrafts(); updateBar()
        }
      })
    }

    const [wq, wh, allRar] = ['#se-wpn-q', '#se-wpn-hits', '#se-wpn-all-rar'].map(s => body.querySelector(s))
    if (wq && wh) {
      const runWpn = () => {
        const q = wq.value.trim()
        if (!q) { wh.hidden = true; return }
        if (!UI.weaponsCache) { wh.hidden = false; wh.textContent = '正在载入武器库索引…'; void loadWeaponsIndex().then(runWpn, e => { wh.textContent = '载入武器库失败：' + e.message }); return }
        const lbl = body.querySelector('#se-wpn-lbl')
        if (lbl && UI.weaponsCache.w) lbl.textContent = `+ 从武器库加入武器（共 ${UI.weaponsCache.w.length} 把已入库）`
        const hits = searchGearIcons(UI.weaponsCache, q, 'weapon', { doc: B.DOC, showAll: T.showAllRarity, fullMeta: true, requireIcon: false, limit: 10 })
        renderAcHits(wh, hits, T.showAllRarity ? '未找到匹配武器' : '未找到匹配的当前稀有度武器（可勾选「显示全部稀有度」）',
          it => `<button type="button" class="se-ac-item" data-whash="${escHtml(it.hash)}" data-wname="${escHtml(it.name)}"><span>${escHtml(it.name)}</span><span class="se-ac-kind">${escHtml(it.meta)}</span></button>`,
          'data-whash', btn => {
            const [hash, name] = [btn.getAttribute('data-whash'), btn.getAttribute('data-wname')]
            if (T.items.some(l => l.startsWith(`item:${hash} `))) { toast(`「${name}」已在本清单中`); return }
            T.items.push(`item:${hash}  ${name}`)
            let entry = addedList.find(x => x.hash === hash)
            if (!entry) { entry = { hash, name, loading: true, error: '' }; addedList.push(entry) }
            T.activeAddedHash = hash
            stageReorderDraft(T); renderDrawer(); toast(`已加入「${name}」到清单末尾`); prefetchRec(entry)
          })
      }
      const onWpnPy = () => { if (wq.value.trim()) runWpn() }
      const wpnCtrl = bindSearchInput(wq, () => { ensurePinyin(onWpnPy); runWpn() },
        () => { ensurePinyin(onWpnPy); if (!UI.weaponsCache) void loadWeaponsIndex().catch(() => {}) })
      UI.drawerCleanups.push(wpnCtrl.cancel)
      if (allRar) allRar.onchange = () => { T.showAllRarity = Boolean(allRar.checked); wpnCtrl.flush() }
    }

    foot.innerHTML = '<button type="button" class="op is-primary se-btn" id="se-ro-done">完成并查看草稿篮</button><button type="button" class="op se-btn" id="se-ro-reset">还原原排序</button>'
    foot.querySelector('#se-ro-done').onclick = () => { stageReorderDraft(T); openDrawer(null, false, 'basket') }
    foot.querySelector('#se-ro-reset').onclick = () => { T.items = T.origItems.slice(); T.addedWeapons = []; T.activeAddedHash = ''; T.previewPend = false; stageReorderDraft(T); renderDrawer(); toast('已还原原始排序') }
  }

  const perkChipsHtml = chips => chips.map((c, ci) => `<span class="se-pchip${c.strike ? ' is-strike' : ''}"><span class="${escHtml(c.tok || 'perk')}">${escHtml(c.name)}</span><button type="button" class="se-pchip-x" data-pdel="${ci}" aria-label="移除 ${escHtml(c.name)}">×</button></span>`).join('')
  const renderPalGridHtml = grp => grp.items.map(it => `<button type="button" class="se-tok-chip ${escHtml(it[0])}" data-tok-btn="${escHtml(it[0])}" title="{${escHtml(it[0])}|…} · ${escHtml(it[2] || '')}"><span class="se-tok-dot"></span>${escHtml(it[1])}</button>`).join('')

  function renderDrawer () {
    if (!UI.drawer || !B) return
    clearDrawerTasks()
    closeAcMenu()
    closeIconPicker(false)
    const body = UI.drawer.querySelector('#se-drawer-body')
    const foot = UI.drawer.querySelector('#se-drawer-foot')
    UI.drawer.querySelectorAll('.se-dtab').forEach(btn => btn.setAttribute('aria-selected', String(btn.getAttribute('data-dtab') === UI.drawerTab)))

    if (UI.drawerTab === 'basket') { renderBasket(body, foot); return }
    const T = UI.activeTarget
    if (!T) {
      body.innerHTML = '<div class="se-ctx"><div class="se-ctx-title">点击左侧页面任意可编辑区域</div><div class="se-ctx-sub">所有修改自动暂存至「草稿篮」，切换位置或收起面板均不会丢稿。</div></div>'
      foot.innerHTML = ''
      return
    }
    if (T.kind === 'reorder') { renderReorderView(body, foot, T); return }
    if (T.kind === 'server-struct') {
      const p = T.proposal
      const preview = p.op === 'reorder' ? formatReorderDiffHtml(p.before, p.after, { cardMap: getCardTitleMap() })
        : p.op === 'delete' ? `<div class="se-diff-del">${showDisplay(p.before)}</div>`
        : `<div class="se-diff-add">${showDisplay(p.after)}</div>`
      const statusMsg = T.isWait
        ? '此结构性改动正在等待审核。'
        : '此结构性改动已审核通过，下次站点更新时上线。'
      const opLbl = p.op === 'insert_after' ? '新增' : p.op === 'delete' ? '删除' : '排序'
      body.innerHTML = `<div class="se-ctx"><div class="se-ctx-title">${escHtml(T.title)}</div>`
        + `<div class="se-ctx-sub">${escHtml(T.sub)}</div>`
        + `<div class="se-ctx-alert${T.isWait ? '' : ' pass'}"><div>${escHtml(statusMsg)}</div></div></div>`
        + `<div class="se-diff-box"><div class="se-diff-title"><span>改动内容</span>`
        + `<span>${escHtml(opLbl)}</span></div>${preview}</div>`
      foot.innerHTML = T.isMine && p._id ? '<button type="button" class="op se-btn" id="se-srv-withdraw">撤回我的待审</button>' : ''
      const wb = foot.querySelector('#se-srv-withdraw')
      if (wb) wb.onclick = () => withdrawProposal(p._id, wb, () => { closeDrawer(); toast('已撤回你的待审提案') })
      return
    }

    let html = `<div class="se-ctx"><div class="se-ctx-title">${escHtml(T.title)}</div>`
      + `<div class="se-ctx-sub"${T.subTitle ? ` title="${escHtml(T.subTitle)}"` : ''}>${escHtml(T.sub || '')}</div>`
    for (const al of (Array.isArray(T.alerts) ? T.alerts : (T.alert ? [T.alert] : []))) {
      html += `<div class="se-ctx-alert ${escHtml(al.cls || '')}"><div>${escHtml(al.text)}</div>`
        + (al.otherAfter != null ? `<div class="se-other-preview">${showDisplay(al.otherAfter)}</div>` : '')
        + (al.withdrawId
          ? `<div class="se-ctx-act-row"><button type="button" class="op se-btn"`
            + ` data-withdraw-id="${escHtml(al.withdrawId)}">撤回我的待审</button></div>`
          : '')
        + '</div>'
    }
    if (T.struct?.type === 'table-row') {
      html += '<div class="se-struct-bar"><button type="button" class="se-mini se-mini-add" data-sact="ins-row">+ 下方插入新行</button>'
        + '<button type="button" class="se-mini" data-sact="dup-row">复制此行</button><span class="op-sep" aria-hidden="true"></span>'
        + `<button type="button" class="se-mini" data-sact="del-row"${T.struct.groupFirst ? ' disabled title="此行为合并分组首行，不能直接删除"' : ''}>删除此行</button></div>`
    } else if (T.struct?.type === 'prose-blk') {
      html += '<div class="se-struct-bar"><button type="button" class="se-mini se-mini-add" data-sact="ins-blk">+ 下方新增段落/条目</button>'
        + '<span class="op-sep" aria-hidden="true"></span><button type="button" class="se-mini" data-sact="del-blk">删除此块</button></div>'
    }
    if (T.kind === 'blk-add' && T.isChangelog) {
      html += '<div class="se-struct-bar"><span class="se-field-label">日志类型：</span><select id="se-chlog-act" class="se-select">'
        + '<option value="新增">新增</option><option value="改动">改动</option><option value="订正">订正</option></select></div>'
    }
    html += '</div>'

    const groups = buildPaletteGroups(B.terms(), B.DOC)
    const activeGrp = groups.find(g => g.id === UI.palGroup) || groups[0]
    const focusedIdx = T.kind === 'row-add' ? (Number.isInteger(T.focusedColIdx) ? T.focusedColIdx : 0) : -1
    const palTabsHtml = groups.map(g => `<button type="button" class="se-pal-tab" role="tab" data-pg="${escHtml(g.id)}" aria-selected="${g.id === activeGrp.id}">${escHtml(g.label)}</button>`).join('')
    const palGridHtml = renderPalGridHtml(activeGrp)

    const FMT_BTNS = [
      ['bold', '加粗', '<b>B</b>'], ['strike', '删除线', '<s>S</s>'], ['link', '插入链接', '链接'],
      ['icon', '从武器库或异域护甲库插入装备图标', '装备图'], ['uncolor', '清除着色', '清色']
    ].map(([c, t, l]) => `<button type="button" class="se-fmt-btn" data-cmd="${c}" title="${t}">${l}</button>`).join('')
      + '<span class="se-fmt-sep" role="separator" aria-orientation="vertical"></span>'
      + '<button type="button" class="se-fmt-btn se-fmt-auto" data-cmd="autofix" title="自动替换禁用词并补齐术语着色">规范并着色</button>'

    T.fields.forEach((f, idx) => {
      const modeBtns = (f.isPerk ? `<button type="button" class="se-mode-btn" data-mode="perk" aria-pressed="${f.mode === 'perk'}">Perk 胶囊</button>` : '')
        + `<button type="button" class="se-mode-btn" data-mode="rich" aria-pressed="${f.mode === 'rich'}">可视化</button>`
        + `<button type="button" class="se-mode-btn" data-mode="src" aria-pressed="${f.mode === 'src'}">源码</button>`
      const perkHtml = !f.isPerk ? '' : `<div class="se-perk-box"${f.mode !== 'perk' ? ' hidden' : ''}><div class="se-perk-chips">${perkChipsHtml(parsePerkChips(f.value))}</div>`
        + `<div class="se-perk-add-row"><input type="text" class="se-input se-perk-in" placeholder="${f.isMw ? '输入大师属性（如 射程）按回车加入…' : '检索或输入 Perk 名按回车加入…'}"><div class="se-ac-menu se-perk-ac" hidden></div></div></div>`
      html += `<div class="se-field${T.kind === 'row-add' ? ' se-field-compact' + (idx === focusedIdx ? ' is-focused' : '') : ''}" data-fidx="${idx}">`
        + `<div class="se-field-head"><span class="se-field-label">${escHtml(f.label)}</span><div class="se-mode-sw" role="group" aria-label="编辑模式">${modeBtns}</div></div>${perkHtml}`
        + `<div class="se-rich-area"${f.mode === 'perk' ? ' hidden' : ''}><div class="se-fmt-bar" role="toolbar" aria-label="格式工具栏">${FMT_BTNS}</div>`
        + `<div class="se-pal-tabs" role="tablist">${palTabsHtml}</div><div class="se-pal-grid">${palGridHtml}</div><div class="se-wysiwyg-wrap">`
        + `<div class="se-wysiwyg" contenteditable="true"${f.mode !== 'rich' ? ' hidden' : ''} data-placeholder="输入内容，输入 / 或 @ 联想术语…">${dialectToRichHtml(f.value, { here: B.HERE })}</div>`
        + `<textarea class="se-src-ta" spellcheck="false"${f.mode !== 'src' ? ' hidden' : ''}>${escHtml(f.value)}</textarea>`
        + '<div class="se-ac-menu" hidden></div><div class="se-ico-pop" hidden></div></div></div>'
        + '<div class="se-lint-bar"><span class="se-lint-sum"></span></div><ul class="se-lint-list"></ul><div class="se-diff-slot"></div></div>'
    })

    body.innerHTML = html
    bindClick(body, '[data-withdraw-id]', wd => withdrawProposal(wd.getAttribute('data-withdraw-id'), wd, () => {
      toast('已撤回你的待审提案'); if (UI.activeNode) openNode(UI.activeNode); else closeDrawer()
    }))
    bindClick(body, '[data-sact]', btn => {
      const act = btn.getAttribute('data-sact')
      const s = T.struct
      if (act === 'ins-row' || act === 'dup-row') startInsert('row', { tbl: s.table, tr: s.tr, duplicate: act === 'dup-row' })
      else if (act === 'ins-blk') startInsert('blk', s)
      else if (act === 'del-row' || act === 'del-blk') {
        commitActiveDraftSilent()
        const isRow = s.type === 'table-row'
        if (isRow && s.groupFirst) { toast('此行为合并分组首行，不能直接删除，避免破坏合并单元格结构'); return }
        UI.drafts[`${B.DOC}::del:${s.blk}`] = {
          key: `${B.DOC}::del:${s.blk}`, doc: B.DOC, kind: 'doc', op: 'delete', blk: s.blk, cell: -1,
          before: isRow ? (B.S.lines[s.blk] || '') : B.S.lines.slice(s.blk, s.end + 1).join('\n'),
          after: '', anchor: B.anchorFromLines(s.blk, isRow ? 0 : -1), label: `${B.titleOf()} · 删除第 ${s.blk + 1} 行${isRow ? '' : '块'}`
        }
        saveAllDrafts(); paintDrafts(); toast(`已标记删除此${isRow ? '行' : '块'}（提交前可在草稿篮随时撤销）`)
      }
    })
    const chSel = body.querySelector('#se-chlog-act')
    if (chSel && T.fields[0]) {
      chSel.onchange = () => {
        const f = T.fields[0]
        let next = String(f.value || '').replace(/^- \{act\|[^}]*\}/, `- {act|${chSel.value}}`)
        if (next === f.value && !next.includes('{act|')) next = `- {act|${chSel.value}}${next.replace(/^- /, '')}`
        f.value = next; stageFieldDraft(T, f); renderDrawer()
      }
    }
    wireFieldWidgets(body, T, groups)

    foot.innerHTML = '<button type="button" class="op is-primary se-btn" id="se-stage-next">暂存并下一格</button>'
      + '<button type="button" class="op se-btn" id="se-revert-cur">还原当前改动</button>'
      + `<span class="se-kbd-hint"><kbd>${IS_MAC ? '⌘↵' : 'Ctrl+↵'}</kbd> 下格 · <kbd>Tab</kbd> 切换 · <kbd>Esc</kbd> 收起</span>`
    foot.querySelector('#se-stage-next').onclick = () => stepEditable(1, true)
    foot.querySelector('#se-revert-cur').onclick = () => {
      if (T.kind === 'row-add' || T.kind === 'blk-add') { delete UI.drafts[T.key]; saveAllDrafts(); closeDrawer(); B.shade(); toast('已移除新增草稿'); return }
      T.fields.forEach(f => { delete UI.drafts[f.draftKey]; f.value = f.before })
      saveAllDrafts(); B.shade(); renderDrawer(); toast('已还原为原文')
    }
  }

  function stepEditable (delta, notify) {
    commitActiveDraftSilent(); paintDrafts()
    if (notify) toast('已暂存至草稿篮')
    const list = B?.editable() || []
    const next = list.length && list[((UI.activeNode ? list.indexOf(UI.activeNode) : -1) + delta + list.length) % list.length]
    if (next) { next.scrollIntoView({ behavior: 'smooth', block: 'center' }); openNode(next) }
  }

  function wireFieldWidgets (container, T, groups) {
    const palGroups = Array.isArray(groups) && groups.length ? groups : buildPaletteGroups(B.terms(), B.DOC)
    const fieldBlocks = Array.from(container.querySelectorAll('.se-field'))
    const palUpdaters = []
    const focusFieldAt = nextIdx => {
      const targetBlk = fieldBlocks[nextIdx]
      if (!targetBlk) return
      if (T.kind === 'row-add') {
        T.focusedColIdx = nextIdx
        fieldBlocks.forEach(el => el.classList.toggle('is-focused', el === targetBlk))
      }
      const targetInput = targetBlk.querySelector('.se-rich-area:not([hidden]) .se-wysiwyg:not([hidden]), .se-rich-area:not([hidden]) .se-src-ta:not([hidden]), .se-perk-box:not([hidden]) .se-perk-in')
      if (!targetInput) return
      targetInput.scrollIntoView?.({ block: 'nearest' })
      targetInput.focus()
      if (targetInput.classList.contains('se-wysiwyg')) setCollapsedCaret(targetInput, 0, 'end')
    }
    const handleFieldTab = (ev, curIdx) => {
      if (ev.key !== 'Tab' || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) return false
      ev.preventDefault()
      closeAcMenu()
      if (fieldBlocks.length > 1) {
        const nextIdx = (curIdx + (ev.shiftKey ? -1 : 1) + fieldBlocks.length) % fieldBlocks.length
        focusFieldAt(nextIdx)
      } else {
        stepEditable(ev.shiftKey ? -1 : 1, false)
      }
      return true
    }
    const guardLocked = (rich, ev) => {
      const sel = window.getSelection()
      if (!sel?.rangeCount || sel.isCollapsed || !rich.contains(sel.anchorNode) || !rangeContainsLocked(rich, sel.getRangeAt(0))) return false
      ev?.preventDefault(); toast('选区包含受保护的页面私有图标，请避开图标编辑周边文字')
      return true
    }

    fieldBlocks.forEach(blk => {
      const idx = Number(blk.getAttribute('data-fidx'))
      const f = T.fields[idx]
      const rich = blk.querySelector('.se-wysiwyg')
      const ta = blk.querySelector('.se-src-ta')
      const acMenu = blk.querySelector('.se-wysiwyg-wrap .se-ac-menu')
      const icoPop = blk.querySelector('.se-wysiwyg-wrap .se-ico-pop')
      const richArea = blk.querySelector('.se-rich-area')
      const perkBox = blk.querySelector('.se-perk-box')
      const lb = lineBreakForField(f)
      let composing = false

      if (T.kind === 'row-add') {
        const setFocus = () => { T.focusedColIdx = idx; container.querySelectorAll('.se-field.se-field-compact').forEach(el => el.classList.toggle('is-focused', el === blk)) }
        ;['focusin', 'mousedown'].forEach(ev => blk.addEventListener(ev, setFocus))
      }

      const renderPerks = () => {
        if (!f.isPerk || !perkBox) return
        const wrap = perkBox.querySelector('.se-perk-chips')
        wrap.innerHTML = perkChipsHtml(parsePerkChips(f.value))
        wrap.querySelectorAll('[data-pdel]').forEach(btn => {
          btn.onclick = () => {
            const list = parsePerkChips(f.value)
            list.splice(Number(btn.getAttribute('data-pdel')), 1)
            syncToDom(serializePerkChips(list, f.isMw ? '' : 'perk'))
          }
        })
      }

      const refreshLint = () => {
        const issues = lintDialect(f.value, { inCell: f.inCell, numericOnly: f.numericOnly, okClasses: okClasses() }, B.terms())
        const sum = blk.querySelector('.se-lint-sum')
        const list = blk.querySelector('.se-lint-list')
        const errs = issues.filter(x => x.level === 'err').length
        sum.className = issues.length ? 'se-lint-sum' : 'se-lint-sum ok'
        sum.textContent = issues.length ? `发现 ${errs} 处错误 · ${issues.length - errs} 处建议着色` : '✓ 术语与着色检查通过'
        list.textContent = ''
        issues.forEach(it => {
          const li = mkEl('li', 'se-lint-row ' + it.level)
          li.appendChild(mkEl('span', null, it.msg))
          if (it.fix) { const b = mkEl('button', 'se-mini', '一键修复', { type: 'button' }); b.onclick = () => { syncToDom(it.fix(f.value)); toast('已修复该项') }; li.appendChild(b) }
          list.appendChild(li)
        })
        const diffSlot = blk.querySelector('.se-diff-slot')
        if (f.value !== f.before) {
          const pair = diffPairHtml(f.before, f.value)
          diffSlot.innerHTML = `<div class="se-diff-box"><div class="se-diff-title">`
            + `<span>改动对比</span><span>${f.before ? '修改' : '新增'}</span></div>`
            + (f.before ? `<div class="se-diff-del">${pair.delHtml}</div>` : '')
            + `<div class="se-diff-add">${pair.addHtml}</div></div>`
        } else diffSlot.textContent = ''
      }

      const onChanged = () => { const deleted = stageFieldDraft(T, f); refreshLint(); updateBar(); if (!deleted) paintDrafts() }
      const syncFromRich = () => { f.value = richElToDialect(rich, { lineBreak: lb }); ta.value = f.value; onChanged() }
      const syncFromSrc = () => { f.value = ta.value; rich.innerHTML = dialectToRichHtml(f.value, { here: B.HERE }); onChanged() }
      const syncToDom = v => { f.value = v; ta.value = v; rich.innerHTML = dialectToRichHtml(v, { here: B.HERE }); renderPerks(); onChanged() }
      const syncActiveChips = () => {
        const sel = window.getSelection()
        const tok = sel?.rangeCount && rich.contains(sel.anchorNode) ? (closestTok(sel.anchorNode, rich)?.getAttribute('data-tok') || '') : ''
        blk.querySelectorAll('[data-tok-btn]').forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-tok-btn') === tok)))
      }

      if (f.isPerk && perkBox) {
        renderPerks()
        const inp = perkBox.querySelector('.se-perk-in')
        const ac = perkBox.querySelector('.se-perk-ac')
        let perkComposing = false
        const addOne = (name, tok) => {
          const clean = String(name || '').trim()
          if (!clean) return
          const list = parsePerkChips(f.value)
          if (list.some(c => c.name.toLowerCase() === clean.toLowerCase())) {
            inp.value = ''; ac.hidden = true
            toast(`「${clean}」已在列表中`)
            return
          }
          list.push({ name: clean, tok: tok !== undefined ? tok : (f.isMw ? '' : 'perk'), strike: false })
          inp.value = ''; ac.hidden = true
          syncToDom(serializePerkChips(list, f.isMw ? '' : 'perk'))
        }
        const runPerkAc = () => {
          const q = inp.value.trim().toLowerCase()
          const items = q && !f.isMw ? (B.terms().items || []).filter(r => r[1] === 'perk' && (r[0].toLowerCase().includes(q) || pyMatch(r[0], q))).slice(0, 8) : []
          if (!items.length) { ac.hidden = true; return }
          ac.hidden = false
          ac.innerHTML = items.map(r => `<button type="button" class="se-ac-item" data-pname="${escHtml(r[0])}"><span class="perk">${escHtml(r[0])}</span><span class="se-ac-kind">武器 Perk</span></button>`).join('')
          positionPop(ac, 160, null)
          ac.querySelectorAll('[data-pname]').forEach(b => { b.onmousedown = ev => { ev.preventDefault(); addOne(b.getAttribute('data-pname'), 'perk') } })
        }
        const onPerkDocDown = ev => {
          if (ac.hidden) return
          if (inp.contains(ev.target) || ac.contains(ev.target)) return
          ac.hidden = true
        }
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('mousedown', onPerkDocDown)
          UI.drawerCleanups.push(() => document.removeEventListener('mousedown', onPerkDocDown))
        }
        const onPerkPy = () => { if (inp.value.trim()) runPerkAc() }
        inp.onfocus = () => ensurePinyin(onPerkPy)
        inp.oncompositionstart = () => { perkComposing = true }
        inp.oncompositionend = () => { perkComposing = false; ensurePinyin(onPerkPy); runPerkAc() }
        inp.oninput = () => { if (!perkComposing) { ensurePinyin(onPerkPy); runPerkAc() } }
        inp.onkeydown = ev => {
          if (perkComposing || ev.isComposing || ev.keyCode === 229) return
          if (ev.key === 'Escape' && !ac.hidden) { ev.preventDefault(); ev.stopPropagation(); ac.hidden = true; return }
          if (ev.key === 'Enter') { ev.preventDefault(); addOne(inp.value, f.isMw ? '' : 'perk'); return }
          handleFieldTab(ev, idx)
        }
      }

      rich.addEventListener('compositionstart', () => { composing = true })
      rich.addEventListener('compositionend', () => { composing = false; syncFromRich(); checkAutocomplete(rich, acMenu, syncFromRich) })
      rich.addEventListener('input', () => { if (!composing) { syncFromRich(); checkAutocomplete(rich, acMenu, syncFromRich) } })
      ;['cut', 'beforeinput'].forEach(ev => rich.addEventListener(ev, e => guardLocked(rich, e)))
      ;['keyup', 'mouseup'].forEach(ev => rich.addEventListener(ev, syncActiveChips))
      rich.addEventListener('paste', ev => {
        ev.preventDefault()
        if (guardLocked(rich, null)) return
        const sel = window.getSelection()
        if (!sel?.rangeCount) return
        const r = sel.getRangeAt(0)
        r.deleteContents()
        const frag = document.createDocumentFragment()
        let last = null
        String((ev.clipboardData || window.clipboardData).getData('text/plain')).replace(/\r\n/g, '\n').split('\n').forEach((ln, i) => {
          if (i > 0) { last = document.createElement('br'); frag.appendChild(last) }
          if (ln) { last = document.createTextNode(ln); frag.appendChild(last) }
        })
        r.insertNode(frag)
        if (last) setCollapsedCaret(last, 0, 'after')
        syncFromRich()
      })
      rich.addEventListener('click', ev => {
        const chip = ev.target?.closest?.('.se-img-chip')
        if (!chip || !rich.contains(chip)) return
        if (chip.classList.contains('se-img-locked')) { ev.preventDefault(); toast('此为页面私有图标（技能/首领等），已锁定防误删，请编辑周边文字'); return }
        if (chip.classList.contains('se-img-gear') && icoPop) {
          ev.preventDefault(); ev.stopPropagation()
          if (UI.icoState?.chip === chip) closeIconPicker(true)
          else openIconPicker({ pop: icoPop, mode: 'replace', fieldMode: 'rich', rich, ta, chip, syncFromRich, syncFromSrc })
        }
      })
      rich.addEventListener('keydown', ev => {
        const ac = UI.acState
        if (ac && !acMenu.hidden) {
          if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); ac.idx = (ac.idx + (ev.key === 'ArrowDown' ? 1 : ac.hits.length - 1)) % ac.hits.length; renderAcMenu(); return }
          if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); applyAcHitAt(ac, ac.idx); closeAcMenu(); ac.onDone(); return }
          if (ev.key === 'Escape') { ev.preventDefault(); closeAcMenu(); return }
        }
        if ((ev.key === 'Backspace' || ev.key === 'Delete') && !ev.isComposing) {
          const sel = window.getSelection()
          if (sel?.rangeCount && rich.contains(sel.anchorNode)) {
            const r = sel.getRangeAt(0)
            const dir = ev.key === 'Backspace' ? -1 : 1
            if (!r.collapsed) { if (guardLocked(rich, ev)) return }
            else {
              const adj = adjacentLockedChip(rich, r, dir)
              if (adj) { ev.preventDefault(); setCollapsedCaret(adj, 0, dir < 0 ? 'before' : 'after'); toast('页面私有图标已锁定防误删，请直接编辑周边文字'); return }
              if ((ev.metaKey || ev.ctrlKey || ev.altKey) && walkLockedDir(rich, r, dir, false)) { ev.preventDefault(); toast('页面私有图标已锁定防误删，请直接编辑周边文字'); return }
            }
          }
        }
        if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); stepEditable(1, true); return }
        handleFieldTab(ev, idx)
      })
      ta.addEventListener('input', syncFromSrc)
      ta.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); stepEditable(1, true); return }
        handleFieldTab(ev, idx)
      })

      bindClick(blk, '.se-mode-btn', btn => {
        const m = btn.getAttribute('data-mode')
        if (f.mode === m) return
        closeAcMenu()
        closeIconPicker(false)
        if (f.mode === 'rich') f.value = richElToDialect(rich, { lineBreak: lb })
        else if (f.mode === 'src') f.value = ta.value
        f.mode = m
        blk.querySelectorAll('.se-mode-btn').forEach(x => x.setAttribute('aria-pressed', String(x === btn)))
        if (perkBox) perkBox.hidden = m !== 'perk'
        richArea.hidden = m === 'perk'; rich.hidden = m !== 'rich'; ta.hidden = m !== 'src'
        if (m === 'src') { ta.value = f.value; ta.focus() }
        else if (m === 'rich') { rich.innerHTML = dialectToRichHtml(f.value, { here: B.HERE }); rich.focus() }
        else renderPerks()
      })
      const bindTokBtns = () => {
        blk.querySelectorAll('[data-tok-btn]').forEach(btn => { btn.onmousedown = ev => ev.preventDefault() })
        bindClick(blk, '[data-tok-btn]', btn => {
          const tok = btn.getAttribute('data-tok-btn')
          if (f.mode === 'src') {
            const [a, b] = [ta.selectionStart, ta.selectionEnd]
            const put = `{${tok}|${ta.value.slice(a, b)}}`
            ta.value = ta.value.slice(0, a) + put + ta.value.slice(b)
            const pos = b > a ? a + put.length : a + tok.length + 2
            ta.setSelectionRange(pos, pos); ta.focus(); syncFromSrc()
          } else { applyTokenInRich(rich, tok); syncFromRich(); syncActiveChips() }
        })
      }
      const updatePal = (pg, gridHtml) => {
        blk.querySelectorAll('.se-pal-tab').forEach(t => t.setAttribute('aria-selected', String(t.getAttribute('data-pg') === pg)))
        const grid = blk.querySelector('.se-pal-grid')
        if (grid) { grid.innerHTML = gridHtml; bindTokBtns(); syncActiveChips() }
      }
      palUpdaters.push(updatePal)
      blk.querySelectorAll('.se-pal-tab, [data-cmd]').forEach(btn => { btn.onmousedown = ev => ev.preventDefault() })
      bindClick(blk, '.se-pal-tab', tab => {
        const pg = tab.getAttribute('data-pg')
        const grp = palGroups.find(g => g.id === pg) || palGroups[0]
        if (!grp) return
        UI.palGroup = grp.id
        const gridHtml = renderPalGridHtml(grp)
        palUpdaters.forEach(fn => fn(grp.id, gridHtml))
      })
      bindTokBtns()
      bindClick(blk, '[data-cmd]', btn => {
        const cmd = btn.getAttribute('data-cmd')
        if (cmd === 'autofix') {
          const cur = f.mode === 'rich' ? richElToDialect(rich, { lineBreak: lb }) : ta.value
          const fixed = autoFixAll(cur, { inCell: f.inCell, okClasses: okClasses() }, B.terms())
          if (fixed === cur) { toast('已符合全站术语与着色规范，无需修改'); return }
          syncToDom(fixed); toast('已完成规范纠错与术语着色'); return
        }
        if (cmd === 'icon' && icoPop) {
          if (UI.icoState?.pop === icoPop && UI.icoState.mode === 'insert') closeIconPicker(true)
          else openIconPicker({ pop: icoPop, mode: 'insert', fieldMode: f.mode, rich, ta, chip: null, syncFromRich, syncFromSrc })
          return
        }
        if (cmd === 'uncolor') {
          if (f.mode === 'src') { if (stripTokensInSrc(ta)) syncFromSrc(); return }
          if (f.mode === 'rich') { unwrapTokenInRich(rich); syncFromRich(); syncActiveChips() }
          return
        }
        if (cmd === 'bold' || cmd === 'strike') {
          if (f.mode === 'src') { toggleWrapInSrc(ta, cmd === 'bold' ? '**' : '~~'); syncFromSrc(); return }
          if (f.mode === 'rich' && toggleFormatInRich(rich, cmd)) syncFromRich()
          return
        }
        if (cmd === 'link') {
          if (f.mode !== 'rich' && f.mode !== 'src') return
          let savedRange = null
          let savedA = 0
          let savedB = 0
          if (f.mode === 'rich') {
            const sel = window.getSelection()
            if (!sel?.rangeCount || !rich.contains(sel.anchorNode)) return
            savedRange = sel.getRangeAt(0).cloneRange()
          } else {
            savedA = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length
            savedB = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : savedA
          }
          const cssLink = document.querySelector('link[href$="assets/site.css"]')
          const dlgUrl = cssLink ? cssLink.href.replace('assets/site.css', 'assets/dialog.js') : '../assets/dialog.js'
          void import(dlgUrl).then(d => d.prompt({
            title: '插入链接',
            message: '输入 https:// 地址或站内相对路径：',
            value: 'https://',
            placeholder: 'https://starside.work/...',
            okText: '插入链接',
            cancelText: '取消',
            validate: raw => safeUrl(raw) ? '' : '请输入有效的 https:// 地址或站内相对路径'
          })).then(url => {
            const safe = url && safeUrl(url)
            if (!safe) return
            if (savedRange) {
              const a = mkEl('a', null, savedRange.toString() || '链接文字', {
                href: safe, 'data-href': url, target: '_blank', rel: 'noopener'
              })
              savedRange.deleteContents(); savedRange.insertNode(a); syncFromRich()
            } else {
              const label = ta.value.slice(savedA, savedB) || '链接文字'
              const put = `[${label}](${url})`
              ta.value = ta.value.slice(0, savedA) + put + ta.value.slice(savedB)
              ta.focus?.(); ta.setSelectionRange?.(savedA + put.length, savedA + put.length); syncFromSrc()
            }
          })
        }
      })
      refreshLint()
    })
  }

  function setCollapsedCaret (node, offset, mode) {
    try {
      const r = document.createRange()
      if (mode === 'before') r.setStartBefore(node)
      else if (mode === 'after') r.setStartAfter(node)
      else if (mode === 'end') { r.selectNodeContents(node); r.collapse(false) }
      else r.setStart(node, offset || 0)
      if (mode !== 'end') r.collapse(true)
      const sel = window.getSelection()
      sel.removeAllRanges(); sel.addRange(r)
    } catch {}
  }

  const closestTok = (node, root) => {
    for (let cur = node && node.nodeType === 3 ? node.parentElement : node; cur && cur !== root; cur = cur.parentElement) if (cur.hasAttribute?.('data-tok')) return cur
    return null
  }
  const makeTokSpan = tok => mkEl('span', 'se-tok ' + tok, null, { 'data-tok': tok })

  function unwrapNodeKeepChildren (el) {
    if (!el?.parentNode) return null
    let last = null
    while (el.firstChild) { last = el.firstChild; el.parentNode.insertBefore(last, el) }
    el.parentNode.removeChild(el)
    return last
  }

  function hasMeaningfulContent (node) {
    for (const c of (node?.childNodes || [])) {
      if (c.nodeType === 3 && String(c.nodeValue || '').replace(/\u200B/g, '').length > 0) return true
      if (c.nodeType === 1 && (/^(?:BR|IMG)$/i.test(c.tagName || '') || c.classList?.contains('se-img-chip') || hasMeaningfulContent(c))) return true
    }
    return false
  }

  function splitAncestorTok (ancestor, preRange, sp, trailingNode) {
    const preFrag = preRange.extractContents()
    const parent = ancestor.parentNode
    if (hasMeaningfulContent(preFrag)) { const pre = makeTokSpan(ancestor.getAttribute('data-tok')); pre.appendChild(preFrag); parent.insertBefore(pre, ancestor) }
    parent.insertBefore(sp, ancestor)
    if (!hasMeaningfulContent(ancestor)) { if (trailingNode) parent.insertBefore(trailingNode, ancestor); parent.removeChild(ancestor) }
  }

  function applyTokenInRich (rich, tok) {
    rich.focus?.()
    const sel = window.getSelection()
    if (!sel.rangeCount || !rich.contains(sel.anchorNode)) setCollapsedCaret(rich, 0, 'end')
    const range = sel.getRangeAt(0)
    const existing = closestTok(range.commonAncestorContainer, rich)

    if (range.collapsed) {
      if (existing) {
        if (existing.getAttribute('data-tok') === tok) { const last0 = unwrapNodeKeepChildren(existing); if (last0) setCollapsedCaret(last0, 0, 'after') }
        else { existing.className = 'se-tok ' + tok; existing.setAttribute('data-tok', tok) }
        return
      }
      const sp0 = makeTokSpan(tok)
      const zw = document.createTextNode('\u200B')
      sp0.appendChild(zw); range.insertNode(sp0); setCollapsedCaret(zw, 1); return
    }

    const midFrag = range.extractContents()
    if (!hasMeaningfulContent(midFrag)) return
    for (let nested; midFrag.querySelector && (nested = midFrag.querySelector('[data-tok]'));) unwrapNodeKeepChildren(nested)
    const sp = makeTokSpan(tok)
    sp.appendChild(midFrag)
    if (existing?.parentNode && (existing.getAttribute('data-whole') !== '1' || !hasMeaningfulContent(existing))) {
      const preRange = document.createRange()
      preRange.setStart(existing, 0); preRange.setEnd(range.startContainer, range.startOffset)
      splitAncestorTok(existing, preRange, sp, null)
    } else range.insertNode(sp)
    Array.from(rich.querySelectorAll('[data-tok]')).forEach(el => { if (el !== sp && !hasMeaningfulContent(el) && el.parentNode) el.parentNode.removeChild(el) })
    const nr = document.createRange()
    nr.selectNodeContents(sp); sel.removeAllRanges(); sel.addRange(nr)
  }

  function toggleWrapInSrc (ta, mark) {
    const val = ta.value
    const a = typeof ta.selectionStart === 'number' ? ta.selectionStart : val.length
    const b = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : a
    const mLen = mark.length
    const sel = val.slice(a, b)
    let nextA
    let nextB
    if (sel.length >= mLen * 2 && sel.startsWith(mark) && sel.endsWith(mark)) {
      const inner = sel.slice(mLen, -mLen)
      ta.value = val.slice(0, a) + inner + val.slice(b)
      nextA = a
      nextB = a + inner.length
    } else if (a >= mLen && val.slice(a - mLen, a) === mark && val.slice(b, b + mLen) === mark) {
      ta.value = val.slice(0, a - mLen) + sel + val.slice(b + mLen)
      nextA = a - mLen
      nextB = b - mLen
    } else {
      ta.value = val.slice(0, a) + mark + sel + mark + val.slice(b)
      nextA = a + mLen
      nextB = b + mLen
    }
    ta.focus?.()
    ta.setSelectionRange?.(nextA, nextB)
  }

  function stripTokensInSrc (ta) {
    const val = ta.value
    const a = typeof ta.selectionStart === 'number' ? ta.selectionStart : val.length
    const b = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : a
    const spans = []
    const stack = []
    scanMarks(val).forEach(k => {
      if (k.kind === 'open') stack.push(k)
      else if (k.kind === 'close' && stack.length) {
        const op = stack.pop()
        spans.push({ openAt: op.at, openEnd: op.end, closeAt: k.at, closeEnd: k.end })
      }
    })
    if (!spans.length) return false
    let hits = b > a ? spans.filter(sp => sp.openAt < b && sp.closeEnd > a && !(sp.openAt < a && sp.closeEnd > b)) : []
    if (!hits.length) {
      const enclosing = spans.filter(sp => sp.openAt <= a && sp.closeEnd >= b)
        .sort((x, y) => (x.closeEnd - x.openAt) - (y.closeEnd - y.openAt))
      if (enclosing.length) hits = [enclosing[0]]
    }
    if (!hits.length) return false
    const cuts = []
    hits.forEach(sp => { cuts.push([sp.openAt, sp.openEnd], [sp.closeAt, sp.closeEnd]) })
    cuts.sort((x, y) => y[0] - x[0])
    let next = val
    let shiftA = 0
    let shiftB = 0
    cuts.forEach(([s, e]) => {
      next = next.slice(0, s) + next.slice(e)
      if (e <= a) shiftA += e - s
      else if (s < a) shiftA += a - s
      if (e <= b) shiftB += e - s
      else if (s < b) shiftB += b - s
    })
    ta.value = next
    ta.focus?.()
    ta.setSelectionRange?.(Math.max(0, a - shiftA), Math.max(0, b - shiftB))
    return true
  }

  const closestFormat = (node, root, isMatch) => {
    for (let cur = node && node.nodeType === 3 ? node.parentElement : node; cur && cur !== root; cur = cur.parentElement) {
      if (isMatch(cur)) return cur
    }
    return null
  }

  function hasUnformattedContent (node, isMatch) {
    for (const c of (node?.childNodes || [])) {
      if (c.nodeType === 3 && String(c.nodeValue || '').replace(/\u200B/g, '').length > 0) return true
      if (c.nodeType === 1) {
        if (isMatch(c)) continue
        if (/^(?:BR|IMG)$/i.test(c.tagName || '') || c.classList?.contains('se-img-chip')) return true
        if (hasUnformattedContent(c, isMatch)) return true
      }
    }
    return false
  }

  function unwrapMatchingDescendants (root, isMatch) {
    for (const c of Array.from(root.childNodes || [])) {
      if (c.nodeType !== 1) continue
      unwrapMatchingDescendants(c, isMatch)
      if (isMatch(c)) unwrapNodeKeepChildren(c)
    }
  }

  function selectNodes (sel, first, last) {
    if (!first || !last) return
    try {
      const nr = document.createRange()
      nr.setStartBefore(first)
      nr.setEndAfter(last)
      sel.removeAllRanges()
      sel.addRange(nr)
    } catch {}
  }

  function shallowCloneEl (el) {
    if (typeof el.cloneNode === 'function') {
      const c = el.cloneNode(false)
      c.removeAttribute?.('data-whole')
      return c
    }
    const attrs = el.attrs ? Object.assign({}, el.attrs) : null
    if (attrs) delete attrs['data-whole']
    return mkEl(String(el.tagName || 'span').toLowerCase(), el.className || null, null, attrs)
  }

  function pruneEmptyWrappers (root) {
    if (!root) return
    for (const c of Array.from(root.childNodes || [])) {
      if (c.nodeType !== 1) continue
      const tag = String(c.tagName || '').toUpperCase()
      if (tag === 'BR' || tag === 'IMG' || c.classList?.contains('se-img-chip')) continue
      pruneEmptyWrappers(c)
      if (!hasMeaningfulContent(c) && c.parentNode) c.parentNode.removeChild(c)
    }
  }

  function toggleFormatInRich (rich, cmd) {
    const sel = window.getSelection()
    if (!sel?.rangeCount || !rich.contains(sel.anchorNode)) return false
    const isMatch = cmd === 'bold'
      ? el => /^(?:STRONG|B)$/i.test(el.tagName || '')
      : el => /^(?:S|DEL|STRIKE)$/i.test(el.tagName || '')
    const tag = cmd === 'bold' ? 'strong' : 's'
    const range = sel.getRangeAt(0)
    const anc = closestFormat(range.commonAncestorContainer, rich, isMatch)

    if (range.collapsed) {
      if (!anc) return false
      const last = unwrapNodeKeepChildren(anc)
      if (last) setCollapsedCaret(last, 0, 'after')
      return true
    }

    if (anc && anc.parentNode) {
      const wrappers = []
      const base = range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentElement : range.commonAncestorContainer
      for (let cur = base; cur && cur !== anc; cur = cur.parentElement) {
        if (!isMatch(cur)) wrappers.push(cur)
      }
      const midFrag = range.extractContents()
      if (!hasMeaningfulContent(midFrag)) return false
      unwrapMatchingDescendants(midFrag, isMatch)
      let midNode = midFrag
      for (const w of wrappers) {
        const clone = shallowCloneEl(w)
        clone.appendChild(midNode)
        midNode = clone
      }
      const preRange = document.createRange()
      preRange.setStart(anc, 0)
      preRange.setEnd(range.startContainer, range.startOffset)
      const preFrag = preRange.extractContents()
      pruneEmptyWrappers(preFrag)
      pruneEmptyWrappers(anc)
      const parent = anc.parentNode
      if (hasMeaningfulContent(preFrag)) {
        const preEl = document.createElement(tag)
        preEl.appendChild(preFrag)
        parent.insertBefore(preEl, anc)
      }
      const first = midNode.nodeType === 11 ? midNode.firstChild : midNode
      const last = midNode.nodeType === 11 ? midNode.lastChild : midNode
      parent.insertBefore(midNode, anc)
      if (!hasMeaningfulContent(anc)) parent.removeChild(anc)
      selectNodes(sel, first, last)
      return true
    }

    const midFrag = range.extractContents()
    if (!hasMeaningfulContent(midFrag)) return false
    const allFormatted = !hasUnformattedContent(midFrag, isMatch)
    unwrapMatchingDescendants(midFrag, isMatch)

    if (allFormatted) {
      const first = midFrag.firstChild
      const last = midFrag.lastChild
      range.insertNode(midFrag)
      selectNodes(sel, first, last)
    } else {
      const wrap = document.createElement(tag)
      wrap.appendChild(midFrag)
      range.insertNode(wrap)
      const dropEmptyText = side => {
        for (let sib = wrap[side]; sib && sib.nodeType === 3 && !String(sib.nodeValue || '').replace(/\u200B/g, ''); sib = wrap[side]) {
          if (!sib.parentNode) break
          sib.parentNode.removeChild(sib)
        }
      }
      dropEmptyText('previousSibling')
      while (wrap.previousSibling?.nodeType === 1 && isMatch(wrap.previousSibling)) {
        const prev = wrap.previousSibling
        while (prev.lastChild) wrap.insertBefore(prev.lastChild, wrap.firstChild)
        prev.parentNode.removeChild(prev)
        dropEmptyText('previousSibling')
      }
      dropEmptyText('nextSibling')
      while (wrap.nextSibling?.nodeType === 1 && isMatch(wrap.nextSibling)) {
        const next = wrap.nextSibling
        while (next.firstChild) wrap.appendChild(next.firstChild)
        next.parentNode.removeChild(next)
        dropEmptyText('nextSibling')
      }
      try {
        const nr = document.createRange()
        nr.selectNodeContents(wrap)
        sel.removeAllRanges()
        sel.addRange(nr)
      } catch {}
    }

    Array.from(rich.querySelectorAll('strong, b, s, del, strike')).forEach(el => {
      if (isMatch(el) && !hasMeaningfulContent(el) && el.parentNode) el.parentNode.removeChild(el)
    })
    return true
  }

  function nodeIntersectsRange (el, range) {
    if (!el || !range) return false
    if (typeof range.intersectsNode === 'function') return range.intersectsNode(el)
    if (el.contains?.(range.startContainer) || el.contains?.(range.endContainer)) return true
    if (range.startContainer === range.endContainer && range.startContainer.nodeType === 1) {
      const kids = Array.prototype.slice.call(range.startContainer.childNodes || [], range.startOffset, range.endOffset)
      return kids.some(k => k === el || k.contains?.(el))
    }
    return Boolean(range.commonAncestorContainer?.contains?.(el))
  }

  function unwrapTokenInRich (rich) {
    const sel = window.getSelection()
    if (!sel?.rangeCount || !rich.contains(sel.anchorNode)) return
    const range = sel.getRangeAt(0)
    if (range.collapsed) {
      const last = unwrapNodeKeepChildren(closestTok(range.startContainer, rich))
      if (last) setCollapsedCaret(last, 0, 'after')
      return
    }
    const targets = Array.from(rich.querySelectorAll('[data-tok]')).filter(el => nodeIntersectsRange(el, range))
    for (const endNode of [range.startContainer, range.endContainer]) {
      const anc = closestTok(endNode, rich)
      if (anc && !targets.includes(anc)) targets.push(anc)
    }
    let last = null
    targets.forEach(el => { const n = unwrapNodeKeepChildren(el); if (n) last = n })
    if (last) setCollapsedCaret(last, 0, 'after')
  }

  const AC_BOUND_RE = /[\s\u200B,.;!?()[\]{}<>'"，。；：！？（）【】《》「」『』、·—–]/

  function closeAcMenu () {
    const st = UI.acState
    if (!st) return
    if (st.onDocMousedown && typeof document !== 'undefined') document.removeEventListener?.('mousedown', st.onDocMousedown)
    if (st.acMenu) st.acMenu.hidden = true
    UI.acState = null
  }

  function canTriggerAc (rich, node, trigIdx) {
    if (trigIdx > 0) return AC_BOUND_RE.test(String(node.nodeValue || '').charAt(trigIdx - 1))
    let cur = node
    while (cur && cur !== rich) {
      let prev = cur.previousSibling
      while (prev) {
        if (prev.nodeType === 3) {
          const clean = String(prev.nodeValue || '').replace(/\u200B/g, '')
          if (clean) return AC_BOUND_RE.test(clean.charAt(clean.length - 1))
        } else if (prev.nodeType === 1) {
          const tag = String(prev.tagName || '').toUpperCase()
          if (tag === 'BR' || tag === 'DIV' || tag === 'P') return true
          if (prev.classList?.contains('se-img-chip')) return true
          const txt = String(prev.textContent || '').replace(/\u200B/g, '')
          if (txt) return AC_BOUND_RE.test(txt.charAt(txt.length - 1))
        }
        prev = prev.previousSibling
      }
      cur = cur.parentNode
      if (cur && cur.nodeType === 1 && /^(?:DIV|P)$/i.test(cur.tagName || '')) return true
    }
    return true
  }

  function positionPop (pop, minSpace, listSel) {
    if (!pop || pop.hidden || !pop.parentElement?.getBoundingClientRect) return
    const br = UI.drawer?.querySelector('#se-drawer-body')?.getBoundingClientRect?.()
    const [top, bot] = br && br.height > 0 ? [br.top, br.bottom] : [90, typeof window !== 'undefined' ? window.innerHeight - 60 : 600]
    const pr = pop.parentElement.getBoundingClientRect()
    const [below, above] = [bot - pr.bottom - 8, pr.top - top - 8]
    const flip = below < minSpace && above > below
    pop.classList.toggle('is-up', flip)
    const avail = flip ? above : below
    if (listSel) { const l = pop.querySelector(listSel); if (l) l.style.maxHeight = avail - 128 > 0 ? Math.max(120, Math.min(220, Math.floor(avail - 128))) + 'px' : '' }
    else pop.style.maxHeight = avail > 0 ? Math.max(96, Math.min(220, Math.floor(avail))) + 'px' : ''
  }

  function checkAutocomplete (rich, acMenu, onDone) {
    const sel = window.getSelection()
    const hide = () => { if (UI.acState?.acMenu === acMenu) closeAcMenu(); else acMenu.hidden = true }
    if (!sel?.rangeCount || !sel.isCollapsed || !rich.contains(sel.anchorNode) || sel.anchorNode.nodeType !== 3) { hide(); return }
    const node = sel.anchorNode
    const m = /([/@])([\u4e00-\u9fff\w-]{0,12})$/.exec(node.nodeValue.slice(0, sel.anchorOffset))
    if (!m || !canTriggerAc(rich, node, m.index)) { hide(); return }
    const q = m[2].toLowerCase()
    const T = B.terms()
    const seen = new Set()
    const hits = []
    const push = (w, tok, kind) => { if (w && tok && !seen.has(w) && (!q || w.toLowerCase().includes(q))) { seen.add(w); hits.push([w, tok, kind || '术语']) } }
    ;(T.terms || []).forEach(r => { if (r[1]) push(r[0], r[1], '正名') })
    ;(T.mech || []).forEach(r => push(r[0], r[1], r[2] || '机制'))
    ;(T.items || []).forEach(r => { if (hits.length < 24) push(r[0], r[1], r[2]) })
    if (!hits.length) { hide(); return }
    closeAcMenu()
    const st = { rich, node, start: sel.anchorOffset - m[0].length, end: sel.anchorOffset, hits: hits.slice(0, 8), idx: 0, onDone, acMenu, onDocMousedown: null }
    st.onDocMousedown = ev => {
      if (UI.acState !== st) return
      const t = ev.target
      if (rich.contains(t) || acMenu.contains(t)) return
      closeAcMenu()
    }
    if (typeof document !== 'undefined') document.addEventListener?.('mousedown', st.onDocMousedown)
    UI.acState = st
    renderAcMenu()
  }

  function renderAcMenu () {
    const st = UI.acState
    if (!st) return
    st.acMenu.hidden = false
    st.acMenu.innerHTML = st.hits.map((h, i) => `<button type="button" class="se-ac-item${i === st.idx ? ' on' : ''}" data-aci="${i}"><span class="${escHtml(h[1])}">${escHtml(h[0])}</span><span class="se-ac-kind">${escHtml((TOKEN_LABEL[h[1]] || h[1]) + ' · ' + h[2])}</span></button>`).join('')
    positionPop(st.acMenu, 160, null)
    st.acMenu.querySelectorAll('.se-ac-item').forEach(b => {
      b.onmousedown = ev => {
        ev.preventDefault()
        if (!UI.acState) return
        const cur = UI.acState
        applyAcHitAt(cur, Number(b.getAttribute('data-aci')))
        closeAcMenu(); cur.onDone()
      }
    })
  }

  function applyAcHitAt (st, i) {
    if (!st) return
    const [word, tok] = st.hits[i]
    const n = st.node
    const afterText = document.createTextNode(n.nodeValue.slice(st.end))
    const sp = makeTokSpan(tok)
    sp.textContent = word
    n.nodeValue = n.nodeValue.slice(0, st.start)
    const anc = st.rich ? closestTok(n, st.rich) : null
    if (anc && anc.getAttribute('data-whole') !== '1' && anc.parentNode) {
      n.parentNode.insertBefore(afterText, n.nextSibling)
      const preRange = document.createRange()
      preRange.setStart(anc, 0); preRange.setEndAfter(n)
      splitAncestorTok(anc, preRange, sp, afterText)
    } else {
      n.parentNode.insertBefore(sp, n.nextSibling)
      n.parentNode.insertBefore(afterText, sp.nextSibling)
    }
    setCollapsedCaret(afterText, 0)
  }

  function walkLockedDir (rich, range, dir, stopAtText) {
    if (!rich || !range || (stopAtText && !range.collapsed)) return null
    const stepUp = n => { for (let cur = n; cur && cur !== rich; cur = cur.parentNode) { const sib = dir < 0 ? cur.previousSibling : cur.nextSibling; if (sib) return sib } return null }
    const { startContainer: c, startOffset: off } = range
    let cand = null
    if (c.nodeType === 3) {
      if (stopAtText && String(c.nodeValue || '').slice(dir < 0 ? 0 : off, dir < 0 ? off : undefined).replace(/\u200B/g, '').length > 0) return null
      cand = stepUp(c)
    } else if (c.nodeType === 1) {
      cand = dir < 0 ? (off > 0 ? c.childNodes[off - 1] : stepUp(c)) : (off < c.childNodes.length ? c.childNodes[off] : stepUp(c))
    }
    while (cand && rich.contains(cand)) {
      if (cand.nodeType === 3) { if (stopAtText && String(cand.nodeValue || '').replace(/\u200B/g, '').length > 0) return null }
      else if (cand.nodeType === 1) {
        if (cand.classList?.contains('se-img-locked')) return cand
        const isChip = cand.classList?.contains('se-img-chip')
        const tag = String(cand.tagName || '').toUpperCase()
        if (tag === 'BR' || (stopAtText && (isChip || tag === 'IMG'))) return null
        if (!isChip && cand.childNodes?.length) { cand = cand.childNodes[dir < 0 ? cand.childNodes.length - 1 : 0]; continue }
      }
      cand = stepUp(cand)
    }
    return null
  }

  function adjacentLockedChip (rich, range, dir) { return walkLockedDir(rich, range, dir, true) }

  function rangeContainsLocked (rich, range) {
    if (!rich || !range || range.collapsed) return false
    for (const el of (rich.querySelectorAll('.se-img-locked') || [])) {
      if (typeof range.intersectsNode === 'function' ? range.intersectsNode(el) : range.commonAncestorContainer?.contains?.(el)) return true
    }
    return false
  }

  function closeIconPicker (restoreFocus) {
    const st = UI.icoState
    if (!st) return
    st.cancelSearch?.()
    if (st.onDocMousedown && typeof document !== 'undefined') document.removeEventListener?.('mousedown', st.onDocMousedown)
    if (st.pop) { st.pop.hidden = true; st.pop.textContent = '' }
    UI.icoState = null
    if (restoreFocus) (st.fieldMode === 'src' ? st.ta : st.rich)?.focus?.()
  }

  function openIconPicker (cfg) {
    closeIconPicker(false)
    closeAcMenu()
    const sel0 = cfg.mode === 'insert' && cfg.fieldMode === 'rich' && typeof window !== 'undefined' && window.getSelection?.()
    const r0 = sel0?.rangeCount && cfg.rich?.contains(sel0.anchorNode) ? sel0.getRangeAt(0) : null
    const savedRange = r0 ? (r0.cloneRange ? r0.cloneRange() : r0) : null
    const savedTaStart = cfg.mode === 'insert' && cfg.fieldMode === 'src' && cfg.ta ? (typeof cfg.ta.selectionStart === 'number' ? cfg.ta.selectionStart : cfg.ta.value.length) : null
    const savedTaEnd = savedTaStart != null && typeof cfg.ta.selectionEnd === 'number' ? cfg.ta.selectionEnd : savedTaStart
    const here = B?.HERE || ''
    const st = {
      pop: cfg.pop, mode: cfg.mode, fieldMode: cfg.fieldMode, rich: cfg.rich, ta: cfg.ta, chip: cfg.chip || null,
      savedRange, savedTaStart, savedTaEnd, filter: 'all', query: '', withName: cfg.mode === 'insert',
      hits: [], idx: 0, loadErr: '', syncFromRich: cfg.syncFromRich, syncFromSrc: cfg.syncFromSrc, onDocMousedown: null
    }
    UI.icoState = st
    st.onDocMousedown = ev => {
      if (UI.icoState !== st) return
      const t = ev.target
      if (st.pop?.contains(t) || (st.chip && (t === st.chip || st.chip.contains(t))) || t?.closest?.('[data-cmd="icon"]')) return
      closeIconPicker(false)
    }
    if (typeof document !== 'undefined') document.addEventListener?.('mousedown', st.onDocMousedown)

    const updateHeader = () => {
      const nameEl = st.mode === 'replace' && st.chip && st.pop.querySelector('.se-ico-cur-name')
      const subEl = nameEl && st.pop.querySelector('.se-ico-cur-sub')
      if (!subEl) return
      if (!UI.weaponsCache) { nameEl.textContent = st.loadErr ? '未识别图标' : '正在识别装备图标…'; subEl.textContent = st.loadErr ? '装备库载入失败' : '请稍候'; return }
      const found = findGearByIconHash(UI.weaponsCache, st.chip.getAttribute('data-ico-hash') || classifyImgSrc(st.chip.getAttribute('data-src')).hash)
      nameEl.textContent = found ? found.name : '非武器库图标'
      subEl.textContent = found ? (found.meta || '点击下方结果替换') : '不在武器或异域护甲库中，可直接替换或移除'
    }

    const renderResults = () => {
      const list = st.pop.querySelector('.se-ico-list')
      if (!list) return
      if (st.loadErr || !UI.weaponsCache) {
        st.hits = []
        list.innerHTML = st.loadErr
          ? `<div class="se-ico-state is-err"><span>载入装备库失败：${escHtml(st.loadErr)}</span><button type="button" class="se-mini" data-ico-act="retry">重试</button></div>`
          : '<div class="se-ico-state">正在载入武器与异域护甲库…</div>'
        bindClick(list, '[data-ico-act="retry"]', fetchIndex)
      } else {
        st.hits = searchGearIcons(UI.weaponsCache, st.query, st.filter, { here, limit: 30 })
        if (st.idx >= st.hits.length) st.idx = 0
        list.innerHTML = st.hits.length
          ? st.hits.map((it, i) => `<button type="button" class="se-ico-item${i === st.idx ? ' on' : ''}" data-ico-idx="${i}">`
            + `<img class="se-ico-thumb" src="${escHtml(resolveImgUrl(it.src, here))}" alt="" width="24" height="24" loading="lazy">`
            + `<span class="se-ico-meta"><span class="se-ico-name">${escHtml(it.name)}</span><span class="se-ico-sub">${escHtml(it.meta)}</span></span></button>`).join('')
          : '<div class="se-ico-state">未找到匹配的武器或异域护甲</div>'
        list.querySelectorAll('.se-ico-item').forEach(btn => {
          btn.onmousedown = ev => ev.preventDefault()
          btn.onclick = () => { const hit = st.hits[Number(btn.getAttribute('data-ico-idx'))]; if (hit) applyIconPick(st, hit) }
        })
      }
      positionPop(st.pop, 240, '.se-ico-list')
    }

    const fetchIndex = () => {
      st.loadErr = ''; renderResults()
      void loadWeaponsIndex().then(() => { if (UI.icoState === st) { updateHeader(); renderResults() } },
        err => { if (UI.icoState === st) { st.loadErr = err?.message || '未知错误'; updateHeader(); renderResults() } })
    }

    st.pop.innerHTML = (st.mode === 'replace' && st.chip
      ? `<div class="se-ico-cur"><img class="se-ico-thumb" src="${escHtml(resolveImgUrl(st.chip.getAttribute('data-src') || '', here))}" alt="" width="24" height="24">`
        + '<div class="se-ico-cur-info"><div class="se-ico-cur-name">正在识别装备图标…</div><div class="se-ico-cur-sub">点击下方结果替换</div></div>'
        + '<span class="op-sep" aria-hidden="true"></span><button type="button" class="se-mini" data-ico-act="remove">移除图标</button>'
        + '<button type="button" class="se-mini" data-ico-act="close" aria-label="关闭选图面板">关闭</button></div>'
      : '<div class="se-ico-head"><span class="se-ico-title">插入装备图标</span><button type="button" class="se-mini" data-ico-act="close" aria-label="关闭选图面板">关闭</button></div>')
      + `<input type="search" class="se-input se-ico-q" placeholder="搜索武器或异域护甲名称…" value="${escHtml(st.query)}">`
      + '<div class="se-ico-bar"><div class="se-ico-tabs" role="tablist" aria-label="装备类型">'
      + [['all', '全部'], ['weapon', '武器'], ['armor', '异域护甲']].map(([f, lbl]) =>
        `<button type="button" class="se-ico-tab" role="tab" data-ico-filter="${f}" aria-selected="${st.filter === f}">${lbl}</button>`).join('')
      + `</div><label class="se-chk"><input type="checkbox" class="se-ico-with-name"${st.withName ? ' checked' : ''}> 同时填入装备名</label></div><div class="se-ico-list"></div>`
    st.pop.hidden = false
    bindClick(st.pop, '[data-ico-act="close"]', () => closeIconPicker(true))
    bindClick(st.pop, '[data-ico-act="remove"]', () => applyIconPick(st, null))
    bindClick(st.pop, '[data-ico-filter]', tab => {
      st.filter = tab.getAttribute('data-ico-filter') || 'all'; st.idx = 0
      st.pop.querySelectorAll('[data-ico-filter]').forEach(t => t.setAttribute('aria-selected', String(t === tab)))
      renderResults()
    })
    const chk = st.pop.querySelector('.se-ico-with-name')
    if (chk) chk.onchange = () => { st.withName = Boolean(chk.checked) }
    const inp = st.pop.querySelector('.se-ico-q')
    const onIcoPy = () => { if (UI.icoState === st && st.query.trim()) renderResults() }
    if (inp) {
      const icoCtrl = bindSearchInput(inp, () => {
        if (UI.icoState !== st) return
        ensurePinyin(onIcoPy); st.query = inp.value; st.idx = 0; renderResults()
      }, () => ensurePinyin(onIcoPy))
      st.cancelSearch = icoCtrl.cancel
      inp.onkeydown = ev => {
        if (ev.isComposing || ev.keyCode === 229) return
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeIconPicker(true); return }
        if (ev.key === 'Enter' && st.query !== inp.value) icoCtrl.flush()
        if (!st.hits.length) return
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault()
          st.idx = (st.idx + (ev.key === 'ArrowDown' ? 1 : st.hits.length - 1)) % st.hits.length
          st.pop.querySelectorAll('.se-ico-item').forEach((el, i) => { el.classList.toggle('on', i === st.idx); if (i === st.idx) el.scrollIntoView?.({ block: 'nearest' }) })
        } else if (ev.key === 'Enter') { ev.preventDefault(); const hit = st.hits[st.idx]; if (hit) applyIconPick(st, hit) }
      }
    }
    positionPop(st.pop, 240, '.se-ico-list')
    if (!UI.weaponsCache) fetchIndex()
    else { updateHeader(); renderResults() }
    inp?.focus?.()
  }

  function applyIconPick (st, item) {
    if (!st) return
    const finishRich = (caretNode, off, mode, note) => {
      closeIconPicker(false); st.rich?.focus?.(); setCollapsedCaret(caretNode, off, mode); st.syncFromRich()
      if (note) toast(note)
    }
    if (!item) {
      if (!st.chip?.parentNode) { closeIconPicker(true); return }
      let parent = st.chip.parentNode
      let idx = Array.prototype.indexOf.call(parent.childNodes, st.chip)
      parent.removeChild(st.chip)
      if (parent !== st.rich && parent.hasAttribute?.('data-tok') && !hasMeaningfulContent(parent) && parent.parentNode) {
        const gp = parent.parentNode; idx = Array.prototype.indexOf.call(gp.childNodes, parent); gp.removeChild(parent); parent = gp
      }
      finishRich(parent, Math.max(0, Math.min(idx, parent.childNodes.length)), null, '已移除该装备图标')
      return
    }
    const here = B?.HERE || ''
    const rawSrc = item.src || buildGearIconSrc(item.iconHash, here)
    const imgUrl = resolveImgUrl(rawSrc, here)

    if (st.mode === 'replace' && st.chip) {
      const oldHash = st.chip.getAttribute('data-ico-hash') || classifyImgSrc(st.chip.getAttribute('data-src')).hash
      const oldGear = UI.weaponsCache && oldHash ? findGearByIconHash(UI.weaponsCache, oldHash) : null
      const oldName = oldGear?.name || ''
      st.chip.setAttribute('data-src', rawSrc); st.chip.setAttribute('data-ico-hash', item.iconHash); st.chip.setAttribute('title', '点击替换装备图标')
      const img = st.chip.querySelector('img') || st.chip.appendChild(mkEl('img', null, null, { alt: '' }))
      img.setAttribute('src', imgUrl)
      let afterNode = st.chip
      let caretOff = 0
      let caretMode = 'after'
      if (st.withName && st.chip.parentNode) {
        let replaced = false
        if (oldName) {
          const sib = st.chip.nextSibling
          if (sib && sib.nodeType === 3) {
            const m = /^([ \t\u00a0\u200B]*)([\s\S]*)$/.exec(String(sib.nodeValue || ''))
            if (m && m[2].startsWith(oldName)) {
              const lead = m[1].replace(/\u200B/g, '')
              sib.nodeValue = lead + item.name + m[2].slice(oldName.length)
              afterNode = sib; caretOff = lead.length + item.name.length; caretMode = null; replaced = true
            } else if (m && !m[2] && sib.nextSibling?.nodeType === 1 && sib.nextSibling.hasAttribute?.('data-tok') && sib.nextSibling.textContent.replace(/\u200B/g, '') === oldName) {
              sib.nextSibling.textContent = item.name
              afterNode = sib.nextSibling; replaced = true
            }
          } else if (sib && sib.nodeType === 1 && sib.hasAttribute?.('data-tok') && sib.textContent.replace(/\u200B/g, '') === oldName) {
            sib.textContent = item.name
            afterNode = sib; replaced = true
          }
        }
        if (!replaced) {
          afterNode = document.createTextNode(' ' + item.name)
          st.chip.parentNode.insertBefore(afterNode, st.chip.nextSibling)
        }
      }
      finishRich(afterNode, caretOff, caretMode)
      return
    }
    if (st.fieldMode === 'src' && st.ta) {
      const snippet = `![](${rawSrc})${st.withName ? ' ' + item.name : ''}`
      const a = typeof st.savedTaStart === 'number' ? st.savedTaStart : st.ta.value.length
      const b = typeof st.savedTaEnd === 'number' ? st.savedTaEnd : a
      st.ta.value = st.ta.value.slice(0, a) + snippet + st.ta.value.slice(b)
      closeIconPicker(false); st.ta.focus?.(); st.ta.setSelectionRange?.(a + snippet.length, a + snippet.length); st.syncFromSrc()
      return
    }
    if (st.rich) {
      const chip = mkEl('span', 'se-img-chip se-img-gear', null, { contenteditable: 'false', 'data-src': rawSrc, 'data-ico-hash': item.iconHash, title: '点击替换装备图标' })
      chip.appendChild(mkEl('img', null, null, { src: imgUrl, alt: '' }))
      let r = st.savedRange
      if (!r || !st.rich.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(st.rich); r.collapse(false) }
      else if (!r.collapsed) { if (rangeContainsLocked(st.rich, r)) r.collapse(false); else r.deleteContents() }
      let last = chip
      if (st.withName) {
        const frag = document.createDocumentFragment()
        frag.appendChild(chip); last = document.createTextNode(' ' + item.name); frag.appendChild(last); r.insertNode(frag)
      } else r.insertNode(chip)
      finishRich(last, 0, 'after')
    }
  }

  function stageFieldDraft (T, f) {
    if (!B) return false
    if (T.kind === 'row-add' || T.kind === 'blk-add') {
      const dr = T.draft
      if (T.kind === 'row-add') { dr.meta.cells[f.colIdx] = f.value; dr.after = '| ' + dr.meta.cells.join(' | ') + ' |' }
      else dr.after = f.value
      delete dr.error
      UI.drafts[T.key] = dr
      saveAllDrafts()
      return false
    }
    if (f.value === f.before) {
      const existed = Object.prototype.hasOwnProperty.call(UI.drafts, f.draftKey)
      delete UI.drafts[f.draftKey]; saveAllDrafts()
      if (existed) { B.shade(); paintDrafts() }
      return existed
    }
    UI.drafts[f.draftKey] = f.kind === 'rec'
      ? { key: f.draftKey, doc: B.DOC, kind: 'rec', op: 'replace', rec: f.rec, path: f.path, label: f.label, before: f.before, after: f.value }
      : { key: f.draftKey, doc: B.DOC, kind: 'doc', op: 'replace', blk: f.blk, cell: f.cell, anchor: f.anchor || null, label: T.title, before: f.before, after: f.value }
    saveAllDrafts()
    return false
  }

  function commitActiveDraftSilent () {
    const T = UI.activeTarget
    if (!T || !UI.drawer || T.kind === 'reorder') return
    UI.drawer.querySelectorAll('.se-field').forEach(blk => {
      const f = T.fields[Number(blk.getAttribute('data-fidx'))]
      if (!f) return
      const value = f.mode === 'rich' ? richElToDialect(blk.querySelector('.se-wysiwyg'), { lineBreak: lineBreakForField(f) })
        : f.mode === 'src' ? blk.querySelector('.se-src-ta').value : f.value
      if (value === f.value) return
      f.value = value
      stageFieldDraft(T, f)
    })
  }

  function renderBasket (body, foot) {
    const items = docDrafts()
    if (!items.length) {
      body.innerHTML = '<div class="se-ctx"><div class="se-ctx-title">本页草稿篮为空</div><div class="se-ctx-sub">在左侧页面任意点击修改、补录空字段、增删行或调整排序，改动都会暂存到这里，支持一次批量提交。</div></div>'
      foot.innerHTML = ''
      return
    }
    const hasCardRo = items.some(it => it.op === 'reorder' && (CARD_LINE_RE.test(String(it.before || '').trim()) || CARD_LINE_RE.test(String(it.after || '').trim())))
    if (hasCardRo && !pagesList().length) {
      void ensurePagesList().then(() => { if (UI.drawerOpen && UI.drawerTab === 'basket') renderDrawer() })
    }
    const cardMap = hasCardRo ? getCardTitleMap() : {}
    const opTag = d => (d.op === 'insert_after' ? ['se-tag-add', d.meta?.isTable ? '新增表格行' : '新增块']
      : d.op === 'delete' ? ['se-tag-del', '删除'] : d.op === 'reorder' ? ['se-tag-add', '榜单调序']
      : ['se-tag-draft', d.kind === 'rec' ? '共享条目' : '内容修改'])

    body.innerHTML = items.map(it => {
      const [cls, txt] = opTag(it)
      const diffHtml = it.op === 'reorder' ? formatReorderDiffHtml(it.before, it.after, { cardMap }) : (() => {
        const pair = diffPairHtml(it.before, it.after)
        return it.op === 'delete' ? `<div class="se-diff-del">${pair.delHtml}</div>`
          : it.op === 'insert_after' ? `<div class="se-diff-add">${pair.addHtml}</div>`
          : `${it.before ? `<div class="se-diff-del">${pair.delHtml}</div>` : ''}<div class="se-diff-add">${pair.addHtml}</div>`
      })()
      return `<div class="se-basket-item${it.error ? ' has-err' : ''}"><div class="se-basket-top">`
        + `<span class="se-basket-loc">${escHtml(it.label || it.key)} <span class="se-tag ${cls}">${txt}</span></span>`
        + `<button type="button" class="se-mini" data-drop-draft="${escHtml(it.key)}">撤销</button></div>`
        + (it.error ? `<div class="se-basket-err">提交失败：${escHtml(it.error)}</div>` : '') + diffHtml + '</div>'
    }).join('')

    bindClick(body, '[data-drop-draft]', btn => {
      const k = btn.getAttribute('data-drop-draft')
      delete UI.drafts[k]; saveAllDrafts()
      if (UI.activeTarget?.key === k) UI.activeTarget = null
      B.shade(); renderDrawer(); toast('已撤销该条草稿')
    })
    foot.innerHTML = `<button type="button" class="op is-primary se-btn" id="se-basket-submit"${UI.submitting ? ' disabled' : ''}>${UI.submitting ? '提交中…' : `提交审核 (${items.length})`}</button>`
      + '<span class="op-sep" aria-hidden="true"></span><button type="button" class="op se-btn" id="se-basket-clear">清空本页草稿</button>'
    foot.querySelector('#se-basket-submit').onclick = () => { void submitBasket() }
    foot.querySelector('#se-basket-clear').onclick = () => {
      items.forEach(it => { delete UI.drafts[it.key] })
      UI.activeTarget = null
      saveAllDrafts(); B.shade(); renderDrawer(); toast('已清空本页草稿篮')
    }
  }

  async function submitBasket () {
    if (!B || UI.submitting) return
    commitActiveDraftSilent()
    const items = docDrafts()
    if (!items.length) return
    // 新增行和块会原位修改，发首批前就要固定所有批次的提交内容。
    const payloads = items.map(d => d.kind === 'rec'
      ? { doc: d.doc, rec: d.rec, path: d.path, label: d.label || '', before: d.before, after: d.after }
      : {
          doc: d.doc, op: d.op || 'replace', blk: d.blk, cell: d.cell, before: d.before, after: d.after,
          ...(d.anchor && { anchor: d.anchor }), ...(d.editId && { editId: d.editId })
        })
    UI.submitting = { withdrawn: new Set() }
    updateBar()
    const basketBtn = UI.drawer?.querySelector('#se-basket-submit')
    if (basketBtn) { basketBtn.disabled = true; basketBtn.textContent = '提交中…' }
    let okCount = 0
    let failCount = 0
    let withdrawnCount = 0
    const feedback = []
    try {
      for (let off = 0; off < items.length; off += MAX_BATCH) {
        const chunk = payloads.slice(off, off + MAX_BATCH)
        let res
        try { res = await B.call('chg_batch', { items: chunk }) }
        catch (e) { feedback.push('批量提交失败：' + sayErr(e)); break }
        const results = Array.isArray(res?.results) ? res.results : []
        chunk.forEach((sent, i) => {
          const r = results[i]
          if (UI.submitting.withdrawn.has(r?.id || sent.editId)) {
            withdrawnCount++
            return
          }
          const draft = items[off + i]
          const current = UI.drafts[draft.key]
          // 退出再进入会重读草稿；按持久化键找回同一条，撤回后不再接收旧待审的回执。
          const sameDraft = current && current.doc === sent.doc && current.op === draft.op
            && current.before === sent.before && current.editId === sent.editId
          const unchanged = sameDraft && current.after === sent.after
          if (r?.ok === 1) {
            okCount++
            if (sameDraft && sent.op === 'insert_after') current.editId = r.id
            if (unchanged) delete UI.drafts[draft.key]
          } else {
            failCount++
            if (unchanged) current.error = window.starsideShared?.MSG?.[r?.error] || r?.error || '未知错误'
          }
        })
        saveAllDrafts()
      }
      if (B && (okCount || failCount)) {
        try { await B.reload() } catch (e) { feedback.push('刷新待审失败：' + sayErr(e)) }
        B?.shade()
      }
    } finally {
      UI.submitting = null
      updateBar()
    }
    const left = docDrafts().length
    if (failCount && left) openDrawer(null, false, 'basket')
    else if (!left) closeDrawer()
    else if (UI.drawerOpen && UI.drawerTab === 'basket') renderDrawer()
    if (withdrawnCount) feedback.unshift(`已撤回 ${withdrawnCount} 处改动`)
    if (failCount) feedback.unshift(`${failCount} 处提交失败`)
    if (okCount) feedback.unshift(`已提交 ${okCount} 处改动，等待审核`)
    if (left) feedback.push(`草稿篮还有 ${left} 处`)
    toast(feedback.join('；'))
  }

  function mount (bridge) {
    B = bridge
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
      UI.drafts = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch { UI.drafts = {} }
    buildChrome()
    document.body.classList.toggle('se-xray', UI.xray)
    injectHelpers()
    paintDrafts()
    updateBar()
  }

  function unmount () {
    closeDrawer()
    UI.injected.forEach(n => n?.parentNode?.removeChild(n)); UI.injected = []; UI.reorderBtns = []
    if (UI.chromeRO) { UI.chromeRO.disconnect(); UI.chromeRO = null }
    if (UI.onWinResize && typeof window !== 'undefined') { window.removeEventListener?.('resize', UI.onWinResize); UI.onWinResize = null }
    const st = typeof document !== 'undefined' && document.documentElement?.style
    if (st) ['--se-bar-top', '--se-drawer-top', '--se-vw'].forEach(k => st.removeProperty(k))
    document.body.classList.remove('se-xray', 'se-drawer-open', 'se-resizing', 'se-ro-dragging')
    document.querySelectorAll('[data-se-preview="1"]').forEach(n => n.remove())
    document.querySelectorAll('.se-row-deleted, .se-blk-deleted, .se-active, .se-has-tag').forEach(n => n.classList.remove('se-row-deleted', 'se-blk-deleted', 'se-active', 'se-has-tag'))
    UI.bar?.remove(); UI.bar = null
    UI.drawer?.remove(); UI.drawer = null
    B = null
  }

  function onEscape () {
    if (UI.cancelRoDrag) { UI.cancelRoDrag(); return }
    if (UI.icoState) { closeIconPicker(true); return }
    if (UI.acState) { closeAcMenu(); return }
    if (UI.drawerOpen) { closeDrawer(); toast('工作台已收起，草稿已自动保留') }
  }

  const api = { engine, mount, unmount, openNode, paintDrafts, onEscape, toast }
  if (typeof window !== 'undefined') window.starsideEditStudio = api
  if (typeof module !== 'undefined' && module.exports) module.exports = api
})()
