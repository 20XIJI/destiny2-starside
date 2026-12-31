(function () {
  'use strict';

  var LEGACY_DRAFT_KEY = 'ss_poster_draft_v1';
  var IMAGE_DATA = /^data:image\/(png|jpeg|webp|gif);base64,/i;
  var SCALE = 2;
  var EXPORT_PAD = 28;
  var dlgMod = null;
  var confirming = false;

  function getDialog() {
    return dlgMod || (dlgMod = import('../assets/dialog.js'));
  }

  function cssTok(name) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (!v) throw new Error('缺少 CSS 令牌：' + name);
    return v;
  }

  var C_INK = cssTok('--ink');
  var C_BONE = cssTok('--bone');
  var C_SOLAR = cssTok('--c-solar');
  var C_ARC = cssTok('--c-arc');

  var TOKENS = [
    ['solar', '烈日', C_SOLAR, 1, 1],
    ['arc', '电弧', C_ARC, 1, 1],
    ['void', '虚空', cssTok('--c-void'), 1, 1],
    ['stasis', '冰影', cssTok('--c-stasis'), 1, 1],
    ['strand', '缚丝', cssTok('--c-strand'), 1, 1],
    ['prism', '棱镜', cssTok('--c-prism'), 1, 1],
    ['exotic', '异域', cssTok('--c-exotic'), 1, 1],
    ['enemy', '警告', cssTok('--c-enemy'), 0, 0],
    ['note', '注解', cssTok('--c-note'), 0, 0]
  ];

  var ACCENTS = [['bone', '骨白', C_BONE]].concat(
    TOKENS.filter(function (t) { return t[3]; }).map(function (t) {
      return [t[0], t[0] === 'exotic' ? '异域金' : t[1], t[2]];
    })
  );

  var AUTO_TERMS = TOKENS.filter(function (t) { return t[4]; });

  var TOKEN_CLS = {
    solar: 'el-solar',
    arc: 'el-arc',
    void: 'el-void',
    stasis: 'el-stasis',
    strand: 'el-strand',
    prism: 'el-prismatic',
    exotic: 'exotic',
    legend: 'kind',
    artifact: 'art-perk',
    buff: 'buff',
    enemy: 'enemy',
    note: 'note',
    'el-solar': 'el-solar',
    'el-arc': 'el-arc',
    'el-void': 'el-void',
    'el-stasis': 'el-stasis',
    'el-strand': 'el-strand',
    'el-prismatic': 'el-prismatic',
    'art-perk': 'art-perk'
  };

  function todayStr() {
    var d = new Date();
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    return d.getFullYear() + '.' + m + '.' + day;
  }

  var TEMPLATES = {
    raid: {
      name: '活动通知',
      tag: '活动通知',
      pub: '星尘小队',
      variant: 'telemetry',
      accent: C_ARC,
      md: [
        '# 周五晚「救赎的边缘」突袭开荒安排',
        '',
        '本周五 20:00 准时发车，预计流程 2.5 小时，请提前备好对应分支与输出配装。',
        '',
        '> 集合提醒：请于 **19:50** 前进语音，确保已完成 `催化解锁` 并备好 {exotic|异域} 重武器与备用弹药模组。',
        '',
        '## 分组与配装建议',
        '',
        '- **1–2 关清怪与控场**：推荐 {strand|缚丝} 织造铠甲或 {stasis|冰影} 控场构筑，优先处理 {enemy|折磨者} 与高威胁勇士。',
        '- **3–4 关机制与生存**：{void|虚空} 覆盖护盾与 {solar|烈日} 治疗手雷容错最高，{note|（新人提前看一遍第四关雕像换位图）}。',
        '- **尾王阶段输出**：主手备好 {arc|电弧} / {prism|棱镜} 快速充能构筑，团队常驻 {buff|光焰之井} + {exotic|牵引器火炮}。',
        '',
        '## 队伍分工表',
        '',
        '| 位置 | 成员 | 推荐分支 | 关键职责 |',
        '|---|---|---|---|',
        '| 1–2 号位 | 队长 / 副指挥 | {solar|烈日} 术士 | 插井 + 机制报点 |',
        '| 3–4 号位 | 主输出组 | {prism|棱镜} 猎人 | 爆发输出 + 清勇士 |',
        '| 5–6 号位 | 机动补位 | {void|虚空} 泰坦 | 护盾保活 + 拆共振 |'
      ].join('\n')
    },
    clan: {
      name: '战队招新',
      tag: '战队招新',
      pub: '示例战队',
      variant: 'dispatch',
      accent: C_SOLAR,
      md: [
        '# 赛季活跃小队招募开荒队友',
        '',
        '主打每周末 PvE 突袭、地牢与宗师日落，欢迎稳定开麦、愿意学机制的守护者加入。',
        '',
        '> 招新窗口：本周开放 **4 个名额**，不卡光等，重在沟通与守时。',
        '',
        '## 活动内容',
        '',
        '- **每周突袭**：固定周五、周六 20:30 组织教学与速刷车。',
        '- **宗师与地牢**：日常群内随时拼车，双人/三人高难成就互助。',
        '- **配装交流**：群内分享各赛季 {solar|烈日} / {prism|棱镜} 实用构筑。',
        '',
        '## 入队方式',
        '',
        '1. 申请前请备好常用语音软件并确认可正常开麦。',
        '2. 私信管理员发送 Bungie ID 与常玩职业即可入群。'
      ].join('\n')
    },
    brief: {
      name: '规则简报',
      tag: '规则简报',
      pub: '',
      variant: 'brief',
      accent: C_BONE,
      md: [
        '# 群内组队与发车约定',
        '',
        '为了减少等车与鸽车成本，发车与报名统一遵循以下简单约定。',
        '',
        '## 基本原则',
        '',
        '- **提前报名**：发车前 30 分钟确认坑位，临时有事请尽早在群内说明。',
        '- **教学友好**：标注「教学车」的队伍允许零基础参与，拒绝压力与甩锅。',
        '- **进度透明**：接手残局或跳关前需在报名表里写明当前进度节点。',
        '',
        '---',
        '',
        '有任何建议欢迎随时在群内反馈，祝大家出金顺利。'
      ].join('\n')
    }
  };

  var TEMPLATE_KEYS = Object.keys(TEMPLATES);

  function isBuiltIn(field, val) {
    return TEMPLATE_KEYS.some(function (k) { return TEMPLATES[k][field] === val; });
  }

  function hasCustomBody(md) {
    var s = String(md || '');
    return Boolean(s.trim()) && !isBuiltIn('md', s);
  }

  function hasCustomDraft() {
    if (hasCustomBody(state.md)) return true;
    if (state.pub.trim() && !isBuiltIn('pub', state.pub)) return true;
    if (state.tag.trim() && !isBuiltIn('tag', state.tag)) return true;
    return false;
  }

  var imgStore = Object.create(null);
  var imgSeq = 0;

  var state = {
    variant: 'telemetry',
    accent: C_ARC,
    width: 760,
    tag: TEMPLATES.raid.tag,
    date: todayStr(),
    pub: TEMPLATES.raid.pub,
    autoColor: true,
    md: TEMPLATES.raid.md
  };

  function usedImgIds(md) {
    var ids = Object.create(null);
    var re = /img:\/\/(\d+)/g;
    var m;
    while ((m = re.exec(String(md || ''))) !== null) ids[m[1]] = true;
    return ids;
  }

  function restoreDraft(saved) {
    if (!saved || typeof saved.md !== 'string') throw new Error('草稿格式错误');
    if (saved.variant === 'telemetry' || saved.variant === 'brief' || saved.variant === 'dispatch') state.variant = saved.variant;
    if (typeof saved.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(saved.accent)) state.accent = saved.accent;
    if (saved.width === 640 || saved.width === 760 || saved.width === 920) state.width = saved.width;
    if (typeof saved.tag === 'string') state.tag = saved.tag;
    if (typeof saved.date === 'string') state.date = saved.date;
    if (typeof saved.pub === 'string') state.pub = saved.pub;
    if (typeof saved.autoColor === 'boolean') state.autoColor = saved.autoColor;
    state.md = saved.md;
    if (saved.imgs && typeof saved.imgs === 'object') {
      Object.keys(saved.imgs).forEach(function (k) {
        var v = saved.imgs[k];
        if (/^\d+$/.test(k) && typeof v === 'string' && IMAGE_DATA.test(v)) imgStore[k] = v;
      });
    }
    Object.keys(usedImgIds(state.md)).concat(Object.keys(imgStore)).forEach(function (k) {
      var n = Number(k);
      if (Number.isSafeInteger(n) && n > imgSeq) imgSeq = n;
    });
  }

  function draftSnapshot() {
    var imgs = {};
    for (var id of Object.keys(usedImgIds(state.md))) {
      if (!imgStore[id]) return null;
      imgs[id] = imgStore[id];
    }
    return Object.assign({}, state, { imgs: imgs });
  }

  function openDraftDb() {
    return new Promise(function (resolve, reject) {
      var open = indexedDB.open('starside-poster', 1);
      open.onupgradeneeded = function () { open.result.createObjectStore('drafts'); };
      open.onerror = function () { reject(open.error); };
      open.onsuccess = function () { resolve(open.result); };
      open.onblocked = function () {
        open.onsuccess = function () { open.result.close(); };
        reject(new Error('本地草稿库被阻塞'));
      };
    });
  }

  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function autoColorPlain(text) {
    if (!state.autoColor) return text;
    var out = text;
    for (var i = 0; i < AUTO_TERMS.length; i++) {
      var tk = AUTO_TERMS[i][0];
      var term = AUTO_TERMS[i][1];
      out = out.split(term).join('<span class="' + TOKEN_CLS[tk] + '">' + term + '</span>');
    }
    return out;
  }

  function renderInline(raw) {
    var tokens = [];
    var holder = function (html) {
      var idx = tokens.length;
      tokens.push(html);
      return '\uE000' + idx + '\uE001';
    };

    var s = esc(raw);
    s = s.replace(/`([^`]+)`/g, function (_, c) {
      return holder('<code>' + c + '</code>');
    });
    s = s.replace(/\{([a-z]+(?:-[a-z]+)*)\|([^}]+)\}/g, function (m, tk, txt) {
      if (!Object.prototype.hasOwnProperty.call(TOKEN_CLS, tk)) return m;
      return holder('<span class="' + TOKEN_CLS[tk] + '">' + txt + '</span>');
    });
    s = s.replace(/\[([^\]]+)\]\(((?:[^()]|\([^()]*\))+)\)/g, function (_, label) {
      return holder('<span class="ps-link">' + label + '</span>');
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    var parts = s.split(/(<[^>]+>|\uE000\d+\uE001)/g);
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i] || parts[i][0] === '<' || parts[i][0] === '\uE000') continue;
      parts[i] = autoColorPlain(parts[i]);
    }
    return parts.join('').replace(/\uE000(\d+)\uE001/g, function (_, idx) {
      return tokens[Number(idx)] || '';
    });
  }

  function splitTableRow(line) {
    var s = line.trim().replace(/^\||\|$/g, '');
    var cells = [];
    var cur = '';
    var brace = 0;
    var code = false;
    for (var k = 0; k < s.length; k++) {
      var ch = s[k];
      if (ch === '`') {
        code = !code;
      } else if (!code && ch === '{') {
        brace++;
      } else if (!code && ch === '}' && brace > 0) {
        brace--;
      } else if (ch === '|' && !code && brace === 0) {
        cells.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function resolveImgSrc(raw) {
    var s = String(raw || '').trim();
    if (s.indexOf('img://') === 0) return imgStore[s.slice(6)] || '';
    if (IMAGE_DATA.test(s)) return s;
    if (/^https?:\/\//i.test(s)) return s;
    return '';
  }

  function renderMarkdown(md, extractHero, previewImgs) {
    var lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    var i = 0;
    var html = '';
    var heroTitle = '';
    var heroLead = '';

    while (i < lines.length) {
      var raw = lines[i];
      var ln = raw.trim();
      if (!ln) { i++; continue; }

      if (ln.indexOf('```') === 0) {
        var codeLines = [];
        i++;
        while (i < lines.length && lines[i].trim().indexOf('```') !== 0) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        html += '<pre><code>' + esc(codeLines.join('\n')) + '</code></pre>';
        continue;
      }

      if (ln.indexOf('# ') === 0) {
        var t = renderInline(ln.slice(2));
        i++;
        while (i < lines.length && !lines[i].trim()) i++;
        var lead = '';
        if (i < lines.length && !/^(?:#{1,3}\s|>|[-*]\s|\d+\.\s|\||```|-{3,}$|\*{3,}$|!\[)/.test(lines[i].trim())) {
          lead = renderInline(lines[i].trim());
          i++;
        }
        if (extractHero && !heroTitle) {
          heroTitle = t;
          heroLead = lead;
        } else {
          html += '<h1>' + t + '</h1>' + (lead ? '<p class="ps-lead">' + lead + '</p>' : '');
        }
        continue;
      }

      var hMatch = /^(#{2,3}) (.*)$/.exec(ln);
      if (hMatch) {
        var hTag = 'h' + hMatch[1].length;
        html += '<' + hTag + '>' + renderInline(hMatch[2]) + '</' + hTag + '>';
        i++;
        continue;
      }

      if (/^-{3,}$/.test(ln) || /^\*{3,}$/.test(ln)) {
        html += '<hr>';
        i++;
        continue;
      }

      var imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(ln);
      if (imgMatch) {
        var rawRef = imgMatch[2].trim();
        var src = resolveImgSrc(rawRef);
        if (src) {
          var cap = imgMatch[1] ? '<figcaption>' + esc(imgMatch[1]) + '</figcaption>' : '';
          var alt = imgMatch[1] || '插图';
          html += previewImgs
            ? '<figure class="ps-img" data-ps-img-idx="' + (previewImgs.push({ key: rawRef, src: src, alt: alt }) - 1) + '">' + cap + '</figure>'
            : '<figure class="ps-img"><img src="' + esc(src) + '" alt="' + esc(alt) + '">' + cap + '</figure>';
        } else if (rawRef.indexOf('img://') === 0) {
          html += '<p class="ps-img-miss">贴图已失效（' + esc(imgMatch[1] || rawRef) + '），请重新粘贴截图</p>';
        }
        i++;
        continue;
      }

      if (ln.indexOf('> ') === 0 || ln === '>') {
        var qs = [];
        while (i < lines.length && (lines[i].trim().indexOf('> ') === 0 || lines[i].trim() === '>')) {
          qs.push(renderInline(lines[i].trim().replace(/^>\s?/, '')));
          i++;
        }
        html += '<blockquote><p>' + qs.join('<br>') + '</p></blockquote>';
        continue;
      }

      if (ln[0] === '|' && i + 1 < lines.length && /^\|?[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
        var headCells = splitTableRow(ln);
        i += 2;
        var bodyRows = [];
        while (i < lines.length && lines[i].trim()[0] === '|') {
          bodyRows.push(splitTableRow(lines[i]));
          i++;
        }
        var ths = headCells.map(function (c) { return '<th>' + renderInline(c) + '</th>'; }).join('');
        var trs = bodyRows.map(function (r) {
          return '<tr>' + headCells.map(function (_, idx) {
            return '<td>' + renderInline(r[idx] || '') + '</td>';
          }).join('') + '</tr>';
        }).join('');
        html += '<table><thead><tr>' + ths + '</tr></thead><tbody>' + trs + '</tbody></table>';
        continue;
      }

      var listSpec = /^[-*]\s+/.test(ln)
        ? { re: /^[-*]\s+/, tag: 'ul', cls: 'ps-list' }
        : (/^\d+\.\s+/.test(ln) ? { re: /^\d+\.\s+/, tag: 'ol', cls: 'ps-ol' } : null);
      if (listSpec) {
        var listItems = [];
        while (i < lines.length && listSpec.re.test(lines[i].trim())) {
          listItems.push('<li>' + renderInline(lines[i].trim().replace(listSpec.re, '')) + '</li>');
          i++;
        }
        html += '<' + listSpec.tag + ' class="' + listSpec.cls + '">' + listItems.join('') + '</' + listSpec.tag + '>';
        continue;
      }

      html += '<p>' + renderInline(ln) + '</p>';
      i++;
    }

    return { html: html, heroTitle: heroTitle, heroLead: heroLead };
  }

  function fnv(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function lcg(seed) {
    var s = seed >>> 0;
    return function () {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function diamondPts(x, y, r) {
    return (
      x.toFixed(1) + ',' + (y - r).toFixed(1) + ' ' +
      (x + r).toFixed(1) + ',' + y.toFixed(1) + ' ' +
      x.toFixed(1) + ',' + (y + r).toFixed(1) + ' ' +
      (x - r).toFixed(1) + ',' + y.toFixed(1)
    );
  }

  var cachedSkyKey = '', cachedSkySvg = '';
  function buildSkySvg(width, seedText, accentHex) {
    var key = width + '\x1f' + (seedText || '') + '\x1f' + accentHex;
    if (key === cachedSkyKey) return cachedSkySvg;
    var H = 240;
    var rStar = lcg(0x57a251de);
    var out = [];
    var nStars = Math.round(width / 22);
    for (var i = 0; i < nStars; i++) {
      var sx = +(14 + rStar() * (width - 28)).toFixed(1);
      var sy = +(10 + Math.pow(rStar(), 1.35) * (H - 36)).toFixed(1);
      var sr = +(0.55 + rStar() * 0.95).toFixed(2);
      var sa = +(0.15 + rStar() * 0.42).toFixed(2);
      out.push('<circle cx="' + sx + '" cy="' + sy + '" r="' + sr + '" fill="' + C_BONE + '" fill-opacity="' + sa + '"/>');
      if (i < 2) {
        var len = +(5 + rStar() * 4).toFixed(1);
        out.push(
          '<path d="M' + (sx - len).toFixed(1) + ' ' + sy + 'H' + (sx + len).toFixed(1) +
          'M' + sx + ' ' + (sy - len).toFixed(1) + 'V' + (sy + len).toFixed(1) +
          '" stroke="' + C_BONE + '" stroke-opacity="' + (sa * 0.55).toFixed(2) + '" stroke-width="1"/>'
        );
      } else if (i === 2) {
        out.push('<circle cx="' + sx + '" cy="' + sy + '" r="3.4" fill="none" stroke="' + C_BONE + '" stroke-opacity="' + (sa * 0.55).toFixed(2) + '" stroke-width="1"/>');
      } else if (i === 3) {
        out.push(
          '<path d="M' + (sx - 2.5).toFixed(1) + ' ' + sy + 'H' + (sx + 2.5).toFixed(1) +
          'M' + sx + ' ' + (sy - 2.5).toFixed(1) + 'V' + (sy + 2.5).toFixed(1) +
          '" stroke="' + C_BONE + '" stroke-opacity="' + (sa * 0.65).toFixed(2) + '" stroke-width="1"/>'
        );
      }
    }

    var rCon = lcg(fnv(seedText || 'starside'));
    var baseX = width - 196;
    var pts = [];
    for (var k = 0; k < 5; k++) {
      var px = +(baseX + k * 38 + (rCon() - 0.5) * 20).toFixed(1);
      var py = +(58 + (k % 2 === 0 ? 18 : 66) + (rCon() - 0.5) * 30).toFixed(1);
      pts.push([px, py]);
    }
    var edges = [[0, 1], [1, 2], [2, 3], [3, 4], [1, 3]];
    var pathD = edges.map(function (e) {
      return 'M' + pts[e[0]][0] + ' ' + pts[e[0]][1] + 'L' + pts[e[1]][0] + ' ' + pts[e[1]][1];
    }).join('');
    out.push('<path d="' + pathD + '" fill="none" stroke="' + C_BONE + '" stroke-opacity="0.18" stroke-width="1"/>');

    var p0 = pts[0];
    var p1 = pts[1];
    out.push(
      '<line x1="' + p0[0] + '" y1="' + p0[1] + '" x2="' + p1[0] + '" y2="' + p1[1] +
      '" stroke="url(#ps-sky-streak)" stroke-width="1.4"/>'
    );
    out.push('<circle cx="' + p1[0] + '" cy="' + p1[1] + '" r="1.8" fill="' + C_BONE + '" fill-opacity="0.9"/>');

    pts.forEach(function (pt, idx) {
      var r = idx === 0 ? 3.5 : 2.3;
      out.push('<polygon points="' + diamondPts(pt[0], pt[1], r) + '" fill="' + C_BONE + '" fill-opacity="' + (idx === 0 ? '0.82' : '0.62') + '"/>');
      if (idx === 0) {
        out.push('<polygon points="' + diamondPts(pt[0], pt[1], 7.2) + '" fill="none" stroke="' + C_BONE + '" stroke-opacity="0.34" stroke-width="1"/>');
      }
    });

    cachedSkyKey = key;
    return (cachedSkySvg =
      '<svg class="ps-sky" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + H + '" aria-hidden="true">' +
      '<defs>' +
      '<linearGradient id="ps-sky-fade-g" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#fff" stop-opacity="1"/>' +
      '<stop offset="56%" stop-color="#fff" stop-opacity="0.88"/>' +
      '<stop offset="100%" stop-color="#fff" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<mask id="ps-sky-fade"><rect width="' + width + '" height="' + H + '" fill="url(#ps-sky-fade-g)"/></mask>' +
      '<linearGradient id="ps-sky-haze" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + C_BONE + '" stop-opacity="0"/>' +
      '<stop offset="50%" stop-color="' + C_BONE + '" stop-opacity="0.036"/>' +
      '<stop offset="100%" stop-color="' + C_BONE + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ps-sky-streak" gradientUnits="userSpaceOnUse" x1="' + p0[0] + '" y1="' + p0[1] + '" x2="' + p1[0] + '" y2="' + p1[1] + '">' +
      '<stop offset="0%" stop-color="' + accentHex + '" stop-opacity="0"/>' +
      '<stop offset="100%" stop-color="' + accentHex + '" stop-opacity="0.88"/>' +
      '</linearGradient>' +
      '</defs>' +
      '<g mask="url(#ps-sky-fade)">' +
      '<rect x="-80" y="34" width="' + (width + 160) + '" height="110" fill="url(#ps-sky-haze)" transform="rotate(-11 ' + Math.round(width * 0.55) + ' 90)"/>' +
      out.join('') +
      '</g></svg>'
    );
  }

  function buildCardHtml(opts, previewImgs) {
    var grid = opts && typeof opts.grid === 'boolean' ? opts.grid : true;
    var sky = opts && typeof opts.sky === 'boolean' ? opts.sky : true;
    var isDispatch = state.variant === 'dispatch';
    var parsed = renderMarkdown(state.md, isDispatch, previewImgs);
    var tag = state.tag.trim();
    var date = state.date.trim();
    var pub = state.pub.trim();
    var cls = 'ps-card v-' + state.variant + (grid ? ' has-grid' : '');
    var seed = (state.md.match(/^#\s+(.+)$/m) || [])[1] || tag;
    var skySvg = sky ? buildSkySvg(state.width, seed, state.accent) : '';

    var header;
    if (isDispatch) {
      header =
        '<div class="ps-hero">' +
        '<div class="ps-hero-kicker">' +
        '<span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>' +
        (tag ? '<span class="ps-hero-badge">' + esc(tag) + '</span>' : '') +
        (date ? '<span class="ps-date">' + esc(date) + '</span>' : '') +
        '<span class="tick-rule" aria-hidden="true"></span>' +
        (pub ? '<span class="ps-pub">' + esc(pub) + '</span>' : '') +
        '</div>' +
        (parsed.heroTitle ? '<h1>' + parsed.heroTitle + '</h1>' : '') +
        (parsed.heroLead ? '<p class="ps-lead">' + parsed.heroLead + '</p>' : '') +
        '</div>';
    } else {
      header =
        '<div class="ps-hd">' +
        '<span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>' +
        (tag ? '<span class="ps-tag">' + esc(tag) + '</span>' : '') +
        (tag && date ? '<span class="v-sep"></span>' : '') +
        (date ? '<span class="ps-date">' + esc(date) + '</span>' : '') +
        '<span class="tick-rule" aria-hidden="true"></span>' +
        (pub ? '<span class="ps-pub">' + esc(pub) + '</span>' : '') +
        '</div>';
    }

    return (
      '<article class="' + cls + '" style="width:' + state.width + 'px;--p-accent:' + state.accent + '">' +
      skySvg +
      '<div class="ps-top-edge"></div>' +
      header +
      (parsed.html ? '<div class="ps-body">' + parsed.html + '</div>' : '') +
      '<div class="ps-ft">' +
      '<span class="ps-ft-disc"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>本图由 <b>Starside</b> 工具生成 · 内容与本站无关</span>' +
      '<span class="ps-ft-url">starside.work/poster</span>' +
      '</div>' +
      '</article>'
    );
  }

  function renderPosterPng(opts, studio) {
    var pad = EXPORT_PAD;
    var width = state.width + pad * 2;

    return Promise.all([
      studio.inlineStylesheets('.ps-export-root'),
      document.fonts ? document.fonts.ready : Promise.resolve()
    ]).then(function (arr) {
      var css = arr[0];
      var host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + width + 'px;pointer-events:none;visibility:hidden';
      host.innerHTML = '<div class="ps-export-root" style="padding:' + pad + 'px;background:' + C_INK + ';box-sizing:border-box">' + buildCardHtml(opts) + '</div>';
      document.body.appendChild(host);

      var root = host.firstElementChild;
      var card = root.querySelector('.ps-card');
      if (card) card.style.boxShadow = '0 12px 32px rgba(0, 0, 0, .45)';
      var imgs = Array.prototype.slice.call(root.querySelectorAll('img'));

      return Promise.all(imgs.map(function (im) {
        var s = im.getAttribute('src') || '';
        var readyP = (!s || s.indexOf('data:') === 0)
          ? Promise.resolve()
          : studio.fetchDataUri(s).then(function (uri) {
              im.setAttribute('src', uri);
            }, function () {
              throw new Error('外链图片因跨域限制无法导出，请直接粘贴截图');
            });
        return readyP.then(function () {
          return typeof im.decode === 'function' ? im.decode().catch(function () {}) : Promise.resolve();
        });
      })).then(function () {
        var height = root.offsetHeight;
        var clone = root.cloneNode(true);
        host.remove();
        return studio.rasterizeForeignObject({
          width: width,
          height: height,
          scale: SCALE,
          css: css + '\n.ps-export-root{color:var(--bone);font:400 14px/1.7 var(--font-body);font-variant-numeric:tabular-nums}',
          contentNode: clone,
          bg: C_INK,
          errorMessage: '公告图 SVG 渲染失败'
        });
      }).catch(function (err) {
        host.remove();
        throw err;
      });
    });
  }

  function openExport() {
    void import('../assets/img-studio.js').then(function (studio) {
      studio.open({
        title: '公告导出图',
        controls: [
          { id: 'sky', type: 'toggle', label: '星空底纹', default: true },
          { id: 'grid', type: 'toggle', label: '星图网格', default: true }
        ],
        filename: function () {
          var first = (state.md.match(/^#\s+(.+)$/m) || [])[1] || state.tag || 'poster';
          return 'starside-poster-' + first;
        },
        render: function (opts) {
          return renderPosterPng(opts, studio);
        }
      });
    }).catch(function (err) {
      console.error(err);
    });
  }

  /* ===== Workspace UI ===== */
  function applyEdit(ta, replaceStart, replaceEnd, inserted, selStart, selEnd) {
    var prev = ta.value;
    var expected = prev.slice(0, replaceStart) + inserted + prev.slice(replaceEnd);
    ta.focus();
    ta.setSelectionRange(replaceStart, replaceEnd);
    var ok = false;
    try {
      if (inserted) {
        ok = document.execCommand('insertText', false, inserted);
      } else if (replaceStart !== replaceEnd) {
        ok = document.execCommand('delete', false);
      } else {
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok || ta.value !== expected) {
      if (typeof ta.setRangeText === 'function') {
        ta.setRangeText(inserted, replaceStart, replaceEnd, 'end');
      } else {
        ta.value = expected;
      }
    }
    ta.setSelectionRange(selStart, selEnd);
    ta.dispatchEvent(new Event('input'));
  }

  function toggleWrap(ta, before, after, placeholder, isColor) {
    var val = ta.value;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var sel = val.slice(start, end);
    var pre = val.slice(0, start);
    var post = val.slice(end);

    if (pre.endsWith(before) && post.startsWith(after)) {
      applyEdit(ta, start - before.length, end + after.length, sel, start - before.length, end - before.length);
      return;
    }

    if (sel.length >= before.length + after.length && sel.startsWith(before) && sel.endsWith(after)) {
      var inner = sel.slice(before.length, sel.length - after.length);
      applyEdit(ta, start, end, inner, start, start + inner.length);
      return;
    }

    if (isColor) {
      var outerM = /\{([a-z]+(?:-[a-z]+)*)\|$/.exec(pre);
      if (outerM && Object.prototype.hasOwnProperty.call(TOKEN_CLS, outerM[1]) && post.startsWith('}')) {
        var rStart = start - outerM[0].length;
        applyEdit(ta, rStart, end + 1, before + sel + after, rStart + before.length, rStart + before.length + sel.length);
        return;
      }
      var innerM = /^\{([a-z]+(?:-[a-z]+)*)\|([^}]+)\}$/.exec(sel);
      if (innerM && Object.prototype.hasOwnProperty.call(TOKEN_CLS, innerM[1])) {
        applyEdit(ta, start, end, before + innerM[2] + after, start + before.length, start + before.length + innerM[2].length);
        return;
      }
    }

    var body = sel || placeholder;
    applyEdit(ta, start, end, before + body + after, start + before.length, start + before.length + body.length);
  }

  function toggleQuote(ta) {
    var val = ta.value;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var lineStart = start > 0 ? val.lastIndexOf('\n', start - 1) + 1 : 0;
    var lineEnd = val.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = val.length;
    var block = val.slice(lineStart, lineEnd);

    if (!block.trim()) {
      var text = '> 提示内容';
      applyEdit(ta, lineStart, lineEnd, text, lineStart + 2, lineStart + text.length);
      return;
    }

    var lines = block.split('\n');
    var allQuoted = lines.every(function (l) { return !l.trim() || /^\s*>\s?/.test(l); });
    var next = lines.map(function (l) {
      if (!l.trim()) return l;
      return allQuoted ? l.replace(/^(\s*)>\s?/, '$1') : '> ' + l;
    }).join('\n');

    applyEdit(ta, lineStart, lineEnd, next, lineStart, lineStart + next.length);
  }

  function insertText(ta, text) {
    var start = ta.selectionStart;
    applyEdit(ta, start, ta.selectionEnd, text, start + text.length, start + text.length);
  }

  function indentLines(ta, outdent) {
    var val = ta.value;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var lineStart = start > 0 ? val.lastIndexOf('\n', start - 1) + 1 : 0;
    var effEnd = end > start && val[end - 1] === '\n' ? end - 1 : end;
    var lineEnd = val.indexOf('\n', effEnd);
    if (lineEnd === -1) lineEnd = val.length;
    var block = val.slice(lineStart, lineEnd);
    var lines = block.split('\n');
    var firstDelta = 0;
    var lastDelta = 0;
    var totalDelta = 0;
    var nextLines = lines.map(function (l, idx) {
      var delta;
      var res;
      if (outdent) {
        var m = /^(?: {1,2}|\t)/.exec(l);
        var rm = m ? m[0].length : 0;
        delta = -rm;
        res = l.slice(rm);
      } else {
        delta = 2;
        res = '  ' + l;
      }
      if (idx === 0) firstDelta = delta;
      if (idx === lines.length - 1) lastDelta = delta;
      totalDelta += delta;
      return res;
    });
    var next = nextLines.join('\n');
    if (next === block) return;
    var nextStart = start === end
      ? Math.max(lineStart, start + firstDelta)
      : (start === lineStart ? lineStart : Math.max(lineStart, start + firstDelta));
    var nextEnd;
    if (start === end) {
      nextEnd = nextStart;
    } else if (outdent && end <= lineEnd) {
      var lastLineStart = lineEnd - lines[lines.length - 1].length;
      var endShift = (totalDelta - lastDelta) - Math.min(-lastDelta, Math.max(0, end - lastLineStart));
      nextEnd = Math.max(nextStart, end + endShift);
    } else {
      nextEnd = Math.max(nextStart, end + totalDelta);
    }
    applyEdit(ta, lineStart, lineEnd, next, nextStart, nextEnd);
  }

  async function handlePasteImage(ta, file) {
    var url = URL.createObjectURL(file);
    try {
      var img = new Image();
      img.src = url;
      await img.decode();
      var ratio = Math.min(1, 1280 / img.width);
      var cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * ratio));
      cv.height = Math.max(1, Math.round(img.height * ratio));
      var ctx = cv.getContext('2d');
      if (!ctx) throw new Error('无法创建画布');
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      var data = cv.toDataURL('image/webp', 0.88);
      if (!IMAGE_DATA.test(data)) throw new Error('截图转码失败');
      var id = String(++imgSeq);
      imgStore[id] = data;
      insertText(ta, '\n![截图 ' + id + '](img://' + id + ')\n');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function mount() {
    var host = document.getElementById('poster-workspace');
    if (!host) return;
    host.inert = true;

    host.innerHTML =
      '<div class="ps-bar panel">' +
      '<div class="ps-grp"><span class="ps-lbl">版式</span><div class="seg" id="ps-seg-v">' +
      '<button type="button" data-v="telemetry">卡片</button>' +
      '<button type="button" data-v="brief">简报</button>' +
      '<button type="button" data-v="dispatch">海报</button>' +
      '</div></div>' +
      '<div class="ps-grp"><span class="ps-lbl">配色</span><div class="sw-pick ps-swatches" id="ps-sw"></div></div>' +
      '<div class="ps-grp"><span class="ps-lbl">宽度</span><div class="seg" id="ps-seg-w">' +
      '<button type="button" data-w="640">640</button>' +
      '<button type="button" data-w="760">760</button>' +
      '<button type="button" data-w="920">920</button>' +
      '</div></div>' +
      '<div class="ps-grp"><span class="ps-lbl">预设</span><div class="seg" id="ps-tpl">' +
      '<button type="button" data-tpl="raid">活动</button>' +
      '<button type="button" data-tpl="clan">招新</button>' +
      '<button type="button" data-tpl="brief">简报</button>' +
      '</div></div>' +
      '<div class="ps-bar-right">' +
      '<button type="button" class="toggle" id="ps-auto" title="自动为烈日/电弧/虚空等元素词着色">自动着色</button>' +
      '<button type="button" class="op is-primary" id="ps-export">导出图片</button>' +
      '</div></div>' +
      '<div class="ps-grid">' +
      '<div class="ps-ed-panel panel is-flush">' +
      '<div class="ps-meta">' +
      '<label>标签<input id="ps-tag" maxlength="20" placeholder="活动通知"></label>' +
      '<label>日期<input id="ps-date" maxlength="16" placeholder="2026.12.10"></label>' +
      '<label>署名<input id="ps-pub" maxlength="24" placeholder="选填"></label>' +
      '</div>' +
      '<div class="ps-fmt" id="ps-fmt"></div>' +
      '<textarea class="ps-textarea" id="ps-md" spellcheck="false" aria-label="Markdown 编辑区" placeholder="输入或粘贴 Markdown 内容即可实时排版。"></textarea>' +
      '<div class="ps-ed-foot"><span id="ps-hint">选字点色块着色 · 支持贴图</span><span class="ps-dim" id="ps-dim"></span></div>' +
      '</div>' +
      '<div class="ps-stage" id="ps-stage">正在读取本地草稿…</div>' +
      '</div>';

    var warning = document.createElement('span');
    warning.className = 'ps-draft-warning';
    warning.setAttribute('role', 'alert');
    document.querySelector('.site-nav').appendChild(warning);
    var db, legacy;
    var revision = 0, savedRevision = 0, saveTimer = 0, pendingPastes = 0;

    function disableSaving() {
      if (db) db.close();
      db = null;
      warning.textContent = '无法访问本地草稿，自动保存已停用。离开前请复制正文并导出图片。';
    }

    function writeDraft(migrate) {
      var draft = draftSnapshot();
      if (!draft) {
        warning.textContent = '草稿未保存。请删除失效的贴图引用，重新粘贴截图。';
        return;
      }
      var version = revision;
      function failed() {
        if (db && version === revision) {
          warning.textContent = '草稿保存失败，当前修改尚未保存。请检查浏览器存储空间，离开前请复制正文并导出图片。';
        }
      }
      try {
        // IndexedDB 按创建顺序执行同一仓库的写事务；只认最新编辑对应的提交结果。
        var tx = db.transaction('drafts', 'readwrite');
        var store = tx.objectStore('drafts');
        if (migrate) store.add(draft, 'current');
        else store.put(draft, 'current');
        tx.onabort = failed;
        tx.oncomplete = function () {
          if (version === revision) {
            savedRevision = version;
            if (db) warning.textContent = '';
          }
          if (legacy) {
            try {
              if (localStorage.getItem(LEGACY_DRAFT_KEY) === legacy) localStorage.removeItem(LEGACY_DRAFT_KEY);
            } catch (err) { console.warn('旧草稿清理失败', err); }
            legacy = null;
          }
        };
        if (tx.commit) tx.commit();
      } catch (err) {
        failed();
        console.error(err);
      }
    }

    function flushDraft() {
      if (!saveTimer) return;
      clearTimeout(saveTimer);
      saveTimer = 0;
      if (db) writeDraft(false);
    }

    function saveDraft() {
      revision++;
      if (!db) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flushDraft, 500);
    }

    var saved;
    try {
      db = await openDraftDb();
      db.onversionchange = db.onclose = disableSaving;
      saved = await new Promise(function (resolve, reject) {
        var tx = db.transaction('drafts');
        var get = tx.objectStore('drafts').get('current');
        tx.oncomplete = function () { resolve(get.result); };
        tx.onabort = function () { reject(tx.error); };
      });
    } catch (err) {
      console.error(err);
      disableSaving();
    }
    try {
      if (saved !== undefined) {
        restoreDraft(saved);
      } else {
        legacy = localStorage.getItem(LEGACY_DRAFT_KEY);
        if (legacy) {
          restoreDraft(JSON.parse(legacy));
          if (db) writeDraft(true);
        }
      }
    } catch (err) {
      console.error(err);
      disableSaving();
    }

    var swBox = document.getElementById('ps-sw');
    ACCENTS.forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sw-dot';
      b.style.setProperty('--sw', a[2]);
      b.title = a[1];
      b.setAttribute('aria-label', a[1]);
      b.dataset.c = a[2];
      b.addEventListener('click', function () {
        state.accent = a[2];
        commit(true);
      });
      swBox.appendChild(b);
    });

    var fmtBox = document.getElementById('ps-fmt');
    var ta = document.getElementById('ps-md');
    var fmtRow = document.createElement('div');
    fmtRow.className = 'ps-fmt-row';
    [
      ['加粗', function () { toggleWrap(ta, '**', '**', '重点文字', false); }],
      ['代码', function () { toggleWrap(ta, '`', '`', '词条', false); }],
      ['引用', function () { toggleQuote(ta); }]
    ].forEach(function (item) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = item[0];
      b.addEventListener('click', item[1]);
      fmtRow.appendChild(b);
    });
    var btnClear = document.createElement('button');
    btnClear.type = 'button';
    btnClear.className = 'ps-fmt-clear';
    btnClear.textContent = '清空正文';
    btnClear.addEventListener('click', async function () {
      if (confirming || !ta.value) return;
      if (hasCustomBody(ta.value)) {
        confirming = true;
        try {
          var d = await getDialog();
          var ok = await d.confirm({
            title: '清空正文',
            message: '将清空当前编辑区中的所有自定义正文内容。',
            okText: '清空正文',
            cancelText: '取消',
            destructive: true
          });
          if (!ok || !ta.value) return;
        } finally {
          confirming = false;
        }
      }
      applyEdit(ta, 0, ta.value.length, '', 0, 0);
    });
    fmtRow.appendChild(btnClear);
    var fmtColors = document.createElement('div');
    fmtColors.className = 'ps-fmt-colors';
    TOKENS.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ps-cchip';
      b.style.setProperty('--chip-c', c[2]);
      b.textContent = c[1];
      b.addEventListener('click', function () { toggleWrap(ta, '{' + c[0] + '|', '}', c[1], true); });
      fmtColors.appendChild(b);
    });
    fmtBox.append(fmtRow, fmtColors);

    var inTag = document.getElementById('ps-tag');
    var inDate = document.getElementById('ps-date');
    var inPub = document.getElementById('ps-pub');
    var btnAuto = document.getElementById('ps-auto');
    var stage = document.getElementById('ps-stage');
    var dimEl = document.getElementById('ps-dim');
    var hint = document.getElementById('ps-hint');
    var defaultHint = hint.textContent;
    var activeTpl = '';

    function syncPressed(sel, pred) {
      document.querySelectorAll(sel).forEach(function (b) {
        b.setAttribute('aria-pressed', pred(b) ? 'true' : 'false');
      });
    }

    function syncControls() {
      syncPressed('#ps-seg-v button', function (b) { return b.dataset.v === state.variant; });
      syncPressed('#ps-seg-w button', function (b) { return Number(b.dataset.w) === state.width; });
      syncPressed('#ps-sw button', function (b) { return b.dataset.c === state.accent; });
      syncPressed('#ps-tpl button', function (b) { return b.dataset.tpl === activeTpl; });
      btnAuto.setAttribute('aria-pressed', state.autoColor ? 'true' : 'false');
      if (inTag.value !== state.tag) inTag.value = state.tag;
      if (inDate.value !== state.date) inDate.value = state.date;
      if (inPub.value !== state.pub) inPub.value = state.pub;
      if (ta.value !== state.md) ta.value = state.md;
      btnClear.disabled = !state.md;
    }

    function fitStage() {
      var scaler = stage.firstElementChild;
      var card = scaler && scaler.firstElementChild;
      if (!scaler || !card) return;
      var avail = Math.max(320, stage.clientWidth - 40);
      var cardH = card.offsetHeight;
      var scale = state.width > avail ? avail / state.width : 1;
      var tf = scale < 1 ? 'scale(' + scale.toFixed(4) + ')' : '';
      var nextW = Math.round(state.width * scale) + 'px';
      var nextH = Math.round(cardH * scale) + 'px';
      var dimText = ((state.width + EXPORT_PAD * 2) * SCALE) + ' × ' + Math.ceil((cardH + EXPORT_PAD * 2) * SCALE);
      if (card.style.transform !== tf) card.style.transform = tf;
      if (scaler.style.width !== nextW) scaler.style.width = nextW;
      if (scaler.style.height !== nextH) scaler.style.height = nextH;
      if (dimEl.textContent !== dimText) dimEl.textContent = dimText;
    }

    var previewRaf = 0, resizeRaf = 0;

    function renderPreview() {
      if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = 0; }
      var reused = new Map();
      stage.querySelectorAll('figure.ps-img > img[data-ps-key]').forEach(function (im) {
        var k = im.dataset.psKey;
        (reused.get(k) || reused.set(k, []).get(k)).push(im);
      });

      var imgs = [];
      stage.innerHTML = '<div class="ps-scaler">' + buildCardHtml(null, imgs) + '</div>';
      if (imgs.length) {
        stage.querySelectorAll('figure[data-ps-img-idx]').forEach(function (fig) {
          var spec = imgs[Number(fig.dataset.psImgIdx)];
          if (!spec) return;
          var pool = reused.get(spec.key);
          var im = pool && pool.shift();
          if (!im || im.getAttribute('src') !== spec.src) {
            im = document.createElement('img');
            im.dataset.psKey = spec.key;
            im.src = spec.src;
          }
          if (im.alt !== spec.alt) im.alt = spec.alt;
          fig.insertBefore(im, fig.firstChild);
          if (!im.complete) {
            im.addEventListener('load', fitStage, { once: true });
            im.addEventListener('error', fitStage, { once: true });
          }
        });
      }
      fitStage();
    }

    function schedulePreviewAndSave() {
      saveDraft();
      if (!previewRaf) previewRaf = requestAnimationFrame(function () { previewRaf = 0; renderPreview(); });
    }

    window.addEventListener('resize', function () {
      if (!resizeRaf) resizeRaf = requestAnimationFrame(function () { resizeRaf = 0; fitStage(); });
    }, { passive: true });
    window.addEventListener('pagehide', flushDraft);
    window.addEventListener('beforeunload', function (e) {
      flushDraft();
      if (pendingPastes || revision !== savedRevision) {
        e.preventDefault();
        e.returnValue = true;
      }
    });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushDraft(); });

    function commit(sync) {
      if (sync) syncControls();
      renderPreview();
      saveDraft();
    }

    document.querySelectorAll('#ps-seg-v button').forEach(function (b) {
      b.addEventListener('click', function () { state.variant = b.dataset.v; commit(true); });
    });

    document.querySelectorAll('#ps-seg-w button').forEach(function (b) {
      b.addEventListener('click', function () { state.width = Number(b.dataset.w); commit(true); });
    });

    btnAuto.addEventListener('click', function () { state.autoColor = !state.autoColor; commit(true); });

    document.querySelectorAll('#ps-tpl button').forEach(function (b) {
      b.addEventListener('click', async function () {
        if (confirming) return;
        var key = b.dataset.tpl || '';
        var tpl = TEMPLATES[key];
        if (!tpl) return;
        if (hasCustomDraft()) {
          confirming = true;
          try {
            var d = await getDialog();
            var ok = await d.confirm({
              title: '切换为「' + tpl.name + '」预设',
              message: '将覆盖当前自定义的标签、署名与正文内容。',
              okText: '确认覆盖',
              cancelText: '取消',
              destructive: true
            });
            if (!ok) return;
          } finally {
            confirming = false;
          }
        }
        activeTpl = key;
        state.variant = tpl.variant;
        state.accent = tpl.accent;
        state.tag = tpl.tag;
        state.pub = tpl.pub;
        state.md = tpl.md;
        commit(true);
      });
    });

    function bindTextInput(el, onValue) {
      var composing = false;
      function emit() { onValue(el.value); schedulePreviewAndSave(); }
      el.addEventListener('compositionstart', function () { composing = true; });
      el.addEventListener('compositionend', function () { composing = false; emit(); });
      el.addEventListener('blur', function () { composing = false; });
      el.addEventListener('input', function (e) { if (!composing && !(e && e.isComposing)) emit(); });
    }

    bindTextInput(inTag, function (v) { activeTpl = ''; state.tag = v; });
    bindTextInput(inDate, function (v) { state.date = v; });
    bindTextInput(inPub, function (v) { activeTpl = ''; state.pub = v; });
    bindTextInput(ta, function (v) { activeTpl = ''; state.md = v; btnClear.disabled = !v; });

    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) {
          indentLines(ta, true);
        } else if (ta.selectionStart !== ta.selectionEnd) {
          var val = ta.value;
          var s = ta.selectionStart;
          var end = ta.selectionEnd;
          var lineStart = s > 0 ? val.lastIndexOf('\n', s - 1) + 1 : 0;
          var lineEnd = val.indexOf('\n', end);
          if (lineEnd === -1) lineEnd = val.length;
          if (val.slice(s, end).indexOf('\n') !== -1 || (s === lineStart && end === lineEnd)) {
            indentLines(ta, false);
          } else {
            insertText(ta, '  ');
          }
        } else {
          insertText(ta, '  ');
        }
      }
    });

    ta.addEventListener('paste', async function (e) {
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            pendingPastes++;
            try {
              await handlePasteImage(ta, file);
              flushDraft();
              hint.textContent = defaultHint;
            } catch (err) {
              hint.textContent = '贴图失败，请重新粘贴截图';
              console.error(err);
            } finally {
              pendingPastes--;
            }
            return;
          }
        }
      }
    });

    document.getElementById('ps-export').addEventListener('click', openExport);

    syncControls();
    renderPreview();
    host.inert = false;
  }

  void mount();
})();
