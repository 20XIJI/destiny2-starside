var queue = Promise.resolve();

function injectStyle() {
  if (document.getElementById('ss-dlg-css')) return;
  var s = document.createElement('style');
  s.id = 'ss-dlg-css';
  s.textContent =
    'dialog.ss-dlg{box-sizing:border-box;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 48px);' +
    'margin:auto;padding:0;overflow:hidden;border:1px solid var(--hair-lit);border-radius:var(--r-lg);' +
    'background-color:var(--surf-1);color:var(--bone);' +
    'box-shadow:0 24px 64px rgba(0,0,0,.74),inset 0 1px 0 color-mix(in srgb,var(--accent) 32%,rgba(255,255,255,.06));' +
    'font-family:var(--font-body)}' +
    'dialog.ss-dlg[open]{display:flex;flex-direction:column;animation:ss-dlg-in .18s cubic-bezier(.22,.68,.3,1) both}' +
    'dialog.ss-dlg:modal{overscroll-behavior:contain}' +
    'dialog.ss-dlg:focus,dialog.ss-dlg:focus-visible{outline:none}' +
    '@keyframes ss-dlg-in{from{opacity:0;transform:translateY(6px) scale(.99)}}' +
    '@media(prefers-reduced-motion:reduce){dialog.ss-dlg[open]{animation:none}}' +
    'dialog.ss-dlg::backdrop{background:rgba(7,9,15,.76);backdrop-filter:blur(8px);overflow:hidden;overscroll-behavior:contain}' +
    '.ss-dlg-hd{display:flex;align-items:center;gap:10px;padding:11px 18px;' +
    'background-color:var(--surf-2);border-bottom:1px solid var(--bd-in)}' +
    '.ss-dlg-mark{display:flex;flex:none;gap:3px;color:var(--accent)}' +
    '.ss-dlg-mark i{width:5px;height:5px;background:currentcolor;border:1px solid currentcolor;transform:rotate(45deg)}' +
    '.ss-dlg-mark i:last-child{background:transparent}' +
    '.ss-dlg-title{margin:0;flex:none;color:var(--bone);font-family:var(--font-cn);' +
    'font-size:13px;font-weight:600;letter-spacing:.06em;line-height:1.3}' +
    '.ss-dlg-rule{flex:1;height:5px;opacity:.85;' +
    'background-image:linear-gradient(90deg,var(--hair-lit) 1px,transparent 1px),linear-gradient(var(--hair),var(--hair));' +
    'background-size:16px 5px,100% 1px;background-position:0 0,0 50%;background-repeat:no-repeat}' +
    '.ss-dlg-x{display:grid;place-items:center;flex:none;width:26px;height:26px;padding:0;' +
    'border:1px solid transparent;border-radius:var(--r-sm);background:transparent;color:var(--bone-dim);' +
    'cursor:pointer;transition:color .14s ease,background-color .14s ease,border-color .14s ease}' +
    '.ss-dlg-x svg{width:13px;height:13px;fill:none;stroke:currentcolor;stroke-width:1.6;stroke-linecap:round}' +
    '.ss-dlg-x:hover{background-color:var(--tint);border-color:var(--hair-lit);color:var(--bone)}' +
    '.ss-dlg-body{padding:18px 18px 16px;overflow-y:auto;display:flex;flex-direction:column;gap:10px}' +
    '.ss-dlg-msg{margin:0;color:var(--bone);font-size:13px;line-height:1.65;word-break:break-word}' +
    '.ss-dlg-input{box-sizing:border-box;width:100%;height:32px;padding:0 10px;color:var(--bone);' +
    'font-family:var(--font-mono);font-size:12px;background:var(--ink);' +
    'border:1px solid var(--hair-lit);border-radius:var(--r-sm);outline:none;' +
    'transition:border-color .14s ease,box-shadow .14s ease}' +
    '.ss-dlg-input:focus{border-color:var(--accent);box-shadow:0 0 0 2px color-mix(in oklab,var(--accent) 22%,transparent)}' +
    '.ss-dlg-err{min-height:16px;margin:-4px 0 0;color:var(--c-note);font-size:12px;line-height:1.4}' +
    '.ss-dlg-err:empty{display:none}' +
    '.ss-dlg-ft{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:11px 18px;' +
    'background-color:var(--surf-2);border-top:1px solid var(--bd-in)}' +
    '.ss-dlg-hint{margin-right:auto;color:var(--bone-dim);opacity:.75;font-size:12px;letter-spacing:.02em}' +
    '.ss-dlg-sep{width:1px;height:16px;margin:0 2px;background:var(--hair-lit)}';
  document.head.appendChild(s);
}

function attachBackdropFallback(dlg) {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  var downOut = false;
  var outside = function (e) {
    var r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dlg.addEventListener('pointerdown', function (e) { downOut = outside(e); });
  dlg.addEventListener('pointerup', function (e) {
    if (downOut && outside(e) && dlg.open) dlg.close();
  });
}

function openDialog(opts) {
  var run = function () {
    return new Promise(function (resolve) {
      injectStyle();

      var dlg = document.createElement('dialog');
      dlg.className = 'ss-dlg';
      dlg.tabIndex = -1;
      dlg.setAttribute('closedby', 'any');
      var titleId = 'ss-dlg-t-' + Math.random().toString(36).slice(2, 8);
      dlg.setAttribute('aria-labelledby', titleId);

      var hd = document.createElement('div');
      hd.className = 'ss-dlg-hd';
      var mark = document.createElement('span');
      mark.className = 'ss-dlg-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
      var h = document.createElement('h2');
      h.id = titleId;
      h.className = 'ss-dlg-title';
      h.textContent = opts.title || '提示';
      var rule = document.createElement('span');
      rule.className = 'ss-dlg-rule';
      rule.setAttribute('aria-hidden', 'true');
      var btnX = document.createElement('button');
      btnX.type = 'button';
      btnX.className = 'ss-dlg-x';
      btnX.setAttribute('aria-label', '关闭');
      var svgNS = 'http://www.w3.org/2000/svg';
      var xSvg = document.createElementNS(svgNS, 'svg');
      xSvg.setAttribute('viewBox', '0 0 14 14');
      xSvg.setAttribute('aria-hidden', 'true');
      var xPath = document.createElementNS(svgNS, 'path');
      xPath.setAttribute('d', 'M3 3l8 8M11 3l-8 8');
      xSvg.appendChild(xPath);
      btnX.appendChild(xSvg);
      hd.append(mark, h, rule, btnX);

      var body = document.createElement('div');
      body.className = 'ss-dlg-body';
      if (opts.message) {
        var msg = document.createElement('p');
        msg.className = 'ss-dlg-msg';
        msg.textContent = opts.message;
        body.appendChild(msg);
      }

      var inputEl = null;
      var errEl = null;
      if (opts.kind === 'prompt') {
        inputEl = document.createElement('input');
        inputEl.type = 'text';
        inputEl.className = 'ss-dlg-input';
        inputEl.value = opts.value || '';
        if (opts.placeholder) inputEl.placeholder = opts.placeholder;
        inputEl.spellcheck = false;
        errEl = document.createElement('p');
        errEl.className = 'ss-dlg-err';
        errEl.setAttribute('role', 'alert');
        body.append(inputEl, errEl);
      }

      var ft = document.createElement('div');
      ft.className = 'ss-dlg-ft';
      var hint = document.createElement('span');
      hint.className = 'ss-dlg-hint';
      hint.textContent = opts.kind === 'prompt' ? 'Enter 确认' : opts.kind === 'alert' ? 'Esc 关闭' : 'Esc 取消';
      ft.appendChild(hint);

      var btnCancel = null;
      var btnOk = document.createElement('button');
      btnOk.type = 'button';

      if (opts.kind === 'alert') {
        btnOk.className = 'op is-primary';
        btnOk.textContent = opts.okText || '知道了';
        ft.appendChild(btnOk);
      } else {
        btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'op is-quiet';
        btnCancel.textContent = opts.cancelText || '取消';
        ft.appendChild(btnCancel);

        if (opts.destructive) {
          var sep = document.createElement('span');
          sep.className = 'ss-dlg-sep';
          sep.setAttribute('aria-hidden', 'true');
          ft.appendChild(sep);
        }

        btnOk.className = opts.destructive ? 'op' : 'op is-primary';
        btnOk.textContent = opts.okText || '确认';
        ft.appendChild(btnOk);
      }

      dlg.append(hd, body, ft);

      var settled = false;
      var finish = function (val) {
        if (settled) return;
        settled = true;
        if (dlg.open) dlg.close();
        dlg.remove();
        resolve(val);
      };

      var cancelVal = opts.kind === 'prompt' ? null : opts.kind === 'alert' ? undefined : false;

      btnX.onclick = function () { finish(cancelVal); };
      if (btnCancel) btnCancel.onclick = function () { finish(cancelVal); };
      btnOk.onclick = function () {
        if (opts.kind === 'prompt') {
          var raw = inputEl.value;
          if (typeof opts.validate === 'function') {
            var err = opts.validate(raw);
            if (err) {
              errEl.textContent = err;
              inputEl.focus();
              return;
            }
          }
          finish(raw);
        } else if (opts.kind === 'alert') {
          finish(undefined);
        } else {
          finish(true);
        }
      };

      if (inputEl) {
        inputEl.addEventListener('input', function () { errEl.textContent = ''; });
        inputEl.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            btnOk.click();
          }
        });
      }

      attachBackdropFallback(dlg);
      dlg.addEventListener('close', function () { finish(cancelVal); });

      document.body.appendChild(dlg);
      dlg.showModal();
      if (inputEl) {
        inputEl.focus({ preventScroll: true });
        inputEl.select();
      } else {
        dlg.focus({ preventScroll: true });
      }
    });
  };

  var next = queue.then(run, run);
  queue = next.then(function () {}, function () {});
  return next;
}

export function confirm(opts) {
  return openDialog(Object.assign({ kind: 'confirm' }, opts));
}

export function alert(opts) {
  return openDialog(Object.assign({ kind: 'alert' }, opts));
}

export function prompt(opts) {
  return openDialog(Object.assign({ kind: 'prompt' }, opts));
}
