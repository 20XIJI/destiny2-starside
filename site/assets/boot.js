/* 站点统一 .json.gz 引导器：
   经 Cache API（starside-data-v1）+ DecompressionStream('gzip') 加载并解压 JSON 载荷；
   支持部署偏斜保护（tcbgw 缓存窗内收到新版本时按 data.v 写缓存并清理旧键，不污染旧 ?v=）；
   file:// 或无 DecompressionStream 环境自动降级注入 fallbackJs。所有失败显式 reject。 */
(function () {
  'use strict';

  var CACHE_NAME = 'starside-data-v1';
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

  function noGz() {
    return (typeof location !== 'undefined' && location.protocol === 'file:')
      || typeof DecompressionStream !== 'function'
      || typeof fetch !== 'function';
  }

  function loadScript(src, globalKey, onEl) {
    if (globalKey && window[globalKey]) {
      return Promise.resolve(window[globalKey]);
    }
    if (!src) {
      return Promise.reject(new Error('缺少降级脚本地址'));
    }
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      if (onEl) onEl(s);
      s.src = src;
      s.onload = function () {
        if (globalKey && !window[globalKey]) {
          reject(new Error('降级脚本未提供 ' + globalKey + '：' + src));
          return;
        }
        resolve(globalKey ? window[globalKey] : null);
      };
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

  function load(url, ver, fallbackJs, globalKey) {
    var absFull = resolveUrl(url);
    var base = absFull.split('?')[0];
    var v = ver ? String(ver) : '';
    var reqUrl = v ? base + '?v=' + encodeURIComponent(v) : absFull;
    var prefix = base + '?v=';

    if (Object.prototype.hasOwnProperty.call(mem, base)) {
      return Promise.resolve(mem[base]);
    }
    if (inflight[base]) {
      return inflight[base];
    }

    if (noGz()) {
      var fbUrl = fallbackJs ? resolveUrl(fallbackJs) : '';
      var fbPromise = loadScript(fbUrl, globalKey).then(function (data) {
        mem[base] = data;
        delete inflight[base];
        return data;
      }, function (err) {
        delete inflight[base];
        throw err;
      });
      inflight[base] = fbPromise;
      return fbPromise;
    }

    var useCache = !isLocalHost() && typeof caches !== 'undefined';
    var hit = false;
    var pre = (typeof window !== 'undefined' && window.__ssPre && window.__ssPre[reqUrl]) || null;
    if (pre) {
      delete window.__ssPre[reqUrl];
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
      : ((useCache && v)
          ? caches.open(CACHE_NAME).then(function (c) {
              return c.match(reqUrl).then(function (r) { return r ? r.arrayBuffer() : null; });
            }).catch(function () { return null; })
          : Promise.resolve(null));

    var p = fromCache.then(function (buf) {
      if (buf) {
        if (!pre) { hit = true; }
        return buf;
      }
      return fetch(reqUrl).then(function (r) {
        if (!r.ok) {
          throw new Error('HTTP ' + r.status + ' ' + reqUrl);
        }
        return r.arrayBuffer();
      });
    }).then(function (buf) {
      return decodeGz(buf).then(function (txt) {
        var data = JSON.parse(txt);
        if (!data || typeof data !== 'object') {
          throw new Error('数据格式错误：' + reqUrl);
        }
        var dataVer = (typeof data.v === 'string' && data.v) ? data.v : '';
        var storeVer = dataVer || v;
        var storeUrl = storeVer ? base + '?v=' + encodeURIComponent(storeVer) : base;
        var skewed = !!(dataVer && v && dataVer !== v);

        if (useCache && (!hit || skewed)) {
          caches.open(CACHE_NAME).then(function (c) {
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
        mem[base] = data;
        delete inflight[base];
        return data;
      });
    }).catch(function (err) {
      if (useCache && hit) {
        caches.open(CACHE_NAME).then(function (c) { return c.delete(reqUrl); }).catch(function () {});
      }
      delete inflight[base];
      throw err;
    });

    inflight[base] = p;
    return p;
  }

  function ensurePinyin(cb, opts) {
    if (window.starsidePy) { pyState = 2; return; }
    if (cb && pyWait.indexOf(cb) < 0) pyWait.push(cb);
    var onErr = opts && opts.onError;
    if (onErr && pyErr.indexOf(onErr) < 0) pyErr.push(onErr);
    if (pyState) return;
    pyState = 1;
    var f = noGz() ? 'pinyin.js' : 'pinyin-match.js';
    var base = (opts && opts.base) || BOOT_SRC;
    var l = !base && document.querySelector('link[href$="assets/site.css"]');
    var src = base ? new URL(f, base).href
      : (l ? l.href.replace('assets/site.css', 'assets/' + f) : resolveUrl('assets/' + f));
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
    loadScript(src, null, function (s) { el = s; }).then(function () {
      if (window.starsidePy) { done(); return; }
      var r = window.starsidePyReady;
      if (r && r.then) return r.then(done, fail);
      fail(new Error(src));
    }, fail);
  }

  var api = window.starsideBoot || {};
  api.DATA_CACHE = CACHE_NAME;
  api.load = load;
  api.ensurePinyin = ensurePinyin;
  window.starsideBoot = api;
})();
