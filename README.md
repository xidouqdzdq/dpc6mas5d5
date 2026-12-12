# 中文 AI 开放数据

中文 AI 站各栏目背后的数据和评分方法，每份都是 JSON / CSV，可以直接给 Agent、网站、表格用。

| 目录 | 栏目 | 内容 |
|---|---|---|
| [news/](news/) | 资讯 | **每 2 小时自动更新**：近 7 天官方源 AI 新闻 + **AI 价值评分**（0～10）+ 中文标题 + 高分条目摘要；评分提示词原文；公司热度 |
| [models/](models/) | 模型 | 模型价格、能力指数（ECI）、供应商数；“斩杀线”口径 |
| [local/](local/) | 本地模型 | 本地推理引擎（GitHub 星数 + 分类）、HuggingFace / 魔搭热门开源模型 |
| [use/](use/) | 用途 | 编程、写作、PPT、视频、办公、学习、炒股等场景人工筛选的 GitHub 项目 + 中文一句话介绍；按人群的“AI 全家桶” |
| [subscription/](subscription/) | 订阅 | ChatGPT、Claude 等 App 在各国 App Store 的会员价；汇率 |
| [zh/](zh/) | 汉化 | Claude 官方插件的中文名和中文介绍 |

评分和口径说明：[news/METHOD.md](news/METHOD.md)、[models/METHOD.md](models/METHOD.md)。

## 许可

- 本仓库的数据按 [CC BY 4.0](LICENSE) 开放：可以商用、改编，**请注明出处并附本仓库链接**。
- 部分数据来自第三方，按其许可使用，引用时请一并署名：
  - 模型价格与参数：[models.dev](https://models.dev)（MIT）
  - 模型能力指数 ECI：[Epoch AI](https://epoch.ai)（CC BY 4.0）
  - 汇率：[Exchange Rate API](https://www.exchangerate-api.com)
  - GitHub 星数、HuggingFace / 魔搭下载量等为公开统计
- 新闻只收标题、原文链接和 AI 根据原文写的 2～4 句摘要，原文版权归各发布方。

## 说明

`news/` 由 [pipeline/](pipeline/) 里的脚本经 GitHub Actions 每 2 小时自动更新；其他目录是 2026-12 的快照，之后会随站点更新。
