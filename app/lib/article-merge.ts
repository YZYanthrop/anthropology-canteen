import {
  effectivePublicationPrecision,
  morePrecisePublicationDate,
  normalizePublicationDate,
  type PublicationDate,
  type PublicationPrecision,
} from "./publication-date";

export type Match = {
  kind: "journal" | "scholar" | "keyword";
  label: string;
  subscriptionId?: string;
  terms?: string[];
};

export type Article = {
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
};

export type ArticleAuthor = {
  name: string;
  openAlexId?: string;
  semanticScholarId?: string;
  orcid?: string;
};

export function articleDoi(value: unknown) {
  if (typeof value !== "string") return undefined;
  return value.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "").toLowerCase() || undefined;
}

const authorIds = ["orcid", "openAlexId", "semanticScholarId"] as const;

function sameAuthor(a: ArticleAuthor, b: ArticleAuthor) {
  let overlap = false;
  for (const key of authorIds) {
    if (!a[key] || !b[key]) continue;
    if (a[key] !== b[key]) return false;
    overlap = true;
  }
  return overlap;
}

function combineAuthors(existing: ArticleAuthor[], additional: ArticleAuthor[]) {
  const result = [...existing];
  const used = new Set<number>();
  for (const [position, author] of additional.entries()) {
    // Only combine identifiers with a direct, non-conflicting anchor.
    // Repeated anonymous bylines can match at the same position, one to one.
    const index = existing.findIndex((other, i) => !used.has(i) && (
      sameAuthor(other, author) ||
      (i === position && other.name === author.name &&
        !authorIds.some((key) => other[key] || author[key]))
    ));
    if (index < 0) {
      result.push(author);
      continue;
    }
    used.add(index);
    const current = existing[index];
    result[index] = {
      name: current.name || author.name,
      orcid: current.orcid || author.orcid,
      openAlexId: current.openAlexId || author.openAlexId,
      semanticScholarId: current.semanticScholarId || author.semanticScholarId,
    };
  }
  return result;
}

function bestPublication(a: PublicationDate, b: PublicationDate) {
  // Equal precision can represent print and online publication. Prefer the
  // earliest supplied date so a later index does not turn an old work new.
  if (a.publishedPrecision === b.publishedPrecision) {
    return a.publishedAt <= b.publishedAt ? a : b;
  }
  return morePrecisePublicationDate(a, b);
}

function datesConflict(a: PublicationDate, b: PublicationDate) {
  const lengths = { year: 4, month: 7, day: 10 };
  const length = Math.min(lengths[a.publishedPrecision], lengths[b.publishedPrecision]);
  return a.publishedAt.slice(0, length) !== b.publishedAt.slice(0, length);
}

function matchKey(match: Match) {
  return match.kind + ":" + (match.subscriptionId || match.label);
}

function mergeRecord(current: Article, article: Article, date: PublicationDate): Article {
  const matches = new Map(current.matches.map((match) => [matchKey(match), match]));
  for (const match of article.matches) matches.set(matchKey(match), match);
  const hasVenue = (a: Article) => a.venue && !a.matches.some(
    (match) => match.kind === "scholar" && match.label === a.venue,
  );
  return {
    ...current,
    ...date,
    type: current.type === "学术成果" ? article.type : current.type,
    venue: !hasVenue(current) && hasVenue(article) ? article.venue : current.venue,
    publisher: current.publisher || article.publisher,
    abstract: (article.abstract?.length || 0) > (current.abstract?.length || 0)
      ? article.abstract : current.abstract,
    authors: combineAuthors(current.authors, article.authors),
    keywords: [...new Set([...(current.keywords || []), ...(article.keywords || [])])],
    matches: [...matches.values()],
  };
}

// Only records without a DOI or provider work ID need an action key. It
// must be the same whether or not the other namesake is in this response.
function authorKey(author?: ArticleAuthor) {
  if (!author) return "";
  for (const key of authorIds) if (author[key]) return key + ":" + author[key];
  return author.name ? "name:" + author.name.toLowerCase() : "";
}

async function fallbackId(article: Article) {
  const source = JSON.stringify([
    article.publishedAt.slice(0, 4), article.title.toLowerCase(), authorKey(article.authors[0]),
  ]);
  // Keys also pass through bounded local-store and reminder fields.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return "fallback:v1:" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function agreesWithArchive(article: Article, old: Article) {
  if (old.doi || old.title.toLowerCase() !== article.title.toLowerCase()) return false;
  if (datesConflict(
    normalizePublicationDate(old.publishedAt, old.publishedPrecision),
    normalizePublicationDate(article.publishedAt, article.publishedPrecision),
  )) return false;
  const a = old.authors[0];
  const b = article.authors[0];
  if (!a || !b) return false;
  if (authorIds.some((key) => a[key] || b[key])) return sameAuthor(a, b);
  return Boolean(a.name && authorKey(a) === authorKey(b));
}

// Old releases used the lower-case title alone. Leave those saved entries
// untouched unless the original record identifies one unambiguous new row.
export function reuseArchivedArticleIds<T extends Article>(items: T[], archive: Record<string, Article>): T[] {
  const occupied = new Set(items.map((item) => item.id));
  const claims = new Map<string, T | null>();
  for (const item of items) {
    if (item.doi || !/^fallback:v1:[a-f0-9]{64}$/.test(item.id) || Object.hasOwn(archive, item.id)) continue;
    const key = item.title.toLowerCase();
    if (occupied.has(key) || !Object.hasOwn(archive, key)) continue;
    const old = archive[key];
    if (old.id !== key || !agreesWithArchive(item, old)) continue;
    claims.set(key, claims.has(key) ? null : item);
  }
  return items.map((item) => {
    const key = item.title.toLowerCase();
    return claims.get(key) === item ? { ...item, id: key } : item;
  });
}

// Preserve the IDs used by existing bookmarks, translations and archives.
// A title, year and first author's display name cannot override distinct IDs.
export async function consolidateArticles(groups: Article[][]) {
  const merged = new Map<string, Article>();
  let dateConflict = false;
  for (const group of groups) {
    for (const row of group) {
      const article = row.id ? row : { ...row, id: await fallbackId(row) };
      const key = article.doi ? "doi:" + article.doi : "id:" + article.id;
      const current = merged.get(key);
      if (!current) {
        merged.set(key, article);
        continue;
      }
      const a = normalizePublicationDate(current.publishedAt, current.publishedPrecision);
      const b = normalizePublicationDate(article.publishedAt, article.publishedPrecision);
      const aValid = a.publishedAt > "1900-12-31";
      const bValid = b.publishedAt > "1900-12-31";
      if (aValid && bValid && datesConflict(a, b)) dateConflict = true;
      const date = !aValid ? b : !bValid ? a : bestPublication(a, b);
      merged.set(key, mergeRecord(current, article, date));
    }
  }
  return { articles: [...merged.values()], dateConflict };
}

export function articlePublication(article: Article) {
  return {
    publishedAt: article.publishedAt,
    publishedPrecision: effectivePublicationPrecision(
      article.publishedAt,
      article.publishedPrecision,
    ),
  };
}
