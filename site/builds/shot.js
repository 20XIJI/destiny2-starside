import { open as openStudio, canvasToBlob } from '../assets/img-studio.js';

const SCALE = 2;
const CONTENT_WIDTH = 1060;
const PAD_X = 24;
const CANVAS_WIDTH = CONTENT_WIDTH + PAD_X * 2;

const dataUriCache = new Map();
let cssCacheKey = '';
let cssCachePromise = null;

function base64(buf) {
  const bytes = new Uint8Array(buf);
  const STEP = 0x8000;
  let s = '';
  for (let i = 0; i < bytes.length; i += STEP) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
  }
  return btoa(s);
}

function dataUri(url) {
  let pending = dataUriCache.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(url + ' → HTTP ' + res.status);
        const type = res.headers.get('content-type') || 'application/octet-stream';
        return res.arrayBuffer().then((buf) => 'data:' + type + ';base64,' + base64(buf));
      })
      .catch((err) => {
        dataUriCache.delete(url);
        throw err;
      });
    dataUriCache.set(url, pending);
  }
  return pending;
}

async function inlineFontsInCss(css, baseHref) {
  const blocks = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)];
  if (!blocks.length) return css;
  const urlPairs = new Map();
  for (const [block] of blocks) {
    for (const [whole, raw] of block.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
      if (raw.startsWith('data:')) continue;
      const abs = new URL(raw, baseHref).href;
      urlPairs.set(whole, abs);
    }
  }
  if (!urlPairs.size) return css;
  const entries = [...urlPairs.entries()];
  const uris = await Promise.all(entries.map(([, abs]) => dataUri(abs)));
  let out = css;
  for (let i = 0; i < entries.length; i++) {
    out = out.split(entries[i][0]).join('url("' + uris[i] + '")');
  }
  return out;
}

function inlineCss() {
  const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
  if (!links.length) throw new Error('这一页一份样式表都没引，出图必然是白的');
  const key = links.map((l) => l.href).join('\n');
  if (cssCachePromise && cssCacheKey === key) return cssCachePromise;
  cssCacheKey = key;
  cssCachePromise = Promise.all(
    links.map(async (link) => {
      const res = await fetch(link.href);
      if (!res.ok) throw new Error(link.href + ' → HTTP ' + res.status);
      return inlineFontsInCss(await res.text(), link.href);
    })
  )
    .then((parts) => {
      const merged = parts.join('\n');
      return merged.replace(/(^|[}\s,])(:root)(?=[\s,{:.#[])/g, '$1$2, .shot-root');
    })
    .catch((err) => {
      cssCachePromise = null;
      throw err;
    });
  return cssCachePromise;
}

function rootCss(width) {
  return `.shot-root {
  --vw: ${width / 100}px;
  --wrap: ${CONTENT_WIDTH}px;
  --min: ${width}px;
  color: var(--bone);
  font: 400 14px/1.85 var(--font-body);
  font-variant-numeric: tabular-nums;
  background:
    repeating-linear-gradient(0deg, var(--grid) 0 1px, transparent 1px 88px),
    repeating-linear-gradient(90deg, var(--grid) 0 1px, transparent 1px 88px),
    var(--atmo),
    var(--ink);
  background-repeat: repeat, repeat, repeat-x, repeat;
  background-size: auto, auto, 100% 640px, auto;
}
.shot-accent {
  height: 2px;
  background: var(--accent, var(--hair-lit));
  opacity: .9;
}
.shot-stage {
  padding: 24px ${PAD_X}px 0;
}
.shot-stage > main,
.shot-stage > .set-one {
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 0;
}
.shot-stage > main > .block:last-of-type,
.shot-stage > .set-one > .block:last-of-type {
  margin-bottom: 0;
}
.shot-stage textarea {
  overflow: hidden;
  resize: none;
}
.shot-stage .shot-desc-text {
  display: block;
  white-space: pre-wrap;
  word-break: break-word;
}
.shot-stage .who-text {
  display: block;
  color: var(--bone);
  font: 500 13px/1.5 var(--font-cn);
  word-break: break-word;
}
.shot-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 22px;
  padding: 13px ${PAD_X}px 16px;
  border-top: 1px solid var(--hair);
  color: var(--bone-dim);
  font: 400 12px/1.4 var(--font-mono);
}
.shot-foot-l,
.shot-foot-r {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.shot-foot-brand {
  color: var(--bone);
  font: 600 12px/1 var(--font-disp);
  letter-spacing: .1em;
}
.shot-foot-sep {
  color: var(--bone-ghost);
}
.shot-foot-r {
  text-align: right;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}`;
}

function readVal(el) {
  if (!el) return '';
  return ('value' in el ? el.value : el.textContent || '').trim();
}

function extractMeta(root, opts) {
  const isSetForm = root.matches('#sheet[data-set]');
  const isSetItem = root.classList.contains('set-one');
  const branchClass = [...root.classList].find((c) => c.startsWith('b-')) || '';

  let title = '';
  let setTitle = '';
  let author = '';
  let season = '';

  if (isSetForm) {
    title = readVal(root.querySelector('.set-body input[data-key="配装名"]'));
    setTitle = readVal(root.querySelector('#set-head input[data-key="合集名"]'));
    author = readVal(root.querySelector('#set-head input[data-key="推荐人"]')).split('|')[0].trim();
    season = readVal(root.querySelector('#set-head .season'));
  } else if (isSetItem) {
    title = readVal(root.querySelector('.one-head h2'));
    setTitle = readVal(document.querySelector('.build-head h1'));
    author = readVal(document.querySelector('.build-head .who .nm'));
    season = readVal(document.querySelector('.build-head .season'));
  } else if (opts.preview) {
    title = readVal(root.querySelector('input[data-key="配装名"]'));
    author = readVal(root.querySelector('input[data-key="推荐人"]'));
    season = readVal(root.querySelector('.season'));
  } else {
    title = readVal(root.querySelector('.build-head h1'));
    author = readVal(root.querySelector('.build-head .who .nm'));
    season = readVal(root.querySelector('.season'));
  }

  let right = '';
  if (opts.preview) {
    const parts = [];
    if (setTitle) parts.push(setTitle);
    if (author && isSetForm) parts.push('推荐者 ' + author);
    parts.push(opts.review ? '待审预览' : '配装工具预览');
    right = parts.join(' · ');
  } else {
    const rawUrl = (root.dataset && root.dataset.url)
      || (document.querySelector('main') && document.querySelector('main').dataset.url)
      || location.pathname;
    const path = rawUrl.replace(/\/index\.html$/, '');
    const sitePath = path.includes('/builds/')
      ? 'starside.work' + path + (isSetItem && root.id ? '#' + root.id : '')
      : 'starside.work';
    const parts = [];
    if (isSetItem && setTitle) parts.push(setTitle);
    if (isSetItem && author) parts.push('推荐者 ' + author);
    parts.push(sitePath);
    right = parts.join(' · ');
  }

  return { title, setTitle, author, season, branchClass, right };
}

function hasNotesIn(root, preview) {
  const scope = root.matches('#sheet[data-set]')
    ? root.querySelector('.set-body') || root
    : root;
  const nodes = scope.querySelectorAll('.verdict, [id$="sec-5"]');
  for (const el of nodes) {
    if (el.hidden) continue;
    if (preview) {
      const f = el.querySelector('input, textarea');
      if (f && (f.value || '').trim()) return true;
    } else if ((el.textContent || '').trim()) {
      return true;
    }
  }
  return false;
}

function buildFooter(meta) {
  const foot = document.createElement('footer');
  foot.className = 'shot-foot';

  const left = document.createElement('div');
  left.className = 'shot-foot-l';
  const mark = document.createElement('span');
  mark.className = 'mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
  const brand = document.createElement('span');
  brand.className = 'shot-foot-brand';
  brand.textContent = 'STARSIDE';
  left.append(mark, brand);
  if (meta.season) {
    const sep = document.createElement('span');
    sep.className = 'shot-foot-sep';
    sep.textContent = '·';
    const s = document.createElement('span');
    s.textContent = meta.season;
    left.append(sep, s);
  }

  const right = document.createElement('div');
  right.className = 'shot-foot-r';
  right.textContent = meta.right;

  foot.append(left, right);
  return foot;
}

function buildFrame(clone, meta) {
  const frame = document.createElement('div');
  frame.className = 'shot-frame';

  const accent = document.createElement('div');
  accent.className = 'shot-accent';

  const stage = document.createElement('div');
  stage.className = 'shot-stage';
  stage.appendChild(clone);

  frame.append(accent, stage, buildFooter(meta));
  return frame;
}

function syncOffscreenTextareas(scope) {
  scope.querySelectorAll('textarea').forEach((ta) => {
    ta.style.overflow = 'hidden';
    ta.style.resize = 'none';
    ta.style.height = 'auto';
    let h = ta.scrollHeight;
    const box = ta.closest('.ink-box');
    const ink = box && box.querySelector('.ink');
    if (ink) {
      const cs = getComputedStyle(ta);
      ink.style.paddingLeft = cs.paddingLeft;
      ink.style.paddingRight = cs.paddingRight;
      ink.style.paddingTop = cs.paddingTop;
      ink.style.paddingBottom = cs.paddingBottom;
      h = Math.max(h, ink.scrollHeight);
    }
    if (h) ta.style.height = (h + 2) + 'px';
  });
}

export async function shot(root, opts = {}) {
  if (!root) throw new Error('没找到要截的那一块');

  const meta = extractMeta(root, opts);
  const hasNotes = hasNotesIn(root, !!opts.preview);
  const clone = root.cloneNode(true);

  /* 输入框的值是 DOM 属性而非文本，须在删除任何节点前按原序号搬进克隆体。 */
  const typed = root.querySelectorAll('input, textarea');
  const blank = clone.querySelectorAll('input, textarea');
  for (let i = 0; i < typed.length; i++) {
    if (blank[i].tagName === 'TEXTAREA') {
      blank[i].textContent = typed[i].value;
    } else {
      blank[i].setAttribute('value', typed[i].value);
    }
  }

  if (clone.matches('#sheet[data-set]')) {
    const body = clone.querySelector('.set-body');
    clone.removeAttribute('data-set');
    if (body) {
      clone.replaceChildren(...body.childNodes);
    }
  }

  if (opts.preview) {
    clone.classList.add('preview');
    clone.querySelectorAll('.ink-box > .ink').forEach((el) => {
      el.style.paddingLeft = '0px';
    });
    clone.querySelectorAll('.desc, [id$="sec-5"], #sec-0, .verdict').forEach((el) => {
      const f = el.querySelector('input, textarea');
      if (f && !(f.getAttribute('value') || f.textContent || '').trim()) el.remove();
    });
    if (window.starsideForm && typeof window.starsideForm.syncPreview === 'function') {
      window.starsideForm.syncPreview(clone);
    }
    clone.querySelectorAll('input, textarea').forEach((el) => {
      el.removeAttribute('placeholder');
    });
    clone.querySelectorAll('.desc').forEach((desc) => {
      const inp = desc.querySelector('input');
      if (!inp) return;
      const ink = desc.querySelector('.ink-box > .ink');
      const span = document.createElement('span');
      span.className = 'shot-desc-text';
      if (ink) span.innerHTML = ink.innerHTML;
      else span.textContent = inp.getAttribute('value') || '';
      (desc.querySelector('.ink-box') || inp).replaceWith(span);
    });
    clone.querySelectorAll('input.who-in').forEach((inp) => {
      const raw = (inp.getAttribute('value') || '').trim();
      const name = raw.split('|')[0].trim();
      const span = document.createElement('span');
      span.className = 'who-text';
      span.textContent = name || raw;
      inp.replaceWith(span);
    });
  }

  if (opts.compact) {
    clone.querySelectorAll('.verdict, [id$="sec-5"]').forEach((el) => el.remove());
  }

  clone
    .querySelectorAll('.head-acts, .src-tools, .to-wpn, .picker, .dpanel, .shot-tip, dialog, [hidden]')
    .forEach((el) => el.remove());

  /* 将 <use href="#glN"> 展开为独立图形，避免截单套 .set-one 时丢掉 <main> 顶部的 sprite。 */
  clone.querySelectorAll('svg > use').forEach((use) => {
    const ref = use.getAttribute('href') || '';
    const sym = ref.startsWith('#') && document.getElementById(ref.slice(1));
    if (!sym) throw new Error('图标 ' + ref + ' 在页面上找不到对应的 symbol');
    use.parentNode.setAttribute('viewBox', sym.getAttribute('viewBox'));
    use.replaceWith(...[...sym.childNodes].map((n) => n.cloneNode(true)));
  });

  clone.querySelectorAll('*').forEach((el) => {
    el.style.contentVisibility = 'visible';
  });
  clone.style.contentVisibility = 'visible';

  const width = CANVAS_WIDTH;
  const imgs = [...clone.querySelectorAll('img')];
  const [css, uris] = await Promise.all([
    inlineCss(),
    Promise.all(imgs.map((im) => dataUri(im.src))),
    document.fonts.ready,
  ]);

  for (let i = 0; i < imgs.length; i++) {
    imgs[i].setAttribute('src', uris[i]);
    imgs[i].removeAttribute('loading');
    imgs[i].removeAttribute('fetchpriority');
  }

  const host = document.createElement('div');
  host.className = 'shot-root' + (meta.branchClass ? ' ' + meta.branchClass : '');
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + width + 'px;';
  const style = document.createElement('style');
  style.textContent = rootCss(width);
  const frame = buildFrame(clone, meta);
  host.append(style, frame);
  document.body.appendChild(host);

  let height;
  try {
    syncOffscreenTextareas(frame);
    height = Math.ceil(host.getBoundingClientRect().height);
    if (!height) throw new Error('量出来高度是 0');

    const holder = document.createElement('div');
    holder.className = host.className;
    holder.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    holder.style.cssText = 'width:' + width + 'px;';
    const sheet = document.createElement('style');
    sheet.textContent = css + '\n' + rootCss(width);
    holder.append(sheet, frame.cloneNode(true));

    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '">' +
      '<foreignObject x="0" y="0" width="' +
      width +
      '" height="' +
      height +
      '">' +
      new XMLSerializer().serializeToString(holder) +
      '</foreignObject></svg>';

    const bitmap = await new Promise((ok, bad) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = () => bad(new Error('SVG 渲染失败，可能存在未内联资源或非法标记'));
      im.src = 'data:image/svg+xml;base64,' + base64(new TextEncoder().encode(svg).buffer);
    });

    const canvas = document.createElement('canvas');
    canvas.width = width * SCALE;
    canvas.height = height * SCALE;
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#0b0d14';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0);

    const blob = await canvasToBlob(canvas, 'image/png');
    return {
      blob,
      width: width * SCALE,
      height: height * SCALE,
      title: meta.title || meta.setTitle || 'starside-build',
      accentClass: meta.branchClass || '',
      hasNotes,
      compact: !!opts.compact,
      controlsVisible: { compact: !!hasNotes },
    };
  } finally {
    host.remove();
  }
}

function openBuildStudio({ initialResult, compact, hasToggle, hiddenToggle, render }) {
  return openStudio({
    title: '配装导出图',
    controls: hasToggle
      ? [
          {
            id: 'compact',
            type: 'toggle',
            label: '仅配置',
            activeLabel: '显示注解',
            default: !!compact,
            hidden: !!hiddenToggle,
          },
        ]
      : [],
    filename: (o, res) => 'starside-' + ((res && res.title) || 'build') + (o && o.compact ? '-仅配置' : ''),
    initialResult,
    render,
  });
}

export function openShot(root, opts = {}) {
  const baseOpts = Object.assign({}, opts);
  return openBuildStudio({
    compact: baseOpts.compact,
    hasToggle: true,
    hiddenToggle: true,
    render: (o) => shot(root, Object.assign({}, baseOpts, { compact: !!(o && o.compact) })),
  });
}

export function show(res, opts = {}) {
  const rerender =
    typeof opts === 'object' && opts && typeof opts.rerender === 'function' ? opts.rerender : null;
  return openBuildStudio({
    initialResult: res,
    compact: res && res.compact,
    hasToggle: !!(res && res.hasNotes && rerender),
    render: rerender ? (o) => rerender(!!(o && o.compact)) : undefined,
  });
}
