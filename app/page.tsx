"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { localWrite, SaveError } from "./lib/local-writes";
import { useLocalWrites } from "./lib/use-local-writes";
import { cleanExternalId, cleanOrcid, normalizeScholarName, compareScholars } from "./lib/scholar-identity";
import { articleDoi, reuseArchivedArticleIds } from "./lib/article-merge";
import { journalForMatch, journalId } from "./lib/journal";
import { updateSummary, type UpdateAttempt } from "./lib/update-summary";
import {
  comparePublicationDates,
  effectivePublicationPrecision,
  formatPublicationDate,
  normalizePublicationDate,
  publicationIsAfterFollow,
  relativePublicationDate,
  type PublicationPrecision,
} from "./lib/publication-date";

type MatchKind = "journal" | "scholar" | "keyword";
type Match = {
  kind: MatchKind;
  label: string;
  subscriptionId?: string;
  terms?: string[];
};
type Journal = { label: string; issn: string; followedAt?: string };
type KeywordGroup = {
  root: string;
  variants: string[];
  followedAt?: string;
};
type Scholar = {
  subscriptionId: string;
  label: string;
  aliases?: string[];
  openAlexIds: string[];
  semanticScholarIds?: string[];
  quarantinedOpenAlexIds?: string[];
  quarantinedSemanticScholarIds?: string[];
  identityNeedsReview?: boolean;
  institution: string;
  institutions?: string[];
  profileUrl?: string;
  profileUrls?: string[];
  institutionalProfileUrl?: string;
  institutionalProfileVerifiedAt?: string;
  institutionalEvidence?: string[];
  orcid?: string;
  worksCount?: number;
  researchAreas?: string[];
  verifiedWorkDois?: string[];
  sources?: string[];
  trackingStatus?: "verified" | "limited";
  followedAt?: string;
  identityCheckedAt?: string;
  mergedRecordCount?: number;
  mergeConfidence?: "verified" | "high" | "unconfirmed";
  mergeEvidence?: string[];
};
type Subscriptions = {
  journal: Journal[];
  scholar: Scholar[];
  keyword: KeywordGroup[];
};
type ScholarWork = {
  id: string;
  doi?: string;
  title: string;
  year?: number;
  venue?: string;
  url?: string;
  abstract?: string;
  familyIds?: string[];
};
type SearchResult = {
  subscriptionId?: string;
  candidateId?: string;
  label: string;
  value: string;
  detail?: string;
  institution?: string;
  institutions?: string[];
  aliases?: string[];
  profileUrl?: string;
  profileUrls?: string[];
  institutionalProfileUrl?: string;
  institutionalProfileVerifiedAt?: string;
  institutionalEvidence?: string[];
  orcid?: string;
  worksCount?: number;
  researchAreas?: string[];
  representativeWorks?: ScholarWork[];
  verifiedWorkDois?: string[];
  externalIds?: {
    openAlex?: string;
    semanticScholar?: string;
    orcid?: string;
  };
  openAlexIds?: string[];
  semanticScholarIds?: string[];
  sources?: string[];
  identityWarnings?: string[];
  scoreReasons?: string[];
  trackingStatus?: "verified" | "limited";
  mergedRecordCount?: number;
  mergeConfidence?: "verified" | "high" | "unconfirmed";
  mergeEvidence?: string[];
};

type ArticleAuthor = {
  name: string;
  openAlexId?: string;
  semanticScholarId?: string;
  orcid?: string;
};
type Article = {
  id: string;
  doi?: string;
  title: string;
  authors: ArticleAuthor[];
  venue: string;
  publisher?: string;
  publishedAt: string;
  publishedPrecision?: PublicationPrecision;
  type: string;
  url: string;
  abstract?: string;
  keywords?: string[];
  matches: Match[];
  archiveMissing?: boolean;
};

type ScholarProfile = {
  candidate: SearchResult;
  works: ScholarWork[];
};

type CachedScholarProfile = ScholarProfile & {
  updatedAt: string;
  complete: boolean;
};

type FeedProvider = "openalex" | "semanticScholar" | "crossref";
type FeedCoverage = {
  kind: "journal" | "scholar";
  subscriptionId: string;
  label: string;
  status: "success" | "partial" | "failed";
  providers: Array<{
    provider: FeedProvider;
    status: "success" | "failed";
  }>;
};

type FeedResponse = {
  items: Article[];
  updatedAt: string;
  source: "live" | "fallback";
  historyScholar?: string;
  scholars?: Scholar[];
  warnings?: string[];
  coverage?: FeedCoverage[];
};

type ArticleState = { saved: boolean; read: boolean; ignored: boolean };
type Notice = {
  message: string;
  action?: { label: string; run: () => void };
  kind?: "status" | "error";
};
type Filter = "all" | MatchKind | "saved" | "ignored";
type SubscriptionSelection = {
  kind: MatchKind;
  label: string;
  id?: string;
} | null;
type LocalData = {
  version: number;
  revision: number;
  subscriptions: Subscriptions;
  states: Record<string, ArticleState>;
  articleArchive: Record<string, Article>;
  feed: FeedResponse | null;
  translations: Record<string, string>;
  scholarProfiles: Record<string, CachedScholarProfile>;
};

type LocalSettingsStatus = {
  version?: number;
  openAlexConfigured: boolean;
  openAlexKeyHint?: string;
  semanticScholarConfigured?: boolean;
  semanticScholarKeyHint?: string;
  remindersConfigured?: boolean;
  remindersEnabled?: boolean;
};

type ReminderStatus = {
  version?: number;
  platform?: string;
  config?: {
    enabled?: boolean;
    installationId?: string;
    provider?: string;
    sender?: string;
    recipient?: string;
    host?: string;
    port?: number;
    security?: "tls" | "starttls";
    username?: string;
    format?: "concise" | "detailed";
    schedule?: {
      cadence?: "daily" | "weekly" | "monthly";
      time?: string;
      weekday?: number;
      monthDay?: number;
    };
  };
  credentialConfigured?: boolean;
  credentialStatus?: "configured" | "missing" | "unreadable" | "unsupported";
  tested?: boolean;
  scheduler?: {
    installed?: boolean;
    needsMigration?: boolean;
    status?: "current" | "stale" | "missing" | "ambiguous" | "permission-denied" | "recovery-required" | "updating" | "disabled" | "unknown";
    path?: string;
    stalePath?: string;
    taskName?: string;
    reasonCodes?: string[];
    ambiguousTaskCount?: number;
    ambiguousTaskIds?: string[];
  };
  reminderMigration?: {
    outcome?: "restored" | "manual-import-required";
    reason?: string;
  };
  state?: {
    baselineComplete?: boolean;
    lastAttemptAt?: string;
    lastCheckAt?: string;
    lastSuccessfulCheckAt?: string;
    lastSuccessfulSendAt?: string;
    nextDueAt?: string;
    lastError?: string;
    lastResult?: string;
    uncertainDigest?: string;
  };
  result?: { skipped?: boolean; reason?: string; warnings?: string[] };
  sessionToken?: string;
};

type ReminderFormConfig = {
  provider: string;
  sender: string;
  recipient: string;
  host: string;
  port: number;
  security: "tls" | "starttls";
  username: string;
  format: "concise" | "detailed";
  cadence: "daily" | "weekly" | "monthly";
  time: string;
  weekday: number;
  monthDay: number;
};

const DEFAULT_REMINDER_CONFIG: ReminderFormConfig = {
  provider: "qq",
  sender: "",
  recipient: "",
  host: "smtp.qq.com",
  port: 465,
  security: "tls",
  username: "",
  format: "concise",
  cadence: "daily",
  time: "08:00",
  weekday: 1,
  monthDay: 1,
};

function reminderProviderPreset(provider: string) {
  return {
    qq: { host: "smtp.qq.com", port: 465, security: "tls" as const },
    "163": { host: "smtp.163.com", port: 465, security: "tls" as const },
    "126": { host: "smtp.126.com", port: 465, security: "tls" as const },
    yeah: { host: "smtp.yeah.net", port: 465, security: "tls" as const },
    gmail: { host: "smtp.gmail.com", port: 465, security: "tls" as const },
    icloud: {
      host: "smtp.mail.me.com",
      port: 587,
      security: "starttls" as const,
    },
  }[provider];
}

function normalizeReminderFormConfig(
  value?: ReminderStatus["config"] | ReminderFormConfig,
): ReminderFormConfig {
  const rawProvider = value?.provider || DEFAULT_REMINDER_CONFIG.provider;
  const provider =
    rawProvider === "custom" && !value?.sender && !value?.host
      ? DEFAULT_REMINDER_CONFIG.provider
      : rawProvider;
  const preset = reminderProviderPreset(provider);
  const sender = value?.sender?.trim() || "";
  const port = value?.port === 587 ? 587 : 465;
  const savedSchedule =
    value && !("cadence" in value) ? value.schedule : undefined;
  const cadence =
    value && "cadence" in value
      ? value.cadence
      : savedSchedule?.cadence || DEFAULT_REMINDER_CONFIG.cadence;
  const time =
    value && "time" in value
      ? value.time
      : savedSchedule?.time || DEFAULT_REMINDER_CONFIG.time;
  const weekday =
    value && "weekday" in value
      ? value.weekday
      : savedSchedule?.weekday ?? DEFAULT_REMINDER_CONFIG.weekday;
  const monthDay =
    value && "monthDay" in value
      ? value.monthDay
      : savedSchedule?.monthDay ?? DEFAULT_REMINDER_CONFIG.monthDay;
  return {
    provider,
    sender,
    recipient: value?.recipient?.trim() || "",
    host: (value?.host || preset?.host || DEFAULT_REMINDER_CONFIG.host)
      .trim()
      .toLowerCase(),
    port,
    security:
      value?.security ||
      preset?.security ||
      (port === 587 ? "starttls" : "tls"),
    username: value?.username?.trim() || sender,
    format: value?.format === "detailed" ? "detailed" : "concise",
    cadence:
      cadence === "weekly" || cadence === "monthly" ? cadence : "daily",
    time: /^\d{2}:\d{2}$/.test(time) ? time : DEFAULT_REMINDER_CONFIG.time,
    weekday: Math.min(6, Math.max(0, Number(weekday) || 0)),
    monthDay: Math.min(28, Math.max(1, Number(monthDay) || 1)),
  };
}

function reminderConfigKey(value: ReminderFormConfig) {
  return JSON.stringify(normalizeReminderFormConfig(value));
}

type ElementRef<T extends HTMLElement> = { current: T | null };

function useDialogFocus(
  open: boolean,
  dialogRef: ElementRef<HTMLElement>,
  initialFocusRef: ElementRef<HTMLElement>,
  returnFocusRef: ElementRef<HTMLElement>,
  onRequestClose: () => void,
) {
  const closeRef = useRef(onRequestClose);

  useEffect(() => {
    closeRef.current = onRequestClose;
  }, [onRequestClose]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const returnTarget = returnFocusRef.current;
    const focusableSelector = [
      "button:not([disabled])",
      "a[href]",
      "input:not([disabled])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      '[tabindex]:not([tabindex="-1"])',
    ].join(",");
    const focusable = () =>
      [...dialog.querySelectorAll<HTMLElement>(focusableSelector)].filter(
        (element) => element.getAttribute("aria-hidden") !== "true",
      );
    const focusTimer = window.setTimeout(() => {
      const target = initialFocusRef.current || focusable()[0] || dialog;
      target.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      window.setTimeout(() => {
        if (returnTarget?.isConnected) returnTarget.focus();
      }, 0);
    };
  }, [dialogRef, initialFocusRef, open, returnFocusRef]);
}

const FILTERS: { id: Filter; label: string; icon: string }[] = [
  { id: "all", label: "学者动态", icon: "●" },
  { id: "journal", label: "期刊更新", icon: "▦" },
  { id: "keyword", label: "关键词命中", icon: "#" },
  { id: "saved", label: "已收藏", icon: "♡" },
  { id: "ignored", label: "已忽略", icon: "↶" },
];

const REMINDER_PROVIDER_GUIDANCE: Record<
  string,
  { title: string; detail: string }
> = {
  qq: {
    title: "QQ 邮箱需要 SMTP 授权码",
    detail: "先在 QQ 邮箱网页设置中开启 SMTP 服务并生成授权码。这里填写授权码，不填写 QQ 密码。",
  },
  "163": {
    title: "163 邮箱需要客户端授权码",
    detail: "先在 163 邮箱设置中开启 SMTP 服务并生成客户端授权码。这里填写授权码，不填写邮箱密码。",
  },
  "126": {
    title: "126 邮箱需要客户端授权码",
    detail: "先在 126 邮箱设置中开启 SMTP 服务并生成客户端授权码。这里填写授权码，不填写邮箱密码。",
  },
  yeah: {
    title: "Yeah 邮箱需要客户端授权码",
    detail: "先在 Yeah 邮箱设置中开启 SMTP 服务并生成客户端授权码。这里填写授权码，不填写邮箱密码。",
  },
  gmail: {
    title: "Gmail 需要应用专用密码",
    detail: "Google 账号开启两步验证后，创建应用专用密码。这里填写该密码，不填写 Google 主密码。",
  },
  icloud: {
    title: "iCloud 需要 App 专用密码",
    detail: "在 Apple 账户的登录与安全设置中创建 App 专用密码，然后填在这里。",
  },
  custom: {
    title: "其他邮箱需要 SMTP 信息",
    detail: "请从邮箱服务商帮助页面确认 SMTP 主机、465/TLS 或 587/STARTTLS，以及授权码或应用专用密码。",
  },
};

const DEFAULT_SUBSCRIPTIONS: Subscriptions = {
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

function safeTimestamp(value: unknown, fallback = new Date().toISOString()) {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? value
    : fallback;
}

function kindLabel(kind: MatchKind) {
  return kind === "journal" ? "期刊" : kind === "scholar" ? "学者" : "关键词";
}

function providerLabel(provider: FeedProvider) {
  return provider === "openalex"
    ? "OpenAlex"
    : provider === "semanticScholar"
      ? "Semantic Scholar"
      : "Crossref";
}

function defaultArticleState(): ArticleState {
  return { saved: false, read: false, ignored: false };
}

function articlePublication(article: Article) {
  return {
    publishedAt: article.publishedAt,
    publishedPrecision: effectivePublicationPrecision(
      article.publishedAt,
      article.publishedPrecision,
    ),
  };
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

function resolveProfile(profiles: LocalData["scholarProfiles"], person: SearchResult | Scholar) {
  const matches = Object.entries(profiles).filter(([, profile]) =>
    compareScholars(profile.candidate, person) === "same");
  const ambiguous = matches.some(([, a], index) => matches.slice(index + 1).some(([, b]) =>
    compareScholars(a.candidate, b.candidate) !== "same"));
  if (ambiguous) return { ambiguous };
  const [key, profile] = matches.find(([id]) => id === scholarIdentityKey(person)) || matches[0] || [];
  return { key, profile, ambiguous };
}

function followedProfile(scholars: Scholar[], candidate: SearchResult) {
  const possible = scholars.filter((person) => compareScholars(person, candidate) === "same");
  const explicit = possible.filter((person) => person.subscriptionId === candidate.subscriptionId);
  if (explicit.length === 1) return explicit[0];
  return possible.length === 1 ? possible[0] : undefined;
}

function mergeProfileWorks(works: ScholarWork[], previous: ScholarWork[] = []) {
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

function associateArticles(feed: FeedResponse | null, subscriptions: Subscriptions) {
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

function defaultLocalData(): LocalData {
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

function formatScholarDisplayName(value: string) {
  const source = value.replace(/\s+/g, " ").trim();
  if (!source || /\p{Script=Han}/u.test(source)) return source;
  const letters = source.replace(/[^A-Za-z]/g, "");
  if (
    letters &&
    letters !== letters.toLowerCase() &&
    letters !== letters.toUpperCase()
  ) {
    return source;
  }
  return source
    .toLowerCase()
    .replace(/(^|[\s\-‐‑‒–—'’])([a-z])/g, (_match, separator, letter) =>
      `${separator}${letter.toUpperCase()}`,
    )
    .replace(/\b([A-Z])\b(?!\.)/g, "$1.");
}

function scholarIdentityKey(value: Partial<Scholar> & Partial<SearchResult>) {
  const orcid = cleanOrcid(value.orcid || value.externalIds?.orcid);
  const openAlex =
    value.openAlexIds?.map((id) => cleanExternalId(id, /^A\d+$/)).find(Boolean) ||
    cleanExternalId(value.externalIds?.openAlex, /^A\d+$/) ||
    "";
  const semantic =
    value.semanticScholarIds?.find(Boolean) ||
    value.externalIds?.semanticScholar ||
    "";
  return (
    value.subscriptionId ||
    value.candidateId ||
    (orcid && `orcid:${orcid}`) ||
    (openAlex && `openalex:${openAlex}`) ||
    (semantic && `semantic:${semantic}`) ||
    `limited:${(value.label || "").toLowerCase()}:${(
      value.institution || ""
    ).toLowerCase()}`
  );
}

function safeArticleAuthor(value: unknown): ArticleAuthor | null {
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

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function canonicalKeywordRoot(input: string) {
  const value = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!/^[a-z]+$/.test(value)) return value;
  if (value.endsWith("ically") && value.length > 7) return value.slice(0, -4);
  if (value.endsWith("ical") && value.length > 6) return value.slice(0, -2);
  if (value.endsWith("ies") && value.length > 4) {
    return `${value.slice(0, -3)}y`;
  }
  if (value.endsWith("ics") && value.length > 5) return value.slice(0, -1);
  if (value.endsWith("s") && value.length > 4 && !value.endsWith("ss")) {
    return value.slice(0, -1);
  }
  return value;
}

function keywordVariants(root: string) {
  if (!/^[a-z]+$/.test(root)) return [root];
  let variants: string[];
  if (root.endsWith("ic")) {
    variants = [root, `${root}s`, `${root}al`, `${root}ally`];
  } else if (root.endsWith("y") && root.length > 3) {
    const stem = root.slice(0, -1);
    variants = [root, `${stem}ies`, `${stem}ical`, `${stem}ically`];
  } else if (root.endsWith("e") && root.length > 3) {
    const stem = root.slice(0, -1);
    variants = [
      root,
      `${root}s`,
      `${root}d`,
      `${stem}ing`,
      `${root}ful`,
    ];
  } else {
    variants = [root, `${root}s`, `${root}ed`, `${root}ing`, `${root}al`];
  }
  return [...new Set(variants)];
}

function createKeywordGroup(input: string): KeywordGroup | null {
  const root = canonicalKeywordRoot(input);
  if (!root) return null;
  return { root, variants: keywordVariants(root), followedAt: new Date().toISOString() };
}

function safeKeywordGroup(value: unknown): KeywordGroup | null {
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

function keywordGroupLabel(group: KeywordGroup) {
  return group.variants.join(" / ");
}

function keywordVariantSource(keyword: string) {
  const value = keyword.trim().toLowerCase();
  if (!value) return "";
  if (!/^[a-z]+$/i.test(value)) return escapeRegExp(value);

  let base = value;
  if (base.endsWith("ies") && base.length > 4) {
    base = `${base.slice(0, -3)}y`;
  } else if (
    base.endsWith("s") &&
    base.length > 4 &&
    !base.endsWith("ss")
  ) {
    base = base.slice(0, -1);
  }

  if (base.endsWith("y") && base.length > 3) {
    const stem = escapeRegExp(base.slice(0, -1));
    return `${stem}(?:y|ies|ical|ically|ist|ists)`;
  }
  if (base.endsWith("e") && base.length > 3) {
    const escaped = escapeRegExp(base);
    const withoutE = escapeRegExp(base.slice(0, -1));
    return `(?:${escaped}(?:s|d|r|rs|ful|fully|less|lessly)?|${withoutE}ing)`;
  }
  return `${escapeRegExp(base)}(?:s|es|ed|ing|er|ers|al|ally|ic|ical|ically)?`;
}

function keywordRegex(keyword: string, global = false) {
  const source = keywordVariantSource(keyword);
  if (!source) return null;
  try {
    return new RegExp(
      `(?<!\\p{L})(?:${source})(?!\\p{L})`,
      global ? "giu" : "iu",
    );
  } catch {
    return new RegExp(escapeRegExp(keyword), global ? "gi" : "i");
  }
}

function matchesKeyword(text: string, keyword: string) {
  return Boolean(keywordRegex(keyword)?.test(text));
}

function HighlightedText({
  text,
  keywords,
}: {
  text: string;
  keywords: string[];
}) {
  const sources = keywords.map(keywordVariantSource).filter(Boolean);
  if (!sources.length) return text;
  let pattern: RegExp;
  try {
    pattern = new RegExp(
      `((?<!\\p{L})(?:${sources.join("|")})(?!\\p{L}))`,
      "giu",
    );
  } catch {
    pattern = new RegExp(`(${keywords.map(escapeRegExp).join("|")})`, "gi");
  }
  return text.split(pattern).map((part, index) =>
    index % 2 === 1 ? <mark key={`${part}-${index}`}>{part}</mark> : part,
  );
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
    if (!state || typeof state !== "object") continue;
    const item = state as Partial<ArticleState>;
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

function safeArticle(value: unknown): Article | null {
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

function safeFeed(value: unknown): FeedResponse | null {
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

function reconcileArticleArchive(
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

function safeScholarWork(value: unknown): ScholarWork | null {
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
  const subscriptions = safeSubscriptions(data.subscriptions);
  const states = safeArticleStates(data.states);
  const archive = safeArticleArchive(data.articleArchive);
  const feed = migrateFeedKeywordMatches(
    safeFeed(data.feed),
    subscriptions.keyword,
  );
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
    translations: safeTranslations(data.translations),
    scholarProfiles: safeScholarProfiles(data.scholarProfiles),
  };
}

// GET always returns the portable server's normalized v8 envelope. A valid
// HTTP response without that envelope must never authorize an empty save.
function readSnapshot(value: unknown): LocalData {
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

function hasStoredLocalData(data: LocalData) {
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

function readLegacyBrowserData() {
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
    const kinds = ["journal", "scholar", "keyword"] as const;
    if (
      (subscriptions && kinds.some((kind) => !Array.isArray(subscriptions[kind]) ||
        subscriptions[kind].length !== data.subscriptions[kind].length)) ||
      (states && Object.keys(states).length !== Object.keys(data.states).length) ||
      (translations && Object.keys(translations).length !== Object.keys(data.translations).length) ||
      (feed && (!data.feed || data.feed.items.length !== feed.items.length))
    ) return "invalid" as const;
    return hasStoredLocalData(data) ? { data, snapshot } : null;
  } catch {
    return "invalid" as const;
  }
}

function finishLegacyImport(legacy: { data: LocalData; snapshot: Map<string, string | null> }, saved: LocalData) {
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

let portableSessionTokenPromise: Promise<string> | null = null;

async function portableSessionToken() {
  if (!portableSessionTokenPromise) {
    portableSessionTokenPromise = fetch("/api/runtime-status", {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("portable runtime unavailable");
        const value = (await response.json()) as { sessionToken?: string };
        if (!value.sessionToken) throw new Error("portable session unavailable");
        return value.sessionToken;
      })
      .catch((error) => {
        portableSessionTokenPromise = null;
        throw error;
      });
  }
  return portableSessionTokenPromise;
}

async function localApiHeaders() {
  return {
    "content-type": "application/json",
    "x-anthropology-canteen-session": await portableSessionToken(),
  };
}

async function writeLocalData(data: LocalData) {
  const response = await fetch("/api/local-data", {
    method: "PUT",
    headers: await localApiHeaders(),
    cache: "no-store",
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error("local data unavailable");
  return { data: readSnapshot(await response.json()), feedToken: response.headers.get("x-canteen-feed") };
}

export default function Home() {
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [attemptCoverage, setAttemptCoverage] = useState<FeedCoverage[] | null>(
    null,
  );
  const [subscriptions, setSubscriptions] =
    useState<Subscriptions>(DEFAULT_SUBSCRIPTIONS);
  const [loading, setLoading] = useState(true);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readState, setReadState] = useState<"reading" | "ready" | "failed" | "blocked">("reading");
  const readyRef = useRef(false);
  const [updateAttempt, setUpdateAttempt] = useState<UpdateAttempt>("idle");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [activeSubscription, setActiveSubscription] =
    useState<SubscriptionSelection>(null);
  const [historyScholar, setHistoryScholar] = useState<string>();
  const [query, setQuery] = useState("");
  const [states, setStates] = useState<Record<string, ArticleState>>({});
  const [articleArchive, setArticleArchive] = useState<Record<string, Article>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [translating, setTranslating] = useState<string | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [addKind, setAddKind] = useState<MatchKind>("scholar");
  const [addQuery, setAddQuery] = useState("");
  const [scholarSearchMode, setScholarSearchMode] =
    useState<"name" | "work">("name");
  const [scholarInstitution, setScholarInstitution] = useState("");
  const [scholarTopic, setScholarTopic] = useState("");
  const [scholarHomepage, setScholarHomepage] = useState("");
  const [manualScholarName, setManualScholarName] = useState("");
  const [authorContextName, setAuthorContextName] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchWarnings, setSearchWarnings] = useState<string[]>([]);
  const [queryVariants, setQueryVariants] = useState<string[]>([]);
  const [attemptedQueries, setAttemptedQueries] = useState<string[]>([]);
  const [localSettings, setLocalSettings] = useState<LocalSettingsStatus>({
    openAlexConfigured: false,
  });
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus | null>(null);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderSaving, setReminderSaving] = useState(false);
  const [reminderSecretInput, setReminderSecretInput] = useState("");
  const [reminderConfig, setReminderConfig] = useState<ReminderFormConfig>(
    DEFAULT_REMINDER_CONFIG,
  );
  const [savedReminderConfig, setSavedReminderConfig] =
    useState<ReminderFormConfig>(DEFAULT_REMINDER_CONFIG);
  const [reminderSessionToken, setReminderSessionToken] = useState("");
  const [apiSettingsOpen, setApiSettingsOpen] = useState(false);
  const [openAlexApiKeyInput, setOpenAlexApiKeyInput] = useState("");
  const [semanticScholarApiKeyInput, setSemanticScholarApiKeyInput] =
    useState("");
  const [apiSettingsSaving, setApiSettingsSaving] = useState(false);
  const [profile, setProfile] = useState<ScholarProfile | null>(null);
  const [scholarProfiles, setScholarProfiles] = useState<
    Record<string, CachedScholarProfile>
  >({});
  const [profileLoading, setProfileLoading] = useState(false);
  const localDataRef = useRef<LocalData>(defaultLocalData());
  const overviewFeedRef = useRef<FeedResponse | null>(null);
  const writes = useLocalWrites(localApiHeaders, (revision) => {
    localDataRef.current = { ...localDataRef.current, revision };
  }, () => { portableSessionTokenPromise = null; });
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const feedRequestRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchRequestRef = useRef(0);
  const profileRequestRef = useRef(0);
  const addDialogRef = useRef<HTMLElement | null>(null);
  const addInitialFocusRef = useRef<HTMLInputElement | null>(null);
  const addReturnFocusRef = useRef<HTMLElement | null>(null);
  const reminderDialogRef = useRef<HTMLElement | null>(null);
  const reminderInitialFocusRef = useRef<HTMLSelectElement | null>(null);
  const reminderReturnFocusRef = useRef<HTMLElement | null>(null);
  const reminderMigrationNoticeRef = useRef(false);

  function showNotice(
    message: string,
    action?: Notice["action"],
    kind: Notice["kind"] = "status",
  ) {
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    setNotice({ message, action, kind });
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4200);
  }

  function showError(message: string) {
    showNotice(message, undefined, "error");
  }
  const keywordSuggestion = useMemo(
    () => (addKind === "keyword" ? createKeywordGroup(addQuery) : null),
    [addKind, addQuery],
  );
  const searchActive =
    addOpen && addKind !== "keyword" && addQuery.trim().length >= 2;
  const visibleSearching = searchActive && searching;
  const visibleSearchResults = searchActive
    ? authorContextName
      ? [
          ...searchResults.filter(
            (item) =>
              normalizeScholarName(item.label) ===
              normalizeScholarName(authorContextName),
          ),
          ...searchResults.filter(
            (item) =>
              normalizeScholarName(item.label) !==
              normalizeScholarName(authorContextName),
          ),
        ]
      : searchResults
    : [];

  function applyLocalData(data: LocalData) {
    localDataRef.current = data;
    setSubscriptions(data.subscriptions);
    setStates(data.states);
    setArticleArchive(data.articleArchive);
    setTranslations(data.translations);
    setFeed(data.feed);
    if (!data.feed?.historyScholar) overviewFeedRef.current = data.feed;
    setAttemptCoverage(null);
    setUpdateAttempt("idle");
    setScholarProfiles(data.scholarProfiles);
  }

  function persistLocalData(patch: Partial<LocalData>, ids?: string[], success?: Notice) {
    if (!readyRef.current) return;
    const before = localDataRef.current;
    const write = localWrite(before, patch, ids);
    localDataRef.current = { ...before, ...patch };
    writes.enqueue(write, success ? () => showNotice(success.message, success.action) : undefined);
  }

  useEffect(() => {
    let cancelled = false;
    let blocked = false;
    async function boot() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/local-data", {
          headers: await localApiHeaders(),
          cache: "no-store",
        });
        blocked = response.status === 409;
        if (!response.ok) throw new Error("local data unavailable");
        let data = readSnapshot(await response.json());
        if (cancelled) return;
        writes.observeFeed(response.headers.get("x-canteen-feed"));
        const legacyData = data.revision === 0 && !hasStoredLocalData(data)
          ? readLegacyBrowserData()
          : null;

        if (legacyData === "invalid") {
          showError("未能完整读取旧版浏览器资料，原资料已保留。请先检查旧版备份。");
        } else if (legacyData) {
          const imported = await writeLocalData(legacyData.data);
          if (cancelled) return;
          data = imported.data;
          writes.observeFeed(imported.feedToken);
          try {
            if (finishLegacyImport(legacyData, data)) {
              showNotice("已将旧版浏览器数据迁移到本地文件夹");
            } else {
              showError("旧版资料有变动或未完整迁移，浏览器原资料已保留，请核对。");
            }
          } catch {
            showNotice("本地文件已保存，浏览器仍保留旧版资料。");
          }
        }

        if (cancelled) return;
        applyLocalData(data);
        readyRef.current = true;
        setReadState("ready");
        if (!hasStoredLocalData(data)) {
          // A first visit alone must not turn a fresh install into a deliberate clear.
          setLoading(false);
          return;
        }
        const cachedAt = Date.parse(data.feed?.updatedAt || "");
        if (
          data.feed &&
          !data.feed.historyScholar &&
          Number.isFinite(cachedAt) &&
          Date.now() - cachedAt < 6 * 60 * 60 * 1000
        ) {
          setLoading(false);
          return;
        }
        // Boot intentionally uses the initial local snapshot exactly once.
        // eslint-disable-next-line react-hooks/immutability
        await loadFeed(false, undefined, data.subscriptions, data.feed);
      } catch {
        if (!cancelled) {
          readyRef.current = false;
          setReadState(blocked ? "blocked" : "failed");
          setLoading(false);
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
      readyRef.current = false;
      feedRequestRef.current?.abort();
      profileRequestRef.current += 1;
    };
    // Retry only on explicit request, never on a change to the loaded data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readAttempt]);

  useEffect(() => {
    let cancelled = false;
    if (readState !== "ready") return;
    async function loadLocalSettings() {
      try {
        const response = await fetch("/api/local-settings", {
          headers: await localApiHeaders(),
          cache: "no-store",
        });
        if (!response.ok) return;
        const settings = (await response.json()) as LocalSettingsStatus;
        if (!cancelled) setLocalSettings(settings);
      } catch {
        // Hosted previews do not expose portable local settings.
      }
    }
    void loadLocalSettings();
    return () => {
      cancelled = true;
    };
  }, [readState]);

  function applyReminderStatus(status: ReminderStatus, syncForm = false) {
    setReminderStatus(status);
    if (status.sessionToken) setReminderSessionToken(status.sessionToken);
    if (!reminderMigrationNoticeRef.current && status.reminderMigration?.outcome) {
      reminderMigrationNoticeRef.current = true;
      if (status.reminderMigration.outcome === "restored") {
        showNotice("邮件设置和授权码已保留");
      } else {
        const reason = status.reminderMigration.reason;
        const message = reason === "source-invalid"
          ? "旧版提醒资料有文件无法验证，当前资料未被替换。请使用“从旧版本导入数据”工具检查。"
          : reason === "source-scan-failed" || reason === "source-scan-incomplete"
            ? "无法完整查找旧版本，不能确认是否存在旧资料。当前正常资料仍可使用；需要迁移时请恢复文件夹访问后重试或使用旧版导入工具。"
          : reason === "recovery-incomplete"
            ? "资料迁移恢复未完成。请保留当前和旧版文件夹及备份，停止覆盖并人工处理；不要删除恢复记录后重试。"
          : reason === "cleanup-failed"
            ? "资料迁移操作已结束，但残留清理未完成。请保留恢复记录并检查，暂不再次迁移。"
          : reason === "write-failed"
            ? "资料迁移未能完成，无法确认恢复结果。请保留当前和旧版文件夹及备份，先检查再操作。"
          : reason === "write-failed-restored"
            ? "提醒资料未能安全写入，当前资料已恢复。请关闭应用后使用“从旧版本导入数据”工具。"
            : reason === "target-settings-present"
              ? "当前邮件设置已保留，旧版提醒资料没有自动覆盖。需要时请使用“从旧版本导入数据”工具。"
              : reason === "credential-unreadable"
                ? "已找到原授权码，但当前账户无法读取。原文件仍保留。"
                : reason === "credential-missing"
                  ? "未找到原授权码。可使用“从旧版本导入数据”工具补齐。"
                  : "无法唯一确认完整的旧版提醒资料，请使用“从旧版本导入数据”工具。";
        showError(message);
      }
    }
    const config = status.config;
    if (!config) return;
    const saved = normalizeReminderFormConfig(config);
    setSavedReminderConfig(saved);
    if (syncForm) setReminderConfig(saved);
  }

  async function loadReminderStatus(syncForm = true) {
    try {
      const token = await portableSessionToken();
      setReminderSessionToken(token);
      const response = await fetch("/api/reminders/status", {
        headers: await localApiHeaders(),
        cache: "no-store",
      });
      if (!response.ok) throw new Error("无法核对后台提醒");
      applyReminderStatus((await response.json()) as ReminderStatus, syncForm);
    } catch {
      setReminderStatus((previous) => previous ? { ...previous,
        scheduler: { ...previous.scheduler, installed: false, status: "unknown", needsMigration: false, stalePath: "" },
      } : previous);
    }
  }

  async function reminderRequest(path: string, method: string, body?: unknown) {
    const token = reminderSessionToken || await portableSessionToken();
    const response = await fetch(path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-anthropology-canteen-session": token,
      },
      cache: "no-store",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = (await response.json().catch(() => ({}))) as ReminderStatus & { message?: string };
    if (!response.ok) {
      await loadReminderStatus(false);
      throw new Error(value.message || "邮件提醒操作失败");
    }
    if (value.config || value.state) applyReminderStatus(value);
    return value;
  }

  async function saveReminderConfig() {
    setReminderSaving(true);
    try {
      const status = await reminderRequest("/api/reminders/config", "PUT", {
        provider: reminderConfig.provider,
        sender: reminderConfig.sender,
        recipient: reminderConfig.recipient,
        host: reminderConfig.host,
        port: reminderConfig.port,
        security: reminderConfig.security,
        username: reminderConfig.username || reminderConfig.sender,
        format: reminderConfig.format,
        schedule: {
          cadence: reminderConfig.cadence,
          time: reminderConfig.time,
          weekday: reminderConfig.weekday,
          monthDay: reminderConfig.monthDay,
        },
      });
      if (status.config) {
        setReminderConfig(normalizeReminderFormConfig(status.config));
      }
      showNotice("邮件提醒配置已保存到当前文件夹");
    } catch (error) {
      showError(error instanceof Error ? error.message : "配置保存失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function saveReminderCredential() {
    if (!reminderSecretInput.trim()) {
      showError("请输入邮箱授权码或应用专用密码");
      return;
    }
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/credential", "POST", { secret: reminderSecretInput.trim() });
      setReminderSecretInput("");
      showNotice("授权码已保存到系统安全存储");
    } catch (error) {
      showError(error instanceof Error ? error.message : "授权码保存失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function testReminder() {
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/test", "POST");
      showNotice("测试邮件已发送，请检查收件箱和垃圾邮件文件夹");
    } catch (error) {
      showError(error instanceof Error ? error.message : "测试邮件发送失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function enableReminder() {
    const reenable = reminderStatus?.scheduler?.status === "disabled" ||
      (reminderStatus?.scheduler?.status === "current" && !reminderStatus?.config?.enabled);
    const updatingExistingTask = reminderNeedsMigration || reminderStatus?.config?.enabled;
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/enable", "POST", { operation: reenable ? "reenable" : updatingExistingTask ? "update" : "enable" });
      showNotice(reenable ? "后台提醒已重新开启" : updatingExistingTask
        ? "后台提醒已更新到当前文件夹"
        : "后台提醒已开启；首次检查已完成，没有新文章时不会发送邮件");
    } catch (error) {
      showError(error instanceof Error ? error.message : "邮件提醒启用失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function runReminderNow() {
    setReminderSaving(true);
    try {
      const { result, state } = await reminderRequest("/api/reminders/run-now", "POST");
      if (result?.skipped || result?.warnings?.length) {
        showError(state?.lastError || "本次提醒未完成，请核对设置和上次投递结果。");
      } else showNotice("已完成一次提醒检查");
    } catch (error) {
      showError(error instanceof Error ? error.message : "提醒检查失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function confirmDelivery(decision: "received" | "retry") {
    const digest = reminderStatus?.state?.uncertainDigest;
    if (!digest || !window.confirm(decision === "received"
      ? "确认已收到上次邮件？本次摘要将记为已发送。"
      : "确定未收到上次邮件？下次检查会重试仍在关注的内容，可能收到重复邮件。")) return;
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/delivery", "POST", { digest, decision });
      showNotice(decision === "received" ? "已确认收到邮件" : "已安排下次检查时重试");
    } catch (error) {
      showError(error instanceof Error ? error.message : "无法记录核对结果");
    } finally {
      setReminderSaving(false);
    }
  }

  async function disableReminder(removeCredential = false) {
    setReminderSaving(true);
    try {
      if (removeCredential) await reminderRequest("/api/reminders/credential", "DELETE");
      else await reminderRequest("/api/reminders/disable", "POST");
      showNotice(removeCredential ? "提醒已停用，授权码已删除" : "邮件提醒已停用");
    } catch (error) {
      showError(error instanceof Error ? error.message : "邮件提醒停用失败");
    } finally {
      setReminderSaving(false);
    }
  }

  useEffect(() => {
    if (readState !== "ready") return;
    const timer = window.setTimeout(() => void loadReminderStatus(), 0);
    return () => window.clearTimeout(timer);
    // Reminder status is loaded once for the portable runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readState]);

  useEffect(() => {
    let cancelled = false;
    let session: EventSource | undefined;
    async function connectPortableSession() {
      try {
        const response = await fetch("/api/runtime-status", {
          cache: "no-store",
        });
        if (!response.ok) return;
        const status = (await response.json()) as { app?: string };
        if (cancelled || status.app !== "anthropology-canteen") return;
        session = new EventSource("/api/browser-session");
      } catch {
        // Hosted previews do not use the portable server lifecycle.
      }
    }
    void connectPortableSession();
    return () => {
      cancelled = true;
      session?.close();
    };
  }, []);

  useEffect(() => {
    const requestId = searchRequestRef.current + 1;
    searchRequestRef.current = requestId;
    searchAbortRef.current?.abort();
    if (!searchActive) return;
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const params = new URLSearchParams({
          kind: addKind,
          q: addQuery.trim(),
        });
        if (addKind === "scholar") {
          params.set("mode", scholarSearchMode);
          if (scholarInstitution.trim()) {
            params.set("institution", scholarInstitution.trim());
          }
          if (scholarTopic.trim()) params.set("topic", scholarTopic.trim());
          if (scholarHomepage.trim()) {
            params.set("homepage", scholarHomepage.trim());
          }
        }
        const response = await fetch(
          `/api/search?${params.toString()}`,
          { cache: "no-store", signal: controller.signal },
        );
        const data = (await response.json()) as {
          results?: SearchResult[];
          warnings?: string[];
          queryVariants?: string[];
          attemptedQueries?: string[];
          openAlexConfigured?: boolean;
          semanticScholarConfigured?: boolean;
        };
        if (searchRequestRef.current === requestId) {
          setSearchResults(data.results || []);
          setSearchWarnings(data.warnings || []);
          setQueryVariants(data.queryVariants || []);
          setAttemptedQueries(data.attemptedQueries || []);
          if (typeof data.openAlexConfigured === "boolean") {
            setLocalSettings((current) => ({
              ...current,
              openAlexConfigured: Boolean(data.openAlexConfigured),
            }));
          }
          if (typeof data.semanticScholarConfigured === "boolean") {
            setLocalSettings((current) => ({
              ...current,
              semanticScholarConfigured:
                data.semanticScholarConfigured,
            }));
          }
        }
      } catch (error) {
        if (
          !(error instanceof DOMException && error.name === "AbortError") &&
          searchRequestRef.current === requestId
        ) {
          setSearchResults([]);
          setSearchWarnings(["暂时无法连接公开学术索引。"]);
          setQueryVariants([]);
          setAttemptedQueries([]);
        }
      } finally {
        if (searchRequestRef.current === requestId) setSearching(false);
      }
    }, 650);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    addKind,
    addQuery,
    scholarInstitution,
    scholarSearchMode,
    scholarHomepage,
    scholarTopic,
    localSettings.openAlexConfigured,
    localSettings.semanticScholarConfigured,
    searchActive,
  ]);

  async function saveApiKey(
    provider: "openAlex" | "semanticScholar",
    remove = false,
  ) {
    const providerLabel =
      provider === "openAlex" ? "OpenAlex" : "Semantic Scholar";
    const input =
      provider === "openAlex"
        ? openAlexApiKeyInput
        : semanticScholarApiKeyInput;
    const key = remove ? "" : input.trim();
    if (!remove && key.length < 8) {
      showError(`请输入完整的 ${providerLabel} API Key`);
      return;
    }
    setApiSettingsSaving(true);
    try {
      const response = await fetch("/api/local-settings", {
        method: "PUT",
        headers: await localApiHeaders(),
        cache: "no-store",
        body: JSON.stringify({ [`${provider}ApiKey`]: key }),
      });
      if (!response.ok) throw new Error("settings unavailable");
      const settings = (await response.json()) as LocalSettingsStatus;
      setLocalSettings(settings);
      if (provider === "openAlex") setOpenAlexApiKeyInput("");
      else setSemanticScholarApiKeyInput("");
      setSearchResults([]);
      setSearchWarnings([]);
      showNotice(
        remove
          ? `已移除 ${providerLabel} API Key`
          : `${providerLabel} API Key 已保存在本地文件夹`,
      );
    } catch {
      showError("API Key 保存失败，请确认程序文件夹可写");
    } finally {
      setApiSettingsSaving(false);
    }
  }

  async function loadFeed(
    force = false,
    scholar?: string,
    sourceSubscriptions = subscriptions,
    cachedFeed: FeedResponse | null | undefined = undefined,
  ) {
    if (!readyRef.current || localDataRef.current.subscriptions !== sourceSubscriptions) return;
    feedRequestRef.current?.abort();
    const controller = new AbortController();
    feedRequestRef.current = controller;
    const current = () => readyRef.current && feedRequestRef.current === controller &&
      localDataRef.current.subscriptions === sourceSubscriptions && !controller.signal.aborted;
    setLoading(true);
    setUpdateAttempt("checking");
    setAttemptCoverage([]);
    setError("");
    try {
      const response = await fetch(`/api/feed${force ? "?refresh=1" : ""}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          subscriptions: sourceSubscriptions,
          historyScholar: scholar,
        }),
        signal: controller.signal,
      });
      const data = safeFeed(await response.json());
      if (!current()) return;
      if (!response.ok) {
        if (data) setAttemptCoverage(data.coverage || []);
        throw new Error("feed unavailable");
      }
      if (!data) throw new Error("feed unavailable");
      // Feed results describe a check. Only explicit follow operations write
      // subscriptions, including during startup and provider degradation.
      const previous = localDataRef.current;
      data.items = reuseArchivedArticleIds(data.items, {
        ...Object.fromEntries((previous.feed?.items || []).map((item) => [item.id, item])),
        ...previous.articleArchive,
      });
      setFeed(data);
      if (!scholar) overviewFeedRef.current = data;
      setAttemptCoverage(data.coverage || []);
      setUpdateAttempt("complete");
      const nextArchive = reconcileArticleArchive(
        localDataRef.current.states,
        localDataRef.current.articleArchive,
        data,
      );
      setArticleArchive(nextArchive);
      void persistLocalData({
        feed: data,
        articleArchive: nextArchive,
      });
      if (force) {
        showNotice(updateSummary(
          data.coverage || [],
          "complete",
          sourceSubscriptions,
        ).title);
      }
    } catch {
      if (!current()) return;
      setUpdateAttempt("failed");
      const cached =
        cachedFeed === undefined ? localDataRef.current.feed : cachedFeed;
      if (cached) {
        setFeed(cached);
        setError("暂时无法更新，正在显示上次保存的内容。");
      } else {
        setError("暂时无法读取学术数据，请稍后再试。");
      }
    } finally {
      if (current()) {
        feedRequestRef.current = null;
        setLoading(false);
      }
    }
  }

  function saveSubscriptions(next: Subscriptions, message: string) {
    feedRequestRef.current?.abort();
    feedRequestRef.current = null;
    setLoading(false);
    setUpdateAttempt("idle");
    setAttemptCoverage(null);
    setSubscriptions(next);
    persistLocalData({ subscriptions: next }, undefined, { message });
  }

  function findCachedProfile(result: SearchResult | Scholar) {
    return resolveProfile(localDataRef.current.scholarProfiles, result).profile;
  }

  function saveCachedProfile(
    candidate: SearchResult,
    works: ScholarWork[],
    updatedAt = new Date().toISOString(),
    complete = true,
  ) {
    const profiles = localDataRef.current.scholarProfiles;
    const match = resolveProfile(profiles, candidate);
    const key = match.key || scholarIdentityKey(candidate);
    const existing = match.profile;
    if (match.ambiguous || (profiles[key] && !existing)) {
      setError("已有档案与当前身份不一致，请核对。原档案已保留。");
      return;
    }
    // An index may omit earlier works or a secondary identifier. Keep that
    // evidence on the original record and allow another lookup in that case.
    const mergedWorks = mergeProfileWorks(works, existing?.works);
    const old = existing?.candidate;
    const retain = (fresh: string[] = [], prior: string[] = []) => [...new Set([...fresh, ...prior])];
    const openAlexIds = retain(candidate.openAlexIds, old?.openAlexIds);
    const semanticScholarIds = retain(candidate.semanticScholarIds, old?.semanticScholarIds);
    const partial = !complete || mergedWorks.length > works.length ||
      openAlexIds.length > (candidate.openAlexIds?.length || 0) ||
      semanticScholarIds.length > (candidate.semanticScholarIds?.length || 0);
    const profile = {
      candidate: {
        ...old,
        ...candidate,
        openAlexIds,
        semanticScholarIds,
        orcid: candidate.orcid || old?.orcid,
        verifiedWorkDois: retain(candidate.verifiedWorkDois, old?.verifiedWorkDois),
        representativeWorks: mergedWorks.slice(0, 100),
      },
      works: mergedWorks,
      updatedAt,
      complete: !partial,
    };
    const nextProfiles = { ...profiles, [key]: profile };
    setScholarProfiles(nextProfiles);
    persistLocalData({ scholarProfiles: nextProfiles });
    return profile;
  }

  function updateArticle(
    articleOrId: Article | string,
    patch: Partial<ArticleState>,
    success?: Notice,
  ) {
    const id = typeof articleOrId === "string" ? articleOrId : articleOrId.id;
    const nextStates = {
      ...localDataRef.current.states,
      [id]: {
        ...(localDataRef.current.states[id] || defaultArticleState()),
        ...patch,
      },
    };
    const suppliedArticle =
      typeof articleOrId === "string" ? null : safeArticle(articleOrId);
    const archiveSource = suppliedArticle
      ? { ...localDataRef.current.articleArchive, [id]: suppliedArticle }
      : localDataRef.current.articleArchive;
    const nextArchive = reconcileArticleArchive(
      nextStates,
      archiveSource,
      localDataRef.current.feed,
    );
    setStates(nextStates);
    setArticleArchive(nextArchive);
    void persistLocalData({
      states: nextStates,
      articleArchive: nextArchive,
    }, [id], success);
  }

  function ignoreArticle(article: Article) {
    updateArticle(article, { ignored: true }, {
      message: "已忽略这篇文章",
      action: {
        label: "撤销",
        run: () => updateArticle(article, { ignored: false }),
      },
    });
  }

  function scholarFromResult(result: SearchResult): Scholar {
    const displayLabel = formatScholarDisplayName(result.label);
    const openAlexIds = [
      ...(result.openAlexIds || []),
      ...(result.externalIds?.openAlex
        ? [result.externalIds.openAlex]
        : []),
    ]
      .map((id) => cleanExternalId(id, /^A\d+$/))
      .filter((id, index, all) => Boolean(id) && all.indexOf(id) === index);
    const semanticScholarIds = [
      ...(result.semanticScholarIds || []),
      ...(result.externalIds?.semanticScholar
        ? [result.externalIds.semanticScholar]
        : []),
    ].filter((id, index, all) => Boolean(id) && all.indexOf(id) === index);
    const orcid =
      cleanOrcid(result.orcid || result.externalIds?.orcid) || undefined;
    const institutions = [
      ...(result.institutions || []),
      ...(result.institution ? [result.institution] : []),
    ].filter(
      (item, index, all) => Boolean(item) && all.indexOf(item) === index,
    );
    const subscriptionId =
      result.candidateId ||
      (orcid && `orcid:${orcid}`) ||
      (openAlexIds[0] && `openalex:${openAlexIds[0]}`) ||
      (semanticScholarIds[0] &&
        `semantic:${semanticScholarIds[0]}`) ||
      `limited:${displayLabel.toLowerCase()}:${
        (result.institution || "").toLowerCase()
      }`;
    return {
      subscriptionId,
      label: displayLabel,
      aliases: result.aliases || [],
      openAlexIds,
      semanticScholarIds,
      institution:
        result.institution || institutions[0] || "单位待确认",
      institutions,
      profileUrl: result.profileUrl || result.profileUrls?.[0],
      profileUrls: result.profileUrls,
      institutionalProfileUrl: result.institutionalProfileUrl,
      institutionalProfileVerifiedAt:
        result.institutionalProfileVerifiedAt,
      institutionalEvidence: result.institutionalEvidence || [],
      orcid,
      worksCount: result.worksCount,
      researchAreas: result.researchAreas,
      verifiedWorkDois: [
        ...(result.verifiedWorkDois || []),
        ...(result.representativeWorks || []).map((work) => work.doi || ""),
      ].filter(
        (doi, index, all) => Boolean(doi) && all.indexOf(doi) === index,
      ),
      sources: result.sources,
      trackingStatus:
        openAlexIds.length || semanticScholarIds.length || orcid
          ? "verified"
          : "limited",
      followedAt: new Date().toISOString(),
      identityCheckedAt: new Date().toISOString(),
      mergedRecordCount: result.mergedRecordCount || 1,
      mergeConfidence:
        result.mergeConfidence ||
        (orcid
          ? "verified"
          : openAlexIds.length || semanticScholarIds.length
            ? "high"
            : "unconfirmed"),
      mergeEvidence: result.mergeEvidence || [],
    };
  }

  function scholarRecordsMatch(result: SearchResult | Scholar, item: Scholar) {
    return compareScholars(result, item) === "same";
  }

  function isScholarFollowed(result: SearchResult | Scholar) {
    return subscriptions.scholar.some((item) =>
      scholarRecordsMatch(result, item),
    );
  }

  function followScholar(result: SearchResult, closeModal = true) {
    if (isScholarFollowed(result)) {
      showNotice("这位学者已经在关注列表中");
      return;
    }
    const scholar = scholarFromResult(result);
    if (subscriptions.scholar.some((person) => person.subscriptionId === scholar.subscriptionId)) {
      showError("已有相同的关注标识，身份信息尚待核对。请检查 ORCID 或通过代表作确认。");
      return;
    }
    const next = {
      ...subscriptions,
      scholar: [...subscriptions.scholar, scholar],
    };
    saveSubscriptions(next, scholar.trackingStatus === "verified"
      ? "已添加到你的关注"
      : "已添加到关注，自动更新可能不完整");
    saveCachedProfile(
      result,
      result.representativeWorks || [],
      new Date().toISOString(),
      false,
    );
    void loadFeed(false, undefined, next);
    if (closeModal) {
      setAddOpen(false);
      setAddQuery("");
      setSearchResults([]);
    }
  }

  function saveManualScholar() {
    const name = manualScholarName.trim();
    const homepage = scholarHomepage.trim() || addQuery.trim();
    if (name.length < 2 || !/^https?:\/\//i.test(homepage)) {
      showError("请填写学者姓名和完整主页网址");
      return;
    }
    followScholar({
      candidateId: "manual:" + crypto.randomUUID(),
      label: name,
      value: homepage,
      institution: scholarInstitution.trim() || "单位待确认",
      institutions: scholarInstitution.trim()
        ? [scholarInstitution.trim()]
        : [],
      researchAreas: scholarTopic.trim() ? [scholarTopic.trim()] : [],
      profileUrl: homepage,
      profileUrls: [homepage],
      institutionalProfileUrl: homepage,
      institutionalEvidence: ["使用者保存的机构个人主页，尚待在线核验"],
      sources: ["人工核验主页"],
      trackingStatus: "limited",
    });
  }

  async function openScholarProfile(result: SearchResult) {
    const requestId = profileRequestRef.current + 1;
    profileRequestRef.current = requestId;
    const { profile: cached, ambiguous } = resolveProfile(localDataRef.current.scholarProfiles, result);
    const requestResult = result;
    setAddOpen(false);
    setActiveSubscription(null);
    setHistoryScholar(undefined);
    setFilter("scholar");
    if (ambiguous) {
      setProfileLoading(false);
      setProfile({ candidate: result, works: result.representativeWorks || [] });
      setError("学者身份待核对。多份档案的标识互相冲突，已保留原资料。");
      return;
    }
    if (cached) {
      setProfile({
        candidate: { ...cached.candidate, ...requestResult },
        works: cached.works,
      });
      const cachedAt = Date.parse(cached.updatedAt);
      if (
        cached.complete &&
        Number.isFinite(cachedAt) &&
        new Date().getTime() - cachedAt < 24 * 60 * 60 * 1000
      ) {
        setProfileLoading(false);
        return;
      }
    }
    const hasStableIdentity =
      requestResult.openAlexIds?.length ||
      requestResult.semanticScholarIds?.length ||
      requestResult.externalIds?.openAlex ||
      requestResult.externalIds?.semanticScholar ||
      requestResult.orcid ||
      requestResult.externalIds?.orcid;
    if (!hasStableIdentity && requestResult.representativeWorks?.length) {
      saveCachedProfile(
        requestResult,
        requestResult.representativeWorks,
      );
      setProfile({
        candidate: requestResult,
        works: requestResult.representativeWorks,
      });
      return;
    }
    setProfileLoading(!cached);
    setError("");
    try {
      const params = new URLSearchParams();
      const openAlexIds = [
        ...(requestResult.openAlexIds || []),
        ...(requestResult.externalIds?.openAlex
          ? [requestResult.externalIds.openAlex]
          : []),
      ].filter((id, index, all) => Boolean(id) && all.indexOf(id) === index);
      const semanticScholarIds = [
        ...(requestResult.semanticScholarIds || []),
        ...(requestResult.externalIds?.semanticScholar
          ? [requestResult.externalIds.semanticScholar]
          : []),
      ].filter((id, index, all) => Boolean(id) && all.indexOf(id) === index);
      openAlexIds.forEach((id) => params.append("openAlexId", id));
      semanticScholarIds.forEach((id) =>
        params.append("semanticScholarId", id),
      );
      (requestResult.verifiedWorkDois || [])
        .slice(0, 40)
        .forEach((doi) => params.append("workDoi", doi));
      if (requestResult.orcid || requestResult.externalIds?.orcid) {
        params.set(
          "orcid",
          requestResult.orcid ||
            requestResult.externalIds?.orcid ||
            "",
        );
      }
      params.set("name", requestResult.label);
      const response = await fetch(
        `/api/scholar-profile?${params.toString()}`,
        { cache: "no-store" },
      );
      if (requestId !== profileRequestRef.current) return;
      if (!response.ok) throw new Error("profile unavailable");
      const data = (await response.json()) as {
        candidate?: SearchResult | null;
        candidates?: SearchResult[];
        works?: ScholarWork[];
        needsConfirmation?: boolean;
        warnings?: string[];
      };
      if (requestId !== profileRequestRef.current) return;
      if ((data.candidate && (compareScholars(requestResult, data.candidate) !== "same" ||
            (cached && compareScholars(cached.candidate, data.candidate) !== "same"))) ||
          (data.needsConfirmation && !data.candidates?.length)) {
        setProfile({
          candidate: requestResult,
          works: cached?.works || requestResult.representativeWorks || [],
        });
        setError(["学者身份待核对，已保留原资料。", ...(data.warnings || [])].join(" "));
        return;
      }
      if (data.candidate && !data.needsConfirmation) {
        const enrichedCandidate: SearchResult = {
          ...requestResult,
          ...data.candidate,
          institutionalProfileUrl:
            data.candidate.institutionalProfileUrl ||
            requestResult.institutionalProfileUrl,
          institutionalProfileVerifiedAt:
            data.candidate.institutionalProfileVerifiedAt ||
            requestResult.institutionalProfileVerifiedAt,
          institutionalEvidence: [
            ...new Set([
              ...(requestResult.institutionalEvidence || []),
              ...(data.candidate.institutionalEvidence || []),
            ]),
          ],
          profileUrls: [
            ...new Set([
              ...(requestResult.profileUrls || []),
              ...(data.candidate.profileUrls || []),
            ]),
          ],
        };
        // Viewing a profile updates its cache only. A follow is an explicit action.
        const works = data.works || enrichedCandidate.representativeWorks || [];
        const saved = saveCachedProfile(enrichedCandidate, works, undefined, !data.warnings?.length);
        if (saved && !saved.complete) {
          setError(["档案仅部分更新，已保留原有资料。", ...(data.warnings || [])].join(" "));
        }
        setProfile({ candidate: enrichedCandidate, works: saved?.works || works });
      } else if (data.candidates?.length) {
        setAddKind("scholar");
        setScholarSearchMode("name");
        setAddQuery(requestResult.label);
        setSearchResults(data.candidates);
        setSearchWarnings(data.warnings || []);
        setAuthorContextName(requestResult.label);
        openAddModal();
      } else {
        setProfile({
          candidate: requestResult,
          works: requestResult.representativeWorks || [],
        });
        setFilter("scholar");
      }
    } catch {
      if (requestId !== profileRequestRef.current) return;
      if (!cached) {
        setProfile({
          candidate: requestResult,
          works: requestResult.representativeWorks || [],
        });
      }
      setFilter("scholar");
      setError(
        cached
          ? "暂时无法更新，正在显示文件夹中保存的学者档案。"
          : "暂时无法补充学者档案，正在显示已有身份信息。",
      );
    } finally {
      if (requestId === profileRequestRef.current) setProfileLoading(false);
    }
  }

  function rememberDialogTrigger(target: ElementRef<HTMLElement>) {
    if (document.activeElement instanceof HTMLElement) {
      target.current = document.activeElement;
    }
  }

  function openAddModal() {
    rememberDialogTrigger(addReturnFocusRef);
    setAddOpen(true);
  }

  function openReminderModal() {
    rememberDialogTrigger(reminderReturnFocusRef);
    setReminderOpen(true);
  }

  function closeReminderModal() {
    if (
      reminderDirty &&
      !window.confirm("放弃尚未保存或测试的邮件提醒修改？")
    ) {
      return;
    }
    setReminderConfig(savedReminderConfig);
    setReminderSecretInput("");
    setReminderOpen(false);
  }

  function closeAddModal() {
    setAddOpen(false);
    setAddQuery("");
    setSearchResults([]);
    setSearchWarnings([]);
    setQueryVariants([]);
    setAttemptedQueries([]);
    setAuthorContextName("");
    setManualScholarName("");
    setScholarHomepage("");
    setApiSettingsOpen(false);
    setOpenAlexApiKeyInput("");
    setSemanticScholarApiKeyInput("");
  }

  async function openArticleAuthor(author: ArticleAuthor, article: Article) {
    const hasStableIdentity =
      author.openAlexId || author.semanticScholarId || author.orcid;
    if (hasStableIdentity) {
      await openScholarProfile({
        candidateId:
          (author.orcid && `orcid:${cleanOrcid(author.orcid)}`) ||
          (author.openAlexId && `openalex:${author.openAlexId}`) ||
          (author.semanticScholarId &&
            `semantic:${author.semanticScholarId}`) ||
          undefined,
        label: author.name,
        value:
          author.openAlexId ||
          author.semanticScholarId ||
          author.orcid ||
          author.name,
        openAlexIds: author.openAlexId ? [author.openAlexId] : [],
        semanticScholarIds: author.semanticScholarId
          ? [author.semanticScholarId]
          : [],
        orcid: author.orcid,
        externalIds: {
          openAlex: author.openAlexId,
          semanticScholar: author.semanticScholarId,
          orcid: author.orcid,
        },
        trackingStatus: "verified",
      });
      return;
    }

    setAddKind("scholar");
    setScholarSearchMode("work");
    setAuthorContextName(author.name);
    setManualScholarName(author.name);
    setAddQuery(article.doi || article.title);
    setSearchResults([]);
    setSearchWarnings([]);
    openAddModal();
  }

  function addSubscription(result?: SearchResult) {
    if (addKind === "keyword") {
      if (!keywordSuggestion) return;
      if (
        subscriptions.keyword.some(
          (item) => item.root === keywordSuggestion.root,
        )
      ) {
        showNotice("这个词根及其变体已经在关注列表中");
        return;
      }
      const next = {
        ...subscriptions,
        keyword: [...subscriptions.keyword, keywordSuggestion],
      };
      saveSubscriptions(next, "已添加到你的关注");
      void loadFeed(false, historyScholar, next);
    } else if (addKind === "journal" && result) {
      if (subscriptions.journal.some((item) => journalId(item.issn) === journalId(result.value))) {
        showNotice("这本期刊已经在关注列表中");
        return;
      }
      const next = {
        ...subscriptions,
        journal: [
          ...subscriptions.journal,
          {
            label: result.label,
            issn: result.value,
            followedAt: new Date().toISOString(),
          },
        ],
      };
      saveSubscriptions(next, "已添加到你的关注");
      void loadFeed(false, undefined, next);
    } else if (addKind === "scholar" && result) {
      followScholar(result);
      return;
    } else {
      return;
    }
    setAddOpen(false);
    setAddQuery("");
    setSearchResults([]);
  }

  function removeSubscription(kind: MatchKind, label: string, id?: string) {
    if (kind === "journal" &&
        (!id || subscriptions.journal.filter((item) => journalId(item.issn) === id).length !== 1)) {
      showError("无法唯一确认这本期刊的 ISSN，请先核对期刊资料。");
      return;
    }
    profileRequestRef.current += 1;
    setProfileLoading(false);
    const next: Subscriptions =
      kind === "journal"
        ? {
            ...subscriptions,
            journal: subscriptions.journal.filter((item) => journalId(item.issn) !== id),
          }
        : kind === "scholar"
          ? {
              ...subscriptions,
              scholar: subscriptions.scholar.filter(
                (item) =>
                  id
                    ? item.subscriptionId !== id
                    : item.label !== label,
              ),
            }
          : {
              ...subscriptions,
              keyword: subscriptions.keyword.filter(
                (item) => item.root !== id,
              ),
            };
    saveSubscriptions(next, "已从关注列表移除");
    if (
      activeSubscription?.kind === kind &&
      (activeSubscription.id
        ? activeSubscription.id === id
        : activeSubscription.label === label)
    ) {
      setActiveSubscription(null);
      setFilter("all");
      setHistoryScholar(undefined);
    }
    void loadFeed(false, undefined, next);
  }

  async function selectSubscription(
    kind: MatchKind,
    label: string,
    id?: string,
  ) {
    profileRequestRef.current += 1;
    setProfileLoading(false);
    setProfile(null);
    setFilter(kind);
    setActiveSubscription({ kind, label, id });
    if (kind !== "scholar" && historyScholar) {
      setHistoryScholar(undefined);
      await loadFeed();
    }
  }

  async function selectFilter(nextFilter: Filter) {
    profileRequestRef.current += 1;
    setProfileLoading(false);
    setProfile(null);
    setFilter(nextFilter);
    setActiveSubscription(null);
    if (historyScholar) {
      setHistoryScholar(undefined);
      await loadFeed();
    }
  }

  async function translateAbstract(article: Article) {
    if (!article.abstract) {
      showNotice("这条记录没有可翻译的摘要");
      return;
    }
    setTranslating(article.id);
    try {
      const response = await fetch("/api/translate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: article.abstract }),
      });
      const data = (await response.json()) as {
        translation?: string;
        message?: string;
      };
      if (!response.ok || !data.translation) {
        showError(data.message || "中文翻译暂时不可用");
        return;
      }
      const next = {
        ...localDataRef.current.translations,
        [article.id]: data.translation!,
      };
      setTranslations(next);
      persistLocalData({ translations: next }, [article.id], { message: "已生成中文摘要" });
    } catch {
      showError("中文翻译暂时不可用");
    } finally {
      setTranslating(null);
    }
  }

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
  const scholarCards = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return subscriptions.scholar
      .map((scholar) => {
        const attributed = associations.byScholar.get(scholar.subscriptionId) || [];
        const cachedProfile = resolveProfile(scholarProfiles, scholar).profile;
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
        const articles = [...attributed, ...cachedArticles]
          .filter((article) => !states[article.id]?.ignored)
          .filter(
            (article, index, all) =>
              all.findIndex(
                (item) =>
                  item.id === article.id ||
                  (item.doi && item.doi === article.doi),
              ) === index,
          )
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
      })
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
  }, [associations, query, scholarProfiles, states, subscriptions]);

  const unreadCount = (feed?.items || []).filter(
    (article) =>
      associations.fresh.has(article) &&
      !states[article.id]?.read &&
      !states[article.id]?.ignored,
  ).length;
  const savedCount = Object.values(states).filter(
    (state) => state.saved && !state.ignored,
  ).length;
  const ignoredCount = Object.values(states).filter(
    (state) => state.ignored,
  ).length;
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
  const healthCoverage = attemptCoverage ?? feed?.coverage ?? [];
  const update = updateSummary(
    healthCoverage,
    updateAttempt,
    subscriptions,
  );
  const failedProviders = [...new Set(
    update.coverage.flatMap((entry) =>
      entry.providers
        .filter((provider) => provider.status === "failed")
        .map((provider) => providerLabel(provider.provider)),
    ),
  )];
  const lastSuccessfulUpdate = feed?.updatedAt && Number.isFinite(
    Date.parse(feed.updatedAt),
  )
    ? new Date(feed.updatedAt).toLocaleString("zh-CN")
    : "尚未成功取得数据";
  const currentScholar =
    profile
      ? scholarFromResult(profile.candidate)
      : activeSubscription?.kind === "scholar"
      ? subscriptions.scholar.find(
          (item) =>
            (activeSubscription.id &&
              item.subscriptionId === activeSubscription.id) ||
            (!activeSubscription.id &&
              item.label === activeSubscription.label),
        ) ||
        feed?.scholars?.find(
          (item) =>
            (activeSubscription.id &&
              item.subscriptionId === activeSubscription.id) ||
            (!activeSubscription.id &&
              item.label === activeSubscription.label),
        )
      : undefined;
  const currentProfileFollowed = profile
    ? followedProfile(subscriptions.scholar, profile.candidate)
    : currentScholar;
  const normalizedReminderConfig = normalizeReminderFormConfig(reminderConfig);
  const reminderConfigDirty =
    reminderConfigKey(normalizedReminderConfig) !==
    reminderConfigKey(savedReminderConfig);
  const reminderCredentialDirty = reminderSecretInput.trim().length > 0;
  const reminderDirty = reminderConfigDirty || reminderCredentialDirty;
  const reminderEmailReady = Boolean(
    reminderStatus?.config?.sender && reminderStatus?.config?.recipient,
  );
  const reminderFormSaved = reminderEmailReady && !reminderConfigDirty;
  const reminderCredentialReady = Boolean(
    reminderStatus?.credentialConfigured,
  );
  const reminderCredentialStatus = reminderStatus?.credentialStatus || (
    reminderCredentialReady ? "configured" : "missing"
  );
  const reminderCredentialWasExpected = Boolean(
    reminderCredentialStatus === "missing" &&
    reminderStatus?.reminderMigration?.outcome === "manual-import-required",
  );
  const savedReminderTestReady = Boolean(reminderStatus?.tested);
  const reminderTestReady = savedReminderTestReady && !reminderDirty;
  const reminderEnabled = Boolean(
    reminderStatus?.config?.enabled && reminderStatus?.scheduler?.installed && reminderStatus?.scheduler?.status === "current",
  );
  const reminderNeedsMigration = Boolean(
    reminderStatus?.scheduler?.needsMigration || reminderStatus?.scheduler?.stalePath,
  );
  const reminderRecoveryRequired = reminderStatus?.scheduler?.status === "recovery-required";
  const reminderSystemStatus = reminderStatus?.scheduler?.status;
  const reminderStatusUnknown = !["current", "stale", "missing", "disabled", "recovery-required"].includes(reminderSystemStatus || "");
  const reminderStatusTitle = reminderRecoveryRequired ? "后台提醒恢复未完成"
    : reminderStatusUnknown ? "无法核对后台提醒"
      : reminderSystemStatus === "disabled" ? "后台提醒已停用"
        : reminderSystemStatus === "missing" ? "后台提醒任务不存在"
          : reminderSystemStatus === "stale" ? "后台提醒需要更新"
            : reminderEnabled ? "邮件提醒正在运行" : "后台提醒已停用";
  const reminderProviderGuidance =
    REMINDER_PROVIDER_GUIDANCE[reminderConfig.provider] ||
    REMINDER_PROVIDER_GUIDANCE.custom;

  useDialogFocus(
    addOpen,
    addDialogRef,
    addInitialFocusRef,
    addReturnFocusRef,
    closeAddModal,
  );
  useDialogFocus(
    reminderOpen,
    reminderDialogRef,
    reminderInitialFocusRef,
    reminderReturnFocusRef,
    closeReminderModal,
  );

  async function openScholar(scholar: Scholar) {
    const cached = findCachedProfile(scholar);
    const feedWorks = (associations.byScholar.get(scholar.subscriptionId) || [])
      .map((article): ScholarWork => ({
        id: article.id,
        doi: article.doi,
        title: article.title,
        year: Number.parseInt(article.publishedAt.slice(0, 4), 10) || undefined,
        venue: article.venue,
        url: article.url,
        abstract: article.abstract,
      }));
    await openScholarProfile({
      ...scholar,
      candidateId: scholar.subscriptionId,
      value: scholar.subscriptionId,
      representativeWorks: cached?.works.length
        ? cached.works
        : feedWorks,
    });
  }

  function markScholarArticlesRead(
    scholar: Scholar,
    articleIds: string[],
  ) {
    if (articleIds.length === 0) return;
    const nextStates = { ...localDataRef.current.states };
    for (const id of articleIds) {
      nextStates[id] = {
        ...(nextStates[id] || defaultArticleState()),
        read: true,
      };
    }
    setStates(nextStates);
    persistLocalData({ states: nextStates }, articleIds, {
      message: `已将 ${scholar.label} 的 ${articleIds.length} 篇新文章标为已读`,
    });
  }

  async function resetToScholarOverview() {
    profileRequestRef.current += 1;
    const needsFeedReset = Boolean(
      historyScholar || localDataRef.current.feed?.historyScholar,
    );
    setProfile(null);
    setProfileLoading(false);
    setActiveSubscription(null);
    setHistoryScholar(undefined);
    setFilter("all");
    setQuery("");
    setError("");
    if (needsFeedReset) {
      const cachedOverview = overviewFeedRef.current;
      setFeed(cachedOverview);
      setAttemptCoverage(cachedOverview?.coverage || null);
      await loadFeed(false, undefined, subscriptions, cachedOverview);
    }
  }

  if (readState !== "ready") {
    const reading = readState === "reading";
    return (
      <main className="app-shell" aria-busy={reading}>
        <header className="topbar">
          <div className="brand"><span className="brand-mark">AC</span><strong>ANTHROPOLOGY CANTEEN</strong></div>
        </header>
        <div className="workspace">
          <aside className="sidebar" aria-label="关注与筛选">
            <div className="sidebar-note">学者动态 · 期刊更新 · 关键词命中</div>
          </aside>
          {reading ? <section className="feed">正在读取本地资料…</section> : (
            <section className="feed">
              <div className="error-banner" role="alert">
                <h2>无法读取文件夹内的本地数据</h2>
                <p>{readState === "blocked"
                  ? "资料可能正在迁移或等待恢复。请保留新旧文件夹、备份和恢复记录，确认恢复完成后再试。"
                  : "请确认程序已完整解压，文件夹可读写。若问题持续，请先备份整个 data 文件夹，保留原文件和备份。"}</p>
                <p>读取成功前，页面不会更新或保存资料。</p>
                <button type="button" className="primary-button" onClick={() => {
                  portableSessionTokenPromise = null;
                  setReadState("reading");
                  setReadAttempt((attempt) => attempt + 1);
                }}>重新读取</button>
              </div>
            </section>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <button
          type="button"
          className="brand"
          aria-label="返回学者动态"
          onClick={() => void resetToScholarOverview()}
        >
          <span className="brand-mark">AC</span>
          <strong>ANTHROPOLOGY CANTEEN</strong>
        </button>
        <div className="topbar-actions">
          <label className="search">
            <span aria-hidden="true">⌕</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索题目、作者或主题"
              aria-label="搜索文章"
            />
          </label>
          <button
            className="refresh-button"
            onClick={() => void loadFeed(true, historyScholar)}
            disabled={loading}
          >
            <span className={loading ? "spin" : ""} aria-hidden="true">↻</span>
            {loading ? "检查中" : "检查更新"}
          </button>
          {reminderStatus && (
            <button
              className="refresh-button"
              onClick={openReminderModal}
              title="设置每日、每周或每月邮件提醒"
            >
              {reminderEnabled ? "邮件提醒已开" : "邮件提醒"}
            </button>
          )}
        </div>
      </header>

      {writes.state instanceof SaveError ? (
        <div className="write-warning" role="alert">
          <span><strong>本页有未保存的修改。</strong>{writes.state.message} 关闭页面前请重试。</span>
          <button type="button" onClick={writes.retry}>重试保存</button>
          {writes.state.conflict && <button type="button" onClick={writes.reload}>重新读取</button>}
        </div>
      ) : writes.stale ? (
        <div className="write-warning" aria-live="polite">
          <span>其他页面或后台已更改资料。本次检查未替换原有缓存。</span>
          <button type="button" disabled={writes.state === "saving"} onClick={writes.reload}>重新读取</button>
        </div>
      ) : null}

      <div className="workspace">
        <aside className="sidebar" aria-label="关注与筛选" tabIndex={0}>
          <nav className="filter-nav" aria-label="信息流筛选">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                className={filter === item.id && !activeSubscription ? "active" : ""}
                onClick={() => void selectFilter(item.id)}
              >
                <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                {item.label}
                {item.id === "all" && <em>{unreadCount}</em>}
                {item.id === "saved" && savedCount > 0 && <em>{savedCount}</em>}
                {item.id === "ignored" && ignoredCount > 0 && (
                  <em>{ignoredCount}</em>
                )}
              </button>
            ))}
          </nav>

          <div className="divider" />

          <section className="subscriptions">
            <div className="section-heading">
              <span>我的关注</span>
              <button
                aria-label="添加关注项"
                title="搜索并添加关注"
                onClick={openAddModal}
              >
                ＋
              </button>
            </div>
            <SubscriptionGroup
              title="学者"
              items={subscriptions.scholar.map((item) => ({
                id: item.subscriptionId,
                label: item.label,
              }))}
              kind="scholar"
              activeId={activeSubscription?.id}
              onSelect={(item) => {
                const scholar = subscriptions.scholar.find(
                  (candidate) => candidate.subscriptionId === item.id,
                );
                if (scholar) void openScholar(scholar);
              }}
              onRemove={(item) =>
                removeSubscription("scholar", item.label, item.id)
              }
            />
            <SubscriptionGroup
              title="期刊"
              items={journalItems}
              kind="journal"
              activeId={activeSubscription?.kind === "journal" ? activeSubscription.id : undefined}
              onSelect={(item) =>
                void selectSubscription("journal", item.label, item.id)
              }
              onRemove={(item) =>
                removeSubscription("journal", item.label, item.id)
              }
            />
            <SubscriptionGroup
              title="关键词"
              items={subscriptions.keyword.map((item) => ({
                id: item.root,
                label: keywordGroupLabel(item),
              }))}
              kind="keyword"
              activeId={activeSubscription?.kind === "keyword" ? activeSubscription.id : undefined}
              onSelect={(item) =>
                void selectSubscription("keyword", item.label, item.id)
              }
              onRemove={(item) =>
                removeSubscription("keyword", item.label, item.id)
              }
            />
          </section>

          <div className="sidebar-note">
            <span className="pulse-dot" />
            <div>
              <strong aria-live="polite">
              {writes.state === "saving" ? "正在保存到当前文件夹…"
                : writes.state instanceof SaveError ? "修改未保存"
                : writes.state === "saved" && !writes.stale ? "已保存到当前文件夹"
                : "配置保存在当前文件夹"}
            </strong>
              <small>无需账号，复制自己的文件夹即可带走</small>
            </div>
          </div>
        </aside>

        <section className="feed">
          <div className="feed-heading">
            <div>
              <p className="eyebrow">
                {new Intl.DateTimeFormat("zh-CN", {
                  month: "long",
                  day: "numeric",
                  weekday: "long",
                }).format(new Date())}
              </p>
              <h1>
                {profile?.candidate.label ||
                  activeSubscription?.label ||
                  (filter === "all"
                    ? "学者动态"
                    : filter === "journal"
                      ? "期刊更新"
                      : filter === "keyword"
                        ? "关键词命中"
                        : filter === "saved"
                          ? "已收藏"
                          : "已忽略")}
              </h1>
              <p>
                {isScholarOverview
                  ? "按最近发表时间排列，共关注 "
                  : historyScholar
                  ? "正在展示该学者可检索到的历史发表，共 "
                  : activeSubscription
                    ? `仅显示该${kindLabel(activeSubscription.kind)}下的内容，共 `
                    : "从你的关注网络中发现 "}
                <strong>
                  {profile
                    ? profile.works.length
                    : filter === "saved" || filter === "ignored"
                      ? visibleItems.length
                    : feed
                    ? isScholarOverview
                      ? scholarCards.length
                      : visibleItems.length
                    : "—"}
                </strong>
                {isScholarOverview ? " 位学者" : " 条记录"}
              </p>
            </div>
            <div className="feed-status">
              <span className={feed?.source === "live" ? "live" : "fallback"} />
              公开学术数据
            </div>
          </div>

          <section className="update-health-compact" aria-label="更新情况摘要">
            <UpdateDetails update={update} failedProviders={failedProviders} lastSuccessfulUpdate={lastSuccessfulUpdate} />
          </section>

          {currentScholar && (
            <button
              type="button"
              className="scholar-overview-return"
              onClick={() => void resetToScholarOverview()}
            >
              ← 返回学者动态
            </button>
          )}

          {currentScholar && (
            <section className="scholar-profile">
              <div className="scholar-monogram" aria-hidden="true">
                {currentScholar.label
                  .split(/\s+/)
                  .map((part) => part[0])
                  .slice(0, 2)
                  .join("")}
              </div>
              <div className="scholar-profile-content">
                <p>
                  {currentScholar.trackingStatus === "verified"
                    ? "已连接稳定索引记录"
                    : "身份仍需核验"}
                </p>
                <h2>{currentScholar.label}</h2>
                <strong>{currentScholar.institution}</strong>
                {(currentScholar.mergedRecordCount || 1) > 1 ? (
                  <small className="merge-summary">
                    已整合 {currentScholar.mergedRecordCount} 条索引记录
                    {currentScholar.mergeEvidence?.length
                      ? `；依据：${currentScholar.mergeEvidence
                          .slice(0, 3)
                          .join("、")}`
                      : ""}
                  </small>
                ) : null}
                <small>
                  公开索引约收录{" "}
                  {currentScholar.worksCount?.toLocaleString("zh-CN") || "—"}{" "}
                  条成果；下方合并展示历史发表与近期更新。
                </small>
                {currentScholar.trackingStatus === "limited" && (
                  <small className="tracking-warning">
                    档案已保存，但尚未确认学术索引 ID 或可解析代表作，自动更新可能不完整。
                  </small>
                )}
                {currentScholar.identityNeedsReview && (
                  <small className="tracking-warning">
                    旧版自动合并出的多个作者 ID 已被隔离。请用代表作或机构个人主页重新搜索并确认；收藏、已读和翻译没有受到影响。
                  </small>
                )}
                {currentScholar.researchAreas?.length ? (
                  <small>
                    研究方向：{currentScholar.researchAreas.join("、")}
                  </small>
                ) : null}
                {currentScholar.institutionalProfileUrl ? (
                  <small className="institutional-verification">
                    {currentScholar.institutionalProfileVerifiedAt
                      ? "机构个人主页已核验"
                      : "已保存机构个人主页"}
                    {currentScholar.institutionalEvidence?.length
                      ? `：${currentScholar.institutionalEvidence.join("、")}`
                      : ""}
                  </small>
                ) : null}
                <nav>
                  {[
                    ...(currentScholar.profileUrls || []),
                    ...(currentScholar.profileUrl
                      ? [currentScholar.profileUrl]
                      : []),
                  ]
                    .filter(
                      (url, index, all) =>
                        /^https?:\/\//i.test(url) &&
                        all.indexOf(url) === index,
                    )
                    .slice(0, 4)
                    .map((url) => (
                      <a href={url} target="_blank" rel="noreferrer" key={url}>
                        {url.includes("openalex.org")
                          ? "OpenAlex ↗"
                          : url.includes("semanticscholar.org")
                            ? "Semantic Scholar ↗"
                            : url ===
                                currentScholar.institutionalProfileUrl
                              ? "机构个人主页 ↗"
                              : "外部档案 ↗"}
                      </a>
                    ))}
                  {currentScholar.orcid && (
                    <a
                      href={`https://orcid.org/${cleanOrcid(currentScholar.orcid)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      ORCID ↗
                    </a>
                  )}
                </nav>
              </div>
              {profile && (
                <div className="scholar-profile-actions">
                  {currentProfileFollowed ? (
                    <button
                      className="secondary-button"
                      onClick={() =>
                        removeSubscription(
                          "scholar",
                          currentProfileFollowed.label,
                          currentProfileFollowed.subscriptionId,
                        )
                      }
                    >
                      取消关注
                    </button>
                  ) : (
                    <button
                      className="primary-button"
                      onClick={() => followScholar(profile.candidate, false)}
                    >
                      关注
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {error && <div className="error-banner" role="alert">{error}</div>}
          {isScholarOverview && associations.review.size > 0 && (
            <div className="error-banner" role="status">
              {associations.review.size} 篇缓存文章的学者归属待核。未确认的关联暂不计入学者卡片，已有收藏仍可查看。
            </div>
          )}
          {feed?.warnings?.map((warning) => (
            <div className="error-banner" role="status" key={warning}>{warning}</div>
          ))}

          {profileLoading ? (
            <div className="loading-list" aria-label="正在载入学者档案">
              {[0, 1, 2].map((item) => (
                <div className="loading-card" key={item}>
                  <span /><span /><span />
                </div>
              ))}
            </div>
          ) : profile ? (
            profile.works.length ? (
              <section className="profile-publications">
                <div className="profile-publications-heading">
                  <div>
                    <p>聚合档案</p>
                    <h2>最新发表与历史成果</h2>
                  </div>
                  <span>{profile.works.length} 条</span>
                </div>
                <ol>
                  {profile.works.map((work, index) => {
                    const abstractKey = `profile:${work.id || `${work.title}-${index}`}`;
                    const abstractExpanded = Boolean(expanded[abstractKey]);
                    return (
                    <li key={work.id || `${work.title}-${index}`}>
                      <div>
                        <span>{work.year || "年份待确认"}</span>
                        {work.venue && <em>{work.venue}</em>}
                      </div>
                      <h3>
                        {work.url ? (
                          <a href={work.url} target="_blank" rel="noreferrer">
                            {work.title}
                          </a>
                        ) : (
                          work.title
                        )}
                      </h3>
                      {work.doi && <small>DOI: {work.doi}</small>}
                      {work.abstract ? (
                        <div className="profile-abstract">
                          <button
                            type="button"
                            aria-expanded={abstractExpanded}
                            onClick={() =>
                              setExpanded((current) => ({
                                ...current,
                                [abstractKey]: !current[abstractKey],
                              }))
                            }
                          >
                            {abstractExpanded ? "收起摘要" : "展开摘要"}
                          </button>
                          {abstractExpanded ? <p>{work.abstract}</p> : null}
                        </div>
                      ) : null}
                    </li>
                    );
                  })}
                </ol>
              </section>
            ) : (
              <div className="empty-state">
                <span>◎</span>
                <h2>已找到身份档案，暂未取得可展示的发表</h2>
                <p>可使用代表作、DOI 或外部档案链接再次核验。</p>
              </div>
            )
          ) : loading && !feed ? (
            <div className="loading-list" aria-label="正在加载">
              {[0, 1, 2].map((item) => (
                <div className="loading-card" key={item}>
                  <span /><span /><span />
                </div>
              ))}
            </div>
          ) : isScholarOverview ? (
            subscriptions.scholar.length === 0 ? (
              <div className="empty-state scholar-empty">
                <span>◉</span>
                <h2>从关注第一位学者开始</h2>
                <p>
                  添加学者后，首页会按最近发表时间排列学者卡片，并展示每人的最新动态与历史发表。
                </p>
                <button
                  onClick={() => {
                    setAddKind("scholar");
                    openAddModal();
                  }}
                >
                  搜索并添加学者
                </button>
              </div>
            ) : scholarCards.length === 0 ? (
              <div className="empty-state">
                <span>⌕</span>
                <h2>没有找到匹配的学者或成果</h2>
                <p>清空顶部搜索框后再试。</p>
              </div>
            ) : (
              <div className="scholar-card-grid">
                {scholarCards.map(({
                  scholar,
                  articles,
                  latest,
                  newArticleIds,
                }) => {
                  const matchedKeywordGroups = latest
                    ? latest.matches.filter(
                        (match) => match.kind === "keyword",
                      )
                    : [];
                  const keywordMatches = matchedKeywordGroups.flatMap(
                    (match) => match.terms || [match.label],
                  );
                  return (
                    <article
                      className="scholar-card"
                      key={scholar.subscriptionId}
                    >
                      <header>
                        <span className="scholar-card-monogram" aria-hidden="true">
                          {scholar.label
                            .split(/\s+/)
                            .map((part) => part[0])
                            .slice(0, 2)
                            .join("")}
                        </span>
                        <div>
                          <h2>{scholar.label}</h2>
                          <p>{scholar.institution || "单位待确认"}</p>
                        </div>
                        {latest && (
                          <time dateTime={latest.publishedAt}>
                            {relativePublicationDate(articlePublication(latest))}
                          </time>
                        )}
                      </header>

                      {scholar.researchAreas?.length ? (
                        <p className="scholar-card-areas">
                          {scholar.researchAreas.slice(0, 3).join(" · ")}
                        </p>
                      ) : null}

                      <div className="scholar-card-update-status">
                        <strong>
                          {newArticleIds.length > 0
                            ? `${newArticleIds.length} 篇关注后未读新文章`
                            : "暂无关注后未读新文章"}
                        </strong>
                        {newArticleIds.length > 0 && (
                          <button
                            type="button"
                            aria-label={`将 ${scholar.label} 的 ${newArticleIds.length} 篇新文章全部标为已读`}
                            onClick={() =>
                              markScholarArticlesRead(scholar, newArticleIds)
                            }
                          >
                            全部标为已读
                          </button>
                        )}
                      </div>

                      {latest ? (
                        <section className="scholar-latest">
                          <small>最新发表</small>
                          <h3>
                            <HighlightedText
                              text={latest.title}
                              keywords={keywordMatches}
                            />
                          </h3>
                          <p className="scholar-latest-meta">
                            {latest.venue} · {formatPublicationDate(articlePublication(latest))}
                          </p>
                          <p className="scholar-latest-abstract">
                            {latest.abstract
                              ? (
                                  <HighlightedText
                                    text={latest.abstract}
                                    keywords={keywordMatches}
                                  />
                                )
                              : "公开索引暂未收录摘要，可进入学者详情查看原文。"}
                          </p>
                          {matchedKeywordGroups.length > 0 && (
                            <div className="scholar-keyword-hits">
                              {matchedKeywordGroups.map((match) => (
                                <span key={match.label}>#{match.label}</span>
                              ))}
                            </div>
                          )}
                        </section>
                      ) : (
                        <section className="scholar-latest no-publication">
                          <small>尚未读取到发表记录</small>
                          <p>点击进入详情页后，可重新检查该学者的公开索引。</p>
                        </section>
                      )}

                      <section className="scholar-history">
                        <div>
                          <small>历史发表</small>
                          <span>{articles.length} 条已读取</span>
                        </div>
                        {articles.slice(1, 4).length > 0 ? (
                          <ol>
                            {articles.slice(1, 4).map((article) => (
                              <li key={article.id}>
                                <span>{article.title}</span>
                                <time>{formatPublicationDate(articlePublication(article))}</time>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p>更多历史成果将在进入详情时载入。</p>
                        )}
                      </section>

                      <footer className="scholar-card-actions">
                        <button
                          type="button"
                          aria-label={`查看 ${scholar.label} 的全部发表`}
                          onClick={() => void openScholar(scholar)}
                        >
                          查看全部发表
                          <span aria-hidden="true">→</span>
                        </button>
                      </footer>
                    </article>
                  );
                })}
              </div>
            )
          ) : visibleItems.length === 0 ? (
            <div className="empty-state">
              <span>⌕</span>
              <h2>没有找到匹配内容</h2>
              <p>换一个筛选条件或搜索词试试。</p>
            </div>
          ) : (
            <div className="article-list">
              {visibleItems.map((article) => {
                const state = states[article.id] || defaultArticleState();
                if (article.archiveMissing) {
                  return (
                    <article
                      className="article-card recovery-placeholder"
                      key={article.id}
                    >
                      <div className="article-meta">
                        <span className="venue">历史状态记录</span>
                      </div>
                      <h2>{article.title}</h2>
                      <p>
                        本地只找到了这条文章状态，原缓存快照已不可用。记录 ID：
                        <code>{article.id}</code>
                      </p>
                      <footer className="article-actions">
                        {state.ignored && (
                          <button
                            onClick={() =>
                              updateArticle(article.id, { ignored: false })
                            }
                          >
                            恢复文章状态
                          </button>
                        )}
                        {state.saved && (
                          <button
                            onClick={() =>
                              updateArticle(article.id, { saved: false })
                            }
                          >
                            清除收藏状态
                          </button>
                        )}
                      </footer>
                    </article>
                  );
                }
                const publishedSinceFollow = associations.fresh.has(article);
                const isExpanded = expanded[article.id];
                const keywordMatches = article.matches
                  .filter((match) => match.kind === "keyword")
                  .flatMap((match) => match.terms || [match.label]);
                return (
                  <article
                    className={`article-card ${
                      state.read || !publishedSinceFollow ? "is-read" : ""
                    }`}
                    key={article.id}
                  >
                    <div className="article-meta">
                      <span className="venue">{article.venue}</span>
                      <span>·</span>
                      <time>{relativePublicationDate(articlePublication(article))}</time>
                      {!publishedSinceFollow && (
                        <span className="before-follow-pill">关注前发表</span>
                      )}
                      <span className="type-pill">{article.type}</span>
                    </div>

                    <h2>
                      <a
                        href={article.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => updateArticle(article, { read: true })}
                      >
                        <HighlightedText
                          text={article.title}
                          keywords={keywordMatches}
                        />
                      </a>
                    </h2>

                    <div className="authors" aria-label="作者">
                      {article.authors.length ? (
                        article.authors.slice(0, 8).map((author, index) => (
                          <span key={`${author.name}-${index}`}>
                            <button
                              className="author-link"
                              onClick={() =>
                                void openArticleAuthor(author, article)
                              }
                              title={`查看 ${author.name} 的学者档案`}
                            >
                              {author.name}
                            </button>
                            {index < Math.min(article.authors.length, 8) - 1
                              ? ","
                              : ""}
                          </span>
                        ))
                      ) : (
                        <span>作者信息暂缺</span>
                      )}
                    </div>

                    <div className="match-row">
                      <span>收录原因</span>
                      {article.matches.map((match) => (
                        <span
                          key={`${match.kind}-${match.label}`}
                          className={`match-chip ${match.kind}`}
                          title={`${kindLabel(match.kind)}匹配`}
                        >
                          {match.kind === "keyword" ? "#" : ""}
                          {match.label}
                        </span>
                      ))}
                    </div>

                    <div className="abstract-block">
                      <div className="abstract-heading">
                        <strong>摘要</strong>
                        {article.abstract && (
                          <button
                            className="inline-translate"
                            onClick={() => void translateAbstract(article)}
                            disabled={translating === article.id}
                          >
                            {translating === article.id
                              ? "翻译中…"
                              : "一键翻译中文"}
                          </button>
                        )}
                      </div>
                      {article.abstract ? (
                        <>
                        <p className={isExpanded ? "" : "clamp"}>
                          <HighlightedText
                            text={article.abstract}
                            keywords={keywordMatches}
                          />
                        </p>
                        <button
                          onClick={() =>
                            setExpanded((current) => ({
                              ...current,
                              [article.id]: !current[article.id],
                            }))
                          }
                        >
                          {isExpanded ? "收起原摘要" : "展开原摘要"}
                        </button>
                        </>
                      ) : (
                        <p className="abstract-missing">
                          公开索引暂未收录摘要，请点击“阅读原文”查看出版商页面。
                        </p>
                      )}
                    </div>

                    {article.keywords?.length ? (
                      <div className="source-keywords">
                        <span>文献关键词</span>
                        <div>
                          {article.keywords.slice(0, 10).map((keyword) => {
                            const matched = keywordMatches.some((followed) =>
                              matchesKeyword(keyword, followed),
                            );
                            return (
                              <em
                                className={matched ? "matched" : ""}
                                key={keyword}
                              >
                                <HighlightedText
                                  text={keyword}
                                  keywords={keywordMatches}
                                />
                              </em>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {translations[article.id] && (
                      <div className="guide-block">
                        <div className="guide-label">
                          <span aria-hidden="true">译</span>
                          <strong>中文摘要</strong>
                          <em>机器翻译</em>
                        </div>
                        <p>{translations[article.id]}</p>
                      </div>
                    )}

                    <footer className="article-actions">
                      <button
                        className={state.saved ? "selected" : ""}
                        onClick={() =>
                          updateArticle(article, { saved: !state.saved })
                        }
                      >
                        {state.saved ? "♥ 已收藏" : "♡ 收藏"}
                      </button>
                      <button
                        onClick={() =>
                          updateArticle(article, { read: !state.read })
                        }
                      >
                        {state.read ? "标为未读" : "✓ 标为已读"}
                      </button>
                      <button
                        onClick={() =>
                          state.ignored
                            ? updateArticle(article, { ignored: false })
                            : ignoreArticle(article)
                        }
                      >
                        {state.ignored ? "↶ 恢复" : "× 忽略"}
                      </button>
                      {article.url && (
                        <a
                          href={article.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() => updateArticle(article, { read: true })}
                        >
                          阅读原文 →
                        </a>
                      )}
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <aside className="right-rail">
          <section className="signal-card">
            <div className="section-heading">
              <span>更新情况</span>
            </div>
            <div className="signal-stat">
              <strong>{feed?.items.length || 0}</strong>
              <span>条出版记录</span>
            </div>
            <UpdateDetails update={update} failedProviders={failedProviders} lastSuccessfulUpdate={lastSuccessfulUpdate} />
          </section>
        </aside>
      </div>

      {addOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={closeAddModal}>
          <section
            ref={addDialogRef}
            className="add-modal"
            role="dialog"
            aria-modal="true"
            aria-label="添加关注"
            tabIndex={-1}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <p>添加关注</p>
                <h2>搜索期刊、学者或关键词</h2>
              </div>
              <button aria-label="关闭" onClick={closeAddModal}>×</button>
            </header>
            <div className="add-tabs">
              {(["scholar", "journal", "keyword"] as MatchKind[]).map((kind) => (
                <button
                  key={kind}
                  className={addKind === kind ? "active" : ""}
                  onClick={() => {
                    setAddKind(kind);
                    setAddQuery("");
                    setSearchResults([]);
                    setSearchWarnings([]);
                    setQueryVariants([]);
                    setAttemptedQueries([]);
                    setAuthorContextName("");
                    setManualScholarName("");
                    setScholarHomepage("");
                  }}
                >
                  {kindLabel(kind)}
                </button>
              ))}
            </div>
            {addKind === "scholar" && (
              <div className="scholar-search-modes" aria-label="学者搜索方式">
                <button
                  className={scholarSearchMode === "name" ? "active" : ""}
                  onClick={() => {
                    setScholarSearchMode("name");
                    setAddQuery("");
                    setSearchResults([]);
                    setAuthorContextName("");
                  }}
                >
                  按姓名
                </button>
                <button
                  className={scholarSearchMode === "work" ? "active" : ""}
                  onClick={() => {
                    setScholarSearchMode("work");
                    setAddQuery("");
                    setSearchResults([]);
                  }}
                >
                  按代表作
                </button>
              </div>
            )}
            <label className="add-search">
              <span>⌕</span>
              <input
                ref={addInitialFocusRef}
                value={addQuery}
                onChange={(event) => setAddQuery(event.target.value)}
                placeholder={
                  addKind === "journal"
                    ? "输入期刊名，例如 Medical Anthropology"
                    : addKind === "scholar"
                      ? scholarSearchMode === "name"
                        ? "接受中文和拼音，但尽量使用英文"
                        : "输入论文或书名、DOI、ISBN、ORCID 或档案链接"
                      : "输入需要重点标注的关键词"
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter" && addKind === "keyword") {
                    addSubscription();
                  }
                }}
              />
            </label>
            {addKind === "scholar" && (
              <>
                <div className="scholar-search-filters">
                  <label>
                    <span>单位（可选）</span>
                    <input
                      value={scholarInstitution}
                      onChange={(event) =>
                        setScholarInstitution(event.target.value)
                      }
                      placeholder="例如 浙江大学"
                    />
                  </label>
                  <label>
                    <span>研究方向（可选）</span>
                    <input
                      value={scholarTopic}
                      onChange={(event) => setScholarTopic(event.target.value)}
                      placeholder="例如 人类学"
                    />
                  </label>
                  <label className="homepage-filter">
                    <span>机构个人主页（推荐）</span>
                    <input
                      value={scholarHomepage}
                      onChange={(event) =>
                        setScholarHomepage(event.target.value)
                      }
                      placeholder="https://大学或研究机构的个人主页"
                    />
                  </label>
                </div>
                <p className="scholar-search-help">
                  {scholarSearchMode === "name"
                    ? "输入至少两个字符即可获得姓名联想；不区分大小写，并允许常见拼写错误。机构主页可用于排除同名者。"
                    : "可解析期刊论文、书籍与章节，再列出作者供确认；ISBN 适合核验专著。"}
                </p>
                <div className="api-access-row">
                  <span>
                    OpenAlex：
                    <strong>
                      {localSettings.openAlexConfigured
                        ? `已配置 ${localSettings.openAlexKeyHint || ""}`
                        : "免配置降级模式"}
                    </strong>
                    {" · "}Semantic Scholar：
                    <strong>
                      {localSettings.semanticScholarConfigured
                        ? `已配置 ${localSettings.semanticScholarKeyHint || ""}`
                        : "免配置基础额度"}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setApiSettingsOpen((open) => !open)}
                  >
                    {apiSettingsOpen ? "收起设置" : "接口设置"}
                  </button>
                </div>
                {apiSettingsOpen ? (
                  <section className="api-settings-panel">
                    <div className="api-provider-settings">
                      <div>
                        <strong>OpenAlex 免费 API Key</strong>
                        <p>
                          配置后启用接近 1.0.0 的稳定作者主档案搜索、错拼容错、单位和主题信息。
                          Key 只保存在当前解压文件夹的 data 目录。
                        </p>
                        <a
                          href="https://openalex.org/settings/api"
                          target="_blank"
                          rel="noreferrer"
                        >
                          免费获取 OpenAlex API Key ↗
                        </a>
                      </div>
                      <label>
                        <span>OpenAlex API Key</span>
                        <input
                          type="password"
                          autoComplete="off"
                          value={openAlexApiKeyInput}
                          onChange={(event) =>
                            setOpenAlexApiKeyInput(event.target.value)
                          }
                          placeholder={
                            localSettings.openAlexConfigured
                              ? "输入新 Key 可替换当前配置"
                              : "粘贴 OpenAlex API Key"
                          }
                        />
                      </label>
                      <div className="api-settings-actions">
                        {localSettings.openAlexConfigured ? (
                          <button
                            type="button"
                            className="remove-api-key"
                            disabled={apiSettingsSaving}
                            onClick={() => void saveApiKey("openAlex", true)}
                          >
                            移除 Key
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={
                            apiSettingsSaving ||
                            openAlexApiKeyInput.trim().length < 8
                          }
                          onClick={() => void saveApiKey("openAlex")}
                        >
                          {apiSettingsSaving ? "正在保存…" : "保存到本地"}
                        </button>
                      </div>
                    </div>
                    <div className="api-provider-settings">
                      <div>
                        <strong>Semantic Scholar 免费 API Key（可选）</strong>
                        <p>
                          未配置 OpenAlex 时，系统会用 Semantic Scholar
                          作为基础检索；配置其免费 Key 可减少频繁查询时的限流。
                        </p>
                        <a
                          href="https://www.semanticscholar.org/product/api"
                          target="_blank"
                          rel="noreferrer"
                        >
                          申请 Semantic Scholar API Key ↗
                        </a>
                      </div>
                      <label>
                        <span>Semantic Scholar API Key</span>
                        <input
                          type="password"
                          autoComplete="off"
                          value={semanticScholarApiKeyInput}
                          onChange={(event) =>
                            setSemanticScholarApiKeyInput(event.target.value)
                          }
                          placeholder={
                            localSettings.semanticScholarConfigured
                              ? "输入新 Key 可替换当前配置"
                              : "粘贴 Semantic Scholar API Key"
                          }
                        />
                      </label>
                      <div className="api-settings-actions">
                        {localSettings.semanticScholarConfigured ? (
                        <button
                          type="button"
                          className="remove-api-key"
                          disabled={apiSettingsSaving}
                            onClick={() =>
                              void saveApiKey("semanticScholar", true)
                            }
                        >
                          移除 Key
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={
                            apiSettingsSaving ||
                            semanticScholarApiKeyInput.trim().length < 8
                        }
                          onClick={() => void saveApiKey("semanticScholar")}
                      >
                        {apiSettingsSaving ? "正在保存…" : "保存到本地"}
                      </button>
                      </div>
                    </div>
                  </section>
                ) : null}
              </>
            )}

            {addKind === "keyword" ? (
              <div className="keyword-add">
                <p>
                  输入一个英文词后，会将同一词根的常见变体作为一个完整关注项；匹配范围包括标题、摘要和文献关键词。
                </p>
                {keywordSuggestion ? (
                  <button
                    className="keyword-family-result"
                    onClick={() => addSubscription()}
                  >
                    <span>
                      <small>词根与变体</small>
                      <strong>{keywordGroupLabel(keywordSuggestion)}</strong>
                      <em>核心词根：{keywordSuggestion.root}</em>
                    </span>
                    <b>添加整组</b>
                  </button>
                ) : (
                  <p className="search-hint">输入关键词后，这里会显示完整词族。</p>
                )}
              </div>
            ) : (
              <div className="search-results">
                {addKind === "scholar" &&
                scholarSearchMode === "name" &&
                !localSettings.openAlexConfigured ? (
                  <div className="api-key-callout">
                    <span>
                      当前仍可使用基础姓名搜索；部分姓名、缩写、错拼和最近发表可能不完整。
                    </span>
                    <button type="button" onClick={() => setApiSettingsOpen(true)}>
                      配置免费 Key
                    </button>
                  </div>
                ) : null}
                {visibleSearching && <p className="search-hint">正在搜索公开学术索引…</p>}
                {addKind === "scholar" && scholarSearchMode === "name" && searchActive && !visibleSearching && (
                  <>
                    {attemptedQueries.length > 0 && (
                      <p className="query-variants">已查询 {attemptedQueries.join(" · ")}</p>
                    )}
                    {queryVariants.some(name => !attemptedQueries.includes(name)) && (
                      <p className="query-variants">
                        其他写法 {queryVariants.filter(name => !attemptedQueries.includes(name)).join(" · ")}
                      </p>
                    )}
                  </>
                )}
                {searchWarnings.map((warning) => (
                  <p className="search-warning" key={warning}>
                    {warning}
                  </p>
                ))}
                {!visibleSearching && addQuery.trim().length < 2 && (
                  <p className="search-hint">
                    输入至少两个字符，结果会随输入自动推荐。
                  </p>
                )}
                {!visibleSearching &&
                  addQuery.trim().length >= 2 &&
                  visibleSearchResults.length === 0 && searchWarnings.length === 0 && (
                    <p className="search-hint">
                      {addKind === "journal"
                        ? "未找到期刊，请换一种刊名写法或输入 ISSN。"
                        : "没有找到结果。可补充单位或研究方向，或切换到“按代表作”。"}
                    </p>
                  )}
                {visibleSearchResults.map((result) =>
                  addKind === "scholar" ? (
                    <article
                      className="scholar-search-result"
                      key={result.candidateId || `${result.label}-${result.value}`}
                    >
                      <div className="scholar-result-heading">
                        <div>
                          <strong>{result.label}</strong>
                          {result.aliases?.length ? (
                            <small>
                              别名：{result.aliases.slice(0, 5).join("、")}
                            </small>
                          ) : null}
                        </div>
                        <span>
                          {result.scoreReasons?.includes("最可能的主档案")
                            ? "最可能的主档案"
                            : result.trackingStatus === "limited"
                            ? "需进一步核验"
                            : "可按索引记录追踪"}
                        </span>
                      </div>
                      <p>
                        {(result.institutions?.length
                          ? result.institutions
                          : [result.institution || result.detail]
                        )
                          .filter(Boolean)
                          .slice(0, 3)
                          .join(" · ") || "单位待确认"}
                      </p>
                      {result.researchAreas?.length ? (
                        <p className="research-preview">
                          研究方向：{result.researchAreas.slice(0, 6).join("、")}
                        </p>
                      ) : null}
                      {result.identityWarnings?.map((warning) => (
                        <p className="identity-warning" key={warning}>
                          {warning}
                        </p>
                      ))}
                      {(result.mergedRecordCount || 1) > 1 ? (
                        <p className="identity-merge-note">
                          <strong>
                            已整合 {result.mergedRecordCount} 条索引记录
                          </strong>
                          {result.mergeEvidence?.length
                            ? `：${result.mergeEvidence
                                .slice(0, 3)
                                .join("、")}`
                            : ""}
                        </p>
                      ) : null}
                      {result.representativeWorks?.length ? (
                        <>
                          <div className="latest-work-preview">
                            <small>
                              最近发表
                              {result.representativeWorks[0].year
                                ? ` · ${result.representativeWorks[0].year}`
                                : ""}
                            </small>
                            <strong>{result.representativeWorks[0].title}</strong>
                            {result.representativeWorks[0].venue ? (
                              <span>{result.representativeWorks[0].venue}</span>
                            ) : null}
                          </div>
                          {result.representativeWorks.length > 1 ? (
                          <ol className="representative-works">
                          {result.representativeWorks.slice(1, 3).map((work) => (
                            <li key={work.id || work.title}>
                              <span>{work.title}</span>
                              {work.year && <time>{work.year}</time>}
                            </li>
                          ))}
                          </ol>
                          ) : null}
                        </>
                      ) : null}
                      <div className="scholar-result-meta">
                        <span>
                          {typeof result.worksCount === "number"
                            ? `${result.worksCount.toLocaleString("zh-CN")} 项成果`
                            : "成果数待确认"}
                        </span>
                        <span>
                          来源：{result.sources?.join("、") || "公开索引"}
                        </span>
                      </div>
                      <div className="scholar-result-actions">
                        <button
                          className="secondary-button"
                          onClick={() => void openScholarProfile(result)}
                        >
                          查看档案
                        </button>
                        <button
                          className="primary-button"
                          disabled={isScholarFollowed(result)}
                          onClick={() => followScholar(result)}
                        >
                          {isScholarFollowed(result) ? "已关注" : "关注"}
                        </button>
                      </div>
                    </article>
                  ) : (
                    <button
                      className="search-result"
                      key={`${result.label}-${result.value}`}
                      onClick={() => addSubscription(result)}
                    >
                      <span>
                        <strong>{result.label}</strong>
                        <small>{result.detail || result.value}</small>
                      </span>
                      <em>添加</em>
                    </button>
                  ),
                )}
                {addKind === "scholar" &&
                  scholarSearchMode === "work" &&
                  /^https?:\/\//i.test(addQuery.trim()) &&
                  !visibleSearching &&
                  visibleSearchResults.length === 0 && (
                    <section className="manual-scholar">
                      <strong>保存人工核验主页</strong>
                      <p>
                        如果这是机构主页，可先保存；未确认索引 ID 或代表作时，自动更新可能不完整。
                      </p>
                      <label>
                        <span>学者姓名</span>
                        <input
                          value={manualScholarName}
                          onChange={(event) =>
                            setManualScholarName(event.target.value)
                          }
                          placeholder="请输入姓名"
                        />
                      </label>
                      <button onClick={saveManualScholar}>保存档案</button>
                    </section>
                  )}
              </div>
            )}
            <footer>
              配置会写入解压文件夹中的 data 文件；不要把自己的使用中副本发给别人。
            </footer>
          </section>
        </div>
      )}

      {reminderOpen && reminderStatus && (
        <div className="modal-backdrop" role="presentation" onMouseDown={closeReminderModal}>
          <section
            ref={reminderDialogRef}
            className="add-modal reminder-modal"
            role="dialog"
            aria-modal="true"
            aria-label="邮件提醒设置"
            tabIndex={-1}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <p>本机邮件提醒</p>
                <h2>用 3 步开启自动提醒</h2>
                <span className="reminder-header-copy">准备一个用于发信的小号邮箱，Anthropology Canteen 会定期把新发表汇总发到你的常用邮箱。</span>
              </div>
              <button aria-label="关闭" onClick={closeReminderModal}>×</button>
            </header>
            <div className={`reminder-overview ${reminderEnabled ? "is-enabled" : ""} ${reminderDirty ? "is-dirty" : ""}`}>
              <span className="reminder-overview-icon" aria-hidden="true">{reminderEnabled ? "✓" : "✉"}</span>
              <div>
                <strong>{reminderStatusTitle}</strong>
                <p>
                  {reminderEnabled && reminderDirty
                    ? "后台提醒仍按已保存配置运行；保存并重新测试前，本次编辑不会生效。"
                    : reminderEnabled
                      ? "网页关闭后，系统仍会按计划检查；没有新内容时不会发邮件。"
                      : reminderDirty
                        ? "当前修改尚未保存或测试，关闭设置前会询问是否放弃。"
                        : "全程在本机完成，不需要服务器，也不会把邮箱密码上传到任何地方。"}
                </p>
              </div>
            </div>

            <ol className="reminder-progress" aria-label="邮件提醒配置进度">
              <li className={reminderFormSaved ? "is-complete" : "is-active"}>
                <b>{reminderFormSaved ? "✓" : "1"}</b><span>邮箱与时间</span>
              </li>
              <li className={reminderTestReady ? "is-complete" : reminderFormSaved ? "is-active" : ""}>
                <b>{reminderTestReady ? "✓" : "2"}</b><span>授权码与测试</span>
              </li>
              <li className={reminderEnabled && !reminderDirty ? "is-complete" : reminderTestReady ? "is-active" : ""}>
                <b>{reminderEnabled && !reminderDirty ? "✓" : "3"}</b><span>开启提醒</span>
              </li>
            </ol>

            <div className="reminder-layout">
              <div className="reminder-steps">
                <section className={`reminder-step-card ${reminderFormSaved ? "is-complete" : "is-current"}`}>
                  <div className="reminder-step-heading">
                    <span>1</span>
                    <div><h3>填写发件邮箱、收件邮箱和时间</h3><p>发件邮箱建议使用不重要的小号；收件邮箱填写你日常查看的邮箱。</p></div>
                    {reminderConfigDirty
                      ? <em className="is-dirty">未保存</em>
                      : reminderFormSaved && <em>已保存</em>}
                  </div>
                  <div className="reminder-form-grid reminder-form-grid--three">
                    <label>
                      <span>小号邮箱类型</span>
                      <select
                        ref={reminderInitialFocusRef}
                        value={reminderConfig.provider}
                        onChange={(event) => {
                          const provider = event.target.value;
                          const preset = reminderProviderPreset(provider);
                          setReminderConfig((current) => ({
                            ...current,
                            provider,
                            host: preset?.host || current.host,
                            port: preset?.port || current.port,
                            security: preset?.security || current.security,
                          }));
                        }}
                      >
                        <option value="qq">QQ 邮箱</option>
                        <option value="163">163 邮箱</option>
                        <option value="126">126 邮箱</option>
                        <option value="yeah">Yeah 邮箱</option>
                        <option value="gmail">Gmail</option>
                        <option value="icloud">iCloud</option>
                        <option value="custom">其他 SMTP</option>
                      </select>
                    </label>
                    <label>
                      <span>发件邮箱（小号）</span>
                      <input type="email" value={reminderConfig.sender} onChange={(event) => setReminderConfig((current) => ({ ...current, sender: event.target.value, username: event.target.value }))} placeholder="例如 small@qq.com" />
                    </label>
                    <label>
                      <span>收件邮箱（常用邮箱）</span>
                      <input type="email" value={reminderConfig.recipient} onChange={(event) => setReminderConfig((current) => ({ ...current, recipient: event.target.value }))} placeholder="例如你的 Outlook 邮箱" />
                    </label>
                  </div>
                  {reminderConfig.provider === "custom" && (
                    <div className="reminder-form-grid reminder-form-grid--three reminder-custom-fields">
                      <label><span>SMTP 主机</span><input value={reminderConfig.host} onChange={(event) => setReminderConfig((current) => ({ ...current, host: event.target.value }))} placeholder="smtp.example.com" /></label>
                      <label><span>连接方式</span><select value={reminderConfig.port} onChange={(event) => setReminderConfig((current) => ({ ...current, port: Number(event.target.value), security: Number(event.target.value) === 587 ? "starttls" : "tls" }))}><option value={465}>465 · TLS</option><option value={587}>587 · STARTTLS</option></select></label>
                      <label><span>认证邮箱</span><input value={reminderConfig.username} onChange={(event) => setReminderConfig((current) => ({ ...current, username: event.target.value }))} placeholder="必须与发件邮箱一致" /></label>
                    </div>
                  )}
                  <div className="reminder-form-grid reminder-form-grid--schedule">
                    <label><span>提醒频率</span><select value={reminderConfig.cadence} onChange={(event) => setReminderConfig((current) => ({ ...current, cadence: event.target.value as "daily" | "weekly" | "monthly" }))}><option value="daily">每天</option><option value="weekly">每周</option><option value="monthly">每月</option></select></label>
                    <label><span>发送时间（本机时间）</span><input type="time" value={reminderConfig.time} onChange={(event) => setReminderConfig((current) => ({ ...current, time: event.target.value }))} /></label>
                    {reminderConfig.cadence === "weekly" && <label><span>星期</span><select value={reminderConfig.weekday} onChange={(event) => setReminderConfig((current) => ({ ...current, weekday: Number(event.target.value) }))}><option value={0}>星期日</option><option value={1}>星期一</option><option value={2}>星期二</option><option value={3}>星期三</option><option value={4}>星期四</option><option value={5}>星期五</option><option value={6}>星期六</option></select></label>}
                    {reminderConfig.cadence === "monthly" && <label><span>每月日期（1–28）</span><input type="number" min={1} max={28} value={reminderConfig.monthDay} onChange={(event) => setReminderConfig((current) => ({ ...current, monthDay: Math.min(28, Math.max(1, Number(event.target.value) || 1)) }))} /></label>}
                    <label><span>邮件内容</span><select value={reminderConfig.format} onChange={(event) => setReminderConfig((current) => ({ ...current, format: event.target.value as "concise" | "detailed" }))}><option value="concise">简洁版</option><option value="detailed">包含摘要片段</option></select></label>
                  </div>
                  <div className="reminder-step-action">
                    <small>
                      {reminderConfigDirty
                        ? "当前修改尚未保存；保存后需要重新发送测试邮件。"
                        : "这里显示的是当前已保存配置。"}
                    </small>
                    <button type="button" className="primary-button" disabled={reminderSaving || !reminderConfigDirty} onClick={() => void saveReminderConfig()}>保存第 1 步</button>
                  </div>
                </section>

                <section className={`reminder-step-card ${reminderTestReady ? "is-complete" : reminderFormSaved ? "is-current" : "is-locked"}`}>
                  <div className="reminder-step-heading">
                    <span>2</span>
                    <div><h3>保存授权码，再发送测试邮件</h3><p>授权码由邮箱服务商单独生成，不是你登录邮箱时使用的密码。</p></div>
                    {reminderTestReady
                      ? <em>测试成功</em>
                      : savedReminderTestReady && reminderDirty
                        ? <em className="is-dirty">当前修改待重测</em>
                        : null}
                  </div>
                  <div className="reminder-provider-tip">
                    <strong>{reminderProviderGuidance.title}</strong>
                    <p>{reminderProviderGuidance.detail}</p>
                  </div>
                  <label className="reminder-secret-field">
                    <span>授权码／应用专用密码</span>
                    <input type="password" autoComplete="new-password" value={reminderSecretInput} onChange={(event) => setReminderSecretInput(event.target.value)} placeholder={reminderCredentialReady ? "已安全保存；留空表示不更换" : "把邮箱生成的授权码粘贴到这里"} disabled={!reminderFormSaved} />
                  </label>
                  <div className="reminder-step-action reminder-step-action--split">
                    <span className={`reminder-inline-status ${reminderCredentialReady && !reminderCredentialDirty ? "is-ready" : ""}`}>
                      {!reminderFormSaved
                        ? "请先完成并保存第 1 步"
                        : reminderCredentialDirty
                          ? "新授权码尚未保存"
                          : reminderCredentialReady
                            ? "✓ 授权码已安全保存"
                            : reminderCredentialStatus === "unreadable"
                              ? "已找到，但当前账户无法读取"
                              : reminderCredentialStatus === "unsupported"
                                ? "当前环境不支持安全保存"
                                : reminderCredentialWasExpected
                                  ? "未找到原授权码"
                                  : "请保存授权码"}
                    </span>
                    <div>
                      <button type="button" disabled={reminderSaving || !reminderFormSaved || !reminderSecretInput.trim()} onClick={() => void saveReminderCredential()}>{reminderCredentialReady ? "更换授权码" : "保存授权码"}</button>
                      <button type="button" className="primary-button" disabled={reminderSaving || !reminderCredentialReady || reminderDirty} onClick={() => void testReminder()}>发送测试邮件</button>
                    </div>
                  </div>
                </section>

                <section className={`reminder-step-card reminder-final-step ${reminderEnabled && !reminderDirty ? "is-complete" : reminderTestReady ? "is-current" : "is-locked"}`}>
                  <div className="reminder-step-heading">
                    <span>3</span>
                    <div><h3>确认收到测试邮件，然后开启提醒</h3><p>首次开启只记录当前成果作为起点，不会把关注对象的历史发表一次性推送给你。</p></div>
                    {reminderEnabled && (
                      <em className={reminderDirty ? "is-dirty" : undefined}>
                        {reminderDirty ? "旧配置运行中" : "运行中"}
                      </em>
                    )}
                  </div>
                  {reminderEnabled ? (
                    <div className="reminder-enabled-actions">
                      <div><strong>后台提醒已开启</strong><span>{reminderStatus.state?.nextDueAt ? `下次计划：${new Date(reminderStatus.state.nextDueAt).toLocaleString("zh-CN")}` : "计划任务已安装"}</span></div>
                      {reminderStatus.scheduler?.stalePath && <button type="button" className="primary-button" disabled={reminderSaving || !reminderTestReady || !reminderCredentialReady || reminderDirty} onClick={() => void enableReminder()}>更新后台提醒到当前文件夹</button>}
                      <button type="button" disabled={reminderSaving} onClick={() => void runReminderNow()}>立即检查一次</button>
                      <button type="button" disabled={reminderSaving} onClick={() => void disableReminder(false)}>停用提醒</button>
                    </div>
                  ) : (
                    <div className="reminder-step-action">
                      <small>{reminderRecoveryRequired ? "请保留恢复材料，处理后再操作。" : reminderStatusUnknown ? "无法读取系统任务状态。请检查系统权限后重新核对；旧记录不能证明提醒正常。" : reminderSystemStatus === "disabled" ? "任务或触发条件已停用。只有你选择重新开启后才会修改。" : reminderNeedsMigration ? "设置已保留。更新时 Windows 可能要求确认一次权限；应用和日常提醒不会以管理员权限运行。" : reminderTestReady ? "测试成功，可由你选择开启。" : "收到测试邮件后，这个按钮才会可用。"}</small>
                      {reminderStatusUnknown ? <button type="button" disabled={reminderSaving} onClick={() => void loadReminderStatus(false)}>重新核对后台提醒</button> :
                      <button type="button" className="primary-button reminder-enable-button" disabled={reminderSaving || reminderRecoveryRequired || !reminderTestReady || !reminderCredentialReady || reminderDirty} onClick={() => void enableReminder()}>{(reminderSystemStatus === "disabled" || (reminderSystemStatus === "current" && !reminderStatus.config?.enabled)) ? "重新开启后台提醒" : reminderNeedsMigration ? "更新后台提醒到当前文件夹" : reminderSystemStatus === "missing" && reminderStatus.config?.enabled ? "重新创建后台提醒" : "开启自动邮件提醒"}</button>}
                    </div>
                  )}
                </section>
              </div>

              <aside className="reminder-help-panel">
                <section>
                  <p>开始前准备</p>
                  <ul><li><b>一个发件小号</b><span>QQ、163、126、Yeah、Gmail 或 iCloud 均可。</span></li><li><b>一个常用收件邮箱</b><span>可以填写 Outlook、QQ、163 等任意地址。</span></li><li><b>小号邮箱的授权码</b><span>在邮箱设置里开启 SMTP 后生成。</span></li></ul>
                </section>
                <section className="reminder-help-security">
                  <p>你的授权码保存在哪里？</p>
                  <strong>{reminderStatus.platform === "darwin" ? "macOS 登录钥匙串" : "Windows 当前用户加密存储"}</strong>
                  <span>不会写入浏览器、普通设置文件、日志或分享 ZIP。</span>
                </section>
                <section>
                  <p>需要知道</p>
                  <ul className="reminder-compact-list"><li>网页可以关闭，不需要一直开着。</li><li>电脑需要开机、已登录且联网。</li><li>关机错过后会在下次登录或唤醒时补跑。</li><li>没有更新时不会发送邮件。</li><li>Outlook 本版可收信，暂不用于发信。</li></ul>
                </section>
              </aside>
            </div>

            {(reminderRecoveryRequired || reminderStatus.state?.lastError || reminderNeedsMigration || reminderStatus.scheduler?.ambiguousTaskCount || reminderStatus.scheduler?.status === "permission-denied" || reminderStatus.state?.lastCheckAt || reminderCredentialWasExpected || reminderCredentialStatus === "unreadable") && (
              <div className="reminder-runtime-status">
                {reminderRecoveryRequired && <p className="search-warning" role="alert">后台提醒上次更新的恢复未完成。请保留当前和旧版文件夹，处理恢复问题后再操作。</p>}
                {reminderStatus.state?.lastError && <p className="search-warning" role="alert">上次运行：{reminderStatus.state.lastError}</p>}
                {reminderStatus.state?.uncertainDigest && (
                  <div role="group" aria-label="核对上次邮件">
                    <button type="button" className="secondary-button" disabled={reminderSaving || reminderRecoveryRequired}
                      onClick={() => void confirmDelivery("received")}>已核对，收到邮件</button>
                    <button type="button" className="secondary-button" disabled={reminderSaving || reminderRecoveryRequired}
                      onClick={() => void confirmDelivery("retry")}>未收到，下次重试</button>
                  </div>
                )}
                {reminderNeedsMigration && !reminderRecoveryRequired && <p className="search-warning">设置已保留，请将后台提醒更新到当前文件夹。</p>}
                {Boolean(reminderStatus.scheduler?.ambiguousTaskCount) && (
                  <p className="search-warning" role="alert">
                    另发现 {reminderStatus.scheduler?.ambiguousTaskCount} 个无法确认归属的旧后台任务，程序没有删除。
                    {reminderStatus.scheduler?.ambiguousTaskIds?.length
                      ? ` 可在 Windows 任务计划程序中核对编号：${reminderStatus.scheduler.ambiguousTaskIds.join("、")}。`
                      : " 可在 Windows 任务计划程序中手动核对。"}
                  </p>
                )}
                {reminderStatus.scheduler?.status === "permission-denied" && (
                  <p className="search-warning">Windows 未允许核对后台任务；上次成功记录不能证明当前正常。请检查系统权限后重新核对。</p>
                )}
                {reminderCredentialWasExpected && <p className="search-warning">未找到原授权码。可使用“从旧版本导入数据”工具补齐，或重新填写已有授权码。</p>}
                {reminderCredentialStatus === "unreadable" && <p className="search-warning" role="alert">已找到原授权码，但当前账户无法读取。原文件仍保留，请切换到原账户或使用“从旧版本导入数据”工具。</p>}
                {reminderStatus.state?.lastCheckAt && <span>上次检查：{new Date(reminderStatus.state.lastCheckAt).toLocaleString("zh-CN")}</span>}
                {reminderStatus.state?.lastSuccessfulSendAt && <span>上次发信：{new Date(reminderStatus.state.lastSuccessfulSendAt).toLocaleString("zh-CN")}</span>}
              </div>
            )}
            {reminderCredentialReady && <footer className="reminder-danger-zone"><span>不再使用这个发件邮箱？</span><button type="button" className="remove-api-key" disabled={reminderSaving} onClick={() => void disableReminder(true)}>停用并删除授权码</button></footer>}
          </section>
        </div>
      )}

      {notice && (
        <div
          className="toast"
          role={notice.kind === "error" ? "alert" : "status"}
          aria-live={notice.kind === "error" ? "assertive" : "polite"}
          aria-atomic="true"
        >
          <span>{notice.message}</span>
          {notice.action && (
            <button
              type="button"
              onClick={() => {
                notice.action?.run();
                setNotice(null);
              }}
            >
              {notice.action.label}
            </button>
          )}
        </div>
      )}
    </main>
  );
}

function UpdateDetails({ update, failedProviders, lastSuccessfulUpdate }: {
  update: ReturnType<typeof updateSummary>;
  failedProviders: string[];
  lastSuccessfulUpdate: string;
}) {
  return (
    <div className="update-details">
      <p>{update.title}</p>
      <p>上次成功取得数据：{lastSuccessfulUpdate}</p>
      {update.showUnchecked && <p>未检查：{update.counts.unchecked} 项</p>}
      {update.showResults && <>
        <p>检查对象：关注的学者和期刊</p>
        <ul>
          <li>已完成检查：{update.counts.success} 项</li>
          <li>部分来源暂时无法查询：{update.counts.partial} 项</li>
          <li>{update.failedLabel}：{update.counts.failed} 项</li>
          <li>未检查：{update.counts.unchecked} 项</li>
        </ul>
        {failedProviders.length > 0 && <p>暂时无法查询的数据来源：{failedProviders.join("、")}</p>}
        <p className="update-explanation">完成检查不代表有新文章，也不保证数据来源已收录全部成果。关键词组只用于匹配文章。</p>
      </>}
    </div>
  );
}

function SubscriptionGroup({
  title,
  items,
  kind,
  activeId,
  onSelect,
  onRemove,
}: {
  title: string;
  items: { id: string; label: string }[];
  kind: MatchKind;
  activeId?: string;
  onSelect: (item: { id: string; label: string }) => void;
  onRemove: (item: { id: string; label: string }) => void;
}) {
  return (
    <details open className="subscription-group">
      <summary>
        <span><i className={kind} />{title}</span>
        <em>{items.length}</em>
      </summary>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              className={`subscription-name ${activeId === item.id ? "active" : ""}`}
              onClick={() => onSelect(item)}
              title={`只看 ${item.label}`}
            >
              {item.label}
            </button>
            <button
              className="subscription-remove"
              aria-label={`取消关注 ${item.label}`}
              title="取消关注"
              onClick={(event) => {
                const row = event.currentTarget.closest("li");
                const target = row?.nextElementSibling?.querySelector<HTMLButtonElement>(".subscription-name")
                  || row?.previousElementSibling?.querySelector<HTMLButtonElement>(".subscription-name")
                  || row?.closest("details")?.querySelector<HTMLElement>("summary");
                // Move focus while both rows still exist; React preserves the
                // neighbouring keyed control when it removes the current row.
                target?.focus();
                onRemove(item);
              }}
            >
              <span className="subscription-remove-icon" aria-hidden="true">×</span>
              <span className="subscription-remove-label">取消关注</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
