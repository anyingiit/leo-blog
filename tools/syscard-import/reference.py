#!/usr/bin/env python3
"""原版版式的像素基准：把译文 PDF 的几页按 96 dpi（612pt 宽的页 → 816px）渲染成 PNG，放在 tests/fixtures/syscards/。
tests/syscards.test.mjs 在浏览器里把同一页的原版版式（底图 + SVG 文字层）截图，和这些基准逐像素比对。
同时生成这几页文字层每个字在 PDF 里的横坐标（positions.json）：网页的文字层大多只写每行的起点、由浏览器按字体排，
tests/syscards.test.mjs 在 Chromium 和 WebKit 里逐字核对排出来的位置和 PDF 相同。
pdfs.json 记录用的是哪份 PDF；这几份卡换了 PDF 以后 test_import.py 会提示重新运行：

  python3 tools/syscard-import/reference.py <译文仓库的本地克隆>
"""
import hashlib
import html
import json
import os
import re
import sys
import tempfile

import pymupdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import chapters  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(REPO, "tests", "fixtures", "syscards")
DPI = 96
# 有代表性的页：封面（大图）、表格和图注、2.2 节的金色译注（另行翻译的部分）、整页图表；
# 连字和上下文替换：haiku-5.5 第 20 页（「——」连字、Lora 的 fi）、opus-4.7 第 210 页（参考文献里数字间的 colon.case，分段写的行）
PAGES = [("haiku-5.5", 1), ("haiku-5.5", 12), ("haiku-5.5", 20), ("opus-4.7", 210), ("opus-5.5", 16), ("opus-5.5", 40)]


def pdf_of(src, slug):
    """译文仓库里这份卡的 PDF"""
    with open(os.path.join(src, "versions.json"), encoding="utf-8") as f:
        return os.path.join(src, json.load(f)["cards"][slug]["files"]["pdf"]["path"])


def render(src, slug, page):
    """原版第 page 页的 PNG"""
    with pymupdf.open(pdf_of(src, slug)) as doc:
        return doc[page - 1].get_pixmap(dpi=DPI).tobytes("png")


def name(slug, page):
    return f"{slug}-p{page:03d}.png"


def positions(src):
    """每页：[[一行文字, [每个字的横坐标 pt]], …]，顺序同网页文字层（chapters.original_pages 不省坐标时的输出）"""
    fonts, out = chapters.Fonts(src), {}
    with tempfile.TemporaryDirectory() as tmp:
        for slug, page in PAGES:
            sheet = chapters.original_pages(pdf_of(src, slug), [page], fonts, tmp, start_only=False)[0]
            rows = []
            for xs, body in re.findall(r'<text x="([^"]+)"[^>]*>(.*?)</text>', sheet):
                if "<tspan" not in body:
                    rows.append([html.unescape(body), [float(v) for v in xs.split()]])
                    continue
                # 分段写的行（chapters._chunks）：普通的段每个字一个坐标；连字和上下文那段只给起点，其余字的位置记 null（不核对）
                text, pos = "", []
                for txs, t in re.findall(r'<tspan x="([^"]+)">([^<]*)</tspan>', body):
                    t = html.unescape(t)
                    v = [float(x) for x in txs.split()]
                    text += t
                    pos += v + [None] * (len(t) - len(v))
                rows.append([text, pos])
            out[name(slug, page)[:-4]] = rows
    return out


def write_json(file, data, **options):
    with open(os.path.join(OUT, file), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, **options)
        f.write("\n")
    print(file)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = sys.argv[1]
    os.makedirs(OUT, exist_ok=True)
    for slug, page in PAGES:
        with open(os.path.join(OUT, name(slug, page)), "wb") as f:
            f.write(render(src, slug, page))
        print(name(slug, page))
    write_json("positions.json", positions(src), separators=(",", ":"))
    write_json("pdfs.json", {slug: hashlib.sha256(open(pdf_of(src, slug), "rb").read()).hexdigest() for slug in dict.fromkeys(s for s, _ in PAGES)}, indent=1)


if __name__ == "__main__":
    main()
