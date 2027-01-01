# 写文章

新建文章的命令见 [getting-started.md](getting-started.md)。

## 长文和短文

长文和短文分开放：`content/posts/` 是整理过的长文，出现在首页、归档和上一篇/下一篇里；`content/notes/` 是随笔、感想这类短文，只在「短文」栏目（`/notes/`）里按时间线展开全文，单篇页不显示目录和阅读时长。两者共用标签、搜索和全站 RSS，`/notes/index.xml` 是只含短文的 RSS。

## 图片

带图的文章用文件夹形式（`content/notes/<slug>/index.md`，长文同理），图片放在同一个文件夹里，正文用相对路径引用。Typora 的 `./文件名.assets/图.png` 写法可以直接用：把 `.md` 改名为 `index.md`，和 `文件名.assets/` 一起放进 `<slug>/` 文件夹即可，不用改正文。构建时 jpg/png/webp 会缩成 480–1600px 的多档 WebP（原图不上线）并写上宽高、懒加载；点击图片打开图集，可左右切换。短文栏目里单张图最高 24rem，连续两张及以上的图在原位分组（手机上是方块网格，电脑上是等高行），超过一屏的短文先折叠。引用的图片找不到时构建会给出警告。这些都是自定义开发，回归测试见 [tests/README.md](../tests/README.md)。

## 英文版

在原文旁放同名 `<slug>.en.md`（slug 保持一致），发布在 `/en/posts/<slug>/`（短文是 `/en/notes/<slug>/`），并与中文版自动互链。含中文文字的配图要给英文页配英文版，原则见 [image-translation.md](image-translation.md)。

每篇已发布的文章都要有英文版，缺了测试会失败，见 [testing.md](testing.md)。把英文资料翻成中文、发到「译文」栏目，是另一套做法，见 [bilingual-translations.md](bilingual-translations.md)。

## Markdown 扩展

`$...$` / `$$...$$` 数学公式（构建期 KaTeX）、` ```mermaid ` 图、`> [!NOTE]` 提示框。语法样例见 `content/posts/markdown-test/`（草稿，不发布）。

正文里的美元金额要写成 `\$30`：同一段里出现两个 `$` 时，中间的文字会被当成公式渲染。
