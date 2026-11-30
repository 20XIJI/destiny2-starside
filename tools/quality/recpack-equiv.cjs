'use strict';
/* R11 等价对账：在 Node 下加载 site/assets/engine.js，渲染 site/assets/rec/*.json.gz 的每一页，校验：
   1) strip_tags(rendered) 与 Python render.py 产出逐字 100% 一致
   2) 零嵌套着色 <span>、零未闭合 {token|...} / 残留花括号
   3) 每个 data-e 下标均落在 pack.e 有效范围，对应 recs[collection/hash] 为合法 40 位 sha1
   4) engine.editMap(pack) 与 Python editmap.Origins 100% 逐项一致
   5) 每个 data-b 增量单调递增、无倒退 */

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const REC_DIR = path.join(ROOT, 'site/assets/rec');
const engine = require(path.join(ROOT, 'site/assets/engine.js'));

const REC_ID_RE = /^(inventory-items|sandbox-perks|traits|stats|equipable-item-sets|minted)\/\d+$/;
const SHA1_RE = /^[0-9a-f]{40}$/;
const NESTED_SPAN_RE = /<span(?! class="cond")[^>]*>[^<]*<span(?! class="cond")[^>]*>/;

function loadPythonGroundTruth(slugs) {
  const py = `
import json, os, re, sys
sys.path.insert(0, os.path.join(${JSON.stringify(ROOT)}, 'tools'))
import importlib.util, editmap, markup, render as layout, resolve, shell

spec = importlib.util.spec_from_file_location('convert_doc', os.path.join(${JSON.stringify(ROOT)}, 'tools', 'convert-doc.py'))
cdoc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cdoc)

resolve.shared()
out = {}
for slug in ${JSON.stringify(slugs)}:
    src = shell.source_path(slug)
    with open(src, encoding='utf-8') as f:
        md = f.read()
    where = cdoc.where_of(md, slug)
    outdir = os.path.join(shell.SITE, *where.split('/'))
    eager = markup.meta_of(md, '首屏图标', required=False)
    cdoc.SLUG = slug
    cdoc.PAGE = where
    cdoc.ROW_KEYS, cdoc.ROW_PERKS, cdoc.ROW_SPOTS = {}, {}, {}
    cdoc.ORIGINS = editmap.Origins()
    cdoc.ICONS = markup.Icons(outdir, int(eager) if eager else 0)
    cdoc.TYPESET = cdoc.flag_of(md, '说明排印')
    cdoc.CTX = layout.Page(slug, where, cdoc.ICONS.html, origins=cdoc.ORIGINS)
    cdoc.DEX = None
    html_out, _ = cdoc.render(md, slug, markup.src_hash(md))
    sealed = cdoc.ORIGINS.seal(html_out)
    # 抽 <section class="block" ...>...</section> 部分（不含 farm_chrome）
    m_start = sealed.index('<section class="block"')
    m_end = sealed.index('</main>')
    body = sealed[m_start:m_end]
    out[slug] = {
        'plain': markup.plain(markup.text_of(body)),
        'recs': cdoc.ORIGINS.recs,
        'e_count': len(cdoc.ORIGINS.rows),
        'e_by_key': {r[0] + '|' + r[1]: [r[2], r[3]] for r in cdoc.ORIGINS.rows},
    }
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`;
  const raw = execFileSync('python3', ['-c', py], {
    cwd: ROOT,
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(raw);
}

function normalizePlain(html) {
  return engine.stripTags(html).replace(/[*`}\\\s]/g, '');
}

function firstDiff(want, got) {
  const len = Math.min(want.length, got.length);
  for (let i = 0; i < len; i++) {
    if (want[i] !== got[i]) {
      return `offset ${i}:\n  want: ${JSON.stringify(want.slice(Math.max(0, i - 15), i + 40))}\n  got : ${JSON.stringify(got.slice(Math.max(0, i - 15), i + 40))}`;
    }
  }
  return `length mismatch: want=${want.length}, got=${got.length}`;
}

function verifyPack(filterSlugs) {
  if (!fs.existsSync(REC_DIR)) {
    throw new Error(`RecPack directory missing: ${REC_DIR}`);
  }
  const files = fs.readdirSync(REC_DIR).filter((f) => f.endsWith('.json.gz')).sort();
  assert.ok(files.length > 0, 'expected at least 1 .json.gz in site/assets/rec/');

  const pageMap = new Map();
  for (const file of files) {
    const full = path.join(REC_DIR, file);
    const pack = JSON.parse(zlib.gunzipSync(fs.readFileSync(full)).toString('utf-8'));
    for (const slug of Object.keys(pack.pages || {})) {
      if (filterSlugs && filterSlugs.length && !filterSlugs.includes(slug)) continue;
      pageMap.set(slug, { file, pack });
    }
  }

  const slugs = Array.from(pageMap.keys()).sort();
  assert.ok(slugs.length > 0, `no matching RecPack pages found for filter=${JSON.stringify(filterSlugs)}`);
  if (!filterSlugs || !filterSlugs.length) {
    assert.strictEqual(slugs.length, 20, `expected all 20 NEW RecPack pages, got ${slugs.length}`);
  }

  const truth = loadPythonGroundTruth(slugs);
  const failures = [];
  const packExpectedRecs = new Map();

  for (const slug of slugs) {
    const { file, pack } = pageMap.get(slug);
    const exp = truth[slug];
    const up = (pack.pages[slug].src && fs.existsSync(path.join(ROOT, 'site/elements', slug, 'index.html'))) ? '../../' : '../';
    const html = engine.renderPageHtml(pack, slug, { up });

    // 1. 逐字保真
    const gotPlain = normalizePlain(html);
    if (gotPlain !== exp.plain) {
      failures.push(`${slug} (${file}): plain text mismatch ${firstDiff(exp.plain, gotPlain)}`);
    }

    // 2. 无嵌套着色 span、无未转换花括号
    const nested = NESTED_SPAN_RE.exec(html);
    if (nested) {
      failures.push(`${slug} (${file}): nested coloring <span>: ${nested[0].slice(0, 80)}`);
    }
    if (html.includes('{') || html.includes('}')) {
      failures.push(`${slug} (${file}): unclosed or raw brace found in rendered HTML`);
    }

    // 3. data-e 与 editMap 完整性
    const em = engine.editMap(pack);
    for (const [rid, sha] of Object.entries(em.recs)) {
      if (!REC_ID_RE.test(rid)) {
        failures.push(`${slug}: invalid rec_id in recs: ${rid}`);
      }
      if (!SHA1_RE.test(sha)) {
        failures.push(`${slug}: invalid sha1 for ${rid}: ${sha}`);
      }
    }
    for (const [rid, sha] of Object.entries(exp.recs)) {
      if (em.recs[rid] !== sha) {
        failures.push(`${slug}: recs[${rid}] mismatch: want=${sha} got=${em.recs[rid]}`);
        break;
      }
    }
    if (!packExpectedRecs.has(file)) packExpectedRecs.set(file, { pack, recs: {} });
    Object.assign(packExpectedRecs.get(file).recs, exp.recs);

    const eRe = / data-e="([0-9,]+)"/g;
    let m;
    let eCount = 0;
    const seenKeys = new Map();
    while ((m = eRe.exec(html)) !== null) {
      for (const part of m[1].split(',')) {
        const idx = Number(part);
        if (!Number.isInteger(idx) || idx < 0 || idx >= em.e.length) {
          failures.push(`${slug}: out-of-range data-e index ${part}`);
          continue;
        }
        eCount++;
        const row = em.e[idx];
        if (!em.recs[row[0]]) {
          failures.push(`${slug}: data-e[${idx}] references missing rec ${row[0]}`);
        }
        seenKeys.set(row[0] + '|' + row[1], [row[2], row[3]]);
      }
    }
    if (eCount === 0 && exp.e_count > 0) {
      failures.push(`${slug}: expected data-e markers but rendered 0`);
    }
    for (const [k, [wantBefore, wantLabel]] of Object.entries(exp.e_by_key)) {
      const got = seenKeys.get(k);
      if (!got) {
        failures.push(`${slug}: editMap missing spot ${k}`);
        break;
      }
      if (got[0] !== wantBefore || got[1] !== wantLabel) {
        failures.push(`${slug}: editMap mismatch for ${k}: want=${JSON.stringify([wantBefore, wantLabel])} got=${JSON.stringify(got)}`);
        break;
      }
    }

    // 4. data-b 单调递增解码
    const bRe = / data-b="(\d+)(?:\+(\d+))?"/g;
    let prev = 0;
    let bCount = 0;
    while ((m = bRe.exec(html)) !== null) {
      const a = prev + Number(m[1]);
      const e = a + Number(m[2] || 0);
      if (a < prev || e < a) {
        failures.push(`${slug}: invalid data-b delta ${m[0]}`);
      }
      prev = e;
      bCount++;
    }
    if (bCount === 0) {
      failures.push(`${slug}: expected data-b markers on section headers`);
    }
  }

  // 全量检查时验证每个共享包的 recs 恰好等于包内各页 Origins.recs 的并集
  if (!filterSlugs || !filterSlugs.length) {
    for (const [file, { pack, recs }] of packExpectedRecs.entries()) {
      assert.deepStrictEqual(pack.recs, recs, `${file}: pack.recs union mismatch vs Python Origins`);
    }
  }

  if (failures.length) {
    const msg = `FAIL: ${failures.length} RecPack equivalence error(s):\n` +
      failures.slice(0, 10).map((f) => '  ' + f).join('\n');
    if (require.main === module) {
      console.error(msg);
      process.exit(1);
    }
    throw new Error(msg);
  }

  if (require.main === module) {
    console.log(
      `PASS: ${slugs.length}/${slugs.length} RecPack page(s) (${slugs.join(', ')}) — ` +
      `strip_tags 100% identical to render.py, 0 nested spans, valid data-e/recs/data-b`
    );
  }
}

if (require.main === module) {
  verifyPack(process.argv.slice(2));
} else {
  const { test } = require('./harness.cjs');
  test('recpack-equiv: all RecPack pages match render.py plain text and editMap', () => {
    verifyPack([]);
  });
}
