// 临时：反复跑「按住 Ctrl 点目录，新标签页打开」，失败时记下浏览器和服务器各看到了什么。只在探测分支上，不合并
import * as pw from "playwright";
const chromium = pw[process.env.ENGINE || "chromium"];
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { build, serve, root } from "./helpers.mjs";

const { VARIANT = "asis", SECONDS = "200", BURN = "0", HOLD = "0", ENGINE = "chromium", OBSERVE = "page" } = process.env;
const ring = [];
if (process.env.DEBUG) process.stderr.write = (s) => { ring.push(String(s).slice(0, 700)); return true; };

const BASE = "https://douseful.eu.org", R = "/translations/anthropic-s1/";
const LATEST = readFileSync(join(root, "content/translations/anthropic-s1/_index.md"), "utf8").match(/^latest: (\S+)$/m)[1];
const V = R + LATEST + "/";
const chapters = JSON.parse(readFileSync(join(root, "content/translations/anthropic-s1", LATEST, "_index.md"), "utf8").match(/^chapters: (.+)$/m)[1]).filter((c) => c.included);
const site = build();
const inner = await serve(site.out);
// 前面加一层只做记录的转发，知道每个请求什么时候到、什么时候答完
const reqs = [];
const log = createServer(async (req, res) => {
  const e = { t: Date.now(), url: req.url, dest: req.headers["sec-fetch-dest"] }; reqs.push(e);
  res.on("close", () => { e.ms = Date.now() - e.t; e.finished = res.writableFinished; });
  if (+HOLD && req.url === V + chapters[3].slug + "/") await new Promise((ok) => setTimeout(ok, +HOLD));
  const r = await fetch(inner.url + req.url, { headers: {} });
  res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/octet-stream" });
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise((ok) => log.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${log.address().port}`;
const burners = Array.from({ length: +BURN }, () => spawn(process.execPath, ["-e", "for(;;);"]));
const browser = await chromium.launch({ ...({}), ...(process.env.CHANNEL ? { channel: process.env.CHANNEL } : {}) });
const cdp = ENGINE === "chromium" ? await browser.newBrowserCDPSession() : null;
const target = chapters[3];
let n = 0, fail = 0, dumped = 0;
const ok1 = () => { if (process.env.DEBUG && !shown) { shown = 1; console.log("PASS trace\n" + ring.slice(ring.indexOf("==== CTRL CLICK\n")).filter((l) => /frameNavigated|getFrameTree|attachedToTarget|frameStartedNav|runIfWaiting|responseReceived"|frameTree|Page.enable|"result":\{\},/.test(l)).slice(0, 60).map((l) => "   " + l.replace(/\n/g, "").slice(0, 260)).join("\n")); } };
let shown = 0;
const end = Date.now() + SECONDS * 1000;
while (Date.now() < end) {
  n++; ring.length = 0; reqs.length = 0;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  if (VARIANT !== "noroute") await ctx.route(BASE + "/**", async (r) => r.fulfill({ response: await ctx.request.fetch(r.request().url().replace(BASE, url)) }));
  const page = await ctx.newPage();
  let stage = "start", t0 = 0;
  try {
    if (VARIANT !== "short") {
      await page.goto(url + V + "selected-definitions/?read=1", { waitUntil: "load" });
      await page.locator('.s1-original a[href^="../cover/#"]').first().click();
      await page.waitForURL((u) => u.pathname === V + "cover/", { timeout: 10000 });
      await page.locator(".s1-ibar-tag").click();
      await page.waitForURL((u) => u.pathname === R, { timeout: 10000 });
    }
    await page.goto(url + V + "cover/?read=1", { waitUntil: "load" });
    stage = "summary";
    await page.evaluate(() => { window.__ev = []; for (const k of ["mousedown", "mouseup", "click", "auxclick", "keydown", "keyup"]) addEventListener(k, (e) => __ev.push([k, Math.round(performance.now()), e.ctrlKey, e.target?.closest?.("a")?.getAttribute("href") || e.target?.nodeName, e.defaultPrevented]), true); });
    await page.locator(".s1-ibar-toc summary").click();
    stage = "ctrl-click"; t0 = Date.now(); ring.push("==== CTRL CLICK\n");
    // OBSERVE=request：不等 page 事件，改看浏览器发出的那次页面请求
    const ev = OBSERVE === "request"
      ? ctx.waitForEvent("request", { predicate: (r) => r.isNavigationRequest() && new URL(r.url()).pathname === V + target.slug + "/", timeout: 10000 })
      : ctx.waitForEvent("page", { timeout: 10000 });
    ev.catch(() => {});
    await page.locator(".s1-ibar-panel a", { hasText: target.title }).click({ modifiers: ["Control"] });
    stage = "page-event";
    if (OBSERVE === "request") {
      const r = await ev;
      if (r.url() !== url + V + target.slug + "/") throw new Error("url " + r.url());
      let own = false; try { own = r.frame() === page.mainFrame(); } catch {}
      if (own) throw new Error("opened in the same tab");
      stage = "response";
      const st = (await r.response())?.status(); if (st !== 200) throw new Error("status " + st);
      if (new URL(page.url()).pathname !== V + "cover/") throw new Error("current page moved");
      await ctx.close(); ok1(); continue;
    }
    const tab = await ev;
    stage = "tab-url(" + tab.url() + ")";
    await tab.waitForURL((u) => u.pathname === V + target.slug + "/", { waitUntil: "commit", timeout: 10000 });
    ok1();
  } catch (e) {
    fail++;
    console.log(`FAIL #${n} stage=${stage} ${e.message.split("\n")[0]}`);
    if (cdp && dumped++ < 2) {
      const { targetInfos } = await cdp.send("Target.getTargets");
      console.log(" targets", JSON.stringify(targetInfos.map((t) => [t.type, t.url, t.attached, t.openerId ? "opener" : "", t.targetId.slice(0, 6)])));
      console.log(" pages", ctx.pages().map((p) => p.url()).join(" | "));
      console.log(" events", JSON.stringify(await page.evaluate(() => window.__ev).catch((x) => x.message)));
      console.log(" requests after click", JSON.stringify(reqs.filter((r) => r.t >= t0 - 300).map((r) => [r.t - t0, r.url.slice(-60), r.dest, r.ms, r.finished])));
      const i = ring.indexOf("==== CTRL CLICK\n");
      if (process.env.DEBUG) console.log(" protocol\n" + ring.slice(i).filter((l) => !/Input\.|DOM\.|executionContext|callFunctionOn|lifecycleEvent|dataReceived/.test(l)).slice(0, 90).map((l) => "   " + l.replace(/\n/g, "").slice(0, 420)).join("\n"));
    }
  }
  await ctx.close();
}
console.log(`RESULT variant=${VARIANT} debug=${!!process.env.DEBUG} burn=${BURN} engine=${ENGINE} channel=${process.env.CHANNEL || "shell"}:${browser.version()} observe=${OBSERVE} hold=${HOLD} runs=${n} fails=${fail}`);
for (const b of burners) b.kill();
await browser.close(); log.close(); inner.close(); site.remove();
process.exit(0);
