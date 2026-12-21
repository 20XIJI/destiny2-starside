(function () {
  var main = document.querySelector('main[data-src="docs/changelog"]');
  if (!main) return;
  var secs = Array.prototype.slice.call(main.querySelectorAll('section.block'));
  if (!secs.length) return;

  function padMonth(dateStr) {
    var m = /^(\d{4})\.(\d{1,2})\.\d{1,2}/.exec(dateStr.trim());
    if (!m) return dateStr.slice(0, 7);
    return m[1] + '.' + (m[2].length === 1 ? '0' + m[2] : m[2]);
  }

  var counts = { all: 0, add: 0, mod: 0, fix: 0 };
  var actMap = { '新增': 'add', '改动': 'mod', '订正': 'fix' };
  var monthList = [];
  var monthIdx = Object.create(null);

  var records = secs.map(function (sec) {
    var h = sec.querySelector('.sect-label');
    var date = h ? h.textContent.trim() : '';
    var ym = padMonth(date);
    if (monthIdx[ym] == null) {
      monthIdx[ym] = monthList.length;
      monthList.push({ ym: ym, count: 0, target: sec.id });
    }
    var mRec = monthList[monthIdx[ym]];
    var day = { add: 0, mod: 0, fix: 0 };
    var items = Array.prototype.slice.call(sec.querySelectorAll('li')).map(function (li) {
      var actEl = li.querySelector('.act');
      var rawAct = actEl ? actEl.textContent.trim() : '';
      var kind = actMap[rawAct] || 'mod';
      if (actEl && !li.querySelector('.cl-txt')) {
        var span = document.createElement('span');
        span.className = 'cl-txt';
        while (actEl.nextSibling) span.appendChild(actEl.nextSibling);
        li.appendChild(span);
      }
      counts.all++;
      counts[kind]++;
      day[kind]++;
      mRec.count++;
      return { el: li, kind: kind, text: li.textContent.toLowerCase(), actEl: actEl };
    });
    if (h) {
      var parts = [];
      if (day.add) parts.push('新增 ' + day.add);
      if (day.mod) parts.push('改动 ' + day.mod);
      if (day.fix) parts.push('订正 ' + day.fix);
      if (parts.length) {
        var meta = document.createElement('span');
        meta.className = 'cl-day-meta';
        meta.textContent = parts.join(' · ');
        h.appendChild(meta);
      }
    }
    return { el: sec, ym: ym, items: items };
  });

  var rail = document.createElement('aside');
  rail.className = 'cl-rail';
  var fWrap = document.createElement('div');
  fWrap.className = 'cl-filters';
  var fTitle = document.createElement('p');
  fTitle.className = 'cl-grp-title';
  fTitle.textContent = '改动类型';
  fWrap.appendChild(fTitle);

  var activeKind = 'all';
  var btns = [];
  [['all', '全部'], ['add', '新增'], ['mod', '改动'], ['fix', '订正']].forEach(function (pair) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'cl-f' + (pair[0] === 'all' ? ' is-on' : '');
    b.dataset.kind = pair[0];
    b.setAttribute('aria-pressed', pair[0] === 'all' ? 'true' : 'false');
    var label = document.createTextNode(pair[1]);
    var num = document.createElement('small');
    num.textContent = String(counts[pair[0]]);
    b.append(label, num);
    fWrap.appendChild(b);
    btns.push(b);
  });

  var scrollLock = false;
  var scrollLockTimer = 0;
  function clearScrollLock() {
    scrollLock = false;
    if (scrollLockTimer && typeof clearTimeout === 'function') {
      clearTimeout(scrollLockTimer);
    }
    scrollLockTimer = 0;
  }
  function armUnlock(ms) {
    if (scrollLockTimer && typeof clearTimeout === 'function') {
      clearTimeout(scrollLockTimer);
      scrollLockTimer = 0;
    }
    if (typeof setTimeout === 'function') {
      scrollLockTimer = setTimeout(clearScrollLock, ms);
    }
  }
  function lockScroll() {
    scrollLock = true;
    armUnlock(700);
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('scroll', function () {
      if (scrollLock) armUnlock(700);
    }, { passive: true });
    if ('onscrollend' in window) {
      window.addEventListener('scrollend', function () {
        if (!scrollLock) return;
        if (typeof setTimeout === 'function') armUnlock(50);
        else clearScrollLock();
      }, { passive: true });
    }
    ['wheel', 'pointerdown', 'keydown'].forEach(function (ev) {
      window.addEventListener(ev, clearScrollLock, { passive: true });
    });
  }

  var mWrap = document.createElement('div');
  mWrap.className = 'cl-months';
  var mTitle = document.createElement('p');
  mTitle.className = 'cl-grp-title';
  mTitle.textContent = '按月直达';
  mWrap.appendChild(mTitle);
  var mLinks = monthList.map(function (m, i) {
    var a = document.createElement('a');
    a.className = 'cl-m' + (i === 0 ? ' is-cur' : '');
    a.href = '#' + m.target;
    a.dataset.ym = m.ym;
    var b = document.createElement('b');
    b.textContent = m.ym;
    var sp = document.createElement('span');
    sp.textContent = m.count + ' 条';
    a.append(b, sp);
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var rec = records.find(function (r) { return r.ym === m.ym && !r.el.hidden; });
      if (rec) {
        lockScroll();
        mLinks.forEach(function (x) { x.classList.toggle('is-cur', x === a); });
        history.replaceState(null, '', '#' + rec.el.id);
        rec.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    mWrap.appendChild(a);
    return a;
  });

  var cross = document.createElement('a');
  cross.className = 'cl-cross';
  cross.href = '../notices/index.html';
  cross.textContent = '← 去看站内公告';
  rail.append(fWrap, mWrap, cross);

  var feed = document.createElement('div');
  feed.className = 'cl-feed';
  var bar = document.createElement('div');
  bar.className = 'cl-top-bar';
  var input = document.createElement('input');
  input.type = 'search';
  input.className = 'tool-search cl-search';
  input.placeholder = '搜索页面、装备或改动内容（如：名片、军械库、DDC）';
  input.setAttribute('aria-label', '搜索更新日志');
  var status = document.createElement('span');
  status.className = 'tool-count cl-count';
  status.setAttribute('role', 'status');
  bar.append(input, status);
  var empty = document.createElement('p');
  empty.className = 'tool-empty cl-empty';
  empty.hidden = true;
  empty.textContent = '没有匹配的更新记录';
  feed.append(bar);
  secs.forEach(function (s) { feed.appendChild(s); });
  feed.appendChild(empty);

  main.classList.add('cl-ready');
  main.append(rail, feed);

  function apply() {
    var terms = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var filtering = activeKind !== 'all' || terms.length > 0;
    var hitItems = 0;
    var hitDays = 0;
    var visByMonth = Object.create(null);
    records.forEach(function (rec) {
      var prevVisibleKind = '';
      var dayVisible = 0;
      rec.items.forEach(function (it) {
        var okKind = activeKind === 'all' || it.kind === activeKind;
        var okText = !terms.length || terms.every(function (t) { return it.text.indexOf(t) !== -1; });
        var show = okKind && okText;
        it.el.hidden = !show;
        if (show) {
          dayVisible++;
          hitItems++;
          if (it.actEl) {
            var repeat = it.kind === prevVisibleKind;
            it.actEl.classList.toggle('is-same', repeat);
            it.el.classList.toggle('is-cont', repeat);
            it.el.style.borderTop = dayVisible === 1 ? '0' : '';
          }
          prevVisibleKind = it.kind;
        }
      });
      rec.el.hidden = dayVisible === 0;
      if (dayVisible > 0) {
        hitDays++;
        visByMonth[rec.ym] = (visByMonth[rec.ym] || 0) + dayVisible;
      }
    });
    var firstVisYm = '';
    mLinks.forEach(function (a) {
      var ym = a.dataset.ym;
      var cnt = visByMonth[ym] || 0;
      a.classList.toggle('is-empty', cnt === 0);
      var sp = a.querySelector('span');
      if (sp) sp.textContent = cnt + ' 条';
      if (cnt > 0 && !firstVisYm) firstVisYm = ym;
    });
    if (firstVisYm) {
      var curActive = mLinks.some(function (a) { return a.classList.contains('is-cur') && !a.classList.contains('is-empty'); });
      if (!curActive) {
        mLinks.forEach(function (a) { a.classList.toggle('is-cur', a.dataset.ym === firstVisYm); });
      }
    } else {
      mLinks.forEach(function (a) { a.classList.remove('is-cur'); });
    }
    empty.hidden = hitItems > 0;
    status.textContent = filtering ? (hitItems + ' 条 · ' + hitDays + ' 天') : ('共 ' + secs.length + ' 个更新日');
  }

  btns.forEach(function (b) {
    b.addEventListener('click', function () {
      activeKind = b.dataset.kind;
      btns.forEach(function (x) {
        var on = x === b;
        x.classList.toggle('is-on', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      apply();
    });
  });
  input.addEventListener('input', apply);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      input.value = '';
      apply();
    }
  });
  apply();

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      if (scrollLock) return;
      var vis = entries.filter(function (en) { return en.isIntersecting; });
      if (!vis.length) return;
      vis.sort(function (a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; });
      var targetId = vis[0].target.id;
      var rec = records.find(function (r) { return r.el.id === targetId; });
      if (!rec) return;
      mLinks.forEach(function (a) { a.classList.toggle('is-cur', a.dataset.ym === rec.ym); });
    }, { rootMargin: '-80px 0px -70% 0px' });
    secs.forEach(function (s) { io.observe(s); });
  }
})();
