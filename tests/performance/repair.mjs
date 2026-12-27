// Run in a clean build, with --expose-gc. All files live in the audit fixture's
// new outputs/offline-* directory. Only providers are simulated.
import assert from "node:assert/strict";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  article, feed, finish, fixture, local, log, metrics, ms, primary, request, seq, url,
} from "../../docs/audits/r1-2026-12-19/repro/audit-base.mjs";

const legacy = process.argv.includes("--legacy");
const mb = n => +(n / 1048576).toFixed(2);
function heap() {
  global.gc?.();
  return mb(process.memoryUsage().heapUsed);
}
function summary(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return { n: samples.length, p50: sorted[Math.ceil(sorted.length / 2) - 1],
    p95: sorted[Math.ceil(sorted.length * .95) - 1], max: sorted.at(-1) };
}
async function sample(count, action) {
  const times = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    await action(i);
    times.push(ms(start));
  }
  return times;
}

function library(count) {
  const data = fixture(60, 20, 30);
  data.feed.items = seq(120, article);
  for (let i = 1; i <= count; i++) {
    const item = article(i);
    const state = { read: true, saved: i % 5 === 0, ignored: i % 7 === 0 };
    data.states[item.id] = state;
    if (state.saved || state.ignored) data.articleArchive[item.id] = { ...item, abstract: "x".repeat(1024) };
    if (i % 4 === 0) data.translations[item.id] = "译".repeat(200);
  }
  return data;
}
async function seed(data) {
  await mkdir(dirname(primary), { recursive: true });
  await rm(primary + ".backup", { force: true });
  await writeFile(primary, JSON.stringify(data, null, 2));
}

async function saves(count) {
  const d = library(count);
  await seed(d);
  const before = heap();
  let revision = d.revision;
  let bytes = 0;
  const write = async (index) => {
    const key = "p" + (index + 1) * 5;
    const old = d.states[key];
    const next = { ...old, read: !old.read };
    d.states[key] = next;
    const payload = legacy
      ? { patch: { states: d.states, articleArchive: d.articleArchive } }
      : { delta: true, base: { revision, states: { [key]: old } }, patch: { states: { [key]: next } } };
    bytes = Math.max(bytes, Buffer.byteLength(JSON.stringify(payload)));
    const result = await local(payload, "PATCH");
    assert.ok(result.revision > revision);
    revision = result.revision;
  };
  await write(0);
  const get = await sample(5, () => local());
  const patch = await sample(11, write);
  const actual = await local();
  assert.deepEqual(actual.states, d.states);
  assert.deepEqual(actual.translations, d.translations);
  assert.equal(Object.keys(actual.articleArchive).length, Object.keys(d.articleArchive).length);
  assert.equal(actual.subscriptions.scholar.length, 60);
  log("scale", { count, bytes, fileMiB: mb((await stat(primary)).size),
    get: summary(get), save: summary(patch), total: +patch.reduce((a,b) => a+b,0).toFixed(1),
    before, after: heap(), rss: mb(process.memoryUsage().rss) });
}

async function updates() {
  for (const [n, j, k] of [[10,0,0], [30,20,30], [31,21,31], [60,25,40], [100,30,50], [300,60,90]]) {
    const d = fixture(n, j, k);
    metrics.reset("many");
    const times = await sample(3, async () => {
      const f = await feed(d.subscriptions);
      assert.equal(f.http, 200);
      assert.equal(f.coverage.length, n+j);
      assert.ok(f.coverage.every(entry => entry.status === "success"));
      assert.equal(new Set(f.coverage.map(c => c.kind + c.subscriptionId)).size, n+j);
    });
    const providers = metrics.calls / times.length;
    const peak = metrics.peak;
    metrics.reset("many");
    const repeated = await feed(d.subscriptions, undefined, false);
    assert.equal(repeated.coverage.length, n+j);
    log("coverage", { n, j, k, providers, peak, repeatCalls: metrics.calls, times });
  }
}
async function search() {
  for (const start of [0, 20, 20, 220, 420, 620]) {
    metrics.reset();
    const before = heap();
    const times = await sample(start === 0 ? 20 : 200, async i => {
      const r = await request("/api/search?kind=journal&q=SyntheticUnique" + (start+i));
      assert.ok(r.ok);
      await r.json();
    });
    log("queries", { start, calls: metrics.calls, before, after: heap(), ...summary(times) });
  }
}

try {
  if (!process.argv.includes("--browser-only")) {
    for (const count of [100, 2000, 10000]) await saves(count);
    if (!legacy) {
      await updates();
      await search();
    }
  }
  if (process.argv.includes("--browser-only")) await browserView();
} finally {
  finish();
}

async function browserView() {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-background-networking"] });
  const page = await browser.newPage({ serviceWorkers: "block" });
  const errors = [];
  let writes = 0, bytes = 0;
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin !== url) return route.abort();
    if (u.pathname.startsWith("/api/reminders/")) return route.fulfill({ json: { config: { enabled: false } } });
    if (u.pathname === "/api/local-data" && req.method() === "PATCH") {
      writes++;
      bytes += Buffer.byteLength(req.postData());
    }
    return route.continue();
  });
  try {
    const start = async (n) => {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(n => document.querySelectorAll(".scholar-card").length === n, n);
    };
    const data = fixture(300, 60, 90);
    for (const s of data.subscriptions.scholar) {
      data.scholarProfiles[s.subscriptionId] = {
        candidate: { ...s, candidateId: s.subscriptionId, value: s.subscriptionId },
        updatedAt: data.feed.updatedAt, complete: true,
        works: seq(40, i => ({ id: s.subscriptionId+"-"+i, title: "Field study " + i, year: 2025 })),
      };
    }
    await seed(data);
    const render = await sample(5, () => start(300));
    assert.ok((await page.locator(".scholar-card").first().innerText()).includes("Field study"));
    const filter = await sample(8, async i => {
      await page.getByLabel("搜索文章").fill(i % 2 ? "" : "Person 300");
      await page.waitForFunction(n => document.querySelectorAll(".scholar-card").length === n, i % 2 ? 300 : 1);
    });
    log("render", { cards: 300, works: 12000, load: summary(render), filter: summary(filter) });

    const d = library(10000);
    for (const a of d.feed.items) a.matches = [{ kind: "journal", label: "Journal 1", subscriptionId: "1000-0001" }];
    await seed(d);
    await start(60);
    await page.locator(".filter-nav button").nth(1).click();
    await page.getByText("标为未读", { exact: true }).first().waitFor();
    const ids = d.feed.items.filter(a => !d.states[a.id].ignored).slice(0,12);
    const t = performance.now();
    await page.evaluate(() => {
      const controls = [...document.querySelectorAll("button")].filter(b => b.textContent === "标为未读");
      if (controls.length < 12) throw new Error("not enough actions");
      controls.slice(0,12).forEach(b => b.click());
    });
    const dispatched = ms(t);
    await page.getByText("已保存到当前文件夹", { exact: true }).waitFor();
    const elapsed = ms(t);
    const saved = await local();
    const changed = Object.entries(saved.states).filter(([,state]) => !state.read);
    assert.equal(changed.length, ids.length);
    assert.equal(Object.keys(saved.states).length, 10000);
    assert.deepEqual(saved.translations, d.translations);
    assert.equal(Object.keys(saved.articleArchive).length, Object.keys(d.articleArchive).length);
    assert.deepEqual(errors, []);
    log("burst", { actions: changed.length, writes, bytes, dispatched, elapsed });
  } finally {
    await browser.close();
  }
}
