import { useMemo } from "react";
import type { LocalData, Article, ArticleState, MatchKind } from "./local-data";
import { associateArticles, indexProfiles } from "./article-associations";
import { articlePublication } from "./article-merge";
import { comparePublicationDates, publicationIsAfterFollow } from "./publication-date";
import { safeTimestamp } from "./local-snapshot";
import { journalForMatch, journalId } from "./journal";

export type Filter = "all" | MatchKind | "saved" | "ignored";
export type SubscriptionSelection = {
  kind: MatchKind;
  label: string;
  id?: string;
} | null;

export function defaultArticleState(): ArticleState {
  return { saved: false, read: false, ignored: false };
}

function missingArchiveArticle(id: string): Article {
  return {
    id,
    title: "文章信息已不在本地缓存中",
    authors: [],
    venue: "仅保留了文章状态",
    publishedAt: "1900-01-01",
    publishedPrecision: "year",
    type: "历史状态",
    url: "",
    matches: [],
    archiveMissing: true,
  };
}

type FeedView = Pick<LocalData, "feed" | "subscriptions" | "states" | "scholarProfiles" | "articleArchive"> & {
  filter: Filter;
  query: string;
  activeSubscription: SubscriptionSelection;
};

export function useFeedView({
  feed, subscriptions, states, scholarProfiles, articleArchive, filter, query, activeSubscription,
}: FeedView) {
  const associations = useMemo(() => associateArticles(feed, subscriptions), [feed, subscriptions]);
  const visibleItems = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const liveArticles = new Map(
      (feed?.items || []).map((article) => [article.id, article]),
    );
    const recoveryFilter = filter === "saved" || filter === "ignored";
    const candidates = recoveryFilter
      ? Object.entries(states)
          .filter(([, state]) =>
            filter === "ignored"
              ? state.ignored
              : state.saved && !state.ignored,
          )
          .map(([id]) =>
            liveArticles.get(id) ||
            articleArchive[id] ||
            missingArchiveArticle(id),
          )
      : feed?.items || [];
    return candidates.filter((article) => {
      const state = states[article.id] || defaultArticleState();
      if (!recoveryFilter && state.ignored) return false;
      if (
        filter !== "all" &&
        filter !== "saved" &&
        filter !== "ignored" &&
        !article.matches.some((match) => match.kind === filter)
      ) {
        return false;
      }
      if (
        activeSubscription &&
        !article.matches.some(
          (match) =>
            match.kind === activeSubscription.kind &&
            (match.kind === "journal"
              ? journalId(journalForMatch(subscriptions.journal, match)?.issn) === activeSubscription.id
              : activeSubscription.id && match.subscriptionId
                ? activeSubscription.id === match.subscriptionId
                : match.label === activeSubscription.label),
        )
      ) {
        return false;
      }
      if (!normalized) return true;
      return [
        article.title,
        article.id,
        article.venue,
        article.authors.map((author) => author.name).join(" "),
        article.abstract || "",
        ...(article.keywords || []),
        article.matches.map((match) => match.label).join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalized);
    }).sort((a, b) => comparePublicationDates(
      { ...articlePublication(a), id: a.id },
      { ...articlePublication(b), id: b.id },
    ));
  }, [activeSubscription, articleArchive, feed, filter, query, states, subscriptions.journal]);

  const isScholarOverview = !activeSubscription && filter === "all";
  const lookupProfile = useMemo(() => indexProfiles(scholarProfiles), [scholarProfiles]);
  const cards = useMemo(() => {
    return subscriptions.scholar
      .map((scholar) => {
        const attributed = associations.byScholar.get(scholar.subscriptionId) || [];
        const cachedProfile = lookupProfile(scholar).profile;
        const cachedArticles = (cachedProfile?.works || []).map(
          (work): Article => ({
            id: work.doi || work.id,
            doi: work.doi,
            title: work.title,
            authors: [{ name: scholar.label }],
            venue: work.venue || "发表载体待确认",
            publishedAt: work.year
              ? `${work.year}-01-01`
              : "1900-01-01",
            publishedPrecision: "year",
            type: "学术成果",
            url: work.url || (work.doi ? `https://doi.org/${work.doi}` : ""),
            abstract: work.abstract,
            matches: [{ kind: "scholar", label: scholar.label, subscriptionId: scholar.subscriptionId }],
          }),
        );
        const seenIds = new Set<string>(), seenDois = new Set<string>();
        const articles = [...attributed, ...cachedArticles]
          .filter((article) => !states[article.id]?.ignored)
          .filter(article => {
            const duplicate = seenIds.has(article.id) || (article.doi && seenDois.has(article.doi));
            // Include aliases from duplicate records, as the original full scan did.
            seenIds.add(article.id);
            if (article.doi) seenDois.add(article.doi);
            return !duplicate;
          })
          .sort((a, b) => comparePublicationDates(
            { ...articlePublication(a), id: a.id },
            { ...articlePublication(b), id: b.id },
          ));
        const newArticleIds = attributed
          .filter(
            (article) =>
              publicationIsAfterFollow(articlePublication(article), safeTimestamp(scholar.followedAt)) &&
              !states[article.id]?.read &&
              !states[article.id]?.ignored,
          )
          .map((article) => article.id);
        return {
          scholar,
          articles,
          latest: articles[0],
          newArticleIds,
        };
      });
  }, [associations, lookupProfile, states, subscriptions.scholar]);

  const scholarCards = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return cards
      .filter(({ scholar, articles }) => {
        if (!normalizedQuery) return true;
        return [
          scholar.label,
          scholar.institution,
          ...(scholar.researchAreas || []),
          ...articles.flatMap((article) => [
            article.title,
            article.abstract || "",
            article.authors.map((author) => author.name).join(" "),
            ...(article.keywords || []),
          ]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      })
      .sort((a, b) => {
        if (a.latest && b.latest) {
          return comparePublicationDates(
            { ...articlePublication(a.latest), id: a.latest.id },
            { ...articlePublication(b.latest), id: b.latest.id },
          ) || a.scholar.label.localeCompare(b.scholar.label);
        }
        if (a.latest) return -1;
        if (b.latest) return 1;
        return a.scholar.label.localeCompare(b.scholar.label);
      });
  }, [cards, query]);

  const unreadCount = (feed?.items || []).filter(
    (article) =>
      associations.fresh.has(article) &&
      !states[article.id]?.read &&
      !states[article.id]?.ignored,
  ).length;
  const { savedCount, ignoredCount } = useMemo(() => {
    let savedCount = 0, ignoredCount = 0;
    for (const state of Object.values(states)) {
      if (state.ignored) ignoredCount++;
      else if (state.saved) savedCount++;
    }
    return { savedCount, ignoredCount };
  }, [states]);
  const journalItems = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const { label } of subscriptions.journal) {
      if (seen.has(label)) duplicates.add(label);
      seen.add(label);
    }
    return subscriptions.journal.map(({ issn, label }) => ({
      id: journalId(issn),
      label: duplicates.has(label) ? label + " · " + issn : label,
    }));
  }, [subscriptions.journal]);
  return {
    associations, visibleItems, isScholarOverview, scholarCards,
    unreadCount, savedCount, ignoredCount, journalItems,
  };
}
