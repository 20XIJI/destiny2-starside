// 配装源稿（markdown 那一形）的形状，JS 这一侧的唯一定义：填表页 form.js、审核台
// admin.js 与云函数加载同一份。头部怎么读、合集怎么切、缺了哪几项、同一套的指纹取
// 哪几项、库里的 _id 怎么拼，都只在这里写。
//
// Python 那一侧是 tools/migrate.py（markdown ⇄ 记录）与 convert-build.py 的
// split_set()、SET_MAX；两边在全部真源稿上判读一致由 check_quality.py 的
// BuildSourceShape 钉住。
//
// **functions/api/source.js 是构建复制过去的，不手改**：云函数只 require 得到自己
// 目录下的东西。两份逐字相同由 npm test 钉住。
;(function (factory) {
  var api = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.starsideSource = api
})(function () {
  'use strict'

  var SET_MAX = 12
  var STATS = ['生命', '近战', '手雷', '超能', '职业', '武器']
  var SKILLS = ['超能', '星相', '碎片']

  var HEAD = /^(合集|推荐人|描述|更新|场景|标签|分支|强度|核心)：(.*)$/
  var BLOCK = /\n(?=# )/
  var blockCache = new Map()

  // 与 migrate.parse_block 一致：只有首个分节前是头部，职业只取自「## 职业」。
  function readBlock (md) {
    var lines = md.split('\n')
    var fields = {}
    var section = null
    var malformed = false
    var badBy = false
    if (lines[0].startsWith('# ')) fields['#'] = lines[0].slice(2).trim()
    for (var i = 1; i < lines.length; i++) {
      var line = lines[i]
      if (line.startsWith('## ')) {
        section = line.slice(3).trim()
        if (section === '职业') {
          delete fields['职业']
          for (var j = 0; j < SKILLS.length; j++) delete fields[SKILLS[j]]
        } else if (section === '六维') delete fields['六维']
        continue
      }
      if (section !== null) {
        if (section === '职业') {
          var key = line.slice(0, 2)
          if (line[2] === '：' && (key === '职业' || SKILLS.indexOf(key) >= 0)) fields[key] = line.slice(3).trim()
          else if (HEAD.test(line)) malformed = true
        } else if (section === '六维') {
          if (line.startsWith('六维：')) fields['六维'] = line.slice(3).trim()
          else if (line.trim()) malformed = true
        }
        continue
      }
      if (!line.trim()) continue
      var m = HEAD.exec(line)
      if (!m) { malformed = true; continue }
      var value = m[2].trim()
      if (m[1] === '推荐人') {
        var parts = value.split('|').map(function (x) { return x.trim() })
        if (!parts[0] || parts.length > 2 || (parts[1] && !validByUrl(parts[1]))) badBy = true
        if (fields['推荐人'] !== undefined) continue
      }
      fields[m[1]] = value
    }
    return { fields: fields, malformed: malformed, badBy: badBy }
  }

  function blocks (md) {
    md = md || ''
    var got = blockCache.get(md)
    if (got) return got
    var out = md.split(BLOCK).map(readBlock)
    if (out.length > SET_MAX + 1) return out
    if (blockCache.size > 300) blockCache.clear()
    blockCache.set(md, out)
    return out
  }

  function head (md) { return blocks(md)[0].fields }
  function isSet (md) { return head(md)['合集'] === '是' }
  function sets (md) { return (md || '').trim().split(BLOCK).slice(1) }

  var HOLD = Object.create(null)
  ;['配装名', '配装名称', '合集名', '合集名称', '这一套叫什么'].forEach(function (k) { HOLD[k] = 1 })

  var TOP = [['名字', '#'], ['推荐人', '推荐人'], ['场景', '场景'], ['强度', '强度']]
  var BUILD = [['职业', '职业'], ['属性', '分支'], ['核心', '核心']]
  var NEED = TOP.concat(BUILD)
  var PER = [['名称', '#']].concat(BUILD, [['使用场景', '描述']])

  function short (h, keys) {
    return keys.filter(function (k) { return !h[k[1]] || HOLD[h[k[1]]] })
      .map(function (k) { return k[0] })
  }

  function checkSlots (h, miss) {
    // 这三行可以留空，但不能缺行。六维只检查格数和名称，值由填表页填写。
    for (var i = 0; i < SKILLS.length; i++) {
      if (h[SKILLS[i]] === undefined) miss.push(SKILLS[i])
    }
    var cells = (h['六维'] || '').split('｜')
    if (cells.length !== STATS.length || STATS.some(function (name, index) {
      return !cells[index].trim().startsWith(name)
    })) miss.push('六维')
  }

  function validByUrl (url) {
    if (!/^https?:\/\/\S+$/i.test(url) || /["'<>\\]/.test(url)) return false
    for (var i = 0; i < url.length; i++) {
      var c = url.charCodeAt(i)
      if (c <= 0x20 || c === 0x7f) return false
    }
    return true
  }

  function lacking (md) {
    var all = blocks(md)
    var top = all[0].fields
    var set = top['合集'] === '是'
    var lack = short(top, set ? TOP : NEED)
    if (!/^\d{4}\.\d{1,2}\.\d{1,2}$/.test(top['更新'] || '')) lack.push('更新（YYYY.M.D）')
    if (all.some(function (b) { return b.malformed })) lack.push('配装字段位置不正确')
    if (all.some(function (b) { return b.badBy })) lack.push('推荐人链接（须以 http:// 或 https:// 开头）')
    if (!set) {
      if (top['合集'] || all.length > 1) lack.push('合集标记')
      checkSlots(top, lack)
      return lack
    }
    if (all.length - 1 > SET_MAX) lack.push('套数（最多 ' + SET_MAX + ' 套）')
    var full = 0
    for (var i = 1; i < all.length; i++) {
      var miss = short(all[i].fields, PER)
      checkSlots(all[i].fields, miss)
      if (miss.length) lack.push('第 ' + i + ' 套的' + miss.join('、'))
      else full += 1
    }
    if (full < 2) lack.unshift('两套填齐的配装（现在 ' + full + ' 套）')
    return lack
  }

  var SAME = ['#', '推荐人', '职业', '分支', '核心']
  function same (md) {
    var h = head(md)
    return SAME.map(function (key) {
      var got = (h[key] || '').replace(/\s+/g, ' ').trim()
      return key === '职业' ? got.split('#')[0].trim() : got
    })
  }

  function id (season, slug) { return 'builds/' + season + '/' + slug }

  function summary (md) {
    var all = blocks(md)
    var h = all[0].fields
    var isS = h['合集'] === '是'
    var cls = '', branch = '', tags = []
    var cores = []
    for (var i = 0; i < (isS ? all.length : 1); i++) {
      var fields = all[i].fields
      branch = branch || fields['分支'] || ''
      if (fields['标签']) {
        fields['标签'].split('、').forEach(function (t) {
          t = t.trim()
          if (t && tags.indexOf(t) === -1) tags.push(t)
        })
      }
      if (fields['核心']) cores.push(fields['核心'])
      if (isS && !i) continue
      var c = (fields['职业'] || '').split('#')[0].trim()
      if (c) cls = cls && cls !== c ? '多职业' : c
    }
    return {
      name: h['#'] || '',
      by: h['推荐人'] || '',
      cls: cls,
      branch: branch,
      scene: h['场景'] || '',
      tier: h['强度'] || '',
      tag: tags.join('、'),
      cores: cores,
      set: isS ? all.length - 1 : 0,
      miss: md ? lacking(md) : [],
      note: /\n## 审核意见[ \t]*\n\s*\S/.test(md || '') ? 1 : 0
    }
  }

  return { SET_MAX: SET_MAX, STATS: STATS, head: head, isSet: isSet, sets: sets, lacking: lacking,
           same: same, id: id, summary: summary }
})
