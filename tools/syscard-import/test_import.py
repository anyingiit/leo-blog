"""系统卡导入工具 import.py 的回归测试，并核对仓库里导入的每份系统卡（docs/system-cards.md）。

    python3 -m unittest discover -s tools/syscard-import -v
"""
import base64, glob, importlib.util, io, json, os, re, sys, tempfile, unittest

from fontTools.ttLib import TTFont
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
DIR = os.path.join(REPO, "content/translations/system-cards")
sys.path.insert(0, HERE)
spec = importlib.util.spec_from_file_location("syscard_import", os.path.join(HERE, "import.py"))
imp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(imp)
import chapters, reference  # noqa: E402


# 画成路径、没进文字层的流水线文字（import.py 写的 background-text.json）：(卡, 页) → 原因
KNOWN_BACKGROUND = {
    # 译文仓库的 Lora 子集没有 † 和 ‡（PDF 用的是原版嵌入的字体）：这几格画成路径，看得见，只是不能选中
    ("opus-5.6-sonnet-5.6", 218): "73.9† 等四个数字",
    ("opus-5.6-sonnet-5.6", 219): "CVE Rediscovery‡",
}
# PDF 里被后画的图片等盖住、看不见的字（chapters._hidden）：不进文字层（文字层在最上面，放进去会露出来）
KNOWN_HIDDEN = {
    ("fable-5-mythos-5", 129): "图里的编号 1. 2.",
    ("fable-5-mythos-5", 130): "图里的编号 3.",
    ("mythos-preview", 111): "图里的编号 42.",
    ("opus-4.7", 229): "页码被整页图盖住",
}


def cards():
    """每份卡首页的 front matter，加上 slug"""
    return [dict(imp.front_matter(f), slug=os.path.basename(os.path.dirname(f))) for f in sorted(glob.glob(os.path.join(DIR, "*", "_index.md")))]


VERSION = dict(
    title="Claude Opus 5.5 系统卡", version="1.2.0", tag="opus-5.5/v1.2.0", date="2026-10-29",
    source=dict(title="Claude Opus 5.5 System Card", released="2026-09-22", pages=230, url="https://www.anthropic.com/claude-opus-5-5-system-card"),
    translation=dict(model="Claude Opus 5.5", section_2_2=dict(pages=[16, 33], status="separate", tool="GPT-6 Astra"),
                     scattered=dict(count=0, pages=[]), unverified_numbers=3))


class VersionsJson(unittest.TestCase):
    """从译文仓库的 versions.json 取数据"""

    def test_downloads(self):
        base = "https://example.org/r/releases/download/opus-5.5/v1.2.0/claude-opus-5.5-system-card-zh-unofficial-v1.2.0"
        self.assertEqual(imp.downloads("https://example.org/r", "opus-5.5", VERSION), dict(pdf=base + ".pdf", html=base + ".html", md=base + "-markdown.zip"))
        # 目录名已经以 claude- 开头的不再加一次
        self.assertIn("/claude-x-system-card-zh-", imp.downloads("https://example.org/r", "claude-x", VERSION)["pdf"])

    def test_facts(self):
        self.assertEqual(imp.facts(VERSION), dict(model="Claude Opus 5.5", s22=[16, 33], s22Status="separate", s22Tool="GPT-6 Astra",
                                                  scattered=0, scatteredPages=[], unverifiedNumbers=3))
        # 全书都由 Claude 翻译
        v = dict(VERSION, translation=dict(VERSION["translation"], section_2_2=dict(pages=[16, 30], status="claude", tool=None)))
        self.assertEqual((imp.facts(v)["s22Status"], imp.facts(v)["s22Tool"]), ("claude", None))


class Reuse(unittest.TestCase):
    """没变的部分沿用，变了的才重新生成（import_card）。原版版式要用译文仓库的字体，这里只看有没有要求重新生成"""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src, out = os.path.join(tmp.name, "src"), os.path.join(tmp.name, "out")
        os.makedirs(os.path.join(self.src, "images"))
        os.makedirs(out)
        self.addCleanup(setattr, imp, "OUT", imp.OUT)
        imp.OUT, self.root = out, os.path.join(out, "x")
        self.write("x.pdf", b"PDF 1")
        self.write("x.md", "<!-- p.1 -->\n\n# 卡\n\n<!-- p.2 -->\n\n## 1 引言\n\n![图](images/a.png)\n\n译文\n".encode())
        self.picture("red")

    def write(self, name, data):
        with open(os.path.join(self.src, name), "wb") as f:
            f.write(data)

    def picture(self, color):
        Image.new("RGB", (4, 4), color).save(os.path.join(self.src, "images/a.png"))

    def run_import(self, rebuild=False):
        """返回这次有没有重新生成原版版式"""
        test = self

        class NoFonts:
            background, used = [], {}
            def begin_chapter(self): pass
            def write_chapter(self, _): return ""
            def end_card(self, _): pass

        original = chapters.original_pages
        chapters.original_pages = lambda pdf, pages, fonts, pictures: [f"第 {n} 页 " + open(pdf, "rb").read().decode() for n in pages]
        try:
            v = dict(VERSION, source=dict(VERSION["source"], pages=2),
                     files={k: dict(path=p, sha256=imp.sha256(os.path.join(test.src, p))) for k, p in (("pdf", "x.pdf"), ("md", "x.md"))})
            return imp.import_card(self.src, "https://example.org/r", "x", v, NoFonts, rebuild)
        finally:
            chapters.original_pages = original

    def read(self, name):
        with open(os.path.join(self.root, name), encoding="utf-8") as f:
            return f.read()

    def images(self):
        return os.listdir(os.path.join(self.root, "section-1/images"))

    def test_reuse(self):
        self.assertTrue(self.run_import(), "第一次导入要生成")
        self.assertIn("PDF 1", self.read("section-1/original.html"))
        self.assertFalse(self.run_import(), "什么都没变")
        # 只改译文：重排版更新，原版版式沿用
        self.write("x.md", "<!-- p.1 -->\n\n# 卡\n\n<!-- p.2 -->\n\n## 1 引言\n\n![图](images/a.png)\n\n改过的译文\n".encode())
        self.assertFalse(self.run_import())
        self.assertIn("改过的译文", self.read("section-1/index.md"))
        # 换图：文件名带内容摘要，跟着变，引用它的两种版式都要更新
        before = self.images()
        self.assertIn(f"](images/{before[0]})", self.read("section-1/index.md"))
        self.picture("blue")
        self.assertTrue(self.run_import())
        self.assertEqual(len(self.images()), 1, "旧图去掉")
        self.assertNotEqual(self.images(), before)
        self.assertIn(f"](images/{self.images()[0]})", self.read("section-1/index.md"))
        # 换 PDF：图沿用
        before = self.images()
        self.write("x.pdf", b"PDF 2")
        self.assertTrue(self.run_import())
        self.assertIn("PDF 2", self.read("section-1/original.html"))
        self.assertEqual(self.images(), before)
        self.assertTrue(self.run_import(rebuild=True), "--rebuild")
        # 分章变了：旧的章节目录去掉
        self.write("x.md", "<!-- p.1 -->\n\n# 卡\n\n<!-- p.2 -->\n\n## 2 评估\n\n译文\n".encode())
        self.assertTrue(self.run_import())
        self.assertFalse(os.path.exists(os.path.join(self.root, "section-1")))

    def test_checksum(self):
        v = dict(VERSION, files={k: dict(path=p, sha256="0" * 64) for k, p in (("pdf", "x.pdf"), ("md", "x.md"))})
        with self.assertRaisesRegex(SystemExit, "校验和不同"):
            imp.import_card(self.src, "", "x", v, None, False)


class BoldAndFootnotes(unittest.TestCase):
    """chapters._escape_inline：全角标点旁的加粗、跨章的脚注"""
    md = staticmethod(chapters._escape_inline)

    def test_bold_next_to_fullwidth_punctuation(self):
        z = chapters.ZWSP
        self.assertEqual(self.md("> **译注：**Claude 的安全机制"), f"> **译注：**{z}Claude 的安全机制")
        self.assertEqual(self.md("见**「附录」**一节"), f"见{z}**「附录」**{z}一节")
        # 本来就成立的加粗不动
        for t in ("**VCT：** 一项评估", "这是**重点**。", "**A** 和 **B**", "a **b** c"):
            self.assertEqual(self.md(t), t)
        # 后面紧跟脚注引用（Hugo 渲染 Markdown 时短代码是一串字母占位）：结尾本来就成立，不补
        self.assertEqual(self.md("SWE-Bench **Pro**[^12] 由"), "SWE-Bench **Pro**{{< sc-fnref 12 >}} 由")
        # 星号紧挨括号：括号前的星号是开始；嵌在加粗里的斜体改用 _，不会和外层配错
        self.assertEqual(self.md("| **Claude Opus 5.5*（仅有用）*** |"), f"| **Claude Opus 5.5{z}_（仅有用）_** |")
        # 相邻两段强调拼成的四个星号
        self.assertEqual(self.md("*甲。****乙。****丙*"), f"*甲。*{z}***乙。***{z}*丙*")
        self.assertEqual(self.md("**恶意（%）****（拒绝率）**"), f"**恶意（%）**{z}**（拒绝率）**")
        # 图注：整段斜体里套加粗标题，标题后面紧跟一段斜体（***[图] 标题。***y* 轴…*）
        self.assertEqual(self.md("***[图 1] 标题。***y* 轴。*"), f"***[图 1] 标题。**{z}_y_ 轴。*")
        self.assertEqual(self.md("***[表 1] 标题。**正文以**粗体**标出。*"), f"***[表 1] 标题。**{z}正文以{z}__粗体__{z}标出。*")
        # 只包住标点的强调（HTML 里是 <b>。</b>）去掉：CommonMark 认不准，又看不出差别
        self.assertEqual(self.md("***[表 1] 标题。**正文破坏**。***"), f"***[表 1] 标题。**{z}正文破坏。*")
        self.assertEqual(self.md("**[左下*：*]**在诱导"), f"**[左下：]**{z}在诱导")
        # 加粗后面多出的注释星号是普通字符
        self.assertEqual(self.md("| **Terminal-Bench 2.0*** | **82%** |"), "| **Terminal-Bench 2.0**\\* | **82%** |")
        # 译文里本来就当普通字符用的星号（HTML 里也原样显示）：转义，别和别处配对
        self.assertEqual(self.md("混合在我的二**元决策树里"), "混合在我的二\\*\\*元决策树里")
        # 注释星号：开头多出的一个，和图注正文里的，都是普通字符；段尾的星号结束图注的斜体
        self.assertEqual(self.md("**截至 12 月 7 日。*"), "\\**截至 12 月 7 日。*")
        self.assertEqual(self.md("***[图 1] 标题。**正文。*Sonnet 5 只有一部分。*"), f"***[图 1] 标题。**{z}正文。\\*Sonnet 5 只有一部分。*")
        # 图注漏了结尾的星号：补上
        self.assertEqual(self.md("***[表 1] 标题。**正文。"), f"***[表 1] 标题。**{z}正文。*")
        # 代码里的星号不动
        self.assertEqual(self.md("`**kwargs**：`x"), "`**kwargs**：`x")

    def test_footnotes(self):
        self.assertEqual(self.md("BBQ[^7]评估了"), "BBQ{{< sc-fnref 7 >}}评估了")
        self.assertEqual(self.md("[^7]: Parrish, A., et al."), "{{< sc-fn 7 >}} Parrish, A., et al.")
        self.assertEqual(self.md("`a[^1]`"), "`a[^1]`")

    def test_in_page_links_become_text(self):
        """页内链接没有锚点可跳，只留文字；站外链接和图片不动"""
        self.assertEqual(chapters._escape_inline("见[第 31 页](#zlk31a)和[原文](https://a.b/#c)"),
                         "见第 31 页和[原文](https://a.b/#c)")

    def test_to_hugo_footnote_paragraphs(self):
        ch = dict(pages=[10, 10], lines=["[^1]: a", "[^2]: b"])
        self.assertEqual(chapters.to_hugo(ch), "{{< sc-fn 1 >}} a\n\n{{< sc-fn 2 >}} b\n")


class ImportedCards(unittest.TestCase):
    """仓库里导入的每份系统卡"""
    cards = cards()

    def test_pages(self):
        self.assertGreaterEqual(len(self.cards), 11)
        for c in self.cards:
            en = imp.front_matter(os.path.join(DIR, c["slug"], "_index.en.md"))
            for k in ("titleEn", "released", "pages", "official", "version", "repo", "date", "downloads", "facts"):
                self.assertEqual(en[k], c[k], f"{c['slug']} {k}")
            self.assertEqual(c["downloads"], imp.downloads(c["repo"], c["slug"], dict(tag=f"{c['slug']}/v{c['version']}", version=c["version"])))
            # 目录和实际的章节目录一致，没有多余的文件（下载文件在译文仓库的 Release，博客不存副本）
            self.assertEqual(sorted(os.listdir(os.path.join(DIR, c["slug"]))), sorted([ch["slug"] for ch in c["chapters"]] + ["_index.md", "_index.en.md"]))

    def test_chapters(self):
        """章节连续覆盖全部页；每章有重排版和原版版式（每页一个带页码的 SVG），重排版里没有漏掉的 Markdown"""
        for c in self.cards:
            chs = c["chapters"]
            self.assertEqual(chs[0]["pages"][0], 1)
            self.assertEqual(chs[-1]["pages"][1], c["pages"])
            for a, b in zip(chs, chs[1:]):
                self.assertIn(b["pages"][0], (a["pages"][1], a["pages"][1] + 1), f"{c['slug']} {b['slug']} 与上一章不连续")
            for ch in chs:
                d = os.path.join(DIR, c["slug"], ch["slug"])
                md = open(os.path.join(d, "index.md"), encoding="utf-8").read().split("\n---\n", 1)[1]
                prose = re.sub(r"```[\s\S]*?```|`[^`\n]*`", "", md)
                self.assertNotRegex(prose, r"\[\^\d+\]", f"{c['slug']} {ch['slug']} 有没换掉的脚注")
                orig = open(os.path.join(d, "original.html"), encoding="utf-8").read()
                pages = range(ch["pages"][0], ch["pages"][1] + 1)
                self.assertEqual(re.findall(r'aria-label="原文第 (\d+) 页"', orig), [str(p) for p in pages], f"{c['slug']} {ch['slug']}")
                self.assertEqual(sorted(os.listdir(d)), sorted(["index.md", "original.html"] + [x for x in ("fonts", "images") if os.path.isdir(os.path.join(d, x))]))
                # 图表：两种版式用同一批文件（原版版式的图可能属于同在一页的相邻一章），没有多余的；
                # 文件名里的内容摘要和内容相同（浏览器一直缓存，内容变了文件名必须变）
                have = sorted(os.listdir(os.path.join(d, "images"))) if os.path.isdir(os.path.join(d, "images")) else []
                self.assertEqual(sorted(set(re.findall(r"\]\(images/([^)]+)\)", md))), have, f"{c['slug']} {ch['slug']} images/")
                for n in have:
                    digest = re.fullmatch(r"[\w-]+\.([0-9a-f]{8})\.avif", n).group(1)
                    self.assertEqual(imp.sha256(os.path.join(d, "images", n))[:8], digest, n)
                for owner, n in re.findall(r'src="scimg:([^/"]+)/([^"]+)"', orig):
                    self.assertTrue(os.path.isfile(os.path.join(DIR, c["slug"], owner, "images", n)), f"{c['slug']} {ch['slug']} {owner}/{n}")
                # 中文字体按章取子集：用到的中文字体在本章 fonts/ 下或（几 KB 的）直接写在 original.html 开头的 <style> 里
                cjk = sorted(set(re.findall(r'class="(sc-noto[a-z]*cjk[a-z]*)[ "]', orig)))
                faces = re.findall(r'font-family: "(sc-[a-z]+)"; src: url\(scfont:([\w-]+\.woff2)\)', orig)
                inline = re.findall(r'font-family: "(sc-[a-z]+)"; src: url\(data:font/woff2;base64,([A-Za-z0-9+/=]+)\)', orig)
                self.assertEqual(sorted({f for f, _ in faces + inline if "cjk" in f}), cjk, f"{c['slug']} {ch['slug']} 中文字体")
                self.assertEqual(sorted(n for _, n in faces), sorted(os.listdir(os.path.join(d, "fonts"))) if faces else [], f"{c['slug']} {ch['slug']} fonts/")
                for f, b64 in inline:
                    self.assertLessEqual(len(base64.b64decode(b64)), chapters.INLINE, f"{c['slug']} {ch['slug']} {f}")
                # 中文字体只留各文种的默认语言（dflt）：PDF 排版不指定语言，浏览器按页面的 lang="zh" 取 ZHS 会把汉字旁的
                # 「—」「——」换成和 PDF 不同的字形（chapters.Fonts._subset）；日韩繁的 locl 变体也不再带
                for f, data in [(f, open(os.path.join(d, "fonts", n), "rb").read()) for f, n in faces if "cjk" in f] + [(f, base64.b64decode(b)) for f, b in inline if "cjk" in f]:
                    tt = TTFont(io.BytesIO(data))
                    langs = {r.LangSysTag for t in ("GSUB", "GPOS") if t in tt for sr in tt[t].table.ScriptList.ScriptRecord for r in sr.Script.LangSysRecord}
                    self.assertEqual(langs, set(), f"{c['slug']} {ch['slug']} {f} 带了按语言换的字形变体")
                # 文字层里没有 PDF 读不出文字的字（U+FFFD：连字等，要按字形反查）和零宽空格（什么也没画）
                layer = "".join(re.findall(r"<svg[\s\S]*?</svg>", orig))
                self.assertNotIn("\ufffd", layer, f"{c['slug']} {ch['slug']} 文字层有 U+FFFD")
                self.assertNotIn("\u200b", layer, f"{c['slug']} {ch['slug']} 文字层有零宽空格")
                # 只写起点的行（省掉逐字坐标）：浏览器按字体排出的位置要和 PDF 一样，Fonts.layout 在导入时逐行核对过
                self.assertRegex(orig, r'<text x="[\d.]+" y=', f"{c['slug']} {ch['slug']} 没有只写起点的行")
            fns = os.path.join(DIR, c["slug"], "footnotes", "index.md")
            if os.path.exists(fns):
                defs = set(re.findall(r"\{\{< sc-fn (\d+) >\}\}", open(fns, encoding="utf-8").read()))
                refs = set()
                for f in glob.glob(os.path.join(DIR, c["slug"], "*", "index.md")):
                    refs |= set(re.findall(r"\{\{< sc-fnref (\d+) >\}\}", open(f, encoding="utf-8").read()))
                self.assertTrue(defs, f"{c['slug']} 脚注一章没有脚注")
                # 原文有极少数脚注只有引用没有定义（编号跳号），只要求有定义的都被引用或引用都能找到大多数定义
                self.assertGreaterEqual(len(refs & defs), 0.9 * len(refs), f"{c['slug']} 脚注引用找不到定义")

    def test_background_text_known(self):
        """画成路径、没进文字层的流水线文字（import.py 写的 background-text.json）只有已知的这几段：
        换了字体、PDF 或导入工具后多出来的（比如字体缺字）会在这里被发现"""
        every = json.load(open(os.path.join(HERE, "background-text.json"), encoding="utf-8"))
        for known, xs, why in ((KNOWN_BACKGROUND, [x for x in every if not x.get("hidden")], "排不出同样字形（chapters._resolve）"),
                               (KNOWN_HIDDEN, [x for x in every if x.get("hidden")], "被盖住（chapters._hidden）")):
            unknown = [x for x in xs if (x["card"], x["page"]) not in known]
            self.assertEqual(unknown, [], "新的没进文字层的文字：" + why)
            self.assertEqual(sorted({(x["card"], x["page"]) for x in xs}), sorted(known), "已知的几段已经进了文字层：从已知列表去掉")

    def test_shared_fonts_cover_every_card(self):
        """西文字体全部卡共用一份：每份卡的文字层用到的字都在里面"""
        have = {}
        for c in self.cards:
            for path in glob.glob(os.path.join(DIR, c["slug"], "*", "original.html")):
                for font, chars in chapters.shared_chars(open(path, encoding="utf-8").read()).items():
                    if font not in have:
                        have[font] = {chr(x) for x in TTFont(os.path.join(imp.FONTS_DIR, re.sub(r"\.\w+$", ".woff2", font))).getBestCmap()}
                    self.assertEqual(set(chars) - have[font], set(), f"{path} {font}")
        self.assertTrue(have)

    def test_reference_images_are_current(self):
        """tests/fixtures/syscards/ 的像素基准是用现在这份 PDF 渲染的（换了 PDF 要重新跑 reference.py）"""
        pdfs = json.load(open(os.path.join(reference.OUT, "pdfs.json"), encoding="utf-8"))
        self.assertEqual(set(pdfs), {slug for slug, _ in reference.PAGES})
        for c in self.cards:
            if c["slug"] in pdfs:
                self.assertEqual(c["source"]["pdf"], pdfs[c["slug"]], f"{c['slug']} 换了 PDF：重新运行 tools/syscard-import/reference.py")


if __name__ == "__main__":
    unittest.main()
