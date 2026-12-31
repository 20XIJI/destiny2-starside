(function () {
  'use strict';

  var CACHE_NAME = 'starside-data-v2';
  var BUILDS_CACHE = 'starside-builds-v1';
  var BOOT_SRC = (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) || '';
  var mem = Object.create(null);
  var inflight = Object.create(null);
  var pyState = 0, pyWait = [], pyErr = [];

  function isLocalHost() {
    return typeof location !== 'undefined'
      && (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  }

  function decodeGz(buf) {
    var head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    if (head.length < 2 || head[0] !== 0x1f || head[1] !== 0x8b) {
      return Promise.resolve(new TextDecoder().decode(buf));
    }
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new Error('浏览器不支持 DecompressionStream'));
    }
    return new Response(
      new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text();
  }

  function loadScript(src, onEl) {
    if (!src) return Promise.reject(new Error('缺少脚本地址'));
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      if (onEl) onEl(s);
      s.src = src;
      s.onload = function () { resolve(null); };
      s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('脚本载入失败：' + src));
      };
      document.head.appendChild(s);
    });
  }

  function resolveUrl(url) {
    var base = typeof document !== 'undefined' && document.baseURI
      ? document.baseURI
      : (typeof location !== 'undefined' ? location.href : 'https://starside.work/');
    return new URL(url, base).href;
  }

  function load(url, ver, opts) {
    var o = (opts && typeof opts === 'object') ? opts : {};
    var cacheName = o.cache || CACHE_NAME;
    var absFull = resolveUrl(url);
    var base = absFull.split('?')[0];
    var v = ver ? String(ver) : (new URL(absFull).searchParams.get('v') || '');
    var reqUrl = v ? base + '?v=' + encodeURIComponent(v) : absFull;
    var prefix = base + '?v=';

    if (Object.prototype.hasOwnProperty.call(mem, reqUrl)) {
      return Promise.resolve(mem[reqUrl]);
    }
    if (inflight[reqUrl]) {
      return inflight[reqUrl];
    }

    var pre = (typeof window !== 'undefined' && window.__ssPre && window.__ssPre[reqUrl]) || null;
    if (pre) delete window.__ssPre[reqUrl];
    var useCache = !isLocalHost() && typeof caches !== 'undefined' && (!!v || !!pre) && (!o.strict || !!v);
    var hit = false;

    var fromCache = pre
      ? pre.then(function (res) {
          if (res && res.e) throw res.e;
          if (res && res.b) {
            hit = !!res.h;
            return res.b;
          }
          return null;
        })
      : ((useCache && v)
          ? caches.open(cacheName).then(function (c) {
              return c.match(reqUrl).then(function (r) { return r ? r.arrayBuffer() : null; });
            }).catch(function () { return null; })
          : Promise.resolve(null));

    var p = fromCache.then(function (buf) {
      if (buf) {
        if (!pre) hit = true;
        return buf;
      }
      return fetch(reqUrl).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + reqUrl);
        return r.arrayBuffer();
      });
    }).then(function (buf) {
      return decodeGz(buf).then(function (txt) {
        var data = JSON.parse(txt);
        if (!data || typeof data !== 'object') {
          throw new Error('数据格式错误：' + reqUrl);
        }
        var dataVer = (typeof data.ver === 'string' && data.ver) || '';
        if (o.strict && v && dataVer !== v) {
          throw new Error('数据版本不匹配：期望 ' + v + '，实际 ' + dataVer);
        }
        var storeVer = dataVer || v;
        var storeUrl = storeVer ? base + '?v=' + encodeURIComponent(storeVer) : base;
        var skewed = !!(dataVer && v && dataVer !== v);

        if (useCache && (!hit || skewed)) {
          caches.open(cacheName).then(function (c) {
            var putTask = storeVer ? c.put(storeUrl, new Response(buf)) : Promise.resolve();
            return putTask.then(function () {
              return c.keys();
            }).then(function (ks) {
              return Promise.all(ks.filter(function (k) {
                var ku = typeof k === 'string' ? k : (k && k.url) || '';
                return (ku === base || ku.indexOf(prefix) === 0) && ku !== storeUrl;
              }).map(function (k) { return c.delete(k); }));
            });
          }).catch(function () {});
        }
        mem[reqUrl] = data;
        delete inflight[reqUrl];
        return data;
      });
    }).catch(function (err) {
      if (useCache && hit) {
        caches.open(cacheName).then(function (c) { return c.delete(reqUrl); }).catch(function () {});
      }
      delete inflight[reqUrl];
      throw err;
    });

    inflight[reqUrl] = p;
    return p;
  }

  function loadGz(url) {
    return load(url, '', { cache: BUILDS_CACHE, strict: true });
  }

  function ensurePinyin(cb, opts) {
    if (window.starsidePy) { pyState = 2; return; }
    if (cb && pyWait.indexOf(cb) < 0) pyWait.push(cb);
    var onErr = opts && opts.onError;
    if (onErr && pyErr.indexOf(onErr) < 0) pyErr.push(onErr);
    if (pyState) return;
    pyState = 1;
    var f = 'pinyin-match.js';
    var base = (opts && opts.base) || BOOT_SRC;
    var src;
    if (base && /\/assets\/boot\.js(?:[?#]|$)/.test(base)) {
      src = new URL(f, base).href;
    } else if (base && /\/builds\/view\.bundle\.js(?:[?#]|$)/.test(base)) {
      src = new URL('../assets/' + f, base).href;
    } else if (opts && opts.base) {
      src = new URL(f, opts.base).href;
    } else {
      var l = document.querySelector('link[href$="assets/site.css"]');
      src = l ? l.href.replace('assets/site.css', 'assets/' + f) : resolveUrl('assets/' + f);
    }
    var el = null;
    function done() {
      pyState = 2;
      pyErr.length = 0;
      pyWait.splice(0).forEach(function (fn) { fn(); });
    }
    function fail(err) {
      pyState = 0;
      if (el && el.parentNode) el.parentNode.removeChild(el);
      pyWait.length = 0;
      if (err) console.error(err);
      pyErr.splice(0).forEach(function (fn) { fn(err); });
    }
    loadScript(src, function (s) { el = s; }).then(function () {
      if (window.starsidePy) { done(); return; }
      var r = window.starsidePyReady;
      if (r && r.then) return r.then(done, fail);
      fail(new Error(src));
    }, fail);
  }

  function guardLeave(isDirty, confirmFn, opts) {
    var leaving = false;
    window.addEventListener('beforeunload', function (e) {
      if (leaving || !isDirty()) return;
      e.preventDefault();
      e.returnValue = '';
    });
    if (!(opts && opts.click === false)) {
      document.addEventListener('click', function (ev) {
        if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        var a = ev.target instanceof Element ? ev.target.closest('a[href]') : null;
        if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
        var raw = a.getAttribute('href') || '';
        if (!raw || raw.charAt(0) === '#' || /^javascript:/i.test(raw)) return;
        if (leaving || !isDirty()) return;
        ev.preventDefault();
        void Promise.resolve(confirmFn()).then(function (ok) {
          if (!ok) return;
          leaving = true;
          location.href = a.href;
        });
      });
    }
  }

  function watchEditMode(cb) {
    var root = document.documentElement;
    if (!root) return;
    var last = root.classList.contains('se-on');
    if (last) cb(true);
    if (typeof MutationObserver !== 'function') return;
    new MutationObserver(function () {
      var on = root.classList.contains('se-on');
      if (on !== last) {
        last = on;
        cb(on);
      }
    }).observe(root, { attributes: true, attributeFilter: ['class'] });
  }

  var api = window.starsideBoot || {};
  api.DATA_CACHE = CACHE_NAME;
  api.CACHE = BUILDS_CACHE;
  api.load = load;
  api.loadGz = loadGz;
  api.ensurePinyin = ensurePinyin;
  api.guardLeave = guardLeave;
  api.watchEditMode = watchEditMode;
  window.starsideBoot = api;
})();;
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
})();;
(function () {
  var cleanup = null;

  function init(root) {
    if (cleanup) { cleanup(); cleanup = null; }
    var wrap = (root && root.classList && root.classList.contains('set-wrap'))
      ? root
      : (root || document).querySelector('.set-wrap');
    if (!wrap) return;
    var ones = [].slice.call(wrap.querySelectorAll('.set-one'));
    var links = [].slice.call(wrap.querySelectorAll('.set-list a'));
    var sw = wrap.querySelector('[data-setview]');
    var stack = false;
    var stickH = 60;
    var onScreen = [];
    var io = null;

    function setCurrent(idx) {
      links.forEach(function (a, j) {
        a.setAttribute('aria-current', j === idx ? 'true' : 'false');
      });
    }

    function watch() {
      if (io) { io.disconnect(); io = null; }
      if (!stack || typeof IntersectionObserver === 'undefined') return;
      onScreen = [];
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          var idx = onScreen.indexOf(e.target);
          if (e.isIntersecting && idx < 0) onScreen.push(e.target);
          else if (!e.isIntersecting && idx >= 0) onScreen.splice(idx, 1);
        });
        var curIdx = ones.findIndex(function (o) { return onScreen.indexOf(o) >= 0; });
        if (curIdx >= 0) setCurrent(curIdx);
      }, { rootMargin: -(stickH + 24) + 'px 0px -55% 0px' });
      ones.forEach(function (o) { io.observe(o); });
    }

    function stick() {
      var h = document.querySelector('.site-head');
      if (h) {
        stickH = h.offsetHeight;
        document.documentElement.style.setProperty('--stick', stickH + 'px');
      }
      if (stack) watch();
    }

    function onResize(fn) {
      var pending = false;
      return function () {
        if (pending) return;
        pending = true;
        requestAnimationFrame(function () { pending = false; fn(); });
      };
    }

    function at() {
      for (var i = 0; i < ones.length; i++) {
        if ('#' + ones[i].id === location.hash) return i;
      }
      return 0;
    }

    function paint() {
      var i = at();
      ones.forEach(function (o, j) { o.hidden = !stack && j !== i; });
      setCurrent(i);
    }

    wrap.querySelector('.set-list').addEventListener('click', function (ev) {
      var a = ev.target.closest && ev.target.closest('a');
      if (!a) return;
      try { history.replaceState(null, '', a.getAttribute('href')); } catch { return; }
      ev.preventDefault();
      paint();
      if (stack) {
        ones[at()].scrollIntoView();
      } else if (wrap.getBoundingClientRect().top < stickH + 16) {
        ones[at()].scrollIntoView({ block: 'start' });
      }
    });

    if (sw) {
      sw.addEventListener('click', function () {
        stack = !stack;
        sw.setAttribute('aria-pressed', stack ? 'true' : 'false');
        sw.textContent = stack ? '逐套查看' : '展开全部';
        paint();
        watch();
        if (stack) ones[at()].scrollIntoView();
      });
    }

    var resizeHandler = onResize(stick);
    window.addEventListener('hashchange', paint);
    window.addEventListener('resize', resizeHandler);
    stick();
    paint();

    cleanup = function () {
      if (io) { io.disconnect(); io = null; }
      window.removeEventListener('hashchange', paint);
      window.removeEventListener('resize', resizeHandler);
    };
  }

  window.starsideSet = { init: init };
  if (document.querySelector('.set-wrap')) {
    init(document);
  }
}());;
(function () {
  'use strict';

  var me = typeof document !== 'undefined' && document.currentScript;
  var API = (me && me.dataset && me.dataset.api)
    || 'https://dea-mods-d1g0j2rile2323f73.service.tcloudbase.com/api';

  var C = [];
  var M = null;
  var loadError = null;
  var loading = false;
  var inFlight = Object.create(null);

  function hourKey() {
    return new Date(Date.now() + 288e5).toISOString().slice(0, 13);
  }

  function show(el, v) {
    (el.querySelector('b') || el).textContent = v;
  }

  function key(id) {
    return 'lk' + id;
  }

  function save() {
    try { localStorage.setItem('lkm', JSON.stringify({ h: hourKey(), m: M })); } catch {}
  }

  function state(id) {
    var s = localStorage.getItem(key(id));
    if (!s) return { on: false };
    if (s === '1') return { on: true };
    var v = JSON.parse(s);
    if (!v || typeof v.on !== 'boolean'
      || !/^[a-f0-9]{32}$/.test(v.actor)
      || !Number.isSafeInteger(v.seq) || v.seq < 0
      || (v.pending !== undefined && v.pending !== true)) {
      throw Error('点赞状态损坏');
    }
    return v;
  }

  function canLike() {
    return !!(window.indexedDB && window.crypto && crypto.getRandomValues);
  }

  function render(el) {
    if (el.dataset.likeError) return;
    try {
      var id = el.dataset.like;
      var s = state(id);
      if (el.tagName === 'BUTTON') {
        el.setAttribute('aria-pressed', s.on ? 'true' : 'false');
        if (!canLike()) {
          el.disabled = true;
          show(el, '浏览器不支持安全点赞');
          return;
        }
      }
      show(el, s.pending && !inFlight[id]
        ? (el.tagName === 'BUTTON' ? '结果未知（点击重试确认）' : '结果未知')
        : M
          ? (M[id] || 0)
          : loadError
            ? '取不到：' + loadError + (el.tagName === 'BUTTON' ? '（点击重试）' : '')
            : '载入中');
    } catch (x) {
      el.dataset.likeError = '1';
      if (el.tagName === 'BUTTON') el.disabled = true;
      show(el, '本地状态不可用：' + x);
    }
  }

  function paint() {
    C.forEach(render);
  }

  function buttons(disabled) {
    C.forEach(function (el) {
      if (el.tagName === 'BUTTON' && !el.dataset.likeError && canLike()) {
        el.disabled = disabled || !!inFlight[el.dataset.like];
      }
    });
  }

  function json(r) {
    if (!r.ok) throw Error('HTTP ' + r.status);
    return r.json();
  }

  function sync(fn) {
    return new Promise(function (resolve, reject) {
      var cancelled = false;
      var open = indexedDB.open('starside-likes', 1);
      open.onupgradeneeded = function () { open.result.createObjectStore('lock'); };
      open.onblocked = function () { cancelled = true; reject(Error('本地数据库被阻塞')); };
      open.onerror = function () { reject(open.error); };
      open.onsuccess = function () {
        var db = open.result;
        var tx;
        if (cancelled) { db.close(); return; }
        try { tx = db.transaction('lock', 'readwrite'); }
        catch (x) { db.close(); reject(x); return; }
        var value;
        var err;
        tx.objectStore('lock').get('lock').onsuccess = function () {
          try { value = fn(); }
          catch (x) { err = x; tx.abort(); }
        };
        tx.oncomplete = function () { db.close(); resolve(value); };
        tx.onabort = tx.onerror = function () {
          db.close();
          reject(err || tx.error || Error('本地事务失败'));
        };
      };
    });
  }

  function staticUrl() {
    try {
      var icon = document.querySelector && document.querySelector('[rel=icon]');
      if (icon && icon.href && typeof URL !== 'undefined') {
        return new URL('../rotation/likes.json', icon.href).href;
      }
    } catch {}
    return null;
  }

  function isValidLikesMap(m) {
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.error) return false;
    var keys = Object.keys(m);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], v = m[k];
      if (k.indexOf('_') < 1 || typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
        return false;
      }
    }
    return true;
  }

  function load(live) {
    if (loading) return;
    loading = true;
    buttons(true);
    var sUrl = !live && staticUrl();
    var req = sUrl
      ? fetch(sUrl).then(function (r) {
          if (r.ok) return r.json();
          if (r.status === 404) return fetch(API + '?a=likes').then(json);
          throw Error('HTTP ' + r.status);
        })
      : fetch(API + '?a=likes').then(json);
    req.then(function (m) {
      if (!isValidLikesMap(m)) {
        throw Error((m && m.error) || '赞数格式错误');
      }
      M = m;
      loadError = null;
      loading = false;
      save();
      paint();
      buttons(false);
    }).catch(function (x) {
      if (!M) loadError = x;
      loading = false;
      paint();
      buttons(false);
    });
  }

  function mount() {
    C = [].slice.call(document.querySelectorAll('[data-like]'));
    if (!C.length) return;
    if (M) {
      paint();
      buttons(false);
      return;
    }
    var c = null;
    try { c = JSON.parse(localStorage.getItem('lkm') || 'null'); } catch {}
    if (c && c.h === hourKey() && isValidLikesMap(c.m)) {
      M = c.m;
      paint();
      buttons(false);
    } else {
      paint();
      load();
    }
  }

  window.addEventListener('storage', function (e) {
    if (e.key === 'lkm') {
      var c = null;
      try { c = JSON.parse(localStorage.getItem('lkm') || 'null'); } catch {}
      M = (c && c.h === hourKey() && isValidLikesMap(c.m)) ? c.m : null;
      if (!M) {
        loadError = null;
        paint();
        if (C.length) load();
        return;
      }
      paint();
      return;
    }
    if (e.key && e.key.slice(0, 2) === 'lk') paint();
  });

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button.like');
    if (!b || b.disabled) return;
    var id = b.dataset.like;
    var same = C.filter(function (el) { return el.dataset.like === id; });
    var bs = same.filter(function (el) { return el.tagName === 'BUTTON'; });
    bs.forEach(function (el) { el.disabled = true; });
    inFlight[id] = true;
    var s;
    var wasPending = false;
    sync(function () {
      var v = state(id);
      wasPending = !!v.pending;
      if (!v.pending) {
        if (!M) return null;
        if (!v.actor) {
          var bytes = new Uint8Array(16);
          crypto.getRandomValues(bytes);
          v.actor = Array.from(bytes, function (x) {
            return x.toString(16).padStart(2, '0');
          }).join('');
          v.seq = 0;
        }
        if (!Number.isSafeInteger(v.seq + 1)) throw Error('点赞序号已用尽');
        v.pending = true;
        localStorage.setItem(key(id), JSON.stringify(v));
      }
      return v;
    }).then(function (v) {
      s = v;
      if (!s) { delete inFlight[id]; load(); return null; }
      same.forEach(render);
      return fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          a: 'like', id: id, actor: s.actor, seq: s.seq + 1, before: s.on, on: !s.on
        })
      }).then(json);
    }).then(function (r) {
      if (!s) return;
      if (!r || r.ok !== 1) throw Error((r && r.error) || '点赞响应错误');
      return sync(function () {
        var v = state(id);
        if (!v.pending || v.actor !== s.actor || v.seq !== s.seq) return false;
        localStorage.removeItem('lkm');
        localStorage.setItem(key(id), JSON.stringify({
          on: !s.on, actor: s.actor, seq: s.seq + 1
        }));
        return true;
      }).then(function (changed) {
        delete inFlight[id];
        if (changed) {
          if (M && !wasPending) M[id] = Math.max(0, (M[id] || 0) + (s.on ? -1 : 1));
          same.forEach(render);
          load(true);
        } else {
          same.forEach(render);
        }
      });
    }).catch(function (x) {
      delete inFlight[id];
      same.forEach(function (el) {
        show(el, s
          ? '结果未知，点击重试确认：' + x
          : '本地事务失败，请刷新检查待确认状态：' + x);
      });
    }).finally(function () {
      delete inFlight[id];
      if (!loading) {
        bs.forEach(function (el) {
          if (!el.dataset.likeError) el.disabled = false;
        });
      }
    });
  });

  window.starsideLikes = { mount: mount, refresh: load };
  mount();
})();;
;(function (factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.starsideRender = api;
})(function () {
  'use strict';

  var BRANCH = {
    '电弧': 'arc',
    '烈日': 'solar',
    '虚空': 'void',
    '冰影': 'stasis',
    '缚丝': 'strand',
    '棱镜': 'prismatic'
  };

  var CLASSES = ['猎人', '泰坦', '术士'];
  var STATS = ['生命', '近战', '手雷', '超能', '职业', '武器'];
  var PARTS = ['头盔', '护臂', '胸甲', '腿部', '职业物品'];
  var PART_LABEL = {
    '头盔': '头盔',
    '护臂': '臂铠',
    '胸甲': '胸甲',
    '腿部': '腿甲',
    '职业物品': '职业物品'
  };

  var CELL_ICON = {
    'item': 32,
    'item gun': 56,
    'item gear': 56,
    'item set': 56,
    'item perk-cell': 24
  };

  var GLYPH_KEYS = [
    '技能', '星相', '碎片', '头盔', '护臂', '胸甲', '腿部', '职业物品',
    '神器', '生命', '近战', '手雷', '超能', '职业', '武器'
  ];
  var GLYPH_PATHS = [
    'M4 6.5 8 3l4 3.5M4 10 8 6.5l4 3.5M4 13.5 8 10l4 3.5',
    'M8 1.5 14.5 8 8 14.5 1.5 8Z',
    'M8 2 14 12.5H2Z',
    'M3 9a5 5 0 0 1 10 0v4H10v-2H6v2H3Z',
    'M4.5 2h7l-1 5 1.5 7h-8L5.5 7Z',
    'M3 3.5h10l-1.5 9h-7Zm5 0v9',
    'M6 2h4v7l3 5H6Z',
    'M4 2h8l-1.5 12h-5Zm4 0v12',
    'M8 1.5 14 5v6l-6 3.5L2 11V5Zm0 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
    'M6.5 2h3v4.5H14v3H9.5V14h-3V9.5H2v-3h4.5Z',
    'M2.6 13.4 6.9 9.1M5.7 7.7 9.4 4l3.7 3.7-3.7 3.7Z',
    'M8 5.5a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4ZM6.5 4h3v1.6h-3ZM10 2.5l2.5 2',
    'M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z',
    'M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Zm0 3.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z',
    'M1.6 6.2h12.8v2.4h-3.1l-1.3 2.6H7.5L7 8.6H5v3.5H3.2V8.6H1.6Z'
  ];

  var CLASS_SLOTS = [
    ['super', '超能', false],
    ['aspect', '星相', false],
    ['fragment', '碎片', false],
    ['grenade', '手雷', false],
    ['melee', '近战', false],
    ['move', '移动', true],
    ['classAbility', '职业技能', false]
  ];

  var DIM_BASE = 'https://app.destinyitemmanager.com/loadouts?loadout=';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function dimUrl(dimObj) {
    return DIM_BASE + encodeURIComponent(JSON.stringify(dimObj));
  }

  function showOf(pool, k) {
    var e = pool && pool[k];
    if (!e) return '';
    return e[8] != null ? e[8] : e[0];
  }

  function gunLine(pool, entry) {
    var gun = showOf(pool, entry[0]);
    var perks = entry[1] && entry[1].length
      ? entry[1].map(function (p) { return showOf(pool, p); }).join('、')
      : '';
    return gun + (perks ? ' | ' + perks : '');
  }

  function toMarkdown(build, memberIdx, pool) {
    var idx = memberIdx || 0;
    var isSet = build.set > 0;
    var m = (build.members && build.members[idx]) || (build.members && build.members[0]);
    if (!m) return '';
    var p = pool || {};
    var slots = m.slots || {};
    var emptySects = m.emptySects || [];
    var out = ['# ' + m.t, ''];

    (build.by || []).forEach(function (pair) {
      out.push('推荐人：' + (pair[1] ? pair[0] + ' | ' + pair[1] : pair[0]));
    });
    if (m.descMd !== undefined) {
      out.push('描述：' + m.descMd);
    }
    out.push('更新：' + build.u);
    out.push('场景：' + (build.sc || []).join('、'));
    if (m.tag && m.tag.length) {
      out.push('标签：' + m.tag.join('、'));
    }
    out.push('分支：' + m.br);
    out.push('强度：' + build.tr);
    var coreName = m.coreName != null ? m.coreName : (p[m.core] ? p[m.core][0] : '');
    out.push('核心：' + coreName);

    if (!isSet && build.verdictMd !== undefined) {
      out.push('', '## 审核意见', '', build.verdictMd);
    }

    var hasCls = m.clsKey || emptySects.indexOf('职业') !== -1 || CLASS_SLOTS.some(function (cs) {
      return slots[cs[0]] !== undefined;
    });
    if (hasCls) {
      out.push('', '## 职业', '');
      if (m.clsKey) out.push('职业：' + showOf(p, m.clsKey));
      CLASS_SLOTS.forEach(function (cs) {
        var vals = slots[cs[0]];
        if (vals !== undefined) {
          out.push(cs[1] + '：' + (cs[2] ? vals : vals.map(function (k) { return showOf(p, k); })).join('、'));
        }
      });
    }

    var hasWpn = slots.exGun !== undefined || slots.guns !== undefined
      || emptySects.indexOf('武器') !== -1;
    if (hasWpn) {
      out.push('', '## 武器', '');
      if (slots.exGun !== undefined) {
        out.push('异域武器：' + gunLine(p, slots.exGun));
      }
      if (slots.guns !== undefined) {
        slots.guns.forEach(function (g) {
          out.push('传说武器：' + gunLine(p, g));
        });
      }
    }

    var parts = slots.parts || {};
    var hasArmor = slots.exArmor !== undefined || slots.sets !== undefined
      || Object.keys(parts).length > 0 || emptySects.indexOf('护甲') !== -1;
    if (hasArmor) {
      out.push('', '## 护甲', '');
      if (slots.exArmor !== undefined) {
        out.push('异域护甲：' + slots.exArmor.map(function (k) { return showOf(p, k); }).join('、'));
      }
      if (slots.sets !== undefined) {
        out.push('套装：' + slots.sets.map(function (s) {
          return showOf(p, s[0]) + ' ' + s[1];
        }).join(' × '));
      }
      PARTS.forEach(function (part) {
        if (parts[part] !== undefined) {
          out.push(part + '：' + parts[part].map(function (k) { return showOf(p, k); }).join('、'));
        }
      });
    }

    var hasArt = slots.art !== undefined || slots.artMods !== undefined
      || emptySects.indexOf('神器') !== -1;
    if (hasArt) {
      out.push('', '## 神器', '');
      if (slots.art !== undefined) {
        out.push('神器：' + slots.art);
      }
      if (slots.artMods !== undefined) {
        out.push('模组：' + slots.artMods.map(function (k) { return showOf(p, k); }).join('、'));
      }
    }

    if (m.stats) {
      out.push('', '## 六维', '');
      out.push('六维：' + STATS.map(function (s, i) {
        var v = m.stats[i];
        return v ? s + ' ' + v : s;
      }).join(' ｜ '));
    }

    if (m.notesMd !== undefined) {
      out.push('', '## 注解', '', m.notesMd);
    }

    var body = out.join('\n');
    return isSet ? body : body + '\n';
  }

  function iconTag(iconPath, size, up, eager) {
    if (!iconPath) return '';
    var load = eager ? 'fetchpriority="high"' : 'loading="lazy"';
    return '<img src="' + esc(up + iconPath) + '" alt="" width="' + size +
      '" height="' + size + '" ' + load + '>';
  }

  function glyphSvg(key, used) {
    var idx = GLYPH_KEYS.indexOf(key);
    if (idx < 0) return '';
    used[idx] = 1;
    return '<svg class="gl" aria-hidden="true"><use href="#gl' + idx + '"/></svg>';
  }

  function spriteHtml(used) {
    var syms = '';
    for (var i = 0; i < GLYPH_KEYS.length; i++) {
      if (used[i]) {
        syms += '<symbol id="gl' + i + '" viewBox="0 0 16 16"><path d="' + GLYPH_PATHS[i] + '"/></symbol>';
      }
    }
    return syms ? '<svg aria-hidden="true" style="display:none">' + syms + '</svg>' : '';
  }

  function itemHtml(pool, k, opts, up) {
    var e = pool[k];
    if (!e) return '';
    var cls = (opts && opts.cls) || 'item';
    var bare = !!(opts && opts.bare);
    var tail = (opts && opts.tail) || '';
    var labelOverride = (opts && opts.label) || '';
    var name = e[0];
    var page = e[1];
    var anchor = e[2];
    var q = e[3];
    var icon = e[4];
    var token = e[5];
    var sub = e[6];
    var dKind = e[7];
    var dKey = e[9] || '';

    var ic = iconTag(icon, CELL_ICON[cls] || 32, up, false);
    var shown = labelOverride || name;
    var label = token ? '<span class="' + esc(token) + '">' + esc(shown) + '</span>' : esc(shown);
    var subHtml = sub ? '<span class="sub">' + esc(sub) + '</span>' : '';
    var qStr = q ? '?q=' + q : '';
    var dKeyStr = dKind != null
      ? page + '\t' + name + '\t' + dKind + (dKey ? '\t' + dKey : '')
      : '';
    var dAttr = dKind != null
      ? ' data-d="' + esc(dKeyStr).replace(/\t/g, '&#9;') + '"'
      : '';
    var cell = '<a class="' + cls + '"' + dAttr + ' href="' + esc(up + page + '/index.html') +
      qStr + '#' + esc(anchor) + '">' + ic + '<span class="nm">' + label + subHtml + tail + '</span></a>';
    return bare ? cell : '<li>' + cell + '</li>';
  }

  function wpnLinkHtml(scope, rawKey, perks, up) {
    var s = String(rawKey || '');
    var hashIdx = s.indexOf('#');
    var k = (hashIdx >= 0 ? s.slice(hashIdx + 1) : s).trim();
    if (!k) return '';
    var qs = '';
    if (scope === 'sets') {
      if (k.indexOf('set:') !== 0) return '';
      qs = 's=sets&w=' + encodeURIComponent(k);
    } else if (scope === 'armor') {
      if (!/^\d+$/.test(k)) return '';
      qs = 's=armor&w=' + k;
    } else {
      if (!/^\d+$/.test(k)) return '';
      qs = 'w=' + k;
      var pks = [];
      (perks || []).forEach(function (p) {
        var ps = String(p || '');
        var hi = ps.indexOf('#');
        var pk = hi >= 0 ? ps.slice(hi + 1).trim() : '';
        if (/^\d+$/.test(pk)) pks.push(pk);
      });
      if (pks.length) qs += '&perks=' + pks.join(',');
    }
    return '<a class="to-wpn" href="' + esc(up + 'weapons/index.html?' + qs) +
      '" title="在军械库中查看与模拟属性" aria-label="在军械库中查看">军械库</a>';
  }

  function rigHtml(cells, tool) {
    var guns = 0;
    for (var i = 0; i < cells.length; i++) {
      if (cells[i].indexOf('item gun') !== -1) guns++;
    }
    var n = guns * 15 + (cells.length - guns) * 10;
    return '<div class="rig" style="--n:' + n + ';--c:' + cells.length + '">' +
      cells.join('') + (tool || '') + '</div>';
  }

  function groupHtml(title, cells, opts, used, up) {
    opts = opts || {};
    var n = opts.cols != null ? opts.cols : cells.length;
    var bar = '';
    if (title) {
      var mark = opts.icon
        ? '<img class="gl-img" src="' + esc(up + opts.icon) + '" alt="" width="32" height="32">'
        : glyphSvg(opts.key || title, used);
      bar = '<h3' + (opts.icon ? ' class="art"' : '') + '>' + mark + '<span>' + esc(title) + '</span></h3>';
    }
    return '<div class="slot" style="--n:' + n + '">' + bar +
      '<ul class="cells">' + cells.join('') + '</ul></div>';
  }

  function rowHtml(panels, cls) {
    return '<div class="slot-row' + (cls ? ' ' + cls : '') + '">' + panels.join('') + '</div>';
  }

  function peopleHtml(by) {
    return (by || []).map(function (pair) {
      var body = '<span class="nm">' + esc(pair[0]) + '</span>';
      return typeof pair[1] === 'string' && /^https?:\/\//i.test(pair[1])
        ? '<a class="who" href="' + esc(pair[1]) + '" target="_blank" rel="noopener">' + body + '</a>'
        : '<span class="who">' + body + '</span>';
    }).join('');
  }

  function facetsHtml(scenes, tags) {
    var out = '';
    if (scenes && scenes.length) {
      out += '<div><p class="by-label">适用环境</p><ul class="tags">' +
        scenes.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    }
    if (tags && tags.length) {
      out += '<div><p class="by-label">标签</p><ul class="tags">' +
        tags.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    }
    return out ? '<div class="facets">' + out + '</div>' : '';
  }

  function dimBtnHtml(m) {
    var skipped = m.skippedMods || [];
    var tip = skipped.length
      ? ' title="' + esc('通用模组（' + skipped.join('、') + '）未指定属性变体，导入后需在 DIM 内手动选择') + '"'
      : '';
    return '<a class="op dim" href="' + esc(dimUrl(m.dim)) + '"' + tip +
      ' target="_blank" rel="noopener">导入 DIM</a>';
  }

  function calcBtnHtml(season, slug, memberIdx, up) {
    var qs = 'from=' + encodeURIComponent(season) + '/' + encodeURIComponent(slug);
    if (memberIdx != null) qs += '&mi=' + memberIdx;
    return '<a class="op calc-go" href="' + esc(up + 'calc/index.html?' + qs) + '">攻防计算</a>';
  }

  function likeBtnHtml(season, slug) {
    return '<button class="op like" type="button" data-like="' + esc(season + '_' + slug) +
      '" aria-pressed="false" disabled><span aria-hidden="true">\u2665\ufe0e</span> <b></b></button>';
  }

  function coreMosaicHtml(pool, coreKeys, size, up, eager) {
    if (!coreKeys || !coreKeys.length) return '';
    if (coreKeys.length === 1) {
      var e = pool[coreKeys[0]];
      return e ? iconTag(e[4], size, up, eager) : '';
    }
    var tile = Math.floor((size - 6) / 2);
    var imgs = coreKeys.map(function (k) {
      var e = pool[k];
      return e ? iconTag(e[4], tile, up, eager) : '';
    }).join('');
    return '<span class="core-mosaic" style="--sz:' + size + 'px;--tile:' + tile + 'px">' + imgs + '</span>';
  }

  function statsCardHtml(stats, used) {
    var items = STATS.map(function (want, i) {
      var val = (stats && stats[i]) ? stats[i] : '—';
      return '<li>' + glyphSvg(want, used) + '<span class="nm">' + want +
        '</span><span class="val">' + esc(val) + '</span></li>';
    }).join('');
    return '<div class="slot stats-card" style="--n:3"><ul class="stats">' + items + '</ul></div>';
  }

  function blocksHtml(m, shard, ns, used, up) {
    var pool = shard.pool || {};
    var moves = shard.moves || {};
    var arts = shard.arts || {};
    var slots = m.slots || {};
    var out = [];

    var skills = [];
    (slots.grenade || []).forEach(function (k) { skills.push(itemHtml(pool, k, null, up)); });
    (slots.melee || []).forEach(function (k) { skills.push(itemHtml(pool, k, null, up)); });
    (slots.move || []).forEach(function (mvName) {
      var mvIcon = moves[mvName] || '';
      skills.push('<li><span class="item move">' +
        (mvIcon ? '<img src="' + esc(up + mvIcon) + '" alt="" width="32" height="32" loading="lazy">' : '') +
        '<span class="nm">' + esc(mvName) + '</span></span></li>');
    });
    (slots.classAbility || []).forEach(function (k) { skills.push(itemHtml(pool, k, null, up)); });

    var clsKey = (shard.clsPool && shard.clsPool[m.cls]) || m.clsKey;
    var elemKey = shard.elemPool && shard.elemPool[m.cls + '\t' + m.br];
    var ident = [
      itemHtml(pool, clsKey, null, up),
      itemHtml(pool, elemKey, { label: m.br }, up)
    ].filter(Boolean);
    skills = skills.filter(Boolean);
    var superCells = (slots.super || []).map(function (k) { return itemHtml(pool, k, null, up); }).filter(Boolean);
    var aspectCells = (slots.aspect || []).map(function (k) { return itemHtml(pool, k, null, up); }).filter(Boolean);
    var fragCells = (slots.fragment || []).map(function (k) { return itemHtml(pool, k, null, up); }).filter(Boolean);

    var row1 = [];
    if (ident.length) row1.push(groupHtml('职业', ident, { key: '职业' }, used, up));
    if (superCells.length) row1.push(groupHtml('超能', superCells, null, used, up));
    if (skills.length) row1.push(groupHtml('技能', skills, null, used, up));
    var row2 = [];
    if (aspectCells.length) row2.push(groupHtml('星相', aspectCells, null, used, up));
    if (fragCells.length) row2.push(groupHtml('碎片', fragCells, null, used, up));
    if (row1.length || row2.length) {
      out.push('<section class="block" id="' + ns + 'sec-1">');
      out.push('<h2 class="sect-label">职业</h2>');
      if (row1.length) out.push(rowHtml(row1));
      if (row2.length) out.push(rowHtml(row2));
      out.push('</section>');
    }

    var rigs = [];
    if (slots.exGun) {
      var exGunKey = slots.exGun[0];
      var exPerkKeys = slots.exGun[1] || [];
      var gunCell = itemHtml(pool, exGunKey, { cls: 'item gun', bare: true }, up);
      var exLink = wpnLinkHtml(
        'wpn',
        showOf(pool, exGunKey),
        exPerkKeys.map(function (pk) { return showOf(pool, pk); }),
        up
      );
      if (exPerkKeys.length) {
        var pCells = exPerkKeys.map(function (pk) {
          return itemHtml(pool, pk, { cls: 'item perk-cell', bare: true }, up);
        }).join('');
        rigs.push('<div class="rig ex-rig" style="--n:25;--c:2">' + gunCell +
          '<div class="ex-perks">' + pCells + '</div>' + exLink + '</div>');
      } else {
        rigs.push(rigHtml([gunCell], exLink));
      }
    }
    (slots.guns || []).forEach(function (g) {
      var gk = g[0];
      var pks = g[1] || [];
      var cells = [itemHtml(pool, gk, { cls: 'item gun', bare: true }, up)];
      pks.forEach(function (pk) {
        cells.push(itemHtml(pool, pk, { cls: 'item perk-cell', bare: true }, up));
      });
      var tool = wpnLinkHtml('wpn', showOf(pool, gk), pks.map(function (pk) { return showOf(pool, pk); }), up);
      rigs.push(rigHtml(cells, tool));
    });
    if (rigs.length) {
      out.push('<section class="block" id="' + ns + 'sec-2">');
      out.push('<h2 class="sect-label">武器</h2>');
      out.push(rowHtml(rigs));
      out.push('</section>');
    }

    if (slots.art && slots.artMods && slots.artMods.length) {
      var modCells = slots.artMods.map(function (k) { return itemHtml(pool, k, null, up); });
      out.push('<section class="block" id="' + ns + 'sec-3">');
      out.push('<h2 class="sect-label">神器模组</h2>');
      out.push(rowHtml([groupHtml(slots.art, modCells, { icon: arts[slots.art] || '' }, used, up)]));
      out.push('</section>');
    }

    var exArmor = slots.exArmor || [];
    var lead = [];
    if (exArmor.length) {
      var spiritsHtml = exArmor.length > 1
        ? '<div class="spirits">' + exArmor.slice(1).map(function (k) {
            return itemHtml(pool, k, { cls: 'item gear', bare: true }, up);
          }).join('') + '</div>'
        : '';
      lead.push('<li class="pair">' +
        itemHtml(pool, exArmor[0], { cls: 'item gear', bare: true }, up) +
        spiritsHtml + wpnLinkHtml('armor', showOf(pool, exArmor[0]), null, up) + '</li>');
    }
    (slots.sets || []).forEach(function (s) {
      var sk = s[0];
      var cnt = s[1];
      lead.push('<li>' +
        itemHtml(pool, sk, {
          cls: 'item set',
          bare: true,
          tail: '<span class="pc">' + esc(cnt) + '</span>'
        }, up) +
        wpnLinkHtml('sets', showOf(pool, sk), null, up) + '</li>');
    });
    var leadPanels = [];
    if (lead.length) {
      leadPanels.push(groupHtml('', lead, { cols: lead.length + (exArmor.length > 1 ? 1 : 0) }, used, up));
    }
    leadPanels.push(statsCardHtml(m.stats, used));

    out.push('<section class="block" id="' + ns + 'sec-4">');
    out.push('<h2 class="sect-label">护甲</h2>');
    out.push(rowHtml(leadPanels, 'lead'));
    var partPanels = [];
    var parts = slots.parts || {};
    PARTS.forEach(function (part) {
      var got = parts[part];
      if (got && got.length) {
        partPanels.push(groupHtml(
          PART_LABEL[part],
          got.map(function (k) { return itemHtml(pool, k, null, up); }),
          { key: part, cols: 1 },
          used,
          up
        ));
      }
    });
    if (partPanels.length) out.push(rowHtml(partPanels));
    out.push('</section>');

    if (m.notesHtml) {
      out.push('<section class="block" id="' + ns + 'sec-5">');
      out.push('<h2 class="sect-label">注解</h2>');
      out.push(m.notesHtml);
      out.push('</section>');
    }
    return out.join('\n');
  }

  function renderBuildHtml(build, shard, slug, opts) {
    opts = opts || {};
    var up = opts.up != null ? opts.up : '../../';
    var pool = shard.pool || {};
    var season = shard.season || '';
    var seasonCn = shard.seasonCn || '';
    var used = {};
    var tipSw = '<button class="toggle tipsw" type="button" data-tip-sw>详情开关</button>';
    var out = [];

    function buildHeadHtml(coreInner, title, topActsHtml, clsHtml, descHtml, tags, footActsHtml) {
      var byHtml = build.by && build.by.length
        ? '<span class="by-inline"><span class="by-label">推荐者</span>' + peopleHtml(build.by) + '</span>'
        : '';
      var fHtml = facetsHtml(build.sc, tags);
      var footInner = fHtml + (footActsHtml ? '<div class="head-acts">' + footActsHtml + '</div>' : '');
      var h = [
        '<header class="build-head is-view">',
        '<div class="core"><span class="node">' + coreInner + '</span></div>',
        '<div class="build-id">',
        '<div class="id-row"><h1>' + esc(title) + '</h1><div class="head-acts">' + topActsHtml + '</div></div>',
        '<p class="cls">' + clsHtml +
          '<span class="season">' + esc(season.toUpperCase()) + ' · ' + esc(seasonCn) + '</span>' +
          byHtml + '</p>'
      ];
      if (descHtml) h.push('<p class="desc">' + descHtml + '</p>');
      if (footInner) h.push('<div class="build-foot">' + footInner + '</div>');
      h.push('</div></header>');
      return h.join('\n');
    }

    if (build.set > 0) {
      var members = build.members || [];
      var whoSet = {};
      members.forEach(function (m) { whoSet[m.cls] = 1; });
      var who = CLASSES.filter(function (c) { return whoSet[c]; });
      var badge = who.length === 1
        ? iconTag(pool[shard.clsPool[who[0]]][4], 32, up, false) + esc(who[0])
        : '多职业';
      out.push(buildHeadHtml(
        coreMosaicHtml(pool, build.cores, 96, up, true),
        build.t,
        likeBtnHtml(season, slug) + '<span class="v-sep" aria-hidden="true"></span>' + tipSw,
        badge + ' · ' + members.length + ' 套 · ' + esc(build.tr),
        build.descHtml,
        build.tag
      ));
      if (build.verdictHtml) {
        out.push('<aside class="verdict"><p class="by-label">审核意见</p>\n' + build.verdictHtml + '\n</aside>');
      }
      if (build.introHtml) {
        out.push('<section class="block" id="why"><h2 class="sect-label">合集介绍</h2>\n' +
          build.introHtml + '\n</section>');
      }
      var brSet = {};
      members.forEach(function (m) { if (m.br) brSet[m.br] = 1; });
      var sameCls = who.length === 1;
      var sameBr = Object.keys(brSet).length === 1;
      out.push('<div class="set-wrap">');
      out.push('<nav class="set-list" aria-label="合集内的配装">');
      out.push('<p class="by-label">' + members.length + ' 套' +
        '<button class="toggle viewsw" type="button" data-setview aria-pressed="false">展开全部</button></p>');
      out.push('<ol>');
      members.forEach(function (m, i) {
        var n = i + 1;
        var brSlug = BRANCH[m.br] || m.br;
        var coreE = pool[m.core];
        var mtags = (m.tag || []).join('、');
        var whoHtml = '';
        if (!sameCls) {
          whoHtml = '<i class="who">' + esc(m.cls) + ' · <em class="el-' + esc(brSlug) + '">' + esc(m.br) + '</em></i>';
        } else if (!sameBr) {
          whoHtml = '<i class="who"><em class="el-' + esc(brSlug) + '">' + esc(m.br) + '</em></i>';
        }
        var subHtml = (whoHtml || mtags)
          ? '<small class="set-sub">' + whoHtml + (mtags ? '<span>' + esc(mtags) + '</span>' : '') + '</small>'
          : '';
        out.push('<li class="b-' + esc(brSlug) + '"><a href="#set-' + n + '">' +
          (coreE ? iconTag(coreE[4], 32, up, false) : '') +
          '<b>' + esc(m.t) + '</b>' + subHtml + '</a></li>');
      });
      out.push('</ol></nav><div class="set-body">');
      members.forEach(function (m, i) {
        var n = i + 1;
        var brSlug = BRANCH[m.br] || m.br;
        var role = (m.tag || []).join('、');
        var clsE = pool[shard.clsPool[m.cls]];
        out.push('<section class="set-one b-' + esc(brSlug) + '" id="set-' + n + '">');
        out.push('<header class="one-head">');
        out.push('<div class="id-row"><h2>' + esc(m.t) + '</h2><div class="head-acts">' +
          '<button class="op copy" type="button" data-member="' + i + '">复制配装</button>' +
          dimBtnHtml(m) +
          calcBtnHtml(season, slug, i, up) +
          '<button class="op shot" type="button" data-shot=".set-one">导出图片</button></div></div>');
        out.push('<p class="cls">' + (clsE ? iconTag(clsE[4], 32, up, false) : '') +
          esc(m.cls) + ' · <span class="el-' + esc(brSlug) + '">' + esc(m.br) + '</span>' +
          (role ? ' · ' + esc(role) : '') + '</p>');
        if (m.descHtml) out.push('<p class="desc">' + m.descHtml + '</p>');
        out.push('</header>');
        out.push(blocksHtml(m, shard, 'set' + n + '-', used, up));
        out.push('</section>');
      });
      out.push('</div></div>');
    } else {
      var m0 = build.members[0];
      var brSlug0 = BRANCH[m0.br] || m0.br;
      var coreE0 = pool[m0.core];
      var clsE0 = pool[shard.clsPool[m0.cls]];
      out.push(buildHeadHtml(
        coreE0 ? iconTag(coreE0[4], 96, up, true) : '',
        m0.t,
        likeBtnHtml(season, slug) + tipSw,
        (clsE0 ? iconTag(clsE0[4], 32, up, false) : '') +
          esc(m0.cls) + ' · <span class="el-' + esc(brSlug0) + '">' + esc(m0.br) + '</span> · ' +
          esc(build.tr),
        m0.descHtml,
        m0.tag,
        '<button class="op copy" type="button" data-member="0">复制配装</button>' +
          dimBtnHtml(m0) +
          calcBtnHtml(season, slug, null, up) +
          '<button class="op shot" type="button" data-shot="main">导出图片</button>'
      ));
      if (build.verdictHtml) {
        out.push('<aside class="verdict"><p class="by-label">审核意见</p>\n' + build.verdictHtml + '\n</aside>');
      }
      out.push(blocksHtml(m0, shard, '', used, up));
    }

    var body = out.join('\n');
    var spr = spriteHtml(used);
    return spr ? spr + '\n' + body : body;
  }

  function parseId(search, seasons) {
    var raw = new URLSearchParams(search || '').get('id') || '';
    var parts = raw.split('/');
    if (parts.length !== 2) return null;
    if (!seasons || !Object.prototype.hasOwnProperty.call(seasons, parts[0]) || !seasons[parts[0]]) return null;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(parts[1])) return null;
    return { season: parts[0], slug: parts[1] };
  }

  function renderError(main, msg) {
    main.className = '';
    main.removeAttribute('data-tier');
    main.innerHTML = '<section class="block" role="alert">' +
      '<h2 class="sect-label">配装未找到</h2>' +
      '<p class="empty">' + esc(msg || '配装不存在或已下架。') + '</p>' +
      '<p><a class="op" href="../index.html">返回配装推荐</a> ' +
      '<a class="op" href="../sets/index.html">查看配装合集</a></p>' +
      '</section>';
  }

  function updateNav(title, isSet, seasonCn) {
    var nav = document.querySelector('.site-nav');
    if (!nav) return;
    var homes = nav.querySelectorAll('a.home');
    if (homes.length >= 2) {
      homes[1].href = isSet ? '../sets/index.html' : '../index.html';
      homes[1].textContent = isSet ? '配装合集' : '配装推荐';
    }
    var cur = nav.querySelector('[aria-current="page"]');
    if (cur) {
      cur.textContent = title;
      if (seasonCn) {
        var step = nav.querySelector('.step');
        if (!step) {
          var sep = document.createElement('span');
          sep.className = 'sep';
          sep.textContent = '/';
          step = document.createElement('span');
          step.className = 'step';
          cur.parentNode.insertBefore(step, cur);
          cur.parentNode.insertBefore(sep, cur);
        }
        step.textContent = seasonCn;
      }
    }
  }

  function updateFooter(stamp) {
    var el = document.querySelector('.site-foot .stamp');
    if (!el || !stamp) return;
    el.textContent = '更新 ' + stamp;
  }

  function attachCopy(main, build, shard) {
    function tip(b, t) {
      b.dataset.tip = t;
      setTimeout(function () { delete b.dataset.tip; }, 1600);
    }
    main.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button.copy');
      if (!b) return;
      var idx = parseInt(b.dataset.member || '0', 10) || 0;
      var text = toMarkdown(build, idx, shard.pool);
      if (!navigator.clipboard) {
        var host = b.closest('.set-one') || main;
        var pre = host.querySelector('pre.src-fallback');
        if (!pre) {
          pre = document.createElement('pre');
          pre.className = 'src-fallback';
          host.appendChild(pre);
        }
        pre.textContent = text;
        pre.hidden = false;
        var r = document.createRange();
        r.selectNode(pre);
        var sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(r);
        }
        tip(b, '已选中，按 ⌘C');
        return;
      }
      navigator.clipboard.writeText(text).then(
        function () { tip(b, '已复制'); },
        function (x) { tip(b, '复制失败 ' + (x && x.name ? x.name : '')); }
      );
    });
  }

  function bootView(main) {
    var shards = {};
    var seasons = {};
    try { shards = JSON.parse(main.dataset.shards || '{}'); } catch {}
    try { seasons = JSON.parse(main.dataset.seasons || '{}'); } catch {}

    var parsed = parseId(location.search, seasons);
    if (!parsed) {
      renderError(main, '配装不存在或已下架。');
      return Promise.resolve(null);
    }

    var ver = shards[parsed.season] || '';
    var q = ver ? '?v=' + encodeURIComponent(ver) : '';
    var gzUrl = '../shards/' + parsed.season + '.json.gz' + q;

    return window.starsideBoot.loadGz(gzUrl).then(function (shard) {
      var build = shard && shard.builds && Object.prototype.hasOwnProperty.call(shard.builds, parsed.slug)
        ? shard.builds[parsed.slug]
        : null;
      if (!build) {
        renderError(main, '配装不存在或已下架。');
        return null;
      }
      var isSet = build.set > 0;
      var title = isSet ? build.t : build.members[0].t;
      var br = build.members[0].br;
      var brSlug = BRANCH[br] || br;

      main.className = (isSet ? 'set ' : '') + 'b-' + brSlug;
      main.dataset.tier = build.tr;
      main.dataset.buildId = parsed.season + '/' + parsed.slug;
      main.innerHTML = renderBuildHtml(build, shard, parsed.slug, { up: '../../' });

      document.title = title + ' · ' + (isSet ? '配装合集' : '配装推荐') + ' · Starside';
      updateNav(title, isSet, shard.seasonCn || '');
      updateFooter(build.u);
      attachCopy(main, build, shard);

      if (window.starsideLikes && typeof window.starsideLikes.mount === 'function') {
        window.starsideLikes.mount();
      }
      if (window.starsideTip && typeof window.starsideTip.paint === 'function') {
        window.starsideTip.paint();
      }
      if (isSet && window.starsideSet && typeof window.starsideSet.init === 'function') {
        window.starsideSet.init(main);
      }
      return build;
    }).catch(function (err) {
      console.error('配装详情载入失败', err);
      renderError(main, '配装数据载入失败：' + (err && err.message ? err.message : String(err)));
      return null;
    });
  }

  if (typeof document !== 'undefined') {
    var viewMain = document.getElementById('build-view');
    if (viewMain && window.starsideBoot) {
      bootView(viewMain);
    }
  }

  return {
    toMarkdown: toMarkdown,
    dimUrl: dimUrl,
    renderBuildHtml: renderBuildHtml,
    parseId: parseId,
    bootView: bootView
  };
});
