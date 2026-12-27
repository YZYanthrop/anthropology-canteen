import assert from "node:assert/strict";
import test, { after } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { finish, request } from "../../docs/audits/r1-2026-12-19/repro/audit-base.mjs";

after(finish);
// Install the offline handler after the framework's first request.
await (await request("/")).text();

function sources(t, respond) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input.url || input);
    calls.push(url.hostname);
    return respond(url.hostname, url.searchParams.get("search") || url.searchParams.get("query"));
  });
  return calls;
}

function journals(host, query) {
  return host === "api.openalex.org"
    ? Response.json({ results: [{ display_name: query, issn_l: "1111-2222" }] })
    : Response.json({ message: { items: [] } });
}

async function search(q) {
  const response = await request("/api/search?" + new URLSearchParams({ kind: "journal", q }));
  return { status: response.status, cache: response.headers.get("cache-control"), ...await response.json() };
}

test("S04 a local alias cannot mask a mixed-language title", async t => {
  const calls = sources(t, journals);
  const result = await search("Ethos 甲");
  assert.equal(result.results[0].label, "Ethos 甲");
  assert.equal(calls.length, 2);
});

test("S04 composed accents are equivalent but a different title stays distinct", async t => {
  const calls = sources(t, journals);
  assert.equal((await search("Échos du Terrain")).results[0].label, "Échos du Terrain");
  assert.equal((await search("E\u0301chos du Terrain")).results[0].label, "Échos du Terrain");
  assert.equal(calls.length, 2);
  assert.equal((await search("Echos du Terrain")).results[0].label, "Echos du Terrain");
  assert.equal(calls.length, 4);
});

test("S04 empty normalized names cannot poison subsequent searches", async t => {
  const calls = sources(t, journals);
  await search("...");
  const first = calls.length;
  await search("...");
  assert.equal(calls.length, first * 2);
  assert.equal((await search("隨筆季刊")).results[0].label, "隨筆季刊");
});

test("S04 local ISSN identifiers work offline with or without separators", async t => {
  const calls = sources(t, journals);
  for (const q of ["0308-275x", "0308275X", "ISSN: 0308 275X"]) {
    const result = await search(q);
    assert.equal(result.results[0].label, "Critique of Anthropology");
    assert.equal(result.results[0].value, "0308-275X");
  }
  assert.deepEqual(calls, []);
});

test("S04 explicit ISSN queries preserve the matching edition across both indexes", async t => {
  const calls = sources(t, (host) => host === "api.openalex.org"
    ? Response.json({ results: [
      { display_name: "Wrong", issn_l: "1100-2200" },
      { display_name: "Edition", issn_l: "2211-3344", issn: ["2211-3344", "2049-998X"] },
    ] })
    : Response.json({ message: { items: [
      { title: "Edition", ISSN: ["4567-999X", "2049-998x"] },
    ] } }));
  for (const q of ["2049-998X", "ISSN 2049998x"]) {
    const result = await search(q);
    assert.deepEqual(result.results.map(r => [r.label, r.value]), [["Edition", "2049-998X"]]);
  }
  assert.equal(calls.length, 2);
});

test("S04 simultaneous lookups share each source, retry only the timed-out index", async t => {
  let healthy = false;
  const calls = sources(t, async (host, query) => {
    // Leave time for concurrent requests to pass the independent local
    // settings lock before settling the first provider request.
    if (!healthy) await delay(1200);
    if (!healthy && host === "api.openalex.org") throw new DOMException("timeout", "TimeoutError");
    return journals(host, query);
  });
  const name = "Rivista dei Campi";
  const first = await Promise.all([search(name), search(name), search(name)]);
  assert.equal(calls.length, 2);
  for (const result of first) {
    assert.equal(result.status, 200);
    assert.deepEqual(result.results, []);
    assert.ok(result.warnings?.length > 0);
    assert.match(result.warnings.join(" "), /OpenAlex/);
    assert.match(result.cache, /no-store/);
  }
  healthy = true;
  assert.equal((await search(name)).results[0].label, name);
  assert.equal(calls.filter(host => host === "api.crossref.org").length, 1);
  assert.equal(calls.filter(host => host === "api.openalex.org").length, 2);
  assert.equal((await search(name)).results[0].label, name);
  assert.equal(calls.length, 3);
});

test("S04 missing provider arrays cannot masquerade as a successful empty result", async t => {
  let malformed = true;
  const calls = sources(t, (host, query) => malformed ? Response.json({ message: {} }) : journals(host, query));
  const name = "Invalid Payload Annual";
  const failure = await search(name);
  assert.ok(failure.status >= 500);
  assert.match(failure.cache, /no-store/);
  assert.ok(failure.warnings.length > 0);
  malformed = false;
  assert.equal((await search(name)).results[0].label, name);
  assert.equal(calls.length, 4);
});

test("S04 journal source cache is bounded and retains the most recent lookups", async t => {
  const calls = sources(t, journals);
  for (let i = 0; i < 270; i++) {
    const q = "Long Lived Journal " + i;
    assert.equal((await search(q)).results[0].label, q);
  }
  assert.equal(calls.length, 540);
  await search("Long Lived Journal 269");
  assert.equal(calls.length, 540);
  assert.equal((await search("Long Lived Journal 0")).results[0].label, "Long Lived Journal 0");
  assert.equal(calls.length, 542);
});
