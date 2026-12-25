'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const render = require(path.join(ROOT, 'site/builds/render.js'));
const source = require(path.join(ROOT, 'site/builds/source.js'));

const DIM_PREFIX = 'https://app.destinyitemmanager.com/loadouts?loadout=';

function loadGroundTruth() {
  const py = `
import glob, json, os, sys
sys.path.insert(0, os.path.join(${JSON.stringify(ROOT)}, 'tools'))
import dim, markup, migrate, shell

INHERITED = ('推荐人', '更新', '场景', '强度')
def solo_src(head, rec):
    got = dict(rec)
    got.pop('成员', None)
    for k in INHERITED:
        if k not in got and k in head:
            got[k] = head[k]
    return migrate.write(got).rstrip('\\n')

out = {}
for path in sorted(glob.glob(os.path.join(shell.BUILD_DIR, 's29-*', '*.json'))):
    slug = os.path.basename(path)[:-5]
    rec = migrate.load(path)
    members = list(rec.get('成员') or ())
    base_url = '%s/builds/view/index.html?id=s29/%s' % (shell.SITE_URL, slug)
    if members:
        out[slug] = {
            'set': len(members),
            'members': [
                {
                    'md': markup.uncolor(solo_src(rec, m)),
                    'dim': dim.loadout(m, '%s#set-%d' % (base_url, i)),
                }
                for i, m in enumerate(members, 1)
            ],
        }
    else:
        out[slug] = {
            'set': 0,
            'members': [
                {
                    'md': markup.uncolor(migrate.write(rec)),
                    'dim': dim.loadout(rec, base_url),
                }
            ],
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

function firstDiff(want, got) {
  const a = want.split('\n');
  const b = got.split('\n');
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      return `line ${i + 1}:\n  want: ${JSON.stringify(a[i])}\n  got : ${JSON.stringify(b[i])}`;
    }
  }
  return `length mismatch: want=${want.length}, got=${got.length}`;
}

function main() {
  const gzPath = path.join(ROOT, 'site/builds/shards/s29.json.gz');
  const gzBuf = fs.readFileSync(gzPath);
  const shard = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf-8'));

  const truth = loadGroundTruth();
  const slugs = Object.keys(truth).sort();
  assert.ok(slugs.length >= 254, `expected >= 254 s29 builds, got ${slugs.length}`);

  let totalMembers = 0;
  const failures = [];

  for (const slug of slugs) {
    const exp = truth[slug];
    const build = shard.builds[slug];
    if (!build) {
      failures.push(`${slug}: missing from s29.json.gz`);
      continue;
    }
    if (build.set !== exp.set) {
      failures.push(`${slug}: set mismatch want=${exp.set} got=${build.set}`);
      continue;
    }

    const html = render.renderBuildHtml(build, shard, slug, { up: '../../' });
    if (!html || html.indexOf('<h1>') === -1) {
      failures.push(`${slug}: renderBuildHtml missing <h1>`);
    }

    for (let i = 0; i < exp.members.length; i++) {
      totalMembers++;
      const gotMd = render.toMarkdown(build, i, shard.pool);
      const wantMd = exp.members[i].md;
      if (gotMd !== wantMd) {
        failures.push(`${slug}[${i}] toMarkdown mismatch: ${firstDiff(wantMd, gotMd)}`);
        continue;
      }

      const lacking = source.lacking(gotMd);
      if (!Array.isArray(lacking) || lacking.length !== 0) {
        failures.push(`${slug}[${i}] source.lacking() non-empty: ${JSON.stringify(lacking)}`);
        continue;
      }

      const url = render.dimUrl(build.members[i].dim);
      if (!url.startsWith(DIM_PREFIX)) {
        failures.push(`${slug}[${i}] dimUrl missing prefix: ${url.slice(0, 60)}`);
        continue;
      }
      const decoded = JSON.parse(decodeURIComponent(url.slice(DIM_PREFIX.length)));
      try {
        assert.deepStrictEqual(decoded, exp.members[i].dim);
      } catch (err) {
        failures.push(`${slug}[${i}] dimUrl mismatch: ${err.message}`);
      }
    }
  }

  if (failures.length) {
    const msg = `FAIL: ${failures.length} mismatches across ${slugs.length} builds:\n` +
      failures.slice(0, 10).map((f) => '  ' + f).join('\n');
    if (require.main === module) {
      console.error(msg);
      process.exit(1);
    }
    throw new Error(msg);
  }

  if (require.main === module) {
    console.log(
      `PASS: ${slugs.length}/${slugs.length} builds (${totalMembers} members) — ` +
      `toMarkdown 100% byte-identical, source.lacking()=[], dimUrl field-by-field equal ` +
      `(s29.json.gz ${(gzBuf.length / 1024).toFixed(1)} KB)`
    );
  }
}

if (require.main === module) {
  main();
} else {
  const vm = require('vm');
  const { test, funcSource, FULL_BUILD } = require('./harness.cjs');
  test('builds-equiv: all s29 builds match toMarkdown, source.lacking(), and dimUrl', () => {
    main();
  });

  test('builds/render: blocks javascript: author links and handles prototype-key slugs in bootView', async () => {
    const gzPath = path.join(ROOT, 'site/builds/shards/s29.json.gz');
    const shard = JSON.parse(zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf-8'));
    const slug = Object.keys(shard.builds)[0];
    const sample = JSON.parse(JSON.stringify(shard.builds[slug]));
    sample.by = [
      ['安全作者', 'https://space.bilibili.com/1'],
      ['恶意作者', 'javascript:alert(1)'],
      ['协议注入', 'data:text/html,<svg onload=alert(1)>'],
    ];
    const html = render.renderBuildHtml(sample, shard, slug, { up: '../../' });
    assert.match(html, /<a class="who" href="https:\/\/space\.bilibili\.com\/1"/);
    assert.doesNotMatch(html, /javascript:/i);
    assert.doesNotMatch(html, /data:text\/html/i);
    assert.match(html, /<span class="who"><span class="nm">恶意作者<\/span><\/span>/);

    const prevWindow = global.window;
    const prevLocation = global.location;
    try {
      const mainEl = {
        className: 'b-arc',
        innerHTML: '',
        dataset: { shards: '{"s29":"1"}', seasons: '{"s29":"S29"}' },
        removeAttribute() {},
      };
      global.window = { starsideBoot: { loadGz: () => Promise.resolve(shard) } };
      global.location = { search: '?id=s29/constructor' };
      const res = await render.bootView(mainEl);
      assert.equal(res, null);
      assert.match(mainEl.innerHTML, /配装不存在或已下架/);
    } finally {
      global.window = prevWindow;
      global.location = prevLocation;
    }
  });

  test('poster/app.js: renderInline parses balanced-paren links in linear time without ReDoS', () => {
    const ctx = {
      state: { autoColor: false },
      AUTO_TERMS: [],
      VALID_TOKENS: {},
      esc: (s) => String(s),
      autoColorPlain: (s) => s,
    };
    vm.createContext(ctx);
    vm.runInContext(funcSource('poster/app.js', 'renderInline') + '\nthis.renderInline = renderInline;', ctx);
    const t0 = performance.now();
    const evil = '[a](' + 'a'.repeat(60);
    assert.equal(ctx.renderInline(evil), evil);
    const dt = performance.now() - t0;
    assert.ok(dt < 5, `60-char unclosed markdown link took ${dt.toFixed(2)} ms (>= 5 ms)`);
    assert.equal(
      ctx.renderInline('[Wiki](https://en.wikipedia.org/wiki/Foo_(bar))'),
      '<span class="ps-link">Wiki</span>'
    );
  });

  test('tier/app.js: addFilteredToBench locks confirming and readCustomImage resolves null safely on failures', async () => {
    let confirmCalls = 0;
    let resolveConfirm = null;
    const ctxTier = {
      confirming: false,
      filteredItems: () => Array.from({ length: 201 }, (_, i) => ({ id: 'i' + i })),
      showToast() {},
      getDialog: () => Promise.resolve({
        confirm() {
          confirmCalls++;
          return new Promise((r) => { resolveConfirm = r; });
        },
      }),
      document: {
        createDocumentFragment: () => ({ appendChild() {} }),
        createElement: () => ({ width: 0, height: 0, getContext: () => null }),
      },
      placedMap: Object.create(null),
      state: { bench: [] },
      activeTileById: Object.create(null),
      benchEl: { appendChild() {} },
      makeTile: () => ({}),
      syncLibPlaced() {},
      syncBenchChrome() {},
      makeId: () => 'u:1',
      FileReader: function () {
        this.readAsDataURL = () => {
          this.result = 'data:image/png;base64,AA==';
          this.onload();
        };
      },
      Image: function () {
        this.width = 0;
        this.height = 0;
        Object.defineProperty(this, 'src', {
          set: () => { if (this.onload) this.onload(); },
        });
      },
    };
    const tierSrc = fs.readFileSync(path.join(ROOT, 'site/tier/app.js'), 'utf8');
    const addFnMatch = /async function addFilteredToBench\(\)[\s\S]*?\n  \}/.exec(tierSrc);
    assert.ok(addFnMatch, 'tier/app.js 里应包含 addFilteredToBench');
    vm.createContext(ctxTier);
    vm.runInContext(
      addFnMatch[0] + '\n' +
      funcSource('tier/app.js', 'readCustomImage') + '\nthis.f = { addFilteredToBench, readCustomImage };',
      ctxTier
    );
    const p1 = ctxTier.f.addFilteredToBench();
    const p2 = ctxTier.f.addFilteredToBench();
    await new Promise((r) => setImmediate(r));
    assert.equal(confirmCalls, 1, 'concurrent addFilteredToBench must not open duplicate confirm dialog');
    resolveConfirm(false);
    await Promise.all([p1, p2]);
    assert.equal(ctxTier.confirming, false);

    const imgZero = await ctxTier.f.readCustomImage({ name: 'empty.svg' });
    assert.equal(imgZero, null, '0-dimension image must resolve null instead of throwing/hanging');
  });

  test('only real header fields and class sections supply build identities and required fields', () => {
    const valid = FULL_BUILD('猎人').replace('职业：猎人', '职业：猎人#1');
    const at = valid.indexOf('\n\n## 职业');
    const header = valid.slice(0, at), cls = valid.slice(at);
    const noise = '\n\n## 审核意见\n职业：术士\n核心：错误\n合集：是\n推荐人：乙 | example.com';
    const reviewed = header + noise + cls;
    assert.deepEqual(source.lacking(reviewed), []);
    assert.equal(source.isSet(reviewed), false);
    assert.deepEqual(source.same(reviewed), ['猎人', '甲', '猎人', '烈日', '星界夜鹰']);
    assert.deepEqual(source.summary(reviewed).cores, ['星界夜鹰']);
    for (const [key, label] of [['推荐人', '推荐人'], ['场景', '场景'], ['强度', '强度'],
      ['分支', '属性'], ['核心', '核心'], ['职业', '职业']]) {
      const missing = valid.replace(new RegExp(`^${key}：.*$`, 'm'), '');
      assert.ok(source.lacking(missing + '\n\n## 注解\n' + key + '：假值').includes(label), key);
    }
    assert.ok(source.lacking(header + '\n职业：猎人').includes('职业'));
    assert.ok(source.lacking(header + '\n职业：猎人' + cls).length);
    assert.ok(source.lacking(valid.replace('超能：', '超能：\n推荐人：')).length);
    assert.ok(source.lacking(header + '\n推荐人：' + cls).length);
    assert.ok(source.lacking(valid + '\n# 另一份').length);
  });

  test('builds/source.js: collection summary().tag returns deduplicated union of member tags', () => {
    const md = '# 合集\n合集：是\n推荐人：A\n更新：2026.1.1\n场景：突袭\n强度：meta\n'
      + '# 一\n分支：烈日\n标签：输出、机制\n核心：X\n## 职业\n职业：猎人\n'
      + '# 二\n分支：虚空\n标签：机制、五壮举\n核心：Y\n## 职业\n职业：泰坦\n';
    assert.equal(source.summary(md).tag, '输出、机制、五壮举');
  });

  test('builds/render.js: 10-tuple pool emits 4-segment data-d and Scheme A armor labels', () => {
    const shard = {
      season: 's29',
      seasonCn: '凯旋纪念碑',
      pool: {
        k0: ['猎人', 'elements/class-abilities', 'sec-1', '', 'a.webp', '', '', null, '猎人', '1'],
        k1: ['狼群弹药', 'exotic-weapon', 'sec-2', '', 'b.webp', '', '', '异域词条', '狼群弹药', '1959135343'],
        k2: ['模组', 'armor-mods', 'sec-3', '', 'c.webp', '', '', '胸甲', '模组', '999'],
      },
      clsPool: { '猎人': 'k0' },
      elemPool: {},
      moves: {},
      arts: {},
    };
    const build = {
      set: 0, u: '2026.1.1', tr: 'meta', by: [['A']], sc: ['突袭'],
      members: [{
        t: '测试', cls: '猎人', clsKey: 'k0', br: '烈日', core: 'k1',
        dim: { id: 'starside' },
        slots: {
          exGun: ['k1', ['k1']],
          parts: { '护臂': ['k2'], '胸甲': ['k2'], '腿部': ['k2'] },
        },
      }],
    };
    const html = render.renderBuildHtml(build, shard, 'test-4seg', { up: '../../' });
    assert.ok(html.includes('data-d="exotic-weapon&#9;狼群弹药&#9;异域词条&#9;1959135343"'), html);
    assert.ok(html.includes('<span>臂铠</span>'), '护臂 should render as 臂铠');
    assert.ok(html.includes('<span>胸甲</span>'), '胸甲 should render as 胸甲');
    assert.ok(html.includes('<span>腿甲</span>'), '腿部 should render as 腿甲');
    assert.doesNotMatch(html, /胸部护甲|腿部护甲/);
  });

  test('single builds need a dated header, skill rows (even empty) and six ordered stats in their own sections', () => {
    const full = FULL_BUILD('单套');
    assert.deepEqual(source.lacking(full), []);
    for (const field of ['更新', '超能', '星相', '碎片', '六维']) {
      const line = full.match(new RegExp(`^${field}：.*$`, 'm'))[0];
      const misplaced = full.replace(line, '') + '\n' + line;
      assert.ok(source.lacking(misplaced).some(s => s.includes(field)), field);
    }
    for (const bad of ['26.9.1', '2026/9/1', '2026.123.1', '2026.9.01x']) {
      assert.ok(source.lacking(full.replace('2026.9.1', bad)).some(s => s.includes('更新')));
    }
    for (const bad of ['生命 ~', '近战 ~ ｜ 生命 ~', '生命 ~ ｜ 近战 ~ ｜ 手雷 ~', '生命 ~ | 近战 ~']) {
      assert.ok(source.lacking(full.replace('生命 ~ ｜ 近战 ~', bad)).some(s => s.includes('六维')));
    }
  });

  test('collections require a distinct header, complete members and valid optional member authors', () => {
    const top = '# 合集\n合集：是\n推荐人：甲\n更新：2026.9.1\n场景：突袭\n强度：强力';
    const member = '\n' + FULL_BUILD('一套')
      .replace('推荐人：甲\n更新：2026.9.1\n场景：突袭', '描述：清怪').replace('强度：强力\n', '');
    const by = member.replace('描述：', '推荐人：乙\n描述：');
    assert.deepEqual(source.lacking(top + member + by), []);
    assert.ok(source.lacking(top.replace('推荐人：甲', '') + member + by).includes('推荐人'));
    assert.ok(source.lacking(top + member + by.replace('推荐人：乙', '推荐人：乙 | example.com')).some((s) => s.includes('推荐人')));
    const partial = member.replace('描述：清怪', '') + '\n\n## 注解\n描述：清怪';
    assert.ok(source.lacking(top + member + member + partial).includes('第 3 套的使用场景'));
    assert.ok(source.lacking(top + member + member.replace('职业：猎人', '') + '\n职业：猎人')
      .includes('第 2 套的职业'));
    const noDate = top.replace('更新：2026.9.1\n', '');
    assert.ok(source.lacking(noDate + member + member.replace('描述：', '更新：2026.9.1\n描述：')).some(s => s.includes('更新')));
    for (const field of ['超能', '星相', '碎片', '六维']) {
      const missing = member.replace(new RegExp(`^${field}：.*$`, 'm'), '');
      assert.ok(source.lacking(top + member + missing).some(s => s.includes(`第 2 套的${field}`)));
    }
  });

  test('builds/source.js: lacking() validates recommender URLs while allowing plain names and https links', () => {
    const mk = (...byLines) => FULL_BUILD('测试配装').replace('推荐人：甲', byLines.join('\n'));

    assert.deepEqual(source.lacking(mk('推荐人：余是猫')), []);
    assert.deepEqual(source.lacking(mk('推荐人：余是猫 | https://space.bilibili.com/123')), []);
    assert.deepEqual(source.lacking(mk('推荐人：余是猫 | http://example.com/u?a=1&b=2')), []);

    for (const bad of [
      '推荐人：恶意 | javascript:alert(1)',
      '推荐人：恶意 | data:text/html,<svg>',
      '推荐人：恶意 | https://example.com/"onclick=1',
      '推荐人：恶意 | https://example.com/<tag>',
      '推荐人：恶意 | https://example.com/a\\b',
      '推荐人：恶意 | https://example.com/\x01',
      '推荐人：恶意 | https://example.com/a | extra',
      '推荐人： | https://example.com',
    ]) {
      const lack = source.lacking(mk(bad));
      assert.ok(lack.length > 0, `expected lacking() to reject ${JSON.stringify(bad)}`);
    }

    const multiBad = source.lacking(mk('推荐人：正常作者', '推荐人：第二作者 | javascript:alert(1)'));
    assert.ok(multiBad.length > 0, 'second recommender line with javascript: URL must also be rejected');
  });
}
