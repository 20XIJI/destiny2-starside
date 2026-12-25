---
paths:
  - "functions/**/*"
  - "site/admin/**/*"
  - "tools/sync.py"
  - "tools/build-terms.py"
  - "tools/editmap.py"
  - "tools/ship.sh"
  - "tools/ship.py"
---

# 后端与在线编辑台

管那支云函数与 `/admin/` 那一屏：访问计数、点赞、投稿、认证、角色、四张核心表（全库 7 张集合）、
就地编辑、审核台，以及本机与库之间的对账。
改 `functions/api/`、`admin/` 下任一文件、`tools/sync.py` 或 `tools/build-terms.py`
之前读这一份。

改发布链或云函数之前必跑 `npm test`。站点全局的机制与闸门在 `AGENTS.md`。


站点只有一个后端：`functions/api/`，一支 Node 云函数挂在 CloudBase 的 HTTP 访问
服务上（`https://<envId>.service.tcloudbase.com/api`），管三件事：访问计数、配装
点赞、配装投稿。入口 `functions/api/index.js` 按域转发到 `functions/api/routes/{auth,edits,builds,rotation}.js`。前端一律用裸 `fetch` 打它，**不引 CloudBase 的 JS SDK**：那份
runtime 比整站首屏还大。

接口地址以 `shell.API` 为构建期主定义（`admin/shared.js` 与 `functions/api/` 同环境 `envId` 同步配置）。资料页由 `shell.foot()` 带上，配装子系统由 `convert-build.py` 写进 `builds/view/index.html` 的 `view.bundle.js` 脚本标签、`builds/index.html` / `builds/sets/index.html` 的 `likes.js` 脚本标签以及填表页投稿按钮 `#send` 的 `data-api`。
手写的首页 `index.html` 要跟着改，`check_shell.py` 的不变片段表里有 `shell.HIT`。

| 动作 | 请求 | 落在哪 |
|---|---|---|
| 访问计数 | `POST {a:"hit"}` | `counters/stat` 一条 doc：`pv` 累计、`d.<日>` 当日 |
| 读计数 | `GET ?a=stats` | 首页页脚那句「今日 X 位访客 · 累计 Y」 |
| 点赞 | `POST {a:"like",id,actor,seq,before,on}` / `GET ?a=likes` | `likes` 的聚合数；`counters` 的浏览器状态 |
| 投稿 | `POST {a:"sub",md}` | `subs`，`ok` 三档：0 待审、1 通过、-1 驳回 |
| 编辑台读写 | `POST {a:"boot"/"body"/"chg"/"pend"/"edits"/"emark"/"eds"…}` | 带 Bearer，见《在线编辑台》 |
| 本机对账 | `POST {a:"pull"/"push"/"list"/"mark"/"landed"/"drop"/"rekey",k}`，记录那一路 `rpull`/`rpush`/`rdrop`/`rlanded` | 要 `ADMIN_TOKEN` |

本机那几个动作要 `k`，与云函数的 `ADMIN_TOKEN` 环境变量比对。
没配 ADMIN_TOKEN 就一概拒，不给「没设就放行」那条路。那等于把待审队列与
状态位开给所有人。编辑台那一串走 `Authorization: Bearer`，判权见下一节。

令牌只有 `.env.local` 一处（已 gitignore，样板见 `.env.example`）：
`cloudbaserc.json` 写 `{{env.ADMIN_TOKEN}}`，`tcb fn deploy` 读那个文件注进函数，
`tools/sync.py` 也从那里现读，不必 export。新机器上照 `.env.example` 填一份再
`tcb fn deploy api --force`。

envId 不进环境变量：它写在 `shell.API` 里、要落进每个页面的产出，本来就是
公开的，静态托管域名里就有它。

访问计数全部装在 `counters/stat` 这一条 doc 里：计费按数据库调用次数算，不按
记录条数，所以一次访问要写的累计 `pv` 与当日 `d[today]` 合在同一次 update 上，
`_.inc` 逐字段自增、原子且并发安全。页面级热度不自己存，看 CDN 控制台的 URL
排行。那是静态托管本来就在记的，免费。点赞的聚合数存在 `likes`：一套一条，
`_id` 即「赛季_slug」，字段是 `n`。每个浏览器与配装的状态另存 `counters`，
以两者的哈希为键，事务内同时更新状态、序号与聚合数。

那一发 POST 不写 content-type：字符串正文缺省是 text/plain，属于跨域的简单请求，
不必先发一次 OPTIONS 预检。云函数不看 content-type，一律把正文当 JSON 解；网关带
`isBase64Encoded` 转交的先解 base64，`npm test` 钉着两种事件读出同一个结果。

同一个浏览器每天在可见页首次访问时记录 `svd`（存天），并按 `1/11` 概率向后端发送一次
`POST {a:"hit",s:0}`，后端对应每次 `_.inc(11)`（11 与 10 互质，个位数自然变化）。
`localStorage` 不可用或页面不可见时跳过上报，不再放大无效写库。落在计数窗口外、页面
又没有 `<span id="sv">` 时一个请求都不发。

首页那句数字在浏览器里存十分钟：`svt` 存「日期|取到时刻|文本」，过期或跨日时优先读
静态托管 `rotation/stats.json`（走 `tcbgw` 缓存，0 云函数/0 DB；404 时回退 `?a=stats`
并触发后端补发）。云函数在 `hit` 写库且距上次发布满 10 分钟时顺带刷新 `rotation/stats.json`；
静态快照日期落后于今天时前端将今日数显示为 0。

配装赞数被动进页优先读静态托管 `rotation/likes.json`（404 回退 `?a=likes`），客户端仍按
每自然小时缓存一份 `lkm`；仅在用户主动点攒或后台删除配装时由云函数刷新 `rotation/likes.json`，
且用户点完赞后的当次刷新直连 `?a=likes` 确保立刻看到最新赞数。页面从 localStorage 读取
点赞状态和待确认操作，用 IndexedDB 事务串行化跨标签的状态变更。写入结果未知时保留
操作，刷新后仍可点击重试；后端按浏览器身份与序号去重，重复请求不再改变聚合数。
旧版本地点赞状态在首次操作时迁移。IndexedDB 不可用时显示错误、不发送写入；
清除本地数据后无法找回原身份。公开接口仍可伪造身份，状态记录按浏览器与配装增长。

数只有运行时才知道，生成器只出带 `data-like` 的空位。详情页给按钮，索引页只给
数字：卡片整张是 `<a>`，里面套 `<button>` 不成立。协议更新须先部署云函数、再发布页面；
旧页面在新云函数上不能点赞，刷新到新版后恢复。

点赞与「复制配装」挂在标题那一行的右端（`.id-row` 里的 `.head-acts`）。它们是
对整套配装的操作，与标题同级；挂在推荐者下面时读者会以为赞的是那个人。赛季分片存各套的
`descMd`/`notesMd`/`verdictMd` 与槽位结构，点击「复制配装」时由 `builds/render.js::toMarkdown()`
现场拼回剥掉着色标记的标准源稿并写入剪贴板（无 Clipboard API 时降级展开 `pre.src-fallback` 选中），
粘回配装工具可直接导入。

配装源稿（markdown 那一形）的形状在 JS 这一侧只有 `builds/source.js` 一份：头部怎么读、
合集怎么切、套数上限、缺了哪几项（`lacking()`）、指纹取哪五项（`same()`）、库里的 `_id`
怎么拼（`id()`）。填表页挡投稿、审核台列「缺 …」、云函数算指纹，读的都是它；
`functions/api/source.js` 是 `build-terms.py` 复制过去的，**不手改**，两份逐字相同由
`npm test` 钉住。Python 那一侧是 `migrate.py` 与 `convert-build.py` 的 `split_set()`，
两边在全部真源稿上判读一致由 `check_quality.py` 的 `BuildSourceShape` 钉住。

单套用 `# ` 标出名字，在首个分节前填推荐人、更新（`YYYY.M.D`）、场景、强度、分支和核心。
推荐人可写多行，每行都要有名字，链接可省。注解、审核意见里的同名文字既不能补必填项，
也不计入指纹。

合集在总头写 `合集：是`，填合集名、推荐人、更新、场景和强度。每个成员另起 `# `，分别填
名称、描述（使用场景）、分支和核心。成员不能替总头或另一套补字段。

单套和每个合集成员都在 `## 职业` 下填职业，保留超能、星相、碎片三行（值可空）。
`## 六维` 下的 `六维：` 用 `｜` 分成六格，依次以生命、近战、手雷、超能、职业、武器开头。

场景与强度挡投稿，不进指纹。缺了 `convert-build.py` 当场中止、卡住整次构建，所以
填表页必须挡住；但它们是站上的目录分法，改一次不该让审过一轮的稿子认不出自己那一份，
与审核意见同一条理由。指纹因此仍是五项，改场景与强度不必跑 `rekey`。

同一套配装的判据就是那五项（名字、推荐人、职业、分支、核心），不按装备算。改一把枪
就成了另一套，而再投的人多半是想更新同一份。审核意见也不进这五项：它是站方后来加
上去的话，进了指纹会让审过一轮的稿子认不出自己那一份，而它一个字都不影响这是不是同一
套配装。重投时按下面的规则匹配：

| 先前那一份 | 怎么办 |
|---|---|
| 还在待审 | 登录后仅覆盖同 `uid` 的本人待审稿。匿名重投同一正文只返回 `dup: 1`，正文不同则另建待审稿，不覆盖已有稿件 |
| 已经上站 | 先查 `docs.key`，旧正文没有 `key` 时用正文算指纹。命中即记为更新，沿用 `season`、`slug`，通过时保留原 `landed` |
| 已通过但尚无正文 | 没有匹配正文时，按 `season`、`slug` 分组，每组只取 `(at, _id)` 最新的普通通过稿，从 `md` 重算指纹。旧的 `subs.key` 和目标已有正文的历史投稿不参与匹配 |

匿名投稿只统计没有 `uid` 或 `uid` 为空的普通待审稿，不计登录投稿和待下线记录。
同一指纹最多 3 份，全站最多 200 份。队列已满时仍可重投相同正文确认收件。

更新那一路不另开 slug：换一个 slug 等于站上多出一份重复的配装，点赞数也跟着
甩掉（点赞的 `_id` 就是「赛季_slug」）。通过时除了标状态，还把正文直接写进
`docs`。`sync.py` 的 `land()` 只写盘上没有的，已经在站上的那一份它不碰；写进 `docs`
之后走的是与资料页同一条对账路，库变了、盘没变，下一次 sync 自然拉下来。

所以一套更新过的配装在 `subs` 里有两条以上 `ok=1` 的投稿，指着同一个 `season`/`slug`。
审核台按那两截只出一行，取最后通过的那条（`builds()`），不然同一套配装列成几行。
改名或放弃修改只更新 `docs.key`。每份投稿的 `subs.key` 对应自己的正文，不随配装改名。

改了 `source.js` 里 `same()` 的取法之后要跑一次 `{a:"rekey",k:…}`：同步更新 `subs.key` 与 `docs(builds/*).key`。与 `sync.py --seed` 同一类，平时不用。

限流走 HTTP 网关的 `qpsPolicy`，不在函数里自己写：单 IP 5 QPS、总量 50。

### 轮换商店：定时写静态托管

光尘商店（含艾达-1 每周着色器）、老九与周常活动轮换的数据，**访客打开页面不调云函数**。云函数的
定时器抓完写库，再用 `@cloudbase/manager-node` 把同一份 payload 上传到静态托管的
`destiny2-starside/rotation/eververse.json`、`rotation/xur.json` 与 `rotation/activities.json`，
`eververse/app.js` 与 `assets/rota.js` 同源读这三份。新加一类轮换数据照这条走，不给页面开云函数读接口。

| 触发 | 写什么 |
|---|---|
| `eververse-daily-0103`（`0 3 1,2 * * * *`）、`eververse-daily-0110`（`0 10 1 * * * *`） | `counters/rotation`（供艾达源故障时同周期保底）+ `rotation/eververse.json` |
| `xur-sat-0103`（`0 3 1 * * 6 *`）、`xur-sat-retry`（`0 3 2,3 * * 6 *`） | `counters/xur`（外层 `catch` 调 `recordStale()` 写 `stale`；`shopStale()` 校验 `resetAt + 4min < now`）+ `rotation/xur.json` |
| `weekly-wed-0103`（`0 3 1 * * 3 *`）、`weekly-wed-retry`（`0 10 1,2 * * 3 *`） | `counters/weekly`（外层 `catch` 调 `recordStale()` 写 `stale` 与 `modifiersError`）+ `rotation/activities.json` |
| 编辑台「同步商店」（`sync_rotation`、`sync_xur`、`sync_weekly`，`lv >= 2`） | 同上，手动补一次 |

上传凭证取运行时注入的 `TENCENTCLOUD_SECRETID` / `SECRETKEY` / `SESSIONTOKEN`。函数的执行
角色没有托管桶写权限时上传报错，定时器回执 `ok: 0`，库已写入、托管上仍是旧文件。

`rotation/{eververse,xur,activities,stats,likes}.json` 五份云端快照都不在 `site/` 的发布清单里
（`deploy.py` 的 `SKIP`，`.gitignore` 同列）：本机调试写出的快照不要发上去覆盖线上较新
数据。`deploy.py --all --prune` 执行时先把本地已存在的上述快照拷入临时 staging 目录以防
远端被 `prune` 清空，并在发布完成后当场调一次 `sync_rotation`、`sync_xur`、`sync_weekly`、
`stats` 与 `likes`（带 `republish: true`）重新发布。

页面请求带 `?v=<最近一档定时同步的时刻>`：过了同步点 URL 就变，浏览器不会拿同步前那份缓存。

### 在线编辑台

`/admin/` 是站内一个不链不收录的页面（`noindex`，不进 `shell.pages()`、不进搜索、
首页不给卡片）。编辑与审核都在线上做，落盘、构建与部署仍在本机：闸门是 Python，
搬不上云函数。

九个文件手写，不进生成器：`admin/index.html`、`admin/shared.js`、`admin/admin.js`、`admin/sky.js`、`admin/style.css`、`admin/dialect.js`、`admin/edit.js`、`admin/edit-studio.js`、`admin/edit.css`；
另有生成物 `admin/terms.json.gz`（含 `mech` 词表与 `tokenMeta` 中文分组色板）与 `admin/pages.js`。颜色、字体只引 `assets/site.css` 的
token，按钮、列表、收件箱与登录页都写在 `admin/style.css`，页内工作台写在 `admin/edit.css`，不借资料页的 `.op` /
`.toggle`（理由见 design.md 五之二）。

#### 库是工作副本，git 是发布本

库里有两个工作副本，编辑台读写的是它们；仓库里的才是发布本：

| 集合 | 一条是什么 | 发布本 |
|---|---|---|
| `docs` | 一篇源稿 | `references/` 下的 `.md` 与配装的 `.json`（`git ls-files references \| wc -l` 即篇数） |
| `recs` | 一条记录上站内写的文字 | `data/authored/mechanics/*.json` 与 `data/authored/reviews/{aegis,lgpig}.json` 里那条记录的站内字段 |

两边没有合并逻辑，只有覆盖，方向由 `tools/sync.py` 的**三方比**定：除了盘上与
库里两份，还在 `.git/starside-sync.json` 里记一份「上次对完账时每篇（每条）的 hash」
当基线，与 `refs/deploy` 同一个道理：它记的是这台机器对到哪儿了，不入库、不跨机器。
两个集合走同一张判定表（`sync.plan()`）。

| 盘 | 库 | 做什么 |
|---|---|---|
| 变了 | 没变 | 推上去 |
| 没变 | 变了 | 拉下来 |
| 变了 | 变了 | 当场报出是哪几篇，一个字不动 |
| 删了 | 没人动 | 库里跟着删 |
| 删了 | 有人改过 | 算撞车 |
| 新加一篇 | 没有 | 推上去，库里没东西可丢 |

只比 hash 不记基线的话，「不同」永远推不出方向。那样一次推就会把线上刚通过的
改动静默覆盖掉，而它从来没落过盘，git 历史上一点痕迹都没有。批量改动与新增条目
在本地做更顺手，这条基线就是让那件事不必靠「改之前记得先拉」这种纪律。

撞车时把库里那份写在 `<路径>.md.remote` 旁边好逐字比（`references/` 走「全忽略 +
白名单」，`.remote` 不是 `.md`，不会入库），比过之后 `--mine` 或 `--theirs` 择一，
两者都顺手清掉那个 `.remote`。撞车那几篇的基线不动。记了下一轮就分不出方向。

`_id` 即源稿在 `references/` 下的相对路径去掉扩展名（`docs/boss-hp`、
`keys/exotic-weapon`、`builds/s29-凯旋纪念碑/xxx-warlock`），换算只有 `id_of` / `path_of`
两处，后者用 `realpath` 挡穿越：`_id` 从库里来，而库是联网的那一侧。
源稿分两处（`docs/` 散文与表、`keys/` 主键骨架），`_id` 因此带着目录名。

配装盘上是结构化记录，库里、编辑台、填表页与云函数的指纹认的都是 markdown，
`sync.py` 在边界上互转：`db_form()` 把盘上那份写成 markdown（`migrate.write`），
三方比的 hash 按它算；`as_source()` 把库里那份与投稿解析成记录落盘。落盘要经
markdown → 记录 → markdown 走一趟，规范出来与库里不同时 `fetch()` 把规范的那一份
推回去，两边从此逐字相同。

`recs` 的 `_id` 是域隔离、分片无关的 `<domain>/<EntityRef>`（`mechanics/item:999767358`、`reviews/aegis/item:70083888`、`reviews/lgpig/item:70083888`、`mechanics/site:mod-ammo-gen`），
与页面出处表里写的同一个；`json` 是 `authored.domain_flat()` 导出的扁平表 `{字段路径: 文字}`
的 `facts.canon()`：键按码位排序、紧凑分隔。云函数的 `canon()` 与它逐字节相同，
`npm test` 拿全部真记录两边比；`sync.py` 读到不是规范写法的一条即报错。可编辑域与字段
白名单由单一真相 `data/authored/schema/rec-fields.json` 声明（禁止存 `""`）。拉下来由
`authored.apply_rec()` 写回 `data/authored/` 对应分片（`mechanics/*.json` 或 `reviews/{aegis,lgpig}.json`，清空可选字段直接删除键，整条记录为空时删除记录键），不触碰 `data/catalog/`。当远端新建了本地尚未写过站内文字（`domain_flat == {}`）且实体存在于 `data/catalog/` 或 `data/authored/entities.json` 时，`sync_recs()` 以 `EMPTY_REC_HASH = sha1('{}')` 传入 `plan(EMPTY_REC_HASH, r, EMPTY_REC_HASH)` 走 `pull` 首次落盘并写基线。撞车的记录不写旁置文件，逐格把两边的文字打在终端里，`--mine` / `--theirs` 同样认记录的 `_id`。

日常一轮就是 `tools/ship.sh "提交信息"`（转发至 `tools/ship.py`），按序跑完并在末尾并行部署与推送，任一步失败即停：

```
python3 tools/build.py --normalize-only
python3 tools/sync.py
python3 tools/build.py
python3 tools/run_tests.py --all
node tools/verify_site.cjs --all
# 安全暂存（git add -u + 已知目录白名单未追踪文件，遇游离文件即中止）&& git commit
# 以下两步并行执行：
python3 tools/deploy.py --no-sync
git push --porcelain
```

前导 `sync.py` 负责三方对账并检查冲突；若拉回了新的线上改动，构建、测试与提交都会顺带纳入，不会漏出本次发布。

#### 认证：裸 HTTP，不引 SDK

身份认证 v2 本身就是 HTTP 接口，`fetch` 直打
`https://<envId>.api.tcloudbasegateway.com`：`POST /auth/v1/signin` 带用户名密码
拿令牌，`POST /auth/v1/token` 用 `refresh_token` 换新的。**不引 `@cloudbase/js-sdk`**：
auth-only 入口 65 KB gzip、全量 136 KB，而整站首屏才 48 KB。

只有账号密码一条，没有自助注册。账号由管理员在云开发控制台的「用户管理」页
手工建，注册用户免费、不限量。网关默认策略对任何自注册的注册用户都放行云函数，
少一条注册入口就少一整类要挡的东西；十几个内部编辑者也用不着自助。

`access_token` 2 小时、`refresh_token` 30 天，都存 `localStorage`。被拒一次就拿
refresh 换一遍再打，重试只放一次：换完还被拒就是真的过期了，落回登录框。30 天是
认证服务允许的上限（客户端配置 `RefreshTokenExpiresIn`，范围 1800～2592000 秒）。

同一账号的并发会话数不限：客户端配置 `MaxDevice` 为 `-1`，读写走
`tcb api tcb DescribeClient` / `ModifyClient`（增量更新，只传 `Id` 与要改的字段）。
限成 1 时新登录顶掉旧会话：本机 `npm start` 与线上是两个源、`localStorage` 不共享，
两边各登一次就互相踢掉，手机与电脑同理。`0` 按 User-Agent 区分，同一个浏览器开
本机与线上仍算一台，一样互踢。

只有登录真的失效才清令牌、回登录框，判据是 `refresh()` 报 `forbidden`：认证服务拒了
刷新，或刷新之后云函数仍回 `forbidden`。断网与业务报错保留令牌、原样报出。同一页
并发的刷新共用一次；拒之前 `sa_rt` 已被别的标签页换掉的，用那一页换回来的令牌。
`refresh()`、`call()`、`authDenied()`、`tokenExpired()`、`MSG`、`loadGzJson()` 与 `wantTerms()` 统一定义在 `admin/shared.js`，`admin.js`、`edit.js` 与 `edit-studio.js` 共用同一份实现，`npm test` 钉住行为。

网关那个身份认证开关不能开：它按路径生效，一开，`/api` 上的访问计数、点赞、
投稿全都要带凭证。校验放进函数自己做：拿到 `Authorization: Bearer` 就打一次
`GET /auth/v1/user/me` 换 uid，结果按令牌在函数实例内存里缓存五分钟，与
`likeMap()` 缓存赞数同一套写法，这次往返因此与请求数脱钩。**不自己解 JWT 验签**：
要拿 JWKS、要处理轮换，换不出东西。

登录成功 ≠ 是编辑者。网关默认策略对任何自注册的注册用户都放行云函数，所以
身份由认证服务给，权限由 `editors` 这张白名单给，缺一条都不行。账号怎么来的不影响
系统：控制台手工建注册用户（免费、不限量）也行，本人自注册也行；没进白名单的人
登录后页面上写着自己的 uid，管理员照着加一行。**不走组织成员**：那条按人头收费，
换来的隔离粒度这个场景用不上。

#### 角色是一个整数

`editors` 里的 `lv`：1 编辑、2 审核员、3 管理员、4 超管。判权是一次 `>=`，
不建权限矩阵。整张 `editors` 表归超管：看名单与改名单是同一层的事，`LEVEL.eds`
与编辑台上「编辑者」那枚标签同一个门槛，不靠前端藏。

| 动作 | 门槛 |
|---|---|
| 读源稿、存草稿、提交待审 | `lv >= 1` |
| 通过 / 驳回（文档改动与配装投稿） | `lv >= 2` |
| 看编辑者名单、加人、改名、改角色、移除 | `lv >= 4`，且只能动 `lv` 严格低于自己的人 |
| 落盘、构建、部署 | 不在线上，只在本机 |

每个动作的门槛只有 `functions/api/index.js` 的 `LEVEL` 一张表，`route()` 进分支前
判一次；分支体只留业务，不再各自 `await who(event, N)`。表里 `null` 是公开（连令牌
都不要），数字是 `who()` 的门槛，`'admin'` 走 `ADMIN_TOKEN`。新增一个动作忘了在表里
写门槛，`npm test` 当场报——那一条按表遍历，断言每个非公开动作无凭据时都被拒。

改名与加人是同一个动作（`op:'set'` 对已存在的 uid 走 `update`），编辑者那一屏的行内
给一枚「改名」，级别原样带回去——那个动作一次写整条，不带 `lv` 会被当成「改成 undefined」
挡下来。**改的只是这张白名单**：记录里的 `by`/`okBy` 是当时那个名字的副本，改完不回溯，
旧记录照旧写着旧名字。

最后一行那半句一句话钉住两件事：管理员动不了超管，也造不出第二个超管。
**不做范围权限**（某人只能改配装、不能改资料页），`lv` 一维。

`.env.local` 里那个 `ADMIN_TOKEN` 解析成 **`lv 5`**，压在四级之上，兼作破窗钥匙：
`sync.py` 用它，第一个超管也靠它进管理页加进库。必须高于 4：判权那条是「只能动
`lv` 严格低于自己的」，破窗若也是 4 就造不出超管，引导整个走不通。移除一个人就是删行，不设停用位。记录里
存的 `by`/`okBy` 是名字字符串不是引用，删了不会让历史悬空。

#### 四张表

```
docs     { _id, md, meta, key?, at, by, hash, landed, landedVersion?, landingPending?, prevMd? }  一篇一条，配装首次变脏时记 prevMd 供 bdiscard 回退
recs     { _id, json, at, by, hash, landed }              一条记录一条，站内文字的工作副本
edits    { _id, doc, op?, blk, cell, before, after, anchor?, ctx, by, uid, at, ok, okBy }
         { _id, doc, rec, path, label, kind: 'rec', before, after, … }   记录上的一格
editors  { _id: uid, name, lv, at }
```

四张表的 `at` 都是 `toISOString()` 写的 UTC，编辑台由 `admin.js` 的 `when()` 换成北京时间显示。

`docs` 与 `recs` 的 `landed` 是**上次对完账时那一版的 hash**，只有 `tools/sync.py` 写得动它
（推上去时顺手写，别的由对账末尾补）。`hash != landed` 即「线上改过、还没落盘」，
审核台据此把那一套摆进「通过」档。**判据挂在内容上，不挂在动作上**：存一位「改过了」
的话，改一版又改回原样就永远清不掉——三方比看到两边都没变，什么都不做。
线上编辑不改 `landed`。审核台仅在 `landed` 非空且与 `hash` 不同时提供放弃修改操作。

先更新 `api` 云函数，再运行新版 `sync.py`。若 `pull` 没有返回 `landedSnapshot: 2`，对账中止。
完整拉取时，缺少必填项或推荐人链接不合法的配装带有 `buildErrors`，列出问题。

首次从通过稿创建配装正文时，`push` 发送 `baseHash: ""`、规范化正文 `gz` 和
`approval: { id, hash }`。`id` 是投稿 `_id`，`hash` 是规范化前 `subs.md` 的 SHA-1。
云函数在创建正文的事务内核对投稿仍已通过、不是待下线记录，且赛季、链接标识和原文都未变。
正文已存在或审核结果与快照不符时返回 `conflict`，不发布旧稿。
通过稿建档成功返回 `{ok: 1, landedVersion}`，此时 `landed` 仍为空串。`sync.py` 写盘成功后，
才以回执中的 `landedVersion` 为 `baseLandedVersion` 发送 `landed`。普通 `push` 直接把
`landed` 设为所推正文的 SHA-1。

从库里拉取配装时，若规范化改变了正文，先 `push` 规范稿，带上原稿的 `baseHash` 和
`baseLandedVersion`。事务内核对正文和落盘版本，任一不符就返回 `conflict`。成功时保留原
`landed` 和对应的回退正文，返回新 `landedVersion`，写盘后用这个新版本确认。

首次建档和规范化回推都标记 `landingPending: true`。即使本地正文与库稿、基线相同，仍须补发
待确认的 `landed`。收到回执或直接从本机 `push` 后清除标记。

配装每次 `push` 和 `landed` 都生成新的 `landedVersion`，正文相同也换版本。
普通对账和 `--theirs` 从库里写回配装后，即使正文与上次 `landed` 相同，也要发回执。
例如 B 写盘后回执还在路上，审核员放弃 B 恢复 A；再次写盘 A 必须换版本，迟到的 B
才不能替换 A 成为回退点。
审核更新稿时，若目标正文不存在，`smark` 建档也生成新版本，避免接收已删除配装的旧回执。
修改已有正文则保留原版本。
`landed` 必须带上 `baseLandedVersion`，取本次预写返回的版本；没有预写时取 `pull` 读到的版本，
旧正文没有版本时传空串。
漏传或类型错误返回 `bad landed`，版本过期返回 `conflict`，旧回执不能改写新的回退点。
`sync.py` 随 `hash` 发送落盘正文 `gz`，与 `push` 一样用 gzip 压缩后转 Base64。
如果确认前线上又改了稿，云函数核对正文的 SHA-1，在同一事务里写入 `landed` 和 `prevMd`，
保留线上新稿。线上正文与落盘版本一致时，`landed` 可省略 `gz` 并清空 `prevMd`。
直接从本机 `push` 也清空 `prevMd`。

**并档只并在筛选与计数上，`state` 本身不动**：`buildActs()` 的保存、移至待下线、撤回
三枚按钮都按 `state` 分路——把 `live` 换成 `pass`，保存就写去 `subs`（改动落不了盘）、
移至待下线整个消失、撤回换成一枚后端必拒的死按钮。并档由 `bucket()` 一处做。

`docs` 与 `subs` 在编辑台首屏由单发 `boot` 一并带回（`boot` 与 `pull({ heads: 1 })` 排除 `md`/`prevMd`；已结单 `subs` 支持 `<at>|<_id>` 复合 `cursor` 翻页，每页 200 条，且 `boot` 单独保留全部活跃 `drop: 1, ok: 1` 记录供 `builds()` 标 `dropping`）；`push`/`bsave`/`smark` 写入配装文档时同步持久化 `docs.meta` 轻摘要，`boot` 优先直读 `docs.meta`，列表阶段不下发整篇 `md`，点开进入收件箱再走 `body` 按需取正文。改动历史（`edits` 中 `ok != 0`）按需走 `edits { closed: 1, cursor? }` 复合游标 `<at>|<_id>` 分页拉取（每页 200 条，兼容纯 `<at>` 游标）。`builds.js` 与 `edits.js` 的复合游标解析、降序比较与切片统一复用 `functions/api/index.js` 导出的 `parseCursor`、`cmpDesc`、`afterCursor`、`makeCursor`。前端在发请求前先解码 JWT `exp`，距过期不足 60 秒时先静默刷新；云函数对 `@cloudbase/manager-node`、`eververse.js` 与 `xur.js` 按需 `require`，响应头带 `access-control-max-age: 86400`。

一处改动一条记录，不是一份文稿。`op` 支持 `replace`（缺省，提交和通过时都要求原有分节标题保持单行、非空、同级）、`insert_after`（纯 `docs/` 表行或块新增，表行严校验列数与 `cellSafe`）、`delete`（纯 `docs/` 删行或块，禁删合并表首行破坏 `rowspan`，提交和审核均拒绝单独或跨行删除 `docs/seasons` 年份标题）与 `reorder`（`keys/*` 榜单页不含 `artifact-mods`/`armor-sets`，以及 `docs/pve-farming` 的 `卡片：` 行，允许调序、移出与受控新增 `^\d+  \S+` 武器行）。`blk` 是源稿行号、`cell` 是格号（`-1` 即整块），`anchor: { sect, rowId }` 用于跨版本重定位消歧。`chg_batch`（`lv >= 1`，上限 30 条）支持本地草稿篮批量提交并逐条回报结果；`edrop`（`lv >= 1`）允许本人撤回尚未审核的 `ok: 0` 待审记录。同一个人在同一 `(doc, op, blk, cell)`（`insert_after` 除外）或 `(rec, path)` 只留一条待审，重改即覆盖；`insert_after` 每次新增独立待审记录（仅显式传 `editId` 时更新对应记录），审核 `emark` 允许同一锚点行并存多条 `insert_after` 并按提交顺序依次插入。

表格里的一格在提交时（`chg`）顺手记下 `ctx: { head, cells, id }`：表头各格、这一行
各格与这一行叫什么（`dialect.js` 的 `rowOf()`，首格留空即向上合并，身份是合并到的首格
加第二格）。记在提交这一刻：结案之后那一行可能被改掉或删掉，记录里的上下文仍对得上当时
改的是什么。`pend` 带 `judge` 时，定位得到的那几格按当前正文重取一次，审的人看到的是
此刻的整行；定位不到的沿用提交时那份。整块改动与记录那一路没有 `ctx`。

`boot` 和 `pend` 返回待审提案的内容版本。审核台提交
`{a:"emark",jobs:[{id,ok,version},…]}`，通过、驳回和跨页驳回都带上展示时的 `version`。
事务内逐条核对；同一 ID 的内容已变更时，整批回滚，刷新后重新审核。
成功后更新 `S.edits` 和 `badges()`：含通过项时重发 `pend` 重判本页剩余提案，纯驳回时原地剔除已驳回条目并保留 `PEND_MD`。冲突或网络结果不明时保留本地状态、重拉队列核实，
不自动重发；忙碌期间禁用本页审核按钮并显示回执。

结案不清内容：`before`/`after` 各是一格，留着就是历史，「改动记录」那一页看的
就是它。同篇其余待审也不再整批驳回：它们改的是别处，与这一处无关；存整篇快照
时「同一篇有两份待审」天然互斥，那时通过一份就得把别人那一处连内容一起抹掉。

全站只有一种编辑方式：三个资料生成器都戴了 `data-b`，整篇快照那条路（`put`）
与块列表编辑器一起删掉了。早先那批快照形状的已结案记录仍留在库里，`histBody(e)` 按
记录有没有 `after` 分两支读。

`edits` 的 `ok` 仍只有 0 待审、1 通过、-1 驳回三档；未提交的编辑草稿暂存在浏览器本地草稿篮（`localStorage` 的 `sa_studio_drafts_v1`），可在停靠式工作台里集中复核后走 `chg_batch` 批量提交或单条提交。

定位先按 `before` 原文匹配，`blk`/`cell` 只当同一文本出现多处时的消歧。
提交时验一次、通过时再验一次：那一处的原文已经不是原样了，提交回 `stale`、
通过回 `conflict`，记录原样留着：`before`/`after` 都还在，审的人看得见两边
分别要改成什么，提的人也找得回自己写了什么。

表格那一行里的回车就地并成 `\\`，两处都做。编辑框里按回车直接插 `\\`、粘进来的
多行也就地并掉（`edit.js`），云函数收改动与通过改动时再各并一道（`chg` 与 `emark`，
判据是那一行以 `|` 开头）。**不拒收，直接改对**：「格内换行写两个反斜杠」这条只写在
源稿语法里，编辑的人没有理由知道；而混进一个真换行，那一行写回正文时裂成两行、格数
少一半，`npm run build` 当场中止，卡住的是整次部署，编辑那一侧却一点异样都看不到。

先信块号会静默改错格：读者看到的页面是上次部署的产物，库里通过的改动往前
插了一个块之后，块号整体偏移，而原文与行身份不会。同一套规则管两处：页面上 DOM 反查源稿，
以及审核时在当前正文里定位。
页面 hash 与库不同的时候，`edit.js` 对表格格按行身份 `rowId` + 分节 `sect` 定位（含已通过待上线 `done` 改名回溯、偏移行邻列交叉印证与分节内唯一原文兜底），直接取库里该格当前正文作 `before`，已修改过的格子仍可继续二次编辑；整块改动按偏移行（含 `done` 续改）或唯一原文匹配，无法唯一确认时拒绝盲猜并提示等待新版页面。涂色与本人待审续写也核对原 DOM，
不会把涂色后的新旧拼接内容当底稿。

通过即把那一处替换进 `docs` 的正文，只换那一格、不重拼整行。整行重拼会让改一个
字的提交在 git diff 上标红一整行；写回按 `cellSpans()` 给的区间替换，两侧的空格
原样留着。

权限不足回 `no permission`，令牌失效才回 `forbidden`。两件事共用一个词时，前端会
把权限不足也当成令牌过期去换一张再打，`lv` 不够的人点一下白跑三趟，报出来的话还看不出
是权限问题。

#### 主键页：改记录上的一格

主键页（`references/keys/` 那 23 页）的表格与记录那几段，文字在 `data/` 的记录上，
源稿里只有主键。生成器渲染一段记录上的文字时经 `tools/editmap.py` 登记出处
（记录 + 字段路径），给那个元素戴上 `data-e`：3 个非 RecPack 静态主键页
（`armor-mods`、`armor-sets`、`artifact-mods`）把出处表落成同目录的 `edit.json`，
只在编辑态才加载；其余 20 个 `recpack.RECPACK_PAGES` 记录块页将出处表与 `recs` 校验
内嵌进 `site/assets/rec/<slug>.json.gz`，编辑态由 `window.starsideEngine.editMap()` 读出。
`data-e` 按页面上出现的先后编号，新出处写成空串（「已出现的最大号 + 1」），
指回前面某一处的才写号，全站 gzip 因此只涨 1% 上下；解码在 `edit.js` 的 `decode()`。
几段拼成的一处写几个号（异域说明由装备与宿主几条记录的正文拼成，两位作者同一栏的
推荐），点开是一个字段一个框。

出处表一项是 `[记录, 字段路径, 构建时的值, 标签]`，另记本页每条记录那一份的 hash。
开编辑态时 `pend` 把这些 hash 带上，库里不同的那几条整条带回：那几格的底稿取库里的，
页面上涂成「待上站」。记录上的待审按记录与路径认，不按页：同一格在几页上都有，
从哪一页提的每一页都涂上；通过、重建之后引用它的每一页一起变。

提交走 `chg` 带 `rec`/`path`：定位就是路径，不做原文匹配；提交时与通过时各验一次
那一格此刻的文字等于 `before`，不等即 `stale` / `conflict`。可编辑域、字段白名单、多行散文字段与必填规则由单一真相 `data/authored/schema/rec-fields.json` 声明，经 `tools/build-terms.py` 逐字节复制至 `functions/api/rec-schema.json`（由 `check_quality.py` 与 `api.cjs` 钉死等价）：覆盖 `mechanics`（`details`/`when`/`cost`/`attr_delta`/`source`/`season`/`update`/`kind`/`tags`、`enhanced/*/details`、`weaponTypes/*/details`）、`reviews/aegis` 与 `reviews/lgpig`。命中白名单且 `before === ''` 时，即使 `recs` 库中尚无该记录文档也允许通过 `emark` 自动建档（`landed: ''`）；将可选字段清空为 `""` 时 `edits.js` 执行 `delete flat[path]`（禁止写 `""`）。对必填字段（`rec-fields.json` 的 `"*"` 或 `"doc:keys/armor-sets"` 规则、合并表首行首格）置空直接拒为 `empty forbidden`（本机 `authored.apply_rec_to_store()` 同源校验并 `markup.die()`）。

竖线按那一格此刻的文字判，不按提交的那一页：同一格在几页上都有，`rows.expand()`
展开成 markdown 表的那几页（护甲模组、刷取清单）里多一个分隔符那一行就多一格，
`npm run build` 当场中止。原文里本来就有裸竖线的放行（它没被画进表格，不然现在就
构建不过），没有的一律挡，要写就用全角｜。记录里的真换行照收，展开成表时由生成器
换成格内换行。

主键页的 `data-b` 是展开之后的行号，与库里那份骨架对不上，所以 `edit.js` 在主键页上
散文一律按原文认、不走「hash 相等即信行号」那条捷径；源稿里认不出原文的块（行标题、
从主键现算的列）编辑态下不挂可点的样式。

#### 就地编辑

登录之后在任意资料页上直接点、直接改，不必先去 `/admin/`。这条路在这个仓库
成立的理由很具体：`convert-doc.py` 的逐字保真闸门保证产出剥掉标签后与源稿逐字相等，
所以页面上任何一段可见文本都能反查回源稿；而属性不进保真比对，生成器可以给块
戳定位标记，闸门一个字不用改。

引子在 `shell.EDIT`，有令牌、且这一页带 `main[data-src]` 才拉 `admin/edit.js`，
没登录的读者只多下这一行。判据要连 `data-src` 一起看：只看令牌的话，填表页、
索引页与首页也会各下一份 `edit.js`，而它们改不动任何源稿，`edit.js` 进去第一件事
就是 return；编辑台把填表页当 iframe 载进来，每换一条配装就会白下一次 `edit.js`。
相对前缀从 `site.css` 那个 `<link>` 上现取：页面深浅不一，写死 `../` 会在
`elements/arc/` 这种两层的页面上指错；所以按 `assets/site.css` `<link>` 推导相对根路径。
它与 `HIT` 分成两段：那个 IIFE 里有 early return，接在后面会被跳过。
手写的首页 `index.html` 要跟着改，`check_shell.py` 的不变片段表里有 `shell.EDIT`。

三个资料生成器都戴标记：`convert-doc`、`convert-artifact-mods`、`convert-armor-sets`。

配装详情页也戴 `data-src`，但走另一条路，由 `<main>` 上的 `data-kind` 分：资料页
`doc` 逐格改，配装页 `build` 整篇替换。配装页没有 `data-b`，逐字保真闸门也不覆盖它，
逐格无从落脚也无从校验，所以那一枚「编辑」开的是一层铺满视口的遮罩，里面按
`isSet()` 载单套或合集填表页，保存走 `bsave`——与审核台详情格里那一套是同一个动作、
同一个落点，不新开状态流。单套还是合集由 `shared.js` 导出的 `slotOf()` 答，它读的是
`builds/source.js` 的 `isSet()`，不在 `edit.js` 里抄第二份：它与 `convert-build.py` 的
`split_set()` 必须一致。

底稿走 `pend` 带 `md` 那一路现拉，**不拿 `builds/render.js::toMarkdown()` 的复制输出**：它是
剥过着色标记的，存回去会把整套配装的着色洗掉。保存的回执要写明
「这一页要等本机落盘、构建再部署才更新」——页面是构建产物，存完一个字都不会变。

**索引页与填表页一律不戴 `data-src`**：填表页被编辑台当 iframe 载进来，戴上就是每换
一条配装白下一次 `edit.js`。

开编辑态只等一发：

开编辑态时 `edit.js` 按需注入 `dialect.js`、`source.js`、`shared.js` 与停靠式工作台 `admin/edit-studio.js`（负责所见即所得富文本、本地草稿篮 `sa_studio_drafts_v1`、表行/块模板增删与榜单调序），未登录读者 0 KB 编辑负载；`edit.js` 与 `shared.js` 对齐 pre-load 认证校验，`terms.json.gz` 采用顶层 `"ver"` 与 `g3` 键并缓存在 `starside-data-v2`。`admin/terms.json.gz` 经 `starsideBoot.load()` 懒加载供页内工作台与 `/admin/` 审核台共用 `shared.lint()` 提示；`edit.js` 同步切换 `document.documentElement` 与 `document.body` 的 `.se-on` 类（联动 `rota.js` 展开源表、`chart.js` 重绘以及 `.rg-boss-note-empty`/`.r-empty-slot`/`.set-meta-empty` 空槽显隐）。`lv === 1` 在配装页点击「编辑」走 `sub`（带 `baseId`）提交修订进审核台。

定位标记戳在块级元素上（`<tr>` `<p>` `<li>` `<dt>` `<dd>` `<h2>` `<h4>`），`data-b`
的值是源稿行号，多行的段落写成区间。`<main data-src="docs/<slug>" data-src-hash="…">`：
`data-src` 是这一篇在库里的 `_id`（产出目录 `elements/arc` 与源稿路径 `keys/arc` 不是
同一个），`data-src-hash` 是构建时那份源稿的 sha1，与库里 `docs` 那一条的 `hash` 同一个
算法，要在 `land()` 改写链接之前算。

部署空窗现算，不存状态。`edits` 仍只有 0/1/-1 三档，没有「已上站」那一档。通过
之后那一处就该像没标记过一样，存一位状态会随迭代积出一堆陈旧标记。判法是：
`data-src-hash` 与库里的 `hash` 相等就没有待上站的改动，一处都不必比；不等才把该篇
`ok=1` 的记录取回来（`pend` 带 `stale`），判据是页面上这一格显示的正是它的 `before`。
库里早就是 `after` 了，拿库里比永远相等。

`data-b` 落盘前改写成增量（`markup.delta_bmarks`，在 `shell.emit()` 一处，四个
生成器共用那个出口）。文档顺序里行号单调递增，绝对值是一串互不相同的四位数、gzip
压不动，差值多在个位数且大量重复：神器模组页因此从 +13.0% 降到 +2.7%，护甲套装页从
+10.7% 降到 +2.8%，全站 +1.3%。区间写成「差+跨度」。解码在 `edit.js` 的 `decode()`，
按文档顺序累加。倒退即中止：那说明产出顺序与源稿行号的顺序对不上了，解码会静默
指错块，而页面上看不出来。

`vocab.py` 捕获说明片段时要剥掉 `data-b`：它是反查源稿用的行号，落进
`builds/desc-{live,form}.json.gz` 的悬停面板里没有用处，只会让那份文件白涨一截。

格号不落进 HTML，用 DOM 的 `cellIndex` 现取：4339 行表格约三万五千格，逐格戳要
多出几十 KB。合并行没有 `<th scope="row">`，`cellIndex` 整体前移一位，源稿格号
= `cellIndex + 1`，判据与列组隐藏那两条规则同源。

连号就不戳：一张表的行在源稿里本来连着，413 行的表逐行戳一遍要多一千多字节
gzip。省掉的那些由「没有 `data-b` 的 `<tr>` 就是上一行 +1」补回来，而生成器只在
这条成立时才省。表头那一行必戳，所以每张表的第一个 `<tr>` 必然带号，这条规则不会
跨表接到上一张去；行组分界行（`|---|`）占一行却不出 `<tr>`，它后面那行也照旧带号。
全站合计 +0.87% gzip。

源稿方言、文档重定位与表格谓词只有两份实现：Python 的
`markup.py`（`OPEN`、`cells()`、`inline()`），JS 的 `admin/dialect.js`（`scan()`、
`cellSpans()`、`cells()`、`paint()`、`cellSafe()`，以及统一供 `edit.js`、`edit-studio.js` 与云函数复用的
`locateDocEdit()`、`isTableRule()`、`firstCellEmpty()`、`isGroupHeaderRow()`、`isNumericCell()`、
`sectionNamesAt()`、`anchorRowMatches()`、`esc()`、`safeUrl()`）。跨语言没法共用源码，两份是下限。
JS 那一侧由 `shared.js`、`admin.js`、`edit.js`、`edit-studio.js`、填表页的 `form.js` 与云函数共用同一个文件；
云函数只 `require` 得到自己目录下的东西，所以 `functions/api/dialect.js` 是构建复制
过去的，**不手改**，两份逐字相同由 `npm test` 钉住。

五处曾有分歧的地方各选定了一种，判据写在 `dialect.js` 的注释里：只有 `{token|` 才
开一层，深度钳在 0，行首不许有空白（直接返回 `null`，不先 trim），只剥半角空格，
首尾各去一个 `|`。选定的这一种与合并前的实现在全部 4563 行语料上结果逐字相同。

云函数收改动与通过改动时按 `cellSafe()` 验新文字：裸 `{`、孤立的 `}`、没闭合的标记
一律拒，改一格时深度 0 上的竖线也拒。判据与切格同一份，`见 { 注 | 旁 }` 里那个竖线
在深度 0 上，写进去那一行就多一格。

`check_quality.py` 的 `CellSplitting` 拿全部真表格行断言「源稿还落在两份都认的形状
里」；`tools/quality/{api,admin,edit-studio}.cjs` 管 JS 那一份与云函数、审核台、页内工作台的行为，以及「没有哪个消费方又抄了一份
回去」。

产出里的裸标签正则会被标记打断。`vocab.py` 的 `ITEM` 匹配产出元素时统一容忍属性（`<tr(?![^>]*class="lane")[^>]*>`、`<article class="mod"[^>]*>`、`<article class="set"[^>]*>`、`<article class="[^"]*\brec\b[^"]*"[^>]*>`）。新加标记之后要扫一遍还有没有别处按裸标签认产出。

涂色两档，17% alpha：待审琥珀 `#ffbb48`、已通过待上站青 `#4fd6e0`，写在
`admin/edit.css` 的 `--se-*`。`edit.js` 的 `shade()` 只按 `ok` 分这两态，
页面遮罩上没有冲突那一档：冲突要靠 `pend` 带回的 `judge` 才判得准，
那一路只落在编辑台（资料页改动的「冲突」数与那几条的提示）。**不挂 `--accent`**：它逐页被覆盖成
六种元素色（护甲模组页金、增益减益页紫、配装页按分支），而遮罩是站点工具，得在
三十个页面上长一个样。八档色阶染的是文字不是格子底，背景这条通道让得出来。
避开红与绿：红撞 `--c-health` 且与洋红 ΔE 6.9，绿与青 ΔE 11.3，两对都视作同色。

新值换进原位，旧值紧随其后，两半都是渲染态。一边源稿一边成品看不出改了什么。
新值由 `edit.js` 的 `show()` 近似渲染（`paint()` 加格内换行、图标、链接、粗体四样），
旧值直接用页面上原本那一份，它是生成器渲染的，忠实。表格里落成下一行：列宽被
14 个页面的 `table-layout: fixed` 加写死的像素值钉住，左右并排会把两半各压成半列宽。

旧值保留自己的着色、整体压暗，不刷成中性灰：改一个 token 的着色时两半都带色
才比得出来。**不写「原为」二字**，划掉那一道已经说完了；提交人与状态落在 `.se-was` 里的 `.se-by` 小标签（`<人名> · 待审` / `· 待上线`），并在 `chart.js` 读表时通过忽略 `.se-was` / `[data-se-ignore]` 避免干扰图表数值解析。

涂色那两条必须 `!important`。格子的底色由 `.gen tbody tr[data-band="1"] > td`
这类 (0,3,1) 的选择器给，单类的 `.se-hit` 只有 (0,1,0)，压不过；`boss-hp` 的 61 处
合并行全带 `data-band`，不加就静默不显形。与 `site.css` 里 `[hidden]` 那条同一类
问题：遮罩要盖住的是各页各样的规则，不加就得逐页重述一遍。

页内停靠式所见即所得工作台（`admin/edit-studio.js`）提供实时富文本编辑、着色 token 色板、本地草稿篮（`sa_studio_drafts_v1`，支持 `chg_batch` 批量提交）、表行/块增删与榜单调序：
- **装备图标选择器与受保护图标**：编辑态下可按需加载 `weapons/index.json.gz` 检索并插入/替换装备图标（`.se-img-gear`），页面私有图标（技能、首领等）渲染为不可编辑的锁定芯片（`.se-img-locked`），由 `blockedSpans()` 保护序列化区段防止误删。
- **实时提示**：`{res|90% 减伤}` 少一个花括号、token 写错一个字母，在实时预览与 `shared.lint()` 提示下当场就露；提示不拦截，真闸门是本机那套 Python。行为由 `tools/quality/edit-studio.cjs` 离线回归覆盖。

#### 编辑台的版面：列表与收件箱

三个标签：审核 N / 记录 / 编辑者（编辑者只给超级管理员，`LEVEL.eds` 同一个门槛）。
审核与记录两屏各有两种版面：默认是列表；点开一条换成收件箱，左边队列、右边详情，
「← 列表」、Esc 与浏览器的返回键都回到列表。从列表点开压一格历史，收件箱里换条、
审完跳下一条就地改写：审完一条按返回回到的是列表，不是上一条已经处理完的详情。
历史当场写，不等视图过渡的回调：那个回调是异步的，点开之后马上按返回会退掉前一格。
地址栏只带 `?b=`（配装）或 `?p=`（资料页）：指的是同一条稿子，两个人看的是同一样东西；
筛选是各人当时的看法，不进链接。

审核一屏把配装投稿与资料页改动排进同一条队列。顶上是五档状态条（待审 → 通过 →
完成，岔出去的待移除与驳回），它是一级筛选，一次看一档；计数答的是全台的进度，不跟着
类型、场景、职业与搜索走。资料页只在待审一档出现，一页一行；按场景或职业筛时问的是
配装，资料页不列。待审一档先来先审，别的档新的在前。队列的次序配装在前、资料页在后，
J / K 与「通过并继续」都按它走。等待时长一律按小时计，从 `at` 算起（`ssave` 会改写
投稿的 `at`，审核员保存过的从保存那一刻重算）。

收件箱右边那一格的骨架固定在 `admin/index.html` 里：页头 / `#stage` / `#pane` / 页脚。
填表页的 iframe 建一次就常驻在 `#stage` 里（单套与合集各一个），只有队列、页头、
`#pane` 与页脚清空重建：iframe 一旦被 append 进重建过的容器就是重新挂载，浏览器照规范
把整页再载一遍。填表页载进来之后收掉自己的站头与页脚，高度随内容走、不出第二条
滚动条；版心照它自己的（`FORM_WRAP`：单套 1060、合集 1356；`FORM_MIN`：单套 1104、合集 1400），右栏更宽时两侧留白居中，页头与它共用
同一根左缘；右栏窄过它的最小宽度时整格横向滚。页头吸顶，动作排在右上角，回执跟着
按钮走。

界面文案按编辑与审核员的视角写：通过档写「待上线」、待移除档写「待下线」，不出现
发版、本机、落盘这类只在站长那一侧用得到的词。

资料页一律写标题与分组，不写 `docs/boss-hp` 这种路径：读者看到的是一个个资料页。
标题、分组与父页由 `admin/pages.js` 给（`build-terms.py` 生成），从三处现成数据拼出来，
各管一段：

| 出处 | 管什么 |
|---|---|
| 首页 `index.html` 的 `.group-label` | 有哪几个大组，每组下又有哪几张卡 |
| 源稿的「路径：」 | `elements/<x>` 那 7 篇挂在职业分支详解下 |
| 源稿的「卡片：」 | `pve-farming` 列出的那几篇挂在它下面 |

两处嵌套的出处不同不是疏漏：职业分支详解那一族真的嵌在文件系统里，刷取指南
列的那几篇在站点根下、只是逻辑上属于它。硬要统一成一种就得改其中一页的渲染。挂不上任何
一处的（配色总览）落到「站务」。一行六列：`[_id, 标题, 页面路径, 分组, 父页, 更新]`。

资料页改动在右边一次列出该页的全部待审，各带发起者、复选框与逐处的通过／驳回，外加页头「全部通过」「全部驳回」「打开页面」及顶部批量条（「选无冲突项」「驳回陈旧项」「通过所选」「驳回所选」）。表格里的一格把整行连表头摆出来，改的那一格就地写成
原文与改后；位置写成「最后一愿 千语魅痕 · 生命值」，行与列的名字取自 `ctx`（见《四张表》），
没有 `ctx` 的整块改动与旧记录退回「第 N 行第 M 格」。列表与队列上的「冲突」数要拿
`pend` 带 `judge` 取（每页一次，`load()` 时清空重取），取回来之前只数得出同一格多份的
那一类；取失败就在那一格写「读取失败」，不当作没有冲突。

改动记录以时间为主轴，按结案的那一刻排（`emark` 结案时把 `at` 改写成结案时间），
可按结果、页面、人员筛与搜索。点一条在收件箱里看那一处的整行对照。

编辑者一屏一人一行：名字、UID、提交与审核计数、级别开关、改名与移除；右边一栏写每一级
能做什么，照 `LEVEL` 表。计数从已经拉进来的 `edits` 与 `subs` 现数，不另发请求：提交
按 `uid` 认，改名不影响；审核只记了名字，按当前名字认，改名之前审过的不计入。`eds`
那一路的 `forbidden` 说的是「动了同级或更高的人」，由这一屏自己翻，不走 `say()`：
那一条会当成登录失效清掉令牌。

#### 一键通过与两类冲突

「全部通过」在存在冲突（含文档区间重叠）时整页禁用，不自动跳过冲突；审核员可通过顶部批量条「选无冲突项」或手动勾选无冲突提案先局部通过，再逐处处理冲突项。

| | 怎么发生 | 挑什么 |
|---|---|---|
| 甲 · 同一处多份 | 两个人都改了同一行同一格 | 两份都基于同一版正文，挑哪份都落得下去 |
| 乙 · 底稿动过了 | 那一处的 `before` 在库里已经找不到（他提交之后、审之前，别人改同一格那条先通过了） | 候选里多一个「保持库里现状」，选它即全部驳回 |

甲类前端分个组就看得出来（按 `(行, 格)` 归堆，记录那一路按 `(记录, 路径)`），乙类
只有拿 `locate` 对着当前正文跑一遍才知道（记录那一路比库里那一格此刻的文字），所以
`pend` 带 `judge` 时由后端顺带判一次并标上 `stale`：那个判断只有 `locate` 做得准，
**不在前端再抄第四份切格与匹配**。

陈旧提案不重设底稿、不猜位置。保留原文与新文对照、驳回和保持现状，通过禁用。
提示「底稿已变，请回资料页重新提交」；页面还没部署新版时必须等待，刷新旧 HTML
不能解决。审核台不再按旧行号读一格、生成替代提案。

结案以单次 `emark` 事务为原子边界：云函数使用 `db.runTransaction(callback, 0)`，冲突不自动重试。N 条提案、D 篇文档/记录须满足 `N <= 49` 且 `2*N + 2*D + 2 <= 100`。审核台 `mark()` 通过 `chunkEmarkJobs()` 按该预算动态顺序拆批（同页纯文档改动最多 48 条一事务、纯驳回最多 49 条一事务、不同 `rec` 最多 24 条一事务），支持右栏单页复选框勾选部分通过/驳回、选无冲突项、一键驳回陈旧项与全部驳回；每批生效后即时更新 `S.edits`（含 `at`），有通过项时联动失效所有命中同 `rec` 的跨页 `PEND` 缓存，纯驳回时原地剔除条目并保留 `PEND_MD` 避免重拉正文；同时在队列与详情页按 `(rec, path)` 聚合展示跨页冲突告警。审核台针对 `insert_after`/`delete`/`reorder` 展示语义徽章、渲染行或名次变动表，并懒加载 `terms.json.gz` 在资料页改动与配装审核中展示 `shared.lint()` 告警与 `mountForm()` 跳过项告警。

#### 前端闸门是提示，不是拦截

`admin/terms.json.gz` 由 `tools/build-terms.py` 从现有的唯一真相导出，不另立词表：
`items.TERMS`（G1 正名、G2 token 唯一）、`check_terms.tint_classes`
（G4 token 有定义，同时是芯片的调色板）、`items.forward_terms()`（G3 正查，与构建
同一份；只参与反查的词不送）。改一处两边同时生效。芯片调色板取
`check_terms.tint_classes(site.css)` 与 `used_tokens()` 的交集，滤掉未在源稿中出现过的外壳与组件类，与 G5 色板页同一判据，避免误生成非法标记。

浏览器里另加两条本地闸门查不到的：花括号闭合，以及表格行的格数与表头一致。
切格要记花括号深度，`{ico|…}` 内部也有竖线。

三处照 Python 那一侧原样搬，少一条就满屏误报：

1. G3 的六处跳过（`items.hits_in()`）：键行与标题行、表格里行标题那一格、链接目标、
   `GUARD` 里更长的专名、已经在某个标记里的、表头行。表头行要跨块判：块是一行
   一个，分隔行落在下一块里，在块内看下一行永远判不出来，32 处列名曾因此被要求着色。
2. G4 按页判：站内每页再叠一层自己的样式表，`{ico|…}` 只在 `ability-cooldown` 有。
   只按 `site.css` 判会把九千多处整批报成没定义。`terms.json.gz` 只存相对 `site.css` 的增量。
3. G1 的 `KEEP` 白名单：`Destiny 2: Boss Damage` 这类官方专名整条放行，链接目标同理。

「该着色」那类提示只在编辑那一块时列出来，闭合的块只显示错误：一屏都挂着的话，
错误就淹没在提示里了。

等价关系由 `npm test` 钉住：`npm run build` 过得去的资料页源稿，前端闸门逐行跑一遍，「该着色」提示必须为零。

跑不动的留在本地：逐字保真、神器模组三个一组、每套 2 件 + 4 件、分节计数。
一篇改坏会让 `npm run build` 中止、卡住整次部署，办法是 `git checkout` 那一篇再回
库里驳回，**不为此在线上造第二套校验**。

#### 配装投稿

载进来的是可以改的填表页，不是一张只读的图。`builds/new/index.html` 本身就是
浏览器里的配装编辑器，`iframe` 载进来调 `window.starsideForm.load(md)` 即可；
装备写错、描述要润色，审的人改完再通过比打回去让人重投快得多。通过时用
`starsideForm.read()` 现读那一份带给 `smark`，落盘的是它，不是投的那一份。

**不替他按「预览配装」**：预览态下 `#sheet.preview` 把输入框与格子全设成
`pointer-events: none`，整页点不动，那就成了一张假表。那一页右下角自己带着这枚按钮，
想看成品点它即可。但「投稿」按钮要摘掉（`#send`），它在审核页里按一下就是再投一份。

赛季自动取当前这一季（`admin/pages.js` 的 `starsideBuilds.season`，
`build-terms.py` 照 `shell.SEASON` 现找源稿目录名）；新配装的 slug 默认预填「八位随机串-职业」（合集为「八位随机串-set」，职业从
源稿的 `职业：` 行现读），同时在审核动作条里提供可编辑输入框支持自定义。形状与查重照旧验在云函数：`^[a-z0-9][a-z0-9-]*$`、赛季
形如 `s29-…`、已通过的投稿与库里已有的源稿都不许撞；未改动的自动 slug 撞了由前端换一个随机串重试，自定义 slug 撞了直接报错。更新那一路不显示输入框并跳过查重：「已经存在」正是它要覆盖的那一份。
待审队列里存在多份同 `key` 非移除投稿时，列表与队列显示琥珀徽标 `同指纹 N 份待审`，配装详情顶部展示同指纹待审横幅并提供「查看」与「驳回对方」。

整批清空一次删完（`subs.where({ok:-1}).remove()`），不逐条 remove：33 条废稿逐条
就是 33 次串行往返、33 次计费调用。

已驳回的可以真删（`sdrop`）：单条 `lv >= 2`，**不带 id 的整批清空要 `lv >= 4`**。
一次抹掉几十条，手滑的代价与逐条不是一个量级。去重从不查 `ok=-1` 那一档：
`sub` 只在待审与已通过里找同一个 key，所以删掉废稿不会让它被当成新投稿重新收进来。
按装备算指纹的那一版不能删：那时重投的判据要靠旧记录认。

下线一套已上站的配装不走单独审核，由审核员（`lv >= 2`）直接调 `bdrop` 移至「待移除（待下线）」队列：事务内推进 `approvalClock` 并写入一条幂等的 `drop: 1, ok: 1` 记录（同套复用同一记录不产生双行），发版前可随时撤销下线（`smark(ok: 0)` 在事务内推进 `approvalClock` 并直接删除该条 `drop: 1` 记录，不留僵尸在驳回档）。标记待下线后，那一套从「完成」里收起（`builds()` 的 `going`），同套的待审与驳回投稿一并收起；撤销下线后回到「完成」。

配装列表支持 `lv >= 2` 多选批处理（含表头全选与 Shift 区间连选），走后端 `sbatch`（单次上限 30 条，服务端逐条复用 `smark`/`sdrop`/`bdrop`/`bdiscard` 事务逻辑并回报逐条结果，避免撞网关单 IP 5 QPS 限流）：待审档支持批量驳回与批量删除（**不做批量通过**）、通过档支持批量退回待审与批量放弃未上线修改、完成档支持批量移至待下线、待移除档支持批量撤销下线、驳回档支持批量撤回驳回与批量删除。

删除本身在本机：`sync.py` 每轮只读一次投稿列表，`sweep()` 先比本地稿与同步基线。
本地有改动或缺少基线时保留文件与基线，报「删除与本地修改冲突」，该目标不再参与普通
推拉，也不由旧通过投稿恢复。`--mine` 先驳回该目标全部已通过删除申请，再推本地稿；
`--theirs` 明确接受删除。无冲突删除先清远端、成功后才 unlink 本地并清基线。
远端失败不删本地；本地删除失败明确报告部分状态，重跑不猜，仍按三方比报冲突。
「库里没了就删盘上的」那条路不走，删除必须有通过的申请。

本地删稿触发 `drop` 时，云端在同一事务内核对正文、配装审批版本和已通过投稿，
再一起删除正文、已通过投稿与点赞。审批变动、正文冲突或事务超时都会回滚。
若本地和云端正文都已不存在，但同步基线和旧通过稿仍在，同步保留基线并报冲突。
确认删除用 `--mine` 清理旧稿；`--theirs` 仅在云端正文仍为空时用最新通过稿建档，再恢复本地和基线。
若建档回执丢失，盘上可能仍无文件，旧基线却与新建正文的 `hash` 相同。
如果 `landedVersion` 非空且 `landed` 为空，有旧基线时同步报冲突，保留云端正文，
用 `--theirs` 恢复本地文件；没有基线时同步自动从库里恢复。
旧配装没有 `landedVersion` 时仍按原来的三方比处理。

普通投稿的查询排除 `drop:1`（兼容旧记录没有 drop 字段），新投稿写 `drop:0`；
覆盖待审还要同时核对 id、key、ok 与类型，失败回 conflict。删除快照不能被保存或带 md 审核。

全量配装生成成功后，当当前赛季已无合集时 `convert-build.py` 按安全检查（非符号链接）删掉旧合集索引 `builds/sets/index.html`（`old_sets`）；首页残卡由现有成对闸门报错，手工撤卡后重跑。单套与合集详情走 `builds/view/index.html` 单壳 + 赛季分片，不产出逐套静态目录。

列表列到强度（meta／强力／创意）：它答的是「这套为什么被推荐」，与说「在队伍里
干什么」的标签不是一回事。

场景与职业是列表上两个下拉筛选。三张词表（职业、场景、分支）由 `admin/pages.js` 给，
`build-terms.py` 照 `markup.py` 那一份导，不在 `admin.js` 里另抄一遍，加一个分支或
场景只改那一处。

行的左缘那条 2px 亮边是该套配装的分支色（`admin/style.css` 的 `.br-*`）。行式不是
卡片式：一屏要扫六七十条，卡片得滚三屏，而卡上没地方写「待下线 / 线上已修改 /
缺少推荐人」这些审核才需要的东西。

「通过并继续」是一枚实底 `--c-strand` 按钮，与状态条上「通过」那一档同色。**不用
`--accent`**：编辑台里它管选中与焦点，拿来标通过会读成这枚被选中了。

审核台管所有配装。`lv === 1` 为只读视图。
`lv >= 2` 可保存、通过并继续、驳回、退回待审、撤回驳回、移至待下线（`bdrop`）、撤销下线（`smark(ok: 0)`）、放弃未上线修改、删除及列表多选批处理（`sbatch`，不含批量通过）。`sdrop` 只删待审稿和驳回稿，整批清空驳回稿需 `lv >= 4`。

审核台保存投稿时，`ssave` 带上看到的审核状态 `baseOk` 和原文 `baseHash`。
待审稿和驳回稿可以暂存半稿。已通过但未上站的稿件必须通过 `source.lacking()` 校验，
与 `smark`、`mark` 通过普通投稿和 `bsave` 保存已上站正文的要求一致。
已上站后只能用 `bsave` 改正文。保存期间审批状态变化或通过稿已建档，`ssave` 返回 `conflict`。

「放弃未上线修改」只对 `live && dirty` 的配装开放。`bdiscard` 必须带上审核员看到的
正文 `baseHash` 和回退点 `baseLanded`。云函数在同一事务中核对两者和 `prevMd` 的 SHA-1，
一致才还原，否则返回 `conflict`，保留新稿。`sync.py::land()` 遇 `as_source()` 失败记入 `failed` 并返回非零退出码。

通过与驳回都退得回待审（`smark` 发 `ok: 0`），所以这两枚都不问一声。通过那一档只在
落盘之前退得回：上了站之后盘上有源稿、站上有页面、点赞也挂上了 `_id`，只退库里的状态
会让两侧对不上且无人报出，那时要撤只有「移至待下线」。驳回那一档不受这一条管——它从来
没落过盘，哪怕记录带着已上站那一套的 `season`/`slug`（`updates` 那一路）也照样退得回。
撤回驳回之前查一次同 `key` 的待审：投稿人已经再投了一份时当场拒（「已有新的待审投稿」），
不然同一套会在队列里留两条，两条都通过就在站上多出一份重复配装。

默认停在待审一档：一进来就该是待办清单。状态词一档一个词：待审、通过（审过了还没
落盘）、完成（站上已经有了）、待移除、驳回；状态条每档数字下面写一句给编辑者看的说明
（等待审核、待上线、已上线、待下线、可撤回）。

已上站又被 `bsave` 改过的那些落进「通过」档——那一档答的就是「这一轮 sync 要发什么」，
两种来源同属一档。**档不多开一个，词分得开**：行上标「线上已修改」不标「通过」，
状态条上的计数照旧按五档走。本机直接落盘、`subs` 里没有投稿记录的那 20 套同理，判据只挂
`docs` 上，那一支自然覆盖到。

谁经手的记在三处，详情页头那一行读它们：`subs.okBy` 是通过／驳回／撤回的人（一条只留
最后一个，与 `edits` 那一侧一致），`subs.edBy` 是待审时在填表页里改过的人，
`docs.by` 是已上站之后改过的人（`smark` 更新那一路写通过的人，**不写「投稿更新」这类
状态词**：一个词摆在人名的位置上读起来像有个人叫这个名字，这一版是不是投稿更新来的
由 `sub.updates` 答）。**`edBy` 不能只认 `ssave`**：审的人多半改完直接点通过，
`smark` 那一路把填表页现读的正文带过来，与库里那份比一下就知道动没动，`cur` 本来就要读。
「改」取哪一份看这一套在哪一段：`hash != landed` 时取 `docs.by`，否则取 `subs.edBy`
——没改过时 `docs.by` 是 `sync.py` 写的「本机」，写出来没有信息。

在线只标状态，写盘只在本机：`sync.py` 的 `land()` 把库里标了 `ok=1` 且带着
season 与 slug、而盘上还没有的那些解析成记录，写成 `references/builds/<season>/<slug>.json`。
只写盘上没有的：重跑一次不该把已经改过的源稿按投稿原文盖回去。

#### 离线断言

着色与切格（`paint`、`cells`）在 `dialect.js`，`lint` 与公共凭据／填表桥接在 `shared.js`，都不碰 DOM：
`dialect.js` 导出为 `window.starsideDialect`，`shared.js` 按 `module.exports` 与
`window.starsideShared` 各导一份，`edit.js` 与 `admin.js` 直接用这两份，**不复制副本**。

离线回归集中在 `tools/quality/api.cjs`、`tools/quality/admin.cjs` 与 `tools/quality/edit-studio.cjs`（以及 `check_quality.py`），通过 `npm test` 统一执行：

1. `data-b` 指的行对得上：产出里每个带号的块，文本按保真那套归一化之后与源稿
   对应行逐字相等。这一条连「没有 `data-b` 的 `<tr>` 就是上一行 +1」一起验了。
2. 切格：`markup.cells()` 与 `admin/dialect.js` 拿全部真表格行对。
3. `locateDocEdit()` / `patch()`：改一格只动那一行、邻格不动、两侧空格原样留着；
   原文对不上即冲突；同一文本多处时按 `anchor`/`blk` 挑，块号也对不上就不猜。
4. **多行块与工作台**：几行合成一段时定位得到，换成一行或三行后总行数对得上；`edit-studio.cjs` 覆盖富文本序列化、锁定图标保护、草稿篮与批量提交。

