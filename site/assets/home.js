function unpack(list) {
  var out = [], page = null, sect = null, last = new Map();
  list.forEach(function (r) {
    if (!Array.isArray(r)) {
      if (r.u) { page = r; out.push(r); }
      else sect = r;
      return;
    }
    var n = r[0], x;
    if (r.length === 1) x = last.get(n);
    else {
      var at = r[1].indexOf('¶');
      x = at < 0 ? r[1] : r[1].slice(0, at) + n + r[1].slice(at + 1);
    }
    last.set(n, x);
    var rec = { u: page.u, a: sect.a, l: sect.l, n: n, x: x };
    if (r.length > 2 && r[2]) rec.p = r[2];
    out.push(rec);
  });
  return out;
}

function isDdc(pages, r) {
  return !!(r.c || (pages[r.u] && pages[r.u].c));
}

function libJump(q, rows) {
  var WPN_HIT = /^(exotic-weapon|shopping-(primary|special|heavy)|weapon-|legendary-)/;
  for (var i = 0; i < rows.length; i++) {
    if (WPN_HIT.test(rows[i].u)) {
      return { u: 'weapons/index.html', n: q, x: '按名称、Perk、属性检索与模拟', jump: 1 };
    }
  }
  return null;
}

function ranked(index, pages, terms, hit, q, mode) {
  var scope = mode || 'all';
  var wantName = scope !== 'body';
  var wantBody = scope !== 'name';
  var top = [], named = [], rest = [];
  var py = typeof window !== 'undefined' && window.starsidePy;
  var expanded = (py && typeof py.expand === 'function' && terms.length)
    ? terms.map(function (t) {
        var alts = py.expand(t);
        return alts.length ? alts.map(function (a) { return a.toLowerCase(); }) : null;
      })
    : null;
  if (expanded && !expanded.some(Boolean)) expanded = null;
  function hitText(hay, list) {
    if (hit(hay, list)) return true;
    if (!expanded) return false;
    for (var i = 0; i < list.length; i++) {
      if (hay.indexOf(list[i]) !== -1) continue;
      var alts = expanded[i];
      if (!alts) return false;
      var ok = false;
      for (var j = 0; j < alts.length; j++) {
        if (hay.indexOf(alts[j]) !== -1) { ok = true; break; }
      }
      if (!ok) return false;
    }
    return true;
  }
  function nameOk(r) {
    if (py) {
      if (py.hit(r.n, terms)) return true;
      if (r.p && terms.length > 1) {
        return terms.every(function (t) { return py.hit(r.n, [t]) || py.hit(r.p, [t]); });
      }
      return false;
    }
    if (hit(r._n, terms)) return true;
    return !!(r.p && terms.length > 1 && hit(r.p.toLowerCase() + ' ' + r._n, terms));
  }
  var coveredParents = null;
  function markParent(r) {
    if (!r.p) return;
    if (!coveredParents) coveredParents = Object.create(null);
    coveredParents[r.u + '\0' + r.a + '\0' + r.p] = 1;
  }
  index.forEach(function (r) {
    if (!r.n) {
      var extra = r.k ? ' ' + r.k.toLowerCase() : '';
      var titleHay = (r._title != null ? r._title : r._t) + extra;
      var descHay = (r._desc != null ? r._desc : r._t) + extra;
      if (scope === 'name') { if (hitText(titleHay, terms)) top.push(r); }
      else if (scope === 'body') { if (hitText(descHay, terms)) rest.push(r); }
      else if (hitText(r._t + extra, terms)) top.push(r);
    } else if (wantName && nameOk(r)) {
      named.push(r);
      markParent(r);
    } else if (wantBody && hitText(r._x, terms)) {
      rest.push(r);
      markParent(r);
    }
  });
  if (coveredParents && rest.length) {
    rest = rest.filter(function (r) {
      return !(r.n && coveredParents[r.u + '\0' + r.a + '\0' + r.n]);
    });
  }
  function cmp(a, b) {
    return (isDdc(pages, a) ? 0 : 1) - (isDdc(pages, b) ? 0 : 1);
  }
  top.sort(cmp);
  named.sort(cmp);
  rest.sort(cmp);
  var jump = wantName ? (libJump(q, named) || libJump(q, top)) : null;
  if (!jump) return top.concat(named, rest);
  var lane = named.length ? named : top;
  var at = 0;
  while (at < lane.length && isDdc(pages, lane[at])) at++;
  if (named.length) {
    return top.concat(named.slice(0, at), [jump], named.slice(at), rest);
  }
  return top.slice(0, at).concat([jump], top.slice(at), rest);
}

export default function init(box, deps) {
  var words = deps.words, hit = deps.hit;

  var SNIP = 140;
  var FIT = 48;
  var CAP = 40;

  function snip(text, terms) {
    var low = text.toLowerCase(), at = -1;
    terms.forEach(function (t) {
      var i = low.indexOf(t);
      if (i >= 0 && (at < 0 || i < at)) at = i;
    });
    var from = Math.max(0, at - FIT, Math.min(at - 16, text.length - SNIP));
    return (from > 0 ? '…' : '') + text.slice(from, from + SNIP)
      + (from + SNIP < text.length ? '…' : '');
  }

  function light(box, text, terms) {
    var low = text.toLowerCase(), at = 0;
    for (;;) {
      var best = -1, len = 0;
      terms.forEach(function (t) {
        var i = low.indexOf(t, at);
        if (i >= 0 && (best < 0 || i < best || (i === best && t.length > len))) {
          best = i;
          len = t.length;
        }
      });
      if (best < 0) break;
      if (best > at) box.appendChild(document.createTextNode(text.slice(at, best)));
      var m = document.createElement('mark');
      m.textContent = text.slice(best, best + len);
      box.appendChild(m);
      at = best + len;
    }
    if (at < text.length) box.appendChild(document.createTextNode(text.slice(at)));
  }

  function home(box) {
    var mode = 'name';
    var shell = typeof box.querySelector === 'function' ? box.querySelector('.hero-shell') : null;
    var wrap, input, clearBtn, cancelBtn, scopeBtns, panel, count, body, list, more;
    if (shell) {
      wrap = shell.querySelector('.hero-input-wrap');
      input = shell.querySelector('.tool-search');
      clearBtn = shell.querySelector('.hero-clear');
      cancelBtn = shell.querySelector('.hero-cancel');
      scopeBtns = Array.prototype.slice.call(shell.querySelectorAll('.hero-scope-btn'));
      panel = shell.querySelector('.hero-panel');
      count = shell.querySelector('.tool-count');
      body = shell.querySelector('.hero-panel-body');
      list = shell.querySelector('#hero-hits');
      more = shell.querySelector('.hits-more');
    } else {
      shell = document.createElement('div');
      shell.className = 'hero-shell';

      wrap = document.createElement('div');
      wrap.className = 'hero-input-wrap';

      input = document.createElement('input');
      input.type = 'search';
      input.className = 'tool-search';
      input.placeholder = '搜索全站资料';
      input.setAttribute('aria-label', '搜索全站资料');
      input.setAttribute('enterkeyhint', 'search');
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-expanded', 'false');
      input.setAttribute('aria-controls', 'hero-hits');

      var scope = document.createElement('div');
      scope.className = 'hero-scope';
      scope.setAttribute('role', 'group');
      scope.setAttribute('aria-label', '搜索范围');

      scopeBtns = [
        ['name', '名称'],
        ['body', '详情'],
        ['all', '全部'],
      ].map(function (pair) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hero-scope-btn';
        btn.setAttribute('data-mode', pair[0]);
        btn.setAttribute('aria-pressed', pair[0] === mode ? 'true' : 'false');
        btn.textContent = pair[1];
        scope.appendChild(btn);
        return btn;
      });

      wrap.appendChild(input);
      wrap.appendChild(scope);

      panel = document.createElement('div');
      panel.className = 'hero-panel';
      panel.hidden = true;

      var head = document.createElement('div');
      head.className = 'hero-panel-head';

      count = document.createElement('p');
      count.className = 'tool-count';
      count.setAttribute('role', 'status');

      head.appendChild(count);

      body = document.createElement('div');
      body.className = 'hero-panel-body';

      list = document.createElement('ul');
      list.id = 'hero-hits';
      list.className = 'hits';
      list.setAttribute('role', 'listbox');

      more = document.createElement('button');
      more.type = 'button';
      more.className = 'op hits-more';
      more.hidden = true;

      body.appendChild(list);
      body.appendChild(more);
      panel.appendChild(head);
      panel.appendChild(body);

      shell.appendChild(wrap);
      shell.appendChild(panel);
      box.appendChild(shell);
    }
    if (!clearBtn && wrap) {
      clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'tool-search-clear hero-clear';
      clearBtn.setAttribute('aria-label', '清空搜索');
      clearBtn.textContent = '×';
      clearBtn.hidden = true;
      var scopeEl = wrap.querySelector('.hero-scope');
      if (scopeEl && wrap.insertBefore) wrap.insertBefore(clearBtn, scopeEl);
      else wrap.appendChild(clearBtn);
    }
    if (input && typeof input.setAttribute === 'function' && !input.getAttribute('enterkeyhint')) {
      input.setAttribute('enterkeyhint', 'search');
    }
    if (!cancelBtn && wrap) {
      cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'hero-cancel';
      cancelBtn.textContent = '取消';
      cancelBtn.hidden = true;
      wrap.appendChild(cancelBtn);
    }

    var index = null, pending = false, pages = {};
    var ime = false, drawTimer = 0;
    var mobOpen = false, savedScroll = null, dismissed = false;

    function isMobileSearch() {
      if (typeof window === 'undefined') return false;
      var vv = window.visualViewport;
      var vw = (vv && vv.width) ? vv.width : (window.innerWidth || 0);
      var sw = (typeof screen !== 'undefined' && screen.width) ? screen.width : 0;
      var coarse = typeof window.matchMedia === 'function'
        && window.matchMedia('(pointer: coarse)').matches;
      if (coarse && (sw <= 820 || vw <= 900)) return true;
      return vw > 0 && vw <= 768;
    }

    function scrollInstant(x, y) {
      if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
      try {
        window.scrollTo({ left: x, top: y, behavior: 'instant' });
      } catch {
        window.scrollTo(x, y);
      }
    }

    function syncViewport() {
      if (!mobOpen) return;
      if (!isMobileSearch()) {
        exitMobile();
        return;
      }
      if (!box.style) return;
      var vv = typeof window !== 'undefined' ? window.visualViewport : null;
      if (vv && vv.height) {
        box.style.setProperty('--vv-h', Math.round(vv.height) + 'px');
        box.style.setProperty('--vv-top', Math.max(0, Math.round(vv.offsetTop || 0)) + 'px');
      } else {
        box.style.removeProperty('--vv-h');
        box.style.removeProperty('--vv-top');
      }
    }

    function onViewportResize() {
      if (mobOpen) {
        syncViewport();
      } else if (!panel.hidden && isMobileSearch()) {
        enterMobile();
      }
    }

    function enterMobile() {
      if (mobOpen || !isMobileSearch()) return;
      mobOpen = true;
      savedScroll = {
        x: typeof window.scrollX === 'number' ? window.scrollX : 0,
        y: typeof window.scrollY === 'number' ? window.scrollY : 0,
      };
      if (document.documentElement && document.documentElement.classList) {
        document.documentElement.classList.add('hero-mob-open');
      }
      if (cancelBtn) cancelBtn.hidden = false;
      syncViewport();
      scrollInstant(0, 0);
      var vv = window.visualViewport;
      if (vv && typeof vv.addEventListener === 'function') {
        vv.addEventListener('resize', syncViewport);
        vv.addEventListener('scroll', syncViewport);
      }
    }

    function exitMobile() {
      if (!mobOpen) return;
      mobOpen = false;
      var vv = typeof window !== 'undefined' ? window.visualViewport : null;
      if (vv && typeof vv.removeEventListener === 'function') {
        vv.removeEventListener('resize', syncViewport);
        vv.removeEventListener('scroll', syncViewport);
      }
      if (document.documentElement && document.documentElement.classList) {
        document.documentElement.classList.remove('hero-mob-open');
      }
      if (box.style) {
        box.style.removeProperty('--vv-h');
        box.style.removeProperty('--vv-top');
      }
      if (cancelBtn) cancelBtn.hidden = true;
      if (savedScroll) scrollInstant(savedScroll.x, savedScroll.y);
      savedScroll = null;
    }

    function cancelDraw() {
      if (drawTimer) { clearTimeout(drawTimer); drawTimer = 0; }
    }
    function scheduleDraw() {
      if (typeof setTimeout !== 'function') { draw(); return; }
      cancelDraw();
      drawTimer = setTimeout(draw, 60);
    }
    function onPyReady() { if (input.value.trim()) draw(); }

    function load() {
      if (!window.starsidePy && deps && deps.ensurePinyin) deps.ensurePinyin(onPyReady);
      if (index || pending) return;
      pending = true;
      var ver = box.getAttribute('data-search-ver') || '';
      var boot = window.starsideBoot;
      var task = boot && typeof boot.load === 'function'
        ? boot.load('assets/search.json.gz', ver)
        : Promise.reject(new Error('缺少 starsideBoot'));
      task.then(function (raw) {
        var list = Array.isArray(raw) ? raw : (raw && raw.data);
        if (!Array.isArray(list)) throw new Error('索引格式错误');
        index = unpack(list);
        index.forEach(function (r) {
          if (!r.n) {
            r._title = (r.t || '').toLowerCase();
            r._desc = (r.d || '').toLowerCase();
            r._t = (r._title + ' ' + r._desc).trim();
            pages[r.u] = r;
          } else {
            r._n = r.n.toLowerCase();
            r._x = (r.x || '').toLowerCase();
          }
        });
        pending = false;
        draw();
      }).catch(function (err) {
        pending = false;
        count.textContent = '索引载入失败，刷新重试';
        setPanel(true);
        console.error('取不到 assets/search.json.gz', err);
      });
    }

    function row(r, q, terms, hlTerms, exp) {
      var li = document.createElement('li');
      li.setAttribute('role', 'presentation');
      var a = document.createElement('a');
      a.className = 'hit';
      var noSearch = r.ns || (pages[r.u] && pages[r.u].ns);
      var py = typeof window !== 'undefined' && window.starsidePy;
      var qStr = q;
      if (r.n && !r.jump) {
        if (py && !hit(r._n, terms) && (
          py.hit(r.n, terms)
          || (r.p && terms.length > 1 && terms.every(function (t) { return py.hit(r.n, [t]) || py.hit(r.p, [t]); }))
        )) {
          qStr = r.n;
        } else if (exp && !hit(r._x, terms)) {
          qStr = terms.map(function (t, ti) {
            if (r._x.indexOf(t) !== -1 || !exp[ti]) return t;
            for (var k = 0; k < exp[ti].length; k++) {
              if (r._x.indexOf(exp[ti][k][1]) !== -1) return exp[ti][k][0];
            }
            return t;
          }).join(' ');
        }
      }
      a.href = r.jump
        ? r.u + '?q=' + encodeURIComponent(q)
        : r.n ? r.u + (noSearch ? '' : '?q=' + encodeURIComponent(qStr)) + '#' + r.a
        : r.u;

      var name = document.createElement('b');
      light(name, r.n || r.t, hlTerms);

      var at = document.createElement('span');
      at.className = 'hit-at';
      at.textContent = r.jump ? '军械库'
        : r.n ? (pages[r.u] ? pages[r.u].t : r.u) + ' · ' + r.l
        : '整页';

      var body = document.createElement('span');
      body.className = 'hit-x';
      light(body, r.n ? snip(r.x, hlTerms) : r.d, hlTerms);

      a.appendChild(name);
      a.appendChild(at);
      a.appendChild(body);
      li.appendChild(a);
      return li;
    }

    var seq = 0;
    var hitEls = [];
    var hitIdx = new WeakMap();
    var activeEl = null;
    var queued = { rows: [], q: '', mode: mode, terms: [] };
    function show(limit) {
      var terms = queued.terms;
      var py = typeof window !== 'undefined' && window.starsidePy;
      var hlTerms = terms, exp = null;
      if (py && typeof py.expand === 'function' && terms.length) {
        var extra = [];
        exp = terms.map(function (t) {
          var alts = py.expand(t);
          if (!alts.length) return null;
          return alts.map(function (a) {
            var low = a.toLowerCase();
            if (terms.indexOf(low) === -1 && extra.indexOf(low) === -1) extra.push(low);
            return [a, low];
          });
        });
        if (!exp.some(Boolean)) exp = null;
        if (extra.length) hlTerms = terms.concat(extra);
      }
      var frag = document.createDocumentFragment();
      for (; seq < limit; seq++) {
        var li = row(queued.rows[seq], queued.q, terms, hlTerms, exp);
        var a = li.firstChild;
        a.id = 'hero-hit-' + seq;
        a.setAttribute('role', 'option');
        a.setAttribute('aria-selected', 'false');
        hitIdx.set(a, seq);
        hitEls.push(a);
        frag.appendChild(li);
      }
      list.appendChild(frag);
    }

    var active = -1;
    var px = -1, py = -1;
    var kbScroll = false;
    var kbScrollRaf = 0;

    function clearKbScroll() {
      if (kbScrollRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(kbScrollRaf);
      kbScrollRaf = 0;
      kbScroll = false;
    }

    function markKbScroll() {
      clearKbScroll();
      kbScroll = true;
      if (typeof requestAnimationFrame === 'function') {
        kbScrollRaf = requestAnimationFrame(function () {
          kbScrollRaf = requestAnimationFrame(function () {
            kbScrollRaf = 0;
            kbScroll = false;
          });
        });
      } else {
        kbScroll = false;
      }
    }

    function saveState(patch) {
      if (typeof history === 'undefined' || typeof history.replaceState !== 'function') return;
      try {
        history.replaceState(Object.assign({}, history.state, patch), '');
      } catch {}
    }

    function setDismissed(next) {
      if (dismissed === next) return;
      dismissed = next;
      saveState({ heroClosed: next });
    }

    function setPanel(open) {
      if (open) {
        setDismissed(false);
        if (!mobOpen && isMobileSearch()) enterMobile();
      }
      var wasHidden = panel.hidden;
      panel.hidden = !open;
      box.toggleAttribute('data-open', open);
      input.setAttribute('aria-expanded', open && list.childElementCount ? 'true' : 'false');
      if (open && wasHidden) {
        body.scrollTop = 0;
        panel.classList.add('is-in');
      } else if (!open) {
        panel.classList.remove('is-in');
        px = -1;
        py = -1;
        clearKbScroll();
      }
    }

    function markActive(next, scroll) {
      var target = next >= 0 && hitEls[next] ? hitEls[next] : null;
      if (activeEl && activeEl !== target) activeEl.setAttribute('aria-selected', 'false');
      active = target ? next : -1;
      activeEl = target;
      if (activeEl) {
        activeEl.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', activeEl.id);
        if (scroll && typeof activeEl.scrollIntoView === 'function') {
          markKbScroll();
          activeEl.scrollIntoView({ block: 'nearest' });
        }
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    more.addEventListener('click', function () {
      show(queued.rows.length);
      more.hidden = true;
    });

    function syncClear() {
      var hasVal = !!input.value;
      if (clearBtn) clearBtn.hidden = !hasVal;
      if (wrap && wrap.classList) wrap.classList.toggle('has-val', hasVal);
    }

    function applyMode(next) {
      if (next !== 'name' && next !== 'body' && next !== 'all') return;
      mode = next;
      scopeBtns.forEach(function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-mode') === mode ? 'true' : 'false');
      });
    }

    function saveMode() {
      saveState({ heroMode: mode });
    }

    if (clearBtn) {
      clearBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      clearBtn.addEventListener('click', function () {
        setDismissed(false);
        input.value = '';
        draw();
        if (typeof input.focus === 'function') input.focus();
      });
    }

    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        cancelDraw();
        setDismissed(true);
        setPanel(false);
        exitMobile();
        if (typeof input.blur === 'function') input.blur();
      });
    }

    scopeBtns.forEach(function (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function () {
        var next = btn.getAttribute('data-mode');
        if (next === mode) return;
        applyMode(next);
        saveMode();
        if (input.value.trim()) { load(); draw(); }
        if (!mobOpen && typeof input.focus === 'function') input.focus();
      });
    });

    function draw() {
      cancelDraw();
      syncClear();
      var q = input.value.trim();
      var previous = active >= 0 && queued.q === q && queued.mode === mode && queued.rows[active];
      var keep = previous && activeEl && activeEl.href;
      list.textContent = '';
      hitEls = [];
      seq = 0;
      active = -1;
      activeEl = null;
      px = -1;
      py = -1;
      clearKbScroll();
      input.removeAttribute('aria-activedescendant');
      more.hidden = true;
      box.toggleAttribute('data-miss', false);
      if (!q) {
        count.textContent = '';
        setPanel(false);
        return;
      }
      if (!index) {
        count.textContent = '索引载入中…';
        setPanel(true);
        return;
      }

      var terms = words(q);
      var all = ranked(index, pages, terms, hit, q, mode);
      var n = 0, next = -1;
      for (var i = 0; i < all.length; i++) {
        if (!all[i].jump) n++;
        if (previous && (all[i] === previous || (previous.jump && all[i].jump))) next = i;
      }
      queued = { rows: all, q: q, mode: mode, terms: terms };
      // 拼音新增命中可能把已选项挤到首屏以外。
      show(Math.min(all.length, Math.max(CAP, next + 1)));
      more.hidden = seq === all.length;
      more.textContent = '展开其余 ' + (all.length - seq) + ' 条';
      var emptyText = mode === 'name'
        ? '按名称没有命中'
        : (mode === 'body' ? '按详情没有命中' : '没有命中');
      count.textContent = n ? n + ' 条命中' : emptyText;
      box.toggleAttribute('data-miss', !n);
      setPanel(true);
      if (keep) {
        if (next < 0) {
          next = hitEls.findIndex(function (a) { return a.href === keep; });
        }
        if (next >= 0) markActive(next, true);
      }
    }

    input.addEventListener('pointerdown', function () {
      load();
      if ((!isMobileSearch() || mobOpen) && input.value.trim() && panel.hidden) setPanel(true);
    });
    input.addEventListener('focus', function () {
      enterMobile();
      load();
      if (input.value.trim() && panel.hidden) setPanel(true);
    });
    input.addEventListener('compositionstart', function () { ime = true; cancelDraw(); });
    input.addEventListener('compositionend', function () { ime = false; load(); draw(); });
    input.addEventListener('input', function (e) {
      syncClear();
      load();
      if (ime || (e && e.isComposing)) return;
      if (!input.value.trim()) { draw(); return; }
      scheduleDraw();
    });
    function pickHit(el) {
      var a = el && typeof el.closest === 'function' ? el.closest('a.hit') : null;
      if (!a) return -1;
      var idx = hitIdx.get(a);
      return idx === undefined ? hitEls.indexOf(a) : idx;
    }

    list.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      if (e.clientX === px && e.clientY === py) return;
      px = e.clientX;
      py = e.clientY;
      var idx = pickHit(e.target);
      if (idx >= 0 && idx !== active) markActive(idx, false);
    });
    list.addEventListener('pointerleave', function (e) {
      if (e && e.pointerType === 'touch') return;
      px = -1;
      py = -1;
      if (activeEl) markActive(-1, false);
    });
    body.addEventListener('scroll', function () {
      if (kbScroll || px < 0 || py < 0 || typeof document.elementFromPoint !== 'function') return;
      var idx = pickHit(document.elementFromPoint(px, py));
      if (idx !== active) markActive(idx, false);
    }, { passive: true });
    body.addEventListener('touchmove', function () {
      if (mobOpen && document.activeElement === input && typeof input.blur === 'function') {
        input.blur();
      }
    }, { passive: true });
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', function (e) {
        if (!mobOpen && !panel.hidden && typeof box.contains === 'function' && !box.contains(e.target)) {
          setDismissed(true);
          setPanel(false);
        }
      });
    }
    input.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        cancelDraw();
        if (mobOpen) {
          e.preventDefault();
          setDismissed(true);
          setPanel(false);
          exitMobile();
          if (typeof input.blur === 'function') input.blur();
          return;
        }
        if (!panel.hidden) { e.preventDefault(); setDismissed(true); setPanel(false); }
        else if (input.value) { e.preventDefault(); input.value = ''; draw(); }
        return;
      }
      if (drawTimer && (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp')) draw();
      if (mobOpen && e.key === 'Enter' && active < 0) {
        e.preventDefault();
        if (typeof input.blur === 'function') input.blur();
        return;
      }
      if (!hitEls.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (panel.hidden) setPanel(true);
        var next = e.key === 'ArrowDown'
          ? (active + 1) % hitEls.length
          : (active <= 0 ? hitEls.length - 1 : active - 1);
        markActive(next, true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        location.href = hitEls[active >= 0 ? active : 0].href;
      }
    });

    function syncRestored() {
      var st = typeof history !== 'undefined' ? history.state : null;
      if (st && st.heroMode) {
        applyMode(st.heroMode);
      }
      dismissed = !!(st && st.heroClosed);
      syncClear();
      if (mobOpen) syncViewport();
      if (input.value.trim() && !dismissed) {
        load();
        if (!index || panel.hidden || !list.childElementCount) draw();
      }
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', syncRestored);
      window.addEventListener('resize', onViewportResize);
    }

    syncRestored();
    if (document.activeElement === input) {
      enterMobile();
      load();
      if (input.value.trim() && panel.hidden) setPanel(true);
    }
  }

  function homeNav() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    var nav = document.querySelector('.home-nav');
    if (!nav) return;
    var host = nav.querySelector('.tool-chips');
    var glide = nav.querySelector('.chip-glide');
    var chips = Array.prototype.slice.call(nav.querySelectorAll('a.chip[href^="#"]'));
    if (!host || !chips.length) return;
    var targets = chips.map(function (c) {
      return document.getElementById(c.getAttribute('href').slice(1));
    });
    var current = 0;
    var lockUntil = 0;
    var raf = 0;

    function syncGlide(instant) {
      if (!glide || typeof host.getBoundingClientRect !== 'function') return;
      var active = chips[current];
      if (!active) { glide.classList.remove('is-on'); return; }
      var hr = host.getBoundingClientRect();
      var ar = active.getBoundingClientRect();
      if (!ar.width) return;
      var jump = instant || !glide.classList.contains('is-on');
      if (jump) glide.classList.add('is-jump');
      glide.style.setProperty('--gw', (ar.width / 100).toFixed(4));
      glide.style.transform = 'translate3d(' + (ar.left - hr.left + ar.width / 2).toFixed(1) + 'px,0,0)';
      glide.classList.add('is-on');
      if (jump) {
        void glide.offsetWidth;
        glide.classList.remove('is-jump');
      }
    }

    function setCurrent(idx, instant) {
      if (idx < 0 || idx >= chips.length) return;
      if (idx === current && !instant) return;
      current = idx;
      chips.forEach(function (c, i) {
        if (i === current) c.setAttribute('aria-current', 'true');
        else c.removeAttribute('aria-current');
      });
      syncGlide(!!instant);
    }

    function updateOnScroll() {
      raf = 0;
      var stuck = nav.getBoundingClientRect().top <= 1;
      nav.classList.toggle('is-stuck', stuck);
      if (Date.now() < lockUntil) return;
      var doc = document.documentElement;
      if (window.scrollY + window.innerHeight >= doc.scrollHeight - 12) {
        setCurrent(chips.length - 1, false);
        return;
      }
      var cut = nav.offsetHeight + 44;
      var hitIdx = 0;
      for (var i = 0; i < targets.length; i++) {
        if (targets[i] && targets[i].getBoundingClientRect().top <= cut) hitIdx = i;
      }
      setCurrent(hitIdx, false);
    }

    function schedule() {
      if (!raf && typeof requestAnimationFrame === 'function') {
        raf = requestAnimationFrame(updateOnScroll);
      }
    }

    chips.forEach(function (chip, idx) {
      chip.addEventListener('click', function () {
        lockUntil = Date.now() + 650;
        setCurrent(idx, false);
      });
    });

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', function () { syncGlide(true); }, { passive: true });
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { syncGlide(true); }).catch(function () {});
    }
    setCurrent(0, true);
    updateOnScroll();
  }

  home(box);
  homeNav();
}
