export function cleanExternalId(value: unknown, prefix?: RegExp) {
  if (typeof value !== "string") return "";
  const id = value.trim().split("/").filter(Boolean).at(-1) || "";
  return !prefix || prefix.test(id) ? id : "";
}

export function cleanOrcid(value: unknown) {
  if (typeof value !== "string") return "";
  const id = value
    .trim()
    .replace(/^https?:\/\/orcid\.org\//i, "")
    .toUpperCase();
  return /^\d{4}-\d{4}-\d{4}-[\dX]{4}$/.test(id) ? id : "";
}

export function normalizeScholarName(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .toLowerCase();
}

type Identifiers = {
  orcid?: string;
  openAlexIds?: string[];
  semanticScholarIds?: string[];
  externalIds?: { openAlex?: string; semanticScholar?: string; orcid?: string };
  candidateId?: string;
  subscriptionId?: string;
  identityNeedsReview?: boolean;
};

function providerIds(person: Identifiers) {
  const openAlex = [...(person.openAlexIds || []), person.externalIds?.openAlex]
    .map((id) => cleanExternalId(id, /^A\d+$/)).filter(Boolean);
  const semantic = [...(person.semanticScholarIds || []), person.externalIds?.semanticScholar]
    .map((id) => id?.trim() || "").filter(Boolean);
  const orcids = [person.orcid, person.externalIds?.orcid].map(cleanOrcid).filter(Boolean);
  return { openAlex, semantic, orcids };
}

// Absence of a conflict is not an identity link. In particular, a user-supplied
// homepage can be shared by an entire department or a set of search candidates.
export function compareScholars(left: Identifiers, right: Identifiers) {
  const a = providerIds(left), b = providerIds(right);
  if (new Set([...a.orcids, ...b.orcids]).size > 1) return "conflict";
  if (left.identityNeedsReview || right.identityNeedsReview) return "candidate";
  if (a.orcids.length && b.orcids.length) return "same";
  let linked = false;
  for (const field of ["openAlex", "semantic"] as const) {
    if (!a[field].length || !b[field].length) continue;
    if (!a[field].some((id) => b[field].includes(id))) return "conflict";
    linked = true;
  }
  if (linked) return "same";
  const manual = (person: Identifiers) => [person.subscriptionId, person.candidateId]
    .find((id) => id?.startsWith("manual:"));
  const key = manual(left);
  if (key && key === manual(right)) return "same";
  return "candidate";
}

export function scholarIdentityKey(value: Identifiers & { label?: string; institution?: string }) {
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

export function formatScholarDisplayName(value: string) {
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

// Only index possible links. compareScholars still decides conflicts and
// review status, even when several candidates share one of these IDs.
export function scholarLookupKeys(person: Identifiers) {
  const { openAlex, semantic, orcids } = providerIds(person);
  return new Set([
    ...openAlex.map(id => "a:" + id),
    ...semantic.map(id => "s:" + id),
    ...orcids.map(id => "o:" + id),
    ...[person.subscriptionId, person.candidateId].filter((id): id is string => !!id?.startsWith("manual:")),
  ]);
}
