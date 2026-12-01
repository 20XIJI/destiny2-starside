/* 配装子系统统一 .json.gz 引导器：
   现代浏览器经 Cache API（starside-builds-v1）+ DecompressionStream('gzip') 加载并校验 ver；
   file:// 或无 DecompressionStream 环境降级注入 .js 兜底。所有失败显式 reject，不静默吞错。 */
(function () {
  'use strict';

  var CACHE_NAME = 'starside-builds-v1';
  var IS_LOCAL = typeof location !== 'undefined'
    && (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  var mem = Object.create(null);
  var inflight = Object.create(null);

  function decodeGz(buf) {
    var head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    if (head.length < 2 || head[0] !== 31 || head[1] !== 139) {
      return Promise.resolve(new TextDecoder().decode(buf));
    }
    if (typeof DecompressionStream !== 'function') {
      return Promise.reject(new Error('浏览器不支持 DecompressionStream'));
    }
    return new Response(
      new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).text();
  }

  function loadScript(src, globalKey) {
    if (globalKey && window[globalKey]) {
      return Promise.resolve(window[globalKey]);
    }
    if (!src) {
      return Promise.reject(new Error('缺少降级脚本地址'));
    }
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () {
        if (globalKey && !window[globalKey]) {
          reject(new Error('降级脚本未提供 ' + globalKey + '：' + src));
          return;
        }
        resolve(globalKey ? window[globalKey] : null);
      };
      s.onerror = function () {
        s.remove();
        reject(new Error('脚本载入失败：' + src));
      };
      document.head.appendChild(s);
    });
  }

  function loadGz(url, fallbackJsUrl, globalKey) {
    var absUrl = new URL(url, document.baseURI).href;
    if (mem[absUrl]) {
      return Promise.resolve(mem[absUrl]);
    }
    if (inflight[absUrl]) {
      return inflight[absUrl];
    }

    var isFile = typeof location !== 'undefined' && location.protocol === 'file:';
    if (isFile || typeof DecompressionStream !== 'function' || typeof fetch !== 'function') {
      var fbUrl = fallbackJsUrl ? new URL(fallbackJsUrl, document.baseURI).href : '';
      var fbPromise = loadScript(fbUrl, globalKey).then(function (data) {
        mem[absUrl] = data;
        delete inflight[absUrl];
        return data;
      }, function (err) {
        delete inflight[absUrl];
        throw err;
      });
      inflight[absUrl] = fbPromise;
      return fbPromise;
    }

    var expectedVer = new URL(absUrl).searchParams.get('v') || '';
    var base = absUrl.split('?')[0];
    var prefix = base + '?v=';
    var useCache = !IS_LOCAL && typeof caches !== 'undefined';
    var hit = false;
    var pre = (typeof window !== 'undefined' && window.__ssPre && window.__ssPre[absUrl]) || null;
    if (pre) {
      delete window.__ssPre[absUrl];
    }

    var fromCache = pre
      ? pre.then(function (res) {
          if (res && res.e) { throw res.e; }
          if (res && res.b) {
            hit = !!res.h;
            return res.b;
          }
          return null;
        })
      : (useCache
          ? caches.open(CACHE_NAME).then(function (c) {
              return c.match(absUrl).then(function (r) { return r ? r.arrayBuffer() : null; });
            }).catch(function () { return null; })
          : Promise.resolve(null));

    var p = fromCache.then(function (buf) {
      if (buf) {
        if (!pre) { hit = true; }
        return buf;
      }
      return fetch(absUrl).then(function (r) {
        if (!r.ok) {
          throw new Error('HTTP ' + r.status + ' ' + absUrl);
        }
        return r.arrayBuffer();
      });
    }).then(function (buf) {
      return decodeGz(buf).then(function (txt) {
        var data = JSON.parse(txt);
        if (!data || typeof data !== 'object') {
          throw new Error('数据格式错误：' + absUrl);
        }
        if (expectedVer && data.ver !== expectedVer) {
          throw new Error('数据版本不匹配：期望 ' + expectedVer + '，实际 ' + data.ver);
        }
        if (useCache && !hit) {
          caches.open(CACHE_NAME).then(function (c) {
            return c.put(absUrl, new Response(buf)).then(function () {
              return c.keys();
            }).then(function (ks) {
              return Promise.all(ks.filter(function (k) {
                return (k.url === base || k.url.indexOf(prefix) === 0) && k.url !== absUrl;
              }).map(function (k) { return c.delete(k); }));
            });
          }).catch(function () {});
        }
        mem[absUrl] = data;
        delete inflight[absUrl];
        return data;
      });
    }).catch(function (err) {
      if (useCache && hit) {
        caches.open(CACHE_NAME).then(function (c) { return c.delete(absUrl); }).catch(function () {});
      }
      delete inflight[absUrl];
      throw err;
    });

    inflight[absUrl] = p;
    return p;
  }

  var api = window.starsideBoot || {};
  api.CACHE = CACHE_NAME;
  api.loadGz = loadGz;
  window.starsideBoot = api;
})();;
/* 悬停详情：指到一件装备，把它在站内那一页上的说明就地摆出来。
   配装详情页与配装工具共用这一份——两处的格子形状不同（那边是 <a>，这边是
   <button>），但要做的事一样，实现只留一份。

   契约只有一条：**格子上带 data-d，值是「页面\t名字\t分节」**。生成器给详情页的
   格子写上它（item()），form.js 给填表页的格子写上它（fill()）。这一份脚本因此
   不必认识行、槽位与词表。

   说明另存文件，不进页面也不进词表。照 assets/search.js 那条约定，不提前预取，
   仅在首次悬停或聚焦到格子时按需加载；还没到时面板写「载入中」，到了就地补上。

   详情页通过 data-live 拉取 builds/desc-live.json.gz；填表页另带 data-form，
   未命中 live 表时再按需二阶拉取 builds/desc-form.json.gz（file:// 等环境兜底 builds/desc.js）。 */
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

  /* 关掉之后连说明都不预取——填表页那份两兆，不想看详情的人不该下它。
     开关记在 localStorage，与点赞去重同一条约定：换浏览器要重新关一次。 */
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

  /* 说明还没到时照样立起面板，名字那一行照写，正文先写一句状态：指着格子却什么
     都不出，读者分不清是没有说明还是还在路上。说明表到了而里面没有这一条，才不弹。 */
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
    // 指着选择器里的候选时，面板是选择器的末栏；指着格子本身时，插在这一格
    // 所在行的下面。
    var pick = el.closest('.picker');
    if (pick) {
      if (box.parentNode !== pick) pick.appendChild(box);
    } else {
      // 展开的选择器挂在同一个锚点的 afterend 上，所以那一行开着选择器时要跟在
      // 它后面插——照着锚点插会把面板挤进格子与选择器之间，点开一格、鼠标滑开再
      // 滑回来就看到说明压在选择器上面。次序恒为格子、选择器、说明。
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

  /* 开关的契约与格子那条同形：**页面出一枚带 data-tip-sw 的按钮**，这一份脚本
     只管按下之后怎么样。详情页把它挂在标题那一行，填表页挂在右下角那一条。
     aria-pressed 为真即详情开着，两处的样式表都照这一位上色；缺省开着，
     localStorage 里没有 tipoff 就是开。 */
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

  /* 页面还没载完时指针就停在格子上：那一下 pointerover 发生在这份脚本挂上监听之前，
     指针不动就不会再来一次，面板要等读者挪一下才出。挂好之后按 :hover 现找一次
     指针底下那一格——:hover 由浏览器维护，不管当时有没有人在听。 */
  var under = document.querySelectorAll(':hover');
  var hit0 = under.length && under[under.length - 1].closest('[data-d]');
  if (hit0) draw(hit0);

  /* 截图。契约与上面两条同形：**页面出一枚带 data-shot 的按钮，值是要截的那一块的
     选择器**——详情页 main、合集里的 section.set-one、填表页 #sheet。这一份脚本只管
     按下之后怎么样，不认识行、槽位与词表。

     shot.js 点了才拉：它自己两百来行，加上要 fetch 回来内联的两份样式表与四十来张图，
     不看图的人一个字节都不该下。路径按自己的 src 现算，与上面 desc.js 那条同一个理由。

     出图要几百毫秒，期间按钮置灰并在旁边写一句，照填表页 #copy-tip 那条约定。
     **出错就把话显出来**：图少一张、字体没内联上都是静默的，不显就没人知道。 */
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
    /* 合集里一页有 N 套，每套一枚按钮：从按钮往上找那一套，别拿到第一套去。 */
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

  // 填表页关掉选择器时要连面板一起收：那一整块连同它的末栏都从文档里摘掉了，
  // 面板留在变量里指着一个已经不在的父节点。
  window.starsideTip = { hide: hide, paint: paint };
})();;
/* 合集详情页的两种视图：默认主从（左目录右配装），一枚按钮切竖排。

   **收起没选中的那几套是在这里施加的，不写进 HTML**——与列组页、折线图页
   「默认隐藏由 app.js 加载时施加」同一条约定：无 JS 时这一页天然就是竖排，
   三套全部可读，#set-3 照旧跳得到。

   配装页不引 app.js（为一枚按钮多下 5 KB 不值），所以站头让位那一下在这里自己
   量：左栏要贴在站头底下，而 site.css 里 --stick 的缺省值比实测矮一截。 */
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
/* 配装点赞客户端：索引页、合集页与详情页共用。
   本地状态与待确认操作存同一键（lk<id>）；IndexedDB starside-likes 事务协调跨标签页序号；
   赞数按北京时间小时缓存于 localStorage.lkm，写入确认后清缓存并重读。 */
(function () {
  'use strict';

  var me = typeof document !== 'undefined' && document.currentScript;
  var API = (me && me.dataset && me.dataset.api)
    || 'https://dea-mods-d1g0j2rile2323f73.service.tcloudbase.com/api';

  var C = [];
  var H = new Date(Date.now() + 288e5).toISOString().slice(0, 13);
  var M = null;
  var loadError = null;
  var loading = false;

  function show(el, v) {
    (el.querySelector('b') || el).textContent = v;
  }

  function key(id) {
    return 'lk' + id;
  }

  function save() {
    try { localStorage.setItem('lkm', JSON.stringify({ h: H, m: M })); } catch {}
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
      var s = state(el.dataset.like);
      if (el.tagName === 'BUTTON') {
        el.setAttribute('aria-pressed', s.on ? 'true' : 'false');
        if (!canLike()) {
          el.disabled = true;
          show(el, '浏览器不支持安全点赞');
          return;
        }
      }
      show(el, s.pending
        ? (el.tagName === 'BUTTON' ? '结果未知（点击重试确认）' : '结果未知')
        : M
          ? (M[el.dataset.like] || 0)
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
        el.disabled = disabled;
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

  function load() {
    if (loading) return;
    loading = true;
    buttons(true);
    fetch(API + '?a=likes').then(json).then(function (m) {
      if (!m || typeof m !== 'object' || Array.isArray(m) || m.error) {
        throw Error((m && m.error) || '赞数格式错误');
      }
      M = m;
      loadError = null;
      loading = false;
      save();
      paint();
      buttons(false);
    }).catch(function (x) {
      M = null;
      loadError = x;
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
    if (c && c.h === H && c.m && typeof c.m === 'object' && !Array.isArray(c.m)) {
      M = c.m;
      paint();
      buttons(false);
    } else {
      paint();
      load();
    }
  }

  window.addEventListener('storage', function (e) {
    if (e.key && e.key.slice(0, 2) === 'lk') paint();
  });

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button.like');
    if (!b || b.disabled) return;
    var id = b.dataset.like;
    var same = C.filter(function (el) { return el.dataset.like === id; });
    var bs = same.filter(function (el) { return el.tagName === 'BUTTON'; });
    bs.forEach(function (el) { el.disabled = true; });
    var s;
    sync(function () {
      var v = state(id);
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
      if (!s) { load(); return null; }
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
        if (changed) { M = null; load(); }
        else same.forEach(render);
      });
    }).catch(function (x) {
      same.forEach(function (el) {
        show(el, s
          ? '结果未知，点击重试确认：' + x
          : '本地事务失败，请刷新检查待确认状态：' + x);
      });
    }).finally(function () {
      bs.forEach(function (el) {
        if (!el.dataset.likeError) el.disabled = false;
      });
    });
  });

  window.starsideLikes = { mount: mount, refresh: load };
  mount();
})();;
/* 配装统一详情渲染器：builds/view/index.html 专用。
   从 builds/shards/<season>.json.gz 加载单季数据包，按 convert-build.py 的精确 DOM 结构
   渲染单套配装与多套合集，按需生成未着色 Markdown（toMarkdown）与 DIM 导出链接（dimUrl）。 */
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
    '胸甲': '胸部护甲',
    '腿部': '腿部护甲',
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

    var hasCls = m.clsKey || slots.super !== undefined || slots.aspect !== undefined
      || slots.fragment !== undefined || slots.grenade !== undefined
      || slots.melee !== undefined || slots.move !== undefined
      || slots.classAbility !== undefined || emptySects.indexOf('职业') !== -1;
    if (hasCls) {
      out.push('', '## 职业', '');
      if (m.clsKey) out.push('职业：' + showOf(p, m.clsKey));
      if (slots.super !== undefined) {
        out.push('超能：' + slots.super.map(function (k) { return showOf(p, k); }).join('、'));
      }
      if (slots.aspect !== undefined) {
        out.push('星相：' + slots.aspect.map(function (k) { return showOf(p, k); }).join('、'));
      }
      if (slots.fragment !== undefined) {
        out.push('碎片：' + slots.fragment.map(function (k) { return showOf(p, k); }).join('、'));
      }
      if (slots.grenade !== undefined) {
        out.push('手雷：' + slots.grenade.map(function (k) { return showOf(p, k); }).join('、'));
      }
      if (slots.melee !== undefined) {
        out.push('近战：' + slots.melee.map(function (k) { return showOf(p, k); }).join('、'));
      }
      if (slots.move !== undefined) {
        out.push('移动：' + slots.move.join('、'));
      }
      if (slots.classAbility !== undefined) {
        out.push('职业技能：' + slots.classAbility.map(function (k) { return showOf(p, k); }).join('、'));
      }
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

    var ic = iconTag(icon, CELL_ICON[cls] || 32, up, false);
    var shown = labelOverride || name;
    var label = token ? '<span class="' + esc(token) + '">' + esc(shown) + '</span>' : esc(shown);
    var subHtml = sub ? '<span class="sub">' + esc(sub) + '</span>' : '';
    var qStr = q ? '?q=' + q : '';
    var dAttr = dKind != null
      ? ' data-d="' + esc(page + '\t' + name + '\t' + dKind).replace(/\t/g, '&#9;') + '"'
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
      '" title="在装备库中查看与模拟属性" aria-label="在装备库中查看">装备库 ↗</a>';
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
      return pair[1]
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
    ];

    out.push('<section class="block" id="' + ns + 'sec-1">');
    out.push('<h2 class="sect-label">职业</h2>');
    out.push(rowHtml([
      groupHtml('职业', ident, { key: '职业' }, used, up),
      groupHtml('超能', (slots.super || []).map(function (k) { return itemHtml(pool, k, null, up); }), null, used, up),
      groupHtml('技能', skills, null, used, up)
    ]));
    out.push(rowHtml([
      groupHtml('星相', (slots.aspect || []).map(function (k) { return itemHtml(pool, k, null, up); }), null, used, up),
      groupHtml('碎片', (slots.fragment || []).map(function (k) { return itemHtml(pool, k, null, up); }), null, used, up)
    ]));
    out.push('</section>');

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
    out.push('<section class="block" id="' + ns + 'sec-2">');
    out.push('<h2 class="sect-label">武器</h2>');
    out.push(rowHtml(rigs));
    out.push('</section>');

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

    if (build.set > 0) {
      var members = build.members || [];
      var whoSet = {};
      members.forEach(function (m) { whoSet[m.cls] = 1; });
      var who = CLASSES.filter(function (c) { return whoSet[c]; });
      var badge = who.length === 1
        ? iconTag(pool[shard.clsPool[who[0]]][4], 32, up, false) + esc(who[0])
        : '多职业';
      out.push('<header class="build-head">');
      out.push('<div class="core"><span class="node">' +
        coreMosaicHtml(pool, build.cores, 96, up, true) +
        '</span><p class="by-label">推荐者：</p>' + peopleHtml(build.by) + '</div>');
      out.push('<div class="build-id">');
      out.push('<div class="id-row"><h1>' + esc(build.t) + '</h1><div class="head-acts">' +
        likeBtnHtml(season, slug) + tipSw + '</div></div>');
      out.push('<p class="cls">' + badge + ' · ' + members.length + ' 套 · ' + esc(build.tr) +
        '<span class="season">' + esc(season.toUpperCase()) + ' · ' + esc(seasonCn) + '</span></p>');
      if (build.descHtml) out.push('<p class="desc">' + build.descHtml + '</p>');
      out.push(facetsHtml(build.sc, build.tag));
      out.push('</div></header>');
      if (build.verdictHtml) {
        out.push('<aside class="verdict"><p class="by-label">审核意见</p>\n' + build.verdictHtml + '\n</aside>');
      }
      if (build.introHtml) {
        out.push('<section class="block" id="why"><h2 class="sect-label">合集介绍</h2>\n' +
          build.introHtml + '\n</section>');
      }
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
        out.push('<li class="b-' + esc(brSlug) + '"><a href="#set-' + n + '">' +
          (coreE ? iconTag(coreE[4], 32, up, false) : '') +
          '<i class="who">' + esc(m.cls) + '<em class="el-' + esc(brSlug) + '">' + esc(m.br) + '</em></i>' +
          '<b>' + esc(m.t) + '</b>' + (mtags ? '<span>' + esc(mtags) + '</span>' : '') + '</a></li>');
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
          '<button class="op shot" type="button" data-shot=".set-one">截图</button></div></div>');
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
      out.push('<header class="build-head">');
      out.push('<div class="core"><span class="node">' +
        (coreE0 ? iconTag(coreE0[4], 96, up, true) : '') +
        '</span><p class="by-label">推荐者：</p>' + peopleHtml(build.by) + '</div>');
      out.push('<div class="build-id">');
      out.push('<div class="id-row"><h1>' + esc(m0.t) + '</h1><div class="head-acts">' +
        likeBtnHtml(season, slug) +
        '<button class="op copy" type="button" data-member="0">复制配装</button>' +
        dimBtnHtml(m0) +
        '<button class="op shot" type="button" data-shot="main">截图</button>' +
        tipSw + '</div></div>');
      out.push('<p class="cls">' + (clsE0 ? iconTag(clsE0[4], 32, up, false) : '') +
        esc(m0.cls) + ' · <span class="el-' + esc(brSlug0) + '">' + esc(m0.br) + '</span> · ' +
        esc(build.tr) + '<span class="season">' + esc(season.toUpperCase()) + ' · ' + esc(seasonCn) + '</span></p>');
      if (m0.descHtml) out.push('<p class="desc">' + m0.descHtml + '</p>');
      out.push(facetsHtml(build.sc, m0.tag));
      out.push('</div></header>');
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

  function updateFooter(stamp, footNote) {
    var el = document.querySelector('.site-foot .stamp');
    if (!el || !stamp) return;
    el.textContent = '更新 ' + stamp;
    var p = el.parentNode;
    if (p && footNote) {
      while (el.nextSibling) p.removeChild(el.nextSibling);
      p.appendChild(document.createTextNode('，' + footNote));
    }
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
    var fbUrl = '../shards/' + parsed.season + '.js' + q;

    return window.starsideBoot.loadGz(gzUrl, fbUrl, 'starsideShard_' + parsed.season).then(function (shard) {
      var build = shard && shard.builds && shard.builds[parsed.slug];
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
      main.innerHTML = renderBuildHtml(build, shard, parsed.slug, { up: '../../' });

      document.title = title + ' · ' + (isSet ? '配装合集' : '配装推荐') + ' · Starside';
      updateNav(title, isSet, shard.seasonCn || '');
      updateFooter(build.u, build.foot || '');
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
