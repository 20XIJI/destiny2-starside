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
})();
