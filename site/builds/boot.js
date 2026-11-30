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
})();
