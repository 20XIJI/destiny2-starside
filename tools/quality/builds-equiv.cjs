'use strict';
/* I5 等价对账：对全部 254 份 references/builds/s29-*.json 逐套校验
   1) render.js::toMarkdown() 与 Python uncolor(migrate.write() / solo_src()) 100% 字节一致
   2) builds/source.js::lacking() 对每份生成的 Markdown 均返回 []
   3) render.js::dimUrl() 解码后的 Loadout JSON 与 tools/dim.py::loadout() 逐字段相等 */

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
  const { test } = require('./harness.cjs');
  test('builds-equiv: all s29 builds match toMarkdown, source.lacking(), and dimUrl', () => {
    main();
  });
}
