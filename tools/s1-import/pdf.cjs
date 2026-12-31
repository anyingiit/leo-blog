// 把一个本地 HTML 打印成 PDF，双语译文的 tools/bilingual-import/release.py 用它。
// （招股书译本的 PDF 由译文仓库 anthropic-s1-zh 生成，sync.py 原样复制。）
//
//   node tools/s1-import/pdf.cjs <HTML 路径或网址> <输出 PDF 路径>
//
// 需要 Playwright（tests/ 里 npm ci 后就有）。
const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");

let playwright;
try { playwright = require("playwright"); } catch { playwright = require(path.join(__dirname, "../../tests/node_modules/playwright")); }

(async () => {
  const [src, out] = process.argv.slice(2);
  if (!src || !out) { console.error("用法：node pdf.cjs <HTML 路径或网址> <输出 PDF 路径>"); process.exit(2); }
  const url = /^https?:/.test(src) ? src : pathToFileURL(path.resolve(src)).href;
  const browser = await playwright.chromium.launch();
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: "load" });
  await page.emulateMedia({ media: "print" });
  // 整页分隔图上的锚点是 top:0 的空 div，Chromium 打印时会把它们的页码算错（PDF 里的链接跳到别的页或丢失），挪下 1pt 就对了
  // （站点 HTML 压缩后 top:0pt 写成 top:0，两种都要匹配）
  await page.addStyleTag({ content: '[id][style$="position:absolute;top:0pt"]:empty, [id][style$="position:absolute;top:0"]:empty { top: 1pt !important; }' });
  // 页面大小、页边和每页底部的「非官方」标记都由 HTML 的 @page 规则决定（读者自己打印也一样）
  await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true, outline: true, tagged: true });
  await browser.close();
  console.log(`${out}  ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
})();
