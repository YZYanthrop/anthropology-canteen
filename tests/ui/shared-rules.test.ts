import { expect, test } from "vitest";

import { runTasks } from "../../app/lib/feed-requests";
import { createKeywordGroup, keywordRegex, matchesKeyword } from "../../app/lib/keywords";
import { defaultLocalData, readSnapshot } from "../../app/lib/local-snapshot";
import { compareScholars, scholarIdentityKey } from "../../app/lib/scholar-identity";
import { associateArticles } from "../../app/lib/article-associations";

test("the feed and highlighting share Unicode word boundaries and English variants", () => {
  const group = createKeywordGroup("  Economically  ");
  expect(group?.root).toBe("economic");
  expect(group?.variants).toContain("economically");
  for (const [term, text, expected] of [
    ["economic", "Economic and economical", true],
    ["民族志", "田野 民族志", true],
    ["民族志", "田野民族志", false],
    ["c++", "C++", true],
  ] as const) {
    expect(matchesKeyword(text, term)).toBe(expected);
    expect(!!text.match(keywordRegex(term, true)!)).toBe(expected);
  }
});

test("legacy names remain distinct and manual IDs never override conflicting ORCIDs", () => {
  const data = readSnapshot({ ...defaultLocalData(), subscriptions: {
    journal: [], scholar: ["Lee", "Chen"], keyword: [],
  } });
  expect(data.subscriptions.scholar.map(scholarIdentityKey)).toEqual(["legacy:lee", "legacy:chen"]);
  expect(compareScholars(
    { subscriptionId: "manual:a", orcid: "0000-0001-5109-3700" },
    { candidateId: "manual:a", orcid: "0000-0002-1825-0097" },
  )).toBe("conflict");
  expect(() => readSnapshot({ ...data, states: [] })).toThrow();
  expect(() => readSnapshot({ ...data, revision: -1 })).toThrow();
  expect(associateArticles(null, data.subscriptions).byScholar.size).toBe(0);
});

test("rejected requests occupy their original slot and do not cancel later work", async () => {
  let finishFirst!: (value: number) => void;
  const first = new Promise<number>((resolve) => { finishFirst = resolve; });
  const failure = new Error("offline");
  const results = await runTasks([
    () => first,
    async () => { throw failure; },
    async () => { finishFirst(1); return 3; },
  ], 2);
  expect(results).toEqual([
    { status: "fulfilled", value: 1 },
    { status: "rejected", reason: failure },
    { status: "fulfilled", value: 3 },
  ]);
});
