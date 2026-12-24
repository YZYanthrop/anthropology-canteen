// ISSNs identify a specific edition. Do not infer print/electronic equivalents.
export function journalId(value?: string) {
  const normalized = value?.trim().toLowerCase().replace(/^issn\s*:?\s*/, "") || "";
  return normalized.replace(/^(\d{4})[\s-]?(\d{3}[\dx])$/, "$1-$2");
}

type Journal = { issn: string; label: string; followedAt?: string };

export function journalForMatch(
  journals: Journal[],
  match: { subscriptionId?: string; label: string },
) {
  const id = journalId(match.subscriptionId);
  if (id) return journals.find((journal) => journalId(journal.issn) === id);
  // Old cached matches may predate IDs. A shared title is ambiguous.
  const sameName = journals.filter((journal) => journal.label.toLowerCase() === match.label.toLowerCase());
  return sameName.length === 1 ? sameName[0] : undefined;
}
