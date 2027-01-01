"""原版版式里文字以外的内容：PDF 一页除去已放进文字层的字，剩下的表格线、色块、圆点、边框和图表图片。

线条、色块和原版留下的少量字形（圆点、表情等）转成 SVG 路径，直接写在网页里；图表图片用 HTML 的 <img>，
和重排版是同一个文件（import.py 按译文仓库的图存的 AVIF，见 Pictures），所以两种版式共用一份下载。
来源是 MuPDF 把这一页转成的 SVG（page.get_svg_image）：每个图元带自己的变换和好几层裁剪，绝大多数裁剪不起作用。
这里把变换算进坐标、去掉不起作用的裁剪和看不见的图元、把同色的合成一条路径。遇到没见过的写法就报错，不会悄悄漏画。
"""
import base64
import io
import os
import re
import xml.etree.ElementTree as ET

NUM = re.compile(r"[MLHVCZ]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?")
ARGS = {"M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "Z": 0}
GLYPH = 48  # 表情小图最宽 48px：排在 11pt 的字里，3 倍屏上也够清晰
EPS = 0.02  # pt：裁剪边和图形的边差这么多以内算重合


def _tag(e):
    return e.tag.split("}")[-1]


def _href(e):
    return e.get("{http://www.w3.org/1999/xlink}href")


def _matrix(e):
    t = e.get("transform")
    return tuple(float(v) for v in t[7:-1].split(",")) if t else (1, 0, 0, 1, 0, 0)


def _mul(m, n):
    """先做 n 再做 m"""
    a, b, c, d, e, f = m
    g, h, i, j, k, l = n
    return (a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f)


def _path(d, m):
    """路径 → [(命令 M/L/C/Z, [页面坐标的点])]；H、V 都写成 L"""
    a, b, c, dd, e, f = m
    toks, out, i, x, y, cmd = NUM.findall(d), [], 0, 0.0, 0.0, None
    if re.sub(r"[\s,]", "", NUM.sub("", d)):
        raise ValueError(f"没见过的路径写法：{d[:80]}")
    while i < len(toks):
        if toks[i] in ARGS:
            cmd = toks[i]
            i += 1
        elif cmd == "M":
            cmd = "L"  # M 后面接着的坐标是画线
        n = ARGS[cmd]
        v = [float(t) for t in toks[i:i + n]]
        i += n
        if cmd == "Z":
            out.append(("Z", []))
            continue
        if cmd == "H":
            v = [v[0], y]
        elif cmd == "V":
            v = [x, v[0]]
        x, y = v[-2:]
        out.append(("L" if cmd in "HV" else cmd, [(a * p + c * q + e, b * p + dd * q + f) for p, q in zip(v[::2], v[1::2])]))
    return out


def _bbox(segs):
    pts = [p for _, ps in segs for p in ps]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys)) if pts else None


def _rect(segs):
    """横平竖直的一个矩形时返回它的范围，否则 None"""
    pts = [p for _, ps in segs for p in ps]
    if [c for c, _ in segs if c in "MC"] != ["M"] or len(pts) not in (4, 5) or (len(pts) == 5 and pts[4] != pts[0]):
        return None
    box = _bbox(segs)
    corners = {(round(x, 3), round(y, 3)) for x, y in pts}
    return box if corners == {(round(x, 3), round(y, 3)) for x in (box[0], box[2]) for y in (box[1], box[3])} and len(corners) == 4 else None


def _overlap(a, b):
    return a[0] < b[2] - EPS and b[0] < a[2] - EPS and a[1] < b[3] - EPS and b[1] < a[3] - EPS


def _inside(a, b):
    return a[0] >= b[0] - EPS and a[1] >= b[1] - EPS and a[2] <= b[2] + EPS and a[3] <= b[3] + EPS


def _meet(a, b):
    return (max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3]))


def _n(v):
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return re.sub(r"^(-?)0\.", r"\1.", s) if s != "-0" else "0"


def _d(segs):
    """路径写成相对坐标（同样的圆点、表格线写出来就是同样的一串，压缩后几乎不占地方）；每个子路径的点都先相对起点取整，误差不累积"""
    out, ox, oy, x, y = [], 0, 0, 0, 0
    for c, ps in segs:
        if c == "Z":
            out.append("z")
            x, y = 0, 0
        elif c == "M":
            ox, oy = ps[0]
            out.append(f"M{_n(ox)} {_n(oy)}")
            x, y = 0, 0
        else:
            r = [(round(p - ox, 2), round(q - oy, 2)) for p, q in ps]
            if c == "L":
                dx, dy = r[0][0] - x, r[0][1] - y
                out.append(f"v{_n(dy)}" if abs(dx) < .005 else f"h{_n(dx)}" if abs(dy) < .005 else f"l{_n(dx)} {_n(dy)}")
            else:
                out.append("c" + " ".join(f"{_n(p - x)} {_n(q - y)}" for p, q in r))
            x, y = r[-1]
    return "".join(out)


class Item:
    """画在页面上的一样东西。kind：fill（路径）、stroke（描边）、glyph（彩色表情，小图）、image（图表）"""

    def __init__(self, kind, box, **kw):
        self.kind, self.box, self.clip = kind, box, None
        self.__dict__.update(kw)


def _picture(defs, g, m, mask=None):
    """<g transform><image></g> → 图元 (范围, RGBA/RGB 图)"""
    from PIL import Image
    g, image = g, g[0]
    m = _mul(m, _matrix(g))
    if _tag(image) == "use":
        image = defs[_href(image)[1:]]
    im = Image.open(io.BytesIO(base64.b64decode(_href(image).split(",", 1)[1])))
    if mask is not None:
        box, shade = _picture(defs, mask[0], (1, 0, 0, 1, 0, 0))
        im = im.convert("RGB")
        im.putalpha(shade.convert("L").resize(im.size))
    w, h = float(image.get("width")), float(image.get("height"))
    if m[1] or m[2] or m[0] <= 0:
        raise ValueError("图片是斜的或左右翻转的")
    ys = sorted((m[5], m[5] + m[3] * h))
    return (m[4], ys[0], m[4] + m[0] * w, ys[1]), im


def items(page, layer=()):
    """这一页要画的全部图元，按画的先后。layer 是已经放进文字层的字的起点，这些字不再画；
    按每个字自己的起点去掉，不按范围，旁边和同一处的别的内容（如写在空格位置上的表情）一个不少"""
    root = ET.fromstring(page.get_svg_image(text_as_path=True))
    defs = {e.get("id"): e for e in root.iter() if e.get("id")}
    paper = (0, 0, page.rect.width, page.rect.height)
    out, done = [], {}
    for x, y in layer:
        for a in (-1, 0, 1):
            for b in (-1, 0, 1):
                done.setdefault((round(x * 20) + a, round(y * 20) + b), []).append((x, y))
    hit = set()

    def add(it, clips):
        """加上裁剪：没碰到边的裁剪不用管；矩形色块直接裁小；其余带着裁剪范围画"""
        box = it.box
        for c in clips:
            box = _meet(box, c)
        if box[2] - box[0] < -EPS or box[3] - box[1] < -EPS or (it.kind != "stroke" and (box[2] - box[0] <= 0 or box[3] - box[1] <= 0)):
            return  # 整个被裁掉
        if not _inside(it.box, box):
            if it.kind == "fill" and _rect(it.segs):
                x0, y0, x1, y1 = box
                it.segs = [("M", [(x0, y0)]), ("L", [(x1, y0)]), ("L", [(x1, y1)]), ("L", [(x0, y1)]), ("Z", [])]
            elif it.kind != "image" or max(abs(u - v) for u, v in zip(it.box, box)) > .5:  # 图片的边只多出不到半个点：看不出来，不裁
                it.clip = box
        it.seen = box
        out.append(it)

    def walk(e, m, clips, mask=None):
        tag = _tag(e)
        if tag == "defs":
            return
        if tag == "g":
            clip, mk = e.get("clip-path"), e.get("mask")
            if clip:
                shape = defs[clip[5:-1]][0]
                box = _rect(_path(shape.get("d"), _mul(m, _matrix(shape))))
                if not box:
                    if len(e):
                        raise ValueError("裁剪不是矩形")
                    return
                clips = clips + [box]
            if len(e) == 1 and _tag(e[0]) in ("image", "use") and (_tag(e[0]) == "image" or _href(e[0]).startswith("#image")):
                box, im = _picture(defs, e, m, mask)
                add(Item("image", box, im=im), clips)
                return
            if mk:
                mask = defs[mk[5:-1]]
            m = _mul(m, _matrix(e))
            for k in e:
                walk(k, m, clips, mask)
        elif tag == "path":
            m2 = _mul(m, _matrix(e))
            segs = _path(e.get("d"), m2)
            box = _bbox(segs)
            if not box:
                return
            if e.get("stroke"):
                sx, sy = abs(m2[0]), abs(m2[3])
                if e.get("fill") != "none" or m2[1] or m2[2] or abs(sx - sy) > 1e-3 * sx or e.get("stroke-dasharray"):
                    raise ValueError("没见过的描边")
                width = float(e.get("stroke-width", 1)) * sx
                box = (box[0] - width / 2, box[1] - width / 2, box[2] + width / 2, box[3] + width / 2)
                add(Item("stroke", box, segs=segs, color=e.get("stroke"), width=width), clips)
            else:
                add(Item("fill", box, segs=segs, color=e.get("fill") or "#000000", rule=e.get("fill-rule")), clips)
        elif tag == "use":
            shape, m2 = defs[_href(e)[1:]], _mul(m, _matrix(e))
            if _tag(shape) == "path":
                at = done.get((round(m2[4] * 20), round(m2[5] * 20)))
                if at:
                    hit.update(at)
                    return
                segs = _path(shape.get("d"), m2)
                if segs:  # 空格没有轮廓
                    add(Item("fill", _bbox(segs), segs=segs, color=e.get("fill") or "#000000", rule=None), clips)
            elif len(shape) and _tag(shape[0]) == "mask":  # 彩色表情：字体里存的是小图
                box, im = _picture(defs, shape[1][0], m2, shape[0])
                add(Item("glyph", box, im=im), clips)
            else:  # 字体里的字形本身是一组图形（Type3）：颜色用写这个字时的颜色
                for k in shape:
                    if _tag(k) != "path" or k.get("stroke"):
                        raise ValueError("没见过的字形")
                    segs = _path(k.get("d"), _mul(m2, _matrix(k)))
                    if segs:
                        add(Item("fill", _bbox(segs), segs=segs, color=k.get("fill") or e.get("fill") or "#000000", rule=k.get("fill-rule")), clips)
        elif tag != "svg":
            raise ValueError(f"没见过的图元 {tag}")
        else:
            for k in e:
                walk(k, m, clips)

    walk(root, (1, 0, 0, 1, 0, 0), [paper])
    if len(hit) != len(set(layer)):
        raise ValueError(f"文字层里有 {len(set(layer) - hit)} 个字在页面上找不到：{sorted(set(layer) - hit)[:5]}")
    # 看不见的：白色画在还什么都没有的地方（网页的纸面本来就是白的）
    seen = []
    for it in out:
        if it.kind == "fill" and it.color == "#ffffff" and not any(_overlap(it.seen, o.seen) for o in seen):
            continue
        seen.append(it)
    return seen


def _svg(its, page_id):
    """图元 → SVG 元素。同样画法的合成一条路径：中间隔着的图元不和它重叠时才合，画出来不变"""
    groups = []  # [画法, 裁剪, [图元]]
    for it in its:
        style = (it.kind, getattr(it, "color", None), getattr(it, "rule", None), _n(getattr(it, "width", 0)), it.clip)
        for g in reversed(groups):
            same = g[0] == style and it.kind != "glyph"
            # 填色的互相重叠时不合（方向相反的重叠处会变成空洞）
            if same and (it.kind == "stroke" or not any(_overlap(it.seen, o.seen) for o in g[1])):
                g[1].append(it)
                break
            if any(_overlap(it.seen, o.seen) for o in g[1]):
                groups.append([style, [it]])
                break
        else:
            groups.append([style, [it]])
    out, defs, clips, emoji = [], [], {}, {}
    for (kind, color, rule, width, clip), g in groups:
        at = ""
        if clip:
            k = clips.setdefault(clip, f"{page_id}{'abcdefghijklmnopqrstuvwxyz'[len(clips)]}")
            at = f' clip-path="url(#{k})"'
        if kind == "glyph":  # 表情：同一个图只写一次，用几次就引用几次
            from PIL import Image
            x0, y0, x1, y1 = g[0].box
            im = g[0].im
            if im.width > GLYPH:
                im = im.resize((GLYPH, round(im.height * GLYPH / im.width)), Image.LANCZOS)
            key = (im.tobytes(), _n(x1 - x0), _n(y1 - y0))
            if key not in emoji:
                k = emoji[key] = f"{page_id}e{len(emoji)}"
                buf = io.BytesIO()
                im.save(buf, "WEBP", lossless=True, quality=100, method=6)
                defs.append(f'<image id="{k}" width="{key[1]}" height="{key[2]}" href="data:image/webp;base64,{base64.b64encode(buf.getvalue()).decode()}"/>')
            out.append(f'<use href="#{emoji[key]}" x="{_n(x0)}" y="{_n(y0)}"{at}/>')
            continue
        d = "".join(_d(it.segs) for it in g)
        if kind == "stroke":
            out.append(f'<path fill="none" stroke="{color}"{"" if width == "1" else f" stroke-width={chr(34)}{width}{chr(34)}"}{at} d="{d}"/>')
        else:
            out.append(f'<path{"" if color == "#000000" else f" fill={chr(34)}{color}{chr(34)}"}{" fill-rule=" + chr(34) + rule + chr(34) if rule else ""}{at} d="{d}"/>')
    for c, k in clips.items():
        box = [("M", [(c[0], c[1])]), ("L", [(c[2], c[1])]), ("L", [(c[2], c[3])]), ("L", [(c[0], c[3])]), ("Z", [])]
        defs.append(f'<clipPath id="{k}"><path d="{_d(box)}"/></clipPath>')
    return (f"<defs>{''.join(defs)}</defs>" if defs else "") + "".join(out)


def layers(page, pno, pictures, layer=()):
    """返回 (垫在图片下面的 SVG 元素, 图片 <img>, 图片上面的 SVG 元素)。
    pictures(pno, 图) 返回这张图的 (地址, 说明, 宽, 高)"""
    its = items(page, layer)
    pics = [i for i, it in enumerate(its) if it.kind == "image"]
    under = {i for i, it in enumerate(its) if it.kind != "image" and any(i < j and _overlap(it.seen, its[j].seen) for j in pics)}
    while True:  # 垫在下面的那些，比它先画又和它重叠的也要垫在下面
        more = {i for i, it in enumerate(its) if it.kind != "image" and i not in under and any(i < j and _overlap(it.seen, its[j].seen) for j in under)}
        if not more:
            break
        under |= more
    for i in under:
        if any(j < i and _overlap(its[i].seen, its[j].seen) for j in pics):
            raise ValueError(f"第 {pno} 页有画在两张图之间的内容，要多分一层")
    W, H = page.rect.width, page.rect.height
    imgs = []
    for j in pics:
        it = its[j]
        src, alt, w, h = pictures(pno, it.im)
        x0, y0, x1, y1 = it.box
        # 位置用 translate（百分比按图自己的宽高算）：用 left/top 时浏览器会把图对齐到整像素，和 PDF 最多差 1px
        css = f"width:{(x1 - x0) / W:.4%};height:{(y1 - y0) / H:.4%};transform:translate({x0 / (x1 - x0):.4%},{y0 / (y1 - y0):.4%})"
        if it.clip:
            a, b, c, d = it.clip
            css += f";clip-path:inset({(b - y0) / (y1 - y0):.3%} {(x1 - c) / (x1 - x0):.3%} {(y1 - d) / (y1 - y0):.3%} {(a - x0) / (x1 - x0):.3%})"
        imgs.append(f'<img class="sc-pic" src="{src}" alt="{alt}" width="{w}" height="{h}" style="{css}">')
    return (_svg([its[i] for i in sorted(under)], f"sc{pno}u"), "".join(imgs),
            _svg([it for i, it in enumerate(its) if i not in under and it.kind != "image"], f"sc{pno}"))


class Pictures:
    """一份卡的图表：PDF 里的图 → 重排版用的同一张图（译文仓库 md/images/ 里的原图，网页上是它的 AVIF）"""

    def __init__(self, md_dir, chs, files):
        """files：{(章, images/x.png): (网页上的文件名, 宽, 高)}"""
        self.md_dir, self.files, self.cache = md_dir, files, {}
        self.names, self.alts = {}, {}
        for ch in chs:
            for alt, img in re.findall(r"!\[([^\]]*)\]\((images/[^)\s]+)\)", "\n".join(ch["lines"])):
                self.names.setdefault(img, []).append(ch["slug"])
                self.alts.setdefault(img, alt)

    def _flat(self, im):
        """透明的部分垫白"""
        from PIL import Image
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            bg = Image.new("RGBA", im.size, "white")
            bg.alpha_composite(im)
            im = bg
        return im.convert("RGB")

    def _load(self, img):
        from PIL import Image
        if img not in self.cache:
            im = self._flat(Image.open(os.path.join(self.md_dir, img)))
            self.cache[img] = (im.size, im, im.resize((96, 96), Image.BOX))
        return self.cache[img]

    def find(self, slug, pno, im):
        """先找这一页前后的图（文件名 pNNN_k 是英文原版的页码，译本可能差一两页），再找全书的"""
        import html
        from PIL import Image, ImageChops, ImageStat
        im = self._flat(im)
        thumb = im.resize((96, 96), Image.BOX)
        near = lambda n: abs(int(m.group(1)) - pno) if (m := re.match(r"images/p(\d+)", n)) else 999
        best = (99, None)
        for img in sorted(self.names, key=near):
            if best[1] and near(img) > 3:
                break
            size, full, small = self._load(img)
            if abs(size[0] / size[1] / (im.width / im.height) - 1) > .03 and min(im.size) > 40:
                continue
            diff = sum(ImageStat.Stat(ImageChops.difference(thumb, small)).mean) / 3
            if diff < 4 and size == im.size:  # 一样大：逐像素比，几张相似的图也分得清
                diff = sum(ImageStat.Stat(ImageChops.difference(im, full)).mean) / 3
            if diff < 4 and diff < best[0]:
                best = (diff, img)
            if diff == 0:
                break
        if not best[1]:
            raise ValueError(f"第 {pno} 页的图（{im.size}）在 Markdown 里找不到")
        img = best[1]
        owner = slug if slug in self.names[img] else self.names[img][0]
        name, w, h = self.files[(owner, img)]
        return f"scimg:{owner}/{name}", html.escape(self.alts[img]), w, h
