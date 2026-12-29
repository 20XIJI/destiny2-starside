#!/usr/bin/env node
'use strict';

const cp = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_SITE_DIR = path.join(REPO_ROOT, 'site');
const VIEWPORT = { width: 1440, height: 900 };
const ALL_PROBES = ['notice-modal', 'sw-skew', 'weapons-pvp', 'calc-flow', 'poster-draft', 'deploy-dry-run'];

const MIME = {
  '.bin': 'application/octet-stream',
  '.css': 'text/css; charset=utf-8',
  '.gz': 'application/octet-stream',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

const SHARED_ESCALATE_RE =
  /^(?:site\/assets\/|site\/sw\.js$|tools\/(?:shell|markup|recpack|build|iconpacks|editorial|convert-[a-z0-9-]+|build-home|build-search|build-icon-packs)\.py$|tools\/verify_site\.cjs$)/;

const FILTER_EXEMPT_EMPTY_ROUTES = new Set([
  '/builds/index.html',
  '/builds/sets/index.html',
]);

function printHelp() {
  process.stdout.write(`Starside 0-token real-browser verification CLI (tools/verify_site.cjs)

Usage:
  node tools/verify_site.cjs [options]

Modes:
  --all                 Scan all discovered site/**/index.html routes + all 6 probes (default)
  --changed             Scan routes/probes affected by working-tree + staged changes
  --base <ref>          With --changed, also diff against <ref> (e.g. HEAD~1 or origin/main)
  --route <path>        Scan specific route(s), repeatable (e.g. /weapons/index.html)
  --probe <name|all>    Run stateful probe(s): ${ALL_PROBES.join(', ')}
  --doctor              Read-only environment check (site/, playwright-core, chromium, git)

Options:
  --site-dir <dir>      Serve static site from <dir> instead of ./site
  --concurrency <N>     Parallel browser tabs for route sweep (1..8, default 4)
  --json                Emit machine-readable JSON report to stdout
  -h, --help            Show this help

Examples:
  node tools/verify_site.cjs --doctor
  node tools/verify_site.cjs --changed
  node tools/verify_site.cjs --route /index.html --route /emblems/index.html
  node tools/verify_site.cjs --probe sw-skew --probe weapons-pvp
  node tools/verify_site.cjs --all --json

Exit codes:
  0  All requested checks passed
  1  One or more invariants/probes failed
  2  CLI usage error or missing playwright-core / site build
`);
}

function requireArgValue(argv, idx, flag) {
  const val = argv[idx];
  if (!val || val.startsWith('-')) {
    throw new Error(`${flag} requires a value`);
  }
  return val;
}

function parseArgs(argv) {
  const opts = {
    mode: '',
    base: '',
    routes: [],
    probes: [],
    siteDir: DEFAULT_SITE_DIR,
    concurrency: 4,
    json: false,
    doctor: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--all') {
      opts.mode = 'all';
    } else if (arg === '--changed') {
      opts.mode = 'changed';
    } else if (arg === '--doctor') {
      opts.doctor = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--base') {
      opts.base = requireArgValue(argv, ++i, '--base');
    } else if (arg === '--route') {
      const r = requireArgValue(argv, ++i, '--route');
      opts.routes.push(r.startsWith('/') ? r : `/${r}`);
    } else if (arg === '--probe') {
      const p = requireArgValue(argv, ++i, '--probe');
      if (p === 'all') {
        for (const name of ALL_PROBES) opts.probes.push(name);
      } else if (ALL_PROBES.includes(p)) {
        opts.probes.push(p);
      } else {
        throw new Error(`Unknown probe "${p}". Expected one of: all, ${ALL_PROBES.join(', ')}`);
      }
    } else if (arg === '--site-dir') {
      opts.siteDir = path.resolve(requireArgValue(argv, ++i, '--site-dir'));
    } else if (arg === '--concurrency') {
      const n = Number(requireArgValue(argv, ++i, '--concurrency'));
      if (!Number.isInteger(n) || n < 1 || n > 8) {
        throw new Error('--concurrency must be an integer between 1 and 8');
      }
      opts.concurrency = n;
    } else {
      throw new Error(`Unknown option: ${arg}. Run with --help for usage.`);
    }
  }
  if (opts.base && opts.mode === 'all') {
    throw new Error('--base cannot be combined with --all; use --changed --base <ref>');
  }
  if (opts.base && !opts.mode) {
    opts.mode = 'changed';
  }
  if (!opts.mode && !opts.doctor && opts.routes.length === 0 && opts.probes.length === 0) {
    opts.mode = 'all';
  }
  opts.routes = [...new Set(opts.routes)];
  opts.probes = [...new Set(opts.probes)];
  return opts;
}

function resolvePlaywrightCore() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_CORE_PATH) {
    candidates.push(process.env.PLAYWRIGHT_CORE_PATH);
  }
  try {
    candidates.push(require.resolve('playwright-core'));
  } catch {
    // Not in local node_modules; fall through to @playwright/cli lookup.
  }
  const which = cp.spawnSync('which', ['playwright-cli'], { encoding: 'utf8' });
  if (which.status === 0 && which.stdout.trim()) {
    let dir = path.dirname(fs.realpathSync(which.stdout.trim()));
    for (let depth = 0; depth < 6; depth++) {
      candidates.push(path.join(dir, 'node_modules', 'playwright-core'));
      candidates.push(path.join(dir, 'playwright-core'));
      dir = path.dirname(dir);
    }
  }
  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) {
      return { path: cand, mod: require(cand) };
    }
  }
  throw new Error(
    'Cannot locate playwright-core. Install @playwright/cli globally or set PLAYWRIGHT_CORE_PATH to a playwright-core module.',
  );
}

function resolveBrowserLaunch(playwright) {
  const candidates = [];
  if (process.env.PLAYWRIGHT_CHROME_PATH) {
    candidates.push(process.env.PLAYWRIGHT_CHROME_PATH);
  }
  const bundled = playwright.chromium.executablePath();
  if (bundled && fs.existsSync(bundled)) {
    return { detail: bundled, options: { headless: true } };
  }
  candidates.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  );
  for (const exe of candidates) {
    if (exe && fs.existsSync(exe)) {
      return { detail: exe, options: { headless: true, executablePath: exe } };
    }
  }
  throw new Error(
    `Cannot locate Chromium/Chrome binary (bundled ${bundled} missing). Install Google Chrome or set PLAYWRIGHT_CHROME_PATH.`,
  );
}

function discoverRoutes(siteDir) {
  const routes = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.') || ent.name === 'prototype') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile() && ent.name === 'index.html') {
        const rel = path.relative(siteDir, full).split(path.sep).join('/');
        routes.push(`/${rel}`);
      }
    }
  }
  walk(siteDir);
  return routes.sort((a, b) => a.localeCompare(b));
}

function gitChangedFiles(baseRef) {
  const files = new Set();
  const status = cp.spawnSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '-z'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  if (status.status !== 0) {
    throw new Error(`git status failed: ${status.stderr.trim()}`);
  }
  const entries = status.stdout.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    const p = entry.slice(3);
    if (p) files.add(p);
    if (entry[0] === 'R' || entry[0] === 'C' || entry[1] === 'R' || entry[1] === 'C') {
      i++;
    }
  }
  if (baseRef) {
    const diff = cp.spawnSync('git', ['-c', 'core.quotepath=false', 'diff', '--name-only', '-z', `${baseRef}..HEAD`], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    if (diff.status !== 0) {
      throw new Error(`git diff ${baseRef}..HEAD failed: ${diff.stderr.trim()}`);
    }
    for (const p of diff.stdout.split('\0')) {
      if (p) files.add(p);
    }
  }
  return [...files].sort((a, b) => a.localeCompare(b));
}

function selectChangedTargets(allRoutes, baseRef) {
  const changed = gitChangedFiles(baseRef);
  if (changed.length === 0) {
    return {
      escalated: false,
      changed,
      routes: ['/index.html'],
      probes: [],
    };
  }
  const routeSet = new Set(allRoutes);
  const routes = new Set(['/index.html']);
  const probes = new Set();
  let escalated = false;

  for (const file of changed) {
    if (SHARED_ESCALATE_RE.test(file)) {
      escalated = true;
    }
    if (file === 'site/sw.js') probes.add('sw-skew');
    if (file.startsWith('site/weapons/') || file === 'tools/build-weapons.py') probes.add('weapons-pvp');
    if (file.startsWith('site/calc/') || file === 'tools/build-calc.py') probes.add('calc-flow');
    if (file.startsWith('site/poster/') || file === 'tools/build-poster.py') probes.add('poster-draft');
    if (file === 'tools/deploy.py') probes.add('deploy-dry-run');

    if (file.startsWith('site/')) {
      const sub = file.slice('site/'.length);
      const parts = sub.split('/');
      for (let len = parts.length - 1; len >= 1; len--) {
        const cand = `/${parts.slice(0, len).join('/')}/index.html`;
        if (routeSet.has(cand)) routes.add(cand);
      }
      if (parts[0] === 'builds') {
        for (const r of ['/builds/index.html', '/builds/sets/index.html', '/builds/view/index.html', '/builds/new/index.html', '/builds/new/set/index.html']) {
          if (routeSet.has(r)) routes.add(r);
        }
      }
    }
    const refMatch = /^(?:references\/(?:docs|keys)\/|tools\/build-)([a-z0-9-]+)\.(?:md|py)$/.exec(file);
    if (refMatch) {
      const stem = refMatch[1];
      const nestedCands = [
        `/${stem}/index.html`,
        `/elements/${stem}/index.html`,
        `/raid-guides/${stem.replace(/^(?:raid|dungeon)-/, '')}/index.html`,
        `/boss-hp/${stem.replace(/^boss-hp-/, '')}/index.html`,
      ];
      for (const cand of nestedCands) {
        if (routeSet.has(cand)) routes.add(cand);
      }
    }
    if (file.startsWith('references/builds/')) {
      for (const r of ['/builds/index.html', '/builds/sets/index.html', '/builds/view/index.html']) {
        if (routeSet.has(r)) routes.add(r);
      }
    }
  }

  if (escalated) {
    return {
      escalated: true,
      changed,
      routes: allRoutes,
      probes: [...ALL_PROBES],
    };
  }
  return {
    escalated: false,
    changed,
    routes: [...routes].sort((a, b) => a.localeCompare(b)),
    probes: [...probes].sort((a, b) => a.localeCompare(b)),
  };
}

function loadPinyinDict(siteDir) {
  const p = path.join(siteDir, 'assets', 'pinyin-dict.json.gz');
  if (!fs.existsSync(p)) return { dict: {}, items: new Set() };
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
  return {
    dict: data && data.d ? data.d : {},
    items: new Set(Array.isArray(data && data.w) ? data.w : []),
  };
}

function loadNoticeId(siteDir) {
  const p = path.join(siteDir, 'index.html');
  if (!fs.existsSync(p)) return '';
  const m = /id="recent-updates"[^>]*data-nid="([^"]+)"/.exec(fs.readFileSync(p, 'utf8'));
  return m ? m[1] : '';
}

function loadFirstBuildId(siteDir) {
  const p = path.join(siteDir, 'builds', 'catalog.json.gz');
  if (!fs.existsSync(p)) return '';
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
  const builds = Array.isArray(data && data.builds) ? data.builds : [];
  const solo = builds.find((b) => b && b.id && !b.set);
  return (solo && solo.id) || (builds[0] && builds[0].id) || '';
}

function toPinyinInitials(text, dict) {
  let out = '';
  for (const ch of text) {
    const entry = dict[ch];
    if (entry) {
      out += entry.split(',')[0][0];
    }
    if (out.length >= 4) break;
  }
  return out;
}

function createStaticServer(siteDir) {
  const overrides = new Map();
  const requestLog = [];
  const rotationStubs = {
    '/rotation/stats.json': JSON.stringify({ today: 12, total: 3456 }),
    '/rotation/likes.json': JSON.stringify({}),
    '/rotation/eververse.json': JSON.stringify({
      updatedAt: '2026-12-16T00:00:00Z',
      cycleStart: '2026-12-15T17:00:00Z',
      resetAt: '2099-12-08T17:00:00Z',
      items: [
        { hash: '1000000001', name: '测试光尘皮肤', type: '武器皮肤', tier: 'exotic', group: '主要光尘优惠', cost: 1200, currency: 'dust', icon: '../assets/icons/dust.webp' },
        { hash: '1000000002', name: '测试银币新品', type: '动作', tier: 'exotic', group: '银币新品', cost: 500, currency: 'silver', icon: '../assets/icons/silver.webp' },
      ],
      ada: {
        cycleStart: '2026-12-15T17:00:00Z',
        resetAt: '2099-12-08T17:00:00Z',
        items: [
          { hash: '1000000003', name: '测试着色器', type: '着色器', tier: 'legendary', cost: 10000, currency: 'glimmer', icon: '../assets/icons/glimmer.webp' },
        ],
      },
    }),
    '/rotation/xur.json': JSON.stringify({
      updatedAt: '2026-12-16T00:00:00Z',
      cycleStart: '2026-12-11T17:00:00Z',
      resetAt: '2099-12-01T17:00:00Z',
      location: '高塔 · 集市',
      items: [
        { hash: '1667080810', name: '星界夜鹰', group: '异域护甲', tier: '异域', cls: '猎人', type: '头盔', cost: { n: 41 }, icon: '../assets/icons/coin.webp' },
      ],
    }),
    '/rotation/activities.json': JSON.stringify({
      updatedAt: '2026-12-16T01:05:00Z',
      cycleStart: '2026-12-15T17:00:00Z',
      resetAt: '2099-12-22T17:00:00Z',
      pantheon: [
        { mode: '重演', modeEn: 'REPRISE', name: '行星核心·阿尔戈斯', enName: 'Argos' },
        { mode: '安可', modeEn: 'ENCORE', name: '凯尔的祸根·暴动首领', enName: 'Insurrection Prime' },
      ],
      alerts: [
        {
          kind: '宗师',
          kindEn: 'GRANDMASTER',
          name: '无光牢笼',
          enName: 'The Sunless Cell',
          weapons: [
            { hash: '189854537', name: '急锋', enName: 'The Slammer', type: '刀剑', gearTier: 5, damage: '冰影', ammo: '重武器弹药', pool: '专注奖励', icon: '' },
          ],
        },
      ],
      zavala: { hash: '4049127142', name: '重现记忆', enName: 'Returned Memory', type: '手枪', gearTier: 5, damage: '烈日', ammo: '特殊弹药', pool: '萨瓦拉周常', icon: '' },
      modifiers: {
        surges: [{ hash: '3196075844', name: '虚空激涌', icon: '' }],
        overcharges: [{ hash: '2626834038', name: '过充融合步枪', icon: '' }],
      },
    }),
  };

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    let pathname = '/';
    try {
      pathname = decodeURIComponent(urlObj.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    requestLog.push(`${req.method} ${urlObj.pathname}${urlObj.search}`);

    if (overrides.has(pathname)) {
      const ov = overrides.get(pathname);
      res.writeHead(ov.status || 200, {
        'Content-Type': ov.contentType || MIME[path.extname(pathname)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(ov.body);
      return;
    }

    const normalized = path.posix.normalize(pathname);
    if (!normalized.startsWith('/') || normalized.includes('..')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    if (Object.prototype.hasOwnProperty.call(rotationStubs, normalized)) {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(rotationStubs[normalized]);
      return;
    }
    const rel = normalized.slice(1);
    const full = path.join(siteDir, rel);
    const inside = full === siteDir || full.startsWith(siteDir + path.sep);
    if (inside && fs.existsSync(full) && fs.statSync(full).isFile()) {
      const ext = path.extname(full);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(full).pipe(res);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Not Found: ${normalized}`);
  });

  return {
    overrides,
    requestLog,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : 0);
        });
      });
    },
    stop() {
      return new Promise((resolve) => {
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
        server.close(() => resolve());
      });
    },
  };
}

async function attachExternalStubs(context) {
  await context.route('https://*.service.tcloudbase.com/api*', async (route) => {
    const url = route.request().url();
    if (url.includes('a=stats')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"today":12,"total":3456}' });
    } else if (url.includes('a=likes')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    } else {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":1}' });
    }
  });
  await context.route('https://*.tcloudbasegateway.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":1}' });
  });
  await context.route('https://api.destinyitemmanager.com/**', async (route) => {
    await route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"offline"}' });
  });
}

async function waitPageReady(page, route) {
  await page.evaluate(async () => {
    if (window.starsideEngine && window.starsideEngine.ready) {
      await window.starsideEngine.ready;
    }
    if (window.starsideFormReady) {
      await window.starsideFormReady;
    }
  });
  if (route === '/weapons/index.html') {
    await page.waitForSelector('[data-act="open"]', { timeout: 10000 });
  } else if (route === '/calc/index.html') {
    await page.waitForSelector('#calc-sources .calc-card[data-id]', {
      timeout: 10000,
    });
  } else if (route === '/emblems/index.html') {
    await page.waitForSelector('#em-grid .em-card', { timeout: 10000 });
  } else if (route === '/patches/index.html') {
    await page.waitForSelector('#pt-list .pt-item', { timeout: 10000 });
  } else if (route === '/tier/index.html') {
    await page.waitForSelector('[data-r="grid"] .tile', { timeout: 10000 });
  } else if (route === '/poster/index.html') {
    await page.waitForFunction(() => {
      const ws = document.getElementById('poster-workspace');
      return Boolean(ws && ws.inert === false && document.querySelector('#ps-stage article.ps-card'));
    }, null, { timeout: 10000 });
  } else if (route === '/builds/index.html' || route === '/builds/sets/index.html') {
    await page.waitForSelector('ul.entries li:not([hidden]) a.entry', { timeout: 10000 });
  } else if (route === '/builds/view/index.html') {
    await page.waitForSelector('article.build, .build-head, .sheet, main h1', { timeout: 10000 });
  }
}

async function checkGeometryAndMedia(page) {
  return page.evaluate(async () => {
    const issues = [];
    const docEl = document.documentElement;
    if (docEl.scrollWidth > window.innerWidth + 1) {
      issues.push(`horizontal overflow: scrollWidth=${docEl.scrollWidth} > innerWidth=${window.innerWidth}`);
    }
    for (const sel of ['.site-head', 'main']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.left < -2 || r.right > window.innerWidth + 2)) {
        issues.push(`${sel} outside viewport: left=${Math.round(r.left)} right=${Math.round(r.right)}`);
      }
    }
    const imgs = [...document.querySelectorAll('img')];
    const aboveFold = [];
    for (const img of imgs) {
      if (img.closest('dialog:not([open]), [hidden]')) continue;
      if (img.src && /^https?:\/\//i.test(img.src) && !img.src.startsWith(location.origin)) continue;
      const st = getComputedStyle(img);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
      const r = img.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      aboveFold.push(img);
    }
    const pending = aboveFold.filter((i) => !i.complete);
    if (pending.length > 0) {
      await Promise.all(
        pending.map(
          (i) =>
            new Promise((resolve) => {
              const t = setTimeout(resolve, 2500);
              i.addEventListener('load', () => { clearTimeout(t); resolve(); }, { once: true });
              i.addEventListener('error', () => { clearTimeout(t); resolve(); }, { once: true });
            }),
        ),
      );
    }
    for (const img of aboveFold) {
      if (!img.complete || img.naturalWidth === 0) {
        issues.push(`broken above-fold img: ${img.getAttribute('src') || '(no src)'}`);
      }
    }
    return issues;
  });
}

async function checkAlignment(page) {
  return page.evaluate(() => {
    const issues = [];
    const normAlign = (a) => {
      if (!a || a === 'start' || a === '-webkit-auto') return 'left';
      if (a === 'end') return 'right';
      return a;
    };
    const isVis = (el) => {
      if (!el || el.closest('[hidden], dialog:not([open]), .off-screen')) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };
    const expandTable = (rows) => {
      const grid = [];
      rows.forEach((tr, r) => {
        if (!grid[r]) grid[r] = [];
        let c = 0;
        for (const cell of tr.children) {
          if (cell.tagName !== 'TH' && cell.tagName !== 'TD') continue;
          while (grid[r][c]) c++;
          const cs = cell.colSpan || 1;
          const rs = cell.rowSpan || 1;
          for (let dr = 0; dr < rs; dr++) {
            if (!grid[r + dr]) grid[r + dr] = [];
            for (let dc = 0; dc < cs; dc++) {
              grid[r + dr][c + dc] = { cell, cs, rs, isOrigin: dr === 0 && dc === 0 };
            }
          }
          c += cs;
        }
      });
      return grid;
    };

    for (const [ti, tbl] of [...document.querySelectorAll('table')].entries()) {
      if (!isVis(tbl)) continue;
      const thead = tbl.querySelector(':scope > thead');
      if (!thead || getComputedStyle(thead).display === 'none') continue;
      const thRows = [...thead.querySelectorAll(':scope > tr')].filter(isVis);
      if (thRows.length === 0) continue;
      const hGrid = expandTable(thRows);
      const hdr = hGrid[hGrid.length - 1] || [];
      const bRows = [...tbl.querySelectorAll(':scope > tbody > tr')].filter((tr) => isVis(tr) && !tr.classList.contains('lane'));
      if (bRows.length === 0) continue;
      const bGrid = expandTable(bRows);
      for (let c = 0; c < hdr.length; c++) {
        const h = hdr[c];
        if (!h || h.cs > 1) continue;
        const thAlign = normAlign(getComputedStyle(h.cell).textAlign);
        for (let r = 0; r < bGrid.length; r++) {
          const slot = bGrid[r] && bGrid[r][c];
          if (!slot || !slot.isOrigin || slot.cs > 1) continue;
          if (slot.cell.classList.contains('na')) continue;
          const txt = (slot.cell.textContent || '').trim();
          if (!txt || txt === '—' || txt === '-') continue;
          const tdAlign = normAlign(getComputedStyle(slot.cell).textAlign);
          if (tdAlign !== thAlign) {
            const label = (h.cell.textContent || '').trim().slice(0, 16);
            issues.push(`table#${ti + 1} col#${c + 1} "${label}" text-align mismatch: th=${thAlign} vs td=${tdAlign} ("${txt.slice(0, 14)}")`);
            break;
          }
        }
      }
    }

    const checkTrackSpread = (label, nodes, edge = 'left', tol = 1.0) => {
      if (nodes.length < 2) return;
      const vals = nodes.map((el) => {
        const r = el.getBoundingClientRect();
        return edge === 'right' ? r.right : r.left;
      });
      const spread = Math.max(...vals) - Math.min(...vals);
      if (spread > tol) {
        issues.push(`track jitter ${label}: ${edge} spread=${spread.toFixed(1)}px (>${tol}px)`);
      }
    };

    const checkRowNoOverlap = (label, rowKids, tol = 0.5) => {
      for (let i = 1; i < rowKids.length; i++) {
        const prev = rowKids[i - 1].getBoundingClientRect();
        const cur = rowKids[i].getBoundingClientRect();
        if (Math.min(prev.bottom, cur.bottom) - Math.max(prev.top, cur.top) <= 0.5) continue;
        const gap = cur.left - prev.right;
        if (gap < -tol) {
          issues.push(`column overlap ${label}: gap=${gap.toFixed(1)}px`);
          return;
        }
      }
    };

    const ptNodes = [...document.querySelectorAll('.pt-node-hd')].filter(isVis);
    if (ptNodes.length >= 2) {
      for (const [sel, edge] of [['.pt-ver', 'left'], ['.pt-date', 'left'], ['.pt-status', 'left'], ['.pt-src-link', 'right']]) {
        checkTrackSpread(`.pt-node-hd ${sel}`, ptNodes.map((n) => n.querySelector(sel)).filter((el) => el && isVis(el)), edge);
      }
      for (const [ni, node] of ptNodes.entries()) {
        checkRowNoOverlap(`.pt-node-hd#${ni + 1}`, [...node.children].filter(isVis));
      }
    }
    const ptCnts = [...document.querySelectorAll('.pt-grp-hd .pt-grp-cnt')].filter(isVis);
    if (ptCnts.length >= 2) {
      checkTrackSpread('.pt-grp-hd .pt-grp-cnt', ptCnts, 'right');
    }

    for (const [si, st] of [...document.querySelectorAll('.entry .set-stages')].entries()) {
      if (!isVis(st)) continue;
      const rows = [...st.querySelectorAll(':scope > .st-row')].filter(isVis);
      if (rows.length === 0) continue;
      for (const [ri, row] of rows.entries()) {
        checkRowNoOverlap(`.set-stages#${si + 1} row#${ri + 1}`, [...row.children].filter(isVis));
      }
      if (rows.length < 2) continue;
      for (const sel of ['img', '.st-nm', '.st-role', '.st-gear']) {
        checkTrackSpread(`.set-stages#${si + 1} ${sel}`, rows.map((r) => r.querySelector(`:scope > ${sel}`)).filter((el) => el && isVis(el)));
      }
    }

    for (const [bi, board] of [...document.querySelectorAll('.cyc-board')].entries()) {
      if (!isVis(board)) continue;
      const rows = [...board.querySelectorAll('.cyc-row')].filter(isVis);
      if (rows.length < 2) continue;
      const kids = rows.map((r) => [...r.children].filter(isVis));
      const len = kids[0].length;
      if (len >= 2 && kids.every((k) => k.length === len)) {
        for (let c = 0; c < len; c++) {
          checkTrackSpread(`.cyc-board#${bi + 1} col#${c + 1}`, kids.map((k) => k[c]));
        }
        for (const [ri, rowKids] of kids.entries()) {
          checkRowNoOverlap(`.cyc-board#${bi + 1} row#${ri + 1}`, rowKids);
        }
      }
    }

    for (const t of document.querySelectorAll('svg text')) {
      if (!isVis(t)) continue;
      const db = getComputedStyle(t).dominantBaseline;
      if (db === 'middle') {
        issues.push(`svg text uses dominant-baseline=middle ("${(t.textContent || '').trim().slice(0, 16)}")`);
        break;
      }
    }

    return issues;
  });
}

async function checkSearchAndPinyin(page, route, pinyinData) {
  const { dict: pinyinDict, items: pinyinItems } = pinyinData;
  const info = await page.evaluate(() => {
    const selectors = [
      '.hero-search input[role="combobox"]',
      '.tool-search-wrap .tool-search',
      '.toolbar .tool-search',
      '#em-search',
      '#calc-search',
      '#pt-search',
      '.wpn-input',
      '.tool-search.in',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el || el.closest('[hidden], dialog:not([open])')) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return { sel };
      }
    }
    return null;
  });
  if (!info) return { checked: false, issues: [] };

  const issues = [];
  let query = '';
  let queryKind = 'pinyin';
  let expectedKind = 'count';

  if (route === '/index.html') {
    query = 'kwtj';
    expectedKind = 'hero';
  } else {
    const candidates = await page.evaluate((rt) => {
      const out = [];
      const push = (s) => {
        const v = String(s || '').trim();
        if (v && /[\u4e00-\u9fff]{2,}/.test(v)) out.push(v);
      };
      const collectSels = (sels, max = 24) => {
        for (const s of sels) {
          for (const el of document.querySelectorAll(s)) {
            if (out.length >= max) return;
            if (el.closest('[hidden], dialog:not([open])')) continue;
            const st = getComputedStyle(el);
            if (st.display === 'none') continue;
            push(el.textContent);
          }
        }
      };
      if (rt === '/weapons/index.html') {
        collectSels(['.wpn-card .wpn-name', '[data-act="open"] b', '[data-act="open"]'], 8);
        return { directPinyin: true, list: out };
      }
      if (rt === '/calc/index.html') {
        collectSels(['#calc-sources .calc-card .calc-name', '#calc-sources .calc-card[data-id]'], 8);
        return { directPinyin: true, list: out };
      }
      if (rt === '/emblems/index.html') {
        collectSels(['#em-grid .em-zh'], 8);
        return { directPinyin: true, list: out };
      }
      if (rt === '/patches/index.html') {
        collectSels(['#pt-list .pt-item-nm'], 8);
        return { directPinyin: true, list: out };
      }
      if (rt === '/tier/index.html') {
        collectSels(['[data-r="grid"] .tile .tile-n', '[data-r="grid"] .tile'], 8);
        return { directPinyin: true, list: out };
      }
      if (rt === '/builds/index.html' || rt === '/builds/sets/index.html') {
        for (const li of document.querySelectorAll('ul.entries li:not([hidden])')) {
          const q = li.getAttribute('data-q') || '';
          for (const part of q.split('\t')) push(part);
          if (out.length >= 30) break;
        }
        collectSels(['ul.entries li:not([hidden]) h3', 'ul.entries li:not([hidden]) .entry-t'], 36);
        return { directPinyin: false, list: out };
      }
      if (window.starsideEngine && Array.isArray(window.starsideEngine.records)) {
        for (const rec of window.starsideEngine.records) {
          push(rec && rec.name);
          if (Array.isArray(rec && rec.names)) {
            for (const n of rec.names) push(n);
          }
          if (out.length >= 40) break;
        }
        return { directPinyin: false, list: out };
      }
      for (const el of document.querySelectorAll('[data-q]')) {
        if (el.closest('[hidden]')) continue;
        for (const part of (el.getAttribute('data-q') || '').split('\t')) push(part);
        if (out.length >= 30) break;
      }
      collectSels([
        '.set:not([hidden]) h3',
        '.mod:not([hidden]) h4',
        '.mod:not([hidden]) h3',
        '.r-nm',
        'th[scope="row"]',
        '.ch-row h3',
        '.ch-row h4',
        '.ch-row',
        '.gen tbody tr:not(.lane) td:first-child',
      ], 48);
      return { directPinyin: false, list: out };
    }, route);

    const directCjk = (s) => {
      const m = /[\u4e00-\u9fff]{2,6}/.exec(s);
      return m ? m[0] : '';
    };
    if (candidates.directPinyin) {
      for (const raw of candidates.list) {
        const py = toPinyinInitials(directCjk(raw), pinyinDict);
        if (py.length >= 2) { query = py; break; }
      }
    } else {
      for (const raw of candidates.list) {
        const cleaned = raw.replace(/（[^（）]*）$/, '').trim();
        if (pinyinItems.has(raw) || pinyinItems.has(cleaned)) {
          const py = toPinyinInitials(directCjk(cleaned), pinyinDict);
          if (py.length >= 2) { query = py; queryKind = 'pinyin'; break; }
        }
      }
      if (!query) {
        for (const raw of candidates.list) {
          const cjk = directCjk(raw);
          if (cjk.length >= 2) { query = cjk; queryKind = 'text'; break; }
        }
      }
    }
    if (!query) {
      return { checked: false, issues: [`visible search input on ${route} yielded 0 searchable candidates`] };
    }
  }

  const input = page.locator(info.sel).first();
  await input.click();
  await input.fill(query);
  if (queryKind === 'pinyin') {
    const pyLoaded = await page
      .waitForFunction(() => Boolean(window.starsidePy), null, { timeout: 6000 })
      .then(() => true)
      .catch(() => false);
    if (!pyLoaded) {
      issues.push(`pinyin-match.js failed to load (window.starsidePy missing) on ${route}`);
    }
  }
  await page.waitForTimeout(260);

  if (expectedKind === 'hero') {
    const hitCount = await page.locator('#hero-hits a.hit').count();
    if (hitCount <= 0) {
      issues.push(`pinyin search "${query}" returned 0 hits on ${route}`);
    }
    const hoverIssues = await checkHeroHoverKeyboardMutex(page);
    issues.push(...hoverIssues);
    await input.fill('');
    await page.keyboard.press('Escape');
  } else {
    const res = await page.evaluate((rt) => {
      if (rt === '/emblems/index.html') {
        const txt = (document.getElementById('em-count')?.textContent || '').trim();
        const m = /^(\d+)\s*\/\s*(\d+)/.exec(txt);
        return { matched: m ? Number(m[1]) : document.querySelectorAll('#em-grid .em-card').length, label: txt };
      }
      if (rt === '/weapons/index.html') {
        const txt = (document.querySelector('.wpn-count')?.textContent || '').trim();
        const m = /(\d+)/.exec(txt);
        return { matched: m ? Number(m[1]) : document.querySelectorAll('[data-act="open"]').length, label: txt };
      }
      if (rt === '/calc/index.html') {
        const vis = [...document.querySelectorAll('#calc-sources [data-id], #calc-sources .calc-card, #calc-sources button')].filter(
          (el) => !el.hidden && getComputedStyle(el).display !== 'none',
        ).length;
        return { matched: vis, label: `visible=${vis}` };
      }
      if (rt === '/tier/index.html') {
        const vis = document.querySelectorAll('[data-r="grid"] .tile').length;
        return { matched: vis, label: `tiles=${vis}` };
      }
      if (rt === '/patches/index.html') {
        const vis = document.querySelectorAll('#pt-list .pt-item').length;
        return { matched: vis, label: `items=${vis}` };
      }
      const countEl = document.querySelector('.tool-search-wrap .tool-count, .toolbar .tool-count');
      const txt = (countEl?.textContent || '').trim();
      const m = /^(\d+)\s*\/\s*(\d+)/.exec(txt);
      if (m) return { matched: Number(m[1]), label: txt };
      const visEntries = document.querySelectorAll('ul.entries li:not([hidden])').length;
      if (visEntries > 0) return { matched: visEntries, label: `entries=${visEntries}` };
      return { matched: 0, label: txt || 'unreadable .tool-count' };
    }, route);
    if (res.matched <= 0) {
      issues.push(`${queryKind} search "${query}" on ${route} returned 0 matches (${res.label})`);
    }
    await input.fill('');
    await page.waitForTimeout(160);
  }

  return { checked: true, issues };
}

async function checkHeroHoverKeyboardMutex(page) {
  const issues = [];
  const specExcludesHits = await page.evaluate(() => {
    const el = document.querySelector('script[type="speculationrules"]');
    if (!el) return true;
    const raw = el.textContent || '';
    return raw.includes('.hits a');
  });
  if (!specExcludesHits) {
    issues.push('speculationrules does not exclude .hits a');
  }
  const boxes = await page.evaluate(() => {
    const hits = [...document.querySelectorAll('#hero-hits a.hit')].slice(0, 4);
    return hits.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
  });
  if (boxes.length < 2) return issues;
  await page.waitForTimeout(220);
  const widthBefore = await page.evaluate(() => document.querySelector('.hero-panel')?.getBoundingClientRect().width || 0);
  for (let i = 0; i < boxes.length; i++) {
    await page.mouse.move(boxes[i].x, boxes[i].y);
    await page.keyboard.press(i % 2 === 0 ? 'ArrowDown' : 'ArrowUp');
    const selected = await page.evaluate(() => document.querySelectorAll('#hero-hits a.hit[aria-selected="true"]').length);
    if (selected > 1) {
      issues.push(`hero search highlight collision: ${selected} rows have aria-selected="true"`);
      break;
    }
  }
  const widthAfter = await page.evaluate(() => document.querySelector('.hero-panel')?.getBoundingClientRect().width || 0);
  if (Math.abs(widthAfter - widthBefore) > 1) {
    issues.push(`hero panel width jitter during hover/keyboard: ${widthBefore} -> ${widthAfter}`);
  }
  return issues;
}

async function checkStaticFilters(page, route) {
  if (FILTER_EXEMPT_EMPTY_ROUTES.has(route)) return { checked: false, issues: [] };
  const groupSel = await page.evaluate(() => {
    const candidates = [
      { sel: '.em-cat-btn[data-cat]', reset: '#em-bar-reset', countSel: '#em-count' },
      { sel: '.pt-cat-btn[data-kind]', reset: '', countSel: '' },
      { sel: '.cat-pills button.toggle', reset: '', countSel: '' },
      { sel: '.dps-filters button.toggle', reset: '', countSel: '' },
    ];
    for (const c of candidates) {
      if (document.querySelectorAll(c.sel).length >= 2) return c;
    }
    return null;
  });
  if (!groupSel) return { checked: false, issues: [] };

  const issues = [];
  const totalBtns = await page.locator(groupSel.sel).count();
  const limit = Math.min(totalBtns, 3);
  for (let idx = 1; idx < limit; idx++) {
    const btn = page.locator(groupSel.sel).nth(idx);
    const label = ((await btn.textContent()) || '').trim();
    await btn.click();
    await page.waitForTimeout(80);
    const ok = await page.evaluate((rt) => {
      if (rt === '/emblems/index.html') {
        const m = /^(\d+)/.exec((document.getElementById('em-count')?.textContent || '').trim());
        return m ? Number(m[1]) > 0 : document.querySelectorAll('#em-grid .em-card').length > 0;
      }
      if (rt === '/patches/index.html') {
        return document.querySelectorAll('#pt-list .pt-item').length > 0;
      }
      if (rt === '/tier/index.html') {
        return document.querySelectorAll('[data-r="grid"] .tile').length > 0;
      }
      if (rt === '/dps-ranking/index.html') {
        return document.querySelectorAll('main tbody tr:not([hidden]), main .rk-row:not([hidden])').length > 0;
      }
      return true;
    }, route);
    if (!ok) {
      issues.push(`filter button "${label}" produced 0 visible items on ${route}`);
    }
    if (groupSel.reset) {
      await page.locator(groupSel.reset).click();
    } else {
      await btn.click();
    }
  }
  return { checked: true, issues };
}

async function verifyDialogDragGuard(page, dialogSel, label) {
  const issues = [];
  const rect = await page.evaluate((sel) => {
    const dlg = document.querySelector(sel);
    if (!dlg || !dlg.open) return null;
    const r = dlg.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }, dialogSel);
  if (!rect || rect.width <= 0) {
    return [`${label}: dialog ${dialogSel} failed to open`];
  }
  const insideX = rect.left + Math.min(rect.width / 2, 40);
  const insideY = rect.top + Math.min(rect.height / 2, 40);
  const outsideX = rect.left > 20 ? 8 : Math.min(VIEWPORT.width - 8, rect.right + 20);
  const outsideY = rect.top > 20 ? 8 : Math.min(VIEWPORT.height - 8, rect.bottom + 20);

  await page.mouse.move(insideX, insideY);
  await page.mouse.down();
  await page.mouse.move(outsideX, outsideY, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(80);

  const stillOpen = await page.evaluate((sel) => Boolean(document.querySelector(sel)?.open), dialogSel);
  if (!stillOpen) {
    issues.push(`${label}: dialog ${dialogSel} closed on inside-to-outside drag (missing pointerdown guard)`);
    return issues;
  }

  await page.mouse.move(outsideX, outsideY);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(80);

  const closedByBackdrop = await page.evaluate((sel) => !document.querySelector(sel)?.open, dialogSel);
  if (!closedByBackdrop) {
    issues.push(`${label}: dialog ${dialogSel} did not close on outside backdrop click`);
    const closeBtn = page.locator(`${dialogSel} .ss-notice-ok, ${dialogSel} [data-act="close"], ${dialogSel} #em-dlg-close, ${dialogSel} button[type="button"]`).first();
    if (await closeBtn.count()) await closeBtn.click().catch(() => {});
  }
  return issues;
}

async function checkRouteDialogs(page, route) {
  const triggers = {
    '/emblems/index.html': { click: '#em-grid .em-card .em-banner', dialog: 'dialog#em-dlg' },
    '/builds/new/index.html': { click: '#open-import', dialog: 'dialog#imp-dlg' },
    '/calc/index.html': { click: '#calc-sources [data-info]', dialog: 'dialog#calc-dialog' },
  };
  const cfg = triggers[route];
  if (!cfg) return { checked: false, issues: [] };
  const trig = page.locator(cfg.click).first();
  if ((await trig.count()) === 0) {
    return { checked: false, issues: [`${route}: configured dialog trigger ${cfg.click} not found`] };
  }
  await trig.click();
  await page.waitForSelector(`${cfg.dialog}[open]`, { timeout: 5000 });
  const issues = await verifyDialogDragGuard(page, cfg.dialog, route);
  return { checked: true, issues };
}

async function checkSetHeader(page, published) {
  await page.waitForSelector('.build-head .core-mosaic', { timeout: 5000 });
  return page.evaluate((published) => {
    const issues = [];
    const mosaic = document.querySelector('.build-head .core-mosaic');
    const tiles = [...mosaic.querySelectorAll('img')];
    if (mosaic.offsetWidth !== 96 || mosaic.offsetHeight !== 96 || tiles.length < 2 ||
        tiles.some((img) => img.offsetWidth !== 45 || img.offsetHeight !== 45)) {
      issues.push('collection core should show 45px square tiles inside a 96px square');
    }
    if (published) {
      const node = mosaic.closest('.node');
      const frame = getComputedStyle(node, '::before');
      if (frame.width !== '100px' || frame.height !== '100px' ||
          getComputedStyle(node).position !== 'relative' || getComputedStyle(node).margin !== '2px') {
        issues.push('published core frame must surround the mosaic with 2px clearance');
      }
    }
    const title = getComputedStyle(document.querySelector('.one-head .id-row'));
    if (title.alignItems !== 'center' || title.columnGap !== '12px') {
      issues.push('collection member title and actions are not centered with a 12px gap');
    }
    const labels = [...document.querySelectorAll('.set-list li b')];
    if (labels.length < 2 || labels.some((el) => {
      const number = getComputedStyle(el, '::before');
      return !number.content.startsWith('counter(') || number.display === 'none' ||
        getComputedStyle(el.closest('li')).counterIncrement === 'none';
    })) issues.push('collection navigation lost its member numbers');
    if ([...document.querySelectorAll('.set-list span:empty')].some((el) => el.offsetWidth)) {
      issues.push('collection navigation shows an empty tag');
    }
    return issues;
  }, published);
}

async function checkSetEditor(page) {
  await page.locator('#open-import').click();
  await page.locator('#in').fill(`# 配装布局
合集：是

# 之灵
分支：棱镜
核心：相对主义

## 职业
职业：猎人
碎片：保护琢面、孤独琢面

## 武器
异域武器：英勇利刃
传说武器：红鲱鱼 | 重建、爆炸光能

## 护甲
异域护甲：相对主义、觅敌者之灵、矛隼之灵
头盔：超能洗礼、特殊武器弹药搜寻者

## 神器
神器：废墟石板
模组：电介质、不稳定神枪手

# 词条
分支：缚丝
核心：中止之跃

## 职业
职业：泰坦

## 武器
异域武器：英勇利刃 | 超利刃、冲击核心

## 护甲
异域护甲：中止之跃`);
  await page.locator('#do-import').click();
  const issues = await checkSetHeader(page, false);
  const layout = await page.evaluate(async () => {
    const issues = [];
    const sheet = document.querySelector('#sheet');
    const preview = document.querySelector('#preview');
    const [top, bottom] = sheet.querySelectorAll('#sec-1 .slot-row');
    if (top.children[1].offsetWidth !== 224) issues.push('super slot should be 224px wide');
    for (const row of [top, bottom]) {
      const last = row.lastElementChild;
      if (last.getBoundingClientRect().right !== row.getBoundingClientRect().right ||
          getComputedStyle(last).flexGrow !== '1') {
        issues.push(`${last.querySelector('h3').innerText} should fill the remaining row width`);
      }
    }

    function checkColumns(root, stage, compact) {
      const columns = (sel, expected) => {
        const cells = root.querySelector(sel);
        const actual = getComputedStyle(cells).gridTemplateColumns.split(' ').length;
        if (!cells.offsetWidth || actual !== expected) {
          issues.push(`${stage}: ${sel} expected ${expected} visible columns, got ${actual}`);
        }
      };
      columns('#sec-1 .slot-row + .slot-row .slot:last-child .cells', compact ? 2 : 4);
      columns('#sec-3 .cells', compact ? 2 : 7);
      columns('#sec-4 .lead .cells', compact ? 2 : 4);
      columns('#sec-4 .slot-row:not(.lead) .cells', 1);
      const rigs = [...root.querySelectorAll('#sec-2 .rig')].filter((el) => el.offsetWidth);
      if (rigs.length !== (compact ? 2 : 3)) {
        issues.push(`${stage}: ${rigs.length} visible weapon groups`);
        return;
      }
      const [exotic, legendary] = rigs;
      const showPerks = Boolean(exotic.querySelector('.ex-perks')?.offsetWidth);
      if (showPerks === compact) issues.push(`${stage}: empty exotic perk columns should appear only while editing`);
      if (!compact) return;
      if (exotic.offsetWidth !== 282 || legendary.offsetWidth !== (legendary.parentElement.offsetWidth - 12) / 2) {
        issues.push(`${stage}: expected a single exotic and half-row legendary with perks`);
      }
      const helm = root.querySelector('#sec-4 .slot-row:not(.lead) .slot');
      if (Math.abs(helm.offsetWidth - (helm.parentElement.offsetWidth - 24) / 3) > 0.5) {
        issues.push(`${stage}: helmet should occupy one third of the armor row`);
      }
      if (!root.querySelector('.spirits')?.offsetWidth || root.querySelector('#sec-3 .empty')?.offsetWidth) {
        issues.push(`${stage}: spirits should remain visible and unused artifact cells should collapse`);
      }
    }

    checkColumns(sheet, 'editor', false);
    preview.click();
    checkColumns(sheet, 'preview', true);
    preview.click();
    checkColumns(sheet, 'exit preview', false);

    // Export starts from edit mode. Inspect the actual offscreen frame before rasterization removes it.
    let captured = false;
    const observer = new MutationObserver(() => {
      const frame = document.querySelector('.shot-root #sheet');
      if (!frame) return;
      captured = true;
      checkColumns(frame, 'export', true);
    });
    observer.observe(document.body, { childList: true });
    try {
      const shot = await window.starsideForm.shot();
      if (!captured || !shot.blob.size) issues.push('missing rendered build export');
    } finally {
      observer.disconnect();
    }
    return issues;
  });
  issues.push(...layout);

  await page.locator('[data-go="1"]').click();
  await page.locator('#preview').click();
  const second = await page.evaluate(() => {
    const perks = [...document.querySelectorAll('.ex-perks .perk-cell')];
    const armor = document.querySelector('#sec-4 .lead .slot');
    return perks.length === 2 && perks.every((el) => el.offsetWidth && getComputedStyle(el).padding === '4px 8px') &&
      armor.offsetWidth === 282;
  });
  if (!second) issues.push('expected two compact exotic perks and 282px single-piece armor');
  return issues;
}

async function checkNoticesPage(page) {
  const issues = [];
  const init = await page.evaluate(() => {
    const links = [...document.querySelectorAll('.nt-rail a[data-target]')];
    const secs = [...document.querySelectorAll('.nt-issue[id]')];
    const curSecs = secs.filter((s) => s.classList.contains('is-cur'));
    const slots = [...document.querySelectorAll('.nt-feat-vis')];
    const emptySlots = slots.filter((el) => el.children.length === 0).length;
    const filled = slots.filter((el) => !el.classList.contains('is-fallback')).length;
    const rawFallback = slots.filter(
      (el) => el.classList.contains('is-fallback') && /\.html(?:[?#]|$)/i.test((el.textContent || '').trim()),
    ).length;
    return {
      links: links.length,
      secs: secs.length,
      curId: curSecs.length === 1 ? curSecs[0].id : '',
      curCount: curSecs.length,
      secondTarget: links[1] ? links[1].getAttribute('data-target') || '' : '',
      totalSlots: slots.length,
      emptySlots,
      filled,
      rawFallback,
    };
  });
  if (init.links < 2 || init.secs < 2 || init.curCount !== 1) {
    issues.push(`notices: invalid initial rail/issue state (${JSON.stringify(init)})`);
    return issues;
  }
  if (init.totalSlots === 0 || init.emptySlots > 0 || init.filled === 0 || init.rawFallback > 0) {
    issues.push(`notices: npv preview slots not filled (${JSON.stringify(init)})`);
  }
  await page.locator('.nt-rail a[data-target]').nth(1).click();
  const switched = await page.evaluate((targetId) => {
    const curLinks = [...document.querySelectorAll('.nt-rail a[data-target].is-cur')];
    const curSecs = [...document.querySelectorAll('.nt-issue.is-cur')];
    const targetSec = document.getElementById(targetId);
    return {
      linkOk: curLinks.length === 1 && curLinks[0].getAttribute('data-target') === targetId,
      secOk: curSecs.length === 1 && curSecs[0].id === targetId && Boolean(targetSec && targetSec.offsetHeight > 0),
    };
  }, init.secondTarget);
  if (!switched.linkOk || !switched.secOk) {
    issues.push(`notices: clicking rail link "${init.secondTarget}" did not switch active issue (${JSON.stringify(switched)})`);
  }
  return issues;
}

async function checkChangelogPage(page) {
  const issues = [];
  const init = await page.evaluate(() => {
    const main = document.querySelector('main[data-src="docs/changelog"]');
    const items = [...document.querySelectorAll('.block li')];
    const wrapped = items.filter((li) => Boolean(li.querySelector('.cl-txt'))).length;
    const addBtn = document.querySelector('.cl-f[data-kind="add"]');
    const addCount = Number(addBtn?.querySelector('small')?.textContent || '0');
    const firstLink = document.querySelector('.block li a');
    const sampleTerm = (firstLink?.textContent || '').trim() || '军械库';
    return {
      ready: Boolean(main && main.classList.contains('cl-ready')),
      totalItems: items.length,
      wrapped,
      addCount,
      months: document.querySelectorAll('.cl-m').length,
      sampleTerm,
      emptyHidden: Boolean(document.querySelector('.cl-empty')?.hidden),
    };
  });
  if (!init.ready || init.totalItems === 0 || init.wrapped !== init.totalItems || !init.emptyHidden) {
    issues.push(`changelog: hydration failed (${JSON.stringify(init)})`);
    return issues;
  }

  await page.locator('.cl-f[data-kind="add"]').click();
  const afterKind = await page.evaluate(() => {
    const btn = document.querySelector('.cl-f[data-kind="add"]');
    const vis = [...document.querySelectorAll('.block li')].filter((li) => !li.hidden);
    const allAdd = vis.every((li) => Boolean(li.querySelector('.act.is-add')));
    const status = (document.querySelector('.cl-count')?.textContent || '').trim();
    return {
      pressed: btn?.getAttribute('aria-pressed') === 'true' && btn?.classList.contains('is-on'),
      vis: vis.length,
      allAdd,
      status,
    };
  });
  if (!afterKind.pressed || afterKind.vis !== init.addCount || !afterKind.allAdd || !afterKind.status.startsWith(`${init.addCount} 条`)) {
    issues.push(`changelog: .cl-f[data-kind="add"] filter mismatch (expected ${init.addCount}, got ${JSON.stringify(afterKind)})`);
  }
  await page.locator('.cl-f[data-kind="all"]').click();

  const search = page.locator('.cl-search');
  await search.fill(init.sampleTerm);
  const afterSearch = await page.evaluate(() => {
    const vis = [...document.querySelectorAll('.block li')].filter((li) => !li.hidden).length;
    return {
      vis,
      emptyHidden: Boolean(document.querySelector('.cl-empty')?.hidden),
      status: (document.querySelector('.cl-count')?.textContent || '').trim(),
    };
  });
  if (afterSearch.vis <= 0 || afterSearch.vis >= init.totalItems || !afterSearch.emptyHidden) {
    issues.push(`changelog: search "${init.sampleTerm}" did not filter cleanly (${JSON.stringify(afterSearch)})`);
  }

  await search.fill('__zz_no_match_verify__');
  const afterMiss = await page.evaluate(() => ({
    vis: [...document.querySelectorAll('.block li')].filter((li) => !li.hidden).length,
    emptyHidden: Boolean(document.querySelector('.cl-empty')?.hidden),
    curMonths: document.querySelectorAll('.cl-m.is-cur').length,
    status: (document.querySelector('.cl-count')?.textContent || '').trim(),
  }));
  if (afterMiss.vis !== 0 || afterMiss.emptyHidden || afterMiss.curMonths !== 0 || !afterMiss.status.startsWith('0 条')) {
    issues.push(`changelog: empty search state invalid (${JSON.stringify(afterMiss)})`);
  }
  await search.press('Escape');

  if (init.months >= 2) {
    const targetYm = (await page.locator('.cl-m').nth(1).getAttribute('data-ym')) || '';
    await page.locator('.cl-m').nth(1).click();
    const curYm = await page.evaluate(() => document.querySelector('.cl-m.is-cur')?.getAttribute('data-ym') || '');
    if (curYm !== targetYm) {
      issues.push(`changelog: clicking month "${targetYm}" did not update .is-cur (got "${curYm}")`);
    }
  }
  return issues;
}

async function verifyRoute(context, baseUrl, route, meta) {
  const t0 = Date.now();
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const badResponses = [];

  page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('response', (res) => {
    const u = res.url();
    if (u.startsWith(baseUrl) && res.status() >= 400) {
      badResponses.push(`${res.status()} ${u.slice(baseUrl.length)}`);
    }
  });

  const url = route === '/builds/view/index.html' && meta.firstBuildId
    ? `${baseUrl}${route}?id=${encodeURIComponent(meta.firstBuildId)}`
    : `${baseUrl}${route}`;

  const issues = [];
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 15000 });
    await waitPageReady(page, route);
    const geomIssues = await checkGeometryAndMedia(page);
    issues.push(...geomIssues);
    const alignIssues = await checkAlignment(page);
    issues.push(...alignIssues);
    const searchRes = await checkSearchAndPinyin(page, route, meta.pinyinDict);
    issues.push(...searchRes.issues);
    const filterRes = await checkStaticFilters(page, route);
    issues.push(...filterRes.issues);
    const dlgRes = await checkRouteDialogs(page, route);
    issues.push(...dlgRes.issues);
    if (route === '/builds/new/set/index.html') {
      issues.push(...await checkSetEditor(page));
    } else if (route === '/builds/sets/index.html') {
      await page.locator('a.entry:has(.core-mosaic):visible').first().click({ timeout: 5000 });
      issues.push(...await checkSetHeader(page, true));
    } else if (route === '/notices/index.html') {
      issues.push(...await checkNoticesPage(page));
    } else if (route === '/changelog/index.html') {
      issues.push(...await checkChangelogPage(page));
    }
  } catch (err) {
    issues.push(`navigation/ready error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    await page.close();
  }

  for (const e of pageErrors) issues.push(`pageerror: ${e}`);
  for (const e of consoleErrors) issues.push(`console.error: ${e}`);
  for (const r of badResponses) issues.push(`http error: ${r}`);

  return {
    route,
    ok: issues.length === 0,
    ms: Date.now() - t0,
    issues,
  };
}

async function runBrowserProbe(name, browser, fn, { trackPageError = true, onFinally } = {}) {
  const t0 = Date.now();
  const context = await browser.newContext({ viewport: VIEWPORT });
  await attachExternalStubs(context);
  const page = await context.newPage();
  const issues = [];
  if (trackPageError) page.on('pageerror', (err) => issues.push(`pageerror: ${err.message}`));
  try {
    await fn(page, issues, context);
  } catch (err) {
    issues.push(`${name} error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    if (onFinally) await onFinally();
    await context.close();
  }
  return { name, ok: issues.length === 0, ms: Date.now() - t0, issues };
}

async function checkNoticeModalOnce(browser, baseUrl, noticeId, siteDir) {
  return runBrowserProbe(
    'notice-modal',
    browser,
    async (page, issues) => {
      const legacyJs = fs.existsSync(path.join(siteDir, 'assets', 'notice.js'));
      const legacyData = fs.existsSync(path.join(siteDir, 'assets', 'notice-data.js'));
      if (legacyJs || legacyData) {
        issues.push('notice-modal: legacy assets/notice.js or notice-data.js should be removed');
      }
      if (!noticeId) {
        issues.push('notice-modal: index.html #recent-updates missing data-nid');
        return;
      }
      const noticeReqs = [];
      page.on('request', (req) => {
        if (/assets\/notice(?:-data)?\.js/.test(req.url())) noticeReqs.push(req.url());
      });
      await page.goto(`${baseUrl}/weapons/index.html`, { waitUntil: 'load', timeout: 15000 });
      await page.waitForTimeout(200);
      if (noticeReqs.length > 0 || (await page.locator('.ss-notice').count()) > 0) {
        issues.push('notice-modal: subpage /weapons/index.html should not load or render site notice');
      }

      await page.goto(`${baseUrl}/index.html`, { waitUntil: 'load', timeout: 15000 });
      await page.waitForSelector('#recent-updates .shelf-card', { timeout: 6000 });
      const geom = await page.evaluate(() => {
        const arm = document.querySelector('#sec-armory');
        const shelf = document.querySelector('#recent-updates');
        if (!arm || !shelf) return null;
        const ar = arm.getBoundingClientRect();
        const sr = shelf.getBoundingClientRect();
        return {
          armBottom: ar.bottom,
          shelfTop: sr.top,
          cards: shelf.querySelectorAll('.shelf-card').length,
          legacy: document.querySelectorAll('.ss-notice').length,
          folded: shelf.classList.contains('is-folded'),
          hasNoticeText: shelf.textContent.includes('通知'),
        };
      });
      if (
        !geom ||
        geom.cards < 1 ||
        geom.legacy > 0 ||
        geom.folded ||
        geom.hasNoticeText ||
        geom.shelfTop < geom.armBottom - 1
      ) {
        issues.push(`notice-modal: #recent-updates geometry/state invalid (${JSON.stringify(geom)})`);
      }
      if (noticeReqs.length > 0) {
        issues.push(`notice-modal: unexpected legacy notice requests (${noticeReqs.join(', ')})`);
      }

      await page.locator('#recent-updates .shelf-fold').click();
      await page.waitForTimeout(80);
      const persisted = await page.evaluate(() => localStorage.getItem('sn') || '');
      if (persisted !== noticeId) {
        issues.push(`notice-modal: expected localStorage.sn="${noticeId}", got "${persisted}"`);
      }
      const isFolded = await page.locator('#recent-updates').evaluate((el) => el.classList.contains('is-folded'));
      if (!isFolded) {
        issues.push('notice-modal: #recent-updates did not fold after clicking .shelf-fold');
      }

      await page.reload({ waitUntil: 'load', timeout: 15000 });
      await page.waitForTimeout(200);
      const stayedFolded = await page.locator('#recent-updates').evaluate((el) => el.classList.contains('is-folded'));
      if (!stayedFolded) {
        issues.push('notice-modal: #recent-updates did not stay folded after reload');
      }
    },
    { trackPageError: false },
  );
}

async function runProbeSwSkew(browser, server, baseUrl, siteDir) {
  return runBrowserProbe(
    'sw-skew',
    browser,
    async (page, issues) => {
      await page.goto(`${baseUrl}/dps-ranking/index.html?sw=1`, { waitUntil: 'load', timeout: 15000 });
      await page.waitForFunction(() => Boolean(navigator.serviceWorker && navigator.serviceWorker.controller), null, {
        timeout: 10000,
      });
      await page.reload({ waitUntil: 'load', timeout: 15000 });
      await page.waitForFunction(async () => {
        const keys = await caches.keys();
        return keys.includes('starside-shell-v1');
      }, null, { timeout: 10000 });

      const origHtml = fs.readFileSync(path.join(siteDir, 'dps-ranking', 'index.html'), 'utf8');
      const origJs = fs.readFileSync(path.join(siteDir, 'dps-ranking', 'filter.js'), 'utf8');
      server.overrides.set('/assets/packs/sw-ver.js', {
        contentType: 'application/javascript; charset=utf-8',
        body: 'self.SS_PACK_VER="skewB999";\n',
      });
      server.overrides.set('/dps-ranking/index.html', {
        contentType: 'text/html; charset=utf-8',
        body: origHtml.replace('</body>', '<meta name="ss-skew-html" content="B"></body>'),
      });
      server.overrides.set('/dps-ranking/filter.js', {
        contentType: 'application/javascript; charset=utf-8',
        body: `${origJs}\nwindow.__ssSkewJs = "B";\n`,
      });

      await page.reload({ waitUntil: 'load', timeout: 15000 });
      const firstMarkers = await page.evaluate(() => ({
        html: document.querySelector('meta[name="ss-skew-html"]')?.getAttribute('content') || '',
        js: window.__ssSkewJs || '',
      }));
      if (firstMarkers.html !== firstMarkers.js) {
        issues.push(`sw-skew mixed version on SWR reload #1: html="${firstMarkers.html}", js="${firstMarkers.js}"`);
      }
      await page.waitForTimeout(250);
      await page.reload({ waitUntil: 'load', timeout: 15000 });
      const secondMarkers = await page.evaluate(() => ({
        html: document.querySelector('meta[name="ss-skew-html"]')?.getAttribute('content') || '',
        js: window.__ssSkewJs || '',
      }));
      if (secondMarkers.html !== 'B' || secondMarkers.js !== 'B') {
        issues.push(`sw-skew mismatch on reload #2 after version bump: html="${secondMarkers.html}", js="${secondMarkers.js}" (expected both "B")`);
      }

      await page.goto(`${baseUrl}/index.html?nosw=1`, { waitUntil: 'load', timeout: 15000 });
      await page.waitForTimeout(800);
      const regs = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
      if (regs !== 0) {
        issues.push(`?nosw=1 kill-switch left ${regs} active SW registrations`);
      }
    },
    { trackPageError: false, onFinally: () => server.overrides.clear() },
  );
}

async function runProbeWeaponsPvp(browser, baseUrl) {
  return runBrowserProbe('weapons-pvp', browser, async (page, issues) => {
    await page.goto(`${baseUrl}/weapons/index.html`, { waitUntil: 'load', timeout: 15000 });
    await page.waitForSelector('[data-act="open"]', { timeout: 10000 });
    await page.locator('[data-act="open"]').first().click();
    await page.waitForSelector('[data-act="statsmode"]', { timeout: 8000 });
    const pvpBtn = page.locator('[data-act="statsmode"]').filter({ hasText: /PVP|PvP/i }).first();
    if (await pvpBtn.count()) {
      await pvpBtn.click();
    } else {
      await page.locator('[data-act="statsmode"]').last().click();
    }
    const perkBtn = page.locator('[data-act="perk"]').first();
    if ((await perkBtn.count()) === 0) {
      issues.push('weapons-pvp: no [data-act="perk"] button found in weapon detail');
    } else {
      await perkBtn.hover();
      await page.waitForTimeout(220);
      const tipCheck = await page.evaluate(() => {
        const perk = document.querySelector('[data-act="perk"]');
        const tip = document.querySelector('.tip[role="tooltip"]');
        if (!perk || !tip || tip.hidden) return { ok: false, reason: 'tooltip not visible on perk hover' };
        const pr = perk.getBoundingClientRect();
        const tr = tip.getBoundingClientRect();
        const hGap = Math.max(0, tr.left - pr.right, pr.left - tr.right);
        const stuckOrigin = tr.left <= 2 && tr.top <= 2 && (pr.left > 120 || pr.top > 120);
        return {
          ok: tr.width > 40 && tr.height > 20 && !stuckOrigin && hGap <= 48,
          reason: `perk=(${Math.round(pr.left)},${Math.round(pr.top)}) tip=(${Math.round(tr.left)},${Math.round(tr.top)},${Math.round(tr.width)}x${Math.round(tr.height)}) hGap=${Math.round(hGap)}`,
        };
      });
      if (!tipCheck.ok) {
        issues.push(`weapons-pvp: perk tooltip misplaced (${tipCheck.reason})`);
      }
      await perkBtn.click();
    }
    await page.waitForSelector('.stats-box', { timeout: 6000 });
    const beforeStats = (await page.locator('.stats-box').first().textContent()) || '';
    if (!beforeStats.trim() || /\bNaN\b|undefined/.test(beforeStats)) {
      issues.push(`weapons-pvp stats-box invalid before slider move: "${beforeStats.trim().slice(0, 80)}"`);
    }
    const slider = page.locator('input.range[data-act="pvpstat"]').first();
    if ((await slider.count()) === 0) {
      issues.push('weapons-pvp: input.range[data-act="pvpstat"] slider not found');
    } else {
      await slider.scrollIntoViewIfNeeded();
      const beforeVal = await slider.inputValue();
      const box = await slider.boundingBox();
      if (!box || box.width <= 4 || box.y < 0 || box.y + box.height > VIEWPORT.height) {
        issues.push(`weapons-pvp: slider boundingBox off-screen or degenerate (${JSON.stringify(box)})`);
      } else {
        await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(100);
        const afterVal = await slider.inputValue();
        const afterStats = (await page.locator('.stats-box').first().textContent()) || '';
        if (afterVal === beforeVal) {
          issues.push(`weapons-pvp: dragging slider did not change value (stayed ${beforeVal})`);
        }
        if (!afterStats.trim() || /\bNaN\b|undefined/.test(afterStats)) {
          issues.push(`weapons-pvp stats-box invalid after slider drag: "${afterStats.trim().slice(0, 80)}"`);
        }
      }
    }
  });
}

async function runProbeCalcFlow(browser, baseUrl, firstBuildId) {
  return runBrowserProbe('calc-flow', browser, async (page, issues) => {
    const startUrl = firstBuildId
      ? `${baseUrl}/calc/index.html?from=${encodeURIComponent(firstBuildId)}`
      : `${baseUrl}/calc/index.html`;
    await page.goto(startUrl, { waitUntil: 'load', timeout: 15000 });
    await page.waitForSelector('#calc-sources .calc-card[data-id]', { timeout: 10000 });
    if (firstBuildId) {
      const impVis = await page.locator('#calc-import').isVisible().catch(() => false);
      if (!impVis) {
        issues.push(`calc-flow: #calc-import not visible for ?from=${firstBuildId}`);
      }
    }
    const urlBefore = page.url();
    const card = page.locator('#calc-sources .calc-card[data-id]:not(.is-on):not(.is-locked)').first();
    if ((await card.count()) === 0) {
      issues.push('calc-flow: no clickable inactive .calc-card[data-id] found');
    } else {
      const toggledId = (await card.getAttribute('data-id')) || '';
      await card.click();
      await page.waitForTimeout(120);
      const shareUrl = page.url();
      if (shareUrl === urlBefore || !shareUrl.includes('s=')) {
        issues.push(`calc-flow: clicking ${toggledId} did not update share URL (${urlBefore} -> ${shareUrl})`);
      }
      await page.goto(shareUrl, { waitUntil: 'load', timeout: 15000 });
      await page.waitForSelector('#calc-sources .calc-card[data-id]', { timeout: 10000 });
      const roundTrip = await page.evaluate((id) => {
        const err = document.getElementById('calc-error');
        const el = document.querySelector(`#calc-sources .calc-card[data-id="${CSS.escape(id)}"]`);
        return {
          errVisible: Boolean(err && !err.hidden),
          isOn: Boolean(el && el.classList.contains('is-on')),
        };
      }, toggledId);
      if (roundTrip.errVisible) {
        issues.push('calc-flow: #calc-error visible after share URL reload');
      }
      if (!roundTrip.isOn) {
        issues.push(`calc-flow: toggled card "${toggledId}" did not stay active after share URL round-trip`);
      }
    }
    const shotBtn = page.locator('[data-side-act="shot"]').first();
    if ((await shotBtn.count()) === 0) {
      issues.push('calc-flow: [data-side-act="shot"] export button not found');
    } else {
      await shotBtn.click();
      await page.waitForSelector('dialog.ss-studio[open] .ss-studio-stage img[src^="blob:"]', { timeout: 10000 });
      const imgWidth = await page.evaluate(() => {
        const img = document.querySelector('dialog.ss-studio[open] .ss-studio-stage img[src^="blob:"]');
        return img ? img.naturalWidth : 0;
      });
      if (imgWidth <= 0) {
        issues.push('calc-flow: dialog.ss-studio PNG preview naturalWidth is 0');
      }
    }
  });
}

async function runProbePosterDraft(browser, baseUrl) {
  return runBrowserProbe('poster-draft', browser, async (page, issues) => {
    await page.goto(`${baseUrl}/poster/index.html`, { waitUntil: 'load', timeout: 15000 });
    await waitPageReady(page, '/poster/index.html');
    await page.locator('#ps-seg-v button[data-v="dispatch"]').click();
    await page.locator('#ps-seg-w button[data-w="920"]').click();
    const marker = 'STARSIDE_VERIFY_DRAFT_920';
    const md = page.locator('#ps-md');
    const prev = await md.inputValue();
    await md.fill(`${prev}\n${marker}`);
    await page.waitForTimeout(700);
    await page.reload({ waitUntil: 'load', timeout: 15000 });
    await waitPageReady(page, '/poster/index.html');
    const restored = await page.locator('#ps-md').inputValue();
    const isDispatch = await page.evaluate(() => Boolean(document.querySelector('#ps-stage article.ps-card.v-dispatch')));
    if (!restored.includes(marker) || !isDispatch) {
      issues.push(`poster-draft did not persist across reload (marker=${restored.includes(marker)}, dispatch=${isDispatch})`);
    }
    await page.locator('#ps-export').click();
    await page.waitForSelector('dialog.ss-studio[open] .ss-studio-stage img[src^="blob:"]', { timeout: 10000 });
    const imgWidth = await page.evaluate(() => {
      const img = document.querySelector('dialog.ss-studio[open] .ss-studio-stage img[src^="blob:"]');
      return img ? img.naturalWidth : 0;
    });
    if (imgWidth !== 1952) {
      issues.push(`poster-draft export expected naturalWidth=1952, got ${imgWidth}`);
    }
  });
}

function runProbeDeployDryRun() {
  const t0 = Date.now();
  const issues = [];
  const opts = { cwd: REPO_ROOT, encoding: 'utf8', timeout: 30000 };
  const ref = cp.spawnSync('git', ['rev-parse', '--verify', '--quiet', 'refs/deploy'], opts);
  const args = ['tools/deploy.py', '--dry-run'];
  if (ref.status === 1 && !ref.stderr) {
    // A fresh clone has no local deployment baseline. Preview the initial full upload.
    args.push('--all');
  } else if (ref.status !== 0) {
    issues.push(`git rev-parse refs/deploy failed: ${ref.error?.message || ref.stderr.trim()}`);
  }
  if (!issues.length) {
    const proc = cp.spawnSync('python3', args, opts);
    if (proc.status !== 0) {
      const detail = proc.error?.message || (proc.stderr || proc.stdout).trim();
      issues.push(`${args.join(' ')} exited ${proc.signal || proc.status}: ${detail}`);
    }
  }
  return { name: 'deploy-dry-run', ok: issues.length === 0, ms: Date.now() - t0, issues };
}

async function runDoctor(opts) {
  const checks = [];
  const siteIdx = path.join(opts.siteDir, 'index.html');
  checks.push({
    name: 'site-index',
    ok: fs.existsSync(siteIdx),
    detail: fs.existsSync(siteIdx) ? siteIdx : `Missing ${siteIdx} (run npm run build first)`,
  });

  try {
    const resolved = resolvePlaywrightCore();
    checks.push({ name: 'playwright-core', ok: true, detail: resolved.path });
    const launch = resolveBrowserLaunch(resolved.mod);
    checks.push({ name: 'browser-binary', ok: true, detail: launch.detail });
  } catch (err) {
    checks.push({
      name: 'browser-runtime',
      ok: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  const st = cp.spawnSync('git', ['status', '--porcelain', '.playwright-cli'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const trackedPw = st.status === 0 && Boolean(st.stdout.trim());
  checks.push({
    name: 'git-clean-pw',
    ok: !trackedPw,
    detail: trackedPw ? 'Found tracked/unignored .playwright-cli in git status' : 'clean',
  });

  const ok = checks.every((c) => c.ok);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify({ ok, checks }, null, 2)}\n`);
  } else {
    for (const c of checks) {
      process.stdout.write(`${c.ok ? '✓' : '✗'} ${c.name.padEnd(18)} ${c.detail}\n`);
    }
  }
  return ok ? 0 : 2;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (opts.help) {
    printHelp();
    return 0;
  }
  if (opts.doctor) {
    return runDoctor(opts);
  }
  if (!fs.existsSync(path.join(opts.siteDir, 'index.html'))) {
    process.stderr.write(`Missing ${path.join(opts.siteDir, 'index.html')}. Run "npm run build" first.\n`);
    return 2;
  }

  let playwright;
  let browserLaunch;
  try {
    playwright = resolvePlaywrightCore().mod;
    browserLaunch = resolveBrowserLaunch(playwright);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  const tTotal = Date.now();
  const allRoutes = discoverRoutes(opts.siteDir);
  let targetRoutes = [];
  let targetProbes = [];
  let modeLabel = opts.mode || 'custom';

  if (opts.mode === 'all') {
    targetRoutes = allRoutes;
    targetProbes = [...ALL_PROBES];
  } else if (opts.mode === 'changed') {
    const sel = selectChangedTargets(allRoutes, opts.base);
    targetRoutes = sel.routes;
    targetProbes = sel.probes;
    modeLabel = sel.escalated ? 'changed->all' : 'changed';
  }
  if (opts.routes.length > 0) targetRoutes = [...new Set([...targetRoutes, ...opts.routes])];
  if (opts.probes.length > 0) targetProbes = [...new Set([...targetProbes, ...opts.probes])];

  const meta = {
    pinyinDict: loadPinyinDict(opts.siteDir),
    noticeId: loadNoticeId(opts.siteDir),
    firstBuildId: loadFirstBuildId(opts.siteDir),
  };

  const server = createStaticServer(opts.siteDir);
  const port = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  let browser = null;

  const routeResults = [];
  const probeResults = [];

  try {
    const needsBrowser = targetRoutes.length > 0 || targetProbes.some((p) => p !== 'deploy-dry-run');
    if (needsBrowser) {
      browser = await playwright.chromium.launch(browserLaunch.options);
    }

    if (browser && targetRoutes.includes('/index.html') && !targetProbes.includes('notice-modal')) {
      targetProbes.unshift('notice-modal');
    }

    if (browser && targetRoutes.length > 0) {
      const context = await browser.newContext({ viewport: VIEWPORT });
      await attachExternalStubs(context);
      if (meta.noticeId) {
        await context.addInitScript((id) => {
          localStorage.setItem('sn', id);
        }, meta.noticeId);
      }
      let cursor = 0;
      const workers = Array.from({ length: Math.min(opts.concurrency, targetRoutes.length) }, async () => {
        while (cursor < targetRoutes.length) {
          const r = targetRoutes[cursor++];
          const res = await verifyRoute(context, baseUrl, r, meta);
          routeResults.push(res);
        }
      });
      await Promise.all(workers);
      await context.close();
      routeResults.sort((a, b) => a.route.localeCompare(b.route));
    }

    for (const probe of targetProbes) {
      if (probe === 'notice-modal' && browser) {
        probeResults.push(await checkNoticeModalOnce(browser, baseUrl, meta.noticeId, opts.siteDir));
      } else if (probe === 'sw-skew' && browser) {
        probeResults.push(await runProbeSwSkew(browser, server, baseUrl, opts.siteDir));
      } else if (probe === 'weapons-pvp' && browser) {
        probeResults.push(await runProbeWeaponsPvp(browser, baseUrl));
      } else if (probe === 'calc-flow' && browser) {
        probeResults.push(await runProbeCalcFlow(browser, baseUrl, meta.firstBuildId));
      } else if (probe === 'poster-draft' && browser) {
        probeResults.push(await runProbePosterDraft(browser, baseUrl));
      } else if (probe === 'deploy-dry-run') {
        probeResults.push(runProbeDeployDryRun());
      }
    }
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      await server.stop();
    }
  }

  const failedRoutes = routeResults.filter((r) => !r.ok);
  const failedProbes = probeResults.filter((p) => !p.ok);
  const ok = failedRoutes.length === 0 && failedProbes.length === 0;
  const elapsedSec = (Date.now() - tTotal) / 1000;

  if (opts.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok,
          mode: modeLabel,
          elapsedSec: Number(elapsedSec.toFixed(2)),
          summary: {
            routesPassed: routeResults.length - failedRoutes.length,
            routesTotal: routeResults.length,
            probesPassed: probeResults.length - failedProbes.length,
            probesTotal: probeResults.length,
          },
          failedRoutes,
          failedProbes,
          routes: routeResults,
          probes: probeResults,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    const sym = ok ? '✓' : '✗';
    const summary = `routes ${routeResults.length - failedRoutes.length}/${routeResults.length} · probes ${probeResults.length - failedProbes.length}/${probeResults.length} (${modeLabel})`;
    process.stdout.write(`${sym} verify ${elapsedSec.toFixed(1).padStart(4)}s  ${summary}\n`);
    for (const r of failedRoutes) {
      process.stderr.write(`  [ROUTE FAIL] ${r.route}\n`);
      for (const issue of r.issues) process.stderr.write(`    - ${issue}\n`);
    }
    for (const p of failedProbes) {
      process.stderr.write(`  [PROBE FAIL] ${p.name}\n`);
      for (const issue of p.issues) process.stderr.write(`    - ${issue}\n`);
    }
  }
  return ok ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`verify_site fatal: ${err instanceof Error ? err.stack || err.message : String(err)}\n`);
    process.exitCode = 2;
  });
