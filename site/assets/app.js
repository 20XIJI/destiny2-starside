(function () {
  'use strict';

  function words(query) {
    return query.toLowerCase().split(/\s+/).filter(Boolean);
  }
  function hit(hay, terms) {
    for (var i = 0; i < terms.length; i++) {
      if (hay.indexOf(terms[i]) === -1) return false;
    }
    return true;
  }

  /* 页面专属的三段（折线图、轮盘、首页搜索）拆成了同目录下的模块，认出该页的
     data-* 时才拉。**路径按自己的 src 现算**：这是个 classic script，import() 里
     写相对路径按文档基址解，而资料页嵌在各自的目录里，深浅不一。
     **载入失败要炸出来**：静默 catch 掉的话，页面上只是少一张图，没人看得出。 */
  var HERE = (document.currentScript && document.currentScript.src) || location.href;
  function lazy(file) {
    return import(new URL(file, HERE).href).catch(function (e) {
      console.error('载不动 ' + file, e);
      throw e;
    });
  }
  var loadPinyin = function (cb) {
    if (window.starsideBoot && typeof window.starsideBoot.ensurePinyin === 'function') {
      window.starsideBoot.ensurePinyin(cb, { base: HERE });
    }
  };

  var head = document.querySelector('.site-head');
  var slot = document.querySelector('.toolbar');
  var cfg = (slot && slot.dataset) || {};
  var HAS_SEC = 'section' in cfg;
  var SEC = HAS_SEC ? cfg.section : '.artifact';
  var ITEM = cfg.item || (HAS_SEC ? '' : '.mod');
  var ROW = cfg.row || (HAS_SEC ? '' : '.mod-row');
  var LABEL = 'label' in cfg ? cfg.label : '.art-head h2';
  var NOUN = cfg.noun || '模组';
  var HINT = cfg.hint || '';
  var sections = SEC ? Array.prototype.slice.call(document.querySelectorAll(SEC)) : [];
  var stick = 0;

  /* resize 一帧只跑一次。measure() 读顶栏高度、再往 :root 写自定义属性——写根变量
     让整棵树的样式失效，下一个 resize 事件里那次读因此必然触发全文档强制同步布局；
     watch() 还要销毁并重建观察者。拖窗口每秒几十次，合并到一帧即可。 */
  /* 图建好之后把源表收起来。**不用 hidden**：那把表从无障碍树里一并摘掉了，
     屏幕阅读器只剩一句 aria-label，折线图 201 行坐标与轮换表的副本顺序全没了——
     开着 JS 反而比不开少东西。

     **收在外包的一层 div 上，不收在 <table> 自己身上。**表的 width / height 被当成
     最小值，1px 收不动它：实测仍是 245×8037 的盒子，撑出横向溢出。 */
  function tuck(table) {
    var box = document.createElement('div');
    box.className = 'off-screen';
    table.parentNode.insertBefore(box, table);
    box.appendChild(table);
  }

  function onResize(fn) {
    var queued = false;
    addEventListener('resize', function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; fn(); });
    });
  }

  function measure() {
    if (!head) return;
    stick = head.offsetHeight;
    document.documentElement.style.setProperty('--stick', stick + 'px');
  }

  function columns() {
    var heads = [].slice.call(document.querySelectorAll('.gen thead th'));
    var fixed = heads[0].dataset.g;
    var names = [];
    heads.forEach(function (th) {
      if (th.dataset.g !== fixed && names.indexOf(th.dataset.g) < 0) names.push(th.dataset.g);
    });

    var on = {};
    (slot.dataset.cols || '').split('、').forEach(function (n) { if (n) on[n] = true; });
    var solo = (slot.dataset.solo || '').split('、').filter(Boolean);

    var sheet = document.createElement('style');
    document.head.appendChild(sheet);
    var spk = heads.reduce(function (a, th, i) {
      if (/^\d+s$/.test(th.textContent.trim())) a.push(i);
      return a;
    }, []);
    if (spk.length > 1) lazy('spark.js').then(function (m) { m.default(heads, spk); }).catch(function (e) { console.error(e); });

    var bodyRows = document.querySelectorAll('.gen tbody tr');
    for (var ri = 0; ri < bodyRows.length; ri++) {
      var tr = bodyRows[ri];
      var hasTh = false;
      for (var ci = 0; ci < tr.children.length; ci++) {
        if (tr.children[ci].tagName === 'TH') { hasTh = true; break; }
      }
      tr.classList.add(hasTh ? 'cg-h' : 'cg-c');
    }

    function apply() {
      var sel = [];
      heads.forEach(function (th, i) {
        if (th.dataset.g === fixed || on[th.dataset.g]) return;
        sel.push('.gen thead th:nth-child(' + (i + 1) + ')');
        sel.push('.gen tbody tr.cg-h > :nth-child(' + (i + 1) + ')');
        sel.push('.gen tbody tr.cg-c > :nth-child(' + i + ')');
      });
      sheet.textContent = sel.length ? sel.join(',') + '{display:none}' : '';
    }

    var nav = document.createElement('nav');
    nav.className = 'tool-chips';
    nav.setAttribute('aria-label', '列组');
    var chips = {};
    names.forEach(function (name) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'toggle';
      chip.textContent = name;
      chips[name] = chip;
      chip.addEventListener('click', function () {
        on[name] = !on[name];
        if (on[name] && solo.indexOf(name) >= 0) {
          solo.forEach(function (other) { if (other !== name) on[other] = false; });
        }
        press();
        apply();
      });
      nav.appendChild(chip);
    });

    function press() {
      names.forEach(function (name) {
        chips[name].setAttribute('aria-pressed', on[name] ? 'true' : 'false');
      });
    }

    slot.appendChild(nav);
    press();
    apply();
    if (document.querySelector('main[data-src="docs/dps-ranking"]')) {
      lazy('../dps-ranking/filter.js').then(function (m) { m.default(heads); }).catch(function (e) { console.error(e); });
    }
    document.documentElement.classList.remove('cols-loading');
  }

  var WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function nowCell() {
    var table = document.querySelector('.gen:not([data-rota]):not([data-cycle])');
    if (!table) return;
    var heads = [].slice.call(table.querySelectorAll('thead th'));
    var rows = [].slice.call(table.querySelectorAll('tbody tr'));
    var lit = [];

    function paint() {
      lit.forEach(function (el) {
        el.removeAttribute('data-now-row');
        el.removeAttribute('data-now-col');
      });
      lit = [];
      var d = new Date(Date.now() + 288e5);
      var want = WEEKDAYS[d.getUTCDay()];
      var hh = ('0' + d.getUTCHours()).slice(-2);
      var col = heads.findIndex(function (th) { return th.textContent.trim() === want; });
      var row = rows.find(function (tr) {
        return tr.firstElementChild.textContent.trim().slice(0, 2) === hh;
      });
      if (col < 0 || !row) {
        console.warn('当前时刻高亮：表里找不到 ' + want + ' ' + hh + ' 时那一行一列');
        return;
      }
      row.setAttribute('data-now-row', '');
      lit.push(row);
      [heads[col]].concat(rows.map(function (tr) { return tr.children[col]; }))
        .forEach(function (el) { el.setAttribute('data-now-col', ''); lit.push(el); });
      setTimeout(paint, 3600000 - (d.getUTCMinutes() * 60 + d.getUTCSeconds()) * 1000 + 1000);
    }
    paint();
  }


  if (slot && slot.dataset.clock !== undefined) nowCell();

  if (slot && slot.dataset.rota !== undefined) {
    var rt = document.querySelector('.gen[data-rota]');
    if (rt || document.querySelector('.gen[data-cycle]')) {
      lazy('rota.js').then(function (m) { m.default(rt, { tuck: tuck }); }).catch(function (e) { console.error(e); });
    }
  }

  if (slot && slot.dataset.chart !== undefined) {
    lazy('chart.js').then(function (m) {
      m.default({ tuck: tuck, onResize: onResize, slot: slot });
      document.documentElement.classList.remove('chart-loading');
      measure();
    }).catch(function (e) {
      var table = document.querySelector('.gen');
      var box = table && table.parentNode;
      if (box && box.classList.contains('off-screen')) {
        box.parentNode.insertBefore(table, box);
        box.remove();
      }
      var fig = document.querySelector('.chart');
      if (fig) fig.remove();
      document.documentElement.classList.remove('chart-loading');
      var error = document.createElement('p');
      error.setAttribute('role', 'alert');
      error.textContent = '图表载入失败，请查看下方数据表或刷新重试。';
      slot.appendChild(error);
      console.error('图表初始化失败', e);
      measure();
    });
    measure();
    onResize(measure);
    return;
  }

  if (slot && slot.dataset.cols !== undefined) {
    columns();
    measure();
    onResize(measure);
    return;
  }

  var heroMark = document.querySelector('video.hero-mark');
  if (heroMark && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    var playHeroMark = function () {
      if (document.prerendering) {
        document.addEventListener('prerenderingchange', playHeroMark, { once: true });
        return;
      }
      var p = heroMark.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    };
    var scheduleHeroMark = function () {
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(playHeroMark, { timeout: 1000 });
      } else {
        setTimeout(playHeroMark, 120);
      }
    };
    if (document.readyState === 'complete') scheduleHeroMark();
    else addEventListener('load', scheduleHeroMark, { once: true });
  }

  var hero = document.querySelector('.hero-search');
  if (hero) {
    lazy('home.js').then(function (m) { m.default(hero, { words: words, hit: hit, ensurePinyin: loadPinyin }); }).catch(function (e) { console.error(e); });
    lazy('sky.js').then(function (m) { m.default(); }).catch(function (e) { console.error(e); });
    measure();
    return;
  }

  function initToolbar() {
  sections = SEC ? Array.prototype.slice.call(document.querySelectorAll(SEC)) : [];
  var eng = (window.starsideEngine && window.starsideEngine.active) ? window.starsideEngine : null;
  var rows, mods, lanes, groups, subs, text, names, gear;
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function collect() {
    if (eng) {
      rows = [];
      mods = [];
      lanes = [];
      groups = [];
      subs = [];
      gear = eng.records.map(function (r) { return Array.isArray(r.names) ? r.names : []; });
      text = eng.records.map(function (r) { return r.text; });
      names = eng.records.map(function (r) { return r.name; });
      return;
    }
    rows = ROW ? all(ROW) : [];
    mods = ITEM ? all(ITEM) : [];
    lanes = ITEM ? all('tr.lane') : [];
    groups = ITEM ? all('.r-grp') : [];
    /* 分节里再分的小标题（配装索引页的职业），跟着紧随其后那一组的可见条目走。
       **这一条只能在 JS 里做**：CSS 要写成 .sub-label:has(+ ul:not(:has(> li:not([hidden]))))，
       而 :has() 不许再套 :has()，整条是无效选择器——写在样式表里不报错也不生效。 */
    subs = ITEM ? all('.sub-label') : [];
    var rawGear = mods.map(function (mod) {
      var q = mod.dataset && mod.dataset.q;
      return q ? q.split('\t').filter(Boolean) : [];
    });
    text = mods.map(function (mod, i) {
      var q = rawGear[i].length ? ' ' + rawGear[i].join(' ') : '';
      return (mod.textContent + q).toLowerCase();
    });
    gear = mods.map(function (mod, i) {
      var out = rawGear[i].slice();
      if (mod.tagName && mod.tagName.toUpperCase() === 'TR' && mod.children && mod.children.length) {
        var seen = Object.create(null);
        for (var oi = 0; oi < out.length; oi++) seen[out[oi]] = 1;
        for (var ci = 0; ci < mod.children.length; ci++) {
          var cellText = (mod.children[ci].textContent || '').trim();
          if (!cellText || cellText.length > 40 || !/[\u4e00-\u9fff]/.test(cellText)) continue;
          var parts = cellText.split(/\s*[/～~、]\s*/);
          for (var pi = 0; pi < parts.length; pi++) {
            var cand = parts[pi].replace(/^(?:仅\s*)?\d+\.\s*/, '').trim();
            if (cand && !seen[cand]) {
              seen[cand] = 1;
              out.push(cand);
            }
          }
        }
      }
      var bns = mod.querySelectorAll ? mod.querySelectorAll('.bonus-name') : [];
      for (var bi = 0; bi < bns.length; bi++) {
        var bn = (bns[bi].textContent || '').trim();
        if (bn && out.indexOf(bn) === -1) out.push(bn);
      }
      return out;
    });
    var carry = '', parent = null;
    names = mods.map(function (mod) {
      if (mod.parentNode !== parent) { parent = mod.parentNode; carry = ''; }
      var t = mod.querySelector('th[scope="row"], .r-nm, h4, h3');
      if (t) carry = t.textContent;
      return carry;
    });
  }
  collect();

  if (!slot || (!sections.length && !mods.length && !(eng && eng.records.length))) {
    measure();
    return;
  }


  function trimSubs() {
    subs.forEach(function (h) {
      var ul = h.nextElementSibling;
      h.hidden = !(ul && ul.querySelector('li:not([hidden])'));
    });
  }
  trimSubs();

  var DIMS = null;
  var vals = null;
  var picked = {};
  function dimPass(i, k) {
    var want = picked[DIMS[k].name];
    if (!want || !want.length) return true;
    return vals[i][k].some(function (v) { return want.indexOf(v) >= 0; });
  }
  function facetPass(i) {
    if (!DIMS) return true;
    if (!DIMS.every(function (d, k) { return dimPass(i, k); })) return false;
    var pr = eng
      ? (eng.records[i] && eng.records[i].attrs && eng.records[i].attrs.pairs)
      : (mods[i].dataset.pairs ? mods[i].dataset.pairs.split('\t') : null);
    if (pr && pr.length && picked['场景'] && picked['场景'].length && picked['档位'] && picked['档位'].length) {
      return pr.some(function (x) {
        var p = x.split(':');
        return picked['场景'].indexOf(p[0]) >= 0 && picked['档位'].indexOf(p[1]) >= 0;
      });
    }
    return true;
  }
  function facetOn() {
    return Object.keys(picked).some(function (k) { return picked[k].length; });
  }
  if (ITEM && cfg.facets) {
    DIMS = cfg.facets.split(';').map(function (spec) {
      var half = spec.split('=');
      var mod = half[1].split(':');
      return { name: half[0], key: mod[0],
               single: mod.indexOf('single') > 0,
               tuck: mod.indexOf('tuck') > 0,
               groups: mod.indexOf('groups') > 0 };
    });
    vals = valsOf();
  }
  function valsOf() {
    if (eng) {
      return eng.records.map(function (r) {
        return DIMS.map(function (d) {
          return (r.attrs && r.attrs[d.key]) || [];
        });
      });
    }
    return mods.map(function (it) {
      return DIMS.map(function (d) {
        var v = it.dataset[d.key];
        return v ? v.split('\t') : [];
      });
    });
  }

  var hideBtn = ITEM ? document.querySelector('[data-hide-by]') : null;
  var hideBy = hideBtn ? hideBtn.dataset.hideBy : '';
  var hideOn = !!hideBtn && hideBtn.getAttribute('aria-pressed') === 'true';
  function byPass(mod) {
    if (!hideOn || !hideBy) return true;
    return (mod.dataset.by || '').split('\t').indexOf(hideBy) < 0;
  }
  function poolSize() {
    if (eng) return eng.records.length;
    var n = 0;
    mods.forEach(function (m) { if (byPass(m)) n++; });
    return n;
  }

  function searchPlaceholder() {
    return '搜索 ' + poolSize() + ' 个' + NOUN + (HINT ? '（' + HINT + '）' : '');
  }

  var search = document.createElement('input');
  search.type = 'search';
  search.className = 'tool-search';
  search.autocomplete = 'off';
  search.placeholder = searchPlaceholder();
  search.setAttribute('aria-label', '搜索' + NOUN);
  var ime = false, filterTimer = 0;
  function cancelFilter() {
    if (filterTimer) { clearTimeout(filterTimer); filterTimer = 0; }
  }
  function onPyReady() { if (search.value) filter(search.value); }
  search.addEventListener('focus', function () { loadPinyin(onPyReady); });
  search.addEventListener('compositionstart', function () { ime = true; cancelFilter(); });
  search.addEventListener('compositionend', function () { ime = false; loadPinyin(onPyReady); filter(search.value); });
  search.addEventListener('input', function (e) {
    loadPinyin(onPyReady);
    syncSearchVal();
    if (ime || (e && e.isComposing)) return;
    if (!search.value || typeof setTimeout !== 'function') { filter(search.value); return; }
    cancelFilter();
    filterTimer = setTimeout(function () { filter(search.value); }, 90);
  });
  search.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { if (filterTimer) filter(search.value); return; }
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (search.value) { search.value = ''; filter(''); }
    else { search.blur(); }
  });

  var headNav = (head && slot.parentNode === head) ? head.querySelector('.site-nav') : null;
  var searchWrap = null;
  var clearBtn = null;
  var pageUserMoved = false;
  function syncSearchVal() {
    var hv = !!search.value;
    if (clearBtn) clearBtn.hidden = !hv;
    var host = searchWrap || slot;
    if (host && host.classList) host.classList.toggle('has-val', hv);
  }
  function headH() {
    return head && head.offsetHeight ? head.offsetHeight : stick;
  }
  function atScrollEdge(delta) {
    var docEl = document.documentElement;
    var curY = window.scrollY || 0;
    var atBottom = docEl && typeof window.innerHeight === 'number'
      && curY + window.innerHeight >= (docEl.scrollHeight || 0) - 2;
    return (delta > 0 && atBottom) || (delta < 0 && curY <= 0);
  }
  var count = document.createElement(headNav ? 'span' : 'p');
  count.className = 'tool-count';
  count.setAttribute('role', 'status');

  var chipNav = document.createElement('nav');
  chipNav.className = 'tool-chips';
  chipNav.setAttribute('aria-label', cfg.chipLabel || '神器');
  var BREAK = cfg.chipBreak || '';
  var chipBreakEl = null;
  var breakIdx = -1;
  var chips = LABEL ? sections.map(function (sec, i) {
    var label = sec.querySelector(LABEL);
    if (!label || (label.hasAttribute && label.hasAttribute('data-chip-skip'))) return null;
    var chip = document.createElement('a');
    chip.className = 'chip';
    chip.href = '#' + sec.id;
    var first = label.firstChild;
    var rawText = (first && first.nodeType === 3
      ? first.textContent : label.textContent).trim();
    chip.textContent = (label.dataset && label.dataset.chip) || rawText;
    if (BREAK && (rawText === BREAK || chip.textContent === BREAK)) {
      breakIdx = i;
      chipBreakEl = document.createElement('span');
      chipBreakEl.className = 'chip-break';
      chipBreakEl.setAttribute('aria-hidden', 'true');
      chipNav.appendChild(chipBreakEl);
    }
    chipNav.appendChild(chip);
    return chip;
  }) : [];
  var hasChips = chips.some(Boolean);
  var glide = null;
  if (hasChips) {
    glide = document.createElement('span');
    glide.className = 'chip-glide';
    glide.setAttribute('aria-hidden', 'true');
    chipNav.appendChild(glide);
  }

  function syncWrap() {
    if (!hasChips || !chipNav.getBoundingClientRect) return;
    if (chipBreakEl) {
      var visBefore = chips.some(function (c, i) { return i < breakIdx && c && !c.hidden; });
      var visAfter = chips.some(function (c, i) { return i >= breakIdx && c && !c.hidden; });
      chipBreakEl.hidden = !(visBefore && visAfter);
    }
    slot.classList.remove('is-tworow');
    var vis = chips.filter(function (c) { return c && !c.hidden; });
    if (vis.length > 1) {
      var top0 = vis[0].getBoundingClientRect().top;
      if (vis.some(function (c) { return Math.abs(c.getBoundingClientRect().top - top0) > 10; })) {
        slot.classList.add('is-tworow');
      }
    }
  }

  function syncGlide(instant) {
    if (!glide || !chipNav.getBoundingClientRect) return;
    var active = chips.find(function (c) {
      return c && !c.hidden && c.getAttribute('aria-current') === 'true';
    });
    if (!active) { glide.classList.remove('is-on'); return; }
    var host = chipNav.getBoundingClientRect();
    var r = active.getBoundingClientRect();
    var jump = instant || !glide.classList.contains('is-on');
    if (jump) glide.classList.add('is-jump');
    glide.style.setProperty('--gw', (Math.max(12, r.width - 12) / 100).toFixed(4));
    glide.style.transform = 'translate3d(' + (r.left - host.left + r.width / 2).toFixed(1) + 'px,' + (r.bottom - host.top).toFixed(1) + 'px,0)';
    glide.classList.add('is-on');
    if (jump) { void glide.offsetWidth; glide.classList.remove('is-jump'); }
  }

  var pinned = -1;
  var pinToken = 0;
  var pinY = 0;
  var pinArmed = false;
  function unpin() {
    pinned = -1;
    pinArmed = false;
  }
  function setCurrent(idx) {
    chips.forEach(function (chip, i) {
      if (!chip) return;
      if (i === idx) chip.setAttribute('aria-current', 'true');
      else chip.removeAttribute('aria-current');
    });
    syncGlide(false);
  }

  chipNav.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a.chip');
    if (!a) return;
    var sec = document.getElementById(a.getAttribute('href').slice(1));
    if (!sec) return;
    ev.preventDefault();
    pageUserMoved = true;
    if (eng) eng.hydrateSection(sec.id);
    var tok = ++pinToken;
    pinArmed = false;
    pinned = chips.indexOf(a);
    setCurrent(pinned);
    sec.scrollIntoView({ behavior: 'instant' });
    snapTo(sec, 16);
    var armPin = function () {
      if (tok !== pinToken || pinned < 0) return;
      pinY = window.scrollY || 0;
      pinArmed = true;
    };
    if (typeof requestAnimationFrame === 'function' && sec.getBoundingClientRect) {
      var chipTries = 0;
      var chipSettle = function () {
        if (tok !== pinToken || pinned < 0) return;
        chipTries += 1;
        var delta = sec.getBoundingClientRect().top - (headH() + 16);
        if (chipTries < 6 && Math.abs(delta) > 4 && !atScrollEdge(delta)) {
          snapTo(sec, 16);
          requestAnimationFrame(chipSettle);
        } else {
          requestAnimationFrame(armPin);
        }
      };
      requestAnimationFrame(chipSettle);
    } else {
      armPin();
    }
    ['wheel', 'touchstart', 'keydown'].forEach(function (t) {
      addEventListener(t, unpin, { once: true, passive: true });
    });
    try { history.replaceState(history.state, '', a.getAttribute('href')); } catch {}
  });
  if (hasChips) {
    addEventListener('scroll', function () {
      if (pinned < 0 || !pinArmed) return;
      if (Math.abs((window.scrollY || 0) - pinY) > 40) {
        unpin();
        mark();
      }
    }, { passive: true });
  }

  if (ITEM) {
    clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'tool-search-clear';
    clearBtn.setAttribute('aria-label', '清空搜索');
    clearBtn.textContent = '×';
    clearBtn.hidden = true;
    clearBtn.addEventListener('click', function () {
      search.value = '';
      filter('');
      if (search.focus) search.focus();
    });
    if (headNav) {
      var bridge = document.createElement('span');
      bridge.className = 'nav-bridge';
      bridge.setAttribute('aria-hidden', 'true');
      searchWrap = document.createElement('div');
      searchWrap.className = 'tool-search-wrap';
      var ico = document.createElement('span');
      ico.className = 'tool-search-ico';
      ico.setAttribute('aria-hidden', 'true');
      ico.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="4.6"/><path d="M10.5 10.5L14 14" stroke-linecap="round"/></svg>';
      var kbd = document.createElement('kbd');
      kbd.className = 'tool-search-kbd';
      kbd.setAttribute('aria-hidden', 'true');
      kbd.textContent = 'Enter';
      searchWrap.appendChild(ico);
      searchWrap.appendChild(search);
      searchWrap.appendChild(count);
      searchWrap.appendChild(kbd);
      searchWrap.appendChild(clearBtn);
      var before = headNav.querySelector('.se-chip, .se-desk');
      if (before && headNav.insertBefore) {
        headNav.insertBefore(bridge, before);
        headNav.insertBefore(searchWrap, before);
      } else {
        headNav.appendChild(bridge);
        headNav.appendChild(searchWrap);
      }
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing || e.keyCode === 229) return;
        var a = document.activeElement;
        if (a && a !== document.body && a !== document.documentElement) {
          var tag = a.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON'
            || tag === 'A' || tag === 'SUMMARY' || tag === 'DETAILS' || a.isContentEditable) return;
          if (a.closest && a.closest('a,button,summary,input,textarea,select,[role="button"],[role="link"],[role="tab"],[tabindex]')) return;
        }
        if (document.querySelector('dialog[open]')) return;
        e.preventDefault();
        if (search.focus) search.focus();
        if (search.select) search.select();
      });
    } else {
      slot.appendChild(search);
      slot.appendChild(count);
      slot.appendChild(clearBtn);
    }
    addEventListener('pageshow', syncSearchVal);
  }
  if (hasChips) slot.appendChild(chipNav);

  var tuckBox = null;
  var tuckTally = null;
  var tuckFoot = null;
  var tuckText = null;
  function tuckHost() {
    if (!tuckBox) {
      var seat = document.querySelector('[data-facet-tuck]') || slot;
      tuckBox = seat.appendChild(document.createElement('details'));
      tuckBox.className = 'drop';
      var sum = document.createElement('summary');
      sum.className = 'toggle';
      sum.textContent = '筛选';
      tuckTally = sum.appendChild(document.createElement('b'));
      tuckBox.appendChild(sum);
      var menu = tuckBox.appendChild(document.createElement('div'));
      menu.className = 'menu';
    }
    return tuckBox.querySelector('.menu');
  }

  function syncTuck() {
    if (!tuckBox) return;
    var names = [];
    var live = false;
    DIMS.forEach(function (d) {
      if (d.bar) return;
      names = names.concat(picked[d.name]);
      if (!d.host.hidden) live = true;
    });
    tuckTally.textContent = names.length ? String(names.length) : '';
    tuckBox.querySelector('summary').setAttribute('title',
      names.length ? '已选：' + names.join('、') : '');
    if (tuckFoot) {
      tuckFoot.hidden = !names.length;
      tuckText.textContent = names.length ? '已选：' + names.join('、') : '';
    }
    tuckBox.hidden = !live;
  }

  if (DIMS) {
    DIMS.forEach(function (d) {
      picked[d.name] = [];
      var page = document.querySelector('[data-facet="' + d.name + '"]');
      d.bar = !!page;
      d.noAll = !!(page && page.dataset && page.dataset.noAll !== undefined);
      d.noLabel = !!(page && page.dataset && page.dataset.noLabel !== undefined);
      d.order = page && page.dataset && page.dataset.order ? page.dataset.order.split(',') : null;
      d.icons = page && page.dataset && page.dataset.icons ? JSON.parse(page.dataset.icons) : null;
      d.host = page || tuckHost().appendChild(document.createElement('div'));
      if (!page) d.host.className = 'tuck-row';
    });
    DIMS.forEach(function (d, k) { paint(k); });
    if (tuckBox) {
      tuckFoot = tuckBox.querySelector('.menu').appendChild(document.createElement('div'));
      tuckFoot.className = 'tuck-foot';
      tuckFoot.hidden = true;
      tuckText = tuckFoot.appendChild(document.createElement('span'));
      var clr = tuckFoot.appendChild(document.createElement('button'));
      clr.type = 'button';
      clr.className = 'op';
      clr.textContent = '清空筛选';
      clr.onclick = function () {
        DIMS.forEach(function (d) { if (!d.bar) { picked[d.name] = []; sync(d); } });
        filter(search.value);
      };
      syncTuck();
    }
    document.addEventListener('click', function (ev) {
      if (tuckBox && tuckBox.open && !tuckBox.contains(ev.target)) tuckBox.open = false;
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !tuckBox || !tuckBox.open) return;
      if (document.querySelector('dialog[open]')) return;
      var inside = tuckBox.contains(document.activeElement);
      tuckBox.open = false;
      if (inside) {
        var sum = tuckBox.querySelector('summary');
        if (sum && sum.focus) sum.focus();
      }
    });
  }

  function tierRank(s) {
    if (s === '独一档') return -1;
    if (/^T\d/.test(s)) return +s.slice(1);
    return s.length < 2 && 'SABCDEF'.includes(s) ? 'SABCDEF'.indexOf(s) : 99;
  }

  function scan(k) {
    var seen = [];
    vals.forEach(function (v) {
      v[k].forEach(function (x) { if (x && seen.indexOf(x) < 0) seen.push(x); });
    });
    if (DIMS[k].order) {
      var ord = DIMS[k].order;
      seen.sort(function (a, b) {
        var ia = ord.indexOf(a);
        var ib = ord.indexOf(b);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });
    } else if (DIMS[k].key === 'tier') {
      seen.sort(function (a, b) { return tierRank(a) - tierRank(b); });
    }
    return seen;
  }

  function sync(d) {
    var on = picked[d.name];
    Array.prototype.forEach.call(d.host.querySelectorAll('button'), function (b) {
      b.setAttribute('aria-pressed',
        (b.dataset.v === undefined ? !on.length : on.indexOf(b.dataset.v) >= 0)
          ? 'true' : 'false');
    });
    if (!d.bar) syncTuck();
  }

  var hadItems = (ROW || ITEM)
    ? sections.map(function (sec) { return !!sec.querySelector(ROW || ITEM); }) : [];

  var lists = SEC
    ? Array.prototype.slice.call(document.querySelectorAll(SEC + ' .entries')) : [];
  var seq = 0;
  lists.forEach(function (ul) {
    Array.prototype.forEach.call(ul.children, function (li) {
      li.from = ul;
      li.ord = seq++;
    });
  });

  var shareBtns = [];
  if (lists.length && DIMS) {
    var gIdx = DIMS.findIndex(function (d) { return d.groups; });
    if (gIdx >= 0) {
      sections.forEach(function (sec) {
        var sc = sec.dataset.scene;
        if (!sc) return;
        var shared = mods.filter(function (li) {
          return li.from && li.from.parentNode !== sec
            && (li.dataset.scene || '').split('\t').indexOf(sc) >= 0;
        });
        if (!shared.length) return;
        var h2 = sec.querySelector('.sect-label');
        if (!h2) return;
        var fromSc = (shared[0].from && shared[0].from.parentNode
          && shared[0].from.parentNode.dataset.scene) || '突袭';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'scene-share';
        btn.onclick = function () { pick(DIMS[gIdx], gIdx, sc); };
        sec.insertBefore(btn, h2.nextElementSibling);
        shareBtns.push({ btn: btn, sc: sc, shared: shared, fromSc: fromSc });
      });
    }
  }
  function syncShare(want) {
    shareBtns.forEach(function (s) {
      var n = s.shared.filter(byPass).length;
      s.btn.textContent = '另有 ' + n + ' 套' + NOUN + '与' + s.fromSc + '通用 · 点此并入本节查看';
      s.btn.hidden = !n || want === s.sc;
    });
  }
  syncShare('');

  function regroup(want) {
    if (!lists.length) return;
    syncShare(want);
    function landing(li) {
      var to = null;
      lists.forEach(function (ul) {
        var own = (ul.parentNode.dataset.scene || '').split('\t');
        if (own.length === 1 && own[0] === want && ul.dataset.cls === li.dataset.cls) to = ul;
      });
      return to;
    }
    lists.forEach(function (ul) {
      Array.prototype.slice.call(ul.children).forEach(function (li) {
        var to = (want && (li.dataset.scene || '').split('\t').indexOf(want) >= 0
          && landing(li)) || li.from;
        if (li.parentNode !== to) to.appendChild(li);
      });
    });
    lists.forEach(function (ul) {
      Array.prototype.slice.call(ul.children)
        .sort(function (a, b) { return a.ord - b.ord; })
        .forEach(function (li) { ul.appendChild(li); });
    });
  }

  function pick(d, k, x) {
    var w = picked[d.name];
    var at = w.indexOf(x);
    if (x === null) picked[d.name] = [];
    else if (d.single) picked[d.name] = at < 0 ? [x] : [];
    else if (at < 0) w.push(x); else w.splice(at, 1);
    sync(d);
    if (d.groups) regroup(picked[d.name].length === 1 ? picked[d.name][0] : '');
    filter(search.value);
  }

  function paint(k) {
    var d = DIMS[k];
    var seen = scan(k);
    picked[d.name] = picked[d.name].filter(function (x) { return seen.indexOf(x) >= 0; });
    d.host.textContent = '';
    d.host.hidden = seen.length < 2;
    if (d.host.hidden) { if (!d.bar) syncTuck(); return; }
    paintBar(d, k, seen);
    sync(d);
  }

  function chipFor(d, k, text, value) {
    var c = document.createElement('button');
    c.type = 'button';
    if (value !== null && d.icons && d.icons[value]) {
      c.className = 'toggle is-ico';
      c.innerHTML = d.icons[value];
      c.title = text;
      c.setAttribute('aria-label', text);
    } else {
      c.className = 'toggle';
      c.textContent = text;
    }
    if (value !== null) c.dataset.v = value;
    c.setAttribute('aria-pressed', 'false');
    c.onclick = function () { pick(d, k, value); };
    return c;
  }

  function paintBar(d, k, seen) {
    if (!d.noLabel) {
      var name = document.createElement('span');
      name.className = 'facet-label';
      name.textContent = d.name;
      d.host.appendChild(name);
    }
    if (d.single && !d.noAll) d.host.appendChild(chipFor(d, k, '全部', null));
    seen.forEach(function (x) { d.host.appendChild(chipFor(d, k, x, x)); });
  }

  var emptyBox = null;
  var emptyMsg = null;
  var lastHiddenHits = 0;
  var resetBtn = document.querySelector('[data-facet-reset]');
  function disableHide() {
    hideOn = false;
    hideBtn.setAttribute('aria-pressed', 'false');
    search.placeholder = searchPlaceholder();
    syncShare('');
  }
  function clearFilters() {
    search.value = '';
    if (DIMS) {
      DIMS.forEach(function (d) {
        picked[d.name] = [];
        sync(d);
        if (d.groups) regroup('');
      });
    }
    if (filter('') === 0 && hideBtn && hideOn && mods.length > 0) {
      disableHide();
      filter('');
    }
  }
  if (resetBtn) {
    resetBtn.onclick = clearFilters;
    resetBtn.disabled = true;
  }
  function resetAll() {
    if (hideBtn && hideOn && lastHiddenHits > 0) disableHide();
    clearFilters();
  }
  function syncEmpty(miss, hiddenHits) {
    lastHiddenHits = miss ? hiddenHits : 0;
    if (!miss) {
      if (emptyBox) emptyBox.hidden = true;
      return;
    }
    if (!emptyBox) {
      var host = (sections[0] && sections[0].parentNode) || document.querySelector('main');
      if (!host) return;
      emptyBox = document.createElement('div');
      emptyBox.className = 'tool-empty';
      emptyBox.setAttribute('role', 'status');
      emptyMsg = document.createElement('p');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'op';
      btn.textContent = '清空筛选';
      btn.onclick = resetAll;
      emptyBox.appendChild(emptyMsg);
      emptyBox.appendChild(btn);
      host.appendChild(emptyBox);
    }
    emptyMsg.textContent = hiddenHits > 0 && hideBtn
      ? '未找到匹配的' + NOUN + '（另有 ' + hiddenHits + ' 个因「' + hideBtn.textContent.trim() + '」被隐藏），可放宽筛选或重置'
      : '未找到匹配的' + NOUN + '，可放宽筛选或清空搜索词';
    emptyBox.hidden = false;
  }

  function expandTerms(terms, py) {
    if (!py || typeof py.expand !== 'function' || !terms.length) return null;
    var out = terms.map(function (t) {
      var alts = py.expand(t);
      return alts.length ? alts.map(function (a) { return a.toLowerCase(); }) : null;
    });
    return out.some(Boolean) ? out : null;
  }

  function matchItem(i, terms, expanded) {
    if (hit(text[i], terms)) return true;
    var py = window.starsidePy;
    if (!py) return false;
    var nm = names[i];
    var list = gear[i];
    if (!nm && !list.length && !expanded) return false;
    for (var k = 0; k < terms.length; k++) {
      var t = terms[k];
      if (text[i].indexOf(t) !== -1) continue;
      var alts = expanded && expanded[k];
      if (alts) {
        var aliasOk = false;
        for (var a = 0; a < alts.length; a++) {
          if (text[i].indexOf(alts[a]) !== -1) { aliasOk = true; break; }
        }
        if (aliasOk) continue;
      }
      if (nm && py.hit(nm, [t])) continue;
      var ok = false;
      for (var g = 0; g < list.length; g++) {
        if (py.hit(list[g], [t])) { ok = true; break; }
      }
      if (!ok) return false;
    }
    return true;
  }

  function snapTo(el, extra) {
    if (!el) return;
    if (el.getBoundingClientRect && typeof window.scrollTo === 'function') {
      var delta = el.getBoundingClientRect().top - (headH() + extra);
      if (Math.abs(delta) > 1) {
        window.scrollTo({ top: Math.max(0, (window.scrollY || 0) + delta), behavior: 'instant' });
      }
      return;
    }
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'instant' });
  }

  function revealFilterResult(active, hits, firstSec) {
    if (!active || typeof window.scrollTo !== 'function') return;
    var target = null;
    var pad = 16;
    if (!hits) {
      target = emptyBox;
      pad = 24;
    } else {
      var firstMod = !eng ? mods.find(function (m) { return !m.hidden; }) : null;
      if (firstSec && firstMod && firstSec.getBoundingClientRect && firstMod.getBoundingClientRect) {
        var gap = firstMod.getBoundingClientRect().top - firstSec.getBoundingClientRect().top;
        target = gap > 240 ? firstMod : firstSec;
      } else {
        target = firstSec || firstMod || document.querySelector('main');
      }
    }
    if (!target || !target.getBoundingClientRect) return;
    var r = target.getBoundingClientRect();
    var vh = window.innerHeight || 720;
    if (r.top >= headH() + 4 && r.top <= vh - 80 && (hits || r.bottom <= vh)) return;
    snapTo(target, pad);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () {
        if (target.hidden) return;
        if (Math.abs(target.getBoundingClientRect().top - (headH() + pad)) > 16) snapTo(target, pad);
      });
    }
  }

  function filter(query, opts) {
    cancelFilter();
    var terms = words(query);
    var expanded = expandTerms(terms, window.starsidePy);
    var hits = 0;
    var hiddenHits = 0;
    var active = !!query.trim() || facetOn();
    var firstSec = null;
    if (eng) {
      var res = eng.applyFilter(function (_, i) {
        return matchItem(i, terms, expanded) && facetPass(i);
      }, active);
      hits = res.hits;
      sections.forEach(function (sec, i) {
        if (chips[i]) chips[i].hidden = !res.sectionVisible[i];
        if (!firstSec && res.sectionVisible[i]) firstSec = sec;
      });
    } else {
    mods.forEach(function (mod, i) {
      var matched = matchItem(i, terms, expanded) && facetPass(i);
      var byOk = byPass(mod);
      var on = matched && byOk;
      if (mod.hidden === on) mod.hidden = !on;
      if (on) hits++;
      else if (matched && !byOk) hiddenHits++;
    });
    rows.forEach(function (row) {
      row.hidden = !row.querySelector(ITEM + ':not([hidden])');
    });
    lanes.forEach(function (lane) {
      lane.hidden = !lane.parentNode.querySelector('tr:not(.lane):not([hidden])');
    });
    groups.forEach(function (grp) {
      var on = false;
      for (var n = grp.nextElementSibling; n && !n.classList.contains('r-grp');
           n = n.nextElementSibling) {
        if (n.classList.contains('rec') && !n.hidden) { on = true; break; }
      }
      grp.hidden = !on;
    });
    trimSubs();
    sections.forEach(function (sec, i) {
      var scope = ROW || ITEM;
      var empty = hadItems[i] && !sec.querySelector(scope + ':not([hidden])');
      sec.hidden = empty;
      if (chips[i]) chips[i].hidden = empty;
      if (!firstSec && hadItems[i] && !empty) firstSec = sec;
    });
    }
    if (resetBtn) resetBtn.disabled = !active;
    syncSearchVal();
    if (searchWrap) {
      count.textContent = '';
      if (active) {
        var hitEm = document.createElement('em');
        hitEm.textContent = String(hits);
        count.appendChild(hitEm);
        count.appendChild(document.createTextNode(' / ' + poolSize()
          + (hiddenHits > 0 ? '（另有 ' + hiddenHits + ' 个已隐藏）' : '')));
      }
      searchWrap.classList.toggle('has-count', active);
      head.toggleAttribute('data-miss', active && !hits);
    } else {
      count.textContent = active ? hits + ' / ' + poolSize() + (hiddenHits > 0 ? '（另有 ' + hiddenHits + ' 个已隐藏）' : '') : '';
    }
    slot.toggleAttribute('data-miss', active && !hits);
    syncEmpty(active && !hits, hiddenHits);
    syncWrap();
    syncGlide(true);
    if (!(opts && opts.restore)) {
      pageUserMoved = true;
      revealFilterResult(active, hits, firstSec);
    }
    remember(query);
    return hits;
  }
  window.starsideFilter = filter;

  function remember(query) {
    try {
      var st = { q: query, facets: picked };
      if (hideBtn) st.hideBy = hideOn;
      var url = null;
      if (location.search) {
        var sp = new URLSearchParams(location.search);
        if (sp.has('q')) {
          var trimmed = query.trim();
          if (!trimmed || sp.get('q') !== trimmed) {
            if (trimmed) sp.set('q', trimmed);
            else sp.delete('q');
            var qs = sp.toString();
            url = (location.pathname || '') + (qs ? '?' + qs : '') + (location.hash || '');
          }
        }
      }
      if (url !== null) history.replaceState(Object.assign({}, history.state, st), '', url);
      else history.replaceState(Object.assign({}, history.state, st), '');
    } catch {}
  }

  var onScreen = [];
  var io = null;

  function mark() {
    if (pinned >= 0) return;
    setCurrent(sections.findIndex(function (sec) { return onScreen.indexOf(sec) >= 0; }));
  }

  function watch() {
    if (io) io.disconnect();
    if (!hasChips) return;
    onScreen = [];
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var at = onScreen.indexOf(e.target);
        if (e.isIntersecting && at < 0) onScreen.push(e.target);
        else if (!e.isIntersecting && at >= 0) onScreen.splice(at, 1);
      });
      mark();
    }, { rootMargin: -(stick + 24) + 'px 0px 0px 0px' });
    sections.forEach(function (sec) { io.observe(sec); });
  }

  if (hideBtn) {
    hideBtn.onclick = function () {
      hideOn = !hideOn;
      hideBtn.setAttribute('aria-pressed', hideOn ? 'true' : 'false');
      search.placeholder = searchPlaceholder();
      var gDim = DIMS && DIMS.find(function (d) { return d.groups; });
      var want = gDim && picked[gDim.name] && picked[gDim.name].length === 1 ? picked[gDim.name][0] : '';
      syncShare(want);
      filter(search.value);
    };
  }

  var came = new URLSearchParams(location.search).get('q');
  var kept = history.state;
  var hashScrolled = false;
  var hashToken = 0;
  ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(function (t) {
    addEventListener(t, function () { pageUserMoved = true; }, { once: true, passive: true });
  });
  var navEntry = (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function')
    ? performance.getEntriesByType('navigation')[0] : null;
  var isBackNav = !!(navEntry && navEntry.type === 'back_forward');

  function scrollToHash(force) {
    if (!location.hash) return;
    if (!force && (hashScrolled || pageUserMoved || (isBackNav && !came))) return;
    var id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { id = location.hash.slice(1); }
    var el = id && typeof document.getElementById === 'function' ? document.getElementById(id) : null;
    if (el && !el.hidden) {
      hashScrolled = true;
      var tok = ++hashToken;
      if (eng) eng.hydrateSection(id);
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'instant' });
      snapTo(el, 16);
      if (typeof requestAnimationFrame === 'function' && el.getBoundingClientRect) {
        var userMoved = false;
        var settleEvents = ['wheel', 'touchstart', 'keydown'];
        var stopSettle = function () {
          if (typeof removeEventListener === 'function') {
            settleEvents.forEach(function (t) { removeEventListener(t, cancelSettle); });
          }
        };
        var cancelSettle = function () { userMoved = true; stopSettle(); };
        settleEvents.forEach(function (t) {
          addEventListener(t, cancelSettle, { once: true, passive: true });
        });
        var tries = 0;
        var stable = 0;
        var settle = function () {
          if (tok !== hashToken || userMoved || el.hidden || tries >= 12) {
            stopSettle();
            return;
          }
          tries += 1;
          var delta = el.getBoundingClientRect().top - (headH() + 16);
          if (atScrollEdge(delta)) {
            stopSettle();
            return;
          }
          if (Math.abs(delta) > 4) {
            stable = 0;
            snapTo(el, 16);
            requestAnimationFrame(settle);
          } else {
            stable += 1;
            if (stable < 2) requestAnimationFrame(settle);
            else stopSettle();
          }
        };
        requestAnimationFrame(settle);
      }
    }
  }
  addEventListener('hashchange', function () {
    if (location.hash) scrollToHash(true);
  });
  if (hideBtn && kept && typeof kept.hideBy === 'boolean') {
    hideOn = kept.hideBy;
    hideBtn.setAttribute('aria-pressed', hideOn ? 'true' : 'false');
    search.placeholder = searchPlaceholder();
    syncShare('');
  }
  if (ITEM && kept && (kept.q || kept.facets)) {
    if (DIMS && kept.facets) DIMS.forEach(function (d, k) {
      var prev = (kept.facets[d.name] || []).slice();
      var seen = scan(k);
      picked[d.name] = prev.filter(function (x) { return seen.indexOf(x) >= 0; });
      sync(d);
      if (d.groups && picked[d.name].length === 1) regroup(picked[d.name][0]);
    });
    search.value = kept.q || '';
    if (search.value) loadPinyin(function () { if (search.value) filter(search.value, { restore: true }); });
    filter(search.value, { restore: true });
  } else if (came && ITEM) {
    search.value = came;
    loadPinyin(function () { if (search.value) { filter(search.value, { restore: true }); scrollToHash(); } });
    filter(came, { restore: true });
  } else if (hideOn && ITEM) {
    filter('', { restore: true });
  }

  if (headNav && !hasChips && !tuckBox) {
    slot.hidden = true;
  }
  syncWrap();
  measure();
  if (location.hash) {
    scrollToHash();
    if (typeof document.readyState === 'string' && document.readyState !== 'complete') {
      addEventListener('load', function () {
        if (!pageUserMoved && !(isBackNav && !came) && location.hash) scrollToHash(true);
      }, { once: true });
    }
  }
  watch();
  syncGlide(true);
  onResize(function () { syncWrap(); measure(); watch(); syncGlide(true); });
  }

  if (window.starsideEngine && window.starsideEngine.active && window.starsideEngine.ready) {
    window.starsideEngine.ready.then(initToolbar, function () { measure(); });
  } else {
    initToolbar();
  }
})();
