import { NextRequest, NextResponse } from "next/server";
import { journalId } from "../../lib/journal";
import { searchScholars } from "../../lib/scholar-search";

export const dynamic = "force-dynamic";

type OpenAlexSource = {
  display_name?: string;
  issn_l?: string;
  issn?: string[];
  type?: string;
  works_count?: number;
  host_organization_name?: string;
};

type CrossrefJournal = {
  title?: string;
  ISSN?: string[];
  publisher?: string;
  counts?: {
    current_doaj?: number;
    total_doaj?: number;
  };
};

function clean(value: unknown = "") {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function issn(value: unknown) {
  const id = journalId(clean(value));
  return /^\d{4}-\d{3}[\dx]$/.test(id) ? id.toUpperCase() : "";
}

function edition(values: unknown[], requested: string) {
  const identifiers = values.map(issn).filter(Boolean);
  // An explicit print/electronic ISSN takes precedence over the linking ISSN.
  return requested ? identifiers.find((id) => id === requested) : identifiers[0];
}

const ANTHROPOLOGY_JOURNALS = [
  {
    label: "American Anthropologist",
    issn: "0002-7294",
    publisher: "Wiley / American Anthropological Association",
    aliases: ["american anthropologists", "aa journal"],
  },
  {
    label: "HAU: Journal of Ethnographic Theory",
    issn: "2049-1115",
    publisher: "University of Chicago Press / HAU Society",
    aliases: ["hau", "hau journal", "hau journal of ethnographic theory"],
  },
  {
    label: "Ethos",
    issn: "0091-2131",
    publisher: "Wiley / Society for Psychological Anthropology",
    aliases: ["ethos journal"],
  },
  {
    label: "Ethnos",
    issn: "0014-1844",
    publisher: "Taylor & Francis",
    aliases: ["ethnos journal"],
  },
  {
    label: "Current Anthropology",
    issn: "0011-3204",
    publisher: "University of Chicago Press",
    aliases: ["current anthropology journal"],
  },
  {
    label: "American Ethnologist",
    issn: "0094-0496",
    publisher: "Wiley / American Anthropological Association",
    aliases: ["ae journal"],
  },
  {
    label: "Cultural Anthropology",
    issn: "0886-7356",
    publisher: "Society for Cultural Anthropology",
    aliases: ["cultural anthropology journal"],
  },
  {
    label: "Anthropological Quarterly",
    issn: "0003-5491",
    publisher: "George Washington University Institute for Ethnographic Research",
    aliases: ["aq journal"],
  },
  {
    label: "Medical Anthropology Quarterly",
    issn: "0745-5194",
    publisher: "Wiley / Society for Medical Anthropology",
    aliases: ["maq", "medical anthropology quarterly journal"],
  },
  {
    label: "Medical Anthropology",
    issn: "0145-9740",
    publisher: "Taylor & Francis",
    aliases: ["medical anthropology journal"],
  },
  {
    label: "Anthropological Theory",
    issn: "1463-4996",
    publisher: "SAGE",
    aliases: ["anthropological theory journal"],
  },
  {
    label: "Critique of Anthropology",
    issn: "0308-275X",
    publisher: "SAGE",
    aliases: ["critique of anthropology journal"],
  },
  {
    label: "Social Anthropology / Anthropologie Sociale",
    issn: "0964-0282",
    publisher: "Cambridge University Press / European Association of Social Anthropologists",
    aliases: ["social anthropology", "anthropologie sociale"],
  },
  {
    label: "Journal of the Royal Anthropological Institute",
    issn: "1359-0987",
    publisher: "Wiley / Royal Anthropological Institute",
    aliases: ["jrai", "royal anthropological institute journal"],
  },
  {
    label: "Annual Review of Anthropology",
    issn: "0084-6570",
    publisher: "Annual Reviews",
    aliases: ["annual review anthropology"],
  },
  {
    label: "Journal of Linguistic Anthropology",
    issn: "1055-1360",
    publisher: "Wiley / Society for Linguistic Anthropology",
    aliases: ["linguistic anthropology journal"],
  },
  {
    label: "Visual Anthropology Review",
    issn: "1058-7187",
    publisher: "Wiley / Society for Visual Anthropology",
    aliases: ["visual anthropology review"],
  },
  {
    label: "Anthropology & Medicine",
    issn: "1364-8470",
    publisher: "Taylor & Francis",
    aliases: ["anthropology and medicine"],
  },
];

type JournalResult = { label: string; value: string; detail: string };
type Index = "OpenAlex" | "Crossref";

const journalSearchCache = new Map<string, { expiresAt: number; request: Promise<JournalResult[]> }>();
const maxSources = 512;
const cacheTtl = 15 * 60_000;

// Coalesce equal concurrent searches. Failed indexes are immediately retriable,
// while a successful peer (even a genuine empty result) keeps its own TTL.
function fromIndex(index: Index, query: string, search: () => Promise<JournalResult[]>) {
  if (!/[\p{L}\p{N}]/u.test(query)) return search();
  const key = index + ":" + query.normalize("NFC").toLowerCase();
  const entry = journalSearchCache.get(key);
  journalSearchCache.delete(key);
  if (entry && entry.expiresAt > Date.now()) {
    journalSearchCache.set(key, entry);
    return entry.request;
  }
  const next = { expiresAt: Infinity, request: search() };
  journalSearchCache.set(key, next);
  if (journalSearchCache.size > maxSources) {
    const oldest = journalSearchCache.keys().next();
    if (!oldest.done) journalSearchCache.delete(oldest.value);
  }
  next.request.then(
    () => { next.expiresAt = Date.now() + cacheTtl; },
    () => {
      if (journalSearchCache.get(key) === next) journalSearchCache.delete(key);
    },
  );
  return next.request;
}

// Fuzzy punctuation and accent matching belongs to the local index only.
function normalizeSearch(value = "") {
  return clean(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .toLowerCase()
    .trim();
}

function tokenVariants(value: string) {
  return normalizeSearch(value)
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      if (token.endsWith("ies") && token.length > 4) {
        return token.slice(0, -3) + "y";
      }
      if (token.endsWith("s") && token.length > 4) return token.slice(0, -1);
      return token;
    });
}

function localJournalResults(query: string, requested: string) {
  const normalizedQuery = normalizeSearch(query);
  const queryTokens = tokenVariants(query);
  if (!normalizedQuery || queryTokens.length === 0) return [];

  return ANTHROPOLOGY_JOURNALS.map((journal, index) => {
    const candidates = [journal.label, journal.publisher, ...journal.aliases];
    const normalizedCandidates = candidates.map(normalizeSearch).filter(Boolean);
    const corpus = normalizedCandidates.join(" ");
    const corpusTokens = new Set(tokenVariants(corpus));
    let score = Number.POSITIVE_INFINITY;

    if (requested) score = requested === journal.issn ? 0 : Number.POSITIVE_INFINITY;
    else if (normalizedCandidates.includes(normalizedQuery)) score = 0;
    else if (normalizedCandidates.some((candidate) => candidate.startsWith(normalizedQuery))) {
      score = 1;
    } else if (queryTokens.every((token) => corpusTokens.has(token))) {
      score = 2;
    } else if (corpus.includes(normalizedQuery)) {
      score = 3;
    }

    return { journal, score, index };
  })
    .filter((item) => Number.isFinite(item.score))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map(({ journal }) => ({
      label: journal.label,
      value: journal.issn,
      detail: `${journal.publisher} · 本地人类学期刊索引`,
    }));
}

async function fetchIndex(url: URL) {
  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      "user-agent": "AnthropologyCanteen/1.3.4",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Journal index HTTP " + response.status);
  }
  return response.json();
}

async function openAlexJournals(query: string, requested: string): Promise<JournalResult[]> {
  const url = new URL("https://api.openalex.org/sources");
  url.searchParams.set("search", query);
  url.searchParams.set("filter", "type:journal");
  url.searchParams.set("per-page", "20");
  const apiKey = typeof process !== "undefined"
    ? clean(process.env.OPENALEX_API_KEY).slice(0, 240)
    : "";
  if (apiKey) url.searchParams.set("api_key", apiKey);
  const data = await fetchIndex(url) as { results?: OpenAlexSource[] };
  if (!Array.isArray(data?.results)) throw new Error("Incomplete OpenAlex response");
  return data.results.flatMap((item) => {
    const label = clean(item?.display_name);
    const value = edition([item?.issn_l, ...(Array.isArray(item?.issn) ? item.issn : [])], requested);
    if (!label || !value) return [];
    const detail = [
      clean(item.host_organization_name),
      "OpenAlex 期刊索引",
      typeof item.works_count === "number"
        ? `约 ${item.works_count.toLocaleString("zh-CN")} 条成果`
        : "",
    ].filter(Boolean).join(" · ");
    return [{ label, value, detail }];
  }).slice(0, 20);
}

async function crossrefJournals(query: string, requested: string): Promise<JournalResult[]> {
  const url = new URL("https://api.crossref.org/journals");
  url.searchParams.set("query", query);
  url.searchParams.set("rows", "20");
  const data = await fetchIndex(url) as { message?: { items?: CrossrefJournal[] } };
  if (!Array.isArray(data?.message?.items)) throw new Error("Incomplete Crossref response");
  return data.message.items.flatMap((item) => {
    const label = clean(item?.title);
    const value = edition(Array.isArray(item?.ISSN) ? item.ISSN : [], requested);
    if (!label || !value) return [];
    const detail = [
      clean(item.publisher),
      "Crossref 期刊库",
      item.counts?.total_doaj
        ? `约 ${item.counts.total_doaj.toLocaleString("zh-CN")} 条开放记录`
        : "",
    ].filter(Boolean).join(" · ");
    return [{ label, value, detail }];
  }).slice(0, 20);
}

async function searchJournals(input: string) {
  const requested = issn(input);
  const query = requested || input;
  const curated = localJournalResults(query, requested);
  if (curated.length) {
    return NextResponse.json({ results: curated.slice(0, 12) }, {
      headers: {
        "cache-control": "public, max-age=3600",
        "x-anthropology-canteen-source": "local-journal-index",
      },
    });
  }

  const indexes = [
    { name: "OpenAlex", search: openAlexJournals },
    { name: "Crossref", search: crossrefJournals },
  ] as const;
  const responses = await Promise.allSettled(indexes.map(({ name, search }) =>
    fromIndex(name, query, () => search(query, requested)),
  ));
  const byIssn = new Map<string, JournalResult>();
  const unavailable: Index[] = [];
  for (const [index, response] of responses.entries()) {
    if (response.status === "rejected") {
      unavailable.push(indexes[index].name);
      continue;
    }
    for (const item of response.value) {
      if (!byIssn.has(item.value)) byIssn.set(item.value, item);
    }
  }
  const results = [...byIssn.values()].slice(0, 12);
  const failed = unavailable.length === indexes.length;
  const warning = failed
    ? "暂时无法连接 OpenAlex 和 Crossref 期刊索引，请稍后重试。"
    : unavailable.length
      ? unavailable[0] + " 暂时无法查询，期刊结果可能不完整。请稍后重试。"
      : undefined;
  return NextResponse.json({
    results,
    warnings: warning ? [warning] : [],
    message: warning || (results.length ? undefined : "暂时没有找到期刊结果，请换一种写法。"),
  }, {
    status: failed ? 502 : 200,
    headers: { "cache-control": "no-store" },
  });
}

export async function GET(request: NextRequest) {
  const kind = request.nextUrl.searchParams.get("kind");
  const query = clean(request.nextUrl.searchParams.get("q") || "").slice(0, 180);
  if (!["journal", "scholar"].includes(kind || "") || query.length < 2) {
    return NextResponse.json({ results: [] });
  }

  try {
    if (kind === "journal") return await searchJournals(query);

    const mode =
      request.nextUrl.searchParams.get("mode") === "work" ? "work" : "name";
    const institution = clean(
      request.nextUrl.searchParams.get("institution") || "",
    ).slice(0, 120);
    const topic = clean(
      request.nextUrl.searchParams.get("topic") || "",
    ).slice(0, 120);
    const homepage = clean(
      request.nextUrl.searchParams.get("homepage") || "",
    ).slice(0, 1000);
    const result = await searchScholars({
      query,
      mode,
      institution,
      topic,
      homepage,
    });
    return NextResponse.json(result, {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { results: [], message: "暂时无法连接学术索引，请稍后再试。" },
      { status: 502 },
    );
  }
}
