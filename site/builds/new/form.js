(function () {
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

  function tryLoadoutUrl(rawUrl) {
    var cand = rawUrl;
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var u = new URL(cand);
        var rawJson = u.searchParams.get('loadout');
        if (rawJson) {
          var parsed = JSON.parse(rawJson);
          if (parsed && typeof parsed === 'object') return { kind: 'json', loadout: parsed };
        }
        if (/destinyitemmanager\.com/i.test(cand)) {
          return { kind: 'error', message: '未在 DIM 链接中找到 loadout 参数' };
        }
        return null;
      } catch (e) {
        if (attempt === 0) {
          var trimmed = cand.replace(/[)\]>。，,.;；）」】'"]+$/, '');
          if (trimmed && trimmed !== cand) { cand = trimmed; continue; }
        }
        if (/loadout=/i.test(cand)) {
          return { kind: 'error', message: 'DIM 链接里的配装 JSON 解析失败：' + e.message };
        }
        return null;
      }
    }
    return null;
  }

  function parseDimInput(raw) {
    var text = (raw || '').trim();
    if (!text) return null;
    if (/^#[ \t]+/m.test(text) && /^##[ \t]+/m.test(text)) return null;
    var m = text.match(DIM_SHARE_RE);
    if (m) return { kind: 'share', id: m[1] };
    var firstErr = null;
    if (/^https?:\/\/\S+$/i.test(text)) {
      var direct = tryLoadoutUrl(text);
      if (direct) {
        if (direct.kind !== 'error') return direct;
        firstErr = direct;
      }
    }
    var urls = text.match(/https?:\/\/[^\s\u3000-\u303f\u4e00-\u9fff\uff00-\uffef<>]+/gi);
    if (urls) {
      for (var i = 0; i < urls.length; i++) {
        var shareUrl = urls[i].match(/(?:^|[^\w.-])dim\.gg\/([a-z0-9]{7,})(?:\/|$|[?#)\]>.,;'"\]])/i);
        if (shareUrl) return { kind: 'share', id: shareUrl[1] };
        var res = tryLoadoutUrl(urls[i]);
        if (res) {
          if (res.kind !== 'error') return res;
          if (!firstErr) firstErr = res;
        }
      }
    }
    var share = text.match(/(?:^|[^\w.-])dim\.gg\/([a-z0-9]{7,})(?:\/|$|[\s?#)\]>.,;'"\u3000-\u303f\u4e00-\u9fff\uff00-\uffef])/i);
    if (share) return { kind: 'share', id: share[1] };
    var bareLoadout = text.match(/(?:^|[?&\s])loadout=([^\s&#\u3000-\u303f\u4e00-\u9fff\uff00-\uffef<>]+)/i);
    if (bareLoadout) {
      try {
        var rawParam = bareLoadout[1].replace(/[)\]>。，,.;；）」】'"]+$/, '');
        var parsedParam = JSON.parse(decodeURIComponent(rawParam));
        if (parsedParam && typeof parsedParam === 'object') {
          return { kind: 'json', loadout: parsedParam };
        }
      } catch (e) {
        return { kind: 'error', message: 'DIM 链接里的配装 JSON 解析失败：' + e.message };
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
    return firstErr;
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

    var skillLookupOrder = ['职业技能'].concat(DIM_SKILL_SLOTS.filter(function (s) {
      return s !== '职业技能';
    }));

    var resolvePlug = function (slotCandidates, hash) {
      var sh = String(hash);
      for (var i = 0; i < slotCandidates.length; i++) {
        var hit = pickKey(slotCandidates[i], sh);
        if (hit && hit[1] !== '分节') {
          return { slot: dimSkillSlot(hit, slotCandidates[i], sep), row: hit };
        }
      }
      var name = D.plug && D.plug[sh];
      if (!name) return null;
      for (var j = 0; j < slotCandidates.length; j++) {
        var list = V.lists[V.slots[slotCandidates[j]]] || [];
        var byName = list.filter(function (r) { return r[0] === name && r[1] !== '分节'; });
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
            var hit = resolvePlug(skillLookupOrder, ph);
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
            var rawHits = byKey('神器', ph);
            var hit = rawHits.filter(function (r) { return bareKind(r[1], sep) === artName; })[0] || null;
            if (!hit) {
              var resolvedName = (D.plug && D.plug[String(ph)]) || (rawHits[0] && rawHits[0][0]);
              if (resolvedName) {
                var list = V.lists[V.slots['神器']] || [];
                hit = list.filter(function (r) {
                  return r[0] === resolvedName && bareKind(r[1], sep) === artName;
                })[0] || null;
              }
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
    var pushSet = function (sh, n, trackSkip) {
      if (!n) return;
      var hit = pickKey('套装', 'set:' + sh);
      if (hit) {
        sets.push(stamp(hit) + ' ' + n + ' 件');
        if (n >= 4) sets.push(stamp(hit) + ' 2 件');
      } else if (trackSkip) {
        skip.push('套装 #' + sh);
      }
    };
    if (params.setBonuses && typeof params.setBonuses === 'object') {
      Object.keys(params.setBonuses).forEach(function (sh) {
        pushSet(sh, params.setBonuses[sh], true);
      });
    } else if (D.piece) {
      var counts = {};
      (loadout.equipped || []).forEach(function (it) {
        var sh = it && D.piece[String(it.hash)];
        if (sh) counts[sh] = (counts[sh] || 0) + 1;
      });
      Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).forEach(function (sh) {
        pushSet(sh, counts[sh] >= 4 ? 4 : (counts[sh] >= 2 ? 2 : 0), false);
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

  var node = typeof module !== 'undefined' && module.exports;
  var B = node ? require('../source.js') : window.starsideSource;
  var D = node ? require('../../admin/dialect.js') : window.starsideDialect;

  function tidy (text, at) {
    var s = String(text);
    var cut = {};
    var m;
    var lead = /^[ \t]*#+[ \t]*/gm;
    while ((m = lead.exec(s))) cut[m.index] = m[0].length;
    var open = [];
    D.scan(s).forEach(function (k) {
      if (k.kind === 'open') open.push(k);
      else if (k.kind === 'close') open.pop();
      else if (k.kind !== 'pipe') cut[k.at] = 1;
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

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      tidy: tidy, unmark: unmark, remark: remark, shiftSpans: shiftSpans, copyTitle: copyTitle,
      syncPreviewRoot: syncPreviewRoot, PREVIEW_SLOT_SEL: PREVIEW_SLOT_SEL,
      DIM_SHARE_RE: DIM_SHARE_RE,
      DIM_CLASS: DIM_CLASS,
      DIM_ARMOR_SLOTS: DIM_ARMOR_SLOTS,
      DIM_SKILL_SLOTS: DIM_SKILL_SLOTS,
      DIM_KIND_TO_SLOT: DIM_KIND_TO_SLOT,
      dimSkillSlot: dimSkillSlot,
      parseDimInput: parseDimInput,
      dimToMd: dimToMd
    };
  }
  if (typeof document === 'undefined') return;

  var me = document.currentScript;
  var sheet = document.getElementById('sheet');
  var out = document.getElementById('out');
  if (!sheet || !out) return;

  var cssLink = document.querySelector('link[href$="assets/site.css"]');
  var UP = cssLink ? cssLink.getAttribute('href').replace(/assets\/site\.css$/, '')
    : '../../';

  function init(V) {
  var SETS = 'set' in sheet.dataset;
  var pen = sheet.querySelector('.set-body') || sheet;
  var hd = document.getElementById('set-head') || sheet;
  var BRANCH = { 电弧: 'arc', 烈日: 'solar', 虚空: 'void',
                 冰影: 'stasis', 缚丝: 'strand', 棱镜: 'prismatic' };
  var PARTS = ['头盔', '护臂', '胸甲', '腿部', '职业物品'];
  var KIND = { 超能: '超能技能', 手雷: '手雷技能', 近战: '近战技能',
               星相: '星相', 碎片: '碎片', 职业: '分节' };
  var BY_CLASS = { 职业技能: 1, 异域护甲: 1 };
  var CLASS_ORDER = ['猎人', '泰坦', '术士'];
  var SKIP_NAME = { '固有 Perk': 1 };
  var TIER_CN = ['', '一级', '二级', '三级'];
  var ELEM = { 超能: 1, 手雷: 1, 近战: 1, 星相: 1, 碎片: 1 };
  var state = { 职业: '', 分支: '', 神器: '', 核心: '' };
  var MIXED = '多职业';
  var LEG_MAX = 6;
  var sets = [''];
  var cur = 0;
  var coreOf = [];
  var extraAuthors = [];
  var origDate = '';
  var dirty = false;
  var setWhy = document.getElementById('set-why');
  var vbox = document.getElementById('f-verdict');
  var vin = vbox && vbox.querySelector('[data-key="审核意见"]');
  var reviewing = false;

  function stampDate() { return (!dirty && origDate) ? origDate : today(); }

  function legRigs() {
    return [].slice.call(pen.querySelectorAll('#sec-2 .rig:not(.ex-rig)'));
  }

  var addRigBtn = null;
  function syncLegAddBtn() {
    if (addRigBtn) addRigBtn.disabled = legRigs().length >= LEG_MAX;
  }

  function addLegRig() {
    if (window.starsideTip) window.starsideTip.hide();
    var row = pen.querySelector('#sec-2 .slot-row');
    if (!row || legRigs().length >= LEG_MAX) return null;
    var rig = document.createElement('div');
    rig.className = 'rig';
    rig.dataset.extraRig = '1';
    rig.style.setProperty('--n', '35');
    rig.style.setProperty('--c', '3');
    rig.innerHTML = '<button type="button" class="item gun empty" data-slot="传说武器"><span class="nm">传说武器</span></button>'
      + '<button type="button" class="item perk-cell empty" data-slot="Perk" data-kind="武器 PERK" data-col="1"><span class="nm">Perk 1</span></button>'
      + '<button type="button" class="item perk-cell empty" data-slot="Perk" data-kind="武器 PERK" data-col="2"><span class="nm">Perk 2</span></button>'
      + '<button type="button" class="item perk-cell empty" data-slot="Perk" data-kind="起源特性" data-col="3" data-addable="起源特性" hidden><span class="nm">起源特性</span></button>'
      + '<button type="button" class="op slot-tool" data-add="起源特性" title="加一个起源特性" aria-label="加一个起源特性">＋</button>'
      + '<button type="button" class="op slot-tool" data-drop-rig title="移除这把传说武器" aria-label="移除这把传说武器">×</button>';
    [].forEach.call(rig.querySelectorAll('button.item.empty'), function (b) {
      b.dataset.label = b.textContent.trim();
      b.setAttribute('aria-expanded', 'false');
    });
    row.appendChild(rig);
    syncLegAddBtn();
    return rig;
  }

  function dropLegRig(rig) {
    if (!rig || !rig.dataset.extraRig) return;
    close();
    rig.remove();
    syncLegAddBtn();
  }

  function vval() { return vin ? fieldText(vin).trim() : ''; }

  function showVerdict() { if (vbox) vbox.hidden = !(reviewing || vval()); }

  var INK_KEYS = ['描述', '注解', '审核意见', '合集介绍'];
  var INK_COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing',
    'wordSpacing', 'lineHeight', 'textAlign', 'textIndent', 'tabSize',
    'paddingTop', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'];

  function inkSync(el) {
    var layer = el._ink.layer;
    var cs = getComputedStyle(el);
    INK_COPY.forEach(function (k) { layer.style[k] = cs[k]; });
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

  function setField(el, v) {
    if (!el._ink) { el.value = v; return; }
    var got = unmark(v);
    el.value = got.text;
    el._ink.spans = got.spans;
    el._ink.prev = got.text;
    inkDraw(el);
  }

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
  function loadPinyin(cb) {
    if (window.starsidePy) return;
    if (window.starsideBoot && typeof window.starsideBoot.ensurePinyin === 'function') {
      window.starsideBoot.ensurePinyin(cb);
    }
  }

  var ELEM_CN = { arc: '电弧', solar: '烈日', void: '虚空',
                  stasis: '冰影', strand: '缚丝', prismatic: '棱镜' };
  var ELEM_ORDER = Object.keys(BRANCH).map(function (n) { return 'elements/' + BRANCH[n]; });

  function bare(kind) { return String(kind || '').split(V.sep)[0].trim(); }

  function tag(row) {
    if (row[6]) return TIER_CN[Number(row[6].split(',')[1])] || '';
    var m = /^elements\/([a-z]+)$/.exec(row[2] || '');
    return m && ELEM_CN[m[1]] ? ELEM_CN[m[1]] : bare(row[1]);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function sizeExRig(rig) {
    if (!rig) return;
    var box = rig.querySelector('.ex-perks');
    var on = box && !box.hidden;
    rig.style.setProperty('--n', on ? 25 : 15);
    rig.style.setProperty('--c', on ? 2 : 1);
  }

  function sizeArmor(pair) {
    var slot = pair && pair.closest('.slot');
    if (!slot) return;
    var box = pair.querySelector('.spirits');
    slot.style.setProperty('--n', pair.parentNode.children.length + (box && !box.hidden ? 1 : 0));
  }

  function syncExPerks(gun) {
    var box = gun.parentNode.querySelector('.ex-perks');
    if (!box) return;
    var ex = gun.row ? (V.exoticCols || {})[gun.row[0]] : null;
    [].forEach.call(box.querySelectorAll('[data-slot="异域词条"]'), function (c, k) {
      var on = !!ex && !!ex[k];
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

  function bucketOf(row) {
    return byGun(V.buckets, row) || '';
  }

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

  function superAllowed(cls, br) {
    var map = V.supers;
    if (!map || (!cls && !br)) return null;
    var keep = Object.create(null);
    if (cls && br) {
      (map[cls + '\t' + br] || []).forEach(function (h) { keep[h] = 1; });
      return keep;
    }
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) {
      var parts = keys[i].split('\t');
      if ((cls && parts[0] !== cls) || (br && parts[1] !== br)) continue;
      (map[keys[i]] || []).forEach(function (h) { keep[h] = 1; });
    }
    return keep;
  }

  function narrow(btn, list) {
    var col = Number(btn.dataset.col || 0), slot = btn.dataset.slot;
    if (slot === '超能') {
      var keepSuper = superAllowed(state.职业, state.分支);
      return keepSuper
        ? list.filter(function (r) { return !!(r[7] && keepSuper[r[7]]); })
        : list;
    }
    if (slot === '异域护甲') {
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
    if (slot === '传说武器') {
      var rigEl = btn.closest('.rig');
      var isExtra = !!(rigEl && rigEl.dataset.extraRig);
      var dup = Object.create(null);
      var used = Object.create(null);
      if (!isExtra) {
        var ex = pen.querySelector('[data-slot="异域武器"]');
        var exB = bucketOf(ex && ex.row);
        if (exB) used[exB] = 1;
      }
      [].forEach.call(pen.querySelectorAll('[data-slot="传说武器"]'), function (c) {
        if (c === btn || !c.row) return;
        dup[c.row[7] || c.row[0]] = 1;
        if (!isExtra && !(c.closest('.rig') && c.closest('.rig').dataset.extraRig)) {
          var b = bucketOf(c.row);
          if (b) used[b] = 1;
        }
      });
      return list.filter(function (r) {
        if (dup[r[7] || r[0]]) return false;
        return isExtra || !used[bucketOf(r)];
      });
    }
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

  function options(slot, kind, unsorted) {
    var all = V.lists[V.slots[slot]] || [];
    var want = kind && kind !== '__art__' ? kind : KIND[slot];
    var hits = all.filter(function (r) {
      if (want) {
        if (bare(r[1]) !== want) return false;
      } else if (r[1] === '分节' || SKIP_NAME[r[0]]) {
        return false;
      }
      if (BY_CLASS[slot] && state.职业
          && CLASS_ORDER.indexOf(r[1]) > -1 && r[1] !== state.职业) return false;
      return true;
    });
    if (unsorted) return hits;
    var mine = ELEM[slot] && state.分支 ? 'elements/' + BRANCH[state.分支] : '';
    hits.sort(function (a, b) {
      if (mine) {
        var d = (b[2] === mine) - (a[2] === mine);
        if (d) return d;
      }
      if (a[6] && b[6]) {
        var pa = a[6].split(','), pb = b[6].split(',');
        if (pa[1] !== pb[1]) return pa[1] - pb[1];
        return pa[0] - pb[0];
      }
      var ka = BY_CLASS[slot] ? CLASS_ORDER.indexOf(a[1]) : ELEM_ORDER.indexOf(a[2]);
      var kb = BY_CLASS[slot] ? CLASS_ORDER.indexOf(b[1]) : ELEM_ORDER.indexOf(b[2]);
      if (ka !== kb && ka > -1 && kb > -1) return ka - kb;
      var fa = a[5] || '', fb = b[5] || '';
      if (fa !== fb) return fa.localeCompare(fb, 'zh-Hans');
      return a[0].localeCompare(b[0], 'zh-Hans');
    });
    return hits;
  }

  function artifacts() {
    return (V.lists['神器本体'] || []).slice().sort(function (a, b) {
      return a[0].localeCompare(b[0], 'zh-Hans');
    });
  }

  function body(row, slot, size, label) {
    var img = row[3] ? '<img src="' + UP + row[3] + '" alt="" width="' + size
      + '" height="' + size + '" loading="lazy">' : '';
    var shown = label || row[0];
    var nm = row[4] ? '<span class="' + row[4] + '">' + esc(shown) + '</span>'
      : esc(shown);
    var sub = row[5] ? '<span class="sub">' + esc(row[5]) + '</span>' : '';
    var pc = slot === '套装' ? '<span class="pc">' + esc(row[1]) + '</span>' : '';
    return img + '<span class="nm">' + nm + sub + pc + '</span>';
  }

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
    var id = pen.querySelector('[data-mirror="铭牌"]');
    id.innerHTML = cls && br
      ? (self && self[3] ? '<img src="' + UP + self[3] + '" alt="" width="32" '
        + 'height="32">' : '') + esc(cls) + ' · <span class="el-' + BRANCH[br]
        + '">' + esc(br) + '</span>'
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

  function coreList() {
    var seen = {};
    return [].filter.call(pen.querySelectorAll('button.item'), function (c) {
      if (c.dataset.kind === '__art__') return false;
      if (!c.row || !c.row[3] || seen[c.row[0]]) return false;
      seen[c.row[0]] = 1;
      return true;
    }).map(function (c) { return c.row; });
  }

  function iconSize(btn) {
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

  function mark(el, row) {
    var titleOnly = row && row[1] === '职业金' && V && V.spirits
      && Object.prototype.hasOwnProperty.call(V.spirits, row[0]);
    if (row && row[2] && !row[2].startsWith('shopping-') && row[1] !== '分节' && !titleOnly) {
      el.dataset.d = row[2] + '\t' + row[0] + '\t' + row[1] + (row[7] ? '\t' + row[7] : '');
    } else {
      delete el.dataset.d;
    }
  }

  var MISS = {
    元素: '请先选择职业',
    神器: '请先选择神器',
    核心: '请先填写装备，核心从已填写的装备中选择',
  };

  var hayCache = new WeakMap();
  function searchHay(r) {
    var hay = hayCache.get(r);
    if (hay === undefined) {
      hay = ((r[0] || '') + ' ' + (r[1] || '') + ' ' + (r[5] || '') + ' ' + tag(r)).toLowerCase();
      hayCache.set(r, hay);
    }
    return hay;
  }

  function close() {
    if (!picker) return;
    var owner = picker.owner;
    if (picker._cancel) picker._cancel();
    if (window.starsideTip) window.starsideTip.hide();
    picker.remove();
    picker = null;
    if (owner) owner.setAttribute('aria-expanded', 'false');
  }

  function open(btn) {
    var slot = btn.dataset.slot, kind = btn.dataset.kind || '';
    var same = picker && picker.owner === btn;
    close();
    if (window.starsideTip) window.starsideTip.hide();
    if (same) return;

    var list = kind === '__art__' ? artifacts()
      : slot === '核心' ? coreList()
      : slot === '元素' ? branches()
      : slot === '异域词条' ? options('异域词条', '异域词条').concat(options('Perk', '武器 PERK'))
      : options(slot, kind);
    list = narrow(btn, list);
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
    grid.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b || !b.row) return;
      pickOne(btn, b.row);
    });

    var drawRaf = 0;
    function cancelDraw() { if (drawRaf) { cancelAnimationFrame(drawRaf); drawRaf = 0; } }
    function scheduleDraw() {
      cancelDraw();
      drawRaf = requestAnimationFrame(function () {
        drawRaf = 0;
        if (picker === box) draw(find.value.trim());
      });
    }
    box._cancel = cancelDraw;

    function onPyReady() { if (picker === box && find.value) draw(find.value.trim()); }
    find.addEventListener('focus', function () { loadPinyin(onPyReady); });

    function draw(q) {
      cancelDraw();
      var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      var py = window.starsidePy;
      var hits = list.filter(function (r) {
        if (!terms.length) return true;
        var hay = searchHay(r);
        var tg = tag(r);
        for (var i = 0; i < terms.length; i++) {
          if (hay.indexOf(terms[i]) === -1
              && !(py && (py.hit(r[0], [terms[i]])
                || (r[1] && py.hit(r[1], [terms[i]]))
                || (r[5] && py.hit(r[5], [terms[i]]))
                || (tg && py.hit(tg, [terms[i]]))))) {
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
      var frag = document.createDocumentFragment();
      var itemCls = btn.className.replace(/\bempty\b/, '').trim();
      var sz = iconSize(btn);
      hits.slice(0, 240).forEach(function (r) {
        var li = document.createElement('li');
        if (pan) {
          var at = r[6].split(',');
          li.style.gridColumn = Number(at[0]) + 1;
          li.style.gridRow = at[1];
        }
        var b = document.createElement('button');
        b.type = 'button';
        b.className = itemCls;
        var el = slot === '元素' ? tag(r) : '';
        var rawTag = tag(r);
        var kdParts = [];
        if (rawTag && rawTag !== '分节') kdParts.push(rawTag);
        if (legBuckets[bucketOf(r)]) kdParts.push('顶替同槽传说');
        var kd = kdParts.join(' · ');
        b.innerHTML = body(r, slot, sz, el)
          + (!el && kd ? '<span class="kd">' + esc(kd) + '</span>' : '');
        b.row = r;
        mark(b, r);
        li.appendChild(b);
        frag.appendChild(li);
      });
      grid.appendChild(frag);
      grid.classList.toggle('is-tall', hits.length > 28);
      count.textContent = hits.length + ' 条'
        + (hits.length > 240 ? '，列出前 240' : '');
      box.toggleAttribute('data-miss', !hits.length);
    }

    var ime = false;
    find.addEventListener('input', function (e) {
      loadPinyin(onPyReady);
      if (ime || e.isComposing) return;
      if (!find.value) { draw(''); return; }
      scheduleDraw();
    });
    find.addEventListener('compositionstart', function () { ime = true; cancelDraw(); });
    find.addEventListener('compositionend', function () { ime = false; draw(find.value.trim()); });
    find.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { close(); btn.focus(); }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (drawRaf) draw(find.value.trim());
        var first = grid.querySelector('button');
        if (first) first.click();
      }
    });
    draw('');
    box.appendChild(bar);
    box.appendChild(grid);
    (btn.closest('.slot-row') || btn.closest('.block') || btn.closest('.one-head')
      || btn.closest('.build-head'))
      .insertAdjacentElement('afterend', box);
    picker = box;
    btn.setAttribute('aria-expanded', 'true');
    find.focus();
  }

  function pickOne(btn, row) {
    dirty = true;
    var slot = btn.dataset.slot;
    if (slot === '职业' || slot === '元素') {
      state[slot === '职业' ? '职业' : '分支'] =
        row ? (slot === '职业' ? row[0] : tag(row)) : '';
      if (slot === '元素') {
        setBranch(state.分支);
      } else {
        [].forEach.call(pen.querySelectorAll(
          '[data-slot="职业技能"],[data-slot="异域护甲"]'), function (c) {
          if (c.row) fill(c, null);
        });
        [].forEach.call(pen.querySelectorAll('.spirits'), function (box) {
          box.hidden = true;
          sizeArmor(box.parentNode);
        });
      }
      var keepSuper = superAllowed(state.职业, state.分支);
      if (keepSuper) {
        [].forEach.call(pen.querySelectorAll('[data-slot="超能"]'), function (c) {
          if (c.row && !(c.row[7] && keepSuper[c.row[7]])) fill(c, null);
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
      mods().forEach(function (m) {
        m.dataset.kind = state.神器;
        if (m.row) fill(m, null);
      });
    }
    fill(btn, row);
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

  function toggleTag(c) {
    dirty = true;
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

  function sumTags(facet) {
    facet.querySelector('input[type="hidden"]').value =
      [].filter.call(facet.querySelectorAll('.tagset > button'), function (b) {
        return b.getAttribute('aria-pressed') === 'true';
      }).map(function (b) { return b.textContent; }).join('、');
  }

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
    if (!b) return '~';
    var na = +a, nb = +b;
    return (na <= nb ? a + '～' + b : b + '～' + a);
  }

  function paintStat(btn) {
    btn.querySelector('.val').textContent = statText(btn);
  }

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
        dirty = true;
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
        dirty = true;
        btn.dataset[key] = n.value;
        sync();
      });
      n.addEventListener('change', function () {
        dirty = true;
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

  function toggleAdd(btn) {
    var host = btn.closest('.slot, .rig');
    var cell = host.querySelector('[data-addable="' + btn.dataset.add + '"]');
    var show = cell.hidden;
    cell.hidden = !show;
    if (!show) fill(cell.matches('button') ? cell : cell.querySelector('button.item'), null);
    btn.textContent = (show ? '－' : '＋') + btn.textContent.slice(1);
    resize(host);
  }

  function setCount(panel, n) {
    var box = panel.querySelector('.slot-count');
    var cells = [].slice.call(panel.querySelectorAll('.cells > li'));
    n = Math.min(cells.length, Math.max(0, n));
    cells.forEach(function (c, i) {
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
    dirty = true;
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

  var coreArt = document.getElementById('f-core-art');

  function syncCore() {
    var hit = coreList().filter(function (r) { return r[0] === state.核心; })[0];
    if (!hit) state.核心 = '';
    if (SETS) coreOf[cur] = hit ? [hit[0], hit[3]] : null;
    if (!coreArt) return;
    var px = coreArt.dataset.size || '96';
    coreArt.innerHTML = hit
      ? '<img src="' + UP + hit[3] + '" alt="" width="' + px + '" height="' + px + '">'
      : '<span class="nm">核心</span>';
    coreArt.classList.toggle('empty', !hit);
  }


  var LIST_SLOTS = ['超能', '手雷', '近战', '职业技能', '移动', '星相', '碎片'];

  function sectionOf(text, name) {
    var m = new RegExp('\\n## ' + name + '[ \t]*\\n([\\s\\S]*?)(?=\\n## |$)')
      .exec(text.replace(/\r\n/g, '\n'));
    return m ? m[1].trim() : '';
  }

  var SECTION_KEYS = {
    '': { 合集: 1, 推荐人: 1, 描述: 1, 更新: 1, 场景: 1, 标签: 1, 分支: 1, 强度: 1, 核心: 1 },
    职业: { 职业: 1, 超能: 1, 手雷: 1, 近战: 1, 移动: 1, 职业技能: 1, 星相: 1, 碎片: 1 },
    武器: { 异域武器: 1, 传说武器: 1 },
    护甲: { 异域护甲: 1, 套装: 1, 头盔: 1, 护臂: 1, 胸甲: 1, 腿部: 1, 职业物品: 1 },
    神器: { 神器: 1, 模组: 1 },
    六维: { 六维: 1 },
  };

  function parseMd(text) {
    var norm = text.replace(/\r\n/g, '\n');
    var notes = sectionOf(norm, '注解');
    var vd = sectionOf(norm, '审核意见');
    var title = '';
    var head = Object.create(null);
    var section = '';
    var lines = norm.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i];
      if (/^#[ \t]+/.test(raw) && !title) {
        title = raw.replace(/^#[ \t]+/, '').trim();
        continue;
      }
      if (/^##[ \t]+/.test(raw)) {
        section = raw.replace(/^##[ \t]+/, '').trim();
        continue;
      }
      var allow = SECTION_KEYS[section];
      if (!allow) continue;
      var m = /^([^：#|｜]{1,8})：(.*)$/.exec(raw.trim());
      if (m) {
        var k = m[1].trim();
        if (allow[k]) (head[k] = head[k] || []).push(m[2].trim());
      }
    }
    return { name: title, head: head, notes: notes, verdict: vd };
  }

  function pressTags(scope, key, list, skip) {
    var box = scope.querySelector('input[data-key="' + key + '"]');
    if (!box) return;
    var all = [].slice.call(box.parentNode.querySelectorAll('.tagset > button'));
    all.forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
    list.forEach(function (t) {
      var b = all.filter(function (x) { return x.textContent === t && !x.hidden; })[0];
      if (b) b.setAttribute('aria-pressed', 'true');
      else skip.push(key + '：' + t);
    });
    sumTags(box.parentNode);
  }

  function resetAll() {
    [].forEach.call(pen.querySelectorAll('#sec-2 .rig[data-extra-rig]'), function (rig) {
      rig.remove();
    });
    syncLegAddBtn();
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
    [].forEach.call(pen.querySelectorAll('[data-add]'), function (b) {
      var cell = b.closest('.slot, .rig')
        .querySelector('[data-addable="' + b.dataset.add + '"]');
      if (cell && !cell.hidden) toggleAdd(b);
    });
    [].forEach.call(pen.querySelectorAll('.slot-count'), function (box) {
      setCount(box.closest('.slot'), Number(box.dataset.n));
    });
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

  var BUILD_MD_KEYS = {
    推荐人: 1, 描述: 1, 更新: 1, 场景: 1, 标签: 1, 分支: 1, 强度: 1, 核心: 1,
    职业: 1, 超能: 1, 手雷: 1, 近战: 1, 移动: 1, 职业技能: 1, 星相: 1, 碎片: 1,
    异域武器: 1, 传说武器: 1, 异域护甲: 1, 套装: 1,
    头盔: 1, 护臂: 1, 胸甲: 1, 腿部: 1, 职业物品: 1,
    神器: 1, 模组: 1, 六维: 1
  };

  function hasBuildFields(got, allowDraft) {
    if (got.notes || got.verdict) return true;
    var keys = Object.keys(got.head);
    if (!keys.length) return !!(allowDraft && got.name);
    return keys.some(function (k) { return Object.prototype.hasOwnProperty.call(BUILD_MD_KEYS, k); });
  }

  function importMd(text, allowDraft) {
    var got = parseMd(text), skip = [];
    if (!hasBuildFields(got, allowDraft)) {
      throw new Error('未识别到有效的配装内容');
    }
    var one = function (k) { return (got.head[k] || [''])[0].trim(); };
    var many = function (k) {
      return one(k).split('、').map(function (x) { return x.trim(); }).filter(Boolean);
    };
    function set(key, v) {
      var el = pen.querySelector('[data-key="' + key + '"]');
      if (el) setField(el, v || '');
    }
    function rowOfName(slot, kind, name) {
      var l = slot === '元素' ? branches()
        : slot === '异域词条' ? options('异域词条', '异域词条').concat(options('Perk', '武器 PERK'))
        : options(slot, kind);
      var at = name.indexOf(MARK);
      if (at > -1) {
        var key = name.slice(at + 1), label = name.slice(0, at);
        var all = slot === '元素' ? l
          : slot === '异域词条' ? (V.lists[V.slots['异域词条']] || []).concat(V.lists[V.slots['Perk']] || [])
          : (V.lists[V.slots[slot]] || []);
        var hits = all.filter(function (r) { return r[7] === key; });
        if (!hits.length) {
          hits = all.filter(function (r) { return r[0] === label; });
        }
        [function (r) { return kind && bare(r[1]) === kind; },
         function (r) { return r[0] === label; }].forEach(function (keep) {
          var got = hits.filter(keep);
          if (got.length) hits = got;
        });
        return hits[0];
      }
      return l.filter(function (r) { return r[0] === name; })[0];
    }
    function reveal(cell) {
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
    if (!SETS) {
      extraAuthors = (got.head['推荐人'] || []).slice(1).map(function (x) { return x.trim(); }).filter(Boolean);
      origDate = one('更新');
      dirty = false;
      if (vin) setField(vin, got.verdict);
      showVerdict();
      grow();
    }
    set('注解', got.notes);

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

    var legLines = got.head['传说武器'] || [];
    while (legRigs().length < legLines.length && legRigs().length < LEG_MAX) addLegRig();
    var rigs = legRigs();
    legLines.forEach(function (line, i) {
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

    var art = one('神器');
    if (art) {
      var head = pen.querySelector('[data-kind="__art__"]');
      var row = artifacts().filter(function (r) { return r[0] === art; })[0];
      if (row) {
        state.神器 = art;
        fill(head, row);
        mods().forEach(function (m) { m.dataset.kind = art; });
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

    ['强度', '场景', '标签'].forEach(function (key) {
      if (key === '标签') scopeTags();
      pressTags(pen, key, many(key), skip);
    });
    scopeTags();
    mirror();

    var core = one('核心');
    if (core) {
      if (coreList().some(function (r) { return r[0] === core; })) state.核心 = core;
      else skip.push('核心：' + core);
    }

    write();
    grow();
    return skip;
  }

  function importSet(text) {
    var norm = text.replace(/\r\n/g, '\n').trim();
    var parts = norm.split(/\n(?=# )/);
    var skip = [];
    var got = parseMd(parts[0].split('\n## ')[0]);
    var one = function (k) { return (got.head[k] || [''])[0].trim(); };
    var isMarkedSet = one('合集') === '是';
    if (parts.length === 1 && !isMarkedSet) {
      return importMd(norm);
    }
    var members = parts.slice(1);
    if (!members.every(function (p) { return hasBuildFields(parseMd(p), isMarkedSet); })) {
      throw new Error('未识别到有效的合集或配装内容');
    }
    function put(key, v) {
      var el = hd.querySelector('[data-key="' + key + '"]');
      if (el) setField(el, v || '');
    }
    put('合集名', got.name);
    put('推荐人', one('推荐人'));
    extraAuthors = (got.head['推荐人'] || []).slice(1).map(function (x) { return x.trim(); }).filter(Boolean);
    origDate = one('更新');
    dirty = false;
    put('描述', one('描述'));
    if (vin) setField(vin, sectionOf(parts[0], '审核意见'));
    showVerdict();
    grow();
    var why = sectionOf(parts[0], '合集介绍');
    if (setWhy) setField(setWhy, why);

    ['强度', '场景'].forEach(function (key) {
      pressTags(hd, key, one(key).split('、').map(function (x) { return x.trim(); })
        .filter(Boolean), skip);
    });
    scopeTags();

    sets = members.slice();
    if (!sets.length) sets = [''];
    coreOf = [];
    var per = [];
    for (var i = sets.length - 1; i >= 0; i--) {
      cur = i;
      per[i] = loadOne(sets[i], isMarkedSet);
    }
    per.forEach(function (list, n) {
      (list || []).forEach(function (t) { skip.push('第 ' + (n + 1) + ' 套 · ' + t); });
    });
    return skip;
  }
  function today() {
    var d = new Date(Date.now() + 8 * 3600e3);
    return d.getUTCFullYear() + '.' + (d.getUTCMonth() + 1) + '.' + d.getUTCDate();
  }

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

  function srcName(cell) {
    var row = cell.row;
    return row[7] ? row[0] + MARK + row[7] : row[0];
  }

  function withKey(slot, kind, name) {
    var hit = options(slot, kind).filter(function (r) { return r[0] === name; })[0];
    return hit && hit[7] ? name + MARK + hit[7] : name;
  }

  function joined(sel, scope) {
    return picked(sel, scope).map(srcName).join('、');
  }

  function line(key, value) { return value ? key + '：' + value + '\n' : ''; }
  function always(name, value) { return name + '：' + value + '\n'; }

  function verdictBlock() {
    var v = vval();
    return v ? '\n## 审核意见\n\n' + v + '\n' : '';
  }

  function soloHead() {
    var md = '# ' + (val('配装名') || '配装名称') + '\n\n';
    md += line('推荐人', val('推荐人'));
    extraAuthors.forEach(function (a) { md += line('推荐人', a); });
    md += line('描述', val('描述'));
    md += line('更新', stampDate());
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

  function setHead() {
    var md = '# ' + (val('合集名', hd) || '合集名称') + '\n\n';
    md += '合集：是\n';
    md += line('推荐人', val('推荐人', hd));
    extraAuthors.forEach(function (a) { md += line('推荐人', a); });
    md += line('描述', val('描述', hd));
    md += line('更新', stampDate());
    md += line('场景', val('场景', hd));
    md += line('强度', val('强度', hd));
    md += verdictBlock();
    var why = setWhy ? fieldText(setWhy).trim() : '';
    if (why) md += '\n## 合集介绍\n\n' + why + '\n';
    return md;
  }

  function slotsMd() {
    var md = '\n## 职业\n\n';
    md += line('职业', state.职业 ? withKey('职业', '分节', state.职业) : '');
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
    md += '六维：' + B.STATS.map(function (s) {
      return s + ' ' + statText(pen.querySelector('.stat[data-stat="' + s + '"]'));
    }).join(' ｜ ') + '\n';

    if (val('注解')) md += '\n## 注解\n\n' + val('注解') + '\n';
    return md;
  }

  function oneMd() { return (SETS ? oneHead() : soloHead()) + slotsMd(); }

  function write() {
    // 编辑、切换成员和审核台载入都会重写当前配装。
    cancelDim();
    syncCore();
    if (!SETS) { out.value = oneMd(); return; }
    sets[cur] = oneMd();
    out.value = setHead() + '\n' + sets.join('\n');
    setMirror();
    tabs();
  }

  function img(path, px) {
    return '<img src="' + UP + path + '" alt="" width="' + px + '" height="' + px + '">';
  }

  function setMirror() {
    var tiles = [];
    var seenNames = Object.create(null);
    coreOf.forEach(function (c) {
      if (c && c[0] && c[1] && tiles.length < 4 && !seenNames[c[0]]) {
        seenNames[c[0]] = 1;
        tiles.push(c[1]);
      }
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
      if (sets.length > 1) { li.dataset.at = i; }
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
      var clsName = keyOf(md, '职业').split(MARK)[0];
      var br = keyOf(md, '分支');
      var tagTxt = keyOf(md, '标签');
      var nm = document.createElement('b');
      nm.textContent = nameOf(md) || '未命名';
      if (i === cur) b.setAttribute('aria-current', 'true');
      if (sets.length > 1) b.title = '拖动改顺序，或 Alt+↑／↓';
      b.appendChild(nm);
      if (clsName || br || tagTxt) {
        var meta = document.createElement('small');
        meta.className = 'set-sub';
        if (clsName || br) {
          var who = document.createElement('i');
          who.className = 'who';
          if (clsName) who.textContent = clsName + (br ? ' · ' : '');
          if (br) {
            var elm = document.createElement('em');
            if (BRANCH[br]) elm.className = 'el-' + BRANCH[br];
            elm.textContent = br;
            who.appendChild(elm);
          }
          meta.appendChild(who);
        }
        if (tagTxt) {
          var sub = document.createElement('span');
          sub.textContent = tagTxt;
          meta.appendChild(sub);
        }
        b.appendChild(meta);
      }
      li.appendChild(b);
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

  function loadOne(md, allowDraft) {
    var inPrev = sheet.classList.contains('preview');
    if (inPrev) syncPreviewCols(false);
    var res = [];
    if (md) res = importMd(md, allowDraft);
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
    dirty = true;
    sets[cur] = oneMd();
    var md = copy ? copyTitle(sets[cur]) : '';
    sets.splice(cur + 1, 0, md);
    coreOf.splice(cur + 1, 0, copy ? coreOf[cur] : null);
    cur += 1;
    loadOne(md);
  }

  function moveSet(j, k) {
    if (j === k || j < 0 || k < 0 || j >= sets.length || k >= sets.length) return;
    dirty = true;
    sets[cur] = oneMd();
    sets.splice(k, 0, sets.splice(j, 1)[0]);
    coreOf.splice(k, 0, coreOf.splice(j, 1)[0]);
    if (cur === j) cur = k;
    else if (j < cur && k >= cur) cur -= 1;
    else if (j > cur && k <= cur) cur += 1;
    write();
  }

  (function () {
    var box = document.getElementById('set-tabs');
    if (!box) return;
    var drag = null;

    function measureRects() {
      var br = box.getBoundingClientRect();
      var rows = [].map.call(box.querySelectorAll('li[data-at]'), function (li) {
        var r = li.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, mid: r.top + r.height / 2 };
      });
      return { left: Math.round(br.left), width: Math.round(br.width), rows: rows };
    }

    function markDirty() { if (drag && drag.active) drag.rectsDirty = true; }
    function onCancel() { finish(false); }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); finish(false); } }

    function bindWin(on, active) {
      var list = active
        ? [['scroll', markDirty, { capture: true, passive: true }], ['resize', markDirty, { passive: true }]]
        : [['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onCancel], ['blur', onCancel], ['keydown', onKey]];
      list.forEach(function (ev) {
        if (on) window.addEventListener(ev[0], ev[1], ev[2]);
        else window.removeEventListener(ev[0], ev[1], ev[2]);
      });
    }

    function syncDragDest() {
      if (!drag || !drag.active) return -1;
      if (drag.rectsDirty) { drag.rects = measureRects(); drag.rectsDirty = false; }
      var rows = drag.rects.rows;
      if (!rows.length) { drag.dest = drag.from; return -1; }
      var slotIdx = rows.length;
      for (var i = 0; i < rows.length; i++) if (drag.curY < rows[i].mid) { slotIdx = i; break; }
      drag.dest = slotIdx > drag.from ? slotIdx - 1 : slotIdx;
      return slotIdx;
    }

    function updateFrame() {
      if (!drag || !drag.active) return;
      drag.raf = 0;
      var slotIdx = syncDragDest();
      drag.ghost.style.transform = 'translate3d(' + Math.round(drag.curX - drag.grabX) + 'px,' + Math.round(drag.curY - drag.grabY) + 'px,0)';
      var rows = drag.rects.rows;
      if (slotIdx < 0 || drag.dest === drag.from) { drag.caret.hidden = true; return; }
      var y = slotIdx === 0 ? rows[0].top - 4
        : slotIdx === rows.length ? rows[rows.length - 1].bottom + 2
        : Math.round((rows[slotIdx - 1].bottom + rows[slotIdx].top) / 2) - 1;
      drag.caret.style.width = drag.rects.width + 'px';
      drag.caret.style.transform = 'translate3d(' + drag.rects.left + 'px,' + Math.round(y) + 'px,0)';
      drag.caret.hidden = false;
    }

    function onMove(e) {
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.curX = e.clientX; drag.curY = e.clientY;
      if (!drag.active) {
        var dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
        if (dx * dx + dy * dy < 16) return;
        e.preventDefault();
        var sel = window.getSelection && window.getSelection();
        if (sel && sel.removeAllRanges) sel.removeAllRanges();
        var srcRect = drag.li.getBoundingClientRect();
        drag.grabX = drag.startX - srcRect.left;
        drag.grabY = drag.startY - srcRect.top;
        drag.rects = measureRects(); drag.rectsDirty = false;
        var ghost = document.createElement('div');
        ghost.className = 'set-list set-drag-ghost';
        ghost.setAttribute('aria-hidden', 'true');
        ghost.style.width = Math.round(srcRect.width) + 'px';
        var ol = ghost.appendChild(document.createElement('ol'));
        ol.style.counterReset = 'seat ' + drag.from;
        var clone = ol.appendChild(drag.li.cloneNode(true));
        var dropBtn = clone.querySelector('.set-drop');
        if (dropBtn) dropBtn.remove();
        var goBtn = clone.querySelector('button[data-go]');
        if (goBtn) goBtn.tabIndex = -1;
        var caret = document.createElement('div');
        caret.className = 'set-drop-caret';
        caret.setAttribute('aria-hidden', 'true');
        caret.hidden = true;
        document.body.append(ghost, caret);
        drag.ghost = ghost; drag.caret = caret; drag.active = true;
        drag.li.classList.add('dragging');
        document.body.classList.add('is-set-dragging');
        bindWin(true, true);
        try { if (box.setPointerCapture) box.setPointerCapture(drag.pointerId); } catch {}
        updateFrame();
        return;
      }
      e.preventDefault();
      if (!drag.raf) drag.raf = requestAnimationFrame(updateFrame);
    }

    function finish(commit) {
      if (!drag) return;
      var d = drag;
      drag = null;
      bindWin(false, false);
      if (!d.active) return;
      if (d.raf) cancelAnimationFrame(d.raf);
      bindWin(false, true);
      try { if (box.hasPointerCapture && box.hasPointerCapture(d.pointerId)) box.releasePointerCapture(d.pointerId); } catch {}
      d.li.classList.remove('dragging');
      document.body.classList.remove('is-set-dragging');
      d.ghost.remove();
      d.caret.remove();
      var stop = function (ce) { ce.stopPropagation(); ce.preventDefault(); };
      window.addEventListener('click', stop, true);
      setTimeout(function () { window.removeEventListener('click', stop, true); }, 0);
      if (commit && d.dest >= 0 && d.dest !== d.from) moveSet(d.from, d.dest);
    }

    function onUp(e) {
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.curX = e.clientX; drag.curY = e.clientY;
      if (drag.active) syncDragDest();
      finish(true);
    }

    box.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || !e.isPrimary || e.target.closest('.set-drop')) return;
      var li = e.target.closest('li[data-at]');
      if (!li || sets.length < 2) return;
      finish(false);
      var at = Number(li.dataset.at);
      drag = {
        li: li, from: at, dest: at, pointerId: e.pointerId,
        startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY,
        grabX: 0, grabY: 0, rects: { left: 0, width: 0, rows: [] },
        rectsDirty: false, active: false, ghost: null, caret: null, raf: 0,
      };
      bindWin(true, false);
    });
    box.addEventListener('lostpointercapture', onCancel);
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

  function dropSet(j) {
    if (sets.length <= 1) return;
    dirty = true;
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
    var addRig = e.target.closest('[data-add-rig]');
    if (addRig) { addLegRig(); dirty = true; write(); return; }
    var dropRig = e.target.closest('[data-drop-rig]');
    if (dropRig) { dropLegRig(dropRig.closest('.rig')); dirty = true; write(); return; }
    var add = e.target.closest('[data-add]');
    if (add) { toggleAdd(add); dirty = true; write(); return; }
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
    dirty = true;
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

  [].forEach.call(pen.querySelectorAll('button.item.empty'), function (b) {
    b.dataset.label = b.textContent.trim();
    b.setAttribute('aria-expanded', 'false');
  });

  [].forEach.call(pen.querySelectorAll('.slot-count'), function (box) {
    var cells = box.closest('.slot').querySelectorAll('.cells > li');
    box.dataset.n = box.querySelector('b').textContent;
    limits(box, Number(box.dataset.n), cells.length);
  });

  var sec2 = pen.querySelector('#sec-2');
  if (sec2) {
    addRigBtn = sec2.querySelector('[data-add-rig]');
    if (!addRigBtn) {
      addRigBtn = document.createElement('button');
      addRigBtn.type = 'button';
      addRigBtn.className = 'op slot-tool';
      addRigBtn.dataset.addRig = '1';
      addRigBtn.textContent = '＋ 加一把传说武器';
      var sec2Head = sec2.querySelector('.sect-label');
      if (sec2Head) sec2Head.appendChild(addRigBtn);
      else sec2.appendChild(addRigBtn);
    }
    syncLegAddBtn();
  }

  document.getElementById('copy').addEventListener('click', function () {
    var tip = document.getElementById('copy-tip');
    var src = document.getElementById('src');
    if (!navigator.clipboard) {
      if (src) src.open = true;
      out.focus();
      out.select();
      tip.textContent = '已选中，按 ⌘C 复制';
      return;
    }
    navigator.clipboard.writeText(out.value).then(function () {
      tip.textContent = '已复制';
      setTimeout(function () { if (tip.textContent === '已复制') tip.textContent = ''; }, 1600);
    }, function (err) {
      if (src) src.open = true;
      out.focus();
      out.select();
      tip.textContent = '复制失败（' + err.name + '），已选中，按 ⌘C';
    });
  });

  var SET_MEMBER_ONLY = { 职业: 1, 属性: 1, 核心: 1 };

  function labelField(name) {
    if (name === '名字') return SETS ? '合集名称' : '配装名称';
    if (name === '属性') return '元素';
    if (name === '场景') return '适用环境';
    return name;
  }

  function formatLack(rawLack) {
    var out = [];
    rawLack.forEach(function (x) {
      if (SETS && SET_MEMBER_ONLY[x]) return;
      var m = /^第 (\d+) 套的(.+)$/.exec(x);
      if (m) {
        out.push('第 ' + m[1] + ' 套的' + m[2].split('、').map(labelField).join('、'));
      } else {
        out.push(labelField(x));
      }
    });
    return out;
  }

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
      合集名称: '[data-key="合集名"]',
      配装名称: '[data-key="配装名"]',
      名称: '[data-key="配装名"]',
      使用场景: '.set-body [data-key="描述"]',
      推荐人: '[data-key="推荐人"]',
      适用环境: '.tagset:has(+ input[data-key="场景"]) > button',
      强度: '.tagset:has(+ input[data-key="强度"]) > button',
      职业: '[data-slot="职业"]',
      元素: '[data-slot="元素"]',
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
    var lack = formatLack(B.lacking(md));
    if (lack.length) {
      showFormNotice('尚未填写：' + lack.join('、') + '，补齐后再投稿');
      focusMissing(lack);
      return;
    }
    if (toastEl) toastEl.hidden = true;
    send.disabled = true;
    tip.textContent = '投稿中…';
    fetch(send.dataset.api, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 'sub', md: md })
    }).then(async function (r) {
      var s = await r.json().catch(function () { return null; });
      if (!r.ok || !s || s.ok !== 1 || s.error) {
        var reason = s && typeof s.error === 'string' && s.error.trim();
        throw new Error(reason || (r.ok ? '响应格式错误' : 'HTTP ' + r.status));
      }
      blank = md;
      var sent = s.dup === 1 ? '相同内容的投稿已收到，等待审核' : '投稿成功，等待审核';
      tip.textContent = sent + (out.value === md ? '' : '；后续修改尚未提交');
    }).catch(function (err) {
      tip.textContent = '投稿失败：' + (err.message || err);
    }).finally(function () {
      send.disabled = false;
    });
  });

  var notes = pen.querySelector('textarea[data-key="注解"]');

  function fit(t) {
    if (!t || t.offsetParent === null) return;
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 'px';
  }

  function grow() { fit(notes); fit(vin); }

  notes.addEventListener('input', grow);
  if (vin) vin.addEventListener('input', grow);

  function syncPreviewCols(on) { syncPreviewRoot(sheet, on); }

  var preview = document.getElementById('preview');
  preview.addEventListener('click', function () {
    close();
    var on = sheet.classList.toggle('preview');
    syncPreviewCols(on);
    inked.forEach(inkSync);
    preview.textContent = on ? '退出预览' : '预览配装';
    preview.setAttribute('aria-pressed', String(on));
    if (on) window.scrollTo(0, 0);
  });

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
        + '<button type="button" class="op is-quiet" aria-label="关闭提示">×</button>';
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

  function importDim(loadout) {
    try {
      var res = dimToMd(loadout, V);
      var skip = importMd(res.md).concat(res.skip);
      finishImport(skip, true, res.hasLegGuns);
    } catch (e) {
      if (impTip) impTip.textContent = 'DIM 配装解析失败：' + (e && e.message ? e.message : String(e));
    }
  }

  var pendingDim = null;

  function releaseDim(req, abort) {
    if (!req || pendingDim !== req) return false;
    pendingDim = null;
    clearTimeout(req.timer);
    if (abort && req.ctrl) req.ctrl.abort();
    if (doImp) doImp.disabled = false;
    if (impTip) impTip.textContent = '';
    return impDlg.open;
  }

  function cancelDim() {
    releaseDim(pendingDim, true);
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
      importDim(dimReq.loadout);
      return;
    }
    if (dimReq && dimReq.kind === 'share') {
      if (doImp) doImp.disabled = true;
      if (impTip) impTip.textContent = '正在读取 DIM 分享…';
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var req = { ctrl: ctrl, timer: 0 };
      pendingDim = req;
      req.timer = setTimeout(function () {
        if (releaseDim(req, true) && impTip) {
          impTip.textContent = 'DIM 接口请求超时（15 秒），请检查网络/代理或直接粘贴 DIM 导出 URL';
        }
      }, 15000);
      fetch(
        'https://api.destinyitemmanager.com/loadout_share?shareId=' + encodeURIComponent(dimReq.id),
        ctrl ? { signal: ctrl.signal } : undefined
      )
        .then(function (r) {
          if (pendingDim !== req) return;
          if (!r.ok) throw new Error('DIM 接口返回 ' + r.status + '（分享链接可能无效或已过期）');
          return r.json();
        })
        .then(function (data) {
          if (releaseDim(req)) importDim((data && data.loadout) || data);
        }, function (e) {
          if (!releaseDim(req) || !impTip) return;
          var msg = e && e.message ? e.message : '网络请求失败';
          impTip.textContent = /Failed to fetch|NetworkError/i.test(msg)
            ? '无法连接 DIM 接口，请检查网络/代理，或直接粘贴 DIM 导出 URL'
            : msg;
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
    impDlg.setAttribute('closedby', 'any');
    impOpen.addEventListener('click', function () {
      cancelDim();
      if (impTip) impTip.textContent = '';
      void getDialog().then(function (d) {
        if (d && typeof d.bindDialogDismiss === 'function') d.bindDialogDismiss(impDlg);
      }).catch(function (err) {
        console.error('弹窗模块加载失败：', err);
      });
      impDlg.showModal();
      if (impIn) impIn.focus();
    });
    impDlg.addEventListener('cancel', cancelDim);
    impDlg.addEventListener('close', function () {
      // close 事件异步派发，此时可能已经重新打开。
      if (!impDlg.open) cancelDim();
    });
    impDlg.addEventListener('click', function (e) {
      if (e.target.closest('[data-imp-close]')) {
        cancelDim();
        impDlg.close();
      }
    });
  }
  if (doImp) doImp.addEventListener('click', runImport);
  if (impIn) {
    impIn.addEventListener('input', cancelDim);
    impIn.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var singleLine = impIn.value.indexOf('\n') === -1;
      if (singleLine && !e.shiftKey || e.metaKey || e.ctrlKey) {
        e.preventDefault();
        runImport();
      }
    });
  }

  var blank = '';
  var dlgMod = null;
  function getDialog() {
    if (dlgMod) return dlgMod;
    var link = document.querySelector('link[href$="assets/site.css"]');
    var href = link && (link.href || (link.getAttribute && link.getAttribute('href')));
    var url = href ? href.replace('assets/site.css', 'assets/dialog.js') : UP + 'assets/dialog.js';
    dlgMod = import(url).catch(function (err) {
      dlgMod = null;
      throw err;
    });
    return dlgMod;
  }
  if (window.starsideBoot && window.starsideBoot.guardLeave) {
    window.starsideBoot.guardLeave(
      function () { return out.value !== blank; },
      function () {
        return getDialog().then(function (d) {
          return d.confirm({
            title: '离开当前页面',
            message: '当前填写内容尚未提交，离开后将丢失。',
            okText: '确认离开',
            cancelText: '留在当前页',
            destructive: true
          });
        });
      },
      { click: window === window.top }
    );
  }

  window.starsideForm = {
    parseDimInput: parseDimInput,
    dimToMd: function (loadout) { return dimToMd(loadout, V); },
    load: function (md) {
      if (sheet.classList.contains('preview')) preview.click();
      var skip = SETS ? importSet(md) : importMd(md);
      blank = out.value;
      return skip;
    },
    read: function () { return out.value; },
    review: function (on) {
      reviewing = !!on;
      showVerdict();
      [].forEach.call(document.querySelectorAll('[data-review]'), function (b) {
        b.hidden = !reviewing;
        if (!reviewing) b.setAttribute('aria-pressed', 'false');
      });
    },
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
  window.starsideFormReady = (window.starsideVocab
    ? Promise.resolve(window.starsideVocab)
    : (window.starsideBoot
      ? window.starsideBoot.loadGz(vocabUrl)
      : Promise.reject(new Error('缺少 assets/boot.js'))))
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
