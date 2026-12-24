import assert from "node:assert/strict";
import test, { after } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  api, request, local, feed, finish, fixture, iso, reconcile, seq, utils,
} from "../../docs/audits/r1-2026-12-19/repro/audit-base.mjs";

after(finish);
// Vinext installs its fetch wrapper on the first rendered request. Start it
// against the offline fixture before installing the per-test provider trace.
await (await request("/")).text();

const alex = "api.openalex.org";
const crossref = "api.crossref.org";
const semantic = "api.semanticscholar.org";
const authorId = (url) => /authorships\.author\.id:(A\d+)/.exec(url.searchParams.get("filter"))?.[1];
const journalId = (url) => /source\.issn:([\dX-]+)/i.exec(url.searchParams.get("filter"))?.[1];
const limited = () => Response.json({}, { status: 429, headers: { "Retry-After": "0" } });
const empty = () => Response.json({ results: [], data: [], message: { items: [] } });

// Calls into the real feed use the fixture's loopback client. This replacement
// only sees the compiled provider requests and never forwards one to the web.
function observe(t, respond = empty) {
  const trace = { calls: [], active: 0, peak: 0 };
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input.url || input);
    trace.calls.push(url);
    trace.peak = Math.max(trace.peak, ++trace.active);
    try {
      await delay(1);
      return await respond(url, options);
    } finally {
      --trace.active;
    }
  });
  return trace;
}

function withWorks(url, count = 1) {
  const id = authorId(url);
  if (!id || url.hostname !== alex) return empty();
  return Response.json({ results: seq(count, (i) => ({
    id: "W" + id.slice(1) + "0" + i,
    doi: "https://doi.org/10.1234/" + id + "." + i,
    title: "Method " + id + " " + i + " fieldword30 fieldword31",
    publication_date: "2026-05-01",
    authorships: [{ author: { id, display_name: "Person " + id.slice(1) } }],
  })) });
}

function sameIds(actual, expected) {
  assert.equal(actual.length, expected.length);
  assert.deepEqual([...actual].sort(), [...expected].sort());
}

for (const n of [10, 30, 31, 60, 100, 300]) {
  test("D01/R01 every one of " + n + " saved scholars is actually queried and reported", async (t) => {
    const { subscriptions } = fixture(n);
    const expected = subscriptions.scholar.map((item) => item.subscriptionId);
    const trace = observe(t);
    const result = await feed(subscriptions);
    assert.equal(result.http, 200);
    assert.equal(result.scholars.length, n);
    assert.deepEqual(result.scholars.map((item) => item.subscriptionId), expected);
    assert.deepEqual(result.scholars.map((item) => item.followedAt), subscriptions.scholar.map((item) => item.followedAt));
    sameIds(trace.calls.map(authorId), subscriptions.scholar.map((item) => item.openAlexIds[0]));
    sameIds(result.coverage.map((row) => row.subscriptionId), expected);
    for (const row of result.coverage) {
      assert.equal(row.kind, "scholar");
      assert.equal(row.status, "success");
      assert.deepEqual(row.providers, [{ provider: "openalex", status: "success" }]);
    }
    assert.ok(trace.peak <= 8, "concurrency must not scale with the number of subscriptions");
  });
}

test("D01 rich identity fields survive the route intact without querying isolated IDs", async (t) => {
  const { subscriptions } = fixture(1);
  const person = subscriptions.scholar[0];
  const evidence = {
    aliases: seq(17, (i) => "Alias " + i),
    quarantinedOpenAlexIds: seq(41, (i) => "A9" + i),
    quarantinedSemanticScholarIds: seq(41, (i) => "8" + i),
    identityNeedsReview: true,
    verifiedWorkDois: seq(121, (i) => "10.1234/known." + i),
    institutions: [person.institution, ...seq(13, (i) => "Institution " + i)],
    institutionalEvidence: seq(13, (i) => "Detail " + i),
    mergeEvidence: seq(21, (i) => "Source " + i),
    profileUrls: seq(13, (i) => "https://example.invalid/" + i),
    researchAreas: seq(9, (i) => "Field " + i),
    sources: seq(9, (i) => "Index " + i),
  };
  Object.assign(person, evidence);
  const trace = observe(t);
  const result = await feed(subscriptions);
  assert.equal(result.http, 200);
  assert.equal(trace.calls.length, 1);
  assert.equal(trace.calls[0].searchParams.get("filter"), "authorships.author.id:A1");
  for (const [key, expected] of Object.entries(evidence)) {
    assert.deepEqual(result.scholars[0][key], expected, key);
  }
});

test("D01/R01 25 journals and their providers are checked, 31 keywords only annotate works", async (t) => {
  const { subscriptions } = fixture(1, 25, 31);
  const trace = observe(t, (url) => withWorks(url));
  const result = await feed(subscriptions);
  const issns = subscriptions.journal.map(({ issn }) => issn);
  assert.equal(result.http, 200);
  sameIds(trace.calls.map(journalId).filter(Boolean), issns);
  sameIds(trace.calls.filter((url) => url.hostname === crossref).map((url) => url.pathname.split("/")[2]), issns);
  assert.equal(trace.calls.length, 51);
  assert.ok(trace.peak <= 8);
  const journals = result.coverage.filter((row) => row.kind === "journal");
  sameIds(journals.map((row) => row.subscriptionId), issns);
  for (const row of journals) {
    assert.equal(row.status, "success");
    sameIds(row.providers.map(({ provider }) => provider), ["openalex", "crossref"]);
  }
  assert.equal(result.coverage.length, 26);
  assert.equal(result.items.length, 1);
  const keywords = result.items[0].matches.filter((item) => item.kind === "keyword");
  for (const root of ["fieldword30", "fieldword31"]) {
    assert.ok(keywords.some((item) => item.subscriptionId === root), root);
  }
});

test("D01/R01 history by tail ID queries one person, keeping the rest of the list intact", async (t) => {
  const { subscriptions } = fixture(60, 25, 31);
  const tail = subscriptions.scholar.at(-1);
  subscriptions.scholar[0].label = tail.label;
  const trace = observe(t, (url) => withWorks(url));
  const result = await feed(subscriptions, tail.subscriptionId);
  assert.equal(result.http, 200);
  assert.deepEqual(trace.calls.map(authorId), ["A60"]);
  assert.equal(result.historyScholar, tail.subscriptionId);
  assert.deepEqual(result.coverage.map((entry) => entry.subscriptionId), [tail.subscriptionId]);
  assert.deepEqual(result.scholars.map((entry) => entry.subscriptionId),
    subscriptions.scholar.map((entry) => entry.subscriptionId));
  assert.equal(result.items[0].matches[0].subscriptionId, tail.subscriptionId);
});

test("D01/R01 invalid subscriptions cannot silently disappear into a successful check", async (t) => {
  const { subscriptions } = fixture(2);
  subscriptions.scholar.push({ subscriptionId: "bad", label: "" });
  subscriptions.journal.push({ label: "Missing ISSN", issn: "" });
  const trace = observe(t);
  const result = await feed(subscriptions);
  assert.ok(result.http >= 400 || result.warnings?.length);
  assert.ok(!result.coverage?.some((row) => row.subscriptionId === "bad" && row.status === "success"));
  assert.ok(trace.calls.every((url) => ["A1", "A2"].includes(authorId(url))));
});

test("R01 unknown history is not a silent successful empty check", async (t) => {
  const trace = observe(t);
  const result = await feed(fixture(3).subscriptions, "openalex:A404");
  assert.ok(result.http >= 400 || result.warnings?.length);
  assert.equal(trace.calls.length, 0);
  assert.ok(!result.coverage?.some((row) => row.status === "success"));
});

test("R01 429 recovers under a bounded retry budget without duplicating successful work", async (t) => {
  const { subscriptions } = fixture(2);
  let attempts = 0;
  const trace = observe(t, (url) => authorId(url) === "A2" && ++attempts === 1 ? limited() : withWorks(url));
  const result = await feed(subscriptions);
  assert.equal(result.http, 200);
  assert.equal(attempts, 2);
  assert.equal(trace.calls.length, 3);
  assert.equal(result.items.length, 2);
  assert.equal(result.coverage.length, 2);
  assert.ok(result.coverage.every((entry) => entry.status === "success"));
});

test("R01 persistent throttling and timeouts remain bounded and fully failed", async (t) => {
  const { subscriptions } = fixture(0, 1);
  const trace = observe(t, (url) => {
    if (url.hostname === alex) return limited();
    throw new DOMException("offline", "TimeoutError");
  });
  const result = await feed(subscriptions);
  assert.equal(result.http, 503);
  assert.equal(result.source, "fallback");
  assert.equal(result.coverage[0].status, "failed");
  assert.equal(result.coverage[0].providers.length, 2);
  assert.ok(result.coverage[0].providers.every((provider) => provider.status === "failed"));
  const retries = trace.calls.filter((url) => url.hostname === alex).length;
  assert.ok(retries >= 2 && retries <= 3);
  assert.ok(trace.calls.length <= 6);
});

test("R01 partial and failed tail checks never become first baselines", async (t) => {
  const { subscriptions } = fixture(32);
  subscriptions.scholar[30].semanticScholarIds = ["31"];
  observe(t, (url) => {
    if (url.hostname === semantic) return limited();
    if (authorId(url) === "A32") throw new DOMException("offline", "TimeoutError");
    return withWorks(url);
  });
  const result = await feed(subscriptions);
  assert.equal(result.http, 200);
  assert.ok(result.warnings.length);
  assert.equal(result.coverage.length, 32);
  const tail = result.coverage.find((item) => item.subscriptionId === "openalex:A31");
  assert.equal(tail.status, "partial");
  assert.deepEqual(tail.providers, [
    { provider: "openalex", status: "success" },
    { provider: "semanticScholar", status: "failed" },
  ]);
  assert.equal(result.coverage.find((item) => item.subscriptionId === "openalex:A32").status, "failed");
  assert.ok(result.items.some((work) => work.matches.some((entry) => entry.subscriptionId === "openalex:A31")));
  const state = utils.emptyReminderState();
  assert.deepEqual(reconcile(state, subscriptions, result, iso), []);
  assert.equal(state.baselines["scholar:openalex:A30"].ready, true);
  assert.notEqual(state.baselines["scholar:openalex:A31"]?.ready, true);
  assert.notEqual(state.baselines["scholar:openalex:A32"]?.ready, true);
  assert.equal(state.baselineComplete, false);
});

test("R01 reminder checks do not reuse an earlier empty overview", async (t) => {
  const { subscriptions } = fixture(16);
  let warmup = true;
  const trace = observe(t, (url) => warmup ? empty() : withWorks(url, 10));
  const initial = await feed(subscriptions);
  assert.equal(initial.items.length, 0);
  const before = trace.calls.length;
  warmup = false;
  const result = await api.fetchFeedForReminder(subscriptions);
  sameIds(trace.calls.slice(before).map(authorId), subscriptions.scholar.map((item) => item.openAlexIds[0]));
  assert.equal(result.items.length, 160);
});

test("R01 actual reminder queries and ledger retain every result beyond 120", async (t) => {
  const { subscriptions } = fixture(16);
  // Fresh keys keep this assertion independent of the preceding cache test.
  for (const [index, person] of subscriptions.scholar.entries()) {
    person.openAlexIds = ["A" + (501 + index)];
    person.subscriptionId = "openalex:" + person.openAlexIds[0];
  }
  observe(t, (url) => withWorks(url, 10));
  const result = await api.fetchFeedForReminder(subscriptions);
  assert.equal(result.items.length, 160);
  assert.equal(new Set(result.items.map((item) => item.doi)).size, 160);
  assert.equal(result.coverage.length, 16);
  const state = utils.emptyReminderState();
  assert.deepEqual(reconcile(state, subscriptions, result, iso), []);
  assert.equal(state.baselineComplete, true);
  assert.equal(Object.keys(state.items).length, 160);
  for (const item of subscriptions.scholar) {
    assert.equal(state.baselines["scholar:" + item.subscriptionId].itemKeys.length, 10);
  }
  assert.deepEqual(reconcile(state, subscriptions, result, iso), []);
});

for (const failLast of [false, true]) {
  test("D01 one scholar with 34 IDs, partial failure=" + failLast, async (t) => {
    const { subscriptions } = fixture(1);
    const person = subscriptions.scholar[0];
    person.openAlexIds = seq(31, i => "A" + i);
    person.semanticScholarIds = ["901", "902", "903"];
    const trace = observe(t, url => failLast && authorId(url) === "A31" ? limited() : withWorks(url));
    const result = await feed(subscriptions);
    assert.equal(result.http, 200);
    sameIds([...new Set(trace.calls.map(authorId).filter(Boolean))], person.openAlexIds);
    sameIds(trace.calls.filter(url => url.hostname === semantic).map(url => url.pathname.split("/").at(-2)),
      person.semanticScholarIds);
    assert.ok(trace.peak <= 8);
    assert.deepEqual(result.scholars[0].openAlexIds, person.openAlexIds);
    assert.deepEqual(result.scholars[0].semanticScholarIds, person.semanticScholarIds);
    assert.equal(result.items.length, failLast ? 30 : 31);
    assert.equal(result.coverage.length, 1);
    assert.equal(result.coverage[0].status, failLast ? "partial" : "success");
  });
}

test("D01 a saved keyword keeps a matching variant past ten", async (t) => {
  const { subscriptions } = fixture(1, 0, 1);
  const group = subscriptions.keyword[0];
  group.variants = [...seq(14, i => "family" + i), "fieldword31"];
  const data = await local({ patch: { subscriptions } }, "PATCH");
  const stored = (await local()).subscriptions;
  assert.ok(data.subscriptions.keyword[0].variants.includes("fieldword31"));
  assert.ok(stored.keyword[0].variants.includes("fieldword31"));
  observe(t, url => withWorks(url));
  const result = await feed(stored);
  assert.ok(result.items[0].matches.some(item => item.kind === "keyword" && item.subscriptionId === group.root));
  await local({ patch: { feed: result } }, "PATCH");
  const storedMatch = (await local()).feed.items[0].matches.find(item => item.kind === "keyword");
  assert.ok(storedMatch.terms.includes("fieldword31"));
});

test("D01 concurrent page checks share the process concurrency limit", async (t) => {
  const trace = observe(t, async () => { await delay(90); return empty(); });
  const requests = [1, 2, 3].map(i => {
    const { subscriptions } = fixture(0, 6);
    subscriptions.journal.forEach(j => { j.issn = i + j.issn.slice(1); });
    return feed(subscriptions);
  });
  const results = await Promise.all(requests);
  assert.ok(results.every(r => r.coverage.length === 6 && r.coverage.every(row => row.status === "success")));
  assert.ok(trace.peak <= 8, "combined concurrent lookups: " + trace.peak);
});

test("R01 long Retry-After leaves later queries unchecked and keeps their identities", async (t) => {
  const { subscriptions } = fixture(40);
  const trace = observe(t, () => Response.json({}, { status: 429, headers: { "Retry-After": "120" } }));
  const result = await feed(subscriptions);
  assert.equal(result.http, 503);
  assert.equal(result.scholars.length, 40);
  assert.ok(trace.calls.length > 0 && trace.calls.length <= 4);
  assert.equal(result.coverage.length, trace.calls.length);
  assert.ok(result.coverage.every(entry => entry.status === "failed"));
  assert.match(result.warnings.join(" "), /未检查/);
});
