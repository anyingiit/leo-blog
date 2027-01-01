#!/usr/bin/env python3
"""导入 Anthropic 系统卡中文译本（译文仓库 https://github.com/anyingiit/anthropic-system-cards-zh）。

用法：python3 tools/syscard-import/import.py <译文仓库的本地克隆>

译文仓库是唯一来源，它的 versions.json 列出每份卡的标题、版本、原文信息和文件校验和。新增或更新了卡，重跑这一条命令就行：
没变的卡不会重新生成，versions.json 里去掉的卡会删掉。博客里只有在线阅读要用的文件，PDF、HTML、Markdown 从译文仓库的 Release 下载。

每份卡生成 content/translations/system-cards/<目录名>/：
  _index.md、_index.en.md        卡片首页：front matter 里是页面要用的全部数据（版式在 layouts/syscards/）
  <章>/index.md                  重排版（来自译文仓库的 Markdown）
  <章>/original.html、fonts/     原版版式（来自 PDF，见 chapters.py）；PDF、图和分章都没变就沿用，变了才重新生成
  <章>/images/                   图表，两种版式共用
生成的文件不要手改，重新导入会覆盖。改了 chapters.py 的生成方法时加 --rebuild，全部重新生成。
"""
import argparse, glob, hashlib, io, json, os, re, shutil, subprocess, sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import art, chapters  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(REPO, "content/translations/system-cards")
FONTS_DIR = os.path.join(REPO, "static/translations/system-cards/fonts")
FONTS_CSS = os.path.join(REPO, "assets/css/extended/syscards-fonts.css")
BACKGROUND = os.path.join(HERE, "background-text.json")


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def write_page(path, fm, body=""):
    """front matter 每项一行 JSON（YAML 的子集，测试按行解析）"""
    lines = ["---"] + [f"{k}: {json.dumps(v, ensure_ascii=False)}" for k, v in fm.items()] + ["---"]
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n" + body)


def front_matter(path):
    """读回 write_page 写的 front matter；没有这个文件时返回空"""
    if not os.path.isfile(path):
        return {}
    head = open(path, encoding="utf-8").read().split("---\n")[1]
    return {k: json.loads(v) for k, v in (line.split(": ", 1) for line in head.splitlines())}


def downloads(repo, slug, v):
    """译文仓库 Release 里三个附件的地址。附件名的规则和译文仓库 shared-pipeline/release 里的相同：
    opus-5.5 的 1.0.0 → claude-opus-5.5-system-card-zh-unofficial-v1.0.0.pdf"""
    name = slug if slug.startswith("claude-") else f"claude-{slug}"
    base = f"{repo}/releases/download/{v['tag']}/{name}-system-card-zh-unofficial-v{v['version']}"
    return dict(pdf=base + ".pdf", html=base + ".html", md=base + "-markdown.zip")


def facts(v):
    """卡片首页声明里用到的事实"""
    t = v["translation"]
    s22 = t["section_2_2"]
    return dict(model=t["model"], s22=s22["pages"], s22Status=s22["status"], s22Tool=s22["tool"],
                scattered=t["scattered"]["count"], scatteredPages=t["scattered"]["pages"],
                unverifiedNumbers=t["unverified_numbers"])


def images_digest(md_dir, chs):
    """每章用到的图片（文件名和内容）合起来的校验和"""
    h = hashlib.sha256()
    for slug, img in sorted({(ch["slug"], i) for ch in chs for i in chapters.images_in(ch["lines"])}):
        h.update(f"{slug}/{img} {sha256(os.path.join(md_dir, img))}\n".encode())
    return h.hexdigest()


def publish_image(src, out_dir):
    """把译文仓库的一张图存成网页用的 AVIF：最宽 1600px（同站内其他配图最大的一档），透明的部分保持透明；q50、不降低颜色分辨率，
    线条和小字与原图看不出差别，体积约为 WebP q90 的一半。文件名带内容摘要（p012_1.1a2b3c4d.avif），浏览器可以一直缓存"""
    im = Image.open(src)
    im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
    if im.width > 1600:
        im = im.resize((1600, round(im.height * 1600 / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "AVIF", quality=50, subsampling="4:4:4")
    os.makedirs(out_dir, exist_ok=True)
    name = f"{os.path.splitext(os.path.basename(src))[0]}.{hashlib.sha256(buf.getvalue()).hexdigest()[:8]}.avif"
    with open(os.path.join(out_dir, name), "wb") as f:
        f.write(buf.getvalue())


def published_image(img, cdir):
    """这张图（images/x.png）在这一章里的网页文件：(images/ 下的文件名, 宽, 高)"""
    (path,) = glob.glob(glob.escape(os.path.join(cdir, os.path.splitext(img)[0])) + ".????????.avif")
    with Image.open(path) as im:
        return os.path.basename(path), *im.size


def import_card(src, repo, slug, v, fonts, rebuild):
    """导入一份卡，返回是否重新生成了原版版式。fonts() 在真的要生成时才调用（要读译文仓库的字体）"""
    root = os.path.join(OUT, slug)
    for kind in ("pdf", "md"):
        f = v["files"][kind]
        if sha256(os.path.join(src, f["path"])) != f["sha256"]:
            sys.exit(f"{f['path']} 和 versions.json 里的校验和不同：译文改了却没有更新 versions.json")
    pdf, md = (os.path.join(src, v["files"][k]["path"]) for k in ("pdf", "md"))
    md_dir, pages = os.path.dirname(md), v["source"]["pages"]
    chs = chapters.split_md(open(md, encoding="utf-8").read(), pages)
    toc = [dict(slug=c["slug"], title=c["title"], pages=c["pages"]) for c in chs]
    source = dict(pdf=v["files"]["pdf"]["sha256"], images=images_digest(md_dir, chs))

    old = {} if rebuild else front_matter(os.path.join(root, "_index.md"))
    same_toc = [(c["slug"], c["pages"]) for c in old.get("chapters", [])] == [(c["slug"], c["pages"]) for c in toc]
    keep_images = same_toc and old["source"]["images"] == source["images"]
    keep = keep_images and old["source"]["pdf"] == source["pdf"]  # 原版版式里写着图的文件名，换了图也要重新生成
    if not same_toc:
        shutil.rmtree(root, ignore_errors=True)

    files = {}  # 全部图先备好：原版版式的页里可能有相邻一章的图（两章同在一页）
    for ch in chs:
        cdir = os.path.join(root, ch["slug"])
        os.makedirs(cdir, exist_ok=True)
        if not keep_images:
            shutil.rmtree(os.path.join(cdir, "images"), ignore_errors=True)
        for img in dict.fromkeys(chapters.images_in(ch["lines"])):
            if not keep_images:
                publish_image(os.path.join(md_dir, img), os.path.join(cdir, "images"))
            files[ch["slug"], img] = published_image(img, cdir)
    pictures = None if keep else art.Pictures(md_dir, chs, files)

    for weight, ch in enumerate(chs, 1):
        cdir = os.path.join(root, ch["slug"])
        for img in dict.fromkeys(chapters.images_in(ch["lines"])):
            ch["lines"] = [line.replace(f"]({img})", f"](images/{files[ch['slug'], img][0]})") for line in ch["lines"]]
        if not keep:
            shutil.rmtree(os.path.join(cdir, "fonts"), ignore_errors=True)
            fonts().begin_chapter()
            sheets = chapters.original_pages(pdf, range(ch["pages"][0], ch["pages"][1] + 1), fonts(),
                                             lambda pno, im: pictures.find(ch["slug"], pno, im))
            style = fonts().write_chapter(os.path.join(cdir, "fonts"))
            with open(os.path.join(cdir, "original.html"), "w", encoding="utf-8") as f:
                f.write(style + "\n".join(sheets) + "\n")
        write_page(os.path.join(cdir, "index.md"), dict(
            title=ch["title"], weight=weight, pages=ch["pages"],
            description=f"{v['title']}中文译本 · {ch['title']}（非官方，AI 翻译）"), chapters.to_hugo(ch))

    if not keep:
        fonts().end_card(slug)

    en = v["source"]["title"]
    fm = dict(titleEn=en, released=v["source"]["released"], pages=pages, official=v["source"]["url"],
              version=v["version"], repo=repo, date=v["date"], downloads=downloads(repo, slug, v), facts=facts(v))
    write_page(os.path.join(root, "_index.md"), dict(
        title=v["title"] + "中文译本",
        description=f"Anthropic《{en}》的非官方中文译本，AI 翻译，可在线阅读，也可下载 PDF、HTML 和 Markdown。",
        **fm, chapters=toc, source=source,
        # 章节页只在这份卡里列出，不进首页、归档和标签；图片只发布页面真正用到的
        cascade=dict(build=dict(list="local", publishResources=False), target=dict(kind="page"))))
    write_page(os.path.join(root, "_index.en.md"), dict(
        title=f"{en} — Unofficial Chinese Translation",
        description=f"An unofficial, AI-produced Chinese translation of Anthropic's {en}.", **fm))
    print(f"{slug}：v{v['version']}，{len(chs)} 章，{pages} 页；原版版式{'沿用' if keep else '重新生成'}")
    return not keep


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src", help="译文仓库的本地克隆")
    ap.add_argument("--rebuild", action="store_true", help="全部重新生成，不沿用已有的图和原版版式")
    a = ap.parse_args()
    if subprocess.run(["git", "-C", a.src, "status", "--porcelain"], capture_output=True, text=True, check=True).stdout.strip():
        sys.exit("译文仓库有未提交的改动：请先提交或还原，再导入")
    data = json.load(open(os.path.join(a.src, "versions.json"), encoding="utf-8"))
    cards = data["cards"]

    for d in os.listdir(OUT):
        if os.path.isdir(os.path.join(OUT, d)) and d not in cards:
            shutil.rmtree(os.path.join(OUT, d))

    loaded = []

    def fonts():
        if not loaded:
            loaded.append(chapters.Fonts(a.src))
        return loaded[0]

    rebuilt = [d for d, v in cards.items() if import_card(a.src, data["repo"], d, v, fonts, a.rebuild)]

    if rebuilt:
        # 西文字体全部卡共用一份：重新生成的卡用到的字已经记下，再加上沿用的卡用到的字
        for path in glob.glob(os.path.join(OUT, "*", "*", "original.html")):
            if os.path.relpath(path, OUT).split(os.sep)[0] not in rebuilt:
                for f, chars in chapters.shared_chars(open(path, encoding="utf-8").read()).items():
                    fonts().used.setdefault(f, set()).update(chars)
        write_shared_fonts(fonts())
        # 排不出和 PDF 同样字形、画成路径的文字（test_import.py 核对只有已知的几段）
        known = [] if a.rebuild else [x for x in json.load(open(BACKGROUND, encoding="utf-8")) if x["card"] in cards and x["card"] not in rebuilt]
        with open(BACKGROUND, "w", encoding="utf-8") as f:
            json.dump(known + fonts().background, f, ensure_ascii=False, indent=1)
            f.write("\n")

    date = max(v["date"] for v in cards.values())
    common = dict(type="syscards", date=date, cascade=dict(type="syscards"), ShowReadingTime=False, ShowWordCount=False, hideAuthor=True)
    for name, title, text in (
            ("_index.md", "Anthropic 系统卡中文译本", "Claude 模型系统卡（System Card）的非官方中文译本，AI 翻译，仅供参考。"),
            ("_index.en.md", "Anthropic System Cards — Unofficial Chinese Translations",
             "Unofficial, AI-produced Chinese translations of the Claude model system cards.")):
        write_page(os.path.join(OUT, name), dict(title=title, description=text, summary=text, **common))
    print(f"共 {len(cards)} 份系统卡")


def write_shared_fonts(fonts):
    shutil.rmtree(FONTS_DIR, ignore_errors=True)
    css = fonts.write(FONTS_DIR).replace("url(fonts/", "url(/translations/system-cards/fonts/")
    with open(FONTS_CSS, "w", encoding="utf-8") as f:
        f.write("/* 系统卡原版版式文字层用的西文字体（tools/syscard-import 按全部卡用到的字取子集生成，不要手改）；只在打开原版版式时下载。\n"
                "   中文字体按章取子集，@font-face 在各章 original.html 开头 */\n" + css)


if __name__ == "__main__":
    main()
