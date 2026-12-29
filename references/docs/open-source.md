# 开源与数据

描述：Starside 开源仓库地址、代码与内容双协议说明、完整数据目录树及面向 AI 与工具的 llms.txt 索引。
更新：2026.12.29
导航：是

## 开源与协议

Starside 已完整开源，站点源码、文档源稿与结构化数据均托管在 GitHub：[20XIJI/destiny2-starside](https://github.com/20XIJI/destiny2-starside)。如需批量数据、中英词典映射或二次开发，可直接前往仓库对应目录获取；面向 AI 助手与自动化工具的纯文本站点索引见 [llms.txt](../llms.txt)。

| 范围 | 协议 | 说明 |
|---|---|---|
| 站点代码（tools/、functions/ 与 site/ 前端源码） | [MIT License](https://github.com/20XIJI/destiny2-starside/blob/main/LICENSE) | 允许自由使用、修改与分发，保留版权与许可声明即可 |
| 自编文档与整理数据（references/、data/authored/） | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) | 署名、非商业性使用、相同方式共享；社区工具与免费项目可自由复用并保留署名 |
| 上游实测数据与游戏素材 | 不纳入本站开源授权 | 上游实测数值与攻略归原社区作者（见[数据源与鸣谢](../sources/index.html)）；游戏内名称、图标与相关素材版权归 Bungie, Inc. 所有 |

## 数据树

| 路径 | 简介 |
|---|---|
| [data/catalog/](https://github.com/20XIJI/destiny2-starside/tree/main/data/catalog) | 基础词典蒸馏层，含武器与护甲、Perk、特质、属性、护甲套装、名片及 lookup/ 插槽词条池 JSON |
| [data/authored/](https://github.com/20XIJI/destiny2-starside/tree/main/data/authored) | 人工维护的结构化数据，含技能、模组与{exotic|异域}机制（mechanics/）、军械库帧数与 TTK（armory/）、增伤与减伤计算规则（calc/）、武器评级（reviews/）、补丁中文库与归属规则（patches/）及实体别名（entities.json、aliases.json） |
| [data/upstream/](https://github.com/20XIJI/destiny2-starside/tree/main/data/upstream) | 上游静态快照，含 21 份 DDC 原始表（ddc/）、2017–2026 官方英文补丁归档（patches/archive.json.gz）、枪型 SVG 剪影与拼音词典 |
| [references/docs/](https://github.com/20XIJI/destiny2-starside/tree/main/references/docs) | 全站资料、排行、底层机制、Raid & 地牢攻略、站内公告与更新日志的 Markdown 源稿 |
| [references/keys/](https://github.com/20XIJI/destiny2-starside/tree/main/references/keys) | 22 份长卷图鉴、元素分支与刷取清单的主键骨架 |
| [references/builds/](https://github.com/20XIJI/destiny2-starside/tree/main/references/builds) | 站内推荐配装与副本配装合集的 JSON 源稿 |
| [references/pages/](https://github.com/20XIJI/destiny2-starside/tree/main/references/pages) | {el-prismatic|棱镜}分支矩阵等结构化页面数据 |
| [site/](https://github.com/20XIJI/destiny2-starside/tree/main/site) | 前端直接消费的预编译 .json.gz 压缩载荷（军械库 weapons/、计算器 calc/、名片 emblems/、改动轨迹 patches/、长卷 assets/rec/ 与全站搜索 assets/search.json.gz） |

{note|以下两类文件不入库：data/index/ 为本地执行 npm run build 生成的页面索引；site/rotation/ 下的商店轮换与统计 JSON 为线上云函数定时刷新的实时快照。}

## AI 与工具索引

站点根目录提供纯文本索引 [starside.work/llms.txt](../llms.txt)，按站内分组汇总全部页面入口、GitHub 数据树与授权摘要，每次构建自动同步。由于军械库、计算器、改动轨迹与长卷资料页均由前端加载 .json.gz 渲染，AI 助手或外部脚本读取数据时建议先查 llms.txt，再直取 GitHub 对应路径的原始 Markdown 或 JSON。
