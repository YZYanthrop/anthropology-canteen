import test, { afterEach, after } from 'node:test';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { setTimeout as delay } from 'node:timers/promises';
import { local, disk, fixture, url, metrics, primary, article, ms, finish, root, seq } from '../../docs/audits/r1-2026-12-19/repro/audit-base.mjs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-networking'] });
const errors = [];
let clients = [], saved = 0, failed = 0;
async function open(data, opts = {}) {
  if (data) {
    await mkdir(dirname(primary), { recursive: true });
    // Synthetic cases reuse the isolated service, never each other's backup.
    await rm(primary + '.backup', { force: true });
    await writeFile(primary, JSON.stringify(data));
  }
  const ctx = await browser.newContext({ viewport: { width: opts.width || 1366, height: 768 }, serviceWorkers: 'block' });
  clients.push(ctx);
  const page = await ctx.newPage();
  if (opts.legacy) {
    await page.addInitScript((data) => {
      localStorage.setItem("anthropology-canteen.subscriptions.v1", JSON.stringify(data));
    }, opts.legacy);
  }
  if (opts.legacyState) {
    await page.addInitScript(() => {
      localStorage.setItem('anthropology-canteen.article-state.v1', JSON.stringify({ p1: { saved: true } }));
    });
  }
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const r = route.request(), u = new URL(r.url()), path = u.pathname;
    if (u.origin !== url)
      return route.abort();
    if (path === '/api/reminders/status' && opts.noStatus) {
      opts.refused = true;
      return route.fulfill({ status: 500, json: { message: 'fixture' } });
    }
    if (path.startsWith('/api/reminders/'))
      return route.fulfill({ json: { version: 1, config: { enabled: false }, credentialConfigured: false, tested: false } });
    if (path === '/api/search' && opts.add) {
      const name = u.searchParams.get('q'), num = name === 'First' ? 81 : 82;
      return route.fulfill({ json: { results: [{ label: name, value: 'A' + num, openAlexIds: ['A' + num], candidateId: 'openalex:A' + num, institution: 'Institution ' + num, trackingStatus: 'verified', sources: ['OpenAlex'], representativeWorks: [] }] } });
    }
    if (path === '/api/local-data' && r.method() === 'GET' && opts.slow) {
      opts.pending = true;
      await opts.slow;
    }
    if (path === '/api/local-data' && r.method() !== 'GET') {
      if (r.method() === 'PUT' && opts.concurrentLegacy) {
        await page.evaluate(() => localStorage.setItem('anthropology-canteen.article-state.v1',
          JSON.stringify({ p2: { saved: true } })));
      }
      opts.bytes = Buffer.byteLength(r.postData());
      opts.writes = (opts.writes || 0) + 1;
    }
    if (path === '/api/local-data' && r.method() === 'GET' && opts.readError) {
      const status = opts.readError;
      opts.readError = false;
      return route.fulfill({ status, json: { message: 'fixture' } });
    }
    if (path === '/api/local-data' && r.method() === 'PATCH' && opts.writeError) {
      failed++;
      return route.fulfill({ status: opts.writeError, json: { message: 'fixture' } });
    }
    if (path === '/api/feed' && opts.hold && r.postDataJSON().subscriptions.scholar.length === 1) {
      const response = await route.fetch();
      opts.waiting = true;
      await opts.hold;
      await (opts.earlyError ? route.fulfill({ status: 500, json: { message: 'Old' } }) : route.fulfill({ response })).catch(() => { });
      opts.done = true;
      return;
    }
    return route.continue();
  });
  page.on('response', r => { if (r.url().endsWith('/api/local-data') && r.request().method() === 'PATCH' && r.ok())
    saved++; });
  const t = performance.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (opts.slow)
    return page;
  if (opts.expectError)
    await page.getByText(/无法读取文件夹内的本地数据/).waitFor();
  else if (data?.subscriptions.scholar.length)
    await page.locator('.scholar-card').first().waitFor();
  else
    await page.waitForFunction(() => document.querySelector('button.refresh-button')?.disabled === false);
  page.elapsed = ms(t);
  return page;
}
async function until(f) { for (let i = 0; i < 800; i++) {
  if (await f())
    return;
  await delay(25);
} throw Error('wait timeout'); }
async function action(fn) { const n = saved; await fn(); await until(() => saved > n); await delay(80); }
async function close() { for (const c of clients)
  await c.close(); clients = []; }
const refresh = p => p.locator('.refresh-button').first().click();
const journals = p => p.locator('.filter-nav button').nth(1).click();
afterEach(async () => { await close(); metrics.reset(); assert.deepEqual(errors.splice(0), []); });
after(async () => { await browser.close(); finish(); });
// Restart with a fresh server module, session and listener on the same extracted data.
async function restart() {
  const api = await import(pathToFileURL(join(root, 'portable-server.mjs')).href + '?fresh=' + performance.now());
  const server = api.createAnthropologyServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const { request } = await import('node:http');
    const get = (path, headers = {}) => new Promise((resolve, reject) => {
      const req = request(base + path, { headers }, res => { let value = ''; res.setEncoding('utf8'); res.on('data', s => value += s); res.on('end', () => { if (res.statusCode === 200)
        resolve(value);
      else
        reject(Error('HTTP ' + res.statusCode)); }); });
      req.on('error', reject);
      req.end();
    });
    const { sessionToken } = JSON.parse(await get('/api/runtime-status'));
    return JSON.parse(await get('/api/local-data', { 'x-anthropology-canteen-session': sessionToken }));
  }
  finally {
    server.close();
    server.closeAllConnections();
  }
}
for (const [n, j, k] of [[10, 0, 0], [30, 20, 30], [31, 21, 31], [60, 25, 40], [100, 30, 50], [300, 60, 90]]) {
  test('D01 refresh + reread + restart ' + [n, j, k], async () => {
    const d = fixture(n, j, k);
    d.states.p1 = { saved: true, read: true };
    d.articleArchive.p1 = article(1);
    d.translations.p1 = '保留';
    const who = d.subscriptions.scholar[0];
    who.aliases = seq(17, i => 'Alias ' + i);
    const p = await open(d);
    assert.equal(await p.locator('.scholar-card').count(), n);
    metrics.reset();
    await action(() => refresh(p));
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.locator('.scholar-card').first().waitFor();
    const count = await p.locator('.scholar-card').count();
    const saved = await disk(), reread = await local(), restarted = await restart();
    for (const data of [saved, reread, restarted]) {
      const subs = data.subscriptions;
      assert.deepEqual(subs.scholar.map(a => [a.subscriptionId, a.followedAt]), d.subscriptions.scholar.map(a => [a.subscriptionId, a.followedAt]));
      assert.deepEqual(subs.journal.map(a => a.issn), d.subscriptions.journal.map(a => a.issn));
      assert.deepEqual(subs.keyword.map(a => a.root), d.subscriptions.keyword.map(a => a.root));
      assert.deepEqual(subs.scholar[0].aliases, who.aliases);
      assert.equal(data.feed.coverage.length, n + j);
      assert.ok(data.states.p1.saved && data.states.p1.read && data.articleArchive.p1);
      assert.equal(data.translations.p1, '保留');
    }
    assert.equal(count, n);
    assert.ok(metrics.calls >= n + j);
  });
}

test('D01 automatic refresh', async () => {
  const d = fixture(31);
  d.feed.updatedAt = '2022-10-10T00:00:00Z';
  await action(() => open(d));
  assert.equal((await disk()).subscriptions.scholar.length, 31);
});
for (const code of [200, 409, 500])
  test('D02 failed read ' + code + ' does not allow writes and can retry', async () => {
    const d = fixture(2, 1, 1);
    d.states.p1 = { saved: true };
    d.articleArchive.p1 = article(1);
    d.translations.p1 = '保留';
    const opts = { readError: code, expectError: true };
    const p = await open(d, opts);
    const update = p.getByRole('button', { name: '检查更新' });
    if (await update.isVisible() && await update.isEnabled())
      await action(() => update.click());
    assert.equal(opts.writes || 0, 0);
    assert.deepEqual(await disk(), d);
    await p.getByRole('button', { name: /重新读取|重试读取/ }).click();
    await p.locator('.scholar-card').first().waitFor();
    assert.equal(await p.locator('.scholar-card').count(), 2);
    await action(() => refresh(p));
    const r = await local();
    assert.equal(r.subscriptions.scholar.length, 2);
    assert.ok(r.states.p1.saved && r.articleArchive.p1);
    assert.equal(r.translations.p1, '保留');
  });

test('D02 slow read keeps editing unavailable until loaded', async () => {
  const { promise, resolve } = Promise.withResolvers(), opts = { slow: promise };
  const p = await open(fixture(1), opts);
  await until(() => opts.pending);
  const add = p.getByRole('button', { name: '添加关注项' });
  try {
    assert.ok(!await add.isVisible() || await add.isDisabled());
    assert.equal(opts.writes || 0, 0);
  }
  finally {
    resolve();
  }
  await p.locator('.scholar-card').first().waitFor();
  await add.click();
  await p.locator('.add-search input').waitFor();
});

for (const revision of [0, 7]) {
  test('D08 browser import checks empty revision ' + revision, async () => {
    const d = fixture(0);
    d.revision = revision;
    const opts = { legacy: fixture(1).subscriptions };
    const before = saved;
    const p = await open(d, opts);
    // Imported subscriptions without a cache start a real background refresh.
    // Wait for that write as well before reusing the fixture directory.
    if (revision === 0) await until(() => saved > before);
    const data = await disk();
    assert.equal(data.subscriptions.scholar.length, revision === 0 ? 1 : 0);
    const kept = await p.evaluate(() => !!localStorage.getItem("anthropology-canteen.subscriptions.v1"));
    assert.equal(kept, revision !== 0);
    if (revision) assert.equal(opts.writes || 0, 0);
  });
}

for (const concurrentLegacy of [false, true]) {
  test('D08 keeps legacy keys on ' + (concurrentLegacy ? 'concurrent browser change' : 'invalid list'), async () => {
    const d = fixture(0);
    d.revision = 0;
    const opts = { legacyState: true, concurrentLegacy,
      legacy: concurrentLegacy ? fixture(1).subscriptions : { scholar: [null], journal: [], keyword: [] } };
    const p = await open(d, opts);
    const raw = await p.evaluate(() => localStorage.getItem('anthropology-canteen.article-state.v1'));
    assert.ok(JSON.parse(raw)?.[concurrentLegacy ? 'p2' : 'p1']?.saved);
    assert.ok(await p.evaluate(() => localStorage.getItem('anthropology-canteen.subscriptions.v1')));
    if (concurrentLegacy) {
      assert.ok((await disk()).states.p1.saved);
      await until(async () => !!(await disk()).feed);
    } else {
      assert.equal(opts.writes || 0, 0);
      assert.deepEqual((await disk()).states, {});
    }
  });
}

test('D05 same name journals remove only selected ISSN', async () => {
  const d = fixture(1, 2);
  d.subscriptions.journal.forEach(j => j.label = '同名刊物');
  const p = await open(d);
  const buttons = p.getByRole('button', { name: /取消关注 同名刊物/ });
  assert.equal(await buttons.count(), 2);
  await action(() => buttons.first().press('Enter'));
  await until(async () => !!(await disk()).feed.coverage.length);
  assert.deepEqual((await local()).subscriptions.journal.map(s => s.issn), ['1000-0002']);
});

test('S01 no cross-card hits or actions for namesakes', async () => {
  const d = fixture(2);
  d.subscriptions.scholar.forEach(s => s.label = 'Same Name');
  d.feed.items = [article(1)];
  d.feed.items[0].matches[0] = { ...d.feed.items[0].matches[0], label: 'Same Name' };
  const p = await open(d), cards = p.locator('.scholar-card');
  assert.deepEqual((await cards.allInnerTexts()).map(x => x.includes('Fieldwork 1')), [true, false]);
  assert.equal(await cards.locator('button').filter({ hasText: '全部标为已读' }).count(), 1);
});

test('S01 follow date scoped to card', async () => {
  const d = fixture(1, 1);
  d.subscriptions.scholar[0].followedAt = '2026-10-01T00:00:00Z';
  const a = article(1);
  a.matches.push({ kind: 'journal', subscriptionId: '1000-0001', label: 'Journal 1' });
  d.feed.items = [a];
  const p = await open(d);
  assert.equal(await p.locator('.scholar-card button').filter({ hasText: '全部标为已读' }).count(), 0);
});
for (const earlyError of [false, true])
  test('D03 newer follow wins over delayed ' + (earlyError ? 'error' : 'success'), async () => {
    let release;
    const opts = { add: true, earlyError, hold: new Promise(r => release = r) };
    try {
      const page = await open(fixture(0), opts);
      for (const name of ['First', 'Second']) {
        await page.getByRole('button', { name: '添加关注项' }).click();
        await page.locator('.add-search input').fill(name);
        await page.locator('.scholar-result-actions .primary-button').first().click();
        if (name === 'First')
          await until(() => opts.waiting);
      }
      await until(async () => (await disk()).feed.coverage.length === 2);
      release();
      await until(() => opts.done);
      await delay(350);
      assert.deepEqual((await local()).subscriptions.scholar.map(x => x.label), ['First', 'Second']);
      assert.equal((await disk()).feed.coverage.length, 2);
      assert.equal(await page.locator('.scholar-card').count(), 2);
      assert.equal(await page.getByText(/暂时无法更新|暂时无法读取学术数据/).count(), 0);
    }
    finally {
      release();
    }
  });
function journalData() {
  const d = fixture(1, 1);
  d.feed.items = [article(1), article(2)].map(a => ({ ...a, matches: [{ kind: 'journal', label: 'Journal 1', subscriptionId: '1000-0001' }] }));
  return d;
}

test('D04 two live pages preserve saved, read and archive', async () => {
  const p = await open(journalData()), q = await open();
  await journals(p);
  await journals(q);
  await action(() => p.getByText('♡ 收藏', { exact: true }).first().click());
  assert.ok((await disk()).states.p1.saved);
  await action(() => q.getByText('✓ 标为已读', { exact: true }).last().click());
  const after = await local();
  assert.ok(after.states.p1?.saved && after.states.p2?.read && after.articleArchive.p1);
});
for (const code of [413, 500, 503])
  test('D09 failed write ' + code + ' retains pending action for retry', async () => {
    const opts = { writeError: code }, start = failed;
    const p = await open(journalData(), opts);
    await journals(p);
    await p.getByText('♡ 收藏', { exact: true }).first().click();
    await until(() => failed > start);
    await delay(200);
    assert.deepEqual((await disk()).states, {});
    const retry = p.getByRole('button', { name: /重试保存|重新保存/ });
    assert.ok(await retry.isVisible(), 'failed write must be actionable');
    assert.ok(await p.getByText(/未保存|尚未写入/).first().isVisible());
    await p.getByText('✓ 标为已读', { exact: true }).last().click();
    opts.writeError = false;
    await action(() => retry.click());
    await until(async () => { const d = await disk(); return d.states.p1?.saved && d.states.p2?.read && d.articleArchive.p1; });
    await retry.waitFor({ state: 'hidden' });
    await p.reload();
    await journals(p);
    await p.getByText('♥ 已收藏', { exact: true }).first().waitFor();
  });

test('D04 save ignore and undo remain independent', async () => {
  const p = await open(journalData());
  await journals(p);
  await action(() => p.getByText('♡ 收藏', { exact: true }).first().click());
  await action(() => p.getByText('× 忽略', { exact: true }).first().click());
  const mid = (await disk()).states;
  assert.ok(mid.p1.saved && mid.p1.ignored);
  await p.locator('.filter-nav button').last().click();
  await action(() => p.getByText('↶ 恢复', { exact: true }).first().click());
  const after = await disk();
  assert.ok(after.states.p1.saved && !after.states.p1.ignored && after.articleArchive.p1);
});

test('D01 failure keeps cache and partial coverage is honest', async () => {
  const d = journalData();
  const p = await open(d);
  metrics.reset('fail');
  await refresh(p);
  await p.getByText(/暂时无法更新，正在显示上次保存的内容/).first().waitFor();
  assert.equal((await disk()).feed.items.length, 2);
  metrics.reset('partial');
  await action(() => refresh(p));
  assert.deepEqual((await disk()).feed.coverage.map(c => c.status).sort(), ['partial', 'success']);
});

test('Q03 failed reminder status keeps read-only entry and retry', async () => {
  const opts = { noStatus: true };
  const p = await open(fixture(1), opts);
  await until(() => opts.refused);
  await delay(250);
  const b = p.locator('button[title*="设置每日"]');
  assert.equal(await b.count(), 1);
  await b.click();
  const dlg = p.getByRole('dialog');
  await dlg.waitFor();
  assert.equal(await dlg.getByRole('button', { name: /开启自动|发送测试/ }).count(), 0);
  opts.noStatus = false;
  await dlg.getByRole('button', { name: /重新核对|重试/ }).click();
  await dlg.locator('input').first().waitFor();
  await p.keyboard.press('Escape');
  await dlg.waitFor({ state: 'hidden' });
  assert.ok(await b.evaluate(e => document.activeElement === e));
});

test('S02 opening scholar with conflicting ORCID preserves followed identity', async () => {
  const d = fixture(1), who = d.subscriptions.scholar[0];
  Object.assign(who, { label: 'Alex Lee', subscriptionId: 'openalex:A123', openAlexIds: ['A123'], orcid: '0000-0002-1825-0097' });
  const p = await open(d), res = p.waitForResponse(r => r.url().includes('/api/scholar-profile?'));
  await p.locator('.scholar-card-actions button').click();
  await res;
  await delay(500);
  const after = (await disk()).subscriptions.scholar[0];
  assert.equal(after.orcid, who.orcid);
  assert.equal(after.subscriptionId, who.subscriptionId);
  assert.equal(after.followedAt, who.followedAt);
});

test('Q03 long lists stay reachable at narrow widths and restore focus', async () => {
  const p = await open(fixture(60, 20, 20), { width: 360 });
  for (const width of [360, 320, 640, 1280]) {
    await p.setViewportSize({ width, height: 720 });
    await delay(100);
    const result = await p.evaluate(() => ({ doc: document.documentElement.scrollWidth, top: Math.round(document.querySelector('.scholar-card').getBoundingClientRect().top + scrollY) }));
    assert.ok(result.doc <= width);
    assert.ok(result.top < 720, JSON.stringify({ width, ...result }));
  }
  const b = p.getByRole('button', { name: '添加关注项' });
  await b.press('Enter');
  await p.locator('.add-search input').waitFor();
  assert.ok(await p.locator('.add-search input').evaluate(e => e === document.activeElement));
  await p.keyboard.press('Escape');
  await delay(150);
  assert.ok(await b.evaluate(e => e === document.activeElement));
  await p.getByText(/跳至正文|跳到正文/).first().press('Enter');
  assert.ok(await p.evaluate(() => !!document.activeElement.closest('main,[role="main"]')));
});

test('Q01 single click on >32 MiB archive sends a bounded write and preserves old records', async () => {
  const d = journalData();
  for (let i = 3; i <= 3002; i++) {
    const a = article(i);
    d.states[a.id] = { saved: true };
    d.articleArchive[a.id] = { ...a, abstract: 'x'.repeat(11800) };
  }
  const opts = {};
  const p = await open(d, opts);
  await journals(p);
  const response = p.waitForResponse(r => r.url().endsWith('/api/local-data') && r.request().method() === 'PATCH');
  await p.getByText('♡ 收藏', { exact: true }).first().click();
  const res = await response;
  assert.equal(res.status(), 200);
  assert.ok(opts.bytes < 65536, opts.bytes + ' bytes');
  const saved = await disk();
  assert.ok(saved.states.p1.saved && saved.articleArchive.p1);
  assert.equal(Object.keys(saved.articleArchive).length, 3001);
  assert.equal(saved.articleArchive.p3002.abstract.length, 11800);
});
