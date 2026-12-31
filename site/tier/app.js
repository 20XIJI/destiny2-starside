(function () {
  'use strict';

  var appEl = document.getElementById('tier-app');
  if (!appEl) return;

  var BOOT = window.starsideBoot;
  var POOL_VER = appEl.getAttribute('data-pool-ver') || '';
  var LIB_PAGE = 160;
  var DEFAULT_TITLE = 'Destiny 2 T 级表';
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

  function hexRgb(hex) {
    return [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); });
  }

  var G = [1, 2, 3, 4, 5, 6, 7, 8].map(function (i) { return cssTok('--g-' + i); });

  var SWATCHES = [
    '#ff4d6d', G[0], G[1], G[2],
    G[3], G[4], G[5], G[6],
    G[7], '#6fd4a8', '#6bc0bd', '#73a9c4',
    '#7f94b0', '#8d96a6', '#757d8c', '#5c6370'
  ];

  var PRESETS = {
    sf: {
      name: 'S–F',
      rows: [
        ['S', '版本唯一神', G[0]], ['A', '强力常驻', G[2]],
        ['B', '表现稳健', G[3]], ['C', '对策备选', G[4]],
        ['D', '明显落后', G[6]], ['F', '仓管级别', G[7]]
      ]
    },
    t0: {
      name: 'T0–T3',
      rows: [
        ['T0', '独一档', G[0]], ['T0.5', '次顶级', G[1]],
        ['T1', '主流优选', G[2]], ['T2', '对策 / 备选', G[4]],
        ['T3', '泛用偏弱', G[7]]
      ]
    },
    hang: {
      name: '从夯到拉',
      rows: [
        ['夯', '夯爆了', G[0]], ['顶级', '稳坐神坛', G[2]],
        ['人上人', '相当能打', G[4]], ['NPC', '平平无奇', G[6]],
        ['拉完了', '真带不动', G[7]]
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
  var SIZE_PX = { sm: 64, md: 76, lg: 92 };
  var MODE_GRAD = { 3: ['#132c30', '#0e1c24'], 4: ['#27231c', '#171615'], 5: ['#2b2119', '#17161b'] };

  var pool = null;
  var byId = Object.create(null);
  var itemsByCat = Object.create(null);
  var pinyinLoading = false;
  var activeCats = { 'exotic-armor': true };
  var subFilter = Object.create(null);
  var queryText = '';
  var libLimit = LIB_PAGE;
  var lastFiltered = [];
  var libRendered = 0;
  var searchRaf = 0;
  var openSwatchRowId = '';
  var benchSticky = false;
  var toastEl = null;
  var toastTimer = 0;

  var placedMap = Object.create(null);
  var activeTileById = Object.create(null);
  var libTileById = Object.create(null);
  var rowMap = Object.create(null);
  var fileOverZone = null;
  var pendingDrag = null;
  var activeDrag = null;

  var state = defaultState('sf');
  var barEl, boardShellEl, titleBarEl, titleInputEl, swatchPopEl;
  var benchPanelEl, benchEl, benchHintEl, benchCntEl, benchPinBtn, benchClearBtn;
  var libFiltersEl, libGridEl, libCntEl, libMoreEl, addAllBtn, fileInputEl;
  var dragGhostEl, dragGhostImg, dragGhostNm, dropCaretEl;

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

  var tileTplLib = el('div', { cls: 'tile' }, [
    el('div', { cls: 'tile-ico' }, [el('img', { loading: 'lazy', decoding: 'async', draggable: false })]),
    el('div', { cls: 'tile-nm' })
  ]);
  var tileTplActive = el('div', { cls: 'tile' }, [
    el('div', { cls: 'tile-ico' }, [el('img', { loading: 'eager', decoding: 'async', draggable: false })]),
    el('div', { cls: 'tile-nm' }),
    el('button', { type: 'button', cls: 'tile-rm', text: '×' })
  ]);

  function iconUrl(item) {
    if (!item) return '';
    if (item.img) return item.img;
    var raw = item.i || '';
    return !raw ? '' : (raw.charAt(0) === '/' ? '..' + raw : '../assets/icons/' + raw + '.webp');
  }

  function getItem(id) {
    return byId[id] || state.custom[id] || null;
  }

  function rebuildPlacedMap() {
    placedMap = Object.create(null);
    for (var i = 0; i < state.tiers.length; i++) {
      var r = state.tiers[i];
      for (var j = 0; j < r.items.length; j++) placedMap[r.items[j]] = r.id;
    }
    for (var k = 0; k < state.bench.length; k++) placedMap[state.bench[k]] = 'bench';
  }

  function pruneUnusedCustom() {
    Object.keys(state.custom).forEach(function (k) {
      if (!placedMap[k]) delete state.custom[k];
    });
  }

  function syncLibPlaced(id) {
    var lt = libTileById[id];
    if (lt) lt.classList.toggle('is-placed', !!placedMap[id]);
  }

  function syncBenchChrome() {
    var n = state.bench.length;
    benchEl.classList.toggle('is-empty', n === 0);
    benchCntEl.textContent = n ? ('（' + n + ' 项）') : '';
    if (benchHintEl) benchHintEl.hidden = n > 0;
    if (benchClearBtn) benchClearBtn.disabled = n === 0;
  }

  function syncRowControls() {
    var len = state.tiers.length;
    for (var i = 0; i < len; i++) {
      var entry = rowMap[state.tiers[i].id];
      if (!entry) continue;
      entry.upBtn.disabled = i === 0;
      entry.downBtn.disabled = i === len - 1;
      entry.delBtn.disabled = len <= 1;
      entry.delBtn.title = len <= 1 ? '至少保留一行梯队' : '删除梯队（条目退回待选池）';
      entry.rowEl.classList.toggle('is-first-row', !state.showTitle && i === 0);
    }
  }

  function syncTileMeta(tile, item, where) {
    if (tile.getAttribute('data-where') === where && tile.getAttribute('data-name') === item.n) return;
    var isCustom = !!state.custom[item.id];
    var baseTitle = item.e ? (item.n + ' (' + item.e + ')') : item.n;
    var suffix = where === 'tier'
      ? (isCustom ? ' · 双击改名 · 右键退回待选池' : ' · 右键退回待选池')
      : (isCustom ? ' · 双击改名' : '');
    tile.title = baseTitle + suffix;
    tile.setAttribute('data-where', where);
    tile.setAttribute('data-name', item.n);
    var rm = tile.querySelector('.tile-rm');
    if (rm) rm.title = where === 'tier' ? '退回待选池' : '移出待选池';
  }

  function makeTile(item, where) {
    var tile = (where === 'lib' ? tileTplLib : tileTplActive).cloneNode(true);
    tile.setAttribute('data-id', item.id);
    tile.setAttribute('data-m', String(item.m || 0));
    var img = tile.firstChild.firstChild;
    img.src = iconUrl(item);
    img.alt = item.n;
    tile.children[1].textContent = item.n;
    if (where === 'lib') {
      tile.title = item.e ? (item.n + ' (' + item.e + ')') : item.n;
    } else {
      if (state.custom[item.id]) tile.appendChild(el('button', { type: 'button', cls: 'tile-ed', title: '修改名称', text: '✎' }));
      syncTileMeta(tile, item, where);
    }
    return tile;
  }

  function placeItem(id, targetType, targetRowId, beforeId) {
    var item = getItem(id);
    var destEntry = targetType === 'tier' ? rowMap[targetRowId] : null;
    if (!item || beforeId === id || (targetType === 'tier' && !destEntry)) return false;
    var dest = targetType === 'bench' ? state.bench : destEntry.row.items;
    var destEl = targetType === 'bench' ? benchEl : destEntry.dropEl;

    var prevLoc = placedMap[id] || '';
    var nextLoc = targetType === 'bench' ? 'bench' : targetRowId;
    if (prevLoc === nextLoc) {
      var curIdx = dest.indexOf(id);
      if (curIdx !== -1 && ((!beforeId && curIdx === dest.length - 1) || (beforeId && dest[curIdx + 1] === beforeId))) return false;
    }

    if (prevLoc) {
      var oldEntry = prevLoc === 'bench' ? null : rowMap[prevLoc];
      var src = prevLoc === 'bench' ? state.bench : (oldEntry && oldEntry.row.items);
      var oi = src ? src.indexOf(id) : -1;
      if (oi !== -1) src.splice(oi, 1);
      if (oldEntry && !oldEntry.row.items.length) oldEntry.dropEl.classList.add('is-empty');
    }

    var pos = beforeId ? dest.indexOf(beforeId) : -1;
    if (pos !== -1) dest.splice(pos, 0, id);
    else dest.push(id);
    placedMap[id] = nextLoc;

    var tile = activeTileById[id];
    if (!tile) { tile = makeTile(item, targetType); activeTileById[id] = tile; }
    else syncTileMeta(tile, item, targetType);

    var refNode = beforeId ? activeTileById[beforeId] : null;
    if (refNode && refNode.parentNode === destEl) destEl.insertBefore(tile, refNode);
    else destEl.appendChild(tile);

    destEl.classList.remove('is-empty');
    closeSwatch();
    if (nextLoc === 'bench' || prevLoc === 'bench') syncBenchChrome();
    if (!prevLoc) syncLibPlaced(id);
    return true;
  }

  function removeFromBench(ids) {
    if (!ids.length) return;
    if (ids.length === 1) {
      var bi = state.bench.indexOf(ids[0]);
      if (bi !== -1) state.bench.splice(bi, 1);
    } else {
      var drop = Object.create(null);
      for (var j = 0; j < ids.length; j++) drop[ids[j]] = true;
      state.bench = state.bench.filter(function (id) { return !drop[id]; });
    }
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      delete placedMap[id];
      var tile = activeTileById[id];
      if (tile) {
        if (tile.parentNode) tile.parentNode.removeChild(tile);
        delete activeTileById[id];
      }
      syncLibPlaced(id);
    }
    closeSwatch();
    pruneUnusedCustom();
    syncBenchChrome();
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
    var raw = typeof term === 'object' ? term.raw : term;
    var nl = item._nl !== undefined ? item._nl : item.n.toLowerCase();
    if (nl.indexOf(raw) !== -1) return true;
    if (item.e) {
      var el = item._el !== undefined ? item._el : item.e.toLowerCase();
      if (el.indexOf(raw) !== -1) return true;
      var tf = typeof term === 'object' ? term.folded : foldEn(raw);
      var ef = item._ef !== undefined ? item._ef : foldEn(item.e);
      if (tf && ef.indexOf(tf) !== -1) return true;
    }
    var alpha = typeof term === 'object' ? term.alpha : /[a-z]/.test(raw);
    if (alpha && window.starsidePy && typeof window.starsidePy.match === 'function') {
      return !!window.starsidePy.match(item.n, raw);
    }
    return false;
  }

  function matchQuery(item, q) {
    if (!q) return true;
    var parts = Array.isArray(q) ? q : q.toLowerCase().split(/\s+/).filter(Boolean);
    for (var i = 0; i < parts.length; i++) {
      if (!matchTerm(item, parts[i])) return false;
    }
    return true;
  }

  function filteredItems() {
    if (!pool) return [];
    var fKeys = [], fVals = [];
    Object.keys(subFilter).forEach(function (k) {
      var fv = subFilter[k];
      if (fv !== '' && fv !== undefined) { fKeys.push(k); fVals.push(Number(fv)); }
    });
    var terms = queryText ? queryText.toLowerCase().split(/\s+/).filter(Boolean).map(function (tk) {
      return { raw: tk, folded: foldEn(tk), alpha: /[a-z]/.test(tk) };
    }) : null;
    if (terms && !terms.length) terms = null;

    var out = [];
    for (var ci = 0; ci < pool.cats.length; ci++) {
      var cid = pool.cats[ci].id, bucket = activeCats[cid] ? itemsByCat[cid] : null;
      if (!bucket) continue;
      for (var i = 0; i < bucket.length; i++) {
        var it = bucket[i], ok = true;
        for (var j = 0; j < fKeys.length; j++) { if (it.f[fKeys[j]] !== fVals[j]) { ok = false; break; } }
        if (ok && (!terms || matchQuery(it, terms))) out.push(it);
      }
    }
    return out;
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
    closeSwatch();
    renderToolbar();
    renderBoard();
    renderBench();
    showToast('已切换预设：' + p.name);
  }

  async function resetAll() {
    if (confirming) return;
    if (hasWork()) {
      confirming = true;
      try {
        var d = await getDialog();
        var ok = await d.confirm({
          title: '完全重置',
          message: '将清空画布、待选池、自定义图片与梯队修改，不可撤销。',
          okText: '完全重置',
          cancelText: '取消',
          destructive: true
        });
        if (!ok) return;
      } finally {
        confirming = false;
      }
    }
    state = defaultState('sf');
    closeSwatch();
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

  function startRename(tile, item) {
    if (!state.custom[item.id] || tile.querySelector('.tile-rename-in')) return;
    var done = false;
    var inp = el('input', {
      type: 'text', cls: 'tile-rename-in', value: state.custom[item.id].n, 'aria-label': '修改图片名称',
      on: {
        click: function (ce) { ce.stopPropagation(); },
        pointerdown: function (pe) { pe.stopPropagation(); },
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
        var nextName = inp.value.trim();
        state.custom[item.id].n = nextName;
        var nmEl = tile.querySelector('.tile-nm');
        if (nmEl) nmEl.textContent = nextName;
        var imgEl = tile.querySelector('img');
        if (imgEl) imgEl.alt = nextName;
        syncTileMeta(tile, state.custom[item.id], tile.getAttribute('data-where') || 'bench');
      }
      if (inp.parentNode) inp.parentNode.removeChild(inp);
    }
    tile.appendChild(inp);
    inp.focus();
    inp.select();
  }

  function closeSwatch() {
    if (!openSwatchRowId) return;
    var prev = rowMap[openSwatchRowId];
    if (prev) prev.headEl.classList.remove('has-pop');
    openSwatchRowId = '';
    if (swatchPopEl) swatchPopEl.hidden = true;
  }

  function openSwatchFor(rowId) {
    if (openSwatchRowId === rowId) { closeSwatch(); return; }
    var entry = rowMap[rowId];
    if (!entry || !swatchPopEl) return;
    closeSwatch();
    openSwatchRowId = rowId;
    entry.headEl.classList.add('has-pop');
    var cur = entry.row.color.toLowerCase(), btns = swatchPopEl.children;
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', (btns[i].getAttribute('data-hex') || '').toLowerCase() === cur ? 'true' : 'false');
    }
    swatchPopEl.style.left = (entry.headEl.offsetLeft + entry.headEl.offsetWidth + 6) + 'px';
    swatchPopEl.style.top = (entry.rowEl.offsetTop + 6) + 'px';
    swatchPopEl.hidden = false;
  }

  function bindFileDrops() {
    function clearOver() {
      if (fileOverZone) { fileOverZone.classList.remove('is-file-over'); fileOverZone = null; }
    }
    appEl.addEventListener('dragover', function (ev) {
      var types = ev.dataTransfer && ev.dataTransfer.types;
      if (activeDrag || !types || Array.prototype.indexOf.call(types, 'Files') === -1) return;
      var target = ev.target instanceof Element ? ev.target.closest('.tier-drop, .bench-drop') : null;
      if (!target) { clearOver(); return; }
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      if (fileOverZone !== target) { clearOver(); fileOverZone = target; target.classList.add('is-file-over'); }
    });
    appEl.addEventListener('dragleave', function (ev) {
      if (fileOverZone && (!ev.relatedTarget || !fileOverZone.contains(ev.relatedTarget))) clearOver();
    });
    appEl.addEventListener('drop', function (ev) {
      if (activeDrag || !ev.dataTransfer || !ev.dataTransfer.files || !ev.dataTransfer.files.length) return;
      var target = ev.target instanceof Element ? ev.target.closest('.tier-drop, .bench-drop') : null;
      if (!target) return;
      ev.preventDefault();
      clearOver();
      var rowEl = target === benchEl ? null : target.closest('.tier-row');
      importCustomFiles(ev.dataTransfer.files, target === benchEl ? 'bench' : 'tier', rowEl ? rowEl.getAttribute('data-row-id') || '' : '');
    });
  }

  function inRect(r, x, y, pad) {
    return x >= r.left - pad && x <= r.right + pad && y >= r.top && y <= r.bottom;
  }

  function buildZoneLines(dropEl, clipTop, clipBottom) {
    var lines = [], tailBeforeId = null, kids = dropEl.children;
    for (var i = 0; i < kids.length; i++) {
      var node = kids[i];
      if (!node.classList.contains('tile')) continue;
      var r = node.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom <= clipTop) continue;
      if (r.top >= clipBottom) { tailBeforeId = node.getAttribute('data-id') || null; break; }
      var info = {
        id: node.getAttribute('data-id') || '', left: r.left, right: r.right,
        top: r.top, cx: r.left + r.width / 2, cy: r.top + r.height / 2, h: r.height
      };
      var last = lines[lines.length - 1];
      if (last && Math.abs(info.cy - last.cy) <= info.h * 0.5) {
        last.tiles.push(info);
        if (r.top < last.top) last.top = r.top;
        if (r.bottom > last.bottom) last.bottom = r.bottom;
      } else {
        lines.push({ top: r.top, bottom: r.bottom, cy: info.cy, tiles: [info] });
      }
    }
    return { lines: lines, tailBeforeId: tailBeforeId };
  }

  function refreshDragGeo() {
    if (!activeDrag) return;
    var zones = [], boardTileSz = SIZE_PX[state.style.size] || 76;
    var benchZone = {
      type: 'bench', rowId: '', hitRect: benchPanelEl.getBoundingClientRect(),
      dropEl: benchEl, dropRect: benchEl.getBoundingClientRect(),
      padLeft: 12, padTop: 10, tileSz: 68, lines: null, tailBeforeId: null
    };
    for (var i = 0; i < state.tiers.length; i++) {
      var r = state.tiers[i], entry = rowMap[r.id];
      if (!entry) continue;
      zones.push({
        type: 'tier', rowId: r.id, hitRect: entry.rowEl.getBoundingClientRect(),
        dropEl: entry.dropEl, dropRect: entry.dropEl.getBoundingClientRect(),
        padLeft: 10, padTop: 6, tileSz: boardTileSz, lines: null, tailBeforeId: null
      });
    }
    zones[benchSticky ? 'unshift' : 'push'](benchZone);
    activeDrag.geo = { zones: zones, benchZone: benchZone };
    activeDrag.geoDirty = false;
  }

  function resolveDropTarget(cx, cy) {
    var geo = activeDrag && activeDrag.geo;
    if (!geo) return null;
    var hit = null;
    for (var i = 0; i < geo.zones.length; i++) {
      if (inRect(geo.zones[i].hitRect, cx, cy, 8)) { hit = geo.zones[i]; break; }
    }
    if (!hit || (hit.type === 'bench' && cy < hit.dropRect.top)) return null;

    if (!hit.lines) {
      var vh = window.innerHeight || 900, sticky = hit.type === 'bench' && benchSticky;
      var built = buildZoneLines(hit.dropEl, sticky ? hit.dropRect.top : -40, sticky ? hit.dropRect.bottom : vh + 40);
      hit.lines = built.lines;
      hit.tailBeforeId = built.tailBeforeId;
    }

    var beforeId = hit.tailBeforeId || null, lines = hit.lines;
    var caretX = hit.dropRect.left + hit.padLeft, caretY = hit.dropRect.top + hit.padTop, caretH = hit.tileSz;
    if (lines.length) {
      var bestIdx = 0, bestDist = Infinity;
      for (var li = 0; li < lines.length; li++) {
        var ln = lines[li];
        var dist = cy < ln.top ? ln.top - cy : (cy > ln.bottom ? cy - ln.bottom : 0);
        if (dist < bestDist) { bestDist = dist; bestIdx = li; if (!dist) break; }
      }
      var tiles = lines[bestIdx].tiles, ti = 0;
      for (; ti < tiles.length; ti++) {
        if (cx < tiles[ti].cx) {
          var t = tiles[ti];
          beforeId = t.id;
          caretX = ti > 0 ? (tiles[ti - 1].right + t.left) * 0.5 - 1.5 : t.left - 3;
          caretY = t.top;
          caretH = t.h;
          break;
        }
      }
      if (ti === tiles.length) {
        var lastT = tiles[tiles.length - 1], nextLine = lines[bestIdx + 1];
        beforeId = nextLine ? nextLine.tiles[0].id : hit.tailBeforeId;
        caretX = lastT.right + 1.5;
        caretY = lastT.top;
        caretH = lastT.h;
      }
    }

    var isNoop = !!(activeDrag.originLoc && activeDrag.originLoc === (hit.type === 'bench' ? 'bench' : hit.rowId)
      && (beforeId === activeDrag.id || beforeId === activeDrag.originNextId));
    var cTop = Math.max(caretY, hit.dropRect.top), cBot = Math.min(caretY + caretH, hit.dropRect.bottom);
    var showCaret = !isNoop && cBot - cTop > 4;
    return {
      type: hit.type, rowId: hit.rowId, dropEl: hit.dropEl, beforeId: beforeId,
      caretX: caretX, caretY: showCaret ? cTop : caretY, caretH: showCaret ? cBot - cTop : caretH, showCaret: showCaret
    };
  }

  function dragFrame(now) {
    if (!activeDrag) return;
    var d = activeDrag;
    var dt = d.lastTs ? Math.min(48, now - d.lastTs) : 16;
    d.lastTs = now;

    var gTf = 'translate3d(' + Math.round(d.curX - d.grabX) + 'px,' + Math.round(d.curY - d.grabY) + 'px,0)';
    if (gTf !== d.ghostTf) { dragGhostEl.style.transform = gTf; d.ghostTf = gTf; }

    var vh = window.innerHeight || 800, edge = 56, scrolled = false;
    var bz = d.geo && d.geo.benchZone;
    if (benchSticky && bz && inRect(bz.hitRect, d.curX, d.curY, 0)) {
      if (inRect(bz.dropRect, d.curX, d.curY, 0)) {
        if (d.curY < bz.dropRect.top + 28 && benchEl.scrollTop > 0) {
          benchEl.scrollTop -= Math.ceil(10 * (dt / 16)); scrolled = true;
        } else if (d.curY > bz.dropRect.bottom - 28 && benchEl.scrollTop + benchEl.clientHeight < benchEl.scrollHeight) {
          benchEl.scrollTop += Math.ceil(10 * (dt / 16)); scrolled = true;
        }
      }
    } else if (d.curY < edge && window.scrollY > 0) {
      window.scrollBy(0, -Math.ceil((8 + (edge - d.curY) / edge * 20) * (dt / 16)));
      scrolled = true;
    } else if (d.curY > vh - edge) {
      var beforeY = window.scrollY;
      window.scrollBy(0, Math.ceil((8 + (d.curY - (vh - edge)) / edge * 20) * (dt / 16)));
      if (window.scrollY !== beforeY) scrolled = true;
    }

    if (scrolled || d.geoDirty) refreshDragGeo();
    var target = resolveDropTarget(d.curX, d.curY);
    d.target = target;

    var nextOver = target ? target.dropEl : null;
    if (nextOver !== d.overEl) {
      if (d.overEl) d.overEl.classList.remove('is-over');
      if (nextOver) nextOver.classList.add('is-over');
      d.overEl = nextOver;
    }

    if (target && target.showCaret) {
      var cTf = 'translate3d(' + Math.round(target.caretX) + 'px,' + Math.round(target.caretY) + 'px,0)';
      var ch = Math.round(target.caretH);
      if (dropCaretEl.hidden) dropCaretEl.hidden = false;
      if (cTf !== d.caretTf) { dropCaretEl.style.transform = cTf; d.caretTf = cTf; }
      if (ch !== d.caretH) { dropCaretEl.style.height = ch + 'px'; d.caretH = ch; }
    } else if (!dropCaretEl.hidden) {
      dropCaretEl.hidden = true;
    }
    d.raf = window.requestAnimationFrame(dragFrame);
  }

  function onDragScrollOrResize() { if (activeDrag) activeDrag.geoDirty = true; }
  function onDragKeyDown(ev) { if (ev.key === 'Escape' && activeDrag) { ev.preventDefault(); finishDrag(false); } }
  function onDragAbort(ev) {
    var cur = activeDrag || pendingDrag;
    if (!cur) return;
    if (ev && ev.type === 'lostpointercapture' && (!activeDrag || ev.pointerId !== activeDrag.pointerId)) return;
    if (ev && ev.type === 'pointercancel' && ev.pointerId !== cur.pointerId) return;
    finishDrag(false);
  }

  function clearPostDragClick() {
    window.removeEventListener('click', suppressPostDragClick, true);
    window.removeEventListener('pointerdown', clearPostDragClick, true);
  }
  function suppressPostDragClick(ev) { clearPostDragClick(); ev.stopPropagation(); ev.preventDefault(); }
  function armPostDragClickSuppressor() {
    clearPostDragClick();
    window.addEventListener('click', suppressPostDragClick, { capture: true, once: true });
    window.addEventListener('pointerdown', clearPostDragClick, { capture: true, once: true });
  }

  function onWindowPointerMove(ev) {
    var cur = activeDrag || pendingDrag;
    if (!cur || ev.pointerId !== cur.pointerId) return;
    if (ev.pointerType === 'mouse' && (ev.buttons & 1) === 0) { finishDrag(false); return; }
    if (activeDrag) {
      activeDrag.curX = ev.clientX;
      activeDrag.curY = ev.clientY;
    } else {
      var dx = ev.clientX - pendingDrag.startX, dy = ev.clientY - pendingDrag.startY;
      if (dx * dx + dy * dy >= 16) startActiveDrag(pendingDrag, ev);
    }
  }

  function onWindowPointerUp(ev) {
    var cur = activeDrag || pendingDrag;
    if (!cur || ev.pointerId !== cur.pointerId) return;
    if (activeDrag) {
      activeDrag.curX = ev.clientX;
      activeDrag.curY = ev.clientY;
      if (activeDrag.geoDirty) refreshDragGeo();
      activeDrag.target = resolveDropTarget(ev.clientX, ev.clientY);
      finishDrag(true);
    } else {
      finishDrag(false);
    }
  }

  var PTR_EVS = [
    [window, 'pointermove', onWindowPointerMove, undefined],
    [window, 'pointerup', onWindowPointerUp, undefined],
    [window, 'pointercancel', onDragAbort, undefined],
    [window, 'blur', onDragAbort, undefined]
  ];
  var DRAG_EVS = [
    [window, 'scroll', onDragScrollOrResize, { capture: true, passive: true }],
    [window, 'resize', onDragScrollOrResize, { passive: true }],
    [window, 'keydown', onDragKeyDown, undefined],
    [appEl, 'lostpointercapture', onDragAbort, undefined]
  ];
  function bindEvs(list, on) {
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (on) e[0].addEventListener(e[1], e[2], e[3]);
      else e[0].removeEventListener(e[1], e[2], e[3] && e[3].capture ? { capture: true } : undefined);
    }
  }

  function startActiveDrag(p, ev) {
    var rect = p.tileEl.getBoundingClientRect();
    var boardSz = SIZE_PX[state.style.size] || 76;
    var ghostH = boardSz + (state.style.label === 'below' ? 22 : 0);
    var grabX = Math.max(8, Math.min(boardSz - 8, (rect.width ? (p.startX - rect.left) / rect.width : 0.5) * boardSz));
    var grabY = Math.max(8, Math.min(ghostH - 8, (rect.height ? (p.startY - rect.top) / rect.height : 0.5) * ghostH));

    var originLoc = placedMap[p.id] || '', originNextId = null;
    if (originLoc) {
      var arr = originLoc === 'bench' ? state.bench : (rowMap[originLoc] && rowMap[originLoc].row.items);
      var idx = arr ? arr.indexOf(p.id) : -1;
      if (idx !== -1) originNextId = arr[idx + 1] || null;
    }

    dragGhostEl.style.setProperty('--tile-sz', boardSz + 'px');
    dragGhostEl.setAttribute('data-m', String(p.item.m || 0));
    dragGhostEl.setAttribute('data-label', state.style.label);
    dragGhostImg.src = iconUrl(p.item);
    dragGhostImg.alt = p.item.n;
    dragGhostNm.textContent = p.item.n;
    dragGhostEl.hidden = false;

    var sel = window.getSelection && window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
    appEl.classList.add('is-dragging-any');
    p.tileEl.classList.add('is-dragging');
    closeSwatch();
    try { appEl.setPointerCapture(p.pointerId); } catch { /* synthetic pointer events */ }

    activeDrag = {
      pointerId: p.pointerId, id: p.id, tileEl: p.tileEl,
      originLoc: originLoc, originNextId: originNextId,
      grabX: grabX, grabY: grabY, curX: ev.clientX, curY: ev.clientY,
      ghostTf: '', caretTf: '', caretH: 0,
      lastTs: 0, overEl: null, target: null, geo: null, geoDirty: true, raf: 0
    };
    pendingDrag = null;
    bindEvs(DRAG_EVS, true);
    refreshDragGeo();
    dragFrame(performance.now());
  }

  function finishDrag(commit) {
    bindEvs(PTR_EVS, false);
    if (pendingDrag) { pendingDrag = null; return; }
    if (!activeDrag) return;
    var d = activeDrag;
    activeDrag = null;

    if (d.raf) window.cancelAnimationFrame(d.raf);
    bindEvs(DRAG_EVS, false);
    try { if (appEl.hasPointerCapture && appEl.hasPointerCapture(d.pointerId)) appEl.releasePointerCapture(d.pointerId); } catch { /* already released */ }

    appEl.classList.remove('is-dragging-any');
    d.tileEl.classList.remove('is-dragging');
    if (d.overEl) d.overEl.classList.remove('is-over');
    dragGhostEl.hidden = true;
    dropCaretEl.hidden = true;
    if (commit && d.target) placeItem(d.id, d.target.type, d.target.rowId, d.target.beforeId);
    armPostDragClickSuppressor();
  }

  function onContainerPointerDown(ev) {
    if (ev.button !== 0 || activeDrag) return;
    if (pendingDrag) finishDrag(false);
    if (!(ev.target instanceof Element) || ev.target.closest('button, input, textarea, select')) return;
    var tileEl = ev.target.closest('.tile');
    var id = tileEl && tileEl.getAttribute('data-id');
    var item = id && getItem(id);
    if (!item) return;
    if (libGridEl && libGridEl.contains(tileEl) && placedMap[id]) return;
    pendingDrag = { pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY, tileEl: tileEl, id: id, item: item };
    bindEvs(PTR_EVS, true);
  }

  function makeSeg(options, currentVal, onChange) {
    var wrap = el('div', { cls: 'seg is-flush' });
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
      '<section class="tier-bar panel is-flush" aria-label="梯队工具栏"></section>' +
      '<section id="tier-dock" class="tier-dock">' +
        '<section id="tier-board" class="tier-board-shell panel" aria-label="T 级表画布"></section>' +
        '<div class="dock-panel panel is-flush bench-panel">' +
          '<div class="dock-head">' +
            '<h2 class="dock-title">待选池<span class="dock-cnt" data-r="bcnt"></span></h2>' +
            '<div class="tier-group">' +
              '<button type="button" class="toggle" data-r="pin" aria-pressed="false">底栏固定</button>' +
              '<button type="button" class="op" data-r="up">上传图片</button>' +
              '<span class="op-sep" aria-hidden="true"></span>' +
              '<button type="button" class="op is-quiet" data-r="clrb">清空</button>' +
            '</div>' +
          '</div>' +
          '<div class="bench-drop" data-r="bench"><span class="tier-drop-hint" data-r="bhint">点击下方图标加入，或拖入本地图片</span></div>' +
        '</div>' +
        '<div class="dock-panel panel is-flush">' +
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
    benchHintEl = q('[data-r="bhint"]');
    benchCntEl = q('[data-r="bcnt"]');
    benchPinBtn = q('[data-r="pin"]');
    benchClearBtn = q('[data-r="clrb"]');
    libFiltersEl = q('[data-r="filters"]');
    libGridEl = q('[data-r="grid"]');
    libCntEl = q('[data-r="lcnt"]');
    libMoreEl = q('[data-r="more"]');
    addAllBtn = q('[data-r="addall"]');
    fileInputEl = q('[data-r="file"]');

    dragGhostEl = tileTplLib.cloneNode(true);
    dragGhostEl.className = 'tile tier-drag-ghost';
    dragGhostEl.hidden = true;
    dragGhostImg = dragGhostEl.firstChild.firstChild;
    dragGhostImg.loading = 'eager';
    dragGhostNm = dragGhostEl.children[1];
    appEl.appendChild(dragGhostEl);

    dropCaretEl = el('div', { cls: 'tier-drop-caret', hidden: true });
    appEl.appendChild(dropCaretEl);

    swatchPopEl = el('div', {
      cls: 'tier-color-pop', hidden: true,
      on: {
        click: function (ev) {
          ev.stopPropagation();
          var btn = ev.target instanceof Element ? ev.target.closest('.tier-swatch') : null;
          if (!btn || !openSwatchRowId) return;
          var hex = btn.getAttribute('data-hex') || '';
          var entry = rowMap[openSwatchRowId];
          if (entry && hex) {
            entry.row.color = hex;
            entry.rowEl.style.setProperty('--tc', hex);
            entry.colBtn.style.color = hex;
          }
          closeSwatch();
        }
      }
    }, SWATCHES.map(function (hex) {
      var sw = el('button', { type: 'button', cls: 'sw-dot tier-swatch', title: hex, 'data-hex': hex, 'aria-pressed': 'false' });
      sw.style.setProperty('--sw', hex);
      return sw;
    }));

    titleInputEl = el('input', {
      type: 'text', cls: 'board-title-input', value: state.title, placeholder: '输入榜单标题…', 'aria-label': '榜单标题',
      on: { input: function (ev) { state.title = ev.currentTarget.value; } }
    });
    titleBarEl = el('div', { cls: 'board-title-bar', hidden: !state.showTitle }, [
      titleInputEl,
      el('span', { cls: 'board-title-mark', text: 'STARSIDE.WORK' })
    ]);

    bindFileDrops();

    appEl.addEventListener('pointerdown', onContainerPointerDown);
    appEl.addEventListener('click', function (ev) {
      if (!(ev.target instanceof Element)) return;
      var tile = ev.target.closest('.tile');
      var id = tile && tile.getAttribute('data-id');
      if (!id) return;
      if (ev.target.closest('.tile-rm')) {
        ev.stopPropagation();
        if (tile.getAttribute('data-where') === 'tier') placeItem(id, 'bench', '', null);
        else removeFromBench([id]);
        return;
      }
      if (ev.target.closest('.tile-ed')) {
        ev.stopPropagation();
        if (state.custom[id]) startRename(tile, state.custom[id]);
        return;
      }
      if (libGridEl.contains(tile)) {
        var item = getItem(id);
        if (!item) return;
        if (placedMap[id]) { showToast('「' + item.n + '」已在画布或待选池中'); return; }
        placeItem(id, 'bench', '', null);
      }
    });
    appEl.addEventListener('dblclick', function (ev) {
      var tile = ev.target instanceof Element ? ev.target.closest('.tile') : null;
      var id = tile && tile.getAttribute('data-id');
      if (id && state.custom[id]) startRename(tile, state.custom[id]);
    });
    boardShellEl.addEventListener('contextmenu', function (ev) {
      if (activeDrag) { ev.preventDefault(); return; }
      var tile = ev.target instanceof Element ? ev.target.closest('.tile') : null;
      if (!tile) return;
      ev.preventDefault();
      var id = tile.getAttribute('data-id');
      if (id) placeItem(id, 'bench', '', null);
    });

    benchPinBtn.addEventListener('click', function () {
      benchSticky = !benchSticky;
      benchPanelEl.classList.toggle('is-sticky', benchSticky);
      benchPinBtn.setAttribute('aria-pressed', benchSticky ? 'true' : 'false');
    });
    q('[data-r="up"]').addEventListener('click', function () { fileInputEl.click(); });
    benchClearBtn.addEventListener('click', clearBench);
    addAllBtn.addEventListener('click', addFilteredToBench);
    q('[data-r="morebtn"]').addEventListener('click', function () {
      libLimit += LIB_PAGE;
      appendLibrarySlice();
    });
    fileInputEl.addEventListener('change', function () {
      if (fileInputEl.files && fileInputEl.files.length) importCustomFiles(fileInputEl.files, 'bench', '');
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
            var newRow = { id: makeId('r_'), code: '新梯队', sub: '', color: SWATCHES[state.tiers.length % SWATCHES.length], items: [] };
            state.tiers.push(newRow);
            boardShellEl.appendChild(buildRowElement(newRow));
            syncRowControls();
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
              var items = row.items.slice();
              items.forEach(function (id) {
                if (placeItem(id, 'bench', '', null)) moved++;
              });
            });
            if (!moved) return;
            showToast('已将 ' + moved + ' 项退回待选池');
          }
        }
      }),
      el('button', { type: 'button', cls: 'op is-quiet', text: '重置', on: { click: resetAll } }),
      el('span', { cls: 'op-sep', 'aria-hidden': 'true' }),
      el('button', { type: 'button', cls: 'op is-primary', text: '导出图片', on: { click: openExportStudio } })
    ]);

    var r2L = el('div', { cls: 'tier-group' });
    STYLE_SEGS.forEach(function (cfg) {
      r2L.appendChild(el('span', { cls: 'tier-group-label', text: cfg[0] }));
      r2L.appendChild(makeSeg(cfg[2], state.style[cfg[1]], function (v) {
        state.style[cfg[1]] = v;
        syncBoardAttrs();
      }));
    });
    function makeToggle(text, pressed, onToggle) {
      var btn = el('button', {
        type: 'button', cls: 'toggle', text: text, 'aria-pressed': pressed ? 'true' : 'false',
        on: {
          click: function () {
            btn.setAttribute('aria-pressed', onToggle() ? 'true' : 'false');
          }
        }
      });
      return btn;
    }
    var rowTintBtn = makeToggle('行染', state.style.rowTint, function () {
      state.style.rowTint = !state.style.rowTint;
      syncBoardAttrs();
      return state.style.rowTint;
    });
    var subBtn = makeToggle('副标题', state.style.showSub, function () {
      state.style.showSub = !state.style.showSub;
      syncBoardAttrs();
      return state.style.showSub;
    });
    var titleBtn = makeToggle('标题栏', state.showTitle, function () {
      state.showTitle = !state.showTitle;
      titleBarEl.hidden = !state.showTitle;
      syncRowControls();
      closeSwatch();
      return state.showTitle;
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

  function moveRowById(rowId, delta) {
    var entry = rowMap[rowId];
    var idx = entry ? state.tiers.indexOf(entry.row) : -1;
    var to = idx + delta;
    if (idx === -1 || to < 0 || to >= state.tiers.length) return;
    var tmp = state.tiers[to];
    state.tiers[to] = state.tiers[idx];
    state.tiers[idx] = tmp;
    closeSwatch();
    boardShellEl.insertBefore(
      rowMap[state.tiers[Math.min(idx, to)].id].rowEl,
      rowMap[state.tiers[Math.max(idx, to)].id].rowEl
    );
    syncRowControls();
  }

  function deleteRowById(rowId) {
    if (state.tiers.length <= 1) { showToast('至少保留一行梯队'); return; }
    var entry = rowMap[rowId];
    var idx = entry ? state.tiers.indexOf(entry.row) : -1;
    if (idx === -1) return;
    closeSwatch();
    entry.row.items.slice().forEach(function (id) { placeItem(id, 'bench', '', null); });
    state.tiers.splice(idx, 1);
    if (entry.rowEl.parentNode) entry.rowEl.parentNode.removeChild(entry.rowEl);
    delete rowMap[rowId];
    syncRowControls();
  }

  function fillTileFrag(ids, where, frag) {
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i], item = getItem(id);
      if (!item) continue;
      var tile = activeTileById[id] || makeTile(item, where);
      syncTileMeta(tile, item, where);
      activeTileById[id] = tile;
      frag.appendChild(tile);
    }
    return frag;
  }

  function buildRowElement(row) {
    var colBtn = el('button', {
      type: 'button', title: '更换梯队颜色', text: '●',
      on: { click: function (ev) { ev.stopPropagation(); openSwatchFor(row.id); } }
    });
    colBtn.style.color = row.color;
    var upBtn = el('button', { type: 'button', title: '上移梯队', text: '↑', on: { click: function () { moveRowById(row.id, -1); } } });
    var downBtn = el('button', { type: 'button', title: '下移梯队', text: '↓', on: { click: function () { moveRowById(row.id, 1); } } });
    var delBtn = el('button', { type: 'button', title: '删除梯队（条目退回待选池）', text: '×', on: { click: function () { deleteRowById(row.id); } } });
    var ops = el('div', { cls: 'tier-head-ops' }, [upBtn, downBtn, colBtn, delBtn]);
    var head = el('div', { cls: 'tier-head' }, [
      el('input', { type: 'text', cls: 'tier-code-in', value: row.code, 'aria-label': '梯队名称', on: { input: function (ev) { row.code = ev.currentTarget.value; } } }),
      el('input', { type: 'text', cls: 'tier-sub-in', value: row.sub, placeholder: '副标题', 'aria-label': '梯队副标题', on: { input: function (ev) { row.sub = ev.currentTarget.value; } } }),
      ops
    ]);
    var drop = el('div', { cls: 'tier-drop' + (!row.items.length ? ' is-empty' : '') });
    drop.appendChild(fillTileFrag(row.items, 'tier', document.createDocumentFragment()));
    var rowEl = el('div', { cls: 'tier-row', 'data-row-id': row.id }, [head, drop]);
    rowEl.style.setProperty('--tc', row.color);
    rowMap[row.id] = { row: row, rowEl: rowEl, headEl: head, dropEl: drop, colBtn: colBtn, upBtn: upBtn, downBtn: downBtn, delBtn: delBtn };
    return rowEl;
  }

  function renderBoard() {
    syncBoardAttrs();
    closeSwatch();
    rebuildPlacedMap();
    rowMap = Object.create(null);
    titleInputEl.value = state.title;
    titleBarEl.hidden = !state.showTitle;

    var frag = document.createDocumentFragment();
    frag.appendChild(titleBarEl);
    frag.appendChild(swatchPopEl);
    for (var i = 0; i < state.tiers.length; i++) frag.appendChild(buildRowElement(state.tiers[i]));
    boardShellEl.textContent = '';
    boardShellEl.appendChild(frag);
    syncRowControls();
  }

  function renderBench() {
    rebuildPlacedMap();
    var frag = document.createDocumentFragment();
    frag.appendChild(benchHintEl);
    fillTileFrag(state.bench, 'bench', frag);
    benchEl.textContent = '';
    benchEl.appendChild(frag);
    Object.keys(activeTileById).forEach(function (k) { if (!placedMap[k]) delete activeTileById[k]; });
    syncBenchChrome();
  }

  function renderFilters() {
    if (!pool) return;
    libFiltersEl.textContent = '';

    var allOn = pool.cats.every(function (c) { return !!activeCats[c.id]; });
    var catRow = el('div', { cls: 'cat-pills facet-bar' }, [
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
              var artBucket = itemsByCat['artifact-mod'] || [];
              var firstArt = artBucket.find(function (it) { return it.f.grp !== undefined; });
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

    var ime = false;
    var applySearch = function (val, immediate) {
      ensurePinyin();
      queryText = val.trim();
      libLimit = LIB_PAGE;
      if (searchRaf) { window.cancelAnimationFrame(searchRaf); searchRaf = 0; }
      if (immediate) renderLibrary();
      else searchRaf = window.requestAnimationFrame(function () { searchRaf = 0; renderLibrary(); });
    };
    var subRow = el('div', { cls: 'sub-filters' }, [
      el('input', {
        type: 'search', cls: 'tool-search in is-sm', value: queryText, autocomplete: 'off',
        placeholder: '搜索中文、拼音或英文名…', 'aria-label': '搜索素材',
        on: {
          focus: ensurePinyin,
          compositionstart: function () {
            ime = true;
            if (searchRaf) { window.cancelAnimationFrame(searchRaf); searchRaf = 0; }
          },
          compositionend: function (ev) {
            ime = false;
            applySearch(ev.currentTarget.value, true);
          },
          blur: function () { ime = false; },
          input: function (ev) {
            ensurePinyin();
            if (ime || ev.isComposing) return;
            applySearch(ev.currentTarget.value, false);
          }
        }
      })
    ]);

    var filterKeys = [];
    pool.cats.forEach(function (c) {
      if (activeCats[c.id]) c.filters.forEach(function (fk) { if (filterKeys.indexOf(fk) === -1) filterKeys.push(fk); });
    });
    var present = Object.create(null);
    filterKeys.forEach(function (fk) { present[fk] = Object.create(null); });
    pool.cats.forEach(function (c) {
      if (!activeCats[c.id]) return;
      var bucket = itemsByCat[c.id] || [];
      for (var bi = 0; bi < bucket.length; bi++) {
        var it = bucket[bi];
        for (var fi = 0; fi < filterKeys.length; fi++) {
          var fk = filterKeys[fi];
          if (it.f[fk] !== undefined) present[fk][it.f[fk]] = true;
        }
      }
    });

    var onlyArt = pool.cats.filter(function (x) { return activeCats[x.id]; }).length === 1 && !!activeCats['artifact-mod'];
    filterKeys.forEach(function (fk) {
      var idxs = Object.keys(present[fk]).map(Number).sort(function (a, b) { return a - b; });
      if (idxs.length <= 1) return;
      var labelName = (fk === 'grp' && onlyArt) ? '赛季神器' : (FILTER_LABELS[fk] || fk);
      var sel = el('select', {
        cls: 'sel is-sm', 'aria-label': labelName,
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

  function appendLibrarySlice() {
    var target = Math.min(lastFiltered.length, libLimit);
    if (target > libRendered) {
      var frag = document.createDocumentFragment();
      for (var i = libRendered; i < target; i++) {
        var it = lastFiltered[i];
        var tile = makeTile(it, 'lib');
        if (placedMap[it.id]) tile.classList.add('is-placed');
        libTileById[it.id] = tile;
        frag.appendChild(tile);
      }
      libGridEl.appendChild(frag);
      libRendered = target;
    }
    libMoreEl.hidden = libRendered >= lastFiltered.length;
    if (!libMoreEl.hidden) {
      libMoreEl.firstChild.textContent = '加载更多（剩余 ' + (lastFiltered.length - libRendered) + ' 项）';
    }
  }

  async function clearBench() {
    var n = state.bench.length;
    if (confirming || !n) return;
    confirming = true;
    try {
      var d = await getDialog();
      var ok = await d.confirm({
        title: '清空待选池',
        message: '将移除待选池中全部 ' + n + ' 项素材（画布中已排好的梯队不受影响），不可撤销。',
        okText: '清空待选池',
        cancelText: '取消',
        destructive: true
      });
      if (!ok || !state.bench.length) return;
    } finally {
      confirming = false;
    }
    removeFromBench(state.bench.slice());
  }

  function clearLibraryFilters() {
    if (searchRaf) { window.cancelAnimationFrame(searchRaf); searchRaf = 0; }
    queryText = '';
    subFilter = Object.create(null);
    if (!filteredItems().length && pool && pool.cats.length) {
      activeCats = Object.create(null);
      activeCats[pool.cats[0].id] = true;
    }
    libLimit = LIB_PAGE;
    renderFilters();
    renderLibrary();
  }

  function renderLibrary() {
    if (!pool) return;
    lastFiltered = filteredItems();
    libCntEl.textContent = '（命中 ' + lastFiltered.length + ' 项）';
    if (addAllBtn) addAllBtn.disabled = lastFiltered.length === 0;
    libGridEl.textContent = '';
    libTileById = Object.create(null);
    libRendered = 0;
    if (!lastFiltered.length) {
      libMoreEl.hidden = true;
      libGridEl.classList.add('is-empty');
      libGridEl.appendChild(el('div', { cls: 'tool-empty tier-lib-empty' }, [
        el('p', { text: '未找到匹配的素材，可放宽筛选或清空搜索词。' }),
        el('button', { type: 'button', cls: 'op', text: '清空筛选', on: { click: clearLibraryFilters } })
      ]));
      return;
    }
    libGridEl.classList.remove('is-empty');
    appendLibrarySlice();
  }

  async function addFilteredToBench() {
    if (confirming) return;
    var list = filteredItems();
    if (!list.length) { showToast('当前筛选没有可加入的条目'); return; }
    if (list.length > 200) {
      confirming = true;
      try {
        var ok = await (await getDialog()).confirm({
          title: '批量放入待选池',
          message: '当前命中 ' + list.length + ' 项，数量较多。确定全部放入吗？',
          okText: '全部放入', cancelText: '取消'
        });
        if (!ok) return;
      } finally {
        confirming = false;
      }
    }
    var frag = document.createDocumentFragment(), added = 0;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (placedMap[it.id]) continue;
      state.bench.push(it.id);
      placedMap[it.id] = 'bench';
      var tile = makeTile(it, 'bench');
      activeTileById[it.id] = tile;
      frag.appendChild(tile);
      syncLibPlaced(it.id);
      added++;
    }
    if (added) { benchEl.appendChild(frag); syncBenchChrome(); }
    showToast(added ? ('已放入待选池 ' + added + ' 项') : '筛选结果均已在画布或待选池中');
  }

  function importCustomFiles(files, targetType, targetRowId) {
    var tasks = [];
    for (var i = 0; i < files.length; i++) {
      if (files[i] && (!files[i].type || files[i].type.indexOf('image/') === 0)) tasks.push(readCustomImage(files[i]));
    }
    if (!tasks.length) { showToast('仅支持图片文件'); return; }
    Promise.all(tasks).then(function (items) {
      var added = 0;
      var destType = targetType === 'tier' && rowMap[targetRowId] ? 'tier' : 'bench';
      var destRowId = destType === 'tier' ? targetRowId : '';
      items.forEach(function (it) {
        if (!it) return;
        state.custom[it.id] = it;
        if (placeItem(it.id, destType, destRowId, null)) added++;
        else delete state.custom[it.id];
      });
      if (added) showToast('已导入自定义图片 ' + added + ' 张（双击可改名）');
    }).catch(function () { showToast('导入自定义图片失败'); });
  }

  function readCustomImage(file) {
    return new Promise(function (resolve) {
      var reader = new FileReader();
      reader.onload = function () {
        if (typeof reader.result !== 'string' || !reader.result) { resolve(null); return; }
        var img = new Image();
        img.onload = function () {
          var side = Math.min(img.width, img.height);
          if (!(side > 0)) { resolve(null); return; }
          var cv = document.createElement('canvas');
          cv.width = cv.height = 160;
          var ctx = cv.getContext('2d');
          if (!ctx) { resolve(null); return; }
          try {
            ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 160, 160);
            resolve({ id: makeId('u:'), n: file.name.replace(/\.[^.]+$/, '') || '自定义图片', e: '', m: 0, img: cv.toDataURL('image/webp', 0.88) });
          } catch {
            resolve(null);
          }
        };
        img.onerror = function () { resolve(null); };
        img.src = reader.result;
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
      ctx.fillStyle = cssTok('--surf-2');
    }
    ctx.fillRect(x, y, sz, sz);

    if (img) {
      if (m === 1) ctx.drawImage(img, x - sz * 0.06, y - sz * 0.06, sz * 1.12, sz * 1.12);
      else if (m >= 2) { var pad = Math.round(sz * (m === 2 ? 0.15 : 0.11)); ctx.drawImage(img, x + pad, y + pad, sz - pad * 2, sz - pad * 2); }
      else ctx.drawImage(img, x, y, sz, sz);
    }

    if (labelMode === 'overlay' || labelMode === 'below') {
      var isOverlay = labelMode === 'overlay';
      if (isOverlay) {
        var ov = ctx.createLinearGradient(x, y + sz - 28, x, y + sz);
        ov.addColorStop(0, 'rgba(9,11,18,0)'); ov.addColorStop(0.45, 'rgba(9,11,18,0.72)'); ov.addColorStop(1, 'rgba(9,11,18,0.95)');
        ctx.fillStyle = ov;
        ctx.fillRect(x, y + sz - 28, sz, 28);
      } else {
        ctx.fillStyle = cssTok('--surf-2');
        ctx.fillRect(x, y + sz, sz, belowH);
      }
      ctx.fillStyle = cssTok('--bone');
      ctx.font = (isOverlay ? '500' : '400') + ' 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = isOverlay ? 'bottom' : 'middle';
      ctx.fillText(truncText(ctx, item.n, sz - 6), x + sz / 2, isOverlay ? y + sz - 3 : y + sz + belowH / 2);
    }
    ctx.restore();
  }

  function renderBoardImage(opts, studio) {
    var showTitle = opts && typeof opts.showTitle === 'boolean' ? opts.showTitle : !!state.showTitle;
    var tileSz = SIZE_PX[state.style.size] || 76;
    var gap = state.style.gap === 'normal' ? 6 : 3;
    var tileH = tileSz + (state.style.label === 'below' ? 20 : 0);
    var headW = 128, padX = 12, padY = 8;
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
      var cInk = cssTok('--ink');
      var cS1 = cssTok('--surf-1');
      var cS2 = cssTok('--surf-2');
      var cBone = cssTok('--bone');
      var cDim = cssTok('--bone-dim');
      var cHair = cssTok('--hair');
      var rgbS1 = hexRgb(cS1);
      var rgbS2 = hexRgb(cS2);
      ctx.fillStyle = cS1;
      ctx.fillRect(0, 0, boardW, totalH);

      var curY = 0;
      if (showTitle) {
        ctx.fillStyle = cS2; ctx.fillRect(0, 0, boardW, titleH);
        ctx.fillStyle = cBone; ctx.font = '600 20px "Chakra Petch", "PingFang SC", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(studio.truncText(ctx, state.title || DEFAULT_TITLE, boardW - 160), 16, titleH / 2);
        ctx.fillStyle = cDim; ctx.font = '600 12px "Chakra Petch", sans-serif'; ctx.textAlign = 'right';
        ctx.fillText('STARSIDE.WORK', boardW - 16, titleH / 2);
        ctx.fillStyle = cHair; ctx.fillRect(0, titleH - 1, boardW, 1);
        curY = titleH;
      }

      state.tiers.forEach(function (row, idx) {
        var rh = rowHeights[idx], isSolid = state.style.head === 'solid';
        var showSub = !!state.style.showSub && !!row.sub;
        if (state.style.rowTint) {
          var rowGrad = ctx.createLinearGradient(headW, curY, headW + (boardW - headW) * 0.72, curY);
          rowGrad.addColorStop(0, mixHex(row.color, rgbS1, 0.1));
          rowGrad.addColorStop(1, cS1);
          ctx.fillStyle = rowGrad;
          ctx.fillRect(headW, curY, boardW - headW, rh);
        }
        ctx.fillStyle = isSolid ? row.color : mixHex(row.color, rgbS2, 0.16);
        ctx.fillRect(0, curY, headW, rh);
        if (!isSolid) { ctx.fillStyle = row.color; ctx.fillRect(0, curY, 4, rh); }

        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = isSolid ? '#11131a' : row.color;
        ctx.font = '600 20px "Chakra Petch", "PingFang SC", "Noto Sans SC", sans-serif';
        ctx.fillText(studio.truncText(ctx, row.code, headW - 16), headW / 2, curY + rh / 2 + (showSub ? -9 : 0));
        if (showSub) {
          ctx.fillStyle = isSolid ? 'rgba(17,19,26,0.78)' : 'rgba(205,210,220,0.84)';
          ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif';
          ctx.fillText(studio.truncText(ctx, row.sub, headW - 14), headW / 2, curY + rh / 2 + 11);
        }
        ctx.fillStyle = cHair; ctx.fillRect(headW - 1, curY, 1, rh);

        row.items.forEach(function (id, k) {
          var item = getItem(id);
          if (item) drawTileOnCanvas(ctx, item, imgMap[id], headW + padX + (k % cols) * (tileSz + gap), curY + padY + Math.floor(k / cols) * (tileH + gap), tileSz, state.style.label, studio.truncText);
        });
        ctx.fillStyle = cHair; ctx.fillRect(0, curY + rh - 1, boardW, 1);
        curY += rh;
      });

      ctx.fillStyle = cInk; ctx.fillRect(0, curY, boardW, footH);
      ctx.fillStyle = cDim; ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText('Generated by Starside · starside.work/tier/', boardW - 14, curY + footH / 2);
      ctx.strokeStyle = cHair; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, boardW - 1, totalH - 1);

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
    appEl.innerHTML = '<div class="tool-empty"><p>缺少全站启动脚本 boot.js，无法加载素材池。</p></div>';
    return;
  }

  BOOT.load('pool.json.gz', POOL_VER).then(function (raw) {
    var cats = raw.cats || [];
    itemsByCat = Object.create(null);
    pool = { cats: cats, dict: raw.dict || {} };
    (raw.items || []).forEach(function (row) {
      var n = row[1], e = row[2] || '', catId = cats[row[3]] ? cats[row[3]].id : '';
      var obj = {
        id: row[0], n: n, e: e, _nl: n.toLowerCase(),
        _el: e ? e.toLowerCase() : '', _ef: e ? foldEn(e) : '',
        catId: catId, i: row[4], m: row[5] || 0, f: row[6] || {}
      };
      byId[obj.id] = obj;
      (itemsByCat[catId] || (itemsByCat[catId] = [])).push(obj);
    });
    mountShell();
    if (typeof BOOT.guardLeave === 'function') {
      BOOT.guardLeave(hasWork, function () {
        return getDialog().then(function (d) {
          return d.confirm({
            title: '离开当前页面',
            message: '当前 T 级表尚未导出，离开后内容将清空。',
            okText: '确认离开',
            cancelText: '留在当前页',
            destructive: true
          });
        });
      });
    }
    document.addEventListener('click', function () {
      if (openSwatchRowId) closeSwatch();
    });
    document.addEventListener('keydown', function (ev) {
      if (document.querySelector('dialog[open]')) return;
      if (ev.key === 'Escape' && openSwatchRowId) closeSwatch();
    });
    renderToolbar();
    renderBoard();
    renderBench();
    renderFilters();
    renderLibrary();
  }).catch(function (err) {
    appEl.innerHTML = '<div class="tool-empty"><p>素材池加载失败：' + String((err && err.message) || err) + '</p></div>';
  });
})();
