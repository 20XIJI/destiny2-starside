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
}());
