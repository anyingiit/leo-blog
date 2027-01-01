// Anthropic 系统卡中文译本（docs/system-cards.md）：用仓库里导入的全部系统卡（content/translations/system-cards/<卡>/）检查
//   - 构建结果：
//     栏目页：每份卡一条 PaperMod 文章条目（标题、原版发布日期、页数），从新到旧，整条链到卡片首页；
//     卡片首页：短声明（数字和 front matter 的 facts 一致）、目录、三个下载链接指向译文仓库的 Release、译文仓库链接；英文页只有声明和中文页链接；
//     章节页：不重复声明，重排版里没有漏掉的 Markdown（星号、脚注记号），原文页码分隔和原版版式的页与本章页码一致，
//     图表和字体都发布了、两种版式用同一批图，脚注引用链到「脚注」一章里存在的条目，上下章相连；博客里没有下载文件的副本
//   - 浏览器（Chromium 和 WebKit）：电脑、手机、320 宽都没有横向滚动；手机章节页首屏能看到正文；
//     原版版式（SVG + 图表图片）与 PDF 同一页逐像素比对（基准 tests/fixtures/syscards/，由 tools/syscard-import/reference.py 生成）；
//     Cloudflare 邮件地址混淆下没有脚本错误
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { chromium, webkit, devices } from "playwright";
import { build, serve, root, cfEmailObfuscation } from "./helpers.mjs";

const DIR = join(root, "content/translations/system-cards");
const FIX = join(root, "tests/fixtures/syscards");
const P = "/translations/system-cards/";
const REPO = "https://github.com/anyingiit/anthropic-system-cards-zh";
const ENGINES = ["chromium", "webkit"];
const PHONE = { chromium: devices["Pixel 7"], webkit: devices["iPhone 13"] };

// import.py 把 front matter 每项写成一行 JSON
const frontMatter = (f) => Object.fromEntries(readFileSync(join(DIR, f), "utf8").split("\n---\n")[0].split("\n").slice(1)
  .map((l) => { const i = l.indexOf(": "); return [l.slice(0, i), JSON.parse(l.slice(i + 2))]; }));
const cards = readdirSync(DIR).filter((d) => existsSync(join(DIR, d, "_index.md")))
  .map((slug) => ({ slug, zh: frontMatter(`${slug}/_index.md`), en: frontMatter(`${slug}/_index.en.md`) }))
  .sort((a, b) => b.zh.released.localeCompare(a.zh.released));

let site, server;
const browsers = {};
before(async () => {
  site = build();
  server = await serve(site.out);
  browsers.chromium = await chromium.launch({ args: ["--font-render-hinting=none"] }); // 同 short-labels：Linux 上关掉字宽取整，CI 与本机一致
  browsers.webkit = await webkit.launch().catch((e) => { if (process.env.CI) throw e; return null; });
});
after(async () => { for (const b of Object.values(browsers)) await b?.close(); server?.close(); site?.remove(); });

const read = (p) => readFileSync(join(site.out, p.endsWith("/") ? p + "index.html" : p), "utf8");
const home = (c, lang = "zh") => `${lang === "en" ? "/en" : ""}${P}${c.slug}/`;
const chap = (c, ch) => `${home(c)}${ch.slug}/`;
const attr = (html, name, value) => html.includes(`${name}=${value}`) || html.includes(`${name}="${value}"`);
const main = (html) => html.match(/<main[\s\S]*<\/main>/)[0];
const notice = (html) => html.match(/<aside class="?s1-notice sc-notice"?[^>]*>([\s\S]*?)<\/aside>/)?.[1];
// 比对文字：去掉标签，不换行空格当普通空格
const text = (html) => html.split(/<[^>]+>/).join("").replace(/ |&nbsp;/g, " ").replace(/&#8203;|​/g, "");
const picsOf = (html) => [...html.matchAll(/class="?sc-pic"?[^>]*src="?([^\s>"]+)/g)].map((m) => m[1]); // 原版版式的图表

test("测试前提：导入了系统卡，中英文页的数据相同，版本号与译文仓库的写法一致", () => {
  assert.ok(cards.length >= 11, `只有 ${cards.length} 份`);
  for (const c of cards) {
    const { title, description, chapters, source, cascade, ...rest } = c.zh;
    const { title: t, description: d, ...en } = c.en;
    assert.deepEqual(en, rest, c.slug);
    assert.match(c.zh.version, /^\d+\.\d+\.\d+$/);
    assert.equal(c.zh.repo, REPO);
    assert.ok(c.zh.official.startsWith("https://www.anthropic.com/"), c.slug);
  }
});

// ---------- 构建结果 ----------
test("templates/schema_json.html 是 PaperMod 原版加上一处改动（升级主题后要重新拷贝，否则这里失败）；系统卡章节页的结构化数据不带正文全文，其他文章照常带", () => {
  const upstream = readFileSync(join(root, "themes/PaperMod/layouts/_partials/templates/schema_json.html"), "utf8");
  const ours = readFileSync(join(root, "layouts/_partials/templates/schema_json.html"), "utf8");
  const line = '  "articleBody": {{ .Content | safeJS | htmlUnescape | plainify }},\n';
  assert.equal(upstream.split(line).length, 2, "PaperMod 的 articleBody 写法变了，按 docs/system-cards.md 重做");
  assert.equal(ours.slice(ours.indexOf("\n") + 1), upstream.replace(line, `  {{- if ne .Type "syscards" }}\n${line}  {{- end }}\n`));
  const ld = (p) => [...read(p).matchAll(/<script type="?application\/ld\+json"?>([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((j) => j["@type"] === "BlogPosting");
  const c = cards[0];
  const chapter = ld(chap(c, c.zh.chapters[1]));
  assert.ok(chapter && !("articleBody" in chapter) && chapter.headline, "系统卡章节页");
  const post = readdirSync(join(root, "content/posts"), { withFileTypes: true }).find((e) => e.isDirectory() || e.name.endsWith(".md") && e.name !== "_index.md" && !e.name.endsWith(".en.md"));
  const slug = post.name.replace(/\.md$/, "");
  assert.ok(ld(`/posts/${slug}/`)?.articleBody, `其他文章（/posts/${slug}/）照常带 articleBody`);
});

for (const lang of ["zh", "en"]) {
  const list = lang === "en" ? "/en" + P : P;

  test(`${lang} 栏目页：每份卡一条 PaperMod 文章条目（标题、原版发布日期、页数），从新到旧，整条链到卡片首页`, () => {
    const rows = [...main(read(list)).matchAll(/<article class="?post-entry"?>([\s\S]*?)<\/article>/g)].map((m) => m[1]);
    assert.equal(rows.length, cards.length);
    for (const [i, c] of cards.entries()) {
      const name = lang === "zh" ? c.zh.title.replace(/中文译本$/, "") : c.zh.titleEn;
      // 同 PaperMod 的文章条目：标题是纯文字，整条由 entry-link 盖住，点哪里都进卡片首页
      assert.ok(new RegExp(`<h2 class="?entry-hint-parent"?>${name.replaceAll(".", "\\.")}</h2>`).test(rows[i]), `第 ${i + 1} 条应该是 ${c.slug}`);
      assert.match(rows[i], /<a class="?entry-link"?/, `${c.slug} 整条可点`);
      assert.deepEqual([...rows[i].matchAll(/href="?([^" >]+)/g)].map((m) => m[1]), [`https://douseful.eu.org${home(c, lang)}`], `${c.slug} 只链到卡片首页`);
      assert.ok(attr(rows[i], "title", c.zh.released), `${c.slug} 原版发布日期`);
      assert.ok(text(rows[i]).includes(lang === "zh" ? `· ${c.zh.pages} 页` : `· ${c.zh.pages} pages`), `${c.slug} 页数`);
      // 没有摘要：同 PaperMod list.html 对无摘要文章的输出，标题和日期之间留出 entry-content 的间距（用户 2026-10-31：原来太紧）
      assert.match(rows[i], /<\/header>\s*<div class="?entry-content"?><p><\/p><\/div>\s*<footer/, `${c.slug} 空的摘要块`);
    }
  });

  test(`${lang}「译文」栏目列表：系统卡一条同其他译文一样有一行灰色摘要（PaperMod 显示 summary）`, () => {
    const html = read(lang === "en" ? "/en/translations/" : "/translations/");
    const row = [...html.matchAll(/<article class="?post-entry"?>([\s\S]*?)<\/article>/g)].map((m) => m[1]).find((r) => r.includes("/translations/system-cards/"));
    assert.ok(row, "在列表里");
    assert.ok(text(row.match(/<div class="?entry-content"?>([\s\S]*?)<\/div>/)?.[1] ?? "").length > 20, "有摘要");
  });

  test(`${lang} 卡片首页的声明：非官方、没有人工核对、英文原版，数字和 facts 一致`, () => {
    for (const c of cards) {
      const html = read(home(c, lang));
      const n = text(notice(html) ?? ""), f = c.zh.facts;
      const pick = (zh, en) => (lang === "zh" ? zh : en);
      const want = [c.zh.titleEn, f.model, pick("非官方中文译本", "unofficial Chinese translation"), pick("没有人工对照原文核对", "has not been checked against the original by any person")];
      // 全书都由同一个模型翻译（claude）就不提 2.2 节；另行翻译或保留英文的要说明页码
      if (f.s22Status === "claude") assert.ok(!/2\.2/.test(n), `${c.slug} 2.2 节没有特别之处就不提`);
      else want.push(pick(`第 ${f.s22[0]}–${f.s22[1]} 页`, `pages ${f.s22[0]}–${f.s22[1]}`),
        f.s22Status === "separate" ? pick("另行翻译", "translated separately") : pick("保留英文原文", "left in English"));
      if (f.scattered) want.push(pick(`其他 ${f.scattered} 段相关文字（第 ${f.scatteredPages.join("、")} 页）`, `${f.scattered} related paragraph`));
      if (f.unverifiedNumbers) want.push(pick(`${f.unverifiedNumbers} 处原文数字`, `${f.unverifiedNumbers} numbers`));
      if (f.s22Tool) want.push(f.s22Tool); else assert.ok(!/GPT|使用|using/.test(n), `${c.slug} 没用别的工具就不提`);
      for (const s of want) assert.ok(n.includes(s), `${c.slug}：声明里没有「${s}」`);
      assert.ok(attr(notice(html), "href", c.zh.official), `${c.slug} 英文原版链接`);
      if (lang === "en") assert.ok(!/[（）：，。]/.test(n), `${c.slug} 英文页没有全角标点`);
      assert.ok(attr(main(html), "href", list), `${c.slug} 面包屑`);
    }
  });
}

test("zh 卡片首页：声明、目录、下载依次排列；目录每章一条，链到章节页，带页码范围", () => {
  for (const c of cards) {
    const m = main(read(home(c)));
    const order = ["id=notice", "sc-toc", "id=download", "s1-rights"].map((k) => m.replaceAll('"', "").indexOf(k));
    assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `${c.slug} 各部分的顺序 ${order}`);
    const items = [...m.match(/<ol class="?s1-toc sc-toc"?>([\s\S]*?)<\/ol>/)[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((x) => x[1]);
    assert.equal(items.length, c.zh.chapters.length, `${c.slug} 章数`);
    for (const [i, ch] of c.zh.chapters.entries()) {
      const [a, b] = ch.pages;
      assert.ok(attr(items[i], "href", chap(c, ch)), `${c.slug} ${ch.slug} 链接`);
      assert.ok(text(items[i]).includes(a === b ? `第 ${a} 页` : `第 ${a}–${b} 页`), `${c.slug} ${ch.slug} 页码`);
      assert.ok(site.exists(chap(c, ch)), `${chap(c, ch)} 不存在`);
    }
  }
});

test("下载：三个链接都指向译文仓库这个版本的 Release 附件，页面上有译文仓库链接；博客里没有下载文件的副本", () => {
  for (const c of cards) {
    const m = main(read(home(c)));
    const name = `${c.slug.startsWith("claude-") ? "" : "claude-"}${c.slug}-system-card-zh-unofficial-v${c.zh.version}`;
    for (const end of [".pdf", ".html", "-markdown.zip"]) assert.ok(attr(m, "href", `${REPO}/releases/download/${c.slug}/v${c.zh.version}/${name}${end}`), `${c.slug} ${end}`);
    assert.ok(attr(m, "href", REPO), `${c.slug} 译文仓库`);
  }
  const files = readdirSync(join(site.out, P), { recursive: true }).filter((f) => /\.(pdf|raw|zip)$/.test(f) || /\.html$/.test(f) && !/(^|\/)index\.html$/.test(f));
  assert.deepEqual(files, []);
});

test("英文卡片首页只有声明和中文译本的链接", () => {
  for (const c of cards) {
    const m = main(read(home(c, "en")));
    assert.ok(attr(m, "href", home(c)), `${c.slug} 链到中文译本`);
    assert.ok(!/sc-toc|s1-dl-line/.test(m), `${c.slug} 没有目录和下载`);
  }
});

test("站点地图：系统卡的每一页都在，而且只出现一次", () => {
  const loc = [...read("/zh/sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  const want = [P, ...cards.flatMap((c) => [home(c), ...c.zh.chapters.map((ch) => chap(c, ch))])];
  assert.deepEqual(loc.filter((p) => p.startsWith(P)).sort(), want.sort());
});

// 译文仓库 Markdown 本身写错、导入时不改译文的地方（交给译文项目修，修好重新导入后从这里删掉）
const KNOWN_MD = {
  "/translations/system-cards/fable-5.1-mythos-5.1/section-2/": "图 2.2.3.1.A 的图注首尾多了星号（****[图 2.2.3.1.A]* …*；HTML 里正常）",
  // 下面不是错：模型思考原文里的星号，HTML 里也原样显示
  "/translations/system-cards/opus-4.7/section-7/": "「混合在我的二**元决策树里」",
};

test("章节页：重排版没有漏掉的 Markdown，页码分隔和原版版式与本章页码一致，图表都发布了，脚注链到存在的条目，上下章相连", () => {
  for (const c of cards) {
    const fnIds = new Set([...read(chap(c, { slug: "footnotes" })).matchAll(/id=(?:")?fn-(\d+)/g)].map((m) => m[1]));
    assert.ok(fnIds.size > 0, `${c.slug} 脚注一章是空的`);
    const missing = [];
    for (const [i, ch] of c.zh.chapters.entries()) {
      const p = chap(c, ch);
      const html = read(p);
      assert.ok(!notice(html) && attr(html, "href", `${home(c)}#notice`), `${p} 不重复声明，链到卡片首页的声明`);
      const reflow = html.match(/<div class="post-content md-content s1-reflow"[^>]*>([\s\S]*?)<\/div><div class="?s1-original/)[1];
      const prose = reflow.replace(/<(pre|code)[\s\S]*?<\/\1>/g, "");
      if (KNOWN_MD[p]) assert.ok(/\*\*\S/.test(text(prose)), `${p} 已经修好了，从 KNOWN_MD 里删掉`);
      else assert.ok(!/\*\*\S/.test(text(prose)), `${p} 重排版里露出 **：${text(prose).match(/.{0,20}\*\*\S.{0,20}/)?.[0]}`);
      assert.ok(!/\[\^\d+\]/.test(text(prose)), `${p} 重排版里露出脚注记号`);
      const [a, b] = ch.pages;
      const marks = [...reflow.matchAll(/class="?s1-pg"? id="?p-(\d+)/g)].map((m) => +m[1]);
      assert.ok(marks.every((n) => n >= a && n <= b), `${p} 页码分隔 ${marks} 超出 ${a}–${b}`);
      const tpl = html.match(/<template class="?s1-original-tpl"?>([\s\S]*?)<\/template>/)[1];
      const sheets = [...tpl.matchAll(/aria-label="原文第 (\d+) 页"/g)].map((m) => +m[1]);
      assert.deepEqual(sheets, Array.from({ length: b - a + 1 }, (_, k) => a + k), `${p} 原版版式的页`);
      // 图表：和重排版是同一个文件（两章同在一页时，图可能属于相邻的一章），不懒加载；除此之外没有别的图（不垫整页的底图）
      const pics = picsOf(html);
      for (const src of pics) assert.ok(src.startsWith(home(c)) && site.exists(src), `${p} 图 ${src} 没有发布`);
      const own = [...reflow.matchAll(/<img\b[^>]*\bsrc="?([^\s>"]+)/g)].map((m) => m[1]);
      assert.deepEqual(pics.filter((x) => x.startsWith(p) && !own.includes(x)), [], `${p} 原版版式用了重排版没有的图`);
      assert.equal((tpl.match(/<img\b/g) || []).length, pics.length, `${p} 原版版式里有别的图`);
      assert.ok(!/loading=/.test(tpl), `${p} 原版版式的图不应懒加载`);
      // 占位 scimg:、scfont:（章节目录 images/、按章取子集的中文字体 fonts/）都由模板换成了发布后的地址
      assert.ok(!/sc(img|font):/.test(tpl), `${p} 占位没有换掉`);
      for (const m of tpl.matchAll(/<svg[\s\S]*?<\/svg>/g)) assert.ok(!m[0].includes("<a "), `${p} 链接要放在 SVG 外面（邮件解码脚本读 SVG 的 a.href 会出错）`);
      for (const m of tpl.matchAll(/url\(([^)]+\.woff2)\)/g)) assert.ok(site.exists(m[1]), `${p} 字体 ${m[1]} 没有发布`);
      for (const m of reflow.matchAll(/href="?\.\.\/footnotes\/#fn-(\d+)/g)) if (!fnIds.has(m[1])) missing.push(m[1]);
      const prev = c.zh.chapters[i - 1], next = c.zh.chapters[i + 1];
      if (prev) assert.match(html, new RegExp(`class="?prev"? href="?\\.\\./${prev.slug}/"?>`), `${p} 上一章`);
      if (next) assert.match(html, new RegExp(`class="?next"? href="?\\.\\./${next.slug}/"?>`), `${p} 下一章`);
    }
    // 原文有个别脚注只有引用没有定义（编号跳号），只允许零星几处
    assert.ok(missing.length <= 4, `${c.slug} 找不到的脚注 ${missing}`);
  }
});

// ---------- 浏览器 ----------
test("chromium：每份卡每一章的原版版式，浏览器从网页里读出来的每一页和导入的 original.html 相同（网页压缩没有弄坏结构，没有少页、少字、少图形）", async (t) => {
  const s = await open(t, "chromium", {});
  let pages = 0;
  for (const c of cards) for (const ch of c.zh.chapters) {
    const [want, got] = await s.page.evaluate((both) => both.map((html, i) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const from = i ? doc.querySelector("template.s1-original-tpl").content : doc;
      return [...from.querySelectorAll(".sc-sheet")].map((el) => ({
        page: [...el.querySelectorAll("svg[aria-label]")].map((x) => x.getAttribute("aria-label")).join(),
        nested: el.querySelectorAll(".sc-sheet").length,
        lines: [...el.querySelectorAll("text")].map((x) => x.textContent.trim()).join("\n"),
        shapes: ["path", "rect", "use", "img", "a"].map((x) => `${x} ${el.querySelectorAll(x).length}`).join(),
      }));
    }), [readFileSync(join(DIR, c.slug, ch.slug, "original.html"), "utf8"), read(chap(c, ch))]);
    const [a, b] = ch.pages;
    assert.deepEqual(got.map((x) => x.page), Array.from({ length: b - a + 1 }, (_, k) => `原文第 ${a + k} 页`), `${chap(c, ch)} 的页`);
    assert.ok(got.every((x) => x.nested === 0), `${chap(c, ch)} 有页套在另一页里`);
    want.forEach((x, i) => assert.deepEqual(got[i], x, `${chap(c, ch)} ${x.page}`));
    pages += got.length;
  }
  t.diagnostic(`核对了 ${cards.length} 份卡的 ${pages} 页`);
  await s.done();
});

async function open(t, engine, opts) {
  if (!browsers[engine]) { t.skip("本地没有安装 WebKit（npx playwright install webkit）"); return null; }
  const ctx = await browsers[engine].newContext(opts);
  const errors = [];
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e)));
  const pg = await ctx.newPage();
  return { ctx, page: pg, go: (p) => pg.goto(server.url + p, { waitUntil: "load" }),
    done: async () => { await ctx.close(); assert.deepEqual(errors.map((e) => e.message), [], "页面不应有脚本错误"); } };
}

// 原版版式截图和 PDF 渲染的基准比对（在页面里用 canvas 算）：红绿蓝三个通道分别比，截图按 2 倍截、2×2 像素平均成 1 个（基准也是，见 reference.py），先在 ±2px 内找整体错位最小的对齐（浏览器和 PDF 渲染器的取整差 1px），
// 再按 8×8 像素块取平均比较：两种渲染器的抗锯齿不同，逐像素必然有差；按块比较能抓出错位、缺字、字体不对、图不对
const compare = (pg, shot, ref) => pg.evaluate(async ([a, b]) => {
  const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = src; });
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const pixels = (img, k) => {
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
    const g = cv.getContext("2d"); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data, w = Math.floor(img.width / k), h = Math.floor(img.height / k), px = new Float32Array(w * h * 3);
    for (let y = 0; y < h * k; y++) for (let x = 0; x < w * k; x++) {
      const i = (y * img.width + x) * 4, o = (Math.floor(y / k) * w + Math.floor(x / k)) * 3;
      for (let c = 0; c < 3; c++) px[o + c] += d[i + c] / (k * k);
    }
    return { w, h, px };
  };
  const A = pixels(ia, Math.round(ia.width / ib.width)), B = pixels(ib, 1), M = 2, w = Math.min(A.w, B.w) - 2 * M, h = Math.min(A.h, B.h) - 2 * M;
  const at = (X, x, y, c) => X.px[(y * X.w + x) * 3 + c];
  let best = null;
  for (let dy = -M; dy <= M; dy++) for (let dx = -M; dx <= M; dx++) {
    let sum = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) sum += Math.abs(at(A, x + M + dx, y + M + dy, 1) - at(B, x + M, y + M, 1));
    if (!best || sum < best.sum) best = { sum, dx, dy };
  }
  let worst = 0, total = 0, n = 0;
  for (let y = 0; y + 8 <= h; y += 8) for (let x = 0; x + 8 <= w; x += 8) for (let c = 0; c < 3; c++) {
    let sa = 0, sb = 0;
    for (let yy = y; yy < y + 8; yy++) for (let xx = x; xx < x + 8; xx++) { sa += at(A, xx + M + best.dx, yy + M + best.dy, c); sb += at(B, xx + M, yy + M, c); }
    const d = Math.abs(sa - sb) / 64; worst = Math.max(worst, d); total += d; n++;
  }
  return { size: [A.w, A.h, B.w, B.h], dx: best.dx, dy: best.dy, worst, mean: total / n };
}, [`data:image/png;base64,${shot.toString("base64")}`, ref]);

const view = (pg, v) => pg.evaluate((v) => document.querySelector(`.s1-switch button[data-view=${v}]`)?.click(), v);
const longest = cards.reduce((a, c) => (c.zh.titleEn.length > a.zh.titleEn.length ? c : a));
const section2 = (c) => c.zh.chapters.find((ch) => ch.slug === "section-2"); // 表格和图最多的几章之一
for (const engine of ENGINES) {
  for (const [name, opts] of [["电脑", { viewport: { width: 1280, height: 800 } }], ["手机", PHONE[engine]], ["320 宽", { ...PHONE[engine], viewport: { width: 320, height: 640 } }]]) {
    test(`${engine} ${name}：栏目页、卡片首页、章节页（重排版和原版版式）没有横向滚动`, async (t) => {
      const s = await open(t, engine, opts);
      if (!s) return;
      for (const p of [P, "/en" + P, home(longest), home(longest, "en"), chap(longest, section2(longest))]) {
        await s.go(p);
        for (const v of p.includes("/section-") ? ["reflow", "original"] : [null]) {
          if (v) { await view(s.page, v); await s.page.waitForTimeout(200); }
          const ok = await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
          assert.ok(ok, `${p} ${v ?? ""} 有横向滚动`);
        }
      }
      if (name === "手机") {
        // 手机章节页：首屏能看到重排版正文的开头（320 宽的小屏不要求）
        await s.go(chap(longest, section2(longest)));
        await view(s.page, "reflow");
        await s.page.evaluate(() => scrollTo(0, 0));
        const top = await s.page.evaluate(() => document.querySelector(".s1-reflow > :not(.s1-pg)").getBoundingClientRect().top);
        assert.ok(top < (await s.page.evaluate(() => innerHeight)) - 40, `正文从 ${top}px 开始，首屏看不到`);
      }
      await s.done();
    });
  }

  test(`${engine}：原版版式与 PDF 同一页逐像素比对（tests/fixtures/syscards/）`, async (t) => {
    const s = await open(t, engine, { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    if (!s) return;
    for (const f of readdirSync(FIX).filter((x) => x.endsWith(".png"))) {
      const [, slug, n] = f.match(/^(.+)-p(\d+)\.png$/);
      const c = cards.find((x) => x.slug === slug);
      const ch = c.zh.chapters.find((x) => x.pages[0] <= +n && +n <= x.pages[1]);
      await s.go(chap(c, ch));
      await view(s.page, "original");
      const sheet = s.page.locator(`.sc-sheet:has(svg[aria-label="原文第 ${+n} 页"])`);
      // 按 PDF 原尺寸（612pt = 816 CSS px）显示，不缩放
      await s.page.addStyleTag({ content: ".s1-sheets, .s1-sheets-inner { transform: none !important; zoom: 1 !important; width: auto !important; max-width: none !important; }" });
      await sheet.scrollIntoViewIfNeeded();
      await s.page.waitForFunction((n) => [...document.querySelectorAll(`.sc-sheet:has(svg[aria-label="原文第 ${n} 页"]) img`)].every((i) => i.complete && i.naturalWidth > 0), +n);
      await s.page.evaluate(() => document.fonts.ready);
      const ref = `data:image/png;base64,${readFileSync(join(FIX, f)).toString("base64")}`;
      const r = await compare(s.page, await sheet.screenshot(), ref);
      assert.ok(Math.abs(r.size[0] - r.size[2]) <= 2 && Math.abs(r.size[1] - r.size[3]) <= 2, `${f} 尺寸 ${r.size}`);
      // 平均差和最大块差的界线。Chromium 各页平均不到 0.4，最大 14.2（缩小后的图里粗体标题的边缘，图以外不到 9）；
      // WebKit 的字形比 Chromium 略重，整页文字都均匀地多出一点差（不是错位），放宽一些
      const [MEAN, WORST] = engine === "webkit" ? [1.5, 28] : [0.6, 18];
      const same = (x) => x.mean < MEAN && x.worst < WORST;
      const show = (x) => `8×8 块平均差 ${x.mean.toFixed(2)}，最大 ${x.worst.toFixed(1)}`;
      assert.ok(same(r), `${f} 与 PDF 不同：${show(r)}（错位 ${r.dx},${r.dy}）`);
      // 比对本身灵敏：文字和线条错开 3px，或图、线条、色块缺了，都应该被同一条判断抓出来
      for (const css of [".sc-sheet svg { transform: translate(0, 3px); }", ".sc-sheet :is(.sc-pic, svg path) { visibility: hidden; }"]) {
        const tag = await s.page.addStyleTag({ content: css });
        const bad = await compare(s.page, await sheet.screenshot(), ref);
        t.diagnostic(`${f}：正常 ${show(r)}；篡改（${css}）后 ${show(bad)}`);
        assert.ok(!same(bad), `${f} 篡改（${css}）后只有 ${show(bad)}，比对不够灵敏`);
        await tag.evaluate((e) => e.remove());
      }
    }
    await s.done();
  });

  test(`${engine} 电脑：打开网页后原版版式在后台备好，点开就是完整的，不再下载，也没有等待提示`, async (t) => {
    const s = await open(t, engine, { viewport: { width: 1280, height: 800 } });
    if (!s) return;
    // 页数最多的一章；记住的是重排版，所以原版版式先是隐藏的
    const [c, ch] = cards.flatMap((c) => c.zh.chapters.map((ch) => [c, ch])).reduce((a, b) => (b[1].pages[1] - b[1].pages[0] > a[1].pages[1] - a[1].pages[0] ? b : a));
    await s.ctx.addInitScript(() => localStorage.setItem("s1-view", "reflow"));
    await s.go(chap(c, ch));
    const state = () => s.page.evaluate(() => {
      const o = document.querySelector(".s1-original"), imgs = [...o.querySelectorAll("img")];
      const used = new Set([...o.querySelectorAll("svg text")].map((e) => e.classList[0]));
      return { hidden: o.hidden, sheets: o.querySelectorAll(".sc-sheet").length, pics: imgs.length, left: imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).length,
        fonts: [...document.fonts].filter((f) => used.has(f.family.replace(/["']/g, "")) && f.status !== "loaded").length };
    });
    await s.page.waitForFunction(() => { const i = [...document.querySelectorAll(".s1-original img")]; return i.length && i.every((x) => x.complete); });
    await s.page.evaluate(() => document.fonts.ready);
    const ready = { sheets: ch.pages[1] - ch.pages[0] + 1, pics: picsOf(read(chap(c, ch))).length, left: 0, fonts: 0 };
    assert.deepEqual(await state(), { hidden: true, ...ready });
    const late = [];
    s.page.on("request", (q) => late.push(q.url()));
    await view(s.page, "original");
    assert.deepEqual(await state(), { hidden: false, ...ready });
    await s.page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await s.page.waitForTimeout(300);
    assert.deepEqual(late, [], "点开和滑动时不应再下载");
    await s.done();
  });

  test(`${engine} 电脑：原版版式的文字和版面不等图，有图下载失败也不影响其他内容`, async (t) => {
    const s = await open(t, engine, { viewport: { width: 1280, height: 800 } });
    if (!s) return;
    const c = cards[0], ch = section2(c), pics = picsOf(read(chap(c, ch)));
    assert.ok(pics.length > 1, "这一章要有图才测得到");
    let release;
    const held = new Promise((ok) => { release = ok; });
    await s.page.route("**/images/*.avif", async (r) => { await held; await (r.request().url().endsWith(pics[0]) ? r.abort() : r.continue()); });
    await s.page.goto(server.url + chap(c, ch), { waitUntil: "domcontentloaded" });
    const box = () => s.page.evaluate(() => { const o = document.querySelector(".s1-original"), x = o.querySelector(".sc-sheet"); return { hidden: o.hidden, height: o.offsetHeight, visibility: getComputedStyle(x).visibility }; });
    const a = await box();
    assert.ok(!a.hidden && a.visibility === "visible" && a.height > 800 * (ch.pages[1] - ch.pages[0]), `图还没下载时就应该是完整的版面：${JSON.stringify(a)}`);
    release();
    await s.page.waitForFunction(() => [...document.querySelectorAll(".s1-original img")].every((i) => i.complete));
    assert.equal(await s.page.evaluate(() => [...document.querySelectorAll(".s1-original img")].filter((i) => !i.naturalWidth).length), pics.filter((x) => x === pics[0]).length, "只有那一张没有");
    assert.deepEqual(await box(), a, "图下载好前后版面没有变化");
    await s.done();
  });

  test(`${engine} 手机：没点「原版版式」时不下载它的字体和图，点了才开始`, async (t) => {
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const c = cards[0], ch = section2(c), got = [];
    s.page.on("request", (q) => got.push(new URL(q.url()).pathname));
    await s.go(chap(c, ch));
    await s.page.waitForTimeout(1000);
    assert.equal(await s.page.evaluate(() => document.querySelector(".s1-original").childNodes.length), 0);
    assert.deepEqual(got.filter((x) => x.startsWith(chap(c, ch) + "fonts/")), []);
    await view(s.page, "original");
    await s.page.waitForFunction(() => [...document.querySelectorAll(".s1-original img")].every((i) => i.complete && i.naturalWidth > 0));
    assert.ok(got.some((x) => x.startsWith(chap(c, ch) + "fonts/")), "点了以后下载字体");
    await s.done();
  });

  test(`${engine}：原版文字层每个字的横坐标和 PDF 相同（大多数行只写起点、由浏览器按字体排，tests/fixtures/syscards/positions.json）`, async (t) => {
    const s = await open(t, engine, { viewport: { width: 1280, height: 900 } });
    if (!s) return;
    const want = JSON.parse(readFileSync(join(FIX, "positions.json"), "utf8"));
    for (const [key, rows] of Object.entries(want)) {
      const [, slug, n] = key.match(/^(.+)-p(\d+)$/);
      const c = cards.find((x) => x.slug === slug);
      await s.go(chap(c, c.zh.chapters.find((x) => x.pages[0] <= +n && +n <= x.pages[1])));
      await view(s.page, "original");
      await s.page.evaluate(() => document.fonts.ready);
      const got = await s.page.evaluate((n) => [...document.querySelectorAll(`svg[aria-label="原文第 ${n} 页"] text`)].map((el) =>
        [el.textContent, [...Array(el.getNumberOfChars()).keys()].map((i) => el.getStartPositionOfChar(i).x), el.getAttribute("x").split(" ").length]), +n);
      assert.deepEqual(got.map((r) => r[0]), rows.map((r) => r[0]), `${key} 文字层的行`);
      const starts = got.filter((r) => r[1].length > 1 && r[2] === 1).length; // 多个字、只写了起点的行
      let worst = { d: 0 };
      // null：连字的后几个字（和连字的第一个字共用一个字形，没有自己的位置）
      rows.forEach(([text, xs], i) => xs.forEach((x, j) => { if (x === null) return; const d = Math.abs(got[i][1][j] - x); if (d > worst.d) worst = { d, text, j }; }));
      // 0.05pt 约 0.07 CSS px（按原尺寸显示时），看不出来；省掉逐字坐标后排错的字通常差一个字宽（几 pt）
      assert.ok(worst.d < 0.05, `${key}「${worst.text}」第 ${worst.j + 1} 个字差 ${worst.d.toFixed(2)}pt`);
      assert.ok(starts > 0, `${key} 没有只写起点的行，这个测试没测到浏览器排字`);
    }
    await s.done();
  });

  test(`${engine}：Cloudflare 邮件地址混淆下没有脚本错误，下架邮箱照常解开`, async (t) => {
    const s = await open(t, engine, { viewport: { width: 1280, height: 800 } });
    if (!s) return;
    await cfEmailObfuscation(s.ctx, server.url);
    for (const p of [P, "/en" + P, home(cards[0]), home(cards[0], "en"), chap(cards[0], cards[0].zh.chapters[1])]) {
      await s.go(p);
      await s.page.waitForLoadState("networkidle");
      assert.equal(await s.page.locator(".__cf_email__").count(), 0);
      const mail = s.page.locator(".s1-rights a");
      assert.equal(await mail.textContent(), "leoycwan@gmail.com");
      assert.equal(await mail.getAttribute("href"), "mailto:leoycwan@gmail.com");
    }
    await s.done();
  });
}
