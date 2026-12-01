/* DIM 反向导入纯引擎：解析 dim.gg / DIM Loadout URL / JSON 并转换为本站配装源稿 Markdown。 */
(function (root) {
  'use strict';

  var MARK = '#';
  var DIM_SHARE_RE = /^(?:(?:https?:\/\/)?dim\.gg\/)?([a-z0-9]{7,})(?:\/.*)?$/i;
  var DIM_CLASS = { 0: '泰坦', 1: '猎人', 2: '术士' };
  var DIM_ARMOR_SLOTS = ['头盔', '护臂', '胸甲', '腿部', '职业物品'];
  var DIM_SKILL_SLOTS = ['超能', '手雷', '近战', '移动', '职业技能', '星相', '碎片'];
  var DIM_KIND_TO_SLOT = {
    '超能技能': '超能', '手雷技能': '手雷', '近战技能': '近战',
    '位移技能': '移动', '职业技能': '职业技能', '星相': '星相', '碎片': '碎片'
  };

  function bareKind(kind, sep) {
    return String(kind || '').split(sep || '\u00b7')[0].trim();
  }

  function dimSkillSlot(row, fallback, sep) {
    var k = bareKind(row[1], sep);
    if (DIM_KIND_TO_SLOT[k]) return DIM_KIND_TO_SLOT[k];
    if (row[2] === 'elements/class-abilities') return '职业技能';
    if (row[2] === 'elements/prismatic' && (k === '猎人' || k === '泰坦' || k === '术士')) return '星相';
    return fallback;
  }

  function parseDimInput(raw) {
    var text = (raw || '').trim();
    if (!text) return null;
    var m = text.match(DIM_SHARE_RE);
    if (m) return { kind: 'share', id: m[1] };
    if (/^https?:\/\//i.test(text)) {
      try {
        var u = new URL(text);
        var rawJson = u.searchParams.get('loadout');
        if (rawJson) {
          var parsed = JSON.parse(rawJson);
          if (parsed && typeof parsed === 'object') return { kind: 'json', loadout: parsed };
        }
      } catch (e) {
        return { kind: 'error', message: 'DIM 链接里的配装 JSON 解析失败：' + e.message };
      }
      if (/destinyitemmanager\.com/i.test(text)) {
        return { kind: 'error', message: '未在 DIM 链接中找到 loadout 参数' };
      }
    }
    if (text[0] === '{') {
      try {
        var obj = JSON.parse(text);
        if (obj && typeof obj === 'object' && Array.isArray(obj.equipped)) {
          return { kind: 'json', loadout: obj };
        }
      } catch (e) {
        return { kind: 'error', message: 'JSON 格式有误：' + e.message };
      }
    }
    return null;
  }

  function dimToMd(loadout, V) {
    if (!loadout || typeof loadout !== 'object' || !Array.isArray(loadout.equipped)) {
      throw new Error('不是有效的 DIM 配装数据');
    }
    if (!V || typeof V !== 'object') {
      throw new Error('缺少配装词表 V');
    }
    var sep = V.sep;
    var D = V.dim || { sub: {}, art: {}, plug: {} };
    var skip = [];
    var byKey = function (slot, key) {
      var list = V.lists[V.slots[slot]] || [];
      return list.filter(function (r) { return r[7] === String(key); });
    };
    var pickKey = function (slot, key, kind) {
      var hits = byKey(slot, key);
      if (kind) {
        var narrow = hits.filter(function (r) { return bareKind(r[1], sep) === kind; });
        if (narrow.length) hits = narrow;
      }
      return hits[0] || null;
    };
    var stamp = function (r) { return r[7] ? r[0] + MARK + r[7] : r[0]; };

    var cls = DIM_CLASS[loadout.classType] || '';
    var branch = '';
    var skills = {};
    DIM_SKILL_SLOTS.forEach(function (s) { skills[s] = []; });
    var artName = '';
    var artMods = [];
    var exGuns = [];
    var legGuns = [];
    var exArmor = null;
    var spirits = [];
    var sets = [];
    var armorMods = {};
    DIM_ARMOR_SLOTS.forEach(function (p) { armorMods[p] = []; });

    var resolvePlug = function (slotCandidates, hash) {
      var sh = String(hash);
      for (var i = 0; i < slotCandidates.length; i++) {
        var hit = pickKey(slotCandidates[i], sh);
        if (hit) {
          return { slot: dimSkillSlot(hit, slotCandidates[i], sep), row: hit };
        }
      }
      var name = D.plug && D.plug[sh];
      if (!name) return null;
      for (var j = 0; j < slotCandidates.length; j++) {
        var list = V.lists[V.slots[slotCandidates[j]]] || [];
        var byName = list.filter(function (r) { return r[0] === name; });
        if (byName.length) {
          return { slot: dimSkillSlot(byName[0], slotCandidates[j], sep), row: byName[0] };
        }
      }
      return null;
    };

    var allItems = (loadout.equipped || []).concat(loadout.unequipped || []);
    allItems.forEach(function (it) {
      if (!it || it.hash == null) return;
      var sh = String(it.hash);
      if (D.sub && D.sub[sh]) {
        cls = D.sub[sh][0];
        branch = D.sub[sh][1];
        if (it.socketOverrides) {
          Object.keys(it.socketOverrides).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (idx) {
            var ph = it.socketOverrides[idx];
            var hit = resolvePlug(DIM_SKILL_SLOTS, ph);
            if (hit && skills[hit.slot]) {
              skills[hit.slot].push(stamp(hit.row));
            } else {
              skip.push('技能 #' + ph);
            }
          });
        }
        return;
      }
      if (D.art && D.art[sh]) {
        artName = D.art[sh];
        if (it.socketOverrides) {
          Object.keys(it.socketOverrides).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (idx) {
            var ph = it.socketOverrides[idx];
            var hit = pickKey('神器', ph, artName);
            if (!hit && D.plug && D.plug[String(ph)]) {
              var list = V.lists[V.slots['神器']] || [];
              hit = list.filter(function (r) { return r[0] === D.plug[String(ph)] && bareKind(r[1], sep) === artName; })[0]
                || list.filter(function (r) { return r[0] === D.plug[String(ph)]; })[0];
            }
            if (hit) artMods.push(stamp(hit));
            else skip.push('神器模组 #' + ph);
          });
        }
        return;
      }
      var exW = pickKey('异域武器', sh);
      if (exW) { exGuns.push(stamp(exW)); return; }
      var legW = pickKey('传说武器', sh);
      if (legW) { legGuns.push(stamp(legW)); return; }
      var exA = pickKey('异域护甲', sh);
      if (exA) { exArmor = stamp(exA); return; }
    });

    var params = loadout.parameters || {};
    if (!exArmor && params.exoticArmorHash) {
      var exP = pickKey('异域护甲', params.exoticArmorHash);
      if (exP) exArmor = stamp(exP);
    }
    if (Array.isArray(params.perks)) {
      params.perks.forEach(function (ph) {
        var sp = pickKey('异域护甲', ph);
        if (sp) spirits.push(stamp(sp));
        else skip.push('词条 #' + ph);
      });
    }
    if (params.setBonuses && typeof params.setBonuses === 'object') {
      Object.keys(params.setBonuses).forEach(function (sh) {
        var n = params.setBonuses[sh];
        if (!n) return;
        var hit = pickKey('套装', 'set:' + sh);
        if (hit) {
          sets.push(stamp(hit) + ' ' + n + ' 件');
          if (n >= 4) sets.push(stamp(hit) + ' 2 件');
        } else {
          skip.push('套装 #' + sh);
        }
      });
    } else if (D.piece) {
      var counts = {};
      (loadout.equipped || []).forEach(function (it) {
        var sh = it && D.piece[String(it.hash)];
        if (sh) counts[sh] = (counts[sh] || 0) + 1;
      });
      Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).forEach(function (sh) {
        var n = counts[sh] >= 4 ? 4 : (counts[sh] >= 2 ? 2 : 0);
        if (!n) return;
        var hit = pickKey('套装', 'set:' + sh);
        if (hit) {
          sets.push(stamp(hit) + ' ' + n + ' 件');
          if (n >= 4) sets.push(stamp(hit) + ' 2 件');
        }
      });
    }
    if (Array.isArray(params.mods)) {
      params.mods.forEach(function (mh) {
        var hit = pickKey('护甲模组', mh);
        var part = hit && bareKind(hit[1], sep);
        if (hit && armorMods[part] && armorMods[part].length < 3) {
          armorMods[part].push(stamp(hit));
        } else if (hit && armorMods[part]) {
          skip.push(part + '模组：' + hit[0] + '（超出 3 格上限）');
        } else {
          skip.push('护甲模组 #' + mh);
        }
      });
    }

    var lines = ['# ' + (loadout.name || '').trim()];
    if (branch) lines.push('分支：' + branch);
    lines.push('', '## 职业');
    if (cls) lines.push('职业：' + cls);
    lines.push('超能：' + skills['超能'].join('、'));
    if (skills['手雷'].length) lines.push('手雷：' + skills['手雷'].join('、'));
    if (skills['近战'].length) lines.push('近战：' + skills['近战'].join('、'));
    if (skills['移动'].length) lines.push('移动：' + skills['移动'].join('、'));
    if (skills['职业技能'].length) lines.push('职业技能：' + skills['职业技能'].join('、'));
    lines.push('星相：' + skills['星相'].join('、'));
    lines.push('碎片：' + skills['碎片'].join('、'));

    lines.push('', '## 武器');
    if (exGuns.length) lines.push('异域武器：' + exGuns[0]);
    legGuns.forEach(function (g) { lines.push('传说武器：' + g); });

    lines.push('', '## 护甲');
    var armorLine = [];
    if (exArmor) armorLine.push(exArmor);
    spirits.forEach(function (s) { armorLine.push(s); });
    if (armorLine.length) lines.push('异域护甲：' + armorLine.join('、'));
    if (sets.length) lines.push('套装：' + sets.join(' × '));
    DIM_ARMOR_SLOTS.forEach(function (p) {
      if (armorMods[p].length) lines.push(p + '：' + armorMods[p].join('、'));
    });

    if (artName) {
      lines.push('', '## 神器', '神器：' + artName);
      if (artMods.length) lines.push('模组：' + artMods.join('、'));
    }
    return { md: lines.join('\n'), skip: skip, hasLegGuns: legGuns.length > 0 };
  }

  var api = {
    DIM_SHARE_RE: DIM_SHARE_RE,
    DIM_CLASS: DIM_CLASS,
    DIM_ARMOR_SLOTS: DIM_ARMOR_SLOTS,
    DIM_SKILL_SLOTS: DIM_SKILL_SLOTS,
    DIM_KIND_TO_SLOT: DIM_KIND_TO_SLOT,
    dimSkillSlot: dimSkillSlot,
    parseDimInput: parseDimInput,
    dimToMd: dimToMd,
  };
  if (root) {
    root.__starsideDimImport = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : null)));
/* 配装填表页。

   页面是**与详情页同构的空槽版面**：骨架由 tools/convert-build.py 的 render_new()
   出，类名与详情页完全一样，这里只负责把空槽填成成品格。填完了页面就是成品，
   不另做一份预览。

   两条既有决策保留：
   1. **候选不写进 HTML**——两千条选项写进来就是把词表抄了第二份，由 builds/vocab.js
      建。词表与生成器查的是同一份，所以这里列得出来的名字，生成器一定查得到。
   2. **不做前端校验**——星相与碎片的联动、模组能耗、六维配点都是每季会变的游戏
      规则，写进前端等于把同一套规则写两遍。这一页负责好填，正确性由生成器的闸门兜底。

   候选按 kind 收窄，不按元素页收窄：棱镜把各子职业的技能拼在一起，一套棱镜配装的
   超能可能来自烈日页、手雷来自电弧页（vocab.pick 的 prefer 是偏好不是限制）。
   按页面硬筛会把这些正确的选项藏掉，所以元素页那五个槽只把本分支的排在前面。 */
(function () {
  'use strict';

  /* 源稿的形状（必填项、合集怎么切、套数上限）走 builds/source.js，着色标记的判读走
     admin/dialect.js：填表页、审核台、云函数与构建各自只认同一份。页面上两者排在这一份
     前面；Node 里（check_quality.cjs）按相对路径 require。 */
  var node = typeof module !== 'undefined' && module.exports;
  var B = node ? require('../source.js') : window.starsideSource;
  var D = node ? require('../../admin/dialect.js') : window.starsideDialect;

  /* 自由填写的那几格里，会被读成源稿结构的符号当场去掉，不拒收。
     - 行首的 `#`：源稿里 `# ` 是配装名、`## ` 是分节，写进注解会把一套切成两套或截断
       正文；items.py 着色也整行跳过 `#` 开头的行，构建报「术语没着色」。
     - 不成对的花括号：只有 `{token|…}` 才是着色标记，其余的原样落进页面，
       convert-build.py 的 check() 当场中止。没闭合的开头连 `token|` 一起去掉。
     合法的标记留着：审核台与配装页的编辑遮罩载进来的源稿带着它们。着色不必手写，
     npm run build 第一步的 items.py --normalize 会补。
     at 是光标位置，按它之前去掉了几个字往前挪。 */
  function tidy (text, at) {
    var s = String(text);
    var cut = {};                          // 位置 → 从这里起去掉几个字
    var m;
    var lead = /^[ \t]*#+[ \t]*/gm;
    while ((m = lead.exec(s))) cut[m.index] = m[0].length;
    var open = [];
    D.scan(s).forEach(function (k) {
      if (k.kind === 'open') open.push(k);
      else if (k.kind === 'close') open.pop();
      else if (k.kind !== 'pipe') cut[k.at] = 1;   // 裸的 {，与没有开头对应的 }
    });
    open.forEach(function (o) { cut[o.at] = o.end - o.at; });
    var out = '';
    var pos = at || 0;
    for (var i = 0; i < s.length; i++) {
      if (cut[i]) {
        if (i < at) pos -= Math.min(cut[i], at - i);
        i += cut[i] - 1;
        continue;
      }
      out += s.charAt(i);
    }
    return { text: out, at: pos };
  }

  /* 散文里的着色标记拆成「文字 + 区间」。编辑时框里只放文字，颜色画在叠上去的镜像层
     里（见下方「散文格的着色镜像」）；写回源稿时按区间拼回 {token|…}。区间是
     {a, b, t}：文字里的起止与 token。标记可以嵌套，区间因此要么不相交、要么互相包含。
     不成对（开头没闭合、多出一个 }、裸的 {…}）时整段原样当文字，ok 为 false：那样的
     源稿构建本来就过不去，拆开反倒把坏掉的那一截藏起来。 */
  function unmark (md) {
    var s = String(md);
    var raw = { text: s, spans: [], ok: false };
    var text = '';
    var spans = [];
    var open = [];
    var last = 0;
    var ks = D.scan(s);
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (k.kind === 'pipe') continue;
      if (k.kind === 'bare' || k.kind === 'stray') return raw;
      text += s.slice(last, k.at);
      last = k.end;
      if (k.kind === 'close') {
        var o = open.pop();
        spans.push({ a: o.a, b: text.length, t: o.t });
      } else {
        open.push({ a: text.length, t: k.token });
      }
    }
    if (open.length) return raw;
    return { text: text + s.slice(last), spans: spans, ok: true };
  }

  /* 文字 + 区间拼成一串。open / close 给出每一段的开闭，esc 处理段外的每个字。
     同一位置先闭后开：闭的里头后开的先闭，开的里头包得宽的先开，嵌套因此原样还原；
     空的那一段（{t|}）开完当场闭上。 */
  function weave (text, spans, open, close, esc) {
    var at = {};
    function here (i) { return at[i] || (at[i] = { shut: [], open: [] }); }
    spans.forEach(function (sp, k) {
      var e = { sp: sp, k: k };
      here(sp.a).open.push(e);
      if (sp.b > sp.a) here(sp.b).shut.push(e);
    });
    var out = '';
    for (var i = 0; i <= text.length; i++) {
      var h = at[i];
      if (h) {
        h.shut.sort(function (x, y) { return (y.sp.a - x.sp.a) || (x.k - y.k); })
          .forEach(function (e) { out += close(e.sp.t); });
        h.open.sort(function (x, y) { return (y.sp.b - x.sp.b) || (y.k - x.k); })
          .forEach(function (e) {
            out += open(e.sp.t);
            if (e.sp.b === e.sp.a) out += close(e.sp.t);
          });
      }
      if (i < text.length) out += esc(text.charAt(i));
    }
    return out;
  }

  function remark (text, spans) {
    return weave(text, spans, function (t) { return '{' + t + '|'; },
      function () { return '}'; }, function (c) { return c; });
  }

  /* 一次输入之后区间怎么动：比出改动的那一段，之前的不动、之后的整体平移，碰到改动的
     去掉颜色——改过的词由 npm run build 第一步的 items.py --normalize 重新判。紧贴
     一个词的词尾或词头打字不算碰到它，那个词照旧是原来的颜色。 */
  function shiftSpans (spans, before, after) {
    var n = Math.min(before.length, after.length);
    var p = 0;
    while (p < n && before.charAt(p) === after.charAt(p)) p++;
    var q = 0;
    while (q < n - p
      && before.charAt(before.length - 1 - q) === after.charAt(after.length - 1 - q)) q++;
    var end = before.length - q;
    var d = after.length - before.length;
    var out = [];
    spans.forEach(function (sp) {
      if (sp.b <= p) out.push(sp);
      else if (sp.a >= end) out.push({ a: sp.a + d, b: sp.b + d, t: sp.t });
    });
    return out;
  }

  function copyTitle (md) {
    return String(md).replace(/^#[ \t]+(.+)$/m, function (_, t) {
      var m = /^(.+?) 副本(?: (\d+))?$/.exec(t.trim());
      return '# ' + (m ? m[1] + ' 副本 ' + (m[2] ? Number(m[2]) + 1 : 2) : t.trim() + ' 副本');
    });
  }

  var PREVIEW_SLOT_SEL = '.slot:not(.stats-card):not([id$="sec-4"] .slot-row:not(.lead) > .slot)';

  function syncPreviewRoot (root, on) {
    [].forEach.call(root.querySelectorAll(PREVIEW_SLOT_SEL), function (slot) {
      if (!on) {
        if (slot.dataset.editN) {
          slot.style.setProperty('--n', slot.dataset.editN);
          delete slot.dataset.editN;
        }
        return;
      }
      slot.dataset.editN = slot.style.getPropertyValue('--n');
      var n = slot.querySelectorAll('.cells > li:has(.item:not(.empty))').length;
      if (slot.querySelector('.pair > .spirits .item:not(.empty)')) n += 1;
      slot.style.setProperty('--n', String(n));
    });
    [].forEach.call(root.querySelectorAll('.rig'), function (rig) {
      if (!on) {
        if (rig.dataset.editN) {
          rig.style.setProperty('--n', rig.dataset.editN);
          rig.style.setProperty('--c', rig.dataset.editC);
          delete rig.dataset.editN;
          delete rig.dataset.editC;
        }
        return;
      }
      rig.dataset.editN = rig.style.getPropertyValue('--n');
      rig.dataset.editC = rig.style.getPropertyValue('--c');
      if (rig.classList.contains('ex-rig')) {
        var hasExPerk = !!rig.querySelector('.ex-perks .item:not(.empty)');
        rig.style.setProperty('--n', hasExPerk ? '25' : '15');
        rig.style.setProperty('--c', hasExPerk ? '2' : '1');
      } else {
        var perks = rig.querySelectorAll('.item.perk-cell:not(.empty)').length;
        rig.style.setProperty('--n', String(15 + 10 * perks));
        rig.style.setProperty('--c', String(1 + perks));
      }
    });
  }

  var dimImport = (typeof globalThis !== 'undefined' && globalThis.__starsideDimImport)
    || (typeof window !== 'undefined' && window.__starsideDimImport)
    || null;

  // 页面那一半到此为止。**Node 里只导出规则，不接线**——下面整页都要 DOM。
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      tidy: tidy, unmark: unmark, remark: remark, shiftSpans: shiftSpans, copyTitle: copyTitle,
      syncPreviewRoot: syncPreviewRoot, PREVIEW_SLOT_SEL: PREVIEW_SLOT_SEL,
      DIM_SHARE_RE: dimImport.DIM_SHARE_RE,
      DIM_CLASS: dimImport.DIM_CLASS,
      DIM_ARMOR_SLOTS: dimImport.DIM_ARMOR_SLOTS,
      DIM_SKILL_SLOTS: dimImport.DIM_SKILL_SLOTS,
      DIM_KIND_TO_SLOT: dimImport.DIM_KIND_TO_SLOT,
      dimSkillSlot: dimImport.dimSkillSlot,
      parseDimInput: dimImport.parseDimInput,
      dimToMd: dimImport.dimToMd
    };
  }
  if (typeof document === 'undefined') return;

  var me = document.currentScript;
  var sheet = document.getElementById('sheet');
  var out = document.getElementById('out');
  if (!sheet || !out) return;

  /* 图标路径按站根写。**前缀从 site.css 那个 <link> 上现取**：两页深浅不同
     （builds/new/ 与 builds/new/set/），写死一个会让深的那页整页图标 404。 */
  var cssLink = document.querySelector('link[href$="assets/site.css"]');
  var UP = cssLink ? cssLink.getAttribute('href').replace(/assets\/site\.css$/, '')
    : '../../';

  function init(V) {
  /* 两页共用这一份：#sheet 上带 data-set 的是合集那一页（builds/new/set/）。
     **pen 是「一套配装」那一层的范围**——合集页的页顶另有一层合集自己的输入位，
     resetAll() 与 val() 不能把它们一起清掉。单套页 pen === sheet，行为逐字不变。 */
  var SETS = 'set' in sheet.dataset;
  var pen = sheet.querySelector('.set-body') || sheet;
  var hd = document.getElementById('set-head') || sheet;
  var BRANCH = { 电弧: 'arc', 烈日: 'solar', 虚空: 'void',
                 冰影: 'stasis', 缚丝: 'strand', 棱镜: 'prismatic' };
  var PARTS = ['头盔', '护臂', '胸甲', '腿部', '职业物品'];
  var STATS = ['生命', '近战', '手雷', '超能', '职业', '武器'];
  // 槽位 → 该槽只收哪一类。元素页那一份列表里混着六页的全部条目，超能框因此
  // 曾经列着 99 个碎片；分节名（kind）本来就分得开，按它收一道即可。
  var KIND = { 超能: '超能技能', 手雷: '手雷技能', 近战: '近战技能',
               星相: '星相', 碎片: '碎片', 职业: '分节' };
  var BY_CLASS = { 职业技能: 1, 异域护甲: 1 };   // 候选跟着所选职业走
  var CLASS_ORDER = ['猎人', '泰坦', '术士'];   // 站内每一处都是这个次序
  // 词表里有两类行不是能选进配装的东西，只有点名收掉：
  // kind「分节」是分节标题（三个职业那三条由头部那排 chip 在用，所以不能从词表里
  // 删，只能在这里按槽位挡掉）；「固有 Perk」是职业的先天优势（猎人基础疾跑
  // 8.5 米每秒），写在职业技能那一页上，但不是可选的职业技能。
  var SKIP_NAME = { '固有 Perk': 1 };
  var TIER_CN = ['', '一级', '二级', '三级'];
  var ELEM = { 超能: 1, 手雷: 1, 近战: 1, 星相: 1, 碎片: 1 };
  var state = { 职业: '', 分支: '', 神器: '', 核心: '' };
  /* 合集：每一项是一套的源稿。**切换某一套就是「把当前这一套 write 出来存进
     数组，resetAll，再 importMd 下一套」**——不引入第二套状态模型，页面上永远
     只有一套配装的 DOM。上限 12：游戏内能存 20 套，再多左栏那列比右栏还长，
     而一个角色常用的就五六套。 */
  var MIXED = '多职业';
  var sets = [''];
  var cur = 0;
  /* 每一套的核心：[名字, 图标]。左栏目录那 32px 的图与页顶那 96px 的图都取自
     它——切到每一套时顺手记下，导入时逐套走一遍正好全都有。 */
  var coreOf = [];
  /* 「合集介绍」那一段在合集头部外面自成一节（它是正文不是键值行），按 id 取，
     不跟着 hd 的范围走。 */
  var setWhy = document.getElementById('set-why');
  /* 审核意见：单套页那块落在 #sheet 里，合集页落在 .set-body 外面（整份合集一条），
     pen 与 hd 两个范围都盖不住它，而全页只有这一个，所以按 id 取。 */
  var vbox = document.getElementById('f-verdict');
  var vin = vbox && vbox.querySelector('[data-key="审核意见"]');
  /* 默认收起：投稿的人看不到这一栏。有值就立起来（从详情页「复制配装」粘回来的
     源稿带着它），空着只在审核态才出——审核台载进这一页之后调 review(true)。 */
  var reviewing = false;

  function vval() { return vin ? fieldText(vin).trim() : ''; }

  function showVerdict() { if (vbox) vbox.hidden = !(reviewing || vval()); }

  /* ── 散文格的着色镜像 ───────────────────────────────────────────────
     描述、注解、审核意见、合集介绍四格的源稿带着 {token|…}。框里只放文字，颜色画在
     叠在框上的一层（.ink，不接收点击）里，框自己的字设成透明、只留光标：看上去就是在
     直接改着色后的文字，输入法、撤销与粘贴照旧是原生的。写回源稿时按区间拼回标记
     （fieldText）：没动过的地方逐字还原，所以刚载入的基线与审核台的「改过没有」都
     不会误报；改动碰到的那几个词去掉颜色，交给 npm run build 第一步的
     items.py --normalize 重新补。

     镜像靠 CSS 贴在框上（.ink-box 相对定位，.ink 四边为 0），不按量出来的像素摆：
     截图（shot.js）在另一个宽度下重排克隆体，像素坐标在那里就错位了。字体、内边距与
     边框宽度逐项从框的计算样式抄过去，差一点颜色就落到邻字上。 */
  var INK_KEYS = ['描述', '注解', '审核意见', '合集介绍'];
  var INK_COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing',
    'wordSpacing', 'lineHeight', 'textAlign', 'textIndent', 'tabSize',
    'paddingTop', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'];

  function inkSync(el) {
    var layer = el._ink.layer;
    var cs = getComputedStyle(el);
    INK_COPY.forEach(function (k) { layer.style[k] = cs[k]; });
    // 框出了竖向滚动条时内容区窄一条，镜像的右内边距把这一截补上，折行才对得上。
    var bar = el.offsetParent === null ? 0 : el.offsetWidth - el.clientWidth
      - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    layer.style.paddingRight = parseFloat(cs.paddingRight) + bar + 'px';
    layer.scrollTop = el.scrollTop;
    layer.scrollLeft = el.scrollLeft;
  }

  function inkDraw(el) {
    // 末尾补一个零宽字符：框里以换行结尾时，最后那一空行要占住高度。
    el._ink.layer.innerHTML = weave(el.value, el._ink.spans, function (t) {
      return '<span class="' + t + '">';
    }, function () { return '</span>'; }, esc) + '\u200b';
    inkSync(el);
  }

  function inkInput(e) {
    var el = e.target;
    var ink = el._ink;
    // 组字期间改 value 会打断输入法：只挪区间，等组完那一下 input 再收拾。
    if (!e.isComposing) {
      var clean = tidy(el.value, el.selectionStart);
      if (clean.text !== el.value) {
        el.value = clean.text;
        el.setSelectionRange(clean.at, clean.at);
      }
    }
    ink.spans = shiftSpans(ink.spans, ink.prev, el.value);
    ink.prev = el.value;
    // 粘进来的完整标记收成区间。tidy 之后还在的花括号只剩成对的 {token|…}，
    // 去掉的字都在粘贴那一截里，也就都在光标之前。
    if (!e.isComposing && el.value.indexOf('{') > -1) {
      var got = unmark(remark(el.value, ink.spans));
      if (got.ok) {
        var at = el.selectionStart - (el.value.length - got.text.length);
        el.value = got.text;
        el.setSelectionRange(at, at);
        ink.spans = got.spans;
        ink.prev = got.text;
      }
    }
    inkDraw(el);
  }

  // 往格子里灌一段源稿：着色的那几格拆成文字 + 区间，其余的原样。
  function setField(el, v) {
    if (!el._ink) { el.value = v; return; }
    var got = unmark(v);
    el.value = got.text;
    el._ink.spans = got.spans;
    el._ink.prev = got.text;
    inkDraw(el);
  }

  // 格子里现在是什么源稿：着色的那几格按区间拼回 {token|…}。
  function fieldText(el) { return el._ink ? remark(el.value, el._ink.spans) : el.value; }

  var inked = [].slice.call(document.querySelectorAll(INK_KEYS.map(function (k) {
    return '[data-key="' + k + '"]';
  }).join(', ')));
  inked.forEach(function (el) {
    var box = document.createElement('span');
    box.className = 'ink-box';
    el.parentNode.insertBefore(box, el);
    box.appendChild(el);
    var layer = document.createElement('span');
    layer.className = 'ink';
    layer.setAttribute('aria-hidden', 'true');
    box.appendChild(layer);
    var color = getComputedStyle(el).color;
    layer.style.color = color;
    el.style.color = 'transparent';
    el.style.caretColor = color;
    el.classList.add('inked');
    el._ink = { layer: layer, spans: [], prev: el.value };
    el.addEventListener('input', inkInput);
    el.addEventListener('scroll', function () {
      layer.scrollTop = el.scrollTop;
      layer.scrollLeft = el.scrollLeft;
    });
    inkDraw(el);
  });
  var inkRaf = 0;
  window.addEventListener('resize', function () {
    if (inkRaf) return;
    inkRaf = requestAnimationFrame(function () {
      inkRaf = 0;
      inked.forEach(inkSync);
    });
  });

  var picker = null;
  var bootLoading = null;
  function loadPinyin(cb) {
    if (window.starsidePy) return;
    if (window.starsideBoot && typeof window.starsideBoot.ensurePinyin === 'function') {
      window.starsideBoot.ensurePinyin(cb);
      return;
    }
    var l = document.querySelector('link[href$="assets/site.css"]');
    var bootUrl = l ? l.href.replace('assets/site.css', 'assets/boot.js') : UP + 'assets/boot.js';
    if (!bootLoading) {
      bootLoading = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = bootUrl;
        s.onload = resolve;
        s.onerror = function () {
          if (s.parentNode) s.parentNode.removeChild(s);
          bootLoading = null;
          reject(new Error('载入失败：' + bootUrl));
        };
        document.head.appendChild(s);
      });
    }
    bootLoading.then(function () {
      if (window.starsideBoot && typeof window.starsideBoot.ensurePinyin === 'function') {
        window.starsideBoot.ensurePinyin(cb);
      }
    }).catch(function (err) {
      console.error('拼音引导器载入失败', err);
    });
  }

  var ELEM_CN = { arc: '电弧', solar: '烈日', void: '虚空',
                  stasis: '冰影', strand: '缚丝', prismatic: '棱镜' };
  // 元素的次序取站内那一套（vocab.py 的 ELEM_PAGES、convert-build.py 的 BRANCH
  // 都是这个顺序），不另定一个。
  var ELEM_ORDER = Object.keys(BRANCH).map(function (n) { return 'elements/' + BRANCH[n]; });

  // 切分符号由 vocab.js 带过来（生成器的 vocab.KIND_TAIL），不在这里另写一份：
  // 两处各写一份时，改一处就是七个神器格全部列不出候选，而页面照常渲染、
  // 三道闸门全绿。check_quality.py 的 ArtifactPicker 钉住。
  function bare(kind) { return String(kind || '').split(V.sep)[0].trim(); }

  /* 候选行右下角那一行小字。元素页上的条目标它属于哪个子职业——一个棱镜配装的
     碎片可以来自六页中的任何一页，「碎片」两个字每行重复一遍没有信息量。
     颜色已经把元素说了一遍，但颜色不该独自承担语义，所以这里写成字。
     其余槽位标分节名：武器类别、护甲部位、异域的职业，都是要分辨的信息。 */
  function tag(row) {
    // 神器模组标档位：选择器按神器盘摆成 7 列 × 3 行，那一行小字说的就是「几级」。
    // 分节名（「废墟石板 （异端）」）在这里每行重复一遍没有信息量，神器已经选定了。
    if (row[6]) return TIER_CN[Number(row[6].split(',')[1])] || '';
    var m = /^elements\/([a-z]+)$/.exec(row[2] || '');
    return m && ELEM_CN[m[1]] ? ELEM_CN[m[1]] : bare(row[1]);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 主键跟在名字后面，用这个字符分开。与 tools/migrate.py 的 MARK 同一个。 */
  var MARK = '#';

  /* 异域那一组：枪在左，词条竖排在右。摆得出词条时它占两列，摆不出只有枪一列。
     --n 是行里的份额（枪 15、词条 10），--c 是露出来的列数，两个都是样式表算
     宽度用的；不重算的话，摆出词条的那一组仍按一格宽，枪名竖着折。 */
  function sizeExRig(rig) {
    if (!rig) return;
    var box = rig.querySelector('.ex-perks');
    var on = box && !box.hidden;
    rig.style.setProperty('--n', on ? 25 : 15);
    rig.style.setProperty('--c', on ? 2 : 1);
  }

  /* 职业物品带之灵时那一格横跨两列，这一行因此多要一列。 */
  function sizeArmor(pair) {
    var slot = pair && pair.closest('.slot');
    if (!slot) return;
    var box = pair.querySelector('.spirits');
    slot.style.setProperty('--n', pair.parentNode.children.length + (box && !box.hidden ? 1 : 0));
  }

  /* 候选按栏收窄。data-col 是栏序，落在三处格子上：职业物品的两条之灵、异域枪
     的两栏词条、传说枪的 Perk 1 / Perk 2 / 起源特性。一栏的东西在另一栏上开不
     出来，两格共用一份候选就是让人选出一套游戏里配不出来的枪。 */
  /* 异域的词条格跟着这把枪走：一栏一格，栏数由词表给。**只在选得出来的时候才出
     格子**——141 把里 18 把有得选（可 roll 的零号修订、四选一催化的库尔之影、故我在
     的框架与固有、英勇利刃的催化与核心），其余那些掉落时就钉死了，出一格只会让人
     点开一张挑不出东西的网格。不预填任何一枚：选哪一条是填表人的判断。

     选中与导入两条路都走这一个，否则导入一份写了词条的稿子时盒子还收着，页面上
     只剩一把光杆枪。 */
  function syncExPerks(gun) {
    var box = gun.parentNode.querySelector('.ex-perks');
    if (!box) return;
    var ex = gun.row ? (V.exoticCols || {})[gun.row[0]] : null;
    [].forEach.call(box.querySelectorAll('[data-slot="异域词条"]'), function (c, k) {
      var on = !!ex && !!ex[k];
      // 格子里原先那一枚不在这把枪这一栏里就清掉：换一把同样有词条栏的异域时，
      // 留着它就写出「英勇利刃 | 涡流框架」这种游戏里配不出来的枪。
      if (c.row && !(on && ex[k].some(function (one) { return one[0] === c.row[0]; }))) {
        fill(c, null);
      }
      c.hidden = !on;
    });
    box.hidden = !ex;
    sizeExRig(gun.closest('.rig'));
  }

  function byGun(map, row) {
    if (!map || !row) return null;
    return (row[7] && map[row[7]]) || map[row[0]] || null;
  }

  function syncGunPerks(gun) {
    var rig = gun && gun.closest('.rig');
    if (!rig) return;
    var own = gun.row ? byGun(V.perks, gun.row) : null;
    var all = V.lists[V.slots['Perk']] || [];
    [].forEach.call(rig.querySelectorAll('[data-slot="Perk"]'), function (c) {
      if (!c.row) return;
      var col = Number(c.dataset.col || 0);
      var keep = own && col ? (own[col - 1] || []) : [];
      var ok = gun.row && (!own || !keep.length || keep.some(function (i) {
        return all[i] && all[i][0] === c.row[0];
      }));
      if (!ok) fill(c, null);
    });
    if (!gun.row) {
      var add = rig.querySelector('[data-add="起源特性"]');
      var cell = rig.querySelector('[data-addable="起源特性"]');
      if (add && cell && !cell.hidden) toggleAdd(add);
    }
  }

  /* 一把枪占哪个槽：k 动能、e 能量、h 威能。词表里查不到就回空串，那一把不参与
     挡槽——挡不住好过挡错。 */
  function bucketOf(row) {
    return byGun(V.buckets, row) || '';
  }

  /* 36 条之灵的名字。之灵与职业物品同在「职业金」那一节里，靠这一份分开。 */
  var SPIRIT = null;
  function spiritNames() {
    if (!SPIRIT) {
      SPIRIT = {};
      var all = V.spirits || {};
      Object.keys(all).forEach(function (k) {
        all[k].forEach(function (one) {
          one.forEach(function (n) { SPIRIT[n] = 1; });
        });
      });
    }
    return SPIRIT;
  }

  function narrow(btn, list) {
    var col = Number(btn.dataset.col || 0), slot = btn.dataset.slot;
    if (slot === '异域护甲') {
      // 之灵只在职业物品下面那两格里选：它不是单独穿得上的一件，摆在主格里
      // 会让人把「噬星者之灵」当成一件异域护甲填进去。
      if (!col) {
        var spirit = spiritNames();
        return list.filter(function (r) { return !spirit[r[0]]; });
      }
      var gear = btn.closest('.pair').querySelector('.item.gear');
      var spirits = gear && gear.row ? (V.spirits || {})[gear.row[0]] : null;
      if (!spirits) return [];
      var want = spirits[col - 1] || [];
      return list.filter(function (r) { return want.indexOf(r[0]) > -1; });
    }
    // 三个槽位各装一把枪。异域占了哪个槽，传说那两格就不能再填同一个槽的——
    // 异域选了能量枪，两把传说只剩动能与威能可填。
    if (slot === '传说武器') {
      var used = {};
      var ex = pen.querySelector('[data-slot="异域武器"]');
      used[bucketOf(ex && ex.row)] = 1;
      [].forEach.call(pen.querySelectorAll('[data-slot="传说武器"]'), function (c) {
        if (c !== btn && c.row) used[bucketOf(c.row)] = 1;
      });
      delete used[''];
      return list.filter(function (r) { return !used[bucketOf(r)]; });
    }
    // 套装效果游戏里只配得出两种：同一套的 2 件 + 4 件，或者两套各 2 件。
    // 一格选了 4 件，另一格就只剩同一套的 2 件。
    if (slot === '套装') {
      var mate = [].filter.call(pen.querySelectorAll('[data-slot="套装"]'),
        function (c) { return c !== btn && c.row; })[0];
      if (!mate) return list;
      var set = mate.row[0], four = mate.row[1] === '4 件';
      return list.filter(function (r) {
        if (r[0] === set && r[1] === mate.row[1]) return false;
        return four ? (r[0] === set && r[1] === '2 件')
          : (r[1] === '2 件' || r[0] === set);
      });
    }
    // 神器盘七个插槽各有档位上限（前两个一级、中间三个二级、最后两个三级）：
    // 档位写在词表行的「位置」那一位上（`行,档`），上限写在格子的 data-tier 上。
    if (slot === '神器' && btn.dataset.tier) {
      var cap = Number(btn.dataset.tier);
      return list.filter(function (r) {
        var at = (r[6] || '').split(',')[1];
        return !at || Number(at) <= cap;
      });
    }
    if (slot !== 'Perk' && slot !== '异域词条') return list;
    var rig = btn.closest('.rig');
    var gun = rig && rig.querySelector('.item.gun');
    if (!gun || !gun.row || !col) return list;
    var keep = {};
    if (slot === '异域词条') {
      var ex = (V.exoticCols || {})[gun.row[0]];
      if (!ex) return [];
      // 一栏一条 [名字, 这把枪自己那一枚的主键]。词表里同名的有好几条（故我在的
      // 狼群弹药与加拉尔号角的那一条各是一枚），每个名字只留一行：主键对得上的
      // 那一条，对不上就取第一条。
      return (ex[col - 1] || []).map(function (one) {
        var same = list.filter(function (r) { return r[0] === one[0]; });
        return same.filter(function (r) { return r[7] === one[1]; })[0] || same[0];
      }).filter(Boolean);
    } else {
      var own = byGun(V.perks, gun.row);
      if (!own) return list;
      var all = V.lists[V.slots['Perk']] || [];
      (own[col - 1] || []).forEach(function (i) { if (all[i]) keep[all[i][0]] = 1; });
    }
    var hit = list.filter(function (r) { return keep[r[0]]; });
    return hit.length ? hit : list;
  }

  /* 一个槽位的候选。row = [名字, 分节, 页面, 图标, 着色, 副名]。 */
  function options(slot, kind, unsorted) {
    var all = V.lists[V.slots[slot]] || [];
    var want = kind && kind !== '__art__' ? kind : KIND[slot];
    var hits = all.filter(function (r) {
      if (want) {
        if (bare(r[1]) !== want) return false;
      } else if (r[1] === '分节' || SKIP_NAME[r[0]]) {
        return false;
      }
      // 只挡「另外两个职业的」，不挡「不按职业分的」：异域护甲里还有三件永劫教派
      // 的学派护甲与六条通用词条，谁都能穿；按「不等于本职业就丢」筛会把它们
      // 整批藏掉，而 vocab.pick 明明查得到。
      if (BY_CLASS[slot] && state.职业
          && CLASS_ORDER.indexOf(r[1]) > -1 && r[1] !== state.职业) return false;
      return true;
    });
    if (unsorted) return hits;
    // 排序四层：本分支的一页、元素、族、名字。
    // **同元素排在一块**：一格手雷混着六个元素的三十几枚，按名字排会把同元素的
    // 拆散（电弧、冰影、虚空、电弧、电弧…），扫读时找不着自己那一族。
    // **同族排在一块**：护甲模组一格里混着弹药生成、抗性、稳定瞄准三四个族，
    // 副名就是族名（电弧虹吸的副名是「虹吸」）。
    var mine = ELEM[slot] && state.分支 ? 'elements/' + BRANCH[state.分支] : '';
    hits.sort(function (a, b) {
      // 本分支那一页排最前，其余照旧列出——棱镜的技能本来就散在六页上。
      if (mine) {
        var d = (b[2] === mine) - (a[2] === mine);
        if (d) return d;
      }
      // 神器模组按神器盘的读法排：先一级那一行，再二级、三级。DOM 次序因此与
      // 格子摆出来的次序一致——回车选第一条时，选中的就是眼睛看到的第一格。
      if (a[6] && b[6]) {
        var pa = a[6].split(','), pb = b[6].split(',');
        if (pa[1] !== pb[1]) return pa[1] - pb[1];
        return pa[0] - pb[0];
      }
      // 跟职业绑定的槽位按猎人、泰坦、术士排；其余按元素页的站内次序排。
      var ka = BY_CLASS[slot] ? CLASS_ORDER.indexOf(a[1]) : ELEM_ORDER.indexOf(a[2]);
      var kb = BY_CLASS[slot] ? CLASS_ORDER.indexOf(b[1]) : ELEM_ORDER.indexOf(b[2]);
      if (ka !== kb && ka > -1 && kb > -1) return ka - kb;
      var fa = a[5] || '', fb = b[5] || '';
      if (fa !== fb) return fa.localeCompare(fb, 'zh-Hans');
      return a[0].localeCompare(b[0], 'zh-Hans');
    });
    return hits;
  }

  /* 七件神器走自己那份列表（tools/artifacts.json 蒸馏来的），带本体的真图。
     不再从模组的分节名反查——那样只得到七个名字，选择器里是七个素格子。 */
  function artifacts() {
    return (V.lists['神器本体'] || []).slice().sort(function (a, b) {
      return a[0].localeCompare(b[0], 'zh-Hans');
    });
  }

  /* 成品格的内容：与详情页 item() 出的那一份逐字同形。 */
  function body(row, slot, size, label) {
    var img = row[3] ? '<img src="' + UP + row[3] + '" alt="" width="' + size
      + '" height="' + size + '" loading="lazy">' : '';
    // label 换掉显示的名字，行仍是查出来那一条：元素那一格查的是分支页上「那个
    // 职业」的分节图，显示的却该是分支名。与生成器 item(label=) 同一个约定。
    var shown = label || row[0];
    var nm = row[4] ? '<span class="' + row[4] + '">' + esc(shown) + '</span>'
      : esc(shown);
    var sub = row[5] ? '<span class="sub">' + esc(row[5]) + '</span>' : '';
    var pc = slot === '套装' ? '<span class="pc">' + esc(row[1]) + '</span>' : '';
    return img + '<span class="nm">' + nm + sub + pc + '</span>';
  }

  /* 身份那两格是镜像，不是选择器：职业与分支由页头那两排 chip 定，这里照着显示。
     详情页在铭牌与正文各出一次，填表页因此也出两次，两页仍然同构。
     元素那一格没有自己的图——站内没有单画一套分支图，用的是分支页上「那个职业」
     的分节图，一枚图同时编码职业与元素（虚空页的猎人那枚就是猎人形 + 虚空色）。 */
  function rowOf(slot, ok) {
    return (V.lists[V.slots[slot]] || []).filter(ok)[0];
  }

  function tail() { return SETS ? val('标签') : val('强度'); }

  function mirror() {
    var cls = state.职业, br = state.分支;
    var self = cls && rowOf('职业', function (r) {
      return r[0] === cls && r[1] === '分节';
    });
    put('职业', self, '');
    put('元素', cls && br && rowOf('元素', function (r) {
      return r[0] === cls && r[1] === '分节' && r[2] === 'elements/' + BRANCH[br];
    }), br);
    // 页头的铭牌与详情页同形：职业图 + 职业 · 分支。它照着下面那两格显示，
    // 两样都选定才成句，只选了一样时仍写提示——半句「术士 ·」读不出缺什么。
    var id = pen.querySelector('[data-mirror="铭牌"]');
    id.innerHTML = cls && br
      ? (self && self[3] ? '<img src="' + UP + self[3] + '" alt="" width="32" '
        + 'height="32">' : '') + esc(cls) + ' · <span class="el-' + BRANCH[br]
        + '">' + esc(br) + '</span>'
        // 末位逐段跟上详情页：单套那一页写强度，合集里的每一套写标签
        // （强度是整份合集的，写在页顶那条铭牌上）。
        + (tail() ? ' · ' + esc(tail()) : '')
      : '<span class="hint">在下方「职业」区域选择职业与元素</span>';
  }

  function put(name, row, label) {
    var el = pen.querySelector('[data-mirror="' + name + '"]');
    if (!el) return;
    el.classList.toggle('empty', !row);
    el.innerHTML = row ? body(row, name, 32, label)
      : '<span class="nm">' + name + '</span>';
  }

  /* 元素那一格列六个分支：站内没有单画一套分支图，用的是分支页上「那个职业」的
     分节图，所以候选是当前职业在六页上的那六条，显示的名字换成分支名。 */
  /* 分支色是 #sheet 上的一个类，预览态也是。整句覆盖 className 会把另一个抹掉。 */
  function setBranch(br) {
    Object.keys(BRANCH).forEach(function (n) {
      sheet.classList.remove('b-' + BRANCH[n]);
    });
    if (br) sheet.classList.add('b-' + BRANCH[br]);
  }

  function branches() {
    return Object.keys(BRANCH).map(function (n) {
      return rowOf('元素', function (r) {
        return r[0] === state.职业 && r[1] === '分节'
          && r[2] === 'elements/' + BRANCH[n];
      });
    }).filter(Boolean);
  }

  /* 核心的候选：本页已经配好的每一件东西，按页面次序去重。没有图的（位移技能）
     不列——核心就是页首那枚 96px 的图。 */
  function coreList() {
    var seen = {};
    return [].filter.call(pen.querySelectorAll('button.item'), function (c) {
      // **神器本身不算。**它也是一枚 button.item（摆在面板标题位上），但站内没有
      // 它的资料页，核心那枚 96px 图查不到——生成器的 page_items() 因此不收它，
      // 位移技能被排除是同一个理由。这里漏掉这一道，填表页就能选出一个生成器
      // 认不得的核心，投稿过审、落盘之后卡住整次构建。
      if (c.dataset.kind === '__art__') return false;
      if (!c.row || !c.row[3] || seen[c.row[0]]) return false;
      seen[c.row[0]] = 1;
      return true;
    }).map(function (c) { return c.row; });
  }

  function iconSize(btn) {
    // 神器选择器落在面板标题位上，图与详情页标题里那枚 .gl-img 同为 32px。
    if (btn.closest('h3')) return 32;
    if (btn.classList.contains('perk-cell')) return 24;
    return /\b(gun|gear|set)\b/.test(btn.className) ? 56 : 32;
  }

  function fill(btn, row) {
    btn.row = row || null;
    if (!row) {
      btn.classList.add('empty');
      btn.innerHTML = '<span class="nm">' + esc(btn.dataset.label || '+') + '</span>';
    } else {
      btn.classList.remove('empty');
      btn.innerHTML = body(row, btn.dataset.slot, iconSize(btn));
    }
    mark(btn, row);
  }

  /* 悬停详情认的是 data-d，值是「页面\t名字\t分节」——与生成器写在详情页格子上
     的那一个同形，面板那一份实现（builds/tip.js）因此不必认识行与槽位。 */
  function mark(el, row) {
    if (row && row[2]) el.dataset.d = row[2] + '\t' + row[0] + '\t' + row[1];
    else delete el.dataset.d;
  }

  // 候选要先有前提时给的那一句，与 open() 里 wait 的三个分支一一对应。
  // 核心是大多数人第一个点的格子，而它只列本页已经配好的东西，空着时不说
  // 这一句就是一个没有理由的空格网。
  var MISS = {
    元素: '请先选择职业',
    神器: '请先选择神器',
    核心: '请先填写装备，核心从已填写的装备中选择',
  };

  /* 选择器整行展开在它那一行下面：一格只有一百来像素宽，图标网格塞不进去。 */
  function close() {
    if (!picker) return;
    var owner = picker.owner;
    // 面板可能正挂在选择器的末栏上，跟着一起摘掉就成了指着不在的父节点的孤儿。
    if (window.starsideTip) window.starsideTip.hide();
    picker.remove();
    picker = null;
    if (owner) owner.setAttribute('aria-expanded', 'false');
  }

  function open(btn) {
    var slot = btn.dataset.slot, kind = btn.dataset.kind || '';
    var same = picker && picker.owner === btn;
    close();
    if (same) return;

    // 异域的词条两处都有：格子里那几条在异域武器详解页，可 roll 的那一列在武器
    // PERK 页。并起来再按这把枪自己的名单收，见 narrow()。
    var list = kind === '__art__' ? artifacts()
      : slot === '核心' ? coreList()
      : slot === '元素' ? branches()
      : slot === '异域词条' ? options('异域词条', '异域词条').concat(options('Perk', '武器 PERK'))
      : options(slot, kind);
    list = narrow(btn, list);
    // 神器模组按所选那一件限定。没选之前不列——七件神器各 21 枚，混在一起是
    // 147 条，且它们在神器盘上的位置一件一套，摆出来会七枚叠在同一格。
    // 这三格的候选都要先有前提：神器模组按所选那一件收，元素按所选职业收
    //（用的是分支页上「那个职业」的分节图），核心只列本页已经配好的东西。
    // 没有前提时给一句话，不给一个空格网；那句话在 MISS 一处定义。
    var wait = (slot === '神器' && kind !== '__art__' && !state.神器)
      || (slot === '元素' && !state.职业)
      || (slot === '核心' && !list.length);

    var box = document.createElement('div');
    box.className = 'picker';
    box.owner = btn;

    var bar = document.createElement('div');
    bar.className = 'picker-bar';
    var find = document.createElement('input');
    find.type = 'search';
    find.className = 'tool-search';
    find.placeholder = '搜索' + (kind === '__art__' ? '神器' : slot);
    find.setAttribute('aria-label', '搜索' + slot);
    var count = document.createElement('p');
    count.className = 'tool-count';
    count.setAttribute('role', 'status');
    var clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'op';
    clear.textContent = '清空';
    clear.addEventListener('click', function () { pickOne(btn, null); });
    bar.appendChild(find);
    bar.appendChild(count);
    bar.appendChild(clear);

    var grid = document.createElement('ul');
    grid.className = 'picker-grid';

    function onPyReady() { if (find.value) draw(find.value); }
    find.addEventListener('focus', function () { if (!window.starsidePy) loadPinyin(onPyReady); });
    find.addEventListener('input', function () { if (!window.starsidePy) loadPinyin(onPyReady); });

    // 按空格分词后取 AND，与 app.js 的 matches() 同一条规则：输「电弧 虹吸」要
    // 命中「电弧虹吸」。这一页不引 app.js——它 66% 的分支（折线图、全站搜索、
    // 轮换轮盘）只服务另外五个页面，为一个匹配函数多下 20 KB 不值。
    function draw(q) {
      var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      var py = window.starsidePy;
      var hits = list.filter(function (r) {
        if (!terms.length) return true;
        var hay = (r[0] + ' ' + r[1]).toLowerCase();
        for (var i = 0; i < terms.length; i++) {
          if (hay.indexOf(terms[i]) === -1
              && !(py && (py.hit(r[0], [terms[i]]) || (r[5] && py.hit(r[5], [terms[i]]))))) {
            return false;
          }
        }
        return true;
      });
      var legBuckets = {};
      if (slot === '异域武器') {
        [].forEach.call(pen.querySelectorAll('[data-slot="传说武器"]'), function (c) {
          if (c.row) legBuckets[bucketOf(c.row)] = 1;
        });
        delete legBuckets[''];
      }
      // 神器模组照神器盘摆：列是神器那七行，纵向是一/二/三级，位置由词表的 pos 给。
      // **搜出来的结果不摆**——一次只剩两三条时，21 格里空 18 格比排成一行更难看。
      // 位置在一件神器之内才唯一，所以还要求这一批全是同一件神器的，不然会叠格。
      var one = hits.length && hits.every(function (r) {
        return r[6] && bare(r[1]) === bare(hits[0][1]);
      });
      var pan = !q && hits.length > 1 && one;
      grid.classList.toggle('art', pan);
      grid.textContent = '';
      if (wait) {
        count.textContent = MISS[slot];
        box.setAttribute('data-miss', '');
        return;
      }
      hits.slice(0, 240).forEach(function (r) {
        var li = document.createElement('li');
        if (pan) {
          var at = r[6].split(',');
          li.style.gridColumn = Number(at[0]) + 1;
          li.style.gridRow = at[1];
        }
        var b = document.createElement('button');
        b.type = 'button';
        b.className = btn.className.replace(/\bempty\b/, '').trim();
        // 元素那一格的行是「某职业在某元素页上的分节」，名字要显示成分支名；
        // 那时右下角再标一遍元素就成了同一个词说两遍。
        var el = slot === '元素' ? tag(r) : '';
        var kd = tag(r) + (legBuckets[bucketOf(r)] ? ' · 顶替同槽传说' : '');
        b.innerHTML = body(r, slot, iconSize(btn), el)
          + (el ? '' : '<span class="kd">' + esc(kd) + '</span>');
        b.row = r;
        mark(b, r);          // 悬停详情认的是 data-d，与成品格同形
        b.addEventListener('click', function () { pickOne(btn, r); });
        li.appendChild(b);
        grid.appendChild(li);
      });
      count.textContent = hits.length + ' 条'
        + (hits.length > 240 ? '，列出前 240' : '');
      box.toggleAttribute('data-miss', !hits.length);
    }

    // 组字期间不筛：拼音字母筛不出结果，而组字中每次输入都会重画最多 240 格。
    var ime = false;
    find.addEventListener('input', function (e) { if (!ime && !e.isComposing) draw(find.value.trim()); });
    find.addEventListener('compositionstart', function () { ime = true; });
    find.addEventListener('compositionend', function () { ime = false; draw(find.value.trim()); });
    find.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { close(); btn.focus(); }
      if (e.key === 'Enter') {
        e.preventDefault();
        var first = grid.querySelector('button');
        if (first) first.click();
      }
    });
    draw('');
    box.appendChild(bar);
    box.appendChild(grid);
    // 核心那一格在页头里，不在任何 .slot-row / .block 下面
    // 选择器整行展开在它那一行下面。**.one-head 要在这张名单里**：合集里每一套
    // 的核心格挂在那一层，三个都 closest 不到时这里拿到 null，点一下静默什么
    // 也不发生。
    (btn.closest('.slot-row') || btn.closest('.block') || btn.closest('.one-head')
      || btn.closest('.build-head'))
      .insertAdjacentElement('afterend', box);
    picker = box;
    btn.setAttribute('aria-expanded', 'true');
    find.focus();
  }

  /* 选中一条（row 为 null 即清空这一格）。职业、元素、核心三格不走 fill()：
     它们的显示由 state 算出来，画由 mirror() 与 syncCore() 各自一处负责。 */
  function pickOne(btn, row) {
    var slot = btn.dataset.slot;
    if (slot === '职业' || slot === '元素') {
      state[slot === '职业' ? '职业' : '分支'] =
        row ? (slot === '职业' ? row[0] : tag(row)) : '';
      if (slot === '元素') {
        setBranch(state.分支);
      } else {
        // 职业一换，跟职业绑定的两个槽的候选变了，留着旧的会前后矛盾；元素那一格
        // 用的也是这个职业的分节图，由 mirror() 按新职业重画。
        [].forEach.call(pen.querySelectorAll(
          '[data-slot="职业技能"],[data-slot="异域护甲"]'), function (c) {
          if (c.row) fill(c, null);
        });
      }
      mirror();
      close();
      write();
      btn.focus();
      return;
    }
    if (slot === '核心') {
      state.核心 = row ? row[0] : '';
      close();
      write();
      btn.focus();
      return;
    }
    if (btn.dataset.kind === '__art__') {
      state.神器 = row ? row[0] : '';
      // 神器一换，七个模组的候选跟着重建——「电介质」在加密数据盘与废墟石板下
      // 各有一条，留着旧的会拼出一份生成器认不得的源稿。
      mods().forEach(function (m) {
        m.dataset.kind = state.神器;
        if (m.row) fill(m, null);
      });
    }
    fill(btn, row);
    // 异域职业物品一件装备带两条之灵，各从自己那一栏里开，所以选中它时把下面
    // 那两个槽放出来，选别的异域时收回并清空。
    if (slot === '异域护甲' && !btn.dataset.col) {
      var box = btn.parentNode.querySelector('.spirits');
      var on = !!row && !!(V.spirits || {})[row[0]];
      if (box) {
        if (!on) [].forEach.call(box.querySelectorAll('[data-col]'), function (c) {
          if (c.row) fill(c, null);
        });
        box.hidden = !on;
        sizeArmor(btn.parentNode);
      }
    }
    if (slot === '异域武器') {
      syncExPerks(btn);
      // 三个槽位各装一把：异域占了哪个槽，传说那两格里同槽的那一把就配不出来了。
      var took = bucketOf(row);
      if (took) {
        [].forEach.call(pen.querySelectorAll('[data-slot="传说武器"]'), function (c) {
          if (c.row && bucketOf(c.row) === took) {
            fill(c, null);
            syncGunPerks(c);
          }
        });
      }
    }
    if (slot === '传说武器') {
      syncGunPerks(btn);
    }
    if (!state.核心 && row && row[3] && btn.dataset.kind !== '__art__'
        && (slot === '异域护甲' || slot === '异域武器' || slot === '超能' || slot === '传说武器')) {
      state.核心 = row[0];
    }
    // 4 件套在游戏里同时给 2 件效果，所以选了 4 件就把同一套的 2 件补进另一格。
    // 另一格里配不出来的先清掉：两套各 2 件、同一套 2 件 + 4 件，只有这两种成立。
    if (btn.dataset.slot === '套装' && row) {
      var other = [].filter.call(pen.querySelectorAll('[data-slot="套装"]'),
        function (c) { return c !== btn; })[0];
      var clash = other && other.row && (row[1] === '4 件'
        ? !(other.row[0] === row[0] && other.row[1] === '2 件')
        : other.row[1] === '4 件' && other.row[0] !== row[0]);
      if (clash) fill(other, null);
      if (other && !other.row && row[1] === '4 件') {
        var two = options('套装').filter(function (r) {
          return r[0] === row[0] && r[1] === '2 件';
        })[0];
        if (two) fill(other, two);
      }
    }
    close();
    write();
    btn.focus();
  }

  /* 三栏 chip，值汇到同一段里的隐藏 input 上——源稿那几行仍是顿号连起来的一串，
     val() 照旧按 data-key 读一个 .value。取值路径只有这一条。

     data-single 那两栏（场景、强度）一次只选一个：按下时先把同栏的其余弹起来。
     **data-co 是它的唯一豁免**：容器上列着的那几个值彼此之间可以同时按下（raid
     与地牢——两处的敌人、机制与配装取舍高度重合，同一套两边都能打是常态）。
     豁免写在容器上而不是这里的一个 if：markup.py 那张表改了，这里自动跟着改。 */
  function toggleTag(c) {
    var set = c.parentNode, on = c.getAttribute('aria-pressed') !== 'true';
    if (on && set.hasAttribute('data-single')) {
      var co = (set.dataset.co || '').split('\t').filter(Boolean);
      var keep = co.indexOf(c.textContent) >= 0;
      [].forEach.call(set.querySelectorAll('button'), function (b) {
        if (!(keep && co.indexOf(b.textContent) >= 0)) {
          b.setAttribute('aria-pressed', 'false');
        }
      });
    }
    c.setAttribute('aria-pressed', String(on));
    sumTags(set.parentNode);
    scopeTags();
    write();
  }

  /* 标签那一栏的取值随场景变（markup.SCENE_TAGS）。**映射表不在这里**：生成器
     把每一枚标签能用在哪些场景写成它自己的 data-for，这里只按当前场景显示与
     隐藏。加一个场景、给某个场景换一套标签，都只改 markup.py 那一张表。

     藏起来的那几枚要一并弹起来：场景从 raid 换到 PVP 之后，「输出」还按着的话
     它会照旧汇进隐藏 input，写出一份 tags_of() 当场报错的源稿。

     合集的场景写在页顶、标签写在每一套上，所以场景从整篇文档里找，不限本段。 */
  function scopeTags() {
    var box = document.querySelector('input[data-key="场景"]');
    var now = box ? box.value.split('、').filter(Boolean) : [];
    [].forEach.call(document.querySelectorAll('.tagset[data-scoped]'), function (set) {
      [].forEach.call(set.querySelectorAll('button'), function (b) {
        var owners = (b.dataset.for || '').split('\t');
        var live = now.some(function (x) { return owners.indexOf(x) >= 0; });
        b.hidden = !live;
        if (!live) b.setAttribute('aria-pressed', 'false');
      });
      sumTags(set.parentNode);
    });
  }

  /* 一栏 chip 的选中项汇进同段的隐藏 input。选与导入两处共用。 */
  function sumTags(facet) {
    facet.querySelector('input[type="hidden"]').value =
      [].filter.call(facet.querySelectorAll('.tagset > button'), function (b) {
        return b.getAttribute('aria-pressed') === 'true';
      }).map(function (b) { return b.textContent; }).join('、');
  }

  /* 六维一格的写法。四个预设，值即源稿里的记法：不限 ~、至少 80+、指定 80、
     区间 150～200。四个词都是两个字，chip 排出来一样宽。
     **这张表只在这里定义一次**——生成器只出空格子，写法是纯 UI。 */
  var STAT_MODES = [['~', '不限'], ['+', '至少'], ['=', '指定'], ['-', '区间']];

  function clampStat(raw) {
    var s = (raw || '').trim();
    if (!s) return '';
    var n = parseInt(s, 10);
    return isNaN(n) ? '' : String(Math.max(0, Math.min(200, n)));
  }

  function statText(btn) {
    var mode = btn.dataset.mode || '~';
    var a = clampStat(btn.dataset.a), b = clampStat(btn.dataset.b);
    if (mode === '~' || !a) return '~';
    if (mode === '+') return a + '+';
    if (mode === '=') return a;
    if (!b) return '~';                  // 只填了下限就还不成一个区间
    var na = +a, nb = +b;
    return (na <= nb ? a + '～' + b : b + '～' + a);
  }

  function paintStat(btn) {
    btn.querySelector('.val').textContent = statText(btn);
  }

  /* 六维的选择器：四个写法 chip + 一到两个数值框，与别处「点空槽 → 就地展开」
     同一套动作。摆进格子里要三倍宽，摆进选择器里格子就还是详情页那个尺寸。 */
  function openStat(btn) {
    var same = picker && picker.owner === btn;
    close();
    if (same) return;

    var box = document.createElement('div');
    box.className = 'picker stat-picker';
    box.owner = btn;
    var bar = document.createElement('div');
    bar.className = 'picker-bar';

    var name = document.createElement('p');
    name.className = 'tool-count';
    name.textContent = btn.dataset.stat;
    bar.appendChild(name);

    var nums = [];
    function sync() {
      [].forEach.call(bar.querySelectorAll('.toggle'), function (c) {
        c.setAttribute('aria-pressed', String(c.dataset.mode === btn.dataset.mode));
      });
      var range = btn.dataset.mode === '-';
      nums[0].hidden = btn.dataset.mode === '~';
      nums[0].placeholder = range ? '下限' : '0–200';
      nums[0].setAttribute('aria-label', btn.dataset.stat + (range ? ' 下限' : ' 数值'));
      nums[1].hidden = !range;
      nums[1].placeholder = '上限';
      paintStat(btn);
      write();
    }

    STAT_MODES.forEach(function (m) {
      var c = document.createElement('button');
      c.type = 'button';
      c.className = 'toggle';
      c.dataset.mode = m[0];
      c.textContent = m[1];
      c.addEventListener('click', function () {
        btn.dataset.mode = m[0];
        sync();
        if (!nums[0].hidden) nums[0].focus();
      });
      bar.appendChild(c);
    });

    ['a', 'b'].forEach(function (key, i) {
      var n = document.createElement('input');
      n.type = 'number';
      n.min = '0';
      n.max = '200';
      n.className = 'stat-num';
      n.value = btn.dataset[key] || '';
      n.setAttribute('aria-label', btn.dataset.stat + (i ? ' 上限' : ' 数值'));
      n.addEventListener('input', function () {
        btn.dataset[key] = n.value;
        sync();
      });
      n.addEventListener('change', function () {
        var c = clampStat(n.value);
        n.value = c;
        btn.dataset[key] = c;
        sync();
      });
      nums.push(n);
      bar.appendChild(n);
    });

    sync();
    box.appendChild(bar);
    (btn.closest('.slot-row') || btn.closest('.block'))
      .insertAdjacentElement('afterend', box);
    picker = box;
    btn.setAttribute('aria-expanded', 'true');
    (nums[0].hidden ? bar.querySelector('.toggle') : nums[0]).focus();
  }

  /* --n 是面板的格子列数兼行内份额，--c 是 rig 露出来的格数（样式表拿它算
     flex-basis 里那份固定开销）。格数一变两个都要跟着改，不然行内的份额与实际
     格数对不上。面板按露出来的格数算，--n 与 --c 同值；rig 按格子的档次加权
     （枪 15、Perk 10），与生成器 rig_of() 同一套权重——枪在组内占 1.5 个单位，
     15∶10 才与它成比例。 */
  function resize(host) {
    var rig = host.classList.contains('rig');
    var live = [].slice.call(host.querySelectorAll(rig ? '.item' : '.cells > li'))
      .filter(function (c) { return !c.hidden; });
    var n = live.length;
    if (rig) {
      var guns = live.filter(function (c) { return c.classList.contains('gun'); }).length;
      n = guns * 15 + (live.length - guns) * 10;
    }
    host.style.setProperty('--n', Math.max(1, n));
    host.style.setProperty('--c', Math.max(1, live.length));
  }

  /* 收起的格子由一枚按钮叫出来。按钮的 data-add 与格子的 data-addable 对上——
     不按槽位名找，因为起源特性与 Perk 同属一个槽位，只是 kind 不同。 */
  function toggleAdd(btn) {
    var host = btn.closest('.slot, .rig');
    var cell = host.querySelector('[data-addable="' + btn.dataset.add + '"]');
    var show = cell.hidden;
    cell.hidden = !show;
    // 收起就清空：留着一个看不见的值，生成的源稿里会凭空多一项。
    if (!show) fill(cell.matches('button') ? cell : cell.querySelector('button.item'), null);
    btn.textContent = (show ? '－' : '＋') + btn.textContent.slice(1);
    resize(host);
  }

  function setCount(panel, n) {
    var box = panel.querySelector('.slot-count');
    var cells = [].slice.call(panel.querySelectorAll('.cells > li'));
    n = Math.min(cells.length, Math.max(0, n));
    cells.forEach(function (c, i) {
      // 收起就清空：留着一个看不见的值，生成的源稿里会凭空多一项。
      if (i >= n && !c.hidden) fill(c.querySelector('button.item'), null);
      c.hidden = i >= n;
    });
    if (box) {
      box.querySelector('b').textContent = n;
      limits(box, n, cells.length);
    }
    resize(panel);
  }

  function bump(btn) {
    var panel = btn.closest('.slot');
    var now = [].filter.call(panel.querySelectorAll('.cells > li'), function (c) {
      return !c.hidden;
    }).length;
    setCount(panel, now + Number(btn.dataset.step));
    write();
  }

  function limits(box, n, max) {
    [].forEach.call(box.querySelectorAll('button'), function (b) {
      b.disabled = Number(b.dataset.step) < 0 ? n === 0 : n === max;
    });
  }

  function mods() {
    return [].slice.call(pen.querySelectorAll(
      '#sec-3 [data-slot="神器"]:not([data-kind="__art__"])'));
  }

  /* 核心是本页配过的任一件东西，页首那一格自己就是选择器。选中的东西被清掉时
     核心跟着落空——每次重算源稿都对一遍，不留一枚指向空气的图。 */
  var coreArt = document.getElementById('f-core-art');

  function syncCore() {
    var hit = coreList().filter(function (r) { return r[0] === state.核心; })[0];
    if (!hit) state.核心 = '';
    if (SETS) coreOf[cur] = hit ? [hit[0], hit[3]] : null;
    // 合集页顶那枚 96px 图由各套核心拼成阶梯拼贴（coreMosaic），单套的核心仍在 .one-head 里。
    if (!coreArt) return;
    var px = coreArt.dataset.size || '96';
    coreArt.innerHTML = hit
      ? '<img src="' + UP + hit[3] + '" alt="" width="' + px + '" height="' + px + '">'
      : '<span class="nm">核心</span>';
    coreArt.classList.toggle('empty', !hit);
  }


  /* ── 从源稿导入 ──────────────────────────────────────────────────────
     write() 的逆。**认得出的填上，认不出的整条跳过并报出来**：一份源稿可能是
     上个赛季写的，某件装备站内改了名或下了架，那时把能填的填上比整份拒掉有用。
     报出来的那几条要写清是哪一格的哪个名字，不然填的人不知道该去补哪里。 */
  var LIST_SLOTS = ['超能', '手雷', '近战', '职业技能', '移动', '星相', '碎片'];

  /* 取一个分节的正文，到下一个 `## ` 或文末为止。注解排在最后、一刀切到底就行；
     审核意见排在最前，后面还跟着别的分节，所以要有边界。 */
  function sectionOf(text, name) {
    var m = new RegExp('\\n## ' + name + '[ \t]*\\n([\\s\\S]*?)(?=\\n## |$)')
      .exec(text.replace(/\r\n/g, '\n'));
    return m ? m[1].trim() : '';
  }

  function parseMd(text) {
    var body = text.replace(/\r\n/g, '\n'), notes = '';
    var cut = body.indexOf('\n## 注解');
    if (cut > -1) {
      notes = body.slice(cut).replace(/^\n## 注解\s*/, '').trim();
      body = body.slice(0, cut);
    }
    // 审核意见那一节里写的「某某：如何」不是头部键，收键之前先摘掉。
    var vd = sectionOf(body, '审核意见');
    var vcut = body.indexOf('\n## 审核意见');
    if (vcut > -1) {
      var rest = body.slice(vcut + 1).indexOf('\n## ');
      body = body.slice(0, vcut) + (rest < 0 ? '' : body.slice(vcut + 1 + rest));
    }
    var title = /^#[ \t]+(.+)$/m.exec(body);
    var head = {};
    body.split('\n').forEach(function (line) {
      // 键里不许有分隔符与井号：正文里的「｜」与标题行都不是键值行
      var m = /^([^：#|｜]{1,8})：(.*)$/.exec(line.trim());
      if (m) (head[m[1].trim()] = head[m[1].trim()] || []).push(m[2].trim());
    });
    return { name: title ? title[1].trim() : '', head: head, notes: notes,
      verdict: vd };
  }

  /* 标签栏回填：先全部松开再按下要的那几个。**要先松开**——合集页顶那一层
     不归 resetAll() 管，不松开就会把上一份合集按过的挡在那里。 */
  function pressTags(scope, key, list, skip) {
    var box = scope.querySelector('input[data-key="' + key + '"]');
    if (!box) return;
    var all = [].slice.call(box.parentNode.querySelectorAll('.tagset > button'));
    all.forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
    list.forEach(function (t) {
      /* 藏起来的那几枚不算数：导进一份「场景 PVP + 标签 输出」的稿子时，那枚
         「输出」按下去也提交不出去（tags_of() 会拦），报进 skip 让审的人看见。 */
      var b = all.filter(function (x) { return x.textContent === t && !x.hidden; })[0];
      if (b) b.setAttribute('aria-pressed', 'true');
      else skip.push(key + '：' + t);
    });
    sumTags(box.parentNode);
  }

  function resetAll() {
    [].forEach.call(pen.querySelectorAll('button.item'), function (c) {
      if (c.row) fill(c, null);
    });
    [].forEach.call(pen.querySelectorAll('[data-key]'), function (i) { setField(i, ''); });
    [].forEach.call(pen.querySelectorAll('.tagset > button'), function (b) {
      b.setAttribute('aria-pressed', 'false');
    });
    scopeTags();
    [].forEach.call(pen.querySelectorAll('button.stat'), function (b) {
      b.dataset.mode = '~';
      b.dataset.a = '';
      b.dataset.b = '';
      paintStat(b);
    });
    // 收放与格数也要复位：不复位会留下一个空着的「移动」格（按钮还写着「－ 移动」）
    // 与停在上一份配装那个数的碎片计数。
    [].forEach.call(pen.querySelectorAll('[data-add]'), function (b) {
      var cell = b.closest('.slot, .rig')
        .querySelector('[data-addable="' + b.dataset.add + '"]');
      if (cell && !cell.hidden) toggleAdd(b);
    });
    [].forEach.call(pen.querySelectorAll('.slot-count'), function (box) {
      setCount(box.closest('.slot'), Number(box.dataset.n));
    });
    // 之灵那两格与异域枪的两格词条都是自动收放的，收回去之后行与组的格数
    // 跟着复位——不复位会留下一行按四列排的护甲与一组按两列排的异域枪。
    [].forEach.call(pen.querySelectorAll('.spirits'), function (box) {
      box.hidden = true;
      sizeArmor(box.parentNode);
    });
    [].forEach.call(pen.querySelectorAll('.ex-perks'), function (box) {
      [].forEach.call(box.querySelectorAll('[data-slot="异域词条"]'), function (c) {
        c.hidden = true;
      });
      box.hidden = true;
      sizeExRig(box.closest('.rig'));
    });
    state.职业 = state.分支 = state.神器 = state.核心 = '';
    mods().forEach(function (m) { m.dataset.kind = ''; });
    setBranch('');
    mirror();
  }

  function importMd(text) {
    var got = parseMd(text), skip = [];
    var one = function (k) { return (got.head[k] || [''])[0].trim(); };
    var many = function (k) {
      return one(k).split('、').map(function (x) { return x.trim(); }).filter(Boolean);
    };
    function set(key, v) {
      var el = pen.querySelector('[data-key="' + key + '"]');
      if (el) setField(el, v || '');
    }
    /* 源稿的一段 → 词表那一行。**写了主键就只按主键查**：同名不同物（故我在的
       狼群弹药与加拉尔号角的那一条）按名字查会查到先登记的那一条上去。 */
    function rowOfName(slot, kind, name) {
      var l = slot === '元素' ? branches() : options(slot, kind);
      var at = name.indexOf(MARK);
      if (at > -1) {
        // **按主键查，分节只当偏好不当限制**：棱镜页上的星相挂在职业那一节下
        //（「猎人」），按 kind 硬收会把它们整批挡掉；可同一枚神器模组又挂在好几件
        // 神器下、档位各不相同（群敌飞梭在好奇之器上是一级、在女王兰香炉上是三级），
        // 这时要取所选那一件神器下的那一条。
        // 再按名字收一道：一枚主键在一个槽位里不一定只有一条（护甲模组的变体与它
        // 那一族的复合行、一套护甲的站内名与来源名）。两道都是偏好，与生成器的
        // vocab.by_key() 同一条——导入落到哪一条，导出就写回哪一条。
        var key = name.slice(at + 1), label = name.slice(0, at);
        var all = slot === '元素' ? l : (V.lists[V.slots[slot]] || []);
        var hits = all.filter(function (r) { return r[7] === key; });
        [function (r) { return kind && bare(r[1]) === kind; },
         function (r) { return r[0] === label; }].forEach(function (keep) {
          var got = hits.filter(keep);
          if (got.length) hits = got;
        });
        return hits[0];
      }
      return l.filter(function (r) { return r[0] === name; })[0];
    }
    /* 收起的格子先放出来再填：留着 hidden 的格子有值，源稿里会凭空多一项。 */
    function reveal(cell) {
      // 之灵与异域词条那几格住在一个平时收着的盒子里：只放开格子、盒子照旧藏着，
      // 页面上就是一件光杆装备。
      var box = cell.closest('.spirits, .ex-perks');
      if (box && box.hidden) {
        box.hidden = false;
        if (box.classList.contains('spirits')) sizeArmor(box.parentNode);
        else sizeExRig(box.closest('.rig'));
      }
      var li = cell.closest('li');
      if (!cell.hidden && !(li && li.hidden)) return;
      var mark = cell.dataset.addable || (li && li.dataset.addable);
      var add = mark && cell.closest('.slot, .rig')
        .querySelector('[data-add="' + mark + '"]');
      if (add) toggleAdd(add);
      else { cell.hidden = false; if (li) li.hidden = false; }
    }
    function put(slot, kind, name, cell) {
      if (!cell) { skip.push(slot + '：' + name); return; }
      var row = rowOfName(slot, kind, name);
      if (!row) { skip.push(slot + '：' + name); return; }
      reveal(cell);
      fill(cell, row);
    }
    function cells(sel, scope) {
      return [].slice.call((scope || pen).querySelectorAll(sel));
    }

    resetAll();
    set('配装名', got.name);
    set('描述', one('描述'));
    set('推荐人', one('推荐人'));
    /* **合集页不在这里碰它**：整份合集一条审核意见，写在合集头部；importMd() 在
       那一页是逐套跑的，成员块里没有这一键，跟着写就是切一套清一次。 */
    if (!SETS) {
      if (vin) setField(vin, got.verdict);
      showVerdict();
      grow();
    }
    // 源稿的「推荐人：」可以写多行，这一页只有一个输入位。多出来的报出来——
    // 闷声丢掉等于把署名弄没了，而粘回去的人看不出少了谁。
    (got.head['推荐人'] || []).slice(1).forEach(function (x) {
      skip.push('推荐人：' + x);
    });
    set('注解', got.notes);

    // 身份先定：跟职业绑定的两个槽按它收候选，分支决定候选的排序与整页强调色。
    var cls = one('职业').split(MARK)[0];
    if (cls && CLASS_ORDER.indexOf(cls) > -1) state.职业 = cls;
    else if (cls) skip.push('职业：' + cls);
    var br = one('分支');
    if (br && BRANCH[br]) { state.分支 = br; setBranch(br); }
    else if (br) skip.push('分支：' + br);
    mirror();

    LIST_SLOTS.forEach(function (slot) {
      var want = many(slot);
      if (!want.length) return;
      var cs = cells('[data-slot="' + slot + '"]');
      if (slot === '碎片' && cs[0]) setCount(cs[0].closest('.slot'), want.length);
      want.forEach(function (n, i) { put(slot, KIND[slot] || '', n, cs[i]); });
    });

    var gun = one('异域武器');
    if (gun) {
      var exSeg = gun.split('|');
      var exCell = cells('[data-slot="异域武器"]')[0];
      put('异域武器', '', exSeg[0].trim(), exCell);
      if (exCell) syncExPerks(exCell);
      var exPcs = cells('[data-slot="异域词条"]', exCell && exCell.parentNode);
      (exSeg[1] || '').split('、').map(function (x) { return x.trim(); })
        .filter(Boolean).forEach(function (pk, k) { put('异域词条', '', pk, exPcs[k]); });
    }

    // 传说武器一行一把，Perk 跟在竖线后面；第三项是起源特性，它那一格默认收起。
    var rigs = cells('#sec-2 .rig').slice(1);   // 第一组是异域，上面已经填过
    (got.head['传说武器'] || []).forEach(function (line, i) {
      var seg = line.split('|');
      var name = seg[0].trim();
      if (!rigs[i]) { skip.push('传说武器：' + name); return; }
      put('传说武器', '', name, cells('[data-slot="传说武器"]', rigs[i])[0]);
      var pcs = cells('[data-slot="Perk"]', rigs[i]);
      (seg[1] || '').split('、').map(function (x) { return x.trim(); })
        .filter(Boolean).forEach(function (pk, k) {
          put('Perk', pcs[k] ? pcs[k].dataset.kind : '', pk, pcs[k]);
        });
    });

    var armor = cells('[data-slot="异域护甲"]');
    many('异域护甲').forEach(function (n, i) { put('异域护甲', '', n, armor[i]); });

    var setCells = cells('[data-slot="套装"]');
    one('套装').split('×').map(function (x) { return x.trim(); }).filter(Boolean)
      .forEach(function (seg, i) {
        var m = /^(.+?)\s*([24])\s*件$/.exec(seg);
        if (!m) { skip.push('套装：' + seg); return; }
        put('套装', m[2] + ' 件', m[1].trim(), setCells[i]);
      });

    PARTS.forEach(function (part) {
      var cs = cells('[data-kind="' + part + '"]');
      many(part).forEach(function (n, i) { put('护甲模组', part, n, cs[i]); });
    });

    // 神器先定：七个模组的候选按它收，「电介质」在两件神器下各有一条。
    var art = one('神器');
    if (art) {
      var head = pen.querySelector('[data-kind="__art__"]');
      var row = artifacts().filter(function (r) { return r[0] === art; })[0];
      if (row) {
        state.神器 = art;
        fill(head, row);
        mods().forEach(function (m) { m.dataset.kind = art; });
        // 按档位上限落格：源稿只记「选了哪几枚」，不记插在哪一格，而七个插槽
        // 各有上限（前两个一级、中间三个二级、最后两个三级）。一枚模组落进
        // 它档位允许的第一个空格；高档的先落，免得低档的把后面那几格占掉。
        var ms = mods(), used = [];
        many('模组').map(function (n) {
          var r = rowOfName('神器', art, n);
          return { n: n, t: r && r[6] ? Number(r[6].split(',')[1]) : 1 };
        }).sort(function (a, b) { return b.t - a.t; }).forEach(function (m) {
          var at = -1;
          for (var k = ms.length - 1; k >= 0; k--) {
            if (!used[k] && Number(ms[k].dataset.tier || 3) >= m.t) { at = k; }
          }
          if (at < 0) { skip.push('神器：' + m.n + '（七个插槽放不下这一档）'); return; }
          used[at] = true;
          put('神器', art, m.n, ms[at]);
        });
      } else {
        skip.push('神器：' + art);
      }
    }

    var statCells = Object.create(null);
    [].forEach.call(pen.querySelectorAll('.stat[data-stat]'), function (el) {
      if (el.dataset.stat) statCells[el.dataset.stat] = el;
    });
    one('六维').split('｜').map(function (x) { return x.trim(); }).filter(Boolean)
      .forEach(function (seg) {
        var m = /^(\S+)\s*(.*)$/.exec(seg);
        var cell = m && Object.prototype.hasOwnProperty.call(statCells, m[1]) ? statCells[m[1]] : null;
        if (!cell) { skip.push('六维：' + seg); return; }
        var v = (m[2] || '~').trim(), hit;
        if (v === '~' || v === '') cell.dataset.mode = '~';
        else if ((hit = /^(\d+)\+$/.exec(v))) { cell.dataset.mode = '+'; cell.dataset.a = clampStat(hit[1]); }
        else if ((hit = /^(\d+)\s*[～~-]\s*(\d+)$/.exec(v))) {
          cell.dataset.mode = '-';
          cell.dataset.a = clampStat(hit[1]);
          cell.dataset.b = clampStat(hit[2]);
        } else if ((hit = /^(\d+)$/.exec(v))) { cell.dataset.mode = '='; cell.dataset.a = clampStat(hit[1]); }
        else { skip.push('六维：' + seg); return; }
        paintStat(cell);
      });

    /* 场景先按下，标签才知道自己该不该显形——两栏的顺序在这里是有意义的。 */
    ['强度', '场景', '标签'].forEach(function (key) {
      if (key === '标签') scopeTags();
      pressTags(pen, key, many(key), skip);
    });
    scopeTags();
    // 强度进了铭牌，回填之后要重画一次。
    mirror();

    // 核心最后定：它必须是上面已经填进去的某一件，前面没填上就落不了。
    var core = one('核心');
    if (core) {
      if (coreList().some(function (r) { return r[0] === core; })) state.核心 = core;
      else skip.push('核心：' + core);
    }

    write();
    grow();
    return skip;
  }

  /* 合集的导入：`# ` 切块，首块是合集头部，其余每块一套。**逐套都导一遍再回到
     第一套**——认不出的那几条要一次报全，等切过去才冒出来的话，审的人以为这一份
     干净。报出来的每条前面标着是第几套。 */
  function importSet(text) {
    var parts = text.replace(/\r\n/g, '\n').trim().split(/\n(?=# )/);
    var skip = [];
    // 头部的键只从第一个 `## ` 之前取：「合集介绍」那段散文里凑巧写出的
    // 「X：Y」不是键。
    var got = parseMd(parts[0].split('\n## ')[0]);
    var one = function (k) { return (got.head[k] || [''])[0].trim(); };
    function put(key, v) {
      var el = hd.querySelector('[data-key="' + key + '"]');
      if (el) setField(el, v || '');
    }
    put('合集名', got.name);
    put('推荐人', one('推荐人'));
    put('描述', one('描述'));
    if (vin) setField(vin, sectionOf(parts[0], '审核意见'));
    showVerdict();
    grow();
    var why = /\n## 合集介绍\s*([\s\S]*)$/.exec(parts[0]);
    if (setWhy) setField(setWhy, why ? why[1].trim() : '');

    ['强度', '场景'].forEach(function (key) {
      pressTags(hd, key, one(key).split('、').map(function (x) { return x.trim(); })
        .filter(Boolean), skip);
    });
    scopeTags();

    sets = parts.slice(1);
    if (!sets.length) sets = [''];
    coreOf = [];
    var per = [];
    for (var i = sets.length - 1; i >= 0; i--) {
      cur = i;
      per[i] = loadOne(sets[i]);
    }
    per.forEach(function (list, n) {
      (list || []).forEach(function (t) { skip.push('第 ' + (n + 1) + ' 套 · ' + t); });
    });
    return skip;
  }
  /* ── 源稿 ──────────────────────────────────────────────────────────
     输出格式与 convert-build.py 认的源稿逐字一致，空的那一行整行不写
     （源稿的约定就是「留空即整行删掉」，不写占位符）。 */
  /* 更新时间不给输入框：填表人写的日期只会是「今天」，那台机器自己知道。 */
  function today() {
    var d = new Date(Date.now() + 8 * 3600e3);
    return d.getUTCFullYear() + '.' + (d.getUTCMonth() + 1) + '.' + d.getUTCDate();
  }

  /* scope 省略即「当前这一套」。合集页的页顶那几个输入位与成员的重名
     （两处都有「描述」），所以那一侧要显式传 hd。 */
  function val(key, scope) {
    var el = (scope || pen).querySelector('[data-key="' + key + '"]');
    return el ? fieldText(el).trim() : '';
  }

  function keyOf(md, k) {
    var m = new RegExp('^' + k + '：(.*)$', 'm').exec(md || '');
    return m ? m[1].trim() : '';
  }

  function nameOf(md) {
    var m = /^#[ \t]+(.+)$/m.exec(md || '');
    return m ? m[1].trim() : '';
  }

  function picked(sel, scope) {
    return [].slice.call((scope || pen).querySelectorAll(sel))
      .filter(function (c) { return c.row; });
  }

  /* 源稿里该写的名字。同名不同来源页时补一个分节括注——站内「隐士」既是冲锋枪
     也是融合步枪，只写名字生成器分不出该链哪一条，当场中止。判据与 vocab.pick
     一致：同名且来源页不同才算撞车，同页同名是同一件东西的几档，取哪条都落在
     同一页同一节。

     **元素页上的同名条目不补括注**：那一族由 vocab.pick 的 prefer（配装的分支）
     挑，而 prefer 只会是某个 elements/ 页。给棱镜配装的「地狱火」写上「（星相）」
     反倒把它钉到烈日页去——括注在 prefer 之前收窄。 */
  /* 写进源稿的那一段：`名字#主键`。**主键是唯一真相**，生成器按它查表；名字留作
     显示与人读 diff，站内改名不牵动源稿。位移技能站内没有资料页条目，没有主键
     可写，照旧只写名字。 */
  function srcName(cell) {
    var row = cell.row;
    return row[7] ? row[0] + MARK + row[7] : row[0];
  }

  /* 只有名字在手时补上主键（职业那一格的值由 state 算出来，不挂 .row）。 */
  function withKey(slot, kind, name) {
    var hit = options(slot, kind).filter(function (r) { return r[0] === name; })[0];
    return hit && hit[7] ? name + MARK + hit[7] : name;
  }

  function joined(sel, scope) {
    return picked(sel, scope).map(srcName).join('、');
  }

  function line(key, value) { return value ? key + '：' + value + '\n' : ''; }
  function always(name, value) { return name + '：' + value + '\n'; }

  /* 审核意见是一个分节，不是头部键：头部键的值只能占一行，而这一段与注解一样
     想写多长写多长、能分段。排在最前——它是对整套配装的判词，读者在页顶就该
     看见，源稿里也照这个顺序。 */
  function verdictBlock() {
    var v = vval();
    return v ? '\n## 审核意见\n\n' + v + '\n' : '';
  }

  /* 三种头部，键不是同一组：合集头部没有分支与标签（每套一个），成员块没有
     推荐人、更新与强度（整份一个）。`## 职业` 以下那一大段两边逐字相同，
     所以只有头部分家，正文共用 slotsMd()。 */
  function soloHead() {
    var md = '# ' + (val('配装名') || '配装名称') + '\n\n';
    md += line('推荐人', val('推荐人'));
    md += line('描述', val('描述'));
    md += line('更新', today());
    md += line('场景', val('场景'));
    md += line('标签', val('标签'));
    md += line('分支', state.分支);
    md += line('强度', val('强度'));
    md += line('核心', state.核心);
    md += verdictBlock();
    return md;
  }

  function oneHead() {
    var md = '# ' + (val('配装名') || '配装名称') + '\n\n';
    md += line('描述', val('描述'));
    md += line('标签', val('标签'));
    md += line('分支', state.分支);
    md += line('核心', state.核心);
    return md;
  }

  /* 合集头部。页顶那枚 96px 的图由各套核心拼成阶梯拼贴，不另给合集级核心选择器。 */
  function setHead() {
    var md = '# ' + (val('合集名', hd) || '合集名称') + '\n\n';
    md += '合集：是\n';
    md += line('推荐人', val('推荐人', hd));
    md += line('描述', val('描述', hd));
    md += line('更新', today());
    md += line('场景', val('场景', hd));
    md += line('强度', val('强度', hd));
    md += verdictBlock();
    var why = setWhy ? fieldText(setWhy).trim() : '';
    if (why) md += '\n## 合集介绍\n\n' + why + '\n';
    return md;
  }

  function slotsMd() {
    var md = '\n## 职业\n\n';
    // 职业那一格的值由 state 算出来，不挂 .row，所以主键从候选里现查一次。
    md += line('职业', state.职业 ? withKey('职业', '分节', state.职业) : '');
    // 这三行构建要求在场、值可以空：「超能：」后面没东西就是这一套没有超能（多职业
    // 配装常见）。空着也照写，别的槽空着就不写，构建把缺行当空。
    md += always('超能', joined('[data-slot="超能"]'));
    md += always('星相', joined('[data-slot="星相"]'));
    md += always('碎片', joined('[data-slot="碎片"]'));
    md += line('手雷', joined('[data-slot="手雷"]'));
    md += line('近战', joined('[data-slot="近战"]'));
    md += line('移动', joined('[data-slot="移动"]'));
    md += line('职业技能', joined('[data-slot="职业技能"]'));

    md += '\n## 武器\n\n';
    var exRig = pen.querySelector('#sec-2 .rig');
    var exGun = picked('[data-slot="异域武器"]', exRig)[0];
    if (exGun) {
      var exPerks = joined('[data-slot="异域词条"]', exRig);
      md += '异域武器：' + srcName(exGun) + (exPerks ? ' | ' + exPerks : '') + '\n';
    }
    [].forEach.call(pen.querySelectorAll('#sec-2 .rig'), function (rig) {
      var gun = picked('[data-slot="传说武器"]', rig)[0];
      if (!gun) return;
      var perks = joined('[data-slot="Perk"]', rig);
      md += '传说武器：' + srcName(gun) + (perks ? ' | ' + perks : '') + '\n';
    });

    md += '\n## 护甲\n\n';
    md += line('异域护甲', joined('[data-slot="异域护甲"]'));
    // 套装的件数就在所选那一条的分节名上（词表里「玻璃拱顶」2 件与 4 件是两条）。
    // 2 件排在 4 件前面：同一套的两条效果，游戏里就是这个读法。
    md += line('套装', picked('[data-slot="套装"]').sort(function (a, b) {
      return a.row[1].localeCompare(b.row[1]);
    }).map(function (c) {
      return srcName(c) + ' ' + c.row[1];
    }).join(' × '));
    PARTS.forEach(function (part) {
      md += line(part, joined('[data-kind="' + part + '"]'));
    });

    md += '\n## 神器\n\n';
    md += line('神器', state.神器);
    md += line('模组', mods().filter(function (m) { return m.row; })
      .map(srcName).join('、'));

    md += '\n## 六维\n\n';
    md += '六维：' + STATS.map(function (s) {
      return s + ' ' + statText(pen.querySelector('.stat[data-stat="' + s + '"]'));
    }).join(' ｜ ') + '\n';

    if (val('注解')) md += '\n## 注解\n\n' + val('注解') + '\n';
    return md;
  }

  function oneMd() { return (SETS ? oneHead() : soloHead()) + slotsMd(); }

  function write() {
    syncCore();
    if (!SETS) { out.value = oneMd(); return; }
    sets[cur] = oneMd();
    out.value = setHead() + '\n' + sets.join('\n');
    setMirror();
    tabs();
  }

  /* 左栏那列目录按已填的那几套现建：套数可变，写进 HTML 就得出满上限再收起来，
     而这里没有「上限即版面」那个约束（碎片那六格有）。 */
  /* 合集页顶：96px 的核心图与「职业 · N 套 · 强度」那条铭牌，都是镜子。
     与详情页逐段同形——那一页页顶就是这两样加推荐者。 */
  function img(path, px) {
    return '<img src="' + UP + path + '" alt="" width="' + px + '" height="' + px + '">';
  }

  function setMirror() {
    // 页顶那枚图是各套核心拼出来的，最多四枚，与生成器的 core_mosaic() 同形。
    var tiles = [];
    coreOf.forEach(function (c) {
      if (c && c[1] && tiles.length < 4 && tiles.indexOf(c[1]) < 0) tiles.push(c[1]);
    });
    var box = document.getElementById('f-set-core');
    if (box) {
      box.innerHTML = !tiles.length ? '<span class="nm">核心</span>'
        : tiles.length === 1 ? img(tiles[0], 96)
          : '<span class="core-mosaic" style="--sz:96px;--tile:45px">'
            + tiles.map(function (t) { return img(t, 45); }).join('') + '</span>';
      box.classList.toggle('empty', !tiles.length);
    }
    var id = document.querySelector('[data-mirror="合集铭牌"]');
    if (!id) return;
    var who = [];
    sets.forEach(function (md) {
      var c = keyOf(md, '职业').split(MARK)[0];
      if (c && who.indexOf(c) < 0) who.push(c);
    });
    who.sort(function (a, b) { return CLASS_ORDER.indexOf(a) - CLASS_ORDER.indexOf(b); });
    var cls = who.length === 1 ? who[0] : who.length ? MIXED : '';
    var self = cls && rowOf('职业', function (r) {
      return r[0] === cls && r[1] === '分节';
    });
    id.innerHTML = cls
      ? (self && self[3] ? '<img src="' + UP + self[3] + '" alt="" width="32" '
        + 'height="32">' : '') + esc(cls) + ' · ' + sets.length + ' 套'
        + (val('强度', hd) ? ' · ' + esc(val('强度', hd)) : '')
      : '<span class="hint">职业与元素在各套内选择</span>';
  }

  function tabs() {
    var box = document.getElementById('set-tabs');
    if (!box) return;
    document.getElementById('set-n').textContent = sets.length + ' 套';
    box.textContent = '';
    sets.forEach(function (md, i) {
      var li = document.createElement('li');
      li.className = 'b-' + (BRANCH[keyOf(md, '分支')] || '');
      // 拖一行改顺序；只剩一套时没有顺序可改。
      if (sets.length > 1) { li.draggable = true; li.dataset.at = i; }
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.go = i;
      if (coreOf[i] && coreOf[i][1]) {
        var img = document.createElement('img');
        img.src = UP + coreOf[i][1];
        img.alt = '';
        img.width = img.height = 32;
        b.appendChild(img);
      }
      // 一行三列：图 / 职业·元素 / 名字·标签。**职业与元素单占中间那一列**，
      // 挤进副名那一行时 208px 的目录只剩得下一个标签。
      var br = keyOf(md, '分支');
      var who = document.createElement('i');
      who.className = 'who';
      who.textContent = keyOf(md, '职业').split(MARK)[0];
      var elm = document.createElement('em');
      if (BRANCH[br]) elm.className = 'el-' + BRANCH[br];
      elm.textContent = br;
      who.appendChild(elm);
      b.appendChild(who);
      var nm = document.createElement('b');
      nm.textContent = nameOf(md) || '未命名';     // 序号由 CSS 的计数器给
      var sub = document.createElement('span');
      sub.textContent = keyOf(md, '标签');
      if (i === cur) b.setAttribute('aria-current', 'true');
      if (sets.length > 1) b.title = '拖动改顺序，或 Alt+↑／↓';
      b.appendChild(nm);
      b.appendChild(sub);
      li.appendChild(b);
      // 只剩一套时不给叉：删掉它就不是合集了。
      if (sets.length > 1) {
        var x = document.createElement('button');
        x.type = 'button';
        x.className = 'set-drop';
        x.dataset.drop = i;
        x.textContent = '×';
        x.setAttribute('aria-label', '移除第 ' + (i + 1) + ' 套');
        li.appendChild(x);
      }
      box.appendChild(li);
    });
    ['set-copy', 'set-add'].forEach(function (k) {
      var btn = sheet.querySelector('[data-' + k + ']');
      if (btn) btn.disabled = sets.length >= B.SET_MAX;
    });
  }

  /* 把一套源稿灌进页面。认不出的整条跳过并报出来，与单套那一页同一条约定。 */
  function loadOne(md) {
    var inPrev = sheet.classList.contains('preview');
    if (inPrev) syncPreviewCols(false);
    var res = [];
    if (md) res = importMd(md);
    else {
      resetAll();
      write();
      grow();
    }
    if (inPrev) syncPreviewCols(true);
    return res;
  }

  function goTo(j) {
    if (j === cur || j < 0 || j >= sets.length) return;
    sets[cur] = oneMd();
    cur = j;
    loadOne(sets[j]);
  }

  function addSet(copy) {
    if (sets.length >= B.SET_MAX) return;
    sets[cur] = oneMd();
    var md = copy ? copyTitle(sets[cur]) : '';
    sets.splice(cur + 1, 0, md);
    coreOf.splice(cur + 1, 0, copy ? coreOf[cur] : null);
    cur += 1;
    loadOne(md);
  }

  /* 把第 j 套挪到第 k 位。**先把当前这一套存回数组再动它**，与 dropSet 同一条；
     正在编辑的那一套跟着它自己走，不跟着位置走。 */
  function moveSet(j, k) {
    if (j === k || j < 0 || k < 0 || j >= sets.length || k >= sets.length) return;
    sets[cur] = oneMd();
    sets.splice(k, 0, sets.splice(j, 1)[0]);
    coreOf.splice(k, 0, coreOf.splice(j, 1)[0]);
    if (cur === j) cur = k;
    else if (j < cur && k >= cur) cur -= 1;
    else if (j > cur && k <= cur) cur += 1;
    write();
  }

  /* 左栏目录拖动改顺序。落点按指针在那一行的上半还是下半定：上半插到它前面，
     下半插到它后面，与常见的拖放列表同一种读法。 */
  (function () {
    var box = document.getElementById('set-tabs');
    if (!box) return;
    var from = -1;
    function clear() {
      [].forEach.call(box.querySelectorAll('.drop-before, .drop-after, .dragging'),
        function (li) { li.classList.remove('drop-before', 'drop-after', 'dragging'); });
    }
    box.addEventListener('dragstart', function (e) {
      var li = e.target.closest('li[data-at]');
      if (!li) return;
      from = Number(li.dataset.at);
      li.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(from));
    });
    box.addEventListener('dragover', function (e) {
      var li = e.target.closest('li[data-at]');
      if (!li || from < 0) return;
      e.preventDefault();
      var r = li.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      [].forEach.call(box.querySelectorAll('.drop-before, .drop-after'), function (x) {
        if (x !== li) x.classList.remove('drop-before', 'drop-after');
      });
      li.classList.toggle('drop-after', after);
      li.classList.toggle('drop-before', !after);
    });
    box.addEventListener('drop', function (e) {
      var li = e.target.closest('li[data-at]');
      if (!li || from < 0) return;
      e.preventDefault();
      var to = Number(li.dataset.at), after = li.classList.contains('drop-after');
      // 插到它后面时，目标位置要扣掉被拿走的那一格。
      var k = after ? (from < to ? to : to + 1) : (from < to ? to - 1 : to);
      clear();
      moveSet(from, k);
      from = -1;
    });
    box.addEventListener('dragend', function () { clear(); from = -1; });
    // 键盘：焦点在某一行上时 Alt+↑／↓ 挪一格，焦点跟着那一行走。
    box.addEventListener('keydown', function (e) {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      var go = e.target.closest('[data-go]');
      if (!go) return;
      e.preventDefault();
      var j = Number(go.dataset.go), k = j + (e.key === 'ArrowUp' ? -1 : 1);
      moveSet(j, k);
      var again = box.querySelector('[data-go="' + Math.max(0, Math.min(k, sets.length - 1)) + '"]');
      if (again) again.focus();
    });
  }());

  /* 移除第 j 套，不限于正在编辑的那一套：要删的多半是别的那一条。
     **先把当前这一套存回数组再动它**，不然正在编辑的改动会随这一刀丢掉。 */
  function dropSet(j) {
    if (sets.length <= 1) return;      // 只剩一套就不是合集了
    sets[cur] = oneMd();
    sets.splice(j, 1);
    coreOf.splice(j, 1);
    if (j === cur) {
      cur = Math.min(cur, sets.length - 1);
      loadOne(sets[cur]);
      return;
    }
    if (cur > j) cur -= 1;
    write();
  }

  sheet.addEventListener('click', function (e) {
    var go = e.target.closest('[data-go]');
    if (go) { goTo(Number(go.dataset.go)); return; }
    var drop = e.target.closest('[data-drop]');
    if (drop) { dropSet(Number(drop.dataset.drop)); return; }
    var act = e.target.closest('[data-set-copy],[data-set-add]');
    if (act) { addSet('setCopy' in act.dataset); return; }
    var add = e.target.closest('[data-add]');
    if (add) { toggleAdd(add); write(); return; }
    var step = e.target.closest('[data-step]');
    if (step) { bump(step); return; }
    var tag = e.target.closest('.tagset > button');
    if (tag) { toggleTag(tag); return; }
    var stat = e.target.closest('button.stat');
    if (stat) { openStat(stat); return; }
    var btn = e.target.closest('button.item');
    if (btn && !btn.closest('.picker')) { open(btn); return; }
    if (!e.target.closest('.picker') && !btn) close();
  });

  function fieldChanged(e) {
    var t = e.target;
    if (!t.matches('[data-key]')) return;
    // 组字期间改 value 会打断输入法，等组完那一下 input 再收拾。
    if (e.type === 'input' && !e.isComposing
        && (t.tagName === 'TEXTAREA' || t.type === 'text')) {
      var clean = tidy(t.value, t.selectionStart);
      if (clean.text !== t.value) {
        t.value = clean.text;
        t.setSelectionRange(clean.at, clean.at);
      }
    }
    write();
  }
  sheet.addEventListener('input', fieldChanged);
  sheet.addEventListener('change', fieldChanged);
  document.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') close();
  });

  // 空槽的占位文字要留住：清空之后还得写回去
  [].forEach.call(pen.querySelectorAll('button.item.empty'), function (b) {
    b.dataset.label = b.textContent.trim();
    b.setAttribute('aria-expanded', 'false');
  });

  [].forEach.call(pen.querySelectorAll('.slot-count'), function (box) {
    var cells = box.closest('.slot').querySelectorAll('.cells > li');
    box.dataset.n = box.querySelector('b').textContent;   // 导入前复位到这个数
    limits(box, Number(box.dataset.n), cells.length);
  });

  document.getElementById('copy').addEventListener('click', function () {
    var tip = document.getElementById('copy-tip');
    out.select();
    // file:// 与非安全上下文下 navigator.clipboard 是 undefined。
    // 不吞掉：文本已经选中了，把「自己按一下」说出来，别让人以为复制成功了。
    if (!navigator.clipboard) { tip.textContent = '已选中，按 ⌘C 复制'; return; }
    navigator.clipboard.writeText(out.value).then(function () {
      tip.textContent = '已复制';
      setTimeout(function () { tip.textContent = ''; }, 1600);
    }, function (err) {
      tip.textContent = '复制失败（' + err.name + '），已选中，按 ⌘C';
    });
  });

  /* 投稿：把配装文本发进后端的待审队列，审核在线上做（/admin/）。

     **同一套配装重投会改写待审的那一条，不堆第二份**——判据是名字、推荐人、职业、
     属性与核心五项一致，由后端算，前端不必知道。所以这枚按钮可以随便按第二次；
     那一套要是已经上站，这一次就当成更新，审的人同意后覆盖过去。
     发不出去就把原因写在提示位上，不留一个「投稿中…」挂着。 */

  function focusMissing(lack) {
    if (sheet.classList.contains('preview')) preview.click();
    var item = lack.filter(function (x) { return !x.startsWith('两套填齐的配装'); })[0] || lack[0];
    var m = /^第 (\d+) 套的(.+)$/.exec(item);
    if (m) {
      var idx = Number(m[1]) - 1;
      if (SETS && idx !== cur && idx >= 0 && idx < sets.length) goTo(idx);
      item = m[2].split('、')[0];
    }
    var map = {
      名字: SETS ? '[data-key="合集名"]' : '[data-key="配装名"]',
      名称: '[data-key="配装名"]',
      使用场景: '.set-body [data-key="描述"]',
      推荐人: '[data-key="推荐人"]',
      场景: '.tagset:has(+ input[data-key="场景"]) > button',
      强度: '.tagset:has(+ input[data-key="强度"]) > button',
      职业: '[data-slot="职业"]',
      属性: '[data-slot="元素"]',
      核心: '#f-core-art',
    };
    var sel = item.startsWith('两套填齐的配装') ? '[data-set-add]' : map[item];
    var el = sel && document.querySelector(sel);
    if (!el) return;
    if (el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el.focus) el.focus({ preventScroll: true });
  }

  var send = document.getElementById('send');
  send.addEventListener('click', function () {
    var tip = document.getElementById('copy-tip');
    var md = out.value;
    var lack = B.lacking(md);
    if (lack.length) {
      tip.textContent = '尚未填写：' + lack.join('、') + '，补齐后再投稿';
      focusMissing(lack);
      return;
    }
    send.disabled = true;
    tip.textContent = '投稿中…';
    fetch(send.dataset.api, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 'sub', md: md })
    }).then(function (r) { return r.json(); }).then(function (s) {
      send.disabled = false;
      if (s.error) { tip.textContent = '投稿失败：' + s.error; return; }
      tip.textContent = s.dup ? '已更新此前投稿的同一套配装' : '投稿成功，等待审核';
    }, function (err) {
      send.disabled = false;
      tip.textContent = '投稿失败：' + err;
    });
  });

  /* 预览：给 #sheet 加一个类，把空槽、控件与源稿那一节收起来，剩下的就是成品。
     **不另建一套 DOM**——两套 DOM 会让版面改一处得改两遍。 */
  /* 注解越写越长，textarea 不会自己长高，写到第五行就看不见了。高度按内容算：
     **先把 height 归零再读 scrollHeight**，不归零时 scrollHeight 永远不小于当前
     高度，框只会长不会缩。box-sizing 全局是 border-box，scrollHeight 含内边距，
     直接拿来当高度即可。 */
  var notes = pen.querySelector('textarea[data-key="注解"]');

  function fit(t) {
    if (!t || t.offsetParent === null) return;
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 'px';
  }

  /* 审核意见与注解同一条：想写多长写多长，框跟着内容长。 */
  function grow() { fit(notes); fit(vin); }

  notes.addEventListener('input', grow);
  if (vin) vin.addEventListener('input', grow);

  function syncPreviewCols(on) { syncPreviewRoot(sheet, on); }

  var preview = document.getElementById('preview');
  preview.addEventListener('click', function () {
    close();
    var on = sheet.classList.toggle('preview');
    syncPreviewCols(on);
    inked.forEach(inkSync);          // 预览态把框的左内边距收成 0，镜像跟着换
    preview.textContent = on ? '退出预览' : '预览配装';
    preview.setAttribute('aria-pressed', String(on));
    if (on) window.scrollTo(0, 0);
  });

  /* ── DIM 反向导入 ──────────────────────────────────────────────────────── */
  function parseDimInput(raw) {
    if (!dimImport) throw new Error('缺少 DIM 导入模块');
    return dimImport.parseDimInput(raw);
  }
  function dimToMd(loadout) {
    if (!dimImport) throw new Error('缺少 DIM 导入模块');
    return dimImport.dimToMd(loadout, V);
  }

  /* ── 导入浮层（支持本站配装文本与 DIM 分享链接） ─────────────────────────── */
  var impDlg = document.getElementById('imp-dlg');
  var impOpen = document.getElementById('open-import');
  var impIn = document.getElementById('in');
  var impTip = document.getElementById('imp-tip');
  var doImp = document.getElementById('do-import');
  var copyTip = document.getElementById('copy-tip');

  var toastEl = null;
  var toastTimer = 0;

  function showFormNotice(msg) {
    if (copyTip) copyTip.textContent = msg;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'imp-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.innerHTML = '<span class="imp-toast-msg"></span>'
        + '<button type="button" class="op is-quiet" aria-label="关闭提示">✕</button>';
      toastEl.querySelector('button').addEventListener('click', function () {
        toastEl.hidden = true;
      });
      document.body.appendChild(toastEl);
    }
    toastEl.querySelector('.imp-toast-msg').textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (toastEl) toastEl.hidden = true;
    }, 8000);
  }

  function finishImport(skip, fromDim, hasLegGuns) {
    if (impDlg && impDlg.open) impDlg.close();
    if (impIn) impIn.value = '';
    if (impTip) impTip.textContent = '';
    var parts = [fromDim ? '已从 DIM 导入' : '导入完成'];
    if (fromDim && hasLegGuns) parts.push('传说武器 Perk 需手动补充');
    if (skip.length) parts.push('跳过 ' + skip.length + ' 条：' + skip.join('，'));
    showFormNotice(parts.join('；'));
  }

  function runImport() {
    if (doImp && doImp.disabled) return;
    if (sheet.classList.contains('preview')) preview.click();
    var text = (impIn ? impIn.value : '').trim();
    if (!text) {
      if (impTip) impTip.textContent = '请先粘贴配装文本或 DIM 分享链接';
      if (impIn) impIn.focus();
      return;
    }
    var dimReq = parseDimInput(text);
    if (dimReq && dimReq.kind === 'error') {
      if (impTip) impTip.textContent = dimReq.message;
      return;
    }
    if (dimReq && dimReq.kind === 'json') {
      try {
        var res = dimToMd(dimReq.loadout);
        var skip = importMd(res.md).concat(res.skip);
        finishImport(skip, true, res.hasLegGuns);
      } catch (e) {
        if (impTip) impTip.textContent = 'DIM 配装解析失败：' + (e && e.message ? e.message : String(e));
      }
      return;
    }
    if (dimReq && dimReq.kind === 'share') {
      if (doImp) doImp.disabled = true;
      if (impTip) impTip.textContent = '正在读取 DIM 分享…';
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 15000) : 0;
      fetch(
        'https://api.destinyitemmanager.com/loadout_share?shareId=' + encodeURIComponent(dimReq.id),
        ctrl ? { signal: ctrl.signal } : undefined
      )
        .then(function (r) {
          if (!r.ok) throw new Error('DIM 接口返回 ' + r.status + '（分享链接可能无效或已过期）');
          return r.json();
        })
        .then(function (data) {
          var loadout = (data && data.loadout) || data;
          var res = dimToMd(loadout);
          var skip = importMd(res.md).concat(res.skip);
          finishImport(skip, true, res.hasLegGuns);
        })
        .catch(function (e) {
          if (impTip) {
            var msg = e && e.name === 'AbortError'
              ? 'DIM 接口请求超时（15 秒），请检查网络/代理或直接粘贴 DIM 导出 URL'
              : (e && e.message ? e.message : '网络请求失败');
            impTip.textContent = /Failed to fetch|NetworkError/i.test(msg)
              ? '无法连接 DIM 接口，请检查网络/代理，或直接粘贴 DIM 导出 URL'
              : msg;
          }
        })
        .finally(function () {
          if (timer) clearTimeout(timer);
          if (doImp) doImp.disabled = false;
        });
      return;
    }
    try {
      var skipMd = SETS ? importSet(text) : importMd(text);
      finishImport(skipMd, false, false);
    } catch (e) {
      if (impTip) impTip.textContent = '导入失败：' + (e && e.message ? e.message : String(e));
    }
  }

  if (impOpen && impDlg) {
    impOpen.addEventListener('click', function () {
      if (impTip) impTip.textContent = '';
      impDlg.showModal();
      if (impIn) impIn.focus();
    });
    impDlg.addEventListener('click', function (e) {
      if (e.target.closest('[data-imp-close]')) impDlg.close();
    });
  }
  if (doImp) doImp.addEventListener('click', runImport);
  if (impIn) {
    impIn.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var singleLine = impIn.value.indexOf('\n') === -1;
      if (singleLine && !e.shiftKey || e.metaKey || e.ctrlKey) {
        e.preventDefault();
        runImport();
      }
    });
  }

  /* 填过东西之后再离开或刷新要先问一句：这一页的内容只在这一个标签页里活着，
     刷掉就没了。判据是「生成的源稿与刚打开时那一份不同」，不另记一份脏标记。 */
  var blank = '';
  window.addEventListener('beforeunload', function (e) {
    if (out.value === blank) return;
    e.preventDefault();
    e.returnValue = '';
  });

  /* 本地审核台（tools/review.py）把这一页当编辑器用：灌一份源稿进来，改完再把
     生成的那份取回去。**load() 之后重设基线**——不重设的话，离开时那一问会在
     刚打开、什么都没改的时候就弹。 */
  window.starsideForm = {
    parseDimInput: parseDimInput,
    dimToMd: dimToMd,
    load: function (md) {
      if (sheet.classList.contains('preview')) preview.click();
      var skip = SETS ? importSet(md) : importMd(md);
      blank = out.value;
      return skip;
    },
    read: function () { return out.value; },
    /* 审核台载进这一页之后调它立起审核意见那一栏，以及只归审核员的那几个场景
       （生成器给它们打了 data-review）。公开访客走不到这一条，所以「投稿的人
       看不到」不靠鉴权，靠不给入口。

       **审核台要在 load() 之前调它**：pressTags() 只按得下没藏起来的按钮，先灌
       稿再掀开的话，那份稿子的「功能性」会落进 skip，sumTags() 随即把场景那一行
       重算成空。 */
    review: function (on) {
      reviewing = !!on;
      showVerdict();
      [].forEach.call(document.querySelectorAll('[data-review]'), function (b) {
        b.hidden = !reviewing;
        if (!reviewing) b.setAttribute('aria-pressed', 'false');
      });
    },
    /* 审核台把这一页嵌在列表下面那一格里，图弹在 iframe 内部只有那一格那么大，
       看不成。所以这里只出图，弹图归父窗口——与 admin.js「动作不留在 iframe
       底下」那条同一个取向。

       shot.js 与本页深浅不同（builds/new/ 与 builds/new/set/），路径照 UP 那条
       现算，写死一个会让合集工具那页 404。 */
    syncPreview: function (root) {
      syncPreviewRoot(root, true);
    },
    shot: function (opts) {
      return import(UP + 'builds/shot.js').then(function (m) {
        return m.shot(sheet, Object.assign({ preview: true, review: reviewing }, opts));
      });
    }
  };

  write();
  grow();
  blank = out.value;
  return window.starsideForm;
  }

  var vVer = (me && me.dataset && me.dataset.vocab) || '';
  var vocabUrl = UP + 'builds/vocab.json.gz' + (vVer ? '?v=' + vVer : '');
  var fallbackVocabUrl = UP + 'builds/vocab.js' + (vVer ? '?v=' + vVer : '');
  window.starsideFormReady = (window.starsideVocab
    ? Promise.resolve(window.starsideVocab)
    : (window.starsideBoot
      ? window.starsideBoot.loadGz(vocabUrl, fallbackVocabUrl, 'starsideVocab')
      : Promise.reject(new Error('缺少 builds/boot.js'))))
    .then(function (vocab) {
      window.starsideVocab = vocab;
      return init(vocab);
    })
    .catch(function (err) {
      console.error('配装词表载入失败：', err);
      var msg = (err && err.message) ? err.message : String(err);
      var tip = document.getElementById('copy-tip');
      if (tip) tip.textContent = '词表载入失败，请刷新重试：' + msg;
      var banner = document.createElement('p');
      banner.className = 'form-load-err';
      banner.setAttribute('role', 'alert');
      banner.textContent = '配装词表载入失败，请刷新页面重试（' + msg + '）';
      sheet.insertBefore(banner, sheet.firstChild);
      throw err;
    });
}());
