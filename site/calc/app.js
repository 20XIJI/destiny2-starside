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
    health: '生命 EHP = 70 / ((1 - 0.345) × 综合承伤倍率)，含 DDC 实测 34.5% 生命固有抗性。',
    shields: '护盾 EHP = (130 + 生命值属性护盾加成) / 综合承伤倍率（生命 101–200 按 11 档曲线增至 150）。',
    overshield: '覆盖护盾 EHP = Σ(覆盖护盾值 / (独立抗性系数 × 综合承伤倍率))；职业属性 101–200 提供 0.4/点（25% 抗性）。',
    total: '总有效生命 = 生命 EHP + 护盾 EHP + 覆盖护盾 EHP；综合承伤倍率为 0 时为 ∞。'
  };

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
  var ui = {
    query: { wd: '', dr: '' },
    cls: 'all',
    cat: { wd: 'all', dr: 'all' },
    subFacet: { wd: {}, dr: {} },
    collapsed: { wd: {}, dr: {} },
    liveStatId: null,
    openTip: null,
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
  var groupsEl = null;
  var dialogEl = null;

  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function formatRichInfo(text) {
    if (!text) return '';
    return String(text).split('\n').map(function (ln) {
      var isBul = /^[·•]\s*/.test(ln);
      var safe = esc(ln).replace(/\[([^\]]+)\]/g, function (_m, inner) {
        var cls = inner.indexOf('?') >= 0 ? 'unsure' : 'pvp';
        return '<span class="' + cls + '">[' + inner + ']</span>';
      });
      return '<p' + (isBul ? ' class="bul"' : '') + '>' + safe + '</p>';
    }).join('');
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

  function toneOf(src) {
    if (!src) return 'neutral';
    return src.element || src.tone || 'neutral';
  }

  function targetPipOf(target) {
    if (!target) return 'var(--bone-dim)';
    return TARGET_PIPS[target.short] || TARGET_PIPS[target.name] || 'var(--bone-dim)';
  }

  function iconHtml(src, clsName) {
    if (src.icon) {
      return '<img class="' + clsName + '" src="../' + esc(src.icon) + '" alt="" loading="lazy" width="34" height="34">';
    }
    var svg = GLYPH_SVG[src.glyph] || GLYPH_SVG.shield;
    return '<span class="' + clsName + '" aria-hidden="true">' + svg + '</span>';
  }

  function requestPinyin() {
    if (window.starsidePy || !BOOT || typeof BOOT.ensurePinyin !== 'function') return;
    BOOT.ensurePinyin(function () {
      if (ui.query[curMode]) renderGroups();
    }, { base: ASSETS_BASE });
  }

  function matchesQuery(src, q, catName) {
    if (!q) return true;
    var ql = q.toLowerCase();
    var hay = [src.name || '', src.en || '', src.note || '', src.artifact || '', src.sub || '', catName || ''].join(' ').toLowerCase();
    if (hay.indexOf(ql) >= 0) return true;
    if (window.starsidePy && /[a-z]/.test(ql)) {
      if (window.starsidePy.match(src.name || '', ql)) return true;
      if (src.artifact && window.starsidePy.match(src.artifact, ql)) return true;
      if (src.note && window.starsidePy.match(src.note, ql)) return true;
      if (catName && window.starsidePy.match(catName, ql)) return true;
    }
    return false;
  }

  function matchesClass(src) {
    if (ui.cls === 'all') return true;
    if (!src.classes || !src.classes.length) return true;
    return src.classes.indexOf(ui.cls) >= 0;
  }

  function buildShellDom() {
    errBannerEl = document.createElement('div');
    errBannerEl.id = 'calc-error';
    errBannerEl.className = 'calc-banner is-error';
    errBannerEl.setAttribute('role', 'alert');
    errBannerEl.hidden = true;

    impBannerEl = document.createElement('div');
    impBannerEl.id = 'calc-import';
    impBannerEl.className = 'calc-banner is-import';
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
          '<kbd class="calc-search-kbd" aria-hidden="true">/</kbd>' +
          '<button type="button" class="calc-search-clear" aria-label="清空搜索" hidden>' + ICO_CLOSE + '</button>' +
        '</div>' +
        '<div class="calc-seg calc-cls-seg" role="group" aria-label="职业筛选"></div>' +
      '</div>' +
      '<div class="calc-cat-bar facet-bar" role="toolbar" aria-label="来源分类筛选"></div>';

    searchInputEl = toolbarEl.querySelector('#calc-search');
    searchClearEl = toolbarEl.querySelector('.calc-search-clear');
    clsBarEl = toolbarEl.querySelector('.calc-cls-seg');
    catBarEl = toolbarEl.querySelector('.calc-cat-bar');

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
    dialogEl.className = 'calc-dialog';
    dialogEl.setAttribute('closedby', 'any');
    document.body.appendChild(dialogEl);

    // Safari fallback for closedby="any" light dismiss
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      var pressedOutside = false;
      var outside = function (e) {
        var r = dialogEl.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      dialogEl.addEventListener('pointerdown', function (e) { pressedOutside = outside(e); });
      dialogEl.addEventListener('pointerup', function (e) { if (pressedOutside && outside(e)) dialogEl.close(); });
    }

    searchInputEl.addEventListener('pointerdown', requestPinyin);
    searchInputEl.addEventListener('focus', requestPinyin);
    searchInputEl.addEventListener('input', function () {
      requestPinyin();
      ui.query[curMode] = searchInputEl.value.trim();
      searchClearEl.hidden = !ui.query[curMode];
      renderCatBar();
      renderGroups();
    });
    searchInputEl.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && searchInputEl.value) {
        ev.stopPropagation();
        searchInputEl.value = '';
        ui.query[curMode] = '';
        searchClearEl.hidden = true;
        renderCatBar();
        renderGroups();
      }
    });
    searchClearEl.addEventListener('click', function () {
      searchInputEl.value = '';
      ui.query[curMode] = '';
      searchClearEl.hidden = true;
      renderCatBar();
      renderGroups();
      searchInputEl.focus();
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key !== '/' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      var tag = ev.target && ev.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (dialogEl && dialogEl.open) return;
      ev.preventDefault();
      searchInputEl.focus();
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
      if (ui.error.reset) btns += '<button type="button" class="op" data-err-act="reset">重置为默认状态</button>';
      if (ui.error.dismiss) btns += '<button type="button" class="op is-quiet" data-err-act="dismiss">关闭</button>';
      errBannerEl.innerHTML =
        '<div class="calc-banner-main">' +
          '<span class="calc-banner-title">' + esc(ui.error.title) + '</span>' +
          '<span class="calc-banner-meta">' + esc(ui.error.detail || '') + '</span>' +
        '</div>' +
        '<div class="calc-banner-acts">' + btns + '</div>';
      errBannerEl.hidden = false;
    } else {
      errBannerEl.hidden = true;
      errBannerEl.innerHTML = '';
    }

    if (ui.importInfo) {
      var info = ui.importInfo;
      var meta = [];
      if (info.cls) meta.push('<span class="calc-pill">' + esc(info.cls) + (info.branch ? ' · ' + esc(info.branch) : '') + '</span>');
      if (info.artifact) meta.push('<span class="calc-pill is-art">神器：' + esc(info.artifact) + '</span>');
      meta.push('<span class="calc-pill is-ok">增伤匹配 ' + info.wdCount + ' 项</span>');
      meta.push('<span class="calc-pill is-ok">减伤匹配 ' + info.drCount + ' 项</span>');
      var backHref = '../builds/view/index.html?id=' + encodeURIComponent(info.from);
      impBannerEl.innerHTML =
        '<div class="calc-banner-main">' +
          '<span class="calc-banner-title">已导入配装：' + esc(info.title || info.slug) + '</span>' +
          '<span class="calc-banner-meta">' + meta.join('') + '</span>' +
        '</div>' +
        '<div class="calc-banner-acts">' +
          '<a class="op" href="' + esc(backHref) + '">返回配装页</a>' +
          '<button type="button" class="op is-quiet" data-imp-act="reset">清空导入</button>' +
          '<button type="button" class="op is-quiet" data-imp-act="dismiss">关闭提示</button>' +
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

  function loadModePayload(mode) {
    if (payloads[mode]) return Promise.resolve(payloads[mode]);
    var url = mode === 'dr' ? 'dr.json.gz' : 'wd.json.gz';
    var ver = mode === 'dr' ? DR_VER : WD_VER;
    return BOOT.load(url, ver).then(function (data) {
      payloads[mode] = data;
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

  function getRowMap(res) {
    var map = Object.create(null);
    if (res && Array.isArray(res.rows)) {
      for (var i = 0; i < res.rows.length; i++) {
        var r = res.rows[i];
        if (r && r.id) map[r.id] = r;
      }
    }
    return map;
  }

  function computeCurrent() {
    var data = curData();
    var st = curState();
    if (!data || !st || !E) return null;
    return curMode === 'dr' ? E.computeDR(data, st) : E.computeWD(data, st);
  }

  function findSource(data, id) {
    if (!data) return null;
    for (var i = 0; i < data.sources.length; i++) {
      if (data.sources[i].id === id) return data.sources[i];
    }
    return null;
  }

  function renderPips(used, cap) {
    var out = '';
    for (var i = 0; i < cap; i++) out += '<i' + (i < used ? ' class="on"' : '') + '></i>';
    return '<span class="calc-pips" aria-hidden="true">' + out + '</span>';
  }

  function renderLedger(data, res) {
    var rows = (res && res.rows) || [];
    var itemsHtml = '';
    if (!rows.length) {
      itemsHtml = '<div class="calc-ledger-empty">点击右侧来源启用，或从配装页一键导入</div>';
    } else {
      itemsHtml = rows.map(function (r) {
        var src = findSource(data, r.id);
        var muted = Boolean(r.superseded || r.blocked || r.missing || r.disabledInSuper);
        var valStr = '';
        if (curMode === 'dr') {
          if (r.superseded) valStr = '被覆盖';
          else if (r.blocked) valStr = '冲突';
          else if (r.disabledInSuper) valStr = '超能失效';
          else if (r.dr > 0) valStr = fmtPct(r.dr, false);
          else if (r.overshieldHP > 0) valStr = '+' + fmtNum(r.overshieldHP) + ' 盾';
          else if (r.resistGrant > 0) valStr = r.resistGrant + ' 层抗性';
          else if (r.id === 'health-stat') valStr = '护盾 ' + fmtNum(typeof E.shieldHP === 'function' ? E.shieldHP(curState()[r.id] || 0) : 130);
          else valStr = '生效';
        } else {
          if (r.superseded) valStr = fmtPct(r.val, true);
          else if (r.val) valStr = fmtPct(r.val, true);
          else if (src && src.weakenGrant) valStr = src.weakenGrant + '% 虚弱';
          else if (src && src.radiant) valStr = '焕光';
          else if (src && src.blessing) valStr = '赐福';
          else if (src && src.surgeGrant) valStr = '激涌';
          else valStr = '生效';
        }
        var tagHtml = '';
        if (r.superseded) tagHtml = '<span class="calc-lrow-tag">被覆盖</span>';
        else if (r.autoGranted && !r.active) tagHtml = '<span class="calc-lrow-tag">自动</span>';
        var rmHtml = r.active
          ? '<button type="button" class="calc-lrow-rm" data-remove-id="' + esc(r.id) + '" aria-label="移除 ' + esc(r.name) + '">' + ICO_CLOSE + '</button>'
          : '';
        return '<div class="calc-lrow' + (muted ? ' is-muted' : '') + '" data-tone="' + esc(toneOf(src)) + '">' +
          (src ? iconHtml(src, 'calc-lrow-ico') : '') +
          '<button type="button" class="calc-lrow-go" data-jump-id="' + esc(r.id) + '" title="' + esc(r.name) + '">' + esc(r.name) + '</button>' +
          tagHtml +
          '<span class="calc-lrow-val">' + esc(valStr) + '</span>' +
          rmHtml +
        '</div>';
      }).join('');
    }
    return '<div class="calc-ledger">' +
      '<div class="calc-ledger-head"><span>生效乘区明细</span><span>' + rows.length + ' 项</span></div>' +
      '<div class="calc-ledger-list">' + itemsHtml + '</div>' +
    '</div>';
  }

  function renderSide(res) {
    var data = curData();
    var st = curState();
    if (!data || !st || !res) {
      sideEl.innerHTML = '<div class="calc-loading">' + (ui.loading ? '正在载入数据…' : '等待数据载入') + '</div>';
      return;
    }

    var headHtml =
      '<div class="calc-side-head">' +
        '<span class="calc-side-label">' + (curMode === 'dr' ? '伤害抗性 · 观测仪' : '武器增伤 · 观测仪') + '</span>' +
        '<div class="calc-side-acts">' +
          '<button type="button" class="op calc-copy" data-side-act="copy">复制链接</button>' +
          '<button type="button" class="op is-quiet calc-reset" data-side-act="reset">重置</button>' +
        '</div>' +
      '</div>';

    if (curMode === 'wd') {
      var targets = data.targets || [];
      var defaultTargetId = targets[0] ? targets[0].id : '';
      var targetId = st.__target || defaultTargetId;
      var promoted = targets[0] || { id: defaultTargetId, name: '首领', short: '首领' };
      for (var ti = 0; ti < targets.length; ti++) {
        if (targets[ti].id === targetId) { promoted = targets[ti]; break; }
      }
      var heroRes = (res.perTarget && res.perTarget[promoted.id]) || { increase: 0, multiplier: 1 };
      var heroNumCls = heroRes.increase < 0 ? ' is-neg' : '';
      var heroLive = ui.liveStatId === 'weapons-stat' ? ' is-live' : '';
      var heroPip = targetPipOf(promoted);
      var shieldTypes = data.shieldTypes || [];
      var curShield = st.__shield || 'kinetic';

      var shieldSelHtml = '<div class="calc-shield-sel"><div class="calc-seg" role="group" aria-label="护盾匹配元素">' +
        shieldTypes.map(function (sh) {
          return '<button type="button" class="calc-seg-btn" data-shield="' + esc(sh.id) + '" aria-pressed="' + (curShield === sh.id ? 'true' : 'false') + '">' + esc(sh.name) + '</button>';
        }).join('') + '</div></div>';

      var heroHtml =
        '<div class="calc-hero' + heroLive + '" style="--hero-tone:' + heroPip + '" data-hero-target="' + esc(promoted.id) + '">' +
          '<div class="calc-hero-top">' +
            '<span class="calc-hero-k"><i class="calc-bar-pip" style="--pip:' + heroPip + '" aria-hidden="true"></i>主显示目标 · ' + esc(promoted.name) + '</span>' +
            '<span class="calc-hero-cnt">已启用 <b>' + (res.activeCount || 0) + '</b></span>' +
          '</div>' +
          '<div class="calc-hero-main">' +
            '<div class="calc-hero-num' + heroNumCls + '">' + esc(fmtPct(heroRes.increase, true)) + '</div>' +
            '<div class="calc-hero-mult">' + esc(fmtMult(heroRes.multiplier)) + '</div>' +
          '</div>' +
          '<div class="calc-hero-sub">' +
            '<span class="calc-hero-kv">每 100 伤害 → <b>' + esc(fmtNum(100 * heroRes.multiplier)) + '</b></span>' +
            (res.activeArtifact ? '<span class="calc-hero-kv is-art">' + esc(res.activeArtifact) + '</span>' : '') +
            (res.setPieces ? '<span class="calc-hero-kv">套装 <b>' + res.setPieces + '/5</b></span>' : '') +
          '</div>' +
          (promoted.id === 'shield' ? shieldSelHtml : '') +
        '</div>';

      var optsHtml =
        '<div class="calc-side-row">' +
          '<span class="calc-field-k">词条口径</span>' +
          '<button type="button" class="toggle" data-wd-opt="enhanced" aria-pressed="' + (st.__enhanced ? 'true' : 'false') + '">强化 Perk 数值</button>' +
        '</div>';

      var maxInc = 0.0001;
      targets.forEach(function (t) {
        var r = (res.perTarget && res.perTarget[t.id]) || { increase: 0 };
        if (Math.abs(r.increase) > maxInc) maxInc = Math.abs(r.increase);
      });

      var othersHtml = '<div class="calc-targets">' + targets.filter(function (t) {
        return t.id !== promoted.id;
      }).map(function (t) {
        var r = (res.perTarget && res.perTarget[t.id]) || { increase: 0, multiplier: 1 };
        var pCls = r.increase < 0 ? ' is-neg' : (r.increase === 0 ? ' is-zero' : '');
        var isShield = t.id === 'shield';
        var pip = targetPipOf(t);
        var liveCls = ui.liveStatId === 'weapons-stat' && t.id !== 'construct' && t.id !== 'shield' ? ' is-live' : '';
        var barW = r.increase > 0 ? Math.max(4, Math.round((r.increase / maxInc) * 100)) : 0;
        return '<div class="calc-tcard' + (isShield ? ' is-shield' : '') + liveCls + '" style="--pip:' + pip + '" role="button" tabindex="0" data-promote="' + esc(t.id) + '">' +
          '<div class="calc-tcard-top">' +
            '<span class="calc-tcard-name"><i class="calc-bar-pip" style="--pip:' + pip + '" aria-hidden="true"></i>' + esc(t.short || t.name) + '</span>' +
            '<span class="calc-tcard-mult">' + esc(fmtMult(r.multiplier)) + '</span>' +
          '</div>' +
          '<div class="calc-tcard-pct' + pCls + '">' + esc(fmtPct(r.increase, true)) + '</div>' +
          (isShield ? shieldSelHtml : '') +
          '<span class="calc-tcard-meter" aria-hidden="true"><i style="width:' + barW + '%"></i></span>' +
        '</div>';
      }).join('') + '</div>';

      sideEl.innerHTML = headHtml + '<div class="calc-side-body">' + heroHtml + optsHtml + othersHtml + renderLedger(data, res) + '</div>';
      return;
    }

    var hasEnv = (st.__pressure && st.__pressure !== 'std') || (st.__threat && st.__threat !== 'none') || Boolean(st.__twisted);
    var effCls = res.incomingMult > 1 ? ' is-danger' : ' is-safe';
    var ehp = res.ehp || { health: 0, shields: 0, overshield: 0, total: 0 };
    var liveH = ui.liveStatId === 'health-stat';
    var liveC = ui.liveStatId === 'class-stat-overshield';
    var drTone = (res.totalDR || 0) > 0 ? 'var(--bone)' : 'var(--bone-dim)';

    var drHeroHtml =
      '<div class="calc-hero is-dr" style="--hero-tone:' + drTone + '">' +
        '<div class="calc-hero-top">' +
          '<span class="calc-hero-k">综合伤害抗性</span>' +
          '<span class="calc-hero-cnt">已启用 <b>' + (res.activeCount || 0) + '</b></span>' +
        '</div>' +
        '<div class="calc-hero-main">' +
          '<div class="calc-hero-num">' + esc(fmtPct(res.totalDR || 0, false)) + '</div>' +
          '<div class="calc-hero-mult">' + esc(fmtMult(res.multiplier)) + '</div>' +
        '</div>' +
        '<div class="calc-hero-sub">' +
          '<span class="calc-hero-kv">每 100 伤害实受 <b>' + esc(fmtNum(100 * res.multiplier)) + '</b></span>' +
          (res.activeArtifact ? '<span class="calc-hero-kv is-art">' + esc(res.activeArtifact) + '</span>' : '') +
        '</div>' +
        (hasEnv
          ? '<div class="calc-eff-strip' + effCls + '">' +
              '<span>压光后承伤 <b>' + esc(fmtMult(res.incomingMult)) + '</b></span>' +
              '<span>等效抗性 <b>' + esc(fmtPct(res.effectiveDR, false)) + '</b></span>' +
            '</div>'
          : '') +
      '</div>';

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

    var ehpHtml =
      '<div class="calc-ehp-wrap">' +
        '<div class="calc-ehp-bar" aria-hidden="true">' +
          '<span class="calc-ehp-seg is-hp" style="width:' + hpW.toFixed(1) + '%"></span>' +
          '<span class="calc-ehp-seg is-sh" style="width:' + shW.toFixed(1) + '%"></span>' +
          '<span class="calc-ehp-seg is-os" style="width:' + osW.toFixed(1) + '%"></span>' +
        '</div>' +
        '<div class="calc-ehp-grid">' + ehpCards.map(function (c) {
          var tip = EHP_TIPS[c.id];
          var open = ui.openTip === c.id;
          return '<div class="calc-ehp-card' + (c.total ? ' is-total' : '') + (c.live ? ' is-live' : '') + '" data-ehp="' + c.id + '">' +
            '<div class="calc-ehp-head">' +
              '<span class="calc-ehp-lbl"><i class="calc-ehp-dot ' + c.dot + '" aria-hidden="true"></i>' + c.name + '</span>' +
              '<button type="button" class="calc-tip-btn" data-ehp-tip="' + c.id + '" title="' + esc(tip) + '" aria-label="' + c.name + '计算公式" aria-expanded="' + (open ? 'true' : 'false') + '">' + ICO_INFO + '</button>' +
            '</div>' +
            '<div class="calc-ehp-val">' + esc(fmtNum(c.val)) + '</div>' +
          '</div>';
        }).join('') + '</div>' +
        (ui.openTip && EHP_TIPS[ui.openTip] ? '<div class="calc-ehp-note">' + esc(EHP_TIPS[ui.openTip]) + '</div>' : '') +
      '</div>';

    var constants = data.constants || {};
    var pressures = constants.pressures || [
      { id: 'std', name: '标准' }, { id: 'ult', name: '终极 -30' }, { id: 'gm', name: '宗师 -50' }
    ];
    var threats = constants.threats || [
      { id: 'none', name: '无' }, { id: 't25', name: '+25%' }, { id: 't50', name: '+50%' }, { id: 't66', name: '+66.6%' }
    ];

    var envHtml =
      '<div class="calc-side-block">' +
        '<div class="calc-side-row"><span class="calc-field-k">活动压光</span><div class="calc-seg" role="group" aria-label="活动压光">' +
          pressures.map(function (pr) {
            var shortName = pr.id === 'std' ? '标准' : (pr.id === 'ult' ? '终极 -30' : (pr.id === 'gm' ? '宗师 -50' : pr.name));
            return '<button type="button" class="calc-seg-btn" data-pressure="' + esc(pr.id) + '" aria-pressed="' + (st.__pressure === pr.id ? 'true' : 'false') + '">' + esc(shortName) + '</button>';
          }).join('') +
        '</div></div>' +
        '<div class="calc-side-row"><span class="calc-field-k">元素威胁</span><div class="calc-seg" role="group" aria-label="元素威胁">' +
          threats.map(function (th) {
            var shortName = th.id === 'none' ? '无' : (th.id === 't25' ? '+25%' : (th.id === 't50' ? '+50%' : (th.id === 't66' ? '+66.6%' : th.name)));
            return '<button type="button" class="calc-seg-btn" data-threat="' + esc(th.id) + '" aria-pressed="' + (st.__threat === th.id ? 'true' : 'false') + '">' + esc(shortName) + '</button>';
          }).join('') +
        '</div></div>' +
        '<div class="calc-side-row"><span class="calc-field-k">修改器</span>' +
          '<button type="button" class="toggle" data-dr-opt="twisted" aria-pressed="' + (st.__twisted ? 'true' : 'false') + '">扭曲 ×1.3</button>' +
        '</div>' +
      '</div>';

    var chestUsed = res.chestUsed || 0;
    var setPieces = res.setPieces || 0;
    var effRes = res.effectiveResist || 0;
    var capsHtml =
      '<div class="calc-cap-grid">' +
        '<div class="calc-cap-cell' + (chestUsed >= 3 ? ' is-full' : '') + '"><div class="calc-cap-top"><span>胸甲</span><b>' + chestUsed + '/3</b></div>' + renderPips(chestUsed, 3) + '</div>' +
        '<div class="calc-cap-cell' + (setPieces >= 5 ? ' is-full' : '') + '"><div class="calc-cap-top"><span>套装</span><b>' + setPieces + '/5</b></div>' + renderPips(setPieces, 5) + '</div>' +
        '<div class="calc-cap-cell' + (effRes >= 4 ? ' is-full' : '') + '"><div class="calc-cap-top"><span>抗性</span><b>' + effRes + '/4</b></div>' + renderPips(effRes, 4) + '</div>' +
      '</div>';

    sideEl.innerHTML = headHtml + '<div class="calc-side-body">' + drHeroHtml + ehpHtml + envHtml + capsHtml + renderLedger(data, res) + '</div>';
  }

  function renderCatBar() {
    var data = curData();
    var st = curState();
    if (!data || !st || !catBarEl) return;
    var catNameMap = Object.create(null);
    data.categories.forEach(function (c) { catNameMap[c.id] = c.name; });

    var counts = Object.create(null);
    var totalMatched = 0;
    var activeMatched = 0;
    data.sources.forEach(function (src) {
      if (!matchesClass(src)) return;
      if (!matchesQuery(src, ui.query[curMode], catNameMap[src.cat])) return;
      totalMatched++;
      counts[src.cat] = (counts[src.cat] || 0) + 1;
      if (E.isActive(src, st)) activeMatched++;
    });

    var activeCat = ui.cat[curMode] || 'all';
    var html = '<button type="button" class="toggle" data-cat="all" aria-pressed="' + (activeCat === 'all' ? 'true' : 'false') + '">全部 <span class="calc-cat-cnt">' + totalMatched + '</span></button>';
    html += '<button type="button" class="toggle" data-cat="__active" aria-pressed="' + (activeCat === '__active' ? 'true' : 'false') + '">已启用 <span class="calc-cat-cnt' + (activeMatched > 0 ? ' has-on' : '') + '">' + activeMatched + '</span></button>';
    data.categories.forEach(function (c) {
      var n = counts[c.id] || 0;
      html += '<button type="button" class="toggle" data-cat="' + esc(c.id) + '" aria-pressed="' + (activeCat === c.id ? 'true' : 'false') + '">' + esc(c.name) + ' <span class="calc-cat-cnt">' + n + '</span></button>';
    });
    catBarEl.innerHTML = html;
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

  function formatCardBadge(data, st, src, row) {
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
      var drVal = row && typeof row.dr === 'number' ? row.dr : (typeof E.drOf === 'function' ? E.drOf(data, st, src) : 0);
      if (row && row.superseded) return '被覆盖';
      if (drVal > 0) return fmtPct(drVal, false) + ' DR';
      if (src.resistGrant) return '提供抗性';
      if (src.overshield) return '覆盖护盾';
      return active ? '已启用' : '0%';
    }
    if (row && row.superseded) return fmtPct(row.val || 0, true);
    var targetId = st.__target || (data.targets && data.targets[0] ? data.targets[0].id : '');
    var val = null;
    if (row && row.perTarget && typeof row.perTarget[targetId] === 'number') val = row.perTarget[targetId];
    else if (row && typeof row.val === 'number') val = row.val;
    else if (typeof E.valueAt === 'function') val = E.valueAt(data, st, src, targetId);
    if (typeof val === 'number' && val !== 0) return fmtPct(val, true);
    if (src.weakenGrant) return src.weakenGrant + '% 虚弱';
    if (src.radiant) return '焕光';
    if (src.blessing) return '赐福';
    if (src.surgeGrant) {
      var sg = typeof src.surgeGrant === 'number' ? src.surgeGrant : null;
      return sg ? sg + ' 层激涌' : '激涌';
    }
    return active ? '已启用' : '—';
  }

  function cardMetaHtml(src, lockInfo, autoGranted, superseded, winnerName) {
    if (superseded) return '<span class="calc-meta is-warn">' + (winnerName ? '被 ' + esc(winnerName) + ' 覆盖' : '已被同桶更高项覆盖') + '</span>';
    if (lockInfo.locked) return '<span class="calc-meta is-lock">' + esc(lockInfo.reason) + '</span>';
    if (lockInfo.warn) return '<span class="calc-meta is-warn">' + esc(lockInfo.warn) + '</span>';
    if (autoGranted) return '<span class="calc-meta is-auto">由其他来源自动触发</span>';
    if (src.artifact) return '<span class="calc-meta is-art">' + esc(src.artifact) + '</span>';
    if (src.chestMod) return '<span class="calc-meta">胸甲抗性槽</span>';
    if (src.setPieces) return '<span class="calc-meta">' + src.setPieces + ' 件套装</span>';
    return '';
  }

  function isParamCard(src) {
    return src.kind === 'stat' || src.kind === 'stacks' || Boolean(src.mode && Array.isArray(src.mode.options) && src.mode.options.length);
  }

  function renderModeControl(src, st, locked) {
    if (!src.mode || !Array.isArray(src.mode.options) || !src.mode.options.length) return '';
    var mk = mKey(src);
    var curIdx = Number(st[mk]);
    if (isNaN(curIdx)) curIdx = src.mode.initial || 0;
    var labels = src.mode.labels || src.mode.options;
    if (labels.length > 4) {
      return '<div class="calc-ctrl-row">' +
        '<select class="calc-select" data-mode-select="' + esc(src.id) + '" aria-label="' + esc(src.name) + '模式"' + (locked ? ' disabled' : '') + '>' +
        labels.map(function (lbl, idx) {
          return '<option value="' + idx + '"' + (idx === curIdx ? ' selected' : '') + '>' + esc(lbl) + '</option>';
        }).join('') + '</select></div>';
    }
    return '<div class="calc-ctrl-row"><div class="calc-rail">' +
      labels.map(function (lbl, idx) {
        return '<button type="button" class="calc-step-btn" data-mode-btn="' + esc(src.id) + '" data-idx="' + idx + '" aria-pressed="' + (idx === curIdx ? 'true' : 'false') + '"' + (locked ? ' disabled' : '') + '>' + esc(lbl) + '</button>';
      }).join('') + '</div></div>';
  }

  function renderCardControls(data, st, src, locked) {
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
      parts.push(
        '<div class="calc-stat-blk' + (over100 ? ' is-over100' : '') + '">' +
          '<div class="calc-stat-row">' +
            '<div class="calc-slat">' +
              '<i class="calc-slat-knee" aria-hidden="true"></i>' +
              '<input type="range" class="calc-slider" style="--pct:' + pct + '" data-stat-range="' + esc(src.id) + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + numVal + '" aria-label="' + esc(src.name) + '"' + (locked ? ' disabled' : '') + '>' +
            '</div>' +
            '<input type="number" class="calc-num" data-stat-num="' + esc(src.id) + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + numVal + '" aria-label="' + esc(src.name) + '数值"' + (locked ? ' disabled' : '') + '>' +
          '</div>' +
          '<div class="calc-stat-presets">' +
            '<div class="calc-qchips">' + presets.map(function (pv) {
              return '<button type="button" class="calc-qchip' + (pv === 100 ? ' is-knee' : '') + '" data-stat-preset="' + esc(src.id) + '" data-val="' + pv + '" aria-pressed="' + (numVal === pv ? 'true' : 'false') + '"' + (locked ? ' disabled' : '') + '>' + pv + '</button>';
            }).join('') + '</div>' +
            '<span class="calc-stat-hint">' + (over100 ? '超 100 强化区间' : '100 以上启用高档加成') + '</span>' +
          '</div>' +
        '</div>'
      );
    } else if (src.kind === 'stacks' && src.stacks) {
      var stk = src.stacks;
      var opts = stk.options || [];
      var labels = stk.labels || null;
      var unit = stk.unit || '';
      var hasInput = Boolean(stk.input);
      var room = (curMode === 'dr' && src.chestMod && typeof E.modRoom === 'function') ? E.modRoom(data, st, src.id) : Infinity;

      if (opts.length && (!hasInput || opts.length <= 6)) {
        parts.push('<div class="calc-ctrl-row"><div class="calc-rail">' + opts.map(function (optVal, idx) {
          var activeOpt = Number(curVal) === Number(optVal) && E.isActive(src, st);
          var optDis = locked || (src.chestMod && optVal > room);
          var lbl = labels && labels[idx] ? labels[idx] : (optVal + unit);
          return '<button type="button" class="calc-step-btn" data-stack-opt="' + esc(src.id) + '" data-val="' + optVal + '" aria-pressed="' + (activeOpt ? 'true' : 'false') + '"' + (optDis ? ' disabled' : '') + '>' + esc(lbl) + '</button>';
        }).join('') + '</div></div>');
      }
      if (hasInput) {
        var si = stk.input;
        var sMin = si.min !== undefined ? si.min : 0;
        var sMax = si.max !== undefined ? si.max : 100;
        var sStep = si.step || 1;
        var isAct = E.isActive(src, st);
        var shown = isAct ? Number(curVal) : 0;
        parts.push(
          '<div class="calc-ctrl-row">' +
            '<div class="calc-rail">' +
              '<button type="button" class="calc-step-btn" data-stack-delta="' + esc(src.id) + '" data-delta="' + (-sStep) + '" aria-label="减少"' + (locked ? ' disabled' : '') + '>−</button>' +
              '<input type="number" class="calc-num" data-stack-num="' + esc(src.id) + '" min="0" max="' + sMax + '" step="' + sStep + '" value="' + shown + '" aria-label="' + esc(src.name) + '层数"' + (locked ? ' disabled' : '') + '>' +
              '<button type="button" class="calc-step-btn" data-stack-delta="' + esc(src.id) + '" data-delta="' + sStep + '" aria-label="增加"' + (locked ? ' disabled' : '') + '>+</button>' +
            '</div>' +
            (stk.zeroActive
              ? '<button type="button" class="op" style="height:28px" data-toggle-id="' + esc(src.id) + '" aria-pressed="' + (isAct ? 'true' : 'false') + '"' + (locked ? ' disabled' : '') + '>' + (isAct ? '已启用' : '启用') + '</button>'
              : (sMin > 0 && isAct ? '<button type="button" class="op is-quiet" style="height:28px" data-stack-clear="' + esc(src.id) + '">清除</button>' : '')) +
          '</div>'
        );
      }
    }

    var modeHtml = renderModeControl(src, st, locked);
    if (modeHtml) parts.push(modeHtml);
    return parts.length ? '<div class="calc-ctrl">' + parts.join('') + '</div>' : '';
  }

  function renderGroups(res) {
    var data = curData();
    var st = curState();
    if (!data || !st) {
      groupsEl.innerHTML = ui.loading ? '<div class="calc-loading">正在载入来源列表…</div>' : '';
      return;
    }
    var result = res || computeCurrent();
    var rowMap = getRowMap(result);
    var activeCat = ui.cat[curMode] || 'all';
    var catNameMap = Object.create(null);
    data.categories.forEach(function (c) { catNameMap[c.id] = c.name; });

    var grouped = Object.create(null);
    data.sources.forEach(function (src) {
      if (!matchesClass(src)) return;
      if (!matchesQuery(src, ui.query[curMode], catNameMap[src.cat])) return;
      if (activeCat === '__active' && !E.isActive(src, st)) return;
      if (activeCat !== 'all' && activeCat !== '__active' && src.cat !== activeCat) return;
      (grouped[src.cat] || (grouped[src.cat] = [])).push(src);
    });

    var catSubCounts = Object.create(null);
    if (curMode === 'wd') {
      data.sources.forEach(function (src) {
        if (!src.sub) return;
        var s = catSubCounts[src.cat] || (catSubCounts[src.cat] = Object.create(null));
        s[src.sub] = 1;
      });
    }

    var htmlParts = [];
    data.categories.forEach(function (cat) {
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
      var isCollapsed = Boolean(ui.collapsed[curMode][cat.id]) && !ui.query[curMode];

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
        var row = rowMap[src.id] || null;
        var active = E.isActive(src, st);
        var autoGranted = Boolean(row && row.autoGranted);
        var lockInfo = getLockInfo(data, st, src, row, result);
        var superseded = Boolean(row && row.superseded);
        var clickable = src.kind === 'toggle' && !lockInfo.locked;
        var winner = superseded ? findWinnerName(result, row) : '';
        var inlineRail = isDeck && src.kind !== 'stat' && !(src.stacks && src.stacks.input) && !(src.mode && src.mode.options && src.mode.options.length > 4) && !(src.stacks && src.mode);

        var cls = 'calc-card'
          + (isDeck ? ' is-deck' : ' is-tile')
          + (inlineRail ? ' is-inline-rail' : '')
          + (clickable ? ' is-clickable' : '')
          + ((active || autoGranted) ? ' is-on' : '')
          + (lockInfo.locked ? ' is-locked' : '')
          + (superseded ? ' is-superseded' : '');

        var metaHtml = cardMetaHtml(src, lockInfo, autoGranted && !active, superseded, winner);
        var badgeText = formatCardBadge(data, st, src, row);
        var ctrlHtml = isDeck ? renderCardControls(data, st, src, lockInfo.locked) : '';

        return '<article class="' + cls + '" data-id="' + esc(src.id) + '" data-tone="' + esc(toneOf(src)) + '"' + (clickable ? ' role="button" tabindex="0" aria-pressed="' + (active ? 'true' : 'false') + '"' : '') + '>' +
          '<div class="calc-card-top">' +
            iconHtml(src, 'calc-ico') +
            '<div class="calc-card-id">' +
              '<span class="calc-card-name">' + esc(src.name) + '</span>' +
              metaHtml +
            '</div>' +
            '<div class="calc-card-val">' +
              '<span class="calc-val-badge">' + esc(badgeText) + '</span>' +
              '<button type="button" class="calc-info-btn" data-info="' + esc(src.id) + '" aria-label="查看 ' + esc(src.name) + ' 详情">' + ICO_INFO + '</button>' +
            '</div>' +
          '</div>' +
          ctrlHtml +
        '</article>';
      }

      function appendCards(parts, items) {
        var deckList = [];
        var tileList = [];
        items.forEach(function (src) {
          if (isParamCard(src)) deckList.push(src);
          else tileList.push(src);
        });
        if (deckList.length) parts.push('<div class="calc-deck">' + deckList.map(function (s) { return renderCard(s, true); }).join('') + '</div>');
        if (tileList.length) parts.push('<div class="calc-tiles">' + tileList.map(function (s) { return renderCard(s, false); }).join('') + '</div>');
      }

      var bodyParts = [];
      if (subBarHtml) bodyParts.push(subBarHtml);
      var hasMultiSub = curMode === 'wd' && catSubCounts[cat.id] && Object.keys(catSubCounts[cat.id]).length > 1;
      if (hasMultiSub) {
        var subOrder = [];
        var subBuckets = Object.create(null);
        filtered.forEach(function (src) {
          var key = src.sub || '其他';
          if (!subBuckets[key]) { subBuckets[key] = []; subOrder.push(key); }
          subBuckets[key].push(src);
        });
        subOrder.forEach(function (subName) {
          var subItems = subBuckets[subName];
          if (!subItems || !subItems.length) return;
          bodyParts.push('<h3 class="calc-subhead"><span>' + esc(subName) + '</span><span class="calc-subhead-cnt">' + subItems.length + '</span></h3>');
          appendCards(bodyParts, subItems);
        });
      } else {
        appendCards(bodyParts, filtered);
      }

      htmlParts.push(
        '<section class="calc-group' + (isCollapsed ? ' is-collapsed' : '') + '" data-group="' + esc(cat.id) + '">' +
          '<button type="button" class="calc-group-head" data-collapse="' + esc(cat.id) + '" aria-expanded="' + (!isCollapsed ? 'true' : 'false') + '">' +
            '<span class="calc-group-title-wrap">' +
              '<span class="calc-group-title">' + esc(cat.name) + '</span>' +
              (cat.blurb ? '<span class="calc-group-blurb">' + esc(cat.blurb) + '</span>' : '') +
            '</span>' +
            '<span class="calc-group-rule" aria-hidden="true"></span>' +
            '<span class="calc-group-right">' +
              '<span>' + (activeInGroup ? '<b>' + activeInGroup + '</b> / ' : '') + list.length + '</span>' +
              ICO_CHEV +
            '</span>' +
          '</button>' +
          '<div class="calc-group-body">' + bodyParts.join('') + '</div>' +
        '</section>'
      );
    });

    groupsEl.innerHTML = htmlParts.length ? htmlParts.join('') : '<div class="calc-empty">没有符合当前筛选条件的条目。</div>';
  }

  function renderAll() {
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

    var catName = src.cat;
    data.categories.forEach(function (c) { if (c.id === src.cat) catName = c.name; });
    var res = computeCurrent();
    var row = getRowMap(res)[src.id] || null;
    var badgeText = formatCardBadge(data, st, src, row);
    var active = E.isActive(src, st);
    var lockInfo = getLockInfo(data, st, src, row, res);

    var metaPills = ['<span class="calc-pill">' + esc(catName) + (src.sub ? ' · ' + esc(src.sub) : '') + '</span>'];
    metaPills.push('<span class="calc-pill is-ok">当前数值：' + esc(badgeText) + '</span>');
    if (src.artifact) metaPills.push('<span class="calc-pill is-art">神器：' + esc(src.artifact) + '</span>');
    if (src.chestMod) metaPills.push('<span class="calc-pill">胸甲抗性模组（上限 3 槽）</span>');
    if (src.setPieces) metaPills.push('<span class="calc-pill">护甲套装 ' + src.setPieces + ' 件</span>');

    var toggleBtnHtml = src.kind === 'toggle' && !lockInfo.locked
      ? '<button type="button" class="op' + (active ? '' : ' is-primary') + '" data-dlg-toggle="' + esc(src.id) + '">' + (active ? '取消启用' : '启用来源') + '</button>'
      : '';

    dialogEl.setAttribute('data-tone', toneOf(src));
    dialogEl.innerHTML =
      '<div class="calc-dlg-head calc-dlg-tone" data-tone="' + esc(toneOf(src)) + '">' +
        iconHtml(src, 'calc-dlg-ico') +
        '<div class="calc-dlg-titles">' +
          '<h2 id="calc-dlg-h" class="calc-dlg-title">' + esc(src.name) + '</h2>' +
          (src.en ? '<div class="calc-dlg-en">' + esc(src.en) + '</div>' : '') +
        '</div>' +
        '<button type="button" class="calc-dlg-close" data-dlg-close aria-label="关闭详情">' + ICO_CLOSE + '</button>' +
      '</div>' +
      '<div class="calc-dlg-body">' +
        '<div class="calc-dlg-meta">' + metaPills.join('') + '</div>' +
        (src.info ? '<div class="calc-dlg-p">' + formatRichInfo(src.info) + '</div>' : '') +
        (src.detail ? '<p class="calc-dlg-detail">' + esc(src.detail) + '</p>' : '') +
      '</div>' +
      '<div class="calc-dlg-foot">' +
        (src.href ? '<a class="op" href="' + esc(src.href) + '">查看站内资料 →</a>' : '<span></span>') +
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

  function commitState(nextState, skipGroups) {
    var data = curData();
    if (!data) return;
    states[curMode] = E.sanitizeState(data, nextState);
    syncUrl();
    updateModeButtons();
    var res = computeCurrent();
    renderSide(res);
    renderCatBar();
    if (!skipGroups) renderGroups(res);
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
    if (ui.cat[curMode] !== 'all' && ui.cat[curMode] !== src.cat) {
      ui.cat[curMode] = 'all';
      renderCatBar();
    }
    if (ui.collapsed[curMode][src.cat]) {
      ui.collapsed[curMode][src.cat] = false;
      renderGroups();
    }
    var card = groupsEl.querySelector('.calc-card[data-id="' + srcId + '"]');
    if (!card) {
      ui.query[curMode] = '';
      if (searchInputEl) searchInputEl.value = '';
      if (searchClearEl) searchClearEl.hidden = true;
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

  function toggleSource(srcId) {
    var data = curData();
    var st = curState();
    if (!data || !st) return;
    var src = findSource(data, srcId);
    if (!src) return;
    if (E.artifactLocked(data, st, src)) return;
    var next = Object.assign({}, st);
    var sk = sKey(src);
    if (src.kind === 'stacks' && src.stacks && src.stacks.zeroActive) {
      next[sk] = E.isActive(src, st) ? null : (src.stacks.initial || 0);
    } else {
      next[sk] = !E.isActive(src, st);
    }
    commitState(next, false);
  }

  function updateStatLive(srcId, rawVal, inputSource) {
    var data = curData();
    var st = curState();
    if (!data || !st) return;
    var src = findSource(data, srcId);
    if (!src) return;
    var inp = (src.stat && src.stat.input) || { min: 0, max: 200 };
    var min = inp.min !== undefined ? inp.min : 0;
    var max = inp.max !== undefined ? inp.max : 200;
    var n = Number(rawVal);
    if (isNaN(n)) n = 0;
    n = Math.max(min, Math.min(max, n));

    var next = Object.assign({}, st);
    next[sKey(src)] = n;
    ui.liveStatId = srcId;
    commitState(next, true);

    var card = groupsEl.querySelector('.calc-card[data-id="' + srcId + '"]');
    if (card) {
      var range = card.querySelector('[data-stat-range]');
      var num = card.querySelector('[data-stat-num]');
      if (range && inputSource !== 'range') range.value = String(n);
      if (num && inputSource !== 'num') num.value = String(n);
      var pct = ((n - min) / Math.max(1, max - min) * 100).toFixed(1) + '%';
      if (range) range.style.setProperty('--pct', pct);
      var blk = card.querySelector('.calc-stat-blk');
      if (blk) blk.classList.toggle('is-over100', n > 100);
      var hint = card.querySelector('.calc-stat-hint');
      if (hint) hint.textContent = n > 100 ? '超 100 强化区间' : '100 以上启用高档加成';
      var qcs = card.querySelectorAll('[data-stat-preset]');
      for (var i = 0; i < qcs.length; i++) qcs[i].setAttribute('aria-pressed', Number(qcs[i].getAttribute('data-val')) === n ? 'true' : 'false');
      var res = computeCurrent();
      var row = getRowMap(res)[src.id] || null;
      var badge = card.querySelector('.calc-val-badge');
      if (badge) badge.textContent = formatCardBadge(data, curState(), src, row);
      card.classList.toggle('is-on', E.isActive(src, curState()));
    }
  }

  function endStatLive() {
    if (!ui.liveStatId) return;
    ui.liveStatId = null;
    renderSide(computeCurrent());
  }

  function resetCurrentMode() {
    var data = curData();
    if (!data) return;
    states[curMode] = E.defaults(data);
    ui.error = null;
    syncUrl();
    renderAll();
  }

  function copyShareLink(btn) {
    syncUrl();
    var url = location.href;
    function flash() {
      if (!btn) return;
      btn.textContent = '已复制';
      clearTimeout(ui.copiedTimer);
      ui.copiedTimer = setTimeout(function () { btn.textContent = '复制链接'; }, 1500);
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(url).then(flash, flash);
    } else {
      flash();
    }
  }

  function switchMode(mode) {
    if (mode !== 'wd' && mode !== 'dr') return;
    if (mode === curMode && payloads[mode]) return;
    curMode = mode;
    if (searchInputEl) {
      searchInputEl.value = ui.query[curMode] || '';
      if (searchClearEl) searchClearEl.hidden = !ui.query[curMode];
    }
    ui.error = null;
    ui.loading = !payloads[mode];
    updateModeButtons();
    if (ui.loading) renderAll();
    loadModePayload(mode).then(function () {
      if (curMode !== mode) return;
      ui.loading = false;
      syncUrl();
      renderAll();
    }, function (err) {
      if (curMode !== mode) return;
      ui.loading = false;
      ui.error = {
        title: '数据载入失败',
        detail: (err && err.message) ? err.message : '网络请求异常，请稍后重试。',
        retry: function () { switchMode(mode); },
        reset: false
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
      ui.error = { title: '配装导入参数无效', detail: '无法解析配装标识：' + fromParam, reset: true };
      return loadModePayload(curMode).then(function () { renderAll(); });
    }
    ui.loading = true;
    renderAll();
    var shardUrl = '../builds/shards/' + encodeURIComponent(season) + '.json.gz';
    return Promise.all([
      BOOT.load(shardUrl, shardVer, { cache: 'starside-builds-v1' }),
      loadModePayload('dr'),
      loadModePayload('wd')
    ]).then(function (arr) {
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
        artifact: imported.artifact, drCount: (imported.matchedDR || []).length, wdCount: (imported.matchedWD || []).length
      };
      syncUrl();
      renderAll();
    }, function (err) {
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
    modeBtns.forEach(function (btn) {
      btn.addEventListener('click', function () { switchMode(btn.getAttribute('data-mode')); });
    });

    errBannerEl.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-err-act]');
      if (!b || !ui.error) return;
      var act = b.getAttribute('data-err-act');
      if (act === 'retry' && typeof ui.error.retry === 'function') { var fn = ui.error.retry; ui.error = null; fn(); }
      else if (act === 'reset') { ui.error = null; resetCurrentMode(); }
      else if (act === 'dismiss') { ui.error = null; renderBanners(); }
    });

    impBannerEl.addEventListener('click', function (ev) {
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
        if (act === 'copy') copyShareLink(sideAct);
        else if (act === 'reset') resetCurrentMode();
        return;
      }
      var rmBtn = t.closest('[data-remove-id]');
      if (rmBtn) { removeSource(rmBtn.getAttribute('data-remove-id')); return; }
      var jumpBtn = t.closest('[data-jump-id]');
      if (jumpBtn) { jumpToSource(jumpBtn.getAttribute('data-jump-id')); return; }
      var shBtn = t.closest('[data-shield]');
      if (shBtn) { ev.stopPropagation(); commitState(Object.assign({}, curState(), { __shield: shBtn.getAttribute('data-shield') }), false); return; }
      var prom = t.closest('[data-promote]');
      if (prom) { commitState(Object.assign({}, curState(), { __target: prom.getAttribute('data-promote') }), false); return; }
      var wdOpt = t.closest('[data-wd-opt]');
      if (wdOpt) { var stW = curState(); commitState(Object.assign({}, stW, { __enhanced: !stW.__enhanced }), false); return; }
      var prBtn = t.closest('[data-pressure]');
      if (prBtn) { commitState(Object.assign({}, curState(), { __pressure: prBtn.getAttribute('data-pressure') }), false); return; }
      var thBtn = t.closest('[data-threat]');
      if (thBtn) { commitState(Object.assign({}, curState(), { __threat: thBtn.getAttribute('data-threat') }), false); return; }
      var drOpt = t.closest('[data-dr-opt="twisted"]');
      if (drOpt) { var stD = curState(); commitState(Object.assign({}, stD, { __twisted: !stD.__twisted }), false); return; }
      var tipBtn = t.closest('[data-ehp-tip]');
      if (tipBtn) {
        var tipId = tipBtn.getAttribute('data-ehp-tip');
        ui.openTip = ui.openTip === tipId ? null : tipId;
        renderSide(computeCurrent());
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

    groupsEl.addEventListener('click', function (ev) {
      var t = ev.target;
      var infoBtn = t.closest('[data-info]');
      if (infoBtn) { ev.stopPropagation(); openDetailDialog(infoBtn.getAttribute('data-info')); return; }
      var colBtn = t.closest('[data-collapse]');
      if (colBtn) { var gid = colBtn.getAttribute('data-collapse'); ui.collapsed[curMode][gid] = !ui.collapsed[curMode][gid]; renderGroups(); return; }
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
        var nextM = Object.assign({}, curState());
        nextM[mKey(srcM)] = Number(modeBtn.getAttribute('data-idx'));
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
        nextS[sk] = (E.isActive(srcS, stS) && Number(stS[sk]) === v) ? 0 : v;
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
        var nv = Math.max(0, Math.min(si.max || 100, curN + delta));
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
      if (t.closest('input, select, button, a')) return;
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
      else if (t.hasAttribute('data-stack-num')) {
        var src = findSource(curData(), t.getAttribute('data-stack-num'));
        if (!src) return;
        var next = Object.assign({}, curState());
        next[sKey(src)] = Number(t.value || 0);
        commitState(next, true);
      }
    });

    groupsEl.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.hasAttribute('data-mode-select')) {
        var srcM = findSource(curData(), t.getAttribute('data-mode-select'));
        if (!srcM) return;
        var nextM = Object.assign({}, curState());
        nextM[mKey(srcM)] = Number(t.value);
        commitState(nextM, false);
      } else if (t.hasAttribute('data-stat-range') || t.hasAttribute('data-stat-num')) {
        endStatLive();
      } else if (t.hasAttribute('data-stack-num')) {
        renderAll();
      }
    });

    groupsEl.addEventListener('pointerup', endStatLive);
    groupsEl.addEventListener('focusout', function (ev) {
      if (ev.target && (ev.target.hasAttribute('data-stat-range') || ev.target.hasAttribute('data-stat-num'))) endStatLive();
    });
  }

  function loadInitial(sParam) {
    var mode = curMode;
    ui.loading = true;
    renderAll();
    loadModePayload(mode).then(function (data) {
      if (curMode !== mode) return;
      ui.loading = false;
      if (sParam) {
        var dec = E.decodeShare(data, sParam);
        if (!dec || !dec.ok) {
          states[mode] = E.defaults(data);
          ui.error = { title: '分享链接无效', detail: '参数 ?s= 格式损坏或版本不兼容，已回退默认状态。', reset: true };
        } else {
          states[mode] = E.sanitizeState(data, dec.state);
        }
      }
      renderAll();
    }, function (err) {
      if (curMode !== mode) return;
      ui.loading = false;
      ui.error = { title: '数据载入失败', detail: (err && err.message) ? err.message : '无法加载计算器数据，请检查网络后重试。', retry: function () { loadInitial(sParam); } };
      renderAll();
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
    curMode = sp.get('m') === 'dr' ? 'dr' : 'wd';
    var fromParam = sp.get('from');
    var miParam = sp.get('mi');
    var sParam = sp.get('s');
    updateModeButtons();
    if (fromParam) { runBuildImport(fromParam, miParam); return; }
    loadInitial(sParam);
  }

  boot();
})();
