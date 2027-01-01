# Anthropic 系统卡中文译本

`/translations/system-cards/` 发布译文仓库 [anthropic-system-cards-zh](https://github.com/anyingiit/anthropic-system-cards-zh) 里的系统卡中文译本。译文仓库是唯一来源：博客只导入在线阅读要用的内容，不改译文；PDF、HTML、Markdown 从译文仓库的 Release 下载，博客不存副本。

## 新增或更新一份卡

译文仓库里的卡合并到主分支后（`versions.json` 里已经有它），运行：

```bash
python3 tools/syscard-import/import.py ../anthropic-system-cards-zh
```

参数是译文仓库的本地克隆，要先 `git pull`，并且没有未提交的改动。这条命令会：

- 新增、更新、删除卡片，和 `versions.json` 保持一致。标题、日期、页数、版本、下载地址和声明里的事实都取自这个文件，不用手填。
- 核对 PDF 和 Markdown 的校验和，对不上就停下。
- 没变的卡直接沿用，几秒就完成。PDF 变了或者是新卡，才重新生成「原版版式」。

生成的文件不要手改，下次导入会覆盖。

要注意的三件事：

1. **第一次生成原版版式前装依赖**：`pip install -r tools/syscard-import/requirements.txt`。只改译文或版本信息时用不到其中的 `uharfbuzz`。
2. **先发 Release，再合并博客的 PR**：下载链接指向译文仓库 `<卡>/v<版本>` 的 Release 附件，附件还没有时链接打不开。
3. **用作基准图的几份卡（`reference.py` 的 `PAGES`）换了 PDF 时**，再运行 `python3 tools/syscard-import/reference.py ../anthropic-system-cards-zh`，更新测试用的基准图。忘了的话测试会提醒。

## 页面

| 页面 | 网址 | 内容 |
| --- | --- | --- |
| 栏目页 | `/translations/system-cards/` | 和站内其他列表一样的 PaperMod 条目：标题、原版发布日期、页数，从新到旧 |
| 卡片首页 | `…/<卡>/` | 短声明、目录、下载、译文仓库链接 |
| 章节页 | `…/<卡>/<章>/` | 正文，「重排版」和「原版版式」可以切换，也可以全屏阅读 |

- 英文页只有栏目页和卡片首页，写明这是什么，并链到中文页。
- 声明只在卡片首页放一次，章节页不重复；每份译文文件的开头另有完整声明（在译文仓库里写）。
- 网址里没有版本号，只放最新版。旧版本在译文仓库的 Release 里。
- 模板在 `layouts/syscards/` 和 `layouts/_partials/syscards/`。阅读功能沿用招股书译本的 `s1.css`、`s1.js`，`syscards.css` 只放不同的地方。
- `layouts/_partials/templates/schema_json.html` 是 PaperMod 原版加一处条件：系统卡页面的结构化数据不带正文全文（长章节会多出 60 多 KB）。升级主题后要重新拷贝，测试会核对。

## 两种版式怎么来的

代码都在 `tools/syscard-import/chapters.py`，细节见那里的注释。

**重排版**来自译文仓库的 Markdown。按二级标题拆成章，页码标记换成分页线，脚注改成跨章链接，配图转成 AVIF。中文标点旁的 `**` 常常不被识别为加粗，导入时会改写成一定能识别的写法。

**原版版式**来自 PDF，每页都是网页内容，不是整页的图片：文字、线条、圆点、色块写成一个 SVG，位置和 PDF 相同；只有图表是图片。文字可以选中、搜索、点链接。线条和图的处理在 `art.py`。

- 图表和重排版用同一个文件。格式是 AVIF，体积约为 WebP 的一半，Chrome 85、Firefox 93、Safari 16、Edge 121（2020–2024 年）以后的版本都支持；文件名带内容摘要，浏览器可以一直缓存。
- 图表的位置用 `transform` 写，不用 `left`、`top`：后者会被浏览器对齐到整数像素，图最多偏 1 像素。
- 加载：打开时文字和版面立刻完整，图不懒加载，整章一起下载。电脑上即使正在看重排版，也会在网页加载完、空闲时把原版版式备好（`s1.js` 的 `prepareOriginal`），点开就是完整的。手机上为了省流量，点了才下载。
- 中文字体大，按章只取用到的字（章节目录的 `fonts/`）；西文字体小，全部卡共用一份（`static/translations/system-cards/fonts/`）。
- 为了减小体积，大多数行只记起点，字的位置由浏览器按字体排。导入时逐行核对排出来的位置和 PDF 相同，不同的行才逐字记坐标。
- 极少数文字浏览器排不出和 PDF 相同的字形，或者在 PDF 里本来就被图片盖住，这些画成路径（看得见，不能选中），记在 `tools/syscard-import/background-text.json`。测试只允许已知的几处。
- 一个字都不能少：PDF 里的每个字要么在文字层，要么画成路径。文字层里的字在 PDF 页面上找不到时，导入会停下报错。
- `original.html` 的文字里，引号要写成 `&quot;`：Hugo 的压缩工具把 SVG 文字里单个的 `"` 当成属性的开头，会弄坏后面的页。测试会核对每一页。
- PDF 本身的排版问题原样保留，要在译文仓库修。

## 测试

- `tests/syscards.test.mjs`：三种页面的内容和链接；Chromium 和 WebKit 里没有横向滚动；原版版式的每一页都没有被网页压缩弄坏，抽几页和 PDF 逐像素比对、逐字核对位置；电脑上点开原版版式时图和字体都已备好，手机上点了才下载。
- `tools/syscard-import/test_import.py`：导入脚本本身，以及仓库里每份卡的章节、字体、脚注是否完整。
