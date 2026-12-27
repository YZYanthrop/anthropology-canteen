import assert from "node:assert/strict";
import test from "node:test";

// Exercise the same TypeScript identity functions used by the app, with no
// compiled-server cache shared between the independent provider scenarios.
async function scenario(t, provider, openAlex = false) {
  const calls = [];
  const old = process.env;
  process.env = { ...old, OPENALEX_API_KEY: openAlex ? "synthetic" : "", SEMANTIC_SCHOLAR_API_KEY: "" };
  t.after(() => { process.env = old; });
  t.mock.method(globalThis, "fetch", async input => {
    const url = new URL(input.url || input);
    calls.push(url);
    const result = await provider(url);
    return result instanceof Response ? result : Response.json(result);
  });
  const api = await import("../../app/lib/scholar-search.ts?scenario=" + encodeURIComponent(t.name));
  return { api, calls };
}

const one = "0000-0002-1825-0097";
const two = "0000-0001-5109-3700";
const name = "Alex Lee";
const shared = "10.5555/shared";
const denied = () => Response.json({}, { status: 503 });

test("S02 search distinguishes generated spellings from actual provider queries", async (t) => {
  const { api, calls } = await scenario(t, () => ({ data: [{ authorId: "42", name: "Yu Qiu" }] }));
  const result = await api.searchScholars({ query: "邱昱" });
  const actual = calls.map(url => url.searchParams.get("query"));
  assert.ok(result.queryVariants.includes("Yu Qiu") && result.queryVariants.includes("Qiu Yu"));
  assert.ok(actual.length);
  assert.deepEqual(result.attemptedQueries, actual);
});

test("S02 manual homepage is not a shared anchor or a verified score boost", async (t) => {
  const { api, calls } = await scenario(t, () => ({
    data: ["1","2"].map(authorId => ({ authorId, name, affiliations: ["Sample University"] })),
  }));
  const result = await api.searchScholars({ query: name, homepage: "https://example.invalid/person" });
  assert.equal(result.results.length, 2);
  assert.ok(calls.every(url => url.hostname !== "example.invalid"));
  for (const candidate of result.results) {
    assert.ok(!candidate.institutionalProfileUrl);
    assert.ok(!candidate.scoreReasons.some(reason => reason.includes("主页已核验")));
  }
});

test("S02 shared DOI cannot merge namesake authors or bridge conflicting ORCIDs", async (t) => {
  const { api } = await scenario(t, url => {
    if (url.hostname === "api.crossref.org") return { message: {
      DOI: shared, title: ["Field research"], author: [one, two].map(ORCID => ({ given: "Alex", family: "Lee", ORCID })),
    } };
    if (url.hostname === "api.semanticscholar.org") return {
      title: "Field research", externalIds: { DOI: shared }, authors: [{ name, authorId: "99" }],
    };
    return denied();
  });
  const result = await api.searchScholars({ mode: "work", query: shared });
  assert.equal(result.results.length, 3);
  assert.equal(result.results.filter(c => c.orcid).length, 2);
  assert.ok(result.results.every(c => !c.orcid || !c.semanticScholarIds.length));
});

test("S02 same paper, unanchored namesakes remain separate authors", async (t) => {
  const { api } = await scenario(t, url => url.hostname === "api.crossref.org" ? { message: {
    DOI: shared, title: ["Field research"], author: ["A", "B"].map(institute => ({
      given: "Alex", family: "Lee", affiliation: [{ name: institute }],
    })),
  } } : denied());
  const { results } = await api.searchScholars({ mode: "work", query: shared });
  assert.equal(new Set(results.map(c => c.candidateId)).size, 2);
  assert.ok(results.every(c => c.trackingStatus === "limited"));
});

test("S02 matching institution and subject alone cannot supplement a stable profile", async (t) => {
  const { api } = await scenario(t, url => url.hostname === "api.crossref.org" ? { message: { items: [{
    DOI: shared, title: ["Anthropology"], author: [{
      given: "Alex", family: "Lee", affiliation: [{ name: "Sample University" }],
    }],
  }] } } : { data: [{ authorId: "42", name, paperCount: 10, affiliations: ["Sample University"] }] });
  const { results } = await api.searchScholars({ query: name });
  const candidate = results.find(c => c.semanticScholarIds.includes("42"));
  assert.ok(candidate);
  assert.deepEqual(candidate.verifiedWorkDois, []);
  assert.deepEqual(candidate.representativeWorks, []);
});

for (const [scenarioName, data, returned] of [
  ["different OpenAlex ID", { openAlexIds: ["A1"] }, { id: "A8", display_name: name }],
  ["different Semantic ID", { semanticScholarIds: ["10"] }, { authorId: "15", name }],
  ["contradictory profile name", { openAlexIds: ["A1"] }, { id: "A1", display_name: "Morgan Doe" }],
  ["contradictory saved ORCID", { openAlexIds: ["A1"], orcid: one }, { id: "A1", display_name: name, orcid: two }],
  ["conflicting linked IDs", { openAlexIds: ["A1", "A2"] }, { results: [
    { id: "A1", display_name: name, orcid: one }, { id: "A2", display_name: name, orcid: two },
  ] }],
]) {
  test("S02 no fallback to a " + scenarioName, async (t) => {
    const { api, calls } = await scenario(t, url => /works|papers/.test(url.pathname) ? {} : returned);
    const result = await api.getScholarProfile({ ...data, name });
    assert.equal(result.needsConfirmation, true);
    assert.equal(result.candidate, null);
    assert.ok(result.warnings.length);
    assert.deepEqual(result.works, []);
    assert.ok(!calls.some(url => /works|papers/.test(url.pathname)));
  });
}

test("S02 cross-provider ORCID conflict requires confirmation even if OpenAlex succeeded", async (t) => {
  const { api } = await scenario(t, url => {
    if (url.pathname === "/authors/A1") return { id: "A1", display_name: name, orcid: one };
    if (url.pathname.endsWith("/author/10")) return { authorId: "10", name, externalIds: { ORCID: two } };
    return { results: [], data: [] };
  });
  const result = await api.getScholarProfile({ openAlexIds: ["A1"], semanticScholarIds: ["10"], name });
  assert.equal(result.candidate, null);
  assert.equal(result.needsConfirmation, true);
  assert.ok(result.warnings.length);
});

test("S02 saved ID may retrieve records when metadata is unavailable, but cannot infer a new ID", async (t) => {
  const { api, calls } = await scenario(t, url => url.pathname === "/authors/A1" ? denied() : {
    results: [{ title: "A study", id: "W1" }],
  });
  const result = await api.getScholarProfile({ openAlexIds: ["A1"], name });
  assert.deepEqual(result.candidate.openAlexIds, ["A1"]);
  assert.equal(result.works[0].title, "A study");
  assert.ok(calls.some(url => url.searchParams.get("filter") === "authorships.author.id:A1"));
});

test("S02 a shared source ID cannot bridge incompatible ORCIDs in either order", async (t) => {
  const { api } = await scenario(t, () => ({ data: [{ authorId: "42", name }] }));
  const seed = (await api.searchScholars({ query: name })).results[0];
  const records = [one, undefined, two].map((orcid, i) => ({
    ...seed, candidateId: "s" + i, orcid, externalIds: { orcid, semanticScholar: "42" },
  }));
  for (const order of [records, [...records].reverse()]) {
    const candidates = api.consolidateScholarCandidates(order);
    assert.equal(candidates.length, 3);
    assert.ok(candidates.every(c => c.mergedRecordCount === 1));
  }
  const positive = api.consolidateScholarCandidates([records[0], { ...records[1], orcid: one }]);
  assert.equal(positive.length, 1);
  assert.equal(positive[0].mergedRecordCount, 2);
});

test("S02 conflicting secondary Semantic ID stops the whole profile before paper lookup", async (t) => {
  const { api, calls } = await scenario(t, url => {
    const authorId = url.pathname.split("/").at(-1);
    return { authorId, name, externalIds: { ORCID: authorId === "10" ? one : two } };
  });
  const result = await api.getScholarProfile({ semanticScholarIds: ["10", "11"], name });
  assert.equal(result.candidate, null);
  assert.equal(result.needsConfirmation, true);
  assert.deepEqual(result.works, []);
  assert.ok(result.warnings.length);
  assert.ok(calls.some(url => url.pathname.endsWith("/author/11")));
  assert.ok(!calls.some(url => url.pathname.endsWith("/papers")));
});

test("S02 compatible linked IDs retain every provider, all works and evidence in saved order", async (t) => {
  const { api, calls } = await scenario(t, url => {
    if (url.pathname === "/authors") return { results: ["A2", "A1"].map(id => ({
      id, display_name: name, orcid: one,
      last_known_institutions: [{ display_name: id + " Institute" }],
    })) };
    if (url.pathname === "/works" && url.hostname === "api.openalex.org") return {
      results: [{ id: "W1", doi: shared, title: "Field research", publication_year: 2021 }],
    };
    if (url.hostname === "api.crossref.org") return { message: { items: [] } };
    const authorId = url.pathname.split("/")[4];
    if (url.pathname.endsWith("/papers")) return { data: [
      { paperId: "P1", externalIds: { DOI: shared }, title: "Field research" },
      ...Array.from({ length: 51 }, (_, i) => ({
        paperId: "P" + authorId + "-" + i, title: "Field " + authorId + "-" + i,
        externalIds: { DOI: "10.5555/" + authorId + "-" + i }, year: 2023,
      })),
    ] };
    return { authorId, name, externalIds: { ORCID: one }, affiliations: [authorId + " Institute"] };
  });
  const result = await api.getScholarProfile({
    openAlexIds: ["A1", "A2"], semanticScholarIds: ["10", "11", "10"],
    name, orcid: one, verifiedWorkDois: ["10.5555/saved"],
  });
  assert.equal(result.needsConfirmation, false);
  assert.equal(result.works.length, 103);
  assert.deepEqual(result.candidate.openAlexIds, ["A1", "A2"]);
  assert.deepEqual(result.candidate.semanticScholarIds, ["10", "11"]);
  assert.deepEqual(result.candidate.sources, ["OpenAlex", "Semantic Scholar"]);
  assert.deepEqual(result.candidate.institutions, ["A1 Institute", "A2 Institute", "10 Institute", "11 Institute"]);
  assert.ok(result.candidate.mergeEvidence.includes("相同 ORCID"));
  assert.equal(result.candidate.mergedRecordCount, 4);
  assert.equal(result.candidate.verifiedWorkDois.length, 104);
  assert.equal(calls.filter(url => url.pathname.endsWith("/author/10")).length, 1);
  assert.equal(calls.filter(url => url.pathname.endsWith("/papers")).length, 2);
});

test("S02 unknown secondary ID cannot displace or enlarge an unanchored primary", async (t) => {
  const { api, calls } = await scenario(t, url => {
    if (url.pathname === "/authors") return { results: [
      { id: "A2", display_name: name, orcid: one }, { id: "A1", display_name: name },
    ] };
    if (url.pathname.endsWith("/author/10")) return { authorId: "10", name, externalIds: { ORCID: one } };
    return { results: [], data: [] };
  });
  const result = await api.getScholarProfile({ openAlexIds: ["A1", "A2"], semanticScholarIds: ["10"], name });
  assert.deepEqual(result.candidate.openAlexIds, ["A1"]);
  assert.deepEqual(result.candidate.semanticScholarIds, []);
  assert.ok(!result.candidate.orcid);
  assert.ok(result.warnings.length);
  assert.ok(!calls.some(url => url.pathname.endsWith("/papers")));
});

test("S02 unavailable linked metadata leaves a visible warning and preserves the trusted profile", async (t) => {
  const { api } = await scenario(t, url => {
    if (url.pathname.endsWith("/author/11")) return denied();
    if (url.pathname.endsWith("/author/10")) return { authorId: "10", name, externalIds: { ORCID: one } };
    if (url.pathname.endsWith("/papers")) return { data: [{ paperId: "P1", title: "Field notes" }] };
    return { message: { items: [] } };
  });
  const result = await api.getScholarProfile({ semanticScholarIds: ["10", "11"], name });
  assert.deepEqual(result.candidate.semanticScholarIds, ["10"]);
  assert.equal(result.works[0].title, "Field notes");
  assert.ok(result.warnings.length);
});

test("S02 distinct work IDs survive identical titles and years without DOI", async (t) => {
  const { api } = await scenario(t, url => url.pathname === "/authors/A1"
    ? { id: "A1", display_name: name }
    : { results: ["W1", "W1", "W2"].map(id => ({ id, title: "Introduction", publication_year: 2024 })) });
  const result = await api.getScholarProfile({ openAlexIds: ["A1"], name });
  assert.deepEqual(result.works.map(work => work.id), ["W1", "W2"]);
});

test("S02 OpenAlex works with contrary authorship cannot enter a verified profile", async (t) => {
  const { api } = await scenario(t, url => url.pathname === "/authors/A1"
    ? { id: "A1", display_name: name, orcid: one }
    : { results: [{ id: "W1", title: "Field notes", authorships: [{ author: { id: "A1", orcid: two } }] }] });
  const result = await api.getScholarProfile({ openAlexIds: ["A1"], name, orcid: one });
  assert.equal(result.candidate, null);
  assert.equal(result.needsConfirmation, true);
  assert.deepEqual(result.works, []);
  assert.ok(result.warnings.length);
});

test("S02 Semantic Scholar papers listing only another author ID cannot enter a profile", async (t) => {
  const { api } = await scenario(t, url => {
    if (url.pathname.endsWith("/author/10")) return { authorId: "10", name };
    if (url.pathname.endsWith("/papers")) return { data: [
      { paperId: "P1", title: "Field notes", authors: [{ authorId: "11", name }] },
    ] };
    return { message: { items: [] } };
  });
  const result = await api.getScholarProfile({ semanticScholarIds: ["10"], name });
  assert.deepEqual(result.works, []);
  assert.ok(result.warnings.length);
});

test("S02 plural ORCIDs from a source cannot hide contradictory identity evidence", async (t) => {
  const { api } = await scenario(t, () => ({ authorId: "10", name, externalIds: { ORCID: [one, two] } }));
  const result = await api.getScholarProfile({ semanticScholarIds: ["10"], name, orcid: one });
  assert.equal(result.candidate, null);
  assert.equal(result.needsConfirmation, true);
  assert.ok(result.warnings.length);
});

test("S02 compatible linked profiles are checked with bounded request concurrency", async (t) => {
  const ids = Array.from({ length: 8 }, (_, index) => String(index + 10));
  let active = 0;
  let peak = 0;
  const { api } = await scenario(t, async url => {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (url.hostname === "api.crossref.org") return { message: { items: [] } };
    if (url.pathname.endsWith("/papers")) return { data: [] };
    return { authorId: url.pathname.split("/").at(-1), name, externalIds: { ORCID: [one] } };
  });
  const result = await api.getScholarProfile({ semanticScholarIds: ids, name, orcid: one });
  assert.deepEqual(result.candidate.semanticScholarIds, ids);
  assert.ok(peak > 0 && peak <= 3);
});

test("E scholar queries coalesce, bound cached lookups and evict old results", async (t) => {
  const { api, calls } = await scenario(t, () => ({ data: [{ authorId: "42", name }] }));
  const search = i => api.searchScholars({ query: "Researcher " + i });
  await Promise.all([search(0), search(0)]);
  const firstCalls = calls.length;
  assert.ok(firstCalls);
  await search(0);
  assert.equal(calls.length, firstCalls);
  for (let i = 1; i <= 530; i++) await search(i);
  const before = calls.length;
  assert.ok(before >= 531);
  await search(530);
  assert.equal(calls.length, before);
  await search(0);
  assert.ok(calls.length > before, "the earliest lookup cannot remain cached indefinitely");
});

test("E switching Semantic credentials must not reuse another configuration's responses", async (t) => {
  const { api, calls } = await scenario(t, () => ({ data: [{ authorId: "42", name }] }));
  process.env.SEMANTIC_SCHOLAR_API_KEY = "first-synthetic-token";
  await api.searchScholars({ query: name });
  const count = calls.filter(u => u.hostname === "api.semanticscholar.org").length;
  assert.ok(count);
  process.env.SEMANTIC_SCHOLAR_API_KEY = "second-synthetic-token";
  await api.searchScholars({ query: name });
  assert.ok(calls.filter(u => u.hostname === "api.semanticscholar.org").length > count);
});
