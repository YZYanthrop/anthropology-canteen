import type { Article as FeedArticle, Match } from "./article-merge";
import type { FeedProvider } from "./feed-requests";

export type MatchKind = Match["kind"];
export type Article = FeedArticle & { archiveMissing?: boolean };
export type Journal = { label: string; issn: string; followedAt?: string };
export type KeywordGroup = {
  root: string;
  variants: string[];
  followedAt?: string;
};
export type Scholar = {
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
export type Subscriptions = {
  journal: Journal[];
  scholar: Scholar[];
  keyword: KeywordGroup[];
};
export type ScholarWork = {
  id: string;
  doi?: string;
  title: string;
  year?: number;
  venue?: string;
  url?: string;
  abstract?: string;
  familyIds?: string[];
};
export type SearchResult = {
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

export type ScholarProfile = {
  candidate: SearchResult;
  works: ScholarWork[];
};

export type CachedScholarProfile = ScholarProfile & {
  updatedAt: string;
  complete: boolean;
};

export type FeedCoverage = {
  kind: "journal" | "scholar";
  subscriptionId: string;
  label: string;
  status: "success" | "partial" | "failed";
  providers: Array<{
    provider: FeedProvider;
    status: "success" | "failed";
  }>;
};

export type FeedResponse = {
  items: Article[];
  updatedAt: string;
  source: "live" | "fallback";
  historyScholar?: string;
  scholars?: Scholar[];
  warnings?: string[];
  coverage?: FeedCoverage[];
};

export type ArticleState = { saved: boolean; read: boolean; ignored: boolean };
export type LocalData = {
  version: number;
  revision: number;
  subscriptions: Subscriptions;
  states: Record<string, ArticleState>;
  articleArchive: Record<string, Article>;
  feed: FeedResponse | null;
  translations: Record<string, string>;
  scholarProfiles: Record<string, CachedScholarProfile>;
};
