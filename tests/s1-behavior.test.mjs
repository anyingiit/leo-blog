// S-1 译本的用户行为（layouts/s1/、layouts/_partials/s1/、assets/js/s1.js、assets/css/extended/s1.css）：
// 每个测试对应行为清单里的一条或几条「做什么 → 应该看到什么」，优先用真实译本 /translations/anthropic-s1/，
// 只有真实译本没有的情形（历史版本、版本菜单）用测试样例 /s1-test/（tests/fixtures/s1-preview）。
//   - 栏目与导航：菜单「译文/Translations」、栏目页、英文说明页、页头语言切换在译本页上的去向
//   - 译本首页、版本页、章节页：声明、版本条、版本菜单、版本表、下载、目录、上一章/下一章、页码编号
//   - 重排/原版：首次默认（宽屏原版、窄屏重排）、宽屏窄屏分别记住、切换时停在同一原文页、缩放适应与窗口变化、跨章链接
//   - 沉浸阅读 ?read=1：进入/退出（按钮、Esc、浏览器后退）、页码与跳页、[ ] 翻章、目录面板、版式切换、缩放与记忆
// 关键交互在 Chromium 和 WebKit（Safari 的引擎）上都跑；等待一律用 waitFor/waitForFunction 轮询，不用固定延时
import { test, before, after } from "node:test";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, webkit, devices } from "playwright";
import { build, serve, root, s1Versions, sheetMargins, cfEmailObfuscation, CF_DECODER } from "./helpers.mjs";

const BASE = "https://douseful.eu.org";
const R = "/translations/anthropic-s1/";
const LATEST = readFileSync(join(root, "content/translations/anthropic-s1/_index.md"), "utf8").match(/^latest: (\S+)$/m)[1]; // 译本首页 front matter 指定的最新版本
const VERSIONS = readdirSync(join(root, "content/translations/anthropic-s1")).filter((d) => /^v\d/.test(d));
const V = R + LATEST + "/";
const FIX = "/s1-test/";
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { chromium: devices["Pixel 7"], webkit: devices["iPhone 13"] };
const ENGINES = ["chromium", "webkit"];
// 版本 front matter 里的章节表（含页码）是目录、翻章、跳页的依据
const vfm = readFileSync(join(root, "content/translations/anthropic-s1", LATEST, "_index.md"), "utf8");
const chapters = JSON.parse(vfm.match(/^chapters: (.+)$/m)[1]).filter((c) => c.included);
// 完整 HTML 和 PDF：v2.0.1 及更早在本站版本目录的 files/ 下；之后的版本在译文仓库的 Release，本站只有链接
const S1 = s1Versions();
const downloads = S1.find((s) => s.v === LATEST).downloads;
const fileUrl = (v, d) => d.url ?? `${R}${v}/${d.file.replace(/\.raw$/, "")}`;
const HTML_URL = fileUrl(LATEST, downloads.html), PDF_URL = fileUrl(LATEST, downloads.pdf);
const STORED = S1.filter((s) => s.stored); // 文件在本站的版本，从旧到新
// 下载链接：本站的 HTML 在新标签页打开、PDF 带 download；Release 的附件本来就是下载，是普通链接
const linkTo = (d, url) => new RegExp(`<a href="?${url}"?${d.url ? "( title=[^>]*)?>" : /\.pdf$/.test(url) ? " download=" : ' target="?_blank'}`);
const TOTAL = chapters.at(-1).pages[1];

let site, server;
const browsers = {};
before(async () => {
  site = build();
  server = await serve(site.out);
  // 完整版 Chromium：默认的精简版（headless shell）打开新标签页时偶尔漏报，测试会一直等到超时（docs/testing.md「新标签页」）
  browsers.chromium = await chromium.launch({ channel: "chromium" });
  // CI 里必须有 WebKit；本地没装时只跳过 WebKit 的用例
  browsers.webkit = await webkit.launch().catch((e) => { if (process.env.CI) throw e; return null; });
});
after(async () => { for (const b of Object.values(browsers)) await b?.close(); server?.close(); site?.remove(); });

const read = (p) => readFileSync(join(site.out, p.endsWith("/") ? p + "index.html" : p), "utf8");

// 开一个浏览器上下文：正式域名的绝对地址（菜单、语言切换）转到本地服务器；收集脚本错误，关闭时断言没有
async function open(t, engine, opts = DESKTOP) {
  if (!browsers[engine]) { t.skip("本地没有安装 WebKit（npx playwright install webkit）"); return null; }
  const ctx = await browsers[engine].newContext(opts);
  await ctx.route(BASE + "/**", async (r) => r.fulfill({ response: await ctx.request.fetch(r.request().url().replace(BASE, server.url)) }));
  const errors = [];
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e));
  // prompt（点页码跳页）的回答：测试里先设 page.answer，null 表示取消
  page.answer = null;
  page.dialogs = 0;
  page.on("dialog", (d) => { page.dialogs++; return page.answer === null ? d.dismiss() : d.accept(String(page.answer)); });
  // 主框架发起的跳转次数：断言「没有跳走」时用
  page.navs = 0;
  page.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) page.navs++; });
  const go = (p) => page.goto(server.url + p, { waitUntil: "load" });
  return { ctx, page, go, errors, done: async () => { await ctx.close(); assert.deepEqual(errors.map((e) => e.message), [], "页面不应有脚本错误"); } };
}

const path = (page) => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; };
// 超时时带上当前地址和上下文里所有页面的地址，偶发失败时能看出是没跳、跳错还是开到了新标签页
const waitPath = (page, p) => page.waitForURL((u) => u.pathname + u.search + u.hash === p, { timeout: 10000 }).catch((e) => {
  throw new Error(`${e.message}\n期望 ${p}，当前 ${path(page)}，上下文里的页面：${page.context().pages().map((x) => x.url()).join(" | ")}`, { cause: e });
});
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000 });
const immersive = (page) => page.evaluate(() => document.body.classList.contains("s1-immersive"));
const shown = (page) => page.evaluate(() => (document.querySelector(".s1-original").hidden ? "reflow" : "original"));
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

// 当前在读的原文页：页面顶部（顶栏/页头下沿）所在的那一页。原版看 .s1-sheet，重排版看「原文第 N 页」分隔（分隔线在第 N 页末尾）
const pageAt = (page) => page.evaluate(() => {
  // s1.js 的 TOP（沉浸为顶栏高度 + 8，普通 80）下面一像素
  const y = (document.body.classList.contains("s1-immersive") ? document.querySelector(".s1-ibar").offsetHeight + 8 : 80) + 1;
  const o = document.querySelector(".s1-original");
  if (!o.hidden) {
    let p = null;
    for (const s of o.querySelectorAll(".s1-sheet")) if (s.getBoundingClientRect().top <= y) p = +s.dataset.page;
    return p;
  }
  let p = +document.querySelector(".s1-chapter").dataset.firstPage;
  for (const m of document.querySelectorAll(".s1-reflow .s1-pg")) if (m.getBoundingClientRect().top <= y) p = +m.dataset.page + 1;
  return p;
});
// 滚到原文第 n 页（frac 是在这一页里的比例），等滚动停下
const scrollToPage = async (page, n, frac = 0.3) => {
  await page.evaluate(([n, frac]) => {
    const imm = document.body.classList.contains("s1-immersive"), top = imm ? document.querySelector(".s1-ibar").offsetHeight + 8 : 80;
    const o = document.querySelector(".s1-original");
    let el, next;
    if (!o.hidden) { el = o.querySelector(`.s1-sheet[data-page="${n}"]`); next = el.nextElementSibling; }
    else {
      const first = +document.querySelector(".s1-chapter").dataset.firstPage;
      el = n === first ? document.querySelector(".s1-reflow") : document.getElementById(`p-${n - 1}`);
      next = document.getElementById(`p-${n}`);
    }
    const t = el.getBoundingClientRect().top, h = (next ? next.getBoundingClientRect().top : el.getBoundingClientRect().bottom) - t;
    scrollTo({ top: scrollY + t + frac * h - top, behavior: "instant" });
  }, [n, frac]);
  await until(page, (n) => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(true)))), n);
};
// 不先把元素滚进视口的点击：版式按钮和「全屏阅读」在章首，Playwright 的 click 会先滚回章首，测不到「停在同一页」
const clickInPlace = (loc) => loc.evaluate((e) => e.click());
// 等两帧再看有没有发起跳转（location.href 赋值会立刻发出导航请求）
const settle = (page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 50)))));
const stays = async (page, fn, msg) => { const n = page.navs; await fn(); await settle(page); assert.equal(page.navs, n, msg); };
const barPage = (page) => page.locator(".s1-ibar-page");
const waitBar = (page, n) => until(page, (s) => document.querySelector(".s1-ibar-page").textContent === s, `${n} / ${TOTAL}`);

// ---------- 栏目、菜单、英文说明页、语言切换 ----------

for (const [lang, home, label, list, entry] of [["中文", "/", "译文", "/translations/", R], ["英文", "/en/", "Translations", "/en/translations/", "/en" + R]]) {
  test(`${lang}：点页头菜单「${label}」到译文栏目，栏目里点译本条目进入${lang === "中文" ? "译本首页" : "英文说明页"}`, async (t) => {
    const s = await open(t, "chromium");
    await s.go(home);
    await s.page.locator("#menu a", { hasText: label }).click();
    await waitPath(s.page, list);
    // 菜单当前项高亮
    assert.equal(await s.page.locator("#menu .active").textContent(), label);
    await s.page.locator(`.post-entry .entry-link[href$="${entry}"]`).click();
    await waitPath(s.page, entry);
    assert.equal(await s.page.locator("html").getAttribute("lang"), lang === "中文" ? "zh" : "en");
    await s.done();
  });
}

test("译本的所有页面（首页、版本页、29 个章节页）页头菜单里都有「译文」", () => {
  for (const p of [R, V, ...chapters.map((c) => V + c.slug + "/")]) {
    const menu = read(p).match(/<ul id="?menu"?[^>]*>([\s\S]*?)<\/ul>/)[1];
    assert.match(menu, new RegExp(`href="?${BASE}/translations/"?[^>]*><span>译文</span>`), p);
  }
});

test("英文说明页：中文译本链接到译本首页（可打开、语言是中文），SEC 原文和下架邮箱链接正确", async (t) => {
  const s = await open(t, "chromium");
  await s.go("/en" + R);
  const body = s.page.locator(".post-content");
  assert.equal(await body.locator("a[href^='https://www.sec.gov/']").getAttribute("href"), JSON.parse(`"${vfm.match(/^source: "(.+)"$/m)[1]}"`));
  assert.match(await body.locator("a[href^='mailto:']").getAttribute("href"), /^mailto:.+@.+/);
  await body.locator(`a[href="${R}"]`).click();
  await waitPath(s.page, R);
  assert.equal(await s.page.locator("html").getAttribute("lang"), "zh");
  await s.done();
});

// 语言切换：栏目页、译本首页互相对应；版本页和章节页没有英文版，去英文说明页（不回首页，也不只回栏目）
const switches = [
  ["/translations/", "/en/translations/"], ["/en/translations/", "/translations/"],
  [R, "/en" + R], ["/en" + R, R],
  [V, "/en" + R], ...chapters.map((c) => [V + c.slug + "/", "/en" + R]),
];
test("页头语言切换在译文栏目和译本各页上的去向（栏目↔栏目、首页↔英文说明页、版本页和每个章节页 → 英文说明页）", () => {
  for (const [from, to] of switches) {
    const a = read(from).match(/class="?lang-menu"?><li><a href="?([^" >]+)/)[1];
    assert.equal(a, BASE + to, from);
  }
});

for (const engine of ENGINES) {
  test(`${engine}：在章节页点页头 En 到英文说明页，再点 Zh 回到译本首页`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    await s.go(V + "risk-factors/");
    await s.page.locator(".header .lang-menu a").click();
    await waitPath(s.page, "/en" + R);
    await s.page.locator(".header .lang-menu a").click();
    await waitPath(s.page, R);
    await s.done();
  });
}

// ---------- 译本首页、版本页 ----------

test("译本首页：完整声明、开始阅读按钮到第一章、英文原文链接、目录 29 章、版本表、下载卡片（显示大小和 sha256）", () => {
  const h = read(R);
  assert.match(h, /<aside class="?s1-notice"?[ >]/);
  assert.match(h, /译者声明（请先阅读）/);
  assert.match(h, /人工没有检查、也没有能力检查译文与原文的一致性/);
  assert.match(h, new RegExp(`<a class="?s1-btn"? href="?${V}${chapters[0].slug}/"?>开始阅读最新版 ${LATEST}</a>`));
  assert.match(h, /<a href="?https:\/\/www\.sec\.gov\/[^>]+>英文原文（SEC）<\/a>/);
  // 目录：每章一条，链接存在，页码范围和 front matter 一致
  const toc = h.split(`<h2>目录（${LATEST}）</h2>`)[1].split("</ol>")[0];
  const items = [...toc.matchAll(/<li data-from="?(\d+)"? data-to="?(\d+)"?><a href="?([^" >]+)"?>/g)];
  assert.deepEqual(items.map((m) => [m[3], +m[1], +m[2]]), chapters.map((c) => [V + c.slug + "/", ...c.pages]));
  for (const m of items) assert.ok(site.exists(m[3] + "index.html"), m[3]);
  // 版本表：每个版本一行，最新版带「最新」，链接到版本页，有下载列
  const row = h.split('<table class="s1-versions">')[1] ?? h.split("<table class=s1-versions>")[1];
  assert.match(row, new RegExp(`<a href="?${V}"?>${LATEST}</a> <span class="?s1-vtag s1-latest"?>最新</span>`));
  assert.match(row, /2026-10-26(?:<\/span>)? 16:16 UTC/); // 日期包在不换行的 span 里
  assert.match(row, /class="?s1-dl-col"?><span class="?s1-dl-line/);
  // 按版本号从新到旧排：同一天发布的版本 weight 和日期都一样，也不能把旧的排在前面
  const num = (v) => v.slice(1).split(".").map(Number);
  const newestFirst = [...VERSIONS].sort((a, b) => { const x = num(a), y = num(b); return y[0] - x[0] || y[1] - x[1] || (y[2] ?? -1) - (x[2] ?? -1); });
  const order = (html) => [...html.matchAll(/<a href="?([^" >]+)"?>(v[\d.]+)<\/a>/g)].map((m) => m[2]);
  assert.deepEqual(order(row.split("</table>")[0]), newestFirst, "版本表的顺序");
  if (VERSIONS.length > 1) assert.deepEqual(order(read(V).match(/class="?s1-vmenu[\s\S]*?<\/details>/)[0]), newestFirst, "版本菜单的顺序");
  // 下载卡片：链接对、本站的文件都在，显示大小和 sha256 前 12 位
  for (const [kind, d] of Object.entries(downloads)) {
    const url = fileUrl(LATEST, d);
    assert.match(h, linkTo(d, url), kind);
    if (d.file) assert.ok(site.exists(url), url);
    assert.match(h, new RegExp(`${(d.bytes / 1048576).toFixed(1)} MB`), kind);
    assert.match(h, new RegExp(d.sha256.slice(0, 12)), kind);
  }
  assert.match(h, /class="?s1-rights"?>[^<]*下架请求：<a href="?mailto:/);
});

test("最新版本页：面包屑回译本首页、版本条「最新」、有多个版本时版本菜单列出全部版本、下载卡片、目录 29 章", () => {
  const h = read(V);
  assert.match(h, new RegExp(`class="?s1-crumb"?><a href="?${R}"?>`));
  assert.match(h, new RegExp(`<span class="?s1-vtag s1-latest"?>${LATEST} · 最新</span>`));
  if (VERSIONS.length > 1) for (const v of VERSIONS) assert.match(h.match(/class="?s1-vmenu[\s\S]*?<\/details>/)[0], new RegExp(`href="?${R}${v}/"?`), v);
  else assert.doesNotMatch(h, /s1-vmenu/);
  assert.doesNotMatch(h, /class="?s1-old/);
  assert.match(h, /class="?s1-dl-cards/);
  assert.equal([...h.matchAll(/<li data-from=/g)].length, chapters.length);
});

test("29 个章节页：面包屑、「原文第 a–b 页」、上一章/下一章（页脚和沉浸顶栏）、章节目录标出当前章、顶栏总页数、原版页数和页码分隔", () => {
  chapters.forEach((c, i) => {
    const p = V + c.slug + "/", h = read(p);
    assert.match(h, new RegExp(`class="?s1-crumb"?><a href="?${R}"?>[^<]+</a> › <a href="?${V}"?>${LATEST} 目录</a>`), p);
    assert.match(h, new RegExp(`<div class="?post-meta"?>原文第 ${c.pages[0]}–${c.pages[1]} 页</div>`), p);
    const nav = h.match(/<nav class="?paginav s1-paginav"?>([\s\S]*?)<\/nav>/)[1];
    const prev = chapters[i - 1], next = chapters[i + 1];
    assert.equal(/class="?prev/.test(nav), !!prev, `${p} 上一章`);
    assert.equal(/class="?next/.test(nav), !!next, `${p} 下一章`);
    if (prev) assert.match(nav, new RegExp(`class="?prev"? href="?\\.\\./${prev.slug}/"?>.*<span>${prev.title}</span>`), p);
    if (next) assert.match(nav, new RegExp(`class="?next"? href="?\\.\\./${next.slug}/"?>.*<span>${next.title}</span>`), p);
    if (prev) assert.match(h, new RegExp(`href="?\\.\\./${prev.slug}/\\?read=1"? data-dir="?prev`), p);
    if (next) assert.match(h, new RegExp(`href="?\\.\\./${next.slug}/\\?read=1"? data-dir="?next`), p);
    assert.equal(/data-dir="?prev/.test(h), !!prev, p);
    assert.equal(/data-dir="?next/.test(h), !!next, p);
    assert.match(h, new RegExp(`aria-current="?page"?><a href="?${V}${c.slug}/"?>`), p);
    assert.match(h, new RegExp(`class="?s1-ibar-page"? data-total="?${TOTAL}"?`), p);
    // 版本条里有英文原文链接和一行全文下载
    const vbar = h.match(/<div class="?s1-vbar"?>([\s\S]*?)<\/div>/)[1];
    assert.match(vbar, /<a href="?https:\/\/www\.sec\.gov\/[^>]+>英文原文（SEC）<\/a>/, p);
    assert.match(vbar, linkTo(downloads.html, HTML_URL), p);
    assert.match(vbar, linkTo(downloads.pdf, PDF_URL), p);
    assert.match(h, new RegExp(`s1-chapter[^>]+data-first-page="?${c.pages[0]}"?`), p);
    // 原版：每页一张 .s1-sheet，页数等于页码范围；重排：每页末尾一条「原文第 N 页」，N 在本章范围内递增
    const tpl = h.split(/<template class="?s1-original-tpl"?>/)[1].split("</template>")[0];
    assert.equal((tpl.match(/class="?s1-sheet"? style=/g) || []).length, c.pages[1] - c.pages[0] + 1, `${p} 原版页数`);
    const marks = [...h.matchAll(/class="?s1-pg"? id="?p-(\d+)"? data-page="?(\d+)/g)].map((m) => +m[2]);
    assert.deepEqual(marks, [...marks].sort((a, b) => a - b), `${p} 页码分隔递增`);
    assert.ok(marks.every((n) => n >= c.pages[0] && n <= c.pages[1]), `${p} 页码分隔超出本章 ${marks}`);
    // 原版图片懒加载，原版放在 <template> 里，没选原版时不插入页面（图片也不下载）
    for (const img of tpl.match(/<img\b[^>]*>/g) || []) assert.match(img, /loading="?lazy[\s\S]*decoding="?async|decoding="?async[\s\S]*loading="?lazy/, p);
    assert.match(h, /<div class="?s1-original"? data-view="?original"? hidden><\/div>/, p);
    assert.match(h, /class="?s1-rights"?>[^<]*下架请求：<a href="?mailto:/, p);
  });
});

// ---------- 版本菜单、历史版本（测试样例有 v1.0 和 v0.9 两个版本） ----------

test("历史版本的章节页：红色提醒指向最新版的同一章；版本菜单列出两个版本，当前版本标出", () => {
  const h = read(FIX + "v0.9/cover/");
  assert.match(h, /class="?s1-old"? role="?alert"?>[\s\S]*历史版本 v0.9[\s\S]*<a href="?\/s1-test\/v1.0\/cover\/"?>查看最新版本 v1.0 →<\/a>/);
  const menu = h.match(/<details class="?s1-vmenu"?>([\s\S]*?)<\/details>/)[1];
  assert.match(menu, /<li><a href="?\/s1-test\/v1.0\/cover\/"?>v1.0<\/a>/);
  assert.match(menu, /<li aria-current="?true"?><a href="?\/s1-test\/v0.9\/cover\/"?>v0.9<\/a>/);
  assert.match(menu, /<a href="?\/s1-test\/#versions"?>全部版本与更新记录<\/a>/);
  // 版本页的菜单去另一个版本的目录；最新版不显示提醒
  assert.match(read(FIX + "v1.0/").match(/<details class="?s1-vmenu"?>([\s\S]*?)<\/details>/)[1], /<a href="?\/s1-test\/v0.9\/"?>v0.9<\/a>/);
  assert.doesNotMatch(read(FIX + "v1.0/cover/"), /class="?s1-old/);
});

for (const engine of ENGINES) {
  test(`${engine}：版本菜单点开后列出版本，点菜单里不收起、点别处收起，点版本到那个版本的同一章，「全部版本」到首页版本表`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(FIX + "v1.0/cover/");
    const menu = page.locator(".s1-vmenu"), list = menu.locator("ul");
    assert.equal(await list.isVisible(), false);
    await menu.locator("summary").click();
    await list.waitFor({ state: "visible" });
    await menu.locator("li small").first().click(); // 菜单里的说明文字
    assert.equal(await menu.evaluate((d) => d.open), true, "点菜单里面不应收起");
    await page.locator("h1.post-title").click();
    await list.waitFor({ state: "hidden" });
    await menu.locator("summary").click();
    await menu.locator("a", { hasText: "v0.9" }).click();
    await waitPath(page, FIX + "v0.9/cover/");
    assert.equal(await page.locator(".s1-old").isVisible(), true);
    await page.locator(".s1-old a").click();
    await waitPath(page, FIX + "v1.0/cover/");
    await menu.locator("summary").click();
    await menu.locator("a", { hasText: "全部版本与更新记录" }).click();
    await waitPath(page, FIX + "#versions");
    await until(page, () => { const r = document.getElementById("versions").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; });
    await s.done();
  });
}

// ---------- 声明、章节目录、上一章/下一章 ----------

test("每个版本：版本页有一行声明；章节页不重复博客的声明，页脚有非官方说明和下架邮箱", () => {
  for (const v of VERSIONS) {
    assert.match(read(`${R}${v}/`), /<aside class="?s1-notice s1-notice-short/, v);
    const h = read(`${R}${v}/selected-definitions/`);
    assert.doesNotMatch(h, /class="?s1-notice/, v);
    assert.match(h, /class="?s1-rights"?>[^<]*非官方 AI 译本[^<]*<a href="?mailto:/, v);
  }
});

test("版本页：简短声明点开后显示完整声明", async (t) => {
  const s = await open(t, "chromium");
  const { page } = s;
  await s.go(V);
  const full = page.locator(".s1-notice-short .s1-notice-title");
  assert.equal(await full.isVisible(), false);
  await page.locator(".s1-notice-short summary .s1-more").click();
  await full.waitFor({ state: "visible" });
  assert.equal(await page.locator(".s1-notice-short .s1-more").isVisible(), false, "展开后「完整声明」字样隐藏");
  await s.done();
});

test("章节页：「章节目录」展开后当前章加粗，点别的章跳过去；页脚上一章/下一章能走通", async (t) => {
  const s = await open(t, "chromium");
  const { page } = s;
  await s.go(V + "selected-definitions/");
  const toc = page.locator(".s1-chtoc");
  await toc.locator("summary").click();
  const cur = toc.locator("li[aria-current] > a");
  await cur.waitFor({ state: "visible" });
  assert.equal(await cur.textContent(), chapters[1].title);
  assert.equal(await cur.evaluate((a) => +getComputedStyle(a).fontWeight >= 700), true);
  await toc.locator("a", { hasText: chapters[4].title }).click();
  await waitPath(page, V + chapters[4].slug + "/");
  await page.locator(".s1-paginav .next").click();
  await waitPath(page, V + chapters[5].slug + "/");
  await page.locator(".s1-paginav .prev").click();
  await waitPath(page, V + chapters[4].slug + "/");
  await s.done();
});

for (const engine of ENGINES) {
  test(`${engine}：文件在本站的版本，下载卡片「在浏览器打开」在新标签页打开完整 HTML，「下载 .pdf」直接下载 PDF（文件名带版本号）`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page, ctx } = s;
    const { v, downloads: d } = STORED.at(-1), home = `${R}${v}/`;
    await s.go(home);
    const [tab] = await Promise.all([ctx.waitForEvent("page"), page.locator(".s1-dl-card a", { hasText: "在浏览器打开" }).click()]);
    await tab.waitForURL((u) => u.pathname === fileUrl(v, d.html), { waitUntil: "commit" });
    await tab.close();
    assert.equal(new URL(page.url()).pathname, home, "原页面不动");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".s1-dl-card a", { hasText: "下载 .pdf" }).click()]);
    assert.equal(new URL(dl.url()).pathname, fileUrl(v, d.pdf));
    assert.equal(dl.suggestedFilename(), `anthropic-s1-zh-unofficial-${v}.pdf`);
    await dl.cancel();
    await s.done();
  });

  test(`${engine}：文件在译文仓库 Release 的版本，点「下载 .html」「下载 .pdf」直接下载，不离开本页`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    // GitHub 的附件都以 content-disposition: attachment 返回。这里起一个本机服务器照样返回，把链接的域名换过去再点：
    // 用拦截请求的办法模拟时，WebKit 不会触发下载，测不出真实行为
    const files = createServer((q, r) => r.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename=${q.url.split("/").at(-1)}` }).end("x"));
    await new Promise((ok) => files.listen(0, "127.0.0.1", ok));
    t.after(() => { files.closeAllConnections(); files.close(); });
    await s.go(FIX + "v0.8/");
    for (const ext of ["html", "pdf"]) {
      const a = page.locator(".s1-dl-card a", { hasText: `下载 .${ext}` });
      const file = `anthropic-s1-zh-unofficial-v0.8.${ext}`, asset = `/anyingiit/anthropic-s1-zh/releases/download/v0.8/${file}`;
      assert.equal(await a.getAttribute("href"), "https://github.com" + asset);
      await a.evaluate((e, to) => (e.href = to), `http://127.0.0.1:${files.address().port}${asset}`);
      const [dl] = await Promise.all([page.waitForEvent("download"), a.click()]);
      assert.equal(dl.suggestedFilename(), file);
      assert.equal(new URL(page.url()).pathname, FIX + "v0.8/", "原页面不动");
    }
    await s.done();
  });
}

test("深色模式下原版页面仍是白纸黑字（只调暗，不反色）", async (t) => {
  const s = await open(t, "chromium", { ...DESKTOP, colorScheme: "dark" });
  await s.go(V + "cover/");
  assert.equal(await s.page.evaluate(() => document.documentElement.dataset.theme), "dark");
  const [filter, bg] = await s.page.locator(".s1-original .s1-sheet").first().evaluate((e) => [getComputedStyle(e).filter, getComputedStyle(e).backgroundColor]);
  assert.equal(filter, "brightness(0.75)");
  assert.equal(bg, "rgb(255, 255, 255)");
  await s.done();
});

test("带 ?read=1 打开时首屏就是沉浸样式（不等 s1.js，避免先显示普通页面再跳变）", async (t) => {
  const s = await open(t, "chromium");
  await s.ctx.route(/\/s1\.[^/]*\.js$|\/s1\.js$/, (r) => r.abort());
  await s.go(V + "cover/?read=1");
  assert.equal(await immersive(s.page), true);
  assert.equal(await s.page.locator("header.header").isVisible(), false);
  await s.done();
});

// ---------- 重排/原版切换 ----------

for (const engine of ENGINES) {
  test(`${engine}：没选过版式时宽屏默认原版、手机默认重排；重排时原版不插入、原版图片不下载`, async (t) => {
    let s = await open(t, engine);
    if (!s) return;
    await s.go(V + "cover/");
    assert.equal(await shown(s.page), "original");
    assert.equal(await s.page.locator('.s1-switch [data-view="original"]').getAttribute("aria-pressed"), "true");
    assert.equal(await s.page.locator('.s1-switch [data-view="reflow"]').getAttribute("aria-pressed"), "false");
    await s.done();
    s = await open(t, engine, PHONE[engine]);
    const imgs = [];
    s.page.on("request", (r) => { if (/\/translations\/anthropic-s1\/img\//.test(r.url())) imgs.push(r.url()); });
    await s.go(V + "cover/");
    assert.equal(await shown(s.page), "reflow");
    assert.equal(await s.page.locator('.s1-switch [data-view="reflow"]').getAttribute("aria-pressed"), "true");
    assert.equal(await s.page.locator(".s1-original").evaluate((o) => o.childElementCount), 0, "重排时原版不插入");
    // 原版的图片（重排版没有用到的那些）在切到原版之前一张都不下载；切过去后首屏的图片才开始下载
    const [origOnly] = await s.page.evaluate(() => {
      const abs = (u) => new URL(u, location.href).href;
      const used = new Set([...document.querySelectorAll(".s1-reflow img")].flatMap((i) => [i.src, ...(i.getAttribute("srcset") || "").split(",").map((x) => x.trim().split(" ")[0]).filter(Boolean).map(abs)]));
      return [[...document.querySelector(".s1-original-tpl").content.querySelectorAll("img")].map((i) => abs(i.getAttribute("src"))).filter((u) => !used.has(u))];
    });
    assert.ok(origOnly.length > 0, "测试前提：封面的原版有重排版没有的图片");
    assert.deepEqual(imgs.filter((u) => origOnly.includes(u)), [], "重排时下载了原版的图片");
    await s.page.locator('.s1-switch [data-view="original"]').click();
    assert.equal(await shown(s.page), "original");
    assert.equal(await s.page.locator(".s1-original .s1-sheet").count(), 12);
    await until(s.page, () => [...document.querySelectorAll(".s1-original img")].some((i) => i.complete && i.naturalWidth > 0));
    await s.done();
  });
}

for (const engine of ENGINES) {
  test(`${engine}：版式选择宽屏、窄屏分别记住（刷新后保持，互不影响）`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "the-offering/");
    await page.locator('.s1-switch [data-view="reflow"]').click();
    assert.equal(await shown(page), "reflow");
    assert.equal(await page.locator('.s1-switch [data-view="reflow"]').getAttribute("aria-pressed"), "true");
    await page.reload({ waitUntil: "load" });
    assert.equal(await shown(page), "reflow", "宽屏选了重排，刷新后仍是重排");
    // 换到窄屏：还没选过，按窄屏默认（重排）；选原版后记在窄屏这边
    await page.setViewportSize({ width: 700, height: 900 });
    await page.reload({ waitUntil: "load" });
    assert.equal(await shown(page), "reflow");
    await page.locator('.s1-switch [data-view="original"]').click();
    await page.reload({ waitUntil: "load" });
    assert.equal(await shown(page), "original", "窄屏选了原版，刷新后仍是原版");
    // 回到宽屏：仍是宽屏自己的选择（重排），而且换章节也生效
    await page.setViewportSize({ width: 1280, height: 800 });
    await s.go(V + "dilution/");
    assert.equal(await shown(page), "reflow", "宽屏的选择被窄屏覆盖了");
    assert.deepEqual(await page.evaluate(() => [localStorage.getItem("s1-view"), localStorage.getItem("s1-view-narrow")]), ["reflow", "original"]);
    await s.done();
  });

  test(`${engine}：切换重排/原版时停在同一原文页（来回切换都对）`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "prospectus-summary/"); // 原文第 15–28 页
    assert.equal(await shown(page), "original");
    for (const n of [21, 26]) {
      await scrollToPage(page, n);
      assert.equal(await pageAt(page), n, "测试前提：滚到了第 " + n + " 页");
      await clickInPlace(page.locator('.s1-switch [data-view="reflow"]'));
      assert.equal(await pageAt(page), n, `原版第 ${n} 页切到重排后不在第 ${n} 页`);
      await clickInPlace(page.locator('.s1-switch [data-view="original"]'));
      assert.equal(await pageAt(page), n, `重排切回原版后不在第 ${n} 页`);
    }
    await s.done();
  });

  test(`${engine}：原版页面按宽度缩放（宽屏最多 1.4 倍、手机缩小），窗口大小变化时重新适配，原版页码 data-page 连续`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "cover/");
    const scale = () => page.evaluate(() => { const b = document.querySelector(".s1-original .s1-sheets"); return [+(b.firstElementChild.style.zoom || 1), Math.min(1.4, b.clientWidth / 836)]; });
    let [z, want] = await scale();
    assert.ok(Math.abs(z - want) < 0.001 && z > 1, `宽屏缩放 ${z}，应为 ${want}`);
    assert.ok(await noHScroll(page));
    await page.setViewportSize({ width: 600, height: 800 });
    await until(page, () => +(document.querySelector(".s1-original .s1-sheets-inner").style.zoom || 1) < 1);
    [z, want] = await scale();
    assert.ok(Math.abs(z - want) < 0.001, `窗口变窄后缩放 ${z}，应为 ${want}`);
    assert.ok(await noHScroll(page), "窗口变窄后出现横向滚动");
    await page.setViewportSize({ width: 1600, height: 900 });
    await until(page, () => +(document.querySelector(".s1-original .s1-sheets-inner").style.zoom || 1) > 1.3);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll(".s1-original .s1-sheet")].map((e) => +e.dataset.page)), Array.from({ length: 12 }, (_, i) => i + 1));
    await s.done();
  });

  test(`${engine}：原版里的跨章链接（../cover/#id）打开目标章时自动切到原版并滚到目标，手机上也是`, async (t) => {
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const { page } = s;
    await s.go(V + "selected-definitions/");
    await page.locator('.s1-switch [data-view="original"]').click();
    const link = page.locator('.s1-original a[href^="../cover/#"]').first();
    const id = decodeURIComponent((await link.getAttribute("href")).split("#")[1]);
    await link.click();
    await page.waitForURL((u) => u.pathname === V + "cover/");
    await until(page, (id) => { const e = document.getElementById(id); if (!e) return false; const r = e.getBoundingClientRect(); return r.top >= -2 && r.top < innerHeight; }, id);
    assert.equal(await shown(page), "original");
    // 读者在手机上原本选的是…原版（上一步点过原版），换一个干净的上下文再直接打开同一网址：没选过（默认重排）也要切到原版
    await s.done();
    const s2 = await open(t, engine, PHONE[engine]);
    await s2.go(V + "cover/#" + id);
    assert.equal(await shown(s2.page), "original");
    await until(s2.page, (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= -2 && r.top < innerHeight; }, id);
    await s2.done();
  });

  // iPhone 的 Safari 网慢时，从短文点「招股书原文」打开章节：脚本已切到原版、滚到了目标，页面却停在章首（2026-10-29 录屏）。
  // CI 的浏览器复现不了，这里用一个拖住 load 的请求，在加载完成前把页面拉回顶部来模拟
  test(`${engine}：短文里链到 S-1 原版某处的链接，加载完成前页面被拉回顶部也会回到目标；读者自己动过就不再拉；:~:text= 滚到的句子处不被拉回 id，加载后被设回 0 也回到句子处`, async (t) => {
    const notes = readdirSync(join(root, "content/notes")).filter((f) => f.endsWith(".md")).map((f) => readFileSync(join(root, "content/notes", f), "utf8"));
    const links = [...new Set(notes.flatMap((s) => [...s.matchAll(/\]\((\/translations\/anthropic-s1\/v[\d.]+\/[\w-]+\/#[^)\s]+)\)/g)].map((m) => m[1])))].sort();
    assert.ok(links.length >= 3, "短文里应有链到 S-1 原版的链接");
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const { page, ctx } = s;
    let release = null;
    await ctx.route("**/__hold.png", async (r) => { await new Promise((ok) => { release = ok; }); await r.fulfill({ status: 404 }); });
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { const i = new Image(); i.src = "/__hold.png"; document.body.append(i); }));
    const top = (id) => page.evaluate((id) => document.getElementById(id).getBoundingClientRect().top, id);
    const y = () => page.evaluate(() => scrollY);
    // 停在目标处：目标在屏幕顶；目标离章末不到一屏时滚到底
    const landed = (id) => { const r = document.getElementById(id).getBoundingClientRect().top, se = document.scrollingElement; return (r >= -8 && r <= 8) || (r > 0 && se.scrollTop + innerHeight >= se.scrollHeight - 2); };
    // 打开 href，加载完成前执行 before()，然后放行
    const visit = async (href, before) => {
      release = null;
      await page.goto("about:blank"); // 同一章只差 #片段时 goto 不会重新加载
      const nav = page.goto(server.url + href, { waitUntil: "load" });
      for (let i = 0; !release; i++) { assert.ok(i < 500, "拖住 load 的请求没有发出"); await new Promise((r) => setTimeout(r, 20)); }
      assert.equal(await shown(page), "original", href);
      await before?.();
      release();
      await nav;
    };
    for (const href of links) {
      const id = decodeURIComponent(href.split("#")[1].split(":~:")[0]);
      // 1. 加载完成前被拉回顶部（只带 #id，免得浏览器自己的 :~:text= 在 load 时把页面滚回去，掩盖问题）
      await visit(href.split(":~:")[0], () => page.evaluate(() => scrollTo(0, 0)));
      await until(page, landed, id).catch(() => {});
      assert.ok(await page.evaluate(landed, id), `${href}：加载完成后应停在目标处，目标距屏幕顶 ${await top(id)}，scrollY=${await y()}`);
    }
    // 2. 读者在加载完成前自己动了页面（按键）：之后不再被拉回目标
    const href = links[0].split(":~:")[0], id = decodeURIComponent(href.split("#")[1]);
    // 按键翻页本身的滚动时机不定，所以不比较翻到哪；在守护期内（load 后 1.5 秒）再把页面设回 0，应保持在 0、不被拉回
    await visit(href, () => page.keyboard.press("PageDown"));
    await page.waitForTimeout(200);
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(600);
    assert.equal(await y(), 0, "读者动过页面后不应再被拉回目标");
    // 3. 带 :~:text= 的完整链接：浏览器把句子滚到屏幕中间（目标 id 在屏幕上半）后不被拉回 id；
    //    加载完成后不久页面又被设回 0（iOS Safari 真实点击时出现过）：回到句子处，而不是 id 处
    for (const full of links.filter((l) => l.includes(":~:"))) {
      const fid = decodeURIComponent(full.split("#")[1].split(":~:")[0]);
      await visit(full);
      await page.waitForTimeout(400);
      const y1 = await y();
      assert.ok((await top(fid)) <= (await page.evaluate(() => innerHeight / 2)), `${full}：目标距屏幕顶 ${await top(fid)}`);
      await page.evaluate(() => scrollTo(0, 0));
      await until(page, (y1) => Math.abs(scrollY - y1) <= 2, y1).catch(() => {});
      assert.equal(await y(), y1, `${full}：被设回 0 后应回到浏览器滚到的位置`);
    }
    await s.done();
  });

  test(`${engine}：手机上译文栏目、译本首页、版本页、章节页（两种版式）、英文说明页都没有横向滚动`, async (t) => {
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const { page } = s;
    for (const p of ["/translations/", "/en/translations/", R, "/en" + R, V, V + "cover/", V + "financial-statements-2/"]) {
      await s.go(p);
      assert.ok(await noHScroll(page), p);
      if (p.startsWith(V) && p !== V) {
        await page.locator('.s1-switch [data-view="original"]').click();
        assert.ok(await noHScroll(page), p + "（原版）");
        await page.locator('.s1-switch [data-view="reflow"]').click();
      }
    }
    // 版本表在手机上隐藏「全文下载」列（放不下；上面有下载卡片）
    await s.go(R);
    assert.equal(await page.locator(".s1-versions th.s1-dl-col").isVisible(), false);
    assert.equal(await page.locator(".s1-dl-cards").isVisible(), true);
    await s.done();
  });
}

// 正式站开着 Cloudflare 的邮件地址混淆，它把解码脚本插在声明里的邮箱后面第一个 <script 前。原版的 <template> 里以前有一段缩放脚本，
// 解码脚本就落进了模板；原版插入页面时模板里的脚本跟着执行，这个解码脚本在被移走后执行、报错（线上 Chrome 和 Safari 各 2 个错误）。
// 现在：模板里不放脚本，解码脚本落在模板外；万一模板里有脚本（intoTemplate 模拟），s1.js 插入原版前去掉，不执行
for (const engine of ENGINES) {
  test(`${engine}：Cloudflare 邮件地址混淆下，章节页打开原版、切换版式都没有脚本错误，下架邮箱照常解开（解码脚本在模板外、在模板里两种情况）`, async (t) => {
    for (const [opts, intoTemplate] of [[DESKTOP, false], [DESKTOP, true], [PHONE[engine], true]]) {
      const s = await open(t, engine, opts);
      if (!s) return;
      const { page } = s;
      const served = await cfEmailObfuscation(s.ctx, server.url, { intoTemplate });
      await s.go(V + "prospectus-summary/");
      const html = served.get(V + "prospectus-summary/");
      const tpl = html.match(/<template class="?s1-original-tpl[\s\S]*?<\/template>/)[0];
      assert.equal(tpl.includes(CF_DECODER), intoTemplate, intoTemplate ? "模拟应把解码脚本插进原版模板" : "模板里没有脚本，解码脚本不应落进模板");
      if (await shown(page) === "reflow") await page.locator('.s1-switch [data-view="original"]').click();
      await page.locator('.s1-switch [data-view="reflow"]').click();
      await page.locator('.s1-switch [data-view="original"]').click();
      await page.waitForLoadState("networkidle");
      await settle(page);
      assert.equal(await page.locator(".s1-original script").count(), 0, "原版里不留脚本");
      assert.equal(await page.locator(".__cf_email__").count(), 0, "页面上的邮箱都已解开");
      assert.equal(await page.locator(".s1-rights a").getAttribute("href"), "mailto:leoycwan@gmail.com");
      assert.equal(await page.locator(".s1-rights a").textContent(), "leoycwan@gmail.com");
      // 原版照常按宽度缩放（以前由模板里的内联脚本先设，现在全由 s1.js）
      assert.ok(await page.evaluate(() => { const b = document.querySelector(".s1-original .s1-sheets"); return Math.abs((+b.firstElementChild.style.zoom || 1) - Math.min(b.closest("[data-wide]") ? 1.4 : 1, b.clientWidth / 836)) < 1e-3; }));
      await s.done();
    }
  });
}

test("原版模板（章节页、双语译文）里没有脚本：Cloudflare 的解码脚本不会落进模板", () => {
  const pages = [...chapters.map((c) => V + c.slug + "/"), ...readdirSync(join(root, "content/translations")).filter((d) => d !== "anthropic-s1" && !d.startsWith("_")).map((d) => `/translations/${d}/`)];
  for (const p of pages) {
    const tpl = read(p).match(/<template class="?s1-original-tpl[\s\S]*?<\/template>/)?.[0];
    if (!tpl) continue;
    assert.ok(!/<script/i.test(tpl), `${p} 的原版模板里有 <script>`);
  }
});

test("浏览器禁用本地存储（隐私模式等）时照常可用：按屏宽给默认版式，可以切换、进出沉浸和缩放，没有脚本错误", async (t) => {
  const s = await open(t, "chromium");
  await s.ctx.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } }));
  const { page } = s;
  await s.go(V + "cover/");
  assert.equal(await shown(page), "original");
  await page.locator('.s1-switch [data-view="reflow"]').click();
  assert.equal(await shown(page), "reflow");
  await page.locator('.s1-switch [data-view="original"]').click();
  await page.locator("[data-enter]").click();
  await waitPath(page, V + "cover/?read=1");
  await page.locator('.s1-ibar [data-zoom="in"]').click();
  assert.equal(await page.locator('.s1-ibar [data-zoom="fit"]').textContent(), "150%");
  await page.keyboard.press("Escape");
  await waitPath(page, V + "cover/");
  // PaperMod 自己的深色模式脚本（<head> 和页脚里的内联脚本）不防存储被禁用，会各报一次错；这里只管 s1.js（错误栈里有 /js/s1. 的才算）
  const theirs = s.errors.filter((e) => !/\/js\/s1\./.test(e.stack || ""));
  assert.ok(theirs.length <= 2, theirs.map((e) => e.stack).join("\n"));
  s.errors.splice(0, Infinity, ...s.errors.filter((e) => !theirs.includes(e)));
  await s.done();
});

// ---------- 沉浸阅读 ----------

for (const engine of ENGINES) {
  test(`${engine}：点「全屏阅读」进入沉浸（网址加 ?read=1、页头页脚隐藏、焦点到顶栏），浏览器后退退出，前进再进入，位置不变`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "cover/");
    await scrollToPage(page, 5);
    await clickInPlace(page.locator("[data-enter]"));
    await waitPath(page, V + "cover/?read=1");
    assert.equal(await immersive(page), true);
    for (const sel of ["header.header", "footer.footer", ".s1-switchbar", ".s1-vbar"]) assert.equal(await page.locator(sel).isVisible(), false, sel);
    assert.equal(await page.locator(".s1-ibar").isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("s1-ibar")), true, "焦点应在顶栏");
    await waitBar(page, 5);
    assert.equal(await pageAt(page), 5, "进入后不在原来那一页");
    await page.goBack();
    await waitPath(page, V + "cover/");
    await until(page, () => !document.body.classList.contains("s1-immersive"));
    assert.equal(await page.locator(".s1-ibar").isVisible(), false);
    assert.equal(await page.locator("header.header").isVisible(), true);
    assert.equal(await pageAt(page), 5, "退出后不在原来那一页");
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-enter")), true, "退出后焦点回到「全屏阅读」");
    await page.goForward();
    await waitPath(page, V + "cover/?read=1");
    await until(page, () => document.body.classList.contains("s1-immersive"));
    assert.equal(await pageAt(page), 5);
    // 从按钮进入的，「✕ 退出」等于后退一步，历史里不留 ?read=1
    await page.locator(".s1-ibar [data-exit]").click();
    await waitPath(page, V + "cover/");
    await until(page, () => !document.body.classList.contains("s1-immersive"));
    await s.done();
  });

  test(`${engine}：直接打开 ?read=1 就是沉浸阅读（从顶部开始）；Esc 退出，网址去掉 read 参数；「✕ 退出」同样`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "the-offering/?read=1");
    assert.equal(await immersive(page), true);
    await waitBar(page, chapters[3].pages[0]);
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.keyboard.press("Escape");
    await waitPath(page, V + "the-offering/");
    assert.equal(await immersive(page), false);
    assert.equal(await page.locator("header.header").isVisible(), true);
    await s.go(V + "the-offering/?read=1");
    await page.locator(".s1-ibar [data-exit]").click();
    await waitPath(page, V + "the-offering/");
    assert.equal(await immersive(page), false);
    await s.done();
  });

  test(`${engine}：沉浸顶栏的页码随滚动更新；点页码或按 g 输入页码，本章内滚到那一页，别的章打开那一章并定位，无效页码和取消不动`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "cover/?read=1");
    await waitBar(page, 1);
    await scrollToPage(page, 7);
    await waitBar(page, 7);
    page.answer = 9;
    await barPage(page).click();
    await waitBar(page, 9);
    assert.equal(await pageAt(page), 9);
    page.answer = 3;
    await page.keyboard.press("g");
    await waitBar(page, 3);
    assert.equal(await pageAt(page), 3);
    page.answer = null; // 取消
    await stays(page, () => page.keyboard.press("g"), "取消跳页不应跳走");
    page.answer = 999; // 超出范围：不动
    await stays(page, () => barPage(page).click(), "无效页码不应跳走");
    assert.equal(path(page), V + "cover/?read=1");
    assert.equal(page.dialogs, 4);
    await waitBar(page, 3);
    // 别的章：打开那一章的沉浸阅读，定位到那一页，网址里的 #page-N 用过就去掉
    page.answer = 45;
    await barPage(page).click();
    await waitPath(page, V + "risk-factors/?read=1");
    assert.equal(await immersive(page), true);
    await waitBar(page, 45);
    assert.equal(await pageAt(page), 45);
    await s.done();
  });

  test(`${engine}：沉浸里按 ] 到下一章、[ 到上一章（都保持沉浸），第一章按 [ 不动；顶栏 ‹ › 同样`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "cover/?read=1");
    assert.equal(await page.locator('.s1-ibar [data-dir="prev"]').count(), 0);
    await stays(page, () => page.keyboard.press("["), "第一章按 [ 不应跳走");
    await stays(page, () => page.keyboard.press("Control+]"), "按住 Ctrl 时 ] 不翻章（留给浏览器快捷键）");
    await page.keyboard.press("]");
    await waitPath(page, V + "selected-definitions/?read=1");
    assert.equal(await immersive(page), true);
    await page.keyboard.press("]");
    await waitPath(page, V + "prospectus-summary/?read=1");
    await page.keyboard.press("[");
    await waitPath(page, V + "selected-definitions/?read=1");
    await page.locator('.s1-ibar [data-dir="next"]').click();
    await waitPath(page, V + "prospectus-summary/?read=1");
    await page.locator('.s1-ibar [data-dir="prev"]').click();
    await waitPath(page, V + "selected-definitions/?read=1");
    // 最后一章没有「下一章」
    await s.go(V + chapters.at(-1).slug + "/?read=1");
    assert.equal(await page.locator('.s1-ibar [data-dir="next"]').count(), 0);
    await s.done();
  });

  test(`${engine}：沉浸目录面板：点标题展开、当前章标出；面板开着时 ] 和 g 不起作用，Esc 先关面板再退出；点面板外收起；面板开着点退出也收起；点别的章仍在沉浸里`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "selected-definitions/?read=1");
    const toc = page.locator(".s1-ibar-toc"), panel = toc.locator(".s1-ibar-panel");
    await toc.locator("summary").click();
    await panel.waitFor({ state: "visible" });
    assert.equal(await panel.locator("li").count(), chapters.length);
    assert.equal(await panel.locator("li[aria-current] a").textContent(), chapters[1].title);
    page.answer = 30;
    await stays(page, async () => { await page.keyboard.press("]"); await page.keyboard.press("g"); }, "面板开着时不应翻章或跳页");
    assert.equal(page.dialogs, 0, "面板开着时 g 不应弹出跳页");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.equal(await immersive(page), true, "第一次 Esc 只关面板");
    await toc.locator("summary").click();
    await panel.waitFor({ state: "visible" });
    await page.mouse.click(640, 500); // 面板外（正文）
    await panel.waitFor({ state: "hidden" });
    // 面板开着时点「✕ 退出」：面板收起并退出；再进入时面板仍是收起的
    await toc.locator("summary").click();
    await panel.waitFor({ state: "visible" });
    await page.locator(".s1-ibar [data-exit]").click();
    await waitPath(page, V + "selected-definitions/");
    assert.equal(await toc.evaluate((d) => d.open), false);
    await clickInPlace(page.locator("[data-enter]"));
    await waitPath(page, V + "selected-definitions/?read=1");
    assert.equal(await panel.isVisible(), false);
    await toc.locator("summary").click();
    await panel.locator("a", { hasText: chapters[6].title }).click();
    await waitPath(page, V + chapters[6].slug + "/?read=1");
    assert.equal(await immersive(page), true);
    await page.keyboard.press("Escape");
    await waitPath(page, V + chapters[6].slug + "/");
    await s.done();
  });

  test(`${engine}：沉浸里点原版的跨章链接仍留在沉浸，按住 Ctrl 点目录则照常在新标签页打开普通页；顶栏「非官方 AI 译本」回译本首页`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "selected-definitions/?read=1");
    assert.equal(await shown(page), "original");
    const link = page.locator('.s1-original a[href^="../cover/#"]').first();
    const hash = (await link.getAttribute("href")).split("#")[1];
    await link.click();
    await waitPath(page, V + "cover/?read=1#" + hash);
    assert.equal(await immersive(page), true);
    assert.equal(await shown(page), "original");
    await page.locator(".s1-ibar-tag").click();
    await waitPath(page, R);
    // 按住 Ctrl 点（新标签页打开）不拦截：当前页不动，新标签页是普通网址。
    // 放在最后：WebKit 里跨标签页的 Ctrl 点击之后，同一页面的下一次点击偶尔不跳转（CI 约 1/48，本机没复现），
    // 不让它可能留下的状态影响别的步骤
    await s.go(V + "cover/?read=1");
    await page.locator(".s1-ibar-toc summary").click();
    const [tab] = await Promise.all([s.ctx.waitForEvent("page"), page.locator(".s1-ibar-panel a", { hasText: chapters[3].title }).click({ modifiers: ["Control"] })]);
    await tab.waitForURL((u) => u.pathname === V + chapters[3].slug + "/", { waitUntil: "commit" });
    assert.equal(new URL(tab.url()).search, "");
    await tab.close();
    // WebKit 里新标签页抢走焦点后 Control 可能仍算按着（之后的 Esc 被当成 Ctrl+Esc 忽略、点链接又开新标签页），回到本页并松开
    await page.bringToFront();
    await page.keyboard.up("Control");
    assert.equal(new URL(page.url()).pathname, V + "cover/");
    await page.keyboard.press("Escape"); // 关面板
    await until(page, () => !document.querySelector(".s1-ibar-toc[open]"));
    await s.done();
  });

  test(`${engine}：沉浸里切换版式（按钮文字跟着变、停在同一页、重排时没有缩放按钮），退出后回到进入前的版式`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "prospectus-summary/");
    await scrollToPage(page, 20);
    await clickInPlace(page.locator("[data-enter]"));
    await waitBar(page, 20);
    const toggle = page.locator(".s1-ibar [data-toggle-view]"), zoom = page.locator(".s1-ibar-zoom");
    assert.equal(await toggle.textContent(), "重排版");
    assert.equal(await zoom.isVisible(), true);
    await toggle.click();
    assert.equal(await shown(page), "reflow");
    assert.equal(await toggle.textContent(), "原版");
    assert.equal(await zoom.isVisible(), false);
    await waitBar(page, 20);
    assert.equal(await pageAt(page), 20);
    await scrollToPage(page, 24);
    await waitBar(page, 24);
    await page.keyboard.press("Escape");
    await waitPath(page, V + "prospectus-summary/");
    assert.equal(await shown(page), "original", "退出后应回到进入前的原版");
    assert.equal(await pageAt(page), 24, "退出后应停在沉浸里读到的那一页");
    await s.done();
  });

  test(`${engine}：沉浸缩放：+/− 按档位放大缩小、「适应」显示百分比并恢复；缩放记在本机，再次进入沉浸仍生效，不影响普通页面`, async (t) => {
    const s = await open(t, engine);
    if (!s) return;
    const { page } = s;
    await s.go(V + "cover/?read=1");
    const fit = page.locator('.s1-ibar [data-zoom="fit"]');
    const z = () => page.evaluate(() => +(document.querySelector(".s1-original .s1-sheets-inner").style.zoom || 1));
    const fitPct = Math.round(Math.min(1.4, 1280 / 836) * 100);
    assert.equal(await fit.textContent(), fitPct + "%");
    assert.equal(await fit.getAttribute("title"), "当前：适应宽度");
    await scrollToPage(page, 4);
    await page.locator('.s1-ibar [data-zoom="in"]').click();
    assert.equal(await z(), 1.5);
    assert.equal(await fit.textContent(), "150%");
    await page.locator('.s1-ibar [data-zoom="in"]').click();
    assert.equal(await z(), 1.6);
    assert.equal(await fit.getAttribute("title"), "恢复适应宽度");
    assert.equal(await pageAt(page), 4, "缩放后应停在同一页");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), "放大后整页可以横向滚动");
    for (let i = 0; i < 4; i++) await page.locator('.s1-ibar [data-zoom="out"]').click();
    assert.equal(await z(), 1.2);
    assert.equal(await page.evaluate(() => localStorage.getItem("s1-zoom")), "1.2");
    // 再次打开：沿用 1.2；普通页面（非沉浸）仍按宽度适应
    await s.go(V + "selected-definitions/?read=1");
    assert.equal(await z(), 1.2);
    await page.keyboard.press("Escape");
    await waitPath(page, V + "selected-definitions/");
    assert.ok(Math.abs((await z()) - Math.min(1.4, (await page.evaluate(() => document.querySelector(".s1-original .s1-sheets").clientWidth)) / 836)) < 0.001);
    await s.go(V + "selected-definitions/?read=1");
    await fit.click();
    assert.equal(await fit.textContent(), fitPct + "%");
    assert.equal(await page.evaluate(() => localStorage.getItem("s1-zoom")), "fit");
    // 缩到最小一档后再按 − 不变
    for (let i = 0; i < 12; i++) await page.locator('.s1-ibar [data-zoom="out"]').click();
    assert.equal(await z(), 0.5);
    await s.done();
  });

  // 2026-10-28 手机端检查：原来的顶栏一行放不下（约 508px），控件被 flex 压缩而不是溢出，scrollWidth 看不出来——
  // 目录入口被压成 0 宽、缩放组被裁、「退出」被推出 320 宽的屏幕。所以逐个量控件：完整可见、在顶栏和屏幕里、够大好点
  // 320 两行、375 一行最挤、390/412 一行、667 横屏（601–760 之间：缩放组显示、文字标签隐藏）
  const SIZES = { "iPhone SE": devices["iPhone SE"], "375 宽": { ...devices["iPhone 13"], viewport: { width: 375, height: 667 } }, "667 横屏": { ...devices["iPhone 13"], viewport: { width: 667, height: 375 } } };
  SIZES[engine === "webkit" ? "iPhone 13" : "Pixel 7"] = devices[engine === "webkit" ? "iPhone 13" : "Pixel 7"];
  for (const device of Object.keys(SIZES)) {
    test(`${engine} · ${device}：全屏阅读顶栏的每个控件都完整可见、在顶栏和屏幕里、至少 44×44；电脑上记的缩放不带到手机上`, async (t) => {
      const s = await open(t, engine, SIZES[device]);
      if (!s) return;
      const { page } = s;
      const phone = await page.evaluate(() => matchMedia("(max-width: 600px), (pointer: coarse) and (max-height: 500px)").matches);
      await page.addInitScript(() => localStorage.setItem("s1-zoom", "1.5"));
      await s.go(V + "risk-factors/?read=1");
      for (const view of ["reflow", "original"]) {
        if ((await shown(page)) !== view) await page.locator(".s1-ibar [data-toggle-view]").click();
        const bad = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth, bar = document.querySelector(".s1-ibar").getBoundingClientRect(), out = [];
          for (const el of document.querySelectorAll(".s1-ibar > :is(a, button, details, span), .s1-ibar :is(a, button, summary)")) {
            if (el.closest(".s1-ibar-panel") || !el.checkVisibility()) continue;
            const r = el.getBoundingClientRect(), name = (el.className || el.tagName) + "「" + el.textContent.trim().slice(0, 8) + "」";
            if (r.left < -0.5 || r.right > vw + 0.5) out.push(name + " 超出屏幕");
            if (r.top < bar.top - 0.5 || r.bottom > bar.bottom + 0.5) out.push(name + " 超出顶栏");
            if (el.matches("a, button, summary") && (r.width < 44 || r.height < 44)) out.push(`${name} ${Math.round(r.width)}×${Math.round(r.height)}`);
            if (el.matches(".s1-ibar-zoom") && el.scrollWidth > el.clientWidth) out.push("缩放组被裁");
          }
          return out;
        });
        assert.deepEqual(bad, [], view);
        assert.ok(await noHScroll(page), view + " 不应横向滚动");
      }
      // 手机竖屏上没有缩放按钮，原版固定适应宽度（双指缩放照常可用）；横屏有缩放按钮，用记住的倍数
      const z = await page.evaluate(() => +document.querySelector(".s1-original .s1-sheets-inner").style.zoom);
      if (phone) assert.ok(Math.abs(z - (await page.evaluate(() => document.documentElement.clientWidth)) / 836) < 0.001, `原版缩放 ${z} 不是适应宽度`);
      // 靠后的章节打开目录：当前章滚到面板可见处，正文不跟着动（短屏上它原来在面板底部以下）
      await s.go(V + "principal-stockholders/?read=1");
      const y = await page.evaluate(() => scrollY);
      await page.locator(".s1-ibar-toc summary").click();
      // toggle 事件在展开之后异步触发
      const inside = await page.waitForFunction(() => {
        const b = document.querySelector(".s1-ibar-toc .s1-toc").getBoundingClientRect(), c = document.querySelector('.s1-ibar-toc [aria-current="page"]').getBoundingClientRect();
        return c.top >= b.top - 0.5 && c.bottom <= b.bottom + 0.5;
      }, null, { timeout: 2000 }).then(() => true, () => false);
      assert.ok(inside, "目录打开时当前章应在面板里可见");
      assert.equal(await page.evaluate(() => scrollY), y, "打开目录不应滚动正文");
      await s.done();
    });
  }

  test(`${engine}：手机上横版页缩到和竖版页同宽，原版和全屏阅读都不用横向滚动`, async (t) => {
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const { page } = s;
    const check = async (where) => {
      const r = await page.evaluate(() => {
        const o = document.querySelector(".s1-original"), box = o.querySelector(".s1-sheets");
        const w = (sel) => [...o.querySelectorAll(sel)].map((e) => Math.round(e.getBoundingClientRect().width));
        return { land: w('.s1-sheet[style*="width:792pt"]'), port: w('.s1-sheet[style*="width:612pt"]'), box: box.scrollWidth - box.clientWidth };
      });
      assert.ok(r.land.length > 0, "测试前提：本章有横版页");
      for (const x of r.land) assert.ok(Math.abs(x - r.port[0]) <= 1, `${where}：横版页宽 ${x}，竖版页宽 ${r.port[0]}`);
      assert.ok(r.box <= 0, `${where}：原版框里还要横向滚动 ${r.box}px`);
      assert.ok(await noHScroll(page), where + " 整页不应横向滚动");
    };
    await s.go(V + "principal-stockholders/");
    await page.locator('.s1-switch [data-view="original"]').click();
    await check("原版");
    await page.locator("[data-enter]").click();
    await waitPath(page, V + "principal-stockholders/?read=1");
    await check("全屏阅读");
    await s.done();
  });

  test(`${engine}：下载链接（「HTML ↗ 18.3 MB」「PDF ↓ 14.6 MB」）不从中间断行，版本表的说明再长也一样`, async (t) => {
    // v1.1.1 的说明较长，版本表的下载栏被挤窄，链接曾拆成「HTML / ↗」「18.3 / MB」两行
    const broken = (page) => page.locator(".s1-dl-line a").evaluateAll((as) => as.filter((a) => a.checkVisibility()).filter((a) => {
      const r = document.createRange(); r.selectNodeContents(a);
      // 字号不同的片段（文件大小是 <small>）同一行的顶边也不同，按上下是否交叠判断是否换了行
      const qs = [...r.getClientRects()].filter((q) => q.width > 0).sort((a, b) => a.top - b.top);
      return qs.some((q) => q.top >= qs[0].bottom - 1);
    }).map((a) => a.textContent.trim()));
    for (const width of [1024, 1280, 1440, 1920]) {
      const s = await open(t, engine, { viewport: { width, height: 900 } });
      if (!s) return;
      const { page } = s;
      for (const p of [R, V, V + chapters[0].slug + "/"]) {
        await s.go(p);
        assert.deepEqual(await broken(page), [], `${p} @${width}`);
      }
      await s.go(R);
      await page.locator(".s1-versions tbody td:nth-child(4)").evaluateAll((tds) => tds.forEach((td) => { td.textContent = td.textContent.repeat(4) || "很长的说明".repeat(20); }));
      assert.deepEqual(await broken(page), [], `版本表说明加长后 @${width}`);
      await s.done();
    }
  });

  test(`${engine}：手机上「全部版本」表的每一项都在屏幕里，不用横向滚动`, async (t) => {
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const { page } = s;
    await s.go(R);
    const out = await page.locator(".s1-versions td").evaluateAll((tds) => tds.filter((td) => td.checkVisibility() && td.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).map((td) => td.textContent.trim().slice(0, 12)));
    assert.deepEqual(out, []);
    assert.equal(await page.locator(".s1-versions").evaluate((t) => t.scrollWidth - t.clientWidth), 0);
    await s.done();
  });

  test(`${engine}：手机上进入沉浸保持重排版、顶栏放得下、没有横向滚动；窗口变化时原版重新适配`, async (t) => {
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const { page } = s;
    await s.go(V + "prospectus-summary/");
    await page.locator("[data-enter]").click();
    await waitPath(page, V + "prospectus-summary/?read=1");
    assert.equal(await shown(page), "reflow");
    assert.ok(await noHScroll(page));
    assert.ok(await page.locator(".s1-ibar").evaluate((b) => b.scrollWidth <= b.clientWidth), "顶栏溢出");
    await page.locator(".s1-ibar [data-toggle-view]").click();
    assert.equal(await shown(page), "original");
    assert.ok(await noHScroll(page), "适应宽度时原版不应横向滚动");
    const w = await page.evaluate(() => innerWidth);
    await page.setViewportSize({ width: w + 200, height: 900 });
    await until(page, (w) => Math.abs(+document.querySelector(".s1-original .s1-sheets-inner").style.zoom - Math.min(1.4, (w + 200) / 836)) < 0.001, w);
    await s.done();
  });
}

// 重排版里「原文第 N 页」分隔线标在第 N 页末尾；本章最后一条分隔线之后不算本章（曾被当成下一章第一页，跳页时只滚到本章末尾）
test("沉浸重排版里跳到下一章的第一页，应打开下一章", async (t) => {
  const s = await open(t, "chromium");
  const { page } = s;
  await s.go(V + "selected-definitions/");
  await page.locator('.s1-switch [data-view="reflow"]').click();
  await page.locator("[data-enter]").click();
  await waitBar(page, chapters[1].pages[0]);
  page.answer = chapters[2].pages[0];
  await barPage(page).click();
  await waitPath(page, V + "prospectus-summary/?read=1");
  await waitBar(page, chapters[2].pages[0]);
  await s.done();
});

// 手机上缩小显示的原版页里，表格的细线和双线都要画出来。WebKit（Safari，以及 iPhone 上的所有浏览器）在 zoom<1、3 倍屏上
// 曾把折叠表格的 1pt 细线画成 0 宽：iPhone 上原文表格框线、财务表合计线全部不见（2026-10-28 用户在 iPhone 上发现）；
// 3pt 双线缩小后只剩一条实线。站内页由 s1.css 按 --s1-z 加粗它们；完整 HTML 和 SEC 原页一样不设 viewport、不自己缩放，
// 由手机浏览器整页缩小，细线本来就画得出来。这里在边缘截一条，看有没有整列（整行）的深色像素
const edgeProfile = async (page, sel, edge) => {
  await page.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: "center" }), sel);
  await settle(page);
  // 截整个可视区再在画布上裁出边缘：完整 HTML 不设 viewport，手机上整页缩小（visualViewport.scale < 1），
  // 这时 Chromium 按 clip 截图会重新排版，截不到眼前画出来的样子。坐标换算成可视区里的 CSS 像素
  const b = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(), v = visualViewport; return { x: (r.x - v.offsetLeft) * v.scale, y: (r.y - v.offsetTop) * v.scale, w: r.width * v.scale, h: r.height * v.scale, vw: v.width * v.scale }; }, sel);
  const clip = edge === "left" ? { x: b.x - 4, y: b.y + 2, width: 10, height: Math.min(b.h - 4, 150) } : { x: b.x + 2, y: b.y + b.h - 6, width: Math.min(b.w - 4, 150), height: 12 };
  const png = (await page.screenshot()).toString("base64");
  // 每一列（竖线）或每一行（横线）里深色像素的比例，按顺序返回
  return page.evaluate(async ([png, edge, clip, vw]) => {
    const img = new Image(); img.src = "data:image/png;base64," + png; await img.decode();
    const k = img.width / vw, W = Math.round(clip.width * k), H = Math.round(clip.height * k);
    const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
    g.drawImage(img, Math.round(clip.x * k), Math.round(clip.y * k), W, H, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    const dark = (x, y) => { const i = (y * W + x) * 4; return d[i] + d[i + 1] + d[i + 2] < 300; };
    const out = [];
    if (edge === "left") for (let x = 0; x < W; x++) { let n = 0; for (let y = 0; y < H; y++) n += dark(x, y); out.push(n / H); }
    else for (let y = 0; y < H; y++) { let n = 0; for (let x = 0; x < W; x++) n += dark(x, y); out.push(n / W); }
    return out;
  }, [png, edge, clip, b.vw]);
};
// 连续的深色线条数：双线应是两条，中间隔着浅色
const lines = (profile) => profile.map((v) => v > 0.9).reduce((n, on, i, a) => n + (on && !a[i - 1]), 0);
for (const engine of ENGINES) {
  test(`${engine}：手机上原版页里表格细线和双线都画得出来（完整 HTML 由浏览器整页缩小，站内原版视图和全屏阅读用 zoom）`, async (t) => {
    const s = await open(t, engine, PHONE[engine]);
    if (!s) return;
    const { page } = s;
    await s.ctx.addInitScript(() => { try { localStorage.setItem("s1-view-narrow", "original"); } catch {} });
    const versions = STORED.map(({ v, downloads: d }) => fileUrl(v, d.html));
    for (const p of [...versions, V + "financial-statements-2/", V + "financial-statements-2/?read=1"]) {
      await s.go(p);
      const z = await page.evaluate(() => ({ zoom: document.querySelector(".s1-sheets-inner").style.zoom, viewport: !!document.querySelector("meta[name=viewport]"), scale: visualViewport.scale }));
      if (versions.includes(p)) assert.ok(!z.viewport && z.zoom === "" && z.scale < 1, `${p} 应像 SEC 原页一样由浏览器整页缩小：${JSON.stringify(z)}`);
      else assert.ok(+z.zoom < 1, `${p} 应缩小显示`);
      assert.equal(lines(await edgeProfile(page, '.s1-sheet td[style*="border-left:1pt solid"]', "left")), 1, `${p}：1pt 竖线`);
      assert.equal(lines(await edgeProfile(page, '.s1-sheet td[style*="border-bottom:3pt double"]', "bottom")), 2, `${p}：3pt 双线`);
    }
    await s.done();
  });
}

// 原版页在灰框里居中、左右灰边一样宽（2026-10-29 双语译文的纸曾靠左，见 bilingual.test.mjs；S-1 的原版页自带 margin:auto，这里防回退）。
// 竖版章节和含横版页（792pt，缩到竖版同宽）的章节，手机、电脑、宽屏，普通页面和全屏阅读；布局查每张纸，截图查第一张
for (const engine of ENGINES) {
  test(`${engine}：原版页在灰框里居中，左右灰边一样宽（竖版、横版页，各种屏宽，全屏阅读）`, async (t) => {
    const cases = [["手机", PHONE[engine]], ["电脑", DESKTOP], ["宽屏", { viewport: { width: 1920, height: 1080 } }]];
    for (const ch of ["business", "principal-stockholders"]) for (const [name, opts] of cases) for (const read of [false, true]) {
      const s = await open(t, engine, opts);
      if (!s) return;
      await s.go(`${V}${ch}/${read ? "?read=1" : ""}`);
      if (read) await until(s.page, () => document.body.classList.contains("s1-immersive"));
      if (await shown(s.page) !== "original") await s.page.click(read ? ".s1-ibar [data-toggle-view]" : ".s1-switch [data-view=original]");
      await until(s.page, () => !document.querySelector(".s1-original").hidden);
      const where = `${ch} ${name}${read ? " 全屏阅读" : ""}`;
      const m = await sheetMargins(s.page);
      assert.ok(m.rect.length > 1, where);
      for (const r of m.rect) assert.ok(Math.abs(r.L - r.R) <= 0.5, `${where}：灰边左 ${r.L.toFixed(1)}px、右 ${r.R.toFixed(1)}px`);
      assert.ok(m.pixel.L > 0, `${where}：截图里两边要有灰边`);
      assert.ok(Math.abs(m.pixel.L - m.pixel.R) <= 1 / m.pixel.dpr + 0.01, `${where}：截图灰边左 ${m.pixel.L}px、右 ${m.pixel.R}px`);
      await s.done();
    }
  });
}
