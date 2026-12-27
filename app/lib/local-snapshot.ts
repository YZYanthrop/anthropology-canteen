import type {
  Article, Journal, KeywordGroup, Scholar,
  Subscriptions, ScholarWork, SearchResult, CachedScholarProfile,
  FeedCoverage, FeedResponse, ArticleState, LocalData,
} from "./local-data";
import type { Match, ArticleAuthor } from "./article-merge";
import { reuseArchivedArticleIds } from "./article-merge";
import { cleanExternalId, cleanOrcid, formatScholarDisplayName } from "./scholar-identity";
import { normalizePublicationDate } from "./publication-date";
import { canonicalKeywordRoot, keywordVariants, keywordGroupLabel, createKeywordGroup } from "./keywords";

export const DEFAULT_SUBSCRIPTIONS: Subscriptions = {
  journal: [],
  scholar: [],
  keyword: [],
};

const LEGACY_ARTICLE_STORAGE = "anthropology-canteen.article-state.v1";
const LEGACY_SUBSCRIPTION_STORAGE = "anthropology-canteen.subscriptions.v1";
const LEGACY_FEED_STORAGE = "anthropology-canteen.feed-cache.v1";
const LEGACY_TRANSLATION_STORAGE = "anthropology-canteen.translations.v1";
const LEGACY_STORAGE_KEYS = [
  LEGACY_ARTICLE_STORAGE,
  LEGACY_SUBSCRIPTION_STORAGE,
  LEGACY_FEED_STORAGE,
  LEGACY_TRANSLATION_STORAGE,
];

export function safeTimestamp(value: unknown, fallback = new Date().toISOString()) {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? value
    : fallback;
}

export function defaultLocalData(): LocalData {
  return {
    version: 8,
    revision: 0,
    subscriptions: DEFAULT_SUBSCRIPTIONS,
    states: {},
    articleArchive: {},
    feed: null,
    translations: {},
    scholarProfiles: {},
  };
}

export function safeArticleAuthor(value: unknown): ArticleAuthor | null {
  const candidate =
    typeof value === "string"
      ? { name: value }
      : value && typeof value === "object"
        ? (value as Partial<ArticleAuthor>)
        : null;
  if (!candidate || typeof candidate.name !== "string") return null;
  const name = candidate.name.trim();
  if (!name) return null;
  return {
    name,
    openAlexId: cleanExternalId(candidate.openAlexId, /^A\d+$/) || undefined,
    semanticScholarId:
      typeof candidate.semanticScholarId === "string"
        ? candidate.semanticScholarId.trim() || undefined
        : undefined,
    orcid: cleanOrcid(candidate.orcid) || undefined,
  };
}

export function safeKeywordGroup(value: unknown): KeywordGroup | null {
  if (typeof value === "string") return createKeywordGroup(value);
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<KeywordGroup>;
  const root = canonicalKeywordRoot(
    typeof candidate.root === "string" ? candidate.root : "",
  );
  if (!root) return null;
  const storedVariants = Array.isArray(candidate.variants)
    ? candidate.variants
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
    : [];
  return {
    root,
    variants: [...new Set([root, ...storedVariants, ...keywordVariants(root)])],
    followedAt: safeTimestamp(candidate.followedAt),
  };
}

function safeSubscriptions(value: unknown): Subscriptions {
  if (!value || typeof value !== "object") return DEFAULT_SUBSCRIPTIONS;
  const candidate = value as Record<string, unknown>;
  if (
    !Array.isArray(candidate.journal) ||
    !Array.isArray(candidate.scholar) ||
    !Array.isArray(candidate.keyword)
  ) {
    return DEFAULT_SUBSCRIPTIONS;
  }
  return {
    journal: candidate.journal.flatMap((item): Journal[] =>
      item &&
      typeof item.label === "string" &&
      typeof item.issn === "string"
        ? [{
            label: item.label,
            issn: item.issn,
            followedAt: safeTimestamp(
              (item as Partial<Journal>).followedAt,
            ),
          }]
        : [],
    ),
    scholar: candidate.scholar
      .flatMap((item): Scholar[] => {
        if (typeof item === "string") {
          const label = formatScholarDisplayName(item);
          return [{
            subscriptionId: `legacy:${label.toLowerCase()}`,
            label,
            aliases: [],
            openAlexIds: [],
            semanticScholarIds: [],
            institution: "单位待确认",
            institutions: [],
            trackingStatus: "limited" as const,
            followedAt: new Date().toISOString(),
          }];
        }
        if (
          item &&
          typeof item === "object" &&
          typeof (item as Scholar).label === "string"
        ) {
          const scholar = item as Scholar;
          const label = formatScholarDisplayName(scholar.label);
          const openAlexIds = Array.isArray(scholar.openAlexIds)
            ? scholar.openAlexIds
                .map((id) => cleanExternalId(id, /^A\d+$/))
                .filter(Boolean)
            : [];
          const semanticScholarIds = Array.isArray(
            scholar.semanticScholarIds,
          )
            ? scholar.semanticScholarIds
                .filter((id): id is string => typeof id === "string")
                .map((id) => id.trim())
                .filter(Boolean)
            : [];
          const orcid = cleanOrcid(scholar.orcid) || undefined;
          const institutions = Array.isArray(scholar.institutions)
            ? scholar.institutions.filter(
                (item): item is string => typeof item === "string",
              )
            : [];
          const institution =
            scholar.institution || institutions[0] || "单位待确认";
          return [{
            subscriptionId:
              scholar.subscriptionId ||
              (orcid && `orcid:${orcid}`) ||
              (openAlexIds[0] && `openalex:${openAlexIds[0]}`) ||
              (semanticScholarIds[0] &&
                `semantic:${semanticScholarIds[0]}`) ||
              `legacy:${label.toLowerCase()}:${institution.toLowerCase()}`,
            label,
            aliases: Array.isArray(scholar.aliases)
              ? scholar.aliases.filter(
                  (item): item is string => typeof item === "string",
                )
              : [],
            openAlexIds,
            semanticScholarIds,
            quarantinedOpenAlexIds: Array.isArray(
              scholar.quarantinedOpenAlexIds,
            )
              ? scholar.quarantinedOpenAlexIds.filter(
                  (id): id is string => typeof id === "string",
                )
              : [],
            quarantinedSemanticScholarIds: Array.isArray(
              scholar.quarantinedSemanticScholarIds,
            )
              ? scholar.quarantinedSemanticScholarIds.filter(
                  (id): id is string => typeof id === "string",
                )
              : [],
            identityNeedsReview: Boolean(scholar.identityNeedsReview),
            institution,
            institutions: [
              ...new Set([institution, ...institutions].filter(Boolean)),
            ],
            profileUrl: scholar.profileUrl,
            profileUrls: Array.isArray(scholar.profileUrls)
              ? scholar.profileUrls.filter(
                  (item): item is string => typeof item === "string",
                )
              : undefined,
            institutionalProfileUrl:
              typeof scholar.institutionalProfileUrl === "string"
                ? scholar.institutionalProfileUrl
                : undefined,
            institutionalProfileVerifiedAt:
              typeof scholar.institutionalProfileVerifiedAt === "string" &&
              Number.isFinite(
                Date.parse(scholar.institutionalProfileVerifiedAt),
              )
                ? scholar.institutionalProfileVerifiedAt
                : undefined,
            institutionalEvidence: Array.isArray(
              scholar.institutionalEvidence,
            )
              ? scholar.institutionalEvidence.filter(
                  (item): item is string => typeof item === "string",
                )
              : [],
            orcid,
            worksCount: scholar.worksCount,
            researchAreas: Array.isArray(scholar.researchAreas)
              ? scholar.researchAreas.filter(
                  (item): item is string => typeof item === "string",
                )
              : undefined,
            verifiedWorkDois: Array.isArray(scholar.verifiedWorkDois)
              ? scholar.verifiedWorkDois.filter(
                  (item): item is string => typeof item === "string",
                )
              : undefined,
            sources: Array.isArray(scholar.sources)
              ? scholar.sources.filter(
                  (item): item is string => typeof item === "string",
                )
              : undefined,
            trackingStatus:
              openAlexIds.length || semanticScholarIds.length || orcid
                ? ("verified" as const)
                : ("limited" as const),
            followedAt: safeTimestamp(scholar.followedAt),
            identityCheckedAt:
              typeof scholar.identityCheckedAt === "string" &&
              Number.isFinite(Date.parse(scholar.identityCheckedAt))
                ? scholar.identityCheckedAt
                : undefined,
            mergedRecordCount:
              typeof scholar.mergedRecordCount === "number"
                ? Math.max(1, Math.floor(scholar.mergedRecordCount))
                : 1,
            mergeConfidence:
              scholar.mergeConfidence === "verified" ||
              scholar.mergeConfidence === "high" ||
              scholar.mergeConfidence === "unconfirmed"
                ? scholar.mergeConfidence
                : orcid
                  ? "verified"
                  : openAlexIds.length || semanticScholarIds.length
                    ? "high"
                    : "unconfirmed",
            mergeEvidence: Array.isArray(scholar.mergeEvidence)
              ? scholar.mergeEvidence.filter(
                  (item): item is string => typeof item === "string",
                )
              : [],
          }];
        }
        return [];
      }),
    keyword: candidate.keyword
      .map(safeKeywordGroup)
      .filter((item): item is KeywordGroup => Boolean(item))
      .filter(
        (item, index, all) =>
          all.findIndex((candidate) => candidate.root === item.root) === index,
      ),
  };
}

function safeArticleStates(value: unknown): Record<string, ArticleState> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, ArticleState> = {};
  for (const [id, state] of Object.entries(value)) {
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      throw new Error("Invalid article state");
    }
    const item = state as Partial<ArticleState>;
    if ([item.saved, item.read, item.ignored].some(flag => flag !== undefined && typeof flag !== "boolean")) {
      throw new Error("Invalid article flag");
    }
    result[id] = {
      saved: Boolean(item.saved),
      read: Boolean(item.read),
      ignored: Boolean(item.ignored),
    };
  }
  return result;
}

function safeTranslations(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, string> = {};
  for (const [id, translation] of Object.entries(value)) {
    if (typeof translation === "string") result[id] = translation;
  }
  return result;
}

export function safeArticle(value: unknown): Article | null {
  if (!value || typeof value !== "object") return null;
  const article = value as Partial<Article>;
  if (
    typeof article.id !== "string" ||
    !article.id.trim() ||
    typeof article.title !== "string" ||
    !article.title.trim() ||
    !Array.isArray(article.matches)
  ) {
    return null;
  }
  const publication = normalizePublicationDate(
    article.publishedAt,
    article.publishedPrecision,
  );
  const matches = article.matches.filter(
    (match): match is Match =>
      Boolean(
        match &&
          (match.kind === "journal" ||
            match.kind === "scholar" ||
            match.kind === "keyword") &&
          typeof match.label === "string",
      ),
  );
  return {
    id: article.id.trim(),
    doi: typeof article.doi === "string" ? article.doi : undefined,
    title: article.title.trim(),
    authors: Array.isArray(article.authors)
      ? article.authors
          .map(safeArticleAuthor)
          .filter((item): item is ArticleAuthor => Boolean(item))
      : [],
    venue: typeof article.venue === "string" ? article.venue : "来源待确认",
    publisher:
      typeof article.publisher === "string" ? article.publisher : undefined,
    ...publication,
    type: typeof article.type === "string" ? article.type : "学术成果",
    url: typeof article.url === "string" ? article.url : "",
    abstract:
      typeof article.abstract === "string" ? article.abstract : undefined,
    keywords: Array.isArray(article.keywords)
      ? article.keywords.filter(
          (item): item is string => typeof item === "string",
        )
      : undefined,
    matches,
  };
}

export function safeFeed(value: unknown): FeedResponse | null {
  if (!value || typeof value !== "object") return null;
  const feed = value as Partial<FeedResponse>;
  if (!Array.isArray(feed.items)) return null;
  return {
    items: feed.items
      .map(safeArticle)
      .filter((item): item is Article => Boolean(item)),
    updatedAt:
      typeof feed.updatedAt === "string"
        ? feed.updatedAt
        : new Date().toISOString(),
    source: feed.source === "fallback" ? "fallback" : "live",
    historyScholar:
      typeof feed.historyScholar === "string" ? feed.historyScholar : undefined,
    scholars: Array.isArray(feed.scholars)
      ? safeSubscriptions({
          journal: [],
          scholar: feed.scholars,
          keyword: [],
        }).scholar
      : [],
    warnings: Array.isArray(feed.warnings)
      ? feed.warnings.filter((item): item is string => typeof item === "string")
      : [],
    coverage: Array.isArray(feed.coverage)
      ? feed.coverage.flatMap((item): FeedCoverage[] => {
          if (
            !item ||
            typeof item.subscriptionId !== "string" ||
            typeof item.label !== "string" ||
            (item.kind !== "journal" && item.kind !== "scholar") ||
            (item.status !== "success" &&
              item.status !== "partial" &&
              item.status !== "failed")
          ) {
            return [];
          }
          const providers = Array.isArray(item.providers)
            ? item.providers.flatMap((provider) =>
                provider &&
                (provider.provider === "openalex" ||
                  provider.provider === "semanticScholar" ||
                  provider.provider === "crossref") &&
                (provider.status === "success" || provider.status === "failed")
                  ? [{
                      provider: provider.provider,
                      status: provider.status,
                    }]
                  : [],
              )
            : [];
          return [{
            kind: item.kind,
            subscriptionId: item.subscriptionId,
            label: item.label,
            status: item.status,
            providers,
          }];
        })
      : [],
  };
}

function safeArticleArchive(value: unknown) {
  const result: Record<string, Article> = {};
  if (!value || typeof value !== "object") return result;
  for (const [storedId, rawArticle] of Object.entries(value)) {
    const article = safeArticle(rawArticle);
    if (!article) continue;
    result[article.id || storedId] = article;
  }
  return result;
}

export function reconcileArticleArchive(
  states: Record<string, ArticleState>,
  archive: Record<string, Article>,
  feed: FeedResponse | null,
) {
  const liveArticles = new Map((feed?.items || []).map((article) => [article.id, article]));
  const next: Record<string, Article> = {};
  for (const [id, state] of Object.entries(states)) {
    if (!state.saved && !state.ignored) continue;
    const article = liveArticles.get(id) || archive[id];
    if (article) next[id] = article;
  }
  return next;
}

export function safeScholarWork(value: unknown): ScholarWork | null {
  if (!value || typeof value !== "object") return null;
  const work = value as Partial<ScholarWork>;
  if (typeof work.title !== "string" || !work.title.trim()) return null;
  return {
    id:
      typeof work.id === "string" && work.id.trim()
        ? work.id
        : work.title.toLowerCase(),
    doi: typeof work.doi === "string" ? work.doi : undefined,
    title: work.title,
    year:
      typeof work.year === "number" && Number.isFinite(work.year)
        ? work.year
        : undefined,
    venue: typeof work.venue === "string" ? work.venue : undefined,
    url: typeof work.url === "string" ? work.url : undefined,
    abstract:
      typeof work.abstract === "string" ? work.abstract : undefined,
    familyIds: Array.isArray(work.familyIds)
      ? work.familyIds.filter(
          (item): item is string => typeof item === "string",
        )
      : undefined,
  };
}

function safeScholarProfiles(
  value: unknown,
): Record<string, CachedScholarProfile> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, CachedScholarProfile> = {};
  for (const [key, rawProfile] of Object.entries(value)) {
    if (!rawProfile || typeof rawProfile !== "object") continue;
    const profile = rawProfile as Partial<CachedScholarProfile>;
    const rawCandidate = profile.candidate;
    if (
      !rawCandidate ||
      typeof rawCandidate !== "object" ||
      typeof rawCandidate.label !== "string"
    ) {
      continue;
    }
    const savedScholar = safeSubscriptions({
      journal: [],
      scholar: [rawCandidate],
      keyword: [],
    }).scholar[0];
    if (!savedScholar) continue;
    const candidate: SearchResult = {
      ...rawCandidate,
      ...savedScholar,
      candidateId:
        typeof rawCandidate.candidateId === "string"
          ? rawCandidate.candidateId
          : savedScholar.subscriptionId,
      value:
        typeof rawCandidate.value === "string"
          ? rawCandidate.value
          : savedScholar.subscriptionId,
      representativeWorks: Array.isArray(rawCandidate.representativeWorks)
        ? rawCandidate.representativeWorks
            .map(safeScholarWork)
            .filter((item): item is ScholarWork => Boolean(item))
        : [],
      identityWarnings: Array.isArray(rawCandidate.identityWarnings)
        ? rawCandidate.identityWarnings.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
      scoreReasons: Array.isArray(rawCandidate.scoreReasons)
        ? rawCandidate.scoreReasons.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
    };
    const works = Array.isArray(profile.works)
      ? profile.works
          .map(safeScholarWork)
          .filter((item): item is ScholarWork => Boolean(item))
      : candidate.representativeWorks || [];
    result[key] = {
      candidate,
      works,
      updatedAt: safeTimestamp(profile.updatedAt),
      complete: Boolean(profile.complete),
    };
  }
  return result;
}

function migrateFeedKeywordMatches(
  feed: FeedResponse | null,
  keywordGroups: KeywordGroup[],
) {
  if (!feed || keywordGroups.length === 0) return feed;
  return {
    ...feed,
    items: feed.items.map((article) => ({
      ...article,
      matches: article.matches.map((match) => {
        if (match.kind !== "keyword") return match;
        const normalized = canonicalKeywordRoot(match.subscriptionId || match.label);
        const group = keywordGroups.find(
          (candidate) =>
            candidate.root === normalized ||
            (!match.subscriptionId && candidate.variants.includes(match.label.toLowerCase())),
        );
        return group
          ? {
              ...match,
              subscriptionId: group.root,
              label: keywordGroupLabel(group),
              terms: group.variants,
            }
          : match;
      }),
    })),
  };
}

function safeLocalData(value: unknown): LocalData {
  if (!value || typeof value !== "object") return defaultLocalData();
  const data = value as Partial<LocalData>;
  // A legacy browser copy is normalized before PUT. Check the original
  // values here too, or a coercion can discard evidence and clear its key.
  const strings = (value: unknown) => value == null ||
    (Array.isArray(value) && value.every(entry => typeof entry === "string"));
  const original = data.subscriptions;
  if (original) {
    for (const scholar of original.scholar) {
      if (typeof scholar === "string") continue;
      if (!scholar || ![scholar.openAlexIds, scholar.semanticScholarIds, scholar.aliases,
        scholar.quarantinedOpenAlexIds, scholar.quarantinedSemanticScholarIds, scholar.verifiedWorkDois,
        scholar.institutions, scholar.institutionalEvidence, scholar.profileUrls, scholar.researchAreas,
        scholar.mergeEvidence, scholar.sources].every(strings) ||
        (scholar.orcid != null && typeof scholar.orcid !== "string") ||
        (scholar.identityNeedsReview !== undefined && typeof scholar.identityNeedsReview !== "boolean")) {
        throw new Error("Invalid scholar identifiers");
      }
    }
    for (const group of original.keyword) {
      if (typeof group !== "string" && (!group || !strings(group.variants))) throw new Error("Invalid keyword variants");
    }
  }
  const subscriptions = safeSubscriptions(original);
  const states = safeArticleStates(data.states);
  const archive = safeArticleArchive(data.articleArchive);
  const feed = migrateFeedKeywordMatches(
    safeFeed(data.feed),
    subscriptions.keyword,
  );
  const translations = safeTranslations(data.translations);
  const kinds = ["journal", "scholar", "keyword"] as const;
  if (
    (original && kinds.some(kind => !Array.isArray(original[kind]) ||
      original[kind].length !== subscriptions[kind].length)) ||
    (data.states && Object.keys(data.states).length !== Object.keys(states).length) ||
    (data.translations && Object.keys(data.translations).length !== Object.keys(translations).length) ||
    (data.feed && (!feed || data.feed.items.length !== feed.items.length))
  ) throw new Error("Incomplete local data");
  if (feed) feed.items = reuseArchivedArticleIds(feed.items, archive);
  return {
    version: 8,
    revision:
      typeof data.revision === "number" && Number.isSafeInteger(data.revision)
        ? Math.max(0, data.revision)
        : 0,
    subscriptions,
    states,
    articleArchive: reconcileArticleArchive(
      states,
      archive,
      feed,
    ),
    feed,
    translations,
    scholarProfiles: safeScholarProfiles(data.scholarProfiles),
  };
}

// GET always returns the portable server's normalized v8 envelope. A valid
// HTTP response without that envelope must never authorize an empty save.
export function readSnapshot(value: unknown): LocalData {
  const data = value as Partial<LocalData> | null;
  const subscriptions = data?.subscriptions;
  if (
    data?.version !== 8 || !Number.isSafeInteger(data.revision) || (data.revision ?? -1) < 0 ||
    !Array.isArray(subscriptions?.scholar) || !Array.isArray(subscriptions.journal) ||
    !Array.isArray(subscriptions.keyword) ||
    [data.states, data.translations, data.articleArchive, data.scholarProfiles]
      .some((field) => !field || typeof field !== "object" || Array.isArray(field)) ||
    (data.feed != null && !Array.isArray(data.feed.items))
  ) throw new Error("Invalid local data");
  return safeLocalData(data);
}

export function hasStoredLocalData(data: LocalData) {
  return (
    data.subscriptions.journal.length > 0 ||
    data.subscriptions.scholar.length > 0 ||
    data.subscriptions.keyword.length > 0 ||
    Object.keys(data.states).length > 0 ||
    Object.keys(data.articleArchive).length > 0 ||
    Object.keys(data.translations).length > 0 ||
    Object.keys(data.scholarProfiles).length > 0 ||
    Boolean(data.feed?.items.length)
  );
}

export function readLegacyBrowserData() {
  let snapshot: Map<string, string | null>;
  try {
    snapshot = new Map(LEGACY_STORAGE_KEYS.map((key) => [key, localStorage.getItem(key)]));
  } catch {
    // Browser storage can be disabled. The portable data path remains available.
    return null;
  }
  function parse(key: string) {
    const raw = snapshot.get(key);
    if (raw == null) return undefined;
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid legacy data");
    return value;
  }
  try {
    const subscriptions = parse(LEGACY_SUBSCRIPTION_STORAGE);
    const states = parse(LEGACY_ARTICLE_STORAGE);
    const feed = parse(LEGACY_FEED_STORAGE);
    const translations = parse(LEGACY_TRANSLATION_STORAGE);
    const data = safeLocalData({ subscriptions, states, feed, translations });
    return hasStoredLocalData(data) ? { data, snapshot } : null;
  } catch {
    return "invalid" as const;
  }
}

export function finishLegacyImport(legacy: { data: LocalData; snapshot: Map<string, string | null> }, saved: LocalData) {
  const { data, snapshot } = legacy;
  // Verify durable identities and user actions before removing any source key.
  function records(value: LocalData) {
    return JSON.stringify({
      scholars: value.subscriptions.scholar.map((s) => [
        s.subscriptionId, s.orcid, s.openAlexIds, s.semanticScholarIds, s.aliases, s.followedAt,
      ]),
      journals: value.subscriptions.journal.map((j) => [j.issn, j.followedAt]),
      keywords: value.subscriptions.keyword.map((k) => [k.root, k.followedAt]),
      states: value.states, translations: value.translations,
      articles: value.feed?.items.map((item) => item.id),
    });
  }
  if (saved.revision <= data.revision || records(saved) !== records(data)) return false;
  for (const [key, value] of snapshot) {
    if (localStorage.getItem(key) !== value) return false;
  }
  for (const [key, value] of snapshot) {
    if (value !== null && localStorage.getItem(key) === value) localStorage.removeItem(key);
  }
  return true;
}
