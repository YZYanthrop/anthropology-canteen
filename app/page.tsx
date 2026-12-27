"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { localWrite, SaveError } from "./lib/local-writes";
import { useLocalWrites } from "./lib/use-local-writes";
import { updateSummary, type UpdateAttempt } from "./lib/update-summary";
import type {
  MatchKind, Article, Scholar, Subscriptions,
  ScholarWork, SearchResult, ScholarProfile, CachedScholarProfile,
  FeedCoverage, FeedResponse, ArticleState, LocalData,
} from "./lib/local-data";
import type { FeedProvider } from "./lib/feed-requests";
import type { ArticleAuthor } from "./lib/article-merge";
import { articlePublication, reuseArchivedArticleIds } from "./lib/article-merge";
import {
  cleanExternalId, cleanOrcid, normalizeScholarName, compareScholars,
  scholarIdentityKey, formatScholarDisplayName,
} from "./lib/scholar-identity";
import { journalId } from "./lib/journal";
import {
  formatPublicationDate, relativePublicationDate,
} from "./lib/publication-date";
import {
  keywordVariantSource, escapeRegExp, keywordGroupLabel, matchesKeyword,
  createKeywordGroup,
} from "./lib/keywords";
import {
  defaultLocalData, safeArticle, reconcileArticleArchive, hasStoredLocalData,
  readLegacyBrowserData, finishLegacyImport, DEFAULT_SUBSCRIPTIONS,
} from "./lib/local-snapshot";
import { resolveProfile, followedProfile, mergeProfileWorks } from "./lib/article-associations";
import {
  localApiHeaders, resetPortableSession, writeLocalData,
  readLocalData, requestFeed,
} from "./lib/portable-api";
import { useDialogFocus, rememberDialogTrigger } from "./lib/use-dialog-focus";
import { defaultArticleState, useFeedView, type Filter, type SubscriptionSelection } from "./lib/use-feed-view";
import { UpdateDetails, SubscriptionGroup } from "./components/feed-navigation";
import { ReminderSettings } from "./components/reminder-settings";

type Notice = {
  message: string;
  action?: { label: string; run: () => void };
  kind?: "status" | "error";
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

const FILTERS: { id: Filter; label: string; icon: string }[] = [
  { id: "all", label: "学者动态", icon: "●" },
  { id: "journal", label: "期刊更新", icon: "▦" },
  { id: "keyword", label: "关键词命中", icon: "#" },
  { id: "saved", label: "已收藏", icon: "♡" },
  { id: "ignored", label: "已忽略", icon: "↶" },
];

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
  const [followsOpen, setFollowsOpen] = useState(true);
  const [states, setStates] = useState<Record<string, ArticleState>>({});
  const [articleArchive, setArticleArchive] = useState<Record<string, Article>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [translating, setTranslating] = useState<ReadonlySet<string>>(new Set());
  const translationRequests = useRef(new Set<string>());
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
  }, resetPortableSession);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const feedRequestRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchRequestRef = useRef(0);
  const profileRequestRef = useRef(0);
  const addDialogRef = useRef<HTMLElement | null>(null);
  const addInitialFocusRef = useRef<HTMLInputElement | null>(null);
  const addReturnFocusRef = useRef<HTMLElement | null>(null);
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
        const snapshot = await readLocalData();
        blocked = snapshot.blocked;
        if (snapshot.blocked) throw new Error("local data blocked");
        if (cancelled) return;
        let data = snapshot.data;
        writes.observeFeed(snapshot.feedToken);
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
      const { ok, data } = await requestFeed(sourceSubscriptions, scholar, force, controller.signal);
      if (!current()) return;
      if (!ok) {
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
    const previous = localDataRef.current;
    const needsArchive = nextStates[id].saved || nextStates[id].ignored;
    const snapshot = needsArchive
      ? previous.feed?.items.findLast(item => item.id === id) || suppliedArticle || previous.articleArchive[id]
      : undefined;
    let nextArchive = previous.articleArchive;
    if (snapshot !== nextArchive[id]) {
      nextArchive = { ...nextArchive };
      if (snapshot) nextArchive[id] = snapshot;
      else delete nextArchive[id];
    }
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

  function openAddModal() {
    rememberDialogTrigger(addReturnFocusRef);
    setAddOpen(true);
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
    if (translationRequests.current.has(article.id)) return;
    translationRequests.current.add(article.id);
    setTranslating(new Set(translationRequests.current));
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
      if (!response.ok || !data.translation?.trim() || data.translation.length > 12_000) {
        showError(data.message || "中文翻译暂时不可用");
        return;
      }
      const next = {
        ...localDataRef.current.translations,
        [article.id]: data.translation,
      };
      setTranslations(next);
      persistLocalData({ translations: next }, [article.id], { message: "已生成中文摘要" });
    } catch {
      showError("中文翻译暂时不可用");
    } finally {
      translationRequests.current.delete(article.id);
      setTranslating(new Set(translationRequests.current));
    }
  }

  const {
    associations, visibleItems, isScholarOverview, scholarCards,
    unreadCount, savedCount, ignoredCount, journalItems,
  } = useFeedView({
    feed, subscriptions, states, scholarProfiles, articleArchive, filter, query, activeSubscription,
  });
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
  useDialogFocus(
    addOpen,
    addDialogRef,
    addInitialFocusRef,
    addReturnFocusRef,
    closeAddModal,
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
                  resetPortableSession();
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
      <a className="skip-feed" href="#feed" onClick={(event) => {
        event.preventDefault();
        document.getElementById("feed")?.focus();
      }}>跳至正文</a>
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
          <ReminderSettings showNotice={showNotice} showError={showError} />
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

          <details className="backup-instructions">
            <summary>备份与恢复</summary>
            <p>有修改时先等页面显示已保存，再关闭所有页面，等待程序退出。在没有提醒任务运行时，备份整个 data 文件夹，保留日期和原文件夹。备份可能包含密钥和邮箱设置，请勿分享。</p>
            <p>恢复时将同版本便携包解压到新目录，使用随附的旧版资料导入工具，按提示选择备份。若提示恢复未完成，请保留新旧目录和恢复日志，暂停覆盖或反复导入。</p>
          </details>
          <div className="divider" />

          <section className="subscriptions">
            <div className="section-heading">
              <button className="toggle-follows" type="button"
                aria-controls="follow-list" aria-expanded={followsOpen}
                aria-label={followsOpen ? "收起关注列表" : "展开关注列表"}
                onClick={() => setFollowsOpen(value => !value)}>
                我的关注 <span aria-hidden="true">{followsOpen ? "⌃" : "⌄"}</span>
              </button>
              <button
                aria-label="添加关注项"
                title="搜索并添加关注"
                onClick={openAddModal}
              >
                ＋
              </button>
            </div>
            <div id="follow-list" className="follow-list" hidden={!followsOpen}>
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
            </div>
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

        <section id="feed" className="feed" tabIndex={-1} aria-label="文章与学者动态">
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
                            disabled={translating.has(article.id)}
                          >
                            {translating.has(article.id)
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
