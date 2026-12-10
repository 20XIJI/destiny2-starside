(function () {
  'use strict';

  var appEl = document.getElementById('tier-app');
  if (!appEl) return;

  var BOOT = window.starsideBoot;
  var POOL_VER = appEl.getAttribute('data-pool-ver') || '';
  var LIB_PAGE = 160;
  var DEFAULT_TITLE = 'Destiny 2 T 级表';
  var dlgMod = null;
  var leaving = false;

  function getDialog() {
    return dlgMod || (dlgMod = import('../assets/dialog.js'));
  }

  var SWATCHES = [
    '#ff4d6d', '#f9837c', '#ff9669', '#ffa956',
    '#ffbb48', '#efcb47', '#d5d855', '#b2e16e',
    '#85e589', '#6fd4a8', '#6bc0bd', '#73a9c4',
    '#7f94b0', '#8d96a6', '#757d8c', '#5c6370'
  ];

  var PRESETS = {
    sf: {
      name: 'S–F',
      rows: [
        ['S', '版本唯一神', '#f9837c'], ['A', '强力常驻', '#ffa956'],
        ['B', '表现稳健', '#ffbb48'], ['C', '对策备选', '#efcb47'],
        ['D', '明显落后', '#b2e16e'], ['F', '仓管级别', '#85e589']
      ]
    },
    t0: {
      name: 'T0–T3',
      rows: [
        ['T0', '独一档', '#f9837c'], ['T0.5', '次顶级', '#ff9669'],
        ['T1', '主流优选', '#ffa956'], ['T2', '对策 / 备选', '#efcb47'],
        ['T3', '泛用偏弱', '#85e589']
      ]
    },
    hang: {
      name: '从夯到拉',
      rows: [
        ['夯', '夯爆了', '#f9837c'], ['顶级', '稳坐神坛', '#ffa956'],
        ['人上人', '相当能打', '#efcb47'], ['NPC', '平平无奇', '#b2e16e'],
        ['拉完了', '真带不动', '#85e589']
      ]
    }
  };

  var STYLE_SEGS = [
    ['名牌', 'label', [['none', '纯图标'], ['overlay', '浮字'], ['below', '下挂']]],
    ['梯队头', 'head', [['tint', '暗染头'], ['solid', '实心头']]],
    ['尺寸', 'size', [['sm', '小'], ['md', '中'], ['lg', '大']]],
    ['间距', 'gap', [['tight', '紧凑'], ['normal', '舒展']]]
  ];

  var FILTER_LABELS = { cls: '职业', part: '部位', slot: '槽位', ty: '武器类型', el: '元素', grp: '分组' };
  var MODE_GRAD = { 3: ['#132c30', '#0e1c24'], 4: ['#27231c', '#171615'], 5: ['#2b2119', '#17161b'] };

  var pool = null;
  var byId = Object.create(null);
  var pinyinLoading = false;
  var activeCats = { 'exotic-armor': true };
  var subFilter = Object.create(null);
  var queryText = '';
  var libLimit = LIB_PAGE;
  var openSwatchRow = -1;
  var benchSticky = false;
  var dragInfo = null;
  var toastEl = null;
  var toastTimer = 0;

  var state = defaultState('sf');
  var barEl, boardShellEl, benchPanelEl, benchEl, benchCntEl, benchPinBtn, libFiltersEl, libGridEl, libCntEl, libMoreEl, fileInputEl;

  function makeId(prefix) {
    return prefix + Math.random().toString(36).slice(2, 8);
  }

  function defaultState(presetKey) {
    var p = PRESETS[presetKey] || PRESETS.sf;
    return {
      preset: presetKey,
      title: DEFAULT_TITLE,
      showTitle: true,
      style: { label: 'none', head: 'tint', size: 'md', gap: 'tight', rowTint: false, showSub: true },
      tiers: p.rows.map(function (r) {
        return { id: makeId('r_'), code: r[0], sub: r[1], color: r[2], items: [] };
      }),
      bench: [],
      custom: Object.create(null)
    };
  }

  function el(tag, props, children) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v === undefined || v === null) return;
        if (k === 'cls') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'on') Object.keys(v).forEach(function (ev) { node.addEventListener(ev, v[ev]); });
        else if (k in node && k !== 'list') node[k] = v;
        else node.setAttribute(k, String(v));
      });
    }
    if (Array.isArray(children)) {
      children.forEach(function (c) { if (c) node.appendChild(c); });
    }
    return node;
  }

  function iconUrl(item) {
    if (!item) return '';
    if (item.img) return item.img;
    var raw = item.i || '';
    return !raw ? '' : (raw.charAt(0) === '/' ? '..' + raw : '../assets/icons/' + raw + '.webp');
  }

  function getItem(id) {
    return byId[id] || state.custom[id] || null;
  }

  function placedSet() {
    var set = Object.create(null);
    state.tiers.forEach(function (row) { row.items.forEach(function (id) { set[id] = true; }); });
    state.bench.forEach(function (id) { set[id] = true; });
    return set;
  }

  function removeEverywhere(id) {
    state.tiers.forEach(function (row) {
      var idx = row.items.indexOf(id);
      if (idx !== -1) row.items.splice(idx, 1);
    });
    var bi = state.bench.indexOf(id);
    if (bi !== -1) state.bench.splice(bi, 1);
  }

  function pruneUnusedCustom() {
    var placed = placedSet();
    Object.keys(state.custom).forEach(function (k) { if (!placed[k]) delete state.custom[k]; });
  }

  function moveItem(id, targetType, targetRowIdx, beforeId) {
    if (!getItem(id) || beforeId === id) return;
    removeEverywhere(id);
    var dest = targetType === 'bench' ? state.bench : (state.tiers[targetRowIdx] && state.tiers[targetRowIdx].items);
    if (!dest) return;
    var pos = beforeId ? dest.indexOf(beforeId) : -1;
    if (pos !== -1) dest.splice(pos, 0, id);
    else dest.push(id);
  }

  function hasWork() {
    var s = state.style;
    if (state.bench.length > 0 || Object.keys(state.custom).length > 0) return true;
    if (state.tiers.some(function (r) { return r.items.length > 0; })) return true;
    if (state.preset !== 'sf' || state.title !== DEFAULT_TITLE || !state.showTitle) return true;
    if (s.label !== 'none' || s.head !== 'tint' || s.size !== 'md' || s.gap !== 'tight' || s.rowTint || !s.showSub) return true;
    var base = PRESETS.sf.rows;
    if (state.tiers.length !== base.length) return true;
    return state.tiers.some(function (r, i) {
      return r.code !== base[i][0] || r.sub !== base[i][1] || r.color !== base[i][2];
    });
  }

  function showToast(msg) {
    if (!toastEl) {
      toastEl = el('div', { cls: 'tier-toast' });
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { if (toastEl) toastEl.classList.remove('is-show'); }, 2200);
  }

  function ensurePinyin() {
    if ((window.starsidePy && typeof window.starsidePy.match === 'function') || pinyinLoading || !BOOT || typeof BOOT.ensurePinyin !== 'function') return;
    pinyinLoading = true;
    BOOT.ensurePinyin(function () {
      pinyinLoading = false;
      if (queryText) renderLibrary();
    }, { onError: function () { pinyinLoading = false; } });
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
    if (/[a-z]/.test(term) && window.starsidePy && typeof window.starsidePy.match === 'function') {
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
    var keys = Object.keys(subFilter);
    return pool.items.filter(function (it) {
      if (!activeCats[it.catId]) return false;
      for (var j = 0; j < keys.length; j++) {
        var fv = subFilter[keys[j]];
        if (fv !== '' && fv !== undefined && it.f[keys[j]] !== Number(fv)) return false;
      }
      return matchQuery(it, queryText);
    });
  }

  function applyPreset(key) {
    var p = PRESETS[key];
    if (!p) return;
    var oldRows = state.tiers;
    state.tiers = p.rows.map(function (r, idx) {
      return { id: makeId('r_'), code: r[0], sub: r[1], color: r[2], items: oldRows[idx] ? oldRows[idx].items.slice() : [] };
    });
    for (var i = state.tiers.length; i < oldRows.length; i++) {
      oldRows[i].items.forEach(function (id) { if (state.bench.indexOf(id) === -1) state.bench.push(id); });
    }
    state.preset = key;
    openSwatchRow = -1;
    renderToolbar();
    renderBoard();
    renderBench();
    showToast('已切换预设：' + p.name);
  }

  async function resetAll() {
    if (hasWork()) {
      var d = await getDialog();
      var ok = await d.confirm({
        title: '完全重置',
        message: '将清空画布、待选池、自定义图片与梯队修改，不可撤销。',
        okText: '完全重置',
        cancelText: '取消',
        destructive: true
      });
      if (!ok) return;
    }
    state = defaultState('sf');
    openSwatchRow = -1;
    benchSticky = false;
    if (benchPanelEl) benchPanelEl.classList.remove('is-sticky');
    if (benchPinBtn) benchPinBtn.setAttribute('aria-pressed', 'false');
    activeCats = { 'exotic-armor': true };
    subFilter = Object.create(null);
    queryText = '';
    libLimit = LIB_PAGE;
    renderToolbar();
    renderBoard();
    renderBench();
    renderFilters();
    renderLibrary();
    showToast('已重置为初始状态');
  }

  function buildTile(item, where, rowIdx) {
    var isCustom = !!state.custom[item.id];
    var baseTitle = item.e ? (item.n + ' (' + item.e + ')') : item.n;
    var suffix = where === 'tier' ? (isCustom ? ' · 双击改名 · 右键退回待选池' : ' · 右键退回待选池') : (isCustom ? ' · 双击改名' : '');
    var tile = el('div', {
      cls: 'tile',
      'data-id': item.id,
      'data-m': String(item.m || 0),
      title: baseTitle + suffix,
      draggable: true
    }, [
      el('div', { cls: 'tile-ico' }, [el('img', { src: iconUrl(item), alt: item.n, loading: 'lazy', decoding: 'async' })]),
      el('div', { cls: 'tile-nm', text: item.n })
    ]);

    function startRename(ev) {
      if (!state.custom[item.id]) return;
      ev.stopPropagation();
      if (tile.querySelector('.tile-rename-in')) return;
      tile.draggable = false;
      var done = false;
      var inp = el('input', {
        type: 'text', cls: 'tile-rename-in', value: state.custom[item.id].n, 'aria-label': '修改图片名称',
        on: {
          click: function (ce) { ce.stopPropagation(); },
          blur: function () { finish(true); },
          keydown: function (ke) {
            if (ke.key === 'Enter') { ke.preventDefault(); finish(true); }
            else if (ke.key === 'Escape') { ke.preventDefault(); finish(false); }
          }
        }
      });
      function finish(commit) {
        if (done) return;
        done = true;
        if (commit && state.custom[item.id] && inp.value.trim()) {
          state.custom[item.id].n = inp.value.trim();
        }
        renderBoard();
        renderBench();
      }
      tile.appendChild(inp);
      inp.focus();
      inp.select();
    }

    if (where === 'tier' || where === 'bench') {
      if (isCustom) {
        tile.appendChild(el('button', { type: 'button', cls: 'tile-ed', title: '修改名称', text: '✎', on: { click: startRename } }));
        tile.addEventListener('dblclick', startRename);
      }
      tile.appendChild(el('button', {
        type: 'button', cls: 'tile-rm', title: where === 'tier' ? '退回待选池' : '移出待选池', text: '×',
        on: {
          click: function (ev) {
            ev.stopPropagation();
            if (where === 'tier') moveItem(item.id, 'bench', -1, null);
            else { removeEverywhere(item.id); pruneUnusedCustom(); }
            renderBoard();
            renderBench();
            renderLibrary();
          }
        }
      }));
    }

    tile.addEventListener('dragstart', function (ev) {
      dragInfo = { id: item.id, from: where, rowIdx: rowIdx };
      tile.classList.add('is-dragging');
      if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', item.id); }
    });
    tile.addEventListener('dragend', function () {
      tile.classList.remove('is-dragging');
      clearDropIndicators();
      dragInfo = null;
    });
    if (where === 'tier') {
      tile.addEventListener('contextmenu', function (ev) {
        ev.preventDefault();
        moveItem(item.id, 'bench', -1, null);
        renderBoard();
        renderBench();
      });
    } else if (where === 'lib') {
      tile.addEventListener('click', function () {
        if (placedSet()[item.id]) { showToast('「' + item.n + '」已在画布或待选池中'); return; }
        state.bench.push(item.id);
        renderBench();
        renderLibrary();
      });
    }
    return tile;
  }

  function clearDropIndicators() {
    appEl.querySelectorAll('.is-over, .is-file-over, .drop-before, .drop-after').forEach(function (n) {
      n.classList.remove('is-over', 'is-file-over', 'drop-before', 'drop-after');
    });
  }

  function bindDropZone(zone, targetType, targetRowIdx) {
    zone.addEventListener('dragover', function (ev) {
      if (dragInfo) {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        clearDropIndicators();
        zone.classList.add('is-over');
        var tile = ev.target instanceof Element ? ev.target.closest('.tile') : null;
        if (tile && tile.parentNode === zone && tile.getAttribute('data-id') !== dragInfo.id) {
          var rect = tile.getBoundingClientRect();
          tile.classList.add(ev.clientX > rect.left + rect.width / 2 ? 'drop-after' : 'drop-before');
        }
      } else if (ev.dataTransfer && ev.dataTransfer.types && Array.prototype.indexOf.call(ev.dataTransfer.types, 'Files') !== -1) {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        clearDropIndicators();
        zone.classList.add('is-file-over');
      }
    });
    zone.addEventListener('dragleave', function (ev) {
      if (!zone.contains(ev.relatedTarget)) zone.classList.remove('is-over', 'is-file-over');
    });
    zone.addEventListener('drop', function (ev) {
      if (dragInfo) {
        ev.preventDefault();
        var tile = ev.target instanceof Element ? ev.target.closest('.tile') : null;
        var beforeId = null;
        if (tile && tile.parentNode === zone) {
          var rect = tile.getBoundingClientRect();
          if (ev.clientX > rect.left + rect.width / 2) {
            var nextEl = tile.nextElementSibling;
            beforeId = nextEl && nextEl.classList.contains('tile') ? nextEl.getAttribute('data-id') : null;
          } else {
            beforeId = tile.getAttribute('data-id');
          }
        }
        moveItem(dragInfo.id, targetType, targetRowIdx, beforeId);
        clearDropIndicators();
        dragInfo = null;
        renderBoard();
        renderBench();
        renderLibrary();
      } else if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
        ev.preventDefault();
        clearDropIndicators();
        importCustomFiles(ev.dataTransfer.files, targetType, targetRowIdx);
      }
    });
  }

  function makeSeg(options, currentVal, onChange) {
    var wrap = el('div', { cls: 't-seg' });
    options.forEach(function (opt) {
      wrap.appendChild(el('button', {
        type: 'button', text: opt[1], 'aria-pressed': opt[0] === currentVal ? 'true' : 'false',
        on: {
          click: function (ev) {
            wrap.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', b === ev.currentTarget ? 'true' : 'false'); });
            onChange(opt[0]);
          }
        }
      }));
    });
    return wrap;
  }

  function mountShell() {
    appEl.innerHTML =
      '<section class="tier-bar" aria-label="梯队工具栏"></section>' +
      '<section id="tier-board" class="tier-board-shell" aria-label="T 级表画布"></section>' +
      '<section id="tier-dock" class="tier-dock">' +
        '<div class="dock-panel bench-panel">' +
          '<div class="dock-head">' +
            '<h2 class="dock-title">待选池<span class="dock-cnt" data-r="bcnt"></span></h2>' +
            '<div class="tier-group">' +
              '<button type="button" class="toggle" data-r="pin" aria-pressed="false">底栏固定</button>' +
              '<button type="button" class="op" data-r="up">上传图片</button>' +
              '<span class="op-sep" aria-hidden="true"></span>' +
              '<button type="button" class="op is-quiet" data-r="clrb">清空</button>' +
            '</div>' +
          '</div>' +
          '<div class="bench-drop" data-r="bench"></div>' +
        '</div>' +
        '<div class="dock-panel">' +
          '<div class="dock-head">' +
            '<h2 class="dock-title">图标素材库<span class="dock-cnt" data-r="lcnt"></span></h2>' +
            '<div class="tier-group"><button type="button" class="op" data-r="addall">当前筛选全部放入待选池</button></div>' +
          '</div>' +
          '<div class="lib-filters" data-r="filters"></div>' +
          '<div class="lib-grid" data-r="grid"></div>' +
          '<div class="lib-more" data-r="more" hidden><button type="button" class="op" data-r="morebtn">加载更多</button></div>' +
        '</div>' +
      '</section>' +
      '<input type="file" accept="image/*" multiple class="sr-file" data-r="file">';

    var q = function (s) { return appEl.querySelector(s); };
    barEl = q('.tier-bar');
    boardShellEl = q('#tier-board');
    benchPanelEl = q('.bench-panel');
    benchEl = q('[data-r="bench"]');
    benchCntEl = q('[data-r="bcnt"]');
    benchPinBtn = q('[data-r="pin"]');
    libFiltersEl = q('[data-r="filters"]');
    libGridEl = q('[data-r="grid"]');
    libCntEl = q('[data-r="lcnt"]');
    libMoreEl = q('[data-r="more"]');
    fileInputEl = q('[data-r="file"]');

    bindDropZone(benchEl, 'bench', -1);
    benchPinBtn.addEventListener('click', function () {
      benchSticky = !benchSticky;
      benchPanelEl.classList.toggle('is-sticky', benchSticky);
      benchPinBtn.setAttribute('aria-pressed', benchSticky ? 'true' : 'false');
    });
    q('[data-r="up"]').addEventListener('click', function () { fileInputEl.click(); });
    q('[data-r="clrb"]').addEventListener('click', function () {
      if (!state.bench.length) return;
      state.bench = [];
      pruneUnusedCustom();
      renderBench();
      renderLibrary();
    });
    q('[data-r="addall"]').addEventListener('click', addFilteredToBench);
    q('[data-r="morebtn"]').addEventListener('click', function () { libLimit += LIB_PAGE; renderLibrary(); });
    fileInputEl.addEventListener('change', function () {
      if (fileInputEl.files && fileInputEl.files.length) importCustomFiles(fileInputEl.files, 'bench', -1);
      fileInputEl.value = '';
    });
  }

  function renderToolbar() {
    barEl.textContent = '';
    var r1L = el('div', { cls: 'tier-group' }, [
      el('span', { cls: 'tier-group-label', text: '梯队预设' }),
      makeSeg([['sf', 'S–F'], ['t0', 'T0–T3'], ['hang', '从夯到拉']], state.preset, applyPreset),
      el('button', {
        type: 'button', cls: 'op', text: '+ 梯队',
        on: {
          click: function () {
            state.tiers.push({ id: makeId('r_'), code: '新梯队', sub: '', color: SWATCHES[state.tiers.length % SWATCHES.length], items: [] });
            renderBoard();
          }
        }
      })
    ]);
    var r1R = el('div', { cls: 'tier-group' }, [
      el('button', {
        type: 'button', cls: 'op is-quiet', text: '清空',
        on: {
          click: function () {
            var moved = 0;
            state.tiers.forEach(function (row) {
              row.items.forEach(function (id) { if (state.bench.indexOf(id) === -1) state.bench.push(id); moved++; });
              row.items = [];
            });
            if (!moved) return;
            renderBoard();
            renderBench();
            showToast('已将 ' + moved + ' 项退回待选池');
          }
        }
      }),
      el('button', { type: 'button', cls: 'op is-quiet', text: '重置', on: { click: resetAll } }),
      el('span', { cls: 'op-sep', 'aria-hidden': 'true' }),
      el('button', { type: 'button', cls: 'op', text: '导出图片', on: { click: openExportStudio } })
    ]);

    var r2L = el('div', { cls: 'tier-group' });
    STYLE_SEGS.forEach(function (cfg) {
      r2L.appendChild(el('span', { cls: 'tier-group-label', text: cfg[0] }));
      r2L.appendChild(makeSeg(cfg[2], state.style[cfg[1]], function (v) {
        state.style[cfg[1]] = v;
        syncBoardAttrs();
      }));
    });
    var rowTintBtn = el('button', {
      type: 'button', cls: 'toggle', text: '行染', 'aria-pressed': state.style.rowTint ? 'true' : 'false',
      on: {
        click: function () {
          state.style.rowTint = !state.style.rowTint;
          rowTintBtn.setAttribute('aria-pressed', state.style.rowTint ? 'true' : 'false');
          syncBoardAttrs();
        }
      }
    });
    var subBtn = el('button', {
      type: 'button', cls: 'toggle', text: '副标题', 'aria-pressed': state.style.showSub ? 'true' : 'false',
      on: {
        click: function () {
          state.style.showSub = !state.style.showSub;
          subBtn.setAttribute('aria-pressed', state.style.showSub ? 'true' : 'false');
          syncBoardAttrs();
        }
      }
    });
    var titleBtn = el('button', {
      type: 'button', cls: 'toggle', text: '标题栏', 'aria-pressed': state.showTitle ? 'true' : 'false',
      on: {
        click: function () {
          state.showTitle = !state.showTitle;
          titleBtn.setAttribute('aria-pressed', state.showTitle ? 'true' : 'false');
          renderBoard();
        }
      }
    });

    barEl.appendChild(el('div', { cls: 'tier-bar-row' }, [r1L, r1R]));
    barEl.appendChild(el('div', { cls: 'tier-bar-row' }, [r2L, el('div', { cls: 'tier-group' }, [rowTintBtn, subBtn, titleBtn])]));
  }

  function syncBoardAttrs() {
    boardShellEl.setAttribute('data-label', state.style.label);
    boardShellEl.setAttribute('data-head', state.style.head);
    boardShellEl.setAttribute('data-size', state.style.size);
    boardShellEl.setAttribute('data-gap', state.style.gap);
    boardShellEl.setAttribute('data-row-tint', state.style.rowTint ? '1' : '0');
    boardShellEl.setAttribute('data-sub', state.style.showSub ? '1' : '0');
  }

  function renderBoard() {
    syncBoardAttrs();
    boardShellEl.textContent = '';
    boardShellEl.appendChild(el('div', { cls: 'board-title-bar', hidden: !state.showTitle }, [
      el('input', {
        type: 'text', cls: 'board-title-input', value: state.title, placeholder: '输入榜单标题…', 'aria-label': '榜单标题',
        on: { input: function (ev) { state.title = ev.currentTarget.value; } }
      }),
      el('span', { cls: 'board-title-mark', text: 'STARSIDE.WORK' })
    ]));

    function moveRow(idx, delta) {
      var to = idx + delta;
      if (to < 0 || to >= state.tiers.length) return;
      var tmp = state.tiers[to];
      state.tiers[to] = state.tiers[idx];
      state.tiers[idx] = tmp;
      openSwatchRow = -1;
      renderBoard();
    }

    state.tiers.forEach(function (row, idx) {
      var colBtn = el('button', {
        type: 'button', title: '更换梯队颜色', text: '●',
        on: { click: function (ev) { ev.stopPropagation(); openSwatchRow = openSwatchRow === idx ? -1 : idx; renderBoard(); } }
      });
      colBtn.style.color = row.color;

      var swPop = el('div', {
        cls: 'tier-color-pop', hidden: openSwatchRow !== idx,
        on: { click: function (ev) { ev.stopPropagation(); } }
      }, SWATCHES.map(function (hex) {
        var sw = el('button', {
          type: 'button', cls: 'tier-swatch', title: hex,
          'aria-pressed': row.color.toLowerCase() === hex.toLowerCase() ? 'true' : 'false',
          on: { click: function () { row.color = hex; openSwatchRow = -1; renderBoard(); } }
        });
        sw.style.background = hex;
        return sw;
      }));

      var ops = el('div', { cls: 'tier-head-ops' }, [
        el('button', { type: 'button', title: '上移梯队', text: '↑', disabled: idx === 0, on: { click: function () { moveRow(idx, -1); } } }),
        el('button', { type: 'button', title: '下移梯队', text: '↓', disabled: idx === state.tiers.length - 1, on: { click: function () { moveRow(idx, 1); } } }),
        colBtn,
        el('button', {
          type: 'button', title: '删除梯队（条目退回待选池）', text: '×',
          on: {
            click: function () {
              if (state.tiers.length <= 1) { showToast('至少保留一行梯队'); return; }
              row.items.forEach(function (id) { if (state.bench.indexOf(id) === -1) state.bench.push(id); });
              state.tiers.splice(idx, 1);
              openSwatchRow = -1;
              renderBoard();
              renderBench();
            }
          }
        })
      ]);

      var head = el('div', { cls: 'tier-head' + (openSwatchRow === idx ? ' has-pop' : '') }, [
        el('input', { type: 'text', cls: 'tier-code-in', value: row.code, 'aria-label': '梯队名称', on: { input: function (ev) { row.code = ev.currentTarget.value; } } }),
        el('input', { type: 'text', cls: 'tier-sub-in', value: row.sub, placeholder: '副标题', 'aria-label': '梯队副标题', on: { input: function (ev) { row.sub = ev.currentTarget.value; } } }),
        ops,
        swPop
      ]);

      var drop = el('div', { cls: 'tier-drop' + (!row.items.length ? ' is-empty' : '') });
      bindDropZone(drop, 'tier', idx);
      row.items.forEach(function (id) {
        var item = getItem(id);
        if (item) drop.appendChild(buildTile(item, 'tier', idx));
      });

      var rowEl = el('div', { cls: 'tier-row' + (!state.showTitle && idx === 0 ? ' is-first-row' : '') }, [head, drop]);
      rowEl.style.setProperty('--tc', row.color);
      boardShellEl.appendChild(rowEl);
    });
  }

  function renderBench() {
    benchEl.textContent = '';
    benchEl.classList.toggle('is-empty', !state.bench.length);
    benchCntEl.textContent = state.bench.length ? ('（' + state.bench.length + ' 项）') : '';
    if (!state.bench.length) {
      benchEl.appendChild(el('span', { cls: 'tier-drop-hint', text: '点击下方图标加入，或拖入本地图片' }));
      return;
    }
    state.bench.forEach(function (id) {
      var it = getItem(id);
      if (it) benchEl.appendChild(buildTile(it, 'bench', -1));
    });
  }

  function renderFilters() {
    if (!pool) return;
    libFiltersEl.textContent = '';

    var allOn = pool.cats.every(function (c) { return !!activeCats[c.id]; });
    var catRow = el('div', { cls: 'cat-pills' }, [
      el('button', {
        type: 'button', cls: 'toggle', text: '全选分类', 'aria-pressed': allOn ? 'true' : 'false',
        on: {
          click: function () {
            pool.cats.forEach(function (c) { activeCats[c.id] = !allOn; });
            if (allOn) activeCats[pool.cats[0].id] = true;
            subFilter = Object.create(null);
            libLimit = LIB_PAGE;
            renderFilters();
            renderLibrary();
          }
        }
      })
    ]);

    pool.cats.forEach(function (c) {
      catRow.appendChild(el('button', {
        type: 'button', cls: 'toggle', text: c.name, 'aria-pressed': activeCats[c.id] ? 'true' : 'false',
        title: '单击切换分类；按住 Shift / Ctrl / Cmd 可多选混排',
        on: {
          click: function (ev) {
            if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
              activeCats[c.id] = !activeCats[c.id];
              if (!Object.keys(activeCats).some(function (k) { return activeCats[k]; })) activeCats[c.id] = true;
            } else {
              activeCats = Object.create(null);
              activeCats[c.id] = true;
            }
            subFilter = Object.create(null);
            var ids = pool.cats.filter(function (x) { return activeCats[x.id]; }).map(function (x) { return x.id; });
            if (ids.length === 1 && ids[0] === 'artifact-mod') {
              var firstArt = pool.items.find(function (it) { return it.catId === 'artifact-mod' && it.f.grp !== undefined; });
              if (firstArt) subFilter.grp = String(firstArt.f.grp);
            }
            libLimit = LIB_PAGE;
            renderFilters();
            renderLibrary();
          }
        }
      }));
    });
    libFiltersEl.appendChild(catRow);

    var subRow = el('div', { cls: 'sub-filters' }, [
      el('input', {
        type: 'search', cls: 'f-search', value: queryText, autocomplete: 'off',
        placeholder: '搜索中文、拼音或英文名…', 'aria-label': '搜索素材',
        on: {
          focus: ensurePinyin,
          input: function (ev) { ensurePinyin(); queryText = ev.currentTarget.value.trim(); libLimit = LIB_PAGE; renderLibrary(); }
        }
      })
    ]);

    var filterKeys = [];
    pool.cats.forEach(function (c) {
      if (activeCats[c.id]) c.filters.forEach(function (fk) { if (filterKeys.indexOf(fk) === -1) filterKeys.push(fk); });
    });
    var present = Object.create(null);
    filterKeys.forEach(function (fk) { present[fk] = Object.create(null); });
    pool.items.forEach(function (it) {
      if (!activeCats[it.catId]) return;
      filterKeys.forEach(function (fk) { if (it.f[fk] !== undefined) present[fk][it.f[fk]] = true; });
    });

    var onlyArt = pool.cats.filter(function (x) { return activeCats[x.id]; }).length === 1 && !!activeCats['artifact-mod'];
    filterKeys.forEach(function (fk) {
      var idxs = Object.keys(present[fk]).map(Number).sort(function (a, b) { return a - b; });
      if (idxs.length <= 1) return;
      var labelName = (fk === 'grp' && onlyArt) ? '赛季神器' : (FILTER_LABELS[fk] || fk);
      var sel = el('select', {
        cls: 'f-select', 'aria-label': labelName,
        on: {
          change: function () {
            if (sel.value === '') delete subFilter[fk]; else subFilter[fk] = sel.value;
            libLimit = LIB_PAGE;
            renderLibrary();
          }
        }
      }, [el('option', { value: '', text: '全部' + labelName })].concat(
        idxs.map(function (vi) { return el('option', { value: String(vi), text: pool.dict[fk][vi] || String(vi) }); })
      ));
      sel.value = subFilter[fk] !== undefined ? String(subFilter[fk]) : '';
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
    if (!libMoreEl.hidden) libMoreEl.firstChild.textContent = '加载更多（剩余 ' + (list.length - showCount) + ' 项）';
  }

  async function addFilteredToBench() {
    var list = filteredItems();
    if (!list.length) { showToast('当前筛选没有可加入的条目'); return; }
    if (list.length > 200) {
      var d = await getDialog();
      var ok = await d.confirm({
        title: '批量放入待选池',
        message: '当前命中 ' + list.length + ' 项，数量较多。确定全部放入吗？',
        okText: '全部放入',
        cancelText: '取消'
      });
      if (!ok) return;
    }
    var placed = placedSet();
    var added = 0;
    list.forEach(function (it) {
      if (!placed[it.id]) { state.bench.push(it.id); placed[it.id] = true; added++; }
    });
    renderBench();
    renderLibrary();
    showToast(added ? ('已放入待选池 ' + added + ' 项') : '筛选结果均已在画布或待选池中');
  }

  function importCustomFiles(files, targetType, targetRowIdx) {
    var tasks = [];
    for (var i = 0; i < files.length; i++) {
      if (files[i] && (!files[i].type || files[i].type.indexOf('image/') === 0)) tasks.push(readCustomImage(files[i]));
    }
    if (!tasks.length) { showToast('仅支持图片文件'); return; }
    Promise.all(tasks).then(function (items) {
      var dest = targetType === 'tier' && state.tiers[targetRowIdx] ? state.tiers[targetRowIdx].items : state.bench;
      var added = 0;
      items.forEach(function (it) { if (it) { state.custom[it.id] = it; dest.push(it.id); added++; } });
      if (added) {
        renderBoard();
        renderBench();
        showToast('已导入自定义图片 ' + added + ' 张（双击可改名）');
      }
    }).catch(function () { showToast('导入自定义图片失败'); });
  }

  function readCustomImage(file) {
    return new Promise(function (resolve) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var cv = document.createElement('canvas');
          cv.width = cv.height = 160;
          var side = Math.min(img.width, img.height);
          cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 160, 160);
          resolve({ id: makeId('u:'), n: file.name.replace(/\.[^.]+$/, '') || '自定义图片', e: '', m: 0, img: cv.toDataURL('image/webp', 0.88) });
        };
        img.onerror = function () { resolve(null); };
        img.src = typeof reader.result === 'string' ? reader.result : '';
      };
      reader.onerror = function () { resolve(null); };
      reader.readAsDataURL(file);
    });
  }

  function mixHex(hex, baseRgb, ratio) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    var n = m ? parseInt(m[1], 16) : 0xf9837c;
    var c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round(c[i] * ratio + baseRgb[i] * (1 - ratio)); }).join(',') + ')';
  }

  function drawTileOnCanvas(ctx, item, img, x, y, sz, labelMode, truncText) {
    var belowH = labelMode === 'below' ? 20 : 0;
    var m = item.m || 0;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, sz, sz + belowH, 4);
    ctx.clip();

    if (m === 2) {
      var rg = ctx.createRadialGradient(x + sz / 2, y + sz / 2, 0, x + sz / 2, y + sz / 2, sz * 0.48);
      rg.addColorStop(0, '#255a8a'); rg.addColorStop(0.62, '#16334e'); rg.addColorStop(0.66, '#131926'); rg.addColorStop(1, '#131926');
      ctx.fillStyle = rg;
    } else if (MODE_GRAD[m]) {
      var lg = ctx.createLinearGradient(x, y, x, y + sz);
      lg.addColorStop(0, MODE_GRAD[m][0]); lg.addColorStop(1, MODE_GRAD[m][1]);
      ctx.fillStyle = lg;
    } else {
      ctx.fillStyle = '#161c2b';
    }
    ctx.fillRect(x, y, sz, sz);

    if (img) {
      if (m === 1) ctx.drawImage(img, x - sz * 0.06, y - sz * 0.06, sz * 1.12, sz * 1.12);
      else if (m >= 2) { var pad = Math.round(sz * (m === 2 ? 0.15 : 0.11)); ctx.drawImage(img, x + pad, y + pad, sz - pad * 2, sz - pad * 2); }
      else ctx.drawImage(img, x, y, sz, sz);
    }

    if (labelMode === 'overlay') {
      var ov = ctx.createLinearGradient(x, y + sz - 28, x, y + sz);
      ov.addColorStop(0, 'rgba(9,11,18,0)'); ov.addColorStop(0.45, 'rgba(9,11,18,0.72)'); ov.addColorStop(1, 'rgba(9,11,18,0.95)');
      ctx.fillStyle = ov;
      ctx.fillRect(x, y + sz - 28, sz, 28);
      ctx.fillStyle = '#ebe7dc';
      ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(truncText(ctx, item.n, sz - 6), x + sz / 2, y + sz - 3);
    } else if (labelMode === 'below') {
      ctx.fillStyle = '#161c2b';
      ctx.fillRect(x, y + sz, sz, belowH);
      ctx.fillStyle = '#ebe7dc';
      ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncText(ctx, item.n, sz - 6), x + sz / 2, y + sz + belowH / 2);
    }
    ctx.restore();
  }

  function renderBoardImage(opts, studio) {
    var showTitle = opts && typeof opts.showTitle === 'boolean' ? opts.showTitle : !!state.showTitle;
    var tileSz = state.style.size === 'sm' ? 64 : (state.style.size === 'lg' ? 92 : 76);
    var gap = state.style.gap === 'normal' ? 6 : 3;
    var tileH = tileSz + (state.style.label === 'below' ? 20 : 0);
    var headW = 128, padX = 10, padY = 8;
    var boardW = Math.max(960, Math.min(1360, boardShellEl.clientWidth || 1200));
    var cols = Math.max(1, Math.floor((boardW - headW - padX * 2 + gap) / (tileSz + gap)));
    var titleH = showTitle ? 48 : 0, footH = 26;
    var rowHeights = state.tiers.map(function (row) {
      var lines = Math.max(1, Math.ceil(row.items.length / cols));
      return Math.max(tileH + padY * 2, lines * tileH + (lines - 1) * gap + padY * 2);
    });
    var totalH = titleH + rowHeights.reduce(function (a, b) { return a + b; }, 0) + footH;

    var seen = Object.create(null);
    var uniqueIds = [];
    state.tiers.forEach(function (r) { r.items.forEach(function (id) { if (!seen[id]) { seen[id] = true; uniqueIds.push(id); } }); });

    return Promise.all(uniqueIds.map(function (id) {
      var it = getItem(id);
      if (!it) return Promise.resolve([id, null]);
      return new Promise(function (res) {
        var img = new Image();
        img.onload = function () { res([id, img]); };
        img.onerror = function () { res([id, null]); };
        img.src = iconUrl(it);
      });
    })).then(function (pairs) {
      var imgMap = Object.create(null);
      pairs.forEach(function (p) { imgMap[p[0]] = p[1]; });
      var cv = document.createElement('canvas');
      cv.width = boardW * 2;
      cv.height = totalH * 2;
      var ctx = cv.getContext('2d');
      ctx.scale(2, 2);
      ctx.fillStyle = '#0f131d';
      ctx.fillRect(0, 0, boardW, totalH);

      var curY = 0;
      if (showTitle) {
        ctx.fillStyle = '#161c2b'; ctx.fillRect(0, 0, boardW, titleH);
        ctx.fillStyle = '#ebe7dc'; ctx.font = '700 20px "Chakra Petch", "PingFang SC", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(studio.truncText(ctx, state.title || DEFAULT_TITLE, boardW - 160), 16, titleH / 2);
        ctx.fillStyle = '#5b6472'; ctx.font = '600 12px "Chakra Petch", sans-serif'; ctx.textAlign = 'right';
        ctx.fillText('STARSIDE.WORK', boardW - 16, titleH / 2);
        ctx.fillStyle = '#2a3040'; ctx.fillRect(0, titleH - 1, boardW, 1);
        curY = titleH;
      }

      state.tiers.forEach(function (row, idx) {
        var rh = rowHeights[idx], isSolid = state.style.head === 'solid';
        var showSub = !!state.style.showSub && !!row.sub;
        if (state.style.rowTint) {
          var rowGrad = ctx.createLinearGradient(headW, curY, headW + (boardW - headW) * 0.72, curY);
          rowGrad.addColorStop(0, mixHex(row.color, [15, 19, 29], 0.1));
          rowGrad.addColorStop(1, '#0f131d');
          ctx.fillStyle = rowGrad;
          ctx.fillRect(headW, curY, boardW - headW, rh);
        }
        ctx.fillStyle = isSolid ? row.color : mixHex(row.color, [22, 28, 43], 0.16);
        ctx.fillRect(0, curY, headW, rh);
        if (!isSolid) { ctx.fillStyle = row.color; ctx.fillRect(0, curY, 4, rh); }

        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = isSolid ? '#11131a' : row.color;
        ctx.font = '700 20px "Chakra Petch", "PingFang SC", "Noto Sans SC", sans-serif';
        ctx.fillText(studio.truncText(ctx, row.code, headW - 16), headW / 2, curY + rh / 2 + (showSub ? -9 : 0));
        if (showSub) {
          ctx.fillStyle = isSolid ? 'rgba(17,19,26,0.78)' : 'rgba(205,210,220,0.84)';
          ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
          ctx.fillText(studio.truncText(ctx, row.sub, headW - 14), headW / 2, curY + rh / 2 + 11);
        }
        ctx.fillStyle = '#2a3040'; ctx.fillRect(headW - 1, curY, 1, rh);

        row.items.forEach(function (id, k) {
          var item = getItem(id);
          if (item) drawTileOnCanvas(ctx, item, imgMap[id], headW + padX + (k % cols) * (tileSz + gap), curY + padY + Math.floor(k / cols) * (tileH + gap), tileSz, state.style.label, studio.truncText);
        });
        ctx.fillStyle = '#2a3040'; ctx.fillRect(0, curY + rh - 1, boardW, 1);
        curY += rh;
      });

      ctx.fillStyle = '#0b0d14'; ctx.fillRect(0, curY, boardW, footH);
      ctx.fillStyle = '#5b6472'; ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText('Generated by Starside · starside.work/tier/', boardW - 14, curY + footH / 2);
      ctx.strokeStyle = '#2a3040'; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, boardW - 1, totalH - 1);

      return studio.canvasToBlob(cv, 'image/png').then(function (blob) {
        return { blob: blob, width: boardW * 2, height: totalH * 2 };
      });
    });
  }

  function openExportStudio() {
    void import('../assets/img-studio.js').then(function (studio) {
      studio.open({
        title: 'T 级表导出图',
        controls: [
          { id: 'showTitle', type: 'toggle', label: '显示标题栏', default: !!state.showTitle }
        ],
        filename: function () {
          return state.title || 'starside-tier';
        },
        render: function (opts) {
          return renderBoardImage(opts, studio);
        }
      });
    }).catch(function (err) {
      showToast('导出模块加载失败：' + (err && err.message ? err.message : '请重试'));
    });
  }

  if (!BOOT || typeof BOOT.load !== 'function') {
    appEl.innerHTML = '<p class="empty">缺少全站启动脚本 boot.js，无法加载素材池。</p>';
    return;
  }

  BOOT.load('pool.json.gz', POOL_VER).then(function (raw) {
    var cats = raw.cats || [];
    pool = {
      cats: cats,
      dict: raw.dict || {},
      items: (raw.items || []).map(function (row) {
        var obj = { id: row[0], n: row[1], e: row[2] || '', catId: cats[row[3]] ? cats[row[3]].id : '', i: row[4], m: row[5] || 0, f: row[6] || {} };
        byId[obj.id] = obj;
        return obj;
      })
    };
    mountShell();
    window.addEventListener('beforeunload', function (e) {
      if (leaving || !hasWork()) return;
      e.preventDefault();
      e.returnValue = '';
    });
    document.addEventListener('click', function (ev) {
      if (openSwatchRow !== -1) { openSwatchRow = -1; renderBoard(); }
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      var a = ev.target instanceof Element ? ev.target.closest('a[href]') : null;
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      var raw = a.getAttribute('href') || '';
      if (!raw || raw.charAt(0) === '#' || /^javascript:/i.test(raw)) return;
      if (!hasWork()) return;
      ev.preventDefault();
      void getDialog().then(function (d) {
        return d.confirm({
          title: '离开当前页面',
          message: '当前 T 级表尚未导出，离开后内容将清空。',
          okText: '确认离开',
          cancelText: '留在当前页',
          destructive: true
        });
      }).then(function (ok) {
        if (!ok) return;
        leaving = true;
        location.href = a.href;
      });
    });
    document.addEventListener('keydown', function (ev) {
      if (document.querySelector('dialog[open]')) return;
      if (ev.key === 'Escape' && openSwatchRow !== -1) { openSwatchRow = -1; renderBoard(); }
    });
    renderToolbar();
    renderBoard();
    renderBench();
    renderFilters();
    renderLibrary();
  }).catch(function (err) {
    appEl.innerHTML = '<p class="empty">素材池加载失败：' + String((err && err.message) || err) + '</p>';
  });
})();
