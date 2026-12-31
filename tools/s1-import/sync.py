#!/usr/bin/env python3
"""从译文仓库 anthropic-s1-zh 的某个 tag 导入译本。译文只在那边改，博客里的译文、配图和下载文件都是复制来的。

    python3 tools/s1-import/sync.py v2.0.2     # 导入这个版本，并设为最新版
    python3 tools/s1-import/sync.py --check    # 从各 tag 重新导入一遍，和博客里的逐字节比较（只读，约 1 分钟）

需要 git 和 gh（译文仓库是私有的，用你登录的 GitHub 账号读取）。只用 Python 标准库。

每个版本的来源记在 sources.json：tag、提交、译文的 sha256，以及博客里这个版本全部文件（含用到的配图）的摘要。
test_sync.py 在 CI 里核对摘要，直接改博客里的译文会不通过；译文仓库的 CI 核对 tag、提交和译文 sha256。
"""
import argparse, filecmp, glob, hashlib, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BLOG = os.path.dirname(os.path.dirname(HERE))
REPO = "anyingiit/anthropic-s1-zh"
ROOT, IMAGES = "content/translations/anthropic-s1", "assets/translations/anthropic-s1/img"
LOCK = "tools/s1-import/sources.json"


class Problem(Exception):
    pass


def read(*path):
    with open(os.path.join(*path), encoding="utf-8") as f:
        return f.read()


def write(text, *path):
    with open(os.path.join(*path), "w", encoding="utf-8") as f:
        f.write(text)


def sha256(*path):
    with open(os.path.join(*path), "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(f.read()).hexdigest()


def order(name):
    return tuple(map(int, name.lstrip("v").split(".")))


def front(text):
    """版本页 front matter 的每一行都是「键: JSON」"""
    return {k: json.loads(v) for k, v in re.findall(r"^(\w+): (.+)$", text.split("\n---\n", 1)[0], re.M)}


def used_images(vdir):
    names = set()
    for p in glob.glob(os.path.join(vdir, "*", "*")):
        if p.endswith("original.html"):
            names |= set(re.findall(r's1img:([^"]+)"', read(p)))
        elif p.endswith("index.md"):
            names |= set(re.findall(r"\(translations/anthropic-s1/img/([^)]+)\)", read(p)))
    return sorted(names)


def digest(blog, name):
    """博客里一个版本的全部文件和它用到的配图合成的摘要"""
    vdir = os.path.join(blog, ROOT, name)
    files = sorted(os.path.relpath(os.path.join(d, f), vdir) for d, _, fs in os.walk(vdir) for f in fs if f != ".DS_Store")
    lines = [f"{sha256(vdir, f)}  {f.replace(os.sep, '/')}\n" for f in files]
    lines += [f"{sha256(blog, IMAGES, i)}  img/{i}\n" for i in used_images(vdir)]
    return hashlib.sha256("".join(lines).encode()).hexdigest()


def verify(blog=BLOG):
    """不联网的检查：博客里的译本和 sources.json 的记录一致。返回问题列表"""
    versions = json.loads(read(blog, LOCK))["versions"]
    present = sorted((d for d in os.listdir(os.path.join(blog, ROOT)) if re.fullmatch(r"v[\d.]+", d)), key=order)
    out = [f"{v} 没有记录来源" for v in present if v not in versions] + [f"{v} 有来源记录，但版本目录不在" for v in versions if v not in present]
    out += [f"{v} 的内容和导入时不同" for v in present if v in versions and digest(blog, v) != versions[v]["digest"]]
    latest = re.search(r"^latest: (\S+)$", read(blog, ROOT, "_index.md"), re.M).group(1)
    if latest != present[-1]:
        out.append(f"_index.md 的 latest 是 {latest}，最新的版本目录是 {present[-1]}")
    return out


# ---- 取译文仓库 ----

def run(*cmd, **kw):
    return subprocess.run(cmd, check=True, stdout=subprocess.PIPE, **kw).stdout


def fetch(tag, dst):
    """取这个 tag 的元信息、译文和原文配图（不取历史和流水线数据），返回提交号"""
    run("git", "clone", "--quiet", "--depth", "1", "--branch", tag, "--filter=blob:none", "--no-checkout",
        "-c", "advice.detachedHead=false", f"https://github.com/{REPO}.git", dst)
    run("git", "-C", dst, "sparse-checkout", "set", "--no-cone", "/metadata.json", "/translation/", "/source/*_files/")
    run("git", "-C", dst, "checkout", "--quiet")
    return run("git", "-C", dst, "rev-parse", "HEAD", text=True).strip()


def fetch_downloads(tag, dst):
    os.makedirs(dst)
    for a in json.loads(run("gh", "api", f"repos/{REPO}/releases/tags/{tag}"))["assets"]:
        with open(os.path.join(dst, os.path.basename(a["name"])), "wb") as f:
            subprocess.run(["gh", "api", "-H", "Accept: application/octet-stream", f"repos/{REPO}/releases/assets/{a['id']}"], check=True, stdout=f)


def source_sha(src):
    """译文 HTML、Markdown 的 sha256；和 metadata.json 记的不一致就报错"""
    files = json.loads(read(src, "metadata.json"))["translation"]["files"]
    out = {k: sha256(src, files[k]["path"]) for k in ("html", "markdown")}
    if any(out[k] != files[k]["sha256"] for k in out):
        raise Problem("译文的 sha256 和译文仓库 metadata.json 里的不一致")
    return out


def convert(src, name, params, titles, root, images):
    """用 import.py 把译文转成 <root>/<name>/"""
    tr = json.loads(read(src, "metadata.json"))["translation"]["files"]
    assets = [d for d in glob.glob(os.path.join(glob.escape(src), "source", "*_files"))]
    cmd = [sys.executable, os.path.join(HERE, "import.py"), "--md", os.path.join(src, tr["markdown"]["path"]),
           "--html", os.path.join(src, tr["html"]["path"]), "--images", os.path.join(src, "translation", "图片中文版")]
    for d in assets:
        cmd += ["--images", d]
    for k in ("filed", "captured", "source", "form", "date", "notes", "weight"):
        cmd += [f"--{k}", str(params[k])]
    for slug, title in titles.items():
        cmd += ["--title", f"{slug}={title}"]
    r = subprocess.run(cmd + ["--root", root, "--assets", images, "--version", name], capture_output=True, text=True)
    if r.returncode:
        raise Problem(f"import.py 没有成功：{r.stderr.strip()}")


# ---- 导入 ----

def add_downloads(vdir, name, downloads, contact, base):
    """放入 Release 的单文件 HTML 和 PDF（核对 SHA256SUMS），把大小和校验和写进版本页"""
    stem = f"anthropic-s1-zh-unofficial-{name}"
    sums = {f: s for s, f in (line.split() for line in read(downloads, "SHA256SUMS").splitlines())}
    os.makedirs(os.path.join(vdir, "files"))
    dl = {}
    # 内容目录里的 .html 会被 Hugo 当成文章，所以存成 .html.raw，由 downloads.html 模板以 .html 的名字发布
    for kind, ext, saved in (("html", ".html", ".html.raw"), ("pdf", ".pdf", ".pdf")):
        path = os.path.join(downloads, stem + ext)
        if not os.path.exists(path) or sums.get(stem + ext) != sha256(path):
            raise Problem(f"Release 附件 {stem + ext} 缺失，或和 SHA256SUMS 不一致")
        shutil.copyfile(path, os.path.join(vdir, "files", stem + saved))
        dl[kind] = {"file": f"files/{stem + saved}", "bytes": os.path.getsize(path), "sha256": sums[stem + ext]}
    index = read(vdir, "_index.md")
    write(index.replace("\n---\n", f"\ndownloads: {json.dumps(dl, ensure_ascii=False)}\n---\n", 1), vdir, "_index.md")
    # 两边各自分章，目录必须相同；网址和下架联系方式要和博客的设置相同
    html = read(downloads, stem + ".html")
    toc = [(slug, title) for slug, title in re.findall(r'<li><a href="#ch-([^"]+)">([^<]+)</a>', html)]
    mine = [(c["slug"], c["title"]) for c in front(index)["chapters"]]
    if toc != mine:
        raise Problem(f"下载文件的目录和博客分出的章节不同：{sorted(set(toc) ^ set(mine))[:4]}")
    for text in (f'rel="canonical" href="{base}translations/anthropic-s1/{name}/"', f"mailto:{contact}"):
        if text not in html:
            raise Problem(f"下载文件里没有 {text}：译文仓库 metadata.json 的 online_url、contact 要和 hugo.yaml 一致")


def set_latest(blog, name, meta):
    """栏目页指向新版本，原来的最新版改为不进搜索引擎；英文说明页更新版本那一行"""
    index = read(blog, ROOT, "_index.md")
    old = re.search(r"^latest: (\S+)$", index, re.M).group(1)
    index = index.replace(f"latest: {old}\n", f"latest: {name}\n", 1)
    index, n = re.subn(r'^(\s+path: "\{.+)\}"$', rf'\1,/{ROOT[8:]}/{old},/{ROOT[8:]}/{old}/**}}"', index, count=1, flags=re.M)
    kept = sorted((d for d in os.listdir(os.path.join(blog, ROOT)) if re.fullmatch(r"v[\d.]+", d) and d != name), key=order)
    line = (f"Current version: {name} (finalized {meta['translation']['released']}; {', '.join(kept[:-1])} and {kept[-1]} are kept). "
            f"Original captured {meta['source']['captured_at'][:16].replace('T', ' ')} UTC.")
    en, m = re.subn(r"^Current version: .+$", line, read(blog, ROOT, "_index.en.md"), count=1, flags=re.M)
    if n != 1 or m != 1:
        raise Problem("_index.md 的 noindex 列表或 _index.en.md 的 Current version 一行找不到，格式变了？")
    write(index, blog, ROOT, "_index.md")
    write(en, blog, ROOT, "_index.en.md")
    return old


def sync(tag, src, commit, downloads, blog=BLOG):
    meta = json.loads(read(src, "metadata.json"))
    s, tr = meta["source"], meta["translation"]
    lock = json.loads(read(blog, LOCK))
    if tag != "v" + tr["version"]:
        raise Problem(f"{tag} 里 metadata.json 的版本是 {tr['version']}")
    if tag in lock["versions"] or os.path.exists(os.path.join(blog, ROOT, tag)):
        raise Problem(f"博客已经有 {tag}（历史版本只增不改）")
    if any(order(tag) < order(v) for v in lock["versions"]):
        raise Problem(f"{tag} 比博客的最新版旧")
    sha = source_sha(src)
    params = {"filed": s["filed_date"], "captured": s["captured_at"], "source": s["url"], "form": s["form_type"],
              "date": tr["released"], "notes": tr["summary"], "weight": 1}
    hugo = read(blog, "hugo.yaml")
    contact, base = (re.search(rf"^\s*{k}: (\S+)", hugo, re.M).group(1) for k in ("s1Contact", "baseURL"))
    # 先在临时目录里做完、检查完，再放进博客，中途失败不会留下半个版本
    with tempfile.TemporaryDirectory() as tmp:
        images = os.path.join(tmp, "img")
        shutil.copytree(os.path.join(blog, IMAGES), images)
        convert(src, tag, params, tr.get("chapter_titles", {}), tmp, images)
        add_downloads(os.path.join(tmp, tag), tag, downloads, contact, base.rstrip("/") + "/")
        for i in used_images(os.path.join(tmp, tag)):
            if not os.path.exists(os.path.join(blog, IMAGES, i)):
                shutil.copyfile(os.path.join(images, i), os.path.join(blog, IMAGES, i))
        shutil.copytree(os.path.join(tmp, tag), os.path.join(blog, ROOT, tag))
    old = set_latest(blog, tag, meta)
    lock["versions"][tag] = {"tag": tag, "commit": commit, "sha256": sha, "downloads": "release", "digest": digest(blog, tag)}
    write(json.dumps(lock, ensure_ascii=False, indent=2) + "\n", blog, LOCK)
    log = read(blog, "CHANGELOG.md")
    write(re.sub(r"(## \[Unreleased\].*?### Changed\n\n)", lambda m: m.group(1) +
                 f"- Anthropic 招股书译本发布 {tag}（译文仓库 anthropic-s1-zh {tag}：{tr['summary']}），{old} 保留为历史版本。\n",
                 log, count=1, flags=re.S), blog, "CHANGELOG.md")
    if front(read(blog, ROOT, old, "_index.md"))["source"] != s["url"]:
        print("原文换了：请手工更新 _index.md、_index.en.md 里对原文的介绍")


# ---- 重新导入比较 ----

def recheck(name, entry, blog=BLOG):
    """从记录的 tag 重新导入，和博客里的比较。返回问题列表"""
    vdir = os.path.join(blog, ROOT, name)
    fm = front(read(vdir, "_index.md"))
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "src")
        out = [] if fetch(entry["tag"], src) == entry["commit"] else [f"{name}：{entry['tag']} 指向的提交变了"]
        if source_sha(src) != entry["sha256"]:
            out.append(f"{name}：译文的 sha256 和记录不同")
        images = os.path.join(tmp, "img")
        shutil.copytree(os.path.join(blog, IMAGES), images)
        before = set(os.listdir(images))
        # 早期版本的日期、标题是在博客这边定的，按博客现有的 front matter 重做，比较正文、原版页面和配图
        convert(src, name, fm, {c["slug"]: c["title"] for c in fm["chapters"]}, tmp, images)
        out += [f"{name}：配图 {i} 和译文仓库不同" for i in sorted(set(os.listdir(images)) - before)]
        for c in fm["chapters"]:
            for f in ("index.md", "original.html"):
                if not filecmp.cmp(os.path.join(tmp, name, c["slug"], f), os.path.join(vdir, c["slug"], f), shallow=False):
                    out.append(f"{name}：{c['slug']}/{f} 和译文仓库不同")
        if entry["downloads"] == "release":
            dl = os.path.join(tmp, "dl")
            fetch_downloads(entry["tag"], dl)
            out += [f"{name}：{d['file']} 和 Release 附件不同" for d in fm["downloads"].values()
                    if sha256(dl, os.path.basename(d["file"]).removesuffix(".raw")) != d["sha256"]]
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("tag", nargs="?", help="译文仓库的 tag，如 v2.0.2")
    ap.add_argument("--check", action="store_true", help="不导入，只核对博客里的各版本")
    a = ap.parse_args()
    if bool(a.tag) == a.check:
        ap.error("给一个 tag，或用 --check")
    try:
        if a.check:
            problems = verify()
            for name, entry in json.loads(read(BLOG, LOCK))["versions"].items():
                found = recheck(name, entry)
                print(f"{name}（{entry['tag']}）：{'不一致' if found else '一致'}")
                problems += found
            sys.exit("\n".join(problems) or None)
        with tempfile.TemporaryDirectory() as tmp:
            src, dl = os.path.join(tmp, "src"), os.path.join(tmp, "dl")
            commit = fetch(a.tag, src)
            fetch_downloads(a.tag, dl)
            sync(a.tag, src, commit, dl)
        print(f"已导入 {a.tag}。接着跑 tests/ 里的 s1 测试，开 PR，看过预览再合并")
    except Problem as e:
        sys.exit(f"sync.py: {e}")
    except subprocess.CalledProcessError as e:
        sys.exit(f"sync.py: 命令没有成功：{' '.join(map(str, e.cmd))}")


if __name__ == "__main__":
    main()
