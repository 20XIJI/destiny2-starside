;(function (factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.starsideRender = api;
})(function () {
  'use strict';

  var BRANCH = {
    '电弧': 'arc',
    '烈日': 'solar',
    '虚空': 'void',
    '冰影': 'stasis',
    '缚丝': 'strand',
    '棱镜': 'prismatic'
  };

  var CLASSES = ['猎人', '泰坦', '术士'];
  var STATS = ['生命', '近战', '手雷', '超能', '职业', '武器'];
  var PARTS = ['头盔', '护臂', '胸甲', '腿部', '职业物品'];
  var PART_LABEL = {
    '头盔': '头盔',
    '护臂': '臂铠',
    '胸甲': '胸部护甲',
    '腿部': '腿部护甲',
    '职业物品': '职业物品'
  };

  var CELL_ICON = {
    'item': 32,
    'item gun': 56,
    'item gear': 56,
    'item set': 56,
    'item perk-cell': 24
  };

  var GLYPH_KEYS = [
    '技能', '星相', '碎片', '头盔', '护臂', '胸甲', '腿部', '职业物品',
    '神器', '生命', '近战', '手雷', '超能', '职业', '武器'
  ];
  var GLYPH_PATHS = [
    'M4 6.5 8 3l4 3.5M4 10 8 6.5l4 3.5M4 13.5 8 10l4 3.5',
    'M8 1.5 14.5 8 8 14.5 1.5 8Z',
    'M8 2 14 12.5H2Z',
    'M3 9a5 5 0 0 1 10 0v4H10v-2H6v2H3Z',
    'M4.5 2h7l-1 5 1.5 7h-8L5.5 7Z',
    'M3 3.5h10l-1.5 9h-7Zm5 0v9',
    'M6 2h4v7l3 5H6Z',
    'M4 2h8l-1.5 12h-5Zm4 0v12',
    'M8 1.5 14 5v6l-6 3.5L2 11V5Zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
    'M6.5 2h3v4.5H14v3H9.5V14h-3V9.5H2v-3h4.5Z',
    'M2.6 13.4 6.9 9.1M5.7 7.7 9.4 4l3.7 3.7-3.7 3.7Z',
    'M8 5.5a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4ZM6.5 4h3v1.6h-3ZM10 2.5l2.5 2',
    'M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z',
    'M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Zm0 3.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
    'M1.6 6.2h12.8v2.4h-3.1l-1.3 2.6H7.5L7 8.6H5v3.5H3.2V8.6H1.6Z'
  ];

  var CLASS_SLOTS = [
    ['super', '超能', false],
    ['aspect', '星相', false],
    ['fragment', '碎片', false],
    ['grenade', '手雷', false],
    ['melee', '近战', false],
    ['move', '移动', true],
    ['classAbility', '职业技能', false]
  ];

  var DIM_BASE = 'https://app.destinyitemmanager.com/loadouts?loadout=';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function dimUrl(dimObj) {
    return DIM_BASE + encodeURIComponent(JSON.stringify(dimObj));
  }

  function showOf(pool, k) {
    var e = pool && pool[k];
    if (!e) return '';
    return e[8] != null ? e[8] : e[0];
  }

  function gunLine(pool, entry) {
    var gun = showOf(pool, entry[0]);
    var perks = entry[1] && entry[1].length
      ? entry[1].map(function (p) { return showOf(pool, p); }).join('、')
      : '';
    return gun + (perks ? ' | ' + perks : '');
  }

  function toMarkdown(build, memberIdx, pool) {
    var idx = memberIdx || 0;
    var isSet = build.set > 0;
    var m = (build.members && build.members[idx]) || (build.members && build.members[0]);
    if (!m) return '';
    var p = pool || {};
    var slots = m.slots || {};
    var emptySects = m.emptySects || [];
    var out = ['# ' + m.t, ''];

    (build.by || []).forEach(function (pair) {
      out.push('推荐人：' + (pair[1] ? pair[0] + ' | ' + pair[1] : pair[0]));
    });
    if (m.descMd !== undefined) {
      out.push('描述：' + m.descMd);
    }
    out.push('更新：' + build.u);
    out.push('场景：' + (build.sc || []).join('、'));
    if (m.tag && m.tag.length) {
      out.push('标签：' + m.tag.join('、'));
    }
    out.push('分支：' + m.br);
    out.push('强度：' + build.tr);
    var coreName = m.coreName != null ? m.coreName : (p[m.core] ? p[m.core][0] : '');
    out.push('核心：' + coreName);

    if (!isSet && build.verdictMd !== undefined) {
      out.push('', '## 审核意见', '', build.verdictMd);
    }

    var hasCls = m.clsKey || emptySects.indexOf('职业') !== -1 || CLASS_SLOTS.some(function (cs) {
      return slots[cs[0]] !== undefined;
    });
    if (hasCls) {
      out.push('', '## 职业', '');
      if (m.clsKey) out.push('职业：' + showOf(p, m.clsKey));
      CLASS_SLOTS.forEach(function (cs) {
        var vals = slots[cs[0]];
        if (vals !== undefined) {
          out.push(cs[1] + '：' + (cs[2] ? vals : vals.map(function (k) { return showOf(p, k); })).join('、'));
        }
      });
    }

    var hasWpn = slots.exGun !== undefined || slots.guns !== undefined
      || emptySects.indexOf('武器') !== -1;
    if (hasWpn) {
      out.push('', '## 武器', '');
      if (slots.exGun !== undefined) {
        out.push('异域武器：' + gunLine(p, slots.exGun));
      }
      if (slots.guns !== undefined) {
        slots.guns.forEach(function (g) {
          out.push('传说武器：' + gunLine(p, g));
        });
      }
    }

    var parts = slots.parts || {};
    var hasArmor = slots.exArmor !== undefined || slots.sets !== undefined
      || Object.keys(parts).length > 0 || emptySects.indexOf('护甲') !== -1;
    if (hasArmor) {
      out.push('', '## 护甲', '');
      if (slots.exArmor !== undefined) {
        out.push('异域护甲：' + slots.exArmor.map(function (k) { return showOf(p, k); }).join('、'));
      }
      if (slots.sets !== undefined) {
        out.push('套装：' + slots.sets.map(function (s) {
          return showOf(p, s[0]) + ' ' + s[1];
        }).join(' × '));
      }
      PARTS.forEach(function (part) {
        if (parts[part] !== undefined) {
          out.push(part + '：' + parts[part].map(function (k) { return showOf(p, k); }).join('、'));
        }
      });
    }

    var hasArt = slots.art !== undefined || slots.artMods !== undefined
      || emptySects.indexOf('神器') !== -1;
    if (hasArt) {
      out.push('', '## 神器', '');
      if (slots.art !== undefined) {
        out.push('神器：' + slots.art);
      }
      if (slots.artMods !== undefined) {
        out.push('模组：' + slots.artMods.map(function (k) { return showOf(p, k); }).join('、'));
      }
    }

    if (m.stats) {
      out.push('', '## 六维', '');
      out.push('六维：' + STATS.map(function (s, i) {
        var v = m.stats[i];
        return v ? s + ' ' + v : s;
      }).join(' ｜ '));
    }

    if (m.notesMd !== undefined) {
      out.push('', '## 注解', '', m.notesMd);
    }

    var body = out.join('\n');
    return isSet ? body : body + '\n';
  }

  function iconTag(iconPath, size, up, eager) {
    if (!iconPath) return '';
    var load = eager ? 'fetchpriority="high"' : 'loading="lazy"';
    return '<img src="' + esc(up + iconPath) + '" alt="" width="' + size +
      '" height="' + size + '" ' + load + '>';
  }

  function glyphSvg(key, used) {
    var idx = GLYPH_KEYS.indexOf(key);
    if (idx < 0) return '';
    used[idx] = 1;
    return '<svg class="gl" aria-hidden="true"><use href="#gl' + idx + '"/></svg>';
  }

  function spriteHtml(used) {
    var syms = '';
    for (var i = 0; i < GLYPH_KEYS.length; i++) {
      if (used[i]) {
        syms += '<symbol id="gl' + i + '" viewBox="0 0 16 16"><path d="' + GLYPH_PATHS[i] + '"/></symbol>';
      }
    }
    return syms ? '<svg aria-hidden="true" style="display:none">' + syms + '</svg>' : '';
  }

  function itemHtml(pool, k, opts, up) {
    var e = pool[k];
    if (!e) return '';
    var cls = (opts && opts.cls) || 'item';
    var bare = !!(opts && opts.bare);
    var tail = (opts && opts.tail) || '';
    var labelOverride = (opts && opts.label) || '';
    var name = e[0];
    var page = e[1];
    var anchor = e[2];
    var q = e[3];
    var icon = e[4];
    var token = e[5];
    var sub = e[6];
    var dKind = e[7];

    var ic = iconTag(icon, CELL_ICON[cls] || 32, up, false);
    var shown = labelOverride || name;
    var label = token ? '<span class="' + esc(token) + '">' + esc(shown) + '</span>' : esc(shown);
    var subHtml = sub ? '<span class="sub">' + esc(sub) + '</span>' : '';
    var qStr = q ? '?q=' + q : '';
    var dAttr = dKind != null
      ? ' data-d="' + esc(page + '\t' + name + '\t' + dKind).replace(/\t/g, '&#9;') + '"'
      : '';
    var cell = '<a class="' + cls + '"' + dAttr + ' href="' + esc(up + page + '/index.html') +
      qStr + '#' + esc(anchor) + '">' + ic + '<span class="nm">' + label + subHtml + tail + '</span></a>';
    return bare ? cell : '<li>' + cell + '</li>';
  }

  function wpnLinkHtml(scope, rawKey, perks, up) {
    var s = String(rawKey || '');
    var hashIdx = s.indexOf('#');
    var k = (hashIdx >= 0 ? s.slice(hashIdx + 1) : s).trim();
    if (!k) return '';
    var qs = '';
    if (scope === 'sets') {
      if (k.indexOf('set:') !== 0) return '';
      qs = 's=sets&w=' + encodeURIComponent(k);
    } else if (scope === 'armor') {
      if (!/^\d+$/.test(k)) return '';
      qs = 's=armor&w=' + k;
    } else {
      if (!/^\d+$/.test(k)) return '';
      qs = 'w=' + k;
      var pks = [];
      (perks || []).forEach(function (p) {
        var ps = String(p || '');
        var hi = ps.indexOf('#');
        var pk = hi >= 0 ? ps.slice(hi + 1).trim() : '';
        if (/^\d+$/.test(pk)) pks.push(pk);
      });
      if (pks.length) qs += '&perks=' + pks.join(',');
    }
    return '<a class="to-wpn" href="' + esc(up + 'weapons/index.html?' + qs) +
      '" title="在军械库中查看与模拟属性" aria-label="在军械库中查看">军械库</a>';
  }

  function rigHtml(cells, tool) {
    var guns = 0;
    for (var i = 0; i < cells.length; i++) {
      if (cells[i].indexOf('item gun') !== -1) guns++;
    }
    var n = guns * 15 + (cells.length - guns) * 10;
    return '<div class="rig" style="--n:' + n + ';--c:' + cells.length + '">' +
      cells.join('') + (tool || '') + '</div>';
  }

  function groupHtml(title, cells, opts, used, up) {
    opts = opts || {};
    var n = opts.cols != null ? opts.cols : cells.length;
    var bar = '';
    if (title) {
      var mark = opts.icon
        ? '<img class="gl-img" src="' + esc(up + opts.icon) + '" alt="" width="32" height="32">'
        : glyphSvg(opts.key || title, used);
      bar = '<h3' + (opts.icon ? ' class="art"' : '') + '>' + mark + '<span>' + esc(title) + '</span></h3>';
    }
    return '<div class="slot" style="--n:' + n + '">' + bar +
      '<ul class="cells">' + cells.join('') + '</ul></div>';
  }

  function rowHtml(panels, cls) {
    return '<div class="slot-row' + (cls ? ' ' + cls : '') + '">' + panels.join('') + '</div>';
  }

  function peopleHtml(by) {
    return (by || []).map(function (pair) {
      var body = '<span class="nm">' + esc(pair[0]) + '</span>';
      return typeof pair[1] === 'string' && /^https?:\/\//i.test(pair[1])
        ? '<a class="who" href="' + esc(pair[1]) + '" target="_blank" rel="noopener">' + body + '</a>'
        : '<span class="who">' + body + '</span>';
    }).join('');
  }

  function facetsHtml(scenes, tags) {
    var out = '';
    if (scenes && scenes.length) {
      out += '<div><p class="by-label">适用环境</p><ul class="tags">' +
        scenes.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    }
    if (tags && tags.length) {
      out += '<div><p class="by-label">标签</p><ul class="tags">' +
        tags.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    }
    return out ? '<div class="facets">' + out + '</div>' : '';
  }

  function dimBtnHtml(m) {
    var skipped = m.skippedMods || [];
    var tip = skipped.length
      ? ' title="' + esc('通用模组（' + skipped.join('、') + '）未指定属性变体，导入后需在 DIM 内手动选择') + '"'
      : '';
    return '<a class="op dim" href="' + esc(dimUrl(m.dim)) + '"' + tip +
      ' target="_blank" rel="noopener">导入 DIM</a>';
  }

  function calcBtnHtml(season, slug, memberIdx, up) {
    var qs = 'from=' + encodeURIComponent(season) + '/' + encodeURIComponent(slug);
    if (memberIdx != null) qs += '&mi=' + memberIdx;
    return '<a class="op calc-go" href="' + esc(up + 'calc/index.html?' + qs) + '">攻防计算</a>';
  }

  function likeBtnHtml(season, slug) {
    return '<button class="op like" type="button" data-like="' + esc(season + '_' + slug) +
      '" aria-pressed="false" disabled><span aria-hidden="true">\u2665\ufe0e</span> <b></b></button>';
  }

  function coreMosaicHtml(pool, coreKeys, size, up, eager) {
    if (!coreKeys || !coreKeys.length) return '';
    if (coreKeys.length === 1) {
      var e = pool[coreKeys[0]];
      return e ? iconTag(e[4], size, up, eager) : '';
    }
    var tile = Math.floor((size - 6) / 2);
    var imgs = coreKeys.map(function (k) {
      var e = pool[k];
      return e ? iconTag(e[4], tile, up, eager) : '';
    }).join('');
    return '<span class="core-mosaic" style="--sz:' + size + 'px;--tile:' + tile + 'px">' + imgs + '</span>';
  }

  function statsCardHtml(stats, used) {
    var items = STATS.map(function (want, i) {
      var val = (stats && stats[i]) ? stats[i] : '—';
      return '<li>' + glyphSvg(want, used) + '<span class="nm">' + want +
        '</span><span class="val">' + esc(val) + '</span></li>';
    }).join('');
    return '<div class="slot stats-card" style="--n:3"><ul class="stats">' + items + '</ul></div>';
  }

  function blocksHtml(m, shard, ns, used, up) {
    var pool = shard.pool || {};
    var moves = shard.moves || {};
    var arts = shard.arts || {};
    var slots = m.slots || {};
    var out = [];

    var skills = [];
    (slots.grenade || []).forEach(function (k) { skills.push(itemHtml(pool, k, null, up)); });
    (slots.melee || []).forEach(function (k) { skills.push(itemHtml(pool, k, null, up)); });
    (slots.move || []).forEach(function (mvName) {
      var mvIcon = moves[mvName] || '';
      skills.push('<li><span class="item move">' +
        (mvIcon ? '<img src="' + esc(up + mvIcon) + '" alt="" width="32" height="32" loading="lazy">' : '') +
        '<span class="nm">' + esc(mvName) + '</span></span></li>');
    });
    (slots.classAbility || []).forEach(function (k) { skills.push(itemHtml(pool, k, null, up)); });

    var clsKey = (shard.clsPool && shard.clsPool[m.cls]) || m.clsKey;
    var elemKey = shard.elemPool && shard.elemPool[m.cls + '\t' + m.br];
    var ident = [
      itemHtml(pool, clsKey, null, up),
      itemHtml(pool, elemKey, { label: m.br }, up)
    ].filter(Boolean);
    skills = skills.filter(Boolean);
    var superCells = (slots.super || []).map(function (k) { return itemHtml(pool, k, null, up); }).filter(Boolean);
    var aspectCells = (slots.aspect || []).map(function (k) { return itemHtml(pool, k, null, up); }).filter(Boolean);
    var fragCells = (slots.fragment || []).map(function (k) { return itemHtml(pool, k, null, up); }).filter(Boolean);

    var row1 = [];
    if (ident.length) row1.push(groupHtml('职业', ident, { key: '职业' }, used, up));
    if (superCells.length) row1.push(groupHtml('超能', superCells, null, used, up));
    if (skills.length) row1.push(groupHtml('技能', skills, null, used, up));
    var row2 = [];
    if (aspectCells.length) row2.push(groupHtml('星相', aspectCells, null, used, up));
    if (fragCells.length) row2.push(groupHtml('碎片', fragCells, null, used, up));
    if (row1.length || row2.length) {
      out.push('<section class="block" id="' + ns + 'sec-1">');
      out.push('<h2 class="sect-label">职业</h2>');
      if (row1.length) out.push(rowHtml(row1));
      if (row2.length) out.push(rowHtml(row2));
      out.push('</section>');
    }

    var rigs = [];
    if (slots.exGun) {
      var exGunKey = slots.exGun[0];
      var exPerkKeys = slots.exGun[1] || [];
      var gunCell = itemHtml(pool, exGunKey, { cls: 'item gun', bare: true }, up);
      var exLink = wpnLinkHtml(
        'wpn',
        showOf(pool, exGunKey),
        exPerkKeys.map(function (pk) { return showOf(pool, pk); }),
        up
      );
      if (exPerkKeys.length) {
        var pCells = exPerkKeys.map(function (pk) {
          return itemHtml(pool, pk, { cls: 'item perk-cell', bare: true }, up);
        }).join('');
        rigs.push('<div class="rig ex-rig" style="--n:25;--c:2">' + gunCell +
          '<div class="ex-perks">' + pCells + '</div>' + exLink + '</div>');
      } else {
        rigs.push(rigHtml([gunCell], exLink));
      }
    }
    (slots.guns || []).forEach(function (g) {
      var gk = g[0];
      var pks = g[1] || [];
      var cells = [itemHtml(pool, gk, { cls: 'item gun', bare: true }, up)];
      pks.forEach(function (pk) {
        cells.push(itemHtml(pool, pk, { cls: 'item perk-cell', bare: true }, up));
      });
      var tool = wpnLinkHtml('wpn', showOf(pool, gk), pks.map(function (pk) { return showOf(pool, pk); }), up);
      rigs.push(rigHtml(cells, tool));
    });
    if (rigs.length) {
      out.push('<section class="block" id="' + ns + 'sec-2">');
      out.push('<h2 class="sect-label">武器</h2>');
      out.push(rowHtml(rigs));
      out.push('</section>');
    }

    if (slots.art && slots.artMods && slots.artMods.length) {
      var modCells = slots.artMods.map(function (k) { return itemHtml(pool, k, null, up); });
      out.push('<section class="block" id="' + ns + 'sec-3">');
      out.push('<h2 class="sect-label">神器模组</h2>');
      out.push(rowHtml([groupHtml(slots.art, modCells, { icon: arts[slots.art] || '' }, used, up)]));
      out.push('</section>');
    }

    var exArmor = slots.exArmor || [];
    var lead = [];
    if (exArmor.length) {
      var spiritsHtml = exArmor.length > 1
        ? '<div class="spirits">' + exArmor.slice(1).map(function (k) {
            return itemHtml(pool, k, { cls: 'item gear', bare: true }, up);
          }).join('') + '</div>'
        : '';
      lead.push('<li class="pair">' +
        itemHtml(pool, exArmor[0], { cls: 'item gear', bare: true }, up) +
        spiritsHtml + wpnLinkHtml('armor', showOf(pool, exArmor[0]), null, up) + '</li>');
    }
    (slots.sets || []).forEach(function (s) {
      var sk = s[0];
      var cnt = s[1];
      lead.push('<li>' +
        itemHtml(pool, sk, {
          cls: 'item set',
          bare: true,
          tail: '<span class="pc">' + esc(cnt) + '</span>'
        }, up) +
        wpnLinkHtml('sets', showOf(pool, sk), null, up) + '</li>');
    });
    var leadPanels = [];
    if (lead.length) {
      leadPanels.push(groupHtml('', lead, { cols: lead.length + (exArmor.length > 1 ? 1 : 0) }, used, up));
    }
    leadPanels.push(statsCardHtml(m.stats, used));

    out.push('<section class="block" id="' + ns + 'sec-4">');
    out.push('<h2 class="sect-label">护甲</h2>');
    out.push(rowHtml(leadPanels, 'lead'));
    var partPanels = [];
    var parts = slots.parts || {};
    PARTS.forEach(function (part) {
      var got = parts[part];
      if (got && got.length) {
        partPanels.push(groupHtml(
          PART_LABEL[part],
          got.map(function (k) { return itemHtml(pool, k, null, up); }),
          { key: part, cols: 1 },
          used,
          up
        ));
      }
    });
    if (partPanels.length) out.push(rowHtml(partPanels));
    out.push('</section>');

    if (m.notesHtml) {
      out.push('<section class="block" id="' + ns + 'sec-5">');
      out.push('<h2 class="sect-label">注解</h2>');
      out.push(m.notesHtml);
      out.push('</section>');
    }
    return out.join('\n');
  }

  function renderBuildHtml(build, shard, slug, opts) {
    opts = opts || {};
    var up = opts.up != null ? opts.up : '../../';
    var pool = shard.pool || {};
    var season = shard.season || '';
    var seasonCn = shard.seasonCn || '';
    var used = {};
    var tipSw = '<button class="toggle tipsw" type="button" data-tip-sw>详情开关</button>';
    var out = [];

    function buildHeadHtml(coreInner, title, topActsHtml, clsHtml, descHtml, tags, footActsHtml) {
      var byHtml = build.by && build.by.length
        ? '<span class="by-inline"><span class="by-label">推荐者</span>' + peopleHtml(build.by) + '</span>'
        : '';
      var fHtml = facetsHtml(build.sc, tags);
      var footInner = fHtml + (footActsHtml ? '<div class="head-acts">' + footActsHtml + '</div>' : '');
      var h = [
        '<header class="build-head is-view">',
        '<div class="core"><span class="node">' + coreInner + '</span></div>',
        '<div class="build-id">',
        '<div class="id-row"><h1>' + esc(title) + '</h1><div class="head-acts">' + topActsHtml + '</div></div>',
        '<p class="cls">' + clsHtml +
          '<span class="season">' + esc(season.toUpperCase()) + ' · ' + esc(seasonCn) + '</span>' +
          byHtml + '</p>'
      ];
      if (descHtml) h.push('<p class="desc">' + descHtml + '</p>');
      if (footInner) h.push('<div class="build-foot">' + footInner + '</div>');
      h.push('</div></header>');
      return h.join('\n');
    }

    if (build.set > 0) {
      var members = build.members || [];
      var whoSet = {};
      members.forEach(function (m) { whoSet[m.cls] = 1; });
      var who = CLASSES.filter(function (c) { return whoSet[c]; });
      var badge = who.length === 1
        ? iconTag(pool[shard.clsPool[who[0]]][4], 32, up, false) + esc(who[0])
        : '多职业';
      out.push(buildHeadHtml(
        coreMosaicHtml(pool, build.cores, 96, up, true),
        build.t,
        likeBtnHtml(season, slug) + '<span class="op-sep" aria-hidden="true"></span>' + tipSw,
        badge + ' · ' + members.length + ' 套 · ' + esc(build.tr),
        build.descHtml,
        build.tag
      ));
      if (build.verdictHtml) {
        out.push('<aside class="verdict"><p class="by-label">审核意见</p>\n' + build.verdictHtml + '\n</aside>');
      }
      if (build.introHtml) {
        out.push('<section class="block" id="why"><h2 class="sect-label">合集介绍</h2>\n' +
          build.introHtml + '\n</section>');
      }
      var brSet = {};
      members.forEach(function (m) { if (m.br) brSet[m.br] = 1; });
      var sameCls = who.length === 1;
      var sameBr = Object.keys(brSet).length === 1;
      out.push('<div class="set-wrap">');
      out.push('<nav class="set-list" aria-label="合集内的配装">');
      out.push('<p class="by-label">' + members.length + ' 套' +
        '<button class="toggle viewsw" type="button" data-setview aria-pressed="false">展开全部</button></p>');
      out.push('<ol>');
      members.forEach(function (m, i) {
        var n = i + 1;
        var brSlug = BRANCH[m.br] || m.br;
        var coreE = pool[m.core];
        var mtags = (m.tag || []).join('、');
        var whoHtml = '';
        if (!sameCls) {
          whoHtml = '<i class="who">' + esc(m.cls) + ' · <em class="el-' + esc(brSlug) + '">' + esc(m.br) + '</em></i>';
        } else if (!sameBr) {
          whoHtml = '<i class="who"><em class="el-' + esc(brSlug) + '">' + esc(m.br) + '</em></i>';
        }
        var subHtml = (whoHtml || mtags)
          ? '<small class="set-sub">' + whoHtml + (mtags ? '<span>' + esc(mtags) + '</span>' : '') + '</small>'
          : '';
        out.push('<li class="b-' + esc(brSlug) + '"><a href="#set-' + n + '">' +
          (coreE ? iconTag(coreE[4], 32, up, false) : '') +
          '<b>' + esc(m.t) + '</b>' + subHtml + '</a></li>');
      });
      out.push('</ol></nav><div class="set-body">');
      members.forEach(function (m, i) {
        var n = i + 1;
        var brSlug = BRANCH[m.br] || m.br;
        var role = (m.tag || []).join('、');
        var clsE = pool[shard.clsPool[m.cls]];
        out.push('<section class="set-one b-' + esc(brSlug) + '" id="set-' + n + '">');
        out.push('<header class="one-head">');
        out.push('<div class="id-row"><h2>' + esc(m.t) + '</h2><div class="head-acts">' +
          '<button class="op copy" type="button" data-member="' + i + '">复制配装</button>' +
          dimBtnHtml(m) +
          calcBtnHtml(season, slug, i, up) +
          '<button class="op shot" type="button" data-shot=".set-one">导出图片</button></div></div>');
        out.push('<p class="cls">' + (clsE ? iconTag(clsE[4], 32, up, false) : '') +
          esc(m.cls) + ' · <span class="el-' + esc(brSlug) + '">' + esc(m.br) + '</span>' +
          (role ? ' · ' + esc(role) : '') + '</p>');
        if (m.descHtml) out.push('<p class="desc">' + m.descHtml + '</p>');
        out.push('</header>');
        out.push(blocksHtml(m, shard, 'set' + n + '-', used, up));
        out.push('</section>');
      });
      out.push('</div></div>');
    } else {
      var m0 = build.members[0];
      var brSlug0 = BRANCH[m0.br] || m0.br;
      var coreE0 = pool[m0.core];
      var clsE0 = pool[shard.clsPool[m0.cls]];
      out.push(buildHeadHtml(
        coreE0 ? iconTag(coreE0[4], 96, up, true) : '',
        m0.t,
        likeBtnHtml(season, slug) + tipSw,
        (clsE0 ? iconTag(clsE0[4], 32, up, false) : '') +
          esc(m0.cls) + ' · <span class="el-' + esc(brSlug0) + '">' + esc(m0.br) + '</span> · ' +
          esc(build.tr),
        m0.descHtml,
        m0.tag,
        '<button class="op copy" type="button" data-member="0">复制配装</button>' +
          dimBtnHtml(m0) +
          calcBtnHtml(season, slug, null, up) +
          '<button class="op shot" type="button" data-shot="main">导出图片</button>'
      ));
      if (build.verdictHtml) {
        out.push('<aside class="verdict"><p class="by-label">审核意见</p>\n' + build.verdictHtml + '\n</aside>');
      }
      out.push(blocksHtml(m0, shard, '', used, up));
    }

    var body = out.join('\n');
    var spr = spriteHtml(used);
    return spr ? spr + '\n' + body : body;
  }

  function parseId(search, seasons) {
    var raw = new URLSearchParams(search || '').get('id') || '';
    var parts = raw.split('/');
    if (parts.length !== 2) return null;
    if (!seasons || !Object.prototype.hasOwnProperty.call(seasons, parts[0]) || !seasons[parts[0]]) return null;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(parts[1])) return null;
    return { season: parts[0], slug: parts[1] };
  }

  function renderError(main, msg) {
    main.className = '';
    main.removeAttribute('data-tier');
    main.innerHTML = '<section class="block" role="alert">' +
      '<h2 class="sect-label">配装未找到</h2>' +
      '<p class="empty">' + esc(msg || '配装不存在或已下架。') + '</p>' +
      '<p><a class="op" href="../index.html">返回配装推荐</a> ' +
      '<a class="op" href="../sets/index.html">查看配装合集</a></p>' +
      '</section>';
  }

  function updateNav(title, isSet, seasonCn) {
    var nav = document.querySelector('.site-nav');
    if (!nav) return;
    var homes = nav.querySelectorAll('a.home');
    if (homes.length >= 2) {
      homes[1].href = isSet ? '../sets/index.html' : '../index.html';
      homes[1].textContent = isSet ? '配装合集' : '配装推荐';
    }
    var cur = nav.querySelector('[aria-current="page"]');
    if (cur) {
      cur.textContent = title;
      if (seasonCn) {
        var step = nav.querySelector('.step');
        if (!step) {
          var sep = document.createElement('span');
          sep.className = 'sep';
          sep.textContent = '/';
          step = document.createElement('span');
          step.className = 'step';
          cur.parentNode.insertBefore(step, cur);
          cur.parentNode.insertBefore(sep, cur);
        }
        step.textContent = seasonCn;
      }
    }
  }

  function updateFooter(stamp, footNote) {
    var el = document.querySelector('.site-foot .stamp');
    if (!el || !stamp) return;
    el.textContent = '更新 ' + stamp;
    var p = el.parentNode;
    if (p && footNote) {
      while (el.nextSibling) p.removeChild(el.nextSibling);
      p.appendChild(document.createTextNode('，' + footNote));
    }
  }

  function attachCopy(main, build, shard) {
    function tip(b, t) {
      b.dataset.tip = t;
      setTimeout(function () { delete b.dataset.tip; }, 1600);
    }
    main.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button.copy');
      if (!b) return;
      var idx = parseInt(b.dataset.member || '0', 10) || 0;
      var text = toMarkdown(build, idx, shard.pool);
      if (!navigator.clipboard) {
        var host = b.closest('.set-one') || main;
        var pre = host.querySelector('pre.src-fallback');
        if (!pre) {
          pre = document.createElement('pre');
          pre.className = 'src-fallback';
          host.appendChild(pre);
        }
        pre.textContent = text;
        pre.hidden = false;
        var r = document.createRange();
        r.selectNode(pre);
        var sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(r);
        }
        tip(b, '已选中，按 ⌘C');
        return;
      }
      navigator.clipboard.writeText(text).then(
        function () { tip(b, '已复制'); },
        function (x) { tip(b, '复制失败 ' + (x && x.name ? x.name : '')); }
      );
    });
  }

  function bootView(main) {
    var shards = {};
    var seasons = {};
    try { shards = JSON.parse(main.dataset.shards || '{}'); } catch {}
    try { seasons = JSON.parse(main.dataset.seasons || '{}'); } catch {}

    var parsed = parseId(location.search, seasons);
    if (!parsed) {
      renderError(main, '配装不存在或已下架。');
      return Promise.resolve(null);
    }

    var ver = shards[parsed.season] || '';
    var q = ver ? '?v=' + encodeURIComponent(ver) : '';
    var gzUrl = '../shards/' + parsed.season + '.json.gz' + q;

    return window.starsideBoot.loadGz(gzUrl).then(function (shard) {
      var build = shard && shard.builds && Object.prototype.hasOwnProperty.call(shard.builds, parsed.slug)
        ? shard.builds[parsed.slug]
        : null;
      if (!build) {
        renderError(main, '配装不存在或已下架。');
        return null;
      }
      var isSet = build.set > 0;
      var title = isSet ? build.t : build.members[0].t;
      var br = build.members[0].br;
      var brSlug = BRANCH[br] || br;

      main.className = (isSet ? 'set ' : '') + 'b-' + brSlug;
      main.dataset.tier = build.tr;
      main.innerHTML = renderBuildHtml(build, shard, parsed.slug, { up: '../../' });

      document.title = title + ' · ' + (isSet ? '配装合集' : '配装推荐') + ' · Starside';
      updateNav(title, isSet, shard.seasonCn || '');
      updateFooter(build.u, build.foot || '');
      attachCopy(main, build, shard);

      if (window.starsideLikes && typeof window.starsideLikes.mount === 'function') {
        window.starsideLikes.mount();
      }
      if (window.starsideTip && typeof window.starsideTip.paint === 'function') {
        window.starsideTip.paint();
      }
      if (isSet && window.starsideSet && typeof window.starsideSet.init === 'function') {
        window.starsideSet.init(main);
      }
      return build;
    }).catch(function (err) {
      console.error('配装详情载入失败', err);
      renderError(main, '配装数据载入失败：' + (err && err.message ? err.message : String(err)));
      return null;
    });
  }

  if (typeof document !== 'undefined') {
    var viewMain = document.getElementById('build-view');
    if (viewMain && window.starsideBoot) {
      bootView(viewMain);
    }
  }

  return {
    toMarkdown: toMarkdown,
    dimUrl: dimUrl,
    renderBuildHtml: renderBuildHtml,
    parseId: parseId,
    bootView: bootView
  };
});
