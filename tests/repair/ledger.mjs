import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  emptyReminderState,
  readReminderState,
  reminderStateFile,
  sanitizeArticle,
  writeReminderState,
} from "../../reminder-utils.mjs";
import { reconcileReminderState } from "../../reminder-worker.mjs";

const first = "2026-05-01T08:00:00.000Z";
const next = "2026-05-02T08:00:00.000Z";
const author = { label: "Alex Lee", subscriptionId: "openalex:A1", followedAt: first };
const other = { ...author, subscriptionId: "openalex:A2" };
const journal = { label: "Field Notes", issn: "1234-5678", followedAt: next };
const keyword = { root: "fieldwork", variants: ["fieldwork"] };
const scholarMatch = { kind: "scholar", label: author.label, subscriptionId: author.subscriptionId };
const journalMatch = { kind: "journal", label: journal.label, subscriptionId: journal.issn };
const keywordMatch = { kind: "keyword", label: keyword.root, subscriptionId: keyword.root };
const subscriptions = { scholar: [author], journal: [], keyword: [] };
const work = {
  id: "W1", title: "Fieldwork", publishedAt: "2024-11-01",
  authors: [{ name: "Alex Lee" }], matches: [scholarMatch],
};
const success = { ...scholarMatch, status: "success" };
const scope = "scholar:openalex:A1";

function reconcile(state, items, { subs = subscriptions, coverage = [success], at = next, ...fields } = {}) {
  return reconcileReminderState(state, subs, { source: "live", items, coverage, ...fields }, at);
}

function established(items = []) {
  const state = emptyReminderState();
  assert.deepEqual(reconcile(state, items, { at: first }), []);
  assert.equal(state.baselines[scope].ready, true);
  return state;
}

for (const [condition, feed] of [
  ["missing coverage", { coverage: [] }],
  ["a different subscription with the same name", { coverage: [{ ...success, subscriptionId: other.subscriptionId }] }],
  ["partial provider results", { coverage: [{ ...success, status: "partial" }] }],
  ["failure", { coverage: [{ ...success, status: "failed" }] }],
  ["fallback", { source: "fallback" }],
  ["history only", { historyScholar: author.subscriptionId }],
]) {
  test(`R01: ${condition} cannot establish a baseline or leak old works on retry`, () => {
    const state = emptyReminderState();
    assert.deepEqual(reconcile(state, [], { ...feed, at: first }), []);
    assert.notEqual(state.baselines[scope]?.ready, true);
    assert.equal(state.baselineComplete, false);
    assert.deepEqual(reconcile(state, [work]), []);
    assert.equal(state.baselineComplete, true);
    assert.equal(state.baselines[scope].itemKeys.length, 1);
  });
}

test("R01: keep the original baseline while a concurrent addition awaits its first check", () => {
  const state = established([work]);
  const previous = structuredClone(state.baselines[scope]);
  const subs = { ...subscriptions, scholar: [author, other], keyword: [keyword] };
  const late = { ...work, id: "W2", title: "Late fieldwork", matches: [scholarMatch, keywordMatch] };
  const pending = reconcile(state, [work, late], { subs });
  assert.deepEqual(state.baselines[scope], previous);
  assert.notEqual(state.baselines["scholar:openalex:A2"]?.ready, true);
  assert.equal(state.baselineComplete, false);
  assert.deepEqual(pending.map(({ article }) => article.id), ["W2"]);
  reconcile(state, [], { subs, coverage: [success, { ...success, subscriptionId: other.subscriptionId }] });
  assert.equal(state.baselines["scholar:openalex:A2"].ready, true);
  assert.equal(state.baselineComplete, true, "keywords do not need independent provider searches");
});

test("R01: an initial collection larger than the page limit is retained across retries", () => {
  const items = Array.from({ length: 151 }, (_, i) => ({ ...work, id: `W${i}`, doi: `10.1000/${i}` }));
  const state = established(items);
  assert.equal(state.baselines[scope].itemKeys.length, items.length);
  assert.deepEqual(reconcile(state, items.slice(120)), []);
});

test("R02: same title and year distinguish first authors, including string snapshots and repeat sources", () => {
  const state = established([work]);
  const different = { ...work, id: "W2", authors: [{ name: "Other Author" }] };
  const duplicate = { ...different, id: "source-two", authors: ["Other Author"] };
  const pending = reconcile(state, [work, different, duplicate]);
  assert.deepEqual(pending.map(({ article }) => article.id), ["W2"]);
  assert.equal(Object.keys(state.items).length, 2);
});

test("R02: old authorless keys preserve delivery, without swallowing a different author's work", async (t) => {
  const root = await ledgerDirectory(t);
  const state = established();
  // r1 hashed an empty first-author component after converting names to strings.
  const oldKey = "hash:" + createHash("sha256").update("fieldwork|2024|").digest("hex");
  state.items[oldKey] = { firstSeenAt: first, baseline: false, sentAt: first, article: sanitizeArticle(work) };
  await writeReminderState(root, state);
  const loaded = await readReminderState(root);
  assert.deepEqual(reconcile(loaded, [{ ...work, id: "alternate-source" }]), []);
  const different = { ...work, id: "W2", authors: ["Second Author"] };
  const pending = reconcile(loaded, [different, work]);
  assert.deepEqual(pending.map(({ article }) => article.id), ["W2"]);
  await writeReminderState(root, loaded);
  const reread = await readReminderState(root);
  assert.ok(Object.values(reread.items).some((item) => item.article?.id === work.id && item.sentAt === first));
  assert.deepEqual(reconcile(reread, [work, different]).map(({ article }) => article.id), ["W2"]);
});

test("R02: a new journal cannot silence a late-indexed work for a previously checked scholar", () => {
  const state = established();
  const subs = { ...subscriptions, journal: [journal] };
  const coverage = [success, { ...journalMatch, status: "success" }];
  const both = { ...work, doi: "10.1000/shared", matches: [scholarMatch, journalMatch] };
  const journalOnly = { ...work, doi: "10.1000/archive", matches: [journalMatch] };
  for (let attempt = 0; attempt < 2; attempt++) {
    const pending = reconcile(state, [both, journalOnly], { subs, coverage });
    assert.deepEqual(pending.map(({ key }) => key), ["doi:10.1000/shared"]);
  }
});

test("R02: keep an unsent work for any remaining source, never for a keyword alone", () => {
  const state = emptyReminderState();
  const subs = { ...subscriptions, journal: [journal], keyword: [keyword] };
  const coverage = [success, { ...journalMatch, status: "success" }];
  reconcile(state, [], { subs, coverage, at: first });
  const both = { ...work, doi: "10.1000/shared", matches: [scholarMatch, journalMatch, keywordMatch] };
  const pending = reconcile(state, [both, { ...both, doi: "https://doi.org/10.1000/SHARED" }], { subs, coverage });
  assert.equal(pending.length, 1);
  const remaining = { ...subs, scholar: [] };
  assert.equal(reconcile(state, [], { subs: remaining, coverage: coverage.slice(1) }).length, 1);
  assert.deepEqual(reconcile(state, [], { subs: { ...remaining, journal: [] }, coverage: [] }), []);
  assert.equal(state.items[pending[0].key].sentAt, "", "cancellation is not delivery");
});

async function ledgerDirectory(t) {
  const root = await mkdtemp(join(tmpdir(), "canteen-ledger-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "data"));
  return root;
}

for (const [kind, primary, backup] of [
  ["broken JSON", "{", "]"],
  ["malformed collections", '{"version":2,"items":[],"baselines":{}}', "null"],
  ["only a corrupt backup", undefined, "{"],
]) {
  test(`R03: ${kind} stops reconciliation and preserves both originals on repeated reads`, async (t) => {
    const root = await ledgerDirectory(t);
    const file = reminderStateFile(root);
    if (primary !== undefined) await writeFile(file, primary);
    await writeFile(`${file}.backup`, backup);
    await assert.rejects(readReminderState(root));
    await assert.rejects(readReminderState(root));
    if (primary === undefined) await assert.rejects(readFile(file), { code: "ENOENT" });
    else assert.equal(await readFile(file, "utf8"), primary);
    assert.equal(await readFile(`${file}.backup`, "utf8"), backup);
  });
}

test("R03: first use is empty, a valid backup retains pending and sent records", async (t) => {
  const root = await ledgerDirectory(t);
  assert.deepEqual(await readReminderState(root), emptyReminderState());
  const file = reminderStateFile(root);
  const previous = established([{ ...work, doi: "10.1000/old" }]);
  const [pending] = reconcile(previous, [{ ...work, doi: "10.1000/late" }]);
  previous.pendingDigest = { digestId: "pending-test", itemKeys: [pending.key], createdAt: next };
  await writeFile(`${file}.backup`, JSON.stringify(previous));
  await writeFile(file, "{");
  const recovered = await readReminderState(root);
  assert.equal(recovered.items["doi:10.1000/old"].sentAt, first);
  assert.deepEqual(recovered.pendingDigest, previous.pendingDigest);
  assert.deepEqual(reconcile(recovered, []).map(({ key }) => key), [pending.key]);
});

test("R02 refollow only resets the changed scope after a successful check", () => {
  const s = established();
  const old = reconcile(s, [work])[0].key;
  const at = "2026-06-03T00:00:00.000Z";
  const subs = { ...subscriptions, scholar: [{ ...author, followedAt: at }] };
  assert.deepEqual(reconcile(s, [work], { subs, at, coverage: [] }), []);
  assert.equal(s.baselineComplete, false);
  assert.deepEqual(reconcile(s, [work], { subs, at }), []);
  assert.equal(s.baselines[scope].followedAt, at);
  assert.equal(s.items[old].sentAt, "");
  assert.equal(reconcile(s, [{ ...work, id: "W2", title: "Delayed" }], { subs, at }).length, 1);
});

test("R02 repeat sightings refresh the eligible source of an unsent record", () => {
  const state = established();
  const subs = { ...subscriptions, journal: [journal] };
  const coverage = [success, { ...journalMatch, status: "success" }];
  reconcile(state, [], { subs, coverage });
  const [pending] = reconcile(state, [work], { subs, coverage });
  reconcile(state, [{ ...work, matches: [journalMatch] }], { subs, coverage });
  const remaining = { ...subs, scholar: [] };
  assert.deepEqual(reconcile(state, [], { subs: remaining, coverage: coverage.slice(1) }).map(v => v.key), [pending.key]);
  assert.deepEqual(reconcile(state, [], { subs: { ...remaining, journal: [] }, coverage: [] }), []);
});

for (const [kind, changes] of [
  ["future", { version: 3 }], ["corrupt item", { items: { "doi:a": false } }],
  ["lost scope keys", { baselines: { "journal:1234-5678": { itemKeys: {}, ready: true } } }],
  ["broken pending digest", { pendingDigest: { digestId: "x", itemKeys: "xx" } }],
  ["unusable sent timestamp", { items: { "doi:a": { sentAt: true } } }],
  ["corrupt pending article", { items: { "doi:a": { article: { matches: "x" }, sentAt: "" } } }],
]) {
  test("R03 invalid reminder record preserves " + kind + " through import and read", async (t) => {
    const root = await ledgerDirectory(t);
    const file = reminderStateFile(root);
    const bytes = JSON.stringify({ ...emptyReminderState(), ...changes });
    await writeFile(file, bytes);
    const main = join(root, "data", "anthropology-canteen-data.json");
    await writeFile(main, JSON.stringify({ version: 8, subscriptions: { scholar: [], journal: [], keyword: [] }, states: {} }));
    const { importPortableData } = await import("../../packaging/shared/import-data.mjs");
    const targetRoot = join(root, "extracted");
    await assert.rejects(importPortableData({ source: main, targetRoot }));
    await assert.rejects(readReminderState(root));
    await assert.rejects(writeReminderState(root, emptyReminderState()));
    assert.equal(await readFile(file, "utf8"), bytes);
    await assert.rejects(readFile(reminderStateFile(targetRoot)), { code: "ENOENT" });
  });
}

test("R03 only backup is restored byte-for-byte and stale writes cannot erase delivery", async (t) => {
  const root = await ledgerDirectory(t);
  const file = reminderStateFile(root);
  const state = established();
  const [item] = reconcile(state, [work]);
  const bytes = JSON.stringify({ ...state, version: 1 });
  await writeFile(file + ".backup", bytes);
  const firstRead = await readReminderState(root);
  const old = await readReminderState(root);
  assert.equal(await readFile(file, "utf8"), bytes);
  assert.equal(firstRead.version, 2);
  firstRead.items[item.key].sentAt = next;
  await writeReminderState(root, firstRead);
  await assert.rejects(writeReminderState(root, old));
  assert.equal((await readReminderState(root)).items[item.key].sentAt, next);
});

test("R02 a temporarily failed older source still owns late indexing after a new source was baselined", () => {
  const state = established();
  const subs = { ...subscriptions, journal: [journal] };
  const j = { ...journalMatch, status: "success" };
  const same = { ...work, doi: "10.1234/late", matches: [journalMatch] };
  assert.deepEqual(reconcile(state, [same], { subs, coverage: [j, { ...success, status: "failed" }] }), []);
  const pending = reconcile(state, [{ ...same, matches: [journalMatch, scholarMatch] }], { subs, coverage: [success, j] });
  assert.deepEqual(pending.map(item => item.key), ["doi:10.1234/late"]);
  state.items[pending[0].key].sentAt = next;
  assert.deepEqual(reconcile(state, [{ ...same, matches: [scholarMatch] }], { subs, coverage: [success, j] }), []);
});

test("R02 S01 digest separates equal labels and counts each followed coauthor once", async () => {
  const { renderDigest } = await import("../../reminder-mail.mjs");
  const scholar = id => ({ kind: "scholar", label: "Alex Lee", subscriptionId: "openalex:A" + id });
  const journal = id => ({ kind: "journal", label: "Review", subscriptionId: "0000-000" + id });
  const item = (title, ...matches) => ({ title, matches, authors: ["Alex"], publishedAt: "2025-01-01" });
  const digest = renderDigest({ items: [
    item("First work", scholar(1)), item("Second work", scholar(2)),
    item("Journal one", journal(1)), item("Journal two", journal(2)),
  ] });
  assert.match(digest.subject, /2 位学者有 4 项/);
  assert.equal(digest.text.match(/学者：Alex Lee/g)?.length, 2);
  assert.equal(digest.html.match(/<h2>期刊：Review/g)?.length, 2);
  const shared = renderDigest({ items: [item("Shared work", scholar(1), scholar(2), scholar(1))] });
  assert.match(shared.subject, /2 位学者有 1 项/);
  assert.equal(shared.text.match(/Shared work/g)?.length, 1);
  assert.equal(shared.html.match(/Shared work/g)?.length, 1);
});

test("R02 digest of a pending work only cites subscriptions still followed and retains ledger evidence", () => {
  const state = established();
  const subs = { ...subscriptions, journal: [journal], keyword: [keyword] };
  const coverage = [success, { ...journalMatch, status: "success" }];
  reconcile(state, [], { subs, coverage });
  const [item] = reconcile(state, [{ ...work, matches: [scholarMatch, journalMatch, keywordMatch] }], { subs, coverage });
  const [remaining] = reconcile(state, [], {
    subs: { ...subs, scholar: [], keyword: [] }, coverage: coverage.slice(1),
  });
  assert.deepEqual(remaining.article.matches.map(m => m.subscriptionId), [journal.issn]);
  assert.equal(state.items[item.key].article.matches.length, 3);
  assert.equal(state.items[item.key].sentAt, "");
});
