(function () {
  'use strict';

  var CACHE_KEY = 'd2_ev_cache_v11';
  var XUR_CACHE_KEY = 'd2_xur_cache_v2';
  var API_URL = '../rotation/eververse.json';
  var XUR_API_URL = '../rotation/xur.json';

  var primaryEl = document.getElementById('ev-primary');
  var secondaryEl = document.getElementById('ev-secondary');
  var silverEl = document.getElementById('ev-silver');
  var secSecondaryEl = document.getElementById('ev-sec-secondary');
  var secSilverEl = document.getElementById('ev-sec-silver');
  var cntPrimaryEl = document.getElementById('ev-cnt-primary');
  var cntSecondaryEl = document.getElementById('ev-cnt-secondary');
  var cntSilverEl = document.getElementById('ev-cnt-silver');
  var cntTotalEl = document.getElementById('ev-cnt-total');

  var statusBarEl = document.querySelector('.banner');
  var lblCurEl = document.getElementById('ev-lbl-cur');
  var lblNextEl = document.getElementById('ev-lbl-next');
  var curCycleEl = document.getElementById('ev-cur-cycle');
  var nextResetEl = document.getElementById('ev-next-reset');
  var lastFetchEl = document.getElementById('ev-last-fetch');
  var cycleRuleEl = document.getElementById('ev-cycle-rule');
  var progEl = document.getElementById('ev-prog');
  var progFillEl = document.getElementById('ev-prog-fill');
  var progSpan = null;
  var progStaleMsg = '';
  var evLoadErr = '';
  var xurLoadErr = '';

  var paneEv = document.getElementById('ev-pane-eververse');
  var paneXur = document.getElementById('ev-pane-xur');
  var paneAda = document.getElementById('ev-pane-ada');
  var xurContentEl = document.getElementById('xur-content');
  var xurCntTotalEl = document.getElementById('xur-cnt-total');
  var xurVendorEl = document.getElementById('xur-summary-vendor');
  var adaEl = document.getElementById('ev-ada');
  var cntAdaEl = document.getElementById('ada-cnt-shaders');
  var cntAdaTotalEl = document.getElementById('ada-cnt-total');
  var tabBtns = document.querySelectorAll('.ev-scope .toggle');

  var activeTab = 'eververse';
  var evData = null;
  var xurData = null;
  var hasRenderedEv = false;
  var hasRenderedXur = false;

  var WEEKS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatName(s) {
    if (!s) return '';
    return String(s)
      .replace(/([\u4e00-\u9fa5])([A-Za-z0-9])/g, '$1 $2')
      .replace(/([A-Za-z0-9])([\u4e00-\u9fa5])/g, '$1 $2');
  }

  function toUtc8(isoStr) {
    if (!isoStr) return null;
    var ms = Date.parse(isoStr);
    if (isNaN(ms)) return null;
    return new Date(ms + 8 * 3600e3);
  }

  function formatTime(isoStr) {
    var d = toUtc8(isoStr);
    if (!d) return '--';
    var m = d.getUTCMonth() + 1;
    var day = d.getUTCDate();
    var h = pad(d.getUTCHours());
    var min = pad(d.getUTCMinutes());
    var w = WEEKS[d.getUTCDay()];
    return m + ' 月 ' + day + ' 日 ' + h + ':' + min + ' · ' + w;
  }

  function formatShortTime(isoStr) {
    var d = toUtc8(isoStr);
    if (!d) return '--';
    return (d.getUTCMonth() + 1) + ' 月 ' + d.getUTCDate() + ' 日 ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  }

  function setProgress(startIso, endIso, staleMsg) {
    var s = Date.parse(startIso), e = Date.parse(endIso);
    progSpan = (isNaN(s) || isNaN(e) || e <= s) ? null : [s, e];
    progStaleMsg = staleMsg || '';
    renderProgress();
  }

  function renderProgress() {
    if (!progEl || !progFillEl) return;
    if (statusBarEl) statusBarEl.classList.toggle('is-stale', Boolean(progStaleMsg));
    if (!progSpan) {
      progEl.hidden = true;
      return;
    }
    progEl.hidden = false;
    var p = Math.max(0, Math.min(1, (Date.now() - progSpan[0]) / (progSpan[1] - progSpan[0])));
    var pct = Math.round(p * 100);
    progFillEl.style.width = progStaleMsg ? (pct + '%') : ((p * 100).toFixed(2) + '%');
    progEl.setAttribute('aria-valuenow', String(pct));
    progEl.setAttribute('aria-valuetext', progStaleMsg || ('本轮已过 ' + pct + '%'));
  }

  function currentEvCycleStartMs(nowMs) {
    var d = new Date(nowMs);
    d.setUTCHours(17, 0, 0, 0);
    if (d.getTime() > nowMs) d.setUTCDate(d.getUTCDate() - 1);
    return d.getTime();
  }

  function currentXurWindowMs(nowMs) {
    var d = new Date(nowMs);
    var day = d.getUTCDay();
    var hr = d.getUTCHours();
    d.setUTCHours(17, 0, 0, 0);
    var diff = (day - 5 + 7) % 7;
    if (diff === 0 && hr < 17) diff = 7;
    d.setUTCDate(d.getUTCDate() - diff);
    var start = d.getTime();
    return { start: start, end: start + 4 * 86400e3 };
  }

  function updateStatusBar() {
    var nowMs = Date.now();
    if (lblCurEl) lblCurEl.textContent = activeTab === 'xur' ? '抵达时间' : '本轮刷新';
    if (lblNextEl) lblNextEl.textContent = activeTab === 'xur' ? '离开时间' : '下次刷新';

    function showBarError(err, staleMsg) {
      if (curCycleEl) curCycleEl.textContent = '更新失败';
      if (nextResetEl) nextResetEl.textContent = '--';
      if (lastFetchEl) lastFetchEl.textContent = '--';
      if (cycleRuleEl) {
        cycleRuleEl.textContent = '更新失败 · ' + err;
        cycleRuleEl.title = err;
      }
      setProgress(null, null, staleMsg);
    }

    function applyBar(spec) {
      setProgress(spec.start, spec.end, spec.msg);
      if (!spec.hasData) return;
      if (curCycleEl) curCycleEl.textContent = formatTime(spec.cur);
      if (nextResetEl) nextResetEl.textContent = formatTime(spec.end);
      if (lastFetchEl) lastFetchEl.textContent = formatShortTime(spec.fetch);
      if (cycleRuleEl) {
        cycleRuleEl.textContent = spec.msg || spec.rule;
        cycleRuleEl.title = spec.title || '';
      }
    }

    if (activeTab === 'xur') {
      if (xurLoadErr && !xurData) { showBarError(xurLoadErr, '仄周货更新失败'); return; }
      var xWin = currentXurWindowMs(nowMs);
      var xStale = xurData && xurData.stale && Date.parse(xurData.stale.cycleStart || '') === xWin.start ? xurData.stale : null;
      var xActiveMissed = xurData && nowMs >= xWin.start + 4 * 60e3 && nowMs < xWin.end && Date.parse(xurData.resetAt || '') <= xWin.start;
      var xMsg = xStale ? ('更新失败 · 暂展示上一轮') : (xActiveMissed ? '更新失败 · 暂展示上一轮（本周数据未到）' : '');
      var loc = xurData && xurData.location ? xurData.location + ' · ' : '';
      applyBar({
        hasData: Boolean(xurData),
        start: xurData && xurData.cycleStart,
        end: xurData && xurData.resetAt,
        cur: xurData && (xurData.cycleStart || xurData.updatedAt),
        fetch: xurData && (xurData.updatedAt || xurData.generatedAt),
        msg: xMsg,
        rule: loc + ((xurData && xurData.cycleNote) || '每周六 01:00 抵达 · 周三 01:00 离开'),
        title: xStale && xStale.reason
      });
      return;
    }

    if (activeTab === 'ada') {
      if (evLoadErr && !evData) { showBarError(evLoadErr, '艾达-1 数据更新失败'); return; }
      var adaMeta = (evData && evData.ada) || {};
      var adaStart = adaMeta.cycleStart || (evData && evData.cycleStart);
      var adaEnd = adaMeta.resetAt || (evData && evData.resetAt);
      var adaResetMs = Date.parse(adaEnd || '');
      var adaExpired = !isNaN(adaResetMs) && nowMs >= adaResetMs + 4 * 60e3;
      var adaMsg = adaMeta.error
        ? ('更新失败 · ' + (adaMeta.items && adaMeta.items.length ? '暂展示本轮缓存' : '暂未获取本周着色器'))
        : (adaExpired ? '更新失败 · 暂展示上一轮' : '');
      applyBar({
        hasData: Boolean(evData),
        start: adaStart,
        end: adaEnd,
        cur: adaStart || (evData && evData.updatedAt),
        fetch: evData && evData.updatedAt,
        msg: adaMsg,
        rule: '高塔附属建筑 · ' + (adaMeta.cycleNote || '每周三 01:00 刷新'),
        title: adaMeta.error
      });
      return;
    }

    if (evLoadErr && !evData) { showBarError(evLoadErr, '光尘商店数据更新失败'); return; }
    var evCycleStart = currentEvCycleStartMs(nowMs);
    var evStale = evData && evData.stale && Date.parse(evData.stale.cycleStart || '') === evCycleStart ? evData.stale : null;
    var evResetMs = Date.parse((evData && evData.resetAt) || '');
    var evExpired = !isNaN(evResetMs) && nowMs >= evResetMs + 4 * 60e3;
    var evMsg = evStale ? '更新失败 · 暂展示上一轮（上游尚未刷新）' : (evExpired ? '更新失败 · 暂展示上一轮' : '');
    applyBar({
      hasData: Boolean(evData),
      start: evData && evData.cycleStart,
      end: evData && evData.resetAt,
      cur: evData && (evData.cycleStart || evData.updatedAt),
      fetch: evData && evData.updatedAt,
      msg: evMsg,
      rule: (evData && evData.cycleNote) || '每天 01:00 刷新',
      title: evStale && evStale.reason
    });
  }

  function switchTab(tab, pushHash) {
    activeTab = (tab === 'xur' || tab === 'ada') ? tab : 'eververse';
    document.body.setAttribute('data-vendor', activeTab);
    for (var i = 0; i < tabBtns.length; i++) {
      var btn = tabBtns[i];
      var isOn = btn.getAttribute('data-tab') === activeTab;
      btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    }
    if (paneEv) paneEv.hidden = activeTab !== 'eververse';
    if (paneXur) paneXur.hidden = activeTab !== 'xur';
    if (paneAda) paneAda.hidden = activeTab !== 'ada';
    if (activeTab === 'xur') ensureXur();
    updateStatusBar();
    if (pushHash) {
      try {
        var nextUrl = activeTab === 'eververse' ? location.pathname : ('#' + activeTab);
        history.replaceState(null, '', nextUrl);
      } catch {}
    }
  }

  function shouldShowScreenshot(item) {
    if (!item || !item.screenshot) return false;
    var t = item.type || '';
    if (/机灵|动作|表情|投影|着色器|传送|终结技/.test(t)) return false;
    return true;
  }

  var CURRENCIES = {
    coin: ['../assets/icons/coin.webp', '奇异硬币', 'ev-price coin-price'],
    glimmer: ['../assets/icons/glimmer.webp', '微光', 'ev-price glimmer-price'],
    silver: ['../assets/icons/silver.webp', '银币', 'ev-price silver-price'],
    dust: ['../assets/icons/dust.webp', '光尘', 'ev-price']
  };

  function renderCard(item, isWide, idx) {
    var rawTier = item.tier;
    var tier = (rawTier === 'exotic' || rawTier === 'rare' || rawTier === 'basic') ? rawTier : 'legendary';
    var tierText = tier === 'exotic' ? '异域' : (tier === 'rare' ? '稀有' : (tier === 'basic' ? '基础' : '传说'));
    var cur = CURRENCIES[item.currency] || CURRENCIES.dust;
    var dispName = esc(formatName(item.name));
    var dispType = esc(item.type || '');
    var iconUrl = esc(item.icon || '');
    var shotUrl = esc(item.screenshot || '');
    var imgLoad = idx < 4 ? 'fetchpriority="high"' : (idx < 8 ? '' : 'loading="lazy"');
    var nameCls = tier === 'exotic' ? 'ev-name exo' : 'ev-name';

    var priceText = '-';
    if (item.cost !== null && item.cost !== undefined) {
      priceText = esc(item.cost.toLocaleString());
    }

    var priceHtml = (
      '<span class="' + cur[2] + '">' +
        '<img class="ev-price-ico" src="' + cur[0] + '" alt="' + cur[1] + '" width="13" height="13">' +
        '<span class="ev-price-val">' + priceText + '</span>' +
      '</span>'
    );

    var armAttr = item.xurArmorLabel ? ' data-xur-armor="' + esc(item.xurArmorLabel) + '"' : '';
    var titleHtml = item.armoryHref
      ? '<a class="' + nameCls + ' ev-wpn-link" href="' + esc(item.armoryHref) + '" title="' + dispName + '">' + dispName + '</a>'
      : '<span class="' + nameCls + '" title="' + dispName + '">' + dispName + '</span>';
    var thumbSz = isWide ? '48' : '46';
    var cardContent = (
      '<div class="ev-card-content">' +
        '<div class="ev-thumb ' + tier + '">' +
          '<img src="' + iconUrl + '" alt="' + dispName + '" width="' + thumbSz + '" height="' + thumbSz + '"' + (imgLoad ? ' ' + imgLoad : '') + ' decoding="async">' +
        '</div>' +
        '<div class="ev-body">' +
          titleHtml +
          '<span class="ev-meta">' +
            '<span class="ev-tag ' + tier + '">' + tierText + '</span>' +
            '<i class="ev-sep" aria-hidden="true"></i>' +
            '<span class="ev-type">' + dispType + '</span>' +
          '</span>' +
        '</div>' +
      '</div>'
    );

    if (isWide) {
      return (
        '<article class="ev-card ev-card-wide ' + tier + '"' + armAttr + '>' +
          '<div class="ev-wide-bg">' +
            '<img class="ev-wide-img" src="' + shotUrl + '" alt=""' + (imgLoad ? ' ' + imgLoad : '') + ' decoding="async">' +
          '</div>' +
          '<div class="ev-wide-info">' + cardContent + priceHtml + '</div>' +
        '</article>'
      );
    }

    return '<article class="ev-card ev-card-compact ' + tier + '"' + armAttr + '>' + cardContent + priceHtml + '</article>';
  }

  function orderByWide(list) {
    var wide = [];
    var compact = [];
    list.forEach(function (it) {
      if (shouldShowScreenshot(it)) wide.push(it);
      else compact.push(it);
    });
    return wide.concat(compact);
  }

  function renderData(data) {
    if (!data || !Array.isArray(data.items) || !data.items.length) return;
    evData = data;

    var primary = [];
    var secondary = [];
    var silver = [];

    data.items.forEach(function (item) {
      if (item.group === '主要光尘优惠') {
        primary.push(item);
      } else if (item.group === '其他光尘优惠') {
        secondary.push(item);
      } else if (item.group === '银币新品') {
        silver.push(item);
      }
    });

    if (primaryEl) {
      if (primary.length) {
        var pList = orderByWide(primary);
        primaryEl.innerHTML = pList.map(function (it, i) {
          return renderCard(it, shouldShowScreenshot(it), i);
        }).join('');
      } else {
        primaryEl.innerHTML = '';
      }
    }
    if (secondaryEl) {
      secondaryEl.innerHTML = secondary.length ? secondary.map(function (it, i) {
        return renderCard(it, false, primary.length + i);
      }).join('') : '';
    }
    if (secSecondaryEl) secSecondaryEl.hidden = !secondary.length;
    if (silverEl) {
      if (silver.length) {
        var sList = orderByWide(silver);
        silverEl.innerHTML = sList.map(function (it, idx) {
          return renderCard(it, shouldShowScreenshot(it), primary.length + secondary.length + idx);
        }).join('');
      } else {
        silverEl.innerHTML = '';
      }
    }
    if (secSilverEl) secSilverEl.hidden = !silver.length;

    if (cntPrimaryEl) cntPrimaryEl.textContent = String(primary.length);
    if (cntSecondaryEl) cntSecondaryEl.textContent = String(secondary.length);
    if (cntSilverEl) cntSilverEl.textContent = String(silver.length);
    if (cntTotalEl) cntTotalEl.textContent = String(data.items.length);

    var adaItems = (data.ada && Array.isArray(data.ada.items)) ? data.ada.items : [];
    if (adaEl) {
      if (adaItems.length) {
        adaEl.innerHTML = adaItems.map(function (it, i) {
          return renderCard(it, false, i);
        }).join('');
      } else {
        var adaErr = (data.ada && data.ada.error) ? ('：' + esc(data.ada.error)) : '，请稍后刷新查看。';
        adaEl.innerHTML = '<p class="ev-error">艾达-1（Ada-1）每周着色器数据暂未同步' + adaErr + '</p>';
      }
    }
    if (cntAdaEl) cntAdaEl.textContent = String(adaItems.length);
    if (cntAdaTotalEl) cntAdaTotalEl.textContent = String(adaItems.length);

    updateStatusBar();
    hasRenderedEv = true;
  }

  var xurCalcApi = null;

  function gradeStep(tok) {
    var m = /^T(\d(?:\.\d)?)$/.exec(tok);
    if (m) return +m[1] <= 0.5 ? 1 : (+m[1] <= 1.5 ? 2 : 3);
    return (tok === 'S' || tok === 'A') ? 1 : ((tok === 'B' || tok === 'C') ? 2 : 3);
  }

  function gradeMarks(text, letter) {
    return esc(text).replace(letter ? /^[SABCDEF]$/ : /T\d(?:\.\d)?/g, function (m) {
      return '<b class="tg tg-' + gradeStep(m) + '">' + m + '</b>';
    });
  }

  function renderGradesHtml(grades) {
    if (!Array.isArray(grades) || (!grades[0] && !grades[1])) return '';
    var titleStr = [grades[0] ? 'Aegis ' + grades[0] : '', grades[1] ? '小棒猪 ' + grades[1] : ''].filter(Boolean).join('　');
    return (
      '<div class="xur-grades" title="' + esc(titleStr) + '">' +
        (grades[0] ? '<span class="au-a">' + gradeMarks(grades[0], true) + '</span>' : '') +
        (grades[1] ? '<span class="au-l">' + gradeMarks(grades[1], false) + '</span>' : '') +
      '</div>'
    );
  }

  function plugTitleTip(p, isIntr) {
    if (!p) return '';
    var rec = Number(p.rec || 0);
    var tip = p.name || '';
    if (rec === 3) tip += ' · Aegis + 小棒猪共同推荐';
    else if (rec === 1) tip += ' · Aegis 推荐';
    else if (rec === 2) tip += ' · 小棒猪推荐';
    else if (isIntr) tip += ' · 固有特性';
    if (p.desc) tip += '\n' + p.desc;
    return tip;
  }

  function plugHaloCls(rec) {
    var r = Number(rec || 0);
    return r === 3 ? ' by-al' : (r === 1 ? ' by-a' : (r === 2 ? ' by-l' : ''));
  }

  function renderPlugNode(p, isIntr) {
    if (!p) return '';
    var byCls = plugHaloCls(p.rec);
    var intrCls = isIntr ? ' is-intr' : '';
    var icoHtml = p.icon
      ? '<span class="ico"><img src="' + esc(p.icon) + '" alt="" width="22" height="22" loading="lazy" decoding="async"></span>'
      : '';
    return (
      '<span class="r-plug xur-exo-plug' + intrCls + byCls + '" title="' + esc(plugTitleTip(p, isIntr)) + '">' +
        icoHtml +
        '<span class="nm">' + esc(p.name) + '</span>' +
      '</span>'
    );
  }

  function renderSlotPlug(p) {
    if (!p) return '';
    var byCls = plugHaloCls(p.rec);
    var icoHtml = p.icon
      ? '<span class="ico"><img src="' + esc(p.icon) + '" alt="" width="22" height="22" loading="lazy" decoding="async"></span>'
      : '';
    return (
      '<div class="r-plug' + byCls + '" title="' + esc(plugTitleTip(p, false)) + '">' +
        icoHtml +
        esc(p.name) +
      '</div>'
    );
  }

  function renderXurExoticWeapon(it) {
    var dispName = esc(formatName(it.name));
    var dispType = esc(it.type || '异域武器');
    var rollTag = it.rolled ? '异域 · 本周随机 Perk' : '异域';
    var costVal = it.cost && it.cost.n ? esc(it.cost.n) : '-';
    var chips = [];
    if (it.intr) chips.push(renderPlugNode(it.intr, true));
    (it.plugs || []).forEach(function (p) {
      chips.push(renderPlugNode(p, false));
    });
    var shotHtml = it.screenshot
      ? '<div class="ev-wide-bg"><img class="ev-wide-img" src="' + esc(it.screenshot) + '" alt="" loading="lazy" decoding="async"></div>'
      : '';
    var gradesHtml = renderGradesHtml(it.grades);

    return (
      '<article class="ev-card ev-card-wide ev-card-exo-wpn exotic">' +
        shotHtml +
        '<div class="ev-wide-info">' +
          '<div class="ev-card-content">' +
            '<div class="ev-thumb exotic">' +
              '<img src="' + esc(it.icon) + '" alt="' + dispName + '" width="48" height="48" loading="lazy" decoding="async">' +
            '</div>' +
            '<div class="ev-body">' +
              (it.hash
                ? '<a class="ev-name exo ev-wpn-link" href="../weapons/index.html?w=' + encodeURIComponent(it.hash) + '" title="' + dispName + '">' + dispName + '</a>'
                : '<span class="ev-name exo" title="' + dispName + '">' + dispName + '</span>') +
              '<span class="ev-meta">' +
                '<span class="ev-tag exotic">' + rollTag + '</span>' +
                '<i class="ev-sep" aria-hidden="true"></i>' +
                '<span class="ev-type">' + dispType + '</span>' +
              '</span>' +
              gradesHtml +
            '</div>' +
          '</div>' +
          (chips.length ? '<div class="xur-perk-strip">' + chips.join('') + '</div>' : '') +
          '<span class="ev-price coin-price">' +
            '<img class="ev-price-ico" src="../assets/icons/coin.webp" alt="奇异硬币" width="13" height="13">' +
            '<span class="ev-price-val">' + costVal + '</span>' +
          '</span>' +
        '</div>' +
      '</article>'
    );
  }

  function findColOps(cols, names) {
    if (!Array.isArray(cols)) return [];
    var out = [];
    for (var i = 0; i < cols.length; i++) {
      if (names.indexOf(cols[i].lb) !== -1 && Array.isArray(cols[i].ops)) {
        out = out.concat(cols[i].ops);
      }
    }
    return out;
  }

  function renderSlotCell(ops) {
    if (!ops || !ops.length) {
      return '<div class="r-cell r-mid r-slot"><div class="r-plug-none">无</div></div>';
    }
    return (
      '<div class="r-cell r-mid r-slot">' +
        ops.map(renderSlotPlug).join('') +
      '</div>'
    );
  }

  function renderXurLegendaryWeapons(weapons) {
    if (!weapons.length) return '';
    var rowsHtml = weapons.map(function (w) {
      var dispName = esc(formatName(w.name));
      var shortFrame = (w.intr && w.intr.name) ? w.intr.name.replace(/框架$/, '') : '';
      var subLabel = esc(w.type || '武器') + (shortFrame ? ' · ' + esc(shortFrame) : '');
      var gradesHtml = renderGradesHtml(w.grades);

      var cBarrel = findColOps(w.cols, ['枪管', '刀片', '发射器枪管', '把手', '瞄准镜', '弓弦', '导轨']);
      var cMag = findColOps(w.cols, ['弹匣', '电池', '刀剑格', '箭矢', '弩弹']);
      var cPerk1 = findColOps(w.cols, ['特性1']);
      var cPerk2 = findColOps(w.cols, ['特性2']);
      var cOrigin = findColOps(w.cols, ['起源特性', '枪托', '握把']);

      var mwInner = '<div class="r-plug-none">无</div>';
      if (w.mw && w.mw.stat) {
        var mwRec = w.mw.rec ? ' by-a' : '';
        var mwTip = w.mw.stat + (w.mw.rec ? ' · Aegis 推荐大师杰作' : '');
        var mwIco = w.mw.icon
          ? '<span class="ico"><img src="' + esc(w.mw.icon) + '" alt="" width="22" height="22" loading="lazy" decoding="async"></span>'
          : '';
        mwInner = '<div class="r-plug r-mwp' + mwRec + '" title="' + esc(mwTip) + '">' + mwIco + esc(w.mw.stat) + '</div>';
      }

      return (
        '<article class="rec r-weapon xur-r-weapon">' +
          '<div class="r-cell r-id xur-r-id">' +
            '<img src="' + esc(w.icon) + '" alt="' + dispName + '" width="48" height="48" loading="lazy" decoding="async">' +
            '<div class="r-nm">' +
              (w.hash
                ? '<a class="ev-wpn-link" href="../weapons/index.html?w=' + encodeURIComponent(w.hash) + '">' + dispName + '</a>'
                : dispName) +
            '</div>' +
            '<div class="x-mini">' +
              '<div>' + subLabel + '</div>' +
            '</div>' +
            gradesHtml +
          '</div>' +
          renderSlotCell(cBarrel) +
          renderSlotCell(cMag) +
          renderSlotCell(cPerk1) +
          renderSlotCell(cPerk2) +
          renderSlotCell(cOrigin) +
          '<div class="r-cell r-mid r-slot">' + mwInner + '</div>' +
        '</article>'
      );
    }).join('');

    var costVal = (weapons[0] && weapons[0].cost && weapons[0].cost.n) ? esc(weapons[0].cost.n) : '17';

    return (
      '<section class="block" id="xur-sec-leg-wpn">' +
        '<h2 class="sect-label"><span>传说武器</span><span class="ev-section-count">' +
          '<span class="xur-halo-legend">' +
            '<span class="halo-key"><i class="by-a"></i>Aegis</span>' +
            '<span class="halo-key"><i class="by-l"></i>小棒猪</span>' +
            '<span class="halo-key"><i class="by-al"></i>双推</span>' +
          '</span>' +
          '<i class="ev-sep" aria-hidden="true"></i>' +
          '每把 <img class="ev-sect-ico" src="../assets/icons/coin.webp" alt="" width="14" height="14"><b>' + costVal + '</b> · 共 <b>' + weapons.length + '</b> 把' +
        '</span></h2>' +
        '<div class="r-head xur-r-weapon">' +
          '<div class="c">武器</div>' +
          '<div class="c">枪管</div>' +
          '<div class="c">弹匣</div>' +
          '<div class="c">Perk 1</div>' +
          '<div class="c">Perk 2</div>' +
          '<div class="c">起源特性</div>' +
          '<div class="c">大师杰作</div>' +
        '</div>' +
        rowsHtml +
      '</section>'
    );
  }

  function renderXurLegendaryArmor(armors, setName) {
    if (!armors.length) return '';
    var slotOrder = ['头盔', '臂铠', '胸甲', '腿甲', '泰坦印记', '猎人披风', '术士臂环'];
    var classes = ['泰坦', '猎人', '术士'];
    var costVal = armors[0].cost && armors[0].cost.n ? esc(armors[0].cost.n) : '29';

    var rowsHtml = classes.map(function (cls) {
      var pieces = armors.filter(function (a) { return a.cls === cls; });
      pieces.sort(function (a, b) {
        return slotOrder.indexOf(a.type) - slotOrder.indexOf(b.type);
      });
      var cells = pieces.map(function (p) {
        var shortTy = p.type.replace(/泰坦|猎人|术士/, '');
        var armLabel = cls + ' · ' + formatName(p.name) + '（' + shortTy + '）';
        return (
          '<div class="xur-armor-piece" data-xur-armor="' + esc(armLabel) + '" title="点击在护甲属性推算器中推算该护甲">' +
            '<div class="ev-thumb legendary">' +
              '<img src="' + esc(p.icon) + '" alt="' + esc(p.name) + '" width="36" height="36" decoding="async">' +
            '</div>' +
            '<div class="xur-armor-piece-info">' +
              '<span class="xur-armor-piece-name" title="' + esc(p.name) + '">' + esc(p.name) + '</span>' +
              '<span class="xur-armor-piece-ty">' + esc(shortTy) + '</span>' +
            '</div>' +
          '</div>'
        );
      }).join('');
      return (
        '<div class="xur-armor-row">' +
          '<span class="xur-armor-cls">' + cls + '</span>' +
          cells +
        '</div>'
      );
    }).join('');

    return (
      '<section class="block" id="xur-sec-leg-armor">' +
        '<h2 class="sect-label"><span>传说护甲 · ' + esc(setName || '套装') + '</span><span class="ev-section-count">每件 <img class="ev-sect-ico" src="../assets/icons/coin.webp" alt="" width="14" height="14"><b>' + costVal + '</b> · 共 <b>' + armors.length + '</b> 件 · 点击部位可推算属性</span></h2>' +
        '<div class="xur-armor-box">' +
          '<div class="xur-armor-rows">' + rowsHtml + '</div>' +
        '</div>' +
      '</section>'
    );
  }

  function toEvItem(it, useWide) {
    var tier = it.tier === '异域' ? 'exotic' : (it.tier === '稀有' ? 'rare' : (it.tier === '基础' ? 'basic' : 'legendary'));
    var tyLabel = (it.cls && it.cls !== '通用' ? it.cls + ' · ' : '') + (it.type || '物品');
    return {
      name: it.name,
      type: tyLabel,
      tier: tier,
      cost: it.cost ? it.cost.n : null,
      currency: 'coin',
      icon: it.icon,
      screenshot: useWide ? it.screenshot : null,
      armoryHref: (it.hash && it.group === '异域护甲') ? ('../weapons/index.html?s=armor&w=' + encodeURIComponent(it.hash)) : ''
    };
  }

  function renderXurCalcSection(allExoArmors) {
    var list = Array.isArray(allExoArmors) ? allExoArmors : [];
    var pickChips = list.map(function (it, idx) {
      var lbl = (it.cls ? it.cls + ' · ' : '') + formatName(it.name);
      return (
        '<button type="button" class="toggle xur-rng-pick' + (idx === 0 ? ' is-on' : '') + '" aria-pressed="' + (idx === 0 ? 'true' : 'false') + '" data-xur-armor="' + esc(lbl) + '">' +
          '<img src="' + esc(it.icon) + '" alt="" width="20" height="20" decoding="async">' +
          '<span>' + esc(lbl) + '</span>' +
        '</button>'
      );
    }).join('');
    return (
      '<section class="block" id="xur-sec-rng">' +
        '<h2 class="sect-label"><span>仄护甲属性推算器（机灵模组聚焦预测）</span><span class="ev-section-count"><a class="op is-quiet is-sm" href="../armor-rng/index.html">查看 23 列权重矩阵与完整原理</a></span></h2>' +
        (pickChips ? '<div class="xur-rng-picks"><span class="xur-rng-picks-lbl">本周在售异域护甲：</span>' + pickChips + '</div>' : '') +
        '<div class="armor-calc" id="xur-armor-calc"></div>' +
      '</section>'
    );
  }

  function renderXurData(data) {
    if (!data || !Array.isArray(data.items) || !data.items.length || !xurContentEl) return;
    xurData = data;

    var titanArmor = [];
    var hunterArmor = [];
    var warlockArmor = [];
    var classExotics = [];
    var exoticWpns = [];
    var catalysts = [];
    var legWpns = [];
    var legArmors = [];
    var materials = [];

    data.items.forEach(function (it) {
      if (it.group === '异域护甲') {
        if (it.cls === '泰坦') titanArmor.push(it);
        else if (it.cls === '猎人') hunterArmor.push(it);
        else if (it.cls === '术士') warlockArmor.push(it);
      } else if (it.group === '职业金') {
        classExotics.push(it);
      } else if (it.group === '异域武器') {
        exoticWpns.push(it);
      } else if (it.group === '异域武器催化') {
        catalysts.push(it);
      } else if (it.group === '传说武器') {
        legWpns.push(it);
      } else if (it.group === '传说护甲') {
        legArmors.push(it);
      } else if (it.group === '材料') {
        materials.push(it);
      }
    });

    var blocks = [];

    function pushCoinSection(id, title, list, unitSuffix, gridCls, renderItem) {
      if (!list.length) return;
      blocks.push(
        '<section class="block" id="' + id + '">' +
          '<h2 class="sect-label"><span>' + title + '</span><span class="ev-section-count"><img class="ev-sect-ico" src="../assets/icons/coin.webp" alt="" width="14" height="14"><b>' + list.length + '</b> ' + unitSuffix + '</span></h2>' +
          '<div class="' + gridCls + '">' + list.map(renderItem).join('') + '</div>' +
        '</section>'
      );
    }

    function pushArmorSection(id, title, list) {
      pushCoinSection(id, title, list, '件 · 奇异硬币 · 点击卡片可推算属性', 'ev-grid', function (it, i) {
        var mapped = toEvItem(it, Boolean(it.screenshot));
        mapped.xurArmorLabel = (it.cls ? it.cls + ' · ' : '') + formatName(it.name);
        return renderCard(mapped, Boolean(mapped.screenshot), i);
      });
    }

    pushArmorSection('xur-sec-titan', '泰坦 · 异域护甲', titanArmor);
    pushArmorSection('xur-sec-hunter', '猎人 · 异域护甲', hunterArmor);
    pushArmorSection('xur-sec-warlock', '术士 · 异域护甲', warlockArmor);

    var allExoArmors = titanArmor.concat(hunterArmor, warlockArmor);
    if (allExoArmors.length || legArmors.length) {
      blocks.push(renderXurCalcSection(allExoArmors));
    }

    pushCoinSection('xur-sec-class-exo', '异域职业物品', classExotics, '件 · 奇异硬币', 'ev-grid-3', function (it, i) {
      return renderCard(toEvItem(it, false), false, i);
    });
    pushCoinSection('xur-sec-exo-wpn', '异域武器', exoticWpns, '把 · 奇异硬币', 'ev-grid', renderXurExoticWeapon);
    pushCoinSection('xur-sec-cat', '异域武器催化', catalysts, '件 · 奇异硬币', 'ev-grid', function (it, i) {
      var mapped = toEvItem(it, false);
      mapped.type = '异域催化';
      return renderCard(mapped, false, i);
    });

    if (legWpns.length) {
      blocks.push(renderXurLegendaryWeapons(legWpns));
    }

    if (legArmors.length) {
      blocks.push(renderXurLegendaryArmor(legArmors, data.armorSetName));
    }

    pushCoinSection('xur-sec-mat', '奇异材料与记忆水晶', materials, '项 · 奇异硬币', 'ev-grid', function (it, i) {
      return renderCard(toEvItem(it, false), false, i);
    });

    xurContentEl.innerHTML = blocks.join('');
    xurCalcApi = null;
    mountXurCalc(data);
    if (xurCntTotalEl) xurCntTotalEl.textContent = String(data.items.length);
    if (xurVendorEl && data.location) {
      xurVendorEl.textContent = '九之使者 · 仄（Xûr） · ' + data.location;
    }
    updateStatusBar();
    hasRenderedXur = true;
  }

  function mountXurCalc(data) {
    var xurCalcHost = document.getElementById('xur-armor-calc');
    if (!xurCalcHost || xurCalcApi) return;
    if (!xurRng) {
      if (xurAssetsErr) renderXurCalcError(xurAssetsErr);
      return;
    }
    var initLabel = '';
    if (data && Array.isArray(data.items)) {
      var allExoArmors = data.items.filter(function (it) { return it.group === '异域护甲'; });
      var hasLegArmor = data.items.some(function (it) { return it.group === '传说护甲'; });
      if (!allExoArmors.length && !hasLegArmor) return;
      var firstPick = xurContentEl.querySelector('.xur-rng-pick.is-on');
      var firstArmor = allExoArmors[0];
      initLabel = firstPick
        ? (firstPick.getAttribute('data-xur-armor') || '')
        : (firstArmor ? ((firstArmor.cls ? firstArmor.cls + ' · ' : '') + formatName(firstArmor.name)) : '');
    }
    xurCalcApi = xurRng.mount(xurCalcHost, { itemName: initLabel });
    if (!xurContentEl.dataset.rngBound) {
      xurContentEl.dataset.rngBound = '1';
      xurContentEl.addEventListener('click', function (ev) {
        if (ev.target.closest && ev.target.closest('a')) return;
        var target = ev.target.closest && ev.target.closest('[data-xur-armor]');
        if (!target) return;
        var label = target.getAttribute('data-xur-armor') || '';
        var picks = xurContentEl.querySelectorAll('[data-xur-armor]');
        for (var i = 0; i < picks.length; i++) {
          var isOn = picks[i].getAttribute('data-xur-armor') === label;
          picks[i].classList.toggle('is-on', isOn);
          if (picks[i].classList.contains('toggle')) {
            picks[i].setAttribute('aria-pressed', isOn ? 'true' : 'false');
          }
        }
        if (xurCalcApi && xurCalcApi.setItemName) xurCalcApi.setItemName(label);
        if (!target.classList.contains('xur-rng-pick')) {
          var sec = document.getElementById('xur-sec-rng');
          if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    }
  }

  function renderError(msg) {
    evLoadErr = msg || '载入失败';
    updateStatusBar();
    var html = '<p class="ev-error">光尘商店轮换数据载入失败：' + esc(msg) + '</p>';
    if (primaryEl) primaryEl.innerHTML = html;
    if (secondaryEl) secondaryEl.innerHTML = '';
    if (silverEl) silverEl.innerHTML = '';
    if (secSecondaryEl) secSecondaryEl.hidden = true;
    if (secSilverEl) secSilverEl.hidden = true;
    if (adaEl) adaEl.innerHTML = '<p class="ev-error">艾达-1（Ada-1）每周着色器数据载入失败：' + esc(msg) + '</p>';
  }

  function renderXurError(msg) {
    xurLoadErr = msg || '载入失败';
    updateStatusBar();
    if (xurContentEl) {
      xurContentEl.innerHTML =
        '<p class="ev-error">仄（Xûr）周货数据载入失败：' + esc(msg) + '</p>' +
        renderXurCalcSection([]);
      xurCalcApi = null;
      mountXurCalc(null);
    }
  }

  function isValidPayload(data) {
    return Boolean(data && Array.isArray(data.items) && data.items.length > 0);
  }

  // 命运 2 每日重置为北京时间（UTC+8）凌晨 01:00（17:00 UTC）。
  // 云函数定时器按 UTC+8 在每天 01:03 / 01:10 / 02:03、仄周六 01:03 / 02:03 / 03:03 启动，
  // 抓取并上传静态托管耗时约 15～30 秒，因此前端在 01:04 / 01:11 / 02:04（仄 02:04 / 03:04）切换期望版本，
  // 避免同步尚未完成时提前用新 ?v= 请求把旧文件缓进浏览器或 CDN。
  function latestExpectedSyncMs(kind) {
    var now = Date.now();
    var bjt = new Date(now + 8 * 3600e3);
    var y = bjt.getUTCFullYear();
    var m = bjt.getUTCMonth();
    var d = bjt.getUTCDate();
    var w = bjt.getUTCDay();
    var mins = bjt.getUTCHours() * 60 + bjt.getUTCMinutes();
    if (kind === 'xur') {
      var daysBack = (w - 6 + 7) % 7;
      if (daysBack === 0 && mins < 64) daysBack = 7;
      if (daysBack > 0) return Date.UTC(y, m, d - daysBack, 3, 3, 0) - 8 * 3600e3;
      if (mins >= 184) return Date.UTC(y, m, d, 3, 3, 0) - 8 * 3600e3;
      if (mins >= 124) return Date.UTC(y, m, d, 2, 3, 0) - 8 * 3600e3;
      return Date.UTC(y, m, d, 1, 3, 0) - 8 * 3600e3;
    }
    if (mins < 64) {
      return Date.UTC(y, m, d - 1, 2, 3, 0) - 8 * 3600e3;
    }
    if (mins >= 124) return Date.UTC(y, m, d, 2, 3, 0) - 8 * 3600e3;
    if (mins >= 71) return Date.UTC(y, m, d, 1, 10, 0) - 8 * 3600e3;
    return Date.UTC(y, m, d, 1, 3, 0) - 8 * 3600e3;
  }

  function fetchCloudJson(cloudUrl, kind, cacheKey, onRender, cached, onErr) {
    // 查询串按最近一档已完成同步的时刻取值：过了 01:04 / 01:11 / 02:04 才换新 URL，不吃到同步完成前那份缓存。
    // 静态托管自带 Cache-Control: public, max-age=300, s-maxage=600，5 分钟内由浏览器 HTTP 缓存兜底，
    // 5 分钟后自动向 CDN 校验，兼顾重试触发器与管理台手动「同步商店」后的及时更新。
    fetch(cloudUrl + '?v=' + latestExpectedSyncMs(kind)).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      if (!isValidPayload(data)) throw new Error('返回的条目为空');
      if (kind === 'eververse') evLoadErr = '';
      else xurLoadErr = '';
      try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch {}
      var needRender = !isValidPayload(cached) ||
        data.updatedAt !== cached.updatedAt ||
        Boolean(data.stale) !== Boolean(cached.stale) ||
        (data.stale && cached.stale && data.stale.at !== cached.stale.at) ||
        (kind === 'eververse' && (!cached.ada || !Array.isArray(cached.ada.items) || Boolean(data.ada && data.ada.error) !== Boolean(cached.ada && cached.ada.error)));
      if (needRender) onRender(data);
    }).catch(function (err) {
      if (onErr) onErr(err);
    });
  }

  var xurRequested = false;
  var xurAssetLoads = {};
  var xurRng = null;
  var xurAssetsErr = '';

  // 单个资源失败时，重试仍需等待另一项尚未完成的请求。
  function loadXurAsset(tag, url) {
    if (xurAssetLoads[url]) return xurAssetLoads[url];
    var style = tag === 'link';
    xurAssetLoads[url] = new Promise(function (resolve, reject) {
      var el = document.createElement(tag);
      if (style) {
        el.rel = 'stylesheet';
        el.href = url;
      } else {
        el.src = url;
      }
      el.onload = function () { resolve(); };
      el.onerror = function () {
        if (el.parentNode) el.parentNode.removeChild(el);
        delete xurAssetLoads[url];
        reject(new Error((style ? '样式' : '脚本') + '载入失败：' + url));
      };
      document.head.appendChild(el);
    });
    return xurAssetLoads[url];
  }

  function renderXurCalcError(msg) {
    var host = document.getElementById('xur-armor-calc');
    if (!host) return;
    host.innerHTML =
      '<div class="ev-error">' +
      '<p>护甲属性推算组件载入失败：' + esc(msg || '载入失败') + '</p>' +
      '<button type="button" class="op" data-xur-retry>重试</button>' +
      '</div>';
    var retryBtn = host.querySelector('[data-xur-retry]');
    if (retryBtn) {
      retryBtn.addEventListener('click', function () {
        retryBtn.disabled = true;
        void loadXurAssets();
      });
    }
  }

  function loadXurAssets() {
    xurAssetsErr = '';
    return Promise.all([
      loadXurAsset('link', '../armor-rng/style.css'),
      window.ArmorRng || loadXurAsset('script', '../assets/armor-rng.js')
    ]).then(function () {
      xurRng = window.ArmorRng;
      mountXurCalc(xurData);
    }).catch(function (err) {
      xurAssetsErr = err && err.message ? err.message : String(err);
      console.error(err);
      renderXurCalcError(xurAssetsErr);
    });
  }

  function ensureXur() {
    if (xurRequested) return;
    xurRequested = true;
    var cachedXur = null;
    try { cachedXur = JSON.parse(localStorage.getItem(XUR_CACHE_KEY)); } catch {}
    if (!hasRenderedXur && isValidPayload(cachedXur)) renderXurData(cachedXur);
    void loadXurAssets();
    fetchCloudJson(XUR_API_URL, 'xur', XUR_CACHE_KEY, renderXurData, cachedXur, function (err) {
      xurRequested = false;
      if (!hasRenderedXur) renderXurError(err && err.message ? err.message : String(err));
    });
  }

  function init() {
    for (var i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', function () {
        switchTab(this.getAttribute('data-tab'), true);
      });
    }

    if (location.hash === '#xur' || /[?&]tab=xur/.test(location.search)) {
      switchTab('xur', false);
    } else if (location.hash === '#ada' || /[?&]tab=ada/.test(location.search)) {
      switchTab('ada', false);
    } else {
      document.body.setAttribute('data-vendor', 'eververse');
    }

    window.addEventListener('hashchange', function () {
      if (location.hash === '#xur') switchTab('xur', false);
      else if (location.hash === '#ada') switchTab('ada', false);
      else if (location.hash === '#eververse' || !location.hash) switchTab('eververse', false);
    });

    var cachedEv = null;
    try { cachedEv = JSON.parse(localStorage.getItem(CACHE_KEY)); } catch {}

    if (isValidPayload(cachedEv)) renderData(cachedEv);

    fetchCloudJson(API_URL, 'eververse', CACHE_KEY, renderData, cachedEv, function (err) {
      if (!hasRenderedEv) renderError(err && err.message ? err.message : String(err));
    });
    setInterval(updateStatusBar, 30000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
