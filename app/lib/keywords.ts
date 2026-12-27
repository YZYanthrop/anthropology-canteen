import type { KeywordGroup } from "./local-data";

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function canonicalKeywordRoot(input: string) {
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

export function keywordVariants(root: string) {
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

export function createKeywordGroup(input: string): KeywordGroup | null {
  const root = canonicalKeywordRoot(input);
  if (!root) return null;
  return { root, variants: keywordVariants(root), followedAt: new Date().toISOString() };
}

export function keywordGroupLabel(group: KeywordGroup) {
  return group.variants.join(" / ");
}

export function keywordVariantSource(keyword: string) {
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

export function keywordRegex(keyword: string, global = false) {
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

export function matchesKeyword(text: string, keyword: string) {
  return Boolean(keywordRegex(keyword)?.test(text));
}
