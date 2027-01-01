"""sync.py 的测试，并核对博客里的译本和来源记录（sources.json）一致：不联网。

    python3 -m unittest discover -s tools/s1-import -v

test_nobody_edited_translations 不通过，说明有人直接改了博客里的译文、配图或早期版本的下载文件。
译文只能在译文仓库 anthropic-s1-zh 里改、发新版本，再用 sync.py 导入。
"""
import hashlib, io, json, os, shutil, sys, tempfile, unittest, urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sync  # noqa: E402

MD = "# 封面\n\n![](<图片中文版/chart.jpg>)\n\n<!-- 原文第 1 页 / page 1 -->\n\n# 风险因素\n\n正文 $1\n\n<!-- 原文第 2 页 / page 2 -->\n"
HTML = ('<div class="outer"><div style="--justify:justify;"><img src="x_files/chart.jpg"></div>'
        '<div style="--justify:justify;"><img src="x_files/logo.png"></div></div>\n</text>')
DOWNLOAD = ('<li><a href="#ch-cover">封面与目录</a><small>第 1 页</small></li><li><a href="#ch-risk-factors">风险因素</a><small>第 2 页</small></li>')


def sha(text):
    return hashlib.sha256(text.encode()).hexdigest()


class Repository(unittest.TestCase):
    def test_nobody_edited_translations(self):
        self.assertEqual(sync.verify(), [], "博客里的译文是从译文仓库复制来的，不要直接改：去 anthropic-s1-zh 改好发新版本，再运行 sync.py")

    def test_sources_complete(self):
        lock = json.loads(sync.read(sync.BLOG, sync.LOCK))
        for name, v in lock["versions"].items():
            with self.subTest(name):
                self.assertRegex(v["tag"], r"^v\d+\.\d+\.\d+$")
                self.assertRegex(v["commit"], r"^[0-9a-f]{40}$")
                self.assertIn(v["downloads"], ("blog", "release"))
                # blog：文件在博客里；release：只有指向译文仓库 Release 的链接
                vdir = os.path.join(sync.BLOG, sync.ROOT, name)
                where = {"blog": "file", "release": "url"}[v["downloads"]]
                for d in sync.front(sync.read(vdir, "_index.md"))["downloads"].values():
                    self.assertEqual(set(d), {where, "bytes", "sha256"})
                self.assertEqual(os.path.isdir(os.path.join(vdir, "files")), where == "file")


class Sync(unittest.TestCase):
    """在临时目录里放一个最小的博客和译文仓库，走一遍导入"""

    def setUp(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        self.blog, self.src, self.dl = (os.path.join(tmp, d) for d in ("blog", "src", "dl"))
        self.root = os.path.join(self.blog, sync.ROOT)
        for d in (self.root + "/v1.0", self.blog + "/" + sync.IMAGES, self.blog + "/tools/s1-import",
                  self.src + "/translation/图片中文版", self.src + "/source/x_files", self.dl):
            os.makedirs(d)
        sync.write('---\nversion: "v1.0"\nsource: "https://sec.example/a"\n---\n', self.root, "v1.0/_index.md")
        sync.write('---\nlatest: v1.0\ncascade:\n  - target:\n      path: "{/translations/anthropic-s1/v0.9,/translations/anthropic-s1/v0.9/**}"\n---\n', self.root, "_index.md")
        os.makedirs(self.root + "/v0.9")
        sync.write("x", self.root, "v0.9/_index.md")
        sync.write("intro\n\nCurrent version: v1.0 (old).\n", self.root, "_index.en.md")
        sync.write("## [Unreleased]\n\n### Changed\n\n- 旧的一条\n", self.blog, "CHANGELOG.md")
        lock = {"versions": {v: {"tag": v, "digest": sync.digest(self.blog, v)} for v in ("v0.9", "v1.0")}}
        sync.write(json.dumps(lock), self.blog, sync.LOCK)

        sync.write(MD, self.src, "translation/t.md")
        sync.write(HTML, self.src, "translation/t.html")
        sync.write("zh", self.src, "translation/图片中文版/chart.jpg")
        sync.write("en", self.src, "source/x_files/chart.jpg")
        sync.write("logo", self.src, "source/x_files/logo.png")
        sync.write(json.dumps({
            "source": {"filed_date": "2026-01-02", "captured_at": "2026-01-03T04:05:06Z", "url": "https://sec.example/a", "form_type": "424B4"},
            "translation": {"version": "1.0.1", "released": "2026-01-04", "summary": "改错字", "files": {
                "html": {"path": "translation/t.html", "sha256": sha(HTML)}, "markdown": {"path": "translation/t.md", "sha256": sha(MD)}}},
        }), self.src, "metadata.json")
        self.release(DOWNLOAD)

    def release(self, html):
        name = "anthropic-s1-zh-unofficial-v1.0.1"
        sync.write(html, self.dl, name + ".html")
        sync.write("pdf", self.dl, name + ".pdf")
        sync.write(f"{sha(html)}  {name}.html\n{sha('pdf')}  {name}.pdf\n", self.dl, "SHA256SUMS")

    def run_sync(self, tag="v1.0.1"):
        sync.sync(tag, self.src, "c" * 40, self.dl, self.blog)

    def refuses(self, message, tag="v1.0.1"):
        with self.assertRaisesRegex(sync.Problem, message):
            self.run_sync(tag)
        self.assertFalse(os.path.exists(os.path.join(self.root, "v1.0.1")), "没导入成功就不应留下版本目录")

    def test_import(self):
        self.run_sync()
        fm = sync.front(sync.read(self.root, "v1.0.1/_index.md"))
        self.assertEqual((fm["form"], fm["date"], fm["notes"]), ("424B4", "2026-01-04", "改错字"))
        url = "https://github.com/anyingiit/anthropic-s1-zh/releases/download/v1.0.1/anthropic-s1-zh-unofficial-v1.0.1"
        self.assertEqual(fm["downloads"], {"html": {"url": url + ".html", "bytes": len(DOWNLOAD.encode()), "sha256": sha(DOWNLOAD)},
                                           "pdf": {"url": url + ".pdf", "bytes": 3, "sha256": sha("pdf")}})
        self.assertFalse(os.path.exists(os.path.join(self.root, "v1.0.1/files")), "下载文件不进博客")
        self.assertEqual(sync.read(self.blog, sync.IMAGES, "chart.jpg"), "zh", "有中文版的配图用中文版")
        index = sync.read(self.root, "_index.md")
        self.assertIn("latest: v1.0.1\n", index)
        self.assertIn('/v0.9/**,/translations/anthropic-s1/v1.0,/translations/anthropic-s1/v1.0/**}"', index)
        self.assertIn("Current version: v1.0.1 (finalized 2026-01-04; v0.9 and v1.0 are kept). Original captured 2026-01-03 04:05 UTC.",
                      sync.read(self.root, "_index.en.md"))
        self.assertIn("### Changed\n\n- Anthropic 招股书译本发布 v1.0.1", sync.read(self.blog, "CHANGELOG.md"))
        self.assertEqual(sync.verify(self.blog), [])
        with self.assertRaisesRegex(sync.Problem, "已经有 v1.0.1"):
            self.run_sync()

    def test_edits_are_detected(self):
        self.run_sync()
        for path in (os.path.join(self.root, "v1.0.1/risk-factors/index.md"), os.path.join(self.blog, sync.IMAGES, "logo.png")):
            text = sync.read(path)
            sync.write(text + "改", path)
            self.assertEqual(sync.verify(self.blog), ["v1.0.1 的内容和导入时不同"], path)
            sync.write(text, path)
        os.makedirs(os.path.join(self.root, "v1.0.2"))
        self.assertIn("v1.0.2 没有记录来源", sync.verify(self.blog))

    def test_refuses_bad_source(self):
        self.refuses("版本是 1.0.1", tag="v1.0.2")
        sync.write(MD + "手改", self.src, "translation/t.md")
        self.refuses("译文的 sha256")
        sync.write(MD, self.src, "translation/t.md")
        self.release(DOWNLOAD.replace("风险因素", "风险"))
        self.refuses("目录和博客分出的章节不同")
        self.release(DOWNLOAD)
        sync.write("别的", self.dl, "anthropic-s1-zh-unofficial-v1.0.1.pdf")
        self.refuses("和 SHA256SUMS 不一致")

    def test_refuses_private_release(self):
        """博客直接链到 Release：不登录下载不了（仓库没公开、附件不在）就不导入"""
        with mock.patch("urllib.request.urlopen", return_value=io.BytesIO()) as get:
            sync.check_public("v1.0.1")
        self.assertEqual([c.args[0].rsplit("/", 1)[1] for c in get.call_args_list], [f"anthropic-s1-zh-unofficial-v1.0.1.{e}" for e in ("html", "pdf")])
        with mock.patch("urllib.request.urlopen", side_effect=urllib.error.HTTPError("u", 404, "Not Found", {}, io.BytesIO())):
            with self.assertRaisesRegex(sync.Problem, "公开"):
                sync.check_public("v1.0.1")


if __name__ == "__main__":
    unittest.main()
