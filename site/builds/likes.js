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
})();
