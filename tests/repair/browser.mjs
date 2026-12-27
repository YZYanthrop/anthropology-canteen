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
  const ctx = opts.context ?? await browser.newContext({ viewport: { width: opts.width || 1366, height: 768 }, serviceWorkers: 'block' });
  if (!opts.context) clients.push(ctx);
  const page = await ctx.newPage();
  if (opts.legacy) {
    await page.addInitScript((data) => {
      localStorage.setItem("anthropology-canteen.subscriptions.v1", JSON.stringify(data));
    }, opts.legacy);
  }
  if (opts.legacyFlags) {
    await page.addInitScript(value => localStorage.setItem(
      'anthropology-canteen.article-state.v1', JSON.stringify(value)), opts.legacyFlags);
  }
  if (opts.legacyState) {
    await page.addInitScript(() => {
      localStorage.setItem('anthropology-canteen.article-state.v1', JSON.stringify({ p1: { saved: true } }));
    });
  }
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  if (opts.concurrentLegacy) {
    opts.responses = [];
    page.on('response', response => {
      const path = new URL(response.url()).pathname;
      if (['/api/local-data', '/api/feed'].includes(path)) {
        opts.responses.push([path, response.request().method(), response.status()]);
      }
    });
  }
  await page.route('**/*', async (route) => {
    const r = route.request(), u = new URL(r.url()), path = u.pathname;
    if (u.origin !== url)
      return route.abort();
    if (path === '/api/reminders/status' && opts.slowStatus) {
      opts.checking = true;
      await opts.slowStatus;
    }
    if (path === '/api/reminders/status' && opts.noStatus) {
      opts.refused = true;
      return route.fulfill({ status: 500, json: { message: 'fixture' } });
    }
    if (path.startsWith('/api/reminders/'))
      return route.fulfill({ json: { version: 1, config: { enabled: false }, credentialConfigured: false, tested: false } });
    if (path === '/api/search' && opts.searchReply) {
      return route.fulfill({ json: opts.searchReply });
    }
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
      return route.fulfill({ status, json: opts.readBody ?? { message: 'fixture' } });
    }
    if (path === '/api/local-data' && r.method() === 'PATCH' && opts.pauseSave) {
      opts.saving = true;
      await opts.pauseSave;
    }
    if (path === '/api/local-data' && r.method() === 'PATCH' && opts.loseGroup &&
        Object.keys(r.postDataJSON().patch?.states || {}).length > 1) {
      opts.loseAck = true;
      opts.loseGroup = false;
    }
    if (path === '/api/local-data' && r.method() === 'PATCH' && opts.loseAck) {
      // The server committed the request, but the page never saw its ACK.
      opts.loseAck = false;
      opts.committed = (await route.fetch()).status();
      return route.abort('connectionreset');
    }
    if (path === '/api/local-data' && r.method() === 'PATCH' && opts.writeError) {
      failed++;
      return route.fulfill({ status: opts.writeError, json: { message: 'fixture' } });
    }
    if (path === '/api/scholar-profile' && opts.holdProfile) {
      // Hold only the completed response from the compiled local route.
      const response = await route.fetch();
      opts.profileStatus = response.status();
      await opts.holdProfile;
      await route.fulfill({ response }).catch(() => {});
      opts.profileDone = true;
      return;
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

test('D01 add 31st scholar then remove the first without losing evidence', async () => {
  const d = fixture(30);
  const evidence = {
    aliases: seq(17, i => 'Alias ' + i),
    quarantinedOpenAlexIds: seq(41, i => 'A9' + i),
    quarantinedSemanticScholarIds: seq(41, i => '8' + i),
    verifiedWorkDois: seq(121, i => '10.1234/known.' + i),
    institutionalEvidence: seq(13, i => 'Detail ' + i),
    mergeEvidence: seq(21, i => 'Source ' + i),
  };
  Object.assign(d.subscriptions.scholar[1], evidence);
  d.states.p1 = { saved: true, read: true };
  d.articleArchive.p1 = article(1);
  d.translations.p1 = '保留';
  const p = await open(d, { add: true });
  await p.getByRole('button', { name: '添加关注项' }).click();
  await p.locator('.add-search input').fill('First');
  await p.locator('.scholar-result-actions .primary-button').first().click();
  await until(async () => (await disk()).feed.coverage.length > 0);
  const added = await local();
  const last = added.subscriptions.scholar.at(-1);
  assert.equal(last.subscriptionId, 'openalex:A81');
  assert.ok(Number.isFinite(Date.parse(last.followedAt)));
  const expected = [...d.subscriptions.scholar, last];
  function check(data, list) {
    const identity = item => [item.subscriptionId, item.followedAt];
    assert.deepEqual(data.subscriptions.scholar.map(identity), list.map(identity));
    assert.deepEqual(data.feed.coverage.map(item => item.subscriptionId).sort(),
      list.map(item => item.subscriptionId).sort());
    const second = data.subscriptions.scholar.find(item => item.subscriptionId === 'openalex:A2');
    for (const [key, values] of Object.entries(evidence)) assert.deepEqual(second[key], values, key);
    assert.ok(data.states.p1.saved && data.states.p1.read);
    assert.equal(data.articleArchive.p1.title, 'Fieldwork 1');
    assert.equal(data.translations.p1, '保留');
  }
  check(added, expected);
  await p.getByRole('button', { name: '取消关注 Person 1', exact: true }).press('Enter');
  await until(async () => (await disk()).feed.coverage.length === 30);
  for (const result of [await disk(), await local(), await restart()]) check(result, expected.slice(1));
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.locator('.scholar-card').first().waitFor();
  assert.equal(await p.locator('.scholar-card').count(), 30);
  assert.equal(await p.getByRole('button', { name: '取消关注 First', exact: true }).count(), 1);
});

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
      await until(async () => !!(await disk()).feed).catch(async error => {
        assert.fail(JSON.stringify({
          error: error.message, calls: opts.responses,
          alerts: await p.getByRole('alert').allTextContents(),
          state: await p.locator('.sidebar-note').allTextContents(),
        }));
      });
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

test('D05 filter namesakes independently, preserve the other journal and move focus', async () => {
  const d = fixture(1, 2);
  const issues = d.subscriptions.journal;
  issues[1].followedAt = '2025-02-03T00:00:00.000Z';
  d.feed.items = issues.map((journal, index) => {
    journal.label = '同名刊物';
    const matches = [{ kind: 'journal', label: journal.label, subscriptionId: journal.issn }];
    return { ...article(index + 1), matches };
  });
  d.states.p2 = { saved: true, read: true };
  d.articleArchive.p2 = d.feed.items[1];
  d.translations.p2 = '另一刊的译文';
  const p = await open(d);
  const rows = p.locator('.subscription-group li').filter({ hasText: '同名刊物' });
  assert.equal(await rows.count(), 2);
  for (const index of [0, 1]) {
    await rows.nth(index).locator('.subscription-name').press('Enter');
    const titles = p.locator('.article-card h2');
    await titles.first().waitFor();
    assert.deepEqual(await titles.allInnerTexts(), ['Fieldwork ' + (index + 1)]);
    assert.ok((await rows.nth(index).innerText()).includes(issues[index].issn));
  }
  await rows.first().locator('.subscription-remove').press('Enter');
  await until(async () => (await disk()).feed.coverage.length > 0);
  assert.equal(await rows.count(), 1);
  assert.ok(await rows.first().locator('.subscription-name').evaluate(el => el === document.activeElement));
  for (const data of [await local(), await restart()]) {
    assert.deepEqual(data.subscriptions.journal, [issues[1]]);
    assert.deepEqual(data.feed.coverage.filter(c => c.kind === 'journal').map(c => c.subscriptionId), [issues[1].issn]);
    assert.ok(data.states.p2.saved && data.states.p2.read);
    assert.equal(data.articleArchive.p2.matches[0].subscriptionId, issues[1].issn);
    assert.equal(data.translations.p2, d.translations.p2);
  }
});

test('S01 reversed namesakes and a coauthored article use only each card’s own date and flags', async () => {
  const d = fixture(2, 1);
  const [early, late] = d.subscriptions.scholar;
  early.label = late.label = 'Same Name';
  early.institution = 'Earlier';
  late.institution = 'Later';
  late.followedAt = '2026-09-15T00:00:00.000Z';
  d.subscriptions.scholar.reverse();
  const by = s => ({ kind: 'scholar', label: 'Same Name', subscriptionId: s.subscriptionId });
  d.feed.items = [
    { ...article(1), matches: [by(early), by(late)] },
    { ...article(2), publishedAt: '2026-10-01', matches: [by(late)] },
    { ...article(3), publishedAt: '2026-01-01', publishedPrecision: 'year', matches: [by(late)] },
  ];
  const p = await open(d);
  const cards = p.locator('.scholar-card');
  for (const name of ['Earlier', 'Later']) {
    const card = cards.filter({ hasText: name });
    assert.equal(await card.getByText('1 篇关注后未读新文章').count(), 1);
  }
  await action(() => cards.filter({ hasText: 'Later' }).getByRole('button', { name: /全部标为已读/ }).click());
  const latest = await restart();
  assert.deepEqual(Object.keys(latest.states), ['p2']);
  assert.ok(latest.states.p2.read);
  assert.equal(await cards.filter({ hasText: 'Earlier' }).getByRole('button', { name: /全部标为已读/ }).count(), 1);
});

for (const evidence of ['none', 'matching author', 'conflicting author', 'another subscription']) {
  test('S01 old match with ' + evidence + ' is safely attributed or marked for review', async () => {
    const d = fixture(1), a = structuredClone(article(1));
    if (evidence === 'another subscription') a.matches[0].subscriptionId = 'openalex:A999';
    else delete a.matches[0].subscriptionId;
    if (evidence.includes('author')) a.authors[0].openAlexId = evidence === 'matching author' ? 'A1' : 'A99';
    d.feed.items = [a];
    d.states.p1 = { saved: true };
    const p = await open(d);
    const card = p.locator('.scholar-card');
    assert.equal((await card.innerText()).includes(a.title), evidence === 'matching author');
    if (evidence === 'none' || evidence === 'conflicting author') {
      assert.ok(await p.getByText(/归属待核/).first().isVisible());
    }
    await p.getByRole('button', { name: /已收藏/ }).first().click();
    assert.ok(await p.getByRole('heading', { name: a.title }).isVisible());
    assert.ok((await disk()).states.p1.saved);
  });
}

for (const conflict of [true, false]) {
  test('S01 a cached author at position 41 ' + (conflict ? 'contradicts the matched identity' : 'is an unrelated coauthor'), async () => {
    const d = fixture(1), a = structuredClone(article(1));
    d.subscriptions.scholar[0].orcid = '0000-0002-1825-0097';
    a.authors = seq(40, i => ({ name: 'Other ' + i }));
    a.authors.push({ name: 'Person 1', openAlexId: conflict ? 'A1' : 'A99', orcid: '0000-0001-5109-3700' });
    d.feed.items = [a];
    const p = await open(d);
    const card = p.locator('.scholar-card');
    assert.equal((await card.innerText()).includes(a.title), !conflict);
    assert.equal(await card.getByRole('button', { name: /全部标为已读/ }).count(), conflict ? 0 : 1);
    assert.equal((await restart()).feed.items[0].authors.length, 41);
  });
}

test('S01 an earlier feed snapshot cannot restore an old label or follow date', async () => {
  const d = fixture(1);
  d.feed.scholars = structuredClone(d.subscriptions.scholar);
  Object.assign(d.subscriptions.scholar[0], { label: 'Renamed Scholar', followedAt: '2026-08-03T00:00:00Z' });
  d.feed.items = [article(1)];
  const p = await open(d);
  const card = p.locator('.scholar-card');
  assert.equal(await card.locator('h2').innerText(), 'Renamed Scholar');
  assert.ok((await card.innerText()).includes('Fieldwork 1'));
  assert.equal(await card.getByRole('button', { name: /全部标为已读/ }).count(), 0);
});

for (const conflict of ['same homepage', 'same provider ID']) {
  test('S02 cached profile conflict via ' + conflict + ' cannot replace current identity', async () => {
    const d = fixture(1);
    const s = d.subscriptions.scholar[0];
    Object.assign(s, { label: 'Alex Lee', institutionalProfileUrl: 'https://example.invalid/people',
      orcid: conflict === 'same provider ID' ? '0000-0002-1825-0097' : undefined });
    const other = { ...s, candidateId: 'openalex:A2', subscriptionId: 'openalex:A2',
      openAlexIds: ['A2'], orcid: '0000-0001-5109-3700' };
    if (conflict === 'same provider ID') {
      other.openAlexIds = ['A1'];
      other.candidateId = other.subscriptionId = s.subscriptionId;
    }
    d.scholarProfiles[other.candidateId] = {
      candidate: other, works: [{ id: 'other', title: 'Unrelated fieldwork', year: 2026 }],
      updatedAt: new Date().toISOString(), complete: true,
    };
    const p = await open(d);
    assert.equal(await p.getByText('Unrelated fieldwork').count(), 0);
    const result = p.waitForRequest(r => r.url().includes('/api/scholar-profile?'));
    await p.getByRole('button', { name: '查看 Alex Lee 的全部发表' }).click();
    const params = new URL((await result).url()).searchParams;
    assert.equal(params.get('openAlexId'), 'A1');
    assert.equal(params.get('orcid') || undefined, s.orcid);
    await p.locator('.scholar-profile, [role="dialog"], [role="alert"]').first().waitFor();
    assert.equal(await p.getByText('Unrelated fieldwork').count(), 0);
    assert.equal((await disk()).scholarProfiles[other.candidateId].works[0].id, 'other');
  });
}

test('S02 ambiguous cached identities cannot be bridged by a shared author ID', async () => {
  const d = fixture(1), s = d.subscriptions.scholar[0];
  for (const orcid of ['0000-0002-1825-0097', '0000-0001-5109-3700']) {
    const key = 'orcid:' + orcid;
    d.scholarProfiles[key] = {
      candidate: { ...s, orcid, candidateId: key, subscriptionId: key },
      works: [{ id: key, title: 'Other work ' + orcid, year: 2026 }],
      complete: true, updatedAt: new Date().toISOString(),
    };
  }
  const p = await open(d);
  assert.equal(await p.locator('.scholar-card').getByText(/Other work/).count(), 0);
  await p.getByRole('button', { name: /查看 .* 的全部发表/ }).click();
  await p.getByText(/身份.*核对/).first().waitFor({ timeout: 3000 });
  assert.equal(await p.getByText(/Other work/).count(), 0);
  assert.deepEqual(Object.keys((await restart()).scholarProfiles).sort(), Object.keys(d.scholarProfiles).sort());
});

test('S02 an explicit second follow wins over another match for the same provider ID', async () => {
  const d = fixture(2);
  Object.assign(d.subscriptions.scholar[1], { openAlexIds: ['A1'], label: 'Second' });
  const first = d.subscriptions.scholar[0];
  d.scholarProfiles[first.subscriptionId] = {
    candidate: { ...first, candidateId: first.subscriptionId },
    works: [{ id: 'w', title: 'Shared profile', year: 2024 }],
    updatedAt: new Date().toISOString(), complete: true,
  };
  const p = await open(d);
  await p.getByRole('button', { name: '查看 Second 的全部发表' }).click();
  await action(() => p.locator('.scholar-profile-actions').getByRole('button', { name: '取消关注' }).click());
  assert.deepEqual((await restart()).subscriptions.scholar.map(s => s.subscriptionId), [first.subscriptionId]);
});

test('S02 manual profile key survives legacy normalization without a shared homepage', async () => {
  const d = fixture(1), person = d.subscriptions.scholar[0];
  Object.assign(person, { subscriptionId: 'manual:own', openAlexIds: [], trackingStatus: 'limited' });
  d.scholarProfiles[person.subscriptionId] = {
    candidate: { label: 'Former name', candidateId: person.subscriptionId, institution: 'Sample' },
    works: [{ id: 'w', title: 'Own archived work', year: 2024 }],
    updatedAt: new Date().toISOString(), complete: true,
  };
  const p = await open(d);
  assert.match(await p.locator('.scholar-card').innerText(), /Own archived work/);
});

test('S03 same-year same-title works and a long existing profile survive a new follow', async () => {
  const d = fixture(0);
  const candidate = { candidateId: 'openalex:A81', label: 'First', value: 'A81', openAlexIds: ['A81'],
    institution: 'Institute', trackingStatus: 'verified', sources: ['OpenAlex'] };
  const works = seq(1001, i => ({ id: 'W' + i, title: 'Prior ' + i, year: 2022 }));
  d.scholarProfiles[candidate.candidateId] = {
    candidate, works, updatedAt: new Date().toISOString(), complete: true,
  };
  const additions = ['a', 'b'].map(id => ({ id, title: 'Annual', doi: '10.1234/' + id, year: 2025 }));
  const p = await open(d, { searchReply: { results: [{ ...candidate, representativeWorks: additions }] } });
  await p.getByRole('button', { name: '添加关注项' }).click();
  await p.locator('.add-search input').fill('First');
  await p.locator('.scholar-result-actions .primary-button').first().click();
  await until(async () => (await disk()).feed.coverage.length > 0);
  const profiles = Object.values((await restart()).scholarProfiles);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].works.length, 1003);
  assert.deepEqual(profiles[0].works.map(w => w.id).sort(), [...works, ...additions].map(w => w.id).sort());
});

test('S02 incomplete profile refresh preserves prior evidence and does not cache a full success', async () => {
  const d = fixture(1), s = d.subscriptions.scholar[0];
  Object.assign(s, { subscriptionId: 'openalex:A123', openAlexIds: ['A123'], label: 'Alex Lee' });
  d.scholarProfiles[s.subscriptionId] = {
    candidate: { ...s, candidateId: s.subscriptionId, semanticScholarIds: ['909'] },
    works: [{ id: 'old', title: 'Field notes', year: 2023 }],
    updatedAt: '2025-01-01T00:00:00Z', complete: true,
  };
  const p = await open(d);
  await action(() => p.getByRole('button', { name: '查看 Alex Lee 的全部发表' }).click());
  const profiles = Object.values((await restart()).scholarProfiles);
  assert.equal(profiles.length, 1);
  assert.deepEqual(profiles[0].works.map(w => w.id), ['old']);
  assert.deepEqual(profiles[0].candidate.semanticScholarIds, ['909']);
  assert.equal(profiles[0].complete, false);
  assert.equal(await p.getByText('Field notes', { exact: true }).count(), 1);
});

test('S03 archived title keys stay with the original author across refresh, absence and restart', async (t) => {
  const d = fixture(0, 1);
  const item = {
    ...article(1), title: 'Notes', id: 'notes', authors: [{ name: 'Lee', openAlexId: 'A9' }],
    matches: [{ kind: 'journal', label: 'Journal 1', subscriptionId: '1000-0001' }],
  };
  d.feed.items = [item];
  d.articleArchive.notes = item;
  d.states.notes = { read: true, saved: true };
  d.translations.notes = '保留第一位作者的译文';
  const authors = ['A8', 'A9'];
  const p = await open(d);
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    if (new URL(input.url || input).hostname !== 'api.openalex.org') return original(input, init);
    return Response.json({ results: authors.map(id => ({
      title: 'Notes', publication_date: item.publishedAt,
      authorships: [{ author: { id, display_name: 'Lee' } }],
    })) });
  });
  let previous;
  for (const present of [true, false, true]) {
    authors.splice(0, authors.length, ...(!present ? ['A8'] : previous ? ['A9', 'A8'] : ['A8', 'A9']));
    await action(() => refresh(p));
    const data = await restart();
    const by = id => data.feed.items.find(a => a.authors[0].openAlexId === id);
    assert.equal(data.feed.items.length, authors.length);
    assert.equal(by('A9')?.id, present ? 'notes' : undefined);
    const otherId = by('A8').id;
    assert.notEqual(otherId, 'notes');
    if (previous) assert.equal(previous, otherId);
    previous = otherId;
    assert.ok(data.states.notes.read && data.states.notes.saved);
    assert.equal(data.translations.notes, d.translations.notes);
    assert.ok(!data.states[otherId] && !data.translations[otherId]);
    assert.equal(data.articleArchive.notes.authors[0].openAlexId, 'A9');
  }
});

test('S02 generated names are not advertised as successfully queried', async () => {
  const p = await open(fixture(0), { searchReply: {
    queryVariants: ['Li Ming', 'Ming Li', 'Li M'], attemptedQueries: ['Ming Li'], results: [],
  } });
  await p.getByRole('button', { name: '添加关注项' }).click();
  await p.locator('.add-search input').fill('Li Ming');
  const variants = p.locator('.query-variants');
  await variants.first().waitFor();
  const content = await variants.allInnerTexts();
  assert.ok(content.includes('已查询 Ming Li'), content);
  assert.ok(content.some(text => text.includes('其他写法') && text.includes('Li M')));
  assert.ok(!content.some(text => text.includes('已同时尝试')));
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

for (const earlyError of [false, true]) {
  test('D03 cancel during update ignores delayed ' + (earlyError ? 'error' : 'success'), async () => {
    const { promise, resolve } = Promise.withResolvers();
    const opts = { hold: promise, earlyError };
    try {
      const p = await open(fixture(1, 1), opts);
      await refresh(p);
      await until(() => opts.waiting);
      await p.getByRole('button', { name: '取消关注 Person 1', exact: true }).press('Enter');
      await until(async () => (await disk()).feed.coverage.length === 1);
      const latest = await disk();
      assert.equal(latest.feed.coverage[0].subscriptionId, '1000-0001');
      assert.deepEqual(latest.subscriptions.scholar, []);
      resolve();
      await until(() => opts.done);
      await delay(350);
      assert.deepEqual(await disk(), latest, 'a stale response must not save another revision');
      assert.deepEqual((await local()).subscriptions.scholar, []);
      assert.equal(await p.locator('.scholar-card').count(), 0);
      assert.equal(await p.getByText(/暂时无法更新|暂时无法读取学术数据/).count(), 0);
      assert.ok(await p.getByRole('button', { name: '检查更新' }).isEnabled());
    } finally {
      resolve();
    }
  });
}

for (const overview of [true, false]) {
  test('D03 profile request cannot reopen after switching to ' + (overview ? 'overview' : 'journals'), async () => {
    const { promise, resolve } = Promise.withResolvers();
    const opts = { holdProfile: promise };
    const d = fixture(1, 1);
    Object.assign(d.subscriptions.scholar[0], {
      label: 'Alex Lee', subscriptionId: 'openalex:A123', openAlexIds: ['A123'],
    });
    try {
      const p = await open(d, opts);
      await p.getByRole('button', { name: '查看 Alex Lee 的全部发表' }).click();
      await until(() => opts.profileStatus);
      assert.equal(opts.profileStatus, 200);
      if (overview) await p.getByRole('button', { name: '返回学者动态', exact: true }).click();
      else await journals(p);
      const heading = p.getByRole('heading', { name: overview ? '学者动态' : '期刊更新', exact: true });
      await heading.waitFor();
      resolve();
      await until(() => opts.profileDone);
      await delay(350);
      assert.ok(await heading.isVisible());
      assert.equal(await p.locator('.scholar-profile, [aria-label="正在载入学者档案"]').count(), 0);
      if (overview) assert.equal(await p.locator('.scholar-card').count(), 1);
      assert.deepEqual((await disk()).subscriptions, d.subscriptions);
      assert.equal(opts.writes || 0, 0);
    } finally {
      resolve();
    }
  });
}

test('D03 opening a profile cannot change follows or interrupt an ongoing update', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const opts = { hold: promise };
  const d = fixture(1, 1);
  Object.assign(d.subscriptions.scholar[0], {
    label: 'Alex Lee', subscriptionId: 'openalex:A123', openAlexIds: ['A123'],
  });
  try {
    const p = await open(d, opts);
    const before = (await local()).subscriptions;
    await refresh(p);
    await until(() => opts.waiting);
    await action(() => p.getByRole('button', { name: '查看 Alex Lee 的全部发表' }).click());
    assert.deepEqual((await local()).subscriptions, before);
    assert.equal(await p.locator('.refresh-button').first().isDisabled(), true);
    resolve();
    await until(async () => (await disk()).feed.coverage.length === 2);
    assert.deepEqual((await local()).subscriptions, before);
  } finally {
    resolve();
  }
});

test('D01 filter a long saved keyword group by root after reread', async () => {
  const d = fixture(1, 0, 1);
  const group = d.subscriptions.keyword[0];
  group.variants.push(...seq(28, i => 'additionalword' + i));
  const a = article(1);
  a.matches.push({ kind: 'keyword', label: group.variants.join(' / '), terms: group.variants, subscriptionId: group.root });
  d.feed.items = [a];
  const p = await open(d);
  await p.locator('.subscription-name').filter({ hasText: group.root }).press('Enter');
  await p.locator('h1').filter({ hasText: group.root }).waitFor();
  assert.deepEqual(await p.locator('.article-card h2').allInnerTexts(), ['Fieldwork 1']);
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

test('D09 pending save cannot announce success or silently abandon work on close', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const opts = { pauseSave: promise };
  try {
    const p = await open(journalData(), opts);
    await journals(p);
    await p.getByText('× 忽略', { exact: true }).first().click();
    await until(() => opts.saving);
    const announced = p.getByText('已忽略这篇文章', { exact: true });
    assert.equal(await announced.count(), 0);
    assert.ok(await p.getByText(/正在保存到当前文件夹/).isVisible());
    assert.equal(await p.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))), false);
    assert.deepEqual((await disk()).states, {});
    resolve();
    await announced.waitFor();
    assert.ok((await disk()).states.p1.ignored);
    assert.equal(await p.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))), true);
    await action(() => p.getByRole('button', { name: '撤销' }).click());
    assert.equal((await disk()).states.p1.ignored, false);
  } finally {
    resolve();
  }
});

function waitForPatch(page, field) {
  return page.waitForResponse(response => {
    const request = response.request();
    return request.url().endsWith('/api/local-data') && request.method() === 'PATCH'
      && Object.hasOwn(request.postDataJSON().patch, field);
  });
}

test('D04 tabs editing the same work keep independent flags and its archive', async () => {
  const p = await open(journalData()), q = await open(undefined, { context: p.context() });
  await journals(p);
  await journals(q);
  await action(() => p.getByText('♡ 收藏', { exact: true }).first().click());
  await action(() => q.getByText('✓ 标为已读', { exact: true }).first().click());
  for (const data of [await disk(), await local(), await restart()]) {
    assert.deepEqual(data.states.p1, { saved: true, ignored: false, read: true });
    assert.equal(data.articleArchive.p1.title, 'Fieldwork 1');
  }
  // Tab p still has the original read flag. Removing its saved flag must
  // preserve q's decision and remove the now unnecessary snapshot.
  await action(() => p.getByText('♥ 已收藏', { exact: true }).first().click());
  const after = await restart();
  assert.deepEqual(after.states.p1, { saved: false, ignored: false, read: true });
  assert.equal(after.articleArchive.p1, undefined);
});

test('D04 tabs removing different follows do not resurrect a stale list or replace its feed', async () => {
  const d = fixture(2, 1);
  const p = await open(d), q = await open(undefined, { context: p.context() });
  const remove = async (page, number) => {
    const result = waitForPatch(page, 'feed');
    await page.getByRole('button', { name: '取消关注 Person ' + number, exact: true }).press('Enter');
    return result;
  };
  assert.equal((await remove(p, 1)).status(), 200);
  const latest = await disk();
  assert.deepEqual(latest.subscriptions.scholar.map(s => s.subscriptionId), ['openalex:A2']);
  assert.equal(latest.feed.coverage.length, 2);
  const obsolete = await remove(q, 2);
  for (const after of [await disk(), await local(), await restart()]) {
    assert.deepEqual(after.subscriptions.scholar, []);
    assert.deepEqual(after.subscriptions.journal, d.subscriptions.journal);
    assert.deepEqual(after.feed, latest.feed);
  }
  assert.equal(obsolete.status(), 409);
});

test('D04 a delayed tab cannot overwrite a newer refresh of the same follows', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const opts = { hold: promise };
  try {
    const p = await open(journalData(), opts), q = await open(undefined, { context: p.context() });
    await refresh(p);
    await until(() => opts.waiting);
    await action(() => refresh(q));
    const latest = await disk();
    assert.equal(latest.feed.coverage.length, 2);
    const latePatch = waitForPatch(p, 'feed');
    resolve();
    const response = await latePatch;
    assert.deepEqual(await disk(), latest);
    assert.equal(response.status(), 409);
  } finally {
    resolve();
  }
});

test('D04 a legacy client can change the feed without advancing its timestamp', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const opts = { hold: promise };
  try {
    const p = await open(journalData(), opts);
    await refresh(p);
    await until(() => opts.waiting);
    const { feed } = await local();
    feed.items[0].title = 'Previously confirmed correction';
    await local({ patch: { feed } }, 'PATCH');
    const latest = await disk();
    const latePatch = waitForPatch(p, 'feed');
    resolve();
    assert.equal((await latePatch).status(), 409);
    assert.deepEqual(await disk(), latest);
    await p.getByRole('button', { name: '重新读取' }).waitFor();
  } finally {
    resolve();
  }
});

test('D04 D09 conflicting translation offers reread and keeps a later independent action', async () => {
  const d = journalData();
  d.feed.items[0].abstract = 'A field study.';
  const p = await open(d);
  await journals(p);
  // Existing PATCH clients can change the same translation while the page
  // remains open. The compiled translation route returns a different value.
  const winner = '先前已确认的译文';
  await local({ patch: { translations: { p1: winner } } }, 'PATCH');
  const before = await disk();
  const result = waitForPatch(p, 'translations');
  await p.getByRole('button', { name: '一键翻译中文' }).click();
  assert.equal((await result).status(), 409);
  assert.deepEqual(await disk(), before);
  await p.getByText(/未保存|尚未写入/).first().waitFor();
  const reread = p.getByRole('button', { name: /重新读取/ });
  await reread.waitFor();
  await p.getByText('✓ 标为已读', { exact: true }).last().click();
  const reloaded = p.waitForResponse(r => r.url().endsWith('/api/local-data') && r.request().method() === 'GET');
  p.once('dialog', dialog => dialog.accept());
  await reread.click();
  assert.equal((await reloaded).status(), 200);
  await journals(p);
  await p.getByText(winner, { exact: true }).waitFor();
  const final = await restart();
  assert.deepEqual(final.translations, { p1: winner });
  assert.equal(final.states.p2.read, true);
});

test('D09 failed profile cache write is visible and retriable without a follow change', async () => {
  const d = fixture(1);
  Object.assign(d.subscriptions.scholar[0], {
    label: 'Alex Lee', subscriptionId: 'openalex:A123', openAlexIds: ['A123'],
  });
  const opts = { writeError: 500 };
  const p = await open(d, opts);
  const before = await local();
  const response = waitForPatch(p, 'scholarProfiles');
  await p.getByRole('button', { name: '查看 Alex Lee 的全部发表' }).click();
  assert.equal((await response).status(), 500);
  assert.deepEqual((await disk()).scholarProfiles, {});
  await p.getByText(/未保存|尚未写入/).first().waitFor({ timeout: 3000 });
  const retry = p.getByRole('button', { name: /重试保存|重新保存/ });
  opts.writeError = false;
  await action(() => retry.click());
  await retry.waitFor({ state: 'hidden' });
  const savedProfile = await restart();
  assert.deepEqual(savedProfile.subscriptions, before.subscriptions);
  const profiles = Object.values(savedProfile.scholarProfiles);
  assert.equal(profiles.length, 1);
  assert.deepEqual(profiles[0].candidate.openAlexIds, ['A123']);
});

test('D09 retry after lost acknowledgement cannot repeat the write or erase another tab', async () => {
  const opts = { loseAck: true };
  const p = await open(journalData(), opts);
  await journals(p);
  await p.getByText('♡ 收藏', { exact: true }).first().click();
  await until(() => opts.committed);
  assert.equal(opts.committed, 200);
  assert.equal((await disk()).states.p1.saved, true);
  const retry = p.getByRole('button', { name: /重试保存|重新保存/ });
  await retry.waitFor({ timeout: 3000 });
  const q = await open(undefined, { context: p.context() });
  await journals(q);
  await action(() => q.getByText('✓ 标为已读', { exact: true }).last().click());
  const latest = await disk();
  assert.ok(latest.states.p1.saved && latest.articleArchive.p1 && latest.states.p2.read);
  const backup = await disk(primary + '.backup');
  assert.equal(backup.revision, latest.revision - 1);
  await action(() => retry.click());
  await retry.waitFor({ state: 'hidden' });
  assert.deepEqual(await disk(), latest, 'no additional revision or flag change');
  assert.deepEqual(await disk(primary + '.backup'), backup, 'no extra backup rotation');
});

test('D09 an uncertain save cannot undo a later explicit cancellation on retry', async () => {
  const opts = { loseAck: true };
  const p = await open(journalData(), opts);
  await journals(p);
  await p.getByText('♡ 收藏', { exact: true }).first().click();
  const retry = p.getByRole('button', { name: '重试保存' });
  await retry.waitFor({ timeout: 3000 });
  const q = await open(undefined, { context: p.context() });
  await journals(q);
  await action(() => q.getByText('♥ 已收藏', { exact: true }).first().click());
  const latest = await disk();
  assert.equal(latest.states.p1.saved, false);
  const response = waitForPatch(p, 'states');
  await retry.click();
  assert.equal((await response).status(), 409);
  assert.deepEqual(await disk(), latest);
  await p.getByRole('button', { name: '重新读取' }).waitFor();
});

for (const code of [403, 409]) {
  test('D09 unresolved session or recovery error ' + code + ' is not a conflicting edit', async () => {
    const opts = { writeError: code };
    const p = await open(journalData(), opts);
    await journals(p);
    const response = waitForPatch(p, 'states');
    await p.getByText('♡ 收藏', { exact: true }).first().click();
    assert.equal((await response).status(), code);
    await p.getByText(code === 403 ? /会话已失效/ : /正在迁移或等待恢复/).first().waitFor({ timeout: 2500 });
    assert.equal(await p.getByRole('button', { name: '重新读取' }).count(), 0);
    assert.deepEqual((await disk()).states, {});
    opts.writeError = false;
    await action(() => p.getByRole('button', { name: '重试保存' }).click());
    assert.ok((await disk()).states.p1.saved);
  });
}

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
  assert.deepEqual((await disk()).scholarProfiles, {});
  assert.ok(await p.getByRole('alert').filter({ hasText: /冲突|核对|矛盾/ }).first().isVisible());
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

test('D-stage reminder draft remains editable after failed save and restores keyboard focus', async () => {
  const p = await open(fixture(1));
  const trigger = p.getByRole('button', { name: '邮件提醒', exact: true });
  let attempts = 0;
  await p.route('**/api/reminders/config', route => {
    attempts++;
    return route.fulfill({ status: 500, json: { message: '合成配置写入失败' } });
  });
  await trigger.press("Enter");
  const dialog = p.getByRole("dialog", { name: "邮件提醒设置" });
  await dialog.waitFor();
  await until(() => dialog.getByLabel("小号邮箱类型").evaluate(e => e === document.activeElement));
  const recipient = dialog.getByLabel("收件邮箱（常用邮箱）");
  await recipient.fill("reader@example.invalid");
  await dialog.getByText("保存第 1 步", { exact: true }).click();
  await p.getByText("合成配置写入失败").waitFor();
  assert.equal(attempts, 1);
  assert.equal(await recipient.inputValue(), "reader@example.invalid");
  assert.equal(await dialog.getByText("发送测试邮件", { exact: true }).isDisabled(), true);
  p.once("dialog", prompt => prompt.dismiss());
  await p.keyboard.press("Escape");
  assert.ok(await dialog.isVisible());
  p.once("dialog", prompt => prompt.accept());
  await p.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await until(() => trigger.evaluate(e => e === document.activeElement));
  assert.equal(attempts, 1);
});

for (const lost of [false, true]) {
  test('Q01 burst saves preserve twelve independent articles, lost grouped ACK=' + lost, async () => {
    const d = journalData();
    d.feed.items = seq(12, i => ({ ...article(i), matches: d.feed.items[0].matches }));
    const hold = Promise.withResolvers();
    const opts = { pauseSave: hold.promise, loseGroup: lost };
    try {
      const p = await open(d, opts);
      await journals(p);
      await p.getByText('♡ 收藏', { exact: true }).evaluateAll(buttons => buttons.forEach(b => b.click()));
      await until(() => opts.saving);
      hold.resolve();
      await until(async () => Object.keys((await disk()).states).length === 12);
      if (lost) {
        assert.equal(opts.loseGroup, false, "no grouped save");
        const retry = p.getByRole('button', { name: '重试保存' });
        await retry.waitFor();
        assert.equal(opts.committed, 200);
        const revision = (await disk()).revision;
        await retry.click();
        await p.getByText('已保存到当前文件夹', { exact: true }).waitFor();
        assert.equal((await disk()).revision, revision);
      } else {
        assert.ok(opts.writes <= 3, 'backlog requests: ' + opts.writes);
      }
      const actual = await restart();
      for (const a of d.feed.items) {
        assert.equal(actual.states[a.id].saved, true);
        assert.equal(actual.articleArchive[a.id].title, a.title);
      }
    } finally {
      hold.resolve();
    }
  });
}

test('Q01 a rejected group falls back to individual saves without dropping adjacent edits', async () => {
  const d = journalData();
  d.feed.items = seq(5, i => ({ ...article(i), matches: d.feed.items[0].matches }));
  const hold = Promise.withResolvers();
  const opts = { pauseSave: hold.promise };
  let rejections = 0;
  try {
    const p = await open(d, opts);
    await journals(p);
    await p.route("**/api/local-data", route => {
      const r = route.request();
      if (r.method() === "PATCH" && Object.keys(r.postDataJSON().patch.states).length > 1) {
        rejections++;
        return route.fulfill({ status: 409, json: { code: "DATA_CONFLICT" } });
      }
      return route.fallback();
    });
    await p.getByText('♡ 收藏', { exact: true }).evaluateAll(buttons => buttons.forEach(b => b.click()));
    await until(() => opts.saving);
    hold.resolve();
    await p.getByText('已保存到当前文件夹', { exact: true }).waitFor();
    assert.ok(rejections > 0);
    const saved = await restart();
    for (const a of d.feed.items) {
      assert.equal(saved.states[a.id].saved, true);
      assert.equal(saved.articleArchive[a.id].title, a.title);
    }
  } finally {
    hold.resolve();
  }
});

test('Q02 long retry preserves a saved translation until even the last segment succeeds', async t => {
  const d = journalData();
  const abstract = seq(11, i => "Segment" + i + " " + "x".repeat(250) + ".").join(" ");
  d.feed.items[0].abstract = abstract;
  d.translations.p1 = "已有完整译文";
  const p = await open(d);
  await journals(p);
  const original = globalThis.fetch;
  let down = true, tail = 0;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const u = new URL(input.url || input);
    if (u.hostname !== "api.mymemory.translated.net") return original(input, options);
    const text = u.searchParams.get("q");
    if (text.includes("Segment11")) {
      tail++;
      if (down) return Response.json({}, { status: 429 });
    }
    return Response.json({ responseStatus: 200, responseData: { translatedText: text } });
  });
  const button = p.getByRole("button", { name: "一键翻译中文" });
  const failed = p.waitForResponse(r => r.url().endsWith("/api/translate"));
  await button.click();
  assert.equal((await failed).ok(), false);
  assert.ok(await p.getByText("已有完整译文").isVisible());
  assert.equal((await disk()).translations.p1, "已有完整译文");
  await p.getByText(/未完成翻译|翻译未完成/).first().waitFor();
  down = false;
  await action(() => button.click());
  assert.equal(tail, 2);
  assert.equal((await restart()).translations.p1, abstract);
});

test('Q03 narrow list can fold and return, with backup instructions and a real feed focus target', async () => {
  const p = await open(fixture(60, 20, 20), { width: 320 });
  const toggle = p.getByRole("button", { name: "收起关注列表" });
  assert.equal(await toggle.count(), 1);
  await toggle.press("Enter");
  assert.equal(await p.locator(".subscription-name:visible").count(), 0);
  await p.getByRole("button", { name: "展开关注列表" }).press("Space");
  assert.equal(await p.locator(".subscription-name:visible").count(), 100);
  await p.getByText("备份与恢复", { exact: true }).first().press("Enter");
  assert.ok(await p.getByText(/备份整个 data/).first().isVisible());
  await p.getByText(/跳至正文|跳到正文/).first().press("Enter");
  assert.equal(await p.evaluate(() => document.activeElement === document.querySelector(".feed")), true);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('Q03 populated health summary leaves the first scholar in reach on a short screen', async () => {
  const d = fixture(60, 20, 20);
  d.feed.coverage = d.subscriptions.scholar.map(s => ({
    kind: 'scholar', label: s.label, subscriptionId: s.subscriptionId,
    status: 'success', providers: [{ provider: 'openalex', status: 'success' }],
  }));
  const p = await open(d, { width: 320 });
  for (const width of [320, 390, 640]) {
    await p.setViewportSize({ width, height: 720 });
    const panel = p.getByRole('region', { name: '更新情况摘要' });
    assert.ok(await panel.getByText('已完成检查：60 项').isVisible());
    assert.ok(await panel.getByText('未检查：20 项').isVisible());
    const layout = await p.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      top: document.querySelector('.scholar-card').getBoundingClientRect().top + scrollY,
      home: document.querySelector('.brand').getBoundingClientRect().left,
      refresh: document.querySelector('.refresh-button').getBoundingClientRect().left,
    }));
    assert.ok(layout.top < 720 && layout.overflow <= 0 && layout.home < layout.refresh,
      JSON.stringify({ width, ...layout }));
  }
});

test('Q03 mobile backup guidance has a visible disk save confirmation', async () => {
  const p = await open(journalData(), { width: 320 });
  await journals(p);
  await action(() => p.getByText('♡ 收藏', { exact: true }).first().click());
  assert.ok((await disk()).states.p1.saved);
  assert.ok(await p.getByText('已保存到当前文件夹', { exact: true }).isVisible());
});

test('Q03 slow reminder checks show a non-interactive pending state', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const opts = { slowStatus: promise, width: 320 };
  try {
    const p = await open(fixture(1), opts);
    await until(() => opts.checking);
    const button = p.locator('button[title*="设置每日"]');
    assert.equal(await button.count(), 1);
    assert.ok(await button.isVisible() && await button.isDisabled());
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    resolve();
    await p.getByRole('button', { name: '邮件提醒', exact: true }).waitFor();
    assert.ok(await button.isEnabled());
  } finally {
    resolve();
  }
});

for (const kind of ["flag", "identifiers", "variants"]) {
  test("D08 nested browser import retains the original invalid " + kind, async () => {
    const d = fixture(0);
    d.revision = 0;
    const legacy = fixture(1, 1, 1).subscriptions;
    const legacyFlags = { p1: { saved: kind === "flag" ? "false" : true } };
    if (kind === "identifiers") legacy.scholar[0].openAlexIds = "A1";
    if (kind === "variants") legacy.keyword[0].variants = "fieldwork";
    const opts = { legacy, legacyFlags };
    const p = await open(d, opts);
    assert.equal(opts.writes || 0, 0);
    assert.deepEqual(await disk(), d);
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem(
      "anthropology-canteen.article-state.v1"))), legacyFlags);
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem(
      "anthropology-canteen.subscriptions.v1"))), legacy);
    assert.ok(await p.getByText(/未能完整读取旧版浏览器资料/).first().isVisible());
  });
}

test("D02 nested invalid 200 response cannot unlock editing before a clean reread", async () => {
  const d = fixture(2);
  const opts = {
    slow: Promise.resolve(), readError: 200, readBody: { ...d, states: { p1: { read: "false" } } },
  };
  const p = await open(d, opts);
  const retry = p.getByRole("button", { name: /重新读取|重试读取/ });
  await until(async () => await retry.isVisible() || await p.locator(".scholar-card").first().isVisible());
  assert.equal(await p.locator(".scholar-card").count(), 0);
  assert.equal(opts.writes || 0, 0);
  assert.deepEqual(await disk(), d);
  await retry.click();
  await p.locator(".scholar-card").first().waitFor();
  assert.equal(await p.locator(".scholar-card").count(), 2);
});
