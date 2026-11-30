/* 工具条构建、搜索过滤、当前分节高亮。零依赖。

   工具条从 DOM 读取神器名，不在 HTML 里重复任何源文本，否则生成器
   tools/convert-artifact-mods.py 的保真自检会报重复。
   无 JS 时工具条为空容器（.toolbar:empty 收起），正文与档位轨完整可读。 */
(function () {
  'use strict';

  /* 匹配判定：空格分词后全部命中（AND）。纯函数，可单独验证。

     拆成三个是为了热路径：查询词一次按键只解析一次，正文的小写副本在建索引时
     备好，`hit()` 于是只剩 indexOf。合成一个的写法会让这两件事按记录条数重做
     ——首页 3311 条、weapon-perks 413 行，每敲一个字就是那么多遍。 */
  function words(query) {
    return query.toLowerCase().split(/\s+/).filter(Boolean);
  }
  function hit(hay, terms) {
    for (var i = 0; i < terms.length; i++) {
      if (hay.indexOf(terms[i]) === -1) return false;
    }
    return true;
  }

  /* 页面专属的三段（折线图、轮盘、首页搜索）拆成了同目录下的模块，认出该页的
     data-* 时才拉。**路径按自己的 src 现算**：这是个 classic script，import() 里
     写相对路径按文档基址解，而资料页嵌在各自的目录里，深浅不一。
     **载入失败要炸出来**：静默 catch 掉的话，页面上只是少一张图，没人看得出。 */
  var HERE = (document.currentScript && document.currentScript.src) || location.href;
  function lazy(file) {
    return import(new URL(file, HERE).href).catch(function (e) {
      console.error('载不动 ' + file, e);
      throw e;
    });
  }
  var pyState = 0;
  var pyWait = [];
  function ensurePinyin(cb) {
    if (window.starsidePy) return;
    if (cb && pyWait.indexOf(cb) < 0) pyWait.push(cb);
    if (pyState) return;
    pyState = 1;
    var useGz = typeof location !== 'undefined' && location.protocol !== 'file:'
      && typeof DecompressionStream === 'function' && typeof fetch === 'function';
    function done() {
      pyState = 2;
      var q = pyWait.splice(0);
      q.forEach(function (fn) { fn(); });
    }
    function fail(err) {
      pyState = 0;
      pyWait.length = 0;
      if (err) console.error('拼音词典载入失败', err);
    }
    function loadMatch() {
      var s = document.createElement('script');
      s.src = new URL(useGz ? 'pinyin-match.js' : 'pinyin.js', HERE).href;
      s.onload = function () {
        if (window.starsidePy) { done(); return; }
        if (window.starsidePyReady && typeof window.starsidePyReady.then === 'function') {
          window.starsidePyReady.then(done, fail);
          return;
        }
        fail(new Error('starsidePy 未初始化'));
      };
      s.onerror = function () { fail(new Error('载入失败：' + s.src)); };
      document.head.appendChild(s);
    }
    if (useGz && !(window.starsideBoot && typeof window.starsideBoot.load === 'function')) {
      var b = document.createElement('script');
      b.src = new URL('boot.js', HERE).href;
      b.onload = loadMatch;
      b.onerror = function () { fail(new Error('载入失败：' + b.src)); };
      document.head.appendChild(b);
      return;
    }
    loadMatch();
  }

  var head = document.querySelector('.site-head');
  var slot = document.querySelector('.toolbar');
  /* 选择器由页面在 .toolbar 上用 data-* 声明，缺省是神器模组页的一套。
     data-row 可以不给：护甲套装页没有并排的行，条目本身就是一行。 */
  var cfg = (slot && slot.dataset) || {};
  /* **属性写成空串与整个不写是两回事**：不写才回落到神器模组页那套缺省，写空串
     表示这一页没有分节（data-label 同理）。 */
  var HAS_SEC = 'section' in cfg;
  var SEC = HAS_SEC ? cfg.section : '.artifact';
  /* 只给 data-section、不给 data-item 的页面走「只有跳转 chip」这一档：
     资料页的条目是表格行，行之间有 rowspan 合并，按行隐藏会把合并块豁开。
     那里要的是快速跳转，不是检索。 */
  var ITEM = cfg.item || (HAS_SEC ? '' : '.mod');
  var ROW = cfg.row || (HAS_SEC ? '' : '.mod-row');
  /* data-label="" 表示不出跳转 chip，与 data-section="" 同一条写法：属性不写
     才回落到缺省。配装索引页的大节就是场景，而场景那一排开关已经在页面上，
     再出一排跳转 chip 就是同一批字的第二个来源。 */
  var LABEL = 'label' in cfg ? cfg.label : '.art-head h2';
  var NOUN = cfg.noun || '模组';
  var HINT = cfg.hint || '';
  /* 选择器为空串时 querySelectorAll 直接抛，不能只靠它返回空表。 */
  var sections = SEC ? Array.prototype.slice.call(document.querySelectorAll(SEC)) : [];
  var stick = 0;

  /* resize 一帧只跑一次。measure() 读顶栏高度、再往 :root 写自定义属性——写根变量
     让整棵树的样式失效，下一个 resize 事件里那次读因此必然触发全文档强制同步布局；
     watch() 还要销毁并重建观察者。拖窗口每秒几十次，合并到一帧即可。 */
  /* 图建好之后把源表收起来。**不用 hidden**：那把表从无障碍树里一并摘掉了，
     屏幕阅读器只剩一句 aria-label，折线图 201 行坐标与轮换表的副本顺序全没了——
     开着 JS 反而比不开少东西。

     **收在外包的一层 div 上，不收在 <table> 自己身上。**表的 width / height 被当成
     最小值，1px 收不动它：实测仍是 245×8037 的盒子，撑出横向溢出。 */
  function tuck(table) {
    var box = document.createElement('div');
    box.className = 'off-screen';
    table.parentNode.insertBefore(box, table);
    box.appendChild(table);
  }

  function onResize(fn) {
    var queued = false;
    addEventListener('resize', function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; fn(); });
    });
  }

  /* 分节 sticky 单元贴 .site-head 下沿，偏移量按实测高度写回 CSS 变量 */
  function measure() {
    if (!head) return;
    stick = head.offsetHeight;
    document.documentElement.style.setProperty('--stick', stick + 'px');
  }

  /* 列组模式：表头的 data-g 声明每列属于哪一组，工具条按组给开关。
     列多到一屏放不下的表用它，读者自己拼视图。首列所在的那组是身份列
     （行标题与它的近邻），不给开关、任何时候都在。

     隐藏走一张内建样式表按列序下规则，不给每个格子挂属性——94 行 43 列
     挂一遍要给 HTML 多出十万字节。合并行没有 <th>，序号整体前移一位，
     所以同一列要下两条规则。 */
  function columns() {
    var heads = [].slice.call(document.querySelectorAll('.gen thead th'));
    var fixed = heads[0].dataset.g;
    var names = [];
    heads.forEach(function (th) {
      if (th.dataset.g !== fixed && names.indexOf(th.dataset.g) < 0) names.push(th.dataset.g);
    });

    var on = {};
    (slot.dataset.cols || '').split('、').forEach(function (n) { if (n) on[n] = true; });
    /* 互斥的几组一次只开一组：几十列同屏会把行撑得过长，扫读时对不上行 */
    var solo = (slot.dataset.solo || '').split('、').filter(Boolean);

    var sheet = document.createElement('style');
    document.head.appendChild(sheet);
    var spk = heads.reduce(function (a, th, i) {
      if (/^\d+s$/.test(th.textContent.trim())) a.push(i);
      return a;
    }, []);
    if (spk.length > 1) lazy('spark.js').then(function (m) { m.default(heads, spk); });

    function apply() {
      var sel = [];
      heads.forEach(function (th, i) {
        if (th.dataset.g === fixed || on[th.dataset.g]) return;
        sel.push('.gen thead th:nth-child(' + (i + 1) + ')');
        sel.push('.gen tbody tr:has(> th) > :nth-child(' + (i + 1) + ')');
        sel.push('.gen tbody tr:not(:has(> th)) > :nth-child(' + i + ')');
      });
      sheet.textContent = sel.length ? sel.join(',') + '{display:none}' : '';
    }

    var nav = document.createElement('nav');
    nav.className = 'tool-chips';
    nav.setAttribute('aria-label', '列组');
    var chips = {};
    names.forEach(function (name) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'toggle';
      chip.textContent = name;
      chips[name] = chip;
      chip.addEventListener('click', function () {
        on[name] = !on[name];
        if (on[name] && solo.indexOf(name) >= 0) {
          solo.forEach(function (other) { if (other !== name) on[other] = false; });
        }
        press();
        apply();
      });
      nav.appendChild(chip);
    });

    function press() {
      names.forEach(function (name) {
        chips[name].setAttribute('aria-pressed', on[name] ? 'true' : 'false');
      });
    }

    slot.appendChild(nav);
    press();
    apply();
    if (document.querySelector('main[data-src="docs/dps-ranking"]')) {
      lazy('../dps-ranking/filter.js').then(function (m) { m.default(heads); });
    }
    document.documentElement.classList.remove('cols-loading');
  }

  /* 当前时刻高亮（.toolbar 带 data-clock 的页面）：表里哪一行哪一列是「现在」只有
     运行时才知道，不能写进产出，所以由这里按本机时钟打属性，颜色归页面样式表。

     打两个属性，不是一个：整行 data-now-row 落在 <tr> 上，整列 data-now-col 落在
     每个格子上。两条高亮各答一个问题——「今天一天怎么转」看列，「这个钟点各天在
     哪」看行——交点同时属于两者。**行的那层必须落在 <tr>、列的那层落在格子**：
     同落在格子上时两条规则争同一个背景，只有一条生效；分两层则格子压在行上，
     交点是真的叠加。

     行按首格开头的两位时刻找、列按表头的星期文本找，**不按序号**——序号会在源稿
     调整行列顺序时静默指错格子。取前两位而不是整格相等：首列写的是时段区间
     （00:00-01:00），起始时刻就在开头那两位。对不上就报出来，不静默留空。
     整点重排一次：页面开着跨过整点，高亮跟着走；跨过午夜时列也跟着换。 */
  var WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function nowCell() {
    /* 这一页还有轮换轴与周期表（data-rota／data-cycle），时钟高亮不认它们——
       不排除的话表头与行会被别的表的格子混在一起，找到的列压根不在这张表上。 */
    var table = document.querySelector('.gen:not([data-rota]):not([data-cycle])');
    if (!table) return;
    var heads = [].slice.call(table.querySelectorAll('thead th'));
    var rows = [].slice.call(table.querySelectorAll('tbody tr'));
    var lit = [];

    function paint() {
      lit.forEach(function (el) {
        el.removeAttribute('data-now-row');
        el.removeAttribute('data-now-col');
      });
      lit = [];
      var d = new Date(Date.now() + 288e5);
      var want = WEEKDAYS[d.getUTCDay()];
      var hh = ('0' + d.getUTCHours()).slice(-2);
      var col = heads.findIndex(function (th) { return th.textContent.trim() === want; });
      var row = rows.find(function (tr) {
        return tr.firstElementChild.textContent.trim().slice(0, 2) === hh;
      });
      if (col < 0 || !row) {
        console.warn('当前时刻高亮：表里找不到 ' + want + ' ' + hh + ' 时那一行一列');
        return;
      }
      row.setAttribute('data-now-row', '');
      lit.push(row);
      /* 表头与该列每一格：合并行会让序号前移，这一页没有合并，直接按序号取 */
      [heads[col]].concat(rows.map(function (tr) { return tr.children[col]; }))
        .forEach(function (el) { el.setAttribute('data-now-col', ''); lit.push(el); });
      /* 多给 1 秒，免得在整点前几毫秒醒来、算出同一格又排一次零延时 */
      setTimeout(paint, 3600000 - (d.getUTCMinutes() * 60 + d.getUTCSeconds()) * 1000 + 1000);
    }
    paint();
  }


  if (slot && slot.dataset.clock !== undefined) nowCell();

  if (slot && slot.dataset.rota !== undefined) {
    var rt = document.querySelector('.gen[data-rota]');
    if (rt || document.querySelector('.gen[data-cycle]')) {
      lazy('rota.js').then(function (m) { m.default(rt, { tuck: tuck }); });
    }
  }

  if (slot && slot.dataset.chart !== undefined) {
    lazy('chart.js').then(function (m) {
      m.default({ tuck: tuck, onResize: onResize, slot: slot });
      document.documentElement.classList.remove('chart-loading');
      measure();
    }).catch(function (e) {
      var table = document.querySelector('.gen');
      var box = table && table.parentNode;
      if (box && box.classList.contains('off-screen')) {
        box.parentNode.insertBefore(table, box);
        box.remove();
      }
      var fig = document.querySelector('.chart');
      if (fig) fig.remove();
      document.documentElement.classList.remove('chart-loading');
      var error = document.createElement('p');
      error.setAttribute('role', 'alert');
      error.textContent = '图表载入失败，请查看下方数据表或刷新重试。';
      slot.appendChild(error);
      console.error('图表初始化失败', e);
      measure();
    });
    measure();
    onResize(measure);
    return;
  }

  if (slot && slot.dataset.cols !== undefined) {
    columns();
    measure();
    onResize(measure);
    return;
  }

  /* 首屏那枚标记：四个状态轮着换类，位置与角度的插值全在 CSS 里
     （site.css「首屏那枚标记」一节）。这里只负责按节拍换类。

     **减弱动效时整个不换，停在术士态。**过渡关掉之后换类只剩瞬切，一枚图案
     跳成另一枚既不是动画也读不出零件怎么走的，不如干脆静止。

     四段各一对「位移 ms、保持 ms」，顺序是术士→泰坦、泰坦→猎人、猎人→收拢、
     收拢→术士。位移那一半同时写在 site.css 的 --morph 上（过渡时长取的是要去
     那一态的值），两处是同一张表；改节拍两处一起改。

     **值不照抄原动画的 2340/820、2340/690、1100/2750、550/550。**原片是一秒钟
     一闪而过的开场，三个图案各停 0.6–0.8s、收拢与重新长出来各只用 1.1s 与 0.55s；
     站上这枚长期挂在首屏、要被反复看，那个节拍下图案还没认清就换掉了，后两段的
     急停急起也读作卡顿。三个图案的保持一律给到 1.3s，四段位移拉平到
     2200/2200/1800/1800，收拢态停 2s——它没有图案，长一点是这一轮的换气。 */
  var MARK_STEP = [[2200, 1300], [2200, 1300], [1800, 2000], [1800, 1300]];

  /* **名字不能叫 mark**：这个 IIFE 里已经有一个 function mark()（当前分节高亮）。
     var 提升到同一个函数作用域，资料页上这一行把它赋成 null，当前分节高亮的
     观察者一触发就报 mark is not a function，整站的 chip 因此不再跟着滚动亮起。 */
  var heroMark = document.querySelector('.hero-mark');
  if (heroMark) cycle(heroMark);

  function cycle(el) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var states = ['warlock', 'titan', 'hunter', 'default'];
    var i = 0;
    /* 每段长短不一，所以是自排的 setTimeout 链而不是一个 setInterval。
       页面落地时标记停在术士态，先把术士那一份保持段走完再动第一步——
       它写在最后一段（收拢→术士）的保持位上。 */
    function next() {
      var step = MARK_STEP[i];
      el.classList.remove(states[i]);
      i = (i + 1) % states.length;
      el.classList.add(states[i]);
      setTimeout(next, step[0] + step[1]);
    }
    setTimeout(next, MARK_STEP[MARK_STEP.length - 1][1]);
  }

  var hero = document.querySelector('.hero-search');
  if (hero) {
    lazy('home.js').then(function (m) { m.default(hero, { words: words, hit: hit, ensurePinyin: ensurePinyin }); });
    lazy('sky.js').then(function (m) { m.default(); });
    measure();
    return;
  }

  function initToolbar() {
  sections = SEC ? Array.prototype.slice.call(document.querySelectorAll(SEC)) : [];
  var eng = (window.starsideEngine && window.starsideEngine.active) ? window.starsideEngine : null;
  var rows, mods, lanes, groups, subs, text, names, gear;
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function collect() {
    if (eng) {
      rows = [];
      mods = [];
      lanes = [];
      groups = [];
      subs = [];
      gear = eng.records.map(function (r) { return Array.isArray(r.names) ? r.names : []; });
      text = eng.records.map(function (r) { return r.text; });
      names = eng.records.map(function (r) { return r.name; });
      return;
    }
    rows = ROW ? all(ROW) : [];
    mods = ITEM ? all(ITEM) : [];
    /* 表内横幅行是组名不是条目，不参与命中，改为跟着自己那一组的可见行走 */
    lanes = ITEM ? all('tr.lane') : [];
    /* 按记录排版那几页的组名：同组的条目是它后面的兄弟节点，到下一个组名为止。
       不能照搬横幅行那一条——那一条按 parentNode 判，而这里同一个父节点下
       几组条目连着排。 */
    groups = ITEM ? all('.r-grp') : [];
    /* 分节里再分的小标题（配装索引页的职业），跟着紧随其后那一组的可见条目走。
       **这一条只能在 JS 里做**：CSS 要写成 .sub-label:has(+ ul:not(:has(> li:not([hidden]))))，
       而 :has() 不许再套 :has()，整条是无效选择器——写在样式表里不报错也不生效。 */
    subs = ITEM ? all('.sub-label') : [];
    /* 卡片上自带 data-q（以制表符隔开的装备/技能/超能/神器名）一并纳入全文与拼音检索。 */
    gear = mods.map(function (mod) {
      var q = mod.dataset && mod.dataset.q;
      return q ? q.split('\t').filter(Boolean) : [];
    });
    /* 上百个条目，每次按键都取 textContent 会重复遍历整棵子树，先缓存。
       直接存小写：`hit()` 要的就是它，每次按键再转一遍是几十万字符的临时垃圾。 */
    text = mods.map(function (mod, i) {
      var q = gear[i].length ? ' ' + gear[i].join(' ') : '';
      return (mod.textContent + q).toLowerCase();
    });
    /* 拼音只打在条目名上。合并行没有自己的行标题，沿用上一行的名字，
       换一个父节点就断开，避免跨表把名字带到下一张去。 */
    var carry = '', parent = null;
    names = mods.map(function (mod) {
      if (mod.parentNode !== parent) { parent = mod.parentNode; carry = ''; }
      var t = mod.querySelector('th[scope="row"], .r-nm, h4, h3');
      if (t) carry = t.textContent;
      return carry;
    });
  }
  collect();

  /* 没有工具条，或者既没有分节也没有条目才返回（有工具条却没分节的页面仍要建搜索框与筛选）。 */
  if (!slot || (!sections.length && !mods.length && !(eng && eng.records.length))) {
    measure();
    return;
  }


  /* 光杆小标题收起来。**首屏就要跑一次，不能只等 filter()**：那一份只在带 ?q=
     时跑，平常进页面从不跑，于是配装索引页上「本节没有、但别节属于本场景」的
     职业会挂着一个空标题加一张空网格，读者搜一下或点一次筛选才消失。
     生成器那一侧不能不出这一节：选定某个场景时 regroup() 要把别节的卡搬进来
     （raid、地牢 那批搬进地牢），得有落点。 */
  function trimSubs() {
    subs.forEach(function (h) {
      var ul = h.nextElementSibling;
      h.hidden = !(ul && ul.querySelector('li:not([hidden])'));
    });
  }
  trimSubs();

  /* 维度筛选（.toolbar 带 data-facets 的页面：配装索引页）。声明式：
     `显示名=data 键[:修饰]`，分号隔开，例如

         职业=cls:single;场景=scene:single:groups;强度=tier:single;分支=branch:tuck;标签=tag:tuck

     取值一律从卡片的 data-* 上读，多值用制表符隔开（生成器写 &#9;）。**这里不
     认识任何一页的词表**：加一维、改一维的取值都只改生成器，这段不动。

     三个修饰：
       :single  一次只选一个（职业、场景、强度）。
       :groups  分节就是按这一维分的。选定单一值时，重叠的那几节并成一张网格
                （场景重叠：raid、地牢 那批归在第一场景节，选地牢时并进地牢）。
       :tuck    收进那块共用面板，不给它正文里的常驻一排。低频检索的那几维
                （分支、标签）用它：常驻一排一维一行，五维全摊开会顶掉首屏。

     **控件放哪由页面说了算**：页面给了 [data-facet="维度名"] 的空容器就填在那里，
     没给且带 :tuck 的收进共用面板。取值一律扫全部卡片，不随别的维收窄——控件因此
     是常驻的，不会在读者没碰它的时候自己少几枚或整个消失。

     同一维度内多选取并集，维度之间取交集，再与搜索框取交集。 */
  var DIMS = null;
  var vals = null;
  var picked = {};
  function dimPass(i, k) {
    var want = picked[DIMS[k].name];
    if (!want || !want.length) return true;
    return vals[i][k].some(function (v) { return want.indexOf(v) >= 0; });
  }
  function facetPass(i) {
    if (!DIMS) return true;
    if (!DIMS.every(function (d, k) { return dimPass(i, k); })) return false;
    var pr = eng
      ? (eng.records[i] && eng.records[i].attrs && eng.records[i].attrs.pairs)
      : (mods[i].dataset.pairs ? mods[i].dataset.pairs.split('\t') : null);
    if (pr && pr.length && picked['场景'] && picked['场景'].length && picked['档位'] && picked['档位'].length) {
      return pr.some(function (x) {
        var p = x.split(':');
        return picked['场景'].indexOf(p[0]) >= 0 && picked['档位'].indexOf(p[1]) >= 0;
      });
    }
    return true;
  }
  function facetOn() {
    return Object.keys(picked).some(function (k) { return picked[k].length; });
  }
  if (ITEM && cfg.facets) {
    DIMS = cfg.facets.split(';').map(function (spec) {
      var half = spec.split('=');
      var mod = half[1].split(':');
      return { name: half[0], key: mod[0],
               single: mod.indexOf('single') > 0,
               /* 收进工具条那块共用面板，不占正文的常驻竖向空间。 */
               tuck: mod.indexOf('tuck') > 0,
               /* 分节就是按这一维分的：选定单一值时把重叠的那几节并成一张网格。 */
               groups: mod.indexOf('groups') > 0 };
    });
    vals = valsOf();
  }
  function valsOf() {
    if (eng) {
      return eng.records.map(function (r) {
        return DIMS.map(function (d) {
          return (r.attrs && r.attrs[d.key]) || [];
        });
      });
    }
    return mods.map(function (it) {
      return DIMS.map(function (d) {
        var v = it.dataset[d.key];
        return v ? v.split('\t') : [];
      });
    });
  }

  var hideBtn = ITEM ? document.querySelector('[data-hide-by]') : null;
  var hideBy = hideBtn ? hideBtn.dataset.hideBy : '';
  var hideOn = !!hideBtn && hideBtn.getAttribute('aria-pressed') === 'true';
  function byPass(mod) {
    if (!hideOn || !hideBy) return true;
    return (mod.dataset.by || '').split('\t').indexOf(hideBy) < 0;
  }
  function poolSize() {
    if (eng) return eng.records.length;
    var n = 0;
    mods.forEach(function (m) { if (byPass(m)) n++; });
    return n;
  }

  function searchPlaceholder() {
    return '搜索 ' + poolSize() + ' 个' + NOUN + (HINT ? '（' + HINT + '）' : '');
  }

  var search = document.createElement('input');
  search.type = 'search';
  search.className = 'tool-search';
  search.placeholder = searchPlaceholder();
  search.setAttribute('aria-label', '搜索' + NOUN);
  function onPyReady() { if (search.value) filter(search.value); }
  search.addEventListener('focus', function () {
    if (!window.starsidePy) ensurePinyin(onPyReady);
  });
  search.addEventListener('input', function () {
    if (!window.starsidePy) ensurePinyin(onPyReady);
  });
  search.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (search.value) { search.value = ''; filter(''); }
    else { search.blur(); }
  });

  var count = document.createElement('p');
  count.className = 'tool-count';
  count.setAttribute('role', 'status');

  var chipNav = document.createElement('nav');
  chipNav.className = 'tool-chips';
  chipNav.setAttribute('aria-label', cfg.chipLabel || '神器');
  /* data-chip-break：语义分组位。宽屏单行放得下时显示为与站标同款的空心菱形，
     放不下时（如护甲模组 16 节）由 syncWrap() 切到 .is-tworow 折成两行。 */
  var BREAK = cfg.chipBreak || '';
  var chipBreakEl = null;
  var breakIdx = -1;
  var chips = LABEL ? sections.map(function (sec, i) {
    var label = sec.querySelector(LABEL);
    if (!label || (label.hasAttribute && label.hasAttribute('data-chip-skip'))) return null;
    var chip = document.createElement('a');
    chip.className = 'chip';
    chip.href = '#' + sec.id;
    var first = label.firstChild;
    var rawText = (first && first.nodeType === 3
      ? first.textContent : label.textContent).trim();
    chip.textContent = (label.dataset && label.dataset.chip) || rawText;
    if (BREAK && (rawText === BREAK || chip.textContent === BREAK)) {
      breakIdx = i;
      chipBreakEl = document.createElement('span');
      chipBreakEl.className = 'chip-break';
      chipBreakEl.setAttribute('aria-hidden', 'true');
      chipNav.appendChild(chipBreakEl);
    }
    chipNav.appendChild(chip);
    return chip;
  }) : [];
  var hasChips = chips.some(Boolean);
  var glide = null;
  if (hasChips) {
    glide = document.createElement('span');
    glide.className = 'chip-glide';
    glide.setAttribute('aria-hidden', 'true');
    chipNav.appendChild(glide);
  }

  function syncWrap() {
    if (!hasChips || !chipNav.getBoundingClientRect) return;
    if (chipBreakEl) {
      var visBefore = chips.some(function (c, i) { return i < breakIdx && c && !c.hidden; });
      var visAfter = chips.some(function (c, i) { return i >= breakIdx && c && !c.hidden; });
      chipBreakEl.hidden = !(visBefore && visAfter);
    }
    slot.classList.remove('is-tworow');
    var vis = chips.filter(function (c) { return c && !c.hidden; });
    if (vis.length > 1) {
      var top0 = vis[0].getBoundingClientRect().top;
      if (vis.some(function (c) { return Math.abs(c.getBoundingClientRect().top - top0) > 10; })) {
        slot.classList.add('is-tworow');
      }
    }
  }

  function syncGlide(instant) {
    if (!glide || !chipNav.getBoundingClientRect) return;
    var active = chips.find(function (c) {
      return c && !c.hidden && c.getAttribute('aria-current') === 'true';
    });
    if (!active) { glide.classList.remove('is-on'); return; }
    var host = chipNav.getBoundingClientRect();
    var r = active.getBoundingClientRect();
    var jump = instant || !glide.classList.contains('is-on');
    if (jump) glide.style.transition = 'none';
    glide.style.width = Math.max(12, r.width - 12) + 'px';
    glide.style.transform = 'translate3d(' + (r.left - host.left + 6) + 'px,' + (r.bottom - host.top) + 'px,0)';
    glide.classList.add('is-on');
    if (jump) { void glide.offsetWidth; glide.style.transition = ''; }
  }

  var pinned = -1;
  function unpin() { pinned = -1; }
  function setCurrent(idx) {
    chips.forEach(function (chip, i) {
      if (!chip) return;
      if (i === idx) chip.setAttribute('aria-current', 'true');
      else chip.removeAttribute('aria-current');
    });
    syncGlide(false);
  }

  chipNav.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a.chip');
    if (!a) return;
    var sec = document.getElementById(a.getAttribute('href').slice(1));
    if (!sec) return;
    ev.preventDefault();
    if (eng) eng.hydrateSection(sec.id);
    pinned = chips.indexOf(a);
    setCurrent(pinned);
    sec.scrollIntoView({ behavior: 'instant' });
    if (typeof requestAnimationFrame === 'function' && sec.getBoundingClientRect) {
      requestAnimationFrame(function () {
        if (Math.abs(sec.getBoundingClientRect().top - (stick + 16)) > 24) {
          sec.scrollIntoView({ behavior: 'instant' });
        }
      });
    }
    ['wheel', 'touchstart', 'keydown'].forEach(function (t) {
      addEventListener(t, unpin, { once: true, passive: true });
    });
    try { history.replaceState(history.state, '', a.getAttribute('href')); } catch (e) {}
  });

  if (ITEM) {
    slot.appendChild(search);
    slot.appendChild(count);
  }
  /* 一枚跳转 chip 都没有时不挂这一层：它是 .toolbar 的 flex 项，空着照样吃掉
     一个 18px 的 gap，工具条右端因此空出一块。 */
  if (hasChips) slot.appendChild(chipNav);

  /* 每一维一个控件。**放哪由页面说了算**：页面给了 [data-facet="维度名"] 的空
     容器，就填在那里（配装索引页的场景——主轴，摊开成一排居中的素字开关）；
     没给就在工具条上出一个下拉框。app.js 因此不认识任何一维的名字。

     下拉框用 <details> 而不是 popover：popover 白拿点外面关闭、Esc 与 top layer，
     但定位要靠 CSS anchor positioning，那个还不是 Baseline（Firefox 仍在 flag
     后），面板会掉到视口正中，位置还得自己算。<details> 的开关、键盘与无障碍
     全部原生正确，面板在正常流里不必定位，只缺「点外面关掉」——那是下面六行。
     等 anchor positioning 进了 Baseline 再换。

     **只有一个值的维度整个不出**：筛不掉任何东西，占一格还让人以为点了没反应。 */
  /* 收起来的那几维共用一枚触发器与一块面板：展开时三组全在眼前，收起来只占一枚控件的宽度。 */
  var tuckBox = null;
  var tuckTally = null;
  var tuckFoot = null;
  var tuckText = null;
  function tuckHost() {
    if (!tuckBox) {
      /* 面板坐哪也由页面说了算，与 [data-facet="维度名"] 同一条：页面给了
         [data-facet-tuck] 就坐那儿，没给就退回工具条。 */
      var seat = document.querySelector('[data-facet-tuck]') || slot;
      tuckBox = seat.appendChild(document.createElement('details'));
      tuckBox.className = 'drop';
      var sum = document.createElement('summary');
      sum.className = 'toggle';
      sum.textContent = '筛选';
      /* 选了几项写在触发器上：面板收起来之后，不标出来就看不见还筛着。 */
      tuckTally = sum.appendChild(document.createElement('b'));
      tuckBox.appendChild(sum);
      var menu = tuckBox.appendChild(document.createElement('div'));
      menu.className = 'menu';
    }
    return tuckBox.querySelector('.menu');
  }

  /* 触发器上的计数，以及面板自己的存亡：各维的取值都少于两个时，
     留一枚点开是空的触发器不如整个不出。 */
  function syncTuck() {
    if (!tuckBox) return;
    var names = [];
    var live = false;
    DIMS.forEach(function (d) {
      if (d.bar) return;
      names = names.concat(picked[d.name]);
      if (!d.host.hidden) live = true;
    });
    tuckTally.textContent = names.length ? String(names.length) : '';
    tuckBox.querySelector('summary').setAttribute('title',
      names.length ? '已选：' + names.join('、') : '');
    if (tuckFoot) {
      tuckFoot.hidden = !names.length;
      tuckText.textContent = names.length ? '已选：' + names.join('、') : '';
    }
    tuckBox.hidden = !live;
  }

  if (DIMS) {
    /* **先把五维的宿主与选中表铺齐，再逐维画**。syncTuck() 每次都数遍所有维度，
       边建边画的话第一维画完就去读还没建到的那几维，读到 undefined。 */
    DIMS.forEach(function (d) {
      picked[d.name] = [];
      var page = document.querySelector('[data-facet="' + d.name + '"]');
      d.bar = !!page;
      d.noAll = !!(page && page.dataset && page.dataset.noAll !== undefined);
      d.noLabel = !!(page && page.dataset && page.dataset.noLabel !== undefined);
      d.order = page && page.dataset && page.dataset.order ? page.dataset.order.split(',') : null;
      d.icons = page && page.dataset && page.dataset.icons ? JSON.parse(page.dataset.icons) : null;
      d.host = page || tuckHost().appendChild(document.createElement('div'));
      if (!page) d.host.className = 'tuck-row';
    });
    DIMS.forEach(function (d, k) { paint(k); });
    if (tuckBox) {
      tuckFoot = tuckBox.querySelector('.menu').appendChild(document.createElement('div'));
      tuckFoot.className = 'tuck-foot';
      tuckFoot.hidden = true;
      tuckText = tuckFoot.appendChild(document.createElement('span'));
      var clr = tuckFoot.appendChild(document.createElement('button'));
      clr.type = 'button';
      clr.className = 'op';
      clr.textContent = '清空筛选';
      clr.onclick = function () {
        DIMS.forEach(function (d) { if (!d.bar) { picked[d.name] = []; sync(d); } });
        filter(search.value);
      };
      syncTuck();
    }
    /* 点面板以外的地方关掉下拉框。<details> 唯一不白送的一件。 */
    document.addEventListener('click', function (ev) {
      if (tuckBox && tuckBox.open && !tuckBox.contains(ev.target)) tuckBox.open = false;
    });
  }

  function tierRank(s) {
    if (s === '独一档') return -1;
    if (/^T\d/.test(s)) return +s.slice(1);
    return s.length < 2 && 'SABCDEF'.includes(s) ? 'SABCDEF'.indexOf(s) : 99;
  }

  function scan(k) {
    /* 第 k 维的取值，一律扫全部卡片。**不随别的维收窄**：跟着别的维变的话，读者
       没碰这一维，它却自己少了几枚甚至整个消失。取值固定下来，控件就是常驻的。 */
    var seen = [];
    vals.forEach(function (v) {
      v[k].forEach(function (x) { if (x && seen.indexOf(x) < 0) seen.push(x); });
    });
    if (DIMS[k].order) {
      var ord = DIMS[k].order;
      seen.sort(function (a, b) {
        var ia = ord.indexOf(a);
        var ib = ord.indexOf(b);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });
    } else if (DIMS[k].key === 'tier') {
      seen.sort(function (a, b) { return tierRank(a) - tierRank(b); });
    }
    return seen;
  }

  /* 选中态就地改，不重画：重画会把展开着的下拉框合上，勾第二项就没法勾了。 */
  function sync(d) {
    var on = picked[d.name];
    Array.prototype.forEach.call(d.host.querySelectorAll('button'), function (b) {
      /* 「全部」那一枚没有 data-v，它的按下态就是「这一维一个都没选」。 */
      b.setAttribute('aria-pressed',
        (b.dataset.v === undefined ? !on.length : on.indexOf(b.dataset.v) >= 0)
          ? 'true' : 'false');
    });
    if (!d.bar) syncTuck();
  }

  /* 分节按场景分，而场景是重叠的：84 篇里有 21 篇同时属于 raid 与地牢，它们
     自成一节。**选定单一场景时把重叠的那批并进去**——点 raid 就该看见一张 25 张
     的网格，而不是「raid 4 张」加下面另一节 21 张。

     搬的是卡不是复制：DOM 里每张卡始终只有一份，点赞、计数与截图都只算一次。
     原位置记在卡自己身上，回到「全部」时放回去。判据取自分节的 data-scene，
     这里不再写一份场景表。 */
  /* 加载时就有条目的那些分节。见 filter() 里那段：判据必须取这一刻。 */
  var hadItems = (ROW || ITEM)
    ? sections.map(function (sec) { return !!sec.querySelector(ROW || ITEM); }) : [];

  // 与上面取 sections 那一处同一道守卫：SEC 是空串时拼出来的 ' .entries' 不抛，
  // 直接命中全文档，regroup() 会去搬不属于任何分节的卡。
  var lists = SEC
    ? Array.prototype.slice.call(document.querySelectorAll(SEC + ' .entries')) : [];
  /* 每张卡记下它的原属列表与全局次序。**次序要记**：搬走再搬回来时不能拿
     「原来的下一个兄弟」当锚点——那个兄弟自己可能也搬走了，此刻不在目标列表里，
     insertBefore 会抛 NotFoundError（配装索引页 raid/猎人 那 13 张里相邻的组合卡
     一大片，必然撞上）。改成搬完之后按 ord 重排，锚点问题不存在。 */
  var seq = 0;
  lists.forEach(function (ul) {
    Array.prototype.forEach.call(ul.children, function (li) {
      li.from = ul;
      li.ord = seq++;
    });
  });

  var shareBtns = [];
  if (lists.length && DIMS) {
    var gIdx = DIMS.findIndex(function (d) { return d.groups; });
    if (gIdx >= 0) {
      sections.forEach(function (sec) {
        var sc = sec.dataset.scene;
        if (!sc) return;
        var shared = mods.filter(function (li) {
          return li.from && li.from.parentNode !== sec
            && (li.dataset.scene || '').split('\t').indexOf(sc) >= 0;
        });
        if (!shared.length) return;
        var h2 = sec.querySelector('.sect-label');
        if (!h2) return;
        var fromSc = (shared[0].from && shared[0].from.parentNode
          && shared[0].from.parentNode.dataset.scene) || '突袭';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'scene-share';
        btn.onclick = function () { pick(DIMS[gIdx], gIdx, sc); };
        sec.insertBefore(btn, h2.nextElementSibling);
        shareBtns.push({ btn: btn, sc: sc, shared: shared, fromSc: fromSc });
      });
    }
  }
  function syncShare(want) {
    shareBtns.forEach(function (s) {
      var n = s.shared.filter(byPass).length;
      s.btn.textContent = '另有 ' + n + ' 套' + NOUN + '与' + s.fromSc + '通用 · 点此并入本节查看';
      s.btn.hidden = !n || want === s.sc;
    });
  }
  syncShare('');

  function regroup(want) {
    if (!lists.length) return;
    syncShare(want);
    /* 落点按「同一节、同一个职业小节」找：合并发生在小节这一层，点 raid 之后
       仍只有一组「猎人/泰坦/术士」。生成器保证落点存在——每个场景节的小节按
       这个场景下所有配装的职业集合出，不只按本节现有的那些。 */
    function landing(li) {
      var to = null;
      lists.forEach(function (ul) {
        var own = (ul.parentNode.dataset.scene || '').split('\t');
        if (own.length === 1 && own[0] === want && ul.dataset.cls === li.dataset.cls) to = ul;
      });
      return to;
    }
    lists.forEach(function (ul) {
      Array.prototype.slice.call(ul.children).forEach(function (li) {
        var to = (want && (li.dataset.scene || '').split('\t').indexOf(want) >= 0
          && landing(li)) || li.from;
        if (li.parentNode !== to) to.appendChild(li);
      });
    });
    /* appendChild 只保证落在末尾，不保证顺序，所以搬完再按 ord 重排一遍——
       生成器排好的「强度在前、同档按时间降序」因此在搬进搬出之后仍然成立。
       appendChild 对已在本列表里的节点就是移到末尾，不必先摘。 */
    lists.forEach(function (ul) {
      Array.prototype.slice.call(ul.children)
        .sort(function (a, b) { return a.ord - b.ord; })
        .forEach(function (li) { ul.appendChild(li); });
    });
  }

  function pick(d, k, x) {
    var w = picked[d.name];
    var at = w.indexOf(x);
    /* :single 维点第二枚即换掉第一枚，再点自己即清空；x 为 null 是「全部」。
       数据侧一套配装只有一个场景，读者侧也就没有多选它的道理。 */
    if (x === null) picked[d.name] = [];
    else if (d.single) picked[d.name] = at < 0 ? [x] : [];
    else if (at < 0) w.push(x); else w.splice(at, 1);
    sync(d);
    /* 分节的依据就是这一维时，选定单一值即把重叠的那几节并成一张网格。 */
    if (d.groups) regroup(picked[d.name].length === 1 ? picked[d.name][0] : '');
    filter(search.value);
  }

  function paint(k) {
    var d = DIMS[k];
    var seen = scan(k);
    picked[d.name] = picked[d.name].filter(function (x) { return seen.indexOf(x) >= 0; });
    d.host.textContent = '';
    d.host.hidden = seen.length < 2;
    if (d.host.hidden) { if (!d.bar) syncTuck(); return; }
    paintBar(d, k, seen);
    sync(d);
  }

  function chipFor(d, k, text, value) {
    var c = document.createElement('button');
    c.type = 'button';
    if (value !== null && d.icons && d.icons[value]) {
      c.className = 'toggle is-ico';
      c.innerHTML = d.icons[value];
      c.title = text;
      c.setAttribute('aria-label', text);
    } else {
      c.className = 'toggle';
      c.textContent = text;
    }
    if (value !== null) c.dataset.v = value;
    c.setAttribute('aria-pressed', 'false');
    c.onclick = function () { pick(d, k, value); };
    return c;
  }

  /* 正文那几排与面板里共用同一个画法：维度名 + 开关。页面给了 data-no-all 时
     单选维不出「全部」，点已选图标再点一次即回到全部。 */
  function paintBar(d, k, seen) {
    if (!d.noLabel) {
      var name = document.createElement('span');
      name.className = 'facet-label';
      name.textContent = d.name;
      d.host.appendChild(name);
    }
    if (d.single && !d.noAll) d.host.appendChild(chipFor(d, k, '全部', null));
    seen.forEach(function (x) { d.host.appendChild(chipFor(d, k, x, x)); });
  }

  /* 0 命中时的正文空状态与一键重置。只在零命中那一刻惰性建出，平时不占 DOM。 */
  var emptyBox = null;
  var emptyMsg = null;
  var resetBtn = document.querySelector('[data-facet-reset]');
  function clearFilters() {
    search.value = '';
    if (DIMS) {
      DIMS.forEach(function (d) {
        picked[d.name] = [];
        sync(d);
        if (d.groups) regroup('');
      });
    }
    filter('');
  }
  if (resetBtn) {
    resetBtn.onclick = clearFilters;
    resetBtn.disabled = true;
  }
  function resetAll() {
    if (hideBtn && hideOn) {
      hideOn = false;
      hideBtn.setAttribute('aria-pressed', 'false');
      search.placeholder = searchPlaceholder();
      syncShare('');
    }
    clearFilters();
  }
  function syncEmpty(miss, hiddenHits) {
    if (!miss) {
      if (emptyBox) emptyBox.hidden = true;
      return;
    }
    if (!emptyBox) {
      var host = (sections[0] && sections[0].parentNode) || document.querySelector('main');
      if (!host) return;
      emptyBox = document.createElement('div');
      emptyBox.className = 'tool-empty';
      emptyBox.setAttribute('role', 'status');
      emptyMsg = document.createElement('p');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'op';
      btn.textContent = '清空筛选';
      btn.onclick = resetAll;
      emptyBox.appendChild(emptyMsg);
      emptyBox.appendChild(btn);
      host.appendChild(emptyBox);
    }
    emptyMsg.textContent = hiddenHits > 0 && hideBtn
      ? '未找到匹配的' + NOUN + '（另有 ' + hiddenHits + ' 个因「' + hideBtn.textContent.trim() + '」被隐藏），可放宽筛选或重置'
      : '未找到匹配的' + NOUN + '，可放宽筛选或清空搜索词';
    emptyBox.hidden = false;
  }

  /* 命中即显示；整行原文不命中时再拿资料库物品名走拼音与英文。介绍不走这两条。
     整行三档皆不命中则整行隐藏，整节不命中则整节与其 chip 一同隐藏。
     检索期间三档并排对照关系失效，清空即恢复。 */
  function matchItem(i, terms) {
    if (hit(text[i], terms)) return true;
    var py = window.starsidePy;
    if (!py) return false;
    var nm = names[i];
    var list = gear[i];
    if (!nm && !list.length) return false;
    for (var k = 0; k < terms.length; k++) {
      var t = terms[k];
      if (text[i].indexOf(t) !== -1) continue;
      if (nm && py.hit(nm, [t])) continue;
      var ok = false;
      for (var g = 0; g < list.length; g++) {
        if (py.hit(list[g], [t])) { ok = true; break; }
      }
      if (!ok) return false;
    }
    return true;
  }

  function filter(query) {
    var terms = words(query);
    var hits = 0;
    var hiddenHits = 0;
    var active = !!query.trim() || facetOn();
    if (eng) {
      var res = eng.applyFilter(function (_, i) {
        return matchItem(i, terms) && facetPass(i);
      }, active);
      hits = res.hits;
      sections.forEach(function (sec, i) {
        if (chips[i]) chips[i].hidden = !res.sectionVisible[i];
      });
    } else {
    /* **值没变就不写。**`hidden` 对应 display:none，写一次就要重排整张表；
       weapon-perks 有 413 行，删掉一个字往往只有几行的可见状态真的变了。 */
    mods.forEach(function (mod, i) {
      var matched = matchItem(i, terms) && facetPass(i);
      var byOk = byPass(mod);
      var on = matched && byOk;
      if (mod.hidden === on) mod.hidden = !on;
      if (on) hits++;
      else if (matched && !byOk) hiddenHits++;
    });
    rows.forEach(function (row) {
      row.hidden = !row.querySelector(ITEM + ':not([hidden])');
    });
    /* 横幅行独占一个 tbody，同组的数据行跟在它后面：整组都被搜没了就一并收起，
       不留一条光杆组名。 */
    lanes.forEach(function (lane) {
      lane.hidden = !lane.parentNode.querySelector('tr:not(.lane):not([hidden])');
    });
    groups.forEach(function (grp) {
      var on = false;
      for (var n = grp.nextElementSibling; n && !n.classList.contains('r-grp');
           n = n.nextElementSibling) {
        if (n.classList.contains('rec') && !n.hidden) { on = true; break; }
      }
      grp.hidden = !on;
    });
    trimSubs();
    /* 本来就没有条目的分节不参与过滤：增伤页的「世界与活动」整节是几段规则、
       一个条目都没有，按「没有可见条目就收起」判会在第一次敲搜索框时整节消失，
       且清空查询也回不来（空查询让条目全部可见，这一节仍然是零条目）。
       **判据取加载那一刻，不是现在**：配装索引页会把卡搬进别的节（regroup），
       搬空的那一节现在查也是零条目，按现在判它就永远收不起来。 */
    sections.forEach(function (sec, i) {
      var scope = ROW || ITEM;
      var empty = hadItems[i] && !sec.querySelector(scope + ':not([hidden])');
      sec.hidden = empty;
      if (chips[i]) chips[i].hidden = empty;
    });
    }
    if (resetBtn) resetBtn.disabled = !active;
    count.textContent = active ? hits + ' / ' + poolSize() + (hiddenHits > 0 ? '（另有 ' + hiddenHits + ' 个已隐藏）' : '') : '';
    slot.toggleAttribute('data-miss', active && !hits);
    syncEmpty(active && !hits, hiddenHits);
    syncWrap();
    syncGlide(true);
    remember(query);
    return hits;
  }
  window.starsideFilter = filter;

  /* 搜索词与各维的选中记在这一格历史的 state 上：点进一套配装再按返回，页面若没从
     bfcache 回来（脚本重跑、控件回到初始态），按它恢复，见文末。只改 state 不改
     地址，不攒历史。file:// 下 replaceState 抛 SecurityError，那时只是不记。 */
  function remember(query) {
    try {
      var st = { q: query, facets: picked };
      if (hideBtn) st.hideBy = hideOn;
      history.replaceState(Object.assign({}, history.state, st), '');
    } catch (e) {}
  }

  /* 当前分节高亮：把视口顶端裁到 sticky 下沿，落在剩下那块里最靠上的分节即当前。

     用 IntersectionObserver 而不是在滚动事件里读 getBoundingClientRect()——后者
     每次滚动都要遍历所有分节做布局读取，前者由浏览器自己算好再推过来，滚动路径上
     零布局读取。搜索隐藏分节时 display:none，观察者自动报离开，不必手动同步。 */
  var onScreen = [];
  var io = null;

  function mark() {
    if (pinned >= 0) return;
    setCurrent(sections.findIndex(function (sec) { return onScreen.indexOf(sec) >= 0; }));
  }

  /* rootMargin 依赖实测的 stick，改了要重建观察者。

     **没有跳转 chip 就不建**：观察者存在的唯一目的是让 mark() 点亮当前那一枚，
     配装索引页 data-label 给的是空串、chips 是空表，建了也只是每次 resize
     断开重连一遍，看不出任何效果。 */
  function watch() {
    if (io) io.disconnect();
    if (!hasChips) return;
    onScreen = [];
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var at = onScreen.indexOf(e.target);
        if (e.isIntersecting && at < 0) onScreen.push(e.target);
        else if (!e.isIntersecting && at >= 0) onScreen.splice(at, 1);
      });
      mark();
    }, { rootMargin: -(stick + 24) + 'px 0px 0px 0px' });
    sections.forEach(function (sec) { io.observe(sec); });
  }

  search.addEventListener('input', function () { filter(search.value); });

  if (hideBtn) {
    hideBtn.onclick = function () {
      hideOn = !hideOn;
      hideBtn.setAttribute('aria-pressed', hideOn ? 'true' : 'false');
      search.placeholder = searchPlaceholder();
      var gDim = DIMS && DIMS.find(function (d) { return d.groups; });
      var want = gDim && picked[gDim.name] && picked[gDim.name].length === 1 ? picked[gDim.name][0] : '';
      syncShare(want);
      filter(search.value);
    };
  }

  /* 从首页的全站搜索点进来时带着 ?q=：预填并过滤一次，落点交给浏览器按 # 锚点滚。
     **先过滤再滚**——defer 脚本在解析完成后、锚点定位前执行，顺序天然是对的；
     反过来滚完再隐藏行，读者会停在错位的地方。 */
  var came = new URLSearchParams(location.search).get('q');
  var kept = history.state;
  var hashScrolled = false;
  function scrollToHash() {
    if (hashScrolled || !eng || !location.hash || window.scrollY > 0) return;
    var id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (_) { id = location.hash.slice(1); }
    var el = id && document.getElementById(id);
    if (el && !el.hidden) {
      hashScrolled = true;
      el.scrollIntoView({ behavior: 'instant' });
      if (typeof requestAnimationFrame === 'function' && el.getBoundingClientRect) {
        requestAnimationFrame(function () {
          if (!el.hidden && Math.abs(el.getBoundingClientRect().top - (stick + 16)) > 24) {
            el.scrollIntoView({ behavior: 'instant' });
          }
        });
      }
    }
  }
  if (hideBtn && kept && typeof kept.hideBy === 'boolean') {
    hideOn = kept.hideBy;
    hideBtn.setAttribute('aria-pressed', hideOn ? 'true' : 'false');
    search.placeholder = searchPlaceholder();
    syncShare('');
  }
  if (ITEM && kept && (kept.q || kept.facets)) {
    /* 返回键回到这一页：按上次离开时的状态重放。取值不在了的（换过一版产出）丢掉。
       先于浏览器恢复滚动位置执行，读者落回原来那张卡。 */
    if (DIMS && kept.facets) DIMS.forEach(function (d, k) {
      var prev = (kept.facets[d.name] || []).slice();
      var seen = scan(k);
      picked[d.name] = prev.filter(function (x) { return seen.indexOf(x) >= 0; });
      sync(d);
      if (d.groups && picked[d.name].length === 1) regroup(picked[d.name][0]);
    });
    search.value = kept.q || '';
    if (search.value) ensurePinyin(function () { if (search.value) filter(search.value); });
    filter(search.value);
  } else if (came && ITEM) {
    search.value = came;
    ensurePinyin(function () { if (search.value) { filter(search.value); scrollToHash(); } });
    filter(came);
  } else if (hideOn && ITEM) {
    filter('');
  }

  syncWrap();
  measure();
  if (came && ITEM) scrollToHash();
  watch();
  syncGlide(true);
  onResize(function () { syncWrap(); measure(); watch(); syncGlide(true); });
  }

  if (window.starsideEngine && window.starsideEngine.active && window.starsideEngine.ready) {
    window.starsideEngine.ready.then(initToolbar, function () { measure(); });
  } else {
    initToolbar();
  }
})();
