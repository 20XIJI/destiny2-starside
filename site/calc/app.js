(function () {
  'use strict';

  var appEl = document.getElementById('calc-app');
  var sourcesEl = document.getElementById('calc-sources');
  var modeBtns = Array.prototype.slice.call(document.querySelectorAll('.calc-mode .toggle[data-mode]'));
  if (!appEl || !sourcesEl) return;

  var E = window.starsideCalcEngine;
  var BOOT = window.starsideBoot;
  var ASSETS_BASE = (function () {
    var l = document.querySelector('link[href$="assets/site.css"]');
    return l ? new URL('./', l.href).href : new URL('../assets/', location.href).href;
  })();

  var DR_VER = appEl.getAttribute('data-dr-ver') || '';
  var WD_VER = appEl.getAttribute('data-wd-ver') || '';
  var SHARDS = (function () {
    try { return JSON.parse(appEl.getAttribute('data-shards') || '{}') || {}; } catch { return {}; }
  })();

  var CLASS_OPTS = [
    { id: 'all', name: '全职业' },
    { id: 'hunter', name: '猎人' },
    { id: 'titan', name: '泰坦' },
    { id: 'warlock', name: '术士' }
  ];

  var ELEMENT_NAMES = {
    arc: '电弧',
    solar: '烈日',
    void: '虚空',
    stasis: '冰影',
    strand: '缚丝',
    prismatic: '棱镜',
    kinetic: '动能'
  };

  var ELEMENT_VARS = {
    arc: 'var(--c-arc)',
    solar: 'var(--c-solar)',
    void: 'var(--c-void)',
    stasis: 'var(--c-stasis)',
    strand: 'var(--c-strand)',
    prismatic: 'var(--c-prism)',
    kinetic: 'var(--c-kinetic)'
  };

  var TARGET_PIPS = {
    '红血': 'var(--c-bar-red)',
    '橙血': 'var(--c-bar-orange)',
    '勇士': 'var(--c-bar-yellow)',
    '初级首领': 'var(--c-bar-yellow)',
    '首领': 'var(--c-bar-yellow)',
    '护盾': 'var(--c-charge)',
    '战斗人员护盾': 'var(--c-charge)'
  };

  var EHP_TIPS = {
    health: '生命 EHP = 70 / ((1 - 0.341) × 综合承伤倍率)，含 DDC 实测 34.1% 生命固有抗性。',
    shields: '护盾 EHP = (130 + 生命值属性护盾加成) / 综合承伤倍率（生命 101–200 按 11 档曲线增至 150）。',
    overshield: '覆盖护盾 EHP = Σ(覆盖护盾值 / (独立抗性系数 × 综合承伤倍率))；职业属性 101–200 提供 0.4/点（25% 抗性）。',
    total: '总有效生命 = 生命 EHP + 护盾 EHP + 覆盖护盾 EHP；综合承伤倍率为 0 时为 ∞。'
  };

  var WD_BROWSE_CATS = [
    { id: 'general', name: '基础与通用' },
    { id: 'subclass', name: '分支与技能' },
    { id: 'weapons-perk', name: '武器特性' },
    { id: 'exotic-weapons', name: '异域武器' },
    { id: 'exotic-armor', name: '异域护甲' },
    { id: 'sets', name: '护甲套装' },
    { id: 'artifact', name: '神器模组' },
    { id: 'raid-mods', name: '突袭与目的地' },
    { id: 'activity', name: '世界与活动' }
  ];

  var WD_SUB_TO_CAT = {
    '通用效果': 'general',
    '技能与分支职业': 'subclass',
    '武器 Perk': 'weapons-perk',
    '起源特性': 'weapons-perk',
    '异域武器': 'exotic-weapons',
    '异域护甲': 'exotic-armor',
    '护甲套装': 'sets',
    '神器模组': 'artifact',
    '突袭与目的地模组': 'raid-mods',
    '活动修改器': 'activity',
    '活动赐福': 'activity'
  };

  var WD_BUCKETS = [
    { id: 'debuffs', name: '减益', tag: '减益' },
    { id: 'empowering', name: '增益', tag: '增益' },
    { id: 'surges', name: '武器激涌', tag: '激涌' },
    { id: 'indep', name: '独立乘区', tag: '' },
    { id: 'activity', name: '活动修正', tag: '活动' }
  ];

  var ICO_INFO = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7.2v3.6M8 4.9h.01" stroke-linecap="round"/></svg>';
  var ICO_SEARCH = '<svg class="calc-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="M10.5 10.5L14 14" stroke-linecap="round"/></svg>';
  var ICO_CLOSE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke-linecap="round"/></svg>';
  var ICO_CHEV = '<svg class="calc-group-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4.5 6.2L8 9.8l3.5-3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  var GLYPH_SVG = {
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/></svg>',
    vitals: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>',
    resist: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="12 3 20 8 20 16 12 21 4 16 4 8"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
    skull: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="10" r="6"/><path d="M9 16v3h6v-3"/></svg>',
    duskfield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/></svg>',
    emote: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M9 14c1 1.5 5 1.5 6 0"/></svg>',
    glass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="12 3 21 12 12 21 3 12"/></svg>'
  };

  var curMode = 'wd';
  var payloads = { wd: null, dr: null };
  var states = { wd: null, dr: null };
  var pendingShare = null;
  var modeRequests = { wd: 0, dr: 0 };
  var ui = {
    query: { wd: '', dr: '' },
    cls: 'all',
    cat: { wd: 'all', dr: 'all' },
    bucket: null,
    subFacet: { wd: {}, dr: {} },
    collapsed: { wd: {}, dr: {} },
    liveStatId: null,
    hoverId: null,
    importInfo: null,
    error: null,
    loading: false,
    copiedTimer: 0
  };

  var errBannerEl = null;
  var impBannerEl = null;
  var sideEl = null;
  var toolbarEl = null;
  var searchInputEl = null;
  var searchClearEl = null;
  var clsBarEl = null;
  var catBarEl = null;
  var bucketBarEl = null;
  var groupsEl = null;
  var dialogEl = null;
  var toolbarStickTop = 0;
  var toolbarStuck = false;
  var searchComposing = false;
  var searchRaf = 0;
  var modeMeta = { wd: null, dr: null };
  var matchCache = null;
  var renderedGroupsCache = null;

  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtPct(v, signed) {
    if (!Number.isFinite(v)) return '∞';
    var n = Math.round(v * 1000) / 10;
    var s = (Math.abs(n) % 1 === 0) ? n.toFixed(0) : n.toFixed(1);
    if (signed && n > 0) return '+' + s + '%';
    return s + '%';
  }

  function fmtMult(v) {
    if (!Number.isFinite(v)) return '∞';
    return '×' + v.toFixed(2);
  }

  function fmtNum(v) {
    if (!Number.isFinite(v)) return '∞';
    return v >= 1000 ? Math.round(v).toString() : v.toFixed(1);
  }

  function sKey(src) { return E && typeof E.stateKey === 'function' ? E.stateKey(src) : src.id; }
  function mKey(src) { return E && typeof E.modeKey === 'function' ? E.modeKey(src) : (src.id + '__mode'); }
  function curData() { return payloads[curMode]; }
  function curState() { return states[curMode]; }

  function browseCategories(data) {
    if (!data) return [];
    return curMode === 'wd' ? WD_BROWSE_CATS : (data.categories || []);
  }

  function browseCatOf(src) {
    if (!src) return 'general';
    return curMode === 'wd' ? (WD_SUB_TO_CAT[src.sub] || 'general') : src.cat;
  }

  function wdBucketOf(src) {
    if (!src) return 'indep';
    if (src.cat === 'debuffs') return 'debuffs';
    if (src.cat === 'empowering') return 'empowering';
    if (src.cat === 'surges') return 'surges';
    if (src.cat === 'activity') return 'activity';
    return 'indep';
  }

  function wdBucketInfo(id) {
    for (var i = 0; i < WD_BUCKETS.length; i++) {
      if (WD_BUCKETS[i].id === id) return WD_BUCKETS[i];
    }
    return WD_BUCKETS[3];
  }

  function defaultStackOf(data, st, src, ignoreRoom) {
    if (!src || !src.stacks) return 1;
    var stk = src.stacks;
    var defVal;
    if (stk.zeroActive && typeof stk.initial === 'number' && stk.initial >= 0) {
      defVal = stk.initial;
    } else if (typeof stk.initial === 'number' && stk.initial > 0) {
      defVal = stk.initial;
    } else if (curMode === 'dr' && src.chestMod) {
      defVal = 1;
    } else if (stk.options && stk.options.length) {
      defVal = Number(stk.options[stk.options.length - 1]);
    } else if (stk.input && typeof stk.input.max === 'number' && Number.isFinite(stk.input.max) && stk.input.max > 0) {
      defVal = stk.input.max;
    } else {
      defVal = 1;
    }
    if (!ignoreRoom && curMode === 'dr' && src.chestMod && typeof E.modRoom === 'function') {
      var room = E.modRoom(data, st, src.id);
      if (room <= 0) return 0;
      defVal = Math.min(defVal, room);
    }
    return defVal;
  }

  function withDefaultStack(data, st, src, ignoreRoom) {
    var next = Object.assign({}, st);
    next[sKey(src)] = defaultStackOf(data, st, src, ignoreRoom);
    return next;
  }

  function selectedTarget(data, st) {
    var targets = (data && data.targets) || [];
    var targetId = (st && st.__target) || (targets[0] ? targets[0].id : '');
    for (var i = 0; i < targets.length; i++) {
      if (targets[i].id === targetId) return targets[i];
    }
    return targets[0] || { id: targetId, name: '首领', short: '首领' };
  }

  function toneOf(src) {
    if (!src) return 'neutral';
    return src.element || src.tone || 'neutral';
  }

  function targetPipOf(target) {
    if (!target) return 'var(--bone-dim)';
    return TARGET_PIPS[target.short] || TARGET_PIPS[target.name] || 'var(--bone-dim)';
  }

  function iconHtml(src, clsName, eager) {
    if (src.icon) {
      var attrs = eager ? ' decoding="async"' : ' loading="lazy" decoding="async"';
      return '<img class="' + clsName + '" src="../' + esc(src.icon) + '" alt=""' + attrs + ' width="32" height="32">';
    }
    var svg = GLYPH_SVG[src.glyph] || GLYPH_SVG.shield;
    return '<span class="' + clsName + '" aria-hidden="true">' + svg + '</span>';
  }

  function requestPinyin() {
    if (window.starsidePy || !BOOT || typeof BOOT.ensurePinyin !== 'function') return;
    BOOT.ensurePinyin(function () {
      if (ui.query[curMode]) {
        renderCatBar();
        renderGroups();
      }
    }, { base: ASSETS_BASE });
  }

  function stripHtml(html) {
    if (!html) return '';
    return String(html)
      .replace(/<\/?(?:p|div|li|br)\b[^>]*>/gi, ' ')
      .replace(/<[^>]*>/g, '')
      .replace(/&(?:gt|lt|amp|quot|#39|nbsp);/g, function (m) {
        return { '&gt;': '>', '&lt;': '<', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }[m] || ' ';
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchesQuery(it, tokens, py) {
    if (!tokens.length) return true;
    var src = it.src;
    for (var j = 0; j < tokens.length; j++) {
      var tk = tokens[j];
      if (it.hay.indexOf(tk) >= 0) continue;
      if (!py || !/[a-z]/.test(tk) || !(
        py.match(src.name || '', tk) ||
        (src.artifact && py.match(src.artifact, tk)) ||
        (it.catName && py.match(it.catName, tk)) ||
        (it.bucketName && py.match(it.bucketName, tk))
      )) return false;
    }
    return true;
  }

  function getModeMeta(mode, data) {
    if (!data) return null;
    var cached = modeMeta[mode];
    if (cached && cached.data === data) return cached;
    var cats = mode === 'wd' ? WD_BROWSE_CATS : (data.categories || []);
    var catNameMap = Object.create(null);
    for (var ci = 0; ci < cats.length; ci++) catNameMap[cats[ci].id] = cats[ci].name;
    var byId = Object.create(null);
    var items = [];
    var seenSub = Object.create(null);
    var catMultiSub = Object.create(null);
    for (var i = 0; i < data.sources.length; i++) {
      var src = data.sources[i];
      byId[src.id] = src;
      var bc = mode === 'wd' ? (WD_SUB_TO_CAT[src.sub] || 'general') : src.cat;
      var catName = catNameMap[bc] || '';
      var bucket = mode === 'wd' ? wdBucketOf(src) : '';
      var bucketName = mode === 'wd' ? wdBucketInfo(bucket).name : '';
      var infoText = stripHtml(src.info);
      var hay = [src.name || '', src.en || '', src.artifact || '', src.sub || '', catName, bucketName, infoText].join(' ').toLowerCase();
      items.push({ src: src, bc: bc, catName: catName, bucket: bucket, bucketName: bucketName, hay: hay });
      if (mode === 'wd' && src.sub) {
        if (!seenSub[bc]) seenSub[bc] = src.sub;
        else if (seenSub[bc] !== src.sub) catMultiSub[bc] = true;
      }
    }
    return (modeMeta[mode] = { data: data, byId: byId, items: items, catMultiSub: catMultiSub });
  }

  function getMatchedSources() {
    var data = curData();
    if (!data) return null;
    var q = ui.query[curMode] || '';
    var activeBucket = curMode === 'wd' ? ui.bucket : null;
    var hasPy = Boolean(window.starsidePy);
    var key = [curMode, q, ui.cls, activeBucket || '', hasPy ? 1 : 0].join('\x1f');
    if (matchCache && matchCache.data === data && matchCache.key === key) return matchCache;

    var meta = getModeMeta(curMode, data);
    var ql = q.toLowerCase();
    var tokens = ql ? ql.split(/\s+/).filter(Boolean) : [];
    var py = (tokens.length && hasPy && /[a-z]/.test(ql)) ? window.starsidePy : null;
    var matched = [];
    var counts = Object.create(null);
    for (var i = 0; i < meta.items.length; i++) {
      var it = meta.items[i];
      var src = it.src;
      if (!matchesClass(src) || (activeBucket && it.bucket !== activeBucket)) continue;
      if (!matchesQuery(it, tokens, py)) continue;
      matched.push(it);
      counts[it.bc] = (counts[it.bc] || 0) + 1;
    }
    return (matchCache = { data: data, key: key, items: matched, counts: counts, total: matched.length });
  }

  function cancelSearchSchedule() {
    if (searchRaf) { cancelAnimationFrame(searchRaf); searchRaf = 0; }
  }

  function measureToolbarStickTop() {
    if (toolbarEl) toolbarStickTop = parseFloat(getComputedStyle(toolbarEl).top) || 0;
  }

  function syncToolbarStuck() {
    if (!toolbarEl) return;
    var next = window.scrollY > 8 && toolbarEl.getBoundingClientRect().top <= toolbarStickTop + 1;
    if (next !== toolbarStuck) toolbarEl.classList.toggle('is-stuck', (toolbarStuck = next));
  }

  function matchesClass(src) {
    if (ui.cls === 'all') return true;
    if (!src.classes || !src.classes.length) return true;
    return src.classes.indexOf(ui.cls) >= 0;
  }

  function buildShellDom() {
    errBannerEl = document.createElement('div');
    errBannerEl.id = 'calc-error';
    errBannerEl.className = 'banner is-error';
    errBannerEl.setAttribute('role', 'alert');
    errBannerEl.hidden = true;

    impBannerEl = document.createElement('div');
    impBannerEl.id = 'calc-import';
    impBannerEl.className = 'banner is-import';
    impBannerEl.hidden = true;

    var grid = document.createElement('div');
    grid.className = 'calc-grid';

    sideEl = document.createElement('aside');
    sideEl.id = 'calc-side';
    sideEl.className = 'calc-side';
    sideEl.setAttribute('aria-label', '计算结果与控制');

    sourcesEl.className = 'calc-sources';
    sourcesEl.innerHTML = '';

    toolbarEl = document.createElement('div');
    toolbarEl.className = 'calc-toolbar';
    toolbarEl.innerHTML =
      '<div class="calc-toolbar-top">' +
        '<div class="calc-search-wrap">' +
          ICO_SEARCH +
          '<input id="calc-search" class="calc-search" type="search" placeholder="搜索中文、拼音、英文名或效果…" autocomplete="off" aria-label="搜索增伤或减伤来源">' +
          '<kbd class="kbd calc-search-kbd" aria-hidden="true">Enter</kbd>' +
          '<button type="button" class="calc-ico-btn calc-search-clear" aria-label="清空搜索" hidden>' + ICO_CLOSE + '</button>' +
        '</div>' +
        '<div class="calc-cls-bar" role="group" aria-label="职业筛选"></div>' +
      '</div>' +
      '<div class="calc-cat-bar facet-bar" role="toolbar" aria-label="来源分类筛选"></div>' +
      '<div class="calc-bucket-bar" hidden></div>';

    searchInputEl = toolbarEl.querySelector('#calc-search');
    searchClearEl = toolbarEl.querySelector('.calc-search-clear');
    clsBarEl = toolbarEl.querySelector('.calc-cls-bar');
    catBarEl = toolbarEl.querySelector('.calc-cat-bar');
    bucketBarEl = toolbarEl.querySelector('.calc-bucket-bar');

    groupsEl = document.createElement('div');
    groupsEl.className = 'calc-groups';

    sourcesEl.appendChild(toolbarEl);
    sourcesEl.appendChild(groupsEl);
    grid.appendChild(sideEl);
    grid.appendChild(sourcesEl);

    appEl.innerHTML = '';
    appEl.appendChild(errBannerEl);
    appEl.appendChild(impBannerEl);
    appEl.appendChild(grid);

    dialogEl = document.createElement('dialog');
    dialogEl.id = 'calc-dialog';
    dialogEl.className = 'ss-dlg calc-dialog';
    dialogEl.setAttribute('closedby', 'any');
    document.body.appendChild(dialogEl);

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      void import('../assets/dialog.js')
        .then(function (m) { m.bindDialogDismiss(dialogEl); })
        .catch(function (err) { console.error(err); });
    }

    function applySearchQuery() {
      cancelSearchSchedule();
      var nextQ = searchInputEl.value.trim();
      searchClearEl.hidden = !nextQ;
      if (nextQ) requestPinyin();
      if (ui.query[curMode] === nextQ) return;
      ui.query[curMode] = nextQ;
      renderCatBar();
      renderGroups();
    }

    function scheduleSearchQuery() {
      var hasQ = Boolean(searchInputEl.value.trim());
      searchClearEl.hidden = !hasQ;
      if (hasQ) requestPinyin();
      if (!searchRaf) searchRaf = requestAnimationFrame(function () { searchRaf = 0; applySearchQuery(); });
    }

    searchInputEl.addEventListener('pointerdown', requestPinyin);
    searchInputEl.addEventListener('focus', requestPinyin);
    searchInputEl.addEventListener('compositionstart', function () { searchComposing = true; });
    searchInputEl.addEventListener('compositionend', function () { searchComposing = false; applySearchQuery(); });
    searchInputEl.addEventListener('blur', function () { searchComposing = false; });
    searchInputEl.addEventListener('input', function (ev) { if (!searchComposing && !(ev && ev.isComposing)) scheduleSearchQuery(); });
    searchInputEl.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && searchInputEl.value) {
        ev.stopPropagation();
        searchInputEl.value = '';
        applySearchQuery();
      }
    });
    searchClearEl.addEventListener('click', function () {
      searchInputEl.value = '';
      applySearchQuery();
      searchInputEl.focus();
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.defaultPrevented || ev.key !== 'Enter' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return;
      if (document.querySelector('dialog[open]')) return;
      var a = ev.target;
      if (a && a !== document.body && a !== document.documentElement) {
        var tag = a.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' ||
            tag === 'A' || tag === 'SUMMARY' || tag === 'DETAILS' || a.isContentEditable) return;
        if (a.closest && a.closest('a,button,summary,input,textarea,select,[role="button"],[role="link"],[role="tab"],[tabindex]')) return;
      }
      ev.preventDefault();
      searchInputEl.focus();
      if (searchInputEl.select) searchInputEl.select();
    });
  }

  function renderClassBar() {
    if (!clsBarEl) return;
    clsBarEl.innerHTML = CLASS_OPTS.map(function (c) {
      return '<button type="button" class="calc-seg-btn" data-cls="' + c.id + '" aria-pressed="' + (ui.cls === c.id ? 'true' : 'false') + '">' + c.name + '</button>';
    }).join('');
  }

  function renderBanners() {
    if (ui.error) {
      var btns = '';
      if (ui.error.retry) btns += '<button type="button" class="op is-primary" data-err-act="retry">重试</button>';
      if (ui.error.reset && !ui.loading) btns += '<button type="button" class="op" data-err-act="reset">重置为默认状态</button>';
      if (ui.error.dismiss) btns += '<button type="button" class="op is-quiet" data-err-act="dismiss">关闭</button>';
      errBannerEl.innerHTML =
        '<div class="calc-bn-main">' +
          '<span class="calc-bn-title">' + esc(ui.error.title) + '</span>' +
          '<span class="calc-bn-meta">' + esc(ui.error.detail || '') + '</span>' +
        '</div>' +
        '<div class="calc-bn-acts">' + btns + '</div>';
      errBannerEl.hidden = false;
    } else {
      errBannerEl.hidden = true;
      errBannerEl.innerHTML = '';
    }

    if (ui.importInfo) {
      var info = ui.importInfo;
      var meta = [];
      if (info.cls) meta.push('<span class="calc-meta-tag">' + esc(info.cls) + (info.branch ? ' · ' + esc(info.branch) : '') + '</span>');
      if (info.artifact) meta.push('<span class="calc-meta-tag is-art">神器：' + esc(info.artifact) + '</span>');
      meta.push('<span class="calc-meta-tag is-ok">增伤 ' + info.wdCount + ' 项 · 减伤 ' + info.drCount + ' 项</span>');
      var backHref = '../builds/view/index.html?id=' + encodeURIComponent(info.from);
      var gunsHtml = '';
      if (info.guns && info.guns.length) {
        var curGun = typeof info.activeGun === 'number' ? info.activeGun : -1;
        gunsHtml = '<div class="calc-bn-guns">' +
          '<span class="calc-bn-guns-k">单枪加成</span>' +
          '<button type="button" class="calc-seg-btn" data-imp-gun="-1" aria-pressed="' + (curGun === -1 ? 'true' : 'false') + '">仅角色</button>' +
          info.guns.map(function (g, idx) {
            return '<button type="button" class="calc-seg-btn" data-imp-gun="' + idx + '" aria-pressed="' + (curGun === idx ? 'true' : 'false') + '">' + esc(g.name) + '</button>';
          }).join('') +
        '</div>';
      }
      impBannerEl.innerHTML =
        '<div class="calc-bn-main">' +
          '<span class="calc-bn-title">已导入配装：' + esc(info.title || info.slug) + '</span>' +
          '<span class="calc-bn-meta">' + meta.join('') + '</span>' +
          gunsHtml +
        '</div>' +
        '<div class="calc-bn-acts">' +
          '<a class="op is-quiet is-sm" href="' + esc(backHref) + '">返回配装</a>' +
          '<button type="button" class="op is-quiet is-sm" data-imp-act="reset">清空</button>' +
          '<button type="button" class="calc-ico-btn" data-imp-act="dismiss" aria-label="关闭导入条">' + ICO_CLOSE + '</button>' +
        '</div>';
      impBannerEl.hidden = false;
    } else {
      impBannerEl.hidden = true;
      impBannerEl.innerHTML = '';
    }
  }

  function syncUrl() {
    var data = curData();
    var st = curState();
    if (!data || !st || !E) return;
    var p = new URLSearchParams();
    p.set('m', curMode);
    var encoded = E.encodeShare(data, st);
    if (encoded) p.set('s', encoded);
    var qs = p.toString();
    var next = location.pathname + (qs ? '?' + qs : '') + location.hash;
    try { history.replaceState(null, '', next); } catch { return; }
  }

  function loadModePayload(mode, request) {
    if (payloads[mode]) return Promise.resolve(payloads[mode]);
    var url = mode === 'dr' ? 'dr.json.gz' : 'wd.json.gz';
    var ver = mode === 'dr' ? DR_VER : WD_VER;
    return BOOT.load(url, ver).then(function (data) {
      // 切走仍要初始化分享状态；只有同模式的新请求能取代它。
      if (request && request !== modeRequests[mode]) return;
      if (payloads[mode]) return payloads[mode];
      getModeMeta(mode, data);
      payloads[mode] = data;
      if (pendingShare && pendingShare.mode === mode) {
        var decoded = E.decodeShare(data, pendingShare.token);
        if (decoded.ok) states[mode] = decoded.state;
        else pendingShare.error = { title: '分享链接无效', detail: '参数 ?s= 格式损坏或版本不兼容，已回退默认状态。', reset: true };
      }
      if (!states[mode]) states[mode] = E.defaults(data);
      return data;
    });
  }

  function countActiveFor(mode) {
    var d = payloads[mode];
    var s = states[mode];
    if (!d || !s || !E) return 0;
    var n = 0;
    for (var i = 0; i < d.sources.length; i++) {
      if (E.isActive(d.sources[i], s)) n++;
    }
    return n;
  }

  function updateModeButtons() {
    syncToolbarStuck();

    modeBtns.forEach(function (btn) {
      var m = btn.getAttribute('data-mode');
      btn.setAttribute('aria-pressed', m === curMode ? 'true' : 'false');
      var cntEl = btn.querySelector('.calc-mode-cnt');
      if (cntEl) {
        var n = countActiveFor(m);
        cntEl.textContent = String(n);
        cntEl.hidden = n <= 0;
      }
    });
  }

  var lastComputed = null;
  var sideCache = null;
  var catBarCache = null;
  var hoverRaf = 0;
  var pendingHoverId = null;

  function getRowMap(res) {
    if (res && res._rowMap) return res._rowMap;
    var map = Object.create(null);
    if (res && Array.isArray(res.rows)) {
      for (var i = 0; i < res.rows.length; i++) {
        var r = res.rows[i];
        if (r && r.id) map[r.id] = r;
      }
    }
    if (res) res._rowMap = map;
    return map;
  }

  function computeCurrent() {
    var data = curData();
    var st = curState();
    if (!data || !st || !E) return null;
    if (lastComputed && lastComputed.mode === curMode && lastComputed.data === data && lastComputed.st === st) {
      return lastComputed.res;
    }
    var res = curMode === 'dr' ? E.computeDR(data, st) : E.computeWD(data, st);
    lastComputed = { mode: curMode, data: data, st: st, res: res };
    return res;
  }

  function findSource(data, id) {
    if (!data) return null;
    if (modeMeta.wd && modeMeta.wd.data === data) return modeMeta.wd.byId[id] || null;
    if (modeMeta.dr && modeMeta.dr.data === data) return modeMeta.dr.byId[id] || null;
    for (var i = 0; i < data.sources.length; i++) {
      if (data.sources[i].id === id) return data.sources[i];
    }
    return null;
  }

  function renderPips(used, cap) {
    var out = '';
    for (var i = 0; i < cap; i++) out += '<i' + (i < used ? ' class="on"' : '') + '></i>';
    return '<span class="rhombi calc-pips" aria-hidden="true">' + out + '</span>';
  }

  var SURGE_VALS = E.SURGE_TABLE;
  var GRANTS = [
    {
      mode: 'wd', baseId: 'weaken', prop: 'weakenGrant', label: '虚弱',
      tier: function (s) { return Number(s.weakenGrant) || 0; },
      manual: function (st) { return Number(st.weaken || 0); },
      val: function (t) { return t / 100; }
    },
    {
      mode: 'wd', baseId: 'radiant', prop: 'radiant', label: '焕光',
      tier: function (s) { return s.radiant ? 1 : 0; },
      manual: function (st) { return st.radiant ? 1 : 0; },
      val: function () { return 0.20; }
    },
    {
      mode: 'wd', baseId: 'blessing-of-the-sky', prop: 'blessing', label: '赐福',
      tier: function (s) { return s.blessing ? 1 : 0; },
      manual: function (st) { return st['blessing-of-the-sky'] ? 1 : 0; },
      val: function () { return 0.35; }
    },
    {
      mode: 'wd', baseId: 'weapon-surge', prop: 'surgeGrant', label: '激涌',
      tier: function (s, st) {
        if (typeof s.surgeGrant === 'number') return s.surgeGrant;
        if (s.surgeGrant === 'stacks') return Math.round(Number(st[sKey(s)] || 0));
        if (s.surgeGrant && Array.isArray(s.surgeGrant.byMode)) {
          var mi = Number(st[mKey(s)]);
          if (isNaN(mi)) mi = (s.mode && s.mode.initial) || 0;
          return s.surgeGrant.byMode[mi] || 0;
        }
        return 0;
      },
      manual: function (st) { return Number(st['weapon-surge'] || 0); },
      val: function (t) { return SURGE_VALS[Math.max(0, Math.min(3, t - 1))] || 0.10; }
    },
    {
      mode: 'dr', baseId: 'resist', prop: 'resistGrant', label: '抗性',
      tier: function (s, st) {
        return s.resistGrant === 'stacks' ? Math.round(Number(st[sKey(s)] || 0)) : (Number(s.resistGrant) || 0);
      },
      manual: function (st) { return Number(st.resist || 0); },
      val: function () { return 0; }
    }
  ];

  function grantSpecFor(src) {
    if (!src) return null;
    for (var i = 0; i < GRANTS.length; i++) {
      var g = GRANTS[i];
      if (g.mode === curMode && (src.id === g.baseId || (!src.group && src[g.prop]))) return g;
    }
    return null;
  }

  function activeGrantProviders(data, st, spec) {
    if (!data || !st || !spec) return [];
    var out = [];
    var isDR = curMode === 'dr';
    var inSuper = isDR && E.superActive(data, st);
    var byId = isDR ? E.sourceMap(data) : null;
    for (var i = 0; i < data.sources.length; i++) {
      var s = data.sources[i];
      if (s.id === spec.baseId || !s[spec.prop] || !E.isActive(s, st)) continue;
      if (E.artifactLocked(data, st, s)) continue;
      if (isDR) {
        if (inSuper && s.disabledInSuper) continue;
        if (E.isBlocked(s, st, byId)) continue;
        if (E.isMissingRequired(s, st, byId)) continue;
      }
      out.push({ src: s, tier: spec.tier(s, st) });
    }
    return out;
  }

  function findGrantSources(data, st, targetId) {
    for (var i = 0; i < GRANTS.length; i++) {
      if (GRANTS[i].mode === curMode && GRANTS[i].baseId === targetId) {
        return activeGrantProviders(data, st, GRANTS[i]).map(function (p) { return p.src.name; });
      }
    }
    return [];
  }

  function computeWDBuckets(res, targetId) {
    var mult = { debuffs: 1, empowering: 1, surges: 1, indep: 1, activity: 1 };
    var meleeSum = 0;
    var rows = (res && res.rows) || [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || !r.effectiveVal) continue;
      var v = r.effectiveVal;
      if (r.cat === 'debuffs') mult.debuffs *= (1 + v);
      else if (r.cat === 'empowering') mult.empowering *= (1 + v);
      else if (r.cat === 'surges') mult.surges *= (1 + v);
      else if (r.cat === 'activity') mult.activity *= (1 + v);
      else if (r.group === 'melee') meleeSum += v;
      else mult.indep *= (1 + v);
    }
    if (meleeSum !== 0) mult.indep *= (1 + meleeSum);
    if (targetId === 'shield' && res && res.shieldType && res.shieldType.bonus) {
      mult.indep *= (1 + res.shieldType.bonus);
    }
    return mult;
  }

  function renderFormulaStrip(res, targetId) {
    var mult = computeWDBuckets(res, targetId);
    var showAct = mult.activity !== 1 || ui.bucket === 'activity';
    var slots = showAct ? WD_BUCKETS : WD_BUCKETS.slice(0, 4);
    return '<div class="calc-formula' + (showAct ? ' has-5' : '') + '" role="group" aria-label="增伤乘区拆解与筛选">' +
      slots.map(function (b) {
        var m = mult[b.id] || 1;
        var filled = Math.abs(m - 1) > 0.0005;
        var selected = ui.bucket === b.id;
        return '<button type="button" class="calc-fslot' + (filled ? ' is-filled' : '') + '" data-bucket="' + b.id + '" aria-pressed="' + (selected ? 'true' : 'false') + '" title="点击筛选' + esc(b.name) + '">' +
          '<span class="calc-fslot-k">' + esc(b.name) + '</span>' +
          '<span class="calc-fslot-v">' + esc(fmtMult(m)) + '</span>' +
        '</button>';
      }).join('') +
    '</div>';
  }

  function grantSupersededInfo(data, st, src, rowMap, res) {
    if (!src || !res || !Array.isArray(res.rows)) return null;
    var spec = grantSpecFor(src);
    if (!spec) return null;

    var providers = activeGrantProviders(data, st, spec);
    var manualT = spec.manual(st);
    var maxProvT = 0;
    var winProv = '';
    for (var i = 0; i < providers.length; i++) {
      if (providers[i].tier > maxProvT) {
        maxProvT = providers[i].tier;
        winProv = providers[i].src.name;
      }
    }

    if (src.id === spec.baseId) {
      return (manualT > 0 && maxProvT > manualT) ? { superseded: true, winner: winProv } : null;
    }

    var baseRow = rowMap && rowMap[spec.baseId];
    if (curMode === 'wd') {
      if (spec.baseId === 'weaken') {
        for (var j = 0; j < res.rows.length; j++) {
          var r = res.rows[j];
          if (r.group === 'global' && !r.superseded && r.effectiveVal > 0 && r.id !== 'weaken') {
            return { superseded: true, winner: r.name };
          }
        }
      } else if (baseRow && baseRow.superseded) {
        return { superseded: true, winner: findWinnerName(res, baseRow) };
      }
    }

    var myT = spec.tier(src, st);
    if (maxProvT > myT) return { superseded: true, winner: winProv };
    if (manualT >= myT && myT > 0) return { superseded: true, winner: (baseRow && baseRow.name) || spec.label };
    return null;
  }

  function buildLedgerModel(data, res) {
    var rows = (res && res.rows) || [];
    var st = curState();
    var rowMap = getRowMap(res);
    var claimedGrant = Object.create(null);
    var items = [];
    var effCount = 0;
    var mutedCount = 0;

    rows.forEach(function (r) {
      if (r.autoGranted && !r.active && findGrantSources(data, st, r.id).length) return;
      var src = findSource(data, r.id);
      var spec = grantSpecFor(src);
      var gSup = src ? grantSupersededInfo(data, st, src, rowMap, res) : null;
      var isSup = Boolean(r.superseded || (gSup && gSup.superseded));
      var dupTag = '';
      var valStr = '';
      var bucketId = curMode === 'dr' ? 'dr' : (src ? wdBucketOf(src) : 'independent');
      var immuneMuted = false;
      var zeroMuted = false;

      if (curMode === 'dr') {
        if (r.blocked) valStr = '冲突';
        else if (r.disabledInSuper) valStr = '超能失效';
        else if (r.missing) { valStr = '缺前置'; dupTag = '缺前置'; }
        else if (r.superseded) valStr = '被覆盖';
        else if (r.id === 'class-stat-overshield') {
          valStr = r.overshieldHP > 0 ? ('+' + fmtNum(r.overshieldHP) + ' 盾') : '0 覆盖护盾';
        } else if (r.dr > 0) valStr = fmtPct(r.dr, false);
        else if (r.overshieldHP > 0) valStr = '+' + fmtNum(r.overshieldHP) + ' 盾';
        else if (spec && r.resistGrant > 0) {
          var rk = spec.baseId + ':' + r.resistGrant;
          if (!isSup && claimedGrant[rk]) { isSup = true; dupTag = '同源不叠加'; }
          else if (!isSup) claimedGrant[rk] = r.name;
          valStr = '抗性 x' + r.resistGrant;
        } else if (r.id === 'health-stat') {
          valStr = '护盾 ' + fmtNum(typeof E.shieldHP === 'function' ? E.shieldHP(st[r.id] || 0) : 130);
        } else valStr = '生效';
      } else {
        if (spec && src.id === spec.baseId && isSup && spec.manual(st) > 0) {
          valStr = fmtPct(spec.val(spec.manual(st)), true);
        } else if (spec && src.id !== spec.baseId && !r.val) {
          var tier = spec.tier(src, st);
          var gKey = spec.baseId + ':' + tier;
          var gVal = spec.val(tier);
          var baseRow = rowMap && rowMap[spec.baseId];
          if (!isSup && baseRow && typeof baseRow.val === 'number') {
            if (baseRow.val === 0) { immuneMuted = true; dupTag = '目标免疫'; gVal = 0; }
            else gVal = baseRow.val;
          }
          if (!isSup && !immuneMuted && claimedGrant[gKey]) { isSup = true; dupTag = '同源不叠加'; }
          else if (!isSup && !immuneMuted) claimedGrant[gKey] = r.name;
          valStr = fmtPct(gVal, true);
          if (!dupTag && !isSup) dupTag = spec.baseId === 'weapon-surge' ? (tier + ' 层激涌') : spec.label;
        }
        if (!valStr) {
          if (r.superseded || r.val) {
            valStr = fmtPct(r.val, true);
          } else {
            valStr = '+0%';
            zeroMuted = true;
          }
        }
      }

      var muted = Boolean(isSup || immuneMuted || zeroMuted || r.blocked || r.missing || r.disabledInSuper);
      if (muted) mutedCount++;
      else effCount++;

      items.push({
        row: r,
        src: src,
        bucketId: bucketId,
        valStr: valStr,
        tag: isSup ? (dupTag || '被覆盖') : dupTag,
        muted: muted,
        tone: toneOf(src)
      });
    });

    if (curMode === 'dr') {
      var drBuckets = [
        { id: 'dr-res', name: '伤害抗性' },
        { id: 'dr-ehp', name: '护盾与生命' },
        { id: 'dr-debuff', name: '敌方降伤' }
      ];
      items.forEach(function (it) {
        var r = it.row;
        if (it.src && it.src.enemyDebuff) {
          it.bucketId = 'dr-debuff';
        } else if (r.overshieldHP > 0 || r.id === 'health-stat' || r.id === 'class-stat-overshield' || (it.src && it.src.overshield && !(r.dr > 0))) {
          it.bucketId = 'dr-ehp';
        } else {
          it.bucketId = 'dr-res';
        }
      });
      var drGroups = [];
      drBuckets.forEach(function (b) {
        var list = items.filter(function (it) { return it.bucketId === b.id; });
        if (list.length) drGroups.push({ id: b.id, name: b.name, multStr: '', items: list });
      });
      return { groups: drGroups, effCount: effCount, mutedCount: mutedCount };
    }

    var targetId = selectedTarget(data, st).id;
    var multMap = computeWDBuckets(res, targetId);
    var groups = [];
    WD_BUCKETS.forEach(function (b) {
      var list = items.filter(function (it) { return it.bucketId === b.id; });
      if (!list.length) return;
      var m = multMap[b.id] || 1;
      groups.push({
        id: b.id,
        name: b.name,
        multStr: '×' + m.toFixed(2),
        items: list
      });
    });
    return { groups: groups, effCount: effCount, mutedCount: mutedCount };
  }

  function renderLedger(data, res) {
    var model = buildLedgerModel(data, res);
    if (!model.groups.length) return '';
    var countText = '生效 ' + model.effCount + ' 项' + (model.mutedCount ? (' · ' + model.mutedCount + ' 未计入') : '');
    var bodyHtml = model.groups.map(function (g) {
      var headHtml = '<div class="calc-lgrp-head"><span>' + esc(g.name) + '</span>' +
        (g.multStr ? '<span class="calc-lgrp-mult">' + esc(g.multStr) + '</span>' : '') + '</div>';
      var rowsHtml = g.items.map(function (it) {
        var r = it.row;
        var tagHtml = it.tag ? '<span class="calc-lrow-tag">' + esc(it.tag) + '</span>' : '';
        var rmHtml = r.active
          ? '<button type="button" class="calc-ico-btn calc-lrow-rm" data-remove-id="' + esc(r.id) + '" aria-label="移除 ' + esc(r.name) + '">' + ICO_CLOSE + '</button>'
          : '';
        return '<div class="calc-lrow' + (it.muted ? ' is-muted' : '') + '" data-tone="' + esc(it.tone) + '">' +
          (it.src ? iconHtml(it.src, 'calc-lrow-ico') : '') +
          '<button type="button" class="calc-lrow-go" data-jump-id="' + esc(r.id) + '" title="' + esc(r.name) + '">' + esc(r.name) + '</button>' +
          tagHtml +
          '<span class="calc-lrow-val">' + esc(it.valStr) + '</span>' +
          rmHtml +
        '</div>';
      }).join('');
      return '<div class="calc-lgrp">' + headHtml + rowsHtml + '</div>';
    }).join('');

    return '<div class="calc-ledger">' +
      '<div class="calc-sec-head"><span>生效乘区</span><span>' + esc(countText) + '</span></div>' +
      '<div class="calc-ledger-list">' + bodyHtml + '</div>' +
    '</div>';
  }

  function hasDREnv(st) {
    return Boolean(st && ((st.__pressure && st.__pressure !== 'std') || (st.__threat && st.__threat !== 'none') || st.__twisted));
  }

  function syncSideFade() {
    if (!sideEl) return;
    var body = sideEl.querySelector('.calc-side-body');
    var more = Boolean(body && body.scrollHeight - body.scrollTop - body.clientHeight > 4);
    sideEl.classList.toggle('has-scroll-more', more);
  }

  function bindSideFade() {
    if (!sideEl) return;
    var body = sideEl.querySelector('.calc-side-body');
    if (body) body.addEventListener('scroll', syncSideFade, { passive: true });
    requestAnimationFrame(syncSideFade);
  }

  function renderSide(res) {
    var data = curData();
    var st = curState();
    if (!data || !st || !res) {
      sideCache = null;
      sideEl.innerHTML = '<div class="calc-loading">' + (ui.loading ? '正在载入数据…' : '等待数据载入') + '</div>';
      return;
    }

    var activeN = res.activeCount || 0;
    var statusCls = 'calc-side-status' + (activeN > 0 ? ' has-on' : '');
    var statusHtml = activeN > 0 ? '已启用 <b>' + activeN + '</b> 项' : '未启用来源';
    var headHtml =
      '<div class="calc-side-head">' +
        '<span class="' + statusCls + '">' + statusHtml + '</span>' +
        '<div class="calc-side-acts">' +
          '<button type="button" class="op is-quiet is-sm" data-side-act="shot">导出图片</button>' +
          '<button type="button" class="op is-quiet is-sm" data-side-act="reset">重置</button>' +
        '</div>' +
      '</div>';

    if (curMode === 'wd') {
      var targets = data.targets || [];
      var promoted = selectedTarget(data, st);
      var heroRes = (res.perTarget && res.perTarget[promoted.id]) || { increase: 0, multiplier: 1 };
      var heroNumCls = heroRes.increase < 0 ? ' is-neg' : (heroRes.increase === 0 ? ' is-zero' : '');
      var heroLive = ui.liveStatId === 'weapons-stat' ? ' is-live' : '';
      var heroPip = targetPipOf(promoted);
      var shieldTypes = data.shieldTypes || [];
      var curShield = st.__shield || 'kinetic';
      var heroSubHtml =
        (res.activeArtifact ? '<span class="calc-hero-kv is-art">' + esc(res.activeArtifact) + '</span>' : '') +
        (res.setPieces ? '<span class="calc-hero-kv">套装 <b>' + res.setPieces + '/5</b></span>' : '');
      var formulaHtml = renderFormulaStrip(res, promoted.id);
      var tailHtml = activeN > 0 ? renderLedger(data, res) : '';

      if (sideCache && sideCache.mode === 'wd' && sideCache.data === data && sideCache.promotedId === promoted.id && sideCache.bodyEl && sideCache.bodyEl.isConnected) {
        if (sideCache.statusEl) {
          sideCache.statusEl.className = statusCls;
          if (sideCache.statusHtml !== statusHtml) { sideCache.statusHtml = statusHtml; sideCache.statusEl.innerHTML = statusHtml; }
        }
        sideCache.heroEl.classList.toggle('is-live', Boolean(heroLive));
        sideCache.heroEl.classList.remove('has-preview');
        if (sideCache.previewEl && sideCache.previewEl.innerHTML) {
          sideCache.previewEl.className = 'calc-hero-preview';
          sideCache.previewEl.innerHTML = '';
        }
        if (sideCache.enhBtn) sideCache.enhBtn.setAttribute('aria-pressed', st.__enhanced ? 'true' : 'false');
        sideCache.heroNumEl.className = 'calc-hero-num' + heroNumCls;
        sideCache.heroNumEl.textContent = fmtPct(heroRes.increase, true);
        sideCache.heroMultEl.textContent = fmtMult(heroRes.multiplier);
        if (sideCache.heroSubHtml !== heroSubHtml) {
          sideCache.heroSubHtml = heroSubHtml;
          sideCache.heroSubEl.innerHTML = heroSubHtml;
        }
        for (var si = 0; si < sideCache.shieldBtns.length; si++) {
          var sb = sideCache.shieldBtns[si];
          sb.setAttribute('aria-pressed', sb.getAttribute('data-shield') === curShield ? 'true' : 'false');
        }
        if (sideCache.formulaHtml !== formulaHtml && sideCache.formulaEl) {
          sideCache.formulaHtml = formulaHtml;
          sideCache.formulaEl.outerHTML = formulaHtml;
          sideCache.formulaEl = sideCache.bodyEl.querySelector('.calc-formula');
        }
        for (var ti = 0; ti < sideCache.tcards.length; ti++) {
          var tc = sideCache.tcards[ti];
          var tr = (res.perTarget && res.perTarget[tc.id]) || { increase: 0, multiplier: 1 };
          var tpCls = tr.increase < 0 ? ' is-neg' : (tr.increase === 0 ? ' is-zero' : '');
          tc.el.classList.toggle('is-live', Boolean(ui.liveStatId === 'weapons-stat' && tc.id !== 'construct' && tc.id !== 'shield'));
          tc.multEl.textContent = fmtMult(tr.multiplier);
          tc.pctEl.className = 'calc-tcard-pct' + tpCls;
          tc.pctEl.textContent = fmtPct(tr.increase, true);
        }
        if (sideCache.tailHtml !== tailHtml) {
          sideCache.tailHtml = tailHtml;
          if (sideCache.ledgerEl) { sideCache.ledgerEl.remove(); sideCache.ledgerEl = null; }
          if (tailHtml) {
            sideCache.bodyEl.insertAdjacentHTML('beforeend', tailHtml);
            sideCache.ledgerEl = sideCache.bodyEl.querySelector('.calc-ledger');
          }
        }
        requestAnimationFrame(syncSideFade);
        return;
      }

      var shieldSelHtml = '<div class="calc-shield-sel" role="group" aria-label="护盾匹配元素">' +
        shieldTypes.map(function (sh) {
          return '<button type="button" class="calc-seg-btn" data-shield="' + esc(sh.id) + '" aria-pressed="' + (curShield === sh.id ? 'true' : 'false') + '">' + esc(sh.name) + '</button>';
        }).join('') + '</div>';

      var heroHtml =
        '<div class="calc-hero' + heroLive + '" style="--hero-tone:' + heroPip + '" data-hero-target="' + esc(promoted.id) + '">' +
          '<div class="calc-hero-top">' +
            '<span class="calc-hero-k"><i class="calc-bar-pip" style="--pip:' + heroPip + '" aria-hidden="true"></i>' + esc(promoted.name) + '</span>' +
            '<button type="button" class="calc-inline-tog" data-wd-opt="enhanced" aria-pressed="' + (st.__enhanced ? 'true' : 'false') + '">强化 Perk</button>' +
          '</div>' +
          '<div class="calc-hero-main">' +
            '<div class="calc-hero-num' + heroNumCls + '">' + esc(fmtPct(heroRes.increase, true)) + '</div>' +
            '<div class="calc-hero-mult">' + esc(fmtMult(heroRes.multiplier)) + '</div>' +
          '</div>' +
          '<div class="calc-hero-foot">' +
            '<div class="calc-hero-sub">' + heroSubHtml + '</div>' +
            '<div class="calc-hero-preview" aria-live="polite"></div>' +
          '</div>' +
          (promoted.id === 'shield' ? shieldSelHtml : '') +
        '</div>';

      var othersHtml = '<div class="calc-targets">' + targets.filter(function (t) {
        return t.id !== promoted.id;
      }).map(function (t) {
        var r = (res.perTarget && res.perTarget[t.id]) || { increase: 0, multiplier: 1 };
        var pCls = r.increase < 0 ? ' is-neg' : (r.increase === 0 ? ' is-zero' : '');
        var isShield = t.id === 'shield';
        var pip = targetPipOf(t);
        var liveCls = ui.liveStatId === 'weapons-stat' && t.id !== 'construct' && t.id !== 'shield' ? ' is-live' : '';
        return '<div class="calc-tcard' + (isShield ? ' is-shield' : '') + liveCls + '" style="--pip:' + pip + '" role="button" tabindex="0" data-promote="' + esc(t.id) + '">' +
          '<div class="calc-tcard-top">' +
            '<span class="calc-tcard-name"><i class="calc-bar-pip" style="--pip:' + pip + '" aria-hidden="true"></i>' + esc(t.short || t.name) + '</span>' +
            '<span class="calc-tcard-mult">' + esc(fmtMult(r.multiplier)) + '</span>' +
          '</div>' +
          '<div class="calc-tcard-pct' + pCls + '">' + esc(fmtPct(r.increase, true)) + '</div>' +
          (isShield ? shieldSelHtml : '') +
        '</div>';
      }).join('') + '</div>';

      sideEl.innerHTML = headHtml + '<div class="calc-side-body">' + heroHtml + formulaHtml + othersHtml + tailHtml + '</div>';
      var wdBody = sideEl.querySelector('.calc-side-body');
      var wdHero = wdBody && wdBody.querySelector('.calc-hero');
      if (wdBody && wdHero) {
        var tcards = [];
        var tcNodes = wdBody.querySelectorAll('.calc-tcard[data-promote]');
        for (var tci = 0; tci < tcNodes.length; tci++) {
          tcards.push({
            id: tcNodes[tci].getAttribute('data-promote'),
            el: tcNodes[tci],
            multEl: tcNodes[tci].querySelector('.calc-tcard-mult'),
            pctEl: tcNodes[tci].querySelector('.calc-tcard-pct')
          });
        }
        sideCache = {
          mode: 'wd', data: data, promotedId: promoted.id,
          bodyEl: wdBody,
          statusEl: sideEl.querySelector('.calc-side-status'), statusHtml: statusHtml,
          heroEl: wdHero,
          enhBtn: wdHero.querySelector('[data-wd-opt="enhanced"]'),
          heroNumEl: wdHero.querySelector('.calc-hero-num'),
          heroMultEl: wdHero.querySelector('.calc-hero-mult'),
          heroSubEl: wdHero.querySelector('.calc-hero-sub'), heroSubHtml: heroSubHtml,
          previewEl: wdHero.querySelector('.calc-hero-preview'),
          shieldBtns: wdBody.querySelectorAll('[data-shield]'),
          formulaEl: wdBody.querySelector('.calc-formula'), formulaHtml: formulaHtml,
          tcards: tcards,
          ledgerEl: wdBody.querySelector('.calc-ledger'), tailHtml: tailHtml
        };
      } else {
        sideCache = null;
      }
      bindSideFade();
      return;
    }

    var hasEnv = hasDREnv(st);
    var effCls = res.incomingMult > 1 ? ' is-danger' : ' is-safe';
    var ehp = res.ehp || { health: 0, shields: 0, overshield: 0, total: 0 };
    var liveH = ui.liveStatId === 'health-stat';
    var liveC = ui.liveStatId === 'class-stat-overshield';
    var drZero = !(res.totalDR > 0);
    var drTone = drZero ? 'var(--bone-ghost)' : 'var(--bone)';
    var drSubHtml = res.activeArtifact ? '<span class="calc-hero-kv is-art">' + esc(res.activeArtifact) + '</span>' : '';
    var effHtml = hasEnv
      ? '<div class="calc-eff-strip' + effCls + '">' +
          '<span class="calc-eff-main"><span>压光等效抗性</span><b>' + esc(fmtPct(res.effectiveDR, false)) + '</b></span>' +
          '<span class="calc-eff-sub">承伤 <b>' + esc(fmtMult(res.incomingMult)) + '</b></span>' +
        '</div>'
      : '';

    var totFinite = Number.isFinite(ehp.total) && ehp.total > 0;
    var hpW = totFinite ? (ehp.health / ehp.total) * 100 : 45;
    var shW = totFinite ? (ehp.shields / ehp.total) * 100 : 55;
    var osW = totFinite ? (ehp.overshield / ehp.total) * 100 : 0;

    var ehpCards = [
      { id: 'health', name: '生命', dot: 'is-hp', val: ehp.health, live: false },
      { id: 'shields', name: '护盾', dot: 'is-sh', val: ehp.shields, live: liveH },
      { id: 'overshield', name: '覆盖护盾', dot: 'is-os', val: ehp.overshield, live: liveC },
      { id: 'total', name: '总有效生命', dot: 'is-tot', val: ehp.total, live: liveH || liveC, total: true }
    ];

    var chestUsed = res.chestUsed || 0;
    var setPieces = res.setPieces || 0;
    var effRes = res.effectiveResist || 0;
    var capsHtml =
      '<div class="calc-cap-grid">' +
        '<div class="calc-cap-cell' + (chestUsed >= 3 ? ' is-full' : '') + '"><div class="calc-cap-top"><span>胸甲</span><b>' + chestUsed + '/3</b></div>' + renderPips(chestUsed, 3) + '</div>' +
        '<div class="calc-cap-cell' + (setPieces >= 5 ? ' is-full' : '') + '"><div class="calc-cap-top"><span>套装</span><b>' + Math.min(5, setPieces) + '/5</b></div>' + renderPips(Math.min(5, setPieces), 5) + '</div>' +
        '<div class="calc-cap-cell' + (effRes >= 4 ? ' is-full' : '') + '"><div class="calc-cap-top"><span>抗性</span><b>' + effRes + '/4</b></div>' + renderPips(effRes, 4) + '</div>' +
      '</div>';
    var drTailHtml = activeN > 0 ? renderLedger(data, res) : '';

    if (sideCache && sideCache.mode === 'dr' && sideCache.data === data && sideCache.bodyEl && sideCache.bodyEl.isConnected) {
      if (sideCache.statusEl) {
        sideCache.statusEl.className = statusCls;
        if (sideCache.statusHtml !== statusHtml) { sideCache.statusHtml = statusHtml; sideCache.statusEl.innerHTML = statusHtml; }
      }
      sideCache.heroEl.classList.toggle('has-env', hasEnv);
      sideCache.heroEl.classList.remove('has-preview');
      sideCache.heroEl.style.setProperty('--hero-tone', drTone);
      if (sideCache.previewEl && sideCache.previewEl.innerHTML) {
        sideCache.previewEl.className = 'calc-hero-preview';
        sideCache.previewEl.innerHTML = '';
      }
      sideCache.heroNumEl.className = 'calc-hero-num' + (drZero ? ' is-zero' : '');
      sideCache.heroNumEl.textContent = fmtPct(res.totalDR || 0, false);
      sideCache.heroMultEl.textContent = fmtMult(res.multiplier);
      if (sideCache.heroSubHtml !== drSubHtml) {
        sideCache.heroSubHtml = drSubHtml;
        sideCache.heroSubEl.innerHTML = drSubHtml;
      }
      if (sideCache.effHtml !== effHtml) {
        sideCache.effHtml = effHtml;
        if (sideCache.effEl) { sideCache.effEl.remove(); sideCache.effEl = null; }
        if (effHtml) {
          sideCache.heroEl.insertAdjacentHTML('beforeend', effHtml);
          sideCache.effEl = sideCache.heroEl.querySelector('.calc-eff-strip');
        }
      }
      if (sideCache.hpSeg) sideCache.hpSeg.style.width = hpW.toFixed(1) + '%';
      if (sideCache.shSeg) sideCache.shSeg.style.width = shW.toFixed(1) + '%';
      if (sideCache.osSeg) sideCache.osSeg.style.width = osW.toFixed(1) + '%';
      for (var ei = 0; ei < ehpCards.length; ei++) {
        var ec = ehpCards[ei];
        var eNode = sideCache.ehpCards[ec.id];
        if (!eNode) continue;
        eNode.el.classList.toggle('is-live', ec.live);
        eNode.valEl.textContent = fmtNum(ec.val);
      }
      for (var pi = 0; pi < sideCache.pressureBtns.length; pi++) {
        var pb = sideCache.pressureBtns[pi];
        pb.setAttribute('aria-pressed', pb.getAttribute('data-pressure') === st.__pressure ? 'true' : 'false');
      }
      for (var thi = 0; thi < sideCache.threatBtns.length; thi++) {
        var tb = sideCache.threatBtns[thi];
        tb.setAttribute('aria-pressed', tb.getAttribute('data-threat') === st.__threat ? 'true' : 'false');
      }
      if (sideCache.twistedBtn) sideCache.twistedBtn.setAttribute('aria-pressed', st.__twisted ? 'true' : 'false');
      if (sideCache.capsHtml !== capsHtml && sideCache.capsEl) {
        sideCache.capsHtml = capsHtml;
        sideCache.capsEl.outerHTML = capsHtml;
        sideCache.capsEl = sideCache.bodyEl.querySelector('.calc-cap-grid');
      }
      if (sideCache.tailHtml !== drTailHtml) {
        sideCache.tailHtml = drTailHtml;
        if (sideCache.ledgerEl) { sideCache.ledgerEl.remove(); sideCache.ledgerEl = null; }
        if (drTailHtml) {
          sideCache.bodyEl.insertAdjacentHTML('beforeend', drTailHtml);
          sideCache.ledgerEl = sideCache.bodyEl.querySelector('.calc-ledger');
        }
      }
      requestAnimationFrame(syncSideFade);
      return;
    }

    var drHeroHtml =
      '<div class="calc-hero' + (hasEnv ? ' has-env' : '') + '" style="--hero-tone:' + drTone + '">' +
        '<div class="calc-hero-top">' +
          '<span class="calc-hero-k">综合伤害抗性</span>' +
        '</div>' +
        '<div class="calc-hero-main">' +
          '<div class="calc-hero-num' + (drZero ? ' is-zero' : '') + '">' + esc(fmtPct(res.totalDR || 0, false)) + '</div>' +
          '<div class="calc-hero-mult">' + esc(fmtMult(res.multiplier)) + '</div>' +
        '</div>' +
        '<div class="calc-hero-foot">' +
          '<div class="calc-hero-sub">' + drSubHtml + '</div>' +
          '<div class="calc-hero-preview" aria-live="polite"></div>' +
        '</div>' +
        effHtml +
      '</div>';

    var ehpHtml =
      '<div class="calc-ehp-bar" aria-hidden="true">' +
        '<span class="calc-ehp-seg is-hp" style="width:' + hpW.toFixed(1) + '%"></span>' +
        '<span class="calc-ehp-seg is-sh" style="width:' + shW.toFixed(1) + '%"></span>' +
        '<span class="calc-ehp-seg is-os" style="width:' + osW.toFixed(1) + '%"></span>' +
      '</div>' +
      '<div class="calc-ehp-grid">' + ehpCards.map(function (c) {
        var tip = EHP_TIPS[c.id];
        return '<div class="calc-ehp-card' + (c.total ? ' is-total' : '') + (c.live ? ' is-live' : '') + '" data-ehp="' + c.id + '" title="' + esc(tip) + '">' +
          '<div class="calc-ehp-head">' +
            '<span class="calc-ehp-lbl"><i class="calc-ehp-dot ' + c.dot + '" aria-hidden="true"></i>' + c.name + '</span>' +
          '</div>' +
          '<div class="calc-ehp-val">' + esc(fmtNum(c.val)) + '</div>' +
        '</div>';
      }).join('') + '</div>';

    var constants = data.constants || {};
    var pressures = constants.pressures || [
      { id: 'std', name: '标准' }, { id: 'ult', name: '终极 -30' }, { id: 'gm', name: '宗师 -50' }
    ];
    var threats = constants.threats || [
      { id: 'none', name: '无' }, { id: 't25', name: '+25%' }, { id: 't50', name: '+50%' }, { id: 't66', name: '+66.6%' }
    ];

    var envHtml =
      '<div class="calc-side-block">' +
        '<div class="calc-side-row"><span class="calc-field-k">活动压光</span><div class="seg calc-inline-seg" role="group" aria-label="活动压光">' +
          pressures.map(function (pr) {
            var shortName = pr.id === 'std' ? '标准' : (pr.id === 'ult' ? '终极 -30' : (pr.id === 'gm' ? '宗师 -50' : pr.name));
            return '<button type="button" data-pressure="' + esc(pr.id) + '" aria-pressed="' + (st.__pressure === pr.id ? 'true' : 'false') + '">' + esc(shortName) + '</button>';
          }).join('') +
        '</div></div>' +
        '<div class="calc-side-row"><span class="calc-field-k">元素威胁</span><div class="seg calc-inline-seg" role="group" aria-label="元素威胁">' +
          threats.map(function (th) {
            var shortName = th.id === 'none' ? '无' : (th.id === 't25' ? '+25%' : (th.id === 't50' ? '+50%' : (th.id === 't66' ? '+66.6%' : th.name)));
            return '<button type="button" data-threat="' + esc(th.id) + '" aria-pressed="' + (st.__threat === th.id ? 'true' : 'false') + '">' + esc(shortName) + '</button>';
          }).join('') +
        '</div></div>' +
        '<div class="calc-side-row"><span class="calc-field-k">修改器</span>' +
          '<button type="button" class="calc-inline-tog" data-dr-opt="twisted" aria-pressed="' + (st.__twisted ? 'true' : 'false') + '">扭曲 ×1.3</button>' +
        '</div>' +
      '</div>';

    sideEl.innerHTML = headHtml + '<div class="calc-side-body">' + drHeroHtml + ehpHtml + envHtml + capsHtml + drTailHtml + '</div>';
    var drBody = sideEl.querySelector('.calc-side-body');
    var drHero = drBody && drBody.querySelector('.calc-hero');
    if (drBody && drHero) {
      var ehpMap = Object.create(null);
      var eNodes = drBody.querySelectorAll('.calc-ehp-card[data-ehp]');
      for (var eni = 0; eni < eNodes.length; eni++) {
        ehpMap[eNodes[eni].getAttribute('data-ehp')] = {
          el: eNodes[eni],
          valEl: eNodes[eni].querySelector('.calc-ehp-val')
        };
      }
      sideCache = {
        mode: 'dr', data: data,
        bodyEl: drBody,
        statusEl: sideEl.querySelector('.calc-side-status'), statusHtml: statusHtml,
        heroEl: drHero,
        heroNumEl: drHero.querySelector('.calc-hero-num'),
        heroMultEl: drHero.querySelector('.calc-hero-mult'),
        heroSubEl: drHero.querySelector('.calc-hero-sub'), heroSubHtml: drSubHtml,
        previewEl: drHero.querySelector('.calc-hero-preview'),
        effEl: drHero.querySelector('.calc-eff-strip'), effHtml: effHtml,
        hpSeg: drBody.querySelector('.calc-ehp-seg.is-hp'),
        shSeg: drBody.querySelector('.calc-ehp-seg.is-sh'),
        osSeg: drBody.querySelector('.calc-ehp-seg.is-os'),
        ehpCards: ehpMap,
        pressureBtns: drBody.querySelectorAll('[data-pressure]'),
        threatBtns: drBody.querySelectorAll('[data-threat]'),
        twistedBtn: drBody.querySelector('[data-dr-opt="twisted"]'),
        capsEl: drBody.querySelector('.calc-cap-grid'), capsHtml: capsHtml,
        ledgerEl: drBody.querySelector('.calc-ledger'), tailHtml: drTailHtml
      };
    } else {
      sideCache = null;
    }
    bindSideFade();
  }

  function renderCatBar() {
    var data = curData();
    var st = curState();
    if (!data || !st || !catBarEl) return;
    var cats = browseCategories(data);
    var mc = getMatchedSources();
    if (!mc) return;

    var activeBucket = curMode === 'wd' ? ui.bucket : null;
    var counts = mc.counts;
    var totalMatched = mc.total;
    var activeMatched = 0;
    var filtering = Boolean(ui.query[curMode] || ui.cls !== 'all' || activeBucket);
    for (var i = 0; i < mc.items.length; i++) {
      if (E.isActive(mc.items[i].src, st)) activeMatched++;
    }

    var activeCat = ui.cat[curMode] || 'all';
    var catKey = [curMode, mc.key, activeCat, filtering ? 1 : 0, activeBucket || ''].join('\x1f');
    if (catBarCache && catBarCache.key === catKey && catBarCache.activeBtn && catBarCache.activeBtn.isConnected) {
      if (catBarCache.activeMatched !== activeMatched) {
        catBarCache.activeMatched = activeMatched;
        catBarCache.activeBtn.innerHTML = '已启用' + (activeMatched > 0 ? ' <span class="calc-cat-cnt has-on">' + activeMatched + '</span>' : '');
      }
      return;
    }

    var html = '<button type="button" class="toggle" data-cat="all" aria-pressed="' + (activeCat === 'all' ? 'true' : 'false') + '">全部' + (filtering ? ' <span class="calc-cat-cnt">' + totalMatched + '</span>' : '') + '</button>';
    html += '<button type="button" class="toggle" data-cat="__active" aria-pressed="' + (activeCat === '__active' ? 'true' : 'false') + '">已启用' + (activeMatched > 0 ? ' <span class="calc-cat-cnt has-on">' + activeMatched + '</span>' : '') + '</button>';
    cats.forEach(function (c) {
      var n = counts[c.id] || 0;
      if (filtering && n === 0 && activeCat !== c.id) return;
      html += '<button type="button" class="toggle" data-cat="' + esc(c.id) + '" aria-pressed="' + (activeCat === c.id ? 'true' : 'false') + '">' + esc(c.name) + (filtering ? ' <span class="calc-cat-cnt">' + n + '</span>' : '') + '</button>';
    });
    catBarEl.innerHTML = html;
    var actBtn = catBarEl.querySelector ? catBarEl.querySelector('[data-cat="__active"]') : null;
    catBarCache = actBtn ? { key: catKey, activeBtn: actBtn, activeMatched: activeMatched } : null;

    if (bucketBarEl) {
      if (activeBucket) {
        var bi = wdBucketInfo(activeBucket);
        bucketBarEl.innerHTML =
          '<span class="calc-bucket-info">按乘区筛选：<b>' + esc(bi.name) + '</b></span>' +
          '<button type="button" class="op is-quiet is-sm" data-bucket-clear>退出乘区筛选</button>';
        bucketBarEl.hidden = false;
      } else {
        bucketBarEl.hidden = true;
        bucketBarEl.innerHTML = '';
      }
    }
  }

  function getLockInfo(data, st, src, row, res) {
    if (E.artifactLocked(data, st, src)) {
      var actArt = E.activeArtifact(data, st);
      return { locked: true, reason: '当前神器锁定为 ' + (actArt || '') };
    }
    if (curMode === 'dr') {
      if (typeof E.chestModLocked === 'function' && E.chestModLocked(data, st, src)) return { locked: true, reason: '胸甲已满 3 槽' };
      if (typeof E.setLocked === 'function' && E.setLocked(data, st, src)) return { locked: true, reason: '套装已满 5 件' };
      if (src.cat === 'supers' && src.super !== false && !src.requires) {
        var curSup = typeof E.activeSuper === 'function' ? E.activeSuper(data, st) : res.activeSuper;
        var curSupId = curSup && typeof curSup === 'object' ? curSup.id : curSup;
        if (curSupId && curSupId !== src.id && !E.isActive(src, st)) return { locked: true, reason: '已启用其他超能' };
      }
    } else if (src.setHash && src.setPieces && typeof E.setLocked === 'function' && E.setLocked(data, st, src)) {
      return { locked: true, reason: '套装已满 5 件' };
    }
    if (row && row.blocked) return { locked: false, warn: '已被冲突项屏蔽' };
    if (row && row.missing) return { locked: false, warn: '缺少前置条件' };
    if (curMode === 'dr' && ((row && row.disabledInSuper) || (src.disabledInSuper && typeof E.superActive === 'function' && E.superActive(data, st)))) {
      return { locked: false, warn: '超能期间失效' };
    }
    return { locked: false };
  }

  function findWinnerName(res, row) {
    if (!res || !Array.isArray(res.rows) || !row || !row.group) return '';
    for (var i = 0; i < res.rows.length; i++) {
      var r = res.rows[i];
      if (r.group === row.group && !r.superseded && r.effectiveVal > 0) return r.name;
    }
    return '';
  }

  function targetScopeLabel(data, src) {
    if (!data || !src || !Array.isArray(src.targets) || !src.targets.length) return '';
    var targets = data.targets || [];
    var tmap = Object.create(null);
    for (var i = 0; i < targets.length; i++) tmap[targets[i].id] = targets[i].short || targets[i].name;
    var list = src.targets;
    var firstId = targets[0] ? targets[0].id : '';
    var hasFirst = firstId && list.indexOf(firstId) >= 0;
    if (list.length === 1) return '仅' + (tmap[list[0]] || list[0]);
    if (list.length === 2) return '仅' + (tmap[list[0]] || list[0]) + '/' + (tmap[list[1]] || list[1]);
    if (!hasFirst && list.length >= 4) return '仅非' + (tmap[firstId] || '首领');
    return '仅' + list.slice(0, 2).map(function (id) { return tmap[id] || id; }).join('/') + '等';
  }

  function canReuseWdCtx(src) {
    return Boolean(src && !src.weakenGrant && !src.radiant && !src.blessing && !src.surgeGrant
      && src.id !== 'weaken' && src.id !== 'weapon-surge' && src.id !== 'expanding-abyss');
  }

  function offTargetInfo(data, st, src, curTargetId, evalCtx) {
    if (curMode !== 'wd' || !data || !src) return null;
    if (src.weakenGrant || src.radiant || src.blessing || src.surgeGrant) return null;
    if (src.formula && (src.formula.type === 'expandingAbyss' || src.formula.type === 'torch')) return null;
    var probeSt = (src.kind === 'stacks' && !E.isActive(src, st)) ? withDefaultStack(data, st, src, false) : st;
    var ctx = (probeSt === st || canReuseWdCtx(src)) ? evalCtx : null;
    if (typeof E.valueAt === 'function' && E.valueAt(data, probeSt, src, curTargetId, ctx) !== 0) return null;
    var targets = data.targets || [];
    var best = 0;
    var hitIds = [];
    for (var i = 0; i < targets.length; i++) {
      var tid = targets[i].id;
      if (tid === curTargetId) continue;
      var v = typeof E.valueAt === 'function' ? E.valueAt(data, probeSt, src, tid, ctx) : 0;
      if (v) {
        hitIds.push(tid);
        if (Math.abs(v) > Math.abs(best)) best = v;
      }
    }
    var excludedCur = Array.isArray(src.targets) && src.targets.length && src.targets.indexOf(curTargetId) === -1;
    if (!best && !excludedCur) return null;
    var scope = targetScopeLabel(data, src);
    if (!scope && hitIds.length) {
      scope = targetScopeLabel(data, { targets: hitIds });
    }
    return { val: best, scope: scope || '仅其他目标' };
  }

  function interactionHint(data, st, src, row, rowMap, res, evalCtx) {
    if (!src || !st) return null;
    var active = E.isActive(src, st);
    if (curMode === 'dr') {
      var inSuper = Boolean(res && res.activeSuper);
      var effRes = (res && res.effectiveResist) || 0;
      var fType = src.formula && src.formula.type;
      if (fType === 'frostArmor' && active) {
        if (inSuper) return { cls: 'is-warn', text: '超能期间满层上限降至 30%' };
        if (st['woven-mail']) return { cls: 'is-warn', text: '受织造铠甲衰减（满层降至 30%）' };
        if (effRes > 0) return { cls: 'is-warn', text: '受 ' + effRes + ' 层抗性衰减' };
      }
      if ((fType === 'spark' || fType === 'facetProtection') && !inSuper) {
        if (!active && typeof E.drOf === 'function' && E.drOf(data, st, src, evalCtx) === 0 && effRes > 0) {
          return { cls: 'is-warn', text: '被当前抗性衰减至 0%' };
        }
        if (active) {
          if (fType === 'spark' && (st['woven-mail'] || Number(st['frost-armor']) > 0)) {
            return { cls: 'is-warn', text: '受织造/冰霜衰减（降至 15% 起）' };
          }
          if (fType === 'facetProtection' && st.transcendence) {
            return { cls: 'is-auto', text: '超凡强化至 25%' };
          }
          if (effRes > 0) return { cls: 'is-warn', text: '受 ' + effRes + ' 层抗性衰减' };
        }
      }
      if (fType === 'superSwitch' && active && inSuper) {
        return { cls: 'is-auto', text: '超能期间切换为超能档位' };
      }
      return null;
    }
    if (src.id === 'expanding-abyss' && active) {
      var wkRow = rowMap && rowMap.weaken;
      if (!wkRow || !(wkRow.val > 0)) return { cls: 'is-warn', text: '需先启用任意虚弱来源才生效' };
      return { cls: 'is-auto', text: '已将虚弱强化至 ' + fmtPct(wkRow.val, false) };
    }
    if (src.id === 'torch' && active) {
      if (!rowMap || !rowMap.radiant) return { cls: 'is-warn', text: '需先启用焕光才生效' };
    }
    return null;
  }

  function formatCardBadge(data, st, src, row, evalCtx, preOffInfo, preCurVal) {
    var active = E.isActive(src, st);
    if (curMode === 'dr') {
      if (src.kind === 'stat') {
        var sv = Number(st[sKey(src)] || 0);
        if (src.id === 'health-stat') {
          var shp = typeof E.shieldHP === 'function' ? E.shieldHP(sv) : 130;
          return '护盾 ' + fmtNum(shp);
        }
        if (src.id === 'class-stat-overshield') {
          var ohp = typeof E.overshieldHP === 'function' ? E.overshieldHP(src, st) : Math.max(0, sv - 100) * 0.4;
          return ohp > 0 ? '+' + fmtNum(ohp) + ' 覆盖护盾' : '0 覆盖护盾';
        }
        return String(sv);
      }
      var drVal = row && typeof row.dr === 'number' ? row.dr : 0;
      if (!active && src.kind === 'stacks' && typeof E.drOf === 'function') {
        var drProbe = withDefaultStack(data, st, src, true);
        drVal = E.drOf(data, drProbe, src, (src.id !== 'resist' && !src.resistGrant) ? evalCtx : null);
      } else if (!row && typeof E.drOf === 'function') {
        drVal = E.drOf(data, st, src, evalCtx);
      }
      if (row && row.superseded) return drVal > 0 ? fmtPct(drVal, false) : '已覆盖';
      if (drVal > 0) return fmtPct(drVal, false);
      var gSpec = grantSpecFor(src);
      if (gSpec && gSpec.prop === 'resistGrant') {
        var rSt = active ? st : withDefaultStack(data, st, src, true);
        return '抗性 x' + (gSpec.tier(src, rSt) || 1);
      }
      if (src.overshield) {
        var osAmt = typeof src.overshield === 'number' ? src.overshield : (src.overshield && src.overshield.hp ? src.overshield.hp : 0);
        var osStr = osAmt % 1 === 0 ? String(osAmt) : fmtNum(osAmt);
        return osAmt > 0 ? ('+' + osStr + ' 护盾') : '覆盖护盾';
      }
      return active ? '已启用' : '0%';
    }
    if (row && row.superseded) return fmtPct(row.val || 0, true);
    var targetId = selectedTarget(data, st).id;
    var val = null;
    if (row && row.perTarget && typeof row.perTarget[targetId] === 'number') val = row.perTarget[targetId];
    else if (row && typeof row.val === 'number') val = row.val;
    else if (!active && src.kind === 'stacks' && typeof E.valueAt === 'function') {
      var wdProbe = withDefaultStack(data, st, src, false);
      val = E.valueAt(data, wdProbe, src, targetId, canReuseWdCtx(src) ? evalCtx : null);
    } else if (typeof preCurVal === 'number') {
      val = preCurVal;
    } else if (typeof E.valueAt === 'function') {
      val = E.valueAt(data, st, src, targetId, evalCtx);
    }
    if (typeof val === 'number' && val !== 0) return fmtPct(val, true);
    var wSpec = grantSpecFor(src);
    if (wSpec && src.id !== wSpec.baseId) {
      if (wSpec.prop === 'weakenGrant') return src.weakenGrant + '% 虚弱';
      if (wSpec.prop === 'surgeGrant') {
        var sgSt = (!active && src.surgeGrant === 'stacks') ? withDefaultStack(data, st, src, true) : st;
        var sg = wSpec.tier(src, sgSt);
        return sg ? sg + ' 层激涌' : '激涌';
      }
      return wSpec.label;
    }
    var off = preOffInfo !== undefined ? preOffInfo : offTargetInfo(data, st, src, targetId, evalCtx);
    if (off && off.val) return fmtPct(off.val, true);
    return active ? '已启用' : '—';
  }

  function cardMetaSpec(data, st, src, lockInfo, autoGranted, superseded, winnerName, interHint, offInfo, active) {
    if (superseded) return { cls: 'calc-meta is-warn', text: winnerName ? ('被 ' + winnerName + ' 覆盖') : '已被同桶更高项覆盖' };
    if (lockInfo.locked) return { cls: 'calc-meta is-lock', text: lockInfo.reason };
    if (lockInfo.warn) return { cls: 'calc-meta is-warn', text: lockInfo.warn };
    if (interHint) return { cls: 'calc-meta ' + interHint.cls, text: interHint.text };
    if (autoGranted) {
      var origins = findGrantSources(data, st, src.id);
      var via = origins.length ? ('由 ' + origins.slice(0, 2).join('、') + ' 触发') : '由其他来源自动触发';
      return { cls: 'calc-meta is-auto', text: via };
    }
    if (offInfo) {
      return { cls: 'calc-meta' + (active ? ' is-warn' : ''), text: active ? ('对当前目标不生效 · ' + offInfo.scope) : (offInfo.scope + '生效') };
    }
    if (src.artifact) return { cls: 'calc-meta is-art', text: src.artifact };
    if (src.chestMod) return { cls: 'calc-meta', text: '胸甲抗性槽' };
    if (src.setPieces) return { cls: 'calc-meta', text: src.setPieces + ' 件套装' };
    return null;
  }

  function isAlwaysOpen(src) {
    return src.kind === 'stat' || (browseCatOf(src) === 'general' && src.kind === 'stacks');
  }

  function renderModeControl(src, st, locked) {
    if (!src.mode || !Array.isArray(src.mode.options) || !src.mode.options.length) return '';
    var mk = mKey(src);
    var curIdx = Number(st[mk]);
    if (isNaN(curIdx)) curIdx = src.mode.initial || 0;
    var labels = src.mode.labels || src.mode.options;
    return '<div class="calc-ctrl-row">' +
      labels.map(function (lbl, idx) {
        return '<button type="button" class="calc-seg-btn" data-mode-btn="' + esc(src.id) + '" data-idx="' + idx + '" aria-pressed="' + (idx === curIdx ? 'true' : 'false') + '"' + (locked ? ' disabled' : '') + '>' + esc(lbl) + '</button>';
      }).join('') + '</div>';
  }

  function fmtStackLabel(val, unit) {
    if (!unit) return val + ' 层';
    return /^[\u4e00-\u9fa5]/.test(unit) ? (val + ' ' + unit) : (val + unit);
  }

  function autoGrantOptVal(data, st, src, row, res) {
    if (!src || src.kind !== 'stacks' || !row || !row.autoGranted || E.isActive(src, st)) return 0;
    if (src.id === 'resist') return (res && res.effectiveResist) || 0;
    var spec = grantSpecFor(src);
    if (!spec || spec.baseId !== src.id) return 0;
    var providers = activeGrantProviders(data, st, spec);
    var best = 0;
    for (var i = 0; i < providers.length; i++) {
      if (providers[i].tier > best) best = providers[i].tier;
    }
    return best;
  }

  function stackLayout(src) {
    var stk = src.stacks;
    var opts = (stk.options || []).slice();
    var labels = stk.labels ? stk.labels.slice() : null;
    var unit = stk.unit || '';
    var hasInput = Boolean(stk.input);
    if (!opts.length && hasInput && !stk.zeroActive) {
      var si0 = stk.input;
      var aMin = Math.max(1, si0.min !== undefined ? si0.min : 1);
      var aMax = (typeof si0.max === 'number' && Number.isFinite(si0.max)) ? si0.max : Infinity;
      var aStep = si0.step || 1;
      if (Number.isFinite(aMax) && Math.floor(aStep) === aStep && aStep >= 1 && aMax >= aMin) {
        var cnt = Math.floor((aMax - aMin) / aStep) + 1;
        if (cnt >= 2 && cnt <= 7) {
          opts = [];
          labels = [];
          for (var v0 = aMin; v0 <= aMax; v0 += aStep) {
            opts.push(v0);
            labels.push(fmtStackLabel(v0, unit));
          }
          hasInput = false;
        }
      }
    }
    var si = hasInput ? stk.input : null;
    var sMin = si && si.min !== undefined ? si.min : 0;
    var hasMax = Boolean(si && typeof si.max === 'number' && Number.isFinite(si.max));
    var sMax = hasMax ? si.max : Infinity;
    var sStep = (si && si.step) || 1;
    var hasStrip = Boolean(opts.length && (!hasInput || opts.length <= 6));
    return {
      stk: stk, opts: opts, labels: labels, unit: unit,
      hasStrip: hasStrip, hasInput: hasInput,
      sMin: sMin, hasMax: hasMax, sMax: sMax, sStep: sStep
    };
  }

  function renderCardControls(data, st, src, locked, autoOptVal) {
    var sk = sKey(src);
    var curVal = st[sk];
    var parts = [];

    if (src.kind === 'stat') {
      var inp = (src.stat && src.stat.input) || { min: 0, max: 200, step: 1 };
      var min = inp.min !== undefined ? inp.min : 0;
      var max = inp.max !== undefined ? inp.max : 200;
      var step = inp.step || 1;
      var numVal = Number(curVal || 0);
      var pct = ((numVal - min) / Math.max(1, max - min) * 100).toFixed(1) + '%';
      var over100 = numVal > 100;
      var presets = [0, 100, 150, 200];
      var modeInline = renderModeControl(src, st, locked);
      parts.push(
        '<div class="calc-stat-blk' + (over100 ? ' is-over100' : '') + '">' +
          '<div class="calc-stat-row">' +
            '<div class="calc-slat">' +
              '<i class="calc-slat-knee" aria-hidden="true"></i>' +
              '<input type="range" class="range' + (over100 ? ' is-over' : '') + '" style="--pct:' + pct + '" data-stat-range="' + esc(src.id) + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + numVal + '" aria-label="' + esc(src.name) + '"' + (locked ? ' disabled' : '') + '>' +
            '</div>' +
            '<input type="number" class="calc-num" data-stat-num="' + esc(src.id) + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + numVal + '" aria-label="' + esc(src.name) + '数值"' + (locked ? ' disabled' : '') + '>' +
          '</div>' +
          '<div class="calc-stat-presets">' +
            '<div class="calc-stat-left">' +
              '<div class="calc-qchips">' + presets.map(function (pv) {
                return '<button type="button" class="calc-seg-btn' + (pv === 100 ? ' is-knee' : '') + '" data-stat-preset="' + esc(src.id) + '" data-val="' + pv + '" aria-pressed="' + (numVal === pv ? 'true' : 'false') + '"' + (locked ? ' disabled' : '') + '>' + pv + '</button>';
              }).join('') + '</div>' +
              modeInline +
            '</div>' +
          '</div>' +
        '</div>'
      );
    } else if (src.kind === 'stacks' && src.stacks) {
      var sl = stackLayout(src);
      var room = (curMode === 'dr' && src.chestMod && typeof E.modRoom === 'function') ? E.modRoom(data, st, src.id) : Infinity;

      if (sl.hasStrip) {
        parts.push('<div class="calc-ctrl-row"><div class="calc-strip">' + sl.opts.map(function (optVal, idx) {
          var activeOpt = Number(curVal) === Number(optVal) && E.isActive(src, st);
          var autoOpt = !activeOpt && autoOptVal > 0 && Number(optVal) === Number(autoOptVal);
          var optDis = locked || (src.chestMod && optVal > room);
          var lbl = sl.labels && sl.labels[idx] ? sl.labels[idx] : fmtStackLabel(optVal, sl.unit);
          if (/^x\d+$/i.test(lbl)) lbl = lbl.slice(1) + ' 层';
          return '<button type="button" class="calc-step-btn' + (autoOpt ? ' is-auto' : '') + '" data-stack-opt="' + esc(src.id) + '" data-val="' + optVal + '" aria-pressed="' + (activeOpt ? 'true' : 'false') + '"' + (optDis ? ' disabled' : '') + '>' + esc(lbl) + '</button>';
        }).join('') + '</div></div>');
      }
      if (sl.hasInput) {
        var isAct = E.isActive(src, st);
        var shown = isAct ? Number(curVal) : 0;
        parts.push(
          '<div class="calc-ctrl-row">' +
            '<div class="calc-stepper">' +
              '<button type="button" class="calc-step-btn" data-stack-delta="' + esc(src.id) + '" data-delta="' + (-sl.sStep) + '" aria-label="减少"' + (locked ? ' disabled' : '') + '>−</button>' +
              '<input type="number" class="calc-num" data-stack-num="' + esc(src.id) + '" min="0"' + (sl.hasMax ? (' max="' + sl.sMax + '"') : '') + ' step="' + sl.sStep + '" value="' + shown + '" aria-label="' + esc(src.name) + '层数"' + (locked ? ' disabled' : '') + '>' +
              '<button type="button" class="calc-step-btn" data-stack-delta="' + esc(src.id) + '" data-delta="' + sl.sStep + '" aria-label="增加"' + (locked ? ' disabled' : '') + '>+</button>' +
            '</div>' +
            (sl.hasMax ? ('<span class="calc-stack-cap">/ ' + sl.sMax + '</span>') : '') +
            (sl.hasMax ? ('<button type="button" class="calc-seg-btn" data-stack-opt="' + esc(src.id) + '" data-val="' + sl.sMax + '" data-stack-keep="1" aria-pressed="' + (isAct && shown === sl.sMax ? 'true' : 'false') + '"' + (locked ? ' disabled' : '') + '>满层</button>') : '') +
            (sl.stk.zeroActive
              ? '<button type="button" class="calc-inline-tog" data-toggle-id="' + esc(src.id) + '" aria-pressed="' + (isAct ? 'true' : 'false') + '"' + (locked ? ' disabled' : '') + '>' + (isAct ? '已启用' : '启用') + '</button>'
              : (sl.sMin > 0 && isAct ? '<button type="button" class="op is-quiet is-sm" data-stack-clear="' + esc(src.id) + '">清除</button>' : '')) +
          '</div>'
        );
      }
    }

    var modeHtml = src.kind === 'stat' ? '' : renderModeControl(src, st, locked);
    if (modeHtml) parts.push(modeHtml);
    return parts.length ? '<div class="calc-ctrl">' + parts.join('') + '</div>' : '';
  }

  function computeCardState(data, st, src, isDeck, rowMap, result, targetId, evalCtx) {
    var row = rowMap[src.id] || null;
    var active = E.isActive(src, st);
    var autoGranted = Boolean(row && row.autoGranted);
    var lockInfo = getLockInfo(data, st, src, row, result);
    var gSup = active ? grantSupersededInfo(data, st, src, rowMap, result) : null;
    var superseded = Boolean((row && row.superseded) || (gSup && gSup.superseded));
    var clickable = (src.kind === 'toggle' || src.kind === 'stacks') && !lockInfo.locked;
    var winner = (row && row.superseded) ? findWinnerName(result, row) : (gSup ? gSup.winner : '');
    var hasCtrl = src.kind === 'stat' || src.kind === 'stacks' || Boolean(src.mode && Array.isArray(src.mode.options) && src.mode.options.length);
    var showCtrl = isDeck || (hasCtrl && active);
    var spanExpanded = !isDeck && showCtrl && ((src.stacks && src.mode) || (src.mode && src.mode.options && src.mode.options.length > 4));

    var curVal = 0;
    if (curMode === 'wd') {
      if (row && row.perTarget && typeof row.perTarget[targetId] === 'number') curVal = row.perTarget[targetId];
      else if (row && typeof row.val === 'number') curVal = row.val;
      else if (typeof E.valueAt === 'function') curVal = E.valueAt(data, st, src, targetId, evalCtx);
    }
    var offInfo = (curMode === 'wd' && curVal === 0) ? offTargetInfo(data, st, src, targetId, evalCtx) : null;
    var interHint = interactionHint(data, st, src, row, rowMap, result, evalCtx);
    var meta = cardMetaSpec(data, st, src, lockInfo, autoGranted && !active, superseded, winner, interHint, offInfo, active);
    var autoOptVal = autoGrantOptVal(data, st, src, row, result);
    var ctrlSig = '';
    if (showCtrl) {
      var room = (curMode === 'dr' && src.chestMod && typeof E.modRoom === 'function') ? E.modRoom(data, st, src.id) : Infinity;
      ctrlSig = [lockInfo.locked ? 1 : 0, active ? 1 : 0, String(st[sKey(src)]), src.mode ? String(st[mKey(src)]) : '', String(room), String(autoOptVal)].join('\x1f');
    }
    return {
      active: active, isOn: active || autoGranted, isExpanded: showCtrl && !isDeck,
      spanExpanded: spanExpanded, clickable: clickable, locked: lockInfo.locked,
      superseded: superseded, offTarget: Boolean(offInfo), meta: meta,
      metaKey: meta ? (meta.cls + '\x1f' + meta.text) : '',
      badgeText: formatCardBadge(data, st, src, row, evalCtx, offInfo, curVal), showCtrl: showCtrl, ctrlSig: ctrlSig,
      autoOptVal: autoOptVal
    };
  }

  function syncStatDom(root, n, min, max, locked, skip) {
    var s = String(n);
    var range = root.querySelector('[data-stat-range]');
    var num = root.querySelector('[data-stat-num]');
    if (range) {
      if (skip !== 'range' && range.value !== s) range.value = s;
      range.style.setProperty('--pct', ((n - min) / Math.max(1, max - min) * 100).toFixed(1) + '%');
      range.classList.toggle('is-over', n > 100);
      range.disabled = locked;
    }
    if (num) { if (skip !== 'num' && num.value !== s) num.value = s; num.disabled = locked; }
    var blk = root.querySelector('.calc-stat-blk');
    if (blk) blk.classList.toggle('is-over100', n > 100);
    root.querySelectorAll('[data-stat-preset]').forEach(function (b) {
      b.setAttribute('aria-pressed', Number(b.getAttribute('data-val')) === n ? 'true' : 'false');
      b.disabled = locked;
    });
  }

  function syncModeButtons(ctrlEl, src, st, locked) {
    var modeBtns = ctrlEl.querySelectorAll('[data-mode-btn]');
    if (!modeBtns.length) return;
    var curIdx = Number(st[mKey(src)]);
    if (isNaN(curIdx)) curIdx = src.mode.initial || 0;
    modeBtns.forEach(function (b) {
      b.setAttribute('aria-pressed', Number(b.getAttribute('data-idx')) === curIdx ? 'true' : 'false');
      b.disabled = locked;
    });
  }

  function syncCardControls(ctrlEl, data, st, src, locked, active, autoOptVal) {
    var hasMode = Boolean(src.mode && Array.isArray(src.mode.options) && src.mode.options.length);
    var modeBtns = ctrlEl.querySelectorAll('[data-mode-btn]');
    var badMode = false;
    modeBtns.forEach(function (b) {
      if (b.getAttribute('data-mode-btn') !== src.id) badMode = true;
    });
    if (badMode || modeBtns.length !== (hasMode ? src.mode.options.length : 0)) return false;

    if (src.kind === 'stat') {
      var range = ctrlEl.querySelector('[data-stat-range]');
      var num = ctrlEl.querySelector('[data-stat-num]');
      if (!range || !num || range.getAttribute('data-stat-range') !== src.id || num.getAttribute('data-stat-num') !== src.id) return false;
      if (!ctrlEl.querySelector('.calc-stat-blk') || ctrlEl.querySelectorAll('[data-stat-preset]').length !== 4) return false;
      var sInp = (src.stat && src.stat.input) || { min: 0, max: 200 };
      syncStatDom(ctrlEl, Number(st[sKey(src)] || 0), sInp.min !== undefined ? sInp.min : 0, sInp.max !== undefined ? sInp.max : 200, locked, '');
      syncModeButtons(ctrlEl, src, st, locked);
      return true;
    }

    if (src.kind === 'stacks' && src.stacks) {
      if (ctrlEl.querySelector('[data-stat-range], [data-stat-num]')) return false;
      var sl = stackLayout(src);
      var optBtns = ctrlEl.querySelectorAll('[data-stack-opt]');
      var stripCnt = 0;
      var keepCnt = 0;
      var badOpt = false;
      optBtns.forEach(function (b) {
        if (b.getAttribute('data-stack-opt') !== src.id) badOpt = true;
        if (b.hasAttribute('data-stack-keep')) keepCnt++;
        else stripCnt++;
      });
      if (badOpt || stripCnt !== (sl.hasStrip ? sl.opts.length : 0) || keepCnt !== (sl.hasInput && sl.hasMax ? 1 : 0)) return false;

      var numEl = ctrlEl.querySelector('[data-stack-num]');
      var deltas = ctrlEl.querySelectorAll('[data-stack-delta]');
      var togEl = ctrlEl.querySelector('[data-toggle-id]');
      var clearEl = ctrlEl.querySelector('[data-stack-clear]');
      var wantClear = false;
      var inputRow = null;
      if (sl.hasInput) {
        if (!numEl || numEl.getAttribute('data-stack-num') !== src.id || deltas.length !== 2) return false;
        if (sl.stk.zeroActive ? (!togEl || clearEl) : Boolean(togEl)) return false;
        wantClear = !sl.stk.zeroActive && sl.sMin > 0 && active;
        if (wantClear && !clearEl) {
          inputRow = numEl.closest('.calc-ctrl-row');
          if (!inputRow) return false;
        }
      } else if (numEl || deltas.length || togEl || clearEl) {
        return false;
      }

      var curVal = st[sKey(src)];
      var shown = active ? Number(curVal) : 0;
      var room = (curMode === 'dr' && src.chestMod && typeof E.modRoom === 'function') ? E.modRoom(data, st, src.id) : Infinity;
      optBtns.forEach(function (b) {
        var bv = Number(b.getAttribute('data-val'));
        var isKeep = b.hasAttribute('data-stack-keep');
        var pressed = active && shown === bv;
        b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        if (!isKeep) b.classList.toggle('is-auto', !pressed && autoOptVal > 0 && bv === autoOptVal);
        b.disabled = locked || (!isKeep && Boolean(src.chestMod) && bv > room);
      });
      if (sl.hasInput) {
        if (numEl.value !== String(shown)) numEl.value = String(shown);
        numEl.disabled = locked;
        deltas.forEach(function (b) { b.disabled = locked; });
        if (sl.stk.zeroActive) {
          togEl.setAttribute('aria-pressed', active ? 'true' : 'false');
          togEl.disabled = locked;
          togEl.textContent = active ? '已启用' : '启用';
        } else if (wantClear && !clearEl) {
          clearEl = document.createElement('button');
          clearEl.type = 'button';
          clearEl.className = 'op is-quiet is-sm';
          clearEl.setAttribute('data-stack-clear', src.id);
          clearEl.textContent = '清除';
          inputRow.appendChild(clearEl);
        } else if (!wantClear && clearEl) {
          clearEl.remove();
        }
      }
      syncModeButtons(ctrlEl, src, st, locked);
      return true;
    }

    if (hasMode) {
      if (ctrlEl.querySelector('[data-stat-range], [data-stat-num], [data-stack-num], [data-stack-opt], [data-stack-delta], [data-toggle-id], [data-stack-clear]')) {
        return false;
      }
      syncModeButtons(ctrlEl, src, st, locked);
      return true;
    }

    return false;
  }

  function setGroupCollapsed(g, isCol) {
    g.isCollapsed = isCol;
    g.sectionEl.classList.toggle('is-collapsed', isCol);
    g.headBtn.setAttribute('aria-expanded', isCol ? 'false' : 'true');
  }

  function patchCardEntry(entry, data, st, rowMap, result, targetId, evalCtx) {
    var src = entry.src;
    var cs = computeCardState(data, st, src, entry.isDeck, rowMap, result, targetId, evalCtx);
    var prev = entry.prev;
    var el = entry.el;

    if (!prev || prev.isExpanded !== cs.isExpanded) el.classList.toggle('is-expanded', cs.isExpanded);
    if (!prev || prev.spanExpanded !== cs.spanExpanded) el.classList.toggle('is-span', cs.spanExpanded);
    if (!prev || prev.clickable !== cs.clickable) {
      el.classList.toggle('is-clickable', cs.clickable);
      if (cs.clickable) {
        el.setAttribute('role', 'button');
        el.setAttribute('tabindex', '0');
        el.setAttribute('aria-pressed', cs.active ? 'true' : 'false');
      } else {
        el.removeAttribute('role'); el.removeAttribute('tabindex'); el.removeAttribute('aria-pressed');
      }
    } else if (cs.clickable && prev.active !== cs.active) {
      el.setAttribute('aria-pressed', cs.active ? 'true' : 'false');
    }
    if (!prev || prev.isOn !== cs.isOn) el.classList.toggle('is-on', cs.isOn);
    if (!prev || prev.locked !== cs.locked) el.classList.toggle('is-locked', cs.locked);
    if (!prev || prev.superseded !== cs.superseded) {
      el.classList.toggle('is-superseded', cs.superseded);
      var headEl = entry.idEl.querySelector('.calc-card-head');
      if (headEl) {
        var supEl = headEl.querySelector('.calc-sup-tag');
        if (cs.superseded && !supEl) {
          supEl = document.createElement('span');
          supEl.className = 'calc-sup-tag';
          supEl.textContent = '已覆盖';
          headEl.appendChild(supEl);
        } else if (!cs.superseded && supEl) {
          supEl.remove();
        }
      }
    }

    if (!prev || prev.metaKey !== cs.metaKey) {
      var metaEl = entry.idEl.querySelector('.calc-meta');
      if (cs.meta) {
        if (!metaEl) { metaEl = document.createElement('span'); entry.idEl.appendChild(metaEl); }
        metaEl.className = cs.meta.cls;
        metaEl.textContent = cs.meta.text;
      } else if (metaEl) metaEl.remove();
    }

    if (!prev || prev.offTarget !== cs.offTarget) entry.badgeEl.classList.toggle('is-off-target', cs.offTarget);
    if (!prev || prev.badgeText !== cs.badgeText) entry.badgeEl.textContent = cs.badgeText;

    if (!prev || prev.showCtrl !== cs.showCtrl || prev.ctrlSig !== cs.ctrlSig) {
      var ctrlEl = el.querySelector('.calc-ctrl');
      if (!cs.showCtrl) {
        if (ctrlEl) ctrlEl.remove();
      } else if (!ctrlEl) {
        var html = renderCardControls(data, st, src, cs.locked, cs.autoOptVal);
        if (html) el.insertAdjacentHTML('beforeend', html);
      } else if (!syncCardControls(ctrlEl, data, st, src, cs.locked, cs.active, cs.autoOptVal)) {
        var act = document.activeElement && ctrlEl.contains(document.activeElement) ? document.activeElement : null;
        var refocusSel = '';
        if (act && act.tagName === 'BUTTON') {
          [['data-mode-btn', 'data-idx'], ['data-stack-opt', 'data-val'], ['data-stack-delta', 'data-delta'], ['data-stat-preset', 'data-val'], ['data-toggle-id', '']].some(function (sp) {
            if (!act.hasAttribute(sp[0])) return false;
            refocusSel = '[' + sp[0] + ']' + (sp[1] ? '[' + sp[1] + '="' + act.getAttribute(sp[1]) + '"]' : '');
            return true;
          });
        }
        ctrlEl.outerHTML = renderCardControls(data, st, src, cs.locked, cs.autoOptVal);
        var nextBtn = refocusSel && el.querySelector('.calc-ctrl ' + refocusSel);
        if (nextBtn && !nextBtn.disabled) nextBtn.focus({ preventScroll: true });
      }
    }

    entry.prev = cs;
  }

  function renderGroups(res) {
    var data = curData();
    var st = curState();
    if (!data || !st) {
      renderedGroupsCache = null;
      groupsEl.innerHTML = ui.loading ? '<div class="calc-loading">正在载入来源列表…</div>' : '';
      return;
    }
    var result = res || computeCurrent();
    var rowMap = getRowMap(result);
    var evalCtx = curMode === 'dr'
      ? (typeof E.makeDRContext === 'function' ? E.makeDRContext(data, st) : null)
      : (typeof E.makeWDContext === 'function' ? E.makeWDContext(data, st) : null);
    var cats = browseCategories(data);
    var activeCat = ui.cat[curMode] || 'all';
    var activeBucket = curMode === 'wd' ? ui.bucket : null;
    var targetId = curMode === 'wd' ? selectedTarget(data, st).id : '';
    var mc = getMatchedSources();
    if (!mc) return;

    var subFacetParts = [];
    for (var fi = 0; fi < cats.length; fi++) {
      var fVal = ui.subFacet[curMode][cats[fi].id];
      if (fVal && fVal !== 'all') subFacetParts.push(cats[fi].id + '=' + fVal);
    }
    var activeIdsStr = activeCat === '__active'
      ? mc.items.filter(function (it) { return E.isActive(it.src, st); }).map(function (it) { return it.src.id; }).join(',')
      : '';
    var structKey = [mc.key, activeCat, subFacetParts.join(','), activeIdsStr].join('\x1f');

    if (renderedGroupsCache && renderedGroupsCache.data === data && renderedGroupsCache.key === structKey) {
      var groupKeys = Object.keys(renderedGroupsCache.groups);
      for (var gi = 0; gi < groupKeys.length; gi++) {
        var g = renderedGroupsCache.groups[groupKeys[gi]];
        var actInGrp = 0;
        for (var li = 0; li < g.list.length; li++) if (E.isActive(g.list[li], st)) actInGrp++;
        var isCol = Boolean(ui.collapsed[curMode][g.catId]) && !ui.query[curMode] && !activeBucket;
        if (isCol !== g.isCollapsed) setGroupCollapsed(g, isCol);
        if (actInGrp !== g.activeInGroup) {
          g.activeInGroup = actInGrp;
          g.countEl.innerHTML = (actInGrp ? '<b>' + actInGrp + '</b> / ' : '') + g.list.length;
        }
      }
      var cachedCards = renderedGroupsCache.cards;
      for (var ci = 0; ci < cachedCards.length; ci++) patchCardEntry(cachedCards[ci], data, st, rowMap, result, targetId, evalCtx);
      return;
    }

    var grouped = Object.create(null);
    for (var mi = 0; mi < mc.items.length; mi++) {
      var item = mc.items[mi];
      var srcItem = item.src;
      if (activeCat === '__active' && !E.isActive(srcItem, st)) continue;
      if (activeCat !== 'all' && activeCat !== '__active' && item.bc !== activeCat) continue;
      (grouped[item.bc] || (grouped[item.bc] = [])).push(srcItem);
    }

    var catMultiSub = getModeMeta(curMode, data).catMultiSub;
    var htmlParts = [];
    var groupSpecs = [];
    var cardSpecs = [];
    var iconIdx = 0;

    cats.forEach(function (cat) {
      var list = grouped[cat.id];
      if (!list || !list.length) return;

      var facetKind = '';
      var facetVals = [];
      var seen = Object.create(null);
      if (cat.id === 'artifact') {
        facetKind = 'artifact';
        list.forEach(function (s) { if (s.artifact && !seen[s.artifact]) { seen[s.artifact] = 1; facetVals.push(s.artifact); } });
      } else if (curMode === 'dr' && (cat.id === 'subclass' || cat.id === 'supers' || cat.id === 'mods')) {
        facetKind = 'element';
        list.forEach(function (s) { if (s.element && !seen[s.element]) { seen[s.element] = 1; facetVals.push(s.element); } });
      }

      var curFacet = ui.subFacet[curMode][cat.id] || 'all';
      if (curFacet !== 'all' && !seen[curFacet]) curFacet = 'all';
      var filtered = curFacet === 'all' ? list : list.filter(function (s) { return s[facetKind] === curFacet; });

      var activeInGroup = 0;
      list.forEach(function (s) { if (E.isActive(s, st)) activeInGroup++; });
      var isCollapsed = Boolean(ui.collapsed[curMode][cat.id]) && !ui.query[curMode] && !activeBucket;

      var subBarHtml = '';
      if (facetVals.length > 1) {
        subBarHtml = '<div class="calc-subbar facet-bar">' +
          '<button type="button" class="toggle" data-subcat="' + esc(cat.id) + '" data-subval="all" aria-pressed="' + (curFacet === 'all' ? 'true' : 'false') + '">全部</button>' +
          facetVals.map(function (fv) {
            var lbl = facetKind === 'element' ? (ELEMENT_NAMES[fv] || fv) : fv;
            var toneStyle = facetKind === 'element' && ELEMENT_VARS[fv] ? ' style="--tone:' + ELEMENT_VARS[fv] + '"' : (facetKind === 'artifact' ? ' style="--tone:var(--c-artifact)"' : '');
            return '<button type="button" class="toggle"' + toneStyle + ' data-subcat="' + esc(cat.id) + '" data-subval="' + esc(fv) + '" aria-pressed="' + (curFacet === fv ? 'true' : 'false') + '">' + esc(lbl) + '</button>';
          }).join('') + '</div>';
      }

      function renderCard(src, isDeck) {
        var cs = computeCardState(data, st, src, isDeck, rowMap, result, targetId, evalCtx);
        cardSpecs.push({ src: src, isDeck: isDeck, prev: cs });

        var cls = 'calc-card'
          + (isDeck ? ' is-deck' : ' is-tile')
          + (cs.isExpanded ? ' is-expanded' : '')
          + (cs.spanExpanded ? ' is-span' : '')
          + (cs.clickable ? ' is-clickable' : '')
          + (cs.isOn ? ' is-on' : '')
          + (cs.locked ? ' is-locked' : '')
          + (cs.superseded ? ' is-superseded' : '');

        var metaHtml = cs.meta ? '<span class="' + cs.meta.cls + '">' + esc(cs.meta.text) + '</span>' : '';
        var ctrlHtml = cs.showCtrl ? renderCardControls(data, st, src, cs.locked, cs.autoOptVal) : '';
        var bTag = '';
        if (curMode === 'wd' && !activeBucket) {
          var bInfo = wdBucketInfo(wdBucketOf(src));
          if (bInfo.tag) bTag = '<span class="calc-btag">' + esc(bInfo.tag) + '</span>';
        }
        var supTag = cs.superseded ? '<span class="calc-sup-tag">已覆盖</span>' : '';

        var eagerIcon = !isCollapsed && Boolean(src.icon) && iconIdx < 12;
        if (!isCollapsed && src.icon) iconIdx++;

        return '<article class="' + cls + '" data-id="' + esc(src.id) + '" data-tone="' + esc(toneOf(src)) + '"' + (cs.clickable ? ' role="button" tabindex="0" aria-pressed="' + (cs.active ? 'true' : 'false') + '"' : '') + '>' +
          '<div class="calc-card-top">' +
            iconHtml(src, 'calc-ico', eagerIcon) +
            '<div class="calc-card-id">' +
              '<span class="calc-card-head"><span class="calc-card-name">' + esc(src.name) + '</span>' + bTag + supTag + '</span>' +
              metaHtml +
            '</div>' +
            '<div class="calc-card-val">' +
              '<span class="calc-val-badge' + (cs.offTarget ? ' is-off-target' : '') + '">' + esc(cs.badgeText) + '</span>' +
              '<button type="button" class="calc-ico-btn calc-info-btn" data-info="' + esc(src.id) + '" aria-label="查看 ' + esc(src.name) + ' 详情">' + ICO_INFO + '</button>' +
            '</div>' +
          '</div>' +
          ctrlHtml +
        '</article>';
      }

      function appendCards(parts, items) {
        var deckList = [];
        var tileList = [];
        items.slice().sort(function (a, b) {
          return (a.ord || 0) - (b.ord || 0);
        }).forEach(function (src) {
          if (isAlwaysOpen(src)) deckList.push(src);
          else tileList.push(src);
        });
        if (deckList.length) {
          deckList.sort(function (a, b) {
            return (a.kind === 'stat' ? 1 : 0) - (b.kind === 'stat' ? 1 : 0) || (a.ord || 0) - (b.ord || 0);
          });
          var deckCls = 'calc-deck' + (deckList.length === 3 ? (' is-trio' + (curMode === 'dr' ? ' is-dr-trio' : '')) : '');
          parts.push('<div class="' + deckCls + '">' + deckList.map(function (s) {
            return renderCard(s, true);
          }).join('') + '</div>');
        }
        if (tileList.length) {
          parts.push('<div class="calc-tiles">' + tileList.map(function (s) { return renderCard(s, false); }).join('') + '</div>');
        }
      }

      var bodyParts = [];
      if (subBarHtml) bodyParts.push(subBarHtml);
      var hasMultiSub = curMode === 'wd' && Boolean(catMultiSub[cat.id]);
      if (hasMultiSub) {
        var subOrder = [];
        var subBuckets = Object.create(null);
        filtered.forEach(function (src) {
          var key = src.sub || '其他';
          if (!subBuckets[key]) { subBuckets[key] = []; subOrder.push(key); }
          subBuckets[key].push(src);
        });
        subOrder.forEach(function (subName, subIdx) {
          var subItems = subBuckets[subName];
          if (!subItems || !subItems.length) return;
          if (!(subIdx === 0 && subItems.length === 1 && subOrder.length > 1)) {
            bodyParts.push('<h3 class="calc-subhead"><span>' + esc(subName) + '</span><span class="calc-subhead-cnt">' + subItems.length + '</span></h3>');
          }
          appendCards(bodyParts, subItems);
        });
      } else {
        appendCards(bodyParts, filtered);
      }

      groupSpecs.push({ catId: cat.id, list: list, activeInGroup: activeInGroup, isCollapsed: isCollapsed });
      htmlParts.push(
        '<section class="calc-group' + (isCollapsed ? ' is-collapsed' : '') + '" data-group="' + esc(cat.id) + '">' +
          '<button type="button" class="calc-group-head" data-collapse="' + esc(cat.id) + '" aria-expanded="' + (!isCollapsed ? 'true' : 'false') + '">' +
            '<span class="calc-group-title">' + esc(cat.name) + '</span>' +
            '<span class="tick-rule calc-group-rule" aria-hidden="true"></span>' +
            '<span class="calc-group-right">' +
              '<span>' + (activeInGroup ? '<b>' + activeInGroup + '</b> / ' : '') + list.length + '</span>' +
              ICO_CHEV +
            '</span>' +
          '</button>' +
          '<div class="calc-group-body">' + bodyParts.join('') + '</div>' +
        '</section>'
      );
    });

    if (htmlParts.length) {
      groupsEl.innerHTML = htmlParts.join('');
    } else {
      var hasSubFacet = Object.keys(ui.subFacet[curMode]).some(function (k) {
        var v = ui.subFacet[curMode][k];
        return Boolean(v && v !== 'all');
      });
      var otherFilters = Boolean(ui.query[curMode] || ui.cls !== 'all' || activeBucket || hasSubFacet);
      var hasFilter = otherFilters || activeCat !== 'all';
      var emptyMsg = activeCat === '__active' && !otherFilters ? '当前尚未启用任何来源。' : '没有符合当前筛选条件的条目。';
      groupsEl.innerHTML =
        '<div class="tool-empty calc-empty">' +
          '<p>' + emptyMsg + '</p>' +
          (hasFilter ? '<button type="button" class="op" data-clear-filters>清空筛选</button>' : '') +
        '</div>';
    }

    var groupNodes = groupsEl.querySelectorAll('.calc-group');
    var groupsMap = Object.create(null);
    for (var gni = 0; gni < groupSpecs.length && gni < groupNodes.length; gni++) {
      var gs = groupSpecs[gni];
      gs.sectionEl = groupNodes[gni];
      gs.headBtn = gs.sectionEl.querySelector('.calc-group-head');
      gs.countEl = gs.sectionEl.querySelector('.calc-group-right > span');
      groupsMap[gs.catId] = gs;
    }

    var cardNodes = groupsEl.querySelectorAll('.calc-card');
    var cardById = Object.create(null);
    for (var cni = 0; cni < cardSpecs.length && cni < cardNodes.length; cni++) {
      var sp = cardSpecs[cni];
      sp.el = cardNodes[cni];
      sp.idEl = sp.el.querySelector('.calc-card-id');
      sp.badgeEl = sp.el.querySelector('.calc-val-badge');
      cardById[sp.src.id] = sp;
    }

    renderedGroupsCache = { data: data, key: structKey, groups: groupsMap, cards: cardSpecs, cardById: cardById };
  }

  function renderAll() {
    ui.hoverId = null;
    updateModeButtons();
    renderBanners();
    renderClassBar();
    var res = computeCurrent();
    renderSide(res);
    renderCatBar();
    renderGroups(res);
  }

  function openDetailDialog(srcId) {
    var data = curData();
    var st = curState();
    if (!data || !st || !dialogEl) return;
    var src = findSource(data, srcId);
    if (!src) return;

    var browseName = src.sub || '';
    var cats = browseCategories(data);
    var bc = browseCatOf(src);
    cats.forEach(function (c) { if (c.id === bc) browseName = c.name; });
    var bucketName = curMode === 'wd' ? wdBucketInfo(wdBucketOf(src)).name : '';
    var res = computeCurrent();
    var row = getRowMap(res)[src.id] || null;
    var badgeText = formatCardBadge(data, st, src, row);
    var active = E.isActive(src, st);
    var lockInfo = getLockInfo(data, st, src, row, res);

    var subLine = [src.en, browseName, bucketName].filter(Boolean).join(' · ');
    var capParts = [];
    if (src.artifact) capParts.push('神器：' + src.artifact + '（跨神器互斥）');
    if (src.chestMod) capParts.push('胸甲抗性模组（上限 3 槽）');
    if (src.setPieces) capParts.push('护甲套装 ' + src.setPieces + ' 件（总上限 5 件）');
    var capHtml = capParts.length
      ? '<div class="calc-dlg-cap' + (src.artifact ? ' is-art' : '') + '">' + esc(capParts.join(' · ')) + '</div>'
      : '';

    var toggleBtnHtml = (src.kind === 'toggle' || src.kind === 'stacks') && !lockInfo.locked
      ? '<button type="button" class="op' + (active ? '' : ' is-primary') + '" data-dlg-toggle="' + esc(src.id) + '">' + (active ? '取消启用' : '启用来源') + '</button>'
      : '';

    dialogEl.setAttribute('data-tone', toneOf(src));
    dialogEl.innerHTML =
      '<div class="calc-dlg-head calc-dlg-tone" data-tone="' + esc(toneOf(src)) + '">' +
        iconHtml(src, 'calc-dlg-ico', true) +
        '<div class="calc-dlg-titles">' +
          '<h2 id="calc-dlg-h" class="calc-dlg-title">' + esc(src.name) + '</h2>' +
          (subLine ? '<div class="calc-dlg-en">' + esc(subLine) + '</div>' : '') +
        '</div>' +
        '<span class="calc-dlg-val' + (active ? ' is-on' : '') + '">' + esc(badgeText) + '</span>' +
        '<button type="button" class="icon-x calc-dlg-close" data-dlg-close aria-label="关闭详情">' + ICO_CLOSE + '</button>' +
      '</div>' +
      '<div class="ss-dlg-body calc-dlg-body">' +
        capHtml +
        (src.info ? '<div class="calc-dlg-p">' + src.info + '</div>' : '') +
      '</div>' +
      '<div class="ss-dlg-ft calc-dlg-foot">' +
        (src.href ? '<a class="op" href="' + esc(src.href) + '">查看站内资料</a>' : '<span></span>') +
        '<div class="calc-dlg-foot-r">' + toggleBtnHtml + '<button type="button" class="op is-quiet" data-dlg-close>关闭</button></div>' +
      '</div>';

    dialogEl.setAttribute('aria-labelledby', 'calc-dlg-h');
    dialogEl.setAttribute('tabindex', '-1');
    var closeBtns = dialogEl.querySelectorAll('[data-dlg-close]');
    for (var j = 0; j < closeBtns.length; j++) closeBtns[j].addEventListener('click', function () { dialogEl.close(); });
    var tBtn = dialogEl.querySelector('[data-dlg-toggle]');
    if (tBtn) {
      tBtn.addEventListener('click', function () {
        toggleSource(src.id);
        dialogEl.close();
      });
    }
    if (typeof dialogEl.showModal === 'function') {
      dialogEl.showModal();
      dialogEl.focus({ preventScroll: true });
    } else {
      dialogEl.setAttribute('open', 'open');
    }
  }

  function cancelHoverRaf() {
    if (hoverRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(hoverRaf);
    hoverRaf = 0;
    pendingHoverId = null;
  }

  function commitState(nextState, skipGroups) {
    var data = curData();
    if (!data) return null;
    cancelHoverRaf();
    ui.hoverId = null;
    states[curMode] = E.sanitizeState(data, nextState);
    syncUrl();
    updateModeButtons();
    var res = computeCurrent();
    renderSide(res);
    renderCatBar();
    if (!skipGroups) renderGroups(res);
    return res;
  }

  function removeSource(srcId) {
    var data = curData();
    var st = curState();
    var src = findSource(data, srcId);
    if (!src || !st) return;
    var next = Object.assign({}, st);
    delete next[sKey(src)];
    commitState(next, false);
  }

  function jumpToSource(srcId) {
    var data = curData();
    var src = findSource(data, srcId);
    if (!src) return;
    var bc = browseCatOf(src);
    if (curMode === 'wd' && ui.bucket && wdBucketOf(src) !== ui.bucket) {
      ui.bucket = null;
    }
    if (ui.cat[curMode] !== 'all' && ui.cat[curMode] !== bc) {
      ui.cat[curMode] = 'all';
    }
    if (ui.collapsed[curMode][bc]) {
      ui.collapsed[curMode][bc] = false;
    }
    renderCatBar();
    renderGroups();
    var card = groupsEl.querySelector('.calc-card[data-id="' + srcId + '"]');
    if (!card) {
      cancelSearchSchedule();
      ui.query[curMode] = '';
      ui.cls = 'all';
      if (ui.subFacet && ui.subFacet[curMode]) ui.subFacet[curMode][bc] = 'all';
      if (searchInputEl) searchInputEl.value = '';
      if (searchClearEl) searchClearEl.hidden = true;
      renderClassBar();
      renderCatBar();
      renderGroups();
      card = groupsEl.querySelector('.calc-card[data-id="' + srcId + '"]');
    }
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('is-flash');
      setTimeout(function () { card.classList.remove('is-flash'); }, 900);
    }
  }

  function buildToggledState(data, st, src) {
    var next = Object.assign({}, st);
    var sk = sKey(src);
    if (src.kind === 'stacks' && src.stacks) {
      if (src.stacks.zeroActive) {
        next[sk] = E.isActive(src, st) ? null : (src.stacks.initial || 0);
      } else if (E.isActive(src, st)) {
        next[sk] = 0;
      } else {
        var defV = defaultStackOf(data, st, src);
        if (defV <= 0) return null;
        next[sk] = defV;
      }
    } else {
      next[sk] = !E.isActive(src, st);
    }
    return next;
  }

  function toggleSource(srcId) {
    var data = curData();
    var st = curState();
    if (!data || !st) return;
    var src = findSource(data, srcId);
    if (!src) return;
    if (E.artifactLocked(data, st, src)) return;
    var next = buildToggledState(data, st, src);
    if (!next) return;
    commitState(next, false);
  }

  function clearHoverPreview() {
    ui.hoverId = null;
    if (!sideEl) return;
    var hero = sideEl.querySelector('.calc-hero');
    var slot = sideEl.querySelector('.calc-hero-preview');
    if (hero) hero.classList.remove('has-preview');
    if (slot) {
      slot.className = 'calc-hero-preview';
      slot.innerHTML = '';
    }
  }

  function applyHoverPreview(srcId) {
    if (ui.hoverId === srcId) return;
    var data = curData();
    var st = curState();
    if (!data || !st || !sideEl) return;
    var src = findSource(data, srcId);
    if (!src || (src.kind !== 'toggle' && src.kind !== 'stacks')) { clearHoverPreview(); return; }
    var curRes = computeCurrent();
    var curRow = getRowMap(curRes)[src.id] || null;
    var lockInfo = getLockInfo(data, st, src, curRow, curRes);
    if (lockInfo.locked) { clearHoverPreview(); return; }

    var next = buildToggledState(data, st, src);
    if (!next) { clearHoverPreview(); return; }
    var wasOn = E.isActive(src, st);
    var simRes = curMode === 'dr' ? E.computeDR(data, next) : E.computeWD(data, next);
    var simRow = getRowMap(simRes)[src.id] || null;
    var hero = sideEl.querySelector('.calc-hero');
    var slot = sideEl.querySelector('.calc-hero-preview');
    if (!hero || !slot) return;

    ui.hoverId = srcId;
    var html = '';
    var toneCls = '';
    if (curMode === 'wd') {
      var promoted = selectedTarget(data, st);
      var curM = ((curRes.perTarget && curRes.perTarget[promoted.id]) || { multiplier: 1 }).multiplier;
      var simT = (simRes.perTarget && simRes.perTarget[promoted.id]) || { multiplier: 1, increase: 0 };
      var relDelta = curM > 0 ? (simT.multiplier / curM - 1) : 0;
      if (!wasOn && simRow && simRow.superseded) {
        var win = findWinnerName(simRes, simRow);
        toneCls = ' is-warn';
        html = '将被 <b>' + esc(win || '同桶更高项') + '</b> 覆盖（+0%）';
      } else if (Math.abs(relDelta) < 0.0005) {
        toneCls = ' is-muted';
        html = (wasOn ? '移除' : '启用') + '后对「' + esc(promoted.short || promoted.name) + '」无变化（+0%）';
      } else {
        toneCls = relDelta > 0 ? ' is-up' : ' is-down';
        html = (wasOn ? '移除' : '启用') + ' → <b>' + esc(fmtPct(simT.increase, true)) + '</b> · <b>' + esc(fmtPct(relDelta, true)) + '</b>';
      }
    } else {
      var drDiff = (simRes.totalDR || 0) - (curRes.totalDR || 0);
      var curEhp = (curRes.ehp && curRes.ehp.total) || 0;
      var simEhp = (simRes.ehp && simRes.ehp.total) || 0;
      var ehpDiff = (Number.isFinite(simEhp) && Number.isFinite(curEhp)) ? (simEhp - curEhp) : null;
      if (!wasOn && simRow && simRow.superseded) {
        toneCls = ' is-warn';
        html = '将被更高元素胸甲模组覆盖（+0%）';
      } else if (Math.abs(drDiff) < 0.0005 && (ehpDiff === null || Math.abs(ehpDiff) < 0.5)) {
        toneCls = ' is-muted';
        html = (wasOn ? '移除' : '启用') + '后抗性与 EHP 无变化';
      } else {
        var better = drDiff > 0.0005 || (ehpDiff !== null && ehpDiff > 0.5) || (!Number.isFinite(simEhp) && Number.isFinite(curEhp));
        toneCls = better ? ' is-up' : ' is-down';
        var ehpPart = ehpDiff === null
          ? (!Number.isFinite(simEhp) ? ' · EHP → ∞' : '')
          : (' · EHP ' + (ehpDiff >= 0 ? '+' : '') + fmtNum(ehpDiff));
        html = (wasOn ? '移除' : '启用') + ' → <b>' + esc(fmtPct(simRes.totalDR || 0, false)) + '</b>' + esc(ehpPart);
      }
    }
    slot.className = 'calc-hero-preview' + toneCls;
    slot.innerHTML = html;
    hero.classList.add('has-preview');
  }

  function updateStatLive(srcId, rawVal, inputSource) {
    var data = curData();
    var st = curState();
    var src = findSource(data, srcId);
    if (!data || !st || !src) return;
    var inp = (src.stat && src.stat.input) || { min: 0, max: 200 };
    var min = inp.min !== undefined ? inp.min : 0;
    var max = inp.max !== undefined ? inp.max : 200;
    var n = Math.max(min, Math.min(max, Number(rawVal) || 0));

    var next = Object.assign({}, st);
    next[sKey(src)] = n;
    ui.liveStatId = srcId;
    var res = commitState(next, true);

    var cachedEntry = renderedGroupsCache && renderedGroupsCache.cardById[srcId];
    if (cachedEntry) cachedEntry.prev = null;
    var card = cachedEntry ? cachedEntry.el : groupsEl.querySelector('.calc-card[data-id="' + srcId + '"]');
    if (card) {
      syncStatDom(card, n, min, max, false, inputSource);
      var badge = cachedEntry ? cachedEntry.badgeEl : card.querySelector('.calc-val-badge');
      if (badge) badge.textContent = formatCardBadge(data, curState(), src, getRowMap(res)[src.id] || null);
      card.classList.toggle('is-on', E.isActive(src, curState()));
    }
  }

  function endStatLive() {
    if (!ui.liveStatId) return;
    ui.liveStatId = null;
    var res = computeCurrent();
    renderSide(res);
    renderGroups(res);
  }

  function commitStackNum(inputEl, finalize) {
    if (!inputEl || (finalize && !inputEl.isConnected)) return;
    var src = findSource(curData(), inputEl.getAttribute('data-stack-num'));
    if (!src || !src.stacks) return;
    var stk = src.stacks;
    var si = stk.input || {};
    var sMin = si.min !== undefined ? si.min : (stk.zeroActive ? 0 : 1);
    var sMax = (typeof si.max === 'number' && Number.isFinite(si.max)) ? si.max : Infinity;
    var st = curState();
    var sk = sKey(src);
    var curActive = E.isActive(src, st);
    var curShown = curActive ? Number(st[sk]) : 0;
    var raw = String(inputEl.value || '').trim();
    var cachedStk = renderedGroupsCache && renderedGroupsCache.cardById[src.id];

    if (!finalize) {
      if (!raw) return;
      var num = Number(raw);
      if (!Number.isFinite(num) || (stk.zeroActive ? num < 0 : num <= 0)) return;
      var next = Object.assign({}, st);
      next[sk] = Math.max(sMin, Math.min(sMax, Math.round(num)));
      var liveRes = commitState(next, true);
      if (cachedStk) cachedStk.prev = null;
      var badge = cachedStk ? cachedStk.badgeEl : (groupsEl ? groupsEl.querySelector('.calc-card[data-id="' + src.id + '"] .calc-val-badge') : null);
      if (badge) {
        var liveRow = getRowMap(liveRes)[src.id];
        badge.textContent = formatCardBadge(curData(), curState(), src, liveRow);
      }
      return;
    }

    if (!raw || !Number.isFinite(Number(raw))) {
      inputEl.value = String(curShown);
      if (cachedStk && !cachedStk.prev) renderGroups();
      return;
    }
    var nFinal = Number(raw);
    var nextVal = (!stk.zeroActive && nFinal <= 0) ? 0 : Math.max(sMin, Math.min(sMax, Math.round(nFinal)));
    if (nextVal === curShown) {
      if (inputEl.value !== String(curShown)) inputEl.value = String(curShown);
      if (cachedStk && !cachedStk.prev) renderGroups();
      return;
    }
    var nextFinal = Object.assign({}, st);
    nextFinal[sk] = nextVal;
    inputEl.value = String(nextVal);
    commitState(nextFinal, false);
  }

  function clearFilters() {
    cancelSearchSchedule();
    ui.query[curMode] = '';
    ui.cls = 'all';
    ui.cat[curMode] = 'all';
    if (curMode === 'wd') ui.bucket = null;
    ui.subFacet[curMode] = {};
    if (searchInputEl) searchInputEl.value = '';
    if (searchClearEl) searchClearEl.hidden = true;
    renderClassBar();
    renderSide(computeCurrent());
    renderCatBar();
    renderGroups();
  }

  function resetCurrentMode() {
    var data = curData();
    if (!data) { switchMode(curMode); return; }
    states[curMode] = E.defaults(data);
    ui.error = null;
    syncUrl();
    renderAll();
  }

  function loadIconImage(src) {
    return new Promise(function (resolve) {
      if (!src || !src.icon) { resolve(null); return; }
      var imgs = appEl ? appEl.querySelectorAll('img') : [];
      for (var i = 0; i < imgs.length; i++) {
        var el = imgs[i];
        var psrc = el.getAttribute('data-pack-src') || el.getAttribute('src') || '';
        if (psrc.indexOf(src.icon) >= 0 && el.complete && el.naturalWidth > 0) {
          resolve(el);
          return;
        }
      }
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = '../' + src.icon;
    });
  }

  function renderCalcCard(mode, data, st, res, baseModel, opts, studio) {
    var includeMuted = !opts || opts.includeMuted !== false;
    var groups = includeMuted
      ? baseModel.groups
      : baseModel.groups
          .map(function (g) {
            return {
              name: g.name,
              multStr: g.multStr,
              items: g.items.filter(function (it) { return !it.muted; })
            };
          })
          .filter(function (g) { return g.items.length > 0; });
    var model = {
      effCount: baseModel.effCount,
      mutedCount: includeMuted ? baseModel.mutedCount : 0,
      groups: groups
    };

    var allItems = [];
    model.groups.forEach(function (g) {
      g.items.forEach(function (it) { allItems.push(it); });
    });

    return Promise.all(allItems.map(function (it) { return loadIconImage(it.src); })).then(function (loadedImgs) {
      var imgMap = new Map();
      allItems.forEach(function (it, idx) { imgMap.set(it, loadedImgs[idx]); });

      var W = 760;
      var PAD = 28;
      var DPR = 2;
      var INNER = W - PAD * 2;
      var rootCs = getComputedStyle(document.documentElement);
      function cssTok(name) {
        var v = rootCs.getPropertyValue(name).trim();
        if (!v) throw new Error('缺少 CSS 令牌：' + name);
        return v;
      }
      var C_WELL = cssTok('--surf-well');
      var C_S1 = cssTok('--surf-1');
      var C_S2 = cssTok('--surf-2');
      var C_S3 = cssTok('--surf-3');
      var C_BONE = cssTok('--bone');
      var C_PROSE = cssTok('--text-prose');
      var C_DIM = cssTok('--bone-dim');
      var C_EXO = cssTok('--c-exotic');
      var C_STRAND = cssTok('--c-strand');
      var boneRgb = [1, 3, 5].map(function (i) { return parseInt(C_BONE.slice(i, i + 2), 16); }).join(',');
      function boneA(a) { return 'rgba(' + boneRgb + ', ' + a + ')'; }
      var TONE_HEX = {
        void: cssTok('--c-void'), solar: cssTok('--c-solar'), arc: cssTok('--c-arc'), stasis: cssTok('--c-stasis'),
        strand: C_STRAND, prismatic: cssTok('--c-prism'), exotic: C_EXO, legend: cssTok('--c-legend'),
        artifact: cssTok('--c-artifact'), set: C_STRAND, mod: cssTok('--c-charge'), enemy: cssTok('--c-enemy'), neutral: C_BONE
      };
      function rrect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
      }
      var truncText = studio.truncText;

      var heroH = mode === 'wd' ? 172 : 124;
      var groupsH = 0;
      model.groups.forEach(function (g) {
        var cols = g.items.length > 1 ? 2 : 1;
        var rowsN = Math.ceil(g.items.length / cols);
        groupsH += 34 + rowsN * 54 + 10 + 12;
      });
      var H = 56 + heroH + 20 + groupsH + 34;

      var canvas = document.createElement('canvas');
      canvas.width = W * DPR;
      canvas.height = H * DPR;
      var ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建 2D 画布上下文');
      ctx.scale(DPR, DPR);

      var bgGrad = ctx.createLinearGradient(0, 0, 0, H);
      bgGrad.addColorStop(0, C_S1);
      bgGrad.addColorStop(1, C_WELL);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = boneA(0.12);
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, W - 1, H - 1);

      var topGrad = ctx.createLinearGradient(0, 0, W, 0);
      topGrad.addColorStop(0, boneA(0.04));
      topGrad.addColorStop(0.5, boneA(0.22));
      topGrad.addColorStop(1, boneA(0.04));
      ctx.fillStyle = topGrad;
      ctx.fillRect(1, 1, W - 2, 2);

      ctx.fillStyle = C_BONE;
      ctx.font = '600 12px "Chakra Petch", sans-serif';
      ctx.fillText('◆  STARSIDE', PAD, 34);
      ctx.fillStyle = C_DIM;
      ctx.font = '400 12px "Noto Sans SC", sans-serif';
      ctx.fillText('增伤与减伤计算器', PAD + 92, 34);

      var modeTxt = (mode === 'wd' ? '武器增伤 & 易伤' : '伤害抗性 & 有效生命') +
        ' · 生效 ' + model.effCount + ' 项' + (model.mutedCount ? (' / ' + model.mutedCount + ' 未计入') : '');
      ctx.fillStyle = C_DIM;
      ctx.font = '500 12px "Noto Sans SC", sans-serif';
      ctx.fillText(modeTxt, W - PAD - ctx.measureText(modeTxt).width, 34);

      var heroY = 52;
      rrect(ctx, PAD, heroY, INNER, heroH, 8);
      ctx.fillStyle = C_S2;
      ctx.fill();
      ctx.strokeStyle = boneA(0.1);
      ctx.stroke();

      if (mode === 'wd') {
        var tObj = selectedTarget(data, st);
        var targetId = tObj.id;
        var tRes = (res.perTarget && res.perTarget[targetId]) || { increase: 0 };

        ctx.fillStyle = C_EXO;
        ctx.fillRect(PAD + 20, heroY + 20, 6, 6);
        ctx.fillStyle = C_DIM;
        ctx.font = '500 13px "Noto Sans SC", sans-serif';
        ctx.fillText(tObj.short + (st.__enhanced ? ' · 强化 Perk' : ''), PAD + 32, heroY + 27);

        ctx.fillStyle = C_BONE;
        ctx.font = '700 46px "Chakra Petch", sans-serif';
        var mainPct = fmtPct(tRes.increase, true);
        ctx.fillText(mainPct, PAD + 20, heroY + 82);
        var mainW = ctx.measureText(mainPct).width;
        ctx.fillStyle = C_DIM;
        ctx.font = '600 20px "Chakra Petch", sans-serif';
        ctx.fillText('×' + (1 + (tRes.increase || 0)).toFixed(2), PAD + 32 + mainW, heroY + 78);

        var multMap = computeWDBuckets(res, targetId);
        var hasAct = Math.abs((multMap.activity || 1) - 1) > 0.0005;
        var bList = hasAct ? WD_BUCKETS : WD_BUCKETS.slice(0, 4);
        var colsB = hasAct ? 3 : 2;
        var cellWB = hasAct ? 102 : 128;
        var gapXB = hasAct ? 108 : 136;
        var bx0 = PAD + INNER - (colsB * gapXB) + (gapXB - cellWB) - 16;
        var by0 = heroY + 14;
        bList.forEach(function (b, i) {
          var col = i % colsB;
          var row = Math.floor(i / colsB);
          var x = bx0 + col * gapXB;
          var y = by0 + row * 44;
          var mv = multMap[b.id] || 1;
          var activeB = Math.abs(mv - 1) > 0.0005;
          rrect(ctx, x, y, cellWB, 36, 6);
          ctx.fillStyle = activeB ? boneA(0.05) : 'rgba(255, 255, 255, 0.015)';
          ctx.fill();
          ctx.strokeStyle = activeB ? boneA(0.12) : 'rgba(255, 255, 255, 0.05)';
          ctx.stroke();
          ctx.fillStyle = activeB ? C_PROSE : C_DIM;
          ctx.font = '500 12px "Noto Sans SC", sans-serif';
          ctx.fillText(b.name, x + 8, y + 22);
          var mStr = '×' + mv.toFixed(2);
          ctx.fillStyle = activeB ? C_BONE : C_DIM;
          ctx.font = '600 13px "Chakra Petch", sans-serif';
          ctx.fillText(mStr, x + cellWB - 8 - ctx.measureText(mStr).width, y + 22);
        });

        var stripY = heroY + 112;
        ctx.strokeStyle = boneA(0.08);
        ctx.beginPath();
        ctx.moveTo(PAD, stripY);
        ctx.lineTo(PAD + INNER, stripY);
        ctx.stroke();

        var keyTargets = (data.targets || []).filter(function (t) {
          return t.id !== 'vehicle' && t.id !== 'shield';
        }).slice(0, 5);
        var tw = INNER / Math.max(1, keyTargets.length);
        keyTargets.forEach(function (t, i) {
          var tx = PAD + i * tw;
          if (i > 0) {
            ctx.beginPath();
            ctx.moveTo(tx, stripY);
            ctx.lineTo(tx, heroY + heroH);
            ctx.stroke();
          }
          var tr = (res.perTarget && res.perTarget[t.id]) || { increase: 0 };
          ctx.fillStyle = t.id === targetId ? C_EXO : C_DIM;
          ctx.font = '500 12px "Noto Sans SC", sans-serif';
          ctx.fillText(t.short, tx + 14, stripY + 22);
          ctx.fillStyle = C_BONE;
          ctx.font = '600 16px "Chakra Petch", sans-serif';
          ctx.fillText(fmtPct(tr.increase, true), tx + 14, stripY + 44);
        });
      } else {
        var ehpObj = res.ehp || { health: 70, shields: 130, overshield: 0, total: 200 };
        var hasEnv = hasDREnv(st);
        ctx.fillStyle = C_DIM;
        ctx.font = '500 13px "Noto Sans SC", sans-serif';
        ctx.fillText(hasEnv ? ('综合伤害抗性（等效 ' + fmtPct(res.effectiveDR || 0, false) + '）') : '综合伤害抗性 & 有效生命（EHP）', PAD + 20, heroY + 27);
        ctx.fillStyle = C_BONE;
        ctx.font = '700 46px "Chakra Petch", sans-serif';
        ctx.fillText(fmtPct(res.totalDR || 0, false), PAD + 20, heroY + 82);
        var ehpTxt = 'EHP ' + fmtNum(ehpObj.total);
        ctx.fillStyle = C_STRAND;
        ctx.font = '700 20px "Chakra Petch", sans-serif';
        ctx.fillText(ehpTxt, PAD + INNER - 20 - ctx.measureText(ehpTxt).width, heroY + 76);
        ctx.fillStyle = C_DIM;
        ctx.font = '400 12px "Noto Sans SC", sans-serif';
        ctx.fillText('生命 ' + fmtNum(ehpObj.health) + '  ·  护盾 ' + fmtNum(ehpObj.shields) + '  ·  覆盖护盾 ' + fmtNum(ehpObj.overshield), PAD + 20, heroY + 108);
      }

      var y = heroY + heroH + 18;
      model.groups.forEach(function (g) {
        var cols = g.items.length > 1 ? 2 : 1;
        var rowsN = Math.ceil(g.items.length / cols);
        var boxH = 34 + rowsN * 54 + 10;

        rrect(ctx, PAD, y, INNER, boxH, 8);
        ctx.fillStyle = C_S1;
        ctx.fill();
        ctx.strokeStyle = boneA(0.09);
        ctx.stroke();

        ctx.fillStyle = C_PROSE;
        ctx.font = '600 12px "Noto Sans SC", sans-serif';
        ctx.fillText(g.name, PAD + 14, y + 22);
        if (g.multStr) {
          ctx.fillStyle = C_BONE;
          ctx.font = '600 13px "Chakra Petch", sans-serif';
          ctx.fillText(g.multStr, PAD + INNER - 14 - ctx.measureText(g.multStr).width, y + 22);
        }
        ctx.strokeStyle = boneA(0.07);
        ctx.beginPath();
        ctx.moveTo(PAD, y + 32);
        ctx.lineTo(PAD + INNER, y + 32);
        ctx.stroke();

        var cellW = (INNER - 24 - (cols - 1) * 10) / cols;
        g.items.forEach(function (it, idx) {
          var c = idx % cols;
          var r = Math.floor(idx / cols);
          var cx = PAD + 12 + c * (cellW + 10);
          var cy = y + 40 + r * 54;
          var toneCol = it.muted ? C_DIM : (TONE_HEX[it.tone] || C_BONE);

          rrect(ctx, cx, cy, cellW, 46, 6);
          ctx.fillStyle = it.muted ? 'rgba(255, 255, 255, 0.015)' : 'rgba(255, 255, 255, 0.035)';
          ctx.fill();
          ctx.strokeStyle = it.muted ? 'rgba(255, 255, 255, 0.04)' : boneA(0.08);
          ctx.stroke();

          ctx.fillStyle = toneCol;
          ctx.fillRect(cx, cy + 8, 3, 30);

          var ix = cx + 11;
          var iy = cy + 7;
          var img = imgMap.get(it);
          ctx.save();
          rrect(ctx, ix, iy, 32, 32, 4);
          ctx.clip();
          if (img) {
            if (it.muted) ctx.globalAlpha = 0.45;
            ctx.drawImage(img, ix, iy, 32, 32);
            ctx.globalAlpha = 1;
          } else {
            ctx.fillStyle = C_S3;
            ctx.fillRect(ix, iy, 32, 32);
          }
          ctx.restore();
          rrect(ctx, ix, iy, 32, 32, 4);
          ctx.strokeStyle = boneA(0.14);
          ctx.stroke();

          ctx.fillStyle = toneCol;
          ctx.font = '600 14px "Chakra Petch", sans-serif';
          var vw = ctx.measureText(it.valStr).width;
          var vx = cx + cellW - 12 - vw;
          ctx.fillText(it.valStr, vx, cy + 28);
          if (it.muted) {
            ctx.strokeStyle = C_DIM;
            ctx.beginPath();
            ctx.moveTo(vx, cy + 23);
            ctx.lineTo(vx + vw, cy + 23);
            ctx.stroke();
          }

          var textX = ix + 42;
          var maxTextW = Math.max(40, vx - textX - 10);
          var subTxt = it.tag || '';
          ctx.fillStyle = it.muted ? C_DIM : C_BONE;
          ctx.font = '600 13px "Noto Sans SC", sans-serif';
          ctx.fillText(truncText(ctx, it.row.name, maxTextW), textX, subTxt ? (cy + 20) : (cy + 28));

          if (subTxt) {
            ctx.fillStyle = C_DIM;
            ctx.font = '400 12px "Noto Sans SC", sans-serif';
            ctx.fillText(truncText(ctx, subTxt, maxTextW), textX, cy + 36);
          }
        });

        y += boxH + 12;
      });

      ctx.fillStyle = C_DIM;
      ctx.font = '600 12px "Chakra Petch", sans-serif';
      ctx.fillText('starside.work/calc', PAD, H - 14);

      return studio.canvasToBlob(canvas, 'image/png').then(function (blob) {
        return { blob: blob, width: W * DPR, height: H * DPR };
      });
    });
  }

  function exportResultCard(btn) {
    var mode = curMode;
    var data = curData();
    var st = curState();
    if (!data || !st) return;
    var res = mode === 'dr' ? E.computeDR(data, st) : E.computeWD(data, st);
    var baseModel = buildLedgerModel(data, res);

    void import('../assets/img-studio.js').then(function (studio) {
      studio.open({
        title: mode === 'wd' ? '武器增伤结果图' : '伤害抗性结果图',
        controls: baseModel.mutedCount > 0
          ? [{ id: 'includeMuted', type: 'toggle', label: '含未计入项', default: true }]
          : [],
        filename: function (opts) {
          return 'starside-calc-' + mode + (opts && opts.includeMuted === false ? '-仅生效' : '');
        },
        render: function (opts) {
          return renderCalcCard(mode, data, st, res, baseModel, opts, studio);
        }
      });
    }).catch(function (err) {
      if (!btn) return;
      btn.textContent = '加载失败';
      clearTimeout(ui.copiedTimer);
      ui.copiedTimer = setTimeout(function () { btn.textContent = '导出图片'; }, 1800);
      console.error(err);
    });
  }

  function switchMode(mode, initial) {
    if (mode !== 'wd' && mode !== 'dr') return;
    if (mode === curMode && (ui.loading || payloads[mode])) return;
    var request = ++modeRequests[mode];
    cancelSearchSchedule();
    curMode = mode;
    if (searchInputEl) {
      searchInputEl.value = ui.query[curMode] || '';
      if (searchClearEl) searchClearEl.hidden = !ui.query[curMode];
    }
    ui.error = null;
    ui.loading = !payloads[mode];
    if (ui.loading) renderAll();
    loadModePayload(mode, request).then(function () {
      if (mode !== curMode || request !== modeRequests[mode]) return;
      ui.loading = false;
      if (pendingShare && pendingShare.mode === mode) {
        ui.error = pendingShare.error;
        pendingShare = null;
      }
      if (!initial) syncUrl();
      renderAll();
    }, function (err) {
      if (mode !== curMode || request !== modeRequests[mode]) return;
      ui.loading = false;
      ui.error = {
        title: '数据载入失败',
        detail: (err && err.message) ? err.message : '网络请求异常，请稍后重试。',
        retry: function () { switchMode(mode, initial); }
      };
      renderAll();
    });
  }

  function runBuildImport(fromParam, miRaw) {
    var parts = String(fromParam).split('/');
    var season = parts[0];
    var slug = parts.slice(1).join('/');
    var mi = miRaw !== null && miRaw !== '' ? Number(miRaw) : 0;
    var shardVer = SHARDS[season] || '';
    if (!season || !slug || isNaN(mi) || mi < 0) {
      var badMode = curMode;
      var badReq = ++modeRequests[badMode];
      ui.error = { title: '配装导入参数无效', detail: '无法解析配装标识：' + fromParam, reset: true };
      ui.loading = !payloads[badMode];
      renderAll();
      return loadModePayload(badMode, badReq).then(function () {
        if (badMode !== curMode || badReq !== modeRequests[badMode]) return;
        ui.loading = false;
        renderAll();
      }, function (err) {
        if (badMode !== curMode || badReq !== modeRequests[badMode]) return;
        ui.loading = false;
        ui.error = {
          title: '数据载入失败',
          detail: (err && err.message) ? err.message : '网络请求异常，请稍后重试。',
          retry: function () { runBuildImport(fromParam, miRaw); }
        };
        renderAll();
      });
    }
    var importMode = curMode;
    var drReq = ++modeRequests.dr;
    var wdReq = ++modeRequests.wd;
    ui.loading = true;
    renderAll();
    var shardUrl = '../builds/shards/' + encodeURIComponent(season) + '.json.gz';
    return Promise.all([
      BOOT.load(shardUrl, shardVer, { cache: 'starside-builds-v1', strict: true }),
      loadModePayload('dr', drReq),
      loadModePayload('wd', wdReq)
    ]).then(function (arr) {
      if (curMode !== importMode || drReq !== modeRequests.dr || wdReq !== modeRequests.wd) return;
      ui.loading = false;
      var imported = E.importBuild(arr[0], slug, mi, arr[1], arr[2]);
      if (!imported || !imported.ok) {
        var code = (imported && imported.error) || 'BUILD_NOT_FOUND';
        ui.error = {
          title: code === 'MEMBER_OUT_OF_RANGE' ? '配装合集成员序号越界' : '未找到对应配装',
          detail: '目标配装 ' + fromParam + (mi ? '（第 ' + (mi + 1) + ' 套）' : '') + ' 不存在或已下线。',
          retry: function () { runBuildImport(fromParam, miRaw); },
          reset: true
        };
        renderAll();
        return;
      }
      states.dr = imported.drState;
      states.wd = imported.wdState;
      ui.error = null;
      ui.importInfo = {
        from: fromParam, slug: slug, title: imported.title, cls: imported.cls, branch: imported.branch,
        artifact: imported.artifact, drCount: (imported.matchedDR || []).length, wdCount: (imported.matchedWD || []).length,
        guns: imported.guns || [], activeGun: -1
      };
      syncUrl();
      renderAll();
    }, function (err) {
      if (curMode !== importMode || drReq !== modeRequests.dr || wdReq !== modeRequests.wd) return;
      ui.loading = false;
      ui.error = {
        title: '配装数据载入失败',
        detail: (err && err.message) ? err.message : '网络请求异常，无法导入配装。',
        retry: function () { runBuildImport(fromParam, miRaw); },
        reset: true
      };
      renderAll();
    });
  }

  function wireEvents() {
    measureToolbarStickTop();
    window.addEventListener('resize', function () {
      measureToolbarStickTop();
      syncToolbarStuck();
      syncSideFade();
    }, { passive: true });
    window.addEventListener('scroll', syncToolbarStuck, { passive: true });
    syncToolbarStuck();

    modeBtns.forEach(function (btn) {
      btn.addEventListener('click', function () { switchMode(btn.getAttribute('data-mode')); });
    });

    errBannerEl.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-err-act]');
      if (!b || !ui.error) return;
      var act = b.getAttribute('data-err-act');
      if (act === 'retry' && typeof ui.error.retry === 'function') { var fn = ui.error.retry; ui.error = null; fn(); }
      else if (act === 'reset') resetCurrentMode();
      else if (act === 'dismiss') { ui.error = null; renderBanners(); }
    });

    impBannerEl.addEventListener('click', function (ev) {
      var gunBtn = ev.target.closest('[data-imp-gun]');
      if (gunBtn && ui.importInfo && Array.isArray(ui.importInfo.guns)) {
        var nextIdx = Number(gunBtn.getAttribute('data-imp-gun'));
        if (isNaN(nextIdx)) return;
        var guns = ui.importInfo.guns;
        ['wd', 'dr'].forEach(function (m) {
          var d = payloads[m];
          if (!d || !states[m]) return;
          var def = E.defaults(d);
          var next = Object.assign({}, states[m]);
          var key = m === 'wd' ? 'wdIds' : 'drIds';
          guns.forEach(function (g) {
            (g[key] || []).forEach(function (id) { next[id] = def[id]; });
          });
          if (nextIdx >= 0 && guns[nextIdx]) {
            (guns[nextIdx][key] || []).forEach(function (id) {
              var s = findSource(d, id);
              if (!s) return;
              if (s.kind === 'stacks') next[id] = defaultStackOf(d, next, s, true);
              else if (s.kind === 'toggle') next[id] = true;
            });
          }
          states[m] = E.sanitizeState(d, next);
        });
        ui.importInfo.activeGun = nextIdx;
        syncUrl();
        renderAll();
        return;
      }
      var b = ev.target.closest('[data-imp-act]');
      if (!b) return;
      var act = b.getAttribute('data-imp-act');
      if (act === 'dismiss') { ui.importInfo = null; renderBanners(); }
      else if (act === 'reset') {
        ui.importInfo = null;
        if (payloads.dr) states.dr = E.defaults(payloads.dr);
        if (payloads.wd) states.wd = E.defaults(payloads.wd);
        syncUrl();
        renderAll();
      }
    });

    clsBarEl.addEventListener('click', function (ev) {
      var clsBtn = ev.target.closest('[data-cls]');
      if (!clsBtn) return;
      ui.cls = clsBtn.getAttribute('data-cls');
      renderClassBar();
      renderCatBar();
      renderGroups();
    });

    sideEl.addEventListener('click', function (ev) {
      var t = ev.target;
      var sideAct = t.closest('[data-side-act]');
      if (sideAct) {
        var act = sideAct.getAttribute('data-side-act');
        if (act === 'shot') exportResultCard(sideAct);
        else if (act === 'reset') resetCurrentMode();
        return;
      }
      var rmBtn = t.closest('[data-remove-id]');
      if (rmBtn) { removeSource(rmBtn.getAttribute('data-remove-id')); return; }
      var jumpBtn = t.closest('[data-jump-id]');
      if (jumpBtn) { jumpToSource(jumpBtn.getAttribute('data-jump-id')); return; }
      var bktBtn = t.closest('[data-bucket]');
      if (bktBtn) {
        var bid = bktBtn.getAttribute('data-bucket');
        ui.bucket = ui.bucket === bid ? null : bid;
        if (ui.bucket) ui.cat.wd = 'all';
        renderSide(computeCurrent());
        renderCatBar();
        renderGroups();
        return;
      }
      var sidePatches = [
        ['[data-shield]', '__shield', 'data-shield', true],
        ['[data-promote]', '__target', 'data-promote', false],
        ['[data-wd-opt]', '__enhanced', null, false],
        ['[data-pressure]', '__pressure', 'data-pressure', false],
        ['[data-threat]', '__threat', 'data-threat', false],
        ['[data-dr-opt="twisted"]', '__twisted', null, false]
      ];
      for (var pi = 0; pi < sidePatches.length; pi++) {
        var sp = sidePatches[pi];
        var hit = t.closest(sp[0]);
        if (!hit) continue;
        if (sp[3]) ev.stopPropagation();
        var stNow = curState();
        var patch = {};
        patch[sp[1]] = sp[2] ? hit.getAttribute(sp[2]) : !stNow[sp[1]];
        commitState(Object.assign({}, stNow, patch), false);
        return;
      }
    });

    sideEl.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var prom = ev.target.closest('[data-promote]');
      if (prom && ev.target === prom) {
        ev.preventDefault();
        commitState(Object.assign({}, curState(), { __target: prom.getAttribute('data-promote') }), false);
      }
    });

    catBarEl.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-cat]');
      if (!b) return;
      ui.cat[curMode] = b.getAttribute('data-cat');
      renderCatBar();
      renderGroups();
    });

    bucketBarEl.addEventListener('click', function (ev) {
      if (!ev.target.closest('[data-bucket-clear]')) return;
      ui.bucket = null;
      renderSide(computeCurrent());
      renderCatBar();
      renderGroups();
    });

    groupsEl.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t.closest('[data-clear-filters]')) { clearFilters(); return; }
      var infoBtn = t.closest('[data-info]');
      if (infoBtn) { ev.stopPropagation(); openDetailDialog(infoBtn.getAttribute('data-info')); return; }
      var colBtn = t.closest('[data-collapse]');
      if (colBtn) {
        if (ui.query[curMode] || (curMode === 'wd' && ui.bucket)) return;
        var gid = colBtn.getAttribute('data-collapse');
        ui.collapsed[curMode][gid] = !ui.collapsed[curMode][gid];
        var grpEntry = renderedGroupsCache && renderedGroupsCache.groups[gid];
        if (grpEntry) setGroupCollapsed(grpEntry, Boolean(ui.collapsed[curMode][gid]));
        else renderGroups();
        return;
      }
      var subBtn = t.closest('[data-subcat]');
      if (subBtn) { ui.subFacet[curMode][subBtn.getAttribute('data-subcat')] = subBtn.getAttribute('data-subval'); renderGroups(); return; }
      var statPre = t.closest('[data-stat-preset]');
      if (statPre) {
        ev.stopPropagation();
        updateStatLive(statPre.getAttribute('data-stat-preset'), Number(statPre.getAttribute('data-val')), 'preset');
        endStatLive();
        return;
      }
      var modeBtn = t.closest('[data-mode-btn]');
      if (modeBtn) {
        ev.stopPropagation();
        var srcM = findSource(curData(), modeBtn.getAttribute('data-mode-btn'));
        if (!srcM) return;
        var stM = curState();
        var nextM = Object.assign({}, stM);
        nextM[mKey(srcM)] = Number(modeBtn.getAttribute('data-idx'));
        if (srcM.kind === 'toggle' && !E.isActive(srcM, stM) && !E.artifactLocked(curData(), stM, srcM)) {
          nextM[sKey(srcM)] = true;
        }
        commitState(nextM, false);
        return;
      }
      var stkOpt = t.closest('[data-stack-opt]');
      if (stkOpt) {
        ev.stopPropagation();
        var srcS = findSource(curData(), stkOpt.getAttribute('data-stack-opt'));
        if (!srcS) return;
        var v = Number(stkOpt.getAttribute('data-val'));
        var stS = curState();
        var nextS = Object.assign({}, stS);
        var sk = sKey(srcS);
        var keep = stkOpt.hasAttribute('data-stack-keep');
        nextS[sk] = (!keep && E.isActive(srcS, stS) && Number(stS[sk]) === v) ? 0 : v;
        commitState(nextS, false);
        return;
      }
      var stkDelta = t.closest('[data-stack-delta]');
      if (stkDelta) {
        ev.stopPropagation();
        var srcD = findSource(curData(), stkDelta.getAttribute('data-stack-delta'));
        if (!srcD || !srcD.stacks || !srcD.stacks.input) return;
        var stD = curState();
        var skD = sKey(srcD);
        var curN = E.isActive(srcD, stD) ? Number(stD[skD] || 0) : 0;
        var delta = Number(stkDelta.getAttribute('data-delta'));
        var si = srcD.stacks.input;
        var maxV = (typeof si.max === 'number' && Number.isFinite(si.max)) ? si.max : Infinity;
        var nv = Math.max(0, Math.min(maxV, curN + delta));
        var nextD = Object.assign({}, stD);
        nextD[skD] = (nv < (si.min || 0) && !srcD.stacks.zeroActive) ? 0 : nv;
        commitState(nextD, false);
        return;
      }
      var stkClear = t.closest('[data-stack-clear]');
      if (stkClear) {
        ev.stopPropagation();
        var srcC = findSource(curData(), stkClear.getAttribute('data-stack-clear'));
        if (!srcC) return;
        var nextC = Object.assign({}, curState());
        nextC[sKey(srcC)] = 0;
        commitState(nextC, false);
        return;
      }
      var togBtn = t.closest('[data-toggle-id]');
      if (togBtn) { ev.stopPropagation(); toggleSource(togBtn.getAttribute('data-toggle-id')); return; }
      if (t.closest('input, select, button, a, .calc-ctrl')) return;
      var card = t.closest('.calc-card.is-clickable');
      if (card) toggleSource(card.getAttribute('data-id'));
    });

    groupsEl.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var card = ev.target.closest('.calc-card.is-clickable');
      if (card && ev.target === card) { ev.preventDefault(); toggleSource(card.getAttribute('data-id')); }
    });

    groupsEl.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t.hasAttribute('data-stat-range')) updateStatLive(t.getAttribute('data-stat-range'), t.value, 'range');
      else if (t.hasAttribute('data-stat-num')) updateStatLive(t.getAttribute('data-stat-num'), t.value, 'num');
      else if (t.hasAttribute('data-stack-num')) commitStackNum(t, false);
    });

    groupsEl.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.hasAttribute('data-stat-range') || t.hasAttribute('data-stat-num')) {
        endStatLive();
      } else if (t.hasAttribute('data-stack-num')) {
        commitStackNum(t, true);
      }
    });

    groupsEl.addEventListener('pointerover', function (ev) {
      if (ev.pointerType === 'touch') return;
      var card = ev.target.closest('.calc-card.is-clickable:not(.is-locked)');
      if (!card) {
        cancelHoverRaf();
        if (ui.hoverId) clearHoverPreview();
        return;
      }
      var nextId = card.getAttribute('data-id');
      if (nextId === ui.hoverId && !hoverRaf) return;
      pendingHoverId = nextId;
      if (typeof requestAnimationFrame !== 'function') {
        applyHoverPreview(nextId);
        return;
      }
      if (!hoverRaf) {
        hoverRaf = requestAnimationFrame(function () {
          hoverRaf = 0;
          var id = pendingHoverId;
          pendingHoverId = null;
          if (id) applyHoverPreview(id);
        });
      }
    });

    groupsEl.addEventListener('pointerleave', function () {
      cancelHoverRaf();
      if (ui.hoverId) clearHoverPreview();
    });

    groupsEl.addEventListener('pointerup', endStatLive);
    groupsEl.addEventListener('focusout', function (ev) {
      var t = ev.target;
      if (!t) return;
      if (t.hasAttribute('data-stat-range') || t.hasAttribute('data-stat-num')) endStatLive();
      else if (t.hasAttribute('data-stack-num')) commitStackNum(t, true);
    });
  }

  function boot() {
    buildShellDom();
    if (!E || !BOOT) {
      ui.error = { title: '计算引擎初始化失败', detail: '缺少核心脚本（engine.js 或 boot.js），请刷新页面重试。', retry: function () { location.reload(); } };
      renderBanners();
      return;
    }
    wireEvents();
    var sp = new URLSearchParams(location.search);
    var mParam = sp.get('m');
    var fromParam = sp.get('from');
    var miParam = sp.get('mi');
    var sParam = sp.get('s');
    if (mParam === 'dr' || mParam === 'wd') {
      curMode = mParam;
    } else {
      curMode = (sParam && typeof E.peekShareMode === 'function' && E.peekShareMode(sParam)) || 'wd';
    }
    if (fromParam) { runBuildImport(fromParam, miParam); return; }
    if (sParam) pendingShare = { mode: curMode, token: sParam, error: null };
    switchMode(curMode, true);
  }

  boot();
})();
