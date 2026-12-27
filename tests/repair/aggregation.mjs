import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import { feed, finish, fixture, request } from "../../docs/audits/r1-2026-12-19/repro/audit-base.mjs";

after(finish);
await (await request("/")).text();
const first = "0000-0002-1825-0097";
const second = "0000-0001-5109-3700";

function sources(t, { alex = [], crossref = [], semantic = [] }) {
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input.url || input);
    if (url.hostname === "api.openalex.org") return Response.json({ results: alex });
    if (url.hostname === "api.crossref.org") return Response.json({ message: { items: crossref } });
    if (url.hostname === "api.semanticscholar.org") return Response.json({ data: semantic });
    throw Error("Unexpected provider");
  });
}

const paper = (n, date = "2026-01-01") => ({
  id: "W" + n, title: "Observation " + n, doi: "10.1234/p" + n, publication_date: date,
});
const author = (id, orcid, display_name = "Person 1") => ({ author: { id, orcid, display_name } });

test("S02 fallback cannot attach works using a shared DOI or affiliation without a stable identity", async (t) => {
  const { subscriptions } = fixture(1);
  Object.assign(subscriptions.scholar[0], {
    openAlexIds: [], subscriptionId: "manual:one", trackingStatus: "limited",
    verifiedWorkDois: ["10.1234/joint"],
  });
  sources(t, { crossref: [{
    DOI: "10.1234/joint", title: ["Joint paper"], published: { "date-parts": [[2026]] },
    author: [{ name: "Person 1", ORCID: second, affiliation: [{ name: "Sample University" }] }],
  }] });
  const result = await feed(subscriptions);
  assert.equal(result.http, 200);
  assert.deepEqual(result.items, []);
  assert.equal(result.coverage[0].status, "partial");
  assert.match(result.warnings.join(" "), /身份/);
});

test("S02 a matching ORCID is valid evidence after a name change", async (t) => {
  const { subscriptions } = fixture(1);
  Object.assign(subscriptions.scholar[0], { openAlexIds: [], subscriptionId: "orcid:" + first, orcid: first });
  sources(t, { crossref: [{
    DOI: "10.1234/renamed", title: ["New paper"], published: { "date-parts": [[2026]] },
    author: [{ name: "Changed Name", ORCID: "https://orcid.org/" + first }],
  }] });
  const result = await feed(subscriptions);
  assert.equal(result.coverage[0].status, "success");
  assert.equal(result.items[0].matches[0].subscriptionId, "orcid:" + first);
});

test("S02 provider-bound lookup skips explicit conflicts, keeps verified works and unrelated coauthors", async (t) => {
  const { subscriptions } = fixture(1);
  Object.assign(subscriptions.scholar[0], { orcid: first, semanticScholarIds: ["11"] });
  sources(t, { alex: [
    { ...paper(1), authorships: [author("A1", second)] },
    { ...paper(2), authorships: [author("A2", second)] },
    { ...paper(3), authorships: [author("A1", first), author("A2", second)] },
    { ...paper(4), authorships: [author("A1", "")] },
  ], semantic: [
    { paperId: "ss5", title: "Different author", year: 2026, authors: [{ name: "Person 1", authorId: "77" }] },
    { paperId: "ss6", title: "Conflict", year: 2026, authors: [
      { name: "Person 1", authorId: "11", externalIds: { ORCID: second } },
    ] },
    { paperId: "ss7", title: "Renamed", year: 2026, authors: [{ name: "New Name", authorId: "11" }] },
  ] });
  const result = await feed(subscriptions);
  assert.deepEqual(result.items.map((a) => a.id).sort(), ["10.1234/p3", "10.1234/p4", "ss7"]);
  assert.equal(result.coverage[0].status, "partial");
  assert.match(result.warnings.join(" "), /身份/);
});

for (const reversed of [true, false]) {
  test("S03 a conflicting exact date uses the earlier date in either order " + reversed, async (t) => {
    const rows = [paper(1, "2026-12-31"), paper(1, "2026-02-03")];
    sources(t, { alex: reversed ? rows.reverse() : rows });
    const result = await feed(fixture(1).subscriptions);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].publishedAt, "2026-02-03");
    assert.equal(result.items[0].publishedPrecision, "day");
    assert.match(result.warnings.join(" "), /日期/);
  });
}

test("S03 same DOI from several routes combines metadata, IDs and all subscriptions", async (t) => {
  const { subscriptions } = fixture(1, 1, 1);
  sources(t, {
    alex: [{
      ...paper(8, "2026"), authorships: [author("A1", first)],
      keywords: [{ display_name: "OpenAlex keyword" }],
    }],
    crossref: [{
      DOI: "https://doi.org/10.1234/P8", title: ["Observation 8"], published: { "date-parts": [[2026, 1, 1]] },
      publisher: "Example Press", "container-title": ["Journal 1"], abstract: "More context.",
      author: [{ name: "Person 1", ORCID: first }, { name: "Person 2", ORCID: second }],
      subject: ["fieldword1"],
    }],
  });
  const result = await feed(subscriptions);
  assert.equal(result.items.length, 1);
  const [article] = result.items;
  assert.equal(article.id, "10.1234/p8");
  assert.equal(article.publishedAt, "2026-01-01");
  assert.equal(article.publishedPrecision, "day");
  assert.ok(!result.warnings.some((warning) => /日期/.test(warning)));
  assert.equal(article.publisher, "Example Press");
  assert.equal(article.abstract, "More context.");
  assert.deepEqual(article.authors.map((a) => [a.openAlexId, a.orcid]), [["A1", first], [undefined, second]]);
  assert.deepEqual(new Set(article.matches.map((m) => m.subscriptionId)), new Set(["openalex:A1", "1000-0001", "fieldword1"]));
});

test("S03 two distinct DOI records cannot be bridged through an undated identifier or a shared title", async (t) => {
  const records = [paper(21), paper(22), paper(23)];
  delete records[2].doi;
  for (const record of records) {
    record.title = "Editorial";
    record.authorships = [author("A1", first)];
  }
  sources(t, { alex: records });
  const result = await feed(fixture(1).subscriptions);
  assert.deepEqual(result.items.map((a) => a.id).sort(), ["10.1234/p21", "10.1234/p22", "W23"]);
});

test("S03 different stable IDs prevent namesake no-DOI editorials collapsing together", async (t) => {
  sources(t, { alex: ["A24", "A25"].map((id, index) => ({
    id: "W" + index, title: "Editorial", publication_year: 2026,
    authorships: [author(id, index ? first : second)],
  })) });
  const result = await feed(fixture(0, 1).subscriptions);
  assert.deepEqual(result.items.map((a) => a.id).sort(), ["W0", "W1"]);
});

test("S03 same listed author enriched by ORCID keeps both provider identifiers", async (t) => {
  const { subscriptions } = fixture(1);
  subscriptions.scholar[0].semanticScholarIds = ["42"];
  sources(t, {
    alex: [{ ...paper(9), authorships: [author("A1", first)] }],
    semantic: [{
      paperId: "ss9", title: "Observation 9", year: 2026, externalIds: { DOI: "10.1234/p9" },
      authors: [{ name: "Person 1", authorId: "42", externalIds: { ORCID: first } }],
    }],
  });
  const result = await feed(subscriptions);
  assert.deepEqual(result.items[0].authors, [
    { name: "Person 1", openAlexId: "A1", semanticScholarId: "42", orcid: first },
  ]);
});

test("A4 keyword control distinguishes standalone Chinese terms and continuous characters", async (t) => {
  const { subscriptions } = fixture(1);
  subscriptions.keyword = [{ root: "民族志", variants: ["民族志"] }];
  sources(t, { alex: [
    { ...paper(51), title: "当代民族志研究" },
    { ...paper(52), title: "民族志：当代研究" },
  ] });
  const result = await feed(subscriptions);
  const marked = result.items.filter(a => a.matches.some(m => m.kind === "keyword"));
  assert.deepEqual(marked.map(a => a.id), ["10.1234/p52"]);
});

test("S03 duplicate records do not fuse contradictory ORCIDs on a shared provider ID", async (t) => {
  sources(t, { alex: [
    { ...paper(15), authorships: [author("A1", first)] },
    { ...paper(15), authorships: [author("A1", second)] },
  ] });
  const result = await feed(fixture(0, 1).subscriptions);
  assert.equal(result.items.length, 1);
  assert.deepEqual(new Set(result.items[0].authors.map(a => a.orcid)), new Set([first, second]));
});

test("S03 a repeated author without IDs cannot erase a second same-name byline", async (t) => {
  const row = { ...paper(16), authorships: [author(undefined, undefined), author(undefined, undefined)] };
  sources(t, { alex: [row, row] });
  const result = await feed(fixture(0, 1).subscriptions);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].authors.length, 2);
});

test("S02 a missing author display name cannot hide an explicit identity contradiction", async (t) => {
  const { subscriptions } = fixture(1);
  Object.assign(subscriptions.scholar[0], { orcid: first, semanticScholarIds: ["11"] });
  sources(t, {
    alex: [{ ...paper(13), authorships: [{ author: { id: "A1", orcid: second } }] }],
    semantic: [{
      paperId: "ss14", title: "A conflict", year: 2026,
      authors: [{ authorId: "11", externalIds: { ORCID: second } }],
    }],
  });
  const result = await feed(subscriptions);
  assert.equal(result.http, 200);
  assert.deepEqual(result.items, []);
  assert.equal(result.coverage[0].status, "partial");
});

test("S03 identifier-free records sharing a title keep distinct, order-independent action keys", async (t) => {
  const alex = ["Chen", "Lin"].map((display_name) => ({
    title: "Field notes", publication_year: 2026, authorships: [{ author: { display_name } }],
  }));
  alex.push({ title: "Other notes", publication_year: 2026 });
  sources(t, { alex });
  const result = await feed(fixture(1).subscriptions);
  assert.equal(result.items.length, 3);
  assert.equal(new Set(result.items.map(row => row.id)).size, 3);
  const keys = list => list.map(row => [row.authors[0]?.name, row.id]);
  assert.ok(result.items.every(row => /^fallback:v1:[0-9a-f]{64}$/.test(row.id)));
  alex.reverse();
  const repeated = await feed(fixture(1).subscriptions);
  assert.deepEqual(keys(repeated.items), keys(result.items));
});

test("S03 a later namesake, changed year or missing byline cannot inherit another work's saved key", async (t) => {
  const sample = { title: "Notes", publication_year: 2026 };
  const rows = [
    { ...sample, authorships: [author("A1", first)] },
    { ...sample, authorships: [author("A2", second)] },
    { ...sample, authorships: [author("A1", first)], publication_year: 2025 },
    sample,
  ];
  const alex = [];
  sources(t, { alex });
  const { subscriptions } = fixture(0, 1);
  const lookup = async (...records) => {
    alex.splice(0, alex.length, ...records);
    return (await feed(subscriptions)).items;
  };
  const single = [];
  for (const row of rows) single.push(...await lookup(row));
  assert.equal(new Set(single.map(row => row.id)).size, 4);
  const all = await lookup(...rows);
  assert.deepEqual(all.map(row => row.id).sort(), single.map(row => row.id).sort());

  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "./publication-date" && context.parentURL?.endsWith("/article-merge.ts")) {
        return next("./publication-date.ts", context);
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { reuseArchivedArticleIds } = await import("../../app/lib/article-merge.ts");
  const old = { ...single[0], id: "notes" };
  const archive = { notes: old };
  const keyed = reuseArchivedArticleIds(single, archive);
  assert.equal(keyed[0].id, old.id);
  assert.deepEqual(keyed.slice(1), single.slice(1));
  assert.equal(single[0].id.startsWith("fallback:"), true);
  assert.deepEqual(reuseArchivedArticleIds(single, {}), single);
  assert.deepEqual(reuseArchivedArticleIds(single, { ...archive, [single[0].id]: single[0] }), single);
  const stable = [{ ...single[0], id: "W15" }];
  assert.deepEqual(reuseArchivedArticleIds(stable, archive), stable);
  const contradiction = { ...old, authors: [{ ...old.authors[0], openAlexId: "A99" }] };
  assert.deepEqual(reuseArchivedArticleIds(single, { notes: contradiction }), single);
  assert.deepEqual(reuseArchivedArticleIds(await lookup(rows[1]), archive), [single[1]]);
  assert.equal(reuseArchivedArticleIds(await lookup(rows[0]), archive)[0].id, old.id);
});

function semanticPerson() {
  const { subscriptions } = fixture(1);
  Object.assign(subscriptions.scholar[0], {
    subscriptionId: "semantic:11", openAlexIds: [], semanticScholarIds: ["11"], orcid: first,
  });
  return subscriptions;
}

test("S02 Semantic author queries request and check ORCID arrays, including unnamed records", async (t) => {
  let detailed = false;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input.url || input);
    assert.equal(url.hostname, "api.semanticscholar.org");
    detailed = url.searchParams.get("fields").split(",").includes("authors.externalIds");
    const data = [[first, first], [second], [first, second], undefined].map((ORCID, index) => ({
      title: "Study " + index, year: 2026, paperId: "ss" + index,
      authors: [
        { authorId: "11", name: index === 1 ? undefined : "Person 1", externalIds: detailed ? { ORCID } : undefined },
        { authorId: "77", name: "Coauthor", externalIds: detailed ? { ORCID: [second] } : undefined },
      ],
    }));
    return Response.json({ data });
  });
  const result = await feed(semanticPerson());
  assert.equal(detailed, true);
  assert.equal(result.coverage[0].status, "partial");
  assert.deepEqual(result.items.map(a => a.id).sort(), ["ss0", "ss3"]);
  const good = result.items.find(a => a.id === "ss0");
  assert.deepEqual(good.authors.map(a => a.orcid), [first, second]);
});

test("S02 Semantic field rejection falls back to basic author IDs without losing the work", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input.url || input);
    const fields = url.searchParams.get("fields").split(",");
    requests.push(fields);
    if (fields.includes("authors.externalIds")) return Response.json({}, { status: 400 });
    return Response.json({ data: [{
      title: "On migration", year: 2026, paperId: "ss20", authors: [{ authorId: "11", name: "Person 1" }],
    }] });
  });
  const result = await feed(semanticPerson());
  assert.equal(requests.length, 2);
  assert.ok(requests[1].includes("authors"));
  assert.equal(result.coverage[0].status, "success");
  assert.deepEqual(result.items.map(a => a.id), ["ss20"]);
});

for (const scenario of ["one ID", "several IDs", "separate providers"]) {
  test("S02 conflicting ORCIDs on " + scenario + " cannot establish a new subscription identity", async (t) => {
    const { subscriptions } = fixture(1, 1);
    const scholar = subscriptions.scholar[0];
    const alex = [{ ...paper(41), authorships: [author("A1", first)] }];
    const semantic = [];
    if (scenario === "separate providers") {
      scholar.semanticScholarIds.push("11");
      semantic.push({
        title: "Other work", year: 2026, paperId: "ss42",
        authors: [{ authorId: "11", name: "Person 1", externalIds: { ORCID: [second] } }],
      });
    } else {
      if (scenario === "several IDs") scholar.openAlexIds.push("A2");
      alex.push({ ...paper(42), authorships: [author(scholar.openAlexIds.at(-1), second)] });
    }
    sources(t, { alex, semantic });
    const result = await feed(subscriptions);
    const coverage = result.coverage.find(c => c.kind === "scholar");
    assert.equal(coverage.status, "partial");
    assert.match(result.warnings.join(" "), /身份/);
    assert.deepEqual(result.scholars[0].openAlexIds, scholar.openAlexIds);
    assert.equal(result.scholars[0].orcid, undefined);
    assert.equal(result.items.length, alex.length);
    assert.ok(result.items.every(item => item.matches.every(m => m.kind === "journal")));
  });
}

test("S02 unrelated coauthor ORCIDs do not conflict with the subscribed author", async (t) => {
  const { subscriptions } = fixture(1);
  sources(t, { alex: [
    { ...paper(61), authorships: [author("A1", first), author("A2", second)] },
    { ...paper(62), authorships: [author("A1", first)] },
  ] });
  const result = await feed(subscriptions);
  assert.equal(result.coverage[0].status, "success");
  assert.equal(result.items.length, 2);
  assert.equal(result.items.find(a => a.id === "10.1234/p61").authors.length, 2);
});
