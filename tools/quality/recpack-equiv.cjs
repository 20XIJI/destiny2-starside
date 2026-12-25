'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const REC_DIR = path.join(ROOT, 'site/assets/rec');
const engine = require(path.join(ROOT, 'site/assets/engine.js'));

const REC_ID_RE = new RegExp(require(path.join(ROOT, 'functions/api/rec-schema.json')).idPattern);
const SHA1_RE = /^[0-9a-f]{40}$/;
const NESTED_SPAN_RE = /<span(?! class="cond")[^>]*>[^<]*<span(?! class="cond")[^>]*>/;

function loadPythonGroundTruth(slugs) {
  const py = `
import gzip, json, os, sys
sys.path.insert(0, os.path.join(${JSON.stringify(ROOT)}, 'tools'))
import importlib.util, editmap, markup, recpack, render as layout, resolve, shell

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
    origins = editmap.Origins()
    icons = markup.Icons(outdir, int(eager) if eager else 0)
    ctx = cdoc.BuildContext(
        slug=slug,
        page=where,
        icons=icons,
        dex=None,
        origins=origins,
        layout_page=layout.Page(slug, where, icons.html, origins=origins),
        typeset=cdoc.flag_of(md, '说明排印'),
    )
    builder = recpack.PackBuilder(outdir, origins)
    page_obj, _ = cdoc.compile_recpack_page(
        md, slug, markup.src_hash(md), outdir, int(eager) if eager else 0, builder, ctx
    )
    gz_bytes, _ = builder.finalize({slug: page_obj})
    live_pack = json.loads(gzip.decompress(gz_bytes).decode('utf-8'))
    items_plain = []
    for _, _, items in recpack.iter_page_sections(live_pack, slug):
        for it in items:
            t = markup.plain(recpack.item_plain_text(it, live_pack))
            if t:
                items_plain.append(t)
    out[slug] = {
        'items_plain': items_plain,
        'recs': origins.recs,
        'e_count': len(origins.rows),
        'e_by_key': {r[0] + '|' + r[1]: [r[2], r[3]] for r in origins.rows},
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

function verifyPack(filterSlugs) {
  if (!fs.existsSync(REC_DIR)) {
    throw new Error(`RecPack directory missing: ${REC_DIR}`);
  }
  const files = fs.readdirSync(REC_DIR).filter((f) => f.endsWith('.json.gz')).sort((a, b) => a.localeCompare(b));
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

  const slugs = Array.from(pageMap.keys()).sort((a, b) => a.localeCompare(b));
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
    assert.strictEqual(typeof pack.ver, 'string', `${slug} (${file}): expected top-level string pack.ver`);
    assert.strictEqual(pack.v, undefined, `${slug} (${file}): legacy top-level pack.v should be removed`);
    const up = (pack.pages[slug].src && fs.existsSync(path.join(ROOT, 'site/elements', slug, 'index.html'))) ? '../../' : '../';
    const html = engine.renderPageHtml(pack, slug, { up });

    const gotPlain = normalizePlain(html);
    assert.ok(exp.items_plain.length > 0, `${slug} (${file}): expected at least 1 item in pack`);
    for (let i = 0; i < exp.items_plain.length; i++) {
      const wantItem = exp.items_plain[i];
      const probe = wantItem.includes('<') ? wantItem.slice(0, wantItem.indexOf('<')) : wantItem;
      if (probe && !gotPlain.includes(probe)) {
        failures.push(`${slug} (${file}): item_plain_text[${i}] missing in rendered HTML: ${JSON.stringify(probe.slice(0, 80))}`);
        break;
      }
    }

    const nested = NESTED_SPAN_RE.exec(html);
    if (nested) {
      failures.push(`${slug} (${file}): nested coloring <span>: ${nested[0].slice(0, 80)}`);
    }
    if (html.includes('{') || html.includes('}')) {
      failures.push(`${slug} (${file}): unclosed or raw brace found in rendered HTML`);
    }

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

function verifyEngineContracts() {
  const synthPack = {
    recs: { 'reviews/aegis/item:123': 'a'.repeat(40) },
    paths: ['note'],
    lbls: ['推荐说明'],
    icons: [],
    plugs: [['萤火虫', null]],
    e: [[0, 0, '旧文案', 0]],
    pages: {
      demo: {
        secs: [
          {
            groups: [
              {
                items: [
                  {
                    kind: 'r-weapon',
                    key: 'item:123',
                    id: { nm: '示例枪' },
                    slots: [{ p: [[0, 0, 'a']] }],
                    st: [['cd', '90', '120'], ['stat', '韧性', 10]],
                  },
                ],
              },
            ],
          },
        ],
      },
    },
  };
  const em = engine.editMap(synthPack);
  assert.strictEqual(em.e[0][3], '示例枪 · 推荐说明', '3-segment review rid must intern label with item name');

  const demoItem = synthPack.pages.demo.secs[0].groups[0].items[0];
  const names = engine.itemNames(demoItem, synthPack);
  assert.ok(names.includes('萤火虫'), 'itemNames must include weapon perk names');
  const stTxt = engine.itemSearchText(demoItem, synthPack);
  assert.ok(stTxt.includes('基础冷却 90 [120] 秒') && stTxt.includes('韧性 +10'), 'itemSearchText must include item.st');

  const condHtml = engine.prose('{cond|条件：}\n第二行', null, synthPack, { rich: true, up: '../', eager: 0, refs: 0 });
  assert.strictEqual(condHtml, '<p><span class="cond">条件：</span><br>第二行</p>', 'prose must not double-wrap cond span');
  assert.strictEqual(engine.inline('[a\nb](https://example.com)', true), '[a\nb](https://example.com)', 'LINK must reject newlines');
}

if (require.main === module) {
  verifyEngineContracts();
  verifyPack(process.argv.slice(2));
} else {
  const { test } = require('./harness.cjs');
  test('recpack-equiv: all RecPack pages match render.py plain text and editMap', () => {
    verifyPack([]);
  });
  test('recpack-equiv: engine ver/rid/item.st/itemNames/condSpan contracts', () => {
    verifyEngineContracts();
  });
}
