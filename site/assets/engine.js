(function () {
  'use strict';

  var INITIAL_BATCH = 12;
  var SCROLL_BATCH = 16;
  var IMG_TOK_RE = /!\[i:(\d+)(?::([a-z-]+))?\]/g;
  var COND_END_RE = /[：:]$/;
  var NUMBER_RE = /(?<![A-Za-z0-9_.])[+\-−×x]?\d+(?:\.\d+)?(?:[×x%])?(?![A-Za-z0-9_.])/g;
  var HTML_TOK_RE = /(<[^>]+>|&#?\w+;)/g;
  var KV_MIN_ROWS = 5;
  var KV_MAX_CHARS = 28;
  var FN_MIN_CHARS = 20;
  var COL_HDR_PAREN_RE = /^[^；。，]+｜[^；。，]+$/;
  var STANDALONE_STOW_RE = /([；。])\s*(收枪后(?:保留|移除))(。?)$/;
  var SWITCH_PHRASE_RE = /(?:后台可触发(?:，(?:收枪后)?(?:仍|依然)?保留)?|(?:计数|计时)?收枪(?:后)?(?:仍|依然)?保留(?:计数)?|收枪(?:后)?(?:移除|失效|消失|重置|清除)|仅阵亡时移除|不限同一目标|(?:再次|重新|叠层时|到期前)?(?:击杀|命中|造成伤害|触发)?(?:可|无法|不可|不再)?刷新(?:持续时间|时间|计时)?|不提高爆炸(?:伤害类|类)(?:\s*Perk\s*的)?伤害|(?:内置|全局)冷却(?:\s*[\d.]+\s*秒)?)/g;
  var FN_TRAIL_CLS = { '：': 'fn-colon', ':': 'fn-colon', '。': 'fn-dot', '；': 'fn-semi' };

  function escHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escAttr(s) {
    return escHtml(s).replace(/"/g, '&quot;');
  }

  function safeUrl(u) {
    var s = String(u == null ? '' : u).trim();
    if (!s || /["'<>\\]/.test(s) || s.slice(0, 2) === '//') return '';
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      if (code <= 0x20 || code === 0x7f) return '';
    }
    var head = s.split(/[/?#]/, 1)[0];
    if (head.indexOf('&') !== -1) return '';
    if (head.indexOf(':') !== -1 && !/^https?:\/\//i.test(s) && !/^mailto:/i.test(s)) return '';
    return s;
  }

  function stripTags(html) {
    return String(html)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&amp;/g, '&')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function wholeMarker(md) {
    var m = /^\{([\w-]+)\|/.exec(md);
    if (!m) return null;
    var depth = 1;
    var i = m[0].length;
    var openRe = /\{([\w-]+)\|/g;
    while (i < md.length) {
      openRe.lastIndex = i;
      var om = openRe.exec(md);
      if (om && om.index === i) {
        depth++;
        i = openRe.lastIndex;
        continue;
      }
      if (md.charCodeAt(i) === 125) {
        depth--;
        if (depth === 0) {
          return i === md.length - 1 ? [m[1], md.slice(m[0].length, i)] : null;
        }
      }
      i++;
    }
    return null;
  }

  function inline(md, rich) {
    var s = String(md == null ? '' : md);
    var linkOpens = null;
    if (rich) {
      if (s.indexOf('](') !== -1) {
        s = s.replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, function (_, label, url) {
          var safe = safeUrl(url);
          if (!safe) return label;
          var ext = /^https?:\/\//i.test(safe) ? ' target="_blank" rel="noopener"' : '';
          if (!linkOpens) linkOpens = [];
          var id = linkOpens.length;
          linkOpens.push('<a href="' + escAttr(safe) + '"' + ext + '>');
          return '\uE001' + id + '\uE001' + label + '</a>';
        });
      }
      if (s.indexOf('~~') !== -1) {
        s = s.replace(/~~(.+?)~~/g, '<s>$1</s>');
      }
      if (s.indexOf('*') !== -1) {
        s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
      }
    }
    var res = s;
    if (s.indexOf('{') !== -1) {
      var out = [];
      var pos = 0;
      var depth = 0;
      var re = /\{([\w-]+)\||\}/g;
      var m;
      while ((m = re.exec(s)) !== null) {
        if (m[1]) {
          out.push(s.slice(pos, m.index));
          out.push('<span class="' + m[1] + '">');
          depth++;
          pos = re.lastIndex;
        } else if (depth > 0) {
          out.push(s.slice(pos, m.index));
          out.push('</span>');
          depth--;
          pos = re.lastIndex;
        }
      }
      out.push(s.slice(pos));
      if (depth !== 0) {
        throw new Error('着色标记未闭合：' + s.slice(0, 120));
      }
      res = out.join('');
    }
    if (linkOpens) {
      res = res.replace(/\uE001(\d+)\uE001/g, function (_, id) {
        return linkOpens[Number(id)];
      });
    }
    return res;
  }

  function renderIcon(pack, idx, ctx, cls) {
    if (idx == null || !pack) return '';
    var entry = pack.icons && pack.icons[idx];
    if (!entry) return '';
    var rel = Array.isArray(entry) ? entry[0] : entry;
    var w = (Array.isArray(entry) && entry[1]) ? entry[1] : 96;
    var h = (Array.isArray(entry) && entry[2]) ? entry[2] : 96;
    var load = ctx.refs < ctx.eager ? 'fetchpriority="high"' : 'loading="lazy"';
    ctx.refs++;
    return '<img '
      + (cls ? 'class="' + cls + '" ' : '')
      + 'src="' + ctx.up + rel + '" alt="" width="' + w + '" height="' + h + '" '
      + load + '>';
  }

  function line(md, rich, pack, ctx) {
    if (!md) return '';
    var s = String(md);
    if (s.indexOf('![i:') === -1) {
      return inline(s.trim(), rich !== false).replace(/\\\\/g, '<br>');
    }
    s = s.replace(IMG_TOK_RE, function (_, idx, cls) {
      return '\uE000' + idx + ':' + (cls || '') + '\uE000';
    });
    var out = inline(s.trim(), rich !== false);
    out = out.replace(/\uE000(\d+):([a-z-]*)\uE000/g, function (_, idx, cls) {
      if (!pack || !ctx) return '';
      return renderIcon(pack, Number(idx), ctx, cls);
    });
    return out.replace(/\\\\/g, '<br>');
  }

  function topSplit(text, sep) {
    if (text.indexOf('{') === -1) return text.split(sep);
    var out = [];
    var depth = 0;
    var start = 0;
    var escSep = sep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var re = new RegExp('(\\{[\\w-]+\\|)|(\\})|' + escSep, 'g');
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) depth++;
      else if (m[2]) { if (depth) depth--; }
      else if (depth === 0) {
        out.push(text.slice(start, m.index));
        start = re.lastIndex;
      }
    }
    out.push(text.slice(start));
    return out;
  }

  function countStr(s, sub) {
    var n = 0;
    var pos = 0;
    while ((pos = s.indexOf(sub, pos)) !== -1) { n++; pos += sub.length; }
    return n;
  }

  function uncolor(md) {
    var s = String(md);
    var re = /\{([\w-]+)\|([^{}]*)\}/g;
    while (true) {
      var next = s.replace(re, '$2');
      if (next === s) return s;
      s = next;
    }
  }

  function mapTextTokens(html, allowCond, transform) {
    var parts = String(html).split(HTML_TOK_RE);
    var out = [];
    var stack = [];
    for (var i = 0; i < parts.length; i++) {
      var tok = parts[i];
      if (!tok) continue;
      if (tok.charCodeAt(0) === 60) {
        if (tok.charCodeAt(1) === 47) {
          if (stack.length) stack.pop();
        } else if (tok.slice(0, 3) !== '<br' && tok.slice(-2) !== '/>') {
          stack.push(allowCond && tok === '<span class="cond">' ? 'cond' : tok);
        }
        out.push(tok);
      } else {
        var blocked = tok.charCodeAt(0) === 38;
        if (!blocked) {
          for (var si = 0; si < stack.length; si++) {
            if (!allowCond || stack[si] !== 'cond') { blocked = true; break; }
          }
        }
        out.push(blocked ? tok : transform(tok));
      }
    }
    return out.join('');
  }

  function boldNumbers(html) {
    return mapTextTokens(html, true, function (tok) {
      return tok.replace(NUMBER_RE, '<b>$&</b>');
    });
  }

  function kvPairs(run) {
    if (run.length < KV_MIN_ROWS) return null;
    var pairs = [];
    for (var i = 0; i < run.length; i++) {
      var ln = run[i];
      if (uncolor(ln).length > KV_MAX_CHARS) return null;
      var parts = topSplit(ln.slice(1), '：');
      if (parts.length < 2) return null;
      pairs.push([parts[0], parts.slice(1).join('：')]);
    }
    return pairs;
  }

  function highlightSwitches(html) {
    return mapTextTokens(html, false, function (tok) {
      return tok.replace(SWITCH_PHRASE_RE, '<strong class="sw">$&</strong>');
    });
  }

  function splitTrailingFn(ln) {
    if (ln.slice(0, 6) === '{enh|↑' || ln.slice(0, 17) === '<span class="enh"') return null;
    var n = ln.length;
    function stepDelimiter(pos, st) {
      var ch = ln.charAt(pos);
      if (ch === '{') { st.b++; return pos + 1; }
      if (ch === '}') { if (st.b > 0) st.b--; return pos + 1; }
      if (ch === '<') {
        var gt = ln.indexOf('>', pos + 1);
        if (gt === -1) return pos + 1;
        var tag = ln.slice(pos, gt + 1);
        if (tag.slice(0, 2) === '</') {
          if (st.t > 0) st.t--;
        } else if (tag.slice(0, 3) !== '<br' && tag.slice(-2) !== '/>') {
          st.t++;
        }
        return gt + 1;
      }
      return -1;
    }
    var outer = { b: 0, t: 0 };
    var lastParen = null;
    var i = 0;
    while (i < n) {
      var next = stepDelimiter(i, outer);
      if (next !== -1) { i = next; continue; }
      if (ln.charAt(i) === '（' && outer.b === 0 && outer.t === 0) {
        var pdepth = 1;
        var j = i + 1;
        var inner = { b: 0, t: 0 };
        while (j < n && pdepth > 0) {
          var next2 = stepDelimiter(j, inner);
          if (next2 !== -1) { j = next2; continue; }
          if (inner.b === 0 && inner.t === 0) {
            var c2 = ln.charAt(j);
            if (c2 === '（') pdepth++;
            else if (c2 === '）') pdepth--;
          }
          j++;
        }
        if (pdepth === 0 && inner.b === 0 && inner.t === 0) {
          lastParen = [i, j];
          i = j;
        } else {
          i++;
        }
      } else {
        i++;
      }
    }

    if (lastParen) {
      var ps = lastParen[0];
      var pe = lastParen[1];
      var tail = ln.slice(pe);
      if (tail === '' || tail === '。' || tail === '：' || tail === ':' || tail === '；') {
        var mainPart = ln.slice(0, ps);
        var inner = ln.slice(ps + 1, pe - 1);
        var innerPlain = stripTags(uncolor(inner)).trim();
        var isColHdr = COL_HDR_PAREN_RE.test(innerPlain) && innerPlain.length < 16;
        SWITCH_PHRASE_RE.lastIndex = 0;
        var hasSw = SWITCH_PHRASE_RE.test(innerPlain);
        SWITCH_PHRASE_RE.lastIndex = 0;
        if (mainPart.trim() && !isColHdr && (innerPlain.length >= FN_MIN_CHARS || hasSw)) {
          return [mainPart, '（', inner, '）', tail];
        }
      }
    }

    var m = STANDALONE_STOW_RE.exec(ln);
    if (m && ln.slice(0, m.index).trim()) {
      var prefix = ln.slice(0, m.index) + m[1];
      if (countStr(prefix, '{') === countStr(prefix, '}') && countStr(prefix, '<span') === countStr(prefix, '</span>')) {
        return [prefix, '', m[2], '', m[3]];
      }
    }
    return null;
  }

  function isCondSpan(s) {
    if (!s.startsWith('<span class="cond">') || !s.endsWith('</span>')) return false;
    var re = /<span\b[^>]*>|<\/span>/g;
    var depth = 0;
    var m;
    while ((m = re.exec(s)) !== null) {
      depth += m[0] === '</span>' ? -1 : 1;
      if (depth === 0) return m.index + m[0].length === s.length;
    }
    return false;
  }

  function prose(text, eIds, pack, ctx) {
    if (!text) return '';
    var attr = eAttr(eIds);
    var rich = !ctx || ctx.rich !== false;
    var out = [];
    var paras = topSplit(String(text).replace(/\\\\ \\\\/g, '\n\n'), '\n\n');
    for (var pi = 0; pi < paras.length; pi++) {
      var rawLines = topSplit(paras[pi].replace(/\\\\/g, '\n'), '\n');
      var lines = [];
      for (var li = 0; li < rawLines.length; li++) {
        var tr = rawLines[li].trim();
        if (tr) lines.push(tr);
      }
      if (!lines.length) continue;
      var allBullet = true;
      for (var bi = 0; bi < lines.length; bi++) {
        if (lines[bi].slice(0, 2) !== '- ') { allBullet = false; break; }
      }
      if (allBullet) {
        var lis = '';
        for (var ui = 0; ui < lines.length; ui++) {
          lis += '<li>' + boldNumbers(line(lines[ui].slice(2), rich, pack, ctx)) + '</li>';
        }
        out.push('<ul' + attr + '>' + lis + '</ul>');
        continue;
      }
      var pieces = [];
      var inlines = [];
      var hasBlock = false;
      var emittedSingle = false;
      var n = lines.length;
      var idx = 0;
      while (idx < n) {
        var ln = lines[idx];
        var ch0 = ln.charAt(0);
        if (ch0 === '・') {
          var j = idx + 1;
          while (j < n && lines[j].charAt(0) === '・') j++;
          var run = lines.slice(idx, j);
          if (inlines.length) { pieces.push(inlines.join('<br>')); inlines = []; }
          hasBlock = true;
          var pairs = kvPairs(run);
          if (pairs) {
            var kvHtml = '';
            for (var ki = 0; ki < pairs.length; ki++) {
              kvHtml += '<div class="kv-item"><div class="kv-k"><i class="off-screen">・</i>'
                + boldNumbers(line(pairs[ki][0], rich, pack, ctx))
                + '<i class="off-screen">：</i></div><div class="kv-v">'
                + boldNumbers(line(pairs[ki][1], rich, pack, ctx))
                + '</div></div>';
            }
            pieces.push('<div class="kv-grid">' + kvHtml + '</div>');
          } else {
            for (var ri = 0; ri < run.length; ri++) {
              pieces.push('<div class="bul">' + boldNumbers(line(run[ri], rich, pack, ctx)) + '</div>');
            }
          }
          idx = j;
          continue;
        }
        if (ln.slice(0, 2) === '- ' || ln.slice(0, 2) === '— ') {
          if (inlines.length) { pieces.push(inlines.join('<br>')); inlines = []; }
          hasBlock = true;
          pieces.push('<div class="bul">' + boldNumbers(line(ln, rich, pack, ctx)) + '</div>');
          idx++;
          continue;
        }
        var fnSplit = splitTrailingFn(ln);
        if (fnSplit) {
          var mainMd = fnSplit[0];
          var fnOpen = fnSplit[1];
          var fnInner = fnSplit[2];
          var fnClose = fnSplit[3];
          var trail = fnSplit[4];
          var rMain = boldNumbers(line(mainMd, rich, pack, ctx));
          var isFnCond = (
            idx === 0 && n > 1
            && (trail === '：' || trail === ':' || COND_END_RE.test(stripTags(rMain)))
            && countStr(rMain, '<span') === countStr(rMain, '</span>')
            && countStr(rMain, '<a ') === countStr(rMain, '</a>')
          );
          if (isFnCond && isCondSpan(rMain)) {
            rMain = rMain.slice('<span class="cond">'.length, -'</span>'.length);
          }
          var pcls = fnOpen ? (FN_TRAIL_CLS[trail] || '') : '';
          if (inlines.length) { pieces.push(inlines.join('<br>')); inlines = []; }
          hasBlock = true;
          var leadCls = (isFnCond ? 'cond' : 'fn-lead') + (pcls ? ' ' + pcls : '');
          pieces.push('<div class="' + leadCls + '">' + rMain + '</div>');
          var fnBody = boldNumbers(highlightSwitches(line(fnInner, rich, pack, ctx)));
          var preOff = fnOpen ? '<i class="off-screen">' + fnOpen + '</i>' : '';
          var postOff = (fnClose || trail) ? '<i class="off-screen">' + fnClose + trail + '</i>' : '';
          pieces.push('<div class="fn">' + preOff + fnBody + postOff + '</div>');
          idx++;
          continue;
        }
        var r = boldNumbers(line(ln, rich, pack, ctx));
        var isCond = (
          idx === 0 && n > 1
          && COND_END_RE.test(stripTags(r))
          && !isCondSpan(r)
          && countStr(r, '<span') === countStr(r, '</span>')
          && countStr(r, '<a ') === countStr(r, '</a>')
        );
        if (isCond) {
          inlines.push('<span class="cond">' + r + '</span>');
        } else if (ln.slice(0, 6) === '{enh|↑') {
          if (n === 1) {
            out.push('<p class="enh"' + attr + '>' + r + '</p>');
            emittedSingle = true;
            break;
          }
          if (inlines.length) { pieces.push(inlines.join('<br>')); inlines = []; }
          hasBlock = true;
          pieces.push('<div class="enh-line">' + r + '</div>');
        } else {
          inlines.push(r);
        }
        idx++;
      }
      if (emittedSingle) continue;
      if (inlines.length) pieces.push(inlines.join('<br>'));
      var inner = pieces.join('');
      out.push(hasBlock ? '<div class="p"' + attr + '>' + inner + '</div>' : '<p' + attr + '>' + inner + '</p>');
    }
    return out.join('');
  }

  function wrapTag(tag, md, attrs, rich, pack, ctx) {
    var trimmed = String(md || '').trim();
    var hit = wholeMarker(trimmed);
    if (hit) {
      return '<' + tag + (attrs || '') + ' class="' + hit[0] + '">' + line(hit[1], rich !== false, pack, ctx) + '</' + tag + '>';
    }
    return '<' + tag + (attrs || '') + '>' + line(trimmed, rich !== false, pack, ctx) + '</' + tag + '>';
  }

  function eAttr(ids) {
    if (!ids || !ids.length) return '';
    return ' data-e="' + ids.join(',') + '"';
  }

  function facetAttrs(attrs) {
    if (!attrs) return '';
    var out = '';
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var vals = attrs[k];
      if (!vals || !vals.length) continue;
      out += ' data-' + k + '="' + vals.map(escAttr).join('&#9;') + '"';
    }
    return out;
  }

  function renderAuthorFields(fs, pack, ctx) {
    if (!fs || !fs.length) return '';
    var fItems = '';
    for (var i = 0; i < fs.length; i++) {
      var af = fs[i];
      var fv = line(af[1], ctx.rich, pack, ctx).replace(/<br>/g, '、').replace(/、\//g, ' / ');
      fItems += '<div class="f-item"><span class="f-k">' + escHtml(af[0]) + '</span><b class="f-v"' + eAttr(af[2]) + '>' + fv + '</b></div>';
    }
    return '<div class="f-row">' + fItems + '</div>';
  }

  function renderAuthorParas(ps, pack, ctx) {
    if (!ps || !ps.length) return '';
    var body = '';
    for (var i = 0; i < ps.length; i++) {
      var ap = ps[i];
      var segs = String(ap.md || '').split('\\\\');
      var pHtml = segs.map(function (x) { return line(x, ctx.rich, pack, ctx); }).join('<br>');
      if (ap.tag != null) {
        body += '<p class="why"><b class="r-tag"' + eAttr(ap.te) + '>' + line(ap.tag, ctx.rich, pack, ctx)
          + '</b><b class="why-t"' + eAttr(ap.e) + '>' + pHtml + '</b></p>';
      } else {
        body += '<p' + eAttr(ap.e) + '>' + pHtml + '</p>';
      }
    }
    return body;
  }

  function renderEmptyAuSlots(auEmpty) {
    if (!auEmpty || !auEmpty.length) return '';
    var out = '';
    for (var i = 0; i < auEmpty.length; i++) {
      var entry = auEmpty[i];
      var whoLabel = entry[0] || '';
      var ids = entry[1];
      if (!ids || !ids.length) continue;
      var title = whoLabel ? '补充 ' + whoLabel + ' 评价' : '补充作者评价';
      out += '<p class="r-empty-slot" title="' + escAttr(title) + '" aria-label="' + escAttr(title) + '"' + eAttr(ids) + ' hidden></p>';
    }
    return out;
  }

  function renderAuthorRows(aus, pack, ctx, tailHtml) {
    if (!aus || !aus.length) return '';
    var auHtml = '';
    for (var ai = 0; ai < aus.length; ai++) {
      var au = aus[ai];
      var badge = au.t
        ? '<span class="r-tier ' + au.t.c + '"' + eAttr(au.t.e) + '>' + escHtml(au.t.t) + '</span>'
        : '';
      var tg = '';
      if (au.tl) {
        tg += '<div class="r-tier-long"' + eAttr(au.tl.e) + '>' + line(au.tl.md, ctx.rich, pack, ctx) + '</div>';
      }
      if (au.tg && au.tg.items && au.tg.items.length) {
        var tgInner = '';
        for (var ti = 0; ti < au.tg.items.length; ti++) {
          tgInner += '<b class="r-tag">' + line(au.tg.items[ti], ctx.rich, pack, ctx) + '</b>';
        }
        tg += '<div class="r-tags"' + eAttr(au.tg.e) + '>' + tgInner + '</div>';
      }
      var body = renderAuthorFields(au.f, pack, ctx) + renderAuthorParas(au.p, pack, ctx)
        + (tailHtml && ai === aus.length - 1 ? tailHtml : '');
      auHtml += '<div class="r-cell r-mid x-au-who"><div class="x-au-name"><span class="w-' + au.w + '">'
        + escHtml(au.l) + '</span>' + badge + '</div>' + tg + '</div>'
        + '<div class="r-cell r-txt x-au-body">' + body + '</div>';
    }
    return auHtml;
  }

  function renderExoticAuBox(box, pack, ctx, wrapCls) {
    if (!box) return '';
    var pills = '';
    var ps = box.pills || [];
    for (var i = 0; i < ps.length; i++) {
      pills += '<b class="pf-tier-pill"' + eAttr(ps[i][1]) + '>' + line(ps[i][0], ctx.rich, pack, ctx) + '</b>';
    }
    var fRow = renderAuthorFields(box.f, pack, ctx);
    var verdict = renderAuthorParas(box.p, pack, ctx);
    if (wrapCls) {
      var head = '<div class="pf-verdict-head"><div class="pf-tiers">'
        + (box.lbl ? '<span class="pf-au-lbl">小棒猪</span>' : '') + pills + '</div>' + fRow + '</div>';
      var body = verdict ? '<div class="pf-verdict-body">' + verdict + '</div>' : '';
      return '<div class="' + wrapCls + '">' + head + body + '</div>';
    }
    var vh = (pills || fRow)
      ? '<div class="pf-verdict-head"><div class="pf-tiers">' + pills + '</div>' + fRow + '</div>'
      : '';
    var vb = verdict ? '<div class="pf-verdict-body">' + verdict + '</div>' : '';
    return vh + vb;
  }

  function renderPerkChips(perk, pack, ctx) {
    if (!perk) return '';
    function one(pair) {
      return '<span class="xp-1">' + renderIcon(pack, pair[0], ctx, '')
        + '<span class="xp-n">' + escHtml(pair[1]) + '</span></span>';
    }
    var out = '';
    if (perk.fix && perk.fix.length) {
      out += '<div class="xp">' + perk.fix.map(one).join('') + '</div>';
    }
    var picks = perk.picks || [];
    for (var i = 0; i < picks.length; i++) {
      var grp = picks[i];
      out += '<div class="xp"><span class="xp-pick"><b class="xp-of">' + grp.length + ' 选 1</b>'
        + grp.map(one).join('') + '</span></div>';
    }
    return out;
  }

  function renderCatMeta(cat) {
    if (!cat) return '';
    var parts = '';
    if (cat[0]) parts += '<div><dt>催化来源</dt><dd>' + escHtml(cat[0]) + '</dd></div>';
    if (cat[1]) parts += '<div><dt>解锁进度</dt><dd>' + escHtml(cat[1]) + '</dd></div>';
    return parts ? '<dl class="cat-meta">' + parts + '</dl>' : '';
  }

  function renderSubs(subs, pack, ctx) {
    if (!subs || !subs.length) return '';
    var out = '';
    for (var i = 0; i < subs.length; i++) {
      var sub = subs[i];
      if (sub.t === 'enh') {
        var who = (sub.by || []).map(function (b) {
          return renderIcon(pack, b[0], ctx, '') + '<span class="' + b[1] + '">' + line(b[2], ctx.rich, pack, ctx) + '</span>';
        }).join(' 或 ');
        out += '<div class="r-sub-row" data-name="' + escAttr(sub.dn) + '">'
          + '<div class="r-sub-h">关联星相：' + who + '</div>'
          + prose(sub.md, sub.e, pack, ctx) + '</div>';
      } else if (sub.t === 'wt') {
        out += '<div class="r-sub-row" data-name="' + escAttr(sub.dn) + '">'
          + '<div class="r-sub-h">在 <b>' + escHtml(sub.who) + '</b> 上</div>'
          + prose(sub.md, sub.e, pack, ctx) + '</div>';
      } else if (sub.t === 'cb') {
        var mem = (sub.mem || []).map(function (m) {
          return renderIcon(pack, m[0], ctx, '') + '<b>' + line(m[1], ctx.rich, pack, ctx) + '</b>';
        }).join('');
        var mtxt = '';
        var mt = sub.mtxt || [];
        for (var mi = 0; mi < mt.length; mi++) {
          mtxt += prose(mt[mi][0], mt[mi][1], pack, ctx);
        }
        var bodyHtml = sub.md
          ? prose(sub.md, sub.e, pack, ctx)
          : (sub.e && sub.e.length ? '<p class="r-empty-slot"' + eAttr(sub.e) + ' hidden></p>' : '');
        out += '<div class="r-sub-row" data-name="' + escAttr(sub.dn) + '">'
          + '<div class="r-sub-h"><div' + eAttr(sub.we) + '>' + line(sub.wh, ctx.rich, pack, ctx) + '</div>' + mem + '</div>'
          + bodyHtml + mtxt + '</div>';
      }
    }
    return out;
  }

  function renderStats(stList, pack, ctx) {
    if (!stList || !stList.length) return '';
    var out = '';
    for (var i = 0; i < stList.length; i++) {
      var st = stList[i];
      var k = st[0];
      if (k === 'cost_md') {
        out += '<div' + eAttr(st[2]) + '>费用 ' + line(st[1], ctx.rich, pack, ctx) + '</div>';
      } else if (k === 'cost') {
        out += '<div>' + escHtml(st[1]) + ' <b class="cost">' + escHtml(st[2]) + '</b></div>';
      } else if (k === 'set') {
        out += '<div><b>' + escHtml(st[1]) + '</b></div>';
      } else if (k === 'super') {
        out += '<div><b>T' + escHtml(st[1]) + '</b> 级超能</div>';
      } else if (k === 'cd') {
        out += '<div>基础冷却 <b>' + escHtml(st[1]) + '</b>'
          + (st[2] != null ? ' <span class="pvp">[' + escHtml(st[2]) + ']</span>' : '') + ' 秒</div>';
      } else if (k === 'rec') {
        out += '<div>回复倍率 <b>' + escHtml(st[1]) + '×</b></div>';
      } else if (k === 'attr') {
        out += prose(st[1], st[2], pack, ctx);
      } else if (k === 'slots') {
        var pips = '';
        for (var p = 0; p < st[1]; p++) pips += '<i></i>';
        out += '<div class="r-slots">碎片槽 ' + pips + '</div>';
      } else if (k === 'stat') {
        out += '<div>' + escHtml(st[1]) + ' <b>' + (st[2] >= 0 ? '+' + st[2] : st[2]) + '</b></div>';
      }
    }
    return out;
  }

  function renderIdCell(id, pack, ctx, nameCls, extra) {
    var ico = renderIcon(pack, id.i, ctx, '');
    var extraHtml = typeof extra === 'function' ? extra() : (extra || '');
    var nm = line(id.nm || '', ctx.rich, pack, ctx);
    if (id.href) {
      nm = '<a class="r-link" href="' + escAttr(id.href) + '">' + nm + '</a>';
    }
    var subHtml = '';
    if (id.subs && id.subs.length) {
      subHtml = '<div class="r-sub">' + id.subs.map(function (s) { return '<span>' + escHtml(s) + '</span>'; }).join('') + '</div>';
    }
    return '<div class="r-cell r-id">'
      + ico
      + '<div class="r-nm ' + (nameCls || '') + '">' + nm + '</div>'
      + subHtml
      + extraHtml
      + '</div>';
  }

  function renderWeapon(item, pack, ctx) {
    var rk = item.rank || {};
    var rankHtml = rk.t
      ? '<span class="r-tier ' + rk.tc + ' r-rank-t">' + escHtml(rk.t) + '</span><span class="r-rank-n">#' + rk.n + '</span>'
      : String(rk.n);

    var id = item.id || {};
    var idCell = renderIdCell(id, pack, ctx, '', function () {
      var mini = '';
      var miniList = id.mini || [];
      for (var mi = 0; mi < miniList.length; mi++) {
        var m = miniList[mi];
        if (m.t != null) {
          mini += '<div>' + renderIcon(pack, m.i, ctx, '') + '<span class="' + m.c + '">' + escHtml(m.t) + '</span></div>';
        } else {
          mini += '<div>' + escHtml(m.k) + ' <b>' + escHtml(m.v) + '</b></div>';
        }
      }
      return '<div class="x-mini">' + mini + '</div>';
    });

    var dl = '';
    var facts = item.facts || [];
    for (var fi = 0; fi < facts.length; fi++) {
      var f = facts[fi];
      var dd = f[1];
      if (dd && dd.md != null) {
        dl += '<dt>' + escHtml(f[0]) + '</dt><dd' + eAttr(dd.e) + '>' + line(dd.md, ctx.rich, pack, ctx) + '</dd>';
      } else if (dd) {
        dl += '<dt>' + escHtml(f[0]) + '</dt><dd>'
          + (dd.i != null ? renderIcon(pack, dd.i, ctx, '') : '')
          + escHtml(dd.t || '') + '</dd>';
      }
    }
    var emptyAuHtml = renderEmptyAuSlots(item.au_e);
    var hasAu = Boolean(item.au && item.au.length);
    var factsCell = '<div class="r-cell x-facts"><dl>' + dl + '</dl>' + (hasAu ? '' : emptyAuHtml) + '</div>';

    var slotsHtml = '';
    var slots = item.slots || [];
    var plugs = pack.plugs || [];
    for (var si = 0; si < slots.length; si++) {
      var sl = slots[si];
      var inner = '';
      if (sl.p) {
        for (var pi = 0; pi < sl.p.length; pi++) {
          var pe = sl.p[pi];
          if (pe.length === 1) {
            inner += '<div class="r-plug-none">' + escHtml(pe[0]) + '</div>';
          } else {
            var plug = plugs[pe[0]] || [''];
            var pName = plug[0];
            var pIco = plug.length > 1 ? plug[1] : null;
            var byCls = pe[2] === 'al' ? 'by-al' : pe[2] === 'a' ? 'by-a' : 'by-l';
            var pLabel = pe[1] ? '<s>' + escHtml(pName) + '</s>' : escHtml(pName);
            inner += '<div class="r-plug ' + byCls + '">'
              + (pIco != null ? '<span class="ico">' + renderIcon(pack, pIco, ctx, '') + '</span>' : '')
              + pLabel + '</div>';
          }
        }
      } else if (sl.mw) {
        for (var wi = 0; wi < sl.mw.length; wi++) {
          var mw = sl.mw[wi];
          inner += '<div class="r-plug r-mwp">'
            + (mw[0] != null ? '<span class="ico">' + renderIcon(pack, mw[0], ctx, '') + '</span>' : '')
            + escHtml(mw[1]) + '</div>';
        }
      }
      slotsHtml += '<div class="r-cell r-mid r-slot"' + eAttr(sl.e) + '>' + inner + '</div>';
    }

    return '<article class="' + item.cls + '"' + facetAttrs(item.attrs) + '>'
      + '<div class="r-cell r-mid r-rank">' + rankHtml + '</div>'
      + idCell + factsCell + slotsHtml + renderAuthorRows(item.au, pack, ctx, hasAu ? emptyAuHtml : '')
      + '</article>';
  }

  function renderExoticId(id, pack, ctx, includeIdx) {
    return renderIdCell(id, pack, ctx, 'exo', function () {
      var extra = includeIdx && id.idx != null ? '<span class="pf-idx">#' + id.idx + '</span>' : '';
      var miniList = id.mini || [];
      if (miniList.length) {
        var mb = '';
        for (var i = 0; i < miniList.length; i++) {
          var m = miniList[i];
          mb += '<div>' + renderIcon(pack, m.i, ctx, '')
            + (m.c ? '<span class="' + m.c + '">' + escHtml(m.t) + '</span>' : escHtml(m.t)) + '</div>';
        }
        extra += '<div class="x-mini">' + mb + '</div>';
      }
      return extra;
    });
  }

  function renderExoticFarm(item, pack, ctx) {
    var head = renderExoticId(item.id || {}, pack, ctx, true);
    var verdict = renderExoticAuBox(item.au_box, pack, ctx, '');
    var perk = renderPerkChips(item.perk, pack, ctx);
    var perkStrip = perk ? '<div class="pf-perk-strip">' + perk + '</div>' : '';
    var text = '';
    var parts = item.parts || [];
    for (var i = 0; i < parts.length; i++) {
      text += prose(parts[i][0], parts[i][1], pack, ctx);
    }
    var cb = renderSubs(item.subs, pack, ctx);
    var isArmor = ctx.page === 'exotic-armors'
      || (ctx.page == null && !!(pack && pack.pages && pack.pages['exotic-armors'] && !pack.pages['exotic-weapons']));
    var mech = (text || cb)
      ? '<details class="pf-mech"><summary>' + (isArmor ? '完整机制说明' : '完整机制与催化剂说明')
        + '</summary><div class="pf-mech-body">' + text + cb + '</div></details>'
      : '';
    return '<article class="' + item.cls + '"' + facetAttrs(item.attrs) + '>'
      + head
      + '<div class="r-cell r-farm-main">' + verdict + perkStrip + renderCatMeta(item.cat) + mech + '</div>'
      + '</article>';
  }

  function renderExotic(item, pack, ctx) {
    var head = renderExoticId(item.id || {}, pack, ctx, false);
    var perk = renderPerkChips(item.perk, pack, ctx);
    var text = '';
    var parts = item.parts || [];
    for (var i = 0; i < parts.length; i++) {
      text += prose(parts[i][0], parts[i][1], pack, ctx);
    }
    var cb = renderSubs(item.subs, pack, ctx);
    var auBox = renderExoticAuBox(item.au_box, pack, ctx, 'pf-exo-au');
    return '<article class="' + item.cls + '"' + facetAttrs(item.attrs) + '>'
      + head
      + '<div class="r-cell r-farm-main"><div class="pf-mech-open">' + perk + text + cb + '</div>'
      + renderCatMeta(item.cat) + auBox + '</div>'
      + '</article>';
  }

  function renderSetFarm(item, pack, ctx) {
    var id = item.id || {};
    var extra = '<span class="pf-idx">#' + id.idx + '</span>'
      + (id.piece ? '<b class="pf-piece-tag">' + escHtml(id.piece) + '</b>' : '');
    var head = renderIdCell(id, pack, ctx, '', extra);
    var fRow = renderAuthorFields(item.f, pack, ctx);
    var verdict = renderAuthorParas(item.p, pack, ctx);
    var vh = fRow ? '<div class="pf-verdict-head">' + fRow + '</div>' : '';
    var vb = verdict ? '<div class="pf-verdict-body">' + verdict + '</div>' : '';
    var ef = item.ef ? '<div class="pf-set-effect">' + prose(item.ef[0], item.ef[1], pack, ctx) + '</div>' : '';
    return '<article class="' + item.cls + '"' + facetAttrs(item.attrs) + '>'
      + head + '<div class="r-cell r-farm-main">' + vh + vb + ef + '</div></article>';
  }

  function renderPlainBody(item, pack, ctx) {
    var out = '';
    if (item.mem && item.mem.length) {
      out += '<div class="mem">' + item.mem.map(function (m) {
        return '<span class="mem-1">' + renderIcon(pack, m[0], ctx, '') + line(m[1], ctx.rich, pack, ctx) + '</span>';
      }).join('') + '</div>';
    }
    if (item.body) out += prose(item.body[0], item.body[1], pack, ctx);
    var mt = item.mtxt || [];
    for (var i = 0; i < mt.length; i++) out += prose(mt[i][0], mt[i][1], pack, ctx);
    out += renderSubs(item.subs, pack, ctx);
    return out;
  }

  function renderPlain(item, pack, ctx) {
    var body = renderPlainBody(item, pack, ctx);
    if (item.kind === 'r-farm-plain') {
      var head = renderIdCell(item.id || {}, pack, ctx, 'exo', '');
      var auBox = renderExoticAuBox(item.au_box, pack, ctx, 'pf-exo-au');
      return '<article class="' + item.cls + '"' + facetAttrs(item.attrs) + '>'
        + head + '<div class="r-cell r-farm-main"><div class="pf-mech-open">' + body + '</div>' + auBox + '</div></article>';
    }
    var out = renderIdCell(item.id || {}, pack, ctx, '', '')
      + '<div class="r-cell r-txt">' + body + '</div>';
    if (item.st !== undefined) {
      out += '<div class="r-cell r-mid r-val">' + renderStats(item.st, pack, ctx) + '</div>';
    }
    if (item.src !== undefined) {
      out += '<div class="r-cell r-mid r-val"' + eAttr(item.src[1]) + '>' + line(item.src[0], ctx.rich, pack, ctx) + '</div>';
    }
    return '<article class="' + item.cls + '"' + facetAttrs(item.attrs) + '>'
      + out + renderAuthorRows(item.au, pack, ctx) + '</article>';
  }

  function renderSpiritSide(side, pack, ctx) {
    if (!side) return '<div class="r-cell r-id"></div><div class="r-cell r-txt"></div>';
    return renderIdCell(side, pack, ctx, 'exo', '')
      + '<div class="r-cell r-txt">' + prose(side.md, side.e, pack, ctx) + '</div>';
  }

  function renderSpRow(item, pack, ctx) {
    return '<article class="' + item.cls + '"' + facetAttrs(item.attrs) + '>'
      + renderSpiritSide(item.l, pack, ctx)
      + renderSpiritSide(item.r, pack, ctx)
      + '</article>';
  }

  function renderMxRow(item, pack, ctx) {
    var id = item.id || {};
    var cells = (item.cells || []).map(function (c) {
      return '<div class="r-cell r-mid">' + renderIcon(pack, c[0], ctx, '') + '<span>' + line(c[1], ctx.rich, pack, ctx) + '</span></div>';
    }).join('');
    return '<div class="' + item.cls + '">'
      + '<div class="r-cell r-id">' + renderIcon(pack, id.i, ctx, '') + '<div class="r-nm">' + line(id.nm || '', ctx.rich, pack, ctx) + '</div></div>'
      + cells + '</div>';
  }

  function renderItem(item, pack, ctx) {
    var k = item.kind;
    if (k === 'r-weapon') return renderWeapon(item, pack, ctx);
    if (k === 'r-farm-exo') return renderExoticFarm(item, pack, ctx);
    if (k === 'r-exotic') return renderExotic(item, pack, ctx);
    if (k === 'r-farm-set') return renderSetFarm(item, pack, ctx);
    if (k === 'r-plain' || k === 'r-farm-plain') return renderPlain(item, pack, ctx);
    if (k === 'sp-row') return renderSpRow(item, pack, ctx);
    if (k === 'mx-row') return renderMxRow(item, pack, ctx);
    throw new Error('未知 RecPack 记录类型：' + k);
  }

  function renderHead(headSpec) {
    if (!headSpec) return '';
    var cls = headSpec[0];
    var cols = headSpec[1] || [];
    var out = '<div class="r-head ' + cls + '">';
    for (var i = 0; i < cols.length; i++) {
      out += '<div class="' + cols[i][0] + '">' + escHtml(cols[i][1]) + '</div>';
    }
    return out + '</div>';
  }

  function renderCiHeaderHtml(hdr, pack, ctx) {
    var icons = (hdr.icons || []).map(function (idx) {
      return renderIcon(pack, idx, ctx, '');
    }).join('');
    var exo = hdr.exo ? '<span class="exo">' + line(hdr.exo, ctx.rich, pack, ctx) + '</span>' : '';
    var dim = hdr.dim ? '<span class="dim">' + escHtml(hdr.dim) + '</span>' : '';
    return '<h3 class="ci-h">' + icons + exo + dim + '</h3>'
      + '<div class="sp-head"><h4>第一栏</h4><h4>第二栏</h4></div>';
  }

  function renderMxHeaderHtml(cols, pack, ctx) {
    var inner = (cols || []).map(function (c) {
      return '<div class="c">' + (c[0] != null ? renderIcon(pack, c[0], ctx, '') : '') + escHtml(c[1]) + '</div>';
    }).join('');
    return '<div class="mx-head"><div class="c">共享技能</div>' + inner + '</div>';
  }

  function deltaB(state, a, b) {
    var start = Array.isArray(a) ? a[0] : a;
    var end = Array.isArray(a) ? a[1] : (b == null ? start : b);
    var diff = start - state.prev;
    if (diff < 0) {
      throw new Error('data-b 倒退：prev=' + state.prev + ' start=' + start);
    }
    var span = end - start;
    state.prev = end;
    return ' data-b="' + diff + (span ? '+' + span : '') + '"';
  }

  function renderIntro(blocks, bState, rich, pack, ctx) {
    var out = '';
    for (var i = 0; i < blocks.length; i++) {
      var blk = blocks[i];
      var kind = blk[0];
      if (kind === 'p') {
        out += wrapTag('p', blk[2], deltaB(bState, blk[1]), rich, pack, ctx);
      } else if (kind === 'ul') {
        var lis = '';
        var list = blk[2] || [];
        for (var j = 0; j < list.length; j++) {
          lis += wrapTag('li', list[j][1], deltaB(bState, list[j][0]), rich, pack, ctx);
        }
        out += '<ul>' + lis + '</ul>';
      } else if (kind === 'dl') {
        var dls = '';
        var pairs = blk[2] || [];
        for (var k = 0; k < pairs.length; k++) {
          var pr = pairs[k];
          dls += wrapTag('dt', pr[1], deltaB(bState, pr[0]), rich, pack, ctx);
          dls += wrapTag('dd', pr[3], deltaB(bState, pr[2]), rich, pack, ctx);
        }
        out += '<dl class="rules">' + dls + '</dl>';
      }
    }
    return out;
  }

  function renderSectionHeaderHtml(sec, bState, rich, pack, ctx, includeHead, hideTitle) {
    var titleHtml = line(sec.t || '', rich, pack, ctx);
    var titlePlain = stripTags(titleHtml);
    var h2 = '';
    if (!hideTitle) {
      var chipAttr = '';
      if (sec.skip) chipAttr = ' data-chip-skip';
      else if (sec.short) chipAttr = ' data-chip="' + escAttr(sec.short) + '"';
      var chipHtml = sec.chip
        ? '<a class="chip" href="' + escAttr(sec.chip[1]) + '" target="_blank" rel="noopener">' + escHtml(sec.chip[0]) + '</a>'
        : '';
      var lockAttr = sec.lock ? ' data-se-lock="1"' : '';
      h2 = '<h2 class="sect-label"' + deltaB(bState, sec.b) + chipAttr + lockAttr + '>' + titleHtml + chipHtml + '</h2>';
    }
    var introHtml = sec.intro ? renderIntro(sec.intro, bState, rich, pack, ctx) : '';
    if (sec.guide) {
      introHtml = '<details class="pf-guide"><summary>展开' + escHtml(titlePlain)
        + '</summary><div class="pf-guide-body">' + introHtml + '</div></details>';
    }
    return h2 + introHtml + (includeHead !== false ? renderHead(sec.head) : '');
  }

  function renderPageHtml(pack, pageSlug, opts) {
    var page = pack.pages && pack.pages[pageSlug];
    if (!page) throw new Error('RecPack 缺少页面：' + pageSlug);
    var ctx = {
      up: (opts && opts.up) || '../',
      page: pageSlug,
      rich: page.rich !== false,
      eager: page.eager || 0,
      refs: 0
    };
    var bState = { prev: 0 };
    var out = [];
    var secs = page.secs || [];
    var dataSecCount = secs.filter(function (s) { return !s.guide; }).length;
    for (var si = 0; si < secs.length; si++) {
      var sec = secs[si];
      var hasMx = !!(sec.mx && sec.mx.length);
      var hideTitle = !!(sec.guide || dataSecCount === 1);
      var titleAttr = hideTitle && !sec.guide
        ? ' data-sec-title="' + escAttr(stripTags(line(sec.t || '', ctx.rich, pack, ctx))) + '"'
        : '';
      var parts = ['<section class="block" id="' + sec.id + '"' + titleAttr + '>'];
      parts.push(renderSectionHeaderHtml(sec, bState, ctx.rich, pack, ctx, !hasMx, hideTitle));
      if (hasMx) {
        for (var mi = 0; mi < sec.mx.length; mi++) {
          var mx = sec.mx[mi];
          var mRows = (mx.rows || []).map(function (r) { return renderItem(r, pack, ctx); }).join('');
          parts.push('<div class="mx">' + renderMxHeaderHtml(mx.cols, pack, ctx) + mRows + '</div>');
        }
        if (sec.head) parts.push(renderHead(sec.head));
      }
      var groups = sec.groups || [];
      for (var gi = 0; gi < groups.length; gi++) {
        var grp = groups[gi];
        var items = grp.items || [];
        if (grp.wrap === 'ci') {
          var ciBody = items.map(function (it) { return renderItem(it, pack, ctx); }).join('');
          parts.push('<div class="ci-grp">' + renderCiHeaderHtml(grp.hdr || {}, pack, ctx) + ciBody + '</div>');
        } else {
          if (grp.l) parts.push('<div class="r-grp">' + line(grp.l, ctx.rich, pack, ctx) + '</div>');
          for (var ii = 0; ii < items.length; ii++) {
            parts.push(renderItem(items[ii], pack, ctx));
          }
        }
      }
      parts.push('</section>');
      out.push(parts.join('\n'));
    }
    return out.join('\n');
  }

  function collectInlineBefore(pack) {
    var byIdx = Object.create(null);
    var keyNames = Object.create(null);
    function reg(ids, text) {
      if (!ids || text == null) return;
      for (var i = 0; i < ids.length; i++) {
        if (byIdx[ids[i]] === undefined) byIdx[ids[i]] = String(text);
      }
    }
    function regFields(fs) {
      if (!fs) return;
      for (var i = 0; i < fs.length; i++) {
        if (fs[i][2]) reg(fs[i][2], fs[i][1]);
      }
    }
    function regParas(ps) {
      if (!ps) return;
      for (var i = 0; i < ps.length; i++) {
        if (ps[i].e) reg(ps[i].e, ps[i].md);
      }
    }
    var pages = pack.pages || {};
    var slugs = Object.keys(pages);
    for (var ps = 0; ps < slugs.length; ps++) {
      var secs = pages[slugs[ps]].secs || [];
      for (var si = 0; si < secs.length; si++) {
        var groups = secs[si].groups || [];
        for (var gi = 0; gi < groups.length; gi++) {
          var items = groups[gi].items || [];
          for (var ii = 0; ii < items.length; ii++) {
            var it = items[ii];
            if (it.kind === 'sp-row') {
              var sides = [it.l, it.r];
              for (var sdi = 0; sdi < sides.length; sdi++) {
                var sd = sides[sdi];
                if (!sd) continue;
                if (sd.k && sd.nm && !keyNames[sd.k]) keyNames[sd.k] = stripTags(line(sd.nm, true));
                if (sd.e) reg(sd.e, sd.md);
              }
              continue;
            }
            if (it.key && it.id && it.id.nm && !keyNames[it.key]) {
              keyNames[it.key] = stripTags(line(it.id.nm, true));
            }
            if (it.body && it.body[1]) reg(it.body[1], it.body[0]);
            var mtxt = it.mtxt || [];
            for (var mt = 0; mt < mtxt.length; mt++) {
              if (mtxt[mt][1]) reg(mtxt[mt][1], mtxt[mt][0]);
            }
            var parts = it.parts || [];
            for (var pt = 0; pt < parts.length; pt++) {
              if (parts[pt][1]) reg(parts[pt][1], parts[pt][0]);
            }
            var subs = it.subs || [];
            for (var sb = 0; sb < subs.length; sb++) {
              var sub = subs[sb];
              if (sub.we) reg(sub.we, sub.wh);
              if (sub.e) reg(sub.e, sub.md);
              var sm = sub.mtxt || [];
              for (var smi = 0; smi < sm.length; smi++) {
                if (sm[smi][1]) reg(sm[smi][1], sm[smi][0]);
              }
            }
            var stList = it.st || [];
            for (var sti = 0; sti < stList.length; sti++) {
              var st = stList[sti];
              if ((st[0] === 'cost_md' || st[0] === 'attr') && st[2]) reg(st[2], st[1]);
            }
            if (it.src && it.src[1]) reg(it.src[1], it.src[0]);
            if (it.ef && it.ef[1]) reg(it.ef[1], it.ef[0]);
            regFields(it.f);
            regParas(it.p);
            if (it.au_box) {
              regFields(it.au_box.f);
              regParas(it.au_box.p);
            }
            var facts = it.facts || [];
            for (var fi = 0; fi < facts.length; fi++) {
              var dd = facts[fi][1];
              if (dd && dd.md != null && dd.e) reg(dd.e, dd.md);
            }
            var aus = it.au || [];
            for (var ai = 0; ai < aus.length; ai++) {
              var au = aus[ai];
              if (au.t && au.t.e) reg(au.t.e, au.t.t);
              if (au.tl && au.tl.e) reg(au.tl.e, au.tl.md);
              if (au.tg && au.tg.e && au.tg.items) reg(au.tg.e, au.tg.items.join('\\\\'));
              regFields(au.f);
              regParas(au.p);
            }
          }
        }
      }
    }
    return { before: byIdx, keyNames: keyNames };
  }

  function editMap(pack) {
    var recs = pack.recs || {};
    var rids = Object.keys(recs);
    var paths = pack.paths || [];
    var lbls = pack.lbls || [];
    var info = collectInlineBefore(pack);
    var eRaw = pack.e || [];
    var eOut = [];
    for (var i = 0; i < eRaw.length; i++) {
      var row = eRaw[i];
      var rid = typeof row[0] === 'number' ? rids[row[0]] : row[0];
      var path = typeof row[1] === 'number' ? paths[row[1]] : row[1];
      var before = row[2] === null ? (info.before[i] != null ? info.before[i] : '') : row[2];
      var lbl = row[3];
      if (typeof lbl === 'number') {
        var bare = rid.split('/').pop() || '';
        var nm = info.keyNames[bare] || '';
        lbl = nm ? (nm + ' · ' + lbls[lbl]) : lbls[lbl];
      }
      eOut[i] = [rid, path, before, lbl];
    }
    return { recs: recs, e: eOut };
  }

  function itemName(item) {
    if (item.kind === 'sp-row') {
      var parts = [];
      if (item.l && item.l.nm) parts.push(stripTags(line(item.l.nm, true)));
      if (item.r && item.r.nm) parts.push(stripTags(line(item.r.nm, true)));
      return parts.join(' ');
    }
    return stripTags(line((item.id && item.id.nm) || '', true));
  }

  function itemNames(item, pack) {
    if (item.kind === 'sp-row') {
      var parts = [];
      if (item.l && item.l.nm) {
        var ln = stripTags(line(item.l.nm, true)).trim();
        if (ln) parts.push(ln);
      }
      if (item.r && item.r.nm) {
        var rn = stripTags(line(item.r.nm, true)).trim();
        if (rn) parts.push(rn);
      }
      return parts;
    }
    var out = [];
    var nm = stripTags(line((item.id && item.id.nm) || '', true)).trim();
    if (nm) out.push(nm);
    var slots = item.slots || [];
    var plugs = (pack && pack.plugs) || [];
    for (var si = 0; si < slots.length; si++) {
      var sl = slots[si];
      if (!sl || !sl.p) continue;
      for (var pi = 0; pi < sl.p.length; pi++) {
        var pe = sl.p[pi];
        var pn = pe.length === 1 ? pe[0] : ((plugs[pe[0]] && plugs[pe[0]][0]) || '');
        if (pn) out.push(pn);
      }
    }
    return out;
  }

  function pushFieldsAndParas(parts, fs, ps) {
    var fl = fs || [];
    for (var i = 0; i < fl.length; i++) {
      parts.push(fl[i][0] + stripTags(line(fl[i][1], true)));
    }
    var pl = ps || [];
    for (var j = 0; j < pl.length; j++) {
      if (pl[j].tag) parts.push(stripTags(line(pl[j].tag, true)));
      parts.push(stripTags(line(pl[j].md, true)));
    }
  }

  function pushAuBoxText(parts, box) {
    if (!box) return;
    if (box.lbl) parts.push('小棒猪');
    var pills = box.pills || [];
    for (var i = 0; i < pills.length; i++) parts.push(stripTags(line(pills[i][0], true)));
    pushFieldsAndParas(parts, box.f, box.p);
  }

  function pushSubsText(parts, subs) {
    if (!subs) return;
    for (var i = 0; i < subs.length; i++) {
      var sub = subs[i];
      if (sub.dn) parts.push(sub.dn);
      if (sub.who) parts.push(sub.who);
      if (sub.wh) parts.push(stripTags(line(sub.wh, true)));
      if (sub.md) parts.push(stripTags(line(sub.md, true)));
      var mt = sub.mtxt || [];
      for (var j = 0; j < mt.length; j++) parts.push(stripTags(line(mt[j][0], true)));
    }
  }

  function itemSearchText(item, pack) {
    var parts = [];
    var kind = item.kind;
    if (kind === 'sp-row') {
      var sides = [item.l, item.r];
      for (var sdi = 0; sdi < sides.length; sdi++) {
        var sd = sides[sdi];
        if (!sd) continue;
        if (sd.nm) parts.push(stripTags(line(sd.nm, true)));
        if (sd.md) parts.push(stripTags(line(sd.md, true)));
      }
      return parts.join(' ').toLowerCase();
    }
    if (kind === 'mx-row') {
      if (item.id && item.id.nm) parts.push(stripTags(line(item.id.nm, true)));
      var cs = item.cells || [];
      for (var ci = 0; ci < cs.length; ci++) parts.push(stripTags(line(cs[ci][1], true)));
      return parts.join(' ').toLowerCase();
    }
    var rk = item.rank || {};
    if (rk.t) parts.push(rk.t + '#' + rk.n);
    else if (rk.n != null) parts.push(String(rk.n));
    var id = item.id || {};
    if (id.nm) parts.push(stripTags(line(id.nm, true)));
    var idSubs = id.subs || [];
    for (var isi = 0; isi < idSubs.length; isi++) parts.push(idSubs[isi]);
    if (id.piece) parts.push(id.piece);
    var mini = id.mini || [];
    for (var mi = 0; mi < mini.length; mi++) {
      parts.push(mini[mi].t != null ? mini[mi].t : (mini[mi].k + ' ' + mini[mi].v));
    }
    if (item.body) parts.push(stripTags(line(item.body[0], true)));
    var mem = item.mem || [];
    for (var mei = 0; mei < mem.length; mei++) parts.push(stripTags(line(mem[mei][1], true)));
    var mtxt = item.mtxt || [];
    for (var mti = 0; mti < mtxt.length; mti++) parts.push(stripTags(line(mtxt[mti][0], true)));
    if (item.perk) {
      var fix = item.perk.fix || [];
      for (var pfi = 0; pfi < fix.length; pfi++) parts.push(fix[pfi][1]);
      var pks = item.perk.picks || [];
      for (var pki = 0; pki < pks.length; pki++) {
        for (var pkj = 0; pkj < pks[pki].length; pkj++) parts.push(pks[pki][pkj][1]);
      }
    }
    var ptList = item.parts || [];
    for (var pti = 0; pti < ptList.length; pti++) parts.push(stripTags(line(ptList[pti][0], true)));
    if (item.cat) {
      if (item.cat[0]) parts.push(item.cat[0]);
      if (item.cat[1]) parts.push(item.cat[1]);
    }
    pushSubsText(parts, item.subs);
    var sts = item.st || [];
    for (var sti = 0; sti < sts.length; sti++) {
      var st = sts[sti];
      var sk = st[0];
      if (sk === 'cost_md') parts.push('费用 ' + stripTags(line(st[1], true)));
      else if (sk === 'cost') parts.push(st[1] + ' ' + st[2]);
      else if (sk === 'set') parts.push(String(st[1]));
      else if (sk === 'super') parts.push('T' + st[1] + ' 级超能');
      else if (sk === 'cd') parts.push('基础冷却 ' + st[1] + (st[2] != null ? ' [' + st[2] + ']' : '') + ' 秒');
      else if (sk === 'rec') parts.push('回复倍率 ' + st[1] + '×');
      else if (sk === 'attr') parts.push(stripTags(line(st[1], true)));
      else if (sk === 'slots') parts.push('碎片槽');
      else if (sk === 'stat') parts.push(st[1] + ' ' + (st[2] >= 0 ? '+' + st[2] : st[2]));
    }
    if (item.src && item.src[0]) parts.push(stripTags(line(item.src[0], true)));
    if (item.ef && item.ef[0]) parts.push(stripTags(line(item.ef[0], true)));
    pushFieldsAndParas(parts, item.f, item.p);
    pushAuBoxText(parts, item.au_box);

    var facts = item.facts || [];
    for (var fi = 0; fi < facts.length; fi++) {
      parts.push(facts[fi][0]);
      var dd = facts[fi][1];
      if (dd) parts.push(dd.md != null ? stripTags(line(dd.md, true)) : (dd.t || ''));
    }
    var plugs = pack.plugs || [];
    var slots = item.slots || [];
    for (var si = 0; si < slots.length; si++) {
      var sl = slots[si];
      if (sl.p) {
        for (var pi = 0; pi < sl.p.length; pi++) {
          var pe = sl.p[pi];
          parts.push(pe.length === 1 ? pe[0] : ((plugs[pe[0]] && plugs[pe[0]][0]) || ''));
        }
      } else if (sl.mw) {
        for (var wi = 0; wi < sl.mw.length; wi++) parts.push(sl.mw[wi][1]);
      }
    }
    var aus = item.au || [];
    for (var ai = 0; ai < aus.length; ai++) {
      var au = aus[ai];
      parts.push(au.l + (au.t ? au.t.t : ''));
      if (au.tl) parts.push(stripTags(line(au.tl.md, true)));
      if (au.tg && au.tg.items) {
        for (var ti = 0; ti < au.tg.items.length; ti++) parts.push(stripTags(line(au.tg.items[ti], true)));
      }
      pushFieldsAndParas(parts, au.f, au.p);
    }
    return parts.join(' ').toLowerCase();
  }

  var api = {
    INITIAL_BATCH: INITIAL_BATCH,
    inline: inline,
    line: line,
    prose: prose,
    stripTags: stripTags,
    itemNames: itemNames,
    itemSearchText: itemSearchText,
    renderItem: renderItem,
    renderPageHtml: renderPageHtml,
    editMap: editMap,
    active: false,
    ready: null,
    records: [],
    hydrateSection: function () {},
    hydrateAll: function () { return Promise.resolve(); },
    applyFilter: function () { return { hits: 0, total: 0, sectionVisible: [] }; }
  };

  function bootBrowser() {
    var main = document.querySelector('main[data-rec-pack]');
    if (!main) return;
    var packUrl = main.getAttribute('data-rec-pack');
    var packVer = main.getAttribute('data-rec-ver') || '';
    var pageSlug = main.getAttribute('data-rec-page') || '';
    var up = packUrl.replace(/assets\/rec\/.*$/, '');

    api.active = true;
    var pack = null;
    var page = null;
    var renderCtx = null;
    var secMeta = [];
    var records = [];
    var observer = null;
    var filterMode = false;
    var cachedEditMap = null;

    function materializeOne(rec) {
      if (rec.el) return rec.el;
      var tpl = document.createElement('template');
      tpl.innerHTML = renderItem(rec.item, pack, renderCtx);
      var node = tpl.content.firstElementChild;
      rec.el = node;
      if (filterMode && rec.matched === false) node.hidden = true;
      var grp = secMeta[rec.secIdx].groups[rec.grpIdx];
      var before = grp.endAnchor;
      for (var k = rec.itemIdx + 1; k < grp.recs.length; k++) {
        if (grp.recs[k].el) {
          before = grp.recs[k].el;
          break;
        }
      }
      grp.hostEl.insertBefore(node, before);
      return node;
    }

    function firstPendingGroup(sm) {
      for (var gi = 0; gi < sm.groups.length; gi++) {
        var list = sm.groups[gi].recs;
        for (var ii = 0; ii < list.length; ii++) {
          if (!list[ii].el) return sm.groups[gi];
        }
      }
      return null;
    }

    function clearSentinel(sm) {
      if (sm.sentinel && sm.sentinel.parentNode) {
        sm.sentinel.parentNode.removeChild(sm.sentinel);
      }
      sm.sentinel = null;
    }

    function hydrateSectionBatch(secIdx, limit) {
      var sm = secMeta[secIdx];
      if (!sm) return 0;
      var count = 0;
      for (var gi = 0; gi < sm.groups.length && count < limit; gi++) {
        var list = sm.groups[gi].recs;
        for (var ii = 0; ii < list.length && count < limit; ii++) {
          if (!list[ii].el) {
            materializeOne(list[ii]);
            count++;
          }
        }
      }
      return count;
    }

    function placeSentinels() {
      if (observer) observer.disconnect();
      if (filterMode) {
        for (var fi = 0; fi < secMeta.length; fi++) clearSentinel(secMeta[fi]);
        return;
      }
      var pendingSecs = [];
      for (var si = 0; si < secMeta.length; si++) {
        var sm = secMeta[si];
        var grp = firstPendingGroup(sm);
        if (!grp) {
          clearSentinel(sm);
        } else {
          pendingSecs.push({ si: si, sm: sm, grp: grp });
        }
      }
      if (!pendingSecs.length) return;
      if (typeof IntersectionObserver !== 'function') {
        hydrateAllSync();
        return;
      }
      if (!observer) {
        observer = new IntersectionObserver(function (entries) {
          if (filterMode) return;
          var triggered = [];
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].isIntersecting) {
              var idx = Number(entries[i].target.getAttribute('data-sec-idx'));
              if (!isNaN(idx) && triggered.indexOf(idx) < 0) triggered.push(idx);
            }
          }
          if (triggered.length) {
            var anchorEl = null;
            var anchorIdx = -1;
            var anchorTop = 0;
            for (var ai = 0; ai < secMeta.length; ai++) {
              var cand = secMeta[ai].el;
              if (cand.hidden) continue;
              var cr = cand.getBoundingClientRect();
              if (cr.bottom > 120) {
                anchorEl = cand;
                anchorIdx = ai;
                anchorTop = cr.top;
                break;
              }
            }
            var aboveAnchor = false;
            for (var j = 0; j < triggered.length; j++) {
              if (anchorIdx >= 0 && triggered[j] < anchorIdx) aboveAnchor = true;
              hydrateSectionBatch(triggered[j], SCROLL_BATCH);
            }
            if (aboveAnchor && anchorEl) {
              var delta = anchorEl.getBoundingClientRect().top - anchorTop;
              if (Math.abs(delta) > 1) {
                window.scrollTo({ top: window.scrollY + delta, behavior: 'instant' });
              }
            }
            placeSentinels();
          }
        }, { rootMargin: '600px 0px' });
      }
      for (var pi = 0; pi < pendingSecs.length; pi++) {
        var item = pendingSecs[pi];
        if (!item.sm.sentinel) {
          var s = document.createElement('div');
          s.className = 'rec-sentinel';
          s.setAttribute('aria-hidden', 'true');
          s.setAttribute('data-sec-idx', String(item.si));
          item.sm.sentinel = s;
        }
        item.grp.hostEl.insertBefore(item.sm.sentinel, item.grp.endAnchor);
        observer.observe(item.sm.sentinel);
      }
    }

    function hydrateBatch(limit) {
      var count = 0;
      for (var i = 0; i < records.length && count < limit; i++) {
        if (!records[i].el) {
          materializeOne(records[i]);
          count++;
        }
      }
      placeSentinels();
    }

    function hydrateSection(secId) {
      for (var si = 0; si < secMeta.length; si++) {
        if (secMeta[si].id !== secId) continue;
        var grps = secMeta[si].groups;
        for (var gi = 0; gi < grps.length; gi++) {
          var list = grps[gi].recs;
          for (var ii = 0; ii < list.length; ii++) {
            if (!list[ii].el) materializeOne(list[ii]);
          }
        }
        break;
      }
      placeSentinels();
    }

    function hydrateAllSync() {
      for (var i = 0; i < records.length; i++) {
        if (!records[i].el) materializeOne(records[i]);
      }
      placeSentinels();
    }

    function hasInitialFilter() {
      try {
        if (new URLSearchParams(location.search).get('q')) return true;
        var st = history.state;
        if (st && st.q) return true;
        if (st && st.facets) {
          var ks = Object.keys(st.facets);
          for (var i = 0; i < ks.length; i++) {
            if (st.facets[ks[i]] && st.facets[ks[i]].length) return true;
          }
        }
      } catch {}
      return false;
    }

    function applyFilter(matchFn, active) {
      filterMode = !!active;
      if (filterMode) placeSentinels();
      var hits = 0;
      var secVisible = [];
      for (var si = 0; si < secMeta.length; si++) {
        var sm = secMeta[si];
        var secHits = 0;
        for (var gi = 0; gi < sm.groups.length; gi++) {
          var grp = sm.groups[gi];
          var grpHits = 0;
          for (var ii = 0; ii < grp.recs.length; ii++) {
            var rec = grp.recs[ii];
            var ok = !filterMode || !!matchFn(rec, rec.idx);
            rec.matched = ok;
            if (ok) {
              grpHits++;
              secHits++;
              hits++;
              if (filterMode) {
                var el = materializeOne(rec);
                if (el.hidden) el.hidden = false;
              } else if (rec.el && rec.el.hidden) {
                rec.el.hidden = false;
              }
            } else if (rec.el && !rec.el.hidden) {
              rec.el.hidden = true;
            }
          }
          if (grp.labelEl) grp.labelEl.hidden = filterMode ? !grpHits : false;
          if (grp.wrapEl) grp.wrapEl.hidden = filterMode ? !grpHits : false;
        }
        var empty = sm.hasItems && filterMode && !secHits;
        sm.el.hidden = empty;
        secVisible[si] = !empty;
      }
      if (!filterMode) {
        var materialized = 0;
        for (var i = 0; i < records.length; i++) {
          if (records[i].el) materialized++;
        }
        if (materialized < INITIAL_BATCH) hydrateBatch(INITIAL_BATCH - materialized);
        else placeSentinels();
      }
      return { hits: hits, total: records.length, sectionVisible: secVisible };
    }

    api.hydrateSection = hydrateSection;
    api.hydrateAll = function () {
      return api.ready.then(function () {
        hydrateAllSync();
      });
    };
    api.applyFilter = applyFilter;
    api.editMap = function () {
      if (!pack) return null;
      if (!cachedEditMap) cachedEditMap = editMap(pack);
      return cachedEditMap;
    };

    var boot = window.starsideBoot;
    if (!boot || typeof boot.load !== 'function') {
      api.ready = Promise.reject(new Error('缺少 starsideBoot'));
      return;
    }

    api.ready = boot.load(packUrl, packVer).then(function (data) {
      pack = data;
      page = pack && pack.pages && pack.pages[pageSlug];
      if (!page) throw new Error('RecPack 缺少页面数据：' + pageSlug);
      renderCtx = {
        up: up,
        page: pageSlug,
        rich: page.rich !== false,
        eager: page.eager || 0,
        refs: 0
      };

      var bState = { prev: 0 };
      var frag = document.createDocumentFragment();
      var secs = page.secs || [];
      var globalIdx = 0;

      function pushGroup(secIdx, grpMetas, items, labelEl, wrapEl, hostEl, endAnchor) {
        var grpRecs = [];
        var grpIdx = grpMetas.length;
        var list = items || [];
        for (var ii = 0; ii < list.length; ii++) {
          var item = list[ii];
          var recObj = {
            idx: globalIdx++,
            secIdx: secIdx,
            grpIdx: grpIdx,
            itemIdx: ii,
            item: item,
            el: null,
            matched: true,
            name: itemName(item),
            names: itemNames(item, pack),
            text: itemSearchText(item, pack),
            attrs: item.attrs || {}
          };
          grpRecs.push(recObj);
          records.push(recObj);
        }
        grpMetas.push({ labelEl: labelEl, wrapEl: wrapEl, hostEl: hostEl, endAnchor: endAnchor, recs: grpRecs });
        return list.length;
      }

      var dataSecCount = secs.filter(function (s) { return !s.guide; }).length;
      for (var si = 0; si < secs.length; si++) {
        var sec = secs[si];
        var hasMx = !!(sec.mx && sec.mx.length);
        var hideTitle = !!(sec.guide || dataSecCount === 1);
        var secEl = document.createElement('section');
        secEl.className = 'block';
        secEl.id = sec.id;
        if (hideTitle && !sec.guide) {
          secEl.dataset.secTitle = stripTags(line(sec.t || '', renderCtx.rich, pack, renderCtx));
        }
        secEl.innerHTML = renderSectionHeaderHtml(sec, bState, renderCtx.rich, pack, renderCtx, !hasMx, hideTitle);

        var grpMetas = [];
        var secItemCount = 0;

        if (hasMx) {
          for (var mi = 0; mi < sec.mx.length; mi++) {
            var mx = sec.mx[mi];
            var mxEl = document.createElement('div');
            mxEl.className = 'mx';
            mxEl.innerHTML = renderMxHeaderHtml(mx.cols, pack, renderCtx);
            var mxEnd = document.createComment('');
            mxEl.appendChild(mxEnd);
            secEl.appendChild(mxEl);
            secItemCount += pushGroup(si, grpMetas, mx.rows, null, mxEl, mxEl, mxEnd);
          }
          if (sec.head) {
            var hTpl = document.createElement('template');
            hTpl.innerHTML = renderHead(sec.head);
            secEl.appendChild(hTpl.content);
          }
        }

        var groups = sec.groups || [];
        for (var gi = 0; gi < groups.length; gi++) {
          var grp = groups[gi];
          var labelEl = null;
          var wrapEl = null;
          var hostEl = secEl;
          if (grp.wrap === 'ci') {
            wrapEl = document.createElement('div');
            wrapEl.className = 'ci-grp';
            wrapEl.innerHTML = renderCiHeaderHtml(grp.hdr || {}, pack, renderCtx);
            secEl.appendChild(wrapEl);
            hostEl = wrapEl;
          } else if (grp.l) {
            labelEl = document.createElement('div');
            labelEl.className = 'r-grp';
            labelEl.innerHTML = line(grp.l, renderCtx.rich, pack, renderCtx);
            secEl.appendChild(labelEl);
          }
          var endAnchor = document.createComment('');
          hostEl.appendChild(endAnchor);
          secItemCount += pushGroup(si, grpMetas, grp.items, labelEl, wrapEl, hostEl, endAnchor);
        }
        secMeta.push({ id: sec.id, el: secEl, groups: grpMetas, hasItems: secItemCount > 0, sentinel: null });
        frag.appendChild(secEl);
      }

      api.records = records;
      main.appendChild(frag);

      if (!hasInitialFilter()) {
        hydrateBatch(INITIAL_BATCH);
        if (location.hash) {
          var targetId;
          try { targetId = decodeURIComponent(location.hash.slice(1)); } catch { targetId = location.hash.slice(1); }
          hydrateSection(targetId);
          if (!document.querySelector('.toolbar')) {
            var targetEl = document.getElementById(targetId);
            if (targetEl) targetEl.scrollIntoView({ behavior: 'instant' });
          }
        }
      }
      document.dispatchEvent(new Event('starside:recpack'));
      return api;
    }).catch(function (err) {
      console.error('RecPack 载入失败', err);
      var msg = document.createElement('p');
      msg.className = 'rest-wait';
      msg.setAttribute('role', 'alert');
      msg.textContent = '本页数据载入失败，请刷新重试。';
      main.appendChild(msg);
      document.dispatchEvent(new Event('starside:recpack'));
      throw err;
    });
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    window.starsideEngine = api;
    bootBrowser();
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
