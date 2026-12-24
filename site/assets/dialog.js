var queue = Promise.resolve();
var boundDismiss = new WeakMap();

export function bindDialogDismiss(dlg) {
  if (!dlg.hasAttribute('closedby')) dlg.setAttribute('closedby', 'any');
  if (boundDismiss.has(dlg)) return boundDismiss.get(dlg);
  if ('closedBy' in HTMLDialogElement.prototype) {
    var noop = function () {};
    boundDismiss.set(dlg, noop);
    return noop;
  }
  var downOut = false;
  var outside = function (e) {
    var r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  var onDown = function (e) { downOut = e.button === 0 && outside(e); };
  var onUp = function (e) {
    var shouldClose = downOut && outside(e) && dlg.open;
    downOut = false;
    if (shouldClose) dlg.close();
  };
  var onCancel = function () { downOut = false; };
  dlg.addEventListener('pointerdown', onDown);
  dlg.addEventListener('pointerup', onUp);
  dlg.addEventListener('pointercancel', onCancel);
  dlg.addEventListener('close', onCancel);
  var cleanup = function () {
    dlg.removeEventListener('pointerdown', onDown);
    dlg.removeEventListener('pointerup', onUp);
    dlg.removeEventListener('pointercancel', onCancel);
    dlg.removeEventListener('close', onCancel);
    boundDismiss.delete(dlg);
  };
  boundDismiss.set(dlg, cleanup);
  return cleanup;
}

function openDialog(opts) {
  var run = function () {
    return new Promise(function (resolve) {
      var dlg = document.createElement('dialog');
      dlg.className = 'ss-dlg';
      dlg.tabIndex = -1;
      dlg.setAttribute('closedby', 'any');
      var titleId = 'ss-dlg-t-' + Math.random().toString(36).slice(2, 8);
      dlg.setAttribute('aria-labelledby', titleId);

      var hd = document.createElement('div');
      hd.className = 'ss-dlg-hd';
      var mark = document.createElement('span');
      mark.className = 'mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
      var h = document.createElement('h2');
      h.id = titleId;
      h.className = 'ss-dlg-title';
      h.textContent = opts.title || '提示';
      var rule = document.createElement('span');
      rule.className = 'tick-rule ss-dlg-rule';
      rule.setAttribute('aria-hidden', 'true');
      var btnX = document.createElement('button');
      btnX.type = 'button';
      btnX.className = 'icon-x';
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
          sep.className = 'v-sep';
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

      bindDialogDismiss(dlg);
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
