(function () {
  'use strict';
  var me = document.currentScript;
  var BASE = me.src.replace(/[^/]*$/, '');
  var LIVE_VER = me.dataset.live || '';
  var FORM_VER = me.dataset.form || '';
  var HAS_FORM = 'form' in me.dataset;
  var LIVE_URL = BASE + 'desc-live.json.gz' + (LIVE_VER ? '?v=' + LIVE_VER : '');
  var FORM_URL = BASE + 'desc-form.json.gz' + (FORM_VER ? '?v=' + FORM_VER : '');
  var box = null, off = 0, now = null, tipEl = null, px = -1, py = -1;
  var live = { url: LIVE_URL, ready: false, loading: false, failed: false };
  var form = { url: FORM_URL, ready: false, loading: false, failed: false };

  function shut() {
    try { return localStorage.getItem('tipoff') === '1'; } catch { return false; }
  }

  function mergeDesc(res) {
    var d = res && res.d && typeof res.d === 'object' ? res.d : res;
    if (!d || typeof d !== 'object') return false;
    var dst = window.starsideDesc || (window.starsideDesc = {});
    Object.keys(d).forEach(function (k) { dst[k] = d[k]; });
    return true;
  }

  function statusHtml(ch) {
    return '<p>' + (ch.failed ? '说明载入失败，移开指针后重新悬停可重试' : '说明载入中…') + '</p>';
  }

  function loadChannel(ch) {
    if (ch.ready || ch.loading) return;
    if (!window.starsideBoot) {
      ch.failed = true;
      console.error('悬停详情：缺少 assets/boot.js');
      if (now) show(now);
      return;
    }
    ch.loading = true;
    ch.failed = false;
    window.starsideBoot.loadGz(ch.url).then(function (res) {
      mergeDesc(res);
      ch.ready = true;
      ch.loading = false;
      if (now) show(now);
    }).catch(function (err) {
      ch.loading = false;
      ch.failed = true;
      console.error('悬停详情：取不到 ' + ch.url, err);
      if (now) show(now);
    });
  }

  function load() {
    if (live.ready) {
      if (now && HAS_FORM && !form.ready && !form.loading) {
        var k = now.dataset.d;
        if (k && !(window.starsideDesc && window.starsideDesc[k])) loadChannel(form);
      }
      return;
    }
    loadChannel(live);
  }

  function clearTip() {
    if (tipEl) {
      tipEl.classList.remove('is-tip');
      tipEl = null;
    }
  }

  function hide() {
    now = null;
    clearTip();
    if (box) box.remove();
  }

  function draw(el) {
    if (shut()) return;
    now = el;
    load();
    show(el);
  }

  function show(el) {
    var key = el.dataset.d, t = window.starsideDesc;
    var html = '';
    if (!live.ready) {
      html = statusHtml(live);
    } else if (key && t && t[key]) {
      html = t[key];
    } else if (key && HAS_FORM && !form.ready) {
      if (!form.loading && !form.failed) loadChannel(form);
      html = statusHtml(form);
    }
    if (!html) {
      clearTip();
      if (box) box.remove();
      return;
    }
    if (tipEl !== el) {
      clearTip();
      tipEl = el;
      tipEl.classList.add('is-tip');
    }
    if (!box) {
      box = document.createElement('aside');
      box.className = 'dpanel';
    }
    var at = key.split('\t');
    box.innerHTML = '<p class="dp-name">' + esc(at[1])
      + (at[2] ? '<span class="sub">' + esc(at[2]) + '</span>' : '')
      + '</p><div class="dp-body">' + html + '</div>';
    var pick = el.closest('.picker');
    if (pick) {
      box.classList.remove('is-above');
      box.style.top = '';
      box.style.left = '';
      box.style.right = '';
      box.style.maxHeight = '';
      if (box.parentNode !== pick) pick.appendChild(box);
    } else {
      var anchor = el.closest('.slot-row') || el.closest('.block')
        || el.closest('.one-head') || el.closest('.build-head');
      if (!anchor) return;
      var host = anchor;
      var next = host.nextElementSibling;
      if (next && next.classList.contains('picker')) host = next;
      box.classList.remove('is-above');
      box.style.top = '';
      box.style.left = '';
      box.style.right = '';
      box.style.maxHeight = '';
      if (box.parentNode !== host.parentNode || box.previousElementSibling !== host) {
        host.insertAdjacentElement('afterend', box);
      }

      var parent = box.offsetParent || host.parentNode;
      var pRect = parent.getBoundingClientRect();
      var hostRect = host.getBoundingClientRect();
      var elRect = el.getBoundingClientRect();
      var rect = box.getBoundingClientRect();
      var prev = anchor.previousElementSibling;
      var aboveAnchor = prev && prev.classList && prev.classList.contains('sect-label') ? prev : anchor;
      var aboveRect = aboveAnchor.getBoundingClientRect();
      var head = document.querySelector('.site-head');
      var topEdge = head ? Math.ceil(head.getBoundingClientRect().bottom) + 8 : 18;

      var pLeft = pRect.left + (parent.clientLeft || 0);
      var minLeft = hostRect.left - pLeft;
      var maxRight = hostRect.right - pLeft;
      var clampedLeft = Math.max(minLeft, Math.min(elRect.left - pLeft, maxRight - rect.width));
      var aboveSpace = aboveRect.top - topEdge;
      var belowSpace = window.innerHeight - hostRect.bottom - 12;

      box.style.left = Math.round(clampedLeft) + 'px';
      box.style.right = 'auto';
      if (rect.height > 0 && rect.bottom > window.innerHeight - 12) {
        if (aboveSpace > belowSpace && aboveSpace > 48) {
          var maxH = Math.floor(aboveSpace);
          var boxH = rect.height > aboveSpace ? maxH : rect.height;
          box.classList.add('is-above');
          if (rect.height > aboveSpace) box.style.maxHeight = maxH + 'px';
          box.style.top = Math.round(
            aboveRect.top - pRect.top - (parent.clientTop || 0) + (parent.scrollTop || 0) - boxH - 6
          ) + 'px';
        } else if (belowSpace > 48) {
          box.style.maxHeight = Math.floor(belowSpace) + 'px';
        }
      }
    }
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* 一个 pointerover 管两处。两道闸：

     **指针没动就不换。**面板跟着说明长高，滚动时内容从静止的指针底下滑过，浏览器
     照样派发 pointerover——那一下会把正在读的说明换成滑过来的那一条，页面高度跟着
     变，人就越滚越找不着地方。判据是指针自己动没动，不是等一个时长。

     **移出去不立刻收。**从格子挪到面板要跨过行的内边距，那一下的目标既不是格子也
     不是面板，立刻收就永远够不到面板。 */
  document.addEventListener('pointerover', function (e) {
    if (e.clientX === px && e.clientY === py) return;
    px = e.clientX;
    py = e.clientY;
    var hit = e.target.closest('[data-d]');
    if ((box && box.contains(e.target)) || hit) {
      clearTimeout(off);
      if (hit && hit !== now) draw(hit);
      return;
    }
    clearTimeout(off);
    off = setTimeout(hide, 120);
  });

  document.addEventListener('focusin', function (e) {
    var hit = e.target.closest && e.target.closest('[data-d]');
    if (!hit) return;
    if (hit.matches && !hit.matches(':focus-visible')) return;
    clearTimeout(off);
    if (hit !== now) draw(hit);
  });

  document.addEventListener('pointerdown', function (e) {
    if (!box) return;
    if (box.parentNode && box.parentNode.classList && box.parentNode.classList.contains('picker') && box.contains(e.target)) {
      return;
    }
    if (e.target.closest && e.target.closest('[data-d]')) return;
    clearTimeout(off);
    hide();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && box) {
      clearTimeout(off);
      hide();
    }
  });

  document.addEventListener('focusout', function (e) {
    if (e.relatedTarget && box && box.contains(e.relatedTarget)) return;
    if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-d]')) return;
    clearTimeout(off);
    off = setTimeout(hide, 120);
  });

  function paint() {
    var on = !shut();
    [].forEach.call(document.querySelectorAll('[data-tip-sw]'), function (b) {
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('[data-tip-sw]')) return;
    try { localStorage.setItem('tipoff', shut() ? '0' : '1'); } catch {}
    if (shut()) hide();
    else load();
    paint();
  });

  paint();

  var under = document.querySelectorAll(':hover');
  var hit0 = under.length && under[under.length - 1].closest('[data-d]');
  if (hit0) draw(hit0);

  var SHOT = BASE + 'shot.js';

  function say(btn, text) {
    var tip = btn.parentNode.querySelector('.shot-tip');
    if (!tip) {
      if (!text) return;
      tip = document.createElement('span');
      tip.className = 'shot-tip';
      tip.setAttribute('role', 'status');
      btn.parentNode.insertBefore(tip, btn.nextSibling);
    }
    tip.textContent = text;
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-shot]');
    if (!btn) return;
    var pick = btn.getAttribute('data-shot');
    var root = btn.closest(pick) || document.querySelector(pick);
    var preview = !!document.getElementById('sheet');
    say(btn, '');
    void import(SHOT).then(function (m) {
      m.openShot(root, { preview: preview });
    }).catch(function (err) {
      say(btn, '导出模块加载失败：' + err.message);
      console.error(err);
    });
  });

  window.starsideTip = { hide: hide, paint: paint };
})();
