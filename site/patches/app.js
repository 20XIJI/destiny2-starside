(function () {
  'use strict';

  var app = document.getElementById('pt-app');
  var bar = document.getElementById('pt-bar');
  var rail = document.getElementById('pt-rail');
  var stage = document.getElementById('pt-stage');
  if (!app || !bar || !rail || !stage) return;

  var ver = app.dataset.ver || '';
  var data = null;
  var kinds = [];
  var glyphs = Object.create(null);
  var patches = [];
  var lines = [];
  var enLines = null;
  var enVer = '';
  var enLoading = false;
  var enErr = '';
  var pendingInitialQuerySelect = false;
  var entities = [];
  var entityByRef = Object.create(null);
  var patchByUid = Object.create(null);
  var patchEntitiesCache = Object.create(null);

  var mode = 'entities'; // 'entities' | 'patches'
  var curKind = -1;
  var curSort = 'group'; // 'group' (分类+组内频次) | 'count' (全库频次) | 'recent' (近期)
  var expandedGroups = Object.create(null);
  var GROUP_PREVIEW_N = 6;
  var curQuery = '';
  var curEntityIdx = 0;
  var curPatchIdx = 0;
  var showBalance = true;
  var showFix = true;
  var showRelated = true;
  var showEn = false;

  var pyLoading = false;
  var searchTimer = 0;
  var searchEl = null;
  var clearEl = null;
  var kbdEl = null;
  var listEl = null;
  var railCountEl = null;
  var statEl = null;
  var catRowEl = null;
  var catBtns = [];
  var modeBtns = [];

  var CHANGE_LABEL = ['改动', '修复', '重做'];
  var CHANGE_CLS = ['is-balance', 'is-fix', 'is-rework'];
  var NUM_RE = /(\[PvP\]|PvP|[+-]?\d+(?:\.\d+)?(?:%|x|倍|秒|米|层|发|点)?(?:\s*→\s*[+-]?\d+(?:\.\d+)?(?:%|x|倍|秒|米|层|发|点)?)?)/g;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatZh(raw) {
    var safe = esc(raw);
    return safe.replace(NUM_RE, function (m) {
      if (m === '[PvP]' || m === 'PvP') return '<span class="pvp">' + m + '</span>';
      return '<b>' + m + '</b>';
    });
  }

  function kindKey(kindIdx) {
    return kinds[kindIdx] ? kinds[kindIdx][0] : '';
  }

  function isExoticKind(kindIdx) {
    var k = kindKey(kindIdx);
    return k === 'exotic_armor' || k === 'exotic_weapon' || k === 'exotic_spirit';
  }

  function detailPageLabel(pageUrl, kindIdx) {
    var u = String(pageUrl || '');
    if (u.indexOf('/weapon-perks/') >= 0) return '武器 Perk 详解';
    if (u.indexOf('/weapon-frames/') >= 0) return '武器框架表';
    if (u.indexOf('/exotic-armor/') >= 0) return '异域护甲详解';
    if (u.indexOf('/exotic-weapon/') >= 0) return '异域武器详解';
    if (u.indexOf('/elements/') >= 0) return '技能详解';
    var k = kindKey(kindIdx);
    if (k === 'exotic_armor' || k === 'exotic_spirit') return '异域护甲详解';
    if (k === 'exotic_weapon') return '异域武器详解';
    if (k === 'weapon_perk') return '武器 Perk 详解';
    if (k === 'weapon_type') return '武器框架表';
    return '技能详解';
  }

  function formatVia(viaStr) {
    if (!viaStr) return { short: '', full: '' };
    var parts = viaStr.split(' / ');
    if (parts.length <= 3) return { short: viaStr, full: viaStr };
    return { short: parts.slice(0, 3).join(' / ') + ' 等 ' + parts.length + ' 项', full: viaStr };
  }

  function shortPatchTitle(title) {
    return String(title || '')
      .replace(/^Destiny(?:\s+2)?\s+/i, '')
      .replace(/^(Update|Hotfix)\s*-\s*/i, '$1 ')
      .replace(/^((?:Update|Hotfix)\s+\d+(?:\.\d+)+)\s*[-–—]\s*.*$/i, '$1')
      .replace(/\.+$/, '')
      .trim();
  }

  function shortSecPath(secStr) {
    return String(secStr || '').replace(/^Gameplay and Investment\s*>\s*/i, '');
  }

  function scrollStageTop() {
    var layout = document.getElementById('pt-layout');
    if (!layout) return;
    var stick = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--stick'), 10) || 45;
    var top = layout.getBoundingClientRect().top + window.scrollY - stick - 12;
    if (window.scrollY > top) {
      window.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
    }
  }

  function iconHtml(iconRel, zh, cls, isExotic, size) {
    var sz = size || 32;
    if (iconRel && iconRel.indexOf('svg:') === 0) {
      var g = glyphs[iconRel.slice(4)];
      if (g) {
        return '<span class="' + cls + '-svg" aria-hidden="true"><svg viewBox="' + esc(g[0]) + '">' + g[1] + '</svg></span>';
      }
    }
    if (iconRel) {
      var lazy = sz <= 32 ? ' loading="lazy"' : '';
      return '<img class="' + cls + (isExotic ? ' is-exotic' : '') + '" src="../' + esc(iconRel) + '" alt="" width="' + sz + '" height="' + sz + '"' + lazy + ' decoding="async">';
    }
    var glyph = (zh || '?').slice(0, 2);
    return '<span class="' + cls + '-ph" aria-hidden="true">' + esc(glyph) + '</span>';
  }

  function ensureEnLines() {
    if (enLines || enLoading) return;
    var boot = window.starsideBoot;
    if (!boot || typeof boot.load !== 'function') return;
    enLoading = true;
    enErr = '';
    boot.load('en.json.gz', enVer, { strict: true }).then(function (payload) {
      enLoading = false;
      enLines = (payload && payload.lines) || [];
      if (showEn) renderStage();
    }, function (err) {
      enLoading = false;
      var msg = err && err.message ? String(err.message) : '';
      enErr = msg.indexOf('版本不匹配') >= 0
        ? '页面数据已更新，请刷新页面后再对照英文原文。'
        : '英文原文载入失败，请稍后重试。';
      console.error('[patches] 英文原文载入失败：', err);
      if (showEn) renderStage();
    });
  }

  function loadPinyin() {
    if ((window.starsidePy && typeof window.starsidePy.match === 'function') || pyLoading) return;
    var boot = window.starsideBoot;
    if (!boot || typeof boot.ensurePinyin !== 'function') return;
    pyLoading = true;
    boot.ensurePinyin(function () {
      pyLoading = false;
      if (pendingInitialQuerySelect && curQuery) {
        pendingInitialQuerySelect = false;
        var hits = getFilteredEntityIndices();
        if (hits.length) {
          mode = 'entities';
          curEntityIdx = hits[0];
        } else {
          var phits = getFilteredPatchIndices();
          if (phits.length) {
            mode = 'patches';
            curPatchIdx = phits[0];
          }
        }
        syncModeButtons();
        renderRail();
        renderStage();
        syncUrl();
      } else if (curQuery) {
        renderRail();
      }
    }, { onError: function () { pyLoading = false; } });
  }

  function matchText(zh, en, extra, term) {
    if (zh.toLowerCase().indexOf(term) >= 0) return true;
    if (en.toLowerCase().indexOf(term) >= 0) return true;
    if (extra && extra.toLowerCase().indexOf(term) >= 0) return true;
    if (window.starsidePy && typeof window.starsidePy.match === 'function') {
      if (window.starsidePy.match(zh, term)) return true;
    }
    return false;
  }

  function matchTerms(zh, en, extra, terms) {
    for (var i = 0; i < terms.length; i++) {
      if (!matchText(zh, en, extra, terms[i])) return false;
    }
    return true;
  }

  function parseQueryTerms(q) {
    return String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function syncUrl() {
    try {
      var u = new URL(location.href);
      u.searchParams.delete('e');
      u.searchParams.delete('p');
      u.searchParams.delete('q');
      if (mode === 'entities' && entities[curEntityIdx]) {
        u.searchParams.set('e', entities[curEntityIdx][0]);
      } else if (mode === 'patches' && patches[curPatchIdx]) {
        u.searchParams.set('p', patches[curPatchIdx][0]);
      }
      if (curQuery.trim()) u.searchParams.set('q', curQuery.trim());
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch {
      // ignore under file://
    }
  }

  function readInitialUrl() {
    try {
      var sp = new URLSearchParams(location.search);
      var q = sp.get('q') || '';
      var eRef = sp.get('e') || '';
      var pUid = sp.get('p') || '';
      if (q) {
        curQuery = q;
        loadPinyin();
      }
      if (pUid && Object.prototype.hasOwnProperty.call(patchByUid, pUid)) {
        mode = 'patches';
        curPatchIdx = patchByUid[pUid];
      } else if (eRef && Object.prototype.hasOwnProperty.call(entityByRef, eRef)) {
        mode = 'entities';
        curEntityIdx = entityByRef[eRef];
      } else if (q) {
        var hits = getFilteredEntityIndices();
        if (hits.length) {
          curEntityIdx = hits[0];
        } else {
          var phits = getFilteredPatchIndices();
          if (phits.length) {
            mode = 'patches';
            curPatchIdx = phits[0];
          } else {
            pendingInitialQuerySelect = true;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  function syncModeButtons() {
    for (var i = 0; i < modeBtns.length; i++) {
      modeBtns[i].setAttribute('aria-pressed', modeBtns[i].dataset.mode === mode ? 'true' : 'false');
    }
    if (catRowEl) catRowEl.hidden = (mode !== 'entities');
  }

  function clearQuery() {
    clearTimeout(searchTimer);
    curQuery = '';
    if (searchEl) searchEl.value = '';
    updateSearchUi();
  }

  function buildBar() {
    var html = [];
    html.push('<div class="pt-bar-top">');
    html.push('<div class="tuck-row pt-modes" role="group" aria-label="查看方式">');
    html.push('<button type="button" class="toggle" data-mode="entities" aria-pressed="true">按物品查轨迹</button>');
    html.push('<button type="button" class="toggle" data-mode="patches" aria-pressed="false">按版本查汇总</button>');
    html.push('</div>');
    html.push('<div class="pt-bar-right">');
    html.push('<div class="pt-search-wrap">');
    html.push('<input type="search" class="tool-search" id="pt-search" autocomplete="off" spellcheck="false" placeholder="搜索物品名、英文、拼音或版本号" aria-label="检索改动轨迹">');
    html.push('<span class="pt-kbd" id="pt-kbd" aria-hidden="true">/</span>');
    html.push('<button type="button" class="pt-clear" id="pt-clear" aria-label="清空搜索" hidden>&times;</button>');
    html.push('</div>');
    html.push('<div class="pt-bar-meta"><span class="pt-stat" id="pt-stat"></span></div>');
    html.push('</div>');
    html.push('</div>');
    html.push('<div class="tool-chips pt-cats" id="pt-cats" role="group" aria-label="物品类别"></div>');
    bar.innerHTML = html.join('');

    searchEl = document.getElementById('pt-search');
    clearEl = document.getElementById('pt-clear');
    kbdEl = document.getElementById('pt-kbd');
    statEl = document.getElementById('pt-stat');
    catRowEl = document.getElementById('pt-cats');
    modeBtns = Array.prototype.slice.call(bar.querySelectorAll('[data-mode]'));

    if (statEl) {
      statEl.innerHTML = '<b>' + data.totalPatches + '</b> 篇补丁 · 2017–2026';
    }

    var catsHtml = ['<button type="button" class="toggle pt-cat-btn" data-kind="-1" aria-pressed="true">全部 <i>' + entities.length + '</i></button>'];
    for (var i = 0; i < kinds.length; i++) {
      catsHtml.push('<button type="button" class="toggle pt-cat-btn" data-kind="' + i + '" aria-pressed="false">' + esc(kinds[i][1]) + ' <i>0</i></button>');
    }
    if (catRowEl) {
      catRowEl.innerHTML = catsHtml.join('');
      catBtns = Array.prototype.slice.call(catRowEl.querySelectorAll('.pt-cat-btn'));
    }

    bar.addEventListener('click', function (ev) {
      var t = ev.target instanceof Element ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.dataset.mode) {
        setMode(t.dataset.mode);
      } else if (t.dataset.kind != null) {
        curKind = parseInt(t.dataset.kind, 10);
        updateCatPressed();
        renderRail();
        selectFirstVisible();
      } else if (t.id === 'pt-clear' && searchEl) {
        pendingInitialQuerySelect = false;
        clearQuery();
        renderRail();
        syncUrl();
        searchEl.focus();
      }
    });

    if (searchEl) {
      searchEl.value = curQuery;
      updateSearchUi();
      searchEl.addEventListener('focus', loadPinyin);
      searchEl.addEventListener('input', function () {
        pendingInitialQuerySelect = false;
        loadPinyin();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () {
          curQuery = searchEl.value || '';
          updateSearchUi();
          renderRail();
          syncUrl();
        }, 80);
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (ev.key === '/' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        var ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
        if (searchEl) {
          ev.preventDefault();
          searchEl.focus();
          searchEl.select();
        }
      } else if (ev.key === 'Escape' && document.activeElement === searchEl && searchEl.value) {
        pendingInitialQuerySelect = false;
        clearQuery();
        renderRail();
        syncUrl();
      }
    });
  }

  function updateSearchUi() {
    var has = !!(curQuery && curQuery.trim());
    if (clearEl) clearEl.hidden = !has;
    if (kbdEl) kbdEl.hidden = has;
  }

  function updateCatPressed() {
    for (var i = 0; i < catBtns.length; i++) {
      var k = parseInt(catBtns[i].dataset.kind, 10);
      catBtns[i].setAttribute('aria-pressed', k === curKind ? 'true' : 'false');
    }
  }

  function setMode(nextMode) {
    if (mode === nextMode) return;
    pendingInitialQuerySelect = false;
    mode = nextMode;
    syncModeButtons();
    renderRail();
    renderStage();
    syncUrl();
  }

  function getFilteredEntityIndices() {
    var terms = parseQueryTerms(curQuery);
    var kindCounts = Array.from({ length: kinds.length }, function () { return 0; });
    var out = [];
    for (var i = 0; i < entities.length; i++) {
      var e = entities[i];
      if (terms.length && !matchTerms(e[2], e[3], e[6], terms)) continue;
      kindCounts[e[1]]++;
      if (curKind >= 0 && e[1] !== curKind) continue;
      out.push(i);
    }
    if (catBtns.length) {
      var total = 0;
      for (var k = 0; k < kindCounts.length; k++) total += kindCounts[k];
      catBtns[0].querySelector('i').textContent = String(total);
      for (var j = 0; j < kindCounts.length; j++) {
        var btn = catBtns[j + 1];
        if (!btn) continue;
        btn.querySelector('i').textContent = String(kindCounts[j]);
        btn.classList.toggle('is-zero', kindCounts[j] === 0);
      }
    }
    if (curSort === 'recent') {
      out.sort(function (a, b) {
        var da = entities[a][11] || '';
        var db = entities[b][11] || '';
        if (da !== db) return db.localeCompare(da);
        return entities[b][9] - entities[a][9] || entities[b][10] - entities[a][10];
      });
    } else {
      out.sort(function (a, b) {
        if (entities[b][9] !== entities[a][9]) return entities[b][9] - entities[a][9];
        if (entities[b][10] !== entities[a][10]) return entities[b][10] - entities[a][10];
        return (entities[b][11] || '').localeCompare(entities[a][11] || '');
      });
    }
    return out;
  }

  function getFilteredPatchIndices() {
    var terms = parseQueryTerms(curQuery);
    var out = [];
    for (var i = 0; i < patches.length; i++) {
      var p = patches[i];
      if (terms.length && !matchTerms(p[3] + ' ' + p[4], p[5], p[1] + ' ' + p[2], terms)) continue;
      out.push(i);
    }
    return out;
  }

  function selectFirstVisible() {
    if (mode === 'entities') {
      var vis = getFilteredEntityIndices();
      if (vis.length && vis.indexOf(curEntityIdx) < 0) {
        curEntityIdx = vis[0];
        renderRail();
        renderStage();
        syncUrl();
      }
    } else {
      var pvis = getFilteredPatchIndices();
      if (pvis.length && pvis.indexOf(curPatchIdx) < 0) {
        curPatchIdx = pvis[0];
        renderRail();
        renderStage();
        syncUrl();
      }
    }
  }

  function renderRail() {
    if (!rail.firstChild) {
      rail.innerHTML = '<div class="pt-rail-hd"><div class="pt-sort" id="pt-sort"></div><span class="pt-rail-count" id="pt-rail-count"></span></div><div class="pt-list" id="pt-list"></div>';
      railCountEl = document.getElementById('pt-rail-count');
      listEl = document.getElementById('pt-list');
      var sortBox = document.getElementById('pt-sort');
      if (sortBox) {
        sortBox.addEventListener('click', function (ev) {
          var b = ev.target instanceof Element ? ev.target.closest('[data-sort]') : null;
          if (!b) return;
          curSort = b.dataset.sort;
          renderRail();
        });
      }
      if (listEl) {
        listEl.addEventListener('click', function (ev) {
          var swBtn = ev.target instanceof Element ? ev.target.closest('button[data-switch-mode]') : null;
          if (swBtn) {
            setMode(swBtn.dataset.switchMode);
            selectFirstVisible();
            return;
          }
          var gbtn = ev.target instanceof Element ? ev.target.closest('button[data-grp]') : null;
          if (gbtn) {
            var gk = gbtn.dataset.grp;
            expandedGroups[gk] = !expandedGroups[gk];
            renderRail();
            return;
          }
          var b = ev.target instanceof Element ? ev.target.closest('button[data-idx]') : null;
          if (!b) return;
          pendingInitialQuerySelect = false;
          var idx = parseInt(b.dataset.idx, 10);
          if (mode === 'entities') {
            curEntityIdx = idx;
          } else {
            curPatchIdx = idx;
          }
          renderRail();
          renderStage();
          syncUrl();
          scrollStageTop();
        });
      }
    }

    var sortEl = document.getElementById('pt-sort');
    if (mode === 'entities') {
      var idxs = getFilteredEntityIndices();
      var isNarrowed = !!(curQuery.trim() || curKind >= 0);
      if (railCountEl) {
        railCountEl.innerHTML = isNarrowed ? '命中 <b>' + idxs.length + '</b> 件' : '';
        railCountEl.hidden = !isNarrowed;
      }
      if (sortEl) {
        sortEl.hidden = false;
        sortEl.innerHTML =
          '<button type="button" class="pt-sort-btn" data-sort="group" aria-pressed="' + (curSort === 'group' ? 'true' : 'false') + '">分类</button>' +
          '<button type="button" class="pt-sort-btn" data-sort="count" aria-pressed="' + (curSort === 'count' ? 'true' : 'false') + '">频次</button>' +
          '<button type="button" class="pt-sort-btn" data-sort="recent" aria-pressed="' + (curSort === 'recent' ? 'true' : 'false') + '">近期</button>';
      }
      if (!idxs.length) {
        var phits = curQuery.trim() ? getFilteredPatchIndices() : [];
        listEl.innerHTML = phits.length
          ? '<div class="pt-rail-empty"><p class="tool-empty">未找到匹配物品</p><button type="button" class="op is-sm is-quiet" data-switch-mode="patches">切到按版本查（命中 ' + phits.length + ' 篇）</button></div>'
          : '<p class="tool-empty">未找到匹配物品</p>';
        return;
      }

      function renderItemBtn(ei) {
        var e = entities[ei];
        var isExo = isExoticKind(e[1]);
        return (
          '<button type="button" class="pt-item" data-idx="' + ei + '" aria-current="' + (ei === curEntityIdx ? 'true' : 'false') + '">' +
          iconHtml(e[4], e[2], 'pt-ico', isExo) +
          '<span class="pt-item-tx">' +
          '<span class="pt-item-nm' + (isExo ? ' is-exotic' : '') + '">' + esc(e[2]) + '</span>' +
          '<span class="pt-item-sub">' + esc(e[3]) + '</span>' +
          '</span>' +
          '<span class="pt-item-cnt">' + e[9] + '</span>' +
          '</button>'
        );
      }

      if (curSort === 'group' && curKind < 0) {
        var hasQuery = !!curQuery.trim();
        var buckets = Array.from({ length: kinds.length }, function () { return []; });
        for (var bi = 0; bi < idxs.length; bi++) {
          buckets[entities[idxs[bi]][1]].push(idxs[bi]);
        }
        var gbuf = [];
        for (var ki = 0; ki < kinds.length; ki++) {
          var arr = buckets[ki];
          if (!arr.length) continue;
          var isExp = hasQuery || !!expandedGroups[ki];
          var lim = isExp ? arr.length : Math.min(GROUP_PREVIEW_N, arr.length);
          var shown = arr.slice(0, lim);
          // Ensure currently selected entity stays visible inside its group
          if (!isExp && arr.indexOf(curEntityIdx) >= lim) {
            shown.push(curEntityIdx);
          }
          gbuf.push('<div class="pt-grp">');
          gbuf.push(
            '<button type="button" class="pt-grp-hd" data-grp="' + ki + '" aria-expanded="' + (isExp ? 'true' : 'false') + '">' +
            '<span>' + esc(kinds[ki][1]) + '</span>' +
            '<span class="pt-grp-cnt">' + arr.length + '</span>' +
            '</button>'
          );
          for (var si = 0; si < shown.length; si++) {
            gbuf.push(renderItemBtn(shown[si]));
          }
          if (!isExp && arr.length > shown.length) {
            gbuf.push('<button type="button" class="pt-grp-more" data-grp="' + ki + '">展开其余 ' + (arr.length - shown.length) + ' 项</button>');
          } else if (isExp && !hasQuery && arr.length > GROUP_PREVIEW_N) {
            gbuf.push('<button type="button" class="pt-grp-more" data-grp="' + ki + '">收起</button>');
          }
          gbuf.push('</div>');
        }
        listEl.innerHTML = gbuf.join('');
      } else {
        var buf = [];
        for (var i = 0; i < idxs.length; i++) {
          buf.push(renderItemBtn(idxs[i]));
        }
        listEl.innerHTML = buf.join('');
      }
    } else {
      var pidxs = getFilteredPatchIndices();
      if (railCountEl) {
        railCountEl.hidden = false;
        railCountEl.innerHTML = curQuery.trim()
          ? '命中 <b>' + pidxs.length + '</b> 篇'
          : '含沙盒改动 <b>' + pidxs.length + '</b> 篇';
      }
      if (sortEl) sortEl.hidden = true;
      if (!pidxs.length) {
        var ehits = curQuery.trim() ? getFilteredEntityIndices() : [];
        listEl.innerHTML = ehits.length
          ? '<div class="pt-rail-empty"><p class="tool-empty">未找到匹配版本</p><button type="button" class="op is-sm is-quiet" data-switch-mode="entities">切到按物品查（命中 ' + ehits.length + ' 件）</button></div>'
          : '<p class="tool-empty">未找到匹配版本</p>';
        return;
      }
      var pbuf = [];
      for (var j = 0; j < pidxs.length; j++) {
        var pi = pidxs[j];
        var p = patches[pi];
        pbuf.push(
          '<button type="button" class="pt-item" data-idx="' + pi + '" aria-current="' + (pi === curPatchIdx ? 'true' : 'false') + '">' +
          '<span class="pt-season-tag" aria-hidden="true">' + esc(p[3]) + '</span>' +
          '<span class="pt-item-tx">' +
          '<span class="pt-item-nm">' + esc(p[2]) + '</span>' +
          '<span class="pt-item-sub">' + esc(p[1] + ' · ' + p[4]) + '</span>' +
          '</span>' +
          '<span class="pt-item-cnt">' + p[7] + '</span>' +
          '</button>'
        );
      }
      listEl.innerHTML = pbuf.join('');
    }
  }

  function renderBulletsHtml(lItems) {
    var html = ['<ul class="pt-bullets">'];
    for (var i = 0; i < lItems.length; i++) {
      var ind = lItems[i][0];
      var lidx = lItems[i][1];
      var zh = lines[lidx] || '';
      var en = enLines ? (enLines[lidx] || '') : '';
      html.push('<li class="pt-bullet' + (ind > 0 ? ' is-sub' : '') + '">');
      html.push('<span class="pt-zh">' + formatZh(zh || en) + '</span>');
      if (showEn && en && en !== zh) {
        html.push('<span class="pt-en-line">' + esc(en) + '</span>');
      }
      html.push('</li>');
    }
    html.push('</ul>');
    return html.join('');
  }

  function renderEntityStage() {
    var e = entities[curEntityIdx];
    if (!e) {
      stage.innerHTML = '<div class="pt-empty-inline">请选择左侧条目查看完整改动轨迹。</div>';
      return;
    }
    var isExo = isExoticKind(e[1]);
    var kindLabel = kinds[e[1]] ? kinds[e[1]][1] : '';
    var parentIdx = e[7];
    var spiritIdxs = e[8] || [];
    var timeline = e[12] || [];

    var opsHtml = [];
    if (e[5]) {
      opsHtml.push('<a class="op is-sm is-quiet" href="' + esc(e[5]) + '">' + detailPageLabel(e[5], e[1]) + '</a>');
    }
    if (parentIdx >= 0 && entities[parentIdx]) {
      opsHtml.push('<button type="button" class="op is-sm is-quiet" data-jump-entity="' + parentIdx + '">本体：' + esc(entities[parentIdx][2]) + '</button>');
    }
    for (var s = 0; s < spiritIdxs.length; s++) {
      var si = spiritIdxs[s];
      if (entities[si]) {
        opsHtml.push('<button type="button" class="op is-sm is-quiet" data-jump-entity="' + si + '">职业金：' + esc(entities[si][2]) + '</button>');
      }
    }

    var hero = [
      '<section class="pt-hero">',
      '<div class="pt-hero-top">',
      iconHtml(e[4], e[2], 'pt-hero-ico', isExo, 56),
      '<div class="pt-hero-id">',
      '<h2 class="pt-hero-title' + (isExo ? ' is-exotic' : '') + '">' + esc(e[2]) + ' <span class="pt-hero-en">' + esc(e[3]) + '</span></h2>',
      '<div class="pt-hero-meta">',
      '<span>' + esc(kindLabel) + '</span>',
      '<span class="pt-meta-sep" aria-hidden="true">·</span>',
      '<span><b>' + e[9] + '</b> 个版本 / <b>' + e[10] + '</b> 条记录</span>',
      e[11] ? '<span class="pt-meta-sep" aria-hidden="true">·</span><span>最近 <b>' + esc(e[11]) + '</b></span>' : '',
      '</div>',
      '</div>',
      opsHtml.length ? '<div class="pt-hero-ops">' + opsHtml.join('') + '</div>' : '',
      '</div>',
      '<div class="pt-hero-ctrl">',
      '<div class="pt-filters tuck-row">',
      '<button type="button" class="toggle" data-f="balance" aria-pressed="' + (showBalance ? 'true' : 'false') + '">改动 / 重做</button>',
      '<button type="button" class="toggle" data-f="fix" aria-pressed="' + (showFix ? 'true' : 'false') + '">修复</button>',
      '<button type="button" class="toggle" data-f="related" aria-pressed="' + (showRelated ? 'true' : 'false') + '">跨项联动</button>',
      '</div>',
      '<div class="tuck-row">',
      '<button type="button" class="toggle" data-f="en" aria-pressed="' + (showEn ? 'true' : 'false') + '">' + (showEn && enLoading ? '载入英文原文…' : '英文原文对照') + '</button>',
      '</div>',
      '</div>',
      showEn && enErr
        ? '<div class="pt-en-err" role="alert"><span>' + esc(enErr) + '</span>' +
          (enErr.indexOf('刷新') >= 0
            ? '<button type="button" class="op is-sm is-quiet" data-en-act="reload">刷新页面</button>'
            : '<button type="button" class="op is-sm is-quiet" data-en-act="retry">重试</button>') +
          '</div>'
        : '',
      '</section>',
    ].join('');

    // Group filtered patch nodes by season
    var seasonsOrder = [];
    var bySeason = Object.create(null);
    for (var i = 0; i < timeline.length; i++) {
      var pidx = timeline[i][0];
      var entries = timeline[i][1];
      var kept = [];
      for (var j = 0; j < entries.length; j++) {
        var ent = entries[j];
        var role = ent[0];
        var chg = ent[1];
        if (role === 1 && !showRelated) continue;
        if (chg === 1 && !showFix) continue;
        if (chg !== 1 && !showBalance) continue;
        kept.push(ent);
      }
      if (!kept.length) continue;
      var p = patches[pidx];
      var skey = p[3] + '|' + p[4];
      if (!bySeason[skey]) {
        bySeason[skey] = { code: p[3], name: p[4], nodes: [] };
        seasonsOrder.push(skey);
      }
      bySeason[skey].nodes.push({ patchIdx: pidx, patch: p, entries: kept });
    }

    if (!seasonsOrder.length) {
      stage.innerHTML = hero + '<div class="pt-empty-inline">当前筛选条件下无记录，可打开上方的「改动 / 修复 / 跨项联动」开关。</div>';
      return;
    }

    var tl = ['<div class="pt-tl">'];
    for (var si2 = 0; si2 < seasonsOrder.length; si2++) {
      var sg = bySeason[seasonsOrder[si2]];
      tl.push('<section class="pt-season">');
      tl.push('<div class="pt-season-hd"><span class="pt-season-code">' + esc(sg.code) + '</span><span class="pt-season-name">' + esc(sg.name) + '</span><span class="pt-season-rule" aria-hidden="true"></span></div>');
      tl.push('<div class="pt-nodes">');
      for (var ni = 0; ni < sg.nodes.length; ni++) {
        var nd = sg.nodes[ni];
        var p2 = nd.patch;
        var hasRework = false;
        var hasDirect = false;
        var allFix = true;
        var tags = Object.create(null);
        for (var ei2 = 0; ei2 < nd.entries.length; ei2++) {
          var en2 = nd.entries[ei2];
          if (en2[0] === 0) hasDirect = true;
          if (en2[1] === 2) hasRework = true;
          if (en2[1] !== 1) allFix = false;
          tags[en2[1]] = true;
        }
        var nodeCls = 'pt-node' + (hasRework ? ' is-rework' : allFix ? ' is-fix-only' : !hasDirect ? ' is-rel-only' : '');
        var stHtml = [];
        [2, 0, 1].forEach(function (c) {
          if (tags[c]) stHtml.push('<span class="pt-st ' + CHANGE_CLS[c] + '">' + CHANGE_LABEL[c] + '</span>');
        });
        if (!hasDirect) stHtml.push('<span class="pt-st is-related">仅联动</span>');

        tl.push('<article class="' + nodeCls + '">');
        tl.push('<header class="pt-node-hd">');
        tl.push('<button type="button" class="pt-pent-jump" data-jump-patch="' + nd.patchIdx + '"><span class="pt-ver">' + esc(shortPatchTitle(p2[5])) + '</span></button>');
        tl.push('<span class="pt-date">' + esc(p2[1]) + '</span>');
        if (stHtml.length) {
          tl.push('<span class="pt-status">' + stHtml.join('<span class="pt-meta-sep" aria-hidden="true">/</span>') + '</span>');
        }
        if (p2[6]) {
          tl.push('<a class="pt-src-link" href="' + esc(p2[6]) + '" target="_blank" rel="noopener">官方公告 ↗</a>');
        }
        tl.push('</header>');

        tl.push('<div class="pt-entry-group">');
        for (var k2 = 0; k2 < nd.entries.length; k2++) {
          var entry = nd.entries[k2];
          var isRel = entry[0] === 1;
          var viaStr = entry[2];
          var viaIdx = entry[3];
          var secStr = showEn ? shortSecPath(entry[4]) : '';
          tl.push('<div class="pt-entry">');
          if (isRel || secStr) {
            tl.push('<div class="pt-entry-meta">');
            if (isRel) {
              var vf = formatVia(viaStr);
              tl.push('<span class="pt-via-k">联动</span>');
              if (viaIdx >= 0) {
                tl.push('<button type="button" class="pt-via-btn" data-jump-entity="' + viaIdx + '" title="' + esc(vf.full) + '">' + esc(vf.short) + '</button>');
              } else if (vf.short) {
                tl.push('<span class="pt-via-text" title="' + esc(vf.full) + '">' + esc(vf.short) + '</span>');
              }
            }
            if (secStr) {
              if (isRel) tl.push('<span class="pt-meta-sep" aria-hidden="true">·</span>');
              tl.push('<span class="pt-sec-path">' + esc(secStr) + '</span>');
            }
            tl.push('</div>');
          }
          tl.push(renderBulletsHtml(entry[5]));
          tl.push('</div>');
        }
        tl.push('</div>');
        tl.push('</article>');
      }
      tl.push('</div>');
      tl.push('</section>');
    }
    tl.push('</div>');
    stage.innerHTML = hero + tl.join('');
  }

  function getEntitiesForPatch(pIdx) {
    if (patchEntitiesCache[pIdx]) return patchEntitiesCache[pIdx];
    var hits = [];
    for (var i = 0; i < entities.length; i++) {
      var tl = entities[i][12];
      for (var j = 0; j < tl.length; j++) {
        if (tl[j][0] === pIdx) {
          hits.push({ eIdx: i, entries: tl[j][1] });
          break;
        }
      }
    }
    patchEntitiesCache[pIdx] = hits;
    return hits;
  }

  function renderPatchStage() {
    var p = patches[curPatchIdx];
    if (!p) {
      stage.innerHTML = '<div class="pt-empty-inline">请选择左侧版本查看沙盒变动汇总。</div>';
      return;
    }
    var hits = getEntitiesForPatch(curPatchIdx);
    var hero = [
      '<section class="pt-hero">',
      '<div class="pt-hero-top">',
      '<div class="pt-hero-id">',
      '<h2 class="pt-hero-title">' + esc(shortPatchTitle(p[5])) + '</h2>',
      '<div class="pt-hero-meta">',
      '<span>' + esc(p[3] + ' · ' + p[4]) + '</span>',
      '<span class="pt-meta-sep" aria-hidden="true">·</span>',
      '<span>发布 <b>' + esc(p[1]) + '</b></span>',
      '<span class="pt-meta-sep" aria-hidden="true">·</span>',
      '<span>涉及 <b>' + hits.length + '</b> 件核心沙盒条目</span>',
      '</div>',
      '</div>',
      p[6] ? '<div class="pt-hero-ops"><a class="op is-sm is-quiet" href="' + esc(p[6]) + '" target="_blank" rel="noopener">官方公告 ↗</a></div>' : '',
      '</div>',
      '<div class="pt-hero-ctrl">',
      '<div class="pt-filters tuck-row">',
      '<button type="button" class="toggle" data-f="balance" aria-pressed="' + (showBalance ? 'true' : 'false') + '">改动 / 重做</button>',
      '<button type="button" class="toggle" data-f="fix" aria-pressed="' + (showFix ? 'true' : 'false') + '">修复</button>',
      '<button type="button" class="toggle" data-f="related" aria-pressed="' + (showRelated ? 'true' : 'false') + '">包含跨项联动</button>',
      '</div>',
      '<div class="tuck-row">',
      '<button type="button" class="toggle" data-f="en" aria-pressed="' + (showEn ? 'true' : 'false') + '">' + (showEn && enLoading ? '载入英文原文…' : '英文原文对照') + '</button>',
      '</div>',
      '</div>',
      showEn && enErr
        ? '<div class="pt-en-err" role="alert"><span>' + esc(enErr) + '</span>' +
          (enErr.indexOf('刷新') >= 0
            ? '<button type="button" class="op is-sm is-quiet" data-en-act="reload">刷新页面</button>'
            : '<button type="button" class="op is-sm is-quiet" data-en-act="retry">重试</button>') +
          '</div>'
        : '',
      '</section>',
    ].join('');

    var byKind = Object.create(null);
    for (var i = 0; i < hits.length; i++) {
      var e = entities[hits[i].eIdx];
      var kept = [];
      for (var j = 0; j < hits[i].entries.length; j++) {
        var en = hits[i].entries[j];
        if (en[0] === 1 && !showRelated) continue;
        if (en[1] === 1 && !showFix) continue;
        if (en[1] !== 1 && !showBalance) continue;
        kept.push(en);
      }
      if (!kept.length) continue;
      if (!byKind[e[1]]) byKind[e[1]] = [];
      byKind[e[1]].push({ eIdx: hits[i].eIdx, entity: e, entries: kept });
    }

    var body = ['<div class="pt-patch-grid">'];
    var totalShown = 0;
    for (var k = 0; k < kinds.length; k++) {
      var group = byKind[k];
      if (!group || !group.length) continue;
      totalShown += group.length;
      body.push('<section class="pt-pkind">');
      body.push('<div class="pt-pkind-hd">' + esc(kinds[k][1]) + ' <i>' + group.length + '</i></div>');
      for (var gi = 0; gi < group.length; gi++) {
        var g = group[gi];
        var ent = g.entity;
        var isExo = isExoticKind(ent[1]);
        body.push('<article class="pt-pent">');
        body.push('<header class="pt-pent-hd">');
        body.push('<button type="button" class="pt-pent-jump" data-jump-entity="' + g.eIdx + '">');
        body.push(iconHtml(ent[4], ent[2], 'pt-ico', isExo));
        body.push('<span class="pt-pent-nm' + (isExo ? ' is-exotic' : '') + '">' + esc(ent[2]) + '</span>');
        body.push('<span class="pt-pent-en">' + esc(ent[3]) + '</span>');
        body.push('</button>');
        body.push('</header>');
        body.push('<div class="pt-entry-group">');
        for (var ei3 = 0; ei3 < g.entries.length; ei3++) {
          var row = g.entries[ei3];
          body.push('<div class="pt-entry">');
          if (row[0] === 1 && row[2]) {
            var pvf = formatVia(row[2]);
            body.push('<div class="pt-entry-meta"><span class="pt-via-k">联动</span><span class="pt-via-text" title="' + esc(pvf.full) + '">' + esc(pvf.short) + '</span></div>');
          }
          body.push(renderBulletsHtml(row[5]));
          body.push('</div>');
        }
        body.push('</div>');
        body.push('</article>');
      }
      body.push('</section>');
    }
    body.push('</div>');
    if (!totalShown) {
      stage.innerHTML = hero + '<div class="pt-empty-inline">该版本在当前筛选下无匹配记录。</div>';
      return;
    }
    stage.innerHTML = hero + body.join('');
  }

  function renderStage() {
    if (mode === 'entities') {
      renderEntityStage();
    } else {
      renderPatchStage();
    }
  }

  stage.addEventListener('click', function (ev) {
    var btn = ev.target instanceof Element ? ev.target.closest('button') : null;
    if (!btn) return;
    if (btn.dataset.enAct === 'reload') {
      location.reload();
      return;
    }
    if (btn.dataset.enAct === 'retry') {
      ensureEnLines();
      renderStage();
      return;
    }
    if (btn.dataset.f) {
      var f = btn.dataset.f;
      if (f === 'balance') showBalance = !showBalance;
      else if (f === 'fix') showFix = !showFix;
      else if (f === 'related') showRelated = !showRelated;
      else if (f === 'en') {
        showEn = !showEn;
        if (showEn) {
          if (!enLines && !enLoading) ensureEnLines();
        } else {
          enErr = '';
        }
      }
      renderStage();
      return;
    }
    if (btn.dataset.jumpEntity != null) {
      pendingInitialQuerySelect = false;
      curEntityIdx = parseInt(btn.dataset.jumpEntity, 10);
      mode = 'entities';
      var tgtE = entities[curEntityIdx];
      if (tgtE && curKind >= 0 && tgtE[1] !== curKind) {
        curKind = -1;
        updateCatPressed();
      }
      if (tgtE && curQuery.trim()) {
        var eTerms = parseQueryTerms(curQuery);
        if (!matchTerms(tgtE[2], tgtE[3], tgtE[6], eTerms)) {
          clearQuery();
        }
      }
      syncModeButtons();
      renderRail();
      renderStage();
      syncUrl();
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    if (btn.dataset.jumpPatch != null) {
      pendingInitialQuerySelect = false;
      curPatchIdx = parseInt(btn.dataset.jumpPatch, 10);
      mode = 'patches';
      var tgtP = patches[curPatchIdx];
      if (tgtP && curQuery.trim()) {
        var pTerms = parseQueryTerms(curQuery);
        if (!matchTerms(tgtP[3] + ' ' + tgtP[4], tgtP[5], tgtP[1] + ' ' + tgtP[2], pTerms)) {
          clearQuery();
        }
      }
      syncModeButtons();
      renderRail();
      renderStage();
      syncUrl();
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  });

  function init(payload) {
    data = payload;
    kinds = payload.kinds || [];
    glyphs = payload.glyphs || Object.create(null);
    patches = payload.patches || [];
    lines = payload.lines || [];
    enVer = payload.enVer || '';
    entities = payload.entities || [];
    for (var i = 0; i < entities.length; i++) {
      entityByRef[entities[i][0]] = i;
    }
    for (var j = 0; j < patches.length; j++) {
      patchByUid[patches[j][0]] = j;
    }
    readInitialUrl();
    buildBar();
    for (var m = 0; m < modeBtns.length; m++) {
      modeBtns[m].setAttribute('aria-pressed', modeBtns[m].dataset.mode === mode ? 'true' : 'false');
    }
    if (catRowEl) catRowEl.hidden = (mode !== 'entities');
    renderRail();
    renderStage();
  }

  var boot = window.starsideBoot;
  if (!boot || typeof boot.load !== 'function') {
    stage.innerHTML = '<div class="pt-empty-inline">缺少站内数据引导脚本（boot.js）。</div>';
    return;
  }
  boot.load('data.json.gz', ver).then(init, function (err) {
    console.error('[patches] 数据载入失败：', err);
    stage.innerHTML = '<div class="pt-empty-inline">改动轨迹数据载入失败，请刷新重试。</div>';
  });
})();
