import { expect, test } from "vitest";
import { indexProfiles, resolveProfile } from "../../app/lib/article-associations";
import { pendingBatch, type LocalWrite } from "../../app/lib/local-writes";
import type { LocalData, Scholar } from "../../app/lib/local-data";

const stamp = "2026-01-01T00:00:00.000Z";
const scholar = (id: string, extra: Partial<Scholar> = {}): Scholar => ({
  label: "Same Name", subscriptionId: id, openAlexIds: [], institution: "Same university", ...extra,
});

test("indexed selection agrees with full identity comparison even on ambiguous profile chains", () => {
  const profiles: LocalData["scholarProfiles"] = {};
  const people = [
    scholar("manual:1"), scholar("manual:2"), scholar("manual:1", { identityNeedsReview: true }),
    scholar("first", { openAlexIds: ["A1"], orcid: "0000-0001-5109-3700" }),
    scholar("second", { openAlexIds: ["A1"], orcid: "0000-0002-1825-0097" }),
    scholar("bridge", { openAlexIds: ["A1"] }),
    scholar("also", { openAlexIds: ["https://openalex.org/A1"], semanticScholarIds: ["42"] }),
    scholar("unknown"), scholar("changed", { semanticScholarIds: ["42"] }),
  ];
  for (const person of people) {
    profiles[person.subscriptionId] = {
      candidate: { ...person, value: person.subscriptionId }, works: [], updatedAt: stamp, complete: true,
    };
    const lookup = indexProfiles(profiles);
    for (const query of people) expect(lookup(query)).toEqual(resolveProfile(profiles, query));
  }
});

function edit(key: string, revision = 2): { write: LocalWrite } {
  return { write: {
    base: { revision, states: {} },
    patch: { states: { [key]: { saved: true } } },
    delta: true,
  } };
}

test("writes only group disjoint records with a common base and a bounded size", () => {
  const first = edit("a");
  const other = edit("b");
  expect(pendingBatch([first, other, edit("a")]).count).toBe(2);
  expect(pendingBatch([first, edit("a"), other]).count).toBe(1);
  expect(pendingBatch([first, edit("b", 3)]).count).toBe(1);
  expect(pendingBatch(Array.from({ length: 45 }, (_, i) => edit(String(i)))).count).toBe(16);
  expect(first.write.patch).toEqual({ states: { a: { saved: true } } });
  const large = edit("large");
  large.write.patch.articleArchive = { large: { abstract: "x".repeat(270000) } };
  expect(pendingBatch([first, large]).count).toBe(1);
  other.write.uncertain = true;
  expect(pendingBatch([first, other]).count).toBe(1);
  first.write.patch.subscriptions = {};
  expect(pendingBatch([first, edit("c")]).count).toBe(1);
});
