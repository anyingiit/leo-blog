# Leoblog

## 是什么

一个中英双语的个人博客，地址是 https://douseful.eu.org/ 。它用 Hugo 和 [PaperMod](https://github.com/adityatelange/hugo-PaperMod) 主题生成静态网页，放在 Cloudflare Pages 上。内容分三类：整理过的长文、随手写的短文，以及英文资料的非官方中文译文。

代码（配置、模板、脚本等）使用 [MIT](LICENSE) 许可证，`content/` 下的文章使用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans)。译文例外：原文的版权归原作者或相应权利人，来源和完整声明写在每篇译文的页面上。

## 为什么做

上一个博客从零自建，花了两周多，线上只有两篇文章。这次改用现成的工具，先保证能发文章，不耽误其他事情，再根据实际使用慢慢改进。经过见[复盘文章](https://douseful.eu.org/posts/blog-postmortem/)。

## 为什么重要

博客是作者公开展示想法和能力的主要地方，所以先发布、持续更新，比把系统做完美更重要。文章都是 Markdown 文件，以后换工具也容易搬走。

## 目录结构

- `content/`：长文、短文和译文
- `layouts/`：在主题之外自己写的页面模板
- `assets/`：样式、脚本、译文用到的图片，以及短片
- `static/`：原样发布的文件，例如网站图标和画图用的 Mermaid
- `i18n/`：界面文字的中英文翻译
- `archetypes/`：新建文章时用的模板
- `themes/`：PaperMod 主题，以 git 子模块引入
- `tools/`：导入译文、制作英文配图、生成图标、更新 Mermaid 和部署用的工具
- `tests/`：自动测试，说明见 [`tests/README.md`](tests/README.md)
- `docs/`：说明文档
  - <a id="getting-started"></a>[`docs/getting-started.md`](docs/getting-started.md)：下载、本地预览和构建
  - [`docs/writing.md`](docs/writing.md)：怎么写长文和短文、放图片、加英文版
  - [`docs/bilingual-translations.md`](docs/bilingual-translations.md)：怎么发布双语对照译文
  - [`docs/films.md`](docs/films.md)：怎么把 HTML 动画短片放进博客、录成 MP4
  - [`docs/image-translation.md`](docs/image-translation.md)：怎么给配图做英文版
  - [`docs/deploy.md`](docs/deploy.md)：正式发布和 PR 预览
  - [`docs/testing.md`](docs/testing.md)：测试清单和运行方法
  - [`docs/papermod-deviations.md`](docs/papermod-deviations.md)：和 PaperMod 不同的地方及原因
  - [`docs/language-switch.md`](docs/language-switch.md)：页头的中英文切换
  - [`docs/seo.md`](docs/seo.md)：搜索引擎收录和分享图
  - [`docs/performance.md`](docs/performance.md)：网页加载性能的检查
  - [`docs/security.md`](docs/security.md)：安全检查和依赖更新
  - [`docs/analytics.md`](docs/analytics.md)：访问统计
  - [`docs/favicon.md`](docs/favicon.md)：网站图标
- `hugo.yaml`：站点配置
- `build.sh`：构建脚本，也负责锁定 Hugo 版本
- `.github/`：自动测试、部署流程，以及 issue 和 PR 模板
- `.claude/`：Claude Code 的项目设置
- `CHANGELOG.md`：更新记录
- `CONTRIBUTING.md`：参与贡献的方法
- `CODE_OF_CONDUCT.md`：社区行为准则
- `SECURITY.md`：怎么私下报告安全问题
- `LICENSE`：代码的 MIT 许可证全文
- `README.md`：本文件
