(function () {
  'use strict';

  var appEl = document.getElementById('tier-app');
  if (!appEl) return;

  var BOOT = window.starsideBoot;
  var POOL_VER = appEl.getAttribute('data-pool-ver') || '';
  var STORAGE_KEY = 'starside_tier_v1';
  var LIB_PAGE = 160;

  var SWATCHES = [
    '#f9837c', '#ff9669', '#ffa956', '#ffbb48',
    '#efcb47', '#d5d855', '#b2e16e', '#85e589',
    '#5fd8e0', '#7fb4ff', '#c08cff', '#f58fc8'
  ];

  var PRESETS = {
    sf: {
      name: 'S–F',
      rows: [
        { code: 'S', sub: '版本唯一神', color: '#f9837c' },
        { code: 'A', sub: '强力常驻', color: '#ffa956' },
        { code: 'B', sub: '表现稳健', color: '#ffbb48' },
        { code: 'C', sub: '对策备选', color: '#efcb47' },
        { code: 'D', sub: '明显落后', color: '#b2e16e' },
        { code: 'F', sub: '仓管级别', color: '#85e589' }
      ]
    },
    t0: {
      name: 'T0–Tx',
      rows: [
        { code: 'T0', sub: '独一档', color: '#f9837c' },
        { code: 'T0.5', sub: '次顶级', color: '#ff9669' },
        { code: 'T1', sub: '主流优选', color: '#ffa956' },
        { code: 'T2', sub: '对策 / 备选', color: '#efcb47' },
        { code: 'T3', sub: '泛用偏弱', color: '#b2e16e' },
        { code: 'Tx', sub: '下水道', color: '#85e589' }
      ]
    },
    hang: {
      name: '从夯到拉',
      rows: [
        { code: '夯', sub: '夯爆了', color: '#f9837c' },
        { code: '顶级', sub: '稳坐神坛', color: '#ffa956' },
        { code: '人上人', sub: '相当能打', color: '#efcb47' },
        { code: 'NPC', sub: '平平无奇', color: '#b2e16e' },
        { code: '拉完了', sub: '真带不动', color: '#85e589' }
      ]
    }
  };

  var FILTER_LABELS = {
    cls: '职业',
    part: '部位',
    slot: '槽位',
    ty: '武器类型',
    el: '元素',
    grp: '分组'
  };

  var pool = null;
  var byId = Object.create(null);
  var pinyinReady = false;
  var pinyinLoading = false;
  var activeCats = { 'exotic-armor': true };
  var subFilter = Object.create(null);
  var queryText = '';
  var libLimit = LIB_PAGE;
  var openSwatchRow = -1;
  var benchSticky = false;
  var dragInfo = null;
  var toastTimer = 0;

  var state = defaultState('sf');

  function makeId(prefix) {
    return prefix + Math.random().toString(36).slice(2, 8);
  }

  function defaultState(presetKey) {
    var p = PRESETS[presetKey] || PRESETS.sf;
    return {
      preset: presetKey,
      title: 'Destiny 2 T 级表',
      showTitle: true,
      style: {
        label: 'none',
        head: 'tint',
        size: 'md',
        gap: 'tight'
      },
      tiers: p.rows.map(function (r) {
        return { id: makeId('r_'), code: r.code, sub: r.sub, color: r.color, items: [] };
      }),
      bench: [],
      custom: Object.create(null)
    };
  }

  function iconUrl(item) {
    if (!item) return '';
    if (item.img) return item.img;
    var raw = item.i || '';
    if (!raw) return '';
    if (raw.charAt(0) === '/') return '..' + raw;
    return '../assets/icons/' + raw + '.webp';
  }

  function getItem(id) {
    return byId[id] || state.custom[id] || null;
  }

  function placedSet() {
    var set = Object.create(null);
    for (var i = 0; i < state.tiers.length; i++) {
      var arr = state.tiers[i].items;
      for (var j = 0; j < arr.length; j++) set[arr[j]] = true;
    }
    for (var k = 0; k < state.bench.length; k++) set[state.bench[k]] = true;
    return set;
  }

  function removeEverywhere(id) {
    for (var i = 0; i < state.tiers.length; i++) {
      var arr = state.tiers[i].items;
      var idx = arr.indexOf(id);
      if (idx !== -1) arr.splice(idx, 1);
    }
    var bi = state.bench.indexOf(id);
    if (bi !== -1) state.bench.splice(bi, 1);
  }

  function pruneUnusedCustom() {
    var placed = placedSet();
    var keys = Object.keys(state.custom);
    for (var i = 0; i < keys.length; i++) {
      if (!placed[keys[i]]) delete state.custom[keys[i]];
    }
  }

  function moveItem(id, targetType, targetRowIdx, beforeId) {
    if (!getItem(id)) return;
    if (beforeId === id) return;
    removeEverywhere(id);
    var dest = targetType === 'bench'
      ? state.bench
      : (state.tiers[targetRowIdx] ? state.tiers[targetRowIdx].items : null);
    if (!dest) return;
    if (beforeId) {
      var pos = dest.indexOf(beforeId);
      if (pos !== -1) {
        dest.splice(pos, 0, id);
        return;
      }
    }
    dest.push(id);
  }

  function saveDraft() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* 忽略存储空间上限 */
    }
  }

  function encodeShare() {
    var slim = {
      p: state.preset,
      t: state.title,
      st: state.showTitle ? 1 : 0,
      s: [state.style.label, state.style.head, state.style.size, state.style.gap],
      r: state.tiers.map(function (row) {
        return [
          row.code,
          row.sub,
          row.color,
          row.items.filter(function (id) { return !state.custom[id]; })
        ];
      }),
      b: state.bench.filter(function (id) { return !state.custom[id]; })
    };
    var bytes = new TextEncoder().encode(JSON.stringify(slim));
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeShare(hashStr) {
    if (!hashStr || hashStr.indexOf('#d=') !== 0) return null;
    try {
      var b64 = hashStr.slice(3).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var obj = JSON.parse(new TextDecoder().decode(bytes));
      if (!obj || !Array.isArray(obj.r) || !obj.r.length) return null;
      var presetKey = typeof obj.p === 'string' && PRESETS[obj.p] ? obj.p : 'sf';
      var next = defaultState(presetKey);
      next.title = typeof obj.t === 'string' ? obj.t : '';
      next.showTitle = obj.st !== 0;
      if (Array.isArray(obj.s) && obj.s.length === 4) {
        next.style = {
          label: obj.s[0] || 'none',
          head: obj.s[1] || 'tint',
          size: obj.s[2] || 'md',
          gap: obj.s[3] || 'tight'
        };
      }
      next.tiers = obj.r.map(function (row) {
        return {
          id: makeId('r_'),
          code: String(row[0] || ''),
          sub: String(row[1] || ''),
          color: String(row[2] || '#f9837c'),
          items: Array.isArray(row[3]) ? row[3].filter(function (id) { return !!byId[id]; }) : []
        };
      });
      next.bench = Array.isArray(obj.b) ? obj.b.filter(function (id) { return !!byId[id]; }) : [];
      return next;
    } catch {
      return null;
    }
  }

  function loadInitialState() {
    var fromHash = decodeShare(location.hash);
    if (fromHash) {
      state = fromHash;
      return;
    }
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.tiers) || !parsed.tiers.length) return;
      var custom = parsed.custom && typeof parsed.custom === 'object' ? parsed.custom : Object.create(null);
      state = {
        preset: parsed.preset || 'sf',
        title: typeof parsed.title === 'string' ? parsed.title : 'Destiny 2 T 级表',
        showTitle: parsed.showTitle !== false,
        style: Object.assign(
          { label: 'none', head: 'tint', size: 'md', gap: 'tight' },
          parsed.style || {}
        ),
        custom: custom,
        tiers: parsed.tiers.map(function (row) {
          return {
            id: row.id || makeId('r_'),
            code: String(row.code || ''),
            sub: String(row.sub || ''),
            color: String(row.color || '#f9837c'),
            items: Array.isArray(row.items)
              ? row.items.filter(function (id) { return !!(byId[id] || custom[id]); })
              : []
          };
        }),
        bench: Array.isArray(parsed.bench)
          ? parsed.bench.filter(function (id) { return !!(byId[id] || custom[id]); })
          : []
      };
    } catch {
      /* 使用默认空状态 */
    }
  }

  var toastEl = null;
  function showToast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'tier-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      if (toastEl) toastEl.classList.remove('is-show');
    }, 2200);
  }

  function ensurePinyin() {
    if (window.starsidePy && typeof window.starsidePy.match === 'function') {
      pinyinReady = true;
      return;
    }
    if (pinyinReady || pinyinLoading || !BOOT || typeof BOOT.ensurePinyin !== 'function') return;
    pinyinLoading = true;
    BOOT.ensurePinyin(function () {
      pinyinReady = true;
      pinyinLoading = false;
      if (queryText) renderLibrary();
    }, {
      onError: function () {
        pinyinLoading = false;
      }
    });
  }

  function foldEn(s) {
    return String(s || '').toLowerCase().replace(/[\s.'’-]/g, '');
  }

  function matchTerm(item, term) {
    if (item.n.toLowerCase().indexOf(term) !== -1) return true;
    if (item.e) {
      if (item.e.toLowerCase().indexOf(term) !== -1) return true;
      var tf = foldEn(term);
      if (tf && foldEn(item.e).indexOf(tf) !== -1) return true;
    }
    if (window.starsidePy && typeof window.starsidePy.match === 'function') {
      return !!window.starsidePy.match(item.n, term);
    }
    return false;
  }

  function matchQuery(item, q) {
    if (!q) return true;
    var parts = q.toLowerCase().split(/\s+/).filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      if (!matchTerm(item, parts[i])) return false;
    }
    return true;
  }

  function filteredItems() {
    if (!pool) return [];
    var out = [];
    var keys = Object.keys(subFilter);
    for (var i = 0; i < pool.items.length; i++) {
      var it = pool.items[i];
      if (!activeCats[it.catId]) continue;
      var ok = true;
      for (var j = 0; j < keys.length; j++) {
        var fk = keys[j];
        var fv = subFilter[fk];
        if (fv === '' || fv === undefined) continue;
        if (it.f[fk] !== Number(fv)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (!matchQuery(it, queryText)) continue;
      out.push(it);
    }
    return out;
  }

  function applyPreset(key) {
    var p = PRESETS[key];
    if (!p) return;
    var oldRows = state.tiers;
    var nextRows = p.rows.map(function (r, idx) {
      return {
        id: makeId('r_'),
        code: r.code,
        sub: r.sub,
        color: r.color,
        items: oldRows[idx] ? oldRows[idx].items.slice() : []
      };
    });
    for (var i = nextRows.length; i < oldRows.length; i++) {
      for (var j = 0; j < oldRows[i].items.length; j++) {
        var id = oldRows[i].items[j];
        if (state.bench.indexOf(id) === -1) state.bench.push(id);
      }
    }
    state.preset = key;
    state.tiers = nextRows;
    openSwatchRow = -1;
    saveDraft();
    renderToolbar();
    renderBoard();
    renderBench();
    showToast('已切换预设：' + p.name);
  }

  function buildTile(item, where, rowIdx) {
    var el = document.createElement('div');
    el.className = 'tile';
    el.setAttribute('data-id', item.id);
    el.setAttribute('data-m', String(item.m || 0));
    var baseTitle = item.e ? (item.n + ' (' + item.e + ')') : item.n;
    el.title = where === 'tier' ? (baseTitle + ' · 右键退回待选池') : baseTitle;
    el.draggable = true;

    var ico = document.createElement('div');
    ico.className = 'tile-ico';
    var img = document.createElement('img');
    img.src = iconUrl(item);
    img.alt = item.n;
    img.loading = 'lazy';
    img.decoding = 'async';
    ico.appendChild(img);
    el.appendChild(ico);

    var nm = document.createElement('div');
    nm.className = 'tile-nm';
    nm.textContent = item.n;
    el.appendChild(nm);

    if (where === 'tier' || where === 'bench') {
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'tile-rm';
      rm.title = where === 'tier' ? '退回待选池' : '移出待选池';
      rm.textContent = '×';
      rm.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (where === 'tier') {
          moveItem(item.id, 'bench', -1, null);
        } else {
          removeEverywhere(item.id);
          pruneUnusedCustom();
        }
        saveDraft();
        renderBoard();
        renderBench();
        renderLibrary();
      });
      el.appendChild(rm);
    }

    el.addEventListener('dragstart', function (ev) {
      dragInfo = { id: item.id, from: where, rowIdx: rowIdx };
      el.classList.add('is-dragging');
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', item.id);
      }
    });

    el.addEventListener('dragend', function () {
      el.classList.remove('is-dragging');
      clearDropIndicators();
      dragInfo = null;
    });

    if (where === 'tier') {
      el.addEventListener('contextmenu', function (ev) {
        ev.preventDefault();
        moveItem(item.id, 'bench', -1, null);
        saveDraft();
        renderBoard();
        renderBench();
      });
    } else if (where === 'lib') {
      el.addEventListener('click', function () {
        var placed = placedSet();
        if (placed[item.id]) {
          showToast('「' + item.n + '」已在画布或待选池中');
          return;
        }
        state.bench.push(item.id);
        saveDraft();
        renderBench();
        renderLibrary();
      });
    }

    return el;
  }

  function clearDropIndicators() {
    var els = appEl.querySelectorAll('.is-over, .drop-before, .drop-after');
    for (var i = 0; i < els.length; i++) {
      els[i].classList.remove('is-over', 'drop-before', 'drop-after');
    }
  }

  function bindDropZone(zone, targetType, targetRowIdx) {
    zone.addEventListener('dragover', function (ev) {
      if (!dragInfo) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      clearDropIndicators();
      zone.classList.add('is-over');

      var tile = ev.target instanceof Element ? ev.target.closest('.tile') : null;
      if (tile && tile.parentNode === zone && tile.getAttribute('data-id') !== dragInfo.id) {
        var rect = tile.getBoundingClientRect();
        var after = ev.clientX > rect.left + rect.width / 2;
        tile.classList.add(after ? 'drop-after' : 'drop-before');
      }
    });

    zone.addEventListener('dragleave', function (ev) {
      if (!zone.contains(ev.relatedTarget)) {
        zone.classList.remove('is-over');
      }
    });

    zone.addEventListener('drop', function (ev) {
      if (!dragInfo) return;
      ev.preventDefault();
      var tile = ev.target instanceof Element ? ev.target.closest('.tile') : null;
      var beforeId = null;
      if (tile && tile.parentNode === zone) {
        var rect = tile.getBoundingClientRect();
        var after = ev.clientX > rect.left + rect.width / 2;
        if (after) {
          var nextEl = tile.nextElementSibling;
          beforeId = nextEl && nextEl.classList.contains('tile')
            ? nextEl.getAttribute('data-id')
            : null;
        } else {
          beforeId = tile.getAttribute('data-id');
        }
      }
      moveItem(dragInfo.id, targetType, targetRowIdx, beforeId);
      clearDropIndicators();
      dragInfo = null;
      saveDraft();
      renderBoard();
      renderBench();
      renderLibrary();
    });
  }

  /* =========================================================
     DOM 骨架与局部重绘
     ========================================================= */
  var barEl, boardShellEl, benchPanelEl, benchEl, benchCntEl, benchPinBtn, libFiltersEl, libGridEl, libCntEl, libMoreEl;
  var fileInputEl, importJsonEl;

  function mountShell() {
    appEl.textContent = '';

    barEl = document.createElement('section');
    barEl.className = 'tier-bar';
    barEl.setAttribute('aria-label', '梯队工具栏');
    appEl.appendChild(barEl);

    boardShellEl = document.createElement('section');
    boardShellEl.className = 'tier-board-shell';
    boardShellEl.id = 'tier-board';
    boardShellEl.setAttribute('aria-label', 'T 级表画布');
    appEl.appendChild(boardShellEl);

    var dock = document.createElement('section');
    dock.className = 'tier-dock';
    dock.id = 'tier-dock';

    // 待选池
    benchPanelEl = document.createElement('div');
    benchPanelEl.className = 'dock-panel bench-panel';
    var benchHead = document.createElement('div');
    benchHead.className = 'dock-head';
    var benchTitle = document.createElement('h2');
    benchTitle.className = 'dock-title';
    benchTitle.textContent = '待选池';
    benchCntEl = document.createElement('span');
    benchCntEl.className = 'dock-cnt';
    benchTitle.appendChild(benchCntEl);
    benchHead.appendChild(benchTitle);

    var benchOps = document.createElement('div');
    benchOps.className = 'tier-group';
    benchPinBtn = makeBtn('固定在底部', '', function () {
      benchSticky = !benchSticky;
      benchPanelEl.classList.toggle('is-sticky', benchSticky);
      benchPinBtn.setAttribute('aria-pressed', benchSticky ? 'true' : 'false');
    });
    benchPinBtn.setAttribute('aria-pressed', 'false');
    var upBtn = makeBtn('上传图片', '', function () { fileInputEl.click(); });
    var bSep = document.createElement('span');
    bSep.className = 'tier-sep';
    var clearBenchBtn = makeBtn('清空待选池', 't-btn-quiet', function () {
      if (!state.bench.length) return;
      state.bench = [];
      pruneUnusedCustom();
      saveDraft();
      renderBench();
      renderLibrary();
    });
    benchOps.appendChild(benchPinBtn);
    benchOps.appendChild(upBtn);
    benchOps.appendChild(bSep);
    benchOps.appendChild(clearBenchBtn);
    benchHead.appendChild(benchOps);
    benchPanelEl.appendChild(benchHead);

    benchEl = document.createElement('div');
    benchEl.className = 'bench-drop';
    bindDropZone(benchEl, 'bench', -1);
    benchPanelEl.appendChild(benchEl);
    dock.appendChild(benchPanelEl);

    // 全量图标库
    var libPanel = document.createElement('div');
    libPanel.className = 'dock-panel';
    var libHead = document.createElement('div');
    libHead.className = 'dock-head';
    var libTitle = document.createElement('h2');
    libTitle.className = 'dock-title';
    libTitle.textContent = '图标素材库';
    libCntEl = document.createElement('span');
    libCntEl.className = 'dock-cnt';
    libTitle.appendChild(libCntEl);
    libHead.appendChild(libTitle);

    var libOps = document.createElement('div');
    libOps.className = 'tier-group';
    libOps.appendChild(makeBtn('当前筛选全部放入待选池', 't-btn-primary', addFilteredToBench));
    libHead.appendChild(libOps);
    libPanel.appendChild(libHead);

    libFiltersEl = document.createElement('div');
    libFiltersEl.className = 'lib-filters';
    libPanel.appendChild(libFiltersEl);

    libGridEl = document.createElement('div');
    libGridEl.className = 'lib-grid';
    libPanel.appendChild(libGridEl);

    libMoreEl = document.createElement('div');
    libMoreEl.className = 'lib-more';
    libMoreEl.hidden = true;
    libMoreEl.appendChild(makeBtn('加载更多', '', function () {
      libLimit += LIB_PAGE;
      renderLibrary();
    }));
    libPanel.appendChild(libMoreEl);

    dock.appendChild(libPanel);
    appEl.appendChild(dock);

    fileInputEl = document.createElement('input');
    fileInputEl.type = 'file';
    fileInputEl.accept = 'image/*';
    fileInputEl.multiple = true;
    fileInputEl.className = 'sr-file';
    fileInputEl.addEventListener('change', handleUploadFiles);
    appEl.appendChild(fileInputEl);

    importJsonEl = document.createElement('input');
    importJsonEl.type = 'file';
    importJsonEl.accept = 'application/json,.json';
    importJsonEl.className = 'sr-file';
    importJsonEl.addEventListener('change', handleImportJson);
    appEl.appendChild(importJsonEl);
  }

  function makeBtn(label, extraCls, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = extraCls ? ('t-btn ' + extraCls) : 't-btn';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function makeSeg(options, currentVal, onChange) {
    var wrap = document.createElement('div');
    wrap.className = 't-seg';
    options.forEach(function (opt) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = opt.label;
      b.setAttribute('aria-pressed', opt.val === currentVal ? 'true' : 'false');
      b.addEventListener('click', function () {
        onChange(opt.val);
      });
      wrap.appendChild(b);
    });
    return wrap;
  }

  function renderToolbar() {
    barEl.textContent = '';

    // 第一排：核心预设与榜单操作
    var row1 = document.createElement('div');
    row1.className = 'tier-bar-row';

    var r1Left = document.createElement('div');
    r1Left.className = 'tier-group';
    var presetLbl = document.createElement('span');
    presetLbl.className = 'tier-group-label';
    presetLbl.textContent = '梯队预设';
    r1Left.appendChild(presetLbl);
    r1Left.appendChild(makeSeg([
      { val: 'sf', label: 'S–F' },
      { val: 't0', label: 'T0–Tx' },
      { val: 'hang', label: '从夯到拉' }
    ], state.preset, applyPreset));
    r1Left.appendChild(makeBtn('+ 新增梯队', '', function () {
      var c = SWATCHES[state.tiers.length % SWATCHES.length];
      state.tiers.push({ id: makeId('r_'), code: '新梯队', sub: '', color: c, items: [] });
      saveDraft();
      renderBoard();
    }));

    var r1Right = document.createElement('div');
    r1Right.className = 'tier-group';
    r1Right.appendChild(makeBtn('复制分享链接', '', copyShareLink));
    r1Right.appendChild(makeBtn('导出 JSON', '', exportJsonFile));
    r1Right.appendChild(makeBtn('导入 JSON', '', function () { importJsonEl.click(); }));
    var sepAct = document.createElement('span');
    sepAct.className = 'tier-sep';
    r1Right.appendChild(sepAct);
    r1Right.appendChild(makeBtn('清空画布', 't-btn-quiet', function () {
      var moved = 0;
      for (var i = 0; i < state.tiers.length; i++) {
        var arr = state.tiers[i].items;
        for (var j = 0; j < arr.length; j++) {
          if (state.bench.indexOf(arr[j]) === -1) state.bench.push(arr[j]);
          moved++;
        }
        state.tiers[i].items = [];
      }
      if (!moved) return;
      saveDraft();
      renderBoard();
      renderBench();
      showToast('已将 ' + moved + ' 项退回待选池');
    }));
    r1Right.appendChild(makeBtn('导出 PNG', 't-btn-primary', exportPng));

    row1.appendChild(r1Left);
    row1.appendChild(r1Right);
    barEl.appendChild(row1);

    // 第二排：画布样式选项
    var row2 = document.createElement('div');
    row2.className = 'tier-bar-row';

    var r2Left = document.createElement('div');
    r2Left.className = 'tier-group';

    var lblLbl = document.createElement('span');
    lblLbl.className = 'tier-group-label';
    lblLbl.textContent = '名牌';
    r2Left.appendChild(lblLbl);
    r2Left.appendChild(makeSeg([
      { val: 'none', label: '纯图标' },
      { val: 'overlay', label: '浮字' },
      { val: 'below', label: '下挂' }
    ], state.style.label, function (v) {
      state.style.label = v;
      saveDraft();
      renderToolbar();
      syncBoardAttrs();
    }));

    var headLbl = document.createElement('span');
    headLbl.className = 'tier-group-label';
    headLbl.textContent = '梯队头';
    r2Left.appendChild(headLbl);
    r2Left.appendChild(makeSeg([
      { val: 'tint', label: '暗染头' },
      { val: 'solid', label: '实心头' }
    ], state.style.head, function (v) {
      state.style.head = v;
      saveDraft();
      renderToolbar();
      syncBoardAttrs();
    }));

    var szLbl = document.createElement('span');
    szLbl.className = 'tier-group-label';
    szLbl.textContent = '尺寸';
    r2Left.appendChild(szLbl);
    r2Left.appendChild(makeSeg([
      { val: 'sm', label: '小' },
      { val: 'md', label: '中' },
      { val: 'lg', label: '大' }
    ], state.style.size, function (v) {
      state.style.size = v;
      saveDraft();
      renderToolbar();
      syncBoardAttrs();
    }));

    var gapLbl = document.createElement('span');
    gapLbl.className = 'tier-group-label';
    gapLbl.textContent = '间距';
    r2Left.appendChild(gapLbl);
    r2Left.appendChild(makeSeg([
      { val: 'tight', label: '紧凑' },
      { val: 'normal', label: '舒展' }
    ], state.style.gap, function (v) {
      state.style.gap = v;
      saveDraft();
      renderToolbar();
      syncBoardAttrs();
    }));

    var r2Right = document.createElement('div');
    r2Right.className = 'tier-group';
    var titleBtn = makeBtn(state.showTitle ? '标题栏：显示' : '标题栏：隐藏', '', function () {
      state.showTitle = !state.showTitle;
      saveDraft();
      renderToolbar();
      renderBoard();
    });
    titleBtn.setAttribute('aria-pressed', state.showTitle ? 'true' : 'false');
    r2Right.appendChild(titleBtn);

    row2.appendChild(r2Left);
    row2.appendChild(r2Right);
    barEl.appendChild(row2);
  }

  function syncBoardAttrs() {
    boardShellEl.setAttribute('data-label', state.style.label);
    boardShellEl.setAttribute('data-head', state.style.head);
    boardShellEl.setAttribute('data-size', state.style.size);
    boardShellEl.setAttribute('data-gap', state.style.gap);
  }

  function renderBoard() {
    syncBoardAttrs();
    boardShellEl.textContent = '';

    var tbar = document.createElement('div');
    tbar.className = 'board-title-bar';
    tbar.hidden = !state.showTitle;
    var tin = document.createElement('input');
    tin.type = 'text';
    tin.className = 'board-title-input';
    tin.value = state.title;
    tin.placeholder = '输入榜单标题…';
    tin.setAttribute('aria-label', '榜单标题');
    tin.addEventListener('input', function () {
      state.title = tin.value;
      saveDraft();
    });
    var tmark = document.createElement('span');
    tmark.className = 'board-title-mark';
    tmark.textContent = 'STARSIDE.WORK';
    tbar.appendChild(tin);
    tbar.appendChild(tmark);
    boardShellEl.appendChild(tbar);

    var shownFirstEmptyHint = false;
    state.tiers.forEach(function (row, idx) {
      var rowEl = document.createElement('div');
      rowEl.className = 'tier-row' + (!state.showTitle && idx === 0 ? ' is-first-row' : '');
      rowEl.style.setProperty('--tc', row.color);

      var head = document.createElement('div');
      head.className = 'tier-head' + (openSwatchRow === idx ? ' has-pop' : '');

      var codeIn = document.createElement('input');
      codeIn.type = 'text';
      codeIn.className = 'tier-code-in';
      codeIn.value = row.code;
      codeIn.setAttribute('aria-label', '梯队名称');
      codeIn.addEventListener('input', function () {
        row.code = codeIn.value;
        saveDraft();
      });

      var subIn = document.createElement('input');
      subIn.type = 'text';
      subIn.className = 'tier-sub-in';
      subIn.value = row.sub;
      subIn.placeholder = '副标题';
      subIn.setAttribute('aria-label', '梯队副标题');
      subIn.addEventListener('input', function () {
        row.sub = subIn.value;
        saveDraft();
      });

      var ops = document.createElement('div');
      ops.className = 'tier-head-ops';

      var upB = document.createElement('button');
      upB.type = 'button';
      upB.title = '上移梯队';
      upB.textContent = '↑';
      upB.disabled = idx === 0;
      upB.addEventListener('click', function () {
        if (idx === 0) return;
        var tmp = state.tiers[idx - 1];
        state.tiers[idx - 1] = row;
        state.tiers[idx] = tmp;
        openSwatchRow = -1;
        saveDraft();
        renderBoard();
      });

      var dnB = document.createElement('button');
      dnB.type = 'button';
      dnB.title = '下移梯队';
      dnB.textContent = '↓';
      dnB.disabled = idx === state.tiers.length - 1;
      dnB.addEventListener('click', function () {
        if (idx >= state.tiers.length - 1) return;
        var tmp = state.tiers[idx + 1];
        state.tiers[idx + 1] = row;
        state.tiers[idx] = tmp;
        openSwatchRow = -1;
        saveDraft();
        renderBoard();
      });

      var colB = document.createElement('button');
      colB.type = 'button';
      colB.title = '更换梯队颜色';
      colB.textContent = '●';
      colB.style.color = row.color;
      colB.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openSwatchRow = openSwatchRow === idx ? -1 : idx;
        renderBoard();
      });

      var delB = document.createElement('button');
      delB.type = 'button';
      delB.title = '删除梯队（条目退回待选池）';
      delB.textContent = '×';
      delB.addEventListener('click', function () {
        if (state.tiers.length <= 1) {
          showToast('至少保留一行梯队');
          return;
        }
        for (var k = 0; k < row.items.length; k++) {
          if (state.bench.indexOf(row.items[k]) === -1) state.bench.push(row.items[k]);
        }
        state.tiers.splice(idx, 1);
        openSwatchRow = -1;
        saveDraft();
        renderBoard();
        renderBench();
      });

      ops.appendChild(upB);
      ops.appendChild(dnB);
      ops.appendChild(colB);
      ops.appendChild(delB);

      var swPop = document.createElement('div');
      swPop.className = 'tier-color-pop';
      swPop.hidden = openSwatchRow !== idx;
      swPop.addEventListener('click', function (ev) { ev.stopPropagation(); });
      SWATCHES.forEach(function (hex) {
        var sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'tier-swatch';
        sw.style.background = hex;
        sw.title = hex;
        sw.setAttribute('aria-pressed', row.color.toLowerCase() === hex.toLowerCase() ? 'true' : 'false');
        sw.addEventListener('click', function () {
          row.color = hex;
          openSwatchRow = -1;
          saveDraft();
          renderBoard();
        });
        swPop.appendChild(sw);
      });

      head.appendChild(codeIn);
      head.appendChild(subIn);
      head.appendChild(ops);
      head.appendChild(swPop);

      var drop = document.createElement('div');
      drop.className = 'tier-drop' + (!row.items.length ? ' is-empty' : '');
      bindDropZone(drop, 'tier', idx);

      if (!row.items.length) {
        if (!shownFirstEmptyHint) {
          shownFirstEmptyHint = true;
          var hint = document.createElement('span');
          hint.className = 'tier-drop-hint';
          hint.textContent = '拖入图标到此梯队';
          drop.appendChild(hint);
        }
      } else {
        for (var j = 0; j < row.items.length; j++) {
          var item = getItem(row.items[j]);
          if (item) drop.appendChild(buildTile(item, 'tier', idx));
        }
      }

      rowEl.appendChild(head);
      rowEl.appendChild(drop);
      boardShellEl.appendChild(rowEl);
    });
  }

  function renderBench() {
    benchEl.textContent = '';
    benchEl.classList.toggle('is-empty', !state.bench.length);
    benchCntEl.textContent = state.bench.length ? ('（' + state.bench.length + ' 项）') : '';
    if (!state.bench.length) {
      var hint = document.createElement('span');
      hint.className = 'tier-drop-hint';
      hint.textContent = '点击下方素材库图标加入待选池，或直接拖拽到上方梯队。';
      benchEl.appendChild(hint);
      return;
    }
    for (var i = 0; i < state.bench.length; i++) {
      var it = getItem(state.bench[i]);
      if (it) benchEl.appendChild(buildTile(it, 'bench', -1));
    }
  }

  function renderFilters() {
    if (!pool) return;
    libFiltersEl.textContent = '';

    var catRow = document.createElement('div');
    catRow.className = 'cat-pills';

    var allOn = pool.cats.every(function (c) { return !!activeCats[c.id]; });
    var allBtn = makeBtn('全选分类', '', function () {
      var next = !allOn;
      pool.cats.forEach(function (c) { activeCats[c.id] = next; });
      if (!next) activeCats[pool.cats[0].id] = true;
      subFilter = Object.create(null);
      libLimit = LIB_PAGE;
      renderFilters();
      renderLibrary();
    });
    allBtn.setAttribute('aria-pressed', allOn ? 'true' : 'false');
    catRow.appendChild(allBtn);

    pool.cats.forEach(function (c) {
      var btn = makeBtn(c.name, '', function (ev) {
        if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
          activeCats[c.id] = !activeCats[c.id];
          if (!Object.keys(activeCats).some(function (k) { return activeCats[k]; })) {
            activeCats[c.id] = true;
          }
        } else {
          var activeCount = pool.cats.filter(function (x) { return activeCats[x.id]; }).length;
          if (activeCount === 1 && activeCats[c.id]) {
            /* 保持当前单选 */
          } else {
            activeCats = Object.create(null);
            activeCats[c.id] = true;
          }
        }
        subFilter = Object.create(null);
        // 单选神器模组时默认锁定当前赛季神器，避免 7 个赛季 140 枚混在一起
        var selectedIds = pool.cats.filter(function (x) { return activeCats[x.id]; }).map(function (x) { return x.id; });
        if (selectedIds.length === 1 && selectedIds[0] === 'artifact-mod') {
          var firstArt = pool.items.find(function (it) { return it.catId === 'artifact-mod' && it.f.grp !== undefined; });
          if (firstArt) subFilter.grp = String(firstArt.f.grp);
        }
        libLimit = LIB_PAGE;
        renderFilters();
        renderLibrary();
      });
      btn.title = '单击切换分类；按住 Shift / Ctrl / Cmd 可多选混排';
      btn.setAttribute('aria-pressed', activeCats[c.id] ? 'true' : 'false');
      catRow.appendChild(btn);
    });

    var multiHint = document.createElement('span');
    multiHint.className = 'tier-group-label';
    multiHint.textContent = 'Shift+点击可多选';
    catRow.appendChild(multiHint);

    libFiltersEl.appendChild(catRow);

    // 二级筛选 + 搜索
    var subRow = document.createElement('div');
    subRow.className = 'sub-filters';

    var search = document.createElement('input');
    search.type = 'search';
    search.className = 'f-search';
    search.value = queryText;
    search.autocomplete = 'off';
    search.placeholder = '搜索中文、拼音或英文名…';
    search.setAttribute('aria-label', '搜索素材');
    search.addEventListener('focus', ensurePinyin);
    search.addEventListener('input', function () {
      ensurePinyin();
      queryText = search.value.trim();
      libLimit = LIB_PAGE;
      renderLibrary();
    });
    subRow.appendChild(search);

    // 汇总当前选中分类支持的二级筛选维度，并仅列当前选中分类下实际出现的值
    var filterKeys = [];
    pool.cats.forEach(function (c) {
      if (!activeCats[c.id]) return;
      c.filters.forEach(function (fk) {
        if (filterKeys.indexOf(fk) === -1) filterKeys.push(fk);
      });
    });

    var presentVals = Object.create(null);
    filterKeys.forEach(function (fk) { presentVals[fk] = Object.create(null); });
    for (var i = 0; i < pool.items.length; i++) {
      var it = pool.items[i];
      if (!activeCats[it.catId]) continue;
      for (var j = 0; j < filterKeys.length; j++) {
        var fk = filterKeys[j];
        if (it.f[fk] !== undefined) presentVals[fk][it.f[fk]] = true;
      }
    }

    var onlyArtifact = pool.cats.filter(function (x) { return activeCats[x.id]; }).length === 1 && !!activeCats['artifact-mod'];
    filterKeys.forEach(function (fk) {
      var idxs = Object.keys(presentVals[fk]).map(Number).sort(function (a, b) { return a - b; });
      if (idxs.length <= 1) return;
      var labelName = (fk === 'grp' && onlyArtifact) ? '赛季神器' : (FILTER_LABELS[fk] || fk);
      var sel = document.createElement('select');
      sel.className = 'f-select';
      sel.setAttribute('aria-label', labelName);
      var opt0 = document.createElement('option');
      opt0.value = '';
      opt0.textContent = '全部' + labelName;
      sel.appendChild(opt0);

      idxs.forEach(function (vi) {
        var o = document.createElement('option');
        o.value = String(vi);
        o.textContent = pool.dict[fk][vi] || String(vi);
        sel.appendChild(o);
      });
      sel.value = subFilter[fk] !== undefined ? String(subFilter[fk]) : '';
      sel.addEventListener('change', function () {
        if (sel.value === '') delete subFilter[fk];
        else subFilter[fk] = sel.value;
        libLimit = LIB_PAGE;
        renderLibrary();
      });
      subRow.appendChild(sel);
    });

    libFiltersEl.appendChild(subRow);
  }

  function renderLibrary() {
    if (!pool) return;
    var list = filteredItems();
    var placed = placedSet();
    libCntEl.textContent = '（命中 ' + list.length + ' 项）';
    libGridEl.textContent = '';

    var showCount = Math.min(list.length, libLimit);
    var frag = document.createDocumentFragment();
    for (var i = 0; i < showCount; i++) {
      var tile = buildTile(list[i], 'lib', -1);
      if (placed[list[i].id]) tile.classList.add('is-placed');
      frag.appendChild(tile);
    }
    libGridEl.appendChild(frag);
    libMoreEl.hidden = showCount >= list.length;
    if (!libMoreEl.hidden) {
      libMoreEl.firstChild.textContent = '加载更多（剩余 ' + (list.length - showCount) + ' 项）';
    }
  }

  function addFilteredToBench() {
    var list = filteredItems();
    if (!list.length) {
      showToast('当前筛选没有可加入的条目');
      return;
    }
    if (list.length > 200) {
      if (!window.confirm('当前筛选命中 ' + list.length + ' 项，确定全部放入待选池吗？建议先用二级筛选缩小范围。')) {
        return;
      }
    }
    var placed = placedSet();
    var added = 0;
    for (var i = 0; i < list.length; i++) {
      if (!placed[list[i].id]) {
        state.bench.push(list[i].id);
        placed[list[i].id] = true;
        added++;
      }
    }
    saveDraft();
    renderBench();
    renderLibrary();
    showToast(added ? ('已放入待选池 ' + added + ' 项') : '筛选结果均已在画布或待选池中');
  }

  function handleUploadFiles() {
    var files = fileInputEl.files;
    if (!files || !files.length) return;
    var tasks = [];
    for (var i = 0; i < files.length; i++) {
      tasks.push(readCustomImage(files[i]));
    }
    Promise.all(tasks).then(function (items) {
      var added = 0;
      items.forEach(function (it) {
        if (!it) return;
        state.custom[it.id] = it;
        state.bench.push(it.id);
        added++;
      });
      fileInputEl.value = '';
      if (added) {
        saveDraft();
        renderBench();
        showToast('已导入自定义图片 ' + added + ' 张');
      }
    }).catch(function () {
      showToast('导入自定义图片失败');
    });
  }

  function readCustomImage(file) {
    return new Promise(function (resolve) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var size = 160;
          var cv = document.createElement('canvas');
          cv.width = size;
          cv.height = size;
          var ctx = cv.getContext('2d');
          var side = Math.min(img.width, img.height);
          var sx = (img.width - side) / 2;
          var sy = (img.height - side) / 2;
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
          var dataUrl = cv.toDataURL('image/webp', 0.88);
          var name = file.name.replace(/\.[^.]+$/, '') || '自定义图片';
          resolve({ id: makeId('u:'), n: name, e: '', m: 0, img: dataUrl });
        };
        img.onerror = function () { resolve(null); };
        img.src = typeof reader.result === 'string' ? reader.result : '';
      };
      reader.onerror = function () { resolve(null); };
      reader.readAsDataURL(file);
    });
  }

  function copyShareLink() {
    var code = encodeShare();
    var hasCustom = Object.keys(state.custom).some(function (k) { return !!placedSet()[k]; });
    var suffix = hasCustom ? '（不含本地上传图片）' : '';
    var url = location.origin + location.pathname + '#d=' + code;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        showToast('分享链接已复制' + suffix);
      }).catch(function () {
        location.hash = 'd=' + code;
        showToast('已更新地址栏链接，可直接复制' + suffix);
      });
    } else {
      location.hash = 'd=' + code;
      showToast('已更新地址栏链接，可直接复制' + suffix);
    }
  }

  function exportJsonFile() {
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = (state.title || 'starside-tier') + '.json';
    a.click();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function handleImportJson() {
    var f = importJsonEl.files && importJsonEl.files[0];
    if (!f) return;
    f.text().then(function (txt) {
      var obj = JSON.parse(txt);
      if (!obj || !Array.isArray(obj.tiers) || !obj.tiers.length) {
        throw new Error('无效的 T 级表 JSON');
      }
      var custom = obj.custom && typeof obj.custom === 'object' ? obj.custom : Object.create(null);
      state = {
        preset: obj.preset || 'sf',
        title: typeof obj.title === 'string' ? obj.title : '',
        showTitle: obj.showTitle !== false,
        style: Object.assign(
          { label: 'none', head: 'tint', size: 'md', gap: 'tight' },
          obj.style || {}
        ),
        custom: custom,
        tiers: obj.tiers.map(function (r) {
          return {
            id: r.id || makeId('r_'),
            code: String(r.code || ''),
            sub: String(r.sub || ''),
            color: String(r.color || '#f9837c'),
            items: Array.isArray(r.items)
              ? r.items.filter(function (id) { return !!(byId[id] || custom[id]); })
              : []
          };
        }),
        bench: Array.isArray(obj.bench)
          ? obj.bench.filter(function (id) { return !!(byId[id] || custom[id]); })
          : []
      };
      importJsonEl.value = '';
      saveDraft();
      renderToolbar();
      renderBoard();
      renderBench();
      renderLibrary();
      showToast('已导入榜单 JSON');
    }).catch(function () {
      importJsonEl.value = '';
      showToast('导入失败：JSON 格式无效');
    });
  }

  /* =========================================================
     Canvas 纯前端高清 PNG 导图（2× DPR，所见即所得）
     ========================================================= */
  function loadImage(src) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = src;
    });
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return [249, 131, 124];
    var n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function mixHex(hex, baseRgb, ratio) {
    var c = hexToRgb(hex);
    var r = Math.round(c[0] * ratio + baseRgb[0] * (1 - ratio));
    var g = Math.round(c[1] * ratio + baseRgb[1] * (1 - ratio));
    var b = Math.round(c[2] * ratio + baseRgb[2] * (1 - ratio));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function truncateText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    var s = text;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) {
      s = s.slice(0, -1);
    }
    return s + '…';
  }

  function drawTileOnCanvas(ctx, item, img, x, y, tileSz, labelMode) {
    var belowH = labelMode === 'below' ? 20 : 0;
    var totalH = tileSz + belowH;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, tileSz, totalH, 3);
    ctx.clip();

    // 图标底色
    var m = item.m || 0;
    if (m === 2) {
      var rg = ctx.createRadialGradient(
        x + tileSz / 2, y + tileSz / 2, 0,
        x + tileSz / 2, y + tileSz / 2, tileSz * 0.48
      );
      rg.addColorStop(0, '#255a8a');
      rg.addColorStop(0.62, '#16334e');
      rg.addColorStop(0.66, '#131926');
      rg.addColorStop(1, '#131926');
      ctx.fillStyle = rg;
    } else if (m === 3) {
      var lg3 = ctx.createLinearGradient(x, y, x, y + tileSz);
      lg3.addColorStop(0, '#132c30');
      lg3.addColorStop(1, '#0e1c24');
      ctx.fillStyle = lg3;
    } else if (m === 4) {
      var lg4 = ctx.createLinearGradient(x, y, x, y + tileSz);
      lg4.addColorStop(0, '#27231c');
      lg4.addColorStop(1, '#171615');
      ctx.fillStyle = lg4;
    } else if (m === 5) {
      var lg5 = ctx.createLinearGradient(x, y, x, y + tileSz);
      lg5.addColorStop(0, '#2b2119');
      lg5.addColorStop(1, '#17161b');
      ctx.fillStyle = lg5;
    } else {
      ctx.fillStyle = '#161c2b';
    }
    ctx.fillRect(x, y, tileSz, tileSz);

    if (img) {
      if (m === 1) {
        var extra = tileSz * 0.06;
        ctx.drawImage(img, x - extra, y - extra, tileSz + extra * 2, tileSz + extra * 2);
      } else if (m >= 2) {
        var pad = Math.round(tileSz * (m === 2 ? 0.15 : 0.11));
        ctx.drawImage(img, x + pad, y + pad, tileSz - pad * 2, tileSz - pad * 2);
      } else {
        ctx.drawImage(img, x, y, tileSz, tileSz);
      }
    }

    if (labelMode === 'overlay') {
      var ov = ctx.createLinearGradient(x, y + tileSz - 28, x, y + tileSz);
      ov.addColorStop(0, 'rgba(9,11,18,0)');
      ov.addColorStop(0.45, 'rgba(9,11,18,0.72)');
      ov.addColorStop(1, 'rgba(9,11,18,0.95)');
      ctx.fillStyle = ov;
      ctx.fillRect(x, y + tileSz - 28, tileSz, 28);
      ctx.fillStyle = '#ebe7dc';
      ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(truncateText(ctx, item.n, tileSz - 6), x + tileSz / 2, y + tileSz - 3);
    } else if (labelMode === 'below') {
      ctx.fillStyle = '#161c2b';
      ctx.fillRect(x, y + tileSz, tileSz, belowH);
      ctx.fillStyle = '#ebe7dc';
      ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncateText(ctx, item.n, tileSz - 6), x + tileSz / 2, y + tileSz + belowH / 2);
    }

    ctx.restore();
  }

  function exportPng() {
    var tileSz = state.style.size === 'sm' ? 64 : (state.style.size === 'lg' ? 92 : 76);
    var gap = state.style.gap === 'normal' ? 6 : 3;
    var belowH = state.style.label === 'below' ? 20 : 0;
    var tileH = tileSz + belowH;
    var headW = 128;
    var padX = 10;
    var padY = 8;
    var boardW = Math.max(960, Math.min(1360, boardShellEl.clientWidth || 1200));
    var itemsW = boardW - headW - padX * 2;
    var cols = Math.max(1, Math.floor((itemsW + gap) / (tileSz + gap)));
    var titleH = state.showTitle ? 48 : 0;
    var footH = 26;

    var rowHeights = state.tiers.map(function (row) {
      var lines = Math.max(1, Math.ceil(row.items.length / cols));
      return Math.max(tileH + padY * 2, lines * tileH + (lines - 1) * gap + padY * 2);
    });
    var totalH = titleH + rowHeights.reduce(function (a, b) { return a + b; }, 0) + footH;

    // 预加载全部用到的图标
    var uniqueIds = [];
    var seen = Object.create(null);
    state.tiers.forEach(function (row) {
      row.items.forEach(function (id) {
        if (!seen[id]) {
          seen[id] = true;
          uniqueIds.push(id);
        }
      });
    });

    showToast('正在生成高清 PNG…');
    Promise.all(uniqueIds.map(function (id) {
      var it = getItem(id);
      return it ? loadImage(iconUrl(it)).then(function (img) { return [id, img]; }) : Promise.resolve([id, null]);
    })).then(function (pairs) {
      var imgMap = Object.create(null);
      pairs.forEach(function (p) { imgMap[p[0]] = p[1]; });

      var dpr = 2;
      var cv = document.createElement('canvas');
      cv.width = boardW * dpr;
      cv.height = totalH * dpr;
      var ctx = cv.getContext('2d');
      ctx.scale(dpr, dpr);

      // 背景
      ctx.fillStyle = '#0f131d';
      ctx.fillRect(0, 0, boardW, totalH);

      var curY = 0;
      if (state.showTitle) {
        ctx.fillStyle = '#161c2b';
        ctx.fillRect(0, 0, boardW, titleH);
        ctx.fillStyle = '#ebe7dc';
        ctx.font = '700 20px "Chakra Petch", "PingFang SC", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, state.title || 'Destiny 2 T 级表', boardW - 160), 16, titleH / 2);

        ctx.fillStyle = '#5b6472';
        ctx.font = '600 12px "Chakra Petch", sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('STARSIDE.WORK', boardW - 16, titleH / 2);

        ctx.fillStyle = '#2a3040';
        ctx.fillRect(0, titleH - 1, boardW, 1);
        curY = titleH;
      }

      state.tiers.forEach(function (row, idx) {
        var rh = rowHeights[idx];
        var isSolid = state.style.head === 'solid';

        // 梯队头
        if (isSolid) {
          ctx.fillStyle = row.color;
          ctx.fillRect(0, curY, headW, rh);
        } else {
          ctx.fillStyle = mixHex(row.color, [22, 28, 43], 0.16);
          ctx.fillRect(0, curY, headW, rh);
          ctx.fillStyle = row.color;
          ctx.fillRect(0, curY, 4, rh);
        }

        // 梯队文字
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        var hasSub = !!row.sub;
        ctx.fillStyle = isSolid ? '#11131a' : row.color;
        ctx.font = '700 20px "Chakra Petch", "PingFang SC", "Noto Sans SC", sans-serif';
        ctx.fillText(
          truncateText(ctx, row.code, headW - 16),
          headW / 2,
          curY + rh / 2 + (hasSub ? -9 : 0)
        );
        if (hasSub) {
          ctx.fillStyle = isSolid ? 'rgba(17,19,26,0.78)' : 'rgba(205,210,220,0.84)';
          ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
          ctx.fillText(truncateText(ctx, row.sub, headW - 14), headW / 2, curY + rh / 2 + 11);
        }

        // 竖分隔线
        ctx.fillStyle = '#2a3040';
        ctx.fillRect(headW - 1, curY, 1, rh);

        // 条目
        row.items.forEach(function (id, k) {
          var item = getItem(id);
          if (!item) return;
          var col = k % cols;
          var line = Math.floor(k / cols);
          var tx = headW + padX + col * (tileSz + gap);
          var ty = curY + padY + line * (tileH + gap);
          drawTileOnCanvas(ctx, item, imgMap[id], tx, ty, tileSz, state.style.label);
        });

        // 行底分隔线
        ctx.fillStyle = '#2a3040';
        ctx.fillRect(0, curY + rh - 1, boardW, 1);
        curY += rh;
      });

      // 页脚水印条
      ctx.fillStyle = '#0b0d14';
      ctx.fillRect(0, curY, boardW, footH);
      ctx.fillStyle = '#5b6472';
      ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('Generated by Starside · starside.work/tier/', boardW - 14, curY + footH / 2);

      // 外框发丝线
      ctx.strokeStyle = '#2a3040';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, boardW - 1, totalH - 1);

      cv.toBlob(function (blob) {
        if (!blob) {
          showToast('导出失败：无法生成图片');
          return;
        }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = (state.title || 'starside-tier') + '.png';
        a.click();
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        showToast('PNG 已导出');
      }, 'image/png');
    }).catch(function () {
      showToast('导出失败：请重试');
    });
  }

  function initPool(raw) {
    var cats = raw.cats || [];
    var items = (raw.items || []).map(function (row) {
      var cat = cats[row[3]];
      var obj = {
        id: row[0],
        n: row[1],
        e: row[2] || '',
        catIdx: row[3],
        catId: cat ? cat.id : '',
        i: row[4],
        m: row[5] || 0,
        f: row[6] || {}
      };
      byId[obj.id] = obj;
      return obj;
    });
    pool = { cats: cats, dict: raw.dict || {}, items: items };
    loadInitialState();
    mountShell();
    document.addEventListener('click', function () {
      if (openSwatchRow !== -1) {
        openSwatchRow = -1;
        renderBoard();
      }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && openSwatchRow !== -1) {
        openSwatchRow = -1;
        renderBoard();
      }
    });
    renderToolbar();
    renderBoard();
    renderBench();
    renderFilters();
    renderLibrary();
  }

  if (!BOOT || typeof BOOT.load !== 'function') {
    appEl.innerHTML = '<p class="empty">缺少全站启动脚本 boot.js，无法加载素材池。</p>';
    return;
  }

  BOOT.load('pool.json.gz', POOL_VER).then(initPool).catch(function (err) {
    appEl.innerHTML = '<p class="empty">素材池加载失败：' + String(err && err.message || err) + '</p>';
  });
})();
