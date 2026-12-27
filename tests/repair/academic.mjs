import assert from "node:assert/strict";
import test, { after } from "node:test";
import {
  article, disk, feed, finish, fixture, local, match, request, seq, utils,
} from "../../docs/audits/r1-2026-12-19/repro/audit-base.mjs";

// The fixture calls the actual compiled routes on a loopback server with a new
// data folder. Only the outbound providers are replaced. No network fallback.
after(finish);
// Vinext installs its fetch wrapper on the first rendered request. Start it
// against the offline fixture before installing the per-test provider trace.
await (await request("/")).text();
const first = "0000-0002-1825-0097";
const second = "0000-0001-5109-3700";
const json = (value, status = 200) => Response.json(value, { status });
const denied = () => json({}, 429);

function providers(t, respond) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input.url || input);
    calls.push(url);
    return respond(url);
  });
  return calls;
}

async function query(path, params) {
  const response = await request(path + "?" + new URLSearchParams(params));
  return { status: response.status, ...await response.json() };
}

const journal = (q) => query("/api/search", { kind: "journal", q });
const scholar = (q, extra) => query("/api/search", { kind: "scholar", q, ...extra });
const profile = (openAlexId) => query("/api/scholar-profile", {
  openAlexId, name: "Alex Lee", orcid: first,
});

function crossrefWork(given, doi, orcid) {
  return {
    DOI: doi, title: ["Anthropology " + doi], published: { "date-parts": [[2025]] },
    subject: ["Anthropology"],
    author: [
      { given, family: "Lin", ORCID: orcid, affiliation: [{ name: "Sample University" }] },
      { given: "Shared", family: "Coauthor" },
    ],
  };
}

test("S02 a conflicting ORCID cannot be rescued by the first raw OpenAlex record", async (t) => {
  const calls = providers(t, (url) => url.pathname === "/authors/A123"
    ? json({ id: "A123", display_name: "Alex Lee", orcid: second })
    : json({ results: [] }));
  const result = await profile("A123");
  assert.ok(calls.some((url) => url.pathname === "/authors/A123"));
  assert.equal(result.needsConfirmation, true);
  assert.equal(result.candidate, null);
  assert.ok(result.warnings?.length);
});

test("S02 compatible stable IDs still retrieve the author's works", async (t) => {
  providers(t, (url) => url.pathname === "/authors/A124"
    ? json({ id: "A124", display_name: "Alex Lee", orcid: "https://orcid.org/" + first })
    : json({ results: [{ id: "W8", title: "Fieldwork", publication_year: 2026 }] }));
  const result = await profile("A124");
  assert.equal(result.needsConfirmation, false);
  assert.equal(result.candidate.orcid, first);
  assert.deepEqual(result.candidate.openAlexIds, ["A124"]);
  assert.equal(result.works[0].title, "Fieldwork");
});

test("S02 rate-limited author search keeps distinct ORCIDs separate even with a weak bridge", async (t) => {
  const works = [
    crossrefWork("Alex", "10.1234/one", first),
    crossrefWork("Alex", "10.1234/unknown"),
    crossrefWork("Alex", "10.1234/two", second),
  ];
  providers(t, (url) => url.hostname === "api.crossref.org"
    ? json({ message: { items: works } }) : denied());
  const result = await scholar("Alex Lin", { topic: "Anthropology", institution: "Sample University" });
  for (const [orcid, doi] of [[first, "10.1234/one"], [second, "10.1234/two"]]) {
    const candidate = result.results.find((item) => item.orcid === orcid);
    assert.ok(candidate, "each known author must remain selectable");
    assert.deepEqual(candidate.verifiedWorkDois, [doi]);
    assert.deepEqual(candidate.representativeWorks.map((work) => work.doi), [doi]);
  }
});

test("S02 name, institution, subject and coauthor cannot merge two unanchored candidates", async (t) => {
  const works = ["a", "b"].map((id) => crossrefWork("Casey", "10.1234/" + id));
  providers(t, (url) => url.hostname === "api.crossref.org"
    ? json({ message: { items: works } }) : denied());
  const { results } = await scholar("Casey Lin", { topic: "Anthropology" });
  assert.equal(new Set(results.map((item) => item.candidateId)).size, 2);
  for (const person of results) {
    assert.equal(person.trackingStatus, "limited");
    assert.equal(person.representativeWorks.length, 1);
  }
});

test("S02 Semantic Scholar supplementation rejects an explicit Crossref conflict", async (t) => {
  providers(t, (url) => url.hostname === "api.crossref.org"
    ? json({ message: { items: [crossrefWork("Sam", "10.1234/unrelated", second)] } })
    : json({ data: [{ authorId: "55", name: "Sam Lin", paperCount: 15,
        externalIds: { ORCID: first }, affiliations: ["Sample University"] }] }));
  const { results } = await scholar("Sam Lin");
  const person = results.find((item) => item.orcid === first);
  assert.ok(person);
  assert.ok(!person.verifiedWorkDois.includes("10.1234/unrelated"));
  assert.ok(!person.representativeWorks.some((work) => work.doi === "10.1234/unrelated"));
});

test("S02 feed does not assign a namesake's paper by affiliation or a conflicting shared DOI", async (t) => {
  const { subscriptions } = fixture(1);
  Object.assign(subscriptions.scholar[0], {
    label: "River Lin", openAlexIds: [], orcid: first, institutions: ["Sample University"],
    verifiedWorkDois: ["10.1234/conflict"], subscriptionId: "orcid:" + first,
  });
  providers(t, () => json({ message: { items: [
    crossrefWork("River", "10.1234/confirmed", first),
    crossrefWork("River", "10.1234/conflict", second),
    crossrefWork("River", "10.1234/unknown"),
  ] } }));
  const result = await feed(subscriptions);
  assert.equal(result.http, 200);
  assert.deepEqual(result.items.map((work) => work.doi), ["10.1234/confirmed"]);
});

for (const precise of ["openalex", "semantic"]) {
  test("S03 merging the same DOI keeps date precision and metadata from " + precise, async (t) => {
    const { subscriptions } = fixture(1);
    subscriptions.scholar[0].semanticScholarIds = ["12"];
    providers(t, (url) => url.hostname === "api.openalex.org"
      ? json({ results: [{ id: "W7", title: "Method", doi: "https://doi.org/10.1234/DATE",
          publication_year: 2026, publication_date: precise === "openalex" ? "2026-10-01" : undefined }] })
      : json({ data: [{ paperId: "ss7", title: "Method", externalIds: { DOI: "10.1234/date" },
          year: 2026, publicationDate: precise === "semantic" ? "2026-10-01" : undefined,
          abstract: "Only this source has the abstract." }] }));
    const result = await feed(subscriptions);
    assert.equal(result.coverage[0].providers.length, 2);
    assert.equal(result.coverage[0].status, "success");
    assert.equal(result.items.length, 1);
    const work = result.items[0];
    assert.equal(work.id, "10.1234/date");
    assert.equal(work.publishedAt, "2026-10-01");
    assert.equal(work.publishedPrecision, "day");
    assert.equal(work.abstract, "Only this source has the abstract.");
  });
}

test("S03 equal titles without a DOI stay distinct for different first authors", async (t) => {
  providers(t, () => json({ results: ["Lee", "Lin"].map((name, i) => ({
    id: "W" + i, title: "Editorial", publication_year: 2026,
    authorships: [{ author: { display_name: name } }],
  })) }));
  const result = await feed(fixture(1).subscriptions);
  assert.deepEqual(result.items.map((work) => work.authors[0].name).sort(), ["Lee", "Lin"]);
});

const many = { ...article(1), matches: seq(22, (i) => ({
  ...match, subscriptionId: "openalex:A" + i, label: "Person " + i,
})) };

test("S03 22 matches survive a local file round trip with saved state and translation", async () => {
  const data = fixture(22);
  data.feed.items = [many];
  data.states[many.id] = { saved: true, read: false, ignored: false };
  data.translations[many.id] = "完整译文";
  await local(data);
  const reread = await local();
  for (const saved of [await disk(), reread]) {
    assert.deepEqual(saved.feed.items[0].matches, many.matches);
    assert.deepEqual(saved.articleArchive[many.id].matches, many.matches);
    assert.equal(saved.states[many.id].saved, true);
    assert.equal(saved.translations[many.id], "完整译文");
  }
});

test("S03 reminder sanitation preserves 35 terms for every match", () => {
  const terms = seq(35, i => "term" + i);
  const saved = utils.sanitizeArticle({ ...many, matches: [{ kind: "keyword", label: "long", subscriptionId: "long", terms }] });
  assert.deepEqual(saved.matches[0].terms, terms);
});

test("S03 reminder sanitation preserves every matching subscription", () => {
  const ids = (work) => work.matches.map((entry) => entry.subscriptionId);
  assert.deepEqual(ids(utils.sanitizeArticle(many)), ids(many));
});

function remoteJournal(url) {
  return url.hostname === "api.openalex.org"
    ? json({ results: [{ display_name: url.searchParams.get("search"), issn_l: "1222-3333" }] })
    : json({ message: { items: [] } });
}

for (const pair of [["民族志甲刊", "地方研究乙刊"], ["Series 甲", "Series 乙"]]) {
  test("S04 journal cache distinguishes " + pair.join(" and ") + " and reuses exact successes", async (t) => {
    const calls = providers(t, remoteJournal);
    for (const q of pair) {
      assert.equal((await journal(q)).results[0].label, q);
      const before = calls.length;
      assert.equal((await journal(q)).results[0].label, q);
      assert.equal(calls.length, before);
    }
  });
}

test("S04 local journal aliases bypass providers, accented names and ISSNs keep the right record", async (t) => {
  const calls = providers(t, (url) => url.hostname === "api.openalex.org"
    ? json({ results: [] })
    : json({ message: { items: [{ title: "Revue Écho", ISSN: ["2049-9988"] }] } }));
  assert.equal((await journal("aa journal")).results[0].value, "0002-7294");
  assert.equal(calls.length, 0);
  for (const q of ["Revue Écho", "2049-9988"]) {
    const result = await journal(q);
    assert.equal(result.results[0].label, "Revue Écho");
    assert.equal(result.results[0].value, "2049-9988");
  }
});

test("S04 a genuine empty response is not an outage", async (t) => {
  providers(t, () => json({ results: [], message: { items: [] } }));
  const result = await journal("No Such Synthetic Review");
  assert.equal(result.status, 200);
  assert.deepEqual(result.results, []);
  assert.equal(result.warnings?.length || 0, 0);
});

test("S04 an outage does not cache a negative result and retry succeeds", async (t) => {
  let down = true;
  const calls = providers(t, (url) => {
    if (!down) return remoteJournal(url);
    if (url.hostname === "api.crossref.org") throw new DOMException("offline", "TimeoutError");
    return denied();
  });
  const q = "Transient Synthetic Review";
  const failure = await journal(q);
  const before = calls.length;
  down = false;
  const retry = await journal(q);
  assert.ok(calls.length > before);
  assert.equal(retry.results[0].label, q);
  assert.ok(failure.status >= 500 || failure.warnings?.length);
});

test("S04 retain a successful provider, disclose partial failure, retry the failed source", async (t) => {
  let down = true;
  providers(t, (url) => url.hostname === "api.openalex.org" ? remoteJournal(url)
    : down ? denied() : json({ message: { items: [{ title: "Recovered", ISSN: ["2050-999X"] }] } }));
  const q = "Synthetic Partial Review";
  const partial = await journal(q);
  assert.equal(partial.results[0].label, q);
  down = false;
  const retry = await journal(q);
  assert.ok(retry.results.some((item) => item.value === "2050-999X"));
  assert.ok(partial.warnings?.length);
});

function echo(url) {
  return json({ responseData: { translatedText: url.searchParams.get("q") }, responseStatus: 200 });
}

const translate = (text) => request("/api/translate", "POST", { text });
for (const [name, text] of [
  ["eleven sentences", seq(11, (i) => "part" + i + " " + "x".repeat(240) + ".").join(" ")],
  ["one long bilingual sentence", "田野 fieldwork ".repeat(410) + "结尾"],
]) {
  test("Q02 " + name + " cannot silently lose the end", async (t) => {
    providers(t, echo);
    const response = await translate(text);
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.translation.replaceAll(/\s/g, ""), text.replaceAll(/\s/g, ""));
  });
}

test("Q02 provider failure midway cannot masquerade as a complete translation, retry is complete", async (t) => {
  let down = true;
  providers(t, (url) => down && url.searchParams.get("q").includes("LastPart") ? denied() : echo(url));
  const text = "x".repeat(449) + ". LastPart.";
  const failed = await translate(text);
  assert.equal(failed.ok, false);
  assert.ok(!(await failed.json()).translation);
  down = false;
  assert.equal((await (await translate(text)).json()).translation, text);
});

test("Q02 UTF-8 segments never break a code point or exceed the outbound part budget", async t => {
  const parts = providers(t, echo);
  const text = "x".repeat(449) + "𠮷" + "文".repeat(1200) + " ending";
  const response = await translate(text);
  assert.ok(response.ok);
  assert.equal((await response.json()).translation, text);
  for (const u of parts) assert.ok(Buffer.byteLength(u.searchParams.get("q")) <= 450);
});

test("Q02 a translation that cannot fit the existing local format is not reported as saved", async t => {
  providers(t, () => json({ responseData: { translatedText: "译".repeat(12001) }, responseStatus: 200 }));
  const response = await translate("Short");
  assert.equal(response.ok, false);
  const failure = await response.json();
  assert.ok(!failure.translation);
  assert.match(failure.message, /过长|太长/);
});

test("Q02 oversized input is rejected before contacting the provider", async t => {
  const parts = providers(t, echo);
  const response = await translate("W".repeat(12001));
  assert.equal(response.ok, false);
  assert.equal(parts.length, 0);
});
