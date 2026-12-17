const STYLE_ID = 'ss-img-studio-style';

function injectCss() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = `
.ss-studio {
  width: min(94vw, 1180px);
  max-height: 92vh;
  margin: auto;
  padding: 0;
  color: var(--bone, #ebe7dc);
  background: var(--ink, #0b0d14);
  border: 1px solid var(--hair-lit, #3c4457);
  border-radius: var(--r-lg, 8px);
  box-shadow: 0 28px 72px rgba(0, 0, 0, .78);
  overflow: hidden;
}
.ss-studio[open] { display: flex; flex-direction: column; }
.ss-studio:focus, .ss-studio:focus-visible { outline: none; }
.ss-studio::backdrop { background: rgba(5, 7, 12, .82); backdrop-filter: blur(4px); }
.ss-studio-bar {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 10px 14px;
  background: var(--surf-1, #0f131d);
  border-bottom: 1px solid var(--hair, #2a3040);
}
.ss-studio-head { display: flex; align-items: baseline; gap: 10px; min-width: 0; margin-right: auto; }
.ss-studio-title { font: 600 13px/1.3 var(--font-cn, "PingFang SC", sans-serif); color: var(--bone, #ebe7dc); white-space: nowrap; }
.ss-studio-meta {
  font: 400 12px/1.4 var(--font-mono, ui-monospace, "SF Mono", Menlo, sans-serif);
  color: var(--bone-dim, #9ea6b5);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ss-studio-meta.is-warn { color: var(--c-solar, #ffb35c); }
.ss-studio-ctrls, .ss-studio-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ss-studio-ctrls:empty { display: none; }
.ss-studio-sep { width: 1px; height: 16px; background: var(--hair, #2a3040); }
.ss-studio-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 280px;
  padding: 16px;
  overflow: auto;
  display: flex;
  align-items: safe center;
  justify-content: safe center;
  background-color: var(--ink, #0b0d14);
  background-image: radial-gradient(rgba(255, 255, 255, .055) 1px, transparent 1px);
  background-size: 16px 16px;
}
.ss-studio-stage.is-actual { align-items: flex-start; }
.ss-studio-stage img {
  display: block;
  border-radius: var(--r-md, 6px);
  border: 1px solid var(--hair, #2a3040);
  box-shadow: 0 12px 36px rgba(0, 0, 0, .52);
  transition: opacity .15s ease;
}
.ss-studio-stage.is-fit img { max-width: 100%; max-height: calc(92vh - 96px); object-fit: contain; cursor: zoom-in; }
.ss-studio-stage.is-actual img { max-width: none; max-height: none; cursor: grab; }
.ss-studio-stage.is-panning img { cursor: grabbing; user-select: none; }
.ss-studio-stage.is-busy img { opacity: .42; }
.ss-studio-stage img[hidden], .ss-studio-overlay[hidden] { display: none; }
.ss-studio-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  pointer-events: none;
}
.ss-studio-overlay.is-interactive { pointer-events: auto; }
.ss-studio-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-radius: var(--r-md, 6px);
  border: 1px solid var(--hair-lit, #3c4457);
  background: rgba(15, 19, 29, .92);
  color: var(--bone, #ebe7dc);
  font: 500 12px/1.4 var(--font-cn, "PingFang SC", sans-serif);
  box-shadow: 0 8px 24px rgba(0, 0, 0, .5);
}
.ss-studio-spin {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 2px solid var(--hair-lit, #3c4457);
  border-top-color: var(--accent, var(--bone, #ebe7dc));
  animation: ss-studio-rot .75s linear infinite;
}
@keyframes ss-studio-rot { to { transform: rotate(360deg); } }
.ss-studio-err {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  max-width: 440px;
  padding: 18px 22px;
  border-radius: var(--r-md, 6px);
  border: 1px solid var(--hair-lit, #3c4457);
  background: var(--surf-1, #0f131d);
  text-align: center;
}
.ss-studio-err-msg { margin: 0; color: var(--bone-dim, #9ea6b5); font: 400 13px/1.6 var(--font-cn, "PingFang SC", sans-serif); word-break: break-word; }
@media (prefers-reduced-motion: reduce) {
  .ss-studio-spin { animation: none; }
  .ss-studio-stage img { transition: none; }
}`;
  document.head.appendChild(s);
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('画布导出图片失败'))),
      type,
      quality
    );
  });
}

const dataUriCache = new Map();
const stylesheetCache = new Map();

export function toBase64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const STEP = 0x8000;
  let s = '';
  for (let i = 0; i < bytes.length; i += STEP) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
  }
  return btoa(s);
}

export function fetchDataUri(url) {
  let pending = dataUriCache.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(url + ' → HTTP ' + res.status);
        const type = res.headers.get('content-type') || 'application/octet-stream';
        return res.arrayBuffer().then((buf) => 'data:' + type + ';base64,' + toBase64(buf));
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
  const uris = await Promise.all(entries.map(([, abs]) => fetchDataUri(abs)));
  let out = css;
  for (let i = 0; i < entries.length; i++) {
    out = out.split(entries[i][0]).join('url("' + uris[i] + '")');
  }
  return out;
}

export function inlineStylesheets(rootSelector) {
  const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
  if (!links.length) throw new Error('这一页一份样式表都没引，出图必然是白的');
  const key = links.map((l) => l.href).join('\n') + '\0' + (rootSelector || '');
  let pending = stylesheetCache.get(key);
  if (!pending) {
    pending = Promise.all(
      links.map(async (link) => {
        const res = await fetch(link.href);
        if (!res.ok) throw new Error(link.href + ' → HTTP ' + res.status);
        return inlineFontsInCss(await res.text(), link.href);
      })
    )
      .then((parts) => {
        const merged = parts.join('\n');
        return rootSelector
          ? merged.replace(/(^|[}\s,])(:root)(?=[\s,{:.#[])/g, '$1$2, ' + rootSelector)
          : merged;
      })
      .catch((err) => {
        stylesheetCache.delete(key);
        throw err;
      });
    stylesheetCache.set(key, pending);
  }
  return pending;
}

export async function rasterizeForeignObject({
  width,
  height,
  scale = 2,
  css = '',
  contentNode,
  bg,
  errorMessage,
}) {
  const holder = document.createElement('div');
  holder.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  if (css) {
    const style = document.createElement('style');
    style.textContent = css;
    holder.appendChild(style);
  }
  if (contentNode) holder.appendChild(contentNode);

  const xhtml = new XMLSerializer().serializeToString(holder);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '"><foreignObject x="0" y="0" width="100%" height="100%">' +
    xhtml +
    '</foreignObject></svg>';

  const bitmap = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(errorMessage || '图片渲染失败'));
    im.src = 'data:image/svg+xml;base64,' + toBase64(new TextEncoder().encode(svg).buffer);
  });

  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布上下文');
  ctx.scale(scale, scale);
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0);

  const blob = await canvasToBlob(canvas, 'image/png');
  return { blob, width: outW, height: outH };
}

export function truncText(ctx, text, maxW) {
  let s = String(text || '');
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

function isBlob(x) {
  return (
    x instanceof Blob ||
    (Boolean(x) && Object.prototype.toString.call(x) === '[object Blob]' && typeof x.size === 'number')
  );
}

function errMsg(err) {
  return err instanceof Error ? err.message : typeof err === 'string' ? err : '未知错误';
}

function sanitizeFilename(raw) {
  const base = String(raw || '')
    .replace(/\.png$/i, '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return (base || 'starside-export') + '.png';
}

function metaLine(res) {
  const parts = [];
  if (res.width && res.height) parts.push(res.width + ' × ' + res.height);
  if (res.blob && res.blob.size) {
    const b = res.blob.size;
    parts.push(b >= 1048576 ? (b / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  }
  return parts.join(' · ') || '右键图片可复制或保存';
}

let dlg = null;
let titleEl = null;
let metaEl = null;
let ctrlsEl = null;
let btnZoom = null;
let btnCopy = null;
let btnSave = null;
let stageEl = null;
let imgEl = null;
let overlayEl = null;

let curSpec = null;
let curOpts = Object.create(null);
let curRes = null;
let curBlob = null;
let curUrl = '';
let curZoom = 'fit';
let curSeq = 0;
let copyTimer = 0;
let saveTimer = 0;
let busy = false;
let ctrlEntries = new Map();
let pan = null;
let suppressImgClick = false;

function cancelPan() {
  pan = null;
  suppressImgClick = false;
  if (stageEl) stageEl.classList.remove('is-panning');
}

function setMeta(text, warn = false) {
  metaEl.textContent = text;
  metaEl.classList.toggle('is-warn', !!warn);
}

function clearTimers() {
  clearTimeout(copyTimer);
  clearTimeout(saveTimer);
  copyTimer = 0;
  saveTimer = 0;
}

function resetState() {
  curSeq += 1;
  busy = false;
  cancelPan();
  clearTimers();
  if (curUrl) {
    URL.revokeObjectURL(curUrl);
    curUrl = '';
  }
  curBlob = null;
  curRes = null;
  imgEl.removeAttribute('src');
  imgEl.hidden = true;
  stageEl.classList.remove('is-busy');
  overlayEl.hidden = true;
  overlayEl.textContent = '';
}

function setZoom(mode) {
  cancelPan();
  curZoom = mode === 'actual' ? 'actual' : 'fit';
  stageEl.classList.toggle('is-fit', curZoom === 'fit');
  stageEl.classList.toggle('is-actual', curZoom === 'actual');
  btnZoom.setAttribute('aria-pressed', curZoom === 'actual' ? 'true' : 'false');
  btnZoom.textContent = curZoom === 'actual' ? '1:1' : '适应';
  btnZoom.title = curZoom === 'actual' ? '当前 1:1 原始像素，点击切换为适应窗口' : '当前适应窗口，点击切换为 1:1 原始像素';
}

function syncControlsFrom(opts) {
  for (const [id, entry] of ctrlEntries.entries()) {
    const on = !!opts[id];
    entry.btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    entry.btn.textContent = on && entry.ctrl.activeLabel ? entry.ctrl.activeLabel : entry.ctrl.label;
  }
}

function syncActionButtons() {
  const ready = !!curBlob && !busy;
  btnZoom.disabled = !ready;
  btnCopy.disabled = !ready;
  btnSave.disabled = !ready;
  for (const entry of ctrlEntries.values()) entry.btn.disabled = busy;
}

function showLoadingOverlay(text) {
  overlayEl.className = 'ss-studio-overlay';
  overlayEl.hidden = false;
  overlayEl.innerHTML = '<div class="ss-studio-pill"><span class="ss-studio-spin" aria-hidden="true"></span><span></span></div>';
  overlayEl.querySelector('.ss-studio-pill span:last-child').textContent = text;
}

function showErrorOverlay(message) {
  overlayEl.className = 'ss-studio-overlay is-interactive';
  overlayEl.hidden = false;
  const canRetry = !!(curSpec && typeof curSpec.render === 'function');
  overlayEl.innerHTML =
    '<div class="ss-studio-err"><p class="ss-studio-err-msg"></p>' +
    (canRetry ? '<button type="button" class="op is-primary">重试</button>' : '') +
    '</div>';
  overlayEl.querySelector('.ss-studio-err-msg').textContent = '图片生成失败：' + message;
  if (canRetry) {
    overlayEl.querySelector('button').addEventListener('click', () => {
      void runRender(Object.assign({}, curOpts));
    });
  }
}

function applyResult(res) {
  if (!res || !isBlob(res.blob)) throw new Error('渲染函数未返回有效图片数据');
  if (curUrl) URL.revokeObjectURL(curUrl);
  const title = (curSpec && curSpec.title) || '导出图片';
  curRes = res;
  curBlob = res.blob;
  curUrl = URL.createObjectURL(res.blob);
  imgEl.src = curUrl;
  imgEl.alt = title;
  imgEl.hidden = false;
  const cls = res.accentClass || (curSpec && curSpec.accentClass) || '';
  dlg.className = 'ss-studio' + (cls ? ' ' + cls : '');
  titleEl.textContent = title;
  setMeta(metaLine(res));
  if (res.controlsVisible) {
    for (const [id, entry] of ctrlEntries.entries()) {
      if (Object.prototype.hasOwnProperty.call(res.controlsVisible, id)) {
        entry.btn.hidden = !res.controlsVisible[id];
      }
    }
  }
  overlayEl.hidden = true;
  overlayEl.textContent = '';
  stageEl.classList.remove('is-busy');
}

function buildControls(controls) {
  ctrlsEl.textContent = '';
  ctrlEntries = new Map();
  if (!Array.isArray(controls)) return;
  for (const ctrl of controls) {
    if (ctrl.type !== 'toggle') continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toggle';
    if (ctrl.hidden) btn.hidden = true;
    btn.addEventListener('click', () => {
      if (busy) return;
      const nextOpts = Object.assign({}, curOpts, { [ctrl.id]: !curOpts[ctrl.id] });
      syncControlsFrom(nextOpts);
      void runRender(nextOpts);
    });
    ctrlsEl.appendChild(btn);
    ctrlEntries.set(ctrl.id, { btn, ctrl });
  }
  syncControlsFrom(curOpts);
}

function doCopy() {
  if (!curBlob || busy) return;
  const seq = curSeq;
  clearTimeout(copyTimer);
  if (!navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof ClipboardItem === 'undefined') {
    setMeta('当前环境不支持一键复制，可右键图片「复制图像」或按 Ctrl+S 保存', true);
    return;
  }
  btnCopy.disabled = true;
  let writePromise;
  try {
    writePromise = navigator.clipboard.write([new ClipboardItem({ [curBlob.type || 'image/png']: curBlob })]);
  } catch (err) {
    btnCopy.disabled = false;
    setMeta('剪贴板写入失败，可右键图片「复制图像」或点「保存 PNG」', true);
    console.error(err);
    return;
  }
  writePromise
    .then(() => {
      if (seq !== curSeq) return;
      btnCopy.textContent = '已复制';
      if (curRes) setMeta(metaLine(curRes));
      copyTimer = setTimeout(() => {
        if (seq === curSeq) btnCopy.textContent = '复制图片';
      }, 1800);
    })
    .catch((err) => {
      if (seq !== curSeq) return;
      setMeta('剪贴板写入被拒绝，可右键图片「复制图像」或点「保存 PNG」', true);
      console.error(err);
    })
    .finally(() => {
      if (seq === curSeq) syncActionButtons();
    });
}

function doSave() {
  if (!curUrl || busy) return;
  const seq = curSeq;
  clearTimeout(saveTimer);
  const raw =
    typeof curSpec.filename === 'function'
      ? curSpec.filename(Object.assign({}, curOpts), curRes)
      : curSpec.filename || (curRes && curRes.title) || curSpec.title;
  const a = document.createElement('a');
  a.href = curUrl;
  a.download = sanitizeFilename(raw);
  document.body.appendChild(a);
  a.click();
  a.remove();
  btnSave.textContent = '已保存';
  saveTimer = setTimeout(() => {
    if (seq === curSeq) btnSave.textContent = '保存 PNG';
  }, 1600);
}

async function runRender(nextOpts) {
  if (!curSpec || typeof curSpec.render !== 'function') return;
  const seq = ++curSeq;
  busy = true;
  clearTimers();
  btnCopy.textContent = '复制图片';
  btnSave.textContent = '保存 PNG';
  syncActionButtons();

  const hasPrev = !!curBlob;
  if (hasPrev) {
    stageEl.classList.add('is-busy');
    setMeta('重绘中…');
    showLoadingOverlay('重绘中…');
  } else {
    imgEl.hidden = true;
    setMeta('生成中…');
    showLoadingOverlay('生成中…');
  }

  try {
    const res = await curSpec.render(Object.assign({}, nextOpts));
    if (seq !== curSeq) return;
    busy = false;
    curOpts = Object.assign({}, nextOpts);
    applyResult(res);
    syncControlsFrom(curOpts);
    syncActionButtons();
    if (!hasPrev) btnCopy.focus({ preventScroll: true });
  } catch (err) {
    if (seq !== curSeq) return;
    busy = false;
    stageEl.classList.remove('is-busy');
    syncControlsFrom(curOpts);
    const msg = errMsg(err);
    setMeta('生成失败：' + msg, true);
    if (!hasPrev) {
      imgEl.hidden = true;
      showErrorOverlay(msg);
    } else {
      overlayEl.hidden = true;
      overlayEl.textContent = '';
    }
    syncActionButtons();
    console.error(err);
  }
}

function ensureDialog() {
  if (dlg) return;
  injectCss();
  dlg = document.createElement('dialog');
  dlg.className = 'ss-studio';
  dlg.setAttribute('aria-label', '图片导出预览');
  dlg.innerHTML =
    '<div class="ss-studio-bar">' +
    '<div class="ss-studio-head"><span class="ss-studio-title"></span><span class="ss-studio-meta" role="status"></span></div>' +
    '<div class="ss-studio-ctrls"></div>' +
    '<div class="ss-studio-acts">' +
    '<button type="button" class="toggle" data-act="zoom"></button>' +
    '<span class="ss-studio-sep" aria-hidden="true"></span>' +
    '<button type="button" class="op is-primary" data-act="copy">复制图片</button>' +
    '<button type="button" class="op" data-act="save">保存 PNG</button>' +
    '<button type="button" class="op is-quiet" data-act="close">关闭</button>' +
    '</div></div>' +
    '<div class="ss-studio-stage is-fit"><img hidden><div class="ss-studio-overlay" hidden></div></div>';

  titleEl = dlg.querySelector('.ss-studio-title');
  metaEl = dlg.querySelector('.ss-studio-meta');
  ctrlsEl = dlg.querySelector('.ss-studio-ctrls');
  btnZoom = dlg.querySelector('[data-act="zoom"]');
  btnCopy = dlg.querySelector('[data-act="copy"]');
  btnSave = dlg.querySelector('[data-act="save"]');
  stageEl = dlg.querySelector('.ss-studio-stage');
  imgEl = stageEl.querySelector('img');
  overlayEl = stageEl.querySelector('.ss-studio-overlay');

  btnZoom.addEventListener('click', () => setZoom(curZoom === 'fit' ? 'actual' : 'fit'));
  btnCopy.addEventListener('click', doCopy);
  btnSave.addEventListener('click', doSave);
  dlg.querySelector('[data-act="close"]').addEventListener('click', () => dlg.close());
  imgEl.draggable = false;
  imgEl.addEventListener('pointerdown', (e) => {
    if (curZoom !== 'actual' || busy || !curBlob || (e.button && e.button !== 0)) return;
    pan = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      sl: stageEl.scrollLeft,
      st: stageEl.scrollTop,
      moved: false,
    };
    e.preventDefault();
  });
  window.addEventListener('pointermove', (e) => {
    if (!pan || e.pointerId !== pan.id) return;
    const dx = e.clientX - pan.x;
    const dy = e.clientY - pan.y;
    if (!pan.moved && Math.hypot(dx, dy) > 4) {
      pan.moved = true;
      stageEl.classList.add('is-panning');
      if (imgEl.setPointerCapture) {
        try { imgEl.setPointerCapture(pan.id); } catch {}
      }
    }
    if (!pan.moved) return;
    stageEl.scrollLeft = pan.sl - dx;
    stageEl.scrollTop = pan.st - dy;
  });
  const endPan = (e) => {
    if (!pan || e.pointerId !== pan.id) return;
    const moved = pan.moved;
    pan = null;
    stageEl.classList.remove('is-panning');
    if (moved) {
      suppressImgClick = true;
      setTimeout(() => { suppressImgClick = false; }, 0);
    }
  };
  window.addEventListener('pointerup', endPan);
  window.addEventListener('pointercancel', endPan);
  imgEl.addEventListener('lostpointercapture', endPan);
  imgEl.addEventListener('click', () => {
    if (suppressImgClick) {
      suppressImgClick = false;
      return;
    }
    if (!busy && curBlob) setZoom(curZoom === 'fit' ? 'actual' : 'fit');
  });
  const outside = (e) => {
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let downOnBackdrop = false;
  dlg.addEventListener('pointerdown', (e) => {
    downOnBackdrop = e.target === dlg && outside(e);
  });
  dlg.addEventListener('pointercancel', () => {
    downOnBackdrop = false;
  });
  dlg.addEventListener('click', (e) => {
    if (downOnBackdrop && e.target === dlg && outside(e)) dlg.close();
    downOnBackdrop = false;
  });
  dlg.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const k = e.key.toLowerCase();
    if (k === 'c') {
      const sel = window.getSelection ? window.getSelection().toString() : '';
      if (!sel && curBlob && !busy) {
        e.preventDefault();
        doCopy();
      }
    } else if (k === 's' && curUrl && !busy) {
      e.preventDefault();
      doSave();
    }
  });
  dlg.addEventListener('close', resetState);
  document.body.appendChild(dlg);
}

export function open(spec) {
  ensureDialog();
  resetState();
  curSpec = spec || {};
  curOpts = Object.create(null);
  if (Array.isArray(curSpec.controls)) {
    for (const ctrl of curSpec.controls) {
      if (ctrl.type === 'toggle') curOpts[ctrl.id] = !!ctrl.default;
    }
  }

  buildControls(curSpec.controls);
  setZoom('fit');
  const cls = (curSpec.initialResult && curSpec.initialResult.accentClass) || curSpec.accentClass || '';
  dlg.className = 'ss-studio' + (cls ? ' ' + cls : '');
  titleEl.textContent = curSpec.title || '导出图片';
  btnCopy.textContent = '复制图片';
  btnSave.textContent = '保存 PNG';

  if (!dlg.open) dlg.showModal();
  stageEl.scrollTop = 0;
  stageEl.scrollLeft = 0;

  if (curSpec.initialResult) {
    try {
      applyResult(curSpec.initialResult);
      syncActionButtons();
      btnCopy.focus({ preventScroll: true });
    } catch (err) {
      const msg = errMsg(err);
      setMeta('生成失败：' + msg, true);
      showErrorOverlay(msg);
      syncActionButtons();
    }
    return dlg;
  }

  void runRender(Object.assign({}, curOpts));
  return dlg;
}
