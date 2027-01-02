<!-- Source: Keep a Changelog 1.1.0 (MIT) — https://keepachangelog.com/en/1.1.0/ -->
# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Initial project structure.
- 「短文」栏目（`content/notes/`，`/notes/`）：随笔、感想与长文分开，首页和归档只列长文。
- 「译文」栏目（`/translations/`）：Anthropic S-1 非官方中文译本全文 v1.0，原版版式 / 重排版切换、全屏阅读、历史版本，完整 HTML 和 PDF 直链下载（`tools/s1-import/`）。
- 「译文」栏目新增 Anthropic 系统卡中文译本（`/translations/system-cards/`）：11 份 Claude 系统卡（最新到 Opus 5.6 / Sonnet 5.6）按章在线阅读，可在重排版和原版版式之间切换；PDF、HTML、Markdown 从译文仓库 anthropic-system-cards-zh 的 Release 下载（`tools/syscard-import/`，说明见 `docs/system-cards.md`）。

### Changed

- 文字重叠检查覆盖 WebKit（≈Safari）：`tests/s1-overlap.test.mjs` 在 Chromium 和 WebKit 里各查一遍；`tests/site.test.mjs` 新增规则，逐行量文字位置的测试都必须两种内核都跑（S-1 v1.1 的重叠只在 Safari 上出现，只用 Chromium 的检查漏掉了）。
- 依赖升级：pypdf 6.21.4 → 7.4.2、pikepdf 10.17.0 → 10.19.0、PyYAML 6.0.3 → 6.0.5、wrangler 4.155.0 → 4.177.0；新增一条测试，用已发布的 PDF 检查写 PDF 的步骤。
- Anthropic 招股书译本发布 v2.0.2（译文仓库 anthropic-s1-zh v2.0.2：译文 HTML 和 Markdown 开头加上译者声明（非官方、AI 翻译），译文和版式不变），v2.0.1 保留为历史版本。
- 招股书译本从 v2.0.2 起，全文下载（HTML、PDF）链接到译文仓库的 GitHub Release，博客只存在线阅读的内容，不再复制下载文件；Release 附件不能在浏览器里直接打开，所以这些版本没有「在浏览器打开」。v2.0.1 及更早的版本不变。
- 招股书译本的章节页不再重复博客的译者声明（所有版本）：首页保留完整声明，版本页保留一行可展开的，章节页只有页脚的权利说明；版本条里加了英文原文链接。
- 导入招股书译本时不再检查下载文件里写的网址和联系方式：文件里的声明和链接由译文仓库决定。
- Anthropic 招股书译本只从译文仓库 anthropic-s1-zh 的 tag 导入：`tools/s1-import/sync.py` 复制译文、配图和 Release 里的 HTML/PDF，来源和校验和记在 `sources.json`，CI 会拦住直接改博客译文的提交；博客不再自己生成下载文件（去掉 `full.html` 输出格式和 `release.py` 的发布步骤），已发布的文件和网址不变。
- Mermaid 改由本站提供（`static/vendor/mermaid/11.17.2/`，文件和 npm 包逐字节相同），Mermaid 不再从 jsDelivr 加载（KaTeX 样式表仍在 jsDelivr）；下载量不变，分块仍按需加载，并设了长期缓存。
- 短标签不再被挤得断行：S-1 版本表的版本号和「最新」、对应原文和采集日期、说明里的「第 N 页」，S-1 目录的「第 N 页」；新增 `tests/short-labels.test.mjs` 在手机到宽屏、Chromium 和 WebKit 上检查全站界面的短标签。
- Anthropic 招股书译本发布 v2.0.1（译文仓库 anthropic-s1-zh v2.0.1：放宽原版版式的行距，只改版式，文字不变），v2.0.0 保留为历史版本。
- Anthropic 招股书译本发布 v2.0.0（译文仓库 anthropic-s1-zh v2.0.0：原文由 2026-10-26 的 S-1 初稿换成 2026-11-19 提交的最终招股说明书 424B4），v1.0、v1.1、v1.1.1 保留为历史版本；栏目标题改为「Anthropic 招股说明书非官方中文译本」，译者声明按文件类型区分（424B4 不再写「初步招股说明书」）；导入脚本收录 424B4 新增的「同步私募配售」一章；章节页版本条、历史版本提醒和版本表里的日期不再从中间断行；测试按新版更新（29 章、429 页、461 个跨章链接，测试字体子集补了新字）。
- S-1 译本发布 v1.1.1（译文仓库 anthropic-s1-zh v1.1.1：封面「抄送」栏和第 2 页标题在字体略宽的电脑上文字重叠，只改版式），v1.0、v1.1 保留为历史版本；新增 `tests/s1-overlap.test.mjs` 检查原版版式的文字重叠；版本表下载链接不再从中间断行。
- S-1 译本发布 v1.1（译文仓库 anthropic-s1-zh v1.1.0：依外部审校清单修订语义、术语、体例和版式），v1.0 保留为历史版本；导入脚本遇到内容变了的同名配图时加内容哈希另存。
- 《博客项目取得重大进展》移入短文，旧地址 `/posts/blog-project-progress/` 自动跳转。

### Fixed

- 短标签测试在 CI 的 WebKit 上偶发报错或超时：页面的图片、字体还没取完，测试就换到下一页，WebKit 的网络进程偶尔会崩；现在等这一页的请求都结束再换页，检查的页面和规则不变（`tests/short-labels.test.mjs`、`docs/testing.md`）。
- 招股书网页测试「按住 Ctrl 点目录在新标签页打开」偶发超时：网页没有问题，是 Playwright 默认的精简版 Chromium 偶尔漏报新标签页；会打开新标签页的测试改用完整版 Chromium，`tests/site.test.mjs` 加规则防止再犯。
- 招股书网页测试偶发报「Fetch response has been disposed」：网页没有问题，是测试关页面时还有请求（多半是网站图标）没转发完；转发统一改用 `tests/helpers.mjs` 的 `forward`，关页面前先撤掉转发，`tests/site.test.mjs` 加规则防止再犯。
- 短文图集灯箱：灯箱里有选区时（Ctrl/Cmd+A，或图片加载前在灯箱上拖出的），电脑上按住图片拖动变成浏览器原生的拖动选区，换图失效；现在灯箱里取消原生拖动。这也是「电脑上用鼠标拖动换图」测试偶发显示 1 / 12 的原因。新增回归测试「有选区时鼠标拖动图片照样换图」（Chromium、WebKit 各三种设备），以及「长短文靠近页尾时收起，滚到最底」。
- 主题截图测试偶发差几十个像素（点状下划线随绘制过程变化）：截图前让整页重新绘制一遍，并加回归测试 `tests/theme/repaint.spec.mjs`。

[Unreleased]: https://github.com/anyingiit/leo-blog/commits/main
