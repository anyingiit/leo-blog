"""检查译本的下载文件（完整 HTML 和 PDF）。

招股书译本的下载文件由译文仓库 anthropic-s1-zh 生成和发布，sync.py 原样复制过来；这里只检查，供 test_release.py 使用。
双语译文的发布脚本 tools/bilingual-import/release.py 也用这里的部首对照表和 pdf.cjs。
需要 pypdf（pip install -r tools/s1-import/requirements.txt）。
"""
import re, unicodedata

MAX_BYTES = 20 * 1024 * 1024  # Cloudflare Pages 单个文件上限 25 MiB，留余量


# CJK 部首补充（U+2E80–2EFF）没有 NFKC 映射，按 Unicode EquivalentUnifiedIdeograph.txt 对应到常用汉字
SUPPLEMENT = dict(zip(
    "⺁⺅⺆⺇⺉⺊⺋⺌⺍⺎⺏⺐⺒⺓⺔⺕⺖⺗⺘⺙⺛⺜⺝⺞⺟⺠⺡⺢⺣⺤⺥⺦⺧⺨⺩⺪⺫⺬⺭⺮⺯⺰⺱⺲⺳⺹⺺⺻⺼⺽⺾⺿⻀⻁⻂⻃⻄⻅⻆⻈⻉⻊⻋⻌⻍⻎⻏⻐⻑⻒⻓⻔⻖⻗⻘⻙⻚⻛⻜⻝⻟⻠⻢⻣⻤⻥⻦⻧⻨⻩⻪⻫⻬⻭⻮⻯⻰⻱⻲⻳",
    "厂亻冂几刂卜㔾小小兀尣尢巳幺彑彐忄㣺扌攵旡日月歺母民氵氺灬爫爫丬牛犭王疋罒示礻竹糹纟罓罒㓁耂肀聿月臼艹艹艹虎衤覀西见角讠贝足车辶辶辶阝钅長镸长门阝雨青韦页风飞食飠饣马骨鬼鱼鸟卤麦黄黾斉齐歯齿竜龙龜亀龟"))


RADICAL = re.compile(rb"<([0-9A-Fa-f]{4})>")


def _unradical(m):
    cp = int(m.group(1), 16)
    if 0x2E80 <= cp <= 0x2FDF:  # CJK 部首补充（查表）、康熙部首（NFKC）
        n = SUPPLEMENT.get(chr(cp)) or unicodedata.normalize("NFKC", chr(cp))
        if len(n) == 1 and ord(n) <= 0xFFFF and not 0x2E80 <= ord(n) <= 0x2FDF:
            return b"<%04X>" % ord(n)
    return m.group(0)


def fix_tounicode(data):
    """把 ToUnicode CMap 里映射到部首字符的 <XXXX> 改成对应的汉字"""
    return RADICAL.sub(_unradical, data)


def check_pdf(path, pages, excerpt=False):
    """发布前（以及 CI 里对已发布文件）的检查：页数、页面尺寸、每页的「非官方」标记、文字层没有部首字符、有书签和元数据"""
    from pypdf import PdfReader

    r = PdfReader(path)
    if len(r.pages) != pages:
        fail(f"PDF 有 {len(r.pages)} 页，应为 {pages} 页（声明页 + 原文页 + 末页声明）")
    for i, p in enumerate(r.pages, 1):
        text = p.extract_text() or ""
        if "非官方" not in text:
            fail(f"PDF 第 {i} 页找不到「非官方」标记")
        bad = [ch for ch in text if 0x2E80 <= ord(ch) <= 0x2FDF]
        if bad:
            fail(f"PDF 第 {i} 页的文字层还有部首字符 {''.join(bad[:10])}")
        box = p.mediabox
        if (round(float(box.width)), round(float(box.height))) not in ((612, 810), (792, 630)):
            fail(f"PDF 第 {i} 页尺寸 {box.width}×{box.height}，应为 612×810pt（原文横版页 792×630pt）")
    if not r.outline:
        fail("PDF 没有章节书签")
    dests = r.named_destinations
    lost = sorted({str(a["/Dest"]) for p in r.pages for a in (x.get_object() for x in p.get("/Annots", []))
                   if a.get("/Subtype") == "/Link" and "/Dest" in a and dests.get(str(a["/Dest"])) is None})
    if lost and not excerpt:  # 节选版本里指向未收录页面的链接本来就没有目标
        fail(f"PDF 里 {len(lost)} 个链接目标没有落到任何页：{', '.join(lost[:5])}")
    if "非官方" not in (r.metadata.title or "") or "非官方" not in (r.metadata.author or ""):
        fail("PDF 元数据缺少「非官方」标题或作者")
    if r.trailer["/Root"].get("/PageMode") != "/UseOutlines":
        fail("PDF 打开时不显示书签栏")
    if "/StructTreeRoot" not in r.trailer["/Root"]:
        fail("PDF 没有标签结构（屏幕阅读器读不了）")


def fail(msg):
    raise ValueError(msg)
