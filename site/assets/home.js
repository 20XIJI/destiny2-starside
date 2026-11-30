/* 首页那只搜索框：取回全站索引、按命中分档、摘要加亮。只有首页用。

   从 assets/app.js 拆出来：它是页面专属的，而 app.js 每个带工具条的页面都要下。
   合起来 chart + rota + home 是 app.js 8.9 KB gzip 里的 6.9 KB，却只有三个页面
   跑得到，其余 31 页白下。拆开之后由 app.js 在认出该页的 data-* 时动态 import。

   共用件（words、hit）由 app.js 传进来，不在这里重抄一份。 */

/* 展开 assets/search.js。那边按页面、分节分组写（格式见 tools/build-search.py）：
   对象带 u 是页面，不带是分节，数组是条目，归属前面最近的那个页面与分节。
   条目 [名称, 全文] 的全文里第一个 ¶ 换回名称；[名称] 的全文与前一个同名条目相同。
   展开成每条带齐 u a l n x 的记录，下面的匹配与渲染只认这个形状。 */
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
    out.push({ u: page.u, a: sect.a, l: sect.l, n: n, x: x });
  });
  return out;
}

function isDdc(pages, r) {
  return !!(r.c || (pages[r.u] && pages[r.u].c));
}

/* 名字命中落在这些页上时，补一条跳到装备库的检索。护甲详解、首领、配装不在此列。
   exotic-weapon 同时盖住详解与刷取清单；shopping-other 是杂项，不算武器。 */
function libJump(q, rows) {
  var WPN_HIT = /^(exotic-weapon|shopping-(primary|special|heavy)|weapon-|legendary-)/;
  for (var i = 0; i < rows.length; i++) {
    if (WPN_HIT.test(rows[i].u)) {
      return { u: 'weapons/index.html', n: q, x: '按名称、Perk、属性检索与模拟', jump: 1 };
    }
  }
  return null;
}

/* 三档仍是页面、条目名、正文；每一档里 Compendium 页（c:1）排在前面。
   mode: 'name' 只搜页面标题与条目名；'body' 只搜页面描述与条目正文；'all' 全量三档。
   资料库物品名额外走拼音（全拼／简拼／混输）与英文名，页面标题与正文只走原文子串。
   武器名命中时在 DDC 条目名之后插一条跳到装备库；没有条目名、只命中了
   异域武器这类页标题时，插在 DDC 页面命中之后。 */
function ranked(index, pages, terms, hit, q, mode) {
  var scope = mode || 'all';
  var wantName = scope !== 'body';
  var wantBody = scope !== 'name';
  var top = [], named = [], rest = [];
  function nameOk(r) {
    var py = typeof window !== 'undefined' && window.starsidePy;
    if (py) return py.hit(r.n, terms);
    return hit(r._n, terms);
  }
  index.forEach(function (r) {
    if (!r.n) {
      var titleHay = r._title != null ? r._title : r._t;
      var descHay = r._desc != null ? r._desc : r._t;
      if (scope === 'name') { if (hit(titleHay, terms)) top.push(r); }
      else if (scope === 'body') { if (hit(descHay, terms)) rest.push(r); }
      else if (hit(r._t, terms)) top.push(r);
    } else if (wantName && nameOk(r)) {
      named.push(r);
    } else if (wantBody && hit(r._x, terms)) {
      rest.push(r);
    }
  });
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

  /* 摘要从命中处截取：整条正文最长有几百字，从头截会把命中的那半句切在外面。
     取够宽屏一行的量，末尾由 CSS 的 ellipsis 收口。 */
  var SNIP = 140;
  /* 一行看得见多少字：1440 宽下摘要列约 660px，12.5px 的汉字合 53 个，留一档余量。
     命中词必须落在这一截里，否则加亮的那个词被 ellipsis 吃掉，等于没标。 */
  var FIT = 48;
  /* 先给这么多条，其余压在一枚「展开」后面。搜「伤害」能命中近千条，一次铺开
     只是把首页拉成一条几万像素的长卷；真要全看的时候点一下就有。 */
  var CAP = 40;

  function snip(text, terms) {
    var low = text.toLowerCase(), at = -1;
    terms.forEach(function (t) {
      var i = low.indexOf(t);
      if (i >= 0 && (at < 0 || i < at)) at = i;
    });
    /* 三条一起定起点：从命中处往前 16 字起（命中的那半句要完整）；尾部不够长时
       整体前挪把这一行填满（不挪的话右边空掉一大片，而前面本来有话可读）；
       前挪不过 FIT，命中词不能被挪出可视的那一截。 */
    var from = Math.max(0, at - FIT, Math.min(at - 16, text.length - SNIP));
    return (from > 0 ? '…' : '') + text.slice(from, from + SNIP)
      + (from + SNIP < text.length ? '…' : '');
  }

  /* 命中词加亮：文本节点与 <mark> 交替 append，**不拼 innerHTML**——索引里的正文
     带 < 与 & 这类字符，拼字符串就得自己再转义一遍。 */
  function light(box, text, terms) {
    var low = text.toLowerCase(), at = 0;
    for (;;) {
      var best = -1, len = 0;
      terms.forEach(function (t) {
        var i = low.indexOf(t, at);
        /* 同一处起头时取长的那个词，短词否则会把长词切成两半 */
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
    var input, scopeBtns, panel, count, body, list, more;
    if (shell) {
      input = shell.querySelector('.tool-search');
      scopeBtns = Array.prototype.slice.call(shell.querySelectorAll('.hero-scope-btn'));
      panel = shell.querySelector('.hero-panel');
      count = shell.querySelector('.tool-count');
      body = shell.querySelector('.hero-panel-body');
      list = shell.querySelector('#hero-hits');
      more = shell.querySelector('.hits-more');
    } else {
      shell = document.createElement('div');
      shell.className = 'hero-shell';

      var wrap = document.createElement('div');
      wrap.className = 'hero-input-wrap';

      input = document.createElement('input');
      input.type = 'search';
      input.className = 'tool-search';
      input.placeholder = '搜索全站资料';
      input.setAttribute('aria-label', '搜索全站资料');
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

    var index = null, pending = false, pages = {};

    function onPyReady() {
      if (input.value.trim()) draw();
    }

    function load() {
      if (!window.starsidePy && deps && deps.ensurePinyin) deps.ensurePinyin(onPyReady);
      if (index || pending) return;
      pending = true;
      var ver = box.getAttribute('data-search-ver') || '';
      var boot = window.starsideBoot;
      var task = boot && typeof boot.load === 'function'
        ? boot.load('assets/search.json.gz', ver, 'assets/search.js', 'starsideIndex')
        : Promise.reject(new Error('缺少 starsideBoot'));
      task.then(function (raw) {
        var list = Array.isArray(raw) ? raw : (raw && raw.data);
        if (!Array.isArray(list)) throw new Error('索引格式错误');
        index = unpack(list);
        /* **判据与 draw() 里那一处必须是同一个。**那边按 `!r.n` 分页面与条目，
           这边若改按 `r.d` 分，两个字段都为空的记录就走不到 `_t` 这一支，
           draw() 拿到 undefined 当正文，整只搜索框当场抛错。 */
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

    /* 一条命中一行：名称、来处、摘要三段。命中的词在名称与摘要里都加亮，
       扫读时不必自己在一段话里找那个词。 */
    function row(r, q, terms) {
      var li = document.createElement('li');
      li.setAttribute('role', 'presentation');
      var a = document.createElement('a');
      a.className = 'hit';
      /* 条目带上 ?q= 与分节锚点；无页内搜索的页面不拼 ?q=，别名命中改填条目名。
         装备库那一条没有分节，只带查询词。 */
      var noSearch = r.ns || (pages[r.u] && pages[r.u].ns);
      var py = typeof window !== 'undefined' && window.starsidePy;
      var qStr = r.n && !r.jump && py && py.hit(r.n, terms) && !hit(r._n, terms) ? r.n : q;
      a.href = r.jump
        ? r.u + '?q=' + encodeURIComponent(q)
        : r.n ? r.u + (noSearch ? '' : '?q=' + encodeURIComponent(qStr)) + '#' + r.a
        : r.u;

      var name = document.createElement('b');
      light(name, r.n || r.t, terms);

      var at = document.createElement('span');
      at.className = 'hit-at';
      at.textContent = r.jump ? '装备库'
        : r.n ? (pages[r.u] ? pages[r.u].t : r.u) + ' · ' + r.l
        : '整页';

      var body = document.createElement('span');
      body.className = 'hit-x';
      light(body, r.n ? snip(r.x, terms) : r.d, terms);

      a.appendChild(name);
      a.appendChild(at);
      a.appendChild(body);
      li.appendChild(a);
      return li;
    }

    /* 一次 append 一个 fragment，浏览器只排一次版；逐条 append 会让几百条各
       触发一次布局。 */
    var seq = 0;
    function show(rows, q, terms) {
      var frag = document.createDocumentFragment();
      rows.forEach(function (r) {
        var li = row(r, q, terms);
        var a = li.firstChild;
        a.id = 'hero-hit-' + seq++;
        a.setAttribute('role', 'option');
        a.setAttribute('aria-selected', 'false');
        frag.appendChild(li);
      });
      list.appendChild(frag);
    }

    var queued = { rows: [], q: '', terms: [] };
    var active = -1;
    var px = -1, py = -1;

    function setPanel(open) {
      var wasHidden = panel.hidden;
      panel.hidden = !open;
      box.toggleAttribute('data-open', open);
      input.setAttribute('aria-expanded', open && list.childElementCount ? 'true' : 'false');
      if (open && wasHidden) {
        body.scrollTop = 0;
        panel.classList.add('is-in');
      } else if (!open) {
        panel.classList.remove('is-in');
      }
    }

    function markActive(hits, next, scroll) {
      active = next;
      for (var i = 0; i < hits.length; i++) hits[i].setAttribute('aria-selected', i === active ? 'true' : 'false');
      if (active >= 0 && hits[active]) {
        input.setAttribute('aria-activedescendant', hits[active].id);
        if (scroll && typeof hits[active].scrollIntoView === 'function') hits[active].scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    more.addEventListener('click', function () {
      show(queued.rows, queued.q, queued.terms);
      queued.rows = [];
      more.hidden = true;
    });

    scopeBtns.forEach(function (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function () {
        var next = btn.getAttribute('data-mode');
        if (next === mode) return;
        mode = next;
        scopeBtns.forEach(function (b) {
          b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        });
        if (input.value.trim()) { load(); draw(); }
        if (typeof input.focus === 'function') input.focus();
      });
    });

    /* 三档排序：页面、条目名命中、正文命中。名字命中的排在正文命中前面——
       搜「棱镜」时那一页本身与叫这个名字的条目，比正文里顺带提到的有用。
       同档内 Compendium 页优先；武器名命中再插一条跳到装备库。 */
    function draw() {
      var q = input.value.trim();
      list.textContent = '';
      seq = 0;
      active = -1;
      px = -1;
      py = -1;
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
      var n = 0, i;
      for (i = 0; i < all.length; i++) if (!all[i].jump) n++;
      show(all.slice(0, CAP), q, terms);
      queued = { rows: all.slice(CAP), q: q, terms: terms };
      more.hidden = !queued.rows.length;
      more.textContent = '展开其余 ' + queued.rows.length + ' 条';
      var emptyText = mode === 'name'
        ? '按名称没有命中'
        : (mode === 'body' ? '按详情没有命中' : '没有命中');
      count.textContent = n ? n + ' 条命中' : emptyText;
      box.toggleAttribute('data-miss', !n);
      setPanel(true);
    }

    input.addEventListener('pointerdown', function () {
      load();
      if (input.value.trim() && panel.hidden) setPanel(true);
    });
    input.addEventListener('focus', function () {
      load();
      if (input.value.trim() && panel.hidden) setPanel(true);
    });
    input.addEventListener('input', function () { load(); draw(); });
    list.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      if (e.clientX === px && e.clientY === py) return;
      px = e.clientX;
      py = e.clientY;
      var a = e.target && typeof e.target.closest === 'function' ? e.target.closest('a.hit') : null;
      if (!a) return;
      var hits = list.querySelectorAll('a.hit');
      var idx = Array.prototype.indexOf.call(hits, a);
      if (idx >= 0 && idx !== active) markActive(hits, idx, false);
    });
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', function (e) {
        if (!panel.hidden && typeof box.contains === 'function' && !box.contains(e.target)) {
          setPanel(false);
        }
      });
    }
    input.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      var hits = list.querySelectorAll('a.hit');
      if (e.key === 'Escape') {
        if (!panel.hidden) { e.preventDefault(); setPanel(false); }
        else if (input.value) { e.preventDefault(); input.value = ''; draw(); }
        return;
      }
      if (!hits.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (panel.hidden) setPanel(true);
        var next = e.key === 'ArrowDown'
          ? (active + 1) % hits.length
          : (active <= 0 ? hits.length - 1 : active - 1);
        markActive(hits, next, true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        location.href = hits[active >= 0 ? active : 0].href;
      }
    });

    if (document.activeElement === input || input.value.trim()) {
      load();
      if (input.value.trim()) draw();
    }
  }

  return home(box);
}
