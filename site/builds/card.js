(function () {
  'use strict';

  var BRANCH_SLUG = {
    '电弧': 'arc',
    '烈日': 'solar',
    '虚空': 'void',
    '冰影': 'stasis',
    '缚丝': 'strand',
    '棱镜': 'prismatic'
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function iconTag(icons, idx, size, prefix, eager, budget) {
    if (idx == null || idx < 0 || !icons || !icons[idx]) return '';
    var inBudget = budget ? budget.left > 0 : !!eager;
    if (budget && inBudget) budget.left--;
    var hint = inBudget ? (eager ? 'fetchpriority="high" ' : '') : 'loading="lazy" ';
    return '<img src="' + esc(prefix + icons[idx]) + '" alt="" width="' + size +
      '" height="' + size + '" ' + hint + 'decoding="async">';
  }

  function coreNodeHtml(b, icons, prefix, eager, budget) {
    var cores = b.core || [];
    if (!cores.length) return '<span class="node"></span>';
    if (cores.length === 1) {
      return '<span class="node">' + iconTag(icons, cores[0], 64, prefix, eager, budget) + '</span>';
    }
    var tile = 29;
    var imgs = '';
    for (var i = 0; i < cores.length; i++) {
      imgs += iconTag(icons, cores[i], tile, prefix, eager, budget);
    }
    return '<span class="node"><span class="core-mosaic" style="--sz:64px;--tile:' +
      tile + 'px">' + imgs + '</span></span>';
  }

  function clsIconHtml(cls, catalog, prefix) {
    var icons = catalog.icons || [];
    var clsIcons = catalog.clsIcons || {};
    var classes = catalog.classes || ['猎人', '泰坦', '术士'];
    if (clsIcons[cls] != null) {
      return iconTag(icons, clsIcons[cls], 16, prefix, false);
    }
    var tri = '';
    for (var i = 0; i < classes.length; i++) {
      tri += iconTag(icons, clsIcons[classes[i]], 13, prefix, false);
    }
    return '<span class="cls-tri">' + tri + '</span>';
  }

  function cardTagsHtml(scenes, tags) {
    var roles = '';
    var sc = '';
    var i, t, rk;
    for (i = 0; i < (tags || []).length; i++) {
      t = tags[i];
      rk = t.indexOf('输出') !== -1 ? 'dps' : (t.indexOf('机制') !== -1 ? 'mech' : 'util');
      roles += '<i class="role" data-rk="' + rk + '">' + esc(t) + '</i>';
    }
    for (i = 0; i < (scenes || []).length; i++) {
      sc += '<i class="sc">' + esc(scenes[i]) + '</i>';
    }
    return '<span class="tags">' + roles + sc + '</span>';
  }

  function stripHtml(strip, icons, prefix, budget) {
    var cells = '';
    var list = strip || [];
    var n = Math.min(list.length, 3);
    for (var i = 0; i < n; i++) {
      var item = list[i];
      var icIdx = item[0];
      var name = item[1];
      var token = item[2];
      var cls = item[3];
      var ic = (icIdx != null && icIdx >= 0 && icons && icons[icIdx])
        ? '<span class="pv-ic">' + iconTag(icons, icIdx, 24, prefix, false, budget) + '</span>'
        : '';
      var nm = token
        ? '<span class="' + esc(token) + '">' + esc(name) + '</span>'
        : esc(name);
      cells += '<span class="pv-it' + (cls ? ' ' + esc(cls) : '') + '">' +
        ic + '<span class="pv-nm">' + nm + '</span></span>';
    }
    for (var j = n; j < 3; j++) {
      cells += '<span class="pv-it pv-empty" aria-hidden="true"></span>';
    }
    return '<div class="card-strip">' + cells + '</div>';
  }

  function stagesHtml(stages, icons, prefix, budget) {
    var out = '';
    var list = stages || [];
    for (var i = 0; i < list.length; i++) {
      var st = list[i];
      var brSlug = st[0];
      var coreIdx = st[1];
      var title = st[2];
      var badge = st[3];
      var gear = st[4] || [];
      var rBadge = '';
      if (badge) {
        if (badge[0]) {
          rBadge = '<em class="st-role" data-rk="' + esc(badge[0]) + '">' + esc(badge[2]) + '</em>';
        } else if (badge[1]) {
          rBadge = '<em class="st-role ' + esc(badge[1]) + '">' + esc(badge[2]) + '</em>';
        } else {
          rBadge = '<em class="st-role">' + esc(badge[2]) + '</em>';
        }
      }
      var gearParts = [];
      for (var g = 0; g < gear.length && g < 3; g++) {
        gearParts.push('<span class="' + esc(gear[g][0]) + '">' + esc(gear[g][1]) + '</span>');
      }
      var gearHtml = gearParts.length
        ? '<span class="st-gear">' + gearParts.join('<i class="st-sep">·</i>') + '</span>'
        : '';
      out += '<div class="st-row b-' + esc(brSlug) + '"><i class="st-idx">0' + (i + 1) + '</i>' +
        iconTag(icons, coreIdx, 22, prefix, false, budget) +
        '<span class="st-nm">' + esc(title) + '</span>' + rBadge + gearHtml + '</div>';
    }
    return '<div class="set-stages">' + out + '</div>';
  }

  function cardHtml(b, catalog, opts) {
    opts = opts || {};
    var prefix = opts.prefix != null ? opts.prefix : '../';
    var hrefPrefix = opts.hrefPrefix != null ? opts.hrefPrefix : '';
    var budget = opts.iconBudget || null;
    var eager = budget ? true : !!opts.eager;
    var icons = catalog.icons || [];
    var brSlug = BRANCH_SLUG[b.br] || b.br;
    var isSet = b.set > 0;
    var more = '';
    if (isSet && b.set > 3) {
      more = '<span class="set-more">+' + (b.set - 3) + (b.cls === '多职业' ? ' 套' : ' 套阶段') + '</span>';
    }
    var say = (b.d ? '<p title="' + esc(b.d) + '">' + esc(b.d) + '</p>' : '') +
      (b.v ? '<span class="verdict" title="' + esc(b.v) + '"><b>审核意见</b>' + esc(b.v) + '</span>' : '');
    var byHtml = '';
    var authors = b.by || [];
    for (var i = 0; i < authors.length; i++) {
      byHtml += '<span class="who"><span class="nm">' + esc(authors[i]) + '</span></span>';
    }
    var likeSeason = b.s || catalog.season || '';
    var likeAttr = likeSeason ? ' data-like="' + esc(likeSeason + '_' + b.slug) + '"' : '';
    var tagAttr = (b.tag && b.tag.length) ? ' data-tag="' + esc(b.tag.join('\t')) + '"' : '';
    var qAttr = (b.q && b.q.length) ? ' data-q="' + esc(b.q.join('\t')) + '"' : '';
    var coreHtml = coreNodeHtml(b, icons, prefix, eager, budget);
    var bodyPreview = isSet
      ? stagesHtml(b.st, icons, prefix, budget)
      : stripHtml(b.strip, icons, prefix, budget);

    var hiddenAttr = (opts.hideBy && authors.indexOf(opts.hideBy) !== -1) ? ' hidden' : '';
    return '<li class="b-' + esc(brSlug) +
      '" data-branch="' + esc(b.br) +
      '" data-scene="' + esc((b.sc || []).join('\t')) +
      '" data-cls="' + esc(b.cls) +
      '" data-tier="' + esc(b.tr) +
      '" data-by="' + esc(authors.join('\t')) + '"' +
      tagAttr + qAttr + hiddenAttr + '>' +
      '<a class="entry" href="' + esc(hrefPrefix + 'view/index.html?id=' + b.id) + '">' +
      coreHtml +
      '<div class="entry-body">' +
      '<div class="card-top">' +
      (isSet ? '<span class="n-sets">' + b.set + ' 套</span>' : '') +
      '<h3>' + esc(b.t) + '</h3>' +
      '<span class="entry-foot">' + more +
      '<span class="entry-stamp">更新 ' + esc(b.u) + '</span>' +
      '<span class="likes"' + likeAttr + '></span></span>' +
      '</div>' +
      '<div class="id-ribbon">' +
      '<span class="id-cls">' + clsIconHtml(b.cls, catalog, prefix) +
      '<b>' + esc(b.cls) + '</b><span class="id-sep">·</span>' +
      '<em class="el-' + esc(brSlug) + '">' + esc(b.br) + '</em></span>' +
      '<span class="id-dot" aria-hidden="true"></span>' +
      byHtml +
      '<span class="id-dot" aria-hidden="true"></span>' +
      '<span class="id-tier" data-t="' + esc(b.tr) + '">' + esc(b.tr) + '</span>' +
      cardTagsHtml(b.sc, b.tag) +
      '</div>' +
      (say ? '<div class="say">' + say + '</div>' : '') +
      bodyPreview +
      '</div></a></li>';
  }

  function renderIndexHtml(catalog, opts) {
    opts = opts || {};
    var sets = !!opts.sets;
    var up = opts.up || (sets ? 2 : 1);
    var prefix = up === 2 ? '../../' : '../';
    var hrefPrefix = sets ? '../' : '';
    var builds = catalog.builds || [];
    var live = [];
    var i;
    for (i = 0; i < builds.length; i++) {
      if (Boolean(builds[i].set) === sets) live.push(builds[i]);
    }
    var scenes = catalog.scenes || [];
    var classes = (catalog.classes || ['猎人', '泰坦', '术士']).concat(['多职业']);
    var hideBy = opts.hideBy || '';
    var out = [];
    var n = 0;
    var iconBudget = { left: 12 };
    for (var s = 0; s < scenes.length; s++) {
      var top = scenes[s];
      var pool = [];
      var kin = [];
      for (i = 0; i < live.length; i++) {
        if (live[i].sc && live[i].sc[0] === top) pool.push(live[i]);
        if (live[i].sc && live[i].sc.indexOf(top) !== -1) kin.push(live[i]);
      }
      if (!pool.length) continue;
      n++;
      var shown = [];
      for (var k = 0; k < scenes.length; k++) {
        var scName = scenes[k];
        for (i = 0; i < pool.length; i++) {
          if (pool[i].sc && pool[i].sc.indexOf(scName) !== -1) {
            shown.push(esc(scName));
            break;
          }
        }
      }
      var secBody = [];
      var secVisible = 0;
      for (var c = 0; c < classes.length; c++) {
        var cls = classes[c];
        var hasKin = false;
        for (i = 0; i < kin.length; i++) {
          if (kin[i].cls === cls) { hasKin = true; break; }
        }
        if (!hasKin) continue;
        var clsItems = [];
        var clsVisible = 0;
        for (i = 0; i < pool.length; i++) {
          if (pool[i].cls === cls) {
            var isHidden = hideBy && (pool[i].by || []).indexOf(hideBy) !== -1;
            if (!isHidden) clsVisible++;
            clsItems.push(cardHtml(pool[i], catalog, {
              prefix: prefix,
              hrefPrefix: hrefPrefix,
              iconBudget: isHidden ? null : iconBudget,
              hideBy: hideBy
            }));
          }
        }
        secVisible += clsVisible;
        var clsHide = clsVisible === 0 ? ' hidden' : '';
        secBody.push('<h3 class="sub-label"' + clsHide + '>' + esc(cls) + '</h3>');
        secBody.push('<ul class="entries" data-cls="' + esc(cls) + '"' + clsHide + '>');
        for (i = 0; i < clsItems.length; i++) secBody.push(clsItems[i]);
        secBody.push('</ul>');
      }
      out.push('<section class="block" id="sec-' + n + '" data-scene="' + esc(top) + '"' + (secVisible === 0 ? ' hidden' : '') + '>');
      out.push('<h2 class="sect-label">' + shown.join(' &amp; ') + '</h2>');
      for (i = 0; i < secBody.length; i++) out.push(secBody[i]);
      out.push('</section>');
    }
    return out.join('\n');
  }

  function loadAppJs(rootPrefix, main) {
    var s = document.createElement('script');
    s.src = rootPrefix + 'assets/app.js';
    s.onerror = function () {
      var p = document.createElement('p');
      p.className = 'empty';
      p.setAttribute('role', 'alert');
      p.textContent = '筛选脚本载入失败，请刷新重试。';
      main.prepend(p);
    };
    document.head.appendChild(s);
  }

  function bootIndex(main) {
    var ver = main.dataset.catalogVer || '';
    var sets = main.dataset.sets === '1';
    var up = parseInt(main.dataset.up || (sets ? '2' : '1'), 10) || (sets ? 2 : 1);
    var buildsPrefix = sets ? '../' : '';
    var rootPrefix = up === 2 ? '../../' : '../';
    var q = ver ? '?v=' + encodeURIComponent(ver) : '';
    var hideBtn = typeof document !== 'undefined' ? document.querySelector('[data-hide-by][aria-pressed="true"]') : null;
    var hideBy = hideBtn ? (hideBtn.dataset.hideBy || '') : '';
    return window.starsideBoot.loadGz(
      buildsPrefix + 'catalog.json.gz' + q
    ).then(function (cat) {
      main.innerHTML = renderIndexHtml(cat, { sets: sets, up: up, hideBy: hideBy });
      if (window.starsideLikes && typeof window.starsideLikes.mount === 'function') {
        window.starsideLikes.mount();
      }
      loadAppJs(rootPrefix, main);
      return cat;
    }).catch(function (err) {
      console.error('配装目录载入失败', err);
      main.innerHTML = '<p class="empty" role="alert">配装目录载入失败：' +
        esc(err && err.message ? err.message : String(err)) + '</p>';
    });
  }

  window.starsideCard = {
    cardHtml: cardHtml,
    renderIndexHtml: renderIndexHtml,
    bootIndex: bootIndex
  };

  if (typeof document !== 'undefined') {
    var autoMain = document.querySelector('main[data-catalog-ver]');
    if (autoMain && window.starsideBoot) {
      bootIndex(autoMain);
    }
  }
})();
