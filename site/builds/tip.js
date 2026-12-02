(function () {
  'use strict';
  var me = document.currentScript;
  var BASE = me.src.replace(/[^/]*$/, '');
  var LIVE_VER = me.dataset.live || '';
  var FORM_VER = me.dataset.form || '';
  var HAS_FORM = 'form' in me.dataset;
  var LIVE_URL = BASE + 'desc-live.json.gz' + (LIVE_VER ? '?v=' + LIVE_VER : '');
  var FORM_URL = BASE + 'desc-form.json.gz' + (FORM_VER ? '?v=' + FORM_VER : '');
  var FALLBACK_JS = BASE + 'desc.js';
  var box = null, off = 0, now = null, px = -1, py = -1;
  var liveReady = false, liveLoading = false, liveFailed = false;
  var formReady = false, formLoading = false, formFailed = false;

  function shut() {
    try { return localStorage.getItem('tipoff') === '1'; } catch { return false; }
  }

  function mergeDesc(res) {
    var d = res && res.d && typeof res.d === 'object' ? res.d : res;
    if (!d || typeof d !== 'object') return false;
    var dst = window.starsideDesc || (window.starsideDesc = {});
    Object.keys(d).forEach(function (k) { dst[k] = d[k]; });
    return !(res && res.d);
  }

  function loadForm() {
    if (!HAS_FORM || formReady || formLoading) return;
    if (!window.starsideBoot) {
      formFailed = true;
      console.error('悬停详情：缺少 builds/boot.js');
      if (now) show(now);
      return;
    }
    formLoading = true;
    formFailed = false;
    window.starsideBoot.loadGz(FORM_URL, FALLBACK_JS, 'starsideDesc').then(function (res) {
      mergeDesc(res);
      formReady = true;
      formLoading = false;
      if (now) show(now);
    }).catch(function (err) {
      formLoading = false;
      formFailed = true;
      console.error('悬停详情：取不到 ' + FORM_URL, err);
      if (now) show(now);
    });
  }

  function load() {
    if (liveReady) {
      if (now && HAS_FORM && !formReady && !formLoading) {
        var k = now.dataset.d;
        if (k && !(window.starsideDesc && window.starsideDesc[k])) loadForm();
      }
      return;
    }
    if (liveLoading) return;
    if (!window.starsideBoot) {
      liveFailed = true;
      console.error('悬停详情：缺少 builds/boot.js');
      if (now) show(now);
      return;
    }
    liveLoading = true;
    liveFailed = false;
    window.starsideBoot.loadGz(LIVE_URL, FALLBACK_JS, 'starsideDesc').then(function (res) {
      var fullFallback = mergeDesc(res);
      liveReady = true;
      liveLoading = false;
      if (fullFallback) formReady = true;
      if (now) show(now);
    }).catch(function (err) {
      liveLoading = false;
      liveFailed = true;
      console.error('悬停详情：取不到 ' + LIVE_URL, err);
      if (now) show(now);
    });
  }

  function hide() {
    now = null;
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
    if (!liveReady) {
      html = '<p>' + (liveFailed ? '说明载入失败，移开指针后重新悬停可重试' : '说明载入中…') + '</p>';
    } else if (key && t && t[key]) {
      html = t[key];
    } else if (key && HAS_FORM && !formReady) {
      if (!formLoading && !formFailed) loadForm();
      html = '<p>' + (formFailed ? '说明载入失败，移开指针后重新悬停可重试' : '说明载入中…') + '</p>';
    }
    if (!html) {
      if (box) box.remove();
      return;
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
      if (box.parentNode !== pick) pick.appendChild(box);
    } else {
      var host = el.closest('.slot-row') || el.closest('.block')
        || el.closest('.one-head') || el.closest('.build-head');
      if (!host) return;
      var next = host.nextElementSibling;
      if (next && next.classList.contains('picker')) host = next;
      host.insertAdjacentElement('afterend', box);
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
    clearTimeout(off);
    if (hit !== now) draw(hit);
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

  var SHOT = document.currentScript.src.replace(/[^/]*$/, 'shot.js');

  function say(btn, text) {
    var tip = btn.parentNode.querySelector('.shot-tip');
    if (!tip) {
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
    btn.disabled = true;
    say(btn, '生成中');
    var preview = !!document.getElementById('sheet');
    void import(SHOT).then(function (m) {
      return m.shot(root, { preview: preview })
        .then(function (r) {
          m.show(r, {
            rerender: function (compact) {
              return m.shot(root, { preview: preview, compact: compact });
            }
          });
          say(btn, '');
        });
    }).catch(function (err) {
      say(btn, '截图失败：' + err.message);
      console.error(err);
    }).finally(function () { btn.disabled = false; });
  });

  window.starsideTip = { hide: hide, paint: paint };
})();
