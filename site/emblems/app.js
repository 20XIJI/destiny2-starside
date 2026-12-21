(function () {
  'use strict';

  var BATCH = 90;
  var EAGER_N = 12;
  var CAT_ALL = -1;
  var CAT_FREE = -2;
  var CAT_SPECIAL = -3;
  var CAT_DAYONE = -4;
  var REDEEM_URL = 'https://www.bungie.net/7/zh-chs/Codes/Redeem';

  var app = document.getElementById('em-app');
  var bar = document.getElementById('em-bar');
  var stage = document.getElementById('em-stage');
  var dlg = document.getElementById('em-dlg');
  if (!app || !bar || !stage || !dlg) return;

  var ver = app.dataset.ver || '';
  var data = null;
  var items = [];
  var filtered = [];
  var rendered = 0;
  var curCat = CAT_ALL;
  var curHue = -1;
  var curQuery = '';
  var curDlgIdx = -1;
  var simOn = false;
  var pyLoading = false;
  var searchTimer = 0;
  var gridEl = null;
  var sentinelEl = null;
  var observer = null;
  var countEl = null;
  var resetBtnEl = null;
  var searchEl = null;
  var clearEl = null;
  var catBtns = [];
  var hueBtns = [];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function execCopyFallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text, target) {
    var done = function () {
      if (!target) return;
      var orig = target.dataset.orig || target.textContent;
      target.dataset.orig = orig;
      target.textContent = '已复制';
      target.classList.add('is-copied');
      clearTimeout(target._t);
      target._t = setTimeout(function () {
        target.textContent = orig;
        target.classList.remove('is-copied');
      }, 1100);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        if (execCopyFallback(text)) done();
      });
    } else if (execCopyFallback(text)) {
      done();
    }
  }

  function loadPinyin() {
    if ((window.starsidePy && typeof window.starsidePy.match === 'function') || pyLoading) return;
    var boot = window.starsideBoot;
    if (!boot || typeof boot.ensurePinyin !== 'function') return;
    pyLoading = true;
    boot.ensurePinyin(function () {
      pyLoading = false;
      if (curQuery) applyFilter();
    }, { onError: function () { pyLoading = false; } });
  }

  function matchesTerm(row, term) {
    if (row._zl.indexOf(term) >= 0 || row._el.indexOf(term) >= 0 || row._sl.indexOf(term) >= 0 || row._cl.indexOf(term) >= 0 || row._dl.indexOf(term) >= 0) return true;
    if (window.starsidePy && typeof window.starsidePy.match === 'function') {
      return !!(window.starsidePy.match(row[0], term) || window.starsidePy.match(row[4], term) || (row[9] && window.starsidePy.match(row[9], term)));
    }
    return false;
  }

  function matchesQuery(row, terms) {
    if (!terms || !terms.length) return true;
    for (var i = 0; i < terms.length; i++) {
      if (!matchesTerm(row, terms[i])) return false;
    }
    return true;
  }

  function isSpecialOffer(row) { return row._sp; }

  function setupStickyObserver() {
    if (!('IntersectionObserver' in window)) return;
    var sent = document.createElement('div');
    sent.className = 'em-bar-sentinel';
    sent.setAttribute('aria-hidden', 'true');
    bar.parentNode.insertBefore(sent, bar);
    var stickPx = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--stick'), 10) || 44;
    var io = new IntersectionObserver(function (entries) {
      bar.classList.toggle('is-stuck', !entries[0].isIntersecting);
    }, { rootMargin: '-' + stickPx + 'px 0px 0px 0px', threshold: 0 });
    io.observe(sent);
  }

  function buildBar() {
    setupStickyObserver();

    var huesHtml = data.hues.map(function (h, idx) {
      return '<button type="button" class="em-hue" data-hue="' + idx +
        '" aria-pressed="false" title="色系：' + esc(h.name) +
        '" aria-label="按' + esc(h.name) + '色系筛选" style="background-color:' +
        esc(h.swatch) + '"></button>';
    }).join('');

    var catsHtml =
      '<button type="button" class="toggle em-cat-btn" data-cat="' + CAT_ALL + '" aria-pressed="true">全部<i>' +
      items.length + '</i></button>' +
      '<button type="button" class="toggle em-cat-btn" data-cat="' + CAT_DAYONE + '" aria-pressed="false">首日<i>0</i></button>' +
      '<button type="button" class="toggle em-cat-btn" data-cat="' + CAT_FREE + '" aria-pressed="false">免费兑换码<i>0</i></button>' +
      '<button type="button" class="toggle em-cat-btn" data-cat="' + CAT_SPECIAL + '" aria-pressed="false">特别优惠<i>0</i></button>' +
      '<span class="em-cat-sep" aria-hidden="true"></span>' +
      data.cats.map(function (c, idx) {
        return '<button type="button" class="toggle em-cat-btn" data-cat="' + idx +
          '" aria-pressed="false">' + esc(c) + '<i>0</i></button>';
      }).join('');

    bar.innerHTML =
      '<div class="em-bar-top">' +
        '<div class="em-search-wrap">' +
          '<input id="em-search" class="tool-search" type="search" autocomplete="off" ' +
            'placeholder="搜索中英文名、拼音或来源（Enter）" aria-label="搜索名片">' +
          '<button type="button" id="em-clear" class="tool-search-clear" hidden aria-label="清空搜索">×</button>' +
        '</div>' +
        '<div class="em-hues" role="group" aria-label="主色色系">' + huesHtml + '</div>' +
        '<div class="em-bar-meta">' +
          '<div class="em-count" id="em-count"></div>' +
          '<button type="button" id="em-bar-reset" class="op is-quiet em-reset-btn" hidden>重置筛选</button>' +
        '</div>' +
      '</div>' +
      '<div class="tool-chips em-cats" role="group" aria-label="收藏分类">' + catsHtml + '</div>';

    searchEl = document.getElementById('em-search');
    clearEl = document.getElementById('em-clear');
    countEl = document.getElementById('em-count');
    resetBtnEl = document.getElementById('em-bar-reset');
    catBtns = Array.prototype.slice.call(bar.querySelectorAll('.em-cat-btn'));
    hueBtns = Array.prototype.slice.call(bar.querySelectorAll('.em-hue'));
    if (resetBtnEl) resetBtnEl.addEventListener('click', resetAll);

    var ime = false;
    function commitSearch() {
      curQuery = searchEl.value.trim().toLowerCase();
      clearEl.hidden = !curQuery;
      if (curQuery) loadPinyin();
      applyFilter();
    }

    searchEl.addEventListener('focus', loadPinyin);
    searchEl.addEventListener('compositionstart', function () {
      ime = true;
      if (searchTimer) { clearTimeout(searchTimer); searchTimer = 0; }
    });
    searchEl.addEventListener('compositionend', function () { ime = false; commitSearch(); });
    searchEl.addEventListener('input', function (ev) {
      var raw = searchEl.value;
      clearEl.hidden = !raw.trim();
      if (raw.trim()) loadPinyin();
      if (ime || ev.isComposing) return;
      if (!raw) { commitSearch(); return; }
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(commitSearch, 60);
    });
    searchEl.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ime && !ev.isComposing && ev.keyCode !== 229 && searchTimer) commitSearch();
    });
    clearEl.addEventListener('click', function () {
      searchEl.value = '';
      searchEl.focus();
      commitSearch();
    });

    function bindFilterGroup(btns, dataKey, getCur, setCur, resetVal) {
      btns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var next = Number(btn.dataset[dataKey]);
          var cur = getCur() === next ? resetVal : next;
          setCur(cur);
          btns.forEach(function (b) {
            b.setAttribute('aria-pressed', String(Number(b.dataset[dataKey]) === cur));
          });
          applyFilter();
        });
      });
    }

    bindFilterGroup(catBtns, 'cat', function () { return curCat; }, function (v) { curCat = v; }, CAT_ALL);
    bindFilterGroup(hueBtns, 'hue', function () { return curHue; }, function (v) { curHue = v; }, -1);

    document.addEventListener('keydown', function (ev) {
      if (dlg.open) {
        if (ev.key === 'ArrowLeft') { ev.preventDefault(); stepDlg(-1); }
        else if (ev.key === 'ArrowRight') { ev.preventDefault(); stepDlg(1); }
        return;
      }
      if (ev.key !== 'Enter' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return;
      if (document.querySelector('dialog[open]')) return;
      var a = document.activeElement;
      if (a && a !== document.body && a !== document.documentElement) {
        var tag = a.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' ||
            tag === 'A' || tag === 'SUMMARY' || tag === 'DETAILS' || a.isContentEditable) return;
        if (a.closest && a.closest('a,button,summary,input,textarea,select,[role="button"],[role="link"],[role="tab"],[tabindex]')) return;
      }
      ev.preventDefault();
      searchEl.focus();
      if (searchEl.select) searchEl.select();
    });
  }

  function makeCard(row, listIdx, eager) {
    var art = document.createElement('article');
    art.className = 'em-card';
    art.tabIndex = 0;
    art.dataset.idx = String(listIdx);
    var tagText = curCat === CAT_DAYONE
      ? (row[9] || '')
      : ((curCat === CAT_ALL || curCat === CAT_SPECIAL) ? (data.cats[row[2]] || '') : '');
    var tagHtml = tagText
      ? '<span class="em-tag">' + esc(tagText) + '</span>'
      : '';
    var code = row[8] || '';
    var codeHtml = code
      ? '<button type="button" class="em-code" title="点击复制免费兑换码">' + esc(code) + '</button>'
      : '';
    var sameName = row[1] && row._zl === row._el;
    var enHtml = sameName
      ? ''
      : '<button type="button" class="em-copy em-en" title="点击复制英文名">' + esc(row[1] || '—') + '</button>';
    var row2Html = (enHtml || codeHtml)
      ? '<div class="em-row2">' + enHtml + codeHtml + '</div>'
      : '';
    var imgAttr = eager ? 'fetchpriority="high"' : 'loading="lazy"';
    art.innerHTML =
      '<div class="em-banner" style="background-color:' + esc(row[5]) + '">' +
        '<img src="icons/' + esc(row[6]) + '" alt="' + esc(row[0]) +
          '" width="474" height="96" ' + imgAttr + ' decoding="async">' +
      '</div>' +
      '<div class="em-body">' +
        '<div class="em-row1">' +
          '<button type="button" class="em-copy em-zh" title="点击复制中文名">' + esc(row[0]) + '</button>' +
          tagHtml +
        '</div>' +
        row2Html +
      '</div>';
    return art;
  }

  function appendBatch() {
    if (!gridEl || rendered >= filtered.length) return;
    var end = Math.min(filtered.length, rendered + BATCH);
    var frag = document.createDocumentFragment();
    for (var i = rendered; i < end; i++) {
      frag.appendChild(makeCard(filtered[i], i, i < EAGER_N));
    }
    gridEl.appendChild(frag);
    rendered = end;
    if (sentinelEl) sentinelEl.hidden = rendered >= filtered.length;
  }

  function renderGrid() {
    if (observer) { observer.disconnect(); observer = null; }
    rendered = 0;
    if (!filtered.length) {
      stage.innerHTML =
        '<div class="tool-empty">' +
          '<p>未找到匹配的名片，试试放宽关键词或切换色系与分类。</p>' +
          '<button type="button" class="op" id="em-reset">重置筛选</button>' +
        '</div>';
      var rst = document.getElementById('em-reset');
      if (rst) rst.addEventListener('click', resetAll);
      return;
    }
    var uniqCodes = [];
    if (curCat === CAT_FREE) {
      var seen = Object.create(null);
      for (var i = 0; i < filtered.length; i++) {
        var c = filtered[i][8];
        if (c && !seen[c]) {
          seen[c] = true;
          uniqCodes.push(c);
        }
      }
    }
    var redeemBar = curCat === CAT_FREE && uniqCodes.length
      ? '<div class="em-redeem-acts">' +
          '<button type="button" class="op" id="em-cp-all-codes">复制全部 ' + uniqCodes.length + ' 个兑换码</button>' +
          '<a class="op" href="' + REDEEM_URL + '" target="_blank" rel="noopener">前往 Bungie 兑换</a>' +
        '</div>'
      : '';
    stage.innerHTML = redeemBar + '<div class="em-grid" id="em-grid"></div><div class="em-sentinel" id="em-sentinel"></div>';
    var cpAll = document.getElementById('em-cp-all-codes');
    if (cpAll) {
      cpAll.addEventListener('click', function (ev) {
        copyText(uniqCodes.join('\n'), ev.currentTarget);
      });
    }
    gridEl = document.getElementById('em-grid');
    sentinelEl = document.getElementById('em-sentinel');
    appendBatch();

    if ('IntersectionObserver' in window && sentinelEl) {
      observer = new IntersectionObserver(function (entries) {
        if (entries.some(function (e) { return e.isIntersecting; })) {
          appendBatch();
        }
      }, { rootMargin: '600px 0px' });
      observer.observe(sentinelEl);
    } else {
      while (rendered < filtered.length) appendBatch();
    }
  }

  function syncFilterButtons() {
    catBtns.forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.cat) === curCat)); });
    hueBtns.forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.hue) === curHue)); });
  }

  function validCat(raw) {
    if (raw === 'dayone' || raw === CAT_DAYONE) return CAT_DAYONE;
    if (raw === 'free' || raw === CAT_FREE) return CAT_FREE;
    if (raw === 'special' || raw === CAT_SPECIAL) return CAT_SPECIAL;
    var n = typeof raw === 'number' ? raw : (typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : -1);
    return data && Number.isInteger(n) && n >= 0 && n < data.cats.length ? n : CAT_ALL;
  }

  function validHue(raw) {
    var n = typeof raw === 'number' ? raw : (typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : -1);
    return data && Number.isInteger(n) && n >= 0 && n < data.hues.length ? n : -1;
  }

  function flushSearchTimer() {
    if (!searchTimer) return false;
    clearTimeout(searchTimer);
    searchTimer = 0;
    curQuery = searchEl ? searchEl.value.trim().toLowerCase() : '';
    return true;
  }

  function syncUrl() {
    var p = new URLSearchParams();
    var rawQ = searchEl ? searchEl.value.trim() : curQuery;
    if (rawQ) p.set('q', rawQ);
    if (curCat === CAT_DAYONE) p.set('cat', 'dayone');
    else if (curCat === CAT_FREE) p.set('cat', 'free');
    else if (curCat === CAT_SPECIAL) p.set('cat', 'special');
    else if (curCat >= 0 && data && curCat < data.cats.length) p.set('cat', String(curCat));
    if (curHue >= 0 && data && curHue < data.hues.length) p.set('hue', String(curHue));
    var qs = p.toString();
    var next = location.pathname + (qs ? '?' + qs : '') + location.hash;
    var cur = location.pathname + location.search + location.hash;
    try {
      if (next !== cur || !history.state || history.state.q !== rawQ || history.state.cat !== curCat || history.state.hue !== curHue) {
        history.replaceState({ q: rawQ, cat: curCat, hue: curHue }, '', next);
      }
    } catch {}
  }

  function restoreFromUrl() {
    var sp = new URLSearchParams(location.search);
    var hs = (history.state && typeof history.state === 'object') ? history.state : null;
    var hasParams = sp.has('q') || sp.has('cat') || sp.has('hue');
    var rawQ = hasParams ? (sp.get('q') || '') : (hs && typeof hs.q === 'string' ? hs.q : '');
    curQuery = rawQ.trim().toLowerCase();
    curCat = validCat(hasParams ? sp.get('cat') : hs && hs.cat);
    curHue = validHue(hasParams ? sp.get('hue') : hs && hs.hue);
    if (searchEl) searchEl.value = rawQ;
    if (clearEl) clearEl.hidden = !curQuery;
    syncFilterButtons();
    if (curQuery) loadPinyin();
  }

  function resetAll() {
    curCat = CAT_ALL;
    curHue = -1;
    curQuery = '';
    if (searchEl) searchEl.value = '';
    if (clearEl) clearEl.hidden = true;
    syncFilterButtons();
    applyFilter();
  }

  function applyFilter(skipUrl) {
    flushSearchTimer();
    if (!skipUrl) syncUrl();
    var openHash = dlg.open && curDlgIdx >= 0 && filtered[curDlgIdx] ? filtered[curDlgIdx][7] : null;
    var catCounts = data.cats.map(function () { return 0; });
    var dayoneCount = 0;
    var freeCount = 0;
    var specialCount = 0;
    var baseMatches = [];
    var terms = curQuery ? curQuery.split(/\s+/).filter(Boolean) : null;
    for (var i = 0; i < items.length; i++) {
      var row = items[i];
      if (curHue >= 0 && row[3] !== curHue) continue;
      if (!matchesQuery(row, terms)) continue;
      catCounts[row[2]]++;
      if (row[9]) dayoneCount++;
      if (row[8]) freeCount++;
      if (isSpecialOffer(row)) specialCount++;
      baseMatches.push(row);
    }
    if (curCat === CAT_ALL) {
      filtered = baseMatches;
    } else if (curCat === CAT_DAYONE) {
      var order = data.dayone || [];
      filtered = baseMatches.filter(function (r) { return !!r[9]; }).sort(function (a, b) {
        return order.indexOf(a[9]) - order.indexOf(b[9]);
      });
    } else if (curCat === CAT_FREE) {
      filtered = baseMatches.filter(function (r) { return !!r[8]; });
    } else if (curCat === CAT_SPECIAL) {
      filtered = baseMatches.filter(isSpecialOffer);
    } else {
      filtered = baseMatches.filter(function (r) { return r[2] === curCat; });
    }

    catBtns.forEach(function (b) {
      var cid = Number(b.dataset.cat);
      var cnt = cid === CAT_ALL
        ? baseMatches.length
        : (cid === CAT_DAYONE ? dayoneCount : (cid === CAT_FREE ? freeCount : (cid === CAT_SPECIAL ? specialCount : catCounts[cid])));
      var iEl = b.querySelector('i');
      if (iEl) iEl.textContent = String(cnt);
      b.classList.toggle('is-zero', cid !== CAT_ALL && cnt === 0);
    });

    var isFiltered = curCat !== CAT_ALL || curHue >= 0 || !!curQuery;
    if (countEl) {
      countEl.innerHTML = isFiltered ? '<b>' + filtered.length + '</b> / ' + items.length : '';
    }
    if (resetBtnEl) {
      resetBtnEl.hidden = !isFiltered;
    }
    renderGrid();

    if (openHash != null && dlg.open) {
      var nextIdx = -1;
      for (var j = 0; j < filtered.length; j++) {
        if (filtered[j][7] === openHash) { nextIdx = j; break; }
      }
      if (nextIdx >= 0) {
        curDlgIdx = nextIdx;
        renderDlg();
      } else {
        dlg.close();
      }
    }
  }

  function renderDlg(focusId) {
    if (curDlgIdx < 0 || curDlgIdx >= filtered.length) return;
    var row = filtered[curDlgIdx];
    var catName = data.cats[row[2]] || '';
    var srcHtml = row[4] ? '<p class="em-dlg-src">' + esc(row[4]) + '</p>' : '';
    var code = row[8] || '';
    var codeBtns = code
      ? '<button type="button" class="op em-code-btn" id="em-dlg-code" title="点击复制免费兑换码">' + esc(code) + '</button>' +
        '<a class="op" href="' + REDEEM_URL + '?code=' + encodeURIComponent(code) + '" target="_blank" rel="noopener">前往 Bungie 兑换</a>'
      : '';
    var dayoneHtml = row[9]
      ? '<span class="em-dot">·</span><span>首日：' + esc(row[9]) + '</span>'
      : '';
    dlg.innerHTML =
      '<div class="em-dlg-stage">' +
        '<div class="em-plate' + (simOn ? ' is-sim' : '') + '" id="em-dlg-stage" style="background-color:' + esc(row[5]) + '">' +
          '<img src="icons/' + esc(row[6]) + '" alt="' + esc(row[0]) + '" width="474" height="96">' +
          '<div class="em-sim" aria-hidden="true">' +
            '<div class="em-sim-left">' +
              '<span class="em-sim-name">Starside</span>' +
              '<span class="em-sim-sub">猎人 · 人类</span>' +
            '</div>' +
            '<span class="em-sim-pwr">' +
              '<svg viewBox="0 0 12 12" width="13" height="13"><path d="M6 0 7.6 4.4 12 6 7.6 7.6 6 12 4.4 7.6 0 6 4.4 4.4Z" fill="currentColor"/></svg>' +
              '550' +
            '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="em-dlg-body">' +
        '<div class="em-dlg-head">' +
          '<div class="em-dlg-title">' +
            '<h2>' + esc(row[0]) + '</h2>' +
            '<p class="em-dlg-sub">' +
              '<span>' + esc(row[1]) + '</span>' +
              '<span class="em-dot">·</span>' +
              '<span>' + esc(catName) + '</span>' +
              dayoneHtml +
            '</p>' +
          '</div>' +
          '<button type="button" class="em-dlg-close" id="em-dlg-close" aria-label="关闭">' +
            '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
          '</button>' +
        '</div>' +
        srcHtml +
        '<div class="em-dlg-foot">' +
          '<div class="em-dlg-acts">' +
            '<button type="button" class="toggle" id="em-dlg-sim" aria-pressed="' + String(simOn) + '">游戏名片预览</button>' +
            codeBtns +
          '</div>' +
          '<div class="em-dlg-nav">' +
            '<span>' + (curDlgIdx + 1) + ' / ' + filtered.length + '</span>' +
            '<button type="button" class="op em-ico" id="em-prev" aria-label="上一张">←</button>' +
            '<button type="button" class="op em-ico" id="em-next" aria-label="下一张">→</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    document.getElementById('em-dlg-close').addEventListener('click', function () { dlg.close(); });
    document.getElementById('em-dlg-sim').addEventListener('click', function (ev) {
      simOn = !simOn;
      ev.currentTarget.setAttribute('aria-pressed', String(simOn));
      var st = document.getElementById('em-dlg-stage');
      if (st) st.classList.toggle('is-sim', simOn);
    });
    var dlgCode = document.getElementById('em-dlg-code');
    if (dlgCode && code) {
      dlgCode.addEventListener('click', function (ev) { copyText(code, ev.currentTarget); });
    }
    document.getElementById('em-prev').addEventListener('click', function () { stepDlg(-1, 'em-prev'); });
    document.getElementById('em-next').addEventListener('click', function () { stepDlg(1, 'em-next'); });
    if (focusId) {
      var el = document.getElementById(focusId);
      if (el) el.focus({ preventScroll: true });
    }
  }

  function openDlg(idx) {
    curDlgIdx = idx;
    renderDlg();
    if (!dlg.open) {
      dlg.tabIndex = -1;
      dlg.showModal();
      dlg.focus({ preventScroll: true });
    }
  }

  function stepDlg(delta, focusId) {
    if (!filtered.length) return;
    curDlgIdx = (curDlgIdx + delta + filtered.length) % filtered.length;
    renderDlg(focusId);
  }

  stage.addEventListener('click', function (ev) {
    var copyBtn = ev.target.closest('.em-code, .em-copy');
    if (copyBtn) {
      ev.stopPropagation();
      var card = copyBtn.closest('.em-card');
      var row = filtered[card ? Number(card.dataset.idx) : -1];
      if (!row) return;
      if (copyBtn.classList.contains('em-code')) {
        if (row[8]) copyText(row[8], copyBtn);
      } else {
        copyText(copyBtn.classList.contains('em-zh') ? row[0] : row[1], copyBtn);
      }
      return;
    }
    var c = ev.target.closest('.em-card');
    if (c) openDlg(Number(c.dataset.idx));
  });

  stage.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' || ev.key === ' ') {
      var c = ev.target.closest('.em-card');
      if (c && ev.target === c) {
        ev.preventDefault();
        openDlg(Number(c.dataset.idx));
      }
    }
  });

  var dlgDownOut = false;
  dlg.addEventListener('pointerdown', function (ev) {
    dlgDownOut = ev.target === dlg;
  });
  dlg.addEventListener('click', function (ev) {
    if (dlgDownOut && ev.target === dlg) dlg.close();
    dlgDownOut = false;
  });

  var loader = window.starsideBoot && typeof window.starsideBoot.load === 'function'
    ? window.starsideBoot.load('data.json.gz', ver)
    : Promise.reject(new Error('missing starsideBoot'));

  loader.then(function (payload) {
    data = payload;
    items = payload.items || [];
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      r._zl = (r[0] || '').toLowerCase();
      r._el = (r[1] || '').toLowerCase();
      r._sl = (r[4] || '').toLowerCase();
      r._cl = (r[8] || '').toLowerCase();
      r._dl = (r[9] || '').toLowerCase();
      r._sp = (r[4] || '').indexOf('特别优惠') >= 0;
    }
    buildBar();
    restoreFromUrl();
    applyFilter(true);
    window.addEventListener('pagehide', function () {
      if (flushSearchTimer()) syncUrl();
    });
    window.addEventListener('popstate', function () {
      restoreFromUrl();
      applyFilter(true);
    });
  }, function () {
    stage.innerHTML = '<div class="tool-empty"><p>名片数据加载失败，请刷新重试。</p></div>';
  });
})();
