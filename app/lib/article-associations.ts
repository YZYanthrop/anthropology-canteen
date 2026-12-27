import type { Article, Scholar, Subscriptions, ScholarWork, SearchResult, FeedResponse, LocalData } from "./local-data";
import type { ArticleAuthor } from "./article-merge";
import { articleDoi, articlePublication } from "./article-merge";
import { normalizeScholarName, compareScholars, scholarIdentityKey, scholarLookupKeys } from "./scholar-identity";
import { journalForMatch } from "./journal";
import { publicationIsAfterFollow } from "./publication-date";
import { safeTimestamp } from "./local-snapshot";

export function resolveProfile(profiles: LocalData["scholarProfiles"], person: SearchResult | Scholar) {
  return selectProfile(Object.entries(profiles), person);
}

type ProfileEntry = [string, LocalData["scholarProfiles"][string]];
export function indexProfiles(profiles: LocalData["scholarProfiles"]) {
  const entries = Object.entries(profiles);
  const positions = new Map<string, number[]>();
  entries.forEach(([, profile], index) => {
    for (const key of scholarLookupKeys(profile.candidate)) {
      const group = positions.get(key) || [];
      group.push(index);
      positions.set(key, group);
    }
  });
  return (person: Scholar) => {
    const candidates = new Set<number>();
    for (const key of scholarLookupKeys(person)) {
      for (const index of positions.get(key) || []) candidates.add(index);
    }
    return selectProfile([...candidates].sort((a, b) => a - b).map(i => entries[i]), person);
  };
}

function selectProfile(entries: ProfileEntry[], person: SearchResult | Scholar) {
  const matches = entries.filter(([, profile]) => compareScholars(profile.candidate, person) === "same");
  const ambiguous = matches.some(([, a], index) => matches.slice(index + 1).some(([, b]) =>
    compareScholars(a.candidate, b.candidate) !== "same"));
  if (ambiguous) return { ambiguous };
  const [key, profile] = matches.find(([id]) => id === scholarIdentityKey(person)) || matches[0] || [];
  return { key, profile, ambiguous };
}

export function followedProfile(scholars: Scholar[], candidate: SearchResult) {
  const possible = scholars.filter((person) => compareScholars(person, candidate) === "same");
  const explicit = possible.filter((person) => person.subscriptionId === candidate.subscriptionId);
  if (explicit.length === 1) return explicit[0];
  return possible.length === 1 ? possible[0] : undefined;
}

export function mergeProfileWorks(works: ScholarWork[], previous: ScholarWork[] = []) {
  const seen = new Set<string>();
  return [...works, ...previous].filter((work) => {
    const doi = articleDoi(work.doi);
    const key = doi ? "doi:" + doi : "id:" + work.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function authorConflict(scholar: Scholar, author: ArticleAuthor) {
  // An unrelated coauthor's ORCID says nothing about the matched author.
  const shared = (author.openAlexId && scholar.openAlexIds.includes(author.openAlexId)) ||
    (author.semanticScholarId && scholar.semanticScholarIds?.includes(author.semanticScholarId));
  return shared && compareScholars(scholar, {
    orcid: author.orcid,
    externalIds: { openAlex: author.openAlexId, semanticScholar: author.semanticScholarId },
  }) === "conflict";
}

export function associateArticles(feed: FeedResponse | null, subscriptions: Subscriptions) {
  const scholars = new Map(subscriptions.scholar.map((person) => [person.subscriptionId, person]));
  const described = new Map(feed?.scholars?.map((person) => [person.subscriptionId, person]));
  const byScholar = new Map<string, Article[]>();
  const fresh = new Set<Article>();
  const review = new Set<Article>();
  for (const article of feed?.items || []) {
    const assigned = new Set<string>();
    for (const match of article.matches) {
      if (match.kind === "journal") {
        const journal = journalForMatch(subscriptions.journal, match);
        if (journal && publicationIsAfterFollow(articlePublication(article), safeTimestamp(journal.followedAt))) {
          fresh.add(article);
        }
        continue;
      }
      if (match.kind !== "scholar") continue;
      let scholar: Scholar | undefined;
      if (match.subscriptionId) {
        scholar = scholars.get(match.subscriptionId);
        if (!scholar) continue;
        const previous = described.get(match.subscriptionId);
        if (previous && compareScholars(previous, scholar) === "conflict") {
          review.add(article);
          continue;
        }
      } else {
        // A legacy name can locate a candidate but cannot prove authorship.
        const label = normalizeScholarName(match.label);
        const candidates = subscriptions.scholar.filter((person) =>
          [person.label, ...(person.aliases || [])].some((name) => normalizeScholarName(name) === label));
        if (candidates.length === 1 && article.authors.some((author) =>
          compareScholars(candidates[0], {
            orcid: author.orcid,
            externalIds: { openAlex: author.openAlexId, semanticScholar: author.semanticScholarId },
          }) === "same")) scholar = candidates[0];
      }
      if (!scholar || scholar.identityNeedsReview || article.authors.some((author) => authorConflict(scholar, author))) {
        review.add(article);
        continue;
      }
      const id = scholar.subscriptionId;
      if (assigned.has(id)) continue;
      assigned.add(id);
      const entries = byScholar.get(id) || [];
      entries.push(article);
      byScholar.set(id, entries);
      if (publicationIsAfterFollow(articlePublication(article), safeTimestamp(scholar.followedAt))) {
        fresh.add(article);
      }
    }
  }
  return { byScholar, fresh, review };
}
