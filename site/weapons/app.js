(function () {
  'use strict';

  var D = window.WPN;
  var root = document.getElementById('find');
  var bar = document.querySelector('.wpn-bar');
  var scopeBox = document.querySelector('.wpn-scope');
  if (!root || !bar || !scopeBox) { return; }
  if (!D) {
    root.innerHTML = '<p class="empty">军械库核心数据载入失败，请刷新重试。</p>';
    return;
  }

  var W_H = 0, W_NAME = 1, W_SUB = 2, W_EL = 3, W_AMMO = 4, W_SLOT = 5, W_BR = 6, W_SSN = 7,
      W_TIER = 8, W_FLAG = 9, W_ICON = 10, W_WM = 11, W_FR = 12, W_SRC = 13, W_GRADE = 14,
      W_REP = 15, W_FAM = 16;
  var T_H = 0, T_NAME = 1, T_EN = 2, T_SRC = 3, T_KIND = 4, T_SSN = 5, T_TAG = 6, T_FX = 7;
  var A_H = 0, A_NAME = 1, A_PART = 2, A_CLS = 3, A_SSN = 4, A_ICON = 5, A_WM = 6, A_PERKS = 7,
      A_ROLE = 8, A_SRC = 9, A_REP = 10, A_FAM = 11;
  var F_ADEPT = 1, F_HOLO = 2, F_CRAFT = 4, F_TIER = 8, F_MW = 16, F_ENH = 32, F_REISSUE = 64;
  var P_HASH = 0, P_NAME = 1, P_ICON = 2, P_TYPE = 3, P_ST = 4, P_CD = 5;
  var R_STAT = 0, R_TRAIT = 1, R_ORIGIN = 2, R_INTRINSIC = 3;
  var FR_TIER = 0, FR_ADD = 1, FR_BOSS = 2, FR_RANGE = 3, FR_RPM = 4, FR_RELOAD = 5, FR_MDPS = 6, FR_BDPS = 7,
    FR_MBRICK = 8, FR_BBRICK = 9, FR_CRIT = 10;
  var AM_NAME = 0, AM_ICON = 1, AM_IN = 2, AM_ALL = 3;
  var TIER_ZH = ['', '一级', '二级', '三级'];
  var TIER_STEP = { F: 1, E: 2, D: 3, C: 5, B: 6, A: 7, S: 8 };

  var V = D.v;
  if (D.sp && document.body && !document.querySelector('svg.sprite')) {
    document.body.insertAdjacentHTML('beforeend', D.sp);
  }
  var TYPE_FACETS = {};
  V.qt.forEach(function (entry) {
    (TYPE_FACETS[entry[2]] || (TYPE_FACETS[entry[2]] = [])).push(entry);
  });
  var ICONS = '../assets/icons/';
  var N_EAGER = 30, N_HIGH = 10;
  var BATCH = 42;
  /* 细分只列多于 10 把的值，选中的一直在。与 destiny.report 同一条。护甲套装总共 56 套，
     没有哪个来源多于 10 套，全部列出。 */
  var REFINE_MIN = 10;
  var RAIL_MIN = 140, RAIL_MAX = 280;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setHtml(el, html) {
    if (el._h === html) { return false; }
    el._h = html; el.innerHTML = html; return true;
  }
  var WP = window.WPN_PACKS;
  var PACK_MAP = Object.create(null);
  var BLOB_URL = Object.create(null);
  var PACK_WIRED = Object.create(null);
  var PACK_FB_TIMER = 0;
  var PACK_FB_MS = 3500;
  var BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  var BOOT_UI_STEMS = Object.create(null);
  (function () {
    var i, k;
    if (V.wm) { for (i = 0; i < V.wm.length; i++) { if (V.wm[i]) { BOOT_UI_STEMS[V.wm[i]] = 1; } } }
    if (V.el) { for (k in V.el) { if (V.el[k][2]) { BOOT_UI_STEMS[V.el[k][2]] = 1; } } }
    if (V.br) { for (k in V.br) { if (V.br[k][1]) { BOOT_UI_STEMS[V.br[k][1]] = 1; } } }
    if (V.o) { for (k in V.o) { if (typeof V.o[k] === 'string' && V.o[k]) { BOOT_UI_STEMS[V.o[k]] = 1; } } }
  }());

  function packIngest(id, parsed) {
    if (!parsed || !parsed.map) { return; }
    var m = parsed.map;
    for (var k in m) {
      if (!PACK_MAP[k]) { PACK_MAP[k] = [parsed.u8, m[k][0], m[k][1]]; }
    }
    hydrateIcons(false);
  }
  function packUrl(key) {
    if (BLOB_URL[key]) { return BLOB_URL[key]; }
    var e = PACK_MAP[key];
    if (!e || typeof URL === 'undefined' || !URL.createObjectURL) { return ''; }
    var mime = key.slice(-4) === '.png' ? 'image/png' : 'image/webp';
    var u = URL.createObjectURL(new Blob([e[0].subarray(e[1], e[1] + e[2])], { type: mime }));
    BLOB_URL[key] = u;
    return u;
  }
  function packTargets(group) {
    if (group === 'direct') { return []; }
    if (group === 'sets') { return ['sets']; }
    if (group === 'armor') { return ['wpn-armor']; }
    if (group === 'boot') { return ['wpn-boot']; }
    if (group === 'pool') { return ['wpn-pool-0', 'wpn-pool-1']; }
    if (group === 'wpn') {
      if (WP && WP.ver && WP.ver['wpn-boot'] && !WP.loaded['wpn-boot'] && !WP.failed['wpn-boot']) {
        return ['wpn-boot'];
      }
      return ['wpn-rest-0', 'wpn-rest-1', 'wpn-rest-2'];
    }
    return ['wpn-pool-0', 'wpn-pool-1'];
  }
  function packHasPending(ids) {
    if (!WP || !WP.ver) { return false; }
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      if (WP.ver[id] && !WP.loaded[id] && !WP.failed[id]) { return true; }
    }
    return false;
  }
  function wirePackPromise(id, p) {
    PACK_WIRED[id] = 1;
    p.then(function (parsed) {
      packIngest(id, parsed);
    }, function () {
      WP.failed[id] = 1;
      hydrateIcons(false);
    });
  }
  function ensureIconPacks(ids, high) {
    if (!WP || !WP.load || !WP.ver) { return; }
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      if (!WP.ver[id] || WP.loaded[id] || WP.failed[id] || PACK_WIRED[id]) { continue; }
      wirePackPromise(id, WP.load(id, !!high));
    }
  }
  function warmScopePack(sc, high) {
    if (sc === 'armor') { ensureIconPacks(['wpn-armor', 'wpn-boot'], !!high); }
    else if (sc === 'sets') { ensureIconPacks(['sets'], !!high); }
    else if (sc === 'wpn') { ensureIconPacks(['wpn-boot'], !!high); }
  }
  function onScopeIntent(e) {
    var b = e.target && e.target.closest && e.target.closest('[data-act="scope"]');
    if (b) { warmScopePack(b.getAttribute('data-v'), false); }
  }
  scopeBox.addEventListener('mouseover', onScopeIntent);
  scopeBox.addEventListener('focusin', onScopeIntent);
  function armPackFallback() {
    if (PACK_FB_TIMER) { clearTimeout(PACK_FB_TIMER); PACK_FB_TIMER = 0; }
    var nodes = document.querySelectorAll('img[data-ico-k]');
    if (!nodes.length) { return; }
    var now = Date.now(), next = Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var dl = +(nodes[i].getAttribute('data-ico-dl') || 0);
      if (dl && dl < next) { next = dl; }
    }
    var delay = next === Infinity ? PACK_FB_MS : Math.max(20, next - now);
    PACK_FB_TIMER = setTimeout(function () {
      PACK_FB_TIMER = 0;
      hydrateIcons(false);
    }, delay);
  }
  function hydrateIcons(forceFallback) {
    var nodes = document.querySelectorAll('img[data-ico-k]');
    var now = Date.now();
    var needTrigger = Object.create(null);
    for (var i = 0; i < nodes.length; i++) {
      var img = nodes[i];
      var k = img.getAttribute('data-ico-k');
      var u = packUrl(k);
      if (u) {
        img.src = u;
        img.removeAttribute('data-ico-k');
        img.removeAttribute('data-ico-fb');
        img.removeAttribute('data-ico-g');
        img.removeAttribute('data-ico-dl');
        continue;
      }
      var g = img.getAttribute('data-ico-g') || 'pool';
      var dl = +(img.getAttribute('data-ico-dl') || 0);
      var targets = packTargets(g);
      var pending = !forceFallback && (!dl || now < dl) && packHasPending(targets);
      if (pending) {
        var fresh = false;
        for (var j = 0; j < targets.length; j++) {
          if (!PACK_WIRED[targets[j]]) { fresh = true; }
          needTrigger[targets[j]] = 1;
        }
        if (fresh) { img.setAttribute('data-ico-dl', String(now + PACK_FB_MS)); }
      } else {
        var fb = img.getAttribute('data-ico-fb');
        if (fb) { img.src = fb; }
        img.removeAttribute('data-ico-k');
        img.removeAttribute('data-ico-fb');
        img.removeAttribute('data-ico-g');
        img.removeAttribute('data-ico-dl');
      }
    }
    var triggerList = Object.keys(needTrigger);
    if (triggerList.length) { ensureIconPacks(triggerList, true); }
    armPackFallback();
  }
  function normPackKey(path) {
    return String(path).replace(/^(?:\.\.\/)+/, '').replace(/^\.\//, '');
  }
  function renderPackImg(key, fallback, cls, alt, eager, group) {
    var blob = packUrl(key);
    if (blob) {
      return '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + blob + '" alt="' + esc(alt || '') + '" width="96" height="96">';
    }
    var targets = packTargets(group);
    if (WP && WP.load && packHasPending(targets)) {
      ensureIconPacks(targets, eager === 2 || eager === true);
      var dl = Date.now() + PACK_FB_MS;
      if (!PACK_FB_TIMER) {
        PACK_FB_TIMER = setTimeout(function () { PACK_FB_TIMER = 0; hydrateIcons(false); }, PACK_FB_MS);
      }
      return '<img' + (cls ? ' class="' + cls + '"' : '') + ' data-ico-k="' + esc(key) +
        '" data-ico-fb="' + esc(fallback) + '" data-ico-g="' + esc(group) + '" data-ico-dl="' + dl +
        '" src="' + BLANK_GIF + '" alt="' + esc(alt || '') + '" width="96" height="96">';
    }
    return '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + esc(fallback) + '" alt="' +
      esc(alt || '') + '" width="96" height="96"' + (eager === 2 ? ' fetchpriority="high"' : eager ? '' : ' loading="lazy"') + '>';
  }
  if (WP) {
    if (WP.loaded) {
      for (var _pid in WP.loaded) { packIngest(_pid, WP.loaded[_pid]); }
    }
    if (WP.inflight) {
      for (var _iid in WP.inflight) {
        wirePackPromise(_iid, WP.inflight[_iid]);
      }
    }
  }

  function pathImg(path, eager) {
    if (!path) { return ''; }
    return renderPackImg(normPackKey(path), path, '', '', eager, 'sets');
  }
  function imgTag(stem, cls, alt, eager, group) {
    if (!stem) { return ''; }
    var g = group || (BOOT_UI_STEMS[stem] ? 'boot' : 'pool');
    return renderPackImg('assets/icons/' + stem + '.webp', ICONS + stem + '.webp', cls, alt, eager, g);
  }
  /* 类型与弹药小图标引页内 sprite。外层 svg 要带上那枚 symbol 的 viewBox，
     否则没有固有尺寸，宽度按 300px 算。 */
  var boxes = {};
  function glyph(key, label) {
    if (boxes[key] == null) {
      var sym = document.getElementById('g-' + key);
      boxes[key] = sym ? sym.getAttribute('viewBox') : '';
      if (!sym) { console.error('sprite 里没有 g-' + key); }
    }
    return '<svg class="g" viewBox="' + boxes[key] + '" role="img" aria-label="' + esc(label || '') + '"><use href="#g-' + key + '"></use></svg>';
  }
  function typeFacet(r) {
    var entries = TYPE_FACETS[r[W_SUB]];
    for (var k = 0; k < entries.length; k++) {
      if (entries[k][4] == null || has(entries[k][4], r[W_SLOT])) { return entries[k]; }
    }
  }
  function typeGlyph(r) {
    var entry = typeFacet(r);
    return glyph(entry[1], entry[0]);
  }
  function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { console.warn('localStorage 写不进 ' + key, e); }
  }
  function recall(key) {
    try { var got = localStorage.getItem(key); return got == null ? null : JSON.parse(got); } catch (e) {
      console.warn('localStorage 读不出 ' + key, e);
      return null;
    }
  }
  function has(list, x) { return list.indexOf(x) !== -1; }
  var KEYS_WPN = ['is', 'name', 'aegis', 'lgpig', 'perk', 'perk1', 'perk2', 'col1', 'col2', 'col3', 'col4', 'col5',
                  'perkname', 'perktext', 'origintrait', 'frame', 'stat', 'season', 'source', 'breaker'];
  var KEYS_ARMOR = ['is', 'name', 'lgpig', 'perk', 'season', 'source'];
  function keysOf(scope) {
    return scope === 'armor' ? KEYS_ARMOR : scope === 'sets' ? Object.keys(SET_KW) : KEYS_WPN;
  }
  var POOL_KEYS = ['perk', 'perk1', 'perk2', 'col1', 'col2', 'col3', 'col4', 'col5', 'perkname', 'origintrait', 'stat'];
  var KEY_META = {
    is:          { title: '类型 / 标签', alias: '类型 标签 是', hint: '枪型、元素、槽位、弹药、品质与标志' },
    lgpig:       { title: '小棒猪评级',  alias: '小棒猪 lgpig', hint: 'T0–T4 / 场景配对（如 输出T0、>=T1、any）' },
    aegis:       { title: 'Aegis 评级',  alias: 'aegis',       hint: 'S–F 梯队评级（支持 >=A、any）' },
    perk:        { title: 'Perk',        alias: '词条 特性',    hint: '任一栏的 Perk 名称或说明' },
    stat:        { title: '属性',        alias: '属性 面板',    hint: '射速、射程、稳定性等数值比较' },
    frame:       { title: '框架',        alias: '框架',         hint: '武器框架类型' },
    source:      { title: '来源',        alias: '来源',         hint: '突袭、地牢、活动等获取途径' },
    breaker:     { title: '勇士克制',    alias: '勇士 克制',    hint: '反屏障、反过载、反势不可挡' },
    season:      { title: '赛季',        alias: '赛季',         hint: '赛季编号或资料片名' },
    name:        { title: '名称',        alias: '名字 名称',    hint: '中英文武器名' },
    origintrait: { title: '起源特性',    alias: '起源 起源特性', hint: '武器起源特性' },
    perk1:       { title: 'Perk 特性栏 1', alias: '特性1',      hint: '第 1 个特性栏（Perk 1）' },
    perk2:       { title: 'Perk 特性栏 2', alias: '特性2',      hint: '第 2 个特性栏（Perk 2）' },
    col1:        { title: '第 1 栏',     alias: '第1栏',        hint: '固定第 1 栏（枪管/弓弦等）' },
    col2:        { title: '第 2 栏',     alias: '第2栏',        hint: '固定第 2 栏（弹匣/箭矢等）' },
    col3:        { title: '第 3 栏',     alias: '第3栏',        hint: '固定第 3 栏特性' },
    col4:        { title: '第 4 栏',     alias: '第4栏',        hint: '固定第 4 栏特性' },
    col5:        { title: '第 5 栏',     alias: '第5栏',        hint: '固定第 5 栏（起源特性）' },
    perkname:    { title: '精确 Perk 名', alias: '精确词条',    hint: 'Perk 名称完全相同' },
    perktext:    { title: 'Perk 说明',   alias: '说明 词条说明', hint: 'Perk 效果描述正文' }
  };
  var KEY_PRIMARY = ['is', 'lgpig', 'aegis', 'perk', 'stat', 'frame', 'source', 'breaker', 'season', 'name', 'origintrait'];
  function isPerkKey(k) {
    return k === 'perk' || k === 'perkname' || k === 'perk1' || k === 'perk2' || k === 'origintrait' || /^col[1-5]$/.test(k);
  }
  function isIncompleteTok(t, keys) {
    if (!t || t.t !== 'kw' || !has(keys, t.k)) { return false; }
    if (!t.v) { return true; }
    if (t.k === 'stat') { return !/^[^:]+:(?:>=|<=|[><=])?\d/.test(t.v); }
    if (t.k === 'season' || t.k === 'aegis') { return /^(?:>=|<=|[><=])$/.test(t.v); }
    if (t.k === 'lgpig') { return /^(?:(?:输出|高难|清怪|[a-z]+):?)?(?:>=|<=|[><=])$/i.test(t.v) || /^(?:输出|高难|清怪|[a-z]+):$/i.test(t.v); }
    return false;
  }

  function normQ(s) {
    return s.replace(/：/g, ':').replace(/（/g, '(').replace(/）/g, ')').replace(/[“”]/g, '"').replace(/　/g, ' ');
  }
  function tokenize(src) {
    var ALIAS = {
      '类型': 'is', '标签': 'is', '是': 'is',
      '名字': 'name', '名称': 'name',
      '词条': 'perk', '特性': 'perk',
      '特性1': 'perk1', '特性2': 'perk2',
      '第1栏': 'col1', '第2栏': 'col2', '第3栏': 'col3', '第4栏': 'col4', '第5栏': 'col5',
      '精确词条': 'perkname', '说明': 'perktext', '词条说明': 'perktext',
      '起源': 'origintrait', '起源特性': 'origintrait',
      '框架': 'frame', '属性': 'stat', '面板': 'stat',
      '赛季': 'season', '来源': 'source', '勇士': 'breaker', '克制': 'breaker',
      '小棒猪': 'lgpig'
    };
    var s = normQ(src), out = [], i = 0, n = s.length;
    function matchKey(at) {
      var m = /^([a-z][a-z0-9]*):/i.exec(s.slice(at));
      if (m) { return { k: m[1].toLowerCase(), len: m[0].length }; }
      var cm = /^([\u4e00-\u9fff0-9]+):/.exec(s.slice(at));
      if (cm && ALIAS[cm[1]]) { return { k: ALIAS[cm[1]], len: cm[0].length }; }
      return null;
    }
    function value() {
      var v = '', quoted = false, inner = 0;
      if (s[i] === '"') {
        quoted = true; i++;
        while (i < n && s[i] !== '"') { v += s[i++]; }
        if (i < n) { i++; }
      } else {
        while (i < n && s[i] !== ' ' && s[i] !== '\t') {
          if (s[i] === '(') { inner++; v += s[i++]; continue; }
          if (s[i] === ')') {
            if (!inner) { break; }
            inner--;
          }
          v += s[i++];
        }
      }
      return { v: v, q: quoted };
    }
    while (i < n) {
      var c = s[i];
      if (c === ' ' || c === '\t') { i++; continue; }
      if (c === '(' || c === ')') { out.push({ t: c, a: i, b: i + 1 }); i++; continue; }
      var a = i, neg = false;
      if (c === '-' && i + 1 < n && s[i + 1] !== ' ') { neg = true; i++; }
      var km = matchKey(i);
      if (km) {
        i += km.len;
        var got = value();
        if (!got.v && !got.q) {
          var j = i;
          while (j < n && (s[j] === ' ' || s[j] === '\t')) { j++; }
          if (j > i && j < n && s[j] !== '(' && s[j] !== ')' && s[j] !== '-' && !matchKey(j) && !/^(?:or|and|not)(?:[\s)]|$)/i.test(s.slice(j))) {
            i = j;
            got = value();
          }
        }
        if (!got.q && (km.k === 'stat' && /(?:[:>=<])$/.test(got.v) ||
            (km.k === 'season' || km.k === 'aegis') && /^(?:>=|<=|[><=])$/.test(got.v) ||
            km.k === 'lgpig' && /(?:[:>=<])$/.test(got.v))) {
          var p = i;
          while (p < n && (s[p] === ' ' || s[p] === '\t')) { p++; }
          var rx = km.k === 'aegis' ? /^[sabcdef]/i
            : km.k === 'lgpig' ? /^(?:>=|<=|[><=])?\s*(?:t\d+(?:\.\d+)?|独一档|工具枪|pvp|特殊(?:用途)?)/i
            : /^(?:>=|<=|[><=])?\s*\d+(?:\.\d+)?/;
          var tail = rx.exec(s.slice(p));
          if (tail && (p + tail[0].length === n || /[\s)]/.test(s[p + tail[0].length]))) {
            got.v += tail[0].replace(/\s+/g, '');
            i = p + tail[0].length;
          }
        }
        out.push({ t: 'kw', k: km.k, v: got.v, q: got.q || undefined, neg: neg, a: a, b: i });
        continue;
      }
      var w = value();
      if (!neg && !w.q && /^(or|and|not)$/i.test(w.v)) {
        out.push({ t: w.v.toLowerCase(), a: a, b: i });
      } else if (w.v) {
        out.push({ t: 'w', v: w.v, q: w.q, neg: neg, a: a, b: i });
      }
    }
    return out;
  }
  function parse(tokens, keys) {
    var at = 0;
    function peek() { return tokens[at]; }
    function incomplete(t) {
      if (!t || t.t !== 'kw' || !has(keys, t.k)) { return false; }
      if (!t.v) { return true; }
      if (t.k === 'stat') { return !/^[^:]+:(?:>=|<=|[><=])?\d/.test(t.v); }
      if (t.k === 'season' || t.k === 'aegis') { return /^(?:>=|<=|[><=])$/.test(t.v); }
      if (t.k === 'lgpig') { return /^(?:(?:输出|高难|清怪|[a-z]+):?)?(?:>=|<=|[><=])$/i.test(t.v) || /^(?:输出|高难|清怪|[a-z]+):$/i.test(t.v); }
      return false;
    }
    function unary() {
      var t = peek();
      if (!t) { return null; }
      if (t.t === 'not') { at++; var x = unary(); return x ? { op: 'not', x: x } : null; }
      if (t.t === '(') {
        at++;
        var inner = orExpr();
        if (peek() && peek().t === ')') { at++; }
        return inner;
      }
      if (t.t === 'kw' || t.t === 'w') {
        at++;
        if (incomplete(t)) { return null; }
        var node = t.t === 'kw' && has(keys, t.k) ? { op: 'kw', k: t.k, v: t.v, q: t.q, tok: t }
          : { op: 'w', v: t.t === 'kw' ? t.k + ':' + t.v : t.v, tok: t };
        return t.neg ? { op: 'not', x: node, tok: t } : node;
      }
      return null;
    }
    function andExpr() {
      var parts = [];
      while (peek() && peek().t !== 'or' && peek().t !== ')') {
        if (peek().t === 'and') { at++; continue; }
        var before = at;
        var x = unary();
        if (x) { parts.push(x); } else if (at === before) { at++; }
      }
      return parts.length === 1 ? parts[0] : parts.length ? { op: 'and', xs: parts } : null;
    }
    function orExpr() {
      var parts = [andExpr()];
      while (peek() && peek().t === 'or') { at++; parts.push(andExpr()); }
      parts = parts.filter(Boolean);
      return parts.length === 1 ? parts[0] : parts.length ? { op: 'or', xs: parts } : null;
    }
    var out = [];
    while (at < tokens.length) {
      var x = orExpr();
      if (x) { out.push(x); }
      if (peek() && peek().t === ')') { at++; }
    }
    return out.length === 1 ? out[0] : out.length ? { op: 'and', xs: out } : null;
  }
  function fold(s) { return String(s).replace(/（/g, '(').replace(/）/g, ')').toLowerCase().replace(/\s+/g, ''); }
  function stripQueryDelimiters(s) { return fold(s).replace(/[“”"()（）]/g, ''); }
  function matchesName(exact, hay, needle) { return exact ? hay === needle : hay.indexOf(needle) !== -1; }
  function cmp(spec, n) {
    var m = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)$/.exec(spec);
    if (!m) { return false; }
    var x = parseFloat(m[2]);
    switch (m[1] || '=') {
      case '>=': return n >= x;
      case '<=': return n <= x;
      case '>': return n > x;
      case '<': return n < x;
      default: return n === x;
    }
  }
  function cmpScore(op, got, want) {
    switch (op || '=') {
      case '>=': return got >= want;
      case '<=': return got <= want;
      case '>': return got > want;
      case '<': return got < want;
      default: return got === want;
    }
  }

  var HERE = (document.currentScript && document.currentScript.src) || location.href;
  var loads = {};
  var WPN_CACHE = 'starside-wpn-v1';
  var IS_LOCAL = typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  function decodeGzBuffer(buf) {
    var head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    if (head.length < 2 || head[0] !== 31 || head[1] !== 139) {
      return Promise.resolve(new TextDecoder().decode(buf));
    }
    return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  function loadGzData(name, ver, highPriority) {
    var url = new URL(name + '.json.gz' + (ver ? '?v=' + ver : ''), HERE).href;
    var useCache = !IS_LOCAL && typeof caches !== 'undefined';
    var hit = false;
    var fromCache = useCache
      ? caches.open(WPN_CACHE).then(function (c) {
          return c.match(url).then(function (r) { return r ? r.arrayBuffer() : null; });
        }).catch(function () { return null; })
      : Promise.resolve(null);
    function validPayload(data) {
      if (!data || (ver && data.ver !== ver)) { return false; }
      if (name === 'pool') { return Array.isArray(data.p) && Array.isArray(data.s) && !!(data.fx && typeof data.fx === 'object'); }
      if (name === 'text') { return Array.isArray(data.pd) && Array.isArray(data.ps); }
      return true;
    }
    return fromCache.then(function (buf) {
      if (buf) { hit = true; return buf; }
      return fetch(url, highPriority ? { priority: 'high' } : undefined).then(function (r) {
        if (!r.ok) { throw new Error(r.status + ' ' + url); }
        return r.arrayBuffer();
      });
    }).then(function (buf) {
      return decodeGzBuffer(buf).then(function (txt) {
        var data = JSON.parse(txt);
        if (!validPayload(data)) { throw new Error('invalid payload: ' + name); }
        if (useCache && !hit) {
          caches.open(WPN_CACHE).then(function (c) {
            return c.put(url, new Response(buf)).then(function () { return c.keys(); }).then(function (ks) {
              return Promise.all(ks.filter(function (k) {
                return k.url.indexOf(name + '.json.gz') !== -1 && k.url !== url;
              }).map(function (k) { return c.delete(k); }));
            });
          }).catch(function () {});
        }
        return data;
      });
    }).catch(function (err) {
      if (useCache && hit) {
        caches.open(WPN_CACHE).then(function (c) { return c.delete(url); }).catch(function () {});
      }
      throw err;
    });
  }
  function need(name, cb, retry) {
    var ready = name === 'pool' ? window.WPN_POOL : name === 'text' ? window.WPN_TEXT : window.WPN_PVP;
    if (ready) {
      if (name === 'pvp') { pvpReady(); }
      if (cb) { cb(); }
      return true;
    }
    var job = loads[name];
    if (job && job.failed && !retry) { return false; }
    if (!job || job.failed) {
      if (name === 'pool' && typeof ensureIconPacks === 'function') { ensureIconPacks(['wpn-pool-0', 'wpn-pool-1'], !!cb); }
      job = loads[name] = { cbs: job ? job.cbs : [], failed: false };
      var wpnVer = window.WPN && window.WPN.ver;
      function finish() {
        if (name === 'pool') { poolReady(); } else if (name === 'text') { textReady(); } else { pvpReady(); }
        var cbs = job.cbs; job.cbs = [];
        for (var i = 0; i < cbs.length; i++) { cbs[i](); }
      }
      function fail() {
        var was = pending, before = results;
        job.failed = true;
        console.error('载不动 weapons/' + name);
        evaluate();
        if (was !== pending || pending === name || !sameList(before, results)) { render(); }
        else {
          renderLoadErrors();
          if (S.sel != null) { renderDetail(); }
        }
      }
      if (name === 'pvp') {
        var s = document.createElement('script');
        if (cb) { s.fetchPriority = 'high'; }
        s.src = new URL('pvp.js', HERE).href;
        s.onload = function () {
          if (!window.WPN_PVP) { fail(); return; }
          finish();
        };
        s.onerror = fail;
        document.head.appendChild(s);
      } else if (typeof fetch === 'function' && typeof DecompressionStream === 'function') {
        loadGzData(name, wpnVer, !!cb).then(function (data) {
          if (name === 'pool') { window.WPN_POOL = data; } else { window.WPN_TEXT = data; }
          finish();
        }).catch(function (err) {
          console.error(err);
          if (name === 'pool') { window.WPN_POOL = null; } else { window.WPN_TEXT = null; }
          fail();
        });
      } else {
        fail();
      }
    }
    if (cb) { job.cbs.push(cb); }
    return false;
  }
  var bootLoading = null;
  function onPinyinReady() {
    if (typeof pyCache !== 'undefined') { pyCache = Object.create(null); pyCacheKeys = 0; }
    if (S.q) { hayCache = {}; evaluate(); render(); }
    if (typeof suggest === 'function' && typeof input !== 'undefined' && document.activeElement === input) { suggest(); }
  }
  function loadPinyin() {
    if (window.starsidePy) { return; }
    if (window.starsideBoot && typeof window.starsideBoot.ensurePinyin === 'function') {
      window.starsideBoot.ensurePinyin(onPinyinReady, { base: new URL('../assets/', HERE).href });
      return;
    }
    var bootUrl = new URL('../assets/boot.js', HERE).href;
    if (!bootLoading) {
      bootLoading = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = bootUrl;
        s.onload = resolve;
        s.onerror = function () {
          if (s.parentNode) { s.parentNode.removeChild(s); }
          bootLoading = null;
          reject(new Error('载入失败：' + bootUrl));
        };
        document.head.appendChild(s);
      });
    }
    bootLoading.then(function () {
      if (window.starsideBoot && typeof window.starsideBoot.ensurePinyin === 'function') {
        window.starsideBoot.ensurePinyin(onPinyinReady, { base: new URL('../assets/', HERE).href });
      }
    }).catch(function (err) {
      console.error('拼音引导器载入失败', err);
    });
  }
  var P = null, T = null, PVP = null, PIDX = {}, SIDX = null, HSTAT = null;
  var BD_CAT = null, bdCatLoading = false, bdCatFailed = false;
  function loadBuildScript(rel, readyFn) {
    if (readyFn()) { return Promise.resolve(); }
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = new URL(rel, HERE).href;
      s.onload = function () {
        if (readyFn()) { resolve(); }
        else { reject(new Error('脚本未初始化：' + rel)); }
      };
      s.onerror = function () {
        s.remove();
        reject(new Error('脚本载入失败：' + rel));
      };
      document.head.appendChild(s);
    });
  }
  function needBuildsCatalog() {
    if ((BD_CAT || window.starsideCatalog) && window.starsideCard) {
      if (!BD_CAT && window.starsideCatalog) { BD_CAT = window.starsideCatalog; }
      return;
    }
    if (bdCatLoading) { return; }
    bdCatLoading = true;
    bdCatFailed = false;
    Promise.all([
      loadBuildScript('../assets/boot.js', function () { return !!(window.starsideBoot && window.starsideBoot.loadGz); }),
      loadBuildScript('../builds/card.js', function () { return !!window.starsideCard; })
    ]).then(function () {
      var v = (T && T.bdv) ? '?v=' + encodeURIComponent(T.bdv) : '';
      var gzUrl = new URL('../builds/catalog.json.gz' + v, HERE).href;
      return window.starsideBoot.loadGz(gzUrl);
    }).then(function (cat) {
      BD_CAT = cat;
      bdCatLoading = false;
      bdCatFailed = false;
      if (S.sel != null) { renderDetail(); }
    }).catch(function (err) {
      bdCatLoading = false;
      bdCatFailed = true;
      console.error('配装目录载入失败', err);
      if (S.sel != null) { renderDetail(); }
    });
  }
  function poolReady() {
    P = window.WPN_POOL;
    PIDX = {};
    for (var i = 0; i < P.p.length; i++) { PIDX[P.p[i][P_HASH]] = i; }
    SIDX = {};
    HSTAT = {};
    for (var j = 0; j < P.s.length; j++) { SIDX[P.s[j][1]] = j; HSTAT[P.s[j][0]] = j; HSTAT[String(P.s[j][0])] = j; }
    hayCache = {};
    perkIndex = null;
  }
  function textReady() {
    T = window.WPN_TEXT;
    hayCache = {};
  }
  function pvpReady() {
    if (PVP || !window.WPN_PVP) { return; }
    PVP = window.WPN_PVP({
      V: V, WR: WR, S: S, body: body,
      W_H: W_H, W_SUB: W_SUB, W_AMMO: W_AMMO, P_HASH: P_HASH, P_ICON: P_ICON,
      STAT_HASH: STAT_HASH, TYPE_EN: TYPE_EN,
      PVP_CHRONO_PERKS: PVP_CHRONO_PERKS, AUTO_PERKS: AUTO_PERKS,
      getP: function () { return P; },
      getSIDX: function () { return SIDX; },
      getHSTAT: function () { return HSTAT; },
      pvpSummary: function (h) { return (T && T.pvps && T.pvps[String(h)]) || ''; },
      esc: esc, imgTag: imgTag, typeName: typeName, frameOf: frameOf, frameKey: frameKey,
      isExotic: isExotic, ammoEn: ammoEn, poolRow: poolRow, cellsOf: cellsOf,
      isEnhancedPlug: isEnhancedPlug, plugName: plugName, rollOf: rollOf, compute: compute,
      effStatVal: effStatVal, rangeMeters: rangeMeters, reloadSeconds: reloadSeconds,
      handlingTimes: handlingTimes,
      perkSpec: perkSpec,
      resolveAmmoSpec: resolveAmmoSpec, fxAll: fxAll, fxApplies: fxApplies, fxDmgOf: fxDmgOf, fxMulOf: fxMulOf,
      perkStepOf: perkStepOf, perkSteps: perkSteps, pickStep: pickStep,
      calculateOverflowSteps: calculateOverflowSteps
    });
  }

  function bankers(x) {
    var f = Math.floor(x), r = x - f;
    if (r > 0.5) { return f + 1; }
    if (r < 0.5) { return f; }
    return f % 2 === 0 ? f : f + 1;
  }
  function interp(v, curve) {
    var n = curve.length;
    if (!n) { return v; }
    if (v <= curve[0]) { return curve[1]; }
    if (v >= curve[n - 2]) { return curve[n - 1]; }
    var i = 0;
    while (i + 2 < n && curve[i + 2] <= v) { i += 2; }
    var x0 = curve[i], y0 = curve[i + 1], x1 = curve[i + 2], y1 = curve[i + 3];
    return bankers(y0 + (v - x0) * (y1 - y0) / (x1 - x0));
  }
  function shown(v, row) {
    return interp(Math.min(v, row[1]), row[2]);
  }

  /* 射程、填装、操控、PvP 伤害与 TTK 全量对齐 godroll.tv 现网公式。 */
  var FRAME_EN = {
    '适配框架': 'Adaptive', '适配点射': 'Adaptive Burst', '适配偃月': 'Adaptive',
    '轻质框架': 'Lightweight', '精密框架': 'Precision',
    '精准弹头': 'Pinpoint Slug', '精确重击框架': 'Pinpoint Slug',
    '速射框架': 'Rapid Fire', '速射重弹': 'Rapid Fire Slug', '速射偃月': 'Rapid Fire',
    '高冲击力框架': 'High Impact', '高冲击力长弓': 'High Impact Longbow',
    '攻击型框架': 'Aggressive', '攻击型偃月': 'Aggressive',
    '重型点射': 'Heavy Burst', '动态热量武器': 'Dynamic Heat', '平衡热量武器': 'Balanced Heat',
    '微型导弹框架': 'Micro Missile', '支援框架': 'Support', '传承PR-55框架': 'Legacy PR 55',
    '区域拒止框架': 'Area Denial', '压缩波形框架': 'Compressed Wave', '波形框架': 'Wave',
    '波形刀剑框架': 'Wave Sword', '涡流框架': 'Vortex', '铸造者框架': 'Caster',
    '激进爆弹': 'Aggressive Burst', '米达加成': 'MIDA Synergy', '长相聚': 'Together Forever',
    '散射': 'Spread Shot', '双重火力': 'Double Fire', '射击套件': 'Shot Package',
    '干扰武器\ue070': 'Disruption Weapon [Shield-Piercing]', '干扰武器': 'Disruption Weapon [Shield-Piercing]'
  };
  var RANGE = {
    '自动步枪': { _: { s: [10.75, .125], e: [40, 0], fp: .5, z: 1.6 } },
    '脉冲步枪': { _: { s: [16, .075], e: [40, 0], fp: .5, z: 1.7 } },
    '斥候步枪': { _: { s: [30.25, .1568], e: [60.75, 0], fp: .5, z: 2 } },
    '手炮': {
      _: { s: [16, .09], e: [29, .03], fp: .33, z: 1.5 },
      Aggressive: { s: [18, .09], e: [32, .02], fp: .33, z: 1.5 },
      'Spread Shot': { s: [6, .04], e: [10, 0], fp: .33, z: 1.2 }
    },
    '手枪': { _: { s: [11, .04], e: [22, .03], fp: .5, z: 1.2 } },
    '微型冲锋枪': { _: { s: [10.3, .065], e: [23, 0], fp: .5, z: 1.4 } },
    '追踪步枪': { _: { s: [14.756, .1017], e: [35.9, 0], fp: .4, z: 1.6 } },
    '融合步枪': {
      _: { s: [10.73, .0404], e: [14.705, .318], fp: .45, z: 1.3 },
      Aggressive: { s: [14.73, .0404], e: [17.705, .318], fp: .65, z: 1.3 }
    },
    '霰弹枪': {
      _: { s: [3.77, .0294], e: [14.5, 0], fp: .001, z: 1 },
      'Heavy Burst': { s: [5.77, .0295], e: [12.75, 0], fp: .001, z: 1.2 },
      'Pinpoint Slug': { s: [5.77, .0295], e: [12.75, 0], fp: .001, z: 1.2 },
      'Rapid Fire Slug': { s: [5.77, .0295], e: [12.75, 0], fp: .001, z: 1.2 }
    },
    '狙击步枪': {
      Adaptive: { hip: [45, 70], z: 4 }, Aggressive: { hip: [48, 75], z: 4.5 },
      'Dynamic Heat': { hip: [43, 68], z: 3.5 }, 'Rapid Fire': { hip: [40, 62], z: 3.5 },
      Disruption: { hip: [50, 80], z: 4.5 }
    },
    '线性融合步枪': {
      'Adaptive Burst': { hip: [35, 65], z: 3.5 }, Precision: { hip: [38, 70], z: 3.5 }
    },
    '机枪': { _: { s: [28.5, .0223], e: [38.2, 0], fp: .5, z: 1.6 } },
    '偃月': { _: { s: [15.013, .054356], e: [15.013, .054356], fp: .5, z: 1 } }
  };
  var ZOOM_OVERRIDES = {
    '手枪': { 2984682260: 2, default: 1.2 },
    '微型冲锋枪': { 903: 1.5, 1294026524: 1.5, default: 1.4 },
    '手炮': { 2770223582: 1.1, 1030990989: 1.3, 2427219599: 1.2, 3174300811: 2.4, 3923638944: 1.6, 907: 1.6, default: 1.5 },
    '自动步枪': { 901: 1.7, 1019291327: 1.7, default: 1.6 },
    '脉冲步枪': { 904: 1.8, 907: 1.8, 1634975868: 1.8, 901: 1.6, 911: 1.6, 1019291327: 1.6, 4172222323: 1.6, default: 1.7 },
    '战斗弓箭': { default: 1.8 },
    '斥候步枪': { default: 2 },
    '霰弹枪': { 916: 1.2, 1394384862: 1.2, 536517534: 1.2, 918679156: 1.2, 3923638944: 1.2, default: 1 },
    '融合步枪': { 3610750208: 1.7, default: 1.3 },
    '追踪步枪': { default: 1.6 },
    '线性融合步枪': { default: 2.5 },
    '狙击步枪': { default: 4.5 },
    '机枪': { default: 1.6 }
  };
  var EXOTIC_RANGES = {
    '手枪': { 2984682260: { s: [28.3, 0], e: [43.2, 0], fp: .5, z: 1.2 } },
    '手炮': {
      2770223582: { s: [19.3, 0], e: [29.67, 0], fp: .33, z: 1.1 },
      3174300811: { s: [38, 0], e: [70, 0], fp: .33, z: 2.4 }
    },
    '融合步枪': { 3610750208: { s: [11.75, .09615], e: [41, 0], fp: .5, z: 1.7 } }
  };
  var NO_FALLOFF_FRAMES = { 'Micro Missile': 1 };
  var RANGE_FRAME_ALIAS = {
    '手枪': { 'Together Forever': 'Micro Missile' },
    '霰弹枪': { 'MIDA Synergy': 'Precision' }
  };
  var RELOAD = {
    '自动步枪': [.00316922, -.870122, 92.5862, .867],
    '手炮': [.00477848, -1.30872, 138.482, 1.467],
    '脉冲步枪': [.0034304, -.924866, 96.6938, .9],
    '斥候步枪': [.00381167, -.999196, 103.15, .933],
    '手枪': [882635e-9, -.432829, 68.6402, .733],
    '微型冲锋枪': [.00225423, -.6829, 85.4344, .967],
    '融合步枪': [.00227882, -.705757, 91.6868, 1.067],
    '霰弹枪': [.00237208, -.519846, 42.4795, .167],
    '狙击步枪': [.00249814, -.821771, 123.12, 1.733],
    '榴弹发射器_特殊': [.00268222, -.775084, 104.714, 1.5],
    '榴弹发射器_威能': [.00279716, -.885767, 132.442, 1.967],
    '线性融合步枪': [.00217949, -.709871, 93.0427, 1.133],
    '机枪': [.00335315, -1.08646, 194.189, 1.4],
    '火箭发射器': [.00385034, -.917237, 131.542, 2.1],
    '追踪步枪': [.00227882, -.705757, 91.6868, 1.067],
    '战斗弓箭': [.0024, -.372, 32.4, .6],
    '偃月': [0, -.525, 105, 1.75]
  };
  var ZERO_HANDLING = { r: [0, 0], s: [0, 0], a: [0, 0] };
  var STD_HANDLING = {
    '自动步枪': { r: [-0.00279338, 0.51985381], s: [-0.00268436, 0.48414822], a: [-0.001875, 0.38975] },
    '脉冲步枪': { r: [-0.00312085, 0.54370932], s: [-0.0035545, 0.55005845], a: [-0.00196208, 0.4574687] },
    '斥候步枪': { r: [-0.00285336856, 0.540561867], s: [-0.002941215324, 0.527217745], a: [-0.001693527081, 0.4114236019] },
    '手炮': { r: [-0.002942857143, 0.4782571429], s: [-0.002952380952, 0.5133809524], a: [-0.001666666667, 0.3316666667] },
    '手枪': { r: [-0.00264010989, 0.4232582418], s: [-0.00197527473, 0.4298956044], a: [-0.0022293956, 0.3435796703] },
    '微型冲锋枪': { r: [-0.002376970528, 0.4710178204], s: [-0.002547978067, 0.4481295408], a: [-0.001873200822, 0.3581576422] },
    '追踪步枪': { r: [-0.00279338, 0.51985381], s: [-0.00268436, 0.48414822], a: [-0.001875, 0.38975] },
    '融合步枪': { r: [-0.001448069241, 0.4990612517], s: [-0.002863515313, 0.4445712383], a: [-0.001693741678, 0.4112330226] },
    '霰弹枪': { r: [-0.003271255061, 0.5388744939], s: [-0.003388663968, 0.5711336032], a: [-0.00233805668, 0.451194332] },
    '狙击步枪': { r: [-0.002623944983, 0.5079465458], s: [-0.002083932479, 0.4392525789], a: [-0.00194998437, 0.5021325414] },
    '线性融合步枪': { r: [-0.001448069241, 0.4990612517], s: [-0.002863515313, 0.4445712383], a: [-0.001693741678, 0.4112330226] },
    '机枪': { r: [-0.002391721353, 0.4950499748], s: [-0.002041393236, 0.4547501262], a: [-0.001234477537, 0.4574687027] },
    '偃月': { r: [-0.002139219, 0.42369], s: [-0.002827674, 0.5147], a: [0, 0] },
    '战斗弓箭': { r: [-0.002909930716, 0.7364549654], s: [-0.00179330254, 0.5396466513], a: [-0.001855658199, 0.5293778291] },
    '榴弹发射器': { r: [-0.00272791, 0.55133684], s: [-0.00232786, 0.48726765], a: [-0.00187072, 0.50019128] },
    '火箭发射器': { r: [-0.003998740554, 0.6635944584], s: [-0.003296509536, 0.5463332134], a: [-0.002139258726, 0.528984167] }
  };
  var HANDLING_INTRINSIC_CAT = {
    '融合步枪': { 3610750208: 'vex', 2769013282: 'zero' },
    '榴弹发射器': { 3183537623: 'zero' },
    '机枪': { 2940035732: 'overture' },
    '火箭发射器': { 2440389614: 'zero', 2491817779: 'zero' },
    '偃月': { 1207608520: 'zero' }
  };
  var HANDLING_CAT_OVERRIDES = {
    '融合步枪': { vex: STD_HANDLING['自动步枪'], zero: ZERO_HANDLING },
    '榴弹发射器': { zero: ZERO_HANDLING },
    '机枪': { overture: { r: [-0.002391721353, 0.4950499748], s: [-0.002041393236, 0.4547501262], a: [-0.001234477537, 0.4584687027] } },
    '火箭发射器': { zero: ZERO_HANDLING },
    '偃月': { zero: ZERO_HANDLING }
  };
  var INSTANT_HANDLING_PERKS = { 706527188: 1, 1961144892: 1 };
  function frameKey(zh) {
    var raw = FRAME_EN[zh] || zh.replace(/框架$/, '');
    return raw.replace(/^Disruption Weapon \[Shield-Piercing\]$/i, 'Disruption Weapon')
      .replace(/\s+(Frame|Weapon|Glaive)$/i, '').replace(/-/g, ' ').trim();
  }
  function rangeCurve(typeZh, frameZh, intrinsicHash, bodyDmg) {
    var exo = EXOTIC_RANGES[typeZh];
    if (intrinsicHash != null && exo && exo[intrinsicHash]) { return exo[intrinsicHash]; }
    var k = frameKey(frameZh), tKey = typeZh, alias = RANGE_FRAME_ALIAS[tKey];
    var fKey = (alias && alias[k]) || k;
    if (NO_FALLOFF_FRAMES[fKey]) { return null; }
    var t = RANGE[tKey];
    if (!t) { return null; }
    var curve = t[fKey] || null;
    if (!curve && bodyDmg && PVP && PVP.PVP_FRAMES) {
      var pft = PVP.PVP_FRAMES[TYPE_EN[tKey] || tKey];
      if (pft) {
        var bestK = null, bestD = Infinity;
        Object.keys(pft).forEach(function (pk) {
          var diff = Math.abs(pft[pk].bodyDmg - bodyDmg);
          if (diff < bestD) { bestD = diff; bestK = pk; }
        });
        if (bestK) { curve = t[bestK] || null; }
      }
    }
    if (!curve) { curve = t._ || null; }
    return curve;
  }
  function rangeMeters(typeZh, frameZh, stat, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var c = rangeCurve(typeZh, frameZh, o.intrinsicHash, o.bodyDmg);
    if (!c) { return null; }
    var mods = o.modifiers || o.mods || {};
    var add = mods.rangeStatAdd || 0, adsAdd = mods.rangeAdsStatAdd || 0;
    var allS = mods.rangeAllScale == null ? 1 : mods.rangeAllScale;
    var hipS = mods.rangeHipScale == null ? 1 : mods.rangeHipScale;
    var d = Math.max(0, Math.min(100, (stat == null ? 0 : stat) + add));
    var m = Math.max(0, Math.min(100, d + adsAdd));
    var hip = c.s ? c.s[0] + c.s[1] * d : c.hip[0] + (c.hip[1] - c.hip[0]) * (d / 100);
    var endHip = c.e ? c.e[0] + c.e[1] * d : hip;
    var adsBase = c.s ? c.s[0] + c.s[1] * m : c.hip[0] + (c.hip[1] - c.hip[0]) * (m / 100);
    var zo = ZOOM_OVERRIDES[typeZh];
    var z = c.z;
    if (zo) {
      if (o.intrinsicHash != null && zo[o.intrinsicHash] != null) { z = zo[o.intrinsicHash]; }
      else if (zo.default != null) { z = zo.default; }
    }
    return {
      hip: hip * allS * hipS, hipEnd: endHip * allS * hipS,
      ads: adsBase * allS * z, zoom: z, floorPercent: c.fp || .5,
      rangeStat: d, adsRangeStat: m
    };
  }
  function reloadSeconds(typeZh, ammoZh, stat, mul, frameEn) {
    if (!typeZh || (typeZh === '战斗弓箭' && (frameEn === 'High Impact' || frameEn === 'High-Impact Frame'))) { return null; }
    var key = typeZh;
    if (typeZh === '榴弹发射器') { key = ammoZh === '威能' || ammoZh === 'Heavy' ? '榴弹发射器_威能' : '榴弹发射器_特殊'; }
    var c = RELOAD[key];
    if (!c) { return null; }
    var g = typeZh === '战斗弓箭' ? Math.min(stat, 80) : stat;
    return Math.max((c[0] * g * g + c[1] * g + c[2]) / 30, c[3]) * (mul == null ? 1 : mul);
  }
  function handlingTimes(typeZh, intrinsicHash, stat, scale, activeHashes) {
    var baseC = STD_HANDLING[typeZh];
    if (!baseC) { return null; }
    var catMap = HANDLING_INTRINSIC_CAT[typeZh];
    var catName = catMap && intrinsicHash != null ? catMap[intrinsicHash] : null;
    var c = (catName && HANDLING_CAT_OVERRIDES[typeZh] && HANDLING_CAT_OVERRIDES[typeZh][catName]) || baseC;
    var x = Math.max(0, Math.min(100, stat));
    var hasInstant = false;
    if (activeHashes) {
      for (var k = 0; k < activeHashes.length; k++) {
        if (INSTANT_HANDLING_PERKS[activeHashes[k]]) { hasInstant = true; break; }
      }
    }
    var d = hasInstant ? 100 : x;
    var isObj = scale != null && typeof scale === 'object';
    var sR = isObj ? (scale.ready == null ? 1 : scale.ready) : (scale == null ? 1 : scale);
    var sS = isObj ? (scale.stow == null ? 1 : scale.stow) : (scale == null ? 1 : scale);
    var sA = isObj ? (scale.ads == null ? 1 : scale.ads) : (scale == null ? 1 : scale);
    function calc(p, v) { return p[0] * v + p[1]; }
    return {
      ready: calc(c.r, d) * sR,
      stow: calc(c.s, d) * sS,
      ads: calc(c.a, x) * sA
    };
  }

  function fmtM(n) { return n.toFixed(2) + 'm'; }
  function fmtS(n) { return n.toFixed(2) + 's'; }
  var TYPE_EN = {
    '自动步枪': 'Auto Rifle', '脉冲步枪': 'Pulse Rifle', '斥候步枪': 'Scout Rifle',
    '手炮': 'Hand Cannon', '手枪': 'Sidearm', '微型冲锋枪': 'Submachine Gun',
    '战斗弓箭': 'Combat Bow', '追踪步枪': 'Trace Rifle', '融合步枪': 'Fusion Rifle',
    '霰弹枪': 'Shotgun', '狙击步枪': 'Sniper Rifle', '偃月': 'Glaive',
    '线性融合步枪': 'Linear Fusion Rifle', '机枪': 'Machine Gun',
    '火箭发射器': 'Rocket Launcher', '榴弹发射器': 'Grenade Launcher', '刀剑': 'Sword'
  };
  var STAT_HASH = {
    IMPACT: 4043523819, RANGE: 1240592695, STABILITY: 155624089, HANDLING: 943549884,
    RELOAD: 4188031367, MAGAZINE: 3871231066, ZOOM: 3555269338, RECOIL: 2715839340,
    AE: 2714457168, BLAST: 3614673599, VELOCITY: 2523465841, AMMO_CAP: 925767036,
    DRAW_TIME: 447667954, HEAT: 3481294762, COOLING: 4006394725, CHARGE_TIME: 2961396640,
    RPM: 4284893193
  };
  var SCALED_STAT_HASHES = {};
  [STAT_HASH.MAGAZINE, STAT_HASH.AMMO_CAP, STAT_HASH.IMPACT, STAT_HASH.RPM, STAT_HASH.HEAT, STAT_HASH.COOLING]
    .forEach(function (h) { SCALED_STAT_HASHES[h] = 1; });
  var PERK_STAT_OVERRIDES = {
    3779301690: [[STAT_HASH.CHARGE_TIME, 10]],
    744770875: [[STAT_HASH.CHARGE_TIME, 10]]
  };
  var ELEMENTAL_CAPACITOR_HASHES = { 3511092054: 1, 711234314: 1 };
  var ELEMENTAL_CAPACITOR_ELEMENTS = ['Solar', 'Arc', 'Void', 'Strand', 'Stasis'];
  var ELEMENTAL_CAPACITOR_ZH = ['烈日', '电弧', '虚空', '缚丝', '冰影'];
  var ELEMENTAL_CAPACITOR_STAT = [STAT_HASH.RELOAD, STAT_HASH.HANDLING, STAT_HASH.STABILITY, STAT_HASH.AE, STAT_HASH.RECOIL];
  var AUTO_PERKS = {};
  [2896038713, 2402480669, 2594592626, 2037312142, 1600092898, 828056542, 1754714824, 834262328,
    454085387, 2529412083, 201365942, 3523746922, 3414324643, 2662236651, 2652708987, 617966211,
    3673922083, 2889515627, 3194351027, 2275087323, 4049631843, 859780267, 438098033, 2748801589,
    1015611457, 2923251173, 3047969693, 624891305, 3751912585, 331667533, 1427256713, 254337357,
    2213355989, 2002547233, 4204405035, 2551157718, 23371658, 365154968, 2939589096]
    .forEach(function (h) { AUTO_PERKS[h] = 1; });
  var PVP_CHRONO_PERKS = {
    2720533289: { kind: 'magnificentHowl', enhanced: false }, 3042219245: { kind: 'magnificentHowl', enhanced: true },
    469285294: { kind: 'recombination', enhanced: false }, 3335686050: { kind: 'recombination', enhanced: true },
    95528736: { kind: 'onslaught', enhanced: false }, 956288240: { kind: 'onslaught', enhanced: true },
    2896038713: { kind: 'focusedFury', enhanced: false, chronological: true }, 2402480669: { kind: 'focusedFury', enhanced: true, chronological: true },
    2594592626: { kind: 'controlledBurst', enhanced: false, chronological: true }, 2037312142: { kind: 'controlledBurst', enhanced: true, chronological: true },
    1600092898: { kind: 'backupPlan', enhanced: false, chronological: true }, 828056542: { kind: 'backupPlan', enhanced: true, chronological: true },
    1754714824: { kind: 'kickstart', enhanced: false, chronological: true }, 834262328: { kind: 'kickstart', enhanced: true, chronological: true },
    454085387: { kind: 'bluntExecution', enhanced: false, chronological: true }, 2529412083: { kind: 'bluntExecution', enhanced: true, chronological: true },
    201365942: { kind: 'archersTempo', enhanced: false, chronological: true }, 3523746922: { kind: 'archersTempo', enhanced: true, chronological: true },
    3414324643: { kind: 'archersGambit', enhanced: false, chronological: true }, 2662236651: { kind: 'archersGambit', enhanced: true, chronological: true },
    2652708987: { kind: 'successfulWarmup', enhanced: false, chronological: true }, 617966211: { kind: 'successfulWarmup', enhanced: true, chronological: true },
    3673922083: { kind: 'adagio', enhanced: false, chronological: true }, 2889515627: { kind: 'adagio', enhanced: true, chronological: true },
    3194351027: { kind: 'explosiveLight', enhanced: false, chronological: true }, 2275087323: { kind: 'explosiveLight', enhanced: true, chronological: true },
    4049631843: { kind: 'oneForAll', enhanced: false }, 859780267: { kind: 'oneForAll', enhanced: true },
    438098033: { kind: 'harmony', enhanced: false }, 2748801589: { kind: 'harmony', enhanced: true },
    1015611457: { kind: 'killClip', enhanced: false }, 2923251173: { kind: 'killClip', enhanced: true },
    3047969693: { kind: 'desperado', enhanced: false, delayScale: 0.7 }, 624891305: { kind: 'desperado', enhanced: true, delayScale: 0.7 },
    3751912585: { kind: 'cascadePoint', enhanced: false }, 331667533: { kind: 'cascadePoint', enhanced: true },
    1427256713: { kind: 'reservoirBurst', enhanced: false }, 254337357: { kind: 'reservoirBurst', enhanced: true },
    2213355989: { kind: 'highImpactReserves', enhanced: false }, 2002547233: { kind: 'highImpactReserves', enhanced: true },
    4204405035: { kind: 'highImpactReserves', enhanced: false },
    2551157718: { kind: 'boxBreathing', enhanced: false }, 23371658: { kind: 'boxBreathing', enhanced: true },
    365154968: { kind: 'targetLock', enhanced: false }, 2939589096: { kind: 'targetLock', enhanced: true },
    555281244: { kind: 'precisionInstrument', enhanced: false }, 332733060: { kind: 'precisionInstrument', enhanced: true }
  };
  function ammoEn(zh) {
    return zh === '威能' ? 'Heavy' : zh === '特殊' ? 'Special' : 'Primary';
  }
  function calculateOverflowSteps(def, magCap, ammoEnStr) {
    if (!def || !magCap || magCap <= 0) { return null; }
    var base = Math.round(magCap), steps = [], e, a;
    if (def.type === 'random') {
      var lo = base + Math.ceil(def.min * base), hi = base + Math.ceil(def.max * base);
      for (e = lo; e <= hi; e++) { steps.push(e); }
    } else if (def.type === 'tick') {
      var step = Math.ceil(def.pct * base), cnt = Math.ceil((def.maxMultiplier - 1) * base / step);
      for (e = 1; e <= cnt; e++) { steps.push(base + e * step); }
    } else if (def.type === 'perKill') {
      var pct = (def.pctByAmmo && (def.pctByAmmo[ammoEnStr] != null ? def.pctByAmmo[ammoEnStr] : def.pctByAmmo.Primary)) || 0.2;
      var maxCap = base + Math.ceil(def.maxPct * base);
      for (e = 1; e < 200; e++) {
        a = base + Math.ceil(e * pct * base);
        if (a >= maxCap) { steps.push(maxCap); break; }
        steps.push(a);
      }
    } else if (def.type === 'fixed') {
      steps.push(base + Math.ceil(def.pct * base));
    } else if (def.type === 'perAlly') {
      var nAllies = def.maxAllies || 5;
      for (a = 1; a <= nAllies; a++) { steps.push(base + Math.ceil(a * def.pctPerAlly * base)); }
    } else { return null; }
    var uniq = [];
    steps.sort(function (x, y) { return x - y; }).forEach(function (v) {
      if (!uniq.length || uniq[uniq.length - 1] !== v) { uniq.push(v); }
    });
    return { steps: uniq, maxMag: uniq[uniq.length - 1] };
  }
  function getBaseMagazineRampStepCount(rampDef, baseMag) {
    var base = Math.max(0, Math.round(Number(baseMag) || 0));
    if (!rampDef || !base) { return 0; }
    var target = Math.round(base * Math.max(1, Number(rampDef.maxMultiplier) || 1));
    if (target <= base) { return 0; }
    var per = Math.max(1, Number(rampDef.perStack) || 1);
    return Math.ceil((target - base) / per);
  }
  function applyBaseMagazineRamps(baseMag, ramps) {
    var o = Math.max(0, Math.round(Number(baseMag) || 0)), n = o;
    (ramps || []).forEach(function (r) {
      if (r.step < 0) { return; }
      var per = Math.max(1, Number(r.rampDef && r.rampDef.perStack) || 1);
      var cap = Math.round(o * Math.max(1, Number(r.rampDef && r.rampDef.maxMultiplier) || 1));
      n = Math.min(cap, n + (r.step + 1) * per);
    });
    return n;
  }
  function isAmmoTriple(v) {
    return Array.isArray(v) && v.length === 3 && v[0] > v[1] && v[1] === v[2];
  }
  function perkSpec(p) {
    if (!P || !P.fx || !P.p[p]) { return null; }
    return P.fx[String(P.p[p][P_HASH])] || null;
  }
  function resolveAmmoSpec(s, ammo) {
    if (!s || typeof s !== 'object') { return s; }
    var hasD = s.dmgByAmmo && typeof s.dmgByAmmo === 'object';
    var hasP = s.pvpDmgByAmmo && typeof s.pvpDmgByAmmo === 'object';
    if (!hasD && !hasP) { return s; }
    var out = Object.assign({}, s);
    if (hasD) { var dk = ammo === 'Heavy' ? 'Heavy' : ammo === 'Special' ? 'Special' : 'Primary'; if (s.dmgByAmmo[dk] != null) { out.dmg = s.dmgByAmmo[dk]; } }
    if (hasP) { var pk = ammo === 'Heavy' ? 'Heavy' : ammo === 'Special' ? 'Special' : 'Primary'; if (s.pvpDmgByAmmo[pk] != null) { out.pvpDmg = s.pvpDmgByAmmo[pk]; } }
    return out;
  }
  var FX_GROUPS = [
    { id: 'armor', name: '护甲模组', items: [
      { id: '2899505723', name: '空中补偿器', stats: { '空中效率': [15, 25, 30] } },
      { id: '2586562813', name: '装弹装置', stats: { '填装速度': [10, 15, 17] }, reloadDurationMod: 0.85 },
      { id: '2467203039', name: '瞄准性能', stats: { '辅助瞄准': [5, 8, 10] } },
      { id: '14520248', name: '武器激涌', dmg: [1.03, 1.045, 1.055, 1.06] },
      { id: '531057500', name: '光明利刃', types: ['刀剑'], stats: { '充能效率': [30, 53, 60] } }
    ] },
    { id: 'buff', name: '增益', items: [
      { id: 'ability_amplified', name: '增幅', stats: { '操控性': 30 }, readyDurationMod: 0.9 },
      { id: 'ability_radiant', name: '焕光', dmg: 1.1 },
      { id: '1190101211', name: '超凡', dmg: 1.05 }
    ] },
    { id: 'super', name: '超能', items: [
      { id: '2722573683', name: '暗影箭矢：狩猎陷阱', dmg: 1.5 },
      { id: '2722573681', name: '暗影箭矢：莫比乌斯箭袋', dmg: 1.5 },
      { id: '4260353953', name: '黎明护罩', stats: { '操控性': 50, '填装速度': 50 } },
      { id: '2274196887', name: '光焰之井', dmg: 1.25 }
    ] },
    { id: 'aspect', name: '星相', items: [
      { id: '4194622036', name: '流动状态', stats: { '填装速度': 50 }, reloadDurationMod: 0.8 },
      { id: '83039194', name: '炙热升腾', stats: { '空中效率': [20, 70] } },
      { id: '3066103999', name: '各就各位', stats: { '填装速度': [4.5, 9, 13.5, 18, 22.5, 27, 31.5, 36, 40.5, 45] }, reloadDurationMod: [0.9855, 0.971, 0.9565, 0.942, 0.9275, 0.913, 0.8985, 0.884, 0.8695, 0.855] }
    ] },
    { id: 'frag', name: '碎片', items: [
      { id: '362132290', name: '回火余烬', stats: { '空中效率': 20 } },
      { id: '124726497', name: '指挥琢面', stats: { '稳定性': 20, '辅助瞄准': 15, '空中效率': 40 } },
      { id: '2626922126', name: '黎明琢面', dmg: 1.1 },
      { id: '1727069361', name: '频率火花', stats: { '稳定性': 15, '填装速度': 50 }, reloadDurationMod: 0.8 },
      { id: '4208512216', name: '上升丝线', stats: { '操控性': 40, '空中效率': 30, '填装速度': 40 }, reloadDurationMod: 0.922, handlingDurationMod: 0.922 },
      { id: '3469412970', name: '晶石之吟', stats: { '稳定性': 20, '辅助瞄准': 15, '空中效率': 40 } },
      { id: '537774543', name: '刺激的低语', stats: { '操控性': 100 } }
    ] },
    { id: 'class', name: '职业技能', items: [
      { id: '2711519343', name: '特技闪身', dmg: 1.1 },
      { id: '25156514', name: '强能裂痕', dmg: 1.15 },
      { id: '489583097', name: '集结屏障', stats: { '稳定性': 30, '填装速度': 100 }, reloadDurationMod: 0.9 }
    ] },
    { id: 'exotic', name: '异域护甲', items: [
      { id: '1667892711', name: '亚克兴角战役钻机', types: ['自动步枪', '机枪'], stats: { '空中效率': 30 } },
      { id: '508515818', name: '巴克里斯面具', pveDmg: [1.1, 1.21, 1.33] },
      { id: '3295796664', name: '星云之歌', stats: { '操控性': 100, '空中效率': 30 } },
      { id: '902934539', name: '汇编器战靴', stats: { '空中效率': 30 }, dmg: 1.15 },
      { id: '3927963100', name: '异界之眸', stats: { '空中效率': 15 } },
      { id: '2341747657', name: '命运眷顾', stats: { '稳定性': 25, '操控性': 25 } },
      { id: '2663272111', name: '傻瓜雷达', stats: { '空中效率': 20 } },
      { id: '3241194940', name: '猖獗雄狮', stats: { '稳定性': 30, '射程': 5, '空中效率': 50 } },
      { id: '1694242448', name: '幸运裤', types: ['手炮'], stats: { '操控性': 100, '空中效率': 20 }, readyDurationMod: 0.2, stowDurationMod: 0.2 },
      { id: '3347978672', name: '月之阵营靴', stats: { '稳定性': 30, '射程': 5, '填装速度': 100 }, reloadDurationMod: 0.9 },
      { id: '481860151', name: '机工诡诈臂袖', types: ['手枪'], stats: { '操控性': 100, '空中效率': 50, '填装速度': 100 }, dmg: 1.1, reloadDurationMod: 0.9 },
      { id: '3824622015', name: '亡灵之握', stats: { '空中效率': 30 } },
      { id: '569260333', name: '没有B计划', types: ['霰弹枪'], stats: { '填装速度': 30, '空中效率': 30 }, dmg: 1.1 },
      { id: '1449897496', name: '守誓者', types: ['战斗弓箭'], stats: { '蓄力时间': 10, '空中效率': 40 } },
      { id: '1147638875', name: '毒蛇面貌', stats: { '操控性': 35, '空中效率': 10, '填装速度': 35 } },
      { id: '3241194941', name: '和平守护者', types: ['微型冲锋枪'], stats: { '操控性': 50, '空中效率': 40 }, readyDurationMod: 0.55 },
      { id: '235075862', name: '游隼胫甲', stats: { '空中效率': 20 } },
      { id: '117669763', name: '光辉跳舞机', stats: { '稳定性': 30, '射程': 5, '空中效率': 20 } },
      { id: '4222205045', name: '火焰润雨', types: ['融合步枪', '线性融合步枪'], stats: { '空中效率': 30 } },
      { id: '2805134531', name: '封印阿罕卡拉护手', stats: { '操控性': 100, '空中效率': 50 }, dmg: 1.2 },
      { id: '3268255645', name: '力量学派', stats: { '操控性': 30, '填装速度': 30 }, reloadDurationMod: 0.85, handlingDurationMod: 0.8 },
      { id: '858592012', name: '快速装弹松身裤', stats: { '操控性': [15, 18, 21, 24, 30], '填装速度': [35, 40, 46, 52, 60] }, reloadDurationMod: [0.95, 0.94, 0.93, 0.92, 0.9] },
      { id: '1731450287', name: '据点', types: ['刀剑'], stats: { '防御抗性': 100, '防御持久': 100 } },
      { id: '1155472384', name: '合成感受器', stats: { '操控性': 35, '填装速度': 35 }, handlingDurationMod: 0.8 },
      { id: '593361144', name: '巨龙之影', stats: { '稳定性': [10, 25], '操控性': [25, 35] }, readyDurationMod: [0.95, 0.9], stowDurationMod: [0.95, 0.9] },
      { id: '926349160', name: '晨星圣典', stats: { '空中效率': 50 } },
      { id: '187957397', name: '特里同之罪', stats: { '填装速度': 50 } }
    ] }
  ];
  var FX_ICON = {
    '2899505723': 'e0f1db219961a0ae101c648ba3fa7cba',
    '2586562813': '../armor-mods/icons/6def7c9c80.webp',
    '2467203039': '../armor-mods/icons/e1c888760c.webp',
    '14520248': '../armor-mods/icons/4fc3a01c77.webp',
    '531057500': '7ced3173fb475d8ad0a02390b0823be1',
    'ability_amplified': 'cc6ce294e996af1310981de31b45fcdd',
    'ability_radiant': 'a548069d59fa0bbf671da9e8ce31728e',
    '508515818': 'd2fdd193c4536cbc9cdaa82e24b7125a',
    '1190101211': 'cecb681426570c4cdde540284e6407c4',
    '2722573683': '61feac4f1271ba6cecc29cc50e20ab5a',
    '2722573681': '986e8f2dd0699371d605a331bb63742a',
    '4260353953': '1caf1eccf1072969ab93bd35fde62599',
    '2274196887': '2f3615ddcd86ab7c50653d2d1847c3bf',
    '4194622036': '83c6b789cfbe88a92f1d247ebf4ff62f',
    '83039194': 'd647fd2019707f044ce97b52f802e465',
    '3066103999': '6b1ce964c0d1dc6beba3083353efc3f6',
    '362132290': 'cddc93648f0917dc8bd6663d38d7c379',
    '124726497': '24e6282bf3ee1c2a53717ed085cec441',
    '2626922126': '684547ed1f97efdca37df4f1a5c5e699',
    '1727069361': '4979f2f84c3da353c19815106267beb9',
    '4208512216': '25e7ef19cf989641771175e05bcfb3c2',
    '3469412970': '70b60b70634c6e539a531d47e58e1b9f',
    '537774543': '710c5e3aec26f0e3e468c656a2669e0d',
    '2711519343': '7b7917cbb4697af66a810def2b558328',
    '25156514': '9b08ff451b1b63c88096bc32698c62a0',
    '489583097': '095be27fd5f742a241fe77176e80cfdf',
    '1667892711': 'da340d0b0754087bb15d64a8897f5e3b',
    '3295796664': '3e0c0449da436384126e4cf4d3410086',
    '902934539': 'dcda11796b3ea21561068b723e5bbc93',
    '3927963100': '3e642a717efb7bdb36f0f5dcb4cb9d71',
    '2341747657': '28e26c9a7e6bca0ac431baae14f9fa16',
    '2663272111': '6fd9aecd4c810d6dafd2517ebd50cbe0',
    '3241194940': '7b334c8fca87e908ccea8fbe4c6af68f',
    '1694242448': 'efbc5e963de684734f9761785b51a375',
    '3347978672': 'c6e1c87f613c0eaabd4420dfc93de88a',
    '481860151': 'cbea782469054e260fd336b5222adc23',
    '3824622015': '4c1a349c2723d3aa84598da98c7a8805',
    '569260333': '1008decd8282aaf6c9e20461722e4a92',
    '1449897496': '23bd5476f6002f913fd511bc62d37826',
    '1147638875': '3945ff76d8e7ec70991cb0f6601c6797',
    '3241194941': 'fc5f93fd49cdea67bf72d139c5a2c227',
    '235075862': '7713596356b90eec06db4b7c50523685',
    '117669763': 'd1bc9350b3c6a8333936a1fd3ce8922b',
    '4222205045': '1018b32e9bed692b4766d1a870457eed',
    '2805134531': 'eabdd8dd9c1abcdbcaf4b0cbe8e97248',
    '3268255645': 'b8a55863e8d952535d306476df20cf3c',
    '858592012': 'c1afa2683c4762598af01b9b21a9ff7a',
    '1731450287': 'c10f29eba7f5e4eda1be088c46a4dc14',
    '1155472384': '640d76fb6ab52e290116455379194b07',
    '593361144': '100cd6b35af5fb3f979807d68ad57380',
    '926349160': 'bca803e50002410309460be0966fabe9',
    '187957397': '4f6f7f7ed33e3c274165705bba5aebc5'
  };
  function fxIco(e, cls) {
    var st = FX_ICON[e.id];
    if (!st) { return ''; }
    var src = st.indexOf('/') === -1 ? ICONS + st + '.webp' : st;
    return '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + esc(src) + '" alt="" width="96" height="96">';
  }
  function fxPickStep(v, step) {
    if (!Array.isArray(v)) { return v; }
    return v[Math.max(0, Math.min(step, v.length - 1))];
  }
  function fxSteps(e) {
    var n = 1;
    ['dmg', 'pveDmg', 'reloadDurationMod', 'handlingDurationMod', 'readyDurationMod', 'stowDurationMod', 'adsDurationMod'].forEach(function (k) {
      if (Array.isArray(e[k])) { n = Math.max(n, e[k].length); }
    });
    if (e.stats) {
      Object.keys(e.stats).forEach(function (k) {
        if (Array.isArray(e.stats[k])) { n = Math.max(n, e.stats[k].length); }
      });
    }
    return n;
  }
  function fxStepOf(e) {
    var n = fxSteps(e), s = S.fxStep[e.id] || 0;
    return s < 0 ? 0 : s >= n ? n - 1 : s;
  }
  function fxDmgOf(e, isPvp) {
    var src = isPvp ? e.dmg : (e.dmg != null ? e.dmg : e.pveDmg);
    if (src == null) { return 1; }
    return fxPickStep(src, fxStepOf(e));
  }
  function fxStatVal(e, k) {
    return fxPickStep(e.stats[k], fxStepOf(e));
  }
  function fxMulOf(e, field) {
    var v = e[field];
    return v == null ? 1 : fxPickStep(v, fxStepOf(e));
  }
  function fxHint(e) {
    var h = [], step = fxStepOf(e), on = fxOn(e.id);
    if (e.stats) {
      Object.keys(e.stats).forEach(function (k) {
        var v = e.stats[k];
        if (Array.isArray(v)) {
          if (on) { h.push('+' + fxPickStep(v, step) + ' ' + k); }
          else if (v.length > 5) { h.push('+' + v[0] + '–+' + v[v.length - 1] + ' ' + k); }
          else { h.push(v.map(function (x) { return '+' + x; }).join('/') + ' ' + k); }
        } else { h.push('+' + v + ' ' + k); }
      });
    }
    var dmg = e.dmg != null ? e.dmg : e.pveDmg, tag = e.pveDmg != null ? 'PvE 伤害 ' : '伤害 ';
    if (Array.isArray(dmg)) {
      if (on) { h.push(tag + '+' + parseFloat(((fxPickStep(dmg, step) - 1) * 100).toFixed(2)) + '%'); }
      else { h.push(tag + dmg.map(function (d) { return '+' + parseFloat(((d - 1) * 100).toFixed(2)) + '%'; }).join(' ｜ ')); }
    } else if (dmg) {
      h.push(tag + '+' + parseFloat(((dmg - 1) * 100).toFixed(2)) + '%');
    }
    var pushDurMod = function (label, v) {
      if (v == null) { return; }
      if (Array.isArray(v)) {
        if (on) {
          var cur = fxPickStep(v, step);
          if (cur < 1) { h.push(label + ' ×' + parseFloat(cur.toFixed(3))); }
        } else if (v.some(function (x) { return x < 1; })) {
          var fmt = v.length > 5
            ? parseFloat(v[0].toFixed(3)) + '–' + parseFloat(v[v.length - 1].toFixed(3))
            : v.map(function (x) { return parseFloat(x.toFixed(3)); }).join('/');
          h.push(label + ' ×' + fmt);
        }
      } else if (v < 1) {
        h.push(label + ' ×' + parseFloat(v.toFixed(3)));
      }
    };
    pushDurMod('填装耗时', e.reloadDurationMod);
    pushDurMod('操控耗时', e.handlingDurationMod);
    var sameRS = e.readyDurationMod != null && e.stowDurationMod != null &&
      JSON.stringify(e.readyDurationMod) === JSON.stringify(e.stowDurationMod);
    if (sameRS) {
      pushDurMod('举枪/收枪耗时', e.readyDurationMod);
    } else {
      pushDurMod('举枪耗时', e.readyDurationMod);
      pushDurMod('收枪耗时', e.stowDurationMod);
    }
    pushDurMod('开镜耗时', e.adsDurationMod);
    return h.join(' · ');
  }
  function fxApplies(i, e) {
    if (e.el && elName(WR[i]) !== e.el) { return false; }
    if (e.types && e.types.indexOf(typeName(WR[i])) === -1) { return false; }
    if (e.sword && typeName(WR[i]) !== '刀剑') { return false; }
    return true;
  }
  function fxAll() {
    var out = [];
    FX_GROUPS.forEach(function (g) {
      g.items.forEach(function (e) { if (fxOn(e.id)) { out.push(e); } });
    });
    return out;
  }

  function fxOn(id) { return S.fx.indexOf(id) !== -1; }
  function hasStepArray(s, forBadge) {
    if (!s) { return false; }
    for (var k in s) {
      if (!Object.prototype.hasOwnProperty.call(s, k)) { continue; }
      if (k === 'projectileVelocityWeaponTypes' || k === 'dmgByAmmo' || k === 'pvpDmgByAmmo') { continue; }
      if (k === 'dmg' && Array.isArray(s.pvpDmg)) { continue; }
      if (Array.isArray(s[k]) && (!forBadge || !isAmmoTriple(s[k]))) { return true; }
    }
    return false;
  }
  var COND_FIXED_TRAIT_TYPES = {
    '特性': 1, '强化特征': 1, '原始特性': 1, '强化原始特性': 1, '固有': 1
  };
  function isConditionalFixedPlug(p, spec) {
    if (!P || !P.p[p] || !spec) { return false; }
    var pt = P.pt[P.p[p][P_TYPE]];
    if (COND_FIXED_TRAIT_TYPES[pt]) { return true; }
    return !!(pt === '电池' && spec.dmg > 1 && !hasStepArray(spec, false));
  }
  function initialPerkStep(p, ammo, isCat, isFixed, preSpec) {
    if (!P || !P.p[p]) { return 0; }
    var h = P.p[p][P_HASH];
    if (AUTO_PERKS[h]) { return 0; }
    if (isCat) { return 0; }
    var s = preSpec !== undefined ? preSpec : resolveAmmoSpec(perkSpec(p), ammo);
    if (ELEMENTAL_CAPACITOR_HASHES[h]) { return -1; }
    if (!s) { return 0; }
    if (s.overflow) { return 0; }
    if (s.baseMagazineRamp || hasStepArray(s, false)) { return -1; }
    if (isFixed && isConditionalFixedPlug(p, s)) { return -1; }
    return 0;
  }
  function perkStepOf(p, ammo, isCat, isFixed, preSpec) {
    if (!P || !P.p[p]) { return 0; }
    var h = String(P.p[p][P_HASH]);
    return Object.prototype.hasOwnProperty.call(S.perkStep, h) ? S.perkStep[h] : initialPerkStep(p, ammo, isCat, isFixed, preSpec);
  }
  function pickStep(v, step, ammo) {
    if (v == null) { return null; }
    if (!Array.isArray(v)) { return v; }
    if (isAmmoTriple(v)) { return v[ammo === 'Heavy' ? 2 : ammo === '特殊' || ammo === 'Special' ? 1 : 0]; }
    return v[Math.max(0, Math.min(step < 0 ? 0 : step, v.length - 1))];
  }
  function perkSteps(s, p, ammo, baseMag) {
    var h = P && p != null && P.p[p] ? P.p[p][P_HASH] : 0;
    if (ELEMENTAL_CAPACITOR_HASHES[h]) { return ELEMENTAL_CAPACITOR_ELEMENTS.length; }
    var chrono = PVP_CHRONO_PERKS[h];
    if (chrono) {
      if (chrono.kind === 'precisionInstrument') { return 6; }
      if (chrono.kind === 'magnificentHowl') { return 10; }
      if (chrono.kind === 'recombination') { return chrono.enhanced ? 8 : 10; }
      if (chrono.kind === 'onslaught') { return 3; }
      return 1;
    }
    if (!s) { return 1; }
    if (s.overflow) {
      var ov = calculateOverflowSteps(s.overflow, baseMag, ammo);
      return ov ? ov.steps.length : 1;
    }
    if (s.baseMagazineRamp) {
      return getBaseMagazineRampStepCount(s.baseMagazineRamp, baseMag) || 1;
    }
    var n = 1, k, v;
    for (k in s) {
      if (!Object.prototype.hasOwnProperty.call(s, k)) { continue; }
      if (k === 'projectileVelocityWeaponTypes' || k === 'dmgByAmmo' || k === 'pvpDmgByAmmo') { continue; }
      if (k === 'dmg' && Array.isArray(s.pvpDmg)) { continue; }
      v = s[k];
      if (Array.isArray(v) && !isAmmoTriple(v)) { n = Math.max(n, v.length); }
    }
    return n;
  }
  function hasPerkBadge(p, ammo, baseMag, isFixed) {
    if (!P || p == null || !P.p[p]) { return false; }
    var h = P.p[p][P_HASH];
    if (AUTO_PERKS[h]) { return false; }
    if (ELEMENTAL_CAPACITOR_HASHES[h]) { return true; }
    var s = resolveAmmoSpec(perkSpec(p), ammo);
    if (!s) { return false; }
    if (s.overflow || s.baseMagazineRamp) { return perkSteps(s, p, ammo, baseMag) >= 1; }
    if (hasStepArray(s, false)) { return true; }
    return !!(isFixed && isConditionalFixedPlug(p, s));
  }



  /* 后坐方向扇形：DIM 经典公式（竖向 0.8、最大张角 180°），纯半圆柔化扇形。 */
  function recoilSvg(v) {
    var dir = Math.sin((v + 5) * (Math.PI / 10)) * (100 - v);
    var t = dir * 0.8 * (Math.PI / 180);
    var sp = (100 - v) / 100 * 90 * (Math.PI / 180);
    var shape;
    if (v >= 95) {
      shape = '<line x1="1" y1="1" x2="' + (1 + Math.sin(t)).toFixed(3) +
        '" y2="' + (1 - Math.cos(t)).toFixed(3) + '" stroke="var(--bone)" stroke-width=".11" stroke-linecap="round"/>';
    } else {
      var x1 = (1 + Math.sin(t - sp)).toFixed(3), y1 = (1 - Math.cos(t - sp)).toFixed(3);
      var x2 = (1 + Math.sin(t + sp)).toFixed(3), y2 = (1 - Math.cos(t + sp)).toFixed(3);
      shape = '<path d="M1,1 L' + x1 + ',' + y1 + ' A1,1 0 0,1 ' + x2 + ',' + y2 + ' Z" fill="var(--bone)" fill-opacity=".84"/>';
    }
    return '<svg viewBox="0 0 2 1" aria-hidden="true"><path d="M0,1 A1,1 0 0,1 2,1 Z" fill="rgba(255,255,255,.08)"/>' + shape + '</svg>';
  }

  var WR = D.w, AR = D.a, SR = D.t || [];
  function rowsOf(scope) { return scope === 'armor' ? AR : scope === 'sets' ? SR : WR; }
  function isRep(scope, i) {
    return scope === 'sets' ? true : (scope === 'armor' ? AR[i][A_REP] : WR[i][W_REP]) === i;
  }
  function repsOf(scope) {
    var rows = rowsOf(scope), out = [];
    for (var i = 0; i < rows.length; i++) { if (isRep(scope, i)) { out.push(i); } }
    return out;
  }
  var REPS = { wpn: repsOf('wpn'), armor: repsOf('armor'), sets: repsOf('sets') };
  var GRP_FLAG = {};
  WR.forEach(function (r) { GRP_FLAG[r[W_REP]] = (GRP_FLAG[r[W_REP]] || 0) | r[W_FLAG]; });
  var BY_HASH = { wpn: Object.create(null), armor: Object.create(null), sets: Object.create(null) };
  (function () {
    for (var i = 0; i < WR.length; i++) { BY_HASH.wpn[WR[i][W_H]] = i; }
    for (var j = 0; j < AR.length; j++) { BY_HASH.armor[AR[j][A_H]] = j; }
    for (var k = 0; k < SR.length; k++) { BY_HASH.sets[SR[k][T_H]] = k; }
  }());
  var WPN_SAME_SSN = Object.create(null);
  (function () {
    var byKey = Object.create(null);
    REPS.wpn.forEach(function (i) {
      var r = WR[i], k = r[W_NAME] + '\0' + r[W_SSN];
      (byKey[k] || (byKey[k] = [])).push(r[W_H]);
    });
    Object.keys(byKey).forEach(function (k) {
      if (byKey[k].length > 1) {
        byKey[k].forEach(function (h) { WPN_SAME_SSN[h] = 1; });
      }
    });
  }());
  function variantTag(scope, r) {
    var m = V.vtag && V.vtag[scope === 'armor' ? 'a' : 'w'];
    return (m && m[r[0]]) || '';
  }

  function typeName(r) { return V.ty[r[W_SUB]][0]; }
  function frameOf(r) { return V.fr[r[W_FR]]; }
  function srcsOf(r, at) {
    var v = r[at];
    if (Array.isArray(v)) { return v.map(function (k) { return V.src[k]; }).filter(Boolean); }
    return v >= 0 && V.src[v] ? [V.src[v]] : [];
  }
  function srcOf(r, at) { return srcsOf(r, at).join(' · '); }
  function elName(r) { return V.el[r[W_EL]][0]; }
  function rarity(r) { return V.rar[r[W_TIER]] || ''; }
  function isExotic(r) { return r[W_TIER] === 6; }
  function enOf(scope, i) {
    if (scope === 'sets') { return SR[i][T_EN] || ''; }
    if (!P) { return ''; }
    return (scope === 'armor' ? P.aen : P.en)[i] || '';
  }

  var CRAFT_SVG = '<span class="craft" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M0 0H7V1.4L5.8 2.4V4.5L4.2 6.8H0ZM16 0H9V1.4L10.2 2.4V4.5L11.8 6.8H16ZM0 16H7V14.6L5.8 13.6V11.5L4.2 9.2H0ZM16 16H9V14.6L10.2 13.6V11.5L11.8 9.2H16Z"/></svg></span>';
  function gun(r, size, eager) {
    var layers = imgTag(r[W_ICON], '', '', eager, 'wpn');
    if (r[W_WM] >= 0) { layers += imgTag(V.wm[r[W_WM]], 'wm', '', eager, 'boot'); }
    if (r[W_FLAG] & F_TIER) { layers += imgTag(V.o.tier, 'tier', '', eager, 'boot'); }
    if (r[W_FLAG] & F_CRAFT) { layers += CRAFT_SVG; }
    return '<span class="gun' + (r[W_FLAG] & F_MW ? ' mw' : '') + (size ? ' ' + size : '') + '">' + layers + '</span>';
  }
  function armorGun(r, size, eager) {
    var layers = imgTag(r[A_ICON], '', '', eager, 'armor');
    if (r[A_WM] >= 0) { layers += imgTag(V.wm[r[A_WM]], 'wm', '', eager, 'boot'); }
    return '<span class="gun' + (size ? ' ' + size : '') + '">' + layers + '</span>';
  }

  function poolRow(i) { return P.w[i]; }
  function cellsOf(col) { return P.L[col[2]]; }
  function shownPlug(cell) { return cell[1] >= 0 ? cell[1] : cell[0]; }
  function plugName(p) { return P.p[p][P_NAME]; }
  function intrinsicCol(i) {
    if (!P) { return null; }
    var cols = poolRow(i)[2];
    for (var c = 0; c < cols.length; c++) { if (cols[c][1] === R_INTRINSIC) { return cols[c]; } }
    return null;
  }
  function marksOf(i) {
    var out = {}, m = poolRow(i)[3];
    for (var k = 0; k < m.length; k++) { out[m[k][0]] = m[k][1]; }
    return out;
  }
  function optsOf(i) { var k = poolRow(i)[6]; return k >= 0 ? P.M[k] : []; }
  function modsOf(i) { var k = poolRow(i)[7]; return k >= 0 ? P.D[k] : []; }
  function isEnhancedMod(p) {
    return !!(P && P.p[p] && P.pt && String(P.pt[P.p[p][P_TYPE]] || '').indexOf('强化') === 0);
  }
  function visibleModsOf(i, roll) {
    var all = modsOf(i);
    if (!all.length || !poolRow(i)[4]) { return all; }
    var enhByName = Object.create(null);
    all.forEach(function (p) {
      if (isEnhancedMod(p)) { enhByName[plugName(p)] = p; }
    });
    var allowEnh = !roll || (roll.t || 5) >= 4;
    var out = [], seen = Object.create(null);
    all.forEach(function (p) {
      var nm = plugName(p), enh = isEnhancedMod(p);
      if (!allowEnh) {
        if (!enh && !seen[nm]) { seen[nm] = 1; out.push(p); }
        return;
      }
      var pick = enhByName[nm] != null ? enhByName[nm] : p;
      if (!seen[nm]) { seen[nm] = 1; out.push(pick); }
    });
    return out;
  }
  function syncModForTier(i, roll) {
    if (!roll || roll.mod < 0 || !poolRow(i)[4]) { return; }
    var list = visibleModsOf(i, roll);
    if (has(list, roll.mod)) { return; }
    var nm = P && P.p[roll.mod] ? plugName(roll.mod) : '';
    var match = nm ? list.filter(function (p) { return plugName(p) === nm; })[0] : null;
    roll.mod = match != null ? match : -1;
  }

  var NEED = 2, MORE = 1;
  function wants(scope, node, out) {
    out = out || { pool: 0, text: 0 };
    function atLeast(name, level) { out[name] = Math.max(out[name], level); }
    if (!node) { return out; }
    if (node.op === 'not') { return wants(scope, node.x, out); }
    if (node.xs) {
      for (var i = 0; i < node.xs.length; i++) { wants(scope, node.xs[i], out); }
      return out;
    }
    if (node.op === 'w') {
      if (!bareIs(scope, node.v, node.tok.q)) {
        if (scope !== 'sets') { atLeast('pool', MORE); }
        atLeast('text', MORE);
      }
    } else if (node.k === 'name') {
      if (scope !== 'sets') { atLeast('pool', MORE); }
    } else if (scope === 'armor') {
      if (node.k === 'perk') { atLeast('text', MORE); }
    } else if (scope === 'wpn') {
      if (has(POOL_KEYS, node.k)) { atLeast('pool', NEED); }
      if (node.k === 'perk') { atLeast('text', MORE); }
      if (node.k === 'perktext') { atLeast('pool', NEED); atLeast('text', NEED); }
    }
    return out;
  }

  function aegisScore(s) {
    var idx = 'FEDCBA S'.replace(/\s/g, '').indexOf(s);
    return idx;
  }
  function lgpigScore(s) {
    if (s === '独一档') { return 100; }
    var m = /^T(\d+(?:\.\d+)?)$/i.exec(s);
    return m ? 10 - parseFloat(m[1]) : -1;
  }
  function matchAegis(g, v) {
    var raw = g && g[0] ? String(g[0]).trim().toUpperCase() : '';
    if (!raw) { return false; }
    var q = String(v).trim().toLowerCase();
    if (q === 'any' || q === '*') { return true; }
    var m = /^(>=|<=|>|<|=)?([sabcdef])$/.exec(q);
    if (!m) { return false; }
    var got = aegisScore(raw), want = aegisScore(m[2].toUpperCase());
    return got >= 0 && want >= 0 && cmpScore(m[1] || '=', got, want);
  }
  function parseLgTokens(raw) {
    var out = [], parts = String(raw || '').trim().split(/\s+/);
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i].replace(/[（(][^）)]*[）)]/g, '').trim();
      if (!seg) { continue; }
      var m = /^(输出|高难|清怪)?(T\d+(?:\.\d+)?|独一档|工具枪|PVP|特殊(?:用途)?)$/i.exec(seg);
      if (m) {
        out.push({ sc: m[1] || '', tier: /^t/i.test(m[2]) ? m[2].toUpperCase() : m[2].toUpperCase() === 'PVP' ? 'PVP' : m[2] });
      }
    }
    return out;
  }
  function matchLgWpn(g, v) {
    var raw = g && g[1] ? String(g[1]).trim() : '';
    if (!raw) { return false; }
    var q = fold(v);
    if (q === 'any' || q === '*') { return true; }
    var toks = parseLgTokens(raw);
    if (!toks.length) { return false; }
    var m = /^(?:(输出|高难|清怪):?)?(>=|<=|>|<|=)?(t\d+(?:\.\d+)?|独一档|工具枪|pvp|特殊(?:用途)?)?$/.exec(q);
    if ((!m || (!m[1] && !m[3])) && window.starsidePy && /[a-z]/.test(q)) {
      var pm = /^(?:([a-z]+):?)?(>=|<=|>|<|=)?(t\d+(?:\.\d+)?|pvp|[a-z]+)?$/.exec(q);
      if (pm) {
        var scenes = ['输出', '高难', '清怪'], specials = ['独一档', '工具枪', '特殊用途', '特殊'];
        var pSc = pm[1] ? scenes.filter(function (s) { return pyMatch(s, pm[1]); }) : [''];
        var pTgt = !pm[3] ? ['']
          : (/^(?:t\d+(?:\.\d+)?|pvp)$/.test(pm[3]) ? [pm[3]] : specials.filter(function (s) { return pyMatch(s, pm[3]); }));
        if (pm[1] && !pm[2] && !pm[3]) {
          var asSpec = specials.filter(function (s) { return pyMatch(s, pm[1]); });
          for (var si = 0; si < asSpec.length; si++) {
            if (matchLgWpn(g, asSpec[si])) { return true; }
          }
        }
        for (var a = 0; a < pSc.length; a++) {
          for (var b = 0; b < pTgt.length; b++) {
            if (!pSc[a] && !pTgt[b]) { continue; }
            if (matchLgWpn(g, (pSc[a] ? pSc[a] + (pm[2] || pTgt[b] ? ':' : '') : '') + (pm[2] || '') + pTgt[b])) { return true; }
          }
        }
      }
      return false;
    }
    if (!m || (!m[1] && !m[3])) { return false; }
    var sc = m[1] || '', op = m[2] || '', tgt = m[3] || '';
    if (!tgt) {
      return !op && toks.some(function (t) { return t.sc === sc; });
    }
    var tgtNorm = /^t/i.test(tgt) ? tgt.toUpperCase() : tgt === 'pvp' ? 'PVP' : tgt;
    var wantScore = lgpigScore(tgtNorm);
    return toks.some(function (t) {
      if (sc && t.sc !== sc) { return false; }
      if (op) {
        var gs = lgpigScore(t.tier);
        return gs >= 0 && wantScore >= 0 && cmpScore(op, gs, wantScore);
      }
      return t.tier === tgtNorm;
    });
  }
  function matchLgArmor(role, v) {
    if (!role) { return false; }
    var q = fold(v);
    if (q === 'any' || q === '*') { return true; }
    return fold(role).indexOf(q) !== -1 || anyPyMatch(String(role).split(/\s+/), v);
  }

  var rawPins = recall('wpn.pins');
  var pins = Array.isArray(rawPins)
    ? rawPins.filter(function (x) { return typeof x === 'string' && /^[wat]:.+/.test(x); })
    : [];
  function isTable(scope) {
    var t = Object.create(null);
    if (scope === 'sets') {
      SR.forEach(function (row) {
        [row[T_SRC], row[T_KIND]].forEach(function (v) {
          if (v) { t[v] = function (i) { return SR[i][T_SRC] === v || SR[i][T_KIND] === v; }; }
        });
      });
      t['已钉选'] = function (i) { return has(pins, 't:' + SR[i][T_H]); };
      return t;
    }
    if (scope === 'armor') {
      V.cls.forEach(function (c, k) { t[c] = function (i) { return AR[i][A_CLS] === k; }; });
      V.part.forEach(function (p, k) { t[p] = function (i) { return AR[i][A_PART] === k; }; });
      t['异域'] = function () { return true; };
      t['已钉选'] = function (i) { return has(pins, 'a:' + AR[i][A_H]); };
      return t;
    }
    Object.keys(V.ty).forEach(function (sub) {
      var n = V.ty[sub][0], s = +sub;
      t[n] = function (i) { return WR[i][W_SUB] === s; };
    });
    V.qt.forEach(function (entry) {
      t[entry[0]] = function (i) { return WR[i][W_SUB] === entry[2] && typeFacet(WR[i]) === entry; };
    });
    Object.keys(V.el).forEach(function (e) {
      var n = V.el[e][0], k = +e;
      t[n] = function (i) { return WR[i][W_EL] === k; };
    });
    V.slot.forEach(function (n, k) {
      var prev = t[n];
      t[n] = function (i) { return WR[i][W_SLOT] === k || (prev ? prev(i) : false); };
    });
    Object.keys(V.am).forEach(function (a) {
      var n = V.am[a][0], k = +a, prev = t[n];
      t[n] = function (i) { return WR[i][W_AMMO] === k || (prev ? prev(i) : false); };
    });
    Object.keys(V.rar).forEach(function (r) {
      var k = +r;
      t[V.rar[r]] = function (i) { return WR[i][W_TIER] === k; };
    });
    Object.keys(V.br).forEach(function (b) {
      var k = +b;
      t[V.br[b][0]] = function (i) { return WR[i][W_BR] === k; };
    });
    var flags = { '可锻造': F_CRAFT, '可强化': F_ENH, '可升阶': F_TIER, '专家': F_ADEPT, '全息': F_HOLO, '复刻': F_REISSUE };
    var gf = typeof GRP_FLAG !== 'undefined' ? GRP_FLAG : null;
    Object.keys(flags).forEach(function (n) {
      var f = flags[n];
      t[n] = (gf && (f === F_ADEPT || f === F_HOLO))
        ? function (i) { return ((gf[WR[i][W_REP]] || WR[i][W_FLAG]) & f) !== 0; }
        : function (i) { return (WR[i][W_FLAG] & f) !== 0; };
    });
    t['已钉选'] = function (i) { return has(pins, 'w:' + WR[i][W_H]); };
    return t;
  }
  var IS = { wpn: isTable('wpn'), armor: isTable('armor'), sets: isTable('sets') };
  var FLAG_EN = { craftable: '可锻造', enhanceable: '可强化', tiered: '可升阶', adept: '专家', holofoil: '全息', reissue: '复刻' };
  function enTable(scope) {
    var t = Object.create(null);
    var from = scope === 'wpn' ? [V.isen.wpn, FLAG_EN] : scope === 'armor' ? [V.isen.armor] : [];
    from.concat([{ pinned: '已钉选' }]).forEach(function (src) {
      Object.keys(src).forEach(function (k) { t[k] = src[k]; });
    });
    return t;
  }
  var ISEN = { wpn: enTable('wpn'), armor: enTable('armor'), sets: enTable('sets') };
  function enFold(s) { return String(s).toLowerCase().replace(/[\s-]+/g, ''); }
  var IS_ALIAS = Object.assign(Object.create(null), {
    armor: Object.assign(Object.create(null), { '胸部护甲': '胸甲', '腿部护甲': '腿甲' })
  });
  function isKey(scope, v) {
    if (IS[scope][v]) { return v; }
    var alias = IS_ALIAS[scope] && IS_ALIAS[scope][v];
    if (alias && IS[scope][alias]) { return alias; }
    return ISEN[scope][enFold(v)] || '';
  }
  function isIn(scope, v, i) {
    var k = isKey(scope, v);
    if (k) { return IS[scope][k](i); }
    if (!window.starsidePy || !v) { return false; }
    var hasAscii = /[a-z]/i.test(v);
    var keys = Object.keys(IS[scope]);
    for (var j = 0; j < keys.length; j++) {
      if ((aliasMatch(keys[j], v) || (hasAscii && pyMatch(keys[j], v))) && IS[scope][keys[j]](i)) { return true; }
    }
    return false;
  }
  function bareIs(scope, v, quoted) { return quoted ? null : IS[scope][isKey(scope, v)] || null; }
  function isMatches(scope, v) {
    var f = fold(v), ef = enFold(v), got = [];
    Object.keys(IS[scope]).forEach(function (k) {
      if (fold(k).indexOf(f) !== -1 || aliasMatch(k, v) || pyMatch(k, v)) { got.push(k); }
    });
    if (ef) {
      Object.keys(ISEN[scope]).forEach(function (e) {
        if (e.indexOf(ef) !== -1 && got.indexOf(ISEN[scope][e]) === -1) { got.push(ISEN[scope][e]); }
      });
    }
    return got;
  }

  var hayCache = {};
  var pyCache = Object.create(null), pyCacheKeys = 0;
  function enNamesOf(text) {
    if (!window.starsidePy || !text) { return []; }
    if (typeof window.starsidePy.ensOf === 'function') { return window.starsidePy.ensOf(text); }
    var one = typeof window.starsidePy.enOf === 'function' ? window.starsidePy.enOf(text) : '';
    return one ? [one] : [];
  }
  function pyMatch(text, q) {
    if (!window.starsidePy || !text || !q) { return false; }
    var fq = fold(q);
    if (!fq || !/[a-z]/.test(fq)) { return false; }
    var bucket = pyCache[fq];
    if (!bucket) {
      if (pyCacheKeys >= 64) { pyCache = Object.create(null); pyCacheKeys = 0; }
      bucket = pyCache[fq] = Object.create(null);
      pyCacheKeys++;
    }
    var hit = bucket[text];
    if (hit !== undefined) { return hit; }
    var ens = enNamesOf(text);
    for (var ei = 0; ei < ens.length; ei++) {
      if (fold(ens[ei]).indexOf(fq) !== -1) { return (bucket[text] = true); }
    }
    if (FRAME_EN[text] && fold(FRAME_EN[text]).indexOf(fq) !== -1) {
      return (bucket[text] = true);
    }
    return (bucket[text] = window.starsidePy.match(text, fq));
  }
  function enExactMatch(text, f) {
    if (!text || !f) { return false; }
    if (FRAME_EN[text] && fold(FRAME_EN[text]) === f) { return true; }
    var ens = enNamesOf(text);
    for (var ei = 0; ei < ens.length; ei++) {
      if (fold(ens[ei]) === f) { return true; }
    }
    return false;
  }
  function aliasHit(foldedHay, q) {
    if (!window.starsidePy || typeof window.starsidePy.expand !== 'function' || !q) { return false; }
    var alts = window.starsidePy.expand(q);
    for (var k = 0; k < alts.length; k++) {
      if (foldedHay.indexOf(fold(alts[k])) !== -1) { return true; }
    }
    return false;
  }
  function aliasMatch(text, q) {
    return !!(text && aliasHit(fold(text), q));
  }
  function anyPyMatch(list, q) {
    if (!window.starsidePy || !q || !/[a-z]/i.test(q)) { return false; }
    for (var k = 0; k < list.length; k++) {
      if (pyMatch(list[k], q)) { return true; }
    }
    return false;
  }
  function itemName(scope, i) {
    if (scope === 'sets') return SR[i][T_NAME];
    if (scope === 'armor') return AR[i][A_NAME];
    return WR[i][W_NAME];
  }
  function pyName(scope, i, v) {
    return pyMatch(itemName(scope, i), v);
  }
  function pyItem(scope, i, v) {
    if (!window.starsidePy || !v || !/[a-z]/i.test(v)) { return false; }
    if (pyName(scope, i, v)) { return true; }
    if (scope === 'sets') {
      var t = SR[i];
      if (pyMatch(t[T_SRC], v) || pyMatch(t[T_KIND], v)) { return true; }
      return anyPyMatch(t[T_FX].map(function (f) { return f[0]; }), v);
    }
    if (scope === 'armor') {
      var a = AR[i];
      if (pyMatch(V.cls[a[A_CLS]], v) || pyMatch(V.part[a[A_PART]], v)) { return true; }
      if (anyPyMatch(String(a[A_PERKS] || '').split('、'), v)) { return true; }
      if (a[A_ROLE] && anyPyMatch(String(a[A_ROLE]).split(/\s+/), v)) { return true; }
      return anyPyMatch(srcsOf(a, A_SRC), v);
    }
    var r = WR[i];
    if (pyMatch(typeName(r), v) || pyMatch(frameOf(r)[0], v)) { return true; }
    if (anyPyMatch(srcsOf(r, W_SRC), v)) { return true; }
    return P ? anyPyMatch(cached('pl' + i, function () { return perkNames(i); }), v) : false;
  }
  function hay(scope, i) {
    var key = scope + i;
    if (hayCache[key] != null) { return hayCache[key]; }
    var parts;
    if (scope === 'sets') {
      var t = SR[i];
      parts = [t[T_NAME], t[T_EN], t[T_SRC], t[T_KIND], t[T_SSN], t[T_TAG]].concat(
        t[T_FX].map(function (f) { return f[0]; }));
      if (T && T.st[i]) { T.st[i].forEach(function (f) { parts.push(f[4]); }); }
    } else if (scope === 'armor') {
      var a = AR[i];
      parts = [a[A_NAME], V.cls[a[A_CLS]], V.part[a[A_PART]], a[A_PERKS], a[A_ROLE], srcOf(a, A_SRC), enOf('armor', i)];
      if (T && T.fa[i] >= 0) { parts.push(T.FL[T.fa[i]]); }
    } else {
      var r = WR[i];
      parts = [r[W_NAME], typeName(r), frameOf(r)[0], srcOf(r, W_SRC), enOf('wpn', i)];
      if (P) { parts.push(perkNames(i).join(' ')); }
      if (T && T.fw[i] >= 0) { parts.push(T.FL[T.fw[i]]); }
    }
    return (hayCache[key] = fold(parts.join(' ')));
  }
  function cached(key, make) {
    return hayCache[key] != null ? hayCache[key] : (hayCache[key] = make());
  }
  function perkNames(i, role, nth) {
    var out = [], cols = poolRow(i)[2], seen = 0;
    for (var c = 0; c < cols.length; c++) {
      if (role != null && cols[c][1] !== role) { continue; }
      if (role === R_TRAIT) { seen++; if (nth && seen !== nth) { continue; } }
      var cells = cellsOf(cols[c]);
      for (var k = 0; k < cells.length; k++) { out.push(plugName(shownPlug(cells[k]))); }
    }
    return out;
  }
  function colPerkNames(i, nth) {
    var cols = poolRow(i)[2], col = cols[nth - 1];
    if (!col) { return []; }
    var out = [], cells = cellsOf(col);
    for (var k = 0; k < cells.length; k++) { out.push(plugName(shownPlug(cells[k]))); }
    return out;
  }
  function plainHtml(s) { return s ? String(s).replace(/<[^>]+>/g, ' ') : ''; }
  function foldedTexts(i) {
    return cached('pt' + i, function () {
      var out = [], cols = poolRow(i)[2];
      for (var c = 0; c < cols.length; c++) {
        var cells = cellsOf(cols[c]);
        for (var k = 0; k < cells.length; k++) {
          var p = shownPlug(cells[k]);
          out.push(T.pd[p] || '');
          if (T.ps && T.ps[p] >= 0 && T.H && T.H[T.ps[p]]) { out.push(plainHtml(T.H[T.ps[p]])); }
        }
      }
      return fold(out.join(' '));
    });
  }
  var statCache = {};
  function defaultStat(i, sIdx) {
    var key = i + ':' + sIdx;
    if (statCache[key] == null) {
      var res = compute(i, defaultRoll(i, true));
      statCache[key] = res.byStat[sIdx] == null ? -1 : res.byStat[sIdx].value;
    }
    return statCache[key];
  }

  function test(scope, node, i) {
    switch (node.op) {
      case 'and': for (var a = 0; a < node.xs.length; a++) { if (!test(scope, node.xs[a], i)) { return false; } } return true;
      case 'or': for (var o = 0; o < node.xs.length; o++) { if (test(scope, node.xs[o], i)) { return true; } } return false;
      case 'not': return !test(scope, node.x, i);
      case 'w': {
        var hit = bareIs(scope, node.v, node.tok.q);
        if (hit) { return hit(i); }
        var h = hay(scope, i);
        if (h.indexOf(fold(node.v)) !== -1) { return true; }
        if (node.tok.q) { return false; }
        return aliasHit(h, node.v) || pyItem(scope, i, node.v);
      }
      default: return kw(scope, node.k, node.v, i, node.q);
    }
  }
  var SET_KW = {
    is: function (_t, v, i) { return isIn('sets', v, i); },
    name: function (t, v, i, f) { return fold(t[T_NAME] + ' ' + t[T_EN]).indexOf(f) !== -1 || pyName('sets', i, v); },
    perk: function (t, v, _i, f) {
      var sfx = t[T_FX].map(function (x) { return x[0]; });
      return fold(sfx.join(' ')).indexOf(f) !== -1 || anyPyMatch(sfx, v);
    },
    season: function (t, _v, _i, f) { return fold(t[T_SSN]).indexOf(f) !== -1; },
    source: function (t, v, _i, _f, q) {
      return q
        ? stripQueryDelimiters(setSrc(t)) === stripQueryDelimiters(v)
        : (stripQueryDelimiters(t[T_SRC] + ' ' + t[T_KIND]).indexOf(stripQueryDelimiters(v)) !== -1
          || aliasMatch(t[T_SRC] + ' ' + t[T_KIND], v)
          || pyMatch(t[T_SRC], v) || pyMatch(t[T_KIND], v));
    }
  };
  function kw(scope, k, v, i, q) {
    var f = fold(v), r;
    if (scope === 'sets') {
      var fn = SET_KW[k];
      return fn ? fn(SR[i], v, i, f, q) : false;
    }
    if (scope === 'armor') {
      r = AR[i];
      switch (k) {
        case 'is': return isIn('armor', v, i);
        case 'name': return fold(r[A_NAME] + enOf('armor', i)).indexOf(f) !== -1 || pyName('armor', i, v);
        case 'perk': {
          if (fold(r[A_PERKS]).indexOf(f) !== -1 || anyPyMatch(String(r[A_PERKS] || '').split('、'), v)) { return true; }
          if (!T) { return false; }
          var repA = r[A_REP];
          if (T.axs && T.axs[repA]) {
            var ax = T.axs[repA];
            if (fold(ax[0].map(function (c) { return c[0]; }).join(' ') + ' ' + plainHtml(ax[1])).indexOf(f) !== -1) { return true; }
          }
          if (T.ap && T.ap[repA]) {
            if (fold(T.ap[repA].map(function (x) { return x[0] + ' ' + x[2]; }).join(' ')).indexOf(f) !== -1) { return true; }
          }
          return false;
        }
        case 'season': return cmp(v, r[A_SSN]);
        case 'source': return srcsOf(r, A_SRC).some(function (s) { return matchesName(q, stripQueryDelimiters(s), stripQueryDelimiters(v)) || (q ? enExactMatch(s, stripQueryDelimiters(v)) : (aliasMatch(s, v) || pyMatch(s, v))); });
        case 'lgpig': return matchLgArmor(r[A_ROLE], v);
      }
      return false;
    }
    r = WR[i];
    switch (k) {
      case 'is': return isIn('wpn', v, i);
      case 'name': return fold(r[W_NAME] + ' ' + enOf('wpn', i)).indexOf(f) !== -1 || pyName('wpn', i, v);
      case 'aegis': return matchAegis(r[W_GRADE], v);
      case 'lgpig': return matchLgWpn(r[W_GRADE], v);
      case 'frame': return matchesName(q, fold(frameOf(r)[0]), f) || (q ? enExactMatch(frameOf(r)[0], f) : pyMatch(frameOf(r)[0], v));
      case 'season': return cmp(v, r[W_SSN]);
      case 'source': return srcsOf(r, W_SRC).some(function (s) { return matchesName(q, stripQueryDelimiters(s), stripQueryDelimiters(v)) || (q ? enExactMatch(s, stripQueryDelimiters(v)) : (aliasMatch(s, v) || pyMatch(s, v))); });
      case 'breaker': return r[W_BR] > 0 && (fold(V.br[r[W_BR]][0]).indexOf(f) !== -1 || pyMatch(V.br[r[W_BR]][0], v));
    }
    if (!P) { return false; }
    switch (k) {
      case 'perktext': return T ? foldedTexts(i).indexOf(f) !== -1 : false;
      case 'perk':
        if (cached('pn' + i, function () { return fold(perkNames(i).join(' ')); }).indexOf(f) !== -1) { return true; }
        if (anyPyMatch(cached('pl' + i, function () { return perkNames(i); }), v)) { return true; }
        return T ? foldedTexts(i).indexOf(f) !== -1 : false;
      case 'perk1': {
        var p1 = perkNames(i, R_TRAIT, 1);
        return fold(p1.join(' ')).indexOf(f) !== -1 || anyPyMatch(p1, v);
      }
      case 'perk2': {
        var p2 = perkNames(i, R_TRAIT, 2);
        return fold(p2.join(' ')).indexOf(f) !== -1 || anyPyMatch(p2, v);
      }
      case 'col1': case 'col2': case 'col3': case 'col4': case 'col5': {
        var cp = colPerkNames(i, +k.slice(3));
        return fold(cp.join(' ')).indexOf(f) !== -1 || anyPyMatch(cp, v);
      }
      case 'perkname': return cached('pa' + i, function () { return perkNames(i).map(fold); }).indexOf(f) !== -1;
      case 'origintrait': {
        var op = perkNames(i, R_ORIGIN);
        return fold(op.join(' ')).indexOf(f) !== -1 || anyPyMatch(op, v);
      }
      case 'stat': {
        var m = /^([^:]+):(.+)$/.exec(v);
        if (!m) { return false; }
        var s = statIndex(m[1]);
        if (s < 0) { return false; }
        var got = defaultStat(i, s);
        return got >= 0 && cmp(m[2], got);
      }
    }
    return false;
  }
  var STAT_EN = {
    rpm: '射速', rof: '射速', roundsperminute: '射速',
    impact: '伤害', range: '射程', stability: '稳定性', stab: '稳定性',
    handling: '操控性', reload: '填装速度', reloadspeed: '填装速度',
    mag: '弹匣', magazine: '弹匣',
    aim: '辅助瞄准', aa: '辅助瞄准', aimassist: '辅助瞄准', aimassistance: '辅助瞄准',
    zoom: '变焦', recoil: '后坐方向', recoildirection: '后坐方向',
    ae: '空中效率', airborne: '空中效率', airborneeffectiveness: '空中效率',
    charge: '充能时间', chargetime: '充能时间',
    draw: '蓄力时间', drawtime: '蓄力时间',
    blast: '爆炸范围', blastradius: '爆炸范围',
    velocity: '弹头速度', vel: '弹头速度',
    swing: '挥舞速度', swingspeed: '挥舞速度',
    shield: '护盾持续时间', shieldduration: '护盾持续时间',
    guardres: '防御抗性', guardresistance: '防御抗性',
    chargerate: '充能效率', ammo: '弹药容量', ammocapacity: '弹药容量'
  };
  var STAT_TAG = {
    '射速': 'rpm', '伤害': 'impact', '射程': 'range', '稳定性': 'stability', '操控性': 'handling',
    '填装速度': 'reload', '弹匣': 'mag', '辅助瞄准': 'aa', '变焦': 'zoom', '后坐方向': 'recoil',
    '空中效率': 'ae', '充能时间': 'charge', '蓄力时间': 'draw', '爆炸范围': 'blast',
    '弹头速度': 'velocity', '挥舞速度': 'swing', '护盾持续时间': 'shield',
    '防御抗性': 'guardres', '充能效率': 'chargerate', '弹药容量': 'ammo'
  };
  function statIndex(name) {
    var en = STAT_EN[enFold(name)];
    var target = en || name;
    for (var s = 0; s < P.s.length; s++) { if (P.s[s][1] === target) { return s; } }
    for (var t = 0; t < P.s.length; t++) { if (P.s[t][1].indexOf(target) !== -1) { return t; } }
    if (!en) {
      for (var u = 0; u < P.s.length; u++) { if (pyMatch(P.s[u][1], name)) { return u; } }
    }
    return -1;
  }
  function run(scope, node) {
    var reps = REPS[scope];
    if (!node) { return reps.slice(); }
    return reps.filter(function (i) { return test(scope, node, i); });
  }

  function isPlainObj(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }
  function clampRail(v) {
    return typeof v === 'number' && isFinite(v) ? Math.max(RAIL_MIN, Math.min(RAIL_MAX, Math.round(v))) : 240;
  }
  function validRoll(r) {
    if (!isPlainObj(r) || !isPlainObj(r.sel)) { return false; }
    for (var k in r.sel) {
      if (!Object.prototype.hasOwnProperty.call(r.sel, k)) { continue; }
      var p = r.sel[k];
      if (p != null && (typeof p !== 'number' || !isFinite(p) || p < 0 || (P && !P.p[p]))) { return false; }
    }
    if (r.mod != null && (typeof r.mod !== 'number' || !isFinite(r.mod) || (r.mod >= 0 && P && !P.p[r.mod]))) { return false; }
    return true;
  }
  var ROLLS_KEY = 'wpn.rolls.v2';
  var rawRolls = recall(ROLLS_KEY);
  var pendingRolls = isPlainObj(rawRolls) ? rawRolls : {};
  var S = {
    scope: 'wpn', q: '', view: recall('wpn.view') === 'list' ? 'list' : 'grid', sel: null,
    rail: clampRail(recall('wpn.rail')), railOff: !!recall('wpn.railOff'), rolls: {},
    syntax: false, drop: '', pop: null, hoverPlug: null, hoverRow: null,
    statsMode: 'pve', pvpAcc: null, pvpStat: 0, pvpMag: null, pvpMagBlank: false,
    fx: [], fxOpen: false, fxg: '', perkStep: {}, fxStep: {},
    hideAegis: !!recall('wpn.hideAegis'),
    savedScrollY: 0, pendingScrollY: 0
  };
  var scopeState = {};
  if (typeof history !== 'undefined' && 'scrollRestoration' in history) {
    try { history.scrollRestoration = 'manual'; } catch { /* ignore */ }
  }
  function readUrl() {
    var u = new URLSearchParams(location.search);
    S.scope = u.get('s') === 'armor' ? 'armor' : u.get('s') === 'sets' ? 'sets' : 'wpn';
    S.q = u.get('q') || '';
    var w = u.get('w');
    S.sel = w && BY_HASH[S.scope][w] != null ? BY_HASH[S.scope][w] : null;
    S.urlRoll = null;
    if (S.sel != null && S.scope === 'wpn' && (u.get('p') || u.get('perks') || u.get('mw') || u.get('t') || u.get('mod') || u.get('cat'))) {
      S.urlRoll = { sel: S.sel, p: u.get('p') || '', perks: u.get('perks') || '', mw: u.get('mw'), lv: u.get('lv'), t: u.get('t'), mod: u.get('mod'), cat: u.get('cat') };
    }
  }
  function writeUrl(push) {
    var u = new URLSearchParams();
    if (S.scope !== 'wpn') { u.set('s', S.scope); }
    if (S.q) { u.set('q', S.q); }
    if (S.sel != null) {
      u.set('w', rowsOf(S.scope)[S.sel][0]);
      if (S.scope === 'wpn' && P) {
        var roll = rollOf(S.sel), def = defaultRoll(S.sel);
        if (!sameRoll(roll, def)) {
          var enc = encodeRoll(S.sel, roll);
          Object.keys(enc).forEach(function (k) { u.set(k, enc[k]); });
        }
      }
    }
    var qs = u.toString();
    var url = location.pathname + (qs ? '?' + qs : '');
    if (push) { history.pushState(null, '', url); } else { history.replaceState(history.state || null, '', url); }
  }

  function defaultRoll(i, bare) {
    var pr = poolRow(i), cols = pr[2], sel = {};
    for (var c = 0; c < cols.length; c++) {
      var cells = cellsOf(cols[c]);
      if (cells.length === 1) { sel[c] = shownPlug(cells[0]); }
    }
    var opts = optsOf(i), rec = (pr[5] || []).filter(function (r) {
      return opts.some(function (o) { return o[0] === r; });
    });
    var mw = !bare && rec.length ? rec[0] : '';
    return { sel: sel, mw: mw, lv: 10, t: pr[4] ? 5 : 0, mod: -1, cat: 0 };
  }
  function sameRoll(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function hydrateRollV2(i, raw) {
    var roll = defaultRoll(i);
    if (!isPlainObj(raw) || !isPlainObj(raw.sel)) { return roll; }
    var pr = poolRow(i), cols = pr[2];
    for (var c = 0; c < cols.length; c++) {
      if (!Object.prototype.hasOwnProperty.call(raw.sel, c)) { continue; }
      var ph = raw.sel[c];
      if (typeof ph !== 'number' || !isFinite(ph) || ph <= 0) { continue; }
      var pk = PIDX[ph];
      var hit = pk != null ? cellsOf(cols[c]).filter(function (cell) { return cell[0] === pk || cell[1] === pk; })[0] : null;
      if (hit) { roll.sel[c] = shownPlug(hit); }
    }
    if (typeof raw.mw === 'string') {
      if (raw.mw === '') { roll.mw = ''; }
      else if (optsOf(i).some(function (o) { return o[0] === raw.mw; })) { roll.mw = raw.mw; }
    }
    if (typeof raw.lv === 'number' && isFinite(raw.lv)) {
      roll.lv = Math.max(1, Math.min(10, Math.round(raw.lv)));
    }
    if (pr[4] && typeof raw.t === 'number' && isFinite(raw.t)) {
      roll.t = Math.max(1, Math.min(5, Math.round(raw.t)));
    }
    if (typeof raw.mod === 'number' && isFinite(raw.mod)) {
      if (raw.mod === 0) { roll.mod = -1; }
      else {
        var mk = PIDX[raw.mod];
        if (mk != null && has(modsOf(i), mk)) { roll.mod = mk; }
      }
    }
    if (typeof raw.cat === 'number' && isFinite(raw.cat)) {
      roll.cat = raw.cat >= 0 && raw.cat <= (pr[8] || []).length ? Math.round(raw.cat) : 0;
    }
    return roll;
  }
  function serializeRollV2(roll) {
    var sel = {};
    for (var k in roll.sel) {
      if (!Object.prototype.hasOwnProperty.call(roll.sel, k)) { continue; }
      var pk = roll.sel[k];
      if (pk != null && P && P.p[pk]) { sel[k] = P.p[pk][P_HASH]; }
    }
    return {
      sel: sel,
      mw: roll.mw || '',
      lv: roll.lv,
      t: roll.t,
      mod: roll.mod >= 0 && P && P.p[roll.mod] ? P.p[roll.mod][P_HASH] : 0,
      cat: roll.cat || 0
    };
  }
  function persistRolls() {
    var out = {};
    Object.keys(pendingRolls).forEach(function (h) { out[h] = pendingRolls[h]; });
    Object.keys(S.rolls).forEach(function (h) {
      var idx = BY_HASH.wpn[h];
      if (idx == null) { return; }
      var r = S.rolls[h];
      if (!validRoll(r) || sameRoll(r, defaultRoll(idx))) { delete out[h]; return; }
      out[h] = serializeRollV2(r);
    });
    store(ROLLS_KEY, out);
  }
  function rollOf(i) {
    var h = WR[i][W_H];
    if (!Object.prototype.hasOwnProperty.call(S.rolls, h)) {
      if (Object.prototype.hasOwnProperty.call(pendingRolls, h)) {
        S.rolls[h] = hydrateRollV2(i, pendingRolls[h]);
        delete pendingRolls[h];
      } else {
        S.rolls[h] = defaultRoll(i);
      }
    }
    var r = S.rolls[h];
    if (!validRoll(r)) { r = S.rolls[h] = defaultRoll(i); }
    syncModForTier(i, r);
    return r;
  }
  function saveRoll(i) {
    var h = WR[i][W_H], def = defaultRoll(i);
    if (sameRoll(S.rolls[h], def)) { delete S.rolls[h]; }
    delete pendingRolls[h];
    persistRolls();
    if (!S.rolls[h]) { S.rolls[h] = def; }
    writeUrl(false);
  }
  function encodeRoll(i, roll) {
    var cols = poolRow(i)[2], p = [];
    for (var c = 0; c < cols.length; c++) { p.push(roll.sel[c] != null ? P.p[roll.sel[c]][P_HASH] : '-'); }
    var out = { p: p.join(',') };
    if (roll.mw) { out.mw = roll.mw; if (!poolRow(i)[4]) { out.lv = roll.lv; } } else { out.mw = '-'; }
    if (poolRow(i)[4]) { out.t = roll.t; }
    if (roll.mod >= 0) { out.mod = P.p[roll.mod][P_HASH]; }
    var cats = poolRow(i)[8];
    if (roll.cat > 0 && cats[roll.cat - 1] != null) {
      out.cat = cats.length > 1 ? P.p[cats[roll.cat - 1]][P_HASH] : 1;
    }
    return out;
  }
  function decodeRoll(i, enc) {
    var roll = defaultRoll(i), cols = poolRow(i)[2];
    if (enc.p) {
      var p = enc.p.split(',');
      for (var c = 0; c < cols.length && c < p.length; c++) {
        if (p[c] === '-' || !p[c]) { if (cellsOf(cols[c]).length > 1) { delete roll.sel[c]; } continue; }
        var k = PIDX[+p[c]];
        var hit = k != null ? cellsOf(cols[c]).filter(function (cell) { return cell[0] === k || cell[1] === k; })[0] : null;
        if (hit) { roll.sel[c] = shownPlug(hit); }
      }
    }
    if (enc.perks) {
      enc.perks.split(',').forEach(function (raw) {
        var k = PIDX[+raw];
        if (k == null) { return; }
        for (var c2 = 0; c2 < cols.length; c2++) {
          var hit2 = cellsOf(cols[c2]).filter(function (cell) { return cell[0] === k || cell[1] === k; })[0];
          if (hit2) { roll.sel[c2] = shownPlug(hit2); break; }
        }
      });
    }
    if (enc.mw === '-') { roll.mw = ''; } else if (enc.mw && optsOf(i).some(function (o) { return o[0] === enc.mw; })) { roll.mw = enc.mw; }
    if (enc.lv) { roll.lv = Math.max(1, Math.min(10, +enc.lv || 10)); }
    if (enc.t) { roll.t = Math.max(1, Math.min(5, +enc.t || 5)); }
    if (enc.mod && PIDX[+enc.mod] != null && has(modsOf(i), PIDX[+enc.mod])) { roll.mod = PIDX[+enc.mod]; }
    syncModForTier(i, roll);
    var cats = poolRow(i)[8];
    if (enc.cat && cats.length) {
      if (String(enc.cat) === '1') {
        roll.cat = 1;
      } else {
        var ck = PIDX[+enc.cat], ci = ck != null ? cats.indexOf(ck) : -1;
        roll.cat = ci >= 0 ? ci + 1 : 0;
      }
    } else {
      roll.cat = 0;
    }
    return roll;
  }

  /* 大师杰作与 T 级各自加在哪几项、各加多少。算法照 destiny.report：
     可升阶的枪，大师杰作给选中属性 +10；装着大师杰作时，T 级给这枚插件列出的每一项
     +T（选中属性也在其中）。旧枪没有 T 级：1–9 级只给选中属性加它自己的数，满级取
     插件本身，专家版满级时其余 +3。 */
  function mwParts(i, roll) {
    var out = { mw: {}, tier: {}, opt: null };
    if (!roll.mw) { return out; }
    var opt = null, opts = optsOf(i);
    for (var k = 0; k < opts.length; k++) { if (opts[k][0] === roll.mw) { opt = opts[k]; } }
    if (!opt) { return out; }
    out.opt = opt;
    var pr = poolRow(i), plug = P.p[opt[2]], s;
    if (pr[4]) {
      var tot = {};
      plug[P_ST].concat(plug[P_CD]).forEach(function (x) { tot[x[0]] = (tot[x[0]] || 0) + x[1]; });
      for (s in tot) {
        if (tot[s]) { out.mw[s] = tot[s]; }
        if (roll.t) { out.tier[s] = roll.t; }
      }
      return out;
    }
    if (roll.lv < 10) {
      if (has(opt[4], roll.lv)) { out.mw[opt[1]] = roll.lv; }
      return out;
    }
    plug[P_ST].forEach(function (x) { out.mw[x[0]] = (out.mw[x[0]] || 0) + x[1]; });
    if ((WR[i][W_FLAG] & F_ADEPT) && opt[3] >= 0) {
      P.p[opt[3]][P_CD].forEach(function (x) { if (x[1]) { out.mw[x[0]] = (out.mw[x[0]] || 0) + x[1]; } });
    }
    return out;
  }

  function isEnhancedPlug(p, cols) {
    if (!P || !P.p[p]) { return false; }
    if (cols) {
      for (var c = 0; c < cols.length; c++) {
        var cells = cellsOf(cols[c]);
        for (var j = 0; j < cells.length; j++) { if (cells[j][1] === p) { return true; } }
      }
    }
    var pt = String((P.pt && P.pt[P.p[p][P_TYPE]]) || '');
    return pt.indexOf('强化') === 0;
  }
  function getIntrinsicHash(i, roll, swap) {
    var pr = poolRow(i), cols = pr[2];
    for (var c = 0; c < cols.length; c++) {
      if (cols[c][1] !== R_INTRINSIC) { continue; }
      var pick = roll.sel[c];
      if (swap && swap.col === c) { pick = swap.plug; }
      if (pick != null && pick >= 0 && P && P.p[pick]) { return P.p[pick][P_HASH]; }
    }
    return frameOf(WR[i])[3] || null;
  }

  function compute(i, roll, swap, stepMap) {
    var savedStep = S.perkStep;
    if (stepMap) { S.perkStep = stepMap; }
    try { return computeInner(i, roll, swap); } finally { S.perkStep = savedStep; }
  }
  function computeInner(i, roll, swap, tipStat) {
    var pr = poolRow(i), group = P.g[pr[0]], base = pr[1], cols = pr[2];
    var ammo = V && V.am && WR[i][W_AMMO] != null ? ammoEn(V.am[WR[i][W_AMMO]][0]) : 'Primary';
    var tyEn = TYPE_EN[typeName(WR[i])] || typeName(WR[i]);
    var parts = [], perks = [], catMap = {}, fixedMap = {}, nonMod = [], activeHashes = [];
    for (var c = 0; c < cols.length; c++) {
      var pick = roll.sel[c];
      if (swap && swap.col === c) { pick = swap.plug; }
      if (pick == null || pick < 0) { continue; }
      (cols[c][1] === R_STAT ? parts : perks).push(pick);
      if (cellsOf(cols[c]).length === 1) { fixedMap[pick] = 1; }
      nonMod.push(pick);
      activeHashes.push(P.p[pick][P_HASH]);
    }
    var catIdx = swap && swap.cat != null ? swap.cat : roll.cat;
    var catPlug = catIdx > 0 && pr[8][catIdx - 1] != null ? pr[8][catIdx - 1] : -1;
    if (catPlug >= 0) {
      perks.push(catPlug);
      nonMod.push(catPlug);
      catMap[catPlug] = 1;
      activeHashes.push(P.p[catPlug][P_HASH]);
    }
    if (roll.mod >= 0) {
      perks.push(roll.mod);
      activeHashes.push(P.p[roll.mod][P_HASH]);
    }
    var hasStat = {}, tipAcc;
    for (var g0 = 0; g0 < group.length; g0++) {
      if (base[g0] != null) { hasStat[group[g0][0]] = group[g0]; }
      if (group[g0][0] === tipStat) { tipAcc = base[g0]; }
    }
    var ctMax = null, drawPerkInv = 0, drawModInv = 0, enhPerkMag = null, enhModMag = null;
    var ctIdx = HSTAT ? HSTAT[STAT_HASH.CHARGE_TIME] : null;
    var dtIdx = HSTAT ? HSTAT[STAT_HASH.DRAW_TIME] : null;
    var magIdx = HSTAT ? HSTAT[STAT_HASH.MAGAZINE] : null;
    // 只为悬停的属性记录每一步的显示值，浮层不再重新解析插件。
    var tipSteps = tipStat != null ? [] : null;
    var timeTip = tipSteps && (tipStat === ctIdx || tipStat === dtIdx);
    var timeBase = timeTip ? shown(tipAcc, hasStat[tipStat]) : 0;
    function addTipStep(source, val) {
      tipAcc += val;
      tipSteps.push([source, shown(tipAcc, hasStat[tipStat])]);
    }
    function timeDelta(inv, roundUp) {
      var ms = 3.35 * Math.abs(inv);
      return inv > 0 ? -(roundUp ? Math.ceil(ms) : Math.floor(ms)) : Math.floor(ms);
    }
    // 充能只取最高值；弓弦和大师先合并取整，模组与外部效果另算。
    function timeValue(si, start) {
      var delta = 0;
      if (si === ctIdx) { delta = timeDelta(ctMax || 0, false); }
      else if (drawPerkInv + drawModInv !== 0) { delta = timeDelta(drawPerkInv, true) + timeDelta(drawModInv, false); }
      return Math.max(0, start + delta);
    }
    function addTime(si, val, source, isMod) {
      if (si === ctIdx) {
        if (ctMax != null && val < ctMax) { return; }
        if (tipStat === si && ctMax === val) { source = tipSteps[0][0] + ' / ' + source; }
        ctMax = val;
        if (tipStat === si) { tipSteps[0] = [source, timeValue(si, timeBase)]; }
      } else {
        if (isMod) { drawModInv += val; } else { drawPerkInv += val; }
        if (tipStat === si) { tipSteps.push([source, timeValue(si, timeBase)]); }
      }
    }
    function plugEntries(p, isMod, isCat) {
      var ph = P.p[p][P_HASH], ov = PERK_STAT_OVERRIDES[ph];
      var byS = {}, isSt = {};
      if (ov && HSTAT) {
        ov.forEach(function (pair) {
          var si = HSTAT[pair[0]];
          if (si != null) { byS[si] = (byS[si] || 0) + pair[1]; isSt[si] = 1; }
        });
      } else {
        P.p[p][P_ST].forEach(function (x) { byS[x[0]] = (byS[x[0]] || 0) + x[1]; isSt[x[0]] = 1; });
        P.p[p][P_CD].forEach(function (x) { byS[x[0]] = (byS[x[0]] || 0) + x[1]; });
      }
      if (ELEMENTAL_CAPACITOR_HASHES[ph]) {
        var ecStep = perkStepOf(p, ammo, isCat);
        if (ecStep < 0) { return []; }
        var ecSi = HSTAT ? HSTAT[ELEMENTAL_CAPACITOR_STAT[ecStep]] : null;
        if (ecSi == null || byS[ecSi] == null) { return []; }
        return [[ecSi, byS[ecSi], true]];
      }
      var resList = [];
      for (var sStr in byS) {
        if (!Object.prototype.hasOwnProperty.call(byS, sStr)) { continue; }
        var si = +sStr, val = byS[sStr];
        if (!isSt[si] && !hasStat[si]) { continue; }
        resList.push([si, val, !!isSt[si]]);
      }
      return resList;
    }
    function sumList(list, isMod) {
      var out = {};
      list.forEach(function (p) {
        var isEnh = isEnhancedPlug(p, cols);
        plugEntries(p, isMod, !!catMap[p]).forEach(function (entry) {
          var si = entry[0], val = entry[1];
          if (si === magIdx && val > 0 && isEnh) {
            if (isMod) { enhModMag = P.p[p]; } else { enhPerkMag = P.p[p]; }
          }
          if (si === ctIdx || si === dtIdx) {
            addTime(si, val, si === tipStat ? plugName(p) : '', isMod);
            return;
          }
          if (si === tipStat && val) { addTipStep(plugName(p), val); }
          out[si] = (out[si] || 0) + val;
        });
      });
      return out;
    }
    var partSum = sumList(parts, false);
    var traitPerks = nonMod.filter(function (p) { return parts.indexOf(p) === -1; });
    var perkSum = sumList(traitPerks, false);
    var mw = mwParts(i, roll);
    function addMasterworkTime(si) {
      if (mw.mw[si]) { addTime(si, mw.mw[si], '大师杰作', false); }
      if (mw.tier[si]) { addTime(si, mw.tier[si], si === tipStat ? 'T' + roll.t : '', false); }
    }
    if (ctIdx != null) { addMasterworkTime(ctIdx); }
    if (dtIdx != null) { addMasterworkTime(dtIdx); }
    if (roll.mod >= 0) {
      var modSum = sumList([roll.mod], true);
      for (var mk in modSum) { perkSum[mk] = (perkSum[mk] || 0) + modSum[mk]; }
    }
    if (tipSteps && !timeTip) {
      if (mw.mw[tipStat]) { addTipStep('大师杰作', mw.mw[tipStat]); }
      if (mw.tier[tipStat]) { addTipStep('T' + roll.t, mw.tier[tipStat]); }
    }
    var stages = [['s-part', partSum], ['s-perk', perkSum], ['s-mw', mw.mw], ['s-tier', mw.tier]];
    var perkInv = {}, flat = {}, fxInv = {};
    var rpmMod = 1, chargeTimeMod = 1, reloadDurationMod = 1;
    var readyDurationMod = 1, stowDurationMod = 1, adsDurationMod = 1;
    var rangeAllScale = 1, rangeHipScale = 1, rangeAdsStatAdd = 0;
    var effectiveZoomScale = 1, zoomScaleSources = [];
    var overflowPerks = [], baseMagazineRamps = [], magMultSources = [];
    var fxSteps = tipSteps ? [] : null;
    fxAll().forEach(function (f) {
      if (!fxApplies(i, f)) { return; }
      var rm = fxMulOf(f, 'reloadDurationMod'), hm = fxMulOf(f, 'handlingDurationMod');
      var rdy = fxMulOf(f, 'readyDurationMod'), stw = fxMulOf(f, 'stowDurationMod'), ads = fxMulOf(f, 'adsDurationMod');
      if (rm !== 1) { reloadDurationMod *= rm; }
      if (hm !== 1) { readyDurationMod *= hm; stowDurationMod *= hm; adsDurationMod *= hm; }
      if (rdy !== 1) { readyDurationMod *= rdy; }
      if (stw !== 1) { stowDurationMod *= stw; }
      if (ads !== 1) { adsDurationMod *= ads; }
      if (!f.stats) { return; }
      Object.keys(f.stats).forEach(function (name) {
        var si = SIDX[name], v = fxStatVal(f, name);
        if (si != null && v) {
          fxInv[si] = (fxInv[si] || 0) + v;
          if (si === tipStat) { fxSteps.push([f.name, v]); }
        }
      });
    });
    var fxTimeName = timeTip ? fxSteps.map(function (x) { return x[0]; }).join('、') : '';
    if (ctIdx != null && fxInv[ctIdx]) { addTime(ctIdx, fxInv[ctIdx], fxTimeName, true); }
    if (dtIdx != null && fxInv[dtIdx]) { addTime(dtIdx, fxInv[dtIdx], fxTimeName, true); }
    var allPlugs = parts.concat(perks);
    allPlugs.forEach(function (p) {
      var ph = P.p[p][P_HASH], rawSpec = perkSpec(p);
      if (!rawSpec || !HSTAT) { return; }
      var spec = resolveAmmoSpec(rawSpec, ammo), step = AUTO_PERKS[ph] ? 0 : perkStepOf(p, ammo, !!catMap[p], !!fixedMap[p], spec);
      if (spec.overflow) { overflowPerks.push({ p: p, ph: ph, overflowDef: spec.overflow, name: plugName(p), icon: P.p[p][P_ICON] }); }
      if (spec.baseMagazineRamp) { baseMagazineRamps.push({ p: p, ph: ph, step: step, rampDef: spec.baseMagazineRamp }); }
      if (step < 0) { return; }
      if (spec.rpmMod != null || spec.rpmModByType != null) {
        var rSrc = spec.rpmModByType && spec.rpmModByType[tyEn] != null ? spec.rpmModByType[tyEn] : spec.rpmMod;
        var rv = pickStep(rSrc, step, ammo);
        if (rv != null) { rpmMod *= rv; }
      }
      if (spec.chargeTimeMod != null) {
        var cv = pickStep(spec.chargeTimeMod, step, ammo);
        if (cv != null) { chargeTimeMod *= cv; }
      }
      if (spec.reloadDurationMod != null) {
        var rlv = pickStep(spec.reloadDurationMod, step, ammo);
        if (rlv != null) { reloadDurationMod *= rlv; }
      }
      if (spec.rangeAllScale != null) {
        var ras = pickStep(spec.rangeAllScale, step, ammo);
        if (ras != null) { rangeAllScale *= ras; }
      }
      if (spec.rangeHipScale != null) {
        var rhs = pickStep(spec.rangeHipScale, step, ammo);
        if (rhs != null) { rangeHipScale *= rhs; }
      }
      if (spec.rangeAdsStatAdd != null) {
        var raa = pickStep(spec.rangeAdsStatAdd, step, ammo);
        if (raa != null) { rangeAdsStatAdd += raa; }
      }
      if (spec.effectiveZoomScale != null) {
        var ezs = pickStep(spec.effectiveZoomScale, step, ammo);
        if (ezs != null && ezs !== 1) {
          effectiveZoomScale *= ezs;
          zoomScaleSources.push([plugName(p), ezs]);
        }
      }
      if (ELEMENTAL_CAPACITOR_HASHES[ph]) { return; }
      var nativeInv = {};
      P.p[p][P_ST].forEach(function (x) { nativeInv[P.s[x[0]][0]] = (nativeInv[P.s[x[0]][0]] || 0) + x[1]; });
      var key;
      for (key in spec) {
        if (!Object.prototype.hasOwnProperty.call(spec, key) || !/^\d+$/.test(key)) { continue; }
        var statHashNum = +key, si = HSTAT[key];
        if (si == null) { continue; }
        var raw = spec[key], isFlat = !!(raw && typeof raw === 'object' && raw.f);
        if (raw && typeof raw === 'object' && raw.m !== undefined) {
          if (statHashNum === STAT_HASH.MAGAZINE) { magMultSources.push({ name: plugName(p), value: raw.m }); }
          continue;
        }
        var unwrapped = raw && typeof raw === 'object' && raw.v !== undefined ? raw.v : raw;
        if (Object.prototype.hasOwnProperty.call(nativeInv, statHashNum)) {
          if (!Array.isArray(unwrapped)) { continue; }
          var arrVal = pickStep(unwrapped, step, ammo);
          var diff = (typeof arrVal === 'number' ? arrVal : 0) - nativeInv[statHashNum];
          if (diff) {
            perkInv[si] = (perkInv[si] || 0) + diff;
            if (si === tipStat && !timeTip) { addTipStep(plugName(p), diff); }
          }
          continue;
        }
        var picked = Array.isArray(unwrapped) ? pickStep(unwrapped, step, ammo) : unwrapped;
        if (typeof picked !== 'number') { continue; }
        if (spec.h === true && ammo === 'Special' && picked) { picked = Math.ceil(picked / 2); }
        if (statHashNum === STAT_HASH.CHARGE_TIME || statHashNum === STAT_HASH.DRAW_TIME) { isFlat = true; }
        if (isFlat) { flat[si] = (flat[si] || 0) + picked; }
        else {
          perkInv[si] = (perkInv[si] || 0) + picked;
          if (si === tipStat && picked) { addTipStep(plugName(p), picked); }
        }
      }
    });
    if (fxSteps && !timeTip) {
      fxSteps.forEach(function (step) { addTipStep(step[0], step[1]); });
    }
    if (Object.keys(perkInv).length) { stages.push(['s-perk', perkInv]); }
    if (Object.keys(fxInv).length) { stages.push(['s-fx', fxInv]); }
    var rows = [], byStat = {};
    for (var g = 0; g < group.length; g++) {
      if (base[g] == null) { continue; }
      var row = group[g], s = row[0], statHash = P.s[s][0], acc = base[g];
      var v0 = shown(acc, row), prev = v0, segs = [];
      if (s === ctIdx || s === dtIdx) {
        prev = timeValue(s, v0);
        if (prev > v0) { segs.push(['s-part', prev - v0]); }
        var timeItem = { s: s, row: row, name: P.s[s][1], numeric: row[3], value: prev, base: v0, segs: segs, unclampedInCol: prev };
        rows.push(timeItem); byStat[s] = timeItem; continue;
      }
      var accInCol = acc, inColVal = v0;
      for (var k = 0; k < stages.length; k++) {
        if (!stages[k][1][s]) { continue; }
        acc += stages[k][1][s];
        if (k < 4) { accInCol += stages[k][1][s]; }
        var v = shown(acc, row);
        if (k < 4) { inColVal = shown(accInCol, row); }
        if (v > prev) { segs.push([stages[k][0], v - prev]); }
        prev = v;
      }
      var inColMag = inColVal;
      if (statHash === STAT_HASH.MAGAZINE) {
        var enhCount = (enhPerkMag ? 1 : 0) + (enhModMag ? 1 : 0);
        if (enhCount > 0 && inColMag - v0 < enhCount && row[2] && row[2].length) {
          var weights = [];
          for (var wi = 1; wi < row[2].length; wi += 2) {
            if (weights.indexOf(row[2][wi]) === -1) { weights.push(row[2][wi]); }
          }
          weights.sort(function (a, b) { return a - b; });
          var wIdx = weights.indexOf(v0);
          if (wIdx !== -1 && wIdx + enhCount < weights.length) {
            var bumped = weights[wIdx + enhCount];
            if (bumped > prev) { segs.push(['s-perk', bumped - prev]); }
            if (s === tipStat && bumped !== prev) {
              var magSource = enhCount === 2 ? enhPerkMag[P_NAME] + ' / ' + enhModMag[P_NAME] : (enhPerkMag || enhModMag)[P_NAME];
              tipSteps.push([magSource + '（强化保底）', bumped]);
            }
            prev = bumped;
            inColMag = bumped;
          }
        }
      }
      var unclampedInCol = SCALED_STAT_HASHES[statHash] ? inColVal : accInCol;
      var item = {
        s: s, row: row, name: P.s[s][1], numeric: row[3], value: prev, base: v0, inCol: inColMag,
        segs: segs, unclampedInCol: unclampedInCol
      };
      rows.push(item);
      byStat[s] = item;
    }
    var magRow = magIdx != null ? byStat[magIdx] : null;
    var magBaseCap = null;
    if (magRow) {
      var mCap = applyBaseMagazineRamps(magRow.inCol, baseMagazineRamps) + (perkInv[magIdx] || 0) + (flat[magIdx] || 0);
      magMultSources.forEach(function (src) { mCap += Math.round(mCap * (Number(src.value || 1) - 1)); });
      if (mCap > 0) { magBaseCap = mCap; }
    }
    var flatChargeDraw = (ctIdx != null ? (flat[ctIdx] || 0) : 0) + (dtIdx != null ? (flat[dtIdx] || 0) : 0);
    return {
      rows: rows, byStat: byStat, parts: parts, perks: perks, allPlugs: allPlugs, mw: mw, catMap: catMap, fixedMap: fixedMap,
      tipSteps: tipSteps,
      intrinsicHash: getIntrinsicHash(i, roll, swap), activeHashes: activeHashes,
      perkInv: perkInv, flat: flat, fxInv: fxInv, flatChargeDraw: flatChargeDraw,
      rpmMod: rpmMod, chargeTimeMod: chargeTimeMod,
      reloadDurationMod: reloadDurationMod,
      handlingDurationMod: { ready: readyDurationMod, stow: stowDurationMod, ads: adsDurationMod },
      rangeAllScale: rangeAllScale, rangeHipScale: rangeHipScale,
      rangeAdsStatAdd: rangeAdsStatAdd,
      effectiveZoomScale: effectiveZoomScale, zoomScaleSources: zoomScaleSources,
      overflowPerks: overflowPerks, baseMagazineRamps: baseMagazineRamps,
      magMultSources: magMultSources, magBaseCap: magBaseCap
    };
  }

  var boxEl = bar.querySelector('.wpn-box');
  var chipsBox = bar.querySelector('.wpn-chips');
  var input = bar.querySelector('.wpn-input');
  var clearBtn = bar.querySelector('.wpn-clear');
  var DEFAULT_PLACEHOLDER = input.getAttribute('placeholder') || '';
  var PLACEHOLDER = {
    wpn: DEFAULT_PLACEHOLDER,
    armor: '名字、异域特性，或 is:泰坦 is:头盔 lgpig:输出 source:苍白之心',
    sets: '名字、套装效果，或 is:发射基地 perk:主要链锁 season:凯旋纪念碑'
  };
  var acBox = bar.querySelector('.wpn-suggest');
  var acList = acBox.querySelector('.wpn-suggest-list');
  var acHint = acBox.querySelector('.hint');
  var countBox = bar.querySelector('.wpn-count');
  var syntaxBox = bar.querySelector('.wpn-syntax');
  var SKELETON = root.querySelector('.wpn-grid.skel').outerHTML;
  root.innerHTML = '<div class="wpn-presets"></div>' +
    '<div class="wpn-conds" data-n="0"><div class="cs-left"><p class="cs-hint"></p><div class="cs-pills"></div></div>' +
    '<div class="cs-right"></div></div><div class="wpn-body"></div>';
  var presetBox = root.querySelector('.wpn-presets');
  var condsBox = root.querySelector('.wpn-conds');
  var hintBox = root.querySelector('.cs-hint');
  var pillBox = root.querySelector('.cs-pills');
  var rightBox = root.querySelector('.cs-right');
  var loadErrors = document.createElement('div');
  root.insertBefore(loadErrors, root.firstChild);
  var body = root.querySelector('.wpn-body');
  var tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  tip.style.left = '0px';
  tip.style.top = '0px';
  tip.hidden = true;
  document.body.appendChild(tip);
  var sideColLeftCache = null;

  /* 粘性的查询条、它下面的结果栏与详情右栏要知道上面有多高：--nav-h 是页眉（查询条吸在它
     下面），--stick 是页眉加查询条（结果栏与右栏吸在两者下面）。查询条随窗口宽度变；
     ResizeObserver 在布局之后、绘制之前回调，量高度不额外触发一次重排。
     吸住的那一刻查询条垫上底：靠查询条前面一枚 1px 的哨兵，它滚到页眉之下就是吸住了。 */
  var head = document.querySelector('.site-head');
  var sentinel = document.querySelector('.wpn-sentinel');
  var stuckObs = null;
  function measureTop() {
    sideColLeftCache = null;
    var navH = head.getBoundingClientRect().height, style = document.documentElement.style;
    style.setProperty('--nav-h', navH + 'px');
    style.setProperty('--stick', (navH + bar.getBoundingClientRect().height) + 'px');
    if (stuckObs) { stuckObs.disconnect(); }
    stuckObs = new IntersectionObserver(function (es) {
      var e = es[es.length - 1];
      bar.classList.toggle('is-stuck', !e.isIntersecting && e.boundingClientRect.top < navH);
    }, { rootMargin: '-' + navH + 'px 0px 0px 0px' });
    stuckObs.observe(sentinel);
  }
  new ResizeObserver(measureTop).observe(head);
  new ResizeObserver(measureTop).observe(bar);

  var tokens = [], tree = null, results = [], pending = '', committed = '', editAt = null;
  function joinQuery(a, b) {
    a = (a || '').trim();
    b = (b || '').trim();
    return a && b ? a + ' ' + b : (a || b);
  }
  function spliceQuery(before, mid, after) {
    var parts = [];
    before = (before || '').trim();
    mid = (mid || '').trim();
    after = (after || '').trim();
    if (before) { parts.push(before); }
    if (mid) { parts.push(mid); }
    if (after) { parts.push(after); }
    return parts.join(' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  }
  function hasUnclosedQuote(s) {
    var m = normQ(s).match(/"/g);
    return !!(m && (m.length & 1));
  }
  var candCache = Object.create(null);
  function fieldCandidates(scope, k) {
    var pyReady = !!(window.starsidePy && typeof window.starsidePy.enOf === 'function');
    var key = scope + '|' + k + '|' + (P ? 1 : 0) + '|' + (pyReady ? 1 : 0);
    if (candCache[key] !== undefined) { return candCache[key]; }
    var exact = Object.create(null), spaced = [], seenSpaced = Object.create(null), pendingAscii = false;
    function addVal(s) {
      if (!s) { return; }
      var v = String(s).trim().replace(/\s+/g, ' ').toLowerCase();
      if (!v) { return; }
      exact[v] = true;
      if (v.indexOf(' ') !== -1 && !seenSpaced[v]) { seenSpaced[v] = true; spaced.push(v); }
    }
    function addWithEn(s) {
      addVal(s);
      if (pyReady && s) { enNamesOf(s).forEach(addVal); }
    }
    if (k === 'is') {
      Object.keys(IS[scope]).forEach(addWithEn);
      Object.keys(ISEN[scope]).forEach(addVal);
      if (scope === 'wpn') { Object.keys(TYPE_EN).forEach(function (zh) { addVal(TYPE_EN[zh]); }); }
    } else if (isPerkKey(k) && scope === 'wpn') {
      if (P) { Object.keys(perkRows(k)).forEach(addWithEn); }
      if (!P || !pyReady) { pendingAscii = true; }
    } else if (k === 'perk' && scope === 'armor') {
      AR.forEach(function (a) { String(a[A_PERKS] || '').split('、').forEach(addWithEn); });
    } else if (k === 'perk' && scope === 'sets') {
      SR.forEach(function (t) { t[T_FX].forEach(function (fx) { addWithEn(fx[0]); }); });
    } else if (k === 'name') {
      if (scope === 'sets') {
        SR.forEach(function (t) { addVal(t[T_NAME]); addVal(t[T_EN]); });
      } else if (scope === 'armor') {
        AR.forEach(function (a, i) { addVal(a[A_NAME]); if (P) { addVal(P.aen[i]); } });
        if (!P) { pendingAscii = true; }
      } else {
        WR.forEach(function (r, i) { addVal(r[W_NAME]); if (P) { addVal(P.en[i]); } });
        if (!P) { pendingAscii = true; }
      }
    } else if (k === 'frame' && scope === 'wpn') {
      V.fr.forEach(function (fr) { addWithEn(fr[0]); if (FRAME_EN[fr[0]]) { addVal(FRAME_EN[fr[0]]); } });
    } else if (k === 'source') {
      if (scope === 'sets') {
        SR.forEach(function (t) { addWithEn(t[T_SRC]); addWithEn(t[T_KIND]); });
      } else {
        V.src.forEach(addWithEn);
      }
    } else {
      return (candCache[key] = null);
    }
    return (candCache[key] = { exact: exact, spaced: spaced, pendingAscii: pendingAscii });
  }
  function spanKwToken(norm, list, idx, keys) {
    var t = list[idx];
    if (!t || t.t !== 'kw' || t.q || !has(keys, t.k)) {
      return { endIdx: idx, endPos: t ? t.b : 0, phrase: '', rawVal: '', cand: null, multi: false };
    }
    var cand = fieldCandidates(S.scope, t.k);
    var valStart = t.b - t.v.length;
    var endIdx = idx, endPos = t.b, phrase = t.v.toLowerCase().replace(/\s+/g, ' ');
    var lastNonOpIdx = endIdx, lastNonOpPos = endPos, lastNonOpJoined = phrase;
    if (cand && (cand.spaced.length || cand.pendingAscii)) {
      while (endIdx + 1 < list.length) {
        var nxt = list[endIdx + 1];
        var isOpWord = nxt.t === 'and' || nxt.t === 'or' || nxt.t === 'not';
        if ((nxt.t !== 'w' && !isOpWord) || nxt.q || nxt.neg) { break; }
        var joined = norm.slice(valStart, nxt.b).replace(/\s+/g, ' ').toLowerCase();
        var opPrefixOk = !isOpWord || nxt.b === norm.length;
        var ok = !!cand.exact[joined] || cand.spaced.some(function (s) {
          return opPrefixOk ? s.indexOf(joined) === 0 : s.indexOf(joined + ' ') === 0;
        });
        if (!ok && !isOpWord && cand.pendingAscii && /^[a-z0-9]/.test(phrase) && /^[a-z0-9'-]+$/i.test(nxt.v) && !bareIs(S.scope, nxt.v, false)) {
          ok = true;
        }
        if (!ok) { break; }
        endIdx++;
        endPos = nxt.b;
        phrase = joined;
        if (!isOpWord || cand.exact[joined]) {
          lastNonOpIdx = endIdx;
          lastNonOpPos = endPos;
          lastNonOpJoined = phrase;
        }
      }
      var endTok = list[endIdx];
      if ((endTok.t === 'and' || endTok.t === 'or' || endTok.t === 'not') && /\S/.test(norm.slice(endPos))) {
        endIdx = lastNonOpIdx;
        endPos = lastNonOpPos;
        phrase = lastNonOpJoined;
      }
    }
    return {
      endIdx: endIdx,
      endPos: endPos,
      phrase: phrase,
      rawVal: norm.slice(valStart, endPos).replace(/\s+/g, ' ').trim(),
      cand: cand,
      multi: endIdx > idx
    };
  }
  function shouldHoldSpaceSplit(sp) {
    if (!sp || !sp.cand || !sp.phrase) { return false; }
    if (sp.cand.exact[sp.phrase]) { return false; }
    var pfx = sp.phrase + ' ';
    if (sp.cand.spaced.some(function (s) { return s.indexOf(pfx) === 0; })) { return true; }
    return !!(sp.cand.pendingAscii && /^[a-z0-9]/.test(sp.phrase));
  }
  function normalizeDraftForQuery(raw) {
    if (!raw || !raw.trim()) { return ''; }
    var norm = normQ(raw), list = tokenize(raw), keys = keysOf(S.scope);
    if (!list.length) { return raw.trim(); }
    var out = '', prev = 0;
    for (var i = 0; i < list.length; i++) {
      var sp = spanKwToken(norm, list, i, keys);
      if (sp.multi) {
        out += raw.slice(prev, list[i].a) + (list[i].neg ? '-' : '') + list[i].k + ':"' + sp.rawVal + '"';
        prev = sp.endPos;
        i = sp.endIdx;
      }
    }
    return (out + raw.slice(prev)).trim();
  }
  function composeQuery(draft) {
    var mid = normalizeDraftForQuery(draft);
    if (editAt != null) {
      return spliceQuery(committed.slice(0, editAt), mid, committed.slice(editAt));
    }
    return joinQuery(committed, mid);
  }
  function splitCommittable(raw, keys, forceAll) {
    if (!raw || !raw.trim()) { return { commit: '', rest: '' }; }
    var norm = normQ(raw), list = tokenize(raw);
    if (!list.length) { return { commit: '', rest: '' }; }
    var cut = 0, out = '', buf = '', prev = 0;
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (isIncompleteTok(t, keys)) { break; }
      if (hasUnclosedQuote(norm.slice(0, t.b))) { break; }
      var sp = spanKwToken(norm, list, i, keys);
      var hasSpaceAfter = sp.endPos < norm.length && /\s/.test(norm[sp.endPos]);
      if (!forceAll && hasSpaceAfter && sp.endIdx === list.length - 1 && shouldHoldSpaceSplit(sp)) { break; }
      if (sp.multi) {
        buf += raw.slice(prev, t.a) + (t.neg ? '-' : '') + t.k + ':"' + sp.rawVal + '"';
        prev = sp.endPos;
      }
      if (forceAll || hasSpaceAfter) {
        if (!sp.multi) {
          buf += raw.slice(prev, sp.endPos);
          prev = sp.endPos;
        }
        out = buf;
        cut = sp.endPos;
      }
      i = sp.endIdx;
    }
    if (!cut) { return { commit: '', rest: raw }; }
    return {
      commit: out.trim(),
      rest: raw.slice(cut).replace(/^[\s\u3000]+/, '')
    };
  }
  function acGlyph(key, cls) {
    return '<span class="ac-ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + glyph(key) + '</span>';
  }
  var IS_GLYPH = {
    '传说': ['engram', 'is-leg'], '异域': ['engram', 'is-exo'],
    '主手': ['slot-kinetic', ''], '副手': ['slot-energy', ''], '威能': ['slot-power', ''],
    '可锻造': ['shaped', 'is-craft'], '可强化': ['infuse', ''],
    '泰坦': ['class-titan', ''], '猎人': ['class-hunter', ''], '术士': ['class-warlock', ''],
    '头盔': ['armor-helmet', ''], '臂铠': ['armor-gloves', ''], '胸甲': ['armor-chest', ''],
    '腿甲': ['armor-boots', ''], '职业物品': ['armor-class', '']
  };
  function isExtraIcon(v) {
    var g = IS_GLYPH[v];
    return g ? acGlyph(g[0], g[1]) : '';
  }
  function pillIcon(t) {
    if (t.t === 'w' && bareIs(S.scope, t.v, t.q)) { t = { t: 'kw', k: 'is', v: t.v }; }
    if (t.t !== 'kw') { return ''; }
    if (t.k === 'is') {
      var v = isKey(S.scope, t.v);
      for (var e in V.el) { if (V.el[e][0] === v) { return imgTag(V.el[e][2], '', '', true); } }
      for (var b in V.br) { if (V.br[b][0] === v) { return imgTag(V.br[b][1], '', '', true); } }
      for (var q = 0; q < V.qt.length; q++) { if (V.qt[q][0] === v) { return glyph(V.qt[q][1]); } }
      for (var s in V.ty) { if (V.ty[s][0] === v) { return glyph(V.ty[s][1]); } }
      for (var a in V.am) { if (V.am[a][0] === v) { return '<span class="ammo-' + a + '">' + glyph(V.am[a][1]) + '</span>'; } }
    }
    if (isPerkKey(t.k) && P) {
      var got = perkIcon(t.v);
      if (got) { return imgTag(got, '', '', true); }
    }
    if (t.k === 'breaker') { for (var r in V.br) { if (V.br[r][0] === t.v) { return imgTag(V.br[r][1], '', '', true); } } }
    return '';
  }
  var perkIconCache = null;
  function perkIcon(name) {
    if (!perkIconCache) {
      perkIconCache = {};
      for (var i = 0; i < P.p.length; i++) {
        if (P.p[i][P_ICON] && !perkIconCache[P.p[i][P_NAME]]) { perkIconCache[P.p[i][P_NAME]] = P.p[i][P_ICON]; }
      }
    }
    return perkIconCache[name] || '';
  }
  var prevBoxPills = null;
  function boxPillKey(t) {
    return t.t === 'kw' || t.t === 'w' ? pillKey(t) : 'op:' + t.t + ':' + t.a;
  }
  function boxPillHtml(t, fresh) {
    var isOp = t.t !== 'kw' && t.t !== 'w';
    var wait = !isOp && pending && t.t === 'kw' && (t.k === 'perktext' || (!P && has(POOL_KEYS, t.k)));
    var label = isOp
      ? esc(t.t === '(' || t.t === ')' ? t.t : t.t.toUpperCase())
      : pillIcon(t) + (t.t === 'kw' ? '<span class="k">' + esc(t.k) + ':</span>' + esc(t.v) : esc(t.v));
    return '<span class="wpn-pill' + (isOp ? ' is-op' : '') + (wait ? ' is-wait' : '') +
      (t.neg ? ' is-not' : '') + (fresh ? ' is-new' : '') + '">' +
      (isOp
        ? '<span class="wpn-pill-body">' + label + '</span>'
        : '<button type="button" class="wpn-pill-body" data-act="editpill" data-a="' + t.a + '" data-b="' + t.b + '" title="点击编辑">' + label + '</button>') +
      '<button type="button" class="wpn-pill-x" data-act="unpill" data-src="box" data-a="' + t.a + '" data-b="' + t.b +
      '" aria-label="去掉这一条">×</button></span>';
  }
  function renderBoxChips() {
    var keys = keysOf(S.scope);
    var list = tokenize(committed).filter(function (t) { return !isIncompleteTok(t, keys); });
    var seen = {}, animate = prevBoxPills != null;
    setHtml(chipsBox, list.map(function (t) {
      var k = boxPillKey(t);
      seen[k] = true;
      return boxPillHtml(t, animate && !prevBoxPills[k]);
    }).join(''));
    prevBoxPills = seen;
    boxEl.classList.toggle('has-chips', list.length > 0);
    input.setAttribute('placeholder', list.length ? '继续添加条件…' : (PLACEHOLDER[S.scope] || DEFAULT_PLACEHOLDER));
    clearBtn.hidden = !(list.length || input.value);
  }
  function renderBar() {
    scopeBox.querySelectorAll('[data-act="scope"]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-v') === S.scope ? 'true' : 'false');
    });
    bar.querySelectorAll('[data-act="view"]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-v') === S.view ? 'true' : 'false');
    });
    bar.querySelector('[data-act="syntax"]').setAttribute('aria-expanded', S.syntax ? 'true' : 'false');
    syntaxBox.hidden = !S.syntax;
    renderBoxChips();
    var total = REPS[S.scope].length;
    var unit = S.scope === 'armor' ? '件' : S.scope === 'sets' ? '套' : '把';
    countBox.innerHTML = !tree ? '<b>' + total + '</b> ' + unit
      : '<b>' + (pending ? (loads[pending] && loads[pending].failed ? '—' : '…') : results.length) + '</b> / ' + total + ' ' + unit;
    if (S.syntax) {
      renderSyntax();
      positionPopovers();
    }
  }

  function tokKey(t) {
    if (t.t === 'kw') { return t.k === 'is' && isKey(S.scope, t.v) ? 'is:' + isKey(S.scope, t.v) : t.k + ':' + (t.q ? '"' + t.v + '"' : t.v); }
    return t.t === 'w' && bareIs(S.scope, t.v, t.q) ? 'is:' + isKey(S.scope, t.v) : '';
  }
  function hasToken(tok) {
    return tokens.some(function (t, i) { return !t.neg && !(i > 0 && tokens[i - 1].t === 'not') && tokKey(t) === tok; });
  }

  function isToks(names) { return names.map(function (n) { return 'is:' + n; }); }
  function namesOf(table, at) {
    return Object.keys(table).map(function (k) { return at == null ? table[k] : table[k][at]; });
  }
  var GROUPS = {
    wpn: { slot: isToks(V.slot), ty: isToks(namesOf(V.ty, 0).concat(V.qt.map(function (entry) { return entry[0]; }))), el: isToks(namesOf(V.el, 0)),
           br: isToks(namesOf(V.br, 0)), ammo: isToks(namesOf(V.am, 0)), rar: isToks(namesOf(V.rar)) },
    armor: { cls: isToks(V.cls), part: isToks(V.part) },
    sets: {}
  };
  function inGroup(g, t) {
    if (t.neg) { return false; }
    if (g.indexOf('k:') === 0) { return t.t === 'kw' && t.k === g.slice(2); }
    var list = GROUPS[S.scope][g];
    return list ? has(list, tokKey(t)) : false;
  }
  function cutQuery(q, toks) {
    toks.slice().sort(function (x, y) { return y.a - x.a; }).forEach(function (t) {
      q = q.slice(0, t.a) + q.slice(t.b);
    });
    var prev;
    do {
      prev = q;
      q = q.replace(/\(\s*(?:(?:or|and|not)\s*)*\)/gi, ' ').replace(/\s+/g, ' ').trim()
        .replace(/^(?:(?:or|and)(?:\s+|$))+/i, '').replace(/(?:^|\s+)(?:or|and|not)$/i, '')
        .replace(/(^|[\s(])not(?=\s+(?:or|and)(?:[\s)]|$))/gi, '$1')
        .replace(/\b(or|and)\s+(?:or|and)(?=\s|$)/gi, '$1')
        .replace(/\(\s*(?:or|and)\s+/gi, '(').replace(/\s+(?:or|and|not)\s*\)/gi, ')').trim();
    } while (q !== prev);
    return q;
  }
  function toggled(q, tok, group, keepOn) {
    var all = tokenize(q), same = [], out = [];
    for (var i = 0; i < all.length; i++) {
      var t = all[i];
      if (t.t !== 'kw' && t.t !== 'w') { continue; }
      var isNeg = !!(t.neg || (i > 0 && all[i - 1].t === 'not'));
      var key = tokKey(t);
      if (!isNeg && key === tok) { same.push(t); }
      if (isNeg ? key === tok : group && inGroup(group, t)) {
        for (var j = i - 1; j >= 0 && all[j].t === 'not'; j--) { out.push(all[j]); }
        out.push(t);
      }
    }
    if (same.length && !keepOn) { return cutQuery(q, same); }
    if (keepOn && same.length && !out.some(function (t) { return t.t === 'not' || t.neg || tokKey(t) !== tok; })) { return q; }
    var rest = cutQuery(q, out);
    return (rest ? rest + ' ' : '') + tok;
  }
  function resultsWithout(g) {
    var drop = tokens.filter(function (t, i) { return !(i > 0 && tokens[i - 1].t === 'not') && inGroup(g, t); });
    if (!drop.length) { return results; }
    return run(S.scope, parse(tokenize(cutQuery(S.q, drop)), keysOf(S.scope)));
  }
  function countIn(list, tok) {
    var f = IS[S.scope][tok.slice(3)], n = 0;
    for (var k = 0; k < list.length; k++) { if (f(list[k])) { n++; } }
    return n;
  }

  var quickFor = null, lastPresetKey = null;
  function quickGroups() {
    if (S.scope === 'armor') {
      var by = {};
      REPS.armor.forEach(function (i) { var c = V.cls[AR[i][A_CLS]]; by[c] = (by[c] || 0) + 1; });
      return [['cls', ['猎人', '泰坦', '术士'].map(function (c) {
        var p = V.o.cls[c];
        return ['is:' + c, renderPackImg(p, '../' + p, '', '', true, 'boot'), c + ' · ' + by[c]];
      })]];
    }
    if (S.scope === 'sets') { return []; }
    return [
      ['slot', V.slot.map(function (s) { return ['is:' + s, esc(s), s]; })],
      ['ty', V.qt.map(function (entry) {
        return ['is:' + entry[0], glyph(entry[1], entry[0]), entry[0], entry[3]];
      })],
      ['el', Object.keys(V.el).map(function (k) {
        return ['is:' + V.el[k][0], imgTag(V.el[k][2], '', V.el[k][0], true), V.el[k][0]];
      })],
      ['br', Object.keys(V.br).map(function (k) {
        return ['is:' + V.br[k][0], imgTag(V.br[k][1], '', V.br[k][0], true), V.br[k][0]];
      })]
    ];
  }
  function renderPresets() {
    if (quickFor !== S.scope) {
      quickFor = S.scope;
      lastPresetKey = null;
      var groups = quickGroups();
      presetBox.innerHTML = !groups.length ? '' : '<div class="wpn-quick">' + groups.map(function (g) {
        var ammo = 0;
        return '<div class="qg" data-g="' + g[0] + '">' + g[1].map(function (b) {
          var sep = g[0] === 'ty' && ammo && ammo !== b[3] ?
            '<span class="sep ammo-sep" data-ammo="' + b[3] + '" role="separator" aria-label="' + esc(V.am[b[3]][0] + '武器') + '"></span>' : '';
          ammo = b[3];
          return sep + '<button type="button" data-act="preset" data-g="' + g[0] + '" data-v="' + esc(b[0]) +
            '" aria-pressed="false" title="' + esc(b[2]) + '" aria-label="' + esc(b[2]) + '">' + b[1] + '</button>';
        }).join('') + '</div>';
      }).join('<span class="sep"></span>') + '</div>';
    }
    var stateKey = S.scope + '\0' + S.q;
    if (stateKey === lastPresetKey) { return; }
    lastPresetKey = stateKey;
    presetBox.querySelectorAll('.qg').forEach(function (g) {
      var any = false;
      g.querySelectorAll('button').forEach(function (b) {
        var on = hasToken(b.getAttribute('data-v'));
        var next = on ? 'true' : 'false';
        if (b.getAttribute('aria-pressed') !== next) { b.setAttribute('aria-pressed', next); }
        any = any || on;
      });
      if (any) {
        if (!g.hasAttribute('data-on')) { g.setAttribute('data-on', ''); }
      } else if (g.hasAttribute('data-on')) {
        g.removeAttribute('data-on');
      }
    });
  }

  var HINT = {
    wpn: '未设筛选条件 · 点击上方图标，或输入如 <code>is:手炮</code>',
    armor: '未设筛选条件 · 点击上方职业，或输入如 <code>is:泰坦</code>',
    sets: '未设筛选条件 · 输入来源或名称，如 <code>source:发射基地</code>'
  };
  function pillKey(t) { return (t.neg ? '-' : '') + (t.t === 'kw' ? t.k + ':' + t.v : 'w:' + t.v); }
  function pillHtml(t, fresh) {
    var wait = pending && t.t === 'kw' && (t.k === 'perktext' || (!P && has(POOL_KEYS, t.k)));
    return '<span class="wpn-pill' + (wait ? ' is-wait' : '') + (t.neg ? ' is-not' : '') + (fresh ? ' is-new' : '') + '">' +
      pillIcon(t) + (t.t === 'kw' ? '<span class="k">' + esc(t.k) + ':</span>' + esc(t.v) : esc(t.v)) +
      '<button type="button" data-act="unpill" data-a="' + t.a + '" data-b="' + t.b + '" aria-label="去掉这一条">×</button></span>';
  }

  var FLAG_FACETS = ['is:可锻造', 'is:可升阶'];
  function ammoOf(tok) {
    for (var a in V.am) { if ('is:' + V.am[a][0] === tok) { return a; } }
    return '';
  }
  function facetBtn(g, tok, n, on) {
    var name = tok.slice(3), a = g === 'ammo' ? ammoOf(tok) : '', solo = a || has(FLAG_FACETS, tok);
    var face = a ? '<span class="am ammo-' + a + '">' + glyph(V.am[a][1], name) + '</span>' : '<span>' + esc(name) + '</span>';
    return '<button type="button" class="fc' + (solo ? ' fc-solo' : '') + (a ? ' fc-ammo' : '') + '" data-act="facet"' +
      (g ? ' data-g="' + g + '"' : '') + ' data-v="' + esc(tok) + '" aria-pressed="' + on + '"' +
      (solo ? ' title="' + esc(name + ' · ' + n) + '"' : '') + (!on && n === 0 ? ' disabled' : '') + '>' +
      face + (solo ? '' : '<span class="n">' + n + '</span>') + '</button>';
  }
  var TOKEN_DROP = /[\s“”"()（）]/g;
  function valuesOf(key, i) {
    if (key === 'frame') { return [frameOf(WR[i])[0]]; }
    if (S.scope === 'sets') { return [setSrc(SR[i])]; }
    return S.scope === 'armor' ? srcsOf(AR[i], A_SRC) : srcsOf(WR[i], W_SRC);
  }
  function valueList(key) {
    var g = 'k:' + key, n = {}, label = {}, base = resultsWithout(g), inBase = {};
    base.forEach(function (i) {
      inBase[i] = true;
      var vs = valuesOf(key, i);
      vs.forEach(function (v) {
        if (!v) { return; }
        var tok = key + ':"' + v.replace(TOKEN_DROP, '') + '"';
        n[tok] = (n[tok] || 0) + 1;
        label[tok] = v.replace(/[。；;]+$/, '');
      });
    });
    tokens.forEach(function (t) {
      var tok = tokKey(t);
      if (inGroup(g, t) && !(tok in n)) {
        n[tok] = run(S.scope, parse([t], keysOf(S.scope))).filter(function (i) { return inBase[i]; }).length;
        label[tok] = t.v;
      }
    });
    var min = S.scope === 'sets' || base.length < REPS[S.scope].length ? 0 : REFINE_MIN;
    return Object.keys(n).filter(function (tok) { return n[tok] > min || hasToken(tok); })
      .sort(function (a, b) { return n[b] - n[a]; })
      .map(function (tok) { return { tok: tok, label: label[tok], n: n[tok], on: hasToken(tok) }; });
  }
  function dropPopHtml(key, list) {
    var items = list || valueList(key);
    return items.map(function (x) {
      return '<button type="button" data-act="refine" data-g="k:' + key + '" data-v="' + esc(x.tok) + '" aria-pressed="' + x.on +
        '" title="' + esc(x.label) + '（shift 点击排除）"><span>' + esc(x.label) + '</span><span class="n">' + x.n + '</span></button>';
    }).join('');
  }
  function dropHtml(label, key, cols) {
    var list = valueList(key), on = list.some(function (x) { return x.on; });
    var inner = S.drop === key ? dropPopHtml(key, list) : '';
    return '<span class="grp"><button type="button" class="drop" data-act="drop" data-k="' + key +
      '" aria-expanded="false"' + (on ? ' data-on' : '') + (list.length ? '' : ' disabled') + '>' + label +
      '<span class="n">' + list.length + '</span></button><div class="pop" hidden style="--cols:' + cols + '">' +
      inner + '</div></span>';
  }
  function closePops() {
    S.drop = '';
    root.querySelectorAll('.wpn-refine .drop[aria-expanded="true"]').forEach(function (b) {
      b.setAttribute('aria-expanded', 'false');
      if (b.nextElementSibling) { b.nextElementSibling.hidden = true; }
    });
  }
  function syncSyntaxScroll() {
    if (!S.syntax) { return; }
    var sc = syntaxBox.querySelector('.sx-body');
    if (!sc) { return; }
    var overflow = sc.scrollHeight > sc.clientHeight + 2;
    syntaxBox.classList.toggle('is-scroll', overflow);
    syntaxBox.classList.toggle('at-end', !overflow || sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2);
  }
  function fitPopover(popEl, anchorEl, opts) {
    if (!popEl || !anchorEl || !popEl.getBoundingClientRect || !anchorEl.getBoundingClientRect) { return; }
    var pad = (opts && opts.pad) || 12;
    var maxCap = (opts && opts.maxH) || 360;
    var navH = head && head.getBoundingClientRect ? head.getBoundingClientRect().height : 47;
    popEl.classList.remove('is-up');
    popEl.style.maxHeight = '';
    popEl.style.marginLeft = '';
    popEl.style.marginRight = '';
    var ar = anchorEl.getBoundingClientRect();
    var vh = window.innerHeight || 900;
    var vw = (document.documentElement && document.documentElement.clientWidth) || 1440;
    var spaceBelow = Math.floor(vh - ar.bottom - pad);
    var spaceAbove = Math.floor(ar.top - navH - pad);
    var naturalH = Math.min(maxCap, Math.max(popEl.scrollHeight || 0, popEl.offsetHeight || 0) + 4);
    var flipUp = spaceBelow < naturalH && spaceAbove > spaceBelow;
    if (flipUp) {
      popEl.classList.add('is-up');
      popEl.style.maxHeight = Math.max(140, Math.min(maxCap, spaceAbove)) + 'px';
    } else if (spaceBelow < maxCap) {
      popEl.style.maxHeight = Math.max(140, Math.min(maxCap, spaceBelow)) + 'px';
    }
    var pr = popEl.getBoundingClientRect();
    if (pr.right > vw - pad) {
      popEl.style.marginLeft = Math.floor(vw - pad - pr.right) + 'px';
    } else if (pr.left < pad) {
      popEl.style.marginLeft = Math.ceil(pad - pr.left) + 'px';
    }
  }
  function positionPopovers() {
    if (S.syntax && syntaxBox.getBoundingClientRect) {
      var sxTop = syntaxBox.getBoundingClientRect().top;
      if (sxTop > 0) {
        syntaxBox.style.setProperty('--sx-max', Math.max(240, Math.floor((window.innerHeight || 900) - sxTop - 20)) + 'px');
      }
      syncSyntaxScroll();
    }
    if (S.drop) {
      var openDrop = root.querySelector('.wpn-refine .drop[data-k="' + S.drop + '"][aria-expanded="true"]');
      if (openDrop && openDrop.nextElementSibling && !openDrop.nextElementSibling.hidden) {
        fitPopover(openDrop.nextElementSibling, openDrop, { maxH: 320 });
      }
    }
    if (S.pop) {
      var pickerEl = body.querySelector('.picker');
      var auxEl = body.querySelector('.side-aux');
      if (pickerEl && auxEl) { fitPopover(pickerEl, auxEl, { maxH: 280 }); }
    }
    if (S.fxOpen) {
      var fxDrop = body.querySelector('.fx-drop');
      var fxSide = body.querySelector('.fx-side');
      if (fxDrop && fxSide) { fitPopover(fxDrop, fxSide, { maxH: 360 }); }
    }
  }
  function closeAllPopovers(opts) {
    var skipDetail = !!(opts && opts.skipDetail);
    var restoreFocus = !!(opts && opts.restoreFocus);
    var focusTarget = null;
    if (S.drop) {
      var prevDrop = S.drop;
      closePops();
      if (restoreFocus) { focusTarget = root.querySelector('.wpn-refine .drop[data-k="' + prevDrop + '"]'); }
    }
    if (S.syntax) {
      S.syntax = false;
      renderBar();
      if (restoreFocus) { focusTarget = bar.querySelector('[data-act="syntax"]'); }
    }
    var detailChanged = false;
    if (S.pop) {
      var prevPop = S.pop;
      S.pop = null;
      detailChanged = true;
      if (restoreFocus) { focusTarget = '[data-act="' + prevPop + 'slot"]'; }
    }
    if (S.fxOpen) {
      S.fxOpen = false;
      S.fxg = '';
      detailChanged = true;
      if (restoreFocus) { focusTarget = '[data-act="fxopen"]'; }
    }
    if (detailChanged && !skipDetail && S.sel != null) {
      patchWeaponDetail(S.sel);
    }
    if (restoreFocus && focusTarget) {
      var node = typeof focusTarget === 'string' ? body.querySelector(focusTarget) : focusTarget;
      if (node && typeof node.focus === 'function') { node.focus(); }
    }
  }
  function renderFacets() {
    var html = '';
    if (S.scope === 'wpn') {
      var am = resultsWithout('ammo');
      html = '<div class="cs-facets">' + GROUPS.wpn.ammo.map(function (tok) {
        return facetBtn('ammo', tok, countIn(am, tok), hasToken(tok));
      }).join('') + '<span class="div"></span>' + FLAG_FACETS.map(function (tok) {
        var on = hasToken(tok);
        return facetBtn('', tok, on ? results.length : countIn(results, tok), on);
      }).join('') + '</div>';
    } else if (S.scope === 'armor') {
      var pt = resultsWithout('part');
      html = '<div class="cs-facets">' + GROUPS.armor.part.map(function (tok) {
        return facetBtn('part', tok, countIn(pt, tok), hasToken(tok));
      }).join('') + '</div>';
    }
    return html + '<span class="wpn-refine cs-drops">' + (S.scope === 'wpn' ? dropHtml('框架', 'frame', 3) : '') +
      dropHtml('来源', 'source', 2) + '</span>';
  }
  var prevPills = null;
  function renderConds() {
    var keys = keysOf(S.scope);
    var pills = tokens.filter(function (t) { return (t.t === 'kw' || t.t === 'w') && !isIncompleteTok(t, keys); }), seen = {};
    var animate = prevPills != null && document.activeElement !== input;
    setHtml(pillBox, pills.map(function (t) {
      var k = pillKey(t);
      seen[k] = true;
      return pillHtml(t, animate && !prevPills[k]);
    }).join('') +
      (pending && !(loads[pending] && loads[pending].failed) ? '<span class="loading">' + (pending === 'pool' ? 'Perk 池载入中…' : '说明载入中…') + '</span>' : '') +
      (pills.length > 1 ? '<button type="button" class="cs-clear" data-act="clear">清空筛选</button>' : ''));
    prevPills = seen;
    condsBox.setAttribute('data-n', pills.length);
    setHtml(hintBox, HINT[S.scope]);
    if (S.sel != null) { setHtml(rightBox, ''); return; }
    if (pending) { return; }
    var was = S.drop;
    if (setHtml(rightBox, renderFacets()) && was) {
      var again = rightBox.querySelector('.drop[data-k="' + was + '"]');
      if (again && !again.disabled) {
        again.setAttribute('aria-expanded', 'true');
        again.nextElementSibling.hidden = false;
        positionPopovers();
      } else {
        S.drop = '';
      }
    }
  }

  var SYNTAX_OPS = [
    ['且', '空格', '两条都要满足', 'is:手炮 is:烈日'],
    ['或', 'or', '满足其中一条', 'is:手炮 or is:霰弹枪'],
    ['非', '-', '排除；也可写 not', 'is:手炮 -is:专家'],
    ['组', '( )', '括号里的先算', '(is:手炮 or is:霰弹枪) is:烈日']
  ];
  var SYNTAX_KEYS = [
    ['萤火虫', '不写关键字：搜名字、框架、词条与描述'],
    ['is:烈日', '类型、元素、槽位、弹药、标志，值见右'],
    ['lgpig:T0', '小棒猪评级（支持 输出T0、>=T1、any，别名 小棒猪:）'],
    ['aegis:S', 'Aegis 评级（S–F，支持 >=A、any）'],
    ['name:合唱', '名字或英文名'],
    ['frame:适配框架', '框架；加引号是整名相同'],
    ['source:玻璃拱顶', '来源；加引号是整名相同'],
    ['season:>=26', '赛季，比较写 = > < >= <='],
    ['breaker:反屏障', '勇士克制'],
    ['perk:萤火虫', '任一栏词条，名字或说明'],
    ['perk1:高爆载荷', '固定第 1 特性栏（perk2: 为第 2 特性栏）'],
    ['col3:高爆载荷', '固定第 1–5 栏（col1:–col5:）'],
    ['perkname:"全明星"', '词条名完全相同'],
    ['perktext:填装', '词条说明'],
    ['origintrait:失时弹匣', '起源特性'],
    ['stat:射程:>=60', '属性数值，比较写法同赛季']
  ];
  var SYNTAX_OP_EX = {
    armor: ['is:泰坦 is:头盔', 'is:泰坦 or is:猎人', 'is:泰坦 -is:职业物品', '(is:泰坦 or is:猎人) is:头盔'],
    sets: ['season:凯旋纪念碑 perk:离子超频', 'is:发射基地 or is:众神殿', 'season:凯旋纪念碑 -is:铁旗', '(is:发射基地 or is:众神殿) -is:已钉选']
  };
  var SYNTAX_KEYS_SCOPE = {
    armor: [
      ['长矛警戒', '不写关键字：搜名字、特性、定位与描述'],
      ['is:泰坦', '职业、部位、标志，值见右'],
      ['lgpig:输出', '小棒猪定位（输出 / 高难 / 清怪，别名 小棒猪:）'],
      ['name:独眼面具', '名字或英文名'],
      ['source:苍白之心', '来源；加引号是整名相同'],
      ['season:>=20', '赛季，比较写 = > < >= <='],
      ['perk:长矛警戒', '异域特性名或站内说明']
    ],
    sets: [
      ['主要链锁', '不写关键字：搜名字、来源与套装效果'],
      ['is:发射基地', '来源、类型或标志，值见右'],
      ['name:光耀万钧', '名字或英文名'],
      ['source:发射基地', '来源或活动类型；加引号是整名相同'],
      ['season:凯旋纪念碑', '赛季或资料片名'],
      ['perk:主要链锁', '套装效果名']
    ]
  };
  function syntaxVals() {
    function plain(names) { return names.map(function (n) { return [n]; }); }
    if (S.scope === 'armor') {
      return [['职业', 'cls', plain(V.cls)], ['部位', 'part', plain(V.part)], ['标志', '', plain(['已钉选'])]];
    }
    if (S.scope === 'sets') { return [['标志', '', plain(['已钉选'])]]; }
    return [
      ['槽位', 'slot', plain(V.slot)],
      ['类型', 'ty', plain(namesOf(V.ty, 0))],
      ['元素', 'el', Object.keys(V.el).map(function (k) { return [V.el[k][0], V.el[k][2]]; })],
      ['弹药', 'ammo', plain(namesOf(V.am, 0))],
      ['稀有度', 'rar', plain(namesOf(V.rar))],
      ['勇士', 'br', Object.keys(V.br).map(function (k) { return [V.br[k][0], V.br[k][1]]; })],
      ['标志', '', plain(['可锻造', '可强化', '可升阶', '专家', '全息', '复刻', '已钉选'])]
    ];
  }
  function syntaxChip(text) {
    return '<button type="button" class="sx-q" data-act="setq" data-v="' + esc(text) + '">' +
      esc(text).replace(/([a-z0-9]+:)/gi, '<b>$1</b>') + '</button>';
  }
  var syntaxFor = null;
  function renderSyntax() {
    if (syntaxFor !== S.scope) {
      syntaxFor = S.scope;
      var opEx = SYNTAX_OP_EX[S.scope];
      var kRows = SYNTAX_KEYS_SCOPE[S.scope] || SYNTAX_KEYS;
      var noteHtml = S.scope === 'sets'
        ? '<p class="sx-note">套装的 <code>is:</code> 值是来源或类型名，如 <code>is:发射基地</code>；关键字也支持中文，如 <code>来源:</code>、<code>赛季:</code>。</p>'
        : S.scope === 'armor'
          ? '<p class="sx-note">关键字与值均支持中英双语，如 <code>is:titan</code>、<code>is:helmet</code>、<code>特性:长矛警戒</code>、<code>小棒猪:输出</code>。写全的值不带 <code>is:</code> 也按它算。</p>'
          : '<p class="sx-note">关键字与值均支持中英双语，如 <code>属性:射速:>=600</code>、<code>stat:rpm:>=600</code>、<code>perk:萤火虫</code>、<code>is:handcannon</code>。写全的值不带 <code>is:</code> 也按它算。</p>';
      syntaxBox.innerHTML =
        '<header class="sx-head"><h2>查询语法</h2><div class="sx-head-r"><span>点一条，填进查询框 · Esc 关闭</span>' +
        '<button type="button" class="icon-x" data-act="closepop" aria-label="关闭查询语法">×</button></div></header><div class="sx-body">' +
        '<section class="sx-c1"><h3>组合</h3>' + SYNTAX_OPS.map(function (o, idx) {
          return '<div class="sx-op"><span class="sx-ch">' + o[0] + '</span><div>' + syntaxChip(opEx ? opEx[idx] : o[3]) +
            '<p><code>' + esc(o[1]) + '</code> ' + esc(o[2]) + '</p></div></div>';
        }).join('') + '</section>' +
        '<section class="sx-c2"><h3>关键字</h3>' + kRows.map(function (row) {
          return '<div class="sx-row">' + syntaxChip(row[0]) + '<span>' + esc(row[1]) + '</span></div>';
        }).join('') + '</section>' +
        '<section class="sx-c3"><h3><code>is:</code> 的值</h3>' + syntaxVals().map(function (g) {
          return '<div class="sx-vg"><span class="sx-vl">' + g[0] + '</span><div>' + g[2].map(function (t) {
            return '<button type="button" class="sx-t" data-act="sxval"' + (g[1] ? ' data-g="' + g[1] + '"' : '') +
              ' data-v="' + esc('is:' + t[0]) + '" aria-pressed="false">' + (t[1] ? imgTag(t[1], '', '') : '') + esc(t[0]) + '</button>';
          }).join('') + '</div></div>';
        }).join('') + noteHtml + '</section></div>';
      var sxBody = syntaxBox.querySelector('.sx-body');
      if (sxBody && sxBody.addEventListener) {
        sxBody.addEventListener('scroll', syncSyntaxScroll, { passive: true });
      }
    }
    syntaxBox.querySelectorAll('.sx-t').forEach(function (b) {
      b.setAttribute('aria-pressed', hasToken(b.getAttribute('data-v')) ? 'true' : 'false');
    });
  }

  function card(i, k, dup) {
    var eager = k < N_HIGH ? 2 : k < N_EAGER ? 1 : 0;
    if (S.scope === 'sets') {
      var t = SR[i];
      return '<li><a class="wpn-card set-card" draggable="false" href="' + link('sets', i) + '" data-act="open" data-i="' + i + '">' +
        '<div><p class="nm">' + esc(t[T_NAME]) + '</p>' +
        '<div class="wpn-meta">' +
        (setSrc(t) ? '<span class="cls">' + esc(setSrc(t)) + '</span>' : '') +
        (t[T_SSN] ? '<span class="ssn">' + esc(t[T_SSN]) + '</span>' : '') + '</div>' +
        '<div class="set-lines">' + t[T_FX].map(function (f) {
          return '<span>' + pathImg(f[2], eager) + '<b>' + f[1] + ' 件</b>' + esc(f[0]) + '</span>';
        }).join('') + '</div>' +
        (t[T_TAG] ? '<div class="wpn-grades"><span>' + esc(t[T_TAG]) + '</span></div>' : '') +
        '</div></a></li>';
    }
    if (S.scope === 'armor') {
      var a = AR[i];
      var first = (a[A_PERKS] || '').split('、')[0];
      return '<li><a class="wpn-card is-exo" draggable="false" href="' + link('armor', i) + '" data-act="open" data-i="' + i + '"' +
        (a[A_ROLE] ? ' title="' + esc('小棒猪 ' + a[A_ROLE]) + '"' : '') + '>' + armorGun(a, '', eager) +
        '<div><p class="nm exo">' + esc(a[A_NAME]) + '</p><div class="wpn-meta"><span class="cls">' + V.cls[a[A_CLS]] +
        '</span><span class="cls">' + V.part[a[A_PART]] + '</span><span class="ssn">S' + a[A_SSN] + '</span></div>' +
        '<div class="wpn-frame">' + esc(first) + '</div>' +
        (a[A_ROLE] ? '<div class="wpn-grades"><span class="au-l">' + esc(a[A_ROLE]) + '</span></div>' : '') +
        '</div></a></li>';
    }
    var r = WR[i], exo = isExotic(r);
    var vt = WPN_SAME_SSN[r[W_H]] ? variantTag('wpn', r) : '';
    return '<li><a class="wpn-card' + (exo ? ' is-exo' : '') + '" draggable="false" data-el="' + r[W_EL] + '" href="' + link('wpn', i) + '" data-act="open" data-i="' + i + '"' +
      (r[W_GRADE] ? ' title="' + esc(gradeTitle(r)) + '"' : '') + '>' + gun(r, '', eager) +
      '<div><p class="nm' + (exo ? ' exo' : '') + '">' + esc(r[W_NAME]) + '</p>' + meta(r, dup) +
      '<div class="wpn-frame">' + esc(frameOf(r)[0]) + (vt ? '<span class="r-tag vtag">' + esc(vt) + '</span>' : '') + '</div>' + gradesHtml(r) + '</div></a></li>';
  }
  function meta(r, dup) {
    return '<div class="wpn-meta w">' + imgTag(V.el[r[W_EL]][2], 'el', elName(r), true) +
      '<span class="ammo-' + r[W_AMMO] + '">' + glyph(V.am[r[W_AMMO]][1], V.am[r[W_AMMO]][0]) + '</span>' +
      typeGlyph(r) +
      (r[W_BR] ? imgTag(V.br[r[W_BR]][1], 'br', V.br[r[W_BR]][0], true) : '') +
      '<span class="ssn' + (dup ? ' dup' : '') + '">S' + r[W_SSN] + '</span></div>';
  }
  function gradeStep(tok) {
    var m = /^T(\d(?:\.\d)?)$/.exec(tok);
    if (m) { return +m[1] <= 0.5 ? 1 : +m[1] <= 1.5 ? 2 : 3; }
    return tok === 'S' || tok === 'A' ? 1 : tok === 'B' || tok === 'C' ? 2 : 3;
  }
  function gradeMarks(text, letter) {
    return esc(text).replace(letter ? /^[SABCDEF]$/ : /T\d(?:\.\d)?/g, function (m) {
      return '<b class="tg tg-' + gradeStep(m) + '">' + m + '</b>';
    });
  }
  function gradeTitle(r) {
    var g = r[W_GRADE];
    return g ? [g[0] ? 'Aegis ' + g[0] : '', g[1] ? '小棒猪 ' + g[1] : ''].filter(Boolean).join('　') : '';
  }
  function gradesHtml(r) {
    var g = r[W_GRADE];
    if (!g) { return ''; }
    return '<div class="wpn-grades">' + (g[0] ? '<span class="au-a">' + gradeMarks(g[0], true) + '</span>' : '') +
      (g[1] ? '<span class="au-l">' + gradeMarks(g[1], false) + '</span>' : '') + '</div>';
  }
  function listHeadHtml() {
    if (S.scope === 'sets') {
      return '<div class="wpn-lhead is-sets" aria-hidden="true"><span>赛季</span><span></span><span>名称</span><span>来源</span><span>套装效果</span><span>标签</span></div>';
    }
    if (S.scope === 'armor') {
      return '<div class="wpn-lhead is-armor" aria-hidden="true"><span>赛季</span><span></span><span>名称</span><span>职业 · 部位</span><span>异域特性</span><span>定位</span></div>';
    }
    return '<div class="wpn-lhead" aria-hidden="true"><span></span><span></span><span></span><span>赛季</span><span></span><span>名称</span><span>类型</span><span>框架</span><span>评级</span></div>';
  }
  function listRow(i, dup) {
    if (S.scope === 'sets') {
      var t = SR[i];
      return '<li><a draggable="false" href="' + link('sets', i) + '" data-act="open" data-i="' + i + '" class="wpn-lrow">' +
        '<span class="ssn">' + esc(t[T_SSN]) + '</span><span class="gun sm">' + pathImg(t[T_FX][0] ? t[T_FX][0][2] : '') + '</span>' +
        '<span class="nm">' + esc(t[T_NAME]) + '</span><span class="ty">' + esc(setSrc(t)) +
        '</span><span class="fr">' +
        esc(t[T_FX].map(function (f) { return f[1] + ' 件 ' + f[0]; }).join(' · ')) +
        '</span><span class="wpn-grades">' + (t[T_TAG] ? '<span>' + esc(t[T_TAG]) + '</span>' : '') + '</span></a></li>';
    }
    if (S.scope === 'armor') {
      var a = AR[i];
      return '<li><a draggable="false" href="' + link('armor', i) + '" data-act="open" data-i="' + i + '" class="wpn-lrow"' +
        (a[A_ROLE] ? ' title="' + esc('小棒猪 ' + a[A_ROLE]) + '"' : '') + '>' +
        '<span class="ssn">S' + a[A_SSN] + '</span>' + armorGun(a, 'sm') + '<span class="nm exo">' + esc(a[A_NAME]) +
        '</span><span class="ty">' + V.cls[a[A_CLS]] + ' · ' + V.part[a[A_PART]] + '</span><span class="fr">' +
        esc(a[A_PERKS]) + '</span><span class="wpn-grades">' +
        (a[A_ROLE] ? '<span class="au-l">' + esc(a[A_ROLE]) + '</span>' : '') + '</span></a></li>';
    }
    var r = WR[i], g = r[W_GRADE];
    var fr = frameOf(r);
    var vt = WPN_SAME_SSN[r[W_H]] ? variantTag('wpn', r) : '';
    return '<li><a draggable="false" href="' + link('wpn', i) + '" data-act="open" data-i="' + i + '" class="wpn-lrow"' +
      (g ? ' title="' + esc(gradeTitle(r)) + '"' : '') + '>' +
      imgTag(V.el[r[W_EL]][2], 'el', elName(r)) +
      '<span class="ammo-' + r[W_AMMO] + ' wpn-meta">' + glyph(V.am[r[W_AMMO]][1], V.am[r[W_AMMO]][0]) + '</span>' +
      (r[W_BR] ? imgTag(V.br[r[W_BR]][1], 'br', V.br[r[W_BR]][0]) : '<span></span>') +
      '<span class="ssn' + (dup ? ' dup' : '') + '">S' + r[W_SSN] + '</span>' + gun(r, 'sm') +
      '<span class="nm' + (isExotic(r) ? ' exo' : '') + '">' + esc(r[W_NAME]) + '</span><span class="ty">' +
      typeGlyph(r) + esc(typeName(r)) + '</span>' +
      '<span class="fr">' + imgTag(fr[1]) + esc(fr[0]) + (vt ? '<span class="r-tag vtag">' + esc(vt) + '</span>' : '') + '</span><span class="wpn-grades">' +
      (g ? (g[0] ? '<span class="au-a">' + gradeMarks(g[0], true) + '</span>' : '') +
        (g[1] ? '<span class="au-l">' + gradeMarks(g[1], false) + '</span>' : '') : '') + '</span></a></li>';
  }
  function link(scope, i) {
    var u = new URLSearchParams();
    if (scope !== 'wpn') { u.set('s', scope); }
    if (S.q) { u.set('q', S.q); }
    u.set('w', rowsOf(scope)[i][0]);
    return '?' + u.toString();
  }

  var observer = null;
  function batches(list, render, box, cls, targetScrollY) {
    if (observer) { observer.disconnect(); observer = null; }
    var ol = document.createElement('ol');
    ol.className = cls;
    box.appendChild(ol);
    var at = 0;
    function more() {
      var end = Math.min(list.length, at ? (Math.floor(at / BATCH) + 1) * BATCH : N_EAGER), html = '';
      for (var k = at; k < end; k++) { html += render(list[k], k); }
      ol.insertAdjacentHTML('beforeend', html);
      at = end;
      if (at < list.length) {
        var sentinel = ol.lastElementChild;
        observer = new IntersectionObserver(function (es) {
          if (es[0].isIntersecting) { observer.disconnect(); more(); }
        }, { rootMargin: '240px' });
        observer.observe(sentinel);
      }
    }
    more();
    if (targetScrollY > 0 && document.documentElement) {
      var wantH = targetScrollY + (window.innerHeight || 900) + 200;
      while (at < list.length && (document.documentElement.scrollHeight || 0) < wantH) {
        if (observer) { observer.disconnect(); observer = null; }
        more();
      }
    }
  }
  function restoreBrowseScroll(y) {
    var target = Math.max(0, y || 0);
    if (!target) { return; }
    window.scrollTo(0, target);
    requestAnimationFrame(function () {
      if (S.sel == null) { window.scrollTo(0, target); }
    });
  }

  function emptyState() {
    var top = tree && tree.op === 'and' ? tree.xs : tree ? [tree] : [];
    var noun = S.scope === 'armor' ? '异域护甲' : S.scope === 'sets' ? '护甲套装' : '武器';
    var clearWrap = S.q ? '<div class="empty-acts"><button type="button" class="op empty-clear" data-act="clear">清空筛选</button></div>' : '';
    if (top.length < 2) {
      return '<div class="empty"><h3>无匹配的' + noun + '</h3><p>请尝试其他关键词，或点击右上角「语法」查看查询规则。</p>' + clearWrap + '</div>';
    }
    var btns = top.map(function (node, k) {
      var rest = top.filter(function (_, j) { return j !== k; });
      var n = run(S.scope, rest.length === 1 ? rest[0] : { op: 'and', xs: rest }).length;
      var t = node.tok || (node.x && node.x.tok);
      var raw = t ? S.q.slice(t.a, t.b) : '';
      return t ? '<button type="button" class="toggle" data-act="unpill" data-a="' + t.a + '" data-b="' + t.b + '">去掉 <code>' +
        esc(raw) + '</code><span class="n">' + n + '</span></button>' : '';
    }).join('');
    return '<div class="empty"><h3>无同时满足全部条件的' + noun + '</h3><p>移除单个条件后的匹配数量：</p><div class="wpn-row">' + btns + '</div>' + clearWrap + '</div>';
  }
  var wallList = null;
  function renderBrowse() {
    detailKey = '';
    rail = null;
    body.innerHTML = '';
    if (pending) {
      body.innerHTML = loads[pending] && loads[pending].failed ? '<p class="empty">查询所需数据载入失败，无法显示结果。</p>' : SKELETON;
      return;
    }
    if (!results.length) { S.pendingScrollY = 0; body.innerHTML = emptyState(); return; }
    var restoreY = S.pendingScrollY || 0;
    S.pendingScrollY = 0;
    var names = {};
    if (S.scope === 'wpn') {
      results.forEach(function (i) { var n = WR[i][W_NAME]; names[n] = (names[n] || 0) + 1; });
    }
    if (S.view === 'list') {
      var listCls = 'wpn-list' + (S.scope === 'armor' ? ' is-armor' : S.scope === 'sets' ? ' is-sets' : '');
      body.innerHTML = listHeadHtml();
      batches(results, function (i) {
        return listRow(i, S.scope === 'wpn' && names[WR[i][W_NAME]] > 1);
      }, body, listCls, restoreY);
      restoreBrowseScroll(restoreY);
      return;
    }
    batches(results, function (i, k) {
      return card(i, k, S.scope === 'wpn' && names[WR[i][W_NAME]] > 1);
    }, body, 'wpn-grid', restoreY);
    var wall = body.querySelector('.wpn-grid');
    if (wall && wallList && !sameList(wallList, results)) { wall.classList.add('swap'); }
    wallList = results;
    restoreBrowseScroll(restoreY);
  }

  function railRow(scope, i, current) {
    var rows = rowsOf(scope), r = rows[i];
    if (scope === 'sets') {
      var ssub = esc([setSrc(r), r[T_SSN]].filter(Boolean).join(' · '));
      return '<li><a href="' + link('sets', i) + '" data-act="open" data-i="' + i + '" data-scope="sets"' +
        (i === current && S.scope === 'sets' ? ' aria-current="page"' : '') + '>' +
        '<span class="gun sm">' + pathImg(r[T_FX][0] ? r[T_FX][0][2] : '') + '</span>' +
        '<span><span class="nm">' + esc(r[T_NAME]) + '</span><span class="sub">' + ssub + '</span></span></a></li>';
    }
    var rvt = scope === 'wpn' && WPN_SAME_SSN[r[W_H]] ? variantTag('wpn', r) : '';
    var sub = scope === 'armor' ? V.cls[r[A_CLS]] + ' · ' + V.part[r[A_PART]] + ' · S' + r[A_SSN]
      : imgTag(V.el[r[W_EL]][2]) + 'S' + r[W_SSN] + ' · ' + esc(typeName(r)) + (rvt ? ' · ' + esc(rvt) : '');
    var exo = scope === 'armor' || isExotic(r);
    return '<li><a href="' + link(scope, i) + '" data-act="open" data-i="' + i + '" data-scope="' + scope + '"' +
      (i === current && scope === S.scope ? ' aria-current="page"' : '') + '>' +
      (scope === 'armor' ? armorGun(r, 'sm') : gun(r, 'sm')) + '<span><span class="nm' + (exo ? ' exo' : '') + '">' +
      esc(r[1]) + '</span><span class="sub">' + sub + '</span></span></a></li>';
  }
  function railPinsHtml() {
    var pinned = pins.map(function (p) {
      var pre = p.slice(0, 1), scope = pre === 'a' ? 'armor' : pre === 't' ? 'sets' : 'wpn';
      var i = BY_HASH[scope][p.slice(2)];
      return i == null ? '' : railRow(scope, i, S.sel);
    }).join('');
    return pinned ? '<div class="rail-head"><b>钉选</b>' + pins.length + '<span class="op-sep"></span>' +
      '<button type="button" class="op is-sm" data-act="unpinall">清空</button></div><ol class="rail-list">' + pinned + '</ol>' : '';
  }
  function renderRail() {
    var pinnedHtml = railPinsHtml();
    return '<div class="rail-off"' + (S.railOff ? '' : ' hidden') + '><button type="button" class="op" data-act="rail" aria-label="展开结果栏">›</button>' +
      '<span class="n">' + results.length + '</span></div>' +
      '<nav class="wpn-rail" aria-label="结果"' + (S.railOff ? ' hidden' : '') + '><span class="grip" data-act="grip"></span>' +
      '<div class="rail-pins"' + (pinnedHtml ? '' : ' hidden') + '>' + pinnedHtml + '</div>' +
      '<div class="rail-head"><b>结果</b>' + results.length + '<span class="op-sep"></span>' +
      '<button type="button" class="op is-sm" data-act="close">返回</button></div><ol class="rail-list rail-hits"></ol></nav>';
  }
  var rail = null;
  function sameList(a, b) {
    if (!a || a.length !== b.length) { return false; }
    for (var k = 0; k < a.length; k++) { if (a[k] !== b[k]) { return false; } }
    return true;
  }
  function ensureRail(minRows, top) {
    if (!rail || S.railOff || !rail.more) { return; }
    var pos = rail.list.indexOf(S.sel);
    var target = Math.max(minRows || 0, pos >= 0 ? pos + 1 : 0);
    if (rail.at === 0 ? rail.list.length > 0 : target > rail.at) { rail.more(target - rail.at); }
    if (top) { rail.el.scrollTop = top; }
  }
  function syncRailVisibility() {
    if (!rail || rail.split.classList.contains('is-off') === S.railOff) { return; }
    if (S.railOff) { rail.savedTop = rail.el.scrollTop || 0; }
    rail.split.classList.toggle('is-off', S.railOff);
    if (rail.off) { rail.off.hidden = !S.railOff; }
    rail.el.hidden = S.railOff;
    sideColLeftCache = null;
    ensureRail(0, rail.savedTop);
  }
  function syncRailCurrent(scrollIntoView) {
    if (!rail) { return; }
    rail.cur.forEach(function (a) { a.removeAttribute('aria-current'); });
    rail.cur = [];
    if (S.sel == null) { return; }
    var pa = rail.pins && rail.pins.querySelector('a[data-scope="' + S.scope + '"][data-i="' + S.sel + '"]');
    if (pa) { pa.setAttribute('aria-current', 'page'); rail.cur.push(pa); }
    var pos = rail.list.indexOf(S.sel);
    if (!rail.hits || pos < 0) { return; }
    ensureRail(pos + 1, 0);
    var li = rail.hits.children && rail.hits.children[pos];
    var ha = (li && li.firstElementChild) || rail.hits.querySelector('a[data-scope="' + S.scope + '"][data-i="' + S.sel + '"]');
    if (!ha) { return; }
    ha.setAttribute('aria-current', 'page');
    rail.cur.push(ha);
    if (scrollIntoView && !S.railOff && typeof ha.scrollIntoView === 'function') {
      var rr = rail.el.getBoundingClientRect && rail.el.getBoundingClientRect();
      var hr = ha.getBoundingClientRect && ha.getBoundingClientRect();
      if (!rr || !hr || hr.top < rr.top || hr.bottom > rr.bottom) { ha.scrollIntoView({ block: 'nearest' }); }
    }
  }
  function renderSplit() {
    if (rail && rail.scope === S.scope && rail.q === S.q && sameList(rail.list, results)) {
      syncRailVisibility();
      var nextPinsKey = pins.join(',');
      if (nextPinsKey !== rail.pinsKey) {
        rail.pinsKey = nextPinsKey;
        if (rail.pins) { var ph = railPinsHtml(); rail.pins.innerHTML = ph; rail.pins.hidden = !ph; }
      }
      syncRailCurrent(true);
      renderDetail();
      return;
    }
    if (observer) { observer.disconnect(); observer = null; }
    var same = rail && rail.scope === S.scope && sameList(rail.list, results);
    var keepTop = same ? (rail.el.scrollTop || 0) : 0, keepRows = same ? rail.at : 0;
    body.innerHTML = '<div class="wpn-split' + (S.railOff ? ' is-off' : '') + '" style="--rail:' + clampRail(S.rail) + 'px">' +
      renderRail() + '<div class="wpn-detail"></div></div>';
    var split = body.querySelector('.wpn-split'), el = split && split.querySelector('.wpn-rail'), hits = el && el.querySelector('.rail-hits');
    rail = hits ? {
      split: split, el: el, off: split.querySelector('.rail-off'), pins: el.querySelector('.rail-pins'),
      hits: hits, list: results, scope: S.scope, q: S.q, pinsKey: pins.join(','), at: 0, savedTop: 0, cur: [], more: null
    } : null;
    if (rail) {
      var r = rail;
      r.more = function (want) {
        if (r.at >= r.list.length) { return; }
        var end = Math.min(r.list.length, r.at + Math.max(BATCH, want || 0)), html = '';
        for (var k = r.at; k < end; k++) { html += railRow(S.scope, r.list[k], S.sel); }
        r.hits.insertAdjacentHTML('beforeend', html);
        r.at = end;
        if (observer) { observer.disconnect(); observer = null; }
        if (r.at < r.list.length) {
          observer = new IntersectionObserver(function (es) {
            if (es[0].isIntersecting) { observer.disconnect(); observer = null; r.more(); }
          }, { root: r.el, rootMargin: '400px' });
          if (r.hits.lastElementChild) { observer.observe(r.hits.lastElementChild); }
        }
      };
      ensureRail(keepRows, keepTop);
      syncRailCurrent(!keepTop);
    }
    renderDetail();
  }

  var linkObs = null, linkMat = null, lastSideFxHtml = '';
  var STILL = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function drawPerkLinks(m) {
    if (!m) { return; }
    var cols = m.querySelectorAll('.col');
    var multiRow = false;
    for (var ci = 0; ci < cols.length; ci++) {
      if (cols[ci].querySelectorAll('.plug').length > 1) { multiRow = true; break; }
    }
    var svg = m.querySelector(':scope > svg.links');
    if (!multiRow) {
      if (svg) { svg.remove(); }
      return;
    }
    var r = m.getBoundingClientRect(), pts = [];
    for (var cj = 0; cj < cols.length; cj++) {
      var btn = cols[cj].querySelector('.plug[aria-pressed="true"]');
      var ico = btn && btn.querySelector('.ico');
      if (!ico) { continue; }
      var iq = ico.getBoundingClientRect();
      var bits = btn.classList.contains('is-cat') ? 4 : btn.classList.contains('by-al') ? 3 : btn.classList.contains('by-a') ? 1 : btn.classList.contains('by-l') ? 2 : 0;
      pts.push({
        x: iq.left - r.left + iq.width / 2,
        y: iq.top - r.top + iq.height / 2,
        bits: bits
      });
    }
    if (pts.length < 2) {
      if (svg) { svg.remove(); }
      return;
    }
    function endColor(bits) {
      return bits === 4 ? 'var(--c-exotic)' : bits === 3 ? '#ff56de' : bits === 1 ? 'var(--au-aegis)' : bits === 2 ? 'var(--au-lgpig)' : 'var(--bone)';
    }
    var defs = [], segs = [], fullD = 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
    for (var k = 0; k < pts.length - 1; k++) {
      var a = pts[k], b = pts[k + 1];
      var mx = ((a.x + b.x) / 2).toFixed(1);
      var curve = ' C' + mx + ' ' + a.y.toFixed(1) + ' ' + mx + ' ' + b.y.toFixed(1) +
        ' ' + b.x.toFixed(1) + ' ' + b.y.toFixed(1);
      fullD += curve;
      var d = 'M' + a.x.toFixed(1) + ' ' + a.y.toFixed(1) + curve;
      var gid = 'link-g-' + k;
      var c1 = endColor(a.bits), c2 = endColor(b.bits);
      var stops = (a.bits === 3 && b.bits === 3)
        ? '<stop offset="0%" stop-color="#ff56de"/><stop offset="38%" stop-color="#fff5fe"/><stop offset="66%" stop-color="#82edff"/><stop offset="100%" stop-color="#ff73b9"/>'
        : (a.bits === 3
            ? '<stop offset="0%" stop-color="#ff56de"/><stop offset="32%" stop-color="#82edff"/><stop offset="100%" stop-color="' + c2 + '"/>'
            : (b.bits === 3
                ? '<stop offset="0%" stop-color="' + c1 + '"/><stop offset="68%" stop-color="#82edff"/><stop offset="100%" stop-color="#ff56de"/>'
                : '<stop offset="0%" stop-color="' + c1 + '"/><stop offset="100%" stop-color="' + c2 + '"/>'));
      defs.push('<linearGradient id="' + gid + '" gradientUnits="userSpaceOnUse" x1="' + a.x.toFixed(1) +
        '" y1="' + a.y.toFixed(1) + '" x2="' + b.x.toFixed(1) + '" y2="' + b.y.toFixed(1) + '">' + stops + '</linearGradient>');
      segs.push('<path d="' + d + '" fill="none" stroke="url(#' + gid + ')" stroke-opacity=".62" stroke-width="1.5" stroke-linecap="round"/>');
    }
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'links');
      svg.setAttribute('aria-hidden', 'true');
      m.prepend(svg);
    }
    svg.innerHTML = '<defs>' + defs.join('') + '</defs>' + segs.join('') +
      (STILL ? '' : '<circle r="2.2" style="fill:var(--bone)"><animateMotion dur="' + (pts.length * 1.1).toFixed(1) +
        's" repeatCount="indefinite" path="' + fullD + '"/></circle>');
  }
  function perkLinks() {
    var m = body.querySelector('.matrix');
    if (!m) {
      if (linkObs) { linkObs.disconnect(); linkObs = null; linkMat = null; }
      return;
    }
    drawPerkLinks(m);
    if (linkMat !== m) {
      if (linkObs) { linkObs.disconnect(); }
      linkMat = m;
      linkObs = new ResizeObserver(function () {
        sideColLeftCache = null;
        drawPerkLinks(m);
      });
      linkObs.observe(m);
    }
  }
  var detailKey = '';
  function restoreDetailFocus(box, f) {
    if (!f) { return; }
    var sel = '[data-act="' + f.act + '"]' +
      (f.col != null ? '[data-col="' + f.col + '"]' : '') +
      (f.plug != null ? '[data-plug="' + f.plug + '"]' : '') +
      (f.v != null ? '[data-v="' + f.v + '"]' : '');
    var next = box.querySelector(sel);
    if (next && typeof next.focus === 'function') { next.focus({ preventScroll: true }); }
  }
  function renderDetail() {
    var box = body.querySelector('.wpn-detail');
    if (!box) { return; }
    if (hoverRaf) { cancelAnimationFrame(hoverRaf); hoverRaf = 0; }
    hoverPlugEl = null;
    sideColLeftCache = null;
    if (linkObs) { linkObs.disconnect(); linkObs = null; linkMat = null; }
    var ae = document.activeElement, f = null;
    if (ae && box.contains(ae) && ae.closest) {
      var ctrl = ae.closest('[data-act]');
      if (ctrl) {
        f = { act: ctrl.getAttribute('data-act'), col: ctrl.getAttribute('data-col'),
              plug: ctrl.getAttribute('data-plug'), v: ctrl.getAttribute('data-v') };
      }
    }
    var i = S.sel, nextKey = S.scope + ':' + i;
    var swap = detailKey !== '' && detailKey !== nextKey;
    if (S.scope === 'sets' || S.scope === 'armor') {
      if (!T) { box.innerHTML = loads.text && loads.text.failed ? '<p class="empty">说明载入失败。</p>' : '<p class="loading">说明载入中…</p>'; need('text', renderDetail); return; }
      detailKey = nextKey;
      box.innerHTML = S.scope === 'sets' ? setDetail(i, swap) : armorDetail(i, swap);
      restoreDetailFocus(box, f);
      return;
    }
    if (!P) { box.innerHTML = loads.pool && loads.pool.failed ? '<p class="empty">Perk 池载入失败。</p>' : '<p class="loading">Perk 池载入中…</p>'; need('pool', renderDetail); return; }
    if (!T) { need('text', renderDetail); }
    detailKey = nextKey;
    statShown = {};
    box.innerHTML = weaponDetail(i, swap);
    lastSideFxHtml = sideFx(i);
    perkLinks();
    if (S.statsMode === 'pvp' && PVP) { PVP.kickPvpAnim(); }
    if (S.pop || S.fxOpen || S.drop || S.syntax) { positionPopovers(); }
    restoreDetailFocus(box, f);
  }

  function setSrc(t) { return t[T_SRC] || t[T_KIND] || ''; }

  function usedByHtml(hash) {
    var got = T && T.bd ? T.bd[String(hash)] : null;
    if (!got || !got.length) { return ''; }
    var cat = BD_CAT || window.starsideCatalog;
    if (!cat || !window.starsideCard) {
      if (bdCatFailed) {
        return '<section><h3 class="sub-label">用过它的配装<b class="n">' + got.length +
          '</b></h3><p class="src">配装目录载入失败，请刷新重试。</p></section>';
      }
      needBuildsCatalog();
      return '<section><h3 class="sub-label">用过它的配装<b class="n">' + got.length +
        '</b></h3><p class="src">配装载入中…</p></section>';
    }
    var aegisCount = 0;
    var allCards = [];
    var otherCards = [];
    var builds = cat.builds || [];
    for (var idx = 0; idx < got.length; idx++) {
      var b = builds[got[idx]];
      if (!b) { continue; }
      var html = window.starsideCard.cardHtml(b, cat, {
        prefix: '../',
        hrefPrefix: '../builds/'
      });
      allCards.push(html);
      if (b.by && b.by.indexOf('Aegis') !== -1) { aegisCount++; }
      else { otherCards.push(html); }
    }
    if (!allCards.length) { return ''; }
    var cards = S.hideAegis && aegisCount ? otherCards : allCards;
    var countText = S.hideAegis && aegisCount ? (cards.length + ' / ' + allCards.length) : String(allCards.length);
    var toggleBtn = aegisCount
      ? '<button type="button" class="toggle op" data-act="usedaegis" aria-pressed="' +
        (S.hideAegis ? 'true' : 'false') + '">隐藏 Aegis (' + aegisCount + ')</button>'
      : '';
    var listHtml = cards.length
      ? '<ul class="entries used-builds">' + cards.join('') + '</ul>'
      : '<p class="src">已隐藏 ' + aegisCount + ' 套 Aegis 配装。</p>';
    return '<section><h3 class="sub-label">用过它的配装<b class="n">' + countText +
      '</b>' + toggleBtn + '</h3>' + listHtml + '</section>';
  }

  var AUTHOR = { Aegis: 'AEGIS', LGpig: '小棒猪' };
  var AUTHOR_NOTE = {
    Aegis: '顶级速通大神，理解偏速通',
    LGpig: '很小很小的棒猪，更符合国内理解'
  };
  var HALO = { 1: ['by-a', 'Aegis 推荐'], 2: ['by-l', '小棒猪推荐'], 3: ['by-al', '双方共同推荐'] };
  function plugBadgeSpec(cell, marks, pressed, fixed, ammo, res) {
    var p = shownPlug(cell), bits = marks[cell[0]] || 0;
    var showBadge = pressed && hasPerkBadge(p, ammo, res && res.magBaseCap, fixed);
    var badge = '', tipParts = bits ? [HALO[bits][1]] : [];
    if (showBadge) {
      var ph = P.p[p][P_HASH], isEC = !!ELEMENTAL_CAPACITOR_HASHES[ph];
      var isPI = !!(PVP_CHRONO_PERKS[ph] && PVP_CHRONO_PERKS[ph].kind === 'precisionInstrument');
      var spec = resolveAmmoSpec(perkSpec(p), ammo), step = perkStepOf(p, ammo, false, fixed);
      var total = perkSteps(spec, p, ammo, res && res.magBaseCap);
      var ecKeys = ['3', '2', '4', '7', '6'];
      var inner = isEC
        ? (step < 0 ? '−' : imgTag(V.el[ecKeys[step] || '3'][2], 'element-icon', ELEMENTAL_CAPACITOR_ZH[step], true))
        : (step < 0
            ? (isPI ? '<span class="stack-current">0</span><span class="stack-max">/' + total + '</span>' : '−')
            : (total > 1
                ? '<span class="stack-current">×' + (step + 1) + '</span><span class="stack-max">/' + total + '</span>'
                : '<span class="stack-current">✓</span>'));
      tipParts.push(isEC ? (step < 0 ? '点击选择分支元素' : '元素电容：' + ELEMENTAL_CAPACITOR_ZH[step] + '（点击切换）') :
        (isPI ? (step < 0 ? '0 层起步（随命中递增，点击预设初始层数）' : '初始 ' + (step + 1) + ' 层（点击递增，满层再点取消）') :
          (total > 1 ? '点击递增层数，满层再点取消' : (fixed ? '点击切换生效状态' : '点击取消选中'))));
      badge = '<span class="perk-stack-badge' + (step < 0 && !isPI ? ' deactivated' : '') +
        (isEC && step >= 0 ? ' element-badge' : '') + '">' + inner + '</span>';
    }
    return { p: p, bits: bits, showBadge: showBadge, badge: badge, title: tipParts.join(' · ') };
  }
  function plugButton(c, cell, marks, pressed, fixed, ammo, res) {
    var spec = plugBadgeSpec(cell, marks, pressed, fixed, ammo, res);
    var cls = 'plug' + (cell[1] >= 0 ? ' is-enh' : '') + (spec.bits ? ' ' + HALO[spec.bits][0] : '') +
      (S.hoverPlug && S.hoverPlug.col === c && S.hoverPlug.plug === spec.p ? ' is-hover' : '') +
      (fixed ? ' fixed' : '') + (spec.showBadge ? ' has-badge' : '');
    return '<button type="button" class="' + cls + '" aria-pressed="' + (pressed ? 'true' : 'false') + '"' +
      (spec.title ? ' title="' + esc(spec.title) + '"' : '') +
      ' data-act="perk" data-col="' + c + '" data-plug="' + spec.p + '">' +
      '<span class="ico">' + imgTag(P.p[spec.p][P_ICON], '', '', true) + spec.badge + '</span><span class="nm">' + esc(plugName(spec.p)) + '</span></button>';
  }
  function patchMatrixInPlace(mat, i, roll, res) {
    var r = WR[i], pr = poolRow(i), cols = pr[2], marks = marksOf(i), ammo = ammoEn(V.am[r[W_AMMO]][0]);
    var colEls = mat.querySelectorAll('.col');
    var expectCols = cols.length + (pr[8].length ? 1 : 0);
    if (colEls.length !== expectCols) {
      mat.innerHTML = matrixInnerHtml(i, roll, res);
      return;
    }
    for (var c = 0; c < cols.length; c++) {
      var cells = cellsOf(cols[c]), fixed = cells.length === 1;
      var btns = colEls[c].querySelectorAll('.plug[data-act="perk"]');
      if (btns.length !== cells.length) {
        mat.innerHTML = matrixInnerHtml(i, roll, res);
        return;
      }
      for (var k = 0; k < cells.length; k++) {
        var btn = btns[k], cell = cells[k], p = shownPlug(cell);
        var pressed = roll.sel[c] === p;
        var nextPressed = pressed ? 'true' : 'false';
        if (btn.getAttribute('aria-pressed') !== nextPressed) { btn.setAttribute('aria-pressed', nextPressed); }
        btn.classList.remove('is-hover');
        var spec = plugBadgeSpec(cell, marks, pressed, fixed, ammo, res);
        btn.classList.toggle('has-badge', spec.showBadge);
        if (spec.title) {
          if (btn.getAttribute('title') !== spec.title) { btn.setAttribute('title', spec.title); }
        } else if (btn.hasAttribute('title')) {
          btn.removeAttribute('title');
        }
        var ico = btn.querySelector('.ico');
        if (ico) {
          var oldBadge = ico.querySelector('.perk-stack-badge');
          if (!spec.showBadge) {
            if (oldBadge) { oldBadge.remove(); }
            btn._badgeHtml = '';
          } else if (btn._badgeHtml !== spec.badge || !oldBadge) {
            if (oldBadge) { oldBadge.remove(); }
            ico.insertAdjacentHTML('beforeend', spec.badge);
            btn._badgeHtml = spec.badge;
          }
        }
      }
    }
    if (pr[8].length) {
      var catBtns = colEls[cols.length].querySelectorAll('.plug[data-act="cat"]');
      for (var ci = 0; ci < catBtns.length; ci++) {
        var cb = catBtns[ci];
        var nextCat = roll.cat === +cb.getAttribute('data-v') ? 'true' : 'false';
        if (cb.getAttribute('aria-pressed') !== nextCat) { cb.setAttribute('aria-pressed', nextCat); }
        cb.classList.remove('is-hover');
      }
    }
    hoverPlugEl = null;
  }
  function haloLegend(bits, hasBoth) {
    if (!bits) { return ''; }
    return '<span class="aside halo-key">' +
      (bits & 1 ? '<span class="hk-item" title="Aegis：' + esc(AUTHOR_NOTE.Aegis) + '"><i class="by-a"></i>Aegis 推荐</span>' : '') +
      (bits & 2 ? '<span class="hk-item" title="小棒猪：' + esc(AUTHOR_NOTE.LGpig) + '"><i class="by-l"></i>小棒猪推荐</span>' : '') +
      (hasBoth ? '<span class="hk-item"><i class="by-al"></i>双方共同推荐</span>' : '') + '</span>';
  }
  function haloNotes(bits) {
    var items = [];
    if (bits & 1) { items.push('<span class="hn-item by-a"><b>Aegis</b>' + AUTHOR_NOTE.Aegis + '</span>'); }
    if (bits & 2) { items.push('<span class="hn-item by-l"><b>小棒猪</b>' + AUTHOR_NOTE.LGpig + '</span>'); }
    return items.length ? '<div class="halo-notes">' + items.join('') + '</div>' : '';
  }
  function tierText(i, roll, mw) {
    if (!roll.mw) { return 'T' + roll.t + ' 加成在装上大师杰作之后生效'; }
    var pr = poolRow(i), group = P.g[pr[0]], names = [];
    for (var g = 0; g < group.length; g++) {
      var s = group[g][0];
      if (pr[1][g] == null || !mw.tier[s]) { continue; }
      if (mw.opt && s === mw.opt[1]) { names.unshift(P.s[s][1]); } else { names.push(P.s[s][1]); }
    }
    return 'T' + roll.t + ' 加成：' + names.join('、') + ' 各 +' + roll.t;
  }
  function matrixInnerHtml(i, roll, res) {
    var r = WR[i], pr = poolRow(i), cols = pr[2], marks = marksOf(i), ammo = ammoEn(V.am[r[W_AMMO]][0]);
    var html = cols.map(function (col, c) {
      var cells = cellsOf(col), fixed = cells.length === 1;
      return '<div class="col"><h4>' + esc(P.lb[col[0]]) + '</h4>' + cells.map(function (cell) {
        return plugButton(c, cell, marks, roll.sel[c] === shownPlug(cell), fixed, ammo, res);
      }).join('') + '</div>';
    }).join('');
    if (pr[8].length) { html += catalystColumn(i, roll); }
    return html;
  }
  function catalystColumn(i, roll) {
    var cats = poolRow(i)[8], multi = cats.length > 1;
    var btns = cats.map(function (p, idx) {
      var k = idx + 1, on = roll.cat === k;
      var lines = T && T.cp[p] && T.cp[p].length ? T.cp[p] : null;
      var label = lines && lines.length === 1 ? lines[0][0] : plugName(p);
      var hoverCls = S.hoverPlug && S.hoverPlug.cat === k ? ' is-hover' : '';
      return '<button type="button" class="plug is-cat' + hoverCls +
        '" aria-pressed="' + (on ? 'true' : 'false') +
        '" data-act="cat" data-v="' + k + '" data-plug="' + p + '">' +
        '<span class="ico">' + imgTag(P.p[p][P_ICON], '', '', true) + '</span>' +
        '<span class="nm">' + esc(label) + '</span></button>';
    }).join('');
    return '<div class="col col-cat"><h4><span class="col-cat-t">催化剂</span>' +
      (multi ? '<span class="col-sub">' + cats.length + ' 选 1</span>' : '') +
      '</h4>' + btns + '</div>';
  }
  function catMetaHtml(i) {
    var ci = T && T.ci && T.ci[i];
    if (!ci || (!ci[0] && !ci[1])) { return ''; }
    var rows = [];
    if (ci[0]) { rows.push('<div><dt>催化来源</dt><dd>' + esc(ci[0]) + '</dd></div>'); }
    if (ci[1]) { rows.push('<div><dt>解锁进度</dt><dd>' + esc(ci[1]) + '</dd></div>'); }
    return '<dl class="cat-meta">' + rows.join('') + '</dl>';
  }
  function oneActsHtml(scope, i) {
    var pinned = isPinned(scope, i);
    return '<div class="one-acts"><button type="button" class="op" data-act="copylink">复制链接</button>' +
      '<button type="button" class="toggle" data-act="pin" aria-pressed="' + (pinned ? 'true' : 'false') + '">' +
      (pinned ? '已钉选' : '钉选') + '</button></div>';
  }
  function weaponDetail(i, anim) {
    var r = WR[i], pr = poolRow(i), roll = rollOf(i), rep = r[W_REP];
    var cols = pr[2];
    var swap = S.hoverPlug ? (S.hoverPlug.cat != null ? { cat: S.hoverPlug.cat } : { col: S.hoverPlug.col, plug: S.hoverPlug.plug }) : null;
    var res = compute(i, roll);
    var ghost = swap ? compute(i, roll, swap) : null;
    var matrix = matrixInnerHtml(i, roll, res);
    var totalCols = cols.length + (pr[8].length ? 1 : 0);
    var marks = marksOf(i), haloBits = 0, hasBoth = false;
    cols.forEach(function (col) {
      cellsOf(col).forEach(function (cell) {
        var b = marks[cell[0]] || 0;
        haloBits |= b;
        if (b === 3) { hasBoth = true; }
      });
    });
    var dirty = !sameRoll(roll, defaultRoll(i));
    var parts = [];
    parts.push('<header class="one-head">' + gun(r, 'lg', 2) + '<div><h2' + (isExotic(r) ? ' class="exo"' : '') + '>' +
      esc(r[W_NAME]) + '</h2><p class="en">' + esc(enOf('wpn', i)) + '</p><p class="lore">' +
      (T && T.fw[i] >= 0 ? esc(T.FL[T.fw[i]]) : '') + '</p></div>' + oneActsHtml('wpn', i) + '</header>');
    parts.push('<div class="one-main">');
    if (isExotic(r) && T && T.xs[rep]) { parts.push(exoticBlock(T.xs[rep])); }
    parts.push('<section><h3 class="sub-label">词条' + haloLegend(haloBits, hasBoth) +
      (dirty ? '<button type="button" class="op is-sm" data-act="resetroll">重置配置</button>' : '') +
      '</h3>' + haloNotes(haloBits) + '<div class="matrix' + (totalCols >= 6 ? ' is-dense' : '') + '"' +
      (totalCols > 5 ? ' style="--cols:' + totalCols + '"' : '') + '>' + matrix + '</div>' +
      (pr[8].length ? catMetaHtml(i) : '') + '</section>');
    var say = weaponSays(i);
    if (say) { parts.push('<section><h3 class="sub-label">作者评语</h3><div class="says">' + saysHtml(say) + '</div></section>'); }
    parts.push(artifactSection(i));
    var fr = frameOf(r), fp = PIDX[fr[3]], icol = intrinsicCol(i);
    var frames = icol ? cellsOf(icol).map(function (cell) {
      var p = shownPlug(cell);
      return '<div class="frame">' + imgTag(P.p[p][P_ICON], '', '', true) + '<div><b>' + esc(plugName(p)) +
        '</b><p>' + (T && T.pd[p] ? esc(T.pd[p]) : '') + '</p></div></div>';
    }).join('') : '<div class="frame">' + imgTag(fr[1], '', '', true) + '<div><b>' + esc(fr[0]) + '</b>' +
      (fr[2][r[W_SUB]] ? '<span class="rate">' + fr[2][r[W_SUB]] + ' 发/分</span>' : '') +
      '<p>' + (T && fp != null ? esc(T.pd[fp]) : '') + '</p></div></div>';
    parts.push('<section><h3 class="sub-label">' + (isExotic(r) ? '异域特性' : '框架') + '</h3>' + frames + '</section>');
    parts.push(usedByHtml(r[W_H]));
    parts.push('</div>');
    parts.push('<aside class="one-side"><section><div class="facts">' + factsHtml(i) + '</div></section>' +
      statsBlock(i, res, ghost) +
      frameStatsHtml(i) + versionsHtml('wpn', i) + '</aside>');
    return '<article class="wpn-one' + (anim ? ' swap' : '') + '" data-el="' + r[W_EL] + '">' + parts.join('') + '</article>';
  }
  function exoticBlock(x, direct) {
    var chips = x[0], loose = '', rows = [], i = 0;
    while (i < chips.length) {
      var g = chips[i][2];
      if (g == null) { loose += chipHtml(chips[i], direct); i++; continue; }
      var j = i, box = '<span class="xp-pick"><b class="xp-of">';
      while (j < chips.length && chips[j][2] === g) { j++; }
      box += (j - i) + ' 选 1</b>';
      for (var k = i; k < j; k++) { box += chipHtml(chips[k], direct); }
      rows.push(box + '</span>');
      i = j;
    }
    if (loose) { rows.unshift(loose); }
    return '<section class="site"><h3 class="sub-label">站内详情</h3>' +
      rows.map(function (r) { return '<div class="xps">' + r + '</div>'; }).join('') +
      '<div class="prose">' + x[1] + '</div></section>';
  }
  function chipHtml(c, direct) { return '<span class="wpn-xp">' + imgTag(c[1], '', '', true, direct ? 'direct' : 'pool') + esc(c[0]) + '</span>'; }
  function weaponSays(i) {
    if (!T || !T.au) { return null; }
    var r = WR[i], rep = r[W_REP];
    var base = T.au[i] || T.au[rep] || [];
    var have = {};
    var out = base.slice();
    out.forEach(function (b) { have[b[0]] = true; });
    var fam = (V.fam && V.fam[r[W_FAM]]) || [];
    for (var k = 0; k < fam.length; k++) {
      var m = fam[k];
      if (WR[m][W_REP] !== m || m === rep || !T.au[m]) { continue; }
      T.au[m].forEach(function (b) {
        if (have[b[0]]) { return; }
        have[b[0]] = true;
        out.push([b[0], b[1], b[2], b[3], WR[m][W_SSN]]);
      });
    }
    return out.length ? out : null;
  }
  function saysHtml(blocks) {
    return blocks.map(function (b) {
      var roll = b[3] ? '<div class="xps">' + b[3].map(function (c) {
        return chipHtml(c);
      }).join('') + '</div>' : '';
      var tier = b[1].map(function (t) {
        var m = /^(.+?)([（(][^）)]*[）)])$/.exec(t[1]);
        var core = m ? m[1] : t[1];
        var cls = core.length >= 4 && /[\u4e00-\u9fff]/.test(core) ? ' class="is-txt"' : '';
        return '<b' + cls + '>' + (t[0] ? '<span class="dim">' + esc(t[0]) + '</span>' : '') + esc(core) +
          (m ? '<span class="aft">' + esc(m[2]) + '</span>' : '') + '</b>';
      }).join('');
      var ssnNote = b[4] ? '<b><span class="aft">S' + b[4] + ' 版</span></b>' : '';
      var auNote = AUTHOR_NOTE[b[0]] ? '<div class="au-note">' + AUTHOR_NOTE[b[0]] + '</div>' : '';
      return '<div class="wpn-say by-' + b[0].toLowerCase() + '"><div class="who">' + AUTHOR[b[0]] + ssnNote + tier +
        '</div><div>' + auNote + roll + b[2].map(function (p) { return '<p>' + p + '</p>'; }).join('') + '</div></div>';
    }).join('');
  }
  function pinKey(scope, i) {
    return (scope === 'armor' ? 'a:' : scope === 'sets' ? 't:' : 'w:') + rowsOf(scope)[i][0];
  }
  function isPinned(scope, i) { return has(pins, pinKey(scope, i)); }
  function factsHtml(i) {
    var r = WR[i], fr = frameOf(r), out = [];
    function chip(q, icon, text, g) {
      out.push('<button type="button" class="toggle" data-act="addq"' + (g ? ' data-g="' + g + '"' : '') + ' data-v="' + esc(q) + '">' + icon + esc(text) + '</button>');
    }
    chip('is:' + elName(r), imgTag(V.el[r[W_EL]][2], '', '', true), elName(r), 'el');
    if (r[W_BR]) { chip('is:' + V.br[r[W_BR]][0], imgTag(V.br[r[W_BR]][1], '', '', true), V.br[r[W_BR]][0], 'br'); }
    chip('is:' + typeName(r), typeGlyph(r), typeName(r), 'ty');
    chip('is:' + V.am[r[W_AMMO]][0], '<span class="ammo-' + r[W_AMMO] + '">' + glyph(V.am[r[W_AMMO]][1]) + '</span>', V.am[r[W_AMMO]][0], 'ammo');
    if (!intrinsicCol(i)) { chip('frame:' + fr[0], imgTag(fr[1], '', '', true), fr[0], 'k:frame'); }
    chip('is:' + rarity(r), '', rarity(r), 'rar');
    chip('season:' + r[W_SSN], '', 'S' + r[W_SSN], 'k:season');
    srcsOf(r, W_SRC).forEach(function (s) { chip('source:' + s, '', s, 'k:source'); });
    if (r[W_FLAG] & F_CRAFT) { chip('is:可锻造', '', '可锻造', ''); }
    if (r[W_FLAG] & F_TIER) { chip('is:可升阶', '', '可升阶', ''); }
    return out.join('');
  }
  function frameStatsHtml(i) {
    if (!P) { return ''; }
    var r = WR[i], k = poolRow(i)[9], fr = k >= 0 ? P.fr2[k] : null;
    var brick = P.brick[r[W_SUB] + ',' + r[W_AMMO]];
    if (!fr && !brick) { return ''; }
    var out = '';
    if (fr) {
      out += '<div class="fr-top"><span class="fr-tier" style="color:var(--g-' + (TIER_STEP[fr[FR_TIER]] || 4) + ')">' +
        esc(fr[FR_TIER]) + '</span><span>清怪 <b>' + esc(fr[FR_ADD]) + '</b></span>' +
        '<span>首领 <b>' + esc(fr[FR_BOSS]) + '</b></span></div>';
      out += '<dl class="fr-list">' +
        row('瞄准衰减射程', fr[FR_RANGE]) + row('精准倍率', fr[FR_CRIT]) + row('真实射速', fr[FR_RPM]) +
        row('基础填装', fr[FR_RELOAD] == null ? null : fr[FR_RELOAD] + ' 秒') +
        row('典型红血 DPS', fr[FR_MDPS]) + row('典型首领 DPS', fr[FR_BDPS]) +
        row('红血单弹药盒', fr[FR_MBRICK]) + row('首领单弹药盒', fr[FR_BBRICK]) +
        brickRow(brick) + '</dl>' + brickNote(brick);
    } else {
      out += '<dl class="fr-list">' + brickRow(brick) + '</dl>' + brickNote(brick);
    }
    function row(k2, v) { return v == null || v === '' ? '' : '<dt>' + esc(k2) + '</dt><dd>' + esc(v) + '</dd>'; }
    function brickRow(b) {
      if (!b) { return ''; }
      function one(n, m) { return esc(n) + (m && m !== n ? '<i>[' + esc(m) + ']</i>' : ''); }
      return '<dt>弹药块 常规·强化</dt><dd>' + one(b[0], b[1]) + ' ' + one(b[2], b[3]) + '</dd>';
    }
    function brickNote(b) {
      return b ? '<p class="fr-note">方括号内是装上<b>回收利用</b>之后的量</p>' : '';
    }
    return '<section><h3 class="sub-label">框架数值<a class="op is-quiet is-sm fr-more" href="../weapon-frames/index.html">全部</a></h3>' +
      '<p class="fr-note fr-top-note">以下为该框架的基准测试数据，不代表单把武器的词条表现</p>' + out + '</section>';
  }
  function versionsHtml(scope, i) {
    var rows = scope === 'armor' ? AR : WR, fam = (scope === 'armor' ? V.afam : V.fam)[rows[i][scope === 'armor' ? A_FAM : W_FAM]];
    return '<section><h3 class="sub-label">全部版本<span class="aside">' + fam.length + ' 版</span></h3><ol class="vers">' +
      fam.map(function (k) {
        var x = rows[k], src = scope === 'armor' ? srcOf(x, A_SRC) : srcOf(x, W_SRC);
        var vt = variantTag(scope, x);
        var holo = scope === 'wpn' && (x[W_FLAG] & F_HOLO) ? '全息' : '';
        var metaParts = ['S' + x[scope === 'armor' ? A_SSN : W_SSN]];
        if (src) { metaParts.push(src); }
        else if (!vt && !holo) { metaParts.push('无来源记录'); }
        if (vt) { metaParts.push(vt); }
        if (holo) { metaParts.push(holo); }
        return '<li><a href="' + link(scope, k) + '" data-act="open" data-i="' + k + '" data-scope="' + scope + '"' +
          (k === i ? ' aria-current="page"' : '') + '>' + (scope === 'armor' ? armorGun(x, 'sm') : gun(x, 'sm')) +
          '<span><span class="nm">' + esc(x[1]) + '</span><br><span class="sub">' + esc(metaParts.join(' · ')) +
          '</span></span><span class="now">' + (k === i ? '当前' : '') + '</span></a></li>';
      }).join('') + '</ol></section>';
  }

  function artifactSection(i) {
    var k = poolRow(i)[10], own = k >= 0 ? P.AM[k] : [], all = [];
    var byArt = P.an.map(function () { return []; });
    own.forEach(function (j) { P.am[j][AM_IN].forEach(function (x) { byArt[x[0]].push(j); }); });
    P.am.forEach(function (m, j) { if (m[AM_ALL]) { all.push(j); } });
    var html = '';
    byArt.forEach(function (list, a) {
      if (list.length) {
        html += '<dt>' + esc(P.an[a][0]) + '</dt><dd>' + list.map(function (j) { return amodChip(j, a); }).join('') + '</dd>';
      }
    });
    if (all.length) {
      html += '<dt>通用</dt><dd>' + all.map(function (j) { return amodChip(j, P.am[j][AM_IN][0][0]); }).join('') + '</dd>';
    }
    return '<section><h3 class="sub-label">可用神器模组<b class="n">' + (own.length + all.length) + '</b></h3><dl class="amods">' + html + '</dl></section>';
  }
  function amodChip(j, a) {
    var m = P.am[j];
    return '<a class="amod" href="../artifact-mods/index.html#' + P.an[a][1] + '" data-act="artmod" data-v="' + j + '">' +
      imgTag(m[AM_ICON], '', '', true) + esc(m[AM_NAME]) + '</a>';
  }
  function amodTip(j) {
    var m = P.am[j], d = T ? T.amd[j] : -1;
    var where = m[AM_IN].map(function (x) { return P.an[x[0]][0] + ' ' + TIER_ZH[x[1]]; }).join(' · ');
    return '<header>' + imgTag(m[AM_ICON], '', '', true) + '<div><h5>' + esc(m[AM_NAME]) + '</h5><span class="ty">' +
      esc(where) + (m[AM_ALL] ? ' · 通用' : '') + '</span></div></header>' + (d >= 0 ? '<p class="lab">站内实测</p>' + T.H[d] : '');
  }

  function mwLabel(i, roll) {
    if (!roll.mw) { return '未装'; }
    return poolRow(i)[4] ? roll.mw : roll.mw + ' Lv' + roll.lv;
  }
  function mwPicker(i, roll) {
    var pr = poolRow(i), rec = pr[5] || [];
    var cells = optsOf(i).map(function (o) {
      return '<button type="button" class="pick' + (has(rec, o[0]) ? ' by-a' : '') + '" data-act="mwpick" data-v="' + esc(o[0]) +
        '" aria-pressed="' + (o[0] === roll.mw ? 'true' : 'false') + '"><span class="sq">' + imgTag(P.p[o[2]][P_ICON], '', '', true) +
        '</span><span>' + esc(o[0]) + '</span></button>';
    }).join('');
    return '<div class="picker" role="dialog" aria-label="大师杰作"><div class="pk-head"><b>大师杰作</b>' +
      '<button type="button" class="op is-sm" data-act="mwpick" data-v="">卸下</button>' +
      '<button type="button" class="icon-x" data-act="closepop" aria-label="关闭大师杰作">×</button></div><div class="pk-grid">' + cells + '</div></div>';
  }
  function modPicker(i, roll) {
    var cells = visibleModsOf(i, roll).map(function (p) {
      return '<button type="button" class="pick" data-act="modpick" data-v="' + p + '" aria-pressed="' + (roll.mod === p ? 'true' : 'false') +
        '"><span class="sq">' + imgTag(P.p[p][P_ICON], '', '', true) + '</span><span>' + esc(plugName(p)) + '</span></button>';
    }).join('');
    return '<div class="picker wide" role="dialog" aria-label="模组"><div class="pk-head"><b>模组</b>' +
      '<button type="button" class="op is-sm" data-act="modpick" data-v="-1">卸下</button>' +
      '<button type="button" class="icon-x" data-act="closepop" aria-label="关闭模组">×</button></div><div class="pk-grid">' + cells + '</div></div>';
  }
  function catTip(i, p) {
    var plug = P.p[p];
    if (!plug) { return ''; }
    var byS = {}, order = [];
    plug[P_ST].concat(plug[P_CD]).forEach(function (x) {
      if (!x[1]) { return; }
      if (!(x[0] in byS)) { order.push(x[0]); byS[x[0]] = 0; }
      byS[x[0]] += x[1];
    });
    var statsTable = order.length ? '<table>' + order.map(function (s) {
      var v = byS[s];
      return v ? '<tr><td>' + esc(P.s[s][1]) + '</td><td class="n">' + (v > 0 ? '+' : '') + v + '</td></tr>' : '';
    }).join('') + '</table>' : '';
    var lines = T && T.cp[p] && T.cp[p].length ? T.cp[p] : [];
    var fallbackDesc = !lines.length && T && T.pd[p] ? T.pd[p] : '';
    var title = lines.length === 1 ? lines[0][0] : plugName(p);
    var descHtml = lines.length === 1
      ? (lines[0][1] ? '<p class="lab">催化效果</p><p class="db">' + esc(lines[0][1]).replace(/\n/g, '<br>') + '</p>' : '')
      : (lines.length ? '<p class="lab">内置词条（同时生效）</p>' + lines.map(function (e) {
          var ic = e[2] ? '<img class="tip-mini" src="../assets/icons/' + esc(e[2]) + '" alt="" width="16" height="16">' : '';
          return '<div class="tip-sub"><p class="tip-sub-h">' + ic + '<b>' + esc(e[0]) + '</b></p>' +
            (e[1] ? '<p class="db">' + esc(e[1]).replace(/\n/g, '<br>') + '</p>' : '') + '</div>';
        }).join('') : (fallbackDesc ? '<p class="lab">催化效果</p><p class="db">' + esc(fallbackDesc).replace(/\n/g, '<br>') + '</p>' : ''));
    var ci = T && T.ci && T.ci[i];
    var srcHtml = '';
    if (ci && (ci[0] || ci[1])) {
      var parts = [];
      if (ci[0]) { parts.push('来源：' + esc(ci[0])); }
      if (ci[1]) { parts.push('进度：' + esc(ci[1])); }
      srcHtml = '<p class="lab">获取方式</p><p class="db">' + parts.join('<br>') + '</p>';
    }
    return '<header>' + imgTag(plug[P_ICON], '', '', true) + '<div><h5>' + esc(title) +
      '</h5><span class="ty">异域催化剂</span></div></header>' +
      statsTable + descHtml + srcHtml;
  }

  function effStatVal(res, x) {
    if (!x) { return 0; }
    var base = x.unclampedInCol != null ? x.unclampedInCol : x.value;
    return Math.max(0, Math.min(100, base + (res.perkInv[x.s] || 0) + (res.fxInv[x.s] || 0) + (res.flat[x.s] || 0)));
  }
  function statsHeroData(i, res) {
    if (!SIDX) { return { rng: null, hnd: null, rld: null }; }
    var r = WR[i], ty = typeName(r), fr = frameOf(r)[0];
    var rngX = res.byStat[SIDX['射程']], hndX = res.byStat[SIDX['操控性']], rldX = res.byStat[SIDX['填装速度']];
    var rng = null, hnd = null, rld = null;
    if (rngX) {
      var z = res.byStat[SIDX['变焦']], rpmS = HSTAT ? res.byStat[HSTAT[STAT_HASH.RPM]] : null;
      var ttkData = PVP ? PVP.getTtkData(i, res.activeHashes, rpmS ? rpmS.base : null) : null;
      rng = rangeMeters(ty, fr, effStatVal(res, rngX), {
        zoomStat: z ? z.value : null,
        intrinsicHash: res.intrinsicHash,
        bodyDmg: ttkData ? ttkData.bodyDmg : null,
        modifiers: { rangeAllScale: res.rangeAllScale, rangeHipScale: res.rangeHipScale, rangeAdsStatAdd: res.rangeAdsStatAdd }
      });
    }
    if (hndX) {
      hnd = handlingTimes(ty, res.intrinsicHash, effStatVal(res, hndX), res.handlingDurationMod, res.activeHashes);
    }
    if (rldX) {
      rld = reloadSeconds(ty, V.am[r[W_AMMO]][0], effStatVal(res, rldX), res.reloadDurationMod, frameKey(fr));
    }
    return { rng: rng, hnd: hnd, rld: rld };
  }
  function displayStatVal(res, x) {
    if (x.name === '变焦' && res && res.effectiveZoomScale && res.effectiveZoomScale !== 1) {
      return Number((x.value * res.effectiveZoomScale).toFixed(1));
    }
    return x.value;
  }
  function statBonusPart(x) {
    if (!x || !x.segs) { return 0; }
    var bonus = 0;
    for (var k = 0; k < x.segs.length; k++) {
      var tag = x.segs[k][0];
      if (tag === 's-mw' || tag === 's-tier' || tag === 's-fx') { bonus += x.segs[k][1]; }
    }
    return bonus;
  }
  function statBaseRatio(x, fill) {
    if (fill <= 0) { return 100; }
    var bonus = Math.max(0, Math.min(fill, statBonusPart(x)));
    return ((fill - bonus) / fill) * 100;
  }
  function statsPanel(i, res, ghost) {
    var bars = res.rows.filter(function (x) { return !x.numeric; });
    var nums = res.rows.filter(function (x) { return x.numeric; });
    var hero = statsHeroData(i, res);
    var o = [];
    if (hero.rng || hero.hnd || hero.rld != null) {
      var rngS = SIDX ? SIDX['射程'] : '', hndS = SIDX ? SIDX['操控性'] : '', rldS = SIDX ? SIDX['填装速度'] : '';
      var adsSec = hero.hnd ? (hero.hnd.ads > 0.001 ? hero.hnd.ads : hero.hnd.ready) : null;
      var adsLbl = hero.hnd && hero.hnd.ads > 0.001 ? '开镜耗时' : '抽出耗时';
      o.push('<div class="tri-grid st-hero">');
      if (hero.rng) {
        o.push('<div class="st-metric" data-act="statrow" data-s="' + rngS + '"><span class="k">衰减射程</span>' +
          '<span class="v"><span class="hip" data-kpi="hip">' + hero.rng.hip.toFixed(1) + '</span><span class="sep">/</span>' +
          '<span data-kpi="ads">' + hero.rng.ads.toFixed(1) + '</span><small>m</small></span></div>');
      }
      if (adsSec != null) {
        o.push('<div class="st-metric" data-act="statrow" data-s="' + hndS + '"><span class="k">' + adsLbl + '</span>' +
          '<span class="v"><span data-kpi="adsS">' + adsSec.toFixed(2) + '</span><small>s</small></span></div>');
      }
      if (hero.rld != null) {
        o.push('<div class="st-metric" data-act="statrow" data-s="' + rldS + '"><span class="k">填装耗时</span>' +
          '<span class="v"><span data-kpi="rldS">' + hero.rld.toFixed(2) + '</span><small>s</small></span></div>');
      }
      o.push('</div>');
    }
    o.push('<div class="stats-list">');
    bars.forEach(function (x, idx) {
      var val = displayStatVal(res, x);
      var fill = Math.max(0, Math.min(100, val));
      var baseRatio = statBaseRatio(x, fill).toFixed(2);
      var diff = 0;
      if (ghost && ghost.byStat[x.s]) {
        diff = Number((displayStatVal(ghost, ghost.byStat[x.s]) - val).toFixed(1));
      }
      var posStyle = diff > 0 ? 'left:' + fill + '%;width:' + Math.min(100 - fill, diff) + '%' : 'left:' + fill + '%;width:0%';
      var negStyle = diff < 0 ? 'left:' + Math.max(0, fill + diff) + '%;width:' + Math.min(fill, -diff) + '%' : 'left:' + fill + '%;width:0%';
      var delay = (idx * 13) + 'ms';
      o.push('<div class="stat-item' + (S.hoverRow === x.s ? ' is-hover' : '') + '" data-act="statrow" data-s="' + x.s + '">' +
        '<span class="stat-name">' + esc(x.name) + '</span>' +
        '<div class="bar"><div class="st-fill" style="width:' + fill + '%;transition-delay:' + delay + '" data-fill="' + x.s + '">' +
        '<span class="st-fill-base" style="width:' + baseRatio + '%;transition-delay:' + delay + '" data-fbase="' + x.s + '"></span>' +
        '<span class="st-fill-bonus"></span></div>' +
        '<div class="st-prev-pos' + (diff > 0 ? ' show' : '') + '" style="' + posStyle + '" data-ppos="' + x.s + '"></div>' +
        '<div class="st-prev-neg' + (diff < 0 ? ' show' : '') + '" style="' + negStyle + '" data-pneg="' + x.s + '"></div></div>' +
        '<div class="stat-right"><span class="stat-num" data-num="' + x.s + '">' + val + '</span>' +
        '<span class="stat-delta' + (diff ? (' show ' + (diff > 0 ? 'up' : 'dn')) : '') + '" data-delta="' + x.s + '">' +
        (diff ? ((diff > 0 ? '+' : '−') + Math.abs(diff)) : '') + '</span></div></div>');
    });
    o.push('</div>');
    if (nums.length) {
      o.push('<div class="' + (nums.length === 3 ? 'tri-grid ' : '') + 'special-stats' + (nums.length < 3 ? ' cols-' + nums.length : '') + '">');
      nums.forEach(function (x) {
        var val = displayStatVal(res, x), diff = 0;
        if (ghost && ghost.byStat[x.s]) {
          diff = Number((displayStatVal(ghost, ghost.byStat[x.s]) - val).toFixed(1));
        }
        o.push('<div class="special-stat-item" data-act="statrow" data-s="' + x.s + '">' +
          '<span class="special-stat-label">' + esc(x.name) + '</span>' +
          '<span class="special-stat-value">' + (x.name === '后坐方向' ? '<span data-recoil="' + x.s + '">' + recoilSvg(val) + '</span>' : '') +
          '<span data-num="' + x.s + '">' + val + '</span>' +
          '<span class="stat-delta' + (diff ? (' show ' + (diff > 0 ? 'up' : 'dn')) : '') + '" data-delta="' + x.s + '">' +
          (diff ? ((diff > 0 ? '+' : '−') + Math.abs(diff)) : '') + '</span></span></div>');
      });
      o.push('</div>');
    }
    return o.join('');
  }
  function sideMods(i, roll) {
    var mods = visibleModsOf(i, roll);
    if (!mods.length) { return ''; }
    var m = roll.mod >= 0 ? P.p[roll.mod] : null;
    return '<div class="mods-side"><button type="button" class="st-slot" data-act="modslot" aria-haspopup="dialog" aria-label="模组">' +
      '<span class="slot' + (m ? '' : ' is-empty') + '">' + (m ? imgTag(m[P_ICON], '', '', true) : '') + '</span>' +
      '<span class="slot-now"><h3>模组</h3><span>' + (m ? esc(m[P_NAME]) : '未装') + '</span></span></button></div>';
  }
  function sideMw(i, roll) {
    var opts = optsOf(i), rec = poolRow(i)[5] || [], opt = null;
    if (!opts.length) { return ''; }
    opts.forEach(function (o) { if (o[0] === roll.mw) { opt = o; } });
    return '<div class="mw-side"><button type="button" class="st-slot" data-act="mwslot" aria-haspopup="dialog" aria-label="大师杰作">' +
      '<span class="slot' + (opt ? '' : ' is-empty') + (opt && has(rec, roll.mw) ? ' by-a' : '') + '">' +
      (opt ? imgTag(P.p[opt[2]][P_ICON], '', '', true) : '') + '</span>' +
      '<span class="slot-now"><h3>大师杰作</h3><span>' + esc(mwLabel(i, roll)) + '</span></span></button></div>';
  }
  function sideTiers(i, roll) {
    var pr = poolRow(i);
    if (pr[4]) {
      var btns = '';
      for (var t = 1; t <= 5; t++) {
        btns += '<button type="button" data-act="tier" data-v="' + t + '" aria-pressed="' +
          (roll.t === t ? 'true' : 'false') + '">T' + t + '</button>';
      }
      var shift = Math.max(0, Math.min(4, (roll.t || 5) - 1)) * 100;
      return '<div class="mw-tier"><div class="mw-tier-thumb" style="transform:translateX(' + shift + '%)"></div>' + btns + '</div>';
    }
    if (!roll.mw) { return ''; }
    var b = '';
    for (var k = 1; k <= 10; k++) {
      b += '<button type="button" class="' + (k <= roll.lv ? 'on' : '') + '" data-act="level" data-v="' + k + '" aria-label="' + k + ' 级"></button>';
    }
    return '<div class="pk-lv"><div class="lv">' + b + '<span class="v">Lv' + roll.lv + '</span></div></div>';
  }
  function sideFx(i) {
    var cards = '';
    fxAll().forEach(function (e) {
      if (!fxApplies(i, e)) { return; }
      var n = fxSteps(e);
      cards += '<button type="button" class="fx-item selected" data-act="' + (n > 1 ? 'fxstep' : 'fx') + '" data-v="' + e.id + '"' +
        (n > 1 ? ' data-n="' + n + '"' : '') + '>' +
        fxIco(e, 'fx-ico') +
        '<span class="fx-item-body"><span class="fx-name">' + esc(e.name) +
        (n > 1 ? '<span class="fx-step"> ×' + (fxStepOf(e) + 1) + '</span>' : '') +
        '</span><span class="fx-hint">' + esc(fxHint(e)) + '</span></span></button>';
    });
    var drop = '';
    if (S.fxOpen) {
      drop = '<div class="fx-drop" role="dialog" aria-label="添加主动效果"><div class="fx-head"><b>添加主动效果</b>' +
        '<button type="button" class="icon-x" data-act="closepop" aria-label="关闭主动效果">×</button></div><div class="fx-drop-body">' +
        FX_GROUPS.map(function (g) {
        var items = g.items.filter(function (e) { return fxApplies(i, e); });
        if (!items.length) { return ''; }
        var open = S.fxg === g.id;
        var body = '';
        if (open) {
          body = '<div class="fx-gi">' + items.map(function (e) {
            return '<button type="button" class="fx-pick' + (fxOn(e.id) ? ' on' : '') + '" data-act="fx" data-v="' + e.id + '">' +
              fxIco(e, 'fx-pick-ico') +
              '<span class="fx-pick-body"><span class="fx-pick-name">' + esc(e.name) + '</span>' +
              '<span class="fx-pick-stats">' + esc(fxHint(e)) + '</span></span></button>';
          }).join('') + '</div>';
        }
        return '<div class="fx-g"><button type="button" class="fx-gh" data-act="fxg" data-v="' + g.id + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
          esc(g.name) + '<span>' + items.length + '</span></button>' + body + '</div>';
      }).join('') + '</div></div>';
    }
    return '<div class="fx-side">' +
      (cards ? '<div class="fx-list">' + cards + '</div>' : '') +
      '<button type="button" class="fx-add" data-act="fxopen" aria-expanded="' + (S.fxOpen ? 'true' : 'false') + '" aria-label="添加主动效果">' +
      '<span class="fx-add-l"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
      '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg><span>添加主动效果</span></span>' +
      '<span class="fx-add-r">' + (cards ? '继续添加' : '可选增益') + '</span></button>' +
      drop + '</div>';
  }
  function statsModeBtns() {
    var note = 'PvP 相关为实验版功能，不保证准确。';
    var isPvp = S.statsMode === 'pvp';
    return '<div class="stats-mode-wrap"><div class="stats-mode-toggle">' +
      '<div class="stats-mode-thumb" style="transform:translateX(' + (isPvp ? '100%' : '0%') + ')"></div>' +
      '<button type="button" class="stats-mode-btn" data-act="statsmode" data-v="pve" aria-pressed="' + (!isPvp ? 'true' : 'false') + '">PvE</button>' +
      '<button type="button" class="stats-mode-btn" data-act="statsmode" data-v="pvp" aria-pressed="' + (isPvp ? 'true' : 'false') +
      '" aria-describedby="stats-pvp-note">PvP<span class="stats-pvp-tag">实验</span></button>' +
      '</div><p class="stats-pvp-note" id="stats-pvp-note">' + note + '</p></div>';
  }
  function pvpInnerHtml(i, res) {
    if (!PVP) {
      need('pvp', renderDetail);
      return loads.pvp && loads.pvp.failed
        ? '<p class="empty" role="alert">PvP 模拟数据载入失败。 <button type="button" data-act="retry-load" data-v="pvp">重试</button></p>'
        : '<p class="loading">PvP 模拟器载入中…</p>';
    }
    return PVP.pvpPanel(i, res);
  }
  function statsBlock(i, res, ghost) {
    var roll = rollOf(i);
    var slotsHtml = sideMods(i, roll) + sideMw(i, roll);
    var inner = S.statsMode === 'pvp' ? pvpInnerHtml(i, res) : statsPanel(i, res, ghost);
    return '<section class="stats-sec">' +
      '<div class="stats-head"><h3 class="sub-label">属性</h3>' + statsModeBtns() + '</div>' +
      '<div class="stats-box">' + inner + '</div>' +
      '<div class="side-aux">' + (slotsHtml ? '<div class="side-slots">' + slotsHtml + '</div>' : '') +
      sideTiers(i, roll) +
      (S.pop === 'mw' ? mwPicker(i, roll) : S.pop === 'mod' ? modPicker(i, roll) : '') +
      sideFx(i) + '</div></section>';
  }

  var statShown = {}, statAnimToken = 0, statTweenRaf = 0;
  function reduceMotionPref() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function statsRefsOf(pane) {
    if (pane._sRefs && pane._sRefs.root === pane.firstChild) { return pane._sRefs; }
    var refs = { root: pane.firstChild, kpi: Object.create(null), num: Object.create(null), rec: Object.create(null), delta: Object.create(null), fill: Object.create(null), fbase: Object.create(null), ppos: Object.create(null), pneg: Object.create(null) };
    if (typeof pane.querySelectorAll === 'function') {
      pane.querySelectorAll('[data-kpi]').forEach(function (el) { refs.kpi[el.getAttribute('data-kpi')] = el; });
      pane.querySelectorAll('[data-num]').forEach(function (el) { refs.num[el.getAttribute('data-num')] = el; });
      pane.querySelectorAll('[data-recoil]').forEach(function (el) { refs.rec[el.getAttribute('data-recoil')] = el; });
      pane.querySelectorAll('[data-delta]').forEach(function (el) { refs.delta[el.getAttribute('data-delta')] = el; });
      pane.querySelectorAll('[data-fill]').forEach(function (el) { refs.fill[el.getAttribute('data-fill')] = el; });
      pane.querySelectorAll('[data-fbase]').forEach(function (el) { refs.fbase[el.getAttribute('data-fbase')] = el; });
      pane.querySelectorAll('[data-ppos]').forEach(function (el) { refs.ppos[el.getAttribute('data-ppos')] = el; });
      pane.querySelectorAll('[data-pneg]').forEach(function (el) { refs.pneg[el.getAttribute('data-pneg')] = el; });
    }
    pane._sRefs = refs;
    return refs;
  }
  function paintStatKey(pane, k, v) {
    var refs = statsRefsOf(pane);
    if (k === 'hip' || k === 'ads') {
      var kpi = refs.kpi[k];
      if (kpi) { kpi.textContent = v.toFixed(1); }
      return;
    }
    if (k === 'adsS' || k === 'rldS') {
      var kpi2 = refs.kpi[k];
      if (kpi2) { kpi2.textContent = v.toFixed(2); }
      return;
    }
    if (k.indexOf('rec:') === 0) {
      var recEl = refs.rec[k.slice(4)];
      if (recEl) { recEl.innerHTML = recoilSvg(v); }
      return;
    }
    var numEl = refs.num[k];
    if (numEl) {
      numEl.textContent = Math.abs(v - Math.round(v)) > 0.05 ? v.toFixed(1) : String(Math.round(v));
    }
  }
  function statTargetEl(pane, k) {
    var refs = statsRefsOf(pane);
    if (k === 'hip' || k === 'ads' || k === 'adsS' || k === 'rldS') { return refs.kpi[k] || null; }
    if (k.indexOf('rec:') === 0) { return null; }
    return refs.num[k] || null;
  }
  function setStatDirCls(pane, k, cls) {
    var el = statTargetEl(pane, k);
    if (!el) { return; }
    el.classList.remove('is-up', 'is-dn');
    if (cls) { el.classList.add(cls); }
  }
  function tweenStatNumbers(pane, targets, animate, lowerBetter) {
    if (statTweenRaf) { cancelAnimationFrame(statTweenRaf); statTweenRaf = 0; }
    statAnimToken++;
    var my = statAnimToken;
    var dur = animate && !reduceMotionPref() ? 360 : 0;
    var from = {}, dirs = {}, hasDiff = false;
    Object.keys(targets).forEach(function (k) {
      var prev = statShown[k] != null ? statShown[k] : targets[k];
      from[k] = prev;
      var delta = targets[k] - prev;
      if (Math.abs(delta) > 1e-6) {
        hasDiff = true;
        var better = lowerBetter && lowerBetter[k] ? delta < 0 : delta > 0;
        dirs[k] = better ? 'is-up' : 'is-dn';
      }
    });
    if (!dur || !hasDiff) {
      Object.keys(targets).forEach(function (k) {
        var v = targets[k];
        statShown[k] = v;
        paintStatKey(pane, k, v);
        setStatDirCls(pane, k, '');
      });
      return;
    }
    Object.keys(targets).forEach(function (k) { setStatDirCls(pane, k, dirs[k] || ''); });
    var t0 = performance.now();
    function frame(now) {
      if (my !== statAnimToken || !pane.isConnected) { statTweenRaf = 0; return; }
      var u = Math.min(1, Math.max(0, (now - t0) / dur));
      var ease = 1 - Math.pow(1 - u, 4);
      Object.keys(targets).forEach(function (k) {
        var v = u < 1 ? from[k] + (targets[k] - from[k]) * ease : targets[k];
        statShown[k] = v;
        paintStatKey(pane, k, v);
        if (u >= 1 && dirs[k]) { setStatDirCls(pane, k, ''); }
      });
      if (u < 1) { statTweenRaf = requestAnimationFrame(frame); }
      else { statTweenRaf = 0; }
    }
    statTweenRaf = requestAnimationFrame(frame);
  }
  function syncStatsDom(pane, i, res, ghost, animate) {
    if (!pane) { return; }
    var refs = statsRefsOf(pane);
    var hero = statsHeroData(i, res);
    var targets = {}, lowerBetter = { adsS: true, rldS: true };
    if (hero.rng) { targets.hip = hero.rng.hip; targets.ads = hero.rng.ads; }
    if (hero.hnd) { targets.adsS = hero.hnd.ads > 0.001 ? hero.hnd.ads : hero.hnd.ready; }
    if (hero.rld != null) { targets.rldS = hero.rld; }
    res.rows.forEach(function (x) {
      var sk = String(x.s);
      var val = displayStatVal(res, x);
      var diff = ghost && ghost.byStat[x.s] ? Number((displayStatVal(ghost, ghost.byStat[x.s]) - val).toFixed(1)) : 0;
      targets[sk] = val;
      if (P.s[x.s] && P.s[x.s][3] === 1) { lowerBetter[sk] = true; }
      if (x.name === '后坐方向') { targets['rec:' + sk] = val; }
      var dEl = refs.delta[sk];
      if (dEl) {
        var nextText = diff ? ((diff > 0 ? '+' : '−') + Math.abs(diff)) : '';
        var nextCls = 'stat-delta' + (diff ? (' show ' + (diff > 0 ? 'up' : 'dn')) : '');
        if (dEl.textContent !== nextText) { dEl.textContent = nextText; }
        if (dEl.className !== nextCls) { dEl.className = nextCls; }
      }
      if (x.numeric) { return; }
      var fill = Math.max(0, Math.min(100, val));
      var fEl = refs.fill[sk];
      var fbEl = refs.fbase[sk];
      var nextFillW = fill + '%';
      var nextBaseW = statBaseRatio(x, fill).toFixed(2) + '%';
      if (fEl && fEl.style.width !== nextFillW) { fEl.style.width = nextFillW; }
      if (fbEl && fbEl.style.width !== nextBaseW) { fbEl.style.width = nextBaseW; }
      var pPos = refs.ppos[sk];
      var pNeg = refs.pneg[sk];
      if (pPos) {
        if (diff > 0) {
          pPos.style.left = nextFillW;
          pPos.style.width = Math.min(100 - fill, diff) + '%';
          pPos.classList.add('show');
        } else if (pPos.classList.contains('show')) {
          pPos.classList.remove('show');
        }
      }
      if (pNeg) {
        if (diff < 0) {
          pNeg.style.left = Math.max(0, fill + diff) + '%';
          pNeg.style.width = Math.min(fill, -diff) + '%';
          pNeg.classList.add('show');
        } else if (pNeg.classList.contains('show')) {
          pNeg.classList.remove('show');
        }
      }
    });
    tweenStatNumbers(pane, targets, animate, lowerBetter);
  }
  function highlightLinkedPerks(box, i, statIdx) {
    if (!box || !box.querySelectorAll) { return; }
    var prev = box.querySelectorAll('.plug.is-linked');
    for (var k = 0; k < prev.length; k++) { prev[k].classList.remove('is-linked'); }
    if (statIdx == null || i == null) { return; }
    var roll = rollOf(i), pr = poolRow(i), cols = pr[2];
    cols.forEach(function (col, c) {
      var p = roll.sel[c];
      if (p == null) { return; }
      var hits = P.p[p][P_ST].some(function (y) { return y[0] == statIdx && y[1]; });
      if (!hits) { return; }
      var btn = box.querySelector('[data-act="perk"][data-col="' + c + '"][data-plug="' + p + '"]');
      if (btn) { btn.classList.add('is-linked'); }
    });
    if (roll.cat > 0 && pr[8][roll.cat - 1] != null) {
      var cp = pr[8][roll.cat - 1];
      var cHits = P.p[cp][P_ST].concat(P.p[cp][P_CD]).some(function (y) { return y[0] == statIdx && y[1]; });
      if (cHits) {
        var cBtn = box.querySelector('[data-act="cat"][data-v="' + roll.cat + '"]');
        if (cBtn) { cBtn.classList.add('is-linked'); }
      }
    }
  }
  function patchWeaponDetail(i, modeSwap) {
    var box = body.querySelector('.wpn-detail');
    var pane = box && box.querySelector('.stats-box');
    if (!pane || S.scope !== 'wpn' || S.sel !== i || !P) { renderDetail(); return; }
    var roll = rollOf(i), res = compute(i, roll);
    if (modeSwap) {
      var mThumb = box.querySelector('.stats-mode-thumb');
      if (mThumb) { mThumb.style.transform = 'translateX(' + (S.statsMode === 'pvp' ? '100%' : '0%') + ')'; }
      var mBtns = box.querySelectorAll('[data-act="statsmode"]');
      for (var mb = 0; mb < mBtns.length; mb++) {
        mBtns[mb].setAttribute('aria-pressed', mBtns[mb].getAttribute('data-v') === S.statsMode ? 'true' : 'false');
      }
      statShown = {};
      pane.innerHTML = S.statsMode === 'pvp' ? pvpInnerHtml(i, res) : statsPanel(i, res, null);
      if (S.statsMode === 'pvp' && PVP) { PVP.kickPvpAnim(); }
      return;
    }
    if (S.statsMode === 'pvp') {
      pane.innerHTML = pvpInnerHtml(i, res);
    } else {
      syncStatsDom(pane, i, res, null, true);
    }

    var pr = poolRow(i);
    var mat = box.querySelector('.matrix');
    if (mat) {
      patchMatrixInPlace(mat, i, roll, res);
      perkLinks();
    }
    var dirty = !sameRoll(roll, defaultRoll(i));
    var perkHead = mat && mat.parentNode ? mat.parentNode.querySelector('.sub-label') : null;
    if (perkHead) {
      var rst = perkHead.querySelector('[data-act="resetroll"]');
      if (dirty && !rst) { perkHead.insertAdjacentHTML('beforeend', '<button type="button" class="op is-sm" data-act="resetroll">重置配置</button>'); }
      else if (!dirty && rst) { rst.remove(); }
    }
    var aux = box.querySelector('.side-aux');
    if (aux) {
      var slotsEl = aux.querySelector('.side-slots');
      if (slotsEl) { setHtml(slotsEl, sideMods(i, roll) + sideMw(i, roll)); }
      var tierEl = aux.querySelector('.mw-tier');
      if (pr[4] && tierEl) {
        var thumb = tierEl.querySelector('.mw-tier-thumb');
        if (thumb) { thumb.style.transform = 'translateX(' + (Math.max(0, Math.min(4, (roll.t || 5) - 1)) * 100) + '%)'; }
        var tBtns = tierEl.querySelectorAll('[data-act="tier"]');
        for (var tb = 0; tb < tBtns.length; tb++) {
          var tNext = +tBtns[tb].getAttribute('data-v') === roll.t ? 'true' : 'false';
          if (tBtns[tb].getAttribute('aria-pressed') !== tNext) { tBtns[tb].setAttribute('aria-pressed', tNext); }
        }
      } else if (!pr[4]) {
        var lvEl = aux.querySelector('.pk-lv');
        var nextLv = sideTiers(i, roll);
        if (lvEl && nextLv) {
          if (lvEl._h !== nextLv) { lvEl.outerHTML = nextLv; var nl = aux.querySelector('.pk-lv'); if (nl) { nl._h = nextLv; } }
        } else if (lvEl && !nextLv) { lvEl.remove(); }
        else if (!lvEl && nextLv && slotsEl) { slotsEl.insertAdjacentHTML('afterend', nextLv); }
      }
      var oldPick = aux.querySelector('.picker');
      var pickHtml = S.pop === 'mw' ? mwPicker(i, roll) : S.pop === 'mod' ? modPicker(i, roll) : '';
      var fxEl = aux.querySelector('.fx-side');
      if (oldPick) { oldPick.remove(); }
      if (pickHtml && fxEl) { fxEl.insertAdjacentHTML('beforebegin', pickHtml); }
      var nextFx = sideFx(i);
      if (fxEl && nextFx !== lastSideFxHtml) {
        fxEl.outerHTML = nextFx;
        lastSideFxHtml = nextFx;
      }
    }
    if (S.pop || S.fxOpen || S.drop || S.syntax) { positionPopovers(); }
    if (S.statsMode === 'pvp' && PVP) { PVP.kickPvpAnim(); }
  }
  var hoverRaf = 0, hoverPlugEl = null;
  function renderHover() {
    if (hoverRaf) { cancelAnimationFrame(hoverRaf); hoverRaf = 0; }
    var box = body.querySelector('.wpn-detail'), pane = box && box.querySelector('.stats-box');
    if (!pane) { renderDetail(); return; }
    var i = S.sel, roll = rollOf(i), h = S.hoverPlug;
    if (hoverPlugEl) {
      hoverPlugEl.classList.remove('is-hover');
      hoverPlugEl = null;
    }
    if (h) {
      var b = h.cat != null
        ? box.querySelector('[data-act="cat"][data-v="' + h.cat + '"]')
        : box.querySelector('[data-act="perk"][data-col="' + h.col + '"][data-plug="' + h.plug + '"]');
      if (b && b.classList) { b.classList.add('is-hover'); hoverPlugEl = b; }
    }
    if (S.statsMode === 'pvp') { return; }
    var res = compute(i, roll);
    var ghost = h ? compute(i, roll, h.cat != null ? { cat: h.cat } : { col: h.col, plug: h.plug }) : null;
    syncStatsDom(pane, i, res, ghost, false);
  }

  function setDetail(i, anim) {
    var t = SR[i], fx = (T.st && T.st[i]) || [];
    var facts = [t[T_SRC], t[T_KIND], t[T_SSN]].filter(Boolean);
    var qs = facts.map(function (v) {
      return (v === t[T_SSN] ? 'season:' : 'source:') + (/\s/.test(v) ? '"' + v + '"' : v);
    });
    var gs = facts.map(function (v) { return v === t[T_SSN] ? 'k:season' : 'k:source'; });
    return '<article class="wpn-one' + (anim ? ' swap' : '') + '"><header class="one-head">' +
      '<span class="set-fx lg">' + t[T_FX].map(function (f) {
        return pathImg(f[2], 2);
      }).join('') + '</span>' +
      '<div><h2>' + esc(t[T_NAME]) + '</h2><p class="en">' + esc(t[T_EN]) +
      '</p><p class="lore">' + esc(t[T_TAG]) + '</p></div>' + oneActsHtml('sets', i) + '</header>' +
      '<div class="one-main"><section><h3 class="sub-label">套装效果</h3>' +
      fx.map(function (f) {
        return '<div class="frame">' + pathImg(f[2]) +
          '<div><b>' + esc(f[0]) + '</b><span class="pieces">' + f[1] + ' 件</span>' +
          (f[3] >= 0 ? T.H[f[3]] : '<p>' + esc(f[4]) + '</p>') +
          (f[5] && f[5].length ? '<div class="says">' + saysHtml(f[5]) + '</div>' : '') +
          '</div></div>';
      }).join('') + '</section>' + usedByHtml(t[T_H]) + '</div>' +
      '<aside class="one-side"><section><div class="facts">' + facts.map(function (f, k) {
        return '<button type="button" class="toggle" data-act="addq" data-g="' + gs[k] + '" data-v="' + esc(qs[k]) + '">' + esc(f) + '</button>';
      }).join('') + '</div></section></aside></article>';
  }

  function armorDetail(i, anim) {
    var a = AR[i], rep = a[A_REP];
    var facts = [V.cls[a[A_CLS]], V.part[a[A_PART]], '异域', 'S' + a[A_SSN]];
    var qs = ['is:' + V.cls[a[A_CLS]], 'is:' + V.part[a[A_PART]], 'is:异域', 'season:' + a[A_SSN]];
    var gs = ['cls', 'part', '', 'k:season'];
    srcsOf(a, A_SRC).forEach(function (s) { facts.push(s); qs.push('source:' + s); gs.push('k:source'); });
    var perks = (T.ap[rep] || []).map(function (p) {
      return '<div class="frame">' + (p[1] ? imgTag(p[1], '', '', true, 'direct') : '<span></span>') + '<div><b>' + esc(p[0]) + '</b><p>' + esc(p[2]) + '</p></div></div>';
    }).join('');
    var say = T.aau[i] || T.aau[rep];
    return '<article class="wpn-one' + (anim ? ' swap' : '') + '"><header class="one-head">' + armorGun(a, 'lg', 2) + '<div><h2 class="exo">' + esc(a[A_NAME]) +
      '</h2><p class="en">' + esc(enOf('armor', i)) + '</p><p class="lore">' + (T.fa[i] >= 0 ? esc(T.FL[T.fa[i]]) : '') +
      '</p></div>' + oneActsHtml('armor', i) + '</header>' +
      '<div class="one-main">' + (T.axs[rep] ? exoticBlock(T.axs[rep], true) : '') +
      (say ? '<section><h3 class="sub-label">作者评语</h3><div class="says">' + saysHtml(say) + '</div></section>' : '') +
      (perks ? '<section><h3 class="sub-label">异域特性</h3>' + perks + '</section>' : '') +
      usedByHtml(a[A_H]) + '</div>' +
      '<aside class="one-side"><section><div class="facts">' + facts.map(function (f, k) {
        return '<button type="button" class="toggle" data-act="addq"' + (gs[k] ? ' data-g="' + gs[k] + '"' : '') + ' data-v="' + esc(qs[k]) + '">' + esc(f) + '</button>';
      }).join('') + '</div></section>' +
      versionsHtml('armor', i) + '</aside></article>';
  }

  function showTip(html, anchor, side, narrow) {
    if (!html || !anchor) { hideTip(); return; }
    var r = anchor.getBoundingClientRect();
    var maxRight = document.documentElement.clientWidth - 8;
    if (anchor.closest('.matrix')) {
      if (sideColLeftCache == null) {
        var sideCol = body.querySelector('.one-side');
        sideColLeftCache = sideCol ? sideCol.getBoundingClientRect().left : Infinity;
      }
      if (sideColLeftCache < Infinity) { maxRight = Math.min(maxRight, sideColLeftCache - 12); }
    }
    var nextCls = 'tip' + (narrow ? ' narrow' : '');
    if (tip.className !== nextCls) { tip.className = nextCls; }
    tip.innerHTML = html;
    tip.hidden = false;
    var w = tip.offsetWidth, hgt = tip.offsetHeight;
    var x = side === 'left' ? r.left - w - 12 : r.right + 12;
    if (x + w > maxRight) { x = r.left - w - 12; }
    var y = Math.min(r.top, window.innerHeight - hgt - 8);
    if (x < 8) {
      x = Math.max(8, Math.min(r.left, maxRight - w));
      y = r.bottom + 8 + hgt <= window.innerHeight - 8 ? r.bottom + 8 : Math.max(8, r.top - hgt - 8);
    }
    tip.style.transform = 'translate3d(' + Math.round(x + window.scrollX) + 'px,' + Math.round(Math.max(8, y) + window.scrollY) + 'px,0)';
  }
  var hoverAct = '', hoverKey = '', tipTimer = 0;
  function hideTip() { clearTimeout(tipTimer); tipTimer = 0; tip.hidden = true; hoverAct = ''; hoverKey = ''; }
  function leaveHover() {
    hideTip();
    S.hoverRow = null;
    highlightLinkedPerks(body.querySelector('.wpn-detail'), S.sel, null);
    if (!S.hoverPlug) { return; }
    S.hoverPlug = null;
    renderHover();
  }
  function perkTip(i, col, p) {
    var cols = poolRow(i)[2], cell = null, cells = cellsOf(cols[col]);
    for (var k = 0; k < cells.length; k++) { if (shownPlug(cells[k]) === p) { cell = cells[k]; } }
    if (!cell) { return ''; }
    var base = P.p[cell[0]], enh = cell[1] >= 0 ? P.p[cell[1]] : null, shownP = P.p[p];
    var statsTable = '';
    var keys = {};
    base[P_ST].forEach(function (x) { keys[x[0]] = 1; });
    if (enh) { enh[P_ST].forEach(function (x) { keys[x[0]] = 1; }); }
    function val(plug, s) { var v = 0; plug[P_ST].forEach(function (x) { if (x[0] == s) { v += x[1]; } }); return v; }
    var ks = Object.keys(keys);
    if (ks.length) {
      statsTable = '<table><tr><td></td><td class="n" style="color:var(--bone-dim)">基础</td>' + (enh ? '<td class="e">强化</td>' : '') + '</tr>' +
        ks.map(function (s) {
          var b = val(base, s), e = enh ? val(enh, s) : 0;
          return '<tr><td>' + esc(P.s[s][1]) + '</td><td class="n">' + (b > 0 ? '+' : '') + b + '</td>' +
            (enh ? '<td class="e">' + (e > 0 ? '+' : '') + e + '</td>' : '') + '</tr>';
        }).join('') + '</table>';
    }
    var bits = marksOf(i)[cell[0]] || 0;
    var desc = T ? T.pd[p] : '', site = T && T.ps[p] >= 0 ? T.H[T.ps[p]] : '';
    return '<header>' + imgTag(shownP[P_ICON], '', '', true) + '<div><h5>' + esc(shownP[P_NAME]) + '</h5><span class="ty">' +
      esc(P.pt[shownP[P_TYPE]]) + (enh ? ' · 有强化版' : '') + (bits ? ' · ' + HALO[bits][1] : '') + '</span></div></header>' + statsTable +
      (desc ? '<p class="lab">游戏内说明</p><p class="db">' + esc(desc).replace(/\n/g, '<br>') + '</p>' : '') +
      (site ? '<p class="lab">站内实测</p>' + site : '');
  }
  function statTip(i, s) {
    var res = computeInner(i, rollOf(i), null, s), x = res.byStat[s];
    if (!x) { return ''; }
    var charge = s === HSTAT[STAT_HASH.CHARGE_TIME];
    var prev = x.base, out = ['<tr><td>基础</td><td class="n">' + prev + '</td></tr>'];
    res.tipSteps.forEach(function (step) {
      var v = step[1];
      if (v !== prev) { out.push('<tr><td>' + esc(step[0]) + '</td><td class="n">' + (v > prev ? '+' : '') + (v - prev) + '</td></tr>'); }
      prev = v;
    });
    if (x.name === '变焦' && res.zoomScaleSources && res.zoomScaleSources.length) {
      res.zoomScaleSources.forEach(function (src) {
        out.push('<tr><td>' + esc(src[0]) + '</td><td class="n">×' + src[1].toFixed(2) + '</td></tr>');
      });
    }
    out.push('<tr class="sum"><td>合计</td><td class="n">' + displayStatVal(res, x) + '</td></tr>');
    var vEff = effStatVal(res, x);
    if (x.name === '射程') {
      var m = rangeMeters(typeName(WR[i]), frameOf(WR[i])[0], vEff, {
        zoomStat: (res.byStat[SIDX['变焦']] || {}).value || 0,
        intrinsicHash: res.intrinsicHash,
        modifiers: { rangeAllScale: res.rangeAllScale, rangeHipScale: res.rangeHipScale, rangeAdsStatAdd: res.rangeAdsStatAdd }
      });
      if (m) { out.push('<tr class="sum"><td>腰射 / 瞄准</td><td class="n">' + fmtM(m.hip) + ' / ' + fmtM(m.ads) + '</td></tr>'); }
    }
    if (x.name === '填装速度') {
      var rs = reloadSeconds(typeName(WR[i]), V.am[WR[i][W_AMMO]][0], vEff, res.reloadDurationMod, frameKey(frameOf(WR[i])[0]));
      if (rs != null) { out.push('<tr class="sum"><td>填装时间</td><td class="n">' + fmtS(rs) + '</td></tr>'); }
    }
    if (x.name === '操控性') {
      var ht = handlingTimes(typeName(WR[i]), res.intrinsicHash, vEff, res.handlingDurationMod, res.activeHashes);
      if (ht) { out.push('<tr class="sum"><td>抽出 / 收起 / 开镜</td><td class="n">' + fmtS(ht.ready) + ' / ' + fmtS(ht.stow) + ' / ' + fmtS(ht.ads) + '</td></tr>'); }
    }
    return '<h5>' + esc(x.name) + '</h5><p class="lab">' + (charge ? '充能时间只取最高加成' : '显示值逐项累计') + '</p><table>' + out.join('') + '</table>';
  }
  function mwTip(i) {
    var roll = rollOf(i), res = compute(i, roll), opt = res.mw.opt, pr = poolRow(i);
    if (!opt) { return '<h5>大师杰作</h5><p class="lab">未装配 · 点击选择大师杰作属性</p>'; }
    var plug = P.p[opt[2]];
    var main = res.mw.mw[opt[1]] || 0;
    return '<header>' + imgTag(plug[P_ICON], '', '', true) + '<div><h5>' + esc(plug[P_NAME]) + '</h5><span class="ty">' +
      (has(pr[5] || [], roll.mw) ? 'Aegis 推荐' : '大师杰作') + '</span></div></header><table><tr><td>' + esc(opt[0]) +
      '</td><td class="n">+' + main + '</td></tr></table>' +
      (pr[4] && roll.t ? '<p class="lab">' + esc(tierText(i, roll, res.mw)) + '</p>' : '') +
      (!pr[4] ? '<p class="lab">满级 +10；专家版满级时其余 +3</p>' : '');
  }
  function modTip(p) {
    var plug = P.p[p];
    var stats = plug[P_ST].map(function (x) { return '<tr><td>' + esc(P.s[x[0]][1]) + '</td><td class="n">' + (x[1] > 0 ? '+' : '') + x[1] + '</td></tr>'; }).join('');
    return '<header>' + imgTag(plug[P_ICON], '', '', true) + '<div><h5>' + esc(plug[P_NAME]) + '</h5><span class="ty">' +
      esc(P.pt[plug[P_TYPE]]) + '</span></div></header>' + (stats ? '<table>' + stats + '</table>' : '') +
      (T && T.pd[p] ? '<p class="lab">游戏内说明</p><p class="db">' + esc(T.pd[p]).replace(/\n/g, '<br>') + '</p>' : '');
  }

  var ac = { items: [], at: -1, tok: null, px: -1, py: -1 };
  function currentToken() {
    var val = input.value;
    var pos = input.selectionStart == null ? val.length : input.selectionStart;
    var norm = normQ(val), list = tokenize(val), keys = keysOf(S.scope);
    for (var k = 0; k < list.length; k++) {
      var sp = spanKwToken(norm, list, k, keys);
      if (sp.multi) {
        if (list[k].a < pos && pos <= sp.endPos) {
          return { t: 'kw', k: list[k].k, v: sp.rawVal, q: false, neg: list[k].neg, a: list[k].a, b: sp.endPos };
        }
        if (pos > sp.endPos && sp.endIdx === list.length - 1 && /^\s+$/.test(norm.slice(sp.endPos, pos)) && shouldHoldSpaceSplit(sp)) {
          return { t: 'kw', k: list[k].k, v: sp.rawVal + ' ', q: false, neg: list[k].neg, a: list[k].a, b: pos };
        }
        k = sp.endIdx;
        continue;
      }
      if ((list[k].t === 'kw' || list[k].t === 'w') && list[k].a < pos && pos <= list[k].b) { return list[k]; }
      if (list[k].t === 'kw' && !list[k].q && pos > list[k].b && k === list.length - 1 &&
          /^\s+$/.test(norm.slice(list[k].b, pos)) && shouldHoldSpaceSplit(sp)) {
        return { t: 'kw', k: list[k].k, v: sp.rawVal + ' ', q: false, neg: list[k].neg, a: list[k].a, b: pos };
      }
    }
    return null;
  }
  var perkIndex = null;
  function perkRows(k) {
    if (!perkIndex) { perkIndex = {}; }
    var key = /^col[1-5]$/.test(k) || k === 'origintrait' || k === 'perk1' || k === 'perk2' ? k : 'all';
    if (!perkIndex[key]) {
      var idx = perkIndex[key] = {};
      REPS.wpn.forEach(function (i) {
        var names = /^col[1-5]$/.test(key) ? colPerkNames(i, +key.slice(3))
          : key === 'origintrait' ? perkNames(i, R_ORIGIN)
          : key === 'perk1' ? perkNames(i, R_TRAIT, 1)
          : key === 'perk2' ? perkNames(i, R_TRAIT, 2)
          : perkNames(i);
        for (var j = 0; j < names.length; j++) {
          var list = idx[names[j]] || (idx[names[j]] = []);
          if (list[list.length - 1] !== i) { list.push(i); }
        }
      });
    }
    return perkIndex[key];
  }
  function suggest() {
    if (document.activeElement !== input) { closeAc(); return; }
    var t = currentToken();
    if (!t) {
      var pos = input.selectionStart == null ? input.value.length : input.selectionStart;
      var before = input.value.slice(0, pos);
      if (!before || /\s$/.test(before)) {
        t = { t: 'empty', a: pos, b: pos, neg: false };
      }
    }
    ac.tok = t;
    ac.items = [];
    if (!t) { closeAc(); return; }
    var q = input.value, rest = composeQuery(q.slice(0, t.a) + q.slice(t.b));
    var restTree = parse(tokenize(rest), keysOf(S.scope));
    var pool = run(S.scope, restTree), mark = {};
    pool.forEach(function (i) { mark[i] = 1; });
    var keys = keysOf(S.scope);
    var groups = [];
    function kwItem(k) {
      var m = KEY_META[k] || { title: k, hint: '' };
      return { text: k + ':', label: m.title, badge: k + ':', hint: m.hint, n: -1, keep: true, icon: '' };
    }
    function count(fn) { var n = 0; for (var k = 0; k < pool.length; k++) { if (fn(pool[k])) { n++; } } return n; }
    function pushGradeOpts(opts, usePy, matchFn, title, key, anyLabel) {
      var rows = opts.filter(function (v) {
        return !f || fold(v).indexOf(f) !== -1 || (usePy && pyMatch(v, t.v));
      }).map(function (v) {
        return [v, count(function (i) { return matchFn(i, v); })];
      }).filter(function (x) { return x[1] > 0; });
      if (rows.length) {
        groups.push([title, rows.map(function (x) {
          return { text: key + ':' + x[0], label: x[0] === 'any' ? anyLabel : x[0], badge: x[0] === 'any' ? 'any' : '', n: x[1], icon: '' };
        })]);
      }
    }
    if (t.t === 'empty') {
      var pri = KEY_PRIMARY.filter(function (k) { return has(keys, k); }).map(kwItem);
      var adv = keys.filter(function (k) { return !has(KEY_PRIMARY, k); }).map(kwItem);
      if (pri.length) { groups.push(['常用筛选', pri]); }
      if (adv.length) { groups.push(['进阶栏位', adv]); }
    } else if (t.t === 'kw' && has(keys, t.k)) {
      var f = fold(t.v), vals = [];
      if (t.k === 'is') {
        var matched = {};
        isMatches(S.scope, t.v).forEach(function (v) { matched[v] = true; });
        function pushIsGroup(title, list, sortByCount) {
          var rows = [];
          list.forEach(function (v) {
            if (!matched[v]) { return; }
            var c = count(IS[S.scope][v]);
            if (c) { rows.push([v, c]); }
          });
          if (sortByCount) { rows.sort(function (a, b) { return b[1] - a[1]; }); }
          if (rows.length) {
            groups.push([title, rows.map(function (r) {
              var val = /[\s()]/.test(r[0]) ? '"' + r[0] + '"' : r[0];
              return { text: 'is:' + val, label: r[0], n: r[1], icon: pillIcon({ t: 'kw', k: 'is', v: r[0] }) || isExtraIcon(r[0]) };
            })]);
          }
        }
        if (S.scope === 'wpn') {
          var tyNames = namesOf(V.ty, 0).concat(V.qt.map(function (e) { return e[0]; })).filter(function (v, idx, arr) { return arr.indexOf(v) === idx; });
          pushIsGroup('槽位', V.slot, false);
          pushIsGroup('元素', namesOf(V.el, 0), false);
          pushIsGroup('弹药', namesOf(V.am, 0), false);
          pushIsGroup('勇士', namesOf(V.br, 0), false);
          pushIsGroup('品质', ['异域', '传说', '稀有', '罕见', '普通'], false);
          pushIsGroup('武器类型', tyNames, true);
          pushIsGroup('标志', ['可锻造', '可强化', '可升阶', '专家', '全息', '复刻', '已钉选'], false);
        } else if (S.scope === 'armor') {
          pushIsGroup('职业', V.cls, false);
          pushIsGroup('部位', V.part, false);
          pushIsGroup('标志', ['异域', '已钉选'], false);
        } else {
          isMatches(S.scope, t.v).forEach(function (v) { vals.push([v, count(IS[S.scope][v])]); });
        }
      } else if (t.k === 'frame' && S.scope === 'wpn') {
        V.fr.forEach(function (fr) {
          if ((fold(fr[0]).indexOf(f) !== -1 || pyMatch(fr[0], t.v)) && !vals.some(function (v) { return v[0] === fr[0]; })) {
            var n = count(function (i) { return !isExotic(WR[i]) && frameOf(WR[i])[0] === fr[0]; });
            if (n) { vals.push([fr[0], n, fr[1] || '']); }
          }
        });
      } else if (t.k === 'source' && S.scope === 'sets') {
        var seenSrc = {};
        SR.forEach(function (row) {
          [row[T_SRC], row[T_KIND]].forEach(function (s) {
            if (!s || seenSrc[s] || (stripQueryDelimiters(s).indexOf(stripQueryDelimiters(t.v)) === -1 && !aliasMatch(s, t.v) && !pyMatch(s, t.v))) { return; }
            seenSrc[s] = 1;
            vals.push([s, count(function (i) {
              return stripQueryDelimiters(SR[i][T_SRC] + ' ' + SR[i][T_KIND]).indexOf(stripQueryDelimiters(s)) !== -1;
            })]);
          });
        });
      } else if (t.k === 'source') {
        V.src.forEach(function (s, k) {
          if (fold(s).indexOf(f) !== -1 || aliasMatch(s, t.v) || pyMatch(s, t.v)) {
            vals.push([s, count(function (i) {
              var v = (S.scope === 'armor' ? AR[i][A_SRC] : WR[i][W_SRC]);
              return Array.isArray(v) ? v.indexOf(k) !== -1 : v === k;
            })]);
          }
        });
      } else if (t.k === 'aegis' && S.scope === 'wpn') {
        pushGradeOpts(
          ['S', 'A', 'B', 'C', 'D', 'E', 'F', '>=A', '>=B', 'any'],
          false,
          function (i, v) { return matchAegis(WR[i][W_GRADE], v); },
          'Aegis 评级', 'aegis', '有 Aegis 评级'
        );
      } else if (t.k === 'lgpig' && S.scope === 'wpn') {
        pushGradeOpts(
          ['独一档', 'T0', 'T0.5', 'T1', 'T1.5', 'T2', 'T2.5', 'T3', 'T4', '工具枪', '输出T0', '高难T0', '清怪T0', '>=T1', '输出', '高难', '清怪', 'any'],
          true,
          function (i, v) { return matchLgWpn(WR[i][W_GRADE], v); },
          '小棒猪评级', 'lgpig', '有小棒猪评级'
        );
      } else if (t.k === 'lgpig' && S.scope === 'armor') {
        pushGradeOpts(
          ['输出', '高难', '清怪', '割草', '跑图', 'any'],
          true,
          function (i, v) { return matchLgArmor(AR[i][A_ROLE], v); },
          '小棒猪定位', 'lgpig', '有小棒猪定位'
        );
      } else if (t.k === 'breaker') {
        Object.keys(V.br).forEach(function (b) {
          if (fold(V.br[b][0]).indexOf(f) !== -1 || pyMatch(V.br[b][0], t.v)) { vals.push([V.br[b][0], count(function (i) { return WR[i][W_BR] === +b; })]); }
        });
      } else if (t.k === 'season') {
        var ssnMap = {};
        pool.forEach(function (i) {
          var sv = S.scope === 'armor' ? AR[i][A_SSN] : S.scope === 'sets' ? SR[i][T_SSN] : WR[i][W_SSN];
          if (sv == null || sv === '') { return; }
          var key = String(sv);
          if (!f || fold(key).indexOf(f) !== -1) { ssnMap[key] = (ssnMap[key] || 0) + 1; }
        });
        var ssnList = Object.keys(ssnMap).sort(function (a, b) { return (+b || 0) - (+a || 0) || b.localeCompare(a); });
        if (ssnList.length) {
          groups.push(['赛季' + (f ? ' · 含「' + t.v + '」' : ''), ssnList.slice(0, 20).map(function (sv) {
            return { text: 'season:' + sv, label: /^\d+$/.test(sv) ? '第 ' + sv + ' 赛季' : sv, badge: /^\d+$/.test(sv) ? sv : '', n: ssnMap[sv], icon: '' };
          })]);
        }
      } else if (t.k === 'stat') {
        if (!P) { need('pool', suggest); }
        else {
          var sm = /^([^:]+):(.*)$/.exec(t.v);
          if (!sm) {
            var ef = enFold(t.v);
            var stItems = P.s.filter(function (s) {
              var tag = STAT_TAG[s[1]] || '';
              return !f || fold(s[1]).indexOf(f) !== -1 || (ef && tag.indexOf(ef) !== -1) || (ef && STAT_EN[ef] === s[1]) || pyMatch(s[1], t.v);
            }).map(function (s) {
              return { text: 'stat:' + s[1] + ':', label: s[1], badge: STAT_TAG[s[1]] || '', n: -1, keep: true, icon: '' };
            });
            if (stItems.length) { groups.push(['属性' + (f ? ' · 含「' + t.v + '」' : ''), stItems]); }
          } else {
            var si = statIndex(sm[1]);
            var sName = si >= 0 ? P.s[si][1] : sm[1];
            var restVal = sm[2];
            if (si >= 0 && /^(?:>=|<=|[><=])?$/.test(restVal)) {
              if (!restVal) {
                var OPS = [
                  ['>=', '≥', '大于等于'],
                  ['<=', '≤', '小于等于'],
                  ['=',  '=', '等于'],
                  ['>',  '>', '大于'],
                  ['<',  '<', '小于']
                ];
                groups.push([sName + ' · 比较符', OPS.map(function (o) {
                  return { text: 'stat:' + sName + ':' + o[0], label: o[2], badge: o[0], n: -1, keep: true, icon: '<span class="ac-ic ac-op" aria-hidden="true">' + o[1] + '</span>' };
                })]);
              }
              var freq = {};
              pool.forEach(function (i) {
                var g = defaultStat(i, si);
                if (g >= 0) { freq[g] = (freq[g] || 0) + 1; }
              });
              var opStr = restVal || '';
              var numList = Object.keys(freq).map(Number).sort(function (a, b) {
                return freq[b] - freq[a] || b - a;
              }).slice(0, 14);
              if (opStr) {
                numList = numList.map(function (v) {
                  return [v, count(function (i) { var g = defaultStat(i, si); return g >= 0 && cmp(opStr + v, g); })];
                }).filter(function (x) { return x[1] > 0; });
              } else {
                numList = numList.map(function (v) { return [v, freq[v]]; });
              }
              if (numList.length) {
                groups.push([sName + (opStr ? ' ' + opStr + ' 常用数值' : ' · 常见档位（直接点选或输入数字）'), numList.map(function (x) {
                  return { text: 'stat:' + sName + ':' + opStr + x[0], label: (opStr ? opStr + ' ' : '') + x[0], n: x[1], icon: '' };
                })]);
              }
            }
          }
        }
      } else if (isPerkKey(t.k) && S.scope === 'wpn') {
        if (!P) { need('pool', suggest); }
        else {
          var idx = perkRows(t.k);
          Object.keys(idx).forEach(function (n) {
            if (!f || fold(n).indexOf(f) !== -1 || pyMatch(n, t.v)) {
              var c = 0;
              idx[n].forEach(function (i) { if (mark[i]) { c++; } });
              if (c) { vals.push([n, c]); }
            }
          });
          if (!f && vals.length > 24) {
            vals.sort(function (a, b) { return b[1] - a[1]; });
            vals = vals.slice(0, 24);
          }
        }
      }
      vals = vals.filter(function (v) { return v[1] !== 0; });
      vals.sort(function (a, b) { return b[1] - a[1]; });
      if (vals.length) {
        var grpLabel = (KEY_META[t.k] ? KEY_META[t.k].title : t.k.toUpperCase()) + (f ? ' · 含「' + t.v + '」' : isPerkKey(t.k) ? ' · 热门' : '');
        groups.push([grpLabel, vals.map(function (v) {
          var val = /[\s()]/.test(v[0]) ? '"' + v[0] + '"' : v[0];
          var ic = '';
          if (t.k === 'is') { ic = pillIcon({ t: 'kw', k: 'is', v: v[0] }) || isExtraIcon(v[0]); }
          else if (t.k === 'breaker') { ic = pillIcon({ t: 'kw', k: 'breaker', v: v[0] }); }
          else if (t.k === 'frame') { ic = v[2] ? imgTag(v[2], '', '', true) : ''; }
          else if (isPerkKey(t.k)) { ic = (P && perkIcon(v[0]) ? imgTag(perkIcon(v[0]), '', '', true) : ''); }
          return { text: t.k + ':' + val, label: v[0], n: v[1], icon: ic };
        })]);
      }
    } else if (t.t === 'w') {
      var fw = fold(t.v);
      var ks = keys.filter(function (k) {
        var m = KEY_META[k] || { title: '', alias: '' };
        return k.indexOf(fw) === 0 || fold(m.title).indexOf(fw) !== -1 || fold(m.alias).indexOf(fw) !== -1;
      }).map(kwItem);
      if (ks.length) { groups.push(['筛选关键字', ks]); }
      var isv = isMatches(S.scope, t.v).map(function (v) {
        return { text: 'is:' + v, label: v, badge: 'is:' + v, n: count(IS[S.scope][v]), icon: pillIcon({ t: 'kw', k: 'is', v: v }) || isExtraIcon(v) };
      }).filter(function (x) { return x.n; });
      if (isv.length) { groups.push(['类型 / 标签', isv]); }
    }
    var html = '', n = 0, acUnit = S.scope === 'armor' ? '件' : S.scope === 'sets' ? '套' : '把';
    groups.forEach(function (g) {
      var hasIco = g[1].some(function (it) { return !!it.icon; });
      html += '<li class="grp" role="presentation">' + esc(g[0]) + '</li>';
      g[1].forEach(function (it) {
        ac.items.push(it);
        var mc = it.badge && it.hint ? ' has-meta' : it.badge ? ' has-badge' : '';
        html += '<li class="opt' + (hasIco ? '' : ' no-ico') + '" role="option" id="wpn-ac-' + n + '" data-k="' + n + '" aria-selected="false">' +
          (hasIco ? (it.icon || '<span class="ac-ic" aria-hidden="true"></span>') : '') +
          '<span class="opt-main' + mc + '"><b>' + esc(it.label) + '</b>' +
          (it.badge ? '<code>' + esc(it.badge) + '</code>' : '') +
          (it.hint ? '<span class="opt-hint">' + esc(it.hint) + '</span>' : '') + '</span>' +
          '<span class="n">' + (it.n >= 0 ? it.n + ' ' + acUnit : '') + '</span></li>';
        n++;
      });
    });
    if (!n) { closeAc(); return; }
    acList.innerHTML = html;
    acList.scrollTop = 0;
    acHint.textContent = '点击或 ↑↓ 选择 · Tab / 回车补全 · Esc 收起';
    acBox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    ac.at = -1;
    ac.px = -1;
    ac.py = -1;
    markAc(false);
  }
  function markAc(scroll) {
    acList.querySelectorAll('.opt').forEach(function (li) {
      var on = +li.getAttribute('data-k') === ac.at;
      li.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && scroll) { li.scrollIntoView({ block: 'nearest' }); }
    });
    input.setAttribute('aria-activedescendant', ac.at >= 0 ? 'wpn-ac-' + ac.at : '');
  }
  function closeAc() {
    acBox.hidden = true;
    acList.innerHTML = '';
    ac.items = [];
    ac.at = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function acceptAc(k) {
    var it = ac.items[k], t = ac.tok;
    if (!it || !t) { return; }
    var q = input.value;
    var text = (t.neg ? '-' : '') + it.text;
    var next = q.slice(0, t.a) + text + (it.keep ? '' : ' ') + q.slice(t.b).replace(/^\s+/, '');
    if (it.keep) {
      input.value = next;
      var pos = t.a + text.length;
      input.setSelectionRange(pos, pos);
      syncQueryFromParts(false);
      suggest();
    } else {
      var sp = splitCommittable(next, keysOf(S.scope), false);
      if (sp.commit) { insertCommitted(sp.commit, !!sp.rest); }
      input.value = sp.rest;
      input.setSelectionRange(sp.rest.length, sp.rest.length);
      syncQueryFromParts(false);
      if (sp.rest) { suggest(); } else { closeAc(); }
    }
  }

  function hasNot(node) {
    return !!node && (node.op === 'not' || (!!node.xs && node.xs.some(hasNot)));
  }
  function evaluate() {
    tokens = tokenize(S.q);
    tree = parse(tokens, keysOf(S.scope));
    var want = wants(S.scope, tree), have = { pool: P, text: T };
    pending = '';
    ['pool', 'text'].forEach(function (name) {
      if (!want[name] || have[name]) { return; }
      if ((want[name] === NEED || (loads[name] && loads[name].failed)) && !pending) { pending = name; }
    });
    results = pending ? [] : run(S.scope, tree);
    var wantPerkKw = tokens.some(function (t) { return t.t === 'kw' && t.k === 'perk'; });
    ['pool', 'text'].forEach(function (name) {
      if (!want[name] || have[name]) { return; }
      if (waiting[name] || (loads[name] && loads[name].failed) || (name === 'text' && want.pool && !P)) { return; }
      if (name === 'text' && want.text === MORE && results.length > 0 && S.sel == null && !wantPerkKw && S.scope !== 'sets' && !hasNot(tree)) { return; }
      waiting[name] = true;
      need(name, function () {
        waiting[name] = false;
        var was = pending, before = results;
        evaluate();
        if (was !== pending || !sameList(before, results)) { render(); }
      });
    });
  }
  function renderLoadErrors() {
    setHtml(loadErrors, ['pool', 'text', 'pvp'].filter(function (name) {
      return loads[name] && loads[name].failed;
    }).map(function (name) {
      return '<p class="empty" role="alert">部分装备数据载入失败，相关查询和详情可能不完整。 <button type="button" data-act="retry-load" data-v="' + name + '">重试</button></p>';
    }).join(''));
  }
  function render() {
    renderLoadErrors();
    renderBar();
    renderPresets();
    renderConds();
    if (S.sel != null) { renderSplit(); } else { renderBrowse(); }
  }
  var typing = 0, waiting = {}, composing = false, blurTimer = 0;
  function setQuery(q, push) {
    clearTimeout(typing);
    typing = 0;
    S.q = q;
    evaluate();
    writeUrl(push);
    render();
  }
  function syncQueryFromParts(push) {
    setQuery(composeQuery(input.value), push);
  }
  function insertCommitted(piece, keepSlot) {
    if (editAt != null) {
      var left = committed.slice(0, editAt).trim();
      var right = committed.slice(editAt).trim();
      var mergedLeft = spliceQuery(left, piece, '');
      if (keepSlot && right) {
        committed = mergedLeft ? mergedLeft + ' ' + right : right;
        editAt = mergedLeft.length;
      } else {
        committed = spliceQuery(mergedLeft, '', right);
        editAt = null;
      }
    } else {
      committed = joinQuery(committed, piece);
    }
  }
  function finishEmptyEdit() {
    if (editAt == null) { return; }
    committed = cutQuery(committed, []);
    editAt = null;
    syncQueryFromParts(false);
  }
  function setFullQuery(q, push) {
    editAt = null;
    var sp = splitCommittable(q, keysOf(S.scope), true);
    committed = sp.commit;
    input.value = sp.rest;
    syncQueryFromParts(push);
  }
  function commitDraft(forceAll) {
    var sp = splitCommittable(input.value, keysOf(S.scope), forceAll);
    if (sp.commit) {
      insertCommitted(sp.commit, !forceAll && !!sp.rest);
      input.value = sp.rest;
      syncQueryFromParts(false);
      return true;
    }
    if (!input.value.trim() && input.value) {
      input.value = '';
      clearBtn.hidden = !committed;
    }
    if (forceAll && editAt != null) { finishEmptyEdit(); }
    return false;
  }
  function addToken(tok) {
    commitDraft(true);
    var list = tokenize(committed);
    if (list.some(function (t) { return committed.slice(t.a, t.b) === tok; })) { return; }
    committed = joinQuery(committed, tok);
    syncQueryFromParts(false);
  }
  function removeCommittedRange(a, b) {
    var list = tokenize(committed);
    var hit = list.filter(function (t) { return t.a === a && t.b === b; })[0];
    if (hit && (hit.t === 'kw' || hit.t === 'w')) {
      committed = cutQuery(committed, [hit]);
    } else {
      committed = (committed.slice(0, a) + ' ' + committed.slice(b)).replace(/\s+/g, ' ').trim();
    }
  }
  function queryFlags() {
    var f = 0;
    (tokens || []).forEach(function (t) {
      if (t.neg) { return; }
      var val = t.t === 'kw' && t.k === 'is' ? t.v : (t.t === 'w' && bareIs('wpn', t.v, t.q) ? t.v : '');
      if (!val) { return; }
      var key = isKey('wpn', val);
      if (key === '全息') { f |= F_HOLO; }
      else if (key === '专家') { f |= F_ADEPT; }
    });
    return f;
  }
  function execCopyUrl(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function copyLinkToClipboard(btn) {
    var url = location.href;
    var show = function (label, ok) {
      if (!btn) { return; }
      var orig = btn.getAttribute('data-orig') || btn.textContent;
      btn.setAttribute('data-orig', orig);
      btn.textContent = label;
      btn.classList.toggle('is-copied', !!ok);
      clearTimeout(btn._copyT);
      btn._copyT = setTimeout(function () {
        btn.textContent = orig;
        btn.classList.remove('is-copied');
      }, ok ? 1400 : 1800);
    };
    var fallback = function () {
      var ok = execCopyUrl(url);
      show(ok ? '已复制' : '复制失败', ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { show('已复制', true); }, fallback);
    } else {
      fallback();
    }
  }
  function switchScopeState(nextScope, curQ, scrollY) {
    scopeState[S.scope] = { q: curQ, committed: committed, draft: input.value, scrollY: scrollY || 0 };
    S.scope = nextScope;
    editAt = null;
    var rs = scopeState[nextScope];
    committed = rs ? (rs.committed || '') : '';
    input.value = rs ? (rs.draft || '') : '';
    return rs || null;
  }
  function open(scope, i) {
    if (typing) { syncQueryFromParts(false); }
    closeAllPopovers({ skipDetail: true });
    var wasBrowse = (S.sel == null);
    if (wasBrowse) {
      S.savedScrollY = window.scrollY;
      try {
        history.replaceState(Object.assign({}, history.state || {}, { scrollY: S.savedScrollY }), '', location.href);
      } catch { /* ignore */ }
    }
    if (scope !== S.scope) {
      var rs = switchScopeState(scope, S.q, S.savedScrollY);
      S.q = rs ? (rs.q || '') : '';
      evaluate();
    }
    if (wasBrowse && scope === 'wpn') {
      var wf = queryFlags();
      if (wf && (WR[i][W_FLAG] & wf) !== wf) {
        var rep = WR[i][W_REP], fam = V.fam[WR[i][W_FAM]] || [];
        var best = i, bestHit = WR[i][W_FLAG] & wf;
        for (var fi = 0; fi < fam.length; fi++) {
          var m = fam[fi];
          if (WR[m][W_REP] !== rep) { continue; }
          var hit = WR[m][W_FLAG] & wf;
          if (hit === wf) { best = m; break; }
          if (hit && !bestHit) { best = m; bestHit = hit; }
        }
        i = best;
      }
    }
    if (S.sel !== i || S.scope !== scope) {
      S.pvpAcc = null;
      S.pvpMag = null;
      S.pvpMagBlank = false;
    }
    S.sel = i;
    S.pop = null;
    if (S.urlRoll && (scope !== 'wpn' || S.urlRoll.sel !== i)) {
      S.urlRoll = null;
    }
    if (scope === 'wpn' && P && S.urlRoll && S.urlRoll.sel === i) {
      S.rolls[WR[i][W_H]] = decodeRoll(i, S.urlRoll);
      S.urlRoll = null;
    }
    writeUrl(true);
    render();
    if (wasBrowse) { window.scrollTo(0, 0); }
  }

  boxEl.addEventListener('mousedown', function (e) {
    if (e.target === boxEl || e.target === chipsBox) {
      e.preventDefault();
      clearTimeout(blurTimer);
      input.focus();
      suggest();
    }
  });
  function onDraftInput() {
    clearBtn.hidden = !(committed || input.value);
    if (!input.value.trim()) {
      if (input.value) { input.value = ''; }
      clearBtn.hidden = !committed;
      closeAc();
      clearTimeout(typing);
      typing = 0;
      if (S.q !== composeQuery('')) { syncQueryFromParts(false); }
      return;
    }
    if (commitDraft(false)) {
      if (input.value) { suggest(); } else { closeAc(); }
      return;
    }
    closeAc();
    clearTimeout(typing);
    typing = setTimeout(function () { typing = 0; syncQueryFromParts(false); suggest(); }, 120);
  }
  input.addEventListener('compositionstart', function () { composing = true; });
  input.addEventListener('compositionend', function () { composing = false; onDraftInput(); });
  input.addEventListener('input', function () {
    loadPinyin();
    if (!composing) { onDraftInput(); }
  });
  input.addEventListener('click', suggest);
  input.addEventListener('focus', function () {
    clearTimeout(blurTimer);
    loadPinyin();
  });
  input.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) { return; }
    if (e.key === 'Backspace' && !e.repeat && !input.value && committed) {
      if (editAt != null) {
        e.preventDefault();
        finishEmptyEdit();
        suggest();
        return;
      }
      var cl = tokenize(committed);
      if (cl.length) {
        e.preventDefault();
        var last = cl[cl.length - 1];
        var raw = committed.slice(last.a, last.b);
        committed = committed.slice(0, last.a).trim();
        input.value = raw;
        input.setSelectionRange(raw.length, raw.length);
        syncQueryFromParts(false);
        suggest();
        return;
      }
    }
    if (acBox.hidden) {
      if (e.key === 'Enter') {
        if (input.value.trim()) {
          e.preventDefault();
          commitDraft(true);
          closeAc();
        } else if (editAt != null) {
          e.preventDefault();
          finishEmptyEdit();
        }
      } else if (e.key === 'Escape') {
        input.blur();
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); ac.at = Math.min(ac.items.length - 1, ac.at + 1); markAc(true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); ac.at = ac.at < 0 ? ac.items.length - 1 : Math.max(0, ac.at - 1); markAc(true); }
    else if (e.key === 'Tab') { if (ac.items.length) { e.preventDefault(); acceptAc(ac.at >= 0 ? ac.at : 0); } }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (ac.at >= 0) {
        acceptAc(ac.at);
      } else {
        if (input.value.trim()) { commitDraft(true); }
        else if (editAt != null) { finishEmptyEdit(); }
        closeAc();
      }
    }
    else if (e.key === 'Escape') { e.preventDefault(); closeAc(); }
  });
  input.addEventListener('blur', function () {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(function () {
      blurTimer = 0;
      if (document.activeElement !== input) {
        closeAc();
        if (input.value.trim() || editAt != null) { commitDraft(true); }
      }
    }, 150);
  });
  acBox.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch') { return; }
    if (e.clientX === ac.px && e.clientY === ac.py) { return; }
    ac.px = e.clientX;
    ac.py = e.clientY;
    var li = e.target.closest('.opt');
    if (!li) { return; }
    var k = +li.getAttribute('data-k');
    if (k !== ac.at) { ac.at = k; markAc(false); }
  });
  acBox.addEventListener('mousedown', function (e) {
    e.preventDefault();
    var li = e.target.closest('.opt');
    if (li) { acceptAc(+li.getAttribute('data-k')); }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') { return; }
    closeAllPopovers({ restoreFocus: true });
  });

  document.addEventListener('click', function (e) {
    if (!S.syntax && !S.drop && !S.pop && !S.fxOpen) { return; }
    var tgt = e.target;
    var inSel = function (sel) { return !!(tgt && tgt.closest && tgt.closest(sel)); };
    var scopeBtn = tgt && tgt.closest && tgt.closest('[data-act="scope"]');
    if (inSel('[data-act="view"]') || (scopeBtn && scopeBtn.getAttribute('data-v') !== S.scope)) { return; }
    var keepSyntax = S.syntax && (inSel('.wpn-syntax') || inSel('[data-act="syntax"]'));
    var keepDrop = S.drop && (inSel('.wpn-refine .grp') || inSel('[data-act="drop"]'));
    var keepPop = S.pop && (inSel('.picker') || inSel('[data-act="mwslot"]') || inSel('[data-act="modslot"]'));
    var keepFx = S.fxOpen && (inSel('.fx-drop') || inSel('[data-act="fxopen"]'));
    if (keepSyntax || keepDrop || keepPop || keepFx) { return; }
    if (e.preventDefault) { e.preventDefault(); }
    if (e.stopPropagation) { e.stopPropagation(); }
    if (e.stopImmediatePropagation) { e.stopImmediatePropagation(); }
    closeAllPopovers();
  }, true);

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) { return; }
    var act = el.getAttribute('data-act'), v = el.getAttribute('data-v');
    var i = S.sel;
    if (act !== 'drop' && !el.closest('.grp')) { closePops(); }
    switch (act) {
      case 'closepop':
        e.stopPropagation();
        closeAllPopovers({ restoreFocus: true });
        return;
      case 'copylink':
        copyLinkToClipboard(el);
        return;
      case 'retry-load':
        var wasPending = pending, beforeRetry = results;
        need(v, function () {
          if (v === 'pool' && S.scope === 'wpn' && S.sel != null && S.urlRoll && S.urlRoll.sel === S.sel) {
            S.rolls[WR[S.sel][W_H]] = decodeRoll(S.sel, S.urlRoll);
            S.urlRoll = null;
          }
          var was = pending, before = results;
          evaluate();
          if (was !== pending || !sameList(before, results)) { render(); }
          else {
            renderLoadErrors();
            if (S.sel != null) { renderDetail(); }
          }
        }, true);
        evaluate();
        if (wasPending !== pending || wasPending === v || !sameList(beforeRetry, results)) { render(); }
        else {
          renderLoadErrors();
          if (S.sel != null) { renderDetail(); }
        }
        return;
      case 'drop': {
        var kDrop = el.getAttribute('data-k') || '';
        var was = el.getAttribute('aria-expanded') === 'true';
        closePops();
        if (!was) {
          S.drop = kDrop;
          el.setAttribute('aria-expanded', 'true');
          var popEl = el.nextElementSibling;
          if (popEl && !popEl.childElementCount) { popEl.innerHTML = dropPopHtml(kDrop); }
          if (popEl) { popEl.hidden = false; }
          positionPopovers();
        }
        return;
      }
      case 'scope': {
        if (v === S.scope) { closeAllPopovers(); return; }
        clearTimeout(typing);
        typing = 0;
        closeAllPopovers({ skipDetail: true });
        closeAc();
        var curScrollY = S.sel == null ? window.scrollY : (S.savedScrollY || 0);
        warmScopePack(v, true);
        S.sel = null;
        S.urlRoll = null;
        var restored = switchScopeState(v, composeQuery(input.value), curScrollY);
        S.savedScrollY = restored ? (restored.scrollY || 0) : 0;
        S.pendingScrollY = S.savedScrollY;
        setQuery(restored ? (restored.q || '') : '', true);
        if (!restored) { window.scrollTo(0, 0); }
        return;
      }
      case 'view':
        closeAllPopovers({ skipDetail: true });
        S.pendingScrollY = 0;
        S.view = v; store('wpn.view', v); S.sel = null; S.urlRoll = null; writeUrl(true); render(); return;
      case 'close':
        closeAllPopovers({ skipDetail: true });
        S.pendingScrollY = S.savedScrollY || 0;
        S.sel = null; S.urlRoll = null; writeUrl(true); render(); return;
      case 'syntax':
        e.stopPropagation(); S.syntax = !S.syntax; renderBar(); return;
      case 'setq':
        S.syntax = false; S.sel = null; S.urlRoll = null; S.savedScrollY = 0; S.pendingScrollY = 0; setFullQuery(v, true); return;
      case 'preset':
      case 'facet':
      case 'sxval':
      case 'refine':
        commitDraft(true);
        if (e.shiftKey) { addToken('-' + v); return; }
        committed = toggled(committed, v, el.getAttribute('data-g'));
        syncQueryFromParts(false);
        return;
      case 'clear':
        clearTimeout(blurTimer);
        scopeState[S.scope] = null;
        editAt = null; S.savedScrollY = 0; S.pendingScrollY = 0; committed = ''; input.value = ''; closeAc(); setQuery('', false); return;
      case 'addq':
        commitDraft(true);
        S.sel = null; S.urlRoll = null; S.savedScrollY = 0; S.pendingScrollY = 0;
        committed = toggled(committed, v, el.getAttribute('data-g'), true);
        syncQueryFromParts(true);
        window.scrollTo(0, 0);
        return;
      case 'editpill': {
        clearTimeout(blurTimer);
        var ea = +el.getAttribute('data-a'), eb = +el.getAttribute('data-b');
        var eAll = tokenize(committed);
        var ehit = eAll.filter(function (t) { return t.a === ea && t.b === eb; })[0];
        if (!ehit || (ehit.t !== 'kw' && ehit.t !== 'w')) { return; }
        var eraw = committed.slice(ea, eb);
        if (!eraw) { return; }
        var prevDraft = input.value.trim();
        var esp = prevDraft ? splitCommittable(prevDraft, keysOf(S.scope), true) : null;
        var prevCommit = esp && esp.commit ? esp.commit : '';
        var eLeft, eRight;
        if (editAt != null && !prevCommit) {
          var eNonOps = eAll.filter(function (t) { return t.t === 'kw' || t.t === 'w'; });
          var eNth = eNonOps.indexOf(ehit);
          var cleaned = cutQuery(committed, []);
          var cNonOps = tokenize(cleaned).filter(function (t) { return t.t === 'kw' || t.t === 'w'; });
          var cHit = cNonOps[eNth];
          if (!cHit) { return; }
          eraw = cleaned.slice(cHit.a, cHit.b);
          eLeft = cleaned.slice(0, cHit.a).trim();
          eRight = cleaned.slice(cHit.b).trim();
        } else if (editAt != null) {
          if (editAt <= ea) {
            eLeft = spliceQuery(committed.slice(0, editAt), prevCommit, committed.slice(editAt, ea));
            eRight = committed.slice(eb).trim();
          } else {
            eLeft = committed.slice(0, ea).trim();
            eRight = spliceQuery(committed.slice(eb, editAt), prevCommit, committed.slice(editAt));
          }
        } else {
          eLeft = committed.slice(0, ea).trim();
          eRight = prevCommit ? joinQuery(committed.slice(eb).trim(), prevCommit) : committed.slice(eb).trim();
        }
        committed = eLeft && eRight ? eLeft + ' ' + eRight : (eLeft || eRight);
        editAt = eRight ? eLeft.length : null;
        input.value = eraw;
        input.focus();
        input.setSelectionRange(eraw.length, eraw.length);
        syncQueryFromParts(false);
        suggest();
        return;
      }
      case 'unpill': {
        clearTimeout(blurTimer);
        var a = +el.getAttribute('data-a'), b = +el.getAttribute('data-b');
        var fromBox = el.getAttribute('data-src') === 'box';
        if (fromBox) {
          if (editAt != null) {
            var uLeft = committed.slice(0, editAt), uRight = committed.slice(editAt);
            if (b <= editAt) {
              var uLHit = tokenize(uLeft).filter(function (t) { return t.a === a && t.b === b; })[0];
              uLeft = uLHit && (uLHit.t === 'kw' || uLHit.t === 'w')
                ? cutQuery(uLeft, [uLHit])
                : (uLeft.slice(0, a) + ' ' + uLeft.slice(b)).replace(/\s+/g, ' ').trim();
            } else if (a >= editAt) {
              var ra = a - editAt, rb = b - editAt;
              var uRHit = tokenize(uRight).filter(function (t) { return t.a === ra && t.b === rb; })[0];
              uRight = uRHit && (uRHit.t === 'kw' || uRHit.t === 'w')
                ? cutQuery(uRight, [uRHit])
                : (uRight.slice(0, ra) + ' ' + uRight.slice(rb)).replace(/\s+/g, ' ').trim();
            }
            uLeft = uLeft.trim();
            uRight = uRight.trim();
            committed = uLeft && uRight ? uLeft + ' ' + uRight : (uLeft || uRight);
            editAt = uRight ? uLeft.length : null;
          } else {
            removeCommittedRange(a, b);
          }
        } else if (editAt != null) {
          var qHit = tokenize(S.q).filter(function (t) { return t.a === a && t.b === b; })[0];
          var nextFull = qHit && (qHit.t === 'kw' || qHit.t === 'w')
            ? cutQuery(S.q, [qHit])
            : (S.q.slice(0, a) + ' ' + S.q.slice(b)).replace(/\s+/g, ' ').trim();
          setFullQuery(nextFull, false);
          if (document.activeElement === input) { suggest(); }
          return;
        } else if (b <= committed.length) {
          removeCommittedRange(a, b);
        } else {
          var prefixLen = committed ? committed.length + 1 : 0;
          var trimmed = input.value.trim();
          var da = Math.max(0, a - prefixLen), db = Math.min(trimmed.length, b - prefixLen);
          if (db > da && (!typing || S.q.slice(a, b) === trimmed.slice(da, db))) {
            var dlist = tokenize(trimmed);
            var dhit = dlist.filter(function (t) { return t.a === da && t.b === db; })[0];
            input.value = dhit && (dhit.t === 'kw' || dhit.t === 'w')
              ? cutQuery(trimmed, [dhit])
              : (trimmed.slice(0, da) + ' ' + trimmed.slice(db)).replace(/\s+/g, ' ').trim();
          } else {
            var sqHit = tokenize(S.q).filter(function (t) { return t.a === a && t.b === b; })[0];
            if (sqHit) {
              setFullQuery(cutQuery(S.q, [sqHit]), false);
              if (document.activeElement === input) { suggest(); }
              return;
            }
          }
        }
        syncQueryFromParts(false);
        if (document.activeElement === input) { suggest(); }
        return;
      }
      case 'open': {
        var selStr = window.getSelection ? window.getSelection().toString().trim() : '';
        if (selStr) { e.preventDefault(); return; }
        if (e.metaKey || e.ctrlKey || e.shiftKey) { return; }
        e.preventDefault();
        open(el.getAttribute('data-scope') || S.scope, +el.getAttribute('data-i'));
        return;
      }
      case 'pin': {
        var key = pinKey(S.scope, i);
        if (has(pins, key)) { pins.splice(pins.indexOf(key), 1); } else { pins.push(key); }
        store('wpn.pins', pins); render(); return;
      }
      case 'unpinall':
        pins = []; store('wpn.pins', pins); render(); return;
      case 'rail':
        S.railOff = !S.railOff; store('wpn.railOff', S.railOff);
        if (S.sel != null && rail && rail.scope === S.scope && sameList(rail.list, results)) {
          syncRailVisibility();
          syncRailCurrent(!rail.savedTop);
        } else {
          render();
        }
        return;
      case 'perk': {
        var col = +el.getAttribute('data-col'), plug = +el.getAttribute('data-plug'), roll = rollOf(i);
        var isFixedCol = cellsOf(poolRow(i)[2][col]).length === 1;
        var ammoStr = ammoEn(V.am[WR[i][W_AMMO]][0]);
        var curRes = compute(i, roll);
        var hasBadge = hasPerkBadge(plug, ammoStr, curRes && curRes.magBaseCap, isFixedCol);
        var ph = String(P.p[plug][P_HASH]);
        var tot = hasBadge ? perkSteps(resolveAmmoSpec(perkSpec(plug), ammoStr), plug, ammoStr, curRes && curRes.magBaseCap) : 0;
        if (isFixedCol || roll.sel[col] === plug) {
          if (hasBadge) {
            var cur = perkStepOf(plug, ammoStr, false, isFixedCol);
            if (cur < 0) {
              S.perkStep[ph] = tot > 0 ? 0 : -1;
            } else if (cur + 1 < tot) {
              S.perkStep[ph] = cur + 1;
            } else if (isFixedCol) {
              S.perkStep[ph] = -1;
            } else {
              delete roll.sel[col];
              delete S.perkStep[ph];
            }
          } else {
            if (isFixedCol) { return; }
            delete roll.sel[col];
          }
          if (isFixedCol) { S.hoverPlug = null; hideTip(); patchWeaponDetail(i); return; }
        } else {
          roll.sel[col] = plug;
          if (hasBadge) {
            var isPiSel = !!(PVP_CHRONO_PERKS[ph] && PVP_CHRONO_PERKS[ph].kind === 'precisionInstrument');
            S.perkStep[ph] = isPiSel ? -1 : (tot > 0 ? 0 : -1);
          }
        }
        saveRoll(i); S.hoverPlug = null; hideTip(); patchWeaponDetail(i); return;
      }
      case 'resetroll': {
        delete S.rolls[WR[i][W_H]];
        delete pendingRolls[WR[i][W_H]];
        var rpr = P ? poolRow(i) : null;
        if (rpr) {
          rpr[2].forEach(function (col) {
            cellsOf(col).forEach(function (cell) {
              if (cell[0] >= 0 && P.p[cell[0]]) { delete S.perkStep[String(P.p[cell[0]][P_HASH])]; }
              if (cell[1] >= 0 && P.p[cell[1]]) { delete S.perkStep[String(P.p[cell[1]][P_HASH])]; }
            });
          });
          (rpr[8] || []).forEach(function (cp) {
            if (cp >= 0 && P.p[cp]) { delete S.perkStep[String(P.p[cp][P_HASH])]; }
          });
        }
        persistRolls();
        S.pop = null;
        S.hoverPlug = null;
        hideTip();
        writeUrl(false);
        patchWeaponDetail(i);
        return;
      }
      case 'mwslot':
        e.stopPropagation(); S.pop = S.pop === 'mw' ? null : 'mw'; hideTip(); patchWeaponDetail(i); return;
      case 'modslot':
        e.stopPropagation(); S.pop = S.pop === 'mod' ? null : 'mod'; hideTip(); patchWeaponDetail(i); return;
      case 'mwpick': {
        var r1 = rollOf(i); r1.mw = v || ''; S.pop = null; hideTip();
        saveRoll(i); patchWeaponDetail(i); return;
      }
      case 'level': {
        var r2 = rollOf(i); r2.lv = +v; saveRoll(i); patchWeaponDetail(i); return;
      }
      case 'tier': {
        var r3 = rollOf(i); r3.t = +v; syncModForTier(i, r3); saveRoll(i); patchWeaponDetail(i); return;
      }
      case 'modpick': {
        var r4 = rollOf(i); r4.mod = +v; S.pop = null; hideTip(); saveRoll(i); patchWeaponDetail(i); return;
      }
      case 'cat': {
        var ck = +v || 1, r5 = rollOf(i);
        r5.cat = r5.cat === ck ? 0 : ck;
        S.hoverPlug = null;
        hideTip();
        saveRoll(i);
        patchWeaponDetail(i);
        return;
      }
      case 'statsmode':
        if (S.statsMode === v) { return; }
        S.statsMode = v; patchWeaponDetail(i, true); return;
      case 'pvpreset': {
        S.pvpAcc = null;
        if (PVP) { PVP.refreshPvpNumbers(); }
        return;
      }
      case 'pvpmagreset': {
        S.pvpMag = null;
        S.pvpMagBlank = false;
        if (PVP) { PVP.refreshPvpNumbers(); }
        return;
      }
      case 'pvpstatreset': {
        S.pvpStat = 0;
        if (PVP) { PVP.refreshPvpNumbers(); }
        return;
      }
      case 'fx': {
        var ix = S.fx.indexOf(v);
        if (ix >= 0) { S.fx.splice(ix, 1); delete S.fxStep[v]; }
        else { S.fx.push(v); S.fxStep[v] = 0; }
        patchWeaponDetail(i); return;
      }
      case 'fxstep': {
        var ns = +el.getAttribute('data-n') || 1;
        var curFx = S.fxStep[v] || 0;
        if (curFx + 1 < ns) {
          S.fxStep[v] = curFx + 1;
        } else {
          var fxi = S.fx.indexOf(v);
          if (fxi >= 0) { S.fx.splice(fxi, 1); }
          delete S.fxStep[v];
        }
        patchWeaponDetail(i); return;
      }
      case 'perkstep': {
        var n = +el.getAttribute('data-n') || 1, isPI = el.getAttribute('data-pi') === '1';
        var ammoS = S.sel != null ? ammoEn(V.am[WR[S.sel][W_AMMO]][0]) : 'Primary';
        var pI = PIDX[+v], curS = pI != null ? perkStepOf(pI, ammoS) : (S.perkStep[v] || 0);
        S.perkStep[v] = isPI ? (curS + 2) % (n + 1) - 1 : (curS + 1) % n;
        patchWeaponDetail(i); return;
      }
      case 'fxopen':
        e.stopPropagation();
        S.fxOpen = !S.fxOpen;
        if (!S.fxOpen) { S.fxg = ''; }
        patchWeaponDetail(i); return;
      case 'fxg':
        S.fxg = S.fxg === v ? '' : v;
        patchWeaponDetail(i); return;
      case 'usedaegis':
        S.hideAegis = !S.hideAegis;
        store('wpn.hideAegis', S.hideAegis);
        renderDetail(); return;

    }
  });
  document.addEventListener('pointerdown', function (e) {
    if (e.target && e.target.matches && e.target.matches('.range[data-act="pvpacc"], .range[data-act="pvpmag"], .range[data-act="pvpstat"]')) {
      if (PVP && PVP.beginPvpDrag) { PVP.beginPvpDrag(); }
    }
  });
  window.addEventListener('pointerup', function () {
    if (PVP && PVP.endPvpDrag) { PVP.endPvpDrag(); }
  });
  window.addEventListener('pointercancel', function () {
    if (PVP && PVP.endPvpDrag) { PVP.endPvpDrag(); }
  });
  document.addEventListener('input', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) { return; }
    var act = el.getAttribute('data-act');
    if (act === 'pvpacc') { S.pvpAcc = +el.value; if (PVP) { PVP.refreshPvpNumbers(true); } }
    if (act === 'pvpstat') { S.pvpStat = +el.value; if (PVP) { PVP.refreshPvpNumbers(true); } }
    if (act === 'pvpstatnum') {
      var raw = String(el.value || '').trim();
      if (raw === '') { return; }
      var num = parseInt(raw, 10);
      if (Number.isNaN(num)) { return; }
      var clamped = Math.max(0, Math.min(200, num));
      if (clamped !== num) { el.value = String(clamped); }
      S.pvpStat = clamped;
      if (PVP) { PVP.refreshPvpNumbers(true); }
    }
    if (act === 'pvpmag') { S.pvpMag = +el.value; S.pvpMagBlank = false; if (PVP) { PVP.refreshPvpNumbers(true); } }
    if (act === 'pvpmagnum') {
      var mRaw = String(el.value || '').trim();
      if (mRaw === '') { S.pvpMagBlank = true; el.style.width = '1ch'; return; }
      var mNum = parseInt(mRaw, 10);
      if (Number.isNaN(mNum)) { return; }
      var maxM = +el.max || 999;
      if (mNum > maxM) { mNum = maxM; el.value = String(mNum); }
      if (mNum < 1) { return; }
      S.pvpMagBlank = false; S.pvpMag = mNum; el.style.width = String(mNum).length + 'ch'; if (PVP) { PVP.refreshPvpNumbers(true); }
    }
  });
  document.addEventListener('focusin', function (e) {
    var el = e.target.closest && e.target.closest('[data-act]');
    if (!el) { return; }
    var act = el.getAttribute('data-act');
    if ((act === 'pvpmagnum' || act === 'pvpstatnum') && el.select) { el.select(); }
  });
  document.addEventListener('focusout', function (e) {
    var el = e.target.closest && e.target.closest('[data-act]');
    if (!el) { return; }
    var act = el.getAttribute('data-act');
    if (act === 'pvpstatnum') {
      var rawOut = String(el.value || '').trim();
      var parsed = rawOut === '' ? 0 : parseInt(rawOut, 10);
      if (!Number.isNaN(parsed)) { S.pvpStat = Math.max(0, Math.min(200, parsed)); }
      el.value = String(S.pvpStat);
      if (PVP) { PVP.refreshPvpNumbers(); }
    }
    if (act === 'pvpmagnum') {
      var mOut = String(el.value || '').trim();
      var maxOut = +el.max || 999;
      if (mOut !== '') {
        var mParsed = parseInt(mOut, 10);
        if (!Number.isNaN(mParsed)) { S.pvpMag = Math.max(1, Math.min(maxOut, mParsed)); }
      }
      S.pvpMagBlank = false;
      if (PVP) { PVP.refreshPvpNumbers(); }
    }
  });
  document.addEventListener('keydown', function (e) {
    var el = e.target.closest && e.target.closest('[data-act]');
    if (!el || e.key !== 'Enter') { return; }
    var act = el.getAttribute('data-act');
    if (act === 'pvpstatnum' || act === 'pvpmagnum') { el.blur(); }
  });
  document.addEventListener('wheel', function (e) {
    var el = e.target;
    if (!el.matches || !el.matches('.range[data-act="pvpacc"], .range[data-act="pvpmag"], .range[data-act="pvpstat"]') || document.activeElement !== el) { return; }
    e.preventDefault();
    var min = +el.min, max = +el.max, n = Math.max(min, Math.min(max, +el.value + (e.deltaY > 0 ? -1 : 1)));
    if (n === +el.value) { return; }
    el.value = n;
    var act = el.getAttribute('data-act');
    if (act === 'pvpacc') { S.pvpAcc = n; }
    else if (act === 'pvpmag') { S.pvpMag = n; S.pvpMagBlank = false; }
    else { S.pvpStat = n; }
    if (PVP) { PVP.refreshPvpNumbers(true); }
  }, { passive: false, capture: true });


  /* 悬停：词条出说明并在属性条上预览；属性行出分解；结果栏的行在详情区预览。

     **关浮层在 mouseover 里判，不靠 mouseout。**悬停词条要重画属性表，指针下那一行
     被换成新节点；指针再移出去时，浏览器不给已经移除的旧节点发 mouseout，浮层就一直
     显示着。mouseover 总是发给指针下现在那个节点，落到别的种类上（或没有 data-act 的
     地方）就关掉。同一枚词条只重画一次：已选中的那一枚预览为空，按 hoverPlug 判会在
     每次 mouseover 都重画。 */
  var focusEl = null;
  function previewAct(act, el, i, isFocus) {
    if (act === 'perk') {
      var col = +el.getAttribute('data-col'), plug = +el.getAttribute('data-plug'), key = col + ':' + plug;
      if (isFocus || hoverKey !== key) {
        var roll = rollOf(i);
        S.hoverPlug = roll.sel[col] === plug ? null : { col: col, plug: plug };
        renderHover();
        showTip(perkTip(i, col, plug), el);
        hoverAct = act;
        hoverKey = key;
        if (isFocus) { focusEl = el; }
      }
    } else if (act === 'cat') {
      var ck = +el.getAttribute('data-v'), cp = +el.getAttribute('data-plug'), ckey = 'cat:' + ck;
      if (isFocus || hoverKey !== ckey) {
        var croll = rollOf(i);
        S.hoverPlug = croll.cat === ck ? null : { cat: ck };
        renderHover();
        showTip(catTip(i, cp), el);
        hoverAct = act;
        hoverKey = ckey;
        if (isFocus) { focusEl = el; }
      }
    } else if (act === 'statrow' && !isFocus) {
      var s = +el.getAttribute('data-s');
      if (hoverKey !== 's' + s) {
        S.hoverRow = s;
        hoverAct = act;
        hoverKey = 's' + s;
        highlightLinkedPerks(body.querySelector('.wpn-detail'), i, s);
        clearTimeout(tipTimer);
        tipTimer = setTimeout(function () {
          if (hoverKey !== 's' + s || !el.isConnected) { return; }
          showTip(statTip(i, s), el, 'left', true);
        }, 70);
      }
    } else if (act === 'mwslot' && !S.pop) {
      showTip(mwTip(i), el);
      hoverAct = act;
      if (isFocus) { focusEl = el; }
    } else if (act === 'artmod') {
      showTip(amodTip(+el.getAttribute('data-v')), el);
      hoverAct = act;
      if (isFocus) { focusEl = el; }
    } else if (act === 'modpick') {
      var p = +el.getAttribute('data-v');
      if (p >= 0) { showTip(modTip(p), el); hoverAct = act; if (isFocus) { focusEl = el; } }
      else if (!isFocus) { leaveHover(); }
    }
  }
  document.addEventListener('mouseover', function (e) {
    var el = e.target.closest('[data-act]');
    var act = el ? el.getAttribute('data-act') : '';
    /* 指针下的节点已被重画替换时，等下一个 mouseover：指针一动，浏览器就发给新换上的那个节点。 */
    if (hoverAct && act !== hoverAct) {
      leaveHover();
      if (el && !el.isConnected) { return; }
    }
    if (!el || S.sel == null || S.scope !== 'wpn' || !P) { return; }
    previewAct(act, el, S.sel, false);
  });
  /* 指针移出窗口时没有下一个 mouseover，只能在这里关掉。 */
  document.addEventListener('mouseout', function (e) {
    if (!e.relatedTarget && hoverAct) { leaveHover(); }
  });
  document.addEventListener('focusin', function (e) {
    var el = e.target.closest && e.target.closest('[data-act]');
    if (!el || !el.matches || !el.matches(':focus-visible') || S.sel == null || S.scope !== 'wpn' || !P) { return; }
    previewAct(el.getAttribute('data-act'), el, S.sel, true);
  });
  document.addEventListener('focusout', function (e) {
    if (focusEl && e.target === focusEl) {
      focusEl = null;
      leaveHover();
    }
  });

  document.addEventListener('mousedown', function (e) {
    if (!e.target.closest('[data-act="grip"]')) { return; }
    e.preventDefault();
    var split = body.querySelector('.wpn-split'), x0 = e.clientX, w0 = S.rail;
    function move(ev) {
      S.rail = Math.max(RAIL_MIN, Math.min(RAIL_MAX, w0 + ev.clientX - x0));
      split.style.setProperty('--rail', S.rail + 'px');
      sideColLeftCache = null;
    }
    function up() {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      store('wpn.rail', S.rail);
    }
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });

  function syncFromUrl(fromBoot) {
    readUrl();
    if (S.sel != null) { S.pendingScrollY = 0; }
    editAt = null;
    if (fromBoot && !S.q && input.value) {
      committed = '';
      S.q = input.value.trim();
      writeUrl(false);
    } else {
      var sp = splitCommittable(S.q, keysOf(S.scope), true);
      committed = sp.commit;
      input.value = sp.rest;
      S.q = joinQuery(committed, input.value);
    }
    if (S.q) { loadPinyin(); }
    evaluate();
    if (S.sel != null && S.scope === 'wpn' && S.urlRoll) {
      need('pool', function () {
        if (S.scope === 'wpn' && S.sel != null && S.urlRoll && S.urlRoll.sel === S.sel) {
          S.rolls[WR[S.sel][W_H]] = decodeRoll(S.sel, S.urlRoll);
          S.urlRoll = null;
          renderDetail();
        }
      });
    }
    render();
  }
  window.addEventListener('resize', positionPopovers);
  window.addEventListener('popstate', function (e) {
    clearTimeout(typing);
    clearTimeout(blurTimer);
    typing = 0;
    blurTimer = 0;
    closeAc();
    closeAllPopovers({ skipDetail: true });
    var wasSel = (S.sel != null);
    var stateY = (e && e.state && typeof e.state.scrollY === 'number') ? e.state.scrollY : (S.savedScrollY || 0);
    S.pendingScrollY = wasSel ? stateY : 0;
    syncFromUrl(false);
  });

  syncFromUrl(true);

}());
