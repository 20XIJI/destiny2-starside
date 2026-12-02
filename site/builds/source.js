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

  var HEAD = /^([一-鿿]{1,6})：(.*)$/
  var headOf = new Map()
  function head (md) {
    if (!md) return {}
    var got = headOf.get(md)
    if (got) return got
    var out = {}
    md.split('\n').forEach(function (l) {
      if (l.charAt(0) === '#') {
        if (out['#'] === undefined && /^#\s/.test(l)) out['#'] = l.replace(/^#\s+/, '').trim()
        return
      }
      var m = HEAD.exec(l)
      if (m && out[m[1]] === undefined) out[m[1]] = m[2].trim()
    })
    if (headOf.size > 300) headOf.clear()
    headOf.set(md, out)
    return out
  }

  function isSet (md) { return /^合集：是$/m.test((md || '').split(/\n# /)[0]) }
  function sets (md) { return (md || '').trim().split(/\n(?=# )/).slice(1) }

  var HOLD = Object.create(null)
  ;['配装名', '配装名称', '合集名', '合集名称', '这一套叫什么'].forEach(function (k) { HOLD[k] = 1 })

  var NEED = [['名字', '#'], ['推荐人', '推荐人'], ['职业', '职业'], ['属性', '分支'],
              ['场景', '场景'], ['强度', '强度'], ['核心', '核心']]

  var PER = [['名称', '#'], ['职业', '职业'], ['属性', '分支'], ['核心', '核心'],
             ['使用场景', '描述']]

  function short (md, keys) {
    var h = head(md)
    return keys.filter(function (k) { return !h[k[1]] || HOLD[h[k[1]]] })
      .map(function (k) { return k[0] })
  }

  function lacking (md) {
    var lack = short(md, NEED)
    if (!isSet(md)) return lack
    var many = sets(md)
    if (many.length > SET_MAX) lack.push('套数（最多 ' + SET_MAX + ' 套）')
    var full = 0
    many.forEach(function (one, i) {
      var miss = short(one, PER)
      if (miss.length) lack.push('第 ' + (i + 1) + ' 套的' + miss.join('、'))
      else full += 1
    })
    if (full < 2) lack.unshift('两套填齐的配装（现在 ' + full + ' 套）')
    return lack
  }

  var SAME = [/^#[ \t]*(.*)$/m, /^推荐人：(.*)$/m, /^职业：(.*)$/m,
              /^分支：(.*)$/m, /^核心：(.*)$/m]
  var CLASS_AT = 2
  function same (md) {
    var top = String(md).split(/\n# /)[0]
    return SAME.map(function (re, i) {
      var got = ((re.exec(top) || ['', ''])[1] || '').replace(/\s+/g, ' ').trim()
      return i === CLASS_AT ? got.split('#')[0].trim() : got
    })
  }

  function id (season, slug) { return 'builds/' + season + '/' + slug }

  function summary (md) {
    var h = head(md)
    var isS = isSet(md)
    var members = isS ? sets(md) : null
    var cls = ''
    if (!isS) {
      cls = (h['职业'] || '').split('#')[0].trim()
    } else {
      var all = []
      members.forEach(function (m) {
        var c = (head(m)['职业'] || '').split('#')[0].trim()
        if (c && all.indexOf(c) < 0) all.push(c)
      })
      cls = all.length === 1 ? all[0] : all.length ? '多职业' : ''
    }
    var cores = (String(md || '').match(/^核心：.*$/gm) || []).map(function (l) {
      return l.slice(3).trim()
    }).filter(Boolean)
    return {
      name: h['#'] || '',
      by: h['推荐人'] || '',
      cls: cls,
      branch: h['分支'] || '',
      scene: h['场景'] || '',
      tier: h['强度'] || '',
      tag: h['标签'] || h['定位'] || '',
      cores: cores,
      set: isS ? members.length : 0,
      miss: md ? lacking(md) : [],
      note: /\n## 审核意见[ \t]*\n\s*\S/.test(md || '') ? 1 : 0
    }
  }

  return { SET_MAX: SET_MAX, head: head, isSet: isSet, sets: sets, lacking: lacking,
           same: same, id: id, summary: summary }
})
